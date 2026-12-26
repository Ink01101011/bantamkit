"""The compiled prompts, resources and tool list against the hand-written ones
(`reference_mcp_server.py`). Both sides are compared as the JSON the wire carries, key order
included."""

import asyncio
import json
import re

import pytest

pytest.importorskip("mcp")

from mcp import Client  # noqa: E402
from mcp.shared.exceptions import MCPError  # noqa: E402
from mcp_types.methods import serialize_server_result  # noqa: E402
from reference_mcp_server import _from_manifest, reference_server  # noqa: E402

from bantamkit import _mcp_surface, mcpserver  # noqa: E402
from bantamkit.client import BantamError  # noqa: E402
from bantamkit.memory import Memory  # noqa: E402

STATUS = (
    mcpserver.STATUS_NAME,
    "bantamkit status",
    "Is bantamkit actually working? Inserts the running server's own status "
    "report — active or degraded, its version and build fingerprint, the memory "
    "store it is bound to, whether the event log is on, and every degraded "
    "condition in full. Invoke it when you want the server to answer for itself "
    "rather than ask a model to go and check.",
)

URIS = [
    "bantamkit://skills/memory",
    "bantamkit://skills/%6Demory",
    "bantamkit://skills/file-graph",
    "bantamkit://skills/file_graph",
    "bantamkit://skills/nope",
    "bantamkit://skills/",
    "bantamkit://skills/..",
    "bantamkit://skills/.",
    "bantamkit://skills/%2E%2E",
    "bantamkit://skills/..%2F..%2Fpackage",
    "bantamkit://skills/x%2F..%2Fmemory",
    "bantamkit://skills/.%2F..",
    "bantamkit://skills/%2Fetc%2Fpasswd",
    "bantamkit://skills/%5Cx",
    "bantamkit://skills/a%5C..%5C..%5Cb",
    "bantamkit://skills/C%3Ax",
    "bantamkit://skills/c:",
    "bantamkit://skills/a%00",
    "bantamkit://skills/a%0Ab",
    "bantamkit://skills/a b",
    "bantamkit://skills/%FF",
    "bantamkit://skills/%C3a%A9",
    "bantamkit://skills/%E0%B8%81",
    "bantamkit://skills/ไทย",
    "bantamkit://skills/%",
    "bantamkit://skills/%zz",
    # A decoded BOM stays: Node used to drop it and serve the `memory` skill.
    "bantamkit://skills/%EF%BB%BFmemory",
    "bantamkit://skills/memory?x=1",
    "bantamkit://skills/memory#frag",
    "bantamkit://skills/a/b",
    "bantamkit://skills/a,b",
    "bantamkit://skills/a&b",
    "bantamkit://skills/" + "a" * 300,
    "bantamkit://skills/" + "a" * 70_000,
    "bantamkit://rubrics/code-quality",
    "bantamkit://rubrics/x%2F..%2Fcode-quality",
    "bantamkit://rubrics/.%2Fcode-quality",
    "bantamkit://rubrics/nope",
    "bantamkit://rubrics/",
    "bantamkit://rubrics/..%2Fskills%2Fmemory",
    "bantamkit://rubrics/a%00",
    "bantamkit://rubrics/" + "a" * 300,
    "bantamkit://skills",
    "bantamkit://other/x",
    "BANTAMKIT://skills/memory",
    "file:///etc/passwd",
]


def wire(method, result):
    """`result` as the JSON text the server sends for `method`."""
    return json.dumps(serialize_server_result(method, "2025-06-18", result), ensure_ascii=False)


def dumped(model):
    """Without `_meta`, which the SDK's protocol layer adds after the handler answered."""
    data = model.model_dump(by_alias=True, mode="json", exclude_none=True)
    data.pop("_meta", None)
    return data


@pytest.fixture
def server(tmp_path, monkeypatch):
    home = tmp_path / "home"
    home.mkdir()
    cwd = tmp_path / "cwd"
    cwd.mkdir()
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.setenv("USERPROFILE", str(home))
    monkeypatch.chdir(cwd)
    memory = Memory(tmp_path / "store")
    return reference_server(memory)


