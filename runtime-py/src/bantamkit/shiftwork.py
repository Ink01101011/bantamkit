"""Shift-work checkpoint operations for the MCP flavor: mirror the driver, never diverge.

The driver (tools/shiftwork/driver.py) spawns sessions from outside; these
functions serve the inverse topology — an already-running orchestrator session
clocking subagents in and out of one checkpoint. Same contract, same schema
asset, same discipline:

* every read full-schema-validates first (`load_schema("shiftwork-checkpoint")`
  + the `schema_error` engine sessions use under the driver);
* ESCALATE (non-empty `handoff.open_questions`) and SUCCESS (every unit
  done/dropped) come back as structured refusals, never exceptions;
* clock-out accepts the cursor unit OR a unit briefed since its own last
  clock-out (job60/D2) — a wave of briefs has to be clockable out in whatever
  order it finishes; a unit that was never dispatched still cannot be, and the
  refusal keeps its existing sentence word for word;
* clock-out validates the ENTIRE mutated document before writing, then writes
  atomically (temp file + rename, the driver's pattern) — a validation failure
  writes nothing, and every write-path OSError comes back as a structured
  `{"result": "error"}` refusal, mirroring the read side;
* clock-out refuses an accounting entry naming a model the unit's role is not
  allowed, when `job.roles` names that role (AS-2) — a validation-time refusal
  taken BEFORE the log line is appended, so a rejected model never leaves an
  orphan accounting line behind; a role the map omits, or a checkpoint with no
  map, is unconstrained and behaves exactly as it did before the map existed.
  J47-4: a role the map DOES name whose value is not a list of model identifiers
  is refused there too — an unreadable declaration allows no model, and the
  refusal is the same structured one, taken in the same place;
* clock-out refuses an accounting line that does not fit the shape the
  `shiftwork_clock_out` tool asset declares (job50/F5: `tokens` and
  `duration_ms` required, non-negative integers; `model` a string; any other
  key passes through) — checked AFTER the roles gate and BEFORE any mutation,
  so a refused line is never appended and the checkpoint is byte-unchanged.
  `accounting: null` stays legal: a null line is not an audit record, and
  where `job.roles` names the role the missing `model` already refuses it.
  J50-9A: a pack that cannot supply that shape — no `tools/` at all, or a
  `shiftwork_clock_out` asset that is not JSON, not the manifest shape, or not
  a schema — is refused there too, by one fixed sentence: a declaration this
  code cannot read allows no accounting line, exactly J47-4's ruling one asset
  over, and it is the same structured return in the same place, writing nothing;
* every clock-out appends one line to `<checkpoint>.log.jsonl` beside the
  checkpoint (unit, role, status, ts, `briefed`, plus orchestrator-reported
  accounting) — the driver-log shape, so the history ring's 5-entry cap never
  loses measurement data. The log is append-only;
* AND SO DOES EVERY CLOCK-IN THAT ISSUES A BRIEF (job50/F6). The ledger is no
  longer "one line per clock-out": a `{"event": "brief", ...}` line lands when
  `clock_in` answers `brief` (never on escalate/success/error — no brief was
  issued), and `clock_out` reads the ledger back to write `briefed` into the
  accounting line: whether a brief was issued for this unit since its last
  clock-out. Measured before this existed (2026-09-13, `cat .shiftwork/*.log.jsonl`):
  217 accounting lines in this repo's ledgers, and the only trace of a unit run
  without a brief is 9 lines that SAY `"executed_by": "orchestrator-inline"` —
  a self-report, which is the point: nothing could tell the rest apart.
  `clock_out` NEVER refuses on it — a unit with no brief clocks out with
  `briefed: false`, because the user's recovery practice is to recover the
  accounting, never drop it. The brief line is best-effort: a ledger that
  cannot be written costs the orchestrator the record, never the brief (the
  eventlog's rule, and job48's lesson — a CLI that assumed it could write died
  at startup). A reader tells the two line kinds apart at a glance by the
  `event` key, which none of those 217 lines carries (`grep -c '"event"'`
  is 0 on every ledger); the key is the hook log's own spelling,
  `hook-log.jsonl`'s `"event"`.

Log-then-commit ordering: the accounting line is appended BEFORE the atomic
checkpoint rename, so a partial failure can lose the commit but never the
accounting. The recovery semantic is one line: a log line whose commit failed
is detectable by re-reading the checkpoint (its unit is still the non-terminal
cursor unit), so a retried clock-out may leave one duplicate log line — never
a missing one. Since job65 (#162) the orphan line is followed by an
`{"event": "uncommitted", ...}` marker, appended in the same failure arm, so
`_briefed` hands the brief back and the retry is ACCEPTED for a briefed
non-cursor unit too — before the marker the orphan line spent the brief and
the documented retry was refused `unit B is not the cursor unit A`. Since
job65 (#117) the caller's accounting cannot set the five keys the runtime
writes (`RESERVED_LEDGER_KEYS`): such a line is refused before anything is
written, because `record.update(accounting)` let `{"unit": "C", "event":
"brief"}` forge a brief of another unit that `_briefed` then trusted. And
since job65 (#164) `clock_in()` with no `unit_id` applies the same readiness
test as `clock_in(unit_id)`: a cursor left on a done/dropped unit or on a
unit whose dependencies have not run is refused with the one not-ready
sentence, never briefed.

Cursor advance FOLLOWS THE GRAPH (job60/D3). It was v1-linear — the first
non-terminal unit in `plan.units` order, `depends_on` ignored — while
`plan_batches` answered `ready` from the graph, so the pointer could land on a
unit whose dependencies were unmet and the two surfaces disagreed about one
document. It now moves to `ready[0]` of the batch view recomputed on the
mutated document, falling back to plan order over the remaining non-terminal
units only when the graph cannot batch AT ALL (cycle, unknown dependency) — a
recording surface does not acquire a new way to refuse — and to the clocked-out
unit when nothing non-terminal remains. On a linear chain the two orders
coincide, which is why every case written before this holds its value.

A lock, since job65 (#116). The paragraph that stood here said the MCP topology
has one orchestrator by construction and needs none; job60's waves made that
false — a wave clocks out from several processes at once — and it was MEASURED:
two clock-outs of DIFFERENT units at one instant, 10 trials, lost 10 of 20 `ok`
answers and committed up to 5 `error` ones, on each runtime and across the two.
The whole read-modify-write now runs under `<checkpoint>.lock` (O_EXCL, the same
primitive as `driver.lock` and the hook ledger's lock, so a Python writer and a
Node writer serialise against each other on the one file they share), the temp
file is a per-writer name created exclusively, and the rename lands on the
checkpoint's resolved target (#137) so a symlinked checkpoint stays a link. A
writer that cannot take the lock is REFUSED, nothing written — never let through,
because through is the race.

J93-4 (#316 G5): EVERY CALL IS GENERATED. The I/O half joined the pure half: the reads, the
ledger, the lock, the write, the relay probe, `status` and its search and the draft's write are
`runtime-ts/src/shiftwork.ts`, compiled by ts2py to `_generated/shiftwork.py` (J93-3 compiled
`shiftworkcore.ts`, the judgements over a document already read). This module is the Python
surface over it: the signatures, the constants, the tag boundary (`_tag`/`_untag`, the `parseJson`
adapter's model, so `5.0`, ints past 2**53 and key order survive), the module attribute `time`
whose `time()` stamps every line (the conformance harness pins it), and the three privates the
tests read (`_timestamp`, `_briefed`, `_ledger`). Every OS call is an adapter row whose body is the
call this module made before (`tools/ts2py-bantamkit/ts2py.toml`, J93-4), so the bytes on disk and
the sentences do not move. J93-4R: the three path answers J93-4 kept per side are ruled (owner,
2026-11-28: resolve paths the way the OS does) and generated on both sides: a checkpoint path is
resolved before its repo root is found (`..` folded first, D2), a follow-up brief is `root / brief`
with `..` left to the OS (D1) and a trailing separator kept for the OS (J93-4S: `F1.md/` is not
a file), and a draft's write error names the path as given (D3).
"""

