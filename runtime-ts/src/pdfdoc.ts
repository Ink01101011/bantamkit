/**
 * The object graph of a PDF (#316, J105-PT68). The reference is `pdfread.py`'s `PdfDocument`: the
 * same objects in the same order, the same tolerances and the same error sentences.
 *
 * The cross-reference table is not read: it is the part of a real file most likely to be stale.
 * Every `N G obj` is found by a scan that skips the data of the streams, then every object stream
 * is expanded. The last definition of a number wins, which is what an incremental update means.
 */
import { bytesRepr } from './pdffontseams.js';
import {
  IMAGE_FILTERS,
  PdfImageData,
  ascii85,
  asciihex,
  flate,
  lzw,
  pngPredictor,
  runlength,
  tiffPredictor,
} from './pdffilters.js';
import {
  PDF_LIMITS,
  PdfBudget,
  type PdfDict,
  PdfKeyword,
  PdfLexError,
  PdfLexer,
  PdfLimitError,
  PdfRef,
  PdfStream,
  type PdfValue,
  quoted,
} from './pdflex.js';
import { pyRepr } from './pysem.js';

const OBJECT = /(?<![0-9])([0-9]{1,10})[\x00\t\r\n\x0c ]+[0-9]{1,5}[\x00\t\r\n\x0c ]+obj\b/g;
const TRAILER = /trailer[\x00\t\r\n\x0c ]*(?=<<)/g;
const HEADER = /%PDF-([0-9]+\.[0-9]+)/;
const NOT_SPACE = /[^\x00\t\n\x0c\r ]/g;
const LINE_END = /[\r\n]/g;
/**
 * White space and whole comments, some at a time: V8 gives up on a pattern that repeats a group a few
 * million times (`RangeError`). A long line of a comment is no match, and is searched for its end.
 */
const COMMENTS = /(?:[\x00\t\n\x0c\r ]{1,1000}|%[^\r\n]{0,1000}[\r\n]){1,4096}/y;
/** `endstream` where `/Length` says the data stops. */
const AT_END = /^[\x00\t\r\n\x0c ]*endstream/;
const SPACES = /[\t\n\x0b\x0c\r ]+/g;
/** Of a text without `__`. */
const INT = /^[\t\n\x0b\x0c\r ]*[+-]?[0-9](?:[0-9_]*[0-9])?[\t\n\x0b\x0c\r ]*$/;

const DEEPEST_REF = 32;
/** Levels of the page tree that are read; what hangs below them is counted. */
export const DEEPEST_PAGE = 64;
/** Pages that are read; the others are counted. */
export const MOST_PAGES = 20000;
const INHERITED = ['Resources', 'MediaBox', 'CropBox', 'Rotate'];

/** Python's `not value`. */
function empty(value: PdfValue | undefined): boolean {
  if (value === undefined || value === null || value === false || value === 0 || value === '') return true;
  if (Buffer.isBuffer(value) || Array.isArray(value)) return value.length === 0;
  return value instanceof Map && value.size === 0;
}

/**
 * `isinstance(value, int)`, `true` and `false` being 1 and 0; `null` for anything else. A real
 * number without a fraction (`4.0`) is the same value as an integer here, and is taken for one.
 */
function integer(value: PdfValue): number | null {
  if (value === true) return 1;
  if (value === false) return 0;
  return typeof value === 'number' && Number.isInteger(value) ? value : null;
}

/** `int(text)`; `null` where the reference has a `ValueError`. */
function readInteger(text: string): number | null {
  if (text.includes('__') || !INT.test(text)) return null;
  return Number(text.includes('_') ? text.replaceAll('_', '') : text);
}

/** `int(value)` of a filter parameter; the reference fails there with a traceback, so this throws. */
function toInteger(value: PdfValue): number {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value);
  const text = Buffer.isBuffer(value) ? Buffer.from(value).toString('latin1') : value;
  if (typeof text === 'boolean') return text ? 1 : 0;
  const read = typeof text === 'string' ? readInteger(text) : null;
  if (read !== null) return read;
  throw new RangeError('a filter parameter of the PDF is not a number');
}

