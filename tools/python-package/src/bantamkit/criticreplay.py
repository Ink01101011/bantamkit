"""Perturbation bar: score one critic over a family of meaning-preserving prompt edits.

A one-cell bar cannot tell a mechanism from a perturbation: deleting one semantically null
byte from a rubric can move the result. This module replays the critic alone, at a pinned
seed, over a small declared family of meaning-preserving edits to the rubric template, and
reports the pass rate with its spread, so that a rubric edit has to beat the noise band it
lives in. It validates one change's attribution on a named cell or a small task set; it does
not sweep the whole suite.

Layer: Measurement. It reads Contract assets (rubrics) and the frozen suite read-only, calls
Transport (`client.py`) and Core (`structured()`), and adds nothing to either.

Two constraints are not optional (spec §6.1):

- **`CritiqueGate` is bypassed.** Its verdict memo keys on exact prompt bytes, so N replays
  of one point would collapse into one model call and destroy the spread being measured.
- **Requests go through `structured()`.** Request construction is load-bearing: a hand-built
  `response_format` request scores the same rubric differently.

**Guard 2 has two readings and both are reported.** §3.3's shared-token guard forbids a word
"the point adds or removes" from appearing in the cell, and the spec's two sentences about
that do not agree. Neither is declared wrong: `moved_words` defines both, and `guard_union`
is what the run acts on when they differ.

**Where the guards live.** Guards 1, 3 and 4 are properties of a point, so they run inside
`apply_point`, the one public route from a `Point` to a template (`check=False` is the
deliberate bypass). Guard 2 is a property of a (point, CELL) pair and cannot ride there.

**Start at `guarded_family`.** It is the one call from (variants, points, cells) to
`GuardedReplay` units, each carrying the `Rubric` to replay, the cell, the replay count, and
guard 2's verdict on that pair; `unit.replay(client)` stamps that verdict onto every
`Verdict` it returns. `run()` is those two calls and nothing else. (`materialize_manifest`
derives the family again for the `--manifest` audit artifact; `_check_materialization` keeps
the two from drifting.) `apply_point`, `guard_table` and `replay_verdicts` are the primitives,
public for offline audits. Python has no private functions, so a consumer can still assemble
a `Rubric` by hand and reach `replay_verdicts` with no guard 2; the guarded route is only the
shorter one.

The parts are compiled from TypeScript by crabpot and documented in their sources under
`runtime-ts/src`: `criticpoints.ts` (manifest, points, guard 2's text), `criticvariants.ts`
(`--rubric`), `criticstats.ts` (decision rule), `criticverdict.ts` (cells and one replay),
`criticrun.ts` (guarded family and run), `critictable.ts` (report and exit statuses),
`criticcommand.ts` (parser and order of a run). This module is their Python surface and the
host of the command line: files, streams, the client, and whether the reader of stdout is gone.

A rubric, a manifest and a task file are read by the pack's YAML reader (`contractdoc.ts`), not
by PyYAML: YAML outside its subset raises `ContractParseError`, a `BantamError` naming the line.
"""
from __future__ import annotations

import errno
import json
import os
import shutil
import sys
from collections.abc import Callable
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path

from crabpot_runtime import _js_m_entries, _JsMap

from bantamkit.client import Message, ModelClient, OpenAICompatible, _wire_type
from bantamkit.critique import Rubric
from bantamkit.evalrun import lf_stdio

from ._generated import (
    criticcommand,
    criticpoints,
    criticrun,
    criticstats,
    critictable,
    criticvariants,
    criticverdict,
)
from ._generated._crabpot_adapters import PyUnicodeDecodeError

__all__ = [
    "ARTIFACT_WRITE_EXIT",
    "GUARD_DECISION_RULE",
    "GUARD_MODES",
    "GUARD_VIOLATION_EXIT",
    "IN_MEMORY_REF",
    "READINGS",
    "READING_RULES",
    "REFUSAL_EXIT",
    "RENDER_FAILURE_EXIT",
    "USAGE_EXIT",
    "Case",
    "GuardedFamily",
    "GuardedReplay",
    "Manifest",
    "PerturbationError",
    "Point",
    "ReplayRow",
    "RubricVariant",
    "RunResult",
    "Verdict",
    "apply_point",
    "cell_guard_violations",
    "exit_status",
    "guard_table",
    "guard_union",
    "guarded_family",
    "load_cases",
    "load_manifest",
    "main",
    "materialize_manifest",
    "moved_words",
    "normalize_whitespace",
    "parse_rubric_arg",
    "payload_shas_recorded",
    "point_admissibility_violations",
    "render_prompt",
    "replay_scores",
    "replay_verdicts",
    "rubric_arg_shape_problem",
    "rubric_label_collision_problem",
    "run",
    "substitution_pair_moved_words",
    "summarize",
    "whole_text_moved_words",
]


@contextmanager
def _python_errors():
    """What compiled code raises, as the class Python raises."""
    try:
        yield
    except PyUnicodeDecodeError as error:
        raise error.python_error from None


def _public(generated: type, declared: type, doc: str | None = None):
    """A compiled class as this module's dataclass (`_wire_type`), under its public name."""
    declared.__doc__ = doc or declared.__doc__
    made = _wire_type(generated, declared)
    made.__module__ = __name__
    return made


def _entries(table) -> list:
    return list(_js_m_entries(table))


def _map(items) -> _JsMap:
    """The `Map` compiled code reads, of a dict's items, in their order."""
    made = _JsMap()
    for key, value in items:
        made.set(key, value)
    return made