from __future__ import annotations

import os
import re
import time
from pathlib import Path
from typing import Any

from ._generated import shiftwork as _g
from ._generated import shiftworkcore as _core
from ._generated._ts2py_adapters import PyUnicodeDecodeError as _PyUnicodeDecodeError
from ._generated._ts2py_adapters import _NotFast, _untagged_fast
from ._generated._ts2py_runtime import _JsBigInt, _JsMap

SCHEMA_NAME = "shiftwork-checkpoint"
TOOL_ASSET = "shiftwork_clock_out"  # the accounting line's shape lives on the tool (F5)
#: J50-9A: the one sentence for a pack that cannot supply the accounting shape. FIXED —
#: no path, no exception text, no unit — so the Node side reproduces it byte for byte and
#: a differential case can compare the two; which of the shapes below failed is not said,
#: because the property is the same for all of them (see `_accounting_schema`).
ACCOUNTING_SHAPE_UNREADABLE = (
    "cannot clock out: the shiftwork_clock_out tool asset cannot be read as the "
    "accounting line's shape, so it allows no accounting line"
)
TERMINAL_UNIT_STATUS = frozenset({"done", "dropped"})  # the driver's SUCCESS test
#: F6: the `event` value of the ledger line `clock_in` appends when it issues a brief. The
#: word is the register's own — `clock_in` answers `result: "brief"` — so the ledger names
#: the thing it recorded with the same word the wire used.
BRIEF_EVENT = "brief"
#: job65/#162: the `event` value of the line `clock_out` appends right after an accounting line
#: whose COMMIT failed (the temp file or the rename refused). Log-then-commit keeps the
#: accounting; this marker says the line above it did not count, so `_briefed` hands the
#: brief back and the documented retry is accepted instead of refused as "not the cursor".
UNCOMMITTED_EVENT = "uncommitted"
#: job65/#117: the keys the runtime writes on every accounting line. A caller line that sets
#: one is refused before anything is written: `record.update(accounting)` used to let
#: `{"unit": "C", "event": "brief"}` turn A's clock-out into a forged brief of C that
#: `_briefed` then trusted, and a `unit` overwritten is a cost booked to the wrong unit.
#: `briefed` is NOT here on purpose: F6 ruled a self-reported `briefed` is OVERWRITTEN by the
#: measured value, pinned on both sides, and #117 lists exactly these five. #266 adds a sixth,
#: `agent_id`: the runtime writes it from clock_out's own argument, so a self-reported one in
#: the accounting line would be a second, unchecked source of the id the miner joins on.
RESERVED_LEDGER_KEYS = ("unit", "role", "status", "ts", "event", "agent_id")
#: #266: the host's subagent id (`agentId` on the Agent tool's result, `agent_id` on a hook
#: payload fired inside the subagent); what clock_out records and the touch log stamps.
AGENT_ID = re.compile(r"[A-Za-z0-9_-]{1,64}")
AGENT_ID_REFUSAL = "agent_id must be 1 to 64 characters, each a letter, a digit, - or _"
HISTORY_RING_SIZE = 5  # the schema's maxItems — older entries fall off the ring

