// CPython 3.12's `johab`, `cp950` and four JIS X 0213 byte codecs for Node only: not compiled by
// crabpot, Python has its own (#316 J105-PT51). A port of `_codecs_kr.c`, `_codecs_tw.c` and
// `_codecs_jp.c` over the tables `cjkseams.ts` carries; suite `charsets` compares it with CPython.

import { decodeCjk, jisX0213 } from './cjkseams.js';

export const BYTE_CODECS: ReadonlySet<string> = new Set([
  'johab', 'cp950', 'euc_jis_2004', 'euc_jisx0213', 'shift_jis_2004', 'shift_jisx0213',
]);

/** A pair that is one U+FFFD and is taken whole, not only its first byte. */
const SKIP = '\ufffd';

/** What the bytes at `i` read and how many they are; `null` where the input ends inside them. */
type Step = (buf: Uint8Array, i: number) => [string | undefined, number] | null;

const PAIR = new Uint8Array(2);
const TRIPLE = new Uint8Array([0x8f, 0, 0]);

/** One character of a codec `cjkseams.ts` carries, else `undefined`. */
function one(buf: Uint8Array, codec: string): string | undefined {
  const text = decodeCjk(buf, codec);
  return text.length === 1 && text !== '\ufffd' ? text : undefined;
}

function pair(codec: string, c1: number, c2: number): string | undefined {
  PAIR[0] = c1;
  PAIR[1] = c2;
  return one(PAIR, codec);
}

// ------------------------------------------------------------------ johab

/** The compatibility jamo of each initial, above U+3100. */
const INITIAL_JAMO = [
  0x31, 0x32, 0x34, 0x37, 0x38, 0x39, 0x41, 0x42, 0x43, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x4b, 0x4c, 0x4d, 0x4e,
];
/** And of each final, 1..27. */
const FINAL_JAMO = [
  0x31, 0x32, 0x33, 0x34, 0x35, 0x36, 0x37, 0x39, 0x3a, 0x3b, 0x3c, 0x3d, 0x3e, 0x3f, 0x40, 0x41, 0x42, 0x44, 0x45,
  0x46, 0x47, 0x48, 0x4a, 0x4b, 0x4c, 0x4d, 0x4e,
];

const FILL = -1;
const NONE = -2;

/** A hangul syllable or a lone jamo out of johab's three five-bit fields. */
function hangul(c: number, c2: number): string | undefined {
  const x = (c >> 2) & 0x1f;
  const y = ((c << 3) | (c2 >> 5)) & 0x1f;
  const z = c2 & 0x1f;
  const cho = x === 1 ? FILL : x >= 2 && x <= 20 ? x - 2 : NONE;
  const jung = y === 2 ? FILL : (y & 7) >= 2 && y >= 3 && y <= 29 ? y - 3 - 2 * (y >> 3) : NONE;
  const jong = z === 1 ? FILL : z >= 2 && z <= 17 ? z - 1 : z >= 19 && z <= 29 ? z - 2 : NONE;
  if (cho === NONE || jung === NONE || jong === NONE) return undefined;
  let code: number;
  if (cho === FILL) {
    if (jung === FILL) code = jong === FILL ? 0x3000 : 0x3100 + (FINAL_JAMO[jong - 1] as number);
    else if (jong === FILL) code = 0x314f + jung;
    else return undefined;
  } else if (jung === FILL) {
    if (jong !== FILL) return undefined;
    code = 0x3100 + (INITIAL_JAMO[cho] as number);
  } else code = 0xac00 + cho * 588 + jung * 28 + (jong === FILL ? 0 : jong);
  return String.fromCharCode(code);
}

const johab: Step = (buf, i) => {
  if (i + 2 > buf.length) return null;
  const c = buf[i] as number;
  const c2 = buf[i + 1] as number;
  if (c < 0xd8) return [hangul(c, c2), 2];
  // KS X 1001 but for its hangul, two rows of it to a lead byte.
  if (c === 0xdf || c > 0xf9 || c2 < 0x31 || (c2 >= 0x80 && c2 < 0x91) || (c2 & 0x7f) === 0x7f || (c === 0xda && c2 >= 0xa1 && c2 <= 0xd3)) {
    return [undefined, 2];
  }
  // Alone in KS X 1001 this is the filler; `euc_kr` takes it for the start of its make-up.
  if (c === 0xda && c2 === 0xd4) return ['\u3164', 2];
  const half = c2 < 0x91 ? c2 - 0x31 : c2 - 0x43;
  const row = (c < 0xe0 ? 2 * (c - 0xd9) : 2 * c - 0x197) + (half < 0x5e ? 0 : 1);
  return [pair('euc_kr', (row + 0x21) | 0x80, ((half % 0x5e) + 0x21) | 0x80), 2];
};

