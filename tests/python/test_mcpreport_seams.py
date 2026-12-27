"""`runtime-ts/src/mcpreportseams.ts` (#316 G9, J97-3) answers in Python as the hand-written
`bantamkit/mcpreport.py` did.

Its line and number policy is `runtime-ts/src/mcpreportpolicy.ts`, compiled to
`_generated/mcpreportpolicy.py` (J105-PT17); where the two runtimes answer from their own
libraries (the read, the JSON parse, the sort, the bucket key, the platform) the row is an
`[[adapter]]` of `tools/crabpot-bantamkit/crabpot.toml` whose Python half is in
`_crabpot_adapters.py`. Each test here holds one of them to the hand-written answer,
or, where the owner ruled a divergence on 2026-12-10 (J97-L), to the ruled one: M1, M2, M3 and
the float window as Node, M4 and P1 as Python (report-level answers pinned in
`tools/conformance/lib/g9_j97.pins.json`).
"""

from __future__ import annotations

import datetime
import json
import re
import sys
from pathlib import Path

import pytest

from bantamkit import mcpreport as M
from bantamkit._generated import _crabpot_adapters as A
from bantamkit._generated import mcpreportpolicy as P


def test_timestamp_ms_is_the_hand_written_parse_timestamp() -> None:
    stamp_pattern = re.compile(
        r"^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})\.([0-9]{3})Z$"
    )

    def reference(text: str) -> int | None:
        m = stamp_pattern.match(text)
        if m is None:
            return None
        parts = [int(p) for p in m.groups()]
        try:
            d = datetime.datetime(*parts[:6], tzinfo=datetime.UTC)
        except ValueError:
            return None
        return int(d.timestamp()) * 1000 + parts[6]

    stamps = [
        f"{y:04d}-{mo:02d}-{d:02d}T{h:02d}:{mi:02d}:{s:02d}.{ms:03d}Z"
        for y in (1, 1969, 1970, 2000, 2024, 2026, 2100, 9999)
        for mo in (1, 2, 3, 12)
        for d in (1, 28, 29)
        for h, mi, s, ms in ((0, 0, 0, 0), (23, 59, 59, 999))
    ]
    for stamp in stamps:
        want = reference(stamp)
        if want is not None:  # a day datetime refuses is the arithmetic's own: below
            assert A.mr_timestamp_ms(stamp) == want, stamp
    # Accepted where datetime refuses, as the hand-written arithmetic did: a leap second, and
    # a day past the month's end (February 30 is March 2).
    assert A.mr_timestamp_ms("2026-06-30T23:59:60.000Z") == reference("2026-07-01T00:00:00.000Z")
    assert A.mr_timestamp_ms("2026-02-30T00:00:00.000Z") == reference("2026-03-02T00:00:00.000Z")
    # M1, ruled as Node (J97-L): ASCII digits only; `\d` took any decimal digit until then.
    assert A.mr_timestamp_ms("٢٠٢٦-08-24T09:00:00.000Z") is None
    assert A.mr_timestamp_ms("２０２６-08-24T09:00:00.000Z") is None
    # Python's `$` matches before one final newline.
    assert A.mr_timestamp_ms("2026-08-24T09:00:00.000Z\n") == reference("2026-08-24T09:00:00.000Z")
    for bad in (
        "2026-13-01T00:00:00.000Z",
        "2026-00-01T00:00:00.000Z",
        "2026-01-32T00:00:00.000Z",
        "2026-01-01T24:00:00.000Z",
        "2026-01-01T00:60:00.000Z",
        "2026-01-01T00:00:61.000Z",
        "2026-08-24T09:00:00.00Z",
        "2026-08-24T09:00:00.000Z\n\n",
        "",
    ):
        assert A.mr_timestamp_ms(bad) is None, bad


