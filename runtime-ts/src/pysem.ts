/**
 * CPython string semantics this runtime needs in more than one place, written ONCE.
 *
 * `docs/roadmap-toolbox.md` row 8, entry (n): `pyStrip`, `cmpCodepoint` and `pyRepr` had each
 * been ported twice — once in `docread.ts` and once under `memory/` — as independent
 * re-derivations of the same three CPython behaviours. Two implementations of one semantic are
 * two chances to be right and one certainty of drifting, and neither copy had a test that
 * compared it to the other.
 *
 * **The pairs were diffed before they were merged**, because unifying two functions that are
 * not the same function is a behaviour change wearing a refactor's clothes:
 *
 * * `pyStrip` — the two agreed on the set of characters `str.isspace()` is true for (29 each,
 *   with an empty symmetric difference over all 1,114,112 codepoints) and on 200,000 random
 *   strings built from that alphabet. Now neither spelling: a look at each end, unit by
 *   unit, which copies nothing and never looks at a blank inside.
 * * `pyRepr` — byte-identical output on every one of the 1,114,112 codepoints and on a pool of
 *   quoting edge cases. `docread`'s explicit `Cc|Cf|Cs|Co|Cn|Zl|Zp|Zs` class and `memory`'s
 *   `\p{C}|\p{Z}` are the same set spelled two ways. Kept: the precompiled class.
 * * `cmpCodepoint` — the same ORDER on every pair (0 sign disagreements), and different
 *   NUMBERS: `docread`'s returned the codepoint difference and the `memory` copy returns
 *   -1/0/1, so `cmp('', 'ab')` was -1 there and -2 here. Kept: the `memory` spelling to the
 *   digit, because every importer outside `docread.ts` already sees those numbers, while
 *   `docread`'s copy had no importer at all and one use — `Array.prototype.sort`, which reads
 *   the sign and nothing else.
 *
 * **A THIRD COPY SURVIVED THAT CLOSURE AND WAS FOLDED IN ON 2026-09-06 (job44, unit F4).**
 * "written ONCE" was not true when it was written: entry (n) named `docread.ts` and `memory/`
 * and nothing else, so `skillaudit.ts` — product surface, the eleventh MCP tool — kept its own
 * `pyStrip` on a 29-codepoint Set and its own `cmpCodepoint` in the `cx - cy` spelling, the two
 * this module had just rejected. Both now import from here, gated first by the same method:
 * an empty symmetric difference between the two whitespace sets over every codepoint, 0
 * disagreements on `pyStrip` over 200,000 random strings, 0 disagreements on a
 * `` `^${PY_WS_CLASS}` `` regex against that module's Set-membership `startsWithSpace` over
 * every codepoint, and — the reason the gate is not optional — `cmpCodepoint` agreeing on SIGN
 * in all of 324 exhaustive plus 200,000 random pairs while disagreeing on the NUMBER in
 * 167,851 of them. `skillaudit.ts`'s six uses read the sign alone, which is what made the
 * substitution safe; its header carries the reading and the caveat.
 *
 * Nothing here is re-exported from `index.ts`: the names stay exported from the modules that
 * always exported them, so this is a delegation and not a surface change.
 */

// ------------------------------------------------------------------------- str.strip()

import type { PyValue } from './pyjson.js';
import { isGraphic, isJoiningMark, isWordchar } from './pyunicode.js';
import { NUMBERS } from './unicodetables.js';
import { PY_DIGIT_CLASS, PY_WORD_CLASS, PY_WS, PY_WS_CLASS, pyCaseless } from './pyclasses.js';

export { PY_WS, PY_WS_CLASS, PY_WORD_CLASS, PY_DIGIT_CLASS, pyCaseless };
const WS_UNITS: ReadonlySet<number> = new Set([...PY_WS].map((ch) => ch.charCodeAt(0)));

/** `str.strip()` with no argument: from both ends inward, so a long run of blanks inside costs nothing. */
export function pyStrip(s: string): string {
  let start = 0;
  let end = s.length;
  while (start < end && WS_UNITS.has(s.charCodeAt(start))) start += 1;
  while (end > start && WS_UNITS.has(s.charCodeAt(end - 1))) end -= 1;
  return s.slice(start, end);
}

