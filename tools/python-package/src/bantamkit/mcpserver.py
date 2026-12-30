"""bantamkit as an MCP server: memory + validation over stdio, one instance per person."""

from __future__ import annotations

import os
import sys
from dataclasses import dataclass
from importlib import import_module
from pathlib import Path
from typing import Any

from bantamkit import _mcp_command
from bantamkit._generated import statuscore as _status_core
from bantamkit._generated import statusread as _status_read
from bantamkit._generated._crabpot_adapters import load_late
from bantamkit._generated.layers import grants_condition
from bantamkit.eventlog import EventLog
from bantamkit.memory import Memory

# The build identity lives in `_mcp_identity.py`; its names stay importable from here.
from ._mcp_identity import (  # noqa: F401
    INSTALL_SHAPES,
    SERVER_NAME,
    Install,
    _compiled_build,
    _derive_install,
    _install_once,
    _running_package_file,
    _Undetermined,
    _version,
    build_identity,
    current_install,
)

__all__ = [
    "Condition",
    "INSTALL_SHAPES",
    "Install",
    "SERVED_PROMPTS",
    "SERVED_RESOURCE_TEMPLATES",
    "SERVER_NAME",
    "STATUS_NAME",
    "STATUS_PROMPT_DESCRIPTION",
    "STATUS_PROMPT_TAIL",
    "STATUS_PROMPT_TITLE",
    "build_identity",
    "build_server",
    "current_install",
    "degraded_conditions",
    "degraded_notice",
    "main",
    "status_report",
]

#: Modules that only one flag or one tool needs, still names of this one.
_LATE = ("asyncio", "selfupdate")


def __getattr__(name: str) -> Any:
    if name in _LATE:
        return import_module(name if name == "asyncio" else f"bantamkit.{name}")
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")


_INSTALL_HINT = 'bantamkit-mcp needs the MCP extra: pip install "bantamkit[mcp]"'

# NO PYDANTIC VERSION IN A REFUSAL (job65/#185). The refusals of an argument are written by
# `runtime-ts/src/mcp/pyargs.ts`. What is left is a reply that pydantic cannot carry (a lone
# surrogate): its error ends with a link that names the pydantic pip resolved. pydantic-core reads
# this variable the first time it FORMATS an error, so it is set at import. Forced, not
# `setdefault`: an operator's own setting would change the text.
os.environ["PYDANTIC_ERRORS_INCLUDE_URL"] = "0"


# ---------------------------------------------------------------------------------------
# `bantamkit_status`, the degraded footer, and the conditions both are built from.
#
# WHY A TOOL RESULT AND NOT A NOTIFICATION, MEASURED BEFORE ANY OF THIS WAS WRITTEN.
# The request this answers is "let me SEE that the server is alive", and the obvious
# implementation — push a line at the host — does not exist. Claude Code's own binary
# carries the sentence `modern protocol revision with no unsolicited notification path`,
# and its proprietary `claude/channel` capability is gated six ways, one of which is
# `provider !== "firstParty"` — which rules out Copilot on its own. bantamkit's host log
# says the same thing from the running side: `"protocolEra":"modern"` in every
# `Connection established` record and ten `Channel notifications skipped: server did not
# declare claude/channel capability`. So the only surface every host is guaranteed to
# render is a TOOL RESULT, and that is what all three pieces here are.
#
# THE THREE PIECES AND WHO EACH ONE IS FOR:
#   * `bantamkit_status` — a tool. The MODEL can call it, so an agent mid-conversation can
#     answer "is this thing working" without the operator leaving the transcript.
#   * a same-named PROMPT — `prompts/list` was empty on both runtimes. A prompt is what a
#     PERSON invokes. The operator asking whether their server is alive is the person.
#   * the FOOTER — one line appended to the OTHER tools' results, and only when something
#     is wrong. Never on a healthy call: a footer on every result is noise, noise trains
#     the reader to stop reading, and the one time it matters it is then invisible.
#
# `docs/status.md` is the contract. Both runtimes emit these bytes.
# ---------------------------------------------------------------------------------------

