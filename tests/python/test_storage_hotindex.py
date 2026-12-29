"""HotIndex (#204, Task 2): the derived, deterministic per-source index.

Mirrored by runtime-ts/test/storage-hotindex.test.mjs
tools/conformance/suites/
storage-index.mjs compares the two runtimes.
"""

import copy
import hashlib
import json
import os
import subprocess
import sys

import pytest

from bantamkit.memory.retrieval import Doc, doc_terms
from bantamkit.storage import FULL_REFRESH_EVERY_S, INDEX_VERSION, HotIndex
from bantamkit.storage.hotindex import SHARDS, dumps, sha16, shard_of


def _fact(d, name, desc, kw=None, body="b", links=None):
    kwl = "".join(f"- {k}\n" for k in (kw or []))
    (d / "facts").mkdir(parents=True, exist_ok=True)
    (d / "facts" / f"{name}.md").write_text(
        f"---\nname: {name}\ndescription: {desc}\ntype: project\n"
        f"created: '2026-10-15'\nlast_recalled: null\n"
        f"links: {links or []}\n"
        + (f"keywords:\n{kwl}" if kw else "")
        + f"---\n\n{body}\n",
        encoding="utf-8",
    )


def _hi(tmp_path, mode="fast"):
    hi = HotIndex(tmp_path / "s", "facts", tmp_path / "home")
    hi.refresh(mode)
    return hi


def _printed(body):
    """A file of the index: the first 16 hex of sha256 of the rest, then the rest."""
    return f"{hashlib.sha256(body.encode()).hexdigest()[:16]}\n{body}"


def _file(hi, part):
    """The file of the index of `hi` that ends in `part`: `head`, `p<n>` or `d<n>`."""
    return hi.path.with_suffix(f".{part}")


def _read_head(hi):
    """The head of `hi` as its second line and its four columns."""
    lines = hi.path.read_text(encoding="utf-8").split("\n")
    return json.loads(lines[1]), [json.loads(line) for line in lines[2:6]]


def _write_head(hi, meta, columns):
    """A head of these values with a print that is right, so that only they are judged."""
    lines = [json.dumps(c, ensure_ascii=False, separators=(",", ":")) for c in columns]
    text = "".join(f"{line}\n" for line in [dumps(meta), *lines])
    hi.path.write_text(_printed(text), encoding="utf-8", newline="")


def _by_name(hi):
    """The columns of `hi` by name; a free row has none."""
    cols = hi.cols()
    return {
        name: (cols["file"][row], cols["length"][row], cols["types"][cols["type"][row]])
        for row, name in enumerate(cols["name"])
        if name
    }


def _runs_by_name(hi, terms):
    """`segments` of `terms`, each row by its name."""
    names = hi.cols()["name"]
    return {
        term: {
            names[row]: run[i + 2]
            for i in range(0, len(run), 3)
            for row in range(run[i], run[i] + run[i + 1])
        }
        for term, run in hi.segments(terms).items()
    }


def test_build_then_fast_is_fresh(tmp_path):
    _fact(tmp_path / "s", "a", "release tag", kw=["ปล่อย"])
    hi = HotIndex(tmp_path / "s", "facts", tmp_path / "home")
    assert hi.refresh("fast") == "rebuilt"
    assert hi.refresh("fast") == "fresh"
    assert hi.docs()["a"]["keywords"] == ["ปล่อย"] and "ปล" in hi.postings()


def test_new_file_via_rename_is_seen_by_fast(tmp_path):
    _fact(tmp_path / "s", "a", "x")
    hi = _hi(tmp_path)
    _fact(tmp_path / "s", "b", "y")  # write_text creates a new entry: dir mtime moves
    assert hi.refresh("fast") in ("patched", "rebuilt") and "b" in hi.docs()


def test_in_place_edit_missed_by_fast_caught_by_full(tmp_path):
    _fact(tmp_path / "s", "a", "old words")
    hi = _hi(tmp_path, "full")
    p = tmp_path / "s" / "facts" / "a.md"
    st = os.stat(tmp_path / "s" / "facts")
    p.write_text(p.read_text(encoding="utf-8").replace("old words", "new words"), encoding="utf-8")
    # an editor that writes in place: the directory mtime does not move
    os.utime(tmp_path / "s" / "facts", ns=(st.st_atime_ns, st.st_mtime_ns))
    assert hi.refresh("fast") == "fresh" and "old" in hi.postings()
    assert hi.refresh("full") == "patched" and "new" in hi.postings() and "old" not in hi.postings()


def test_corrupt_index_is_rebuilt(tmp_path):
    _fact(tmp_path / "s", "a", "x")
    hi = _hi(tmp_path)
    hi.path.write_text("{not json", encoding="utf-8")
    assert hi.refresh("fast") == "rebuilt" and "a" in hi.docs()


def test_wiki_links_are_indexed(tmp_path):
    _fact(tmp_path / "s", "a", "x", body="see [[release-lessons]] and [[b]]", links=["c"])
    hi = _hi(tmp_path)
    assert hi.docs()["a"]["links"] == ["c", "release-lessons", "b"]


def test_native_source_is_never_written(tmp_path):
    n = tmp_path / "native"
    n.mkdir()
    (n / "MEMORY.md").write_text("- [x](x.md)\n", encoding="utf-8")
    (n / "x.md").write_text(
        "---\nname: x\ndescription: d\nmetadata:\n  type: feedback\n---\n\nb\n", encoding="utf-8"
    )
    before = {p.name: p.read_bytes() for p in n.iterdir()}
    hi = HotIndex(n, "native", tmp_path / "home")
    hi.refresh("full")
    assert {p.name: p.read_bytes() for p in n.iterdir()} == before
    assert hi.docs()["x"]["type"] == "feedback"


