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

The analyst is `runtime-ts/src/mcpreport.ts` compiled by crabpot (`_generated/mcpreport.py`), and
so is `runtime-ts/src/mcpreportpolicy.ts`: the error pattern, the median, the durations line and
the printed window (J105-PT17); this module is its shim. Where the two runtimes answer from their
own libraries (the read, the JSON parse, the sort, the bucket key, the platform), and for the
stamp and the call patterns (speed), the TypeScript calls a seam of `mcpreportseams.ts`, whose
Python half is an adapter row. M1 and M2 of J97-1, M3, M4 and P1 of J97-3 are as the owner ruled
them on 2026-12-10 (J97-L; `docs/porting.md`, "G9 as it stands").

What stays here: the public names and their signatures, the six dataclasses (`HostRecord`,
`HostCall`, `HostScan`, `Event`, `EventScan`, `Join`), `Path` in and out, and the check of what a
direct caller hands over: a number is a number and a name a `str`, or the call is a `TypeError`.
Assigning a name of this module changes what this module's own functions read and nothing in the
generated one: what a test varies is an argument, an environment variable or a file.
"""

from __future__ import annotations

import sys
from collections.abc import Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any as _Any

from crabpot_runtime import _JS_UNDEFINED, _JsBigInt

from . import stdlib312 as _stdlib312  # noqa: F401  (a name of the hand-written module)
from ._generated import mcpreport as _g

__all__ = [
    "DEFAULT_WINDOW_MS",
    "Event",
    "EventScan",
    "FOLLOW_UP_OUTCOMES",
    "HOST_LOG_DIRNAME",
    "HOST_LOG_ROOT_ENV",
    "HostCall",
    "HostRecord",
    "HostScan",
    "Join",
    "REPORT_VERSION",
    "build_report",
    "default_host_log_root",
    "escape_ascii",
    "format_timestamp",
    "host_log_files",
    "join",
    "pair_calls",
    "parse_event_line",
    "parse_host_line",
    "parse_timestamp",
    "render",
    "resolve_event_log_path",
    "resolve_host_log_root",
    "scan_event_log",
    "scan_host_log",
]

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

def parse_timestamp(text: str) -> int | None:
    """`2026-08-23T17:38:47.243Z` -> integer epoch milliseconds, or `None`.

    Hand-rolled rather than `datetime.fromisoformat` for one measured reason and one
    portability reason. Measured: CPython's parser accepts spellings the host never
    writes (`+00:00`, no `Z`, six fractional digits) and, before 3.11, rejected the `Z`
    the host DOES write -- so it is both wider and narrower than the input. Portability:
    `Date.parse` in Node accepts a different set again, and this is a compared field.
    One regex that admits exactly the host's spelling is the same function on both sides
    (the generated `parseTimestamp`, whose body is the `timestampMs` seam, kept for speed: ASCII
    digits since J97-L (M1, ruled as Node), `int()` and integer arithmetic).
    """
    return _g.parse_timestamp(text)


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


def parse_host_line(line: str) -> HostRecord | None:
    """One JSONL line -> a `HostRecord`, or `None` for anything unparseable.

    `None` covers a blank line, a truncated tail (the host is appending while this
    reads), a record with no usable timestamp, and a record whose session id is not a
    session id. All four are counted as `unclassified` by the caller and nothing else.
    """
    return _record_out(_g.parse_host_line(line))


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
    paired = _g.pair_calls([_record_in(record) for record in records])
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

    The same kind of `Path` comes out as went in.
    """
    found = _g.default_host_log_root(platform, str(home))
    return None if found is None else type(home)(found)


def resolve_host_log_root(
    env: dict[str, str], platform: str | None = None, home: Path | None = None
) -> Path | None:
    """The override (stripped, as a `Path`), else the platform's default; `home` (else
    `Path.home()`) is asked for only then."""
    found = _g.resolve_host_log_root(
        _env_in(env), platform or sys.platform, str(home) if home else _JS_UNDEFINED
    )
    return None if found is None else Path(found)


def host_log_files(root: Path) -> list[Path]:
    """Every `<root>/*/mcp-logs-bantamkit/*.jsonl`, sorted, and NOTHING else.

    The slug directories are listed and each is asked for `mcp-logs-bantamkit` BY NAME.
    No `mcp-logs-*` pattern is ever built, so a sibling server's directory cannot be
    reached by this function even by accident -- `mcp-logs-clickup` is right there.
    """
    return [Path(path) for path in _g.host_log_files(str(root))]


def scan_host_log(root: Path | None, platform: str | None = None) -> HostScan:
    """`platform` is carried into the scan, not read at render time, so an injected
    platform reaches the "unknown on this platform" line and a test can see it."""
    scan = _g.scan_host_log(None if root is None else str(root), platform or sys.platform)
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
    return _event_out(_g.parse_event_line(line))


def scan_event_log(path: Path | None) -> EventScan:
    """Reads the live file AND the one rotated generation, because the rotation rule
    keeps `<path>.1` and a report that ignored it would lose the older half of a session.
    """
    scan = _g.scan_event_log(_event_log_in(path))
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


def _candidates(event: Event, calls: Sequence[HostCall], window_ms: int) -> list[int]:
    """The indexes of `calls` that are candidates for `event`, ascending (the generated
    `allCandidates` asked for one event)."""
    memo: dict[int, _Any] = {}
    return list(
        _g._all_candidates(
            [_event_in(event)], [_call_in(c, memo) for c in calls], _number_in(window_ms)
        )[0]
    )


