"""#351 (J101-1): the shift-work checkpoint's write and lock durability, one test per item.

Each test names the mutation that turns it red. The cross-runtime half is `--suite shiftwork` /
`--suite shiftwork-draft` (`j101/...` specs in `tools/conformance/lib/shiftwork_j93.mjs`); these
hold the Python surface (`bantamkit.shiftwork`) on its own. Every test works in `tmp_path`.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

from bantamkit import shiftwork as ops

JOB = {"id": "job-x", "goal": "ship", "done_definition": "shipped", "constraints": ["c"]}
REPO = {"branch": "b", "head_sha": "abc1234", "dirty": False}
TICKET = {
    "id": "a",
    "title": "do a",
    "role": "implementer",
    "verify": "v-a",
    "data_shape": "a.json",
    "brief": "Build a.",
}


def _unit(unit_id: str) -> dict:
    return {
        "id": unit_id,
        "title": unit_id,
        "brief_path": f"briefs/{unit_id}.md",
        "status": "todo",
        "role": "implementer",
        "depends_on": [],
        "verify": "true",
    }


def _checkpoint(path: Path, ids=("A",)) -> Path:
    doc = {
        "version": 1,
        "job": {"id": "j", "goal": "g", "done_definition": "d", "constraints": []},
        "plan": {"cursor": ids[0], "units": [_unit(i) for i in ids]},
        "state": {
            "repo": {"branch": "b", "head_sha": "abc1234", "dirty": False},
            "artifacts": [],
            "external": [],
        },
        "handoff": {"next_action": "n", "open_questions": [], "do_not": []},
        "history": [],
        "retro": [],
    }
    path.write_text(json.dumps(doc, indent=2) + "\n", encoding="utf-8")
    return path


def _out(path, unit="A"):
    return ops.clock_out(str(path), unit, "done", {}, {"unit": unit, "outcome": "x"})


# ------------------------------------------------------------------------------------ item 7


def test_351_item7_working_directory_checkpoint_is_refused_before_any_lock(tmp_path, monkeypatch):
    """'' and '.' name the working directory: clock_out locked `<cwd>.lock` in the PARENT before
    the read refused it, so a lock held there made it wait and answer `locked`. Mutation: drop
    `workingDirectoryRefusal` (shiftwork.ts) and every clock_out below answers `checkpoint locked
    by another clock-out`; drop the draft's `.` check and the draft does too."""
    work = tmp_path / "work"
    work.mkdir()
    lock = tmp_path / "work.lock"
    lock.write_text("1\n", encoding="utf-8")  # pid 1: alive, so never stale
    monkeypatch.chdir(work)
    monkeypatch.setattr(ops, "LOCK_WAIT_MS", 50)
    for cp in ("", ".", "./"):
        for answer in (_out(cp), ops.status(cp), ops.plan_batches(cp), ops.clock_in(cp)):
            assert answer["result"] == "error", (cp, answer)
            assert answer["reason"].startswith("checkpoint unreadable: "), (cp, answer)
    for cp in (".", "./"):
        drafted = ops.draft(JOB, [TICKET], REPO, checkpoint=cp, briefs_dir="b", write=True)
        assert drafted == {
            "result": "error",
            "reason": f"checkpoint {cp} already exists; shiftwork_draft never overwrites a job",
            "written": [],
        }
    assert lock.read_text(encoding="utf-8") == "1\n"
    assert sorted(p.name for p in tmp_path.iterdir()) == ["work", "work.lock"]
    assert list(work.iterdir()) == []


