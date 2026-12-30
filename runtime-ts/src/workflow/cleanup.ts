/**
 * Deleting what units left behind (J105-BA3; spec section 5). ex-workflow's plan says which paths
 * may go; here each one is checked on the disk first. Links, mounts and other names of one folder
 * are NOT compared by ex-workflow, so these checks are the only guard. Before all of them stands the
 * right to delete (`rights.ts`): the plan comes from the job file, which may be somebody else's.
 *
 * `cleanUp` runs under the job's lock and moves the paths into the trash; `sweepTrash` deletes them
 * after the lock is given back. A check that cannot be made
 * counts as failed. Paths have `/`
 * between their parts.
 */
import { createHash } from 'node:crypto';
import { pyScandirNames, PyOSError } from '../memory/pyfs.js';
import {
  changedFiles,
  deviceOf,
  fileId,
  gitPlace,
  hasOwnCommits,
  ignoredIn,
  isMerged,
  lookInto,
  makeFolder,
  mountIn,
  newName,
  pathKind,
  realPath,
  removeEmpty,
  removeTree,
  removeWorktree,
  rename,
  trackedIn,
  usersOf,
} from './host.js';
import type { Contents, GitPlace } from './host.js';

/** What the checks ask; `host.ts` answers, a test may put in its own. `null` is "cannot tell". */
export interface CleanupHost {
  pathKind(p: string): 'missing' | 'link' | 'folder' | 'file' | null;
  realPath(p: string): string | null;
  fileId(p: string): string | null;
  deviceOf(p: string): string | null;
  mountIn(real: string): string | null;
  usersOf(real: string): number[] | null;
  lookInto(p: string): Contents | null;
  changedFiles(p: string, untracked: boolean): string[] | null;
  trackedIn(p: string): string | null;
  ignoredIn(worktree: string, p: string): string | null;
  hasOwnCommits(repo: string): boolean | null;
  gitPlace(folder: string): GitPlace | null;
  isMerged(repo: string, worktree: string, into: string): boolean | null;
  removeWorktree(repo: string, worktree: string): string;
  newName(): string;
  makeFolder(p: string): boolean;
  rename(from: string, to: string): 'moved' | 'busy' | null;
  removeTree(p: string): boolean;
  removeEmpty(p: string): boolean;
  namesIn(folder: string): string[] | null;
}

function namesIn(folder: string): string[] | null {
  try {
    return pyScandirNames(folder);
  } catch (e) {
    if (!(e instanceof PyOSError)) throw e;
    return null;
  }
}

const MACHINE: CleanupHost = {
  pathKind,
  realPath,
  fileId,
  deviceOf,
  mountIn,
  usersOf,
  lookInto,
  changedFiles,
  trackedIn,
  ignoredIn,
  hasOwnCommits,
  gitPlace,
  isMerged,
  removeWorktree,
  newName,
  makeFolder,
  rename,
  removeTree,
  removeEmpty,
  namesIn,
};

/** One entry of `report().workspace.remove`. */
export interface PlannedPath {
  item: string;
  path: string;
  kind: string;
}

/** A file or folder that must stay, whatever the plan says. */
export interface Keep {
  /** For the reason, such as `the brief of "A"`. */
  what: string;
  /** Absolute, or relative to the repository or the workspace root. */
  path: string;
  /** A commit may hold it: then it holds back a worktree only when git ignores it there. */
  committed?: boolean;
  /** For `others`: it counts before it exists, since a unit may make it at any moment. */
  declared?: boolean;
  /** For `others`: it also holds back what lies in it, but not when the whole workspace does. */
  around?: boolean;
  /** For `others`: only for a time, so the path waits. */
  waits?: boolean;
}

/** What the other jobs of the workspace use, as `neighbours.ts` finds it. */
export interface Others {
  /** Why that cannot be told, or `''`. Then nothing is deleted. */
  problem: string;
  keep: Keep[];
  /** All that was read: the same texts, the same answer. */
  texts: string[];
}

