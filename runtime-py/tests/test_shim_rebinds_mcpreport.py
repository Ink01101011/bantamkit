"""A name rebound on the `mcpreport` shim reaches the report as it reached the hand-written module
(#316 G9, J97-3).

Every module-level name of the hand-written `bantamkit/mcpreport.py` (c975baf9, the last commit
before G9 generated it) that one of its functions read at call time is rebound here one at a time,
and a fixed workload is read under it. The answers are held to what c975baf9 answered under the
same rebinding (`data/rebinds/c975baf9-mcpreport.json`: the workload's answers, and for each name
only the entries the rebinding changed there). The method is `test_shim_rebinds_updatecheck.py`'s
(J97-2). Library names (`Path`, `sys`, `re`, `_stdlib312`, the dataclass helpers) are not rebound,
as there.

The JSON is recorded from the c975baf9 tree, not from this one:

    PYTHONPATH=<c975baf9 checkout>/runtime-py/src python runtime-py/tests/test_shim_rebinds_mcpreport.py OUT

and the record is checked by hand against the rebinding before it is committed. Recording is a
separate command and never a mode of this test.
"""

# ruff: noqa: E501  (one rebinding per line, kept whole to be read as a table)
from __future__ import annotations

import json
import re
import sys
import tempfile
from pathlib import Path

from bantamkit import mcpreport as M

RECORD = Path(__file__).parent / "data" / "rebinds" / "c975baf9-mcpreport.json"

BASE = 1787562000000  # 2026-08-24T09:00:00.000Z


def _iso(ms: int) -> str:
    import datetime

    d = datetime.datetime.fromtimestamp(ms / 1000, datetime.UTC)
    return d.strftime("%Y-%m-%dT%H:%M:%S.") + f"{ms % 1000:03d}Z"


def _host(debug: str | None, ms: int, sid: str, error: str | None = None) -> str:
    record: dict[str, object] = {"timestamp": _iso(ms), "sessionId": sid, "cwd": "/x"}
    if debug is not None:
        record["debug"] = debug
    if error is not None:
        record["error"] = error
    return json.dumps(record) + "\n"


def _event(ms: int, tool: str, outcome: str) -> str:
    return (
        json.dumps({"v": 1, "ts": _iso(ms), "tool": tool, "outcome": outcome, "detail": {}}) + "\n"
    )


HOST_LINES = [
    _host("Server started", BASE - 5, "s-one"),
    _host("Calling MCP tool: memory_save", BASE, "s-one"),
    _host("Tool 'memory_save' completed successfully in 12ms", BASE + 12, "s-one"),
    _host("Calling MCP tool: memory_recall", BASE + 3000, "s-one"),
    _host("Tool 'memory_recall' failed after 2s: boom", BASE + 5000, "s-one"),
    _host("Calling MCP tool: memory_save", BASE + 9000, "s-two"),
    _host("Tool 'memory_save' completed successfully in 40ms", BASE + 9040, "s-two"),
    _host("Calling MCP tool: memory_save", BASE + 9100, "s-two"),
    _host("Tool 'memory_save' completed successfully in 7ms", BASE + 9107, "s-two"),
    _host("Calling MCP tool: build_identity", BASE + 20000, "s-two"),
    _host(None, BASE + 21000, "s-two", "Error executing tool validate_json: input_value={'x': 1}"),
    _host("Tool 'token_ledger' completed successfully in 3ms", BASE + 22000, "s-three"),
    _host("Calling MCP tool: Upper", BASE + 23000, "s-three"),
    _host("Calling MCP tool: memory_recall", BASE + 30000, "bad session!"),
    _host("Tool 'memory_recall' completed successfully in 5ms", BASE + 30005, "bad session!"),
    "{not json\n",
]
EVENT_LINES = [
    _event(BASE + 5, "memory_save", "saved"),
    _event(BASE + 4000, "memory_recall", "escalate"),
    _event(BASE + 9050, "memory_save", "duplicate"),
    _event(BASE + 30002, "memory_recall", "refused-budget"),
    _event(BASE + 40000, "validate_json", "raised"),
    '{"v": 1, "ts": "2026-08-24T09:00:00.000Z", "tool": "x\\n", "outcome": "saved", "detail": {}}\n',
    "{broken\n",
]
STAMPS = (
    "2026-08-24T09:00:00.000Z",
    "2024-02-29T23:59:60.999Z",
    "2026-13-01T00:00:00.000Z",
    "2026-08-24T09:00:00.000Z\n",
    "2026-08-24 09:00:00.000Z",
    "1999-03-01T00:00:00.000Z",
)


