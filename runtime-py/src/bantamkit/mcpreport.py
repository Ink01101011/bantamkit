"""An analyst that reads BOTH MCP logs and says only what the pair can support.

TWO SOURCES, NEITHER OF WHICH ANSWERS A USEFUL QUESTION ALONE.

*Source A, the host's.* Claude Code writes
`<root>/<cwd-slug>/mcp-logs-bantamkit/<ISO>.jsonl`, where `<root>` is
`~/Library/Caches/claude-cli-nodejs` on macOS and `<cwd-slug>` is the launch cwd with
`/` turned into `-`. Measured on the development machine 2026-08-24: 20 slug
directories, ~1533 records, key set exactly `[cwd, debug|error, sessionId, timestamp]`.
It carries the tool NAME, the ok/fail BIT, the DURATION, the `sessionId` and the `cwd`.
It is the ONLY place a `sessionId` exists -- the server process never sees one.

*Source B, bantamkit's own.* `<store>/events/mcp.jsonl`, contract in
`docs/eventlog.md`: `{v, ts, tool, outcome, detail}`. It carries the OUTCOME the host
flattens into the single word "success" -- `saved` against `duplicate` against
`refused-budget`, `escalate`, which layer answered. It deliberately carries no
`sessionId`, no pid, no path.

So "how long did a dedupe take, and did the session that hit the budget retry?" is a
question about a JOIN, and the join is the hard part of this module.

THE JOIN IS `(ts, tool)` AND IT IS APPROXIMATE. SAY SO, EVERY TIME.

The host stamps when it DISPATCHED; bantamkit stamps when it DECIDED. Under concurrent
in-flight calls the two files can disagree about ORDER, not just about milliseconds:
U5 measured two saves pipelined without waiting and a recall sent last logged first. A
timestamp pair is therefore EVIDENCE, never a key.

The rule this module enforces, and the reason it exists: **an event and a host call are
paired only when the pairing is MUTUALLY UNIQUE.** Candidate edges are built by
tool-equality plus interval containment widened by `window_ms`; the resulting bipartite
graph is split into connected components; a component of exactly one event and exactly
one call is a `matched` pair, and EVERY OTHER component is reported as `ambiguous` with
its two sizes. Nothing is broken by nearest-time, by file order, or by greedy first-fit.
Two same-tool calls close together stay two, and the report says how many.

An analyst that silently attributes an outcome to the wrong session is worse than one
that says it cannot tell. Every derived number here is labelled with the `n` of matched
pairs it came from, and the four counts -- matched, ambiguous, unmatched-event,
unmatched-call -- are printed before any of them.

THE HOST'S LOG IS READ-ONLY AND ITS TEXT IS UNTRUSTED.

Nothing in this module opens a host file for writing, creates a directory under the
root, or globs any `mcp-logs-*` name other than `mcp-logs-bantamkit` -- the other
servers' directories sit right beside it and are not ours to read.

The text is untrusted because it has already leaked: measured 2026-08-24, the host
persisted `input_value={'schema_path': '/Users/k...e-loop/checkpoint.json'}` from a
`validate_json` pydantic failure. That value came through the EXCEPTION TEXT. So the
guard here is STRUCTURAL, not a filter: `HostRecord` has no field that can hold host
text. The message is matched against a closed set of patterns at parse time and then
DROPPED; what survives is a `kind` token from this module's own vocabulary, a tool name
that had to match `[a-z0-9_]{1,64}`, a session id that had to match `[A-Za-z0-9-]{1,64}`,
and integers. A record that matches nothing is counted as `unclassified` and forgotten.
There is no code path that can print a host message, because after `parse_host_line`
no host message exists.

DETERMINISTIC BY CONSTRUCTION. No clock is read. Ordering is total and explicit:
sessions by `(first_ts, id)`, tools and outcomes lexicographically. `p50` is the LOWER
median (`values[(n - 1) // 2]`), an element of the input rather than a mean, so no
float is ever formatted and the two runtimes cannot round apart. Every line is LF, every
number is a bare ASCII integer, and no locale is consulted. Given the same two files,
the same bytes out.

THE OUTPUT SHAPE IS A CROSS-RUNTIME CONTRACT, specified in `docs/mcpreport.md`.

## Generated (#316 G9, J97-3)

The analyst is `runtime-ts/src/mcpreport.ts` compiled by ts2py (`_generated/mcpreport.py`); this
module is its shim. Where the two runtimes answer from their own libraries the TypeScript calls a
seam of `runtime-ts/src/mcpreportseams.ts` (the read, the JSON parse, the stamp's digits, the call
and error patterns, the sort, the median and the durations line, the bucket key, the printed
window, the platform), each an adapter row whose Python half is the code this module held. M1
and M2 of J97-1, M3, M4 and P1 of J97-3 are as the owner ruled them on 2026-12-10 (J97-L;
`docs/porting.md`, "G9 as it stands").

What stays here: the public names and their signatures, the six dataclasses (`HostRecord`,
`HostCall`, `HostScan`, `Event`, `EventScan`, `Join`), `Path` in and out where the hand-written
module took and gave one, the patterns and helpers it named (`_TS`, `_CALL_*`, `_ERROR_TOOL`,
`_TOOL_TOKEN`, `_SESSION_TOKEN`, `_DAYS_BEFORE_MONTH`, `_clean`, `_candidates`, `_p50`,
`_lines_or_none`), and the call-time reads it made: a name a caller rebinds here reaches the
report as it reached the hand-written one (`_sync`, a `[[rebound]]` row per generated name it
lands on; `runtime-py/tests/test_shim_rebinds_mcpreport.py` holds them to c975baf9's answers).
`build_report` with nothing rebound runs the generated pipeline whole, with no conversion.
"""

from __future__ import annotations

import re
import sys
from collections.abc import Sequence
from dataclasses import dataclass, field
from pathlib import Path
from pathlib import PurePath as _PurePath
from typing import Any as _Any

