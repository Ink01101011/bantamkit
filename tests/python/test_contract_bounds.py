"""What a caller's schema may make the validator do: open no address, take no more than a counted
number of steps, and spend no other caller's time. `runtime-ts/test/contractbounds.test.mjs` pins
the same sentences on Node."""

from __future__ import annotations

import http.server
import json
import subprocess
import sys
import threading
import time
import tracemalloc

import jsonschema
import pytest

from bantamkit import contract
from bantamkit.contract import schema_error

OUTSIDE = (
    'the reference "{}" cannot be resolved: only references into this schema '
    '("#", "#/..." and "#name") are supported'
)
TOO_MANY = (
    "checking this output against the schema takes more than 1600000 steps, so it was not checked; "
    "a schema whose $ref or anyOf branches multiply does that: flatten it, or check a smaller "
    "output"
)
DRAFTS = [
    "http://json-schema.org/draft-04/schema#",
    "http://json-schema.org/draft-06/schema#",
    "http://json-schema.org/draft-07/schema#",
    "https://json-schema.org/draft/2019-09/schema",
    "https://json-schema.org/draft/2020-12/schema",
]


@pytest.fixture
def listener():
    asked: list[str] = []

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            asked.append(self.path)
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b'{"type": "integer"}')

        def log_message(self, *_):
            pass

    server = http.server.HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_port}/x.json", asked
    server.shutdown()
    server.server_close()


@pytest.mark.parametrize("draft", DRAFTS)
def test_no_reference_opens_an_address_or_a_file(draft, listener, tmp_path):
    url, asked = listener
    file = tmp_path / "x.json"
    file.write_text('{"type": "integer"}', encoding="utf-8")
    for address in (url, file.as_uri()):
        for keyword in ("$ref", "$dynamicRef"):
            hidden = {"$schema": draft, "custom": {"k": {keyword: address}}, "$ref": "#/custom/k"}
            known = keyword == "$ref" or draft == DRAFTS[-1]
            assert schema_error('"a"', hidden) == (OUTSIDE.format(address) if known else None)
            based = {"$id": address, "id": address, "allOf": [{"$ref": "#/custom"}], "custom": {}}
            schema_error('"a"', {"$schema": draft, "custom": based, "$ref": "#/custom"})
        nested = {"$schema": address, "$ref": address, "unevaluatedProperties": False}
        schema_error('{"a": 1}', {"$schema": draft, "custom": nested, "$ref": "#/custom"})
    assert asked == []


def test_the_agent_gate_opens_no_address(listener):
    from bantamkit._generated._crabpot_adapters import gt_check_answer

    url, asked = listener
    with pytest.raises(Exception, match="Unresolvable"):
        gt_check_answer("{}", {"$ref": url})
    assert asked == []


def test_an_address_that_is_data_is_no_reference():
    schema = {"const": {"$ref": "http://127.0.0.1:1/x"}, "default": {"$ref": "http://x/"}}
    assert schema_error('{"$ref": "http://127.0.0.1:1/x"}', schema) is None


def doubling(levels: int, keyword: str = "allOf") -> dict:
    defs: dict = {"d0": {"type": "integer"}}
    for i in range(1, levels + 1):
        defs[f"d{i}"] = {keyword: [{"$ref": f"#/$defs/d{i - 1}"}] * 2}
    return {"$defs": defs, "$ref": f"#/$defs/d{levels}"}


def test_a_check_that_multiplies_is_refused_by_count():
    assert schema_error("1", doubling(10)) is None
    for keyword in ("allOf", "anyOf", "oneOf"):
        assert schema_error('"a"', doubling(40, keyword)) == TOO_MANY
    assert schema_error("1", doubling(40, "anyOf")) is None  # the first branch is enough
    names = {"items": {"required": [f"r{i}" for i in range(20000)]}}
    assert schema_error(json.dumps([{}] * 100), names) == TOO_MANY