def write_bed(root: Path) -> None:
    for slug, other in (("-Users-x", "mcp-logs-bantamkit"), ("-Users-y", "mcp-logs-other")):
        for dirname in (other, "mcp-logs-bantamkit" if other != "mcp-logs-bantamkit" else None):
            if dirname is None:
                continue
            d = root / "hostlogs" / slug / dirname
            d.mkdir(parents=True, exist_ok=True)
    (root / "hostlogs" / "-Users-x" / "mcp-logs-bantamkit" / "a.jsonl").write_text(
        "".join(HOST_LINES[:9]), encoding="utf-8"
    )
    (root / "hostlogs" / "-Users-y" / "mcp-logs-bantamkit" / "b.jsonl").write_text(
        "".join(HOST_LINES[9:]), encoding="utf-8"
    )
    (root / "hostlogs" / "-Users-y" / "mcp-logs-other" / "c.jsonl").write_text(
        "".join(HOST_LINES[1:3]), encoding="utf-8"
    )
    (root / "events").mkdir()
    (root / "events" / "mcp.jsonl").write_text("".join(EVENT_LINES), encoding="utf-8")
    home = (
        root
        / "home"
        / "Library"
        / "Caches"
        / "claude-cli-nodejs"
        / "-Users-z"
        / "mcp-logs-bantamkit"
    )
    home.mkdir(parents=True)
    (home / "d.jsonl").write_text("".join(HOST_LINES[1:5]), encoding="utf-8")


def shape(value: object) -> object:
    if isinstance(value, BaseException):
        return {"raise": type(value).__name__, "msg": str(value)}
    if hasattr(value, "__dataclass_fields__"):
        return [type(value).__name__, repr(value)]
    if isinstance(value, Path):
        return ["Path", str(value)]
    if isinstance(value, (list, tuple)):
        return [type(value).__name__, [shape(v) for v in value]]
    return repr(value)


def call(fn, *args, **kw):  # type: ignore[no-untyped-def]
    try:
        return shape(fn(*args, **kw))
    except Exception as exc:  # noqa: BLE001
        return shape(exc)


def workload(root: Path) -> dict[str, object]:
    out: dict[str, object] = {}
    logs = root / "hostlogs"
    events_path = root / "events" / "mcp.jsonl"
    env = {
        "BANTAMKIT_HOST_LOG_ROOT": str(logs),
        "OTHER_ROOT": str(root / "home" / "Library" / "Caches" / "claude-cli-nodejs"),
    }
    out["stamps"] = call(lambda: [M.parse_timestamp(s) for s in STAMPS])
    out["host lines"] = call(lambda: [M.parse_host_line(line) for line in HOST_LINES])
    out["event lines"] = call(lambda: [M.parse_event_line(line) for line in EVENT_LINES])
    out["clean"] = call(
        lambda: [M._clean("memory_save", M._TOOL_TOKEN), M._clean("s-one", M._SESSION_TOKEN)]
    )
    out["default root"] = call(M.default_host_log_root, "darwin", root / "home")
    out["resolve root env"] = call(M.resolve_host_log_root, env, "linux", root / "home")
    out["resolve root home"] = call(M.resolve_host_log_root, {}, "darwin", root / "home")
    out["files"] = call(lambda: [str(p.relative_to(root)) for p in M.host_log_files(logs)])
    host = M.scan_host_log(logs, "darwin")
    events = M.scan_event_log(events_path)
    out["host scan"] = call(M.scan_host_log, logs, "darwin")
    out["event scan"] = call(M.scan_event_log, events_path)
    records = [r for r in (M.parse_host_line(line) for line in HOST_LINES) if r is not None]
    out["pair"] = call(M.pair_calls, records)
    out["candidates"] = call(lambda: [M._candidates(e, host.calls, 250) for e in events.events])
    joined = M.join(events.events, host.calls, 250)
    out["join"] = call(M.join, events.events, host.calls, 250)
    out["render"] = call(M.render, host, events, joined)
    out["p50"] = call(M._p50, [9, 51, 3, 3])
    out["lines"] = call(M._lines_or_none, [])
    out["escape"] = call(M.escape_ascii, "แคช-😀\\x")
    out["format"] = call(M.format_timestamp, BASE)
    out["report"] = call(M.build_report, env, events_path, 250, "darwin", root / "home")
    out["report home"] = call(M.build_report, {}, events_path, 5000, "darwin", root / "home")
    out["report linux"] = call(M.build_report, {}, None, 250, "linux", root / "home")
    return out


def _wrap(name, fn):  # type: ignore[no-untyped-def]
    original = getattr(M, name)
    return lambda *a, **k: fn(original, *a, **k)


def _setter(name, make):  # type: ignore[no-untyped-def]
    return lambda: setattr(M, name, make())