def ask(server, call):
    """(`result`, None) or (None, the error as the edge words it)."""

    async def scenario():
        async with Client(server) as c:
            try:
                return await call(c), None
            except MCPError as e:
                return None, {"error": {"code": e.code, "message": e.message, "data": e.data}}

    return asyncio.run(scenario())


def test_tools_list_is_the_reference_text_with_its_key_order(server):
    listed, _ = ask(server, lambda c: c.list_tools())
    names = [tool.name for tool in listed.tools]
    ours = _mcp_surface.tool_list(names)
    # The wire serializer drops what its model has no field for, so the values are compared first.
    assert ours == dumped(listed)["tools"]
    assert wire("tools/list", {"tools": ours}) == wire("tools/list", dumped(listed))


def test_a_manifest_without_the_mcp_surface_is_refused_in_the_reference_words():
    with pytest.raises(BantamError) as reference:
        _from_manifest(lambda: None, "document_read")
    with pytest.raises(BantamError) as compiled:
        _mcp_surface.tool_list(["document_read"])
    assert str(compiled.value) == str(reference.value)


def test_prompts_list(server):
    listed, _ = ask(server, lambda c: c.list_prompts())
    ours = _mcp_surface.prompt_list(*STATUS)
    assert wire("prompts/list", ours) == wire("prompts/list", dumped(listed))


def test_resource_templates_list(server):
    listed, _ = ask(server, lambda c: c.list_resource_templates())
    method = "resources/templates/list"
    assert wire(method, _mcp_surface.resource_templates()) == wire(method, dumped(listed))


def compiled_prompt(name, arguments, report):
    return _mcp_surface.get_prompt(
        name,
        arguments,
        status_name=STATUS[0],
        status_title=STATUS[1],
        status_description=STATUS[2],
        status_tail=mcpserver.STATUS_PROMPT_TAIL,
        status_report=lambda: report,
    )


@pytest.mark.parametrize(
    "name, arguments",
    [
        (mcpserver.STATUS_NAME, {}),
        ("skill_audit", {}),
        ("skill_propose", {}),
        ("skill_propose", {"action": "list"}),
        ("skill_propose", {"action": "approve"}),
        ("skill_propose", {"action": "reject", "target": "no-such-id", "level": "user"}),
        ("skill_propose", {"action": "nope", "target": "{0}"}),
        ("nope", {}),
        ("", {}),
    ],
)
def test_prompts_get(server, name, arguments):
    got, refused = ask(server, lambda c: c.get_prompt(name, arguments))
    report = "no report"
    if name == mcpserver.STATUS_NAME:
        tail = "\n\n" + mcpserver.STATUS_PROMPT_TAIL
        report = got.messages[0].content.text.removesuffix(tail)
        assert "bantamkit" in report
    answer = compiled_prompt(name, arguments, report)
    if refused is not None:
        assert answer == refused
        return
    stamp = re.compile(r"\d{4}-\d\d-\d\dT[\d:.+Z-]+")
    text = wire("prompts/get", dumped(got))
    assert stamp.sub("NOW", wire("prompts/get", answer["result"])) == stamp.sub("NOW", text)


@pytest.mark.parametrize("uri", URIS, ids=lambda u: u[:60])
def test_resources_read(server, uri):
    got, refused = ask(server, lambda c: c.read_resource(uri))
    answer = _mcp_surface.read_resource(uri)
    if refused is not None:
        assert answer == refused
        return
    assert wire("resources/read", answer["result"]) == wire("resources/read", dumped(got))


def test_an_argument_a_prompt_does_not_declare_is_refused():
    """The stdio guard says this too; here it is said on a connection the guard stands aside for."""
    given = {"zz": "1", "action": "list", "extra": "x"}
    assert compiled_prompt("skill_propose", given, "")["error"] == {
        "code": -32602,
        "message": "Unknown argument for prompt skill_propose: extra, zz",
        "data": None,
    }
    assert compiled_prompt("skill_audit", {"q": ""}, "")["error"]["message"].endswith(": q")