from . import stdlib312 as _stdlib312  # noqa: F401  (a name of the hand-written module)
from ._generated import _ts2py_adapters as _adapters
from ._generated import mcpreport as _g
from ._generated._ts2py_runtime import _JS_UNDEFINED

# J97-X (S2): the generated module's names as first imported, kept on it. `_resync` sets a name a
# caller rebinds here on the generated module (a constant, or a bridge back into this module), and
# `importlib.reload` re-runs this file against it: every capture below (`_G_*`, the constants, the
# originals `_resync` compares with) must read the generated names, not what a rebinding left there,
# or a reload calls its own bridge (`RecursionError`) and keeps the rebound values. So they are put
# back first, and a reload answers as a fresh import.
for _name, _value in vars(_g).setdefault(
    "__bantamkit_generated__", {k: v for k, v in vars(_g).items() if not k.startswith("__")}
).items():
    if vars(_g).get(_name) is not _value:
        setattr(_g, _name, _value)
del _name, _value

#: Overrides the platform default for the host-log root. The default is only KNOWN on
#: macOS (see `default_host_log_root`), so this is what makes the analyst usable at all
#: on Linux and Windows -- and what lets a test run against a fixture tree.
HOST_LOG_ROOT_ENV: str = _g.HOST_LOG_ROOT_ENV

#: The ONLY directory name read under a slug directory. `mcp-logs-clickup` and sixteen
#: others sit beside it; globbing `mcp-logs-*` would read another program's log.
HOST_LOG_DIRNAME: str = _g.HOST_LOG_DIRNAME

#: How far outside the host's `[dispatch, completion]` interval an event's `ts` may fall
#: and still be a CANDIDATE. Not a tolerance for clock skew -- both stamps come from one
#: machine clock -- but for the lag between the component deciding and the host stamping
#: the reply it eventually read. Widening it produces MORE ambiguity, not more matches.
DEFAULT_WINDOW_MS: int = _g.DEFAULT_WINDOW_MS

#: Report format version. Bump when a section, a field or an order changes; both
#: runtimes move together, exactly like `eventlog.SCHEMA_VERSION`.
REPORT_VERSION: int = _g.REPORT_VERSION

#: Outcomes worth asking "and then what?" about. An `escalate` that ended a session and
#: an `escalate` followed by nine more calls are different facts about the same word.
FOLLOW_UP_OUTCOMES = tuple(_g.FOLLOW_UP_OUTCOMES)

#: The patterns, as the hand-written module spelled them, with M1 and M3 as the owner ruled them
#: on 2026-12-10 (J97-L): ASCII digits (`\d` took any decimal digit) and JavaScript's `.`, which
#: stops at CR, U+2028 and U+2029 (Python's stopped only at LF). The generated module matches with
#: the seams' copies of the same patterns (`_ts2py_adapters`); these are read only when a caller
#: rebinds one here, through the bridges below. `\Z`, not `$`, for `_TOOL_TOKEN` (register
#: (nnnn), job67 J67-9): an event-log `tool` of `"x\n"` is not a tool name.
_TOOL_TOKEN = re.compile(r"^[a-z0-9_]{1,64}\Z")
_SESSION_TOKEN = re.compile(r"^[A-Za-z0-9-]{1,64}$")
_CALL_START = re.compile("^Calling MCP tool: ([^\n\r\u2028\u2029]+)$")
_CALL_OK = re.compile("^Tool '([^\n\r\u2028\u2029]+)' completed successfully in ([0-9]+)ms$")
_CALL_FAIL = re.compile("^Tool '([^\n\r\u2028\u2029]+)' failed after ([0-9]+)s:")
_ERROR_TOOL = re.compile(r"^Error executing tool ([a-z0-9_]{1,64}):")
_TS = re.compile(
    r"^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})\.([0-9]{3})Z$"
)
_DAYS_BEFORE_MONTH = (0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334)

#: The generated functions this module calls, held so that a caller's rebinding of the same
#: name (which `_sync` hands to the generated module) never calls back into itself.
_G_PARSE_TIMESTAMP = _g.parse_timestamp
_G_PARSE_HOST_LINE = _g.parse_host_line
_G_PAIR_CALLS = _g.pair_calls
_G_DEFAULT_ROOT = _g.default_host_log_root
_G_RESOLVE_ROOT = _g.resolve_host_log_root
_G_HOST_LOG_FILES = _g.host_log_files
_G_SCAN_HOST_LOG = _g.scan_host_log
_G_PARSE_EVENT_LINE = _g.parse_event_line
_G_SCAN_EVENT_LOG = _g.scan_event_log
_G_ALL_CANDIDATES = _g._all_candidates
_G_JOIN = _g.join
_G_LINES_OR_NONE = _g._lines_or_none
_G_ESCAPE_ASCII = _g.escape_ascii
_G_RENDER = _g.render
_G_BUILD_REPORT = _g.build_report
_G_RESOLVE_EVENT_LOG_PATH = _g.resolve_event_log_path


def parse_timestamp(text: str) -> int | None:
    """`2026-08-23T17:38:47.243Z` -> integer epoch milliseconds, or `None`.

    Hand-rolled rather than `datetime.fromisoformat` for one measured reason and one
    portability reason. Measured: CPython's parser accepts spellings the host never
    writes (`+00:00`, no `Z`, six fractional digits) and, before 3.11, rejected the `Z`
    the host DOES write -- so it is both wider and narrower than the input. Portability:
    `Date.parse` in Node accepts a different set again, and this is a compared field.
    One regex that admits exactly the host's spelling is the same function on both sides
    (the generated `parseTimestamp`, whose body is the `timestampMs` seam: this function's own
    `re` with ASCII digits since J97-L (M1, ruled as Node), `int()` and integer arithmetic).
    """
    _sync()
    return _G_PARSE_TIMESTAMP(text)


def format_timestamp(epoch_ms: int) -> str:
    """The inverse, reusing the event log's formatter so one spelling exists in the repo."""
    from bantamkit.eventlog import format_timestamp as _fmt

    return _fmt(epoch_ms)


# --------------------------------------------------------------------------- source A


