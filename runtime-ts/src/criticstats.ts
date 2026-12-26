/**
 * The decision rule of `criticreplay` (§7): the rows and the run it reads, and the summary it writes.
 *
 * #316 J105-PT65: written once here and compiled to Python by crabpot
 * (`runtime-py/src/bantamkit/_generated/criticstats.py`). The fields of `ReplayRow` and `RunResult`
 * are spelled as Python's. A tuple key `(task, repeat)` is two Maps, one in the other: no joined
 * string two cells could share. A point id is the manifest's own value, `5` as well as `"5"`, so the
 * tables that name points are Maps too. Every object here goes to JSON, so the order of its keys is part of
 * the answer.
 */
import { pySub } from './contractseams.js';
import { PerturbationError, READINGS } from './criticpoints.js';
import { sortedIds } from './criticseams.js';
import { pyReprAny } from './evalseams.js';
import { cmpCodepoint, pyRepr, pyRoundFloat } from './pysem.js';

export const BAR = 'perturbation';

export const READING_RULES: Record<string, string> = {
  'whole-text':
    "symmetric difference of the base and perturbed TEMPLATE word sets — §3.3's operative Test " +
    'sentence, and what an independent re-derivation from the spec produced',
  'substitution-pair':
    "symmetric difference of the point's own `from`/`to` word sets — what §3.3 step 4's " +
    "substitution-pair form and the manifest's P2 justification imply",
};

export const GUARD_DECISION_RULE =
  'union — a (point, cell) is tainted if EITHER reading flags it, because under-detection is the ' +
  'direction this guard exists to prevent';

/** The exact call behind each recorded payload column; it goes into every summary (RB-P18). */
export const PAYLOAD_SHA_RECIPES: Record<string, string> = {
  payload_sha256: 'sha256(json.dumps(payload, ensure_ascii=False))',
  payload_canonical_sha256: 'sha256(json.dumps(payload, ensure_ascii=False, sort_keys=True))',
};

/** Where a reader looks: emitted into every summary beside the recipes. */
export const PAYLOAD_SHA_NOTE =
  '`prompt_sha256` is the CROSS-RECORD IDENTITY: it hashes the rendered critic prompt and depends ' +
  'on no serialization choice, so two records that agree on it put the same text in front of the ' +
  'critic, whoever wrote them. The payload columns hash the whole wire body, which is strictly more ' +
  'than the prompt (model, seed, response_format) and therefore also strictly more fragile. ' +
  "`payload_sha256` is that body under THIS writer's key insertion order and is the value every " +
  'committed row before 2026-08-14 carries; `payload_canonical_sha256` is the same bytes ' +
  'key-sorted, is independent of insertion order, and is the column two records may be compared ' +
  'on. Measured 2026-08-14 on all six committed (variant, seed) cells: the canonical recipe ' +
  'reproduces the payload shas in ' +
  'docs/eval-data/2026-08-11-sa3-14b-nav-prod-port-critic-replay.json exactly, and the ' +
  'insertion-order recipe reproduces the perturbation-bar JSONL rows exactly, so the two frozen ' +
  'record families differ by the one keyword argument `sort_keys=True` and by nothing else. To ' +
  'interpret a row written before 2026-08-14, which carries only `payload_sha256` and names no ' +
  'recipe: re-run its cell and see which of the two columns the frozen value lands in.';

// ---- the run (§6.3) ----

/** One call of the replay. `point_class` is emitted as `class`. */
export class ReplayRow {
  bar: string;
  variant: string;
  rubric_ref: string;
  /** The FILE's bytes, blank when the variant has no file. */
  rubric_sha256: string;
  /** The RUBRIC the critic read. */
  rubric_template_sha256: string;
  /** The MANIFEST a `derive:` ref points through. */
  derive_manifest_sha256: string;
  manifest_sha256: string;
  task: string;
  seed: number;
  repeat: number;
  model: string;
  point: string;
  point_class: string;
  rule: string;
  replay: number;
  prompt_sha256: string;
  /** This writer's key INSERTION order. */
  payload_sha256: string;
  /** The same body key-SORTED: the comparable column. */
  payload_canonical_sha256: string;
  score: number;
  threshold: number;
  passed: boolean;
  feedback: string;
  tokens_in: number;
  tokens_out: number;
  /** Wire calls behind this one row: more than 1 if `structured()` retried. */
  calls: number;
  /** Guard 2's verdict for this (point, cell), the union the run acts on; the row outlives the prose. */
  guard_violations: string[];
  /** Each reading under its own name: they disagree and neither is wrong. */
  guard_readings: Record<string, string[]>;

