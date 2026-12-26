"""Modules come from the install, wherever bantamkit is started: no process it starts, and no
command it records, takes one from the working directory.

The folder here holds a module under every standard library name and every dependency's, each
leaving its name in a file when it is imported.
"""

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from bantamkit import _launch, hostinstall, selfupdate, updatecheck
from bantamkit.storage import retention

SRC = Path(__file__).resolve().parents[1] / "src"
OURS = ("bantamkit", "httpx", "mcp", "pip", "pydantic", "yaml")
MODULE = (
    "import os\nopen(os.environ['MARK'], 'a').write(__name__ + '\\n')\n"
    "raise ImportError(__name__)\n"
)
#: What `-m` itself imports before it reaches the package named: only `-P` settles those.
BEFORE_US = {"contextlib", "importlib", "types", "warnings"}


@pytest.fixture
def bed(tmp_path):
    folder = tmp_path / "folder"
    folder.mkdir()
    for name in {*sys.stdlib_module_names, *OURS} - {"os"}:
        (folder / f"{name}.py").write_text(MODULE, encoding="utf-8")
    (tmp_path / "home" / ".claude").mkdir(parents=True)

    class Bed:
        home = tmp_path / "home"
        mark = tmp_path / "ran"

        def __init__(self):
            self.folder = folder

        def ran(self):
            text = self.mark.read_text(encoding="utf-8") if self.mark.exists() else ""
            return set(text.split())

        def run(self, argv, text="", **more):
            home = str(self.home)
            env = {**os.environ, "HOME": home, "USERPROFILE": home, "MARK": str(self.mark)}
            env.update(PYTHONPATH=str(SRC), BANTAMKIT_UPDATE_CHECK="off", **more)
            env.pop("PYTHONSAFEPATH", None)
            given = {"cwd": self.folder, "env": env, "input": text.encode()}
            return subprocess.run(argv, **given, capture_output=True, timeout=120)

    return Bed()


def recorded():
    """Every command line of an interpreter that this package starts or records."""
    command, args = hostinstall.this_command()
    return {
        "index": selfupdate.index_command(),
        "upgrade": selfupdate.upgrade_command("1.2.3"),
        "server entry": [command, *args],
        "hook entry": hostinstall._own_hook_command().split(" "),
        "update command": updatecheck.update_command().split(" "),
    }


@pytest.mark.parametrize("name", recorded())
def test_every_command_line_leaves_the_working_directory_out(name):
    assert recorded()[name][1] == "-P"


def test_the_retention_child_leaves_the_working_directory_out(monkeypatch, tmp_path):
    seen = []
    (tmp_path / ".bantamkit").mkdir()
    monkeypatch.setattr(subprocess, "Popen", lambda argv, **_: seen.append(argv))
    monkeypatch.setattr(retention, "enabled", lambda: True)
    assert retention.maybe_spawn(str(tmp_path), "/a") == "spawned"
    assert seen[0][1] == "-P"


def _store(root, count):
    (root / "facts").mkdir(parents=True)
    for i in range(count):
        text = f"---\nname: f{i}\ndescription: {'w' * 200} {i}\ntype: project\n---\nbody\n"
        (root / "facts" / f"f{i}.md").write_text(text, encoding="utf-8")


def test_the_children_of_a_hook_run_the_installs_modules_only(bed):
    """The two a hook waits for, on stores that give them work: compaction and the dream."""
    _store(bed.folder / ".bantamkit" / "memory", 120)
    _store(bed.home / ".bantamkit" / "memory", 2)
    _, args = hostinstall.this_command()
    logs = []
    for event, more in (
        ("PostToolUse", {"tool_name": "mcp__bantamkit__memory_save", "tool_input": {}}),
        ("Stop", {}),
    ):
        payload = {"hook_event_name": event, "session_id": "s", "cwd": str(bed.folder), **more}
        assert bed.run([sys.executable, *args, "--hook"], json.dumps(payload)).returncode == 0
    for path in (bed.home / ".bantamkit").rglob("*.jsonl"):
        logs.append(path.read_text(encoding="utf-8"))
    assert '"auto-compact"' in "".join(logs) and '"dream-preview"' in "".join(logs)
    assert bed.ran() == set()


