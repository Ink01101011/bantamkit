# J103-UM2: the Python-only half of the concurrent-forms proof (tests/j103_um2.rs). Node has no
# second thread and no SIGINT inside a pending await, and its boundary is not synchronous, so these
# are checked against the no-loop answer of the same probe, not against Node. One line per check.
import asyncio
import gc
import logging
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
from pkg import main as m  # noqa: E402

# What asyncio reports (a task exception never retrieved, a task destroyed while pending).
reports = []


class Catch(logging.Handler):
    def emit(self, record):
        reports.append(record.getMessage())


logging.getLogger("asyncio").addHandler(Catch())
SCENARIOS = ["eager", "allOk", "allFails", "settled", "race", "chains", "arrows", "forAwaits",
             "iterables", "notIterable", "timers"]


def probe(turns):
    return [(m.run(name, turns), m.log_line()) for name in SCENARIOS]


def threads():
    return sorted(t.name for t in threading.enumerate())


# 1. Every scenario crossed while a loop already runs in this thread (the worker-thread path)
#    answers what the no-loop path answers, effects in the same order, turn by turn.
plain = probe(60)


async def inside_a_loop():
    return probe(60)


looped = asyncio.run(inside_a_loop())
gc.collect()
print("loop path equal", looped == plain, len(plain))
print("left behind", threads(), reports)

# 2. A member a rejected Promise.all leaves running is run to its end before the crossing answers
#    (Node runs it to its end after its caller resumes).
print("leftover", m.run("leftover", 0), m.log_line())


async def leftover_in_loop():
    return m.run("leftover", 0), m.log_line()


print("leftover in loop", asyncio.run(leftover_in_loop()), threads())


# 3. KeyboardInterrupt while a Promise.all waits on members that never settle: every member is
#    cancelled, the call raises KeyboardInterrupt, and no thread is left, on both paths.
def interrupt():
    timer = threading.Timer(0.3, os.kill, (os.getpid(), signal.SIGINT))
    timer.start()
    start = time.monotonic()
    try:
        m.run("hang", 0)
        result = "returned"
    except KeyboardInterrupt:
        result = "KeyboardInterrupt"
    timer.join()
    line = m.log_line()
    return result, time.monotonic() - start < 10, line


print("interrupt no loop", interrupt(), threads())


async def interrupt_in_loop():
    signal.signal(signal.SIGINT, signal.default_int_handler)
    return interrupt()


print("interrupt in loop", asyncio.run(interrupt_in_loop()), threads())
gc.collect()
print("events", sorted(a.EVENTS), reports)


# 4. `for await` over what JS iterates synchronously (a string here) is outside the subset, at run
#    time: Node would iterate it.
try:
    m.run("syncIterable", 0)
    print("sync iterable returned")
except TypeError as e:
    print("sync iterable", type(e).__name__, e, threads())
