// J103-U3: every form that proves a plain object (`type(x) is dict`) or a finite number, each beside
// its general twin, which the compiler lowers as before J103-U3 (the guard is a call, `isObj` or
// `isNum`; a fresh object goes through `id`, whose answer proves nothing). Both run over one value
// grid (tests/j103_u3.rs); the twins must answer alike, and Node must answer what Python answers.

function isObj(v: unknown): boolean {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isNum(v: unknown): boolean {
  return typeof v === 'number';
}

function id(v: any): any {
  return v;
}

export class Pt {
  a = 7;
  b = 'pt';
}

export function makePt(): Pt {
  return new Pt();
}

export function makeMap(): Map<string, number> {
  return new Map([['a', 1]]);
}

// (1) `if (<object guard>) A else B`, A reads the object by name, alias and literal key.
export function readSplit(x: unknown, y: unknown): unknown[] {
  if (typeof x === 'object' && x !== null && !Array.isArray(x)) {
    const r = x as Record<string, unknown>;
    return [r.a, r.b, r['1'], typeof r.k, r.a === y, y];
  } else {
    return ['no', y];
  }
}

export function readGeneral(x: unknown, y: unknown): unknown[] {
  if (isObj(x)) {
    const r = x as Record<string, unknown>;
    return [r.a, r.b, r['1'], typeof r.k, r.a === y, y];
  } else {
    return ['no', y];
  }
}

// (2) The rest of the block after `if (<not an object>) return`.
export function restSplit(x: unknown, y: unknown): unknown[] {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return ['no', y];
  const r = x as Record<string, unknown>;
  const out: unknown[] = [r.a];
  if (r.b !== undefined) out.push(r.b);
  out.push(r['1'], y);
  return out;
}

export function restGeneral(x: unknown, y: unknown): unknown[] {
  if (!isObj(x)) return ['no', y];
  const r = x as Record<string, unknown>;
  const out: unknown[] = [r.a];
  if (r.b !== undefined) out.push(r.b);
  out.push(r['1'], y);
  return out;
}

// (3) `continue` in a loop, as `spent` reads its lines.
export function loopSplit(x: unknown, y: unknown): unknown[] {
  const out: unknown[] = [];
  for (const line of [x, y]) {
    if (typeof line !== 'object' || line === null || Array.isArray(line)) continue;
    const record = line as Record<string, unknown>;
    if (record.a === undefined) continue;
    out.push(record.a, record.b);
  }
  return out;
}

export function loopGeneral(x: unknown, y: unknown): unknown[] {
  const out: unknown[] = [];
  for (const line of [x, y]) {
    if (!isObj(line)) continue;
    const record = line as Record<string, unknown>;
    if (record.a === undefined) continue;
    out.push(record.a, record.b);
  }
  return out;
}

// (4) Names `Object.prototype` holds, read off a proven object: never the fast read (the others,
// `constructor`, `toString` and the rest, are refused as a method read as a value).
export function protoSplit(x: unknown, y: unknown): unknown[] {
  if (typeof x === 'object' && x !== null && !Array.isArray(x)) {
    const r = x as Record<string, unknown>;
    return [r.a, r['__proto__'], y];
  }
  return ['no', y];
}

export function protoGeneral(x: unknown, y: unknown): unknown[] {
  if (isObj(x)) {
    const r = x as Record<string, unknown>;
    return [r.a, r['__proto__'], y];
  }
  return ['no', y];
}

// (5) A fresh object a `.map` callback makes, read back by the call that made it (`rank`).
export function freshSplit(x: unknown, y: unknown): unknown[] {
  const keyed = [x, y].map((e) => {
    const k = typeof e;
    return { k, e };
  });
  const out: unknown[] = keyed.map((p) => p.k);
  if (keyed.every((p) => typeof p.k === 'string')) {
    out.push(...keyed.sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0)).map((p) => p.e));
  }
  const a = [...keyed];
  out.push(a.length, a[0].e === x);
  return out;
}

