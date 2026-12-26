/**
 * The two seams of `identitycore.ts`: a directory listing and the bytes of a path. Not compiled:
 * each export is an `[[adapter]]` row in `tools/crabpot-bantamkit/crabpot.toml`.
 *
 * Both exist for a file name that is not UTF-8 (a POSIX name; APFS refuses it, ext4 takes it). Both
 * runtimes hold such a name as CPython does, each undecodable byte 0x80..0xFF as U+DC80..U+DCFF, so
 * that the file can be opened and the digest takes the name's real bytes. Node's own listing answers
 * U+FFFD there, which names another file.
 */
import { osBytes, osText, readdirSync } from '../osfs.js';
import type { Dirent } from '../osfs.js';

/** What an entry is as the directory reports it; a symbolic link is not followed. */
export type EntryKind = 'dir' | 'file' | 'link' | 'other';

function kindOf(entry: Pick<Dirent, 'isDirectory' | 'isFile' | 'isSymbolicLink'>): EntryKind {
  if (entry.isSymbolicLink()) return 'link';
  if (entry.isDirectory()) return 'dir';
  return entry.isFile() ? 'file' : 'other';
}

/** The entries of `directory`, name and kind, in the order the directory gives them. */
export function directoryEntries(directory: string): [string, EntryKind][] {
  const entries = readdirSync(directory, { withFileTypes: true });
  // U+FFFD may stand for bytes that are not UTF-8: only then are the names read again as bytes.
  if (process.platform === 'win32' || !entries.some((entry) => entry.name.includes('\ufffd'))) {
    return entries.map((entry) => [entry.name, kindOf(entry)]);
  }
  return readdirSync(directory, { withFileTypes: true, encoding: 'buffer' }).map((entry) => [
    osText(entry.name as unknown as Buffer),
    kindOf(entry),
  ]);
}

/** The bytes a path has on disk: its UTF-8, and U+DC80..U+DCFF as the byte it stands for. */
export function pathBytes(path: string): Buffer {
  const sent = osBytes(path);
  return typeof sent === 'string' ? Buffer.from(sent, 'utf8') : sent;
}
