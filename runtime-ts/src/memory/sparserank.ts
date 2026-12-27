/**
 * The ranking of a pooled recall over the rows that can score: those in a run of a query term, and
 * those whose saved queries hold a prompt term. Every other row scores 0.0 and the gate drops it.
 * Row counts, document frequencies and token totals stay those of the whole pool, so each score,
 * weight and place is the one a walk over every row gives.
 */
import { projectRuns } from '../octopick.js';
import { cmpCodepoint } from '../pysem.js';
import { bm25Segments, QUERY_WEIGHT, rankColumns, weightOf } from './retrieval.js';
import type { Pool, SavedQueries, SavedSide } from './store.js';

/** The share of the rows up to which picking them out is faster than scoring them all. */
export const MAX_SHARE = 0.7;
/** Whole numbers up to here add up to the same total in any order. */
const EXACT = 2 ** 53;

type Weights = ReadonlyMap<string, number>;

/** Whether a search for the name of row `i` reaches that row; always, unless the rows are damaged. */
function found(p: Pool, i: number): boolean {
  const names = p.names;
  const name = names[i]!;
  const rowOf = p.rowOf ?? null;
  if (rowOf !== null) return rowOf(name) === i;
  let lo = 0;
  let hi = names.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cmpCodepoint(names[mid]!, name) < 0) lo = mid + 1;
    else hi = mid;
  }
  if (i < lo) return false;
  hi = names.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cmpCodepoint(names[mid]!, name) <= 0) lo = mid + 1;
    else hi = mid;
  }
  return i < lo;
}

/** Append the weight of each of `rows`: what `poolWeights` holds there. */
function weightsAt(p: Pool, rows: readonly number[], usage: Weights, context: Weights | null, into: number[]): void {
  const staleIds = new Set(p.stale);
  const plain = p.typeNames.map((t) => weightOf(t, false, 0.0));
  for (const i of rows) {
    const name = p.names[i]!;
    let u = usage.get(name) ?? 0.0;
    let c = context === null ? 0.0 : (context.get(name) ?? 0.0);
    if ((u > 0.0 || c > 0.0) && !found(p, i)) {
      u = 0.0;
      c = 0.0;
    }
    if (!(u > 0.0 || c > 0.0 || staleIds.has(i))) into.push(plain[p.types[i]!]!);
    else into.push(weightOf(p.typeNames[p.types[i]!]!, staleIds.has(i), u, c));
  }
}

/** Set `segs`' lists, in order, to those of `runs` from `at` on; whether any holds a run. */
function takeRuns(segs: Map<string, number[]>, runs: ReadonlyArray<readonly number[]>, at: number): boolean {
  let hit = false;
  let k = at;
  for (const t of [...segs.keys()]) {
    const run = runs[k]!;
    if (run.length > 0) hit = true;
    segs.set(t, run as number[]);
    k += 1;
  }
  return hit;
}

/** The columns one after another; one alone is not copied. */
function joined(columns: ReadonlyArray<readonly number[]>): readonly number[] {
  if (columns.length === 1) return columns[0]!;
  const out: number[] = [];
  for (const column of columns) for (const x of column) out.push(x);
  return out;
}

/** The rows that were scored: `ids` of the joined pools, ascending, or `null` for every row. */
export interface Scored {
  readonly ids: readonly number[] | null;
  /** The first id of each pool. */
  readonly starts: readonly number[];
  readonly scores: readonly number[];
  readonly weights: readonly number[];
}

/**
 * Score and weigh the rows that can score; `null` when the caller must walk every row itself.
 * `live` is each readable pool with its layer; `weigh` weighs every row of a pool. `usage` is
 * called only when some row can score.
 */
