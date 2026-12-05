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

import errno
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


# What `FSCTL_GET_REPARSE_POINT` reads at each link of NT_TABLE (J95-F: `lstatSync` asks it).
REPARSE_POINTS = {
    "/w/junction": (MOUNT_POINT, "\\??\\C:\\target"),
    "/w/dirlink": (SYMLINK, "\\??\\C:\\dir"),
    "/w/filelink": (SYMLINK, "file.txt"),
}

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
    monkeypatch.setattr(
        adapters, "_nt_reparse_point", lambda p: REPARSE_POINTS.get(p), raising=False
    )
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


# ---------------------------------------------------------------- J95-F (owner rulings 2026-12-05:
# W1-W3 and win32 realpath "as Node"). libuv 1.52.1 src/win/fs.c, quoted in the adapters:
# `fs__scandir` types ANY reparse point UV__DT_LINK (W1); `fs__stat_handle` reports a reparse point
# as a link only when `fs__readlink_handle` reads it, else `fs__stat_impl(req, 0)` follows it (W2);
# `fs__readlink_handle` strips `\??\` (W3). Each case is red on J95-J's code (`_nt_link`: every
# name surrogate a link; `os.readlink`'s `\\?\` form; `os.path.realpath`). Unmeasured on Windows:
# the real-junction test above is the CI job's.

APPEXECLINK = 0x8000001B  # IO_REPARSE_TAG_APPEXECLINK
LX_SYMLINK = 0xA000001D  # IO_REPARSE_TAG_LX_SYMLINK
CLOUD = 0x9000001A  # IO_REPARSE_TAG_CLOUD_6, not a name surrogate
OTHER_SURROGATE = 0xA0000019  # IO_REPARSE_TAG_GLOBAL_REPARSE, a name surrogate libuv does not read
DEVICE = 0x40  # FILE_ATTRIBUTE_DEVICE

W2_LSTAT = {
    "/w/sym-any": _st(stat.S_IFLNK | 0o666, REPARSE, SYMLINK),
    "/w/junction-drive": _st(stat.S_IFDIR | 0o777, DIRECTORY | REPARSE, MOUNT_POINT),
    "/w/junction-volume": _st(stat.S_IFDIR | 0o777, DIRECTORY | REPARSE, MOUNT_POINT),
    "/w/lx": _st(stat.S_IFLNK | 0o666, REPARSE, LX_SYMLINK),
    "/w/lx-invalid": _st(stat.S_IFLNK | 0o666, REPARSE, LX_SYMLINK),
    "/w/alias": _st(stat.S_IFREG | 0o666, REPARSE, APPEXECLINK),
    "/w/alias-relative": _st(stat.S_IFREG | 0o666, REPARSE, APPEXECLINK),
    "/w/surrogate": _st(stat.S_IFDIR | 0o777, DIRECTORY | REPARSE, OTHER_SURROGATE),
    "/w/cloud": _st(stat.S_IFREG | 0o666, REPARSE, CLOUD),
}
W2_POINTS = {
    "/w/sym-any": (SYMLINK, "..\\rel\\x"),
    "/w/junction-drive": (MOUNT_POINT, "\\??\\D:\\t"),
    "/w/junction-volume": (MOUNT_POINT, "\\??\\Volume{0b1e2c3d-0000-0000-0000-000000000000}\\"),
    "/w/lx": (LX_SYMLINK, b"/mnt/c/t"),
    # J95-X: a WSL target holding an invalid UTF-8 byte; libuv's length is the 8 bytes.
    "/w/lx-invalid": (LX_SYMLINK, b"/mnt/c/\xff"),
    "/w/alias": (APPEXECLINK, ["Pkg", "App", "C:\\Program Files\\WindowsApps\\a.exe", "0"]),
    "/w/alias-relative": (APPEXECLINK, ["Pkg", "App", "a.exe", "0"]),
    "/w/surrogate": (OTHER_SURROGATE, None),
    "/w/cloud": (CLOUD, None),
}
# what `os.stat` (following) answers for the reparse points libuv follows
W2_FOLLOWED = {
    "/w/junction-volume": _st(stat.S_IFDIR | 0o777, DIRECTORY),
    "/w/alias-relative": _st(stat.S_IFREG | 0o666, 0),
    "/w/surrogate": _st(stat.S_IFDIR | 0o777, DIRECTORY),
    "/w/cloud": _st(stat.S_IFREG | 0o666, 0),
}
# (isDirectory, isFile, isSymbolicLink, size) as libuv's lstat answers each
W2_NODE = {
    "/w/sym-any": (False, False, True, 8),
    "/w/junction-drive": (False, False, True, 4),
    "/w/junction-volume": (True, False, False, 0),
    "/w/lx": (False, False, True, 8),
    "/w/lx-invalid": (False, False, True, 8),
    "/w/alias": (False, False, True, 34),
    "/w/alias-relative": (False, True, False, 0),
    "/w/surrogate": (True, False, False, 0),
    "/w/cloud": (False, True, False, 0),
}


