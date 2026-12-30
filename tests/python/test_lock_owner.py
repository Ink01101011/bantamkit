"""The storage lock has an owner (`docs/storage.md`, *Who holds a lock*).

Mirrored in runtime-ts/test/lock-owner.test.mjs: a holder that stood still while another writer took
its lock over undoes nothing of that writer. `at` puts the other writer right before a rename."""

import errno
import json
import os
import re
import time
from pathlib import Path

import pytest

from bantamkit.memory import queries as Q
from bantamkit.memory.component import Memory
from bantamkit.memory.dream import dream
from bantamkit.memory.store import MemoryBudgetExceeded, MemoryStore, MemoryValidationError
from bantamkit.storage.lock import exclusive
from bantamkit.storage.logsegment import LogSegment


@pytest.fixture
def at(monkeypatch):
    def arm(file, lock, other, nth=1):
        real = {name: getattr(os, name) for name in ("replace", "rename")}
        run = {"seen": 0, "done": False}

        def patched(name):
            def move(src, dst, **kw):
                if os.fspath(dst) == str(file):
                    run["seen"] += 1
                    if run["seen"] == nth:
                        run["done"] = True
                        os.utime(lock, (time.time() - 60,) * 2)
                        other()
                return real[name](src, dst, **kw)

            return move

        for name in real:
            monkeypatch.setattr(os, name, patched(name))
        return run

    return arm


def lines(root):
    return sorted(re.findall(r"\[\[(\w+)", (root / "index.md").read_text(encoding="utf-8")))


def left(root):
    return [p.name for p in root.rglob("*") if p.suffix in (".tmp", ".lock")]


def test_a_save_whose_lock_was_taken_over_begins_again(tmp_path, at):
    store = MemoryStore(tmp_path)
    store.save("project", "first", "a fact to begin with", "x")
    words = "walnut kettle on the stove"
    run = at(
        tmp_path / "facts" / "mine.md",
        tmp_path / "store.lock",
        lambda: MemoryStore(tmp_path).save("project", "theirs", words, "theirs"),
    )
    got = store.save("project", "mine", words, "mine")
    assert run["done"]
    assert (got.status, got.similar) == ("duplicate", "theirs")
    assert lines(tmp_path) == ["first", "theirs"]
    assert left(tmp_path) == []


def test_a_save_over_the_budget_takes_back_its_own_text_and_no_newer_one(tmp_path, at):
    MemoryStore(tmp_path).save("project", "zero", "walnut kettle", "one")
    file = tmp_path / "facts" / "zero.md"
    run = at(
        file,
        tmp_path / "store.lock",
        lambda: MemoryStore(tmp_path).save("project", "zero", "walnut kettle", "three"),
        2,
    )
    with pytest.raises(MemoryBudgetExceeded):
        MemoryStore(tmp_path, index_budget=60).save("project", "zero", "walnut " + "x" * 80, "two")
    assert run["done"]
    assert "\nthree\n" in file.read_text(encoding="utf-8")
    assert left(tmp_path) == []


def test_an_archive_whose_lock_is_lost_before_the_index_stays(tmp_path, at):
    store = MemoryStore(tmp_path)
    store.save("project", "one", "walnut kettle", "x")
    store.save("project", "two", "copper wire", "x")
    run = at(
        tmp_path / "index.md",
        tmp_path / "store.lock",
        lambda: MemoryStore(tmp_path).save("project", "three", "zebra crossing", "x"),
    )
    store.archive("one")
    assert run["done"]
    assert store.archived() == ["one"]
    assert lines(tmp_path) == ["three", "two"]


def test_queries_of_two_writers_are_both_kept(tmp_path, at):
    side = tmp_path / "q" / "store.json"
    run = at(
        side,
        f"{side}.lock",
        lambda: Q.write_entries(side, {"b": (["words of b"], "2")}),
    )
    Q.write_entries(side, {"a": (["words of a"], "1")})
    assert run["done"]
    assert list(json.loads(side.read_text(encoding="utf-8"))["facts"]) == ["a", "b"]