export function scoreRows(
  live: ReadonlyArray<readonly [number, Pool]>,
  q: readonly string[],
  saved: SavedQueries | null,
  usage: () => Weights,
  context: Weights | null,
  weigh: (p: Pool, usage: Weights, context: Weights | null) => number[],
): Scored | null {
  const prompt = saved === null ? [] : saved.prompt;
  const segs = new Map<string, number[]>(q.map((t) => [t, []]));
  const df = new Map<string, number>(q.map((t) => [t, 0]));
  const sideSegs = new Map<string, number[]>(prompt.map((t) => [t, []]));
  const sideDf = new Map<string, number>(prompt.map((t) => [t, 0]));
  const starts: number[] = [];
  const held: Array<SavedSide | null> = [];
  let n = 0;
  let total = 0;
  let sideTotal = 0;
  let rowCount = 0;
  let facts = 0; // the rows that are not free
  // One pool is read as it stands; several are joined. A term asked twice counts twice: joined.
  const alone = live.length === 1 && segs.size === q.length;
  for (const [layer, pool] of live) {
    // Typed, so `p.df` is the Pool's field: `HotIndex` has a method `df`.
    const p: Pool = pool;
    n += p.n;
    total += p.total;
    starts.push(rowCount);
    for (const t of q) {
      df.set(t, df.get(t)! + (p.df.get(t) ?? 0));
      const seg = p.segs.get(t);
      if (seg === undefined) continue;
      if (alone) {
        segs.set(t, seg);
        continue;
      }
      const into = segs.get(t)!;
      for (let j = 0; j < seg.length; j += 3) into.push(seg[j]! + rowCount, seg[j + 1]!, seg[j + 2]!);
    }
    const from = saved === null ? null : saved.sides[layer]!;
    const free = (p.rowOf ?? null) !== null;
    const side = from === null ? null : from.side(p.names, free);
    held.push(side);
    if (side !== null) {
      sideTotal += side.total;
      for (const t of prompt) sideDf.set(t, sideDf.get(t)! + side.runs(t, rowCount, sideSegs.get(t)!));
    }
    rowCount += p.names.length;
    facts += free ? p.n : p.names.length;
  }
  if (sideTotal > EXACT) return null; // the order the lengths are added in could show
  // `null`: too many rows to be worth picking out, or runs that overlap. Every row is scored then.
  // One term that holds more than the share is enough to know it.
  const most = rowCount * MAX_SHARE;
  const broad = [...df.values(), ...sideDf.values()].some((d) => d > most);
  const cut = broad ? null : projectRuns([...segs.values(), ...sideSegs.values()], rowCount, MAX_SHARE);
  const ids = cut === null ? null : cut.ids;
  let lengths: readonly number[] = [];
  const sideLengths: number[] = [];
  const picked: number[][] = starts.map(() => []);
  let sideHit = false;
  if (cut === null || ids === null) {
    lengths = joined(live.map(([, p]) => p.lengths));
    sideHit = [...sideSegs.values()].some((seg) => seg.length > 0);
    for (let k = 0; sideHit && k < live.length; k += 1) {
      const p: Pool = live[k]![1];
      const side = held[k]!;
      if (side !== null) side.lengths(sideLengths);
      else for (const _ of p.names) sideLengths.push(0.0);
    }
  } else {
    if (ids.length === 0) return { ids, starts, scores: [], weights: [] };
    takeRuns(segs, cut.runs, 0);
    sideHit = takeRuns(sideSegs, cut.runs, segs.size);
    const own: number[] = [];
    let k = 0;
    for (const id of ids) {
      while (k + 1 < starts.length && starts[k + 1]! <= id) k += 1;
      const row = id - starts[k]!;
      const p: Pool = live[k]![1];
      const side = held[k]!;
      picked[k]!.push(row);
      own.push(p.lengths[row]!);
      if (sideHit) sideLengths.push(side === null ? 0.0 : side.lengthOf(row));
    }
    lengths = own;
  }
  const scores = bm25Segments(q, n, total, df, lengths, segs);
  // Saved queries that share no term with the prompt add 0.0 to every score.
  if (sideHit) {
    const more = bm25Segments(prompt, facts, sideTotal, sideDf, sideLengths, sideSegs);
    for (let i = 0; i < more.length; i += 1) scores[i] = scores[i]! + QUERY_WEIGHT * more[i]!;
  }
  const used = usage();
  if (ids === null) return { ids, starts, scores, weights: joined(live.map(([, p]) => weigh(p, used, context))) };
  const weights: number[] = [];
  for (let k = 0; k < live.length; k += 1) weightsAt(live[k]![1], picked[k]!, used, context, weights);
  return { ids, starts, scores, weights };
}

/** The admitted rows of `scoreRows` as `[layer, row]`, best first; `null` as there. */
export function sparseRanking(
  live: ReadonlyArray<readonly [number, Pool]>,
  q: readonly string[],
  saved: SavedQueries | null,
  ratio: number,
  floor: number,
  usage: () => Weights,
  context: Weights | null,
  weigh: (p: Pool, usage: Weights, context: Weights | null) => number[],
): Generator<[number, number]> | null {
  const got = scoreRows(live, q, saved, usage, context, weigh);
  if (got === null) return null;
  const tie = live.some(([, p]) => (p.rowOf ?? null) !== null) ? nameTies(live, got) : null;
  return placed(live, got, rankColumns(got.scores, got.weights, ratio, floor, tie));
}

/** Where equal scores stand: by layer, then by row, or by name in a pool whose rows are in no order. */
function nameTies(live: ReadonlyArray<readonly [number, Pool]>, got: Scored): { place: number[]; names: string[] } {
  const { ids, starts } = got;
  const place: number[] = [];
  const names: string[] = [];
  for (let k = 0; k < live.length; k += 1) {
    const p: Pool = live[k]![1];
    const start = starts[k]!;
    const free = (p.rowOf ?? null) !== null;
    for (let i = 0; i < p.names.length; i += 1) {
      place.push(free ? start : start + i);
      names.push(p.names[i]!);
    }
  }
  if (ids === null) return { place, names };
  return { place: ids.map((id) => place[id]!), names: ids.map((id) => names[id]!) };
}

/** `[layer, row]` of each of `order`, made when it is read: a recall reads the first few. */
function* placed(live: ReadonlyArray<readonly [number, Pool]>, got: Scored, order: readonly number[]): Generator<[number, number]> {
  const { ids, starts } = got;
  for (const g of order) {
    const id = ids === null ? g : ids[g]!;
    let k = starts.length - 1;
    while (starts[k]! > id) k -= 1;
    yield [live[k]![0], id - starts[k]!];
  }
}
