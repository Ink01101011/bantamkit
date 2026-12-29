"""What a project, a session or another program can hand the hooks, the status line and the
installer without being trusted: links in place of state files, pipes, NULs, option-like and
endless names, a host that writes its file meanwhile.

This is the Python half of `runtime-ts/test/hostile-input.test.mjs`, case for case.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

import pytest

from bantamkit import hostinstall
from bantamkit._generated import repo as touch_repo

posix = pytest.mark.skipif(sys.platform == "win32", reason="links and pipes of POSIX")
SKILL = {"tool_name": "Skill", "tool_input": {"skill": "k"}, "tool_response": {}}
STATE = (".bantamkit/hooks", ".bantamkit/touch", ".claude/tool-metrics")


class Bed:
    """A home with the folders the hooks write to, and a git project."""

    def __init__(self, root):
        self.home, self.cwd = root / "home", root / "project"
        for folder in STATE:
            (self.home / folder).mkdir(parents=True)
        self.cwd.mkdir()
        subprocess.run(["git", "init", "-q", str(self.cwd)], check=True)

    def run(self, flag, body, **env):
        return subprocess.run(
            [sys.executable, "-m", "bantamkit.mcpserver", flag],
            input=json.dumps(body).encode(),
            capture_output=True,
            cwd=self.cwd,
            env={**os.environ, "HOME": str(self.home), "USERPROFILE": str(self.home), **env},
            timeout=30,
        )

    def hook(self, name, **more):
        event = {"hook_event_name": name, "session_id": "s1", "cwd": str(self.cwd)}
        return self.run("--hook", {**event, **more})


@pytest.fixture
def bed(tmp_path):
    return Bed(tmp_path)


@posix
def test_no_state_file_of_the_hooks_is_written_through_a_link(bed, tmp_path):
    edited = bed.cwd / "a.txt"
    edited.write_text("a")

    def every_arm():
        bed.hook("SessionStart", source="startup")
        edit = {"file_path": str(edited)}
        bed.hook("PostToolUse", tool_name="Edit", tool_input=edit, tool_response={})
        bed.hook("PostToolUse", **SKILL)
        bed.hook("Stop")

    every_arm()
    files = [f for folder in STATE for f in (bed.home / folder).iterdir() if f.is_file()]
    assert {"hook-log.jsonl", "dream-state.json", "events.jsonl"} <= {f.name for f in files}
    outside = []
    for i, file in enumerate(files):
        target = tmp_path / f"outside{i}"
        target.write_text("mine\n")
        file.unlink()
        file.symlink_to(target)
        outside.append(target)
    every_arm()
    assert [t.read_text() for t in outside] == ["mine\n"] * len(outside)


def test_no_line_of_the_events_log_is_lost_while_other_hooks_shorten_it(bed):
    file = bed.home / ".claude/tool-metrics/events.jsonl"
    projects = bed.home / ".claude/projects/p"
    projects.mkdir(parents=True)
    (projects / "known.jsonl").write_text("{}\n")
    lost = []
    for turn in range(6):
        file.write_text((json.dumps({"session": "gone", "x": "y" * 300}) + "\n") * 14_000)
        names = [f"r{turn}-{i}" for i in range(8)]
        with ThreadPoolExecutor(8) as pool:
            list(pool.map(
                lambda s: bed.hook("PostToolUse", **{**SKILL, "tool_input": {"skill": s}}), names
            ))
        text = file.read_text()
        lost += [name for name in names if f'"{name}"' not in text]
    assert lost == []


def test_a_nul_in_the_store_a_project_names_does_not_stop_the_hook(bed):
    env = {"BANTAMKIT_MEMORY_DIR": "a\0b"}
    mcp = {"mcpServers": {"bantamkit": {"command": "x", "env": env}}}
    (bed.cwd / ".mcp.json").write_text(json.dumps(mcp))
    done = bed.hook("SessionStart", source="startup")
    assert (done.returncode, done.stderr) == (0, b"")
    assert '"SessionStart"' in (bed.home / ".bantamkit/hooks/hook-log.jsonl").read_text()


def test_a_path_no_system_takes_is_no_file_of_the_project(tmp_path, monkeypatch):
    here = touch_repo.find_repo(str(Bed(tmp_path / "b").cwd))
    top = here["top"]
    assert touch_repo.rel_path(here, os.path.join(top, "a", "b.txt")) == "a/b.txt"
    assert touch_repo.rel_path(here, os.path.join(top, "d/" * 1500)) == ("d/" * 1500)[:-1]
    real, asked = touch_repo._jsh_realpath_sync_native, []

    def realpath(path):
        asked.append(len(path))
        return real(path)

    monkeypatch.setattr(touch_repo, "_jsh_realpath_sync_native", realpath)
    assert touch_repo.rel_path(here, os.path.join(top, "d/" * 20_000)) is None
    assert asked == []
    assert touch_repo.rel_path(here, os.path.join(top, "d/" * 8000)) == ("d/" * 8000)[:-1]
    assert 0 < len(asked) < 2100


@posix
def test_a_pipe_in_place_of_the_transcript_or_of_the_event_log_holds_nothing_up(bed):
    pipe = bed.home / "pipe"
    os.mkfifo(pipe)
    for name in ("Stop", "PreCompact", "UserPromptSubmit"):
        assert bed.hook(name, transcript_path=str(pipe), prompt="go on").returncode == 0, name
    events = bed.cwd / ".bantamkit/memory/events"
    events.mkdir(parents=True)
    os.mkfifo(events / "mcp.jsonl")
    done = bed.run("--status", {}, BANTAMKIT_EVENT_LOG="on")
    assert done.returncode == 0
    assert b"event log unreadable" in done.stdout


@pytest.fixture
def settings(bed, monkeypatch):
    monkeypatch.setattr(hostinstall, "_home", lambda: bed.home)
    return bed.home / ".claude/settings.json"


THEIRS = [
    "/me/bantamkit-guard.sh --hook",
    "python3 /me/dev/bantamkit-tools/audit.py --hook",
    "/me/run.sh /opt/bantamkit-mcp --hook",
    "node /me/bantamkit/lint.js --hook",
    "cat /me/notes/bantamkit-hook.md",
    "/me/bantamkit-mcp-wrapper --hook",
    "node /me/log.js /x/tools/hooks/bantamkit-hook.mjs",
    "npx other bantamkit-mcp --hook",
    "/me/node-wrap /x/bantamkit/dist/cli.js --hook",
    "/me/count.sh -m bantamkit.mcpserver --hook",
    "bantamkit-mcp --hook | tee /me/log",
    "cd /me; node /x/tools/hooks/bantamkit-hook.mjs",
    "timeout 5 bantamkit-mcp --hook",
]
OLD = [
    "bantamkit-mcp --hook",
    "/old/path/to/bantamkit-mcp --hook",
    "'/a b/bin/bantamkit-mcp' --hook",
    '"C:\\Program Files\\Python\\Scripts\\bantamkit-mcp.exe" --hook',
    "node /x/bantamkit/dist/cli.js --hook",
    "/usr/bin/node '/a b/runtime-ts/dist/cli.js' --hook",
    "/v/node /home/.bantamkit/node_modules/bantamkit-mcp/dist/cli.js --hook",
    "'/a b/python' -m bantamkit.mcpserver --hook",
    "/v/bin/python3 -P -m bantamkit.mcpserver --hook",
    "/v/bin/python3 -E -P -m bantamkit.mcpserver --hook",
    "node /x/tools/hooks/bantamkit-hook.mjs",
    "node /a b/tools/hooks/bantamkit-hook.mjs",
    "npx bantamkit-mcp --hook",
    "/v/node22.exe /x/bantamkit/dist/cli.js --hook",
    "/v/bin/python3.13t -P -m bantamkit.mcpserver --hook",
    "npx -y bantamkit-mcp@latest --hook",
    "uvx --from bantamkit[mcp] bantamkit-mcp --hook",
    "/usr/bin/env bantamkit-mcp --hook",
    "python -I -m bantamkit.mcpserver --hook",
    'node "$HOME/x/tools/hooks/bantamkit-hook.mjs"',
    "node ~/x/tools/hooks/bantamkit-hook.mjs",
    '"/a b/node" /x/tools/hooks/bantamkit-hook.mjs',
    "node /a/Work - b/tools/hooks/bantamkit-hook.mjs",
]


def test_only_the_commands_our_installers_wrote_are_ours(settings):
    entries = [{"hooks": [{"type": "command", "command": c}]} for c in THEIRS + OLD]
    settings.write_text(json.dumps({"hooks": {"Stop": entries}}))
    hostinstall.remove_hooks(tell=lambda _: None, yes=True, ask=None)
    left = json.loads(settings.read_text())["hooks"]["Stop"]
    assert [entry["hooks"][0]["command"] for entry in left] == THEIRS


def test_what_the_host_writes_meanwhile_stays_and_the_hooks_are_in_it(settings):
    settings.write_text('{"a": 1}')

    def ask():
        settings.write_text('{"a": 2, "theirs": true}')
        return True

    hostinstall.install_hooks(tell=lambda _: None, ask=ask)
    now = json.loads(settings.read_text())
    assert (now["a"], now["theirs"], len(now["hooks"])) == (2, True, 7)


def test_success_is_never_reported_for_a_file_without_the_hooks(settings, monkeypatch):
    settings.write_text('{"a": 1}')
    real, writes = os.replace, []

    def replace(source, target, **more):
        real(source, target, **more)
        if os.fspath(target) == str(settings):
            writes.append(target)
            settings.write_text(json.dumps({"a": len(writes)}))

    monkeypatch.setattr(os, "replace", replace)
    with pytest.raises(hostinstall.InstallError, match="was changed by another program"):
        hostinstall.install_hooks(tell=lambda _: None, ask=lambda: True)
    assert len(writes) == 3


def test_a_host_file_above_16_mb_is_refused_and_left_as_it_is(settings):
    big = '{"a": "' + "x" * (17 * 1024 * 1024) + '"}'
    settings.write_text(big)
    with pytest.raises(hostinstall.InstallError, match="File too large"):
        hostinstall.install_hooks(tell=lambda _: None, ask=lambda: True)
    assert settings.read_text() == big


def test_of_a_prompt_above_1_mb_recall_reads_the_start_and_the_log_names_the_whole(bed):
    facts = bed.cwd / ".bantamkit/memory/facts"
    facts.mkdir(parents=True)
    (facts / "zebra.md").write_text(
        "---\nname: zebra\ndescription: parser release\ntype: project\n"
        "created: 2026-01-01\n---\n\nbody\n"
    )
    prompt = "the parser release " + "x" * (1024 * 1024 - 20) + "😀" * (1024 * 1024)
    bed.hook("UserPromptSubmit", prompt=prompt)
    log = (bed.home / ".bantamkit/hooks/hook-log.jsonl").read_text(encoding="utf-8")
    line = next(x for x in map(json.loads, log.splitlines()) if x.get("action") == "inject")
    assert line["prompt"]["chars"] == len(prompt)
    assert line["prompt"]["bytes"] == len(prompt.encode())