def _sub(name):  # type: ignore[no-untyped-def]
    return _setter(name, lambda: type("X" + name, (getattr(M, name),), {"__module__": "rebinds"}))


REBINDS = {
    "HOST_LOG_ROOT_ENV": _setter("HOST_LOG_ROOT_ENV", lambda: "OTHER_ROOT"),
    "HOST_LOG_DIRNAME": _setter("HOST_LOG_DIRNAME", lambda: "mcp-logs-other"),
    "DEFAULT_WINDOW_MS": _setter("DEFAULT_WINDOW_MS", lambda: 1),
    "REPORT_VERSION": _setter("REPORT_VERSION", lambda: 7),
    "FOLLOW_UP_OUTCOMES": _setter("FOLLOW_UP_OUTCOMES", lambda: ("saved", "duplicate")),
    "_TOOL_TOKEN": _setter("_TOOL_TOKEN", lambda: re.compile(r"^[a-z_]{1,10}\Z")),
    "_SESSION_TOKEN": _setter("_SESSION_TOKEN", lambda: re.compile(r"^[a-z !-]{1,64}$")),
    "_CALL_START": _setter("_CALL_START", lambda: re.compile(r"^Calling MCP tool: (memory_.+)$")),
    "_CALL_OK": _setter(
        "_CALL_OK", lambda: re.compile(r"^Tool '(.+)' completed successfully in (\d)\d*ms$")
    ),
    "_CALL_FAIL": _setter(
        "_CALL_FAIL", lambda: re.compile(r"^Tool '(memory_save)' failed after (\d+)s:")
    ),
    "_ERROR_TOOL": _setter(
        "_ERROR_TOOL", lambda: re.compile(r"^Error executing tool ([a-z]{1,4})")
    ),
    "_TS": _setter(
        "_TS", lambda: re.compile(r"^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})\.(\d{3})Z$")
    ),
    "_DAYS_BEFORE_MONTH": _setter(
        "_DAYS_BEFORE_MONTH", lambda: tuple(d + 1 for d in M._DAYS_BEFORE_MONTH)
    ),
    "parse_timestamp": _setter(
        "parse_timestamp",
        lambda: _wrap("parse_timestamp", lambda o, t: None if o(t) is None else o(t) + 1),
    ),
    "format_timestamp": _setter("format_timestamp", lambda: lambda ms: f"T{ms}"),
    "_clean": _setter(
        "_clean",
        lambda: _wrap(
            "_clean",
            lambda o, token, pattern: None if token == "memory_recall" else o(token, pattern),
        ),
    ),
    "parse_host_line": _setter(
        "parse_host_line",
        lambda: _wrap("parse_host_line", lambda o, line: None if "s-two" in line else o(line)),
    ),
    "pair_calls": _setter(
        "pair_calls", lambda: _wrap("pair_calls", lambda o, records: (o(records)[0][1:], 70, 80))
    ),
    "default_host_log_root": _setter(
        "default_host_log_root",
        lambda: (
            lambda platform, home: (
                home / "Library" / "Caches" / "claude-cli-nodejs"
                if platform in ("darwin", "linux")
                else None
            )
        ),
    ),
    "resolve_host_log_root": _setter(
        "resolve_host_log_root",
        lambda: _wrap(
            "resolve_host_log_root", lambda o, env, platform=None, home=None: o({}, "darwin", home)
        ),
    ),
    "host_log_files": _setter(
        "host_log_files", lambda: _wrap("host_log_files", lambda o, root: o(root)[:1])
    ),
    "scan_host_log": _setter(
        "scan_host_log",
        lambda: _wrap(
            "scan_host_log",
            lambda o, root, platform=None: o(None, "sunos" if platform == "darwin" else platform),
        ),
    ),
    "parse_event_line": _setter(
        "parse_event_line",
        lambda: _wrap("parse_event_line", lambda o, line: None if "duplicate" in line else o(line)),
    ),
    "scan_event_log": _setter(
        "scan_event_log",
        lambda: _wrap(
            "scan_event_log",
            lambda o, path: o(None if path is None else path.with_name("absent.jsonl")),
        ),
    ),
    "_candidates": _setter(
        "_candidates",
        lambda: _wrap("_candidates", lambda o, event, calls, w: o(event, calls, w * 100)),
    ),
    "join": _setter("join", lambda: _wrap("join", lambda o, events, calls, w: o(events, calls, 0))),
    "_p50": _setter("_p50", lambda: lambda values: -1),
    "_lines_or_none": _setter("_lines_or_none", lambda: lambda lines: lines or ["(nothing)"]),
    "escape_ascii": _setter("escape_ascii", lambda: lambda text: "<PATH>"),
    "render": _setter(
        "render",
        lambda: _wrap(
            "render",
            lambda o, host, events, joined: (
                o(host, events, joined).replace("[join]", "[JOIN]") + "rebound\n"
            ),
        ),
    ),
    **{
        name: _sub(name)
        for name in ("HostRecord", "HostCall", "HostScan", "Event", "EventScan", "Join")
    },
}


