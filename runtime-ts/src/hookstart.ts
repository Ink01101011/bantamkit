/**
 * What the start of a session asks and no other hook does: the daily retention child and the two lines
 * about an older install. Their modules are loaded by the first question. NOT COMPILED: the Python halves
 * are in `tools/crabpot-bantamkit/adapters.py`.
 *
 * `require` of an ES module is Node 20.19 / 22.12; an older Node loads the modules here.
 */
import { createRequire } from 'node:module';

import type { UpdatePlatform, UpdateSignal } from './updatesignal.js';

type Retention = typeof import('./storage/retention.js');
type Signal = typeof import('./updatesignal.js');
let retention: Retention | undefined;
let signal: Signal | undefined;
if (!(process.features as { require_module?: boolean }).require_module) {
  retention = await import('./storage/retention.js');
  signal = await import('./updatesignal.js');
}
const load = createRequire(import.meta.url);
const signals = (): Signal => (signal ??= load('./updatesignal.js') as Signal);

/** `storage/retention.ts`'s `maybeSpawn`. */
export const startRetention = (home: string, cwd: string): string =>
  (retention ??= load('./storage/retention.js') as Retention).maybeSpawn(home, cwd);

/** `updatesignal.ts`'s functions of these names. */
export const olderHooks = (home: string): string | null => signals().olderHooks(home);
export const updateSignal = (platform: UpdatePlatform, home: string, warn: (text: string) => void): UpdateSignal =>
  signals().updateSignal(platform, home, warn);
