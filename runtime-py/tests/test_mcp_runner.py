"""The compiled tool runner against the hand-written handlers it replaced
(`reference_mcp_server.py`)."""

import json

import pytest

pytest.importorskip("mcp")

from reference_mcp_server import reference_server  # noqa: E402

from bantamkit import _mcp_runner, mcpserver  # noqa: E402
from bantamkit._generated import toolrun  # noqa: E402
from bantamkit._generated._crabpot_adapters import _tagged  # noqa: E402
from bantamkit.eventlog import EventLog  # noqa: E402
from bantamkit.memory import Memory  # noqa: E402

TYPED = {"type": "object", "properties": {"n": {"type": "integer"}}, "required": ["n"]}

CALLS = [
    ("validate_json", {"output": '{"n": 1}', "schema": TYPED}),
    ("validate_json", {"output": 'so: ```json\n{"n": 1}\n``` done', "schema": TYPED}),
    ("validate_json", {"output": '{"n": "x"}', "schema": TYPED}),
    ("validate_json", {"output": "{}", "schema": TYPED}),
    ("validate_json", {"output": '{"n": 1.5}', "schema": TYPED}),
    ("validate_json", {"output": '{"n": ', "schema": TYPED}),
    ("validate_json", {"output": "no json", "schema": TYPED}),
    ("validate_json", {"output": "", "schema": {}}),
    ("validate_json", {"output": "null", "schema": {}}),
    ("validate_json", {"output": "1.0", "schema": {"const": 1}}),
    ("validate_json", {"output": "12345678901234567890", "schema": {"maximum": 5}}),
    ("validate_json", {"output": '"ไทย 😀"', "schema": {"maxLength": 2}}),
    ("validate_json", {"output": '"{error} {0}"', "schema": {"type": "null"}}),
    ("validate_json", {"output": "[" * 600 + "]" * 600, "schema": {}}),
    ("validate_json", {"output": "{}", "schema": {"$ref": "https://example.invalid/s"}}),
    ("validate_json", {"output": "{}", "schema": {"type": "nope"}}),  # raises
    ("work_plan", {"nodes": []}),
    ("work_plan", {"nodes": [{"id": "b", "depends_on": ["a"]}, {"id": "a"}]}),
    ("work_plan", {"nodes": [{"id": "a", "depends_on": None}, {"id": "b", "priority": 3}]}),
    ("work_plan", {"nodes": [{"id": "a", "priority": 1.0}, {"id": "b", "priority": 1.5}]}),
    ("work_plan", {"nodes": [{"id": "a", "touches": ["f"]}, {"id": "b", "touches": ["f"]}]}),
    ("work_plan", {"nodes": [{"id": "a", "touches": []}]}),
    ("work_plan", {"nodes": [{"id": "a", "touches": [12345678901234567890]}]}),
    ("work_plan", {"nodes": [{"id": "a", "touches": {"k": 1.0, "ก": None}}]}),
    ("work_plan", {"nodes": [{"id": "a", "depends_on": ["a"]}]}),
    ("work_plan", {"nodes": [{"id": "a"}, {"id": "a"}]}),
    ("work_plan", {"nodes": [{"id": "a", "depends_on": ["x"]}]}),
    ("work_plan", {"nodes": [{"id": 5}]}),
    ("work_plan", {"nodes": [{"id": None}]}),
    ("work_plan", {"nodes": [{"id": "a", "depends_on": 5}, {}]}),
    ("work_plan", {"nodes": [{"id": "__proto__"}, {"id": "constructor", "__proto__": 1}]}),
    ("work_plan", {"nodes": [{"id": "a"}, {"depends_on": []}]}),  # raises
    ("work_plan", {"nodes": [{"__proto__": {"id": "a"}}]}),  # raises
]


def answer(name, arguments, host):
    """The runner takes the arguments as `_mcp_args.bind` tags them."""
    return _mcp_runner.answer(name, _tagged(arguments)["v"], host)


