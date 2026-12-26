"""The Python edge of the MCP server's surface besides tool calls.

The tool list, the three prompts, the two resource templates and their readers are
`runtime-ts/src/mcp/mcpsurface.ts`, compiled to `bantamkit/_generated/mcpsurface.py`. This module
gives the compiled code what only this runtime knows: the status prompt's words and report, home,
folder, clock and the sampler. It does not import `mcpserver`, which hands the status in.

Every request answers a plain dict: `{"result": ...}`, or `{"error": {"code", "message", "data"}}`
for the caller to raise as an `MCPError`.

The SDK's `ResourceManager` says which template takes a URI, ours or one that the owner of a server
added, and `read_resource` matches again for ours, as it does on Node; `test_mcp_surface.py` holds
the two matchings equal.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable
from pathlib import Path
from typing import Any

from . import assets, skillpropose
from ._generated import lineage as _lineage
from ._generated import mcpsurface as _g
from .storage import tiers as storage_tiers
from .storage.retention import now_stamp

__all__ = [
    "get_prompt",
    "prompt_list",
    "read_resource",
    "resource_templates",
    "tool_list",
]


def tool_list(names: Iterable[str]) -> list[dict[str, Any]]:
    """The advertisements of the served tools, in the order given, out of their manifests."""
    with assets._cpython_errors():
        return [assets._python(_g.from_manifest(name)) for name in names]


def _words(name: str, title: str, description: str) -> dict[str, str]:
    return {"name": name, "title": title, "description": description}


def prompt_list(status_name: str, status_title: str, status_description: str) -> dict[str, Any]:
    return _g.prompt_list(_words(status_name, status_title, status_description))


def get_prompt(
    name: str,
    arguments: dict[str, str] | None,
    *,
    status_name: str,
    status_title: str,
    status_description: str,
    status_tail: str,
    status_report: Callable[[], str],
    sampler: skillpropose.Sampler | None = None,
    stopped: skillpropose.Stopped | None = None,
) -> dict[str, Any]:
    """One `prompts/get`. `sampler` is None when the client did not declare sampling; it is
    synchronous, so a server calls this in a worker thread for `skill_propose`. `stopped` is
    `skillpropose.render`'s."""

    def home() -> str:
        return str(Path.home())

    def propose(action: str | None, target: str | None, level: str | None) -> str:
        cwd = storage_tiers.current_cwd()
        now = now_stamp()
        return skillpropose.render(action, target, level, home(), cwd, now, sampler, stopped)

    host = {
        "status": _words(status_name, status_title, status_description),
        "statusTail": status_tail,
        "statusReport": status_report,
        "home": home,
        "cwd": storage_tiers.current_cwd,
        "now": now_stamp,
        "propose": propose,
    }
    given = arguments or {}
    # The guard of `mcpstdio` asked this already, but it stands aside for a 2026-07-28 connection.
    listed = prompt_list(status_name, status_title, status_description)["prompts"]
    known = {prompt["name"]: [a["name"] for a in prompt["arguments"]] for prompt in listed}
    decision = _lineage.decide_request(
        "prompts/get",
        {"name": name, "arguments": given},
        False,
        known,
        {"opened": True, "accepted": True},
    )
    if decision["act"] == "refuse":
        return {"error": {key: decision["error"][key] for key in ("code", "message", "data")}}
    action, target, level = (given.get(key) for key in ("action", "target", "level"))
    with assets._cpython_errors():
        return _g.get_prompt(name, action, target, level, host)


def resource_templates() -> dict[str, Any]:
    return _g.resource_templates()


def read_resource(uri: str) -> dict[str, Any]:
    return _g.read_resource(uri)
