"""Every file this package replaces as a whole goes through `storage/tempfile.ts` (#316 J105-PT112):
a new file with a random name, created exclusively. `runtime-ts/test/storage-tempfile.test.mjs` asks
the port the same."""

import errno
import io
import json
import os
import re
import stat
from pathlib import Path

import pytest

from bantamkit import hookadapter, skillreport
from bantamkit._generated import _crabpot_adapters, graph, lock, retention, retentionfs
from bantamkit.memory import queries
from bantamkit.memory.store import MemoryStore
from bantamkit.storage.coldindex import ColdIndex
from bantamkit.storage.hotindex import HotIndex
from bantamkit.touch import bashturn
from bantamkit.touch import log as touchlog

posix = pytest.mark.skipif(os.name == "nt", reason="links and mode bits are POSIX")
NOW = "2026-10-16T12:00:00.000Z"
#: Larger than any system's highest pid, so no process has it.
DEAD = 2_000_000_000
FULL = OSError(errno.ENOSPC, "No space left on device")


@pytest.fixture
def bed(tmp_path, monkeypatch):
    (tmp_path / ".bantamkit").mkdir()
    for name in ("HOME", "USERPROFILE", "TOOL_METRICS_DIR"):
        monkeypatch.setenv(name, str(tmp_path))
    for name in ("BANTAMKIT_RETENTION", "BANTAMKIT_SKILL_AUDIT"):
        monkeypatch.setenv(name, "on")
    monkeypatch.delenv("BANTAMKIT_INDEX_DIR", raising=False)
    return tmp_path


def _sidecar(home):
    queries.write_entries(queries.sidecar_path(home, home), {"a": (["what is a"], "sha")})


def _terms(home):
    _sidecar(home)
    queries.layer_terms(home, home)


def _cold(home):
    doc = {"file": "a.md", "name": "a", "description": "release", "type": "project"}
    doc |= {"keywords": [], "links": [], "created": "", "body": ""}
    ColdIndex("t", home).add({"a": doc})


def _hot(home):
    MemoryStore(home / "store").save("project", "a", "the release", "b")
    HotIndex(home / "store", "facts", home, home / "index").refresh("full")


def _usage(home):
    projects = home / ".claude" / "projects" / "p"
    projects.mkdir(parents=True)
    (projects / "live.jsonl").write_text("{}\n", encoding="utf-8")
    line = json.dumps({"session": "live", "pad": "x" * 200}) + "\n"
    (home / "events.jsonl").write_text(line * 20_000, encoding="utf-8")
    event = {"hook_event_name": "PostToolUse", "tool_name": "Glob", "session_id": "live"}
    hookadapter.run_hook(io.StringIO(json.dumps({**event, "cwd": str(home)})))


#: Each writer, and the files it replaces.
WRITERS = {
    "the skill audit": (["skill-audit.json"], lambda h: skillreport.daily(h, None, NOW)),
    "the query sidecar": (["<sha>.json"], _sidecar),
    "the term cache": (["<sha>.json", "<sha>.qterms.json"], _terms),
    "the cold index": (["manifest.json", "seg-000001.json", "shard-*.json"], _cold),
    "the hot index": (["<sha>.v6.head", "<sha>.v6.p*", "<sha>.v6.d*"], _hot),
    "the retention record": (
        ["retention.json"],
        lambda h: retention.child_sweep([str(h / "root"), str(h)], NOW),
    ),
    "the job archive": (
        ["j.json.gz"],
        lambda h: retentionfs.retention_fs["writeArchive"](str(h / "archive" / "j.json.gz"), b"x"),
    ),
    "the usage log": (["events.jsonl"], _usage),
    "the shell turn": (
        ["ledger-s.turn.json"],
        lambda h: bashturn.save_turn(str(h), "s", {"a": [1, 2]}, 1),
    ),
    "the turn count": (["ledger-s.seq.json"], lambda h: touchlog.next_seq(str(h), "s")),
    "the touch graph": (
        ["r.json"],
        lambda h: graph.TouchGraph(str(h), {"id": "r", "top": str(h)}).write("{}"),
    ),
}


