"""The Python halves of `runtime-ts/src/mcpreportseams.ts` (#316 G9, J97-3) answer as the
hand-written `bantamkit/mcpreport.py` did.

`mcpreport.ts` is compiled to `_generated/mcpreport.py`; where the two runtimes answer from their
own libraries it calls a seam, an `[[adapter]]` row of `tools/ts2py-bantamkit/ts2py.toml` whose
Python half is in `_ts2py_adapters.py`. Each test here holds one half to the hand-written answer,
including the three places where Node answers differently and no ruling has been made (M3, M4 and
P1, UNRULED; M1 and M2 are J97-1's, pinned in `tools/conformance/lib/g9_j97.pins.json` with M3 and
M4's report-level answers).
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
    # M1: any Unicode decimal digit is a digit here (JavaScript's `\d` is ASCII).
    assert A.mr_timestamp_ms("٢٠٢٦-08-24T09:00:00.000Z") == reference("2026-08-24T09:00:00.000Z")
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


def test_call_arm_m3_python_dot_crosses_u2028_and_cr() -> None:
    """M3 (UNRULED): the failure arm's `(.+)` is greedy and Python's `.` crosses U+2028 and CR,
    so a second `' failed after Ns:` beyond either is where the capture ends; JavaScript's stops
    at the first quote (Node: `['call-fail', 'memory_save', 1000]`)."""
    assert A.mr_call_arm("Tool 'memory_save' failed after 1s:\u2028' failed after 2s:") == [
        "call-fail",
        "memory_save' failed after 1s:\u2028",
        2000,
    ]
    assert A.mr_call_arm("Tool 'memory_save' failed after 0s:\r' failed after 2s: x") == [
        "call-fail",
        "memory_save' failed after 0s:\r",
        2000,
    ]
    # ... and the tool token then refuses it: the record is `other`.
    line = json.dumps(
        {
            "debug": "Tool 'memory_save' failed after 1s:\u2028' failed after 2s:",
            "timestamp": "2026-08-24T09:00:00.000Z",
            "sessionId": "s",
        }
    )
    assert M.parse_host_line(line) == M.HostRecord(1787562000000, "s", "other")
    assert A.mr_call_arm("Calling MCP tool: memory_save") == ["call-start", "memory_save", None]
    assert A.mr_call_arm("Tool 'x' completed successfully in 12ms") == ["call-ok", "x", 12]
    assert A.mr_call_arm("Tool 'x' failed after 3s: boom") == ["call-fail", "x", 3000]
    assert A.mr_call_arm("Tool 'x' completed successfully in 12ms\n") == ["call-ok", "x", 12]
    assert A.mr_call_arm("Server started") is None


def test_duration_text_m4_prints_the_integers_the_host_wrote() -> None:
    """M4 (UNRULED): above 2^53 Python's integers are exact; Node orders and prints doubles
    (`min=9007199254740992 p50=9007199254740992 max=18014398509481984`)."""
    values = [9007199254740993, 9007199254740992, 18014398509481985]
    assert (
        A.mr_duration_text(values)
        == "min=9007199254740992 p50=9007199254740993 max=18014398509481985"
    )
    assert A.mr_p50(values) == 9007199254740993
    assert A.mr_p50([9, 51]) == 9 and A.mr_p50([4, 1, 3]) == 3


def test_pair_key_p1_keeps_parts_holding_nul_apart() -> None:
    """P1 (UNRULED): the hand-written module keyed its buckets by a tuple; Node joins the two
    parts with a NUL, so `("a\\0b", "c")` and `("a", "b\\0c")` share a bucket there. Only a
    direct call can hand either runtime such a part: the tokens a log yields hold no NUL."""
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


def test_number_text_is_the_f_string_of_the_number() -> None:
    """A window a direct caller passes as a float prints as Python prints it (`250.0`); Node
    prints `250`. A report built from logs only ever prints integers."""
    assert A.mr_number_text(250) == "250"
    assert A.mr_number_text(250.0) == "250.0"
    report = M.render(M.HostScan(None, "not-found"), M.EventScan(None, "off"), M.Join(250.0))
    assert "window-ms: 250.0\n" in report


def test_read_log_text_replaces_and_reads_universal_newlines(tmp_path: Path) -> None:
    p = tmp_path / "x.jsonl"
    p.write_bytes(b"a\r\nb\rc\n\xff\xe0\xb8")
    assert A.mr_read_log_text(str(p)) == "a\nb\nc\n\ufffd\ufffd"
    assert A.mr_read_log_text(str(tmp_path / "missing")) is None
    assert A.mr_read_log_text(str(tmp_path)) is None


def test_loads_or_null_is_stdlib312_json() -> None:
    assert A.mr_loads_or_null('{"x": NaN}')["x"] != 0
    assert A.mr_loads_or_null("{not json") is None
    assert A.mr_loads_or_null('{"a": 1, "a": 2}') == {"a": 2}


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
