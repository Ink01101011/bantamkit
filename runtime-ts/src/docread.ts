/**
 * The Node half of `runtime-py/src/bantamkit/docread.py`: deterministic text extraction,
 * addressable by part and row, dispatched on what a file IS.
 *
 * The Python module is the reference and this file COPIES it — its rows, its omission
 * records and its sentences, byte for byte, for the kinds it reads: `text`, `xlsx`,
 * `docx`, `html` and `mhtml`. Every constant, token and sentence below is the Python
 * one; where the reference reads something this half does not (`pdf` through
 * `pdfread`, `doc`/`rtf` through `/usr/bin/textutil`), `sniff` still IDENTIFIES the
 * container so the refusal names it, and `extract` refuses with a sentence that is a
 * DELIBERATE divergence recorded in `docs/porting.md`.
 *
 * No third-party dependency. The reference leans on four standard-library modules that
 * Node does not ship, and each is replaced by the smallest hand-written reader that
 * reproduces the reference's answers on the reference's own fixtures:
 *
 * - `zipfile`    -> `ZipReader`: central-directory walk, stored + deflate (`node:zlib`
 *                   `inflateRawSync`), CRC-32 checked the way `ZipFile.read` checks it.
 * - `xml.etree`  -> `parseXml`: a namespace-expanding element tree with `.text`,
 *                   `iter(tag)`, `find(tag)` and direct-child iteration — the four ET
 *                   operations `docread.py` actually calls.
 * - `html.parser` + `html.unescape` -> `HtmlText` over a line-for-line port of
 *                   `HTMLParser.goahead` (CPython 3.12.13, `convert_charrefs=True`), so
 *                   the DATA CHUNKS arrive in the same pieces — the chunking is visible in
 *                   the rows because `_HtmlText` joins chunks with a space.
 * - `email`      -> `parseMime`: multipart boundaries, header unfolding, Content-Type
 *                   parameters, quoted-printable (`binascii.a2b_qp`) and base64.
 *
 * Python string semantics that JavaScript does not share are ported explicitly rather
 * than approximated: `str.strip()`/`split()`/`splitlines()` use Python's whitespace and
 * line-boundary sets (`PY_WS`, `pySplitlines`), `repr()` of a `str` and of `bytes` is
 * `pyRepr`/`bytesRepr`, `sorted()` compares by code point (`cmpCodepoint`), and a UTF-8
 * decode error reports the same `start` offset and `reason` CPython's decoder does
 * (`utf8Scan`).
 */

import { DocumentReadError } from './docerror.js';
import {
  BadZipFile,
  binaryControl,
  XmlElement,
  XmlEncodingError,
  XmlParseError,
  ZipReader,
  bytesRepr,
  decodeLeaf,
  decodeUtf8,
  errorMessage,
  fileSize,
  hasBinaryControl,
  htmlHead,
  htmlRows,
  isDamagedMember,
  isMimeHeaderUnparsable,
  isOsError,
  isUnreadableOptional,
  type MimeLeaf,
  mimeLeaves,
  missingMember,
  normJoin,
  parseXml,
  posixDirname,
  pyInt,
  pySplitlines,
  readPrefix,
  readPythonOnly,
  refusalFrom,
  paragraphRows,
  relsMemberOf,
  sharedStringTexts,
  sheetTally,
  textRows,
  statPath,
  utf8Cut,
  utf8Length,
  utf8Prefix,
  ZipMemberUnreadable,
  ZipNameNotUtf8,
} from './docseams.js';
import { pyJoin, pyName, pySuffix } from './memory/pyfs.js';
import { cmpCodepoint, pyRepr, pyStrip } from './pysem.js';

export const NS_S = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}';
export const NS_W = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}';
export const NS_R = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}';

// Read directly, by this module, with nothing outside the standard library — the Python
// tuple verbatim, because `_unsupported_remedy` prints it and the sentence must match.
export const SUPPORTED = ['text', 'xlsx', 'docx', 'pdf', 'html', 'mhtml'] as const;
export const TEXTUTIL_SUPPORTED = ['doc', 'rtf'] as const;
export const TEXTUTIL = '/usr/bin/textutil';
export const DEFAULT_ROW_LIMIT = 50;
export const PAGE_MAX_ROWS = 200;
export const PAGE_MAX_BYTES = 3072;
export const TEXT_MAX_BYTES = 16 * 1024 * 1024;

export const OMIT_MEDIA = 'media';
export const OMIT_BLANK_ROWS = 'blank-rows';
export const OMIT_NUMBER_FORMAT = 'number-format';
export const OMIT_UNREAD_PAGE = 'unread-page';
export const OMIT_UNMAPPED = 'unmapped-text';
export const OMIT_UNREAD_TAIL = 'unread-tail';
// What a ceiling THIS READER imposes kept out of the rows. Not a property of the file, which
// is exactly why it is declared as a count instead of applied in silence. Three ceilings carry
// it here, and each one names its own number in `what`: bytes past `TEXT_MAX_BYTES` for a
// plain-text file and for the markup of an `.html`/`.mhtml` (the same constant, because "how
// much of a file this reader reads" is one number and not one per container), and rows past
// `XLSX_MAX_TEXT_BYTES` for a workbook, where the thing that runs away is the RENDERING rather
// than the file. The reference has a FOURTH — `textutil`'s output for a `.doc` or an `.rtf` —
// which this side cannot have and does not owe, because it does not read those two kinds at
// all (docs/porting.md, "pdf, doc and rtf on Node").
//
// The principle overclaimed until review round 5 (H3), and the correction is worth stating
// because the sentence is what stopped anyone looking: `.docx` had no ceiling of any kind, and
// on the reference `.doc` and `.rtf` had none either. MEASURED here 2026-09-06 before the
// member ceiling existed: a 41,254-byte `.docx` rendered 40,000,099 bytes of text in 306 ms —
// 2.38x `TEXT_MAX_BYTES` — with `doc.omissions` and `part.omissions` both empty.
//
// `ZIP_MEMBER_MAX_BYTES` is deliberately NOT one of these, and that is the honest amendment
// rather than a fifth token: it refuses instead of disclosing, because half an XML member is
// not a smaller XML member. So an OOXML container is bounded by what this reader will PARSE
// and says so by refusing; every other container is bounded by what it will READ and says so
// by counting. `.docx` needs no rendering budget on top of that: the text a `<w:t>` walk
// produces can never exceed the bytes of the part it walked.
export const OMIT_SIZE_CAP = 'size-cap';
// A worksheet cell whose own `r` reference could not place it: not letters-then-digits, or a
// column past the last one the format has. The cell's TEXT is in the rows, at its XML
// position; what the rows do not carry is the column the file asked for. Counted per reason,
// with the columns it landed in, exactly as `number-format` is counted per format code.
export const OMIT_UNPLACED_CELL = 'unplaced-cell';
// A worksheet cell a LATER cell in the same row and column replaced. Last-wins is what both
// runtimes do and what a writer's own second cell means, so the reading is kept; what was not
// kept was the disclosure. Counted with the columns it happened in, like every other cell this
// reader could not put in the rows.
export const OMIT_DUPLICATE_CELL = 'duplicate-cell';

// The refusal class lives in `docerror.ts` (J96-4) so `docseams.ts` can raise it too.
export { DocumentReadError };

// ts2py reads `x.exists`, `x.named`, `x.count` and `x.index` as the methods of those names that
// other compiled modules declare, unless the receiver's declared type is an interface or a type
// literal naming the field as data (J87-12). These declare it; each is the plain field read.

/** What `statPath` answers, as `sniffOpen` and `openZip` read it. */
type StatSeen = { readonly exists: boolean; readonly isDir: boolean };

/** `container.named`. */
function namedOf(container: { readonly named: string }): string {
  return container.named;
}

/** `omission.count`. */
function countOf(omission: { readonly count: number }): number {
  return omission.count;
}

// J96-4: the seams (`docseams.ts`, not compiled: each an `[[adapter]]` row whose Python half is
// the hand-written parser) re-exported under the names this module always exported them by.
export {
  a2bUu,
  BadZipFile,
  bytesRepr,
  crc32,
  decodeCharset,
  decodeQuotedPrintable,
  decodeUu,
  htmlRows,
  parseXml,
  pyCodecModule,
  pyNormalizeEncoding,
  pySplit,
  pySplitlines,
  unescape,
  utf8Scan,
  XmlElement,
  XmlEncodingError,
  XmlParseError,
  ZipMemberUnreadable,
  ZipMethodUnsupported,
  ZipReader,
} from './docseams.js';
export type { Utf8Scan } from './docseams.js';