def kinds(count: int) -> dict:
    """A list of nodes, each of one of `count` kinds, which hold nodes in their turn."""
    defs: dict = {"node": {"anyOf": [{"$ref": f"#/$defs/k{i}"} for i in range(count)]}}
    for i in range(count):
        children = {"type": "array", "items": {"$ref": "#/$defs/node"}}
        defs[f"k{i}"] = {
            "type": "object",
            "properties": {"type": {"const": f"K{i}"}, "children": children},
            "required": ["type"],
            "additionalProperties": False,
        }
    return {"$defs": defs, "items": {"$ref": "#/$defs/node"}}


def test_both_runtimes_refuse_at_the_same_item():
    """The two numbers stand in `contractbounds.test.mjs` too: each engine spends the same."""
    nodes = [{"type": f"K{i % 30}"} for i in range(10786)]
    assert schema_error(json.dumps(nodes[:10785]), kinds(30)) is None
    assert schema_error(json.dumps(nodes), kinds(30)) == TOO_MANY
    walk = {
        "allOf": [{"properties": {"a": True}}],
        "properties": {"b": {"uniqueItems": True}},
        "unevaluatedProperties": False,
    }
    rows = [{"a": 1, "b": [1, 1, "x"]}] * 56267
    assert "non-unique" in schema_error(json.dumps(rows[:56266]), {"items": walk})
    assert schema_error(json.dumps(rows), {"items": walk}) == TOO_MANY


def test_an_honest_recursive_schema_is_checked():
    deep: dict = {"type": "K7"}
    for _ in range(4):
        deep = {"type": "K7", "children": [deep]}
    assert schema_error(json.dumps([deep]), kinds(8)) is None
    scalars = [{"type": name} for name in ("null", "boolean", "number", "string")]
    whole = {"$ref": "#/$defs/json"}
    any_json = {
        "anyOf": [
            *scalars,
            {"type": "array", "items": whole},
            {"type": "object", "additionalProperties": whole},
        ]
    }
    rows = [{"id": i, "name": f"n{i}", "tags": ["a", "b"], "ok": True} for i in range(3000)]
    assert schema_error(json.dumps(rows), {"$defs": {"json": any_json}, **whole}) is None
    part = {
        "type": "object",
        "properties": {"a": {"type": "string"}, "b": {"$ref": "#/definitions/d0"}},
        "required": ["a"],
    }
    parts = json.dumps({"definitions": {f"d{i}": part for i in range(3000)}})
    assert schema_error(parts, jsonschema.Draft7Validator.META_SCHEMA) is None


def test_a_circle_that_is_not_entered_is_no_circle():
    again = {"$ref": "#/$defs/e"}
    inner = {"type": "object", "properties": {"inner": again}, "required": ["inner"]}
    paren = {"anyOf": [inner, again]}
    expr = {"anyOf": [{"type": "number"}, {"type": "string"}, {"$ref": "#/$defs/paren"}]}
    schema = {"$defs": {"e": expr, "paren": paren}, "items": {"$ref": "#/$defs/e"}}
    assert schema_error(json.dumps([1, "a", {"inner": 1}] * 100), schema) is None


def test_long_texts_are_paid_for_by_the_character():
    long = "n" * 200_000
    for output, schema in (
        ({long: 1}, {"propertyNames": {"allOf": [{"maxLength": 1}] * 5000}}),
        ([{}] * 1000, {"items": {"required": [long]}}),
        ([1] * 1000, {"items": {"oneOf": [{"description": long}, {}]}}),
        ([0] * 60_000, {"items": {"allOf": [{"minimum": 10**4000}] * 2}}),
        ([[i] for i in range(5000)], {"allOf": [{"uniqueItems": True}] * 1600}),
    ):
        assert schema_error(json.dumps(output), schema) == TOO_MANY


def test_long_names_and_numbers_are_paid_for():
    numbers = "[" + ",".join(str(10**4000 + i) for i in range(50)) + "]"
    assert schema_error(numbers, {"uniqueItems": True}) is None
    assert schema_error(numbers, {"allOf": [{"uniqueItems": True}] * 10_000}) == TOO_MANY
    names = json.dumps({"n" * 300_000 + str(i): 1 for i in range(8)})
    assert schema_error(names, {"additionalProperties": {}}) is None
    assert schema_error(names, {"allOf": [{"additionalProperties": {}}] * 1000}) == TOO_MANY
    long = "x" * 100_000
    assert schema_error("1", {"allOf": [{"$schema": "http://e/" + long}] * 5000}) == TOO_MANY
    texts = {"enum": [long + c for c in "abcdefghijklmnopqrst"]}
    schema = {"$defs": {"t": texts}, "allOf": [{"$ref": "#/$defs/t"}] * 15_000}
    assert schema_error(json.dumps(long + "t"), schema) == TOO_MANY


