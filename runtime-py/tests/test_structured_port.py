"""#316 J105-PT54: what the compiled `structured` and `JsonAnswerGate` must keep in Python."""

import inspect
import pickle

from conftest import FakeClient, assistant

from bantamkit.agent import Agent
from bantamkit.structured import JsonAnswerGate, StructuredOutputError, structured


def test_the_error_keeps_its_signature_its_copy_of_the_transcript_and_pickles():
    assert str(inspect.signature(StructuredOutputError)) == (
        "(message: 'str', messages: 'list[Message] | None' = None)"
    )
    held = ["m"]
    error = StructuredOutputError("gave up", held)
    assert error.messages == held and error.messages is not held
    again = pickle.loads(pickle.dumps(error))
    assert type(again) is StructuredOutputError and again.messages == held
    assert str(again) == "gave up"


def test_a_client_is_asked_without_tools_and_a_decoded_value_is_the_parsers_own():
    client = FakeClient([assistant(content='{"a": 1.0, "b": 100000000000000000000}')])
    data = structured(client, "p", {})
    assert data == {"a": 1.0, "b": 100000000000000000000} and type(data["a"]) is float
    assert not client.calls[0].get("tools")


def test_the_gate_itself_is_the_post_hook_and_a_subclass_call_is_used():
    class Loud(JsonAnswerGate):
        def __call__(self, task, output):
            said = super().__call__(task, output)
            return None if said is None else "again: " + said

    gate = Loud()
    agent = Agent(client=None).use(gate)
    assert agent._post_hooks == [gate]
    assert agent._post_hooks[0]("t", "no json").startswith("again: ")
    assert agent._post_hooks[0]("t", "no json") is None and gate.retries_used == 1
