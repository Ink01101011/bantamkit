/**
 * The lexer of the PDF reader and the tokenizer of its content streams (#316, J105-PT67). The
 * reference is `pdfread.py`: the same objects, the same tolerances and the same error sentences.
 *
 * The bytes are read once as a latin-1 string, where a character IS a byte, and split a window at
 * a time by one pattern: a pattern runs at C speed in both runtimes, a loop over bytes does not.
 * (The patterns spell `\x0c`, `\x00` and `[\x00-\xff]` in full: so crabpot gives them to `re`.)
 * A window ends anywhere, so its last token may be cut; it is dropped and read again at the start
 * of the next window, which is why every handler works on the whole text and never on the window.
 */

/** `PdfError`: the message names what was seen. */
export class PdfLexError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PdfLexError';
  }
}

/**
 * What one PDF may cost. The first page is as cheap as the last, and a file that asks for more is
 * read up to there: what is left out is named by a `PdfLimitError`.
 */
export const PDF_LIMITS = {
  /** Bytes one filter gives, and all of them together. */
  stream: 16_777_216,
  unpacked: 67_108_864,
  /** What the slow filters do, in the time one byte takes to inflate or so. */
  work: 67_108_864,
  /** Bytes that streams no filter could read might have given. */
  broken: 1_073_741_824,
  /** Bytes of content the pages run, and those of streams that ran before. */
  content: 16_777_216,
  again: 4_194_304,
  /** How often the pages name a stream, or draw a form or an image. */
  starts: 200_000,
  /** Bytes the lexers read beyond twice what there is. */
  reread: 8_388_608,
  /** Codes that the fonts give a text, a width or a name. */
  codes: 1_000_000,
  /** Characters of text the pages show, and those one code may stand for: 512 bytes by the specification. */
  text: 33_554_432,
  entry: 256,
  /** Places of one page where a text starts. */
  places: 250_000,
  /** Nodes of the page tree. */
  nodes: 100_000,
  /** Filters of one stream. */
  filters: 16,
} as const;

/** Something is past one of `PDF_LIMITS`. */
export class PdfLimitError extends PdfLexError {}

/** What one document has cost so far. Every part of the reader spends from the one of its document. */
export class PdfBudget {
  private unpacked = 0;
  private work = 0;
  private broken = 0;
  private content = 0;
  private again = 0;
  private starts = 0;
  private toRead: number = PDF_LIMITS.reread;
  private codes = 0;
  private nodes = 0;
  /** The characters shown so far; a page that is read again starts from what it was. */
  text: number = 0;

  /** A filter gave `bytes`. */
  unpack(bytes: number): void {
    if (bytes > PDF_LIMITS.stream) throw tooLong();
    this.unpacked += bytes;
    if (this.unpacked > PDF_LIMITS.unpacked) {
      throw new PdfLimitError(`the streams of this file unpack to more than ${PDF_LIMITS.unpacked} bytes`);
    }
  }

  /** A filter is about to do as much as inflating `bytes` is. */
  toil(bytes: number): void {
    this.work += bytes;
    if (this.work > PDF_LIMITS.work) {
      throw new PdfLimitError('the filters of this file take more work than this reader gives one file');
    }
  }

  /** No inflating made anything of `bytes`; the most they can be is 1,032 times as long. */
  waste(bytes: number): void {
    this.broken += Math.min(PDF_LIMITS.stream, bytes * 1032);
  }

  /** Whether another stream may be tried. */
  tryStream(): void {
    if (this.broken > PDF_LIMITS.broken) {
      throw new PdfLimitError('too many streams of this file are not decompressible by zlib');
    }
  }

  /** A page names a content stream, or draws something. */
  start(): void {
    this.starts += 1;
    if (this.starts > PDF_LIMITS.starts) {
      throw new PdfLimitError(`the pages of this file name more than ${PDF_LIMITS.starts} streams`);
    }
  }

