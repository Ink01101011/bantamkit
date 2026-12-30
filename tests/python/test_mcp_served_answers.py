"""What `mcpserver.build_server` answers, whole: the compiled parts joined behind the SDK.

The same requests go through a client to the server and to the hand-written one it replaced
(`reference_mcp_server.py`), each with its own store, home and event log.
"""

import asyncio
import json
import logging
import re
import threading

import pytest

pytest.importorskip("mcp")

from mcp import Client  # noqa: E402
from mcp.shared.exceptions import MCPError  # noqa: E402
from mcp.types import CreateMessageResult, TextContent  # noqa: E402
from reference_mcp_server import reference_server  # noqa: E402
from test_skillinstall import NOW, record  # noqa: E402

from bantamkit import _mcp_runner, _mcp_surface, mcpserver, skillmine  # noqa: E402
from bantamkit.eventlog import EventLog  # noqa: E402
from bantamkit.memory import Memory  # noqa: E402

STATE = ".workflow/jobs/j1.json"
FACT = {"type": "project", "name": "deploy", "description": "how we deploy ไทย", "body": "b"}
CALLS = [
    ("memory_save", FACT),
    ("memory_save", {**FACT, "name": "deploy-2"}),
    ("memory_save", {**FACT, "type": "bogus"}),
    ("memory_save", {**FACT, "links": '["deploy"]', "name": "linked", "description": "a link"}),
    ("memory_save", {"name": 5, "links": [1]}),
    ("memory_recall", {"query": "deploy", "k": "3"}),
    ("memory_recall", {"query": "deploy", "k": 1.5}),
    ("memory_recall", {}),
    ("memory_queries", {}),
    ("memory_queries", {"facts": [{"name": "deploy"}]}),
    ("memory_compact", {"reserve": -1}),
    ("memory_dream", {}),
    ("memory_dream", {"dry_run": "perhaps"}),
    ("validate_json", {"output": '{"a": 1.0}', "schema": {"type": "object"}}),
    ("validate_json", {"output": "{", "schema": '{"type": "object"}'}),
    ("validate_json", {"output": "{}", "schema": {"type": "nope"}}),
    ("work_plan", {"nodes": [{"id": "b", "depends_on": ["a"]}, {"id": "a", "priority": 1.5}]}),
    ("work_plan", {"nodes": [{"depends_on": []}]}),
    ("work_plan", {"nodes": [1]}),
    ("skill_audit", {"root": "."}),
    ("skill_audit", {"root": "missing", "usage": {"a.b": 1}}),
    ("skill_audit", {"root": ".", "budget": 2**60}),
    ("token_ledger", {"root": "."}),
    ("token_ledger", {"root": ""}),
    ("build_identity", {}),
    ("build_identity", {"detail": True}),
    ("bantamkit_status", {}),
    ("bantamkit_status", {"detail": True}),
    ("workflow_draft", {"job": {"id": "j1", "goal": "g"}, "units": [{"id": "A", "title": "a"}]}),
    ("workflow_draft", {"from": 5}),
    ("workflow_plan", {"state": STATE}),
    ("workflow_next", {"state": STATE, "max": 0}),
    ("workflow_complete", {"state": STATE}),
    ("workflow_status", {}),
    ("workflow_change", {"state": STATE, "op": "nope"}),
    ("bantamkit_read", {"path": "x"}),
    ("repo_map", {"root": "."}),
    ("nope", {}),
    # names the server no longer has
    ("shiftwork_clock_in", {"anything": [1.0]}),
    ("shiftwork_clock_out", {}),
    ("shiftwork_status", {}),
    ("shiftwork_plan", {"checkpoint": 5}),
    ("shiftwork_draft", {}),
]


@pytest.fixture
def places(tmp_path, monkeypatch):
    (tmp_path / "home").mkdir()
    (tmp_path / "cwd").mkdir()
    monkeypatch.setenv("HOME", str(tmp_path / "home"))
    monkeypatch.setenv("USERPROFILE", str(tmp_path / "home"))
    monkeypatch.chdir(tmp_path / "cwd")
    return tmp_path


def served(build, root, log=None):
    memory = Memory(root / "store", index_budget=1000)
    return build(memory, EventLog(log, clock=lambda: 0))


def ask(server, scenario, **options):
    async def session():
        async with Client(server, **options) as client:
            return await scenario(client)

    return asyncio.run(session())


def as_json(result):
    return result.model_dump_json(by_alias=True, exclude_unset=True)


async def every_call(client):
    return [as_json(await client.call_tool(name, given)) for name, given in CALLS]


def test_every_tool_answers_and_records_as_the_hand_written_server(places, monkeypatch):
    answers, records = {}, {}
    for side, build in (("old", reference_server), ("new", mcpserver.build_server)):
        root = places / side
        monkeypatch.setenv("HOME", str(root / "home"))
        monkeypatch.setenv("USERPROFILE", str(root / "home"))
        log = root / "log.jsonl"
        got = ask(served(build, root, log), every_call)
        # A store's ledgers are named by a digest of its path.
        answers[side] = [
            re.sub(r"\b[0-9a-f]{16}\b", "<store>", text.replace(str(root), "<root>"))
            for text in got
        ]
        records[side] = log.read_text(encoding="utf-8").splitlines()
    for (name, given), old, new in zip(CALLS, answers["old"], answers["new"], strict=True):
        assert new == old, (name, given)
    assert records["new"] == records["old"]
    assert {json.loads(line)["tool"] for line in records["new"]} >= {n for n, _ in CALLS[:26]}
    assert {name for name, _ in CALLS} > set(_mcp_runner.MCP_TOOLS)