def _cell_dict(table) -> dict:
    """A compiled guard table (task -> repeat -> point id) keyed by `(task, repeat)`."""
    return {
        (task, repeat): dict(_entries(hits))
        for task, repeats in _entries(table)
        for repeat, hits in _entries(repeats)
    }


def _cell_map(table: dict) -> _JsMap:
    tasks: dict = {}
    for (task, repeat), hits in table.items():
        tasks.setdefault(task, {})[repeat] = _map(hits.items())
    return _map((task, _map(repeats.items())) for task, repeats in tasks.items())


BAR = criticstats.BAR
FROZEN_LITERALS = tuple(criticpoints.FROZEN_LITERALS)
FROZEN_KEYWORDS = tuple(criticpoints.FROZEN_KEYWORDS)
#: The point classes spec §3 admits. `identity` is a mandatory member, not a perturbation class.
CLASSES = tuple(criticpoints.CLASSES)
#: What a run does when a point violates the shared-token guard on a cell; see `guard_table`.
GUARD_MODES = tuple(criticrun.GUARD_MODES)


# ---- the exit-status contract (§6.2) ----
#
# Two meanings may not share one number, and a CI job branches on these.
#
#   0  measured, and guard 2 fired on nothing that ran
#   1  did not complete a measurement that was attempted: every `BantamError` path inside
#      `main`'s `try`, `--guard error` included, and every abort in the middle of one. The
#      JSONL sink flushes per row, so artifacts of a 1 may be partial. Fix the input or the
#      environment and run again.
#   2  the command line itself is wrong, and no run was attempted. The number is argparse's
#      (`--not-a-flag` exits 2). Of this module's own rules, only the argument-SHAPE ones
#      report it, each through `parser.error` above `main`'s `try`.
#      shape rules (exact set): --identity-replays --replays --rubric
#      A test derives that set from the code, so a new shape rule has to be named here and in
#      the epilog. The line: a 2 is an argv malformed ON ITS FACE (no path resolved, no file
#      opened, no `git` run), so the command can never work anywhere and nothing was
#      written. A 1 is a well-formed argv naming something the world did not supply
#      (`--rubric a=/tmp/gone.yaml`): it may succeed once the world changes.
#   3  measured, WITH violations. Every artifact is written; the status says the guard fired,
#      never that the run failed. A violating cell (`nav-prod-port`) has to stay measurable.
#   4  measured, but an artifact could not be written: today the
#      `--summary` file. The measurement completed and the table is still printed;
#      what is missing is that file. Outranks 3, whose promise that every artifact is written is
#      then false. `--violations-exit-zero` opts out of 3 alone.
#   5  measured, but the report could not be rendered: writing it to stdout failed for a
#      reason other than the reader going away (fd 1 read-only or closed, a full device, a
#      codec that cannot encode the table's U+2014 and U+00A7). Outranks 4: 4's promise,
#      in its own sentence above, is "the table is still printed", and that is then false.
#      `--violations-exit-zero` does not suppress it. Unlike a gone reader, here the report was
#      wanted and is lost.
#
# 130 is SIGINT and 143 is SIGTERM.
#
# A reader of stdout that goes away (`_stdout_reader_is_gone`) leaves the run the status it
# EARNED (0, 3 or 4): a lost stdout may downgrade to a number the run already had, and may
# never invent one, nor the interpreter's 120. Around that write:
#   - `format_table(summary)` is evaluated outside the `try`, so a failure to BUILD the
#     table propagates with its traceback;
#   - only `OSError` and `UnicodeEncodeError` are caught, the two things about stdout the
#     caller owns (descriptor and codec); anything else is a bug here and propagates;
#   - a closed fd 1 is read, not caught: `sys.stdout` is None and `print` to it is a silent
#     no-op.
# Python's text layer holds output until an 8192-unit chunk fires, above a `BufferedWriter`
# of `st_blksize` bytes, so a failure can surface at the write or at the shutdown flush; the
# same arm handles both.
#
# Not covered, so read any other number as "this process did not choose its own status"
# rather than "the measurement did not happen" (the list is what has been seen, not a proof):
#   - `--help` with no reader on stdout: argparse writes, swallows the error and exits before
#     `main` reaches the handler, and the number depends on the size of the help text;
#   - a run that writes to stderr while stderr has no reader, or whose stderr codec cannot
#     encode a `BantamError` message (this module's own status messages are ASCII);
#   - fd 1 pointing at a directory: CPython dies before `main` exists.

REFUSAL_EXIT = critictable.REFUSAL_EXIT
USAGE_EXIT = critictable.USAGE_EXIT
GUARD_VIOLATION_EXIT = critictable.GUARD_VIOLATION_EXIT
ARTIFACT_WRITE_EXIT = critictable.ARTIFACT_WRITE_EXIT
RENDER_FAILURE_EXIT = critictable.RENDER_FAILURE_EXIT

READINGS = tuple(criticpoints.READINGS)
READING_RULES = dict(criticstats.READING_RULES)
GUARD_DECISION_RULE = criticstats.GUARD_DECISION_RULE
NO_NEWLINE = criticpoints.NO_NEWLINE

PerturbationError = criticpoints.PerturbationError
PerturbationError.__module__ = __name__
PerturbationError.__doc__ = "The instrument cannot report a number it would be able to defend."


# ---- small helpers ----


def sha256_text(text: str) -> str:
    return criticpoints.sha256_text(text)


def normalize_whitespace(text: str) -> str:
    """§3.1's admissibility predicate, one half of it: collapse runs and strip.

    Two strings are in class W of each other iff their normalizations are
    byte-identical. Mechanical and checkable by anyone; nothing else is class W.
    """
    return criticpoints.normalize_whitespace(text)


