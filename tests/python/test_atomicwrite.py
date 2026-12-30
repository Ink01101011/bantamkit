"""`memory/atomicwrite.ts`, generated: a file is replaced as a whole or not at all (J105-PT24).

The Node twin is `runtime-ts/test/atomicwrite.test.mjs`.
"""

from __future__ import annotations

import os
import re
import signal
import subprocess
import sys

import pytest

from bantamkit._generated.atomicwrite import py_write_text_atomic
from bantamkit.memory import MemoryStore

posix = pytest.mark.skipif(os.name == "nt", reason="signals and mode bits are POSIX")


@posix
def test_a_kill_between_the_write_and_the_rename_leaves_the_old_file(tmp_path):
    MemoryStore(tmp_path).save("project", "one", "the one fact of this store", "old")
    before = {p.name: p.read_bytes() for p in tmp_path.rglob("*") if p.is_file()}
    # platform-checked: `@posix` above is a `skipif` on Windows, where there is no SIGKILL.
    script = (
        "import os, signal, sys\n"
        "from bantamkit.memory import MemoryStore\n"
        "os.replace = lambda *a: os.kill(os.getpid(), signal.SIGKILL)\n"
        "MemoryStore(sys.argv[1]).save('project', 'one', 'the one fact of this store', 'new')\n"
    )
    done = subprocess.run([sys.executable, "-c", script, str(tmp_path)], check=False)
    assert done.returncode == -signal.SIGKILL
    after = {p.name: p.read_bytes() for p in tmp_path.rglob("*") if p.is_file()}
    left = sorted(after.keys() - before.keys())
    assert {name: after[name] for name in before} == before
    # the temp holds the whole new file: the kill came after the write
    # and the lock the killed process held, which a later writer takes over once it is old
    assert left.pop() == "store.lock"
    assert len(left) == 1 and re.fullmatch(r"one\.md\.\d+\.[0-9a-f]{8}\.tmp", left[0])
    assert b"new" in after[left[0]]


@pytest.mark.parametrize("error", [PermissionError(13, "Permission denied"), KeyboardInterrupt()])
def test_a_rename_that_fails_leaves_the_old_file_and_no_temp(tmp_path, monkeypatch, error):
    target = tmp_path / "f.md"
    target.write_text("old", encoding="utf-8")

    def refuse(*_):
        raise error

    monkeypatch.setattr(os, "replace", refuse)
    with pytest.raises(type(error)):
        py_write_text_atomic(str(target), "new")
    assert os.listdir(tmp_path) == ["f.md"]
    assert target.read_text(encoding="utf-8") == "old"


def test_a_write_that_fails_names_no_file_and_leaves_no_temp(tmp_path, monkeypatch):
    def full(*_):
        raise OSError(28, "No space left on device")

    monkeypatch.setattr(os, "write", full)
    with pytest.raises(OSError) as caught:
        py_write_text_atomic(str(tmp_path / "f.md"), "new")
    monkeypatch.undo()
    assert str(caught.value) == "[Errno 28] No space left on device"
    assert os.listdir(tmp_path) == []


def test_an_open_that_fails_names_the_temp(tmp_path):
    with pytest.raises(FileNotFoundError) as caught:
        py_write_text_atomic(str(tmp_path / "none" / "f.md"), "new")
    assert re.search(r"f\.md\.\d+\.[0-9a-f]{8}\.tmp$", caught.value.filename)


@posix
def test_the_mode_is_the_umasks(tmp_path):
    for mask, mode in ((0o022, 0o644), (0o077, 0o600)):
        old = os.umask(mask)
        try:
            py_write_text_atomic(str(tmp_path / f"{mask}.md"), "x")
        finally:
            os.umask(old)
        assert os.stat(tmp_path / f"{mask}.md").st_mode & 0o777 == mode