export interface CleanupJob {
  workspaceRoot: string;
  repo: string;
  /** `job.repo.branch`: a worktree merged there is merged too. */
  branch?: string;
  /** The cleanup was asked for by name: a path that a check could not judge, or that holds unsaved work, is recorded as kept. Otherwise it waits for the next call. */
  final?: boolean;
  /** Tells the job from the others of the workspace, in the trash. */
  owner?: string;
  keep: Keep[];
  /** Why the job has no right to delete the path, or `''`: `rights.ts`, never the job file. Asked first, and right before the removal. */
  refusal(path: string, kind: string): string;
  /** Asked for each path: before the slow checks, right before its removal, and right after its move. */
  others?: () => Others;
}

/** One entry of the ceremony `cleanup`. */
export interface CleanupResult {
  item: string;
  path: string;
  outcome: 'removed' | 'kept';
  bytes?: number;
  reason?: string;
}

/** A path without an answer yet: nothing is recorded, and the next call tries again. */
export interface WaitingPath {
  item: string;
  path: string;
  reason: string;
}

export interface Cleaned {
  /** For the ceremony `cleanup`, which refuses an empty list. */
  results: CleanupResult[];
  waiting: WaitingPath[];
}

/**
 * What lies here is deleted by the next sweep of any job, but for the folders `held-...`: a path is
 * in one while it is looked at once more after its move, and only its own job touches that.
 */
export const TRASH = '.workflow-trash';
const HELD = 'held-';
/** Where the jobs of a workspace sign on. */
export const SIGNED = '.workflow-jobs';

const nameOf = (p: string): string => p.slice(p.lastIndexOf('/') + 1);
const parentOf = (p: string): string => {
  const cut = p.lastIndexOf('/');
  return cut <= 0 ? '/' : p.slice(0, cut);
};
/** Is `p` the folder `dir` or in it? */
const within = (p: string, dir: string): boolean => p === dir || p.startsWith(dir.endsWith('/') ? dir : `${dir}/`);
const isAbsolute = (p: string): boolean => p.startsWith('/') || /^[A-Za-z]:\//.test(p);

/** The path and the folders above it. */
export function chainOf(p: string): string[] {
  const out = [p];
  let at = p;
  for (;;) {
    const up = parentOf(at);
    if (up === at || !at.includes('/')) return out;
    out.push(up);
    at = up;
  }
}

/** Something that must stay: its real path, and the ids of it and of every folder above it. */
interface Guard {
  what: string;
  real: string;
  ids: string[];
  committed: boolean;
}

function guardOf(host: CleanupHost, what: string, real: string, committed = false): Guard {
  const ids: string[] = [];
  for (const p of chainOf(real)) {
    const id = host.fileId(p);
    if (id !== null) ids.push(id);
  }
  return { what, real, ids, committed };
}

type Verdict =
  | { go: true; real: string; id: string; bytes: number }
  | { go: false; outcome: 'gone' | 'kept' | 'unsure' | 'unsaved' | 'waiting'; reason: string };

const kept = (reason: string): Verdict => ({ go: false, outcome: 'kept', reason });
/** A check that got no answer, such as a command that ran out of time. The path stays. */
const unsure = (reason: string): Verdict => ({ go: false, outcome: 'unsure', reason });
/** Work that is saved nowhere else yet: a commit, a merge or a push changes the answer. */
const unsaved = (reason: string): Verdict => ({ go: false, outcome: 'unsaved', reason });

/** What holds for every path of the job; asked once per call. */
interface Ground {
  root: string;
  repo: string;
  /** The repository's own folder; `''` when the job's folder is no repository. */
  gitFolder: string;
  guards: Guard[];
}

/** The ground, or the sentence that says which part of it cannot be told. */
function groundOf(host: CleanupHost, job: CleanupJob): Ground | string {
  const root = host.realPath(job.workspaceRoot);
  if (root === null) return 'cannot tell where the workspace is';
  const repo = host.realPath(job.repo);
  if (repo === null) return 'cannot tell where the repository is';
  const place = host.gitPlace(repo);
  if (place === null) return 'git cannot tell about the repository';
  const guards = [guardOf(host, 'the repository', repo)];
  if (place.common !== '') guards.push(guardOf(host, "the repository's .git", place.common));
  for (const k of job.keep) {
    const places = isAbsolute(k.path) ? [k.path] : [`${repo}/${k.path}`, `${root}/${k.path}`];
    for (const p of places) {
      const kind = host.pathKind(p);
      if (kind === 'missing') continue;
      // what cannot be followed is compared as it is written
      guards.push(guardOf(host, k.what, host.realPath(p) ?? p, k.committed));
      // a link that must stay is itself something that must stay
      if (kind !== 'link') continue;
      const parent = host.realPath(parentOf(p));
      if (parent !== null) guards.push(guardOf(host, k.what, `${parent}/${nameOf(p)}`, k.committed));
    }
  }
  return { root, repo, gitFolder: place.common, guards };
}

