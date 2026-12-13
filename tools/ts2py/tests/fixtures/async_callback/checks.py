# J103-UM3: the Python-only half of the host-callback proof (tests/j103_um3.rs). Node has no task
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

# What asyncio reports (a task exception never retrieved, a task destroyed while pending), and
# a coroutine never awaited.
reports = []


class Catch(logging.Handler):
    def emit(self, record):
        reports.append(record.getMessage())


logging.getLogger("asyncio").addHandler(Catch())
# Only RuntimeWarning ("coroutine ... was never awaited"): mypyc 2.4.1's compiled coroutines also
# warn that the (type, exc, tb) signature of throw() is deprecated when a cancellation passes
# through them, which says nothing about what the code does.
warnings.simplefilter("always")
caught_warnings = []


def show(message, category, *_):
    if issubclass(category, RuntimeWarning):
        caught_warnings.append(str(message))


warnings.showwarning = show


def threads():
    return sorted(t.name for t in threading.enumerate())


# 1. The host's loop-bound call ran on the host's own loop, in the host's thread: no worker thread,
#    no second loop.
host = a.make_host(True, m.note)
m.build_server(host)
asyncio.run(asyncio.wait_for(a.serve(host, "sampling", m.FixtureError), 20))
m.log_line()
print("host loop", host.ran_on)


# 2. The host cancels a handler while it waits on its sampling request: the cancellation crosses
#    the kept chain (`catch` does not take it, `finally` runs), the task ends cancelled, the
#    pending request is cancelled, and no task is left.
async def cancel():
    host = a.make_host(True, m.note)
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


print("cancel", asyncio.run(asyncio.wait_for(cancel(), 20)), m.log_line())


# 3. An error a handler raises reaches the host as the very object raised.
async def error():
    host = a.make_host(True, m.note)
    m.build_server(host)
    try:
        await host.handlers["propose"]({"name": "bad", "text": "", "turns": 0})
    except m.FixtureError as e:
        return type(e) is m.FixtureError, e.message, e.__context__
    return "no error"


print("error", asyncio.run(asyncio.wait_for(error(), 20)), m.log_line())


# 4. The sync API stays sync: building the server inside a running loop (as an SDK's startup
#    may) answers at once, and no public name of the module is a coroutine function.
async def build_in_loop():
    return m.build_server(a.make_host(False, m.note))


print("build in loop", asyncio.run(build_in_loop()), m.log_line())
public = [n for n in m.__all__ if inspect.iscoroutinefunction(getattr(m, n))]
print("async public names", public, inspect.iscoroutinefunction(m.build_server))

# 5. The sync entry (a boundary) hands its caller's sampler into the kept chain: a plain function
#    or an `async def`, with no loop running and inside one (the worker-thread path).
async def async_sampler(system, user):
    await asyncio.sleep(0)
    return "async " + user


async def boundary_in_loop():
    return m.propose_sync("notes", async_sampler)


print("boundary", m.propose_sync("notes", lambda s, u: "sync " + u),
      m.propose_sync("notes", async_sampler), asyncio.run(boundary_in_loop()), m.log_line())

# 5. Nothing left behind: no thread, no asyncio report, no coroutine never awaited.
gc.collect()
print("left behind", threads(), reports, caught_warnings)