def test_j101x_a_directory_checkpoint_is_refused_before_any_lock(tmp_path, monkeypatch):
    """J101-X (item 6 of J101-R): `..`, `x/..` and an existing directory are refused as `.` is,
    before any lock or sweep: `..` from `a/b` took `<tmp>/a.lock` (and, with a user's `a.lock`
    there, judged it). Mutation: drop `targetIsDirectory` from `workingDirectoryRefusal` and the
    clock_outs below create the locks beside the directories."""
    work = tmp_path / "a" / "b"
    (work / "x").mkdir(parents=True)
    (tmp_path / "sub").mkdir()
    monkeypatch.chdir(work)
    for cp in ("..", "x/..", str(tmp_path / "sub"), str(tmp_path / "sub") + "/"):
        for answer in (_out(cp), ops.status(cp), ops.plan_batches(cp), ops.clock_in(cp)):
            assert answer["result"] == "error", (cp, answer)
            assert answer["reason"].startswith("checkpoint unreadable: "), (cp, answer)
    for cp in ("..", str(tmp_path / "sub")):
        drafted = ops.draft(JOB, [TICKET], REPO, checkpoint=cp, briefs_dir="bb", write=True)
        assert drafted["reason"].endswith(" already exists; shiftwork_draft never overwrites a job")
    assert sorted(p.name for p in tmp_path.iterdir()) == ["a", "sub"]
    assert sorted(p.name for p in (tmp_path / "a").iterdir()) == ["b"]
    assert sorted(p.name for p in work.iterdir()) == ["x"]


# ------------------------------------------------------------------------------------ item 1


def test_351_item1_temp_is_fsynced_before_the_rename_and_the_directory_after(tmp_path, monkeypatch):
    """The checkpoint temp reaches the disk before its name replaces the checkpoint, and the
    rename is made durable by fsyncing the directory. Mutation: write the temp with
    `pyWriteTextExclusive` again (no fsync), or drop `pyFsyncDir`, and the order below breaks."""
    import os
    import stat

    from bantamkit._generated import _ts2py_adapters as adapters

    path = _checkpoint(tmp_path / "cp.json")
    events = []
    real_fsync, real_replace = adapters._uv_fsync, os.replace

    def fsync(fd):
        kind = "dir" if stat.S_ISDIR(os.fstat(fd).st_mode) else "file"
        events.append(f"fsync {kind}")
        return real_fsync(fd)

    def replace(a, b, **kw):
        events.append(f"replace {Path(b).name}")
        return real_replace(a, b, **kw)

    # J101-X: every fsync goes through `_uv_fsync` (libuv's call: F_FULLFSYNC on darwin)
    monkeypatch.setattr(adapters, "_uv_fsync", fsync)
    monkeypatch.setattr(os, "replace", replace)
    assert _out(path)["result"] == "ok"
    assert events == ["fsync file", "replace cp.json", "fsync dir"]


def test_351_item1_a_failed_fsync_refuses_and_leaves_the_checkpoint(tmp_path, monkeypatch):
    """An fsync that fails (EIO) is the write's failure: the existing `checkpoint unwritable`
    sentence with the checkpoint's path, the temp removed, the checkpoint byte for byte."""
    import errno
    import os

    from bantamkit._generated import _ts2py_adapters as adapters

    path = _checkpoint(tmp_path / "cp.json")
    before = path.read_bytes()

    def fsync(fd):
        raise OSError(errno.EIO, os.strerror(errno.EIO))

    monkeypatch.setattr(adapters, "_uv_fsync", fsync)
    answer = _out(path)
    assert answer == {
        "result": "error",
        "reason": "checkpoint unwritable, last log line uncommitted: "
        f"[Errno 5] {os.strerror(errno.EIO)}: {str(path)!r}",
    }
    assert path.read_bytes() == before
    assert sorted(p.name for p in tmp_path.iterdir()) == ["cp.json", "cp.json.log.jsonl"]


def _sync_calls(monkeypatch, refuse=()):
    """Record the calls `_uv_fsync` makes (fcntl commands, os.fsync); `refuse` names the ones
    that fail with ENOTSUP / EIO, as a file system that does not support them would."""
    import errno
    import fcntl
    import os

    calls = []
    real_fcntl, real_fsync = fcntl.fcntl, os.fsync

    def fcntl_(fd, cmd, *rest):
        name = {fcntl.F_FULLFSYNC: "F_FULLFSYNC", 85: "F_BARRIERFSYNC"}.get(cmd)
        if name is None:
            return real_fcntl(fd, cmd, *rest)
        calls.append(name)
        if name in refuse:
            raise OSError(errno.ENOTSUP, os.strerror(errno.ENOTSUP))
        return real_fcntl(fd, cmd, *rest)

    def fsync(fd):
        calls.append("fsync")
        if "fsync" in refuse:
            raise OSError(errno.EIO, os.strerror(errno.EIO))
        return real_fsync(fd)

    monkeypatch.setattr(fcntl, "fcntl", fcntl_)
    monkeypatch.setattr(os, "fsync", fsync)
    return calls


