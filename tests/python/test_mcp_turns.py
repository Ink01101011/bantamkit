"""The calls of one client on one store are carried out in the order they came (`_mcp_runner.Turns`).

The real server gets all requests in one write. `runtime-ts/test/server.test.mjs` asks the port.
"""

import json
import os
import subprocess
import sys

import pytest

pytest.importorskip("mcp")

import anyio
from bantamkit._mcp_runner import _USES, MCP_TOOLS, Turns

INIT = {
    "id": "init",
    "method": "initialize",
    "params": {
        "protocolVersion": "2025-11-25",
        "capabilities": {},
        "clientInfo": {"name": "t", "version": "0"},
    },
}


def _answers(home, calls: list[tuple[str, dict]], *flags: str) -> list[str]:
    frames = [INIT, {"method": "notifications/initialized"}]
    for at, (name, arguments) in enumerate(calls):
        params = {"name": name, "arguments": arguments}
        frames.append({"id": at, "method": "tools/call", "params": params})
    data = b"".join(json.dumps({"jsonrpc": "2.0", **f}).encode() + b"\n" for f in frames)
    server = subprocess.run(  # noqa: PLW1510
        [sys.executable, "-m", "bantamkit.mcpserver", "--store", str(home / "store"), *flags],
        input=data, capture_output=True, cwd=home, timeout=60,
        env={**os.environ, "HOME": str(home), "USERPROFILE": str(home)},
    )  # fmt: skip
    got = {f["id"]: f for f in map(json.loads, server.stdout.splitlines())}
    return [got[at]["result"]["content"][0]["text"] for at in range(len(calls))]


def _save(name: str, at: int) -> tuple[str, dict]:
    body = f"revision number {at} " + "x" * (3000 if at % 3 == 0 else 10)
    return "memory_save", {
        "type": "project", "name": name, "description": f"topic {name}", "body": body,
    }  # fmt: skip


def test_the_last_of_many_saves_of_one_name_stays(tmp_path):
    names = ["amber", "birch"]
    replies = _answers(tmp_path, [_save(names[at % 2], at) for at in range(30)])
    assert all("saved" in reply or "updated" in reply for reply in replies), replies
    for name, last in (("amber", 28), ("birch", 29)):
        text = (tmp_path / "store" / "facts" / f"{name}.md").read_text(encoding="utf-8")
        assert f"revision number {last} " in text


def test_a_recall_finds_the_save_before_it_and_not_the_one_behind_it(tmp_path):
    calls = []
    for at in range(12):
        calls += [_save("amber", at), ("memory_recall", {"query": "topic amber"})]
    replies = _answers(tmp_path, calls)
    for at in range(12):
        assert f"revision number {at} " in replies[2 * at + 1]


def test_a_compact_archives_what_was_saved_before_it_only(tmp_path):
    archive = ("memory_compact", {"reserve": 10_000})
    words = ["amber", "birch", "dune", "elm", "fjord", "grove", "heath", "islet"]
    calls = [*(_save(word, at) for at, word in enumerate(words)), archive, _save("cedar", 9)]
    replies = _answers(tmp_path, calls, "--index-budget", "500")
    left = {p.stem for p in (tmp_path / "store" / "facts").glob("*.md")}
    away = {p.stem for p in (tmp_path / "store" / "archive").rglob("*.md")}
    assert away and "cedar" in left, replies
    assert len(left) + len(away) == 9


def test_every_tool_in_the_table_is_served():
    assert set(_USES) < set(MCP_TOOLS)


async def _until_all_wait() -> None:
    for _ in range(5):
        await anyio.lowlevel.checkpoint()


def test_readers_run_together_and_a_writer_alone():
    seen: list[str] = []

    async def call(turns: Turns, tool: str, label: str, go: anyio.Event) -> None:
        async with turns.turn(tool):
            seen.append(f"+{label}")
            await go.wait()
        seen.append(f"-{label}")

    async def main() -> None:
        turns, reads, writes = Turns(), anyio.Event(), anyio.Event()
        async with anyio.create_task_group() as group:
            group.start_soon(call, turns, "memory_recall", "r1", reads)
            group.start_soon(call, turns, "bantamkit_status", "r2", reads)
            group.start_soon(call, turns, "memory_save", "w", writes)
            group.start_soon(call, turns, "memory_recall", "r3", reads)
            group.start_soon(call, turns, "validate_json", "free", reads)
            group.start_soon(call, turns, "workflow_next", "job", reads)
            await _until_all_wait()
            assert seen == ["+r1", "+r2", "+free", "+job"]
            reads.set()
            await _until_all_wait()
            assert seen[-1] == "+w" and "+r3" not in seen
            writes.set()
        assert seen[-3:] == ["-w", "+r3", "-r3"]

    anyio.run(main)


def test_a_cancelled_call_gives_its_place_up():
    seen: list[str] = []

    async def main() -> None:
        turns, go = Turns(), anyio.Event()
        scopes = {}

        async def call(tool: str, label: str) -> None:
            with anyio.CancelScope() as scopes[label]:
                async with turns.turn(tool):
                    seen.append(label)
                    await go.wait()

        async with anyio.create_task_group() as group:
            for tool, label in (
                ("memory_recall", "r1"), ("memory_save", "w1"),
                ("memory_recall", "r2"), ("memory_save", "w2"),
            ):  # fmt: skip
                group.start_soon(call, tool, label)
            await _until_all_wait()
            assert seen == ["r1"]
            scopes["w1"].cancel()  # the reader behind it is free now, the writer is not
            await _until_all_wait()
            assert seen == ["r1", "r2"]
            scopes["r1"].cancel()
            await _until_all_wait()
            assert seen == ["r1", "r2"]
            go.set()
        assert seen == ["r1", "r2", "w2"]
        with anyio.fail_after(1):
            async with turns.turn("memory_save"):
                pass

    anyio.run(main)
