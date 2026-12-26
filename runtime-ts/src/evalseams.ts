/**
 * The seam of `evaltasks.ts`, `evaldocs.ts` (#316 J105-PT59) and `evalanswers.ts` (J105-PT60): the
 * CPython builtins and `re` behaviour those apply to values a caller hands them. This file is NOT compiled: each export
 * is an `[[adapter]]` row in `tools/crabpot-bantamkit/crabpot.toml` whose Python half IS the
 * CPython call, and whose Node half below ports it.
 */
import { createHash } from 'node:crypto';
import { pyInt, pyIter, pyStr, pyTypeName } from './contractseams.js';
import { extractJson } from './contract.js';
import { pyIsDir, pyJoin, pyScandirNames, sortedPathNames } from './memory/pyfs.js';
import { PyBuiltinValueError, PyJSONDecodeError, PyValueError, type PyValue } from './pyjson.js';
import { pyRepr } from './pysem.js';
import { decimalValue, isAlnum, isLetter } from './unicodetables.js';

/** `sorted(Path(directory).glob("*.yaml"))` as strings: none for a folder that is not there. */
export function pyTaskFiles(directory: string): string[] {
  if (!pyIsDir(directory)) return [];
  const names = pyScandirNames(directory).filter((name) => name.endsWith('.yaml'));
  return sortedPathNames(names).map((name) => pyJoin(directory, name));
}

