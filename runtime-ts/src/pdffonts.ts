/**
 * The fonts of the PDF reader (#316, J105-PT69): which character a code of a font means, and how wide
 * it is. The reference is `pdfread.py`. A PDF string's bytes are codes of a font, not characters; what
 * the file does not say is `null` here and is never guessed.
 *
 * As in `pdflex.ts`, bytes are read as a latin-1 string and the patterns spell `\x0c` and
 * `[\x00-\xff]` in full, so that crabpot gives them to `re`.
 */
import { SINGLE_BYTE_TABLES } from './charsets.js';
import { pyFloatRepr } from './memory/pyfs.js';
import {
  PDF_LIMITS,
  PdfBudget,
  type PdfDict,
  PdfKeyword,
  PdfLexError,
  PdfRef,
  PdfStream,
  type PdfValue,
  quoted,
} from './pdflex.js';
import { bytesRepr, utf16Text } from './pdffontseams.js';
import { pyRepr } from './pysem.js';
import { isGraphic } from './pyunicode.js';

/** What a font needs of the document it is in: `PdfDocument` is one. */
export interface FontSource {
  readonly budget: PdfBudget;
  /** What a reference points at, `null` for nothing; any other value as it is. */
  resolve(node: PdfValue): PdfValue;
  /** The decoded bytes of the stream a value is or stands for; throws where they cannot be had. */
  dataOf(node: PdfValue): Uint8Array;
}

/**
 * The Adobe Glyph List, restricted to what a Latin document uses; letters are their own names. Any
 * other name is NOT guessed at.
 */
const GLYPHS = new Map<string, string>([
  ['space', ' '], ['exclam', '!'], ['quotedbl', '"'], ['numbersign', '#'], ['dollar', '$'],
  ['percent', '%'], ['ampersand', '&'], ['quotesingle', "'"], ['quoteright', '\u2019'],
  ['quoteleft', '\u2018'], ['parenleft', '('], ['parenright', ')'], ['asterisk', '*'], ['plus', '+'],
  ['comma', ','], ['hyphen', '-'], ['period', '.'], ['slash', '/'], ['zero', '0'], ['one', '1'],
  ['two', '2'], ['three', '3'], ['four', '4'], ['five', '5'], ['six', '6'], ['seven', '7'], ['eight', '8'],
  ['nine', '9'], ['colon', ':'], ['semicolon', ';'], ['less', '<'], ['equal', '='], ['greater', '>'],
  ['question', '?'], ['at', '@'], ['bracketleft', '['], ['backslash', '\\'], ['bracketright', ']'],
  ['asciicircum', '^'], ['underscore', '_'], ['grave', '`'], ['braceleft', '{'], ['bar', '|'],
  ['braceright', '}'], ['asciitilde', '~'], ['quotedblleft', '\u201c'], ['quotedblright', '\u201d'],
  ['endash', '\u2013'], ['emdash', '\u2014'], ['bullet', '\u2022'], ['ellipsis', '\u2026'], ['fi', 'fi'],
  ['fl', 'fl'], ['ff', 'ff'], ['ffi', 'ffi'], ['ffl', 'ffl'], ['dagger', '\u2020'], ['daggerdbl', '\u2021'],
  ['trademark', '\u2122'], ['copyright', '\u00a9'], ['registered', '\u00ae'], ['degree', '\u00b0'],
  ['plusminus', '\u00b1'], ['middot', '\u00b7'], ['sterling', '\u00a3'], ['yen', '\u00a5'],
  ['euro', '\u20ac'], ['cent', '\u00a2'], ['section', '\u00a7'], ['paragraph', '\u00b6'],
  ['guillemotleft', '\u00ab'], ['guillemotright', '\u00bb'], ['quotesinglbase', '\u201a'],
  ['quotedblbase', '\u201e'], ['perthousand', '\u2030'], ['nbspace', '\u00a0'], ['minus', '\u2212'],
  ['divide', '\u00f7'], ['multiply', '\u00d7'],
]);

