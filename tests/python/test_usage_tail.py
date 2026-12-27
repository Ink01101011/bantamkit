"""A process keeps the rows of a usage log it has read and parses only the new lines. Every answer
must be the one a first read of the same bytes gives: each case asks a ledger whose log was read
before, and a new ledger over a copy. The Node half is `runtime-ts/test/usage-tail.test.mjs`."""

from __future__ import annotations

import gzip
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

import pytest

from bantamkit._generated import logsegment as generated
from bantamkit.memory.usage import UsageLedger

NOW = "2026-10-15T00:00:00Z"
LATER = "2026-11-02T03:04:05Z"


def _ev(fact, kind="recall_hit", ts="2026-10-02T00:00:00Z", **extra):
    row = {"ts": ts, "fact": fact, "kind": kind, **extra}
    return (json.dumps(row, ensure_ascii=False, separators=(",", ":")) + "\n").encode()


START = (
    _ev("alpha")
    + _ev("bravo", "body_read", "2026-09-20T10:11:12Z")
    + b"{damaged\n[1]\n"
    + _ev("ความจำ", "save", keywords=["ค้นหา", 7])
    + _ev("alpha", "folded", weight=2.123456789, last="2026-10-01T00:00:00Z")
    + _ev("alpha", ts="no stamp")
)


def _answers(led):
    weights = [list(led.weights(now).items()) for now in (NOW, LATER)]
    kept = [led.keywords_copy(f) for f in ("alpha", "bravo", "ความจำ", "__proto__")]
    return weights, list(led.last_used_map().items()), led.census(), kept, led.skipped


class Bed:
    def __init__(self, tmp_path):
        self.tmp, self.copies = tmp_path, 0
        self.file = self.ledger().path
        self.file.parent.mkdir(parents=True)
        self.file.write_bytes(START)

    def ledger(self, **options):
        return UsageLedger(self.tmp, self.tmp / "store", **options)

    def events(self):
        return self.ledger()._ledger.events()

    def fresh(self):
        """A ledger over a copy of the files, at a path this process has not read."""
        self.copies += 1
        led = UsageLedger(self.tmp / f"copy{self.copies}", self.tmp / "store")
        led.path.parent.mkdir(parents=True)
        for p in self.file.parent.glob(f"{self.file.name}*"):
            shutil.copyfile(p, led.path.parent / p.name)
        return led

    def same(self):
        got = _answers(self.ledger())
        assert repr(got) == repr(_answers(self.fresh()))
        assert repr(_answers(self.ledger())) == repr(got)
        return got

    def append(self, data):
        with self.file.open("ab") as f:
            f.write(data)


@pytest.fixture
def bed(tmp_path):
    made = Bed(tmp_path)
    made.same()
    return made


def test_only_the_new_lines_are_parsed(bed):
    first = bed.events()
    assert bed.events() is first
    bed.append(_ev("charlie") + b"{damaged too\n")
    after = bed.events()
    assert (len(first), len(after)) == (4, 5)
    assert all(a is b for a, b in zip(first, after, strict=False))
    assert bed.same()[-1] == 4


def test_this_processs_appends_fold_and_rotation_are_seen(bed):
    bed.ledger().append("charlie", "recall_hit", NOW)
    bed.same()
    bed.ledger().append("bravo", "save", NOW, ["x"])
    assert bed.same()[3][1] == ["x"]
    bed.ledger().fold(NOW)
    assert bed.same()[-1] == 0
    for n in (1, 2):
        bed.ledger(rotate_bytes=1).append("bravo", "recall_hit", NOW)
        assert Path(f"{bed.file}.{n}.gz").exists()
        bed.same()
        bed.ledger().append("__proto__", "recall_hit", NOW)
        bed.same()


def test_a_last_line_without_a_line_end_then_completed(bed):
    thai = _ev("ความจำ")
    for whole, cut in ((_ev("charlie"), 20), (thai, 48), (thai, len(thai) - 1)):
        bed.append(whole[:cut])
        bed.same()
        bed.append(whole[cut:])
        assert bed.same()[-1] == 3
    bed.append(_ev("bravo")[:-1])
    bed.same()
    bed.append(b"tail\n")
    assert bed.same()[-1] == 4


def test_a_file_deleted_emptied_replaced_or_edited_in_place(bed):
    bed.file.unlink()
    assert bed.same()[2] == (0, 0)
    for text in (b"", START + _ev("charlie"), _ev("bravo"), _ev("delta"), _ev("bravo") * 2, START):
        bed.file.write_bytes(text)
        bed.same()
    before = bed.file.stat()
    with bed.file.open("r+b") as f:
        f.seek(START.index(b"alpha"))
        f.write(b"z")
    os.utime(bed.file, ns=(before.st_atime_ns, before.st_mtime_ns))
    assert "zlpha" in dict(bed.same()[0][0])


def test_segments_replaced_damaged_mended_gone(bed):
    one, two = (Path(f"{bed.file}.{n}.gz") for n in (1, 2))
    packed = gzip.compress(_ev("old") + b"{damaged\n", mtime=0)
    one.write_bytes(packed)
    two.write_bytes(gzip.compress(_ev("older")[:-1], mtime=0))
    assert bed.same()[-1] == 4
    assert bed.events()[0] is bed.events()[0]
    for data in (packed[:20], packed + gzip.compress(_ev("second member"), mtime=0), packed):
        one.write_bytes(data)
        assert bed.same()[-1] == 4
    one.unlink()
    assert bed.same()[-1] == 3  # the second is behind a gap now


