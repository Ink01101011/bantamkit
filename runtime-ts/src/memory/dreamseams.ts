/**
 * Three CPython spellings `dream.ts` and `component.ts` use through `dreamre.ts`: `re.sub` of a
 * whitespace run, `int()` of a `\d+` run and `f"{x:.3f}"`. NOT compiled: the Python runtime
 * reaches CPython's own `re`, `int()` and `format()` through adapters (#316, J105-PT93).
 */
import { PY_WS_CLASS } from '../pyclasses.js';
import { pyRepr } from '../pysem.js';
import { decimalValue } from '../unicodetables.js';

/** `re.sub(r"\s+", " ", text)`, CPython's `\s`. */
const SPACES = new RegExp(`${PY_WS_CLASS}+`, 'gu');

/** `re.sub(r"\s+", " ", text)`: every run of CPython whitespace one space. */
export function pySubSpaces(text: string): string {
  return text.replace(SPACES, ' ');
}

/**
 * `int(text)` for a run of `\d` digits (`PY_DIGIT_CLASS`), each read from the table
 * (`decimalValue`); anything else in the text throws, as `int()` raises `ValueError`. Measured
 * against CPython 3.12's `int()` over every codepoint it accepts as a digit: 0 differences
 * (`--suite dream`).
 */
export function pyIntDigits(text: string): number {
  let out = 0;
  for (const ch of text) {
    const value = decimalValue(ch.codePointAt(0)!);
    if (value < 0) throw new Error(`invalid literal for int() with base 10: ${pyRepr(text)}`);
    out = out * 10 + value;
  }
  return out;
}

/**
 * `f"{value:.3f}"` — round HALF TO EVEN on the exact binary value of the double.
 *
 * NOT `toFixed(3)`, which rounds ties AWAY from zero. The reachable ties are exactly the
 * odd sixteenths (a tie at three places needs the exact value to be `k/10000` with `k`
 * ending in 5, and only `j/16` is both that and a double), and four of the eight disagree:
 * CPython prints `0.062`, `0.312`, `0.562`, `0.812` where `toFixed` prints `0.063`, `0.313`,
 * `0.563`, `0.813`. A Jaccard of `1/16` is one shared token in a sixteen-token union, which
 * is an ordinary pair and not a contrived one.
 *
 * The arithmetic is exact: the double is decomposed to `mantissa * 2**exponent` over
 * `BigInt`, so nothing here rounds twice.
 */
export function formatFixed3(value: number): string {
  if (!Number.isFinite(value)) return value > 0 ? 'inf' : Number.isNaN(value) ? 'nan' : '-inf';
  const negative = value < 0 || Object.is(value, -0);
  const x = Math.abs(value);
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, x);
  const bits = view.getBigUint64(0);
  const rawExponent = Number((bits >> 52n) & 0x7ffn);
  const rawMantissa = bits & 0xfffffffffffffn;
  // Subnormals carry no implicit leading bit and sit one exponent higher than the field says.
  const mantissa = rawExponent === 0 ? rawMantissa : rawMantissa | (1n << 52n);
  const exponent = (rawExponent === 0 ? 1 : rawExponent) - 1075;
  // value = mantissa * 2**exponent, exactly. Want round-half-even of value * 1000.
  let numerator = mantissa * 1000n;
  let denominator = 1n;
  if (exponent >= 0) numerator <<= BigInt(exponent);
  else denominator = 1n << BigInt(-exponent);
  let quotient = numerator / denominator;
  const remainder = numerator % denominator;
  const twice = remainder * 2n;
  if (twice > denominator || (twice === denominator && quotient % 2n === 1n)) quotient += 1n;
  const digits = quotient.toString().padStart(4, '0');
  const whole = digits.slice(0, -3);
  return `${negative && quotient !== 0n ? '-' : ''}${whole}.${digits.slice(-3)}`;
}