  constructor(
    bar: string,
    variant: string,
    rubric_ref: string,
    rubric_sha256: string,
    rubric_template_sha256: string,
    derive_manifest_sha256: string,
    manifest_sha256: string,
    task: string,
    seed: number,
    repeat: number,
    model: string,
    point: string,
    point_class: string,
    rule: string,
    replay: number,
    prompt_sha256: string,
    payload_sha256: string,
    payload_canonical_sha256: string,
    score: number,
    threshold: number,
    passed: boolean,
    feedback: string,
    tokens_in: number,
    tokens_out: number,
    calls: number,
    guard_violations: string[] = [],
    guard_readings: Record<string, string[]> = {},
  ) {
    this.bar = bar;
    this.variant = variant;
    this.rubric_ref = rubric_ref;
    this.rubric_sha256 = rubric_sha256;
    this.rubric_template_sha256 = rubric_template_sha256;
    this.derive_manifest_sha256 = derive_manifest_sha256;
    this.manifest_sha256 = manifest_sha256;
    this.task = task;
    this.seed = seed;
    this.repeat = repeat;
    this.model = model;
    this.point = point;
    this.point_class = point_class;
    this.rule = rule;
    this.replay = replay;
    this.prompt_sha256 = prompt_sha256;
    this.payload_sha256 = payload_sha256;
    this.payload_canonical_sha256 = payload_canonical_sha256;
    this.score = score;
    this.threshold = threshold;
    this.passed = passed;
    this.feedback = feedback;
    this.tokens_in = tokens_in;
    this.tokens_out = tokens_out;
    this.calls = calls;
    this.guard_violations = guard_violations;
    this.guard_readings = guard_readings;
  }

  /** The row file's line: the columns in their published order. */
  row(): Record<string, unknown> {
    return {
      bar: this.bar,
      variant: this.variant,
      rubric_ref: this.rubric_ref,
      rubric_sha256: this.rubric_sha256,
      rubric_template_sha256: this.rubric_template_sha256,
      derive_manifest_sha256: this.derive_manifest_sha256,
      manifest_sha256: this.manifest_sha256,
      task: this.task,
      seed: this.seed,
      repeat: this.repeat,
      model: this.model,
      point: this.point,
      class: this.point_class,
      rule: this.rule,
      replay: this.replay,
      prompt_sha256: this.prompt_sha256,
      payload_sha256: this.payload_sha256,
      payload_canonical_sha256: this.payload_canonical_sha256,
      score: this.score,
      threshold: this.threshold,
      passed: this.passed,
      feedback: this.feedback,
      tokens_in: this.tokens_in,
      tokens_out: this.tokens_out,
      calls: this.calls,
      guard_violations: this.guard_violations,
      guard_readings: this.guard_readings,
    };
  }
}

/** The fields the statistics read of a cell. */
export interface CellKey {
  task: string;
  repeat: number;
  seed: number;
}

/** Point id -> shared words, in the order of the points. */
export type PointWords = Map<string, string[]>;

/** (task, repeat) -> {point id: shared words}. */
export type GuardTable = Map<string, Map<number, PointWords>>;

export class RunResult {
  rows: ReplayRow[];
  dropped: Record<string, string[]>;
  selected: string[];
  labels: string[];
  threshold: number;
  cells: CellKey[];
  /** Empty when every point is clean. The UNION of the two readings: the decision rule acts on it. */
  guard: GuardTable;
  /** Reading name -> the same table under that reading alone. Both ship. */
  guard_readings: Record<string, GuardTable>;
  guard_mode: string;

  constructor(
    rows: ReplayRow[],
    dropped: Record<string, string[]>,
    selected: string[],
    labels: string[],
    threshold: number,
    cells: CellKey[],
    guard: GuardTable = new Map(),
    guard_readings: Record<string, GuardTable> = {},
    guard_mode: string = 'warn',
  ) {
    this.rows = rows;
    this.dropped = dropped;
    this.selected = selected;
    this.labels = labels;
    this.threshold = threshold;
    this.cells = cells;
    this.guard = guard;
    this.guard_readings = guard_readings;
    this.guard_mode = guard_mode;
  }
}

