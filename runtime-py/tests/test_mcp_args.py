"""The compiled argument check against pydantic, which it replaced.

The old side is `reference_mcp_server.py`: `mcpstdio.lone_surrogate_argument`, then
the tool's metadata object. Both sides are compared by the whole sentence, or by the `repr` of what
they bind (so `1`, `1.0` and `True` differ).
"""

import itertools

import pytest

pytest.importorskip("mcp")

from reference_mcp_server import reference_server  # noqa: E402

from bantamkit import _mcp_args  # noqa: E402
from bantamkit._generated import pyargs  # noqa: E402
from bantamkit._generated._crabpot_adapters import _untagged  # noqa: E402
from bantamkit.mcpstdio import lone_surrogate_argument  # noqa: E402
from bantamkit.memory import Memory  # noqa: E402
from bantamkit.workflowtools import RENAMED_TOOLS  # noqa: E402

NUMBERS = [
    *(0, 1, 2, -1, 2**53 - 1, 2**53, 2**53 + 1, 2**63 - 1, 2**63, -(2**63), -(2**63) - 1),
    *(10**30, 10**4299, 0.0, -0.0, 1.0, 2.0, 3.0, 0.5, 2.5, 1e16, 9.2e18, 9.3e18, 1e300),
    *(float(2**63), -float(2**63), float("inf"), float("-inf"), float("nan")),
]
INTEGER_TEXTS = [
    *("", "2", "  3  ", "2_0", "+2", "-3", "- 3", "+-3", "2__0", "_2", "2_", "0x10", "1e3", "2.5"),
    *("3.0", "3.", ".0", "3_0.0", "3.0_0", "+3.0", "-0", "-0.0", "00012", "0__1", "0-1", "-_1"),
    *("٣", "２", "\ufeff3", "3\ufeff", "\x853", "\u00a03\u3000", "\x1c3", "\u200b3", "3\x00"),
    *("9223372036854775807", "9223372036854775808", "-9223372036854775809"),
    *("9" * 4300, "9" * 4301, "-" + "9" * 4301, "+" + "9" * 4301, "0" * 4301 + "1"),
    *("9" * 4301 + ".0", "9" * 4301 + "x", "9_" * 4299 + "9", "9_" * 4300 + "9", "x" * 4301),
]
BOOLEAN_TEXTS = ["true", "TRUE", " true ", "on", "oF", "off", "y", "n", "yes", "NO", "t", "f", "İ"]
JSON_TEXTS = [
    *("null", "[]", "[1]", '["a", 1, null]', "{}", '{"a": 1}', '{"a": "1"}', '{"a": -1}', "[{}]"),
    *('[{}, 1, "x"]', '["\\ud800"]', '{"\\ud800": 1}', '["\\ud83d\\ude00"]', "\ufeff[]", "[NaN]"),
    *("[1e999]", "NaN", "[1,]", '"x"', '["ก"]', '{"a": 1, "a": "z"}', "[1.0, -0.0, 1e5, 1e16]"),
    *("[" + "1" * 4300 + "]", "[" + "1" * 4301 + "]", '{"a": ' + "1" * 4301 + ', "a": 1}'),
    *("[" * 512 + "]" * 512, "[" * 513 + "]" * 513, "[" * 20000),
]
TEXTS = [
    *("ก" * 15, "ก" * 17, "a" + "ก" * 30, "ab" + "ก" * 30, "ภาษาไทย " * 40, "x" + "😀" * 20),
    *("x" * 48, "x" * 49, "it's", "'\"", "\\", "\n\t\x00\x7f\x85", "\u00ad\u200b\u2028\ue000"),
]
HELD = [
    *([], ["a"], [1, "ok", None, 2.0, [], {}], [{}], [{"id": 5}, 1, "z"], {}, {"a": "b"}),
    {"a": "1", "b": "x", "c": -1, "d": 1.5, "e": None, "f": 2**64, "g": True, "h": "-1", "i": []},
    *({"": 1}, {"a.b": "x"}, {"a`b ก": "x"}, {"a": {"b": [1, 2.0, "x"]}}, {"ก" * 30: "y"}),
    *("\ud800", "a\udc00b", ["x", "\udfff"], {"k": [{"m": "\ud800"}]}, {"k\ud800": 1}),
]
VALUES = [None, True, False, *NUMBERS, *INTEGER_TEXTS, *BOOLEAN_TEXTS, *JSON_TEXTS, *TEXTS, *HELD]


