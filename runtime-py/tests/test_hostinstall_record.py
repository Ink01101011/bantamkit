"""The whole installer over one scratch HOME, and the names of the module, as at 82fc1f3c.

82fc1f3c is the last commit with the hand-written `bantamkit/hostinstall.py` (#316 G9, J97-4). A
fixed workload is run in a scratch HOME (a stub `claude` first on PATH; nothing outside the
temporary directory is read or written); its answers, and the bytes it left there, are held to what
82fc1f3c answered (`data/82fc1f3c-hostinstall-workload.json`).

The JSON is recorded from the 82fc1f3c tree, not from this one, and checked by hand:

    PYTHONPATH=<82fc1f3c checkout>/runtime-py/src python runtime-py/tests/test_hostinstall_record.py OUT
"""

# ruff: noqa: E501
from __future__ import annotations

import datetime
import json
import os
import platform
import sys
import tempfile
from pathlib import Path

import pytest

from bantamkit import hostinstall as M
from bantamkit.storage import tiers as T

RECORD = Path(__file__).parent / "data" / "82fc1f3c-hostinstall-workload.json"

# The record is macOS's answers: the host paths under `Library/Application Support`, a `#!/bin/sh`
# stub `claude`, POSIX modes in the scratch HOME. On Linux the installer writes the same files under
# `.config` (`host_config_path` reads `platform.system()`), so the answers are read back in macOS's
# spelling there (`_scrub`) and held to the same record (J97-X, S6). Windows has neither the stub nor
# the modes, and spells its paths with `\`: not run there.
pytestmark = pytest.mark.skipif(
    sys.platform == "win32", reason="the record holds a POSIX stub `claude`, POSIX modes and paths"
)

#: Where `host_config_path` puts `copilot` and `claude-desktop` on Linux, and the record's (macOS's)
#: spelling of the same files.
_LINUX_TO_RECORDED = (
    (".config/Code/User/", "Library/Application Support/Code/User/"),
    (".config/Claude/", "Library/Application Support/Claude/"),
)

HOOKED = {
    "hooks": {
        "Stop": [
            {"hooks": [{"type": "command", "command": "other --x"}]},
            {"hooks": [{"type": "command", "command": "bantamkit-mcp --hook", "bantamkit": "hook"}]},
        ],
        "PreToolUse": [
            {"matcher": "Read", "hooks": [{"type": "command", "command": "x", "bantamkit": 1}, {"type": "command", "command": "keep"}]},
        ],
    },
    "theme": "dark",
}


def shape(value: object) -> object:
    if isinstance(value, BaseException):
        return {"raise": type(value).__name__, "msg": str(value)}
    if isinstance(value, Path):
        return ["Path", str(value)]
    if isinstance(value, (list, tuple)):
        return [type(value).__name__, [shape(v) for v in value]]
    if isinstance(value, dict):
        return {"dict": [[k, shape(v)] for k, v in value.items()]}
    return repr(value)


def call(fn, *args, **kw):  # type: ignore[no-untyped-def]
    try:
        return shape(fn(*args, **kw))
    except Exception as exc:  # noqa: BLE001
        return shape(exc)


def files(home: Path) -> object:
    """Every file under the scratch HOME: its text and mode."""
    out = []
    for p in sorted(home.rglob("*")):
        if p.is_file() and p.parent.name != "bin":
            out.append([str(p.relative_to(home)), p.read_text(encoding="utf-8", errors="replace"), oct(p.stat().st_mode & 0o777)])
    return out


