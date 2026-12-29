"""The text of a postings part of the index is the same on Node and here (`storage/rowparts.ts`).

What the right text is, `runtime-ts/test/storage-rowparts.test.mjs` says. Here both runtimes take
the same series of changes and the same damaged texts, and answer with the same bytes or the same
refusal.
"""

from __future__ import annotations

import functools
import json
import random
import shutil
import subprocess
import time
from pathlib import Path

import pytest
from crabpot_runtime import _JsMap

from bantamkit._generated import hotindex, indexdoc, rowparts

ROOT = Path(__file__).resolve().parents[2]
STORAGE = ROOT / "runtime-ts" / "dist" / "storage"
CODES = [1, 131072, 17179869184]
# Names columns: no row free, and rows 2 and 5 of seven free.
NAMES = ["x"] * 1000
FREE = ["a", "b", "", "d", "e", "", "g"]
FREE_ROWS = [2, 5]

NODE = """
const { pathToFileURL } = await import('node:url');
const load = (name) => import(pathToFileURL(`${process.argv[1]}/${name}.js`).href);
const { shardOf } = await load('indexdoc');
const { freeRows, parseRun, patchPart, printed, termRun, touchedParts } = await load('rowparts');
let input = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) input += chunk;
const given = JSON.parse(input);
const NAMES = Array(1000).fill('x');
const FREE = given.free;
const attempt = (call) => {
  try {
    return call();
  } catch (error) {
    return ['raised', error.constructor.name, error.message];
  }
};
const read = (changes) =>
  changes.map(([row, before, after]) => ({ row, before: new Map(before), after: new Map(after) }));
const series = given.series.map((steps) => {
  const texts = Array.from({ length: 16 }, () => printed(''));
  return steps.map((step) => {
    const changes = read(step);
    const parts = touchedParts(changes, shardOf);
    for (const i of parts) texts[i] = patchPart(texts[i], changes, shardOf, i, NAMES);
    return [parts, [...texts]];
  });
});
const patches = given.patches.map(([body, reprint, changes]) =>
  attempt(() => patchPart(reprint ? printed(body) : body, read(changes), () => 3, 3, NAMES)));
const runs = given.runs.map((run) => attempt(() => parseRun(run, FREE, freeRows(FREE))));
const found = given.found.map(([text, term]) => attempt(() => termRun(text, term)));
process.stdout.write(JSON.stringify({ series, patches, runs, found }));
"""

# Astral characters and the top of the plane sort apart by code point and by UTF-16 unit.
WORDS = [
    *[
        "__proto__",
        "constructor",
        "\0",
        "a\0b",
        "\r",
        "1,1,1",
        ",",
        " ",
        "\u2028",
        "é",
        "ไทย",
        "ไท",
    ],
    *["\U0001f600", "a\U0001f600", "\U00020000\U00020001", "\ue000", "\ufffd", "\ufeff"],
    *[f"w{i}" for i in range(50)],
]
NO_TERMS = ["", "\t", "a\tb", "\n", "a\nb", "\ud800", "a\udc00", "\udc00\ud800"]
GOOD = "a\t0,2,1\nb\t1,2,1,5,1,131073\nไทย\t2,1,3\nd\t4,1,1\n\U0001f600\t0,1,1,3,2,2\n"
CHANGE = [[2, [["b", 1], ["ไทย", 3]], [["b", 2], ["f", 1]]]]
RUNS = [
    *[
        "1,2,3",
        "1,2",
        "1,2,x",
        "",
        "5,1,1,1,2,1",
        "1,2,1,2,1,1",
        "1,0,1",
        "1,2,0",
        "1,2,9007199254740992",
    ],
    *[
        "1,2,17179869184",
        "0,1,1",
        "5,1,1",
        "1,2,1\r",
        "1,2,1,",
        "01,2,1",
        "1.5,2,1",
        "1e1,2,1",
        " 1,2,1",
    ],
    *["-1,1,1", "null,1,1", "1,,1", "٣,1,1", f"1,{'9' * 400},1", f"{'9' * 5000},1,1"],
]


