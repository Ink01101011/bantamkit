"""job66/J66-3: the frames the SDK's stdin reader used to drop, and the daemon reader (#148, #181).

The differential against the port is the `j66-3:` block of `tools/conformance/suites/wire.mjs`,
which drives both real servers over stdio. What is here is `mcpstdio` alone.
"""

from __future__ import annotations

import _pyio
import asyncio
import io
import json
import os

import mcp_types
import pytest

from bantamkit.mcpstdio import _DaemonLines, _frames_out, _Lines, _sdk_stdio

PARSE = '{"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error"}}'
INVALID = '{"jsonrpc":"2.0","id":null,"error":{"code":-32600,"message":"Invalid Request"}}'


def _read(*lines: str) -> tuple[list[str], list[str]]:
    """The lines handed to the SDK, and the frames written instead of the others."""
    written: list[str] = []

    class Writes:
        async def send(self, item) -> None:
            written.append(item.message.model_dump_json(by_alias=True, exclude_unset=True))

    async def read() -> list[str]:
        reader = _Lines(_DaemonLines(io.StringIO("".join(lines))), frozenset({"memory_save"}))
        reader.write_stream = Writes()
        return [line async for line in reader]

    return asyncio.run(read()), written


@pytest.mark.parametrize(
    ("line", "expected"),
    [
        ("{not json\n", PARSE),
        ("NaN\n", PARSE),
        ('[{"jsonrpc":"2.0","id":901,"method":"ping"}]\n', INVALID),
        ("[]\n", INVALID),
        ("42\n", INVALID),
        ('"a string"\n', INVALID),
        ('{"jsonrpc":"2.0","id":5}\n', INVALID),
        ('{"id":6,"method":"ping"}\n', INVALID),
        ('{"jsonrpc":"2.0","id":"s","method":3}\n', INVALID),
        ('{"jsonrpc":"2.0","id":7,"method":"ping","params":[]}\n', INVALID),
        ('{"jsonrpc":"1.0","id":8,"method":"ping"}\n', INVALID),
        ('{"jsonrpc":"2.0","id":3,"method":"ping","params":{"_meta":{"x":"\\ud800"}}}\n', INVALID),
        ('{"jsonrpc":"2.0","id":4,"method":"ping","params":{"_meta":{"x":NaN}}}\n', PARSE),
        ('\ufeff{"jsonrpc":"2.0","id":1,"method":"ping"}\n', PARSE),
        ("\ufeff\n", PARSE),
        # CPython reads no int past 4,300 digits; such a float it reads, and the SDK does not.
        ('{"jsonrpc":"2.0","id":1,"method":"ping","params":{"a":%s}}\n' % ("1" * 4301), PARSE),
        ('{"jsonrpc":"2.0","id":%s,"method":"ping"}\n' % ("1" * 4301), PARSE),
        ('{"jsonrpc":"2.0","id":1,"method":"ping","params":{"a":%s.5}}\n' % ("1" * 4301), INVALID),
        ('{"jsonrpc":"2.0","id":1.0,"result":{}}\n', INVALID),
    ],
)
def test_148_a_frame_the_sdk_drops_is_answered_with_id_null(line, expected):
    assert _read(line) == ([], [expected])


@pytest.mark.parametrize(
    "line",
    [
        '{"jsonrpc":"2.0","id":1,"method":"ping"}\n',
        '{"jsonrpc":"2.0","id":123456789012345678901234567890,"method":"ping"}\n',
        # Not a str and not an int: pydantic reads a notification, which is not answered.
        '{"jsonrpc":"2.0","id":1.0,"method":"ping"}\n',
        '{"jsonrpc":"2.0","id":null,"method":"ping"}\n',
        '{"jsonrpc":"2.0","id":10,"method":"ping","extra":1}\n',
        '{"jsonrpc":"2.0","id":11,"method":"ping","params":null}\n',
    ],
)
def test_148_a_frame_the_sdk_reads_is_left_to_the_sdk(line):
    assert _read(line) == ([line], [])


def test_a_blank_line_is_dropped():
    assert _read("\n", " \t\n", "\x1c\n") == ([], [])


