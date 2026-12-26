"""Core agentic loop: chat → tool call → observe → repeat, within budgets.

#316 J105-PT53: every decision (what a turn is, which arguments a handler gets, what the model is
told, when a run ends) is `runtime-ts/src/agent.ts`, compiled by crabpot (`_generated/agent.py`),
which also documents it. This module is its Python surface: the dataclasses, `Agent.use`, a
handler's signature, and batch scopes that are context managers.
"""

from __future__ import annotations

import inspect
from collections.abc import Callable
from contextlib import AbstractContextManager
from dataclasses import dataclass, field

from bantamkit.client import BantamError as BantamError
from bantamkit.client import Message, ModelClient, Tool, Usage, _wire_type
from bantamkit.profile import default as profile_default

from ._generated import agent as _g

__all__ = [
    "Agent",
    "AgentResult",
    "BantamError",
    "MaxTurnsExceeded",
    "ToolDef",
    "coerce_arguments",
    "declared_arguments",
    "handler_accepts",
    "json_type_of",
    "mistyped_arguments",
    "response_format_for",
    "select_declared_arguments",
]

response_format_for = _g.response_format_for
declared_arguments = _g.declared_arguments
json_type_of = _g.json_type_of

MaxTurnsExceeded = _g.MaxTurnsExceeded
MaxTurnsExceeded.__module__ = __name__
MaxTurnsExceeded.__doc__ = """The loop ended without a final answer inside the turn budget.

Carries the transcript up to the raise in `messages`."""

_compiled_init = MaxTurnsExceeded.__init__


def _error_init(self, message: str, messages: list[Message] | None = None):
    _compiled_init(self, message, messages)


_error_init.__name__ = "__init__"
_error_init.__qualname__ = "MaxTurnsExceeded.__init__"
MaxTurnsExceeded.__init__ = _error_init


def coerce_arguments(arguments: dict, parameters: dict) -> dict:
    """`arguments` with each text that spells the number or boolean its schema declares converted
    to it (agent.ts, `coerceArguments`)."""
    return _g.coerce_arguments(arguments, parameters)


def select_declared_arguments(arguments: dict, parameters: dict) -> dict:
    """`arguments` without the ones a tool's schema does not declare (agent.ts,
    `selectDeclaredArguments`)."""
    return _g.select_declared_arguments(arguments, parameters)


def mistyped_arguments(arguments: dict, parameters: dict) -> list[tuple[str, str, str]]:
    """Which DECLARED arguments hold a value of a type the schema does not declare, as
    `(argument, declared type, sent type)`; agent.ts says why they are reported."""
    return [tuple(problem) for problem in _g.mistyped_arguments(arguments, parameters)]


def handler_accepts(handler: Callable[..., str], arguments: dict) -> bool:
    """Can `handler` be CALLED with these arguments? Answered without calling it.

    The point is the failure mode this replaces: a `TypeError` raised by the call itself
    carries Python's own sentence, `qualname() missing 1 required positional argument`, and
    that sentence used to be handed to the model verbatim. Binding the signature first turns
    every argument-shaped failure into a contract string that names what the tool takes,
    and leaves the loop's `except` for exceptions raised INSIDE a handler.

    A handler that cannot be introspected (a builtin, a C callable) is reported as accepting:
    there the call is the only check that exists, and refusing it would be a guess.
    """
    try:
        signature = inspect.signature(handler)
    except (TypeError, ValueError):
        return True
    try:
        signature.bind(**arguments)
    except TypeError:
        return False
    return True


class _ToolDef:
    """A tool and the function that answers a call of it, called with the arguments as keywords."""

    tool: Tool
    handler: Callable[..., str]


class _AgentResult:
    """What a run answered. `observations_truncated` and `observation_bytes_dropped` say how many
    tool observations were cut to fit `observation_budget`, and by how much; zero on an uncut run.
    """

    output: str
    messages: list[Message]
    usage: Usage
    observations_truncated: int = 0
    observation_bytes_dropped: int = 0


ToolDef = _wire_type(_g.ToolDef, _ToolDef)
AgentResult = _wire_type(_g.AgentResult, _AgentResult)
ToolDef.__module__ = AgentResult.__module__ = __name__


@dataclass
class Agent(_g.Agent):
    """The loop over one client and its tools. A subclass may override `_chat`, `_dispatch` and
    `_first_feedback`: the loop calls them."""

    client: ModelClient
    tools: list[ToolDef] = field(default_factory=list)
    system: str | None = None
    max_turns: int | None = None
    observation_budget: int | None = None
    # Optional spend governor (`bantamkit.budget.TokenBudget`), attached by `use(...)`.
    budget: object | None = None
    # Optional constrained-decoding request for the loop's own model call
    # (`response_format_for(schema)`), sent only to a client that understands the keyword.
    response_format: dict | None = None
    _post_hooks: list[Callable[..., str | None]] = field(default_factory=list)
    _batch_scopes: list[Callable[[], AbstractContextManager]] = field(default_factory=list)

    def __post_init__(self) -> None:
        self.tools = list(self.tools or [])
        if self.max_turns is None:
            self.max_turns = profile_default("agent", "max_turns")
        if self.observation_budget is None:
            self.observation_budget = profile_default("agent", "observation_budget")

    def use(self, *components) -> Agent:
        """Attach components, in order: each one's `setup(agent)`."""
        for component in components:
            component.setup(self)
        return self

    def register_tool(self, tooldef: ToolDef) -> None:
        self.tools.append(tooldef)

    def add_system(self, text: str) -> None:
        self.addSystem(text)

    def add_post_hook(self, hook: Callable[..., str | None]) -> None:
        """`hook(task, output)`, or `hook(task, output, messages)` when its `wants_transcript` is
        true, runs on a final answer; what it returns, if not None, is sent back to the model."""
        self._post_hooks.append(hook)

    def add_batch_scope(self, scope: Callable[[], AbstractContextManager]) -> None:
        """Register a context-manager factory entered around each tool-call batch, for a component
        whose state must not move while one turn's calls are dispatched (agent.ts,
        `addBatchScope`)."""
        self._batch_scopes.append(scope)

    def run(self, prompt: str) -> AgentResult:
        """Run the loop to a final answer, or raise `MaxTurnsExceeded`."""
        range(self.max_turns)  # a TypeError here for what is not an int, as a `for` over it has
        return super().run(prompt)
