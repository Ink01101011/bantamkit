"""The library section of the PyPI README: its example runs against a scripted endpoint on this
machine, and its table lists what `import bantamkit` gives."""

import json
import os
import re
import subprocess
import sys
import threading
import types
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import bantamkit

README = Path(__file__).resolve().parents[1] / "README.md"
ENDPOINT = "http://localhost:11434/v1"


def _section():
    text = README.read_text(encoding="utf-8")
    return text[text.index("## 🧩 Module API") : text.index("## 🧱 Under the hood")]


def _reply(**message):
    return {
        "choices": [{"message": {"role": "assistant", **message}, "finish_reason": "stop"}],
        "usage": {"prompt_tokens": 7, "completion_tokens": 3},
    }


def test_the_example_runs_as_it_is_written(tmp_path):
    function = {"name": "price_lookup", "arguments": '{"item": "widget"}'}
    answers = [
        _reply(content=None, tool_calls=[{"id": "c1", "type": "function", "function": function}]),
        _reply(content="A widget costs 25."),
        _reply(content='{"score": 10, "feedback": "done"}'),
    ]
    asked = []

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            asked.append(json.loads(self.rfile.read(int(self.headers["content-length"]))))
            body = json.dumps(answers.pop(0)).encode()
            self.send_response(200)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *_):
            pass

    example = re.search(r"```python\n(.*?)```", _section(), re.S).group(1)
    assert f'"{ENDPOINT}"' in example, "the example names the endpoint this test replaces"
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        url = f"http://127.0.0.1:{server.server_address[1]}/v1"
        script = tmp_path / "example.py"
        script.write_text(example.replace(ENDPOINT, url), encoding="utf-8")
        env = {
            **os.environ,
            "HOME": str(tmp_path),
            "USERPROFILE": str(tmp_path),
            "NO_PROXY": "127.0.0.1",
            "no_proxy": "127.0.0.1",
            # The package under test first, then what the caller's own path holds.
            "PYTHONPATH": os.pathsep.join(
                [str(Path(bantamkit.__file__).parents[1]), os.environ.get("PYTHONPATH", "")]
            ).rstrip(os.pathsep),
        }
        run = subprocess.run(
            [sys.executable, str(script)],
            cwd=tmp_path,
            env=env,
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=60,
        )
    finally:
        server.shutdown()
        server.server_close()
    assert run.returncode == 0, run.stderr
    assert run.stdout == "A widget costs 25. 20\n"  # the critic's call is not the agent's usage
    assert len(asked) == 3  # the call, the answer, the critic
    assert asked[1]["messages"][-1]["content"] == "widget price: 25"


def test_the_table_lists_what_the_package_binds():
    rows = [line for line in _section().splitlines() if line.startswith("| `bantamkit.")]
    listed = [name for row in rows for name in re.findall(r"`(\w+)`", row.split("|")[3])]
    bound = [
        name
        for name in dir(bantamkit)
        if not name.startswith("_") and not isinstance(getattr(bantamkit, name), types.ModuleType)
    ]
    assert sorted(listed) == sorted(bound)
