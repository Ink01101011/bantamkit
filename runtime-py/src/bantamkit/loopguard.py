"""Layer 1 — consecutive identical-observation detection on tool calls: `LoopGuard`.

#316 J105-PT54: compiled from `runtime-ts/src/loopguard.ts` by crabpot (`_generated/loopguard.py`),
which has the documentation of the guard: what it counts, its two stages, how it wraps a tool and
its limits. This module is its Python surface.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from bantamkit.agent import ToolDef

from ._generated import loopguard as _g
from ._generated._crabpot_adapters import PyUnicodeDecodeError

if TYPE_CHECKING:
    from bantamkit.agent import Agent

__all__ = ["LoopGuard"]


class LoopGuard(_g.LoopGuard):
    """Detects no-info tool loops and talks the model out of them — injection only.

    Per tool name, consecutive identical observations are a streak: at ``inject_at`` the
    `loop_note` wording is prepended to the observation, at ``warn_at`` and beyond `loop_warn`. An
    argument left out is the profile's `loop_guard` number.

    Attach with `Agent.use(...)`, last: `setup` wraps the tools registered by then and resets the
    streaks.
    """

    def __init__(self, inject_at: int | None = None, warn_at: int | None = None):
        super().__init__(inject_at, warn_at)

    def setup(self, agent: Agent) -> None:
        super().setup(agent)

    @staticmethod
    def _unwrap(tooldef: ToolDef) -> ToolDef:
        """The tool under an earlier LoopGuard's wrapper, so `setup` again leaves one layer."""
        return getattr(tooldef.handler, "_loopguard_inner", tooldef)

    def _wrap(self, tooldef: ToolDef) -> ToolDef:
        """`tooldef` with a handler that has `_observe` read each result. A raise ends the tool's
        streak: the agent words it after this frame is gone, so its bytes are never seen here."""
        inner, tool_name = tooldef.handler, tooldef.tool.name

        def handler(**kwargs):
            try:
                result = inner(**kwargs)
            except Exception:
                self._forget(tool_name)
                raise
            return self._observe(tool_name, str(result))

        handler._loopguard_inner = tooldef
        return ToolDef(tool=tooldef.tool, handler=handler)

    def _observe(self, tool: str, observation: str) -> str:
        try:
            return super()._observe(tool, observation)
        except PyUnicodeDecodeError as error:
            raise error.python_error from None
