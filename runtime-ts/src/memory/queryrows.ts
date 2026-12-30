/**
 * The saved queries of a store, held between recalls and laid over the rows of a pool.
 *
 * `layerQueries` answers what `layerTerms` answers for the same files. It reads the sidecar once
 * per recall and takes the sha1 and the entries from the same bytes. Held entries are used only
 * while that sha1 and the stamp of the cache file are the ones they were read under; the stamp is
 * taken BEFORE the cache is read, so a cache replaced meanwhile is read again by the next recall.
 */
import { createHash } from 'node:crypto';
import * as fs from '../osfs.js';

import { readRegular } from '../regularfile.js';
import { statStamp } from '../storage/statstamp.js';
import { flatOf, layerTermsOf, type Row, sidecarPath, termCount, termsPath } from './queries.js';

/**
 * One store's saved queries against the rows of its pool: the rows each entry stands for, the
 * token total over those rows, and each term's runs. An entry without a row counts nowhere; an
 * entry whose name two rows bear counts twice.
 */
export class QuerySide {
  readonly names: readonly string[];
  readonly free: boolean;
  readonly total: number;
  private readonly held: LayerQueries;
  private readonly rowsOf: ReadonlyArray<readonly number[]>;
  private readonly counts: readonly number[];
  constructor(held: LayerQueries, names: readonly string[], free: boolean) {
    const rowsOf: number[][] = held.rows.map(() => []);
    const counts: number[] = [];
    let total = 0;
    for (let i = 0; i < names.length; i += 1) {
      const name = names[i]!;
      const e = free && name === '' ? undefined : held.entryOf.get(name);
      if (e === undefined) {
        counts.push(0.0);
        continue;
      }
      const count = held.rows[e]![1];
      rowsOf[e]!.push(i);
      counts.push(count);
      total += count;
    }
    this.held = held;
    this.names = [...names]; // a copy: the caller may change its array in place
    this.free = free;
    this.rowsOf = rowsOf;
    this.counts = counts;
    this.total = total;
  }
  /** The token count of `row`'s entry; 0 without one. */
  lengthOf(row: number): number {
    return this.counts[row] ?? 0.0;
  }
  /** Append the token count of every row. */
  lengths(into: number[]): void {
    for (const count of this.counts) into.push(count);
  }
  /** Append `[row + offset, 1, count]` for each row that holds `t`, ascending; how many there are. */
  runs(t: string, offset: number, into: number[]): number {
    const post = this.held.postings(t);
    const from = into.length;
    let last = -1;
    let sorted = true;
    for (let j = 0; j < post.length; j += 2) {
      for (const row of this.rowsOf[post[j]!]!) {
        if (row < last) sorted = false;
        last = row;
        into.push(row + offset, 1, post[j + 1]!);
      }
    }
    if (!sorted) {
      const hits: Array<[number, number]> = [];
      for (let j = from; j < into.length; j += 3) hits.push([into[j]!, into[j + 2]!]);
      hits.sort((x, y) => x[0] - y[0]);
      into.length = from;
      for (const [row, c] of hits) into.push(row, 1, c);
    }
    return (into.length - from) / 3;
  }
}

/** One store's entries, as `layerTerms` gives them. */
export class LayerQueries {
  readonly rows: readonly Row[];
  readonly entryOf: ReadonlyMap<string, number>;
  /** How many recalls these entries have served. */
  uses = 1;
  private table: Map<string, number[]> | null = null;
  private last: QuerySide | null = null;
  constructor(terms: ReadonlyMap<string, Row>) {
    const rows: Row[] = [];
    const entryOf = new Map<string, number>();
    for (const [name, row] of terms) {
      entryOf.set(name, rows.length);
      rows.push(row);
    }
    this.rows = rows;
    this.entryOf = entryOf;
  }
  /** `layerTerms(...).get(name) ?? null`. */
  row(name: string): Row | null {
    const e = this.entryOf.get(name);
    return e === undefined ? null : this.rows[e]!;
  }
  /**
   * `[entry, count, ...]` of the entries that hold `t`. The first recall scans them, so a process
   * that asks once builds nothing; from the second on a table answers.
   */
  postings(t: string): readonly number[] {
    if (this.uses > 1) {
      if (this.table === null) this.table = tableOf(this.rows);
      return this.table.get(t) ?? [];
    }
    const out: number[] = [];
    for (let e = 0; e < this.rows.length; e += 1) {
      const c = termCount(this.rows[e]!, t);
      if (c !== undefined) out.push(e, c);
    }
    return out;
  }
  /**
   * These entries against a pool's `names`, kept while the names are equal. `free`: the rows are
   * those of the index, where `''` marks a row without a fact; otherwise `''` is a name.
   */
  side(names: readonly string[], free = false): QuerySide {
    const last = this.last;
    if (last !== null && last.free === free && sameNames(last.names, names)) return last;
    const made = new QuerySide(this, names, free);
    this.last = made;
    return made;
  }
}

function tableOf(rows: readonly Row[]): Map<string, number[]> {
  const table = new Map<string, number[]>();
  for (let e = 0; e < rows.length; e += 1) {
    const flat = flatOf(rows[e]![0]);
    for (let j = 0; j < flat.length; j += 2) {
      const t = flat[j] as string;
      const c = (flat[j + 1] as number) + 0; // `+ 0`: a `-0` count is 0
      const list = table.get(t);
      if (list === undefined) table.set(t, [e, c]);
      else if (list[list.length - 2] !== e) list.push(e, c); // a term's first count is the one read
    }
  }
  return table;
}

function sameNames(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

/** By cache path: `[sha1 of the sidecar, stamp of the cache file, entries]`. */
const HELD = new Map<string, [string, string, LayerQueries]>();
const HELD_MAX = 8;

/** `layerTerms(home, root)` as `LayerQueries`; `null` when the store has no saved query. Never throws. */
export function layerQueries(home: string, root: string): LayerQueries | null {
  let raw: Buffer;
  try {
    const sidecar = sidecarPath(home, root);
    // Most stores have none, and every recall asks: a refused read costs an Error.
    if (!fs.existsSync(sidecar)) return null;
    raw = readRegular(sidecar);
  } catch {
    return null;
  }
  const sha = createHash('sha1').update(raw).digest('hex');
  const cache = termsPath(home, root);
  let stamp = '';
  try {
    stamp = statStamp(cache);
  } catch {
    /* no cache file: nothing to hold the entries under */
  }
  let entries: LayerQueries;
  const held = HELD.get(cache);
  if (held !== undefined && held[0] === sha && held[1] === stamp) {
    entries = held[2];
    entries.uses += 1;
  } else {
    entries = new LayerQueries(layerTermsOf(raw, sha, cache));
    HELD.delete(cache);
    if (stamp !== '') {
      if (HELD.size >= HELD_MAX) HELD.clear();
      HELD.set(cache, [sha, stamp, entries]);
    }
  }
  return entries.rows.length === 0 ? null : entries;
}