/** `str.rstrip(chars)`: `s` without the characters of `chars` at its end, linear as `pyStrip` is. */
export function pyRstripChars(s: string, chars: string): string {
  let end = s.length;
  while (end > 0 && chars.includes(s[end - 1]!)) end -= 1;
  return s.slice(0, end);
}

/** `str.strip(chars)`: `s` without the characters of `chars` at both ends. */
export function pyStripChars(s: string, chars: string): string {
  let start = 0;
  while (start < s.length && chars.includes(s[start]!)) start += 1;
  return pyRstripChars(s.slice(start), chars);
}

/**
 * `str.lower()`, where a port calls it: `component.ts`'s `normalizeName` (#316 G3 U4, J89-6). On
 * this side it IS `toLowerCase()`, final sigma included (`ΑΣ` -> `ας` in both runtimes, measured
 * by the `normalize_name` case in `--suite store`). The compiled component reaches it through an
 * adapter row, which since J89-7b is crabpot's runtime `toLowerCase()`: CPython's own `str.lower()`
 * maps 55 code points apart from Node 26.13 on 3.11 to 3.13 (U+1C89 among them) and 28 on 3.14,
 * so the adapter answers as this does.
 */
export function pyLower(s: string): string {
  return s.toLowerCase();
}

/** `pySearchWord`'s compiled patterns, by `alternatives` (callers pass module constants). */
const PY_WORD_SEARCH = new Map<string, RegExp>();

/**
 * CPython's `re.compile(r'\b(' + alternatives + r')\b', re.IGNORECASE).search(text)`: group 1 of
 * the first match, or `null`. `alternatives` is what `pyCaseless` takes (ASCII letters, `|`, `?`),
 * the boundary `PY_WORD_CLASS` (#316 G3: J89-1F built this regex in store.ts as `DONE_WORD_RE`;
 * J89-4a moved it here unchanged, because crabpot compiles a pattern only when it is known at
 * compile time, and this one is assembled from `PY_WORD_CLASS` and `pyCaseless` at run time).
 */
export function pySearchWord(alternatives: string, text: string): string | null {
  let re = PY_WORD_SEARCH.get(alternatives);
  if (re === undefined) {
    re = new RegExp(`(?<!${PY_WORD_CLASS})(${pyCaseless(alternatives)})(?!${PY_WORD_CLASS})`, 'u');
    PY_WORD_SEARCH.set(alternatives, re);
  }
  const m = re.exec(text);
  return m === null ? null : m[1]!;
}

/**
 * `s[:n]` for a count `n` >= 0: the first `n` code points, a lone surrogate counted as one (a
 * spread splits a string by code point and keeps a lone surrogate whole), or `s` itself when it
 * has no more (J94-7P; the Python adapter is `s[:n]`).
 */
export function pyCut(s: string, n: number): string {
  const cps = [...s];
  return cps.length <= n ? s : cps.slice(0, n).join('');
}

const PY_LSTRIP = new RegExp(`^${PY_WS_CLASS}+`);

/** `str.lstrip()` with no argument. */
export function pyLstrip(s: string): string {
  return s.replace(PY_LSTRIP, '');
}

/**
 * Python's truthiness of a decoded JSON value (`bool(x)`): `None`, `False`, `0`, `0.0`, `''`,
 * `[]` and `{}` are false; everything else, NaN included, is true.
 */
export function pyTruthy(v: PyValue | undefined): boolean {
  if (v === undefined) return false;
  switch (v.t) {
    case 'null':
      return false;
    case 'bool':
      return v.v;
    case 'int':
      return v.v !== 0n;
    case 'float':
      return v.v !== 0 || Number.isNaN(v.v);
    case 'str':
      return v.v.length > 0;
    case 'list':
      return v.v.length > 0;
    case 'dict':
      return v.v.size > 0;
  }
}

// ------------------------------------------------------------------------ sorted() on str

