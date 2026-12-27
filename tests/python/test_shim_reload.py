"""`importlib.reload` of a shim answers as a fresh import (#316 G9, J97-X S2).

Some shims hand a name a caller rebinds on them to their generated module (`_resync`: the rebound
constant, or a bridge back into the shim); `docread` and `repomap` no longer do (#316 R3).
`importlib.reload` re-runs a shim against that same generated module, so until J97-X every capture of a generated name read what the rebinding had left
there: the bridge (every call then a `RecursionError`, for `hostinstall` even after a plain reload,
whose first call had bridged `entry_for`) and the rebound constants (`UPDATE_NEVER`, `PROGRAM`,
`DEFAULT_WINDOW_MS` survived the reload). The hand-written modules answered as a fresh import after
a reload, and so do the shims now, the G9 ones and the G8 `docread` and `repomap`, which had the
same defect (the G7 `hookadapter` did not: it binds nothing of its generated module at import).

Each case runs in its own interpreter under a scratch HOME, so a reloaded module never reaches the
other tests' imports.
"""

# ruff: noqa: E501  (each case's script kept whole, one call per line)
from __future__ import annotations

import json
import os
import subprocess
import sys
import textwrap
from pathlib import Path

import pytest

_SETUP = {
    "selfupdate": """
        from bantamkit import selfupdate as m
        body = json.dumps({"install": [{"metadata": {"version": "9.9.9"}}]})
        def calls():
            return [
                safe(lambda: m.update("0.1.0", m.Origin("checkout", "/x"), fetch=lambda c, t: body)),
                safe(lambda: m.update("0.1.0", m.Origin("registry", ""), fetch=lambda c, t: "x")),
                safe(lambda: m.latest_from_index_payload(body)),
                safe(lambda: m.compare_versions("0.2", "0.10")),
            ]
        def rebind():
            m.latest_from_index_payload = lambda t: "7.7.7"
            m.PROGRAM = "XPROG"
            m.compare_versions = lambda a, b: 0
            m.NOT_JSON = "NJ {reason}"
    """,
    "updatecheck": """
        from bantamkit import updatecheck as m
        (H / ".bantamkit").mkdir()
        rec = H / ".bantamkit" / "update-check.json"
        stamp = "2026-12-01T00:00:00Z"
        rec.write_text(json.dumps({k: {"latest": "9.0.0", "checked_at": stamp} for k in ("pypi", "npm")}))
        def calls():
            return [
                safe(lambda: m.update_line("0.1", path=rec)),
                safe(lambda: m.update_line("0.1", path=H / "absent.json")),
                safe(lambda: m.update_status("0.1", path=rec)),
            ]
        def rebind():
            m.UPDATE_NEVER = "NEVER!"
            m.compare_versions = lambda a, b: 0
            m._latest_in = lambda record, key: "5.5.5"
    """,
    "hostinstall": """
        from bantamkit import hostinstall as m
        p = m.host_config_path("cursor")
        p.parent.mkdir(parents=True)
        def install():
            p.write_text('{"mcpServers": {}}')
            return m.install("cursor", "/b", ["x"], force=True).split("\\n")[:4]
        def calls():
            return [
                safe(install),
                safe(lambda: m.entry_for("cursor", "/b", ["x"])),
                safe(lambda: m.config_key("copilot")),
                safe(lambda: m.install("nope", "/b", [])),
            ]
        def rebind():
            m.entry_for = lambda host, command, args: {"command": "REB"}
            m.config_key = lambda host: "KEY"
            m.ENTRY = "zzz"
    """,
    "mcpreport": """
        from bantamkit import mcpreport as m
        def calls():
            return [
                safe(lambda: m.parse_timestamp("2026-12-01T00:00:00.000Z")),
                safe(lambda: m.render(m.join([], [], window_ms=250))),
                safe(lambda: m.escape_ascii("\\u0e44")),
                safe(lambda: m.DEFAULT_WINDOW_MS),
            ]
        def rebind():
            m.parse_timestamp = lambda text: 1.0
            m.DEFAULT_WINDOW_MS = 9
            m.REPORT_VERSION = 7
            m.escape_ascii = lambda text: "E"
    """,
    "docread": """
        from bantamkit import docread as m
        f = H / "a.txt"
        f.write_text("hello\\nworld\\n")
        def calls():
            return [safe(lambda: m.sniff(f)), safe(lambda: m.extract(f)), safe(lambda: m.XLSX_MAX_COLUMNS)]
        def rebind():
            m.XLSX_MAX_COLUMNS = 3
            m.sniff = lambda path: "zz"
    """,
    "repomap": """
        from bantamkit import repomap as m
        d = H / "repo"
        d.mkdir()
        (d / "a.py").write_text("def alpha():\\n    return beta()\\n\\n\\ndef beta():\\n    return 1\\n")
        def calls():
            return [safe(lambda: m.repo_map(str(d))), safe(lambda: m.MIN_REFERENCE_LENGTH)]
    """,
}

_RUN = """
import importlib, json, os, pathlib, sys
H = pathlib.Path(os.environ["HOME"])
def safe(call):
    try:
        return repr(call())
    except BaseException as exc:
        return f"{type(exc).__name__}: {exc}"
{setup}
fresh = calls()
if sys.argv[1] == "rebind":
    rebind()
    calls()
importlib.reload(m)
print(json.dumps({{"fresh": fresh, "reloaded": calls()}}))
"""


_CASES = [
    (module, mode)
    for mode in ("plain", "rebind")
    for module in sorted(_SETUP)
    if mode == "plain" or "def rebind" in _SETUP[module]
]


@pytest.mark.parametrize(("module", "mode"), _CASES)
def test_a_reloaded_shim_answers_as_a_fresh_import(tmp_path: Path, module: str, mode: str) -> None:
    home = tmp_path / "home"
    home.mkdir()
    script = _RUN.replace("{{", "{").replace("}}", "}")
    script = script.replace("{setup}", textwrap.dedent(_SETUP[module]))
    skip = ("BANTAMKIT_", "CLAUDE_", "XDG_")
    env = {k: v for k, v in os.environ.items() if not k.startswith(skip)}
    env.update(HOME=str(home), USERPROFILE=str(home), APPDATA=str(home / "AppData"))
    env["BANTAMKIT_EVENT_LOG"] = "off"
    env["PYTHONPATH"] = os.pathsep.join(p for p in sys.path if p)
    done = subprocess.run(
        [sys.executable, "-c", script, mode], capture_output=True, text=True, encoding="utf-8", env=env,
        cwd=tmp_path,
        timeout=120,
    )
    assert done.returncode == 0, done.stderr[-2000:]
    answers = json.loads(done.stdout.splitlines()[-1])
    assert not any("RecursionError" in a for a in answers["reloaded"])
    assert answers["reloaded"] == answers["fresh"]