/** Point id -> this variant's rows of that point on one cell. */
type PointRows = Map<string, ReplayRow[]>;

interface Stats {
  pass_rate: string;
  passed: number;
  family_size: number;
  score_min: number;
  score_max: number;
  spread: number;
  margin_zero: number;
  identity_scores: number[];
  identity_spread: number;
  fragile: boolean;
}

interface Effect {
  delta_passed: number;
  delta_rate: number;
  sign: number;
  leads: string | null;
  points_from_separation: number;
  disagreeing_points: number;
  a_only: string[];
  b_only: string[];
}

interface Comparison {
  a: string;
  b: string;
  verdict: string;
  effect: Effect;
}

interface Seen {
  task: string;
  repeat: number;
  verdict: string;
  sign: number;
  delta_rate: number;
  leads: string | null;
}

interface CellBlock {
  task: string;
  repeat: number;
  comparisons: Comparison[];
}

// ---- the decision rule (§7) ----

export function summarize(result: RunResult, manifest_sha256: string): Record<string, unknown> {
  const threshold = result.threshold;
  const byCell = new Map<string, Map<number, Map<string, PointRows>>>();
  for (const row of result.rows) {
    let repeats = byCell.get(row.task);
    if (repeats === undefined) {
      repeats = new Map();
      byCell.set(row.task, repeats);
    }
    let cell = repeats.get(row.repeat);
    if (cell === undefined) {
      cell = new Map();
      repeats.set(row.repeat, cell);
    }
    let points = cell.get(row.variant);
    if (points === undefined) {
      points = new Map();
      cell.set(row.variant, points);
    }
    let rows = points.get(row.point);
    if (rows === undefined) {
      rows = [];
      points.set(row.point, rows);
    }
    rows.push(row);
  }

  const cells: CellBlock[] = [];
  for (const one of result.cells) {
    const perVariant = byCell.get(one.task)?.get(one.repeat) ?? new Map<string, PointRows>();
    const violations = result.guard.get(one.task)?.get(one.repeat) ?? new Map<string, string[]>();
    const readings: Record<string, PointWords> = {};
    for (const reading of READINGS) readings[reading] = tableOf(result, reading, one.task, one.repeat);
    const byReading: Record<string, Record<string, string[]>> = {};
    for (const reading of READINGS) byReading[reading] = recordOf(readings[reading]!);
    const variants: Record<string, Stats> = {};
    for (const label of result.labels) {
      variants[label] = variantStats(
        perVariant.get(label) ?? new Map<string, ReplayRow[]>(),
        result.selected.filter((p) => !result.dropped[label]!.includes(p)),
        threshold,
        violations,
        readings,
      );
    }
    const comparisons: Comparison[] = [];
    for (let i = 0; i < result.labels.length; i += 1) {
      for (let j = i + 1; j < result.labels.length; j += 1) {
        comparisons.push(
          compare(result, perVariant, result.labels[i]!, result.labels[j]!, threshold, one, violations),
        );
      }
    }
    const block = {
      task: one.task,
      repeat: one.repeat,
      seed: one.seed,
      guard_violations: recordOf(violations),
      guard_readings: byReading,
      variants,
      comparisons,
    };
    cells.push(block);
  }

  const flagged: unknown[] = [];
  for (const [task, repeat, hits] of sortedCells(result.guard)) {
    for (const [point, words] of sortedHits(hits)) {
      const per: Record<string, string[]> = {};
      for (const reading of READINGS) per[reading] = tableOf(result, reading, task, repeat).get(point) ?? [];
      flagged.push({ task, repeat, point, words, readings: per });
    }
  }
  const byReading: Record<string, unknown[]> = {};
  for (const reading of READINGS) {
    const found: unknown[] = [];
    for (const [task, repeat, hits] of sortedCells(result.guard_readings[reading] ?? new Map())) {
      for (const [point, words] of sortedHits(hits)) found.push({ task, repeat, point, words });
    }
    byReading[reading] = found;
  }

  let wireCalls = 0;
  let tokens = 0;
  for (const row of result.rows) {
    wireCalls += row.calls;
    tokens += row.tokens_in + row.tokens_out;
  }
  const described: unknown[] = [];
  for (const label of result.labels) {
    const first = result.rows.find((r) => r.variant === label);
    if (first === undefined) continue;
    described.push({
      label,
      rubric_ref: first.rubric_ref,
      rubric_sha256: first.rubric_sha256,
      rubric_template_sha256: first.rubric_template_sha256,
      derive_manifest_sha256: first.derive_manifest_sha256,
      dropped_rules: result.dropped[label]!,
    });
  }

  return {
    bar: BAR,
    threshold,
    manifest_sha256,
    // A statement ACROSS cells, reported and not enforced (RB-P16; see `directional`).
    directional: directional(cells),
    guard: {
      rule:
        'spec §3.3 step 3, guard 2 — no word a point adds or removes may ' +
        "appear in the cell's {task} or {output}. 'A word a point adds or removes' " +
        'has two defensible readings and the spec supports each in a different ' +
        'sentence; both are computed and reported here and NEITHER is wrong.',
      readings: { ...READING_RULES },
      decision_rule: GUARD_DECISION_RULE,
      mode: result.guard_mode,
      violations: flagged,
      by_reading: byReading,
    },
    // `requests` is the row count; `wire_calls` is what went out. They differ exactly when
    // `structured()` retried, which would otherwise inflate `tokens_total` unseen.
    requests: result.rows.length,
    wire_calls: wireCalls,
    tokens_total: tokens,
    // The recipe travels with the artifact (RB-P18): its reader may not have this repository.
    payload_sha256_recipes: {
      recipes: { ...PAYLOAD_SHA_RECIPES },
      payload: '{model, messages, seed?, response_format?}, in that insertion order',
      cross_record_identity: 'prompt_sha256',
      comparable_column: 'payload_canonical_sha256',
      note: PAYLOAD_SHA_NOTE,
    },
    variants: described,
    cells,
  };
}

