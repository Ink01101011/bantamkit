"""Eval harness: bare vs +toolkit on the same suite, with token accounting (spec §4.6).

#316 J105-PT62: compiled from TypeScript by crabpot; each part is documented in its source under
`runtime-ts/src`: `evalconfigs.ts` (the arms), `evaltasks.ts` (task files and scoring),
`evaldocs.ts` (generated documents), `evalanswers.ts` (the checks of a task's answer and question),
`evaltools.ts` (what an agent is given), `evalloop.ts` (a run and a suite), `evalreport.ts` and
`evalcommand.ts`. This module is their Python surface, and the host of the command line.

A task file is read by the pack's YAML reader (`contractdoc.ts`), not by PyYAML: YAML outside its
subset raises `ContractParseError`, a `BantamError` naming the line.

A run is built from this module's `Agent`, `TokenBudget`, `JsonAnswerGate`, `CritiqueGate`,
`GroundedCritiqueGate`, `FileAccessGraph`, `LoopGuard`, `Memory` and `MemoryStore`, looked up here
at each run: one put in its place is the one that is used.
"""

from __future__ import annotations

import json
import os
import shutil
import sys
from collections.abc import Callable
from contextlib import contextmanager
from dataclasses import asdict, dataclass
from pathlib import Path

from bantamkit.agent import Agent, ToolDef
from bantamkit.budget import TokenBudget
from bantamkit.client import ModelClient, OpenAICompatible, _wire_type
from bantamkit.critique import CritiqueGate, GroundedCritiqueGate
from bantamkit.filegraph import FileAccessGraph
from bantamkit.loopguard import LoopGuard
from bantamkit.memory import Memory, MemoryStore
from bantamkit.profile import load_profile
from bantamkit.structured import JsonAnswerGate

from ._generated import (
    evalanswers,
    evalcommand,
    evalconfigs,
    evaldocs,
    evalloop,
    evalreport,
    evaltasks,
    evaltools,
)
from ._generated._crabpot_adapters import PyUnicodeDecodeError

__all__ = [
    "ANSWER_CLAIM_PREFIX",
    "BUDGET_CONFIGS",
    "BUILTIN_TOOLS",
    "CONFIGS",
    "CONFIG_CHOICES",
    "DOCUMENT_COLUMN_KINDS",
    "DOCUMENT_PAGE_MAX_BYTES",
    "DOCUMENT_PAGE_MAX_ROWS",
    "DOCUMENT_PAGE_ROW_LIMIT",
    "DOCUMENT_SUFFIXES",
    "GRAPH_CONFIGS",
    "GUARD_CONFIGS",
    "KEYED_SCORING_KINDS",
    "MIRROR_CONFIGS",
    "OUTCOMES",
    "PASTE_CONFIGS",
    "PASTE_MAX_BYTES",
    "QUESTION_EXEMPT_PREFIX",
    "READER_CONFIGS",
    "TRACE_SCORING_KINDS",
    "UNKEYED_SCORING_KINDS",
    "WORKSPACE_TOOLS",
    "Agent",
    "CritiqueGate",
    "DocumentFixture",
    "DocumentSetupError",
    "EvalConfigError",
    "FileAccessGraph",
    "GroundedCritiqueGate",
    "JsonAnswerGate",
    "LoopGuard",
    "Memory",
    "MemoryStore",
    "OpenAICompatible",
    "SchemaGate",
    "TaskResult",
    "TokenBudget",
    "TrackingClient",
    "UnaskedAnswerError",
    "UncheckedAnswerError",
    "build_document",
    "check_expected_against_corpus",
    "check_question_against_prompt",
    "classify_outcome",
    "contains_term",
    "document_dir",
    "effective_config",
    "format_report",
    "lf_stdio",
    "load_tasks",
    "main",
    "materialise_documents",
    "request_wire_bytes",
    "run_seed",
    "run_suite",
    "run_task",
    "score_output",
    "validate_document_entry",
]


@contextmanager
def _python_errors():
    """What compiled code raises, as the class Python raises."""
    try:
        yield
    except PyUnicodeDecodeError as error:
        raise error.python_error from None


# ---- the arms ----

