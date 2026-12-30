/**
 * The lock around the read-modify-write of a job file (#351). Its comments and sentences say
 * "checkpoint" and "clock-out"; `store.ts` turns the sentences into its own.
 */
import { randomBytes } from 'node:crypto';
import { closeSync, linkSync, lstatSync, openSync, readdirSync, readSync, statSync, unlinkSync, writeSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { beatStart, beatStop, lockHostName, pidAlive } from '../lockhost.js';
import type { PyValue } from '../pyjson.js';
import { openRegular } from '../regularfile.js';
import { statStamp } from '../storage/statstamp.js';

/**
 * Why no lock was taken, as a plain text.
 */
function errorResult(reason: string): PyValue {
  return { t: 'str', v: reason };
}

/**
 * job65/#116: the checkpoint's read-modify-write runs under `<checkpoint>.lock`, taken with
 * O_EXCL — the one primitive both platforms and both runtimes share without a dependency,
 * and the shape `driver.lock` and the hook ledger's lock (J65-4, #167) already use, so a
 * Python writer and a Node writer serialise against each other on the one file they share.
 * One policy differs from the ledger's: a writer that cannot take the lock within
 * `LOCK_WAIT_MS` is REFUSED, nothing written — never let through unlocked, because through
 * is exactly the race #116 measured. A lock older than `LOCK_STALE_MS` is a dead holder's.
 *
 */
export const LOCK_WAIT_MS = 5000;
export const LOCK_STALE_MS = 30_000;
export const LOCK_POLL_MS = 5;
/**
 * #351 item 2: a 0.40.x lock (`<pid>\n`, no host) whose pid is alive here is given this many
 * stale windows: a 0.40.x holder never refreshes its lock, so the stale window alone would rob a
 * live one that runs past it, and its rename would then overwrite the robber's write. Past ten
 * windows (5 minutes) it is taken as hung, or as a pid reused by another process.
 */
export const LOCK_LEGACY_LIVE_WINDOWS = 10;
/**
 * #351 (J101-X, BLOCKER 1 of J101-R): a 1.0 lock naming THIS host and a pid that is alive is never
 * taken by its age alone, because a holder frozen (SIGSTOP, a debugger, a paused VM) after its
 * fence and before its rename would otherwise overwrite the update of the waiter that took it.
 * Its age counts only past this many stale windows (5 minutes), the cap for a pid that died and
 * was reused by another process before any waiter asked. Why ten: a holder taken past the cap
 * stopped touching its lock at least `10 - 1/3` windows ago, so the temp it wrote before it
 * stopped is older than one window when the taker sweeps (`sweepLeftovers`), and is removed
 * before the taker reads the checkpoint: the frozen holder's rename then fails and it answers
 * the lock-lost sentence instead of overwriting. Any cap above 4/3 of a window gives that; ten
 * is the window 0.40.x's live holders already get, so one number governs every live holder here.
 */
export const LOCK_LIVE_CAP_WINDOWS = 10;

/**
 * `_acquire_lock`: take `<checkpoint>.lock` with O_EXCL. Answers `{held, refusal}`.
 *
 * `held` is false without a refusal in exactly one case: the directory will not hold a lock
 * file for a reason other than one existing (read-only, gone). The clock-out then goes on
 * UNLOCKED, because the temp file that follows cannot be created there either and ITS
 * refusal is the one that names the cause — the `readonly-directory-*` arms keep their
 * sentences. A lock that exists is waited on; one older than `LOCK_STALE_MS` is a dead
 * holder's and is removed; past the wait the clock-out is refused with nothing written, so
 * the caller can retry — never let through, which is the race.
 */
export function acquireLock(lock: string, waitMs: number, staleMs: number): { held: HeldLock | null; refusal: PyValue | null } {
  // J93-4: the wait on a monotonic clock, as the reference's `time.monotonic()` (`storage/lock.ts`'s
  // J90-1F reason); staleness stays on the wall clock, compared with a file's mtime.
  const deadline = performance.now() + waitMs;
  for (;;) {
    const content = lockContent();
    const made = makeLock(lock, content);
    if (made === 'refused') return { held: null, refusal: null };
    if (made === 'taken') {
      // J101-X (item 3 of J101-R): a file that is not a lock (`yarn.lock` beside a checkpoint
      // named `yarn`) is never taken over or removed: it is the user's, and no holder will free it.
      const there = lockSeen(lock);
      if (there !== null && lockForeign(there.body)) {
        return { held: null, refusal: errorResult(`checkpoint lock is a file no clock-out wrote, nothing written: ${lock}`) };
      }
      if (stealIfStale(lock, staleMs)) continue;
      if (performance.now() >= deadline) {
        return { held: null, refusal: errorResult(`checkpoint locked by another clock-out, nothing written: ${lock}`) };
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, LOCK_POLL_MS);
      continue;
    }
    // #351 item 5: a lock whose holder line could not be written (ENOSPC, EIO) was left behind
    // and blocked every writer for the stale window. It is removed. J101-X (item 5 of J101-R):
    // and the call is refused, nothing written, instead of going on unlocked, where a writer that
    // does hold the lock would be unprotected. A full disk refuses the lock's create itself
    // (measured on a full HFS+ volume), which still goes on to the write's own ENOSPC sentence.
    if (made === 'unwritten') return { held: null, refusal: errorResult(`checkpoint lock unwritable, nothing written: ${lock}`) };
    // #351 item 4: the heartbeat. A clock-out longer than the stale window lost its lock to the
    // first waiter that judged it by its mtime; the holder now sets that mtime to now every third
    // of the window, from a thread of its own, until it releases the lock.
    return { held: { path: lock, content, beat: beatStart(lock, Math.floor(staleMs / 3)) }, refusal: null };
  }
}

/**
 * #351 item 3: a lock this process holds — its path and the exact bytes it wrote, which no other
 * lock shares (the nonce): the token `stillHeld` compares before the commit and the release.
 */
export interface HeldLock {
  path: string;
  content: string;
  /** #351 item 4: the heartbeat's handle (`beatStart`), stopped by `releaseLock`. */
  beat: number;
}

/** Does `held`'s file still hold the bytes this process wrote? */
export function stillHeld(held: HeldLock): boolean {
  try {
    return lockText(held.path) === held.content;
  } catch {
    return false;
  }
}

/** Remove the lock, and only if it is still this process's: a lock it lost is the winner's. */
export function releaseLock(held: HeldLock | null): void {
  if (held === null) return;
  beatStop(held.beat);
  if (!stillHeld(held)) return;
  try {
    unlinkSync(held.path);
  } catch {
    /* `contextlib.suppress(OSError)`: the release's own failure is not the story */
  }
}

/**
 * #351 item 3: remove `lock` if it is stale, so that no two waiters can both take it over.
 *
 * Before, each waiter that judged the lock stale unlinked it: two waiters judged the same dead
 * lock, the first unlinked it and took a fresh one, and the second, acting on its old judgment,
 * unlinked the FRESH lock, so both held it. Now a waiter that judges the lock stale must first
 * create `<lock>.steal` with O_EXCL, which one waiter at a time can hold, and under it reads the
 * lock again: only if its stamp (mtime, size, inode) and its bytes are still the ones it judged
 * does it unlink it. The argument, on POSIX and on Windows alike (O_EXCL create and the unlink are
 * the two primitives both give atomically): between that re-read and the unlink, the lock can be
 * removed only by a waiter holding the marker, which is this one, or by its own holder; a new lock
 * cannot be created while it exists. So the unlink removes exactly the lock judged stale, and a
 * waiter acting on an old judgment finds a stamp or bytes that differ and leaves the lock. The
 * marker is removed when the steal is done; one left by a stealer that died is itself judged as a
 * lock is (`lockIsStale`) and removed. Two residues, each needing a holder that is not dead: a
 * holder judged stale by age (frozen past the window) that wakes and releases between the re-read
 * and the unlink, and two waiters clearing one dead stealer's marker at the same instant. Either
 * can let two writers hold the lock; the fence before the commit (`stillHeld`) refuses the one
 * whose bytes are no longer in the lock when it checks. The fence is a check, then a rename, not
 * one atomic step: J101-R lost 7 of 8 updates with a holder frozen between the two. J101-X closes
 * that on one host (`LOCK_LIVE_CAP_WINDOWS`: a live holder here is not taken below ten windows, and
 * past them its temp is swept before the taker reads); a holder on another host frozen between
 * its fence and its rename past one window can still overwrite (`docs/workflow.md`, Limits).
 */
function stealIfStale(lock: string, staleMs: number): boolean {
  const seen = lockSeen(lock);
  if (seen === null || !lockIsStale(seen, staleMs)) return false;
  const marker = `${lock}.steal`;
  const made = makeLock(marker, lockContent());
  if (made !== 'made') {
    if (made === 'taken') {
      const other = lockSeen(marker);
      if (other !== null && lockIsStale(other, staleMs)) {
        try {
          unlinkSync(marker);
        } catch {
          /* another waiter cleared it first */
        }
      }
    }
    return false;
  }
  let stolen = false;
  try {
    const now = lockSeen(lock);
    if (now !== null && now.stamp === seen.stamp && now.body === seen.body) {
      unlinkSync(lock);
      stolen = true;
    }
  } catch {
    stolen = false;
  } finally {
    try {
      unlinkSync(marker);
    } catch {
      /* best effort: a marker left behind is judged stale */
    }
  }
  return stolen;
}

const LOCK_PID = /^[1-9][0-9]{0,9}$/;
const LOCK_HOST = /^[!-~]+$/;
const LOCK_NONCE = /^[0-9a-f]{16}$/;

/**
 * #351 item 2: what a lock holds, `<pid>\n<host>\n<nonce>\n` — the holder's pid, the host it runs
 * on (`?` when the host has no printable ASCII name), and 16 random hex digits that make each
 * lock's bytes its own. The first line is still the pid alone, as 0.40.x wrote it.
 */
function lockContent(): string {
  const host = lockHostName();
  return `${process.pid}\n${LOCK_HOST.test(host) ? host : '?'}\n${randomBytes(8).toString('hex')}\n`;
}

/** The holder a lock's text names: its pid and host, `legacy` for 0.40.x's `<pid>\n`. */
export interface LockHolder {
  pid: number | null;
  host: string | null;
  legacy: boolean;
}

export function lockHolder(text: string): LockHolder {
  const lines = text.split('\n');
  const first = lines[0]!;
  const pid = LOCK_PID.test(first) && Number(first) <= 2147483647 ? Number(first) : null;
  if (pid !== null && lines.length === 2 && lines[1] === '') return { pid, host: null, legacy: true };
  if (pid !== null && lines.length === 4 && lines[3] === '' && lines[1] !== '?' && LOCK_HOST.test(lines[1]!) && LOCK_NONCE.test(lines[2]!)) {
    return { pid, host: lines[1]!, legacy: false };
  }
  return { pid: null, host: null, legacy: false };
}

const LOCK_NONCE_PART = /^[0-9a-f]{0,16}$/;

/**
 * J101-X (item 3 of J101-R): is `body` something no clock-out writes? A lock is empty for the instant
 * between its O_EXCL create and its one write, and that write can be seen half done, so the empty
 * text and every prefix of `<pid>\n<host>\n<nonce>\n` (0.40.x's `<pid>\n` among them, and a `?`
 * host) are a lock's; anything else (a `yarn.lock`, `Cargo.lock`) is foreign.
 */
export function lockForeign(body: string): boolean {
  if (body === '') return false;
  if (body.length > LOCK_MAX_BYTES) return true;
  const lines = body.split('\n');
  const pid = lines[0]!;
  if (lines.length === 1) return !LOCK_PID.test(pid);
  if (!LOCK_PID.test(pid)) return true;
  if (lines.length === 2) return lines[1] !== '' && !LOCK_HOST.test(lines[1]!);
  if (!LOCK_HOST.test(lines[1]!)) return true;
  if (lines.length === 3) return !LOCK_NONCE_PART.test(lines[2]!);
  return !(lines.length === 4 && lines[3] === '' && LOCK_NONCE.test(lines[2]!));
}

/** No lock is longer: what a repository put in its place may never end. */
const LOCK_MAX_BYTES = 512;

/** The text of the lock, or one byte more than a lock may have. */
function lockText(lock: string): string {
  const fd = openRegular(lock);
  try {
    const room = Buffer.alloc(LOCK_MAX_BYTES + 1);
    return room.subarray(0, readSync(fd, room, 0, room.length, 0)).toString('utf8');
  } finally {
    closeSync(fd);
  }
}

/** The body of what is no file, such as a folder, a pipe or a link that leads nowhere: a foreign one. */
const NO_FILE = 'not a file';

/** A lock as a waiter saw it: `stamp` (mtime, size, inode), its `body` (text), its age. */
export interface LockSeen {
  stamp: string;
  body: string;
  ageMs: number;
}

function deadLink(lock: string): LockSeen | null {
  try {
    const st = lstatSync(lock);
    return st.isSymbolicLink() ? { stamp: '', body: NO_FILE, ageMs: Date.now() - st.mtimeMs } : null;
  } catch {
    return null;
  }
}

/** `lock` as it is now, or null when it is gone or cannot be read. The stamp is read FIRST. */
export function lockSeen(lock: string): LockSeen | null {
  try {
    const stamp = statStamp(lock);
    const body = statSync(lock).isFile() ? lockText(lock) : NO_FILE;
    return { stamp, body, ageMs: Date.now() - statSync(lock).mtimeMs };
  } catch {
    return deadLink(lock);
  }
}

/**
 * #351 item 2: is the lock seen a dead holder's? Its holder is PROVABLY dead when the lock names
 * this host and the OS answers that no process has its pid (`pidAlive` false: kill(pid, 0) is
 * ESRCH): stale at once. One that names this host and a pid that IS alive is stale only past
 * `LOCK_LIVE_CAP_WINDOWS` windows (J101-X): frozen or hung, it is waited on (each waiter answers
 * the locked sentence after `LOCK_WAIT_MS`); past the cap it is taken as a reused pid. Otherwise
 * only its age can tell, and a live holder keeps it young (its heartbeat, item 4), so a lock older
 * than `staleMs` is one whose holder stopped refreshing it: on another host (where nothing
 * guards a holder frozen past the window: `docs/workflow.md, Limits`, known limits). A 0.40.x lock names no host
 * and is never refreshed: its pid alive here gives it `LOCK_LEGACY_LIVE_WINDOWS` windows, else
 * one, as 0.40.x itself judges. Windows never answers a pid (`pidAlive` null): age alone.
 */
function lockIsStale(seen: LockSeen, staleMs: number): boolean {
  const holder = lockHolder(seen.body);
  if (holder.pid !== null && holder.host !== null && holder.host === lockHostName()) {
    const alive = pidAlive(holder.pid);
    if (alive === false) return true;
    // J101-X: alive here is never stale by age alone below the cap (`LOCK_LIVE_CAP_WINDOWS`).
    if (alive === true) return seen.ageMs > staleMs * LOCK_LIVE_CAP_WINDOWS;
  }
  if (holder.legacy && pidAlive(holder.pid!) === true) return seen.ageMs > staleMs * LOCK_LEGACY_LIVE_WINDOWS;
  return seen.ageMs > staleMs;
}

const TEMP_HEX = /^[0-9a-f]{8}$/;

/**
 * #351 item 6: under the lock, remove what a killed writer of THIS checkpoint left: each
 * `<checkpoint>.<pid>.<8 hex>.tmp` beside it (the exact name clock_out and draft give a temp, so
 * no other file, and no other checkpoint's temp, matches) whose writer is provably dead
 * (`pidAlive` false) or older than the stale window, and a `<lock>.steal` judged stale as a lock
 * is. Why that is safe: every writer of this checkpoint, 1.0 or 0.40.x, creates its temp only
 * while holding this lock, and this process holds it, so no temp here belongs to a writer that
 * may still rename it; the one exception is a writer that LOST the lock while frozen, whose temp
 * is younger than the window unless it was frozen past it, and whose rename, if its temp is gone,
 * fails and answers the lock-lost sentence rather than overwrite the checkpoint (J101-X). On one
 * host a live holder is taken only past `LOCK_LIVE_CAP_WINDOWS` windows, so its temp is always
 * older than one window here and is removed. This process's own
 * temps are never touched, nor anything that is not a regular file.
 */
export function sweepLeftovers(real: string, lock: string, staleMs: number): void {
  const dir = dirname(real);
  const prefix = `${basename(real)}.`;
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    if (!name.startsWith(prefix) || !name.endsWith('.tmp')) continue;
    const middle = name.slice(prefix.length, name.length - 4);
    const dot = middle.indexOf('.');
    if (dot < 0) continue;
    const pidText = middle.slice(0, dot);
    if (!LOCK_PID.test(pidText) || !TEMP_HEX.test(middle.slice(dot + 1))) continue;
    const pid = Number(pidText);
    if (pid === process.pid) continue;
    const file = join(dir, name);
    try {
      const st = lstatSync(file);
      if (st.isFile() && (pidAlive(pid) === false || Date.now() - st.mtimeMs > staleMs)) unlinkSync(file);
    } catch {
      /* gone already, or the directory refuses: left as it is */
    }
  }
  const marker = `${lock}.steal`;
  const seen = lockSeen(marker);
  if (seen !== null && lockIsStale(seen, staleMs)) {
    try {
      unlinkSync(marker);
    } catch {
      /* cleared by another */
    }
  }
}

