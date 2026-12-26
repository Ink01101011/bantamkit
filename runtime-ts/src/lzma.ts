/**
 * An LZMA1 decoder for Node, without a dependency (#316, J105-PT47), and the header of a zip member
 * of method 14. Python keeps its own `lzma`, so this is library emulation and is not compiled. It
 * accepts and refuses what CPython's `lzma` (liblzma, `FORMAT_RAW`) and `zipfile` do, with the same
 * two error sentences; input that ends early is not an error there, and is not one here.
 */

/** CPython's `lzma.LZMAError`. */
export class LzmaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LZMAError';
  }
}

export interface LzmaOutput {
  /** What was decoded, at most `cap` bytes. */
  data: Uint8Array;
  /** `LZMADecompressor.eof`: the end marker was read. False for a member of known size without one. */
  eof: boolean;
  /** The stream holds more than `cap` bytes; `data` is its first `cap`. */
  capped: boolean;
}

/**
 * How far past `cap` the decoder still looks. The end marker, or a damaged one, stands behind the
 * last byte the caller wants, and CPython refuses the damaged one although every byte was there.
 */
const RUN_ON = 1 << 16;

const MIN_DICT = 4096;
const TOP = 2 ** 24;
const NUM_STATES = 12;

/** Where each table of probabilities starts in the one array. */
const IS_MATCH = 0;
const IS_REP = IS_MATCH + (NUM_STATES << 4);
const IS_REP_G0 = IS_REP + NUM_STATES;
const IS_REP_G1 = IS_REP_G0 + NUM_STATES;
const IS_REP_G2 = IS_REP_G1 + NUM_STATES;
const IS_REP0_LONG = IS_REP_G2 + NUM_STATES;
const POS_SLOT = IS_REP0_LONG + (NUM_STATES << 4);
const POS_SPECIAL = POS_SLOT + (4 << 6);
const ALIGN = POS_SPECIAL + 115;
const MATCH_LEN = ALIGN + 16;
/** A length coder: choice, choice2, low[16][8], mid[16][8], high[256]. */
const LEN_LOW = 2;
const LEN_MID = LEN_LOW + (16 << 3);
const LEN_HIGH = LEN_MID + (16 << 3);
const LEN_SIZE = LEN_HIGH + 256;
const REP_LEN = MATCH_LEN + LEN_SIZE;
const LITERAL = REP_LEN + LEN_SIZE;

/** The range decoder. Past the end of the input it reads zeros and sets `short`. */
class RangeDecoder {
  /** The input ended inside the current symbol, which therefore does not count. */
  short = false;
  code = 0;
  private range = 0xffffffff;
  private pos: number;

  constructor(
    private readonly input: Uint8Array,
    private readonly probs: Uint16Array,
  ) {
    // liblzma looks at each of the five bytes as it comes: the first must be 0.
    if (input.length > 0 && input[0] !== 0) throw new LzmaError('Corrupt input data');
    this.short = input.length < 5;
    for (let i = 1; i < 5; i += 1) this.code = ((this.code << 8) | (input[i] ?? 0)) >>> 0;
    this.pos = 5;
  }

  normalize(): void {
    if (this.range < TOP) {
      this.range = (this.range << 8) >>> 0;
      let byte = 0;
      if (this.pos < this.input.length) byte = this.input[this.pos++] as number;
      else this.short = true;
      this.code = ((this.code << 8) | byte) >>> 0;
    }
  }

  bit(at: number): number {
    this.normalize();
    const prob = this.probs[at] as number;
    const bound = (this.range >>> 11) * prob;
    if (this.code < bound) {
      this.range = bound;
      this.probs[at] = prob + ((2048 - prob) >>> 5);
      return 0;
    }
    this.range -= bound;
    this.code -= bound;
    this.probs[at] = prob - (prob >>> 5);
    return 1;
  }

  /** `count` bits, high first, from a tree of probabilities. */
  tree(at: number, count: number): number {
    let node = 1;
    for (let i = 0; i < count; i += 1) node = (node << 1) | this.bit(at + node);
    return node - (1 << count);
  }

  /** `count` bits, low first, from a tree of probabilities. */
  reverseTree(at: number, count: number): number {
    let node = 1;
    let value = 0;
    for (let i = 0; i < count; i += 1) {
      const bit = this.bit(at + node);
      node = (node << 1) | bit;
      value |= bit << i;
    }
    return value;
  }

  /** `count` bits of even chance, high first. */
  direct(count: number): number {
    let value = 0;
    for (let i = 0; i < count; i += 1) {
      this.normalize();
      this.range >>>= 1;
      const bit = this.code >= this.range ? 1 : 0;
      if (bit) this.code -= this.range;
      value = (value << 1) | bit;
    }
    return value;
  }

  length(at: number, posState: number): number {
    if (!this.bit(at)) return 2 + this.tree(at + LEN_LOW + (posState << 3), 3);
    if (!this.bit(at + 1)) return 10 + this.tree(at + LEN_MID + (posState << 3), 3);
    return 18 + this.tree(at + LEN_HIGH, 8);
  }

  /** The distance of a match, less one; 0xffffffff is the end marker. */
  distance(length: number): number {
    const slot = this.tree(POS_SLOT + (Math.min(length - 2, 3) << 6), 6);
    if (slot < 4) return slot;
    const count = (slot >> 1) - 1;
    const base = ((2 | (slot & 1)) << count) >>> 0;
    if (slot < 14) return base + this.reverseTree(POS_SPECIAL + base - slot, count);
    const middle = this.direct(count - 4) * 16;
    return base + middle + this.reverseTree(ALIGN, 4);
  }
}

