"""A number that is not finite in a workflow argument (#375): Python answers as Node does.

`1e400` is valid JSON and reads as infinity; `NaN` and `Infinity` are read by both runtimes' wire
parsers too. The words are Node's (`runtime-ts/src/mcp/workflowtools.ts`).
"""

import json

import pytest

from bantamkit import workflowtools

STATE = ".workflow/jobs/none.json"
NOW = "2026-12-25T10:00:00.000Z"
SAID = "correct that, then call again"


def _usage(figure):
    return (
        f'{{"state": "{STATE}", "unit": "A", "verdict": "done", "handoff": {{"notes": "n"}}, '
        f'"usage": {{"model": "m", "basis": "actual", "tokens": {figure}}}}}'
    )


@pytest.mark.parametrize(
    ("figure", "shown"), [("1e400", "inf"), ("-1e400", "-inf"), ("NaN", "nan")]
)
def test_in_an_object(figure, shown, tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    answer = workflowtools.run_workflow_tool("workflow_complete", json.loads(_usage(figure)), NOW)
    assert answer == {
        "result": "error",
        "reason": f"usage.tokens: {shown} is not of type 'integer'; {SAID}",
    }


@pytest.mark.parametrize(
    ("tool", "arguments", "begins"),
    [
        (
            "workflow_draft",
            '{"job": {"id": "j", "goal": "g", "budget": {"tokens": 1e400}}}',
            "job.budget.tokens: inf",
        ),
        (
            "workflow_draft",
            '{"units": [{"id": "A", "title": "a", "estimate": {"tokens": NaN}}]}',
            "units.0.estimate.tokens: nan",
        ),
        ("workflow_plan", '{"state": 1e400}', "state: inf is not of type 'string'"),
        (
            "workflow_next",
            '{"state": "s", "units": ["A", 1e400]}',
            "units.1: inf is not of type 'string'",
        ),
        ("workflow_next", '{"state": "s", "max": NaN}', "max: nan is not of type 'integer'"),
        ("workflow_status", '{"search": [Infinity]}', "search: [inf] is not of type 'string'"),
    ],
)
def test_nested_and_for_each_tool(tool, arguments, begins, tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    answer = workflowtools.run_workflow_tool(tool, json.loads(arguments), NOW)
    assert answer["result"] == "error"
    assert answer["reason"].startswith(begins), answer
    assert answer["reason"].endswith(SAID)


def test_change_reaches_the_tool(tmp_path, monkeypatch):
    """`workflow_change` is checked by the tool itself: the figure gets as far as the job."""
    monkeypatch.chdir(tmp_path)
    arguments = json.loads(
        f'{{"state": "{STATE}", "op": "update", "args": {{"budget": {{"tokens": 1e400}}}}}}'
    )
    answer = workflowtools.run_workflow_tool("workflow_change", arguments, NOW)
    assert answer["result"] == "error"
    assert answer["reason"].startswith("no job at ")