def workload(root: Path) -> dict[str, object]:
    home = root / "home"
    out: dict[str, object] = {}
    out["paths"] = call(lambda: [M.host_config_path(h) for h in ("claude-desktop", "copilot", "cursor", "claude")])
    out["keys"] = call(lambda: [[M.config_key(h), M.entry_for(h, "c", ["a"])] for h in M.HOSTS])
    out["unknown host"] = call(M.install, "nope", "c", ["a"])
    out["claude"] = call(M.install, "claude", "/bin/bk", ["--x"])
    out["cursor fresh"] = call(M.install, "cursor", "/bin/bk", ["--x"])
    out["cursor again"] = call(M.install, "cursor", "/bin/bk", ["--x"])
    out["cursor conflict"] = call(M.install, "cursor", "/bin/bk", ["--y"])
    out["cursor force"] = call(M.install, "cursor", "/bin/bk", ["--y"], force=True)
    copilot = M.host_config_path("copilot")
    copilot.parent.mkdir(parents=True, exist_ok=True)
    copilot.write_text('{\n    "servers": {"other": {"command": "ไทย"}},\n    "z": 1\n}\n', encoding="utf-8")
    out["copilot existing"] = call(M.install, "copilot", "/bin/bk", [])
    desktop = M.host_config_path("claude-desktop")
    desktop.parent.mkdir(parents=True, exist_ok=True)
    desktop.write_text('{"mcpServers": {"x": {"n": NaN}}}', encoding="utf-8")
    out["desktop nan"] = call(M.install, "claude-desktop", "/bin/bk", [])
    desktop.write_text('{"mcpServers": [1]}', encoding="utf-8")
    out["desktop not object"] = call(M.install, "claude-desktop", "/bin/bk", [])
    desktop.write_text('{"mcpServers": {"x": "\\ud800"}}', encoding="utf-8")
    out["desktop surrogate"] = call(M.install, "claude-desktop", "/bin/bk", [])
    out["this command"] = call(M.this_command)
    out["hook command"] = call(M.hook_command, "/bin/bk", ["a b"])
    out["own hook command"] = call(M._own_hook_command)
    out["settings path"] = call(M.claude_settings_path)
    settings = M.claude_settings_path()
    settings.parent.mkdir(parents=True, exist_ok=True)
    settings.write_text(json.dumps(HOOKED, indent=2) + "\n", encoding="utf-8")
    out["tier hooked"] = call(T.hook_tier, str(home), str(root / "cwd"))
    out["has hooks"] = call(M.has_bantamkit_hooks, settings)
    data = M._read_config(settings)
    current = M._read_hooks(settings, data)
    out["read hooks"] = call(M._read_hooks, settings, data)
    out["is ours"] = call(lambda: [M._is_ours(e, "bantamkit-mcp --hook") for es in current.values() for e in es])
    out["without ours"] = call(lambda: [M._without_ours(e) for es in current.values() for e in es])
    out["planned add"] = call(M._planned_hooks, current, "CMD", remove=False, own="CMD")
    out["planned remove"] = call(M._planned_hooks, current, "", remove=True, own=None)
    out["without markers"] = call(M._without_markers, current)
    out["hook entry"] = call(M._hook_entry, "Read", "CMD")
    out["hook plan"] = call(M._hook_plan, settings, "CMD")
    out["removal plan"] = call(M._removal_plan, settings, ["Stop"], 2)
    out["consent"] = call(M._consent_unavailable, "--f", "verbs")
    out["install hooks no tty"] = call(M.install_hooks)
    told: list[str] = []
    out["install hooks declined"] = call(M.install_hooks, ask=lambda: False, tell=told.append)
    out["install hooks yes"] = call(M.install_hooks, yes=True, tell=told.append)
    out["install hooks again"] = call(M.install_hooks, yes=True, tell=told.append)
    out["tier installed"] = call(T.hook_tier, str(home), str(root / "cwd"))
    out["remove hooks no tty"] = call(M.remove_hooks)
    out["remove hooks asked"] = call(M.remove_hooks, ask=lambda: True, tell=told.append)
    out["remove hooks again"] = call(M.remove_hooks, yes=True)
    out["told"] = told
    out["tier removed"] = call(T.hook_tier, str(home), str(root / "cwd"))
    out["files"] = files(home)
    return out


def _scrub(value: object, root: Path) -> object:
    text = json.dumps(value, ensure_ascii=False)
    text = text.replace(str(root), "<ROOT>").replace(str(Path(sys.executable).resolve()), "<PY>")
    # The launcher `this_command` names from a virtual environment: its own interpreter since J97-L
    # (the base one, resolved, before), recorded as the same <PY>.
    text = text.replace(os.path.abspath(sys.executable), "<PY>")
    text = text.replace(datetime.date.today().isoformat(), "<TODAY>")
    if platform.system() == "Linux":
        for linux, recorded in _LINUX_TO_RECORDED:
            text = text.replace(linux, recorded)
    out = json.loads(text)
    if platform.system() == "Linux" and isinstance(out, dict) and isinstance(out.get("files"), list):
        # `files` is in path order, which the spelling moved: back in the order macOS's paths sort.
        out["files"] = sorted(out["files"], key=lambda entry: Path(entry[0]).parts)
    return out


