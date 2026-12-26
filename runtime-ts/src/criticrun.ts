/**
 * The run of `criticreplay` (§6.3): guard 2 over a whole bar, the guarded family of (variant, point,
 * cell) units, and their replay.
 *
 * #316 J105-PT64: written once here and compiled to Python by crabpot
 * (`runtime-py/src/bantamkit/_generated/criticrun.py`). The fields of the classes are spelled as
 * Python's. A tuple key `(task, repeat)` is two Maps, one in the other, as in `criticstats.ts`.
 */
import type { ModelClient } from './client.js';
import { pyBool, pyEq, pyGet, pyStr } from './contractseams.js';
import {
  applyPoint,
  guardUnion,
  movedWords,
  PerturbationError,
  pointAdmissibilityViolations,
  READINGS,
  sha256Text,
  transform,
  wordSet,
  type Manifest,
  type Point,
} from './criticpoints.js';
import { sortedIds, tellRow } from './criticseams.js';
import { BAR, GUARD_DECISION_RULE, ReplayRow, RunResult, type GuardTable, type PointWords } from './criticstats.js';
import { RubricVariant } from './criticvariants.js';
import { modelOf, replayVerdicts, type Case, type Verdict } from './criticverdict.js';
import { Rubric } from './critique.js';
import { pySorted } from './evalloopseams.js';
import { pyReprAny, pyType } from './evalseams.js';
import { cmpCodepoint } from './pysem.js';

/**
 * What a run does with a point that breaks guard 2 on a cell: measure it and record the taint, or
 * refuse before any spend. `warn` is the default: eight of the twenty screened cells break it, the
 * canonical one among them, and a run that aborts there measures nothing.
 */
export const GUARD_MODES: readonly string[] = ['warn', 'error'];

/** The `ref` of a variant made of a bare `Rubric`: no path and no git ref to record. */
export const IN_MEMORY_REF = '<in-memory>';

// ---- guard 2 over a whole bar, before a request goes out (§3.3) ----

/** (task, repeat) -> point id -> reading -> shared words, of the pairs a reading flags. */
export type HitTable = Map<string, Map<number, Map<string, Record<string, string[]>>>>;

function refuseMode(mode: unknown): void {
  if (!GUARD_MODES.some((known) => pyEq(known, mode))) {
    throw new PerturbationError(`unknown guard mode ${pyReprAny(mode)}; expected one of ('warn', 'error')`);
  }
}

/** The words of one cell's prompt and answer, read when first asked for. */
class CellWords {
  cell: Case;
  held: Set<string> | null;

  constructor(cell: Case) {
    this.cell = cell;
    this.held = null;
  }

  words(): Set<string> {
    this.held ??= new Set([...wordSet(this.cell.prompt), ...wordSet(this.cell.output)]);
    return this.held;
  }
}

/** The words one point moves on each template: they do not depend on the cell, so they are read once. */
class Moves {
  point: Point;
  known: Record<string, string[]>[];

  constructor(point: Point) {
    this.point = point;
    this.known = [];
  }

  on(at: number, base: string): Record<string, string[]> {
    // An absent anchor: this point moves nothing there.
    if (at === this.known.length) this.known.push(movedWords(this.point, base, transform(this.point, base) ?? base));
    return this.known[at]!;
  }
}

/**
 * What one point moves of one cell on any of the templates: a word that moves on one variant moves.
 * The union over the templates of `cellGuardViolations`.
 */
function hitOf(
  move: Moves,
  cell: CellWords,
  templates: readonly (readonly [string, string])[],
): Record<string, string[]> {
  const hit: Record<string, string[]> = {};
  for (const reading of READINGS) hit[reading] = [];
  for (const [at, template] of templates.entries()) {
    const moved = move.on(at, template[1]);
    const held = cell.words();
    for (const reading of READINGS) hit[reading]!.push(...moved[reading]!.filter((word) => held.has(word)));
  }
  for (const reading of READINGS) hit[reading] = [...new Set(hit[reading]!)].sort(cmpCodepoint);
  return hit;
}

