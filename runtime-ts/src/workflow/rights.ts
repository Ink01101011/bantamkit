/**
 * What the clean-up of a job may delete. The job file cannot say it: a file can come with a
 * repository, and its text is then somebody else's. So each path that a call on this machine declares
 * is written down outside the repository, in `~/.bantamkit/workflow/`, with what stood there at that
 * moment, and only such a path is deleted, when it can be shown to be the work of the unit (`isMade`).
 * No record, or one that cannot be read: the path stays.
 *
 * One small file for each job, named by a hash of the real path of its job file, so a repository
 * that was moved or copied has none. It goes when the job is closed, and a new record takes away
 * those whose job file is gone. Also here: which folder may be a job's `workspace_root`.
 */
import { createHash } from 'node:crypto';
import { readExt } from 'ex-workflow';
import type { DriveState, DriveWorkflow } from 'ex-workflow/drive';
import { pyHome, pyLexists, PyOSError, pyReadText, pyScandirNames, PyUnicodeDecodeError, pyUnlink } from '../memory/pyfs.js';
import { placeOf, SIGNED, TRASH } from './cleanup.js';
import { firstStart, ignoredBelow } from './found.js';
import { bornAfter, fileId, fileSize, gitPlace, pathKind, privateFolder, realPath, savePrivate } from './host.js';
import { acquireLock, LOCK_STALE_MS, LOCK_WAIT_MS, releaseLock, sweepLeftovers } from './lock.js';
import { signedOn } from './neighbours.js';
import { jobPath, repoOf } from './store.js';

/** A record over this is not written, and not read. */
export const RECORD_MAX_BYTES = 1_000_000;
/** With so many jobs open on this machine no further one gets a record. */
export const RECORDS_MAX = 1000;

/** One declared path. */
interface Declared {
  /** Only `git worktree remove` deletes a `worktree`; a `folder` is a temp or build path. */
  as: 'folder' | 'worktree';
  /**
   * The inode of what stood there, `''` for nothing, or for what a unit made itself, `?` when it could
   * not be told, or not whether the unit made it. Without the device number, which a restart may change.
   */
  was: string;
  /** When nothing stood there, in ms: what is younger came after the job named it. A record of 1.0.0 lacks it. */
  at?: number;
}

interface JobRecord {
  /** The job file, by its real path. */
  state: string;
  /** `workspace_root` as the job has it, and its real path. */
  root: string;
  place: string;
  paths: Record<string, Declared>;
  /** The units that this machine started. */
  ran: string[];
  /** When it first started each, in ms; a record of 1.0.0 lacks it. */
  starts: Record<string, number>;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const driveOf = (state: DriveWorkflow): DriveState => readExt<DriveState>(state, 'drive')!;
const within = (p: string, dir: string): boolean => p === dir || p.startsWith(dir.endsWith('/') ? dir : `${dir}/`);
const slashes = (p: string): string => (process.platform === 'win32' ? p.replaceAll('\\', '/') : p);

// --------------------------------------------------------------------------------- the file

const folderOf = (): string => `${slashes(pyHome())}/.bantamkit/workflow`;
const fileOf = (state: string): string => `${folderOf()}/${createHash('sha256').update(state, 'utf8').digest('hex').slice(0, 32)}.json`;

function recordIn(text: string): JobRecord | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(v) || v['version'] !== 1) return null;
  const { state, root, place, paths, ran } = v;
  if (typeof state !== 'string' || typeof root !== 'string' || typeof place !== 'string') return null;
  if (!isObject(paths) || !Array.isArray(ran)) return null;
  const units: string[] = [];
  for (const id of ran) {
    if (typeof id !== 'string') return null;
    units.push(id);
  }
  const known: Record<string, Declared> = {};
  for (const [path, d] of Object.entries(paths)) {
    if (!isObject(d)) return null;
    const as = d['as'];
    const was = d['was'];
    if ((as !== 'folder' && as !== 'worktree') || typeof was !== 'string') return null;
    const at = d['at'];
    known[path] = { as, was, ...(typeof at === 'number' ? { at } : {}) };
  }
  const starts: Record<string, number> = {};
  const given = v['starts'];
  if (isObject(given)) for (const [id, at] of Object.entries(given)) if (typeof at === 'number') starts[id] = at;
  return { state, root, place, paths: known, ran: units, starts };
}

