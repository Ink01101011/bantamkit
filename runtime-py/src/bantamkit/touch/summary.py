"""The B summaries (#200, E1-B): one short line about what was edited, read off the touch log.

Generated since #316 G7 (J95-1C): the body is `bantamkit._generated.summary`, compiled by
crabpot from `runtime-ts/src/touch/summary.ts`. This module is the Python surface its Python
callers (the `bantamkit.touch` package, the tests) import; the generated hook dispatch calls the
generated module directly since J95-7B.

- At SessionStart (`startup`, `resume`, `clear`): `last_session_line`, the PREVIOUS session in
  this repo -- the files it edited, the commits made while it ran (from `git log`), and how many
  files are uncommitted now.
- At SessionStart with `source == "compact"`: `compact_line`, the files THIS session edited
  before the compaction. PreCompact already lists the reads, so this lists edits only.

Reads are never listed. Silence is the empty string: no edits and no commits say nothing. Every
line is cut by `cap_bytes(line, SUMMARY_MAX)`, 600 BYTES of UTF-8, never inside a character; a
lone surrogate counts as U+FFFD's three bytes and is never refused (owner ruling 2026-12-04 Q8).
The bytes do not count against SessionStart's 3000-byte memory blocks; the line is its own part.

Rules both runtimes hold (`touch-summary` compares them):

- the rows considered are touch rows, `op` in `read`/`edit`/`write`, with a ledger stamp `ts`
  (`YYYY-MM-DDTHH:MM:SSZ`); `folded` and `use` rows, and a row with any other `ts`, are skipped;
- "edited" is the distinct paths with `op` `edit` or `write` (bash-turn included), most
  recently touched first: by `seq` descending, a tie (or a missing `seq`) by later log position;
- `previous_session` is the session, other than `current` and other than `""`, whose latest
  touch `ts` is greatest; a tie on that `ts` goes to the smaller session id by code point;
- the age is `now` minus the session's latest touch `ts`, floored, never negative; a `now` that
  is not a ledger stamp raises ValueError (owner ruling 2026-12-04 Q10; the generated module's
  RangeError, which is one).
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from bantamkit._generated import summary as _generated
from bantamkit.memory.usage import _parse as _parse_ts

__all__ = [
    "COMPACT_FILES",
    "SUMMARY_COMMITS",
    "SUMMARY_COMMIT_GRACE_S",
    "SUMMARY_FILES",
    "SUMMARY_MAX",
    "SUMMARY_SUBJECT_MAX",
    "age_text",
    "cap_bytes",
    "compact_line",
    "last_session_line",
    "previous_session",
    "shift_ts",
    "uncommitted_count",
]

SUMMARY_MAX = int(_generated.SUMMARY_MAX)
SUMMARY_COMMIT_GRACE_S = int(_generated.SUMMARY_COMMIT_GRACE_S)
SUMMARY_FILES = int(_generated.SUMMARY_FILES)
SUMMARY_COMMITS = int(_generated.SUMMARY_COMMITS)
SUMMARY_SUBJECT_MAX = int(_generated.SUMMARY_SUBJECT_MAX)
COMPACT_FILES = int(_generated.COMPACT_FILES)

cap_bytes = _generated.cap_bytes
age_text = _generated.age_text
uncommitted_count = _generated.uncommitted_count


def shift_ts(ts: str, seconds: int) -> str:
    """The ledger stamp `seconds` after `ts` (same `YYYY-MM-DDTHH:MM:SSZ` shape).

    A `ts` that is not a ledger stamp raises ValueError (`usage._parse`'s sentence), as before."""
    _parse_ts(ts)
    return _generated.shift_ts(ts, seconds)


def previous_session(
    rows: list[dict[str, Any]], current: str
) -> tuple[str, list[dict[str, Any]]] | None:
    got = _generated.previous_session(list(rows), current)
    return None if got is None else (got[0], got[1])


def last_session_line(
    rows: list[dict[str, Any]],
    now: str,
    display: Callable[[str], str],
    commits: list[str],
    uncommitted: int,
) -> str:
    return _generated.last_session_line(list(rows), now, display, list(commits), uncommitted)


def compact_line(rows: list[dict[str, Any]], session: str, display: Callable[[str], str]) -> str:
    return _generated.compact_line(list(rows), session, display)
