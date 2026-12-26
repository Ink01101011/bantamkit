// CPython 3.12's stateful decoders (`utf_7`, `hz`, `iso2022_*`) for Node only: not compiled by
// crabpot, Python has its own codecs (#316 J105-PT49). A port of `unicodeobject.c`,
// `_codecs_cn.c` and `_codecs_iso2022.c`; suite `charsets` compares it with CPython.

import { SINGLE_BYTE_TABLES } from './charsets.js';
import { decodeCjk, jisX0213 } from './cjkseams.js';

/** Told of each error `errors="replace"` answered: what strict would raise for the first. */
export type OnDecodeError = (start: number, end: number, reason: string) => void;

const ILLEGAL = 'illegal multibyte sequence';
const INCOMPLETE = 'incomplete multibyte sequence';

// ------------------------------------------------------------------ the character sets

const PAIR = new Uint8Array(2);
const TRIPLE = new Uint8Array([0x8f, 0, 0]);

/** A 7-bit pair in a set the two-byte codecs carry, else `undefined`. */
function fromCjk(buf: Uint8Array, codec: string): string | undefined {
  const text = decodeCjk(buf, codec);
  return text.length === 1 && text !== '\ufffd' ? text : undefined;
}

function pair(codec: string, c1: number, c2: number): string | undefined {
  PAIR[0] = c1 | 0x80;
  PAIR[1] = c2 | 0x80;
  return fromCjk(PAIR, codec);
}

/** What the designation `mark` reads at `c1 c2` (both 0x21..0x7E); `year` is JIS X 0213's. */
function doubleByte(mark: string, year: 2000 | 2004, c1: number, c2: number): string | undefined {
  if (c1 < 0x21 || c1 > 0x7e || c2 < 0x21 || c2 > 0x7e) return undefined;
  switch (mark) {
    case '$@': // JIS X 0208:1978, read with the 1983 table
    case '$B':
      return pair('euc_jp', c1, c2);
    case '$D':
      TRIPLE[1] = c1 | 0x80;
      TRIPLE[2] = c2 | 0x80;
      return fromCjk(TRIPLE, 'euc_jp');
    case '$A':
      return pair('gb2312', c1, c2);
    case '$C': // A4 D4 starts EUC-KR's make-up sequence; alone in KS X 1001 it is the filler
      return c1 === 0x24 && c2 === 0x54 ? '\u3164' : pair('euc_kr', c1, c2);
    case '$P':
      return jisX0213(2, year).get(((c1 << 8) | c2) | 0x8080);
    default: // '$O', '$Q'
      return jisX0213(1, year).get(((c1 << 8) | c2) | 0x8080);
  }
}

/** The single shift `ESC N c` under the G2 designation `g2`. */
function singleShift(g2: string, c: number): string | undefined {
  if (g2 === 'B') return c < 0x80 ? String.fromCharCode(c) : undefined;
  if (g2 === 'A') return c < 0x80 ? String.fromCharCode(c + 0x80) : undefined;
  if (g2 === 'F') {
    const byte = c ^ 0x80;
    if (byte < 0xa0) return String.fromCharCode(byte);
    // CPython's cjkcodecs table is the 1987 standard: no euro, drachma or ypogegrammi.
    if (byte === 0xa4 || byte === 0xa5 || byte === 0xaa) return undefined;
    const text = (SINGLE_BYTE_TABLES['iso8859_7'] as { high: string }).high[byte - 0x80] as string;
    return text === '\ufffd' ? undefined : text;
  }
  // CPython: `ESC . J` is taken and the single shift after it raises, whatever `errors` says.
  const error = new Error('internal codec error');
  error.name = 'RuntimeError';
  throw error;
}

// ------------------------------------------------------------------ ISO-2022

interface Iso2022 {
  /** Codes `SI` / `SO` shift (`iso2022_kr`); the others pass the two bytes through. */
  shifts: boolean;
  jp: boolean;
  g2: boolean;
  year: 2000 | 2004;
  /** The designations taken beside ASCII (`B`); a `$` marks a two-byte set. */
  sets: ReadonlySet<string>;
}

function config(sets: string, extra: Partial<Iso2022> = {}): Iso2022 {
  return { shifts: false, jp: true, g2: false, year: 2004, sets: new Set(sets.split(' ')), ...extra };
}

const ISO2022: ReadonlyMap<string, Iso2022> = new Map([
  ['iso2022_kr', config('$C', { shifts: true, jp: false })],
  ['iso2022_jp', config('$B J $@')],
  ['iso2022_jp_1', config('$B $D J $@')],
  ['iso2022_jp_2', config('$B $D $C $A J $@ A F', { g2: true })],
  ['iso2022_jp_2004', config('$Q $B $P')],
  ['iso2022_jp_3', config('$O $B $P', { year: 2000 })],
  ['iso2022_jp_ext', config('$B $D J I $@')],
]);

