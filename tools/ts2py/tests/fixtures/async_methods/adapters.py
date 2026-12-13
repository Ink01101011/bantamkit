# J103-UM4: Python's side of the fixture's host (`io.ts`), as J103-UM3's: `on_request` keeps the
# `async def` handler the compiled module registers; `create_message` is an `async def` that
# settles when the host answers, on the host's own loop; `serve` dispatches as `io.ts` does.
# `Client` is an adapter class whose `complete` is a kept method (an `async def`), and `pause` a
# kept adapter of one turn.
import asyncio
import threading

from __RUNTIME__ import _js_eager_factory, _JsError, _JsObject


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


class Client(_JsObject):
    _js_name = "Client"
    _js_own = frozenset({"model"})
    _js_own_methods = frozenset({"complete"})

    def __init__(self, model):
        self.model = model

    async def complete(self, system, user):
        await asyncio.sleep(0)
        if user == "boom":
            raise _JsError("endpoint down")
        return f"{self.model} says {user}"


def _flag(b):
    return "true" if b else "false"


async def _dispatch(host, handler, req, fixture):
    host.note(f"host request {req['name']}")
    try:
        # Node's host awaits the PROMISE the handler answers: it resumes one job after the handler
        # settles, so the coroutine is started as an eager task and the task awaited.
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


def request(name, text="notes", endpoint=False):
    return {"name": name, "text": text, "turns": 0, "endpoint": endpoint}


async def serve(host, scenario, fixture):
    host.arm()
    if scenario == "interleave":
        t = dispatch(host, "tick", {"name": "t", "text": "", "turns": 16, "endpoint": False}, fixture)
        a = dispatch(host, "status", {"name": "a", "text": "", "turns": 3, "endpoint": False}, fixture)
        b = dispatch(host, "status", {"name": "b", "text": "", "turns": 2, "endpoint": False}, fixture)
        await a
        await b
        await t
        return
    if scenario in ("undeclared", "unknown"):
        name = "bad" if scenario == "unknown" else "p0"
        await dispatch(host, "propose", request(name), fixture)
        return
    if scenario == "probe":
        await dispatch(host, "probe", request("q", "quiet"), fixture)
        return
    handler = "direct" if scenario == "direct" else "propose"
    text = "boom" if scenario == "boom" else "notes"
    endpoint = scenario in ("fallback", "boom")
    first = dispatch(host, handler, request("p1", text, endpoint), fixture)
    await host.sent
    if scenario != "direct":
        await dispatch(host, "status", {"name": "s2", "text": "", "turns": 2, "endpoint": False}, fixture)
    reply = host.replies.pop(0)
    host.note("host replies")
    if scenario == "refused":
        reply.set_exception(_JsError("client refused"))
    else:
        reply.set_result("" if scenario in ("empty", "fallback", "boom") else "a skill")
    await first
