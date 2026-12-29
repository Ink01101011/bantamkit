/**
 * The stream filters of the PDF reader (#316, J105-PT68). The reference is `pdfread.py`: the same
 * bytes, the same tolerances and the same error sentences.
 *
 * A loop over bytes is about twenty times slower once compiled, so whole texts, rows and blocks are
 * the unit here: a block of rows is one BigInt, and an operation on it is one on every byte (`Rows`).
 */
import { inflateRawSync, inflateSync } from 'node:zlib';
import { PDF_LIMITS, PdfBudget, PdfLexError, tooLong } from './pdflex.js';

/** Filters whose output is an image, not text. */
export const IMAGE_FILTERS: ReadonlySet<string> = new Set([
  'DCTDecode',
  'DCT',
  'JPXDecode',
  'JBIG2Decode',
  'CCITTFaxDecode',
  'CCF',
]);

/** The stream decodes to an image. Not a failure: a fact the caller acts on. */
export class PdfImageData extends Error {
  constructor(readonly filterName: string) {
    super(filterName);
    this.name = 'PdfImageData';
  }
}

function latin1(data: Uint8Array): string {
  return Buffer.from(data).toString('latin1');
}

// ------------------------------------------------------------------------------------- flate

/** `Z_SYNC_FLUSH`: a stream that ends early gives what it has instead of failing. */
const CUT = { finishFlush: 2, maxOutputLength: PDF_LIMITS.stream };

