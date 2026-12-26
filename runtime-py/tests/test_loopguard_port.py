"""#316 J105-PT54: what the compiled `LoopGuard` must keep of its Python surface."""

import inspect

from bantamkit.agent import Agent, ToolDef
from bantamkit.client import Tool
from bantamkit.contract import loop_note
from bantamkit.loopguard import LoopGuard


def tooldef(name="constructor"):
    return ToolDef(Tool(name=name, description="d", parameters={}), handler=lambda **kw: kw)


def test_the_guard_keeps_its_signature_and_streaks():
    wanted = "(inject_at: 'int | None' = None, warn_at: 'int | None' = None)"
    assert str(inspect.signature(LoopGuard)) == wanted
    guard = LoopGuard(1, 9)
    agent = Agent(client=None, tools=[tooldef()]).use(guard)
    assert guard.streaks == {}
    assert agent.tools[0].handler(q=1) == f"{loop_note(1)}\n{{'q': 1}}"
    (digest, count), = guard.streaks.values()
    assert len(digest) == 64 and count == 1


def test_a_subclass_step_is_the_one_the_wrapper_calls_and_setup_twice_is_one_layer():
    class Loud(LoopGuard):
        def _observe(self, tool, observation):
            return "seen " + super()._observe(tool, observation)

    original = tooldef()
    agent = Agent(client=None, tools=[original])
    tools = agent.tools
    agent.use(Loud(), Loud())
    assert agent.tools is tools
    assert agent.tools[0].handler() == "seen {}"
    assert agent.tools[0].handler._loopguard_inner is original