def _call(name: str, arguments: str, id_text: str = "7") -> str:
    params = f'{{"name":{name},"arguments":{arguments}}}'
    return f'{{"jsonrpc":"2.0","id":{id_text},"method":"tools/call","params":{params}}}\n'


def test_160_a_served_tools_call_is_refused_by_name_with_its_own_id():
    line = _call('"memory_save"', '{"b":["x","a\\ud800"],"1":"\\udc00"}', "123456789012345678901")
    text = (
        "Error executing tool memory_save: argument 'b[1]' holds a lone surrogate (U+D800), "
        "which is not text; nothing was done"
    )
    result = f'{{"content":[{{"text":"{text}","type":"text"}}],"isError":true}}'
    answer = f'{{"jsonrpc":"2.0","id":123456789012345678901,"result":{result}}}'
    assert _read(line) == ([], [answer])


@pytest.mark.parametrize(
    "line",
    [
        _call('"nope"', '{"a":"\\ud800"}'),  # not served
        _call('"memory_save"', '{"a":"\\ud800"}', "1.0"),  # no id
        _call('"memory_save"', '{"\\ud800":1}'),  # in a key only
        _call('{"a":1}', '{"a":"\\ud800"}'),  # a name that is no str ended the server before
    ],
)
def test_160_any_other_lone_surrogate_is_an_invalid_request(line):
    assert _read(line) == ([], [INVALID])


def test_160_a_surrogate_pair_and_an_escaped_backslash_are_text():
    paired = _call('"memory_save"', '{"a":"\\ud83d\\ude00","b":"\\\\ud800"}')
    assert _read(paired) == ([paired], [])


def test_160_an_id_that_holds_a_lone_surrogate_is_echoed_as_its_escape():
    # The SDK's own writer could not encode it and the server ended.
    _, written = _read(_call('"memory_save"', '{"a":"\\ud800"}', '"\\ud801"'))
    assert written[0].startswith('{"jsonrpc":"2.0","id":"\\ud801","result":')


def test_181_the_daemon_reader_yields_every_line_then_stops():
    async def collect() -> list[str]:
        return [line async for line in _DaemonLines(io.StringIO("a\nb\n\nc"))]

    assert asyncio.run(collect()) == ["a\n", "b\n", "\n", "c"]


def test_a_frame_ends_in_one_lf_on_windows_too(monkeypatch):
    """CPython's Python-coded `TextIOWrapper` reads `os.linesep` when it runs, so this machine can
    play Windows; the second write shows that it does."""
    monkeypatch.setattr(os, "linesep", "\r\n")
    monkeypatch.setattr(_sdk_stdio, "_UnownedTextWrapper", _pyio.TextIOWrapper)
    ours, default = _pyio.BytesIO(), _pyio.BytesIO()
    # Named, because a wrapper that is collected closes its buffer.
    texts = (_frames_out(ours), _pyio.TextIOWrapper(default, encoding="utf-8"))
    for text in texts:
        text.write("{}\n")
        text.flush()
    assert (ours.getvalue(), default.getvalue()) == (b"{}\n", b"{}\r\n")


@pytest.mark.parametrize(
    ("code", "read"),
    [
        *((text, True) for text in ("\u00a01", "\f1\v", "\x851\u3000", "1" * 330)),
        ("-" + "1" * 4300, True),
        *((text, True) for text in ("0__1", "0-1", "+0_-1", "-09", "1_0.00", "0" * 5000)),
        *((text, False) for text in ("\ufeff1", "\x1c1", "1" * 4301, "-1" + "0" * 4300)),
        *((text, False) for text in ("+-1", "0-01", "0_", "1__0", "1.", "\u0663", "1e2", "")),
        (int("1" * 330), True),
        (float("inf"), False),
    ],
)
def test_an_error_whose_code_is_an_int_to_the_sdk_is_left_to_the_sdk(code, read):
    written = "1e400" if code == float("inf") else json.dumps(code)
    line = f'{{"jsonrpc":"2.0","id":1,"error":{{"code":{written},"message":"why"}}}}\n'
    try:
        mcp_types.jsonrpc_message_adapter.validate_json(line, by_name=False)
        sdk_reads = True
    except ValueError:
        sdk_reads = False
    assert sdk_reads is read
    assert _read(line) == (([line], []) if read else ([], [INVALID]))
