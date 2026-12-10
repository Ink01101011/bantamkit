/**
 * The seams of `versioncmp.ts` (#316 G9, J97-2): the two primitives of the dotted-version order
 * where each runtime answers from its own number and string semantics, cut out so that
 * `versioncmp.ts` can be compiled to Python (`_generated/versioncmp.py`). This file is NOT
 * compiled: each export is an `[[adapter]]` row in `tools/ts2py-bantamkit/ts2py.toml` whose
 * Python half spells the same rule in Python.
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
 * THE REFERENCE'S RULE, REPRODUCED EXACTLY, INCLUDING THE PART THAT IS WRONG. Split on `.`; a
 * component that is all digits sorts as a NUMBER, anything else sorts as a STRING after every
 * number in that position. So `0.9.0 < 0.10.0` — the thing a plain string compare gets wrong,
 * and the reason this exists — and `0.31.0 < 0.31.0rc1`, which is WRONG BY SEMVER AND BY PEP
 * 440 and is kept anyway.
 *
 * A CORRECT COMPARISON HERE WOULD BE A DIVERGENCE, NOT AN IMPROVEMENT. `_version_key`'s
 * docstring in the reference gives the reason: bantamkit has never published a prerelease to
 * either registry, and implementing PEP 440 there in order to reproduce it here would be a
 * second, larger thing to keep byte-identical in service of a case neither index can currently
 * return. What matters is that both runtimes are wrong in the SAME direction, which a
 * conformance case can pin and a reader can check. If a prerelease is ever published, this is
 * the function to fix — in both runtimes, in one job.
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
