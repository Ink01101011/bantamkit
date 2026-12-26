/**
 * What `criticreplay` uses of CPython's `difflib`: `unified_diff` over two lists of lines, and the
 * `SequenceMatcher` below it.
 *
 * #316 J105-PT58: a port of CPython 3.12's `Lib/difflib.py`, written once here and compiled to
 * Python by crabpot (`runtime-py/src/bantamkit/_generated/pydifflib.py`). A diff is stored in the
 * perturbation manifest, so every line and header is `difflib`'s own, `autojunk` included. Not
 * ported, as no caller passes them: `isjunk`, `autojunk=False`, and the two file dates.
 */

/** `(i, j, size)`: `a[i:i+size] == b[j:j+size]`. */
export type Match = readonly [number, number, number];

/** `(tag, i1, i2, j1, j2)`: how `a[i1:i2]` becomes `b[j1:j2]`. */
export type Opcode = readonly ['equal' | 'replace' | 'delete' | 'insert', number, number, number, number];

/** A line of `b` found more often than 1% of `b` plus one, from this many lines on, is no anchor. */
const AUTOJUNK_FROM = 200;

/** `SequenceMatcher(None, a, b)` over two lists of lines. */
export class SequenceMatcher {
  readonly a: readonly string[];
  readonly b: readonly string[];
  /** Where each line of `b` stands, in order, without the popular ones. */
  readonly b2j: Map<string, number[]>;

  constructor(a: readonly string[], b: readonly string[]) {
    this.a = a;
    this.b = b;
    const b2j = new Map<string, number[]>();
    for (let j = 0; j < b.length; j += 1) {
      const line = b[j]!;
      const held = b2j.get(line);
      if (held === undefined) b2j.set(line, [j]);
      else held.push(j);
    }
    if (b.length >= AUTOJUNK_FROM) {
      const most = Math.floor(b.length / 100) + 1;
      const popular: string[] = [];
      for (const [line, places] of b2j) if (places.length > most) popular.push(line);
      for (const line of popular) b2j.delete(line);
    }
    this.b2j = b2j;
  }

  /** The longest match in `a[alo:ahi]` and `b[blo:bhi]`: the first in `a`, then the first in `b`. */
  findLongestMatch(alo: number, ahi: number, blo: number, bhi: number): Match {
    const a = this.a;
    const b = this.b;
    let besti = alo;
    let bestj = blo;
    let bestsize = 0;
    // For each j, how long the match is that ends at a[i - 1] and b[j].
    let lengths = new Map<number, number>();
    for (let i = alo; i < ahi; i += 1) {
      const next = new Map<number, number>();
      const places = this.b2j.get(a[i]!);
      if (places !== undefined) {
        for (const j of places) {
          if (j < blo) continue;
          if (j >= bhi) break;
          const k = (lengths.get(j - 1) ?? 0) + 1;
          next.set(j, k);
          if (k > bestsize) {
            besti = i - k + 1;
            bestj = j - k + 1;
            bestsize = k;
          }
        }
      }
      lengths = next;
    }
    // A popular line starts no match, but it lengthens one on either side.
    while (besti > alo && bestj > blo && a[besti - 1] === b[bestj - 1]) {
      besti -= 1;
      bestj -= 1;
      bestsize += 1;
    }
    while (besti + bestsize < ahi && bestj + bestsize < bhi && a[besti + bestsize] === b[bestj + bestsize]) {
      bestsize += 1;
    }
    return [besti, bestj, bestsize];
  }

  /** Every match in order, neighbours joined, and `(len(a), len(b), 0)` at the end. */
  getMatchingBlocks(): Match[] {
    const queue: [number, number, number, number][] = [[0, this.a.length, 0, this.b.length]];
    const found: Match[] = [];
    while (queue.length > 0) {
      const [alo, ahi, blo, bhi] = queue.pop()!;
      const match = this.findLongestMatch(alo, ahi, blo, bhi);
      const [i, j, k] = match;
      if (k > 0) {
        found.push(match);
        if (alo < i && blo < j) queue.push([alo, i, blo, j]);
        if (i + k < ahi && j + k < bhi) queue.push([i + k, ahi, j + k, bhi]);
      }
    }
    // No two matches share an `i`, so it orders them alone.
    found.sort((x, y) => x[0] - y[0]);
    const blocks: Match[] = [];
    let i1 = 0;
    let j1 = 0;
    let k1 = 0;
    for (const [i2, j2, k2] of found) {
      if (i1 + k1 === i2 && j1 + k1 === j2) {
        k1 += k2;
      } else {
        if (k1 > 0) blocks.push([i1, j1, k1]);
        i1 = i2;
        j1 = j2;
        k1 = k2;
      }
    }
    if (k1 > 0) blocks.push([i1, j1, k1]);
    blocks.push([this.a.length, this.b.length, 0]);
    return blocks;
  }

