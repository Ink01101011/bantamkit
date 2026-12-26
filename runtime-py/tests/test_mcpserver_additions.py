"""What the owner of a server adds to it and takes from it (J105-PT109).

`build_server` is public and answers an `MCPServer`, so `add_tool`, `@server.tool()`,
`@server.prompt()`, `@server.resource()` and the removals work on it as the SDK documents them. The
same steps are taken on `reference_mcp_server.reference_server`, whose own tools are plain
registrations with the SDK, and a client must not be able to tell the two apart.
"""

import asyncio
import json
import logging

import pytest

pytest.importorskip("mcp")

from mcp import Client  # noqa: E402
from mcp.server.mcpserver import Context, MCPServer  # noqa: E402
from mcp.server.mcpserver.exceptions import ResourceError, ToolError  # noqa: E402
from mcp.shared.exceptions import MCPError  # noqa: E402
from pydantic import BaseModel  # noqa: E402
from reference_mcp_server import reference_server  # noqa: E402

from bantamkit.eventlog import EventLog  # noqa: E402
from bantamkit.mcpserver import build_server  # noqa: E402
from bantamkit.memory import Memory  # noqa: E402

FACT = {"type": "project", "name": "deploy", "description": "how we deploy", "body": "b"}


class Weather(BaseModel):
    city: str
    degrees: float


def add(server):
    """One of everything an owner registers."""

    def double(x: int) -> int:
        "twice x"
        return 2 * x

    server.add_tool(double, title="Double", meta={"team": "a"})

    @server.tool()
    async def weather(city: str, ctx: Context) -> Weather:
        listed = await ctx.mcp_server.list_tools()
        return Weather(city=city, degrees=float("weather" in [tool.name for tool in listed]))

    @server.tool(structured_output=False)
    def plain() -> str:
        return "text only"

    @server.tool()
    def refuses() -> str:
        raise ToolError("not today")

    @server.tool()
    def crashes() -> str:
        raise RuntimeError("s3cret")

    @server.tool()
    async def nested(ctx: Context) -> str:
        reply = await ctx.mcp_server.call_tool("memory_recall", {"query": "nothing"}, ctx)
        return f"own tool said: {reply.structured_content['result'][:20]}"

    @server.prompt(title="Greeting")
    def greet(name: str, tone: str = "warm") -> str:
        return f"{tone} hello {name}"

    @server.prompt()
    def breaks() -> str:
        raise RuntimeError("s3cret")

    @server.resource("notes://today")
    def today() -> str:
        return "a note"

    @server.resource("notes://{name}/raw", mime_type="application/octet-stream")
    def raw(name: str) -> bytes:
        if name == "none":
            raise ResourceError("no such note")
        return name.encode()


def take_over(server):
    """Names of bantamkit's: used a second time, taken away, and used again."""

    def memory_recall(query: str) -> str:
        return "mine"

    server.add_tool(memory_recall)  # the SDK keeps the first and warns
    server.remove_tool("memory_save")
    server.remove_tool("work_plan")

    @server.tool()
    def memory_save(note: str) -> str:
        return f"kept {note}"

    @server.prompt()
    def skill_propose() -> str:
        return "mine"

    server.remove_prompt("skill_audit")

    @server.resource("bantamkit://skills/memory")
    def memory_skill() -> str:
        return "my own memory skill"

    @server.resource("bantamkit://rubrics/{name}")
    def rubric(name: str) -> str:
        return f"my rubric {name}"

    @server.resource("bantamkit://skills/{+path}")
    def any_skill(path: str) -> str:
        return f"any {path}"


CALLS = [
    ("double", {"x": 4}),
    ("double", {"x": "four"}),
    ("double", {}),
    ("weather", {"city": "Chiang Mai"}),
    ("plain", {}),
    ("refuses", {}),
    ("crashes", {}),
    ("nested", {}),
    ("memory_recall", {"query": "nothing"}),
    ("memory_recall", {"q": "nothing"}),
    ("memory_save", FACT),
    ("memory_save", {"note": "this"}),
    ("work_plan", {"nodes": [{"id": "a"}]}),
    ("validate_json", {"output": "{}", "schema": {"type": "object"}}),
    ("nope", {}),
]
PROMPTS = [
    ("greet", {"name": "you"}),
    ("greet", {}),
    ("breaks", None),
    ("skill_propose", None),
    ("skill_propose", {"action": "reject", "target": "x"}),
    ("skill_audit", None),
    ("nope", None),
]
URIS = [
    "notes://today",
    "notes://a/raw",
    "notes://none/raw",
    "notes://nope",
    "bantamkit://skills/memory",
    "bantamkit://skills/nope",
    "bantamkit://skills/a/b",
    "bantamkit://skills/..%2F..%2Fx",
    "bantamkit://rubrics/code-quality",
    "bantamkit://other",
]


def as_json(result):
    return json.loads(result.model_dump_json(by_alias=True, exclude_unset=True))


