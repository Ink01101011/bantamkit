"""The storage lock has an owner (`docs/storage.md`, *Who holds a lock*).

Mirrored in runtime-ts/test/lock-owner.test.mjs: a holder that stood still while another writer took
its lock over undoes nothing of that writer. `at` puts the other writer right before a rename."""

import json
import os
import re
import time
from pathlib import Path

import pytest

from bantamkit.memory import queries as Q
from bantamkit.memory.component import Memory
from bantamkit.memory.store import MemoryBudgetExceeded, MemoryStore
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