/** Check 1: the path lies in the workspace, by its one real name, and holds nothing that must stay. */
function checkPlace(host: CleanupHost, job: CleanupJob, ground: Ground, entry: PlannedPath): Verdict | null {
  const parent = host.realPath(parentOf(entry.path));
  if (parent === null) return unsure('cannot tell where it lies');
  if (!within(parent, ground.root)) return kept('outside the workspace');
  if (!within(entry.path, job.workspaceRoot) || entry.path === job.workspaceRoot) return kept('outside the workspace');
  const real = `${parent === '/' ? '' : parent}/${nameOf(entry.path)}`;
  // a link on the way, `..`, or another spelling: the plan compared a different name than the disk has
  if (real.slice(ground.root.length) !== entry.path.slice(job.workspaceRoot.length)) {
    return kept(`is another name of ${real}`);
  }
  for (const part of real.split('/')) {
    const low = part.toLowerCase();
    if (low === '.git' || low === '.bantamkit') return kept(`lies in a ${low} folder`);
  }
  for (const part of real.slice(ground.root.length + 1).split('/')) {
    const low = part.toLowerCase();
    if (low === '.workflow' || low === '.shiftwork' || low === TRASH || low === SIGNED) return kept(`lies in a ${low} folder`);
  }
  return null;
}

/** Check 2, and the rest of check 1 that needs to know that the path is no link. */
function checkSelf(host: CleanupHost, ground: Ground, entry: PlannedPath, real: string): Verdict | null {
  const kind = host.pathKind(real);
  if (kind === null) return unsure('cannot tell what it is');
  if (kind === 'link') return kept('is a link');
  const device = host.deviceOf(real);
  const above = host.deviceOf(parentOf(real));
  const base = host.deviceOf(ground.root);
  if (device === null || above === null || base === null) return unsure('cannot tell whether it is a mount');
  if (device !== above) return kept('is a mount');
  if (device !== base) return kept('lies on another disk than the workspace');
  const mount = host.mountIn(real);
  if (mount === null) return unsure('cannot tell whether it is a mount');
  if (mount !== '') return kept(mount === real ? 'is a mount' : `holds the mount ${mount}`);
  const named = host.realPath(real);
  if (named === null) return unsure('cannot tell where it lies');
  if (named !== real) return kept(`is another name of ${named}`);
  const id = host.fileId(real);
  if (id === null) return unsure('cannot tell which folder it is');
  for (const g of ground.guards) {
    // `checkWorktree` asks about it
    if (g.committed && entry.kind === 'worktree') continue;
    if (g.real === real) return kept(`is ${g.what}`);
    if (within(g.real, real) || g.ids.includes(id)) return kept(`holds ${g.what}`);
  }
  if (ground.gitFolder !== '' && within(real, ground.gitFolder)) return kept("lies in the repository's .git");
  return null;
}

