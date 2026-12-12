/**
 * The seams of `docread.ts` (#316 G8, J96-4): every primitive where each runtime answers from its
 * own library, cut out so that `docread.ts` can be compiled to Python (`_generated/docread.py`)
 * while the Python reader keeps the parsers it has always used. This file is NOT compiled: each
 * export is an `[[adapter]]` row in `tools/ts2py-bantamkit/ts2py.toml` whose Python half is the
 * hand-written `bantamkit/docread.py` code the TypeScript was ported from.
 *
 * What is here, and what the Python half is:
 *
 * - the zip container (`ZipReader`, its errors, `crc32`, the deflate clamp) -> `zipfile`/`zlib`
 *   (divergences DZ1-DZ3, J96-1, unruled);
 * - the XML parse (`parseXml`, `XmlElement`) -> expat through `ElementTree` (DX1-DX7, unruled;
 *   Python keeps its entity-amplification and depth protections);
 * - the HTML parse (`htmlRows`, `unescape`) -> `html.parser.HTMLParser` (DH1, unruled);
 * - the MIME walk (`mimeLeaves`) and a body's decode (`decodeBody`, `decodeCharset`) -> `email`
 *   and CPython's codecs through `stdlib312` (DC1-DC6, unruled);
 * - the OS reads (`statPath`, `readPrefix`, `fileSize`) and the posix joins (DZ4, unruled);
 * - the Python string semantics this module ported by hand (`pySplit`, `pySplitlines`, `pyInt`,
 *   `bytesRepr`, `utf8Scan`, `utf8Length`, `htmlHead`): Python IS the reference for those;
 * - `readPythonOnly`: the pdf/doc/rtf arms only the Python server has (`pdfread`, `textutil`);
 *   `null` here, so `extract` refuses them by name as it always has.
 *
 * Every function below was moved out of `docread.ts` unchanged, or is a new name around code
 * that was there (`mimeLeaves`, `decodeBody`, `fileSize`, `htmlHead`, `relsMemberOf`,
 * `normJoin`, `utf8Cut`, `errorMessage`): Node's answers are the same bytes (`npm test`,
 * `--suite docread`). Where an owner ruling later says "as Node" for a divergence, the row for
 * that seam is the one to swap to the generated port.
 */

import { closeSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { posix } from 'node:path';
import { constants as zlibConstants, inflateRawSync } from 'node:zlib';

import { CODEC_ALIASES, CODEC_MODULES, MULTI_BYTE_SINGLES, SINGLE_BYTE_TABLES, XML_EXPAT_CODECS } from './charsets.js';
import { DocumentReadError } from './docerror.js';
import { columnIndex, type Document } from './docread.js';
import { HTML5_ENTITIES } from './htmlentities.js';
import { PyOSError, PyUnicodeDecodeError, pyDecodeUtf8, pyJoin, pyName } from './memory/pyfs.js';
import { PY_WS_CLASS, pyRepr, pyStrip } from './pysem.js';

/** `str(Path(p))` (`docread.ts`'s `pyPathStr`). */
function pyPathStr(path: string): string {
  return pyJoin(path);
}

/** `Path(p).name` (`docread.ts`'s `pyPathName`). */
function pyPathName(path: string): string {
  return pyName(path);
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
const PY_LSTRIP = new RegExp(`^${PY_WS_CLASS}+`);
const PY_RSTRIP = new RegExp(`${PY_WS_CLASS}+$`);


function pyRstrip(s: string): string {
  return s.replace(PY_RSTRIP, '');
}

/** `str.strip(chars)`. */
function pyStripChars(s: string, chars: string): string {
  let start = 0;
  let end = s.length;
  while (start < end && chars.includes(s[start] as string)) start += 1;
  while (end > start && chars.includes(s[end - 1] as string)) end -= 1;
  return s.slice(start, end);
}


/** `str.split()` with no argument: runs of whitespace, no empty fields. */
export function pySplit(s: string): string[] {
  const trimmed = s.replace(PY_LSTRIP, '');
  if (!trimmed) return [];
  return pyRstrip(trimmed).split(PY_WS_RUN);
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
const PY_INT_SPACE = '[\\t\\n\\x0b\\x0c\\r \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]*';
const PY_INT = new RegExp(`^${PY_INT_SPACE}([+-]?)(\\p{Nd}+(?:_\\p{Nd}+)*)${PY_INT_SPACE}$`, 'u');
const IS_ND = /\p{Nd}/u;

/**
 * The value of one `Nd` character. Unicode encodes every decimal-digit set as a contiguous
 * run 0..9, so the value is the distance to the run's start — walked, because the runs abut
 * (the five mathematical sets U+1D7CE.. are fifty consecutive code points) and the walk is
 * taken modulo ten.
 */
function digitValue(ch: string): number {
  let cp = ch.codePointAt(0) as number;
  let steps = 0;
  while (IS_ND.test(String.fromCodePoint(cp - 1))) {
    cp -= 1;
    steps += 1;
  }
  return steps % 10;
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
  const m = PY_INT.exec(text);
  if (!m) return null;
  const digits = (m[2] as string).replace(/_/g, '');
  if (digits.length > 4300) return null;
  let ascii = '';
  for (const ch of digits) ascii += digitValue(ch);
  const n = Number(ascii);
  if (!Number.isSafeInteger(n)) {
    const big = BigInt(ascii);
    return m[1] === '-' ? -big : big;
  }
  return m[1] === '-' ? -n : n;
}


function quoteFor(s: string): string {
  return s.includes("'") && !s.includes('"') ? '"' : "'";
}

/** `repr(bytes)`. */
export function bytesRepr(buf: Uint8Array): string {
  const text = Buffer.from(buf).toString('latin1');
  const quote = quoteFor(text);
  let out = 'b' + quote;
  for (const b of buf) {
    const ch = String.fromCharCode(b);
    if (ch === quote || ch === '\\') out += '\\' + ch;
    else if (b === 0x09) out += '\\t';
    else if (b === 0x0a) out += '\\n';
    else if (b === 0x0d) out += '\\r';
    else if (b >= 0x20 && b < 0x7f) out += ch;
    else out += '\\x' + b.toString(16).padStart(2, '0');
  }
  return out + quote;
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
 * The multi-byte codecs this port decodes through `TextDecoder`, module -> WHATWG label.
 * The label's table is not the codec's in every cell (WHATWG `shift_jis` is cp932,
 * `gb2312` and `gbk` are gb18030 (#270), `big5` carries HKSCS, `euc-kr` is cp949), so a byte pair only one of the
 * two knows differs; the ERROR policy is CPython's, see `decodeMultiByte`.
 */
/**
 * The STATEFUL codecs — the ones whose decoder carries state set by earlier bytes, so that no
 * byte-to-character map can describe them at all — module -> WHATWG label. Review round 4
 * (H1).
 *
 * `charsets-table.py` judged a module a stateless single-byte codec with a 2-byte probe from
 * six hand-picked lead bytes, and neither ESC nor `~` was among them, so seven of this family
 * were written into `SINGLE_BYTE_TABLES` with a 256-character table they cannot have and
 * `decodeSingleByte` then decoded them ONE BYTE AT A TIME. Measured: `iso2022_jp` bytes for
 * こんにちは came back as "\ufffd$B$3$s$K$A$O\ufffd(B", the ESCs eaten by the table, where the
 * reference answers こんにちは. That was a regression — before round 3 the port called
 * `TextDecoder(charset)`, and ICU does have an `iso-2022-jp` decoder. The generator refuses
 * them now (it sweeps all 65,536 pairs), and this map is where the six that HAVE a decoder go.
 *
 * SIX MODULES AND NOT NINE, by measurement. Over the shared JIS X 0208 range every
 * `iso2022_jp*` variant scores 99.5–99.7 % against CPython through ICU's `iso-2022-jp`,
 * against 1.4 % through the UTF-8 fallback. `hz`, `iso2022_kr` and `utf_7` score 0 % — WHATWG
 * maps all three to the "replacement" encoding, which answers one U+FFFD for any non-empty
 * input — so they keep the no-decoder path this module already documents. The residual for
 * the six is ICU's table against CPython's, the divergence roadmap row 8 (o) registers: over
 * 8,829 inputs ICU agrees on 5,664 to the byte table's 5,021 and the UTF-8 fallback's 4,339,
 * and 888 of 900 valid-text inputs to their 73 and 45. The 12 are the wave dash, U+301C
 * against U+FF5E.
 *
 * A PLAIN `TextDecoder` and never `decodeMultiByte`: that walk assumes a byte under 0x80 is
 * its own ASCII character, which is exactly what an escape sequence is not.
 */
const ESCAPE_LABELS: Readonly<Record<string, string>> = {
  iso2022_jp: 'iso-2022-jp',
  iso2022_jp_1: 'iso-2022-jp',
  iso2022_jp_2: 'iso-2022-jp',
  iso2022_jp_2004: 'iso-2022-jp',
  iso2022_jp_3: 'iso-2022-jp',
  iso2022_jp_ext: 'iso-2022-jp',
};

const MULTI_BYTE_LABELS: Readonly<Record<string, string>> = {
  shift_jis: 'shift_jis',
  cp932: 'shift_jis',
  euc_jp: 'euc-jp',
  // `gbk` and `gb2312` are labels OF the gb18030 decoder in WHATWG Encoding. Node >= 22 follows
  // that; Node 20's own `gbk`/`gb2312` decoders do not (`80 ff` -> U+20AC with the FF dropped,
  // `81 30` -> U+FFFD '0'), so the label is pinned here and the answer no longer depends on the
  // Node major (#270).
  gb2312: 'gb18030',
  gbk: 'gb18030',
  gb18030: 'gb18030',
  big5: 'big5',
  big5hkscs: 'big5',
  euc_kr: 'euc-kr',
  cp949: 'euc-kr',
};

/**
 * `bytes.decode(charset, errors="replace")`, falling back to UTF-8 on `LookupError`
 * (`docread.py`, `_decoded_body`).
 *
 * Until H2 this was `TextDecoder(charset)` with the WHATWG label table, and review round 3
 * measured that table against the codec registry on bytes `80 D0 E9 A4 FF`
 * (`runtime-py/tests/data/docread/charset-table.json`): cp437, mac_roman and iso-8859-16
 * are labels WHATWG does not have; iso-8859-9's 0x80–0x9F are C1 controls to Python and
 * windows-1254's punctuation to WHATWG; Node 25.2.1's ICU decoder maps windows-1252's
 * 0x80 to U+0080 and prints nothing for a trailing 0xFF under latin-1; us-ascii is
 * windows-1252 there. The single-byte codecs are now `charsets.ts`, 256 characters per
 * module written by the registry itself (79 codecs, 20 of them measured over all 256 bytes
 * against the old path: 13 differed); the CJK codecs go through `TextDecoder` with
 * CPython's replacement policy (`decodeMultiByte`, where the residual is quantified); a
 * module this port has no decoder for (`utf_7`, `hz`, `iso2022_kr`, `johab`, the JIS X
 * 0213 variants) decodes as UTF-8, which is the other remaining divergence.
 *
 * AMENDED at review round 4 (H1). This paragraph used to name `iso2022_*` among the modules
 * with no decoder, and for seven of that family the code did something else and worse: the
 * generator had written them a single-byte table, so they were decoded one byte at a time and
 * their escape sequences became U+FFFD. The six `iso2022_jp*` modules now go through ICU's
 * real decoder (`ESCAPE_LABELS`, where the three arms are scored); `hz`, `iso2022_kr` and
 * `utf_7` are what is left of the no-decoder set, and for them this paragraph is now true.
 */
export function decodeCharset(buf: Uint8Array, charset: string): string {
  const module = pyCodecModule(charset);
  if (module === null) return decodeUtf8(buf);
  // BEFORE the table lookup, deliberately. A stateful codec must never be read as a byte
  // map, and putting this first means a table that reappears cannot silently win again.
  const escape = lookup(ESCAPE_LABELS, module);
  if (escape !== undefined) return new TextDecoder(escape).decode(buf);
  const table = lookup(SINGLE_BYTE_TABLES, module);
  if (table !== undefined) return decodeSingleByte(buf, table);
  if (module === 'utf_8') return decodeUtf8(buf);
  if (module === 'utf_8_sig') {
    const bom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
    return decodeUtf8(bom ? buf.subarray(3) : buf);
  }
  if (module === 'utf_16' || module === 'utf_16_le' || module === 'utf_16_be') return decodeUtf16(buf, module);
  if (module === 'utf_32' || module === 'utf_32_le' || module === 'utf_32_be') return decodeUtf32(buf, module);
  if (lookup(MULTI_BYTE_LABELS, module) !== undefined) return decodeMultiByte(buf, module);
  return decodeUtf8(buf);
}

const ICU_ALONE = new Map<string, Uint8Array>();

/** Which of bytes 0x80..0xFF ICU's decoder for `label` accepts on their own, computed once. */
function acceptedAlone(label: string, fatal: { decode(input: Uint8Array): string }): Uint8Array {
  let mask = ICU_ALONE.get(label);
  if (mask === undefined) {
    mask = new Uint8Array(128);
    for (let b = 0x80; b <= 0xff; b += 1) {
      try {
        fatal.decode(new Uint8Array([b]));
        mask[b - 0x80] = 1;
      } catch {
        // a lead byte, or a byte the codec has no character for
      }
    }
    ICU_ALONE.set(label, mask);
  }
  return mask;
}

function decodeSingleByte(buf: Uint8Array, table: { high: string; low?: string }): string {
  const low = table.low;
  let out = '';
  for (const b of buf) {
    if (b < 0x80) out += low === undefined ? String.fromCharCode(b) : (low[b] as string);
    else out += table.high[b - 0x80] as string;
  }
  return out;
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
 * A CJK codec with CPython's `errors="replace"`: a byte that starts no character the codec
 * knows is ONE U+FFFD and decoding resumes at the next byte, so `A4 FF` in euc-jp is two
 * replacement characters where ICU's own lenient mode prints one. The whole buffer is tried
 * fatally first — the common case decodes in one call — and only a buffer that fails is
 * walked byte by byte, each position taking the shortest slice the codec accepts.
 *
 * What this does NOT make identical is the two tables: 300 random 0–9 byte strings per
 * codec against `bytes.decode(codec, "replace")` (H2, seed 7) agree 297/300 for euc_jp,
 * 296 euc_kr, 295 cp932, 292 gb18030, 278 gbk, 268 shift_jis, 208 big5, 205 big5hkscs,
 * 192 cp949, 141 gb2312 — every remaining case a pair one table knows and the other does
 * not (gbk and gb2312 are decoded through the gb18030 label, #270, which is what WHATWG says
 * they are; big5 by ICU's HKSCS table). The utf_16/utf_32 family
 * and utf_8_sig are 300/300.
 */
function decodeMultiByte(buf: Uint8Array, module: string): string {
  const label = MULTI_BYTE_LABELS[module] as string;
  const fatal = new TextDecoder(label, { fatal: true, ignoreBOM: true });
  const singles = lookup(MULTI_BYTE_SINGLES, module) as string;
  const icuAlone = acceptedAlone(label, fatal);
  // A byte ICU decodes on its own that CPython does not (0x80 is U+0080 to ICU's euc-jp and
  // U+20AC to its gb18030, U+FFFD to both of CPython's) is the one case the fast path cannot
  // take: ICU would print the byte, and in a longer slice would consume it as a prefix.
  const suspect = (b: number): boolean => b >= 0x80 && singles[b - 0x80] === '\ufffd' && icuAlone[b - 0x80] === 1;
  if (!buf.some(suspect)) {
    try {
      return fatal.decode(buf);
    } catch {
      // fall through to the walk
    }
  }
  let out = '';
  let i = 0;
  const n = buf.length;
  while (i < n) {
    let j = i;
    while (j < n && (buf[j] as number) < 0x80) j += 1;
    if (j > i) {
      out += fatal.decode(buf.subarray(i, j));
      i = j;
      continue;
    }
    // A byte that is a character on its own to CPython (`MULTI_BYTE_SINGLES`, written by the
    // registry) is that character; one that is not is never a one-byte slice here, whatever
    // ICU would make of it alone — it accepts 0x80 as U+0080 where CPython refuses it.
    const single = singles[(buf[i] as number) - 0x80] as string;
    let taken = 0;
    if (single !== '\ufffd') {
      out += single;
      i += 1;
      continue;
    }
    if (icuAlone[(buf[i] as number) - 0x80] === 1) {
      out += '\ufffd';
      i += 1;
      continue;
    }
    for (let len = 2; len <= 4 && i + len <= n; len += 1) {
      try {
        out += fatal.decode(buf.subarray(i, i + len));
        taken = len;
        break;
      } catch {
        // a longer slice may be the character
      }
    }
    if (taken === 0) {
      out += '�';
      taken = 1;
    }
    i += taken;
  }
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
  if (err instanceof PyOSError) return true;
  const e = err as NodeJS.ErrnoException;
  return err instanceof Error && typeof e.errno === 'number' && typeof e.syscall === 'string';
}


export interface Stat {
  exists: boolean;
  isDir: boolean;
  size: number;
}

/** `Path.is_dir()`/`exists()`/`stat().st_size`, with pathlib's tolerance for a dead link. */
export function statPath(path: string): Stat {
  try {
    const st = statSync(pyPathStr(path));
    return { exists: true, isDir: st.isDirectory(), size: st.size };
  } catch (err) {
    if (isOsError(err) && ['ENOENT', 'ENOTDIR', 'EBADF', 'ELOOP'].includes(err.code ?? '')) {
      return { exists: false, isDir: false, size: 0 };
    }
    // `Path('a\x00b').exists()` is False: `os.stat` raises `ValueError("embedded null
    // byte")` and pathlib's `exists`/`is_dir` catch it. Node refuses the same string with
    // `ERR_INVALID_ARG_VALUE` before any syscall, and until job43 G2 that reached the wire as
    // a fabricated `[Errno 0] ERR_INVALID_ARG_VALUE` where the reference says `no such file`.
    if (err instanceof Error && (err as NodeJS.ErrnoException).code === 'ERR_INVALID_ARG_VALUE') {
      return { exists: false, isDir: false, size: 0 };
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

/** `zipfile.ZipFile` read-only: the central directory, and `read(name)` with a CRC check. */
export class ZipReader {
  private readonly byName = new Map<string, ZipEntry>();

  private constructor(
    private readonly data: Buffer,
    private readonly entries: readonly ZipEntry[],
    private readonly concat: number,
    /** `Path(p).name`, for the one sentence `read` composes itself (the bzip2/lzma ruling). */
    private readonly pathName: string,
  ) {
    for (const entry of entries) this.byName.set(entry.filename, entry);
  }

  static open(path: string): ZipReader {
    return ZipReader.from(readFileSync(pyPathStr(path)), pyPathName(path));
  }

  /**
   * `ZipFile.close()` (J96-P): the hand-written reader opened every zip in a `with` block. Nothing
   * to release here (the archive is one `readFileSync`); the Python half closes the file the
   * `ZipFile` holds, so a handle no longer waits for the reader to be collected.
   */
  close(): void {
    // A Buffer, not a file descriptor: nothing is open.
  }

  static from(data: Buffer, pathName = ''): ZipReader {
    // `_EndRecData`: the last 22 bytes are an EOCD with no comment, or the record is
    // searched for in the last 64 KiB + 22.
    const n = data.length;
    let eocd = -1;
    if (n >= 22 && data.readUInt32LE(n - 22) === 0x06054b50 && data.readUInt16LE(n - 2) === 0) {
      eocd = n - 22;
    } else {
      const start = Math.max(0, n - (1 << 16) - 22);
      for (let i = n - 22; i >= start; i -= 1) {
        if (data.readUInt32LE(i) === 0x06054b50) {
          eocd = i;
          break;
        }
      }
    }
    if (eocd < 0) throw new BadZipFile('File is not a zip file');
    let count = data.readUInt16LE(eocd + 10);
    let sizeCd = data.readUInt32LE(eocd + 12);
    let offsetCd = data.readUInt32LE(eocd + 16);
    let location = eocd;
    if (eocd >= 20 && data.readUInt32LE(eocd - 20) === 0x07064b50) {
      const zip64Offset = Number(data.readBigUInt64LE(eocd - 20 + 8));
      if (zip64Offset + 56 <= n && data.readUInt32LE(zip64Offset) === 0x06064b50) {
        count = Number(data.readBigUInt64LE(zip64Offset + 32));
        sizeCd = Number(data.readBigUInt64LE(zip64Offset + 40));
        offsetCd = Number(data.readBigUInt64LE(zip64Offset + 48));
        location = zip64Offset;
      }
    }
    const concat = location - sizeCd - offsetCd;
    const entries: ZipEntry[] = [];
    let pos = offsetCd + concat;
    // `_RealGetContents`: `if self.start_dir < 0: raise BadZipFile(...)`. Without it the
    // first `readUInt32LE` below throws a `RangeError` carrying `ERR_OUT_OF_RANGE`.
    if (pos < 0) throw new BadZipFile('Bad offset for central directory');
    for (let k = 0; k < count; k += 1) {
      if (pos + 46 > n || data.readUInt32LE(pos) !== 0x02014b50) {
        throw new BadZipFile('Bad magic number for central directory');
      }
      const flags = data.readUInt16LE(pos + 8);
      const method = data.readUInt16LE(pos + 10);
      const crc = data.readUInt32LE(pos + 16);
      let compressedSize = data.readUInt32LE(pos + 20);
      let fileSize = data.readUInt32LE(pos + 24);
      const nameLen = data.readUInt16LE(pos + 28);
      const extraLen = data.readUInt16LE(pos + 30);
      const commentLen = data.readUInt16LE(pos + 32);
      let headerOffset = data.readUInt32LE(pos + 42);
      const rawName = data.subarray(pos + 46, pos + 46 + nameLen);
      let origFilename: string;
      try {
        origFilename = decodeZipName(rawName, flags);
      } catch (err) {
        if (err instanceof PyUnicodeDecodeError) throw new ZipNameNotUtf8(Buffer.from(rawName));
        throw err;
      }
      // `_sanitize_filename` (G8 DZ2, ruled "Python" on 2026-12-10, J98-2): `ZipInfo` cuts the
      // name at its first NUL, so `xl/media/a\0b.png` is listed, looked up and counted as
      // `xl/media/a`; `orig_filename` keeps the whole name for the local-header check in `read`.
      const nul = origFilename.indexOf('\0');
      const filename = nul >= 0 ? origFilename.slice(0, nul) : origFilename;
      // zip64 extra field: the 0xFFFFFFFF sentinels are replaced in this order.
      let extra = pos + 46 + nameLen;
      const extraEnd = extra + extraLen;
      while (extra + 4 <= extraEnd) {
        const id = data.readUInt16LE(extra);
        const len = data.readUInt16LE(extra + 2);
        if (id === 0x0001) {
          let at = extra + 4;
          if (fileSize === 0xffffffff && at + 8 <= extraEnd) {
            fileSize = Number(data.readBigUInt64LE(at));
            at += 8;
          }
          if (compressedSize === 0xffffffff && at + 8 <= extraEnd) {
            compressedSize = Number(data.readBigUInt64LE(at));
            at += 8;
          }
          if (headerOffset === 0xffffffff && at + 8 <= extraEnd) {
            headerOffset = Number(data.readBigUInt64LE(at));
          }
        }
        extra += 4 + len;
      }
      entries.push({ filename, origFilename, method, flags, crc, compressedSize, fileSize, headerOffset });
      pos += 46 + nameLen + extraLen + commentLen;
    }
    return new ZipReader(data, entries, concat, pathName);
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
    if (at + 30 > data.length || data.readUInt32LE(at) !== 0x04034b50) {
      throw new BadZipFile('Bad magic number for file header');
    }
    const nameLen = data.readUInt16LE(at + 26);
    const extraLen = data.readUInt16LE(at + 28);
    // `ZipFile.open`'s local-header check (G8 DZ1, ruled "Python" by the owner on 2026-12-10,
    // landed in J98-2): the name the LOCAL header carries, decoded under the LOCAL header's own
    // flag bit 11 (strictly: a `UnicodeDecodeError` escapes, as there), must be the central
    // directory's `orig_filename`, or the member is `BadZipFile` ("is damaged" in `readMember`'s
    // words). Before the encrypted check, as `open` orders them. Until J98-2 this reader never
    // read the local name and rendered a member whose local header named another file.
    const localName = decodeZipName(data.subarray(at + 30, at + 30 + nameLen), data.readUInt16LE(at + 6));
    if (localName !== entry.origFilename) {
      throw new BadZipFile(
        `File name in directory ${pyRepr(entry.origFilename)} and header ` +
          `${bytesRepr(data.subarray(at + 30, at + 30 + nameLen))} differ.`,
      );
    }
    // `RuntimeError("File 'x' is encrypted, password required for extraction")`, raised
    // off the central directory's flag before the data is touched. `readMember` words it.
    if (entry.flags & 0x1) throw new ZipMemberUnreadable(name);
    const start = at + 30 + nameLen + extraLen;
    const raw = data.subarray(start, start + entry.compressedSize);
    let out: Buffer;
    // THE CLAMP THE REFERENCE GETS FOR FREE, review round 5 (H1). `zipfile.ZipExtFile` stops
    // at `ZipInfo.file_size` and CRCs what it produced, so on the reference a member that
    // declares 10 bytes and holds 100,000 yields 10 bytes and `Bad CRC-32`. That is CPython's
    // and not the format's, and this reader is hand-written: MEASURED before this line
    // existed, a forged central directory declaring 10 bytes over a 19,600,112-byte deflate
    // stream inflated all 19,600,112, passed the CRC (which covers the real content), and
    // `extract` rendered 400,000 rows. So `readMember`'s ceiling on the DECLARED size was
    // walked past by one 4-byte edit, and the property it exists for held on the reference
    // and not here.
    //
    // `maxOutputLength` is the same clamp with a hard stop instead of a truncation: nothing
    // past `file_size` is ever allocated. A member that overruns its declaration is what
    // `ZipExtFile` would have handed to the CRC check as a short prefix, and a prefix of a
    // longer stream is not what the checksum covers, so the refusal is that check's own
    // sentence rather than a new one — the same words the reference prints for the same file.
    if (entry.method === 0) out = Buffer.from(raw.subarray(0, entry.fileSize));
    else if (entry.method === 8) out = entry.fileSize === 0 ? Buffer.alloc(0) : inflateRaw(raw, entry.fileSize, name);
    else if (entry.method === 12 || entry.method === 14) {
      // DELIBERATE DIVERGENCE (docs/porting.md, "bzip2 and lzma zip members on Node"): the
      // reference's `zipfile` decompresses methods 12 and 14 through the stdlib `bz2` and
      // `lzma` modules; Node core has neither, and a decompressor is not a dependency this
      // package takes. The sentence is in the pdf/doc/rtf ruling family: what the member is,
      // which server reads it, where the ruling is written down.
      throw new ZipMethodUnsupported(
        `${this.pathName} is a zip but its ${name} uses compression method ${entry.method} ` +
          `(${entry.method === 12 ? 'bzip2' : 'lzma'}), which the Node server cannot decompress ` +
          '(the Python server reads it); see docs/porting.md',
      );
    } else {
      // `NotImplementedError("That compression method is not supported")` — a
      // `RuntimeError` subclass on the reference, which until review round 3 made it the
      // ENCRYPTED sentence there; `_read` now catches it first and names the method number.
      throw new ZipMemberUnreadable(name, entry.method);
    }
    if (crc32(out) !== entry.crc) throw new BadZipFile(`Bad CRC-32 for file ${pyRepr(name)}`);
    return out;
  }
}

/**
 * The ruled bzip2/lzma refusal, as its own class — review round 4 (M1).
 *
 * It IS a `DocumentReadError` and its sentence is unchanged, so `docs/porting.md`'s ruling
 * and every case that pins the wording still hold. What the subclass buys is that
 * `isUnreadableOptional` can name exactly this refusal: on the reference the same members are
 * a `NotImplementedError`, which `_UNREADABLE_OPTIONAL` catches through `RuntimeError`, so a
 * TOLERANT read swallows it there and must swallow it here. Without the class the only way to
 * recognise it would be `instanceof DocumentReadError`, which would also swallow the
 * encrypted-member and shared-string refusals that the same call can raise.
 */
export class ZipMethodUnsupported extends DocumentReadError {
  constructor(message: string) {
    super(message);
    // `BantamError` stamps `new.target.name`, and `name` is OBSERVABLE — `dump_py.py` prints
    // `type(e).__name__` for the reference, where the same refusal is one class. The subclass
    // is an internal distinction and must not become a second class name on the wire.
    this.name = 'DocumentReadError';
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
 * `zlib.decompressobj(-15).decompress(raw)` as `zipfile` calls it, with CPython's errors.
 *
 * A stream zlib rejects is `zlib.error("Error -3 while decompressing data: invalid block
 * type")` — the number is zlib's return code and the phrase is zlib's own `msg`, which Node
 * exposes as `errno` and `message`, so the sentence is rebuilt rather than translated. A
 * stream that merely ENDS early is not an error to `decompressobj` — it hands back what it
 * has, and `ZipExtFile` then fails the CRC — so `Z_BUF_ERROR` is retried with a sync flush
 * for the same partial bytes, and the CRC check in `read` refuses them the way it does there.
 *
 * `limit` is `ZipInfo.file_size` and it is `ZipExtFile`'s `_left`, not a budget of this
 * reader's own: nothing past what the archive DECLARES the member holds is allocated, so an
 * overrun costs the limit and never the stream. Node reports it as `ERR_BUFFER_TOO_LARGE`,
 * a `RangeError` with no `errno`, which the arm below rethrows untouched for the outer catch.
 *
 * The one input where this and `ZipExtFile` could answer differently is a member whose
 * declared CRC is the CRC of the first `file_size` bytes of a LONGER stream: the reference
 * would hand back that prefix and this refuses it. Forging that costs the attacker a second
 * field, it is not reachable from any file a writer produces, and closing it would mean
 * materialising the overrun to checksum a prefix of it — which is the hole this closes.
 */
function inflateRaw(raw: Buffer, limit: number, member: string): Buffer {
  try {
    try {
      return inflateRawSync(raw, { maxOutputLength: limit });
    } catch (err) {
      const e = err as NodeJS.ErrnoException;
      if (!(err instanceof Error) || typeof e.errno !== 'number') throw err;
      if (e.code === 'Z_BUF_ERROR') {
        return inflateRawSync(raw, { maxOutputLength: limit, finishFlush: zlibConstants.Z_SYNC_FLUSH });
      }
      const out = new Error(`Error ${e.errno} while decompressing data: ${e.message}`);
      // `type(zlib.error).__name__` is `error` — the class is `zlib.error`, and `error` is what
      // the reference records for it (`tools/conformance/ref/docread_ref.py`, `_error`).
      out.name = 'error';
      throw out;
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ERR_BUFFER_TOO_LARGE') throw err;
    throw new BadZipFile(`Bad CRC-32 for file ${pyRepr(member)}`);
  }
}


/** `zipfile.BadZipFile` off the CRC, or `zlib.error` off the deflate stream. */
export function isDamagedMember(err: unknown): err is Error {
  return err instanceof BadZipFile || (err instanceof Error && err.name === 'error');
}

/**
 * `_UNREADABLE_OPTIONAL`: why a tolerant read of `.rels` or `styles.xml` yields nothing
 * rather than raising — malformed, absent, unreadable, encrypted or unsupported-method
 * (`RuntimeError`), a lying checksum (`BadZipFile`) or a broken deflate stream (`zlib.error`).
 *
 * `ZipMethodUnsupported` is here, and that is review round 4 (M1). The reference's tuple
 * catches `RuntimeError`, which covers the `NotImplementedError` its `zipfile` raises for a
 * method it has no decompressor for; this list covered method 9 (`ZipMemberUnreadable`) but
 * not 12 and 14, which this port answers with the ruled bzip2/lzma refusal instead. MEASURED
 * on an `.xlsx` whose OPTIONAL `xl/styles.xml` is bzip2-compressed: the reference read the
 * whole workbook and this port refused it — no manifest, no parts. `docs/porting.md`'s bzip2
 * row rules the REQUIRED member and has no optional-member fixture, so that difference was
 * unruled and unpinned; `bzip2-optional-styles.xlsx` is the fixture it lacked, and the two
 * runtimes now answer the same bytes for it.
 *
 * The list is a CLASS list and the comment above it names the reference's classes; the two
 * are the same SET, which is the claim the paragraph above used to make while the code
 * quietly did not deliver it.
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
    err instanceof ZipMethodUnsupported ||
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

/** An element the way ET exposes one: expanded `{ns}tag`, attributes, `.text`, children. */
export class XmlElement {
  text = '';
  readonly children: XmlElement[] = [];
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
   * `find` under a name of its own (J96-4): ts2py reads `.find(x)` as `Array.prototype.find`,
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
const XML_NAME = /[:A-Za-z_\p{L}\p{Nl}][-.:A-Za-z0-9_\u00b7\p{L}\p{Nl}\p{Mn}\p{Mc}\p{Nd}\p{Pc}]*/uy;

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
   * half decodes itself (`PORT_DECODED_XML_LABELS`) reaches expat as UTF-8.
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

/**
 * The declared encodings (lower case, `_` as `-`) whose bytes the Python half decodes as this
 * port's `TextDecoder` does before expat sees them (G8 DX5 / DX6, ruled "Node" by the owner on
 * 2026-12-10, landed in J98-2; `_doc_xml_as_port_reads` in adapters.py): Shift_JIS and
 * windows-874, and since J103-A4 (J102-A U1) EUC-JP, GBK and Big5. Until J98-2 the reference refused the first ("multi-byte encodings are not
 * supported") and had no codec for the second before CPython 3.14.
 */
const PORT_DECODED_XML_LABELS: ReadonlyMap<string, string> = new Map([
  ['shift-jis', 'shift-jis'],
  ['sjis', 'sjis'],
  ['x-sjis', 'x-sjis'],
  ['csshiftjis', 'csshiftjis'],
  ['ms932', 'ms932'],
  ['windows-31j', 'windows-31j'],
  ['windows-874', 'windows-874'],
  ['dos-874', 'dos-874'],
  ['iso885911', 'iso885911'],
  // J103-A4 (J102-A U1, the rest of G8 DX5): the labels this port's `TextDecoder` reads as EUC-JP,
  // GBK or Big5, which the Python half decodes through `euc_jp` / `gb18030` / `cp950`
  // (`_DOC_CJK_CODECS`); the sequences those tables still read apart are job E's.
  ['cseucpkdfmtjapanese', 'cseucpkdfmtjapanese'],
  ['euc-jp', 'euc-jp'],
  ['x-euc-jp', 'x-euc-jp'],
  ['chinese', 'chinese'],
  ['csgb2312', 'csgb2312'],
  ['csiso58gb231280', 'csiso58gb231280'],
  ['gb2312', 'gb2312'],
  ['gbk', 'gbk'],
  ['iso-ir-58', 'iso-ir-58'],
  ['x-gbk', 'x-gbk'],
  ['big5', 'big5'],
  ['big5-hkscs', 'big5-hkscs'],
  ['cn-big5', 'cn-big5'],
  ['csbig5', 'csbig5'],
  ['x-x-big5', 'x-x-big5'],
  // J103-AY (J103-AR M3, the same routing extended): the labels this port's `TextDecoder` reads as
  // GB18030 or EUC-KR, after `_` -> `-` (so `ks_c_5601-1987`, which `TextDecoder` knows only with
  // its underscores, is named here), decoded on the Python half through `gb18030` / `euc_kr`
  // (`_DOC_CJK_CODECS`; `euc_kr` is the nearer of `euc_kr` and `cp949`, 8,831 of 66,048 one- and
  // two-byte sequences apart against 15,343). The sequences still apart are job E2's tables.
  ['gb18030', 'gb18030'],
  ...['cseuckr', 'csksc56011987', 'euc-kr', 'iso-ir-149', 'korean', 'ks-c-5601-1987', 'ks-c-5601-1989', 'ksc5601', 'ksc-5601', 'windows-949'].map(
    (label): [string, string] => [label, 'euc-kr'],
  ),
]);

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
 * Every other name goes to `TextDecoder`, which has the single-byte codecs CPython has
 * (windows-125x, iso-8859-x, koi8) but not utf-7 — the docs/porting.md utf-7 row.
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
  const head = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.length, 1024)).toString('latin1');
  let encoding: string | null = null;
  if (/^<\?xml[ \t\r\n?]/.test(head)) {
    const m = XML_DECL.exec(head);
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
  // G8 DX5 / DX6 (ruled "Node"): the labels read as this port's `TextDecoder` reads them.
  const port = PORT_DECODED_XML_LABELS.get(name);
  if (port !== undefined) {
    try {
      return new TextDecoder(port, { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      throw new XmlParseError('not well-formed (invalid token)');
    }
  }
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
  // One code unit per byte through a typed table, then one decode (J103-AY perf: a string built
  // a character at a time took as long again as the whole read).
  const out = new Uint16Array(bytes.length);
  for (let i = 0; i < bytes.length; i += 1) {
    const unit = units[bytes[i] as number] as number;
    if (unit === 0xfffd) throw new XmlParseError('not well-formed (invalid token)');
    out[i] = unit;
  }
  // Expat converts such a document itself on the reference (pyexpat builds the same map from the
  // codec), one byte per character: its default-handler chunks apply (J103-A4, U6 (e)).
  width.converted = true;
  width.unit = 1;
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

/**
 * The internal subset of a `<!DOCTYPE ... [ ... ]>`: its `<!ENTITY name "value">`
 * declarations, and where the declaration ends.
 *
 * What expat does with the subset, reduced to what an OOXML part could carry: a general
 * entity with a literal value is declared (the first declaration of a name wins; a
 * character reference in the value is expanded at declaration time, a general-entity
 * reference is kept for use time, a bare `&` is refused); a parameter entity (`%`), an
 * external entity (`SYSTEM`/`PUBLIC`) and every other declaration (`ELEMENT`, `ATTLIST`,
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
  literal: ((open: number, close: number) => void) | null = null,
): { end: number; entities: EntityMap } {
  const entities: EntityMap = new Map();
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
  if (src[i] === '>') return { end: i + 1, entities };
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
      if (reservedPiTarget(src, i)) throw new XmlParseError(reservedPiMessage(src, i, false));
      i = j + 2;
      continue;
    }
    if (src[i] === '%') {
      // A parameter-entity reference in the subset: `%name;` — nothing to expand here.
      const j = src.indexOf(';', i + 1);
      if (j < 0) throw new XmlParseError('not well-formed (invalid token)');
      i = j + 1;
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
  return { end: i + 1, entities };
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
  const stack: { el: XmlElement; ns: Map<string, string> }[] = [];
  let root: XmlElement | undefined;
  let entities: EntityMap = NO_ENTITIES;
  let doctypeSeen = false;
  const expanding = new Set<string>();
  const appendText = (text: string): void => {
    const top = stack[stack.length - 1];
    if (top === undefined) {
      if (pyStrip(text)) throw new XmlParseError('text outside the root element');
      return;
    }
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
    const expand = (qname: string, ns: Map<string, string>, isAttr: boolean): string => {
      const colon = qname.indexOf(':');
      if (colon < 0) {
        if (isAttr) return qname;
        const def = ns.get('');
        return def ? `{${def}}${qname}` : qname;
      }
      const prefix = qname.slice(0, colon);
      const local = qname.slice(colon + 1);
      if (prefix === 'xml') return `{${XML_NS}}${local}`;
      const uri = ns.get(prefix);
      if (uri === undefined) return fail(`unbound prefix ${prefix}`);
      return `{${uri}}${local}`;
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
        const doctype = parseDoctype(text, i, inEntity ? null : chunkCheck);
        entities = doctype.entities;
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
        const expected = expand(m[0], top.ns, false);
        if (expected !== top.el.tag) fail('mismatched tag');
        i = j + 1;
        continue;
      }
      // A start tag.
      XML_NAME.lastIndex = i + 1;
      const m = XML_NAME.exec(text);
      if (!m) return fail('not well-formed');
      const qname = m[0];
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
        if (!am) return fail('malformed attribute');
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
      const parentNs = stack[stack.length - 1]?.ns ?? new Map<string, string>();
      let ns = parentNs;
      for (const [name, value] of rawAttrs) {
        if (name === 'xmlns' || name.startsWith('xmlns:')) {
          if (ns === parentNs) ns = new Map(parentNs);
          ns.set(name === 'xmlns' ? '' : name.slice(6), value);
        }
      }
      const attrs = new Map<string, string>();
      for (const [name, value] of rawAttrs) {
        if (name === 'xmlns' || name.startsWith('xmlns:')) continue;
        const key = expand(name, ns, true);
        if (attrs.has(key)) fail('duplicate attribute');
        attrs.set(key, value);
      }
      const el = new XmlElement(expand(qname, ns, false), attrs);
      const parent = stack[stack.length - 1];
      if (parent === undefined) {
        if (root !== undefined) fail('junk after document element');
        root = el;
      } else {
        parent.el.children.push(el);
      }
      if (!selfClosing) stack.push({ el, ns });
      i = j;
    }
  };
  scan(src, false);
  if (stack.length) throw new XmlParseError('unclosed element');
  if (root === undefined) throw new XmlParseError('no element found');
  return root;
}


// ------------------------------------------------------------------- HTML (html.parser)

const BLOCK_TAGS = new Set(
  'p div br hr li tr h1 h2 h3 h4 h5 h6 table tbody thead blockquote pre section article header footer nav aside figure figcaption dt dd ul ol form fieldset title'.split(
    ' ',
  ),
);
const FIELD_TAGS = new Set(['td', 'th']);
const SILENT_TAGS = new Set(['script', 'style', 'template', 'noscript']);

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
const LOCATETAGEND =
  /[a-zA-Z][^\t\n\r\f />]*[\t\n\r\f /]*(?:(?<=['"\t\n\r\f /])[^\t\n\r\f />][^\t\n\r\f /=>]*(?:[\t\n\r\f ]*=[\t\n\r\f ]*(?:'[^']*'|"[^"]*"|(?!['"])[^>\t\n\r\f ]*))?[\t\n\r\f /]*)*>?/y;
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
    const match = stickyMatch(LOCATETAGEND, this.rawdata, i + 1) as RegExpExecArray;
    const j = i + 1 + match[0].length;
    return this.rawdata[j - 1] !== '>' ? -1 : j;
  }

  private parseEndtag(i: number): number {
    const rawdata = this.rawdata;
    if (rawdata.indexOf('>', i + 2) < 0) return -1;
    if (!stickyMatch(ENDTAGOPEN, rawdata, i)) {
      if (rawdata[i + 2] === '>') return i + 3;
      return this.parseBogusComment(i);
    }
    const match = stickyMatch(LOCATETAGEND, rawdata, i + 2) as RegExpExecArray;
    const j = i + 2 + match[0].length;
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
  private fields: string[] = [];
  private silent = 0;

  handleStarttag(tag: string): void {
    if (SILENT_TAGS.has(tag)) this.silent += 1;
    else if (FIELD_TAGS.has(tag)) this.fields.push('');
    else if (BLOCK_TAGS.has(tag)) this.flush();
  }

  handleEndtag(tag: string): void {
    if (SILENT_TAGS.has(tag)) this.silent = Math.max(0, this.silent - 1);
    else if (BLOCK_TAGS.has(tag)) this.flush();
  }

  handleData(data: string): void {
    if (this.silent) return;
    const text = pySplit(data).join(' ');
    if (!text) return;
    if (this.fields.length) {
      const last = this.fields.length - 1;
      this.fields[last] = pyStrip(`${this.fields[last]} ${text}`);
    } else {
      this.fields.push(text);
    }
  }

  private flush(): void {
    const line = pyStrip(pyStripChars(this.fields.map((field) => pyStrip(clean(field))).join('\t'), '\t'));
    this.fields = [];
    if (line) this.rows.push(line);
  }

  override close(): void {
    super.close();
    this.flush();
  }
}

/** Rendered rows of one HTML fragment. A pure function of the string: no I/O, no host. */
export function htmlRows(markup: string): string[] {
  const parser = new HtmlText();
  parser.feed(markup);
  parser.close();
  return parser.rows;
}

// ------------------------------------------------------------------------ MIME (email)

interface MimePart {
  headers: [string, string][];
  /** The `Content-Type` as `policy.default` renders it (`renderedContentType`), once read. */
  rendered?: string;
  /** The body bytes, as a latin1 string (one char per byte), when this part is a leaf. */
  body: string | null;
  children: MimePart[];
  defaultType: string;
}

/** `Message.get(name)`: the first header of that name, unfolded the way the policy does. */
function header(part: MimePart, name: string): string | undefined {
  const want = name.toLowerCase();
  for (const [key, value] of part.headers) {
    if (key.toLowerCase() === want) return value.replace(/[\r\n]/g, '');
  }
  return undefined;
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
  const raw = header(part, 'content-type');
  if (raw === undefined) return undefined;
  part.rendered = renderedContentType(raw);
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

/** `binascii.a2b_base64(data, strict_mode)` (CPython 3.12's C loop). */
function hvA2bBase64(data: Uint8Array, strict: boolean): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  if (strict && data.length > 0 && data[0] === 0x3d) throw new BinasciiError('Leading padding not allowed');
  const out: number[] = [];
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
          return Buffer.from(out);
        }
      }
      continue;
    }
    const v = ch < 128 ? alphabet.indexOf(String.fromCharCode(ch)) : -1;
    if (v < 0) {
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
      out.push(((left << 2) | (v >> 4)) & 0xff);
      left = v & 0x0f;
    } else if (quad === 2) {
      quad = 3;
      out.push(((left << 4) | (v >> 2)) & 0xff);
      left = v & 0x03;
    } else {
      quad = 0;
      out.push(((left << 6) | v) & 0xff);
      left = 0;
    }
  }
  if (quad !== 0) throw new BinasciiError(quad === 1 ? 'Invalid base64-encoded string' : 'Incorrect padding');
  return Buffer.from(out);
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
      param.items.push(...t.items);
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

/** `Message.get_payload(decode=True)` for a leaf; `null` for a multipart the way it is there. */
function decodedPayload(part: MimePart): Buffer | null {
  if (part.body === null) return null;
  const raw = Buffer.from(part.body, 'latin1');
  const cte = (header(part, 'content-transfer-encoding') ?? '').toLowerCase();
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
    const joined = part.body.replace(/\r\n|\r|\n/g, '');
    const pad = joined.length % 4;
    return Buffer.from(pad ? joined + '='.repeat(4 - pad) : joined, 'base64');
  }
  return raw;
}

const HEADER_LINE = /^(From |[\x21-\x39\x3b-\x7e]*:|[\t ])/;

function splitLines(text: string): string[] {
  // `NLCRE_crack`: every line keeps its own terminator.
  const out: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '\n') {
      out.push(text.slice(start, i + 1));
      start = i + 1;
    } else if (ch === '\r') {
      const end = text[i + 1] === '\n' ? i + 2 : i + 1;
      out.push(text.slice(start, end));
      start = end;
      i = end - 1;
    }
  }
  if (start < text.length) out.push(text.slice(start));
  return out;
}

function stripEol(line: string): string {
  return line.replace(/\r\n$|\r$|\n$/, '');
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** `email.feedparser` for what `extract_mhtml` walks: headers, multipart, message/*. */
function parseMessage(lines: string[], defaultType: string): MimePart {
  const part: MimePart = { headers: [], body: null, children: [], defaultType };
  // `_parse_headers`: up to the first line that is not a header; a blank line is consumed.
  let at = 0;
  const raw: string[][] = [];
  while (at < lines.length) {
    const line = lines[at] as string;
    if (!HEADER_LINE.test(line)) {
      if (/^(\r\n|\r|\n)$/.test(line)) at += 1;
      break;
    }
    if (/^[ \t]/.test(line) && raw.length) (raw[raw.length - 1] as string[]).push(line);
    else raw.push([line]);
    at += 1;
  }
  for (const source of raw) {
    const first = source[0] as string;
    if (first.startsWith('From ')) continue;
    const colon = first.indexOf(':');
    if (colon < 0) continue;
    const name = first.slice(0, colon);
    const value = (first.slice(colon + 1).replace(/^[ \t]+/, '') + source.slice(1).join('')).replace(/[\r\n]+$/, '');
    part.headers.push([name, value]);
  }
  const body = lines.slice(at);
  const maintype = contentMaintype(part);
  if (maintype === 'message') {
    part.children.push(parseMessage(body, 'text/plain'));
    return part;
  }
  if (maintype === 'multipart') {
    const boundary = boundaryOf(part);
    if (boundary === undefined) {
      part.body = body.join('');
      return part;
    }
    const childDefault = contentType(part) === 'multipart/digest' ? 'message/rfc822' : 'text/plain';
    const boundaryRe = new RegExp(`^(--${escapeRegex(boundary)})(--)?([ \\t]*)(\\r\\n|\\r|\\n)?$`);
    let k = 0;
    let sawBoundary = false;
    while (k < body.length) {
      const line = body[k] as string;
      const mo = boundaryRe.exec(line);
      k += 1;
      if (!mo) continue;
      if (mo[2]) break;
      // Consume any multiple boundary lines that may be following.
      while (k < body.length && boundaryRe.test(body[k] as string)) k += 1;
      const sub: string[] = [];
      while (k < body.length && !boundaryRe.test(body[k] as string)) {
        sub.push(body[k] as string);
        k += 1;
      }
      const child = parseMessage(sub, childDefault);
      // The newline preceding the boundary belongs to the boundary, not to the part — and
      // the reference strips it after every subpart, closing boundary seen or not.
      if (child.body !== null) child.body = stripEol(child.body);
      part.children.push(child);
      sawBoundary = true;
    }
    if (!sawBoundary) part.body = body.join('');
    return part;
  }
  part.body = body.join('');
  return part;
}

function* walk(part: MimePart): IterableIterator<MimePart> {
  yield part;
  for (const child of part.children) yield* walk(child);
}

function decodedBody(part: MimePart): string {
  const payload = decodedPayload(part);
  if (payload === null) return '';
  return decodeCharset(payload, contentCharset(part) ?? 'utf-8');
}
// ------------------------------------------------------------- J96-4: the new seam names

/** `Path(p).stat().st_size`: the size every refusal and every ceiling names. */
export function fileSize(path: string): number {
  return statSync(pyPathStr(path)).size;
}

// Python's `\s` and `\b` are Unicode-aware in a `str` pattern; the classes below say so.
const HTML_HEAD = new RegExp(
  `<(?:!doctype${PY_WS_CLASS}+html|html(?![\\p{L}\\p{N}_])|head(?![\\p{L}\\p{N}_])|body(?![\\p{L}\\p{N}_]))`,
  'iu',
);

/** `text[:n]` counts CODE POINTS, which `String.prototype.slice` does not. */
function sliceChars(text: string, n: number): string {
  let out = '';
  let count = 0;
  for (const ch of text) {
    if (count >= n) break;
    out += ch;
    count += 1;
  }
  return out;
}

/** `_HTML_HEAD.search(stripped[:2048])`: the head of an HTML document, in its first 2048 characters. */
export function htmlHead(stripped: string): boolean {
  return HTML_HEAD.test(sliceChars(stripped, 2048));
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
 * the content type, the decoded payload and the charset label `extractMhtml` reads off each.
 */
export function mimeLeaves(raw: Buffer): MimeLeaf[] {
  const message = parseMessage(splitLines(raw.toString('latin1')), 'text/plain');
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
}

/** `_decoded_body`: a part's payload as text, its `charset` label deciding how (`decodeCharset`). */
export function decodeBody(payload: Buffer | null, charset: string | null): string {
  if (payload === null) return '';
  return decodeCharset(payload, charset ?? 'utf-8');
}

/**
 * `decodeBody` of one leaf `mimeLeaves` answered (J96-X). The Python half is the hand-written
 * `_decoded_body(part)` over the `email` part the leaf came from whenever a caller has rebound
 * `bantamkit.docread._decoded_body` (the hand-written `extract_mhtml` called it by its module
 * name); otherwise, as here, `decodeBody` of the leaf's payload and charset.
 */
export function decodeLeaf(leaf: MimeLeaf): string {
  return decodeBody(leaf.payload, leaf.charset);
}

// The C0 codes that are binary framing in a sniffed head: every C0 code but tab, the newline
// family and ESC (`docread.ts`'s `TEXT_CONTROLS`).
// eslint-disable-next-line no-control-regex
const HEAD_BINARY_CONTROL = /[\x00-\x08\x0e-\x1a\x1c-\x1f]/;

/**
 * Whether a sniffed head holds a C0 code that is binary framing (`textKind`, J96-X). The Python
 * half is the hand-written `_text_kind`'s test, `any(_is_binary_control(ch) for ch in text)`,
 * read through `bantamkit.docread` when a caller has rebound `_is_binary_control` or
 * `_TEXT_CONTROLS` there, and one regex search over the same 26 codes otherwise.
 */
export function hasBinaryControl(text: string): boolean {
  return HEAD_BINARY_CONTROL.test(text);
}

/**
 * The first C0 code in `text` that is binary framing (`extractText`, J96-X): the text before it
 * and its code, or `null` where there is none. The Python half is the hand-written
 * `extract_text`'s `_BINARY_CONTROL.search(text)`, read through `bantamkit.docread` (so a caller
 * that rebound `_BINARY_CONTROL` there is read), `text[:m.start()]` and `ord(m.group())`.
 */
export function binaryControl(text: string): [string, number] | null {
  const found = HEAD_BINARY_CONTROL.exec(text);
  if (found === null) return null;
  return [text.slice(0, found.index), found[0].charCodeAt(0)];
}

/**
 * The refusal a library error became, thrown by the caller (`throw refusalFrom(err, ...)`):
 * here, `refusal` itself. The Python half raises it `from None` inside a handler of the library
 * exception the adapter restated (`err.__context__`), as the hand-written `_open` / `_read` /
 * `_parse` raised theirs, so `__context__` and `__suppress_context__` are what they were (J96-X).
 */
export function refusalFrom(err: unknown, refusal: DocumentReadError): DocumentReadError {
  void err;
  return refusal;
}

/**
 * The refusal for a member the archive does not hold, thrown by the caller: here, `refusal`
 * itself. The Python half raises it `from None` inside the handler of the `KeyError`
 * `ZipFile.getinfo(name)` raises, the exception the hand-written `_read` caught (J96-X).
 */
export function missingMember(zf: ZipReader, name: string, refusal: DocumentReadError): DocumentReadError {
  void zf;
  void name;
  return refusal;
}

/**
 * The kinds only the Python server reads (`pdf` through `pdfread`, `doc` and `rtf` through
 * `/usr/bin/textutil`): their `Document`, or `null` where this runtime has no reader for `kind`.
 * Always `null` on Node, so `extract` refuses them with the ruled sentence (docs/porting.md,
 * "pdf, doc and rtf on Node"); the Python half is the hand-written `extract_pdf` /
 * `extract_textutil`, so no capability is lost there.
 */
export function readPythonOnly(path: string, kind: string): Document | null {
  void path;
  void kind;
  return null;
}

// ------------------------------------------------------------------ one worksheet's cells

/** `NS_S` (`docread.ts`), the spreadsheetml namespace a cell's tags are expanded with. */
const SHEET_NS = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}';

/** `seq[index]` for a Python list: a negative index counts from the end (a copy of `docread.ts`'s). */
function pyIndex<T>(list: readonly T[], index: number | bigint): T | undefined {
  // A `bigint` (`pyInt` past 2**53) is out of every list's range, either end.
  if (typeof index === 'bigint') return undefined;
  const i = index < 0 ? list.length + index : index;
  return i >= 0 && i < list.length ? list[i] : undefined;
}

function cellText(cell: XmlElement, kind: string | undefined, shared: readonly string[]): string {
  if (kind === 'inlineStr') {
    const node = cell.first(SHEET_NS + 'is');
    if (node === undefined) return '';
    let out = '';
    for (const t of node.iter(SHEET_NS + 't')) out += t.text;
    return out;
  }
  const value = cell.first(SHEET_NS + 'v');
  const raw = value === undefined ? '' : value.text;
  if (kind === 's') {
    const index = pyInt(raw);
    const hit = index === null ? undefined : pyIndex(shared, index);
    if (hit === undefined) {
      throw new DocumentReadError(
        `cell ${cell.get('r') ?? 'None'} indexes shared string ${pyRepr(raw)}, ` +
          `but the table has ${shared.length} entries`,
      );
    }
    return hit;
  }
  if (kind === 'b') return raw === '1' ? 'TRUE' : 'FALSE';
  return raw;
}

/**
 * The text of each `<si>` of a shared-string table, in order (`sharedStrings`'s walk, moved here
 * unchanged, J96-P): its direct `<t>`, or the `<t>` of each `<r>` run, joined; `<rPh>` phonetics
 * are skipped. The Python half is the hand-written `_shared_strings` loop over the `ET.Element`.
 */
export function sharedStringTexts(root: XmlElement): string[] {
  const out: string[] = [];
  for (const si of root.children) {
    const runs: string[] = [];
    for (const child of si.children) {
      if (child.tag === SHEET_NS + 't') runs.push(child.text);
      else if (child.tag === SHEET_NS + 'r') {
        for (const sub of child.children) if (sub.tag === SHEET_NS + 't') runs.push(sub.text);
      }
    }
    out.push(runs.join(''));
  }
  return out;
}

/** What `sheetTally` hands `sheetRows`: the rendered rows and the counts the omissions are made of. */
export interface SheetTally {
  rows: string[];
  /** Rows that rendered as an empty line. */
  blank: number;
  /** Per date format code, per column: the stored numbers it formats. */
  dated: Map<string, Map<number, number>>;
  /** Per reason `columnIndex` gave, per column: the cells it could not place. */
  unplaced: Map<string, Map<number, number>>;
  /** Per column: the cells a later cell in the same row replaced. */
  duplicated: Map<number, number>;
}

/**
 * The per-cell walk of `sheetRows` (`docread.ts`), moved here unchanged (J96-P): every `<row>`
 * under `root`, each cell's text placed in its column, one tab-joined line per row, the workbook
 * budget charged per row, and the counts the omissions are made of. `sheetRows` still builds the
 * omissions from them, in the order it always did.
 *
 * A seam because of speed and nothing else: the Python half is the hand-written `_sheet_rows`
 * loop (`_cell_text`, `_column`, `_clean`) over the `ET.Element` itself, which ran a 300,000-cell
 * sheet in a third of the time the generated loop took through the `XmlElement` adapter. It
 * answers what this one does: `test_docread_seams.py` asks both halves the same sheets, and the
 * J96-P sweep held every `extract` and `page` answer of the corpus.
 */
export function sheetTally(
  root: XmlElement,
  shared: readonly string[],
  dateStyles: readonly string[],
  budget: { remaining: number; total: number; dropped: number },
): SheetTally {
  const rows: string[] = [];
  let blank = 0;
  const dated = new Map<string, Map<number, number>>();
  const unplaced = new Map<string, Map<number, number>>();
  const duplicated = new Map<number, number>();
  for (const row of root.iter(SHEET_NS + 'row')) {
    budget.total += 1;
    if (budget.remaining <= 0) {
      budget.dropped += 1;
      continue;
    }
    const cells = new Map<number, string>();
    let position = 0;
    for (const cell of row.iter(SHEET_NS + 'c')) {
      const t = cell.get('t');
      const text = clean(cellText(cell, t, shared));
      const at = position;
      position += 1;
      if (!text) continue;
      const [column, unplaceable] = columnIndex(cell.get('r'), at);
      if (cells.has(column)) duplicated.set(column, (duplicated.get(column) ?? 0) + 1);
      cells.set(column, text);
      if (unplaceable) {
        let seen = unplaced.get(unplaceable);
        if (seen === undefined) {
          seen = new Map();
          unplaced.set(unplaceable, seen);
        }
        seen.set(column, (seen.get(column) ?? 0) + 1);
      }
      if (t === undefined || t === 'n') {
        const style = pyInt(cell.get('s') || '0');
        const code = style === null ? '' : (pyIndex(dateStyles, style) ?? '');
        if (code) {
          let columns = dated.get(code);
          if (columns === undefined) {
            columns = new Map();
            dated.set(code, columns);
          }
          columns.set(column, (columns.get(column) ?? 0) + 1);
        }
      }
    }
    // A loop, not `Math.max(...cells.keys())`: spreading 300k keys into one call is a
    // `RangeError: Maximum call stack size exceeded` (measured, review round 3).
    let width = 0;
    for (const column of cells.keys()) if (column + 1 > width) width = column + 1;
    const fields: string[] = [];
    for (let k = 0; k < width; k += 1) fields.push(cells.get(k) ?? '');
    const line = fields.join('\t');
    budget.remaining -= utf8Length(line);
    if (!line) blank += 1;
    rows.push(line);
  }
  return { rows, blank, dated, unplaced, duplicated };
}

// ------------------------------------------------------------------ a document's paragraphs

/** `NS_W` (`docread.ts`), the wordprocessingml namespace. */
const WORD_NS = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}';

/**
 * The rows of a `word/document.xml` (`extractDocx`'s walk, moved here unchanged, J96-P): one per
 * `<w:p>` in document order whose text is not blank, its `<w:t>` runs joined, `<w:tab>`, `<w:br>`
 * and `<w:cr>` read as a space, a tab or line break in a run flattened (`clean`), the row
 * stripped. The Python half is the hand-written `extract_docx` loop over the `ET.Element`.
 */
export function paragraphRows(root: XmlElement): string[] {
  const rows: string[] = [];
  for (const para of root.iter(WORD_NS + 'p')) {
    const runs: string[] = [];
    for (const node of para.iter()) {
      if (node.tag === WORD_NS + 't') runs.push(node.text);
      else if (node.tag === WORD_NS + 'tab' || node.tag === WORD_NS + 'br' || node.tag === WORD_NS + 'cr') runs.push(' ');
    }
    const text = pyStrip(clean(runs.join('')));
    if (text) rows.push(text);
  }
  return rows;
}

// ------------------------------------------------------------------ a plain text file's lines

/**
 * One LINE of the file is one row, verbatim (`extractText`'s, moved here unchanged, J96-P): a final
 * line break ends the last row rather than opening another, and a CRLF's `\r` goes with its `\n`.
 * The Python half is the hand-written `_text_rows` (`str.split`, no per-line check of the text).
 */
export function textRows(text: string): string[] {
  if (!text) return [];
  if (text.endsWith('\n')) text = text.slice(0, -1);
  return text.split('\n').map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line));
}