/** Whether zlib stopped at `maxOutputLength`: the stream is no broken one. */
function isTooLong(error: unknown): boolean {
  return error instanceof Error && (error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE';
}

/** `zlib`, then the tolerances a real corpus needs: truncated, leading junk, and raw. */
export function flate(data: Uint8Array, budget: PdfBudget | null = null): Uint8Array {
  budget?.tryStream();
  for (let skip = 0; skip < 4; skip += 1) {
    try {
      return inflateSync(data.subarray(skip), CUT);
    } catch (error) {
      if (isTooLong(error)) throw tooLong();
      // The next one.
    }
  }
  try {
    return inflateRawSync(data, CUT);
  } catch (error) {
    if (isTooLong(error)) throw tooLong();
    budget?.waste(data.length);
    throw new PdfLexError('a FlateDecode stream is not decompressible by zlib');
  }
}

// ------------------------------------------------------------------------- blocks as one number

function toNumber(bytes: Uint8Array): bigint {
  return BigInt(`0x0${Buffer.from(bytes).toString('hex')}`);
}

function fromNumber(value: bigint, length: number): Uint8Array {
  return Buffer.from(value.toString(16).padStart(2 * length, '0'), 'hex');
}

/** The number whose bytes are `hex` over and over. */
function pattern(hex: string, times: number): bigint {
  return BigInt(`0x0${hex.repeat(times)}`);
}

/** At most as many bytes as one number holds. */
const BLOCK = 32768;

/**
 * Arithmetic on up to `count` rows of `width` bytes, the first row in the highest bytes. The masks
 * are made for `count` rows and serve fewer; those of a step are made once.
 */
class Rows {
  private readonly low: bigint;
  private readonly high: bigint;
  private readonly masks = new Map<number, bigint>();

  constructor(
    private readonly width: number,
    private readonly count: number,
  ) {
    this.low = pattern('7f', width * count);
    this.high = pattern('80', width * count);
  }

  /** Byte by byte, each modulo 256. */
  private add(a: bigint, b: bigint): bigint {
    return ((a & this.low) + (b & this.low)) ^ ((a ^ b) & this.high);
  }

  /** `0xff` in the last `keep` of every `size` bytes. */
  private mask(size: number, keep: number): bigint {
    const key = size * BLOCK * 2 + keep;
    const known = this.masks.get(key);
    if (known !== undefined) return known;
    const hex = '00'.repeat(size - keep) + 'ff'.repeat(keep);
    const made = pattern(hex, Math.ceil((this.width * this.count) / size));
    this.masks.set(key, made);
    return made;
  }

  /** Every byte is the sum of itself and those `pixel`, 2 `pixel`, ... to its left in its row. */
  sumAcross(block: Uint8Array, pixel: number): Uint8Array {
    if (pixel >= this.width) return block;
    let sum = toNumber(block);
    for (let step = pixel; step < this.width; step *= 2) {
      sum = this.add(sum, (sum >> BigInt(8 * step)) & this.mask(this.width, this.width - step));
    }
    return fromNumber(sum, block.length);
  }

  /** Every row is the sum of itself and the rows above it. */
  sumDown(block: Uint8Array): Uint8Array {
    let sum = toNumber(block);
    for (let step = this.width; step < block.length; step *= 2) {
      sum = this.add(sum, sum >> BigInt(8 * step));
    }
    return fromNumber(sum, block.length);
  }

  /** Takes the first `drop` bytes, which are zero, out of each of `rows` rows. */
  narrow(value: bigint, rows: number, drop: number): bigint {
    let out = value;
    for (let n = 1; n < rows; n *= 2) {
      // Rows are pairs of `n` rows, narrow already: the upper one moves down over the gap.
      const kept = out & this.mask(2 * n * this.width, n * this.width);
      out = kept | ((out ^ kept) >> BigInt(8 * drop * n));
    }
    return out;
  }
}

// ------------------------------------------------------------------------------------ ascii85

const GROUPS = 4096;
const POWERS = [52200625n, 614125n, 7225n, 85n, 1n];

function notAscii85(): PdfLexError {
  return new PdfLexError('an ASCII85Decode stream is not valid ASCII85');
}

export function ascii85(data: Uint8Array): Uint8Array {
  let body = latin1(data).replace(/[\t\n\x0b\x0c\r ]+/g, '');
  if (body.startsWith('<~')) body = body.slice(2);
  const end = body.indexOf('~>');
  if (end !== -1) body = body.slice(0, end);
  if (body.includes('z')) {
    // `z` stands for a whole group, so it may only stand between groups.
    const parts = body.split('z');
    const last = parts.pop()!;
    for (const part of parts) if (part.length % 5 !== 0) throw notAscii85();
    parts.push(last);
    body = parts.join('!!!!!');
  }
  if (/[^!-u]/.test(body)) throw notAscii85();
  const missing = (5 - (body.length % 5)) % 5;
  const digits = Buffer.from(body + 'u'.repeat(missing), 'latin1');
  // A group of five digits is a row of five bytes; its value takes four of them.
  const most = Math.min(GROUPS, digits.length / 5);
  const lanes = new Rows(5, most);
  const ones = pattern('2121212121', most);
  const digit = pattern('00000000ff', most);
  const over = pattern('ff00000000', most);
  const out: Uint8Array[] = [];
  for (let at = 0; at < digits.length; at += 5 * GROUPS) {
    const block = digits.subarray(at, at + 5 * GROUPS);
    const groups = block.length / 5;
    const values = toNumber(block) - (groups === most ? ones : pattern('2121212121', groups));
    let sum = 0n;
    let shift = 32n;
    for (const power of POWERS) {
      sum += ((values >> shift) & digit) * power;
      shift -= 8n;
    }
    if ((sum & over) !== 0n) throw notAscii85();
    out.push(fromNumber(lanes.narrow(sum, groups, 1), 4 * groups));
  }
  const all = Buffer.concat(out);
  return all.subarray(0, all.length - missing);
}

// ------------------------------------------------------------------------ ascii hex, run length

export function asciihex(data: Uint8Array): Uint8Array {
  const text = latin1(data);
  const end = text.indexOf('>');
  const digits = (end === -1 ? text : text.slice(0, end)).replace(/[^0-9A-Fa-f]+/g, '');
  return Buffer.from(digits.length % 2 === 1 ? `${digits}0` : digits, 'hex');
}

export function runlength(data: Uint8Array): Uint8Array {
  return Buffer.from(runsOf(latin1(data), PDF_LIMITS.stream), 'latin1');
}

function runsOf(text: string, most: number): string {
  const out: string[] = [];
  let given = 0;
  let at = 0;
  while (at < text.length) {
    const length = text.charCodeAt(at);
    if (length === 128) break;
    if (length < 128) {
      out.push(text.slice(at + 1, at + length + 2));
      given += length + 1;
      at += length + 2;
    } else {
      out.push(text.charAt(at + 1).repeat(257 - length));
      given += 257 - length;
      at += 2;
    }
    if (given > most) throw tooLong();
  }
  return out.join('');
}

// ---------------------------------------------------------------------------------------- lzw

const BYTES: string[] = [];
for (let k = 0; k < 256; k += 1) BYTES.push(String.fromCharCode(k));
BYTES.push('', '');

/** The value of every code by its binary digits, 9 to 12 of them; made at the first use. */
const CODES = new Map<string, number>();

function fillCodes(): void {
  for (let bits = 9; bits <= 12; bits += 1) {
    for (let k = 0; k < 1 << bits; k += 1) CODES.set(k.toString(2).padStart(bits, '0'), k);
  }
}

const CODE_PATTERNS = [/[01]{9}/g, /[01]{10}/g, /[01]{11}/g, /[01]{12}/g];

export function lzw(data: Uint8Array, early: number): Uint8Array {
  if (data.length === 0) return data;
  if (CODES.size === 0) fillCodes();
  const digits = toNumber(data).toString(2).padStart(8 * data.length, '0');
  const out: string[] = [];
  let table = BYTES.slice();
  let bits = 9;
  let previous = '';
  let given = 0;
  let at = 0;
  // Codes of one width are cut in one go: as many as fit before the table makes them wider.
  while (at + bits <= digits.length) {
    // The first code after a clear adds nothing to the table.
    const free = (1 << bits) - early - table.length + (previous === '' ? 1 : 0);
    const room = bits < 12 ? Math.max(1, free) : 1024;
    const codes: string[] = digits.slice(at, at + room * bits).match(CODE_PATTERNS[bits - 9]!)!;
    let read = 0;
    for (const digit of codes) {
      read += 1;
      const code = CODES.get(digit)!;
      const known: string | undefined = table[code];
      if (known === '') {
        // the two codes with no bytes: 257 ends the data, 256 clears the table
        if (code === 257) return Buffer.from(out.join(''), 'latin1');
        at += read * bits;
        read = 0;
        table = BYTES.slice();
        bits = 9;
        previous = '';
        break;
      }
      let entry: string;
      if (known !== undefined) entry = known;
      else if (previous !== '') entry = previous + previous.charAt(0);
      else throw new PdfLexError('an LZWDecode stream starts with an undefined code');
      if (previous !== '') table.push(previous + entry.charAt(0));
      out.push(entry);
      given += entry.length;
      previous = entry;
    }
    at += read * bits;
    if (read > 0 && bits < 12 && table.length + early >= 1 << bits) bits += 1;
    if (given > PDF_LIMITS.stream) throw tooLong();
  }
  return Buffer.from(out.join(''), 'latin1');
}

// --------------------------------------------------------------------------------- predictors

/**
 * The rows of a PNG predictor, `rows` of a tag and `width` bytes each, after a row of zeros. One
 * plain loop over whole numbers: compiled, it is Python's own operators on the bytes.
 */
function pngRows(data: Uint8Array, rows: number, width: number, pixel: number): Uint8Array {
  const out = new Uint8Array((rows + 1) * width);
  for (let row = 0; row < rows; row += 1) {
    const from = row * (width + 1) + 1;
    const to = (row + 1) * width;
    const tag = data[from - 1]!;
    if (tag === 1) {
      for (let i = 0; i < width; i += 1) {
        const left = i < pixel ? 0 : out[to + i - pixel]!;
        out[to + i] = data[from + i]! + left;
      }
    } else if (tag === 2) {
      for (let i = 0; i < width; i += 1) out[to + i] = data[from + i]! + out[to + i - width]!;
    } else if (tag === 3) {
      for (let i = 0; i < width; i += 1) {
        const left = i < pixel ? 0 : out[to + i - pixel]!;
        out[to + i] = data[from + i]! + ((left + out[to + i - width]!) >> 1);
      }
    } else if (tag === 4) {
      for (let i = 0; i < width; i += 1) {
        const a = i < pixel ? 0 : out[to + i - pixel]!;
        const b = out[to + i - width]!;
        const c = i < pixel ? 0 : out[to + i - width - pixel]!;
        const pa = Math.abs(b - c);
        const pb = Math.abs(a - c);
        const pc = Math.abs(a + b - c - c);
        const best = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        out[to + i] = data[from + i]! + best;
      }
    } else {
      for (let i = 0; i < width; i += 1) out[to + i] = data[from + i]!;
    }
  }
  return out.subarray(width);
}

/** A run of rows of one tag costs about this many bytes, and a byte of the last two tags as much as 64. */
const RUN = 256;
const SLOW = 64;
/** One row by itself, and a byte of the rows that are read byte by byte. */
const ROW = 16;
const MIXED = 4;

export function pngPredictor(
  data: Uint8Array,
  colors: number,
  bpc: number,
  columns: number,
  budget: PdfBudget | null = null,
): Uint8Array {
  const pixel = Math.max(1, Math.floor((colors * bpc + 7) / 8));
  const width = Math.floor((columns * colors * bpc + 7) / 8);
  if (width < 0) throw new RangeError('negative count');
  if (width === 0 || data.length < 2) return Buffer.alloc(0);
  if (width > PDF_LIMITS.stream) throw tooLong();
  // A last row that is cut is filled with zeros; a tag with nothing after it is no row.
  const rows = Math.floor((data.length + width - 1) / (width + 1));
  const missing = rows * (width + 1) - data.length;
  const whole: Uint8Array = missing > 0 ? Buffer.concat([data, Buffer.alloc(missing)]) : data;
  // The loops below take a step for every row, however short it is.
  budget?.toil(rows * ROW);
  // Rows that all only add are blocks, each one number: faster than any loop over bytes.
  const tag = whole[0]!;
  const most = Math.max(1, Math.floor(Math.min(BLOCK, whole.length) / (width + 1)));
  let others = 0;
  let slow = 0;
  let runs = 0;
  let length = most;
  let last = -1;
  for (let row = 0; row < rows; row += 1) {
    const given = whole[row * (width + 1)]!;
    const kind = given > 4 ? 0 : given;
    if (given !== tag) others += 1;
    if (kind >= 3) slow += 1;
    if (kind !== last || length === most) {
      runs += 1;
      length = 0;
    }
    length += 1;
    last = kind;
  }
  // One row that is longer than a block would need masks of its length, one for each step.
  const mixed = others > 0 || (tag !== 1 && tag !== 2) || width > BLOCK;
  budget?.toil(runs * RUN + slow * width * SLOW + (mixed ? whole.length * MIXED : 0));
  if (mixed) return Buffer.from(pngRows(whole, rows, width, pixel));
  const tagged = new Rows(width + 1, most);
  const plain = new Rows(width, most + 1);
  const tags = pattern(`00${'ff'.repeat(width)}`, most);
  const out: Uint8Array[] = [];
  let above: Uint8Array = Buffer.alloc(width);
  for (let at = 0; at < rows; at += most) {
    const count = Math.min(most, rows - at);
    const part = toNumber(whole.subarray(at * (width + 1), (at + count) * (width + 1))) & tags;
    let block = fromNumber(tagged.narrow(part, count, 1), count * width);
    if (tag === 1) block = plain.sumAcross(block, pixel);
    else block = plain.sumDown(Buffer.concat([above, block])).subarray(width);
    out.push(block);
    above = block.subarray(block.length - width);
  }
  return Buffer.concat(out);
}

/** The whole rows of a TIFF predictor, byte by byte; what follows them stays as it is. */
function tiffRows(data: Uint8Array, width: number, pixel: number): Uint8Array {
  const out = new Uint8Array(data);
  for (let from = 0; from + width <= data.length; from += width) {
    for (let i = pixel; i < width; i += 1) out[from + i] = data[from + i]! + out[from + i - pixel]!;
  }
  return out;
}

export function tiffPredictor(
  data: Uint8Array,
  colors: number,
  bpc: number,
  columns: number,
  budget: PdfBudget | null = null,
): Uint8Array {
  if (bpc !== 8) return data;
  const width = columns * colors;
  if (width <= 0 || data.length < width) return data;
  if (colors < 0) throw new RangeError('negative count');
  if (width > BLOCK) {
    // As with the PNG predictor: one such row would need masks of its length, one for each step.
    budget?.toil(data.length * MIXED);
    return Buffer.from(tiffRows(data, width, colors));
  }
  const whole = data.length - (data.length % width);
  const count = Math.max(1, Math.floor(Math.min(BLOCK, whole) / width));
  const rows = new Rows(width, count);
  const out: Uint8Array[] = [];
  for (let at = 0; at < whole; at += count * width) {
    out.push(rows.sumAcross(data.subarray(at, Math.min(at + count * width, whole)), colors));
  }
  out.push(data.subarray(whole));
  return Buffer.concat(out);
}
