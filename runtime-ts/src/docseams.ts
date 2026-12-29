/**
 * The seams of `docread.ts` (#316 G8, J96-4): every primitive where each runtime answers from its
 * own library, cut out so that `docread.ts` can be compiled to Python (`_generated/docread.py`)
 * while the Python reader keeps the parsers it has always used. This file is NOT compiled: each
 * export is an `[[adapter]]` row in `tools/crabpot-bantamkit/crabpot.toml` whose Python half is the
 * hand-written `bantamkit/docread.py` code the TypeScript was ported from.
 *
 * What is here, and what the Python half is:
 *
 * - the zip container (`ZipReader`, its errors, `crc32`, the deflate clamp) -> `zipfile`/`zlib`
 *   (divergences DZ1-DZ3, J96-1, unruled);
 * - the XML parse (`parseXml`, `XmlElement`) -> expat through `ElementTree` (DX1-DX7, unruled;
 *   Python keeps its entity-amplification and depth protections);
 * - the HTML parse (`parsedRows`, `unescape`) -> `html.parser.HTMLParser` (DH1, unruled);
 * - the MIME walk (`mimeLeaves`) and a body's decode (`decodeCharset`) -> `email`
 *   and CPython's codecs through `stdlib312` (DC1-DC6, unruled);
 * - the OS reads (`statPath`, `readPrefix`, `fileSize`) and the posix joins (DZ4, unruled);
 * - the Python string semantics this module ported by hand (`pySplit`, `pySplitlines`, `pyInt`,
 *   `bytesRepr`, `utf8Scan`, `utf8Length`): Python IS the reference for those;
 * - `readByModule`: the arms the hand-written Python module dispatches itself (doc
 *   and rtf so that its `TEXTUTIL` / `TEXT_MAX_BYTES` rebinds act); `null` here;
 * - `runTextutil`: the one spawn of `textutil` (`subprocess.run` on Python).
 *
 * Every function below was moved out of `docread.ts` unchanged, or is a new name around code
 * that was there (`mimeLeaves`, `fileSize`, `relsMemberOf`,
 * `normJoin`, `utf8Cut`, `errorMessage`): Node's answers are the same bytes (`npm test`,
 * `--suite docread`). Where an owner ruling later says "as Node" for a divergence, the row for
 * that seam is the one to swap to the generated port.
 */

import { spawnSync } from 'node:child_process';
import { closeSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { constants as osConstants } from 'node:os';
import { posix } from 'node:path';
import { constants as zlibConstants, inflateRawSync } from 'node:zlib';

import { CODEC_ALIASES, CODEC_MODULES, SINGLE_BYTE_TABLES, XML_EXPAT_CODECS } from './charsets.js';
import { DocumentReadError } from './docerror.js';
import type { Document, TextutilRun } from './docread.js';
import { HTML5_ENTITIES } from './htmlentities.js';
import { bytesRepr as reprBytes } from './pdffontseams.js';
import { PyOSError, PyUnicodeDecodeError, asPyOSError, pyDecodeUtf8, pyJoin } from './memory/pyfs.js';
import { PY_WS_CLASS, pyRepr, pyStrip, pyStripChars } from './pysem.js';
import { CONNECTORS, DIGITS, LETTER_NUMBERS, LETTERS, MARKS, decimalValue } from './unicodetables.js';

/**
 * The decoders only some documents need (bzip2, LZMA, the multi-byte and stateful charsets),
 * loaded on first use: imported statically they cost every import of this module, tables and all.
 * `require` of an ES module is Node 20.19 / 22.12; on an older Node they load here instead.
 */
const load = createRequire(import.meta.url);
const preloaded: Record<string, unknown> = {};
if (!(process.features as { require_module?: boolean }).require_module) {
  for (const id of ['./bytecodecseams.js', './bz2.js', './cjkseams.js', './lzma.js', './statefulcharsets.js']) {
    preloaded[id] = await import(id);
  }
}
const lazy = <T>(id: string): (() => T) => {
  let loaded = preloaded[id] as T | undefined;
  return () => (loaded ??= load(id) as T);
};
const byteCodecs = lazy<typeof import('./bytecodecseams.js')>('./bytecodecseams.js');
const bz2 = lazy<typeof import('./bz2.js')>('./bz2.js');
const cjk = lazy<typeof import('./cjkseams.js')>('./cjkseams.js');
const lzma = lazy<typeof import('./lzma.js')>('./lzma.js');
const stateful = lazy<typeof import('./statefulcharsets.js')>('./statefulcharsets.js');

// The names each lazy module decodes, so that asking does not load it; `docread.test.mjs` holds
// them equal to the modules' own sets.
export const LAZY_BYTE_CODECS: ReadonlySet<string> = new Set([
  'johab', 'cp950', 'euc_jis_2004', 'euc_jisx0213', 'shift_jis_2004', 'shift_jisx0213',
]);
export const LAZY_CJK_CODECS: ReadonlySet<string> = new Set([
  'euc_jp', 'euc_kr', 'cp932', 'gb18030', 'gbk', 'shift_jis', 'big5', 'big5hkscs', 'cp949', 'gb2312',
]);
export const LAZY_STATEFUL_CODECS: ReadonlySet<string> = new Set([
  'utf_7', 'hz', 'iso2022_kr', 'iso2022_jp', 'iso2022_jp_1', 'iso2022_jp_2', 'iso2022_jp_2004', 'iso2022_jp_3',
  'iso2022_jp_ext',
]);

/** `str(Path(p))` (`docread.ts`'s `pyPathStr`). */
function pyPathStr(path: string): string {
  return pyJoin(path);
}

/** `dict.get(key)`: own keys only (a copy of `docread.ts`'s, which is compiled). */
function lookup<T>(rec: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(rec, key) ? rec[key] : undefined;
}

/** One rendered row is one line (a copy of `docread.ts`'s `clean`, for `HtmlText`). */
function clean(text: string): string {
  return text.replace(/\t/g, ' ').replace(/\r/g, ' ').replace(/\n/g, ' ');
}

// ------------------------------------------------------------------ Python string semantics

// The whitespace class, `str.strip()`, `sorted()`'s order and `repr(str)` are `pysem.ts`'s
// (entry (n)): they were ported here AND under `memory/`, and the pairs were diffed before
// they were merged. The names stay exported from here, so nothing that imports them moves.
const PY_WS_RUN = new RegExp(`${PY_WS_CLASS}+`, 'g');


function pyRstrip(s: string): string {
  return pyStrip(`|${s}`).slice(1);
}

/** `str.split()` with no argument: runs of whitespace, no empty fields. */
export function pySplit(s: string): string[] {
  const trimmed = pyStrip(s);
  return trimmed ? trimmed.split(PY_WS_RUN) : [];
}

/** `str.splitlines()`: Python's line boundaries, terminators dropped. */
export function pySplitlines(s: string): string[] {
  const out: string[] = [];
  let start = 0;
  let i = 0;
  while (i < s.length) {
    const ch = s[i] as string;
    let eol = 0;
    if (ch === '\r') eol = s[i + 1] === '\n' ? 2 : 1;
    else if ('\n\x0b\x0c\x1c\x1d\x1e\x85  '.includes(ch)) eol = 1;
    if (eol) {
      out.push(s.slice(start, i));
      i += eol;
      start = i;
    } else {
      i += 1;
    }
  }
  if (start < s.length) out.push(s.slice(start));
  return out;
}

/** `int(text)` for a base-10 literal; `null` where Python raises `ValueError`. */
// `int()` strips `Py_UNICODE_ISSPACE` characters, which is neither JavaScript's `\s` (that
// has U+FEFF, this does not) nor `str.isspace()` (U+001C–U+001F are ASCII-whitespace to
// `isspace` and refused by `int()`). Measured on CPython 3.12 (job43 G2), one character at a
// time: accepted U+0085, U+00A0, U+1680, U+2000–U+200A, U+2028, U+2029, U+202F, U+205F,
// U+3000; refused U+001C–U+001F, U+180E, U+200B, U+FEFF.
const PY_INT_SPACE = '[\\t\\n\\x0b\\x0c\\r \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]';
const PY_INT_LEADING = new RegExp(`^${PY_INT_SPACE}*`);
// One character at a time from the end: an `...*$` pattern is quadratic over a run of spaces.
const PY_INT_TRAILING = new RegExp(`^${PY_INT_SPACE}$`);

/** The digits of an `int()` literal as ASCII ones, `_` dropped; `null` where it is not one. */
function intDigits(body: string): string | null {
  let ascii = '';
  let digit = false;
  for (const ch of body) {
    if (ch === '_' && digit) {
      digit = false;
      continue;
    }
    const value = decimalValue(ch.codePointAt(0) as number);
    if (value < 0) return null;
    ascii += String(value);
    digit = true;
  }
  return digit ? ascii : null;
}

/**
 * `int(text)`, or `null` where it raises `ValueError`.
 *
 * `int()` accepts ANY Unicode decimal digit — `<v>١٢</v>` (Arabic-Indic) indexes shared
 * string 12 on the reference (measured, job43 G1: `tests/data/docread/unicode-digit-shared-
 * string.xlsx` reads `str12`), and until G2 this port refused the cell as "indexes shared
 * string '١٢'". `_` between digit groups, a sign, and Unicode whitespace around are `int()`'s
 * too. A decimal string past 4300 digits is `ValueError` since CPython 3.11 (the cap
 * `mcpserver._ArgMetadata` documents), and is `null` here rather than `Infinity`.
 *
 * Past 2**53 the value is a `bigint`, exact, as `int()` is (J103-A4, J102-A U5); a number until
 * then, rounded (`'9' * 30` read `1e+30`), so two keys past 2**53 could meet on Node only.
 */
export function pyInt(text: string): number | bigint | null {
  let start = (PY_INT_LEADING.exec(text) as RegExpExecArray)[0].length;
  let end = text.length;
  while (end > start && PY_INT_TRAILING.test(text[end - 1] as string)) end -= 1;
  const sign = text[start] === '+' || text[start] === '-' ? (text[start] as string) : '';
  start += sign.length;
  const ascii = intDigits(text.slice(start, end));
  if (ascii === null || ascii.length > 4300) return null;
  const n = Number(ascii);
  if (!Number.isSafeInteger(n)) {
    const big = BigInt(ascii);
    return sign === '-' ? -big : big;
  }
  return sign === '-' ? -n : n;
}


/** `repr(bytes)`. */
export function bytesRepr(buf: Uint8Array): string {
  return reprBytes(buf);
}


export function utf8Length(s: string): number {
  return Buffer.byteLength(s, 'utf8');
}

// ------------------------------------------------------------------------ strict UTF-8

export interface Utf8Scan {
  /** Bytes `[0, end)` decode cleanly. */
  end: number;
  /** Where the first sequence no continuation could complete begins, or -1. */
  invalidAt: number;
  /** CPython's `UnicodeDecodeError.reason` for that sequence. */
  reason: string;
  /** With `final` false: the bytes past `end` are an incomplete trailing character. */
  incomplete: boolean;
}

/**
 * CPython's UTF-8 decoder, as a validator: the same `start` and `reason` its
 * `UnicodeDecodeError` carries, and the same tolerance an incremental decoder has for a
 * final character the read cut in half when `final` is false.
 */
export function utf8Scan(buf: Uint8Array, final: boolean): Utf8Scan {
  const n = buf.length;
  let i = 0;
  while (i < n) {
    const b = buf[i] as number;
    if (b < 0x80) {
      i += 1;
      continue;
    }
    let need: number;
    let lo = 0x80;
    let hi = 0xbf;
    if (b >= 0xc2 && b <= 0xdf) need = 1;
    else if (b >= 0xe0 && b <= 0xef) {
      need = 2;
      if (b === 0xe0) lo = 0xa0;
      if (b === 0xed) hi = 0x9f;
    } else if (b >= 0xf0 && b <= 0xf4) {
      need = 3;
      if (b === 0xf0) lo = 0x90;
      if (b === 0xf4) hi = 0x8f;
    } else {
      return { end: i, invalidAt: i, reason: 'invalid start byte', incomplete: false };
    }
    for (let k = 1; k <= need; k += 1) {
      if (i + k >= n) {
        if (final) {
          return { end: i, invalidAt: i, reason: 'unexpected end of data', incomplete: false };
        }
        return { end: i, invalidAt: -1, reason: '', incomplete: true };
      }
      const c = buf[i + k] as number;
      const min = k === 1 ? lo : 0x80;
      const max = k === 1 ? hi : 0xbf;
      if (c < min || c > max) {
        return { end: i, invalidAt: i, reason: 'invalid continuation byte', incomplete: false };
      }
    }
    i += need + 1;
  }
  return { end: n, invalidAt: -1, reason: '', incomplete: false };
}

export function decodeUtf8(buf: Uint8Array): string {
  return Buffer.from(buf.buffer, buf.byteOffset, buf.length).toString('utf8');
}

/** What `utf8Prefix` answers: the decoded text and, as `utf8Scan` reports it, where it stopped. */
export interface Utf8Prefix {
  /** Bytes `[0, end)` decoded: up to the first invalid sequence, or a held-back final character. */
  text: string;
  /** Where the first sequence no continuation could complete begins, or -1. */
  invalidAt: number;
  /** CPython's `UnicodeDecodeError.reason` for that sequence. */
  reason: string;
}

/**
 * `utf8Scan` then `decodeUtf8` of the prefix it vouched for, in one call (J96-P): the Python half
 * is ONE incremental decode, where the two seams decoded every byte twice. `final` is
 * `utf8Scan`'s; the text is the bytes before `invalidAt`, or before the held-back tail.
 */
export function utf8Prefix(buf: Uint8Array, final: boolean): Utf8Prefix {
  const scan = utf8Scan(buf, final);
  const end = scan.invalidAt >= 0 ? scan.invalidAt : scan.end;
  return { text: decodeUtf8(buf.subarray(0, end)), invalidAt: scan.invalidAt, reason: scan.reason };
}

/**
 * `encodings.normalize_encoding` after `codecs.lookup`'s own lower-casing: runs of anything
 * that is not an ASCII letter, digit or `.` collapse to one `_`, and none leads or trails.
 * `ISO 8859-1`, `ISO--8859--1` and `iso-8859-1;` are all `iso_8859_1`.
 */
export function pyNormalizeEncoding(encoding: string): string {
  let out = '';
  let punct = false;
  for (const c of encoding.toLowerCase()) {
    if (/[a-z0-9.]/.test(c)) {
      if (punct && out) out += '_';
      out += c;
      punct = false;
    } else punct = true;
  }
  return out;
}

/**
 * `encodings.search_function`: the module `codecs.lookup(name)` would import, or `null`
 * where it raises `LookupError`. The alias table is consulted on the normalized name and on
 * the name with `.` as `_`; the module name itself is the fallback, and a name that is not
 * a module — `cp-437` (`cp_437`), `x-mac-roman`, `latin.1` — is the `LookupError`.
 */
export function pyCodecModule(name: string): string | null {
  const norm = pyNormalizeEncoding(name);
  const aliased = lookup(CODEC_ALIASES, norm) ?? lookup(CODEC_ALIASES, norm.replaceAll('.', '_'));
  for (const modname of [aliased, norm]) {
    if (modname !== undefined && CODEC_MODULES.has(modname)) return modname;
  }
  return null;
}

/**
 * `bytes.decode(charset, errors="replace")`, falling back to UTF-8 on `LookupError`
 * (`docread.py`, `_decoded_payload`).
 *
 * Every text codec is CPython's own: the single-byte ones as `charsets.ts` holds them (H2),
 * UTF-7, HZ and ISO-2022 in `statefulcharsets.ts`, the CJK ones in `cjkseams.ts` and
 * `bytecodecseams.ts` (J105-PT48, PT49, PT51). The tables of the last two are built on the
 * first use of their codec. A module none of them holds (`idna`, `unicode_escape`, ...) reads
 * as UTF-8, which the Python half does too (G8 DC3-DC5).
 */
export function decodeCharset(buf: Uint8Array, charset: string): string {
  const module = pyCodecModule(charset);
  if (module === null) return decodeUtf8(buf);
  // BEFORE the table lookup, deliberately. A stateful codec must never be read as a byte
  // map, and putting this first means a table that reappears cannot silently win again (H1).
  if (LAZY_STATEFUL_CODECS.has(module)) return stateful().decodeStateful(buf, module);
  const table = lookup(SINGLE_BYTE_TABLES, module);
  if (table !== undefined) return decodeSingleByte(buf, table);
  if (module === 'utf_8') return decodeUtf8(buf);
  if (module === 'utf_8_sig') {
    const bom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
    return decodeUtf8(bom ? buf.subarray(3) : buf);
  }
  if (module === 'utf_16' || module === 'utf_16_le' || module === 'utf_16_be') return decodeUtf16(buf, module);
  if (module === 'utf_32' || module === 'utf_32_le' || module === 'utf_32_be') return decodeUtf32(buf, module);
  if (LAZY_CJK_CODECS.has(module)) return cjk().decodeCjk(buf, module);
  if (LAZY_BYTE_CODECS.has(module)) return byteCodecs().decodeByteCodec(buf, module);
  return decodeUtf8(buf);
}

function decodeSingleByte(buf: Uint8Array, table: { high: string; low?: string }): string {
  const units = Uint16Array.from({ length: 256 }, (_, b) => {
    if (b < 0x80) return table.low === undefined ? b : table.low.charCodeAt(b);
    return table.high.charCodeAt(b - 0x80);
  });
  // Unit by unit into one buffer: a string that grows by a character keeps every step of its way.
  const out = Buffer.allocUnsafe(buf.length * 2);
  for (let k = 0; k < buf.length; k += 1) out.writeUInt16LE(units[buf[k] as number] as number, k * 2);
  return out.toString('utf16le');
}

/**
 * `utf_16` consumes a BOM of either order and defaults to little-endian without one;
 * `utf_16_le`/`utf_16_be` keep a BOM as U+FEFF. A lone surrogate is one U+FFFD per unit and
 * an odd trailing byte one U+FFFD, which is the WHATWG policy too (measured on the table).
 */
function decodeUtf16(buf: Uint8Array, module: string): string {
  let label = module === 'utf_16_be' ? 'utf-16be' : 'utf-16le';
  if (module === 'utf_16' && buf.length >= 2) {
    if (buf[0] === 0xff && buf[1] === 0xfe) buf = buf.subarray(2);
    else if (buf[0] === 0xfe && buf[1] === 0xff) {
      label = 'utf-16be';
      buf = buf.subarray(2);
    }
  }
  return new TextDecoder(label, { fatal: false, ignoreBOM: true }).decode(buf);
}

/** `utf_32` as CPython decodes it: BOM as for utf_16, a bad unit or a short tail one U+FFFD. */
function decodeUtf32(buf: Uint8Array, module: string): string {
  let big = module === 'utf_32_be';
  if (module === 'utf_32' && buf.length >= 4) {
    if (buf[0] === 0xff && buf[1] === 0xfe && buf[2] === 0 && buf[3] === 0) buf = buf.subarray(4);
    else if (buf[0] === 0 && buf[1] === 0 && buf[2] === 0xfe && buf[3] === 0xff) {
      big = true;
      buf = buf.subarray(4);
    }
  }
  let out = '';
  let i = 0;
  for (; i + 4 <= buf.length; i += 4) {
    const cp = big
      ? ((buf[i] as number) << 24) + ((buf[i + 1] as number) << 16) + ((buf[i + 2] as number) << 8) + (buf[i + 3] as number)
      : ((buf[i + 3] as number) << 24) + ((buf[i + 2] as number) << 16) + ((buf[i + 1] as number) << 8) + (buf[i] as number);
    out += cp > 0x10ffff || cp < 0 || (cp >= 0xd800 && cp <= 0xdfff) ? '�' : String.fromCodePoint(cp);
  }
  if (i < buf.length) out += '�';
  return out;
}

/**
 * `except OSError`: a rejection the FILESYSTEM produced, or the `OSError` this reader raised
 * itself. A Node `fs` error carries a numeric `errno` and the `syscall` it came from; a
 * `zlib` error carries an `errno` (-3, `Z_DATA_ERROR`) but no syscall, and Node's own
 * `ERR_INVALID_ARG_VALUE` / `ERR_STRING_TOO_LONG` carry a string `code` and nothing else.
 * Until job43 G2 any Error with a string `code` passed here, so a corrupt deflate stream in a
 * rels part was swallowed as "no relationships" where the reference lets `zlib.error` escape.
 */
export function isOsError(err: unknown): err is NodeJS.ErrnoException {
  // `bz2` refuses a bad stream with a plain `OSError`, so this is one.
  if (err instanceof PyOSError || (err instanceof Error && err.name === 'OSError')) return true;
  const e = err as NodeJS.ErrnoException;
  return err instanceof Error && typeof e.errno === 'number' && typeof e.syscall === 'string';
}

export interface Stat {
  exists: boolean;
  isDir: boolean;
  /** Neither a file nor a directory: a pipe, a socket, a device. */
  isOther: boolean;
  size: number;
}

/** `Path.is_dir()`/`exists()`/`stat().st_size`, with pathlib's tolerance for a dead link. */
export function statPath(path: string): Stat {
  try {
    const st = statSync(pyPathStr(path));
    return { exists: true, isDir: st.isDirectory(), isOther: !st.isFile() && !st.isDirectory(), size: st.size };
  } catch (err) {
    if (isOsError(err) && ['ENOENT', 'ENOTDIR', 'EBADF', 'ELOOP'].includes(err.code ?? '')) {
      return { exists: false, isDir: false, isOther: false, size: 0 };
    }
    // `Path('a\x00b').exists()` is False: `os.stat` raises `ValueError("embedded null
    // byte")` and pathlib's `exists`/`is_dir` catch it. Node refuses the same string with
    // `ERR_INVALID_ARG_VALUE` before any syscall, and until job43 G2 that reached the wire as
    // a fabricated `[Errno 0] ERR_INVALID_ARG_VALUE` where the reference says `no such file`.
    if (err instanceof Error && (err as NodeJS.ErrnoException).code === 'ERR_INVALID_ARG_VALUE') {
      return { exists: false, isDir: false, isOther: false, size: 0 };
    }
    throw err;
  }
}

/**
 * `handle.read(n)`: at most `n` bytes from the front of the file, never the whole file.
 *
 * The count is what `read(2)` RETURNS, never `st_size`: a device or procfs file reports
 * 0 bytes and still answers a read. Measured (job43 F3): `/dev/zero` was `an empty file
 * (0 bytes)` here while the reference read 4096 zero bytes and named `not a recognised
 * container`. The buffer grows a chunk at a time so a 12-byte file does not allocate the
 * 16 MiB `extract_text` may ask for.
 */
export function readPrefix(path: string, n: number): Buffer {
  const fd = openSync(pyPathStr(path), 'r');
  try {
    const chunks: Buffer[] = [];
    let total = 0;
    while (total < n) {
      const chunk = Buffer.allocUnsafe(Math.min(n - total, 1 << 20));
      const got = readSync(fd, chunk, 0, chunk.length, total);
      if (got === 0) break;
      chunks.push(chunk.subarray(0, got));
      total += got;
    }
    return chunks.length === 1 ? chunks[0]! : Buffer.concat(chunks, total);
  } finally {
    closeSync(fd);
  }
}


// -------------------------------------------------------------------------------- zip

/** `zipfile.BadZipFile`. Not a `DocumentReadError`: the reference lets it through too. */
export class BadZipFile extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BadZipFile';
  }
}

