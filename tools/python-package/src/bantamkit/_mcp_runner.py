"""The Python edge of the MCP tool runner.

The runner and the handlers are `runtime-ts/src/mcp/toolrun.ts` and `mcp/tools/`, compiled to
`bantamkit/_generated/`; the design is at the top of `toolrun.ts`. This module makes the host they
run in, and turns its answers back into Python values. It does not import `mcpserver`, which
hands in what it alone knows: the notice, the identity and the status report. The table of the
workflow tools is made by `workflowtools`, which the first call of one of them loads: the engine
under them is not needed to list the tools.
"""

from __future__ import annotations

import contextlib
from collections import deque
from collections.abc import AsyncIterator, Callable
from typing import Any

import anyio

from ._generated._crabpot_adapters import PyUnicodeDecodeError, _tagged, _untagged
from ._generated.toolrun import MCP_TOOLS, answer_tool
from .eventlog import EventLog
from .memory import Memory

__all__ = ["MCP_TOOLS", "Turns", "answer", "tool_host"]

#: What a tool does to a store that another call may be using: the store, and whether it writes.
#: `memory_recall` notes a use, which no other call reads, so it counts as a reader. A tool that is
#: not here touches neither store and waits for nobody.
_USES = {
    "memory_save": ("memory", True),
    "memory_compact": ("memory", True),
    "memory_dream": ("memory", True),
    "memory_queries": ("memory", True),
    "memory_recall": ("memory", False),
    "bantamkit_status": ("memory", False),
    "workflow_draft": ("jobs", True),
    "workflow_next": ("jobs", True),
    "workflow_complete": ("jobs", True),
    "workflow_change": ("jobs", True),
    "workflow_plan": ("jobs", False),
    "workflow_status": ("jobs", False),
}


class _Waiter:
    __slots__ = ("gone", "go", "writes")

    def __init__(self, writes: bool) -> None:
        self.writes = writes
        self.go = anyio.Event()
        self.gone = False


class _Line:
    """The calls that use one store: any number of readers at once, or one writer. A call never
    passes one that came before it and is in its way."""

    def __init__(self) -> None:
        self._readers = 0
        self._writer = False
        self._waiting: deque[_Waiter] = deque()

    async def enter(self, writes: bool) -> None:
        if not self._waiting and self._free(writes):
            self._take(writes)
            return
        waiter = _Waiter(writes)
        self._waiting.append(waiter)
        try:
            await waiter.go.wait()
        except BaseException:  # the call was cancelled
            if waiter.go.is_set():
                self.leave(writes)
            else:
                waiter.gone = True
                self._next()
            raise

    def leave(self, writes: bool) -> None:
        if writes:
            self._writer = False
        else:
            self._readers -= 1
        self._next()

    def _free(self, writes: bool) -> bool:
        return not self._writer and not (writes and self._readers)

    def _take(self, writes: bool) -> None:
        if writes:
            self._writer = True
        else:
            self._readers += 1

    def _next(self) -> None:
        while self._waiting:
            first = self._waiting[0]
            if not first.gone:
                if not self._free(first.writes):
                    return
                self._take(first.writes)
                first.go.set()
            self._waiting.popleft()


class Turns:
    """The calls of one server on one store, carried out in the order they came.

    Each call runs in a worker thread of its own, so without this a save could land after a later
    save of the same name, and an acknowledged body was lost. Node runs one call after the other.
    Used on the event loop only, which starts the calls in the order of their lines.
    """

    def __init__(self) -> None:
        self._lines = {"memory": _Line(), "jobs": _Line()}

    @contextlib.asynccontextmanager
    async def turn(self, name: str) -> AsyncIterator[None]:
        """Hold the place of a call of the tool `name`."""
        if name not in _USES:
            yield
            return
        store, writes = _USES[name]
        line = self._lines[store]
        await line.enter(writes)
        try:
            yield
        finally:
            line.leave(writes)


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
