/**
 * A bzip2 decompressor for Node, without a dependency (#316, J105-PT46). Python keeps its own
 * `bz2`, so this is library emulation and is not compiled. It accepts and refuses what CPython's
 * `bz2` (libbz2 1.0.x) does: several streams one after another, block and stream CRCs, randomised
 * blocks, libbz2's own limits on the Huffman tables, and the two error sentences.
 */
import { PyBuiltinValueError } from './pyjson.js';

/** CPython's `OSError("Invalid data stream")`. */
export class Bz2DataError extends Error {
  constructor() {
    super('Invalid data stream');
    this.name = 'OSError';
  }
}

/** The output would pass the caller's cap; raised before the byte past it is stored. */
export class Bz2OutputLimit extends Error {
  constructor(readonly cap: number) {
    super(`bzip2 output is larger than ${cap} bytes`);
    this.name = 'Bz2OutputLimit';
  }
}

export interface Bz2Stream {
  /** The bytes of every block that was read whole. */
  data: Uint8Array;
  /** `BZ2Decompressor.eof`: false means the input ended before the end-of-stream marker. */
  eof: boolean;
  /** `BZ2Decompressor.unused_data`. */
  unused: Uint8Array;
}

/** The input ran out: not an error for one stream, `ValueError` for `bz2.decompress`. */
const TRUNCATED = Symbol('truncated');

/** libbz2's `BZ2_rNums`: the gaps between the flipped bytes of a randomised block. */
const RANDOM_GAPS: readonly number[] = [
  619, 720, 127, 481, 931, 816, 813, 233, 566, 247, 985, 724, 205, 454, 863, 491,
  741, 242, 949, 214, 733, 859, 335, 708, 621, 574, 73, 654, 730, 472, 419, 436,
  278, 496, 867, 210, 399, 680, 480, 51, 878, 465, 811, 169, 869, 675, 611, 697,
  867, 561, 862, 687, 507, 283, 482, 129, 807, 591, 733, 623, 150, 238, 59, 379,
  684, 877, 625, 169, 643, 105, 170, 607, 520, 932, 727, 476, 693, 425, 174, 647,
  73, 122, 335, 530, 442, 853, 695, 249, 445, 515, 909, 545, 703, 919, 874, 474,
  882, 500, 594, 612, 641, 801, 220, 162, 819, 984, 589, 513, 495, 799, 161, 604,
  958, 533, 221, 400, 386, 867, 600, 782, 382, 596, 414, 171, 516, 375, 682, 485,
  911, 276, 98, 553, 163, 354, 666, 933, 424, 341, 533, 870, 227, 730, 475, 186,
  263, 647, 537, 686, 600, 224, 469, 68, 770, 919, 190, 373, 294, 822, 808, 206,
  184, 943, 795, 384, 383, 461, 404, 758, 839, 887, 715, 67, 618, 276, 204, 918,
  873, 777, 604, 560, 951, 160, 578, 722, 79, 804, 96, 409, 713, 940, 652, 934,
  970, 447, 318, 353, 859, 672, 112, 785, 645, 863, 803, 350, 139, 93, 354, 99,
  820, 908, 609, 772, 154, 274, 580, 184, 79, 626, 630, 742, 653, 282, 762, 623,
  680, 81, 927, 626, 789, 125, 411, 521, 938, 300, 821, 78, 343, 175, 128, 250,
  170, 774, 972, 275, 999, 639, 495, 78, 352, 126, 857, 956, 358, 619, 580, 124,
  737, 594, 701, 612, 669, 112, 134, 694, 363, 992, 809, 743, 168, 974, 944, 375,
  748, 52, 600, 747, 642, 182, 862, 81, 344, 805, 988, 739, 511, 655, 814, 334,
  249, 515, 897, 955, 664, 981, 649, 113, 974, 459, 893, 228, 433, 837, 553, 268,
  926, 240, 102, 654, 459, 51, 686, 754, 806, 760, 493, 403, 415, 394, 687, 700,
  946, 670, 656, 610, 738, 392, 760, 799, 887, 653, 978, 321, 576, 617, 626, 502,
  894, 679, 243, 440, 680, 879, 194, 572, 640, 724, 926, 56, 204, 700, 707, 151,
  457, 449, 797, 195, 791, 558, 945, 679, 297, 59, 87, 824, 713, 663, 412, 693,
  342, 606, 134, 108, 571, 364, 631, 212, 174, 643, 304, 329, 343, 97, 430, 751,
  497, 314, 983, 374, 822, 928, 140, 206, 73, 263, 980, 736, 876, 478, 430, 305,
  170, 514, 364, 692, 829, 82, 855, 953, 676, 246, 369, 970, 294, 750, 807, 827,
  150, 790, 288, 923, 804, 378, 215, 828, 592, 281, 565, 555, 710, 82, 896, 831,
  547, 261, 524, 462, 293, 465, 502, 56, 661, 821, 976, 991, 658, 869, 905, 758,
  745, 193, 768, 550, 608, 933, 378, 286, 215, 979, 792, 961, 61, 688, 793, 644,
  986, 403, 106, 366, 905, 644, 372, 567, 466, 434, 645, 210, 389, 550, 919, 135,
  780, 773, 635, 389, 707, 100, 626, 958, 165, 504, 920, 176, 193, 713, 857, 265,
  203, 50, 668, 108, 645, 990, 626, 197, 510, 357, 358, 850, 858, 364, 936, 638,
];

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n << 24;
    for (let k = 0; k < 8; k += 1) c = c < 0 ? (c << 1) ^ 0x04c11db7 : c << 1;
    table[n] = c;
  }
  return table;
})();

