# J103-UM5: the Python-only half of the kept-export proof (tests/j103_um5.rs). Node has no task
# cancellation, one thread, no coroutine functions and no sync wrappers, so these are checked on
# Python alone, on the pure and the compiled build. One line per check.
import asyncio
import faulthandler
import gc
import inspect
import logging
import sys
import threading
import warnings

sys.path.insert(0, sys.argv[1])
from pkg import _ts2py_adapters as a
from pkg import _ts2py_runtime as rt
from pkg import drafter as d
from pkg import render as r
from pkg import server as m

# A wait that never ends (a crossing that deadlocks) fails the run instead of hanging it.
faulthandler.dump_traceback_later(120, exit=True)

reports = []


class Catch(logging.Handler):
    def emit(self, record):
        reports.append(record.getMessage())


logging.getLogger("asyncio").addHandler(Catch())
# Only RuntimeWarning ("coroutine ... was never awaited"); see J103-UM3's checks.py.
warnings.simplefilter("always")
caught_warnings = []


def show(message, category, *_):
    if issubclass(category, RuntimeWarning):
        caught_warnings.append(str(message))


warnings.showwarning = show


def threads():
    return sorted(t.name for t in threading.enumerate())


def sync_sampler(system, user):
    return "sync " + user


async def async_sampler(system, user):
    await asyncio.sleep(0)
    return "async " + user


# 1. The sampler ran on the host's own loop, in the host's thread, reached from the handler in
#    `server` through `render`'s kept export and `drafter`'s kept export and kept method.
host = a.make_host(True, d.note)
m.build_server(host)
asyncio.run(asyncio.wait_for(a.serve(host, "sampling", m.FixtureError), 20))
d.log_line()
print("host loop", host.ran_on)


# 2. The host cancels the handler while the drafter's kept method awaits the sampler, three
#    modules down: the walk's `catch` does not take the cancellation (no `unreachable` line),
#    `render`'s `finally` runs, the task ends cancelled, the request is cancelled, no task is left.
async def cancel():
    host = a.make_host(True, d.note)
    m.build_server(host)
    host.arm()
    task = a.dispatch(host, "propose", a.request("c1"), m.FixtureError)
    await asyncio.wait_for(host.sent, 20)
    task.cancel()
    try:
        await task
        result = "finished"
    except asyncio.CancelledError:
        result = "cancelled"
    left = [t for t in asyncio.all_tasks() if t is not asyncio.current_task()]
    return result, host.replies[0].cancelled(), left


print("cancel", asyncio.run(asyncio.wait_for(cancel(), 20)), d.log_line())


# 3. An error raised in another module's kept export crosses to the host as the very object
#    raised: the handler's own (`FixtureError`) and `render`'s `TypeError` for a bad argument.
async def error(action):
    host = a.make_host(True, d.note)
    m.build_server(host)
    host.arm()
    name = "bad" if action is None else "e1"
    try:
        await host.handlers["propose"](a.request(name, action))
    except Exception as e:  # noqa: BLE001 -- the check reports what crossed
        return type(e).__name__, e.message, isinstance(e, a._JsError), e.__context__
    return "no error"


for action in (None, 7):
    print("error", asyncio.run(asyncio.wait_for(error(action), 20)), d.log_line())

# 4. No Python public name is async, in any module of the fixture: no name of `__all__`, no name
#    the module defines without a leading underscore and no public method of a class it defines
#    is a coroutine function (mypyc's compiled coroutine functions are not seen by `inspect`, so
#    on the compiled build this half holds by the pure build's source being the same;
#    tests/j103_um5.rs also reads the source text, and check 5 is the behavioural half). The kept
#    bodies exist under their private names only, and `count` and `status` (`public = "none"`)
#    have no public name at all.
found = []
for module in (m, r, d):
    own = {
        n
        for n in dir(module)
        if not n.startswith("_")
        and getattr(getattr(module, n), "__module__", "") == module.__name__
    }
    for name in sorted(set(module.__all__) | own):
        value = getattr(module, name)
        if inspect.iscoroutinefunction(value):
            found.append(f"{module.__name__}.{name}")
        if isinstance(value, type):
            for key in dir(value):
                if not key.startswith("_") and inspect.iscoroutinefunction(getattr(value, key)):
                    found.append(f"{module.__name__}.{name}.{key}")
print(
    "async public names",
    len(found),
    found,
    sorted(n for n in dir(r) if "status" in n or "render" in n),
    sorted(n for n in dir(d) if "count" in n or "draft" in n or "improve" in n),
    sorted(n for n in vars(d.SamplingDrafter) if "ask" in n),
    [n for n in ("count", "status", "_js_kept_draft") if n in d.__all__ + r.__all__],
)