def _scrub(value: object, root: Path) -> object:
    text = json.dumps(value, ensure_ascii=False).replace(str(root), "<ROOT>")
    return json.loads(text)


def answers() -> dict[str, object]:
    """Each rebinding's workload answers, and `(none)` and `(restored)`'s."""
    with tempfile.TemporaryDirectory() as scratch:
        root = Path(scratch).resolve()
        write_bed(root)
        saved = dict(vars(M))
        try:
            base = dict(vars(M))
            out = {"(none)": _scrub(workload(root), root)}
            for name, rebind in REBINDS.items():
                rebind()
                out[name] = _scrub(workload(root), root)
                for key in list(vars(M)):
                    if key not in base:
                        delattr(M, key)
                for key, value in base.items():
                    if vars(M).get(key) is not value:
                        setattr(M, key, value)
            out["(restored)"] = _scrub(workload(root), root)
            return out
        finally:
            for key, value in saved.items():
                if vars(M).get(key) is not value:
                    setattr(M, key, value)


def test_every_mcpreport_rebinding_reaches_the_report_as_at_c975baf9() -> None:
    record = json.loads(RECORD.read_text(encoding="utf-8"))
    got = answers()
    assert got["(restored)"] == got["(none)"], "a rebinding outlived its restore"
    assert got["(none)"] == record["(none)"], "the workload's own answers moved"
    wrong = {}
    for name in record:
        if name == "(none)":
            continue
        want = record[name]
        have = {key: got[name].get(key) for key in want}
        if have != want:
            wrong[name] = sorted(key for key in want if have[key] != want[key])
        unchanged = {
            key for key in got[name] if key not in want and got[name][key] != got["(none)"][key]
        }
        if unchanged:
            wrong[name + " (moved where c975baf9 did not)"] = sorted(unchanged)
    assert not wrong, f"rebinding no longer reaches the report as at c975baf9: {wrong}"


def test_the_record_holds_a_change_for_each_reaching_name() -> None:
    """Each name below changed c975baf9's answers (so this file would see it ignored);
    `DEFAULT_WINDOW_MS` changed nothing there (the default was bound when `build_report` was
    defined), and changes nothing here either."""
    record = json.loads(RECORD.read_text(encoding="utf-8"))
    inert = sorted(name for name in record if name != "(none)" and not record[name])
    assert inert == ["DEFAULT_WINDOW_MS"]
    assert set(record) == {"(none)", *REBINDS}


# The public names (no leading underscore, not a module) the hand-written module had at c975baf9,
# measured with vars().
BASE_PUBLIC = (
    "DEFAULT_WINDOW_MS Event EventScan FOLLOW_UP_OUTCOMES HOST_LOG_DIRNAME HOST_LOG_ROOT_ENV "
    "HostCall HostRecord HostScan Join Path REPORT_VERSION Sequence annotations build_report "
    "dataclass default_host_log_root escape_ascii field format_timestamp host_log_files join "
    "pair_calls parse_event_line parse_host_line parse_timestamp render resolve_event_log_path "
    "resolve_host_log_root scan_event_log scan_host_log"
).split()

# The private names tests or callers read, as c975baf9 had them.
BASE_PRIVATE = (
    "_CALL_FAIL _CALL_OK _CALL_START _DAYS_BEFORE_MONTH _ERROR_TOOL _SESSION_TOKEN _TOOL_TOKEN _TS "
    "_candidates _clean _lines_or_none _p50 _stdlib312"
).split()


def test_every_name_of_the_hand_written_module_is_still_there() -> None:
    import types

    public = sorted(
        n
        for n, v in vars(M).items()
        if not n.startswith("_") and not isinstance(v, types.ModuleType)
    )
    assert public == sorted(BASE_PUBLIC)
    assert all(hasattr(M, name) for name in BASE_PRIVATE)


def record() -> dict[str, object]:
    """What the JSON holds: `(none)`'s answers whole, and for each rebinding only the entries it
    changed (an empty dict: it changed none)."""
    got = answers()
    out: dict[str, object] = {"(none)": got["(none)"]}
    plain = got["(none)"]
    for name in REBINDS:
        out[name] = {key: value for key, value in got[name].items() if plain.get(key) != value}  # type: ignore[union-attr]
    return out


if __name__ == "__main__":
    Path(sys.argv[1]).write_text(
        json.dumps(record(), indent=1, sort_keys=True, ensure_ascii=False) + "\n", encoding="utf-8"
    )
