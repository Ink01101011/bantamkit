"""#316 J105-PT62: the report and the command line of `bantamkit.evalrun`, compiled from
TypeScript (`evalreport.ts`, `evalcommand.ts`): against `argparse` itself, against pinned text, and
against the Node build. `runtime-ts/test/evalcommand.test.mjs` runs the command on Node."""

from __future__ import annotations

import argparse
import dataclasses
import json
import random
import shutil
import subprocess
import sys
import tempfile
import types
from pathlib import Path

import pytest

from bantamkit import evalrun
from bantamkit._generated import evalanswers, evaldocs, evaltasks
from bantamkit.client import Message, Response, Usage

ROOT = Path(__file__).resolve().parents[2]
DIST = ROOT / "runtime-ts" / "dist"
NEEDED = ["--base-url", "http://x", "--model", "m"]


def row(task, config, passed, tokens=0, family="f", outcome="wrong-answer", error=None):
    outcome = "pass" if passed else outcome
    return evalrun.TaskResult(task, config, family, passed, tokens, outcome, 1, 0, 0, 0, error)


def test_a_whole_report():
    results = [
        row("t1", "zeta", True, 3),
        row("t1", "full", True, 1500, "g"),
        row("t2", "full", False, 500, "f", "turns-exhausted", "gave up"),
        row("t1", "bare", False, 1000, "g"),
        row("t2", "bare", False, 0),
        row("t3", "bare", True, 8),
    ]
    assert evalrun.format_report(results) == "\n".join(
        [
            "| config | score | tokens | score/1k tok |",
            "|---|---|---|---|",
            "| bare | 1/3 | 1008 | 0.99 |",
            "| full | 1/2 | 2000 | 0.50 |",
            "| zeta | 1/1 | 3 | 333.33 |",
            "",
            "Per family (score · tokens):",
            "| config | f | g |",
            "|---|---|---|",
            "| bare | 1/2 · 8 tok | 0/1 · 1000 tok |",
            "| full | 0/1 · 500 tok | 1/1 · 1500 tok |",
            "| zeta | 1/1 · 3 tok | 0/0 · 0 tok |",
            "",
            "Failure outcomes:",
            "- bare: wrong-answer ×2",
            "- full: turns-exhausted ×1",
            "",
            "Discriminating tasks: 1/3",
            "| task | bare | full | zeta |",
            "|---|---|---|---|",
            "| t1 | 0/1 | 1/1 | 1/1 |",
            "| t2 | 0/1 | 0/1 | 0/0 |",
            "",
            "Explicit failures:",
            "- full/t2: gave up",
        ]
    )
    assert evalrun.format_report([]).count("\n") == 1
    own = [types.SimpleNamespace(**dataclasses.asdict(result)) for result in results]
    assert evalrun.format_report(own) == evalrun.format_report(results)
    with pytest.raises(TypeError, match="'int' and 'NoneType'"):
        evalrun.format_report([row("t", "bare", True, None)])
    for made in (tuple, iter):
        assert evalrun.format_report(made(results)) == evalrun.format_report(results)


def seeded_lists(count: int) -> list[list]:
    rng = random.Random(62)
    lists = []
    for _ in range(count):
        configs = rng.sample([*evalrun.CONFIG_CHOICES, "zeta", "Alpha", "ก"], rng.choice([1, 2, 5]))
        made = []
        for _ in range(rng.choice([0, 1, 5, 30])):
            tokens = rng.choice([0, 1, 125, 1000, rng.randrange(10**6)])
            error = rng.choice([None, None, "", "ผิด\n2"])
            task, family = rng.choice(["a", "b", "งาน"]), rng.choice(["f", "", "Z"])
            outcome = rng.choice(evalrun.OUTCOMES)
            passed = rng.random() < 0.6
            made.append(row(task, rng.choice(configs), passed, tokens, family, outcome, error))
        lists.append(made)
    return lists