function namedHits(table: HitTable): string {
  const named: string[] = [];
  for (const task of pySorted([...table.keys()]) as string[]) {
    const repeats = table.get(task)!;
    for (const repeat of [...repeats.keys()].sort((a, b) => a - b)) {
      const hits = repeats.get(repeat)!;
      for (const id of sortedIds([...hits.keys()]) as string[]) {
        const hit = hits.get(id)!;
        const readings = READINGS.map((reading) => `${reading}=${pyStr(hit[reading]!)}`).join(', ');
        named.push(`${pyStr(task)} r${pyStr(repeat)}: ${pyStr(id)} shares ${pyStr(guardUnion(hit))} (${readings})`);
      }
    }
  }
  return named.join('; ');
}

/**
 * Guard 2 for every (point, cell), against the `[label, base template]` rows of the variants. The
 * offline audit's route: who replays calls `guardedFamily`, which hands each verdict back on the
 * rubric it belongs to. `error` refuses here, before any spend.
 */
export function guardTable(
  points: readonly Point[],
  cases: readonly Case[],
  templates: readonly (readonly [string, string])[],
  mode = 'warn',
): HitTable {
  refuseMode(mode);
  const table: HitTable = new Map();
  const moves = points.map((point) => new Moves(point));
  for (const cell of cases) {
    const words = new CellWords(cell);
    for (const move of moves) {
      const hit = hitOf(move, words, templates);
      if (guardUnion(hit).length === 0) continue;
      const repeats = table.get(cell.task) ?? new Map<number, Map<string, Record<string, string[]>>>();
      table.set(cell.task, repeats);
      const hits = repeats.get(cell.repeat) ?? new Map<string, Record<string, string[]>>();
      repeats.set(cell.repeat, hits);
      hits.set(move.point.id as string, hit);
    }
  }
  if (table.size > 0 && mode === 'error') {
    let cells = 0;
    for (const repeats of table.values()) cells += repeats.size;
    throw new PerturbationError(
      `shared-token guard (spec §3.3 step 3, guard 2) violated on ${cells} cell(s) ` +
        `— ${namedHits(table)}. Decision rule: ${GUARD_DECISION_RULE}. Re-run with the default guard ` +
        'mode to measure them anyway, with every violating row and the guard-dropped ' +
        'family recorded.',
    );
  }
  return table;
}

/** The table with each hit replaced by `words(hit)`; a pair and a cell left without words go. */
function wordTable(table: HitTable, words: (hit: Record<string, string[]>) => string[]): GuardTable {
  const out: GuardTable = new Map();
  for (const [task, repeats] of table) {
    for (const [repeat, hits] of repeats) {
      const kept: PointWords = new Map();
      for (const [id, hit] of hits) {
        const held = words(hit);
        if (held.length > 0) kept.set(id, held);
      }
      if (kept.size === 0) continue;
      const cells = out.get(task) ?? new Map<number, PointWords>();
      out.set(task, cells);
      cells.set(repeat, kept);
    }
  }
  return out;
}

// ---- the guarded family (§6.3, RB-P23) ----

/**
 * One (variant, point, cell): the exact rubric to replay, how often, and guard 2's verdict on the
 * pair. The verdict is on the object that carries the rubric, so that it is in hand before the rubric
 * is; a table beside it could be ignored without anyone knowing.
 */
export class GuardedReplay {
  variant: RubricVariant;
  point: Point;
  case: Case;
  rubric: Rubric;
  replays: number;
  /** The union of the readings: what the decision rule acts on. */
  guard_violations: string[];
  guard_readings: Record<string, string[]>;

  constructor(
    variant: RubricVariant,
    point: Point,
    cell: Case,
    rubric: Rubric,
    replays: number,
    guardViolations: string[] = [],
    guardReadings: Record<string, string[]> = {},
  ) {
    this.variant = variant;
    this.point = point;
    this.case = cell;
    this.rubric = rubric;
    this.replays = replays;
    this.guard_violations = guardViolations;
    this.guard_readings = guardReadings;
  }