// ------------------------------------------------------------------ cp950

/** Where cp950 reads other than big5: a first byte pair, and the characters from it on. */
const CP950_RUNS: ReadonlyArray<[number, string]> = [[0xa145, '\u2027'], [0xa14e, '\ufe51'], [0xa1c2, '\u00af'], [0xa1e3, '\uff5e'], [0xa1f2, '\u2295'], [0xa1f3, '\u2299'], [0xa241, '\u2215'], [0xa242, '\ufe68'], [0xa244, '\uffe5'], [0xa246, '\uffe0\uffe1'], [0xa3e1, '\u20ac'], [0xf9d6, '\u7881'], [0xf9d7, '\u92b9'], [0xf9d8, '\u88cf'], [0xf9d9, '\u58bb'], [0xf9da, '\u6052'], [0xf9db, '\u7ca7'], [0xf9dc, '\u5afa'], [0xf9dd, '\u2554'], [0xf9de, '\u2566'], [0xf9df, '\u2557'], [0xf9e0, '\u2560'], [0xf9e1, '\u256c'], [0xf9e2, '\u2563'], [0xf9e3, '\u255a'], [0xf9e4, '\u2569'], [0xf9e5, '\u255d'], [0xf9e6, '\u2552'], [0xf9e7, '\u2564'], [0xf9e8, '\u2555'], [0xf9e9, '\u255e'], [0xf9ea, '\u256a'], [0xf9eb, '\u2561'], [0xf9ec, '\u2558'], [0xf9ed, '\u2567'], [0xf9ee, '\u255b'], [0xf9ef, '\u2553'], [0xf9f0, '\u2565'], [0xf9f1, '\u2556'], [0xf9f2, '\u255f'], [0xf9f3, '\u256b'], [0xf9f4, '\u2562'], [0xf9f5, '\u2559'], [0xf9f6, '\u2568'], [0xf9f7, '\u255c'], [0xf9f8, '\u2551'], [0xf9f9, '\u2550'], [0xf9fa, '\u256d\u256e'], [0xf9fc, '\u2570'], [0xf9fd, '\u256f'], [0xf9fe, '\u2593']];

let cp950Table: Map<number, string> | undefined;

const cp950: Step = (buf, i) => {
  if (i + 2 > buf.length) return null;
  if (cp950Table === undefined) {
    cp950Table = new Map();
    for (const [key, text] of CP950_RUNS) for (let n = 0; n < text.length; n += 1) cp950Table.set(key + n, text[n] as string);
  }
  const c = buf[i] as number;
  const c2 = buf[i + 1] as number;
  const key = (c << 8) | c2;
  let text = cp950Table.get(key);
  if (text === undefined) {
    text = pair('big5', c, c2);
    // Kept: a page of Chinese asks for the same few thousand characters over and over.
    if (text !== undefined) cp950Table.set(key, text);
  }
  return [text, 2];
};

// ------------------------------------------------------------------ JIS X 0213

type Year = 2000 | 2004;

/** Plane 1 or 2 at the 7-bit pair; plane 2 also reads JIS X 0212, as CPython does. */
function jis(plane: 1 | 2, year: Year, c1: number, c2: number): string | undefined {
  if (c1 < 0x21 || c1 > 0x7e || c2 < 0x21 || c2 > 0x7e) return undefined;
  const text = jisX0213(plane, year).get(((c1 << 8) | c2) | 0x8080);
  if (text !== undefined || plane === 1) return text;
  TRIPLE[1] = c1 | 0x80;
  TRIPLE[2] = c2 | 0x80;
  return one(TRIPLE, 'euc_jp');
}

/**
 * A plane 1 pair as the byte codecs read it, which differs from the ISO-2022 reading in a few
 * places. The codes 2004 added are one U+FFFD for both bytes under the 2000 codecs.
 */
function plane1(year: Year, c1: number, c2: number): string | undefined {
  const key = (c1 << 8) | c2;
  const text = jis(1, year, c1, c2);
  if (text === undefined && year === 2000 && jis(1, 2004, c1, c2) !== undefined) return SKIP;
  return text;
}