def answers() -> object:
    """The workload's answers, in a fresh HOME."""
    with tempfile.TemporaryDirectory() as scratch:
        root = Path(scratch).resolve() / "r1"
        saved_env = {k: os.environ.get(k) for k in ("HOME", "PATH", "APPDATA", "USERPROFILE")}
        (root / "home" / "bin").mkdir(parents=True)
        (root / "cwd").mkdir()
        stub = root / "home" / "bin" / "claude"
        stub.write_text("#!/bin/sh\nexit 0\n", encoding="utf-8")
        stub.chmod(0o755)
        try:
            os.environ["HOME"] = os.environ["USERPROFILE"] = str(root / "home")
            os.environ["PATH"] = str(stub.parent) + os.pathsep + "/usr/bin:/bin"
            os.environ.pop("APPDATA", None)
            return _scrub(workload(root), root)
        finally:
            for key, value in saved_env.items():
                if value is None:
                    os.environ.pop(key, None)
                else:
                    os.environ[key] = value


def test_the_installer_answers_the_workload_as_at_82fc1f3c(monkeypatch) -> None:
    # What moved since: an interpreter is started with `-P`, and with `-E` where it finds this
    # package without PYTHONPATH (here it does not, and the report says so).
    monkeypatch.setattr(M, "_ALONE", {M._interpreter(): False})
    text = RECORD.read_text(encoding="utf-8")
    record = json.loads(text.replace("<PY> -m bantamkit.mcpserver", "<PY> -P -m bantamkit.mcpserver"))
    record["(none)"]["this command"][1][1][1].insert(0, "'-P'")
    report, restart = record["(none)"]["install hooks yes"], "\\nrestart Claude Code"
    assert report.count(restart) == 1
    noted = f"\\n  note   : {M._NOTE}{restart}"
    record["(none)"]["install hooks yes"] = report.replace(restart, noted)
    assert answers() == record["(none)"], "the workload's own answers moved"


# The public names (no leading underscore, not a module) the hand-written module had at 82fc1f3c,
# measured with vars(), less `date`, an import only the backup's name needed (`hostfile.ts` since
# J105-PT16).
BASE_PUBLIC = (
    "Callable ENTRY HOOK_EVENTS HOOK_MARKER_KEY HOOK_MARKER_VALUE HOOK_TIMEOUT HOSTS "
    "HookConsentUnavailable HookDeclined InstallError Path annotations claude_settings_path "
    "config_key entry_for has_bantamkit_hooks hook_command host_config_path install "
    "install_hooks remove_hooks this_command"
).split()

# The private names of the hand-written module that tests, `mcpserver` and `updatecheck` read. The host
# file's own helpers (`_backup`, `_dump_host_json`, `_write_target` and six more) went with J105-PT16:
# they are `_generated/hostfile.py`.
BASE_PRIVATE = (
    "_EVENT_NAMES _consent_unavailable _home _hook_entry _hook_plan _is_exactly_ours "
    "_is_legacy_ours _is_our_hook _is_ours _own_hook_command _planned_hooks _read_config "
    "_read_hooks _removal_plan _without_markers _without_ours _write_config _stdlib312"
).split()


def test_every_name_of_the_hand_written_module_is_still_there() -> None:
    import types

    public = sorted(
        n
        for n, v in vars(M).items()
        if not n.startswith("_") and not isinstance(v, types.ModuleType)
    )
    assert public == sorted(BASE_PUBLIC)
    assert all(hasattr(M, name) for name in BASE_PRIVATE)
    assert M.InstallError.__module__ == M.HookDeclined.__module__ == "bantamkit.hostinstall"


if __name__ == "__main__":
    Path(sys.argv[1]).write_text(
        json.dumps({"(none)": answers()}, indent=1, sort_keys=True, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