export { cmpCodepoint, pyRepr, pyStrip };

function pyLstripChars(s: string, chars: string): string {
  let start = 0;
  while (start < s.length && chars.includes(s[start] as string)) start += 1;
  return s.slice(start);
}

/** Python list indexing: negative counts from the end, out of range is `undefined`. */
function pySorted(items: Iterable<string>): string[] {
  return [...items].sort(cmpCodepoint);
}

/**
 * `str(Path(p))`: `//` and `.` segments collapsed, a trailing slash dropped, nothing resolved.
 *
 * This is ALSO the string every `fs` call in this module receives, because it is the string
 * the reference hands the kernel: `Path('')` is `.` (the cwd — a directory, on the
 * reference), and `Path('a/b/.')` is `a/b`, so `stat('README.md/.')` on the reference is a
 * stat of the FILE, where a raw `statSync('README.md/.')` is ENOTDIR. Measured (job43 F3):
 * `''` read as `no such file: .` here and `. is a directory, not a document` there.
 *
 * The parsing is `pyfs`'s — `PurePath`'s own, with the Windows flavour on Windows — so a
 * sentence printed under `win32` carries `C:\\docs\\a.docx` where the reference prints it,
 * and `Path('C:/docs/a.docx').name` is `a.docx` on both. Until job43 G2 this module had its
 * own POSIX-only copy of the three helpers, and every sentence on Windows would have named
 * the path with the separators the CALLER wrote.
 */
function pyPathStr(path: string): string {
  return pyJoin(path);
}

/** `Path(p).name`: the last component of the collapsed path — `''` for `''`, `.` and `/`. */
function pyPathName(path: string): string {
  return pyName(path);
}

/** `posixpath.splitext(name)[1]`. Leading dots of the basename never begin an extension. */
function posixSplitextExt(name: string): string {
  const slash = name.lastIndexOf('/');
  const dot = name.lastIndexOf('.');
  if (dot <= slash) return '';
  let first = slash + 1;
  while (first < dot && name[first] === '.') first += 1;
  return first < dot ? name.slice(dot) : '';
}

// ------------------------------------------------------------------------ the data model

export interface OmissionDict {
  subject: string;
  count: number;
  size: number;
  where: string[];
  what: string;
  facts: Record<string, number>;
}

/** Something the file holds that the rows do not carry, as a COUNT and the fact behind it. */
export class Omission {
  // Declared fields and not parameter properties (J96-4): ts2py compiles a field the class
  // declares. The same six own properties, in the same order, as before.
  readonly subject: string;
  readonly count: number;
  readonly size: number;
  readonly where: readonly string[];
  readonly what: string;
  readonly facts: readonly (readonly [string, number])[];

  constructor(
    subject: string,
    count: number,
    size: number = 0,
    where: readonly string[] = [],
    what: string = '',
    facts: readonly (readonly [string, number])[] = [],
  ) {
    this.subject = subject;
    this.count = count;
    this.size = size;
    this.where = where;
    this.what = what;
    this.facts = facts;
  }

  /** The primitive form the contract layer takes, keys in the reference's order. */
  asDict(): OmissionDict {
    const facts: Record<string, number> = {};
    for (const [name, value] of this.facts) facts[name] = value;
    return {
      subject: this.subject,
      count: this.count,
      size: this.size,
      where: [...this.where],
      what: this.what,
      facts,
    };
  }
}

/** One addressable unit: a worksheet, or a `.docx` body. `rows` are rendered lines. */
export class Part {
  readonly name: string;
  readonly index: number;
  readonly rows: readonly string[];
  readonly omissions: readonly Omission[];

  constructor(name: string, index: number, rows: readonly string[], omissions: readonly Omission[] = []) {
    this.name = name;
    this.index = index;
    this.rows = rows;
    this.omissions = omissions;
  }

  get rowCount(): number {
    return this.rows.length;
  }

  /** UTF-8 bytes of this part's full rendering. EXTRACTED size, not file size. */
  get textBytes(): number {
    return utf8Length(this.rows.join('\n'));
  }
}

export class Document {
  readonly kind: string;
  readonly parts: readonly Part[];
  readonly omissions: readonly Omission[];

  constructor(kind: string, parts: readonly Part[], omissions: readonly Omission[] = []) {
    this.kind = kind;
    this.parts = parts;
    this.omissions = omissions;
  }

  get textBytes(): number {
    return this.parts.reduce((sum, p) => sum + p.textBytes, 0);
  }

  /** Resolve by exact sheet name, else by 0-based index. Names win over numeric keys. */
  part(key: string | number): Part {
    for (const p of this.parts) {
      if (p.name === key) return p;
    }
    const numeric = typeof key === 'number' ? key : /^[0-9]+$/.test(key.replace(/^-+/, '')) ? pyInt(key) : null;
    if (numeric !== null) {
      if (numeric >= 0 && numeric < this.parts.length) return this.parts[Number(numeric)] as Part;
    }
    const names = this.parts.map((p) => pyRepr(p.name)).join(', ');
    const shown = typeof key === 'number' ? String(key) : pyRepr(key);
    throw new DocumentReadError(`no part ${shown}; this document has ${this.parts.length}: ${names}`);
  }
}

/** A row slice of one part. `nextOffset` is null exactly when the part is exhausted. */
export class Page {
  readonly part: string;
  readonly offset: number;
  readonly rows: readonly string[];
  readonly totalRows: number;
  readonly nextOffset: number | null;
  readonly truncatedBytes: number;

  constructor(
    part: string,
    offset: number,
    rows: readonly string[],
    totalRows: number,
    nextOffset: number | null,
    truncatedBytes: number = 0,
  ) {
    this.part = part;
    this.offset = offset;
    this.rows = rows;
    this.totalRows = totalRows;
    this.nextOffset = nextOffset;
    this.truncatedBytes = truncatedBytes;
  }

  get text(): string {
    return this.rows.join('\n');
  }
}

/** One rendered row is one line: no embedded newline or tab may survive a cell value. */
function clean(text: string): string {
  // One pass, and none for a text with nothing to replace: the same string as three replaces.
  return ROW_BREAKS.test(text) ? String(text).replace(ROW_BREAKS_ALL, ' ') : text;
}
const ROW_BREAKS = /[\t\r\n]/;
const ROW_BREAKS_ALL = /[\t\r\n]/g;

// --------------------------------------------------------------- what a file IS, from bytes

/** The container a file's own bytes declare it to be. `kind` decides; `what` explains. */
export class Container {
  readonly kind: string;
  readonly what: string;
  readonly named: string;

  constructor(kind: string, what: string, named: string) {
    this.kind = kind;
    this.what = what;
    this.named = named;
  }

  /** True when the name promises a container the bytes do not deliver. */
  get suffixLies(): boolean {
    const expected = lookup(SUFFIX_KINDS, this.named);
    return expected !== undefined && expected !== this.kind;
  }
}

export const SUFFIX_KINDS: Readonly<Record<string, string>> = {
  xlsx: 'xlsx',
  docx: 'docx',
  pptx: 'pptx',
  pdf: 'pdf',
  doc: 'doc',
  xls: 'doc',
  ppt: 'doc',
  rtf: 'rtf',
  htm: 'html',
  html: 'html',
  mht: 'mhtml',
  mhtml: 'mhtml',
  eml: 'mhtml',
  mov: 'isobmff',
  mp4: 'isobmff',
  m4a: 'isobmff',
  m4v: 'isobmff',
  png: 'png',
  jpg: 'jpeg',
  jpeg: 'jpeg',
  gif: 'gif',
  gz: 'gzip',
  zip: 'zip',
};

const WHAT: Readonly<Record<string, string>> = {
  doc: 'an OLE2 compound file (the pre-2007 Office binary)',
  rtf: 'an RTF document',
  woff2: 'a WOFF2 web font',
  woff: 'a WOFF web font',
  zstd: 'a zstd-compressed stream',
  xz: 'an xz-compressed stream',
  sqlite: 'a SQLite 3 database',
  wasm: 'a WebAssembly module',
};

