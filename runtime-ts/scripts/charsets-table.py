"""Write `src/charsets.ts`: the CPython codec registry, as far as `docread.ts` mirrors it.

    ../.venv/bin/python scripts/charsets-table.py > src/charsets.ts

Nothing in the output is typed by hand. For every module under `encodings` that is a
stateless single-byte codec — each byte decodes to exactly one character, and a pair
decodes to the concatenation — the 256 characters `bytes([b]).decode(module,
errors="replace")` answers are written out (the low half only when it is not ASCII);
the alias table is `encodings.aliases.aliases` verbatim; the module list is what
`pkgutil` finds, because `encodings.search_function` resolves a name to a module and
`LookupError` is the absence of one. The interpreter that wrote the file is named in the
header, so a reader can tell which registry the port answers for.

`--cjk` writes `src/cjkseams.ts` instead: the multi-byte tables and their decoder, for Node
only. That file is not compiled by crabpot, so the Python half, whose codecs are the same
data, neither ships nor loads it (#316 J105-PT48).

    ../.venv/bin/python scripts/charsets-table.py --cjk > src/cjkseams.ts
"""

import codecs
import encodings
import encodings.aliases
import json
import pkgutil
import sys

ASCII = [chr(i) for i in range(128)]
# The CJK codecs `docread.ts` decodes through `TextDecoder`; for each, which bytes 0x80..0xFF
# are a character ON THEIR OWN to CPython (the halfwidth kana of shift_jis, cp932's 0x80),
# because ICU's tables accept C1 bytes Python refuses.
MULTI_BYTE = ("shift_jis", "cp932", "euc_jp", "gb2312", "gbk", "gb18030", "big5", "big5hkscs", "euc_kr", "cp949")
# Not byte codecs: text-to-text transforms and the sentinel that refuses everything.
NOT_BYTE_CODECS = {"charmap", "raw_unicode_escape", "unicode_escape", "rot_13", "undefined"}
# `mbcs` and `oem` are Windows API aliases, not fixed encodings: `mbcs` names the machine's
# ANSI codepage and `oem` its OEM/console codepage. `codecs.lookup` only resolves either
# name AT ALL on Windows — on POSIX both raise LookupError, which is why this exclusion
# used to be implicit — and even on Windows the codec each one resolves TO (cp1252,
# cp932, cp437, ...) depends on the machine's locale. Left to the `codecs.lookup` guard
# below, that makes this generator's output depend on which interpreter, on which OS, on
# which locale, produced it: a POSIX run silently drops both, and a Windows run admits
# whichever single-byte table its own ANSI/OEM codepage happens to be that day. Naming
# them here instead means the module set this generator writes is the same on every
# platform that runs it. `docread.ts` still recognizes the NAMES `mbcs`/`oem` (see
# `CODEC_ALIASES` and `CODEC_MODULES`, both drawn from the unfiltered module list, not
# from this exclusion) — only the SINGLE_BYTE_TABLES row a real codepage would produce is
# what a future reader must not "helpfully" restore without a fixed codepage to pin it to.
PLATFORM_VARIANT_CODECS = {"mbcs", "oem"}