  /** Guard 2 fired on this pair under at least one reading. */
  get tainted(): boolean {
    return pyBool(this.guard_violations);
  }

  /**
   * The unit's replays, the taint stamped on every verdict: recorded by default, not dropped. `replay`
   * on Python's surface: here that name is a field of `ReplayRow`, and crabpot has one of each name.
   */
  async replayOn(client: ModelClient): Promise<Verdict[]> {
    const verdicts = await replayVerdicts(client, this.rubric, this.case, this.replays);
    for (const verdict of verdicts) {
      verdict.guard_violations = [...this.guard_violations];
      const readings: Record<string, string[]> = {};
      for (const [reading, words] of Object.entries(this.guard_readings)) readings[reading] = [...words];
      verdict.guard_readings = readings;
    }
    return verdicts;
  }
}

/** Every replayable unit of one bar, and the same verdicts as tables for `summarize`. */
export class GuardedFamily {
  units: GuardedReplay[];
  dropped: Record<string, string[]>;
  selected: string[];
  labels: string[];
  threshold: number;
  cells: Case[];
  guard: GuardTable;
  guard_readings: Record<string, GuardTable>;
  guard_mode: string;

  constructor(
    units: GuardedReplay[],
    dropped: Record<string, string[]>,
    selected: string[],
    labels: string[],
    threshold: number,
    cells: Case[],
    guard: GuardTable = new Map(),
    guardReadings: Record<string, GuardTable> = {},
    guardMode = 'warn',
  ) {
    this.units = units;
    this.dropped = dropped;
    this.selected = selected;
    this.labels = labels;
    this.threshold = threshold;
    this.cells = cells;
    this.guard = guard;
    this.guard_readings = guardReadings;
    this.guard_mode = guardMode;
  }
}

/**
 * A bare `Rubric` is a variant with no file behind it: its label is its own name, its `sha256` blank,
 * for that column is of a rubric FILE's bytes.
 */
export function asVariant(entry: unknown): RubricVariant {
  if (entry instanceof RubricVariant) return entry;
  if (entry instanceof Rubric) return new RubricVariant(entry.name, IN_MEMORY_REF, IN_MEMORY_REF, entry, '');
  throw new PerturbationError(`variants must be RubricVariant or Rubric, got ${pyType(entry)}`);
}

/** Two variants of one label would both be replayed with whichever rubric was built last. */
function refuseSharedLabels(labels: readonly string[]): void {
  const shared = new Set(labels.filter((label, at) => labels.indexOf(label) !== at));
  if (shared.size === 0) return;
  const named = pySorted([...shared]).map((label) => pyReprAny(label));
  throw new PerturbationError(
    `two variants share the label ${named.join(', ')} — every ` +
      'per-label table here (templates, dropped, the rubric cache, the summary) is ' +
      'keyed on it, so both would be replayed with whichever rubric was built last. ' +
      'A bare Rubric takes its label from its name; pass RubricVariant with distinct ' +
      'labels to compare two rubrics of one name.',
  );
}

/** The one threshold of all variants. */
function commonThreshold(variants: readonly RubricVariant[]): number {
  const thresholds = [...new Set(variants.map((variant) => variant.rubric.threshold))];
  if (thresholds.length !== 1) {
    thresholds.sort((a, b) => a - b);
    throw new PerturbationError(
      `variants disagree on threshold (${pyStr(thresholds)}); pass rates across two ` +
        'different decision points are not comparable',
    );
  }
  return thresholds[0]!;
}

