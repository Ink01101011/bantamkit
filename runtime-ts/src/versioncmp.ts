/**
 * The dotted-version order `--update`, `--install` and the update line compare with (#316 G9,
 * J97-2): one comparator, compiled to Python (`_generated/versioncmp.py`).
 *
 * MOVED, NOT COPIED. It lived in `npminstall.ts` since J51-9a (so `--install` could refuse to
 * lower a kept install without importing `selfupdate.ts`); J97-2 split it out so it can be
 * compiled without the spawner beside it. `npminstall.ts` and `selfupdate.ts` re-export this
 * binding and `updatecheck.ts` imports it, so there is still one function.
 *
 * What a part IS (`versionKey`) and how two keys order (`compareKeys`: the padding, then the
 * first part that differs) are the seams in `versionseams.ts` (V1-V4 of J97-1, ruled by the
 * owner on 2026-12-10: one rule, each runtime's own exact integer). What is compiled is the rule
 * that holds them together: both keys built first, then ordered.
 */
import { compareKeys, versionKey } from './versionseams.js';

/**
 * -1 when the index is ahead, 0 when they agree, 1 when the installed version is ahead.
 *
 * The shorter of the two is padded with numeric zeros, so `0.30` and `0.30.0` agree — which is
 * what a person means by them and what both registries would print for one release. Both keys
 * are built before any part is compared, as the reference builds them (so a key `int()` refuses
 * raises there whichever part would have decided).
 */
export function compareVersions(installed: string, latest: string): number {
  const left = versionKey(installed);
  const right = versionKey(latest);
  return compareKeys(left, right);
}
