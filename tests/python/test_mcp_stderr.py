"""The server's own stderr, which a host may keep in its log, never holds text a caller sent."""

from __future__ import annotations

import json
import os
import subprocess
import sys

SECRET = "invented-secret-0123456789"


def test_no_argument_text_on_stderr(tmp_path):
    calls = [
        ("validate_json", {"output": "1", "schema": {"type": SECRET}}),
        ("validate_json", {"output": "1", "schema": {"required": [SECRET, SECRET]}}),
        ("memory_save", {"type": SECRET, "name": "a", "description": "d", "body": SECRET}),
        ("memory_recall", {"query": {"a": SECRET}}),
        ("memory_recall", {"query": "a", SECRET: 1}),
        (SECRET, {}),
    ]
    frames: list[dict] = [
        {
            "id": 0,
            "method": "initialize",
            "params": {
                "protocolVersion": "2025-06-18",
                "capabilities": {},
                "clientInfo": {"name": "t", "version": "1"},
            },
        },
        {"method": "notifications/initialized"},
    ]
    for n, (name, arguments) in enumerate(calls, 1):
        params = {"name": name, "arguments": arguments}
        frames.append({"id": n, "method": "tools/call", "params": params})
    uri = f"bantamkit://skills/{SECRET}"
    frames.append({"id": 90, "method": "resources/read", "params": {"uri": uri}})
    frames.append({"id": 91, "method": "prompts/get", "params": {"name": SECRET}})
    done = subprocess.run(
        [sys.executable, "-m", "bantamkit.mcpserver"],
        input="".join(json.dumps({"jsonrpc": "2.0", **frame}) + "\n" for frame in frames),
        capture_output=True,
        encoding="utf-8",
        cwd=tmp_path,
        env={**os.environ, "HOME": str(tmp_path)},
        timeout=60,
    )
    assert SECRET in done.stdout  # the caller itself is told
    assert SECRET not in done.stderr
    assert "validate_json" in done.stderr  # and who debugs still sees which tool failed
