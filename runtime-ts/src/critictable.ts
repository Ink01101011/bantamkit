/**
 * The tables of `criticreplay`: the report a reader sees, the status a measured run leaves and the
 * text of the exit contract (§6.2, RB-P16, RB-P24).
 *
 * #316 J105-PT66: written once here and compiled to Python by crabpot
 * (`runtime-py/src/bantamkit/_generated/critictable.py`). Committed reports are compared with this
 * text, so a line may not move by a byte.
 */
import { pyBool, pyStr } from './contractseams.js';
import { READINGS } from './criticpoints.js';
import type { RunResult } from './criticstats.js';
import { pyRoundFloat } from './pysem.js';

export const REFUSAL_EXIT = 1;
export const USAGE_EXIT = 2;
export const GUARD_VIOLATION_EXIT = 3;
export const ARTIFACT_WRITE_EXIT = 4;
export const RENDER_FAILURE_EXIT = 5;

/** The fields of an `effect` block the report prints. */
export interface EffectText {
  delta_passed: number;
  delta_rate: number;
  leads: string | null;
  points_from_separation: number;
  disagreeing_points: number;
}

interface StatsText {
  pass_rate: string;
  score_min: number;
  score_max: number;
  spread: number;
  margin_zero: number;
  identity_scores: number[];
  fragile: boolean;
  guard_dropped: { pass_rate: string } | null;
}

interface ComparisonText {
  a: string;
  b: string;
  a_pass_rate: string;
  b_pass_rate: string;
  verdict: string;
  family_size: number;
  dropped_rules: { rule: string; variant: string }[];
  attributable: boolean;
  fragile: string[];
  effect: EffectText;
}

interface CellText {
  task: string;
  repeat: number;
  seed: number;
  variants: Record<string, StatsText>;
  comparisons: ComparisonText[];
}

interface HitText {
  task: string;
  repeat: number;
  point: string;
  words: string[];
  readings: Record<string, string[]>;
}

interface PairText {
  a: string;
  b: string;
  signs: number[];
  ties: number;
  conflicting: boolean;
  directional: boolean;
  leads: string | null;
  abs_delta_rate_min: number;
  abs_delta_rate_max: number;
}

interface SummaryText {
  cells: CellText[];
  guard: { mode: string; decision_rule: string; violations: HitText[] };
  directional?: PairText[];
  requests: number;
  wire_calls: number;
  tokens_total: number;
  manifest_sha256: string;
}

/** `f"{value:.3f}"` of a number that is not negative. */
function threeDecimals(value: number): string {
  return pyRoundFloat(value, 3).toFixed(3);
}

/**
 * One line a skimming reader can rank without subtracting two fractions. The bar is ten ASCII cells
 * of |Δrate|; ASCII, for a stdout that cannot encode a character is a failure of its own (RB-P31).
 */
export function formatEffect(effect: EffectText, size: number): string {
  const delta = effect.delta_passed;
  const rate = effect.delta_rate;
  const magnitude = rate < 0 ? -rate : rate;
  const filled = Math.trunc(pyRoundFloat(magnitude * 10, 0));
  const bar = '#'.repeat(filled) + '-'.repeat(10 - filled);
  const lead = pyBool(effect.leads) ? `leads ${pyStr(effect.leads)}` : 'neither leads';
  // A tie renders " 0", never "+0": the width is kept and no direction implied.
  const dtxt = delta === 0 ? ' 0' : delta > 0 ? `+${pyStr(delta)}` : pyStr(delta);
  const rtxt = delta === 0 ? ' 0.000' : `${rate < 0 ? '-' : '+'}${threeDecimals(magnitude)}`;
  return (
    `    effect: d=${dtxt}/${pyStr(size)} (${rtxt}) [${bar}] ${lead}; ` +
    `${pyStr(effect.points_from_separation)} from separation; ` +
    `${pyStr(effect.disagreeing_points)}/${pyStr(size)} points disagree`
  );
}

