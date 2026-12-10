"""A name rebound on the `hostinstall` shim reaches the installer as it reached the hand-written
module (#316 G9, J97-4).

Every module-level name of the hand-written `bantamkit/hostinstall.py` (82fc1f3c, the last commit
before G9 generated it) that one of its functions read at call time is rebound here one at a time,
and a fixed workload is run under it in a scratch HOME (a stub `claude` first on PATH; nothing
outside the temporary directory is read or written). The answers, and the bytes each run left in
the scratch HOME, are held to what 82fc1f3c answered under the same rebinding
(`data/rebinds/82fc1f3c-hostinstall.json`: the workload's answers, and for each name only the
entries the rebinding changed there). The method is `test_shim_rebinds_mcpreport.py`'s (J97-3).
Library names (`json`, `os`, `shutil`, `subprocess`, `_stdlib312`, ...) are not rebound, as there.

The JSON is recorded from the 82fc1f3c tree, not from this one:

    PYTHONPATH=<82fc1f3c checkout>/runtime-py/src python runtime-py/tests/test_shim_rebinds_hostinstall.py OUT

and the record is checked by hand against the rebinding before it is committed. Recording is a
separate command and never a mode of this test.
"""

# ruff: noqa: E501  (one rebinding per line, kept whole to be read as a table)
from __future__ import annotations

import datetime
import json
import os
import platform
import re
import sys
import tempfile
from pathlib import Path

import pytest

from bantamkit import hostinstall as M
from bantamkit.storage import tiers as T

RECORD = Path(__file__).parent / "data" / "rebinds" / "82fc1f3c-hostinstall.json"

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


def _wrap(name, fn):  # type: ignore[no-untyped-def]
    original = getattr(M, name)
    return lambda *a, **k: fn(original, *a, **k)


def _setter(name, make):  # type: ignore[no-untyped-def]
    return lambda: setattr(M, name, make())


def _sub(name):  # type: ignore[no-untyped-def]
    return _setter(name, lambda: type("X" + name, (getattr(M, name),), {"__module__": "rebinds"}))