const isEscEnd = (c: number): boolean => (c >= 0x41 && c <= 0x5a) || c === 0x40;

function iso2022(buf: Uint8Array, cfg: Iso2022, onError: OnDecodeError | undefined): string {
  const n = buf.length;
  const g = ['B', 'B', 'B'];
  let shifted = 0;
  let through = false; // inside an escape sequence that is not ISO 2022's
  let out = '';
  let i = 0;
  const bad = (size: number, reason = ILLEGAL): void => {
    onError?.(i, i + size, reason);
    out += '\ufffd';
    i += size;
  };
  while (i < n) {
    const c = buf[i] as number;
    if (through) {
      out += String.fromCharCode(c);
      i += 1;
      if (isEscEnd(c)) through = false;
      continue;
    }
    if (c === 0x1b) {
      if (i + 2 > n) {
        bad(n - i, INCOMPLETE);
        continue;
      }
      const c2 = buf[i + 1] as number;
      if (c2 === 0x28 || c2 === 0x29 || c2 === 0x24 || c2 === 0x2e || c2 === 0x26) {
        let length = 0;
        let cut = false;
        for (let k = 1; k < 16; k += 1) {
          if (i + k >= n) {
            cut = true;
            break;
          }
          if (isEscEnd(buf[i + k] as number)) {
            length = k + 1;
            break;
          }
          if (cfg.jp && i + k + 1 < n && buf[i + k] === 0x26 && buf[i + k + 1] === 0x40) k += 2;
        }
        if (cut) {
          bad(n - i, INCOMPLETE);
          continue;
        }
        let set = '';
        let slot = 0;
        const c3 = buf[i + 2] as number;
        if (length === 3) {
          if (c2 === 0x24) set = `$${String.fromCharCode(c3)}`;
          else if (c2 === 0x28 || c2 === 0x29 || (cfg.g2 && c2 === 0x2e)) {
            set = String.fromCharCode(c3);
            slot = c2 === 0x28 ? 0 : c2 === 0x29 ? 1 : 2;
          }
        } else if (length === 4 && c2 === 0x24 && (c3 === 0x28 || c3 === 0x29)) {
          set = `$${String.fromCharCode(buf[i + 3] as number)}`;
          slot = c3 === 0x28 ? 0 : 1;
        } else if (length === 6 && cfg.jp && buf[i + 3] === 0x1b && buf[i + 4] === 0x24 && buf[i + 5] === 0x42) {
          set = '$B';
        }
        if (set === 'B' || cfg.sets.has(set)) {
          g[slot] = set;
          i += length;
        } else bad(length || 1);
      } else if (cfg.g2 && c2 === 0x4e) {
        if (i + 3 > n) {
          bad(n - i, INCOMPLETE);
          continue;
        }
        const text = singleShift(g[2] as string, buf[i + 2] as number);
        if (text === undefined) bad(3);
        else {
          out += text;
          i += 3;
        }
      } else {
        out += '\x1b';
        through = true;
        i += 1;
      }
    } else if (cfg.shifts && (c === 0x0e || c === 0x0f)) {
      shifted = c === 0x0e ? 1 : 0;
      i += 1;
    } else if (c === 0x0a) {
      shifted = 0;
      out += '\n';
      i += 1;
    } else if (c < 0x20) {
      out += String.fromCharCode(c);
      i += 1;
    } else if (c >= 0x80) {
      bad(1);
    } else {
      const set = g[shifted] as string;
      if (set === 'B') {
        out += String.fromCharCode(c);
        i += 1;
      } else if (set === 'J') {
        out += c === 0x5c ? '\u00a5' : c === 0x7e ? '\u203e' : String.fromCharCode(c);
        i += 1;
      } else if (set === 'I') {
        if (c >= 0x21 && c <= 0x5f) {
          out += String.fromCharCode(0xff40 + c);
          i += 1;
        } else bad(1);
      } else if (set === 'A' || set === 'F') {
        bad(1); // designated by `ESC (` or `ESC )`: measured, see the suite
      } else if (i + 2 > n) {
        bad(n - i, INCOMPLETE);
      } else {
        const text = doubleByte(set, cfg.year, c, buf[i + 1] as number);
        if (text === undefined) bad(2);
        else {
          out += text;
          i += 2;
        }
      }
    }
  }
  return out;
}

// ------------------------------------------------------------------ HZ