/** Check 4: nothing in it that exists only there. */
function checkContents(host: CleanupHost, entry: PlannedPath, real: string, found: Contents | null): Verdict | null {
  if (found === null) return unsure('cannot read all of it');
  if (found.mount !== '') return kept(`holds the mount ${found.mount}`);
  if (entry.kind !== 'worktree') {
    // a source folder, declared by mistake: what is new in it is in no commit
    const tracked = host.trackedIn(real);
    if (tracked === null) return unsure('git cannot tell whether it holds files it tracks');
    if (tracked !== '') return kept(`holds ${tracked}, which git tracks`);
  }
  const changed = host.changedFiles(real, false);
  if (changed === null) return unsure('git cannot tell whether it holds changes');
  const first = changed[0];
  if (first !== undefined) return unsaved(`holds ${first}, which has changes that no commit holds`);
  if (found.state !== '') {
    const reason = `holds the state folder ${found.state}`;
    // jobs whose workspace lies in the path: they sign off when they end
    return nameOf(found.state).toLowerCase() === SIGNED ? unsaved(reason) : kept(reason);
  }
  for (const memory of found.memories) {
    // facts that git holds are safe in a clean worktree; what it ignores is there only
    const lost = entry.kind === 'worktree' ? host.ignoredIn(real, memory) : memory;
    if (lost === null) return unsure(`git cannot tell whether a commit holds ${memory}`);
    if (lost !== '') return kept(`holds the folder ${memory}`);
  }
  for (const w of found.worktrees) {
    if (w === real && entry.kind === 'worktree') continue;
    return kept(w === real ? 'is a worktree or submodule' : `holds the worktree or submodule ${w}`);
  }
  for (const r of found.repos) {
    // a repository in it has its own answer; the one it lies in was asked above
    const own = r === real ? [] : host.changedFiles(r, false);
    if (own === null) return unsure(`git cannot tell about the repository ${r}`);
    const file = own[0];
    if (file !== undefined) return unsaved(`holds ${r}/${file}, which has changes that no commit holds`);
    const commits = host.hasOwnCommits(r);
    if (commits === null) return unsure(`git cannot tell about the repository ${r}`);
    if (commits) return unsaved(`holds the repository ${r} with commits that no remote has`);
  }
  return null;
}

/** Check 5: a worktree of this repository, clean and merged. */
function checkWorktree(host: CleanupHost, job: CleanupJob, ground: Ground, real: string): Verdict | null {
  const place = host.gitPlace(real);
  if (place === null) return unsure('git cannot tell about the worktree');
  if (place.top !== real || place.common !== ground.gitFolder) return kept('is not a worktree of the repository');
  const changed = host.changedFiles(real, true);
  if (changed === null) return unsure('git cannot tell whether it has changes');
  const first = changed[0];
  if (first !== undefined) return unsaved(`has changes: ${first}`);
  const into = ['HEAD'];
  if (job.branch !== undefined && job.branch !== '') into.push(`refs/heads/${job.branch}`);
  const answers: (boolean | null)[] = [];
  for (const target of into) {
    answers.push(host.isMerged(ground.repo, real, target));
    if (answers.includes(true)) break;
  }
  if (!answers.includes(true)) {
    return answers.includes(null) ? unsure('git cannot tell whether it is merged') : unsaved('is not merged');
  }
  for (const g of ground.guards) {
    const lost = g.committed ? checkCommitted(host, real, g.what, g.real) : null;
    if (lost !== null) return lost;
  }
  return null;
}

/** A handed-off file in a clean worktree is in a commit, unless git ignores it. */
function checkCommitted(host: CleanupHost, real: string, what: string, file: string): Verdict | null {
  if (file === real || !within(file, real)) return null;
  const ignored = host.ignoredIn(real, file);
  if (ignored === null) return unsure(`git cannot tell whether a commit holds ${what}`);
  return ignored === '' ? null : unsaved(`holds ${what}; git ignores ${ignored}`);
}

/** The real name of a path that may not exist: that of the nearest folder above it, and the rest. */
function namedPlace(host: CleanupHost, path: string): string {
  let rest = '';
  for (const p of chainOf(path)) {
    const real = host.realPath(p);
    if (real !== null) return rest === '' ? real : `${real === '/' ? '' : real}${rest}`;
    rest = `/${nameOf(p)}${rest}`;
  }
  return path;
}

/** `namedPlace` on this machine. */
export const placeOf = (path: string): string => namedPlace(MACHINE, path);

/** Does another job use the path, or something in it or around it? */
function checkOthers(host: CleanupHost, ground: Ground, entry: PlannedPath, real: string, others: Others): Verdict | null {
  if (others.problem !== '') return unsure(others.problem);
  const ids = new Map<string, string | null>();
  const idOf = (p: string): string | null => {
    const known = ids.get(p);
    if (known !== undefined) return known;
    const id = host.fileId(p);
    ids.set(p, id);
    return id;
  };
  const self = idOf(real);
  if (self === null) return unsure('cannot tell which folder it is');
  const above = chainOf(real).map((p) => idOf(p));
  for (const k of others.keep) {
    const kind = host.pathKind(k.path);
    if (kind === 'missing' && k.declared !== true) continue;
    const places = [namedPlace(host, k.path)];
    // a link that must stay is itself something that must stay
    if (kind === 'link') places.push(`${namedPlace(host, parentOf(k.path))}/${nameOf(k.path)}`);
    for (const place of places) {
      if (k.committed === true && entry.kind === 'worktree') {
        const lost = checkCommitted(host, real, k.what, place);
        if (lost !== null) return lost;
        continue;
      }
      const stay = k.waits === true ? unsaved : kept;
      const id = idOf(place);
      if (place === real || id === self) return stay(`is ${k.what}`);
      if (within(place, real) || chainOf(place).some((p) => idOf(p) === self)) return stay(`holds ${k.what}`);
      if (k.around !== true || within(ground.root, place)) continue;
      if (within(real, place) || (id !== null && above.includes(id))) return stay(`lies in ${k.what}`);
    }
  }
  return null;
}

