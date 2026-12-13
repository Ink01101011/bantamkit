# J103-UX3 (B1): Python's side of `io.ts`: the host runs on its own asyncio loop (not a
# boundary's), starts a handler as an eager task where the request arrives and awaits it. `wait`
# settles after a real loop timer, `wait_fail` rejects after one, `read_one` settles after a socket
# pair's far end writes a byte (an I/O event the selector reads), `from_thread` after an executor
# call (its answer handed to the loop from another thread), `pause` after one turn.
import asyncio
import os
import socket

from __RUNTIME__ import _js_eager_factory, _JsError


class Host:
    def __init__(self, note):
        self.note = note
        self.handlers = {}


def make_host(note):
    return Host(note)


def on_request(host, name, handler):
    host.handlers[name] = handler


async def wait(label, ms):
    await asyncio.sleep(ms / 1000)
    return label


async def wait_fail(ms):
    await asyncio.sleep(ms / 1000)
    raise _JsError("host failed")


async def pause(i):
    await asyncio.sleep(0)
    return i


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


async def serve(host, name):
    host.note(f"host request {name}")
    loop = asyncio.get_running_loop()
    v = await _js_eager_factory()(loop, host.handlers[name]({"name": name}))
    host.note(f"host answer {name}: {v}")