/** `result.guard_readings.get(reading, {}).get((task, repeat), {})`. */
function tableOf(result: RunResult, reading: string, task: string, repeat: number): PointWords {
  return result.guard_readings[reading]?.get(task)?.get(repeat) ?? new Map<string, string[]>();
}

/** `sorted(table.items())`: by task in code point order, then by repeat. */
function sortedCells(table: GuardTable): [string, number, PointWords][] {
  const out: [string, number, PointWords][] = [];
  const tasks = [...table.keys()];
  tasks.sort(cmpCodepoint);
  for (const task of tasks) {
    const repeats = table.get(task)!;
    const numbers = [...repeats.keys()];
    numbers.sort((x, y) => x - y);
    for (const repeat of numbers) out.push([task, repeat, repeats.get(repeat)!]);
  }
  return out;
}

/** `sorted(hits.items())`. */
function sortedHits(hits: PointWords): [string, string[]][] {
  const points = sortedIds([...hits.keys()]) as string[];
  return points.map((point) => [point, hits.get(point)!]);
}

/**
 * One (variant, cell) block. `pass_rate` stays the FULL family, so a run stays comparable with
 * every committed number; `guard_dropped` is the same statistic without the tainted points, and
 * `guard_readings` lets a reader recompute it for one reading without a run.
 */
function variantStats(
  pointRows: PointRows,
  family: string[],
  threshold: number,
  violations: PointWords,
  readings: Record<string, PointWords>,
): Stats {
  const stats = familyStats(pointRows, family, threshold);
  const hits = within(violations, family);
  const byReading: Record<string, Record<string, string[]>> = {};
  for (const reading of Object.keys(readings)) byReading[reading] = recordOf(within(readings[reading]!, family));
  const dropped =
    hits.size > 0
      ? familyStats(pointRows, family.filter((pid) => !hits.has(pid)), threshold)
      : null;
  return { ...stats, guard_violations: recordOf(hits), guard_readings: byReading, guard_dropped: dropped } as Stats;
}

/** The entries of `hits` whose point is in the family, in their own order. */
function within(hits: PointWords, family: string[]): PointWords {
  const out: PointWords = new Map();
  for (const [pid, words] of hits) {
    if (family.includes(pid)) out.set(pid, words);
  }
  return out;
}

/** The table as the summary holds it: a key of JSON is text. */
function recordOf(hits: PointWords): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [pid, words] of hits) out[pid] = words;
  return out;
}

/**
 * The family points this variant passed: a point passes only if every replay does. THE ONE
 * DEFINITION, so a cell's pass rate and its point-level disagreement cannot drift apart (RB-P19).
 */
export function passingPoints(pointRows: PointRows, family: string[]): string[] {
  return family.filter((pid) => {
    const rows = pointRows.get(pid);
    return rows !== undefined && rows.length > 0 && rows.every((r) => r.passed);
  });
}

