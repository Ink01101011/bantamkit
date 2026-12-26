/**
 * `node:fs`, with a path handed to the OS as CPython hands it over (#316 job103 K, J103-K2; audit
 * J102-A F9). NOT compiled: `tools/crabpot-bantamkit/crabpot.toml` declares this module a `[[facade]]`
 * of `node:fs`, so a compiled module that imports it gets `node:fs`'s adapter rows on Python, whose
 * halves already apply this policy (`_node_path` / `_os_char` in adapters.py).
 *
 * THE POLICY. A Python `str` path holding U+DC80..U+DCFF names the undecodable bytes 0x80..0xFF of
 * a real POSIX name (`os.fsencode`, the `surrogateescape` handler; `os.listdir` and `os.getcwd`
 * return such strings). Node's fs encodes a JS string as UTF-8 and writes U+FFFD (EF BF BD) for
 * every lone surrogate, so the two runtimes named two different files. Node's fs also takes a
 * `Buffer` path, so here such a string goes to the OS as the same bytes `os.fsencode` writes: each
 * lone U+DC80..U+DCFF as its low byte, everything else as Node's UTF-8 (any other lone surrogate
 * stays U+FFFD, which is what the Python half writes for it too).
 *
 * What the OS does with those bytes is the filesystem's answer and is the same for both runtimes
 * (J102-A P3, forced): APFS refuses a name that is not UTF-8 (`EILSEQ`), ext4 creates it.
 *
 * Windows: unchanged. NTFS names are UTF-16 and CPython has no surrogateescape names there
 * (`_os_char`'s `nt` arm writes U+FFFD for every lone surrogate, as Node does).
 *
 * A path without such a code point is handed over untouched: one regular-expression test.
 *
 * An error Node throws for a `Buffer` path names the path decoded (U+FFFD again); it is renamed
 * to the string the caller passed, which is what CPython's `OSError.filename` holds.
 */

import * as fs from 'node:fs';
import { dirname } from 'node:path';

import { renameRetried } from './renameretry.js';

export type { BigIntStats, Dirent, Stats } from 'node:fs';

// With the `u` flag a class of surrogates matches only a LONE one: the trailing half of a pair
// (U+1F480 is D83D DC80) is part of one code point and is left alone.
const ESCAPE = /[\udc80-\udcff]/u;
const ESCAPES = /[\udc80-\udcff]/gu;
const POSIX = process.platform !== 'win32';

/**
 * `path` as the OS receives it: `path` itself unless it holds a surrogateescape code point, then
 * the bytes `os.fsencode(path)` gives. A NUL keeps the string, so Node's own refusal words it.
 */
export function osPath<T>(path: T): T | Buffer {
  if (typeof path !== 'string') return path;
  const sent = osBytes(path);
  return sent === path || path.includes('\0') ? path : (sent as Buffer);
}

/**
 * `os.fsencode(text)` on POSIX, a lone surrogate no encoding takes as U+FFFD (the G2 path policy).
 * A text with no surrogateescape code point is returned as it is: its UTF-8 is those bytes.
 */
export function osBytes(text: string): string | Buffer {
  if (!POSIX || !ESCAPE.test(text)) return text;
  const parts: Buffer[] = [];
  let from = 0;
  for (const m of text.matchAll(ESCAPES)) {
    if (m.index > from) parts.push(Buffer.from(text.slice(from, m.index), 'utf8'));
    parts.push(Buffer.from([m[0].charCodeAt(0) & 0xff]));
    from = m.index + 1;
  }
  if (from < text.length) parts.push(Buffer.from(text.slice(from), 'utf8'));
  return Buffer.concat(parts);
}

/** Length of the well-formed UTF-8 sequence at `at`, or 0 (Unicode table 3-7, CPython's decoder). */
function sequence(b: Buffer, at: number): number {
  const lead = b[at]!;
  if (lead < 0x80) return 1;
  const size = lead >= 0xc2 && lead <= 0xdf ? 2 : lead >= 0xe0 && lead <= 0xef ? 3 : lead >= 0xf0 && lead <= 0xf4 ? 4 : 0;
  if (size === 0 || at + size > b.length) return 0;
  const low = lead === 0xe0 ? 0xa0 : lead === 0xf0 ? 0x90 : 0x80;
  const high = lead === 0xed ? 0x9f : lead === 0xf4 ? 0x8f : 0xbf;
  if (b[at + 1]! < low || b[at + 1]! > high) return 0;
  for (let i = 2; i < size; i++) if ((b[at + i]! & 0xc0) !== 0x80) return 0;
  return size;
}

/** `os.fsdecode(bytes)` on POSIX: each byte that is not part of UTF-8 text as U+DC00 + the byte. */
export function osText(bytes: Buffer): string {
  let out = '';
  let from = 0;
  let at = 0;
  while (at < bytes.length) {
    const size = sequence(bytes, at);
    if (size > 0) {
      at += size;
      continue;
    }
    out += bytes.toString('utf8', from, at) + String.fromCharCode(0xdc00 + bytes[at]!);
    from = ++at;
  }
  return out + bytes.toString('utf8', from);
}

/**
 * `os.readlink(path)`: a target that is not UTF-8 comes back as the string `osPath` turns into the
 * same bytes. `readlinkSync` below decodes as Node does (U+FFFD: another file). Not a `node:fs`
 * name, so no compiled module may import it; `memory/pyfs.ts` walks symlinks with it.
 */