# What the report, the footer and the conditions SAY is `runtime-ts/src/mcp/statuscore.ts`, and what
# they look at is `runtime-ts/src/mcp/statusread.ts`: one text for both runtimes, compiled. Here:
# what only this side holds (the bound memory, the log, the install), and the names the server and
# the tests read.

#: The tool AND the prompt answer to this one name.
STATUS_NAME: str = _status_core.STATUS_NAME
STATUS_PROMPT_TITLE: str = _status_core.STATUS_PROMPT_TITLE
STATUS_PROMPT_DESCRIPTION: str = _status_core.STATUS_PROMPT_DESCRIPTION
STATUS_PROMPT_TAIL: str = _status_core.STATUS_PROMPT_TAIL
SERVED_PROMPTS: int = _status_core.SERVED_PROMPTS
SERVED_RESOURCE_TEMPLATES: int = _status_core.SERVED_RESOURCE_TEMPLATES


@dataclass(frozen=True)
class Condition:
    """One thing that is wrong, carried in the two forms the two surfaces need.

    `key` is an ASCII token from a closed set, which is the ONLY form that may reach the
    event log (`docs/eventlog.md`'s metadata-only rule); nothing here writes one today,
    and the field exists so that a future record cannot be tempted to log the prose.
    `sentence` is what a person reads. It never carries a tool argument, a memory body, a
    validated output, or a grant NAME — a layer's KIND is reportable, its name is not.
    """

    key: str
    sentence: str


def _condition(found: dict[str, str] | None) -> Condition | None:
    return None if found is None else Condition(found["key"], found["sentence"])


def _as_dicts(conditions: list[Condition]) -> list[dict[str, str]]:
    return [{"key": c.key, "sentence": c.sentence} for c in conditions]


def _index_pressure_condition(memory: Memory) -> Condition | None:
    size = _status_read.index_size(str(memory.store.root))
    return _condition(_status_core.index_pressure_found(size, memory.store.index_budget))


def _install_source_condition(install: Install | None) -> Condition | None:
    gone = _status_read.gone_source(None if install is None else install.source)
    return _condition(_status_core.install_source_found(gone))


def _current_install_or_none() -> Install | None:
    """The shape, or nothing. A shape that could not be derived is a REPORTED gap.

    `build_identity` is where that gap is named, with its reason. It is not a degraded
    condition: an install this code cannot classify is not, on that evidence, an install
    that is broken, and a footer on every tool call saying otherwise would be the noise
    `degraded_notice` exists to avoid.
    """
    try:
        return current_install()
    except _Undetermined:
        return None


def _served(memory: Memory, log: EventLog) -> dict[str, Any]:
    """What the compiled half reads of this server."""
    install = _current_install_or_none()
    binding = memory._binding
    return {
        "root": str(memory.store.root),
        "indexBudget": memory.store.index_budget,
        "layers": [[label, str(store.root)] for label, store, _writable in memory._layers],
        "projectStore": None if binding is None else str(binding.path),
        "logEnabled": log.enabled,
        "logWriteFailed": log.write_failed,
        "source": None if install is None else install.source,
    }


def degraded_conditions(memory: Memory, log: EventLog) -> list[Condition]:
    """Everything wrong right now, worst first. Empty list means healthy. Runs on every tool
    call: `statusread.ts` says what that costs."""
    return [Condition(c["key"], c["sentence"]) for c in _status_read.degraded(_served(memory, log))]


def _grants_condition(memory: Memory) -> Condition | None:
    """The grants config beside the bound project store, read now, is refused (`reported`)."""
    binding = memory._binding
    return _condition(grants_condition(None if binding is None else str(binding.path)))


def _report_conditions(memory: Memory, log: EventLog) -> list[Condition]:
    """What `bantamkit_status` (tool and prompt) reports: `degraded_conditions` and what is
    looked at on demand only."""
    return [Condition(c["key"], c["sentence"]) for c in _status_read.reported(_served(memory, log))]