const UNI_NAME = /^u(?:ni)?([0-9A-Fa-f]{4,6})\n?$/;
for (const letter of 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ') GLYPHS.set(letter, letter);

/**
 * A `/Differences` glyph name as text, or `null` when nothing in the file says. `g23`, `index7` and
 * `cid100` are `null` on purpose: such a name is an index into a font.
 */
export function glyphToUnicode(name: string): string | null {
  const known = GLYPHS.get(name);
  if (known !== undefined) return known;
  const m = UNI_NAME.exec(name);
  if (m !== null) {
    const code = Number.parseInt(m[1]!, 16);
    return code > 0x10ffff ? null : String.fromCodePoint(code);
  }
  const dot = name.indexOf('.');
  return dot === -1 ? null : (GLYPHS.get(name.slice(0, dot)) ?? null);
}

const PLAIN_TEXT = /^[\t\n\r -~]*$/;

/**
 * Whether a caller can be handed this text. Control, private-use and unassigned characters are the
 * shapes glyph-index noise takes, so they are dropped even when a map produced them.
 */
export function vouchable(text: string): boolean {
  if (PLAIN_TEXT.test(text)) return true;
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    if (code === 9 || code === 10 || code === 13) continue;
    if (code === 0xfffd || !isGraphic(code)) return false;
  }
  return true;
}

const CODECS = new Map<string, string>([
  ['WinAnsiEncoding', 'cp1252'],
  ['MacRomanEncoding', 'mac_roman'],
  ['PDFDocEncoding', 'cp1252'],
]);

/** The tables already made, by codec: many fonts, few encodings. Nothing writes to one. */
const BASES = new Map<string, ReadonlyMap<number, string>>();

/**
 * The codes 0 to 255 under a named base encoding, ASCII only when the file names none: there every
 * Latin encoding agrees, and what a font's own encoding holds above it the file does not state.
 */
export function baseEncoding(name: string): ReadonlyMap<number, string> {
  const codec = CODECS.get(name) ?? '';
  const known = BASES.get(codec);
  if (known !== undefined) return known;
  const out = new Map<number, string>();
  for (let code = 32; code < 127; code += 1) out.set(code, String.fromCharCode(code));
  let code = 128;
  // U+FFFD, a byte the charset leaves undefined, is not vouchable.
  for (const ch of codec === '' ? '' : SINGLE_BYTE_TABLES[codec]!.high) {
    if (vouchable(ch)) out.set(code, ch);
    code += 1;
  }
  BASES.set(codec, out);
  return out;
}

const SPACE_PAIR = /<[0-9A-Fa-f]*>[\t\n\x0b\x0c\r ]*<[0-9A-Fa-f]*>/g;
const CHAR_PAIR = /<[0-9A-Fa-f]+>[\t\n\x0b\x0c\r ]*<[0-9A-Fa-f]*>/g;
const RANGE =
  /<[0-9A-Fa-f]+>[\t\n\x0b\x0c\r ]*<[0-9A-Fa-f]+>[\t\n\x0b\x0c\r ]*(?:<[0-9A-Fa-f]*>|\[[^\]]*\])/g;
/** Blocks that hold whole rows and nothing else: every item in them counts. */
const ONLY_PAIRS =
  /^beginbfchar(?:[\t\n\x0b\x0c\r ]*<[0-9A-Fa-f]+>[\t\n\x0b\x0c\r ]*<[0-9A-Fa-f]*>)*[\t\n\x0b\x0c\r ]*endbfchar$/;
const ONLY_RANGES =
  /^beginbfrange(?:[\t\n\x0b\x0c\r ]*<[0-9A-Fa-f]+>[\t\n\x0b\x0c\r ]*<[0-9A-Fa-f]+>[\t\n\x0b\x0c\r ]*<[0-9A-Fa-f]*>)*[\t\n\x0b\x0c\r ]*endbfrange$/;