const MAGIC: readonly (readonly [Uint8Array, string])[] = [
  [Buffer.from('%PDF-', 'latin1'), 'pdf'],
  [Buffer.from('\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1', 'latin1'), 'doc'],
  [Buffer.from('{\\rtf', 'latin1'), 'rtf'],
  [Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), 'png'],
  [Buffer.from('\xff\xd8\xff', 'latin1'), 'jpeg'],
  [Buffer.from('GIF8', 'latin1'), 'gif'],
  [Buffer.from('\x1f\x8b', 'latin1'), 'gzip'],
  [Buffer.from('Rar!\x1a\x07', 'latin1'), 'rar'],
  [Buffer.from("7z\xbc\xaf'\x1c", 'latin1'), '7z'],
  [Buffer.from('%!PS', 'latin1'), 'postscript'],
  [Buffer.from('\x7fELF', 'latin1'), 'elf'],
  [Buffer.from('BZh', 'latin1'), 'bzip2'],
  [Buffer.from('SQLite format 3\x00', 'latin1'), 'sqlite'],
  [Buffer.from('\xfd7zXZ\x00', 'latin1'), 'xz'],
  [Buffer.from('wOF2\x00\x01\x00\x00', 'latin1'), 'woff2'],
  [Buffer.from('wOF2OTTO', 'latin1'), 'woff2'],
  [Buffer.from('wOFF\x00\x01\x00\x00', 'latin1'), 'woff'],
  [Buffer.from('wOFFOTTO', 'latin1'), 'woff'],
  [Buffer.from('\x28\xb5\x2f\xfd', 'latin1'), 'zstd'],
  [Buffer.from('\x00asm', 'latin1'), 'wasm'],
];

const ZIP_MEMBERS: readonly (readonly [string, string])[] = [
  ['xl/workbook.xml', 'xlsx'],
  ['word/document.xml', 'docx'],
  ['ppt/presentation.xml', 'pptx'],
];

export const HEAD_BYTES = 4096;
const MIME_HEADER = /^[A-Za-z][A-Za-z0-9-]*:[ \t]/;

// The C0 codes a plain-text document legitimately carries: tab, the newline family, and ESC.
const TEXT_CONTROLS = new Set([0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x1b]);

// Not called by this module since J96-P: the per-code definition the seams' class
// (`hasBinaryControl`, `binaryControl` in `docseams.ts`, J96-X) is held to.
function isBinaryControl(code: number): boolean {
  return code < 0x20 && !TEXT_CONTROLS.has(code);
}

function startsWith(head: Uint8Array, magic: Uint8Array): boolean {
  if (head.length < magic.length) return false;
  for (let i = 0; i < magic.length; i += 1) if (head[i] !== magic[i]) return false;
  return true;
}

/**
 * What a `PK`-headed file IS, **and the reader it took to find out** (entries (a)/(j)).
 *
 * The reader is handed back rather than dropped because `extract` needs the same bytes one
 * call later: before this, `sniff` read the whole archive off disk to list its members and the
 * extractor read it again, two whole-file `readFileSync` per `extract`. `null` for a zip this
 * could not open — the kinds that answer `null` are the ones no extractor is reached for.
 */
function zipKind(path: string, head: Uint8Array): [Container, ZipReader | null] {
  const named = pySuffix(path).toLowerCase().replace(/^\.+/, '');
  let names: string[];
  let mimetype = '';
  let zf: ZipReader | null = null;
  let listed = false;
  try {
    zf = ZipReader.open(path);
    names = zf.namelist();
    // `readMember`, not `zf.read`: an encrypted `mimetype` is the encrypted sentence naming
    // that member, never "damaged" (review round 3 measured the latter on an .odt), and a
    // `DocumentReadError` it raises leaves this function the way `_zip_kind` lets `_read`'s.
    if (names.includes('mimetype')) mimetype = decodeUtf8(readMember(zf, 'mimetype', path));
    listed = true;
  } catch (err) {
    if (err instanceof ZipNameNotUtf8) throw refusalFrom(err, nameNotUtf8(path, err));
    if (err instanceof BadZipFile || isOsError(err)) {
      return [
        new Container(
          'zip',
          `a truncated or damaged zip archive (it starts with ${bytesRepr(head.subarray(0, 8))})`,
          named,
        ),
        null,
      ];
    }
    throw err;
  } finally {
    // `_zip_kind`'s `with` closed the archive on EVERY way out of a failed read (J96-P, J96-X):
    // a `finally`, because on Python a library error the `catch` does not hold (a member name
    // that is not UTF-8 under flag 0x800 raises `UnicodeDecodeError`) never enters it.
    if (!listed && zf !== null) zf.close();
  }
  const members = new Set(names);
  for (const [member, kind] of ZIP_MEMBERS) {
    if (members.has(member)) return [new Container(kind, `an OOXML package holding ${member}`, named), zf];
  }
  if (mimetype.startsWith('application/vnd.oasis.opendocument')) {
    return [new Container('odf', `an OpenDocument package (${mimetype})`, named), zf];
  }
  const sample = pySorted(members).slice(0, 5).join(', ') || '(empty archive)';
  return [new Container('zip', `a zip archive that is no OOXML package; it holds: ${sample}`, named), zf];
}

/** `dict.get(key)`: own keys only, so `constructor` is not a hit. */
function lookup<T>(rec: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(rec, key) ? rec[key] : undefined;
}

/** Decode a TRUNCATED sample, tolerating a character the sample cut in half. */
function decodeHead(head: Uint8Array): string | null {
  const decoded = utf8Prefix(head, head.length < HEAD_BYTES);
  if (decoded.invalidAt >= 0) return null;
  return decoded.text;
}

function textKind(head: Uint8Array, named: string): Container | null {
  const text = decodeHead(head);
  if (text === null) return null;
  const stripped = pyLstripChars(text, '﻿ \t\r\n');
  const lines = pySplitlines(stripped).filter((line) => pyStrip(line));
  if (lines.length && MIME_HEADER.test(lines[0] as string)) {
    const block = lines.slice(0, 20).join('\n').toLowerCase();
    if (block.includes('mime-version:') || block.includes('content-type:')) {
      return new Container('mhtml', 'a MIME message / MHTML web archive', named);
    }
  }
  if (htmlHead(stripped)) {
    return new Container('html', 'an HTML document', named);
  }
  // One regex search, not a loop of `isBinaryControl` over the code points (J96-P): the class
  // is the same 26 codes, all below U+0020, so a UTF-16 unit matches it exactly where a code
  // point does (a surrogate is never one of them). A seam since J96-X (`hasBinaryControl`), so
  // the Python half can read `_is_binary_control` where a caller rebound it.
  if (!hasBinaryControl(text)) return new Container('text', 'plain text in no document container', named);
  return null;
}

/** What `path` IS. Magic bytes, then a zip's member list. The suffix is never consulted. */
export function sniff(path: string): Container {
  const [container, opened] = sniffOpen(path);
  // The hand-written `sniff` read a zip inside a `with`; the reader it does not hand on is closed.
  if (opened !== null) opened.close();
  return container;
}

/**
 * `sniff`, plus the `ZipReader` it had to open — the one caller that can reuse it is `extract`.
 *
 * Entries (a)/(j): deciding a `PK`-headed file is an OOXML package means reading the archive,
 * and the extractor then read it again, so ONE `extract` of a `.xlsx` cost two whole-file
 * `readFileSync` (MEASURED at 2 before this change, 1 after, by wrapping `node:fs` in a child
 * process). Public `sniff` still drops the reader, which is what it always did.
 *
 * The reader is a RETURN VALUE and never module state: its lifetime is the caller's, so it
 * cannot answer for a file that has changed on disk since. The single-entry document cache one
 * layer up is the thing that is allowed to remember, and it is keyed on (realpath, size,
 * mtime_ns) for exactly that reason.
 */
function sniffOpen(path: string): [Container, ZipReader | null] {
  const st: StatSeen = statPath(path);
  if (st.isDir) throw new DocumentReadError(`${pyPathStr(path)} is a directory, not a document`);
  if (!st.exists) throw new DocumentReadError(`no such file: ${pyPathStr(path)}`);
  const named = pySuffix(path).toLowerCase().replace(/^\.+/, '');
  const head = readPrefix(path, HEAD_BYTES);
  if (head.length === 0) return [new Container('empty', 'an empty file (0 bytes)', named), null];
  if (head[0] === 0x50 && head[1] === 0x4b) return zipKind(path, head);
  for (const [magic, kind] of MAGIC) {
    if (startsWith(head, magic)) {
      if (kind === 'pdf') {
        const version = pyStrip(head.subarray(1, 8).toString('latin1'));
        return [new Container('pdf', `a PDF document (${version})`, named), null];
      }
      return [new Container(kind, lookup(WHAT, kind) ?? `a ${kind} file`, named), null];
    }
  }
  if (head.subarray(4, 8).toString('latin1') === 'ftyp') {
    const brand = pyStrip(head.subarray(8, 12).toString('latin1')) || '?';
    return [
      new Container('isobmff', `an ISO base-media container, brand ${pyRepr(brand)} (video/audio)`, named),
      null,
    ];
  }
  const guessed = textKind(head, named);
  if (guessed !== null) return [guessed, null];
  return [
    new Container(
      'unknown',
      `not a recognised container; it starts with ${bytesRepr(head.subarray(0, 12))}`,
      named,
    ),
    null,
  ];
}

