"""J94-OF (owner ruling 2026-12-04, G6 finding 12): the Windows branch of the `fs.rmSync`
adapter's `_remove_all` never enters a directory junction.

`os.lstat` on Windows reports a junction (`IO_REPARSE_TAG_MOUNT_POINT`) as `S_IFDIR`: CPython sets
`S_IFLNK` only for `IO_REPARSE_TAG_SYMLINK`. J94-4's walk took that for a directory, listed it
(Windows lists the TARGET's entries) and removed them; MSVC's `std::filesystem::remove_all`, which
Node's `rmSync` calls, removes a symlink or junction as the link. The first test drives the
Windows branch on any OS with a faked `os` (junction-shaped `lstat` results); the second makes a
real junction and runs only where `os.name == "nt"`, so the Windows CI job measures it.
"""

from __future__ import annotations

import os
import posixpath
import stat
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace

import pytest

from bantamkit._generated import _ts2py_adapters as adapters

DIRECTORY = stat.FILE_ATTRIBUTE_DIRECTORY
REPARSE = stat.FILE_ATTRIBUTE_REPARSE_POINT
MOUNT_POINT = 0xA0000003  # IO_REPARSE_TAG_MOUNT_POINT (winnt.h)
SYMLINK = 0xA000000C  # IO_REPARSE_TAG_SYMLINK


def _st(mode: int, attributes: int, tag: int = 0) -> SimpleNamespace:
    return SimpleNamespace(st_mode=mode, st_file_attributes=attributes, st_reparse_tag=tag)


PLAIN_DIR = _st(stat.S_IFDIR | 0o777, DIRECTORY)
PLAIN_FILE = _st(stat.S_IFREG | 0o666, 0)
# what CPython's `os.lstat` answers on Windows for each kind of link
JUNCTION = _st(stat.S_IFDIR | 0o777, DIRECTORY | REPARSE, MOUNT_POINT)
DIR_SYMLINK = _st(stat.S_IFLNK | 0o777, DIRECTORY | REPARSE, SYMLINK)
FILE_SYMLINK = _st(stat.S_IFLNK | 0o666, REPARSE, SYMLINK)


class _FakeNt:
    """`os` as the Windows branch sees it: `lstat` from a table, `scandir` listing a directory
    (a junction or directory link lists its target's entries, as Windows does), and every
    `rmdir` / `unlink` recorded instead of done."""

    name = "nt"
    path = posixpath

    def __init__(self, stats: dict[str, SimpleNamespace], listings: dict[str, list[str]]):
        self.stats = stats
        self.listings = listings
        self.listed: list[str] = []
        self.removed: list[tuple[str, str]] = []

    def lstat(self, p: str) -> SimpleNamespace:
        if p not in self.stats:
            raise FileNotFoundError(2, "No such file or directory", p)
        return self.stats[p]

    @contextmanager
    def scandir(self, p: str):
        self.listed.append(p)
        yield [SimpleNamespace(name=n) for n in self.listings.get(p, [])]

    def rmdir(self, p: str) -> None:
        self.removed.append(("rmdir", p))

    def unlink(self, p: str) -> None:
        self.removed.append(("unlink", p))


def _skill_with_links() -> _FakeNt:
    target = ["keep.txt", "sub"]
    return _FakeNt(
        {
            "/w/skill": PLAIN_DIR,
            "/w/skill/SKILL.md": PLAIN_FILE,
            "/w/skill/j": JUNCTION,
            "/w/skill/d": DIR_SYMLINK,
            "/w/skill/f": FILE_SYMLINK,
            "/w/skill/j/keep.txt": PLAIN_FILE,
            "/w/skill/j/sub": PLAIN_DIR,
            "/w/skill/d/keep.txt": PLAIN_FILE,
            "/w/skill/d/sub": PLAIN_DIR,
        },
        {"/w/skill": ["SKILL.md", "j", "d", "f"], "/w/skill/j": target, "/w/skill/d": target},
    )


def test_remove_all_on_nt_removes_a_junction_as_the_link(monkeypatch: pytest.MonkeyPatch) -> None:
    fake = _skill_with_links()
    monkeypatch.setattr(adapters, "_os", fake)
    assert adapters._remove_all("/w/skill") is None
    assert fake.listed == ["/w/skill"], "a link was entered: its target's entries were listed"
    assert fake.removed == [
        ("unlink", "/w/skill/SKILL.md"),
        ("rmdir", "/w/skill/j"),
        ("rmdir", "/w/skill/d"),
        ("unlink", "/w/skill/f"),
        ("rmdir", "/w/skill"),
    ]