# ---------------------------------------------------------------- beyond the plan's six


def test_index_lives_under_home_named_by_the_source_realpath(tmp_path):
    _fact(tmp_path / "s", "a", "x")
    (tmp_path / "link").symlink_to(tmp_path / "s")
    hi = HotIndex(tmp_path / "link", "facts", tmp_path / "home")
    hi.refresh("fast")
    index = tmp_path / "home" / ".bantamkit" / "index"
    assert hi.path == index / f"{sha16(tmp_path / 's')}.v6.head"
    assert not (tmp_path / "s" / ".bantamkit").exists() and hi.persisted


def test_bytes_are_the_deterministic_dump(tmp_path):
    _fact(tmp_path / "s", "b", "beta ไทย", kw=["k"])
    _fact(tmp_path / "s", "a", "alpha")
    hi = _hi(tmp_path)
    raw = hi.path.read_bytes()
    assert raw.decode() == _printed(raw.decode()[17:]) and raw.endswith(b"\n")
    lines = raw.decode().split("\n")
    assert len(lines) == 7
    meta, columns = _read_head(hi)
    assert lines[1] == dumps(meta)
    assert meta["version"] == INDEX_VERSION and meta["kind"] == "facts"
    assert meta["source"] == os.path.realpath(tmp_path / "s")
    assert columns[0] == ["a", "b"] and columns[1] == ["", ""]
    _write_head(hi, meta, columns)
    assert hi.path.read_bytes() == raw, "the test writes a head as the index does"
    parts = [_file(hi, f"p{i}").read_text(encoding="utf-8") for i in range(SHARDS)]
    parts.append(_file(hi, "d0").read_text(encoding="utf-8"))
    assert all(text == _printed(text[17:]) for text in parts)
    assert [text[:16] for text in parts] == [*meta["posts"], *meta["blocks"]]
    for term in ("alpha", "beta", "ไท"):
        assert f"\n{term}\t" in parts[shard_of(term)]
    assert "ไทย" in parts[-1]
    # the mtime is written exactly, as a decimal string: it is past 2**53
    stats = [os.stat(tmp_path / "s" / "facts" / f"{n}.md") for n in ("a", "b")]
    held = json.loads(parts[-1].split("\n")[1])
    assert held == [x for st in stats for x in (str(st.st_mtime_ns), st.st_size)]


def test_df_avgdl_and_postings_follow_field_boost(tmp_path):
    # a: name 1 tok (x2) + desc 2 toks = 4; b: name 1 (x2) + desc 1 + kw 1 (x2) = 5 -> 4.5
    _fact(tmp_path / "s", "a", "tag tag")
    _fact(tmp_path / "s", "b", "tag", kw=["zz"])
    hi = _hi(tmp_path)
    assert hi.avgdl() == 4.5
    assert hi.df()["tag"] == 2 and hi.df()["zz"] == 1
    assert hi.postings()["tag"] == [["a", "description", 2], ["b", "description", 1]]
    assert hi.postings()["zz"] == [["b", "keywords", 1]]


def test_gone_file_is_dropped(tmp_path):
    _fact(tmp_path / "s", "a", "x")
    _fact(tmp_path / "s", "b", "y")
    hi = _hi(tmp_path)
    (tmp_path / "s" / "facts" / "b.md").unlink()
    assert hi.refresh("fast") == "patched"
    assert sorted(hi.docs()) == ["a"] and "y" not in hi.postings()


def test_unparsable_file_is_skipped_with_the_stores_sentence(tmp_path):
    _fact(tmp_path / "s", "a", "x")
    (tmp_path / "s" / "facts" / "bad.md").write_text("---\nname: bad\n---\n\nb\n", encoding="utf-8")
    hi = _hi(tmp_path)
    assert hi.skipped == {"bad.md": "malformed fact file bad.md: 'description'"}
    assert sorted(hi.docs()) == ["a"]


def test_a_duplicate_name_keeps_the_first_file_and_hands_over_when_it_goes(tmp_path):
    _fact(tmp_path / "s", "a", "first")
    (tmp_path / "s" / "facts" / "z.md").write_text(
        (tmp_path / "s" / "facts" / "a.md").read_text(encoding="utf-8").replace("first", "second"),
        encoding="utf-8")
    hi = _hi(tmp_path)
    assert hi.docs()["a"]["file"] == "a.md"
    assert hi.skipped == {"z.md": "duplicate name 'a': a.md holds it"}
    (tmp_path / "s" / "facts" / "a.md").unlink()
    hi.refresh("fast")
    assert hi.docs()["a"]["file"] == "z.md" and hi.skipped == {}


def test_version_mismatch_and_other_source_rebuild(tmp_path):
    _fact(tmp_path / "s", "a", "x")
    hi = _hi(tmp_path)
    bad = (("version", INDEX_VERSION + 1), ("source", "/elsewhere"), ("kind", "native"))
    for key, value in bad:
        meta, columns = _read_head(hi)
        meta[key] = value
        _write_head(hi, meta, columns)
        assert hi.refresh("fast") == "rebuilt", key


def test_an_expired_full_at_makes_fast_behave_as_full(tmp_path):
    _fact(tmp_path / "s", "a", "old words")
    hi = _hi(tmp_path, "full")
    p = tmp_path / "s" / "facts" / "a.md"
    st = os.stat(p.parent)
    p.write_text(p.read_text(encoding="utf-8").replace("old words", "new words"), encoding="utf-8")
    os.utime(p.parent, ns=(st.st_atime_ns, st.st_mtime_ns))
    meta, columns = _read_head(hi)
    meta["full_at"] = "2000-01-01T00:00:00Z"
    _write_head(hi, meta, columns)
    assert FULL_REFRESH_EVERY_S == 600
    assert hi.refresh("fast") == "patched" and "new" in hi.postings()


