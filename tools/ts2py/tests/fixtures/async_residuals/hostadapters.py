# J103-UX (F3): Python's side of `hostio.ts`: the host runs on its own asyncio loop (not a
# boundary's), starts a handler as an eager task where the request arrives and awaits it; `wait`
# settles after a real loop timer.
import asyncio

from __RUNTIME__ import _js_eager_factory


class Host:
    def __init__(self, note):
        self.note = note
        self.handlers = {}


def make_host(note):
    return Host(note)


def on_request(host, name, handler):
    host.handlers[name] = handler


async def wait(ms):
    await asyncio.sleep(ms / 1000)
    return "t"


async def serve(host, name):
    host.note(f"host request {name}")
    loop = asyncio.get_running_loop()
    v = await _js_eager_factory()(loop, host.handlers[name]({"name": name}))
    host.note(f"host answer {name}: {v}")
