"""A head's first line is read on its own; the second is read when something asks for it, and only
from a file that still begins with that first line.

Mirrors runtime-ts/test/storage-hotindex-prefix.test.mjs. The answers are compared with a
whole-file reader's: the same module with its first-line read answering nothing, which reads every
head whole. `BANTAMKIT_BASE_SRC=<a release's runtime-py/src>` compares with that release instead.
"""

from __future__ import annotations

import builtins
import inspect
import json
import os
import subprocess
import sys
import time
from pathlib import Path

import pytest

from bantamkit._generated import hotindex as _g
from bantamkit.storage import HotIndex
from bantamkit.storage.hotindex import dumps, head_text

BASE = os.environ.get("BANTAMKIT_BASE_SRC")


def _fact(store, name, desc):
    (store / "facts" / f"{name}.md").write_text(
        f"---\nname: {name}\ndescription: {desc}\ntype: project\ncreated: '2026-10-15'\n"
        f"last_recalled: null\nlinks: []\n---\n\nbody\n",
        encoding="utf-8",
    )


def _number(i):
    return f"fact-{i:05d}"


class Bed:
    """A store of `n` facts with its index built."""

    def __init__(self, tmp_path, n, name_of=_number):
        self.t = tmp_path
        self.store = tmp_path / "s"
        (self.store / "facts").mkdir(parents=True)
        for i in range(n):
            _fact(self.store, name_of(i), f"release notes topic{i % 7} ปล่อย")
        first = self.make()
        first.refresh("full")
        self.head = first.path
        self.dir = self.head.parent

    def make(self):
        return HotIndex(self.store, "facts", self.t / "home")


def _snapshot(folder):
    return {f.name: f.read_bytes() for f in folder.iterdir()}


def _restore(folder, held):
    for f in folder.iterdir():
        f.unlink()
    for name, data in held.items():
        (folder / name).write_bytes(data)


def observe(store, home):
    """Everything a caller can ask, first line first; then the head left on disk. Its source is
    also run against a release, so it imports what it uses."""
    import json

    from bantamkit.storage import HotIndex

    hi = HotIndex(store, "facts", home)
    out = {"refresh": hi.refresh("fast")}
    out["names"] = list(hi.names())
    out["cols"] = hi.cols()
    out["segments"] = list(hi.segments(["release", "topic3", "ปล", "absent"]).items())
    out["lens_total"] = list(hi.lens_total())
    out["head_print"] = hi.head_print()
    out["skipped"] = list(hi.skipped.items())
    out["docs"] = list(hi.docs().items())
    out["df"] = list(hi.df().items())
    out["lens"] = [hi.lens(name) for name in out["names"][:3]]
    out["full"] = hi.refresh("full")
    out["head"] = hi.path.read_text(encoding="utf-8")
    return json.loads(json.dumps(out, ensure_ascii=False))


def _release(b):
    """`observe` in a process that imports the release at `BASE`."""
    script = (
        "import json, sys, time\n"
        "time.time = lambda: 1_800_000_000.0\n"
        "time.time_ns = lambda: 1_800_000_000_000_000_000\n"
        f"{inspect.getsource(observe)}"
        "sys.stdout.write(json.dumps(observe(sys.argv[1], sys.argv[2])))\n"
    )
    env = {**os.environ, "PYTHONPATH": BASE}
    done = subprocess.run(
        [sys.executable, "-c", script, str(b.store), str(b.t / "home")],
        env=env, capture_output=True, text=True, encoding="utf-8", check=True,
    )
    return json.loads(done.stdout)


def _same(b, monkeypatch):
    """The reader under test and the whole-file reader answer `b`'s index, as it stands, alike."""
    held = _snapshot(b.dir)
    with monkeypatch.context() as m:
        m.setattr(time, "time", lambda: 1_800_000_000.0)
        m.setattr(time, "time_ns", lambda: 1_800_000_000_000_000_000)
        got = observe(b.store, b.t / "home")
        _restore(b.dir, held)
        if BASE:
            want = _release(b)
        else:
            m.setattr(_g, "_first_line", lambda p: None)
            want = observe(b.store, b.t / "home")
    _restore(b.dir, held)
    assert got == want


