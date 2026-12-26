"""The touch log (#200): one line per Read/Edit/Write the agent made, per fact it used, per file
a Bash turn changed. A #204 `LogSegment` at `home/.bantamkit/touch/<repo-id>.jsonl`; paths
only, never content.

Generated since #316 G7 (J95-3): the body is `bantamkit._generated.log`, compiled by crabpot
from `runtime-ts/src/touch/log.ts`, whose header holds the rules (line shapes, the bound on append,
`boundBody`'s fold, the seq counter, `useNames`' anchored header). This module is the Python
surface its Python callers (skillmine's `AGENT_ID`, the `bantamkit.touch` package, the tests and
tools; the generated hook dispatch calls the generated module directly since J95-7B) import:

- the constants as Python values (`TOUCH_OPS` a dict);
- `USE_HEADER` and `AGENT_ID` as compiled `re` patterns, as before (`AGENT_ID.fullmatch(s)` is
  the generated `is_agent_id(s)`: ASCII classes, the whole string);
- `TouchLog` with `path` a `pathlib.Path` and `_seg()` the log's `LogSegment` (touch/graph reads
  both), every call the generated class's;
- `fold_cutoff`, `bound_body`, `current_seq`, `next_seq`, `agent_of`, `use_names` (pairs as
  tuples) and `touch_reducer`, the generated functions.

Line shapes, key order fixed (the bytes are `storage.logsegment.dumps_line`'s):

- touch `{"ts","session","seq","op","path"}`, then `"via"` and `"from"` when given;
- use `{"ts","session","seq","op":"use","fact","kind"}`, `kind` one of `recall_hit`, `save`,
  then `"agent_id"` when the call ran inside a subagent (#266);
- folded `{"ts","session":"","seq":0,"op":"folded","path","n"}`, written by a fold only.

`touch-log` and `touch-bound` compare the two runtimes.
"""

from __future__ import annotations

import os
import re
from pathlib import Path
from typing import Any

from bantamkit._generated import log as _generated
from bantamkit.storage.logsegment import LogSegment

__all__ = [
    "AGENT_ID",
    "TOUCH_LOG_CAP_BYTES",
    "TOUCH_LOG_FOLD_TARGET_BYTES",
    "TOUCH_N_CAP",
    "TOUCH_OPS",
    "TOUCH_TAIL_BYTES",
    "TouchLog",
    "USE_HEADER",
    "agent_of",
    "bound_body",
    "current_seq",
    "fold_cutoff",
    "is_agent_id",
    "next_seq",
    "touch_reducer",
    "use_names",
]

TOUCH_OPS: dict[str, str] = {op: kind for op, kind in _generated.TOUCH_OPS}
TOUCH_TAIL_BYTES = int(_generated.TOUCH_TAIL_BYTES)
TOUCH_LOG_CAP_BYTES = int(_generated.TOUCH_LOG_CAP_BYTES)  # equal to `logsegment.ROTATE_BYTES`
TOUCH_LOG_FOLD_TARGET_BYTES = int(_generated.TOUCH_LOG_FOLD_TARGET_BYTES)
# A folded row's `n` is clamped to +/- this, per row and per sum (#208 item 5): 2**53 - 1.
TOUCH_N_CAP = int(_generated.TOUCH_N_CAP)
USE_HEADER: re.Pattern[str] = _generated.USE_HEADER.program.fast
#: #266: a subagent id the use row may carry; the rule Shiftwork checked at clock-out.
#: `AGENT_ID.fullmatch(s)` answers as the generated `is_agent_id(s)`, whose pattern it is.
AGENT_ID: re.Pattern[str] = _generated.AGENT_ID.program.fast

is_agent_id = _generated.is_agent_id
fold_cutoff = _generated.fold_cutoff
agent_of = _generated.agent_of


def touch_reducer(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """One folded row per path, in code-point path order, keeping the last `ts` and the count.

    `n` is an `int` as before: the generated reducer answers a JS number, an integral float
    (`-0` read from a line) included."""
    out = _generated.touch_reducer(list(rows))
    for row in out:
        n = row["n"]
        if isinstance(n, float) and n.is_integer():
            row["n"] = int(n)
    return out


def bound_body(data: bytes) -> bytes:
    """What a bounding fold writes for a live log `data`; at most `TOUCH_LOG_FOLD_TARGET_BYTES`."""
    return bytes(_generated.bound_body(data))


def current_seq(state_dir: str, session: str) -> int:
    """The session's last ordinal; 0 when there is none or it cannot be read."""
    return _generated.current_seq(os.fspath(state_dir), session)


def next_seq(state_dir: str, session: str) -> int:
    """Lock, read, +1, write (temp then rename), return. Raises `OSError` when unwritable."""
    return _generated.next_seq(os.fspath(state_dir), session)


def use_names(tool: str, tool_input: dict[str, Any], response: Any) -> list[tuple[str, str]]:
    """`(fact, kind)` pairs a bantamkit tool call used: the saved name, or each recalled header."""
    return [(fact, kind) for fact, kind in _generated.use_names(tool, tool_input, response)]


class TouchLog:
    """The per-repo touch log: the generated `TouchLog` under the Python names."""

    def __init__(self, home: Path | str, repo_id: str) -> None:
        self._log = _generated.TouchLog(os.fspath(home), repo_id)
        self.path = Path(self._log.path)

    @property
    def skipped(self) -> int:
        """Lines skipped by the last `read` or `tail`."""
        return self._log.skipped

    @skipped.setter
    def skipped(self, value: int) -> None:
        self._log.skipped = value

    def _seg(self) -> LogSegment:
        return LogSegment(self.path)

    def bound(self) -> bool:
        """Rewrite the live file as `bound_body` of it, under the lock. Never raises."""
        return self._log.bound()

    def append_touch(
        self,
        session: str,
        seq: int,
        op: str,
        path: str,
        via: str | None = None,
        frm: int | None = None,
        ts: str | None = None,
    ) -> bool:
        return self._log.appendTouch(session, seq, op, path, via, frm, ts)

    def append_use(
        self,
        session: str,
        seq: int,
        fact: str,
        kind: str,
        ts: str | None = None,
        agent_id: str | None = None,
    ) -> bool:
        return self._log.appendUse(session, seq, fact, kind, ts, agent_id)

    def read(self) -> list[dict[str, Any]]:
        return self._log.read()

    def tail(self, session: str, after_seq: int) -> list[dict[str, Any]]:
        """This session's rows with `seq > after_seq`, from the last `TOUCH_TAIL_BYTES`."""
        return self._log.tail(session, after_seq)
