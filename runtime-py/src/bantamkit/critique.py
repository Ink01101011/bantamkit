"""Score-and-retry gate: rubric is data, scoring is schema-enforced, rounds are bounded.

#316 J105-PT56: compiled from `runtime-ts/src/critique.ts` by crabpot (`_generated/critique.py`),
which has the documentation of the gates and of the verdict they reuse. A rubric asset is read by
the pack's YAML reader (`contractdoc.ts`), not by PyYAML: YAML outside its subset raises
`ContractParseError`, a `BantamError` naming the line. This module is its Python surface.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from bantamkit.client import BantamError as BantamError
from bantamkit.client import Message, ModelClient, _wire_type
from bantamkit.contract import render_evidence

from ._generated import critique as _g
from ._generated._crabpot_adapters import PyUnicodeDecodeError

if TYPE_CHECKING:
    from bantamkit.agent import Agent

__all__ = [
    "BantamError",
    "CritiqueExhausted",
    "CritiqueGate",
    "GroundedCritiqueGate",
    "Rubric",
    "load_rubric",
    "render_evidence",
]

CritiqueExhausted = _g.CritiqueExhausted
CritiqueExhausted.__module__ = __name__
CritiqueExhausted.__doc__ = """Output stayed below threshold for max_rounds critiques.

Carries the transcript up to the raise in `messages`, as `MaxTurnsExceeded` does; the agent fills
it in."""

_compiled_init = CritiqueExhausted.__init__


def _error_init(self, message: str, messages: list[Message] | None = None):
    _compiled_init(self, message, messages)


_error_init.__name__ = "__init__"
_error_init.__qualname__ = "CritiqueExhausted.__init__"
CritiqueExhausted.__init__ = _error_init


class _Rubric:
    """What an answer is scored against."""

    name: str
    threshold: int
    prompt: str  # must contain {task} and {output}
    schema: dict


Rubric = _wire_type(_g.Rubric, _Rubric)
Rubric.__module__ = __name__

_validate_rubric = _g.validate_rubric
_validate_grounded_rubric = _g.validate_grounded_rubric
_sampling_is_pinned = _g.sampling_is_pinned


def load_rubric(name: str) -> Rubric:
    """The rubric asset `rubrics/<name>.yaml`."""
    try:
        return _g.load_rubric(name)
    except PyUnicodeDecodeError as error:
        raise error.python_error from None


class CritiqueGate(_g.CritiqueGate):
    """A post hook that has a critic score each final answer against a rubric and sends its feedback
    back, up to `max_rounds` times in a row. Attach with `Agent.use(...)`, after a `TokenBudget`.

    A subclass may override `_judge(**fields)` and `_verdict(prompt)`: the gate calls them."""

    def __init__(
        self,
        rubric: str | Rubric,
        client: ModelClient | None = None,
        max_rounds: int | None = None,
        deterministic_sampling: bool = False,
    ):
        """`deterministic_sampling` affirms that this critic's backend reproduces a verdict's score
        for a fixed request and a pinned seed; an unchanged answer is then not judged again. The
        library cannot check it (critique.ts, `CritiqueOptions` and `verdictOf`)."""
        options = {
            "client": client,
            "maxRounds": max_rounds,
            "deterministicSampling": deterministic_sampling,
        }
        try:
            _g.CritiqueGate.__init__(self, rubric, options)
        except PyUnicodeDecodeError as error:
            raise error.python_error from None

    def setup(self, agent: Agent) -> None:
        super().setup(agent)

    def __call__(self, task: str, output: str) -> str | None:
        return self.critique(task, output)

    def _judge(self, **fields: str) -> str | None:
        try:
            return super()._judge(fields)
        except PyUnicodeDecodeError as error:
            raise error.python_error from None

    def _verdict(self, prompt: str) -> dict:
        try:
            return super()._verdict(prompt)
        except PyUnicodeDecodeError as error:
            raise error.python_error from None


class GroundedCritiqueGate(CritiqueGate, _g.GroundedCritiqueGate):
    """CritiqueGate whose critic also sees the run's tool call/observation pairs."""

    wants_transcript = True
    critique = _g.GroundedCritiqueGate.critique

    def __init__(
        self,
        rubric: str | Rubric = "grounded-completion",
        client: ModelClient | None = None,
        max_rounds: int | None = None,
        evidence_budget: int | None = None,
        deterministic_sampling: bool = False,
    ):
        options = {
            "client": client,
            "maxRounds": max_rounds,
            "deterministicSampling": deterministic_sampling,
            "evidenceBudget": evidence_budget,
        }
        try:
            _g.GroundedCritiqueGate.__init__(self, rubric, options)
        except PyUnicodeDecodeError as error:
            raise error.python_error from None

    def __call__(self, task: str, output: str, messages: list[Message]) -> str | None:
        return self.critique(task, output, messages)
