"""What the session touched, as ranking context (#200, E1-A and E3).

Generated since #316 G7 (J95-3): the body is `bantamkit._generated.context`, compiled by
crabpot from `runtime-ts/src/touch/context.ts`, whose header holds the rules. This module is
the Python surface its Python callers (the `hookadapter` shim's `via_enabled` seam, the tests,
`tools/eval/recall`) import; the generated hook dispatch calls the generated module directly since
J95-7B.

`window` is the paths this session read, edited or wrote in its last `TOUCH_WINDOW` tool
calls, most recent first. `context_weights` turns them into a per-fact `ctx` in `[0, 1]` for
`retrieval.weight_of`'s `W_CONTEXT` slot: a fact with a STRONG edge (its text names the
file) weighs 1.0; one with only WEAK edges (it was used near a touch of the file) weighs
`CONTEXT_WEAK_SHARE` times its decayed co-use count, capped at 1.0. `via_pick` is the
admission path past the gate: at most `VIA_MAX` fact, strong edges only, off unless
`via_enabled()` (`VIA_ON`, or the operator switch `BANTAMKIT_VIA=on|off`).

A use timestamp that is not a ledger stamp counts as no use (both runtimes skip it).

`VIA_ON` and `CONTEXT_WEAK_SHARE` stay module globals here (the TypeScript has `setViaOn`):
assigning either on this module (`context.VIA_ON = True`, `monkeypatch.setattr`) assigns the
generated module's too, which the generated functions read at call time, so the generated
`component` (the recall's via path) sees it as well.

`touch-context` compares the two runtimes.
"""

from __future__ import annotations

import sys
import types
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from crabpot_runtime import _JsSet

from bantamkit._generated import context as _generated
from bantamkit.memory.usage import _parse as _parse_ts

__all__ = [
    "CONTEXT_WEAK_SHARE",
    "TOUCH_WINDOW",
    "TouchContext",
    "VIA_ENV",
    "VIA_MAX",
    "VIA_ON",
    "context_weights",
    "via_enabled",
    "via_label",
    "via_pick",
    "window",
]

TOUCH_WINDOW = int(_generated.TOUCH_WINDOW)
CONTEXT_WEAK_SHARE = float(_generated.CONTEXT_WEAK_SHARE)
VIA_MAX = int(_generated.VIA_MAX)
VIA_ON = bool(_generated.VIA_ON)  # Task 8 sets this from gold pass 2 (bar: via precision >= 0.8)
VIA_ENV = str(_generated.VIA_ENV)

# Read by the generated code at call time: assigning one here assigns it there too.
_FORWARD: dict[str, Callable[[Any], Any]] = {"VIA_ON": lambda v: v, "CONTEXT_WEAK_SHARE": float}


@dataclass(frozen=True)
class TouchContext:
    weights: dict[str, float]
    strong_window: list[str]
    graph: dict[str, Any] | None


def window(rows: list[dict[str, Any]], seq_now: int) -> list[str]:
    """Paths of `read`/`edit`/`write` rows with `seq > seq_now - TOUCH_WINDOW`, newest first."""
    return _generated.window(list(rows), seq_now)


def context_weights(graph: dict[str, Any], paths: list[str], now: str) -> dict[str, float]:
    """`fact -> ctx`: 1.0 on a strong edge to a window path, else the capped weak share.

    A `now` that is not a ledger stamp raises ValueError (`usage._parse`'s sentence)."""
    _parse_ts(now)
    got = _generated.context_weights(graph, list(paths), now)
    return {fact: float(w) for fact, w in got}


def via_pick(
    graph: dict[str, Any],
    paths: list[str],
    exclude: set[str],
    weigh: Callable[[str], float | None],
) -> tuple[str, str] | None:
    """`(fact, path)`: the first window path holding a strong-edge fact not in `exclude` that
    `weigh` can weigh, its heaviest such fact (ties by name). Weak edges never admit."""
    got = _generated.via_pick(graph, list(paths), _JsSet(list(exclude)), weigh)
    return None if got is None else (got[0], got[1])


def via_label(path: str, graph: dict[str, Any]) -> str:
    """` [via <shortest unique suffix>]`, the suffix the via header carries."""
    return _generated.via_label(path, graph)


def via_enabled() -> bool:
    """`BANTAMKIT_VIA=on` → True, `off` → False, anything else → `VIA_ON`. Read every call."""
    return _generated.via_enabled()


class _Module(types.ModuleType):
    def __setattr__(self, name: str, value: Any) -> None:
        if name in _FORWARD:
            setattr(_generated, name, _FORWARD[name](value))
        super().__setattr__(name, value)


sys.modules[__name__].__class__ = _Module