def test_past_the_ceiling_what_is_held_stays_and_the_rest_is_read(bed):
    seg, line = generated.LogSegment(str(bed.file)), _ev("alpha")
    bed.file.write_bytes(line)
    room = generated.KeptRows(lambda rows, *_: rows, 2 * len(line))
    first = seg.read(room)[0]
    bed.append(line * 2)
    for _ in range(2):
        rows = seg.read(room)
        assert rows[0] is first
        assert rows == seg.read()
        assert room.fileOf(str(bed.file))["size"] == len(line)


def test_the_whole_size_of_a_log_that_grows_is_held_against_the_ceiling(bed):
    seg, line = generated.LogSegment(str(bed.file)), _ev("alpha")
    bed.file.write_bytes(line)
    room = generated.KeptRows(lambda rows, *_: rows, 3 * len(line))
    for size in (1, 2, 3, 3):
        seg.read(room)
        assert room.fileOf(str(bed.file))["size"] == size * len(line)
        bed.append(line)


def test_a_file_that_cannot_be_read_any_more_gives_its_share_back(bed):
    segments = [Path(f"{bed.file}.{n}.gz") for n in (1, 2)]
    packed = gzip.compress(_ev("older"), mtime=0)
    for segment in segments:
        segment.write_bytes(packed)
    seg, room = generated.LogSegment(str(bed.file)), generated.KeptRows(lambda rows, *_: rows)

    def held():
        seg.read(room)
        return [room.fileOf(str(p)) is not generated._JS_UNDEFINED for p in (bed.file, *segments)]

    assert held() == [True, True, True]
    segments[1].write_bytes(b"no gzip")
    assert held() == [True, True, False]
    segments[1].write_bytes(packed)
    segments[0].write_bytes(b"no gzip")
    assert held() == [True, False, True]
    segments[0].unlink()  # and the second is behind the gap
    bed.file.unlink()
    assert held() == [False, False, False]


def _beside(bed, monkeypatch, when, act):
    """The rows a read answers, with `act` called once before or after it reads the live file."""
    real, left = generated.read_regular, [act]

    def reading(path, *rest):
        if path == str(bed.file) and left and when == "before":
            left.pop()()
        data = real(path, *rest)
        if path == str(bed.file) and left and when == "after":
            left.pop()()
        return data

    with monkeypatch.context() as m:
        m.setattr(generated, "read_regular", reading)
        got = list(bed.events())
    assert not left
    return got


def test_a_read_that_a_rotation_comes_between_misses_no_row_and_counts_none_twice(bed, monkeypatch):
    want = list(bed.events())
    rotate = generated.LogSegment(str(bed.file)).rotate
    assert _beside(bed, monkeypatch, "before", lambda: rotate(0)) == want
    # The segment is there and the live file not yet emptied: a rotation half done.
    bed.file.write_bytes(_ev("charlie"))
    more = list(bed.events())
    Path(f"{bed.file}.2.gz").write_bytes(gzip.compress(_ev("charlie"), mtime=0))
    assert bed.events() == [*more, more[-1]]  # it never ends: read as it stands
    assert _beside(bed, monkeypatch, "after", lambda: bed.file.write_bytes(b"")) == more


WRITER = f"""
import os, sys, time
from bantamkit.memory import usage
home, root, stop, me, fold, rotate = sys.argv[1:]
end, i = time.monotonic() + 60, 0
while not os.path.exists(stop) and time.monotonic() < end:
    led = usage.UsageLedger(home, root, fold_lines=int(fold), rotate_bytes=int(rotate))
    kind, words = ("recall_hit", None) if i % 5 else ("save", [f"k{{i}}"])
    led.append(f"w{{me}}", kind, {NOW!r}, words)
    if i == 0:
        print("on", flush=True)
    i += 1
    time.sleep(0.002)
"""


@pytest.mark.parametrize(("fold", "rotate"), [(5000, 1_000_000), (40, 1_000_000), (5000, 20_000)])
def test_200_reads_while_8_processes_append(bed, monkeypatch, fold, rotate):
    real, read = generated.read_regular, []

    def watched(path, *rest):
        data = real(path, *rest)
        read.append((path, bytes(data)))
        return data

    src = str(Path(generated.__file__).resolve().parents[2])
    env = {**os.environ, "PYTHONPATH": src}
    stop = bed.tmp / "stop"
    base = [sys.executable, "-c", WRITER, str(bed.tmp), str(bed.tmp / "store"), str(stop)]
    commands = [[*base, str(me), str(fold), str(rotate)] for me in range(8)]
    running = [subprocess.Popen(c, env=env, stdout=subprocess.PIPE) for c in commands]
    try:
        for p in running:
            assert p.stdout.readline().strip() == b"on"
        monkeypatch.setattr(generated, "read_regular", watched)
        live = str(bed.file)
        sizes = set()
        for i in range(200):
            read.clear()
            led = bed.ledger()
            got = [*led.weights(NOW).items()], led.skipped
            # The last pass: each one ends with the live file.
            ends = [n + 1 for n, (path, _) in enumerate(read[:-1]) if path == live]
            seen = read[max(ends, default=0) :]
            sizes.add(sum(len(data) for _, data in seen))
            again = UsageLedger(bed.tmp / f"again{i}", bed.tmp / "store")
            again.path.parent.mkdir(parents=True)
            for path, data in seen:
                (again.path.parent / Path(path).name).write_bytes(data)
            assert repr(got) == repr(([*again.weights(NOW).items()], again.skipped))
            time.sleep(0.001)
        assert len(sizes) > 20
    finally:
        stop.touch()
        codes = [p.wait(timeout=90) for p in running]
        for p in running:
            p.stdout.close()
    assert codes == [0] * 8
