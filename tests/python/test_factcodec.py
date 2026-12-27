"""`memory/factcodec.py`: the generated fact codec ALONE (owner ruling R5, 2026-12-11; J103-B1).

From #315 to 0.40.x the seam fell back to PyYAML where the codec refused; R5 dropped both
fallbacks, so Python reads, refuses and writes exactly as the generated codec does (as Node does).
The cross-runtime side is `node tools/conformance/run.mjs --suite crabpot-codec` (and `codec`,
`store`); this file holds the Python seam itself, including the values only a Python caller can
put into a Fact (floats at the edges, aware datetimes, a shared list, a set), which the
conformance fuzz cannot build, and a `!!set` value, refused as on Node (owner ruling Q4,
J103-B5: the hold J103-B1 kept is gone).
"""

from __future__ import annotations

import math
import os
import random
from datetime import UTC, date, datetime, timedelta, timezone

import pytest
import yaml
from crabpot_runtime import _JsError

from bantamkit.memory import factcodec
from bantamkit.memory.store import Fact, MemoryStore

SCALARS = [
    0, 1, -7, 2**53 + 1, 10**30, True, False, None, 0.0, -0.0, 1.5, 1e16, 1e21, 5e-324, 1e-7,
    float("inf"), float("-inf"), float("nan"), date(2026, 8, 23), date(1, 1, 1),
    datetime(2026, 8, 23, 10, 0), datetime(2026, 8, 23, 10, 0, 0, 500000),
    datetime(2026, 8, 23, 10, 0, tzinfo=UTC),
    datetime(2026, 8, 23, 10, 0, tzinfo=timezone(timedelta(hours=7))),
    datetime(2026, 8, 23, 10, 0, tzinfo=timezone(timedelta(hours=-3, minutes=-30))),
    "", "plain", "12", "yes", "null", "2026-08-23", " lead", "a: b", "# x", "ภาษาไทย", "🐔",
    "x" * 120, "a\nb", "it's", "a\tb",
]


def _value(rnd: random.Random, depth: int = 0):
    r = rnd.random()
    if depth < 2 and r < 0.15:
        return [_value(rnd, depth + 1) for _ in range(rnd.randrange(4))]
    if depth < 2 and r < 0.25:
        return {f"k{i}": _value(rnd, depth + 1) for i in range(rnd.randrange(4))}
    return rnd.choice(SCALARS)


def _fact(rnd: random.Random, i: int) -> Fact:
    extra = {rnd.choice(["priority", "source", "metadata", "zz"]): _value(rnd) for _ in range(3)}
    return Fact(
        name=f"f-{i}" if rnd.random() < 0.8 else rnd.choice(SCALARS),
        description=rnd.choice(SCALARS),
        type=rnd.choice(["user", "project", 7]),
        body=rnd.choice(["body", "  spaced  \n\n", "a\n---\nb"]),
        links=[rnd.choice(SCALARS) for _ in range(rnd.randrange(3))],
        last_recalled=rnd.choice([None, "2026-01-01", date(2026, 1, 1)]),
        created=rnd.choice(["2026-01-02", date(2026, 1, 2), None]),
        keywords=[rnd.choice(["a", "b c"]) for _ in range(rnd.randrange(3))],
        outcome=rnd.choice([None, "error", "success"]),
        status=rnd.choice([None, "active", "done"]),
        extra=extra,
    )


def _same(a, b) -> bool:
    """Equal values of equal types, NaN equal to NaN (PyYAML reads `.nan` as a fresh NaN)."""
    if type(a) is not type(b):
        return False
    if isinstance(a, float) and math.isnan(a):
        return math.isnan(b)
    if isinstance(a, list):
        return len(a) == len(b) and all(_same(x, y) for x, y in zip(a, b, strict=True))
    if isinstance(a, dict):
        return list(a) == list(b) and all(_same(a[k], b[k]) for k in a)
    if isinstance(a, datetime):
        return a == b and a.utcoffset() == b.utcoffset()
    return a == b


class _NoAliasDumper(yaml.SafeDumper):
    """`safe_dump` that writes an object met twice in full each time, as the codec writes it."""

    def ignore_aliases(self, data):
        return True


