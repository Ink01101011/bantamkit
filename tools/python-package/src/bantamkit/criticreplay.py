"""Perturbation bar: score one critic over a family of meaning-preserving prompt edits.

RB-P14. A one-cell bar cannot tell a mechanism from a perturbation — deleting a single
semantically null byte from a rubric reproduced an entire pass signature. This module
replays the critic alone, at a pinned seed, over a small declared family of
meaning-preserving edits *to the rubric template*, and reports the pass rate with its
spread, so a rubric edit has to beat the noise band it lives in.

Layer: Measurement. It reads Contract assets (rubrics) and the frozen suite read-only,
calls Transport (`client.py`) and Core (`structured()`), and adds nothing to either.

Two constraints that are not optional (spec §6.1):

- **`CritiqueGate` is bypassed.** Its verdict memo keys on exact prompt bytes, so N
  replays of one point would collapse into one model call and one repeated verdict —
  silently destroying the spread this instrument exists to measure.
- **Requests go through `structured()`.** A hand-built `response_format` request on the
  as-filed rubric scored 9 where the committed replay record has 5. Request
  construction is load-bearing, which is why the reproduction gate comes first.

Not a whole-suite sweeper: its job is validating one change's attribution on a named
cell or a small task set.

**Guard 2 has two readings and this module reports both.** §3.3's shared-token guard
forbids a word "the point adds or removes" from appearing in the cell, and the spec says
that in two sentences which do not agree about what "the point adds or removes" means.
An independent re-derivation from the spec's Test sentence produced one table; this
module's original implementation produced another; the user's ruling (2026-08-12) is
that both are computed, both are named in the artifacts, and neither is declared wrong.
`moved_words` defines them; `guard_union` is what the run acts on when they differ.

**Where the guards live on the public API.** Guards 1, 3 and 4 are properties of a
point, so they run inside `apply_point` — the one public route from a `Point` to a
template — and a consumer who never calls `run()` still gets them. `check=False` is the
documented deliberate bypass. Guard 2 is a property of a (point, CELL) pair, so it
cannot ride along there.

**Start at `guarded_family`.** It is the one call from (variants, points, cells) to
`GuardedReplay` units, each carrying the exact `Rubric` to replay, the cell, the replay
count the bar uses, and guard 2's verdict on that pair under both readings. `unit.replay
(client)` issues it and stamps that verdict onto every `Verdict` it returns, so it puts
the taint on the object the consumer serializes, rather than in a second table they must
join. `run()` is those two calls and nothing else — there is no second derivation of the
family ON THE RUN PATH. (`materialize_manifest` derives it again for the `--manifest`
audit artifact; `_check_materialization` is what keeps the two from drifting.)
`apply_point`, `guard_table` and `replay_verdicts` are the primitives they are built
from, and they stay public because an offline audit needs them; but the guarded route is
now the SHORT one — two public calls against three, from the same starting object, since
`guarded_family` takes a bare `Rubric` as well as a `RubricVariant` — which is the whole
of RB-P23's fix.

RB-P23 is a defence-in-depth hole, not a soundness bug, and this does not make it
impossible: Python has no private functions, so `apply_point` -> hand-assembled `Rubric`
-> `replay_verdicts` still reaches the wire with a tainted pair and nothing recording it.
What changed is the length comparison. That residual is measured, not claimed, by
`test_the_unguarded_route_still_reaches_the_wire_and_is_the_longer_one`, which EXECUTES
both routes from one `Rubric` and counts the module calls each one makes.

#316 J105-PT66: compiled from TypeScript by crabpot; each part is documented in its source under
`runtime-ts/src`: `criticpoints.ts` (the manifest, the points and guard 2's text),
`criticvariants.ts` (`--rubric`), `criticstats.ts` (the decision rule), `criticverdict.ts` (cells
and one replay), `criticrun.ts` (the guarded family and the run), `critictable.ts` (the report and
the exit statuses) and `criticcommand.ts` (the parser and the order of a run).
This module is their Python surface, and the host of the command line: files, streams, the client,
and whether the reader of stdout is gone.

A rubric, a manifest and a task file are read by the pack's YAML reader (`contractdoc.ts`), not by
PyYAML: YAML outside its subset raises `ContractParseError`, a `BantamError` naming the line.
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


# ---- the exit-status contract (§6.2, RB-P24) ----
#
# Five outcomes a CI job has to tell apart. Four of them are meanings this tool
# chooses, and TWO MEANINGS MAY NOT SHARE ONE NUMBER — which is exactly what was
# wrong: a run where guard 2 fired on eight cells exited 0, indistinguishable from a
# clean one, so `--guard error` (which refuses instead of measuring) was the only
# machine-readable verdict there was.
#
#   0  measured, and guard 2 fired on nothing that ran
#   1  DID NOT COMPLETE A MEASUREMENT THAT WAS ATTEMPTED — every `BantamError` path
#      reached from inside `main`'s `try`, `--guard error` included, and every abort
#      in the middle of one. The perturbation-bar spec §6/§11 rest on this family
#      being non-zero. It does NOT promise that nothing was written: the JSONL sink
#      flushes per row on purpose, so a run that dies mid-family (a refused
#      connection on request 40 of 80) exits 1 with rows already on disk. 1 means the
#      run owes you no conclusion, not that it left no trace. Read it as "fix the
#      input or the environment and run it again", and treat any artifact from a 1 as
#      partial. WHAT IS NO LONGER IN HERE (RB-P32): a command line that is malformed
#      on its face. Those left for 2, because they can leave no artifact at all and
#      "treat the artifacts as partial" is not advice a typo can act on.
#   2  THE COMMAND LINE ITSELF IS WRONG, and no run was attempted. Two sources, one
#      number. The number is argparse's and is recorded here as a MEASURED one
#      (`--not-a-flag` exits 2), pinned from a shell by
#      `test_argparses_usage_status_is_measured_not_assumed`, so that the statuses this
#      module does choose cannot silently collide with it. WHICH of this module's own
#      rules report it IS this module's choice, and since RB-P32 the answer is: all of
#      the argument-SHAPE ones and only those, every one of them routed through
#      `parser.error` above `main`'s `try` (`--replays 0`, `--identity-replays 0`,
#      `--rubric` with no `LABEL=`, `--rubric a=git:HEAD`, `--rubric a=X --rubric a=Y`).
#      shape rules (exact set): --identity-replays --replays --rubric
#      THAT LINE IS CHECKED AGAINST THE CODE, not against this paragraph (K4B/I7). The
#      old check compared this block and the epilog for two substrings and joined them
#      with `and`, so renaming `parser.error` here turned it green while the epilog kept
#      a claim that was false. `test_the_usage_status_names_exactly_the_shape_rules_the_
#      code_has` now DERIVES the set — every `parser.error` reachable above `main`'s
#      `try`, and the `--flag` names its messages carry — and requires this roster and
#      the epilog's to be exactly it, with
#      `test_every_shape_rule_flag_is_the_usage_status_in_the_field` measuring each named
#      flag to 2 and each unnamed module rule to 1 from a real shell. A rename changes
#      nothing; adding a shape rule without a field case, or naming a flag here that has
#      no shape rule, is red.
#      WHERE THE LINE IS, AND WHY IT IS NOT "WHOSE RULE IS IT" (RB-P32). A 2 is an
#      argv that is malformed ON ITS FACE: `rubric_arg_shape_problem` resolves no
#      path, opens no file and runs no `git`, so the verdict is a function of the
#      typed string alone. That is what licenses the strong claim a 2 makes — this
#      command can never work on any machine, so nothing ran, nothing was written and
#      re-running it unchanged is guaranteed to fail again. A 1 is an argv that is
#      well formed and names something the world did not supply (`--rubric
#      a=/tmp/gone.yaml`, an empty `--transcripts` directory): the same argv succeeds
#      on the next run once the world changes, and there may be partial artifacts to
#      handle. The line is drawn for the CI job that has to ACT on the number: on a 2
#      a human edits the command line and there is nothing on disk to quarantine; on a
#      1 the artifacts are partial and the input or the environment is what to fix.
#      Three candidate lines were tested against the measured matrix and all three
#      failed as descriptions of the code as it stood: "2 is argparse's, 1 is ours" is
#      circular (`--replays 0` is this module's rule and was already 2); "2 before
#      parsing finishes, 1 after" is false (the `parser.error` call is after
#      `parse_args` returns); "1 needs the world, 2 does not" was false in one
#      direction (`--rubric /tmp/x.yaml` consults nothing and was 1) — and it is that
#      third one that RB-P32 made TRUE by moving the behaviour, rather than by
#      re-describing it.
#      WHAT MOVED, and it is a behaviour change a CI consumer sees. Four cases went
#      from 1 to 2: `--rubric SPEC` with no `LABEL=`, `--rubric =SPEC`, `--rubric
#      LABEL=`, and `--rubric a=git:HEAD` (which did not even reach the handler — it
#      raised an uncaught `ValueError` and gave a raw traceback with the
#      interpreter's 1). Every other case in the matrix kept its number. Measured in a
#      real shell before and after in
#      docs/eval-data/2026-08-13-rbp32-argument-validation-matrix.md and
#      -matrix-after.md.
#      A FIFTH CASE MOVED IN K4B, and the sentence above was FALSE without it (K4's C2):
#      `--rubric a=X --rubric a=Y`. Two labels that collide are decidable from the typed
#      strings alone — no path, no file, no `git` — yet the rule lived in
#      `guarded_family` inside the `try` and reported 1 on an argv the world had
#      supplied everything for. It now goes through `rubric_label_collision_problem` and
#      `parser.error`; `guarded_family` keeps its own copy for in-process callers, whose
#      labels come from a bare `Rubric`'s `name` and are world-dependent, so the two
#      checks agree on the verdict and differ on what they are entitled to look at. It
#      also stopped a measured waste: `--rubric a=git:R:P --rubric a=git:R:P` spent TWO
#      `git show` subprocesses before noticing, and now spends none. Before and after in
#      docs/eval-data/2026-08-13-k4b-c2-duplicate-rubric-label.md.
#   3  measured, WITH violations. Every artifact is written — the JSONL, the summary,
#      the printed table — and the status says the guard fired, never that the run
#      failed. A violating cell (`nav-prod-port` is one) has to stay measurable.
#   4  measured, but AN ARTIFACT COULD NOT BE WRITTEN — today, exactly: the
#      `--summary` file. The measurement completed and the table is still printed;
#      what is missing is the file a later reader would diff. It is a separate
#      number because it used to be an unhandled `OSError`, i.e. a 1, on a run that
#      had already flushed every JSONL row — the refusal status on a run that
#      measured (RB-P24 review, C1). It OUTRANKS 3: "every artifact is written" is
#      the one thing 3 promises, and here it is false. `--violations-exit-zero`
#      cannot suppress it — the hatch is an opt-out from 3 alone.
#   5  measured, but THE REPORT COULD NOT BE RENDERED: the run path's own write to
#      stdout failed for a reason that is NOT the reader going away. fd 1 on a
#      read-only fd (EBADF), fd 1 closed before the process started (`1>&-`, where
#      CPython leaves `sys.stdout` as None and `print` is a silent no-op), a full
#      device (ENOSPC), or a stdout whose CODEC cannot represent the table
#      (`PYTHONIOENCODING=latin-1` or `=ascii`: the GUARD section always carries U+2014
#      and U+00A7, so the write raises `UnicodeEncodeError` — K4B/C1, and until it was
#      fixed that case escaped this arm and reported 1 on a run that measured, which is
#      the RB-P24 defect the PR's own headline claimed to have closed).
#      RB-P31, and it is the SAME shape as 4 one step further out:
#      the measurement completed and every file that could be written is on disk,
#      but the table a reader would have read is not anywhere. It OUTRANKS 4 for
#      4's own reason — each number here outranks the one below it because the
#      lower one's promise is false about this run, and 4's promise, in its own
#      sentence above, is "the table is still printed". `--violations-exit-zero`
#      does not suppress it either.
#      WHY NOT REUSE 4. Two meanings may not share one number (the rule this whole
#      block exists to enforce), and these are two: on a 4 the answer IS in the
#      log and the fix is a writable `--summary` path; on a 5 the answer is NOT in
#      the log and the fix is the caller's stdout. Reusing 4 would have required
#      deleting "the table is still printed" from a number CI jobs already read,
#      which is a larger break of the contract than adding one.
#      WHY NOT DOWNGRADE TO THE EARNED STATUS, the way EPIPE does. EPIPE means
#      NOBODY WAS READING, so the table's absence costs no one anything and 0 is
#      still true. Here the report was wanted and is gone; 0 would say "measured,
#      clean" about a run whose report nobody got.
#
# A CI job writes against these directly: 0 clean, 1 fix the input and re-run (any
# artifacts are partial), 2 fix the command line, 3 the run happened and the GUARD
# section and the `guard_dropped` blocks have to be read before anything is credited,
# 4 the run happened but its summary is not on disk, 5 the run happened but its table
# was never delivered — read the artifacts, not the log. Branch on 0-5; 130 is SIGINT
# and 143 is SIGTERM.
#
# ---- RB-P27, and what replaced a sentence that was wrong (v0.19.0) ----
#
# This comment used to end "a stdout that goes away mid-table is the interpreter's
# number, not one of these — a CI job should branch on this range and treat everything
# else as *did not run to completion*". The first half was true and the second was
# false about the very case the first half named: that run HAD run to completion, every
# JSONL row and the summary were on disk to prove it, and it reported 120 anyway.
#
# COVERED SINCE v0.19.0: the READER GOING AWAY at the run path's own write to
# stdout — the table print, its flush, and the interpreter's shutdown flush behind them.
# THE STATE, NOT ONE OS'S SPELLING OF IT (job 31). Until then this was written as EPIPE
# and keyed on `BrokenPipeError`, which is what POSIX raises and what Windows does NOT:
# there the same dead pipe arrives as a plain `OSError` with `errno == EINVAL` and no
# `winerror`, so the arm was never entered and a clean run reported 5. The question is
# now asked once, by `_stdout_reader_is_gone`, and that function carries the reading.
# If the reader of stdout is gone there, the run reports the status it EARNED (0, 3 or 4)
# and never the interpreter's number. A lost stdout may DOWNGRADE to a number the run
# already had; it may not invent one. Read from a real shell's `$?` for all three earned
# values by `test_closed_pipe_*` in test_criticreplay.py.
#
# ---- RB-P31, and the half of that sentence that was a defect ----
#
# The sentence above used to end "and this is the whole of what is covered". It was, and
# the price was measured across a 45-cell matrix on 2026-08-13
# (docs/eval-data/2026-08-13-rbp31-render-failure-matrix.md): a stdout write that failed
# for ANY OTHER reason escaped `main` on a run that had MEASURED — JSONL rows and summary
# on disk, byte-identical to the same argv with a live reader — and the shell read 120
# below fd 1's `BufferedWriter` and REFUSAL_EXIT above it, and REFUSAL_EXIT at every size
# when fd 1 was closed outright. A run that measured reporting that it refused is the
# RB-P24 defect class, one line from where RB-P24 fixed it.
#
# COVERED NOW: the run path's own write to stdout failing for a reason other than a gone
# reader reports 5 (above), not the interpreter's number and never REFUSAL_EXIT. Three
# things make that arm narrow rather than a bare `except`:
#   - `format_table(summary)` is evaluated OUTSIDE the try. A failure to BUILD the table
#     is a bug in this module and propagates with its traceback; only the WRITE is inside
#     the arm. Pinned by `test_a_non_pipe_failure_around_the_table_print_is_not_downgraded`,
#     which raises from `format_table` and requires both raisers to reach the caller.
#   - the arm catches `OSError` and `UnicodeEncodeError`, not `Exception`, and that pair
#     is a LINE rather than a list: they are the two things about stdout THE CALLER
#     OWNS — the descriptor, and the codec it was wrapped in. Neither is editable from
#     inside this file and on both the measurement is complete. Anything else raised BY
#     THE WRITE is a bug in this module and still propagates: pinned by
#     `test_a_non_oserror_at_the_table_write_is_not_downgraded` (a `RuntimeError`) and by
#     `test_a_non_unicode_valueerror_at_the_table_write_is_not_downgraded` (a bare
#     `ValueError`, the sibling of the class that WAS added, so the widening is pinned
#     exactly where it stops).
#     K4B/C1 IS WHY THE SECOND CLASS IS THERE, and it is worth the sentence: the first
#     version of this arm justified its narrowness on "a non-`OSError` at the write is a
#     bug in THIS MODULE". That generalisation was argued against `RuntimeError` and
#     never tested against the only realistic non-`OSError` a write can raise.
#     `UnicodeEncodeError` at the write is a property of the caller's stdout in exactly
#     the way `EBADF` is a property of the caller's fd, so it belongs on the same side of
#     the line — and with the class missing, `PYTHONIOENCODING=latin-1` was enough to
#     make a run that measured report REFUSAL_EXIT (field-measured at 3981efd: status 1,
#     320 rows and a summary byte-identical to the same argv on a live stdout that
#     earned 3, docs/eval-data/2026-08-13-k4b-c1-stdout-encoding-matrix.md).
#   - the closed-fd 1 case is READ, not caught: `sys.stdout is None` is a state CPython
#     puts the interpreter in before `main` runs, and there is no exception to catch —
#     `print` to a None stdout is a silent no-op and the table is lost with no raise at
#     all. That cell is why "give the print an `except OSError` arm", RB-P31's own filed
#     attack direction, would not have closed it.
#
# The buffering is not the axis of the FIX, but it is why the defect looked like two
# defects: whether the doomed bytes are still INSIDE THE PROCESS when the failure
# surfaces decides whether the interpreter's finalization flush re-fails and overwrites
# the status with 120. Both sides are handled by the same arm and both are pinned, at
# both sizes.
#
# TWO LAYERS DECIDE THAT, AND THIS COMMENT USED TO NAME ONLY THE LOWER ONE. CPython does
# give `sys.stdout` a `BufferedWriter` of `os.fstat(1).st_blksize` bytes — 4096 for a
# regular file, 16384 for a pipe, 65536 for `/dev/null` — but a text `print` reaches it
# through a `TextIOWrapper` that holds everything until its own 8192-unit chunk fires, so
# the point at which bytes actually leave is `max(io.DEFAULT_BUFFER_SIZE, st_blksize + 1)`
# and `st_blksize` alone decides nothing whenever it is below 8192. Measured 2026-08-22,
# macOS/APFS, CPython 3.13: with `st_blksize == 4096`, an 8191-byte text write leaves 0
# bytes on fd 1 before any flush and an 8192-byte one leaves 8192 — crossover 8192, not
# 4097. Behind a pipe (`st_blksize == 16384`) 16384 leaves 0 and 16385 leaves 16385,
# which is what shows `st_blksize` really is the `BufferedWriter` size and really is not
# the crossover. Nothing in this module reads either number; the file that did was the
# test file's own straddle guard, and it now measures the crossover instead.
#
# STILL OUTSIDE THE RANGE, measured 2026-08-13 rather than assumed, because "everything
# outside 0-4 means the run did not complete" is STILL not a true reading. This list is
# OPEN — it is what has been measured, not a proof that nothing else escapes:
#   - `--help` with no reader on stdout leaves the range with a number THIS MODULE DOES
#     NOT CHOOSE, and THE NUMBER IS NOT FIXED — do not branch on a particular one.
#     argparse writes the epilog and exits before `main` reaches the handler, so the
#     handler is not on that path at all; `argparse._print_message` then SWALLOWS the
#     write error (`except (AttributeError, OSError): pass`, CPython 3.10+), so nothing
#     propagates and what the shell reads is decided entirely by what the interpreter's
#     shutdown flush finds in the `BufferedWriter` — the same buffer-size accident this
#     comment names four paragraphs up, applied to this module's own help text. So the
#     number turns on the SIZE OF THE HELP TEXT against a buffer this module does not
#     set. This line used to say "exits 120", and it went false in CI with no behaviour
#     of this module changed, because docstrings added by an unrelated fix grew the
#     epilog past the boundary on one platform (RB-P35, 2026-08-14; both readings and
#     their byte counts are in docs/eval.md, which is where a number that can go stale
#     belongs). What is pinned here is the relation and not the number:
#     `test_help_with_no_reader_on_stdout_is_still_the_interpreters_number` asserts this
#     module reads what a bare interpreter doing exactly what argparse does reads.
#   - a run that WRITES to stderr while stderr has no reader exits 120 — a refusal's
#     `error: …`, the summary-write failure, the `--violations-exit-zero` note. The
#     refusal's own 1 is erased exactly as the table's 3 used to be. A run that writes
#     nothing to stderr is unaffected (nothing to flush; measured, still 3).
# Those two are pinned by nodes that go red if a later change covers them, so they cannot
# go stale silently: `test_help_with_no_reader_on_stdout_is_still_the_interpreters_
# number` and `test_a_refusal_whose_stderr_has_no_reader_leaves_the_range`. NOTHING pins
# the list's exhaustiveness, and it is NOT exhaustive. What RB-P31's fix does NOT reach,
# stated so the next reader does not have to re-derive it:
#   - anything written to stdout OUTSIDE the run path's own table print. `--help` is the
#     measured instance; argparse writes and exits before `main` gets there.
#   - stderr, on BOTH of its axes. Every arm here reports on stderr, so a run whose
#     stderr is gone loses the explanation and the finalization flush of fd 2 takes the
#     status with it — and a stderr whose CODEC cannot encode what is written to it is
#     the same hole one class over. This module's own status messages are ASCII for that
#     reason (K4B/C1), which makes the 4 and 5 reports survive `PYTHONIOENCODING=ascii`;
#     a `BantamError` whose message is not ASCII, on such a stderr, still leaves by
#     traceback. It reports the number the refusal would have reported anyway, so it is a
#     DELIVERY defect and not a status one, and it is filed rather than fixed:
#     docs/eval-data/2026-08-13-k4b-c1-stdout-encoding-matrix.md.
#   - fd 1 pointing at a DIRECTORY. CPython dies in `init_sys_streams` with
#     `IsADirectoryError` before `main` exists, prints `Fatal Python error`, and the
#     shell reads 1 (measured 2026-08-13, K4B/M3). Nothing in this module runs, so
#     nothing here can choose that number; it is recorded so the next reader does not
#     re-file it as a defect of this arm. Pinned by
#     `test_fd_one_on_a_directory_never_reaches_this_module`.
#   - ENOSPC on a real full device was NOT constructed in the field (macOS has no
#     `/dev/full`); it is in the arm by class, and only simulated in-process. On Linux
#     the cell is `... > /dev/full` and it is worth one line there.
#
# So the advice is: branch on 0-5, and read anything else as "this process did not
# choose its own status" — a signal, or a stream this handler does not cover — rather
# than as "the measurement did not happen". The artifacts may still be on disk, and
# under RB-P27's case (a) and RB-P31's whole matrix they demonstrably were.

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

    "One sentence per instance" admits a whole sentence — an instance that IS one
    complete sentence is the easiest thing there is to check at a glance. What it
    forbids is an instance that runs past a boundary into a second sentence.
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

    Measurement *input*, not a Contract asset: no product code path loads it, and
    `test_layers.py`'s golden byte-identity guard over contract strings does not extend
    to it. It lives under `assets/evals/` because that is already where measurement
    input lives (`tasks/`, `fixtures/`), and a test asserts this module is its only
    reader.
    """
    return Path(criticpoints.default_manifest_path(rubric_name))