@dataclass(frozen=True)
class HostRecord:
    """One classified host line. THERE IS NO FIELD HERE THAT CAN HOLD HOST TEXT.

    `kind` is a token from this module's vocabulary, `tool` passed `[a-z0-9_]{1,64}`,
    `session` passed `[A-Za-z0-9-]{1,64}`, and the rest are integers. That is the whole
    leak guard: not a filter applied on the way out, but an absence of anywhere to put it.
    """

    ts_ms: int
    session: str
    kind: str  # call-start | call-ok | call-fail | error | other
    tool: str | None = None
    duration_ms: int | None = None


def _clean(token: object, pattern: re.Pattern[str]) -> str | None:
    if not isinstance(token, str):
        return None
    return token if pattern.match(token) else None


def parse_host_line(line: str) -> HostRecord | None:
    """One JSONL line -> a `HostRecord`, or `None` for anything unparseable.

    `None` covers a blank line, a truncated tail (the host is appending while this
    reads), a record with no usable timestamp, and a record whose session id is not a
    session id. All four are counted as `unclassified` by the caller and nothing else.
    """
    _sync()
    return _record_out(_G_PARSE_HOST_LINE(line))


@dataclass(frozen=True)
class HostCall:
    """A dispatch paired with its completion. Either end may be missing; say which."""

    tool: str
    session: str
    start_ms: int | None
    end_ms: int | None
    ok: bool | None
    duration_ms: int | None

    @property
    def anchor_ms(self) -> int:
        """The one timestamp the join hangs on when only one end was logged."""
        return self.start_ms if self.start_ms is not None else (self.end_ms or 0)


def pair_calls(records: Sequence[HostRecord]) -> tuple[list[HostCall], int, int]:
    """Dispatches to completions, FIFO within one `(session, tool)`.

    FIFO and not nearest-time, because within one session and one tool the host's own
    file order IS the dispatch order -- it is one writer appending. Across sessions or
    across tools no order is assumed, which is why the queue key carries both.

    Returns the calls plus two honesty counters: dispatches that never completed (the
    process was killed, or the file was rotated mid-call) and completions with no
    dispatch in view (the dispatch is in an earlier file that was rotated away).
    """
    _sync()
    paired = _G_PAIR_CALLS([_record_in(record) for record in records])
    return _paired_out(paired)


@dataclass
class HostScan:
    """What source A yielded, including the reason it yielded nothing."""

    root: Path | None
    missing: str | None  # None | "not-found" | "unknown-platform"
    platform: str = ""
    dirs: int = 0
    files: int = 0
    records: int = 0
    lifecycle: int = 0
    unclassified: int = 0
    errors: int = 0
    errors_with_tool: int = 0
    calls: list[HostCall] = field(default_factory=list)
    incomplete: int = 0
    orphan_completions: int = 0


def default_host_log_root(platform: str, home: Path) -> Path | None:
    """`~/Library/Caches/claude-cli-nodejs` -- ON macOS, AND NOWHERE ELSE.

    Where Claude Code writes this on Linux and on Windows has NOT been measured, and a
    guess dressed as a default would produce an empty report that reads like "nothing
    happened". So off darwin this returns `None`, the report says which platform it is
    on and names `BANTAMKIT_HOST_LOG_ROOT`, and source B is reported alone. That is the
    named limitation in `docs/mcpreport.md`; `CLAUDE.md`'s parity rule is satisfied by
    the analyst RUNNING on Windows and saying what it cannot see, not by pretending.

    The generated `defaultHostLogRoot` decides; the path is `home`'s own join, so a `Path`
    in is the same kind of `Path` out, as it was.
    """
    _sync()
    if _G_DEFAULT_ROOT(platform, str(home)) is None:
        return None
    return home / "Library" / "Caches" / "claude-cli-nodejs"


def resolve_host_log_root(
    env: dict[str, str], platform: str | None = None, home: Path | None = None
) -> Path | None:
    """The override (stripped, as a `Path`), else the platform's default; `home` (else
    `Path.home()`) is asked for only then."""
    _sync()
    found = _G_RESOLVE_ROOT(
        _env_in(env), platform or sys.platform, str(home) if home else _JS_UNDEFINED
    )
    return None if found is None else Path(found)


def host_log_files(root: Path) -> list[Path]:
    """Every `<root>/*/mcp-logs-bantamkit/*.jsonl`, sorted, and NOTHING else.

    The slug directories are listed and each is asked for `mcp-logs-bantamkit` BY NAME.
    No `mcp-logs-*` pattern is ever built, so a sibling server's directory cannot be
    reached by this function even by accident -- `mcp-logs-clickup` is right there.
    """
    _sync()
    return [Path(path) for path in _G_HOST_LOG_FILES(str(root))]


def scan_host_log(root: Path | None, platform: str | None = None) -> HostScan:
    """`platform` is carried into the scan, not read at render time, so an injected
    platform reaches the "unknown on this platform" line and a test can see it."""
    _sync()
    scan = _G_SCAN_HOST_LOG(None if root is None else str(root), platform or sys.platform)
    return _host_scan_out(scan, root)


# --------------------------------------------------------------------------- source B


@dataclass(frozen=True)
class Event:
    ts_ms: int
    tool: str
    outcome: str


@dataclass
class EventScan:
    path: Path | None
    missing: str | None  # None | "not-found" | "off"
    records: int = 0
    unreadable: int = 0
    events: list[Event] = field(default_factory=list)


def parse_event_line(line: str) -> Event | None:
    """One `docs/eventlog.md` record. Wrong `v`, wrong shape or wrong `ts` -> `None`."""
    _sync()
    return _event_out(_G_PARSE_EVENT_LINE(line))


def scan_event_log(path: Path | None) -> EventScan:
    """Reads the live file AND the one rotated generation, because the rotation rule
    keeps `<path>.1` and a report that ignored it would lose the older half of a session.
    """
    _sync()
    if path is not None:
        # The rotated generation's name, as the hand-written module took it: a path with no
        # name (`/`, `.`) raises `ValueError` here, as it did.
        path.with_name(path.name + ".1")
    scan = _G_SCAN_EVENT_LOG(None if path is None else str(path))
    return _event_scan_out(scan, path)


