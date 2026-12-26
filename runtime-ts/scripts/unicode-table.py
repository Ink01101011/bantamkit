"""Write `src/unicodetables.ts`: CPython 3.12's `isalpha`, `isalnum` and `isdecimal` (UCD 15.0),
and the categories an XML name also takes (`Nl`, `Mn`, `Mc`, `Pc`).

    ../.venv/bin/python scripts/unicode-table.py > src/unicodetables.ts

Both runtimes answer from this one table (#316, ruling Q11), so neither answer moves with the
Unicode version of the Node or the CPython that runs it. No range is typed by hand: every one of
the 1,112,064 scalar values is asked of `str.isalpha()`, `str.isalnum()` and `str.isdecimal()`.
An interpreter with another Unicode version is refused: it would write another table.
"""

import sys
import unicodedata

UCD = "15.0.0"

SCALARS = [*range(0xD800), *range(0xE000, 0x110000)]

FUNCTIONS = """\
/** Whether `cp` is in `ranges`: `[first, last, first, last, ...]`, ascending, both ends included. */
function inRanges(ranges: readonly number[], cp: number): boolean {
  let low = 0;
  let high = ranges.length >> 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (ranges[middle * 2 + 1]! < cp) low = middle + 1;
    else high = middle;
  }
  return low * 2 < ranges.length && ranges[low * 2]! <= cp;
}

const LETTER = 2;
const NUMBER = 1;
const NEITHER = 0;

/**
 * The class of each code point already looked up: a text repeats its characters, and the search
 * costs far more than this lookup in the compiled Python. Bounded, so no text can fill it.
 */
const KNOWN = new Map<number, number>();
const KNOWN_MAX = 4096;

function classOf(cp: number): number {
  const known = KNOWN.get(cp);
  if (known !== undefined) return known;
  const found = inRanges(LETTERS, cp) ? LETTER : inRanges(NUMBERS, cp) ? NUMBER : NEITHER;
  if (KNOWN.size < KNOWN_MAX) KNOWN.set(cp, found);
  return found;
}

/** CPython's `chr(cp).isalpha()`: the `L*` categories. A lone surrogate is no letter. */
export function isLetter(cp: number): boolean {
  if (cp < 128) return (cp >= 97 && cp <= 122) || (cp >= 65 && cp <= 90);
  return classOf(cp) === LETTER;
}

/** CPython's `chr(cp).isalnum()`: a letter or a character with a numeric value. */
export function isAlnum(cp: number): boolean {
  if (cp < 128) return (cp >= 97 && cp <= 122) || (cp >= 65 && cp <= 90) || (cp >= 48 && cp <= 57);
  return classOf(cp) !== NEITHER;
}

/**
 * CPython's `unicodedata.decimal(chr(cp), -1)`: the value of a decimal digit (`str.isdecimal()`,
 * category `Nd`), -1 for anything else. Every range of `DIGITS` is whole blocks of ten, zero
 * first (the generator checks each digit), so the value is the distance into the range modulo ten.
 */
export function decimalValue(cp: number): number {
  for (let i = 0; i < DIGITS.length; i += 2) {
    if (cp < DIGITS[i]!) return -1;
    if (cp <= DIGITS[i + 1]!) return (cp - DIGITS[i]!) % 10;
  }
  return -1;
}

/** `s[:1].isalpha()`: whether `s` starts with a letter; false for `''`. */
export function startsWithLetter(s: string): boolean {
  if (s === '') return false;
  return isLetter(s.codePointAt(0)!);
}

/** `s[-1:].isalpha()`: whether `s` ends with a letter; false for `''`. */
export function endsWithLetter(s: string): boolean {
  if (s === '') return false;
  const unit = s.charCodeAt(s.length - 1);
  if (unit < 0xdc00 || unit > 0xdfff || s.length === 1) return isLetter(unit);
  // A low surrogate: with a high one before it the code point is the pair, else no letter.
  const pair = s.codePointAt(s.length - 2)!;
  return pair > 0xffff && isLetter(pair);
}

/** `any(c.isalnum() for c in s)`: whether `s` holds a letter or a numeric character. */
export function hasAlnum(s: string): boolean {
  for (const ch of s) if (isAlnum(ch.codePointAt(0)!)) return true;
  return false;
}
"""


def ranges(holds) -> list[int]:
    """`[first, last, ...]` of the scalar values whose character `holds` is true for."""
    out: list[int] = []
    for cp in SCALARS:
        if not holds(chr(cp)):
            continue
        if out and out[-1] == cp - 1:
            out[-1] = cp
        else:
            out += [cp, cp]
    return out


def table(name: str, doc: str, flat: list[int]) -> str:
    rows = [", ".join(map(str, flat[i : i + 14])) for i in range(0, len(flat), 14)]
    body = "".join(f"  {row},\n" for row in rows)
    return f"/** {doc} */\nexport const {name}: readonly number[] = [\n{body}];\n\n"


def main() -> None:
    if unicodedata.unidata_version != UCD:
        sys.exit(
            f"unicode-table.py: CPython {sys.version.split()[0]} carries UCD "
            f"{unicodedata.unidata_version}; the table is UCD {UCD} (CPython 3.12)"
        )
    letters = ranges(str.isalpha)
    numbers = ranges(lambda ch: ch.isalnum() and not ch.isalpha())
    digits = ranges(str.isdecimal)
    for first, last in zip(digits[::2], digits[1::2], strict=True):
        for cp in range(first, last + 1):
            if unicodedata.decimal(chr(cp)) != (cp - first) % 10:
                sys.exit(f"unicode-table.py: U+{cp:04X} is not its place in a block of ten digits")
    letter_numbers = ranges(lambda ch: unicodedata.category(ch) == "Nl")
    marks = ranges(lambda ch: unicodedata.category(ch) in ("Mn", "Mc"))
    connectors = ranges(lambda ch: unicodedata.category(ch) == "Pc")
    out = sys.stdout
    out.write("// GENERATED by scripts/unicode-table.py — do not edit; regenerate with\n")
    out.write("//     ../.venv/bin/python scripts/unicode-table.py > src/unicodetables.ts\n")
    out.write(f"// Database: CPython {sys.version.split()[0]}, unicodedata.unidata_version {UCD}.\n\n")
    pairs = "`[first, last, ...]`"
    out.write(table("LETTERS", f"`str.isalpha()`, as {pairs}.", letters))
    out.write(table("NUMBERS", f"`str.isalnum()` and not `str.isalpha()`, as {pairs}.", numbers))
    out.write(table("DIGITS", f"`str.isdecimal()`, as {pairs}; also in `NUMBERS`.", digits))
    out.write(table("LETTER_NUMBERS", f"Category `Nl`, as {pairs}; also in `NUMBERS`.", letter_numbers))
    out.write(table("MARKS", f"Categories `Mn` and `Mc`, as {pairs}.", marks))
    out.write(table("CONNECTORS", f"Category `Pc`, as {pairs}.", connectors))
    out.write(FUNCTIONS)


if __name__ == "__main__":
    main()