def load_manifest(path: Path | None = None, rubric_name: str | None = None) -> Manifest:
    with _python_errors():
        return criticpoints.load_manifest(None if path is None else str(path), rubric_name)


def apply_point(point: Point, template: str, *, check: bool = True) -> str | None:
    """Apply one declared, text-anchored transformation to one template.

    Returns the perturbed template, or `None` when the point's anchor is absent from
    this variant (§4.1: `applicable: false`, which paired dropping then handles). Never
    a silent no-op — a transformation that fires and changes nothing is an error, not a
    point, and so is an anchor that matches in more places than it claims.

    **Guards 1, 3 and 4 run here** (`check=True`, the default). They are properties of
    the POINT, not of any cell, so they ride with the transformation itself rather than
    living only inside `run()`. This is the public route from a `Point` to a template,
    so a library consumer with a hand-rolled manifest gets them without knowing they
    exist — the case `3420384` claimed to close for `--manifest` and left open here.

    Guard 2 cannot ride along: it is a property of a (point, CELL) pair and this
    function never sees a cell.

    **A PRIMITIVE, not the route to a replay.** `guarded_family` is what a consumer
    scoring a family should call — it is built from this function and returns templates
    already paired with guard 2's verdict on each cell. Reaching a request from here
    instead means assembling the `Rubric` by hand and getting no guard 2 at all, which is
    RB-P23's residual: possible, and now the longer of the two routes — three public
    calls (`apply_point`, `Rubric`, `replay_verdicts`) against the guarded route's two
    (`guarded_family`, `unit.replay`), from the same starting `Rubric`.

    `check=False` is the deliberate bypass, and it is deliberate on purpose: a guard
    nobody can turn off is a guard people route around. `_variant_family` uses it so it
    can raise a message naming the variant as well as the point.
    """
    return criticpoints.apply_point(point, template, check)