/**
 * Python's `<` on `str`, which is CODEPOINT order. JS compares UTF-16 code units.
 *
 * They disagree for every astral character: `['\u{1F414}.md', '！.md'].sort()` puts the chicken
 * first because its lead surrogate is 0xD83D, and Python puts it last because 0x1F414 > 0xFF01.
 * `_fact_paths` sorts, `recall` breaks score ties on the name, and the index is written in that
 * order — so a single astral fact name is enough to make two `index.md` files that differ. In
 * `docread` the same order decides which omission reason is rendered first.
 */
export function cmpCodepoint(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a.charCodeAt(i) === b.charCodeAt(i)) i += 1;
  if (i === n) return a.length - b.length;
  // A difference in the second half of a pair is one between the whole code points.
  const pair = i > 0 && (a.charCodeAt(i - 1) & 0xfc00) === 0xd800;
  if (pair && ((a.charCodeAt(i) & 0xfc00) === 0xdc00 || (b.charCodeAt(i) & 0xfc00) === 0xdc00)) i -= 1;
  return a.codePointAt(i)! < b.codePointAt(i)! ? -1 : 1;
}

// ---------------------------------------------------------------------------- repr(str)

/**
 * `repr(str)` — the refusal sentences' quoting, and `_pinned_store`'s `{raw!r}`.
 *
 * Python quotes with `'` unless the value contains a `'` and no `"`; it escapes `\\`, the
 * quote, `\t`, `\n`, `\r`, and every codepoint that is not `str.isprintable()` — that is,
 * everything in a `C*` category and every separator except the space itself. The escapes are
 * `\xNN` below U+0100, `\uNNNN` below U+10000, `\UNNNNNNNN` above.
 *
 * What is printable is CPython 3.12's answer (`isGraphic`, UCD 15.0, less the separators, which
 * are all in `PY_WS`) on every Node: a character assigned later is escaped (#316).
 */
export function pyRepr(s: string): string {
  const quote = s.includes("'") && !s.includes('"') ? '"' : "'";
  let out = quote;
  for (const ch of s) {
    const code = ch.codePointAt(0) as number;
    if (ch === quote || ch === '\\') out += '\\' + ch;
    else if (code >= 0x20 && code < 0x7f) out += ch;
    else if (ch === '\t') out += '\\t';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (!isGraphic(code) || PY_WS.includes(ch)) {
      if (code < 0x100) out += '\\x' + code.toString(16).padStart(2, '0');
      else if (code < 0x10000) out += '\\u' + code.toString(16).padStart(4, '0');
      else out += '\\U' + code.toString(16).padStart(8, '0');
    } else out += ch;
  }
  return out + quote;
}

// ------------------------------------------------- the memory modules' float and text semantics
//
// #316 G3 (J89-2). `memory/retrieval.ts` and `memory/usage.ts` are ports of
// `bantamkit/memory/retrieval.py` and `usage.py`, whose arithmetic and text rules ARE CPython's:
// `round(x, n)`, `math.log`, `math.log1p`, `float ** float`, `unicodedata.normalize('NFKC', s)
// .lower()` and `unicodedata.category(ch)[0] in 'LNM'`. Each is written here once, with the Node
// spelling the two modules used before (moved, not changed), so crabpot's adapter seam maps each
// onto the CPython function it ports (`tools/crabpot-bantamkit/crabpot.toml`). crabpot refuses
// `Math.log`, `Math.log1p` and `Math.pow`: Node's are not CPython's (J89-2 measured, macOS arm64,
// Node 26.13 against CPython 3.12, 30,000 doubles: `Math.log` differs in the last bit on 549,
// `Math.log1p` on 561, `Math.pow(x, 0.37)` on 131, `Math.pow(0.5, x)` on none), and V8's own
// answer is not one function of its input across platforms (a straight port of its fdlibm `log`
// still differs on 86 of 40,021 on arm64, where the compiler fuses multiply-adds), so no Python
// helper can reproduce "Node's" bits. Every score these feed is rounded to nine decimals by
// `pyRoundFloat` before anything compares it, which is what absorbs the last-bit drift.

