"""The index of rows is the same on Node and here (`storage/indexhead.ts`, `storage/rowindex.ts`).

What the right answers are, `runtime-ts/test/storage-rowindex.test.mjs` says. Here both runtimes
read the same fact files, make the same index of them, byte for byte, and answer alike: over random
stores, from the files the other one wrote, and with one byte of a file changed.
"""

from __future__ import annotations

import json
import random
import shutil
import subprocess
import time
from pathlib import Path

import pytest
from crabpot_runtime import _JS_UNDEFINED, _JsMap

from bantamkit._generated import rowindex
from bantamkit._generated.store import tokens
from bantamkit.storage.hotindex import HotIndex

ROOT = Path(__file__).resolve().parents[2]
DIST = ROOT / "runtime-ts" / "dist"
STORES = 200
QUERY = [
    "alpha",
    "beta",
    "__proto__",
    "10",
    "9",
    "ไท",
    "日本",
    "é",
    "\U00020000x",
    "was",
    "f1",
    "no",
]

NODE = """
const { pathToFileURL } = await import('node:url');
const { readFileSync, writeFileSync } = await import('node:fs');
const load = (name) => import(pathToFileURL(`${process.argv[1]}/${name}.js`).href);
const { HotIndex } = await load('storage/hotindex');
const { RowIndex } = await load('storage/rowindex');
const { tokens } = await load('memory/store');
const given = JSON.parse(readFileSync(0, 'utf8'));
const plain = (m) => [...m].map(([k, v]) => [k, v]);
const attempt = (call) => {
  try {
    return call();
  } catch (error) {
    return ['raised', error.constructor.name, error.message];
  }
};
const READS = {
  names: (x) => plain(x.names()), docs: (x) => plain(x.docs()),
  doc: (x) => given.query.map((n) => x.doc(n)), lens: (x) => given.query.map((n) => x.lens(n)),
  fileOf: (x) => given.query.map((n) => x.fileOf(n)), skipped: (x) => plain(x.skipped),
  loose: (x) => x.loose, df: (x) => plain(x.df()), postings: (x) => plain(x.postings()),
  rest: (x) => [x.docCount(), x.lensTotal(), x.avgdl(), x.headPrint()],
  words: (x) => plain(x.queryWords(given.query, tokens)),
  view: (x) => {
    const v = x.view(given.query);
    const rows = v.cols.name.map((n) => v.rowOf(n) ?? -1);
    return [v.cols, v.live, v.total, plain(v.runs), rows, v.rowOf('no') ?? -1];
  },
};
const reads = (x, names = Object.keys(READS)) =>
  Object.fromEntries(names.map((n) => [n, attempt(() => READS[n](x))]));
const stores = given.stores.map(([root, kind]) => {
  const hot = new HotIndex(root, kind, root, `${root}/node`);
  const docs = [...hot.docs()].sort(([a], [b]) => (Buffer.compare(Buffer.from(a), Buffer.from(b))));
  const skipped = new Map(plain(hot.skipped).sort().map(([f, why]) => [f, [why, '17', 5]]));
  const stamps = {
    dir_mtime_ns: '1700000000000000099', full_at: 'then', loose: hot.loose, skipped,
  };
  const texts = new RowIndex('', kind, '/src').build(docs.map(([, d]) => d), stamps);
  for (const [key, text] of texts) writeFileSync(`${root}/node.${key}`, text);
  const read = new RowIndex(`${root}/node`, kind, '/src');
  return [texts, read.load(), reads(read)];
});
const file = given.damaged[0];
const good = readFileSync(`${file}.${given.damaged[1]}`);
const damaged = given.places.map(([key, at, byte]) => {
  const path = `${file}.${key}`;
  const held = readFileSync(path);
  const now = Buffer.from(held);
  now[at] = byte;
  writeFileSync(path, now);
  const x = new RowIndex(file, 'facts', '/src');
  const got = [x.load(), reads(x, given.asked)];
  writeFileSync(path, held);
  return got;
});
process.stdout.write(JSON.stringify({ stores, damaged }));
"""

