"""#351 (J101-1): the shift-work checkpoint's write and lock durability, one test per item.

Each test names the mutation that turns it red. The cross-runtime half is `--suite shiftwork` /
`--suite shiftwork-draft` (`j101/...` specs in `tools/conformance/lib/shiftwork_j93.mjs`); these
hold the Python surface (`bantamkit.shiftwork`) on its own. Every test works in `tmp_path`.
"""

from __future__ import annotations

import json
from pathlib import Path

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


# ------------------------------------------------------------------------------------ item 1


def test_351_item1_temp_is_fsynced_before_the_rename_and_the_directory_after(tmp_path, monkeypatch):
    """The checkpoint temp reaches the disk before its name replaces the checkpoint, and the
    rename is made durable by fsyncing the directory. Mutation: write the temp with
    `pyWriteTextExclusive` again (no fsync), or drop `pyFsyncDir`, and the order below breaks."""
    import os
    import stat

    path = _checkpoint(tmp_path / "cp.json")
    events = []
    real_fsync, real_replace = os.fsync, os.replace

    def fsync(fd):
        kind = "dir" if stat.S_ISDIR(os.fstat(fd).st_mode) else "file"
        events.append(f"fsync {kind}")
        return real_fsync(fd)

    def replace(a, b, **kw):
        events.append(f"replace {Path(b).name}")
        return real_replace(a, b, **kw)

    monkeypatch.setattr(os, "fsync", fsync)
    monkeypatch.setattr(os, "replace", replace)
    assert _out(path)["result"] == "ok"
    assert events == ["fsync file", "replace cp.json", "fsync dir"]


def test_351_item1_a_failed_fsync_refuses_and_leaves_the_checkpoint(tmp_path, monkeypatch):
    """An fsync that fails (EIO) is the write's failure: the existing `checkpoint unwritable`
    sentence with the checkpoint's path, the temp removed, the checkpoint byte for byte."""
    import errno
    import os

    path = _checkpoint(tmp_path / "cp.json")
    before = path.read_bytes()

    def fsync(fd):
        raise OSError(errno.EIO, os.strerror(errno.EIO))

    monkeypatch.setattr(os, "fsync", fsync)
    answer = _out(path)
    assert answer == {
        "result": "error",
        "reason": "checkpoint unwritable, last log line uncommitted: "
        f"[Errno 5] {os.strerror(errno.EIO)}: {str(path)!r}",
    }
    assert path.read_bytes() == before
    assert sorted(p.name for p in tmp_path.iterdir()) == ["cp.json", "cp.json.log.jsonl"]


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

    monkeypatch.setattr(os, "write", write)
    assert _out(path)["result"] == "ok"
    monkeypatch.setattr(os, "write", real_write)
    assert not (tmp_path / "cp.json.lock").exists()
    monkeypatch.setattr(ops, "LOCK_WAIT_MS", 50)
    assert _out(path, "B")["result"] == "ok"


def _ino(path: Path) -> int | None:
    try:
        return path.stat().st_ino
    except OSError:
        return None
