"""Writes made by Bash, once per turn (#200, E5): `git status` at UserPromptSubmit against `git
status` at Stop. A path already dirty before the turn is caught by its stat moving.

Generated since #316 G7 (J95-4): the body is `bantamkit._generated.bashturn`, compiled by
`tools/ts2py` from `runtime-ts/src/touch/bashturn.ts`, whose header holds the rules. This module
is the Python surface the hand-written hook arms (`hookadapter._turn_open` / `_turn_close`), the
tests and `tools/conformance/ref/touch_ref.py` import: a snapshot is a `dict` of
`path -> [xy, mtime_ns, size]` lists (the generated `Map` converted at the crossing),
`load_turn` answers `(seq, dict)`. `changed`, `save_turn` and `load_turn` stay hand-written until
the owner rules on the three findings below.

`snapshot` reads `git status --porcelain=v1 -z -uall` into `path -> [xy, mtime_ns, size]`
(`mtime_ns` a decimal string, past 2**53; `"-"` and `-1` when the path cannot be statted, a
deletion). A rename or copy entry `R  new\\0old` keys on `new`; the source path is skipped.
`changed` is every path added, removed or whose triple moved, in code-point order. The turn
is kept in `<hooks>/ledger-<session>.turn.json` (the ledger file-name rule), so Retention's
7-day ledger rule prunes it and PostCompact's unlink of `ledger-<session>.json` leaves it.

`touch-turn` compares the two runtimes.
"""

from __future__ import annotations

import json
import os
import re
from typing import Any

from bantamkit._generated import bashturn as _generated
from bantamkit._generated._ts2py_runtime import _JsMap

from .. import stdlib312 as _stdlib312
from .repo import Repo, _plain

_UNSAFE = re.compile(r"[^A-Za-z0-9_-]")  # the ledger file-name rule, `hookadapter._LEDGER_UNSAFE`


def _dict(snap: _JsMap) -> dict[str, Any]:
    return {k: v for k, v in snap}


def snapshot(repo: Repo) -> dict[str, list[Any]] | None:
    snap = _generated.snapshot(_plain(repo))
    return None if snap is None else _dict(snap)


# J95-4 three-way sweep findings, each pinned UNRULED in `touch-turn` (`lib/g7_j95b.mjs`) and
# kept as the hand-written module answered until the owner rules (the generated `changed`,
# `save_turn` and `load_turn` answer as Node): F2 `changed` compares entries with Python's `!=`
# (`true` equals `1`, a `null` entry equals an absent one, an object's key order is ignored), where
# Node compares their `JSON.stringify` text; F3 `save_turn` writes the keys in code-point order
# (`sort_keys`), where Node writes integer-like keys (`2`, `10`) first, as a JS object orders
# them; F4 `load_turn` reads with CPython's parser (a `NaN` is a number) and keeps the file's key
# order, where Node's `JSON.parse` refuses `NaN` (no turn) and puts integer-like keys first.


def changed(before: dict[str, list[Any]], after: dict[str, list[Any]]) -> list[str]:
    return sorted(p for p in set(before) | set(after) if before.get(p) != after.get(p))


def _turn_path(state_dir: str, session: str) -> str:
    return os.path.join(state_dir, f"ledger-{_UNSAFE.sub('_', session or 'nosession')}.turn.json")


def save_turn(state_dir: str, session: str, snap: dict[str, list[Any]], seq: int) -> None:
    """`{"seq", "status"}`, keys sorted, temp then rename. Raises `OSError` when unwritable."""
    p = _turn_path(state_dir, session)
    os.makedirs(state_dir, exist_ok=True)
    tmp = f"{p}.{os.getpid()}.{os.urandom(4).hex()}.tmp"
    body = json.dumps(
        {"seq": seq, "status": snap}, ensure_ascii=False, separators=(",", ":"), sort_keys=True
    )
    try:
        with open(tmp, "wb") as f:
            f.write(body.encode("utf-8"))
        os.replace(tmp, p)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def load_turn(state_dir: str, session: str) -> tuple[int, dict[str, list[Any]]] | None:
    try:
        with open(_turn_path(state_dir, session), "rb") as f:
            d = _stdlib312.json_loads(f.read().decode("utf-8", errors="replace"))
    except (OSError, ValueError):
        return None
    if not isinstance(d, dict):
        return None
    seq, status = d.get("seq"), d.get("status")
    if isinstance(seq, float) and seq.is_integer():
        seq = int(seq)  # `JSON.parse` cannot tell `7.0` from `7`
    if not isinstance(seq, int) or isinstance(seq, bool) or not isinstance(status, dict):
        return None
    return seq, status