def whole_text_moved_words(base: str, perturbed: str) -> list[str]:
    """Reading 1 of "the words this point moves": base vs perturbed TEMPLATE word sets.

    This is §3.3's operative Test sentence read literally — "the symmetric difference of
    the base and perturbed word sets must be disjoint from the task prompt's word set" —
    and it is what an independent reviewer, forbidden from reading this module, derived
    from the spec alone. A word the edit drops from one clause but that still occurs
    elsewhere in the template has not moved out of the critic's input, so this reading
    does not count it.
    """
    return criticpoints.whole_text_moved_words(base, perturbed)


def substitution_pair_moved_words(point: Point) -> list[str]:
    """Reading 2: the symmetric difference of the point's own `from`/`to` strings.

    This is what §3.3 step 4 ("each P point is expressed as a literal `from` -> `to`
    substitution pair") and the manifest's own P2 justification prose imply: the
    instance is the pair, so the words the instance moves are the pair's. It is blind to
    anything that is not a `replace` op, and to a substitution landing inside a word.
    """
    return criticpoints.substitution_pair_moved_words(point)


def moved_words(point: Point, base: str, perturbed: str) -> dict[str, list[str]]:
    """Both readings of §3.3 guard 2's "added or removed word", by name.

    The user's ruling (2026-08-12) after the two readings were found to disagree on
    `P2-asks-requests`: **compute both, report both, declare neither wrong.** The spec
    supports each in a different sentence and they answer different questions —
    whole-text asks what changed in the bytes the critic reads, substitution-pair asks
    what the author declared they were changing. Neither is a superset of the other in
    general: substitution-pair sees a word the edit removes from one clause that
    survives elsewhere; whole-text sees an edit that lands inside a word, and any point
    whose op is not `replace`.
    """
    return dict(criticpoints.moved_words(point, base, perturbed))