/** It starts with a character of its own: a search for such a pattern is far faster. */
const ITEM = /<[0-9A-Fa-f]*>/g;
/**
 * The digits of items with a space between two. No item has a surrogate, so each unit is a character.
 * `UNITS`: one unit each. `PAIRS`: one and any number in turn, `WHOLE`: any number, without U+FFFF.
 */
const UNITS = /^(?![dD][89A-Fa-f])[0-9A-Fa-f]{4}(?: (?![dD][89A-Fa-f])[0-9A-Fa-f]{4})*$/;
const PAIRS =
  /^(?:(?:^| )(?![dD][89A-Fa-f]|[fF]{4})[0-9A-Fa-f]{4} (?:(?![dD][89A-Fa-f]|[fF]{4})[0-9A-Fa-f]{4})*)*$/;
const WHOLE = /^(?:(?![dD][89A-Fa-f]|[fF]{4})[0-9A-Fa-f]{4}| )*$/;

/**
 * The longest list the patterns above are tried on, in characters. Each repeats a group, and V8 gives
 * up on a few hundred thousand of those (`RangeError`); a longer list is read item by item. A block of
 * a CMap has at most a hundred rows by the specification.
 */
const LONGEST = 0x40000;

/** The parts of `text` from `begin...` to the next `end...`, both included. */
function blocks(text: string, kind: string): string[] {
  const out: string[] = [];
  let at = text.indexOf(`begin${kind}`);
  while (at !== -1) {
    const stop = text.indexOf(`end${kind}`, at + kind.length + 5);
    if (stop === -1) break;
    const next = stop + kind.length + 3;
    out.push(text.slice(at, next));
    at = text.indexOf(`begin${kind}`, next);
  }
  return out;
}

/** The bytes of a code written with this many digits. */
function codeLength(digits: number): number {
  return digits < 2 ? 1 : digits >> 1;
}

/** The digits of all items in `list`, a space between two; `null` when it has none. */
function digitsOf(list: string): string | null {
  const items = list.match(ITEM);
  return items === null ? null : items.join('').slice(1, -1).replaceAll('><', ' ');
}

/** The texts of items that are `WHOLE`, in one call: none holds U+FFFF, so it can stand between. */
function wholeTexts(digits: string): string[] {
  return utf16Text(digits.replaceAll(' ', 'ffff')).split('\uffff');
}

/** `beginbfchar`: pairs of a code and its text. */
function addChars(block: string, mapping: Map<number, string>, lengths: Set<number>): void {
  const digits = digitsOf(block.length <= LONGEST && ONLY_PAIRS.test(block) ? block : (block.match(CHAR_PAIR) ?? []).join(''));
  if (digits === null) return;
  const short = digits.length <= LONGEST;
  if (short && UNITS.test(digits)) {
    lengths.add(2);
    addPairs(utf16Text(digits.replaceAll(' ', '')), mapping);
    return;
  }
  if (short && PAIRS.test(digits)) {
    lengths.add(2);
    addWhole(utf16Text(digits.replaceAll(' ', 'ffff')), mapping);
    return;
  }
  let code = -1;
  let known = 0;
  for (const item of digits.split(' ')) {
    if (code !== -1) {
      mapping.set(code, utf16Text(item));
      code = -1;
      continue;
    }
    code = Number.parseInt(item, 16);
    if (item.length !== known) {
      known = item.length;
      lengths.add(codeLength(known));
    }
  }
}

/** A character whose code is the code, U+FFFF, any text without it, U+FFFF, the next code. */
function addWhole(text: string, mapping: Map<number, string>): void {
  let code = -1;
  let inside = false;
  let made = '';
  for (const ch of text) {
    if (code === -1) code = ch.codePointAt(0)!;
    else if (ch !== '\uffff') made += ch;
    else if (inside) {
      mapping.set(code, made);
      code = -1;
      inside = false;
      made = '';
    } else inside = true;
  }
  mapping.set(code, made);
}

