"""The count of `facts/` a `Memory` holds between recalls, by the stamp of the directory.

After every change it gives the number `count_facts` gives, or the same error, and a stamp younger
than 2 s is never trusted. `runtime-ts/test/heldcount.test.mjs` asks the same of Node."""

from __future__ import annotations

import os
import shutil
import time
import types
from pathlib import Path

import pytest

from bantamkit._generated._crabpot_adapters import dir_stamp
from bantamkit.memory.component import Memory
from bantamkit.memory.layers import count_facts

ROOT_USER = hasattr(os, "getuid") and os.getuid() == 0


def put(store: Path, name: str) -> None:
    text = f"---\nname: {name}\ndescription: alpha {name}\ntype: project\n---\nbody\n"
    (store / "facts" / f"{name}.md").write_text(text, encoding="utf-8")


@pytest.fixture
def bed(tmp_path, monkeypatch):
    """A project layer and a profile layer under a HOME of their own, each with the facts named."""

    def make(project=("p-one",), profile=("q-one", "q-two"), name="bed"):
        base = (tmp_path / name).resolve()
        home = base / "home"
        monkeypatch.setenv("HOME", str(home))
        monkeypatch.setenv("USERPROFILE", str(home))
        stores = [base / "work" / ".bantamkit" / "memory", home / ".bantamkit" / "memory"]
        for store, names in zip(stores, (project, profile), strict=True):
            (store / "facts").mkdir(parents=True)
            for fact in names:
                put(store, fact)
        memory = Memory.layered(base / "work")
        return types.SimpleNamespace(project=stores[0], profile=stores[1], memory=memory)

    return make


def listed(store: Path) -> int | None:
    """`count_facts`, or None where it raises: the layer is then one that could not be read."""
    try:
        return count_facts(store)
    except OSError:
        return None


def agrees(held, label: str) -> None:
    """A recall that finds facts and one that finds none, against a listing of both layers now."""
    counts = [listed(held.project), listed(held.profile)]
    want = sum(count or 0 for count in counts)
    hit = held.memory.recall_outcome("alpha", stamp=False)
    assert hit.candidates == want, label
    miss = held.memory.recall_outcome("zzznothing", stamp=False)
    if want > 0:
        status = "empty-no-match"
    else:
        status = "empty-unreadable-layer" if None in counts else "empty-nothing-saved"
    assert (miss.status, miss.candidates) == (status, want), label


def later(monkeypatch, read):
    """Run `read` with the clock 10 s ahead: every stamp it takes is settled, its count kept."""
    now = time.time_ns
    with monkeypatch.context() as patch:
        patch.setattr(time, "time_ns", lambda: now() + 10_000_000_000)
        return read()


def change(monkeypatch, held, label: str, mutate) -> None:
    """Keep the count, change the directory, ask again; the pause outlasts a tick of its clock."""
    later(monkeypatch, lambda: agrees(held, f"before {label}"))
    time.sleep(0.03)
    mutate()
    agrees(held, label)
    later(monkeypatch, lambda: agrees(held, f"{label}, kept"))


def test_dir_stamp_says_whether_the_times_are_2_s_old(tmp_path, monkeypatch) -> None:
    stamp, old = dir_stamp(str(tmp_path))
    assert stamp.count(":") == 3 and old is False
    assert later(monkeypatch, lambda: dir_stamp(str(tmp_path))) == [stamp, True]
    assert dir_stamp(str(tmp_path / "absent")) is None


@pytest.mark.parametrize("layer", ["project", "profile"])
def test_add_remove_rename(layer, bed, monkeypatch) -> None:
    held = bed()
    store = getattr(held, layer)
    facts = store / "facts"
    change(monkeypatch, held, "add", lambda: put(store, "added-one"))
    change(monkeypatch, held, "remove", (facts / "added-one.md").unlink)
    put(store, "moved-one")
    away = facts / "moved-one.txt"
    change(monkeypatch, held, "rename", lambda: (facts / "moved-one.md").rename(away))
    change(monkeypatch, held, "rename back", lambda: away.rename(facts / "moved-one.md"))


# An empty project layer, so that the status of a miss says what became of the profile layer.
@pytest.mark.skipif(ROOT_USER, reason="root reads a directory of mode 000")
def test_unreadable_and_back(bed, monkeypatch) -> None:
    held = bed(project=())
    facts = held.profile / "facts"
    try:
        change(monkeypatch, held, "chmod 000", lambda: facts.chmod(0))
        assert listed(held.profile) is None
        change(monkeypatch, held, "chmod back", lambda: facts.chmod(0o755))
    finally:
        facts.chmod(0o755)


def test_gone_made_again_dangling_link_and_file(bed, monkeypatch) -> None:
    held = bed(project=())
    facts = held.profile / "facts"
    nowhere = held.profile / "nowhere"

    def made_again() -> None:
        facts.mkdir()
        put(held.profile, "new-one")

    def dangling() -> None:
        shutil.rmtree(facts)
        facts.symlink_to(nowhere)

    def led_somewhere() -> None:
        nowhere.mkdir()
        (nowhere / "linked-one.md").write_text("x", encoding="utf-8")

    def a_file() -> None:
        facts.unlink()
        facts.write_text("not a directory", encoding="utf-8")

    def a_directory() -> None:
        facts.unlink()
        facts.mkdir()

    change(monkeypatch, held, "gone", lambda: shutil.rmtree(facts))
    change(monkeypatch, held, "made again", made_again)
    change(monkeypatch, held, "a dangling link", dangling)
    change(monkeypatch, held, "the link leads somewhere", led_somewhere)
    change(monkeypatch, held, "a file", a_file)
    change(monkeypatch, held, "a directory again", a_directory)


def test_two_changes_under_one_stamp(bed, monkeypatch) -> None:
    held = bed()
    facts = str(held.profile / "facts")
    real = os.stat
    young = time.time_ns()

    def one_stamp(path, *args, **kwargs):
        st = real(path, *args, **kwargs)
        if path != facts:
            return st
        fields = {name: getattr(st, name) for name in dir(st) if name.startswith("st_")}
        fields.update(st_mtime_ns=young, st_ctime_ns=young)
        return types.SimpleNamespace(**fields)

    monkeypatch.setattr(os, "stat", one_stamp)
    first = dir_stamp(facts)[0]
    put(held.profile, "first-change")
    agrees(held, "the first change")
    put(held.profile, "second-change")
    assert dir_stamp(facts)[0] == first
    agrees(held, "the second change")


def test_a_directory_dated_in_the_future_is_listed_at_every_recall(bed, monkeypatch) -> None:
    real = os.scandir

    def listings(future: bool) -> int:
        held = bed(name=f"future-{future}")
        facts = str(held.profile / "facts")
        if future:
            os.utime(facts, (time.time(), time.time() + 86_400))
        seen = []

        def counted(path="."):
            if path == facts:
                seen.append(path)
            return real(path)

        def read() -> int:
            def recall() -> int:
                return held.memory.recall_outcome("alpha", stamp=False).candidates

            recall()
            before = len(seen)
            assert [recall(), recall(), recall()] == [3, 3, 3]
            return len(seen) - before

        with monkeypatch.context() as patch:
            patch.setattr(os, "scandir", counted)
            return later(monkeypatch, read)

    assert listings(True) - listings(False) == 3