class Bed:
    def __init__(self, tmp_path, clock=lambda: 0):
        self.memory = Memory(tmp_path / "store", index_budget=1000)
        self.memory.store.root.mkdir(parents=True)
        self.files = {side: tmp_path / f"{side}.jsonl" for side in ("old", "new")}
        logs = {side: EventLog(path, clock=clock) for side, path in self.files.items()}
        self.log = logs["new"]
        self.server = reference_server(self.memory, logs["old"])
        self.host = self.make_host(self.log)

    def make_host(self, log):
        def notice():
            return mcpserver.degraded_notice(mcpserver.degraded_conditions(self.memory, log))

        return _mcp_runner.tool_host(
            self.memory,
            log,
            notice=notice,
            identity=mcpserver.build_identity,
            status=lambda detail: "status",
        )

    def degrade(self):
        (self.memory.store.root / "index.md").write_text("x" * 950, encoding="utf-8")

    def old(self, name, arguments):
        return self.server._tool_manager.get_tool(name).fn(**arguments)

    def new(self, name, arguments):
        return answer(name, arguments, self.host)

    def records(self, side):
        path = self.files[side]
        return path.read_text(encoding="utf-8").splitlines() if path.exists() else []


def outcome(call, *args):
    """The reply as JSON text (key order and `1` against `1.0` count), or what was raised."""
    try:
        return json.dumps(call(*args), ensure_ascii=False)
    except Exception as exc:  # noqa: BLE001
        return f"raised: {exc}"


@pytest.mark.parametrize("degraded", [False, True])
def test_the_answers_and_the_records_are_those_of_the_present_handlers(tmp_path, degraded):
    bed = Bed(tmp_path)
    if degraded:
        bed.degrade()
    noted = raised = 0
    for name, arguments in CALLS:
        given = json.dumps(arguments)
        old, new = outcome(bed.old, name, arguments), outcome(bed.new, name, arguments)
        assert new == old, (name, arguments)
        assert json.dumps(arguments) == given, "the arguments were changed"
        noted += "bantamkit_degraded" in new
        raised += new.startswith("raised: ")
    assert raised == 3
    assert noted == (len(CALLS) - raised if degraded else 0)
    assert len(bed.records("new")) == len(CALLS)
    assert bed.records("new") == bed.records("old")


def test_a_missing_id_is_recorded_as_a_key_error(tmp_path):
    bed = Bed(tmp_path)
    with pytest.raises(Exception, match="^'id'$"):
        bed.new("work_plan", {"nodes": [{}]})
    (record,) = bed.records("new")
    assert json.loads(record)["detail"] == {"type": "KeyError"}


def test_the_held_nodes_are_in_the_answer(tmp_path):
    nodes = [{"id": "a", "touches": ["f"]}, {"id": "b", "touches": ["f"]}]
    assert Bed(tmp_path).new("work_plan", {"nodes": nodes}) == {
        "result": "plan",
        "batches": [["a"], ["b"]],
        "sequence": ["a", "b"],
        "width": 1,
        "held": [{"id": "b", "batch": 0, "by": "a", "path": "f"}],
    }


def test_the_notice_is_read_after_the_record_and_on_every_call(tmp_path):
    bed = Bed(tmp_path)
    seen = []

    def notice():
        seen.append(len(bed.records("new")))
        return "" if len(seen) == 1 else "NOTICE"

    host = {**bed.host, "notice": notice}
    nodes = {"nodes": []}
    assert "bantamkit_degraded" not in answer("work_plan", nodes, host)
    second = answer("work_plan", nodes, host)
    assert list(second)[-1] == "bantamkit_degraded"
    assert second["bantamkit_degraded"] == "NOTICE"
    assert seen == [1, 2]
    first_record, second_record = bed.records("new")
    assert first_record == second_record