class _FakeNtFollow(_FakeNtStat):
    def stat(self, p: str) -> SimpleNamespace:
        return _with_times(W2_FOLLOWED[p])


@pytest.mark.parametrize("bigint", [False, True])
@pytest.mark.parametrize("path", sorted(W2_LSTAT))
def test_w2_lstat_sync_on_nt_is_a_link_only_where_libuv_reads_one(
    monkeypatch: pytest.MonkeyPatch, path: str, bigint: bool
) -> None:
    monkeypatch.setattr(adapters, "_os", _FakeNtFollow(W2_LSTAT))
    monkeypatch.setattr(adapters, "_nt_reparse_point", lambda p: W2_POINTS.get(p), raising=False)
    value = adapters.lstat_sync(path, {"bigint": True}) if bigint else adapters.lstat_sync(path)
    size = int(str(value.size).rstrip("n")) if bigint else value.size
    assert (*_types(value), size) == W2_NODE[path]


def test_w3_readlink_sync_on_nt_strips_the_nt_prefix_as_libuv(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    table = {
        "/w/j": (MOUNT_POINT, "\\??\\C:\\t"),
        "/w/s": (SYMLINK, "\\??\\C:\\t"),
        "/w/unc": (SYMLINK, "\\??\\UNC\\srv\\share\\x"),
        "/w/nt": (SYMLINK, "\\??\\GLOBALROOT\\x"),
        "/w/rel": (SYMLINK, "a\\b"),
    }
    stats = dict.fromkeys(table, JUNCTION)
    stats["/w/vol"] = JUNCTION
    monkeypatch.setattr(adapters, "_os", _FakeNtStat(stats))
    table["/w/vol"] = (MOUNT_POINT, "\\??\\Volume{x}\\")
    monkeypatch.setattr(adapters, "_nt_reparse_point", lambda p: table.get(p), raising=False)
    got = {p: adapters.readlink_sync(p) for p in sorted(table) if p != "/w/vol"}
    assert got == {
        "/w/j": "C:\\t",
        "/w/nt": "\\??\\GLOBALROOT\\x",
        "/w/rel": "a\\b",
        "/w/s": "C:\\t",
        "/w/unc": "\\\\srv\\share\\x",
    }
    with pytest.raises(OSError) as e:
        adapters.readlink_sync("/w/vol")
    assert e.value.errno == errno.EINVAL


def test_w2_readlink_of_a_wsl_symlink_decodes_its_bytes_as_node(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # J95-X: libuv answers the target bytes, Node makes a string of them as UTF-8 (U+FFFD for an
    # invalid byte); J95-F's code answered the surrogateescape code point U+DCFF.
    monkeypatch.setattr(adapters, "_os", _FakeNtStat({"/w/lx-invalid": W2_LSTAT["/w/lx-invalid"]}))
    monkeypatch.setattr(adapters, "_nt_reparse_point", lambda p: W2_POINTS.get(p), raising=False)
    assert adapters.readlink_sync("/w/lx-invalid") == "/mnt/c/\ufffd"


def test_nt_reparse_point_hands_the_handle_over_as_a_handle(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # J95-X: `CreateFileW`, `DeviceIoControl` and `CloseHandle` declared, so a HANDLE above 2**31
    # travels as a pointer-sized HANDLE, not ctypes' default C int. A fake kernel32 records what
    # each declared function receives (ctypes' own conversion of the declared argtypes).
    import ctypes
    import struct
    from ctypes import wintypes

    big = 2**40 + 4
    seen: dict[str, object] = {}

    class _Fn:
        def __init__(self, name: str, answer):
            self.name, self.answer = name, answer
            self.argtypes = None
            self.restype = None

        def __call__(self, *args):
            assert self.argtypes is not None and len(args) == len(self.argtypes), self.name
            for t, a in zip(self.argtypes, args, strict=True):
                if a is not None:
                    t.from_param(a)  # raises where the declared type cannot carry the value
            seen[self.name] = args
            return self.answer(*args)

    def ioctl(handle, code, _i, _n, buf, size, got, _o):
        head = struct.pack("<IHH", SYMLINK, 12, 0) + struct.pack("<HHHHI", 0, 4, 4, 4, 0)
        body = head + "C:\\t".encode("utf-16-le")[:8]
        ctypes.memmove(buf, body, len(body))
        got._obj.value = len(body)
        return 1

    kernel32 = SimpleNamespace(
        CreateFileW=_Fn("CreateFileW", lambda *a: big),
        DeviceIoControl=_Fn("DeviceIoControl", ioctl),
        CloseHandle=_Fn("CloseHandle", lambda h: 1),
    )
    monkeypatch.setattr(ctypes, "WinDLL", lambda *a, **k: kernel32, raising=False)
    monkeypatch.setattr(adapters, "_NT_KERNEL32", [])
    point = adapters._nt_reparse_point("C:\\w\\l")
    assert point is not None and point[0] == SYMLINK
    assert kernel32.DeviceIoControl.argtypes[0] is wintypes.HANDLE
    assert kernel32.CloseHandle.argtypes == (wintypes.HANDLE,)
    assert kernel32.CreateFileW.restype is wintypes.HANDLE
    assert seen["DeviceIoControl"][0] == big and seen["CloseHandle"] == (big,)


class _FakeNtScandirW1:
    name = "nt"

    def __init__(self, entries: dict[str, SimpleNamespace]):
        self.entries = entries

    @contextmanager
    def scandir(self, p: str):
        yield [_FakeEntry(k, v) for k, v in self.entries.items()]

    def __getattr__(self, attr: str):
        return getattr(os, attr)


def test_w1_dirent_on_nt_types_any_reparse_point_a_link(monkeypatch: pytest.MonkeyPatch) -> None:
    entries = {
        "cloud": _st(stat.S_IFREG | 0o666, REPARSE, CLOUD),
        "cloud-dir": _st(stat.S_IFDIR | 0o777, DIRECTORY | REPARSE, CLOUD),
        "alias": _st(stat.S_IFREG | 0o666, REPARSE, APPEXECLINK),
        "junction": JUNCTION,
        "device": _st(stat.S_IFCHR | 0o666, DEVICE),
        "dir": PLAIN_DIR,
        "file": PLAIN_FILE,
    }
    monkeypatch.setattr(adapters, "_os", _FakeNtScandirW1(entries))
    got = {d.name: _types(d) for d in adapters.readdir_sync("/w", {"withFileTypes": True})}
    assert got == {
        "cloud": (False, False, True),
        "cloud-dir": (False, False, True),
        "alias": (False, False, True),
        "junction": (False, False, True),
        "device": (False, False, False),
        "dir": (True, False, False),
        "file": (False, True, False),
    }


class _FakeNtPath:
    name = "nt"

    class path:  # noqa: N801 - stands for `os.path`
        @staticmethod
        def realpath(p: str) -> str:
            return "OS.PATH.REALPATH"

    def __getattr__(self, attr: str):
        return getattr(os, attr)


def test_win32_native_realpath_is_node_realdir(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(adapters, "_os", _FakeNtPath())
    monkeypatch.setattr(adapters, "path_resolve", lambda p: "RESOLVED " + p)
    monkeypatch.setattr(adapters, "realpath_sync_native", lambda p: "NATIVE " + p)
    assert adapters.hook_native_realpath("C:\\x") == "NATIVE C:\\x"

    def refused(p: str) -> str:
        raise FileNotFoundError(2, "No such file or directory", p)

    monkeypatch.setattr(adapters, "realpath_sync_native", refused)
    assert adapters.hook_native_realpath("C:\\x") == "RESOLVED C:\\x"


@pytest.mark.skipif(os.name != "nt", reason="a real volume reparse read needs Windows")
def test_w2_w3_a_real_junction_reads_as_libuv(tmp_path: Path) -> None:
    import _winapi  # type: ignore[import-not-found]

    target = tmp_path / "target"
    target.mkdir()
    _winapi.CreateJunction(str(target), str(tmp_path / "j"))
    assert adapters.readlink_sync(str(tmp_path / "j")) == str(target)
    st = adapters.lstat_sync(str(tmp_path / "j"))
    assert _types(st) == (False, False, True)
    assert st.size == len(str(target).encode("utf-8"))