interface ZipEntry {
  filename: string;
  /** `ZipInfo.orig_filename`: the name as the central directory decodes it, before the NUL cut. */
  origFilename: string;
  method: number;
  flags: number;
  crc: number;
  compressedSize: number;
  fileSize: number;
  headerOffset: number;
  /** `ZipInfo._end_offset`: where the next local header, or the central directory, starts. */
  endOffset: number;
}

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

export function crc32(buf: Uint8Array): number {
  let crc = -1;
  for (const b of buf) crc = (CRC_TABLE[(crc ^ b) & 0xff] as number) ^ (crc >>> 8);
  return (crc ^ -1) >>> 0;
}

// IBM code page 437, the name encoding a zip uses when its UTF-8 flag (bit 11) is clear.
const CP437_HIGH =
  'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\xa0';

/**
 * A member name as `zipfile` decodes it: strict UTF-8 under flag bit 11 (`UnicodeDecodeError`,
 * `PyUnicodeDecodeError` here, when it is not), code page 437 otherwise.
 */
function decodeZipName(raw: Uint8Array, flags: number): string {
  if (flags & 0x800) return pyDecodeUtf8(raw);
  let out = '';
  for (const b of raw) out += b < 0x80 ? String.fromCharCode(b) : CP437_HIGH[b - 0x80];
  return out;
}

/**
 * A central-directory member name flagged UTF-8 (bit 11) that is not UTF-8 (G8 DZ3, ruled
 * "neither" by the owner on 2026-12-10, landed in J98-2). `zipfile` raises `UnicodeDecodeError`
 * out of `ZipFile()` for it, which escaped `sniff` and `extract` on Python, and this reader
 * decoded the name with U+FFFD and read the package on Node; both now stop at the archive and
 * `docread.ts` words the refusal (`nameNotUtf8`). `raw` is the name's bytes, for the sentence.
 */
export class ZipNameNotUtf8 extends Error {
  constructor(readonly raw: Uint8Array) {
    super(`a member name flagged UTF-8 is not UTF-8: ${bytesRepr(raw)}`);
    this.name = 'ZipNameNotUtf8';
  }
}


/**
 * `ZipFile.getinfo`'s `KeyError` for a member the archive does not hold, as a `RangeError` whose
 * message is the KeyError's `str` (J103-A4, J102-A U5): `repr` of the sentence, so it is quoted
 * (`"There is no item named 'nope' in the archive"`), as the Python half restates it. Until
 * J103-A4 Node's sentence was bare.
 */
function missingItem(name: string): RangeError {
  return new RangeError(pyRepr(`There is no item named ${pyRepr(name)} in the archive`));
}

const EOCD_SIG = 0x06054b50;
const ZIP64_LOCATOR_SIG = 0x07064b50;
const ZIP64_EOCD_SIG = 0x06064b50;

interface EndRecord {
  sizeCd: number;
  offsetCd: number;
  location: number;
}

/** `zipfile._EndRecData` with `_EndRecData64`, check for check, in CPython 3.12's order. */
function endRecord(data: Buffer): EndRecord {
  const n = data.length;
  let at = -1;
  if (n >= 22 && data.readUInt32LE(n - 22) === EOCD_SIG && data.readUInt16LE(n - 2) === 0) {
    at = n - 22;
  } else if (n >= 22) {
    // `rfind` in the last `ZIP_MAX_COMMENT + 22` bytes: the LAST signature, and a record
    // cut short behind it is no record at all.
    const start = Math.max(n - 0xffff - 22, 0);
    for (let i = n - 4; i >= start; i -= 1) {
      if (data.readUInt32LE(i) === EOCD_SIG) {
        if (i + 22 <= n) at = i;
        break;
      }
    }
  }
  if (at < 0) throw new BadZipFile('File is not a zip file');
  const plain = { sizeCd: data.readUInt32LE(at + 12), offsetCd: data.readUInt32LE(at + 16), location: at };
  let offset = at - 20;
  if (offset < 0 || data.readUInt32LE(offset) !== ZIP64_LOCATOR_SIG) return plain;
  if (data.readUInt32LE(offset + 4) !== 0 || data.readUInt32LE(offset + 16) > 1) {
    throw new BadZipFile('zipfiles that span multiple disks are not supported');
  }
  const relative = data.readBigUInt64LE(offset + 8);
  offset -= 56;
  if (relative > BigInt(offset)) throw new BadZipFile('Corrupt zip64 end of central directory locator');
  let record = Number(relative);
  let extra = offset - record;
  // Not at the offset the locator states: data was prepended, so it sits before the locator.
  if (data.readUInt32LE(record) !== ZIP64_EOCD_SIG && record !== offset) {
    record = offset;
    extra = 0;
  }
  if (data.readUInt32LE(record) !== ZIP64_EOCD_SIG) {
    throw new BadZipFile('Zip64 end of central directory record not found');
  }
  const size = data.readBigUInt64LE(record + 4);
  const sizeCd = data.readBigUInt64LE(record + 40);
  const offsetCd = data.readBigUInt64LE(record + 48);
  if (offsetCd + sizeCd !== relative || size + 12n !== BigInt(56 + extra)) {
    throw new BadZipFile('Corrupt zip64 end of central directory record');
  }
  return { sizeCd: Number(sizeCd), offsetCd: Number(offsetCd), location: offset - extra };
}

interface ZipSizes {
  filename: string;
  fileSize: number;
  compressedSize: number;
  headerOffset: number;
  /** The central `file_size` is its 64-bit sentinel, which only a zip64 field can have set. */
  wide?: boolean;
}

/** `_sanitize_filename` on POSIX: the name ends at its first NUL. */
function cutAtNul(name: string): string {
  const nul = name.indexOf('\0');
  return nul >= 0 ? name.slice(0, nul) : name;
}

/** `ZipInfo._decodeExtra`: the zip64 sizes and the Unicode path; `info` is rewritten in place. */
function decodeExtra(extra: Buffer, rawName: Buffer, info: ZipSizes): void {
  for (let at = 0; at + 4 <= extra.length; ) {
    const type = extra.readUInt16LE(at);
    const length = extra.readUInt16LE(at + 2);
    if (at + 4 + length > extra.length) {
      throw new BadZipFile(`Corrupt extra field ${type.toString(16).padStart(4, '0')} (size=${length})`);
    }
    let field = extra.subarray(at + 4, at + 4 + length);
    if (type === 0x0001) {
      const next = (what: string): number => {
        if (field.length < 8) throw new BadZipFile(`Corrupt zip64 extra field. ${what} not found.`);
        const value = field.readBigUInt64LE(0);
        field = field.subarray(8);
        // Past 2^53 a `Number` rounds, and the message that prints it rounds the same way on
        // the Python half (`_js_str`).
        if (what === 'File size') info.wide = value === 0xffffffffffffffffn;
        return Number(value);
      };
      if (info.fileSize === 0xffffffff || info.wide) info.fileSize = next('File size');
      if (info.compressedSize === 0xffffffff) info.compressedSize = next('Compress size');
      if (info.headerOffset === 0xffffffff) info.headerOffset = next('Header offset');
    } else if (type === 0x7075) {
      if (field.length < 5) throw new BadZipFile('Corrupt unicode path extra field (0x7075)');
      if (field[0] === 1 && field.readUInt32LE(1) === crc32(rawName)) {
        let name: string;
        try {
          name = pyDecodeUtf8(field.subarray(5));
        } catch {
          throw new BadZipFile('Corrupt unicode path extra field (0x7075): invalid utf-8 bytes');
        }
        if (name !== '') info.filename = cutAtNul(name);
      }
    }
    at += 4 + length;
  }
}

/** A library exception `docread.ts` lets through, under the name CPython gives it. */
function pyError(name: string, message: string): Error {
  const error = new Error(message);
  error.name = name;
  return error;
}

/** `zipfile.ZipFile` read-only: the central directory, and `read(name)` with a CRC check. */
export class ZipReader {
  private readonly byName = new Map<string, ZipEntry>();
  private made = 0;

  private constructor(
    private readonly data: Buffer,
    private readonly entries: readonly ZipEntry[],
    private readonly concat: number,
  ) {
    for (const entry of entries) this.byName.set(entry.filename, entry);
  }

  static open(path: string): ZipReader {
    return ZipReader.from(readFileSync(pyPathStr(path)));
  }

  /**
   * `ZipFile.close()` (J96-P): the hand-written reader opened every zip in a `with` block. Nothing
   * to release here (the archive is one `readFileSync`); the Python half closes the file the
   * `ZipFile` holds, so a handle no longer waits for the reader to be collected.
   */
  close(): void {
    // A Buffer, not a file descriptor: nothing is open.
  }

  /**
   * What `read(name)` threw `err` over that it cannot do, `compression method 9` or a flag's feature;
   * undefined for an encrypted member. Python's `zipfile` raises a `NotImplementedError` that carries
   * no method, so its half asks the directory.
   */
  methodOf(name: string, err: unknown): string | undefined {
    void name;
    if (!(err instanceof ZipMemberUnreadable) || err.method === undefined) return undefined;
    return err.feature ?? `compression method ${err.method}`;
  }

  /** `ZipFile._RealGetContents`: the directory is `size_cd` bytes, whatever the entry count says. */
  static from(data: Buffer): ZipReader {
    const { sizeCd, offsetCd, location } = endRecord(data);
    const concat = location - sizeCd - offsetCd;
    const startDir = offsetCd + concat;
    if (startDir < 0) throw new BadZipFile('Bad offset for central directory');
    const directory = data.subarray(startDir, startDir + sizeCd);
    const entries: ZipEntry[] = [];
    let pos = 0;
    for (let total = 0; total < sizeCd; ) {
      if (pos + 46 > directory.length) throw new BadZipFile('Truncated central directory');
      const head = directory.subarray(pos, pos + 46);
      if (head.readUInt32LE(0) !== 0x02014b50) throw new BadZipFile('Bad magic number for central directory');
      const flags = head.readUInt16LE(8);
      const nameLen = head.readUInt16LE(28);
      const extraLen = head.readUInt16LE(30);
      const commentLen = head.readUInt16LE(32);
      const extraAt = pos + 46 + nameLen;
      const rawName = directory.subarray(pos + 46, extraAt);
      let origFilename: string;
      try {
        origFilename = decodeZipName(rawName, flags);
      } catch (err) {
        if (err instanceof PyUnicodeDecodeError) throw new ZipNameNotUtf8(Buffer.from(rawName));
        throw err;
      }
      const version = head[6] as number;
      if (version > 63) throw pyError('NotImplementedError', `zip file version ${(version / 10).toFixed(1)}`);
      // `_sanitize_filename` (G8 DZ2, ruled "Python" on 2026-12-10, J98-2): `ZipInfo` cuts the
      // name at its first NUL, so `xl/media/a\0b.png` is listed, looked up and counted as
      // `xl/media/a`; `orig_filename` keeps the whole name for the local-header check in `read`.
      const info: ZipSizes = {
        filename: cutAtNul(origFilename),
        compressedSize: head.readUInt32LE(20),
        fileSize: head.readUInt32LE(24),
        headerOffset: head.readUInt32LE(42),
      };
      decodeExtra(directory.subarray(extraAt, extraAt + extraLen), rawName, info);
      entries.push({
        filename: info.filename,
        origFilename,
        method: head.readUInt16LE(10),
        flags,
        crc: head.readUInt32LE(16),
        compressedSize: info.compressedSize,
        fileSize: info.fileSize,
        headerOffset: info.headerOffset,
        endOffset: startDir,
      });
      const step = 46 + nameLen + extraLen + commentLen;
      pos += step;
      total += step;
    }
    // `reversed(sorted(filelist, key=header_offset))`: two entries at one offset leave the
    // first of them ending where it starts, which `open` only warns about.
    let end = startDir;
    for (const entry of [...entries].sort((a, b) => a.headerOffset - b.headerOffset).reverse()) {
      entry.endOffset = end;
      end = entry.headerOffset + concat;
    }
    return new ZipReader(data, entries, concat);
  }

  namelist(): string[] {
    return this.entries.map((e) => e.filename);
  }

  /** `infolist()` reduced to what `_media_index` reads: name, size, and whether it is a directory. */
  infolist(): { filename: string; fileSize: number; isDir: boolean }[] {
    return this.entries.map((e) => ({
      filename: e.filename,
      fileSize: e.fileSize,
      isDir: e.filename.endsWith('/'),
    }));
  }

  has(name: string): boolean {
    return this.byName.has(name);
  }

  /** `getinfo(name).file_size`: what the central directory DECLARES, before any inflate. */
  declaredSize(name: string): number {
    const entry = this.byName.get(name);
    if (entry === undefined) throw missingItem(name);
    return entry.fileSize;
  }

  /**
   * What all reads so far cost: the bytes a stream gave, not what of them was kept, or `RUN_ON` for one
   * that failed; and `PACKED` for each byte a decoder took, as a stream can take long and give nothing.
   */
  unpacked(): number {
    return this.made;
  }

  /** `ZipFile.read(name)`; a missing member is a `KeyError` — here `RangeError`, see `readMember`. */
  read(name: string): Buffer {
    const entry = this.byName.get(name);
    if (entry === undefined) throw missingItem(name);
    const at = entry.headerOffset + this.concat;
    const data = this.data;
    // `ZipFile.open` seeks to `header_offset`, and a NEGATIVE offset — an EOCD whose
    // central-directory offset overshoots, so `concat` is a large negative number — is
    // `fp.seek(-n)`, which the C library refuses as `OSError(EINVAL)`. The reference lets
    // that reach the model as `[Errno 22] Invalid argument`, no filename (measured, job43
    // F3, EOCD offset 0x7FFFFFF0). This port read from a `Buffer`, so the same archive
    // threw `RangeError: The value of "offset" is out of range ...` and the handler printed
    // `[Errno 0] ERR_OUT_OF_RANGE`.
    if (at < 0) throw new PyOSError(22, 'EINVAL', 'Invalid argument', null);
    // An offset past `off_t` (a zip64 extra field states 64 unsigned bits).
    if (at >= 2 ** 63) throw pyError('ValueError', "cannot fit 'int' into an offset-sized integer");
    if (at + 30 > data.length) throw new BadZipFile('Truncated file header');
    if (data.readUInt32LE(at) !== 0x04034b50) throw new BadZipFile('Bad magic number for file header');
    const nameLen = data.readUInt16LE(at + 26);
    const extraLen = data.readUInt16LE(at + 28);
    const rawName = data.subarray(at + 30, at + 30 + nameLen);
    // Flag bit 5 (patched data) and bit 6 (strong encryption): `NotImplementedError`, in that order.
    if (entry.flags & 0x20) throw new ZipMemberUnreadable(name, entry.method, 'compressed patched data (flag bit 5)');
    if (entry.flags & 0x40) throw new ZipMemberUnreadable(name, entry.method, 'strong encryption (flag bit 6)');
    // `ZipFile.open`'s local-header check (G8 DZ1, ruled "Python" by the owner on 2026-12-10,
    // landed in J98-2): the name the LOCAL header carries, decoded under the LOCAL header's own
    // flag bit 11 (strictly: a `UnicodeDecodeError` escapes, as there), must be the central
    // directory's `orig_filename`, or the member is `BadZipFile` ("is damaged" in `readMember`'s
    // words). Before the encrypted check, as `open` orders them. Until J98-2 this reader never
    // read the local name and rendered a member whose local header named another file.
    if (decodeZipName(rawName, data.readUInt16LE(at + 6)) !== entry.origFilename) {
      throw new BadZipFile(
        `File name in directory ${pyRepr(entry.origFilename)} and header ${bytesRepr(rawName)} differ.`,
      );
    }
    const start = at + 30 + rawName.length + extraLen;
    if (start + entry.compressedSize > entry.endOffset && entry.endOffset !== entry.headerOffset + this.concat) {
      throw new BadZipFile(`Overlapped entries: ${pyRepr(entry.origFilename)} (possible zip bomb)`);
    }
    // `RuntimeError("File 'x' is encrypted, password required for extraction")`, raised
    // off the central directory's flag before the data is touched. `readMember` words it.
    if (entry.flags & 0x1) throw new ZipMemberUnreadable(name);
    if (![0, 8, 12, 14].includes(entry.method)) {
      // `NotImplementedError("That compression method is not supported")` — a
      // `RuntimeError` subclass on the reference, which until review round 3 made it the
      // ENCRYPTED sentence there; `_read` now catches it first and names the method number.
      throw new ZipMemberUnreadable(name, entry.method);
    }
    const raw = data.subarray(start, start + entry.compressedSize);
    this.made += RUN_ON + (entry.method === 0 ? 0 : raw.length * PACKED);
    // Fewer bytes than declared: `ZipExtFile` reads what there is, and its next read, if the
    // member is not finished by then, finds nothing and is `EOFError`.
    const short = raw.length < entry.compressedSize;
    const cut = (): Error => pyError('EOFError', '');
    if (short && raw.length === 0) throw cut();
    const limit = entry.fileSize;
    let out: Buffer;
    let ended = false;
    let made = raw.length;
    // THE CLAMP THE REFERENCE GETS FOR FREE, review round 5 (H1). `zipfile.ZipExtFile` stops
    // at `ZipInfo.file_size` and CRCs what it produced, so on the reference a member that
    // declares 10 bytes and holds 100,000 yields 10 bytes and `Bad CRC-32`. This reader once
    // had no clamp: MEASURED, a forged central directory declaring 10 bytes over a
    // 19,600,112-byte deflate stream inflated all of it, passed the CRC (which covers the real
    // content), and `extract` rendered 400,000 rows. The output is cut at `file_size` here as
    // there, and nothing past `RUN_ON` is allocated for a smaller declaration.
    if (entry.method === 0) out = Buffer.from(raw.subarray(0, limit));
    else if (entry.method === 8) ({ out, ended, made } = inflateRaw(raw, limit, name));
    else if (entry.method === 12) ({ out, ended, made } = bunzip(raw, limit, name));
    else {
      const member = lzma().lzmaZipMember(raw, Math.max(limit, RUN_ON));
      if (member.capped) throw overrun(name, limit);
      out = Buffer.from(member.data.buffer, member.data.byteOffset, member.data.byteLength).subarray(0, limit);
      ended = member.eof;
      made = member.data.length;
    }
    if (short && !ended && out.length < limit) throw cut();
    if (crc32(out) !== entry.crc) throw new BadZipFile(`Bad CRC-32 for file ${pyRepr(name)}`);
    this.made += made - RUN_ON;
    return out;
  }
}

/**
 * `ZipFile.read`'s `RuntimeError` family: the member is encrypted (`method` undefined), or
 * (its subclass `NotImplementedError`) compressed by a method zipfile has no decompressor
 * for (`method` is the number). Not a `DocumentReadError` itself, because the reference's
 * `_read` is what words it, and the parts `_rel_targets`/`_date_formats` read swallow it
 * silently instead.
 */
export class ZipMemberUnreadable extends Error {
  constructor(
    readonly member: string,
    readonly method?: number,
    /** The flag's feature, in `zipfile`'s words, where a flag and not the method is what stops the read. */
    readonly feature?: string,
  ) {
    super(
      method === undefined
        ? `File ${pyRepr(member)} is encrypted, password required for extraction`
        : 'That compression method is not supported',
    );
    this.name = 'ZipMemberUnreadable';
  }
}

/**
 * How far a member is decoded past a smaller declared size. CPython decompresses the whole
 * stream before it cuts, so a stream damaged behind the declared bytes is `zlib.error` or
 * `OSError` there, not a bad CRC; this is the member ceiling of `docread.ts`, which keeps the
 * memory bounded.
 */
const RUN_ON = 1 << 24;
/** What a packed byte counts for: XML of 64 MiB that a writer packed but did not make smaller is still within the limit. */
const PACKED = 3;

/** A member that unpacks past both what it declares and `RUN_ON`: refused on both runtimes. */
function overrun(member: string, declared: number): BadZipFile {
  const most = Math.max(declared, RUN_ON);
  return new BadZipFile(`File ${pyRepr(member)} declares ${declared} bytes and unpacks to more than ${most}`);
}

interface Inflated {
  out: Buffer;
  /** The decompressor's `eof`: the stream's own end was read. */
  ended: boolean;
  /** The bytes the stream gave before `out` was cut. */
  made: number;
}

/**
 * `zlib.decompressobj(-15).decompress(raw)` as `zipfile` calls it, with CPython's errors.
 *
 * A stream zlib rejects is `zlib.error("Error -3 while decompressing data: invalid block
 * type")` — the number is zlib's return code and the phrase is zlib's own `msg`, which Node
 * exposes as `errno` and `message`, so the sentence is rebuilt rather than translated. A
 * stream that merely ENDS early is not an error to `decompressobj` — it hands back what it
 * has, and `ZipExtFile` then fails the CRC — so `Z_BUF_ERROR` is retried with a sync flush
 * for the same partial bytes, and the CRC check in `read` refuses them the way it does there.
 *
 * `limit` is `ZipInfo.file_size`, `ZipExtFile`'s `_left`: the output is cut there. A stream
 * past both it and `RUN_ON` is refused (`overrun`).
 */