WORDS = [
    "alpha",
    "beta",
    "gamma",
    "__proto__",
    "10",
    "9",
    "ไทย",
    "日本語",
    "é",
    "\U00020000x",
    "was",
]


def plain(pairs) -> list:
    return [[key, value] for key, value in pairs]


def view(index) -> list:
    got = index.view(QUERY)
    cols, row_of = got["cols"], got["rowOf"]
    rows = [-1 if (row := row_of(n)) is _JS_UNDEFINED else row for n in [*cols["name"], "no"]]
    return [cols, got["live"], got["total"], plain(got["runs"]), rows[:-1], rows[-1]]


READS = {
    "names": lambda x: plain(x.names()),
    "docs": lambda x: plain(x.docs()),
    "doc": lambda x: [x.doc(n) for n in QUERY],
    "lens": lambda x: [x.lens(n) for n in QUERY],
    "fileOf": lambda x: [x.fileOf(n) for n in QUERY],
    "skipped": lambda x: plain(x.skipped),
    "loose": lambda x: x.loose,
    "df": lambda x: plain(x.df()),
    "postings": lambda x: plain(x.postings()),
    "rest": lambda x: [x.docCount(), x.lensTotal(), x.avgdl(), x.headPrint()],
    "words": lambda x: plain(x.queryWords(QUERY, tokens)),
    "view": view,
}


def attempt(call, index):
    try:
        return call(index)
    except Exception as error:  # noqa: BLE001 - whatever it is, Node has to say the same
        name = getattr(type(error), "_js_name", type(error).__name__)
        return ["raised", name, getattr(error, "message", str(error))]


def reads(index, names=READS) -> dict:
    return json.loads(json.dumps({name: attempt(READS[name], index) for name in names}))


def write_store(root: Path, rng: random.Random, kind: str) -> None:
    folder = root / "facts" if kind == "facts" else root
    folder.mkdir(parents=True)
    for i in range(rng.randrange(1, 14)):
        name = rng.choice(["f", "g", "ไทย", "\U0001f600", "\ue000"]) + str(i)
        shown = rng.choice(["7", '""', "f1", "__proto__"]) if rng.random() < 0.12 else name
        words = " ".join(rng.choice(WORDS) for _ in range(rng.randrange(6)))
        keys = json.dumps(rng.sample(WORDS, rng.randrange(3)), ensure_ascii=False)
        front = f"name: {shown}\ndescription: {json.dumps(words, ensure_ascii=False)}\n"
        front += f"type: {rng.choice(['user', 'project'])}\nkeywords: {keys}\n"
        text = "no fact\n" if rng.random() < 0.05 else f"---\n{front}---\n[[f1]] a/b.ts\n"
        (folder / f"{name}.md").write_text(text, encoding="utf-8", newline="\n")


def build(root: Path, kind: str) -> list:
    hot = HotIndex(root, kind, root, root / "python")
    docs = [doc for _, doc in sorted(hot.docs().items())]
    skipped = _JsMap([[f, [why, "17", 5]] for f, why in sorted(hot.skipped.items())])
    stamps = {
        "dir_mtime_ns": "1700000000000000099",
        "full_at": "then",
        "loose": hot.loose,
        "skipped": skipped,
    }
    return rowindex.RowIndex("", kind, "/src").build(docs, stamps)


def against_hot(root: Path, kind: str, got: dict) -> None:
    hot = HotIndex(root, kind, root, root / "python")
    assert dict(got["docs"]) == dict(hot.docs())
    assert dict(got["postings"]) == {
        t: [list(r) for r in rows] for t, rows in hot.postings().items()
    }
    assert dict(got["df"]) == hot.df()
    assert dict(got["words"]) == hot.query_words(QUERY)
    assert (dict(got["skipped"]), got["loose"]) == (dict(hot.skipped), hot.loose)
    assert got["rest"][:3] == [hot.size(), hot.lens_total(), hot.avgdl()]