def unified_diff(base: str, new: str, from_label: str = "base", to_label: str = "point") -> str:
    return criticpoints.unified_diff(base, new, from_label, to_label)


def _words(text: str) -> set[str]:
    return set(criticpoints.word_set(text))


def _spans_a_sentence_boundary(text: str) -> bool:
    """True when `text` continues past a sentence terminator.

    An instance that is one complete sentence is admitted; one that runs into a second is not.
    """
    return criticpoints.spans_a_sentence_boundary(text)


# ---- the manifest (§3, §4.1) ----


class _Point:
    """One declared, text-anchored transformation of a template."""

    id: str
    point_class: str  # `class` in the manifest and in the JSONL row; not a Python name
    rule: str
    op: str
    replace: list[dict] = field(default_factory=list)
    swap: dict | None = None
    justification: str | None = None
    variants: dict = field(default_factory=dict)


# Compiled code calls the field `replacements`: a field named `replace` would make crabpot guard
# every `.replace()` call.
criticpoints.Point.replacements = property(
    lambda self: self.replace, lambda self, value: setattr(self, "replace", value)
)
Point = _public(criticpoints.Point, _Point)


class _Manifest:
    """A perturbation manifest as read: its points, and the sha of the file's text."""

    rubric: str
    requirement_inventory: list[str]
    points: list[Point]
    materialized_variants: dict
    sha256: str
    path: Path


criticpoints.Manifest.__post_init__ = lambda self: setattr(self, "path", Path(self.path))
Manifest = _public(criticpoints.Manifest, _Manifest)


def default_manifest_path(rubric_name: str) -> Path:
    """`assets/evals/perturbations/<rubric-name>.yaml`.

    Measurement input, not a Contract asset: no product code loads it, the golden guard of
    `test_layers.py` does not cover it, and this module is its only reader.
    """
    return Path(criticpoints.default_manifest_path(rubric_name))


def load_manifest(path: Path | None = None, rubric_name: str | None = None) -> Manifest:
    with _python_errors():
        return criticpoints.load_manifest(None if path is None else str(path), rubric_name)


def apply_point(point: Point, template: str, *, check: bool = True) -> str | None:
    """Apply one declared, text-anchored transformation to one template.

    Returns the perturbed template, or `None` when the point's anchor is absent from this
    variant (§4.1: `applicable: false`, handled by paired dropping). A transformation that
    changes nothing is an error, and so is an anchor matching more places than it claims.

    Guards 1, 3 and 4 run here (`check=True`, the default), so a consumer with a hand-rolled
    manifest gets them. Guard 2 needs a cell, which this function never sees.

    A primitive: to replay, use `guarded_family`, which is built from this function and pairs
    each template with guard 2's verdict. A `Rubric` assembled by hand from here gets no
    guard 2 at all. `check=False` is the deliberate bypass; `_variant_family` uses it so that
    it can raise a message naming the variant as well as the point.
    """
    return criticpoints.apply_point(point, template, check)


def whole_text_moved_words(base: str, perturbed: str) -> list[str]:
    """Reading 1 of "the words this point moves": base vs perturbed TEMPLATE word sets.

    §3.3's Test sentence read literally: the symmetric difference of the two word sets. A word
    dropped from one clause that still occurs elsewhere has not moved.
    """
    return criticpoints.whole_text_moved_words(base, perturbed)


def substitution_pair_moved_words(point: Point) -> list[str]:
    """Reading 2: the symmetric difference of the point's own `from`/`to` strings.

    §3.3 step 4 expresses each point as a literal substitution pair, so the words the pair
    moves are the instance's. Blind to any op but `replace`, and to an edit inside a word.
    """
    return criticpoints.substitution_pair_moved_words(point)


def moved_words(point: Point, base: str, perturbed: str) -> dict[str, list[str]]:
    """Both readings of §3.3 guard 2's "added or removed word", by name.

    Both are computed and reported. Neither is a superset of the other: substitution-pair sees
    a removed word that survives elsewhere; whole-text sees an edit inside a word, and any
    point whose op is not `replace`.
    """
    return dict(criticpoints.moved_words(point, base, perturbed))


def guard_union(readings: dict[str, list[str]]) -> list[str]:
    """The decision when the readings disagree: taint if EITHER flags (§3.3 guard 2).

    A tainted point that reads clean is the direction to prevent. A false taint costs little:
    `pass_rate` still reports the full family; only attribution must survive dropping it.
    """
    return criticpoints.guard_union(readings)


def shared_token_violations(
    point: Point, text: str, base: str, perturbed: str | None = None
) -> dict[str, list[str]]:
    """§3.3 step 3, guard 2, against one text: both readings, keyed by name.

    A paraphrase that changes the tokens shared with the task prompt changes the mechanism
    under test. The primitive, so offline tables over single prompts can be pinned to it; the
    run path calls `cell_guard_violations`.
    """
    return dict(criticpoints.shared_token_violations(point, text, base, perturbed))


def point_admissibility_violations(point: Point, base: str, perturbed: str) -> list[str]:
    """§3.3 step 3, guards 1, 3 and 4: what makes a point inadmissible on ANY cell.

    These need no cell and cannot be drop-and-report: a point that moves a band digit is not
    meaning-preserving anywhere, so `_variant_family` raises before any request. Guard 3
    matches keywords as words, not substrings; guard 4 admits an anchor that is one complete
    sentence (`_keyword_positions`, `_spans_a_sentence_boundary`).
    """
    return criticpoints.point_admissibility_violations(point, base, perturbed)


