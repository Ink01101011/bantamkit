/**
 * The text of one postings part of the index, and how it changes with a row. No file is read or written here.
 *
 * A part is its print (`printOf` of everything after the print's line), then a line per term: `<term>\t<run>`, the run
 * `row,count,code,row,count,code,...` with rows ascending. A new term comes last; a term without a row has no line.
 */
import { PostingTable, type PostingEntry } from '../octopick.js';
import { printOf } from './indexdoc.js';

/** A stored text is not what was written: the index has to be built again. */
export class DamagedPart extends Error {}

/**
 * What one token of a term adds to the term's code in a row, by field. A frontmatter has at most 32,768 characters, so no
 * count reaches 2^17 and a code stays under 2^53.
 */
export const CODE_DESCRIPTION = 1;
export const CODE_NAME = 131072; // 2^17
export const CODE_KEYWORDS = 17179869184; // 2^34
const TOO_BIG = 9007199254740992; // 2^53

/** The terms of one row, each with its code, as the index holds them and as they are to be. */
export interface RowChange {
  row: number;
  before: Map<string, number>;
  after: Map<string, number>;
}

/** What no line can hold, or UTF-8 cannot carry: empty, a tab, a newline, a lone surrogate. */
const NO_TERM = /^$|[\t\n]|[\ud800-\udfff]/u;

/** `body` as the text of a part: its print, then itself. */
export function printed(body: string): string {
  return `${printOf(body)}\n${body}`;
}

/** The run of `term` in the text of a part, as text; `null` when no line has the term. */
export function termRun(text: string, term: string): string | null {
  const at = text.indexOf(`\n${term}\t`);
  if (at < 0) return null;
  const from = at + term.length + 2;
  const end = text.indexOf('\n', from);
  if (end < 0) throw new DamagedPart('postings');
  return text.slice(from, end);
}

/**
 * Whether `run` is triples: rows that ascend and are all among `rows`, a count and a code; it holds whole numbers, none
 * below 0. On the way of every recall: one number a turn, so that the loop is plain arithmetic on Python too.
 */
function isRun(run: readonly number[], rows: number): boolean {
  const n = run.length;
  let end = 0;
  let k = 0;
  for (let i = 0; i < n; i += 1) {
    const x = run[i]!;
    if (k === 0) {
      if (x < end) return false;
      end = x;
      k = 1;
    } else if (x < 1) return false;
    else if (k === 1) {
      end = end + x;
      k = 2;
    } else {
      if (x >= TOO_BIG) return false;
      k = 0;
    }
  }
  return n > 0 && k === 0 && end <= rows;
}

/** The free rows of `names`, ascending. */
export function freeRows(names: readonly string[]): number[] {
  const out: number[] = [];
  for (let i = names.indexOf(''); i >= 0; i = names.indexOf('', i + 1)) out.push(i);
  return out;
}

/** Whether `run`, whose rows ascend, names one of `free`, the free rows of `names`. */
function namesFree(run: readonly number[], names: readonly string[], free: readonly number[]): boolean {
  if (free.length * 48 > run.length) {
    for (let j = 0; j < run.length; j += 3) if (names.slice(run[j]!, run[j]! + run[j + 1]!).includes('')) return true;
    return false;
  }
  // Few against the run: each is looked up, in the last triple that starts at it or before.
  for (const row of free) {
    let low = 0;
    let high = run.length / 3;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (run[3 * mid]! <= row) low = mid + 1;
      else high = mid;
    }
    if (low > 0 && row < run[3 * low - 3]! + run[3 * low - 2]!) return true;
  }
  return false;
}

/** The numbers of a run over the rows of `names`, of which `free` are free. */
export function parseRun(run: string, names: readonly string[], free: readonly number[]): number[] {
  let out: number[] = [];
  try {
    if (!/[^0-9,]/.test(run)) out = JSON.parse(`[${run}]`) as number[];
  } catch {
    // Not a list of numbers: `out` stays empty.
  }
  if (!isRun(out, names.length) || namesFree(out, names, free)) throw new DamagedPart('postings');
  return out;
}

/** The parts in which `changes` move a term, ascending. */
export function touchedParts(changes: readonly RowChange[], shardOf: (term: string) => number): number[] {
  const out = new Set<number>();
  for (const c of changes) {
    for (const [t, code] of c.before) if (c.after.get(t) !== code) out.add(shardOf(t));
    for (const t of c.after.keys()) if (!c.before.has(t)) out.add(shardOf(t));
  }
  return [...out].sort((a, b) => a - b);
}

/**
 * `text`, the whole text of part `part`, after `changes` in their order; its print is made anew. Only the lines of the
 * changed rows' terms are parsed. `names` is the column `text` was written for, `free` its free rows. Throws
 * `DamagedPart` when `text` is not what its print says, has a run that is none or does not hold what `before` says, and
 * `TypeError` for a term no line can hold.
 */
export function patchPart(
  text: string,
  changes: readonly RowChange[],
  shardOf: (term: string) => number,
  part: number,
  names: readonly string[],
  free: readonly number[] = freeRows(names),
): string {
  const head = text.indexOf('\n') + 1;
  if (!text.endsWith('\n') || text !== printed(text.slice(head))) throw new DamagedPart('postings');
  /** Each term of the changed rows with the place of its line, start and end; a new one's place is the end of the text. */
  const places = new Map<string, [number, number]>();
  const entries: PostingEntry[] = [];
  const mine = (t: string): boolean => {
    if (shardOf(t) !== part) return false;
    if (places.has(t)) return true;
    if (NO_TERM.test(t)) throw new TypeError('invalid term');
    const at = text.indexOf(`\n${t}\t`) + 1;
    if (at === 0) places.set(t, [text.length, text.length]);
    else {
      const end = text.indexOf('\n', at) + 1;
      places.set(t, [at, end]);
      entries.push([t, parseRun(text.slice(at + t.length + 1, end - 1), names, free)]);
    }
    return true;
  };
  const befores = changes.map((c) => [...c.before.keys()].filter((t) => mine(t)));
  const afters = changes.map((c) => [...c.after].filter(([t]) => mine(t)));
  const table = PostingTable.from(entries);
  if (table === null) throw new DamagedPart('postings');
  const moved = new Set<string>();
  try {
    for (let i = 0; i < changes.length; i += 1) {
      for (const t of table.change(changes[i]!.row, befores[i]!, afters[i]!)) moved.add(t);
    }
  } catch (e) {
    throw e instanceof TypeError ? new DamagedPart('postings') : e;
  }
  // One pass over the text, however many terms moved. The sort is stable: new terms stay as they came.
  let body = '';
  let from = head;
  for (const t of [...moved].sort((a, b) => places.get(a)![0] - places.get(b)![0])) {
    const [at, end] = places.get(t)!;
    const run = table.runs(t);
    body += text.slice(from, at) + (run.length === 0 ? '' : `${t}\t${run.join(',')}\n`);
    from = end;
  }
  return printed(body + text.slice(from));
}