function drop(file: string): void {
  try {
    unlinkSync(file);
  } catch {
    /* gone already: nothing to remove */
  }
}

/** A new file `file` with `content` in it, or why there is none. */
function newFile(file: string, content: string): 'made' | 'taken' | 'refused' | 'unwritten' {
  let fd: number;
  try {
    fd = openSync(file, 'wx', 0o644);
  } catch (e) {
    return (e as { code?: string })?.code === 'EEXIST' ? 'taken' : 'refused';
  }
  if (writeLockFile(fd, content)) return 'made';
  drop(file);
  return 'unwritten';
}

/**
 * `newFile` for a lock, which appears with its text in it: a temp of the name `sweepLeftovers` looks for,
 * then a second name for it. A process killed in between leaves no lock without a holder's name. A disk
 * that knows no second names gets the lock first and its text after it.
 */
function makeLock(lock: string, content: string): 'made' | 'taken' | 'refused' | 'unwritten' {
  try {
    lstatSync(lock);
    return 'taken';
  } catch {
    /* nothing there, or it cannot be asked: the next step says which */
  }
  const temp = `${lock.replace(/\.lock(\.steal)?$/, '')}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  const made = newFile(temp, content);
  if (made !== 'made') return made;
  try {
    linkSync(temp, lock);
    return 'made';
  } catch (e) {
    const { code } = e as { code?: string };
    return code === 'EEXIST' || code === 'ENOENT' ? 'taken' : newFile(lock, content); // ENOENT: the temp was swept
  } finally {
    drop(temp);
  }
}

/** Write `content` (ASCII) into the new lock `fd` and close it: whether all of it was written. */
function writeLockFile(fd: number, content: string): boolean {
  let written = false;
  try {
    written = writeSync(fd, content) === content.length;
  } catch {
    written = false;
  }
  try {
    closeSync(fd);
  } catch {
    written = false;
  }
  return written;
}