/** All checks of one path, in the order of the spec; the first that fails answers. */
function judge(host: CleanupHost, job: CleanupJob, ground: Ground | string, entry: PlannedPath): Verdict {
  if (entry.kind !== 'temp' && entry.kind !== 'build' && entry.kind !== 'worktree') {
    return kept(`is of the kind ${entry.kind}, which always stays`);
  }
  if (host.pathKind(entry.path) === 'missing') return { go: false, outcome: 'gone', reason: '' };
  if (typeof ground === 'string') return unsure(ground);
  const place = checkPlace(host, job, ground, entry);
  if (place !== null) return place;
  const real = ground.root + entry.path.slice(job.workspaceRoot.length);
  const id = host.fileId(real);
  const self = checkSelf(host, ground, entry, real);
  if (self !== null) return self;
  if (id === null) return unsure('cannot tell which folder it is');
  const used = job.others === undefined ? null : checkOthers(host, ground, entry, real, job.others());
  if (used !== null) return used;
  if (entry.kind === 'worktree') {
    // many wait here for their merge, at each call and under the lock: the slow checks are not for them
    const early = checkWorktree(host, job, ground, real);
    if (early !== null && !early.go && early.outcome === 'unsaved') return early;
  }
  const users = host.usersOf(real);
  if (users === null) return unsure('cannot tell whether a process uses it');
  if (users.length > 0) {
    return { go: false, outcome: 'waiting', reason: `in use by process ${users.join(', ')}` };
  }
  const found = host.lookInto(real);
  const contents = checkContents(host, entry, real, found);
  if (contents !== null) return contents;
  if (entry.kind === 'worktree') {
    const tree = checkWorktree(host, job, ground, real);
    if (tree !== null) return tree;
  }
  return { go: true, real, id, bytes: found === null ? 0 : found.bytes };
}

/** The place of one path of one job while it is looked at after its move. */
function heldPlace(root: string, job: CleanupJob, path: string): string {
  const key = createHash('sha256').update(`${job.owner ?? ''}\0${path}`, 'utf8').digest('hex');
  return `${root}/${TRASH}/${HELD}${key.slice(0, 32)}`;
}

const CHANGED = 'another job changed while it was moved';

/** Did the other jobs say the same twice? */
function sameTexts(a: Others, b: Others): boolean {
  return b.problem === '' && a.texts.length === b.texts.length && a.texts.every((t, i) => t === b.texts[i]);
}

/**
 * `''` when the path is in the trash, `busy` when a process holds it, else why it stays. `last` is
 * what the other jobs said right before.
 */
function moveToTrash(
  host: CleanupHost,
  job: CleanupJob,
  ground: Ground,
  path: string,
  found: { real: string; id: string },
  last: Others | null,
): string {
  const { root } = ground;
  const { real, id } = found;
  const held = heldPlace(root, job, path);
  const trash = `${root}/${TRASH}`;
  const kind = host.pathKind(trash);
  if (kind !== 'missing' && kind !== 'folder') return `${trash} is not a folder`;
  const to = `${held}/${nameOf(real)}`;
  let answer: 'moved' | 'busy' | null = null;
  // twice: the sweep of another job may remove the empty folder before the path is in it
  for (let i = 0; i < 2 && answer === null; i++) {
    if (!host.makeFolder(held)) return 'the trash folder cannot be made';
    if (host.realPath(held) !== held) return `${trash} is a link`;
    answer = host.rename(real, to);
  }
  if (answer !== 'moved') {
    host.removeEmpty(held);
    host.removeEmpty(trash);
    return answer ?? 'the system refused to move it';
  }
  let why = host.fileId(to) === id ? '' : 'was replaced while it was checked';
  // a job that asks for the path from now on finds it gone, and makes its own
  if (why === '' && last !== null && job.others !== undefined && !sameTexts(last, job.others())) why = CHANGED;
  if (why === '') {
    if (host.rename(held, `${trash}/${host.newName()}`) === 'moved') return '';
    why = 'the system refused to move it';
  }
  if (host.rename(to, real) === 'moved') {
    host.removeEmpty(held);
    host.removeEmpty(trash);
    return why;
  }
  // it may not stay where files are deleted
  const aside = `${root}/${nameOf(real)}.${host.newName()}`;
  return `${why}; it is now ${host.rename(to, aside) === 'moved' ? aside : to}`;
}

