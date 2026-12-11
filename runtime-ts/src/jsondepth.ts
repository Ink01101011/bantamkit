/**
 * One fixed JSON depth for both runtimes (#316 J103-A3: F11, P6, U7 / D16). Not compiled: each
 * name is an adapter row (`tools/ts2py-bantamkit/ts2py.toml`), so the generated Python reads the
 * same number and the same scan. No imports, so a module that must reach no writer and no network
 * (`updatecheck`) may import it.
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
 * Whether `text` nests arrays and objects deeper than `limit`, counting the brackets outside its
 * strings, whether or not the text is well-formed (#316 J103-A3: hostinstall's D12 prescan,
 * shared). The readers that refuse a document past a fixed depth BEFORE any parser recurses
 * call it with `PARSE_JSON_DEPTH`: the checkpoint (`shiftwork`), the update record
 * (`updatecheck`) and the package index's answer (`selfupdatecore`), so no answer of theirs
 * moves with the CPython version, its build (D16) or this stack. Its adapter is the same scan,
 * a bracket count in C first.
 */
export function nestedDeeperThan(text: string, limit: number): boolean {
  let level = 0;
  let inString = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if (inString) {
      if (c === 0x5c) i += 1;
      else if (c === 0x22) inString = false;
    } else if (c === 0x22) inString = true;
    else if (c === 0x5b || c === 0x7b) {
      level += 1;
      if (level > limit) return true;
    } else if (c === 0x5d || c === 0x7d) level -= 1;
  }
  return false;
}