@pytest.mark.skipif(sys.platform != "darwin", reason="F_FULLFSYNC is darwin's call only")
def test_j101x_the_checkpoint_fsync_is_a_full_flush_on_darwin(tmp_path, monkeypatch):
    """J101-X (item 2 of J101-R): Node's `fs.fsyncSync` is libuv's `uv__fs_fsync`, which on darwin
    is `fcntl(F_FULLFSYNC)` (the drive flushes its cache); Python's `os.fsync` is plain fsync(2),
    which does not. Both now make libuv's call. Mutation: `_uv_fsync` back to `os.fsync` and the
    calls below are `["fsync", "fsync"]`."""
    calls = _sync_calls(monkeypatch)
    assert _out(_checkpoint(tmp_path / "cp.json"))["result"] == "ok"
    assert calls == ["F_FULLFSYNC", "F_FULLFSYNC"]  # the temp, then its directory


@pytest.mark.skipif(sys.platform != "darwin", reason="the fallbacks are libuv's on darwin only")
def test_j101x_the_fsync_falls_back_as_libuv_does(tmp_path, monkeypatch):
    """Where the file system refuses F_FULLFSYNC, libuv asks for F_BARRIERFSYNC, then fsync(2),
    and reports the last call's error: here fsync's EIO, the existing `checkpoint unwritable`
    sentence."""
    import errno
    import os

    calls = _sync_calls(monkeypatch, refuse=("F_FULLFSYNC",))
    assert _out(_checkpoint(tmp_path / "a.json"))["result"] == "ok"
    assert calls == ["F_FULLFSYNC", "F_BARRIERFSYNC", "F_FULLFSYNC", "F_BARRIERFSYNC"]
    calls = _sync_calls(monkeypatch, refuse=("F_FULLFSYNC", "F_BARRIERFSYNC", "fsync"))
    path = _checkpoint(tmp_path / "b.json")
    answer = _out(path)
    assert calls == ["F_FULLFSYNC", "F_BARRIERFSYNC", "fsync"]
    assert answer["reason"] == (
        "checkpoint unwritable, last log line uncommitted: "
        f"[Errno 5] {os.strerror(errno.EIO)}: {str(path)!r}"
    )


@pytest.mark.skipif(sys.platform in ("darwin", "win32"), reason="POSIX off darwin: fsync(2) alone")
def test_j101x_the_fsync_is_plain_fsync_off_darwin(tmp_path, monkeypatch):
    """Linux and the other POSIX systems: libuv calls fsync(2), and so does `_uv_fsync`."""
    calls = _sync_calls(monkeypatch)
    assert _out(_checkpoint(tmp_path / "cp.json"))["result"] == "ok"
    assert calls == ["fsync", "fsync"]


def test_j101x_a_draft_to_an_existing_job_with_a_trailing_slash_is_refused(tmp_path):
    """J101-X (item 4 of J101-R): `draft(checkpoint='cp.json/')` beside a job overwrote it:
    `lexists('cp.json/')` is false (ENOTDIR) while the rename lands on `cp.json`. Mutation: drop
    the `pyLexists(real)` test in `draftWriteLocked` and `cp.json` holds the drafted job."""
    path = _checkpoint(tmp_path / "cp.json")
    before = path.read_bytes()
    cp = f"{path}/"
    briefs = str(tmp_path / "b")
    drafted = ops.draft(JOB, [TICKET], REPO, checkpoint=cp, briefs_dir=briefs, write=True)
    assert drafted == {
        "result": "error",
        "reason": f"checkpoint {cp} already exists; shiftwork_draft never overwrites a job",
        "written": [],
    }
    assert path.read_bytes() == before
    assert sorted(p.name for p in tmp_path.iterdir()) == ["cp.json"]


# ------------------------------------------------------------------------------------ item 5