# ------------------------------------------------------------------------------ join


@dataclass
class Join:
    """The whole result of the join, uncertainty first.

    `matched` holds only MUTUALLY UNIQUE pairs. `ambiguous_groups` holds the size of
    every component that was not one-to-one, as `(events, calls)`. Nothing is dropped:
    every event lands in exactly one of matched / ambiguous / unmatched, and so does
    every call.
    """

    window_ms: int
    matched: list[tuple[Event, HostCall]] = field(default_factory=list)
    ambiguous_groups: list[tuple[int, int]] = field(default_factory=list)
    ambiguous_events: int = 0
    ambiguous_calls: int = 0
    unmatched_events: list[Event] = field(default_factory=list)
    unmatched_calls: list[HostCall] = field(default_factory=list)


#: The types the generated join reads as the hand-written one did (J97-X, S7): a timestamp, a
#: call end or a window that is an `int` or a `float` (not a `bool`, not a subclass), a tool and an
#: outcome that are a `str`, and events and calls held in a `list` or a `tuple`.
_NUMBER_TYPES = (int, float)
_ABSENT = object()


def _plain_event(event: _Any) -> bool:
    return (
        type(getattr(event, "ts_ms", _ABSENT)) in _NUMBER_TYPES
        and type(getattr(event, "tool", _ABSENT)) is str
        and type(getattr(event, "outcome", _ABSENT)) is str
    )


def _plain_call(call: _Any) -> bool:
    if type(getattr(call, "tool", _ABSENT)) is not str:
        return False
    for end in (getattr(call, "start_ms", _ABSENT), getattr(call, "end_ms", _ABSENT)):
        if end is not None and type(end) not in _NUMBER_TYPES:
            return False
    return True


def _plain_join(events: _Any, calls: _Any, window_ms: _Any) -> bool:
    """Whether the generated join answers these as the hand-written one did. Anything else (a
    `None` or `'5'` timestamp, a `True` / `1` / unhashable / always-equal tool, a generator, a
    `True` window, a `float` subclass) is answered by the hand-written code itself, below, with
    what it answered at 2ea1bd8e: a match on `==`, a `TypeError` of `<=` or `len()` (J97-X, S7)."""
    return (
        type(window_ms) in _NUMBER_TYPES
        and type(events) in (list, tuple)
        and type(calls) in (list, tuple)
        and all(_plain_event(e) for e in events)
        and all(_plain_call(c) for c in calls)
    )


def _candidates_as_written(
    event: Event, calls: Sequence[HostCall], window_ms: int
) -> list[int]:
    """`_candidates` as 2ea1bd8e wrote it, for what `_plain_join` does not admit."""
    out = []
    for index, call in enumerate(calls):
        if call.tool != event.tool:
            continue
        ends = [t for t in (call.start_ms, call.end_ms) if t is not None]
        if not ends:
            continue
        if min(ends) - window_ms <= event.ts_ms <= max(ends) + window_ms:
            out.append(index)
    return out


def _join_as_written(events: Sequence[Event], calls: Sequence[HostCall], window_ms: int) -> Join:
    """`join` as 2ea1bd8e wrote it, for what `_plain_join` does not admit. A rebound
    `_candidates` is called as the hand-written `join` called it."""
    candidates = (
        _candidates_as_written
        if globals().get("_candidates", _ABSENT) is _ORIGINAL["_candidates"]
        else _candidates
    )
    result = Join(window_ms=window_ms)
    edges = [candidates(event, calls, window_ms) for event in events]
    call_edges: dict[int, list[int]] = {}
    for ei, indexes in enumerate(edges):
        for ci in indexes:
            call_edges.setdefault(ci, []).append(ei)

    seen_events: set[int] = set()
    seen_calls: set[int] = set()
    groups: list[tuple[list[int], list[int]]] = []
    for start in range(len(events)):
        if start in seen_events:
            continue
        stack = [("e", start)]
        seen_events.add(start)
        group_events: list[int] = []
        group_calls: list[int] = []
        while stack:
            side, index = stack.pop()
            if side == "e":
                group_events.append(index)
                for ci in edges[index]:
                    if ci not in seen_calls:
                        seen_calls.add(ci)
                        stack.append(("c", ci))
            else:
                group_calls.append(index)
                for ei in call_edges.get(index, ()):
                    if ei not in seen_events:
                        seen_events.add(ei)
                        stack.append(("e", ei))
        groups.append((sorted(group_events), sorted(group_calls)))

    for group_events, group_calls in groups:
        if len(group_events) == 1 and len(group_calls) == 1:
            result.matched.append((events[group_events[0]], calls[group_calls[0]]))
        elif len(group_events) == 1 and not group_calls:
            result.unmatched_events.append(events[group_events[0]])
        else:
            result.ambiguous_groups.append((len(group_events), len(group_calls)))
            result.ambiguous_events += len(group_events)
            result.ambiguous_calls += len(group_calls)
    for ci, call in enumerate(calls):
        if ci not in seen_calls:
            result.unmatched_calls.append(call)
    result.matched.sort(key=lambda pair: (pair[0].ts_ms, pair[0].tool, pair[0].outcome))
    result.ambiguous_groups.sort()
    return result


def _candidates(event: Event, calls: Sequence[HostCall], window_ms: int) -> list[int]:
    """The indexes of `calls` that are candidates for `event`, ascending (the generated
    `allCandidates` asked for one event)."""
    if not _plain_join((event,), calls, window_ms):
        return _candidates_as_written(event, calls, window_ms)
    _sync()
    memo: dict[int, _Any] = {}
    return list(
        _G_ALL_CANDIDATES([_event_in(event)], [_call_in(c, memo) for c in calls], window_ms)[0]
    )