def test_a_log_rewrite_whose_lock_was_taken_over_puts_no_old_rows_back(tmp_path, at):
    p = tmp_path / "log.jsonl"
    seg = LogSegment(p)
    for i in range(4):
        seg.append({"i": i})

    def other():
        LogSegment(p).fold_lines(None, lambda pairs: [pairs[-1][1]])
        LogSegment(p).append({"i": 9})

    run = at(p, f"{p}.lock", other)
    seg.fold_lines(None, lambda pairs: [line for _, line in reversed(pairs)])
    assert run["done"]
    assert [json.loads(line)["i"] for line in p.read_text(encoding="utf-8").splitlines()] == [3, 9]


def test_the_release_leaves_a_lock_that_is_anothers_by_now(tmp_path):
    lock = tmp_path / "x.lock"
    with exclusive(tmp_path / "x") as held:
        assert held is True
        assert re.fullmatch(r"[0-9]+ [0-9a-f]{8}", lock.read_text(encoding="utf-8"))
        lock.write_text("", encoding="utf-8")  # 1.0.0's is empty
    assert lock.read_text(encoding="utf-8") == ""


@pytest.mark.parametrize(("ahead", "taken"), [(3600, True), (4, False)])
def test_a_lock_dated_far_ahead_of_the_clock_is_stale(tmp_path, ahead, taken):
    lock = tmp_path / "x.lock"
    lock.touch()
    os.utime(lock, (time.time() + ahead,) * 2)
    with exclusive(tmp_path / "x", wait_ms=100) as held:
        assert held is taken


def test_memory_queries_says_that_another_held_the_lock(tmp_path, monkeypatch):
    monkeypatch.setenv("HOME", str(tmp_path / "home"))
    root = tmp_path / "store"
    memory = Memory(root)
    memory.save("project", "one", "walnut kettle", "x")
    facts = [{"name": "one", "queries": ["where is the kettle"]}]
    assert memory.queries_write(facts) == {"result": "written", "written": 1, "remaining": 0}
    side = Q.sidecar_path(str(tmp_path / "home"), str(root))
    Path(f"{side}.lock").touch()
    assert memory.queries_write(facts)["note"] == (
        f"The lock {side}.lock stayed taken, so this was written without it. "
        "If no other bantamkit is writing, remove it."
    )


@pytest.fixture
def around(monkeypatch):
    """`before` and `after` each rename onto `file`; what they rename themselves is not seen."""

    def arm(file, before, after=lambda: None):
        real = {name: getattr(os, name) for name in ("replace", "rename")}
        on = {"it": True}

        def patched(name):
            def move(src, dst, **kw):
                if os.fspath(dst) != str(file) or not on["it"]:
                    return real[name](src, dst, **kw)
                on["it"] = False
                try:
                    before(os.fspath(src))
                    real[name](src, dst, **kw)
                    after()
                finally:
                    on["it"] = True

            return move

        for name in real:
            monkeypatch.setattr(os, name, patched(name))
        return on

    return arm


def stale(lock):
    os.utime(lock, (time.time() - 60,) * 2)


def body_of(file):
    return file.read_text(encoding="utf-8").strip().split("\n")[-1]


def test_a_disturbed_save_without_the_lock_waits_once_and_is_not_refused(tmp_path, around):
    store = MemoryStore(tmp_path)
    store.save("project", "one", "walnut kettle", "first")
    file = tmp_path / "facts" / "one.md"
    theirs = file.read_text(encoding="utf-8").replace("first", "theirs")
    (tmp_path / "store.lock").touch()
    turns = [0]

    def before(temp):
        turns[0] += 1
        if turns[0] < 6:
            os.unlink(temp)  # another writer without the lock has just written

    def after():
        if turns[0] == 6:
            file.write_text(theirs, encoding="utf-8")  # one that had read the text before ours

    around(file, before, after)
    began = time.monotonic()
    assert store.save("project", "one", "walnut kettle", "mine").status == "saved"
    assert turns[0] == 7
    assert body_of(file) == "mine"
    assert time.monotonic() - began < 3.5


