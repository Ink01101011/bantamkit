/**
 * What was on the disk before the job named it. A temp or build path of a unit that never ran may be
 * deleted, and the disk alone cannot tell who made it: so a declared path that already exists is
 * noted in the job when it is declared, and the clean-up leaves it alone. The note can only keep a path:
 * the right to delete one is `rights.ts`'s, which does not ask the job file.
 */
import { readExt, writeExt } from 'ex-workflow';
import type { DriveState, DriveWorkflow } from 'ex-workflow/drive';
import { pyLexists } from '../memory/pyfs.js';
import type { Keep } from './cleanup.js';
import { bornAfter, ignoredIn } from './host.js';

interface Own {
  found?: string[];
}

const unitsOf = (state: DriveWorkflow): DriveState['units'] => readExt<DriveState>(state, 'drive')!.units;
const foundIn = (state: DriveWorkflow): string[] => readExt<Own>(state, 'bantamkit')?.found ?? [];

/** When the unit first started, `''` for never. */
export const firstStart = (state: DriveWorkflow, id: string): string =>
  state.items[id]!.transitions.find((t) => t.to.status === 'in_progress')?.at ?? '';

/** The temp and build paths of the units. */
function pathsOf(state: DriveWorkflow, unit?: string): string[] {
  const out: string[] = [];
  for (const [id, fields] of Object.entries(unitsOf(state))) {
    if (unit !== undefined && id !== unit) continue;
    for (const { path, kind } of fields.workspace ?? []) if (kind === 'temp' || kind === 'build') out.push(path);
  }
  return out;
}

/**
 * `after`, with a note of each path that it declares, `before` did not, and that exists. What was
 * made after the unit first started may be its own work. What git ignores in the unit's worktree goes with the
 * worktree in any case, and would hold it back for good.
 */
export function noteFound(before: DriveWorkflow | null, after: DriveWorkflow): DriveWorkflow {
  const found = foundIn(after);
  const known = before === null ? [] : pathsOf(before);
  const added: string[] = [];
  for (const id of Object.keys(unitsOf(after))) {
    const worktrees = (unitsOf(after)[id]!.workspace ?? []).filter((e) => e.kind === 'worktree');
    const start = firstStart(after, id);
    for (const path of pathsOf(after, id)) {
      if (known.includes(path) || found.includes(path) || added.includes(path)) continue;
      if (!pyLexists(path) || (start !== '' && bornAfter(path, Date.parse(start)))) continue;
      if (worktrees.some((w) => path.startsWith(`${w.path}/`) && (ignoredIn(w.path, path) ?? '') !== '')) continue;
      added.push(path);
    }
  }
  if (added.length === 0) return after;
  return writeExt(after, 'bantamkit', { ...readExt<Own>(after, 'bantamkit'), found: [...found, ...added] });
}

/** For the clean-up. */
export function keepFound(state: DriveWorkflow): Keep[] {
  return foundIn(state).map((path) => ({ what: 'a path that was there before the job named it', path }));
}
