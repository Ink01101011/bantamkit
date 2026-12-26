/**
 * What the store asks each runtime's own library for when it replaces `index.md`. NOT compiled: each
 * export is an `[[adapter]]` row of `tools/crabpot-bantamkit/crabpot.toml`.
 *
 * - `entryMode`: type and permission bits in one question -> `os.lstat` (a compiled `Stats` has no `mode`);
 * - `givePermissions`: -> `os.chmod`;
 * - `errorAt`: the same `OSError` under another file name (compiled code makes no `PyOSError`).
 */
import { chmodSync } from 'node:fs';

import { lstatSync, osPath } from '../osfs.js';
import { PyOSError } from './pyfs.js';

/** `st_mode` of the entry at `path`, a link not followed; -1 when none can be seen. */
export function entryMode(path: string): number {
  try {
    return lstatSync(path).mode;
  } catch {
    return -1;
  }
}

/** Give the file at `path` the permission bits `mode`. A filesystem that keeps none refuses, and that is no error. */
export function givePermissions(path: string, mode: number): void {
  try {
    chmodSync(osPath(path), mode);
  } catch {
    /* the file was created with no more than `mode` */
  }
}

/** `error` naming `path` in place of the file or files it names; one that names none is itself. */
export function errorAt(error: PyOSError, path: string): PyOSError {
  if (error.filename === null) return error;
  return new PyOSError(error.errno, error.code, error.strerror, path, null, error.winerror);
}