def single_byte(module: str) -> tuple[str, str | None] | None:
    """The 256 characters `module` maps its bytes to, or `None` if it is not that kind of codec.

    THE PAIR SWEEP IS EVERY LEAD BYTE — all 65,536 ordered pairs — and that is review round 4
    (H1). It used to probe six hand-picked leads (0x41, 0x80, 0xA4, 0xD0, 0xE9, 0xFF), and
    neither ESC (0x1B) nor `~` (0x7E) is among them, so every STATEFUL codec walked straight
    through: a codec whose decoder carries state set by earlier bytes answers each byte alone
    with exactly one character (an incomplete escape is one U+FFFD) and passes a probe that
    never hands it the start of an escape. MEASURED: seven modules were written out with a
    256-character table they cannot have — `hz` and the six `iso2022_jp*` — and the port then
    decoded them one byte at a time, so `iso2022_jp` bytes for こんにちは came back as
    "\ufffd$B$3$s$K$A$O\ufffd(B" where the reference answers こんにちは. The full sweep refuses
    all seven — at (27, 0) for the ISO-2022 family and (126, 10) for `hz` — and still admits
    every genuine single-byte codec.

    The property is the one the table CLAIMS, stated over the whole domain instead of over a
    sample: a stateless byte codec decodes any ordered pair as the concatenation of the two
    bytes decoded alone. A codec that fails that anywhere is not a byte-to-character map and
    gets no row here.
    """
    try:
        chars = [bytes([b]).decode(module, errors="replace") for b in range(256)]
        if any(len(c) != 1 for c in chars):
            return None
        for a in range(256):
            lead = chars[a]
            for b in range(256):
                if bytes([a, b]).decode(module, errors="replace") != lead + chars[b]:
                    return None
    except Exception:  # noqa: BLE001 — a codec that is not a byte codec fails any which way
        return None
    high = "".join(chars[128:])
    low = None if chars[:128] == ASCII else "".join(chars[:128])
    return high, low


def expat_codecs(tables: dict) -> list[str]:
    """The `SINGLE_BYTE_TABLES` modules pyexpat reads a declared document in.

    #316 J103-AY (J103-AR M3). pyexpat hands a name expat does not know itself to Python's
    unknown-encoding handler, which decodes the 256 bytes 0x00..0xFF in one call with
    `errors="replace"`: a result of any other length is `ValueError("multi-byte encodings are not
    supported")`, an unknown name `LookupError`, and a map expat cannot use (an ASCII character of
    XML's syntax mapped elsewhere: the EBCDIC pages, cp864, mac_arabic, mac_farsi) is expat's
    "unknown encoding". A module is listed when it is a true byte map (a `SINGLE_BYTE_TABLES` row)
    AND expat parses a declaration naming it. The stateful and transform codecs whose one-call
    decode also happens to be 256 characters (`hz`, the `iso2022_jp*` family, `charmap`,
    `raw_unicode_escape`, `unicode_escape`) are not: no byte map describes them, so both
    packages refuse a declaration naming one (a driver decision, J103-AY).
    """
    import xml.etree.ElementTree as ET

    listed = []
    for module in sorted(tables):
        try:
            ET.fromstring(b'<?xml version="1.0" encoding="%s"?><a b="c">x</a>' % module.encode())
        except ET.ParseError:
            continue
        listed.append(module)
    return listed


# --------------------------------------------------------------------- the multi-byte tables

# Module -> the module its table is written as a difference from, in an order that has every
# base before its users. `shift_jis`'s base is `euc_jp` moved through the JIS row/cell
# arithmetic (`sjis_of`); the decoder does the same.
CJK_BASES = {
    "euc_jp": None,
    "shift_jis": "euc_jp",
    "cp932": "shift_jis",
    "gb2312": None,
    "gbk": "gb2312",
    "gb18030": "gbk",
    "big5": None,
    "big5hkscs": "big5",
    "euc_kr": None,
    "cp949": "euc_kr",
}


def sjis_of(key: int) -> int | None:
    """The Shift_JIS code of a two-byte EUC-JP code in JIS X 0208, else `None`."""
    row, cell = (key >> 8) - 0xA0, (key & 0xFF) - 0xA0
    if not (1 <= row <= 94 and 1 <= cell <= 94):
        return None
    lead = (row - 1) // 2 + (0x81 if row <= 62 else 0xC1)
    trail = cell + 0x9E if row % 2 == 0 else cell + 0x3F + (1 if cell >= 64 else 0)
    return lead << 8 | trail


def decoded(module: str, data: bytes) -> str | None:
    try:
        return data.decode(module)
    except UnicodeDecodeError:
        return None


