"""The MCP server as it was written by hand until J105-PT44: the reference of the tests.

`mcpserver.build_server` answers through code compiled from TypeScript now. The handlers it had
before are kept here, without their comments, so that the tests can hold the compiled ones to them:
the SDK's own argument models, templates and prompts on this side, `runtime-ts/src/mcp/` on the
other. Nothing in the package imports this file. `bantamkit_read`, which was on no roster, is left
out, and of `repo_map` only the rendering is here.
"""

from __future__ import annotations

import inspect
import json
import re
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Annotated, Any

from mcp.server import MCPServer
from mcp.server.mcpserver import Context
from mcp.server.mcpserver.exceptions import ResourceError, ToolError, UnexpectedToolError
from mcp.server.mcpserver.tools import Tool as SDKTool
from mcp.server.mcpserver.utilities.func_metadata import FuncMetadata
from mcp.shared.exceptions import MCPError
from mcp.types import INVALID_PARAMS, ErrorData, ToolAnnotations
from pydantic import Field

from bantamkit import (
    mcpserver,
    repomap,
    skillaudit,
    skillpropose,
    skillreport,
    tokenledger,
    workplan,
)
from bantamkit import stdlib312 as _stdlib312
from bantamkit._generated.jsondepth import PARSE_JSON_DEPTH, nested_deeper_than
from bantamkit.assets import AssetNotFound, assets_root, load_skill, load_tool_asset
from bantamkit.client import BantamError
from bantamkit.contract import schema_error, schema_retry_feedback, tool_failed
from bantamkit.eventlog import EventLog
from bantamkit.mcpserver import (
    SERVED_PROMPTS,
    SERVED_RESOURCE_TEMPLATES,
    STATUS_NAME,
    STATUS_PROMPT_TAIL,
)
from bantamkit.memory import Memory
from bantamkit.memory.store import MemoryValidationError
from bantamkit.pricing import PriceTableError
from bantamkit.storage import tiers as storage_tiers
from bantamkit.touch.recallfile import RECALL_NEEDS_QUERY_OR_FILE

SKILL_BUDGET_MAXIMUM = 9007199254740991
_PROPOSE_ARGS = dict(skillpropose.ARGUMENTS)
REPO_MAP_TAIL = (
    "This is a precision pass, not a token saving: this feature's build gate was REFUTED "
    "by measurement — discovery is 0.114% of real prompt tokens, because 97.8% of the "
    "bill is cache_read — so a map does not make a session cheaper. What it buys is the "
    "right file found sooner.\n"
    "The budget above is UTF-8 BYTES of listing, not tokens: neither runtime carries a "
    "model tokenizer and this tool will not pretend to one."
)
REPO_MAP_EMPTY = "(nothing listed: no file under this root scanned into a definition)"


def repo_map_reply(result: repomap.RepoMap) -> str:
    focus = (
        ", ".join(result.focus)
        if result.focus
        else "(none) — plain centrality over the whole tree"
    )
    head = (
        f"repo map: {result.nodes} files scanned, {result.definitions} definitions, "
        f"{result.edges} edges.\n"
        f"focus: {focus}\n"
        f"budget: {result.budget} UTF-8 bytes; listing {result.listing_bytes} bytes; "
        f"rendered {result.files_rendered} files, "
        f"{result.definitions_rendered} definitions."
    )
    body = result.text if result.text else REPO_MAP_EMPTY
    return f"{head}\n\n{body}\n\n{REPO_MAP_TAIL}"


class _ArgMetadata(FuncMetadata):
    def validate_arguments(self, arguments_to_validate: dict[str, Any]) -> dict[str, Any]:
        known = [field.alias or name for name, field in self.arg_model.model_fields.items()]
        for key in arguments_to_validate:
            if key not in known:
                raise ValueError(
                    f"unknown argument '{key}'; known: {(', '.join(known) if known else '(none)')}"
                )
        return super().validate_arguments(arguments_to_validate)

    def pre_parse_json(self, data: dict[str, Any]) -> dict[str, Any]:
        out = data.copy()
        for key, value in data.items():
            if isinstance(value, str) and nested_deeper_than(value, PARSE_JSON_DEPTH):
                continue
            try:
                out[key] = super().pre_parse_json({key: value})[key]
            except ValueError:
                out[key] = value
        return out