REBINDS = {
    "HOSTS": _setter("HOSTS", lambda: ("cursor", "claude")),
    "ENTRY": _setter("ENTRY", lambda: "bk-other"),
    "InstallError": _sub("InstallError"),
    "_home": _setter("_home", lambda: _wrap("_home", lambda o: o() / "alt")),
    "host_config_path": _setter("host_config_path", lambda: _wrap("host_config_path", lambda o, host: o(host).with_name("other.json"))),
    "config_key": _setter("config_key", lambda: lambda host: "K-" + host),
    "entry_for": _setter("entry_for", lambda: _wrap("entry_for", lambda o, host, command, args: {**o(host, command, args), "env": {}})),
    "_read_config": _setter("_read_config", lambda: _wrap("_read_config", lambda o, path: {**o(path), "read": True})),
    "_non_finite_in": _setter("_non_finite_in", lambda: lambda value, trail: None),
    "_where": _setter("_where", lambda: lambda trail: "<somewhere>"),
    "_write_target": _setter("_write_target", lambda: _wrap("_write_target", lambda o, path: o(path).with_name(path.name + ".alt"))),
    "_write_config": _setter("_write_config", lambda: _wrap("_write_config", lambda o, path, data: o(path, {**data, "written": 1}))),
    "_detected_indent": _setter("_detected_indent", lambda: lambda path: "\t"),
    "_LONE_SURROGATE": _setter("_LONE_SURROGATE", lambda: re.compile("[\ud800-\udfff]|ไ")),
    "_dump_host_json": _setter("_dump_host_json", lambda: _wrap("_dump_host_json", lambda o, data, indent: o(data, indent) + "\n")),
    "_backup_target": _setter("_backup_target", lambda: _wrap("_backup_target", lambda o, path: path.with_name(path.name + ".bak"))),
    "_backup": _setter("_backup", lambda: lambda path: None),
    "_install_via_claude_cli": _setter("_install_via_claude_cli", lambda: lambda command, args: ["/stub/claude", "mcp", "add", command]),
    "this_command": _setter("this_command", lambda: lambda: ("/stub/bantamkit-mcp", ["--x"])),
    "HOOK_EVENTS": _setter("HOOK_EVENTS", lambda: M.HOOK_EVENTS[:2]),
    "HOOK_TIMEOUT": _setter("HOOK_TIMEOUT", lambda: 99),
    "_EVENT_NAMES": _setter("_EVENT_NAMES", lambda: "E1 E2"),
    "HookConsentUnavailable": _sub("HookConsentUnavailable"),
    "HookDeclined": _sub("HookDeclined"),
    "_consent_unavailable": _setter("_consent_unavailable", lambda: lambda flag, verb: M.HookConsentUnavailable(f"{flag}/{verb}")),
    "claude_settings_path": _setter("claude_settings_path", lambda: _wrap("claude_settings_path", lambda o: o().with_name("alt.json"))),
    "hook_command": _setter("hook_command", lambda: _wrap("hook_command", lambda o, command, args: "H " + o(command, args))),
    "HOOK_MARKER_KEY": _setter("HOOK_MARKER_KEY", lambda: "bk"),
    "HOOK_MARKER_VALUE": _setter("HOOK_MARKER_VALUE", lambda: "v2"),
    "_hook_entry": _setter("_hook_entry", lambda: _wrap("_hook_entry", lambda o, matcher, command: {**o(matcher, command), "extra": [matcher]})),
    "_is_legacy_ours": _setter("_is_legacy_ours", lambda: lambda hook: hook.get("command") == "keep"),
    "_is_exactly_ours": _setter("_is_exactly_ours", lambda: lambda hook, own: hook.get("command") == "other --x"),
    "_own_hook_command": _setter("_own_hook_command", lambda: lambda: "other --x"),
    "_is_ours": _setter("_is_ours", lambda: lambda entry, own=None: False),
    "_is_our_hook": _setter("_is_our_hook", lambda: _wrap("_is_our_hook", lambda o, hook, own=None: o(hook, own) and hook.get("command") != "x")),
    "_without_ours": _setter("_without_ours", lambda: _wrap("_without_ours", lambda o, entry, own=None: (entry, 0))),
    "_read_hooks": _setter("_read_hooks", lambda: _wrap("_read_hooks", lambda o, path, data: {k: v for k, v in o(path, data).items() if k != "Stop"})),
    "_planned_hooks": _setter("_planned_hooks", lambda: _wrap("_planned_hooks", lambda o, current, command, remove, own=None: (lambda r: ({"Only": [1]}, r[1][:1], r[2] + 5))(o(current, command, remove=remove, own=own)))),
    "_hook_plan": _setter("_hook_plan", lambda: lambda path, command: f"PLAN {command}"),
    "_removal_plan": _setter("_removal_plan", lambda: lambda path, events, entries: f"RPLAN {events} {entries}"),
    "_without_markers": _setter("_without_markers", lambda: lambda table: {}),
    "has_bantamkit_hooks": _setter("has_bantamkit_hooks", lambda: lambda path: "alt" in str(path)),
}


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


