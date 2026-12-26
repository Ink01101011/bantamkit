/**
 * The one O_EXCL lock every storage writer takes (#204; was hookadapter's, #167).
 *
 * Port of `runtime-py/src/bantamkit/storage/lock.py`: `<path>.lock` opened with `wx`,
 * polled every `pollMs` for at most `waitMs`, a lock older than `staleMs` deleted, and when
 * the wait runs out the body runs UNLOCKED. Python's context manager becomes a callback that
 * receives whether the lock was held; Node has no sync sleep, so the poll is `Atomics.wait`.
 *
 * A directory that refuses the lock file (`EACCES`, `EPERM`, `EROFS` while no lock file is
 * there) gives up at once, unheld, as the reference does (#208 item 7).
 */
import * as fs from '../osfs.js';
import * as path from 'node:path';

import { pidAlive } from '../lockhost.js';
import { cmpCodepoint } from '../pysem.js';

export const LOCK_WAIT_MS = 2000;
export const LOCK_STALE_MS = 10_000;
export const LOCK_POLL_MS = 5;
const REFUSED = new Set(['EACCES', 'EPERM', 'EROFS']);

/** Did the directory refuse to create `lock`, rather than another writer hold it? */
function refused(lock: string, e: unknown): boolean {
  if (!REFUSED.has((e as NodeJS.ErrnoException).code ?? '')) return false;
  try {
    fs.statSync(lock);
  } catch (s) {
    return (s as NodeJS.ErrnoException).code === 'ENOENT';
  }
  return false;
}

export interface ExclusiveOptions {
  waitMs?: number;
  staleMs?: number;
  pollMs?: number;
}

/**
 * Take `lock` (`<target>.lock`): poll every `pollMs` for at most `waitMs`, deleting a lock older
 * than `staleMs`; whether it is held. The first half of `exclusive`, apart so a caller that
 * cannot hand over a callback (the generated Python's context manager, #316 G4) runs the same
 * loop.
 */
export function acquireLock(lock: string, waitMs: number, staleMs: number, pollMs: number): boolean {
  // The wait is measured on a monotonic clock, as the reference's `time.monotonic()`: a wall
  // clock stepped back would hold a waiter far past `waitMs`, one stepped forward would give up
  // at once (J90-1F). Staleness stays on the wall clock: it is compared with a file's mtime.
  const deadline = performance.now() + waitMs;
  let held = false;
  while (!held && performance.now() < deadline) {
    try {
      fs.closeSync(fs.openSync(lock, 'wx'));
      held = true;
    } catch (e) {
      if (refused(lock, e)) break;
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs > staleMs) fs.rmSync(lock, { force: true });
      } catch {
        /* the holder released it between the open and the stat: go round again */
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pollMs);
    }
  }
  return held;
}

/** The second half of `exclusive`: delete `lock` when `acquireLock` answered it held. */
export function releaseLock(lock: string, held: boolean): void {
  if (held) {
    try {
      fs.rmSync(lock, { force: true });
    } catch {
      /* nothing to do: a lock left behind goes stale */
    }
  }
}

export function exclusive<T>(target: string, body: (held: boolean) => T, options: ExclusiveOptions = {}): T {
  const lock = `${target}.lock`;
  const held = acquireLock(
    lock,
    options.waitMs ?? LOCK_WAIT_MS,
    options.staleMs ?? LOCK_STALE_MS,
    options.pollMs ?? LOCK_POLL_MS,
  );
  try {
    return body(held);
  } finally {
    releaseLock(lock, held);
  }
}

const PID = /^[0-9]+$/;
const RANDOM = /^[0-9a-f]{8}$/;

/**
 * The base and the pid of a writer's temp file, or `null` for any other name: `<base>.<pid>.<8 hex>.tmp`
 * (`replaceFile`), or `<base>.<pid>.tmp`, as every writer named it before 1.0.0.
 */
function tempOf(name: string): [base: string, pid: number] | null {
  const parts = name.split('.');
  if (parts.pop() !== 'tmp') return null;
  const n = parts.length;
  if (n > 2 && RANDOM.test(parts[n - 1]!) && PID.test(parts[n - 2]!)) parts.pop();
  const pid = parts.pop();
  const base = parts.join('.');
  return pid === undefined || base === '' || !PID.test(pid) ? null : [base, Number(pid)];
}

/**
 * Delete the temp file `p` of process `pid` when that process is dead and the file older than
 * `staleMs`; whether it did. The age still counts beside the pid: a home shared between machines
 * holds temps whose pid is another machine's. Where nobody can say whether a process lives (Windows,
 * a number that is no pid) the age alone decides. Only a regular file is removed, never a directory
 * or what a link points at; one that vanishes or refuses is left.
 */
export function removeDeadTemp(p: string, pid: number, staleMs: number = LOCK_STALE_MS): boolean {
  try {
    const st = fs.lstatSync(p);
    if (!st.isFile() || !(Date.now() - st.mtimeMs > staleMs) || pidAlive(pid) === true) return false;
    fs.unlinkSync(p);
    return true;
  } catch {
    return false; // gone already, or the directory refuses
  }
}

/**
 * Delete each temp in `dir` whose base the caller `owns` and that a dead process left
 * (`removeDeadTemp`); the names deleted, in code-point order (#316 G4, J90-3F).
 *
 * A writer killed between its temp write and its rename (SIGKILL, a power cut) leaves the temp
 * behind, and no later write of the same file ever reuses the name, so without this every such
 * orphan would stay forever.
 */
export function removeStaleTemps(dir: string, owns: (base: string) => boolean, staleMs: number = LOCK_STALE_MS): string[] {
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const removed: string[] = [];
  // Only a `.tmp` name can be a temp (`tempOf`), so the rest are dropped before the sort: the
  // same names in the same order, without a call per index file (#316 G4, J90-P4: an index
  // directory holds 33 files per source, every persist sweeps it).
  for (const name of names.filter((n) => n.endsWith('.tmp')).sort(cmpCodepoint)) {
    const temp = tempOf(name);
    if (temp !== null && owns(temp[0]) && removeDeadTemp(path.join(dir, name), temp[1], staleMs)) removed.push(name);
  }
  return removed;
}