/** `str(value)`, for a message. */
function pyText(value: PdfValue): string {
  if (typeof value === 'string') return value;
  if (value === null) return 'None';
  if (value === true) return 'True';
  if (value === false) return 'False';
  if (value instanceof PdfKeyword) return value.name;
  if (value instanceof PdfRef) return `Ref(num=${value.num}, gen=${value.gen})`;
  if (value instanceof PdfStream) return `Stream(d=${pyText(value.dict)}, raw=${bytesRepr(value.raw)})`;
  if (Buffer.isBuffer(value)) return bytesRepr(value);
  if (Array.isArray(value)) return `[${value.map(inner).join(', ')}]`;
  if (value instanceof Map) {
    const items: string[] = [];
    for (const [key, item] of value) items.push(`${pyRepr(key)}: ${inner(item)}`);
    return `{${items.join(', ')}}`;
  }
  return String(value);
}

/** `repr(value)`: what `str` writes of a value inside a container. */
function inner(value: PdfValue): string {
  if (typeof value === 'string') return pyRepr(value);
  return value instanceof PdfKeyword ? pyRepr(value.name) : pyText(value);
}

/** Whether a value is the name `name`; a bare word is compared like a name. */
function isName(value: PdfValue | undefined, name: string): boolean {
  return value === name || (value instanceof PdfKeyword && value.name === name);
}

/** `dict.get(key, dict.get(other))`: a key that is there with `null` counts. */
function either(dict: PdfDict, key: string, other: string): PdfValue {
  return (dict.has(key) ? dict.get(key) : dict.get(other)) ?? null;
}

/** The version in the header of a file, which must be in its first 1,024 bytes. */
export function pdfVersion(raw: Uint8Array): string {
  const header = HEADER.exec(Buffer.from(raw.subarray(0, 1024)).toString('latin1'));
  if (header === null) {
    throw new PdfLexError('it does not begin with a %PDF- header, so it is not a PDF');
  }
  return header[1]!;
}

export class PdfDocument {
  readonly objects = new Map<number, PdfValue>();
  readonly budget = new PdfBudget();
  private readonly decoded = new Map<number, Uint8Array>();
  /** Why a stream is not decoded, by its number: it is tried once. */
  private readonly undecoded = new Map<number, Error>();
  private readonly lexer: PdfLexer;
  private known: PdfDict[] | null = null;
  /** The line of a comment looked at last, and the run of white space and whole comments. */
  private lineFrom = 0;
  private lineEnd = 0;
  private runFrom = 0;
  private runEnd = -1;

  constructor(private readonly raw: Uint8Array) {
    this.lexer = new PdfLexer(raw, null, this.budget);
    this.scan();
    this.expandObjectStreams();
  }

  // -- loading ------------------------------------------------------------------------------

  private scan(): void {
    const text = this.lexer.text;
    const pattern = new RegExp(OBJECT);
    for (;;) {
      const found = pattern.exec(text);
      if (found === null) return;
      let value: PdfValue;
      let end: number;
      try {
        [value, end] = this.lexer.parse(pattern.lastIndex);
      } catch (error) {
        if (!(error instanceof PdfLexError) || error instanceof PdfLimitError) throw error;
        continue;
      }
      if (value instanceof Map) {
        const start = this.dataStart(end);
        if (start !== -1) {
          const stop = this.streamEnd(value, start);
          value = new PdfStream(value, this.raw.subarray(start, stop));
          // What looks like an object inside the data is none.
          const after = text.indexOf('endstream', stop);
          pattern.lastIndex = after === -1 ? stop : after + 9;
        }
      }
      this.objects.set(Number(found[1]), value);
    }
  }

  /** Where the data of a stream starts whose dictionary ends at `end`; -1 when none follows. */
  private dataStart(end: number): number {
    const text = this.lexer.text;
    if (text.startsWith('\nendobj', end)) return -1;
    const at = this.afterComments(end);
    if (!text.startsWith('stream', at)) return -1;
    const start = at + 6;
    if (text.startsWith('\r\n', start)) return start + 2;
    return text.startsWith('\n', start) || text.startsWith('\r', start) ? start + 1 : start;
  }