def join(events: Sequence[Event], calls: Sequence[HostCall], window_ms: int) -> Join:
    """Mutual uniqueness or nothing. See the module docstring for why.

    A greedy nearest-time pass would produce a bigger `matched` number and a report that
    lies about which session an outcome belongs to. The component rule cannot: an event
    whose candidate call is also some other event's candidate is not paired with it, and
    both land in one ambiguous group whose sizes are printed.
    """
    if not _plain_join(events, calls, window_ms):
        return _join_as_written(events, calls, window_ms)
    _sync()
    event_list = list(events)
    call_list = list(calls)
    memo: dict[int, _Any] = {}
    event_dicts = [_event_in(e) for e in event_list]
    call_dicts = [_call_in(c, memo) for c in call_list]
    joined = _G_JOIN(event_dicts, call_dicts, window_ms)
    back: dict[int, _Any] = {id(d): o for d, o in zip(event_dicts, event_list, strict=True)}
    back.update({id(d): o for d, o in zip(call_dicts, call_list, strict=True)})
    return _join_out(joined, back)


# ---------------------------------------------------------------------------- report


def _p50(values: Sequence[int]) -> int:
    """The LOWER median: an element of the input, never a mean (the `p50` seam's Python half).

    A mean of two integers is a float, a float has to be formatted, and two runtimes
    format floats differently at the edges. This is the same reason `docs/eventlog.md`
    builds `ts` from an integer millisecond count.
    """
    return _adapters.mr_p50(values)


def _lines_or_none(lines: list[str]) -> list[str]:
    if type(lines) is not list:
        # The hand-written truth test, for `None` or a tuple (J97-X, S7; the generated one reads
        # `.length`).
        return lines if lines else ["(none)"]
    _sync()
    return _G_LINES_OR_NONE(lines)


def escape_ascii(text: str) -> str:
    """The two input paths, spelled in ASCII.

    `docs/mcpreport.md` promises an ASCII report, and the two paths it echoes are the only
    bytes in it that come from outside a closed vocabulary. Measured 2026-10-13 (#187): a
    root named `แคช-😀` reached stdout verbatim. Every character outside printable ASCII
    (0x20-0x7E) becomes `\\uXXXX`, lowercase hex, one escape per UTF-16 code unit -- so a
    character outside the BMP is written as its surrogate pair -- and nothing else is
    touched: a backslash stays a backslash, so a Windows path reads as typed. Not
    `json.dumps`, which would also escape `\\` and `"`; not `ascii()`, which spells astral
    characters `\\U0001f600`.

    Anything that is not a `str` is answered by the hand-written loop (`_escape_ascii_of`), as it
    was before #316 G9 (J97-L restored it): `escape_ascii(5)` raises `TypeError` (`'int' object
    is not iterable`), where the generated function answered `''`.
    """
    _sync()
    if not isinstance(text, str):
        return _escape_ascii_of(text)
    return _G_ESCAPE_ASCII(text)


def _escape_ascii_of(text: _Any) -> str:
    """The hand-written `escape_ascii` body of 885af931, for an argument that is not a `str`."""
    out: list[str] = []
    for char in text:
        cp = ord(char)
        if 0x20 <= cp <= 0x7E:
            out.append(char)
        elif cp > 0xFFFF:
            cp -= 0x10000
            out.append(f"\\u{0xD800 + (cp >> 10):04x}\\u{0xDC00 + (cp & 0x3FF):04x}")
        else:
            out.append(f"\\u{cp:04x}")
    return "".join(out)


def render(host: HostScan, events: EventScan, joined: Join) -> str:
    """The report, as the bytes `docs/mcpreport.md` specifies. No clock is read here."""
    _sync()
    memo: dict[int, _Any] = {}
    return _G_RENDER(_host_scan_in(host, memo), _event_scan_in(events), _join_in(joined, memo))


def build_report(
    env: dict[str, str],
    event_log_path: Path | None,
    window_ms: int = DEFAULT_WINDOW_MS,
    platform: str | None = None,
    home: Path | None = None,
) -> str:
    _sync()
    plat = platform or sys.platform
    if (event_log_path is not None and not (
        isinstance(event_log_path, _PurePath) and event_log_path.name
    )) or type(window_ms) not in _NUMBER_TYPES:
        # A path the rotated generation cannot be named beside (`/`, `.`), or no path at all:
        # the hand-written steps in their order, so the scan of source A runs (and raises what
        # it raises) before `scan_event_log` refuses it, as it did. So is a window that is not an
        # `int` or a `float`: `None` stays `None` (the generated `?? 250` made it 250), and `True`
        # is the hand-written join's 1 (J97-X, S7).
        root = resolve_host_log_root(env, platform=plat, home=home)
        host = scan_host_log(root, plat)
        events = scan_event_log(event_log_path)
        return render(host, events, join(events.events, host.calls, window_ms))
    options: dict[str, _Any] = {"windowMs": window_ms, "platform": plat}
    if home:
        options["home"] = str(home)
    return _G_BUILD_REPORT(
        _env_in(env), None if event_log_path is None else str(event_log_path), options
    )


def resolve_event_log_path(
    env: dict[str, str], store: str | None = None, start: str | None = None
) -> Path | None:
    """Where source B would be for THIS invocation, resolved exactly as the server does.

    One vocabulary for `BANTAMKIT_EVENT_LOG`, not two: `eventlog.resolve_path` decides
    off / default / literal, and this only supplies the store root it needs. The root
    comes from `--store` when given and otherwise from `discover_project_store`, which
    walks up and DESIGNATES without creating anything -- so asking for a report never
    brings a store into existence.

    A pinned `BANTAMKIT_MEMORY_DIR` that does not exist makes the walk raise. That is a
    real answer, not a crash to hide: the report then names the path the walk would have
    designated, and the `not found at` line says the rest.
    """
    got = _G_RESOLVE_EVENT_LOG_PATH(
        _env_in(env),
        str(Path(store)) if store else None,
        None if start is None else str(start),
    )
    return None if got is None else Path(got)


