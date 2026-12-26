"""The Python edge of the six workflow tools.

The handlers are `runtime-ts/src/mcp/tools/jobtools.ts`, compiled to `bantamkit/_generated/`, and
the tools are `runtime-ts/src/workflow/`, compiled to `bantamkit/_generated/workflow/`. This module
makes the table the handlers run the tools through, and turns Python values into tagged ones and
back. `runtime-ts/src/mcp/workflowtools.ts` is the Node half.

`mcpserver.build_server` imports this module, not `mcpserver` itself: a hook starts `mcpserver` too
and calls no workflow tool.
"""

from __future__ import annotations

from typing import Any

from crabpot_runtime import _JS_UNDEFINED

from ._generated._crabpot_adapters import _tagged, _untagged, wf_look_into, wf_total_memory
from ._generated.jobtools import RENAMED_TOOLS
from ._generated.jobtools import renamed_answer as _renamed_answer
from ._generated.jobtools import run_workflow_tool as _run_workflow_tool
from ._generated.workflow.change import workflow_change
from ._generated.workflow.cleanup import clean_up, sweep_trash
from ._generated.workflow.complete import workflow_complete
from ._generated.workflow.draft import workflow_draft
from ._generated.workflow.facts import measure
from ._generated.workflow.next import workflow_next
from ._generated.workflow.plan import absolute_of, workflow_plan
from ._generated.workflow.status import workflow_status

__all__ = ["RENAMED_TOOLS", "renamed_answer", "run_workflow_tool", "workflow_port"]


def workflow_port(now: str | None = None) -> dict[str, Any]:
    """The `WorkflowPort`. `now`, an ISO time, is for tests; a server leaves it to the clock."""
    at = _JS_UNDEFINED if now is None else now
    return {
        "draft": lambda given, machine, measured, _, problem_of: workflow_draft(
            given, machine, measured, at, problem_of
        ),
        "plan": lambda given, measured: workflow_plan(given, measured, at),
        "next": lambda given, measured, cleaner: workflow_next(given, measured, cleaner, at),
        "complete": lambda given, measured, cleaner: workflow_complete(
            given, measured, cleaner, at
        ),
        "status": lambda given, look_into: workflow_status(given, look_into, at),
        "change": lambda given, measured: workflow_change(given, measured, at),
        "measure": measure,
        "cleanUp": clean_up,
        "sweepTrash": sweep_trash,
        "totalMemory": wf_total_memory,
        "lookInto": wf_look_into,
        "absoluteOf": absolute_of,
    }


def renamed_answer(name: str) -> dict[str, Any]:
    """The one answer of an old name. It takes any arguments and writes nothing."""
    return _untagged(_renamed_answer(name))


def run_workflow_tool(name: str, arguments: dict[str, Any], now: str | None = None) -> dict:
    """One call: the bound arguments (an absent one is None) in, the tool's answer out."""
    return _untagged(_run_workflow_tool(name, _tagged(arguments)["v"], workflow_port(now)))