def test_call_arm_m3_dot_stops_at_cr_and_u2028_as_javascripts() -> None:
    """M3, ruled as Node (J97-L): the capture is JavaScript's `.`, which stops at CR, U+2028 and
    U+2029, so a second `' failed after Ns:` beyond one is not where it ends. Until J97-L Python's
    `.` crossed both and the capture (`memory_save' failed after 1s:\u2028`) was no tool name."""
    assert P.call_arm("Tool 'memory_save' failed after 1s:\u2028' failed after 2s:") == [
        "call-fail",
        "memory_save",
        1000,
    ]
    assert P.call_arm("Tool 'memory_save' failed after 0s:\r' failed after 2s: x") == [
        "call-fail",
        "memory_save",
        0,
    ]
    assert P.call_arm("Calling MCP tool: memory\u2029save") is None
    nel = "memory\x85save"
    assert P.call_arm(f"Calling MCP tool: {nel}") == ["call-start", nel, None]
    # M1, ruled as Node: ASCII digits only.
    assert P.call_arm("Tool 'x' completed successfully in ٥١ms") is None
    assert P.call_arm("Tool 'x' failed after ２s: boom") is None
    line = json.dumps(
        {
            "debug": "Tool 'memory_save' failed after 1s:\u2028' failed after 2s:",
            "timestamp": "2026-08-24T09:00:00.000Z",
            "sessionId": "s",
        }
    )
    assert M.parse_host_line(line) == M.HostRecord(
        1787562000000, "s", "call-fail", "memory_save", 1000
    )
    assert P.call_arm("Calling MCP tool: memory_save") == ["call-start", "memory_save", None]
    assert P.call_arm("Tool 'x' completed successfully in 12ms") == ["call-ok", "x", 12]
    assert P.call_arm("Tool 'x' failed after 3s: boom") == ["call-fail", "x", 3000]
    assert P.call_arm("Tool 'x' completed successfully in 12ms\n") == ["call-ok", "x", 12]
    assert P.call_arm("Server started") is None


def test_duration_text_m4_prints_the_integers_the_host_wrote() -> None:
    """M4, ruled as Python (J97-L): above 2^53 the integers the host wrote, exactly. Node
    printed doubles (`min=9007199254740992 p50=9007199254740992 max=18014398509481984`) until
    J97-L, and now carries a `BigInt` past 2^53."""
    values = [
        P.call_arm(f"Tool 'x' completed successfully in {ms}ms")[2]
        for ms in ("9007199254740993", "9007199254740992", "18014398509481985")
    ]
    assert (
        P.duration_text(values)
        == "min=9007199254740992 p50=9007199254740993 max=18014398509481985"
    )
    assert str(P.p50(values)) == "9007199254740993n"
    line = json.dumps(
        {
            "debug": "Tool 'x' completed successfully in 18014398509481985ms",
            "timestamp": "2026-08-24T09:00:00.000Z",
            "sessionId": "s",
        }
    )
    record = M.parse_host_line(line)
    assert type(record.duration_ms) is int and record.duration_ms == 18014398509481985
    (call,), _, _ = M.pair_calls([record])
    assert type(call.duration_ms) is int and call.duration_ms == 18014398509481985
    event = M.Event(record.ts_ms, "x", "saved")
    joined = M.Join(250, matched=[(event, call)])
    report = M.render(M.HostScan(None, "not-found"), M.EventScan(None, "off"), joined)
    assert "min=18014398509481985 p50=18014398509481985 max=18014398509481985\n" in report
    assert P.p50([9, 51]) == 9 and P.p50([4, 1, 3]) == 3


def test_pair_key_p1_keeps_parts_holding_nul_apart() -> None:
    """P1, ruled as Python (J97-L): the hand-written module keyed its buckets by a tuple; Node
    joined the two parts with a NUL until J97-L, so `("a\\0b", "c")` and `("a", "b\\0c")`
    shared a bucket there (now `a`'s length leads its key). Only a direct call can hand either
    runtime such a part: the tokens a log yields hold no NUL."""
    assert A.mr_pair_key("a\x00b", "c") != A.mr_pair_key("a", "b\x00c")
    calls, incomplete, orphans = M.pair_calls(
        [
            M.HostRecord(1, "a\x00b", "call-start", "c"),
            M.HostRecord(2, "a", "call-ok", "b\x00c", 1),
        ]
    )
    assert (incomplete, orphans) == (1, 1)
    assert [(c.session, c.tool, c.start_ms, c.end_ms) for c in calls] == [
        ("a\x00b", "c", 1, None),
        ("a", "b\x00c", None, 2),
    ]