def test_an_unwritable_index_dir_keeps_the_answer_in_memory(tmp_path):
    _fact(tmp_path / "s", "a", "x")
    (tmp_path / "home" / ".bantamkit").mkdir(parents=True)
    (tmp_path / "home" / ".bantamkit" / "index").write_text("a file, not a dir", encoding="utf-8")
    hi = HotIndex(tmp_path / "s", "facts", tmp_path / "home")
    assert hi.refresh("fast") == "rebuilt" and not hi.persisted and "a" in hi.docs()


def test_native_tags_links_and_memory_md_excluded(tmp_path):
    n = tmp_path / "native"
    n.mkdir()
    (n / "MEMORY.md").write_text("---\nname: m\ntype: x\n---\n", encoding="utf-8")
    (n / "y.md").write_text(
        "---\nname: y\ndescription: d\ntags:\n- t1\nlinks:\n- l1\n"
        "metadata:\n  type: user\n---\n\n[[w]]\n",
        encoding="utf-8",
    )
    (n / "bad.md").write_text("---\nname: bad\ndescription: d\n---\n\nb\n", encoding="utf-8")
    hi = HotIndex(n, "native", tmp_path / "home")
    hi.refresh("fast")
    assert sorted(hi.docs()) == ["y"] and hi.docs()["y"]["tags"] == ["t1"]
    assert hi.docs()["y"]["links"] == ["l1", "w"] and list(hi.skipped) == ["bad.md"]


# ---------------------------------------------------------------- v4 (#199, J68-5)


def _runs(tmp_path):
    _fact(tmp_path / "s", "a", "release tag")
    _fact(tmp_path / "s", "b", "release")
    _fact(tmp_path / "s", "c", "tag release", kw=["release"])
    _fact(tmp_path / "s", "d", "notes")


def test_postings_are_run_length_segments_over_doc_ids(tmp_path):
    _runs(tmp_path)
    hi = _hi(tmp_path)
    assert sorted(_by_name(hi)) == ["a", "b", "c", "d"]
    # a code is the description count + 2**17 x the name count + 2**34 x the keyword count
    keyword = 2**34
    assert _runs_by_name(hi, ["release", "tag", "nope"]) == {
        "release": {"a": 1, "b": 1, "c": keyword + 1},
        "tag": {"a": 1, "c": 1},
    }
    # [row, count, code, ...]: rows that follow each other with one code are one run
    assert len(hi.segments(["release"])["release"]) == 6
    assert hi.query(["release"])["release"] == [
        ["a", "description", 1],
        ["b", "description", 1],
        ["c", "description", 1],
        ["c", "keywords", 1],
    ]
    assert {n: v[1] for n, v in _by_name(hi).items()} == {"a": 4, "b": 3, "c": 6, "d": 3}
    assert hi.size() == 4


def test_a_recall_reads_no_documents_part(tmp_path, monkeypatch):
    from bantamkit.memory.store import MemoryStore

    _runs(tmp_path)
    monkeypatch.setenv("BANTAMKIT_INDEX_DIR", str(tmp_path / "idx"))
    store = MemoryStore(tmp_path / "s", create=False)
    first = [f.name for f in store.recall("release tag", stamp=False)]
    part = _file(store.index(), "d0")
    part.write_bytes(b"not a part at all")
    again = MemoryStore(tmp_path / "s", create=False)
    assert [f.name for f in again.recall("release tag", stamp=False)] == first
    assert part.read_bytes() == b"not a part at all"  # the recall did not need it
    assert sorted(again.index().docs()) == ["a", "b", "c", "d"]  # this read did: mended
    assert part.read_bytes() != b"not a part at all"


#: A file of the index, and one of its values written otherwise with the same number of bytes.
ONE_BYTE = {
    "the head": ("head", b'"d"]', b'"e"]'),
    "a postings part": (f"p{shard_of('notes')}", b"notes\t", b"motes\t"),
    "a documents part": ("d0", b'"notes"', b'"motes"'),
}


@pytest.mark.parametrize("which", ONE_BYTE)
def test_a_file_with_one_byte_changed_is_not_believed(tmp_path, which):
    """Every value stays of the right shape: only the print tells."""
    _runs(tmp_path)
    hi = _hi(tmp_path)
    part, old, new = ONE_BYTE[which]
    file = _file(hi, part)
    whole = file.read_bytes()
    assert old in whole
    file.write_bytes(whole.replace(old, new, 1))
    other = HotIndex(tmp_path / "s", "facts", tmp_path / "home")
    other.refresh("fast")
    assert sorted(other.names()) == ["a", "b", "c", "d"]
    assert sorted(other.docs()) == ["a", "b", "c", "d"]
    assert other.docs()["d"]["description"] == "notes" and "notes" in other.postings()


@pytest.mark.parametrize("cut", ["the last line", "one line more"])
def test_a_head_of_other_than_six_lines_is_rebuilt(tmp_path, cut):
    _runs(tmp_path)
    hi = _hi(tmp_path)
    body = hi.path.read_text(encoding="utf-8")[17:]
    body = body[: body.rindex("\n", 0, -1) + 1] if cut == "the last line" else body + "[]\n"
    hi.path.write_text(_printed(body), encoding="utf-8", newline="")
    assert HotIndex(tmp_path / "s", "facts", tmp_path / "home").refresh("fast") == "rebuilt"


