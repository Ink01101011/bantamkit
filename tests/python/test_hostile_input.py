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
from bantamkit._generated import logsegment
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
            input=(body if isinstance(body, str) else json.dumps(body)).encode(),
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
def test_state_is_never_written_through_a_link_and_a_log_that_is_a_link_stays_one(bed, tmp_path):
    edited = bed.cwd / "a.txt"
    edited.write_text("a", encoding="utf-8")

    def every_arm():
        path = {"file_path": str(edited)}
        bed.hook("SessionStart", source="startup")
        bed.hook("PreToolUse", tool_name="Read", tool_input=path)
        bed.hook("PostToolUse", tool_name="Edit", tool_input=path, tool_response={})
        bed.hook("PostToolUse", **SKILL)
        bed.hook("Stop")

    every_arm()
    files = [f for folder in STATE for f in (bed.home / folder).iterdir() if f.is_file()]
    logs = [f for f in files if f.suffix == ".jsonl"]
    assert "dream-state.json" in {f.name for f in files}
    assert len(logs) == 3  # the hook log, the touch log, the events
    for i, file in enumerate(files):
        target = tmp_path / f"outside{i}"
        target.write_text("{}\n" if file in logs else "mine\n", encoding="utf-8")
        file.unlink()
        file.symlink_to(target)
    every_arm()
    for i, file in enumerate(files):
        text = (tmp_path / f"outside{i}").read_text(encoding="utf-8")
        if file in logs:
            assert text.startswith('{}\n{"') and file.is_symlink(), file
        else:
            assert text == "mine\n", file


@posix
def test_shortening_an_events_log_that_is_a_link_leaves_the_link(bed, tmp_path):
    target, file = tmp_path / "events", bed.home / ".claude/tool-metrics/events.jsonl"
    projects = bed.home / ".claude/projects/p"
    projects.mkdir(parents=True)
    (projects / "known.jsonl").write_text("{}\n", encoding="utf-8")
    target.write_text(
        (json.dumps({"session": "known", "x": "y" * 300}) + "\n") * 14_000, encoding="utf-8"
    )
    file.symlink_to(target)
    bed.hook("PostToolUse", **SKILL)
    assert file.is_symlink()
    assert len(target.read_text(encoding="utf-8").splitlines()) == 1


def test_a_line_written_to_a_log_that_was_replaced_meanwhile_is_written_again(
    tmp_path, monkeypatch
):
    file, new = tmp_path / "x.jsonl", tmp_path / "x.new"
    file.write_text("old\n", encoding="utf-8")
    real, writes = os.write, []

    def write(fd, data):
        writes.append(fd)
        if len(writes) == 1:
            new.write_text("kept\n", encoding="utf-8")
            new.replace(file)
        return real(fd, data)

    monkeypatch.setattr(os, "write", write)
    logsegment.append_line(str(file), "mine")
    monkeypatch.undo()
    assert file.read_text(encoding="utf-8") == "kept\nmine\n"


def test_no_line_of_the_events_log_is_lost_while_other_hooks_shorten_it(bed):
    file = bed.home / ".claude/tool-metrics/events.jsonl"
    projects = bed.home / ".claude/projects/p"
    projects.mkdir(parents=True)
    (projects / "known.jsonl").write_text("{}\n", encoding="utf-8")
    lost = []
    for turn in range(6):
        file.write_text(
            (json.dumps({"session": "gone", "x": "y" * 300}) + "\n") * 14_000, encoding="utf-8"
        )
        names = [f"r{turn}-{i}" for i in range(8)]
        with ThreadPoolExecutor(8) as pool:
            list(
                pool.map(
                    lambda s: bed.hook("PostToolUse", **{**SKILL, "tool_input": {"skill": s}}),
                    names,
                )
            )
        text = file.read_text(encoding="utf-8")
        lost += [name for name in names if f'"{name}"' not in text]
    assert lost == []


def test_a_nul_in_the_store_a_project_names_does_not_stop_the_hook(bed):
    env = {"BANTAMKIT_MEMORY_DIR": "a\0b"}
    mcp = {"mcpServers": {"bantamkit": {"command": "x", "env": env}}}
    (bed.cwd / ".mcp.json").write_text(json.dumps(mcp), encoding="utf-8")
    done = bed.hook("SessionStart", source="startup")
    assert (done.returncode, done.stderr) == (0, b"")
    assert '"SessionStart"' in (bed.home / ".bantamkit/hooks/hook-log.jsonl").read_text(
        encoding="utf-8"
    )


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
    "npx -p bantamkit-mcp bantamkit-mcp --hook",
    "/x/python3.12-intel64 -E -P -m bantamkit.mcpserver --hook",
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
    settings.write_text(json.dumps({"hooks": {"Stop": entries}}), encoding="utf-8")
    hostinstall.remove_hooks(tell=lambda _: None, yes=True, ask=None)
    left = json.loads(settings.read_text(encoding="utf-8"))["hooks"]["Stop"]
    assert [entry["hooks"][0]["command"] for entry in left] == THEIRS