def guard_union(readings: dict[str, list[str]]) -> list[str]:
    """The decision rule when the readings disagree: taint if EITHER flags (§3.3 g2).

    Under-detection is the direction this guard exists to prevent — a tainted point that
    reads clean is RB-P4's mechanism scoring itself — so the union is the conservative
    choice, and the cost of a false taint is bounded: `pass_rate` still reports the full
    family, only the *attribution* claim has to survive dropping the point.
    """
    return criticpoints.guard_union(readings)


def shared_token_violations(
    point: Point, text: str, base: str, perturbed: str | None = None
) -> dict[str, list[str]]:
    """§3.3 step 3, guard 2, against one text — both readings, keyed by name.

    RB-P4's measured mechanism was literal matching against a token copied from the task
    prompt, so a paraphrase that changes the shared-token surface is changing the
    mechanism under test.

    The primitive. It takes one text so the offline tables over all 22 frozen task
    prompts can be pinned against it directly; `cell_guard_violations` is what the run
    path calls, because the guard the spec writes is about the whole cell.
    """
    return dict(criticpoints.shared_token_violations(point, text, base, perturbed))


def point_admissibility_violations(point: Point, base: str, perturbed: str) -> list[str]:
    """§3.3 step 3, guards 1, 3 and 4: what makes a point inadmissible on ANY cell.

    Unlike guard 2 these need no cell, so they cannot be drop-and-report: a point that
    moves a band digit is not meaning-preserving anywhere, and a run has nothing to
    salvage from it. `_variant_family` raises on them, before any request.

    Guard 3's keyword list has lived in this module since the bar shipped and was read
    only by an offline test over the three committed variants — the same
    defined-but-uncalled shape as guard 2. Guards 1 and 4 had no definition here at all.

    Guards 3 and 4 were both written from the spec with no measured defect behind them,
    and once they could abort a run they aborted it on legitimate input. Guard 4 was
    INVERTED on the real template: it flagged `". "` and a trailing `.`, so an anchor
    that is exactly one complete sentence raised, while an anchor spanning two sentences
    joined by a newline — which is how the hard-wrapped template joins them — passed.
    Guard 3 counted substrings, so `itself` -> `everything` "moved" the keyword `every`,
    and reordering `ONLY` inside the instance moved nothing. See `_spans_a_sentence_
    boundary` and `_keyword_positions`.
    """
    return criticpoints.point_admissibility_violations(point, base, perturbed)