function inflateRaw(raw: Buffer, limit: number, member: string): Inflated {
  // `ZipExtFile.MAX_N`, the most one read asks a decompressor for.
  const maxOutputLength = Math.min(Math.max(limit, RUN_ON), 0x7fffffff);
  try {
    try {
      const out = inflateRawSync(raw, { maxOutputLength });
      return { out: out.subarray(0, limit), ended: true, made: out.length };
    } catch (err) {
      const e = err as NodeJS.ErrnoException;
      if (!(err instanceof Error) || typeof e.errno !== 'number') throw err;
      if (e.code === 'Z_BUF_ERROR') {
        const out = inflateRawSync(raw, { maxOutputLength, finishFlush: zlibConstants.Z_SYNC_FLUSH });
        return { out: out.subarray(0, limit), ended: false, made: out.length };
      }
      const out = new Error(`Error ${e.errno} while decompressing data: ${e.message}`);
      // `type(zlib.error).__name__` is `error` — the class is `zlib.error`, and `error` is what
      // the reference records for it (`tools/conformance/ref/docread_ref.py`, `_error`).
      out.name = 'error';
      throw out;
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ERR_BUFFER_TOO_LARGE') throw err;
    throw overrun(member, limit);
  }
}

/**
 * A method 12 member as `zipfile` reads it: the first bzip2 stream only. A stream cut short gives
 * the blocks before the cut and the CRC check refuses them; output past `limit` and `RUN_ON` is
 * refused here, as `inflateRaw` does.
 */
function bunzip(raw: Buffer, limit: number, member: string): Inflated {
  const { Bz2OutputLimit, bz2DecompressStream } = bz2();
  try {
    const { data, eof } = bz2DecompressStream(raw, Math.max(limit, RUN_ON));
    return { out: Buffer.from(data.buffer, data.byteOffset, data.byteLength).subarray(0, limit), ended: eof, made: data.length };
  } catch (err) {
    if (!(err instanceof Bz2OutputLimit)) throw err;
  }
  throw overrun(member, limit);
}

/** `zipfile.BadZipFile` off the CRC, `zlib.error` off the deflate stream, `lzma.LZMAError` or `bz2`'s `OSError`. */
export function isDamagedMember(err: unknown): err is Error {
  if (err instanceof BadZipFile) return true;
  if (!(err instanceof Error)) return false;
  // `bz2` has no class of its own; its sentence tells it from a refusal of the file system.
  return err.name === 'error' || err.name === 'LZMAError' || (err.name === 'OSError' && err.message === 'Invalid data stream');
}

/**
 * `_UNREADABLE_OPTIONAL`: why a tolerant read of `.rels` or `styles.xml` yields nothing
 * rather than raising — malformed, absent, unreadable, encrypted or unsupported-method
 * (`RuntimeError`), a lying checksum (`BadZipFile`) or a broken deflate stream (`zlib.error`).
 *
 * The list is a CLASS list naming the reference's classes, `lzma.LZMAError` among the damaged
 * ones (J105-PT106): a corrupt lzma stream costs the optional member and no more.
 */
export function isUnreadableOptional(err: unknown): boolean {
  return (
    err instanceof XmlParseError ||
    // J103-AY (J103-AR M3): an optional part in an encoding this reader does not read costs what
    // a broken one costs (an omission or a date format), on both packages.
    err instanceof XmlEncodingError ||
    err instanceof RangeError ||
    isOsError(err) ||
    err instanceof ZipMemberUnreadable ||
    isDamagedMember(err)
  );
}

// -------------------------------------------------------------------------------- xml

/** `xml.etree.ElementTree.ParseError`. Not a `DocumentReadError`: the reference lets it through. */
export class XmlParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'XmlParseError';
  }
}

const NO_CHILDREN: XmlElement[] = [];
const NO_ATTRS: Map<string, string> = new Map();

function addChild(parent: XmlElement, child: XmlElement): void {
  if (parent.children === NO_CHILDREN) parent.children = [child];
  else parent.children.push(child);
}

/**
 * What the names of an element mean: the expanded names already made under it (one string for all
 * elements of one name), and the bindings its own `xmlns` attributes replaced.
 */
interface NameScope {
  names: Map<string, string>;
  replaced: [string, string | undefined][];
}

/** An element the way ET exposes one: expanded `{ns}tag`, attributes, `.text`, children. */
export class XmlElement {
  text = '';
  /** One shared list until the first child is added ({@link addChild}): most elements have none. */
  children: XmlElement[] = NO_CHILDREN;
  constructor(
    public readonly tag: string,
    public readonly attrs: Map<string, string>,
  ) {}

  get(name: string): string | undefined {
    return this.attrs.get(name);
  }

  /** `Element.find(tag)`: the first DIRECT child with that tag. */
  find(tag: string): XmlElement | undefined {
    return this.children.find((c) => c.tag === tag);
  }

  /**
   * `find` under a name of its own (J96-4): crabpot reads `.find(x)` as `Array.prototype.find`,
   * so `docread.ts` calls this one.
   */
  first(tag: string): XmlElement | undefined {
    return this.find(tag);
  }

  /**
   * `Element.iter(tag)`: this element and every descendant, document order.
   *
   * An explicit stack, never `yield*` (G8 DX2, ruled "Python" by the owner on 2026-12-10, landed
   * in J98-2): a generator per level threw `RangeError: Maximum call stack size exceeded` out of
   * `extract` near 5,000 levels, where ET's `iter` walks any depth. Measured since: 1,000,000
   * levels read on both runtimes.
   */
  *iter(tag?: string): IterableIterator<XmlElement> {
    const stack: XmlElement[] = [this];
    while (stack.length > 0) {
      const node = stack.pop() as XmlElement;
      if (tag === undefined || node.tag === tag) yield node;
      for (let k = node.children.length - 1; k >= 0; k -= 1) stack.push(node.children[k] as XmlElement);
    }
  }
}

const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const XMLNS_NS = 'http://www.w3.org/2000/xmlns/';
/** The non-ASCII part of a table's ranges, as the body of a character class (literal characters). */
function classBody(ranges: readonly number[]): string {
  let out = '';
  for (let i = 0; i < ranges.length; i += 2) {
    const last = ranges[i + 1] as number;
    if (last < 128) continue;
    out += `${String.fromCodePoint(Math.max(ranges[i] as number, 128))}-${String.fromCodePoint(last)}`;
  }
  return out;
}

// `\p{L}\p{Nl}` to start a name, and those with `\p{Mn}\p{Mc}\p{Nd}\p{Pc}` after, from Unicode 15.0.
const XML_NAME_START = classBody(LETTERS) + classBody(LETTER_NUMBERS);
const XML_NAME_CHARS = `-.:A-Za-z0-9_\\u00b7${XML_NAME_START}${classBody(MARKS)}${classBody(DIGITS)}${classBody(CONNECTORS)}`;
const XML_NAME = new RegExp(`[:A-Za-z_${XML_NAME_START}][${XML_NAME_CHARS}]*`, 'uy');
/** An enumeration's `Nmtoken`: name characters, any of them first. */
const XML_NMTOKEN = new RegExp(`[${XML_NAME_CHARS}]+`, 'uy');

const XML_NAME_START_AT = new RegExp(`[A-Za-z_${XML_NAME_START}]`, 'uy');

/** Whether a name's colon, if it has one, is its only one and stands between two names. */
function isQualifiedName(name: string): boolean {
  const colon = name.indexOf(':');
  if (colon < 0) return true;
  if (colon === 0 || name.indexOf(':', colon + 1) >= 0) return false;
  XML_NAME_START_AT.lastIndex = colon + 1;
  return XML_NAME_START_AT.test(name);
}

/** Expat's words against a namespace declaration (`addBinding`), or `null`: `prefix` is `''` for the default one. */
function bindingFault(prefix: string, uri: string): string | null {
  if (uri === '' && prefix !== '') return 'must not undeclare prefix';
  if (prefix === 'xmlns') return 'reserved prefix (xmlns) must not be declared or undeclared';
  // The character ElementTree has expat put after a namespace name.
  if (uri.includes('}')) return 'syntax error';
  if (prefix === 'xml' && uri !== XML_NS) return 'reserved prefix (xml) must not be undeclared or bound to another namespace name';
  if ((prefix !== 'xml' && uri === XML_NS) || uri === XMLNS_NS) return 'prefix must not be bound to one of the reserved namespace names';
  return null;
}

const XML_ENTITIES = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
]);

/** XML 1.0 `Char`: what a character reference may name. `&#0;` and a surrogate may not. */
function isXmlChar(cp: number): boolean {
  return (
    cp === 0x9 ||
    cp === 0xa ||
    cp === 0xd ||
    (cp >= 0x20 && cp <= 0xd7ff) ||
    (cp >= 0xe000 && cp <= 0xfffd) ||
    (cp >= 0x10000 && cp <= 0x10ffff)
  );
}

/**
 * A declared encoding this reader does not read (`unknown encoding: <label>`, the label lower
 * case). Not an `XmlParseError`: `parsePart` words it as its own refusal, naming the label, and an
 * optional part costs what a broken one costs (J103-AY, J103-AR M3; until then it escaped from
 * `extract` as a bare `LookupError` here and a `LookupError` or `ValueError` on the reference).
 */
export class XmlEncodingError extends Error {
  constructor(encoding: string) {
    super(`unknown encoding: ${encoding}`);
    this.name = 'LookupError';
  }
}

/**
 * How the bytes of an XML part map onto the characters `decodeXmlSource` answers, for expat's
 * DIRECT byte count (`parseXml`'s amplification guard): `unit` bytes a UTF-16 code unit (1 for a
 * single-byte codec, 2 for UTF-16), or 0 for UTF-8 (the characters' own UTF-8 length), and the
 * byte-order mark's bytes.
 */
interface XmlWidth {
  unit: number;
  bom: number;
  /**
   * Whether expat converts the document to its internal UTF-8 as it reads (J103-A4, J102-A U6
   * (e)): any encoding but its own `UTF-8` and `US-ASCII` (UTF-16, ISO-8859-1, and every name
   * it hands Python's unknown-encoding handler, `utf8` and `ascii` included); a label the Python
   * half decodes itself (`XML_CJK_CODECS`) reaches expat as UTF-8.
   */
  converted: boolean;
}

/**
 * Expat's default-handler chunk (J103-A4, J102-A U6 (e)), for a document expat converts
 * (`XmlWidth.converted`): a markup-declaration literal of the internal subset that no handler
 * takes (an entity value, general or parameter, a duplicate one too; an `ATTLIST` default; an
 * `ENTITY` / `NOTATION` system literal; not the `DOCTYPE`'s own) is handed to `_elementtree`'s
 * default handler in pieces of at most 1,024 bytes of whole UTF-8 characters, from its opening
 * quote, and a piece of two bytes or more that starts with `&` is taken for an entity reference
 * and refused "undefined entity" with the piece's first 100 bytes. `literal` is the literal's
 * text with its quotes, as the document spells it (a CR of a CRLF counted). Measured against
 * expat 2.6.3 / CPython 3.12.13: refused at `&` 1,024 and 2,048 bytes into the literal.
 */
function expatChunkCheck(literal: string): void {
  const pieces: [number, number][] = [];
  let from = 0;
  let size = 0;
  let k = 0;
  for (const ch of literal) {
    const len = utf8Length(ch);
    if (size + len > 1024) {
      pieces.push([from, k]);
      from = k;
      size = 0;
    }
    size += len;
    k += ch.length;
  }
  pieces.push([from, k]);
  for (const [lo, hi] of pieces) {
    if (literal[lo] !== '&' || utf8Length(literal.slice(lo, hi)) < 2) continue;
    const head = Buffer.from(literal.slice(lo, hi), 'utf8').subarray(0, 100).toString('utf8');
    throw new XmlParseError(`undefined entity ${head}`);
  }
}

/**
 * Expat's billion-laughs guard (`XML_SetBillionLaughsAttackProtection*`, expat >= 2.4; CPython
 * 3.12.13 ships 2.6.3), with its defaults: a document is refused once the bytes it has read
 * DIRECTLY plus the bytes its entities expanded INDIRECTLY reach `AMPLIFICATION_THRESHOLD` AND
 * that total over the direct bytes exceeds `AMPLIFICATION_FACTOR` (a C `float` division).
 */
const AMPLIFICATION_THRESHOLD = 8 * 1024 * 1024;
const AMPLIFICATION_FACTOR = 100;

/** The labels, lower case and `_` as `-`, under which a table is declared. */
const labelled = <T>(value: T, labels: string): [string, T][] => labels.split(' ').map((label) => [label, value]);

/** What reads the two bytes a codec has no character for: its text and how many of them, or null. */
type SecondReader = (lead: number, trail: number) => [string, number] | null;

/** The two bytes under another codec of CPython. */
const secondCodec =
  (codec: string): SecondReader =>
  (lead, trail) => {
    const text = decodeCharset(Uint8Array.of(lead, trail), codec);
    return text.includes('\ufffd') ? null : [text, 2];
  };

/** Windows writes the euro sign as the byte 80 where its code page has no other. */
const euroByte: SecondReader = (lead) => (lead === 0x80 ? ['\u20ac', 1] : null);

/** The rows NEC and IBM added to JIS X 0208 (circled digits, `\u3231`), which `cp932` has and `euc_jp` not. */
const vendorRows: SecondReader = (lead, trail) => {
  if (lead < 0xa1 || lead > 0xfe || trail < 0xa1 || trail > 0xfe) return null;
  const row = lead - 0xa1;
  const cell = trail - 0xa1;
  const high = (row >> 1) + (row < 62 ? 0x81 : 0xc1);
  return secondCodec('cp932')(high, row % 2 === 1 ? cell + 0x9f : cell + (cell < 63 ? 0x40 : 0x41));
};

/**
 * The East Asian encodings an XML declaration may name: the codec of CPython that reads the part,
 * and what reads a character that codec does not have but documents under the label do. The Python
 * half has the same table (`_DOC_CJK_CODECS` in adapters.py): expat reads no multi-byte encoding,
 * so both packages decode the part before it is parsed, with the tables a mail is read with.
 * `cp949` is `euc_kr` with the syllables Windows added, under the same label.
 */
const XML_CJK_CODECS: ReadonlyMap<string, readonly [string, SecondReader?]> = new Map([
  ...labelled<readonly [string, SecondReader?]>(['cp932'], 'shift-jis sjis x-sjis csshiftjis ms932 windows-31j'),
  ...labelled<readonly [string, SecondReader?]>(['euc_jp', vendorRows], 'cseucpkdfmtjapanese euc-jp x-euc-jp'),
  ...labelled<readonly [string, SecondReader?]>(
    ['gb18030', euroByte],
    'chinese csgb2312 csiso58gb231280 gb2312 gbk iso-ir-58 x-gbk gb18030',
  ),
  ...labelled<readonly [string, SecondReader?]>(['cp950', secondCodec('big5hkscs')], 'big5 cn-big5 csbig5 x-x-big5'),
  ...labelled<readonly [string, SecondReader?]>(['big5hkscs', secondCodec('cp950')], 'big5-hkscs'),
  ...labelled<readonly [string, SecondReader?]>(
    ['cp949'],
    'cseuckr csksc56011987 euc-kr iso-ir-149 korean ks-c-5601-1987 ks-c-5601-1989 ksc5601 ksc-5601 windows-949',
  ),
]);

/** The characters of a part declared in an East Asian encoding, or `XmlParseError`. */
function decodeXmlCjk(bytes: Uint8Array, codec: string, second?: SecondReader): string {
  const miss = (at: number): [string, number] => {
    const read = second === undefined || at + 1 >= bytes.length ? null : second(bytes[at] as number, bytes[at + 1] as number);
    if (read === null) throw new XmlParseError('not well-formed (invalid token)');
    return read;
  };
  const text = codec === 'cp950' ? byteCodecs().decodeByteCodec(bytes, codec, miss) : cjk().decodeCjk(bytes, codec, miss);
  // Four bytes that are no character, which `cp932` maps to a control or its private use area.
  if (codec === 'cp932' && /[\u0080\uf8f0-\uf8f3]/.test(text)) throw new XmlParseError('not well-formed (invalid token)');
  return text;
}

/** `cp874`, the bytes 80 to 9F it leaves undefined read as the control characters they are elsewhere. */
function decodeXmlThai(bytes: Uint8Array): string {
  const high = (SINGLE_BYTE_TABLES.cp874 as { high: string }).high;
  const units = Uint16Array.from({ length: 256 }, (_, byte) => {
    const unit = byte < 0x80 ? byte : high.charCodeAt(byte - 0x80);
    return unit === 0xfffd && byte < 0xa0 ? byte : unit;
  });
  return mappedUnits(bytes, units);
}

// `<?xml version="1.0" encoding="..." standalone="..."?>` — the three in that order, or
// expat's "XML declaration not well-formed".
//
// The version is any run of expat's pseudo-attribute characters, empty included (G8 DX7, ruled
// "Python" by the owner on 2026-12-10, landed in J98-2): `version="2.0"`, `"1"`, `""` are read, as
// expat reads them; until J98-2 only `1.x` was, and the rest refused as not well-formed.
const XML_DECL =
  /^<\?xml[ \t\r\n]+version[ \t\r\n]*=[ \t\r\n]*(["'])[A-Za-z0-9._-]*\1(?:[ \t\r\n]+encoding[ \t\r\n]*=[ \t\r\n]*(["'])([A-Za-z][A-Za-z0-9._-]*)\2)?(?:[ \t\r\n]+standalone[ \t\r\n]*=[ \t\r\n]*(["'])(?:yes|no)\4)?[ \t\r\n]*\?>/;

/**
 * The bytes of an XML part as the characters expat hands ET.
 *
 * A byte-order mark decides first (UTF-8's is dropped, UTF-16's picks the byte order); then
 * the declaration's `encoding`; then UTF-8. The property, measured against `ET.fromstring`
 * (job43 G2): UTF-8 is STRICT — `<a>caf\xe9</a>` with no declaration is "not well-formed
 * (invalid token)", where until G2 this port decoded it lossily to `caf�` and read a
 * row the reference refuses; `encoding="ISO-8859-1"` over the same byte reads `café`, and
 * over `\xc3\xa9` reads `Ã©`, because a declaration is obeyed and not sniffed past;
 * `US-ASCII` refuses any byte over 0x7f; a name no codec answers to is `LookupError`.
 * Every other name is read with CPython's own tables, or is one refusal. No answer here is the
 * runtime's own table: its `TextDecoder` is asked for UTF-8 and UTF-16 alone, which have none.
 */