def test_queries_written_without_the_lock_are_looked_at_afterwards(tmp_path, around):
    side = tmp_path / "q.json"
    Q.write_entries(side, {"a": (["words of a"], "1")})
    was = side.read_bytes()
    Path(f"{side}.lock").touch()
    turns = [0]

    def after():
        turns[0] += 1
        if turns[0] == 1:
            side.write_bytes(was)

    around(side, lambda temp: None, after)
    Q.write_entries(side, {"b": (["words of b"], "2")})
    assert list(json.loads(side.read_text(encoding="utf-8"))["facts"]) == ["a", "b"]


def test_an_archive_looks_before_its_move(tmp_path, monkeypatch):
    store = MemoryStore(tmp_path)
    store.save("project", "one", "walnut kettle", "old")
    real = os.mkdir

    def mkdir(path, *args, **kw):
        if os.fspath(path).endswith("archive"):
            monkeypatch.setattr(os, "mkdir", real)
            stale(tmp_path / "store.lock")
            other = MemoryStore(tmp_path)
            other.archive("one")
            other.save("project", "one", "walnut kettle", "new")
        return real(path, *args, **kw)

    monkeypatch.setattr(os, "mkdir", mkdir)
    with pytest.raises(MemoryValidationError, match="already"):
        store.archive("one")
    assert body_of(tmp_path / "facts" / "one.md") == "new"
    assert body_of(tmp_path / "archive" / "one.md") == "old"


def test_a_dream_that_begins_again_does_not_refuse_what_it_has_done_itself(tmp_path, at):
    here, there = tmp_path / "here", tmp_path / "there"
    MemoryStore(here).save("project", "one", "walnut kettle", "here")
    MemoryStore(there).save("project", "one", "walnut kettle", "there")
    run = at(
        here / "index.md",
        here / "store.lock",
        lambda: MemoryStore(here).save("project", "two", "copper wire", "x"),
    )
    did = dream(MemoryStore(here), MemoryStore(there), dry_run=False)
    assert run["done"]
    assert [m.name for m in did.merged] == ["one"]
    assert list(did.refused) == [] and list(did.consumed) == ["one"]
    assert lines(here) == ["one", "two"]


def test_a_write_disturbed_to_the_end_at_the_index_says_what_it_has_done(tmp_path, around):
    memory = Memory(tmp_path)
    memory.save("project", "one", "walnut kettle", "x")
    lock = tmp_path / "store.lock"

    def before(temp):
        os.unlink(temp)
        lock.unlink()

    on = around(tmp_path / "index.md", before)
    why = f"{lock} was taken over"
    assert memory.save("project", "two", "copper wire", "x") == (
        f"saved 'two' (index.md not written: {why}; the next save writes it)"
    )
    with pytest.raises(MemoryValidationError) as e:
        memory.store.archive("one")
    assert str(e.value) == (
        f"fact 'one' is archived, but index.md is not written: {why} again and again; "
        "the next save writes it"
    )
    on["it"] = False
    assert memory.store.archived() == ["one"]
    assert memory.save("project", "three", "blue paint", "x") == "saved 'three'"
    assert lines(tmp_path) == ["three", "two"]


@pytest.mark.parametrize(("most", "stands"), [(2, False), (99, True)])
def test_a_save_over_the_budget_is_taken_back_or_the_answer_says_so(
    tmp_path, around, most, stands
):
    MemoryStore(tmp_path).save("project", "zero", "walnut", "one")
    file = tmp_path / "facts" / "zero.md"
    renames = [0]

    def before(temp):
        renames[0] += 1
        if 1 < renames[0] <= most:
            os.unlink(temp)

    around(file, before)
    said = Memory(tmp_path, index_budget=60).save("project", "zero", "walnut " + "x" * 80, "two")
    assert "budget is 60: " in said
    assert ("Nothing was saved" in said) is not stands
    assert said.endswith("could not be taken back: another process deleted each new file") is stands
    assert body_of(file) == ("two" if stands else "one")