const MAX_ALPHA = 258;
const MAX_CODE_LEN = 23;
const MAX_SELECTORS = 18002;

class Bits {
  pos = 0;
  private buf = 0;
  private live = 0;
  constructor(private readonly data: Uint8Array) {}

  /** `n` is at most 24. */
  get(n: number): number {
    while (this.live < n) {
      if (this.pos >= this.data.length) throw TRUNCATED;
      this.buf = (this.buf << 8) | (this.data[this.pos++] as number);
      this.live += 8;
    }
    this.live -= n;
    return (this.buf >>> this.live) & ((1 << n) - 1);
  }

  word(): number {
    const high = this.get(16);
    return ((high << 16) | this.get(16)) >>> 0;
  }
}

class Output {
  length = 0;
  buf = new Uint8Array(0);
  constructor(private readonly cap: number) {}

  /** Room for `n` more bytes, or `Bz2OutputLimit`. */
  reserve(n: number): void {
    const need = this.length + n;
    if (need > this.cap) throw new Bz2OutputLimit(this.cap);
    if (need <= this.buf.length) return;
    const grown = new Uint8Array(Math.min(this.cap, Math.max(need, this.buf.length * 2, 1 << 16)));
    grown.set(this.buf.subarray(0, this.length));
    this.buf = grown;
  }

  take(): Uint8Array {
    return this.buf.subarray(0, this.length);
  }
}

interface Table {
  limit: Int32Array;
  base: Int32Array;
  perm: Int32Array;
  minLen: number;
}

/** `BZ2_hbCreateDecodeTables`: like libbz2, an over- or under-full code is not refused here. */
function decodeTable(lengths: Uint8Array, alphaSize: number): Table {
  const limit = new Int32Array(MAX_CODE_LEN);
  const base = new Int32Array(MAX_CODE_LEN);
  const perm = new Int32Array(MAX_ALPHA);
  let minLen = 32;
  let maxLen = 0;
  for (let i = 0; i < alphaSize; i += 1) {
    const len = lengths[i] as number;
    if (len > maxLen) maxLen = len;
    if (len < minLen) minLen = len;
    base[len + 1]! += 1;
  }
  let pp = 0;
  for (let len = minLen; len <= maxLen; len += 1) {
    for (let i = 0; i < alphaSize; i += 1) if (lengths[i] === len) perm[pp++] = i;
  }
  for (let i = 1; i < MAX_CODE_LEN; i += 1) base[i]! += base[i - 1]!;
  let vec = 0;
  for (let i = minLen; i <= maxLen; i += 1) {
    vec += base[i + 1]! - base[i]!;
    limit[i] = vec - 1;
    vec <<= 1;
  }
  for (let i = minLen + 1; i <= maxLen; i += 1) base[i] = ((limit[i - 1]! + 1) << 1) - base[i]!;
  return { limit, base, perm, minLen };
}

