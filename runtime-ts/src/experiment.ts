/**
 * Layer 1 — a shift-work experiment: what a candidate submitted, and how candidates rank (#265).
 *
 * Pure functions over values already read, no filesystem, no clock. `shiftwork.ts` reads the
 * checkpoint and the ledger and decides what to refuse. Written independently of
 * `runtime-py/src/bantamkit/experiment.py` and held to it by the conformance suite. Spec:
 * `docs/superpowers/specs/2026-11-03-shiftwork-experimentation-design.md`.
 *
 * A score STAYS THE STRING IT WAS REPORTED AS: compared by its value, answered by its text, so
 * the two runtimes cannot print one double two ways. Its grammar is JSON's number grammar, which
 * `Number` and Python's `float` parse to the same correctly rounded double.
 */
import { cmpCodepoint, PyKeyError, PyTypeError } from './pysem.js';

/** The declarable dimensions of `job.experiment.candidate_budget`, in the order refusals read them. */
export const CANDIDATE_DIMENSIONS = ['tokens', 'wallclock_ms'] as const;
export type CandidateDimension = (typeof CANDIDATE_DIMENSIONS)[number];

const FULL_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const NUMBER = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/;

/** A full SHA-1 or SHA-256 object name, lowercase hex: 40 or 64 characters. */
export function fullSha(ref: unknown): ref is string {
  return typeof ref === 'string' && FULL_SHA.test(ref);
}

/** The score a ref states, or null when it is not a JSON number. */
export function scoreValue(ref: unknown): number | null {
  if (typeof ref !== 'string' || !NUMBER.test(ref)) return null;
  return Number(ref);
}

export interface Entry {
  id: string;
  score: string;
  sha: string;
}

/**
 * Candidates in pick order: score in `direction`, then id. `sorted(entries, key=lambda e: (sign *
 * (score_value(e["score"]) or 0.0), e["id"]))`, comparison for comparison.
 *
 * J103-D2 (#316 G11, X1; direction Python's, J103-D1's table, Q10): every key is computed
 * first, in list order, `score` before `id`, so an entry without one raises CPython's `KeyError`
 * (`'score'`, `'id'`) at the first such entry, and an entry that is not a mapping raises the
 * `TypeError` CPython's `entry["score"]` raises for it; before, Node sorted a scoreless entry as 0
 * and threw `TypeError: b is not iterable` for a missing or numeric id. An id is compared as Python compares
 * it (`pyEq`, then `pyLt` only where `==` says the two differ): strings by code point, numbers by
 * value (`1` before `2`), and a pair `<` does not support raises CPython's `TypeError` sentence.
 *
 * When every id is a string the comparison cannot raise and the order is total, so the stable
 * library sort is the answer. Otherwise the sort is CPython's `listsort` for a single run,
 * `count_run` then `binarysort` (as `sortScored` in `memory/store.ts`, whose ruling measured it
 * against `sorted`), because WHICH pair is compared first decides the `TypeError` sentence. Past 64
 * entries CPython merges runs; that edge is `sortScored`'s and is not measured here either.
 * Where the language forces it: a JSON id `2.0` is the number 2 in JS, so a sentence naming it says
 * `int` where CPython, holding a float, says `float`.
 */
export function rank(entries: readonly Entry[], direction: string): Entry[] {
  const sign = direction === 'maximize' ? -1 : 1;
  const keyed = entries.map((e) => {
    subscriptable(e);
    if (!Object.hasOwn(e, 'score')) throw new PyKeyError('score');
    const k = sign * (scoreValue(e.score) || 0);
    if (!Object.hasOwn(e, 'id')) throw new PyKeyError('id');
    return { k, e };
  });
  if (keyed.every((x) => typeof x.e.id === 'string')) {
    // J103-D7: one `||` chain of a difference and `cmpCodepoint`, which ts2py lowers to a key sort
    // (`_js_sort_lex`). Its sign is the old comparator's on every pair: no key is NaN (a score is a
    // JSON number or 0), `x - y` of two finite doubles is 0 only when they are equal, and two equal
    // infinities give NaN, which falls to the id as `!==` did.
    return keyed.sort((a, b) => a.k - b.k || cmpCodepoint(a.e.id, b.e.id)).map((x) => x.e);
  }
  // `tuplerichcompare`: `==` down the tuple, then `<` on the first element that differs.
  const lt = (x: { k: number; e: Entry }, y: { k: number; e: Entry }): boolean =>
    x.k !== y.k ? x.k < y.k : pyEq(x.e.id, y.e.id) ? false : pyLt(x.e.id, y.e.id);
  const a = [...keyed];
  const n = a.length;
  if (n < 2) return a.map((x) => x.e);
  // `count_run`
  let run: number;
  if (lt(a[1]!, a[0]!)) {
    let i = 2;
    while (i < n && lt(a[i]!, a[i - 1]!)) i += 1;
    run = i;
    a.splice(0, run, ...a.slice(0, run).reverse());
  } else {
    let i = 2;
    while (i < n && !lt(a[i]!, a[i - 1]!)) i += 1;
    run = i;
  }
  // `binarysort`
  for (let start = run; start < n; start += 1) {
    const pivot = a[start]!;
    let l = 0;
    let r = start;
    while (l < r) {
      const p = l + ((r - l) >> 1);
      if (lt(pivot, a[p]!)) r = p;
      else l = p + 1;
    }
    a.copyWithin(l + 1, l, start);
    a[l] = pivot;
  }
  return a.map((x) => x.e);
}

