/**
 * `int(text)` of CPython for a string, in base 10: one reading for every port that needs it.
 */
import { pyRepr, pyStrip } from './pysem.js';
import { decimalValue } from './unicodetables.js';

/** U+001C to U+001F: `str.strip()` takes them for space, `int()` and `float()` do not. */
export const SEPARATORS = /[\x1c-\x1f]/;

/** `sys.int_info.default_max_str_digits`: above it `int()` refuses, zeros in front included. */
const MAX_DIGITS = 4300;

/**
 * `int(text)`: whitespace around, a sign, Unicode decimal digits with single underscores between
 * them. The number, or the text of the `ValueError`.
 */
export function pyIntText(text: string): bigint | string {
  const invalid = (): string => `invalid literal for int() with base 10: ${pyRepr(text)}`;
  if (SEPARATORS.test(text)) return invalid();
  const body = pyStrip(text);
  const signed = body.startsWith('+') || body.startsWith('-');
  let ascii = '';
  let afterDigit = false;
  for (const ch of signed ? body.slice(1) : body) {
    const value = decimalValue(ch.codePointAt(0)!);
    if (value >= 0) ascii += value;
    else if (ch !== '_' || !afterDigit) return invalid();
    afterDigit = value >= 0;
  }
  if (!afterDigit) return invalid();
  if (ascii.length > MAX_DIGITS) {
    return `Exceeds the limit (${MAX_DIGITS} digits) for integer string conversion: value has ${ascii.length} digits; use sys.set_int_max_str_digits() to increase the limit`;
  }
  const n = BigInt(ascii);
  return body.startsWith('-') ? -n : n;
}