/**
 * `LZMADecompressor(FORMAT_RAW, filters=[_decode_filter_properties(FILTER_LZMA1, props)])` over the
 * whole of `input`. The output is its own dictionary, so the size `props` declares is only a limit
 * on distances and is never allocated. `cap` bounds `data`; the decoder stops soon after it.
 */
export function lzmaDecompress(input: Uint8Array, props: Uint8Array, cap = Infinity): LzmaOutput {
  const packed = props[0] as number;
  const lc = packed % 9;
  const lp = Math.floor(packed / 9) % 5;
  if (props.length !== 5 || packed >= 225 || lc + lp > 4) {
    throw new LzmaError('Invalid or unsupported options');
  }
  const pbMask = (1 << Math.floor(packed / 45)) - 1;
  const lpMask = (1 << lp) - 1;
  const declared = (props[1] as number) + (props[2] as number) * 2 ** 8 + (props[3] as number) * 2 ** 16 + (props[4] as number) * 2 ** 24;
  // liblzma rounds the dictionary up to a multiple of 16.
  const dictSize = Math.ceil(Math.max(declared, MIN_DICT) / 16) * 16;

  const probs = new Uint16Array(LITERAL + (0x300 << (lc + lp))).fill(1024);
  const rc = new RangeDecoder(input, probs);
  const limit = cap + RUN_ON;
  let out = new Uint8Array(Math.min(limit, Math.max(1 << 12, input.length * 4)));
  let n = 0;
  let state = 0;
  let rep0 = 0;
  let rep1 = 0;
  let rep2 = 0;
  let rep3 = 0;
  let eof = false;

  while (!rc.short && n < limit) {
    if (n + 273 > out.length && out.length < limit) {
      const grown = new Uint8Array(Math.min(limit, out.length * 2));
      grown.set(out);
      out = grown;
    }
    const posState = n & pbMask;
    if (!rc.bit(IS_MATCH + (state << 4) + posState)) {
      const before = n > 0 ? (out[n - 1] as number) : 0;
      const at = LITERAL + 0x300 * (((n & lpMask) << lc) + (before >> (8 - lc)));
      let symbol = 1;
      if (state >= 7) {
        let match = out[n - rep0 - 1] as number;
        while (symbol < 0x100) {
          const matchBit = (match >> 7) & 1;
          match <<= 1;
          const bit = rc.bit(at + ((1 + matchBit) << 8) + symbol);
          symbol = (symbol << 1) | bit;
          if (matchBit !== bit) break;
        }
      }
      while (symbol < 0x100) symbol = (symbol << 1) | rc.bit(at + symbol);
      if (rc.short) break;
      out[n++] = symbol;
      state = state < 4 ? 0 : state < 10 ? state - 3 : state - 6;
      continue;
    }

    let length: number;
    if (!rc.bit(IS_REP + state)) {
      length = rc.length(MATCH_LEN, posState);
      const distance = rc.distance(length);
      if (rc.short) break;
      if (distance === 0xffffffff) {
        rc.normalize();
        if (rc.short) break;
        if (rc.code !== 0) throw new LzmaError('Corrupt input data');
        eof = true;
        break;
      }
      if (distance >= Math.min(n, dictSize)) throw new LzmaError('Corrupt input data');
      rep3 = rep2;
      rep2 = rep1;
      rep1 = rep0;
      rep0 = distance;
      state = state < 7 ? 7 : 10;
    } else {
      if (rc.short) break;
      if (n === 0) throw new LzmaError('Corrupt input data');
      let short = false;
      if (!rc.bit(IS_REP_G0 + state)) {
        short = !rc.bit(IS_REP0_LONG + (state << 4) + posState);
      } else {
        let distance = rep1;
        if (rc.bit(IS_REP_G1 + state)) {
          distance = rep2;
          if (rc.bit(IS_REP_G2 + state)) {
            distance = rep3;
            rep3 = rep2;
          }
          rep2 = rep1;
        }
        rep1 = rep0;
        rep0 = distance;
      }
      length = short ? 1 : rc.length(REP_LEN, posState);
      if (rc.short) break;
      state = short ? (state < 7 ? 9 : 11) : state < 7 ? 8 : 11;
    }
    const end = Math.min(n + length, limit);
    for (let from = n - rep0 - 1; n < end; ) out[n++] = out[from++] as number;
  }
  return { data: out.subarray(0, Math.min(n, cap)), eof, capped: n > cap };
}

export interface LzmaZipHeader {
  /** The version of the LZMA SDK that wrote the member, major then minor; `zipfile` ignores it. */
  version: [number, number];
  /** The LZMA properties: lc/lp/pb in one byte, the dictionary size in four. */
  props: Uint8Array;
  /** Where the LZMA data starts. */
  dataAt: number;
}

/** What stands before the data of a method 14 member, or `null` where the input ends before the data. */
export function lzmaZipHeader(raw: Uint8Array): LzmaZipHeader | null {
  if (raw.length <= 4) return null;
  const dataAt = 4 + (raw[2] as number) + (raw[3] as number) * 256;
  if (raw.length <= dataAt) return null;
  return { version: [raw[0] as number, raw[1] as number], props: raw.subarray(4, dataAt), dataAt };
}

/**
 * The content of a method 14 zip member as `zipfile.ZipExtFile` makes it, `cap` being the size the
 * directory declares. The end marker is optional (`zipfile` does not look at flag bit 1). A member
 * cut short gives the bytes before the cut, and `zipfile` then refuses it by its CRC: the caller does.
 */
export function lzmaZipMember(raw: Uint8Array, cap = Infinity): LzmaOutput {
  const header = lzmaZipHeader(raw);
  if (!header) return { data: new Uint8Array(0), eof: false, capped: false };
  return lzmaDecompress(raw.subarray(header.dataAt), header.props, cap);
}
