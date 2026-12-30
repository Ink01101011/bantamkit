"""Modules come from the install, wherever bantamkit is started: no process it starts, and no
command it records, takes one from the working directory.

The folder here holds a module under every standard library name and every dependency's, each
leaving its name in a file when it is imported.
"""

import json
import os
import subprocess
import sys
import sysconfig
from pathlib import Path

import pytest

from bantamkit import _launch, hookadapter, hostinstall, selfupdate, updatecheck
from bantamkit._generated import _crabpot_adapters, updatesignal

SRC = Path(__file__).resolve().parents[1] / "src"
OURS = ("bantamkit", "crabpot_runtime", "httpx", "mcp", "pip", "pydantic", "yaml")
MODULE = (
    "import os\nopen(os.environ['MARK'], 'a').write(__name__ + '\\n')\n"
    "raise ImportError(__name__)\n"
)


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
            # Python 3.11 warns, and imports what a warning needs, before this package is reached
            env.pop("PYTHONWARNDEFAULTENCODING", None)
            given = {"cwd": self.folder, "env": env, "input": text.encode()}
            return subprocess.run(argv, **given, capture_output=True, timeout=120)

    return Bed()


def recorded():
    """Every command line of an interpreter that this package starts or records."""
    platform = hookadapter._PLATFORM
    command, args = hostinstall.this_command()
    return {
        "compact": platform["compactCommand"],
        "dream": platform["dreamCommand"],
        "update probe": platform["update"]["probeCommand"](),
        "index": selfupdate.index_command(),
        "upgrade": selfupdate.upgrade_command("1.2.3"),
        "server entry": [command, *args],
        "hook entry": hostinstall._own_hook_command().split(" "),
        "update command": updatecheck.update_command().split(" "),
    }


@pytest.mark.parametrize("name", recorded())
def test_every_command_line_leaves_the_working_directory_out(name):
    assert "-P" in recorded()[name][1:3]


HERE = [os.pathsep + "/none", "/none" + os.pathsep, ".", os.pathsep.join(["/none", "", "sub"])]


@pytest.mark.parametrize("given", HERE)
def test_a_child_leaves_the_working_directory_out(monkeypatch, given):
    # platform-checked: the entries are POSIX ones, and Windows reads them as relative.
    seen = []

    class Child:
        returncode, stdout, stderr = 0, b"", b""

        def __init__(self, argv, **options):
            seen.append((argv, options["env"].get("PYTHONPATH")))

    monkeypatch.setenv("PYTHONPATH", given)
    monkeypatch.setattr(subprocess, "Popen", Child)
    monkeypatch.setattr(subprocess, "run", Child)
    assert _crabpot_adapters.spawn_retention_child("/a", "/b") is True
    hookadapter._run_child([sys.executable, "-P"], 1000)
    hookadapter._start_probe([sys.executable, "-P"])
    kept = "/none" if "/none" in given and os.name != "nt" else None
    assert [(argv[1], path) for argv, path in seen] == [("-P", kept)] * 3


@pytest.mark.parametrize("event", ["SessionStart", "UserPromptSubmit", "PreCompact", "Stop"])
def test_a_recorded_hook_runs_the_installs_modules_only(bed, event):
    payload = {"hook_event_name": event, "session_id": "s", "cwd": str(bed.folder)}
    payload.update(source="startup", prompt="deploy it", trigger="auto")
    command, args = hostinstall.this_command()
    done = bed.run([command, *args, "--hook"], json.dumps(payload))
    assert done.returncode == 0
    assert bed.ran() == set()


def _store(root, count):
    (root / "facts").mkdir(parents=True)
    for i in range(count):
        text = f"---\nname: f{i}\ndescription: {'w' * 200} {i}\ntype: project\n---\nbody\n"
        (root / "facts" / f"f{i}.md").write_text(text, encoding="utf-8")


@pytest.mark.parametrize(
    ("event", "tool", "action"),
    [("PostToolUse", "mcp__bantamkit__memory_save", "auto-compact"), ("Stop", "", "dream-preview")],
)
def test_the_child_a_hook_waits_for_runs_the_installs_modules_only(bed, event, tool, action):
    """On stores that give it work. The hook itself is started where nothing is planted and goes
    into the folder then, with a relative entry on its module path."""
    _store(bed.folder / ".bantamkit" / "memory", 120)
    _store(bed.home / ".bantamkit" / "memory", 2)
    folder, bed.folder = bed.folder, bed.home
    code = "import os, sys; os.chdir(sys.argv.pop(1)); from bantamkit import hookadapter; "
    code += "hookadapter.run_hook()"
    payload = {"hook_event_name": event, "tool_name": tool, "session_id": "s", "cwd": str(folder)}
    path = os.pathsep.join([str(SRC), "."])
    done = bed.run([sys.executable, "-P", "-c", code, folder], json.dumps(payload), PYTHONPATH=path)
    assert done.returncode == 0, done.stderr
    logs = [p.read_text(encoding="utf-8") for p in (bed.home / ".bantamkit").rglob("*.jsonl")]
    assert f'"{action}"' in "".join(logs)
    assert bed.ran() == set()


