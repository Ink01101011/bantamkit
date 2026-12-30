"""bash-turn (#200, E5, Task 3): two `git status` snapshots per turn, diffed.

`runtime-ts/test/touch-bashturn.test.mjs` mirrors these; `touch-turn` compares the two.
"""

import json
import os
import subprocess
import sys
import time
from pathlib import Path

import pytest

from bantamkit.hookadapter import _start_git
from bantamkit.touch import bashturn
from bantamkit.touch.bashturn import changed, load_turn, save_turn, snapshot
from bantamkit.touch.repo import find_repo


def _repo(tmp_path):
    r = tmp_path / "repo"
    r.mkdir()

    def g(*a):
        subprocess.run(["git", "-C", str(r), *a], check=True, capture_output=True)

    g("init", "-q")
    g("config", "user.email", "t@t")
    g("config", "user.name", "t")
    (r / "a.txt").write_text("1\n", encoding="utf-8")
    (r / "dirty.txt").write_text("1\n", encoding="utf-8")
    g("add", ".")
    g("commit", "-qm", "c")
    (r / "dirty.txt").write_text("2\n", encoding="utf-8")  # dirty before the turn
    return r


def test_diff_sees_new_modified_and_redirtied(tmp_path):
    r = _repo(tmp_path)
    repo = find_repo(str(r))
    before = snapshot(repo)
    (r / "a.txt").write_text("changed by bash\n", encoding="utf-8")
    (r / "new").mkdir()
    (r / "new" / "n.txt").write_text("n\n", encoding="utf-8")
    # already dirty: only the stat moves
    (r / "dirty.txt").write_text("3, longer\n", encoding="utf-8")
    assert changed(before, snapshot(repo)) == ["a.txt", "dirty.txt", "new/n.txt"]


def test_revert_to_clean_is_a_change(tmp_path):
    r = _repo(tmp_path)
    repo = find_repo(str(r))
    before = snapshot(repo)
    (r / "dirty.txt").write_text("1\n", encoding="utf-8")
    assert changed(before, snapshot(repo)) == ["dirty.txt"]


def test_rename_keys_on_the_destination(tmp_path):
    r = _repo(tmp_path)
    repo = find_repo(str(r))
    subprocess.run(["git", "-C", str(r), "mv", "a.txt", "b.txt"], check=True)
    snap = snapshot(repo)
    assert "b.txt" in snap and "a.txt" not in snap
    assert snap["b.txt"][0] == "R "


def test_snapshot_is_none_when_git_fails(tmp_path):
    r = tmp_path / "notgit"
    (r / ".git").mkdir(parents=True)  # find_repo accepts it; git refuses it
    assert snapshot(find_repo(str(r))) is None


def test_turn_round_trip(tmp_path):
    save_turn(str(tmp_path), "s/1", {"a": ["??", "1", 2]}, 7)
    assert load_turn(str(tmp_path), "s/1") == (7, {"a": ["??", "1", 2]})
    assert (tmp_path / "ledger-s_1.turn.json").exists()
    assert (tmp_path / "ledger-s_1.turn.json").read_bytes() == (
        b'{"seq":7,"status":{"a":["??","1",2]}}'
    )


def test_load_turn_refuses_junk(tmp_path):
    assert load_turn(str(tmp_path), "none") is None
    junks = ['{"seq":', "[1]", '{"seq":"7","status":{}}', '{"seq":7,"status":[]}']
    for junk in [*junks, '{"seq":true,"status":{}}']:
        (tmp_path / "ledger-j.turn.json").write_text(junk, encoding="utf-8")
        assert load_turn(str(tmp_path), "j") is None, junk


# ---- the prompt hook's git runs beside its work: its limits, and what a kill leaves

SRC = Path(__file__).resolve().parents[1] / "src"
HOOK = [sys.executable, "-c", "from bantamkit.hookadapter import run_hook; run_hook()"]
posix = pytest.mark.skipif(os.name == "nt", reason="a program made of a shell script")


def _hook_env(home, path=None):
    env = {**os.environ, "HOME": str(home), "USERPROFILE": str(home), "PYTHONPATH": str(SRC)}
    return env if path is None else {**env, "PATH": path}


def _event(repo, name="UserPromptSubmit", prompt="hi"):
    event = {"hook_event_name": name, "cwd": str(repo), "session_id": "s1", "prompt": prompt}
    return json.dumps(event).encode()