@pytest.mark.parametrize("escaping", [KeyboardInterrupt, RecursionError, ZeroDivisionError])
def test_what_escapes_a_handler_is_recorded_whatever_it_is(tmp_path, monkeypatch, escaping):
    """A compiled `catch` lets a Python-only exception pass, so the edge records it."""
    bed = Bed(tmp_path)

    def handler(args, host):
        raise escaping

    monkeypatch.setattr(toolrun, "_TOOLS", _tagged({"work_plan": None})["v"])
    toolrun._TOOLS.set("work_plan", handler)
    with pytest.raises(escaping):
        bed.new("work_plan", {})
    (record,) = bed.records("new")
    assert json.loads(record)["outcome"] == "raised"
    assert json.loads(record)["detail"] == {"type": escaping.__name__}


def test_a_contract_that_is_not_utf8_raises_as_the_present_handler(tmp_path, monkeypatch):
    bed = Bed(tmp_path)
    (tmp_path / "pack" / "contracts").mkdir(parents=True)
    (tmp_path / "pack" / "contracts" / "default.yaml").write_bytes(b"\xff")
    monkeypatch.setenv("BANTAMKIT_ASSETS", str(tmp_path / "pack"))
    for call in (bed.old, bed.new):
        with pytest.raises(UnicodeDecodeError):
            call("validate_json", {"output": "x", "schema": {}})
    assert bed.records("new") == bed.records("old")


def test_a_log_that_is_off_records_nothing(tmp_path):
    bed = Bed(tmp_path)
    host = bed.make_host(EventLog(None))
    assert host["logging"] is False
    assert answer("work_plan", {"nodes": []}, host)["result"] == "plan"


def test_an_unknown_name_is_refused_and_not_recorded(tmp_path):
    bed = Bed(tmp_path)
    with pytest.raises(Exception, match="^Unknown tool: nope$"):
        bed.new("nope", {})
    assert bed.records("new") == []


def test_the_three_places_of_the_notice(tmp_path, monkeypatch):
    """A text gets a paragraph, a JSON document and a dict a last key; no outcome means neither a
    record nor a notice."""
    bed = Bed(tmp_path)
    text = {"t": "str", "v": '{\n  "a": 1\n}'}
    decisions = {
        "text": {"reply": text, "outcome": "ok"},
        "document": {"reply": text, "document": True, "outcome": "ok", "detail": {"n": 2}},
        "silent": {"reply": text, "outcome": None},
    }
    tools = _tagged({})["v"]
    for name, decision in decisions.items():
        tools.set(name, lambda args, host, decision=decision: decision)
    monkeypatch.setattr(toolrun, "_TOOLS", tools)
    host = {**bed.host, "notice": lambda: 'say "ไทย"'}
    answers = {name: answer(name, {}, host) for name in decisions}
    assert answers["text"] == text["v"] + '\n\nsay "ไทย"'
    assert json.loads(answers["document"]) == {"a": 1, "bantamkit_degraded": 'say "ไทย"'}
    assert answers["document"].startswith('{\n  "a": 1,\n  "bantamkit_degraded": ')
    assert answers["silent"] == text["v"]
    records = [json.loads(line) for line in bed.records("new")]
    assert [(r["tool"], r["detail"]) for r in records] == [("text", {}), ("document", {"n": 2})]


def test_the_arguments_a_family_reads():
    given = {"s": "", "i": 7, "b": False, "l": ["a", ""], "n": None, "f": 1.0}
    args = toolrun.ToolArgs(_tagged(given)["v"])
    assert (args.text("s"), args.optionalText("s"), args.text("n")) == ("", "", "")
    assert (args.optionalText("n"), args.optionalText("gone")) == (None, None)
    assert (args.integer("i"), args.integer("b"), args.integer("f")) == (7, None, None)
    assert (args.flag("b"), args.flag("gone")) == (False, None)
    assert (args.texts("l"), args.texts("n")) == (["a", ""], None)
    assert args.raw("f") == {"t": "float", "v": 1.0}
