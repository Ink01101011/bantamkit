"""`memory_recall({file})` (#200, E1-C): the facts linked to a tracked file, and its last touch.

Generated since #316 G7 (J95-5): the body is `bantamkit._generated.recallfile`, compiled by
`tools/ts2py` from `runtime-ts/src/touch/recallfile.ts`, whose header holds the rules; the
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
from bantamkit.memory.usage import _parse as _parse_ts

from .refs import FileSet
from .repo import Repo, _plain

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


# J95-5 three-way sweep findings F5 and F6, each pinned UNRULED in `touch-graph`
# (`lib/g7_j95b.mjs`) and kept here as the hand-written module answered until the owner rules (the
# generated `linkedNames`, which `memory_recall file=` calls, answers as Node): F5 a `now` that is
# not a ledger stamp raised ValueError (`usage._parse`), where Node weighs the weak edges NaN and
# answers; F6 a `strong` or `weak` that is not a mapping (`null`, a list), a path's strong entry
# that is not iterable or its weak entry a non-empty non-mapping raised (AttributeError,
# TypeError), where Node answers no edges from it. The checks run in the hand-written order.


def _hand_written_refusals(graph: dict[str, Any], path: str, now: str) -> None:
    for _edge in graph.get("strong", {}).get(path, []) or []:
        pass
    _parse_ts(now)
    (graph.get("weak", {}).get(path, {}) or {}).items()


def linked_names(graph: dict[str, Any], path: str, now: str) -> list[str]:
    """Strong-edge facts in graph order, then weak-only ones by decayed weight desc, then name."""
    _hand_written_refusals(graph, path, now)
    return _generated.linked_names(graph, path, now)
