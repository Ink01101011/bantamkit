"""What the analyst answers over one fixed workload, and the names of the module, as at c975baf9.

c975baf9 is the last commit with the hand-written `bantamkit/mcpreport.py` (#316 G9, J97-3). A
fixed workload is read from a scratch directory and held to what c975baf9 answered
(`data/c975baf9-mcpreport-workload.json`).

The JSON is recorded from the c975baf9 tree, not from this one, and checked by hand:

    PYTHONPATH=<c975baf9 checkout>/runtime-py/src python runtime-py/tests/test_mcpreport_record.py OUT
"""

# ruff: noqa: E501
from __future__ import annotations

import json
import sys
import tempfile
from pathlib import Path

from bantamkit import mcpreport as M

RECORD = Path(__file__).parent / "data" / "c975baf9-mcpreport-workload.json"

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


def _scrub(value: object, root: Path) -> object:
    text = json.dumps(value, ensure_ascii=False).replace(str(root), "<ROOT>")
    return json.loads(text)


def answers() -> object:
    """The workload's answers, over a fresh bed."""
    with tempfile.TemporaryDirectory() as scratch:
        root = Path(scratch).resolve()
        write_bed(root)
        return _scrub(workload(root), root)


def test_the_analyst_answers_the_workload_as_at_c975baf9() -> None:
    record = json.loads(RECORD.read_text(encoding="utf-8"))
    assert answers() == record["(none)"], "the workload's own answers moved"


# The public names (no leading underscore, not a module) the hand-written module had at c975baf9,
# measured with vars().
BASE_PUBLIC = (
    "DEFAULT_WINDOW_MS Event EventScan FOLLOW_UP_OUTCOMES HOST_LOG_DIRNAME HOST_LOG_ROOT_ENV "
    "HostCall HostRecord HostScan Join Path REPORT_VERSION Sequence annotations build_report "
    "dataclass default_host_log_root escape_ascii field format_timestamp host_log_files join "
    "pair_calls parse_event_line parse_host_line parse_timestamp render resolve_event_log_path "
    "resolve_host_log_root scan_event_log scan_host_log"
).split()

# The private names of the hand-written module that tests or `_join_as_written` still read.
BASE_PRIVATE = "_candidates _lines_or_none _p50 _stdlib312".split()


def test_every_name_of_the_hand_written_module_is_still_there() -> None:
    import types

    public = sorted(
        n
        for n, v in vars(M).items()
        if not n.startswith("_") and not isinstance(v, types.ModuleType)
    )
    assert public == sorted(BASE_PUBLIC)
    assert all(hasattr(M, name) for name in BASE_PRIVATE)


if __name__ == "__main__":
    Path(sys.argv[1]).write_text(
        json.dumps({"(none)": answers()}, indent=1, sort_keys=True, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