def cell_guard_violations(
    point: Point, case: Case, base: str, perturbed: str | None = None
) -> dict[str, list[str]]:
    """The same guard against a whole cell: §3.3's `{task}` **or** `{output}`.

    Checking `{task}` alone is how this guard was under-implemented; the spec names both
    surfaces, and a run holds both. Measured on the committed M1 transcripts the
    `{output}` half adds nothing today (zero extra violations over 20 cells), which is
    the point: a guard is not allowed to be right only by luck.
    """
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
    """What is malformed about one `--rubric` value ON ITS FACE, or `None` if nothing is.

    THE WHOLE POINT IS WHAT THIS FUNCTION MAY NOT DO (RB-P32). It resolves no path,
    opens no file and runs no `git`: its answer is a function of the string the user
    typed and of nothing else. That is what makes it safe to run above `main`'s `try`
    and report through `parser.error`, i.e. as a `USAGE_EXIT` — a verdict of "this argv
    can never work on any machine", which is a claim only a check that consulted no
    machine is entitled to make. A rule that needs the filesystem (is the rubric
    there? is it a rubric?) belongs in `parse_rubric_arg` below and is a
    `REFUSAL_EXIT`, because the same argv works on the next run once the world changes.

    Split out of `parse_rubric_arg` rather than duplicated, so the CLI and an
    in-process caller cannot drift on what "malformed" means.
    """
    return criticvariants.rubric_arg_shape_problem(arg)


def rubric_label_collision_problem(specs: list[str]) -> str | None:
    """What is malformed about a SET of `--rubric` values on its face, or `None`.

    THE SAME RULE `guarded_family` ENFORCES, DECIDED ONE LAYER EARLIER AND FROM LESS
    (K4's C2). Two `--rubric` values that share a LABEL collide on every machine: a
    label is the text left of the first `=` in the string the user typed, so the
    collision is a function of the argv and of nothing else — no path resolved, no file
    opened, no `git` run. That makes it an argument-SHAPE rule under RB-P32's own
    definition, and until K4B it was the one shape rule that did not behave like one:
    it was refused by `guarded_family` INSIDE `main`'s `try` and reported
    `REFUSAL_EXIT`, which falsified, verbatim, the `#   2` block's "all of the
    argument-SHAPE ones and only those" and its "a `1` is an argv that names something
    the world did not supply" — here the world supplied everything. Measured at 3981efd
    from a real shell: status 1, 0 bytes on stdout
    (docs/eval-data/2026-08-13-k4b-c2-duplicate-rubric-label.md).

    WHY THE `guarded_family` CHECK STAYS WHERE IT IS, rather than moving here. It is not
    this check on this input. An in-process caller may pass a bare `Rubric`, whose label
    is its `name` and therefore comes from a file on disk — world-dependent, undecidable
    from any argv, and a `PerturbationError` inside the run is the right answer for it.
    This one is decidable from the typed strings, so the CLI answers it before it spends
    anything, and the two checks agree on the verdict while disagreeing on what they are
    allowed to look at.

    IT ALSO STOPS THE MODULE PAYING TO LEARN IT. `--rubric a=git:R:P --rubric a=git:R:P`
    spent TWO `git show` subprocesses in `parse_rubric_arg` before `guarded_family`
    noticed the duplicate (measured, same artifact; zero after). That is exactly the
    cost the `git:` shape check above exists to avoid, and it was being paid one flag
    over.
    """
    return criticvariants.rubric_label_collision_problem(specs)