def test_what_the_host_writes_meanwhile_stays_and_the_hooks_are_in_it(settings):
    settings.write_text('{"a": 1}', encoding="utf-8")

    def ask():
        settings.write_text('{"a": 2, "theirs": true}', encoding="utf-8")
        return True

    hostinstall.install_hooks(tell=lambda _: None, ask=ask)
    now = json.loads(settings.read_text(encoding="utf-8"))
    assert (now["a"], now["theirs"], len(now["hooks"])) == (2, True, 7)


def test_what_the_host_writes_just_before_the_rename_stays(settings, monkeypatch):
    settings.write_text('{"a": 1}', encoding="utf-8")
    real, once = os.open, []

    def open_(path, *args, **more):
        if os.fspath(path).endswith(".bantamkit-tmp") and not once:
            once.append(path)
            settings.write_text('{"a": 2}', encoding="utf-8")
        return real(path, *args, **more)

    monkeypatch.setattr(os, "open", open_)
    hostinstall.install_hooks(tell=lambda _: None, ask=lambda: True)
    now = json.loads(settings.read_text(encoding="utf-8"))
    assert (len(once), now["a"], len(now["hooks"])) == (1, 2, 7)


def test_success_is_never_reported_for_a_file_without_the_hooks(settings, monkeypatch):
    settings.write_text('{"a": 1}', encoding="utf-8")
    real, writes = os.replace, []

    def replace(source, target, **more):
        real(source, target, **more)
        if os.fspath(target) == str(settings):
            writes.append(target)
            settings.write_text(json.dumps({"a": len(writes)}), encoding="utf-8")

    monkeypatch.setattr(os, "replace", replace)
    with pytest.raises(hostinstall.InstallError, match="was changed by another program"):
        hostinstall.install_hooks(tell=lambda _: None, ask=lambda: True)
    assert len(writes) == 3


def test_a_host_file_above_16_mb_is_refused_and_left_as_it_is(settings):
    big = '{"a": "' + "x" * (17 * 1024 * 1024) + '"}'
    settings.write_text(big, encoding="utf-8")
    with pytest.raises(hostinstall.InstallError, match="File too large"):
        hostinstall.install_hooks(tell=lambda _: None, ask=lambda: True)
    assert settings.read_text(encoding="utf-8") == big


def test_of_a_prompt_above_1_mb_recall_reads_the_start_and_the_log_names_the_whole(bed):
    facts = bed.cwd / ".bantamkit/memory/facts"
    facts.mkdir(parents=True)
    (facts / "zebra.md").write_text(
        "---\nname: zebra\ndescription: parser release\ntype: project\n"
        "created: 2026-01-01\n---\n\nbody\n",
        encoding="utf-8",
    )
    prompt = "the parser release " + "x" * (1024 * 1024 - 20) + "😀" * (1024 * 1024)
    bed.hook("UserPromptSubmit", prompt=prompt)
    log = (bed.home / ".bantamkit/hooks/hook-log.jsonl").read_text(encoding="utf-8")
    line = next(x for x in map(json.loads, log.splitlines()) if x.get("action") == "inject")
    assert line["prompt"]["chars"] == len(prompt)
    assert line["prompt"]["bytes"] == len(prompt.encode())


def test_a_list_2000_deep_where_a_text_belongs_ends_no_hook(bed):
    deep = "[" * 2000 + "]" * 2000
    (bed.cwd / ".shiftwork").mkdir()
    (bed.cwd / ".shiftwork/checkpoint.json").write_text(
        '{"plan":{"cursor":"U1","units":[{"id":"U1","status":"todo","title":' + deep + "}]}}",
        encoding="utf-8",
    )
    done = bed.hook("PreCompact", trigger="auto")
    assert done.returncode == 0
    assert "unit U1 (todo)." in done.stdout.decode()
    skill = '"tool_name":"Skill","tool_input":{"skill":' + deep + "}"
    for name, field in [("UserPromptSubmit", '"prompt":' + deep), ("PostToolUse", skill)]:
        head = f'"hook_event_name":"{name}","session_id":"s1","cwd":{json.dumps(str(bed.cwd))}'
        assert bed.run("--hook", "{" + head + "," + field + "}").returncode == 0, name
    log = (bed.home / ".bantamkit/hooks/hook-log.jsonl").read_text(encoding="utf-8")
    assert log.count("RecursionError") == 2
