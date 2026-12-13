# J103-UM5: Python's side of the fixture's host (`io.ts`), as J103-UM3's and J103-UM4's:
# `on_request` keeps the `async def` handler the compiled module registers; `create_message` is an `async def` that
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


def request(name, action="approve", text="notes", endpoint=False):
    return {"name": name, "action": action, "text": text, "turns": 0, "endpoint": endpoint}


def turns(name, n):
    return {"name": name, "action": "", "text": "", "turns": n, "endpoint": False}


async def serve(host, scenario, fixture):
    host.arm()
    if scenario == "interleave":
        t = dispatch(host, "tick", turns("t", 16), fixture)
        a = dispatch(host, "status", turns("a", 3), fixture)
        b = dispatch(host, "status", turns("b", 2), fixture)
        await a
        await b
        await t
        return
    if scenario in ("undeclared", "unknown", "list", "badaction"):
        name = "bad" if scenario == "unknown" else "p0"
        action = "" if scenario == "list" else "drop" if scenario == "badaction" else "approve"
        await dispatch(host, "propose", request(name, action), fixture)
        return
    action = "tune" if scenario == "tune" else "approve"
    text = "boom" if scenario == "boom" else "notes"
    endpoint = scenario in ("fallback", "boom")
    first = dispatch(host, "propose", request("p1", action, text, endpoint), fixture)
    await host.sent
    await dispatch(host, "status", turns("s2", 2), fixture)
    reply = host.replies.pop(0)
    host.note("host replies")
    if scenario == "refused":
        reply.set_exception(_JsError("client refused"))
    elif scenario in ("empty", "fallback", "boom"):
        reply.set_result("")
    else:
        reply.set_result("bad draft" if scenario == "gate" else "a skill")
    await first