/**
 * CPython's `round(x, ndigits)` for a float, `ndigits >= 0` (`double_round`): the correctly
 * rounded decimal (`_Py_dg_dtoa` mode 3, round HALF TO EVEN on the EXACT binary value) parsed
 * back with a correctly rounded strtod. `toFixed` rounds ties away from zero and
 * `Math.round(x * 1e9) / 1e9` rounds twice, so neither is it. The double is decomposed to
 * `mantissa * 2**exponent` over BigInt, the tie is decided exactly, and `Number()` (correctly
 * rounded in V8) parses the decimal back. The sign survives a round to zero (`round(-1e-12, 9)`
 * is `-0.0`), as in CPython. Was `retrieval.ts`'s `roundHalfEven`.
 */
export function pyRoundFloat(x: number, ndigits: number): number {
  if (!Number.isFinite(x)) return x;
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, x);
  const bits = view.getBigUint64(0);
  const negative = bits >> 63n === 1n;
  const rawExponent = Number((bits >> 52n) & 0x7ffn);
  const rawMantissa = bits & 0xfffffffffffffn;
  const mantissa = rawExponent === 0 ? rawMantissa : rawMantissa | (1n << 52n);
  const exponent = (rawExponent === 0 ? 1 : rawExponent) - 1075;
  // An integer-valued double has no fractional digits to lose: round returns it unchanged.
  if (exponent >= 0) return x;
  const scale = 10n ** BigInt(ndigits);
  const numerator = mantissa * scale;
  const denominator = 1n << BigInt(-exponent);
  let quotient = numerator / denominator;
  const twice = (numerator % denominator) * 2n;
  if (twice > denominator || (twice === denominator && quotient % 2n === 1n)) quotient += 1n;
  const magnitude = Number(`${quotient}e-${ndigits}`);
  return negative ? -magnitude : magnitude;
}

/**
 * CPython's `round(x, 9)`: `pyRoundFloat(x, 9)` with a fast path. Was `retrieval.ts`'s `pyRound9`.
 *
 * FAST PATH (J68-5, 2.4 ms of a 5,000-fact recall went to BigInt): for `0 < x` with
 * `y = x * 1e9 < 2**40`, `y` is within 2**-13 of the exact `x * 10**9`, so when `y`'s
 * fractional part is more than 1e-3 away from one half, `Math.round(y)` IS the correctly
 * rounded integer the reference takes, and `q / 1e9` (one correctly rounded IEEE division by
 * an exact power of ten) IS the double that decimal parses back to. Every other value — ties,
 * near-ties, negatives, zero, huge — goes through `pyRoundFloat`, exactly as before.
 */
export function pyRoundFloat9(x: number): number {
  if (x > 0) {
    const y = x * 1e9;
    if (y < 1099511627776) {
      const fl = Math.floor(y);
      const frac = y - fl;
      if (Math.abs(frac - 0.5) > 1e-3) return (frac < 0.5 ? fl : fl + 1) / 1e9;
    }
  }
  return pyRoundFloat(x, 9);
}

/** CPython's `math.log(x)` for `x > 0` (every caller's domain); Node's `Math.log` (see above). */
export function pyLog(x: number): number {
  return Math.log(x);
}

/** CPython's `math.log1p(x)` for `x >= 0` (every caller's domain); Node's `Math.log1p`. */
export function pyLog1p(x: number): number {
  return Math.log1p(x);
}

/**
 * CPython's `float ** float` (`x ** y` on two floats; usage.py's decay `0.5 ** (age / half)`);
 * Node's `Math.pow` (see above; `Math.pow(0.5, y)` and CPython agreed on all 30,000). Where
 * CPython's `**` overflows (it raises OverflowError) the adapter answers Infinity, as `Math.pow`
 * does (J89-3: a folded ledger line dated far past `now`); every other result is CPython's.
 */
export function pyPow(x: number, y: number): number {
  return Math.pow(x, y);
}

/** `pyPow(0.5, ms / 1000 / 86400 / days)`: what is left of a use `ms` old. One adapter call in Python. */
export function pyHalved(ms: number, days: number): number {
  return Math.pow(0.5, ms / 1000 / 86400.0 / days);
}