/** Puts back what a killed clean-up of this job had moved; else the sentence that says where it is. */
function putBack(host: CleanupHost, held: string, path: string): string {
  const left = `${held}/${nameOf(path)}`;
  if (host.pathKind(left) === 'missing') return '';
  if (host.pathKind(path) === 'missing' && host.rename(left, path) === 'moved') {
    host.removeEmpty(held);
    return '';
  }
  return `an earlier clean-up was stopped; what it had moved is in ${left}`;
}

/**
 * Checks each path of the plan (inner paths first, as ex-workflow gives it) and removes what may go.
 * Call it under the job's lock, from the plan to the record of `results`.
 */
export function cleanUp(plan: PlannedPath[], job: CleanupJob, host: CleanupHost = MACHINE): Cleaned {
  const results: CleanupResult[] = [];
  const waiting: WaitingPath[] = [];
  if (plan.length === 0) return { results, waiting };
  const root = host.realPath(job.workspaceRoot);
  const refused = plan.map((e) => (within(e.path, job.workspaceRoot) ? job.refusal(e.path, e.kind) : 'outside the workspace'));
  // before anything is looked at: what must stay may lie in it
  const left = plan.map((entry, at) =>
    root === null || refused[at] !== '' ? '' : putBack(host, heldPlace(root, job, entry.path), entry.path),
  );
  const ground = groundOf(host, job);
  const staying: string[] = [];
  // what the job may not delete, but git ignores in a worktree: that goes as a whole, or stays as a whole
  const inWorktree: WaitingPath[] = [];
  for (const [at, entry] of plan.entries()) {
    const item = entry.item;
    const path = entry.path;
    const inner = staying.find((s) => s !== path && within(s.toLowerCase(), path.toLowerCase()));
    if (inner !== undefined) {
      staying.push(path);
      waiting.push({ item, path, reason: `holds ${inner}, which stays` });
      continue;
    }
    const stopped = left[at]!;
    const right = refused[at]!;
    const outer = plan.find((e) => e.kind === 'worktree' && e.item === item && e.path !== path && within(path, e.path));
    if (right !== '' && outer !== undefined && host.pathKind(path) !== 'missing' && (host.ignoredIn(outer.path, path) ?? '') !== '') {
      inWorktree.push({ item, path, reason: right });
      continue;
    }
    let verdict = right !== '' && host.pathKind(path) !== 'missing' ? kept(right) : stopped === '' ? judge(host, job, ground, entry) : unsure(stopped);
    let last: Others | null = null;
    if (verdict.go && job.others !== undefined) {
      // the checks took their time
      last = job.others();
      verdict = checkOthers(host, ground as Ground, entry, verdict.real, last) ?? verdict;
    }
    if (verdict.go) {
      // something else may have come there since the first time
      const now = job.refusal(path, entry.kind);
      if (now !== '') verdict = kept(now);
    }
    if (!verdict.go) {
      if (verdict.outcome === 'gone') {
        results.push({ item, path, outcome: 'removed', bytes: 0 });
        continue;
      }
      staying.push(path);
      if (verdict.outcome === 'waiting' || (verdict.outcome !== 'kept' && job.final !== true)) waiting.push({ item, path, reason: verdict.reason });
      else results.push({ item, path, outcome: 'kept', reason: verdict.reason });
      continue;
    }
    let why: string;
    if (entry.kind === 'worktree') {
      why = host.removeWorktree(typeof ground === 'string' ? '' : ground.repo, verdict.real);
      // git may have deleted the files and stumbled afterwards
      if (why !== '' && host.pathKind(verdict.real) === 'missing') why = '';
      else if (why === '' && host.pathKind(verdict.real) !== 'missing') why = 'files are still there';
      if (why !== '') why = `git worktree remove: ${why}`;
    } else {
      why = moveToTrash(host, job, ground as Ground, path, verdict, last);
    }
    if (why === '') {
      results.push({ item, path, outcome: 'removed', bytes: verdict.bytes });
      continue;
    }
    staying.push(path);
    if (why === 'busy') waiting.push({ item, path, reason: 'in use by a process' });
    else if (why === CHANGED) waiting.push({ item, path, reason: why });
    else results.push({ item, path, outcome: 'kept', reason: why });
  }
  for (const { item, path, reason } of inWorktree) {
    if (host.pathKind(path) === 'missing') results.push({ item, path, outcome: 'removed', bytes: 0 });
    else if (job.final === true) results.push({ item, path, outcome: 'kept', reason });
    else waiting.push({ item, path, reason });
  }
  return { results, waiting };
}