export function familyStats(pointRows: PointRows, family: string[], threshold: number): Stats {
  const scores: number[] = [];
  for (const pid of family) {
    for (const row of pointRows.get(pid) ?? []) scores.push(row.score);
  }
  const passed = passingPoints(pointRows, family).length;
  const identity = (pointRows.get('identity') ?? []).map((row) => row.score);
  const low = scores.length > 0 ? least(scores) : 0;
  const high = scores.length > 0 ? most(scores) : 0;
  let marginZero = 0;
  for (const pid of family) {
    if ((pointRows.get(pid) ?? []).some((r) => Math.abs(r.score - threshold) <= 1)) marginZero += 1;
  }
  return {
    pass_rate: `${passed}/${family.length}`,
    passed,
    family_size: family.length,
    score_min: low,
    score_max: high,
    spread: pySub(high, low) as number,
    margin_zero: marginZero,
    identity_scores: identity,
    identity_spread: identity.length > 0 ? (pySub(most(identity), least(identity)) as number) : 0,
    // Min and max straddling the threshold: the family cannot tell pass from fail.
    fragile: scores.length > 0 && low < threshold && threshold <= high,
  };
}

/** `min(values)`: the first of equals, itself (a `True` or a `1.0` stays what it is). */
function least(values: number[]): number {
  let found = values[0]!;
  for (const value of values) {
    if (value < found) found = value;
  }
  return found;
}

/** `max(values)`, likewise. */
function most(values: number[]): number {
  let found = values[0]!;
  for (const value of values) {
    if (value > found) found = value;
  }
  return found;
}

/**
 * Paired dropping, then the separation rule; F is post-drop and reported. Guard dropping is a
 * second, cell-scoped drop that gates attribution: a separation carried by a point that shares a
 * token with the cell is not evidence about the edit (RB-P4). It never removes a cell: with
 * everything tainted `guard_verdict` is `undefined` and nothing is credited.
 */
export function compare(
  result: RunResult,
  perVariant: Map<string, PointRows>,
  a: string,
  b: string,
  threshold: number,
  cell: CellKey,
  violations: PointWords,
): Comparison {
  const family = result.selected.filter(
    (pid) => !result.dropped[a]!.includes(pid) && !result.dropped[b]!.includes(pid),
  );
  const droppedRules: unknown[] = [];
  for (const pid of result.selected) {
    if (family.includes(pid)) continue;
    for (const label of [a, b]) {
      if (result.dropped[label]!.includes(pid)) droppedRules.push({ rule: pid, variant: label });
    }
  }
  const rowsA = perVariant.get(a) ?? new Map<string, ReplayRow[]>();
  const rowsB = perVariant.get(b) ?? new Map<string, ReplayRow[]>();
  const uneven = family.filter((pid) => (rowsA.get(pid) ?? []).length > 0 !== (rowsB.get(pid) ?? []).length > 0);
  if (uneven.length > 0) {
    const names = sortedIds([...new Set(uneven)]);
    throw new PerturbationError(
      `post-drop rule-id sets differ for '${a}' and '${b}' on cell (${pyRepr(cell.task)}, ${cell.repeat}): ` +
        `[${names.map((name) => pyReprAny(name)).join(', ')}] — refusing to report across mismatched families`,
    );
  }
  const statsA = familyStats(rowsA, family, threshold);
  const statsB = familyStats(rowsB, family, threshold);
  const verdict = separation(statsA, statsB, family.length);
  const guardFamily = family.filter((pid) => !violations.has(pid));
  const guardVerdict = separation(
    familyStats(rowsA, guardFamily, threshold),
    familyStats(rowsB, guardFamily, threshold),
    guardFamily.length,
  );
  const fragile: string[] = [];
  if (statsA.fragile) fragile.push(a);
  if (statsB.fragile) fragile.push(b);
  return {
    a,
    b,
    verdict,
    // RB-P16: the verdict is one word for a two-dimensional fact, so its size, direction and
    // point-level disagreement travel with it. It decides nothing.
    effect: effectOf(a, b, rowsA, rowsB, family),
    family_size: family.length,
    dropped_rules: droppedRules,
    a_pass_rate: statsA.pass_rate,
    b_pass_rate: statsB.pass_rate,
    fragile,
    guard_verdict: guardVerdict,
    guard_effect: effectOf(a, b, rowsA, rowsB, guardFamily),
    guard_family_size: guardFamily.length,
    guard_dropped_rules: family
      .filter((pid) => violations.has(pid))
      .map((pid) => ({ rule: pid, reason: 'shared-token', words: violations.get(pid)! })),
    // A fragile family voids attribution on this cell (§7 rule 2), and so does a separation that
    // only the tainted points carried (RB-P19).
    attributable: verdict === 'distinguishable' && guardVerdict === 'distinguishable' && fragile.length === 0,
  } as Comparison;
}