def test_a_head_summed_with_other_boosts_is_rebuilt(tmp_path):
    _runs(tmp_path)
    hi = _hi(tmp_path)
    meta, columns = _read_head(hi)
    assert meta["boost"] == [2, 1, 2]
    meta["boost"] = [1, 1, 1]
    _write_head(hi, meta, columns)
    assert HotIndex(tmp_path / "s", "facts", tmp_path / "home").refresh("fast") == "rebuilt"


def test_refs_hold_the_path_references_of_a_fact_200(tmp_path):
    _fact(tmp_path / "s", "a", "plain words", kw=["store.py#recall"], body="see docs/memory.md:3")
    hi = _hi(tmp_path)
    assert INDEX_VERSION == 6
    assert hi.docs()["a"]["refs"] == ["store.py#recall", "docs/memory.md"]


def test_a_version_5_head_is_rebuilt(tmp_path):
    _fact(tmp_path / "s", "a", "x", body="see docs/memory.md")
    hi = _hi(tmp_path)
    meta, columns = _read_head(hi)
    meta["version"] = 5
    _write_head(hi, meta, columns)
    assert hi.refresh("fast") == "rebuilt"
    assert _read_head(hi)[0]["version"] == 6
    assert hi.docs()["a"]["refs"] == ["docs/memory.md"]


def test_native_refs_read_description_then_body_200(tmp_path):
    d = tmp_path / "native"
    d.mkdir()
    (d / "n.md").write_text(
        "---\nname: n\ndescription: touches src/a.ts\nmetadata:\n  type: user\n---\n\n"
        "and b.py#f, src/a.ts:9\n",
        encoding="utf-8",
    )
    hi = HotIndex(d, "native", tmp_path / "home")
    hi.refresh("full")
    assert hi.docs()["n"]["refs"] == ["src/a.ts", "b.py#f"]


def test_a_persist_removes_its_own_stale_temps_and_no_other_index_s(tmp_path):
    """J90-3F: a writer killed between a temp's write and its rename left `<file>.<pid>.tmp`
    forever (red on 2cca2564). The next persist removes this index's own once older than the
    lock's stale window; a fresh one and another index's stay."""
    _fact(tmp_path / "s", "a", "x")
    hi = _hi(tmp_path)
    d, head = hi.path.parent, hi.path.name
    sha = head.split(".")[0]
    old = os.stat(hi.path).st_mtime - 3600
    plant = {
        f"{head}.2000000031.tmp": True,
        f"{sha}.v6.p0.2000000032.tmp": True,
        f"{head}.2000000033.tmp": False,
        "0000000000000000.json.2000000034.tmp": True,
    }
    for name, stale in plant.items():
        (d / name).write_bytes(b"partial")
        if stale:
            os.utime(d / name, (old, old))
    _fact(tmp_path / "s", "b", "y")
    assert hi.refresh("full") in ("patched", "rebuilt") and "b" in hi.docs()
    assert sorted(n for n in os.listdir(d) if n.endswith(".tmp")) == [
        "0000000000000000.json.2000000034.tmp",
        f"{head}.2000000033.tmp",
    ]


def test_a_head_replaced_with_the_same_mtime_and_size_is_reloaded(tmp_path):
    """J90-P4: the held-head check is the head's (mtime_ns, size, inode), as Node's
    `${mtimeNs}:${size}:${ino}`. The generated module read `ino` off an adapter `Stats` that did
    not carry it (`undefined`), so a head renamed over by one of the same mtime and size stayed
    held on Python and was reloaded on Node (red on efda7291)."""
    _fact(tmp_path / "s", "a", "first fact")
    hi = _hi(tmp_path)
    assert _by_name(hi)["a"][2] == "project"
    head = hi.path
    st = os.stat(head)
    meta, columns = _read_head(hi)
    meta["types"] = ["projecx"]
    swap = head.with_name("swap")
    _write_head(type("At", (), {"path": swap}), meta, columns)
    os.utime(swap, ns=(st.st_atime_ns, st.st_mtime_ns))
    os.replace(swap, head)
    now = os.stat(head)
    assert (now.st_mtime_ns, now.st_size) == (st.st_mtime_ns, st.st_size)
    assert now.st_ino != st.st_ino
    hi.refresh("fast")
    assert _by_name(hi)["a"][2] == "projecx"


def test_a_refresh_leaves_the_collector_on(tmp_path):
    """J90-PF2 (#316 G4): `refresh` does not switch the cyclic collector off. J90-PF did, and it
    only moved the collections a refresh owed into the caller's next operation (docs/porting.md,
    *after J90-PF2*); the JSON parses inside it still run with it off, as 9c6bc181's did."""
    import gc

    _fact(tmp_path / "s", "a", "release tag")
    hi = HotIndex(tmp_path / "s", "facts", tmp_path / "home")
    seen = []

    class Spy:
        def __init__(self, inner):
            self.inner = inner

        def refresh(self, mode):
            seen.append(gc.isenabled())
            return self.inner.refresh(mode)

    hi._js = Spy(hi._js)
    was = gc.isenabled()
    gc.enable()
    try:
        assert hi.refresh("fast") == "rebuilt"
        assert hi.refresh("full") == "fresh"
    finally:
        if not was:
            gc.disable()
    assert seen == [True, True]


# ---------------------------------------------------------------- what the front answers