#: #261: the most agreements a job carries; past it, one must be retired first.
AGREEMENTS_MAX = 20
#: #225: the `event` value of the ledger line clock_in appends when a relay question's probe
#: answered it, so the escalation it replaced is counted instead of answered in chat.
RESOLVED_EVENT = "resolved"
#: #225: how long one relay probe may run, in seconds, before it counts as unanswered.
PROBE_TIMEOUT_S = 30
#: #259: the attempts a unit keeps, newest last; the oldest is dropped past this.
ATTEMPTS_KEPT = 3
#: #259: an attempt's `notes`, in code points, so both runtimes count non-ASCII text alike.
ATTEMPT_NOTES_MAX = 2000
#: job65/#116: the checkpoint's read-modify-write runs under `<checkpoint>.lock`, taken with
#: O_EXCL — the one primitive both platforms and both runtimes share without a dependency,
#: and the shape `driver.lock` and the hook ledger's lock (J65-4, #167) already use, so a
#: Python writer and a Node writer serialise against each other on the one file they share.
#: One policy differs from the ledger's: a writer that cannot take the lock within
#: `LOCK_WAIT_MS` is REFUSED, nothing written — never let through unlocked, because through
#: is exactly the race #116 measured. A lock older than `LOCK_STALE_MS` is a dead holder's.
#: #351 (J101-1): a lock is judged by its holder first (this host, pid gone: stale at once), and
#: a live holder refreshes its lock every third of `LOCK_STALE_MS`; a 0.40.x lock whose pid is
#: alive here is given ten windows (`_generated.shiftwork.LOCK_LEGACY_LIVE_WINDOWS`).
LOCK_WAIT_MS = 5000
LOCK_STALE_MS = 30_000
LOCK_POLL_MS = 5


