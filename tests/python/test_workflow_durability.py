"""The Python half of the job file's durability: a write reaches the disk before its name does.

The rules are the generated store's (`runtime-ts/test/workflow-store.test.mjs` holds them on Node);
these hold the hand-written call under it, `_uv_fsync`, which makes the calls libuv makes.
"""

from __future__ import annotations

import errno
import os
import stat
import sys
from pathlib import Path

import pytest

from bantamkit import workflowtools
from bantamkit._generated import _crabpot_adapters as adapters


@pytest.fixture
def job(tmp_path) -> Path:
    answer = workflowtools.run_workflow_tool(
        "workflow_draft",
        {
            "repo": str(tmp_path),
            "job": {"id": "job1", "goal": "g"},
            "units": [{"id": "A", "title": "a"}],
            "write": True,
        },
    )
    assert answer["result"] == "written", answer
    return tmp_path / ".workflow" / "jobs" / "job1.json"


def _block(job: Path) -> dict:
    return workflowtools.run_workflow_tool(
        "workflow_change",
        {"state": str(job), "op": "block", "args": {"unit": "A", "reason": "r"}},
    )


def test_the_file_is_synced_before_the_rename_and_the_folder_after(job, monkeypatch):
    events = []
    real_fsync, real_replace = adapters._uv_fsync, os.replace

    def fsync(fd):
        events.append("fsync folder" if stat.S_ISDIR(os.fstat(fd).st_mode) else "fsync file")
        return real_fsync(fd)

    def replace(a, b, **kw):
        events.append(f"replace {Path(b).name}")
        return real_replace(a, b, **kw)

    monkeypatch.setattr(adapters, "_uv_fsync", fsync)
    monkeypatch.setattr(os, "replace", replace)
    assert _block(job)["result"] == "changed"
    at = events.index("replace job1.json")
    assert events[at - 1 : at + 2] == ["fsync file", "replace job1.json", "fsync folder"], events


def test_a_failed_sync_refuses_and_leaves_the_job(job, monkeypatch):
    before = job.read_bytes()
    names = sorted(p.name for p in job.parent.iterdir())

    def fsync(fd):
        raise OSError(errno.EIO, os.strerror(errno.EIO))

    monkeypatch.setattr(adapters, "_uv_fsync", fsync)
    answer = _block(job)
    assert answer["result"] == "error", answer
    assert os.strerror(errno.EIO).lower() in answer["reason"].lower()
    assert job.read_bytes() == before
    assert sorted(p.name for p in job.parent.iterdir()) == names


def _sync_calls(monkeypatch, refuse=()) -> list[str]:
    """Record the calls `_uv_fsync` makes; `refuse` names the ones that fail with ENOTSUP / EIO, as
    on a file system that does not support them."""
    import fcntl

    calls = []
    real_fcntl, real_fsync = fcntl.fcntl, os.fsync

    def fcntl_(fd, cmd, *rest):
        name = {getattr(fcntl, "F_FULLFSYNC", None): "F_FULLFSYNC", 85: "F_BARRIERFSYNC"}.get(cmd)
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
def test_the_sync_is_a_full_flush_on_darwin(job, monkeypatch):
    """Node's `fs.fsyncSync` is `fcntl(F_FULLFSYNC)` on darwin; `os.fsync` is not."""
    calls = _sync_calls(monkeypatch)
    assert _block(job)["result"] == "changed"
    assert set(calls) == {"F_FULLFSYNC"}


@pytest.mark.skipif(sys.platform != "darwin", reason="the fallbacks are libuv's on darwin only")
def test_the_sync_falls_back_as_libuv_does(job, monkeypatch):
    calls = _sync_calls(monkeypatch, refuse=("F_FULLFSYNC",))
    assert _block(job)["result"] == "changed"
    assert calls == ["F_FULLFSYNC", "F_BARRIERFSYNC"] * (len(calls) // 2) and calls
    calls = _sync_calls(monkeypatch, refuse=("F_FULLFSYNC", "F_BARRIERFSYNC", "fsync"))
    assert _block(job)["result"] == "error"
    assert calls[:3] == ["F_FULLFSYNC", "F_BARRIERFSYNC", "fsync"]


@pytest.mark.skipif(sys.platform in ("darwin", "win32"), reason="POSIX off darwin: fsync(2) alone")
def test_the_sync_is_plain_fsync_off_darwin(job, monkeypatch):
    calls = _sync_calls(monkeypatch)
    assert _block(job)["result"] == "changed"
    assert set(calls) == {"fsync"}


@pytest.mark.parametrize("links", [True, False])
def test_a_lock_is_never_there_without_its_line_where_the_disk_has_hard_links(
    job, monkeypatch, links
):
    lock = Path(f"{job}.lock")
    seen = {"writes": 0, "empty": 0}
    real_write = os.write

    def write(fd, data):
        seen["writes"] += 1
        if lock.exists() and lock.stat().st_size == 0:
            seen["empty"] += 1  # killed here, it would stay so
        return real_write(fd, data)

    def no_link(*args, **kw):
        raise PermissionError(errno.EPERM, "Operation not permitted")

    monkeypatch.setattr(os, "write", write)
    if not links:
        monkeypatch.setattr(os, "link", no_link)
    assert _block(job)["result"] == "changed"
    assert seen["writes"] > 0
    assert seen["empty"] == (0 if links else 1)
    assert os.listdir(job.parent) == ["job1.json"]
