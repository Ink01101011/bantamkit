"""Modules come from the install, wherever bantamkit is started: no process it starts, and no
command it records, takes one from the working directory.

The folder here holds a module under every standard library name and every dependency's, each
leaving its name in a file when it is imported.
"""

import json
import os
import shlex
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
#: Read by `-m` before the package: the present commands, all with `-P`, take these from Python.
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
            env.update({"PYTHONPATH": str(SRC), "BANTAMKIT_UPDATE_CHECK": "off", **more})
            env.pop("PYTHONSAFEPATH", None)
            # the warnings it turns on import modules of their own
            env.pop("PYTHONWARNDEFAULTENCODING", None)
            given = {"cwd": self.folder, "env": env, "input": text.encode()}
            return subprocess.run(argv, **given, capture_output=True, timeout=120)

    return Bed()


def recorded():
    """Every command line of an interpreter that this package starts or records."""
    command, args, _ = hostinstall.command_to_record()
    return {
        "index": selfupdate.index_command(),
        "upgrade": selfupdate.upgrade_command("1.2.3"),
        "server entry": [command, *args],
        "hook entry": hostinstall._own_hook_command().split(" "),
        "update command": updatecheck.update_command().split(" "),
    }


@pytest.mark.parametrize(
    "name", ["index", "upgrade", "server entry", "hook entry", "update command"]
)
def test_every_command_line_leaves_the_working_directory_out(name):
    assert "-P" in recorded()[name][1:3]


@pytest.mark.parametrize("name", ["server entry", "hook entry"])
def test_what_a_host_starts_reads_no_module_path_of_the_environment(name):
    assert recorded()[name][:3] == [sys.executable, "-E", "-P"]


def test_where_only_the_environment_finds_the_package_the_command_says_so(bed, monkeypatch):
    monkeypatch.setattr(hostinstall, "_runs", lambda *_: False)
    monkeypatch.setattr(sys, "argv", ["-m"])
    command, args, note = hostinstall.command_to_record()
    assert [command, *args] == [sys.executable, "-P", "-m", "bantamkit.mcpserver"]
    assert "PYTHONPATH" in note and note.count("\n") == 1
    script = bed.home / "bantamkit-mcp"
    script.write_text("", encoding="utf-8")
    monkeypatch.setattr(sys, "argv", [str(script)])
    assert hostinstall.command_to_record() == (str(script.resolve()), [], note)


def test_a_command_is_tried_before_it_is_recorded(tmp_path):
    assert hostinstall._runs(*hostinstall.this_command())
    assert not hostinstall._runs(str(tmp_path / "none"), ["-E", "-m", "x"])
    assert not hostinstall._runs(sys.executable, ["-I", "-S", "-m", "x"])


def test_a_child_gets_the_absolute_entries_of_the_module_path_only(monkeypatch):
    for given, kept in (
        (f"{os.pathsep}/a{os.pathsep}.{os.pathsep}b/c{os.pathsep}/d", f"/a{os.pathsep}/d"),
        (".", None),
        ("", None),
    ):
        monkeypatch.setenv("PYTHONPATH", given)
        assert _launch.child_env().get("PYTHONPATH") == kept
    monkeypatch.delenv("PYTHONPATH")
    assert _launch.child_env() == dict(os.environ)


@pytest.mark.parametrize("path", ["", ".", f"{os.pathsep}/nothing", f"/nothing{os.pathsep}"])
def test_a_recorded_command_takes_no_module_by_a_relative_entry(bed, path):
    _store(bed.folder / ".bantamkit" / "memory", 120)
    folder, bed.folder = bed.folder, bed.home
    argv = [sys.executable, "-P", "-m", "bantamkit.mcpserver", "--install-hooks", "--yes"]
    assert bed.run(argv).returncode == 0
    written = json.loads((bed.home / ".claude" / "settings.json").read_text(encoding="utf-8"))
    command = shlex.split(written["hooks"]["Stop"][0]["hooks"][0]["command"])
    bed.folder = folder
    payload = {"session_id": "s", "cwd": str(bed.folder), "source": "startup"}
    save = {"hook_event_name": "PostToolUse", "tool_name": "mcp__bantamkit__memory_save"}
    for event in ({"hook_event_name": "SessionStart"}, save, {"hook_event_name": "Stop"}):
        done = bed.run(command, json.dumps({**payload, **event}), PYTHONPATH=path)
        assert done.returncode == 0, done.stderr
    assert bed.ran() == set()


