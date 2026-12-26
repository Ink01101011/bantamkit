"""#316 J105-PT56: what the compiled critique gates must keep in Python."""

import dataclasses
import inspect
import pickle
from types import SimpleNamespace

import pytest
from conftest import FakeClient, assistant

from bantamkit import critique
from bantamkit.agent import Agent
from bantamkit.critique import CritiqueExhausted, CritiqueGate, GroundedCritiqueGate, Rubric

LOW = '{"score": 1, "feedback": "thin"}'


def rubric(prompt="{task}|{output}"):
    return Rubric(name="r", threshold=7, prompt=prompt, schema={"type": "object"})


def test_the_rubric_is_the_dataclass_it_was():
    one = rubric()
    assert repr(one) == (
        "Rubric(name='r', threshold=7, prompt='{task}|{output}', schema={'type': 'object'})"
    )
    assert one == rubric() and dataclasses.replace(one, threshold=3) != one
    again = pickle.loads(pickle.dumps(one))
    assert type(again) is Rubric and again == one


def test_the_error_keeps_its_signature_its_copy_of_the_transcript_and_pickles():
    assert str(inspect.signature(CritiqueExhausted)) == (
        "(message: 'str', messages: 'list[Message] | None' = None)"
    )
    held = ["m"]
    error = CritiqueExhausted("gave up", held)
    assert error.messages == held and error.messages is not held
    again = pickle.loads(pickle.dumps(error))
    assert type(again) is CritiqueExhausted and again.messages == held
    assert str(again) == "gave up"


def test_the_gate_itself_is_the_hook_and_the_grounded_one_is_a_critique_gate():
    gate = GroundedCritiqueGate(client=FakeClient([]))
    agent = Agent(client=None).use(gate)
    assert agent._post_hooks == [gate] and gate.wants_transcript is True
    assert isinstance(gate, CritiqueGate) and not hasattr(CritiqueGate, "wants_transcript")


def test_a_subclass_judge_gets_keywords_and_its_verdict_is_the_one_used():
    class Mine(GroundedCritiqueGate):
        def _judge(self, **fields):
            self.fields = sorted(fields)
            return super()._judge(**fields)

        def _verdict(self, prompt):
            return {"score": 1, "feedback": prompt}

    gate = Mine(rubric("{task}|{output}|{evidence}"))
    assert "t|o|(no tool calls were made)" in gate("t", "o", [])
    assert gate.fields == ["evidence", "output", "task"]


def test_the_prompt_is_filled_by_str_format():
    client = FakeClient([assistant(content=LOW)])
    CritiqueGate(rubric("{task}{task!r:>5}{output}{{}}"), client=client)("t", "{x}")
    assert client.calls[0]["messages"][-1].content == "t  't'{x}{}"
    with pytest.raises(KeyError, match="nope"):
        CritiqueGate(rubric("{task}{output}{nope}"), client=client)("t", "o")


def test_a_seed_is_looked_for_by_identity_through_wrappers():
    pinned = critique._sampling_is_pinned
    # A `SimpleNamespace` has no hash and compares by value: two equal wrappers are two objects.
    assert pinned(SimpleNamespace(inner=SimpleNamespace(inner=SimpleNamespace(seed=0))))

    class Same:
        __hash__ = None

        def __init__(self, inner=None):
            self.inner = inner

        def __eq__(self, other):
            return True

    assert pinned(Same(Same(SimpleNamespace(seed=1))))
    ring = Same()
    ring.inner = Same(ring)
    assert not pinned(ring) and not pinned(None) and not pinned(SimpleNamespace(seed=None))


def test_files_that_are_not_utf8_raise_the_error_of_python(tmp_path, monkeypatch):
    (tmp_path / "rubrics").mkdir()
    (tmp_path / "rubrics" / "bad.yaml").write_bytes(b"name: \xff")
    monkeypatch.setenv("BANTAMKIT_ASSETS", str(tmp_path))
    with pytest.raises(UnicodeDecodeError):
        critique.load_rubric("bad")