export function freshGeneral(x: unknown, y: unknown): unknown[] {
  const keyed = [x, y].map((e) => {
    const k = typeof e;
    return id({ k, e });
  });
  const out: unknown[] = keyed.map((p) => p.k);
  if (keyed.every((p) => typeof p.k === 'string')) {
    out.push(...keyed.sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0)).map((p) => p.e));
  }
  const a = [...keyed];
  out.push(a.length, a[0].e === x);
  return out;
}

// (6) `Number.isFinite(x)` returned on, then `BigInt(Math.trunc(x))` (`spent`'s `total`), with and
// without `x >= 0`.
export function finiteSplit(x: unknown, y: unknown): unknown[] {
  if (typeof x !== 'number') return ['no', y];
  if (!Number.isFinite(x)) return ['inf', y];
  const out: unknown[] = [BigInt(Math.trunc(x))];
  if (x >= 0) out.push(BigInt(Math.trunc(x)));
  return out;
}

export function finiteGeneral(x: unknown, y: unknown): unknown[] {
  if (!isNum(x)) return ['no', y];
  const n = x as number;
  if (!Number.isFinite(n)) return ['inf', y];
  const out: unknown[] = [BigInt(Math.trunc(n))];
  if (n >= 0) out.push(BigInt(Math.trunc(n)));
  return out;
}

// (7) `spent`'s whole `total`: a split loop line, its finite numbers summed as BigInt.
export function totalSplit(x: unknown, y: unknown): bigint | null {
  let sum = 0n;
  for (const line of [x, y]) {
    if (typeof line !== 'object' || line === null || Array.isArray(line)) continue;
    const value = (line as Record<string, unknown>).a;
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) return null;
      if (value >= 0) sum += BigInt(Math.trunc(value));
    } else if (typeof value === 'bigint' && value >= 0n) sum += value;
  }
  return sum;
}

export function totalGeneral(x: unknown, y: unknown): bigint | null {
  let sum = 0n;
  for (const line of [x, y]) {
    if (!isObj(line)) continue;
    const value = (line as Record<string, unknown>).a;
    if (isNum(value)) {
      const n = value as number;
      if (!Number.isFinite(n)) return null;
      if (n >= 0) sum += BigInt(Math.trunc(n));
    } else if (typeof value === 'bigint' && value >= 0n) sum += value;
  }
  return sum;
}

// (8) A callback that returns a fresh object on one path and its argument on another: what `.map`
// answers is not proven a list of objects, so its elements read as before.
export function mixedSplit(x: unknown, y: unknown): unknown[] {
  const keyed = [x, y].map((e) => {
    if (typeof e === 'number') return { k: e };
    return e;
  });
  return keyed.map((p) => (p as any).k);
}

export function mixedGeneral(x: unknown, y: unknown): unknown[] {
  const keyed = [x, y].map((e) => {
    if (typeof e === 'number') return id({ k: e });
    return e;
  });
  return keyed.map((p) => (p as any).k);
}

// (9) The array `sort` answers, held and changed: the list it sorted is not proven any more.
export function heldSplit(x: unknown, y: unknown): unknown[] {
  const keyed = [x, y].map((e) => {
    return { k: typeof e, e };
  });
  const sorted: any[] = keyed.sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0));
  sorted[0] = y;
  return keyed.map((p) => p.k);
}

export function heldGeneral(x: unknown, y: unknown): unknown[] {
  const keyed = [x, y].map((e) => {
    return id({ k: typeof e, e });
  });
  const sorted: any[] = keyed.sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0));
  sorted[0] = y;
  return keyed.map((p) => p.k);
}

// (10) `BigInt(Math.trunc(x))` where `Number.isFinite(x)` was true is returned on: `x` not finite.
export function infSplit(x: unknown, y: unknown): unknown {
  if (typeof x !== 'number') return y;
  if (Number.isFinite(x)) return 0;
  return BigInt(Math.trunc(x));
}

export function infGeneral(x: unknown, y: unknown): unknown {
  if (!isNum(x)) return y;
  const n = x as number;
  if (Number.isFinite(n)) return 0;
  return BigInt(Math.trunc(n));
}