def test_rm_sync_on_nt_of_a_junction_itself_removes_only_the_junction(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    fake = _skill_with_links()
    monkeypatch.setattr(adapters, "_os", fake)
    adapters.rm_sync("/w/skill/j", {"recursive": True, "force": True})
    assert fake.listed == []
    assert fake.removed == [("rmdir", "/w/skill/j")]


def test_remove_all_on_nt_still_walks_a_plain_directory(monkeypatch: pytest.MonkeyPatch) -> None:
    fake = _FakeNt(
        {"/w/a": PLAIN_DIR, "/w/a/b": PLAIN_DIR, "/w/a/b/c.txt": PLAIN_FILE},
        {"/w/a": ["b"], "/w/a/b": ["c.txt"]},
    )
    monkeypatch.setattr(adapters, "_os", fake)
    assert adapters._remove_all("/w/a") is None
    assert fake.listed == ["/w/a", "/w/a/b"]
    assert fake.removed == [("unlink", "/w/a/b/c.txt"), ("rmdir", "/w/a/b"), ("rmdir", "/w/a")]


@pytest.mark.skipif(os.name != "nt", reason="a real directory junction needs Windows")
def test_remove_all_a_real_junction_keeps_its_target(tmp_path: Path) -> None:
    import _winapi  # type: ignore[import-not-found]

    target = tmp_path / "target"
    (target / "sub").mkdir(parents=True)
    (target / "keep.txt").write_text("kept", encoding="utf-8")
    (target / "sub" / "deep.txt").write_text("kept", encoding="utf-8")
    skill = tmp_path / "skill"
    skill.mkdir()
    (skill / "SKILL.md").write_text("x", encoding="utf-8")
    _winapi.CreateJunction(str(target), str(skill / "j"))
    alone = tmp_path / "alone"
    _winapi.CreateJunction(str(target), str(alone))

    adapters.rm_sync(str(skill), {"recursive": True, "force": True})
    adapters.rm_sync(str(alone), {"recursive": True, "force": True})

    assert not os.path.lexists(skill)
    assert not os.path.lexists(alone)
    assert (target / "keep.txt").read_text(encoding="utf-8") == "kept"
    assert (target / "sub" / "deep.txt").read_text(encoding="utf-8") == "kept"


# ---------------------------------------------------------------- J95-J (owner ruling 2026-12-04:
# fix before 1.0.0): the `Stats` (from `lstatSync`) and `Dirent` adapters call a junction a link.
#
# libuv 1.52.1 (Node v26.13.0), src/win/fs.c: `lstat` of a reparse point it can read as a link (a
# symlink, a `\??\X:\` junction) is `S_IFLNK` ("The only reparse points we care about are symlinks
# and mount points, both of which are treated as POSIX symlinks"), and `scandir` types an entry
# with FILE_ATTRIBUTE_REPARSE_POINT `UV__DT_LINK`. So Node answers `isSymbolicLink() === true`,
# `isDirectory() === false` for a junction, where CPython's `os.lstat` / `DirEntry` answer
# `S_IFDIR` (S_IFLNK only for IO_REPARSE_TAG_SYMLINK, on 3.11 through 3.14).


def _with_times(st: SimpleNamespace) -> SimpleNamespace:
    return SimpleNamespace(**vars(st), st_mtime_ns=1_500_000_000, st_size=0, st_ino=7)


class _FakeNtStat:
    """`os` as the Windows branch of `lstatSync` sees it: `name` "nt", `lstat` from a table, the
    rest the real module's."""

    def __init__(self, stats: dict[str, SimpleNamespace]):
        self.name = "nt"
        self.stats = stats

    def lstat(self, p: str) -> SimpleNamespace:
        return _with_times(self.stats[p])

    def __getattr__(self, attr: str):
        return getattr(os, attr)


def _types(value) -> tuple[bool, bool, bool]:
    return (value.isDirectory(), value.isFile(), value.isSymbolicLink())


NT_TABLE = {
    "/w/dir": PLAIN_DIR,
    "/w/file": PLAIN_FILE,
    "/w/junction": JUNCTION,
    "/w/dirlink": DIR_SYMLINK,
    "/w/filelink": FILE_SYMLINK,
}
# (isDirectory, isFile, isSymbolicLink) as Node answers each on Windows
NODE_LSTAT = {
    "/w/dir": (True, False, False),
    "/w/file": (False, True, False),
    "/w/junction": (False, False, True),
    "/w/dirlink": (False, False, True),
    "/w/filelink": (False, False, True),
}


@pytest.mark.parametrize("bigint", [False, True])
@pytest.mark.parametrize("path", sorted(NT_TABLE))
def test_lstat_sync_on_nt_answers_a_link_as_node(
    monkeypatch: pytest.MonkeyPatch, path: str, bigint: bool
) -> None:
    monkeypatch.setattr(adapters, "_os", _FakeNtStat(NT_TABLE))
    value = adapters.lstat_sync(path, {"bigint": True}) if bigint else adapters.lstat_sync(path)
    assert _types(value) == NODE_LSTAT[path]
    assert type(value)._js_name == ("BigIntStats" if bigint else "Stats")


class _FakeEntry:
    """A `DirEntry` as CPython builds it on Windows from the find data: `is_symlink()` only for
    IO_REPARSE_TAG_SYMLINK, `is_dir(follow_symlinks=False)` from FILE_ATTRIBUTE_DIRECTORY, and
    `stat(follow_symlinks=False)` the cached `win32_lstat` (no system call)."""

    def __init__(self, name: str, st: SimpleNamespace):
        self.name = name
        self._st = st

    def is_symlink(self) -> bool:
        return stat.S_ISLNK(self._st.st_mode)

    def is_dir(self, *, follow_symlinks: bool = True) -> bool:
        assert follow_symlinks is False
        return stat.S_ISDIR(self._st.st_mode)

    def is_file(self, *, follow_symlinks: bool = True) -> bool:
        assert follow_symlinks is False
        return stat.S_ISREG(self._st.st_mode)

    def stat(self, *, follow_symlinks: bool = True) -> SimpleNamespace:
        assert follow_symlinks is False
        return self._st


class _FakeNtScandir:
    name = "nt"

    @contextmanager
    def scandir(self, p: str):
        yield [_FakeEntry(posixpath.basename(k), v) for k, v in NT_TABLE.items()]

    def __getattr__(self, attr: str):
        return getattr(os, attr)


def test_readdir_sync_with_file_types_on_nt_answers_a_link_as_node(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(adapters, "_os", _FakeNtScandir())
    got = {d.name: _types(d) for d in adapters.readdir_sync("/w", {"withFileTypes": True})}
    assert got == {posixpath.basename(k): v for k, v in NODE_LSTAT.items()}


@pytest.mark.skipif(os.name != "nt", reason="a real directory junction needs Windows")
def test_a_real_junction_is_a_link_to_lstat_and_readdir(tmp_path: Path) -> None:
    import _winapi  # type: ignore[import-not-found]

    target = tmp_path / "target"
    target.mkdir()
    (tmp_path / "file.txt").write_text("x", encoding="utf-8")
    _winapi.CreateJunction(str(target), str(tmp_path / "j"))

    assert _types(adapters.lstat_sync(str(tmp_path / "j"))) == (False, False, True)
    assert _types(adapters.lstat_sync(str(tmp_path / "j"), {"bigint": True})) == (
        False,
        False,
        True,
    )
    # `statSync` follows the junction: its target, a directory, on both sides
    assert _types(adapters.stat_sync(str(tmp_path / "j"))) == (True, False, False)
    got = {d.name: _types(d) for d in adapters.readdir_sync(str(tmp_path), {"withFileTypes": True})}
    assert got == {
        "target": (True, False, False),
        "file.txt": (False, True, False),
        "j": (False, False, True),
    }
    # `rmSync(junction, {force: true})` removes the link, never its target
    adapters.rm_sync(str(tmp_path / "j"), {"force": True})
    assert not os.path.lexists(tmp_path / "j")
    assert target.is_dir()


def test_rm_sync_force_on_nt_removes_a_junction_as_node(monkeypatch: pytest.MonkeyPatch) -> None:
    """J95-J: `fs.rmSync(junction, {force: true})` (no `recursive`). Node's
    `validateRmOptionsSync` asks `lstatSync(path).isDirectory()`, false for a junction (libuv's
    `S_IFLNK`), and `binding.rmSync`'s `symlink_status` is MSVC's `file_type::junction`, not
    `directory`, so no EISDIR: `std::filesystem::remove` removes the junction. The adapter took
    `os.lstat`'s `S_IFDIR` for a directory and raised IsADirectoryError."""
    fake = _skill_with_links()
    fake.strerror = os.strerror  # type: ignore[attr-defined]
    monkeypatch.setattr(adapters, "_os", fake)
    adapters.rm_sync("/w/skill/j", {"force": True})
    assert fake.listed == []
    assert fake.removed == [("rmdir", "/w/skill/j")]


def test_rm_sync_force_on_nt_still_refuses_a_plain_directory(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    fake = _skill_with_links()
    fake.strerror = os.strerror  # type: ignore[attr-defined]
    monkeypatch.setattr(adapters, "_os", fake)
    with pytest.raises(IsADirectoryError):
        adapters.rm_sync("/w/skill", {"force": True})
    assert fake.removed == []
