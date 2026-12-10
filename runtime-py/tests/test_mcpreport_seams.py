"""The Python halves of `runtime-ts/src/mcpreportseams.ts` (#316 G9, J97-3) answer as the
hand-written `bantamkit/mcpreport.py` did.

`mcpreport.ts` is compiled to `_generated/mcpreport.py`; where the two runtimes answer from their
own libraries it calls a seam, an `[[adapter]]` row of `tools/ts2py-bantamkit/ts2py.toml` whose
Python half is in `_ts2py_adapters.py`. Each test here holds one half to the hand-written answer,
or, where the owner ruled a divergence on 2026-12-10 (J97-L), to the ruled one: M1, M2, M3 and
the float window as Node, M4 and P1 as Python (report-level answers pinned in
`tools/conformance/lib/g9_j97.pins.json`).
"""

from __future__ import annotations

import datetime
import json
import sys
from pathlib import Path

from bantamkit import mcpreport as M
from bantamkit._generated import _ts2py_adapters as A


def test_timestamp_ms_is_the_hand_written_parse_timestamp() -> None:
    def reference(text: str) -> int | None:
        m = M._TS.match(text)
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
    assert A.mr_call_arm("Tool 'memory_save' failed after 1s:\u2028' failed after 2s:") == [
        "call-fail",
        "memory_save",
        1000,
    ]
    assert A.mr_call_arm("Tool 'memory_save' failed after 0s:\r' failed after 2s: x") == [
        "call-fail",
        "memory_save",
        0,
    ]
    assert A.mr_call_arm("Calling MCP tool: memory\u2029save") is None
    nel = "memory\x85save"
    assert A.mr_call_arm(f"Calling MCP tool: {nel}") == ["call-start", nel, None]
    # M1, ruled as Node: ASCII digits only.
    assert A.mr_call_arm("Tool 'x' completed successfully in ٥١ms") is None
    assert A.mr_call_arm("Tool 'x' failed after ２s: boom") is None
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
    assert A.mr_call_arm("Calling MCP tool: memory_save") == ["call-start", "memory_save", None]
    assert A.mr_call_arm("Tool 'x' completed successfully in 12ms") == ["call-ok", "x", 12]
    assert A.mr_call_arm("Tool 'x' failed after 3s: boom") == ["call-fail", "x", 3000]
    assert A.mr_call_arm("Tool 'x' completed successfully in 12ms\n") == ["call-ok", "x", 12]
    assert A.mr_call_arm("Server started") is None


def test_duration_text_m4_prints_the_integers_the_host_wrote() -> None:
    """M4, ruled as Python (J97-L): above 2^53 the integers the host wrote, exactly. Node
    printed doubles (`min=9007199254740992 p50=9007199254740992 max=18014398509481984`) until
    J97-L, and now carries a `BigInt` past 2^53."""
    values = [9007199254740993, 9007199254740992, 18014398509481985]
    assert (
        A.mr_duration_text(values)
        == "min=9007199254740992 p50=9007199254740993 max=18014398509481985"
    )
    assert A.mr_p50(values) == 9007199254740993
    assert A.mr_p50([9, 51]) == 9 and A.mr_p50([4, 1, 3]) == 3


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
    assert A.mr_number_text(250) == "250"
    assert A.mr_number_text(250.0) == "250"
    assert A.mr_number_text(0.5) == "0.5"
    assert A.mr_number_text(1e21) == "1e+21"
    assert A.mr_number_text(2**60) == str(2**60)
    report = M.render(M.HostScan(None, "not-found"), M.EventScan(None, "off"), M.Join(250.0))
    assert "window-ms: 250\n" in report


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


def test_sorted_by_is_a_stable_python_sort() -> None:
    items = [[3, "b"], [1, "z"], [3, "a"], [1, "z"], [2, "\U0001f600"], [2, "\uffff"]]
    out = A.mr_sorted_by(items, lambda x: [x[0], x[1]])
    assert out == sorted(items, key=lambda x: (x[0], x[1]))
    assert out[0] is items[1] and out[1] is items[3]


def test_error_tool_and_host_platform() -> None:
    assert A.mr_error_tool("Error executing tool memory_save: boom") == "memory_save"
    assert A.mr_error_tool("Error executing tool Memory: boom") is None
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


def test_escape_ascii_of_a_non_string_answers_as_the_hand_written_loop() -> None:
    """Restored by J97-L: before #316 G9 `escape_ascii` iterated its argument, so a non-`str`
    raised what the loop raised (`escape_ascii(5)`: `TypeError`), where the generated function
    answered `''`."""
    import pytest

    with pytest.raises(TypeError, match="'int' object is not iterable"):
        M.escape_ascii(5)
    with pytest.raises(TypeError, match="ord\\(\\) expected"):
        M.escape_ascii(b"ab")
    assert M.escape_ascii(["a", "\u00e9"]) == "a\\u00e9"
