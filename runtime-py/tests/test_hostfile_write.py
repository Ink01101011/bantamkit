"""How a host's file is replaced (`runtime-ts/src/hostfile.ts`, `writeHostFile`; #316 J105-PT87).

The Node half is `runtime-ts/test/hostfile-write.test.mjs`, test for test. A killed writer is a
child process that ends with `os._exit` inside the write, so nothing of its clean-up runs.
"""

from __future__ import annotations

import datetime
import errno
import os
import shutil
import signal
import subprocess
import sys
import time
from pathlib import Path

import pytest

from bantamkit import hostinstall as M

SRC = Path(M.__file__).resolve().parent.parent
MINE = '{"mcpServers": {"mine": {"env": {"KEY": "secret"}}}}\n'
posix = pytest.mark.skipif(sys.platform == "win32", reason="POSIX permission bits")

#: Writes the host file `argv[1]` and dies in it: at the first byte, or before the mode is carried.
KILLED = """
import os, sys
from pathlib import Path
from bantamkit import hostinstall
os.umask(0o022)
setattr(os, sys.argv[2], lambda *a, **k: os._exit(9))
hostinstall._write_config(Path(sys.argv[1]), {"theirs": 1})
"""


def _killed_writer(path: Path, at: str) -> None:
    env = {**os.environ, "PYTHONPATH": str(SRC)}
    done = subprocess.run([sys.executable, "-c", KILLED, str(path), at], env=env, check=False)
    assert done.returncode == 9


def _host_file(folder: Path) -> Path:
    path = folder / "mcp.json"
    path.write_bytes(MINE.encode())
    path.chmod(0o600)
    return path


def _beside(path: Path) -> list[str]:
    return sorted(p.name for p in path.parent.iterdir() if p != path)