/** The one refusal sentence, and it names the CONTENT before it names anything else. */
function refuse(path: string, container: Container, remedy: string): DocumentReadError {
  const size = fileSize(path);
  let lie = '';
  if (container.suffixLies) lie = `; its name says .${namedOf(container)}, which its bytes do not`;
  return new DocumentReadError(
    `cannot read ${pyPathName(path)}: it is ${container.what}, ${size} bytes on disk${lie}. ${remedy}`,
  );
}

function unsupportedRemedy(): string {
  const direct = SUPPORTED.slice(0, -1).join(', ') + ` and ${SUPPORTED[SUPPORTED.length - 1]}`;
  const extra =
    TEXTUTIL_SUPPORTED.slice(0, -1).join(', ') +
    ` and ${TEXTUTIL_SUPPORTED[TEXTUTIL_SUPPORTED.length - 1]}`;
  return `this reader reads ${direct} directly, and ${extra} through ${TEXTUTIL}`;
}

/**
 * How much ONE MEMBER of a zip this reader will decompress and parse. The ceiling on the
 * PARSE, which is a different door from `XLSX_MAX_TEXT_BYTES`: that one bounds the text a
 * workbook renders, and it never stands in front of this, because `readMember` decompresses
 * the member whole and `parsePart` builds a tree from it before the first row is rendered.
 *
 * MEASURED 2026-09-06 on this machine, through `docread.extract` on THIS runtime at the
 * shipped constants, on a sheet of N `<row><c t="inlineStr"><is><t>x</t></is></c></row>`
 * deflated by `deflateRawSync`, peak RSS from `process.resourceUsage().maxRSS`:
 * 400,000 rows are 58,378 bytes on disk, declare 19,600,112, and took RSS from 102.2 MB to
 * 1,039.3 MB in 1,019 ms with NO omission; 1,000,000 rows are 143,939 bytes, declare
 * 49,000,112, and took it from 158.6 MB to 2,290.8 MB in 2,667 ms. Linear and unbounded —
 * the memory is the `XmlElement` tree, not the text, so a budget over the rendering could
 * not see it. The reference measured the same shape at 342.2 MB and 838.8 MB through
 * `tracemalloc`; the numbers are not comparable (one counts a Python allocator, the other a
 * whole process) and the SHAPE is what both of them state.
 *
 * 16 MiB, the number `TEXT_MAX_BYTES` states, because "how much of a file this reader reads"
 * is one number — but under its OWN NAME, because it bounds a member of a container and not a
 * file on a disk, and a bar that varies one must not be varying the other. The reference
 * measured the corpus behind the figure: 25 OOXML/ODF packages under the goal's roots, the
 * largest single XML member among them 4,283,286 bytes, 3.9x under this.
 *
 * A REFUSAL and not a truncation, which is the one place this module departs from
 * "disclose, never truncate": half an XML document is not a smaller XML document, and a tree
 * built from a severed member would carry text that is not what the file says. So the reader
 * stops and names the member, the number the file declares and its own ceiling.
 */
export const ZIP_MEMBER_MAX_BYTES = 16 * 1024 * 1024;

/**
 * G8 DZ3, ruled "neither" by the owner on 2026-12-10 (landed in J98-2): a member name the
 * central directory flags UTF-8 (bit 11) and that is not UTF-8. `zipfile` raised
 * `UnicodeDecodeError` out of `sniff` and `extract` on Python, and the port read the package
 * with U+FFFD in the name; both now refuse in this one sentence, from `sniff` and `extract`.
 */
function nameNotUtf8(path: string, err: ZipNameNotUtf8): DocumentReadError {
  return new DocumentReadError(
    `${pyPathName(path)} is a zip but the name of one of its members (${bytesRepr(err.raw)}) ` +
      'is flagged UTF-8 and is not UTF-8, so this reader cannot read it',
  );
}

function openZip(path: string): ZipReader {
  const st: StatSeen = statPath(path);
  if (!st.exists) throw new DocumentReadError(`no such file: ${pyPathStr(path)}`);
  try {
    return ZipReader.open(path);
  } catch (err) {
    if (err instanceof ZipNameNotUtf8) throw refusalFrom(err, nameNotUtf8(path, err));
    if (!(err instanceof BadZipFile)) throw err;
    const head = readPrefix(path, 8);
    throw refusalFrom(
      err,
      new DocumentReadError(
        `${pyPathName(path)} is not a zip archive, so it is not an OOXML document; ` +
          `it starts with ${bytesRepr(head)} (${fileSize(path)} bytes on disk)`,
      ),
    );
  }
}

/**
 * `_parse`: one part this reader cannot do without, or the refusal in the reader's words.
 *
 * The sentence carries NO line, column or parser phrase, on purpose: the reference's expat
 * and this hand-written walk would never agree on one, and the sentence is what the model
 * reads. `relTargets` and `dateFormats` are not routed through here, as `_rel_targets` and
 * `_date_formats` are not: a broken rels or styles part costs an omission or a date format,
 * never the rows.
 */
function parsePart(data: Uint8Array, member: string, path: string): XmlElement {
  try {
    return parseXml(data);
  } catch (err) {
    // J103-AY (J103-AR M3): a declared encoding this reader does not read is one refusal on both
    // packages, naming the label; it escaped as a bare `LookupError` / `ValueError` until J103-AY.
    if (err instanceof XmlEncodingError) {
      const label = errorMessage(err).slice('unknown encoding: '.length);
      throw refusalFrom(
        err,
        new DocumentReadError(
          `${pyPathName(path)} is a zip but its ${member} declares the encoding ${label}, which this reader does not read`,
        ),
      );
    }
    if (!(err instanceof XmlParseError)) throw err;
    throw refusalFrom(
      err,
      new DocumentReadError(
        `${pyPathName(path)} is a zip but its ${member} is not well-formed XML, so this reader cannot parse it`,
      ),
    );
  }
}

function readMember(zf: ZipReader, name: string, path: string): Buffer {
  if (!zf.has(name)) {
    const sample = pySorted(zf.namelist()).slice(0, 8).join(', ') || '(empty archive)';
    throw missingMember(
      zf,
      name,
      new DocumentReadError(`${pyPathName(path)} is a zip but has no ${name}; it contains: ${sample}`),
    );
  }
  // The fifth arm, and it is not zipfile's: a member that decompresses past
  // `ZIP_MEMBER_MAX_BYTES`. The gate is the UNCOMPRESSED SIZE the central directory declares,
  // read before anything is decompressed, and it is deliberately the cheapest possible check —
  // a member that says it is 46 MB costs no inflate at all to refuse. Those are the attacker's
  // bytes, so declaring LOW is answered one layer down, in `ZipReader.read`: the clamp there
  // is what makes this gate a ceiling rather than a suggestion.
  const declared = zf.declaredSize(name);
  if (declared > ZIP_MEMBER_MAX_BYTES) {
    throw new DocumentReadError(
      `${pyPathName(path)} is a zip but its ${name} declares ${declared} bytes uncompressed, ` +
        `past the ${ZIP_MEMBER_MAX_BYTES} bytes this reader parses, so this reader cannot parse it`,
    );
  }
  try {
    return zf.read(name);
  } catch (err) {
    // `_read`'s four arms, each the member and the fact. Encrypted and unsupported-method
    // say nothing zipfile said; damaged carries zipfile's/zlib's phrase in parentheses
    // (`Bad CRC-32 for file 'word/document.xml'`, `Error -3 while decompressing data:
    // invalid block type`) because a lying checksum and a broken stream are different facts
    // about the file, and `ZipReader`/`inflateRaw` rebuild both phrases from the same words.
    // Until review round 3 the method arm printed the encrypted sentence and the damaged
    // pair crossed the wire as `isError` frames, on both sides.
    if (err instanceof ZipMemberUnreadable) {
      if (err.method !== undefined) {
        throw refusalFrom(
          err,
          new DocumentReadError(
            `${pyPathName(path)} is a zip but its ${name} uses compression method ${err.method}, which this reader cannot decompress`,
          ),
        );
      }
      throw refusalFrom(
        err,
        new DocumentReadError(
          `${pyPathName(path)} is a zip but its ${name} is encrypted, so this reader cannot read it without a password`,
        ),
      );
    }
    if (isDamagedMember(err)) {
      throw refusalFrom(
        err,
        new DocumentReadError(
          `${pyPathName(path)} is a zip but its ${name} is damaged (${errorMessage(err)}), so this reader cannot read it`,
        ),
      );
    }
    throw err;
  }
}