/** A character whose code is the code, then its text, and so on. */
function addPairs(text: string, mapping: Map<number, string>): void {
  let code = -1;
  for (const ch of text) {
    if (code === -1) code = ch.codePointAt(0)!;
    else {
      mapping.set(code, ch);
      code = -1;
    }
  }
}

/** The codes from `low` to `high` as `prefix` and one unit, which counts up from `start`. */
function addRange(
  low: number,
  high: number,
  prefix: string,
  start: number,
  mapping: Map<number, string>,
  budget: PdfBudget,
): void {
  // What stands before the unit is written once for every code: a long one counts for more.
  budget.describe((high - low) * (1 + (prefix.length >> 6)));
  const long = prefix.length >> 2 >= PDF_LIMITS.entry;
  const end = start + high - low;
  const plain = prefix === '' && (end < 0xd800 || (start > 0xdfff && end < 0x10000));
  for (let k = 0; k <= high - low; k += 1) {
    const unit = start + k;
    // Past 0xffff the count takes a fifth digit, and the text shifts, as in the reference.
    const text = long ? '\ufffd' : plain ? String.fromCharCode(unit) : utf16Text(prefix + unit.toString(16).padStart(4, '0'));
    mapping.set(low + k, text);
  }
}

/** `beginbfrange`: the first and last code, and the first text or the list of texts. */
function addRanges(block: string, mapping: Map<number, string>, lengths: Set<number>, budget: PdfBudget): void {
  const digits = block.length <= LONGEST && ONLY_RANGES.test(block) ? digitsOf(block) : null;
  if (digits !== null && UNITS.test(digits)) {
    lengths.add(2);
    addTriples(utf16Text(digits.replaceAll(' ', '')), mapping, budget);
    return;
  }
  // A list that does not end is none, and is not looked for its end.
  const ended = block.lastIndexOf(']') + 1;
  const rows = block.slice(0, ended) + block.slice(ended).replaceAll('[', '(');
  for (const row of rows.match(RANGE) ?? []) addRow(row, mapping, lengths, budget);
}

/** Three characters a row: their codes are the first and last code and the first text. */
function addTriples(text: string, mapping: Map<number, string>, budget: PdfBudget): void {
  let low = -1;
  let high = -1;
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    if (low === -1) low = code;
    else if (high === -1) high = code;
    else {
      if (low === high) mapping.set(low, ch);
      else if (low < high) addRange(low, high, '', code, mapping, budget);
      low = -1;
      high = -1;
    }
  }
}

function addRow(row: string, mapping: Map<number, string>, lengths: Set<number>, budget: PdfBudget): void {
  const bracket = row.indexOf('[');
  const items = digitsOf(bracket === -1 ? row : row.slice(0, bracket))!.split(' ');
  const low = Number.parseInt(items[0]!, 16);
  const high = Number.parseInt(items[1]!, 16);
  lengths.add(codeLength(items[0]!.length));
  if (high < low || high - low > 65535) return;
  if (bracket === -1) {
    const first = items[2]!;
    addRange(low, high, first.slice(0, -4), first === '' ? 0 : Number.parseInt(first.slice(-4), 16), mapping, budget);
    return;
  }
  const digits = digitsOf(row.slice(bracket));
  if (digits === null) return;
  const whole = digits.length <= LONGEST && WHOLE.test(digits);
  let code = low;
  for (const item of whole ? wholeTexts(digits) : digits.split(' ')) {
    if (code > high) break;
    mapping.set(code, whole ? item : utf16Text(item));
    code += 1;
  }
}

