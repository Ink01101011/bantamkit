# J103-UM1: Python's side of the mixed-mode probe's kept adapters (`io.ts`): each an `async def`
# that settles after a real loop turn, as Node's settles after a timer. `CTX` lets the Python-only
# checks see which context variables a kept function reads (`unset` unless a caller sets it);
# `hang` lets them interrupt a crossing that is still running.
import asyncio
import contextvars
import time

from __RUNTIME__ import _JsError

CTX = contextvars.ContextVar("ctx", default="unset")
EVENTS = []


async def pause(label):
    await asyncio.sleep(0.001)
    return f"{label}:{CTX.get()}"


async def fail_soon(why):
    await asyncio.sleep(0.001)
    raise _JsError(f"soon {why}")


async def hang(label):
    EVENTS.append(f"hang {label}")
    try:
        await asyncio.sleep(30)
    except asyncio.CancelledError:
        # Slow to wind down, so a crossing that stopped waiting before its worker ended is seen
        # leaving the worker behind.
        time.sleep(0.2)
        EVENTS.append(f"cancelled {label}")
        raise
    return label
