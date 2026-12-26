"""`memory_recall({file})` (#200, E1-C): the facts linked to a tracked file, and its last touch.

Generated since #316 G7 (J95-5): the body is `bantamkit._generated.recallfile`, compiled by
crabpot from `runtime-ts/src/touch/recallfile.ts`, whose header holds the rules; the
generated memory component calls its `file_links` directly. This module is the Python surface
the hand-written callers (mcpserver, the tests, the conformance reference) import: the sentences
as Python strings, `last_touch` answering a tuple, `history_line` over a `Repo`.

The six sentences are the tool's whole vocabulary for this mode, byte-identical on both
runtimes; `wire.mjs`'s `memory-recall-file` session compares the two servers and pins
`FILE_UNKNOWN` and `RECALL_NEEDS_QUERY_OR_FILE` per side.

- `RECALL_NEEDS_QUERY_OR_FILE` is a tool ERROR (`MemoryValidationError`), raised by the handler
  when neither argument was given; the other five are replies.
- `QUERY_IGNORED` is the reply's second line whenever `query` came with `file` (plan Q5: the
  query is ignored and the reply says so; filtering by it is not in the spec).

The reply's first line is `history_line`: `[file] <suffix> — last touched <YYYY-MM-DD> (<op>)`,
`last touched never` when the touch log holds no row for the path, then `; last commit <sha7>
<subject>` when `git log -1` names one. The linked facts follow in `linked_names` order: strong
edges in the graph's order, then weak edges by decayed co-use weight (the usage half-life, as
`touch.context.context_weights` decays them) descending, then by name.
"""

from __future__ import annotations

from typing import Any

from bantamkit._generated import recallfile as _generated

from .refs import FileSet
from .repo import Repo, _plain

__all__ = [
    "AMBIGUOUS_SHOWN",
    "FILE_AMBIGUOUS",
    "FILE_NOT_IN_REPO",
    "FILE_NO_FACTS",
    "FILE_UNKNOWN",
    "QUERY_IGNORED",
    "RECALL_NEEDS_QUERY_OR_FILE",
    "ambiguous",
    "history_line",
    "last_touch",
    "linked_names",
    "normalize_file",
]

RECALL_NEEDS_QUERY_OR_FILE: str = _generated.RECALL_NEEDS_QUERY_OR_FILE
FILE_NOT_IN_REPO: str = _generated.FILE_NOT_IN_REPO
FILE_UNKNOWN: str = _generated.FILE_UNKNOWN
FILE_AMBIGUOUS: str = _generated.FILE_AMBIGUOUS
FILE_NO_FACTS: str = _generated.FILE_NO_FACTS
QUERY_IGNORED: str = _generated.QUERY_IGNORED
AMBIGUOUS_SHOWN = int(_generated.AMBIGUOUS_SHOWN)


def normalize_file(file: str) -> str:
    """The argument as `FileSet.matches` takes it: stripped, `\\` read as `/` (a Windows path)."""
    return _generated.normalize_file(file)


def ambiguous(file: str, matches: list[str], fs: FileSet) -> str:
    """`FILE_AMBIGUOUS`: the matches' shortest suffixes by code point, the first five, `(+k)`."""
    return _generated.ambiguous(file, list(matches), fs)


def last_touch(rows: list[dict[str, Any]], path: str) -> tuple[str, str] | None:
    """`(ts, op)` of the newest touch row of `path`; a tie keeps the later line."""
    got = _generated.last_touch(list(rows), path)
    return None if got is None else (got[0], got[1])


def history_line(repo: Repo, path: str, rows: list[dict[str, Any]], display: str) -> str:
    return _generated.history_line(_plain(repo), path, list(rows), display)


# J95-5 three-way sweep findings F5 and F6, ruled by the owner 2026-12-05 "as Node" (landed in
# J95-F): `linked_names` is the generated module's. F5 a `now` that is not a ledger stamp weighs
# the weak edges NaN and answers (the hand-written `usage._parse` raised ValueError); F6 a `strong`
# or `weak` that is not a mapping, a strong entry that is not a list or a weak entry that is not a
# mapping is no edges from it (the hand-written module raised AttributeError / TypeError).


def linked_names(graph: dict[str, Any], path: str, now: str) -> list[str]:
    """Strong-edge facts in graph order, then weak-only ones by decayed weight desc, then name."""
    return _generated.linked_names(graph, path, now)