def answers() -> dict[str, object]:
    """Each rebinding's workload answers, and `(none)` and `(restored)`'s, each in a fresh HOME."""
    with tempfile.TemporaryDirectory() as scratch:
        top = Path(scratch).resolve()
        saved_env = {k: os.environ.get(k) for k in ("HOME", "PATH", "APPDATA", "USERPROFILE")}
        saved = dict(vars(M))
        runs = 0

        def run() -> object:
            nonlocal runs
            runs += 1
            root = top / f"r{runs}"
            (root / "home" / "bin").mkdir(parents=True)
            (root / "cwd").mkdir()
            stub = root / "home" / "bin" / "claude"
            stub.write_text("#!/bin/sh\nexit 0\n", encoding="utf-8")
            stub.chmod(0o755)
            os.environ["HOME"] = os.environ["USERPROFILE"] = str(root / "home")
            os.environ["PATH"] = str(stub.parent) + os.pathsep + "/usr/bin:/bin"
            os.environ.pop("APPDATA", None)
            return _scrub(workload(root), root)

        try:
            base = dict(vars(M))
            out = {"(none)": run()}
            for name, rebind in REBINDS.items():
                rebind()
                out[name] = run()
                for key in list(vars(M)):
                    if key not in base:
                        delattr(M, key)
                for key, value in base.items():
                    if vars(M).get(key) is not value:
                        setattr(M, key, value)
            out["(restored)"] = run()
            return out
        finally:
            for key, value in saved.items():
                if vars(M).get(key) is not value:
                    setattr(M, key, value)
            for key, value in saved_env.items():
                if value is None:
                    os.environ.pop(key, None)
                else:
                    os.environ[key] = value


def test_every_hostinstall_rebinding_reaches_the_installer_as_at_82fc1f3c() -> None:
    record = json.loads(RECORD.read_text(encoding="utf-8"))
    got = answers()
    assert got["(restored)"] == got["(none)"], "a rebinding outlived its restore"
    assert got["(none)"] == record["(none)"], "the workload's own answers moved"
    wrong = {}
    for name in record:
        if name == "(none)":
            continue
        want = record[name]
        have = {key: got[name].get(key) for key in want}
        if have != want:
            wrong[name] = sorted(key for key in want if have[key] != want[key])
        unchanged = {
            key for key in got[name] if key not in want and got[name][key] != got["(none)"][key]
        }
        if unchanged:
            wrong[name + " (moved where 82fc1f3c did not)"] = sorted(unchanged)
    assert not wrong, f"rebinding no longer reaches the installer as at 82fc1f3c: {wrong}"


def test_the_record_holds_a_change_for_each_reaching_name() -> None:
    """Every name below changed 82fc1f3c's answers, so this file would see it ignored."""
    record = json.loads(RECORD.read_text(encoding="utf-8"))
    inert = sorted(name for name in record if name != "(none)" and not record[name])
    assert inert == []
    assert set(record) == {"(none)", *REBINDS}


# The public names (no leading underscore, not a module) the hand-written module had at 82fc1f3c,
# measured with vars().
BASE_PUBLIC = (
    "Callable ENTRY HOOK_EVENTS HOOK_MARKER_KEY HOOK_MARKER_VALUE HOOK_TIMEOUT HOSTS "
    "HookConsentUnavailable HookDeclined InstallError Path annotations claude_settings_path "
    "config_key date entry_for has_bantamkit_hooks hook_command host_config_path install "
    "install_hooks remove_hooks this_command"
).split()

# The private names the hand-written module defined at 82fc1f3c (tests, `mcpserver` and the
# rebindings above read them).
BASE_PRIVATE = (
    "_EVENT_NAMES _LONE_SURROGATE _backup _backup_target _consent_unavailable _detected_indent "
    "_dump_host_json _home _hook_entry _hook_plan _install_via_claude_cli _is_exactly_ours "
    "_is_legacy_ours _is_our_hook _is_ours _non_finite_in _own_hook_command _planned_hooks "
    "_read_config _read_hooks _removal_plan _where _without_markers _without_ours _write_config "
    "_write_target _stdlib312"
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


def record() -> dict[str, object]:
    """What the JSON holds: `(none)`'s answers whole, and for each rebinding only the entries it
    changed (an empty dict: it changed none)."""
    got = answers()
    out: dict[str, object] = {"(none)": got["(none)"]}
    plain = got["(none)"]
    for name in REBINDS:
        out[name] = {key: value for key, value in got[name].items() if plain.get(key) != value}  # type: ignore[union-attr]
    return out


if __name__ == "__main__":
    Path(sys.argv[1]).write_text(
        json.dumps(record(), indent=1, sort_keys=True, ensure_ascii=False) + "\n", encoding="utf-8"
    )
