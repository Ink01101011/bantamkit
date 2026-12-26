/**
 * CPython's `str` pattern classes (`\s`, `\w`, `\d`, `re.IGNORECASE` over ASCII), as text for a
 * regex with the `u` flag. Moved here from `pysem.ts` unchanged (#316, J105-PT23), which
 * re-exports them: this module is compiled, so that the compiled `dreamre` builds its patterns
 * from the same classes.
 */
import { DIGITS, LETTERS, NUMBERS } from './unicodetables.js';

/**
 * The characters `str.isspace()` is true for — what `strip()` and `split()` consume.
 *
 * NOT `String.prototype.trim()`'s set. Measured over all 0x110000 codepoints: Python strips 29,
 * JS strips 25, and the two disagree on six — Python also strips U+001C..U+001F and U+0085, JS
 * also strips U+FEFF. `_write_fact` ends with `fact.body.strip() + "\n"`, so each of those six
 * is a byte of difference in a file the memory store then compares, hashes and diffs; in
 * `docread` the same six decide whether a row is blank.
 */
export const PY_WS =
  '\t\n\x0b\x0c\r\x1c\x1d\x1e\x1f \x85\xa0                　';
/** `PY_WS` as a character class, with the four characters a class gives meaning escaped. */
export const PY_WS_CLASS = `[${PY_WS.replace(/[\]\\^-]/g, '\\$&')}]`;
/**
 * CPython's `\w` for a `str` pattern (`isalnum() or '_'`), as a class for a regex compiled with
 * the `u` flag and WITHOUT `i` (#316 G3, J89-1F). Under `i`, a JS class matches every code point
 * whose simple case fold is in it, and U+0345 COMBINING GREEK YPOGEGRAMMENI (category Mn, not
 * `\w` to CPython) folds to iota, a letter: `(?<![\p{L}\p{N}_])` under `iu` was no word boundary
 * before or after it, where CPython's `\b` is. CPython's `\w` is never case-folded (an
 * `IGNORECASE` pattern tests the category of the character itself), so a regex that needs a
 * boundary is compiled without `i` and spells its words with `pyCaseless`. The letters and
 * numbers are `unicodetables.ts`'s (UCD 15.0, CPython 3.12's), not this Node's `\p{L}\p{N}`
 * (#316, ruling Q11): swept over every scalar value against CPython 3.12, 0 disagreements.
 */
export const PY_WORD_CLASS = `[${classRanges(LETTERS)}${classRanges(NUMBERS)}_]`;

/** CPython's `\d` for a `str` pattern (`isdecimal()`), as a class for the `u` flag, from the same table. */
export const PY_DIGIT_CLASS = `[${classRanges(DIGITS)}]`;

/**
 * A `unicodetables.ts` table as the inside of a character class for the `u` flag. The ends are
 * written as themselves (each is a letter or a number, so none means anything in a class), not as
 * `\u{...}`: V8 leaves a pattern of more than about 20,000 characters unoptimized, and `dreamre.ts`
 * names the word class many times (measured: the scan is 3 times slower with the escapes).
 */
function classRanges(table: readonly number[]): string {
  let out = '';
  for (let i = 0; i < table.length; i += 2) {
    out += `${String.fromCodePoint(table[i]!)}-${String.fromCodePoint(table[i + 1]!)}`;
  }
  return out;
}

/**
 * Every code point CPython's `re.IGNORECASE` matches for an ASCII letter beyond its two cases:
 * U+212A KELVIN SIGN is `k`, U+017F LATIN SMALL LETTER LONG S is `s` (JS's `iu` matches these
 * two as well), and U+0130 LATIN CAPITAL LETTER I WITH DOT ABOVE and U+0131 LATIN SMALL LETTER
 * DOTLESS I are `i`, which JS's `iu` does NOT match (#316 G3, J89-2: the orchestrator's ruling
 * on J89-1F's open report; Python is the reference for its own regex semantics). Swept over every
 * code point 0..0x10FFFF for all 26 letters against CPython 3.12: no other letter has a partner.
 */
const PY_FOLD_EXTRA: Readonly<Record<string, string>> = { i: 'İı', k: 'K', s: 'ſ' };

/**
 * `alternatives` (ASCII letters, `|`, `?` and nothing else) as a pattern that matches what the
 * same text matches under CPython's `re.IGNORECASE`, for a regex compiled WITHOUT `i`: each
 * letter becomes the class of its case partners (`PY_FOLD_EXTRA`). See `PY_WORD_CLASS` for why
 * the flag cannot be used.
 */
export function pyCaseless(alternatives: string): string {
  if (!/^[A-Za-z|?]*$/.test(alternatives)) {
    throw new Error(`pyCaseless: only ASCII letters, "|" and "?" are supported: ${JSON.stringify(alternatives)}`);
  }
  return alternatives.replace(/[A-Za-z]/g, (c) => {
    const lower = c.toLowerCase();
    return `[${lower}${lower.toUpperCase()}${PY_FOLD_EXTRA[lower] ?? ''}]`;
  });
}