def cell_guard_violations(
    point: Point, case: Case, base: str, perturbed: str | None = None
) -> dict[str, list[str]]:
    """The same guard against a whole cell: §3.3's `{task}` **or** `{output}`."""
    return dict(criticpoints.cell_guard_violations(point, case, base, perturbed))


def materialize_manifest(points: list[Point], templates: dict[str, str]) -> dict:
    """Per point, per variant: applicability, the resulting template sha, and a diff.

    The whole family is materialized so a reader audits the exact bytes without
    re-running anything, and so a rule change shows up as a manifest diff.
    """
    rows = criticpoints.materialize_manifest(points, [list(item) for item in templates.items()])
    return {pid: {label: dict(entry) for label, entry in variants} for pid, variants in rows}


# ---- rubric variants (§6.2) ----


class _RubricVariant:
    """One `--rubric` value resolved: the rubric, and what a row records to find it again."""

    label: str
    spec: str
    ref: str
    rubric: Rubric
    sha256: str
    # The bytes of the MANIFEST a `derive:` ref points through, blank for every other form: its
    # one mutable segment, so that a substitution is detectable (RB-P17).
    derive_manifest_sha256: str = ""


RubricVariant = _public(criticvariants.RubricVariant, _RubricVariant)


def rubric_arg_shape_problem(arg: str) -> str | None:
    """What is malformed about one `--rubric` value ON ITS FACE, or `None`.

    It resolves no path, opens no file and runs no `git`: the answer is a function of the typed
    string alone, which is what entitles the CLI to report it through `parser.error`
    (`USAGE_EXIT`). A rule that needs the filesystem belongs in `parse_rubric_arg` and is a
    `REFUSAL_EXIT`. Shared by both, so CLI and in-process callers cannot drift.
    """
    return criticvariants.rubric_arg_shape_problem(arg)


def rubric_label_collision_problem(specs: list[str]) -> str | None:
    """What is malformed about a SET of `--rubric` values on its face, or `None`.

    Two values that share a LABEL (the text left of the first `=`) collide on every machine, so
    the CLI reports it as a usage error before any `git` subprocess is spent. `guarded_family`
    keeps its own check for in-process callers, whose label is a `Rubric`'s `name`, read from a
    file and so not decidable from any argv.
    """
    return criticvariants.rubric_label_collision_problem(specs)


def parse_rubric_arg(arg: str) -> RubricVariant:
    """`LABEL=SPEC`, where SPEC is a path, `git:<ref>:<path>`, or a `derive:` rule.

    The git form is for rubrics that live only in history. The recorded source is the WHOLE
    spec, so that a reader of a row can hand it back to this function.

    `derive:<manifest-path>:<rule-id>:git:<ref>:<path>` applies one manifest point to a
    committed rubric, for example the null control that drops the trailing newline::

        --rubric B-nonewline=derive:assets/evals/perturbations/task-completion.yaml\
:W1-trailing-newline:git:d2f78b7:assets/rubrics/task-completion.yaml

    The manifest is named in the string so that the repository and one row are enough to
    recover the exact bytes the critic read. The base comes last because it contains `:`; a
    Windows drive letter in the manifest segment would shift the split, so
    `rubric_arg_shape_problem` refuses that shape first, as an absolute path.

    A rule whose anchor is absent from the base raises instead of returning the base. The base
    must be a `git:` spec, so there is no derive-of-a-derive and nothing can recurse.

    The CLI rejects a malformed `arg` through `parser.error` before this runs; the same check
    is raised here as `PerturbationError` for in-process callers.
    """
    with _python_errors():
        return criticvariants.parse_rubric_arg(arg)


def _parse_rubric(raw: str, where: str) -> Rubric:
    """The text of a rubric file as a `Rubric`; `where` names it in a refusal."""
    return criticvariants.parse_rubric(raw, where)


# ---- the cells (§6.2) ----


class _Case:
    """One cell: a task's prompt and one recorded answer to it."""

    task: str
    repeat: int
    seed: int
    prompt: str  # the frozen suite's task prompt, read-only
    output: str  # the answer, byte-exact from the transcript


Case = _public(criticverdict.Case, _Case)


def load_cases(
    transcripts_dir: Path, tasks: list[str] | None = None, tasks_dir: Path | None = None
) -> list[Case]:
    """One cell per (task, repeat), fed from transcripts rather than hand-copied strings.

    The task prompt is read from the frozen suite. A transcript with no answer is skipped, and
    two that disagree about one cell are an error.
    """
    with _python_errors():
        return criticverdict.load_cases(
            str(Path(transcripts_dir)),
            list(tasks) if tasks else None,
            str(tasks_dir) if tasks_dir else None,
        )


def render_prompt(template: str, case: Case) -> str:
    """The critic's literal input: the template, then `{task}`/`{output}` interpolated.

    Perturbation runs on the template only, so it cannot reach the task or the output.
    """
    return criticverdict.render_prompt(template, case)


# ---- the replay primitive (§6.1, §8) ----


class _Verdict:
    score: int
    feedback: str
    tokens_in: int
    tokens_out: int
    calls: int
    prompt_sha256: str
    payload_sha256: str
    # The same wire body key-sorted (RB-P18). Defaulted here and NOT on `ReplayRow`: a
    # `Verdict` is also built by callers that never went through `_PayloadSpy`, whereas a
    # row a run writes must state the column or fail to construct.
    payload_canonical_sha256: str = ""
    # §3.3 guard 2's verdict for this replay's (point, cell). Empty when issued through
    # `replay_verdicts`, which cannot know the point: blank, not clean.
    # `GuardedReplay.replay` fills them.
    guard_violations: list[str] = field(default_factory=list)
    guard_readings: dict[str, list[str]] = field(default_factory=dict)


