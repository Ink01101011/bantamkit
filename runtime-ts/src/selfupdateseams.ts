/**
 * The one seam of `selfupdatecore.ts`: the index answer's JSON parser. NOT compiled; its adapter row
 * is `stdlib312.json_loads`, which also reads `NaN` and `Infinity` where `JSON.parse` refuses them.
 */

/** `[true, value]` for an index answer that is JSON, `[false, null]` for one that is not. */
export function parseIndexText(text: string): [boolean, unknown] {
  try {
    return [true, JSON.parse(text)];
  } catch {
    return [false, null];
  }
}