def test_351_item5_a_lock_whose_pid_line_cannot_be_written_is_removed(tmp_path, monkeypatch):
    """Writing the holder's line into the new lock fails (ENOSPC): 0.40 raised out of clock_out
    and left the lock behind, blocking every writer for the stale window. Mutation: drop the
    `unlinkSync(lock)` in `acquireLock` and the lock stays (and the next clock_out waits)."""
    import errno
    import os
    import stat

    path = _checkpoint(tmp_path / "cp.json", ("A", "B"))
    Path(str(path) + ".log.jsonl").write_text(
        '{"event": "brief", "role": "implementer", "ts": "x", "unit": "B"}\n', encoding="utf-8"
    )
    real_write = os.write

    def write(fd, data):
        st = os.fstat(fd)
        if stat.S_ISREG(st.st_mode) and st.st_ino == _ino(tmp_path / "cp.json.lock"):
            raise OSError(errno.ENOSPC, os.strerror(errno.ENOSPC))
        return real_write(fd, data)

    before = path.read_bytes()
    log_before = Path(str(path) + ".log.jsonl").read_bytes()
    monkeypatch.setattr(os, "write", write)
    answer = _out(path)
    monkeypatch.setattr(os, "write", real_write)
    # J101-X (item 5 of J101-R): refused, nothing written (76a5d8a4 went on unlocked: `ok`)
    lock = os.path.join(os.path.realpath(tmp_path), "cp.json.lock")
    reason = f"checkpoint lock unwritable, nothing written: {lock}"
    assert answer == {"result": "error", "reason": reason}
    assert path.read_bytes() == before
    assert Path(str(path) + ".log.jsonl").read_bytes() == log_before
    assert not (tmp_path / "cp.json.lock").exists()
    monkeypatch.setattr(ops, "LOCK_WAIT_MS", 50)
    assert _out(path, "B")["result"] == "ok"
    assert _out(path)["result"] == "ok"


def _ino(path: Path) -> int | None:
    try:
        return path.stat().st_ino
    except OSError:
        return None


# ------------------------------------------------------------------------------------ item 2


def _dead_pid() -> int:
    """A pid no process holds: a child this test started and reaped."""
    import subprocess
    import sys

    child = subprocess.Popen([sys.executable, "-c", "0"])
    child.wait()
    return child.pid


def test_351_item2_a_dead_holder_on_this_host_is_taken_at_once(tmp_path, monkeypatch):
    """A fresh lock whose holder is dead (this host, a reaped pid) blocked every writer for the
    30 s stale window. Mutation: drop the `pidAlive(...) === false` arm of `lockIsStale` and this
    clock_out waits LOCK_WAIT_MS and answers `checkpoint locked by another clock-out`."""
    import socket
    import time

    path = _checkpoint(tmp_path / "cp.json")
    lock = tmp_path / "cp.json.lock"
    lock.write_text(f"{_dead_pid()}\n{socket.gethostname()}\n0123456789abcdef\n", encoding="utf-8")
    monkeypatch.setattr(ops, "LOCK_WAIT_MS", 3000)
    began = time.monotonic()
    assert _out(path)["result"] == "ok"
    assert time.monotonic() - began < 2.5
    assert not lock.exists()


def test_351_item2_a_holder_that_is_not_provably_dead_is_waited_on(tmp_path, monkeypatch):
    """A live holder here, a dead pid on another host and a 0.40.x lock (no host) are judged by
    age, and each of these is fresh: refused, the lock left as it was. (Garbage is refused at once
    since J101-X: `test_j101x_a_users_lock_file_is_refused_and_kept`.)"""
    import os
    import socket

    monkeypatch.setattr(ops, "LOCK_WAIT_MS", 50)
    for text in (
        f"{os.getpid()}\n{socket.gethostname()}\n0123456789abcdef\n",
        f"{_dead_pid()}\nhost-that-is-not-this-one.invalid\n0123456789abcdef\n",
        f"{_dead_pid()}\n",
    ):
        path = _checkpoint(tmp_path / "cp.json")
        lock = tmp_path / "cp.json.lock"
        lock.write_text(text, encoding="utf-8")
        answer = _out(path)
        assert answer["reason"].startswith("checkpoint locked by another clock-out"), (text, answer)
        assert lock.read_text(encoding="utf-8") == text
        lock.unlink()