/** One stream from `bits` (at a byte boundary) into `out`; returns at its end-of-stream marker. */
function readStream(bits: Bits, out: Output, work: { tt: Uint32Array }): void {
  for (const magic of [0x42, 0x5a, 0x68]) if (bits.get(8) !== magic) throw new Bz2DataError();
  const level = bits.get(8) - 0x30;
  if (level < 1 || level > 9) throw new Bz2DataError();
  let combined = 0;
  for (;;) {
    const first = bits.get(8);
    const end = first === 0x17;
    if (!end && first !== 0x31) throw new Bz2DataError();
    for (const magic of end ? [0x72, 0x45, 0x38, 0x50, 0x90] : [0x41, 0x59, 0x26, 0x53, 0x59]) {
      if (bits.get(8) !== magic) throw new Bz2DataError();
    }
    if (end) {
      if (bits.word() !== combined) throw new Bz2DataError();
      return;
    }
    const stored = bits.word();
    readBlock(bits, out, work, level * 100000, stored);
    combined = (((combined << 1) | (combined >>> 31)) ^ stored) >>> 0;
  }
}

function readBlock(bits: Bits, out: Output, work: { tt: Uint32Array }, blockMax: number, stored: number): void {
  const randomised = bits.get(1);
  const origPtr = bits.get(24);
  if (origPtr > 10 + blockMax) throw new Bz2DataError();

  const used16 = bits.get(16);
  const seqToUnseq = new Uint8Array(256);
  let inUse = 0;
  for (let i = 0; i < 16; i += 1) {
    if (!(used16 & (0x8000 >> i))) continue;
    const row = bits.get(16);
    for (let j = 0; j < 16; j += 1) if (row & (0x8000 >> j)) seqToUnseq[inUse++] = i * 16 + j;
  }
  if (inUse === 0) throw new Bz2DataError();
  const alphaSize = inUse + 2;

  const groups = bits.get(3);
  if (groups < 2 || groups > 6) throw new Bz2DataError();
  const declared = bits.get(15);
  if (declared < 1) throw new Bz2DataError();
  const selectors = new Uint8Array(Math.min(declared, MAX_SELECTORS));
  const order = [0, 1, 2, 3, 4, 5];
  for (let i = 0; i < declared; i += 1) {
    let j = 0;
    while (bits.get(1)) {
      j += 1;
      if (j >= groups) throw new Bz2DataError();
    }
    if (i >= selectors.length) continue;
    const table = order[j] as number;
    for (; j > 0; j -= 1) order[j] = order[j - 1] as number;
    order[0] = table;
    selectors[i] = table;
  }

  const tables: Table[] = [];
  const lengths = new Uint8Array(alphaSize);
  for (let t = 0; t < groups; t += 1) {
    let len = bits.get(5);
    for (let i = 0; i < alphaSize; i += 1) {
      for (;;) {
        if (len < 1 || len > 20) throw new Bz2DataError();
        if (!bits.get(1)) break;
        len += bits.get(1) ? -1 : 1;
      }
      lengths[i] = len;
    }
    tables.push(decodeTable(lengths, alphaSize));
  }

  let group = -1;
  let left = 0;
  let table = tables[0] as Table;
  const symbol = (): number => {
    if (left === 0) {
      group += 1;
      if (group >= selectors.length) throw new Bz2DataError();
      left = 50;
      table = tables[selectors[group] as number] as Table;
    }
    left -= 1;
    let n = table.minLen;
    let code = bits.get(n);
    for (;;) {
      if (n > 20) throw new Bz2DataError();
      if (code <= (table.limit[n] as number)) break;
      n += 1;
      code = (code << 1) | bits.get(1);
    }
    const at = code - (table.base[n] as number);
    if (at < 0 || at >= MAX_ALPHA) throw new Bz2DataError();
    return table.perm[at] as number;
  };

  if (work.tt.length < blockMax) work.tt = new Uint32Array(blockMax);
  const tt = work.tt;
  const counts = new Int32Array(256);
  const mtf = new Uint8Array(256);
  for (let i = 0; i < 256; i += 1) mtf[i] = i;
  const eob = inUse + 1;
  let count = 0;
  let next = symbol();
  while (next !== eob) {
    if (next <= 1) {
      let run = 0;
      let weight = 1;
      do {
        if (weight >= 2 * 1024 * 1024) throw new Bz2DataError();
        run += (next + 1) * weight;
        weight *= 2;
        next = symbol();
      } while (next <= 1);
      const byte = seqToUnseq[mtf[0] as number] as number;
      if (run > blockMax - count) throw new Bz2DataError();
      counts[byte]! += run;
      tt.fill(byte, count, count + run);
      count += run;
      continue;
    }
    if (count >= blockMax) throw new Bz2DataError();
    let n = next - 1;
    const value = mtf[n] as number;
    for (; n > 0; n -= 1) mtf[n] = mtf[n - 1] as number;
    mtf[0] = value;
    const byte = seqToUnseq[value] as number;
    counts[byte]! += 1;
    tt[count++] = byte;
    next = symbol();
  }
  if (origPtr >= count) throw new Bz2DataError();

  let sum = 0;
  for (let i = 0; i < 256; i += 1) {
    const n = counts[i] as number;
    counts[i] = sum;
    sum += n;
  }
  for (let i = 0; i < count; i += 1) {
    const byte = (tt[i] as number) & 0xff;
    const at = counts[byte]!++;
    tt[at] = ((tt[at] as number) | (i << 8)) >>> 0;
  }

  // The inverse transform and the first run-length coding: four equal bytes, then a repeat count.
  let pointer = (tt[origPtr] as number) >>> 8;
  let read = 0;
  let gap = 0;
  let toGo = 0;
  const byte = (): number => {
    const entry = tt[pointer] as number;
    pointer = entry >>> 8;
    read += 1;
    if (!randomised) return entry & 0xff;
    if (toGo === 0) {
      toGo = RANDOM_GAPS[gap] as number;
      gap = (gap + 1) % RANDOM_GAPS.length;
    }
    toGo -= 1;
    return (entry & 0xff) ^ (toGo === 1 ? 1 : 0);
  };

  const start = out.length;
  const emit = (value: number, times: number): void => {
    out.reserve(times);
    const buf = out.buf;
    for (let i = 0; i < times; i += 1) buf[out.length++] = value;
  };
  // `previous` is read ahead: `read` reaching `count + 1` means it was the byte past the block.
  let previous = byte();
  while (read !== count + 1) {
    if (read > count + 1) throw new Bz2DataError();
    const value = previous;
    let repeat = 1;
    let following = -1;
    while (repeat < 4) {
      following = byte();
      if (read === count + 1 || following !== value) break;
      repeat += 1;
    }
    if (repeat < 4) {
      emit(value, repeat);
      previous = following;
      continue;
    }
    const extra = byte();
    emit(value, extra + 4);
    previous = byte();
  }

  let crc = -1;
  const buf = out.buf;
  for (let i = start; i < out.length; i += 1) crc = (CRC_TABLE[(crc >>> 24) ^ (buf[i] as number)] as number) ^ (crc << 8);
  if (~crc >>> 0 !== stored) throw new Bz2DataError();
}

