"""#316 J105-PT65: the statistics of `criticstats`, compiled from TypeScript, against the present
`bantamkit.criticreplay`, and the Node build against Python."""

# ruff: noqa: E501
from __future__ import annotations

import json
import random
import shutil
import subprocess
from pathlib import Path

import pytest
from crabpot_runtime import _JsMap

from bantamkit import criticreplay as old
from bantamkit._generated import criticstats

ROOT = Path(__file__).resolve().parents[2]
DIST = ROOT / "runtime-ts" / "dist"
EVAL_DATA = ROOT / "docs" / "eval-data"
BASELINE = Path(__file__).resolve().parent / "data" / "f8404ab-perturbation-baseline.json"
FIELDS = tuple(old.ReplayRow.__dataclass_fields__)


def outcome(call):
    """The JSON text of a value, or the class name and sentence of what the call raises."""
    try:
        return ["value", json.dumps(call())]
    except Exception as error:  # noqa: BLE001
        error = getattr(error, "python_error", error)
        return [type(error).__name__, str(error)]


# A run is JSON: rows in the field order of `ReplayRow`, cells and guard tables as lists.


def old_result(run: dict) -> old.RunResult:
    def table(entries):
        return {(task, repeat): hits for task, repeat, hits in entries}

    return old.RunResult(
        rows=[old.ReplayRow(*row) for row in run["rows"]],
        dropped=run["dropped"],
        selected=run["selected"],
        labels=run["labels"],
        threshold=run["threshold"],
        cells=[old.Case(task, repeat, seed, "", "") for task, repeat, seed in run["cells"]],
        guard=table(run["guard"]),
        guard_readings={name: table(entries) for name, entries in run["readings"].items()},
        guard_mode=run["mode"],
    )


def new_result(run: dict) -> criticstats.RunResult:
    def table(entries):
        outer = _JsMap()
        for task, repeat, hits in entries:
            if not outer.has(task):
                outer.set(task, _JsMap())
            inner = _JsMap()
            for point, words in hits.items():
                inner.set(point, words)
            outer.get(task).set(repeat, inner)
        return outer

    return criticstats.RunResult(
        [criticstats.ReplayRow(*row) for row in run["rows"]],
        run["dropped"],
        run["selected"],
        run["labels"],
        run["threshold"],
        [{"task": task, "repeat": repeat, "seed": seed} for task, repeat, seed in run["cells"]],
        table(run["guard"]),
        {name: table(entries) for name, entries in run["readings"].items()},
        run["mode"],
    )


def both(run: dict, sha: str = "sha") -> list:
    """The outcome of `summarize`, after asserting that old and new agree on it."""
    theirs = outcome(lambda: old.summarize(old_result(run), sha))
    ours = outcome(lambda: criticstats.summarize(new_result(run), sha))
    assert ours == theirs, run
    return theirs


NODE_RUNS = """given.map((run) => {
  const table = (entries) => {
    const outer = new Map();
    for (const [task, repeat, hits] of entries) {
      if (!outer.has(task)) outer.set(task, new Map());
      outer.get(task).set(repeat, new Map(hits));
    }
    return outer;
  };
  const readings = Object.fromEntries(Object.entries(run.readings).map(([k, v]) => [k, table(v)]));
  const result = new s.RunResult(run.rows.map((row) => new s.ReplayRow(...row)), run.dropped, run.selected,
    run.labels, run.threshold, run.cells.map(([task, repeat, seed]) => ({ task, repeat, seed })),
    table(run.guard), readings, run.mode);
  try {
    return ['value', JSON.stringify(s.summarize(result, 'sha')), JSON.stringify(result.rows.map((r) => r.row()))];
  } catch (e) { return [e.name, e.message]; }
})"""


def node(script: str, payload: object) -> object:
    if shutil.which("node") is None or not (DIST / "criticstats.js").is_file():
        pytest.skip("no node or no TypeScript build")
    program = (
        f"const s = await import({json.dumps((DIST / 'criticstats.js').as_uri())});\n"
        "const given = JSON.parse((await import('node:fs')).readFileSync(0, 'utf8'));\n"
        f"process.stdout.write(JSON.stringify({script}));\n"
    )
    done = subprocess.run(
        ["node", "--input-type=module", "-e", program],
        input=json.dumps(payload),
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=True,
    )
    return json.loads(done.stdout)


def as_node_writes(value):
    """The two differences of Node, both JavaScript's own: it holds no `0.0` apart from `0`, and an
    object lists a key that is a whole number ("1", "10") first, in number order."""
    if isinstance(value, float) and value.is_integer():
        return int(value)
    if isinstance(value, dict):
        numbers = sorted(
            (key for key in value if key.isascii() and key.isdigit() and str(int(key)) == key),
            key=int,
        )
        return {
            key: as_node_writes(value[key])
            for key in numbers + [k for k in value if k not in numbers]
        }
    if isinstance(value, list):
        return [as_node_writes(item) for item in value]
    return value