  /** The steps that turn `a` into `b`, in order, covering both from end to end. */
  getOpcodes(): Opcode[] {
    const answer: Opcode[] = [];
    let i = 0;
    let j = 0;
    for (const [ai, bj, size] of this.getMatchingBlocks()) {
      if (i < ai && j < bj) answer.push(['replace', i, ai, j, bj]);
      else if (i < ai) answer.push(['delete', i, ai, j, bj]);
      else if (j < bj) answer.push(['insert', i, ai, j, bj]);
      i = ai + size;
      j = bj + size;
      if (size > 0) answer.push(['equal', ai, i, bj, j]);
    }
    return answer;
  }

  /** The steps in groups, each with up to `n` lines of context and no long equal run inside. */
  getGroupedOpcodes(n = 3): Opcode[][] {
    const codes = this.getOpcodes();
    if (codes.length === 0) codes.push(['equal', 0, 1, 0, 1]);
    const [tag0, a1, a2, b1, b2] = codes[0]!;
    if (tag0 === 'equal') codes[0] = [tag0, Math.max(a1, a2 - n), a2, Math.max(b1, b2 - n), b2];
    const last = codes.length - 1;
    const [tagZ, y1, y2, z1, z2] = codes[last]!;
    if (tagZ === 'equal') codes[last] = [tagZ, y1, Math.min(y2, y1 + n), z1, Math.min(z2, z1 + n)];
    const groups: Opcode[][] = [];
    let group: Opcode[] = [];
    for (const [tag, start1, i2, start2, j2] of codes) {
      let i1 = start1;
      let j1 = start2;
      if (tag === 'equal' && i2 - i1 > n + n) {
        group.push([tag, i1, Math.min(i2, i1 + n), j1, Math.min(j2, j1 + n)]);
        groups.push(group);
        group = [];
        i1 = Math.max(i1, i2 - n);
        j1 = Math.max(j1, j2 - n);
      }
      group.push([tag, i1, i2, j1, j2]);
    }
    if (group.length > 0 && !(group.length === 1 && group[0]![0] === 'equal')) groups.push(group);
    return groups;
  }
}

/** A hunk's range as `diff -u` writes it: from 1, the length left out when it is 1. */
function formatRangeUnified(start: number, stop: number): string {
  const length = stop - start;
  if (length === 1) return `${start + 1}`;
  // An empty range begins at the line before it.
  return `${length === 0 ? start : start + 1},${length}`;
}

/** `list(difflib.unified_diff(a, b, fromfile, tofile, n=n, lineterm=lineterm))`. */
export function unifiedDiffLines(
  a: readonly string[],
  b: readonly string[],
  fromfile = '',
  tofile = '',
  n = 3,
  lineterm = '\n',
): string[] {
  const out: string[] = [];
  for (const group of new SequenceMatcher(a, b).getGroupedOpcodes(n)) {
    if (out.length === 0) out.push(`--- ${fromfile}${lineterm}`, `+++ ${tofile}${lineterm}`);
    const first = group[0]!;
    const last = group[group.length - 1]!;
    out.push(`@@ -${formatRangeUnified(first[1], last[2])} +${formatRangeUnified(first[3], last[4])} @@${lineterm}`);
    for (const [tag, i1, i2, j1, j2] of group) {
      if (tag === 'equal') {
        for (const line of a.slice(i1, i2)) out.push(` ${line}`);
        continue;
      }
      if (tag !== 'insert') for (const line of a.slice(i1, i2)) out.push(`-${line}`);
      if (tag !== 'delete') for (const line of b.slice(j1, j2)) out.push(`+${line}`);
    }
  }
  return out;
}