function variantLines(summary: SummaryText, lines: string[]): void {
  for (const cell of summary.cells) {
    for (const [label, stats] of Object.entries(cell.variants)) {
      const identity = stats.identity_scores.map((score) => pyStr(score)).join(',');
      lines.push(
        `| ${label} | ${pyStr(cell.task)} | ${pyStr(cell.repeat)} | ${pyStr(cell.seed)} | ` +
          `${stats.pass_rate} | ${pyStr(stats.score_min)} | ${pyStr(stats.score_max)} | ` +
          `${pyStr(stats.spread)} | ${pyStr(stats.margin_zero)} | ` +
          `${identity} | ${pyStr(stats.fragile)} |`,
      );
    }
  }
}

function guardLines(summary: SummaryText, lines: string[]): void {
  const guard = summary.guard;
  if (guard.violations.length === 0) return;
  lines.push(
    '',
    `GUARD VIOLATIONS (${guard.mode} mode) — spec §3.3 step 3, guard 2, ` +
      `BOTH readings; decision: ${guard.decision_rule}`,
  );
  for (const hit of guard.violations) {
    const perReading = READINGS.map((reading) => {
      const words = hit.readings[reading]!.join(', ');
      return `${reading}: ${words === '' ? '(none)' : words}`;
    }).join('; ');
    lines.push(
      `- ${pyStr(hit.task)} r${pyStr(hit.repeat)}: ${pyStr(hit.point)} shares ` +
        `${hit.words.join(', ')} with the cell [${perReading}] — dropped from the ` +
        'guard-clean family, attribution void unless the separation survives it',
    );
  }
  for (const cell of summary.cells) {
    for (const [label, stats] of Object.entries(cell.variants)) {
      if (stats.guard_dropped === null) continue;
      lines.push(
        `  ${label} ${pyStr(cell.task)} r${pyStr(cell.repeat)}: ` +
          `${stats.pass_rate} full -> ` +
          `${stats.guard_dropped.pass_rate} guard-clean`,
      );
    }
  }
}

function pairwiseLines(summary: SummaryText, lines: string[]): void {
  lines.push('', 'Pairwise (post-drop family):');
  for (const cell of summary.cells) {
    for (const comparison of cell.comparisons) {
      const dropped = comparison.dropped_rules
        .map((rule) => `${pyStr(rule.rule)} (absent from ${rule.variant})`)
        .join(', ');
      const voided =
        comparison.attributable || comparison.verdict !== 'distinguishable'
          ? ''
          : ` — attribution VOID: fragile ${pyStr(comparison.fragile)}`;
      lines.push(
        `- ${pyStr(cell.task)} r${pyStr(cell.repeat)}: ${comparison.a} ` +
          `${comparison.a_pass_rate} vs ${comparison.b} ${comparison.b_pass_rate} ` +
          `-> ${comparison.verdict} (F=${pyStr(comparison.family_size)}` +
          (dropped === '' ? '' : `; dropped ${dropped}`) +
          ')' +
          voided,
      );
      // RB-P16: a second line, so that the verdict line's bytes stay what readers parse.
      lines.push(formatEffect(comparison.effect, comparison.family_size));
    }
  }
}

function directionalLines(summary: SummaryText, lines: string[]): void {
  const pairs = summary.directional;
  if (pairs === undefined || pairs.length === 0) return;
  lines.push(
    '',
    'Directional consistency (one pair across its cells) — REPORT ONLY, it decides ' +
      'nothing; §7 has no cross-cell rule and no committed cell exercises one:',
  );
  for (const pair of pairs) {
    const signs = pair.signs.map((s) => (s > 0 ? '+' : s < 0 ? '-' : '0')).join(',');
    let verdict = 'no direction (every cell ties)';
    if (pair.conflicting) verdict = 'CONFLICTING — cells of this pair point opposite ways';
    else if (pair.directional) verdict = `consistent toward ${pyStr(pair.leads)}`;
    const ties = pair.ties === 0 ? '' : pair.ties === 1 ? ' (1 tie)' : ` (${pyStr(pair.ties)} ties)`;
    lines.push(
      `- ${pair.a} vs ${pair.b}: signs ${signs} -> ${verdict}` +
        ties +
        `; |d| ${threeDecimals(pair.abs_delta_rate_min)}..${threeDecimals(pair.abs_delta_rate_max)}`,
    );
  }
}

