/**
 * #351 (J101-1): what the checkpoint lock asks of the host, an ADAPTER onto CPython as
 * `storage/retentionspawn.ts` is: `shiftwork.ts` is compiled by `crabpot`, this module is not,
 * and each function here is declared in `tools/crabpot-bantamkit/crabpot.toml` with the CPython body
 * `tools/crabpot-bantamkit/adapters.py` gives it.
 *
 *   * `lockHostName` — `os.hostname()` (`socket.gethostname()`), the name a lock records so a
 *     waiter knows whether the holder's pid is one it can ask about;
 *   * `pidAlive` — `kill(pid, 0)`: `false` only when the OS answers ESRCH (no such process),
 *     `true` for a process that exists (EPERM included: it exists, it is someone else's), and
 *     `null` when nothing can be said: Windows, where Python's `os.kill` would TERMINATE the
 *     process, so neither runtime asks there, or a pid outside 1..2^31-1;
 *   * `beatStart` / `beatStop` — the holder's heartbeat: the lock's mtime is set to now every
 *     `everyMs` from a thread of its own (a worker thread here, a daemon thread in Python), so a
 *     holder that is alive and working is never older than the stale window, however long its
 *     clock-out takes, even while the main thread is blocked in a synchronous write.
 */
import { hostname } from 'node:os';
import { Worker } from 'node:worker_threads';

export function lockHostName(): string {
  try {
    return hostname();
  } catch {
    return '';
  }
}

export function pidAlive(pid: number): boolean | null {
  if (process.platform === 'win32') return null;
  if (!Number.isSafeInteger(pid) || pid <= 0 || pid > 2147483647) return null;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'ESRCH') return false;
    if (code === 'EPERM') return true;
    return null;
  }
}

// ---------------------------------------------------------------------------- the heartbeat

/**
 * One worker per process, started on the first beat and `unref`ed, so it never holds a process
 * open. The main thread hands it a lock path and an interval through shared memory: `ctrl[0]` a
 * generation bumped on every start and stop (the worker's wait wakes on it), `ctrl[1]` 1 while a
 * beat runs, `ctrl[2]` the interval, `ctrl[3]` the path's byte length in `path`. Node runs one
 * synchronous clock-out at a time, so one beat at a time is all a process needs; a start while
 * one runs replaces it.
 */
const PATH_BYTES = 16384;
const WORKER = `
const { workerData } = require('node:worker_threads');
const fs = require('node:fs');
const c = workerData.ctrl;
const p = workerData.path;
for (;;) {
  const g = Atomics.load(c, 0);
  if (Atomics.load(c, 1) !== 1) { Atomics.wait(c, 0, g); continue; }
  if (Atomics.wait(c, 0, g, Atomics.load(c, 2)) !== 'timed-out') continue;
  const path = Buffer.from(p.slice(0, Atomics.load(c, 3))).toString('utf8');
  if (Atomics.load(c, 0) !== g || Atomics.load(c, 1) !== 1) continue;
  try { const now = new Date(); fs.utimesSync(path, now, now); } catch {}
}
`;
let shared: { ctrl: Int32Array; path: Uint8Array } | null = null;
let handles = 0;
let current = 0;

function beater(): { ctrl: Int32Array; path: Uint8Array } {
  if (shared === null) {
    const ctrl = new Int32Array(new SharedArrayBuffer(16));
    const path = new Uint8Array(new SharedArrayBuffer(PATH_BYTES));
    // `execArgv: []`: the worker must not inherit the host's flags — under `--input-type=module`
    // the eval'd source would be an ES module and `require` undefined. A worker that fails
    // anyway is let go (the next beat starts another) and never raises into the host: without
    // its beat the lock is judged by its age, as 0.40.x's always was.
    const worker = new Worker(WORKER, { eval: true, execArgv: [], workerData: { ctrl, path } });
    const mine = { ctrl, path };
    worker.on('error', () => {
      if (shared === mine) shared = null;
    });
    worker.unref();
    shared = mine;
  }
  return shared;
}

/** Start refreshing `lock`'s mtime every `everyMs`; a handle for `beatStop` (0: none started). */
export function beatStart(lock: string, everyMs: number): number {
  const bytes = Buffer.from(lock, 'utf8');
  if (bytes.length >= PATH_BYTES || !(everyMs >= 1)) return 0;
  const s = beater();
  Atomics.store(s.ctrl, 1, 0);
  Atomics.add(s.ctrl, 0, 1);
  s.path.fill(0);
  s.path.set(bytes);
  Atomics.store(s.ctrl, 2, Math.floor(everyMs));
  Atomics.store(s.ctrl, 3, bytes.length);
  Atomics.store(s.ctrl, 1, 1);
  Atomics.add(s.ctrl, 0, 1);
  Atomics.notify(s.ctrl, 0);
  handles += 1;
  current = handles;
  return current;
}

/** Stop the beat `handle` started; a stale or zero handle does nothing. */
export function beatStop(handle: number): void {
  if (handle === 0 || handle !== current || shared === null) return;
  current = 0;
  Atomics.store(shared.ctrl, 1, 0);
  Atomics.add(shared.ctrl, 0, 1);
  Atomics.notify(shared.ctrl, 0);
}