def test_another_writers_half_written_temp_is_never_renamed_onto_the_file(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    path = _host_file(tmp_path)
    replace = os.replace

    def second_writer_first(src: str, dst: str) -> None:
        _killed_writer(path, "write")
        replace(src, dst)

    monkeypatch.setattr(os, "replace", second_writer_first)
    M._write_config(path, {"ours": 1})
    assert path.read_text(encoding="utf-8") == '{\n  "ours": 1\n}\n'
    assert len(_beside(path)) == 1  # the killed writer's own


@posix
def test_the_temp_has_the_old_files_mode_from_its_first_moment(tmp_path: Path) -> None:
    path = _host_file(tmp_path)
    _killed_writer(path, "chmod")
    (left,) = tmp_path.glob("*.bantamkit-tmp")
    assert left.stat().st_mode & 0o777 == 0o600
    assert path.read_text(encoding="utf-8") == MINE


@posix
def test_a_new_file_gets_the_umasks_mode(tmp_path: Path) -> None:
    before = os.umask(0o022)
    try:
        M._write_config(tmp_path / "mcp.json", {})
    finally:
        os.umask(before)
    assert (tmp_path / "mcp.json").stat().st_mode & 0o777 == 0o644


def test_a_rename_that_fails_leaves_the_file_and_no_temp(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    path = _host_file(tmp_path)

    def refuse(src: str, dst: str) -> None:
        raise PermissionError(errno.EACCES, "Permission denied", src)

    monkeypatch.setattr(os, "replace", refuse)
    with pytest.raises(M.InstallError, match="^cannot write "):
        M._write_config(path, {"ours": 1})
    assert path.read_text(encoding="utf-8") == MINE
    assert _beside(path) == []


def test_an_interrupted_write_leaves_the_file_and_no_temp(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Python only: a `KeyboardInterrupt` is no `Exception`."""
    path = _host_file(tmp_path)

    def interrupt(src: str, dst: str) -> None:
        raise KeyboardInterrupt

    monkeypatch.setattr(os, "replace", interrupt)
    with pytest.raises(KeyboardInterrupt):
        M._write_config(path, {"ours": 1})
    assert path.read_text(encoding="utf-8") == MINE
    assert _beside(path) == []


def test_only_a_temp_a_killed_run_left_is_removed(tmp_path: Path) -> None:
    path = _host_file(tmp_path)
    ended = subprocess.Popen([sys.executable, "-c", ""])
    ended.wait()
    old = time.time() - 7200
    gone = [f"mcp.json.{ended.pid}.0123abcd.bantamkit-tmp", "mcp.json.bantamkit-tmp"]
    kept = [
        f"mcp.json.{ended.pid}.89abcdef.bantamkit-tmp",  # young: a writer on another machine
        f"other.json.{ended.pid}.0123abcd.bantamkit-tmp",
        "mcp.json.mine.bantamkit-tmp",
    ]
    if sys.platform != "win32":  # Windows answers no pid
        kept.append(f"mcp.json.{os.getpid()}.0123abcd.bantamkit-tmp")
    for name in gone + kept:
        (tmp_path / name).write_text("{}", encoding="utf-8")
        if "89abcdef" not in name:
            os.utime(tmp_path / name, (old, old))
    M._write_config(path, {"ours": 1})
    assert _beside(path) == sorted(kept)


def test_a_dangling_link_at_the_backups_name_is_passed_over(tmp_path: Path) -> None:
    path = _host_file(tmp_path)
    dated = f"mcp.json.backup-{datetime.date.today().isoformat()}"
    try:
        (tmp_path / dated).symlink_to(tmp_path / "nowhere")
    except OSError:
        pytest.skip("no right to make a link")
    assert M._file.backup(str(path)) == str(tmp_path / f"{dated}.1")
    assert (tmp_path / f"{dated}.1").read_text(encoding="utf-8") == MINE
    assert not (tmp_path / "nowhere").exists()


#: Backs the file `argv[1]` up and is killed before `argv[2]` (a function of `os`) runs.
#: platform-checked: only a `@posix` test (a `skipif` on Windows) runs it.
KILLED_BACKUP = """
import os, signal, sys
from bantamkit import hostinstall
os.umask(0o022)
setattr(os, sys.argv[2], lambda *a, **k: os.kill(os.getpid(), signal.SIGKILL))
hostinstall._file.backup(sys.argv[1])
"""


@posix
@pytest.mark.parametrize("at", ["utime", "chmod"])
def test_the_backup_is_private_from_its_first_byte(tmp_path: Path, at: str) -> None:
    """#316 J105-PT88: `copy2` puts the mode on last."""
    path = _host_file(tmp_path)
    env = {**os.environ, "PYTHONPATH": str(SRC)}
    argv = [sys.executable, "-c", KILLED_BACKUP, str(path), at]
    # platform-checked: `@posix` above is a `skipif` on Windows, where there is no SIGKILL.
    assert subprocess.run(argv, env=env, check=False).returncode == -signal.SIGKILL
    (made,) = tmp_path.glob("*.backup-*")
    assert made.stat().st_mode & 0o077 == 0
    assert path.read_text(encoding="utf-8") == MINE


@posix
def test_the_backup_has_the_files_mode_and_never_replaces_another_runs(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    path = _host_file(tmp_path)
    taken = tmp_path / f"mcp.json.backup-{datetime.date.today().isoformat()}"
    real = os.open

    def other_first(name, *args, **kw):  # type: ignore[no-untyped-def]
        if str(name) == str(taken) and not taken.exists():
            taken.write_text("theirs", encoding="utf-8")
        return real(name, *args, **kw)

    monkeypatch.setattr(os, "open", other_first)
    with pytest.raises(M._file.InstallError) as e:
        M._file.backup(str(path))
    monkeypatch.undo()
    assert str(e.value) == f"cannot back up {path}: [Errno 17] File exists: '{taken}'"
    assert taken.read_text(encoding="utf-8") == "theirs"
    made = Path(M._file.backup(str(path)))
    assert made.stat().st_mode & 0o777 == 0o600
    assert made.read_text(encoding="utf-8") == path.read_text(encoding="utf-8") == MINE


@pytest.mark.parametrize("step", ["copyfile", "copystat"])
def test_a_backup_that_fails_leaves_the_file_and_no_copy(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, step: str
) -> None:
    path = _host_file(tmp_path)

    def full(src: str, dst: str, **kw: object) -> None:
        raise OSError(errno.ENOSPC, "No space left on device", dst)

    monkeypatch.setattr(shutil, step, full)
    with pytest.raises(M._file.InstallError, match="No space left on device"):
        M._file.backup(str(path))
    assert _beside(path) == []
    assert path.read_text(encoding="utf-8") == MINE


@posix
def test_a_file_that_cannot_be_read_is_the_one_the_error_names(tmp_path: Path) -> None:
    path = _host_file(tmp_path)
    path.chmod(0)  # platform-checked: `@posix` is a `skipif` on Windows
    if os.access(path, os.R_OK):
        pytest.skip("this user reads every file")
    with pytest.raises(M._file.InstallError) as e:
        M._file.backup(str(path))
    assert str(e.value) == f"cannot back up {path}: [Errno 13] Permission denied: '{path}'"
    assert _beside(path) == []