Verdict = _public(criticverdict.Verdict, _Verdict)


# ---- what a payload sha NAMES, published beside the field (RB-P18) ----

#: The exact call behind each recorded payload column, written into every summary (RB-P18).
PAYLOAD_SHA_RECIPES = dict(criticstats.PAYLOAD_SHA_RECIPES)
#: Where a reader looks; written beside the recipes.
PAYLOAD_SHA_NOTE = criticstats.PAYLOAD_SHA_NOTE


def payload_shas_recorded(value: str | list[str]) -> tuple[str, ...]:
    """The payload shas a record's `payload_sha256` field states, whatever SHAPE it is in.

    One name, two shapes in the committed records: a bar row is one replay and holds a `str`;
    an SA3 entry is one cell and holds the list of distinct shas seen across its processes,
    where the length is itself a claim. So this returns a tuple and keeps the cardinality:
    records are compared as sets of shas. It rewrites nothing.
    """
    return tuple(criticverdict.payload_shas_recorded(value))


def _payload_shas(
    model: str, seed: int | None, messages: list[Message], response_format
) -> tuple[str, str]:
    """The wire body's shas, assembled the way `OpenAICompatible.chat` assembles it.

    Returns `(payload_sha256, payload_canonical_sha256)`: one dict, two serializations. The
    prompt sha proves which text the critic read; these prove the whole request, seed and
    `response_format` included.

    The first keeps the insertion-order recipe under which the committed rows were written; a
    field must not change meaning under a fixed name. The second uses `sort_keys=True`, which
    is independent of key order and reproduces the `payload_sha256` of the frozen SA3 record.
    """
    return tuple(criticverdict.payload_shas(model, seed, messages, response_format))


def _payload_sha(model: str, seed: int | None, messages: list[Message], response_format) -> str:
    """The recorded `payload_sha256`: same name, recipe and value as in the committed rows.

    A committed survey script under `docs/eval-data/` imports it by this name.
    """
    return _payload_shas(model, seed, messages, response_format)[0]


def replay_verdicts(
    client: ModelClient, rubric: Rubric, case: Case, replays: int = 1
) -> list[Verdict]:
    """Re-issue one pinned critic request `replays` times and keep every verdict.

    No `CritiqueGate` (its memo would return one verdict N times); `structured()` yes, because
    request construction is load-bearing.

    A primitive: it cannot know which point produced the template, so the `Verdict`s carry
    empty `guard_violations` (blank, not clean). To replay a family, use `GuardedReplay.replay`
    on the units of `guarded_family`.
    """
    return criticverdict.replay_verdicts(client, rubric, case, replays)


def replay_scores(client: ModelClient, rubric: Rubric, case: Case, replays: int = 1) -> list[int]:
    """RB-P15's standing check, reduced to the number it asks for: N scores at one seed.

    The `identity` point is one call to this. Nothing extra is needed to *compute* the
    within-cell replay spread — only the plumbing around it (§8).
    """
    return criticverdict.replay_scores(client, rubric, case, replays)


# ---- the run (§6.3) ----


class _ReplayRow:
    bar: str
    variant: str
    rubric_ref: str
    rubric_sha256: str  # the FILE's bytes, blank when the variant has no file
    rubric_template_sha256: str  # the RUBRIC the critic read; see RubricVariant
    derive_manifest_sha256: str  # the MANIFEST a derive: ref points through; see RubricVariant
    manifest_sha256: str
    task: str
    seed: int
    repeat: int
    model: str
    point: str
    point_class: str  # emitted as `class`, which is not a Python identifier
    rule: str
    replay: int
    prompt_sha256: str
    payload_sha256: str  # this writer's key INSERTION order; see PAYLOAD_SHA_RECIPES
    payload_canonical_sha256: str  # the same body key-SORTED; the comparable column
    score: int
    threshold: int
    passed: bool
    feedback: str
    tokens_in: int
    tokens_out: int
    calls: int  # wire calls behind this one row: 1, or more if `structured()` retried
    # §3.3 guard 2 for this (point, cell): the shared words, or empty. `guard_violations` is
    # the union the run acts on; `guard_readings` carries each reading under its own name.
    guard_violations: list[str] = field(default_factory=list)
    guard_readings: dict[str, list[str]] = field(default_factory=dict)


ReplayRow = _public(criticstats.ReplayRow, _ReplayRow)


@dataclass
class RunResult:
    rows: list[ReplayRow]
    dropped: dict[str, list[str]]
    selected: list[str]
    labels: list[str]
    threshold: int
    cells: list[Case]
    # (task, repeat) -> {point id: shared words}. Empty when every point is clean. This
    # is the UNION of the two readings: the set the decision rule acts on.
    guard: dict[tuple[str, int], dict[str, list[str]]] = field(default_factory=dict)
    # reading name -> the same table under that reading alone. Both ship, side by side.
    guard_readings: dict[str, dict[tuple[str, int], dict[str, list[str]]]] = field(
        default_factory=dict
    )
    guard_mode: str = "warn"


