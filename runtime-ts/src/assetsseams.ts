/**
 * The seam of `assets.ts` (#316 G11, J103-D3): where THIS runtime's own installed package keeps its
 * asset pack, cut out so that `assets.ts` can be compiled to Python (`_generated/assets.py`).
 * This file is NOT compiled: each export is an `[[adapter]]` row in
 * `tools/crabpot-bantamkit/crabpot.toml` whose Python half answers for the Python package.
 *
 * FORCED (each registry installs its own package): the npm package is `<pkg>/dist/assets.js` with
 * its pack at `<pkg>/assets/`, and in a checkout `<repo>/runtime-ts/dist/`, two levels under the
 * repository root; the Python package is `<site>/bantamkit/` with its pack at
 * `<site>/bantamkit/assets/`, and in a checkout `<repo>/runtime-py/src/bantamkit/`, three levels
 * under it. What `HERE` is differs by the layout each registry installs, so the two arms are spelled
 * here, per runtime, and nothing else is: the override, the order of the arms, the existence checks
 * and the refusal are `assets.ts`'s, written once.
 */
import { realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

/** The pack an installed package carries: `<pkg>/assets` (this module is `<pkg>/dist/assetsseams.js`). */
export function packagedAssetsDir(): string {
  return join(HERE, '..', 'assets');
}

/**
 * The repository's pack in a development checkout, where nothing is vendored into
 * `runtime-ts/assets/`: this module is `<repo>/runtime-ts/dist/assetsseams.js`, resolved through
 * symlinks (on this arm only, as the Python half resolves its own file), so the root is two levels up.
 * `test/assets.test.mjs` builds the layout in a temp dir and imports the real build output out of it.
 */
export function repoAssetsDir(): string {
  return join(realpathSync(HERE), '..', '..', 'assets');
}
