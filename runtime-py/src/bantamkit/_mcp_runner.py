"""The Python edge of the MCP tool runner.

The runner and the handlers are `runtime-ts/src/mcp/toolrun.ts` and `mcp/tools/`, compiled to
`bantamkit/_generated/`; the design is at the top of `toolrun.ts`. This module makes the host they
run in, and turns its answers back into Python values. It does not import `mcpserver`, which
hands in what it alone knows: the notice, the identity and the status report. The table of the
workflow tools is made by `workflowtools`, which the first call of one of them loads: the engine
under them is not needed to list the tools.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from ._generated._crabpot_adapters import PyUnicodeDecodeError, _tagged, _untagged
from ._generated.toolrun import MCP_TOOLS, answer_tool
from .eventlog import EventLog
from .memory import Memory

__all__ = ["MCP_TOOLS", "answer", "tool_host"]


def _type_name(exc: BaseException) -> str:
    """The class name the event log records. A compiled class that its module does not export has
    an underscore before its name in Python only, so it is left out."""
    name = type(exc).__name__
    js_name = getattr(type(exc), "_js_name", None)
    return js_name if name == f"_{js_name}" else name


def tool_host(
    memory: Memory,
    log: EventLog,
    *,
    notice: Callable[[], str],
    identity: Callable[[], dict[str, Any]],
    status: Callable[[bool], str],
) -> dict[str, Any]:
    """The `ToolHost` of one server. Make it once: `state` lives as long as the server."""

    def guarded(tool: str, call: Callable[[], Any]) -> Any:
        # `BaseException`: a `KeyboardInterrupt` in a handler is worth a record too.
        try:
            try:
                return call()
            except PyUnicodeDecodeError as error:
                raise error.python_error from None
        except BaseException as exc:
            log.record(tool, "raised", {"type": _type_name(exc)})
            raise

    return {
        "memory": memory._core,
        "logging": log.enabled,
        "state": _tagged({})["v"],
        "guarded": guarded,
        "record": log.record,
        "notice": notice,
        "identity": lambda: _tagged(identity()),
        "status": status,
    }


def answer(name: str, bound: Any, host: dict[str, Any]) -> Any:
    """One call: the tagged arguments `_mcp_args.bind` gave in, a `str` or a `dict` out. What a
    handler raises goes on up, already recorded."""
    if name.startswith("workflow_") and "workflow" not in host:
        from .workflowtools import workflow_port

        host["workflow"] = workflow_port()
    return _untagged(answer_tool(name, bound, host))