#: J93-2 (#316 G5): the half of a sentence for a path no OS call can take as given. A NUL ends
#: a C string and a lone surrogate has no UTF-8 spelling: this side raised (`ValueError`,
#: `UnicodeEncodeError`) and the port substituted U+FFFD and used a DIFFERENT name. Both
#: runtimes refuse such a text by name before any file or shell sees it (owner ruling
#: 2026-11-24). `NO_FILE_NAME` in `shiftwork.ts`, byte for byte.
NO_FILE_NAME = "holds a NUL or a lone surrogate, which no file name can hold"


# --------------------------------------------------------------- J93-3: the tag boundary

#: J93-3: `_timestamp`'s generated range, 0001-01-01T00:00:00Z up to 10000-01-01T00:00:00Z.
_TIMESTAMP_MIN = -62135596800
_TIMESTAMP_END = 253402300800


def _tag(value: Any) -> dict[str, Any]:
    """`value`, a JSON value as `json.loads` gives it, as the tagged `PyValue` the generated pure
    half reads (J93-3, #316 G5): `{"t": kind, "v": ...}`, an int as a `_JsBigInt` (so `5.0` stays
    a float and an int past 2**53 stays exact), a dict as a `_JsMap` in the dict's order, None as
    `{"t": "null"}`. The `parseJson` adapter's model (`_tagged` in the adapter module).

    J93-RF (owner ruling 2026-11-29): a Python value that `json.dumps` writes as a JSON value
    crosses as that value, the way this module took it before G5: a tuple is a list, and a
    subclass of `str`, `int` or `float` (a str-`Enum`, an `IntEnum`) or of `dict` or `list` is its
    base value (`bool` stays `bool`). Anything else (a set, bytes, a `Path`, an object, and a dict
    with a key that is not a `str`, which `json.dumps` would coerce) is a TypeError naming its type,
    never a guess.

    J93-P: one recursive pass (`_tag_fast`) for plain JSON values; anything it does not take, and a
    value nested past the interpreter's stack, is tagged by `_tag_general` from the start, which is
    iterative and answers (or raises) as this function always did."""
    try:
        return _tag_fast(value)
    except (_NotFast, RecursionError):
        return _tag_general(value)


def _tag_fast(item: Any) -> dict[str, Any]:
    """`_tag_general`'s tree for a value of exact JSON types (a `dict` whose keys are all `str`),
    built recursively; anything else is `_NotFast`."""
    kind = type(item)
    if kind is str:
        return {"t": "str", "v": item}
    if kind is dict:
        if not set(map(type, item)) <= _STR_ONLY:
            raise _NotFast
        held = _JsMap()
        held._entries = {k: _tag_fast(v) for k, v in item.items()}
        return {"t": "dict", "v": held}
    if kind is list:
        return {"t": "list", "v": [_tag_fast(x) for x in item]}
    if kind is int:
        return {"t": "int", "v": _JsBigInt(item)}
    if item is None:
        return {"t": "null"}
    if kind is bool:
        return {"t": "bool", "v": item}
    if kind is float:
        return {"t": "float", "v": item}
    raise _NotFast