/** The record in `file`; `null` when there is none, `damaged` when it cannot be read. */
function readRecord(file: string): JobRecord | null | 'damaged' {
  if (!pyLexists(file)) return null;
  const size = fileSize(file);
  if (size === null || size < 0 || size > RECORD_MAX_BYTES) return 'damaged';
  try {
    return recordIn(pyReadText(file)) ?? 'damaged';
  } catch (e) {
    if (e instanceof PyOSError || e instanceof PyUnicodeDecodeError) return 'damaged';
    throw e;
  }
}

function remove(path: string): void {
  try {
    pyUnlink(path);
  } catch (e) {
    if (!(e instanceof PyOSError)) throw e;
  }
}

/** Takes away the records whose job file is gone; how many others are there? */
function countOthers(own: string): number {
  let names: string[];
  try {
    names = pyScandirNames(folderOf());
  } catch (e) {
    if (!(e instanceof PyOSError)) throw e;
    return 0;
  }
  let left = 0;
  for (const name of names) {
    const file = `${folderOf()}/${name}`;
    if (!name.endsWith('.json') || file === own) continue;
    const seen = readRecord(file);
    if (seen !== null && seen !== 'damaged' && pathKind(seen.state) === 'missing') remove(file);
    else left += 1;
  }
  return left;
}

/** Changes the record of the job file `state` under a lock; `''`, or why it stays as it was. */
function changeRecord(state: string, change: (now: JobRecord | null) => JobRecord | string): string {
  const folder = folderOf();
  const file = fileOf(state);
  if (!privateFolder(folder)) return `${folder} cannot be made a folder of yours alone`;
  if (!pyLexists(`${folder}/.gitignore`)) savePrivate(`${folder}/.gitignore`, '*\n');
  const lock = `${file}.lock`;
  const { held } = acquireLock(lock, LOCK_WAIT_MS, LOCK_STALE_MS);
  if (held === null) return `${lock} could not be taken`;
  try {
    sweepLeftovers(file, lock, LOCK_STALE_MS);
    const now = readRecord(file);
    const next = change(now === 'damaged' ? null : now);
    if (typeof next === 'string') return next;
    if (now === null && countOthers(file) >= RECORDS_MAX) return `${folder} holds ${RECORDS_MAX} open jobs already`;
    const text = `${JSON.stringify({ version: 1, ...next })}\n`;
    if (Buffer.byteLength(text, 'utf8') > RECORD_MAX_BYTES) return `the record would be over ${RECORD_MAX_BYTES} bytes`;
    return savePrivate(file, text) ? '' : `${file} could not be written`;
  } finally {
    releaseLock(held);
  }
}

// ------------------------------------------------------------------------ the workspace root

/** Does `p` hold a home folder, or is it one? Asked of the user's own, and by the usual places. */
function isHome(p: string): boolean {
  const home = realPath(slashes(pyHome()));
  if (home === null || within(home, p)) return true;
  return /^(\/Users|\/home|[A-Za-z]:\/Users)(\/[^/]+)?$/i.test(p) || p === '/root' || p === '/var/root' || p === '/private/var/root';
}

const OTHER = 'use the repository, or a new folder for this job alone';

/** Why no path below `root` may ever be deleted, or `''`: it holds more than any job's work. */
function placeProblem(root: string, repo: string): string {
  const place = placeOf(root);
  const own = realPath(repo);
  if (own === null) return `cannot tell where the repository is; ${OTHER}`;
  if (place === '/' || /^[A-Za-z]:\/?$/.test(place)) return `is the root of a disk; ${OTHER}`;
  if (isHome(place)) return `is a home folder or holds one; ${OTHER}`;
  if (place !== own && within(own, place)) return `holds the repository; ${OTHER}`;
  return '';
}

/** What the folder of a job may hold before the job: these, what the job names, and its worktrees. */
const PLAIN = [SIGNED, TRASH, '.gitignore', '.DS_Store'];

