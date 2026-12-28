"""The store on the index of rows: the Python fronts (`storage-switch.test.mjs` has the rules).

The rows of the index stand in no order and some are free. The public `Pool` cannot say so, so it
gets them in name order; `HotIndex` speaks of rows.
"""

from __future__ import annotations

import os
import sys
import time
from pathlib import Path

import pytest

from bantamkit.memory.native import NativeStore
from bantamkit.memory.store import (
    MemoryStore,
    Pool,
    pool_of,
    pool_without,
    pooled_ranking,
)
from bantamkit.storage.hotindex import (
    FAMILIES,
    SEG,
    SHARDS,
    HotIndex,
    decode,
    encode,
    head_text,
)


def write(folder: Path, name: str, description: str, kind: str = "project") -> None:
    text = f"---\nname: {name}\ndescription: {description}\ntype: {kind}\n---\nbody {name}\n"
    new = folder.parent / "new"
    new.write_text(text, encoding="utf-8", newline="\n")
    os.replace(new, folder / f"{name}.md")


@pytest.fixture
def worn(tmp_path, monkeypatch):
    """A store whose rows were freed and used again: a free row, and names in no order."""
    monkeypatch.setenv("BANTAMKIT_INDEX_DIR", str(tmp_path / "index"))
    facts = tmp_path / "store" / "facts"
    facts.mkdir(parents=True)
    for i in range(20):
        write(facts, f"n{i:02}", f"alpha w{i % 3}", "user" if i % 2 else "project")
    store = MemoryStore(tmp_path / "store")
    store.index().refresh()
    for name in ("n01", "n04", "n05", "n11"):
        (facts / f"{name}.md").unlink()
    store.index().refresh()
    write(facts, "zz", "alpha w1")
    write(facts, "a0", "STALE alpha w2", "odd")
    assert store.index().refresh() == "patched"
    names = store.index().cols()["name"]
    assert "" in names and names.index("zz") < names.index("n19")
    return store


def fields(pool: Pool) -> dict:
    """What a pool says, its runs taken apart row by row."""
    keep = ("n", "total", "df", "names", "lengths", "types", "type_names", "stale")
    rows = {
        t: [[row, w] for at, n, w in zip(*[iter(s)] * 3, strict=True) for row in range(at, at + n)]
        for t, s in pool.segs.items()
        if s
    }
    return {**{k: getattr(pool, k) for k in keep}, "rows": rows}


@pytest.mark.parametrize("q", [["alpha"], ["w1", "alpha"], ["w2"], ["absent"]])
def test_the_public_pool_of_an_index_is_the_one_of_the_files(worn, q):
    got = worn.pool(q)
    want = pool_of(worn.candidates(), q, True)
    assert (got.indexed, want.indexed) == (True, False)
    assert fields(got) == fields(want)
    assert set(got.segs) == {t for t in q if want.df[t]}
    assert got.all_names() == want.all_names() == sorted(want.names)
    assert fields(worn._pool_indexed(worn.index(), q)) == fields(got)
    for usage in ({}, {"n07": 3.0, "zz": 2.0, "gone": 9.0, "": 9.0}):
        assert got.weights(usage) == want.weights(usage)
        ranks = [
            [p.names[row] for _, row in pooled_ranking([p], q, 0.0, lambda u=usage: u)]
            for p in (got, want)
        ]
        assert ranks[0] == ranks[1]
        assert len(ranks[0]) == sum(want.df[t] for t in q if t == "alpha") or "alpha" not in q


def test_the_types_of_a_public_pool_are_by_name_with_rows_in_order_too(tmp_path, monkeypatch):
    monkeypatch.setenv("BANTAMKIT_INDEX_DIR", str(tmp_path / "index"))
    facts = tmp_path / "store" / "facts"
    facts.mkdir(parents=True)
    store = MemoryStore(tmp_path / "store")
    for name in "ab":
        write(facts, name, "alpha", "user")
    store.index().refresh("fast")
    # The rows stay in name order; `user` is held by no row then, and `odd` came after it.
    write(facts, "a", "alpha", "odd")
    write(facts, "b", "alpha two", "project")
    assert store.index().refresh("fast") == "patched"
    assert store.index().cols()["types"] != ["odd", "project"]
    assert fields(store.pool(["alpha"])) == fields(pool_of(store.candidates(), ["alpha"], True))


def test_what_a_caller_does_to_the_runs_of_a_pool_stays_in_that_pool(worn):
    want = fields(worn.pool(["alpha", "w1"]))
    first = worn.pool(["alpha", "w1"])
    first.segs["alpha"].clear()
    first.df["w1"] = 99
    assert fields(worn.pool(["alpha", "w1"])) == want


def test_a_row_of_the_public_pool_stands_for_its_fact(worn):
    pool = worn.pool(["alpha"])
    assert [worn.resolve(pool, i).name for i in range(pool.n)] == pool.names
    less = pool_without(pool, {"n07", "gone"})
    assert (less.n, less.names) == (pool.n - 1, [n for n in pool.names if n != "n07"])
    assert pool_without(pool, {"gone"}) is pool


