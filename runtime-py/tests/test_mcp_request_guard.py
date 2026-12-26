"""job66/J66-4: what the reference refuses before a handler runs (#147, #178, #180).

The port was brought to these answers; the reference already gave them, from its SDK
(`mcp` 2.0.0's `ServerRunner._on_request` and resource manager). Pinned here so an SDK bump
that moves one of them fails on the Python side by name, not only as a difference in the
`j66-4:` block of `tools/conformance/suites/wire.mjs`.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import threading

from bantamkit._generated import lineage

INVALID = {"code": -32602, "message": "Invalid request parameters", "data": ""}
INIT = {
    "jsonrpc": "2.0",
    "id": 1,
    "method": "initialize",
    "params": {
        "protocolVersion": "2025-06-18",
        "capabilities": {},
        "clientInfo": {"name": "t", "version": "0"},
    },
}


def _rpc(id_: int, method: str, params: dict | None = None) -> dict:
    frame: dict = {"jsonrpc": "2.0", "id": id_, "method": method}
    if params is not None:
        frame["params"] = params
    return frame


def _answers(tmp_path, frames: list[dict]) -> dict[int, dict]:
    """Every answer by id, the frames written in ONE chunk after a fresh server started."""
    env = {**os.environ, "HOME": str(tmp_path), "USERPROFILE": str(tmp_path)}
    assert env["HOME"] == str(tmp_path)
    proc = subprocess.Popen(
        [sys.executable, "-m", "bantamkit.mcpserver", "--store", str(tmp_path / "store")],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env,
        text=True, encoding="utf-8",
    )
    assert proc.stdin is not None and proc.stdout is not None
    wanted = {f["id"] for f in frames if "id" in f}
    answers: dict[int, dict] = {}
    watchdog = threading.Timer(30, proc.kill)
    watchdog.start()
    proc.stdin.write("".join(json.dumps(f) + "\n" for f in frames))
    proc.stdin.flush()
    try:
        while not wanted <= answers.keys():
            line = proc.stdout.readline()
            if not line:
                break
            frame = json.loads(line)
            answers[frame["id"]] = frame
    finally:
        watchdog.cancel()
        proc.stdin.close()
        proc.wait(timeout=30)
    return answers


def test_178_only_ping_is_served_before_initialize(tmp_path):
    got = _answers(tmp_path, [
        _rpc(2, "tools/call", {"name": "work_plan", "arguments": {"nodes": []}}),
        _rpc(3, "tools/list"),
        _rpc(4, "resources/read", {"uri": "bantamkit://skills/memory"}),
        _rpc(5, "ping"),
    ])
    assert [got[i].get("error") for i in (2, 3, 4)] == [INVALID] * 3
    assert got[5]["result"] == {}


def test_147_params_the_schema_refuses_are_invalid_request_parameters(tmp_path):
    got = _answers(tmp_path, [
        INIT,
        {"jsonrpc": "2.0", "method": "notifications/initialized"},
        _rpc(2, "tools/call", {}),
        _rpc(3, "tools/call", {"name": "work_plan", "arguments": "notadict"}),
        _rpc(4, "resources/read", {}),
        _rpc(5, "ping", {"_meta": 5}),
        _rpc(6, "prompts/list", {"cursor": None}),
    ])
    assert [got[i].get("error") for i in (2, 3, 4, 5)] == [INVALID] * 4
    assert "result" in got[6], "a null optional field is the field left out"


def test_f23_what_lineage_decides_before_the_sdk(tmp_path):
    """`runtime-ts/src/mcp/lineage.ts`, which `request-guard.test.mjs` drives on the port."""
    init = {**INIT, "params": {**INIT["params"], "protocolVersion": "2024-10-07"}}
    call = {"name": "work_plan", "arguments": {"nodes": []}}
    got = _answers(tmp_path, [
        _rpc(2, "nosuch"),
        init,
        _rpc(3, "logging/setLevel", {"level": 5}),
        _rpc(4, "prompts/get", {"name": "skill_propose", "arguments": {"zz": "1", "extra": "x"}}),
        _rpc(5, "tools/call", {**call, "task": {"ttl": 5}}),
        _rpc(6, "tools/call", {**call, "task": {"ttl": "x"}}),
        _rpc(7, "tools/call", {**call, "requestState": {"a": "b"}}),
        _rpc(8, "tools/list"),
    ])
    assert got[2]["error"] == {"code": -32601, "message": "Method not found", "data": "nosuch"}
    assert got[3]["error"] == {
        "code": -32601, "message": "Method not found", "data": "logging/setLevel",
    }
    assert got[4]["error"] == {
        "code": -32602,
        "message": "Unknown argument for prompt skill_propose: extra, zz",
        "data": None,
    }
    assert [got[i]["result"]["isError"] for i in (5, 7)] == [False, False]
    assert got[6]["error"] == INVALID
    assert got[1]["result"]["protocolVersion"] == "2025-11-25"
    keys = ["capabilities", "instructions", "protocolVersion", "serverInfo"]
    assert list(got[1]["result"]) == keys
    assert all(list(tool) == sorted(tool) for tool in got[8]["result"]["tools"])


def test_f23_a_2026_client_is_still_served_by_the_sdk(tmp_path):
    """The guard stands aside on a connection the 2026-07-28 protocol opened."""
    meta = {
        "io.modelcontextprotocol/protocolVersion": "2026-07-28",
        "io.modelcontextprotocol/clientInfo": {"name": "t", "version": "0"},
        "io.modelcontextprotocol/clientCapabilities": {},
    }
    got = _answers(tmp_path, [
        _rpc(1, "server/discover", {"_meta": meta}),
        _rpc(2, "tools/list", {"_meta": meta}),
    ])
    assert got[1]["result"]["supportedVersions"] == ["2026-07-28"]
    assert got[2]["result"]["tools"]


def test_180_a_uri_no_template_takes_is_unknown_resource(tmp_path):
    uris = ["bantamkit://skills/..", "bantamkit://skills/memory?x=1", "bantamkit://skills/..%2F..%2Fpackage"]
    got = _answers(tmp_path, [
        INIT,
        {"jsonrpc": "2.0", "method": "notifications/initialized"},
        *(_rpc(10 + i, "resources/read", {"uri": uri}) for i, uri in enumerate(uris)),
        _rpc(20, "resources/read", {"uri": "bantamkit://skills/%6Demory"}),
    ])
    for i, uri in enumerate(uris):
        expected = {"code": -32602, "message": f"Unknown resource: {uri}", "data": {"uri": uri}}
        assert got[10 + i]["error"] == expected
    assert got[20]["result"]["contents"][0]["text"].startswith("# Memory")


def test_a_connection_that_opened_with_the_handshake_refuses_the_2026_envelope():
    """Asked of `lineage.ts` itself: over stdio the SDK refuses this one first, in these words."""
    envelope = {"_meta": {"io.modelcontextprotocol/protocolVersion": "2026-07-28"}}
    session = {"opened": False, "accepted": False}
    before = lineage.decide_request("nope", envelope, False, {}, session)
    assert before["error"]["message"] == "Method not found"
    assert lineage.decide_request("ping", None, False, {}, session)["act"] == "serve"
    after = lineage.decide_request("nope", envelope, False, {}, session)["error"]
    assert (after["code"], after["hasData"]) == (-32600, False)
    assert after["message"].startswith("this connection serves the handshake protocol era; ")


def test_the_refusals_of_a_prompt_and_of_a_resource_are_whole_frames(tmp_path):
    """`data` is on the frame although it is null, and an asset a template cannot read is an
    internal error (-32603), where a URI no template takes is invalid params."""
    got = _answers(tmp_path, [
        INIT,
        _rpc(2, "prompts/get", {"name": "nope"}),
        _rpc(3, "resources/read", {"uri": "bantamkit://skills/nope"}),
        _rpc(4, "resources/read", {"uri": "bantamkit://nope"}),
    ])
    assert got[2]["error"] == {"code": -32602, "message": "Unknown prompt: nope", "data": None}
    assert got[3]["error"] == {
        "code": -32603,
        "message": "unknown skill asset: nope",
        "data": {"uri": "bantamkit://skills/nope"},
    }
    assert got[4]["error"] == {
        "code": -32602,
        "message": "Unknown resource: bantamkit://nope",
        "data": {"uri": "bantamkit://nope"},
    }