def test_seeded_reports_are_the_same_on_node():
    if shutil.which("node") is None or not (DIST / "evalreport.js").is_file():
        pytest.skip("no node or no TypeScript build")
    lists = seeded_lists(300)
    program = (
        f"const m = await import({json.dumps((DIST / 'evalreport.js').as_uri())});\n"
        "const given = JSON.parse((await import('node:fs')).readFileSync(0, 'utf8'));\n"
        "process.stdout.write(JSON.stringify(given.map((rows) => m.formatReport(rows))));\n"
    )
    done = subprocess.run(
        ["node", "--input-type=module", "-e", program],
        input=json.dumps([[dataclasses.asdict(r) for r in rows] for rows in lists]),
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=True,
    )
    assert json.loads(done.stdout) == [evalrun.format_report(rows) for rows in lists]


# ---- the command line ----


def reference() -> argparse.ArgumentParser:
    """The parser `main` built before it was compiled."""
    parser = argparse.ArgumentParser(prog="evalrun", description="Run the bantamkit eval suite.")
    add = parser.add_argument
    add("--base-url", required=True)
    add("--model", required=True)
    said = "repeatable; default: all configs"
    add("--config", action="append", choices=evalrun.CONFIG_CHOICES, help=said)
    add("--timeout", type=float, default=60.0, help="per-request timeout in seconds (default 60)")
    add("--repeats", type=int, default=1, help="runs per (config, task); default 1")
    said = "load tasks from this directory instead of the builtin suite"
    add("--tasks", type=Path, default=None, help=said)
    said = "append one JSON line per finished run to this file"
    add("--json", type=Path, default=None, help=said)
    said = "dump one JSON transcript per finished run into this directory"
    add("--transcripts", type=Path, default=None, help=said)
    said = "run under this named profile asset instead of `default` (e.g. `patient`)"
    add("--eval-profile", default=None, help=said)
    return parser


@pytest.fixture
def seen(monkeypatch, tmp_path):
    """What `main` makes its client with and asks `run_suite` for."""
    calls: list = []
    monkeypatch.setattr(evalrun, "OpenAICompatible", lambda **given: calls.append(given))
    monkeypatch.setattr(evalrun, "run_suite", lambda client, **given: calls.append(given) or [])
    monkeypatch.setattr(sys, "argv", ["/usr/bin/evalrun"])
    monkeypatch.chdir(tmp_path)
    return calls


LINES = [
    ["--help"], ["-h", "--zz"], [], ["--model", "m"], [*NEEDED, "extra"], [*NEEDED, "--zz"],
    [*NEEDED, "--config", "nope"], [*NEEDED, "--config", "it's"], [*NEEDED, "--config"],
    [*NEEDED, "--timeout", "abc"], [*NEEDED, "--timeout", ""], [*NEEDED, "--repeats", "1.0"],
    [*NEEDED, "--t", "1"], [*NEEDED, "--repeats", "0"], [*NEEDED, "--repeats=-1"],
]  # fmt: skip


@pytest.mark.skipif(sys.version_info[:2] != (3, 12), reason="the compiled text is Python 3.12's")
@pytest.mark.parametrize("columns", ["40", "80", "200"])
def test_the_help_and_the_refusals_are_argparses(seen, capsys, monkeypatch, columns):
    monkeypatch.setenv("COLUMNS", columns)
    for line in LINES:
        ends = []
        for call in (evalrun.main, reference().parse_args):
            with pytest.raises(SystemExit) as end:
                args = call(line)
                reference().error(f"--repeats must be >= 1{'' if args.repeats < 1 else '?'}")
            ends.append((end.value.code, *capsys.readouterr()))
        assert ends[0] == ends[1], line
    assert seen == []