  /**
   * Where the text goes on after the white space and the comments at `from`; its length when it ends in
   * them. Objects can stand inside a comment, all of one line or in lines that one long run of comments
   * follows. So a line and a run are walked once, and whoever comes into them later goes to their end.
   */
  private afterComments(from: number): number {
    const text = this.lexer.text;
    NOT_SPACE.lastIndex = from;
    const next = NOT_SPACE.exec(text);
    if (next === null) return text.length;
    if (next[0] !== '%') return next.index;
    if (next.index < this.lineFrom || next.index >= this.lineEnd) {
      this.lineFrom = next.index;
      this.lineEnd = this.lineEndAfter(next.index);
    }
    let at = this.lineEnd;
    if (at >= this.runFrom && at <= this.runEnd) return this.runEnd;
    this.runFrom = at;
    for (;;) {
      COMMENTS.lastIndex = at;
      if (COMMENTS.test(text)) at = COMMENTS.lastIndex;
      else if (text.startsWith('%', at)) at = this.lineEndAfter(at);
      else break;
    }
    this.runEnd = at;
    return at;
  }

  /** Just past the end of the line that `at` is in. */
  private lineEndAfter(at: number): number {
    LINE_END.lastIndex = at;
    const end = LINE_END.exec(this.lexer.text);
    return end === null ? this.lexer.text.length : end.index + 1;
  }

  /**
   * Where the data of a stream stops: `/Length` when it is honest, `endstream` when it is not, or
   * when it is a reference, whose object may not have been scanned yet.
   */
  private streamEnd(dict: PdfDict, start: number): number {
    const text = this.lexer.text;
    const length = integer(dict.get('Length') ?? null);
    if (length !== null && length >= 0 && length <= text.length - start) {
      const stop = start + length;
      if (AT_END.test(text.slice(stop, stop + 20))) return stop;
    }
    const found = text.indexOf('endstream', start);
    let end = found === -1 ? text.length : found;
    while (end > start && (text.charAt(end - 1) === '\n' || text.charAt(end - 1) === '\r')) end -= 1;
    return end;
  }

  private expandObjectStreams(): void {
    for (const [num, object] of [...this.objects]) {
      if (!(object instanceof PdfStream) || !isName(object.dict.get('Type'), 'ObjStm')) continue;
      let data: Uint8Array;
      try {
        data = this.streamData(num, object);
      } catch (error) {
        // Without it the file is another one than it says: there is no part of it to show.
        if (error instanceof PdfLimitError) throw new PdfLimitError(`an object stream of it is not read: ${error.message}`);
        if (error instanceof PdfLexError || error instanceof PdfImageData) continue;
        throw error;
      }
      const count = this.count(object.dict.get('N'));
      const first = this.count(object.dict.get('First'));
      if (count === null || first === null) continue;
      const lexer = new PdfLexer(data, this.lexer, this.budget);
      const fields = lexer.text.slice(0, first).split(SPACES).filter((field) => field !== '');
      const stop = Math.min(fields.length - 1, 2 * count);
      for (let k = 0; k < stop; k += 2) {
        const number = readInteger(fields[k]!);
        const offset = readInteger(fields[k + 1]!);
        // An object of the file itself is the newer one: it wins.
        if (number === null || offset === null || this.objects.has(number)) continue;
        const at = first + offset;
        if (at < 0) continue;
        const next = k + 3 < fields.length ? (readInteger(fields[k + 3]!) ?? 0) : 0;
        try {
          this.objects.set(number, lexer.parse(at, next - offset)[0]);
        } catch (error) {
          if (!(error instanceof PdfLexError) || error instanceof PdfLimitError) throw error;
        }
      }
    }
  }

  /** A number of an object stream's dictionary; one that is missing is 0. */
  private count(value: PdfValue | undefined): number | null {
    const resolved = this.resolve(value ?? null);
    return empty(resolved) ? 0 : integer(resolved);
  }

  // -- access -------------------------------------------------------------------------------

  /** What a reference stands for; `null` for an object that is not there. */
  resolve(node: PdfValue): PdfValue {
    let value = node;
    for (let depth = 0; depth < DEEPEST_REF && value instanceof PdfRef; depth += 1) {
      value = this.objects.get(value.num) ?? null;
    }
    return value;
  }

  /** The dictionary a value is, stands for, or has as a stream. */
  asDict(node: PdfValue): PdfDict | null {
    const value = this.resolve(node);
    if (value instanceof PdfStream) return value.dict;
    return value instanceof Map ? value : null;
  }