/** The first thing below `place` that is not the job's, `''` for none, `null` when it cannot be read. */
function foreignIn(place: string, declared: string[], repo: string): string | null {
  const git = gitPlace(repo);
  const folders = [''];
  for (let rel = folders.pop(); rel !== undefined; rel = folders.pop()) {
    let names: string[];
    try {
      names = pyScandirNames(`${place}${rel}`);
    } catch (e) {
      if (!(e instanceof PyOSError)) throw e;
      return null;
    }
    for (const name of names.sort()) {
      const inner = `${rel}/${name}`;
      if ((rel === '' && PLAIN.includes(name)) || declared.includes(inner)) continue;
      const full = `${place}${inner}`;
      if (pathKind(`${full}/.git`) === 'file' && git !== null && git.common !== '' && gitPlace(full)?.common === git.common) continue;
      if (pathKind(full) !== 'folder' || !declared.some((d) => d.startsWith(`${inner}/`))) return full;
      folders.push(inner);
    }
  }
  return '';
}

/** What a unit names, in a draft or in a job. */
interface Named {
  brief_path?: string;
  workspace?: { path: string }[];
}

/**
 * Why `root` cannot be the workspace of the job, or `''`. Allowed: the repository, a folder in it,
 * and a folder of the job's own. What the units name may be there already: their paths and briefs.
 */
export function rootProblem(root: string, repo: string, id: string, units: Named[]): string {
  return problemOfRoot(root, repo, id, namesOf(units), true);
}

const namesOf = (units: Named[]): string[] =>
  units.flatMap((unit) => [...(unit.brief_path === undefined ? [] : [unit.brief_path]), ...(unit.workspace ?? []).map((e) => e.path)]);

/** `shared`: a folder where jobs signed on is good as it is, since each of them is held to its own record. */
function problemOfRoot(root: string, repo: string, id: string, names: string[], shared: boolean): string {
  const problem = placeProblem(root, repo);
  if (problem !== '') return `workspace_root ${root} ${problem}`;
  const place = placeOf(root);
  const own = realPath(repo)!;
  // in a repository that is a home folder lies everything else too
  if (within(place, own) && !isHome(own)) return '';
  const kind = pathKind(place);
  if (kind === 'missing') return '';
  if (kind !== 'folder') return `workspace_root ${root} is not a folder; ${OTHER}`;
  if (shared && pathKind(`${place}/${SIGNED}`) === 'folder') return '';
  const declared: string[] = [];
  for (const path of names)
    for (const top of [root, place]) if (path.startsWith(`${top}/`)) declared.push(path.slice(top.length));
  const found = foreignIn(place, declared, repo);
  if (found === '') return '';
  if (found === null) return `workspace_root ${root} cannot be read; ${OTHER}`;
  return `workspace_root ${root} holds ${found}, which is not of this job; use a new folder for this job alone, such as ${root}/${id}`;
}

// ------------------------------------------------------------------------------ what is written

/** The real path of the job's file, `null` when it is not where its id says: the rights are another file's then. */
function stateOf(state: DriveWorkflow, file: string): string | null {
  const real = realPath(file);
  return real === realPath(jobPath(repoOf(file), driveOf(state).job.id)) ? real : null;
}

const asOf = (kind: string): Declared['as'] | null =>
  kind === 'worktree' ? 'worktree' : kind === 'temp' || kind === 'build' ? 'folder' : null;

const inodeOf = (path: string): string => {
  const id = fileId(path);
  return id === null ? '?' : id.slice(id.indexOf(':') + 1);
};

/** What the call says itself, not the file. */
export interface Said {
  /** The units whose `workspace` the call gives. */
  units: string[];
  /** It gives the `workspace_root`. */
  root: boolean;
}

/**
 * Writes down what this call declares: the paths that `before` lacks (`null`: a new job), and those
 * it names again. Call it under the job's lock. Answers a sentence for `notes`, or `''`.
 */