def test_351_item2_a_live_0_40_holder_is_given_ten_windows(tmp_path, monkeypatch):
    """0.40.x never refreshes its lock, so its live holder is not robbed after one window (its
    rename would then overwrite the robber's write); after ten it is. Mutation: drop the
    `holder.legacy` arm of `lockIsStale` and the 100 s old lock below is taken."""
    import os
    import time

    monkeypatch.setattr(ops, "LOCK_WAIT_MS", 50)
    path = _checkpoint(tmp_path / "cp.json")
    lock = tmp_path / "cp.json.lock"
    lock.write_text(f"{os.getpid()}\n", encoding="utf-8")
    old = time.time() - 100
    os.utime(lock, (old, old))
    assert _out(path)["reason"].startswith("checkpoint locked by another clock-out")
    old = time.time() - 400
    os.utime(lock, (old, old))
    assert _out(path)["result"] == "ok"
    assert not lock.exists()


def test_j101x_a_users_lock_file_is_refused_and_kept(tmp_path, monkeypatch):
    """J101-X (item 3 of J101-R): `clock_out('yarn')` beside the user's hour-old `yarn.lock` judged
    that file a stale lock and DELETED it (0.40 and 76a5d8a4 alike), then answered `checkpoint
    unreadable`. A lock path holding a file no clock-out wrote is now refused at once, the file
    kept, whatever its age; an empty or half-written lock is still a clock-out's. Mutation: drop
    the `lockForeign` test in `acquireLock` and `yarn.lock` is gone."""
    import os
    import time

    monkeypatch.setattr(ops, "LOCK_WAIT_MS", 50)
    monkeypatch.chdir(tmp_path)
    user = tmp_path / "yarn.lock"
    user.write_text("# THIS IS AN AUTOGENERATED FILE.\n# yarn lockfile v1\n", encoding="utf-8")
    old = time.time() - 3600
    os.utime(user, (old, old))
    answer = ops.clock_out("yarn", "A", "done", {}, None)
    assert answer == {
        "result": "error",
        "reason": "checkpoint lock is a file no clock-out wrote, nothing written: "
        + os.path.join(os.path.realpath(tmp_path), "yarn.lock"),
    }
    drafted = ops.draft(JOB, [TICKET], REPO, checkpoint="yarn", briefs_dir="b", write=True)
    assert drafted["reason"] == answer["reason"] and drafted["written"] == []
    assert user.read_text(encoding="utf-8").startswith("# THIS IS")
    assert sorted(p.name for p in tmp_path.iterdir()) == ["yarn.lock"]
    for text in ("", "4242\nho"):
        path = _checkpoint(tmp_path / "cp.json")
        lock = tmp_path / "cp.json.lock"
        lock.write_text(text, encoding="utf-8")
        os.utime(lock, (old, old))
        assert _out(path)["result"] == "ok", text
        assert not lock.exists()


# ------------------------------------------------------------------------------------ item 3


def test_351_item3_a_steal_waits_for_the_marker_another_waiter_holds(tmp_path, monkeypatch):
    """A dead holder's lock is removed only by the waiter that holds `<lock>.steal`, and only if
    the lock is still the one it judged. Mutation: unlink the stale lock without the marker
    (2ea1bd8e's steal) and the first clock_out below takes the lock while another waiter (this
    process, alive) holds the marker."""
    import os
    import socket

    monkeypatch.setattr(ops, "LOCK_WAIT_MS", 50)
    path = _checkpoint(tmp_path / "cp.json")
    lock = tmp_path / "cp.json.lock"
    marker = tmp_path / "cp.json.lock.steal"
    here = socket.gethostname()
    lock.write_text(f"{_dead_pid()}\n{here}\n0123456789abcdef\n", encoding="utf-8")
    marker.write_text(f"{os.getpid()}\n{here}\nfedcba9876543210\n", encoding="utf-8")
    assert _out(path)["reason"].startswith("checkpoint locked by another clock-out")
    assert lock.exists() and marker.exists()
    marker.write_text(f"{_dead_pid()}\n{here}\nfedcba9876543210\n", encoding="utf-8")
    assert _out(path)["result"] == "ok"
    assert sorted(p.name for p in tmp_path.iterdir()) == ["cp.json", "cp.json.log.jsonl"]


