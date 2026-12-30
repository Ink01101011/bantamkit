"""A pool whose rows are in no order, with free rows between them (`Pool.rowOf`), is ranked as the
same pool in name order: the hits, their order, all bits of each score and weight. The generated
modules; runtime-ts/test/rank-rows.test.mjs ranks pools of its own."""

from __future__ import annotations

import random
import struct
from collections import Counter

import pytest
from crabpot_runtime import _JsMap, _JsSet

from bantamkit._generated import store as g
from bantamkit._generated.queryrows import LayerQueries
from bantamkit._generated.sparserank import score_rows
from bantamkit.memory.queries import qdoc
from bantamkit.memory.retrieval import BM25F, Doc, QueryScorer, doc_terms, query_terms
from bantamkit.memory.store import Fact, _pools_in, _Scorer, pool_of

WORDS = ["store", "recall", "index", "budget", "hook", "session", "the", "of", "a", "ก"]
WORDS += ["ความจำ", "デプロイ", "café"]
SEEN: Counter[str] = Counter()


def bits(x) -> bytes:
    return struct.pack(">d", x)


def js(d) -> _JsMap:
    return _JsMap([[k, v] for k, v in d.items()])


def terms(text: str) -> list:
    weights, length = doc_terms(Doc("", qdoc([text]), ()))
    return [js(weights), length]


def held(facts, q):
    """An index's pool of `facts`, as the generated modules hold it."""
    pools, _ = _pools_in([pool_of(facts, q, True)])
    return {**pools[0], "facts": None, "files": ["" for _ in facts], "indexed": True}


def shuffled(pool, r, free: int):
    """`pool` with its rows shuffled, and `free` rows that hold no fact among them."""
    olds = [*range(len(pool["names"])), *([-1] * free)]
    r.shuffle(olds)
    row_at = {old: row for row, old in enumerate(olds)}
    segs = {}
    for t, seg in iter(pool["segs"]):
        runs = []
        for start, count, weight in zip(seg[::3], seg[1::3], seg[2::3], strict=True):
            runs += [[row_at[start + i], 1, weight] for i in range(count)]
        segs[t] = [x for run in sorted(runs) for x in run]

    def column(of, none):
        return [none if old < 0 else of[old] for old in olds]

    names = column(pool["names"], "")
    free_stale = [i for i, n in enumerate(names) if n == "" and r.random() < 0.5]
    return {
        **pool,
        "names": names,
        "lengths": column(pool["lengths"], 7),  # what the fact that was there left behind
        "types": column(pool["types"], 0),
        "stale": sorted([row_at[i] for i in pool["stale"]] + free_stale),
        "segs": js(segs),
        "files": names,
        "rowOf": g.rows_by_name([n or f"\0free {i}" for i, n in enumerate(names)]),
    }


class Bed:
    def __init__(self, seed: int):
        r = self.r = random.Random(seed)
        sizes = [[60], [1, 1, 1], [20, 9, 12], [50, 20, 30], [0, 6, 6]][seed % 5]
        self.names: list[str] = []
        self.layers = [self.layer(at, n) for at, n in enumerate(sizes)]
        self.sides = None
        if seed % 3:
            share = 1.0 if seed % 3 == 1 else 0.3
            self.sides = []
            for facts in self.layers:
                rows = {f.name: terms(self.phrase(4)) for f in facts if r.random() < share}
                rows[""] = terms("store hook budget w1 w2")  # no free row may take it
                self.sides.append(LayerQueries(js(rows)))

    def phrase(self, n: int) -> str:
        r = self.r
        words = (r.choice(WORDS) if r.random() < 0.7 else f"w{r.randrange(60)}" for _ in range(n))
        return " ".join(words)

    def layer(self, at: int, count: int) -> list[Fact]:
        r = self.r
        facts = {}
        for _ in range(count):
            shadows = at > 0 and self.names and r.random() < 0.4
            fresh = f"{r.choice(['n', 'ก', 'Z', '😀', chr(0xFFEE)])}{r.randrange(900)}"
            name = r.choice(self.names) if shadows else fresh
            opening = "SUPERSEDED " if r.random() < 0.15 else ""
            text = "budget hook same words" if r.random() < 0.5 else self.phrase(6)
            kind = r.choice(["feedback", "project", "user", "odd"])
            facts[name] = Fact(name, opening + text, kind, "body", [], None)
            self.names.append(name)
        return list(facts.values())