export function declare(before: DriveWorkflow | null, after: DriveWorkflow, file: string, said: Said): string {
  const { job, units } = driveOf(after);
  const root = job.workspace_root;
  if (root === undefined) return '';
  const known = new Set<string>();
  if (before !== null) for (const u of Object.values(driveOf(before).units)) for (const e of u.workspace ?? []) known.add(`${String(asOf(e.kind))} ${e.path}`);
  const added: { id: string; path: string; as: Declared['as'] }[] = [];
  const all: Record<string, Declared['as']> = {};
  for (const [id, unit] of Object.entries(units)) {
    for (const e of unit.workspace ?? []) {
      const as = asOf(e.kind);
      if (as === null) continue;
      all[e.path] = as;
      if (said.units.includes(id) || !known.has(`${as} ${e.path}`)) added.push({ id, path: e.path, as });
    }
  }
  if (before !== null && !said.root && added.length === 0) return '';
  const state = stateOf(after, file);
  if (state === null) return keptNote('its file has not the name of the job');
  const place = placeOf(root);
  const why = changeRecord(state, (old) => {
    let now = before === null || old === null || old.root !== root || old.place !== place ? null : old;
    if (now === null) {
      const problem = rootProblem(root, repoOf(file), job.id, Object.values(units));
      if (problem !== '') return problem;
      now = { state, root, place, paths: {}, ran: [], starts: {} };
    }
    const paths: Record<string, Declared> = {};
    for (const [path, d] of Object.entries(now.paths)) if (all[path] === d.as) paths[path] = d;
    for (const { id, path, as } of added) {
      // named once more: what stood there the first time counts
      if (known.has(`${as} ${path}`) && paths[path] !== undefined) continue;
      if (pathKind(path) === 'missing') paths[path] = { as, was: '', at: Date.now() };
      else paths[path] = { as, was: wasOf(after, { ...now, paths }, repoOf(file), id, path, as) };
    }
    return { ...now, paths };
  });
  return why === '' ? '' : keptNote(why);
}

const keptNote = (why: string): string => `what the units leave behind will be kept, not deleted, because this machine has no record of it: ${why}`;

/**
 * `was` of a path where something stands. `''`: it is the job's own, made after this machine
 * first started the unit that declares it, or ignored by git in a worktree of the unit's own.
 */
function wasOf(state: DriveWorkflow, now: JobRecord, repo: string, id: string, path: string, as: string): string {
  if (as === 'worktree') return inodeOf(path);
  if (Object.hasOwn(now.starts, id) && bornAfter(path, now.starts[id]!) === true) return '';
  return inOwnWorktree(state, now, repo, id, path) ? '' : now.ran.includes(id) ? '?' : inodeOf(path);
}

/**
 * May what stands at `path` go as the work of the job? It came later (`cameLater`), or git ignores it in a
 * worktree that did. Whatever else came there, such as an older folder that was moved, stays.
 */
function isMade(state: DriveWorkflow, now: JobRecord, repo: string, path: string, as: string): boolean {
  for (const [id, { workspace = [] }] of Object.entries(driveOf(state).units)) {
    if (!workspace.some((e) => e.path === path)) continue;
    return cameLater(state, now, id, path) || (as === 'folder' && inOwnWorktree(state, now, repo, id, path));
  }
  return false;
}

/**
 * Was what stands at `path`, whose record says `''`, made after the moment when nothing stood there and the job
 * named it? Without such a moment in the record: after the unit `id` first started. A disk that gives no birth
 * time cannot show it, and shows nothing against it either: there the record alone counts.
 */
function cameLater(state: DriveWorkflow, now: JobRecord, id: string, path: string): boolean {
  // a record of 1.0.0 says that it started the unit, and only the job file says when
  const start = Object.hasOwn(now.starts, id) ? now.starts[id]! : now.ran.includes(id) ? Date.parse(firstStart(state, id)) : NaN;
  const mark = now.paths[path]!.at ?? start;
  const born = bornAfter(path, mark);
  return born === null || (mark > 0 && born);
}

/** Does git ignore the path in a worktree of the unit that came after the job named that? */
const inOwnWorktree = (state: DriveWorkflow, now: JobRecord, repo: string, id: string, path: string): boolean =>
  (driveOf(state).units[id]!.workspace ?? []).some(
    (w) =>
      w.kind === 'worktree' &&
      Object.hasOwn(now.paths, w.path) &&
      now.paths[w.path]!.was === '' &&
      cameLater(state, now, id, w.path) &&
      ignoredBelow(repo, w.path, path),
  );