_STR_ONLY = frozenset({str})


def _tag_general(value: Any) -> dict[str, Any]:
    """`_tag` built iteratively, so a value `json.loads` read is tagged at any depth it reached.

    J93-RF: the one place a value of a type that is not exactly JSON's is converted (`_tag_fast`
    takes exact types only): a tuple or a `list` subclass as a list, a `dict` subclass by its
    `items()`, a `str` / `int` / `float` subclass as the base value `json.dumps` writes for it
    (`str.__str__`, `int.__int__`, `float.__float__` read the stored value, never an override).
    A `str` subclass key is its `str`."""
    out: list[Any] = [None]
    work: list[tuple[Any, list[Any], int]] = [(value, out, 0)]
    while work:
        item, into, at = work.pop()
        if item is _TAG_CLOSE:
            keys, values = into[at]
            held = _JsMap()
            held._entries = dict(zip(keys, values, strict=True))
            into[at] = {"t": "dict", "v": held}
            continue
        kind = type(item)
        if item is None:
            into[at] = {"t": "null"}
        elif kind is bool:
            into[at] = {"t": "bool", "v": item}
        elif kind is int:
            into[at] = {"t": "int", "v": _JsBigInt(item)}
        elif kind is float:
            into[at] = {"t": "float", "v": item}
        elif kind is str:
            into[at] = {"t": "str", "v": item}
        elif kind is list or isinstance(item, (list, tuple)):
            items: list[Any] = [None] * len(item)
            into[at] = {"t": "list", "v": items}
            work.extend((x, items, i) for i, x in enumerate(item))
        elif isinstance(item, dict) and all(isinstance(k, str) for k in item):
            pairs = list(item.items())
            keys = [k if type(k) is str else str.__str__(k) for k, _ in pairs]
            values: list[Any] = [None] * len(pairs)
            into[at] = (keys, values)
            work.append((_TAG_CLOSE, into, at))
            work.extend((v, values, i) for i, (_, v) in enumerate(pairs))
        elif isinstance(item, str):
            into[at] = {"t": "str", "v": str.__str__(item)}
        elif isinstance(item, int):
            into[at] = {"t": "int", "v": _JsBigInt(int.__int__(item))}
        elif isinstance(item, float):
            into[at] = {"t": "float", "v": float.__float__(item)}
        else:
            raise TypeError(f"shiftwork takes JSON values; {type(item).__name__} is not one")
    return out[0]


_TAG_CLOSE = object()


def _untag(value: Any) -> Any:
    """A tagged `PyValue` back as the JSON value `json.loads` would give: the inverse of `_tag`,
    an int tag a Python `int`, a dict tag a `dict` in the Map's order (J93-3).

    J93-P: the adapter's recursive `_untagged_fast` for a well-formed value; anything it does not
    take, and a value nested past the stack, goes through `_untag_general`, which answers (or
    raises) as this function always did."""
    try:
        return _untagged_fast(value)
    except (_NotFast, RecursionError):
        return _untag_general(value)


def _untag_general(value: Any) -> Any:
    """`_untag` built iteratively, at any depth."""
    out: list[Any] = [None]
    work: list[tuple[Any, list[Any], int]] = [(value, out, 0)]
    while work:
        item, into, at = work.pop()
        if item is _TAG_CLOSE:
            keys, values = into[at]
            into[at] = dict(zip(keys, values, strict=True))
            continue
        tag = item["t"]
        if tag == "null":
            into[at] = None
        elif tag in ("bool", "float", "str"):
            into[at] = item["v"]
        elif tag == "int":
            into[at] = item["v"].value
        elif tag == "list":
            items: list[Any] = [None] * len(item["v"])
            into[at] = items
            work.extend((x, items, i) for i, x in enumerate(item["v"]))
        elif tag == "dict":
            pairs = list(item["v"])
            values: list[Any] = [None] * len(pairs)
            into[at] = ([k for k, _ in pairs], values)
            work.append((_TAG_CLOSE, into, at))
            work.extend((v, values, i) for i, (_, v) in enumerate(pairs))
        else:
            raise TypeError(f"not a tagged value: {tag!r}")
    return out[0]