def _pyyaml_bytes(fact: Fact) -> str:
    """What `safe_dump` wrote for a fact before R5 (without anchors): the codec's target bytes."""
    meta = {"name": fact.name, "description": fact.description, "type": fact.type,
            "created": fact.created, "last_recalled": fact.last_recalled, "links": fact.links}
    if fact.keywords:
        meta["keywords"] = fact.keywords
    if fact.outcome is not None:
        meta["outcome"] = fact.outcome
    if fact.status is not None and fact.status != "active":
        meta["status"] = fact.status
    for key, value in fact.extra.items():
        if key not in meta:
            meta[key] = value
    dumped = yaml.dump(meta, Dumper=_NoAliasDumper, sort_keys=False, allow_unicode=True)
    return "---\n" + dumped + "---\n\n" + fact.body.strip() + "\n"


_EMPTY_MAP = "an empty mapping is written as {}, which does not read back"


def _written(fact: Fact) -> str | None:
    """`fact_text`, or None where the writer refuses a `{}` (J103-BX, J103-BR m1: PyYAML wrote
    `{}`, which no reader of this package reads back, so the writer refuses it by name)."""
    try:
        return factcodec.fact_text(fact)
    except _JsError as e:
        assert str(e).endswith(_EMPTY_MAP), str(e)
        assert "{}" in _pyyaml_bytes(fact)
        return None


def test_every_write_is_the_codecs_and_the_bytes_safe_dump_wrote():
    # The fuzz builds no shared list, set or tuple, so the codec writes every one but a `{}`
    # (refused since J103-BX, counted); a date object met twice (SCALARS hands out the same
    # object) is written in full twice, as on Node.
    rnd = random.Random(315)
    refused = 0
    for i in range(1500):
        fact = _fact(rnd, i)
        if _written(fact) is None:
            refused += 1
            continue
        assert MemoryStore._fact_text(None, fact) == _pyyaml_bytes(fact)  # type: ignore[arg-type]
    assert 0 < refused < 750


def _codec_reads(front: str) -> bool:
    try:
        factcodec._gen.parse_frontmatter(front)
    except _JsError:
        return False
    return True


def test_every_read_is_the_codecs_and_its_values_are_pyyamls():
    # J103-B1 FINDING (both runtimes, measured): the codec WRITES shapes it does not READ back --
    # an empty mapping (`{}`), a mapping or a list inside a list, a block sequence inside a nested
    # mapping. Only a `Fact` a caller builds can hold one (a file is read by the codec first);
    # before R5 PyYAML read the file back, now it is refused by name, as on Node.
    # J103-BX: the writer now refuses `{}` (`_written`), so every front it writes reads back.
    rnd = random.Random(316)
    refused = 0
    for i in range(1500):
        text = _written(_fact(rnd, i))
        if text is None:
            continue
        front = text.split("---\n", 2)[1]
        if not _codec_reads(front):
            refused += 1
            with pytest.raises(_JsError):
                factcodec.load_frontmatter(front)
            continue
        assert _same(factcodec.load_frontmatter(front), yaml.safe_load(front)), front
    assert refused == 0


@pytest.mark.parametrize(("extra", "sentence"), [
    ({"a": ["x"], "b": None}, None),
    ({"m": {"b": "y", "1": "x"}},
     "cannot emit key 1 under m: an array-index key is listed first by "
     "Object.entries, so the mapping no longer holds its own order"),
    ({"s": {"a"}}, "cannot emit object for key s"),
    ({"t": ("a", "b")}, "cannot emit object for key t"),
    ({"b": b"x"}, "cannot emit object for key b"),
])
def test_a_value_the_codec_cannot_write_is_refused_with_its_sentence(extra, sentence):
    if sentence is None:  # the shared collection: one list, two keys
        shared = ["x"]
        extra = {"a": shared, "b": shared}
        sentence = ("cannot emit b: the same collection appears twice in one document, which "
                    "PyYAML writes as an anchor and an alias")
    fact = Fact(name="n", description="d", type="user", body="b", links=[], last_recalled=None,
                created="2026-01-01", extra=extra)
    with pytest.raises(_JsError) as got:
        MemoryStore._fact_text(None, fact)  # type: ignore[arg-type]
    assert str(got.value) == sentence


