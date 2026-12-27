/**
 * The `error` line of `--hook`'s log, for `cli.ts`: the same line `hookadapter.logHookFailure` writes, by a
 * module that reaches neither the store nor the hook adapter. A hook whose modules cannot be loaded (a
 * package that is missing from the install) still ends with exit 0 and this line.
 *
 * Node only: the file of the log and its rotation are `hookadapter.ts`'s (`newRun`, `log`).
 */
import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

import { LogSegment, ROTATE_BYTES } from './storage/logsegment.js';

const T0 = Date.now();

/** The home as the kernel names it, as `hooknative.realDir` answers; that module reaches the store. */
function home(): string {
  try {
    return realpathSync.native(homedir());
  } catch {
    return resolve(homedir());
  }
}

export function logHookFailure(e: unknown): void {
  const seg = new LogSegment(join(home(), '.bantamkit', 'hooks', 'hook-log.jsonl'));
  const record = { ts: new Date().toISOString(), ms: Date.now() - T0, event: 'error', error: String((e instanceof Error && e.stack) || e) };
  if (seg.append(record) && seg.size > ROTATE_BYTES) seg.rotate(ROTATE_BYTES);
}
