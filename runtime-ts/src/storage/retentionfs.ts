/**
 * Retention's archive write, the one place it reaches the disk's durability (#204, S4; J69-8).
 *
 * Compiled since J105-PT24 (an adapter before): both runtimes run these steps, and only the gzip
 * bytes differ (`gzipSync`, a ruled difference). A test swaps `writeArchive` to make the write fail.
 *
 * The archive's one write, temp then rename, flushed to the disk. The originals are deleted only
 * after the archive is read back, and a read-back is served from the page cache: without `fsync`
 * a power cut after the unlinks could leave neither the archive nor the files it held (J69-8).
 * `syncs` counts the file and directory syncs made.
 */
import * as fs from '../osfs.js';
import * as path from 'node:path';
import * as zlib from 'node:zlib';

import { replaceFile } from './tempfile.js';

export const retentionFs = {
  syncs: 0,
  writeArchive(target: string, data: Buffer): void {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    // Compressed BEFORE the temp is opened (J90-3F): a temp is never left idle while this writer
    // lives, so a later run's stale-temp sweep (`removeStaleTemps`, the lock's window) never
    // meets a live one.
    const gz = zlib.gzipSync(data);
    replaceFile(target, gz, undefined, (fd) => {
      fs.fsyncSync(fd);
      retentionFs.syncs += 1;
    });
    fsyncDir(path.dirname(target));
  },
};

/** Make a rename durable. POSIX only: Windows cannot open a directory for fsync. */
function fsyncDir(d: string): void {
  if (process.platform === 'win32') return;
  let fd: number;
  try {
    fd = fs.openSync(d, 'r');
  } catch {
    return;
  }
  try {
    fs.fsyncSync(fd);
    retentionFs.syncs += 1;
  } catch {
    /* best effort */
  } finally {
    fs.closeSync(fd);
  }
}
