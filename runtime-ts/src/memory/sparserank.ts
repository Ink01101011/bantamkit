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

/** The weight of each of `rows`: what `poolWeights` holds there. */
function weightsAt(p: Pool, rows: readonly number[], usage: Weights, context: Weights | null): number[] {
  const into: number[] = [];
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
  return into;
}

/** Set `segs`' lists, in order, to those of `runs` from `at` on. */
function takeRuns(segs: Map<string, number[]>, runs: ReadonlyArray<readonly number[]>, at: number): void {
  let k = at;
  for (const t of [...segs.keys()]) {
    segs.set(t, runs[k]! as number[]);
    k += 1;
  }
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
 * `live` is each readable pool with its layer, and with its `order` if it has `rowOf`; `weigh` weighs every row of a pool. `usage` is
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
  const broad = [...df.values(), ...sideDf.values()].some((d) => d > rowCount * MAX_SHARE);
  const cut = broad ? null : projectRuns([...segs.values(), ...sideSegs.values()], rowCount, MAX_SHARE);
  const ids = cut === null ? null : cut.ids;
  const sideLengths: number[] = [];
  const picked: number[][] = starts.map(() => []);
  const sideHit = [...sideSegs.values()].some((seg) => seg.length > 0);
  if (ids === null) {
    for (let k = 0; sideHit && k < live.length; k += 1) {
      const p: Pool = live[k]![1];
      const side = held[k]!;
      if (side !== null) side.lengths(sideLengths);
      else for (const _ of p.names) sideLengths.push(0.0);
    }
  } else {
    if (ids.length === 0) return { ids, starts, scores: [], weights: [] };
    takeRuns(segs, cut!.runs, 0);
    takeRuns(sideSegs, cut!.runs, segs.size);
    let k = 0;
    for (const id of ids) {
      while (k + 1 < starts.length && starts[k + 1]! <= id) k += 1;
      const row = id - starts[k]!;
      const side = held[k]!;
      picked[k]!.push(row);
      if (sideHit) sideLengths.push(side === null ? 0.0 : side.lengthOf(row));
    }
  }
  const lengths = joined(live.map(([, p], k) => (ids === null ? p.lengths : picked[k]!.map((row) => p.lengths[row]!))));
  const scores = bm25Segments(q, n, total, df, lengths, segs);
  // Saved queries that share no term with the prompt add 0.0 to every score.
  if (sideHit) {
    const more = bm25Segments(prompt, facts, sideTotal, sideDf, sideLengths, sideSegs);
    for (let i = 0; i < more.length; i += 1) scores[i] = scores[i]! + QUERY_WEIGHT * more[i]!;
  }
  const used = usage();
  const weights = live.map(([, p], k) => (ids === null ? weigh(p, used, context) : weightsAt(p, picked[k]!, used, context)));
  return { ids, starts, scores, weights: joined(weights) };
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
  const { ids, scores, weights } = got;
  if (live.every(([, p]) => (p.rowOf ?? null) === null)) return new Ranking().placed(live, got, rankColumns(scores, weights, ratio, floor), null);
  if (ids !== null) return new Ranking().placed(live, got, rankColumns(scores, weights, ratio, floor, nameTies(live, got.starts, ids)), null);
  // Scored in name order, equal scores stand right as they are.
  const order = nameOrder(live, got.starts);
  return new Ranking().placed(live, got, rankColumns(inParts(scores, order), inParts(weights, order), ratio, floor), order);
}

/** `[row, rows, new row]`: rows that stand together before and after a pool is put in a new order. */
export type Part = readonly [number, number, number];

/** `column` with its rows as `parts` say, in the order of `parts`. */
export function inParts<T>(column: readonly T[], parts: readonly Part[]): T[] {
  return parts.flatMap(([from, rows]) => column.slice(from, from + rows));
}

/** The ids of the joined pools by layer, then by name, without the free rows. */
function nameOrder(live: ReadonlyArray<readonly [number, Pool]>, starts: readonly number[]): readonly Part[] {
  const out: Part[] = [];
  let to = 0;
  live.forEach(([, held], k) => {
    const p: Pool = held;
    for (const [from, rows] of p.order?.parts ?? [[0, p.names.length]]) {
      out.push([starts[k]! + from!, rows!, to]);
      to += rows!;
    }
  });
  return out;
}

/** Where equal scores of `ids` stand: by layer, then by row, or by name in a pool whose rows are in no order. */
function nameTies(
  live: ReadonlyArray<readonly [number, Pool]>,
  starts: readonly number[],
  ids: readonly number[],
): { place: number[]; names: string[] } {
  const place: number[] = [];
  const names: string[] = [];
  let k = 0;
  for (const id of ids) {
    while (k + 1 < starts.length && starts[k + 1]! <= id) k += 1;
    const p: Pool = live[k]![1];
    place.push((p.rowOf ?? null) === null ? id : starts[k]!);
    names.push(p.names[id - starts[k]!]!);
  }
  return { place, names };
}

/**
 * A class for its method alone: a generator function whose result is handed on fails at its end in the compiled Python
 * package, a generator method does not. An object with `[Symbol.iterator]` makes every object of the package slower there.
 */
class Ranking {
  /** `[layer, row]` of each of `best`, in the numbering of `order` if there is one; made when read: a recall reads the first few. */
  *placed(
    live: ReadonlyArray<readonly [number, Pool]>,
    got: Scored,
    best: readonly number[],
    order: readonly Part[] | null,
  ): Generator<[number, number]> {
    const { ids, starts } = got;
    for (const g of best) {
      let id = ids === null ? g : ids[g]!;
      if (order !== null) {
        let lo = 0;
        let hi = order.length - 1;
        while (lo < hi) {
          const mid = (lo + hi + 1) >> 1;
          if (order[mid]![2] <= g) lo = mid;
          else hi = mid - 1;
        }
        id = order[lo]![0] + g - order[lo]![2];
      }
      let k = starts.length - 1;
      while (starts[k]! > id) k -= 1;
      yield [live[k]![0], id - starts[k]!];
    }
  }
}