  /** A content stream of `bytes` is about to run; to run a form again costs something, too. */
  spendContent(bytes: number, before: boolean): void {
    if (before) this.again += bytes + 256;
    else this.content += bytes;
    if (this.content > PDF_LIMITS.content) {
      throw new PdfLimitError(`the pages of this file have more than ${PDF_LIMITS.content} bytes of content`);
    }
    if (this.again > PDF_LIMITS.again) {
      throw new PdfLimitError(`the pages of this file run more than ${PDF_LIMITS.again} bytes of content again`);
    }
  }

  /** There are `bytes` for a lexer: it may read them twice, as its windows overlap. */
  offer(bytes: number): void {
    this.toRead += 2 * bytes;
  }

  /** A lexer reads `bytes`. */
  read(bytes: number): void {
    this.toRead -= bytes;
    if (this.toRead < 0) {
      throw new PdfLimitError('what this file opens and does not close would be read over and over');
    }
  }

  /** A font says something of `count` codes. */
  describe(count: number): void {
    this.codes += count;
    if (this.codes > PDF_LIMITS.codes) {
      throw new PdfLimitError(`the fonts of this file describe more than ${PDF_LIMITS.codes} codes`);
    }
  }

  /** A page is about to show `count` characters. */
  show(count: number): void {
    this.text += count;
    if (this.text > PDF_LIMITS.text) {
      throw new PdfLimitError(`the pages of this file show more than ${PDF_LIMITS.text} characters of text`);
    }
  }

  /** One more node of the page tree. */
  visit(): void {
    this.nodes += 1;
    if (this.nodes > PDF_LIMITS.nodes) {
      throw new PdfLimitError(`its page tree has more than ${PDF_LIMITS.nodes} nodes`);
    }
  }
}

/** One stream is longer than `PDF_LIMITS.stream`. */
export function tooLong(): PdfLimitError {
  return new PdfLimitError(`a stream unpacks to more than ${PDF_LIMITS.stream} bytes`);
}

/** A name of the file as a message quotes it: no name of a font or a filter is this long. */
export function quoted(name: string): string {
  return name.length > 128 ? `${name.slice(0, 128)}...` : name;
}

/** `N G R`. Shared between equal references: never write to one. */
export class PdfRef {
  constructor(
    readonly num: number,
    readonly gen: number,
  ) {}
}

/** A bare token: an operator, or `obj` / `endobj`. Shared between equal tokens. */
export class PdfKeyword {
  constructor(readonly name: string) {}
}

/** A dictionary with the undecoded bytes that follow it. */
export class PdfStream {
  constructor(
    readonly dict: PdfDict,
    readonly raw: Uint8Array,
  ) {}
}

export type PdfDict = Map<string, PdfValue>;

/**
 * A `string` is a PDF *name* (`/Type`); a PDF string is bytes, because its bytes are not
 * characters until a font says so. Python's `int` past 2^53 is the nearest double here.
 */
export type PdfValue =
  | number
  | boolean
  | null
  | string
  | Uint8Array
  | PdfKeyword
  | PdfRef
  | PdfStream
  | PdfValue[]
  | PdfDict;

const FIRST_WINDOW = 256;
const SHORT_OBJECT = 1024;
const LAST_WINDOW = 65536;
const DEEPEST = 64;
/** `int()` refuses more digits than this. */
const INT_DIGITS = 4300;
/** Escapes are undone in pieces of about this length. */
const PIECE = 65536;
/** The most values a lexer keeps by their token. */
const MOST_KNOWN = 100_000;

/**
 * Every byte is in exactly one token, and white space goes with the token before it: a reference,
 * a name, a word, a literal string (parentheses one level deep), `<<`, a hex string, `>>`, a
 * comment, leading white space, any other byte alone.
 */