/** `isinstance(v, dict)`. */
export function pyIsDict(v: unknown): boolean {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** `isinstance(v, int) and not isinstance(v, bool)`. Node holds no `1.0` apart from `1`. */
export function pyIsInt(v: unknown): boolean {
  return Number.isInteger(v);
}

/** `type(v).__name__`. */
export function pyType(v: unknown): string {
  return pyTypeName(v);
}

/** `int(column["low"]), int(column["high"])`, null where that raises Key, Type or ValueError. */
export function pyIntBounds(column: Record<string, unknown>): [number, number] | null {
  if (!Object.hasOwn(column, 'low') || !Object.hasOwn(column, 'high')) return null;
  try {
    return [pyInt(column['low']), pyInt(column['high'])];
  } catch (error) {
    if (error instanceof Error && (error.name === 'TypeError' || error.name === 'ValueError')) return null;
    throw error;
  }
}

/** `int.from_bytes(sha256(key.encode()).digest()[:8], "big") % count`, for a count of 1 or more. */
export function pyDraw(key: string, count: number): number {
  const digest = createHash('sha256').update(key, 'utf8').digest('hex');
  return Number(BigInt(`0x${digest.slice(0, 16)}`) % BigInt(count));
}

/** Numeric_Type=Digit and not Decimal (superscripts, circled digits): `isdigit()` beyond `\d`. */
const OTHER_DIGITS: readonly number[] = [
  178, 179, 185, 185, 4969, 4977, 6618, 6618, 8304, 8304, 8308, 8313, 8320, 8329, 9312, 9320, 9332, 9340,
  9352, 9360, 9450, 9450, 9461, 9469, 9471, 9471, 10102, 10110, 10112, 10120, 10122, 10130, 68160, 68163,
  69216, 69224, 69714, 69722, 127232, 127242,
];

/** `("".join(c for c in cell if c.isalpha()), "".join(c for c in cell if c.isdigit()))`. */
export function pyCellParts(cell: string): [string, string] {
  let letters = '';
  let digits = '';
  for (const ch of cell) {
    const cp = ch.codePointAt(0)!;
    if (isLetter(cp)) letters += ch;
    else if (decimalValue(cp) >= 0 || OTHER_DIGITS.some((first, i) => i % 2 === 0 && cp >= first && cp <= OTHER_DIGITS[i + 1]!)) digits += ch;
  }
  return [letters, digits];
}

/** `for c in letters: column = column * 26 + (ord(c.upper()) - 64)`. */
export function pyColumnNumber(letters: string): number {
  let column = 0;
  for (const ch of letters) {
    const upper = Array.from(ch.toUpperCase());
    if (upper.length !== 1) {
      const error = new Error(`ord() expected a character, but string of length ${upper.length} found`);
      error.name = 'TypeError';
      throw error;
    }
    column = column * 26 + (upper[0]!.codePointAt(0)! - 64);
  }
  return column;
}

/** The code points CPython's `re` (IGNORECASE) takes as one beyond equal lowercase (`_casefix`). */
const FOLD_GROUPS: readonly (readonly number[])[] = [
  [105, 305], [115, 383], [181, 956], [837, 953, 8126], [912, 8147], [944, 8163], [946, 976], [949, 1013],
  [952, 977], [954, 1008], [960, 982], [961, 1009], [962, 963], [966, 981], [1074, 7296], [1076, 7297],
  [1086, 7298], [1089, 7299], [1090, 7300, 7301], [1098, 7302], [1123, 7303], [7304, 42571], [7777, 7835],
  [64261, 64262],
];
const FOLDED = new Map<number, number>(FOLD_GROUPS.flatMap((group) => group.map((cp) => [cp, group[0]!] as const)));

/** One character as `re.IGNORECASE` compares it: its simple lowercase, then its group's first. */
export function caselessKey(ch: string): number {
  const cp = ch.codePointAt(0)!;
  // U+0130 is the one character whose full lowercase (two code points) is not its simple one.
  const low = cp === 0x130 ? 105 : ch.toLowerCase().codePointAt(0)!;
  return FOLDED.get(low) ?? low;
}

const isWord = (ch: string | undefined): boolean => ch !== undefined && (ch === '_' || isAlnum(ch.codePointAt(0)!));
const isDecimal = (ch: string | undefined): boolean => ch !== undefined && decimalValue(ch.codePointAt(0)!) >= 0;

/**
 * `re.search(rf"(?<!\d,)(?<!\w){re.escape(term)}(?!\w)(?!,\d)", output, re.IGNORECASE) is not None`:
 * the term is literal, so this is a scan over code points, not a `RegExp` (JS's `i` folds other pairs).
 */
export function pyContainsTerm(output: string, term: string): boolean {
  const text = Array.from(output);
  const keys = text.map(caselessKey);
  const wanted = Array.from(term, caselessKey);
  for (let at = 0; at + wanted.length <= text.length; at += 1) {
    const end = at + wanted.length;
    let i = 0;
    while (i < wanted.length && keys[at + i] === wanted[i]) i += 1;
    if (i < wanted.length) continue;
    if (text[at - 1] === ',' && isDecimal(text[at - 2])) continue;
    if (isWord(text[at - 1]) || isWord(text[end])) continue;
    if (text[end] === ',' && isDecimal(text[end + 1])) continue;
    return true;
  }
  return false;
}

/** `a == b` for a decoded JSON value `a`, an int kept exact, against a plain value. */
function decodedEquals(a: PyValue, b: unknown): boolean {
  switch (a.t) {
    case 'null':
      return b === null || b === undefined;
    case 'str':
      return a.v === b;
    case 'bool':
    case 'int':
    case 'float': {
      if (typeof b !== 'number' && typeof b !== 'boolean') return false;
      const other = Number(b);
      if (a.t !== 'int') return Number(a.v) === other;
      return Number.isInteger(other) && BigInt(other) === a.v;
    }
    case 'list':
      return Array.isArray(b) && b.length === a.v.length && a.v.every((item, i) => decodedEquals(item, b[i]));
    case 'dict': {
      if (!pyIsDict(b)) return false;
      const held = b as Record<string, unknown>;
      return (
        Object.keys(held).length === a.v.size &&
        [...a.v].every(([key, value]) => Object.hasOwn(held, key) && decodedEquals(value, held[key]))
      );
    }
  }
}

/** `extract_json(output) == expected`, false where `extract_json` raises `ValueError`. */
export function pyJsonEquals(output: string, expected: unknown): boolean {
  let read: PyValue;
  try {
    read = extractJson(output);
  } catch (error) {
    if (error instanceof PyValueError || error instanceof PyJSONDecodeError || error instanceof PyBuiltinValueError) return false;
    throw error;
  }
  return decodedEquals(read, expected);
}

/** `[tc.name for m in messages for tc in m.tool_calls]`. */
export function pyToolNames(messages: unknown): unknown[] {
  return pyIter(messages).flatMap((message) =>
    pyIter((message as { tool_calls?: unknown }).tool_calls ?? []).map((call) => (call as { name?: unknown }).name),
  );
}

/** `repr(v)` of a task file's value. */
export function pyReprAny(v: unknown): string {
  return typeof v === 'string' ? pyRepr(v) : pyStr(v);
}

/**
 * The digits of each `re.findall(rf"(?<!\d){re.escape(prefix)}\d{{{width}}}(?!\d)", prompt)`, for a
 * width of 0 or more: the prefix is literal and `\d` any Unicode decimal, so this scans code points.
 */
export function pyRowDigits(prompt: string, prefix: string, width: number): string[] {
  const text = Array.from(prompt);
  const head = Array.from(prefix);
  const size = head.length + width;
  const found: string[] = [];
  let at = 0;
  while (at + size <= text.length) {
    let i = 0;
    while (i < size && (i < head.length ? text[at + i] === head[i] : isDecimal(text[at + i]))) i += 1;
    if (i < size || isDecimal(text[at - 1]) || isDecimal(text[at + size])) {
      at += 1;
      continue;
    }
    found.push(text.slice(at + head.length, at + size).join(''));
    at += size === 0 ? 1 : size;
  }
  return found;
}