class _AnyArguments(_ArgMetadata):
    def validate_arguments(self, arguments_to_validate: dict[str, Any]) -> dict[str, Any]:
        return {}


class _Tool(SDKTool):
    async def run(
        self, arguments: dict[str, Any], context: Any, convert_result: bool = False
    ) -> Any:
        try:
            return await super().run(arguments, context, convert_result=convert_result)
        except UnexpectedToolError as exc:
            cause = exc.__cause__
            raise ToolError(f"Error executing tool {self.name}: {cause}") from cause


def _from_manifest(
    fn: Callable[..., Any], name: str, arguments: type[_ArgMetadata] = _ArgMetadata
) -> Any:
    asset = load_tool_asset(name)
    if "mcp" not in asset["surfaces"]:
        raise BantamError(
            f"tool asset {name!r} does not claim the mcp surface: {asset['surfaces']}"
        )
    hints = asset.get("annotations")
    tool = _Tool.from_function(
        fn,
        name=asset["name"],
        title=asset.get("title"),
        description=asset["description"],
        annotations=None if hints is None else ToolAnnotations.model_validate(hints),
    )
    return tool.model_copy(
        update={
            "parameters": asset["parameters"],
            "output_schema": asset["output_schema"],
            "fn_metadata": arguments(**dict(tool.fn_metadata)),
        }
    )


@contextmanager
def _record_raise(log: EventLog, tool: str) -> Iterator[None]:
    try:
        yield
    except BaseException as exc:
        log.raised(tool, exc)
        raise


def _record_result(log: EventLog, tool: str, call: Callable[[], dict[str, Any]]) -> dict[str, Any]:
    with _record_raise(log, tool):
        answer = call()
    log.record(tool, str(answer.get("result", "unknown")))
    return answer


def _workflow_draft(
    repo: str | None = None,
    job: dict[str, Any] | None = None,
    units: list[dict[str, Any]] | None = None,
    config: dict[str, Any] | None = None,
    from_: Annotated[str | None, Field(alias="from")] = None,
    write: bool | None = None,
) -> dict[str, Any]: ...


def _workflow_plan(state: str) -> dict[str, Any]: ...


def _workflow_next(
    state: str, units: list[str] | None = None, max: Annotated[int, Field(ge=1)] | None = None
) -> dict[str, Any]: ...


def _workflow_complete(
    state: str,
    unit: str,
    # required fields follow it, so the default stands in the annotation
    run: Annotated[Annotated[int, Field(ge=1)] | None, Field(default=None)],
    verdict: str,
    handoff: dict[str, Any],
    usage: dict[str, Any],
) -> dict[str, Any]: ...


def _workflow_status(
    state: str | None = None, repo: str | None = None, search: str | None = None
) -> dict[str, Any]: ...


def _workflow_change(state: str, op: str, args: dict[str, Any] | None = None) -> dict[str, Any]: ...


_WORKFLOW_ARGUMENTS: dict[str, Callable[..., Any]] = {
    "workflow_draft": _workflow_draft,
    "workflow_plan": _workflow_plan,
    "workflow_next": _workflow_next,
    "workflow_complete": _workflow_complete,
    "workflow_status": _workflow_status,
    "workflow_change": _workflow_change,
}


