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

/** The numbers of a run: whole triples. Their order and size are `PostingTable`'s to check. */
export function parseRun(run: string): number[] {
  let out: number[] = [];
  try {
    if (!/[^0-9,]/.test(run)) out = JSON.parse(`[${run}]`) as number[];
  } catch {
    // Not a list of numbers: `out` stays empty.
  }
  if (out.length === 0 || out.length % 3 !== 0) throw new DamagedPart('postings');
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
 * changed rows' terms are parsed. Throws `DamagedPart` when `text` is not what its print says or does not hold what
 * `before` says, and `TypeError` for a term no line can hold.
 */
export function patchPart(
  text: string,
  changes: readonly RowChange[],
  shardOf: (term: string) => number,
  part: number,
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
      entries.push([t, parseRun(text.slice(at + t.length + 1, end - 1))]);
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