  /**
   * The decoded bytes of a stream; `num` is its object number, `null` when it has none. Throws
   * `PdfImageData` when the filters lead to an image.
   */
  streamData(num: number | null, stream: PdfStream): Uint8Array {
    const known = num === null ? undefined : this.decoded.get(num);
    if (known !== undefined) return known;
    const failed = num === null ? undefined : this.undecoded.get(num);
    if (failed !== undefined) throw failed;
    try {
      const data = this.decode(stream);
      if (num !== null) this.decoded.set(num, data);
      return data;
    } catch (error) {
      if (num !== null && (error instanceof PdfLexError || error instanceof PdfImageData)) this.undecoded.set(num, error);
      throw error;
    }
  }

  private decode(stream: PdfStream): Uint8Array {
    const named = this.resolve(either(stream.dict, 'Filter', 'F'));
    const filters: PdfValue[] = named === null ? [] : Array.isArray(named) ? named : [named];
    if (filters.length > PDF_LIMITS.filters) {
      throw new PdfLimitError(`a stream has more than ${PDF_LIMITS.filters} filters`);
    }
    const parms = this.resolve(either(stream.dict, 'DecodeParms', 'DP'));
    let data = stream.raw;
    let index = 0;
    for (const filter of filters) {
      const parm = Array.isArray(parms) ? (parms[index] ?? null) : parms;
      data = this.unfilter(data, this.resolve(filter), this.asDict(parm) ?? new Map());
      index += 1;
    }
    return data;
  }

  /** One filter of a chain, and the predictor its parameters ask for. */
  private unfilter(data: Uint8Array, filter: PdfValue, parm: PdfDict): Uint8Array {
    // A text made of a long value is as much work as a stream of that length.
    const name = empty(filter) ? '' : pyText(filter);
    if (name.length > 128) this.budget.toil(name.length * 16);
    if (IMAGE_FILTERS.has(name)) throw new PdfImageData(name);
    let out: Uint8Array;
    switch (name) {
      case 'FlateDecode':
      case 'Fl':
        out = flate(data, this.budget);
        break;
      case 'LZWDecode':
      case 'LZW': {
        const early = this.resolve(parm.get('EarlyChange') ?? null);
        this.budget.toil(data.length * 8);
        out = lzw(data, early === null ? 1 : toInteger(early));
        break;
      }
      case 'ASCII85Decode':
      case 'A85':
        this.budget.toil(data.length * 4);
        out = ascii85(data);
        break;
      case 'ASCIIHexDecode':
      case 'AHx':
        out = asciihex(data);
        break;
      case 'RunLengthDecode':
      case 'RL':
        this.budget.toil(data.length * 4);
        out = runlength(data);
        break;
      case 'Crypt':
      case '':
        return data;
      default:
        throw new PdfLexError(`stream filter /${quoted(name)} is one this reader does not implement`);
    }
    this.budget.unpack(out.length);
    const predictor = integer(this.resolve(parm.get('Predictor') ?? null));
    if (predictor === null || predictor <= 1) return out;
    const colors = this.setting(parm, 'Colors', 1);
    const bpc = this.setting(parm, 'BitsPerComponent', 8);
    const columns = this.setting(parm, 'Columns', 1);
    if (predictor === 2) return tiffPredictor(out, colors, bpc, columns, this.budget);
    return pngPredictor(out, colors, bpc, columns, this.budget);
  }

  private setting(parm: PdfDict, key: string, missing: number): number {
    const value = this.resolve(parm.get(key) ?? null);
    return empty(value) ? missing : toInteger(value);
  }

  /** The decoded bytes of the stream a value is or stands for. */
  dataOf(node: PdfValue): Uint8Array {
    const stream = this.resolve(node);
    if (!(stream instanceof PdfStream)) throw new PdfLexError('expected a stream and found none');
    return this.streamData(node instanceof PdfRef ? node.num : null, stream);
  }

  // -- structure ----------------------------------------------------------------------------

  /** Every trailer, those that are the dictionary of a cross-reference stream last. */
  trailers(): PdfDict[] {
    if (this.known !== null) return this.known;
    const out: PdfDict[] = [];
    const pattern = new RegExp(TRAILER);
    while (pattern.test(this.lexer.text)) {
      try {
        const dict = this.lexer.parse(pattern.lastIndex)[0];
        if (dict instanceof Map) out.push(dict);
      } catch (error) {
        if (!(error instanceof PdfLexError) || error instanceof PdfLimitError) throw error;
      }
    }
    for (const object of this.objects.values()) {
      if (object instanceof PdfStream && isName(object.dict.get('Type'), 'XRef')) out.push(object.dict);
    }
    this.known = out;
    return out;
  }

