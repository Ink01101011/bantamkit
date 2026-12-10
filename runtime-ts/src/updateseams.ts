/**
 * The seams of `updatecheck.ts` (#316 G9, J97-2): every primitive where each runtime answers from
 * its own library, cut out so that `updatecheck.ts` can be compiled to Python
 * (`_generated/updatecheck.py`) while the Python reader keeps the answers it has always given.
 * This file is NOT compiled: each export is an `[[adapter]]` row in
 * `tools/ts2py-bantamkit/ts2py.toml` whose Python half is the hand-written
 * `bantamkit/updatecheck.py` code the TypeScript was ported from.
 *
 * What is here, and what the Python half is:
 *
 * - `readRecordText`: the one read, `readFileSync` and a fatal UTF-8 decode that strips one BOM
 *   -> `Path.read_text(encoding='utf-8-sig')`; which failure is "absent" is the OS's answer;
 * - `parseRecordText`: `JSON.parse` -> `stdlib312.json_loads` refusing `NaN` / `Infinity`, and
 *   a nesting check on both;
 * - `trimText`: one explicit set of whitespace on both;
 * - `fill`: the `{name}` substitution of the five sentences -> `str.format` (equal on the shipped
 *   templates; a caller who rebinds a template on the Python shim gets `str.format`'s answer);
 * - `updateCommand`: what `UPDATE_AVAILABLE` tells the operator to run, each runtime's own
 *   interpreter (the `docs/porting.md` row *the update command names each runtime's own
 *   interpreter*, ruled);
 * - `RECORD_KEY`: the record key each runtime reads, `npm` here and `pypi` there (ruled, J57-5).
 *
 * U1-U4 are J97-1's, RULED by the owner on 2026-12-10 and landed by J97-L: U1 as Node (a record
 * holding NaN / Infinity is unreadable), U2 as Node and U3 as Python (`trimText` strips only the
 * whitespace both `trim()` and `str.strip()` strip: not U+001C-001F or U+0085, which only Python
 * stripped, and not U+FEFF, which only JS trimmed), U4 neither raises (a record nested deeper than
 * `RECORD_DEPTH_LIMIT` is unreadable on both; Python raised `RecursionError` past CPython's limit,
 * Node read any depth). Pinned by `--suite updatecheck` (J97-1's specs, now agreeing).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * UTF-8, STRICTLY. `readFileSync(path, 'utf8')` would substitute U+FFFD for an undecodable
 * byte and hand the reader a string the reference raises on, so a half-written record would be
 * a different state on the two sides. Decoding the bytes with `fatal` makes it the same one.
 *
 * `ignoreBOM` IS LEFT AT ITS DEFAULT OF `false`, WHICH STRIPS A LEADING BOM, AND THAT IS LOAD
 * BEARING. The reference reads with `utf-8-sig` for exactly this reason: WHAT HAS TO BE
 * ACCEPTED IS THE THREE BYTES `EF BB BF`, WHOEVER WROTE THEM, and a record a reader can plainly
 * act on is not "a shape this reader cannot act on". Setting `ignoreBOM: true` here would leave
 * the BOM in the string, `JSON.parse` would refuse it, and this side would call a perfectly good
 * record broken. The `available|current|ahead/utf-8-bom` arms in
 * `tools/conformance/suites/updatecheck.mjs`, with `unreadable/bom-not-json` as their control,
 * are what hold the two sides together on it; it is NOT a `docs/porting.md` divergence, because
 * there is no difference left to register.
 *
 * AMENDED 2026-09-21 (J62-16). This comment used to justify the setting with the sentence
 * "PowerShell's `Set-Content` and `Out-File` write UTF-8 WITH a BOM by default". THAT SENTENCE
 * IS VERSION-QUALIFIED AND HAD NEVER BEEN RUN. Measured in `mcr.microsoft.com/powershell:latest`
 * — PowerShell 7.4.2 (Core, Ubuntu 22.04, linux/amd64) — `Set-Content`, `Out-File`, `>` and
 * `Add-Content` ALL write UTF-8 with NO BOM, `-Encoding utf8` is the alias of `utf8NoBOM`, and
 * `EF BB BF` appears only under an explicit `-Encoding utf8BOM`. So it is FALSE of PowerShell 6+
 * on every platform, and UNMEASURED for WINDOWS PowerShell 5.1, which needs a Windows kernel
 * this machine does not have. The setting does not depend on it either way: `-Encoding utf8BOM`,
 * Notepad before 2019 and any editor set to "UTF-8 with BOM" all produce the same three bytes,
 * and this reader's business is the bytes, not the writer. The reference's `load_record`
 * docstring carries the same amendment.
 */
const UTF8 = new TextDecoder('utf-8', { fatal: true });

