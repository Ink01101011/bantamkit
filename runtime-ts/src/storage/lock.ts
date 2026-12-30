/**
 * The one O_EXCL lock every storage writer takes (#204; was hookadapter's, #167). It holds its owner,
 * so a holder that was paused can see that it is no longer one (`docs/storage.md`, *Who holds a lock*).
 *
 * Port of `runtime-py/src/bantamkit/storage/lock.py`: `<path>.lock` opened with `wx`,
 * polled every `pollMs` for at most `waitMs`, a lock older than `staleMs` deleted, and when
 * the wait runs out the body runs UNLOCKED. Python's context manager becomes a callback that
 * receives whether the lock was held; Node has no sync sleep, so the poll is `Atomics.wait`.
 *
 * A directory that refuses the lock file (`EACCES`, `EPERM`, `EROFS` while no lock file is
 * there) gives up at once, unheld, as the reference does (#208 item 7).
 */
import { randomBytes } from 'node:crypto';
import * as fs from '../osfs.js';
import * as path from 'node:path';

import { pidAlive } from '../lockhost.js';
import { cmpCodepoint } from '../pysem.js';
import { readRegular } from '../regularfile.js';
import { statStamp } from './statstamp.js';

export const LOCK_WAIT_MS = 2000;
export const LOCK_STALE_MS = 10_000;
/** How long a write is begun again after its first turn failed, and how many last turns follow. */
const AGAIN_MS = 1000;
const LAST_TURNS = 3;
/** The longest pause between two turns: writers that disturbed each other do not come back together. */
const PAUSE_MS = 20;
export const LOCK_POLL_MS = 5;
const REFUSED = new Set(['EACCES', 'EPERM', 'EROFS', 'ENOSPC', 'EDQUOT', 'EIO']);

/** Did the directory or a full disk refuse to create `lock`, rather than another writer hold it? */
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
  /** Files the lock guards beside its own target; `<folder>/*` is every fact file in it. */
  guarded?: readonly string[];
}

/**
 * Take `lock` (`<target>.lock`): poll every `pollMs` for at most `waitMs`, taking over a lock older
 * than `staleMs`, or dated further ahead than that (the clock was set back since). The owner's token
 * for `ownsLock` and `releaseLock`, `''` when it is not held. The first half of `exclusive`, apart so
 * a caller that cannot hand over a callback (the generated Python's context manager, #316 G4) runs the
 * same loop.
 */
export function acquireLock(
  lock: string,
  waitMs: number,
  staleMs: number,
  pollMs: number,
  guarded: readonly string[] = [],
): string {
  // The wait is measured on a monotonic clock, as the reference's `time.monotonic()`: a wall
  // clock stepped back would hold a waiter far past `waitMs`, one stepped forward would give up
  // at once (J90-1F). Staleness stays on the wall clock: it is compared with a file's mtime.
  const own = take(lock, waitMs, staleMs, pollMs, guarded);
  return own ?? '';
}

/** `acquireLock`; null when no lock could be made, so nobody was waited for. */
function take(lock: string, waitMs: number, staleMs: number, pollMs: number, guarded: readonly string[]): string | null {
  const deadline = performance.now() + waitMs;
  const own = `${process.pid} ${randomBytes(4).toString('hex')}`;
  while (performance.now() < deadline) {
    try {
      const began = Date.now();
      sign(lock, own);
      const stamp = statStamp(lock);
      // Paused in between, the stamp may be another's: without one the text decides.
      return `${own} ${Math.abs(Date.now() - began) < staleMs ? stamp : ''}`;
    } catch (e) {
      if (refused(lock, e)) return null;
      try {
        if (Math.abs(Date.now() - fs.statSync(lock).mtimeMs) > staleMs) {
          return `${own} ${takeOver(lock, own, guarded)}`;
        }
      } catch {
        /* the holder released it between the open and the stat: go round again */
      }
      pause(pollMs);
    }
  }
  return '';
}

