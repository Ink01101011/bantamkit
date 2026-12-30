/**
 * One text file replaced as a whole: written to a temp beside it, then renamed over it (#316,
 * J89-1F; compiled since J105-PT24, so both runtimes run this one order of steps).
 *
 * `path` holds the old bytes or the new ones, never a prefix: a process killed before the rename
 * leaves the old file (and its temp), a step that fails leaves the old file and no temp. There is no
 * fsync: a power cut can still lose the last write, as it could before.
 */
import { randomBytes } from 'node:crypto';

import { closeSync, linkSync, lstatSync, openSync, writeSync } from '../osfs.js';
import { isGone } from '../storage/tempfile.js';
import { givePermissions } from './indexseams.js';
import { asPyOSError, pyLexists, PyOSError, pyParents, pyRealpath, pyReplace, pyUnlink } from './pyfs.js';

/**
 * `text` to `path` through `<path>.<pid>.<8 hex>.tmp`, created exclusively with mode 0o666 under
 * the umask, or with exactly the permission bits `mode` when they are given. An error is the `PyOSError` of the step that failed: the open names the temp, a write or
 * a close names no file (`[Errno 27] File too large`), the rename names both.
 *
 * `still` and the answer are `replaceFile`'s: asked right before the rename, false leaves the old file, and
 * so does a temp that who took the lock over has deleted.
 */
export function pyWriteTextAtomic(path: string, text: string, mode?: number, still?: () => boolean): boolean {
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  const data = Buffer.from(text, 'utf8');
  let made = false;
  let landed = false;
  // `finally`, not `catch`: a KeyboardInterrupt on Python removes the temp too
  try {
    writeNew(tmp, data, mode === undefined ? 0o666 : mode & 0o777);
    made = true;
    if (mode !== undefined) givePermissions(tmp, mode); // what the umask took
    if (still !== undefined && !still()) return false;
    pyReplace(tmp, path);
    landed = true;
  } catch (e) {
    if (still === undefined || !made || !isGone(tmp)) throw e;
  } finally {
    if (!landed) discard(tmp);
  }
  return landed;
}

/** `data` to the new file `tmp`, closed. */
function writeNew(tmp: string, data: Buffer, mode: number): void {
  let fd: number;
  try {
    fd = openSync(tmp, 'wx', mode);
  } catch (e) {
    throw asPyOSError(e, tmp, undefined, 'crt');
  }
  let closing = false;
  try {
    let done = 0;
    while (done < data.length) {
      const n = writeSync(fd, data, done, data.length - done); // may write fewer than asked
      // write(2) answers 0 only for an empty buffer; never spin on one that answers 0 anyway
      if (n <= 0) throw Object.assign(new Error('EIO: i/o error, write'), { code: 'EIO' });
      done += n;
    }
    closing = true;
    closeSync(fd);
  } catch (e) {
    throw asPyOSError(e, undefined, undefined, 'crt');
  } finally {
    if (!closing) closeQuietly(fd);
  }
}

/** Close after a failed write, whose error is the one to tell. */
function closeQuietly(fd: number): void {
  try {
    closeSync(fd);
  } catch {
    /* the write's error goes on up */
  }
}

/** Remove a temp that was not renamed; one that is not there is fine. */
function discard(tmp: string): void {
  try {
    pyUnlink(tmp);
  } catch (e) {
    if (!(e instanceof PyOSError)) throw e;
  }
}

// ------------------------------------------------------------- a move, and where a path leads

/**
 * Move `source` to `destination` unless something is there: false, and nothing moved. rename(2)
 * replaces what is there, link(2) refuses. A symlink (some systems link to its target) and a
 * filesystem without hard links take the name with an empty file first, and rename over that.
 */
export function moveToNew(source: string, destination: string): boolean {
  if (!isLink(source)) {
    try {
      linkSync(source, destination);
    } catch (e) {
      if (codeOf(e) === 'EEXIST') return false;
      return moveOverOwn(source, destination);
    }
    pyUnlink(source); // a failure leaves the fact under both names, never under none
    return true;
  }
  return moveOverOwn(source, destination);
}

/** Whether `e` says that nothing is at `path` any more; a link that leads nowhere is still there. */
export function movedAway(e: unknown, path: string): boolean {
  return e instanceof PyOSError && e.code === 'ENOENT' && !pyLexists(path);
}

export function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false; // the move names the error
  }
}

function moveOverOwn(source: string, destination: string): boolean {
  try {
    closeSync(openSync(destination, 'wx'));
  } catch (e) {
    if (codeOf(e) === 'EEXIST') return false;
    throw asPyOSError(e, destination);
  }
  try {
    pyReplace(source, destination);
  } catch (e) {
    if (e instanceof PyOSError) pyUnlink(destination); // the empty file: a failed rename moved nothing
    throw e;
  }
  return true;
}

const codeOf = (e: unknown): string | undefined => (e as NodeJS.ErrnoException).code;

/**
 * Whether the place `path` leads to, every link followed, lies inside the folder `base` leads to.
 * The folder itself is not inside itself. A part of `path` that is not there is taken as it is spelled.
 */
export function isInside(path: string, base: string): boolean {
  return pyParents(pyRealpath(path)).includes(pyRealpath(base));
}