// ------------------------------------------- what an OOXML package holds that no row carries

const MEDIA_MEMBER = /(?:^|\/)(?:media|embeddings)\/[^/]+$/;

function mediaIndex(zf: ZipReader): Map<string, number> {
  const out = new Map<string, number>();
  for (const info of zf.infolist()) {
    if (!info.isDir && MEDIA_MEMBER.test(info.filename)) out.set(info.filename, info.fileSize);
  }
  return out;
}

function relTargets(zf: ZipReader, member: string, members: Set<string>): string[] {
  const rels = relsMemberOf(member);
  if (!members.has(rels)) return [];
  let tree: XmlElement;
  try {
    tree = parseXml(zf.read(rels));
  } catch (err) {
    if (isUnreadableOptional(err)) return [];
    throw err;
  }
  const out: string[] = [];
  for (const rel of tree.children) {
    const target = rel.get('Target') ?? '';
    if (!target || rel.get('TargetMode') === 'External' || target.includes('://')) continue;
    if (target.startsWith('/')) out.push(target.replace(/^\/+/, ''));
    else out.push(normJoin(posixDirname(member), target));
  }
  return out;
}

function anchoredMedia(zf: ZipReader, member: string, media: Map<string, number>): Map<string, number> {
  const members = new Set(zf.namelist());
  const reached = new Map<string, number>();
  for (const first of relTargets(zf, member, members)) {
    const direct = media.get(first);
    if (direct !== undefined) {
      reached.set(first, direct);
      continue;
    }
    for (const second of relTargets(zf, first, members)) {
      const size = media.get(second);
      if (size !== undefined) reached.set(second, size);
    }
  }
  return reached;
}

// A `Map` and not a record (J96-4): ts2py refuses an integer-like key in an object literal.
const BUILTIN_DATE_FORMATS: ReadonlyMap<number, string> = new Map([
  [14, 'mm-dd-yy'],
  [15, 'd-mmm-yy'],
  [16, 'd-mmm'],
  [17, 'mmm-yy'],
  [18, 'h:mm AM/PM'],
  [19, 'h:mm:ss AM/PM'],
  [20, 'h:mm'],
  [21, 'h:mm:ss'],
  [22, 'm/d/yy h:mm'],
  [45, 'mm:ss'],
  [46, '[h]:mm:ss'],
  [47, 'mmss.0'],
]);

function isLocaleDateId(id: number): boolean {
  return (id >= 27 && id <= 36) || (id >= 50 && id <= 58);
}

const FORMAT_LITERAL = /\[[^\]]*\]|"[^"]*"|\\[^\n]/g;

export function isDateFormat(code: string): boolean {
  const bare = (code.replace(FORMAT_LITERAL, '').split(';')[0] as string).toLowerCase();
  return [...'ymdhs'].some((ch) => bare.includes(ch));
}

function dateFormats(zf: ZipReader): string[] {
  if (!zf.has('xl/styles.xml')) return [];
  let root: XmlElement;
  try {
    root = parseXml(zf.read('xl/styles.xml'));
  } catch (err) {
    if (isUnreadableOptional(err)) return [];
    throw err;
  }
  // A `numFmtId` past 2**53 is a `bigint` (`pyInt`), a key of its own, as `int()`'s is.
  const custom = new Map<number | bigint, string>();
  for (const node of root.iter(NS_S + 'numFmt')) {
    const id = pyInt(node.get('numFmtId') || '-1');
    if (id === null) continue;
    custom.set(id, node.get('formatCode') || '');
  }
  const cellXfs = root.first(NS_S + 'cellXfs');
  const out: string[] = [];
  for (const xf of cellXfs ? cellXfs.children : []) {
    const fmtId = pyInt(xf.get('numFmtId') || '0');
    if (fmtId === null) {
      out.push('');
      continue;
    }
    const code = custom.get(fmtId);
    if (code !== undefined) out.push(isDateFormat(code) ? code : '');
    // A `bigint` id (past 2**53) is no built-in one.
    else if (typeof fmtId !== 'number') out.push('');
    else if (BUILTIN_DATE_FORMATS.has(fmtId)) out.push(BUILTIN_DATE_FORMATS.get(fmtId) as string);
    else if (isLocaleDateId(fmtId)) out.push(`built-in numFmtId ${fmtId} (locale-dependent date)`);
    else out.push('');
  }
  return out;
}

// `String.fromCharCode(65 + rem)` for `rem` in 0..25, spelled as the alphabet (J96-4).
const COLUMN_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** 0 -> `A`. */
export function columnLetter(index: number): string {
  let letters = '';
  let i = index + 1;
  while (i) {
    const rem = (i - 1) % 26;
    i = Math.floor((i - 1) / 26);
    letters = (COLUMN_ALPHABET[rem] as string) + letters;
  }
  return letters;
}

/**
 * ECMA-376 gives a worksheet 16,384 columns, the last of them `XFD`. A reference past that
 * does not name a column of any workbook, so this reader will not build a row wide enough to
 * reach one. THE FORMAT'S NUMBER, not a limit invented here, which is why it is spelled as
 * the last column's name rather than as a round figure someone liked.
 */
export const XLSX_MAX_COLUMNS = 16384;
/**
 * Four letters is already 18,278 (`AAAA`), past `XFD` whatever the letters are. Checking the
 * LENGTH before the arithmetic is what keeps a megabyte of letters from being turned into a
 * megabyte-long number on the way to being refused.
 */
const MAX_COLUMN_LETTERS = 3;
/**
 * Why a cell's own reference could not place it. Fixed strings, never the reference itself:
 * `r` is whatever the file says, and an omission that echoed it would carry the file's bytes
 * into the manifest with no bound at all.
 */
export const UNPLACED_SHAPE = 'the column of a cell whose reference is not letters then digits';
export const UNPLACED_RANGE = 'the column of a cell past XFD, the last column the format has';
// What a cell loses when a later cell in the same row claims its column. Fixed for the same
// reason the two above are: the reference is the file's bytes and the column letter is this
// reader's own, so only the letter travels — in `where`, bounded by `XLSX_MAX_COLUMNS`.
export const DUPLICATE_CELL = 'the text of a cell a later cell in the same row and column replaced';

/**
 * How much text ONE WORKBOOK may materialise, all sheets together. `XLSX_MAX_COLUMNS` bounds a
 * ROW and nothing bounded the document, which is a ceiling with a hole in it: the width is
 * bought a row at a time. MEASURED 2026-09-06 on both runtimes: 20,000 rows each holding one
 * `XFD1` cell deflate to 53,967 bytes and materialise 327,680,000 bytes in ~9 s — 6,072x, out
 * of a file small enough to mail.
 *
 * 16 MiB, the same figure `TEXT_MAX_BYTES` carries and for the same kind of reason, but under
 * its OWN NAME because the two bound different things: bytes read off a disk there, bytes
 * rendered out of a container here, and a bar that varies one must not be varying the other.
 * MEASURED 2026-09-06 over the goal's roots: 15 `.xlsx`, the largest 8,664,227 bytes on disk,
 * and the largest RENDERING among them 754,520 bytes — 22x under this budget, so no real
 * workbook on this machine meets it.
 *
 * It bounds the RENDERING and nothing else. The sentence that stood here said it bounded the
 * rendering "because the file is already bounded", and that was FALSE for the whole life of
 * this constant: `readMember` decompressed a member whole and `parsePart` built a tree from
 * it, both before the first row was rendered and both outside this budget, so 58,378 bytes on
 * disk took RSS to 1,039.3 MB with no omission and this ceiling never saw it (review round 5,
 * H1). What bounds the file is `ZIP_MEMBER_MAX_BYTES`, one door earlier; this bounds what
 * comes out of it. The shortfall is disclosed as `OMIT_SIZE_CAP` counting the rows no sheet
 * rendered: a row is what a caller addresses, and a byte count of text that was never built
 * would be a number this reader cannot honestly produce.
 */
export const XLSX_MAX_TEXT_BYTES = 16 * 1024 * 1024;

