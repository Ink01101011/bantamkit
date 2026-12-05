/**
 * The injection point a unit test overrides, as `retentionFs` is overridden: the host adapter
 * `skillreport.ts` gathers through (moved out of skillreport.ts unchanged, J94-9, so the compiled
 * module reads it through an adapter row; the Python shim's `select_adapter` is what its test patches).
 */
import { selectAdapter } from './skillhost.js';

export const skillreportDeps = { selectAdapter };