def history(rng: random.Random) -> list:
    """Fifteen steps, each some changes `[row, before, after]` that fit the rows as they are."""
    rows: dict[int, dict[str, int]] = {}
    steps = []
    for _ in range(15):
        step = []
        for _ in range(1 if rng.random() < 0.7 else rng.randrange(2, 6)):
            row = rng.randrange(20)
            before = rows.get(row, {})
            after = {}
            if rng.random() < 0.7:
                for _ in range(rng.randrange(1, 12)):
                    two = rng.sample(CODES, 2)
                    after[rng.choice(WORDS)] = sum(code * rng.randrange(1, 3) for code in two)
            if rng.random() < 0.3:
                after = {**before, **dict(list(after.items())[:2])}
            rows[row] = after
            step.append([row, list(before.items()), list(after.items())])
        steps.append(step)
    return steps


def damaged() -> list:
    """`[text or body, whether a right print is put before it, changes]`."""
    good = rowparts.printed(GOOD)
    out = [[good, False, CHANGE], [GOOD, True, CHANGE], ["", False, CHANGE], ["", True, CHANGE]]
    for n in range(len(good)):
        texts = [good[:n], *(good[:n] + c + good[n + 1 :] for c in ["", *"0b\n\t,"])]
        out += [[text, False, CHANGE] for text in texts]
    for n in range(len(GOOD)):
        out += [[GOOD[:n], True, CHANGE], [GOOD[:n] + GOOD[n + 1 :], True, CHANGE]]
    lines = GOOD.splitlines(keepends=True)
    out += [["".join([*lines[:n], line, *lines[n:]]), True, CHANGE] for n, line in enumerate(lines)]
    out += [[GOOD.replace("\n", "\r\n"), reprint, CHANGE] for reprint in (False, True)]
    out += [[GOOD.replace("1,2,1,5,1,131073", run), True, CHANGE] for run in RUNS]
    out += [[GOOD, True, [[9, [], [["x", 1], [term, 1]]]]] for term in [*NO_TERMS, *WORDS]]
    out += [[GOOD, True, [[9, [[term, 1]], []]]] for term in [*NO_TERMS, "absent"]]
    most = 32768 * sum(CODES)
    out += [[GOOD, True, [[9, [], [["x", code]]]]] for code in [most, 0, -1, 1.5, 2**53]]
    return out


def attempt(call):
    try:
        return call()
    except Exception as error:  # noqa: BLE001 - whatever it is, Node has to say the same
        name = getattr(type(error), "_js_name", type(error).__name__)
        return ["raised", name, getattr(error, "message", str(error))]


def read(changes: list) -> list:
    return [
        {"row": row, "before": _JsMap(before), "after": _JsMap(after)}
        for row, before, after in changes
    ]


def play(steps: list) -> list:
    texts = [rowparts.printed("") for _ in range(16)]
    out = []
    for step in steps:
        changes = read(step)
        parts = rowparts.touched_parts(changes, indexdoc.shard_of)
        for i in parts:
            texts[i] = rowparts.patch_part(texts[i], changes, indexdoc.shard_of, i, NAMES)
        out.append([parts, list(texts)])
    return out


def patch(body: str, reprint: bool, changes: list):
    text = rowparts.printed(body) if reprint else body
    return rowparts.patch_part(text, read(changes), lambda *_: 3, 3, NAMES)


@pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")
def test_node_and_python_write_the_same_texts():
    assert (STORAGE / "rowparts.js").is_file(), "build runtime-ts first"
    rng = random.Random(20261228)
    text = rowparts.printed(GOOD)
    terms = ["a", "b", "ไทย", "\U0001f600", "x", "", *NO_TERMS]
    given = {
        "series": [history(rng) for _ in range(300)],
        "patches": damaged(),
        "runs": RUNS,
        "free": FREE,
        "found": [[t, w] for t in (text, text[:-1]) for w in terms],
    }
    sent = json.dumps(given)
    given = json.loads(sent)
    done = subprocess.run(
        ["node", "--input-type=module", "-e", NODE, str(STORAGE)],
        input=sent,
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=False,
    )
    assert done.returncode == 0, done.stderr
    node = json.loads(done.stdout)
    for n, steps in enumerate(given["series"]):
        assert play(steps) == node["series"][n], f"series {n}"
    here = [attempt(functools.partial(patch, *case)) for case in given["patches"]]
    for case, mine, other in zip(given["patches"], here, node["patches"], strict=True):
        assert mine == other, case
    read_here = json.dumps(
        [attempt(functools.partial(rowparts.parse_run, run, FREE, FREE_ROWS)) for run in RUNS]
    )
    # JSON writes the infinity 400 digits are as `null`.
    assert json.loads(read_here.replace("Infinity", "null")) == node["runs"]
    found = [attempt(functools.partial(rowparts.term_run, *case)) for case in given["found"]]
    assert found == node["found"]
    refusals = {tuple(answer) for answer in here if isinstance(answer, list)}
    assert refusals == {
        ("raised", "DamagedPart", "postings"),
        ("raised", "TypeError", "invalid term"),
    }


@pytest.mark.parametrize(
    "run",
    [
        *["7,1,1", "6,2,1", "0,8,1", "0,1,1,9,1,1", "9007199254740993,1,1"],  # past the last row
        *["0,9007199254740993,1", "0,1,9007199254740992", "0,0,1", "0,1,0"],  # no count, no code
        *["0,1,1,0,1,1", "3,2,1,0,1,1", "0,1,1,3,1"],  # not ascending, no triples
        *["2,1,1", "1,2,1", "4,3,1", "0,1,1,3,1,1,5,1,1"],  # a free row
    ],
)
def test_a_run_that_is_none_of_the_rows_there_are_is_refused(run):
    with pytest.raises(rowparts.DamagedPart):
        rowparts.parse_run(run, FREE, FREE_ROWS)
    text = rowparts.printed(f"a\t{run}\n")
    with pytest.raises(rowparts.DamagedPart):
        rowparts.patch_part(text, read([[3, [], [["a", 1]]]]), lambda *_: 3, 3, FREE)


def test_a_run_over_rows_that_are_there_is_read():
    for run in ["0,2,1,3,2,1,6,1,1", "6,1,1", "0,1,1,1,1,2"]:
        assert rowparts.parse_run(run, FREE, FREE_ROWS) == [int(x) for x in run.split(",")]


def test_a_free_row_is_found_in_a_run_of_any_length_wherever_it_is():
    """200 triples with rows between them; few of those free, or all."""
    run = [n for i in range(200) for n in (2 + 5 * i + (i % 3 == 1), 3 - i % 3, 1)]
    taken = {run[j] + k for j in range(0, len(run), 3) for k in range(run[j + 1])}
    text = ",".join(map(str, run))
    rows = range(1010)
    for spare in (set(), {0, 1, 7, 1009}, set(rows) - taken):
        for row in rows:
            names = ["" if i == row or i in spare else "n" for i in rows]
            free = rowparts.free_rows(names)
            assert free == sorted({row, *spare})
            if row in taken:
                with pytest.raises(rowparts.DamagedPart):
                    rowparts.parse_run(text, names, free)
            else:
                assert rowparts.parse_run(text, names, free) == run


def test_the_hot_index_module_hands_on_the_helpers():
    for name in ["DUPLICATE", "SHARDS", "dump_index", "sha16", "shard_of"]:
        assert getattr(hotindex, name) is getattr(indexdoc, name), name


def test_many_terms_are_found_and_patched_as_few_are():
    terms = [*WORDS, *[f"t{i}" for i in range(60_000)]]
    body = "".join(f"{term}\t0,1,1\n" for term in terms)
    text = rowparts.printed(body)
    start = time.monotonic()
    table = rowparts.table_of(text)
    for term in [*WORDS, "t0", "t59999", "absent"]:
        assert rowparts.run_in(table, term) == rowparts.term_run(text, term), repr(term)
    change = read([[0, [[term, 1] for term in terms], [[term, 2] for term in terms]]])
    got = rowparts.patch_part(text, change, lambda *_: 3, 3, NAMES)
    assert got == rowparts.printed(body.replace("\t0,1,1\n", "\t0,1,2\n"))
    assert time.monotonic() - start < 10