@pytest.mark.parametrize("what", WRITERS)
def test_a_replacement_goes_through_a_new_file_with_a_random_name(bed, monkeypatch, what):
    targets, write = WRITERS[what]
    made, landed = set(), set()
    real_open, real_replace = os.open, os.replace

    def opened(path, flags, *rest, **named):
        if flags & os.O_EXCL:
            made.add(path)
        return real_open(path, flags, *rest, **named)

    def replaced(source, target):
        if "facts" not in Path(target).parts and Path(target).name != "index.md":
            assert source in made, f"{source} was not created exclusively"
            assert re.fullmatch(rf"\.{os.getpid()}\.[0-9a-f]{{8}}\.tmp", source[len(target) :])
            name = re.sub(r"^[0-9a-f]{16}\.", "<sha>.", Path(target).name)
            name = re.sub(r"\.v6\.([pd])[0-9]+$", r".v6.\1*", name)
            landed.add(re.sub(r"-[0-9]{2}\.json$", "-*.json", name))
        return real_replace(source, target)

    with monkeypatch.context() as patch:
        patch.setattr(os, "open", opened)
        patch.setattr(os, "replace", replaced)
        write(bed)
    assert set(targets) <= landed
    assert list(bed.rglob("*.tmp")) == []


@posix
def test_a_link_at_the_very_name_is_refused(bed, monkeypatch):
    from bantamkit._generated import tempfile

    victim, file = bed / "user.md", bed / "f.json"
    victim.write_text("keep", encoding="utf-8")
    planted = bed / f"f.json.{os.getpid()}.01020304.tmp"
    planted.symlink_to(victim)
    monkeypatch.setattr(tempfile, "random_bytes", lambda *_: bytes([1, 2, 3, 4]))
    with pytest.raises(FileExistsError):
        tempfile.replace_file(str(file), "mine")
    assert victim.read_text(encoding="utf-8") == "keep"
    assert planted.is_symlink() and not file.exists()


@posix
def test_the_mode_of_a_replacement(bed):
    from bantamkit._generated.tempfile import replace_file

    file = bed / "f.json"

    def mode():
        return stat.S_IMODE(file.lstat().st_mode)

    replace_file(str(file), "é\ud800")
    assert mode() == 0o600 and file.read_bytes() == "é\ufffd".encode()
    # platform-checked: `posix` skips this on Windows, which has no mode bits to keep
    file.chmod(0o644)
    replace_file(str(file), b"\x00\xff")
    assert mode() == 0o644 and file.read_bytes() == b"\x00\xff"
    replace_file(str(file), "", 0o600)
    assert mode() == 0o600
    file.rename(bed / "target")
    file.symlink_to(bed / "target")
    replace_file(str(file), "x")
    assert not file.is_symlink() and (bed / "target").read_bytes() == b""


@pytest.mark.parametrize("error", [FULL, KeyboardInterrupt()])
@pytest.mark.parametrize("step", ["write", "replace", "written"])
def test_a_replacement_that_fails_leaves_the_old_file_and_no_temp(bed, monkeypatch, step, error):
    from bantamkit._generated.tempfile import replace_file

    file = bed / "f.json"
    file.write_text("old", encoding="utf-8")

    def fail(*_):
        raise error

    with monkeypatch.context() as patch, pytest.raises(type(error)):
        if step != "written":
            patch.setattr(_crabpot_adapters._os, step, fail)
        replace_file(str(file), "new", 0o600, *([fail] if step == "written" else []))
    assert file.read_text(encoding="utf-8") == "old"
    assert sorted(p.name for p in bed.iterdir()) == [".bantamkit", "f.json"]


@posix
def test_the_sweep_removes_both_forms_of_name_of_dead_processes_only(bed):
    gone = [f"a.json.{DEAD}.0badc0de.tmp", f"a.json.{DEAD}.tmp"]
    kept = [
        f"a.json.{os.getpid()}.0badc0de.tmp",  # this process
        f"a.json.{os.getppid()}.tmp",
        "a.json.1.tmp",  # another user's process: it may not be asked, but it lives
        f"b.json.{DEAD}.0badc0de.tmp",  # another file's
        f"a.json.{DEAD}.0badc0d.tmp",  # seven digits
        f"a.json.{DEAD}.0BADC0DE.tmp",
        "a.json.0badc0de.tmp",  # no pid
        f"{DEAD}.0badc0de.tmp",
        f".{DEAD}.tmp",
        ".tmp",
    ]
    for name in gone + kept:
        (bed / name).write_bytes(b"partial")
        os.utime(bed / name, (1, 1))
    (bed / f"a.json.{DEAD + 1}.0badc0de.tmp").write_bytes(b"too young")
    (bed / f"a.json.{DEAD + 2}.0badc0de.tmp").mkdir()
    (bed / f"a.json.{DEAD + 3}.0badc0de.tmp").symlink_to("nowhere")
    before = set(os.listdir(bed))
    assert list(lock.remove_stale_temps(str(bed), lambda base, *_: base == "a.json")) == gone
    assert set(os.listdir(bed)) == before - set(gone)
