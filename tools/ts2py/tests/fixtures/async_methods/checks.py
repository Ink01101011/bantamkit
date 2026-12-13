# J103-UM4: the Python-only half of the kept-method proof (tests/j103_um4.rs). Node has no task
# cancellation, one thread and no coroutine functions, so these are checked on Python alone, on the
# pure and the compiled build. One line per check.
import asyncio
import gc
import inspect
import logging
import sys
import threading
import warnings

sys.path.insert(0, sys.argv[1])
from pkg import _ts2py_adapters as a
from pkg import main as m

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


# 1. The sampler the link holds ran on the host's own loop, in the host's thread, called from the
#    kept method through the interface (`propose`) and directly (`direct`).
for scenario in ("sampling", "direct"):
    host = a.make_host(True, m.note)
    m.build_server(host)
    asyncio.run(asyncio.wait_for(a.serve(host, scenario, m.FixtureError), 20))
    m.log_line()
    print("host loop", scenario, host.ran_on)


# 2. The host cancels a handler while the kept method awaits the held sampler: the cancellation
#    crosses the method call and the interface call (`catch` does not take it, `finally` runs),
#    the task ends cancelled, the pending request is cancelled, and no task is left.
async def cancel(handler):
    host = a.make_host(True, m.note)
    m.build_server(host)
    host.arm()
    task = a.dispatch(host, handler, a.request("c1"), m.FixtureError)
    await asyncio.wait_for(host.sent, 20)
    task.cancel()
    try:
        await task
        result = "finished"
    except asyncio.CancelledError:
        result = "cancelled"
    left = [t for t in asyncio.all_tasks() if t is not asyncio.current_task()]
    return result, host.replies[0].cancelled(), left


for handler in ("propose", "direct"):
    print("cancel", handler, asyncio.run(asyncio.wait_for(cancel(handler), 20)), m.log_line())


# 3. An error a kept method raises crosses the method call to the host as the very object raised,
#    an instance of its class and of Error; one an adapter class's kept method raises crosses the
#    interface call and the walk.
async def error(scenario):
    host = a.make_host(scenario != "undeclared", m.note)
    m.build_server(host)
    host.arm()
    if scenario == "undeclared":
        try:
            await host.handlers["direct"](a.request("e1"))
        except m.Unreachable as e:
            return type(e).__name__, e.message, isinstance(e, a._JsError), e.__context__
        return "no error"
    task = asyncio.ensure_future(host.handlers["propose"](a.request("e2", "boom", True)))
    await asyncio.wait_for(host.sent, 20)
    host.replies[0].set_result("")
    try:
        await asyncio.wait_for(task, 20)
    except a._JsError as e:
        return type(e).__name__, e.message, isinstance(e, m.Unreachable)
    return "no error"


for scenario in ("undeclared", "boom"):
    print("error", scenario, asyncio.run(asyncio.wait_for(error(scenario), 20)), m.log_line())

# 4. No Python public name is async: no public function of the module and no public method of an
#    exported class is a coroutine function (mypyc's compiled coroutine functions are not seen by
#    `inspect`, so on the compiled build this half holds by the pure build's source being the
#    same); the private kept method answers an awaitable, on both builds.
public = [n for n in m.__all__ if inspect.iscoroutinefunction(getattr(m, n))]
methods = sorted(
    f"{n}.{k}"
    for n in m.__all__
    if isinstance(getattr(m, n), type)
    for k in dir(getattr(m, n))
    if not k.startswith("_") and inspect.iscoroutinefunction(getattr(getattr(m, n), k))
)
print(
    "async public names",
    public,
    methods,
    inspect.iscoroutinefunction(m.SamplingDrafter.ask),
    inspect.iscoroutinefunction(m.Counter.run),
)
spin = m.Counter("z")._js_kept_spin(2)


async def settle():
    return await spin


print("private kept", inspect.isawaitable(spin), asyncio.run(settle()), m.log_line())


# 5. The boundary methods hand their caller's sampler to the kept method: a plain function or an
#    `async def`, with no loop running and inside one (the worker-thread path).
async def async_sampler(system, user):
    await asyncio.sleep(0)
    return "async " + user


async def in_loop():
    return m.SamplingDrafter(async_sampler).ask("s", "x"), m.Counter("l").run(2)


print(
    "boundary",
    m.SamplingDrafter(lambda s, u: "sync " + u).ask("s", "x"),
    m.SamplingDrafter(async_sampler).ask("s", "y"),
    asyncio.run(in_loop()),
    m.log_line(),
)

# 6. Nothing left behind: no thread, no asyncio report, no coroutine never awaited.
gc.collect()
print("left behind", threads(), reports, caught_warnings)