const TOKENS =
  /(?:[0-9]{1,4300}[\x00\t\n\x0c\r ]+[0-9]{1,5}[\x00\t\n\x0c\r ]+R(?![A-Za-z0-9])|\/?[^\x00\t\n\x0c\r ()<>[\]{}/%]+|\([^()\\]*(?:(?:\\[\x00-\xff]|\([^()\\]*(?:\\[\x00-\xff][^()\\]*)*\))[^()\\]*)*\)|<<|<[^<>]*>|>>|%[^\r\n]*|[\x00-\xff])[\x00\t\n\x0c\r ]*/g;
/**
 * V8 gives up on a pattern that repeats a group a few million times (`RangeError`). So a window
 * longer than this has only strings without an escape in one token, and no pattern here repeats a
 * group without a limit but `TOKENS`.
 */
const LONGEST = 0x40000;
const LONG_TOKENS =
  /(?:[0-9]{1,4300}[\x00\t\n\x0c\r ]+[0-9]{1,5}[\x00\t\n\x0c\r ]+R(?![A-Za-z0-9])|\/?[^\x00\t\n\x0c\r ()<>[\]{}/%]+|\([^()\\]*\)|<<|<[^<>]*>|>>|%[^\r\n]*|[\x00-\xff])[\x00\t\n\x0c\r ]*/g;
/** What a string holds, and what one inside it holds, a piece at a time. */
const IN_STRING = /(?:[^()\\]+|\\[\x00-\xff]|\([^()\\]*\)){1,4096}/y;
const IN_INNER = /(?:[^()\\]+|\\[\x00-\xff]){1,4096}/y;
const LITERAL_STEP = /\\[\x00-\xff]|[()]/g;
const REF_TAIL = /[\x00\t\n\x0c\r ]+([0-9]{1,5})[\x00\t\n\x0c\r ]+R(?![A-Za-z0-9])/y;
const REF = /^([0-9]+)[\x00\t\n\x0c\r ]+([0-9]+)[\x00\t\n\x0c\r ]+R/;
const MAYBE_REF = /^[0-9]+[\x00\t\n\x0c\r ]/;
const INLINE_DATA = /\bID[\x00\t\n\x0c\r ]/g;

/** What `Number()` reads as Python does, white space included, and is no `-0`. */
const PLAIN_NUMBER = /^(?:-?[1-9][0-9]*|0|-?[0-9]*\.[0-9]+|[0-9]+)[\t\n\x0c\r ]*$/;
const CLOSING = /^[)>\]}]/;
const SPECIAL = /^[()<>[\]{}%]/;
/** What `int()` and `float()` read: `+`, `_` between digits, `\x0b` around, exponents. A text with `__` is no number. */
const INT = /^\x0b*[+-]?[0-9](?:[0-9_]*[0-9])?\x0b*$/;
const FLOAT =
  /^\x0b*[+-]?(?:[0-9](?:[0-9_]*[0-9])?(?:\.(?:[0-9](?:[0-9_]*[0-9])?)?)?|\.[0-9](?:[0-9_]*[0-9])?)(?:[eE][+-]?[0-9](?:[0-9_]*[0-9])?)?\x0b*$/;
const NOT_FINITE = /^\x0b*([+-]?)(?:(inf(?:inity)?)|nan)\x0b*$/i;

const UTF8 = new TextDecoder('utf-8', { ignoreBOM: true });

const ESCAPES = new Map<string, string>([
  ['\\n', '\n'],
  ['\\r', '\r'],
  ['\\t', '\t'],
  ['\\b', '\b'],
  ['\\f', '\f'],
  ['\\\n', ''],
  ['\\\r', ''],
  ['\\\r\n', ''],
]);

function isSpace(c: number): boolean {
  return c === 0x20 || c === 0x0a || c === 0x0d || c === 9 || c === 0 || c === 12;
}

/** The length of a token without the white space after it. */
function bodyLength(token: string): number {
  let n = token.length;
  while (n > 0 && isSpace(token.charCodeAt(n - 1))) n -= 1;
  return n;
}