/**
 * §7 rule 1. Read the word beside its `effect` block, never alone: `inconclusive` covers
 * everything between, and `indistinguishable` is equal pass COUNTS, not agreement. Neither word is
 * renamed, which would make the committed record incomparable.
 */
function separation(statsA: Stats, statsB: Stats, size: number): string {
  if (size === 0) return 'undefined';
  if ((statsA.passed === size && statsB.passed === 0) || (statsB.passed === size && statsA.passed === 0)) {
    return 'distinguishable';
  }
  if (statsA.passed === statsB.passed) return 'indistinguishable';
  return 'inconclusive';
}

/**
 * The effect size that travels with the verdict (RB-P16). It DECIDES NOTHING. `delta_*` is signed
 * `a - b`, the committed survey's convention; `points_from_separation` is `F - |Δn|`, derived from
 * rule 1 with no new cut point; `a_only`/`b_only` name the disagreement a tie would hide.
 */
export function effectOf(a: string, b: string, rowsA: PointRows, rowsB: PointRows, family: string[]): Effect {
  const size = family.length;
  const passedA = new Set(passingPoints(rowsA, family));
  const passedB = new Set(passingPoints(rowsB, family));
  const delta = passedA.size - passedB.size;
  const aOnly = family.filter((pid) => passedA.has(pid) && !passedB.has(pid));
  const bOnly = family.filter((pid) => passedB.has(pid) && !passedA.has(pid));
  return {
    delta_passed: delta,
    delta_rate: size > 0 ? pyRoundFloat(delta / size, 4) : pyRoundFloat(0, 4),
    sign: delta > 0 ? 1 : delta < 0 ? -1 : 0,
    leads: delta !== 0 ? (delta > 0 ? a : b) : null,
    points_from_separation: size > 0 ? size - Math.abs(delta) : 0,
    disagreeing_points: aOnly.length + bOnly.length,
    a_only: aOnly,
    b_only: bOnly,
  };
}

/**
 * Does one pair point one way on every cell? REPORT ONLY: no committed cell exercises the rule
 * RB-P16 proposes, and a gate with no instance behind it would only look tested. A tie ABSTAINS
 * (sign 0 says nothing about direction), so `directional` needs agreement and one cell that pointed.
 */
export function directional(cells: CellBlock[]): unknown[] {
  const byPair = new Map<string, Map<string, Seen[]>>();
  const order: [string, string, Seen[]][] = [];
  for (const cell of cells) {
    for (const comparison of cell.comparisons) {
      let others = byPair.get(comparison.a);
      if (others === undefined) {
        others = new Map();
        byPair.set(comparison.a, others);
      }
      let seen = others.get(comparison.b);
      if (seen === undefined) {
        seen = [];
        others.set(comparison.b, seen);
        order.push([comparison.a, comparison.b, seen]);
      }
      seen.push({
        task: cell.task,
        repeat: cell.repeat,
        verdict: comparison.verdict,
        sign: comparison.effect.sign,
        delta_rate: comparison.effect.delta_rate,
        leads: comparison.effect.leads,
      });
    }
  }
  return order.map(([a, b, seen]) => {
    // `abs`, written out: `Math.abs` and a helper that returns a number both make a whole float an int.
    const signs = seen.map((c) => c.sign);
    const nonzero = new Set(signs.filter((s) => s !== 0));
    const rates = seen.map((c) => (c.delta_rate < 0 ? (pySub(0, c.delta_rate) as number) : c.delta_rate));
    return {
      a,
      b,
      cells: seen,
      signs,
      ties: signs.filter((s) => s === 0).length,
      conflicting: nonzero.size > 1,
      directional: nonzero.size === 1,
      leads: nonzero.size === 1 ? (nonzero.has(1) ? a : b) : null,
      abs_delta_rate_min: least(rates),
      abs_delta_rate_max: most(rates),
    };
  });
}
