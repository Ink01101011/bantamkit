/**
 * The seam of `contractrender.ts` (#316 G11, J103-D5): the CPython builtins the contract's renderers
 * apply to the values a caller hands them, so that the renderers can be written once and compiled
 * to Python (`_generated/contractrender.py`). This file is NOT compiled: each export is an
 * `[[adapter]]` row in `tools/ts2py-bantamkit/ts2py.toml` whose Python half IS the builtin
 * (`str(v)`, `int(v)`, `sep.join(v)`, `v[k]`, `v.get(k, d)`, `bool(v)`, `len(v)`, `a + b`,
 * `a - b`, `list(v)`, a three-way unpack, `json.dumps(v)`), and whose Node half below ports that
 * builtin over the values a JS caller can hold (null, a boolean, a number, a string, an array, a
 * plain object, an `Error`).
 *
 * Python is the reference (J103-D1's decision table, accepted by the owner as Q10 on 2026-12-11):
 * C7, a non-string detail is spelled by `str()` (`None`, `True`, `['a', 1]`, `{'a': 1}`), where
 * Node printed `String()` (`null`, `true`, `a,1`, `[object Object]`); C8, a record missing a key or
 * holding a value the builtin refuses raises CPython's exception, where Node printed a default
 * (`0 bytes`, `column(s) : `, `ran NaN ... operator(s)`).
 *
 * FORCED (JS numbers are doubles): `str()` reads a number as CPython reads the JSON text
 * `JSON.stringify` writes for it (an integral number under 1e21 an `int`, any other a `float`), so
 * `2.0` is `2` here and `2.0` on Python, and an integer past 2**53 is the double it arrived as. Every other answer is CPython's, its
 * exception class name (`KeyError`, `TypeError`, `ValueError`, `IndexError`, `AttributeError`,
 * `OverflowError`) and its sentence.
 */
import { dumpJson, fromJs, parseJsonIntLimited, reprValue, type PyValue } from './pyjson.js';
import { schemaFailure, type SchemaFailure } from './pyjsonschema.js';
import type { Draft } from './schemacheck.js';
import { pyRepr, pyStrip } from './pysem.js';

/** An `Error` whose `name` is the CPython builtin's class name, with CPython's sentence. */
class PyBuiltinError extends Error {
  constructor(name: string, message: string) {
    super(message);
    this.name = name;
  }
}

/**
 * CPython's builtin `ValueError` (#316 G11, J103-D6, C10): `pyjson.ts` defines it (J103-DX: its
 * decoder raises it for an int token past CPython's digit limit); the `[[adapter]]` error-class row
 * names it here, whose Python half IS the builtin `ValueError`.
 */
export { PyBuiltinValueError } from './pyjson.js';

/**
 * A JSON document as `json.loads` built it, held for the schema engine alone (#316 G11, J103-D7):
 * compiled code never reads into it. On Node it holds the tagged value the engine reads; on Python
 * it IS the value `json.loads` built, the engine's own input, so `schema_error` does not build the
 * tagged tree of a model's whole output only for the engine to untag it again (2,000 records: 5 ms
 * of a 40 ms validation, J103-D6's `validate-large`).
 */
export interface JsonDocument {
  readonly tagged: PyValue;
}

/**
 * `json.loads(text)` as `schema_error` reads a model's whole output (J103-D6), as a `JsonDocument`
 * (J103-D7): `parseJsonIntLimited` here; on Python the builtin, read to CPython's own depth. A
 * malformed text is `PyJSONDecodeError`, and the other `ValueError` it raises, an int token past
 * 4,300 digits, `PyBuiltinValueError` with CPython's sentence on both runtimes (J103-DX, F3: not
 * forced; Node applies CPython's limit at the token), so the compiled `except ValueError` holds both.
 */
export function pyJsonLoads(text: string): JsonDocument {
  return { tagged: parseJsonIntLimited(text) };
}

/** A decoded value as a `JsonDocument` (J103-D7): `extract_json`'s, for the engine; Python untags it. */
export function jsonDocument(value: PyValue): JsonDocument {
  return { tagged: value };
}

/**
 * The engine over a `JsonDocument` (J103-D7): `pyjsonschema.schemaFailure` of the value it holds,
 * the same `{path, message, instance}` (the instance tagged) or null; on Python `jsonschema` over the
 * value itself (`contract._schema_failure`, as the `schemaFailure` row).
 */
export function documentFailure(document: JsonDocument, schema: PyValue, draft: Draft): SchemaFailure | null {
  return schemaFailure(document.tagged, schema, draft);
}

/** A number CPython reads as an `int` from the JSON text `JSON.stringify` writes: integral, under 1e21. */
const isJsonInt = (v: number): boolean => Number.isInteger(v) && Math.abs(v) < 1e21;

/** CPython's type name for a value a JS caller can hold, as its `TypeError` sentences print it. */
export function pyTypeName(v: unknown): string {
  if (v === null || v === undefined) return 'NoneType';
  if (typeof v === 'string') return 'str';
  if (typeof v === 'boolean') return 'bool';
  if (typeof v === 'number') return isJsonInt(v) ? 'int' : 'float';
  if (typeof v === 'bigint') return 'int';
  if (Array.isArray(v)) return 'list';
  if (v instanceof Error) return v.name;
  if (typeof v === 'function') return 'function';
  return 'dict';
}

