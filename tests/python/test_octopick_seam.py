"""The seam to Octopick (`runtime-ts/src/octopick.ts`) answers alike on Node and here.

The Node half runs `runtime-ts/dist/octopick.js`; the Python half takes the same three names from
the adapter module, as the compiled modules do. A method an adapter row names and Octopick lacks is
not found by the compiler, so every one of them is called.
"""

from __future__ import annotations

import functools
import json
import random
import shutil
import subprocess
import tomllib
from pathlib import Path

import pytest

from bantamkit._generated._crabpot_adapters import PostingTable, RowTable, project_runs

ROOT = Path(__file__).resolve().parents[2]
SEAM = ROOT / "runtime-ts" / "dist" / "octopick.js"
METHODS = {
    "RowTable": ["row", "id", "add", "delete", "entries"],
    "PostingTable": ["runs", "df", "change", "entries"],
}
# Calls both runtimes refuse: `table`, method, arguments.
REFUSED = [
    ("rows", "add", [""]),
    ("rows", "add", [5]),
    ("rows", "row", [None]),
    ("rows", "delete", [["x"]]),
    ("rows", "id", [-1]),
    ("rows", "id", [1.5]),
    ("postings", "runs", [5]),
    ("postings", "df", [None]),
    ("postings", "change", [-1, [], []]),
    ("postings", "change", [0.5, [], []]),
    ("postings", "change", [0, "x", []]),
    ("postings", "change", [0, [], "x"]),
    ("postings", "change", [0, [], [["x"]]]),
    ("postings", "change", [0, [], [["", 1]]]),
    ("postings", "change", [0, [], [["x", 0]]]),
    ("postings", "change", [0, [], [["x", 1], ["x", 2]]]),
    ("postings", "change", [0, ["absent"], []]),
]

NODE = """
const { PostingTable, projectRuns, RowTable } = await import(process.argv[1]);
let text = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) text += chunk;
const attempt = (call) => {
  try {
    return call();
  } catch (error) {
    return ['raised', error.name, error.message];
  }
};
function probe(given) {
  const out = [];
  const { runs, rowCount, maxShare } = given;
  out.push(maxShare === null ? projectRuns(runs, rowCount) : projectRuns(runs, rowCount, maxShare));
  const table = RowTable.from(given.ids);
  if (table === null) out.push(null);
  else {
    for (const [op, id] of given.ops) out.push(attempt(() => table[op](id)));
    const ids = [table.id(0), table.id(3), table.id(1000)];
    out.push([table.size, table.rowCount, ...ids, table.entries()]);
  }
  const postings = PostingTable.from(given.entries);
  if (postings === null) out.push(null);
  else {
    for (const edit of given.edits) out.push(attempt(() => postings.change(...edit)));
    for (const [term] of given.entries) out.push([postings.df(term), postings.runs(term)]);
    out.push(postings.entries());
  }
  const fresh = { rows: new RowTable(), postings: new PostingTable() };
  const empty = fresh.postings;
  out.push([fresh.rows.add('x'), fresh.rows.size, empty.entries(), empty.df('x'), empty.runs('x')]);
  for (const [name, method, args] of given.refused) {
    out.push(attempt(() => fresh[name][method](...args)));
  }
  return out;
}
process.stdout.write(JSON.stringify(JSON.parse(text).map(probe)));
"""


def attempt(call):
    try:
        return call()
    except TypeError as error:
        name = getattr(error, "name", type(error).__name__)
        return ["raised", name, getattr(error, "message", str(error))]


def probe(given: dict) -> list:
    share = () if given["maxShare"] is None else (given["maxShare"],)
    out = [project_runs(given["runs"], given["rowCount"], *share)]
    table = getattr(RowTable, "from")(given["ids"])  # noqa: B009 - `from` is a keyword here
    if table is None:
        out.append(None)
    else:
        for op, word in given["ops"]:
            out.append(attempt(functools.partial(getattr(table, op), word)))
        ids = [table.id(0), table.id(3), table.id(1000)]
        out.append([table.size, table.rowCount, *ids, table.entries()])
    postings = getattr(PostingTable, "from")(given["entries"])  # noqa: B009
    if postings is None:
        out.append(None)
    else:
        for edit in given["edits"]:
            out.append(attempt(functools.partial(postings.change, *edit)))
        for term, _ in given["entries"]:
            out.append([postings.df(term), postings.runs(term)])
        out.append(postings.entries())
    fresh = {"rows": RowTable(), "postings": PostingTable()}
    rows, empty = fresh["rows"], fresh["postings"]
    out.append([rows.add("x"), rows.size, empty.entries(), empty.df("x"), empty.runs("x")])
    for name, method, args in given["refused"]:
        out.append(attempt(functools.partial(getattr(fresh[name], method), *args)))
    return out