@pytest.mark.parametrize("event", ["SessionStart", "UserPromptSubmit", "PreCompact", "Stop"])
def test_a_recorded_hook_runs_the_installs_modules_only(bed, event):
    payload = {"hook_event_name": event, "session_id": "s", "cwd": str(bed.folder)}
    payload.update(source="startup", prompt="deploy it", trigger="auto")
    _, args = hostinstall.this_command()
    done = bed.run([sys.executable, *args, "--hook"], json.dumps(payload))
    assert done.returncode == 0
    assert bed.ran() == set()


def test_pip_is_the_installs(bed):
    dead = {"PIP_INDEX_URL": "http://127.0.0.1:9/", "PIP_NO_INPUT": "1"}
    done = bed.run(selfupdate.index_command(), **dead)
    assert b"No matching distribution found" in done.stderr
    assert bed.ran() == set()


@pytest.mark.parametrize("module", _launch.HOSTED)
def test_the_form_without_the_flag_takes_nothing_once_the_package_is_reached(bed, module):
    for name in (*BEFORE_US, "bantamkit"):
        (bed.folder / f"{name}.py").unlink()
    done = bed.run([sys.executable, "-m", module, "--help"])
    assert done.returncode == 0, done.stderr
    assert bed.ran() == set()


def test_with_the_flag_the_first_entry_stays():
    command = ["python", "-m", "bantamkit.memory"]
    assert _launch.holds_the_folder(["-m", "status"], command, False)
    assert not _launch.holds_the_folder(["-m", "status"], command, True)
    assert not _launch.holds_the_folder(["/a/__main__.py"], command, False)


def test_another_program_run_by_m_keeps_its_path(bed, tmp_path):
    folder = tmp_path / "other"
    (folder / "tool").mkdir(parents=True)
    (folder / "tool" / "__init__.py").write_text("import bantamkit.memory\n", encoding="utf-8")
    main = "import sys\nprint(sys.path[0])\n"
    (folder / "tool" / "__main__.py").write_text(main, encoding="utf-8")
    bed.folder = folder
    done = bed.run([sys.executable, "-m", "tool"])
    assert Path(done.stdout.decode().strip()).samefile(folder)


@pytest.mark.parametrize(
    ("argv", "named"),
    [
        (["python", "-m", "bantamkit.memory", "-m", "x"], "bantamkit.memory"),
        (["python", "-Bm", "a.b"], "a.b"),
        (["python", "-X", "dev", "-m", "a"], "a"),
        (["python", "-m"], None),
        (["python", "x.py"], None),
    ],
)
def test_the_module_a_command_line_names(argv, named):
    assert _launch.named_by_m(argv) == named


def settings(home, *commands):
    blocks = [{"hooks": [{"type": "command", "command": command}]} for command in commands]
    text = json.dumps({"hooks": {"SessionStart": blocks, "Stop": blocks[:1]}})
    (home / ".claude" / "settings.json").write_text(text, encoding="utf-8")


def test_a_hook_command_without_the_flag_is_replaced(bed):
    old = f"{sys.executable} -m bantamkit.mcpserver --hook"
    settings(bed.home, old, "other --hook", old)
    done = bed.run([sys.executable, "-P", "-m", "bantamkit.mcpserver", "--install-hooks", "--yes"])
    assert done.returncode == 0, done.stderr
    text = (bed.home / ".claude" / "settings.json").read_text(encoding="utf-8")
    assert old not in text
    assert text.count(" -P -m bantamkit.mcpserver --hook") == 7
    assert "other --hook" in text
