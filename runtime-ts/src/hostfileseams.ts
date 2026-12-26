/**
 * What `hostfile.ts` asks each runtime's own library for (#316 J105-PT16). NOT compiled: each export
 * is an `[[adapter]]` row of `tools/crabpot-bantamkit/crabpot.toml`. No sentence and no choice is
 * made here; the refusals and the steps are in `hostfile.ts`, once.
 *
 * - `homeDir`: `Path.home()` -> `bantamkit.hostinstall._home`, read at call time (a test's seam);
 * - `hostPlatform`: `process.platform` -> `sys.platform`;
 * - `parseHostText`: the tagged JSON read to the host's own depth -> `json.loads`. Not the
 *   `parseJsonHostDepth` row: past CPython 3.11's recursion limit it must be the RangeError a
 *   compiled `catch` sees, and `json.loads`'s int-digit `ValueError` one it sees too;
 * - `modeOf`: a file's permission bits -> `os.stat` (a compiled `Stats` has no `mode`);
 * - `carryMode`: one file's permission bits put on another -> `os.chmod`;
 * - `copyAside`: a copy, or the operating system's text for why there is none -> `shutil.copy2`,
 *   which also carries the times and flags where libuv carries content and mode.
 */
import { chmodSync, closeSync, constants, copyFileSync, openSync, statSync } from 'node:fs';

import { asPyOSError, pyHome, pyOSErrorMessage } from './memory/pyfs.js';
import { parseJsonHostDepth, type PyValue } from './pyjson.js';

/** The user's home directory. */
export function homeDir(): string {
  return pyHome();
}

/** `darwin`, `win32`, or another system's name. */
export function hostPlatform(): string {
  return process.platform;
}

/** The document `text` holds; a RangeError where it nests past this runtime's stack. */
export function parseHostText(text: string): PyValue {
  return parseJsonHostDepth(text);
}

/** The permission bits of the file at `path`, a link followed. */
export function modeOf(path: string): number {
  return statSync(path).mode & 0o7777;
}

/** Give `to` the permission bits of `from`. */
export function carryMode(from: string, to: string): void {
  chmodSync(to, modeOf(from));
}

/** Copy `source` to `target` (a link's file, not the link): `null`, or `str(OSError)` of the failure. The
 * copy holds the user's keys: libuv creates it with the source's mode, before the first byte. A file
 * already at `target` is another run's backup and is refused (#316 J105-PT88). */
export function copyAside(source: string, target: string): string | null {
  try {
    copyFileSync(source, target, constants.COPYFILE_EXCL);
    return null;
  } catch (e) {
    return copyErrorText(e, source, target);
  }
}

/**
 * `str(OSError)` of the copy that failed, as `shutil.copy2` raises it (J103-A2; D14's OS text,
 * ruled different until then): libuv's `copyfile` names both files, CPython's copy opens the source
 * and then creates the copy, and its error names the one file the failing `open` was given. So the
 * source is opened first here, and a copy that fails after that names the copy.
 */
function copyErrorText(e: unknown, source: string, target: string): string {
  try {
    closeSync(openSync(source, 'r'));
  } catch (opened) {
    return pyOSErrorMessage(opened, source);
  }
  const err = e as NodeJS.ErrnoException;
  if (typeof err?.errno === 'number' && typeof err.code === 'string' && typeof err.syscall === 'string') {
    return asPyOSError({ code: err.code, errno: err.errno }, target).message;
  }
  return pyOSErrorMessage(e);
}