export function osReadlink(path: string): string {
  if (!POSIX) return readlinkSync(path, 'utf8');
  return osText(readlinkSync(path, 'buffer'));
}

/** The error of a call made with `Buffer` paths, naming the strings the caller passed. */
function named(error: unknown, pairs: readonly (readonly [unknown, unknown])[]): unknown {
  if (!(error instanceof Error)) return error;
  const e = error as Error & { path?: unknown; dest?: unknown };
  for (const [sent, asked] of pairs) {
    if (!Buffer.isBuffer(sent) || typeof asked !== 'string') continue;
    const shown = sent.toString('utf8');
    if (e.path === shown) e.path = asked;
    if (e.dest === shown) e.dest = asked;
    if (typeof e.message === 'string') e.message = e.message.split(`'${shown}'`).join(`'${asked}'`);
  }
  return e;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- one wrapper over every fs signature
type Fn = (...args: any[]) => any;

/** `f()`, its first argument a path. `f` is read at each call, as an import of `node:fs` is live. */
function path1<F extends Fn>(f: () => F): F {
  return ((p: unknown, ...rest: unknown[]) => {
    const sent = osPath(p);
    if (sent === p) return f()(p, ...rest);
    try {
      return f()(sent, ...rest);
    } catch (e) {
      throw named(e, [[sent, p]]);
    }
  }) as F;
}

/** `f()`, its first two arguments paths. */
function path2<F extends Fn>(f: () => F): F {
  return ((a: unknown, b: unknown, ...rest: unknown[]) => {
    const sentA = osPath(a);
    const sentB = osPath(b);
    if (sentA === a && sentB === b) return f()(a, b, ...rest);
    try {
      return f()(sentA, sentB, ...rest);
    } catch (e) {
      throw named(e, [
        [sentA, a],
        [sentB, b],
      ]);
    }
  }) as F;
}

export const appendFileSync = path1(() => fs.appendFileSync);
export const existsSync = path1(() => fs.existsSync);
export const lstatSync = path1(() => fs.lstatSync);
export const openSync = path1(() => fs.openSync);
export const opendirSync = path1(() => fs.opendirSync);
export const readdirSync = path1(() => fs.readdirSync);
export const readFileSync = path1(() => fs.readFileSync);
export const readlinkSync = path1(() => fs.readlinkSync);
export const rmSync = path1(() => fs.rmSync);
export const rmdirSync = path1(() => fs.rmdirSync);
export const statSync = path1(() => fs.statSync);
export const unlinkSync = path1(() => fs.unlinkSync);
export const writeFileSync = path1(() => fs.writeFileSync);
export const linkSync = path2(() => fs.linkSync);
const renameOnce = path2(() => fs.renameSync);

/** `fs.renameSync`; on Windows tried again while the target is open elsewhere (`renameretry.ts`). */
export const renameSync: typeof fs.renameSync = POSIX ? renameOnce : (from, to) => renameRetried(() => renameOnce(from, to));

const mkdirOne = path1(() => fs.mkdirSync);

/**
 * `os.makedirs(path, exist_ok=True)`, one `mkdir(2)` at a time, for the errno. libuv's recursive
 * mkdir answers ENOENT for a component the filesystem refuses (APFS and a name that is not UTF-8:
 * `EILSEQ` from `mkdir(2)`), as it does for EROFS (`pyMkdirParents` in memory/pyfs.ts).
 */
function makedirs(path: string): void {
  const head = dirname(path);
  if (head !== path && !existsSync(head)) {
    try {
      makedirs(head);
    } catch (e) {
      if ((e as NodeJS.ErrnoException)?.code !== 'EEXIST') throw e;
    }
  }
  try {
    mkdirOne(path);
  } catch (e) {
    let isDir = false;
    try {
      isDir = statSync(path).isDirectory();
    } catch {
      isDir = false;
    }
    if (!isDir) throw e;
  }
}

/** `fs.mkdirSync`; a recursive call over a surrogateescape path reports `mkdir(2)`'s own errno. */
export const mkdirSync = ((p: unknown, options?: fs.MakeDirectoryOptions | fs.Mode | null) => {
  const sent = osPath(p);
  if (sent === p) return fs.mkdirSync(p as fs.PathLike, options);
  try {
    return fs.mkdirSync(sent as Buffer, options);
  } catch (e) {
    const recursive = typeof options === 'object' && options !== null && options.recursive === true;
    if (!recursive || (e as NodeJS.ErrnoException)?.code !== 'ENOENT') throw named(e, [[sent, p]]);
  }
  makedirs(p as string);
  return undefined;
}) as typeof fs.mkdirSync;

/**
 * `fs.realpathSync.native` takes the path as bytes (`realpath(3)`), and its answer is decoded as
 * Node decodes any name. `fs.realpathSync` itself (Node's JavaScript walk) turns a `Buffer` path
 * into a string before it looks, so it is passed through as it was: no module that imports this
 * one calls it.
 */
export const realpathSync: typeof fs.realpathSync = Object.assign(
  ((p: fs.PathLike, options?: fs.EncodingOption) => fs.realpathSync(p, options)) as typeof fs.realpathSync,
  { native: path1(() => fs.realpathSync.native) },
);

// Calls on a descriptor: no path.
export { closeSync, fstatSync, fsyncSync, readSync, writeSync } from 'node:fs';