def _arg(value: Any) -> Any:
    """A JSON argument as the generated module takes it: None as `null`, anything else tagged."""
    return None if value is None else _tag(value)


def _python(call: Any, *args: Any) -> Any:
    """`call(*args)`, a generated entry point, with the Python surface's exception classes: a ledger
    or a pack whose bytes are not UTF-8 raises the `UnicodeDecodeError` CPython raised, as this
    module always did, not the generated module's `PyUnicodeDecodeError` (J93-4)."""
    try:
        return call(*args)
    except _PyUnicodeDecodeError as e:
        original = getattr(e, "python_error", None)
        if isinstance(original, UnicodeDecodeError):
            raise original from None
        raise


def _timestamp(now: float) -> str:
    """`time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(now))`: UTC, second precision, floored.

    J93-3: the generated `timestamp` (`runtime-ts/src/shiftworkcore.ts`, its `Date.getUTC*` read
    through `_js_date_utc`) for an instant in the years 1 to 9999, where it and `gmtime` agree
    (`tests/test_shiftwork.py::test_timestamp_is_the_generated_one_where_gmtime_agrees`); outside
    them (no clock reaches them) the reference's own call, so this side's answer does not move.
    """
    if isinstance(now, (int, float)) and _TIMESTAMP_MIN <= now < _TIMESTAMP_END:
        return _core.timestamp(now)
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(now))


def _briefed(log_path: Path | str, unit_id: str) -> bool:
    """F6: was a brief issued for `unit_id` since its last clock-out? Read off the ledger.

    Generated (`briefed` in `runtime-ts/src/shiftwork.ts`, J93-4), where the rule is documented: a
    brief line sets the flag, an accounting line clears it, an `uncommitted` line restores what it
    was before the accounting line it follows; a missing or unreadable ledger is False and a line
    that is not JSON or not an object is skipped.
    """
    return bool(_python(_g._briefed, os.fspath(log_path), unit_id))


def _ledger(log_path: Path | str) -> list[Any]:
    """The ledger's lines, parsed, in order: a missing file is `[]`, a bad line is skipped.
    Generated (`ledger`, J93-4), each line as `json.loads` gave it."""
    return [_untag(line) for line in _python(_g._ledger, os.fspath(log_path))]


#: #265: the `event` value of the ledger line that records an experiment's frozen keys.
FROZEN_EVENT = "frozen"
#: #265: the experiment keys a checkpoint may not change once a brief or clock-out read them.
FROZEN_KEYS = ("base_sha", "harness")


# #324: the fixed prose of the two clock_in hints. Byte-identical in runtime-ts (camelCase).
RESUME_CAP = 2
REPAIR_USE_WHEN = "Every finding against this unit names one file, and that file is in owned."
REPAIR_CALL = (
    "One call with no tools. Send the unit's brief, the reviewer's findings verbatim, and the "
    "full current text of every owned path. It answers "
    '{"files": [{"path", "content"}]}.'
)
REPAIR_WRITE = (
    "Write only owned paths. A path that is a symlink, or that resolves outside the "
    "workspace, makes the answer invalid. Then run fast_check."
)
REPAIR_FALLBACK = (
    "If the answer is invalid or fast_check fails, run exactly one ordinary repair with "
    "tools, then clock out with accounting.path = fallback."
)
REPAIR_SKIP_WHEN = (
    "The repair would continue a session that already holds this work in its cache (the "
    "parent session authored it). There the fresh patch call cost more uncached input + "
    "output in #310."
)
REPAIR_LOG = (
    "Clock out with accounting.path = patch when the patch answer was written and "
    "fast_check passed."
)
REVIEW_TURN = (
    "Resume thread with a delta turn only: a new reviewer context id, every member's "
    "revision, fast check and changed flag, and the full current text of every path of a "
    "changed member. changed is a superset: a member flagged changed may be identical, and "
    "the host may compare content to send less. Acceptance still binds every member and "
    "criterion to the current revision."
)
REVIEW_FRESH_WHEN = (
    "resume_allowed is false, the thread cannot be resumed, or the resumed answer is "
    "invalid: run one fresh full review and clock out with accounting.path = fresh."
)
REVIEW_LOG = (
    "Clock out with accounting.path = resume when the resumed answer was used, and pass the "
    "thread as clock_out's agent_id argument again."
)