function hz(buf: Uint8Array, onError: OnDecodeError | undefined): string {
  const n = buf.length;
  let gb = false;
  let out = '';
  let i = 0;
  const bad = (size: number, reason = ILLEGAL): void => {
    onError?.(i, i + size, reason);
    out += '\ufffd';
    i += size;
  };
  while (i < n) {
    const c = buf[i] as number;
    if (c === 0x7e) {
      if (i + 2 > n) {
        bad(n - i, INCOMPLETE);
        continue;
      }
      const c2 = buf[i + 1] as number;
      if (c2 === 0x7e && !gb) out += '~';
      else if (c2 === 0x7b && !gb) gb = true;
      else if (c2 === 0x7d && gb) gb = false;
      else if (!(c2 === 0x0a && !gb)) {
        bad(1);
        continue;
      }
      i += 2;
    } else if (c >= 0x80) {
      bad(1);
    } else if (!gb) {
      out += String.fromCharCode(c);
      i += 1;
    } else if (i + 2 > n) {
      bad(n - i, INCOMPLETE);
    } else {
      const c2 = buf[i + 1] as number;
      const text = c >= 0x21 && c <= 0x7e && c2 >= 0x21 && c2 <= 0x7e ? pair('gb2312', c, c2) : undefined;
      if (text === undefined) bad(1);
      else {
        out += text;
        i += 2;
      }
    }
  }
  return out;
}

// ------------------------------------------------------------------ UTF-7

function base64Value(c: number): number {
  if (c >= 0x41 && c <= 0x5a) return c - 0x41;
  if (c >= 0x61 && c <= 0x7a) return c - 0x61 + 26;
  if (c >= 0x30 && c <= 0x39) return c - 0x30 + 52;
  return c === 0x2b ? 62 : c === 0x2f ? 63 : -1;
}

function utf7(buf: Uint8Array, onError: OnDecodeError | undefined): string {
  const n = buf.length;
  let shift = false;
  let start = 0;
  let bits = 0;
  let value = 0;
  let surrogate = 0;
  let out = '';
  let i = 0;
  const bad = (reason: string): void => {
    onError?.(start, i, reason);
    out += '\ufffd';
  };
  while (i < n) {
    const c = buf[i] as number;
    const direct = c < 0x80 && c !== 0x2b;
    if (shift) {
      const digit = base64Value(c);
      if (digit >= 0) {
        value = (value << 6) | digit;
        bits += 6;
        i += 1;
        if (bits >= 16) {
          const unit = value >> (bits - 16);
          bits -= 16;
          value &= (1 << bits) - 1;
          // A JS string joins the two halves of a pair by itself.
          if (surrogate !== 0) out += String.fromCharCode(surrogate);
          surrogate = unit >= 0xd800 && unit <= 0xdbff ? unit : 0;
          if (surrogate === 0) out += String.fromCharCode(unit);
        }
        continue;
      }
      shift = false;
      if (bits >= 6 || (bits > 0 && value !== 0)) {
        i += 1;
        bad(bits >= 6 ? 'partial character in shift sequence' : 'non-zero padding bits in shift sequence');
        continue;
      }
      if (surrogate !== 0 && direct) out += String.fromCharCode(surrogate);
      surrogate = 0;
      if (c === 0x2d) i += 1; // `-` is absorbed; another terminator is read again
    } else if (c === 0x2b) {
      start = i;
      i += 1;
      if (i < n && buf[i] === 0x2d) {
        i += 1;
        out += '+';
      } else if (i < n && base64Value(buf[i] as number) < 0) {
        i += 1;
        bad('ill-formed sequence');
      } else {
        shift = true;
        surrogate = 0;
        bits = 0;
        value = 0;
      }
    } else if (direct) {
      out += String.fromCharCode(c);
      i += 1;
    } else {
      start = i;
      i += 1;
      bad('unexpected special character');
    }
  }
  if (shift && (surrogate !== 0 || bits >= 6 || (bits > 0 && value !== 0))) bad('unterminated shift sequence');
  return out;
}

// ------------------------------------------------------------------ the entry

/** `decodeStateful`'s codecs, by `encodings` module name. */
export const STATEFUL_CODECS: ReadonlySet<string> = new Set(['utf_7', 'hz', ...ISO2022.keys()]);

/** `bytes(buf).decode(codec, 'replace')` for a codec of `STATEFUL_CODECS`. */
export function decodeStateful(buf: Uint8Array, codec: string, onError?: OnDecodeError): string {
  if (codec === 'utf_7') return utf7(buf, onError);
  if (codec === 'hz') return hz(buf, onError);
  return iso2022(buf, ISO2022.get(codec) as Iso2022, onError);
}
