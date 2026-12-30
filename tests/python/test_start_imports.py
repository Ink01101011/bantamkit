"""What `import bantamkit`, a hook and a server that starts load.

Imports are most of the time of a hook, which runs on every tool call. Each test starts one process,
lists the modules it holds at the end and names those it may not.
"""

from __future__ import annotations

import ast
import json
import os
import subprocess
import sys
import tomllib
from importlib.machinery import EXTENSION_SUFFIXES
from pathlib import Path

import pytest

SRC = Path(__file__).resolve().parents[1] / "src"
REPO = Path(__file__).resolve().parents[2]
NOT_FOR_A_HOOK = {"mcp", "httpx", "asyncio", "jsonschema", "pydantic", "anyio"}

AT_END = """
import atexit, sys
atexit.register(lambda: sys.stderr.write("\\nloaded: " + " ".join(sys.modules) + "\\n"))
"""


def run(code: str, stdin: str = "", home: Path | None = None, *argv: str) -> tuple[str, set[str]]:
    env = dict(os.environ, PYTHONPATH=str(SRC))
    if home is not None:
        env.update(HOME=str(home), USERPROFILE=str(home))
    done = subprocess.run(
        [sys.executable, "-c", AT_END + code, *argv],
        input=stdin,
        capture_output=True,
        text=True,
        encoding="utf-8",
        env=env,
        cwd=home,
    )
    assert done.returncode == 0, done.stderr
    return done.stdout, set(done.stderr.rpartition("\nloaded: ")[2].split())


def test_import_bantamkit_loads_only_the_path_guard_and_the_runtime():
    _, names = run("import bantamkit")
    ours = {name for name in names if name.startswith("bantamkit.")}
    expected = {"bantamkit._launch", "bantamkit._generated"}
    # a build compiled with mypyc puts its runtime right first; a pure one loads nothing for it
    if (SRC / "bantamkit" / "_generated" / f"errors{EXTENSION_SUFFIXES[0]}").exists():
        expected.add("bantamkit._compiled")
    assert ours == expected
    assert not names & NOT_FOR_A_HOOK


def test_every_public_name_is_there_when_asked_for():
    code = """
import bantamkit, types
for name in bantamkit.__all__:
    assert getattr(bantamkit, name) is not None, name
assert not isinstance(bantamkit.structured, types.ModuleType)
import bantamkit.structured
assert not isinstance(bantamkit.structured, types.ModuleType)
assert isinstance(bantamkit.memory, types.ModuleType)
from bantamkit import *
assert set(bantamkit.__all__) <= set(globals()) and set(bantamkit.__all__) <= set(dir(bantamkit))
"""
    run(code)


def test_an_unknown_name_is_an_attribute_error():
    import bantamkit

    with pytest.raises(AttributeError, match="no attribute 'nothing_of_the_kind'"):
        _ = bantamkit.nothing_of_the_kind


HOOK = """
import sys
import tomllib
from bantamkit.mcpserver import main
sys.argv = ["bantamkit-mcp", "--hook"]
sys.exit(main())
"""


@pytest.mark.parametrize(
    "payload",
    [
        {"hook_event_name": "PostToolUse", "tool_name": "Bash", "tool_input": {}},
        {"hook_event_name": "UserPromptSubmit", "prompt": "where is the list of tools made"},
        {"hook_event_name": "Stop"},
        {"hook_event_name": "SessionStart", "source": "startup"},
    ],
    ids=lambda payload: payload["hook_event_name"],
)
def test_a_hook_loads_no_server_and_no_client(payload, tmp_path):
    given = json.dumps({"session_id": "s", "cwd": str(tmp_path), **payload})
    _, names = run(HOOK, given, tmp_path)
    assert "bantamkit.hookadapter" in names
    assert not names & NOT_FOR_A_HOOK
    assert not {n for n in names if n.startswith("bantamkit._generated.workflow.")}


def test_a_server_starts_without_the_workflow_engine(tmp_path):
    code = """
import sys
import tomllib
from pathlib import Path
from bantamkit import mcpserver
from bantamkit.memory import Memory
mcpserver.build_server(Memory(store=Path(sys.argv[1])))
"""
    _, names = run(code, "", tmp_path, str(tmp_path / "store"))
    assert "bantamkit._mcp_runner" in names
    assert "bantamkit.workflowtools" not in names
    assert not {n for n in names if n.startswith("bantamkit._generated.ex_workflow")}


SERVE = """
import sys
import tomllib
from bantamkit.mcpserver import main
sys.argv = ["bantamkit-mcp", "--store", sys.argv[1]]
sys.exit(main())
"""


def test_a_server_that_starts_has_every_module_a_hook_loads_late(tmp_path):
    """An update may replace the files under it while it is open."""
    from bantamkit._generated._crabpot_adapters import LATE

    _, names = run(SERVE, "", tmp_path, str(tmp_path / "store"))
    assert not {f"bantamkit._generated.{name}" for name in LATE} - names


def test_every_function_that_loads_late_takes_its_module_from_the_list():
    """`LATE` is what a server loads at its start: an import of a function's own is not in it."""
    from bantamkit._generated._crabpot_adapters import LATE

    rows = tomllib.loads(
        (REPO / "tools" / "crabpot-bantamkit" / "crabpot.toml").read_text(encoding="utf-8")
    )["adapter"]
    late = {row["py_name"] for row in rows if row.get("module", "").endswith("/lazymodules.ts")}
    halves = ast.parse(
        (REPO / "tools" / "crabpot-bantamkit" / "adapters.py").read_text(encoding="utf-8")
    )
    asked = {}
    for node in halves.body:
        if isinstance(node, ast.FunctionDef) and node.name in late:
            inside = list(ast.walk(node))
            assert not [n for n in inside if isinstance(n, ast.Import | ast.ImportFrom)], node.name
            asked[node.name] = {
                n.args[0].value
                for n in inside
                if isinstance(n, ast.Call) and getattr(n.func, "id", "") == "_late"
            }
    assert set(asked) == late and all(asked.values()), asked
    assert set().union(*asked.values()) == set(LATE)