def clock_in(checkpoint: str, unit_id: str | None = None) -> dict[str, Any]:
    """Validate the checkpoint and return a unit's brief, or a refusal.

    Generated (`clockIn` in `runtime-ts/src/shiftwork.ts`, J93-4), where every refusal and its order
    is documented: ``escalate`` for an open question no relay probe answers or a cursor naming no
    unit, ``success`` when every unit is done or dropped, the one not-ready sentence for a unit the
    graph does not say may run (`unit C is not ready; ready is B`), then the dropped-review,
    irreversible, frozen-experiment, candidate, contention and budget gates. A brief appends its
    ledger line; clock-in never writes `plan.cursor`.
    """
    answer = _python(_g.clock_in, os.fspath(checkpoint), unit_id, {"now": time.time()})
    return _untag(answer)


def clock_out(
    checkpoint: str,
    unit_id: str,
    status: str,
    handoff_patch: dict[str, Any],
    history_entry: dict[str, Any],
    accounting: dict[str, Any] | None = None,
    follow_ups: list[dict[str, Any]] | None = None,
    agreements: dict[str, Any] | None = None,
    conclusion: dict[str, Any] | None = None,
    agent_id: str | None = None,
) -> dict[str, Any]:
    """Apply a dispatched unit's result to the checkpoint, validate whole, write atomically.

    Generated (`clockOut` in `runtime-ts/src/shiftwork.ts`, J93-4), where every gate is documented:
    the cursor unit or one briefed since its own last clock-out, the AS-2 roles gate, the
    accounting shape, the reserved keys, `agent_id`, the budget's zero, the follow-ups, the
    agreements; the WHOLE mutated document is validated before anything is written; then
    log-then-commit under `<checkpoint>.lock` (the accounting line first, the checkpoint by a
    per-writer temp and a rename onto its resolved target second), every OSError a structured
    refusal. `LOCK_WAIT_MS` and `LOCK_STALE_MS` are read here at each call, so a test may patch
    them (#351: the stale window is the clock-out's `lockStaleMs`, its heartbeat a third of it).
    """
    options: dict[str, Any] = {
        "now": time.time(),
        "lockWaitMs": LOCK_WAIT_MS,
        "lockStaleMs": LOCK_STALE_MS,
    }
    for key, value in (
        ("followUps", follow_ups),
        ("agreements", agreements),
        ("conclusion", conclusion),
        ("agentId", agent_id),
    ):
        if value is not None:
            options[key] = _tag(value)
    answer = _python(
        _g.clock_out,
        os.fspath(checkpoint),
        unit_id,
        status,
        _arg(handoff_patch),
        _arg(history_entry),
        _arg(accounting),
        options,
    )
    return _untag(answer)


def status(checkpoint: str, search: str | None = None) -> dict[str, Any]:
    """Read-only progress summary. Never mutates the checkpoint.

    `search` (#204, J69-6) adds a `search` key: `{job, file, line}` for each line of a job
    Retention archived under this checkpoint's `.shiftwork/archive/` that holds every term of
    the query (the generated `storage/retention.ts`'s `searchArchived`). Without it the answer is
    unchanged. Generated (`status`, J93-4).
    """
    return _untag(_python(_g.status, os.fspath(checkpoint), search))