const isDict = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof Error);

/**
 * A JS value as a Python value: an integral number under 1e21 an `int` holding the number's EXACT
 * value (`BigInt(v)`: 2**60 is `1152921504606846976`, not the `1152921504606847000` `String()` and
 * `JSON.stringify` write, so this is not CPython reading `JSON.stringify`'s text), any other number
 * a `float`; NaN and the infinities stay CPython's floats (`nan`, `inf`) rather than JSON's `null`.
 * (J103-DX, review finding F7: the comment said "its digits, as `String()` writes them".)
 */
function lift(v: unknown): PyValue {
  if (typeof v === 'number') {
    return isJsonInt(v) ? { t: 'int', v: BigInt(v) } : { t: 'float', v };
  }
  if (Array.isArray(v)) return { t: 'list', v: v.map(lift) };
  if (isDict(v)) {
    const out = new Map<string, PyValue>();
    for (const [k, item] of Object.entries(v)) out.set(k, lift(item));
    return { t: 'dict', v: out };
  }
  return fromJs(v);
}

/** `str(v)`: a string itself, an `Error` its message (`str()` of an exception), else `repr()`. */
export function pyStr(v: unknown): string {
  if (typeof v === 'string') return v;
  if (v instanceof Error) return v.message;
  try {
    return reprValue(lift(v));
  } catch {
    return String(v);
  }
}

/** `bool(v)`: CPython's truthiness (an empty list or dict is false, unlike JS). */
export function pyBool(v: unknown): boolean {
  if (v === null || v === undefined) return false;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'bigint') return v !== 0n;
  if (typeof v === 'string') return v.length > 0;
  if (Array.isArray(v)) return v.length > 0;
  if (isDict(v)) return Object.keys(v).length > 0;
  return true;
}

/** `list(v)`: a list's items, a string's code points, a dict's keys; anything else is not iterable. */
export function pyIter(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  if (typeof v === 'string') return [...v];
  if (isDict(v)) return Object.keys(v);
  throw new PyBuiltinError('TypeError', `'${pyTypeName(v)}' object is not iterable`);
}

/** `len(v)`: a string counts code points, as CPython's `str` does. */
export function pyLen(v: unknown): number {
  if (Array.isArray(v)) return v.length;
  if (typeof v === 'string') return [...v].length;
  if (isDict(v)) return Object.keys(v).length;
  throw new PyBuiltinError('TypeError', `object of type '${pyTypeName(v)}' has no len()`);
}

/** `v[key]` for a string key or an integer index (negative from the end, as CPython's). */
export function pyItem(v: unknown, key: string | number): unknown {
  if (isDict(v)) {
    // A JS object's keys are strings, as a decoded JSON object's are: an integer key is never one.
    if (typeof key === 'number') throw new PyBuiltinError('KeyError', String(key));
    if (!Object.hasOwn(v, key)) throw new PyBuiltinError('KeyError', pyRepr(key));
    return v[key];
  }
  if (Array.isArray(v) || typeof v === 'string') {
    const items = typeof v === 'string' ? [...v] : v;
    const kind = typeof v === 'string' ? 'string' : 'list';
    if (typeof key !== 'number') {
      throw new PyBuiltinError(
        'TypeError',
        kind === 'list' ? 'list indices must be integers or slices, not str' : "string indices must be integers, not 'str'",
      );
    }
    const i = key < 0 ? items.length + key : key;
    if (i < 0 || i >= items.length) throw new PyBuiltinError('IndexError', `${kind} index out of range`);
    return items[i];
  }
  throw new PyBuiltinError('TypeError', `'${pyTypeName(v)}' object is not subscriptable`);
}

/** `v.get(key, fallback)`: a dict's own key, else the fallback; anything but a dict has no `get`. */
export function pyGet(v: unknown, key: string, fallback: unknown): unknown {
  if (!isDict(v)) throw new PyBuiltinError('AttributeError', `'${pyTypeName(v)}' object has no attribute 'get'`);
  return Object.hasOwn(v, key) ? v[key] : fallback;
}

/** `hash(v)` as a dict key or `dict.pop` takes it: a list or a dict is unhashable. */
export function pyHashable(v: unknown): void {
  if (Array.isArray(v) || isDict(v)) throw new PyBuiltinError('TypeError', `unhashable type: '${pyTypeName(v)}'`);
}

/** A bool, int or float as CPython's arithmetic sees it (`True` is 1), else null. */
function arithmetic(v: unknown): number | null {
  if (typeof v === 'boolean') return v ? 1 : 0;
  return typeof v === 'number' ? v : null;
}

function operands(op: string, a: unknown, b: unknown): never {
  throw new PyBuiltinError('TypeError', `unsupported operand type(s) for ${op}: '${pyTypeName(a)}' and '${pyTypeName(b)}'`);
}

