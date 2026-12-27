"""Layer 1 — a global spend governor for one agent run: `TokenBudget`.

#316 J105-PT52: compiled from `runtime-ts/src/budget.ts` by crabpot (`_generated/budget.py`), which
has the documentation of the governor: the two thresholds, the priorities, where spend is booked.
This module is its Python surface and the client wrapper, which stands in for a caller's own client
and so stays Python: it passes `*args` and `**kwargs` on, and every attribute it does not hold.
"""

from __future__ import annotations

from ._generated import budget as _g
from ._generated._crabpot_adapters import PyUnicodeDecodeError
from .client import Usage

__all__ = ["TokenBudget"]


class _BudgetedClient:
    """The recording point: every chat through the agent's client books its usage.

    A proxy rather than a subclass, because the thing being wrapped is whatever
    the caller handed the agent (a raw adapter, the eval harness's tracking
    client, a fake). `__getattr__` passes everything else through, so the
    duck-typed contracts callers test for — `seed`, `model`,
    `_response_format_unsupported` — read the inner client unchanged.
    """

    def __init__(self, inner, budget: TokenBudget):
        self.inner = inner
        self.budget = budget

    def chat(self, *args, **kwargs):
        resp = self.inner.chat(*args, **kwargs)
        self.budget.record(resp.usage)
        return resp

    def __getattr__(self, name: str):
        return getattr(self.inner, name)


class TokenBudget(_g.TokenBudget):
    """A governor, not an odometer: it decides what a run may still spend.

    Past ``ceiling * optional_cutoff`` spent, ``allow("optional")`` is denied; past ``ceiling``
    everything is, and `Agent.run` stops at the top of the next turn with the last assistant
    content. An argument left out is the profile's `token_budget` number.

    Attach with `Agent.use(...)`; `setup` resets per-run state, so one instance may not measure two
    runs at once but can be reused across sequential ones.
    """

    def __init__(self, ceiling: int | None = None, optional_cutoff: float | None = None):
        try:
            super().__init__(ceiling, optional_cutoff)
        except PyUnicodeDecodeError as error:
            raise error.python_error from None
        if optional_cutoff is None:
            self.optional_cutoff = float(self.optional_cutoff)

    def setup(self, agent) -> None:
        """Wrap `agent.client`, set `agent.budget`, and start this run's count at 0."""
        super().setup(agent)

    def record(self, usage: Usage) -> None:
        """Book one chat response against the budget. Called by `_BudgetedClient`."""
        super().record(usage)

    def allow(self, priority: str) -> bool:
        """Ask before spending. `priority` is ``"required"`` or ``"optional"``."""
        return super().allow(priority)
