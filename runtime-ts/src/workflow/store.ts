/**
 * The file of a job: `<repo>/.workflow/jobs/<job id>.json`. This module knows text only; whether the
 * text is a valid job is `engine.ts`'s question.
 *
 * A reader takes no lock: a write lands by a rename, so a reader sees the whole old file or the
 * whole new one. A writer holds `<file>.lock` (`lock.ts`) from its read to its rename.
 */
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { assertId } from 'ex-workflow';
import {
  pyFsyncDir,
  pyLexists,
  pyMkdirParents,
  PyOSError,
  pyOSErrorStrerror,
  pyOSErrorText,
  pyParent,
  pyReplace,
  pyRepr,
  pyResolve,
  pyScandirNames,
  PyUnicodeDecodeError,
  pyUnlink,
  pyWriteExclusiveSynced,
} from '../memory/pyfs.js';
import { readRegularText } from '../regularfile.js';
import { fileSize } from './host.js';
import {
  acquireLock,
  type HeldLock,
  LOCK_STALE_MS,
  LOCK_WAIT_MS,
  lockForeign,
  lockHolder,
  lockSeen,
  releaseLock,
  stillHeld,
  sweepLeftovers,
} from './lock.js';

/** A refusal of the store. The message says what is wrong, then what to do. */
export class StoreError extends Error {}

/** The waits of the lock, shorter in a test. */
export interface StoreSeams {
  lockWaitMs?: number;
  lockStaleMs?: number;
}

const SUFFIX = '.json';

/** The size up to which `workflow_status` reports a job: `JOB_MAX_BYTES` of `workflowread.ts`, the limit of the other readers. */
export const REPORT_MAX_BYTES = 4_000_000;
/** Over this no tool reads a job file: it may come with a repository. */
export const JOB_READ_MAX_BYTES = 64_000_000;

/**
 * The sentence of `e` with `path` in the place of the file it names (`str(OSError(e.errno,
 * e.strerror, path))`): the head, `[Errno 13]` or `[WinError 5]`, is the error's own.
 */
export function pyOSErrorAt(e: PyOSError, path: string): string {
  const text = pyOSErrorText(e);
  if (!text.startsWith('[Errno ') && !text.startsWith('[WinError ')) return text; // Python: an OSError with no errno
  return `${text.slice(0, text.indexOf(']') + 1)} ${pyOSErrorStrerror(e)}: ${pyRepr(path)}`;
}

/**
 * The file behind `path` (#137), or `path` as given when it does not resolve: a symlink loop, or a
 * path the OS refuses. A NUL in the path is Python's ValueError and goes on up (J103-A2).
 */
export function pyResolveTarget(path: string): string {
  try {
    return pyResolve(path);
  } catch (e) {
    if (e instanceof Error && e.name === 'ValueError') throw e;
    return path;
  }
}

function jobsFolder(repo: string): string {
  return join(repo, '.workflow', 'jobs');
}

/** The repository of a job file. */
export const repoOf = (file: string): string => pyParent(pyParent(pyParent(file)));

/** The file of job `id`. An id that is no safe file name is refused with ex-workflow's own error. */
export function jobPath(repo: string, id: string): string {
  assertId(id, 'job');
  return join(jobsFolder(repo), `${id}${SUFFIX}`);
}

function isJobId(id: string): boolean {
  try {
    assertId(id, 'job');
    return true;
  } catch {
    return false;
  }
}

/** The ids of the jobs of `repo`, sorted. No folder means no jobs. */
export function listJobs(repo: string): string[] {
  const folder = jobsFolder(repo);
  if (!pyLexists(folder)) return [];
  let names: string[];
  try {
    names = pyScandirNames(folder);
  } catch (e) {
    if (!(e instanceof PyOSError)) throw e;
    throw new StoreError(`${folder} could not be read: ${pyOSErrorAt(e, folder)}; correct that, then call again`);
  }
  return names
    .filter((name) => name.endsWith(SUFFIX))
    .map((name) => name.slice(0, name.length - SUFFIX.length))
    .filter((id) => isJobId(id))
    .sort();
}

/** The text of the job file at `path`, without a lock; a larger file than `most` bytes is refused. */
export function readJob(path: string, most: number = JOB_READ_MAX_BYTES): string {
  const size = fileSize(path);
  if (size !== null && size < 0) {
    throw new StoreError(`${path} is not a valid job: it is not a file; nothing was changed; give the path of a job file`);
  }
  if (size !== null && size > most) {
    throw new StoreError(`${path} is over ${most / 1_000_000} MB, so it is not read; nothing was changed; close the job and open a new one for what is left`);
  }
  try {
    return readRegularText(path);
  } catch (e) {
    if (e instanceof PyUnicodeDecodeError) {
      throw new StoreError(`${path} is not a valid job: it is not UTF-8 text; nothing was changed; restore the file from a copy`);
    }
    if (!(e instanceof PyOSError)) throw e;
    if (!pyLexists(path)) {
      throw new StoreError(`no job at ${path}; open one with workflow_draft, or see the jobs with workflow_status {}`);
    }
    throw new StoreError(`${path} could not be read: ${pyOSErrorAt(e, path)}; nothing was changed; correct that, then call again`);
  }
}

/**
 * Change the job at `path` under its lock: `change` gets the text as it is now and gives the new
 * text, or null to leave the file alone. Answers what `change` gave. An error out of `change`
 * passes through, with nothing written.
 */