CONFIGS = evalconfigs.CONFIGS
GRAPH_CONFIGS = evalconfigs.GRAPH_CONFIGS
BUDGET_CONFIGS = evalconfigs.BUDGET_CONFIGS
GUARD_CONFIGS = evalconfigs.GUARD_CONFIGS
READER_CONFIGS = evalconfigs.READER_CONFIGS
PASTE_CONFIGS = evalconfigs.PASTE_CONFIGS
MIRROR_CONFIGS = tuple(evalconfigs.MIRROR_CONFIGS)
#: Every config name `run_task` accepts: the permanent matrix plus the calibration-only ones.
CONFIG_CHOICES = evalconfigs.CONFIG_CHOICES
effective_config = evalconfigs.effective_config

# ---- tasks and scoring ----

EvalConfigError = evaltasks.EvalConfigError
EvalConfigError.__module__ = __name__
EvalConfigError.__doc__ = "A task and a config combine into something the harness cannot score."

contains_term = evaltasks.contains_term
score_output = evaltasks.score_output


def load_tasks(tasks_dir: Path | None = None) -> list[dict]:
    """Every `*.yaml` task of `tasks_dir` (the shipped ones by default), in file-name order."""
    with _python_errors():
        return evaltasks.load_tasks(str(tasks_dir) if tasks_dir else None)


# ---- generated document fixtures (`document_setup:`) ----

DocumentSetupError = evaldocs.DocumentSetupError
DocumentSetupError.__module__ = __name__
DocumentSetupError.__doc__ = """A `document_setup:` declaration the harness cannot build.

Raised at setup, before the agent runs, and out of `run_task`: never a row in a report."""

DOCUMENT_SUFFIXES = tuple(evaldocs.DOCUMENT_SUFFIXES)
DOCUMENT_COLUMN_KINDS = tuple(evaldocs.DOCUMENT_COLUMN_KINDS)


@dataclass(frozen=True)
class DocumentFixture:
    """One materialised document. Sizes are MEASURED off the file that was just written."""

    name: str
    path: Path
    file_bytes: int
    sha256: str
    text_bytes: int
    row_counts: tuple[int, ...]
    answers: dict[str, str]

    @property
    def est_tokens(self) -> int:
        """Extracted bytes / 4, off the EXTRACTED text, never `file_bytes`."""
        return self.text_bytes // 4


def _compiled(fixtures: list[DocumentFixture]) -> list:
    """The fixtures as the class compiled code reads; each keeps its `answers` dict."""
    return [
        evaldocs.DocumentFixture(
            f.name, str(f.path), f.file_bytes, f.sha256, f.text_bytes, list(f.row_counts), f.answers
        )
        for f in fixtures
    ]


def build_document(entry: dict) -> bytes:
    """The file's bytes, as a pure function of the (already validated) declaration."""
    return bytes(evaldocs.build_document(entry))


def validate_document_entry(entry: object) -> None:
    """Refuse a declaration the generator cannot build, naming the key that is wrong."""
    evaldocs.validate_document_entry(entry)


def document_dir(workdir: Path, task: dict, config: str) -> Path:
    """Per task and per config under the run's `workdir`; nothing is deleted afterwards."""
    return Path(evaldocs.document_dir(str(workdir), task, config))


def materialise_documents(task: dict, workdir: Path, config: str) -> list[DocumentFixture]:
    """Validate, build and write every `document_setup:` entry. Raises before the agent runs."""
    return [
        DocumentFixture(
            name=f.name,
            path=Path(f.path),
            file_bytes=f.fileBytes,
            sha256=f.sha256,
            text_bytes=f.textBytes,
            row_counts=tuple(f.rowCounts),
            answers=f.answers,
        )
        for f in evaldocs.materialise_documents(task, str(workdir), config)
    ]


# ---- a task's answer and its question, against its corpus ----

ANSWER_CLAIM_PREFIX = evalanswers.ANSWER_CLAIM_PREFIX
QUESTION_EXEMPT_PREFIX = evalanswers.QUESTION_EXEMPT_PREFIX
KEYED_SCORING_KINDS = tuple(evalanswers.KEYED_SCORING_KINDS)
UNKEYED_SCORING_KINDS = tuple(evalanswers.UNKEYED_SCORING_KINDS)
TRACE_SCORING_KINDS = tuple(evalanswers.TRACE_SCORING_KINDS)

