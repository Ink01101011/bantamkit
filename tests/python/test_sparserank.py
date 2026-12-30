"""A pooled recall scores only the rows that can score, and ranks what the walk over every row
ranks: all bits of each score and weight, and the order.
The generated modules, on pools of 1 and 3 layers.

runtime-ts/test/sparserank.test.mjs compares whole recalls, stamped ones and repairs among them."""

from __future__ import annotations

import ast
import random
import struct
from collections import Counter
from pathlib import Path

import pytest
from crabpot_runtime import _JsMap

from bantamkit._generated import sparserank
from bantamkit._generated import store as g
from bantamkit._generated.queryrows import LayerQueries
from bantamkit._generated.sparserank import score_rows
from bantamkit.memory.queries import qdoc
from bantamkit.memory.retrieval import (
    BM25F,
    Doc,
    QueryScorer,
    doc_terms,
    query_terms,
    rank_columns,
)
from bantamkit.memory.store import (
    Fact,
    _pool_in,
    _pools_in,
    _Scorer,
    pool_of,
    pooled_ranking,
)

WORDS = ["store", "recall", "index", "budget", "hook", "gate", "release", "the", "of", "a", "ก"]
WORDS += ["ความจำ", "デプロイ", "café"]
SEEN: Counter[str] = Counter()


def bits(xs) -> list[bytes]:
    return [struct.pack(">d", x) for x in xs]


def js(d) -> _JsMap:
    return _JsMap([[k, v] for k, v in d.items()])


class Every:
    """A scorer of the caller's own: asked for every row, and it keeps the column it gave."""

    dense = True
    fallback = None

    def __init__(self, scorer):
        self.scorer = scorer
        self.last = None

    def label(self):
        return "every"

    used = label

    def floor(self):
        return self.scorer.floor()

    def column(self, cols, vecs):
        self.last = self.scorer.column(cols, vecs)
        return self.last


class Bed:
    def __init__(self, seed: int):
        r = self.r = random.Random(seed)
        sizes = [[40], [1, 1, 1], [12, 5, 6], [60, 20, 30], [90]][seed % 5]
        self.layers = [
            [self.fact(f"n{r.randrange(80):02}-{i}", r) for i in range(n)] for n in sizes
        ]
        self.names = [f.name for facts in self.layers for f in facts]
        self.sides = None
        if seed % 3:
            share = 1.0 if seed % 3 == 1 else 0.3
            self.sides = [self.side(facts, share, r) for facts in self.layers]

    @staticmethod
    def phrase(r, n: int) -> str:
        words = (r.choice(WORDS) if r.random() < 0.8 else f"w{r.randrange(60)}" for _ in range(n))
        return " ".join(words)

    def fact(self, name: str, r) -> Fact:
        opening = r.choice(["", "", "", "", "SUPERSEDED ", "CLOSED: "])
        text = "budget hook same words" if r.random() < 0.4 else self.phrase(r, r.randint(3, 10))
        kind = r.choice(["feedback", "project", "reference", "user", "odd"])
        keywords = [self.phrase(r, 1)] if r.random() < 0.5 else []
        return Fact(name, opening + text, kind, "body", [], None, keywords=keywords)

    def side(self, facts, share: float, r):
        rows = {}
        for name in [f.name for f in facts if r.random() < share] + ["an-orphan"]:
            weights, length = doc_terms(Doc("", qdoc([self.phrase(r, r.randint(2, 9))]), ()))
            rows[name] = [js(weights), length]
        return LayerQueries(js(rows))


def test_rows_are_picked_out_up_to_a_share_of_hits_that_suits_python():
    facts = [Bed(0).fact(f"f{i:02}", random.Random(i)) for i in range(40)]
    ways = {}
    for hits in (0, 1, 8, 9, 40):
        pool = _pool_in(pool_of(facts, ["zzz"], True))
        pool["df"], pool["segs"] = js({"zzz": hits}), js({"zzz": [0, hits, 1] if hits else []})
        got = score_rows([[0, pool]], ["zzz"], None, lambda: js({}), None, g.pool_weights)
        ways[hits] = got["ids"] is None
    assert ways == {0: False, 1: False, 8: False, 9: True, 40: True}