def _block(length):
    size = 4096
    while size < length:
        size *= 2
    return size


def _counted(b, monkeypatch, fn):
    """What `fn` reads of the head, and that every handle it opened on it is closed."""
    opened, total = set(), [0]
    real_open, real_pread = os.open, os.pread
    real_file = builtins.open

    def open_(p, *args, **kw):
        fd = real_open(p, *args, **kw)
        opened.discard(fd)  # a number that was closed and is given again
        if os.fspath(p) == str(b.head):
            opened.add(fd)
        return fd

    def is_open(fd):
        # By the number: a whole read is closed by its file object, not by `os.close`.
        try:
            return os.path.samestat(os.fstat(fd), os.stat(b.head))
        except OSError:
            return False

    def pread(fd, length, offset):
        data = real_pread(fd, length, offset)
        if fd in opened:
            total[0] += len(data)
        return data

    def file(p, *args, **kw):
        # A whole read of the head would add the whole file to the count.
        if not isinstance(p, int) and os.fspath(p) == str(b.head):
            total[0] += b.head.stat().st_size
        return real_file(p, *args, **kw)

    with monkeypatch.context() as m:
        m.setattr(os, "open", open_)
        m.setattr(os, "pread", pread)
        m.setattr(builtins, "open", file)
        result = fn()
    assert not [fd for fd in opened if is_open(fd)], "a handle was left open"
    return result, total[0]


@pytest.mark.skipif(not hasattr(os, "pread"), reason="counts the positioned reads")
@pytest.mark.parametrize("n", [1, 97, 1000, 10000])
def test_a_lookup_reads_the_first_lines_blocks_and_answers_the_same(tmp_path, monkeypatch, n):
    b = Bed(tmp_path, n)
    size, line = b.head.stat().st_size, b.head.read_bytes().index(b"\n") + 1
    result, read = _counted(b, monkeypatch, lambda: len(b.make().names()))
    assert result == n
    assert read == min(size, _block(line))
    _same(b, monkeypatch)
    _fact(b.store, "added", "a new one")
    _same(b, monkeypatch)


def _one_line(raw):
    return dumps(json.loads(raw)).encode()


