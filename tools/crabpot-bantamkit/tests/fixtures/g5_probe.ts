/**
 * J93-3 (#316 G5: shiftworkcore, the pure half of shiftwork): the constructs and adapter rows
 * generating it needed, run by Node (which strips the types) and by the generated Python;
 * `tests/g5.rs` holds Node's printed answers (`fixtures/g5_probe.node.txt`). Compiled as a module
 * of `runtime-ts/src`, so `./pyjson.js` and `./pysem.js` are the adapter rows.
 *
 * `probe()` answers one JSON line of cases; `fuzz(n)` folds n seeded cases of each kind into
 * digests (Park-Miller, so both runtimes draw the same values).
 */
import { fromJs, reprValue, type PyValue } from './pyjson.js';
import { pyTruthy } from './pysem.js';

let seed = 1;
function next(): number {
  seed = (seed * 48271) % 2147483647;
  return seed;
}
function pick<T>(items: readonly T[]): T {
  return items[next() % items.length]!;
}

/** A digest of a string's code units, exact in both runtimes (every product below 2^53). */
function fold(h: number, text: string): number {
  let out = h;
  for (let i = 0; i < text.length; i += 1) out = (out * 31 + text.charCodeAt(i)) % 2147483647;
  return out;
}

const DOUBLES = [
  0, -0, 1, -1, 0.5, -1.5, 2.0, 1e21, 1e-7, 9007199254740991, 9007199254740992, 9007199254740993,
  -9007199254740991, -9007199254740992, 1e300, 5e-324, 1.7976931348623157e308, Infinity, -Infinity,
  NaN, 123456789.125, 0.1, 3,
];
const STRINGS = ['', 'a', 'é', '😀', '\ud800', '\udc00x', 'line\nnext', "it's", '"q"', '\\', '1', '10', '01', 'k'];
const KEYS = ['a', 'b', '1', '0', '10', '01', '-1', 'é', '😀', 'z', '2'];

function value(depth: number): unknown {
  const kind = next() % (depth > 3 ? 6 : 10);
  if (kind === 0) return null;
  if (kind === 1) return next() % 2 === 0;
  if (kind === 2) return pick(DOUBLES);
  if (kind === 3) return (next() % 2000) - 1000;
  if (kind === 4) return pick(STRINGS);
  if (kind === 5) return BigInt(next()) * BigInt(next()) * (next() % 2 === 0 ? 1n : -1n);
  if (kind === 6) {
    const items: unknown[] = [];
    const n = next() % 4;
    for (let i = 0; i < n; i += 1) items.push(value(depth + 1));
    return items;
  }
  if (kind === 7) {
    const m = new Map<unknown, unknown>();
    const n = next() % 4;
    for (let i = 0; i < n; i += 1) m.set(next() % 3 === 0 ? next() % 5 : pick(KEYS), value(depth + 1));
    return m;
  }
  const o: Record<string, unknown> = {};
  const n = next() % 4;
  for (let i = 0; i < n; i += 1) o[pick(KEYS)] = value(depth + 1);
  return o;
}

/** A plain object built key by key (an integer-like key is set in insertion order, read in JS's). */
function keyed(entries: [string, unknown][]): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  for (const [k, v] of entries) o[k] = v;
  return o;
}

/** Back to plain JS (`toJs` of pyjson.ts has no adapter row: no compiled module calls it). */
function toJs(tagged: PyValue): unknown {
  if (tagged.t === 'null') return null;
  if (tagged.t === 'int') return Number(tagged.v);
  if (tagged.t === 'list') return tagged.v.map((item) => toJs(item));
  if (tagged.t === 'dict') {
    const out: Record<string, unknown> = {};
    for (const [k, item] of tagged.v) out[k] = toJs(item);
    return out;
  }
  return tagged.v;
}

/** `fromJs` / `reprValue` / `pyTruthy` of one value and the way back, as one line. */
function lifted(v: unknown): string {
  const tagged: PyValue = fromJs(v);
  return `${reprValue(tagged)}|${JSON.stringify(toJs(tagged))}|${pyTruthy(tagged)}|${tagged.t}`;
}

function utc(ms: unknown): string {
  const d = ms as number;
  return [
    new Date(d).getUTCFullYear(),
    new Date(d).getUTCMonth(),
    new Date(d).getUTCDate(),
    new Date(d).getUTCHours(),
    new Date(d).getUTCMinutes(),
    new Date(d).getUTCSeconds(),
  ].join(',');
}

