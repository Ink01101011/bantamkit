"""Edges of the agent library that a changed line could cross without any other test noticing."""

import json

import pytest
from conftest import FakeClient, assistant, call

from bantamkit.agent import Agent, MaxTurnsExceeded, ToolDef
from bantamkit.client import Tool
from bantamkit.critique import CritiqueExhausted, CritiqueGate, Rubric
from bantamkit.evalrun import SchemaGate
from bantamkit.filegraph import FileAccessGraph
from bantamkit.memory import Memory
from bantamkit.structured import StructuredOutputError, structured


def _tool(name, handler, **types):
    parameters = {
        "type": "object",
        "required": list(types),
        "properties": {key: {"type": value} for key, value in types.items()},
    }
    return ToolDef(Tool(name=name, description="d", parameters=parameters), handler)


def test_an_empty_string_from_a_post_hook_is_feedback_and_not_a_pass():
    answers = iter(["", None])
    client = FakeClient([assistant(content="one"), assistant(content="two")])
    agent = Agent(client)
    agent.add_post_hook(lambda task, output: next(answers))
    assert agent.run("t").output == "two"
    assert client.calls[1]["messages"][-1].content == ""
    assert client.calls[1]["messages"][-1].role == "user"


def test_a_boolean_is_not_taken_for_a_number():
    called = []
    client = FakeClient(
        [assistant(tool_calls=[call("scale", {"ratio": True})]), assistant(content="done")]
    )
    scale = _tool("scale", lambda ratio: called.append(ratio), ratio="number")
    Agent(client, tools=[scale]).run("t")
    assert called == []
    said = client.calls[1]["messages"][-1].content
    assert said == (
        "error: scale was called with the wrong type of argument. ratio must be type number, "
        "not type boolean. fix the arguments and retry."
    )


def test_a_tool_is_found_by_its_whole_name():
    called = []
    client = FakeClient([assistant(tool_calls=[call("read", {})]), assistant(content="done")])
    Agent(client, tools=[_tool("read_file", lambda: called.append(1))]).run("t")
    assert called == []
    said = client.calls[1]["messages"][-1].content
    assert said == "error: unknown tool 'read'. available tools: ['read_file']"


def test_the_turn_limit_names_the_limit():
    client = FakeClient([assistant(tool_calls=[call("nope", {})]) for _ in range(3)])
    with pytest.raises(MaxTurnsExceeded) as raised:
        Agent(client, max_turns=3).run("t")
    assert str(raised.value) == "no final answer within 3 turns"


def test_every_batch_scope_is_entered_and_left_in_reverse():
    events = []

    def scope(label):
        class Scope:
            def __enter__(self):
                events.append(f"enter {label}")

            def __exit__(self, *_):
                events.append(f"leave {label}")

        return Scope

    client = FakeClient([assistant(tool_calls=[call("nope", {})]), assistant(content="done")])
    agent = Agent(client)
    agent.add_batch_scope(scope("a"))
    agent.add_batch_scope(scope("b"))
    agent.run("t")
    assert events == ["enter a", "enter b", "leave b", "leave a"]


def test_a_turn_limit_that_is_no_int_is_refused_before_the_model_is_called():
    client = FakeClient([assistant(content="never")])
    with pytest.raises(TypeError):
        Agent(client, max_turns=2.5).run("t")
    assert client.calls == []


def test_a_retry_limit_that_is_no_int_is_refused_before_the_model_is_called():
    client = FakeClient([assistant(content='{"a": 1}')])
    with pytest.raises(TypeError):
        structured(client, "t", {"type": "object"}, max_retries=2.5)
    assert client.calls == []


class _Constrained(FakeClient):
    _response_format_unsupported = False

    def chat(self, messages, tools=None, response_format=None):
        answer = super().chat(messages, tools)
        self.calls[-1]["response_format"] = response_format
        return answer


def test_a_retry_of_structured_output_is_still_constrained():
    client = _Constrained([assistant(content="no"), assistant(content='{"a": 1}')])
    assert structured(client, "t", {"type": "object"}) == {"a": 1}
    formats = [c["response_format"] for c in client.calls]
    assert formats[0] is not None
    assert formats[1] == formats[0]


def test_the_retry_names_where_the_schema_was_broken():
    schema = {
        "type": "object",
        "properties": {"ports": {"type": "array", "items": {"type": "integer"}}},
    }
    client = FakeClient(
        [assistant(content='{"ports": [1, "x"]}'), assistant(content='{"ports": [1]}')]
    )
    structured(client, "t", schema)
    assert "ports/1" in client.calls[1]["messages"][-1].content


def _rubric():
    return Rubric(
        name="r",
        prompt="Task:{task} Answer:{output}",
        schema={"type": "object", "required": ["score", "feedback"]},
        threshold=7,
    )


def _critic(*scores):
    verdicts = [json.dumps({"score": s, "feedback": "f"}) for s in scores]
    return FakeClient([assistant(content=verdict) for verdict in verdicts])


def test_a_passing_verdict_ends_the_streak():
    gate = CritiqueGate(_rubric(), client=_critic(2, 9, 2), max_rounds=2)
    assert gate.critique("t", "a") is not None
    assert gate.critique("t", "b") is None
    assert gate.critique("t", "c") is not None


def test_a_streak_starts_again_after_it_was_exhausted():
    gate = CritiqueGate(_rubric(), client=_critic(2, 2, 2), max_rounds=2)
    assert gate.critique("t", "a") is not None
    with pytest.raises(CritiqueExhausted):
        gate.critique("t", "b")
    assert gate.critique("t", "c") is not None


def test_a_schema_gate_counts_from_zero_after_it_gave_up():
    gate = SchemaGate({"type": "object", "required": ["a"]}, max_attempts=2)
    assert gate.judge("t", "{}") is not None
    with pytest.raises(StructuredOutputError):
        gate.judge("t", "{}")
    assert gate.judge("t", "{}") is not None


def test_a_file_that_changed_once_is_compared_with_what_was_read_last():
    contents = {"a": "one"}
    graph = FileAccessGraph(readers={"read_file": "path"})
    reader = _tool("read_file", lambda path: contents[path], path="string")
    agent = Agent(client=None, tools=[reader])
    agent.use(graph)
    read = agent.tools[0].handler
    read(path="a")
    contents["a"] = "two"
    assert "CHANGED since your last read" in read(path="a")
    assert read(path="a").startswith("[file-graph] a unchanged since your last read")


def test_a_recall_after_a_batch_sees_what_was_saved_after_it(tmp_path):
    memory = Memory(store=tmp_path / "mem")
    with memory.batch():
        memory.recall("deploy prod")
    memory.save("project", "deploy-command", "how we deploy to prod", "make ship-prod")
    assert "make ship-prod" in memory.recall("deploy prod")