def test_a_date_object_met_twice_is_written_in_full_twice():
    d = date(2026, 8, 23)
    fact = Fact(name="n", description="d", type="user", body="b", links=[], last_recalled=None,
                created="2026-01-01", extra={"a": d, "b": d})
    text = factcodec.fact_text(fact)
    assert "a: 2026-08-23\nb: 2026-08-23\n" in text and "&id001" not in text


@pytest.mark.parametrize("front", ["", "# only a comment\n", "\n\n"])
def test_an_empty_frontmatter_is_none(front):
    assert factcodec.load_frontmatter(front) is None


def test_non_text_keys_are_the_codecs_text_keys():
    # Node keys the mapping by the text; so does Python since R5 (PyYAML keyed it by `True`).
    front = "name: n\non: 1\nyes: 2\nnull: 3\nTrue: 4\n"
    expected = {"name": "n", "on": 1, "yes": 2, "null": 3, "True": 4}
    assert factcodec.load_frontmatter(front) == expected


def test_the_two_ruled_classes_read_as_node():
    # yaml11-breaks: U+2028 and the spaces around it are kept (PyYAML folded them as a line
    # break), and a plain scalar holding one is read (PyYAML's scanner broke the line there).
    assert factcodec.load_frontmatter('a: "x \u2028 y"\n') == {"a": "x \u2028 y"}
    assert yaml.safe_load('a: "x \u2028 y"\n') == {"a": "x\u2028y"}
    assert factcodec.load_frontmatter("a: x\u2028y\n") == {"a": "x\u2028y"}
    written = yaml.safe_dump({"a": "x\u2028y"}, allow_unicode=True)
    assert factcodec.load_frontmatter(written) == {"a": "x\u2028  y"}
    # pyyaml-refuses: a raw BEL is read.
    assert factcodec.load_frontmatter("a: \x07\n") == {"a": "\x07"}


@pytest.mark.parametrize(("front", "sentence"), [
    ("a: &x 1\nb: *x\n", '"&" starts an anchor \u2014 YAML this codec does not implement, so it is '
     'refused rather than read as plain text: "&x 1"'),
    ("a: b: c\n",
     'a plain scalar containing ": " is not readable YAML \u2014 PyYAML rejects it too: '
     '"b: c"'),
    ("a: {b: 1}\n", '"{" starts a flow mapping \u2014 YAML this codec does not implement, so it is '
     'refused rather than read as plain text: "{b: 1}"'),
])
def test_a_refusal_is_the_codecs_sentence(front, sentence):
    with pytest.raises(_JsError) as got:
        factcodec.load_frontmatter(front)
    assert type(got.value).__name__ == "FactParseError"
    assert str(got.value) == sentence


@pytest.mark.parametrize(("front", "sentence"), [
    ("name: " + "n" * 32762 + "\n",
     "the frontmatter has 32769 characters, and at most 32768 are read"),
    ("k:\n" + "- " * 65 + "a\n", "a list or mapping more than 64 levels deep is not read"),
    ("k:\n" + "- " * 5000 + "a\n", "a list or mapping more than 64 levels deep is not read"),
])
def test_a_frontmatter_over_a_limit_is_refused_with_the_limit(front, sentence):
    with pytest.raises(_JsError) as got:
        factcodec.load_frontmatter(front)
    assert str(got.value) == sentence


def test_a_frontmatter_at_the_limits_is_read():
    name = "n" * 32761
    assert factcodec.load_frontmatter(f"name: {name}\n") == {"name": name}
    read = factcodec.load_frontmatter("k:\n" + "- " * 64 + "a\n")["k"]
    for _ in range(64):
        (read,) = read
    assert read == "a"


# ------------------------------------------------------------------ J86-5: the read cache