/** A `/ToUnicode` CMap as code to text, and the lengths in bytes its codes have. */
export function parseCmap(data: Uint8Array, budget = new PdfBudget()): [Map<number, string>, Set<number>] {
  // Every 16 bytes may say something of a code.
  budget.describe(data.length >> 4);
  const mapping = new Map<number, string>();
  const lengths = new Set<number>();
  const text = Buffer.from(data).toString('latin1');
  for (const block of blocks(text, 'codespacerange')) {
    for (const pair of block.match(SPACE_PAIR) ?? []) {
      const digits = pair.indexOf('>') - 1;
      if (digits > 0) lengths.add(codeLength(digits));
    }
  }
  for (const block of blocks(text, 'bfchar')) addChars(block, mapping, lengths);
  for (const block of blocks(text, 'bfrange')) addRanges(block, mapping, lengths, budget);
  return [mapping, lengths];
}

function codesOf(text: string, twoByte: boolean): number[] {
  const out: number[] = [];
  let high = -1;
  for (const ch of text) {
    const byte = ch.codePointAt(0)!;
    if (!twoByte) out.push(byte);
    else if (high === -1) high = byte;
    else {
      out.push(high * 256 + byte);
      high = -1;
    }
  }
  if (high !== -1) out.push(high * 256);
  return out;
}

/** What a code of a font means. */
export class PdfGlyph {
  constructor(
    /** The text, or `null` when nothing in the file says, or what it says is no character. */
    readonly text: string | null,
    /** The audit path only: `text`, else what the file says, else `chr(code)`, which is noise. */
    readonly unvouched: string,
    /** In thousandths of the font size. */
    readonly width: number,
  ) {}
}

/** One font resource, and everything needed to turn its codes into characters. */
export class PdfFont {
  /** The codes already asked for: a page repeats its characters. */
  private readonly glyphs = new Map<number, PdfGlyph>();

  constructor(
    readonly name: string,
    readonly basefont: string,
    readonly twoByte: boolean,
    readonly toUnicode: Map<number, string>,
    /** What `/Differences` says, over `base`; `null` takes a code away. */
    readonly differences: Map<number, string | null>,
    readonly base: ReadonlyMap<number, string>,
    readonly widths: Map<number, number>,
    readonly defaultWidth: number,
  ) {}

  /** The codes of a PDF string; an odd byte at the end of a two-byte one gets a zero after it. */
  codes(raw: Uint8Array): number[] {
    return codesOf(Buffer.from(raw).toString('latin1'), this.twoByte);
  }

