"""Writes made by Bash, once per turn (#200, E5): `git status` at UserPromptSubmit against `git
status` at Stop. A path already dirty before the turn is caught by its stat moving.

Generated since #316 G7 (J95-4): the body is `bantamkit._generated.bashturn`, compiled by
`tools/ts2py` from `runtime-ts/src/touch/bashturn.ts`, whose header holds the rules. This module is
the Python surface the tests and `tools/conformance/ref/touch_ref.py` import (the hook arms,
generated since J95-7B, call the generated module directly): a snapshot is a `dict` of `path ->
[xy, mtime_ns, size]` lists (the generated `Map` converted at the crossing), `load_turn` answers
`(seq, dict)`.

`snapshot` reads `git status --porcelain=v1 -z -uall` into `path -> [xy, mtime_ns, size]`
(`mtime_ns` a decimal string, past 2**53; `"-"` and `-1` when the path cannot be statted, a
deletion). A rename or copy entry `R  new\\0old` keys on `new`; the source path is skipped.
`changed` is every path added, removed or whose triple moved, in code-point order. The turn
is kept in `<hooks>/ledger-<session>.turn.json` (the ledger file-name rule), so Retention's
7-day ledger rule prunes it and PostCompact's unlink of `ledger-<session>.json` leaves it.

`touch-turn` compares the two runtimes.
"""

from __future__ import annotations

import re
from typing import Any

from bantamkit._generated import bashturn as _generated
from bantamkit._generated._ts2py_runtime import _JsMap

from .repo import Repo, _plain

_UNSAFE = re.compile(r"[^A-Za-z0-9_-]")  # the ledger file-name rule, `hookadapter._LEDGER_UNSAFE`


def _dict(snap: _JsMap) -> dict[str, Any]:
    return {k: v for k, v in snap}


def snapshot(repo: Repo) -> dict[str, list[Any]] | None:
    snap = _generated.snapshot(_plain(repo))
    return None if snap is None else _dict(snap)


# J95-4 three-way sweep findings F2-F4, ruled by the owner 2026-12-05 "as Node" (landed in J95-F):
# `changed`, `save_turn` and `load_turn` are the generated module's. F2 `changed` compares entries
# by their `JSON.stringify` text (`true` is not `1`, a `null` entry is not an absent one); F3
# `save_turn` writes integer-like keys first in numeric order (`2`, `10`, `a`), as a JS object
# orders them; F4 `load_turn` refuses `NaN` (`JSON.parse`: no turn) and orders integer-like keys
# first. The hand-written answers (Python `!=`, `sort_keys`, CPython's parser) were held here until
# J95-F.


def _map(snap: dict[str, list[Any]]) -> _JsMap:
    return _JsMap([[k, v] for k, v in snap.items()])


def changed(before: dict[str, list[Any]], after: dict[str, list[Any]]) -> list[str]:
    return list(_generated.changed(_map(before), _map(after)))


def save_turn(state_dir: str, session: str, snap: dict[str, list[Any]], seq: int) -> None:
    """`{"seq", "status"}`, temp then rename. Raises `OSError` when unwritable."""
    _generated.save_turn(state_dir, session, _map(snap), seq)


def load_turn(state_dir: str, session: str) -> tuple[int, dict[str, list[Any]]] | None:
    got = _generated.load_turn(state_dir, session)
    if got is None:
        return None
    seq = got[0]
    if isinstance(seq, float):
        seq = int(seq)  # `JSON.parse` cannot tell `7.0` from `7`; only an integral one is answered
    return seq, _dict(got[1])