def compact(value) -> str:
    return json.dumps(as_node_writes(value), separators=(",", ":"), ensure_ascii=False)


def sent(run: dict) -> dict:
    """The run as Node gets it: a table's points as pairs, so that the id 5 is not the text "5"."""

    def pairs(entries):
        return [[task, repeat, list(hits.items())] for task, repeat, hits in entries]

    readings = {name: pairs(entries) for name, entries in run["readings"].items()}
    return {**run, "guard": pairs(run["guard"]), "readings": readings}


def compare_all(runs: list[dict]) -> list:
    theirs = [both(run) for run in runs]
    for run, want, there in zip(runs, theirs, node(NODE_RUNS, [sent(run) for run in runs]), strict=True):
        if want[0] == "TypeError":  # CPython's words name the pair its sort met first
            assert there[0] == want[0], run
            continue
        if want[0] != "value":
            assert there == want, run
            continue
        assert there[1] == compact(json.loads(want[1])), run
        assert there[2] == compact([old.ReplayRow(*row).row() for row in run["rows"]]), run
        assert [json.dumps(criticstats.ReplayRow(*row).row()) for row in run["rows"]] == [
            json.dumps(old.ReplayRow(*row).row()) for row in run["rows"]
        ], run
    return theirs


def test_the_published_texts_are_the_same():
    for name in (
        "BAR",
        "READING_RULES",
        "GUARD_DECISION_RULE",
        "PAYLOAD_SHA_RECIPES",
        "PAYLOAD_SHA_NOTE",
    ):
        assert json.dumps(getattr(criticstats, name)) == json.dumps(getattr(old, name)), name


# ---- the committed runs ----


def run_of(data: list[dict]) -> dict:
    """The rows of a committed run, as the run that wrote them: the reader supplies what a row predates."""
    rows = []
    for row in data:
        row = dict(row)
        row["point_class"] = row.pop("class")
        row.setdefault("calls", 1)
        for name in (
            "rubric_template_sha256",
            "payload_canonical_sha256",
            "derive_manifest_sha256",
        ):
            row.setdefault(name, "")
        row.setdefault("guard_violations", [])
        row.setdefault("guard_readings", {})
        rows.append([row[name] for name in FIELDS])
    named = [dict(zip(FIELDS, row, strict=True)) for row in rows]
    labels = list(dict.fromkeys(row["variant"] for row in named))
    selected = list(dict.fromkeys(row["point"] for row in named))
    cells = list(
        {
            (row["task"], row["repeat"]): [row["task"], row["repeat"], row["seed"]] for row in named
        }.values()
    )
    present = {
        label: {row["point"] for row in named if row["variant"] == label} for label in labels
    }
    guard = {(r["task"], r["repeat"], r["point"]): r for r in named if r["guard_violations"]}
    table: dict = {}
    for (task, repeat, point), row in guard.items():
        table.setdefault((task, repeat), {})[point] = row["guard_violations"]
    readings = {
        name: [
            [
                task,
                repeat,
                {p: guard[task, repeat, p]["guard_readings"].get(name, []) for p in hits},
            ]
            for (task, repeat), hits in table.items()
        ]
        for name in old.READINGS
    }
    return {
        "rows": rows,
        "dropped": {label: [p for p in selected if p not in present[label]] for label in labels},
        "selected": selected,
        "labels": labels,
        "threshold": named[0]["threshold"],
        "cells": cells,
        "guard": [[task, repeat, hits] for (task, repeat), hits in table.items()],
        "readings": readings,
        "mode": "warn",
    }


def committed_runs() -> list[dict]:
    baseline = json.loads(BASELINE.read_text(encoding="utf-8"))
    sets = [baseline["rows"], baseline["identity_only"]["rows"], baseline["synthetic"]["rows"]]
    for path in sorted(EVAL_DATA.glob("*.jsonl")):
        lines = [
            json.loads(line)
            for line in path.read_text(encoding="utf-8").splitlines()
            if line.strip()
        ]
        if lines and lines[0].get("bar") == "perturbation":
            sets.append(lines)
    return [run_of(data) for data in sets]


def test_the_committed_runs():
    runs = committed_runs()
    assert len(runs) > 10
    said = compare_all(runs)
    assert sum(one[0] == "value" for one in said) > 10


# ---- seeded results ----

POINTS = ["identity", "W1", "W2", "O1", "P1", "Ｐ-wide", "\U0001d538", "1", "10", "2"]
TASKS = ["nav", "recall", "a'b\"c", "￿", "\U0001d538", "na"]
LABELS = ["after", "before", "B", "constructor", "Ｌ", "\U0001d538-v"]
SCORES = [0, 1, 4, 5, 6, 7, 8, 9, 10, True, 1.0, 7.0, 6.5]