UncheckedAnswerError = evalanswers.UncheckedAnswerError
UncheckedAnswerError.__module__ = __name__
UncheckedAnswerError.__doc__ = "A document task's scored answer its own corpus does not bear out."

UnaskedAnswerError = evalanswers.UnaskedAnswerError
UnaskedAnswerError.__module__ = __name__
UnaskedAnswerError.__doc__ = "A document task whose prompt does not name the row it is scored on."


def check_expected_against_corpus(task: dict, fixtures: list[DocumentFixture]) -> None:
    """Refuse a task whose scored answer is not the one its corpus holds."""
    evalanswers.check_expected_against_corpus(task, _compiled(fixtures))


def check_question_against_prompt(task: dict, fixtures: list[DocumentFixture]) -> None:
    """Refuse a task whose prompt does not ask about the row its answer comes from."""
    evalanswers.check_question_against_prompt(task, _compiled(fixtures))


# ---- what an agent is given ----

BUILTIN_TOOLS = evaltools.BUILTIN_TOOLS
WORKSPACE_TOOLS = tuple(evaltools.WORKSPACE_TOOLS)
DOCUMENT_PAGE_ROW_LIMIT = evaltools.DOCUMENT_PAGE_ROW_LIMIT
DOCUMENT_PAGE_MAX_ROWS = evaltools.DOCUMENT_PAGE_MAX_ROWS
DOCUMENT_PAGE_MAX_BYTES = evaltools.DOCUMENT_PAGE_MAX_BYTES
PASTE_MAX_BYTES = evaltools.PASTE_MAX_BYTES


def _document_tools(fixtures: list[DocumentFixture]) -> list[ToolDef]:
    return evaltools.document_tools(_compiled(fixtures))


def _paste_head(fixtures: list[DocumentFixture]) -> str:
    return evaltools.paste_head(_compiled(fixtures))


# ---- one run and one suite ----


class _TaskResult:
    """One finished run: a row of `--json`. evalloop.ts says what the columns count."""

    task: str
    config: str
    family: str
    passed: bool
    tokens: int
    outcome: str
    model_calls: int
    tool_calls: int
    schema_retries: int
    critique_rounds: int
    error: str | None
    seed: int | None = None
    reader_calls: int = 0
    unrecorded_reader_calls: int = 0
    repeat_reader_calls: int = 0
    collapsed_calls: int = 0
    collapsed_bytes: int = 0
    annotate_marker_bytes: int = 0
    query_bytes: int = 0
    context_bytes_sent: int = 0
    model: str | None = None
    repeat: int = 0


TaskResult = _wire_type(evalloop.TaskResult, _TaskResult)
TaskResult.__module__ = __name__

TrackingClient = evalloop.TrackingClient
TrackingClient.__module__ = __name__
TrackingClient.__doc__ = "Wraps any ModelClient; adds up usage, calls and bytes sent."

SchemaGate = evalloop.SchemaGate
SchemaGate.__module__ = __name__
SchemaGate.__doc__ = """Enforces a task schema on the final answer, on `structured`'s budget.

`max_attempts` left out is the profile's `schema_gate.max_attempts`."""


def _schema_gate_call(self, task: str, output: str) -> str | None:
    return self.judge(task, output)


_schema_gate_call.__name__ = "__call__"
_schema_gate_call.__qualname__ = "SchemaGate.__call__"
SchemaGate.__call__ = _schema_gate_call

OUTCOMES = evalloop.OUTCOMES
classify_outcome = evalloop.classify_outcome
request_wire_bytes = evalloop.request_wire_bytes
run_seed = evalloop.run_seed


def _text(path: Path | None) -> str | None:
    return None if path is None else str(path)


def run_task(
    client: ModelClient,
    task: dict,
    config: str,
    workdir: Path,
    transcripts_dir: Path | None = None,
    repeat: int = 0,
    profile: dict | None = None,
) -> TaskResult:
    """One task under one config, in `workdir`. A malformed task file raises, before the model is
    asked; what the run itself gives up with is in the row."""
    options = {"transcriptsDir": _text(transcripts_dir), "repeat": repeat, "profile": profile}
    with _python_errors():
        return evalloop.run_task(client, task, config, str(workdir), options)


