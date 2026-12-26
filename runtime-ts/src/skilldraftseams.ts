/**
 * The one seam of the compiled drafter (`skilldraftcore.ts`), NOT compiled: an adapter row on Python
 * (`tools/crabpot-bantamkit/crabpot.toml`).
 */
import type { Drafter } from './skilldraftcore.js';

/**
 * `drafter` with every failure of its `ask` one the walks' `catch` takes. A `catch` takes any throw here; a
 * compiled one lets Python's own exceptions through (an answer that is a list, a name that is no UTF-8).
 */
export function catchable(drafter: Drafter): Drafter {
  return drafter;
}