def places(stem: str, keys: list[str]) -> list:
    out = []
    for key in keys:
        for at, byte in enumerate(Path(f"{stem}.{key}").read_bytes()):
            turned = 48 + (byte - 45) % 10 if 48 <= byte <= 57 else 121 if byte == 120 else 120
            out += [[key, at, new] for new in (turned, 10) if new != byte]
    return out


@pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")
def test_node_and_python_make_and_read_the_same_index(tmp_path):
    assert (DIST / "storage" / "rowindex.js").is_file(), "build runtime-ts first"
    rng = random.Random(20261228)
    stores = []
    for n in range(STORES):
        kind = "native" if n % 4 == 0 else "facts"
        write_store(tmp_path / str(n), rng, kind)
        stores.append([str(tmp_path / str(n)), kind])
    here = [build(Path(root), kind) for root, kind in stores]
    # The store whose files are damaged: one with documents and no document apart.
    texts = next(
        t for (_, kind), t in zip(stores, here, strict=True) if kind == "facts" and len(t) > 17
    )
    stem = str(tmp_path / "damaged")
    for key, text in texts:
        Path(f"{stem}.{key}").write_text(text, encoding="utf-8", newline="")
    part = max((text, key) for key, text in texts if key.startswith("p") and text.count("\n") > 1)[
        1
    ]
    asked = ["names", "docs", "df", "view"]
    given = {
        "stores": stores,
        "query": QUERY,
        "damaged": [stem, "head"],
        "places": places(stem, ["head", part, "d0"]),
        "asked": asked,
    }
    done = subprocess.run(
        ["node", "--input-type=module", "-e", NODE, str(DIST)],
        input=json.dumps(given),
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=False,
    )
    assert done.returncode == 0, done.stderr
    node = json.loads(done.stdout)
    for (root, kind), made, (other, found, answers) in zip(
        stores, here, node["stores"], strict=True
    ):
        assert made == other, root
        index = rowindex.RowIndex(f"{root}/node", kind, "/src")
        assert index.load() is found is True
        got = reads(index)
        assert got == answers, root
        against_hot(Path(root), kind, got)

    whole = rowindex.RowIndex(stem, "facts", "/src")
    assert whole.load() is True
    good = reads(whole, asked)
    refused = 0
    for (key, at, byte), (found, answers) in zip(given["places"], node["damaged"], strict=True):
        path = Path(f"{stem}.{key}")
        held = path.read_bytes()
        path.write_bytes(held[:at] + bytes([byte]) + held[at + 1 :])
        index = rowindex.RowIndex(stem, "facts", "/src")
        assert index.load() is found is (key != "head"), (key, at)
        assert reads(index, asked) == answers, (key, at)
        for name in asked:
            assert answers[name] == good[name] or answers[name][:2] == ["raised", "DamagedPart"]
        refused += any(answers[name] != good[name] for name in asked)
        path.write_bytes(held)
    assert refused == len(given["places"])


def test_a_view_of_many_terms_is_the_views_of_each(tmp_path):
    facts = tmp_path / "facts"
    facts.mkdir()
    words = [[f"f{i}k{k}" for k in range(600)] for i in range(100)]
    for i, own in enumerate(words):
        front = f"name: n{i}\ndescription: common {' '.join(own)}\ntype: project\n"
        (facts / f"n{i}.md").write_text(f"---\n{front}---\nbody\n", encoding="utf-8")
    docs = [doc for _, doc in sorted(HotIndex(tmp_path, "facts", tmp_path).docs().items())]
    stamps = {"dir_mtime_ns": "17", "full_at": "then", "loose": [], "skipped": _JsMap([])}
    index = rowindex.RowIndex("", "facts", "/src")
    index.build(docs, stamps)
    terms = [*[f"z{i}" for i in range(60_000)], *words[7], "common", "n5"]
    start = time.monotonic()
    many = plain(index.view(terms)["runs"])
    assert time.monotonic() - start < 10
    assert [term for term, _ in many] == [*words[7], "common", "n5"]
    for term, run in [*many[:5], *many[-2:]]:
        assert plain(index.view([term])["runs"]) == [[term, run]]
