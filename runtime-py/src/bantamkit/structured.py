"""JSON-Schema-enforced output: validate, retry with a pointed error, bounded budget.

#316 J105-PT54: compiled from `runtime-ts/src/structured.ts` by crabpot
(`_generated/structured.py`), which has the documentation of the loop and of the gate. This module
is its Python surface.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from bantamkit.client import BantamError as BantamError
from bantamkit.client import Message, ModelClient
from bantamkit.contract import extract_json

from ._generated import structured as _g
from ._generated._crabpot_adapters import PyUnicodeDecodeError

if TYPE_CHECKING:
    from bantamkit.agent import Agent

__all__ = ["BantamError", "JsonAnswerGate", "StructuredOutputError", "extract_json", "structured"]

StructuredOutputError = _g.StructuredOutputError
StructuredOutputError.__module__ = __name__
StructuredOutputError.__doc__ = """No schema-valid output within the retry budget.

Carries the transcript up to the raise in `messages`, as `MaxTurnsExceeded` does; the agent fills
it in."""

_compiled_init = StructuredOutputError.__init__


def _error_init(self, message: str, messages: list[Message] | None = None):
    _compiled_init(self, message, messages)


_error_init.__name__ = "__init__"
_error_init.__qualname__ = "StructuredOutputError.__init__"
StructuredOutputError.__init__ = _error_init


def structured(
    client: ModelClient, prompt: str, schema: dict, *, max_retries: int | None = None
) -> dict:
    """Ask for JSON matching `schema`, retrying with a pointed error up to `max_retries` attempts
    (the profile's `structured.max_retries`), or raise `StructuredOutputError`."""
    if max_retries is not None:
        range(max_retries)  # a TypeError here for what is not an int, as a `for` over it has
    try:
        return _g.structured(client, prompt, schema, max_retries)
    except PyUnicodeDecodeError as error:
        raise error.python_error from None


class JsonAnswerGate(_g.JsonAnswerGate):
    """A post hook that asks once (``max_attempts``) for JSON when a final answer holds none, then
    lets the answer through. Attach with `Agent.use(...)`; `setup` resets the budget."""

    def __init__(self, max_attempts: int | None = None):
        super().__init__(max_attempts)

    def setup(self, agent: Agent) -> None:
        super().setup(agent)

    def __call__(self, task: str, output: str) -> str | None:
        try:
            return self.judge(task, output)
        except PyUnicodeDecodeError as error:
            raise error.python_error from None