/** `entry["score"]` on a value that is not a mapping: the `TypeError` CPython 3.12 raises there. */
function subscriptable(e: unknown): void {
  if (Array.isArray(e)) throw new PyTypeError('list indices must be integers or slices, not str');
  if (typeof e === 'string') throw new PyTypeError("string indices must be integers, not 'str'");
  if (typeof e !== 'object' || e === null) throw new PyTypeError(`'${pyTypeName(e)}' object is not subscriptable`);
}

/** CPython's type name for a decoded JSON value, as its `TypeError` sentences print it. */
function pyTypeName(v: unknown): string {
  if (v === null || v === undefined) return 'NoneType';
  if (typeof v === 'string') return 'str';
  if (typeof v === 'boolean') return 'bool';
  if (typeof v === 'number') return Number.isInteger(v) ? 'int' : 'float';
  if (Array.isArray(v)) return 'list';
  return 'dict';
}

/** A bool, int or float as the number CPython compares it as (`True == 1`), else null. */
function pyNumber(v: unknown): number | null {
  if (v === true) return 1;
  if (v === false) return 0;
  return typeof v === 'number' ? v : null;
}

/** CPython's `==` over decoded JSON values: never raises; across types false, but bool/int/float are one family. */
function pyEq(a: unknown, b: unknown): boolean {
  if (typeof a === 'string' || typeof b === 'string') return a === b;
  const x = pyNumber(a);
  const y = pyNumber(b);
  if (x !== null || y !== null) return x !== null && y !== null && x === y;
  if (a === null || b === null) return a === b;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) if (!pyEq(a[i], b[i])) return false;
    return true;
  }
  const p = a as Record<string, unknown>;
  const q = b as Record<string, unknown>;
  const keys = Object.keys(p);
  if (keys.length !== Object.keys(q).length) return false;
  for (const k of keys) if (!Object.hasOwn(q, k) || !pyEq(p[k], q[k])) return false;
  return true;
}

/** CPython's `<` over decoded JSON values: a pair it does not support raises its `TypeError`. */
function pyLt(a: unknown, b: unknown): boolean {
  if (typeof a === 'string' && typeof b === 'string') return cmpCodepoint(a, b) < 0;
  const x = pyNumber(a);
  const y = pyNumber(b);
  if (x !== null && y !== null) return x < y;
  if (Array.isArray(a) && Array.isArray(b)) {
    // list `<`: the first index `==` says differs decides; else the shorter list is less.
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i += 1) if (!pyEq(a[i], b[i])) return pyLt(a[i], b[i]);
    return a.length < b.length;
  }
  throw new PyTypeError(`'<' not supported between instances of '${pyTypeName(a)}' and '${pyTypeName(b)}'`);
}

/**
 * What one unit's accounting lines record, `{tokens, wallclock_ms}`. Accounting lines only (no
 * `event` key); an `uncommitted` event annuls the unit's line just above it. A figure that is not
 * a non-negative number counts 0.
 *
 * J93-2 (#316 G5): summed EXACTLY, as Python sums `int(value)`: a figure is truncated to a
 * `bigint` (an integer may arrive as one already, which `shiftwork.ts` hands over unrounded), so
 * a ledger past 2**53 is not rounded.
 *
 * J93-2F: a figure that is not finite (`Infinity`, `-Infinity`, `NaN`, or `1e400`, which parses
 * to infinity) is a hand edit no runtime writes, and the spend it belongs to is UNKNOWN: that
 * dimension is `null`, never 0 and never a number, so a budget that caps it refuses by name.
 * NaN read as 0 here, and let a candidate past its cap be briefed.
 */
export function spent(lines: readonly unknown[], unitId: string): Record<CandidateDimension, bigint | null> {
  const counted: Record<string, unknown>[] = [];
  for (const line of lines) {
    if (typeof line !== 'object' || line === null || Array.isArray(line)) continue;
    const record = line as Record<string, unknown>;
    if (record.unit !== unitId) continue;
    const event = record.event;
    if (event === 'uncommitted') {
      counted.pop();
      continue;
    }
    if (event === undefined || event === null) counted.push(record);
  }
  const total = (key: string): bigint | null => {
    let sum = 0n;
    for (const line of counted) {
      const value = line[key];
      if (typeof value === 'number') {
        if (!Number.isFinite(value)) return null;
        if (value >= 0) sum += BigInt(Math.trunc(value));
      } else if (typeof value === 'bigint' && value >= 0n) sum += value;
    }
    return sum;
  };
  return { tokens: total('tokens'), wallclock_ms: total('duration_ms') };
}