function decodeXmlSource(data: Uint8Array, width: XmlWidth = { unit: 0, bom: 0, converted: false }): string {
  let bytes = data;
  width.unit = 1;
  width.bom = 0;
  width.converted = true;
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    bytes = bytes.subarray(3);
    width.bom = 3;
  }
  // A UTF-16 byte-order mark, or expat's BOM-less detection off the first `<`: `3C 00` is
  // little-endian, `00 3C` big-endian.
  const bom = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff);
  const bare16 = (bytes[0] === 0x3c && bytes[1] === 0x00) || (bytes[0] === 0x00 && bytes[1] === 0x3c);
  if (bom || bare16) {
    const order = bytes[0] === 0xff || bytes[0] === 0x3c ? 'utf-16le' : 'utf-16be';
    width.unit = 2;
    if (bom) width.bom = 2;
    try {
      return new TextDecoder(order, { fatal: true, ignoreBOM: !bom }).decode(bytes);
    } catch {
      throw new XmlParseError('not well-formed (invalid token)');
    }
  }
  const all = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length);
  let encoding: string | null = null;
  if (/^<\?xml[ \t\r\n?]/.test(all.toString('latin1', 0, 6))) {
    // The whole declaration, however long: it ends at its first `?>`, which no value may hold.
    const end = all.indexOf('?>');
    const m = XML_DECL.exec(all.toString('latin1', 0, end < 0 ? all.length : end + 2));
    if (!m) throw new XmlParseError('XML declaration not well-formed');
    encoding = m[3] === undefined ? null : m[3].toLowerCase();
  }
  // EXPAT'S OWN NAMES (case-insensitive, as written): read by expat itself on the reference.
  if (encoding === null || encoding === 'utf-8') return strictUtf8(bytes, width, false);
  if (encoding === 'us-ascii') {
    width.converted = false;
    for (const b of bytes) if (b >= 0x80) throw new XmlParseError('not well-formed (invalid token)');
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length).toString('latin1');
  }
  if (encoding === 'iso-8859-1') return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length).toString('latin1');
  if (encoding === 'utf-16' || encoding === 'utf-16le' || encoding === 'utf-16be') {
    width.unit = 2;
    // No BOM: expat assumes the little-endian order for `UTF-16` (measured on the reference).
    try {
      return new TextDecoder(encoding === 'utf-16be' ? 'utf-16be' : 'utf-16le', { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      throw new XmlParseError('not well-formed (invalid token)');
    }
  }
  // Every other name is decoded before expat on the reference (`_doc_xml_as_port_reads`), which
  // then reads UTF-8 characters, except a byte map expat converts itself (below): one rule on
  // both packages (#316 J103-AY, J103-AR M3).
  width.converted = false;
  width.unit = 0;
  const name = encoding.replace(/_/g, '-');
  const eastAsian = XML_CJK_CODECS.get(name);
  if (eastAsian !== undefined) return decodeXmlCjk(bytes, ...eastAsian);
  if (name === 'windows-874' || name === 'dos-874' || name === 'iso885911') return decodeXmlThai(bytes);
  // Otherwise CPython 3.12's registry names the codec (`pyCodecModule`, the frozen one the
  // reference resolves through too), and pyexpat's rule decides: a byte map expat accepts is read
  // through that map (a byte it has no character for is not well-formed), UTF-8 under any of its
  // names is UTF-8, and everything else (a name no codec answers to, a multi-byte, stateful or
  // transform codec, a map expat refuses) is one refusal, `XmlEncodingError`.
  const module = pyCodecModule(encoding);
  if (module === 'utf_8' || module === 'utf_8_sig') return strictUtf8(bytes, width, false);
  const table = module === null || !XML_EXPAT_CODECS.has(module) ? undefined : lookup(SINGLE_BYTE_TABLES, module);
  if (table === undefined) throw new XmlEncodingError(encoding);
  const units = expatMapUnits(module as string, (table.low ?? ASCII_LOW) + table.high);
  // Expat converts such a document itself on the reference (pyexpat builds the same map from the
  // codec), one byte per character: its default-handler chunks apply (J103-A4, U6 (e)).
  width.converted = true;
  width.unit = 1;
  return mappedUnits(bytes, units);
}

/**
 * One code unit per byte through a typed table, then one decode (a string built a character at a
 * time took as long again as the whole read). A byte without a character refuses the part.
 */
function mappedUnits(bytes: Uint8Array, units: Uint16Array): string {
  const out = new Uint16Array(bytes.length);
  for (let i = 0; i < bytes.length; i += 1) {
    const unit = units[bytes[i] as number] as number;
    if (unit === 0xfffd) throw new XmlParseError('not well-formed (invalid token)');
    out[i] = unit;
  }
  return UTF16LE.decode(out);
}

const UTF16LE = new TextDecoder('utf-16le');
const EXPAT_MAP_UNITS = new Map<string, Uint16Array>();

/** A byte map as 256 UTF-16 code units, once per module (every single-byte table is in the BMP). */
function expatMapUnits(module: string, map: string): Uint16Array {
  let units = EXPAT_MAP_UNITS.get(module);
  if (units === undefined) {
    if (map.length !== 256) throw new Error(`charsets: ${module} is not a 256-character map`);
    units = Uint16Array.from({ length: 256 }, (_, i) => map.charCodeAt(i));
    EXPAT_MAP_UNITS.set(module, units);
  }
  return units;
}

const ASCII_LOW = Array.from({ length: 128 }, (_, i) => String.fromCharCode(i)).join('');

/** UTF-8, strictly: a byte sequence that is not UTF-8 is not well-formed. */
function strictUtf8(bytes: Uint8Array, width: XmlWidth, converted: boolean): string {
  width.unit = 0;
  width.converted = converted;
  const scan = utf8Scan(bytes, true);
  if (scan.invalidAt >= 0) throw new XmlParseError('not well-formed (invalid token)');
  return decodeUtf8(bytes);
}

// Every character of the decoded document must be an XML 1.0 `Char`: `\x01`, `\x0c` and
// NUL in text, in an attribute, anywhere, are "not well-formed (invalid token)" to expat
// (measured, job43 G2); `\x7f` and the C1 range are allowed. A lone surrogate cannot come
// out of the decoders above, so the class is the BMP's non-characters and C0.
// eslint-disable-next-line no-control-regex
const NOT_XML_CHAR = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/;

/** The `<!ENTITY name "replacement">` declarations of a document's internal subset. */
type EntityMap = Map<string, string>;

/**
 * A reference's body — `#123`, `#x1F`, `lt`, or a declared name — resolved through the
 * predefined five and `entities`, or `XmlParseError`; `resolve` is how the caller expands a
 * declared entity in ITS context (an attribute value cannot hold markup, a text run can).
 */
function refValue(body: string, entities: EntityMap, resolve: (name: string) => string): string {
  let cp: number;
  if (/^#x[0-9a-fA-F]+$/.test(body)) cp = parseInt(body.slice(2), 16);
  else if (/^#[0-9]+$/.test(body)) cp = parseInt(body.slice(1), 10);
  else {
    const known = XML_ENTITIES.get(body);
    if (known !== undefined) return known;
    if (!/^[A-Za-z_:][-.:A-Za-z0-9_]*$/.test(body)) throw new XmlParseError('not well-formed (invalid token)');
    // Expat's words, without the reference (J103-AY, J103-AR m3; U5's pattern).
    if (!entities.has(body)) throw new XmlParseError('undefined entity');
    return resolve(body);
  }
  if (!isXmlChar(cp)) throw new XmlParseError('reference to invalid character number');
  return String.fromCodePoint(cp);
}

/**
 * Text and attribute values with their references expanded, or `XmlParseError`.
 *
 * Every `&` MUST begin a well-formed reference — expat says `not well-formed (invalid
 * token)` for a bare one, `&amp b` without its semicolon, `&#0;`, `&#xD800;` (a surrogate)
 * and `&#x110000;` (past Unicode). Until job43 F3 this port accepted all of them: `a & b`
 * came back as a row where the reference refused the whole part, and `&#x110000;` threw a
 * `RangeError` out of `String.fromCodePoint`. The five predefined names are the only named
 * entities an OOXML part may use without a DTD; a name the internal subset declared is
 * expanded through `resolve` (job43 G2), and any other name is "undefined entity".
 */
function xmlUnescape(text: string, entities: EntityMap = NO_ENTITIES, resolve: (name: string) => string = undefinedEntity): string {
  if (!text.includes('&')) return text;
  let out = '';
  let i = 0;
  for (;;) {
    const amp = text.indexOf('&', i);
    if (amp < 0) return out + text.slice(i);
    out += text.slice(i, amp);
    const semi = text.indexOf(';', amp + 1);
    if (semi < 0) throw new XmlParseError('not well-formed (invalid token)');
    out += refValue(text.slice(amp + 1, semi), entities, resolve);
    i = semi + 1;
  }
}

const NO_ENTITIES: EntityMap = new Map();
function undefinedEntity(_name: string): string {
  throw new XmlParseError('undefined entity');
}

/**
 * The end of the comment that opens at `at` (`<!--`), or `XmlParseError`. Expat's rule (G8 DX3,
 * ruled "Python" by the owner on 2026-12-10, landed in J98-2): the first `--` inside a comment
 * must be its close, so `<!-- c -- d -->` and `<!-- c --->` are not well-formed, in content, the
 * prolog, the internal subset and an entity's text alike. Until J98-2 this port read to the first
 * `-->`.
 */
function commentEnd(text: string, at: number): number {
  const j = text.indexOf('--', at + 4);
  if (j < 0) throw new XmlParseError('unterminated comment');
  if (text[j + 2] !== '>') throw new XmlParseError('not well-formed (invalid token)');
  return j + 3;
}

/** Whether the processing instruction at `at` (`<?`) begins with a name, without a colon, that ends there. */
function hasPiTarget(text: string, at: number): boolean {
  XML_NAME.lastIndex = at + 2;
  const m = XML_NAME.exec(text);
  if (m === null || m[0].includes(':')) return false;
  const end = XML_NAME.lastIndex;
  return ' \t\n'.includes(text[end] as string) || text.startsWith('?>', end);
}

/**
 * Whether the processing instruction at `at` (`<?`) names the reserved target `xml` in any case
 * (G8 DX4, ruled "Python" by the owner on 2026-12-10, landed in J98-2). Expat reads only the
 * document's own `<?xml ...?>` at its very start; any other (`<?XML x?>` at the start, `<?xml?>`
 * in the internal subset or an entity's text) is not well-formed.
 */
function reservedPiTarget(text: string, at: number): boolean {
  XML_NAME.lastIndex = at + 2;
  const m = XML_NAME.exec(text);
  return m !== null && m.index === at + 2 && m[0].toLowerCase() === 'xml';
}

/**
 * Expat's words for a reserved target `reservedPiTarget` refuses (J103-A4, J102-A U5): `xml` in
 * lower case is a misplaced declaration, "XML or text declaration not at start of entity", or
 * after the root element "junk after document element"; any other case (`XML`, `Xml`) is "not
 * well-formed (invalid token)" wherever it stands. Until J103-A4 the port said the first for all.
 */
function reservedPiMessage(text: string, at: number, epilog: boolean): string {
  if (text.slice(at + 2, at + 5) !== 'xml') return 'not well-formed (invalid token)';
  return epilog ? 'junk after document element' : 'XML or text declaration not at start of entity';
}

/** One attribute of an `<!ATTLIST>`: `value` is its default, `null` for `#IMPLIED` / `#REQUIRED`. */
type AttDecl = { readonly tokenized: boolean; readonly value: string | null };
/** Element name as written -> attribute name as written -> its first declaration. */
type AttLists = Map<string, Map<string, AttDecl>>;

const TOKENIZED_TYPES = new Set(['ID', 'IDREF', 'IDREFS', 'ENTITY', 'ENTITIES', 'NMTOKEN', 'NMTOKENS']);

/** A non-CDATA attribute's value: the spaces (`#x20` only) trimmed and each run made one. */
function collapseSpaces(value: string): string {
  return value.replace(/ +/g, ' ').replace(/^ | $/g, '');
}

/**
 * The `<!ATTLIST ...>` that opens at `at`, to just past its `>`, or `XmlParseError` in expat's
 * words: a missing space is "not well-formed (invalid token)", a wrong token "syntax error", a
 * `%` "illegal parameter entity reference". `declare` sees each attribute as it is read; `quoted`
 * is handed the default's opening and closing quote.
 */
function attlistEnd(
  src: string,
  at: number,
  quoted: (open: number, close: number) => void,
  declare: (element: string, attribute: string, tokenized: boolean, raw: string | null, end: number) => void,
): number {
  const n = src.length;
  let i = at + '<!ATTLIST'.length;
  const fail: (what: string) => never = (what) => {
    if (i >= n) throw new XmlParseError('unterminated declaration');
    throw new XmlParseError(src[i] === '%' ? 'illegal parameter entity reference' : what);
  };
  const space = (): boolean => {
    const from = i;
    while (i < n && ' \t\n'.includes(src[i] as string)) i += 1;
    return i > from;
  };
  const need = (): void => {
    if (!space()) fail(src[i] === '>' ? 'syntax error' : 'not well-formed (invalid token)');
  };
  const token = (re: RegExp): string => {
    re.lastIndex = i;
    const m = re.exec(src);
    if (!m) return fail('syntax error');
    i += m[0].length;
    return m[0];
  };
  const enumeration = (re: RegExp): void => {
    if (src[i] !== '(') fail('syntax error');
    do {
      i += 1;
      space();
      token(re);
      space();
    } while (src[i] === '|');
    if (src[i] !== ')') fail('syntax error');
    i += 1;
  };
  if (!space()) {
    XML_NMTOKEN.lastIndex = i;
    fail(XML_NMTOKEN.test(src) ? 'syntax error' : 'not well-formed (invalid token)');
  }
  const element = token(XML_NAME);
  for (;;) {
    const spaced = space();
    if (src[i] === '>') return i + 1;
    if (!spaced) fail('not well-formed (invalid token)');
    const attribute = token(XML_NAME);
    need();
    let tokenized = true;
    if (src[i] === '(') enumeration(XML_NMTOKEN);
    else {
      const from = i;
      const type = token(XML_NAME);
      if (type === 'NOTATION') {
        need();
        enumeration(XML_NAME);
      } else if (type === 'CDATA') tokenized = false;
      else if (!TOKENIZED_TYPES.has(type)) {
        i = from;
        fail('syntax error');
      }
    }
    need();
    if (src[i] === '#') {
      // One token to expat: `#IMPLIEDx` is a wrong word, not a missing space.
      i += 1;
      const keyword = `#${token(XML_NMTOKEN)}`;
      if (keyword.includes(':')) fail('not well-formed (invalid token)');
      if (keyword !== '#REQUIRED' && keyword !== '#IMPLIED' && keyword !== '#FIXED') fail('syntax error');
      if (keyword !== '#FIXED') {
        declare(element, attribute, tokenized, null, i);
        continue;
      }
      need();
    }
    const q = src[i];
    if (q !== '"' && q !== "'") fail('syntax error');
    const close = src.indexOf(q as string, i + 1);
    if (close < 0) throw new XmlParseError('unclosed token');
    quoted(i, close);
    const raw = src.slice(i + 1, close);
    i = close + 1;
    declare(element, attribute, tokenized, raw, i);
  }
}

/**
 * The internal subset of a `<!DOCTYPE ... [ ... ]>`: its `<!ENTITY name "value">`
 * and `<!ATTLIST>` declarations, and where the declaration ends.
 *
 * What expat does with the subset, reduced to what an OOXML part could carry: a general
 * entity with a literal value is declared (the first declaration of a name wins; a
 * character reference in the value is expanded at declaration time, a general-entity
 * reference is kept for use time, a bare `&` is refused); an attribute's first declaration
 * wins, its default expanded there and then (`expand`, with the entities declared so far), and
 * after a `%name;` reference no `ATTLIST` is applied unless the document is `standalone="yes"`,
 * as expat does; a parameter entity (`%`), an
 * external entity (`SYSTEM`/`PUBLIC`) and every other declaration (`ELEMENT`,
 * `NOTATION`) are skipped over their quoted strings; comments and processing instructions
 * inside the subset are skipped, so an `<!ENTITY>` inside a comment declares nothing.
 * Measured against `ET.fromstring` on fourteen subset shapes (job43 G2).
 */
/** Whether an entity value's `&` references are all well-formed and it holds no `%`. */
function entityValueStorable(value: string): boolean {
  if (value.includes('%')) return false;
  let k = 0;
  for (;;) {
    const amp = value.indexOf('&', k);
    if (amp < 0) return true;
    const semi = value.indexOf(';', amp + 1);
    if (semi < 0) return false;
    const body = value.slice(amp + 1, semi);
    if (!/^#x[0-9a-fA-F]+$|^#[0-9]+$|^[A-Za-z_:][-.:A-Za-z0-9_]*$/.test(body)) return false;
    k = semi + 1;
  }
}

function parseDoctype(
  src: string,
  at: number,
  literal: ((open: number, close: number) => void) | null,
  standalone: boolean,
  expand: (raw: string, declared: EntityMap, end: number) => string,
): { end: number; entities: EntityMap; attlists: AttLists } {
  const entities: EntityMap = new Map();
  const attlists: AttLists = new Map();
  // Expat stops applying declarations past a parameter entity it did not read.
  let processing = true;
  const quoted = (open: number, close: number): void => {
    if (literal !== null) literal(open, close);
  };
  const declare = (element: string, attribute: string, tokenized: boolean, raw: string | null, end: number): void => {
    if (!processing) return;
    // Every default is checked, a repeated declaration's too.
    let value = raw === null ? null : expand(raw, entities, end);
    if (value !== null && tokenized) value = collapseSpaces(value);
    let list = attlists.get(element);
    if (list === undefined) {
      list = new Map();
      attlists.set(element, list);
    }
    if (!list.has(attribute)) list.set(attribute, { tokenized, value });
  };
  const n = src.length;
  let i = at + 2;
  // `inSubset`: a literal of a markup declaration, which `literal` sees (U6 (e)); the
  // `DOCTYPE`'s own external identifier is not one.
  let inSubset = false;
  const skipQuoted = (): void => {
    const q = src[i] as string;
    const close = src.indexOf(q, i + 1);
    // A literal that runs to the end of the input: expat's `unclosed token` (J103-AY, J103-AR m3).
    if (close < 0) throw new XmlParseError('unclosed token');
    if (inSubset && literal !== null) literal(i, close);
    i = close + 1;
  };
  // The prolog of the declaration: up to `[` or `>`, honouring quoted external identifiers.
  for (; i < n; i += 1) {
    const ch = src[i];
    if (ch === '"' || ch === "'") {
      skipQuoted();
      i -= 1;
    } else if (ch === '[' || ch === '>') break;
  }
  if (i >= n) throw new XmlParseError('unterminated declaration');
  if (src[i] === '>') return { end: i + 1, entities, attlists };
  i += 1;
  inSubset = true;
  for (;;) {
    while (i < n && ' \t\n'.includes(src[i] as string)) i += 1;
    if (i >= n) throw new XmlParseError('unterminated declaration');
    if (src[i] === ']') break;
    if (src.startsWith('<!--', i)) {
      i = commentEnd(src, i);
      continue;
    }
    if (src.startsWith('<?', i)) {
      const j = src.indexOf('?>', i + 2);
      if (j < 0) throw new XmlParseError('unterminated processing instruction');
      if (!hasPiTarget(src, i)) throw new XmlParseError('not well-formed (invalid token)');
      if (reservedPiTarget(src, i)) throw new XmlParseError(reservedPiMessage(src, i, false));
      i = j + 2;
      continue;
    }
    if (src[i] === '%') {
      // A parameter-entity reference in the subset: `%name;` — nothing to expand here.
      const j = src.indexOf(';', i + 1);
      if (j < 0) throw new XmlParseError('not well-formed (invalid token)');
      i = j + 1;
      if (!standalone) processing = false;
      continue;
    }
    if (src.startsWith('<!ATTLIST', i)) {
      i = attlistEnd(src, i, quoted, declare);
      continue;
    }
    if (!src.startsWith('<!', i)) throw new XmlParseError('not well-formed (invalid token)');
    const isEntity = src.startsWith('<!ENTITY', i) && ' \t\n'.includes(src[i + 8] ?? '');
    i += 2;
    let name: string | null = null;
    let value: string | null = null;
    if (isEntity) {
      i += 6;
      while (i < n && ' \t\n'.includes(src[i] as string)) i += 1;
      let parameter = false;
      if (src[i] === '%') {
        parameter = true;
        i += 1;
        while (i < n && ' \t\n'.includes(src[i] as string)) i += 1;
      }
      XML_NAME.lastIndex = i;
      const m = XML_NAME.exec(src);
      if (!m || m.index !== i) throw new XmlParseError('not well-formed (invalid token)');
      i += m[0].length;
      while (i < n && ' \t\n'.includes(src[i] as string)) i += 1;
      if (src[i] === '"' || src[i] === "'") {
        const q = src[i] as string;
        const close = src.indexOf(q, i + 1);
        if (close < 0) throw new XmlParseError('unclosed token');
        // Expat stores an entity value (its references checked) before the default handler
        // sees it: a value it refuses there is refused as before, not by the chunk (U6 (e)).
        if (literal !== null && entityValueStorable(src.slice(i + 1, close))) literal(i, close);
        if (!parameter) {
          name = m[0];
          value = src.slice(i + 1, close);
        }
        i = close + 1;
      }
    }
    // The rest of this declaration, to its `>`, over any quoted string.
    for (; i < n; i += 1) {
      const ch = src[i];
      if (ch === '"' || ch === "'") {
        skipQuoted();
        i -= 1;
      } else if (ch === '>') break;
    }
    if (i >= n) throw new XmlParseError('unterminated declaration');
    i += 1;
    if (name !== null && value !== null && !entities.has(name)) {
      // Character references are expanded now; `&name;` stays for use time; `&` bare or
      // `%` in a literal are refused as expat refuses them.
      let text = '';
      let k = 0;
      for (;;) {
        const amp = value.indexOf('&', k);
        if (amp < 0) {
          text += value.slice(k);
          break;
        }
        text += value.slice(k, amp);
        const semi = value.indexOf(';', amp + 1);
        if (semi < 0) throw new XmlParseError('not well-formed (invalid token)');
        const body = value.slice(amp + 1, semi);
        if (body.startsWith('#')) text += refValue(body, NO_ENTITIES, undefinedEntity);
        else if (/^[A-Za-z_:][-.:A-Za-z0-9_]*$/.test(body)) text += `&${body};`;
        else throw new XmlParseError('not well-formed (invalid token)');
        k = semi + 1;
      }
      if (text.includes('%')) throw new XmlParseError('not well-formed (invalid token)');
      entities.set(name, text);
    }
  }
  i += 1;
  while (i < n && ' \t\n'.includes(src[i] as string)) i += 1;
  if (src[i] !== '>') throw new XmlParseError('not well-formed (invalid token)');
  return { end: i + 1, entities, attlists };
}

/**
 * A strict-enough XML reader: one root, matched tags, declared prefixes, the five
 * predefined entities and the internal subset's own, comments and PIs dropped, CDATA kept,
 * line ends normalised, and attribute values whitespace-normalised — what expat gives ET
 * for an OOXML part.
 *
 * A declared entity is expanded the way expat expands it: in a text run its replacement
 * text is PARSED in place, so `<!ENTITY e "<x>in</x>y">` yields an element, and a
 * replacement that opens what it does not close is "asynchronous entity"; in an attribute
 * value it is expanded as text and may not contain `<`; a reference to the entity being
 * expanded is "recursive entity reference". Measured against `ET.fromstring` (job43 G2).
 */
export function parseXml(data: Uint8Array): XmlElement {
  const width: XmlWidth = { unit: 0, bom: 0, converted: false };
  const decoded = decodeXmlSource(data, width);
  const src = decoded.replace(/\r\n?/g, '\n');
  if (NOT_XML_CHAR.test(src)) throw new XmlParseError('not well-formed (invalid token)');
  // ---- G8 DX1 (ruled "Python" by the owner on 2026-12-10, landed in J98-2): expat's
  // amplification guard. `direct` is what expat has read of the document when an entity is
  // expanded (through the reference's `;` in text, through the start tag's `>` for an attribute),
  // in the document's own bytes, a removed CR of a CRLF included; `indirect` is the UTF-8 bytes of
  // every replacement text expanded so far, each nested expansion counted again, as expat's token
  // accounting counts them. Each replacement is charged BEFORE it is parsed, so the work done is
  // bounded by the guard itself: the 10^9-character chain is refused after one 10-byte entity,
  // not after the expansion. Until J98-2 the port expanded everything (10^7 characters rendered;
  // 10^9 cost 8.5 s and 2.6 GB, then `RangeError: Invalid string length`).
  const removedCr: number[] = [];
  if (decoded.includes('\r')) {
    let out = 0;
    for (let k = 0; k < decoded.length; k += 1) {
      if (decoded[k] === '\r' && decoded[k + 1] === '\n') removedCr.push(out);
      else out += 1;
    }
  }
  // U6 (e): a literal's text as the document spells it, a removed CR put back (`src` position
  // `p` is `decoded` position `p` plus the CRs removed at or before it).
  const decodedAt = (pos: number): number => {
    let lo = 0;
    let hi = removedCr.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((removedCr[mid] as number) <= pos) lo = mid + 1;
      else hi = mid;
    }
    return pos + lo;
  };
  const chunkCheck = width.converted
    ? (open: number, close: number): void => expatChunkCheck(decoded.slice(decodedAt(open), decodedAt(close) + 1))
    : null;
  let directPos = 0;
  let directBytes = 0;
  let crSeen = 0;
  const directAt = (pos: number): number => {
    if (pos < directPos) {
      directPos = 0;
      directBytes = 0;
      crSeen = 0;
    }
    const piece = src.slice(directPos, pos);
    directBytes += width.unit === 0 ? utf8Length(piece) : piece.length * width.unit;
    directPos = pos;
    while (crSeen < removedCr.length && (removedCr[crSeen] as number) < pos) crSeen += 1;
    return width.bom + directBytes + crSeen * (width.unit === 0 ? 1 : width.unit);
  };
  let direct = 0;
  let indirect = 0;
  const entityBytes = new Map<string, number>();
  const charge = (name: string): void => {
    let n = entityBytes.get(name);
    if (n === undefined) {
      n = utf8Length(entities.get(name) as string);
      entityBytes.set(name, n);
    }
    indirect += n;
    const total = direct + indirect;
    if (
      total >= AMPLIFICATION_THRESHOLD &&
      Math.fround(Math.fround(total) / Math.fround(direct)) > AMPLIFICATION_FACTOR
    ) {
      throw new XmlParseError('limit on input amplification factor (from DTD and entities) breached');
    }
  };
  const stack: { el: XmlElement; scope: NameScope; qname: string }[] = [];
  const outermost: NameScope = { names: new Map(), replaced: [] };
  const bound = new Map<string, string>();
  /** Take back what `scope`'s own `xmlns` attributes bound, last first. */
  const unbind = (scope: NameScope): void => {
    for (let k = scope.replaced.length - 1; k >= 0; k -= 1) {
      const [prefix, before] = scope.replaced[k] as [string, string | undefined];
      if (before === undefined) bound.delete(prefix);
      else bound.set(prefix, before);
    }
  };
  let root: XmlElement | undefined;
  let entities: EntityMap = NO_ENTITIES;
  let attlists: AttLists | null = null;
  let doctypeSeen = false;
  const expanding = new Set<string>();
  const appendText = (text: string): void => {
    const top = stack[stack.length - 1];
    if (top === undefined) throw new XmlParseError('text outside the root element');
    if (top.el.children.length === 0) top.el.text += text;
  };
  /** A declared entity in an attribute value: text only, no markup, no cycles. */
  const attrEntity = (name: string): string => {
    if (expanding.has(name)) throw new XmlParseError('recursive entity reference');
    charge(name);
    const replacement = entities.get(name) as string;
    if (replacement.includes('<')) throw new XmlParseError('not well-formed (invalid token)');
    expanding.add(name);
    try {
      // Attribute-value normalisation reaches into the replacement text: a literal tab or
      // newline there (a character reference's included) becomes a space.
      return xmlUnescape(replacement.replace(/[\t\n]/g, ' '), entities, attrEntity);
    } finally {
      expanding.delete(name);
    }
  };
  /** An `ATTLIST` default, expanded where it is declared, as a specified value is. */
  const defaultValue = (raw: string, declared: EntityMap, end: number): string => {
    // Expat checks a value only when it stores it: past an unread `%name;`, a `<` stands.
    if (raw.includes('<')) throw new XmlParseError('not well-formed (invalid token)');
    entities = declared;
    if (raw.includes('&')) direct = directAt(end);
    return xmlUnescape(raw.replace(/[\t\n]/g, ' '), declared, attrEntity);
  };
  /** A declared entity in a text run: its replacement text parsed here, at this depth. */
  const textEntity = (name: string): void => {
    if (expanding.has(name)) throw new XmlParseError('recursive entity reference');
    charge(name);
    const depth = stack.length;
    expanding.add(name);
    try {
      scan(entities.get(name) as string, true);
    } finally {
      expanding.delete(name);
    }
    if (stack.length !== depth) throw new XmlParseError('asynchronous entity');
  };
  /** A run of character data: references expanded, declared entities parsed in place. */
  /** `base`: where `run` starts in `src`, or -1 inside an entity's text (`direct` stays put). */
  const emitText = (run: string, base: number): void => {
    if (run.includes(']]>')) throw new XmlParseError('not well-formed (invalid token)');
    // Outside the root: XML's own white space alone, not every character Python calls a space.
    if (stack.length === 0 && !/[^ \t\n]/.test(run)) return;
    let i = 0;
    for (;;) {
      const amp = run.indexOf('&', i);
      if (amp < 0) {
        appendText(xmlUnescape(run.slice(i)));
        return;
      }
      const semi = run.indexOf(';', amp + 1);
      if (semi < 0) throw new XmlParseError('not well-formed (invalid token)');
      const body = run.slice(amp + 1, semi);
      if (body.startsWith('#') || !entities.has(body)) {
        appendText(xmlUnescape(run.slice(i, semi + 1), entities, undefinedEntity));
      } else {
        appendText(xmlUnescape(run.slice(i, amp)));
        if (base >= 0) direct = directAt(base + semi + 1);
        textEntity(body);
      }
      i = semi + 1;
    }
  };
  const scan = (text: string, inEntity: boolean): void => {
    let i = 0;
    const n = text.length;
    const fail: (what: string) => never = (what) => {
      throw new XmlParseError(`${what} at offset ${i}`);
    };
    const expand = (qname: string, scope: NameScope, isAttr: boolean): string => {
      const colon = qname.indexOf(':');
      if (colon < 0 && isAttr) return qname;
      const known = scope.names.get(qname);
      if (known !== undefined) return known;
      let made: string;
      if (colon < 0) {
        const def = bound.get('');
        made = def ? `{${def}}${qname}` : qname;
      } else {
        const prefix = qname.slice(0, colon);
        const local = qname.slice(colon + 1);
        const uri = prefix === 'xml' ? XML_NS : bound.get(prefix);
        if (uri === undefined) return fail(`unbound prefix ${prefix}`);
        made = `{${uri}}${local}`;
      }
      scope.names.set(qname, made);
      return made;
    };
    while (i < n) {
      if (text[i] !== '<') {
        const j = text.indexOf('<', i);
        const end = j < 0 ? n : j;
        emitText(text.slice(i, end), inEntity ? -1 : i);
        i = end;
        continue;
      }
      if (text.startsWith('<!--', i)) {
        i = commentEnd(text, i);
        continue;
      }
      if (text.startsWith('<![CDATA[', i)) {
        const j = text.indexOf(']]>', i + 9);
        if (j < 0) fail('unterminated CDATA section');
        appendText(text.slice(i + 9, j));
        i = j + 3;
        continue;
      }
      if (text.startsWith('<?', i)) {
        const j = text.indexOf('?>', i + 2);
        if (j < 0) fail('unterminated processing instruction');
        if (!hasPiTarget(text, i)) fail('not well-formed (invalid token)');
        // `<?xml ...?>` anywhere but the very start of the document is "XML or text
        // declaration not at start of entity"; at the start it was read by `decodeXmlSource`
        // already. The target in any other case (`<?XML x?>`), at the start too, and any of
        // them in an entity's text, is refused as well (DX4, `reservedPiTarget`).
        if (reservedPiTarget(text, i) && (i !== 0 || inEntity || !text.startsWith('<?xml', i))) {
          fail(reservedPiMessage(text, i, !inEntity && root !== undefined && stack.length === 0));
        }
        i = j + 2;
        continue;
      }
      if (text.startsWith('<!', i)) {
        if (!text.startsWith('<!DOCTYPE', i) || inEntity || root !== undefined || stack.length || doctypeSeen) {
          fail('not well-formed (invalid token)');
        }
        doctypeSeen = true;
        const standalone = /^<\?xml[^>]*[ \t\n]standalone[ \t\n]*=[ \t\n]*["']yes/.test(src);
        const doctype = parseDoctype(text, i, inEntity ? null : chunkCheck, standalone, defaultValue);
        entities = doctype.entities;
        if (doctype.attlists.size) attlists = doctype.attlists;
        i = doctype.end;
        continue;
      }
      if (text.startsWith('</', i)) {
        XML_NAME.lastIndex = i + 2;
        const m = XML_NAME.exec(text);
        if (!m) return fail('malformed end tag');
        let j = i + 2 + m[0].length;
        while (j < n && ' \t\n'.includes(text[j] as string)) j += 1;
        if (text[j] !== '>') return fail('malformed end tag');
        const top = stack.pop();
        if (top === undefined) return fail('end tag with no open element');
        if (m[0] !== top.qname) fail('mismatched tag');
        if (top.scope !== (stack[stack.length - 1]?.scope ?? outermost)) unbind(top.scope);
        i = j + 1;
        continue;
      }
      // A start tag.
      XML_NAME.lastIndex = i + 1;
      const m = XML_NAME.exec(text);
      if (!m) return fail('not well-formed');
      const qname = m[0];
      if (!isQualifiedName(qname)) fail('not well-formed (invalid token)');
      let j = i + 1 + qname.length;
      const rawAttrs: [string, string][] = [];
      let selfClosing = false;
      for (;;) {
        while (j < n && ' \t\n'.includes(text[j] as string)) j += 1;
        if (j >= n) fail('unterminated start tag');
        if (text[j] === '>') {
          j += 1;
          break;
        }
        if (text[j] === '/' && text[j + 1] === '>') {
          selfClosing = true;
          j += 2;
          break;
        }
        XML_NAME.lastIndex = j;
        const am = XML_NAME.exec(text);
        if (!am || !isQualifiedName(am[0]) || !' \t\n'.includes(text[j - 1] as string)) return fail('malformed attribute');
        j += am[0].length;
        while (j < n && ' \t\n'.includes(text[j] as string)) j += 1;
        if (text[j] !== '=') fail('attribute without value');
        j += 1;
        while (j < n && ' \t\n'.includes(text[j] as string)) j += 1;
        const quote = text[j];
        if (quote !== '"' && quote !== "'") return fail('unquoted attribute value');
        const close = text.indexOf(quote, j + 1);
        if (close < 0) fail('unterminated attribute value');
        const value = text.slice(j + 1, close);
        if (value.includes('<')) fail("'<' in attribute value");
        rawAttrs.push([am[0], value]);
        j = close + 1;
      }
      // The values are expanded once the tag is read: expat accounts the whole start tag as
      // direct bytes before it expands an entity in one of its attributes (DX1).
      if (!inEntity && rawAttrs.some(([, value]) => value.includes('&'))) direct = directAt(j);
      for (const pair of rawAttrs) pair[1] = xmlUnescape(pair[1].replace(/[\t\n]/g, ' '), entities, attrEntity);
      // The internal subset's `ATTLIST` for this name as written: a specified value of a
      // non-CDATA attribute is collapsed, and each default the element does not set is added,
      // a namespace declaration among them, before the names are expanded.
      const declared = attlists === null ? undefined : attlists.get(qname);
      if (declared !== undefined) {
        const specified = new Set<string>();
        for (const pair of rawAttrs) {
          specified.add(pair[0]);
          if (declared.get(pair[0])?.tokenized) pair[1] = collapseSpaces(pair[1]);
        }
        for (const [name, decl] of declared) {
          if (decl.value === null || specified.has(name)) continue;
          rawAttrs.push([name, decl.value]);
        }
      }
      const outer = stack[stack.length - 1]?.scope ?? outermost;
      let scope = outer;
      const prefixes = new Set<string>();
      for (const [name, value] of rawAttrs) {
        if (name === 'xmlns' || name.startsWith('xmlns:')) {
          if (scope === outer) scope = { names: new Map(), replaced: [] };
          const prefix = name === 'xmlns' ? '' : name.slice(6);
          const fault = bindingFault(prefix, value);
          if (fault !== null) fail(fault);
          if (prefixes.has(prefix)) fail('duplicate attribute');
          prefixes.add(prefix);
          scope.replaced.push([prefix, bound.get(prefix)]);
          bound.set(prefix, value);
        }
      }
      let attrs = NO_ATTRS;
      for (const [name, value] of rawAttrs) {
        if (name === 'xmlns' || name.startsWith('xmlns:')) continue;
        const key = expand(name, scope, true);
        if (attrs === NO_ATTRS) attrs = new Map();
        else if (attrs.has(key)) fail('duplicate attribute');
        attrs.set(key, value);
      }
      const el = new XmlElement(expand(qname, scope, false), attrs);
      const parent = stack[stack.length - 1];
      if (parent === undefined) {
        if (root !== undefined) fail('junk after document element');
        root = el;
      } else {
        addChild(parent.el, el);
      }
      if (!selfClosing) stack.push({ el, scope, qname });
      else if (scope !== outer) unbind(scope);
      i = j;
    }
  };
  scan(src, false);
  if (stack.length) throw new XmlParseError('unclosed element');
  if (root === undefined) throw new XmlParseError('no element found');
  return root;
}


// ------------------------------------------------------------------- HTML (html.parser)

/** What `parsedRows` does with a tag; every other tag only parts two pieces of text. */
export interface HtmlTags {
  /** Ends a row. */
  readonly block: readonly string[];
  /** Starts a field of a row. */
  readonly field: readonly string[];
  /** Holds text that is not the document's. */
  readonly silent: readonly string[];
}

const INVALID_CHARREFS: Readonly<Record<number, string>> = {
  0x00: '�',
  0x0d: '\r',
  0x80: '€',
  0x81: '\x81',
  0x82: '‚',
  0x83: 'ƒ',
  0x84: '„',
  0x85: '…',
  0x86: '†',
  0x87: '‡',
  0x88: 'ˆ',
  0x89: '‰',
  0x8a: 'Š',
  0x8b: '‹',
  0x8c: 'Œ',
  0x8d: '\x8d',
  0x8e: 'Ž',
  0x8f: '\x8f',
  0x90: '\x90',
  0x91: '‘',
  0x92: '’',
  0x93: '“',
  0x94: '”',
  0x95: '•',
  0x96: '–',
  0x97: '—',
  0x98: '˜',
  0x99: '™',
  0x9a: 'š',
  0x9b: '›',
  0x9c: 'œ',
  0x9d: '\x9d',
  0x9e: 'ž',
  0x9f: 'Ÿ',
};

function isInvalidCodepoint(num: number): boolean {
  if ((num >= 0x1 && num <= 0x8) || (num >= 0xe && num <= 0x1f) || (num >= 0x7f && num <= 0x9f)) return true;
  if (num >= 0xfdd0 && num <= 0xfdef) return true;
  if (num === 0xb) return true;
  return (num & 0xfffe) === 0xfffe && num <= 0x10ffff;
}

const CHARREF = /&(#[0-9]+;?|#[xX][0-9a-fA-F]+;?|[^\t\n\f <&#;]{1,32};?)/g;

function replaceCharref(s: string): string {
  if (s[0] === '#') {
    const num = s[1] === 'x' || s[1] === 'X' ? parseInt(s.slice(2).replace(/;$/, ''), 16) : parseInt(s.slice(1).replace(/;$/, ''), 10);
    const invalid = INVALID_CHARREFS[num];
    if (invalid !== undefined) return invalid;
    if ((num >= 0xd800 && num <= 0xdfff) || num > 0x10ffff) return '�';
    if (isInvalidCodepoint(num)) return '';
    return String.fromCodePoint(num);
  }
  const whole = HTML5_ENTITIES.get(s);
  if (whole !== undefined) return whole;
  for (let x = s.length - 1; x > 1; x -= 1) {
    const hit = HTML5_ENTITIES.get(s.slice(0, x));
    if (hit !== undefined) return hit + s.slice(x);
  }
  return '&' + s;
}

/** `html.unescape`. */
export function unescape(s: string): string {
  if (!s.includes('&')) return s;
  return s.replace(CHARREF, (_, body: string) => replaceCharref(body));
}

const TAGFIND_TOLERANT = /([a-zA-Z][^\t\n\r\f />]*)(?:[\t\n\r\f ]|\/(?!>))*/y;
const ATTRFIND_TOLERANT =
  /((?<=['"\t\n\r\f /])[^\t\n\r\f />][^\t\n\r\f /=>]*)([\t\n\r\f ]*=[\t\n\r\f ]*('[^']*'|"[^"]*"|(?!['"])[^>\t\n\r\f ]*))?(?:[\t\n\r\f ]|\/(?!>))*/y;
// `locatetagend`, its attributes sixty-four at a time: every attribute is matched in one way only, so
// the rounds end where the library's `*` does, and no tag is too long for the engine's stack.
const TAG_ATTRIBUTES =
  /(?:(?<=['"\t\n\r\f /])[^\t\n\r\f />][^\t\n\r\f /=>]*(?:[\t\n\r\f ]*=[\t\n\r\f ]*(?:'[^']*'|"[^"]*"|(?!['"])[^>\t\n\r\f ]*))?[\t\n\r\f /]*){1,64}/y;
const TAG_NAME = /[a-zA-Z][^\t\n\r\f />]*[\t\n\r\f /]*/y;
const STARTTAGOPEN = /<[a-zA-Z]/y;
const ENDTAGOPEN = /<\/[a-zA-Z]/y;
const COMMENTCLOSE = /--!?>/g;
const COMMENTABRUPTCLOSE = /-?>/y;
const CHARREF_TOKEN = /&#(?:[0-9]+|[xX][0-9a-fA-F]+)[^0-9a-fA-F]/y;
const ENTITYREF_TOKEN = /&([a-zA-Z][-.a-zA-Z0-9]*)[^a-zA-Z0-9]/y;
const INCOMPLETE_TOKEN = /&[a-zA-Z#]/y;
const CDATA_CONTENT_ELEMENTS = new Set(['script', 'style', 'xmp', 'iframe', 'noembed', 'noframes']);
const RCDATA_CONTENT_ELEMENTS = new Set(['textarea', 'title']);

function stickyMatch(re: RegExp, s: string, at: number): RegExpExecArray | null {
  re.lastIndex = at;
  return re.exec(s);
}

/**
 * `html.parser.HTMLParser`, `convert_charrefs=True`, ported statement for statement from
 * CPython 3.12.13 — including the RAWTEXT handling of `<script>`/`<style>` and the RCDATA
 * handling of `<title>`/`<textarea>` that release carries. Only the three handlers
 * `_HtmlText` overrides do anything; comments, declarations and PIs are consumed and
 * dropped exactly where the reference drops them.
 */
/** Where the tag whose name starts at `at` ends, its `>` included if it has one. */
function tagEnd(s: string, at: number): number {
  let end = at + (stickyMatch(TAG_NAME, s, at) as RegExpExecArray)[0].length;
  while (end < s.length && s[end] !== '>') {
    const more = stickyMatch(TAG_ATTRIBUTES, s, end);
    if (more === null) break;
    end += more[0].length;
  }
  return s[end] === '>' ? end + 1 : end;
}

abstract class HtmlParserBase {
  private rawdata = '';
  private cdataElem: string | null = null;
  private escapable = true;
  private interesting: RegExp | null = null;

  abstract handleStarttag(tag: string): void;
  abstract handleEndtag(tag: string): void;
  abstract handleData(data: string): void;

  feed(data: string): void {
    this.rawdata += data;
    this.goahead(false);
  }

  close(): void {
    this.goahead(true);
  }

  private setCdataMode(elem: string, escapable: boolean): void {
    this.cdataElem = elem.toLowerCase();
    this.escapable = escapable;
    if (this.cdataElem === 'plaintext') this.interesting = /$(?![\s\S])/g;
    else this.interesting = new RegExp(`</${this.cdataElem}(?=[\\t\\n\\r\\f />])`, 'ig');
  }

  private clearCdataMode(): void {
    this.interesting = null;
    this.cdataElem = null;
    this.escapable = true;
  }

  private goahead(end: boolean): void {
    const rawdata = this.rawdata;
    let i = 0;
    const n = rawdata.length;
    while (i < n) {
      let j: number;
      if (!this.cdataElem) {
        j = rawdata.indexOf('<', i);
        if (j < 0) {
          const amppos = rawdata.lastIndexOf('&', n - 1);
          const from = Math.max(i, n - 34);
          const amp = amppos >= from ? amppos : -1;
          if (amp >= 0 && !/[\t\n\r\f ;]/.test(rawdata.slice(amp))) break;
          j = n;
        }
      } else {
        const re = this.interesting as RegExp;
        re.lastIndex = i;
        const match = re.exec(rawdata);
        if (match) j = match.index;
        else break;
      }
      if (i < j) {
        if (this.escapable) this.handleData(unescape(rawdata.slice(i, j)));
        else this.handleData(rawdata.slice(i, j));
      }
      i = j;
      if (i === n) break;
      if (rawdata.startsWith('<', i)) {
        let k: number;
        if (stickyMatch(STARTTAGOPEN, rawdata, i)) k = this.parseStarttag(i);
        else if (rawdata.startsWith('</', i)) k = this.parseEndtag(i);
        else if (rawdata.startsWith('<!--', i)) k = this.parseComment(i);
        else if (rawdata.startsWith('<?', i)) k = this.parsePi(i);
        else if (rawdata.startsWith('<!', i)) k = this.parseHtmlDeclaration(i);
        else if (i + 1 < n || end) {
          this.handleData('<');
          k = i + 1;
        } else break;
        if (k < 0) {
          if (!end) break;
          if (rawdata.startsWith('</', i) && i + 2 === n) this.handleData('</');
          k = n;
        }
        i = k;
      } else if (rawdata.startsWith('&#', i)) {
        // Unreachable with convert_charrefs=True outside cdata mode; kept for shape.
        const match = stickyMatch(CHARREF_TOKEN, rawdata, i);
        if (match) {
          let k = i + match[0].length;
          if (rawdata[k - 1] !== ';') k -= 1;
          i = k;
          continue;
        }
        if (rawdata.slice(i).includes(';')) {
          this.handleData(rawdata.slice(i, i + 2));
          i += 2;
        }
        break;
      } else if (rawdata.startsWith('&', i)) {
        const match = stickyMatch(ENTITYREF_TOKEN, rawdata, i);
        if (match) {
          let k = i + match[0].length;
          if (rawdata[k - 1] !== ';') k -= 1;
          i = k;
          continue;
        }
        if (stickyMatch(INCOMPLETE_TOKEN, rawdata, i)) break;
        if (i + 1 < n) {
          this.handleData('&');
          i += 1;
        } else break;
      } else {
        throw new Error('interesting.search() lied');
      }
    }
    if (end && i < n) {
      if (this.escapable) this.handleData(unescape(rawdata.slice(i, n)));
      else this.handleData(rawdata.slice(i, n));
      i = n;
    }
    this.rawdata = rawdata.slice(i);
  }

  private parseHtmlDeclaration(i: number): number {
    const rawdata = this.rawdata;
    if (rawdata.startsWith('<!--', i)) return this.parseComment(i);
    if (rawdata.startsWith('<![CDATA[', i)) {
      const j = rawdata.indexOf(']]>', i + 9);
      return j < 0 ? -1 : j + 3;
    }
    if (rawdata.slice(i, i + 9).toLowerCase() === '<!doctype') {
      const gtpos = rawdata.indexOf('>', i + 9);
      return gtpos === -1 ? -1 : gtpos + 1;
    }
    if (rawdata.startsWith('<![', i)) {
      const j = rawdata.indexOf('>', i + 3);
      return j < 0 ? -1 : j + 1;
    }
    return this.parseBogusComment(i);
  }

  private parseComment(i: number): number {
    const rawdata = this.rawdata;
    COMMENTCLOSE.lastIndex = i + 4;
    let match: RegExpExecArray | null = COMMENTCLOSE.exec(rawdata);
    if (!match) {
      match = stickyMatch(COMMENTABRUPTCLOSE, rawdata, i + 4);
      if (!match) return -1;
    }
    return match.index + match[0].length;
  }

  private parseBogusComment(i: number): number {
    const pos = this.rawdata.indexOf('>', i + 2);
    return pos === -1 ? -1 : pos + 1;
  }

  private parsePi(i: number): number {
    const pos = this.rawdata.indexOf('>', i + 2);
    return pos === -1 ? -1 : pos + 1;
  }

  private parseStarttag(i: number): number {
    const rawdata = this.rawdata;
    const endpos = this.checkForWholeStartTag(i);
    if (endpos < 0) return endpos;
    const match = stickyMatch(TAGFIND_TOLERANT, rawdata, i + 1) as RegExpExecArray;
    let k = i + 1 + match[0].length;
    const tag = (match[1] as string).toLowerCase();
    while (k < endpos) {
      const m = stickyMatch(ATTRFIND_TOLERANT, rawdata, k);
      if (!m || m[0].length === 0) break;
      k += m[0].length;
    }
    const endText = pyStrip(rawdata.slice(k, endpos));
    if (endText !== '>' && endText !== '/>') {
      this.handleData(rawdata.slice(i, endpos));
      return endpos;
    }
    if (endText.endsWith('/>')) {
      this.handleStarttag(tag);
      this.handleEndtag(tag);
    } else {
      this.handleStarttag(tag);
      if (CDATA_CONTENT_ELEMENTS.has(tag) || tag === 'plaintext') this.setCdataMode(tag, false);
      else if (RCDATA_CONTENT_ELEMENTS.has(tag)) this.setCdataMode(tag, true);
    }
    return endpos;
  }

  private checkForWholeStartTag(i: number): number {
    const j = tagEnd(this.rawdata, i + 1);
    return this.rawdata[j - 1] !== '>' ? -1 : j;
  }

  private parseEndtag(i: number): number {
    const rawdata = this.rawdata;
    if (rawdata.indexOf('>', i + 2) < 0) return -1;
    if (!stickyMatch(ENDTAGOPEN, rawdata, i)) {
      if (rawdata[i + 2] === '>') return i + 3;
      return this.parseBogusComment(i);
    }
    const j = tagEnd(rawdata, i + 2);
    if (rawdata[j - 1] !== '>') return -1;
    const name = stickyMatch(TAGFIND_TOLERANT, rawdata, i + 2) as RegExpExecArray;
    this.handleEndtag((name[1] as string).toLowerCase());
    this.clearCdataMode();
    return j;
  }
}

/** HTML to rows. Block markup ends a row, `<td>`/`<th>` separate fields with a tab. */
class HtmlText extends HtmlParserBase {
  readonly rows: string[] = [];
  /** Each field in the pieces it came in, joined once: they are split already, so a blank joins them. */
  private fields: string[][] = [];
  private silent = 0;
  private readonly blockTags: ReadonlySet<string>;
  private readonly fieldTags: ReadonlySet<string>;
  private readonly silentTags: ReadonlySet<string>;

  constructor(tags: HtmlTags) {
    super();
    this.blockTags = new Set(tags.block);
    this.fieldTags = new Set(tags.field);
    this.silentTags = new Set(tags.silent);
  }

  handleStarttag(tag: string): void {
    if (this.silentTags.has(tag)) this.silent += 1;
    else if (this.fieldTags.has(tag)) this.fields.push([]);
    else if (this.blockTags.has(tag)) this.flush();
  }

  handleEndtag(tag: string): void {
    if (this.silentTags.has(tag)) this.silent = Math.max(0, this.silent - 1);
    else if (this.blockTags.has(tag)) this.flush();
  }

  handleData(data: string): void {
    if (this.silent) return;
    const text = pySplit(data).join(' ');
    if (!text) return;
    if (this.fields.length) (this.fields[this.fields.length - 1] as string[]).push(text);
    else this.fields.push([text]);
  }

  private flush(): void {
    const line = pyStrip(pyStripChars(this.fields.map((field) => field.join(' ')).join('\t'), '\t'));
    this.fields = [];
    if (line) this.rows.push(line);
  }

  override close(): void {
    super.close();
    this.flush();
  }
}

/**
 * Rendered rows of one HTML fragment. A pure function of its arguments: no I/O, no host. The step for each tag is
 * written for each runtime, inside its parser: compiled, a table takes Python 1.3 to 2 times as long.
 */
export function parsedRows(markup: string, tags: HtmlTags): string[] {
  const parser = new HtmlText(tags);
  parser.feed(markup);
  parser.close();
  return parser.rows;
}

// ------------------------------------------------------------------------ MIME (email)

interface MimePart {
  /** The two headers the reader reads, the first of each name, its line ends taken out. */
  contentType: string | undefined;
  transferEncoding: string | undefined;
  /** The `Content-Type` as `policy.default` renders it (`renderedContentType`), once read. */
  rendered?: string;
  /** The body bytes, as a latin1 string (one char per byte), when this part is a leaf. */
  body: string | null;
  children: MimePart[];
  defaultType: string;
}

/** `email.message._parseparam`. */
function parseParam(s: string): string[] {
  s = ';' + s;
  const plist: string[] = [];
  while (s.startsWith(';')) {
    s = s.slice(1);
    let end = s.indexOf(';');
    const count = (text: string, needle: string): number => text.split(needle).length - 1;
    while (end > 0 && (count(s.slice(0, end), '"') - count(s.slice(0, end), '\\"')) % 2) {
      end = s.indexOf(';', end + 1);
    }
    if (end < 0) end = s.length;
    let f = s.slice(0, end);
    if (f.includes('=')) {
      const i = f.indexOf('=');
      f = pyStrip(f.slice(0, i)).toLowerCase() + '=' + pyStrip(f.slice(i + 1));
    }
    plist.push(pyStrip(f));
    s = s.slice(end);
  }
  return plist;
}

/**
 * The `Content-Type` header as `policy.default` hands it to `Message`'s readers: parsed and
 * rendered (`renderedContentType`), or `undefined` when the part has none. Kept on the part once
 * rendered; a header that cannot be parsed raises here every time it is read, as it does there.
 */
function renderedHeader(part: MimePart): string | undefined {
  if (part.rendered !== undefined) return part.rendered;
  if (part.contentType === undefined) return undefined;
  part.rendered = renderedContentType(part.contentType);
  return part.rendered;
}

/**
 * `get_content_type()` (J103-A4, J102-A U6 (a)): the RENDERED header's text before its first `;`,
 * stripped and lower-cased, as `policy.default` reads it. Until J103-A4 this split the raw header,
 * so a type whose header the policy renders differently (an encoded word, 8-bit bytes, a comment
 * or quote the parser moves) answered another type than the reference, and a header the parser
 * cannot parse (`x*="utf-8''"` on a multipart) raised on Python only.
 */
function contentType(part: MimePart): string {
  const value = renderedHeader(part);
  if (value === undefined) return part.defaultType;
  const ctype = pyStrip(value.split(';')[0] as string).toLowerCase();
  if (ctype.split('/').length - 1 !== 1) return 'text/plain';
  return ctype;
}

function contentMaintype(part: MimePart): string {
  return contentType(part).split('/')[0] as string;
}

function contentSubtype(part: MimePart): string {
  return contentType(part).split('/')[1] as string;
}

// ---- G8 DC6 (ruled "Python" by the owner on 2026-12-10, landed in J98-2): the `charset` a part
// declares is read as `email.policy.default` reads it. That policy parses `Content-Type` with
// `email._header_value_parser.parse_content_type_header` and hands `get_param` the parse tree
// RENDERED back to text (`str(parse_tree)`: comments dropped from values, quoted pairs undone and
// re-quoted, RFC 2231 sections joined, the first of duplicate names kept, a value in single
// quotes not a value at all), which the compat32 `_parseparam` then splits. This is that parser,
// statement for statement, for the content-type header alone (CPython 3.12.13): the tokens keep
// only what `str()`, `.value` and `stripped_value` read. Until J98-2 the port split the raw header
// (`charset="c\p1252"` was `c\p1252`, `charset=cp1252 (comment)` was `cp1252 (comment)`,
// `charset='cp1252'` was `cp1252`, `charset=""cp1252""` was `cp1252`).

/** `errors.HeaderParseError`. */
class HeaderParseError extends Error {}

interface HvTerm {
  t: 'term';
  type: string;
  text: string;
  /** 'v' ValueTerminal (value = text), 'w' WhiteSpaceTerminal (value ' '), 'e' EW whitespace (''). */
  ws: 'v' | 'w' | 'e';
}
interface HvList {
  t: 'list';
  type: string;
  items: HvTok[];
  sectioned?: boolean;
  extended?: boolean;
  charset?: string;
  number?: number;
}
type HvTok = HvTerm | HvList;

const HV_WSP = ' \t';
const HV_CFWS_LEADER = ' \t(';
const HV_SPECIALS = '()<>@,:;.\\"[]';
const HV_ATOM_ENDS = HV_SPECIALS + HV_WSP;
const HV_PHRASE_ENDS = ')<>@,:;\\[]';
const HV_TSPECIALS = '()<>@,:;\\"[]/?=';
const HV_TOKEN_ENDS = HV_TSPECIALS + HV_WSP;
const HV_ATTRIBUTE_ENDS = HV_TSPECIALS + "*'%" + HV_WSP;
const HV_EXTENDED_ATTRIBUTE_ENDS = HV_TSPECIALS + "*'" + HV_WSP;
// `str.lstrip()`: Python's whitespace (an escaped byte, U+DC80-U+DCFF, is not).
const HV_PY_SPACE = new RegExp(`^${PY_WS_CLASS}+`);

/**
 * The `IndexError` `email`'s header parser lets out: `Value.stripped_value` on an empty value
 * (`self[0]`, `list index out of range`) and `get_parameter` on a name that ends `*` with nothing
 * after it (`value[0]`, `string index out of range`).
 */
class HvIndexError extends Error {
  constructor(message = 'list index out of range') {
    super(message);
    this.name = 'IndexError';
  }
}

/**
 * Whether `err` is the `IndexError` `email`'s header parser lets out of `mimeLeaves` (J103-A4, U6
 * (c)), which `extractMhtml` restates as the reader's refusal. The Python half is
 * `isinstance(err, IndexError)` over `email.message_from_bytes`' walk.
 */
export function isMimeHeaderUnparsable(err: unknown): boolean {
  return err instanceof HvIndexError;
}

const term = (text: string, type: string, ws: HvTerm['ws'] = 'v'): HvTerm => ({ t: 'term', type, text, ws });
const list = (type: string, items: HvTok[] = []): HvList => ({ t: 'list', type, items });
const startsIn = (value: string, set: string): boolean => value.length > 0 && set.includes(value[0] as string);

/** `make_quoted_pairs` + `quote_string`. */
function hvQuote(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** `str(token)`. */
function hvStr(tok: HvTok): string {
  if (tok.t === 'term') return tok.ws === 'e' ? '' : tok.text;
  if (tok.type === 'bare-quoted-string') return hvQuote(tok.items.map(hvStr).join(''));
  if (tok.type === 'comment') {
    return `(${tok.items
      .map((x) => (x.type === 'comment' ? hvStr(x) : hvStr(x).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')))
      .join('')})`;
  }
  if (tok.type === 'mime-parameters') {
    const params = hvParams(tok).map(([name, value]) => (value ? `${name}=${hvQuote(value)}` : name));
    return params.length ? ` ${params.join('; ')}` : '';
  }
  return tok.items.map(hvStr).join('');
}

/** `token.value`. */
function hvValue(tok: HvTok): string {
  if (tok.t === 'term') return tok.ws === 'v' ? tok.text : tok.ws === 'w' ? ' ' : '';
  if (tok.type === 'cfws' || tok.type === 'comment' || tok.type === 'fws-list') return ' ';
  if (tok.type === 'bare-quoted-string') return tok.items.map(hvStr).join('');
  if (tok.type === 'quoted-string') {
    return tok.items.map((x) => (x.type === 'bare-quoted-string' ? hvStr(x) : hvValue(x))).join('');
  }
  return tok.items.map(hvValue).join('');
}

/** `token.stripped_value` for the classes `Value.stripped_value` reaches. */
function hvStripped(tok: HvTok): string | undefined {
  if (tok.t === 'list' && tok.type === 'quoted-string') {
    for (const x of tok.items) if (x.type === 'bare-quoted-string') return hvValue(x);
    return undefined;
  }
  if (tok.t === 'list' && tok.type === 'attribute') {
    for (const x of tok.items) if (x.type.endsWith('attrtext')) return hvValue(x);
    return undefined;
  }
  if (tok.t === 'list' && tok.type === 'value') {
    // `charset*="utf-8''"`: an empty value, and `self[0]` raises out of `email`'s parse.
    if (tok.items.length === 0) throw new HvIndexError();
    let first = tok.items[0] as HvTok;
    if (first.type === 'cfws') {
      if (tok.items.length < 2) throw new HvIndexError();
      first = tok.items[1] as HvTok;
    }
    if (first.type.endsWith('quoted-string') || first.type.endsWith('attribute') || first.type.endsWith('extended-attribute')) {
      return hvStripped(first);
    }
    return hvValue(tok);
  }
  return undefined;
}

/** `_wsp_splitter(value, 1)`: the text before the first run of WSP, and the rest from it. */
function hvSplitWsp(value: string): [string, string] {
  const m = /[ \t]+/.exec(value);
  return m === null ? [value, ''] : [value.slice(0, m.index), value.slice(m.index)];
}

/** `_get_ptext_to_endchars`. */
function hvPtext(value: string, endchars: string): [string, string] {
  const [fragment, remainder] = hvSplitWsp(value);
  const vchars: string[] = [];
  let escape = false;
  let pos = 0;
  let broke = false;
  for (pos = 0; pos < fragment.length; pos += 1) {
    const ch = fragment[pos] as string;
    if (ch === '\\') {
      if (escape) escape = false;
      else {
        escape = true;
        continue;
      }
    }
    if (escape) escape = false;
    else if (endchars.includes(ch)) {
      broke = true;
      break;
    }
    vchars.push(ch);
  }
  if (!broke) pos = fragment.length;
  return [vchars.join(''), fragment.slice(pos) + remainder];
}

function hvFws(value: string): [HvTok, string] {
  const m = HV_PY_SPACE.exec(value);
  const n = m === null ? 0 : m[0].length;
  return [term(value.slice(0, n), 'fws', 'w'), value.slice(n)];
}

/** Each byte's six bits in base64, 255 for a byte outside its alphabet. */
const BASE64_VALUES = new Uint8Array(256).fill(255);
for (const [v, ch] of [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'].entries()) {
  BASE64_VALUES[ch.charCodeAt(0)] = v;
}

/** `binascii.a2b_base64(data, strict_mode)` (CPython 3.12's C loop). */
function hvA2bBase64(data: Uint8Array, strict: boolean): Buffer {
  if (strict && data.length > 0 && data[0] === 0x3d) throw new BinasciiError('Leading padding not allowed');
  const out = Buffer.allocUnsafe(Math.ceil((data.length * 3) / 4));
  let size = 0;
  let quad = 0;
  let left = 0;
  let pads = 0;
  let paddingStarted = false;
  for (let i = 0; i < data.length; i += 1) {
    const ch = data[i] as number;
    if (ch === 0x3d) {
      paddingStarted = true;
      if (quad >= 2) {
        pads += 1;
        if (quad + pads >= 4) {
          if (strict && i + 1 < data.length) throw new BinasciiError('Excess data after padding');
          return out.subarray(0, size);
        }
      }
      continue;
    }
    const v = BASE64_VALUES[ch] as number;
    if (v === 255) {
      if (strict) throw new BinasciiError('Only base64 data is allowed');
      continue;
    }
    if (strict && paddingStarted) throw new BinasciiError('Discontinuous padding not allowed');
    pads = 0;
    if (quad === 0) {
      quad = 1;
      left = v;
    } else if (quad === 1) {
      quad = 2;
      out[size++] = (left << 2) | (v >> 4);
      left = v & 0x0f;
    } else if (quad === 2) {
      quad = 3;
      out[size++] = (left << 4) | (v >> 2);
      left = v & 0x03;
    } else {
      quad = 0;
      out[size++] = (left << 6) | v;
      left = 0;
    }
  }
  if (quad !== 0) throw new BinasciiError(quad === 1 ? 'Invalid base64-encoded string' : 'Incorrect padding');
  return out.subarray(0, size);
}

/** `_encoded_words.decode_b`. */
function hvDecodeB(encoded: Uint8Array): Uint8Array {
  const padErr = encoded.length % 4;
  const missing = padErr ? Buffer.from('==='.slice(0, 4 - padErr)) : Buffer.alloc(0);
  try {
    return hvA2bBase64(Buffer.concat([encoded, missing]), true);
  } catch {
    try {
      return hvA2bBase64(encoded, false);
    } catch {
      try {
        return hvA2bBase64(Buffer.concat([encoded, Buffer.from('==')]), false);
      } catch {
        return encoded;
      }
    }
  }
}

/** The header's characters as bytes: a lone surrogate U+DC80-U+DCFF is the byte it escaped. */
function hvEscapedBytes(text: string): Buffer {
  const parts: Buffer[] = [];
  let run = '';
  for (const ch of text) {
    const c = ch.codePointAt(0) as number;
    if (c >= 0xdc80 && c <= 0xdcff) {
      if (run) parts.push(Buffer.from(run, 'utf8'));
      run = '';
      parts.push(Buffer.from([c - 0xdc00]));
    } else run += ch;
  }
  if (run) parts.push(Buffer.from(run, 'utf8'));
  return Buffer.concat(parts);
}

/** `_encoded_words.decode` as `get_encoded_word` calls it: the text, or HeaderParseError. */
function hvDecodeEw(ew: string): string {
  const parts = ew.split('?');
  if (parts.length !== 5) throw new HeaderParseError('encoded word format invalid');
  const charset = (parts[1] as string).split('*')[0] as string;
  const cte = (parts[2] as string).toLowerCase();
  // eslint-disable-next-line no-control-regex
  if (/[^\x00-\x7f\udc80-\udcff]/.test(parts[3] as string)) throw new HeaderParseError('encoded word format invalid');
  const raw = hvEscapedBytes(parts[3] as string);
  let bytes: Uint8Array;
  if (cte === 'q') {
    const spaced = Buffer.from(raw.toString('latin1').replace(/_/g, ' '), 'latin1').toString('latin1');
    bytes = Buffer.from(spaced.replace(/=([a-fA-F0-9]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))), 'latin1');
  } else if (cte === 'b') bytes = hvDecodeB(raw);
  else throw new HeaderParseError('encoded word format invalid');
  const module = pyCodecModule(charset);
  // Codecs that exist and refuse (`idna`, `punycode` on most input, `undefined`) raise a
  // `ValueError` the caller restates as an invalid encoded word.
  if (module === 'undefined' || module === 'idna') throw new HeaderParseError('encoded word format invalid');
  if (module === null) {
    let out = '';
    for (const b of bytes) out += b < 0x80 ? String.fromCharCode(b) : String.fromCharCode(0xdc00 + b);
    return out;
  }
  return decodeCharset(bytes, charset);
}

/** `get_encoded_word`. */
function hvEncodedWord(value: string): [HvTok, string] {
  if (!value.startsWith('=?')) throw new HeaderParseError('expected encoded word');
  const body = value.slice(2);
  const cut = body.indexOf('?=');
  if (cut < 0) throw new HeaderParseError('expected encoded word');
  let tok = body.slice(0, cut);
  let remainder: string | null = body.slice(cut + 2);
  const hex = /^[0-9a-fA-F]{2}/;
  if (remainder.length > 1 && hex.test(remainder) && tok.split('?').length - 1 < 2) {
    const c2 = remainder.indexOf('?=');
    const rest = c2 < 0 ? remainder : remainder.slice(0, c2);
    tok = `${tok}?=${rest}`;
    remainder = c2 < 0 ? '' : remainder.slice(c2 + 2);
  }
  let text = hvDecodeEw(`=?${tok}?=`);
  const ew = list('encoded-word');
  while (text) {
    if (HV_WSP.includes(text[0] as string)) {
      const [t, rest] = hvFws(text);
      ew.items.push(t);
      text = rest;
      continue;
    }
    const [chars, rest] = hvSplitWsp(text);
    ew.items.push(term(chars, 'vtext'));
    text = rest;
  }
  return [ew, remainder];
}

function hvQcontent(value: string): [HvTok, string] {
  const [ptext, rest] = hvPtext(value, '"');
  return [term(ptext, 'ptext'), rest];
}

function hvAtext(value: string): [HvTok, string] {
  let n = 0;
  while (n < value.length && !HV_ATOM_ENDS.includes(value[n] as string)) n += 1;
  if (n === 0) throw new HeaderParseError('expected atext');
  return [term(value.slice(0, n), 'atext'), value.slice(n)];
}

function hvBareQuotedString(value: string): [HvTok, string] {
  if (!value || value[0] !== '"') throw new HeaderParseError('expected \'"\'');
  const bare = list('bare-quoted-string');
  value = value.slice(1);
  if (value && value[0] === '"') {
    const [t, rest] = hvQcontent(value);
    bare.items.push(t);
    value = rest;
  }
  while (value && value[0] !== '"') {
    let t: HvTok;
    if (HV_WSP.includes(value[0] as string)) [t, value] = hvFws(value);
    else if (value.startsWith('=?')) {
      let validEw = false;
      try {
        [t, value] = hvEncodedWord(value);
        validEw = true;
      } catch (e) {
        if (!(e instanceof HeaderParseError)) throw e;
        [t, value] = hvQcontent(value);
      }
      if (validEw && bare.items.length > 1) {
        const last = bare.items[bare.items.length - 1] as HvTok;
        if (last.type === 'fws' && (bare.items[bare.items.length - 2] as HvTok).type === 'encoded-word') {
          bare.items[bare.items.length - 1] = term((last as HvTerm).text, 'fws', 'e');
        }
      }
    } else [t, value] = hvQcontent(value);
    bare.items.push(t);
  }
  if (!value) return [bare, value];
  return [bare, value.slice(1)];
}

function hvComment(value: string): [HvTok, string] {
  if (value && value[0] !== '(') throw new HeaderParseError("expected '('");
  const comment = list('comment');
  value = value.slice(1);
  while (value && value[0] !== ')') {
    let t: HvTok;
    if (HV_WSP.includes(value[0] as string)) [t, value] = hvFws(value);
    else if (value[0] === '(') [t, value] = hvComment(value);
    else {
      const [ptext, rest] = hvPtext(value, '()');
      t = term(ptext, 'ptext', 'w');
      value = rest;
    }
    comment.items.push(t);
  }
  if (!value) return [comment, value];
  return [comment, value.slice(1)];
}

function hvCfws(value: string): [HvTok, string] {
  const cfws = list('cfws');
  while (startsIn(value, HV_CFWS_LEADER)) {
    let t: HvTok;
    if (HV_WSP.includes(value[0] as string)) [t, value] = hvFws(value);
    else [t, value] = hvComment(value);
    cfws.items.push(t);
  }
  return [cfws, value];
}

function hvQuotedString(value: string): [HvList, string] {
  const qs = list('quoted-string');
  let t: HvTok;
  if (startsIn(value, HV_CFWS_LEADER)) {
    [t, value] = hvCfws(value);
    qs.items.push(t);
  }
  [t, value] = hvBareQuotedString(value);
  qs.items.push(t);
  if (startsIn(value, HV_CFWS_LEADER)) {
    [t, value] = hvCfws(value);
    qs.items.push(t);
  }
  return [qs, value];
}

function hvAtom(value: string): [HvTok, string] {
  const atom = list('atom');
  let t: HvTok;
  if (startsIn(value, HV_CFWS_LEADER)) {
    [t, value] = hvCfws(value);
    atom.items.push(t);
  }
  if (startsIn(value, HV_ATOM_ENDS)) throw new HeaderParseError('expected atom');
  if (value.startsWith('=?')) {
    try {
      [t, value] = hvEncodedWord(value);
    } catch (e) {
      if (!(e instanceof HeaderParseError)) throw e;
      [t, value] = hvAtext(value);
    }
  } else [t, value] = hvAtext(value);
  atom.items.push(t);
  if (startsIn(value, HV_CFWS_LEADER)) {
    [t, value] = hvCfws(value);
    atom.items.push(t);
  }
  return [atom, value];
}

/** `get_word`. */
function hvWord(value: string): [HvList, string] {
  let leader: HvTok | null = null;
  if (HV_CFWS_LEADER.includes(value[0] as string)) [leader, value] = hvCfws(value);
  if (!value) throw new HeaderParseError("Expected 'atom' or 'quoted-string' but found nothing.");
  let token: HvList;
  if (value[0] === '"') [token, value] = hvQuotedString(value);
  else if (HV_SPECIALS.includes(value[0] as string)) throw new HeaderParseError('Expected atom or quoted-string');
  else [token, value] = hvAtom(value) as [HvList, string];
  if (leader !== null) token.items.unshift(leader);
  return [token, value];
}

/** `get_phrase`. */
function hvPhrase(value: string): [HvTok, string] {
  const phrase = list('phrase');
  let t: HvTok;
  try {
    [t, value] = hvWord(value);
    phrase.items.push(t);
  } catch (e) {
    if (!(e instanceof HeaderParseError)) throw e;
  }
  while (value && !HV_PHRASE_ENDS.includes(value[0] as string)) {
    if (value[0] === '.') {
      phrase.items.push(term('.', 'dot'));
      value = value.slice(1);
    } else {
      try {
        [t, value] = hvWord(value);
      } catch (e) {
        if (!(e instanceof HeaderParseError)) throw e;
        if (HV_CFWS_LEADER.includes(value[0] as string)) [t, value] = hvCfws(value);
        else throw e;
      }
      phrase.items.push(t);
    }
  }
  return [phrase, value];
}

function hvRun(value: string, ends: string, type: string): [HvTok, string] {
  let n = 0;
  while (n < value.length && !ends.includes(value[n] as string)) n += 1;
  if (n === 0) throw new HeaderParseError(`expected ${type}`);
  return [term(value.slice(0, n), type), value.slice(n)];
}

/** `get_token`, `get_attribute`, `get_extended_attribute`: [CFWS] 1*text [CFWS]. */
function hvCfwsWrapped(value: string, ends: string, textType: string, listType: string): [HvList, string] {
  const out = list(listType);
  let t: HvTok;
  if (startsIn(value, HV_CFWS_LEADER)) {
    [t, value] = hvCfws(value);
    out.items.push(t);
  }
  if (startsIn(value, ends)) throw new HeaderParseError('expected token');
  [t, value] = hvRun(value, ends, textType);
  out.items.push(t);
  if (startsIn(value, HV_CFWS_LEADER)) {
    [t, value] = hvCfws(value);
    out.items.push(t);
  }
  return [out, value];
}
const hvToken = (v: string) => hvCfwsWrapped(v, HV_TOKEN_ENDS, 'ttext', 'token');
const hvAttribute = (v: string) => hvCfwsWrapped(v, HV_ATTRIBUTE_ENDS, 'attrtext', 'attribute');
const hvExtendedAttribute = (v: string) => hvCfwsWrapped(v, HV_EXTENDED_ATTRIBUTE_ENDS, 'extended-attrtext', 'attribute');

function hvSection(value: string): [HvList, string] {
  const section = list('section');
  if (!value || value[0] !== '*') throw new HeaderParseError('Expected section');
  section.items.push(term('*', 'section-marker'));
  value = value.slice(1);
  if (!value || !/[0-9]/.test(value[0] as string)) throw new HeaderParseError('Expected section number');
  let digits = '';
  while (value && /[0-9]/.test(value[0] as string)) {
    digits += value[0];
    value = value.slice(1);
  }
  section.number = Number.parseInt(digits, 10);
  section.items.push(term(digits, 'digits'));
  return [section, value];
}

function hvGetValue(value: string): [HvList, string] {
  const v = list('value');
  if (!value) throw new HeaderParseError('Expected value but found end of string');
  let leader: HvTok | null = null;
  if (HV_CFWS_LEADER.includes(value[0] as string)) [leader, value] = hvCfws(value);
  if (!value) throw new HeaderParseError('Expected value but found only cfws');
  let token: HvList;
  if (value[0] === '"') [token, value] = hvQuotedString(value);
  else [token, value] = hvExtendedAttribute(value);
  if (leader !== null) token.items.unshift(leader);
  v.items.push(token);
  return [v, value];
}

/** `get_parameter`. */
function hvParameter(value: string): [HvList, string] {
  const param: HvList = { t: 'list', type: 'parameter', items: [], sectioned: false, extended: false, charset: 'us-ascii' };
  let token: HvTok | null;
  [token, value] = hvAttribute(value);
  param.items.push(token);
  if (!value || value[0] === ';') return [param, value];
  if (value[0] === '*') {
    try {
      [token, value] = hvSection(value);
      param.sectioned = true;
      param.items.push(token);
    } catch (e) {
      if (!(e instanceof HeaderParseError)) throw e;
    }
    if (!value) throw new HeaderParseError('Incomplete parameter');
    if (value[0] === '*') {
      param.items.push(term('*', 'extended-parameter-marker'));
      value = value.slice(1);
      param.extended = true;
    }
  }
  // `value[0]` of an empty string: `charset*` with nothing after it (J103-A4, U6 (c)).
  if (!value) throw new HvIndexError('string index out of range');
  if (value[0] !== '=') throw new HeaderParseError("Parameter not followed by '='");
  param.items.push(term('=', 'parameter-separator'));
  value = value.slice(1);
  if (startsIn(value, HV_CFWS_LEADER)) {
    [token, value] = hvCfws(value);
    param.items.push(token);
  }
  const sectionNumber = (): number => (param.sectioned ? ((param.items[1] as HvList).number as number) : 0);
  let remainder: string | null = null;
  let appendto: HvList = param;
  if (param.extended && value && value[0] === '"') {
    const [qstring, rest] = hvQuotedString(value);
    remainder = rest;
    const inner = hvStripped(qstring) as string;
    let semiValid = false;
    if (sectionNumber() === 0) {
      if (inner && inner[0] === "'") semiValid = true;
      else {
        const [, after] = hvRun(inner, HV_ATTRIBUTE_ENDS, 'attrtext');
        if (after && after[0] === "'") semiValid = true;
      }
    } else {
      try {
        const [, after] = hvRun(inner, HV_EXTENDED_ATTRIBUTE_ENDS, 'extended-attrtext');
        if (!after) semiValid = true;
      } catch {
        // a bare `except:` on the reference
      }
    }
    if (semiValid) {
      param.items.push(qstring);
      for (const t of qstring.items) {
        if (t.type === 'bare-quoted-string') {
          (t as HvList).items = [];
          appendto = t as HvList;
          break;
        }
      }
      value = inner;
    } else remainder = null;
  }
  if (value && value[0] === "'") token = null;
  else [token, value] = hvGetValue(value);
  if (!param.extended || sectionNumber() > 0) {
    if (!value || value[0] !== "'") {
      appendto.items.push(token as HvTok);
      if (remainder !== null) value = remainder;
      return [param, value];
    }
  }
  if (!value) {
    appendto.items.push(token as HvTok);
    if (remainder === null) return [param, value];
  } else {
    if (token !== null) {
      const items = (token as HvList).items;
      let t = items[items.length - 1] as HvTok;
      for (const x of items) {
        if (x.type === 'extended-attrtext') {
          t = x;
          break;
        }
      }
      appendto.items.push(t);
      param.charset = hvValue(t);
    }
    if (value[0] !== "'") throw new HeaderParseError('Expected RFC2231 char/lang encoding delimiter');
    appendto.items.push(term("'", 'RFC2231-delimiter'));
    value = value.slice(1);
    if (value && value[0] !== "'") {
      [token, value] = hvRun(value, HV_ATTRIBUTE_ENDS, 'attrtext');
      appendto.items.push(token);
      if (!value || value[0] !== "'") throw new HeaderParseError('Expected RFC2231 char/lang encoding delimiter');
    }
    appendto.items.push(term("'", 'RFC2231-delimiter'));
    value = value.slice(1);
  }
  if (remainder !== null) {
    const v = list('value');
    while (value) {
      let t: HvTok;
      if (HV_WSP.includes(value[0] as string)) [t, value] = hvFws(value);
      else if (value[0] === '"') {
        t = term('"', 'DQUOTE');
        value = value.slice(1);
      } else [t, value] = hvQcontent(value);
      v.items.push(t);
    }
    token = v;
  } else [token, value] = hvGetValue(value);
  appendto.items.push(token);
  if (remainder !== null) value = remainder;
  return [param, value];
}

/** `get_invalid_parameter`. */
function hvInvalidParameter(value: string): [HvList, string] {
  const invalid = list('invalid-parameter');
  while (value && value[0] !== ';') {
    if (HV_PHRASE_ENDS.includes(value[0] as string)) {
      invalid.items.push(term(value[0] as string, 'misplaced-special'));
      value = value.slice(1);
    } else {
      let t: HvTok;
      [t, value] = hvPhrase(value);
      invalid.items.push(t);
    }
  }
  return [invalid, value];
}

/** `parse_mime_parameters`. */
function hvMimeParameters(value: string): HvList {
  const mp = list('mime-parameters');
  while (value) {
    try {
      let t: HvTok;
      [t, value] = hvParameter(value);
      mp.items.push(t);
    } catch (e) {
      if (!(e instanceof HeaderParseError)) throw e;
      let leader: HvTok | null = null;
      if (HV_CFWS_LEADER.includes(value[0] as string)) [leader, value] = hvCfws(value);
      if (!value) {
        mp.items.push(leader as HvTok);
        return mp;
      }
      if (value[0] === ';') {
        if (leader !== null) mp.items.push(leader);
      } else {
        let t: HvList;
        [t, value] = hvInvalidParameter(value);
        if (leader !== null && (leader as HvList).items.length > 0) t.items.unshift(leader);
        mp.items.push(t);
      }
    }
    if (value && value[0] !== ';') {
      const param = mp.items[mp.items.length - 1] as HvList;
      param.type = 'invalid-parameter';
      let t: HvList;
      [t, value] = hvInvalidParameter(value);
      for (const item of t.items) param.items.push(item);
    }
    if (value) {
      mp.items.push(term(';', 'parameter-separator'));
      value = value.slice(1);
    }
  }
  return mp;
}

/** `MimeParameters.params`, the RFC 2231 joining included. */
function hvParams(mp: HvList): [string, string][] {
  const byName = new Map<string, [number, HvList][]>();
  for (const tok of mp.items) {
    if (!tok.type.endsWith('parameter') || tok.t !== 'list') continue;
    if ((tok.items[0] as HvTok).type !== 'attribute') continue;
    const name = pyStrip(hvValue(tok.items[0] as HvTok));
    if (!byName.has(name)) byName.set(name, []);
    const num = tok.sectioned ? ((tok.items[1] as HvList).number as number) : 0;
    (byName.get(name) as [number, HvList][]).push([num, tok]);
  }
  const out: [string, string][] = [];
  for (const [name, found] of byName) {
    let parts = [...found].sort((a, b) => a[0] - b[0]);
    const first = (parts[0] as [number, HvList])[1];
    const charset = first.charset ?? 'us-ascii';
    if (!first.extended && parts.length > 1 && (parts[1] as [number, HvList])[0] === 0) parts = parts.slice(0, 1);
    const values: string[] = [];
    let i = 0;
    for (const [num, param] of parts) {
      if (num !== i && !param.extended) continue;
      i += 1;
      let value = hvParamValue(param);
      if (param.extended) value = hvUnquoteExtended(value, charset);
      values.push(value);
    }
    out.push([name, values.join('')]);
  }
  return out;
}

/** `Parameter.param_value`. */
function hvParamValue(param: HvList): string {
  for (const tok of param.items) {
    if (tok.type === 'value') return hvStripped(tok) ?? '';
    if (tok.type === 'quoted-string' && tok.t === 'list') {
      for (const t of tok.items) {
        if (t.type === 'bare-quoted-string' && t.t === 'list') {
          for (const v of t.items) if (v.type === 'value') return hvStripped(v) ?? '';
        }
      }
    }
  }
  return '';
}

/** `urllib.parse.unquote_to_bytes` then `.decode(charset, 'surrogateescape')` (or the fallbacks). */
function hvUnquoteExtended(value: string, charset: string): string {
  // eslint-disable-next-line no-control-regex
  if (/[^\x00-\x7f]/.test(value)) {
    // `unquote_to_bytes` of a str holding surrogates raises UnicodeEncodeError; the reference
    // then unquotes as latin-1, which keeps the surrogates (non-ASCII: no charset).
    return value.replace(/%([0-9a-fA-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  }
  const bytes = Buffer.from(value.replace(/%([0-9a-fA-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))), 'latin1');
  const module = pyCodecModule(charset);
  if (module === null) {
    let out = '';
    for (const b of bytes) out += b < 0x80 ? String.fromCharCode(b) : String.fromCharCode(0xdc00 + b);
    return out;
  }
  hvSurrogateescapeRaises(bytes, module);
  return decodeCharset(bytes, charset);
}

/**
 * `bytes.decode(<utf-16 / utf-32 module>, 'surrogateescape')` raises when a sequence it cannot
 * decode holds a byte below 0x80 (the handler escapes only 0x80-0xFF), and nothing catches that
 * `UnicodeDecodeError` before it leaves `email`'s parse. Measured: `charset*=utf-16''%00c%00p`
 * (a truncated last unit) raises out of `extract` on the reference.
 */
function hvSurrogateescapeRaises(bytes: Uint8Array, module: string): void {
  const fail = (): never => {
    const err = new Error(`'${module.replace(/_/g, '-')}' codec can't decode bytes`);
    err.name = 'UnicodeDecodeError';
    throw err;
  };
  const low = (a: number, b: number): boolean => bytes.subarray(a, b).some((x) => x < 0x80);
  if (module.startsWith('utf_16')) {
    let at = 0;
    let little = module !== 'utf_16_be';
    if (module === 'utf_16' && bytes.length >= 2) {
      if (bytes[0] === 0xff && bytes[1] === 0xfe) at = 2;
      else if (bytes[0] === 0xfe && bytes[1] === 0xff) {
        at = 2;
        little = false;
      }
    }
    const unit = (k: number): number => (little ? (bytes[k] as number) | ((bytes[k + 1] as number) << 8) : ((bytes[k] as number) << 8) | (bytes[k + 1] as number));
    while (at + 1 < bytes.length) {
      const u = unit(at);
      if (u >= 0xd800 && u <= 0xdbff) {
        if (at + 3 < bytes.length) {
          const v = unit(at + 2);
          if (v >= 0xdc00 && v <= 0xdfff) {
            at += 4;
            continue;
          }
          if (low(at, at + 2)) fail();
          at += 2;
          continue;
        }
        // a high surrogate at the end: truncated data, the rest of the input
        if (low(at, bytes.length)) fail();
        return;
      }
      if (u >= 0xdc00 && u <= 0xdfff && low(at, at + 2)) fail();
      at += 2;
    }
    if (at < bytes.length && low(at, bytes.length)) fail();
  } else if (module.startsWith('utf_32')) {
    let at = 0;
    let little = module !== 'utf_32_be';
    if (module === 'utf_32' && bytes.length >= 4) {
      if (bytes[0] === 0xff && bytes[1] === 0xfe && bytes[2] === 0 && bytes[3] === 0) at = 4;
      else if (bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 0xfe && bytes[3] === 0xff) {
        at = 4;
        little = false;
      }
    }
    for (; at + 3 < bytes.length; at += 4) {
      const b = bytes.subarray(at, at + 4);
      const cp = little ? ((b[3] as number) * 2 ** 24 + ((b[2] as number) << 16) + ((b[1] as number) << 8) + (b[0] as number)) : ((b[0] as number) * 2 ** 24 + ((b[1] as number) << 16) + ((b[2] as number) << 8) + (b[3] as number));
      if ((cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) && low(at, at + 4)) fail();
    }
    if (at < bytes.length && low(at, bytes.length)) fail();
  }
}

/** `_find_mime_parameters`. */
function hvFindMimeParameters(ctype: HvList, value: string): void {
  while (value && value[0] !== ';') {
    if (HV_PHRASE_ENDS.includes(value[0] as string)) {
      ctype.items.push(term(value[0] as string, 'misplaced-special'));
      value = value.slice(1);
    } else {
      let t: HvTok;
      [t, value] = hvPhrase(value);
      ctype.items.push(t);
    }
  }
  if (!value) return;
  ctype.items.push(term(';', 'parameter-separator'));
  ctype.items.push(hvMimeParameters(value.slice(1)));
}

/** `parse_content_type_header`. */
function hvContentType(value: string): HvList {
  const ctype = list('content-type');
  if (!value) return ctype;
  let token: HvList;
  try {
    [token, value] = hvToken(value);
  } catch (e) {
    if (!(e instanceof HeaderParseError)) throw e;
    hvFindMimeParameters(ctype, value);
    return ctype;
  }
  ctype.items.push(token);
  if (!value || value[0] !== '/') {
    if (value) hvFindMimeParameters(ctype, value);
    return ctype;
  }
  ctype.items.push(term('/', 'content-type-separator'));
  value = value.slice(1);
  try {
    [token, value] = hvToken(value);
  } catch (e) {
    if (!(e instanceof HeaderParseError)) throw e;
    hvFindMimeParameters(ctype, value);
    return ctype;
  }
  ctype.items.push(token);
  if (!value) return ctype;
  if (value[0] !== ';') {
    if (value) hvFindMimeParameters(ctype, value);
    return ctype;
  }
  ctype.items.push(term(';', 'parameter-separator'));
  ctype.items.push(hvMimeParameters(value.slice(1)));
  return ctype;
}

/**
 * The `Content-Type` value as `policy.default` hands it to `get_param`: the header's bytes (one
 * character per byte here) escaped as `message_from_bytes` escapes them, parsed, rendered, and
 * `utils._sanitize`d (the escaped bytes decoded as UTF-8 with replacement).
 */
function renderedContentType(raw: string): string {
  let escaped = '';
  for (const ch of raw) {
    const c = ch.charCodeAt(0);
    escaped += c >= 0x80 && c <= 0xff ? String.fromCharCode(0xdc00 + c) : ch;
  }
  const rendered = hvStr(hvContentType(escaped));
  if (!/[\udc80-\udcff]/.test(rendered)) return rendered;
  return decodeUtf8(hvEscapedBytes(rendered));
}

/** `email.utils.unquote`. */
function pyUnquote(value: string): string {
  if (value.length > 1) {
    if (value.startsWith('"') && value.endsWith('"')) return value.slice(1, -1).replace(/\\\\/g, '\\').replace(/\\"/g, '"');
    if (value.startsWith('<') && value.endsWith('>')) return value.slice(1, -1);
  }
  return value;
}

/** `email.utils.quote`. */
const pyQuote = (value: string): string => value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

type PolicyParam = string | [string | null, string | null, string];

/** `urllib.parse.unquote(s, encoding="latin-1")`: each `%XX` the byte it names, as one character. */
const unquoteLatin1 = (s: string): string => s.replace(/%([0-9a-fA-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));

/**
 * `Message.get_param(name)` over the rendered header (G8 DC6): compat32's `_parseparam`, then
 * `utils.decode_params` (RFC 2231 continuations joined, appended AFTER the plain parameters), then
 * `_unquotevalue`. An RFC 2231 value answers the `(charset, language, value)` triple.
 */
function policyParam(value: string, name: string): PolicyParam | undefined {
  const params: [string, string][] = parseParam(value).map((p) => {
    const eq = p.indexOf('=');
    return eq >= 0 ? [pyStrip(p.slice(0, eq)), pyStrip(p.slice(eq + 1))] : [pyStrip(p), ''];
  });
  if (params.length === 0) return undefined;
  const out: [string, PolicyParam][] = [params[0] as [string, string]];
  const rfc2231 = new Map<string, [number | null, string, boolean][]>();
  for (const [key, raw] of params.slice(1)) {
    const encoded = key.endsWith('*');
    const val = pyUnquote(raw);
    const mo = /^([A-Za-z0-9_]+)\*(([0-9]+)\*?)?$/.exec(key);
    if (mo) {
      const num = mo[3] === undefined ? null : Number.parseInt(mo[3], 10);
      const base = mo[1] as string;
      if (!rfc2231.has(base)) rfc2231.set(base, []);
      (rfc2231.get(base) as [number | null, string, boolean][]).push([num, val, encoded]);
    } else out.push([key, `"${pyQuote(val)}"`]);
  }
  for (const [key, continuations] of rfc2231) {
    // `continuations.sort()`: tuples, so `None` against an int is a TypeError on the reference.
    const nums = continuations.map((c) => c[0]);
    if (nums.some((n) => n === null) && nums.some((n) => n !== null)) {
      const err = new Error("'<' not supported between instances of 'int' and 'NoneType'");
      err.name = 'TypeError';
      throw err;
    }
    continuations.sort((a, b) => {
      if (a[0] !== b[0]) return (a[0] as number) - (b[0] as number);
      if (a[1] !== b[1]) return a[1] < b[1] ? -1 : 1;
      return Number(a[2]) - Number(b[2]);
    });
    let extended = false;
    const joined = continuations
      .map(([, text, encoded]) => {
        if (!encoded) return text;
        extended = true;
        return unquoteLatin1(text);
      })
      .join('');
    const quoted = pyQuote(joined);
    if (extended) {
      const first = quoted.indexOf("'");
      const second = first < 0 ? -1 : quoted.indexOf("'", first + 1);
      if (second < 0) out.push([key, [null, null, `"${quoted}"`]]);
      else out.push([key, [quoted.slice(0, first), quoted.slice(first + 1, second), `"${quoted.slice(second + 1)}"`]]);
    } else out.push([key, `"${quoted}"`]);
  }
  for (const [key, val] of out) {
    if (key.toLowerCase() === name.toLowerCase()) return typeof val === 'string' ? pyUnquote(val) : [val[0], val[1], pyUnquote(val[2])];
  }
  return undefined;
}

function contentCharset(part: MimePart): string | undefined {
  // G8 DC6: `get_content_charset` over the header as `policy.default` renders it.
  const rendered = renderedHeader(part);
  const found = rendered === undefined ? undefined : policyParam(rendered, 'charset');
  let charset: string | undefined;
  if (Array.isArray(found)) {
    // `str(value.encode('raw-unicode-escape'), charset or 'us-ascii')`, the value on failure.
    const [pcharset, , text] = found;
    const label = pcharset || 'us-ascii';
    charset = text;
    // eslint-disable-next-line no-control-regex
    if (pyCodecModule(label) !== null && !/[^\x00-\xff]/.test(text)) charset = decodeCharset(Buffer.from(text, 'latin1'), label);
  } else charset = found;
  if (charset === undefined) return undefined;
  // eslint-disable-next-line no-control-regex
  if (/[^\x00-\x7f]/.test(charset)) return undefined;
  return charset.toLowerCase();
}

/** `bytes(text, 'raw-unicode-escape')`: a character below U+0100 its byte, any other `\\uXXXX` / `\\UXXXXXXXX`. */
function rawUnicodeEscape(text: string): Buffer {
  let out = '';
  for (const ch of text) {
    const cp = ch.codePointAt(0) as number;
    if (cp < 0x100) out += ch;
    else if (cp < 0x10000) out += `\\u${cp.toString(16).padStart(4, '0')}`;
    else out += `\\U${cp.toString(16).padStart(8, '0')}`;
  }
  return Buffer.from(out, 'latin1');
}

/**
 * `get_boundary()` (J103-A4, J102-A U6 (b)): `get_param('boundary')` over the RENDERED header (G8
 * DC6's `policyParam`), then `utils.collapse_rfc2231_value` (an RFC 2231 value decoded through its
 * charset with replacement, `us-ascii` when it names none, the text unquoted when the charset is
 * unknown; any other value unquoted once more) and `rstrip()`. Until J103-A4 this was compat32's
 * `get_param` over the raw header, so `boundary=b (c)` was `b (c)` and `boundary*=utf-8''b` none.
 */
function boundaryOf(part: MimePart): string | undefined {
  const rendered = renderedHeader(part);
  if (rendered === undefined) return undefined;
  const found = policyParam(rendered, 'boundary');
  if (found === undefined) return undefined;
  let collapsed: string;
  if (Array.isArray(found)) {
    const [charset, , text] = found;
    const label = charset ?? 'us-ascii';
    collapsed = pyCodecModule(label) === null ? pyUnquote(text) : decodeCharset(rawUnicodeEscape(text), label);
  } else collapsed = pyUnquote(found);
  return pyRstrip(collapsed);
}

/** `binascii.a2b_qp(data, header=False)`, i.e. `quopri.decodestring`. */
export function decodeQuotedPrintable(data: Uint8Array): Buffer {
  const out: number[] = [];
  const n = data.length;
  let i = 0;
  const isHex = (b: number) => (b >= 0x30 && b <= 0x39) || (b >= 0x41 && b <= 0x46) || (b >= 0x61 && b <= 0x66);
  while (i < n) {
    const b = data[i] as number;
    if (b === 0x3d) {
      i += 1;
      if (i >= n) break;
      const c = data[i] as number;
      if (c === 0x0a || c === 0x0d) {
        if (c !== 0x0a) while (i < n && data[i] !== 0x0a) i += 1;
        if (i < n) i += 1;
      } else if (c === 0x3d) {
        out.push(0x3d);
        i += 1;
      } else if (i + 1 < n && isHex(c) && isHex(data[i + 1] as number)) {
        out.push(parseInt(String.fromCharCode(c, data[i + 1] as number), 16));
        i += 2;
      } else {
        out.push(0x3d);
      }
    } else {
      out.push(b);
      i += 1;
    }
  }
  return Buffer.from(out);
}

/** `binascii.Error`, which is a `ValueError`. */
class BinasciiError extends Error {}

/**
 * `binascii.a2b_uu(line)`: one uuencoded line to its bytes, in the C module's own steps.
 *
 * The first character is the byte count; each following character carries six bits, a line
 * end or a line that ran out counts as zero ("some spaces got eaten at end-of-line"); a
 * character outside `' '..'\x60'` is "Illegal char"; and whatever is left after the count
 * is satisfied must be space, backtick or a line end, or it is "Trailing garbage".
 */
export function a2bUu(line: Uint8Array): Buffer {
  // An empty line is 32 zero bytes on the reference (measured: `a2b_uu(b'')`), the count a
  // missing first character implies — the same answer as a NUL first character.
  let binLen = line.length === 0 ? 32 : ((line[0] as number) - 0x20) & 0x3f;
  const out: number[] = [];
  let i = 1;
  let leftchar = 0;
  let leftbits = 0;
  for (; binLen > 0; i += 1) {
    let ch: number;
    if (i >= line.length) ch = 0;
    else {
      ch = line[i] as number;
      if (ch === 0x0a || ch === 0x0d) ch = 0;
      else {
        if (ch < 0x20 || ch > 0x20 + 64) throw new BinasciiError('Illegal char');
        ch = (ch - 0x20) & 0x3f;
      }
    }
    leftchar = (leftchar << 6) | ch;
    leftbits += 6;
    if (leftbits >= 8) {
      leftbits -= 8;
      out.push((leftchar >> leftbits) & 0xff);
      leftchar &= (1 << leftbits) - 1;
      binLen -= 1;
    }
  }
  for (; i < line.length; i += 1) {
    const ch = line[i] as number;
    if (ch !== 0x20 && ch !== 0x20 + 64 && ch !== 0x0a && ch !== 0x0d) throw new BinasciiError('Trailing garbage');
  }
  return Buffer.from(out);
}

/** `bytes.splitlines()`: `\n`, `\r` and `\r\n` split, no trailing empty line. */
function bytesSplitlines(data: Buffer): Buffer[] {
  const out: Buffer[] = [];
  let start = 0;
  for (let i = 0; i < data.length; i += 1) {
    const b = data[i];
    if (b === 0x0a || b === 0x0d) {
      out.push(data.subarray(start, i));
      if (b === 0x0d && data[i + 1] === 0x0a) i += 1;
      start = i + 1;
    }
  }
  if (start < data.length) out.push(data.subarray(start));
  return out;
}

/**
 * `email.message._decode_uu`: the lines between `begin <octal mode> ...` and `end`, or
 * `ValueError` — which `get_payload` answers with the payload UNDECODED.
 *
 * `begin` must start the line and its mode must parse in base 8; a blank line before `end`
 * is "Truncated input"; `end` is recognised stripped of ` \t\r\n\f`; and a line
 * `a2b_uu` rejects is retried cut to the length its count character implies (the workaround
 * for broken encoders that the stdlib carries by name). Measured against the reference
 * (job43 G2) on seventeen payload shapes, including the Truncated and no-`begin` ones.
 */
export function decodeUu(encoded: Buffer): Buffer {
  const lines = bytesSplitlines(encoded);
  let at = 0;
  for (;;) {
    if (at >= lines.length) throw new BinasciiError('`begin` line not found');
    const line = lines[at] as Buffer;
    at += 1;
    if (line.subarray(0, 6).toString('latin1') === 'begin ') {
      const mode = line.subarray(6).toString('latin1').split(' ')[0] as string;
      // `int(mode, base=8)`: a sign, optional `0o`, octal digits with single underscores.
      if (/^[ \t\n\x0b\x0c\r]*[+-]?(?:0[oO]_?)?[0-7]+(?:_[0-7]+)*[ \t\n\x0b\x0c\r]*$/.test(mode)) break;
    }
  }
  const out: Buffer[] = [];
  for (; at < lines.length; at += 1) {
    const line = lines[at] as Buffer;
    if (line.length === 0) throw new BinasciiError('Truncated input');
    if (line.toString('latin1').replace(/^[ \t\r\n\f]+|[ \t\r\n\f]+$/g, '') === 'end') break;
    try {
      out.push(a2bUu(line));
    } catch (err) {
      if (!(err instanceof BinasciiError)) throw err;
      const nbytes = Math.floor(((((line[0] as number) - 32) & 63) * 4 + 5) / 3);
      out.push(a2bUu(line.subarray(0, nbytes)));
    }
  }
  return Buffer.concat(out);
}

/**
 * The `Content-Transfer-Encoding` as `policy.default` reads it (`get('content-transfer-encoding').cte`):
 * the header's first token, `7bit` when it has none. What follows the token is only a defect.
 */
function transferEncoding(raw: string | undefined): string {
  if (!raw) return '7bit';
  try {
    return pyStrip(hvValue(hvToken(raw)[0])).toLowerCase();
  } catch (err) {
    if (err instanceof HeaderParseError) return '7bit';
    throw err;
  }
}

/** `Message.get_payload(decode=True)` for a leaf; `null` for a multipart the way it is there. */
function decodedPayload(part: MimePart): Buffer | null {
  if (part.body === null) return null;
  const raw = Buffer.from(part.body, 'latin1');
  const cte = transferEncoding(part.transferEncoding);
  if (cte === 'quoted-printable') return decodeQuotedPrintable(raw);
  if (['x-uuencode', 'uuencode', 'uue', 'x-uue'].includes(cte)) {
    // `except ValueError: return bpayload` — a payload that will not decode is handed back
    // as it is, `begin` line and all, and read as text.
    try {
      return decodeUu(raw);
    } catch (err) {
      if (err instanceof BinasciiError) return raw;
      throw err;
    }
  }
  if (cte === 'base64') {
    // `decode_b(b''.join(payload.splitlines()))`. A whole body is `Buffer`'s own work; a broken one
    // (other characters, no padding, a length no bytes have) is read by CPython's rules.
    const joined = part.body.replace(/[\r\n]+/g, '');
    const other = joined.search(/[^A-Za-z0-9+/]/);
    const over = joined.length % 4;
    if (over === 0 && (other < 0 || /^={1,2}$/.test(joined.slice(other)))) return Buffer.from(joined, 'base64');
    // One character over whole groups is a body cut short: `email` hands back the base64 itself
    // there, and both packages read the text up to the cut. A short run may be a word: as `email`.
    if (over === 1 && other < 0 && joined.length > 40) return Buffer.from(joined.slice(0, -1), 'base64');
    return Buffer.from(hvDecodeB(Buffer.from(joined, 'latin1')));
  }
  return raw;
}

const HEADER_LINE = /^(From |[\x21-\x39\x3b-\x7e]*:|[\t ])/;

/** Where each line of `text` starts, and its end: `\n`, `\r\n` and a lone `\r` end a line. */
function lineStarts(text: string): Uint32Array {
  const ends = (at: number): boolean => {
    const code = text.charCodeAt(at);
    return code === 10 || (code === 13 && text.charCodeAt(at + 1) !== 10);
  };
  let count = 1;
  for (let i = 0; i < text.length; i += 1) if (ends(i)) count += 1;
  const starts = new Uint32Array(count + 1);
  let next = 1;
  for (let i = 0; i < text.length; i += 1) {
    if (!ends(i)) continue;
    starts[next] = i + 1;
    next += 1;
  }
  starts[count] = text.length;
  return starts[count - 1] === text.length ? starts.subarray(0, count) : starts;
}

function stripEol(text: string): string {
  if (text.endsWith('\r\n')) return text.slice(0, -2);
  return text.endsWith('\n') || text.endsWith('\r') ? text.slice(0, -1) : text;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** What one message may hold (`MIME_LIMITS` of `doclimits.ts`). */
export interface MimeLimits {
  readonly parts: number;
  readonly depth: number;
  readonly lines: number;
  readonly header: number;
  readonly headers: number;
  readonly marks: number;
  readonly comments: number;
}

/** A message past one of its limits: `message` is what it is, for the reader's refusal. */
class MimeTooMuch extends Error {}

/** `email.feedparser` for what `extract_mhtml` walks: headers, multipart, message/*. */
class MimeParser {
  private readonly starts: Uint32Array;
  private readonly seen = new Set<string>();
  private parts = 0;
  private headers = 0;
  private marks = 0;
  /** `FeedParser._last`: the part whose last line end belongs to the boundary after it. */
  private last: MimePart | undefined;

  constructor(
    private readonly text: string,
    private readonly limits: MimeLimits,
  ) {
    this.starts = lineStarts(text);
  }

  root(): MimePart {
    return this.message(0, this.starts.length - 1, 'text/plain', 1, false);
  }

  private slice(from: number, to: number): string {
    return this.text.slice(this.starts[from], this.starts[to]);
  }

  private isBlank(line: number): boolean {
    const code = this.text.charCodeAt(this.starts[line] as number);
    return code === 10 || code === 13;
  }

  /** One more message `depth` deep: every line is tried against the boundary of each part around it. */
  private count(depth: number): void {
    this.parts += 1;
    if (this.parts > this.limits.parts) throw new MimeTooMuch(`of more than ${this.limits.parts} parts`);
    if (depth > this.limits.depth || depth * (this.starts.length - 1) > this.limits.lines) {
      throw new MimeTooMuch(`whose parts are nested ${depth} deep`);
    }
  }

  /** The value of one header from `source`, its lines after the name, if it is within the limits. */
  private value(source: string): string {
    const value = source.replace(/^[ \t]+/, '').replace(/[\r\n]/g, '');
    const { header, headers, marks, comments } = this.limits;
    if (value.length > header) throw new MimeTooMuch(`with a header of ${value.length} characters that says what a part is`);
    if (value.split('(').length - 1 > comments) throw new MimeTooMuch(`with more than ${comments} comments in one header`);
    if (/[0-9]{4301}/.test(value)) throw new MimeTooMuch('with a number of more than 4300 digits in a header');
    if (!this.seen.has(value)) {
      this.seen.add(value);
      this.headers += value.length;
      this.marks += value.split(/[;"]/).length - 1;
      if (this.headers > headers || this.marks > marks) {
        throw new MimeTooMuch(`with more than ${headers} characters, or ${marks} semicolons and quotes, in the headers that say what its parts are`);
      }
    }
    return value;
  }

  /** The message in lines `from` to `to`; `led` where a `From ` line of its container stands before them. */
  private message(from: number, to: number, defaultType: string, depth: number, led: boolean): MimePart {
    this.count(depth);
    const part: MimePart = { contentType: undefined, transferEncoding: undefined, body: null, children: [], defaultType };
    this.last = part;
    let at = from;
    let first = -1;
    const header = (): void => {
      if (first < 0) return;
      const source = this.slice(first, at);
      const colon = this.slice(first, first + 1).indexOf(':');
      if (source.startsWith('From ') || colon < 0) return;
      const name = source.slice(0, colon).toLowerCase();
      if (name === 'content-type') {
        const value = this.value(source.slice(colon + 1));
        part.contentType ??= value;
      } else if (name === 'content-transfer-encoding') {
        const value = this.value(source.slice(colon + 1));
        part.transferEncoding ??= value;
      }
    };
    for (; at < to; at += 1) {
      const line = this.slice(at, at + 1);
      if (!HEADER_LINE.test(line)) break;
      if (first >= 0 && (line.startsWith(' ') || line.startsWith('\t'))) continue;
      header();
      first = at;
    }
    header();
    // A `From ` line that ends the headers, and is not all of them, is the first line of the body;
    // the blank line after it is gone.
    const last = (led || first > from) && at === first + 1 ? this.slice(first, at) : '';
    const fromLine = last.startsWith('From ') ? last : '';
    if (at < to && this.isBlank(at)) at += 1;
    const maintype = contentMaintype(part);
    if (contentType(part) === 'message/delivery-status') {
      // Blocks of headers with a blank line after each, every block a message of its own.
      let start = at;
      do {
        let end = start;
        while (end < to && !this.isBlank(end)) end += 1;
        part.children.push(this.message(start, end, 'text/plain', depth + 1, start === at && fromLine !== ''));
        start = end + 1;
      } while (start < to);
      return part;
    }
    if (maintype === 'message') {
      part.children.push(this.message(at, to, 'text/plain', depth + 1, fromLine !== ''));
      return part;
    }
    const boundary = maintype === 'multipart' ? boundaryOf(part) : undefined;
    if (boundary === undefined) {
      part.body = fromLine + this.slice(at, to);
      return part;
    }
    const childDefault = contentType(part) === 'multipart/digest' ? 'message/rfc822' : 'text/plain';
    const boundaryRe = new RegExp(`^(--${escapeRegex(boundary)})(--)?([ \\t]*)(\\r\\n|\\r|\\n)?$`);
    const separator = (k: number): RegExpExecArray | null =>
      this.text.startsWith('--', this.starts[k]) ? boundaryRe.exec(this.slice(k, k + 1)) : null;
    let k = at;
    while (k < to) {
      const mo = separator(k);
      k += 1;
      if (!mo) continue;
      if (mo[2]) break;
      // A run of adjacent separator lines opens ONE part, not a part per line (`feedparser`).
      while (k < to && separator(k) !== null) k += 1;
      const start = k;
      while (k < to && separator(k) === null) k += 1;
      part.children.push(this.message(start, k, childDefault, depth + 1, false));
      // The newline before the boundary belongs to the boundary: `feedparser` strips it off the
      // last message it started, or off the epilogue of a multipart that ended after that.
      const ended = this.last as MimePart;
      if (ended.body !== null) ended.body = stripEol(ended.body);
      this.last = part;
    }
    if (part.children.length === 0) part.body = fromLine + this.slice(at, to);
    return part;
  }
}

function* walk(part: MimePart): IterableIterator<MimePart> {
  yield part;
  for (const child of part.children) yield* walk(child);
}

// ------------------------------------------------------------- J96-4: the new seam names

/** `bytes(data).count(piece)`: how often `piece` (Latin-1) stands in `data`, without overlap. */
export function countBytes(data: Uint8Array, piece: string): number {
  const first = piece.charCodeAt(0);
  const second = piece.length > 1 ? piece.charCodeAt(1) : -1;
  let count = 0;
  for (let k = 0; k < data.length; k += 1) {
    if (data[k] === first && (second < 0 || data[k + 1] === second)) count += 1;
  }
  return count;
}

/** `Path(p).stat().st_size`: the size every refusal and every ceiling names. */
export function fileSize(path: string): number {
  return statSync(pyPathStr(path)).size;
}

/**
 * Where a member's own relationships live: `posix.join(posix.dirname(m), '_rels', posix.basename(m) +
 * '.rels')`, Node's path functions, on both runtimes. One member-path rule: the owner ruled the `.`
 * / `..` segments "Node" on 2026-12-10 (G8, J98-2), and J103-A4 (J102-A U6 (d)) extends it to a
 * doubled `/` (folded) and a trailing `/` (skipped), where the Python half read `posixpath`'s answer
 * until then (`xl//worksheets/sheet1.xml`: `xl//worksheets/_rels/sheet1.xml.rels` there).
 */
export function relsMemberOf(member: string): string {
  return posix.join(posix.dirname(member), '_rels', posix.basename(member) + '.rels');
}

/**
 * `posixpath.normpath(posixpath.join(base, target))`, statement for statement (G8 DZ4, ruled
 * "Python" by the owner on 2026-12-10, landed in J98-2). Until J98-2 this was
 * `posix.normalize(posix.join(base, target))`, which keeps a trailing `/` (a rel Target
 * `worksheets/sheet1.xml/` named no member here and the sheet there) and folds a leading `//`.
 */
export function normJoin(base: string, target: string): string {
  let path = base;
  if (target.startsWith('/')) path = target;
  else if (path === '' || path.endsWith('/')) path += target;
  else path += `/${target}`;
  if (path === '') return '.';
  let initial = path.startsWith('/') ? 1 : 0;
  if (initial && path.startsWith('//') && !path.startsWith('///')) initial = 2;
  const comps: string[] = [];
  for (const comp of path.split('/')) {
    if (comp === '' || comp === '.') continue;
    if (comp !== '..' || (!initial && comps.length === 0) || (comps.length > 0 && comps[comps.length - 1] === '..')) {
      comps.push(comp);
    } else if (comps.length > 0) comps.pop();
  }
  const out = '/'.repeat(initial) + comps.join('/');
  return out || '.';
}

/**
 * A member's directory, the base its relative relationship targets resolve against: Node's
 * `posix.dirname`, on both runtimes (J103-A4, J102-A U6 (d): the one member-path rule
 * `relsMemberOf` follows). The Python half read `posixpath.dirname` until then, which differs
 * only for a member named with a trailing `/` (`xl/worksheets/sheet1.xml/`: the member itself
 * there, `xl/worksheets` here) or a doubled `/`.
 */
export function posixDirname(member: string): string {
  return posix.dirname(member);
}

/**
 * `row.encode()[:maxBytes].decode(errors="ignore")`: the longest prefix of `row` whose UTF-8
 * fits `maxBytes`, never a character cut in half (`page`'s one-row cut).
 */
export function utf8Cut(row: string, maxBytes: number): string {
  const encoded = Buffer.from(row, 'utf8').subarray(0, maxBytes);
  const scan = utf8Scan(encoded, false);
  return decodeUtf8(encoded.subarray(0, scan.end));
}

/** The phrase a damaged member's refusal quotes: zipfile's / zlib's own words. */
export function errorMessage(err: Error): string {
  return err.message;
}

/** What `mimeLeaves` answers for each part of a message that is not a multipart container. */
export interface MimeLeaf {
  maintype: string;
  subtype: string;
  type: string;
  /** `get_payload(decode=True)`. */
  payload: Buffer | null;
  /** `get_content_charset()`. */
  charset: string | null;
}

/**
 * `email.message_from_bytes(raw).walk()`, every part but the multipart containers, in walk order:
 * the content type, the decoded payload and the charset label `extractMhtml` reads off each. A
 * string is why the message is past `limits`.
 */
export function mimeLeaves(raw: Buffer, limits: MimeLimits): MimeLeaf[] | string {
  try {
    const message = new MimeParser(raw.toString('latin1'), limits).root();
    const out: MimeLeaf[] = [];
    for (const part of walk(message)) {
      if (contentMaintype(part) === 'multipart') continue;
      out.push({
        maintype: contentMaintype(part),
        subtype: contentSubtype(part),
        type: contentType(part),
        payload: decodedPayload(part),
        charset: contentCharset(part) ?? null,
      });
    }
    return out;
  } catch (err) {
    if (err instanceof MimeTooMuch) return err.message;
    // Numbered and plain pieces of one parameter have no order: a `TypeError` in both parsers.
    if (err instanceof Error && err.name === 'TypeError') throw new HvIndexError(err.message);
    throw err;
  }
}

/**
 * The arms the hand-written Python module dispatches itself: `doc` / `rtf` through its `extract_textutil`, which hands the compiled reader the module's
 * own `TEXTUTIL` and `TEXT_MAX_BYTES`. Their `Document`, or `null`: always `null` on Node,
 * where `extract` goes on to `extractTextutil` or `extractPdf`.
 */
export function readByModule(path: string, kind: string): Document | null {
  void path;
  void kind;
  return null;
}

/**
 * The spawn of `textutil`, the only part of the doc / rtf read that is per runtime: an argument
 * list, no shell, the caller's environment, killed after `timeoutSeconds`, all of stdout kept.
 * `failed` is `str()` of what `subprocess.run` raises for the same failure.
 */
export function runTextutil(exe: string, args: readonly string[], timeoutSeconds: number): TextutilRun {
  const done = spawnSync(exe, [...args], {
    timeout: timeoutSeconds * 1000,
    killSignal: 'SIGKILL',
    maxBuffer: Infinity,
  });
  let failed = '';
  if (done.error !== undefined) {
    failed =
      (done.error as NodeJS.ErrnoException).code === 'ETIMEDOUT'
        ? `Command '[${[exe, ...args].map((arg) => pyRepr(arg)).join(', ')}]' timed out after ${timeoutSeconds} seconds`
        : asPyOSError(done.error, exe).message;
  }
  const signal = done.signal === null || done.signal === undefined ? 0 : (osConstants.signals[done.signal] ?? 0);
  return {
    status: done.status ?? -signal,
    stdout: done.stdout ?? Buffer.alloc(0),
    stderr: done.stderr ?? Buffer.alloc(0),
    failed,
  };
}
