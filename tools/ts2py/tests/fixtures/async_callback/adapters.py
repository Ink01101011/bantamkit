# J103-UM3: Python's side of the fixture's host (`io.ts`). `on_request` keeps the `async def`
# handler the compiled module registers; `create_message` is an `async def` that settles when the
# host answers, on the host's own loop (it needs that loop: no worker thread could run it);
# `serve` dispatches as `io.ts` does, starting each handler where its request arrives (an eager
# task, as Node runs an async function up to its first `await` where it is called) and serving the
# next request while an earlier handler waits. `pause` is a kept adapter of one turn.
import asyncio
import threading

from __RUNTIME__ import _js_eager_factory, _JsError


class Host:
    def __init__(self, sampling, note):
        self.sampling = sampling
        self.note = note
        self.handlers = {}
        self.replies = []
        self.sent = None
        self.loop = None
        self.ran_on = []
        self.tasks = []

    def arm(self):
        self.loop = asyncio.get_running_loop()
        self.sent = self.loop.create_future()


def make_host(sampling, note):
    return Host(sampling, note)


def on_request(host, name, handler):
    host.note(f"registered {name}")
    host.handlers[name] = handler


def declared(host):
    return host.sampling


async def create_message(host, system, user):
    host.note(f"createMessage {system} | {user}")
    host.ran_on.append((asyncio.get_running_loop() is host.loop, threading.current_thread().name))
    answer = asyncio.get_running_loop().create_future()
    host.replies.append(answer)
    if not host.sent.done():
        host.sent.set_result(None)
    return await answer


async def pause(i):
    await asyncio.sleep(0)
    return i


def _flag(b):
    return "true" if b else "false"


async def _dispatch(host, handler, req, fixture):
    host.note(f"host request {req['name']}")
    try:
        # Node's host awaits the PROMISE the handler answers: it resumes one job after the handler
        # settles. Awaiting the coroutine inline would resume in the same turn, so it is started
        # as an eager task (it still runs to its first `await` here) and the task awaited.
        loop = asyncio.get_running_loop()
        v = await _js_eager_factory()(loop, host.handlers[handler](req))
        host.note(f"host answer {req['name']}: {v}")
    except Exception as e:  # noqa: BLE001 -- the host reports every error a handler raises
        host.note(f"host error {req['name']}: {e.message} {_flag(isinstance(e, fixture))}")


def dispatch(host, handler, req, fixture):
    """Start a handler where its request arrives (an eager task on the host's loop)."""
    task = _js_eager_factory()(
        asyncio.get_running_loop(), _dispatch(host, handler, req, fixture)
    )
    host.tasks.append(task)
    return task


def request(name, turns=0):
    return {"name": name, "text": "notes", "turns": turns}


async def serve(host, scenario, fixture):
    host.arm()
    if scenario == "interleave":
        t = dispatch(host, "tick", {"name": "t", "text": "", "turns": 16}, fixture)
        a = dispatch(host, "status", {"name": "a", "text": "", "turns": 3}, fixture)
        b = dispatch(host, "status", {"name": "b", "text": "", "turns": 2}, fixture)
        await a
        await b
        await t
        return
    if scenario in ("undeclared", "unknown"):
        name = "bad" if scenario == "unknown" else "p0"
        await dispatch(host, "propose", request(name), fixture)
        return
    first = dispatch(host, "propose", request("p1"), fixture)
    await host.sent
    await dispatch(host, "status", {"name": "s2", "text": "", "turns": 2}, fixture)
    reply = host.replies.pop(0)
    host.note("host replies")
    if scenario == "refused":
        reply.set_exception(_JsError("client refused"))
    else:
        reply.set_result("" if scenario == "empty" else "a skill")
    await first