def run_suite(
    client: ModelClient,
    configs: list[str] | None = None,
    workdir: Path | None = None,
    tasks_dir: Path | None = None,
    repeats: int = 1,
    on_result: Callable[[TaskResult], None] | None = None,
    transcripts_dir: Path | None = None,
    profile: dict | None = None,
) -> list[TaskResult]:
    """Every task under every config, `repeats` times. Without a `workdir` the runs' stores and
    documents go into a temporary folder that stays, to diagnose a failed run from."""

    def run_one(*args, **given):  # this module's `run_task`, as it is at each call
        return run_task(*args, **{**given, "transcripts_dir": transcripts_dir})

    options = {
        "configs": None if configs is None else list(configs),
        "workdir": _text(workdir),
        "tasksDir": _text(tasks_dir),
        "repeats": repeats,
        "onResult": on_result,
        "transcriptsDir": _text(transcripts_dir),
        "profile": profile,
        "runner": run_one,
    }
    with _python_errors():
        return evalloop.run_suite(client, options)


def format_report(results: list[TaskResult]) -> str:
    """The whole report of a suite's rows, as the command prints it."""
    return evalreport.format_report([_report_row(row) for row in results])


def _report_row(row) -> TaskResult:
    """`row`, or what the report reads of a caller's own class of row."""
    if isinstance(row, TaskResult):
        return row
    head = (row.task, row.config, row.family, row.passed, row.tokens, row.outcome)
    return TaskResult(*head, 0, 0, 0, 0, row.error)


# ---- the command ----


def lf_stdio() -> None:
    """One line ending: a command's stdout and stderr write `\\n` on every platform (J105-PT76).

    A text stream opened with `newline=None` writes CRLF on Windows. The streams are changed and
    not the `print()` calls, because `argparse` writes to them too (`memory/__main__.py` `_lf_utf8`
    has the measurement). The encoding stays the stream's own. A stream that cannot be changed
    (`None`, a `StringIO`, a closed or broken one) is left as it is.
    """
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if reconfigure is not None:
            try:
                reconfigure(newline="\n")
            except (OSError, ValueError):
                pass


def _write(stream, text: str) -> None:
    """As argparse writes its help and its refusals: a stream that is gone is no error."""
    try:
        stream.write(text)
    except (AttributeError, OSError):
        pass


def _open_rows(path: str) -> dict:
    jsonl = Path(path).open("a", encoding="utf-8", newline="\n")

    def add_row(result: TaskResult) -> None:
        jsonl.write(json.dumps(asdict(result)) + "\n")
        jsonl.flush()

    return {"addRow": add_row, "closeRows": jsonl.close}


def _run_planned_suite(client: ModelClient, plan: dict, rows: dict | None) -> list[TaskResult]:
    # Passed only when the flag is given, so callers (and fakes) that predate it keep working.
    given: dict = {}
    if plan["transcriptsDir"] is not None:
        given["transcripts_dir"] = Path(plan["transcriptsDir"])
    if plan["profile"] is not None:
        given["profile"] = plan["profile"]
    return run_suite(
        client,
        configs=plan["configs"],
        tasks_dir=None if plan["tasksDir"] is None else Path(plan["tasksDir"]),
        repeats=plan["repeats"],
        on_result=None if rows is None else rows["addRow"],
        **given,
    )


def main(argv: list[str] | None = None) -> None:
    lf_stdio()  # before the parser: help and usage errors are written during the parse
    host = {
        "prog": os.path.basename(sys.argv[0]),
        "printHelp": lambda text: _write(sys.stdout or sys.stderr, text),
        "printUsage": lambda text: _write(sys.stderr, text),
        "columns": lambda: shutil.get_terminal_size().columns,
        "makeClient": lambda base_url, model, timeout: OpenAICompatible(
            base_url=base_url, model=model, timeout=float(timeout)
        ),
        "openRows": _open_rows,
        "makeFolder": lambda path: Path(path).mkdir(parents=True, exist_ok=True),
        "readProfile": load_profile,
        "runPlannedSuite": _run_planned_suite,
        "printReport": lambda results: print(format_report(results)),
    }
    code = evalcommand.run_eval_command(list(sys.argv[1:] if argv is None else argv), host)
    if code is not None:
        raise SystemExit(code)


if __name__ == "__main__":
    main()
