/**
 * The skill miner (#206). Every name is compiled: `skillminecore.ts` (compiled to Python by
 * crabpot), the daily run included (J105-PT12); `errorName` is one of its two host seams
 * (`skillmineseams.ts`).
 */
export * from './skillminecore.js';
export { errorName } from './skillmineseams.js';