def test_number_text_prints_a_float_as_javascript_does() -> None:
    """A window a direct caller passes as a float prints as Node prints it (`250`, ruled
    2026-12-10, J97-L; `250.0` until then). A report built from logs only ever prints integers."""
    assert P.number_text(250) == "250"
    assert P.number_text(250.0) == "250"
    assert P.number_text(0.5) == "0.5"
    assert P.number_text(1e21) == "1e+21"
    report = M.render(M.HostScan(None, "not-found"), M.EventScan(None, "off"), M.Join(250.0))
    assert "window-ms: 250\n" in report
    report = M.render(M.HostScan(None, "not-found"), M.EventScan(None, "off"), M.Join(2**60))
    assert f"window-ms: {2**60}\n" in report


def test_read_log_text_replaces_and_reads_universal_newlines(tmp_path: Path) -> None:
    p = tmp_path / "x.jsonl"
    p.write_bytes(b"a\r\nb\rc\n\xff\xe0\xb8")
    assert A.mr_read_log_text(str(p)) == "a\nb\nc\n\ufffd\ufffd"
    assert A.mr_read_log_text(str(tmp_path / "missing")) is None
    assert A.mr_read_log_text(str(tmp_path)) is None


def test_loads_or_null_is_stdlib312_json() -> None:
    assert A.mr_loads_or_null('{"x": NaN}')["x"] != 0
    # M2, ruled as Node (J97-L): a line nested past the parser's limit is no record, not a raise.
    assert A.mr_loads_or_null("[" * 100_000 + "]" * 100_000) is None
    assert A.mr_loads_or_null("{not json") is None
    assert A.mr_loads_or_null('{"a": 1, "a": 2}') == {"a": 2}


def test_an_event_log_line_nested_past_the_parser_is_one_unreadable_record(tmp_path: Path) -> None:
    """M2 (ruled as Node, J97-L) reaches the event log too (J97-X, S3): `parse_event_line` reads
    through the same `loadsOrNull`, so an event line nested past the parser answers `None` and
    `scan_event_log` counts it unreadable; 0.40 and 2ea1bd8e raised `RecursionError` out of both
    and `--mcp-report` died with a traceback (`--suite mcpreport`: `... an event-log line nested
    100,000 levels`)."""
    deep = '{"v": 1, "x": ' + "[" * 100_000 + "]" * 100_000 + "}"
    assert M.parse_event_line(deep) is None
    good = json.dumps({"v": 1, "ts": "2026-08-24T09:00:00.000Z", "tool": "memory_save",
                       "outcome": "saved", "detail": {}})
    log = tmp_path / "events.jsonl"
    log.write_text(f"{deep}\n{good}\n", encoding="utf-8")
    scan = M.scan_event_log(log)
    assert (scan.records, scan.unreadable, len(scan.events)) == (2, 1, 1)


def _join_shape(joined: M.Join) -> object:
    return (
        [(e.ts_ms, e.tool, c.tool) for e, c in joined.matched],
        [(e.ts_ms, e.tool) for e in joined.unmatched_events],
        [c.tool for c in joined.unmatched_calls],
        joined.ambiguous_groups,
        (joined.ambiguous_events, joined.ambiguous_calls),
        repr(joined.window_ms),
    )


def _call(tool: object, start: object = 1000, end: object = 1010) -> M.HostCall:
    return M.HostCall(tool, "s", start, end, True, 10)  # type: ignore[arg-type]


