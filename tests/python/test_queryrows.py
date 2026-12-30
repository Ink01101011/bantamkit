"""Saved queries held between recalls: the generated `layer_queries` answers what `layer_terms`
answers for the same files, whatever happened to them in between.

The same cases as runtime-ts/test/queryrows.test.mjs. Reads are seen through `builtins.open`, which
the adapter module calls, so the file runs on the compiled build too."""

from __future__ import annotations

import builtins
import hashlib
import io
import os
from collections.abc import Callable
from pathlib import Path

import pytest

from bantamkit._generated.queryrows import layer_queries
from bantamkit.memory import queries as Q

SAVED = {
    "alpha": ["deploy to staging", "how do I deploy"],
    "beta": ["npm registry token", "deploy deploy deploy"],
    "10": ["release the npm package"],
    "9": ["staging registry"],
    "orphan": ["deploy an orphan"],
    "": ["deploy without a name"],
    "thai": ["ภาษาไทยล้วน"],
}
POOLS = [
    [],
    ["10", "9", "alpha", "beta", "nobody", "thai"],
    ["", "10", "9", "alpha", "beta"],
    # not in name order, two names twice
    ["beta", "", "alpha", "9", "", "nobody", "alpha", "10"],
]
PROBES = {"deploy", "npm", "staging", "registry", "release", "kilo", "zulu", "absent"}


def entries(saved):
    return {n: None if qs is None else (qs, "") for n, qs in saved.items()}


class Bed:
    def __init__(self, at: Path, monkeypatch, saved=SAVED):
        self.index = at / "index"
        self.monkeypatch = monkeypatch
        self.use()
        self.home, self.root = str(at / "home"), str(at / "store")
        os.makedirs(self.home)
        os.makedirs(self.root)
        self.side = Path(Q.sidecar_path(self.home, self.root))
        Q.write_entries(self.side, entries(saved))
        self.cache = Path(Q.terms_path(self.home, self.root))

    def use(self):
        self.monkeypatch.setenv("BANTAMKIT_INDEX_DIR", str(self.index))

    def ask(self):
        return layer_queries(self.home, self.root)

    def terms(self):
        return Q.layer_terms(self.home, self.root)

    def check(self):
        """One recall, checked; the cache file must be as `layer_terms` leaves it."""
        got = self.ask()
        left = self.cache.read_bytes() if self.cache.exists() else None
        want = self.terms()
        assert left == (self.cache.read_bytes() if self.cache.exists() else None)
        same(got, want)
        return got

    def replace_cache(self, facts: str | None) -> None:
        """Another valid cache of the same sidecar, in a file of its own, with the old mtime."""
        if not self.cache.exists():
            self.terms()
        was = self.cache.stat()
        if facts is None:  # of equal size too
            data = self.cache.read_bytes().replace(b'"deploy",3', b'"deploy",4')
        else:
            sha = hashlib.sha1(self.side.read_bytes()).hexdigest()
            data = f'{{"facts":{facts},"sidecar":"{sha}","v":1}}'.encode()
        after = self.cache.with_suffix(".next")
        after.write_bytes(data)
        os.utime(after, ns=(was.st_atime_ns, was.st_mtime_ns))
        os.replace(after, self.cache)


@pytest.fixture
def bed(tmp_path, monkeypatch):
    return Bed(tmp_path, monkeypatch)


def same(got, want) -> None:
    """`got` against the rows of `layer_terms`, over every pool, with and without free rows."""
    if not want:
        assert got is None
        return
    terms = PROBES.union(*(w for w, _ in want.values()))
    for names in POOLS:
        for free in (None, False, True):
            rows = [None if free and n == "" else want.get(n) for n in names]
            side = got.side(list(names)) if free is None else got.side(list(names), free)
            lengths = [0 if r is None else r[1] for r in rows]
            assert side.total == sum(lengths)
            into = [-1]
            side.lengths(into)
            assert into == [-1, *lengths]
            assert [side.lengthOf(i) for i in range(len(names))] == lengths
            for t in terms:
                runs = [
                    x
                    for i, r in enumerate(rows)
                    if r is not None and t in r[0]
                    for x in (i + 100, 1, r[0][t])
                ]
                into = [7]
                assert side.runs(t, 100, into) == len(runs) // 3, t
                assert into == [7, *runs], t
    for n in [*want, "nobody"]:
        row = got.row(n)
        assert (row is None) == (n not in want)
        if row is not None:
            assert row[1] == want[n][1]


def in_place(b: Bed) -> None:
    b.terms()
    b.cache.write_bytes(b.cache.read_bytes().replace(b'"deploy",3', b'"deploy",40'))


def cut_cache(b: Bed) -> None:
    if b.cache.exists():
        os.truncate(b.cache, 40)