def plan_batches(checkpoint: str) -> dict[str, Any]:
    """Read-only batch view of a checkpoint. Never mutates.

    Returns `{"result": "plan", "batches", "ready", "sequence", "width", "cursor"}` (and `budget`
    with `job.budget`) — `ready` is `batches[0]`, or `[]` when the plan is all terminal, which is an
    ANSWER and not a refusal; refusals pass through verbatim. The cursor is echoed, never written.
    Generated (`planBatches`, J93-4; the answer is J93-3's `planAnswer`).
    """
    return _untag(_python(_g.plan_batches, os.fspath(checkpoint)))


#: #226/D2: where a draft lands when the caller names no path.
DRAFT_CHECKPOINT = ".shiftwork/checkpoint.json"
DRAFT_BRIEFS_DIR = ".shiftwork/briefs"


def draft(
    job: Any,
    tickets: Any,
    repo: Any,
    checkpoint: str | None = None,
    briefs_dir: str | None = None,
    handoff: dict[str, Any] | None = None,
    artifacts: list[Any] | None = None,
    write: bool | None = None,
) -> dict[str, Any]:
    """#226: compose a schema-valid checkpoint and its brief files from tickets.

    Refusals in a fixed order, first fault wins: the request's shape, each ticket's shape,
    `workplan.plan`'s four verbatim, a role `job.roles` does not declare, the schema
    self-check, the graph checks `shiftwork_plan` would refuse the written file with, and —
    only with `write` — the write side. It never runs git or `verify` and never reads the
    working tree (D7): `repo` is the caller's word, as `state.repo` always is.

    `write` false (the default) returns the document and the brief texts and touches
    nothing. `write` true writes each brief by temp file + rename, then the checkpoint the
    same way under `<checkpoint>.lock`; an existing checkpoint, or an existing brief with
    other bytes, is refused before anything is written. Generated (`draft`, J93-4).
    """
    tickets, repo, artifacts = _draft_list_checks(tickets, repo, artifacts)
    args = {
        "job": _tag(job),
        "tickets": _tag(tickets),
        "repo": _tag(repo),
        "checkpoint": _tag(checkpoint),
        "briefsDir": _tag(briefs_dir),
        "handoff": _tag(handoff),
        "artifacts": _tag(artifacts),
        "write": _tag(write),
    }
    return _untag(_python(_g.draft, args))


#: J93-RF: the Python containers main's `draft` tested with `isinstance(..., list)` /
#: `isinstance(..., dict)` and so refused, where `_tag` would take a tuple as a list.
_NOT_MAINS_LIST = (tuple, set, frozenset)


def _draft_list_checks(tickets: Any, repo: Any, artifacts: Any) -> tuple[Any, Any, Any]:
    """J93-RF (owner ruling 2026-11-29, "refuse like main"): main's hand-written `draft` checked
    `tickets`, each ticket, `repo` and `artifacts` with `isinstance` before anything else, and
    handed each ticket's `depends_on` to the work planner as given, so a tuple or a set there was
    refused with the sentence for a value of the wrong kind (`tickets must be a non-empty list`,
    `tickets[0] must be an object`, `repo must be an object`, `artifacts must be a list`,
    `nodes[0].depends_on must be a list of strings`). Each such value is handed to the generated
    `draft` as `False`, a JSON value of the wrong kind, so the same check refuses it with the same
    sentence at the same place in the refusal order. Everywhere else a tuple stays a list."""
    if isinstance(tickets, _NOT_MAINS_LIST):
        tickets = False
    elif isinstance(tickets, list):
        tickets = [_draft_ticket(ticket) for ticket in tickets]
    if isinstance(repo, (set, frozenset)):
        repo = False
    if isinstance(artifacts, _NOT_MAINS_LIST):
        artifacts = False
    return tickets, repo, artifacts


def _draft_ticket(ticket: Any) -> Any:
    if isinstance(ticket, (set, frozenset)):
        return False
    if isinstance(ticket, dict) and isinstance(ticket.get("depends_on"), _NOT_MAINS_LIST):
        return {k: (False if k == "depends_on" else v) for k, v in ticket.items()}
    return ticket