# Astral characters and the top of the plane sort apart by code point and by UTF-16 unit.
WORDS = [
    *["a", "b", "aa", "é", "z", "Z", "10", "9", "x y", "\0", "ไทย", "__proto__", "constructor"],
    *["\U0001f600", "\ue000", "\ufffd", "\ud800"],
]


def cases(count: int) -> list[dict]:
    rng = random.Random(20261227)

    def word() -> str:
        return rng.choice(WORDS) if rng.random() < 0.7 else rng.choice(WORDS) + rng.choice(WORDS)

    def run(rows: int, whole: bool) -> list:
        out, at = [], 0
        while at < rows and rng.random() < 0.8:
            first, length = at + rng.randrange(4), 1 + rng.randrange(3)
            if first + length > rows:
                break
            weight = 1 + rng.randrange(4) if whole else rng.choice([0, 1, 2, 0.5, 1e-9, 3])
            out += [first, length, weight]
            at = first + length
        return out

    def damage(stored: list) -> list:
        out, kind = list(stored), rng.randrange(4)
        if kind == 0 or not out:
            out.append(1)
        else:
            out[rng.randrange(len(out))] = [-1, "x", 1.5][kind - 1]
        return out

    made = []
    for _ in range(count):
        row_count = 5 + rng.randrange(60)
        runs = [run(row_count, False) for _ in range(rng.randrange(5))]
        if runs and rng.random() < 0.15:
            runs[0] = damage(runs[0])
        ids: list = []
        for _ in range(rng.randrange(12)):
            name = None if rng.random() < 0.2 else word()
            if name is None or name not in ids or rng.random() >= 0.95:
                ids.append(name)
        ops = [[rng.choice(["add", "delete", "row"]), word()] for _ in range(rng.randrange(12))]
        entries: dict = {}
        for _ in range(rng.randrange(8)):
            stored = run(40, True) or [0, 1, 1]
            entries.setdefault(word(), damage(stored) if rng.random() < 0.03 else stored)
        held: dict = {}
        for term, stored in entries.items():
            for j in range(0, len(stored) - 2, 3):
                first, length = stored[j], stored[j + 1]
                if isinstance(first, int) and isinstance(length, int):
                    for row in range(first, min(first + length, 100)):
                        held.setdefault(row, []).append(term)
        edits = []
        for _ in range(1 + rng.randrange(6)):
            row, bad = rng.randrange(40), rng.random() < 0.1
            after = {}
            for _ in range(rng.randrange(5)):
                after[word()] = 0 if bad and rng.random() < 0.3 else 1 + rng.randrange(4)
            before = [word() for _ in range(rng.randrange(5))] if bad else list(held.get(row, []))
            if not bad:
                held[row] = list(after)
            edits.append([row, before, [list(pair) for pair in after.items()]])
        made.append(
            {
                "runs": runs,
                "rowCount": row_count,
                "maxShare": None if rng.random() < 0.4 else rng.choice([0, 0.3, 0.5, 1, 1, 1, 2]),
                "ids": ids,
                "ops": ops,
                "entries": [list(pair) for pair in entries.items()],
                "edits": edits,
                "refused": [],
            }
        )
    made[0]["refused"] = [list(call) for call in REFUSED]
    return made


def test_the_rows_of_the_seam_are_the_methods_called_here() -> None:
    path = ROOT / "tools" / "crabpot-bantamkit" / "crabpot.toml"
    declared = tomllib.loads(path.read_text(encoding="utf-8"))["adapter"]
    rows = {row["name"]: row.get("methods") for row in declared if row.get("module") == "octopick"}
    assert rows == {"projectRuns": None, **METHODS}


@pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")
@pytest.mark.skipif(not SEAM.is_file(), reason="runtime-ts is not built")
def test_the_same_calls_answer_alike_on_node_and_here() -> None:
    given = cases(1000)
    run = subprocess.run(
        ["node", "--input-type=module", "-e", NODE, SEAM.as_uri()],
        input=json.dumps(given),
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=False,
    )
    assert run.returncode == 0, run.stderr
    node = json.loads(run.stdout)
    # Through JSON, as the Node half goes: a tuple is a list there, and 1.0 is 1.
    here = [json.loads(json.dumps(probe(case))) for case in given]
    differ = [index for index, (a, b) in enumerate(zip(node, here, strict=True)) if a != b]
    assert differ == [], (len(differ), node[differ[0]], here[differ[0]], given[differ[0]])
    # The inputs still reach what they are made for.
    assert sum(answer[0] is None for answer in here) > 100
    assert sum(answer[0] is not None for answer in here) > 100
    assert sum(None in answer[1:] for answer in here) > 10
    refusal = '"raised", "TypeError", "invalid before"'
    assert sum(refusal in json.dumps(answer) for answer in here) > 30
    assert [a[:2] for a in here[0][-len(REFUSED) :]] == [["raised", "TypeError"]] * len(REFUSED)