_WORDS = (
    "release tag context window budget hook recall index shard ปล่อย บันทึก ความจำ alpha beta"
).split()
#: The sha256 of each answer about `_sixty`'s store as release 1.0.0 gives it (commit e7e4f8cb),
#: `_asked` run on that release's `runtime-py/src`.
_RELEASE_1_0_0 = {
    "query_words": "781366a3f1aa750520f63e99d8428c208cdfe2fd65acd684dad737b519fee5b4",
    "df": "6d907d955ad8e88d6b86aab023230860efe28f7f6e877a1971dbf8a9479171f8",
    "lens": "416a56df3164c918fec82a41c8f037701f9b3aee2cea52e389ce98537bc380de",
    "avgdl": "184c33cbde80a59a9eab94dcdc28230abb2c973e3fdb0d1aa49e5ae1bcfccd59",
    "postings": "2901ee90a1677b92d542f967f908ffd86ee038ce530e51e9c06e08109e4b8090",
}


def _sixty(tmp_path):
    """60 facts, some with Thai names, some with keywords, and saved queries beside them."""
    from bantamkit.memory import queries

    store = tmp_path / "s"
    saved = {}
    for i in range(60):
        name = f"บันทึก-{i:02d}" if i % 4 == 0 else f"fact-{i:02d}"
        desc = " ".join(_WORDS[(i * j + j) % len(_WORDS)] for j in range(1, 2 + i % 5))
        _fact(store, name, desc, kw=[_WORDS[(i * 3) % len(_WORDS)]] if i % 3 == 0 else None)
        if i % 10 == 0:
            saved[name] = ([f"where is {desc}"], "sha")
    queries.write_entries(queries.sidecar_path(tmp_path / "home", store), saved)
    return store


def _asked(hi):
    """`query_words`, `df`, `lens`, `avgdl` and `postings`, each as canonical text."""
    names = sorted(hi.names())
    return {
        "query_words": dumps(hi.query_words([*_WORDS, "fact", "03", "บันทึก", "absent"])),
        "df": dumps(hi.df()),
        "lens": dumps({name: hi.lens(name) for name in [*names, "absent"]}),
        "avgdl": dumps(hi.avgdl()),
        "postings": dumps(hi.postings()),
    }


def test_the_front_answers_as_release_1_0_0(tmp_path):
    hi = HotIndex(_sixty(tmp_path), "facts", tmp_path / "home")
    hi.refresh("fast")
    assert hi.size() == 60
    got = {key: hashlib.sha256(text.encode()).hexdigest() for key, text in _asked(hi).items()}
    assert got == _RELEASE_1_0_0


def _edit_run(hi, term, run):
    """The run of `term` made `run`, its part and the head printed anew."""
    part = shard_of(term)
    file = _file(hi, f"p{part}")
    lines = file.read_text(encoding="utf-8").split("\n")[1:]
    text = _printed("\n".join(f"{term}\t{run}" if x.startswith(f"{term}\t") else x for x in lines))
    file.write_text(text, encoding="utf-8", newline="")
    meta, columns = _read_head(hi)
    meta["posts"][part] = text[:16]
    _write_head(hi, meta, columns)


@pytest.mark.parametrize(
    "run",
    ["4,1,1", "3,2,1", "0,1,1,9,1,1", "9007199254740993,1,1", "0,0,1", "2,1,1", "1,2,1", "0,4,1"],
)
@pytest.mark.parametrize("met_by", ["a query", "all postings", "a recall", "a patch"])
def test_a_run_that_names_no_row_or_a_free_one_makes_the_index_anew(tmp_path, run, met_by):
    """Rows a, b, a free one, d; the print of the part and of the head are right."""
    _runs(tmp_path)
    hi = _hi(tmp_path)
    (tmp_path / "s" / "facts" / "c.md").unlink()
    assert hi.refresh("fast") == "patched"
    assert hi.cols()["name"] == ["a", "b", "", "d"]
    clean = hi.query(["release", "tag"])
    whole = HotIndex(tmp_path / "s", "facts", tmp_path / "whole")
    whole.refresh("fast")
    segments = whole.segments(["release", "tag"])
    _edit_run(hi, "release", run)
    other = HotIndex(tmp_path / "s", "facts", tmp_path / "home")
    if met_by != "a patch":
        assert other.refresh("fast") == "fresh"
        if met_by == "all postings":
            assert other.postings()["release"] == clean["release"]
        if met_by == "a recall":
            assert other.segments(["release", "tag"]) == segments
            assert other.cols()["name"] == ["a", "b", "d"]
        assert other.query(["release", "tag"]) == clean
        assert other.cols()["name"] == ["a", "b", "d"]
    else:
        _fact(tmp_path / "s", "e", "release notes")
        assert other.refresh("fast") == "rebuilt"
        assert [row[0] for row in other.query(["release"])["release"]] == ["a", "b", "e"]


def test_a_run_that_names_a_free_row_is_met_by_a_patch_that_leaves_it_free(tmp_path):
    _runs(tmp_path)
    hi = _hi(tmp_path)
    (tmp_path / "s" / "facts" / "c.md").unlink()
    assert hi.refresh("fast") == "patched"
    start, _, code = hi.segments(["release"])["release"][:3]
    assert start == 0
    _edit_run(hi, "release", f"0,4,{code}")
    _fact(tmp_path / "s", "a", "other words")
    other = HotIndex(tmp_path / "s", "facts", tmp_path / "home")
    assert other.refresh("full") == "rebuilt"
    assert [row[0] for row in other.query(["release"])["release"]] == ["b"]