def _sampling_declared(ctx: Any) -> bool:
    """Whether the client of this request declared the `sampling` capability (R11) and can be
    asked. False for no context at all, so a handler called without a session never asks one."""
    try:
        caps = ctx.session.client_capabilities
        # The 2026-07-28 protocol has no back-channel for a server's own request: a client
        # that declared sampling there still cannot be asked, so it is not counted.
        reachable = getattr(ctx.session, "can_send_request", True)
    except Exception:  # noqa: BLE001 - no session, no capability
        return False
    return caps is not None and getattr(caps, "sampling", None) is not None and reachable is True


async def _sample(ctx: Any, system: str, user: str) -> str | None:
    """One `sampling/createMessage`: `DRAFT_SYSTEM` as the system prompt, the drafter's user
    message, `SAMPLING_MAX_TOKENS`. The answer's text, or None when it holds none (the
    drafter then counts sampling unreachable). The SDK marks sampling deprecated as of the
    2026-07-28 protocol; a client that declares it is still asked."""
    import warnings

    from mcp.types import SamplingMessage, TextContent

    from bantamkit import skillpropose

    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        result = await ctx.session.create_message(
            messages=[SamplingMessage(role="user", content=TextContent(type="text", text=user))],
            max_tokens=skillpropose.SAMPLING_MAX_TOKENS,
            system_prompt=system,
        )
    content = result.content
    return content.text if isinstance(content, TextContent) else None


def degraded_notice(conditions: list[Condition]) -> str:
    """The one line other tools' results carry when something is wrong. `""` when nothing is."""
    return _status_core.degraded_notice(_as_dicts(conditions))


def status_report(
    memory: Memory,
    log: EventLog,
    conditions: list[Condition],
    tools: int,
    prompts: int,
    templates: int,
    sampling: bool = False,
    *,
    detail: bool = False,
) -> str:
    """The whole answer `bantamkit_status` returns; the words and their order are `statusText`.

    This reads the server's state, in the order the lines are printed: `memory.repaired` is
    read after the storage block and before the ledger and queries lines. NO ARGUMENT VALUE
    CAN REACH THE REPORT: `detail` (job78) only chooses between two forms of the `logs:`
    lines.
    """
    # Here and not at the top: a hook starts this module too, and reports nothing.
    from bantamkit import replynative, skillmine, skillreport, updatecheck
    from bantamkit.memory import usage as memory_usage
    from bantamkit.storage import tiers as storage_tiers

    identity = build_identity()
    version = str(identity["version"])
    root = str(memory.store.root)
    facts = _status_read.fact_count(root)
    size = _status_read.index_size(root)
    # `updatecheck` opens one file and asks nobody anything; the name reached from the server is
    # `updatecheck`, never `selfupdate` (`test_selfupdate.py`).
    update = updatecheck.update_line(version)
    stored = storage_tiers.status_lines(
        memory, Path.home(), storage_tiers.current_cwd(), detail=detail
    )
    repaired = memory.repaired
    # `sampling` is the client's declared capability (#206 Task 11). The reply-native line is read
    # from the hook's state file, never from this process's env: they are spawned separately.
    last = [
        memory_usage.status_line(*memory.usage_census()),
        _queries_line(memory),
        skillreport.status_line(Path.home()),
        skillmine.status_line(Path.home(), sampling),
        replynative.status_line(Path.home()),
    ]
    return _status_core.status_text(
        {
            "version": version,
            "build": identity["build_id"],
            "tools": tools,
            "prompts": prompts,
            "templates": templates,
            "facts": facts,
            "indexSize": size,
            "indexBudget": str(memory.store.index_budget),
            "root": root,
            "logEnabled": log.enabled,
            "updateLine": update,
            "storageLines": stored,
            "repaired": repaired,
            "lastLines": last,
        },
        _as_dicts(conditions),
    )


def _queries_line(memory: Memory) -> str:
    """S10 `queries: <n> of <m> facts`, or S11 when the walk raises: one line never sinks a
    status report."""
    from bantamkit.memory import queries as memory_queries_mod

    try:
        return memory_queries_mod.status_line(*memory.queries_coverage())
    except Exception:  # noqa: BLE001 - a status report never raises over one line
        return _status_core.QUERIES_UNAVAILABLE


