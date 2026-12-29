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
import { bornAfter, changedFiles, gitPlace, ignoredIn, pathKind, realPath, trackedIn } from './host.js';

interface Own {
  found?: string[];
}

const unitsOf = (state: DriveWorkflow): DriveState['units'] => readExt<DriveState>(state, 'drive')!.units;
const foundIn = (state: DriveWorkflow): string[] => readExt<Own>(state, 'bantamkit')?.found ?? [];

/** When the unit first started, `''` for never. */
export const firstStart = (state: DriveWorkflow, id: string): string =>
  state.items[id]!.transitions.find((t) => t.to.status === 'in_progress')?.at ?? '';

/**
 * Is `path` something that git ignores, all of it, in a worktree of the repository that was added beside
 * its own working tree? A plain folder that is only called a worktree is none.
 */
export function ignoredBelow(repo: string, worktree: string, path: string): boolean {
  if (!path.startsWith(`${worktree}/`) || pathKind(`${worktree}/.git`) !== 'file') return false;
  const place = gitPlace(worktree);
  if (place === null || place.top !== realPath(worktree) || place.common !== gitPlace(repo)?.common) return false;
  return (ignoredIn(worktree, path) ?? '') !== '' && trackedIn(path) === '' && changedFiles(path, true)?.length === 0;
}

/** The temp and build paths of a unit. */
const pathsOf = (fields: DriveState['units'][string]): string[] =>
  (fields.workspace ?? []).filter((e) => e.kind === 'temp' || e.kind === 'build').map((e) => e.path);

/**
 * `after`, with a note of each path that it declares, `before` did not, and that exists. What was
 * made after the unit first started may be its own work. What git ignores in the unit's worktree is not
 * noted either: `rights.ts` judges it, and a note would hold back the worktree for good.
 */
export function noteFound(before: DriveWorkflow | null, after: DriveWorkflow, repo: string): DriveWorkflow {
  const found = foundIn(after);
  const known = new Set(found);
  if (before !== null) for (const fields of Object.values(unitsOf(before))) for (const path of pathsOf(fields)) known.add(path);
  const added: string[] = [];
  for (const [id, fields] of Object.entries(unitsOf(after))) {
    const worktrees = (fields.workspace ?? []).filter((e) => e.kind === 'worktree');
    const start = firstStart(after, id);
    for (const path of pathsOf(fields)) {
      if (known.has(path) || added.includes(path)) continue;
      if (!pyLexists(path) || (start !== '' && bornAfter(path, Date.parse(start)) === true)) continue;
      if (worktrees.some((w) => ignoredBelow(repo, w.path, path))) continue;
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