// Characters outside a few ranges Unicode 15.0 has in full: what most text is written in needs no table.
const RARE = /[^\u0000-\u0377\u03a3-\u052f\u0600-\u070d\u0898-\u0983\u0e01-\u0e3a\u0e3f-\u0e5b\u2000-\u2064\u2100-\u218b\u2190-\u2426\u2460-\u2b73\u3041-\u3096\u3099-\u30ff\u3220-\ua48c\uac00-\ud7a3\uff01-\uffbe\u{1f300}-\u{1f6d7}\u{1f900}-\u{1fa53}]/gu;
// What is not Latin, Thai or general punctuation, as code units: found in a fifth of the time.
const GAPPED = /[\u0378-\u0e00\u0e3b-\u0e3e\u0e5c-\u1fff\u2065-\uffff]/;
const NOT_GRAPHIC = /^[\p{Cc}\p{Cf}\p{Cn}\p{Co}\p{Cs}]$/u;

/**
 * CPython 3.12's `unicodedata.normalize('NFKC', text).lower()`, by Unicode 15.0 whatever the engine's own
 * version is: a character that is newer stays as it is, and the text on its two sides is folded apart, as
 * an engine that does not know the character does.
 */
export function pyNfkcLower(text: string): string {
  const folded = text.normalize('NFKC').toLowerCase();
  if (folded === text) return folded; // nothing was folded, no newer character either
  const rare = GAPPED.test(text) ? text.match(RARE) : null;
  if (rare === null) return folded;
  let newer = '';
  for (const ch of new Set(rare)) if (!isGraphic(ch.codePointAt(0)!) && !NOT_GRAPHIC.test(ch)) newer += ch;
  if (newer === '') return folded;
  const pieces = text.split(new RegExp(`([${newer}]+)`, 'u'));
  return pieces.map((p, k) => (k % 2 === 1 ? p : p.normalize('NFKC').toLowerCase())).join('');
}

/**
 * A spaced-script word character (one code point): CPython's `unicodedata.category(ch)[0] in 'LNM'`,
 * by the table of this package (UCD 15.0) and not by the engine, whose Unicode moves with Node: the
 * index one runtime writes is read by the other. Also the miner's `tokenizeLabel` (#289).
 */
export function pyWordchar(ch: string): boolean {
  return isWordchar(ch.codePointAt(0)!);
}

/**
 * A combining mark (one code point): CPython's `unicodedata.category(ch) in ('Mn', 'Mc')`, the
 * test the miner's `tokenizeLabel` (#289) makes on each character of a no-space run (moved here
 * from `skilllabel.ts` by #316 G6, J94-3, so crabpot's adapter seam maps it); from the same table.
 */
export function pyMark(ch: string): boolean {
  return isJoiningMark(ch.codePointAt(0)!);
}

const STARTS_WITH_PY_SPACE = new RegExp(`^${PY_WS_CLASS}`);

/**
 * `s[:1].isspace()`: whether `s` starts with a character CPython's `str.isspace()` calls
 * whitespace (`PY_WS`). Moved here from `skillaudit.ts`'s `startsWithSpace` (#316 G6, J94-5) so
 * crabpot's adapter seam maps it; job44 unit F4 gated the regex against the set for every code point.
 */
export function pyStartsWithSpace(s: string): boolean {
  return STARTS_WITH_PY_SPACE.test(s);
}

// ------------------------------------------------------ CPython's KeyError and TypeError, raised

/**
 * J103-D2 (#316 G11, X1): CPython's `KeyError` for `mapping[key]` on a key the mapping lacks.
 * `name` is `KeyError` and `message` is `str()` of CPython's, the key's repr (`'score'`). crabpot's
 * adapter seam maps it onto a Python `KeyError` with this face (`args` the key itself), so a
 * compiled raise is what the hand-written `entry["score"]` raised.
 */
export class PyKeyError extends Error {
  constructor(key: string) {
    super(pyRepr(key));
    this.name = 'KeyError';
  }
}

/**
 * J103-D2 (#316 G11, X1): CPython's `TypeError` for an operator its operands do not support (`'<'
 * not supported between instances of 'str' and 'int'`), the sentence given. The adapter seam maps
 * it onto a Python `TypeError` with this face.
 */
export class PyTypeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TypeError';
  }
}