/**
 * How much rendered text one WORKBOOK may still materialise, and what it cost to stop.
 *
 * One of these is made per `extractXlsx` call and handed to every sheet, which is the whole
 * point: a budget made per sheet would let an N-sheet workbook materialise N budgets, and the
 * input this ceiling exists for is one sheet of 20,000 rows anyway.
 *
 * `total` counts every `<row>` the document declares, rendered or not, because the omission has
 * to say what the rows it did render are a fraction OF. Counting them costs a walk of XML that
 * is already parsed and bounded by the file; rendering them is what does not.
 */
interface TextBudget {
  remaining: number;
  total: number;
  dropped: number;
}

/**
 * `B7` -> `[1, '']`. The cell's own reference decides its column; XML order is a fallback.
 *
 * A reference is ASCII letters then ASCII digits naming a column the format has, or this
 * reader cannot place it and says WHY. The match is on the reference AS WRITTEN and never on
 * its uppercase (`_column`, review round 3): `r="ß1"` was a `TypeError` on the Python side
 * and column 486 (`SS1`, after `toUpperCase`) here, and a column number that depends on a
 * Unicode case table is not a fact about the workbook.
 *
 * AN ANSWER AND NOT A THROW, which is review round 4 (M2), mirroring `runtime-py` `a1acfa7`.
 * Round 3 spelled the refusal as a `DocumentReadError` out of a function `sheetRows` does not
 * catch, so ONE cell the reader could not place refused the entire workbook — measured on a
 * two-sheet fixture where sheet `Good` is clean and sheet `Bad` holds one cell `r="1"`: no
 * manifest, no parts, the clean sheet unreachable. `r="1"`, `r="A"` and `r="B7 "` all read
 * before round 3. The strictness was right and its price was not: the cell keeps its text and
 * takes its XML position, which is where it sat before round 3 and is the same position on
 * both runtimes, and the column it did not get is disclosed as an `Omission` rather than
 * charged to the whole document. The sentence "cell reference {r!r} is not a column-and-row
 * reference like B7, so this reader cannot place it" NO LONGER EXISTS on either runtime.
 *
 * THE CEILING is review round 4 (M5). Round 3 made this function stricter about the SHAPE of
 * a reference and left the resulting index unbounded: measured on the reference, a 1,755-byte
 * xlsx whose one cell is `r="ZZZZZ1"` produced a 12,356,630-byte row, 7,041x the file. Row
 * width is now bounded by the format at `XLSX_MAX_COLUMNS` fields however many bytes the file
 * spends asking for more.
 */
export function columnIndex(ref: string | undefined, fallback: number): [number, string] {
  if (!ref) return [fallback, ''];
  const match = /^([A-Za-z]+)[0-9]+$/.exec(ref);
  if (match === null) return [fallback, UNPLACED_SHAPE];
  const letters = match[1] as string;
  if (letters.length > MAX_COLUMN_LETTERS) return [fallback, UNPLACED_RANGE];
  let index = COLUMN_OF.get(letters);
  if (index === undefined) {
    index = 0;
    for (const ch of letters.toUpperCase()) index = index * 26 + (ch.charCodeAt(0) - 64);
    COLUMN_OF.set(letters, index);
  }
  if (index > XLSX_MAX_COLUMNS) return [fallback, UNPLACED_RANGE];
  return [index - 1, ''];
}

/** The letters-to-number fold, once per spelling: three letters of either case, 140,608 keys at most. */
const COLUMN_OF = new Map<string, number>();

function sharedStrings(zf: ZipReader, path: string): string[] {
  if (!zf.has('xl/sharedStrings.xml')) return [];
  // `readMember` and not `zf.read`, as `_shared_strings` calls `_read` and not `zf.read`: the
  // string table is a part this reader cannot do without, so a damaged or encrypted one owes
  // the reader's own sentence — and it is the member ceiling's door one call before any
  // worksheet reaches it, which is where a workbook's biggest part actually is. The walk of its
  // `<si>` entries is the `sharedStringTexts` seam (J96-P, `docseams.ts`).
  return sharedStringTexts(parsePart(readMember(zf, 'xl/sharedStrings.xml', path), 'xl/sharedStrings.xml', path));
}

/**
 * The rendered rows of one sheet, and a count of what the rendering did not carry.
 *
 * The omissions are gathered in the same pass that renders, never by a second scan: a count
 * derived from a different walk of the XML can disagree with the rows it claims to describe,
 * and a disclosure that disagrees with the thing it discloses is worse than none.
 *
 * A cell `columnIndex` cannot place is one of those omissions and NOT a refusal (review round
 * 4, M2): it keeps its text at its XML position and loses only the column the file asked for.
 * Counted per reason and rendered after the format codes, so the order of this array is blank
 * rows, then number formats by code, then unplaced cells by reason, then the cells a later
 * cell in the same row and column replaced.
 *
 * A DUPLICATE is a cell whose column already holds text from a cell earlier in the same row.
 * Last-wins is kept — it is what both runtimes do and what a writer's own second cell means —
 * and the earlier cell's text is disclosed rather than dropped in silence, which is the only
 * part of that behaviour nobody chose (entry (w)).
 *
 * `budget` is the DOCUMENT's, not this sheet's: the width of one row is already bounded by
 * `XLSX_MAX_COLUMNS` and the height of a workbook was not, so the row is where the ceiling has
 * to bite (entry (v)). A row is skipped whole rather than cut in half — half a row is a row
 * this reader cannot vouch for, which is the same rule `extractText` follows at its own cap —
 * so the overshoot is at most one row, itself bounded at `XLSX_MAX_COLUMNS` fields.
 */
function sheetRows(
  root: XmlElement,
  shared: readonly string[],
  dateStyles: readonly string[] = [],
  budget: TextBudget = { remaining: XLSX_MAX_TEXT_BYTES, total: 0, dropped: 0 },
): [string[], Omission[]] {
  // The per-cell walk is the `sheetTally` seam (J96-P, `docseams.ts`): the counts it hands back
  // are the ones the loop that stood here kept, and the omissions are still built here.
  const tally = sheetTally(root, shared, dateStyles, budget);
  const blank = tally.blank;
  const dated = tally.dated;
  const unplaced = tally.unplaced;
  const duplicated = tally.duplicated;
  const omissions: Omission[] = [];
  if (blank) omissions.push(new Omission(OMIT_BLANK_ROWS, blank));
  for (const code of pySorted(dated.keys())) {
    const columns = dated.get(code) as Map<number, number>;
    const sortedColumns = [...columns.keys()].sort((a, b) => a - b);
    omissions.push(
      new Omission(
        OMIT_NUMBER_FORMAT,
        [...columns.values()].reduce((a, b) => a + b, 0),
        0,
        sortedColumns.map(columnLetter),
        code,
      ),
    );
  }
  // Then the unplaced cells, one omission per REASON, `pySorted` so the order is by
  // codepoint the way `sorted(unplaced)` is on the reference — which puts `UNPLACED_RANGE`
  // ("...past XFD...") before `UNPLACED_SHAPE` ("...whose reference is not..."), `p` before
  // `w`. Same shape as `number-format`: a count, and the columns it landed in.
  for (const reason of pySorted(unplaced.keys())) {
    const columns = unplaced.get(reason) as Map<number, number>;
    const sortedColumns = [...columns.keys()].sort((a, b) => a - b);
    omissions.push(
      new Omission(
        OMIT_UNPLACED_CELL,
        [...columns.values()].reduce((a, b) => a + b, 0),
        0,
        sortedColumns.map(columnLetter),
        reason,
      ),
    );
  }
  // Then the duplicates: ONE omission for the sheet, columns in column order, the same shape
  // `number-format` and `unplaced-cell` use so that a caller rendering one renders this one.
  if (duplicated.size) {
    const columns = [...duplicated.keys()].sort((a, b) => a - b);
    omissions.push(
      new Omission(
        OMIT_DUPLICATE_CELL,
        [...duplicated.values()].reduce((a, b) => a + b, 0),
        0,
        columns.map(columnLetter),
        DUPLICATE_CELL,
      ),
    );
  }
  return [tally.rows, omissions];
}

function worksheetTargets(zf: ZipReader, path: string): [string, string | undefined][] {
  const workbook = parsePart(readMember(zf, 'xl/workbook.xml', path), 'xl/workbook.xml', path);
  const rels = new Map<string | undefined, string>();
  const member = 'xl/_rels/workbook.xml.rels';
  for (const rel of parsePart(readMember(zf, member, path), member, path).children) {
    const target = rel.get('Target') ?? '';
    if (target.startsWith('/')) rels.set(rel.get('Id'), target.replace(/^\/+/, ''));
    else rels.set(rel.get('Id'), normJoin('xl', target));
  }
  const out: [string, string | undefined][] = [];
  let order = 0;
  for (const sheet of workbook.iter(NS_S + 'sheet')) {
    const rid = sheet.get(NS_R + 'id');
    const target = rid ? rels.get(rid) : `xl/worksheets/sheet${order + 1}.xml`;
    out.push([sheet.get('name') || `sheet${order + 1}`, target]);
    order += 1;
  }
  return out;
}

