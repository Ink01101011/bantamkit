"""An index of rows brought up to its files is the same on Node and here (`storage/rowpatch.ts`).

What the right answers are, `runtime-ts/test/storage-rowpatch.test.mjs` says. Here both runtimes
take the same steps over the same files: every index file has the same bytes after every step, and
each runtime goes on from the files the other one wrote.
"""

from __future__ import annotations

import json
import os
import random
import shutil
import subprocess
from pathlib import Path

import pytest
from crabpot_runtime import _JS_UNDEFINED

from bantamkit._generated import rowindex

ROOT = Path(__file__).resolve().parents[2]
DIST = ROOT / "runtime-ts" / "dist"
SERIES = 40
STEPS = 15
WORDS = ["alpha", "beta", "__proto__", "10", "ไทย", "日本語", "é", "\U00020000x", "was"]

# A server of steps: a line in is `[facts folder, stem, mode]`, a line out what `refresh` answered.
# The index of a stem is held from one step to the next.
NODE = """
const { pathToFileURL } = await import('node:url');
const fs = await import('node:fs');
const readline = await import('node:readline');
const at = (name) => pathToFileURL(`${process.argv[1]}/${name}.js`).href;
const { RowIndex } = await import(at('storage/rowindex'));
const order = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b));
const sourceOf = (dir) => ({
  listing: () => fs.readdirSync(dir).sort(order).map((f) => {
    const st = fs.statSync(`${dir}/${f}`, { bigint: true });
    return [f, st.mtimeNs.toString(), Number(st.size)];
  }),
  parse: (f) => {
    const doc = JSON.parse(fs.readFileSync(`${dir}/${f}`, 'utf8'));
    return typeof doc === 'string' ? doc : { ...doc, file: f };
  },
  dirMtime: () => fs.statSync(dir, { bigint: true }).mtimeNs.toString(),
});
const held = new Map();
for await (const line of readline.createInterface({ input: process.stdin })) {
  const [dir, stem, mode] = JSON.parse(line);
  if (!held.has(stem)) held.set(stem, new RowIndex(stem, 'facts', '/src', sourceOf(dir)));
  const index = held.get(stem);
  const did = index.refresh(mode);
  const view = index.view(['alpha', 'beta', '10', 'was']);
  const got = [did, index.builds, index.patches, [...view.runs], view.live, view.total];
  process.stdout.write(`${JSON.stringify([...got, [...index.docs()]])}\\n`);
}
"""


def source_of(folder: Path) -> dict:
    """What `RowSource` names, as the generated code calls it."""

    def listing() -> list:
        out = []
        for file in sorted(os.listdir(folder)):
            st = os.stat(folder / file)
            out.append([file, str(st.st_mtime_ns), st.st_size])
        return out

    def parse(file: str) -> dict | str:
        doc = json.loads((folder / file).read_text(encoding="utf-8"))
        return doc if isinstance(doc, str) else {**doc, "file": file}

    return {
        "listing": listing,
        "parse": parse,
        "dirMtime": lambda: str(os.stat(folder).st_mtime_ns),
    }


def step(index, mode: str) -> list:
    did = index.refresh(mode)
    view = index.view(["alpha", "beta", "10", "was"])
    assert view is not None and view is not _JS_UNDEFINED
    runs = [[term, run] for term, run in view["runs"]]
    docs = [[name, doc] for name, doc in index.docs()]
    got = [did, index.builds, index.patches, runs, view["live"], view["total"], docs]
    return json.loads(json.dumps(got))


def write(folder: Path, file: str, rng: random.Random, name: str) -> None:
    doc = {
        "name": name,
        "description": " ".join(rng.choice(WORDS) for _ in range(rng.randrange(6))),
        "type": rng.choice(["user", "project"]),
        "keywords": rng.sample(WORDS, rng.randrange(3)),
        "links": ["n1"],
        "tags": [],
        "refs": [f"a/{rng.randrange(9)}.ts"],
        "loose": rng.random() < 0.1,
    }
    text = json.dumps("no fact" if rng.random() < 0.05 else doc, ensure_ascii=False)
    new = folder.parent / "new"
    new.write_text(text, encoding="utf-8", newline="\n")
    os.replace(new, folder / file)