def parse_rubric_arg(arg: str) -> RubricVariant:
    """`LABEL=SPEC`, where SPEC is a path, `git:<ref>:<path>`, or a `derive:` rule.

    The git form exists because the acceptance test needs rubrics that live only in
    history. `load_rubric` is name-only and has no path hook, so the parsed `Rubric` is
    passed around as an instance.

    THE RECORDED REF IS THE WHOLE SPEC, NOT A PIECE OF IT (RB-P17, 2026-08-14). The git
    branch used to record `source = ref`, so a row said `d2f78b7` — a commit and not a
    file. Two rubrics in one commit were indistinguishable in the record, and
    `rubric_sha256` could not be re-derived from the row without knowing which path to
    ask `git show` for. `RubricVariant.spec` held the answer and never reached a row.
    Every branch now records the string a second reader can hand back to this function.

    THE `derive:` FORM: `derive:<manifest-path>:<rule-id>:git:<ref>:<path>`.

    A perturbed variant is a rule applied to a committed ref, and until now it was not
    expressible as one. `B-nonewline` — the null control the whole RB-P14 finding turns
    on — is `A-asfiled`'s template minus its single trailing newline, which is exactly
    the frozen manifest's `W1-trailing-newline` point; with no way to say that, it was
    materialized to a scratch file and two committed summaries record an absolute
    `/private/tmp` path as its provenance. Written in this form the null control is::

        --rubric B-nonewline=derive:assets/evals/perturbations/task-completion.yaml\
:W1-trailing-newline:git:d2f78b7:assets/rubrics/task-completion.yaml

    WHY THE MANIFEST IS IN THE STRING, and not left implicit. The filing proposed
    `derive:<label>:<rule-id>` — `derive:A-asfiled:W1-trailing-newline`. That resolves
    only from the argv that also defined `A-asfiled`, and it names the manifest nowhere,
    so a row carrying it is a pointer into a process that has exited: the same failure as
    a pointer into a directory that has been cleaned, one indirection along. Every
    segment here is repo-relative or a git ref, so a reader who has ONLY this repository
    and one row can recover the exact bytes the critic read — read the manifest at that
    path, take the point with that id, `git show` that ref and path, apply. No argv, no
    machine, no `/private/tmp`. `manifest_sha256` is already on every row, so the reader
    can also tell whether the manifest they just read is the one the run used.

    Ordering is manifest, then rule, then base, because the base is the only segment that
    is SUPPOSED to contain a `:` — three splits and the remainder is the base spec, with
    no escaping. CORRECTED (W5): "the only segment that contains a `:`" was a statement
    about the grammar mistaken for one about the input. A Windows drive letter puts a
    colon in the manifest segment, and the split then shifts every segment one along. The
    form stays unrepresentable — refs are repo-relative by design and a drive letter is
    not — but `rubric_arg_shape_problem` now judges that shape before the split, so it is
    refused as the absolute path it is rather than as a malformed base.

    NO SILENT NO-OP, AND NO CYCLE. A rule whose anchor is absent from the base raises
    rather than returning the base unchanged: `W1-trailing-newline` on a template that
    has no trailing newline (`B-nonewline` itself — it is the rule's fixed point) names
    no variant, and a variant that is silently its own base is RB-P17's defect one level
    in. The base must be a `git:` spec, which makes a derive-of-a-derive unrepresentable
    on its face, so no load order can cycle and no resolution can recurse.

    The CLI has already rejected a malformed `arg` through `parser.error` before this
    runs (RB-P32); the same check is re-raised here as a `PerturbationError` for
    in-process callers, so that every malformed `--rubric` raises ONE kind of error
    rather than some of them escaping as `ValueError`.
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
    """One cell per (task, repeat), fed from P8 transcripts rather than hand-copied strings.

    That is what makes "byte-identical answer" true by construction instead of by
    assertion. The task *prompt* is loaded read-only from the frozen suite; a
    transcript that carries no answer is skipped, and two transcripts that disagree
    about one cell are a hard error rather than a coin toss.
    """
    with _python_errors():
        return criticverdict.load_cases(
            str(Path(transcripts_dir)),
            list(tasks) if tasks else None,
            str(tasks_dir) if tasks_dir else None,
        )


def render_prompt(template: str, case: Case) -> str:
    """The critic's literal input: the template, then `{task}`/`{output}` interpolated.

    Perturbation runs on the template only and interpolation happens afterwards from
    read-only sources, which is what makes the frozen-suite invariant mechanical: a
    perturbation cannot reach `{task}` or `{output}`.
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
    # §3.3 guard 2's verdict for the (point, cell) this replay came from. EMPTY when the
    # replay was issued through `replay_verdicts` directly, which holds a `Rubric` and a
    # `Case` and cannot re-derive which point produced the template — blank, not clean.
    # `GuardedReplay.replay` fills them, so the taint is on the object the consumer
    # serializes, rather than in a second table they must join.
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

    ONE NAME, TWO ARITIES — MEASURED 2026-08-14 over the whole committed record, not
    asserted. 1280 occurrences across 12 artifacts carry a `str`; 30 occurrences in
    `2026-08-11-sa3-14b-nav-prod-port-critic-replay.json` carry a `list`. A reader diffing
    the two families with `==` gets `False` from the TYPE before the hash is ever compared,
    which is RB-P18's own defect one level below the recipe.

    THE LIST IS NOT A TYPO, AND FLATTENING IT WOULD DESTROY EVIDENCE. The two writers
    record different UNITS. A bar row is one replay, so its field is one sha. An SA3 entry
    is one CELL, and its field is the SET of distinct shas observed across that cell's
    processes — the cardinality is itself the claim, stated in that file's own
    `how_to_reproduce`: "every cell here shows exactly one payload sha across its
    processes, so any score spread is the server's, not the prompt's". Measured: all 30
    lists have length 1, so all 30 cells make that claim and none of them fails it. A
    reader who took `[0]` would silently discard a claim that a two-element list would
    have falsified.

    So this returns a TUPLE and preserves cardinality: comparison between records is
    between sets of shas, never between a `str` and a `list`. What it does NOT do is
    rewrite anything — the committed bytes keep their shapes; this is the reader supplying
    a defined reading, exactly as `_rows_as_replay_rows` supplies an absent column.

    IT IS IN `__all__`, AND THAT WAS A REPAIR (L5's M1, fixed 2026-08-14 by L7). It
    shipped outside the export list while `docs/eval.md` presented it as RB-P18's remedy
    for a reader who has the JSONL and not this tree — i.e. the whole audience of this
    function is out-of-tree, and the published surface did not name it. `guard_table` has
    carried `assert "guard_table" in criticreplay.__all__` since it shipped for the same
    reason; this one had nothing, so nothing would have gone red if it were dropped.
    Ledger `N14`.
    """
    return tuple(criticverdict.payload_shas_recorded(value))


def _payload_shas(
    model: str, seed: int | None, messages: list[Message], response_format
) -> tuple[str, str]:
    """The wire body's shas, assembled the way `OpenAICompatible.chat` assembles it.

    Returns `(payload_sha256, payload_canonical_sha256)` — ONE dict, TWO serializations,
    and the pair is the whole of RB-P18's fix.

    Recorded beside `prompt_sha256` because they answer different questions: the prompt
    sha proves which text the critic read, the payload shas prove the whole request —
    seed and `response_format` included — was the one intended. `e57f1a6` changes the
    rubric *schema*, so two variants can differ in what goes on the wire as
    `response_format` and not only in prose.

    WHY `sort_keys` AND NOT SOME OTHER CANONICALISATION. RB-P18 was filed saying two
    recipes "serialize different dicts" under one field name. Re-measured on all six
    committed (variant, seed) cells: they do not. They serialize the IDENTICAL dict, and
    the entire cross-record incomparability is that the scratchpad writer passed
    `sort_keys=True` and this one did not. `sort_keys` is therefore not a canonicalisation
    chosen for taste — it is the one that (1) removes the measured difference, being the
    only key-order-independent form of the same call, and (2) is ALREADY A COMMITTED VALUE:
    the second column reproduces SA3's frozen `payload_sha256` bit for bit, so the fix
    reaches BACKWARD into the frozen record rather than only forward. Any other order-
    independent recipe (`ensure_ascii=True`, different `separators`) would be equally
    order-free and would match nothing that is already written down, leaving SA3's 30 rows
    exactly as uninterpretable as they are today.

    WHY THE FIRST COLUMN IS UNTOUCHED, in name, recipe and value. 1280 committed
    occurrences mean the insertion-order recipe, and a field that changes meaning under a
    fixed name is RB-P18's own defect — the same argument that made
    `rubric_template_sha256` a second column beside `rubric_sha256` rather than a
    redefinition of it. This is also why the fix is NOT the one RB-P18 filed: "version the
    field name so two recipes cannot share one" would make permanent, in the schema, a
    difference that canonicalisation removes.
    """
    return tuple(criticverdict.payload_shas(model, seed, messages, response_format))


def _payload_sha(model: str, seed: int | None, messages: list[Message], response_format) -> str:
    """The recorded `payload_sha256`, unchanged in name, in recipe and in value.

    Kept as its own entry point because it is the recipe 1280 committed rows were written
    under and because `docs/eval-data/2026-08-13-rbp16-rbp17-rbp18-survey.py`, which is
    committed evidence and therefore never edited, imports it by this name.
    """
    return _payload_shas(model, seed, messages, response_format)[0]


def replay_verdicts(
    client: ModelClient, rubric: Rubric, case: Case, replays: int = 1
) -> list[Verdict]:
    """Re-issue one pinned critic request `replays` times and keep every verdict.

    `CritiqueGate` is deliberately not involved. Its memo keys on exact prompt bytes and
    would return one bought verdict N times, which is the one thing this instrument must
    never do. `structured()` is, because request construction is load-bearing.

    **A PRIMITIVE, not the route to a family.** It holds a `Rubric` and a `Case` and
    cannot re-derive which point produced the template, so guard 2 cannot live here and
    threading a `Point` in would add a parameter this function does not use. The
    `Verdict`s it returns therefore carry EMPTY `guard_violations` — blank, not clean.
    Call `GuardedReplay.replay` from `guarded_family` instead: same request, same count,
    and the pair's verdict stamped on every one of them.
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
    # §3.3 guard 2's verdict for THIS (point, cell): the shared words, or empty. The row
    # is the artifact a later reader has; a violation that lives only in prose is how
    # this one got under-reported twice. `guard_violations` is the decision the run acts
    # on — the union of the two readings — and `guard_readings` carries each reading
    # under its own name, because the readings disagree and neither is wrong.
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

    The unit `guarded_family` hands back. It carries the perturbed `Rubric` ready for
    `replay_verdicts`, the cell, the replay count the bar uses for this point's class,
    and the shared-token verdict for this pair — the union the decision rule acts on, and
    each reading under its own name.

    The verdict is on the object that carries the rubric ON PURPOSE. A shape that handed
    back templates and a separate guard table would close nothing: the consumer can
    ignore half of it and never know. Here the verdict is in hand before the rubric is.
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

    **RB-P23's fix, and it is a length claim, not an impossibility claim.** Before this
    existed, the shortest route a consumer could assemble from the public API was
    `apply_point` -> hand-built `Rubric` -> `replay_verdicts`, which touches guard 2
    nowhere; getting the guard meant knowing that a SECOND call, `guard_table`, exists
    and joining its table to the (point, cell) key by hand. The unguarded route was the
    short one. Now the guarded route is: this call, then `unit.replay(client)`. The
    unguarded route still works — a consumer can always hand-roll around any API in a
    language without private functions — and that residual is measured by a test rather
    than argued away.

    **`variants` takes `RubricVariant` OR a bare `Rubric`** (`_as_variant` normalizes,
    and documents what the derived `label`/`ref`/`sha256` mean). That is what makes the
    length claim true for the consumer RB-P23 is about rather than only for the CLI: a
    consumer holding a `Rubric` used to owe a `RubricVariant` construction the unguarded
    route never charged, which made the two routes the same length from an equal start.

    Everything a run decides before it spends anything happens here, in the order it
    happened in `run()`: the mode and threshold preconditions, then guard 2 over every
    (point, cell) — which in `error` mode refuses HERE, so no unit is ever handed out —
    then per-variant family construction, which is where the `dropped` bookkeeping and
    guards 1/3/4, the collision check and the materialization check live.

    **The materialization cost of the per-(variant, point, cell) shape.** `units` is
    cells x points x variants objects, where a templates-plus-table shape would be
    points x variants. The `Rubric` each unit carries is shared by reference across
    cells, so what is actually materialized per cell is one small dataclass holding
    references — pinned by
    `test_the_constructor_materializes_one_rubric_per_variant_point_not_per_cell`. That
    is the trade the filing asked to be chosen explicitly, and it is chosen: a consumer
    who has the rubric necessarily has the verdict.

    `identity_only` (RB-P15's standing check) is a family SELECTION, not a special case:
    the identity point moves no words, so its units come back with empty verdicts and
    replay exactly as any other unit does. Nothing here refuses to score without a point.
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

    ONE DERIVATION, NOT TWO THAT AGREE. The family, the guard tables and the replay
    counts are whatever the constructor said they are; this function re-derives none of
    them, so a consumer calling `guarded_family` gets the run's own answer rather than a
    parallel implementation that happens to agree with it. RB-P19's transferable finding
    is that a check inheriting the method of the thing it checks is not a check of it,
    and the same logic makes a parallel path worthless as corroboration.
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

    **A PRIMITIVE of `guarded_family`, and the offline audit route.** It stays public
    because a reader auditing which pairs are tainted wants the table alone, without
    materializing a family; but a consumer who is going to REPLAY should call
    `guarded_family`, which calls this and hands the verdicts back already attached to
    the rubrics they belong to. Guard 2 is a property of a (point, cell) pair, so unlike
    guards 1/3/4 it cannot ride inside `apply_point`, which never sees a cell.

    `templates` maps variant label to that variant's BASE template. The whole-text
    reading is a function of the template, so it is computed per variant and unioned:
    a word that moves on one variant under comparison is a word that moves.

    Returns `{(task, repeat): {point id: {reading: shared words}}}`, carrying only the
    (cell, point) pairs at least one reading flags. `guard_union` collapses a value to
    the decision the run acts on.

    **`warn` is the default, and a hard error is the wrong default.** Eight of the
    twenty M1-screened cells violate this guard, `nav-prod-port` — the canonical cell of
    this whole line of work — among them, and two of the twelve committed anchor cells.
    A run that aborts on a violation makes those cells unrunnable, which is a regression
    dressed as a stricter guard: the status quo at least produced measurements.

    What the status quo failed to do was make the violation impossible to miss, so that
    is what is enforced instead. The violating point still runs; every row it produces
    carries the shared words; the summary reports the family recomputed without it; and
    attribution is credited only if the separation survives dropping it (`_compare`).
    `error` is available for callers who want the strict reading, and it refuses here,
    before any spend.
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

    THE ONE DEFINITION. `_family_stats` counts this list and `_effect` intersects two of
    them, so the pass rate a cell reports and the point-level disagreement it reports
    cannot drift apart. RB-P19's transferable finding is that a second derivation which
    happens to agree corroborates nothing — so there is not a second one.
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

    Guard dropping is a second, cell-scoped drop on top of paired dropping, and it gates
    attribution: a separation carried by a point that shares a token with the cell is
    RB-P4's measured mechanism, not evidence about the edit. So `attributable` now
    requires the separation to survive removing the tainted points. It never removes a
    cell from the run — when everything is tainted, `guard_verdict` is `undefined` and
    nothing is credited, which is the honest answer, not an abort.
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
    """The effect size that travels with the verdict (RB-P16). It DECIDES NOTHING.

    ## Why this shape, argued against the measured band

    The band this has to render is not hypothetical. Every §7 comparison this project has
    ever committed — 12, over 2 runs, surveyed 2026-08-13 in
    `docs/eval-data/2026-08-13-rbp16-rbp17-rbp18-survey.md` and re-derived from the rows
    again on 2026-08-14 — is:

        |Δrate|  0.2727 0.2727 0.3333 0.3636 0.3636 0.4545 0.4545 0.6364 0.6364 0.6667 0.8333
        |Δn|          3      3      4      4      4      5      5      7      7      8     10

    plus one exact tie. Eleven of the twelve read `inconclusive`. The worst — `A-asfiled`
    1/12 vs `C-attempted` 11/12, ten of twelve points flipped, **one point short of
    `0/F` versus `F/F` on each side** — wears the same word as the mildest, 7/11 vs 10/11.
    So the requirement is exact: 0.2727 and 0.8333 must be tellable **at a glance**.

    Four fields, each earning its place against that band:

    - **`delta_passed` / `delta_rate`, signed `a - b`.** The sign convention is the
      committed survey's, so its signed columns and this block are directly comparable.
      `delta_rate` is the at-a-glance number: no two DISTINCT values in the band above
      collide at the 3 decimals `format_table` prints (0.273 / 0.333 / 0.364 / 0.455 /
      0.636 / 0.667 / 0.833). `format_table` additionally renders |`delta_rate`| as a
      10-cell bar, because the eye compares LENGTHS faster than it compares decimals and
      the whole complaint is that a reader could not tell these apart while skimming.
    - **`points_from_separation` = `F - |Δn|`.** Distance to the only thing §7 rule 1
      credits. This is derived from the rule itself and invents no threshold —
      deliberately: a banding vocabulary (`large`/`small`) would be a new grade with new
      cut points, and an instrument that grades evidence may not quietly re-grade its
      own. The worst committed cell reads 2; the mildest reads 8.
    - **`disagreeing_points` with `a_only` / `b_only`.** This is what makes the tie word
      honest and is the field `delta_*` cannot supply. At Δn = 0 the difference is 0 and
      the two families can still disagree — measured on the one committed
      `indistinguishable` cell, they disagree on 2 of 11 points. Reported by NAME so the
      claim is checkable point by point rather than re-derived by the reader.

    ## What this deliberately does not do

    It does not touch `attributable`, and no field of it is read by any decision. §7's
    rules 1-3 decide exactly what they decided before this function existed; moving
    attribution would move a committed finding by moving the ruler and needs its own
    argued case. Rule 1 has decided all 12 committed cells, so rules 2 and 3 have never
    been reached — a reporting change is the only lever here that touches every cell.
    """
    return criticstats.effect_of(a, b, _map(rows_a.items()), _map(rows_b.items()), family)


def _directional(cells: list[dict]) -> list[dict]:
    """The cross-cell statement §7 never made: does one pair point one way on every cell?

    **REPORT ONLY. Nothing here is read by `attributable` or by any verdict.** That is not
    caution, it is the measurement: RB-P16's filing proposes requiring the sign to agree
    across cells before an `inconclusive` may be called directional, and **no committed
    cell exercises that rule.** Surveyed over the entire committed §7 record on
    2026-08-13 and re-derived here: every `inconclusive` cell has sign −1, there is no run
    in which two cells of one pair point in opposite directions, and the only non-negative
    sign anywhere is the exact tie that already reads `indistinguishable`. Shipping it as
    a gate would be shipping a rule with zero instances behind it, which would change
    nothing on any cell while looking like it had been tested. So it is shipped as a
    sentence a reader can check, and `conflicting` is the field that would go true first.

    A tie ABSTAINS rather than breaking agreement: sign 0 is "this cell says nothing about
    direction", which is exactly what an equal pass count means. `directional` therefore
    requires agreement AND at least one cell that actually pointed.
    """
    return criticstats.directional(cells)


def format_table(summary: dict) -> str:
    return critictable.format_table(summary)


def exit_status(result: RunResult) -> int:
    """The status a run that MEASURED something leaves behind: 0, or `GUARD_VIOLATION_EXIT`.

    **What counts, and it is the rows.** Guard 2's union is non-empty on a (point, cell)
    pair the run ACTUALLY REPLAYED. Every row carries that pair's verdict already
    (`GuardedReplay.replay` stamps it), so this reads the run's own answer rather than
    re-deriving one beside it — RB-P19's finding is that a second derivation which
    happens to agree corroborates nothing.

    Three consequences, each deliberate:

    - **A point dropped from every variant's family does not count.** `guard_table` runs
      over every selected point, before `_variant_family` drops the ones whose anchor is
      absent, and the substitution-pair reading is a function of the point's own
      `from`/`to` pair — so `result.guard` can flag a point that reached no request and
      entered no statistic. Statusing on that table would be a verdict about a pair that
      never ran. It is still in the summary, and the drop is still in `dropped_rules`.
    - **`--identity-only` is always 0.** The identity point moves no words and cannot
      violate; RB-P15's standing check keeps the status it has always had.
    - **A violation on a variant whose rows were all dropped does not count for the
      status, but a violation on any variant that DID replay the pair does.** The union
      is across variants exactly as `guard_table` computes it.

    This is a statement about the GUARD FIRING, not about whether the conclusion survived
    dropping the point. Whether the separation holds on the guard-clean family is
    `_compare`'s `guard_verdict`/`attributable`, it is already in the summary, and it is
    not re-decided here: a run whose attribution survives its violations still fired the
    guard, and a reader who is told otherwise by an exit code learns the wrong thing.
    """
    return critictable.exit_status(_compiled_result(result))


# ---- CLI (§6.2) ----

_EXIT_CONTRACT = critictable.EXIT_CONTRACT


_EINVAL_MEANS_LOST_READER = os.name == "nt"
"""Does `EINVAL` from a write to stdout mean the READER of stdout is gone?

On Windows it does, and the reason is a MAPPING, not a state. The CRT's `_write()`
calls `WriteFile`; when that fails it runs the Win32 error through `_dosmaperr`, whose
table has no entry for `ERROR_BROKEN_PIPE` (109) or `ERROR_NO_DATA` (232) - the two
errors a write to a pipe with no reader produces - so both reach Python as a plain
`OSError` with `errno == EINVAL` and NO `winerror`, and the `except BrokenPipeError`
clause this module used to key on was never entered.

MEASURED, windows-latest 3.11 and 3.12, CI run 32555258828 (job 31): a clean run whose
stdout was a pipe with no reader reported `5` instead of the `0` it earned, with
`error: measured, but the report could not be rendered on stdout: [Errno 22] Invalid
argument` on stderr. That the prefix is `[Errno 22]` and not `[WinError ...]` is itself
the evidence that no `winerror` came with it: the SAME log renders a `winerror`-carrying
`OSError` two nodes later as `[WinError 183] Cannot create a file when that file already
exists`. A `winerror` that DOES survive needs no clause here - CPython maps both 109 and
232 to `EPIPE` in `PC/errmap.h`, so such an `OSError` arrives already a
`BrokenPipeError`.

WHY A PLATFORM CONSTANT AND NOT A BARE `errno` TEST, which is the narrower thing to do
and is done here anyway. `EINVAL` is Windows' CATCH-ALL for Win32 errors its table does
not name, so it carries this meaning only on the platform whose CRT put it there. On
POSIX a write's `EINVAL` says nothing about a reader, and reading it as one would let
this module report a clean `0` for a report that a waiting reader never got - the exact
invention the arm below is forbidden to make (`a lost stdout may DOWNGRADE to a number
the run already had; it may never invent one`).

So the platform FACT and the RULE are split, and the seam is here on purpose: the fact
is this constant, which no non-Windows runner can exercise and which therefore measures
nothing off Windows; the rule is `_stdout_reader_is_gone`, which
`test_einval_is_a_lost_reader_only_where_the_c_runtime_says_so` exercises in BOTH
directions on any platform. What is still NOT measured anywhere but a Windows runner is
this line's own `os.name == "nt"`.
"""


def _stdout_reader_is_gone(e: BaseException) -> bool:
    """Was `e`, raised by the run path's write to stdout, THE READER GOING AWAY?

    The state, not one OS's spelling of it. Two arms hang off this answer and they
    report different numbers on purpose (see `_EXIT_CONTRACT`): a gone reader downgrades
    to the status the run EARNED, because nothing was owed to anyone; anything else is
    `RENDER_FAILURE_EXIT`, because the report was wanted and is lost.

    It stays a PREDICATE over the errno rather than a wider `except`: `ENOSPC`, `EBADF`
    and `UnicodeEncodeError` must keep falling through to `RENDER_FAILURE_EXIT`, and they
    do - `test_an_enospc_failure_at_the_table_write_reports_the_render_failure_status`
    and `test_a_lost_stdout_raises_on_the_next_write_instead_of_swallowing_it` go red if
    this ever answers True for them.
    """
    if isinstance(e, BrokenPipeError):
        return True  # POSIX EPIPE, and any Windows error CPython already mapped to it
    return _EINVAL_MEANS_LOST_READER and isinstance(e, OSError) and e.errno == errno.EINVAL


class _LostStdout:
    """What `sys.stdout` becomes once the run path's write to it has failed.

    ONE recovery for both arms, and it replaces the `os.dup2(devnull, 1)` that v0.19.0
    used. The job is exactly one thing: make CPython's finalization flush succeed. That
    flush runs AFTER `main` has returned and after `SystemExit` has chosen its number, it
    calls `sys.stdout.flush()` on whatever `sys.stdout` is bound to at that moment, and
    if it raises, the interpreter throws the chosen status away and exits 120. Below fd
    1's `BufferedWriter` the doomed bytes are still in the buffer when we get here, so
    that re-failure is not hypothetical - it is what the whole 120 half of RB-P31's
    matrix is. Rebinding `sys.stdout` to this object gives the flush nothing to fail on.

    Three properties the `dup2` recipe did not have, and each is a filed defect closed:

    - **It needs no file descriptor.** `os.open(os.devnull)` inside the handler can
      itself fail, and RB-P31 filed that as its second route: the recovery raising
      `OSError` out of the arm lands the run on REFUSAL_EXIT, which is the very thing
      the arm exists to prevent. There is no `os.open` here, so the route is gone rather
      than caught. (K1 could not construct EMFILE from outside the process and said so;
      the answer to a route that cannot be measured is to remove it, not to argue it is
      rare.)
    - **It does not touch fd 1.** RB-P33: the `dup2` pointed this process's fd 1 at the
      null device permanently, so every later write - including a child process's, which
      inherits fd 1 - silently succeeded into nothing. fd 1 is left exactly as found.
    - **It raises rather than lies.** RB-P33's own words: silence is the one option not
      available. A caller that writes to `sys.stdout` after `main` returns gets the
      original failure re-raised, which is true: that stream really is broken.

    `flush` and `close` are no-ops because the bytes are already lost and re-attempting
    the write is what this exists to stop.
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
    """Write the table and flush it. None when it was delivered or nobody was reading; else why it
    could not be rendered. The two classes caught are what the CALLER owns about stdout: the
    descriptor (`OSError`) and the codec it is wrapped in (`UnicodeEncodeError`). Anything else
    raised by the write is a bug here and propagates.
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

    ONE SIDE EFFECT AN IN-PROCESS CALLER HAS TO KNOW ABOUT (RB-P33). If the write of the
    table to stdout fails - the reader gone, fd 1 read-only, a full device - this
    function rebinds `sys.stdout` to a `_LostStdout` and LEAVES it rebound, because
    CPython's finalization flush happens after this function returns and would otherwise
    re-fail on the same stream and replace the status with 120. `sys.__stdout__` and fd 1
    are untouched, and a later write to `sys.stdout` re-raises the original failure, so
    the loss stays visible to whoever writes next.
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