/** Where the manifest already materialized this label, the bytes must still be those. */
function checkMaterialization(manifest: Manifest, label: string, point: Point, template: string): void {
  const recorded = pyGet(point.variants, label, null);
  if (!pyBool(recorded) || !pyBool(pyGet(recorded, 'applicable', null))) return;
  if (pyGet(recorded, 'sha256', null) !== sha256Text(template)) {
    throw new PerturbationError(
      `point '${pyStr(point.id)}' on variant '${pyStr(label)}' does not match the manifest's ` +
        `materialized sha — ${pyStr(manifest.path)} has drifted from the rubric it describes`,
    );
  }
}

/** Point id -> template of one variant, and the ids whose anchor is absent from it. */
function variantFamily(
  variant: RubricVariant,
  points: readonly Point[],
  manifest: Manifest,
): [Map<unknown, string>, string[]] {
  const family = new Map<unknown, string>();
  const dropped: string[] = [];
  const seen = new Map<string, unknown>();
  const base = variant.rubric.prompt;
  for (const point of points) {
    // Unchecked here, for the sentence below names the variant too; the guards are the same.
    const template = applyPoint(point, base, false);
    if (template === null) {
      dropped.push(point.id as string);
      continue;
    }
    if (seen.has(template)) {
      throw new PerturbationError(
        `points '${pyStr(seen.get(template))}' and '${pyStr(point.id)}' produce the same template on variant ` +
          `'${pyStr(variant.label)}' — a point that changed nothing measures nothing`,
      );
    }
    const problems = pointAdmissibilityViolations(point, base, template);
    if (problems.length > 0) {
      throw new PerturbationError(
        `point '${pyStr(point.id)}' is inadmissible on variant '${pyStr(variant.label)}' ` +
          `(spec §3.3 step 3): it ${problems.join('; it ')} — a point that is not ` +
          'meaning-preserving measures a requirement edit, not a perturbation',
      );
    }
    seen.set(template, point.id);
    family.set(point.id, template);
    checkMaterialization(manifest, variant.label, point, template);
  }
  return [family, dropped];
}

export interface FamilyOptions {
  /** Replays of a point that is not `identity`; 1 when not given. */
  replays?: number;
  /** Replays of the `identity` point; 5 when not given. */
  identityReplays?: number;
  /** RB-P15's standing check: the `identity` point alone. */
  identityOnly?: boolean;
  /** One of `GUARD_MODES`; `warn` when not given. */
  guard?: string;
}

/**
 * (variants, points, cells) -> units that already carry their guard verdict. Everything a run decides
 * before it spends anything is decided here, in this order: the mode, the labels and the thresholds;
 * guard 2 over every (point, cell); then each variant's family, with guards 1, 3 and 4, the collision
 * check and the materialization check. A variant is a `RubricVariant` or a bare `Rubric`.
 */
export function guardedFamily(
  variants: readonly (RubricVariant | Rubric)[],
  manifest: Manifest,
  cases: readonly Case[],
  options: FamilyOptions = {},
): GuardedFamily {
  const replays = options.replays ?? 1;
  const identityReplays = options.identityReplays ?? 5;
  const identityOnly = options.identityOnly ?? false;
  const guard = options.guard === undefined ? 'warn' : options.guard;
  refuseMode(guard);
  if (!pyBool(variants)) throw new PerturbationError('nothing to replay: no rubric variants');
  if (!pyBool(cases)) throw new PerturbationError('nothing to replay: no cells');
  const taken = variants.map((entry) => asVariant(entry));
  const labels = taken.map((variant) => variant.label);
  refuseSharedLabels(labels);
  const threshold = commonThreshold(taken);
  const points = manifest.points.filter((point) => point.point_class === 'identity' || !identityOnly);
  const table = guardTable(
    points,
    cases,
    taken.map((variant): [string, string] => [variant.label, variant.rubric.prompt]),
    guard,
  );
  const readingGuards: Record<string, GuardTable> = {};
  for (const reading of READINGS) readingGuards[reading] = wordTable(table, (hit) => hit[reading]!);

  const dropped: Record<string, string[]> = {};
  const families: Map<unknown, string>[] = [];
  for (const variant of taken) {
    const [family, absent] = variantFamily(variant, points, manifest);
    families.push(family);
    dropped[variant.label] = absent;
  }
  const units: GuardedReplay[] = [];
  for (const [at, variant] of taken.entries()) {
    // One rubric a (variant, point), shared by every cell.
    const rubrics = new Map<unknown, Rubric>();
    for (const [id, template] of families[at]!) {
      rubrics.set(id, new Rubric(variant.rubric.name, threshold, template, variant.rubric.schema));
    }
    for (const cell of cases) {
      const hits = table.get(cell.task)?.get(cell.repeat);
      for (const point of points) {
        const rubric = rubrics.get(point.id);
        if (rubric === undefined) continue; // §4.1: the anchor is absent from this variant
        const hit = hits?.get(point.id as string);
        const readings: Record<string, string[]> = {};
        for (const reading of READINGS) readings[reading] = hit === undefined ? [] : [...hit[reading]!];
        const count = point.point_class === 'identity' ? identityReplays : replays;
        const words = hit === undefined ? [] : guardUnion(hit);
        units.push(new GuardedReplay(variant, point, cell, rubric, count, words, readings));
      }
    }
  }
  return new GuardedFamily(
    units,
    dropped,
    points.map((point) => point.id as string),
    labels,
    threshold,
    [...cases],
    wordTable(table, guardUnion),
    readingGuards,
    guard,
  );
}