/** Where the string at `at` ends whose parentheses are at most one level deep; -1 for any other. */
function shallowEnd(text: string, at: number): number {
  let to = at + 1;
  let inner = false;
  for (;;) {
    const pattern = inner ? IN_INNER : IN_STRING;
    pattern.lastIndex = to;
    if (pattern.test(text)) to = pattern.lastIndex;
    const next = text.charAt(to);
    if (next === ')') {
      to += 1;
      if (!inner) return to;
      inner = false;
    } else if (next === '(' && !inner) {
      // `IN_STRING` ends here after so many pieces, too; then this is one more of them.
      to += 1;
      inner = true;
    } else if (next === '' || next === '(') return -1;
    else if (next === '\\' && to + 1 === text.length) return -1;
  }
}

function unescape(escape: string): string {
  const known = ESCAPES.get(escape);
  if (known !== undefined) return known;
  const c = escape.charCodeAt(1);
  const made = c < 0x30 || c > 0x37 ? escape.slice(1) : String.fromCharCode(Number.parseInt(escape.slice(1), 8) & 0xff);
  // There are less than a thousand of them, and a text in another script is nothing else.
  ESCAPES.set(escape, made);
  return made;
}

/** Undoes the escapes of a text without `\\`: there every backslash starts one. */
function unescapeSome(text: string): string {
  if (!text.includes('\\')) return text;
  const some = text.replaceAll('\\(', '(').replaceAll('\\)', ')');
  if (!some.includes('\\')) return some;
  // A piece ends before a backslash: a replacement holds all its matches at once.
  const parts: string[] = [];
  for (let at = 0; at < some.length; ) {
    const next = some.indexOf('\\', at + PIECE);
    const stop = next === -1 ? some.length : next;
    parts.push(some.slice(at, stop).replace(/\\(?:[0-7]{1,3}|\r\n|[\x00-\xff])/g, unescape));
    at = stop;
  }
  return parts.join('');
}

