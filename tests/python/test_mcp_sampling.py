"""`sampling/createMessage` and the `prompts/get` it is sent for, on the real server over stdio
(J105-PT109). `runtime-ts/test/sampling.test.mjs` asks the port the same."""

import asyncio
import json
import os
import queue
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

pytest.importorskip("mcp")

from mcp import Client  # noqa: E402
from mcp.types import CreateMessageResult, TextContent  # noqa: E402
from test_skillinstall import NOW, record  # noqa: E402

from bantamkit import skillmine  # noqa: E402
from bantamkit.mcpserver import build_server  # noqa: E402
from bantamkit.memory import Memory  # noqa: E402

DRAFT = (
    "---\nname: wire-a\ndescription: Does wire-a. Use when wire-a is asked.\n---\n\n"
    "## When to use\n\nWhen asked.\n\n## Steps\n\n1. Do it [job1/U1].\n\n"
    "## Pitfalls\n\nNone.\n\n## Example\n\nx\n"
)
INIT = {
    "id": "init",
    "method": "initialize",
    "params": {
        "protocolVersion": "2025-11-25",
        "capabilities": {"sampling": {}},
        "clientInfo": {"name": "t", "version": "0"},
    },
}
APPROVE = {
    "id": "approve",
    "method": "prompts/get",
    "params": {
        "name": "skill_propose",
        "arguments": {"action": "approve", "target": "c-wire-a"},
    },
}


class Served:
    """A server that has just asked for a draft: its client, or the endpoint `llm`."""

    def __init__(self, home, llm=None):
        (home / ".bantamkit").mkdir(parents=True)
        (home / ".claude").mkdir()
        miner = {"error": None, "ms": 0, "pieces": {"session": 0, "shiftwork": 6}}
        clusters = [record("wire-a", ok_draft=False)]
        skillmine.write_proposals(
            home, {"clusters": clusters, "miner": miner, "ts": NOW, "version": 1}
        )
        self.state = home / ".bantamkit"
        self.skill = self.state / "skills" / "wire-a" / "SKILL.md"
        env = {**os.environ, "HOME": str(home), "USERPROFILE": str(home)}
        env.pop("BANTAMKIT_LLM_URL", None)
        if llm is not None:
            env |= {"BANTAMKIT_LLM_URL": llm, "BANTAMKIT_LLM_MODEL": "stub"}
        self.process = subprocess.Popen(
            [sys.executable, "-m", "bantamkit.mcpserver", "--store", str(home / "store")],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            env=env, cwd=home, text=True, encoding="utf-8",
        )  # fmt: skip
        self.frames: queue.Queue = queue.Queue()
        threading.Thread(target=self._read, daemon=True).start()
        capabilities = {"sampling": {}} if llm is None else {}
        self.send({**INIT, "params": {**INIT["params"], "capabilities": capabilities}})
        self.until(lambda frame: frame.get("id") == "init")
        self.send({"method": "notifications/initialized"})
        self.send(APPROVE)
        if llm is None:
            self.asked = self.until(lambda f: f.get("method") == "sampling/createMessage")["id"]

    def _read(self):
        for line in self.process.stdout:
            self.frames.put(json.loads(line))

    def send(self, message):
        self.process.stdin.write(json.dumps({"jsonrpc": "2.0", **message}) + "\n")
        self.process.stdin.flush()

    def until(self, fits):
        while True:
            frame = self.frames.get(timeout=30)
            if fits(frame):
                return frame

    def answer(self):
        content = {"type": "text", "text": DRAFT}
        result = {"content": content, "model": "m", "role": "assistant"}
        self.send({"id": self.asked, "result": result})

    def close(self):
        """The exit code and stderr once stdin is closed, and the frames nobody read."""
        self.process.stdin.close()
        self.process.stdin = None
        _out, err = self.process.communicate(timeout=30)
        return self.process.returncode, err, list(self.frames.queue)


@pytest.fixture
def served(tmp_path):
    server = Served(tmp_path / "home")
    yield server
    if server.process.poll() is None:
        server.process.kill()
        server.process.wait()


def test_a_cancelled_prompt_installs_nothing_when_the_answer_comes(served):
    served.send({"method": "notifications/cancelled", "params": {"requestId": "approve"}})
    withdrawn = served.until(lambda frame: frame.get("method") == "notifications/cancelled")
    assert withdrawn["params"] == {"requestId": served.asked, "reason": "caller cancelled"}
    served.answer()
    served.send({"id": "after", "method": "ping"})
    served.until(lambda frame: frame.get("id") == "after")
    assert served.close() == (0, "", [])
    assert not served.skill.exists()