@pytest.mark.parametrize(
    ("stamp", "seen"),
    [
        *[(s, True) for s in ["junk", "", "z", "2999-01-01t00:00:00z", "2999-02-30T00:00:00Z"]],
        *[(s, True) for s in ["2999-01-01T24:00:00Z", "2999-01-01T00:00:00.000Z"]],
        ("2999-01-01T00:00:00Z\n", True),
        ("2999-01-01T00:00:00Z", False),  # one to come is waited for, as in 1.0.0
    ],
)
def test_a_full_at_that_is_no_stamp_makes_fast_behave_as_full(tmp_path, stamp, seen):
    _fact(tmp_path / "s", "a", "old words")
    hi = _hi(tmp_path, "full")
    folder = tmp_path / "s" / "facts"
    st = os.stat(folder)
    _fact(tmp_path / "s", "a", "words edited in place")
    os.utime(folder, ns=(st.st_atime_ns, st.st_mtime_ns))
    meta, columns = _read_head(hi)
    meta["full_at"] = stamp
    _write_head(hi, meta, columns)
    assert ("edited" in _hi(tmp_path).postings()) is seen
    assert (_read_head(hi)[0]["full_at"] == stamp) is not seen


def _valued(tmp_path):
    """A store with the rows a, b, d (in `other.md`, not live), a file that is no fact and one
    outside of it."""
    s = tmp_path / "s"
    _fact(s, "a", "release tag notes")
    _fact(s, "b", "release notes")
    _fact(s, "d", "SUPERSEDED tag")
    (s / "facts" / "d.md").rename(s / "facts" / "other.md")
    (s / "facts" / "q.md").write_text("no fact", encoding="utf-8")
    text = (s / "facts" / "a.md").read_text(encoding="utf-8")
    (s / "outside.md").write_text(text.replace("\nb\n", "\nOUTSIDE\n"), encoding="utf-8")


def _told(hi):
    """What `hi` answers, less the mtimes and which row a document has."""
    return {
        "docs": {n: {**d, "mtime_ns": ""} for n, d in hi.docs().items()},
        "postings": sorted(hi.postings().items()),
        "columns": _by_name(hi),
        "runs": _runs_by_name(hi, ["release", "tag"]),
        "files": [hi.file_of(n) for n in ("a", "b", "d", "")],
        "lens": hi.lens_total(),
        "skipped": sorted(hi.skipped.items()),
    }


def _opened(tmp_path, home="home"):
    return HotIndex(tmp_path / "s", "facts", tmp_path / home)


def _put(hi, keys, value):
    """`value` at the place `keys` of the lines of the head, printed anew."""
    meta, columns = _read_head(hi)
    at = [meta, *columns]
    for k in keys[:-1]:
        at = at[k]
    at[keys[-1]] = value
    if len(keys) == 1:
        meta, *columns = at
    _write_head(hi, meta, columns)


_ROW = ["z.md", "", "", "", [], [], [], [], "5", 1, 0, 0, 0]
#: [place in the lines, values]: a name is of line 1, a file of 2, a length of 3, a type of 4.
#: runtime-ts/test/storage-hotindex.test.mjs has the same.
NO_HEAD = [
    ((1, 0), [None, 5, ["a"], "../../outside", "../outside", "x\0"]),
    ((2, 0), [5, None, "a", "a.txt", "../outside.md", "x/../a.md", "/a.md", "x\0.md", ".."]),
    ((3, 0), ["x", 1e300, 2**53 - 1, 10**15, -1, 1.5, None, True]),
    ((3, 1), [10**15]),
    ((4, 0), ["0", 99, 1, -1, 0.5, None]),
    ((0, "types"), [[], [5], "user"]),
    ((0, "loose"), [[5], [None]]),
    ((0, "stale"), [[99], [-1], [0.5], ["2"], [None], [2, 2], [2, 0]]),
    ((0, "skipped"), [
        {"q.md": v}
        for v in (5, None, [5, "5", 1], [None, "5", 1], ["w", 5, 1], ["w", "5", -1], ["w", "5"])
    ]),
    ((0, "lens_total"), [[-1, 0, 0], [1.5, 0, 0], ["1", 0, 0], [1e300, 0, 0]]),
    ((0, "posts"), [[5] * 16, [""] * 16]),
    ((0, "blocks"), [[""], [5]]),
    ((0, "dir_mtime_ns"), [5, {}]),
    ((0, "apart"), [5, [], "x", _ROW]),
    # Another kind of value in the place of a list or an object: it is asked nothing.
    *(
        ((0, key), [5, "abc", {}, True])
        for key in ("types", "loose", "stale", "lens_total", "posts", "blocks", "apart")
    ),
    *(((line,), [None, 5, "abc", {}, [], True]) for line in range(5)),
    ((0, "skipped"), [None, 5, "abc", ["x"]]),
]


@pytest.mark.parametrize("keys, value", [(k, v) for k, values in NO_HEAD for v in values])
def test_a_head_with_a_value_no_document_could_have_given_is_no_head(tmp_path, keys, value):
    _valued(tmp_path)
    hi = _hi(tmp_path)
    clean = _told(hi)
    _put(hi, keys, value)
    asked = _opened(tmp_path)
    assert asked.refresh("fast") == "rebuilt"
    assert _told(asked) == clean


def test_a_name_twice_makes_the_index_anew(tmp_path):
    _valued(tmp_path)
    hi = _hi(tmp_path)
    clean = _told(hi)
    _put(hi, (1, 1), "a")
    assert sorted(_hi(tmp_path).names()) == ["a", "b", "d"]  # no documents part is read
    assert _told(_hi(tmp_path)) == clean


@pytest.mark.parametrize("keys", [(3, 0), (0, "lens_total", 1)])
def test_lengths_that_do_not_add_up_are_not_written_on(tmp_path, keys):
    _valued(tmp_path)
    hi = _hi(tmp_path)
    clean = _told(hi)
    _put(hi, keys, 1)
    asked = _opened(tmp_path)
    assert asked.refresh("fast") == "fresh"  # of the right form
    assert asked.refresh("full") == "rebuilt"
    assert _told(asked) == clean