/** Writes down that this machine starts the units. */
export function noteRun(state: DriveWorkflow, file: string, units: string[]): void {
  const own = driveOf(state).job.workspace_root === undefined ? null : stateOf(state, file);
  if (own === null || units.length === 0) return;
  const now = readRecord(fileOf(own));
  if (now === null || now === 'damaged' || units.every((id) => now.ran.includes(id))) return;
  changeRecord(own, (old) => {
    if (old === null) return 'no record';
    const starts = { ...old.starts };
    for (const id of units) if (!old.ran.includes(id)) starts[id] = Date.now();
    return { ...old, ran: [...new Set([...old.ran, ...units])], starts };
  });
}

/** The job is closed: nothing of it is deleted any more. */
export function forget(state: DriveWorkflow, file: string): void {
  const own = stateOf(state, file);
  if (own !== null) remove(fileOf(own));
}

// ------------------------------------------------------------------------------- what is asked

export interface Rights {
  /** This machine recorded the job with this `workspace_root`: bantamkit may write there. */
  held: boolean;
  /** Why the path stays, or `''`. */
  refusal(path: string, kind: string): string;
}

const DOUBT =
  'was there when the job named it, and nothing shows that it was made after its unit started; look at it, then delete it yourself';
const OLDER = 'nothing shows that it was made after the job named it; look at it, then delete it yourself';

/**
 * What this machine's record of the job at `state` shows to be a job's work in the folder `place`: the paths
 * where nothing stood when they were named, unless something older was moved there since. No job file is asked:
 * its text, its id and what it calls evidence prove nothing.
 */
function madeIn(place: string, state: string): string[] {
  const seen = readRecord(fileOf(state));
  if (seen === null || seen === 'damaged' || seen.state !== state || seen.place !== place) return [];
  const out: string[] = [];
  for (const [path, { was, at }] of Object.entries(seen.paths)) {
    if (was !== '' || (pathKind(path) !== 'missing' && bornAfter(path, at ?? NaN) === false)) continue;
    out.push(path.startsWith(`${seen.root}/`) ? place + path.slice(seen.root.length) : path);
  }
  return out;
}

/** What may be deleted of the job in the file `opened`. `confirmed`: paths that a person named in this very call. */
export function rightsOf(state: DriveWorkflow, opened: string, confirmed: string[] = []): Rights {
  const { id, workspace_root: root } = driveOf(state).job;
  const own = root === undefined ? null : stateOf(state, opened);
  const file = own === null ? '' : fileOf(own);
  const seen = own === null ? null : readRecord(file);
  const mine = seen !== null && seen !== 'damaged' && seen.state === own && seen.root === root && seen.place === placeOf(root) ? seen : null;
  // asked once
  const told: string[] = [];
  const problemOf = (): string => {
    if (told.length === 0) told.push(root === undefined ? '' : strangeRoot(root).slice(`workspace_root ${root} `.length));
    return told[0]!;
  };
  const strangeRoot = (at: string): string => {
    const signed = signedOn(placeOf(at));
    if (signed === null) return `workspace_root ${at} cannot be read`;
    return problemOfRoot(at, repoOf(opened), id, signed.flatMap((s) => madeIn(placeOf(at), s)), false);
  };
  const unknown = (path: string): string => {
    const why =
      seen === 'damaged' ? `the record on this machine, ${file}, cannot be read` : 'this machine has no record that a call here declared it';
    const problem = problemOf();
    if (problem !== '') return `${why}, and the workspace_root ${problem.split(';')[0]}; look at it and delete it yourself`;
    if (confirmed.includes(path)) return '';
    return `${why}; look at it, then delete it yourself, or, once a person agrees, name it in args.paths of the op cleanup`;
  };
  return {
    held: mine !== null,
    refusal: (path, kind) => {
      const declared = mine !== null && Object.hasOwn(mine.paths, path) ? mine.paths[path]! : null;
      if (declared === null || declared.as !== asOf(kind)) return unknown(path);
      // gone, or in the trash of a clean-up that was stopped
      if (declared.was === '') return pathKind(path) === 'missing' || isMade(state, mine!, repoOf(opened), path, declared.as) ? '' : OLDER;
      if (declared.as === 'folder') return declared.was === '?' ? DOUBT : 'is a path that was there before the job named it';
      return declared.was === inodeOf(path) ? '' : 'is not the worktree that stood there when the job named it; delete it yourself';
    },
  };
}