class _GuardedReplay:
    """One (variant, point, cell): the exact request to replay, and guard 2's verdict on it.

    The unit `guarded_family` hands back: the perturbed `Rubric`, the cell, the replay count,
    and the verdict (the union, and each reading by name). The verdict is on the object that
    carries the rubric so that a consumer cannot have one without the other.
    """

    variant: RubricVariant
    point: Point
    case: Case
    rubric: Rubric
    replays: int
    guard_violations: list[str] = field(default_factory=list)
    guard_readings: dict[str, list[str]] = field(default_factory=dict)


# `replay` is a field of `ReplayRow` and crabpot has one of each name, so compiled code calls
# `replayOn`. It goes through `replay` as it is at each call: one put in its place is used.
# `replay` is a function of this module: a method compiled with mypyc takes no name and no doc.
_compiled_replay = criticrun.GuardedReplay.replayOn


def _replay(self, client):
    return _compiled_replay(self, client)


_replay.__name__ = "replay"
_replay.__qualname__ = "GuardedReplay.replayOn"
_replay.__module__ = criticrun.__name__
_replay.__doc__ = """Replay this unit as often as the bar does, taint stamped.

    `guarded_family` puts the verdict in the consumer's HAND; this puts it in their
    ARTIFACT. A consumer who calls `replay_verdicts` off the unit still has to choose
    to copy `guard_violations` into whatever they write, and a violation that lives
    anywhere except the artifact is the exact failure mode this line of work exists
    to stop. Every `Verdict` this returns carries the pair's verdict under both
    readings, so the default is recorded rather than dropped.
    """
criticrun.GuardedReplay.replay = _replay
criticrun.GuardedReplay.replayOn = lambda self, client: self.replay(client)
GuardedReplay = _public(criticrun.GuardedReplay, _GuardedReplay)


@dataclass
class GuardedFamily:
    """Every replayable (variant, point, cell) of one bar, already guarded.

    `units` is the only route from here to a request. The tables beside it are the same
    verdicts aggregated for the artifacts — `summarize` reads them — not a second way to
    get a rubric.
    """

    units: list[GuardedReplay]
    dropped: dict[str, list[str]]
    selected: list[str]
    labels: list[str]
    threshold: int
    cells: list[Case]
    # (task, repeat) -> {point id: shared words}, the UNION of the two readings.
    guard: dict[tuple[str, int], dict[str, list[str]]] = field(default_factory=dict)
    guard_readings: dict[str, dict[tuple[str, int], dict[str, list[str]]]] = field(
        default_factory=dict
    )
    guard_mode: str = "warn"


def _compiled_result(result: RunResult) -> criticstats.RunResult:
    """The result as compiled code reads it: its own class, the guard tables as `Map`s."""
    return criticstats.RunResult(
        result.rows,
        result.dropped,
        result.selected,
        result.labels,
        result.threshold,
        result.cells,
        _cell_map(result.guard),
        {name: _cell_map(table) for name, table in result.guard_readings.items()},
        result.guard_mode,
    )


def _readings_dicts(tables: dict) -> dict:
    return {name: _cell_dict(table) for name, table in tables.items()}


IN_MEMORY_REF = criticrun.IN_MEMORY_REF


def guarded_family(
    variants: list[RubricVariant | Rubric],
    manifest: Manifest,
    cases: list[Case],
    *,
    replays: int = 1,
    identity_replays: int = 5,
    identity_only: bool = False,
    guard: str = "warn",
) -> GuardedFamily:
    """(variants, points, cells) -> templates already paired with their guard verdicts.

    The short route to a replay that has guard 2: this call, then `unit.replay(client)`.

    `variants` takes `RubricVariant` or a bare `Rubric` (`_as_variant` normalizes, and says
    what `label`, `ref` and `sha256` then mean).

    Everything a run decides before it spends anything happens here, in order: mode and
    threshold preconditions, guard 2 over every (point, cell) (in `error` mode it refuses
    here, so no unit is handed out), then per-variant family construction with the `dropped`
    bookkeeping, guards 1/3/4, the collision check and the materialization check.

    `units` is cells x points x variants objects; each `Rubric` is shared by reference across
    cells, so a cell costs one small dataclass.

    `identity_only` selects a family: the identity point moves no words, so its units carry
    empty verdicts and replay like any other.
    """
    options = {
        "replays": replays,
        "identityReplays": identity_replays,
        "identityOnly": identity_only,
        "guard": guard,
    }
    made = criticrun.guarded_family(list(variants), manifest, list(cases), options)
    return GuardedFamily(
        made.units,
        made.dropped,
        made.selected,
        made.labels,
        made.threshold,
        made.cells,
        _cell_dict(made.guard),
        _readings_dicts(made.guard_readings),
        made.guard_mode,
    )


def run(
    client: ModelClient,
    variants: list[RubricVariant | Rubric],
    manifest: Manifest,
    cases: list[Case],
    *,
    replays: int = 1,
    identity_replays: int = 5,
    identity_only: bool = False,
    model: str = "",
    guard: str = "warn",
    on_row: Callable[[ReplayRow], None] | None = None,
) -> RunResult:
    """`guarded_family` plus `unit.replay` over what it returns. Nothing else.

    No second derivation: a consumer calling `guarded_family` gets the run's own answer.
    """
    family = guarded_family(
        variants,
        manifest,
        cases,
        replays=replays,
        identity_replays=identity_replays,
        identity_only=identity_only,
        guard=guard,
    )
    # The tables stay the dicts they are: the compiled run only hands them on.
    compiled = criticrun.GuardedFamily(
        family.units,
        family.dropped,
        family.selected,
        family.labels,
        family.threshold,
        family.cells,
        family.guard,
        family.guard_readings,
        family.guard_mode,
    )
    options = {"model": model, "onRow": on_row}
    made = criticrun.run_family(client, compiled, manifest.sha256, options)
    return RunResult(
        made.rows,
        made.dropped,
        made.selected,
        made.labels,
        made.threshold,
        made.cells,
        made.guard,
        made.guard_readings,
        made.guard_mode,
    )