/**
 * Deletes what lies in the trash, also what a killed process left there, but for what a job still
 * looks at. Call it after the lock is given back. `false`: some of it stays, and the next call tries again.
 */
export function sweepTrash(workspaceRoot: string, host: CleanupHost = MACHINE): boolean {
  const root = host.realPath(workspaceRoot);
  if (root === null) return host.pathKind(workspaceRoot) === 'missing';
  const trash = `${root}/${TRASH}`;
  const kind = host.pathKind(trash);
  if (kind === 'missing') return true;
  if (kind !== 'folder' || host.realPath(trash) !== trash) return false;
  const device = host.deviceOf(trash);
  if (device === null || device !== host.deviceOf(root) || host.mountIn(trash) !== '') return false;
  const names = host.namesIn(trash);
  if (names === null) return host.pathKind(trash) === 'missing';
  let all = true;
  for (const name of names) {
    if (!name.startsWith(HELD) && !host.removeTree(`${trash}/${name}`)) all = false;
  }
  host.removeEmpty(trash);
  return all;
}

/** The lists `removed` and `kept` of the tools' answers; `kept` names the waiting paths too. */
export function shownOf(cleaned: Cleaned): {
  removed: { unit: string; path: string; bytes: number }[];
  kept: { unit: string; path: string; reason: string }[];
} {
  const removed: { unit: string; path: string; bytes: number }[] = [];
  const stays: { unit: string; path: string; reason: string }[] = [];
  for (const r of cleaned.results) {
    if (r.outcome === 'removed') removed.push({ unit: r.item, path: r.path, bytes: r.bytes ?? 0 });
    else stays.push({ unit: r.item, path: r.path, reason: r.reason ?? '' });
  }
  for (const w of cleaned.waiting) stays.push({ unit: w.item, path: w.path, reason: w.reason });
  return { removed, kept: stays };
}

/** The fields of a drive unit that say what must stay. */
export interface KeepUnit {
  brief_path?: string;
  workspace?: { path: string; kind: string }[];
}

/**
 * What must stay, from the units of the job and the refs they handed off: every brief, evidence,
 * declared paths that the plan does not hold, and handed-off files. A ref may be given from the
 * unit's worktree, where its agent works.
 */
export function keepOf(units: Record<string, KeepUnit>, refs: { unit: string; ref: string }[], plan: PlannedPath[]): Keep[] {
  const out: Keep[] = [];
  for (const [id, unit] of Object.entries(units)) {
    if (unit.brief_path !== undefined) out.push({ what: `the brief of "${id}"`, path: unit.brief_path });
    for (const e of unit.workspace ?? []) {
      if (!plan.some((p) => p.item === id && within(e.path, p.path))) out.push({ what: `the ${e.kind} path of "${id}"`, path: e.path });
    }
  }
  for (const r of refs) {
    if (r.ref === '') continue;
    const what = `"${r.ref}", which "${r.unit}" handed off`;
    out.push({ what, path: r.ref, committed: true });
    if (isAbsolute(r.ref) || !Object.hasOwn(units, r.unit)) continue;
    for (const e of units[r.unit]!.workspace ?? []) {
      if (e.kind === 'worktree') out.push({ what, path: `${e.path}/${r.ref}`, committed: true });
    }
  }
  return out;
}
