# J103-UM1: the Python-only half of the mixed-mode proof (tests/async_mixed.rs). Node has no second
# thread, no context variables and no SIGINT inside a pending await, so these are checked against
# the no-loop answer of the same probe, not against Node. Prints one line per check.
import asyncio
import os
import signal
import sys
import threading
import time

# A process started in the background by a non-interactive shell inherits SIGINT ignored, and then
# neither Python nor asyncio installs a handler: give this one Python's default handler.
signal.signal(signal.SIGINT, signal.default_int_handler)
sys.path.insert(0, sys.argv[1])
from pkg import _ts2py_adapters as a  # noqa: E402
from pkg import _ts2py_runtime as rt  # noqa: E402
from pkg import main as m  # noqa: E402


def probe():
    out = [m.run(2), m.log_line(), m.run(3), m.log_line(), m.run_fails(), m.log_line()]
    try:
        m.escape()
    except m.FixtureError as e:
        out.append(f"escaped {type(e).__name__} {e.message} {e.__context__ is None}")
    out += [m.log_line(), m.nested(1), m.log_line(), m.countdown(3), m.log_line()]
    return out


def threads():
    return sorted(t.name for t in threading.enumerate())


# 1. A boundary called while a loop already runs in this thread: the worker-thread path answers
#    what the no-loop path answers, effects in the same order.
plain = probe()


async def inside_a_loop():
    return probe()


looped = asyncio.run(inside_a_loop())
print("loop path equal", looped == plain, len(plain))

# 2. The exception that leaves a crossing is the object raised inside, on both paths.
boom = m.FixtureError("boom")


async def raiser():
    await asyncio.sleep(0)
    raise boom


def crossed():
    try:
        rt._js_run_sync(raiser())
    except m.FixtureError as e:
        return e is boom and e.__context__ is None
    return False


async def crossed_in_loop():
    return crossed()


print("same object", crossed(), asyncio.run(crossed_in_loop()))

# 3. Context variables: the kept chain sees the caller's; what it sets stays inside.
token = a.CTX.set("caller")


async def setter():
    a.CTX.set("inner")
    return a.CTX.get()


def seen():
    m.run(1)
    line = m.log_line()
    return "p1:caller" in line, rt._js_run_sync(setter()), a.CTX.get()


async def seen_in_loop():
    return seen()


print("context", seen(), asyncio.run(seen_in_loop()))
a.CTX.reset(token)

# 4. Re-entrancy: `countdown` crosses inside a crossing three deep; every worker has ended.
print("reentrant", m.countdown(4), m.log_line(), threads())


# 5. KeyboardInterrupt while a crossing waits: the coroutine is cancelled, the call raises
#    KeyboardInterrupt, and no thread is left: with no loop running (asyncio.Runner's own SIGINT
#    handling) and on the worker-thread path.
def interrupt(label):
    timer = threading.Timer(0.3, os.kill, (os.getpid(), signal.SIGINT))
    timer.start()
    start = time.monotonic()
    try:
        m.hold(label)
        result = "returned"
    except KeyboardInterrupt:
        result = "KeyboardInterrupt"
    timer.join()
    return result, time.monotonic() - start < 10


print("interrupt no loop", interrupt("main"), threads())


async def interrupt_in_loop():
    signal.signal(signal.SIGINT, signal.default_int_handler)
    return interrupt("worker")


print("interrupt in loop", asyncio.run(interrupt_in_loop()), threads())
print("events", a.EVENTS)