# --- the generated module's values, as this module's ---------------------------------------
#
# The generated code reads JS values: a record, a call, an event and a scan are dicts keyed by
# the TypeScript's field names. These convert at the edge of a direct call; `build_report`, with
# nothing rebound, never converts.


def _env_in(env: _Any) -> dict[str, _Any]:
    """The environment as the generated code reads it: a dict (`env.get` on anything else, as
    the hand-written module asked)."""
    return (
        env
        if type(env) is dict
        else {key: env.get(key) for key in (HOST_LOG_ROOT_ENV, "BANTAMKIT_EVENT_LOG")}
    )


def _record_in(record: _Any) -> dict[str, _Any]:
    return {
        "tsMs": record.ts_ms,
        "session": record.session,
        "kind": record.kind,
        "tool": record.tool,
        "durationMs": record.duration_ms,
    }


def _record_out(found: _Any) -> HostRecord | None:
    if found is None:
        return None
    return HostRecord(
        found["tsMs"], found["session"], found["kind"], found["tool"], found["durationMs"]
    )


def _call_in(call: _Any, memo: dict[int, _Any]) -> dict[str, _Any]:
    """One call as a dict, the same dict for the same call (`render` asks `c is not call`)."""
    held = memo.get(id(call))
    if held is not None:
        return held[0]
    found = {
        "tool": call.tool,
        "session": call.session,
        "startMs": call.start_ms,
        "endMs": call.end_ms,
        "ok": call.ok,
        "durationMs": call.duration_ms,
    }
    memo[id(call)] = (found, call)
    return found


def _call_out(found: dict[str, _Any]) -> HostCall:
    return HostCall(
        found["tool"],
        found["session"],
        found["startMs"],
        found["endMs"],
        found["ok"],
        found["durationMs"],
    )


def _event_in(event: _Any) -> dict[str, _Any]:
    return {"tsMs": event.ts_ms, "tool": event.tool, "outcome": event.outcome}


def _event_out(found: _Any) -> Event | None:
    if found is None:
        return None
    return Event(found["tsMs"], found["tool"], found["outcome"])


def _paired_out(paired: _Any) -> tuple[list[HostCall], int, int]:
    return (
        [_call_out(c) for c in paired["calls"]],
        paired["incomplete"],
        paired["orphanCompletions"],
    )


def _host_scan_out(scan: dict[str, _Any], root: _Any) -> HostScan:
    return HostScan(
        root=root,
        missing=scan["missing"],
        platform=scan["platform"],
        dirs=scan["dirs"],
        files=scan["files"],
        records=scan["records"],
        lifecycle=scan["lifecycle"],
        unclassified=scan["unclassified"],
        errors=scan["errors"],
        errors_with_tool=scan["errorsWithTool"],
        calls=[_call_out(c) for c in scan["calls"]],
        incomplete=scan["incomplete"],
        orphan_completions=scan["orphanCompletions"],
    )


def _host_scan_in(host: _Any, memo: dict[int, _Any]) -> dict[str, _Any]:
    return {
        "root": str(host.root),
        "missing": host.missing,
        "platform": host.platform,
        "dirs": host.dirs,
        "files": host.files,
        "records": host.records,
        "lifecycle": host.lifecycle,
        "unclassified": host.unclassified,
        "errors": host.errors,
        "errorsWithTool": host.errors_with_tool,
        "calls": [_call_in(c, memo) for c in host.calls],
        "incomplete": host.incomplete,
        "orphanCompletions": host.orphan_completions,
    }


def _event_scan_out(scan: dict[str, _Any], path: _Any) -> EventScan:
    return EventScan(
        path=path,
        missing=scan["missing"],
        records=scan["records"],
        unreadable=scan["unreadable"],
        events=[_event_out(e) for e in scan["events"]],  # type: ignore[misc]
    )


def _event_scan_in(events: _Any) -> dict[str, _Any]:
    return {
        "path": str(events.path),
        "missing": events.missing,
        "records": events.records,
        "unreadable": events.unreadable,
        "events": [_event_in(e) for e in events.events],
    }


def _join_out(joined: dict[str, _Any], back: dict[int, _Any]) -> Join:
    result = Join(window_ms=joined["windowMs"])
    result.matched = [(back[id(pair[0])], back[id(pair[1])]) for pair in joined["matched"]]
    result.ambiguous_groups = [(group[0], group[1]) for group in joined["ambiguousGroups"]]
    result.ambiguous_events = joined["ambiguousEvents"]
    result.ambiguous_calls = joined["ambiguousCalls"]
    result.unmatched_events = [back[id(e)] for e in joined["unmatchedEvents"]]
    result.unmatched_calls = [back[id(c)] for c in joined["unmatchedCalls"]]
    return result


def _join_in(joined: _Any, memo: dict[int, _Any]) -> dict[str, _Any]:
    return {
        "windowMs": joined.window_ms,
        "matched": [[_event_in(e), _call_in(c, memo)] for e, c in joined.matched],
        "ambiguousGroups": [[e, c] for e, c in joined.ambiguous_groups],
        "ambiguousEvents": joined.ambiguous_events,
        "ambiguousCalls": joined.ambiguous_calls,
        "unmatchedEvents": [_event_in(e) for e in joined.unmatched_events],
        "unmatchedCalls": [_call_in(c, memo) for c in joined.unmatched_calls],
    }


# --- what a caller may rebind (J97-3) -------------------------------------------------------
#
# Every module-level name of the hand-written module that one of its functions read at call
# time reaches the generated module as it reached the hand-written one: `_sync` hands it each
# constant and, for a function, class or pattern a caller has rebound here, a bridge the
# generated code calls by that name (a `[[rebound]]` row each, so the compiled module reads it
# too). A bridge converts the generated module's dicts to this module's values and back. The
# classes are read by this module's own converters, so a rebound class needs no bridge.


def _bridge_parse_timestamp(text: _Any) -> _Any:
    return parse_timestamp(text)