def test_a_long_name_above_many_places_is_written_once():
    schema = {"properties": {"p" * 300_000: {"allOf": [{}] * 5000}}}
    tracemalloc.start()
    try:
        assert schema_error("1", schema) is None
        assert tracemalloc.get_traced_memory()[1] < 100_000_000  # a path for each is 1.5 GB
    finally:
        tracemalloc.stop()


def test_a_circle_of_dear_laps_is_still_a_circle():
    for size in (30_000, 400_000):
        schema = {"enum": list(range(size)), "$ref": "#"}
        assert schema_error("1", schema).startswith("the schema refers back to itself")


def test_a_chain_of_references_is_no_circle():
    chain = {f"c{i}": {"$ref": f"#/$defs/c{i + 1}"} for i in range(100)}
    chain["c100"] = {"allOf": [{"$ref": "#/$defs/e"}] * 2000}
    schema = {"$defs": {**chain, "e": {"enum": list(range(10_000))}}, "$ref": "#/$defs/c0"}
    assert schema_error("1", schema) == TOO_MANY


def test_a_circle_keeps_its_sentence():
    for schema in ({"$ref": "#"}, {"allOf": [{"$ref": "#"}, {"$ref": "#"}]}):
        assert schema_error("1", schema).startswith("the schema refers back to itself")
    assert schema_error('"a"', {"anyOf": [{"type": "string"}, {"$ref": "#"}]}) is None


@pytest.mark.parametrize(
    ("items", "unique"),
    [
        ("[1, true, \"1\", null]", True),
        ("[1, {}, 1.0]", False),
        ('[{"a": 1, "b": [2]}, {"b": [2.0], "a": 1}]', False),
        ("[[1], [true]]", True),
        ("[9007199254740993, 9007199254740992.0]", True),
        ("[NaN, NaN]", False),
        ("[0.0, -0.0]", False),
    ],
)
def test_unique_items(items, unique):
    assert (schema_error(items, {"uniqueItems": True}) is None) is unique


def test_unique_objects_and_a_long_enum_are_compared_in_one_pass():
    started = time.monotonic()
    assert schema_error(json.dumps([{"a": i} for i in range(20000)]), {"uniqueItems": True}) is None
    assert schema_error("1", {"$schema": DRAFTS[0], "enum": list(range(20000))}) is None
    assert time.monotonic() - started < 20  # pair by pair it is minutes


def test_a_slow_pattern_costs_no_other_caller_its_answer():
    evil = '"' + "a" * 40 + 'b"', {"pattern": "^(a+)+$"}
    schema_error('"ab"', {"pattern": "^ab"})
    slow = [threading.Thread(target=schema_error, args=evil) for _ in range(3)]
    for each in slow:
        each.start()
    time.sleep(0.1)
    # it waits for them longer than its own budget, and its later patterns are searched all the same
    three = {"properties": {name: {"pattern": "^ab"} for name in "xyz"}}
    assert schema_error('{"x": "abc", "y": "abd", "z": "abe"}', three) is None
    for each in slow:
        each.join()
    assert schema_error('"abc"', {"pattern": "^ab"}) is None  # by a child that has just started


@pytest.mark.skipif(sys.platform == "win32", reason="no alarm there")
def test_a_pattern_child_ends_without_its_server():
    source = contract._CHILD_SOURCE.replace("alarm(5)", "alarm(1)")
    assert source != contract._CHILD_SOURCE
    child = subprocess.Popen([sys.executable, "-I", "-S", "-c", source], stdin=subprocess.PIPE)
    child.stdin.write(json.dumps(["^(a+)+$", "a" * 60 + "b", None]).encode() + b"\n")
    child.stdin.flush()
    assert child.wait(timeout=30) != 0