def test_what_a_line_asks_of_the_client_and_the_suite(seen, capsys):
    evalrun.main(NEEDED)
    evalrun.main(
        [*NEEDED, "--conf", "full", "--config=bare", "--timeout", "1e2", "--repeats", " 2 ",
         "--tasks", "a//b/", "--transcripts", "out/deep", "--eval-profile", "patient"]
    )  # fmt: skip
    client = {"base_url": "http://x", "model": "m", "timeout": 60.0}
    plain = {"configs": None, "tasks_dir": None, "repeats": 1, "on_result": None}
    assert seen[:3] == [client, plain, {**client, "timeout": 100.0}]
    assert all(isinstance(made["timeout"], float) for made in seen[::2])
    profile = seen[3].pop("profile")
    assert profile == evalrun.load_profile("patient")
    assert seen[3] == {
        "configs": ["full", "bare"],
        "tasks_dir": Path("a/b"),
        "repeats": 2,
        "on_result": None,
        "transcripts_dir": Path("out/deep"),
    }
    assert Path("out/deep").is_dir()
    assert capsys.readouterr().out == (evalrun.format_report([]) + "\n") * 2


def test_the_rows_file_is_appended_to_flushed_and_closed(seen, monkeypatch):
    held = []

    def suite(client, *, on_result, **_):
        on_result(row("งาน", "bare", True, 5))
        # On disk before the next run starts, so a stopped run keeps its rows.
        held.append(Path("rows.jsonl").read_bytes())
        raise RuntimeError("stopped")

    Path("rows.jsonl").write_bytes(b"first\n")
    monkeypatch.setattr(evalrun, "run_suite", suite)
    with pytest.raises(RuntimeError, match="stopped"):
        evalrun.main([*NEEDED, "--json", "rows.jsonl"])
    line = json.dumps(dataclasses.asdict(row("งาน", "bare", True, 5)))
    assert held == [f"first\n{line}\n".encode()]


def test_a_file_that_cannot_be_opened_is_the_error_python_raises(seen):
    Path("taken").write_text("x", encoding="utf-8", newline="\n")
    with pytest.raises(FileNotFoundError):
        evalrun.main([*NEEDED, "--json", "no/rows.jsonl"])
    with pytest.raises(FileExistsError):
        evalrun.main([*NEEDED, "--transcripts", "taken"])
    assert len(seen) == 2  # the client is made first, the suite never starts


# ---- the shim ----


class Says:
    def chat(self, messages, tools=None, **_):
        return Response(Message("assistant", "x"), Usage(1, 1))


def test_the_suites_own_folder_stays(monkeypatch, tmp_path):
    """A failed run is diagnosed from it."""
    monkeypatch.setattr(tempfile, "tempdir", str(tmp_path))
    evalrun.run_suite(Says(), ["memory"], repeats=2)
    (made,) = tmp_path.glob("bantamkit-eval-*")
    assert sorted(p.name for p in made.iterdir()) == ["repeat-0", "repeat-1"]


def test_a_suite_runs_this_modules_run_task(monkeypatch, tmp_path):
    asked = []
    monkeypatch.setattr(
        evalrun, "run_task", lambda *a, **k: asked.append((a, k)) or row("t", "bare", True)
    )
    out = evalrun.run_suite(Says(), ["bare"], tmp_path / "w", transcripts_dir=tmp_path)
    assert len(out) == len(asked) == len(evalrun.load_tasks())
    assert asked[0][0][3] == tmp_path / "w" / "repeat-0"
    assert asked[0][1] == {"transcripts_dir": tmp_path, "repeat": 0, "profile": None}


def test_the_error_classes_are_the_ones_compiled_code_raises():
    for module, name in (
        (evaltasks, "EvalConfigError"),
        (evaldocs, "DocumentSetupError"),
        (evalanswers, "UncheckedAnswerError"),
        (evalanswers, "UnaskedAnswerError"),
    ):
        kind = getattr(evalrun, name)
        assert kind is getattr(module, name)
        assert kind.__module__ == evalrun.__name__
        assert issubclass(kind, evalrun.EvalConfigError)


def test_a_task_file_that_is_not_utf8_raises_as_reading_it_does(tmp_path):
    (tmp_path / "a.yaml").write_bytes(b"name: \xff\n")
    with pytest.raises(UnicodeDecodeError):
        evalrun.load_tasks(tmp_path)
