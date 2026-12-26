/**
 * The detached Retention child's body, `<cwd> <home>` (#204, S4; job69 J69-6; #205 A3; #206).
 *
 * `childDay` (`retention.ts`, compiled) holds the order: the sweep, the daily skill audit, the
 * experience miner. This module hands it Node's two runs and is not compiled: the dynamic
 * `import()` of the miner is Node's own (`bantamkit.storage.retention`'s `child_main` is the
 * Python half). Silent; always 0.
 *
 * #205 Amendment A3: it wakes when the sweep OR the skill audit is on and claims the day either
 * way. The sweep runs only when `BANTAMKIT_RETENTION` is not off; with it off the child deletes,
 * moves or rewrites NOTHING but `retention.json`'s claim and `skill-audit.json` (`skill-host`'s
 * `child` snapshot case). The audit runs after the sweep, under the same stamp, only when
 * `BANTAMKIT_SKILL_AUDIT` is not off; anything it or the miner throws is swallowed.
 *
 * #206 Task 8: the experience miner (`skillmine.daily`) runs after the audit, under the same
 * switch and stamp. With the sweep off the only files the child may then change are the claim,
 * `skill-audit.json`, `skill-proposals.json`, `skill-miner-cache.json`, `skills-state.json`,
 * `skill-drafts.jsonl`, and paths under `~/.bantamkit/skills`, `~/.bantamkit/skill-backups` and
 * `<project>/.bantamkit/skills` (`skill-miner`'s snapshot case).
 */
import { daily as dailySkillAudit } from '../skillreport.js';
import { childDay } from './retention.js';

/**
 * The audit the child runs, through one object a test swaps `daily` on (J90-3F: to show that an
 * audit that throws anything costs neither the sweep nor the child's exit, the Python shim's
 * `child_main` patched through `bantamkit.skillreport.daily`).
 */
export const childAudit = { daily: dailySkillAudit };

export function childMain(argv: readonly string[], now: string | null = null): Promise<number> {
  return childDay(
    argv,
    now,
    (home, cwd, stamp) => childAudit.daily(home, cwd, stamp),
    // Imported here, not at the top, so a hook that only imports this module never loads the miner.
    async (home, cwd, stamp) => (await import('../skillmine.js')).daily(home, cwd, stamp),
  );
}