@pytest.mark.parametrize(
    ("events", "calls", "window"),
    [
        ([M.Event(None, "t", "saved")], [_call("t")], 5),  # type: ignore[arg-type]
        ([M.Event("1005", "t", "saved")], [_call("t")], 5),  # type: ignore[arg-type]
        ([M.Event(1005, True, "saved")], [_call("t")], 5),  # type: ignore[arg-type]
        ([M.Event(1005, "t", None)], [_call("t")], 5),  # type: ignore[arg-type]
        ([M.Event(1005, "t", "saved")], [_call(["t"])], 5),
        ([M.Event(1005, "t", "saved")], [_call("t", "1000")], 5),
        ([M.Event(1005, "t", "saved")], [_call("t")], None),
        ([M.Event(1005, "t", "saved")], [_call("t")], "5"),
    ],
    ids=["ts-None", "ts-str", "tool-True", "outcome-None", "tool-list", "start-str",
         "window-None", "window-str"],
)
def test_join_refuses_what_is_no_number_and_no_name(
    events: list[M.Event], calls: list[M.HostCall], window: object
) -> None:
    with pytest.raises(TypeError, match="expected a (number|str), got "):
        M.join(events, calls, window)  # type: ignore[arg-type]


def test_join_takes_any_iterable_and_any_number() -> None:
    event, call = M.Event(1011, "t", "saved"), _call("t")
    want = _join_shape(M.join([event], [call], 1))

    class F(float):
        pass

    assert _join_shape(M.join((e for e in [event]), (c for c in [call]), 1)) == want
    assert _join_shape(M.join([event], [call], True)) == want
    assert _join_shape(M.join([M.Event(F(1011), "t", "saved")], [call], 1)) == want
    joined = M.join([event], [call], 1)
    assert joined.matched[0][0] is event and joined.matched[0][1] is call


def test_the_report_refuses_a_window_and_a_path_it_cannot_read(tmp_path: Path) -> None:
    env = {M.HOST_LOG_ROOT_ENV: str(tmp_path)}

    def window(w: object) -> list[str]:
        out = M.build_report(env, None, w, platform="darwin")  # type: ignore[arg-type]
        return [line for line in out.splitlines() if line.startswith("window-ms:")]

    assert window(5.0) == ["window-ms: 5"]
    assert window(True) == ["window-ms: 1"]
    with pytest.raises(TypeError, match="expected a number, got NoneType"):
        window(None)
    for path in (Path("/"), Path(".")):
        with pytest.raises(ValueError, match="has an empty name"):
            M.build_report(env, path, platform="darwin")
        with pytest.raises(ValueError, match="has an empty name"):
            M.scan_event_log(path)


def test_sorted_by_is_a_stable_python_sort() -> None:
    items = [[3, "b"], [1, "z"], [3, "a"], [1, "z"], [2, "\U0001f600"], [2, "\uffff"]]
    out = A.mr_sorted_by(items, lambda x: [x[0], x[1]])
    assert out == sorted(items, key=lambda x: (x[0], x[1]))
    assert out[0] is items[1] and out[1] is items[3]


def test_error_tool_and_host_platform() -> None:
    assert P.error_tool("Error executing tool memory_save: boom") == "memory_save"
    assert P.error_tool("Error executing tool Memory: boom") is None
    assert A.mr_host_platform() == sys.platform


def test_escape_ascii_hands_back_a_plain_string() -> None:
    """J97-P: a text with nothing to escape is answered by one regex test; the answer is still a
    plain `str`, as the walk built one, for a `str` subclass too."""

    class Text(str):
        pass

    for given in (Text("abc"), Text(""), "abc", " ~"):
        answer = M.escape_ascii(given)
        assert type(answer) is str and answer == str(given)
    assert M.escape_ascii(Text("é")) == "\\u00e9"


def test_escape_ascii_of_a_non_string_is_a_type_error() -> None:
    for given in (5, b"ab", ["a"], None):
        with pytest.raises(TypeError, match="expected a str, got "):
            M.escape_ascii(given)  # type: ignore[arg-type]
