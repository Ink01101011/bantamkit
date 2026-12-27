"""The head of the hot index is read whole and believed only whole: what a recall reads of it,
what a damaged one costs, and what a reader holds when another writes.

Mirrors runtime-ts/test/storage-hotindex-prefix.test.mjs. There is no read of a first line on its
own any more, so what tested its blocks, its 8 MB limit and the read of a second line is gone: the
head's print (below, `DAMAGE`) is what tells a torn or a mixed head now.
"""

from __future__ import annotations

import builtins
import hashlib
import json
import os
import subprocess
import sys
import time
from pathlib import Path

import pytest

from bantamkit.storage import HotIndex
from bantamkit.storage.hotindex import dumps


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


def _printed(body):
    return f"{hashlib.sha256(body.encode()).hexdigest()[:16]}\n{body}"


def _answers(hi):
    """What a caller can ask of an index that was just refreshed."""
    hi.refresh("fast")
    names = sorted(hi.names())
    return {
        "names": names,
        "docs": hi.docs(),
        "df": hi.df(),
        "postings": hi.postings(),
        "lens": [hi.lens(name) for name in names[:3]],
        "lens_total": list(hi.lens_total()),
        "skipped": hi.skipped,
    }


def _opened(monkeypatch, fn):
    """The files of an index that `fn` opened."""
    seen = set()
    real_open, real_file = os.open, builtins.open

    def note(p):
        if not isinstance(p, int) and ".v6." in os.fspath(p):
            seen.add(os.fspath(p).rsplit(".v6.", 1)[1])

    def open_(p, *args, **kw):
        note(p)
        return real_open(p, *args, **kw)

    def file(p, *args, **kw):
        note(p)
        return real_file(p, *args, **kw)

    with monkeypatch.context() as m:
        m.setattr(os, "open", open_)
        m.setattr(builtins, "open", file)
        result = fn()
    return result, seen


@pytest.mark.parametrize("n", [1, 97, 1000])
def test_a_lookup_reads_the_head_and_no_part(tmp_path, monkeypatch, n):
    b = Bed(tmp_path, n)
    hi = b.make()
    name = _number(n - 1)
    ask = lambda: (hi.refresh("fast"), len(hi.names()), hi.file_of(name))  # noqa: E731
    got, seen = _opened(monkeypatch, ask)
    assert got == ("fresh", n, f"{name}.md")
    assert seen == {"head"}


def _rest(raw, at, with_):
    """`raw` with the bytes at `at` replaced."""
    return raw[:at] + with_ + raw[at + len(with_):]


def _reprinted(raw, change):
    """A head with `change` made to what follows its print, and the print of the result."""
    return _printed(change(raw.decode()[17:])).encode()


DAMAGE = {
    "version 5": lambda raw: _reprinted(raw, lambda t: t.replace('"version":6', '"version":5')),
    "a name changed": lambda raw: raw.replace(b"fact-00000", b"fact-99999"),
    "a print changed": lambda raw: _rest(raw, 0, b"0" * 16),
    "truncated in line 1": lambda raw: raw[:8],
    "truncated in line 2": lambda raw: raw[:40],
    "truncated before the last newline": lambda raw: raw[:-1],
    "without its last line": lambda raw: raw[: raw.rindex(b"\n", 0, -1) + 1],
    "empty": lambda raw: b"",
    "NUL in line 2": lambda raw: _rest(raw, 30, bytes(3)),
    "all NUL": lambda raw: bytes(len(raw)),
    "not UTF-8": lambda raw: _rest(raw, len(raw) - 20, b"\xff"),
    "one line": lambda raw: _reprinted(raw, lambda t: t.replace("\n", " ").rstrip() + "\n"),
    "not a head": lambda raw: b'{"a":1,\n"b":2}',
    "a newline first": lambda raw: b"\n" + raw,
}


@pytest.mark.parametrize("what", DAMAGE)
def test_a_damaged_head_is_built_anew(tmp_path, what):
    for n in (1, 97):
        b = Bed(tmp_path / str(n), n)
        want = _answers(b.make())
        raw = b.head.read_bytes()
        assert DAMAGE[what](raw) != raw
        b.head.write_bytes(DAMAGE[what](raw))
        hi = b.make()
        assert hi.refresh("fast") == "rebuilt"
        assert _answers(hi) == want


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


def test_thai_names_come_back_from_a_head_on_disk(tmp_path):
    b = Bed(tmp_path, 160, lambda i: f"บันทึกความจำ-{i:03d}")
    hi = b.make()
    assert hi.refresh("fast") == "fresh"
    assert sorted(hi.names()) == [f"บันทึกความจำ-{i:03d}" for i in range(160)]
    assert hi.file_of("บันทึกความจำ-159") == "บันทึกความจำ-159.md"


def _typed(text, tag):
    """The head's text with `tag` as its only type."""
    lines = text[17:].split("\n")
    meta = json.loads(lines[0])
    meta["types"] = [tag]
    return _printed("\n".join([dumps(meta), *lines[1:]]))


def _replace(file, text):
    """A head put in place as the index writes it: a new file renamed over the old."""
    step = Path(f"{file}.next")
    step.write_text(text, encoding="utf-8", newline="")
    os.replace(step, file)


def test_a_head_replaced_after_it_was_held_is_the_one_that_answers(tmp_path):
    b = Bed(tmp_path, 5)
    text = b.head.read_text(encoding="utf-8")
    _replace(b.head, _typed(text, "v1"))
    hi = b.make()
    assert hi.cols()["types"] == ["v1"]
    _replace(b.head, _typed(text, "v2"))
    assert hi.refresh("fast") == "fresh"
    assert hi.cols()["types"] == ["v2"]
    assert b.head.read_text(encoding="utf-8") == _typed(text, "v2")


def test_a_patch_starts_from_the_head_on_disk(tmp_path):
    b = Bed(tmp_path, 5)
    hi = b.make()
    assert hi.refresh("fast") == "fresh"
    _fact(b.store, "theirs", "another writer")
    assert b.make().refresh("full") == "patched"
    _fact(b.store, "ours", "this writer")
    assert hi.refresh("full") == "patched"
    assert {"theirs", "ours"} <= set(b.make().names())


def test_a_head_deleted_after_it_was_held_is_written_by_the_next_refresh(tmp_path):
    b = Bed(tmp_path, 5)
    hi = b.make()
    want = _answers(hi)
    b.head.unlink()
    assert len(hi.docs()) == 5
    assert _answers(hi) == want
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


def test_a_writer_replaces_the_head_1000_times_while_a_reader_reads_it(tmp_path):
    b = Bed(tmp_path, 97)
    text = b.head.read_text(encoding="utf-8")
    tags = ["v0", "v1", "v2", "v3"]
    files = []
    for tag in tags:
        files.append(tmp_path / tag)
        files[-1].write_text(_typed(text, tag), encoding="utf-8", newline="")
    _replace(b.head, _typed(text, "v0"))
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
            time.sleep(0.001)
            assert hi.refresh("fast") == "fresh"
            tag = hi.cols()["types"][0]
            # a torn or mixed head would not be believed: the refresh would build anew
            assert before in tags and tag in tags
            assert len(hi.names()) == 97
            loads += 1
            moved += tag != before
    finally:
        writer.wait(timeout=120)
    assert writer.returncode == 0
    assert loads > 20 and moved > 0, (loads, moved)