async def answered(call):
    try:
        return as_json(await call)
    except MCPError as error:
        return error.error.model_dump()


async def everything(client):
    listed = (
        client.list_tools(),
        client.list_prompts(),
        client.list_resources(),
        client.list_resource_templates(),
    )
    seen = {f"list {at}": await answered(call) for at, call in enumerate(listed)}
    for name, given in CALLS:
        seen[f"call {name} {given}"] = await answered(client.call_tool(name, given))
    for name, given in PROMPTS:
        seen[f"prompt {name} {given}"] = await answered(client.get_prompt(name, given))
    for uri in URIS:
        seen[f"read {uri}"] = await answered(client.read_resource(uri))
    return seen


@pytest.fixture
def places(tmp_path, monkeypatch):
    (tmp_path / "home").mkdir()
    (tmp_path / "cwd").mkdir()
    monkeypatch.setenv("HOME", str(tmp_path / "home"))
    monkeypatch.setenv("USERPROFILE", str(tmp_path / "home"))
    monkeypatch.chdir(tmp_path / "cwd")
    return tmp_path


def plain_sdk(memory, log):
    """`reference_server`, less its rule that only its own three prompts exist: with that rule a
    prompt an owner added was listed and then refused, and one they removed crashed. What stays of
    it is the refusal of a name nobody registered (#198), which the SDK answers with code 0."""
    server = reference_server(memory, log)

    async def get_prompt(name, arguments=None, context=None):
        if name not in [prompt.name for prompt in await server.list_prompts()]:
            raise MCPError(-32602, f"Unknown prompt: {name}", None)
        return await MCPServer.get_prompt(server, name, arguments, context)

    server.get_prompt = get_prompt
    return server


def served(build, root):
    return build(Memory(root / "store"), EventLog(None))


def session(server, scenario, mode="auto"):
    async def run():
        async with Client(server, mode=mode) as client:
            return await scenario(client)

    return asyncio.run(run())


@pytest.mark.parametrize("mode", ["legacy", "auto"])
@pytest.mark.parametrize("started", [False, True], ids=["before the start", "after the start"])
@pytest.mark.parametrize("changes", [[add], [add, take_over]], ids=["added", "taken over"])
def test_a_server_that_was_changed_answers_as_the_sdks(places, changes, started, mode):
    seen = {}
    for side, build in (("sdk", plain_sdk), ("ours", build_server)):
        server = served(build, places / side)

        async def scenario(client, server=server):
            if started:
                await everything(client)
                for change in changes:
                    change(server)
            return await everything(client)

        if not started:
            for change in changes:
                change(server)
        text = json.dumps(session(server, scenario, mode), ensure_ascii=False)
        seen[side] = json.loads(text.replace(str(places / side), "<root>"))
    for asked, answer in seen["sdk"].items():
        assert seen["ours"][asked] == answer, asked
    # The comparison is of a server that has the additions, not of two that lost them.
    assert seen["ours"]["call double {'x': 4}"]["structuredContent"] == {"result": 8}
    assert seen["ours"]["read notes://today"]["contents"][0]["text"] == "a note"
    said = seen["ours"]["prompt greet {'name': 'you'}"]["messages"][0]["content"]["text"]
    assert said == "warm hello you"


def test_a_name_used_twice_keeps_the_first_and_is_logged(places, caplog):
    server = served(build_server, places)
    with caplog.at_level(logging.WARNING):
        take_over(server)
    assert "Tool already exists: memory_recall" in caplog.text
    assert "Prompt already exists: skill_propose" in caplog.text


def test_removing_what_is_not_there_is_the_sdks_refusal(places):
    server = served(build_server, places)
    server.remove_tool("memory_save")
    with pytest.raises(ToolError, match="^Unknown tool: memory_save$"):
        server.remove_tool("memory_save")
    server.remove_prompt("skill_audit")
    with pytest.raises(ValueError, match="^Unknown prompt: skill_audit$"):
        server.remove_prompt("skill_audit")


def test_the_status_counts_what_the_server_lists(places):
    server = served(build_server, places)

    async def scenario(client):
        report = (await client.call_tool("bantamkit_status", {})).content[0].text
        tools = len((await client.list_tools()).tools)
        prompts = len((await client.list_prompts()).prompts)
        templates = len((await client.list_resource_templates()).resource_templates)
        return report, f"{tools} tools, {prompts} prompts, {templates} resource templates"

    before, counted = session(server, scenario)
    assert counted in before
    add(server)
    server.remove_tool("memory_save")
    after, recounted = session(server, scenario)
    assert recounted in after and recounted != counted


def test_two_servers_do_not_share_what_was_added(places):
    one, two = served(build_server, places / "one"), served(build_server, places / "two")
    add(one)
    names = [tool.name for tool in asyncio.run(two.list_tools())]
    assert "double" not in names and "memory_save" in names
