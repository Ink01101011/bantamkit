"""#316 J105-PT66: `critictable` and `criticcommand`, compiled from TypeScript. The report and the
help are held to digests taken from `bantamkit.criticreplay` before it became their surface; the
report, the help and the refusals of a command line are the same bytes on Node."""

# ruff: noqa: E501

from __future__ import annotations

import contextlib
import hashlib
import io
import json
import random
import shutil
import subprocess

import pytest
import test_criticstats_port as runs

from bantamkit import criticreplay

DIST = runs.ROOT / "runtime-ts" / "dist"
#: sha256 of the reports of the three committed baseline runs, and of `--help` at 80 columns.
REPORTS = "a09344b95654cdc1dead16169f750999de1d0d6b5f81bd1dc7c49c4638e6ea3f"
HELP = "c0f3c7455035f3162ba205a6fa7fe253e14419aa0938f89b5983b56c208d8022"


def report(run: dict) -> str:
    result = criticreplay.RunResult(
        rows=[criticreplay.ReplayRow(*row) for row in run["rows"]],
        dropped=run["dropped"],
        selected=run["selected"],
        labels=run["labels"],
        threshold=run["threshold"],
        cells=[criticreplay.Case(task, repeat, seed, "", "") for task, repeat, seed in run["cells"]],
        guard={(task, repeat): hits for task, repeat, hits in run["guard"]},
        guard_readings={
            name: {(task, repeat): hits for task, repeat, hits in entries}
            for name, entries in run["readings"].items()
        },
        guard_mode=run["mode"],
    )
    return criticreplay.format_table(criticreplay.summarize(result, "sha0123456789abcdef"))


def said(argv: list[str]) -> list:
    """The status and the two streams of a command line that ends in the parser."""
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        with pytest.raises(SystemExit) as ended:
            criticreplay.main(argv)
    return [ended.value.code, out.getvalue(), err.getvalue()]


def test_the_reports_and_the_help_are_the_bytes_of_before(monkeypatch):
    text = "\n\n".join(report(run) for run in runs.committed_runs()[:3])
    assert hashlib.sha256(text.encode()).hexdigest() == REPORTS, text
    monkeypatch.setenv("COLUMNS", "80")
    status, out, err = said(["--help"])
    assert (status, err) == (0, "")
    assert hashlib.sha256(out.encode()).hexdigest() == HELP, out


NODE = """
import { readFileSync } from 'node:fs';
const load = (name) => import(new URL(name, process.argv[1]).href);
const s = await load('criticstats.js'), t = await load('critictable.js'), m = await load('criticcommandseams.js');
const given = JSON.parse(readFileSync(0, 'utf8'));
const table = (entries) => {
  const outer = new Map();
  for (const [task, repeat, hits] of entries) {
    if (!outer.has(task)) outer.set(task, new Map());
    outer.get(task).set(repeat, new Map(hits));
  }
  return outer;
};
const reports = given.runs.map((run) => {
  const readings = Object.fromEntries(Object.entries(run.readings).map(([k, v]) => [k, table(v)]));
  const result = new s.RunResult(run.rows.map((row) => new s.ReplayRow(...row)), run.dropped, run.selected,
    run.labels, run.threshold, run.cells.map(([task, repeat, seed]) => ({ task, repeat, seed })),
    table(run.guard), readings, run.mode);
  try {
    return t.formatTable(s.summarize(result, 'sha0123456789abcdef'));
  } catch (e) { return null; }
});
const lines = [];
for (const [columns, argv] of given.lines) {
  let out = '', err = '';
  const status = await m.criticMain(argv, {
    prog: 'python -m bantamkit.criticreplay', columns: () => columns,
    printHelp: (text) => (out += text), printUsage: (text) => (err += text), printError: (line) => (err += `${line}\n`),
  });
  lines.push([status, out, err]);
}
process.stdout.write(JSON.stringify({ reports, lines }));
"""

NEEDED = ["--transcripts", "t", "--base-url", "http://x", "--model", "m"]
WORDS = [
    ["--rubric", "a=x"], ["--rubric", "a="], ["--rubric", "b=git:HEAD"],
    ["--rubric", "a=derive:/m:r:git:a:b"], ["--rubric", "a=derive:x"], ["--replays", "0"],
    ["--replays", "1.5"], ["--identity-replays", "x"], ["--timeout", "soon"], ["--guard", "nope"],
    ["--identity-only=1"], ["--i", "1"], ["--nope"], ["extra"],
]  # fmt: skip


def command_lines() -> list:
    """Command lines that are wrong on their face, and the help, at several widths."""
    rng = random.Random(66)
    lines = [[width, ["-h"]] for width in (20, 40, 80, 100, 200)]
    lines += [[80, []], [80, ["--rubric", "a=x", "--rubric", "a=y", *NEEDED]]]
    for _ in range(200):
        argv = [word for pair in rng.sample(WORDS, rng.choice([1, 1, 2, 3])) for word in pair]
        if rng.random() < 0.8:
            argv += NEEDED + ["--rubric", "z=x"]
        lines.append([rng.choice([40, 80, 120]), argv])
    return lines


def test_node_writes_the_same_reports_help_and_refusals(monkeypatch):
    if shutil.which("node") is None or not (DIST / "criticcommandseams.js").is_file():
        pytest.skip("no node or no TypeScript build")
    # Scores are whole numbers in a run; a `true` or a `7.0` is one JavaScript prints its own way.
    held = []
    for run in runs.committed_runs() + [runs.seeded(seed) for seed in range(300)]:
        score = runs.FIELDS.index("score")
        run["rows"] = [[*row[:score], int(row[score]), *row[score + 1 :]] for row in run["rows"]]
        held.append(run)
    lines = command_lines()
    done = subprocess.run(
        ["node", "--input-type=module", "-e", NODE, f"{DIST.as_uri()}/"],
        input=json.dumps({"runs": [runs.sent(run) for run in held], "lines": lines}),
        capture_output=True, text=True, encoding="utf-8", check=False,
    )  # fmt: skip
    assert done.returncode == 0, done.stderr
    there = json.loads(done.stdout)
    for run, got in zip(held, there["reports"], strict=True):
        try:
            want = report(run)
        except Exception:  # noqa: BLE001 - a refused run has no report on either side
            want = None
        assert got == want, run
    assert sum(text is not None for text in there["reports"]) > 200
    for (columns, argv), got in zip(lines, there["lines"], strict=True):
        monkeypatch.setenv("COLUMNS", str(columns))
        assert got == said(argv), (columns, argv)