def join(events: Sequence[Event], calls: Sequence[HostCall], window_ms: int) -> Join:
    """Mutual uniqueness or nothing. See the module docstring for why.

    A greedy nearest-time pass would produce a bigger `matched` number and a report that
    lies about which session an outcome belongs to. The component rule cannot: an event
    whose candidate call is also some other event's candidate is not paired with it, and
    both land in one ambiguous group whose sizes are printed.
    """
    event_list = list(events)
    call_list = list(calls)
    memo: dict[int, _Any] = {}
    event_dicts = [_event_in(e) for e in event_list]
    call_dicts = [_call_in(c, memo) for c in call_list]
    joined = _g.join(event_dicts, call_dicts, _number_in(window_ms))
    back: dict[int, _Any] = {id(d): o for d, o in zip(event_dicts, event_list, strict=True)}
    back.update({id(d): o for d, o in zip(call_dicts, call_list, strict=True)})
    return _join_out(joined, back)


# ---------------------------------------------------------------------------- report


def _p50(values: Sequence[int]) -> int:
    """The LOWER median: an element of the input, never a mean (the generated `p50`).

    A mean of two integers is a float, a float has to be formatted, and two runtimes
    format floats differently at the edges. This is the same reason `docs/eventlog.md`
    builds `ts` from an integer millisecond count.
    """
    return _g.p50(values)


_lines_or_none = _g._lines_or_none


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

    Anything that is not a `str` is a `TypeError`.
    """
    return _g.escape_ascii(_text_in(text))


def render(host: HostScan, events: EventScan, joined: Join) -> str:
    """The report, as the bytes `docs/mcpreport.md` specifies. No clock is read here."""
    memo: dict[int, _Any] = {}
    return _g.render(_host_scan_in(host, memo), _event_scan_in(events), _join_in(joined, memo))


def build_report(
    env: dict[str, str],
    event_log_path: Path | None,
    window_ms: int = DEFAULT_WINDOW_MS,
    platform: str | None = None,
    home: Path | None = None,
) -> str:
    plat = platform or sys.platform
    options: dict[str, _Any] = {"windowMs": _number_in(window_ms), "platform": plat}
    if home:
        options["home"] = str(home)
    return _g.build_report(_env_in(env), _event_log_in(event_log_path), options)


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
    got = _g.resolve_event_log_path(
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


#: The integers a JS `number` holds exactly. A duration past them is a `BigInt` in the generated
#: module (M4: the integer the host wrote) and an `int` here.
_EXACT = 2**53


def _ms_in(value: _Any) -> _Any:
    return _JsBigInt(value) if type(value) is int and not -_EXACT <= value <= _EXACT else value


def _ms_out(value: _Any) -> _Any:
    return value.value if type(value) is _JsBigInt else value


def _number_in(value: _Any) -> int | float:
    """A timestamp or a window as a plain `int` or `float`, or a `TypeError`."""
    if type(value) is int or type(value) is float:
        return value
    if isinstance(value, int):
        return int(value)
    if isinstance(value, float):
        return float(value)
    raise TypeError(f"expected a number, got {type(value).__name__}")


def _text_in(value: _Any) -> str:
    """A tool, an outcome or a text to print: a `str`, or a `TypeError`."""
    if isinstance(value, str):
        return value
    raise TypeError(f"expected a str, got {type(value).__name__}")


def _event_log_in(path: Path | None) -> str | None:
    """The event log's path. One with no name (`/`, `.`) has no rotated generation beside it:
    `with_name` raises `ValueError`."""
    if path is None:
        return None
    path.with_name(path.name + ".1")
    return str(path)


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
        "durationMs": _ms_in(record.duration_ms),
    }


def _record_out(found: _Any) -> HostRecord | None:
    if found is None:
        return None
    return HostRecord(
        found["tsMs"], found["session"], found["kind"], found["tool"], _ms_out(found["durationMs"])
    )


def _call_in(call: _Any, memo: dict[int, _Any]) -> dict[str, _Any]:
    """One call as a dict, the same dict for the same call (`render` asks `c is not call`)."""
    held = memo.get(id(call))
    if held is not None:
        return held[0]
    found = {
        "tool": _text_in(call.tool),
        "session": call.session,
        "startMs": None if call.start_ms is None else _number_in(call.start_ms),
        "endMs": None if call.end_ms is None else _number_in(call.end_ms),
        "ok": call.ok,
        "durationMs": _ms_in(call.duration_ms),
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
        _ms_out(found["durationMs"]),
    )


def _event_in(event: _Any) -> dict[str, _Any]:
    return {
        "tsMs": _number_in(event.ts_ms),
        "tool": _text_in(event.tool),
        "outcome": _text_in(event.outcome),
    }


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
    window = joined.window_ms
    return {
        # A window that is no plain number (`None`, `True`, a `float` subclass: a direct caller's)
        # is printed as Python prints it (J97-X, S7), and so is an `int` a JS number would round:
        # each is handed over as its text.
        "windowMs": window
        if type(window) is float or (type(window) is int and -_EXACT <= window <= _EXACT)
        else str(window),
        "matched": [[_event_in(e), _call_in(c, memo)] for e, c in joined.matched],
        "ambiguousGroups": [[e, c] for e, c in joined.ambiguous_groups],
        "ambiguousEvents": joined.ambiguous_events,
        "ambiguousCalls": joined.ambiguous_calls,
        "unmatchedEvents": [_event_in(e) for e in joined.unmatched_events],
        "unmatchedCalls": [_call_in(c, memo) for c in joined.unmatched_calls],
    }