/** The bytes of a name, its `#41` undone. */
function nameBytes(body: string): string {
  if (!body.includes('#')) return body;
  // A piece ends before a `#`: a replacement holds all its matches at once.
  const parts: string[] = [];
  for (let at = 0; at < body.length; ) {
    const next = body.indexOf('#', at + PIECE);
    const stop = next === -1 ? body.length : next;
    const part = body.slice(at, stop);
    parts.push(part.replace(/#[0-9A-Fa-f]{2}/g, (m) => String.fromCharCode(Number.parseInt(m.slice(1), 16))));
    at = stop;
  }
  return parts.join('');
}

/** The bytes between the outer parentheses, escapes undone. */
function literalBytes(body: string): Uint8Array {
  if (!body.includes('\\')) return Buffer.from(body, 'latin1');
  const parts: string[] = [];
  for (const part of body.split('\\\\')) parts.push(unescapeSome(part));
  return Buffer.from(parts.join('\\'), 'latin1');
}

/** Everything that is not a digit is skipped; an odd digit counts as the high half of a byte. */
function hexBytes(body: string): Uint8Array {
  const digits = body.replace(/[^0-9A-Fa-f]+/g, '');
  return Buffer.from(digits.length % 2 === 1 ? `${digits}0` : digits, 'hex');
}

function nameText(body: string): string {
  const bytes = nameBytes(body);
  return /^[\x00-\x7f]*$/.test(bytes) ? bytes : UTF8.decode(Buffer.from(bytes, 'latin1'));
}

function unbalanced(token: string): PdfLexError {
  return new PdfLexError(`unbalanced '${token.charAt(0)}' in the object data`);
}

/**
 * The value of a token that says it all by itself: a name, a number, a reference, a keyword.
 * `undefined`: the token is something else, or what follows it or where it stands matters.
 */
function simple(token: string): PdfValue | undefined {
  if (PLAIN_NUMBER.test(token)) return Number(token);
  if (token.includes('R')) {
    const ref = REF.exec(token);
    if (ref !== null) return new PdfRef(Number(ref[1]), Number(ref[2]));
  }
  const body = token.slice(0, bodyLength(token));
  if (body.startsWith('/')) return nameText(body.slice(1));
  if (body === '' || body === 'BI' || SPECIAL.test(body)) return undefined;
  if (body.includes('__')) return new PdfKeyword(body);
  if (INT.test(body)) return undefined;
  if (body === 'true') return true;
  if (body === 'false') return false;
  if (body === 'null') return null;
  // As `float()` reads it: `4.`, `1e5`, `-inf`; `pdfread.py` takes `--5` for `-5`.
  const joined = body.replace(/--/g, '-');
  if (FLOAT.test(joined)) return Number(joined.replace(/[_\x0b]/g, ''));
  const word = NOT_FINITE.exec(joined);
  if (word === null) return new PdfKeyword(body);
  if (word[2] === undefined) return Number.NaN;
  return word[1] === '-' ? -Infinity : Infinity;
}

function nesting(): PdfLexError {
  return new PdfLexError('PDF object nesting is deeper than 64 levels');
}

/** What an open container waits for when the data ends, as `pdfread.py` says it. */
function cutShort(items: PdfValue[], isDict: boolean): PdfLexError {
  if (!isDict) return new PdfLexError('an array runs off the end of the data');
  if (toDict(items) === null) {
    return new PdfLexError('the object data ends where an object was expected');
  }
  return new PdfLexError('a dictionary runs off the end of the data');
}

/**
 * The keys and values between `<<` and `>>`. What stands where a key should and is no name is
 * skipped, rather than losing the whole dictionary. `null`: the last key has no value.
 */
function toDict(items: PdfValue[]): PdfDict | null {
  const out: PdfDict = new Map();
  let key: string | null = null;
  for (const item of items) {
    if (key !== null) {
      out.set(key, item);
      key = null;
    } else if (typeof item === 'string') key = item;
  }
  return key === null ? out : null;
}

export class PdfLexer {
  readonly text: string;
  /** Values that nothing writes to, by the token they were read from. */
  private readonly plain: Map<string, PdfValue>;
  /** Where the object read last ends. */
  private end = 0;
  /** Of `content()`: the text ended inside an array, a dictionary or an inline image. */
  open: 'container' | 'image' | '' = '';
  /** Of `content()`: why the rest of the text was not read. */
  limit = '';
  private readonly budget: PdfBudget;
  /**
   * Of the first string found without an end, `lostAt`: from there on a string has an end only when
   * it starts inside one of the strings `[starts, ends)`. So the rest is scanned once, not per `(`.
   */
  private lostAt = -1;
  private starts: number[] = [];
  private ends: number[] = [];
  /** From here on no `ID` follows. */
  private noImageData = -1;

  /** `like`: a lexer of the same file, whose values are taken over. */
  constructor(data: Uint8Array, like: PdfLexer | null = null, budget: PdfBudget | null = null) {
    this.text = Buffer.from(data).toString('latin1');
    this.budget = budget ?? new PdfBudget();
    this.budget.offer(this.text.length);
    this.plain = like === null ? new Map() : like.plain;
  }

  /** One object at `at`, and the offset just past it. `length`: how long it may be, if known. */
  parse(at: number, length = 0): [PdfValue, number] {
    let from = at;
    while (isSpace(this.text.charCodeAt(from))) from += 1;
    // A window that ends just past the object is not read twice, and has no token to spare.
    let size = length + 8;
    if (length <= 0) {
      const stop = this.text.slice(from, from + SHORT_OBJECT).indexOf('endobj');
      size = stop === -1 ? FIRST_WINDOW : stop + 6;
    }
    const out: PdfValue[] = [];
    this.readFrom(from, size, out, true);
    return [out[0]!, this.end];
  }

  /** Content-stream tokens; an inline image is one keyword, `INLINE_IMAGE`. */
  content(): PdfValue[] {
    const out: PdfValue[] = [];
    let at = 0;
    while (at < this.text.length) {
      try {
        this.readFrom(at, at === 0 ? LAST_WINDOW : FIRST_WINDOW, out, false);
        at = this.text.length;
      } catch (error) {
        if (!(error instanceof PdfLexError)) throw error;
        if (error instanceof PdfLimitError) {
          this.limit = error.message;
          return out;
        }
        // A byte that starts no object. Step over it, and STEPPING is the point: a reader that
        // stays where it was hangs forever on a real file (`pdfread.py`, 2026-08-20).
        at = this.end + 1;
      }
    }
    return out;
  }

  /**
   * Reads objects from `from` on into `top`: one of them, or all to the end of the text. An error
   * leaves in `end` where the outermost unreadable object starts.
   *
   * One loop with its own stack, not a function per kind: a call per token is most of the time.
   * Where a token stands is worked out only for the few that need it.
   */
  private readFrom(from: number, firstSize: number, top: PdfValue[], single: boolean): void {
    const text = this.text;
    const plain = this.plain;
    const stack: PdfValue[][] = [];
    const kinds: boolean[] = [];
    /** As many open containers as mean, where one closes, that the one object is complete. */
    const enough = single ? 0 : -1;
    let items = top;
    let isDict = false;
    let base = from;
    let size = firstSize;
    let outerBase = from;
    let outerTokens: string[] = [];
    let outerIndex = 0;
    /** Where the outermost open container starts, once a token inside it asked. */
    let outerAt = -1;
    while (base < text.length) {
      const part = text.slice(base, base + size);
      this.budget.read(part.length);
      let tokens: string[] = part.match(part.length > LONGEST ? LONG_TOKENS : TOKENS) ?? [];
      let next = base + part.length;
      if (next < text.length) {
        next -= tokens.pop()!.length;
        // `12 0` before the cut may be the start of `12 0 R`.
        if (tokens.length > 0 && MAYBE_REF.test(tokens[tokens.length - 1]!)) {
          next -= tokens.pop()!.length;
        }
        if (tokens.length === 0) {
          size *= 2;
          continue;
        }
      }
      if (single && stack.length === 0) {
        const head = tokens[0]!;
        if (!head.startsWith('<<') && !head.startsWith('[')) {
          // Not a container: one token is the object, or space before it.
          next = base + head.length;
          tokens = [head];
        }
      }
      let index = -1;
      // The length of the tokens before `counted`: a window is joined once, not once per rare token.
      let counted = 0;
      let offset = 0;
      for (const token of tokens) {
        index += 1;
        const known = plain.get(token);
        if (known !== undefined) {
          items.push(known);
          continue;
        }
        if (token.startsWith('(')) {
          if (token.includes(')')) {
            const bytes = literalBytes(token.slice(1, token.endsWith(')') ? -1 : token.lastIndexOf(')')));
            items.push(bytes);
            continue;
          }
        } else if (token.startsWith('[') || token.startsWith('<<')) {
          if (stack.length === 0) {
            outerBase = base;
            outerTokens = tokens;
            outerIndex = index;
            outerAt = -1;
          } else if (stack.length > DEEPEST) {
            this.end = outerBase + lengthBefore(outerTokens, outerIndex);
            throw nesting();
          }
          stack.push(items);
          kinds.push(isDict);
          items = [];
          isDict = token.startsWith('<<');
          continue;
        } else if (stack.length > 0 && (isDict ? token.startsWith('>>') : token.startsWith(']'))) {
          const made = isDict ? toDict(items) : items;
          if (made === null || (stack.length > DEEPEST && items.length > 0)) {
            this.end = outerBase + lengthBefore(outerTokens, outerIndex);
            throw stack.length > DEEPEST ? nesting() : unbalanced(token);
          }
          items = stack.pop()!;
          isDict = kinds.pop()!;
          items.push(made);
          if (stack.length === enough) {
            this.end = base + lengthBefore(tokens, index) + bodyLength(token);
            return;
          }
          continue;
        }
        const value = simple(token);
        if (value !== undefined) {
          if (plain.size < MOST_KNOWN) plain.set(token, value);
          items.push(value);
          continue;
        }
        if (token.startsWith('<')) {
          if (token.includes('>')) {
            const bytes = hexBytes(token);
            items.push(bytes);
            continue;
          }
        }
        const length = bodyLength(token);
        if (length === 0 || token.startsWith('%')) continue;
        // In a content stream a closing byte that closes nothing is stepped over.
        if (!single && stack.length === 0 && CLOSING.test(token)) continue;
        offset += tokens.slice(counted, index).join('').length;
        counted = index;
        const at = base + offset;
        if (stack.length > 0 && outerAt === -1) outerAt = outerBase + lengthBefore(outerTokens, outerIndex);
        this.end = stack.length === 0 ? at : outerAt;
        if (stack.length > DEEPEST) throw nesting();
        const body = token.slice(0, length);
        if (body === 'BI' && stack.length === 0 && !single) {
          items.push(new PdfKeyword('INLINE_IMAGE'));
          const stop = text.indexOf('EI', this.imageData(at + 2));
          if (stop === -1) {
            this.open = 'image';
            return;
          }
          next = stop + 2;
        } else {
          const past = this.rare(body, at, items);
          if (single && stack.length === 0) {
            this.budget.read(past - at);
            this.end = past;
            return;
          }
          if (past === at + length) continue;
          this.budget.read(past - at);
          next = past;
        }
        size = 0;
        break;
      }
      if (single && stack.length === 0 && top.length > 0) {
        this.end = base + bodyLength(tokens[0]!);
        return;
      }
      base = next;
      size = size < FIRST_WINDOW ? FIRST_WINDOW : Math.min(size * 2, LAST_WINDOW);
    }
    if (stack.length === 0) {
      if (!single) return;
      this.end = from;
      throw new PdfLexError('the object data ends where an object was expected');
    }
    this.end = outerBase + lengthBefore(outerTokens, outerIndex);
    this.open = 'container';
    throw stack.length > DEEPEST && items.length > 0 ? nesting() : cutShort(items, isDict);
  }

  /** Pushes an object whose end only the whole text shows, and gives that end. */
  private rare(body: string, at: number, items: PdfValue[]): number {
    const past = at + body.length;
    const text = this.text;
    switch (body.charAt(0)) {
      case '(': {
        const stop = this.literalEnd(at);
        items.push(literalBytes(text.slice(at + 1, stop - 1)));
        return stop;
      }
      case '<': {
        const close = text.indexOf('>', past - 1);
        const stop = close === -1 ? text.length : close;
        items.push(hexBytes(text.slice(at + 1, stop)));
        return stop + 1;
      }
      case ']':
      case '>':
      case ')':
      case '}':
        throw unbalanced(body);
      case '{': {
        // A PostScript calculator body; not data this reader uses.
        const close = text.indexOf('}', at);
        items.push([]);
        return close === -1 ? text.length : close + 1;
      }
      default:
        break;
    }
    if (body === 'BI') {
      items.push(new PdfKeyword(body));
      return past;
    }
    // A whole number `int()` reads and the token pattern does not: `+12`, `1_000`, `-0`.
    const digits = body.replace(/[_\x0b]/g, '');
    const value = Number(digits) + 0; // `int()` has no -0
    if (value >= 0 && digits.replace(/^[+-]/, '').length <= INT_DIGITS) {
      REF_TAIL.lastIndex = past;
      const tail = REF_TAIL.exec(text);
      if (tail !== null) {
        items.push(new PdfRef(value, Number(tail[1])));
        return REF_TAIL.lastIndex;
      }
    }
    items.push(value);
    return past;
  }

  /** Where a string ends that the window cut or whose parentheses are more than one level deep. */
  private literalEnd(at: number): number {
    if (this.lostAt !== -1 && at >= this.lostAt && !this.insideString(at)) throw endless();
    const end = shallowEnd(this.text, at);
    if (end !== -1) return end;
    const opened: number[] = [];
    const starts: number[] = [];
    const ends: number[] = [];
    LITERAL_STEP.lastIndex = at;
    for (let steps = 1; ; steps += 1) {
      // A step costs as much as reading some thirty bytes.
      if (steps % 4096 === 0) this.budget.read(32 * 4096);
      const step = LITERAL_STEP.exec(this.text);
      if (step === null) break;
      if (step[0] === '(') opened.push(step.index);
      else if (step[0] === ')') {
        const start = opened.pop()!;
        if (opened.length === 0) return LITERAL_STEP.lastIndex;
        // The strings inside this one are part of it.
        while (starts.length > 0 && starts[starts.length - 1]! > start) {
          starts.pop();
          ends.pop();
        }
        starts.push(start);
        ends.push(LITERAL_STEP.lastIndex);
      }
    }
    this.lostAt = at;
    this.starts = starts;
    this.ends = ends;
    throw endless();
  }

  /** Whether `at`, past `lostAt`, is in a string that ends. */
  private insideString(at: number): boolean {
    let low = 0;
    let high = this.starts.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (this.ends[middle]! <= at) low = middle + 1;
      else high = middle;
    }
    return low < this.starts.length && this.starts[low]! <= at;
  }

  /** Where the data of an inline image starts whose dictionary is at `from`; `from` without an `ID`. */
  private imageData(from: number): number {
    if (this.noImageData !== -1 && from >= this.noImageData) return from;
    INLINE_DATA.lastIndex = from;
    if (INLINE_DATA.test(this.text)) return INLINE_DATA.lastIndex;
    this.noImageData = from;
    return from;
  }
}

function endless(): PdfLexError {
  return new PdfLexError('a literal string runs off the end of the data (no closing parenthesis)');
}

/** The length of the tokens before `index`. */
function lengthBefore(tokens: string[], index: number): number {
  return tokens.slice(0, index).join('').length;
}

/** One PDF object starting at `at`, and the offset just past it. */
export function parseObject(data: Uint8Array, at: number): [PdfValue, number] {
  return new PdfLexer(data).parse(at);
}

export function tokenizeContent(data: Uint8Array): PdfValue[] {
  return new PdfLexer(data).content();
}

const IMAGE_EDGE = /\b(?:BI|EI)\b/;

/**
 * The tokens of the content streams of a page, which are one stream, divided between tokens only (ISO
 * 32000-1, 7.8.2). Each is read by itself, so a token that is cut takes nothing of the next stream
 * with it; where one ends inside an array, a dictionary or an inline image that a later one closes,
 * they are read as one text.
 */
export class PageTokens {
  private at = 0;
  /** What a stream left open was closed by none after it: streams of this page are cut, not divided. */
  private cut = false;
  /** Why the rest of a stream was not read. */
  limit = '';

  constructor(
    private readonly streams: Uint8Array[],
    private readonly budget: PdfBudget | null = null,
  ) {}

  /** The tokens of the next stream, or streams; `null` at the end. */
  nextTokens(): PdfValue[] | null {
    const from = this.at;
    if (from >= this.streams.length) return null;
    this.at += 1;
    const lexer = new PdfLexer(this.streams[from]!, null, this.budget);
    const tokens = lexer.content();
    this.limit = lexer.limit;
    if (lexer.open === '' || this.cut || lexer.limit !== '') return tokens;
    // Twice as many each time: all of it is twice the text at most.
    for (let count = 2; from + count / 2 < this.streams.length; count *= 2) {
      const texts = this.streams.slice(from, from + count).map((data) => Buffer.from(data).toString('latin1'));
      if (lexer.open === 'image') {
        // The image of a later stream is not the end of this one.
        const edge = IMAGE_EDGE.exec(texts.slice(1).join('\n'));
        if (edge !== null && edge[0] === 'BI') break;
      }
      const joined = new PdfLexer(Buffer.from(texts.join('\n'), 'latin1'), null, this.budget);
      const all = joined.content();
      if (joined.limit !== '') break;
      if (joined.open !== '') continue;
      this.at = from + texts.length;
      return all;
    }
    this.cut = true;
    return tokens;
  }
}