def named(pools, got) -> list:
    return [(int(layer), pools[int(layer)]["names"][int(row)]) for layer, row in got]


def scored(pools, q, saved, used, context):
    """Score and weight of each row that scores, by layer and name."""
    live = [[i, p] for i, p in enumerate(pools)]
    got = score_rows(live, q, saved, used, context, g.pool_weights)
    at = [(i, n) for i, p in enumerate(pools) for n in p["names"]]
    ids = range(len(at)) if got["ids"] is None else got["ids"]
    rows = zip(ids, got["scores"], got["weights"], strict=True)
    way = "every" if got["ids"] is None else "picked" if len(got["ids"]) else "miss"
    return way, {at[int(i)]: (bits(s), bits(w)) for i, s, w in rows if s != 0}


@pytest.mark.parametrize("seed", range(40))
def test_rows_in_no_order_rank_as_rows_in_name_order(seed):
    bed = Bed(seed)
    r = bed.r
    for _ in range(50):
        prompt = r.choice(
            [bed.phrase(3), bed.phrase(1), "same words", "same words", "the of", "zzz", "?!"]
        )
        asked = query_terms(prompt)
        q = query_terms(bed.phrase(3)) if r.random() < 0.3 else asked
        ratio = r.choice([0.0, 0.0, 0.5, 1.0])
        often = r.choice([0.0, 0.1, 0.4])
        usage = js({**{n: r.random() * 5 for n in bed.names if r.random() < often}, "": 9.0})
        context = js({n: r.random() for n in bed.names if r.random() < 0.2})
        context = context if r.random() < 0.5 else None

        def used(u=usage):
            return u

        ordered = [held(facts, q) for facts in bed.layers]
        mixed = [p if r.random() < 0.2 else shuffled(p, r, r.randrange(9)) for p in ordered]
        for a, b in zip(ordered, mixed, strict=True):
            assert sorted(g.all_names(a)) == sorted(g.all_names(b))
        if len(ordered) == 3:
            shadow = _JsSet([n for p in ordered[:2] for n in p["names"]])
            ordered[2] = g.pool_without(ordered[2], shadow)
            mixed[2] = g.pool_without(mixed[2], shadow)
            assert g.in_name_order(mixed[2])["names"] == ordered[2]["names"]
        saved = rows = None
        scorer = BM25F
        if bed.sides is not None:
            saved = {"prompt": asked, "sides": bed.sides}
            scorer = QueryScorer(prompt)

            def rows(layer, pool, *_):
                got = [bed.sides[layer].row(n) for n in pool["names"]]
                return [None if x is None else (dict(iter(x[0])), x[1]) for x in got]

        way, want = scored(ordered, q, saved, used, context)
        assert scored(mixed, q, saved, used, context)[1] == want
        SEEN[way] += 1

        args = (q, ratio, used, context, _Scorer(scorer), rows)
        best = named(ordered, g.pooled_ranking(ordered, *args, saved))
        assert named(mixed, g.pooled_ranking(mixed, *args, saved)) == best
        # Without `saved` its scorer is one of the caller's own: every row is walked.
        for pools in (ordered, mixed):
            assert named(pools, g.pooled_ranking(pools, *args, None)) == best


def test_every_way_was_taken():
    if sum(SEEN.values()) < 2000:
        pytest.skip("only with the whole file")
    assert min(SEEN["miss"], SEEN["every"], SEEN["picked"]) >= 30, SEEN


def test_a_fact_with_no_name_in_a_pool_made_from_files_keeps_its_saved_queries():
    facts = [Fact(n, "alpha beta", "project", "b", [], None) for n in ("", "f1", "f2", "f3")]
    q = query_terms("yankee")
    saved = {"prompt": q, "sides": [LayerQueries(js({"": terms("zulu yankee")}))]}

    def ranked(pool):
        scorer = _Scorer(QueryScorer("yankee"))
        got = g.pooled_ranking([pool], q, 0.0, lambda: js({}), None, scorer, None, saved)
        return named([pool], got)

    pools, _ = _pools_in([pool_of(facts, q, True)])
    assert ranked(pools[0]) == [(0, "")]
    assert ranked(shuffled(held(facts[1:], q), random.Random(3), 3)) == []