@pytest.fixture(scope="module")
def installed(tmp_path_factory):
    """An environment that has this package without PYTHONPATH."""
    folder = tmp_path_factory.mktemp("installed") / "venv"
    base = getattr(sys, "_base_executable", sys.executable)
    subprocess.run([base, "-m", "venv", "--without-pip", folder], check=True, timeout=120)
    python = folder / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    show = "import sysconfig; print(sysconfig.get_paths()['purelib'])"
    site = subprocess.run([python, "-c", show], check=True, capture_output=True, timeout=60)
    paths = f"{SRC}\n{sysconfig.get_paths()['purelib']}\n"
    (Path(site.stdout.decode().strip()) / "a.pth").write_text(paths, encoding="utf-8")
    return str(python)


@pytest.mark.parametrize("given", HERE)
def test_a_recorded_command_takes_nothing_from_pythonpath(bed, installed, given):
    alone = ["-E", "-P", "-m", "bantamkit.mcpserver"]
    at = {"PYTHONPATH": given}
    first = [installed, "-E", "-P", "-m", "bantamkit.mcpserver"]
    done = bed.run([*first, "--install", "cursor"], **at)
    assert done.returncode == 0, done.stderr
    assert b"note" not in done.stdout
    entry = json.loads((bed.home / ".cursor" / "mcp.json").read_text(encoding="utf-8"))
    entry = entry["mcpServers"]["bantamkit"]
    assert (entry["command"], entry["args"]) == (installed, alone)
    done = bed.run([*first, "--install-hooks", "--yes"], **at)
    assert done.returncode == 0, done.stderr
    text = (bed.home / ".claude" / "settings.json").read_text(encoding="utf-8")
    assert text.count(" -E -P -m bantamkit.mcpserver --hook") == 7

    payload = {"hook_event_name": "SessionStart", "session_id": "s", "cwd": str(bed.folder)}
    done = bed.run([entry["command"], *entry["args"], "--hook"], json.dumps(payload), **at)
    assert done.returncode == 0, done.stderr
    assert bed.ran() == set()


@pytest.mark.parametrize("form", ["-m", "-P -m", "script"])
def test_an_entry_of_an_earlier_form_is_replaced(bed, installed, form):
    script = Path(installed).with_name("bantamkit-mcp.exe" if os.name == "nt" else "bantamkit-mcp")
    old = [installed, *form.split(" "), "bantamkit.mcpserver"]
    if form == "script":
        old = [str(script.resolve())]
    config = bed.home / ".cursor" / "mcp.json"
    config.parent.mkdir()
    entry = {"command": old[0], "args": old[1:]}
    config.write_text(json.dumps({"mcpServers": {"bantamkit": entry}}), encoding="utf-8")
    line = " ".join(old) + " --hook"
    settings(bed.home, line, "other --hook")
    first = [installed, "-E", "-P", "-m", "bantamkit.mcpserver"]
    done = bed.run([*first, "--install", "cursor"])
    assert done.returncode == 0, done.stderr
    assert f"which ran {' '.join(old)}" in done.stdout.decode()
    entry = json.loads(config.read_text(encoding="utf-8"))["mcpServers"]["bantamkit"]
    assert entry["args"] == first[1:]
    done = bed.run([*first, "--install-hooks", "--yes"])
    assert done.returncode == 0, done.stderr
    text = (bed.home / ".claude" / "settings.json").read_text(encoding="utf-8")
    assert line not in text
    assert text.count("bantamkit.mcpserver --hook") == 7
    assert "other --hook" in text


def test_several_earlier_forms_leave_one_hook_command_and_a_second_run_adds_none(bed, installed):
    older = ["/opt/tools/bin/bantamkit-mcp --hook"]
    older += [f"{installed} {flags}-m bantamkit.mcpserver --hook" for flags in ("", "-P ")]
    settings(bed.home, *older, "other --hook")
    for _ in range(2):
        first = [installed, "-E", "-P", "-m", "bantamkit.mcpserver"]
        assert bed.run([*first, "--install-hooks", "--yes"]).returncode == 0
        text = (bed.home / ".claude" / "settings.json").read_text(encoding="utf-8")
        blocks = [b for of in json.loads(text)["hooks"].values() for b in of]
        found = [hook["command"] for block in blocks for hook in block["hooks"]]
        own = f"{installed} -E -P -m bantamkit.mcpserver --hook"
        assert sorted(found) == sorted([own] * 7 + ["other --hook"])


def test_an_install_that_needs_pythonpath_keeps_it_and_says_so(bed, tmp_path):
    folder = tmp_path / "bare"
    base = getattr(sys, "_base_executable", sys.executable)
    subprocess.run([base, "-m", "venv", "--without-pip", folder], check=True, timeout=120)
    python = str(folder / ("Scripts/python.exe" if os.name == "nt" else "bin/python"))
    path = os.pathsep.join([str(SRC), sysconfig.get_paths()["purelib"]])
    first = [python, "-P", "-m", "bantamkit.mcpserver", "--install", "cursor"]
    lines = bed.run(first, PYTHONPATH=path).stdout.decode().splitlines()
    assert f"  command: {python} -P -m bantamkit.mcpserver" in lines
    assert lines[-1] == f"  note   : {hostinstall._NOTE}"
    again = bed.run(first, PYTHONPATH=path).stdout.decode()
    assert "matches" in again and "note" not in again