/** The 2000 byte codecs read plane 2's 0x7D3B one code point off what the 2004 ones do. */
function plane2(year: Year, c1: number, c2: number): string | undefined {
  return year === 2000 && c1 === 0x7d && c2 === 0x3b ? '\u9b1d' : jis(2, year, c1, c2);
}

function eucJis(year: Year): Step {
  return (buf, i) => {
    const c = buf[i] as number;
    const size = c === 0x8f ? 3 : 2;
    if (i + size > buf.length) return null;
    const c2 = buf[i + 1] as number;
    if (c === 0x8e) return [c2 >= 0xa1 && c2 <= 0xdf ? String.fromCharCode(0xfec0 + c2) : undefined, 2];
    if (c === 0x8f) return [plane2(year, c2 ^ 0x80, (buf[i + 2] as number) ^ 0x80), 3];
    // 0xA2B2 is the fullwidth tilde to EUC-JIS, the ASCII one to Shift_JIS.
    return [c === 0xa2 && c2 === 0xb2 ? '\uff5e' : plane1(year, c ^ 0x80, c2 ^ 0x80), 2];
  };
}

/** The plane 2 rows behind the lead bytes 0xF0..0xF4; from 0xF5 on they run from 79. */
const SJIS_ROWS = [1, 8, 3, 4, 5, 12, 13, 14, 15, 78];

function shiftJis(year: Year): Step {
  return (buf, i) => {
    const c = buf[i] as number;
    if (c >= 0xa1 && c <= 0xdf) return [String.fromCharCode(0xfec0 + c), 1];
    if (!((c >= 0x81 && c <= 0x9f) || (c >= 0xe0 && c <= 0xfc))) return [undefined, 1];
    if (i + 2 > buf.length) return null;
    let c2 = buf[i + 1] as number;
    if (c2 < 0x40 || c2 === 0x7f || c2 > 0xfc) return [undefined, 2];
    c2 -= c2 < 0x80 ? 0x40 : 0x41;
    const half = 2 * (c < 0xe0 ? c - 0x81 : c - 0xc1) + (c2 < 0x5e ? 0 : 1);
    const cell = (c2 % 0x5e) + 0x21;
    if (half < 0x5e) {
      // 0x815F and 0x81B0 are the ASCII backslash and tilde to Shift_JIS; EUC-JIS reads the wide ones.
      if (half === 1 && cell === 0x32) return ['~', 2];
      return [half === 0 && cell === 0x40 ? '\\' : plane1(year, half + 0x21, cell), 2];
    }
    const k = half - 0x5e;
    return [plane2(year, (k < 10 ? (SJIS_ROWS[k] as number) : k + 69) + 0x20, cell), 2];
  };
}

const STEPS: Readonly<Record<string, Step>> = {
  johab,
  cp950,
  euc_jis_2004: eucJis(2004),
  euc_jisx0213: eucJis(2000),
  shift_jis_2004: shiftJis(2004),
  shift_jisx0213: shiftJis(2000),
};

/**
 * `bytes(buf).decode(codec, 'replace')`, with `decodeCjk`'s rule: a sequence cut by the end of
 * the input is one U+FFFD for all that is left; one that maps to nothing is one U+FFFD for its
 * first byte, and the decode resumes at the next; with `miss`, both are what it answers.
 */
export function decodeByteCodec(buf: Uint8Array, codec: string, miss?: (at: number) => [string, number]): string {
  const step = STEPS[codec] as Step;
  const sjis = codec.startsWith('shift_');
  // One buffer, as in `decodeCjk`: no sequence is more UTF-16 units than bytes.
  const units = new Uint16Array(buf.length);
  let size16 = 0;
  const done = (): string => Buffer.from(units.buffer, 0, size16 * 2).toString('utf16le');
  let i = 0;
  while (i < buf.length) {
    const c = buf[i] as number;
    if (c < 0x80) {
      units[size16++] = sjis && c === 0x5c ? 0xa5 : sjis && c === 0x7e ? 0x203e : c;
      i += 1;
      continue;
    }
    const read = step(buf, i);
    if (read === null && miss === undefined) {
      units[size16++] = 0xfffd;
      return done();
    }
    let [text, size] = read ?? [undefined, 0];
    if (text === undefined) [text, size] = miss === undefined ? ['\ufffd', 1] : miss(i);
    for (let k = 0; k < text.length; k += 1) units[size16++] = text.charCodeAt(k);
    i += size;
  }
  return done();
}
