/**
 * The primitives of the dotted-version order (`versioncmp.ts`), and what the update check and
 * `--update` share: the trim of a version or a stamp, and the filling of a sentence. COMPILED to
 * Python (`_generated/versionseams.py`) since #316 J105-PT19: each rule is written here once. The file keeps the name it had while each
 * export was an adapter row with a hand-written Python half.
 *
 * RULED 2026-12-10 (the owner, J97-1's V1-V4; J97-L landed it), one rule on both runtimes:
 *
 * - V1 (as Python): a numeric part is an exact integer. Node compared doubles, so parts past
 *   2**53 (`99999999999999999999` against `100000000000000000000`) were equal; it reads a
 *   `BigInt` now;
 * - V2 / V3 (as Node): a numeric part is ASCII digits only. Python's `str.isdigit()` also took
 *   superscripts (and `int()` then raised `ValueError`) and other scripts' decimal digits (`٣`,
 *   `𝟗`, read as numbers); both are string parts now;
 * - V4 (as Python): two string parts order by code point. Node compared UTF-16 code units, so
 *   `\uffff` sorted after an astral character; it compares code points now (`byCodePoint`, the
 *   rule of `pysem.cmpCodepoint`, written out here so that this module imports nothing).
 *
 * Pinned by `--suite updatecheck` (J97-1's `compare` specs, now agreeing) and
 * `runtime-ts/test/updatecheck.test.mjs`.
 */
/** One dotted component: `[0, n, '']` for a number (exact), `[1, 0, text]` for anything else. */
export type Part = readonly [number, bigint, string];

/**
 * A dotted version as something orderable, deterministically, without claiming PEP 440.
 *
 * Split on `.`; a component that is all digits sorts as a NUMBER, anything else sorts as a
 * STRING after every number in that position. So `0.9.0 < 0.10.0` — the thing a plain string
 * compare gets wrong, and the reason this exists.
 *
 * A PRE-RELEASE IS NOT READ HERE. Until #316 J103-A5 this was the whole order, so `0.31.0 <
 * 0.31.0rc1` (wrong by semver and by PEP 440, and the same wrong on both runtimes);
 * `versioncmp.ts` (compiled) now cuts a pre-release off before either key is built and orders
 * it after the release parts, so this rule only ever sees dotted release parts and phase ranks.
 *
 * A number is ASCII digits only (`[0-9]+`, V2 / V3 ruled as Node) and is read exactly
 * (`BigInt`, V1 ruled as Python), so `9007199254740993` is above `9007199254740992`.
 */
export function versionKey(version: string): Part[] {
  return version.split('.').map((part): Part => (/^[0-9]+$/.test(part) ? [0, BigInt(part), ''] : [1, 0n, part]));
}

/** -1, 0 or 1: two strings by code point, as CPython's `<` orders them (V4). */
function byCodePoint(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 1) {
    const p = a.codePointAt(i)!;
    const q = b.codePointAt(i)!;
    if (p !== q) return p < q ? -1 : 1;
    if (p > 0xffff) i += 1;
  }
  return a.length === b.length ? 0 : a.length < b.length ? -1 : 1;
}

/** -1, 0 or 1: the order of two parts, kind first, then number, then text. */
function comparePart(left: Part, right: Part): number {
  if (left[0] !== right[0]) return left[0] < right[0] ? -1 : 1;
  if (left[1] !== right[1]) return left[1] < right[1] ? -1 : 1;
  if (left[2] === right[2]) return 0;
  // By code point (V4 ruled as Python), never by UTF-16 code unit.
  return byCodePoint(left[2], right[2]);
}

/** The padding part: `0`, which `0.30` and `0.30.0` agree on. */
const PAD: Part = [0, 0n, ''];

/**
 * -1, 0 or 1: the order of two keys, the shorter padded with numeric zeros, the first part that
 * differs deciding. One seam for the whole order (J97-2): the generated loop around a per-part
 * seam cost the Python comparator 2.5x its hand-written time, which compared the padded lists in
 * one C call.
 */
export function compareKeys(left: readonly Part[], right: readonly Part[]): number {
  const width = Math.max(left.length, right.length);
  for (let i = 0; i < width; i += 1) {
    const order = comparePart(left[i] ?? PAD, right[i] ?? PAD);
    if (order !== 0) return order;
  }
  return 0;
}

/**
 * Whether the code unit `c` is whitespace to both `String.prototype.trim` and CPython's
 * `str.strip()`: U+001C-001F and U+0085 (only Python strips them) are not (U2 as Node), nor is
 * U+FEFF (only JS trims it; U3 as Python).
 */
function bothStrip(c: number): boolean {
  return (
    (c >= 0x09 && c <= 0x0d) ||
    c === 0x20 ||
    c === 0xa0 ||
    c === 0x1680 ||
    (c >= 0x2000 && c <= 0x200a) ||
    c === 0x2028 ||
    c === 0x2029 ||
    c === 0x202f ||
    c === 0x205f ||
    c === 0x3000
  );
}

/** The whitespace a record's strings are trimmed of before their shape is checked (`bothStrip`). */
export function trimText(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && bothStrip(text.charCodeAt(start))) start += 1;
  while (end > start && bothStrip(text.charCodeAt(end - 1))) end -= 1;
  return start === 0 && end === text.length ? text : text.slice(start, end);
}

/**
 * `str.format` over the one substitution shape the sentences of the update check and of `--update`
 * use: `{name}` and nothing else.
 *
 * A missing key THROWS rather than leaving `{name}` in the text: a placeholder that reaches the
 * operator is a defect, and a silent passthrough is how one ships.
 */
export function fill(template: string, values: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{(\w+)\}/g, (_whole, key: string) => {
    if (!Object.hasOwn(values, key)) throw new Error(`no value for {${key}} in an update sentence`);
    return String(values[key]);
  });
}