# 5. Each public sync wrapper answers exactly as its kept body: the value, with no loop running
#    and inside a running loop (the worker-thread path), a plain function or an `async def` for
#    the sampler; and what its kept body raises, as the very object raised, with no `__context__`.
def kept(coro):
    return rt._js_run_sync(coro)


def pairs(sampler):
    chain = lambda: d.default_chain(sampler, True)  # noqa: E731
    return [
        r.render("approve", "n", False, sampler)
        == kept(r._js_kept_render("approve", "n", False, sampler)),
        r.render("tune", "n", True, None) == kept(r._js_kept_render("tune", "n", True, None)),
        r.render(None, None, False) == kept(r._js_kept_render(None, None, False)),
        d.draft("n", chain()) == kept(d._js_kept_draft("n", chain())),
        d.improve(["widen"], "n", chain()) == kept(d._js_kept_improve(["widen"], "n", chain())),
        d.SamplingDrafter(sampler).ask("s", "u")
        == kept(d.SamplingDrafter(sampler)._js_kept_ask("s", "u")),
        d.EndpointDrafter("m2").ask("s", "u")
        == kept(d.EndpointDrafter("m2")._js_kept_ask("s", "u")),
    ]


async def in_loop(sampler):
    return pairs(sampler)


print(
    "wrappers",
    pairs(sync_sampler),
    pairs(async_sampler),
    asyncio.run(in_loop(sync_sampler)),
    asyncio.run(in_loop(async_sampler)),
    r.render("approve", "n", False, async_sampler),
)
d.log_line()


class Boom(Exception):
    pass


boom = Boom("x")


def bad_sampler(system, user):
    raise boom


def raised(call):
    try:
        call()
    except BaseException as e:  # noqa: BLE001 -- the check reports what crossed
        return type(e).__name__, str(e), e is boom, e.__context__ is None
    return "no error"


def errors():
    return [
        raised(lambda: d.SamplingDrafter(bad_sampler).ask("s", "u")),
        raised(lambda: kept(d.SamplingDrafter(bad_sampler)._js_kept_ask("s", "u"))),
        raised(lambda: d.SamplingDrafter(None).ask("s", "u")),
        raised(lambda: kept(d.SamplingDrafter(None)._js_kept_ask("s", "u"))),
        raised(lambda: r.render(7, "x", False)),
        raised(lambda: kept(r._js_kept_render(7, "x", False))),
        raised(lambda: d.draft("n", [d.SamplingDrafter(bad_sampler)])),
        raised(lambda: kept(d._js_kept_draft("n", [d.SamplingDrafter(bad_sampler)]))),
    ]


async def errors_in_loop():
    return errors()


print("wrapper errors", errors())
print("wrapper errors in loop", asyncio.run(errors_in_loop()))
d.log_line()


# 6. A wrapper called from a host callback (an `async def` the host awaits on its loop) blocks
#    that loop while the chain runs on a worker thread's own loop: it answers when the chain needs
#    nothing of the host's loop, and the worker is gone afterwards. (A handler ts2py generates
#    awaits the private kept body instead, on the host's loop: check 1.)
async def from_callback():
    async def handler(req):
        return r.render("approve", "n", True, sync_sampler), threading.current_thread().name

    return await handler({}), threads()


print("wrapper in host callback", asyncio.run(from_callback()), d.log_line())


# 7. A hand-written Python subclass handed to the kept walk: one that overrides the PUBLIC name
#    with a `def` answers through it (its value awaited as JS awaits a value that is no promise);
#    one that overrides the private kept body with an `async def` answers through that, from the
#    walk and from the inherited sync wrapper. An object of no compiled class is refused.
class SyncFake(d.SamplingDrafter):
    def ask(self, system, user):
        return "fake " + user


class KeptFake(d.SamplingDrafter):
    async def _js_kept_ask(self, system, user):
        await asyncio.sleep(0)
        return "kept fake " + user


class Duck:
    label = "duck"

    def ask(self, system, user):
        return "quack"


print(
    "python subclasses",
    d.draft("n", [SyncFake(None)])["text"],
    d.draft("n", [KeptFake(None)])["text"],
    KeptFake(None).ask("s", "u"),
    raised(lambda: d.draft("n", [Duck()]))[:2],
    d.log_line(),
)

# 8. Nothing left behind: no thread, no asyncio report, no coroutine never awaited.
gc.collect()
print("left behind", threads(), reports, caught_warnings)