COUNTS = (
    '{"alpha":[3,["deploy",0,"kilo",2.0,"kilo",5]],"beta":[0,["deploy",-0]],'
    '"thai":[-0,[]],"orphan":[9,["deploy",9]]}'
)
MOVED = {"alpha": None, "beta": ["kilo"], "nobody": ["zulu deploy"]}
CHANGES: dict[str, Callable[[Bed], object]] = {
    "nothing": lambda b: None,
    "sidecar changed": lambda b: Q.write_entries(b.side, entries(MOVED)),
    "sidecar cut": lambda b: os.truncate(b.side, b.side.stat().st_size - 9),
    "sidecar empty": lambda b: b.side.write_bytes(b""),
    "no entry left": lambda b: Q.write_entries(b.side, dict.fromkeys(SAVED)),
    "sidecar deleted": lambda b: b.side.unlink(),
    "cache changed in place": in_place,
    "cache cut": cut_cache,
    "cache deleted": lambda b: b.cache.unlink(missing_ok=True),
    "cache replaced, equal size and time": lambda b: b.replace_cache(None),
    "cache replaced, count 0, a term twice, length 0": lambda b: b.replace_cache(COUNTS),
    "cache replaced, no entry": lambda b: b.replace_cache("{}"),
}


# Nothing held, held but not used again, held with the table made.
@pytest.mark.parametrize("before", range(5))
@pytest.mark.parametrize("change", CHANGES)
def test_a_change_of_the_files_is_seen(bed, change, before):
    for _ in range(before):
        bed.check()
    CHANGES[change](bed)
    for _ in range(4):
        bed.check()


@pytest.mark.parametrize("before", (0, 1, 3))
def test_a_sidecar_that_appears_is_seen_by_the_next_recall(bed, before):
    bed.side.unlink()
    for _ in range(before):
        assert bed.ask() is None
    Q.write_entries(bed.side, entries(SAVED))
    assert bed.check() is not None


def test_an_orphan_counts_nowhere(tmp_path, monkeypatch):
    b = Bed(tmp_path, monkeypatch, {"orphan": ["deploy"]})
    for _ in range(4):
        assert b.check().side(POOLS[1]).total == 0


def test_entries_are_held_while_the_files_are_the_same_and_only_then(bed):
    bed.ask()  # writes the cache
    held = bed.ask()
    assert bed.ask() is held
    assert held.side(list(POOLS[1])) is held.side(list(POOLS[1]))  # equal names in a new list
    bed.replace_cache(None)
    assert bed.ask() is not held


def test_a_pool_that_changes_its_list_of_names_in_place_gets_rows_of_its_own(bed):
    got = bed.ask()
    names = list(POOLS[1])
    assert got.side(names).lengthOf(4) == 0
    names[4] = "beta"
    assert got.side(names).lengthOf(4) == got.row("beta")[1]


def test_at_most_eight_stores_are_held_and_a_ninth_is_answered(tmp_path, monkeypatch):
    beds = [
        Bed(tmp_path / str(i), monkeypatch, {"alpha": ["deploy " + "kilo " * (i + 1)]})
        for i in range(9)
    ]

    def ask(b):
        b.use()
        return b.check()

    for b in beds:
        ask(b)
    first = [ask(b) for b in beds]
    again = [ask(b) is held for b, held in reversed(list(zip(beds, first, strict=True)))]
    assert True in again and False in again


@pytest.fixture
def watched(monkeypatch):
    """Run a call with `seen(path)` called after each whole-file read in binary."""

    def run(seen, call):
        real = builtins.open

        def spy(file, mode="r", *args, **kwargs):
            if mode != "rb":
                return real(file, mode, *args, **kwargs)
            with real(file, mode, *args, **kwargs) as handle:
                data = handle.read()
            seen(os.fsdecode(file))
            return io.BytesIO(data)

        with monkeypatch.context() as patch:
            patch.setattr(builtins, "open", spy)
            return call()

    return run


def test_the_sidecar_is_read_once_per_recall(bed, watched):
    def reads() -> int:
        seen: list[str] = []
        watched(seen.append, bed.ask)
        return seen.count(str(bed.side))

    counts = [reads(), reads(), reads()]  # no cache yet, from the cache, held
    bed.cache.unlink()
    counts.append(reads())
    Q.write_entries(bed.side, entries({"beta": ["kilo"]}))
    counts.append(reads())
    assert counts == [1, 1, 1, 1, 1]


@pytest.mark.parametrize("cache_of", ["neither", "old", "young"])
def test_a_sidecar_that_changes_during_a_recall_and_gets_its_old_bytes_back(
    tmp_path, monkeypatch, watched, cache_of
):
    b = Bed(tmp_path, monkeypatch, {"alpha": ["zulu"]})
    old = b.side.read_bytes()
    if cache_of == "old":
        b.terms()
    Q.write_entries(b.side, entries({"alpha": None, "beta": ["kilo"]}))
    young = b.side.read_bytes()
    if cache_of == "young":
        b.terms()
    b.side.write_bytes(old)
    seen: list[str] = []

    def change(path: str) -> None:
        seen.append(path)
        if path == str(b.side) and seen.count(path) == 1:
            b.side.write_bytes(young)

    during = watched(change, b.ask)
    assert str(b.side) in seen
    assert during.row("alpha") is not None and during.row("beta") is None  # the bytes it read
    b.side.write_bytes(old)
    for _ in range(3):
        b.check()


def test_a_cache_replaced_while_it_is_read_is_read_again_by_the_next_recall(bed, watched):
    bed.ask()
    seen: list[str] = []

    def change(path: str) -> None:
        seen.append(path)
        if path == str(bed.cache) and seen.count(path) == 1:
            bed.replace_cache('{"alpha":[2,["kilo",2]]}')

    watched(change, bed.ask)
    assert str(bed.cache) in seen
    for _ in range(3):
        bed.check()