@pytest.mark.parametrize(
    "k, value", [(0, "../outside.md"), (0, "a.md"), (0, 5), (1, "z"), (4, "x"), (9, -1), (10, "x")]
)
def test_the_document_without_a_name_is_judged_as_the_rows_are(tmp_path, k, value):
    _valued(tmp_path)
    (tmp_path / "s" / "facts" / "z.md").write_text(
        "---\nname: ''\ndescription: release\ntype: project\n---\n\nb\n", encoding="utf-8"
    )
    hi = _hi(tmp_path)
    clean = _told(hi)
    assert clean["files"][3] == "z.md" and _opened(tmp_path).refresh("fast") == "fresh"
    _put(hi, (0, "apart", k), value)
    if value == "../outside.md":  # what the head skipped agrees
        both = {"q.md": ["w", "5", 1], "z.md": ["w", "5", 1], value: [None, "5", 1]}
        _put(hi, (0, "skipped"), both)
    asked = _opened(tmp_path)
    assert asked.refresh("fast") == "rebuilt"
    assert _told(asked) == clean


def _edit_docs(hi, edit):
    """The lines of the first documents part changed by `edit`, it and the head printed anew."""
    file = _file(hi, "d0")
    lines = edit(file.read_text(encoding="utf-8").split("\n")[1:-1])
    text = _printed("".join(f"{line}\n" for line in lines))
    file.write_text(text, encoding="utf-8", newline="")
    _put(hi, (0, "blocks", 0), text[:16])


def _at(i, line):
    return lambda lines: [line if k == i else x for k, x in enumerate(lines)]


def _field(k, value):
    def edit(lines):
        row = json.loads(lines[1])
        row[k] = value
        return _at(1, json.dumps(row, separators=(",", ":")))(lines)

    return edit


NO_ROW = {
    "no object": _at(1, "5"),
    "not JSON": _at(1, "{"),
    "free, and the head names one": _at(1, "null"),
    "short": _at(1, '["a.md","a"]'),
    "another name": _field(1, "b"),
    "another file": _field(0, "../outside.md"),
    "a number for a text": _field(2, 5),
    "a text for a list": _field(4, "x"),
    "a number in a list": _field(5, [5]),
    "a number for a time": _field(8, 5),
    "a size below 0": _field(9, -1),
    "a count that is none": _field(10, "x"),
    "a row less": lambda lines: lines[:-1],
    "a row more": lambda lines: [*lines, "null"],
}
NO_PATCH = {
    **NO_ROW,
    "stats that are no list": _at(0, "{}"),
    "stats that are not JSON": _at(0, "["),
    "stats that are short": _at(0, '["5",1]'),
    "counts that are not the length": _field(10, 7),
}


@pytest.mark.parametrize("what", NO_ROW)
def test_a_documents_part_with_rows_the_head_does_not_name_is_damaged(tmp_path, what):
    _valued(tmp_path)
    hi = _hi(tmp_path)
    clean = _told(hi)
    _edit_docs(hi, NO_ROW[what])
    assert _told(_hi(tmp_path)) == clean
    _edit_docs(_hi(tmp_path, "full"), NO_ROW[what])
    assert _hi(tmp_path).doc("a")["description"] == "release tag notes"


@pytest.mark.parametrize("what", NO_PATCH)
def test_a_patch_writes_nothing_on_from_a_damaged_documents_part(tmp_path, what):
    _valued(tmp_path)
    _edit_docs(_hi(tmp_path), NO_PATCH[what])
    _fact(tmp_path / "s", "a", "release tag notes", body="other words")
    _fact(tmp_path / "s", "e", "release")
    saved = _opened(tmp_path)
    assert saved.refresh("full") == "rebuilt"
    whole = _opened(tmp_path, "whole")
    whole.refresh("full")
    assert _told(saved) == _told(whole)


@pytest.mark.parametrize(
    "keys, value", [((2, 0), "../outside.md"), ((1, 0), "../../outside"), ((1, 0), "../outside")]
)
def test_no_head_sends_a_recall_out_of_the_facts_folder(tmp_path, monkeypatch, keys, value):
    from bantamkit.memory.store import MemoryStore

    monkeypatch.setenv("BANTAMKIT_INDEX_DIR", str(tmp_path / "home"))
    _valued(tmp_path)
    (tmp_path / "s" / "facts" / "q.md").unlink()  # a recall names it

    def ask():
        store = MemoryStore(tmp_path / "s", create=False)
        return [(f.name, f.body) for f in store.recall("release tag", stamp=False)]

    clean = ask()
    _put(MemoryStore(tmp_path / "s", create=False).index(), keys, value)
    assert ask() == clean and "OUTSIDE" not in str(clean)


