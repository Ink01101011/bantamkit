/**
 * The seams of `updatecheck.ts` (#316 G9, J97-2): every primitive where each runtime answers from
 * its own library, cut out so that `updatecheck.ts` can be compiled to Python
 * (`_generated/updatecheck.py`) while the Python reader keeps the answers it has always given.
 * This file is NOT compiled: each export is an `[[adapter]]` row in
 * `tools/crabpot-bantamkit/crabpot.toml` whose Python half is the hand-written
 * `bantamkit/updatecheck.py` code the TypeScript was ported from.
 *
 * What is here, and what the Python half is:
 *
 * - `readRecordText`: the one read, `readFileSync` and a fatal UTF-8 decode that strips one BOM
 *   -> `Path.read_text(encoding='utf-8-sig')`; which failure is "absent" is the OS's answer;
 * - `parseRecordText`: `JSON.parse` -> `stdlib312.json_loads` refusing `NaN` / `Infinity`, and
 *   a nesting check on both;
 * - `updateCommand`: what `UPDATE_AVAILABLE` tells the operator to run, each runtime's own
 *   interpreter (the `docs/porting.md` row *the update command names each runtime's own
 *   interpreter*, ruled);
 * - `RECORD_KEY`: the record key each runtime reads, `npm` here and `pypi` there (ruled, J57-5).
 *
 * U1-U4 are J97-1's, RULED by the owner on 2026-12-10 and landed by J97-L: U1 as Node (a record
 * holding NaN / Infinity is unreadable), U2 as Node and U3 as Python (`trimText`, in the compiled
 * `versionseams.ts` since #316 J105-PT19, strips only the
 * whitespace both `trim()` and `str.strip()` strip: not U+001C-001F or U+0085, which only Python
 * stripped, and not U+FEFF, which only JS trimmed), U4 neither raises (a record nested deeper than
 * the limit is unreadable on both; Python raised `RecursionError` past CPython's limit, Node read
 * any depth). Pinned by `--suite updatecheck` (J97-1's specs, now agreeing). Since #316 J103-A3 the
 * depth is not this seam's: the generated `loadRecord` refuses a record nested deeper than
 * `PARSE_JSON_DEPTH` (512) before it calls `parseRecordText` (U7).
 */
import { closeSync, fstatSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { holdsLongNumber } from './jsondepth.js';
import { openRegular } from './regularfile.js';
import { quoteWords } from './shellwords.js';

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
 * `[true, text]` otherwise. What is no regular file (a pipe would be waited for) or holds more than
 * `most` bytes is there and cannot be read.
 */
export function readRecordText(path: string, most: number): [boolean, string | null] {
  try {
    const fd = openRegular(path);
    try {
      return [true, fstatSync(fd).size > most ? null : UTF8.decode(readFileSync(fd))];
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return [!(code === 'ENOENT' || code === 'ENOTDIR'), null];
  }
}

/**
 * `[true, value]` for text that is JSON, `[false, null]` for text that is not, or that holds an int
 * CPython does not read. The depth is the
 * generated `loadRecord`'s (`PARSE_JSON_DEPTH`, #316 J103-A3), checked before this is called.
 */
export function parseRecordText(text: string): [boolean, unknown] {
  try {
    return holdsLongNumber(text) ? [false, null] : [true, JSON.parse(text)];
  } catch {
    return [false, null];
  }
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
  return `${quoteWords([process.execPath, fileURLToPath(new URL('./cli.js', import.meta.url))])} --update`;
}

/**
 * The key of the record THIS runtime reads (`updatecheck.KEY`). Divergent by construction: the
 * reference reads `pypi`. Registered as a `docs/porting.md` divergence row by J57-5.
 */
export const RECORD_KEY = 'npm';
