/**
 * The seams of `mcpreport.ts` (#316 G9, J97-3): every primitive where each runtime answers from
 * its own library, cut out so that `mcpreport.ts` can be compiled to Python
 * (`_generated/mcpreport.py`) while the Python analyst keeps the answers it has always given.
 * This file is NOT compiled: each export is an `[[adapter]]` row in
 * `tools/crabpot-bantamkit/crabpot.toml` whose Python half is the hand-written
 * `bantamkit/mcpreport.py` code the TypeScript was ported from.
 *
 * What is here, and what the Python half is:
 *
 * - `readLogText`: the read of one host or event file, `readRegular` and a replacing UTF-8
 *   decode with universal newlines -> `Path.read_text(encoding="utf-8", errors="replace")`; a
 *   file that cannot be read is `null` (Python: an `OSError`; anything else raises, as it did);
 * - `loadsOrNull`: one JSONL line -> `stdlib312.json_loads` (M2: a line nested past CPython's
 *   recursion limit RAISES there, a `RecursionError` the hand-written reader never caught);
 * - `timestampMs`: the host's stamp -> epoch milliseconds, the hand-written `parse_timestamp`
 *   (`re` `\d`, `int()` and integer arithmetic; M1: Python reads non-ASCII decimal digits,
 *   JavaScript's `\d` is ASCII only). A seam for speed as well: the generated arithmetic over
 *   JS numbers cost a third of a small report (J97-3's profile);
 * - `errorTool`: the tool an `error` record names -> `re` (the same class on both sides; a seam so
 *   that the reference's pattern, which a caller may rebind on the shim, is the one asked);
 * - `pairKey`: the key of one `(session, tool)` or `(tool, outcome)` bucket -> the tuple the
 *   hand-written module keyed its dicts by (P1: the joined string merges two pairs whose parts
 *   hold a NUL, `("a\0b", "c")` and `("a", "b\0c")`, the tuple does not; only a direct call can
 *   hand either runtime such a part, since the tokens a log yields hold no NUL);
 * - `sortedBy`: `sorted(items, key=...)` over keys of numbers and strings -> Python's own `sorted`
 *   with list keys (numbers by value, exactly; strings by code point), stable on both sides; the
 *   comparator a generated sort would call per comparison cost more than the whole report;
 * - `p50`, `durationText`: the lower median and a durations line's `min= p50= max=` -> `sorted`,
 *   `min`, `max` and an f-string over Python's integers (M4: a duration above 2^53 is a double
 *   in JS, so two the host wrote apart can order equal and print rounded);
 * - `numberText`: a number the report prints that a caller chose (the window, and the durations
 *   of host calls a direct `render` was handed) -> `format(n)` (`str(250.0)` is `250.0`, JS
 *   spells it `250`; every number a log yields is an integer, where the two agree);
 * - `hostPlatform`: `process.platform` -> `sys.platform`.
 *
 * M1 and M2 are J97-1's, M3, M4 and P1 J97-3's, RULED by the owner on 2026-12-10 and landed by
 * J97-L: M1, M2 and M3 as Node (ASCII digits; a line nested past the parser's limit is counted, not
 * fatal; a capture stops at CR, U+2028 and U+2029), M4 and P1 as Python (durations are the exact
 * integers the host wrote; a bucket key cannot merge two pairs), and a float window as Node
 * (`250`, not `250.0`). Pinned by `--suite mcpreport` and `runtime-py/tests/test_mcpreport_seams.py`.
 */

import { cmpCodepoint } from './memory/pyfs.js';
import { parseJsonHostDepth, toJs } from './pyjson.js';
import { readRegular } from './regularfile.js';

export { callArm, durationText, errorTool, numberText, p50 } from './mcpreportpolicy.js';

/**
 * `Path.read_text(encoding="utf-8", errors="replace")` — including its universal newlines.
 *
 * `errors="replace"` and not strict: this reads another program's file while that program is
 * appending to it, so a torn multi-byte character at the tail is expected and must not end the
 * report. A line that came back with replacement characters fails `json.loads` on both sides and
 * is counted `unclassified`, which is the honest answer for it. `null`: the file could not be
 * read, and the caller skips it.
 */
export function readLogText(path: string): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: false, ignoreBOM: true })
      .decode(readRegular(path))
      .replace(/\r\n?/g, '\n');
  } catch {
    return null;
  }
}

/** `json.loads`, not `JSON.parse`: the two accept different documents (`NaN`, a BOM). */
export function loadsOrNull(text: string): unknown {
  try {
    return toJs(parseJsonHostDepth(text));
  } catch {
    return null;
  }
}

const TS = /^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})\.([0-9]{3})Z\n?$/;

const DAYS_BEFORE_MONTH: readonly number[] = [
  0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334,
];

/**
 * A stamp spelled exactly as the host spells it (`2026-08-23T17:38:47.243Z`) -> integer epoch
 * milliseconds, or `null` (`mcpreport.ts`'s `parseTimestamp`, which is this). `$` is spelled
 * `\n?$`: Python's `$` matches just before a newline that ends the string (`mcpreport.ts`'s note
 * on the patterns). The arithmetic is integers, and no `Date` is built on the way in.
 */
export function timestampMs(text: string): number | null {
  const m = TS.exec(text);
  if (m === null) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = Number(m[6]);
  const milli = Number(m[7]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 60) {
    return null;
  }
  const years = year - 1970;
  const leaps =
    (Math.floor((year - 1) / 4) - 492) -
    (Math.floor((year - 1) / 100) - 19) +
    (Math.floor((year - 1) / 400) - 4);
  let days = years * 365 + leaps + DAYS_BEFORE_MONTH[month - 1]! + (day - 1);
  if (month > 2 && year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)) days += 1;
  return ((days * 24 + hour) * 60 + minute) * 60000 + second * 1000 + milli;
}

/**
 * `sorted(key=...)` over keys of numbers and strings — Python's, so code point order. Stable,
 * as `Array.prototype.sort` is.
 */
export function sortedBy<T>(items: readonly T[], key: (item: T) => (number | string)[]): T[] {
  return [...items].sort((a, b) => {
    const x = key(a);
    const y = key(b);
    for (let i = 0; i < x.length; i += 1) {
      const p = x[i]!;
      const q = y[i]!;
      if (typeof p === 'number' && typeof q === 'number') {
        if (p !== q) return p < q ? -1 : 1;
      } else {
        const order = cmpCodepoint(String(p), String(q));
        if (order !== 0) return order;
      }
    }
    return 0;
  });
}

/**
 * One key for the pair `(a, b)`, as distinct as the reference's tuple (P1, ruled as Python
 * 2026-12-10): `a`'s length, a NUL, then the two. Until J97-L Node joined `a` and `b` with a NUL,
 * so `("a\0b", "c")` and `("a", "b\0c")` shared a bucket.
 */
export function pairKey(a: string, b: string): unknown {
  return `${a.length}\u0000${a}${b}`;
}

/** The platform the host-log default is chosen for (`sys.platform` on the reference). */
export function hostPlatform(): string {
  return process.platform;
}