def test_a_cached_read_is_the_fresh_read_and_never_the_same_object(monkeypatch):
    monkeypatch.setattr(factcodec, "_READ", {})
    rnd = random.Random(317)
    for i in range(600):
        text = _written(_fact(rnd, i))
        if text is None:
            continue
        front = text.split("---\n", 2)[1]
        if not _codec_reads(front):
            continue
        first = factcodec.load_frontmatter(front)
        again = factcodec.load_frontmatter(front)
        assert _same(again, yaml.safe_load(front)), front
        assert _same(again, first), front
        if isinstance(first, dict):
            assert again is not first
    assert factcodec._READ, "the generated reads were not remembered"


def test_changing_what_a_read_returned_does_not_change_the_next_read(monkeypatch):
    monkeypatch.setattr(factcodec, "_READ", {})
    front = "name: n\nlinks:\n- a\nmetadata:\n  type: user\n  tags: [x]\n"
    got = factcodec.load_frontmatter(front)
    got["links"].append("forged")
    got["metadata"]["tags"].append("forged")
    got["name"] = "forged"
    assert factcodec.load_frontmatter(front) == yaml.safe_load(front) == {
        "name": "n", "links": ["a"], "metadata": {"type": "user", "tags": ["x"]},
    }


def test_the_cache_is_keyed_by_the_text_so_any_edit_is_a_new_read(monkeypatch):
    monkeypatch.setattr(factcodec, "_READ", {})
    assert factcodec.load_frontmatter("name: a\n") == {"name": "a"}
    # Same length, same everything but one byte: a path+mtime+size key could miss this edit.
    assert factcodec.load_frontmatter("name: b\n") == {"name": "b"}
    assert factcodec.load_frontmatter("name: a\n") == {"name": "a"}


def test_only_the_generated_answers_are_kept_and_the_cache_is_bounded(monkeypatch):
    monkeypatch.setattr(factcodec, "_READ", {})
    # A refusal is never kept.
    for front in ("a: &x 1\nb: *x\n", "a: b: c\n"):
        with pytest.raises(_JsError):
            factcodec.load_frontmatter(front)
    assert factcodec._READ == {}
    # A text longer than the bound is answered and not kept.
    monkeypatch.setattr(factcodec, "_READ_LONGEST", 1000)
    long = "name: " + "x" * (factcodec._READ_LONGEST + 1) + "\n"
    assert factcodec.load_frontmatter(long) == yaml.safe_load(long)
    assert factcodec._READ == {}
    # Full means emptied, then the new answer kept: never more than the bound.
    monkeypatch.setattr(factcodec, "_READ_ENTRIES", 3)
    for i in range(7):
        assert factcodec.load_frontmatter(f"name: n{i}\n") == {"name": f"n{i}"}
        assert len(factcodec._READ) <= 3


# ------------------------------------------------------------------- J86-6: the review's fixes


@pytest.mark.parametrize(("front", "want"), [
    # J86-R finding 1 sent these to PyYAML (two raw keys that fold to one native key). Since R5
    # the keys are the codec's text: a repeated key keeps its first place and its last value.
    ("k:\n  yes: 1\n  on: 2\n  yes: 3\n", {"k": {"yes": 3, "on": 2}}),
    ("name: n\nyes: first\non: second\nyes: third\n",
     {"name": "n", "yes": "third", "on": "second"}),
    ("k:\n  null: 1\n  Null: 2\n  null: 3\n", {"k": {"null": 3, "Null": 2}}),
])
def test_raw_keys_are_the_codecs_text_keys(front, want, monkeypatch):
    monkeypatch.setattr(factcodec, "_READ", {})
    assert factcodec.load_frontmatter(front) == want


def test_text_keys_reach_the_store_as_the_codec_reads_them(tmp_path):
    (tmp_path / "facts").mkdir()
    front = (
        "name: f\ndescription: d\ntype: user\ncreated: '2026-01-01'\nlast_recalled: null\n"
        "links: []\nyes: first\non: second\nyes: third\nnested:\n  yes: a\n  on: b\n  yes: c\n"
    )
    (tmp_path / "facts" / "f.md").write_text(f"---\n{front}---\n\nbody\n", encoding="utf-8")
    fact = MemoryStore(tmp_path)._facts()[0]
    assert fact.extra["nested"] == {"yes": "c", "on": "b"}