def test_a_caller_who_changes_every_list_of_a_pool_changes_no_index_and_no_later_pool(
    tmp_path, monkeypatch
):
    from bantamkit._generated import store as g
    from bantamkit.memory.store import MemoryStore

    monkeypatch.setenv("BANTAMKIT_INDEX_DIR", str(tmp_path / "home"))
    s = tmp_path / "s"
    for name, text in (("c", "release tag"), ("a", "SUPERSEDED release"), ("b", "notes tag")):
        _fact(s, name, text)
    (s / "facts" / "a.md").rename(s / "facts" / "x.md")  # so the rows are not in name order
    store = MemoryStore(s, create=False)
    asked = ["release", "tag"]

    def spoil(lists):
        for held in lists:
            held.reverse()
            held.append(held[0])
            held[0] = 7

    def spoil_all():
        p = store.pool(asked)
        spoil([p.names, p.lengths, p.types, p.type_names, p.stale, p.files, *p.segs.values()])
        p.segs.clear()
        p.df.clear()
        raw = g.MemoryStore.poolIndexed(store.index()._js, asked)
        columns = ("names", "lengths", "types", "typeNames", "stale", "files")
        spoil([raw[k] for k in columns])
        spoil([run for _, run in raw["segs"]])

    clean = copy.deepcopy(store.pool(asked))
    spoil_all()
    assert store.pool(asked) == clean
    spoil_all()
    _fact(s, "e", "release notes")  # a save, from the index this store holds
    assert store.index().refresh("fast") == "patched"
    whole = HotIndex(s, "facts", "", tmp_path / "whole")
    whole.refresh("fast")
    opened = HotIndex(s, "facts", "", tmp_path / "home")
    assert opened.refresh("fast") == "fresh"
    assert _told(opened) == _told(whole)
    assert MemoryStore._pool_indexed(opened, asked) == MemoryStore._pool_indexed(whole, asked)


@pytest.mark.parametrize("first", ["rebuilt", "patched"])
def test_a_file_that_lands_while_the_folder_is_listed_is_seen_by_the_next_look(tmp_path, first):
    _fact(tmp_path / "s", "a", "release tag")
    if first == "patched":
        _hi(tmp_path)
    _fact(tmp_path / "s", "b", "release notes")
    hi = _opened(tmp_path)
    files = hi._js.rows.files
    listing = files.listing

    def late():
        got = listing()
        _fact(tmp_path / "s", "late", "release late")
        return got

    object.__setattr__(files, "listing", late)
    assert hi.refresh("fast") == first
    assert sorted(hi.names()) == ["a", "b"]
    after = _opened(tmp_path)
    assert after.refresh("fast") == "patched"
    assert sorted(after.names()) == ["a", "b", "late"]


def test_a_head_that_lands_right_after_the_read_of_the_one_before_is_read_at_the_next_look(
    tmp_path,
):
    _fact(tmp_path / "s", "a", "release tag")
    _hi(tmp_path)
    hi = _opened(tmp_path)
    rows = hi._js.rows
    on_disk = rows.onDisk
    landed = []

    def read(key):
        text = on_disk(key)
        if key == "head" and not landed:
            landed.append(key)
            _fact(tmp_path / "s", "b", "release notes")
            _hi(tmp_path)  # another process: its head is there now
        return text

    object.__setattr__(rows, "onDisk", read)
    rows.load()
    assert sorted(hi.names()) == ["a"]
    assert hi.refresh("fast") == "fresh"  # the head on disk is taken, not patched
    assert sorted(hi.names()) == ["a", "b"]


_MANY_LINKS = """
import resource, sys
from pathlib import Path
from bantamkit.storage.hotindex import HotIndex

s, home = Path(sys.argv[1]), Path(sys.argv[2])
def peak():
    kept = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return kept if sys.platform == "darwin" else kept * 1024
def fact(name, description, body="b"):
    text = f"---\\nname: {name}\\ndescription: {description}\\ntype: project\\n---\\n\\n{body}\\n"
    (s / "facts" / f"{name}.md").write_text(text, encoding="utf-8")
(s / "facts").mkdir(parents=True)
body = " ".join(f'[[{i:x}"]]' for i in range(95000))
for i in range(8):
    fact(f"n{i}", "alpha", body)
HotIndex(s, "facts", home).refresh("full")
fact("zz", "quilt")
was = peak()
hi = HotIndex(s, "facts", home)
assert hi.refresh("full") == "patched"
assert [n for n, *_ in hi.query(["quilt"])["quilt"]] == ["zz"]
print((peak() - was) // 1_000_000)
"""


def test_a_save_to_a_part_with_very_many_links_takes_little_memory(tmp_path):
    pytest.importorskip("resource")
    argv = [sys.executable, "-c", _MANY_LINKS, str(tmp_path / "s"), str(tmp_path / "home")]
    run = subprocess.run(argv, capture_output=True, text=True, encoding="utf-8", check=False)
    assert run.returncode == 0, run.stderr
    assert int(run.stdout) < 160  # MB, for 7 MB of facts


def test_a_word_weighs_in_the_index_what_it_weighs_in_the_file_whatever_fields_hold_it(
    tmp_path, monkeypatch
):
    from bantamkit.memory.store import MemoryStore

    monkeypatch.setenv("BANTAMKIT_INDEX_DIR", str(tmp_path / "home"))
    s = tmp_path / "s"
    (s / "facts").mkdir(parents=True)
    want = {}
    for i in range(27):
        name, text = f"f{i}" + "-tag" * (i % 3), "fact" + " tag" * (i // 3 % 3)
        keywords = ["tag"] * (i // 9)
        (s / "facts" / f"{name}.md").write_text(
            f"---\nname: {name}\ndescription: {text}\ntype: project\ncreated: '2026-01-01'\n"
            f"last_recalled: null\nlinks: []\nkeywords: [{', '.join(keywords)}]\n---\n\nbody\n",
            encoding="utf-8",
        )
        weight = doc_terms(Doc(name, text, tuple(keywords)))[0].get("tag")
        if weight is not None:
            want[name] = weight
    pool = MemoryStore(s, create=False).pool(["tag"])
    assert pool.facts is None  # the index's answer
    seg = pool.segs["tag"]
    got = {
        pool.names[start + i]: weight
        for start, count, weight in zip(seg[::3], seg[1::3], seg[2::3], strict=True)
        for i in range(count)
    }
    assert got == want
