"""What `bantamkit.agent` keeps in Python over the compiled loop (#316, J105-PT53).

The loop itself is `runtime-ts/src/agent.ts`; its transcripts are pinned by test_agent.py here and
by runtime-ts/test/agent.test.mjs on Node. These are the places where a Python caller's own object
meets compiled code: a client, a handler, a hook, a scope, a subclass.
"""

from contextlib import contextmanager
from types import SimpleNamespace

import pytest
from conftest import FakeClient, assistant, call

from bantamkit._generated.agent import ASYNC_CLIENT_REFUSAL
from bantamkit.agent import (
    Agent,
    MaxTurnsExceeded,
    ToolDef,
    json_type_of,
    mistyped_arguments,
)
from bantamkit.client import BantamError, Tool

PARAMETERS = {
    "type": "object",
    "properties": {"k": {"type": "integer"}, "names": {"type": "array"}},
}


def tool(handler):
    return ToolDef(Tool("t", "d", PARAMETERS), handler)


def observed(handler, arguments, scope=None):
    client = FakeClient([assistant(tool_calls=[call("t", arguments)]), assistant("done")])
    agent = Agent(client, [tool(handler)])
    if scope is not None:
        agent.add_batch_scope(scope)
    return agent.run("q").messages[-2].content


@pytest.mark.filterwarnings("error")
def test_a_client_whose_chat_is_a_coroutine_function_is_refused_in_one_sentence():
    class Async:
        async def chat(self, messages, tools=None):
            return assistant("x")

    with pytest.raises(BantamError) as refused:
        Agent(Async()).run("q")
    assert str(refused.value) == ASYNC_CLIENT_REFUSAL


def test_a_handler_gets_python_values():
    """An int past 2**53 is exact, a tuple is an array, and a default stays the handler's own."""
    def handler(k=3, names=None):
        return repr((k, names))

    assert observed(handler, {"k": str(2**70)}) == repr((2**70, None))
    assert observed(handler, {"names": ("a",)}) == "(3, ('a',))"


@pytest.mark.parametrize(
    ("arguments", "said"),
    [
        ([1], "cannot convert dictionary update sequence element #0 to a sequence"),
        (None, "'NoneType' object is not iterable"),
        ([], "'list' object has no attribute 'items'"),
    ],
)
def test_arguments_that_are_no_object_are_an_observation(arguments, said):
    assert observed(lambda **kw: "ok", arguments) == (
        f"error: t failed: {said}. fix the arguments and retry."
    )


@pytest.mark.parametrize("stop", [KeyboardInterrupt, SystemExit])
def test_what_is_no_exception_ends_the_run(stop):
    def handler(**kw):
        raise stop

    with pytest.raises(stop):
        observed(handler, {})


def test_a_scope_sees_the_exception_and_may_swallow_it():
    seen = []

    @contextmanager
    def scope():
        try:
            yield
        except KeyboardInterrupt:
            seen.append("swallowed")

    def handler(**kw):
        raise KeyboardInterrupt

    client = FakeClient([assistant(tool_calls=[call("t", {})]), assistant("done")])
    agent = Agent(client, [tool(handler)])
    agent.add_batch_scope(scope)
    assert [m.role for m in agent.run("q").messages] == ["user", "assistant", "assistant"]
    assert seen == ["swallowed"]


def test_a_hook_keeps_the_default_of_its_own_third_parameter():
    agent = Agent(FakeClient([assistant("a"), assistant("b")]))
    agent.add_post_hook(lambda task, output, extra="more": None if output == "b" else extra)
    assert agent.run("q").messages[-2].content == "more"


def test_the_steps_a_subclass_overrides_are_the_ones_the_loop_calls():
    class Mine(Agent):
        def _chat(self, messages):
            steps.append("chat")
            return super()._chat(messages)

        def _dispatch(self, tc):
            steps.append("dispatch")
            return "mine: " + super()._dispatch(tc)

        def _first_feedback(self, task, output, messages):
            steps.append("feedback")
            return super()._first_feedback(task, output, messages)

    steps = []
    client = FakeClient([assistant(tool_calls=[call("t", {"k": 1})]), assistant("done")])
    result = Mine(client, [tool(lambda k: k)]).run("q")
    assert steps == ["chat", "dispatch", "chat", "feedback"]
    assert result.messages[-2].content == "mine: 1"


def test_messages_tools_and_calls_may_be_the_callers_own_classes():
    asked = SimpleNamespace(id="c", name="t", arguments={"k": "4"})
    message = SimpleNamespace(content="", tool_calls=[asked])
    first = SimpleNamespace(message=message, usage=assistant().usage)
    held = SimpleNamespace(
        tool=SimpleNamespace(name="t", parameters=PARAMETERS), handler=lambda k: k + 1
    )
    result = Agent(FakeClient([first, assistant("done")]), [held]).run("q")
    assert result.messages[1] is message
    assert result.messages[2].content == "5"


def test_max_turns_exceeded_takes_any_iterable_as_its_transcript():
    assert MaxTurnsExceeded("m").messages == []
    assert MaxTurnsExceeded("m", None).messages == []
    assert MaxTurnsExceeded("m", messages=(1, 2)).messages == [1, 2]
    assert MaxTurnsExceeded("m", (1,)).args == ("m",)


def test_the_argument_helpers_answer_python_shapes():
    assert mistyped_arguments({"k": "x", "names": 1}, PARAMETERS) == [
        ("k", "integer", "string"),
        ("names", "array", "integer"),
    ]
    assert [json_type_of(v) for v in (None, True, 1, 1.0, (1,), {1})] == [
        "null", "boolean", "integer", "number", "array", "unknown",
    ]