/** `BZ2Decompressor().decompress(data)`: the first stream only, as `zipfile` reads a member. */
export function bz2DecompressStream(data: Uint8Array, cap = Infinity): Bz2Stream {
  const bits = new Bits(data);
  const out = new Output(cap);
  try {
    readStream(bits, out, { tt: new Uint32Array(0) });
  } catch (error) {
    if (error !== TRUNCATED) throw error;
    return { data: out.take(), eof: false, unused: new Uint8Array(0) };
  }
  return { data: out.take(), eof: true, unused: data.subarray(bits.pos) };
}

/**
 * `bz2.decompress(data)`: every stream in turn. Bytes after a whole stream that are not bzip2 are
 * ignored; a stream that stops early is a `ValueError`. `cap` bounds the output of all of them.
 */
export function bz2Decompress(data: Uint8Array, cap = Infinity): Uint8Array {
  const out = new Output(cap);
  const work = { tt: new Uint32Array(0) };
  let at = 0;
  while (at < data.length) {
    const bits = new Bits(data.subarray(at));
    const before = out.length;
    try {
      readStream(bits, out, work);
    } catch (error) {
      if (error === TRUNCATED) {
        throw new PyBuiltinValueError('Compressed data ended before the end-of-stream marker was reached');
      }
      if (!(error instanceof Bz2DataError) || at === 0) throw error;
      out.length = before;
      break;
    }
    at += bits.pos;
  }
  return out.take();
}