def reference_server(memory: Memory, log: EventLog | None = None) -> Any:
    from bantamkit import workflowtools

    if log is None:
        log = EventLog.from_env(memory.store.root)

    def _notice() -> str:
        return mcpserver.degraded_notice(mcpserver.degraded_conditions(memory, log))

    def _noted(reply: str) -> str:
        notice = _notice()
        return f"{reply}\n\n{notice}" if notice else reply

    def _noted_dict(answer: dict[str, Any]) -> dict[str, Any]:
        notice = _notice()
        return {**answer, "bantamkit_degraded": notice} if notice else answer

    def _noted_json(document: str) -> str:
        notice = _notice()
        if not notice:
            return document
        key = json.dumps(notice, ensure_ascii=False)
        return f'{document[:-2]},\n  "bantamkit_degraded": {key}\n}}'

    def memory_save(
        type: str,
        name: str,
        description: str,
        body: str,
        links: list[str] | None = None,
        keywords: list[str] | None = None,
        queries: list[str] | None = None,
        outcome: str | None = None,
        status: str | None = None,
    ) -> str:
        with _record_raise(log, "memory_save"):
            outcome_ = memory.save_outcome(
                type,
                name,
                description,
                body,
                links,
                keywords,
                queries,
                outcome=outcome,
                status=status,
            )
        if log.enabled:
            index_bytes, budget = memory.index_accounting()
            detail: dict[str, Any] = {"budget": budget}
            if index_bytes is not None:
                detail["index_bytes"] = index_bytes
            log.record("memory_save", outcome_.status, detail)
        return _noted(outcome_.reply)

    def memory_recall(
        query: str | None = None,
        k: int | None = None,
        include_archived: bool | None = None,
        file: str | None = None,
        outcome: str | None = None,
    ) -> str:
        if k is not None:
            k = max(1, min(k, 5))
        with _record_raise(log, "memory_recall"):
            if file is not None:
                outcome_ = memory.recall_file(file, k, query)
            elif query is None:
                raise MemoryValidationError(RECALL_NEEDS_QUERY_OR_FILE)
            elif include_archived:
                outcome_ = memory.recall_outcome(query, k, include_archived=True, outcome=outcome)
            else:
                outcome_ = memory.recall_outcome(query, k, outcome=outcome)
        detail = {
            "budget": outcome_.budget,
            "candidates": outcome_.candidates,
            "layers": outcome_.layers,
            "reached": outcome_.reached,
            "returned": outcome_.returned,
            "unreadable": outcome_.unreadable,
        }
        if outcome_.source is not None:
            detail["source"] = outcome_.source
        if file is not None:
            detail["file"] = True
        log.record("memory_recall", outcome_.status, detail)
        return _noted(outcome_.reply)

    def memory_compact(reserve: int | None = None) -> str:
        with _record_raise(log, "memory_compact"):
            outcome = memory.compact_outcome(reserve)
        log.record(
            "memory_compact",
            outcome.status,
            {
                "archived": outcome.archived,
                "budget": outcome.budget,
                "index_after": outcome.index_after,
                "index_before": outcome.index_before,
            },
        )
        return _noted(outcome.reply)

    def memory_dream(dry_run: bool | None = None) -> str:
        with _record_raise(log, "memory_dream"):
            outcome = memory.dream_outcome(True if dry_run is None else bool(dry_run))
        log.record(
            "memory_dream",
            outcome.status,
            {
                "absolutised": outcome.absolutised,
                "consumed": outcome.consumed,
                "dry_run": outcome.dry_run,
                "merged": outcome.merged,
            },
        )
        return _noted(outcome.reply)

    def validate_json(output: str, schema: dict[str, Any]) -> dict[str, Any]:
        with _record_raise(log, "validate_json"):
            error = schema_error(output, schema)
        if error is None:
            log.record("validate_json", "valid")
            return _noted_dict({"valid": True, "feedback": None})
        log.record("validate_json", "invalid")
        return _noted_dict({"valid": False, "feedback": schema_retry_feedback(error)})

    def renamed_tool(name: str) -> Any:

        def renamed() -> dict[str, Any]:
            return _noted_dict(
                _record_result(log, name, lambda: workflowtools.renamed_answer(name))
            )

        return _from_manifest(renamed, name, _AnyArguments)

    def workflow_tool(name: str) -> Any:

        def call(**given: Any) -> dict[str, Any]:
            return _noted_dict(
                _record_result(log, name, lambda: workflowtools.run_workflow_tool(name, given))
            )

        call.__name__ = name
        call.__signature__ = inspect.signature(_WORKFLOW_ARGUMENTS[name], eval_str=True)
        return _from_manifest(call, name)

    def work_plan(nodes: list[dict[str, Any]]) -> dict[str, Any]:

        def answered() -> dict[str, Any]:
            plan = workplan.plan(nodes)
            if plan.get("result") != "error":
                return {"result": "plan", **plan}
            fault = re.fullmatch("nodes\\[(\\d+)\\]\\.id must be a string", plan["reason"])
            if fault is not None:
                node = nodes[int(fault.group(1))]
                if isinstance(node, dict) and "id" not in node:
                    raise KeyError("id")
            return plan

        return _noted_dict(_record_result(log, "work_plan", answered))

    def memory_queries(facts: list[dict[str, Any]] | None = None) -> dict[str, Any]:
        return _noted_dict(
            _record_result(
                log,
                "memory_queries",
                lambda: memory.queries_missing() if facts is None else memory.queries_write(facts),
            )
        )

    def build_identity_tool() -> dict[str, Any]:
        with _record_raise(log, "build_identity"):
            identity = mcpserver.build_identity()
        log.record(
            "build_identity",
            "partial" if identity["unavailable"] else "complete",
            {"unavailable": len(identity["unavailable"])},
        )
        return _noted_dict(identity)

    def bantamkit_status(
        ctx: Context, detail: Annotated[bool, Field(description="true lists every ledger")] = False
    ) -> str:
        with _record_raise(log, "bantamkit_status"):
            return mcpserver.status_report(
                memory,
                log,
                mcpserver._report_conditions(memory, log),
                len(tools),
                SERVED_PROMPTS,
                SERVED_RESOURCE_TEMPLATES,
                mcpserver._sampling_declared(ctx),
                detail=detail,
            )

    def skill_audit(
        root: str,
        enabled: list[str] | None = None,
        usage: dict[str, Annotated[int, Field(ge=0)]] | None = None,
        check: str | None = None,
        budget: Annotated[int, Field(le=SKILL_BUDGET_MAXIMUM)] | None = None,
        versions: dict[str, str] | None = None,
    ) -> str:
        with _record_raise(log, "skill_audit"):
            try:
                result = skillaudit.audit(
                    root,
                    enabled=enabled,
                    usage=usage,
                    check="all" if check is None else check,
                    budget=budget,
                    versions=versions,
                )
            except (skillaudit.SkillAuditError, OSError) as exc:
                log.record("skill_audit", "refused")
                return _noted(tool_failed("skill_audit", exc))
            log.record(
                "skill_audit",
                "audited",
                {
                    "skills": result.skills,
                    "bytes": result.catalogue_bytes,
                    "findings": len(result.findings),
                    "omissions": len(result.omissions),
                },
            )
            return _noted_json(result.as_json())

    def token_ledger(root: str, model: str | None = None, prices: str | None = None) -> str:
        with _record_raise(log, "token_ledger"):
            try:
                result = tokenledger.read(root, model=model, prices=prices)
            except (tokenledger.TokenLedgerError, PriceTableError, OSError) as exc:
                log.record("token_ledger", "refused")
                return _noted(tool_failed("token_ledger", exc))
            log.record(
                "token_ledger",
                "read",
                {
                    "transcripts": result.transcripts,
                    "lines": result.lines,
                    "requests": result.requests,
                    "sessions": len(result.sessions),
                },
            )
            return _noted_json(result.as_json())

    tools = [
        _from_manifest(memory_save, "memory_save"),
        _from_manifest(memory_recall, "memory_recall"),
        _from_manifest(validate_json, "validate_json"),
        renamed_tool("shiftwork_clock_in"),
        renamed_tool("shiftwork_clock_out"),
        renamed_tool("shiftwork_status"),
        _from_manifest(build_identity_tool, "build_identity"),
        _from_manifest(bantamkit_status, "bantamkit_status"),
        _from_manifest(memory_compact, "memory_compact"),
        _from_manifest(skill_audit, "skill_audit"),
        _from_manifest(memory_dream, "memory_dream"),
        _from_manifest(token_ledger, "token_ledger"),
        _from_manifest(work_plan, "work_plan"),
        renamed_tool("shiftwork_plan"),
        _from_manifest(memory_queries, "memory_queries"),
        renamed_tool("shiftwork_draft"),
        *(workflow_tool(name) for name in _WORKFLOW_ARGUMENTS),
    ]
    server = MCPServer(
        mcpserver.SERVER_NAME,
        instructions=load_skill("memory"),
        version=mcpserver._version(),
        tools=tools,
    )
    sdk_get_prompt = server.get_prompt

    async def get_prompt(
        name: str, arguments: dict[str, Any] | None = None, context: Any = None
    ) -> Any:
        audit = skillreport._g.SKILL_AUDIT_NAME
        if name not in (STATUS_NAME, audit, skillpropose.SKILL_PROPOSE_NAME):
            message = f"Unknown prompt: {name}"
            refusal = MCPError(INVALID_PARAMS, message)
            refusal.error = ErrorData(code=INVALID_PARAMS, message=message, data=None)
            raise refusal
        return await sdk_get_prompt(name, arguments, context)

    server.get_prompt = get_prompt

    @server.prompt(
        name=STATUS_NAME,
        title="bantamkit status",
        description=(
            "Is bantamkit actually working? Inserts the running server's own status "
            "report — active or degraded, its version and build fingerprint, the memory "
            "store it is bound to, whether the event log is on, and every degraded "
            "condition in full. Invoke it when you want the server to answer for itself "
            "rather than ask a model to go and check."
        ),
    )
    def bantamkit_status_prompt(ctx: Context) -> str:
        conditions = mcpserver._report_conditions(memory, log)
        report = mcpserver.status_report(
            memory,
            log,
            conditions,
            len(tools),
            SERVED_PROMPTS,
            SERVED_RESOURCE_TEMPLATES,
            mcpserver._sampling_declared(ctx),
        )
        return f"{report}\n\n{STATUS_PROMPT_TAIL}"

    @server.prompt(
        name=skillreport._g.SKILL_AUDIT_NAME,
        title=skillreport._g.SKILL_AUDIT_PROMPT_TITLE,
        description=skillreport._g.SKILL_AUDIT_PROMPT_DESCRIPTION,
    )
    def skill_audit_prompt() -> str:
        from bantamkit.storage.retention import now_stamp

        record = skillreport.run_live(Path.home(), storage_tiers.current_cwd(), now_stamp())
        return f"{skillreport.render_report(record)}\n\n{skillreport.SKILL_AUDIT_PROMPT_TAIL}"

    @server.prompt(
        name=skillpropose.SKILL_PROPOSE_NAME,
        title=skillpropose.SKILL_PROPOSE_PROMPT_TITLE,
        description=skillpropose.SKILL_PROPOSE_PROMPT_DESCRIPTION,
    )
    async def skill_propose_prompt(
        ctx: Context,
        action: Annotated[str | None, Field(description=_PROPOSE_ARGS["action"])] = None,
        target: Annotated[str | None, Field(description=_PROPOSE_ARGS["target"])] = None,
        level: Annotated[str | None, Field(description=_PROPOSE_ARGS["level"])] = None,
    ) -> str:
        import anyio

        from bantamkit.storage.retention import now_stamp

        send = None
        if mcpserver._sampling_declared(ctx):

            def send(system: str, user: str) -> str | None:
                return anyio.from_thread.run(mcpserver._sample, ctx, system, user)

        home, cwd, now = (Path.home(), storage_tiers.current_cwd(), now_stamp())
        return await anyio.to_thread.run_sync(
            lambda: skillpropose.render(action, target, level, home, cwd, now, send)
        )

    @server.resource("bantamkit://skills/{name}")
    def skill_resource(name: str) -> str:
        paired = name.replace("-", "_")
        try:
            asset = load_tool_asset(paired)
        except AssetNotFound:
            asset = None
        if asset is not None and "mcp" not in asset["surfaces"]:
            raise ResourceError(
                f"skill asset {name} is not served here: it pairs with tool {paired}, "
                f"whose asset claims surfaces {asset['surfaces']}, not mcp"
            )
        try:
            return load_skill(name)
        except AssetNotFound:
            raise ResourceError(f"unknown skill asset: {name}") from None

    @server.resource("bantamkit://rubrics/{name}")
    def rubric_resource(name: str) -> str:
        path = assets_root() / "rubrics" / f"{name}.yaml"
        if not _stdlib312.path_is_file(path):
            raise ResourceError(f"unknown rubric asset: {name}")
        return path.read_text(encoding="utf-8")

    return server