def _bridge_timestamp_ms(text: _Any) -> _Any:
    m = _TS.match(text)
    if m is None:
        return None
    year, month, day, hour, minute, second, milli = (int(part) for part in m.groups())
    if not (1 <= month <= 12) or not (1 <= day <= 31) or hour > 23 or minute > 59 or second > 60:
        return None
    years = year - 1970
    leaps = ((year - 1) // 4 - 492) - ((year - 1) // 100 - 19) + ((year - 1) // 400 - 4)
    days = years * 365 + leaps + _DAYS_BEFORE_MONTH[month - 1] + (day - 1)
    if month > 2 and (year % 4 == 0 and (year % 100 != 0 or year % 400 == 0)):
        days += 1
    return ((days * 24 + hour) * 60 + minute) * 60000 + second * 1000 + milli


def _bridge_call_arm(message: _Any) -> _Any:
    hit = _CALL_START.match(message)
    if hit is not None:
        return ["call-start", hit.group(1), None]
    hit = _CALL_OK.match(message)
    if hit is not None:
        return ["call-ok", hit.group(1), int(hit.group(2))]
    hit = _CALL_FAIL.match(message)
    if hit is not None:
        return ["call-fail", hit.group(1), int(hit.group(2)) * 1000]
    return None


def _bridge_error_tool(error: _Any) -> _Any:
    hit = _ERROR_TOOL.match(error)
    return hit.group(1) if hit else None


def _bridge_clean(token: _Any, pattern: _Any) -> _Any:
    if pattern is _G_TOOL_TOKEN:
        pattern = _TOOL_TOKEN
    elif pattern is _G_SESSION_TOKEN:
        pattern = _SESSION_TOKEN
    return _clean(token, pattern)


def _bridge_format_timestamp(epoch_ms: _Any) -> _Any:
    return format_timestamp(epoch_ms)


def _bridge_parse_host_line(line: _Any) -> _Any:
    found = parse_host_line(line)
    return None if found is None else _record_in(found)


def _bridge_pair_calls(records: _Any) -> _Any:
    calls, incomplete, orphans = pair_calls(
        [
            HostRecord(r["tsMs"], r["session"], r["kind"], r["tool"], r["durationMs"])
            for r in records
        ]
    )
    memo: dict[int, _Any] = {}
    return {
        "calls": [_call_in(c, memo) for c in calls],
        "incomplete": incomplete,
        "orphanCompletions": orphans,
    }


def _bridge_default_root(platform: _Any, home: _Any) -> _Any:
    found = default_host_log_root(platform, Path(home))
    return None if found is None else str(found)


def _bridge_resolve_root(
    env: _Any, platform: _Any = _JS_UNDEFINED, home: _Any = _JS_UNDEFINED
) -> _Any:
    found = resolve_host_log_root(
        env,
        platform=None if platform is _JS_UNDEFINED else platform,
        home=None if home is _JS_UNDEFINED else Path(home),
    )
    return None if found is None else str(found)


def _bridge_host_log_files(root: _Any) -> _Any:
    return [str(path) for path in host_log_files(Path(root))]


def _bridge_scan_host_log(root: _Any, platform: _Any = _JS_UNDEFINED) -> _Any:
    scan = scan_host_log(
        None if root is None else Path(root), None if platform is _JS_UNDEFINED else platform
    )
    return _host_scan_in(scan, {})


def _bridge_parse_event_line(line: _Any) -> _Any:
    found = parse_event_line(line)
    return None if found is None else _event_in(found)


def _bridge_scan_event_log(path: _Any) -> _Any:
    return _event_scan_in(scan_event_log(None if path is None else Path(path)))


def _bridge_all_candidates(events: _Any, calls: _Any, window_ms: _Any) -> _Any:
    host_calls = [_call_out(c) for c in calls]
    return [
        _candidates(Event(e["tsMs"], e["tool"], e["outcome"]), host_calls, window_ms)
        for e in events
    ]


def _bridge_join(events: _Any, calls: _Any, window_ms: _Any) -> _Any:
    event_objs = [Event(e["tsMs"], e["tool"], e["outcome"]) for e in events]
    call_objs = [_call_out(c) for c in calls]
    back = {id(o): d for o, d in zip(event_objs, events, strict=True)}
    back.update({id(o): d for o, d in zip(call_objs, calls, strict=True)})
    found = join(event_objs, call_objs, window_ms)

    def there(value: _Any) -> _Any:
        held = back.get(id(value))
        if held is not None:
            return held
        return _event_in(value) if isinstance(value, Event) else _call_in(value, {})

    return {
        "windowMs": found.window_ms,
        "matched": [[there(e), there(c)] for e, c in found.matched],
        "ambiguousGroups": [[e, c] for e, c in found.ambiguous_groups],
        "ambiguousEvents": found.ambiguous_events,
        "ambiguousCalls": found.ambiguous_calls,
        "unmatchedEvents": [there(e) for e in found.unmatched_events],
        "unmatchedCalls": [there(c) for c in found.unmatched_calls],
    }


def _bridge_duration_text(values: _Any) -> _Any:
    return f"min={min(values)} p50={_p50(values)} max={max(values)}"


def _bridge_lines_or_none(lines: _Any) -> _Any:
    return _lines_or_none(lines)


def _bridge_escape_ascii(text: _Any) -> _Any:
    return escape_ascii(text)


def _bridge_render(host: _Any, events: _Any, joined: _Any) -> _Any:
    calls: dict[int, HostCall] = {}

    def call(found: _Any) -> HostCall:
        held = calls.get(id(found))
        if held is None:
            held = calls[id(found)] = _call_out(found)
        return held

    root = host["root"]
    scan = HostScan(
        root=None if root is None else Path(root),
        missing=host["missing"],
        platform=host["platform"],
        dirs=host["dirs"],
        files=host["files"],
        records=host["records"],
        lifecycle=host["lifecycle"],
        unclassified=host["unclassified"],
        errors=host["errors"],
        errors_with_tool=host["errorsWithTool"],
        calls=[call(c) for c in host["calls"]],
        incomplete=host["incomplete"],
        orphan_completions=host["orphanCompletions"],
    )
    path = events["path"]
    event_scan = EventScan(
        path=None if path is None else Path(path),
        missing=events["missing"],
        records=events["records"],
        unreadable=events["unreadable"],
        events=[Event(e["tsMs"], e["tool"], e["outcome"]) for e in events["events"]],
    )
    result = Join(window_ms=joined["windowMs"])
    result.matched = [
        (Event(e["tsMs"], e["tool"], e["outcome"]), call(c)) for e, c in joined["matched"]
    ]
    result.ambiguous_groups = [(g[0], g[1]) for g in joined["ambiguousGroups"]]
    result.ambiguous_events = joined["ambiguousEvents"]
    result.ambiguous_calls = joined["ambiguousCalls"]
    result.unmatched_events = [
        Event(e["tsMs"], e["tool"], e["outcome"]) for e in joined["unmatchedEvents"]
    ]
    result.unmatched_calls = [call(c) for c in joined["unmatchedCalls"]]
    return render(scan, event_scan, result)


#: The generated module's own token patterns, which `_bridge_clean` maps to this module's.
_G_TOOL_TOKEN = _g._TOOL_TOKEN
_G_SESSION_TOKEN = _g._SESSION_TOKEN

#: Constants the generated module holds this module's value of (`FOLLOW_UP_OUTCOMES` as a list,
#: which is what the generated code joins and searches).
_SYNCED = ("HOST_LOG_ROOT_ENV", "HOST_LOG_DIRNAME", "REPORT_VERSION")
_LISTED = ("FOLLOW_UP_OUTCOMES",)

#: `(names here, generated name, bridge)`: while any of `names` is not this module's own, the
#: generated module calls `bridge` by the generated name.
_BRIDGED = (
    (("parse_timestamp",), "parse_timestamp", _bridge_parse_timestamp),
    (("_TS", "_DAYS_BEFORE_MONTH"), "mr_timestamp_ms", _bridge_timestamp_ms),
    (("_CALL_START", "_CALL_OK", "_CALL_FAIL"), "mr_call_arm", _bridge_call_arm),
    (("_ERROR_TOOL",), "mr_error_tool", _bridge_error_tool),
    (("_clean", "_TOOL_TOKEN", "_SESSION_TOKEN"), "_clean", _bridge_clean),
    (("format_timestamp",), "format_timestamp", _bridge_format_timestamp),
    (("parse_host_line",), "parse_host_line", _bridge_parse_host_line),
    (("pair_calls",), "pair_calls", _bridge_pair_calls),
    (("default_host_log_root",), "default_host_log_root", _bridge_default_root),
    (("resolve_host_log_root",), "resolve_host_log_root", _bridge_resolve_root),
    (("host_log_files",), "host_log_files", _bridge_host_log_files),
    (("scan_host_log",), "scan_host_log", _bridge_scan_host_log),
    (("parse_event_line",), "parse_event_line", _bridge_parse_event_line),
    (("scan_event_log",), "scan_event_log", _bridge_scan_event_log),
    (("_candidates",), "_all_candidates", _bridge_all_candidates),
    (("join",), "join", _bridge_join),
    (("_p50",), "mr_duration_text", _bridge_duration_text),
    (("_lines_or_none",), "_lines_or_none", _bridge_lines_or_none),
    (("escape_ascii",), "escape_ascii", _bridge_escape_ascii),
    (("render",), "render", _bridge_render),
)

_ORIGINAL = {
    name: globals()[name]
    for name in (*_SYNCED, *_LISTED, *(n for names, _, _ in _BRIDGED for n in names))
}
_GENERATED = {target: getattr(_g, target) for _, target, _ in _BRIDGED}
_GENERATED_VALUES = {name: getattr(_g, name) for name in (*_SYNCED, *_LISTED)}


def _sync() -> None:
    """Hand the generated module every name above a caller may have set here, when one was.

    Asked on every call into the generated module, so it costs one global read until a name of
    this module is set or deleted (`_Shim` marks it); then `_resync` runs once."""
    if _DIRTY:
        _resync()


def _resync() -> None:
    """Hand the generated module every name above a caller may have set here."""
    global _DIRTY
    _DIRTY = False
    names = globals()
    original = _ORIGINAL
    # A name deleted here (`delattr`) is deleted there too, and a deleted function's bridge runs, so
    # the code that reaches it raises the hand-written `NameError` (J97-X, S7; a `KeyError` here
    # before).
    gone = _ABSENT
    for name in _SYNCED:
        value = names.get(name, gone)
        if value is gone:
            if name in vars(_g):
                delattr(_g, name)
            continue
        want = _GENERATED_VALUES[name] if value is original[name] else value
        if vars(_g).get(name, gone) is not want:
            setattr(_g, name, want)
    for name in _LISTED:
        value = names.get(name, gone)
        if value is gone:
            if name in vars(_g):
                delattr(_g, name)
            continue
        want = _GENERATED_VALUES[name] if value is original[name] else list(value)
        held = vars(_g).get(name, gone)
        if held is not want and (held is gone or held != want):
            setattr(_g, name, want)
    for group, target, bridge in _BRIDGED:
        rebound = any(names.get(name, gone) is not original[name] for name in group)
        want = bridge if rebound else _GENERATED[target]
        if getattr(_g, target) is not want:
            setattr(_g, target, want)


class _Shim(type(sys)):  # type: ignore[misc]
    """This module's own class: setting or deleting any of its names (`setattr`,
    `monkeypatch.setattr`, `delattr`) marks it for `_sync`, which then hands the generated module
    the names again; a name set back to its original hands back the generated one. A write into
    `vars()` / `globals()` from outside bypasses it, and is not a rebinding this module supports."""

    def __setattr__(self, name: str, value: _Any) -> None:
        super().__setattr__(name, value)
        self.__dict__["_DIRTY"] = True

    def __delattr__(self, name: str) -> None:
        super().__delattr__(name)
        self.__dict__["_DIRTY"] = True


#: Whether a name was set since the generated module was last handed them (`_Shim`).
_DIRTY = True
sys.modules[__name__].__class__ = _Shim
