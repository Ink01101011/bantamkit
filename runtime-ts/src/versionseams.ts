/**
 * The seams of `versioncmp.ts` (#316 G9, J97-2): the two primitives of the dotted-version order
 * where each runtime answers from its own number and string semantics, cut out so that
 * `versioncmp.ts` can be compiled to Python (`_generated/versioncmp.py`) while the Python runtime
 * keeps the comparator it has always had. This file is NOT compiled: each export is an
 * `[[adapter]]` row in `tools/ts2py-bantamkit/ts2py.toml` whose Python half is the hand-written
 * `selfupdate._version_key` / tuple order the TypeScript was ported from.
 *
 * What differs, and is held per runtime until the owner rules (J97-1, all UNRULED, pinned in
 * `tools/conformance/lib/g9_j97.pins.json`):
 *
 * - V1: a part above 2**53 is a double here and an exact `int` in Python;
 * - V2: a superscript digit is a string part here, and `int()` raises `ValueError` in Python;
 * - V3: a non-ASCII decimal digit (`٣`, `𝟗`) is a string part here, a number in Python;
 * - V4: two string parts order by UTF-16 code unit here, by code point in Python.
 *
 * `versionKey` and the order (`comparePart`, the padding, now `compareKeys`) were moved out of
 * `npminstall.ts` unchanged (J97-2): Node's answers are the same
 * (`npm test`, `--suite updatecheck`, `--suite version`). Where a ruling later says "as Node" for
 * one of V1-V4, the row for that seam is the one to swap for a compiled port.
 */

/** One dotted component: `[0, n, '']` for a number, `[1, 0, text]` for anything else. */
export type Part = readonly [number, number, string];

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
 * `/^\d+$/` is ASCII-only, where CPython's `str.isdigit()` is not. That narrowing is the safe
 * direction: the strings `str.isdigit()` accepts and `int()` then REFUSES (superscripts, for
 * one) raise in the reference and sort as strings here, and no registry can answer with one.
 */
export function versionKey(version: string): Part[] {
  return version.split('.').map((part): Part => (/^\d+$/.test(part) ? [0, Number(part), ''] : [1, 0, part]));
}

/** -1, 0 or 1: the order of two parts, kind first, then number, then text. */
function comparePart(left: Part, right: Part): number {
  if (left[0] !== right[0]) return left[0] < right[0] ? -1 : 1;
  if (left[1] !== right[1]) return left[1] < right[1] ? -1 : 1;
  if (left[2] === right[2]) return 0;
  return left[2] < right[2] ? -1 : 1;
}

/** The padding part: `0`, which `0.30` and `0.30.0` agree on. */
const PAD: Part = [0, 0, ''];

/**
 * -1, 0 or 1: the order of two keys, the shorter padded with numeric zeros, the first part that
 * differs deciding. One seam for the whole order (J97-2): a part's number and text compare per
 * runtime (V1, V4), and the generated loop around a per-part seam cost the Python comparator
 * 2.5x its hand-written time, which compared the padded lists in one C call.
 */
export function compareKeys(left: readonly Part[], right: readonly Part[]): number {
  const width = Math.max(left.length, right.length);
  for (let i = 0; i < width; i += 1) {
    const order = comparePart(left[i] ?? PAD, right[i] ?? PAD);
    if (order !== 0) return order;
  }
  return 0;
}