function mediaOmission(media: Map<string, number>): Omission[] {
  if (media.size === 0) return [];
  const kinds = new Set<string>();
  for (const name of media.keys()) {
    kinds.add(posixSplitextExt(name).replace(/^\.+/, '').toLowerCase() || '?');
  }
  let size = 0;
  for (const bytes of media.values()) size += bytes;
  return [new Omission(OMIT_MEDIA, media.size, size, [], pySorted(kinds).join(', '))];
}

/**
 * Every declared sheet, under ONE `XLSX_MAX_TEXT_BYTES` budget for the whole workbook.
 *
 * The budget is the document's, so it is made here and not in `sheetRows`, and the shortfall
 * is disclosed at the document's grain for the same reason — it is not a fact about the sheet
 * the budget happened to run out on. The cap is stated BEFORE the media tally, because the
 * media a reader met is a count of what it met underneath the cap.
 *
 * `opened` is the reader `sniff` already had to build to decide this file is an OOXML package
 * (entries (a)/(j)): before it was handed down, one `extract` read the whole archive off disk
 * TWICE. It is a parameter and never a field, so its lifetime is this call — a reader kept
 * across calls would answer from bytes no longer on disk, which is exactly what the document
 * cache one layer up is keyed on (realpath, size, mtime_ns) to avoid.
 */
export function extractXlsx(path: string, opened: ZipReader | null = null): Document {
  const zf = opened ?? openZip(path);
  // A reader this call opened is closed on the way out, as `extract_xlsx`'s `with` closed it
  // (J96-P); one `extract` handed in is `extract`'s to close.
  try {
    const budget: TextBudget = { remaining: XLSX_MAX_TEXT_BYTES, total: 0, dropped: 0 };
    const shared = sharedStrings(zf, path);
    const dateStyles = dateFormats(zf);
    const media = mediaIndex(zf);
    const parts: Part[] = [];
    let index = 0;
    for (const [name, target] of worksheetTargets(zf, path)) {
      if (target === undefined) {
        throw new DocumentReadError(`sheet ${pyRepr(name)} has no resolvable worksheet part`);
      }
      const sheet = parsePart(readMember(zf, target, path), target, path);
      const [rows, sheetOmissions] = sheetRows(sheet, shared, dateStyles, budget);
      const omissions = [...mediaOmission(anchoredMedia(zf, target, media)), ...sheetOmissions];
      parts.push(new Part(name, index, rows, omissions));
      index += 1;
    }
    const capped: Omission[] = [];
    if (budget.dropped) {
      capped.push(
        new Omission(
          OMIT_SIZE_CAP,
          budget.dropped,
          0,
          [],
          `${budget.total} rows in this workbook; this reader renders ${XLSX_MAX_TEXT_BYTES} bytes of cell text`,
        ),
      );
    }
    return new Document('xlsx', parts, [...capped, ...mediaOmission(media)]);
  } finally {
    if (opened === null) zf.close();
  }
}

export function extractDocx(path: string, opened: ZipReader | null = null): Document {
  const zf = opened ?? openZip(path);
  // Closed as `extractXlsx` closes it (J96-P).
  try {
    const root = parsePart(readMember(zf, 'word/document.xml', path), 'word/document.xml', path);
    const media = mediaIndex(zf);
    const anchored = mediaOmission(anchoredMedia(zf, 'word/document.xml', media));
    // The paragraph walk is the `paragraphRows` seam (J96-P, `docseams.ts`): one row per `<w:p>`
    // with text, its `<w:t>` runs joined and `<w:tab>` / `<w:br>` / `<w:cr>` read as a space.
    const rows = paragraphRows(root);
    const body = new Part('document', 0, rows, anchored);
    return new Document('docx', [body], mediaOmission(media));
  } finally {
    if (opened === null) zf.close();
  }
}

/**
 * A file's bytes up to `TEXT_MAX_BYTES`, and the `OMIT_SIZE_CAP` for what is past it.
 *
 * ONE ceiling and one sentence for every container that holds markup, because "how much of a
 * file this reader reads" is a fact about the reader and not about the suffix: a 1 GB `.txt`
 * stopped at `TEXT_MAX_BYTES` and counted the rest while a 1 GB `.html` was held whole
 * (`docs/roadmap-toolbox.md` row 8, entry (k)). The sentence is `extractText`'s, to the byte,
 * so a caller cannot tell from it which reader hit the cap.
 *
 * Where `extractText` also cuts back to the last line break, this does not: markup is not a
 * line-oriented format, a half-open tag is not a claim about content the way half a line is,
 * and the parsers close what the file left open without inventing text for it.
 */
function readToCeiling(path: string): [Buffer, Omission[]] {
  const size = fileSize(path);
  const raw = readPrefix(path, TEXT_MAX_BYTES + 1);
  if (raw.length <= TEXT_MAX_BYTES) return [raw, []];
  const dropped = size - TEXT_MAX_BYTES;
  const what = `${size} bytes on disk; this reader reads ${TEXT_MAX_BYTES}`;
  return [raw.subarray(0, TEXT_MAX_BYTES), [new Omission(OMIT_SIZE_CAP, dropped, dropped, [], what)]];
}

/**
 * `mimeLeaves`, or the reader's refusal when `email`'s header parser lets an `IndexError` out of
 * the walk (J103-A4, J102-A U6 (c)): an empty RFC 2231 value (`x*="utf-8''"`) or a parameter name
 * that ends `*` with nothing after it. Until J103-A4 that `IndexError` escaped `extract` on Python
 * (and, for a `charset` parameter, on Node too), and Node read a multipart whose own header held one.
 */
function mimeLeavesOf(raw: Buffer, path: string): MimeLeaf[] {
  try {
    return mimeLeaves(raw);
  } catch (err) {
    if (!isMimeHeaderUnparsable(err)) throw err;
    throw refusalFrom(
      err,
      new DocumentReadError(
        `${pyPathName(path)} is a MIME message but one of its headers cannot be parsed, so this reader cannot read it`,
      ),
    );
  }
}

// `_opened` is never read: `extract` hands every reader the zip it opened (`EXTRACTORS`), and a
// compiled function refuses an argument it does not declare where JS drops it.
export function extractMhtml(path: string, _opened: ZipReader | null = null): Document {
  // BOUNDED, entry (k): the whole file went into the MIME parser, so a 1 GB `.mht` was held
  // whole — the same hole `extractHtml` had, in its own spelling. The message is parsed from
  // the bytes this reader will admit to having read; a truncated MIME message is one the
  // parser still walks, and what it could not see is COUNTED.
  const [raw, capped] = readToCeiling(path);
  const bodies: [string, string][] = [];
  const skipped = new Map<string, number>();
  let skippedBytes = 0;
  // `mimeLeaves` is the walk with the multipart containers left out (`docseams.ts`).
  for (const leaf of mimeLeavesOf(raw, path)) {
    const subtype = leaf.subtype;
    if (leaf.maintype !== 'text' || (subtype !== 'html' && subtype !== 'plain')) {
      const payload = leaf.payload;
      skipped.set(leaf.type, (skipped.get(leaf.type) ?? 0) + 1);
      skippedBytes += payload ? payload.length : 0;
      continue;
    }
    const body = decodeLeaf(leaf);
    if (pyStrip(body)) bodies.push([subtype, body]);
  }
  const parts: Part[] = [];
  for (let index = 0; index < bodies.length; index += 1) {
    const [subtype, body] = bodies[index] as [string, string];
    const rows = subtype === 'html' ? htmlRows(body) : plainRows(body);
    const name = bodies.length === 1 ? 'document' : `part${index}`;
    parts.push(new Part(name, index, rows));
  }
  let omissions: Omission[] = [];
  if (skipped.size) {
    let count = 0;
    for (const c of skipped.values()) count += c;
    omissions = [new Omission(OMIT_MEDIA, count, skippedBytes, [], pySorted(skipped.keys()).join(', '))];
  }
  // The cap first: the media tally counts what this reader met UNDERNEATH it, so a caller who
  // reads that number without the cap above it has read a lower bound as a total.
  return nonempty(
    new Document('mhtml', parts, [...capped, ...omissions]),
    path,
    'no text/html or text/plain part carried any text',
  );
}