async def every_list(client):
    lists = (client.list_tools, client.list_prompts, client.list_resources)
    return [as_json(await call()) for call in (*lists, client.list_resource_templates)]


def test_the_lists_are_those_of_the_hand_written_server(places):
    old, new = (
        [json.loads(text) for text in ask(served(build, places / side), every_list)]
        for side, build in (("old", reference_server), ("new", mcpserver.build_server))
    )
    assert new == old


def test_the_footer_is_on_the_answer_and_not_in_the_record(places, monkeypatch):
    monkeypatch.setattr(mcpserver, "degraded_notice", lambda conditions: "NOTICE")
    log = places / "log.jsonl"
    calls = [CALLS[0], CALLS[16], ("skill_audit", {"root": "."}), ("bantamkit_status", {})]

    async def scenario(client):
        return [await client.call_tool(name, given) for name, given in calls]

    text, plan, document, status = ask(
        served(mcpserver.build_server, places / "new", log), scenario
    )
    assert text.content[0].text.endswith("\n\nNOTICE")
    assert text.structured_content == {"result": text.content[0].text}
    assert json.loads(plan.content[0].text) == plan.structured_content
    assert plan.structured_content["bantamkit_degraded"] == "NOTICE"
    assert json.loads(document.content[0].text)["bantamkit_degraded"] == "NOTICE"
    assert "NOTICE" not in status.content[0].text
    assert "NOTICE" not in log.read_text(encoding="utf-8")


def test_a_handler_runs_off_the_event_loop(places, monkeypatch):
    seen = []
    server = served(mcpserver.build_server, places / "new")
    plan = server._run_tool
    server._run_tool = lambda *given: seen.append(threading.current_thread()) or plan(*given)
    ask(server, lambda client: client.call_tool("work_plan", {"nodes": []}))
    assert seen and seen[0] is not threading.main_thread()


def test_a_resource_is_read_off_the_event_loop(places, monkeypatch):
    seen = []
    read = _mcp_surface.read_resource
    monkeypatch.setattr(
        _mcp_surface,
        "read_resource",
        lambda uri: seen.append(threading.current_thread()) or read(uri),
    )
    server = served(mcpserver.build_server, places / "new")
    ask(server, lambda client: client.read_resource("bantamkit://skills/memory"))
    assert seen and seen[0] is not threading.main_thread()


def test_the_log_of_a_refused_argument_names_the_field_and_not_the_value(places, caplog):
    server = served(mcpserver.build_server, places / "new")
    given = {**FACT, "type": 5, "links": [{"token": "s3cret"}]}
    with caplog.at_level(logging.INFO):
        answer = ask(server, lambda client: client.call_tool("memory_save", given))
    assert answer.is_error and "s3cret" in answer.content[0].text
    assert "rejected arguments: ['links.0', 'type']" in caplog.text
    assert "s3cret" not in caplog.text


@pytest.mark.parametrize("declared", [True, False])
def test_only_a_client_that_declared_sampling_is_asked(places, declared):
    home = places / "home"
    (home / ".bantamkit").mkdir()
    skillmine.write_proposals(
        home,
        {
            "clusters": [record("wire-a", ok_draft=False)],
            "miner": {"error": None, "ms": 0, "pieces": {"session": 0, "shiftwork": 6}},
            "ts": NOW,
            "version": 1,
        },
    )
    asked = []

    async def sample(context, params):
        asked.append(params)
        content = TextContent(type="text", text="no draft")
        return CreateMessageResult(role="assistant", content=content, model="m")

    options = {"sampling_callback": sample} if declared else {}
    given = {"action": "approve", "target": "c-wire-a"}
    answers = [
        ask(
            served(build, places / side),
            lambda client: client.get_prompt("skill_propose", given),
            mode="legacy",
            **options,
        )
        for side, build in (("old", reference_server), ("new", mcpserver.build_server))
    ]
    old, new = (re.sub(r"\d{4}-\d\d-\d\dT[\d:.+Z-]+", "NOW", as_json(a)) for a in answers)
    assert json.loads(new) == json.loads(old)
    # The drafter may ask more than once; both servers ask alike.
    half = len(asked) // 2
    assert bool(asked) is declared
    assert asked[half:] == asked[:half]


def test_a_prompt_that_crashes_is_an_error_without_its_text(places, monkeypatch):
    def crash(*given, **more):
        raise RuntimeError("s3cret")

    monkeypatch.setattr(mcpserver, "status_report", crash)

    async def scenario(client):
        with pytest.raises(MCPError) as refused:
            await client.get_prompt("bantamkit_status")
        return refused.value.error.model_dump()

    for side, build in (("old", reference_server), ("new", mcpserver.build_server)):
        error = ask(served(build, places / side), scenario, mode="legacy")
        assert error["message"] == "Error rendering prompt bantamkit_status"
        assert error["code"] == 0