export function withJob(path: string, change: (text: string) => string | null, seams: StoreSeams = {}): string | null {
  // A path that does not read (no file, a folder) is refused before a lock is made beside it.
  readJob(path);
  const real = pyResolveTarget(path);
  refuseOutside(path, real);
  return locked(path, real, seams, (held) => {
    const text = change(readJob(path));
    if (text !== null) land(path, real, text, held);
    return text;
  });
}

/** Write a new job file, and its folder when there is none. A file that exists is never overwritten. */
export function createJob(path: string, text: string, seams: StoreSeams = {}): void {
  const real = pyResolveTarget(path);
  refuseExisting(path, real);
  refuseOutside(path, real);
  try {
    pyMkdirParents(pyParent(real));
  } catch (e) {
    if (!(e instanceof PyOSError)) throw e;
    throw unwritable(path, e);
  }
  locked(path, real, seams, (held) => {
    refuseExisting(path, real);
    land(path, real, text, held);
    return null;
  });
}

/**
 * What is wrong when a link takes the job file out of its project, the folder that holds `.workflow`;
 * '' when it stays inside. Reading there works, as in ex-workflow.
 */
export function outsideProblem(path: string, real: string = pyResolveTarget(path)): string {
  if (real === path) return ''; // no link on the way, or one that leads nowhere
  const project = pyResolveTarget(pyParent(pyParent(pyParent(path))));
  let at = pyParent(real);
  while (at !== project) {
    const up = pyParent(at);
    if (up === at)
      return (
        `${path} leads out of the project, to ${real}; nothing was written; delete the link if you did not make it. ` +
        'To keep jobs there on purpose, name that folder .workflow and use the folder that holds it as the repository'
      );
    at = up;
  }
  return '';
}

function refuseOutside(path: string, real: string): void {
  const problem = outsideProblem(path, real);
  if (problem !== '') throw new StoreError(problem);
}

function refuseExisting(path: string, real: string): void {
  if (pyLexists(path) || pyLexists(real)) {
    throw new StoreError(`${path} exists; a job is never overwritten: use another job.id`);
  }
}

function unwritable(path: string, e: PyOSError): StoreError {
  return new StoreError(`${path} could not be written: ${pyOSErrorAt(e, path)}; nothing was changed; correct that, then call again`);
}

function lockLost(path: string): StoreError {
  return new StoreError(`the lock on ${path} was taken over; nothing was written; call again`);
}

/** Run `body` under the lock of `real`, the file behind `path`. Without the lock nothing runs. */
function locked(path: string, real: string, seams: StoreSeams, body: (held: HeldLock) => string | null): string | null {
  const lock = `${real}.lock`;
  const staleMs = seams.lockStaleMs ?? LOCK_STALE_MS;
  const before = lockSeen(lock);
  const from = performance.now();
  const { held, refusal } = acquireLock(lock, seams.lockWaitMs ?? LOCK_WAIT_MS, staleMs);
  if (held === null) {
    // No refusal: the folder takes no new file. `unwritable`: the lock was made, its line was not.
    if (refusal === null || (refusal.t === 'str' && refusal.v.startsWith('checkpoint lock unwritable'))) {
      throw new StoreError(`${lock} could not be made; nothing was written; see that its folder can be written to, then call again`);
    }
    throw notLocked(path, lock, before === null ? null : before.body, performance.now() - from);
  }
  try {
    sweepLeftovers(real, lock, staleMs);
    return body(held);
  } finally {
    releaseLock(held);
  }
}

/** Who holds the lock that `acquireLock` waited for, read from the lock file that is there now. */
function notLocked(path: string, lock: string, before: string | null, waitedMs: number): StoreError {
  const seen = lockSeen(lock);
  if (seen !== null && lockForeign(seen.body)) {
    return new StoreError(`${lock} is not a lock of bantamkit; nothing was written; move that file away, then call again`);
  }
  const pid = seen === null ? null : lockHolder(seen.body).pid;
  // Let go this instant, or a lock whose line is not written yet.
  if (seen === null || pid === null) return new StoreError(`${path} is locked by another process; nothing was written; call again`);
  // The holder's heartbeat sets the file's time to now, so its age alone says too little. A lock
  // that was there before the wait, with the same bytes, was held for the whole wait too.
  const heldMs = seen.body === before ? Math.max(seen.ageMs, waitedMs) : Math.max(seen.ageMs, 0);
  return new StoreError(`${path} is locked by process ${pid} for ${Math.floor(heldMs / 1000)} s; nothing was written; call again`);
}

/** Put `text` at `real` in one step: temp file, fsync, "is the lock still ours", rename, fsync of the folder. */
function land(path: string, real: string, text: string, held: HeldLock): void {
  // The name `sweepLeftovers` looks for.
  const temp = `${real}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    pyWriteExclusiveSynced(temp, text, false);
    if (!stillHeld(held)) {
      removeTemp(temp);
      throw lockLost(path);
    }
    pyReplace(temp, real);
    pyFsyncDir(pyParent(real));
  } catch (e) {
    if (!(e instanceof PyOSError)) throw e;
    removeTemp(temp);
    // A writer frozen after the check finds its temp swept by the one that took the lock.
    throw stillHeld(held) ? unwritable(path, e) : lockLost(path);
  }
}

function removeTemp(temp: string): void {
  try {
    pyUnlink(temp);
  } catch (e) {
    if (!(e instanceof PyOSError)) throw e;
  }
}