/**
 * `[found, text]`: what is at `path`, read and decoded. Creates nothing and never throws.
 *
 * `[false, null]` when nothing is there: `ENOENT` and `ENOTDIR` (a `.bantamkit` that is a
 * regular file leaves the operator exactly where one who has never been checked stands).
 * `[true, null]` when something is there and cannot be read: `EISDIR`, `EACCES`, any other
 * error, and the `TypeError` a fatal `TextDecoder` throws on bytes that are not UTF-8.
 * `[true, text]` otherwise.
 */
export function readRecordText(path: string): [boolean, string | null] {
  try {
    return [true, UTF8.decode(readFileSync(path))];
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return [!(code === 'ENOENT' || code === 'ENOTDIR'), null];
  }
}

/**
 * The deepest nesting of arrays and objects a record may have (U4, ruled 2026-12-10: neither
 * runtime raises; a record nested past the limit is unreadable on both). It is the depth CPython
 * 3.12's `json` reads before it raises `RecursionError` (measured: 9,997 levels read, 9,998
 * raise), so no record the reference read before is refused now; `JSON.parse` has no such limit
 * and read 200,000 levels.
 */
const RECORD_DEPTH_LIMIT = 9997;

/** Whether `text` (JSON that parsed) nests arrays and objects deeper than `limit`. */
function nestedDeeperThan(text: string, limit: number): boolean {
  let depth = 0;
  let inString = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if (inString) {
      if (c === 0x5c) i += 1;
      else if (c === 0x22) inString = false;
    } else if (c === 0x22) inString = true;
    else if (c === 0x5b || c === 0x7b) {
      depth += 1;
      if (depth > limit) return true;
    } else if (c === 0x5d || c === 0x7d) depth -= 1;
  }
  return false;
}

/**
 * `[true, value]` for text that is JSON, `[false, null]` for text that is not, or that nests
 * deeper than `RECORD_DEPTH_LIMIT` (U4).
 */
export function parseRecordText(text: string): [boolean, unknown] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return [false, null];
  }
  if (nestedDeeperThan(text, RECORD_DEPTH_LIMIT)) return [false, null];
  return [true, value];
}

/**
 * Whether the code unit `c` is whitespace to both `String.prototype.trim` and CPython's
 * `str.strip()`: U+001C-001F and U+0085 (only Python strips them) are not (U2 as Node), nor is
 * U+FEFF (only JS trims it; U3 as Python).
 */
function bothStrip(c: number): boolean {
  return (
    (c >= 0x09 && c <= 0x0d) ||
    c === 0x20 ||
    c === 0xa0 ||
    c === 0x1680 ||
    (c >= 0x2000 && c <= 0x200a) ||
    c === 0x2028 ||
    c === 0x2029 ||
    c === 0x202f ||
    c === 0x205f ||
    c === 0x3000
  );
}

/** The whitespace a record's strings are trimmed of before their shape is checked (`bothStrip`). */
export function trimText(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && bothStrip(text.charCodeAt(start))) start += 1;
  while (end > start && bothStrip(text.charCodeAt(end - 1))) end -= 1;
  return start === 0 && end === text.length ? text : text.slice(start, end);
}

/**
 * The command `UPDATE_AVAILABLE` tells the operator to run: THIS node, absolute (job66/#171).
 *
 * WAS: `` `{program} --update` ``, the bare command, which `--install` puts only in
 * `<prefix>/node_modules/.bin` — on nobody's PATH — so the sentence answered `command not
 * found` from a GUI-launched host's shell. `process.execPath` and this build's own `cli.js`
 * (the sibling of this module in `dist/`), each double-quoted, need no PATH and hold a home
 * directory with a space in it. The reference fills in `sys.executable -m bantamkit.mcpserver`
 * instead; the TEMPLATE stays byte-identical and the filling is the `docs/porting.md` row
 * *the update command names each runtime's own interpreter*.
 */
export function updateCommand(): string {
  return `"${process.execPath}" "${fileURLToPath(new URL('./cli.js', import.meta.url))}" --update`;
}

/**
 * The key of the record THIS runtime reads (`updatecheck.KEY`). Divergent by construction: the
 * reference reads `pypi`. Registered as a `docs/porting.md` divergence row by J57-5.
 */
export const RECORD_KEY = 'npm';

/**
 * `{name}` substitution, the four lines of `str.format` these sentences use.
 *
 * `selfupdate.ts` exports the same function and `updatecheck.ts` may not import it (see that
 * module's docstring). Kept to exactly the braces the five sentences carry: a missing key is left
 * alone rather than rendered as `undefined`, which is what makes a typo visible instead of silent.
 */
export function fill(template: string, values: Readonly<Record<string, string>>): string {
  return template.replace(/\{([a-z]+)\}/g, (whole, name: string) => values[name] ?? whole);
}
