// J103-U2: every form `typeof x === 'number'` splits (tests/j103_u2.rs), each beside its general twin,
// whose guard is a call (`isNum`), so the compiler lowers it as before J103-U2. Both run over one
// value grid; the twins must answer alike, and Node must answer what Python answers.

function isNum(v: unknown): boolean {
  return typeof v === 'number';
}

// What every narrowed copy reads of `x` (and of `y`, split inside it).
function facts(x: number, y: unknown, out: unknown[]): void {
  out.push(Number.isFinite(x), Number.isInteger(x), Math.trunc(x), x === 1, x === 0);
  try {
    out.push(BigInt(x));
  } catch (e) {
    out.push('threw');
  }
  out.push(x < 0, x <= 0, x > 0, x >= 0);
}

// (1) `if (typeof x === 'number') A else B`, `y` split inside A.
export function posSplit(x: unknown, y: unknown): unknown[] {
  const out: unknown[] = [];
  if (typeof x === 'number') {
    out.push(Number.isFinite(x), Number.isInteger(x), Math.trunc(x), x === 1, x === 0.5);
    try {
      out.push(BigInt(x));
    } catch (e) {
      out.push('threw');
    }
    if (typeof y === 'number') {
      out.push(x < y, x <= y, x > y, x >= y, x === y, Math.trunc(y), Number.isFinite(y));
    } else {
      out.push('y?');
    }
    facts(x, y, out);
  } else {
    out.push('not a number');
  }
  return out;
}

export function posGeneral(x: unknown, y: unknown): unknown[] {
  const out: unknown[] = [];
  if (isNum(x)) {
    const n = x as number;
    out.push(Number.isFinite(n), Number.isInteger(n), Math.trunc(n), n === 1, n === 0.5);
    try {
      out.push(BigInt(n));
    } catch (e) {
      out.push('threw');
    }
    if (isNum(y)) {
      const m = y as number;
      out.push(n < m, n <= m, n > m, n >= m, n === m, Math.trunc(m), Number.isFinite(m));
    } else {
      out.push('y?');
    }
    facts(n, y, out);
  } else {
    out.push('not a number');
  }
  return out;
}

// (2) `if (typeof x !== 'number') continue;` in a loop: the rest of the body is split.
export function continueSplit(x: unknown, y: unknown): unknown[] {
  const out: unknown[] = [];
  for (const v of [x, y]) {
    if (typeof v !== 'number') {
      out.push('skip');
      continue;
    }
    const half = Math.trunc(v);
    out.push(half, Number.isFinite(v), v >= 0);
    out.push([1, 2].map((k) => k + v));
  }
  return out;
}

export function continueGeneral(x: unknown, y: unknown): unknown[] {
  const out: unknown[] = [];
  for (const w of [x, y]) {
    if (!isNum(w)) {
      out.push('skip');
      continue;
    }
    const v = w as number;
    const half = Math.trunc(v);
    out.push(half, Number.isFinite(v), v >= 0);
    out.push([1, 2].map((k) => k + v));
  }
  return out;
}

// (3) `if (typeof x !== 'number') return ...;` then the rest, with a closure in it.
export function returnSplit(x: unknown, y: unknown): unknown {
  if (typeof x !== 'number') return ['no', y];
  const plus = (k: number): number => k + x;
  return [plus(1), Number.isInteger(x), x > 0.5, Math.trunc(x)];
}

export function returnGeneral(x: unknown, y: unknown): unknown {
  if (!isNum(x)) return ['no', y];
  const n = x as number;
  const plus = (k: number): number => k + n;
  return [plus(1), Number.isInteger(n), n > 0.5, Math.trunc(n)];
}

// (4) `if (typeof x !== 'number') B else A`: A is split.
export function elseSplit(x: unknown, y: unknown): unknown {
  if (typeof x !== 'number') {
    return 'no';
  } else {
    return [Number.isFinite(x), x <= 0, x === -1];
  }
}

export function elseGeneral(x: unknown, y: unknown): unknown {
  if (!isNum(x)) {
    return 'no';
  } else {
    const n = x as number;
    return [Number.isFinite(n), n <= 0, n === -1];
  }
}

// (5) The BigInt accumulator (`experiment.ts`'s `spent`): `sum` is an exact `_JsBigInt` throughout.
export function sumSplit(x: unknown, y: unknown): unknown {
  let sum = 0n;
  for (const value of [x, y, x]) {
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) return null;
      if (value >= 0) sum += BigInt(Math.trunc(value));
    } else if (typeof value === 'bigint' && value >= 0n) sum += value;
  }
  return sum;
}

export function sumGeneral(x: unknown, y: unknown): unknown {
  let sum = 0n;
  for (const v of [x, y, x]) {
    if (isNum(v)) {
      const value = v as number;
      if (!Number.isFinite(value)) return null;
      if (value >= 0) sum += BigInt(Math.trunc(value));
    } else if (typeof v === 'bigint' && v >= 0n) sum += v;
  }
  return sum;
}

// (6) An `else if` consequent runs under what its own test proves (here `x` a string), and no
// further: the final `else` reads `x` as before.
function isStr(v: unknown): boolean {
  return typeof v === 'string';
}

export function elifSplit(x: unknown, y: unknown): unknown {
  if (typeof x === 'number') {
    return ['n', Math.trunc(x)];
  } else if (typeof x === 'string') {
    return [x.length, x.slice(1), y];
  } else {
    try {
      return [(x as string).length];
    } catch (e) {
      return 'threw';
    }
  }
}

export function elifGeneral(x: unknown, y: unknown): unknown {
  if (isNum(x)) {
    return ['n', Math.trunc(x as number)];
  } else if (isStr(x)) {
    const s = x as string;
    return [s.length, s.slice(1), y];
  } else {
    try {
      return [(x as string).length];
    } catch (e) {
      return 'threw';
    }
  }
}

// (7) `+` of an exact BigInt and a value not proven one keeps `_js_add` (a string concatenates).
export function mixedAdd(x: unknown, y: unknown): unknown {
  const start = 1n;
  try {
    return start + (y as bigint);
  } catch (e) {
    return 'threw';
  }
}