def test_a_takeover_deletes_the_temps_of_our_writers_and_no_other_file(tmp_path):
    store = MemoryStore(tmp_path)
    store.save("project", "one", "walnut kettle", "x")
    facts = tmp_path / "facts"
    theirs = ["draft.2026.tmp", "my.notes.20261230.tmp", "one.md.7.tmp", "notes.tmp"]
    for name in [*theirs, "one.md.7.deadbeef.tmp"]:
        (facts / name).write_text("mine", encoding="utf-8")
    (facts / "d.md.8.deadbeef.tmp").mkdir()
    (tmp_path / "store.lock").touch()
    stale(tmp_path / "store.lock")
    store.save("project", "two", "copper wire", "x")
    assert sorted(os.listdir(facts)) == sorted(
        [*theirs, "d.md.8.deadbeef.tmp", "one.md", "two.md"]
    )


def test_a_lock_that_no_disk_space_is_left_for_is_not_named_as_anothers(tmp_path, monkeypatch):
    real_open, real_write = os.open, os.write
    locks, refused = set(), []

    def open_(path, *args, **kw):
        fd = real_open(path, *args, **kw)
        (locks.add if os.fspath(path).endswith("store.lock") else locks.discard)(fd)
        return fd

    def write(fd, data):
        if fd in locks:
            refused.append(fd)
            raise OSError(errno.ENOSPC, "No space left on device")
        return real_write(fd, data)

    monkeypatch.setattr(os, "open", open_)
    monkeypatch.setattr(os, "write", write)
    said = Memory(tmp_path).save("project", "one", "walnut kettle", "x")
    assert refused
    assert said == "saved 'one'"


def test_a_save_over_the_budget_that_changes_nothing_is_only_over_the_budget(tmp_path):
    MemoryStore(tmp_path).save("project", "one", "walnut kettle", "x")
    with pytest.raises(MemoryBudgetExceeded):
        MemoryStore(tmp_path, index_budget=9).save("project", "one", "walnut kettle", "x")


def block_index(root):
    """`index.md` as a folder: no file can take its place."""
    (root / "index.md").unlink()
    (root / "index.md").mkdir()


def test_a_compact_that_cannot_write_the_index_names_what_it_has_archived(tmp_path):
    for name in ("ant", "bee", "cat"):
        MemoryStore(tmp_path).save("project", name, f"{name} walnut", "x")
    block_index(tmp_path)
    store = MemoryStore(tmp_path, index_budget=80)
    said = r"^archived 'ant', but index\.md is not written: [^:]+; the next save writes it$"
    with pytest.raises(MemoryValidationError, match=said):
        store.compact(0)
    assert store.archived() == ["ant"]
    with pytest.raises(OSError):  # nothing was moved: the bare error, as before
        store.compact(0)
    (tmp_path / "index.md").rmdir()
    assert list(store.compact(0).archived) == []
    assert lines(tmp_path) == ["bee", "cat"]


def test_a_dream_that_cannot_write_the_index_names_what_it_has_changed(tmp_path):
    here, there = tmp_path / "here", tmp_path / "there"
    MemoryStore(here).save("project", "one", "walnut kettle", "here")
    MemoryStore(there).save("project", "one", "walnut kettle", "there")
    (there / "index.md").unlink()
    block_index(here)
    with pytest.raises(MemoryValidationError) as e:
        dream(MemoryStore(here), MemoryStore(there), dry_run=False)
    assert str(e.value).startswith(
        "rewrote 'one' and archived the profile's 'one', "
        f"but {here / 'index.md'} is not written: "
    )
    assert str(e.value).endswith("; the next save to that store writes it")
    assert MemoryStore(there).archived() == ["one"]