def test_a_carriage_return_is_the_codecs_text():
    # J86-R finding 2 sent any `\r` to PyYAML; since R5 it is the codec's: text, as on Node. The
    # store reads a file with universal newlines, so no file read meets one.
    assert factcodec.load_frontmatter("name: on\r\n") == {"name": "on\r"}
    assert factcodec.load_frontmatter("a: 'x\ry'\n") == {"a": "x\ry"}


# ------------------------------------------- a `!!set` value is refused (owner ruling Q4, J103-B5)


@pytest.mark.parametrize("front", [
    "name: n\ndescription: !!set {a}\n",
    "name: n\nlinks: !!set {a, b}\n",
    "name: n\nmetadata: !!set {}\n",
    "name: n\nmetadata: !!set\n  ? a\n",
    "name: n\nlinks:\n- !!set {a}\n",
    "name: n\ndescription: !!set {a}\nlinks: &x [a]\n",
    "name: n\ndescription: !!set {a}\nother: {a: 1}\n",
    "name: n\ndescription: !!set {a}\nother: !!str 5\n",
    "name: n\ndescription: !!set {a}\nlinks: [a, [b]]\n",
    "name: n\ndescription: !!set {a}\nother: a: b\n",
    "name: n\ndescription: !!set {a}\n1: x\n",
    "name: n\ndescription: !!set {a: {b}}\n",
])
def test_a_set_value_is_refused_by_the_tag_indicator(front):
    # Owner ruling Q4 (2026-12-11): Node's answer on both runtimes. The codec refuses the file by
    # the `!` indicator, the first construct it meets; the hold that read these five spellings
    # with PyYAML (J103-B1) is gone, and nothing reads a fact file with PyYAML any more.
    assert not hasattr(factcodec, "set_hold")
    with pytest.raises(_JsError) as got:
        factcodec.load_frontmatter(front)
    assert type(got.value).__name__ == "FactParseError"
    assert '"!" starts a tag' in str(got.value), str(got.value)
    with pytest.raises(_JsError):
        factcodec.held_frontmatter(front)


def test_the_cache_is_bounded_by_total_size_as_well_as_count(monkeypatch):
    # J86-R finding 5a: 4096 entries of up to 32 KiB each was a 128 MiB key bound; the size bound
    # (`_READ_BYTES`, 4 MiB of key text as `sys.getsizeof` measures it) holds whatever the count.
    import sys

    assert factcodec._READ_BYTES == 4 << 20
    monkeypatch.setattr(factcodec, "_READ", {})
    monkeypatch.setattr(factcodec, "_READ_SIZE", 0)
    monkeypatch.setattr(factcodec, "_READ_BYTES", 64 << 10)
    for i in range(40):
        front = f"name: n{i}\ndescription: " + "d" * 8000 + "\n"
        assert factcodec.load_frontmatter(front) == yaml.safe_load(front)
        held = sum(sys.getsizeof(text) for text in factcodec._READ)
        assert held == factcodec._READ_SIZE <= 64 << 10
    assert factcodec._READ, "nothing was kept"

def test_a_fact_read_again_is_the_file_as_it_is_now(tmp_path):
    store = MemoryStore(tmp_path)
    store.save("project", "one", "words of the first", "body", links=["b-link"])
    file = tmp_path / "facts" / "one.md"
    (fact,) = store._facts()
    fact.links.append("changed")
    (again,) = store._facts()
    assert again.links == ["b-link"]
    before = file.stat()
    text = file.read_text(encoding="utf-8").replace("the first", "the other")
    file.write_text(text, encoding="utf-8")
    os.utime(file, ns=(before.st_atime_ns, before.st_mtime_ns))
    (edited,) = store._facts()
    assert edited.description == "words of the other"


def test_the_first_read_and_the_next_have_lists_of_their_own(monkeypatch):
    monkeypatch.setattr(factcodec, "_READ", {})
    front = "name: n\nlinks:\n- a\n- b\n"
    first = factcodec.load_frontmatter(front)
    first["links"].append("changed")
    assert factcodec.load_frontmatter(front) == {"name": "n", "links": ["a", "b"]}