/**
 * Markup to rows, up to `TEXT_MAX_BYTES` of it, saying how much it did not read.
 *
 * BOUNDED, entry (k): this did `readFileSync(path)`, so a 1 GB `.html` was materialised whole
 * where a 1 GB `.txt` had stopped at the cap and counted the rest since J10.
 */
// `_opened` is never read: `extract` hands every reader the zip it opened (`EXTRACTORS`), and a
// compiled function refuses an argument it does not declare where JS drops it.
export function extractHtml(path: string, _opened: ZipReader | null = null): Document {
  const [raw, capped] = readToCeiling(path);
  const markup = new TextDecoder('utf-8', { fatal: false, ignoreBOM: true }).decode(raw);
  const doc = new Document('html', [new Part('document', 0, htmlRows(markup))], capped);
  return nonempty(doc, path, 'its markup carried no text outside script and style');
}

function plainRows(text: string): string[] {
  return pySplitlines(text)
    .map((raw) => pyStrip(clean(raw)))
    .filter((line) => line);
}

/**
 * THE REFUSAL CARRIES THE OMISSIONS, review round 5 (H2). `extractHtml` and `extractMhtml`
 * build the `Document` with `capped` in `omissions` and hand it here, and here it raised: the
 * refusal kept the reader's verdict about the content and threw away the ceiling that
 * produced that verdict. MEASURED on a 16,777,291-byte `.html` whose 16 MiB `<script>` comment
 * is followed by one visible sentence — `its markup carried no text outside script and style
 * ... it is not an empty document`, about a document that carries text, from a read that
 * stopped 75 bytes short of it. The same on a `.mht` past the ceiling, where the media tally
 * went with it.
 *
 * A reader is allowed to refuse. It is not allowed to state a false fact about a file, and
 * `why` is a fact about the file only when the whole file was read. Under a cap it is scoped
 * to the part that was read and the unread bytes are named, so a caller who would have stopped
 * looking has the one number that tells it not to.
 */
function nonempty(doc: Document, path: string, why: string): Document {
  if (doc.parts.some((part) => part.rows.length)) return doc;
  const capped = doc.omissions.find((o) => o.subject === OMIT_SIZE_CAP);
  const media = doc.omissions.find((o) => o.subject === OMIT_MEDIA);
  let said: string;
  if (capped === undefined) {
    said =
      `cannot read ${pyPathName(path)}: it is a ${doc.kind} container but ${why}, so this reader has ` +
      'no text for it — it is not an empty document';
  } else {
    // The cap's own `what` is quoted rather than rebuilt, so the sentence and the omission can
    // never state different numbers, and so the clause says whose bytes were counted.
    said =
      `cannot read ${pyPathName(path)}: it is a ${doc.kind} container but ${why} in the part ` +
      `this reader read (${capped.what}) — the ${countOf(capped)} bytes it did not read may carry text`;
  }
  if (media !== undefined) {
    said += `, and it holds ${countOf(media)} embedded part(s) (${media.what}) this reader renders no text for`;
  }
  throw new DocumentReadError(said);
}

// --------------------------------------------------------------- plain text, in no container

// One line of the file is one row (`textRows`, a seam since J96-P: `docseams.ts`).

// `_opened` is never read: `extract` hands every reader the zip it opened (`EXTRACTORS`), and a
// compiled function refuses an argument it does not declare where JS drops it.
export function extractText(path: string, _opened: ZipReader | null = null): Document {
  const size = fileSize(path);
  let raw = readPrefix(path, TEXT_MAX_BYTES + 1);
  const capped = raw.length > TEXT_MAX_BYTES;
  if (capped) raw = raw.subarray(0, TEXT_MAX_BYTES);
  // One decode (`utf8Prefix`, J96-P): the text up to the first invalid sequence, or up to a
  // final character the cap cut in half.
  const decoded = utf8Prefix(raw, !capped);
  let why = '';
  let text = decoded.text;
  if (decoded.invalidAt >= 0) {
    why = `byte ${decoded.invalidAt} begins a sequence that is not UTF-8 (${decoded.reason})`;
  }
  // `binaryControl` (a seam since J96-X): the text before the first binary-framing code, and
  // the code, so the Python half reads the `_BINARY_CONTROL` a caller may have rebound.
  const control = binaryControl(text);
  if (control !== null) {
    const [before, code] = control;
    why = `byte ${utf8Length(before)} is control code 0x${code.toString(16).padStart(2, '0')}, which is binary framing`;
    text = before;
  }
  if (why || capped) text = text.slice(0, text.lastIndexOf('\n') + 1);
  const dropped = size - utf8Length(text);
  let omissions: Omission[] = [];
  if (dropped > 0) {
    const subject = why ? OMIT_UNREAD_TAIL : OMIT_SIZE_CAP;
    const what = why || `${size} bytes on disk; this reader reads ${TEXT_MAX_BYTES}`;
    omissions = [new Omission(subject, dropped, dropped, [], what)];
  }
  const doc = new Document('text', [new Part('document', 0, textRows(text))], omissions);
  if (doc.parts.some((part) => part.rows.some((row) => pyStrip(row)))) return doc;
  throw refuse(path, sniff(path), why || 'no line in it carries a character, so this reader has no text for it');
}

// ------------------------------------------------------- pdf, doc, rtf: identified, refused

/**
 * DELIBERATE DIVERGENCE (docs/porting.md). The reference reads a PDF through `pdfread`
 * and `.doc`/`.rtf` through `/usr/bin/textutil`; this half has neither, so the three
 * kinds are identified by `sniff` and refused by name. Same `_refuse` shape as every
 * other refusal — container, size on disk, the suffix disagreement — with a remedy that
 * says which server can read it.
 */
function nodeRefusal(kind: string): string {
  if (kind === 'pdf') return 'pdf is not readable by the Node server yet (the Python server reads it); see docs/porting.md';
  return `${kind} is read through ${TEXTUTIL} by the Python server and not by the Node server; see docs/porting.md`;
}

const EXTRACTORS: Readonly<Record<string, (path: string, opened: ZipReader | null) => Document>> = {
  text: extractText,
  xlsx: extractXlsx,
  docx: extractDocx,
  mhtml: extractMhtml,
  html: extractHtml,
};

const NODE_REFUSED = new Set(['pdf', 'doc', 'rtf']);

/** Dispatch on what the file IS. Anything unreadable raises, naming the container. */
export function extract(path: string): Document {
  // `sniffOpen` and not `sniff`: an OOXML container's reader is already built by the time the
  // kind is known, and handing it to the extractor is the whole of entries (a)/(j). It goes no
  // further than this call.
  const [container, opened] = sniffOpen(path);
  // It is closed here whatever the extractor did (J96-P): the hand-written reader read every zip
  // inside a `with`, so no handle outlived the call, a refusal included.
  try {
    const reader = lookup(EXTRACTORS, container.kind);
    if (reader !== undefined) return reader(path, opened);
    // The Python server's own readers for pdf, doc and rtf (`readPythonOnly`, `docseams.ts`):
    // `null` on Node, which refuses those three by name below.
    const own = readPythonOnly(path, container.kind);
    if (own !== null) return own;
    if (NODE_REFUSED.has(container.kind)) throw refuse(path, container, nodeRefusal(container.kind));
    throw refuse(path, container, unsupportedRemedy());
  } finally {
    if (opened !== null) opened.close();
  }
}

/** Slice `limit` rows from `part` starting at `offset`, optionally under a byte ceiling. */
export function page(
  doc: Document,
  part: string | number = 0,
  offset = 0,
  limit: number = DEFAULT_ROW_LIMIT,
  maxBytes: number | null = null,
): Page {
  const target = doc.part(part);
  if (offset < 0 || limit < 1) {
    throw new DocumentReadError(`offset must be >= 0 and limit >= 1, got ${offset} and ${limit}`);
  }
  const rows: string[] = [];
  let used = 0;
  let dropped = 0;
  for (const row of target.rows.slice(offset, offset + limit)) {
    const bytes = utf8Length(row);
    const size = bytes + (rows.length ? 1 : 0);
    if (maxBytes !== null && rows.length && used + size > maxBytes) break;
    if (maxBytes !== null && !rows.length && size > maxBytes) {
      const cut = utf8Cut(row, maxBytes);
      dropped = bytes - utf8Length(cut);
      rows.push(cut);
      used = utf8Length(cut);
      break;
    }
    rows.push(row);
    used += size;
  }
  const nxt = offset + rows.length;
  return new Page(target.name, offset, rows, target.rowCount, nxt < target.rowCount ? nxt : null, dropped);
}