def test_the_native_pool_is_in_name_order_too(tmp_path, monkeypatch):
    monkeypatch.setenv("BANTAMKIT_INDEX_DIR", str(tmp_path / "index"))
    folder = tmp_path / "native"
    folder.mkdir()
    for name in "bcd":
        write(folder, name, "alpha")
    store = NativeStore(folder)
    store.pool(["alpha"])
    (folder / "b.md").unlink()
    store.pool(["alpha"])
    write(folder, "e", "alpha")
    write(folder, "a", "alpha")
    assert store.pool(["alpha"]).names == ["a", "c", "d", "e"]
    assert store.pool(["alpha", "nope"]).segs == {"alpha": [0, 4, 1]}
    less = store.pool(["alpha", "nope"], shadow={"c"})
    assert less.all_names() == ["a", "d", "e"]
    assert less.segs == {"alpha": [0, 3, 1], "nope": []}


def test_the_front_of_the_index_speaks_of_rows(worn):
    index = worn.index()
    names = sorted(f.name for f in worn.candidates())
    assert list(index.docs()) == list(index.docs_unchecked()) == names
    assert index.query_words(["alpha", "absent"]) == {"alpha": names}
    segments = index.segments(["alpha", "absent"])
    assert list(segments) == ["alpha"]
    rows = decode(index.cols()["name"], segments["alpha"])
    assert sorted(rows) == index.query(["alpha"])["alpha"] == index.postings()["alpha"]
    assert {n for n, _, _ in rows} == set(names)
    assert FAMILIES == ("postings",)
    assert [index.shard_path("postings", i).suffix for i in range(SHARDS)] == [
        f".p{i}" for i in range(SHARDS)
    ]
    with pytest.raises(ValueError, match="no such family"):
        index.shard_path("words", 0)
    with pytest.raises(ValueError, match="unknown refresh mode"):
        index.refresh("slow")


def test_the_head_and_the_runs_as_text_and_back(worn):
    index = worn.index()
    state = {**index._loaded(), "kind": index.kind, "source": index.real}
    state["skipped"] = dict(state["skipped"])
    assert head_text(state) == index.path.read_text(encoding="utf-8")
    runs = encode([(0, 1, 0, 0), (1, 1, 0, 0), (3, 0, 2, 5), (4, 1, 0, 0)])
    assert len(runs) == 3 * SEG
    assert decode(list("abcde"), runs) == [
        ["a", "name", 1],
        ["b", "name", 1],
        ["d", "description", 2],
        ["d", "keywords", 5],
        ["e", "name", 1],
    ]
    for bad in ([0, 1], [0, 0, 1], [-1, 1, 1], [4, 2, 1], [0, 1, "1"], "no"):
        with pytest.raises(ValueError, match="malformed postings"):
            decode(list("abcde"), bad)


def test_what_is_set_as_persisted_holds_until_a_refresh(worn):
    index = worn.index()
    assert index.persisted is True
    index.persisted = False
    assert index.persisted is False
    index.refresh()
    assert index.persisted is True


# platform-checked: a mode refuses nobody on Windows, and nothing to root.
MODES = sys.platform != "win32" and os.getuid() != 0


@pytest.mark.parametrize(
    "shut",
    [
        "file",
        pytest.param("mode", marks=pytest.mark.skipif(not MODES, reason="modes refuse")),
    ],
)
def test_an_index_that_cannot_be_written_waits_for_no_lock(tmp_path, monkeypatch, shut):
    where = tmp_path / "shut"
    if shut == "file":
        where.write_text("", encoding="utf-8")
    else:
        where.mkdir()
        where.chmod(0o555)
    monkeypatch.setenv("BANTAMKIT_INDEX_DIR", str(where / "index" if shut == "file" else where))
    (tmp_path / "store" / "facts").mkdir(parents=True)
    write(tmp_path / "store" / "facts", "one", "alpha")
    start = time.monotonic()
    store = MemoryStore(tmp_path / "store")
    assert [f.name for f in store.recall("alpha", stamp=False)] == ["one"]
    store.save("user", "two", "alpha beta", "body")
    assert sorted(f.name for f in store.recall("alpha", stamp=False)) == ["one", "two"]
    assert store.lookup("two", stamp=False).name == "two"
    assert time.monotonic() - start < 1.5
    assert store.index().persisted is False
    if shut == "mode":
        where.chmod(0o755)


def test_a_source_that_changed_its_index_is_read_by_a_second_object(worn, tmp_path):
    second = HotIndex(tmp_path / "store", "facts", tmp_path, tmp_path / "index")
    assert second.refresh() == "fresh"
    assert second.docs() == worn.index().docs()
    assert second.head_print() == worn.index().head_print()
