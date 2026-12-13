# J103-UX3 (B1): what Node has no counterpart for: the host's loop itself. usage: checks.py <dir>
# 1. While kept work runs on the host's loop (the `race` handler: seconds of microtask work racing
#    a timer) and after it has ended, the host's own work answers as on a loop no kept work ever
#    ran on: a timer beside a `sleep(0)` poller, a pipe reader, a callback from another thread, an
#    executor's answer, `asyncio.timeout`, three signals, a `call_later` with its own context.
# 2. The loop object is never changed: no attribute appears on it, none of its methods is
#    replaced.
# 3. A kept step cancelled while it waits behind kept jobs leaves the queue; the state is dropped
#    with the loop; a loop that is not asyncio's own is refused.
import asyncio
import contextvars
import gc
import os
import signal
import sys
import threading
import time

sys.path.insert(0, sys.argv[1])
from pkg import _ts2py_adapters as a  # noqa: E402
from pkg import _ts2py_runtime as r  # noqa: E402
from pkg import main as m  # noqa: E402


def shadows(loop):
    """Instance attributes that hide a method of the loop's class, and any of ours."""
    return sorted(
        k for k in vars(loop) if k.startswith("_js") or callable(getattr(type(loop), k, None))
    )


async def poll(done, limit=2.0):
    t0 = time.monotonic()
    while not done() and time.monotonic() - t0 < limit:
        await asyncio.sleep(0)
    return done()


async def timer():
    flag = []
    asyncio.get_running_loop().call_later(0.05, flag.append, 1)
    return await poll(lambda: bool(flag))


async def reader():
    loop = asyncio.get_running_loop()
    rd, wr = os.pipe()
    got = []
    loop.add_reader(rd, lambda: got.append(os.read(rd, 10)))
    os.write(wr, b"x")
    ok = await poll(lambda: bool(got))
    loop.remove_reader(rd)
    os.close(rd)
    os.close(wr)
    return ok


async def thread():
    loop = asyncio.get_running_loop()
    got = []
    threading.Thread(target=lambda: loop.call_soon_threadsafe(got.append, 1)).start()
    return await poll(lambda: bool(got))


async def executor():
    fut = asyncio.get_running_loop().run_in_executor(None, lambda: 7)
    return await poll(fut.done)


async def deadline():
    t0 = time.monotonic()
    try:
        async with asyncio.timeout(0.05):
            while time.monotonic() - t0 < 2.0:
                await asyncio.sleep(0)
    except TimeoutError:
        return True
    return False


async def signals():
    loop = asyncio.get_running_loop()
    got = []
    loop.add_signal_handler(signal.SIGUSR1, lambda: got.append(1))
    os.kill(os.getpid(), signal.SIGUSR1)
    os.kill(os.getpid(), signal.SIGUSR1)
    await asyncio.sleep(0.05)
    os.kill(os.getpid(), signal.SIGUSR1)
    await asyncio.sleep(0.05)
    loop.remove_signal_handler(signal.SIGUSR1)
    return len(got)


async def context():
    v = contextvars.ContextVar("v", default=0)
    ctx = contextvars.copy_context()

    async def busy():
        for _ in range(5):
            await asyncio.sleep(0)

    asyncio.get_running_loop().call_later(0, lambda: v.set(v.get() + 1), context=ctx)
    await asyncio.gather(busy(), busy())
    await asyncio.sleep(0.02)
    return ctx.get(v, "unset")


HOST_WORK = [timer, reader, thread, executor, deadline, signals, context]


async def host_work(when, kept):
    for work in HOST_WORK:
        answer = await asyncio.wait_for(work(), 8)
        still = "" if kept is None else f" (kept work still running: {not kept.done()})"
        print(f"{when} {work.__name__}: {answer}{still}")


async def cancelled_in_queue():
    """A kept step whose host awaitable settled while kept jobs were ready is cancelled while it
    waits its turn: the next host completion is not held behind it."""
    loop = asyncio.get_running_loop()
    first, second = loop.create_future(), loop.create_future()

    async def jobs(n):
        for _ in range(n):
            await r._js_await(None)

    async def waiter(future):
        return await r._js_await(future)

    busy = asyncio.ensure_future(jobs(40))
    one = asyncio.ensure_future(waiter(first))
    two = asyncio.ensure_future(waiter(second))
    await asyncio.sleep(0)
    first.set_result("first")
    second.set_result("second")
    await asyncio.sleep(0)
    await asyncio.sleep(0)
    state = r._JS_HOST_LOOPS[0][loop]
    queued = len(state.queue)
    one.cancel()
    answer = await asyncio.wait_for(two, 5)
    await busy
    return f"queued {queued}, cancelled {one.cancelled()}, next {answer}, left {len(state.queue)} {state.jobs} {len(state.waits)}"


async def main():
    loop = asyncio.get_running_loop()
    before = shadows(loop)
    await host_work("before", None)
    host = a.make_host(m.note)
    m.build_server(host)
    kept = asyncio.ensure_future(a.serve(host, "race"))
    await asyncio.sleep(0)
    await host_work("during", kept)
    print("kept work still running after the host's:", not kept.done())
    await asyncio.wait_for(kept, 60)
    print("kept:", m.log_line())
    await host_work("after", None)
    print("loop attributes:", before, shadows(loop))
    print("cancelled in queue:", await cancelled_in_queue())
    state = r._JS_HOST_LOOPS[0][loop]
    print("state at rest:", len(state.queue), state.jobs, len(state.waits))


asyncio.run(main())
gc.collect()
print("states left:", len(r._JS_HOST_LOOPS[0]))
try:
    r._js_host(object())
except TypeError as e:
    print("foreign loop:", e)
