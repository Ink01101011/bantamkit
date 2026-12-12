# J103-UM2: Python's side of the probe's adapters (`io.ts`). `wait` is an `async def` that settles
# after a real loop timer, as Node's settles after a timer; `src` an async iterator whose
# `__anext__` and `aclose` (JS's `next` and `return`) each take one loop turn, as each of Node's
# takes one microtask turn. `hang` lets the Python-only checks interrupt a crossing that waits.
import asyncio

from __RUNTIME__ import _JsError

EVENTS = []


async def wait(label, ms):
    if ms < 0:
        EVENTS.append(f"hang {label}")
        try:
            await asyncio.sleep(30)
        except asyncio.CancelledError:
            EVENTS.append(f"cancelled {label}")
            raise
    await asyncio.sleep(ms / 1000)
    return label


class _Src:
    def __init__(self, n, fail_at, note):
        self.n = n
        self.fail_at = fail_at
        self.note = note
        self.i = 0

    def __aiter__(self):
        return self

    async def __anext__(self):
        self.note(f"next {self.i}")
        await asyncio.sleep(0)
        if self.i == self.fail_at:
            raise _JsError("src fail")
        if self.i >= self.n:
            raise StopAsyncIteration
        self.i += 1
        return self.i

    async def aclose(self):
        self.note("return")
        await asyncio.sleep(0)


def src(n, fail_at, note):
    return _Src(n, fail_at, note)