def _hook(repo, env, **event):
    given = _event(repo, **event)
    done = subprocess.run(HOOK, input=given, capture_output=True, env=env, check=False)
    assert (done.returncode, done.stderr) == (0, b"")


def _turn_bed(tmp_path, script):
    """A repository with a turn already open, and a `git` first on PATH that is this script."""
    home, binaries = tmp_path / "home", tmp_path / "bin"
    home.mkdir()
    binaries.mkdir()
    r = _repo(tmp_path)
    _hook(r, _hook_env(home))
    path = str(binaries)
    if script is not None:
        git = binaries / "git"
        git.write_text(f"#!/bin/sh\necho $$ > '{tmp_path}/pid'\n{script}\n", encoding="utf-8")
        git.chmod(0o755)
        path += os.pathsep + os.environ["PATH"]
    return r, home / ".bantamkit" / "hooks" / "ledger-s1.turn.json", _hook_env(home, path)


@posix
@pytest.mark.parametrize(
    ("script", "least"),
    [
        ("exec sleep 30", 2.0),
        ("trap '' TERM\nwhile :; do sleep 0.1; done", 2.0),
        ("sleep 9 &\nexit 0", 2.0),
        ("exec head -c 67108865 /dev/zero", 0),
        ("exec head -c 67108865 /dev/zero >&2", 0),
        ("printf ' M a.txt\\0'\nexit 3", 0),
        (None, 0),
    ],
    ids=["hangs", "refuses to end", "output held", "64 MiB", "64 MiB of errors", "fails", "none"],
)
def test_a_prompt_hook_ends_whatever_its_git_does(tmp_path, script, least):
    r, turn, env = _turn_bed(tmp_path, script)
    old = turn.read_bytes()
    start = time.monotonic()
    _hook(r, env)
    assert least <= time.monotonic() - start < 8
    assert turn.read_bytes() == old
    if script is not None:
        with pytest.raises(ProcessLookupError):
            os.kill(int((tmp_path / "pid").read_text(encoding="utf-8")), 0)


@posix
def test_a_prompt_hook_killed_while_git_runs_stop_names_what_bash_edits_after_it(tmp_path):
    r, turn, env = _turn_bed(tmp_path, "exec sleep 3")
    old = turn.read_bytes()
    quiet = subprocess.DEVNULL
    with subprocess.Popen(HOOK, stdin=subprocess.PIPE, stdout=quiet, stderr=quiet, env=env) as hook:
        hook.stdin.write(_event(r))
        hook.stdin.close()
        for _ in range(800):
            if (tmp_path / "pid").exists():
                break
            time.sleep(0.01)
        hook.kill()
    assert (tmp_path / "pid").exists()
    assert turn.read_bytes() == old
    (r / "edited.txt").write_text("by Bash\n", encoding="utf-8")
    _hook(r, _hook_env(tmp_path / "home"), name="Stop")
    logs = (tmp_path / "home" / ".bantamkit" / "touch").glob("*.jsonl")
    rows = [
        json.loads(line)
        for log in logs for line in log.read_text(encoding="utf-8").splitlines()
    ]
    assert [(row["path"], row["via"]) for row in rows] == [("edited.txt", "bash-turn")]


@posix
def test_a_git_that_only_waited_for_a_reader_is_not_killed_for_the_time_the_hook_took(tmp_path):
    argv = ["-c", "head -c 300000 /dev/zero"]
    call = {"program": "/bin/sh", "argv": argv, "cwd": str(tmp_path), "env": dict(os.environ)}
    answer = _start_git(call)
    time.sleep(2.3)  # the hook's own work, longer than git may take
    assert len(answer()) == 300000


def test_a_turn_asked_for_earlier_does_not_overwrite_a_later_one(tmp_path):
    at = time.time() * 1000

    def save(name, *asked):
        snap = bashturn._map({name: [" M", "1", 1]})
        bashturn._generated.save_turn(str(tmp_path), "s", snap, 0, *asked)
        return list(load_turn(str(tmp_path), "s")[1])

    assert save("second", at - 1000) == ["second"]
    assert save("first", at - 2000) == ["second"]
    assert save("third", at - 500) == ["third"]
    assert save("stop") == ["stop"]
    assert save("late", at - 400) == ["stop"]


def test_a_repository_that_holds_the_files_of_the_hook_is_asked_before_they_are_written(tmp_path):
    r = _repo(tmp_path)
    _hook(r, _hook_env(r), prompt="a prompt long enough")
    _, status = load_turn(str(r / ".bantamkit" / "hooks"), "s1")
    assert list(status) == ["dirty.txt"]