@pytest.mark.parametrize("seed", range(30))
def test_the_picked_rows_rank_as_every_row_does(seed, monkeypatch):
    # The share of Python and the one of Node: rows are picked out or not, the ranking is the same.
    monkeypatch.setattr(sparserank, "MAX_SHARE", 1.1 if seed % 2 else 0.2)
    bed = Bed(seed)
    r = bed.r
    for _ in range(20):
        make = r.choice(["words", "words", "rare", "ties", "stop", "miss", "none"])
        prompt = {
            "words": bed.phrase(r, r.randint(1, 5)), "rare": f"w{r.randrange(60)}",
            "ties": "same words", "stop": "the of a", "miss": "zzz", "none": "?!",
        }[make]
        asked = query_terms(prompt)
        q = query_terms(bed.phrase(r, 3)) if r.random() < 0.3 else asked
        ratio = r.choice([0.0, 0.0, 0.5, 1.0])
        usage = js({n: r.random() * 5 for n in bed.names if r.random() < 0.3})
        context = js({n: r.random() for n in bed.names if r.random() < 0.2})
        context = context if r.random() < 0.5 else None
        pools = [pool_of(facts, q, bed.sides is not None) for facts in bed.layers]
        held, _ = _pools_in(pools)
        saved = rows = None
        scorer = BM25F
        if bed.sides is not None:
            saved = {"prompt": asked, "sides": bed.sides}
            scorer = QueryScorer(prompt)

            def rows(layer, pool, *_):
                got = [bed.sides[layer].row(n) for n in pool["names"]]
                return [None if x is None else (dict(iter(x[0])), x[1]) for x in got]

        def used(u=usage):
            return u

        every = Every(scorer)
        walked = list(g.pooled_ranking(held, q, ratio, used, context, _Scorer(every), rows, None))
        picked = list(g.pooled_ranking(held, q, ratio, used, context, _Scorer(scorer), rows, saved))
        assert picked == walked
        live = [[i, p] for i, p in enumerate(held)]
        got = score_rows(live, q, saved, used, context, g.pool_weights)
        weights = [w for p in held for w in g.pool_weights(p, usage, context)]
        ids = range(len(weights)) if got["ids"] is None else got["ids"]
        assert bits(got["scores"]) == bits([every.last[i] for i in ids])
        if len(ids):
            assert bits(got["weights"]) == bits([weights[i] for i in ids])
        left = set(range(len(weights))).difference(ids)
        assert not any(every.last[i] for i in left)
        order = rank_columns(every.last, weights, ratio, 0.0)
        assert len(order) == len(walked)
        SEEN["miss" if not len(ids) else "every" if got["ids"] is None else "picked"] += 1


def test_every_way_was_taken():
    if sum(SEEN.values()) < 600:
        pytest.skip("only with the whole file")
    assert min(SEEN["miss"], SEEN["every"], SEEN["picked"]) >= 30, SEEN


def test_damaged_runs_are_never_a_miss():
    facts = [Bed(0).fact(f"f{i:02}", random.Random(i)) for i in range(30)]
    q = ["budget", "index"]
    for damage in (lambda s: [*s, *s[:3]], lambda s: [*s[3:], *s[:3]], lambda s: [s[0], 1, 5, *s]):
        pool = pool_of(facts, q)
        pool.segs["budget"] = damage(pool.segs["budget"])
        got = list(pooled_ranking([pool], q, 0.0, dict))
        assert got
        assert got == list(pooled_ranking([pool], q, 0.0, dict, scorer=Every(BM25F)))


