/**
 * Reading a file whose name a project folder supplied, where anything may stand under that name: a
 * pipe would keep the reader waiting for a writer, and a device such as `/dev/zero` never ends.
 *
 * Not compiled: the open needs the platform's own flags. The file is opened without waiting and looked
 * at through its descriptor, so what is read is what was looked at; a link is followed. What is no
 * regular file is refused with `EINVAL`, "Not a regular file"; a folder is `EISDIR`, as in any read.
 */
import { constants } from 'node:fs';
import { constants as osConstants } from 'node:os';

import { asPyOSError, pyDecodeUtf8, PyOSError } from './memory/pyfs.js';
import { closeSync, fstatSync, openSync, readFileSync } from './osfs.js';

const FLAGS = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOCTTY ?? 0);

/** What an open answers for a socket, and for a device that is not there. */
const { EFBIG, ENXIO, EOPNOTSUPP, ENOTSUP } = osConstants.errno;
const NO_FILE = new Set([ENXIO, EOPNOTSUPP, ENOTSUP]);

const refusal = (path: string): PyOSError => new PyOSError(22, 'EINVAL', 'Not a regular file', path);

/** `path` open for reading; the caller closes the descriptor. A folder opens as it does elsewhere. */
export function openRegular(path: string): number {
  let fd: number;
  try {
    fd = openSync(path, FLAGS);
  } catch (e) {
    // By number: macOS answers a socket with one libuv has no name for.
    if (NO_FILE.has(-((e as NodeJS.ErrnoException).errno ?? 0))) throw refusal(path);
    throw e;
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile() && !st.isDirectory()) throw refusal(path);
  } catch (e) {
    closeSync(fd);
    throw e;
  }
  return fd;
}

/** Every byte of the regular file `path`; one of more than `most` bytes is refused with `EFBIG`. */
export function readRegular(path: string, most: number = Infinity): Buffer {
  const fd = openRegular(path);
  try {
    if (most !== Infinity && fstatSync(fd).size > most) throw new PyOSError(EFBIG, 'EFBIG', 'File too large', path);
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** `pyReadText` of the regular file `path`: strict UTF-8, every line end as `\n`. */
export function readRegularText(path: string): string {
  let raw: Buffer;
  try {
    raw = readRegular(path);
  } catch (e) {
    throw e instanceof PyOSError ? e : asPyOSError(e, path, undefined, 'crt');
  }
  return pyDecodeUtf8(raw).replace(/\r\n?/g, '\n');
}