def _server_module() -> Any:
    """The module that holds the server, or None where the MCP extra is not installed. Only a
    process that serves asks: the SDK is most of what this package can load."""
    try:
        import anyio  # noqa: F401
        import mcp.server  # noqa: F401
        import pydantic_core  # noqa: F401
    except ImportError:  # surfaced as a clear SystemExit
        return None
    from . import _mcp_server

    return _mcp_server


def build_server(memory: Memory, log: EventLog | None = None) -> Any:
    """Assemble the MCP server around one Memory instance (the per-person state).

    `log` is the event-log sink (`docs/eventlog.md`), resolved from `BANTAMKIT_EVENT_LOG`
    when the caller does not supply one and DISABLED unless that variable asks for it.
    It is a parameter so that a test can inject a fixed clock and a scratch path; `buildServer`
    (`mcp/server.ts`) has the same seam.
    """
    module = _server_module()
    if module is None:
        raise SystemExit(_INSTALL_HINT)
    log = EventLog.from_env(memory.store.root) if log is None else log
    # This module as it runs: under `-m` its name is `__main__`.
    return module.Server(memory, log, sys.modules[__name__])


def _run_update() -> int:
    """`--update`, by the compiled walk (`selfupdate.run_update`): its exit code.

    THE SHAPE IS `current_install()`'S ANSWER AND NOT A SECOND DETECTOR. `_Undetermined`, a
    `pip install git+https://…` origin, already names the operator's next step, so it is quoted. The
    tree of a shape that records no origin is the running package's directory: where the code being
    executed lives, not a guess at a repo root.
    """
    from bantamkit import selfupdate, stdlib312

    def install() -> tuple[str, str | None] | str:
        try:
            found = current_install()
        except _Undetermined as exc:
            return str(exc)
        return found.shape, found.source

    return selfupdate.run_update(
        _mcp_command.out,
        _mcp_command.err,
        _version(),
        lambda: str(stdlib312.path_resolve(_running_package_file()).parent),
        install,
    )


def _serve(options: dict[str, Any]) -> None:
    """Serve over stdio until the client closes stdin."""
    import asyncio
    import gc

    load_late()  # before a client can speak: an update may replace this package while it is open
    server = build_server(_mcp_command.build_memory(options))
    # RETENTION (#204, J69-6), for a host with no hooks: the same detached daily child the
    # SessionStart hook starts, standing down when a hook wrote its log within the TTL.
    from bantamkit.storage.retention import maybe_spawn

    maybe_spawn(os.path.realpath(os.path.expanduser("~")), os.getcwd(), server=True)
    # `serve_stdio` is `server.run_stdio_async()` with the stdin reader wrapped so a
    # `tools/call` carrying a lone surrogate is ANSWERED by name instead of dropped by the
    # SDK's frame parser (job65/#160); see `bantamkit.mcpstdio`.
    from bantamkit.mcpstdio import serve_stdio  # imports the SDK, which the command has checked

    # What the start made lives until the end: a full collection over it (11 ms) would find nothing
    # and fall inside some call.
    gc.freeze()
    # A thread that still waits for a model's endpoint cannot be stopped, only left behind; what it
    # would write it writes at the end or not at all.
    asyncio.run(serve_stdio(server, leave=lambda: os._exit(0)))


def main() -> None:
    """Run the command line (`bantamkit._mcp_command`), and exit with its code."""
    code = _mcp_command.run(
        sys.argv[1:],
        cannot_serve=lambda: _INSTALL_HINT if _server_module() is None else None,
        update=_run_update,
        serve=_serve,
    )
    if code:
        raise SystemExit(code)


# `python -m bantamkit.mcpserver` is the invocation a host config reaches for when the
# console script is not on PATH. Without this guard the module imported fine, defined
# `main`, and exited 0 with nothing on either stream; the client saw CONNECTION_CLOSED,
# which names the symptom and not the cause. Measured 2026-08-21 before this line:
# `.venv/bin/python -m bantamkit.mcpserver` -> exit 0, stdout 0 bytes, stderr 0 bytes.
if __name__ == "__main__":
    main()