function pause(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** The new file `p` with the owner's text; none is left when the text cannot be written. */
function sign(p: string, own: string): void {
  const fd = fs.openSync(p, 'wx');
  let signed = false;
  try {
    signed = fs.writeSync(fd, own) === own.length;
  } finally {
    fs.closeSync(fd);
    if (!signed) fs.rmSync(p, { force: true });
  }
  if (!signed) throw Object.assign(new Error('the lock could not be signed'), { code: 'EIO' });
}

/**
 * Put `own` in the place of the lock of a holder that is dead or stands still. The lock is never away
 * meanwhile, so nobody else gets it in between. Then the temps: what the former holder was about to rename.
 */
function takeOver(lock: string, own: string, guarded: readonly string[]): string {
  const tmp = `${lock}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  sign(tmp, own);
  let stamp = '';
  try {
    stamp = statStamp(tmp);
    fs.renameSync(tmp, lock);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
  dropTemps(lock.slice(0, -'.lock'.length));
  for (const file of guarded) dropTemps(file);
  return stamp;
}

/** A temp of today's writers, `<base>.<pid>.<8 hex>.tmp`, and of a fact, whose name holds no dot. */
const TEMP = /^(.+)\.[0-9]+\.[0-9a-f]{8}\.tmp$/;
const FACT_TEMP = /^[^.]+\.md\.[0-9]+\.[0-9a-f]{8}\.tmp$/;

/**
 * Delete the temps that anybody has beside `file` to rename over it; for `<folder>/*` those of every fact in
 * the folder. Of anybody, not of the former holder alone: a second one may have taken the lock over between.
 */
export function dropTemps(file: string): void {
  const dir = path.dirname(file);
  const base = path.basename(file);
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith('.tmp'));
  } catch {
    /* no folder, no temps */
  }
  for (const name of names) {
    if (base === '*' ? !FACT_TEMP.test(name) : TEMP.exec(name)?.[1] !== base) continue;
    const temp = path.join(dir, name);
    try {
      if (fs.lstatSync(temp).isFile()) fs.unlinkSync(temp);
    } catch {
      /* renamed or gone */
    }
  }
}

/**
 * Whether `lock` is still the one `acquireLock` answered `own` for. The stamp says yes for the price of one
 * stat; on a disk whose file numbers change at each look the text decides.
 */
export function ownsLock(lock: string, own: string): boolean {
  if (own === '') return false;
  const cut = own.lastIndexOf(' ');
  try {
    return statStamp(lock) === own.slice(cut + 1) || readRegular(lock).toString('latin1') === own.slice(0, cut);
  } catch {
    return false;
  }
}

/** The second half of `exclusive`: delete `lock` when it is still `own`'s. */
export function releaseLock(lock: string, own: string): void {
  if (ownsLock(lock, own)) {
    try {
      fs.rmSync(lock, { force: true });
    } catch {
      /* nothing to do: a lock left behind goes stale */
    }
  }
}

/**
 * `body` under `<target>.lock`. It is told whether the lock is held, and is given the look to take right
 * before a rename: false when the lock was held and is another's by now. `waited`: it is not held because
 * another kept it, and not because none could be made.
 */
export function exclusive<T>(
  target: string,
  body: (held: boolean, still: () => boolean, waited: boolean) => T,
  options: ExclusiveOptions = {},
): T {
  const lock = `${target}.lock`;
  const got = take(
    lock,
    options.waitMs ?? LOCK_WAIT_MS,
    options.staleMs ?? LOCK_STALE_MS,
    options.pollMs ?? LOCK_POLL_MS,
    options.guarded ?? [],
  );
  const own = got ?? '';
  try {
    return body(own !== '', () => own === '' || ownsLock(lock, own), got === '');
  } finally {
    releaseLock(lock, own);
  }
}

/** One turn of a write, as `inTurns` starts it. */
export interface Turn {
  held: boolean;
  still: () => boolean;
  /** Another kept the lock for the whole wait of this write. */
  waited: boolean;
  /** Take the text that is there for the read one and do not look after the rename: 1.0.0's write. */
  last: boolean;
}

/**
 * `turn` under the lock of `target`, begun again until it answers that its write stands. The lock is waited
 * for once in all; the later turns only try it. After a second they are the last ones. False: none did.
 */
export function inTurns(target: string, turn: (t: Turn) => boolean, options: ExclusiveOptions = {}): boolean {
  let left = options.waitMs ?? LOCK_WAIT_MS;
  let waited = false;
  let until = Infinity;
  let last = 0;
  for (;;) {
    const from = performance.now();
    const waitMs = Math.max(left, options.pollMs ?? LOCK_POLL_MS);
    const stands = exclusive(
      target,
      (held, still, kept) => {
        left -= performance.now() - from;
        waited = waited || kept;
        return turn({ held, still, waited: waited && !held, last: last > 0 });
      },
      { ...options, waitMs },
    );
    if (stands || last === LAST_TURNS) return stands;
    const now = performance.now();
    until = Math.min(until, now + AGAIN_MS);
    if (now >= until) last += 1;
    pause(Math.random() * PAUSE_MS);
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