def pairs(module: str) -> dict[int, str]:
    """`lead << 8 | trail` -> text, for every two bytes that are ONE mapping of `module`."""
    single = {b for b in range(256) if decoded(module, bytes([b])) is not None}
    table = {}
    for lead in range(128, 256):
        if lead in single:
            continue
        for trail in range(256):
            text = decoded(module, bytes([lead, trail]))
            if text is not None:
                table[lead << 8 | trail] = text
    return table


def literal(text: str) -> str:
    """A TypeScript string literal, the characters as themselves unless they are controls."""
    out = json.dumps(text, ensure_ascii=False)
    return "".join(f"\\u{ord(c):04x}" if "\x7f" <= c <= "\x9f" or c in "\u2028\u2029\ufeff" else c for c in out)


# The digits of a packed number: printable ASCII that needs no escape and is no marker.
DIGITS = "".join(c for c in map(chr, range(35, 123)) if c not in "'\\^`")
LAST = 50  # a digit below this ends a number; the others say that more follows


def number(value: int) -> str:
    out = ""
    while value >= LAST:
        value -= LAST
        out += DIGITS[LAST + value % (len(DIGITS) - LAST)]
        value //= len(DIGITS) - LAST
    return out + DIGITS[value]


def steps(point: int, previous: int, used: set[int]) -> int:
    """Where `point` lies among the code points no earlier entry has: `2k` for the k-th (from 0)
    after `previous`, `2k + 1` for the k-th at or before it."""
    if point > previous:
        return 2 * sum(1 for q in range(previous + 1, point) if q not in used)
    return 2 * sum(1 for q in range(point + 1, previous + 1) if q not in used) + 1


def packed(table: dict[int, str], kept: dict[int, str]) -> str:
    """`table` as runs of consecutive codes: `<gap since the last run> <one token per code> `.

    A code point is written as `steps` from the one before it in the same plane, counting only
    those that neither the base (`kept`) nor this table has used yet; a character set lists
    most of its characters in code point order, so the numbers are small. `~n` is `n` zeros,
    `{c` the character `c` itself (one that is used already), `}` or `|n` codes with no mapping
    (which takes a base's mapping away), `^p` a change to plane `p`. `unpack` reads it.
    """
    runs: list[list] = []
    end = -3
    for key in sorted(table):
        # A gap of one or two codes is cheaper as "no mapping" than as a new run.
        if key - end <= 2 and not any(gap in kept for gap in range(end + 1, key)):
            runs[-1][1].extend("\ufffd" * (key - end - 1) + table[key])
        else:
            runs.append([key, [table[key]]])
        end = key
    used = {ord(text) for text in kept.values() if len(text) == 1}
    previous = {0: 0x4DFF, 2: 0x1FFFF}
    plane = 0
    out, after = "", 0
    for start, chars in runs:
        tokens: list = []
        for char in chars:
            point = ord(char)
            if char == "\ufffd":
                tokens.append("}")
                continue
            assert point >> 16 in previous and point < 0x30000, hex(point)
            if point in used:
                tokens.append("{" + char)
            else:
                if point >> 16 != plane:
                    plane = point >> 16
                    tokens.append(f"^{plane}")
                tokens.append(steps(point, previous[plane], used))
                used.add(point)
            previous[point >> 16] = point
        body, i = "", 0
        while i < len(tokens):
            token, j = tokens[i], i
            while j < len(tokens) and tokens[j] == token and token in (0, "}"):
                j += 1
            if j - i >= 3:
                body += ("~" if token == 0 else "|") + number(j - i)
                i = j
                continue
            body += token if isinstance(token, str) else number(token)
            i += 1
        out += f"{number(start - after)} {body} "
        after = start + len(chars)
    return out