def test_a_child_takes_no_module_by_a_relative_entry_its_parent_had(bed):
    """The parent is started where nothing is planted, the way a script entry starts."""
    _store(bed.folder / ".bantamkit" / "memory", 120)
    folder, bed.folder = bed.folder, bed.home
    code = "import os, sys; os.chdir(sys.argv.pop(1)); from bantamkit import hookadapter; "
    code += "hookadapter.run_hook()"
    payload = {"hook_event_name": "PostToolUse", "tool_name": "mcp__bantamkit__memory_save"}
    payload.update(session_id="s", cwd=str(folder))
    path = os.pathsep.join([str(SRC), "."])
    argv = [sys.executable, "-P", "-c", code, str(folder)]
    done = bed.run(argv, json.dumps(payload), PYTHONPATH=path)
    assert b"auto-compacted" in done.stdout, done.stderr
    assert bed.ran() == set()


def test_the_retention_child_leaves_the_working_directory_out(monkeypatch, tmp_path):
    seen = []
    (tmp_path / ".bantamkit").mkdir()
    monkeypatch.setenv("PYTHONPATH", ".")
    monkeypatch.setattr(subprocess, "Popen", lambda argv, **more: seen.extend([argv, more]))
    monkeypatch.setattr(retention, "enabled", lambda: True)
    assert retention.maybe_spawn(str(tmp_path), "/a") == "spawned"
    assert seen[0][1] == "-P"
    assert "PYTHONPATH" not in seen[1]["env"]


def _store(root, count):
    (root / "facts").mkdir(parents=True)
    for i in range(count):
        text = f"---\nname: f{i}\ndescription: {'w' * 200} {i}\ntype: project\n---\nbody\n"
        (root / "facts" / f"f{i}.md").write_text(text, encoding="utf-8")


def test_the_children_of_a_hook_run_the_installs_modules_only(bed):
    """The two a hook waits for, on stores that give them work: compaction and the dream."""
    _store(bed.folder / ".bantamkit" / "memory", 120)
    _store(bed.home / ".bantamkit" / "memory", 2)
    _, args, _ = hostinstall.command_to_record()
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
    _, args, _ = hostinstall.command_to_record()
    done = bed.run([sys.executable, *args, "--hook"], json.dumps(payload))
    assert done.returncode == 0
    assert bed.ran() == set()


def test_pip_is_the_installs(bed):
    dead = {"PIP_INDEX_URL": "http://127.0.0.1:9/", "PIP_NO_INPUT": "1"}
    done = bed.run(selfupdate.index_command(), **dead)
    assert b"No matching distribution found" in done.stderr
    assert bed.ran() == set()


@pytest.mark.skipif(sys.version_info < (3, 12), reason="its own `-m` imports more before us")
@pytest.mark.parametrize("module", ["bantamkit.mcpserver", "bantamkit.memory"])
def test_the_form_without_the_flag_takes_nothing_once_the_package_is_reached(bed, module):
    for name in (*BEFORE_US, "bantamkit"):
        (bed.folder / f"{name}.py").unlink()
    done = bed.run([sys.executable, "-m", module, "--help"])
    assert done.returncode == 0, done.stderr
    assert bed.ran() == set()


def test_another_program_run_by_m_keeps_its_path(bed, tmp_path):
    folder = tmp_path / "other"
    (folder / "tool").mkdir(parents=True)
    (folder / "tool" / "__init__.py").write_text("import bantamkit.memory\n", encoding="utf-8")
    main = "import sys\nprint(sys.path[0])\n"
    (folder / "tool" / "__main__.py").write_text(main, encoding="utf-8")
    bed.folder = folder
    done = bed.run([sys.executable, "-m", "tool"])
    assert Path(done.stdout.decode().strip()).samefile(folder)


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
    assert text.count(" -E -P -m bantamkit.mcpserver --hook") == 7
    assert "other --hook" in text


def test_every_earlier_form_is_replaced_and_none_is_left_beside_the_new_one(bed):
    older = [
        "/opt/tools/bin/bantamkit-mcp --hook",
        f"{Path(sys.executable).resolve()} -m bantamkit.mcpserver --hook",
        f"{Path(sys.executable).resolve()} -P -m bantamkit.mcpserver --hook",
    ]
    settings(bed.home, *older, "other --hook")
    argv = [sys.executable, "-P", "-m", "bantamkit.mcpserver", "--install-hooks", "--yes"]
    for _ in range(2):
        assert bed.run(argv).returncode == 0
    hooks = json.loads((bed.home / ".claude" / "settings.json").read_text(encoding="utf-8"))
    found = [h["command"] for blocks in hooks["hooks"].values() for b in blocks for h in b["hooks"]]
    assert len(found) == 8 and len(set(found)) == 2
    assert "other --hook" in found