def test_an_answer_installs_the_skill(served):
    """The other two tests see nothing installed; this one says that it would have been."""
    served.answer()
    text = served.until(lambda frame: frame.get("id") == "approve")
    assert text["result"]["messages"][0]["content"]["text"].startswith("installed skill wire-a at")
    assert served.skill.exists()


def test_a_host_that_closes_stdin_while_the_request_waits_ends_the_process(served):
    assert served.close() == (0, "", [])
    assert not served.skill.exists()


def test_an_answer_right_before_the_end_of_stdin_is_used(served):
    served.answer()
    served.process.stdin.close()
    text = served.until(lambda frame: frame.get("id") == "approve")
    assert text["result"]["messages"][0]["content"]["text"].startswith("installed skill wire-a at")
    assert served.process.wait(timeout=30) == 0


class Endpoint(ThreadingHTTPServer):
    """An endpoint that holds the draft it is asked for until `release` is set."""

    daemon_threads = True

    def __init__(self, status):
        super().__init__(("127.0.0.1", 0), _Draft)
        self.status, self.asked, self.release = status, threading.Event(), threading.Event()
        threading.Thread(target=self.serve_forever, daemon=True).start()


class _Draft(BaseHTTPRequestHandler):
    def do_POST(self):
        self.rfile.read(int(self.headers["Content-Length"]))
        self.server.asked.set()
        assert self.server.release.wait(timeout=30)
        message = {"role": "assistant", "content": DRAFT}
        answer = {"choices": [{"message": message}]} if self.server.status == 200 else {}
        body = json.dumps(answer).encode()
        self.send_response(self.server.status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass


@pytest.fixture
def drafting(tmp_path):
    made = []

    def start(status):
        endpoint = Endpoint(status)
        made.append((endpoint, None))
        server = Served(tmp_path / "home", f"http://127.0.0.1:{endpoint.server_port}/v1")
        made[-1] = (endpoint, server.process)
        assert endpoint.asked.wait(timeout=30)
        return endpoint, server

    yield start
    for endpoint, process in made:
        endpoint.release.set()
        if process is not None and process.poll() is None:
            process.kill()
            process.wait()
        endpoint.shutdown()
        endpoint.server_close()


@pytest.mark.parametrize("status", [200, 400])
def test_a_prompt_cancelled_while_the_endpoint_drafts_writes_nothing(drafting, status):
    endpoint, server = drafting(status)
    before = sorted(server.state.rglob("*"))
    server.send({"method": "notifications/cancelled", "params": {"requestId": "approve"}})
    server.send({"id": "after", "method": "ping"})
    server.until(lambda frame: frame.get("id") == "after")
    endpoint.release.set()
    # the process ends once the thread that drafts is done; the HTTP client logs to stderr
    code, _log, frames = server.close()
    assert (code, frames) == (0, [])
    assert sorted(server.state.rglob("*")) == before


def test_the_endpoint_s_draft_is_installed_when_nobody_cancels(drafting):
    endpoint, server = drafting(200)
    endpoint.release.set()
    text = server.until(lambda frame: frame.get("id") == "approve")
    assert text["result"]["messages"][0]["content"]["text"].startswith("installed skill wire-a at")
    assert server.skill.exists()


@pytest.mark.parametrize(("mode", "drafter"), [("legacy", "sampling"), ("auto", "host agent")])
def test_sampling_counts_only_where_the_client_can_be_asked(tmp_path, monkeypatch, mode, drafter):
    """A 2026-07-28 connection has no way back to its client, whatever the client declares."""
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("USERPROFILE", str(tmp_path))
    monkeypatch.delenv("BANTAMKIT_LLM_URL", raising=False)

    async def sample(context, params):
        content = TextContent(type="text", text="no draft")
        return CreateMessageResult(role="assistant", content=content, model="m")

    async def report():
        server = build_server(Memory(tmp_path / "store"))
        async with Client(server, mode=mode, sampling_callback=sample) as client:
            return (await client.call_tool("bantamkit_status", {})).content[0].text

    assert f"; drafter {drafter}" in asyncio.run(report())
