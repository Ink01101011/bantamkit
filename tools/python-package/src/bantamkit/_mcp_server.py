"""The MCP server itself: the SDK's, with the answers of the code both runtimes share.

`mcpserver` imports this when it builds a server and not before: a hook and every other flag start
that module too, and the SDK is of no use to them. The status report, the notice and the identity
are `mcpserver`'s, which hands itself in.
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from pathlib import PurePath
from typing import Any

import anyio
from mcp.server import MCPServer
from mcp.server.mcpserver.exceptions import ResourceError, ResourceNotFoundError, ToolError
from mcp.shared.exceptions import MCPError
from mcp.types import INVALID_PARAMS, CallToolResult, ErrorData, TextContent
from pydantic_core import to_json

from . import _mcp_args, _mcp_entries, _mcp_runner, _mcp_surface, skilldraft
from ._generated.textutil import shown_text
from .assets import load_skill
from .eventlog import EventLog
from .memory import Memory

__all__ = ["Server"]


class _NoArguments(logging.Filter):
    """What the SDK logs on stderr, less the text a caller sent: a host may keep that stream, and an
    argument may hold a secret. A name the server itself gave stays, any other text is its length,
    and an exception is its class and the line that raised it."""

    def __init__(self, known: Callable[[], set[str]]) -> None:
        super().__init__()
        self._known = known

    def _shown(self, value: Any, known: set[str]) -> Any:
        if isinstance(value, list | tuple | set):
            return [self._shown(each, known) for each in value]
        if isinstance(value, bool | int | float | None):
            return value
        text = str(value)
        parts = text.split(".")
        if all(part in known or part.isdecimal() for part in parts):
            return text
        return f"<{len(text)} characters>"

    def filter(self, record: logging.LogRecord) -> bool:
        if not record.name.startswith("mcp"):
            return True
        if isinstance(record.args, tuple) and record.args:
            known = self._known()
            record.args = tuple(self._shown(each, known) for each in record.args)
        if record.exc_info and record.exc_info[0] is not None:
            where = record.exc_info[2]
            while where is not None and where.tb_next is not None:
                where = where.tb_next
            line = f" [{record.exc_info[0].__name__}"
            if where is not None:
                line += f" at {PurePath(where.tb_frame.f_code.co_filename).name}:{where.tb_lineno}"
            record.msg = str(record.msg) + line.replace("%", "%%") + "]"
            record.exc_info = record.exc_text = None
        return True


class Server(MCPServer):
    """The SDK's server with bantamkit's own answers, which are written once for both runtimes.

    The SDK keeps the protocol (frames, sessions, errors) and the registry. What is registered here
    are entries (`_mcp_entries`) that answer by code compiled from `runtime-ts/src/mcp/`: the
    roster, the prompts and the resources (`_mcp_surface`), the check of a call's arguments
    (`_mcp_args`) and the tools (`_mcp_runner`). What the owner of a server adds or removes
    (`add_tool`, `prompt()`, `resource()`, `remove_tool`) goes through the SDK alone, as on any
    `MCPServer`. `mcp/server.ts` is the same edge on Node.

    The SDK's three managers are private names of it. Its version is capped in
    `runtime-py/pyproject.toml`, and a rename inside the cap fails when a server is built.
    """

    def __init__(self, memory: Memory, log: EventLog, edge: Any) -> None:
        self._edge = edge
        self._bind = _mcp_args.bind
        self._run_tool = _mcp_runner.answer
        self._turns = _mcp_runner.Turns()
        self._surface = _mcp_surface
        self._memory, self._log = memory, log
        # One host per SERVER, not per process: it holds the document cache, and two servers in one
        # interpreter must not answer each other's files.
        self._host = _mcp_runner.tool_host(
            memory,
            log,
            # Computed on every call: a condition that came or went shows on the next answer.
            notice=lambda: edge.degraded_notice(edge.degraded_conditions(memory, log)),
            identity=edge.build_identity,
            status=lambda detail: self._status(None, detail),
        )
        super().__init__(
            edge.SERVER_NAME,
            instructions=load_skill("memory"),
            version=edge._version(),
            # At startup, so that a tool without a manifest, or without the `mcp` surface, stops
            # the server before a client sees a list.
            tools=[
                _mcp_entries.own_tool(tool, self._answer_tool)
                for tool in _mcp_surface.tool_list(_mcp_runner.MCP_TOOLS)
            ],
        )
        kept = _NoArguments(self._own_names)
        for handler in logging.getLogger().handlers:
            if not any(isinstance(each, _NoArguments) for each in handler.filters):
                handler.addFilter(kept)
        prompts = _mcp_surface.prompt_list(
            edge.STATUS_NAME, edge.STATUS_PROMPT_TITLE, edge.STATUS_PROMPT_DESCRIPTION
        )
        for prompt in prompts["prompts"]:
            self.add_prompt(_mcp_entries.own_prompt(prompt, self._answer_prompt))
        for listed in _mcp_surface.resource_templates()["resourceTemplates"]:
            template = _mcp_entries.own_template(listed, self._answer_resource)
            self._resource_manager._templates[template.uri_template] = template

    def _own_names(self) -> set[str]:
        """The names this server gave: its tools, their parameters, its prompts."""
        tools = self._tool_manager.list_tools()
        prompts = self._prompt_manager.list_prompts()
        names = {each.name for each in (*tools, *prompts)}
        return names.union(*(tool.parameters.get("properties", {}) for tool in tools))

    def _status(self, context: Any, detail: bool = False) -> str:
        return self._edge.status_report(
            self._memory,
            self._log,
            self._edge._report_conditions(self._memory, self._log),
            # What this server lists, with what its owner added or removed.
            len(self._tool_manager.list_tools()),
            len(self._prompt_manager.list_prompts()),
            len(self._resource_manager.list_templates()),
            self._edge._sampling_declared(context),
            detail=detail,
        )

    async def _answer_tool(self, name: str, arguments: dict[str, Any], context: Any) -> Any:
        """One `tools/call` of a tool of ours. It runs in a worker thread, off the event loop,
        when the calls before it that are in its way have ended (`Turns`).

        A crash keeps its own text, `Error executing tool <name>: <exc>`, on both runtimes, where
        `mcp` 2.1 and later would answer without it (project policy, #274, `docs/porting.md`). As a
        `ToolError` it is logged in one line, without a traceback.
        """
        failed = f"Error executing tool {name}: "
        try:
            bound = self._bind(name, arguments)
        except ValueError as refusal:
            raise ToolError(f"{failed}{shown_text(str(refusal))}") from refusal.__cause__ or refusal
        except Exception as exc:
            raise ToolError(f"{failed}{shown_text(str(exc))}") from exc
        host = {**self._host, "status": lambda detail: self._status(context, detail)}
        try:
            async with self._turns.turn(name):
                reply = await anyio.to_thread.run_sync(self._run_tool, name, bound, host)
            if isinstance(reply, str):
                text, structured = reply, {"result": reply}
            else:
                text, structured = to_json(reply, indent=2).decode(), reply
            return CallToolResult(
                content=[TextContent(type="text", text=text)], structured_content=structured
            )
        except Exception as exc:
            raise ToolError(f"{failed}{shown_text(str(exc))}") from exc

    async def get_prompt(
        self, name: str, arguments: dict[str, Any] | None = None, context: Any = None
    ) -> Any:
        """The SDK's, but for a name nobody registered: that is invalid params (#198), where the SDK
        answers code 0."""
        if self._prompt_manager.get_prompt(name) is None:
            raise _refused(
                {"code": INVALID_PARAMS, "message": f"Unknown prompt: {name}", "data": None}
            )
        return await super().get_prompt(name, arguments, context)

    async def _answer_prompt(
        self, name: str, arguments: dict[str, Any] | None, context: Any
    ) -> Any:
        """The messages of a prompt of ours, made in a worker thread: `skill_propose` waits there
        for the answer to a sampling request that this loop sends, and only to a client that
        declared sampling (R11)."""
        send = None
        if self._edge._sampling_declared(context):

            def send(system: str, user: str) -> str | None:
                return anyio.from_thread.run(self._edge._sample, context, system, user)

        stopped = _cancellation(anyio.get_cancelled_exc_class())

        def answered() -> dict[str, Any]:
            return self._surface.get_prompt(
                name,
                arguments,
                status_name=self._edge.STATUS_NAME,
                status_title=self._edge.STATUS_PROMPT_TITLE,
                status_description=self._edge.STATUS_PROMPT_DESCRIPTION,
                status_tail=self._edge.STATUS_PROMPT_TAIL,
                status_report=lambda: self._status(context),
                sampler=send,
                stopped=stopped,
            )

        try:
            # The status prompt has the tool's name and so its turn. `skill_propose` has none: it
            # may wait for its client, and nobody should wait with it.
            async with self._turns.turn(name):
                answer = await anyio.to_thread.run_sync(answered)
        except skilldraft.Cancelled:
            return []  # never sent: the SDK drops the answer of a request that was cancelled
        except Exception as exc:
            raise ValueError(f"Error rendering prompt {name}") from exc
        if "error" in answer:
            raise _refused(answer["error"])
        return answer["result"]["messages"]

    async def _answer_resource(self, uri: str) -> str:
        """The text of a resource of ours, read in a worker thread."""
        answer = await anyio.to_thread.run_sync(self._surface.read_resource, uri)
        if "error" in answer:
            error = answer["error"]
            # The SDK gives the first class the code -32602 and the other -32603.
            kind = ResourceNotFoundError if error["code"] == INVALID_PARAMS else ResourceError
            raise kind(error["message"])
        return answer["result"]["contents"][0]["text"]


def _cancellation(raised: type[BaseException]) -> Callable[[], bool]:
    """Whether a request is cancelled or its client gone, asked in the request's worker thread.
    `raised` is what the event loop's cancellation is, which only the loop's own thread can name."""

    def cancelled() -> bool:
        try:
            anyio.from_thread.check_cancelled()
        except raised:
            return True
        return False

    return cancelled


def _refused(error: dict[str, Any]) -> Exception:
    refusal = MCPError(error["code"], error["message"])
    # Set, even to `None`: stdio leaves out what was not set, and Node's frame has `data`.
    refusal.error = ErrorData(**error)
    return refusal