// ---- the run (§6.3) ----

export interface ReplayOptions extends FamilyOptions {
  /** The `model` column; the client's own when not given or empty. */
  model?: string;
  /** Told each row as soon as its unit is replayed. */
  onRow?: ((row: ReplayRow) => unknown) | null;
}

/** `guardedFamily`, then the replay of each unit. Nothing is derived a second time. */
export async function run(
  client: ModelClient,
  variants: readonly (RubricVariant | Rubric)[],
  manifest: Manifest,
  cases: readonly Case[],
  options: ReplayOptions = {},
): Promise<RunResult> {
  return runFamily(client, guardedFamily(variants, manifest, cases, options), manifest.sha256, options);
}

/** The run over a family that is already made. */
export async function runFamily(
  client: ModelClient,
  family: GuardedFamily,
  manifestSha256: string,
  options: ReplayOptions = {},
): Promise<RunResult> {
  const given = options.model ?? '';
  const model = (pyBool(given) ? given : modelOf(client)) as string;
  const onRow = options.onRow ?? null;
  const rows: ReplayRow[] = [];
  for (const unit of family.units) {
    const verdicts = await unit.replayOn(client);
    for (const [at, verdict] of verdicts.entries()) {
      const row = rowOf(unit, verdict, at, model, family.threshold, manifestSha256);
      rows.push(row);
      if (onRow !== null) await tellRow(onRow, row);
    }
  }
  return new RunResult(
    rows,
    family.dropped,
    family.selected,
    family.labels,
    family.threshold,
    family.cells,
    family.guard,
    family.guard_readings,
    family.guard_mode,
  );
}

function rowOf(
  unit: GuardedReplay,
  verdict: Verdict,
  replay: number,
  model: string,
  threshold: number,
  manifestSha256: string,
): ReplayRow {
  return new ReplayRow(
    BAR,
    unit.variant.label,
    unit.variant.ref,
    unit.variant.sha256,
    unit.variant.template_sha256,
    unit.variant.derive_manifest_sha256,
    manifestSha256,
    unit.case.task,
    unit.case.seed,
    unit.case.repeat,
    model,
    unit.point.id as string,
    unit.point.point_class as string,
    unit.point.rule as string,
    replay,
    verdict.prompt_sha256,
    verdict.payload_sha256,
    verdict.payload_canonical_sha256,
    verdict.score,
    threshold,
    verdict.score >= threshold,
    verdict.feedback,
    verdict.tokens_in,
    verdict.tokens_out,
    verdict.calls,
    verdict.guard_violations,
    verdict.guard_readings,
  );
}