def test_351_item3_a_holder_whose_lock_was_taken_writes_nothing(tmp_path, monkeypatch):
    """The fence: the lock is replaced by another writer's right after this one wrote it. Before,
    the clock_out wrote anyway and then unlinked the other writer's lock. Mutation: drop the
    `stillHeld` check before the temp and the answer is ok; drop it in `releaseLock` and the other
    writer's lock is unlinked."""
    import os
    import stat

    path = _checkpoint(tmp_path / "cp.json")
    before = path.read_bytes()
    lock = tmp_path / "cp.json.lock"
    robber = b"1\nrobber.invalid\nfedcba9876543210\n"
    real_write = os.write

    def write(fd, data):
        n = real_write(fd, data)
        st = os.fstat(fd)
        if stat.S_ISREG(st.st_mode) and st.st_ino == _ino(lock):
            lock.write_bytes(robber)
        return n

    monkeypatch.setattr(os, "write", write)
    answer = _out(path)
    monkeypatch.setattr(os, "write", real_write)
    assert answer == {
        "result": "error",
        "reason": f"checkpoint lock lost to another clock-out, last log line uncommitted: {lock}",
    }
    assert path.read_bytes() == before
    assert lock.read_bytes() == robber
    ledger = Path(str(path) + ".log.jsonl").read_text(encoding="utf-8")
    lines = [json.loads(x) for x in ledger.splitlines()]
    assert lines[-1]["event"] == "uncommitted" and lines[-1]["unit"] == "A"


def test_j101x_a_live_holder_here_is_waited_on_below_the_cap(tmp_path, monkeypatch):
    """J101-X (BLOCKER 1 of J101-R): a 1.0 lock naming this host and a live pid was taken once it
    was older than one window, so a holder frozen after its fence overwrote the taker's update.
    It is now waited on until `LOCK_LIVE_CAP_WINDOWS` (10) windows. Mutation: drop the
    `alive === true` arm of `lockIsStale` and the 100 s old lock below is taken."""
    import os
    import socket
    import time

    monkeypatch.setattr(ops, "LOCK_WAIT_MS", 50)
    path = _checkpoint(tmp_path / "cp.json")
    lock = tmp_path / "cp.json.lock"
    text = f"{os.getpid()}\n{socket.gethostname()}\n0123456789abcdef\n"
    lock.write_text(text, encoding="utf-8")
    old = time.time() - 100
    os.utime(lock, (old, old))
    assert _out(path)["reason"].startswith("checkpoint locked by another clock-out")
    assert lock.read_text(encoding="utf-8") == text
    old = time.time() - 400
    os.utime(lock, (old, old))
    assert _out(path)["result"] == "ok"
    assert not lock.exists()


def test_j101x_a_holder_whose_temp_was_swept_answers_lock_lost(tmp_path, monkeypatch):
    """J101-X: a holder frozen past the cap after its fence finds its lock taken and its temp
    swept when it renames. 76a5d8a4 answered `checkpoint unwritable, ... [Errno 2] No such file
    or directory: '<checkpoint>'`, naming a file that is there. Mutation: drop the `stillHeld`
    test in `clockOutLocked`'s catch and that sentence comes back."""
    import os

    path = _checkpoint(tmp_path / "cp.json")
    before = path.read_bytes()
    lock = tmp_path / "cp.json.lock"
    robber = b"1\nrobber.invalid\nfedcba9876543210\n"
    real_replace = os.replace

    def replace(a, b, *rest, **kw):
        if str(b) == str(path):
            lock.write_bytes(robber)
            os.unlink(a)
        return real_replace(a, b, *rest, **kw)

    monkeypatch.setattr(os, "replace", replace)
    answer = _out(path)
    monkeypatch.setattr(os, "replace", real_replace)
    assert answer == {
        "result": "error",
        "reason": f"checkpoint lock lost to another clock-out, last log line uncommitted: {lock}",
    }
    assert path.read_bytes() == before
    assert lock.read_bytes() == robber
    left = sorted(p.name for p in tmp_path.iterdir())
    assert left == ["cp.json", "cp.json.lock", "cp.json.log.jsonl"]