@pytest.fixture(scope="module")
def tools(tmp_path_factory):
    server = reference_server(Memory(store=tmp_path_factory.mktemp("args") / "store"))
    return {tool.name: tool for tool in server._tool_manager.list_tools()}


def parameters(tool):
    fields = tool.fn_metadata.arg_model.model_fields
    return [field.alias or name for name, field in fields.items()]


def bind(name, arguments):
    return _untagged({"t": "dict", "v": _mcp_args.bind(name, arguments)})


def answered(call):
    try:
        return repr(call())
    except ValueError as refusal:
        return f"refused: {refusal}"


def old(tool, arguments):
    def call():
        if (lone := lone_surrogate_argument(arguments)) is not None:
            raise ValueError(lone)
        bound = tool.fn_metadata.validate_arguments(arguments)
        if tool.name == "bantamkit_status" and "detail" not in arguments:
            bound["detail"] = None  # its default is False, which is what a handler reads None as
        return bound

    return answered(call)


def assert_same(tool, arguments):
    new = answered(lambda: bind(tool.name, arguments))
    assert new == old(tool, arguments), (tool.name, ascii(arguments)[:200])
    return new


def valid_value(tool, name):
    kinds = {field["name"]: field["kind"] for field in pyargs.ARG_MODELS[tool.name]["fields"]}
    kind = kinds[name]
    return {"str": "s", "int": 1, "bool": True}.get(kind, [] if kind.startswith("list") else {})


def test_every_argument_of_every_tool_is_answered_as_pydantic_answers_it(tools):
    checked = [tool for name, tool in tools.items() if name not in RENAMED_TOOLS]
    assert len(checked) == 17
    kinds = set()
    for tool in checked:
        names = parameters(tool)
        valid = {name: valid_value(tool, name) for name in names}
        assert not assert_same(tool, valid).startswith("refused")
        for value in VALUES:
            for name in names:
                answer = assert_same(tool, {**valid, name: value})
                kinds.update(part.split(",")[0] for part in answer.split("[type=")[1:])
            assert_same(tool, dict.fromkeys(reversed(names), value))
            assert_same(tool, {"unknown": value})
        for name in names:
            assert_same(tool, {name: valid[name]})
        for arguments in ({}, {**valid, "x": 1, "y": 2}, {"field_schema": {}}, {"from_": "x"}):
            assert_same(tool, arguments)
    assert kinds == {
        *("string_type", "list_type", "dict_type", "bool_type", "bool_parsing", "int_type"),
        *("int_parsing", "int_parsing_size", "int_from_float", "finite_number"),
        *("greater_than_equal", "less_than_equal"),
    }


def test_an_integer_in_a_text_is_read_as_pydantic_reads_it(tools):
    for length in range(5):
        for letters in itertools.product("01_+-. ", repeat=length):
            assert_same(tools["memory_compact"], {"reserve": "".join(letters)})


def test_an_old_name_takes_any_arguments_and_an_unknown_one_is_refused(tools):
    for name in RENAMED_TOOLS:
        for arguments in ({}, {"anything": [1]}, {"state": "\udc00"}):
            assert bind(name, arguments) == {}
        assert tools[name].fn_metadata.validate_arguments({"anything": 1}) == {}
    with pytest.raises(KeyError):
        bind("no_such_tool", {})


def test_the_arguments_are_not_changed(tools):
    arguments = {"nodes": '[{"id": 1.0}]'}
    assert bind("work_plan", arguments) == {"nodes": [{"id": 1.0}]}
    assert arguments == {"nodes": '[{"id": 1.0}]'}
