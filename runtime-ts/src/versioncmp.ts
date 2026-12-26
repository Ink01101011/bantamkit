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
 * that holds them together: both keys built first, then ordered, and (#316 J103-A5) which part of
 * a version is its pre-release.
 */
import { compareKeys, versionKey } from './versionseams.js';

/**
 * A pre-release spelled the way one of the two registries spells it (#316 J103-A5): PEP 440 on
 * PyPI (`1.0.0a1`, `1.0.0b2`, `1.0.0rc1`, the normal form the index serves) and semver on npm
 * (`1.0.0-alpha.1`, `1.0.0-beta.2`, `1.0.0-rc.1`, the spelling `tools/release/publish.sh` maps PEP
 * 440 to). The release part is dotted ASCII digits; anything else is not read as a pre-release and
 * orders by the dotted rule alone, as every version did before.
 */
const PRE_RELEASE = /^([0-9]+(?:\.[0-9]+)*)(?:(a|b|rc)([0-9]+)|-(alpha|beta|rc)\.([0-9]+))$/;

/** The phase of a pre-release as a dotted rank: `a` < `b` < `rc` < the final release. */
const PHASE_RANK: Record<string, string> = { a: '0', alpha: '0', b: '1', beta: '1', rc: '2' };

/** The rank of a final release, above every pre-release of the same release part. */
const FINAL = '3';

/**
 * `[release, phase]`: the release part of `version` and the place of its pre-release among the
 * releases of that part, as a dotted version (`0.<n>` for an alpha, `1.<n>` for a beta, `2.<n>`
 * for a release candidate, `3` for a final release), so both halves order by the same dotted rule.
 * A version that is not a pre-release in either registry's spelling is its own release part.
 */
function releaseAndPhase(version: string): [string, string] {
  const found = PRE_RELEASE.exec(version);
  if (found === null) return [version, FINAL];
  // One group per spelling is set; each is read once (#316 J103-AX: the `??` chains this replaced
  // cost a third of the compare on the generated Python).
  const pep = found[2];
  if (pep !== undefined) return [found[1] ?? '', `${PHASE_RANK[pep] ?? FINAL}.${found[3] ?? ''}`];
  return [found[1] ?? '', `${PHASE_RANK[found[4] ?? ''] ?? FINAL}.${found[5] ?? ''}`];
}

/**
 * -1 when the index is ahead, 0 when they agree, 1 when the installed version is ahead.
 *
 * The shorter of the two is padded with numeric zeros, so `0.30` and `0.30.0` agree — which is
 * what a person means by them and what both registries would print for one release. Both keys
 * are built before any part is compared, as the reference builds them (so a key `int()` refuses
 * raises there whichever part would have decided).
 *
 * A FINAL RELEASE ORDERS ABOVE ITS PRE-RELEASES (#316 J103-A5): `1.0.0a1` < `1.0.0b1` <
 * `1.0.0rc1` < `1.0.0`, and the same in semver's spelling (`1.0.0-rc.1` < `1.0.0`), as PEP 440
 * and semver both order them. Until 1.0.0 both runtimes read `rc1` as a text part that sorts
 * after every number, so `0.31.0` sorted BELOW `0.31.0rc1` and an update check would have told
 * a 1.0.0 user to "update" to 1.0.0rc1 once #318 publishes a release candidate. The release
 * parts are compared first; the phase decides only between two versions of one release part.
 * The two spellings of one pre-release (`1.0.0rc1`, `1.0.0-rc.1`) agree.
 */
export function compareVersions(installed: string, latest: string): number {
  const [leftRelease, leftPhase] = releaseAndPhase(installed);
  const [rightRelease, rightPhase] = releaseAndPhase(latest);
  const left = versionKey(leftRelease);
  const right = versionKey(rightRelease);
  const order = compareKeys(left, right);
  if (order !== 0 || leftPhase === rightPhase) return order;
  return compareKeys(versionKey(leftPhase), versionKey(rightPhase));
}
