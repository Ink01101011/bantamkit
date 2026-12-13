# J103-UX (F3): Python's side of `io.ts`. `wait` settles after a real loop timer; `read_one` after
# a socket pair's far end writes a byte (an I/O event the selector reads); `from_thread` after an
# executor call (its answer handed to the loop from another thread).
import asyncio
import os
import socket


async def wait(label, ms):
    await asyncio.sleep(ms / 1000)
    return label


async def read_one():
    loop = asyncio.get_running_loop()
    a, b = socket.socketpair()
    a.setblocking(False)
    b.setblocking(False)
    try:
        loop.call_soon(a.send, b"x")
        data = await loop.sock_recv(b, 1)
    finally:
        a.close()
        b.close()
    return data.decode()


async def from_thread():
    await asyncio.get_running_loop().run_in_executor(None, os.stat, ".")
    return "f"