def gb18030_ranges() -> list[tuple[int, int]]:
    """The four-byte BMP area as `(first index, first code point or -1)` runs."""
    ranges: list[tuple[int, int]] = []
    previous = None
    for index in range(126 * 10 * 126 * 10):
        a, rest = divmod(index, 10 * 126 * 10)
        b, rest = divmod(rest, 126 * 10)
        c, d = divmod(rest, 10)
        if a >= 0x90 - 0x81:
            break
        text = decoded("gb18030", bytes([0x81 + a, 0x30 + b, 0x81 + c, 0x30 + d]))
        point = -1 if text is None else ord(text)
        if previous is None or point != (-1 if previous < 0 else previous + 1):
            ranges.append((index, point))
        previous = point
    return ranges


def jamo(position: int) -> list[int]:
    """EUC-KR's eight-byte make-up sequence: which byte 0xA1..0xBE is which initial / final."""
    found = []
    for byte in range(0xA1, 0xBF):
        data = bytearray([0xA4, 0xD4, 0xA4, 0xA1, 0xA4, 0xBF, 0xA4, 0xD4])
        data[position] = byte
        text = decoded("euc_kr", bytes(data))
        if text is None or len(text) != 1:
            found.append(-1)
        else:
            offset = ord(text) - 0xAC00
            found.append(offset // 588 if position == 3 else offset % 28)
    return found


CJK_DECODER = """
/** `decodeCjk`'s codecs, by `encodings` module name. */
export const CJK_CODECS: ReadonlySet<string> = new Set(Object.keys(TABLES));

const BUILT = new Map<string, Map<number, string>>();

/** The Shift_JIS code of a two-byte EUC-JP code in JIS X 0208, else 0. */
function sjisOf(key: number): number {
  const row = (key >> 8) - 0xa0;
  const cell = (key & 0xff) - 0xa0;
  if (row < 1 || row > 94 || cell < 1 || cell > 94) return 0;
  const lead = Math.floor((row - 1) / 2) + (row <= 62 ? 0x81 : 0xc1);
  const trail = row % 2 === 0 ? cell + 0x9e : cell + 0x3f + (cell >= 64 ? 1 : 0);
  return (lead << 8) | trail;
}

const DIGIT = new Map<string, number>(Array.from(DIGITS, (char, value) => [char, value]));

/** Write into `map` what `packed` (the generator) says it has beside its base, already in it. */
function unpack(map: Map<number, string>, data: string): void {
  const used = new Uint8Array(0x30000);
  /** How many of each 64 code points are unused: `step` passes a whole block at once. */
  const free = new Uint8Array(0x30000 >> 6).fill(64);
  const use = (point: number): void => {
    if (used[point] === 0) free[point >> 6] = (free[point >> 6] as number) - 1;
    used[point] = 1;
  };
  for (const text of map.values()) use(text.codePointAt(0) as number);
  const previous = [0x4dff, 0, 0x1ffff];
  let plane = 0;
  let at = 0;
  let key = 0;
  const next = (): string => {
    const char = String.fromCodePoint(data.codePointAt(at) as number);
    at += char.length;
    return char;
  };
  const number = (first: string): number => {
    let digit = DIGIT.get(first) as number;
    if (digit < 50) return digit;
    const more: number[] = [];
    while (digit >= 50) {
      more.push(digit - 50);
      digit = DIGIT.get(next()) as number;
    }
    for (let i = more.length - 1; i >= 0; i -= 1) digit = digit * (DIGITS.length - 50) + (more[i] as number) + 50;
    return digit;
  };
  const put = (point: number): void => {
    use(point);
    previous[point >> 16] = point;
    map.set(key, String.fromCodePoint(point));
    key += 1;
  };
  /** The code point `steps` away from the last one of this plane, among the unused. */
  const step = (steps: number): void => {
    const way = steps % 2 === 0 ? 1 : -1;
    let point = (previous[plane] as number) + (way === 1 ? 0 : 1);
    for (let left = (steps >> 1) + 1; left > 0; ) {
      point += way;
      // at the edge of a block that ends before the wanted one
      const edge = way === 1 ? 0 : 63;
      while ((point & 63) === edge && (free[point >> 6] as number) < left) {
        left -= free[point >> 6] as number;
        point += 64 * way;
      }
      if (used[point] === 0) left -= 1;
    }
    put(point);
  };
  while (at < data.length) {
    key += number(next());
    at += 1;
    for (let token = next(); token !== ' '; token = next()) {
      if (token === '}') map.delete(key++);
      else if (token === '|') for (let n = number(next()); n > 0; n -= 1) map.delete(key++);
      else if (token === '~') for (let n = number(next()); n > 0; n -= 1) step(0);
      else if (token === '^') plane = Number(next());
      else if (token === '{') put(next().codePointAt(0) as number);
      else step(number(token));
    }
  }
}

/** A codec's two-byte table, built from its base on first use. */
function tableOf(codec: string): Map<number, string> {
  let map = BUILT.get(codec);
  if (map !== undefined) return map;
  const [base, data] = TABLES[codec] as [string, string];
  if (codec === 'shift_jis') {
    map = new Map();
    for (const [key, text] of tableOf(base)) {
      const moved = sjisOf(key);
      if (moved !== 0) map.set(moved, text);
    }
  } else map = new Map(base === '' ? [] : tableOf(base));
  unpack(map, data);
  if (codec === 'big5hkscs') for (const [key, text] of HKSCS_SEQUENCES) map.set(key, text);
  BUILT.set(codec, map);
  return map;
}

let jis0212: Map<number, string> | undefined;

/** JIS X 0212, what EUC-JP's `8F xx yy` names. */
function plane2(): Map<number, string> {
  if (jis0212 === undefined) {
    jis0212 = new Map();
    unpack(jis0212, JIS_X_0212);
  }
  return jis0212;
}

const JIS_X_0213 = new Map<string, Map<number, string>>();

/**
 * A plane of JIS X 0213, keyed as `euc_jp`'s two bytes; `year` 2000 is what `iso2022_jp_3`
 * reads, 2004 `iso2022_jp_2004`. Some entries are two characters.
 */
export function jisX0213(plane: 1 | 2, year: 2000 | 2004): ReadonlyMap<number, string> {
  const name = `${plane}:${year}`;
  let map = JIS_X_0213.get(name);
  if (map !== undefined) return map;
  if (year === 2000) map = new Map(jisX0213(plane, 2004));
  else map = new Map(plane === 1 ? tableOf('euc_jp') : []);
  unpack(map, JIS_X_0213_DATA[name] as string);
  if (plane === 1) for (const [key, text] of JIS_X_0213_PAIRS) map.set(key, text);
  JIS_X_0213.set(name, map);
  return map;
}

/** A GB 18030 four-byte sequence, the first byte and the digit after it already seen. */
function fourByte(c1: number, c2: number, c3: number, c4: number): string | undefined {
  if (c1 < 0x81 || c1 > 0xfe || c3 < 0x81 || c3 > 0xfe || c4 < 0x30 || c4 > 0x39) return undefined;
  let index = (((c1 - 0x81) * 10 + (c2 - 0x30)) * 126 + (c3 - 0x81)) * 10 + (c4 - 0x30);
  if (c1 >= 0x90) {
    index += 0x10000 - (0x90 - 0x81) * 12600;
    return index <= 0x10ffff ? String.fromCodePoint(index) : undefined;
  }
  let low = 0;
  let high = GB18030_RANGES.length / 2 - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((GB18030_RANGES[middle * 2] as number) <= index) low = middle;
    else high = middle - 1;
  }
  const point = GB18030_RANGES[low * 2 + 1] as number;
  return point < 0 ? undefined : String.fromCharCode(point + index - (GB18030_RANGES[low * 2] as number));
}

/** EUC-KR's eight-byte make-up sequence (KS X 1001 annex 3), from the `A4 D4` at `i`. */
function makeUp(buf: Uint8Array, i: number): string | undefined {
  if (buf[i + 2] !== 0xa4 || buf[i + 4] !== 0xa4 || buf[i + 6] !== 0xa4) return undefined;
  const initial = INITIALS[(buf[i + 3] as number) - 0xa1] ?? -1;
  const vowel = (buf[i + 5] as number) - 0xbf;
  const last = buf[i + 7] as number;
  const final = last === 0xd4 ? 0 : (FINALS[last - 0xa1] ?? -1);
  if (initial < 0 || vowel < 0 || vowel > 20 || final < 0) return undefined;
  return String.fromCharCode(0xac00 + initial * 588 + vowel * 28 + final);
}

/**
 * `bytes(buf).decode(codec, 'replace')`. A sequence cut by the end of the input is one U+FFFD
 * for all that is left; one that maps to nothing is one U+FFFD for its first byte, and the
 * decode resumes at the next. With `miss`, both are what it answers for the bytes at `at`: the
 * text and how many bytes it is, as an error handler of `codecs.register_error`.
 */
export function decodeCjk(buf: Uint8Array, codec: string, miss?: (at: number) => [string, number]): string {
  const table = tableOf(codec);
  const singles = MULTI_BYTE_SINGLES[codec] as string;
  const n = buf.length;
  // No sequence is more UTF-16 units than bytes. One buffer: a string that grows keeps its every step.
  const units = new Uint16Array(n);
  let size16 = 0;
  const done = (): string => Buffer.from(units.buffer, 0, size16 * 2).toString('utf16le');
  let i = 0;
  while (i < n) {
    const c = buf[i] as number;
    if (c < 0x80) {
      units[size16++] = c;
      i += 1;
      continue;
    }
    const single = singles[c - 0x80] as string;
    if (single !== '\\ufffd') {
      units[size16++] = single.charCodeAt(0);
      i += 1;
      continue;
    }
    const c2 = buf[i + 1] as number;
    let size = 2;
    if (codec === 'euc_jp' && c === 0x8f) size = 3;
    else if (codec === 'gb18030' && c2 >= 0x30 && c2 <= 0x39) size = 4;
    else if (codec === 'euc_kr' && c === 0xa4 && c2 === 0xd4) size = 8;
    let text: string | undefined;
    if (i + size > n) {
      if (miss === undefined) {
        units[size16++] = 0xfffd;
        return done();
      }
    } else if (size === 2) text = table.get((c << 8) | c2);
    else if (size === 3) text = plane2().get((c2 << 8) | (buf[i + 2] as number));
    else if (size === 4) text = fourByte(c, c2, buf[i + 2] as number, buf[i + 3] as number);
    else text = makeUp(buf, i);
    if (text === undefined) [text, size] = miss === undefined ? ['\\ufffd', 1] : miss(i);
    for (let k = 0; k < text.length; k += 1) units[size16++] = text.charCodeAt(k);
    i += size;
  }
  return done();
}
"""


def jisx0213(module: str, mark: str) -> dict[int, str]:
    """One plane of JIS X 0213 as `module` reads it after `ESC $ ( mark`, keyed as EUC-JP."""
    table = {}
    for lead in range(0x21, 0x7F):
        for trail in range(0x21, 0x7F):
            text = decoded(module, b"\x1b$(" + mark.encode() + bytes([lead, trail]))
            if text is not None:
                table[(lead << 8 | trail) | 0x8080] = text
    return table


def write_jisx0213(out, base: dict[int, str]) -> None:
    planes = {
        "1:2004": jisx0213("iso2022_jp_2004", "Q"),
        "1:2000": jisx0213("iso2022_jp_3", "O"),
        "2:2004": jisx0213("iso2022_jp_2004", "P"),
        "2:2000": jisx0213("iso2022_jp_3", "P"),
    }
    # The entries of two characters are written apart; `jisX0213` sets them over either year.
    pair_list = {k: t for k, t in planes["1:2004"].items() if len(t) > 1}
    assert pair_list == {k: t for k, t in planes["1:2000"].items() if len(t) > 1}
    singles = {name: {k: t for k, t in p.items() if len(t) == 1} for name, p in planes.items()}
    out.write("/** `jisX0213`'s planes, `packed`: 1:2004 beside `euc_jp`, the 2000 ones beside 2004. */\n")
    out.write("const JIS_X_0213_DATA: Readonly<Record<string, string>> = {\n")
    for name, before in (("1:2004", base), ("1:2000", singles["1:2004"]), ("2:2004", {}), ("2:2000", singles["2:2004"])):
        table = singles[name]
        diff = {k: t for k, t in table.items() if before.get(k) != t}
        # A code a pair takes needs no removal: the pair is set over it.
        diff.update({k: "\ufffd" for k in before if k not in table and k not in planes[name]})
        out.write(f"  '{name}': {literal(packed(diff, before))},\n")
    out.write("};\n\n")
    out.write("const JIS_X_0213_PAIRS: ReadonlyArray<[number, string]> = [")
    out.write(", ".join(f"[0x{k:04x}, {json.dumps(t)}]" for k, t in sorted(pair_list.items())) + "];\n\n")


def cjk_main() -> None:
    tables = {module: pairs(module) for module in CJK_BASES}
    out = sys.stdout
    out.write("// GENERATED by scripts/charsets-table.py --cjk — do not edit; regenerate with\n")
    out.write("//     ../.venv/bin/python scripts/charsets-table.py --cjk > src/cjkseams.ts\n")
    out.write(f"// Registry: CPython {sys.version.split()[0]}\n")
    out.write("// Node only: CPython's multi-byte codecs, which crabpot does not compile.\n\n")
    out.write("import { MULTI_BYTE_SINGLES } from './charsets.js';\n\n")
    out.write(f"const DIGITS = {literal(DIGITS)};\n\n")
    out.write("/** Module -> [its base or '', what it has beside the base, `packed`]. */\n")
    out.write("const TABLES: Readonly<Record<string, [string, string]>> = {\n")
    sequences = []
    for module, base in CJK_BASES.items():
        table = dict(tables[module])
        if module == "big5hkscs":
            sequences = [(key, text) for key, text in sorted(table.items()) if len(text) > 1]
            for key, _ in sequences:
                del table[key]
        start = tables[base] if base else {}
        if module == "shift_jis":
            start = {sjis_of(key): text for key, text in start.items() if sjis_of(key) is not None}
        diff = {key: text for key, text in table.items() if start.get(key) != text}
        diff.update({key: "\ufffd" for key in start if key not in table})
        assert all(len(text) == 1 for text in diff.values()), module
        out.write(f"  {module}: ['{base or ''}', {literal(packed(diff, start))}],\n")
    out.write("};\n\n")
    plane = {}
    for lead in range(256):
        for trail in range(256):
            text = decoded("euc_jp", bytes([0x8F, lead, trail]))
            if text is not None and len(text) == 1:
                plane[lead << 8 | trail] = text
    out.write("/** EUC-JP's `8F xx yy` (JIS X 0212), keyed `xx << 8 | yy`. */\n")
    out.write(f"const JIS_X_0212 = {literal(packed(plane, {}))};\n\n")
    write_jisx0213(out, tables["euc_jp"])
    out.write("const HKSCS_SEQUENCES: ReadonlyArray<[number, string]> = [")
    out.write(", ".join(f"[0x{key:04x}, {json.dumps(text)}]" for key, text in sequences) + "];\n\n")
    out.write("/** GB 18030's four-byte BMP area: pairs of (first index, first code point or -1). */\n")
    flat = [value for pair in gb18030_ranges() for value in pair]
    out.write(f"const GB18030_RANGES: ReadonlyArray<number> = {json.dumps(flat, separators=(',', ':'))};\n\n")
    out.write(f"const INITIALS: ReadonlyArray<number> = {json.dumps(jamo(3))};\n")
    out.write(f"const FINALS: ReadonlyArray<number> = {json.dumps(jamo(7))};\n")
    out.write(CJK_DECODER)


def main() -> None:
    modules = sorted(m.name for m in pkgutil.iter_modules(encodings.__path__))
    tables = {}
    for module in modules:
        if module in NOT_BYTE_CODECS or module in PLATFORM_VARIANT_CODECS:
            continue
        try:
            codecs.lookup(module)
        except LookupError:
            continue
        got = single_byte(module)
        if got is None:
            continue
        high, low = got
        tables[module] = {"high": high, **({"low": low} if low is not None else {})}
    singles = {}
    for module in MULTI_BYTE:
        chars = [bytes([b]).decode(module, errors="replace") for b in range(128, 256)]
        singles[module] = "".join(c if len(c) == 1 else "\ufffd" for c in chars)
    out = sys.stdout
    out.write("// GENERATED by scripts/charsets-table.py — do not edit; regenerate with\n")
    out.write("//     ../.venv/bin/python scripts/charsets-table.py > src/charsets.ts\n")
    out.write(f"// Registry: CPython {sys.version.split()[0]} ({len(tables)} single-byte codecs, ")
    out.write(f"{len(encodings.aliases.aliases)} aliases, {len(modules)} modules).\n\n")
    out.write("/** Every module `encodings` ships, as `encodings.search_function` would import it. */\n")
    out.write("export const CODEC_MODULES: ReadonlySet<string> = new Set(")
    out.write(json.dumps(modules, ensure_ascii=True) + ");\n\n")
    out.write("/** `encodings.aliases.aliases`: normalized name -> module. */\n")
    # As `Object.fromEntries` of `[name, module]` pairs, not an object literal: 36 names are
    # integer-like (`"1252"`), and crabpot refuses an integer-like key in a literal (#316 G8, J96-2).
    # The object is the same one (JS orders those keys first either way); the pairs stay sorted.
    out.write("export const CODEC_ALIASES: Readonly<Record<string, string>> = Object.fromEntries([\n")
    for name, module in sorted(encodings.aliases.aliases.items()):
        pair = json.dumps([name, module], ensure_ascii=True)
        out.write(f"  {pair},\n")
    out.write("]);\n\n")
    out.write("/**\n * Module -> the 128 characters bytes 0x80..0xFF decode to (`errors=\"replace\"`), and the\n")
    out.write(" * 128 for 0x00..0x7F only where they are not ASCII (the EBCDIC pages).\n */\n")
    out.write("export const SINGLE_BYTE_TABLES: Readonly<Record<string, { high: string; low?: string }>> = ")
    out.write(json.dumps(tables, ensure_ascii=True, sort_keys=True, indent=2) + ";\n\n")
    out.write("/**\n * The CJK modules, each -> what bytes 0x80..0xFF decode to ALONE (U+FFFD: not a\n")
    out.write(" * character by itself, so a lead byte or a refusal).\n */\n")
    out.write("export const MULTI_BYTE_SINGLES: Readonly<Record<string, string>> = ")
    out.write(json.dumps(singles, ensure_ascii=True, sort_keys=True, indent=2) + ";\n\n")
    listed = expat_codecs(tables)
    import pyexpat

    out.write("/**\n * The modules an XML declaration may name for pyexpat to read the document in, one byte\n")
    out.write(f" * per character ({pyexpat.EXPAT_VERSION}); `utf_8` and `utf_8_sig` are read as UTF-8.\n */\n")
    out.write("export const XML_EXPAT_CODECS: ReadonlySet<string> = new Set(")
    out.write(json.dumps(listed, ensure_ascii=True) + ");\n")


if __name__ == "__main__":
    cjk_main() if sys.argv[1:] == ["--cjk"] else main()