def guard_table(
    points: list[Point], cases: list[Case], templates: dict[str, str], mode: str = "warn"
) -> dict[tuple[str, int], dict[str, dict[str, list[str]]]]:
    """§3.3 guard 2 for every (point, cell), decided before a single request goes out.

    A primitive of `guarded_family`, public for auditing which pairs are tainted; to replay,
    call `guarded_family`, which attaches the verdicts to their rubrics.

    `templates` maps variant label to its BASE template. The whole-text reading is computed
    per variant and unioned. Returns `{(task, repeat): {point id: {reading: shared words}}}`
    with only the flagged pairs; `guard_union` collapses a value to the run's decision.

    `warn` is the default: many real cells violate this guard, `nav-prod-port` among them, and
    aborting would make them unrunnable. The violating point runs, its rows carry the shared
    words, the summary reports the family without it, and attribution is credited only if the
    separation survives (`_compare`). `error` refuses here, before any spend.
    """
    rows = [list(item) for item in templates.items()]
    table = _cell_dict(criticrun.guard_table(points, list(cases), rows, mode))
    return {cell: {pid: dict(hit) for pid, hit in hits.items()} for cell, hits in table.items()}


# ---- the decision rule (§7) ----


def summarize(result: RunResult, manifest_sha256: str) -> dict:
    """The decision rule over a run's rows: each cell's statistics, comparisons and guard."""
    return criticstats.summarize(_compiled_result(result), manifest_sha256)


def _passing_points(
    point_rows: dict[str, list[ReplayRow]], family: list[str]
) -> list[str]:
    """The family points this variant passed. A point passes only if every replay does.

    The one definition, used by `_family_stats` and `_effect`, so their numbers cannot drift.
    """
    return criticstats.passing_points(_map(point_rows.items()), family)


def _family_stats(
    point_rows: dict[str, list[ReplayRow]], family: list[str], threshold: int
) -> dict:
    """One (variant, cell) block. A point passes only if every one of its replays does."""
    return criticstats.family_stats(_map(point_rows.items()), family, threshold)


def _compare(
    result: RunResult,
    per_variant: dict[str, dict[str, list[ReplayRow]]],
    a: str,
    b: str,
    threshold: int,
    cell: tuple[str, int],
    violations: dict[str, list[str]],
) -> dict:
    """Paired dropping, then the separation rule. F is post-drop and reported explicitly.

    Guard dropping is a second, cell-scoped drop that gates attribution: `attributable`
    requires the separation to survive removing the tainted points. No cell leaves the run;
    when everything is tainted `guard_verdict` is `undefined` and nothing is credited.
    """
    rows = _map((label, _map(points.items())) for label, points in per_variant.items())
    at = Case(cell[0], cell[1], 0, "", "")
    hits = _map(violations.items())
    return criticstats.compare(_compiled_result(result), rows, a, b, threshold, at, hits)


def _effect(
    a: str,
    b: str,
    rows_a: dict[str, list[ReplayRow]],
    rows_b: dict[str, list[ReplayRow]],
    family: list[str],
) -> dict:
    """The effect size that travels with the verdict. It DECIDES NOTHING.

    Most comparisons read `inconclusive`, from a mild one to one a point short of full
    separation; these fields tell them apart:

    - `delta_passed` / `delta_rate`, signed `a - b`; `format_table` also draws |`delta_rate`|
      as a 10-cell bar.
    - `points_from_separation` = `F - |Δn|`: distance to the only thing §7 rule 1 credits, so
      no new threshold is invented.
    - `disagreeing_points` with `a_only` / `b_only`, by name: at Δn = 0 the families can still
      disagree.

    No decision reads any field here, and `attributable` is untouched.
    """
    return criticstats.effect_of(a, b, _map(rows_a.items()), _map(rows_b.items()), family)


def _directional(cells: list[dict]) -> list[dict]:
    """Across cells: does one pair point the same way on every cell? REPORT ONLY.

    Not read by `attributable` or any verdict, because no committed cell exercises such a rule;
    `conflicting` is the field that would go true first. A tie (sign 0) abstains, so
    `directional` needs agreement and at least one cell that pointed.
    """
    return criticstats.directional(cells)


def format_table(summary: dict) -> str:
    return critictable.format_table(summary)


def exit_status(result: RunResult) -> int:
    """The status of a run that measured something: 0, or `GUARD_VIOLATION_EXIT`.

    What counts is the rows: guard 2's union non-empty on a (point, cell) pair actually
    replayed, on any variant. So a point dropped from every family does not count, although
    `result.guard` may flag it, and `--identity-only` is always 0.

    This says the guard fired, not whether the conclusion survived dropping the point; that is
    `guard_verdict` / `attributable` in the summary.
    """
    return critictable.exit_status(_compiled_result(result))


# ---- CLI (§6.2) ----

_EXIT_CONTRACT = critictable.EXIT_CONTRACT


_EINVAL_MEANS_LOST_READER = os.name == "nt"
"""Does `EINVAL` from a write to stdout mean the READER of stdout is gone?

On Windows it does: the CRT's error table has no entry for `ERROR_BROKEN_PIPE` or
`ERROR_NO_DATA`, so a write to a pipe with no reader is a plain `OSError` with `errno ==
EINVAL` and no `winerror`, never a `BrokenPipeError`. Elsewhere `EINVAL` says nothing about
a reader, and reading it so would report a clean status for a report nobody got. The platform
fact is this constant and the rule is `_stdout_reader_is_gone`, so that a test can exercise
the rule on any platform.
"""