def test_j101x_a_draft_whose_lock_was_taken_writes_no_checkpoint(tmp_path, monkeypatch):
    """J101-X (item 7 of J101-R): the draft is fenced. Its lock is replaced by another writer's
    right after it wrote it; 76a5d8a4 renamed the checkpoint anyway. Mutation: drop the `held`
    fence in `landed` and the answer is a written draft."""
    import os
    import stat

    lock = tmp_path / "job.json.lock"
    robber = b"1\nrobber.invalid\nfedcba9876543210\n"
    real_write = os.write

    def write(fd, data):
        n = real_write(fd, data)
        st = os.fstat(fd)
        if stat.S_ISREG(st.st_mode) and st.st_ino == _ino(lock):
            lock.write_bytes(robber)
        return n

    monkeypatch.setattr(os, "write", write)
    drafted = ops.draft(
        JOB, [TICKET], REPO, checkpoint=str(tmp_path / "job.json"), briefs_dir=str(tmp_path / "b"),
        write=True,
    )
    monkeypatch.setattr(os, "write", real_write)
    held = os.path.join(os.path.realpath(tmp_path), "job.json.lock")
    assert drafted["result"] == "error"
    assert drafted["reason"] == (
        f"checkpoint lock lost to another clock-out, checkpoint not written: {held}"
    )
    assert not (tmp_path / "job.json").exists()
    assert lock.read_bytes() == robber


# ------------------------------------------------------------------------------------ item 4


def test_351_item4_a_holder_slower_than_the_window_keeps_its_lock_young(tmp_path, monkeypatch):
    """A clock-out longer than the stale window lost its lock to the first waiter that judged it
    by mtime. The holder now refreshes it every third of the window: here the rename sleeps three
    windows (`LOCK_STALE_MS` = 300) and the lock is younger than one when it wakes. Mutation:
    drop the `beatStart` in `acquireLock` and the lock is about 900 ms old."""
    import os
    import time

    monkeypatch.setattr(ops, "LOCK_STALE_MS", 300)
    path = _checkpoint(tmp_path / "cp.json")
    lock = tmp_path / "cp.json.lock"
    ages = []
    real_replace = os.replace

    def replace(a, b, *rest, **kw):
        if str(b) == str(path):
            time.sleep(0.9)
            ages.append(time.time() - lock.stat().st_mtime)
        return real_replace(a, b, *rest, **kw)

    monkeypatch.setattr(os, "replace", replace)
    assert _out(path)["result"] == "ok"
    assert len(ages) == 1 and ages[0] < 0.3, ages
    assert not lock.exists()


# ------------------------------------------------------------------------------------ item 6


def test_351_item6_only_a_dead_or_old_writers_temp_of_this_checkpoint_is_swept(tmp_path):
    """A killed writer's `<checkpoint>.<pid>.<8 hex>.tmp` stayed forever. Under the lock it is now
    removed when its pid is gone (`_dead_pid`) or it is older than the window; a live writer's
    young temp (pid 1), another checkpoint's temp, a name off the pattern and a
    directory are left. Mutation: drop `sweepLeftovers` and the dead writer's temp stays."""
    import os
    import time

    path = _checkpoint(tmp_path / "cp.json")
    dead, live = _dead_pid(), 1 if os.getpid() != 1 else 2
    names = {
        f"cp.json.{dead}.0badc0de.tmp": False,
        f"cp.json.{live}.0badc0de.tmp": True,
        f"cp.json.{live}.0badc0df.tmp": False,
        f"other.json.{dead}.0badc0de.tmp": True,
        f"cp.json.{dead}.notahex.tmp": True,
    }
    for name in names:
        (tmp_path / name).write_text('{"half":', encoding="utf-8")
    old = time.time() - 100
    os.utime(tmp_path / f"cp.json.{live}.0badc0df.tmp", (old, old))
    (tmp_path / f"cp.json.{dead}.0badc0dd.tmp").mkdir()
    assert _out(path)["result"] == "ok"
    for name, kept in names.items():
        assert (tmp_path / name).exists() is kept, name
    assert (tmp_path / f"cp.json.{dead}.0badc0dd.tmp").is_dir()