const INSTANTS: unknown[] = [
  0, -0, 1, -1, 999, -999, 1000, -1001, 86399999, 86400000, -86400000, -86400001, 951782400000,
  951868799999, 1755930000999, -62135596800000, -62135596801000, -62198755200000, 253402300799999,
  253402300800000, 8.64e15, -8.64e15, 8.64e15 + 1, -8.64e15 - 1, 1.5, -1.5, 0.9999, NaN, Infinity,
  -Infinity, true, false, null, undefined, 1152921504606846976, 4102444800000, 1709164800000, 1709251199990,
];

const INDEX_ITEMS: unknown[] = [1, '1', true, null, undefined, NaN, 0, -0, 'a', 1];
const FROMS: unknown[] = [undefined, 0, 1, -1, -3, 9, 10, 100, -100, NaN, Infinity, -Infinity, 1.7, -1.7, '2', '', null, true];

export function probe(): string {
  const out: unknown[] = [];
  // `.flatMap`: an array result spread one level, any other kept; the index and the array.
  const base = [1, 2, 3];
  out.push(base.flatMap((x) => [x, x * 10]));
  out.push(base.flatMap((x) => (x === 2 ? [] : x)));
  out.push(base.flatMap((x) => [[x]]));
  out.push(base.flatMap((x, i) => [i, x]));
  out.push(base.flatMap((x, i, a) => (a === base ? [a.length] : [-1])));
  out.push(([] as number[]).flatMap((x) => [x]));
  out.push(['a', 'b'].flatMap((s) => s));
  const grows = [1, 2];
  out.push(grows.flatMap((x) => {
    grows.push(x + 10);
    return [x];
  }));
  out.push(grows);
  const shrinks = [1, 2, 3, 4];
  out.push(shrinks.flatMap((x) => {
    shrinks.pop();
    return [x];
  }));
  out.push([1, 2].flatMap((x) => (x === 1 ? null : [undefined])));
  // `new Date(ms).getUTC<Field>()` over the edges.
  out.push(INSTANTS.map((ms) => utc(ms)));
  // `Array.prototype.indexOf` with every kind of `fromIndex`.
  const found: number[] = [];
  for (const item of INDEX_ITEMS) {
    for (const from of FROMS) found.push(INDEX_ITEMS.indexOf(item, from as number));
  }
  out.push(found);
  out.push([NaN].indexOf(NaN), [0].indexOf(-0), [-0].indexOf(0), ['x'].indexOf('x'));
  // The tag boundary's three rows over hand-picked values.
  const hand: unknown[] = [
    null, undefined, true, false, 0, -0, 1, 2.5, 9007199254740991, 9007199254740992, 1152921504606846976, 1e21,
    NaN, Infinity, -Infinity, 5n, -1180591620717411303424n, 0n, '', 'x', '\ud800', '😀', [], [1, '2', [3]], {},
    keyed([['b', 1], ['a', 2], ['1', 3], ['0', 4], ['01', 5]]), new Map<unknown, unknown>([[1, 'a'], ['1', 'b'], [true, 'c']]),
    new Map(), [new Map([['k', [1.5, null]]])],
  ];
  out.push(hand.map((v) => lifted(v)));
  return JSON.stringify(out);
}

/** n seeded cases of each kind, folded: `[lift, date, flatMap, indexOf]` digests. */
export function fuzz(n: number): string {
  seed = 20261127;
  let lift = 0;
  let date = 0;
  let flat = 0;
  let index = 0;
  for (let i = 0; i < n; i += 1) {
    lift = fold(lift, lifted(value(0)));
    const scale = pick([1, 1000, 86400000, 1e12, 8.64e15]);
    const ms = ((next() % 2000001) - 1000000) * scale + (next() % 1000) / 1000;
    date = fold(date, utc(next() % 7 === 0 ? pick(INSTANTS) : ms));
    const xs: unknown[] = [];
    const len = next() % 5;
    for (let k = 0; k < len; k += 1) xs.push(pick(INDEX_ITEMS));
    flat = fold(flat, JSON.stringify(xs.flatMap((x, k) => (k % 2 === 0 ? [x, k] : next() % 2 === 0 ? x : [[x]]))));
    index = fold(index, String(xs.indexOf(pick(INDEX_ITEMS), pick(FROMS) as number)));
  }
  return `${lift},${date},${flat},${index}`;
}