def _stdout_reader_is_gone(e: BaseException) -> bool:
    """Was `e`, raised by the run path's write to stdout, THE READER GOING AWAY?

    A gone reader downgrades to the status the run earned; anything else (`ENOSPC`, `EBADF`,
    an encode error) is `RENDER_FAILURE_EXIT` (see `_EXIT_CONTRACT`), so this stays a
    predicate over the errno and not a wider `except`.
    """
    if isinstance(e, BrokenPipeError):
        return True  # POSIX EPIPE, and any Windows error CPython already mapped to it
    return _EINVAL_MEANS_LOST_READER and isinstance(e, OSError) and e.errno == errno.EINVAL


class _LostStdout:
    """What `sys.stdout` becomes once the run path's write to it has failed.

    CPython flushes `sys.stdout` after `main` returns, and a failure there turns the status
    into 120; this object gives that flush nothing to fail on. It needs no descriptor (opening
    the null device could itself fail), leaves fd 1 as found (a `dup2` would silence later
    writes, children's included), and a later write re-raises the original failure. `flush`
    and `close` do nothing: the bytes are already lost.
    """

    closed = False

    def __init__(self, cause: BaseException) -> None:
        self.cause = cause

    def write(self, _text: str) -> int:
        raise self.cause

    def flush(self) -> None:
        return None

    def close(self) -> None:
        return None

    def writable(self) -> bool:
        return True

    def readable(self) -> bool:
        return False

    def seekable(self) -> bool:
        return False

    def isatty(self) -> bool:
        return False


# ---- the host of the command line ----


def _write(stream, text: str) -> None:
    """As argparse writes its help and its refusals: a stream that is gone is no error."""
    try:
        stream.write(text)
    except (AttributeError, OSError):
        pass


def _open_rows(path: str) -> dict:
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    jsonl = Path(path).open("a", encoding="utf-8", newline="\n")

    def add_row(row: ReplayRow) -> None:
        jsonl.write(json.dumps(row.row()) + "\n")
        jsonl.flush()  # a killed run keeps its partials

    return {"addRow": add_row, "closeRows": jsonl.close}


def _write_summary(path: str, summary: dict) -> str | None:
    """Null, or why the file could not be written: a measured run does not report a refusal."""
    try:
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        Path(path).write_text(
            json.dumps(summary, indent=2) + "\n", encoding="utf-8", newline="\n"
        )
    except OSError as e:
        return str(e)
    return None


def _print_table(table: str) -> str | None:
    """Write and flush the table. None when delivered or nobody was reading; else why it could
    not be rendered. Catches only what the caller owns: the descriptor (`OSError`) and its codec
    (`UnicodeEncodeError`).
    """
    if sys.stdout is None:
        # fd 1 was not open when this process started (`prog 1>&-`): `print` to it is a silent
        # no-op, so this is read as a state, not caught.
        return "fd 1 was not open when this process started"
    try:
        print(table)
        # Load-bearing: without it a gone reader would surface at interpreter shutdown.
        sys.stdout.flush()
    except (OSError, UnicodeEncodeError) as e:
        gone = _stdout_reader_is_gone(e)
        sys.stdout = _LostStdout(e)
        return None if gone else str(e)
    return None


def _command_host() -> dict:
    """The host's parts. Each looks this module's name up when it is called."""

    def run_host(client, variants, manifest, cases, options):
        return run(
            client,
            variants,
            manifest,
            cases,
            replays=options["replays"],
            identity_replays=options["identityReplays"],
            identity_only=options["identityOnly"],
            model=options["model"],
            guard=options["guard"],
            on_row=options["onRow"],
        )

    return {
        "prog": "python -m bantamkit.criticreplay",
        "printHelp": lambda text: _write(sys.stdout or sys.stderr, text),
        "printUsage": lambda text: _write(sys.stderr, text),
        "printError": lambda line: print(line, file=sys.stderr),
        "columns": lambda: shutil.get_terminal_size().columns,
        "parseRubric": lambda spec: parse_rubric_arg(spec),
        "loadManifest": lambda path, rubric_name: load_manifest(
            None if path is None else Path(path), rubric_name=rubric_name
        ),
        "loadCases": lambda directory, tasks: load_cases(Path(directory), tasks=tasks),
        "makeClient": lambda base_url, model, timeout: OpenAICompatible(
            base_url=base_url, model=model, timeout=float(timeout)
        ),
        "openRows": _open_rows,
        "run": run_host,
        "summarize": lambda result, sha: summarize(result, sha),
        "writeSummary": _write_summary,
        "formatTable": lambda summary: format_table(summary),
        "printTable": _print_table,
        "exitStatus": lambda result: exit_status(result),
    }


def main(argv: list[str] | None = None) -> None:
    """The CLI. Exits through the contract in `_EXIT_CONTRACT`; see the module comment.

    Side effect for an in-process caller: if writing the table fails, `sys.stdout` is LEFT
    bound to a `_LostStdout`, because the interpreter's final flush runs after this returns.
    `sys.__stdout__` and fd 1 are untouched.
    """
    lf_stdio()  # before the parser: help and usage errors are written during the parse
    with _python_errors():
        status = criticcommand.run_critic_command(
            list(sys.argv[1:] if argv is None else argv), _command_host()
        )
    if status is not None:
        raise SystemExit(status)


if __name__ == "__main__":
    main()