def change(folder: Path, rng: random.Random, made: int) -> str:
    """One change of the files; how the index is to look at them."""
    files = sorted(os.listdir(folder))
    what = rng.choice(
        ["save"] * 3 + ["update", "drop", "rename", "twin", "nameless", "most", "edit"]
    )
    some = rng.choice(files) if files else "n0.md"
    if what == "save" or not files:
        write(folder, f"n{made}.md", rng, f"n{made}")
    elif what == "update":
        write(folder, some, rng, some[:-3])
    elif what == "drop":
        (folder / some).unlink()
    elif what == "rename":
        os.replace(folder / some, folder / f"{rng.choice('az')}{made}.md")
    elif what == "twin":
        write(folder, f"{rng.choice('az')}{made}.md", rng, some[:-3])
    elif what == "nameless" and rng.random() < 0.3:
        write(folder, "nameless.md", rng, "")
    elif what == "most":
        for file in files:
            if rng.random() < 0.7:
                (folder / file).unlink()
    elif what == "edit":
        text = (folder / some).read_text(encoding="utf-8").replace("alpha", "gamma")
        (folder / some).write_text(text, encoding="utf-8", newline="\n")
        return "full"
    return "fast"


def index_files(stem: Path) -> dict[str, str]:
    """Every file of an index; in the head, neither when it was made nor the print over that."""
    out = {}
    for path in sorted(stem.parent.glob(f"{stem.name}.*")):
        text = path.read_text(encoding="utf-8")
        if path.name.endswith(".head"):
            head = json.loads(text.split("\n")[1])
            assert len(head.pop("full_at")) == 20
            text = json.dumps(head) + "\n".join(text.split("\n")[2:])
        out[path.name] = text
    return out


@pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")
def test_node_and_python_change_an_index_the_same_way(tmp_path):
    assert (DIST / "storage" / "rowpatch.js").is_file(), "build runtime-ts first"
    rng = random.Random(20261229)
    seen: dict[str, int] = {}
    node = subprocess.Popen(
        ["node", "--input-type=module", "-e", NODE, str(DIST)],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
        encoding="utf-8",
    )

    def ask(folder: Path, stem: Path, mode: str) -> list:
        node.stdin.write(json.dumps([str(folder), str(stem), mode]) + "\n")
        node.stdin.flush()
        return json.loads(node.stdout.readline())

    try:
        for n in range(SERIES):
            folder = tmp_path / str(n) / "facts"
            folder.mkdir(parents=True)
            for i in range(rng.choice([0, 3, 30])):
                write(folder, f"n{i}.md", rng, f"n{i}")
            ours, theirs, both = (tmp_path / str(n) / name / "x.v6" for name in ("a", "b", "c"))
            source = source_of(folder)
            here = rowindex.RowIndex(str(ours), "facts", "/src", source)
            turns = rowindex.RowIndex(str(both), "facts", "/src", source)
            mode = "fast"
            for made in range(100, 100 + STEPS):
                got = step(here, mode)
                assert got == ask(folder, theirs, mode), (n, made)
                assert index_files(ours) == index_files(theirs), (n, made)
                seen[got[0]] = seen.get(got[0], 0) + 1
                # One index both write in turns: the documents are those of the index of one writer.
                one = step(turns, mode) if made % 2 else ask(folder, both, mode)
                assert one[4:] == got[4:], (n, made)
                assert index_files(both) == index_files(ours), (n, made)
                mode = change(folder, rng, made)
    finally:
        node.stdin.close()
        node.wait(timeout=30)
    assert node.returncode == 0
    assert seen["patched"] > 300 and seen["rebuilt"] > 40, seen
