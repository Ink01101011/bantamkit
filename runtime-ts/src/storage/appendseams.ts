/**
 * What a compiled module needs of `open(2)` past the flag names of `fs.openSync`: not compiled, each
 * runtime takes the flags of its own platform.
 */
import { constants } from 'node:fs';
import { dirname } from 'node:path';

import { closeSync, fstatSync, lstatSync, openSync } from '../osfs.js';

const IN_PLACE = constants.O_APPEND | constants.O_CREAT | constants.O_RDWR | (constants.O_NOFOLLOW ?? 0);

/**
 * `file` opened as `a+` opens it, where the file itself is no link (`ELOOP`; Windows has no such flag).
 * The caller looks at the descriptor: a pipe or a device opens too.
 */
export function openAppend(file: string): number {
  return openSync(file, IN_PLACE, 0o666);
}

/**
 * `file` opened as `a+` opens it, but not through a link: `ELOOP` where the file is one (the open
 * itself refuses it; Windows has no such flag) or its folder is one once the file is open. `EMLINK`
 * where the file has a second name: the bytes would reach the file of that name too. `EINVAL` where it
 * is no regular file: a pipe keeps the writer waiting once it is full.
 */
export function openInPlace(file: string): number {
  const fd = openSync(file, IN_PLACE, 0o666);
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw Object.assign(new Error(`${file} is not a regular file`), { code: 'EINVAL' });
    if (st.nlink > 1) throw Object.assign(new Error(`${file} has another name`), { code: 'EMLINK' });
    if (lstatSync(dirname(file)).isSymbolicLink()) throw Object.assign(new Error(`${file} is behind a link`), { code: 'ELOOP' });
  } catch (error) {
    closeSync(fd);
    throw error;
  }
  return fd;
}
