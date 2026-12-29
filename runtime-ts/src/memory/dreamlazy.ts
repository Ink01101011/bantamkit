/**
 * `dream.ts`, loaded by the first dream: a hook runs on every prompt and none of them dreams in its own
 * process. NOT COMPILED: the Python halves are in `tools/crabpot-bantamkit/adapters.py`.
 *
 * `require` of an ES module is Node 20.19 / 22.12; an older Node loads the module here.
 */
import { createRequire } from 'node:module';

import type { DreamResult } from './dream.js';
import type { MemoryStore } from './store.js';

let loaded: typeof import('./dream.js') | undefined;
if (!(process.features as { require_module?: boolean }).require_module) loaded = await import('./dream.js');
const load = createRequire(import.meta.url);
const module = (): typeof import('./dream.js') => (loaded ??= load('./dream.js') as typeof import('./dream.js'));

/** `dream.ts`'s `dream`. */
export const dreamPass = (project: MemoryStore, profile: MemoryStore, dryRun: boolean): DreamResult =>
  module().dream(project, profile, dryRun);

/** `dream.ts`'s `dreamReply`. */
export const dreamReply = (status: string, result: DreamResult): string => module().dreamReply(status, result);