def test_pip_is_the_installs(bed):
    dead = {"PIP_INDEX_URL": "http://127.0.0.1:9/", "PIP_NO_INPUT": "1"}
    done = bed.run(selfupdate.index_command(), **dead)
    assert b"No matching distribution found" in done.stderr
    assert bed.ran() == set()


@pytest.mark.parametrize("module", _launch.HOSTED)
def test_the_form_without_the_flag_takes_nothing_once_the_package_is_reached(bed, module, tmp_path):
    # what this Python's `-m` has imported when it reaches a package: only `-P` settles those
    folder, bed.folder = bed.folder, tmp_path / "probe"
    (bed.folder / "tool").mkdir(parents=True)
    show = "import sys\nprint(*{name.partition('.')[0] for name in sys.modules})\n"
    (bed.folder / "tool" / "__init__.py").write_text(show, encoding="utf-8")
    (bed.folder / "tool" / "__main__.py").write_text("", encoding="utf-8")
    before_us = bed.run([sys.executable, "-m", "tool"]).stdout.decode().split()
    assert "runpy" in before_us
    bed.folder = folder
    for name in (*before_us, "bantamkit"):
        (bed.folder / f"{name}.py").unlink(missing_ok=True)
    done = bed.run([sys.executable, "-m", module, "--help"])
    assert done.returncode == 0, done.stderr
    assert bed.ran() == set()


def test_with_the_flag_the_first_entry_stays():
    command = ["python", "-m", "bantamkit.memory"]
    assert _launch.holds_the_folder(["-m", "status"], command, False)
    assert not _launch.holds_the_folder(["-m", "status"], command, True)
    assert not _launch.holds_the_folder(["/a/__main__.py"], command, False)


def test_an_installer_searches_no_relative_place(monkeypatch):
    monkeypatch.setenv("PATH", os.pathsep.join([".", "", os.path.abspath("/usr/bin")]))
    show = [sys.executable, "-c", "import os; print(os.environ['PATH'], end='')"]
    assert selfupdate.run_installer(show) == (0, os.path.abspath("/usr/bin"))
    assert selfupdate.fetch_index(show) == os.path.abspath("/usr/bin")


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


@pytest.mark.skipif(sys.platform == "win32", reason="the launchers are sh scripts")
@pytest.mark.parametrize(
    "script", ["bantamkit-mcp", "bantamkit-mcp-node", "statusline/bantamkit-statusline.sh"]
)
def test_a_launcher_script_searches_no_relative_place(bed, script):
    for name in ("cat", "dirname", "git", "node", "python3"):
        program = bed.folder / name
        program.write_text('#!/bin/sh\necho x >> "$MARK"\nexit 1\n', encoding="utf-8")
        program.chmod(0o755)
    path = f".::{os.environ['PATH']}"
    bed.run([str(SRC.parents[1] / "tools" / script), "--which"], PATH=path)
    assert bed.ran() == set()


def settings(home, *commands):
    blocks = [{"hooks": [{"type": "command", "command": command}]} for command in commands]
    text = json.dumps({"hooks": {"SessionStart": blocks, "Stop": blocks[:1]}})
    (home / ".claude" / "settings.json").write_text(text, encoding="utf-8")


def test_older_hook_commands_are_named_and_replaced(bed):
    old = f"{sys.executable} -m bantamkit.mcpserver --hook"
    settings(bed.home, old, "other --hook", old)
    sentence = updatesignal.older_hooks(str(bed.home))
    assert "(3)" in sentence
    assert f"`{sys.executable} -E -P -m bantamkit.mcpserver --install-hooks`" in sentence
    started = {"hook_event_name": "SessionStart", "source": "startup", "session_id": "s"}
    payload = json.dumps(started)
    new = [sys.executable, "-P", "-m", "bantamkit.mcpserver"]
    shown = json.loads(bed.run([*new, "--hook"], payload).stdout)
    assert sentence in shown["hookSpecificOutput"]["additionalContext"]

    done = bed.run([*new, "--install-hooks", "--yes"])
    assert done.returncode == 0, done.stderr
    assert updatesignal.older_hooks(str(bed.home)) is None
    text = (bed.home / ".claude" / "settings.json").read_text(encoding="utf-8")
    assert old not in text
    assert text.count(" -P -m bantamkit.mcpserver --hook") == 7  # with `-E` before it or not
    assert "other --hook" in text


@pytest.mark.parametrize(
    "text", ["", "[]", "{", '{"hooks": 3}', '{"hooks": {"Stop": [{"hooks": 1}, 2]}}']
)
def test_settings_of_another_shape_have_no_older_hooks(bed, text):
    (bed.home / ".claude" / "settings.json").write_text(text, encoding="utf-8")
    assert updatesignal.older_hooks(str(bed.home)) is None
    (bed.home / ".claude" / "settings.json").unlink()
    assert updatesignal.older_hooks(str(bed.home)) is None