def test_a_term_asked_twice_counts_twice():
    facts = Bed(3).layers[0]
    pools = [pool_of(facts, ["budget", "index"]), None]
    q = ["budget", "index", "budget"]
    walked = list(pooled_ranking(pools, q, 0.0, dict, scorer=Every(BM25F)))
    assert list(pooled_ranking(pools, q, 0.0, dict)) == walked != []


@pytest.mark.parametrize("worn", [False, True])
@pytest.mark.parametrize("q", [["budget"], ["budget", "index", "store"], ["nowhere"]])
def test_a_ranking_is_read_to_its_end_or_left_early(q, worn):
    """The compiled package too: there a generator held as a value raised at its end."""
    facts = [Bed(0).fact(f"f{i:02}", random.Random(i)) for i in range(30)]
    pool = _pool_in(pool_of(facts, q, True))
    if worn:
        pool["rowOf"] = g.rows_by_name(pool["names"])
    whole = [[0, row] for _, row in pooled_ranking([pool_of(facts, q, True)], q, 0.0, dict)]

    def ranking():
        return g.pooled_ranking([pool], q, 0.0, lambda *_: _JsMap(), None)

    assert [list(at) for at in ranking()] == whole
    assert bool(whole) == (q != ["nowhere"])
    for read in range(len(whole) + 1):
        walk = ranking()
        assert [list(next(walk)) for _ in range(read)] == whole[:read]
        walk.close()
        walk.close()
        assert next(walk, None) is None
    walk = ranking()
    assert len(list(walk)) == len(whole)
    walk.close()
    assert list(walk) == []


def nested_generators(source: str) -> list[str]:
    """The generators that stand inside another function in `source`."""
    found = []

    def look(node, inside, name):
        for child in ast.iter_child_nodes(node):
            if isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef)):
                look(child, inside + 1, child.name)
            elif isinstance(child, ast.Lambda):
                look(child, inside + 1, "lambda")
            else:
                if isinstance(child, (ast.Yield, ast.YieldFrom)) and inside > 1:
                    found.append(name)
                look(child, inside, name)

    look(ast.parse(source), 0, "")
    return found


def test_no_compiled_module_holds_a_generator_inside_a_function():
    """mypyc drops such a generator's environment when it ends, and closing it then raises. One that
    a function hands on as a value comes out so; one that a loop of its module reads does not."""
    bad = "def f():\n    def g():\n        yield 1\n    return held(g())\n"
    assert nested_generators(bad) == ["g"]
    assert nested_generators("def f():\n    yield 1\n") == []
    compiled = sorted(Path(g.__file__).parent.glob("*.py"))
    assert len(compiled) > 100
    found = {p.name: n for p in compiled if (n := nested_generators(p.read_text(encoding="utf-8")))}
    assert found == {}


@pytest.mark.parametrize(
    "usage, context", [({"c": 3.0}, None), ({}, {"c": 0.5}), ({"d": 3.0}, None)]
)
def test_a_name_a_search_out_of_order_does_not_reach_has_no_usage(usage, context, monkeypatch):
    """The names stand in no order, unsaid: the walk's search misses `c`, and so does this."""
    monkeypatch.setattr(sparserank, "MAX_SHARE", 0.7)  # one row of four is picked out
    pool = {
        "n": 4, "total": 4, "df": js({"word": 1}), "names": ["c", "b", "a", "d"],
        "lengths": [1] * 4, "types": [0] * 4, "typeNames": ["user"], "stale": [],
        "segs": js({"word": [0, 1, 1]}), "facts": None, "files": [""] * 4, "indexed": True,
        "every": None,
    }
    used = js(usage)
    beside = None if context is None else js(context)
    got = score_rows([[0, pool]], ["word"], None, lambda: used, beside, g.pool_weights)
    assert list(got["ids"]) == [0]
    assert bits(got["weights"]) == bits(g.pool_weights(pool, used, beside)[:1])
    assert bits(got["weights"]) == bits(g.pool_weights(pool, js({}), None)[:1])
