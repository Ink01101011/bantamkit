/**
 * A file replaced as a whole: the bytes go to a new file beside it, which is renamed over it, so a
 * reader finds the old bytes or the new ones (#316 J105-PT112; the miner's own since J105-PT108).
 *
 * THE TEMP'S NAME IS RANDOM AND IT IS CREATED EXCLUSIVELY. At a name one can guess, somebody may have
 * put a link, and the write would go through it to the file it points at; two writers of one process
 * would share it. `memory/atomicwrite.ts` is the same for a store's facts, with CPython's errors.
 */
import { randomBytes } from 'node:crypto';

import { modeOf } from '../hostfileseams.js';
import * as fs from '../osfs.js';
import { readRegular } from '../regularfile.js';

/** Readable by its owner alone. */
export const PRIVATE = 0o600;

/**
 * `data` (text as UTF-8) to `file` through `<file>.<pid>.<8 hex>.tmp`, a name `removeStaleTemps` knows.
 * The new file has `mode` less the umask: that of the file it replaces, `PRIVATE` for a new one, unless
 * one is given. `written` is called with the descriptor once every byte is written, before the rename.
 * A step that fails throws its own error; the old file stays and no temp is left.
 *
 * `still` is asked right before the rename: false leaves the old file. So does a temp that is gone by then: who
 * took the lock over has deleted it. The answer is whether the new file is in place.
 */
export function replaceFile(
  file: string,
  data: string | Uint8Array,
  mode: number = modeFor(file),
  written?: (fd: number) => void,
  still?: () => boolean,
): boolean {
  const bytes = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  const fd = fs.openSync(tmp, 'wx', mode); // throws before anything of ours exists at `tmp`
  let landed = false;
  // `finally`, not `catch`: an interrupt on Python removes the temp too
  try {
    try {
      writeAll(fd, bytes);
      if (written !== undefined) written(fd);
    } finally {
      fs.closeSync(fd);
    }
    if (still !== undefined && !still()) return false;
    fs.renameSync(tmp, file);
    landed = true;
  } catch (e) {
    if (still === undefined || !isGone(tmp)) throw e;
  } finally {
    if (!landed) discard(tmp);
  }
  return landed;
}

/** Whether nothing is at `p` any more. */
export function isGone(p: string): boolean {
  try {
    fs.lstatSync(p);
    return false;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT';
  }
}

/** The bytes of the regular file `p`, `null` when it cannot be read. */
export function bytesOf(p: string): Buffer | null {
  try {
    return readRegular(p);
  } catch {
    return null;
  }
}

/** Whether `p` still holds `was`, as `bytesOf` answered it. */
export function holds(p: string, was: Uint8Array | null): boolean {
  const now = bytesOf(p);
  return now === null || was === null ? now === was : now.equals(was);
}

/** The mode of `file`, `PRIVATE` when it is not there. */
export function modeFor(file: string): number {
  try {
    return modeOf(file) & 0o777;
  } catch {
    return PRIVATE;
  }
}

function writeAll(fd: number, data: Uint8Array): void {
  let done = 0;
  while (done < data.length) {
    const n = fs.writeSync(fd, data, done, data.length - done); // may write fewer than asked
    // write(2) answers 0 only for an empty buffer; never spin on one that answers 0 anyway
    if (n <= 0) throw Object.assign(new Error('EIO: i/o error, write wrote no bytes'), { code: 'EIO' });
    done += n;
  }
}

function discard(tmp: string): void {
  try {
    fs.unlinkSync(tmp);
  } catch {
    /* already gone */
  }
}