/**
 * `a + b` over numbers (and two strings, or two lists, concatenated). A str or a list on the left
 * with anything else on the right is CPython's `can only concatenate ...`, whatever the right is
 * (J103-DX, review finding F5: `None`, a list or a dict on the right was `unsupported operand
 * type(s)` here, 77 of J103-DR's 2,325 grid calls).
 */
export function pyAdd(a: unknown, b: unknown): unknown {
  if (typeof a === 'string' && typeof b === 'string') return a + b;
  if (Array.isArray(a) && Array.isArray(b)) return [...a, ...b];
  if (typeof a === 'string') {
    throw new PyBuiltinError('TypeError', `can only concatenate str (not "${pyTypeName(b)}") to str`);
  }
  if (Array.isArray(a)) {
    throw new PyBuiltinError('TypeError', `can only concatenate list (not "${pyTypeName(b)}") to list`);
  }
  const x = arithmetic(a);
  const y = arithmetic(b);
  if (x === null || y === null) operands('+', a, b);
  return x + y;
}

/** `a - b` over numbers. */
export function pySub(a: unknown, b: unknown): unknown {
  const x = arithmetic(a);
  const y = arithmetic(b);
  if (x === null || y === null) operands('-', a, b);
  return x - y;
}

/** `a == b` over JSON values, as CPython compares them (`1 == 1.0 == True`; never raises). */
export function pyEq(a: unknown, b: unknown): boolean {
  const x = arithmetic(a);
  const y = arithmetic(b);
  if (x !== null || y !== null) return x !== null && y !== null && x === y;
  if (a === null || a === undefined || b === null || b === undefined) {
    return (a === null || a === undefined) && (b === null || b === undefined);
  }
  if (typeof a === 'string' || typeof b === 'string') return a === b;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x2, i) => pyEq(x2, b[i]));
  }
  if (isDict(a) && isDict(b)) {
    const ka = Object.keys(a);
    return ka.length === Object.keys(b).length && ka.every((k) => Object.hasOwn(b, k) && pyEq(a[k], b[k]));
  }
  return a === b;
}

/** The value of a Unicode decimal digit (`\p{Nd}` runs are ten code points, 0 first). */
function digitValue(ch: string): number {
  const code = ch.codePointAt(0)!;
  if (code >= 0x30 && code <= 0x39) return code - 0x30;
  let start = code;
  while (start > 0 && /^\p{Nd}$/u.test(String.fromCodePoint(start - 1))) start -= 1;
  return (code - start) % 10;
}

/**
 * `int(v)`: a bool 0 or 1, a number truncated toward zero, a string read in base 10 (CPython's
 * whitespace stripped, a sign, Unicode decimal digits with single underscores between them).
 */
export function pyInt(v: unknown): number {
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number') {
    if (Number.isNaN(v)) throw new PyBuiltinError('ValueError', 'cannot convert float NaN to integer');
    if (!Number.isFinite(v)) throw new PyBuiltinError('OverflowError', 'cannot convert float infinity to integer');
    const t = Math.trunc(v);
    return t === 0 ? 0 : t;
  }
  if (typeof v === 'string') {
    const body = pyStrip(v);
    const m = /^([+-]?)(\p{Nd}+(?:_\p{Nd}+)*)$/u.exec(body);
    if (m === null) throw new PyBuiltinError('ValueError', `invalid literal for int() with base 10: ${pyRepr(v)}`);
    let n = 0n;
    for (const ch of m[2]!) if (ch !== '_') n = n * 10n + BigInt(digitValue(ch));
    const out = Number(m[1] === '-' ? -n : n);
    return out === 0 ? 0 : out;
  }
  throw new PyBuiltinError(
    'TypeError',
    `int() argument must be a string, a bytes-like object or a real number, not '${pyTypeName(v)}'`,
  );
}

/** `sep.join(items)`: every item a `str`, else CPython's `TypeError` naming the first that is not. */
export function pyStrJoin(sep: string, items: unknown): string {
  let seq: unknown[];
  try {
    seq = pyIter(items);
  } catch {
    throw new PyBuiltinError('TypeError', 'can only join an iterable');
  }
  seq.forEach((item, i) => {
    if (typeof item !== 'string') {
      throw new PyBuiltinError('TypeError', `sequence item ${i}: expected str instance, ${pyTypeName(item)} found`);
    }
  });
  return (seq as string[]).join(sep);
}

/** `a, b, c = v`: the three items of a sequence of exactly three, else CPython's `ValueError`. */
export function pyUnpack3(v: unknown): unknown[] {
  let seq: unknown[];
  try {
    seq = pyIter(v);
  } catch {
    throw new PyBuiltinError('TypeError', `cannot unpack non-iterable ${pyTypeName(v)} object`);
  }
  if (seq.length < 3) throw new PyBuiltinError('ValueError', `not enough values to unpack (expected 3, got ${seq.length})`);
  if (seq.length > 3) throw new PyBuiltinError('ValueError', 'too many values to unpack (expected 3)');
  return seq;
}

/** `json.dumps(v)`: `pyjson.dumpJson` (CPython's encoder) over the value as `str()` reads it (`lift`). */
export function pyJsonDumps(v: unknown): string {
  return dumpJson(lift(v));
}