DAMAGE = {
    "version 4": lambda raw: raw.replace(b'"version":5', b'"version":4'),
    "truncated in line 1": lambda raw: raw[: raw.index(b"\n") // 2],
    "truncated before the newline": lambda raw: raw[: raw.index(b"\n")],
    "truncated in line 2": lambda raw: raw[: raw.index(b"\n") + 40],
    "line 1 alone": lambda raw: raw[: raw.index(b"\n") + 1],
    "empty": lambda raw: b"",
    "NUL in line 1": lambda raw: raw[:20] + bytes(3) + raw[23:],
    "NUL in line 2": lambda raw: raw[:-20] + bytes(3) + raw[-17:],
    "all NUL": lambda raw: bytes(len(raw)),
    "line 1 not UTF-8": lambda raw: raw[:20] + b"\xff" + raw[21:],
    "line 2 not UTF-8": lambda raw: raw[:-20] + b"\xff" + raw[-19:],
    "one line": _one_line,
    "one line and a newline": lambda raw: _one_line(raw) + b"\n",
    "one line and more": lambda raw: _one_line(raw) + b"\nmore",
    "not a head": lambda raw: b'{"a":1,\n"b":2}',
    "a newline first": lambda raw: b"\n" + raw,
}


@pytest.mark.parametrize("what", DAMAGE)
def test_a_damaged_head_is_as_for_a_whole_read(tmp_path, monkeypatch, what):
    for n in (1, 97):
        b = Bed(tmp_path / str(n), n)
        b.head.write_bytes(DAMAGE[what](b.head.read_bytes()))
        _same(b, monkeypatch)


def test_a_head_that_cannot_be_read_or_is_a_folder_is_as_for_a_whole_read(tmp_path):
    b = Bed(tmp_path, 3)
    if getattr(os, "getuid", lambda: 1)() != 0 and os.name != "nt":
        b.head.chmod(0)
        assert b.make().refresh("fast") == "rebuilt"
        b.head.chmod(0o600)
    b.head.unlink()
    b.head.mkdir()
    hi = b.make()
    assert (hi.refresh("fast"), hi.persisted, len(hi.names())) == ("rebuilt", False, 3)


WAITS = """
import os, sys
from bantamkit.storage import HotIndex
store, home, when = sys.argv[1:]
hi = HotIndex(store, "facts", home)
if when == "later":
    hi.cols()
    os.unlink(hi.path)
    os.mkfifo(hi.path)
    print(len(hi.docs()))
else:
    print(hi.refresh("fast"), len(hi.names()), len(hi.docs()))
"""


@pytest.mark.skipif(not hasattr(os, "mkfifo"), reason="no pipes with a name")
def test_a_pipe_at_the_heads_path_is_a_damaged_head_and_nobody_waits(tmp_path):
    b = Bed(tmp_path, 3)

    def ask(when):
        argv = [sys.executable, "-c", WAITS, str(b.store), str(b.t / "home"), when]
        ran = subprocess.run(argv, capture_output=True, encoding="utf-8", timeout=20)
        return ran.stdout.split()

    b.head.unlink()
    os.mkfifo(b.head)
    assert ask("now") == ["rebuilt", "3", "3"]
    assert b.head.is_file()
    assert ask("later") == ["3"]


@pytest.mark.skipif(not hasattr(os, "pread"), reason="counts the positioned reads")
def test_a_first_line_without_an_end_is_looked_for_in_8_mb(tmp_path, monkeypatch):
    b = Bed(tmp_path, 3)
    b.head.write_bytes(b" " * (20 << 20))
    asked, real = [], os.pread

    def pread(fd, length, offset):
        asked.append(length)
        return real(fd, length, offset)

    with monkeypatch.context() as m:
        m.setattr(os, "pread", pread)
        assert b.make().refresh("fast") == "rebuilt"
    assert sum(asked) == 8 << 20


@pytest.mark.skipif(not hasattr(os, "pread"), reason="counts the positioned reads")
@pytest.mark.parametrize(("mb", "whole"), [(3, False), (9, True)])
def test_a_long_first_line_is_found_in_parts_or_whole(tmp_path, monkeypatch, mb, whole):
    b = Bed(tmp_path, 3)
    text = b.head.read_bytes()
    b.head.write_bytes(text.replace(b"{", b"{" + b" " * (mb << 20), 1) + b" " * (20 << 20))
    result, read = _counted(b, monkeypatch, lambda: b.make().refresh("fast"))
    assert result == "fresh"
    assert (read > 20 << 20) == whole


def test_thai_names_with_a_character_cut_by_the_block_edge(tmp_path, monkeypatch):
    cut = False
    # Each more `x` shifts every later byte, so some width puts a Thai character across byte 4096.
    for pad in range(3):
        first = "0" * (pad + 1)
        b = Bed(tmp_path / str(pad), 160, lambda i, f=first: f"{'บันทึกความจำ' if i else f}-{i}")
        raw = b.head.read_bytes()
        assert raw.index(b"\n") > 4096
        cut = cut or (raw[4096] & 0xC0) == 0x80
        _same(b, monkeypatch)
    assert cut, "no width cut a character"


@pytest.mark.skipif(not hasattr(os, "pread"), reason="replaces the positioned reads")
def test_a_short_or_failing_read_falls_back_to_a_whole_read(tmp_path, monkeypatch):
    b = Bed(tmp_path, 97)
    real = os.pread

    def short(fd, length, offset):
        return real(fd, min(length, 100), offset)

    def failing(fd, length, offset):
        raise OSError(5, "boom")

    for pread in (short, failing):
        with monkeypatch.context() as m:
            m.setattr(os, "pread", pread)
            result, _ = _counted(b, m, lambda: len(b.make().names()))
        assert result == 97


def _version(text, tag, line1=True):
    """The head's text with `tag` as every doc's description, and as the only type when `line1`."""
    v = json.loads(text)
    if line1:
        v["cols"]["types"] = [tag]
    for doc in v["docs"].values():
        doc["description"] = tag
    return head_text(v)


def _replace(file, text):
    """A head put in place as the index writes it: a new file renamed over the old."""
    step = Path(f"{file}.next")
    step.write_text(text, encoding="utf-8", newline="")
    os.replace(step, file)


def _held(hi):
    """The docs' tag and then the columns', from the data held once the second line is in."""
    docs = {d["description"] for d in hi.docs_unchecked().values()}
    return hi.cols()["types"][0], docs


def test_a_head_replaced_between_the_two_reads_is_read_again_as_a_whole(tmp_path):
    b = Bed(tmp_path, 5)
    text = b.head.read_text(encoding="utf-8")
    _replace(b.head, _version(text, "v1"))
    hi = b.make()
    assert hi.cols()["types"][0] == "v1"
    _replace(b.head, _version(text, "v2"))
    assert next(iter(hi.docs().values()))["description"] == "v2"
    assert hi.cols()["types"][0] == "v2"
    assert b.head.read_text(encoding="utf-8") == _version(text, "v2")


def test_a_head_with_the_same_first_line_and_another_second_is_that_file(tmp_path):
    b = Bed(tmp_path, 5)
    text = b.head.read_text(encoding="utf-8")
    _replace(b.head, _version(text, "v1", line1=False))
    hi = b.make()
    hi.cols()
    _replace(b.head, _version(text, "v2", line1=False))
    assert _held(hi) == ("project", {"v2"})


def test_a_refresh_that_patches_takes_both_lines_from_the_head_on_disk(tmp_path):
    b = Bed(tmp_path, 5)
    text = b.head.read_text(encoding="utf-8")
    hi = b.make()
    assert hi.refresh("fast") == "fresh"
    _replace(b.head, _version(text, "v2"))
    assert hi._js.withTail(hi._js.data)["cols"]["types"][0] == "v2"


def test_a_head_deleted_between_the_two_reads_is_rebuilt_from_the_files(tmp_path):
    b = Bed(tmp_path, 5)
    hi = b.make()
    assert len(hi.cols()["name"]) == 5
    b.head.unlink()
    assert len(hi.docs()) == 5
    assert b.head.exists()


WRITER = """
import os, sys, time
head, stop, *files = sys.argv[1:]
texts = [open(f, "rb").read() for f in files]
for i in range(1000):
    with open(head + ".next", "wb") as out:
        out.write(texts[i % len(texts)])
    os.replace(head + ".next", head)
    time.sleep(0.001)
open(stop, "w").close()
"""


def test_a_writer_replaces_the_head_1000_times_while_a_reader_completes_it(tmp_path):
    b = Bed(tmp_path, 97)
    text = b.head.read_text(encoding="utf-8")
    tags = ["v0", "v1", "v2", "v3"]
    files = []
    for tag in tags:
        files.append(tmp_path / tag)
        files[-1].write_text(_version(text, tag), encoding="utf-8", newline="")
    _replace(b.head, _version(text, "v0"))
    stop = tmp_path / "stop"
    writer = subprocess.Popen(
        [sys.executable, "-c", WRITER, str(b.head), str(stop), *map(str, files)]
    )
    loads = moved = 0
    try:
        deadline = time.monotonic() + 120
        while not stop.exists() and time.monotonic() < deadline:
            hi = b.make()
            before = hi.cols()["types"][0]
            assert before in tags
            time.sleep(0.001)
            tag, docs = _held(hi)
            assert docs == {tag}, "a first line of one version with a second of another"
            loads += 1
            moved += tag != before
    finally:
        writer.wait(timeout=120)
    assert writer.returncode == 0
    assert loads > 20 and moved > 0, (loads, moved)