def seeded(seed: int) -> dict:
    rng = random.Random(seed)
    labels = rng.sample(LABELS, rng.choice([1, 2, 2, 3, 4]))
    selected = rng.sample(POINTS, rng.choice([0, 1, 1, 2, 4, 7]))
    threshold = rng.choice([1, 5, 7])
    cells = [
        [rng.choice(TASKS), rng.choice([0, 1, 2, 10]), rng.randrange(99)]
        for _ in range(rng.choice([0, 1, 2, 3, 4]))
    ]
    dropped = {
        label: rng.sample(selected, rng.choice([0, 0, 1, 2]) % (len(selected) + 1))
        for label in labels
    }
    flat = rng.random() < 0.2  # one score and one verdict: ties
    holes = rng.random() < 0.15  # rows missing on one side: mismatched families
    rows = []
    for task, repeat, seed_ in cells:
        if rng.random() < 0.1:
            continue  # a cell without rows
        for label in labels:
            for point in selected + rng.sample(["identity", "stray"], 1):
                if point in dropped[label] or (holes and rng.random() < 0.3):
                    continue
                verdict = rng.random() < 0.5
                for replay in range(rng.choice([1, 1, 2, 3])):
                    score = 7 if flat else rng.choice(SCORES)
                    row = {name: f"{name}-{label}" for name in FIELDS}
                    row.update(
                        bar="perturbation", variant=label, task=task, seed=seed_, repeat=repeat, point=point,
                        replay=replay, score=score, threshold=threshold, passed=True if flat else verdict,
                        tokens_in=rng.randrange(100), tokens_out=rng.randrange(100), calls=rng.choice([1, 1, 2]),
                        guard_violations=[], guard_readings={},
                    )  # fmt: skip
                    rows.append([row[name] for name in FIELDS])
    rng.shuffle(rows)

    def table():
        out = {}
        for task, repeat, _ in cells + [["absent", 3, 0], ["absent", 1, 0]]:
            hits = rng.sample(selected, rng.choice([0, 0, 1, 2, 4]) % (len(selected) + 1))
            if hits or rng.random() < 0.1:
                out[task, repeat] = {
                    point: rng.sample(["two", "right", "é"], rng.choice([0, 1, 2]))
                    for point in hits
                }
        return [[task, repeat, hits] for (task, repeat), hits in out.items()]

    return {
        "rows": rows,
        "dropped": dropped,
        "selected": selected,
        "labels": labels,
        "threshold": threshold,
        "cells": cells,
        "guard": table(),
        "readings": {name: table() for name in old.READINGS if rng.random() < 0.9},
        "mode": rng.choice(["warn", "error", "off"]),
    }


def test_2000_seeded_results():
    runs = [seeded(n) for n in range(2000)]
    said = compare_all(runs)
    texts = [one[1] for one in said if one[0] == "value"]
    # The sets the brief names are all reached.
    assert sum(one[0] == "PerturbationError" for one in said) > 50
    for needle in (
        '"verdict": "distinguishable"', '"verdict": "indistinguishable"', '"verdict": "inconclusive"',
        '"verdict": "undefined"', '"conflicting": true', '"directional": true', '"attributable": true',
        '"delta_rate": 0.0,', '"delta_rate": -1.0,', '"delta_rate": 0.3333', '"score_max": true',
    ):  # fmt: skip
        assert any(needle in text for text in texts), needle


def with_numbers(run: dict, names: dict) -> dict:
    """The run with its points named by numbers, as `id: 5` of a manifest names one."""
    at = FIELDS.index("point")

    def table(entries):
        return [[t, r, {names.get(p, p): words for p, words in hits.items()}] for t, r, hits in entries]

    return {
        **run,
        "rows": [[names.get(v, v) if n == at else v for n, v in enumerate(row)] for row in run["rows"]],
        "dropped": {label: [names.get(p, p) for p in gone] for label, gone in run["dropped"].items()},
        "selected": [names.get(p, p) for p in run["selected"]],
        "guard": table(run["guard"]),
        "readings": {name: table(entries) for name, entries in run["readings"].items()},
    }  # fmt: skip


def test_600_seeded_results_whose_point_ids_are_numbers():
    numbers = dict(zip(POINTS, (0, 5, 10, 1, 3, 100, 20, 7, 2.5, -4), strict=True))
    texts = {point: number for point, number in numbers.items() if point != "identity"}
    runs = [with_numbers(seeded(n), texts if n % 3 == 0 else numbers) for n in range(600)]
    said = compare_all(runs)
    kinds = [one[0] for one in said]
    assert kinds.count("value") > 300
    assert min(kinds.count("PerturbationError"), kinds.count("TypeError")) >= 5
    assert any('"point": 10,' in one[1] and '"guard_dropped": {' in one[1] for one in said)