  encryption(): PdfDict | null {
    for (const trailer of this.trailers()) {
      const encrypt = trailer.get('Encrypt');
      if (encrypt !== undefined) return this.asDict(encrypt) ?? new Map();
    }
    return null;
  }

  /** An encrypted file is refused by name: nothing here decrypts. */
  refuseEncrypted(): void {
    const encryption = this.encryption();
    if (encryption === null) return;
    const handler = encryption.get('Filter');
    throw new PdfLexError(
      `it is an ENCRYPTED PDF (/Encrypt, security handler /${handler === undefined ? '?' : quoted(pyText(handler))}) ` +
        'and this reader decrypts nothing — no file on the corpus it was measured against was encrypted, ' +
        'so decryption here would be unmeasured code',
    );
  }

  /** The root of the page tree: the last trailer's that has one, else the last `/Catalog`. */
  catalog(): PdfDict | null {
    for (const trailer of [...this.trailers()].reverse()) {
      const root = this.asDict(trailer.get('Root') ?? null);
      if (root !== null && root.has('Pages')) return root;
    }
    for (const num of this.numbers().reverse()) {
      const dict = this.asDict(this.objects.get(num) ?? null);
      if (dict !== null && isName(dict.get('Type'), 'Catalog')) return dict;
    }
    return null;
  }

  private numbers(): number[] {
    return [...this.objects.keys()].sort((a, b) => a - b);
  }

  /** The pages past `MOST_PAGES`, and whether there may be more than were counted. */
  pagesPast = 0;
  pagesUncounted = false;
  /** The parts of the page tree that hang below `DEEPEST_PAGE` and nowhere else. */
  pagesDeep = 0;
  /** The pages are those of the page tree. */
  pagesInTree = true;

  /** The pages in document order, with the attributes they have or inherit. */
  pages(): [PdfDict, PdfDict][] {
    const out: [PdfDict, PdfDict][] = [];
    const catalog = this.catalog();
    const seen = new Set<string>();
    const below = new Set<string>();
    try {
      if (catalog !== null) this.walk(catalog.get('Pages') ?? null, new Map(), out, seen, below, 0);
      for (const key of below) if (!seen.has(key)) this.pagesDeep += 1;
    } catch (error) {
      // What there is to read was found: only the count of the rest ends here.
      if (!(error instanceof PdfLexError) || this.pagesPast === 0) throw error;
      this.pagesUncounted = true;
    }
    if (out.length > 0) return out;
    // No usable page tree: every `/Type/Page` by object number, which is not the document's order.
    this.pagesInTree = false;
    this.pagesDeep = 0;
    for (const num of this.numbers()) {
      const dict = this.asDict(this.objects.get(num) ?? null);
      if (dict === null || !isName(dict.get('Type'), 'Page')) continue;
      if (out.length < MOST_PAGES) out.push([dict, new Map(dict)]);
      else this.pagesPast += 1;
    }
    return out;
  }

  private walk(
    node: PdfValue,
    above: PdfDict,
    out: [PdfDict, PdfDict][],
    seen: Set<string>,
    below: Set<string>,
    depth: number,
  ): void {
    this.budget.visit();
    const key = node instanceof PdfRef ? `${node.num} ${node.gen}` : '';
    if (key !== '' && seen.has(key)) return;
    if (depth > DEEPEST_PAGE) {
      // Not `seen`: the same part may hang higher up too, where it is read.
      if (this.asDict(node) !== null) below.add(key === '' ? `part ${below.size}` : key);
      return;
    }
    if (key !== '') seen.add(key);
    const dict = this.asDict(node);
    if (dict === null) return;
    const inherited: PdfDict = new Map(above);
    for (const key of INHERITED) {
      const own = dict.get(key);
      if (own !== undefined) inherited.set(key, own);
    }
    const kids = this.resolve(dict.get('Kids') ?? null);
    if (isName(dict.get('Type'), 'Page') || (!Array.isArray(kids) && dict.has('Contents'))) {
      if (out.length < MOST_PAGES) out.push([dict, inherited]);
      else this.pagesPast += 1;
    } else if (Array.isArray(kids)) {
      for (const kid of kids) this.walk(kid, inherited, out, seen, below, depth + 1);
    }
  }
}
