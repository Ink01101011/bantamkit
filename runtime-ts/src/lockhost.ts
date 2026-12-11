/**
 * #351 (J101-1): what the checkpoint lock asks of the host, an ADAPTER onto CPython as
 * `storage/retentionfs.ts` is: `shiftwork.ts` is compiled by `tools/ts2py`, this module is not,
 * and each function here is declared in `tools/ts2py-bantamkit/ts2py.toml` with the CPython body
 * `tools/ts2py-bantamkit/adapters.py` gives it.
 *
 *   * `lockHostName` — `os.hostname()` (`socket.gethostname()`), the name a lock records so a
 *     waiter knows whether the holder's pid is one it can ask about;
 *   * `pidAlive` — `kill(pid, 0)`: `false` only when the OS answers ESRCH (no such process),
 *     `true` for a process that exists (EPERM included: it exists, it is someone else's), and
 *     `null` when nothing can be said: Windows, where Python's `os.kill` would TERMINATE the
 *     process, so neither runtime asks there, or a pid outside 1..2^31-1.
 */
import { hostname } from 'node:os';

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
