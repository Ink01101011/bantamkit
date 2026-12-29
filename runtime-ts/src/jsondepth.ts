/**
 * One fixed JSON depth for both runtimes (#316 J103-A3: F11, P6, U7 / D16). Compiled to
 * `_generated/jsondepth.py` (#316 J103-AX, J103-AR M5): the number and the scan are written once,
 * here; the `parseJson` adapter reads `PARSE_JSON_DEPTH` from the generated module. No imports, so
 * a module that must reach no writer and no network (`updatecheck`) may import it.
 */

/**
 * The deepest nesting `pyjson.parseJson` reads (J89-5e; #316 J103-A3, F11), counted as `JSON.parse`
 * nests: each array or object one level, the outermost included (`[]` is 1, `[[]]` is 2). It is
 * the `parseJson` adapter's `_PARSE_JSON_DEPTH`, the depth the generated Python reads on every
 * CPython (3.11's `json.loads` stops near 978 on the MCP path, 3.12 and 3.13 near 9,994, 3.14
 * has no limit; this stack, 1,562 cold): past it the 513th opener throws the RangeError
 * `Maximum call stack size exceeded` here as there. The opener is reached only through a
 * well-formed prefix that wants a value there, so a text malformed earlier keeps its own
 * refusal, as the adapter's `_json_too_deep` keeps `json.loads`'s.
 */
export const PARSE_JSON_DEPTH = 512;

/**
 * The deepest a host config file may nest (containers, the top-level object counted): one deeper
 * is refused on both runtimes before either parser recurses (D12, ruled 2026-12-10). 988 is what
 * CPython 3.12 read and wrote from the command line at the default recursion limit before that
 * ruling (J97-L). One constant for both runtimes since #316 J103-AY, read through
 * `nestedDeeperThan` below, where each had its own copy and its own walk.
 */
export const HOST_FILE_DEPTH = 988;

/**
 * The refusal for a document nested deeper than `PARSE_JSON_DEPTH` levels, `what` naming what was
 * being read (#316 J103-AY, J103-AR M6): one sentence family for every reader that refuses such a
 * document, the checkpoint's (`shiftwork.CHECKPOINT_TOO_DEEP`, J103-A3) included.
 */
export function nestedTooDeeply(what: string): string {
  return `${what} is nested too deeply (more than ${PARSE_JSON_DEPTH} levels), so this refuses to read it`;
}

/**
 * A JSON string, from its quote to its closing quote or the end of the text (a backslash takes the
 * code unit after it), or a run of code units that are neither a quote nor a bracket: what
 * `nestedDeeperThan` drops to leave the brackets outside the strings.
 */
const STRING_OR_NOT_A_BRACKET = /"[^"\\]*(?:\\[\u0000-\uffff][^"\\]*)*"?|[^"[\]{}]+/g;

/**
 * Whether `text` nests arrays and objects deeper than `limit`, counting the brackets outside its
 * strings, whether or not the text is well-formed (#316 J103-A3: hostinstall's D12 prescan,
 * shared). The readers that refuse a document past a fixed depth BEFORE any parser recurses
 * call it with `PARSE_JSON_DEPTH`: the checkpoint (`shiftwork`), the update record
 * (`updatecheck`) and the package index's answer (`selfupdatecore`), so no answer of theirs
 * moves with the CPython version, its build (D16) or this stack.
 *
 * Two passes that each run in the engine (#316 J103-AX: this was an adapter row with a
 * hand-written Python twin for speed; compiled, `split(...).length` is `str.count` and the
 * replace one `re.sub`): a text with no more openers than `limit` cannot nest deeper, which
 * answers every document of ordinary size; otherwise the strings and every other code unit are
 * dropped and only the brackets are walked.
 */
export function nestedDeeperThan(text: string, limit: number): boolean {
  if (text.split('[').length + text.split('{').length - 2 <= limit) return false;
  const brackets = text.replace(STRING_OR_NOT_A_BRACKET, '');
  let level = 0;
  for (let i = 0; i < brackets.length; i += 1) {
    const c = brackets.charCodeAt(i);
    if (c === 0x5b || c === 0x7b) {
      level += 1;
      if (level > limit) return true;
    } else level -= 1;
  }
  return false;
}

/** The most values `holdsTooManyValues` lets through: each takes many times its text in memory. */
export const MAX_JSON_VALUES = 1_000_000;

/** The refusal for a document `holdsTooManyValues` finds, `what` naming what was being read. */
export function tooManyValues(what: string): string {
  return `${what} holds more than ${MAX_JSON_VALUES} values, so this refuses to read it`;
}

/** CPython reads no int of more digits. */
const INT_DIGITS = 4300;
/** No open-ended count: the engine keeps a step of it for each digit, and gives up at millions. */
const LONG_RUN = /(?<![0-9.eE+])[0-9]{4301}/;

/** The refusal for a document `holdsLongNumber` finds, `what` naming what was being read. */
export function longNumber(what: string): string {
  return `${what} holds a number of more than ${INT_DIGITS} digits, so this refuses to read it`;
}

/** Whether JSON `text` holds an int of more than 4,300 digits outside its strings. */
export function holdsLongNumber(text: string): boolean {
  // Such a run covers one of these places.
  for (let i = INT_DIGITS; i < text.length; i += INT_DIGITS) {
    const c = text.charCodeAt(i);
    if (c >= 0x30 && c <= 0x39) return LONG_RUN.test(text) && LONG_RUN.test(text.replace(JSON_STRING, ''));
  }
  return false;
}

const JSON_STRING = /"[^"\\]*(?:\\[\u0000-\uffff][^"\\]*)*"?/g;

function commasAndOpeners(text: string): number {
  return text.split(',').length + text.split('[').length + text.split('{').length - 3;
}

/**
 * Whether `text` holds more than `MAX_JSON_VALUES` values, by the commas and opening brackets outside
 * its strings, or that many strings, by its quotes (one inside a string counts too); whether or not it
 * is well-formed. A text of ordinary size is answered by the counts alone.
 */
export function holdsTooManyValues(text: string): boolean {
  if (commasAndOpeners(text) <= MAX_JSON_VALUES) return false;
  return text.split('"').length > 2 * MAX_JSON_VALUES || commasAndOpeners(text.replace(JSON_STRING, '')) > MAX_JSON_VALUES;
}