/** The report of one `summarize` answer. */
export function formatTable(summary: SummaryText): string {
  const lines = [
    '| variant | task | repeat | seed | pass | min | max | spread | margin0 | identity | fragile |',
    '|---|---|---|---|---|---|---|---|---|---|---|',
  ];
  variantLines(summary, lines);
  guardLines(summary, lines);
  pairwiseLines(summary, lines);
  directionalLines(summary, lines);
  lines.push(
    '',
    `requests: ${pyStr(summary.requests)}  wire calls: ${pyStr(summary.wire_calls)}  ` +
      `tokens: ${pyStr(summary.tokens_total)}  manifest: ${summary.manifest_sha256.slice(0, 12)}`,
  );
  return lines.join('\n');
}

/**
 * The status a run that measured something leaves: 0, or `GUARD_VIOLATION_EXIT` when guard 2 fired
 * on a pair that was actually replayed. It reads the rows, not the guard table: a point dropped from
 * every family is in the table and reached no request. Whether the conclusion survived the point is
 * the summary's to say.
 */
export function exitStatus(result: RunResult): number {
  return result.rows.some((row) => pyBool(row.guard_violations)) ? GUARD_VIOLATION_EXIT : 0;
}

/** The epilog of `--help`: the exit statuses a CI job branches on. */
export const EXIT_CONTRACT = `exit status (RB-P24):
  0  measured; guard 2 fired on nothing that ran
  ${REFUSAL_EXIT}  did not complete a measurement that was ATTEMPTED: the command line was
     well formed and something it named could not be used (a rubric that is not
     on disk, a directory with no answered transcripts), or --guard error fired
     on a violating cell, or the run aborted mid-family. Artifacts from a
     ${REFUSAL_EXIT} are PARTIAL, not absent: the --json sink flushes per row so a killed
     run keeps what it got. The SAME argv can succeed on the next run - what it
     depends on lives outside the command line.
  ${USAGE_EXIT}  the command line itself is wrong and no run was attempted. Two sources,
     one number: argparse's own parsing (unknown flag, missing required,
     type=/choices=), and every argument-SHAPE validation this module makes -
     --replays 0, --identity-replays 0, --rubric with no LABEL=, --rubric
     a=git:HEAD, two --rubric values sharing one LABEL, a --rubric derive: spec
     whose base is not a git: spec (RB-P17 - which is also how a derive OF a
     derive is refused, so the load order is acyclic rather than checked) -
     each of them reported through parser.error before any file is opened. A
     derive: whose rule id the manifest does not have is NOT here: that needs
     the manifest read, so it is a ${REFUSAL_EXIT}. Malformed ON ITS FACE means
     it can never work on any machine: nothing ran, nothing was written, and
     re-running the same argv is guaranteed to fail again, so a human edits the
     command.
     shape rules (exact set): --identity-replays --replays --rubric
     That roster is checked against the CODE - every parser.error reachable
     above main's try and the flags its messages name - and every flag on it is
     field-measured to ${USAGE_EXIT} from a real shell, so it cannot drift from what this
     tool does. A rule that needs the WORLD is not on it and is a ${REFUSAL_EXIT}:
     --rubric a=<a path that is not there> is the one to keep in mind, because
     the flag is on the roster and that case still is not.
     CHANGED IN RB-P32, and a CI job that branches on these sees it: the four
     malformed --rubric shapes used to report ${REFUSAL_EXIT}, the status that also means
     "a measurement died halfway and its artifacts are partial". A fifth case
     followed it in K4B - two --rubric values sharing a LABEL, which collide on
     every machine and were nonetheless refused from inside the run. Measured
     before and after in docs/eval-data/2026-08-13-rbp32-argument-validation-*.md
     and docs/eval-data/2026-08-13-k4b-c2-duplicate-rubric-label.md.
     RB-P17 adds the derive: shapes above. 3 cases change number, measured in
     docs/eval-data/2026-08-14-rbp17-provenance-resolution.md: a derive of a
     derive moves 1 -> 2 (it is now wrong on its face, not a path that is not
     there), and the two runs that use the form at all move 1 -> 3 because
     before it there was no form and the argv could not run.
  ${GUARD_VIOLATION_EXIT}  measured, WITH guard-2 violations - every artifact is still written,
     and the GUARD section names each violating (point, cell)
  ${ARTIFACT_WRITE_EXIT}  measured, but an artifact could not be written (the --summary file).
     The table is still printed - unless the READER of stdout had already gone,
     in which case it went nowhere and nobody was owed it (a stdout that FAILED
     is ${RENDER_FAILURE_EXIT}, below, never this). Outranks ${GUARD_VIOLATION_EXIT};
     --violations-exit-zero does not suppress it.
  ${RENDER_FAILURE_EXIT}  measured, but THE REPORT COULD NOT BE RENDERED: the write of
     the table to stdout failed for a reason that is NOT the reader going away -
     fd 1 read-only (EBADF), fd 1 closed before the process started, a full
     device, or a stdout whose CODEC cannot represent the table
     (PYTHONIOENCODING=latin-1 or =ascii, where the GUARD section's U+2014 raises
     UnicodeEncodeError). The measurement is COMPLETE and every file that could
     be written is on disk, BYTE-IDENTICAL to what the same argv leaves with a
     live stdout; read those, not this run's log, because the table is not in it.
     The reason is on stderr and is ASCII, so it arrives as written on a
     stderr wrapped in the codec that just failed - stderr's own error handler
     is backslashreplace, so the status would survive a non-ASCII byte there
     but the sentence would not. Outranks
     ${ARTIFACT_WRITE_EXIT}; --violations-exit-zero does not suppress it.
Branch on 0-${RENDER_FAILURE_EXIT}. A stdout that fails at the table print
no longer leaves the range, and the two arms report DIFFERENT numbers on
purpose: if the reader is gone nothing was owed to anyone, so the run
reports the status it EARNED (RB-P27); if the write fails for any other reason
the report was wanted and is now lost, so the run
reports ${RENDER_FAILURE_EXIT} instead of claiming a clean measurement (RB-P31).
Neither arm invents a status the run did not have.
WHAT IS STILL OUTSIDE THE RANGE is the interpreter or a signal, and that list
is OPEN rather than exhaustive. Measured so far: 130 SIGINT, 143 SIGTERM, a
stderr lost while the run was writing to it, and a stdout lost OUTSIDE the run
path (--help, which argparse writes and exits before main is reached) — whose
number this module does not choose and which is NOT FIXED, so do not branch on
a particular one: argparse swallows the write error, and what the shell reads is
then decided by what the shutdown flush finds in the stdio buffer. Both 120 and
0 have been measured, on different platforms at different help lengths
(RB-P35); the readings and their dates are in docs/eval.md.
Read those as "this process did not choose its own status", NOT as "the
measurement did not happen": the artifacts may still be on disk. ENOSPC on a
real full device has NOT been measured in the field on this platform; it is
handled by class, not by evidence. fd 1 pointing at a DIRECTORY is outside the
range in the other direction: CPython dies in init_sys_streams before main
exists and the shell reads 1, so nothing here chose that number either.
NOTE for in-process callers (main is exported): once either arm has fired,
this process's sys.stdout is replaced by a sink that RAISES the original
failure on any further write, and fd 1 itself is left exactly as it was found.
A caller that keeps writing after main gets an exception, never silence.
`;
