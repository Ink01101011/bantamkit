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

import pytest

from bantamkit import contract
from bantamkit.contract import schema_error

OUTSIDE = (
    'the reference "{}" cannot be resolved: only references into this schema '
    '("#", "#/..." and "#name") are supported'
)
TOO_MANY = (
    "checking this output against the schema takes more than 250000 steps, so it was not checked; "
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
    file.write_text('{"type": "integer"}')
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
    for schema in (doubling(40), doubling(40, "anyOf"), doubling(40, "oneOf")):
        assert schema_error("1", schema) == TOO_MANY
    again: dict = {"type": "object"}
    for _ in range(25):
        again = {"allOf": [again], "unevaluatedProperties": False}
    assert schema_error('{"a": 1}', again) == TOO_MANY
    names = {"items": {"required": [f"r{i}" for i in range(20000)]}}
    assert schema_error(json.dumps([{}] * 100), names) == TOO_MANY


def test_reading_one_target_under_many_names_counts():
    wide = {"properties": {f"p{i}": {"type": "integer"} for i in range(4000)}}
    refs = []
    for i in range(64):
        name = "".join(f"%{ord(c):02X}" if i >> n & 1 else c for n, c in enumerate("target"))
        refs.append({"$ref": f"#/custom/{name}"})
    assert schema_error("{}", {"custom": {"target": wide}, "allOf": refs[:8]}) is None
    assert schema_error("{}", {"custom": {"target": wide}, "allOf": refs}) == TOO_MANY


def test_large_honest_output_is_checked():
    row = {"type": "object", "properties": {"a": {"type": "integer"}, "b": {"type": "string"}}}
    schema = {"$defs": {"row": row}, "items": {"$ref": "#/$defs/row"}}
    assert schema_error(json.dumps([{"a": 1, "b": "x"}] * 10000), schema) is None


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