  glyph(code: number): PdfGlyph {
    const known = this.glyphs.get(code);
    if (known !== undefined) return known;
    let said = this.toUnicode.get(code) ?? this.differences.get(code);
    if (said === undefined) said = this.base.get(code);
    let text = said ?? null;
    // More than one code may stand for: what the file says is not known.
    if (text !== null && text.length > PDF_LIMITS.entry) text = '\ufffd';
    const made = new PdfGlyph(
      text !== null && vouchable(text) ? text : null,
      text ?? (code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd'),
      this.widths.get(code) ?? this.defaultWidth,
    );
    this.glyphs.set(code, made);
    return made;
  }
}

/** The font of a name the page never declares: its codes mean nothing the file states. */
export function undeclaredFont(name: string): PdfFont {
  return new PdfFont(name, '?', false, new Map(), new Map(), new Map(), new Map(), 500);
}

/** `repr()` of a value; an integral float cannot be told from an int here and prints as one. */
function reprValue(value: PdfValue): string {
  if (value === null) return 'None';
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  if (typeof value === 'number') return Number.isSafeInteger(value) ? String(value) : pyFloatRepr(value);
  if (typeof value === 'string') return pyRepr(value);
  if (value instanceof PdfKeyword) return pyRepr(value.name);
  if (value instanceof PdfRef) return `Ref(num=${value.num}, gen=${value.gen})`;
  if (value instanceof PdfStream) return `Stream(d=${reprValue(value.dict)}, raw=${bytesRepr(value.raw)})`;
  if (Array.isArray(value)) return `[${value.map((item) => reprValue(item)).join(', ')}]`;
  if (!(value instanceof Map)) return bytesRepr(value);
  const items: string[] = [];
  for (const [key, item] of value) items.push(`${pyRepr(key)}: ${reprValue(item)}`);
  return `{${items.join(', ')}}`;
}

/** `str(value or fallback)`. */
export function textOr(value: PdfValue, fallback: string): string {
  if (typeof value === 'string') return value === '' ? fallback : value;
  if (value === null || value === false || value === 0) return fallback;
  if (value instanceof PdfKeyword) return value.name;
  const text = reprValue(value);
  return text === "b''" || text === '[]' || text === '{}' ? fallback : text;
}

/** `textOr` of what should be a name; the text of anything else may be long, and is paid for. */
export function nameOr(budget: PdfBudget, value: PdfValue, fallback: string): string {
  const text = textOr(value, fallback);
  if (typeof value !== 'string') budget.describe(text.length >> 3);
  return quoted(text);
}

/** The number Python's `isinstance(value, (int, float))` takes: a boolean is an int there. */
function numberOf(value: PdfValue): number | null {
  if (typeof value === 'number') return value;
  return typeof value === 'boolean' ? Number(value) : null;
}

/** `isinstance(value, int)`: also true of an integral float, which reads the same here. */
export function integerOf(value: PdfValue): number | null {
  const number = numberOf(value);
  return number !== null && Number.isInteger(number) ? number : null;
}

/** `int(value)`, with CPython's sentences for what has no integer. */
function truncated(value: number): number {
  if (Number.isNaN(value)) throw new RangeError('cannot convert float NaN to integer');
  if (!Number.isFinite(value)) throw new RangeError('cannot convert float infinity to integer');
  return Math.trunc(value);
}

const NOTHING: PdfDict = new Map();

/** `resolve`, asked only where there is a reference: most values are none, and there are many. */
function follow(doc: FontSource, node: PdfValue): PdfValue {
  return node instanceof PdfRef ? doc.resolve(node) : node;
}

function dictOf(doc: FontSource, node: PdfValue): PdfDict {
  const value = follow(doc, node);
  if (value instanceof PdfStream) return value.dict;
  return value instanceof Map ? value : NOTHING;
}

function entry(doc: FontSource, dict: PdfDict, key: string): PdfValue {
  return follow(doc, dict.get(key) ?? null);
}

/** `entry` as a width: `fallback` when it is missing or no number. */
function widthOr(doc: FontSource, dict: PdfDict, key: string, fallback: number): number {
  return numberOf(entry(doc, dict, key)) ?? fallback;
}

/** The bytes of a CMap; `null` where the stream is unreadable or an image, and the font has none. */
function cmapData(doc: FontSource, node: PdfValue): Uint8Array | null {
  try {
    return doc.dataOf(node);
  } catch (error) {
    // `PdfImageData` by its name: `pdffilters.ts`, which has the class, is not needed for more.
    if (error instanceof PdfLexError || (error instanceof Error && error.name === 'PdfImageData')) return null;
    throw error;
  }
}

/** The font `node` of a page's `/Font` dictionary, which calls it `name`. */
export function buildFont(doc: FontSource, name: string, node: PdfValue): PdfFont {
  const dict = dictOf(doc, node);
  const composite = nameOr(doc.budget, entry(doc, dict, 'Subtype'), '') === 'Type0';
  const basefont = nameOr(doc.budget, entry(doc, dict, 'BaseFont'), '?');
  let toUnicode = new Map<number, string>();
  let lengths = new Set<number>();
  if (entry(doc, dict, 'ToUnicode') instanceof PdfStream) {
    const data = cmapData(doc, dict.get('ToUnicode')!);
    if (data !== null) [toUnicode, lengths] = parseCmap(data, doc.budget);
  }
  const widths = new Map<number, number>();
  const differences = new Map<number, string | null>();
  if (composite) {
    // Two bytes unless the CMap declares one-byte codes and nothing else. The empty encoding is the
    // trust decision: without a CMap the codes are glyph indices, and no glyph has a text.
    const twoByte = !(lengths.size === 1 && lengths.has(1));
    const defaultWidth = cidWidths(doc, dict, widths);
    return new PdfFont(name, basefont, twoByte, toUnicode, differences, new Map(), widths, defaultWidth);
  }
  const base = simpleEncoding(doc, dict, differences);
  const defaultWidth = simpleWidths(doc, dict, widths);
  return new PdfFont(name, basefont, false, toUnicode, differences, base, widths, defaultWidth);
}

/** The base encoding of a simple font; what `/Differences` changes goes into `changed`. */
function simpleEncoding(
  doc: FontSource,
  dict: PdfDict,
  changed: Map<number, string | null>,
): ReadonlyMap<number, string> {
  const node = entry(doc, dict, 'Encoding');
  if (typeof node === 'string') return baseEncoding(node);
  if (!(node instanceof Map)) return baseEncoding('');
  const differences = entry(doc, node, 'Differences');
  let code = 0;
  if (Array.isArray(differences)) doc.budget.describe(differences.length);
  for (const element of Array.isArray(differences) ? differences : []) {
    const item = follow(doc, element);
    if (typeof item === 'string') {
      // `null`: the file named a glyph, not a character.
      changed.set(code, glyphToUnicode(item));
      code += 1;
    } else {
      const number = numberOf(item);
      if (number !== null) code = truncated(number);
    }
  }
  return baseEncoding(nameOr(doc.budget, entry(doc, node, 'BaseEncoding'), ''));
}

/** Fills `widths`; gives the width of a code that has none. */
function simpleWidths(doc: FontSource, dict: PdfDict, widths: Map<number, number>): number {
  const first = integerOf(entry(doc, dict, 'FirstChar'));
  const table = entry(doc, dict, 'Widths');
  if (first !== null && Array.isArray(table)) addWidths(doc, widths, first, table);
  return widthOr(doc, dictOf(doc, dict.get('FontDescriptor') ?? null), 'MissingWidth', 500);
}

/** Widths of the codes from `first` on; what is no number leaves its code without one. */
function addWidths(doc: FontSource, widths: Map<number, number>, first: number, table: PdfValue[]): void {
  let code = first;
  doc.budget.describe(table.length);
  for (const element of table) {
    if (typeof element === 'number') widths.set(code, element);
    else {
      const width = numberOf(follow(doc, element));
      if (width !== null) widths.set(code, width);
    }
    code += 1;
  }
}

/**
 * `/W` of a composite font: `first [w w ...]` and `first last w`, up to what is neither. Fills
 * `widths`; gives the width of a code that has none.
 */
function cidWidths(doc: FontSource, dict: PdfDict, widths: Map<number, number>): number {
  const descendants = entry(doc, dict, 'DescendantFonts');
  const child = Array.isArray(descendants) ? dictOf(doc, descendants[0] ?? null) : NOTHING;
  const table = entry(doc, child, 'W');
  let index = 0;
  if (Array.isArray(table)) doc.budget.describe(table.length);
  while (Array.isArray(table) && index + 1 < table.length) {
    const first = integerOf(follow(doc, table[index]!));
    const following = follow(doc, table[index + 1]!);
    if (Array.isArray(following)) {
      if (first !== null) addWidths(doc, widths, first, following);
      index += 2;
      continue;
    }
    const last = integerOf(following);
    if (last === null || index + 2 >= table.length) break;
    const width = numberOf(follow(doc, table[index + 2]!));
    if (first !== null && width !== null && last - first < 65536) {
      if (last > first) doc.budget.describe(last - first);
      // Counted from 0: past 2^53 adding 1 to a code gives the same code, and the loop would not end.
      for (let k = 0; k <= last - first; k += 1) widths.set(first + k, width);
    }
    index += 3;
  }
  return widthOr(doc, child, 'DW', 1000);
}
