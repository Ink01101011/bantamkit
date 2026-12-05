// G7-2 and G7-3 (J95-1C, #316 G7) probe (tests/g7_2.rs).
// G7-2: `x instanceof Map`, the builtin, is `isinstance(x, _JsMap)`: touch/refs.ts's `resolveRef`
// takes its renames as a Map or a plain object. A Map answers true; a plain object, a Set, an
// array, a string and null false.
// G7-3: a quantifier over a class in a regex without the `u` flag counts UTF-16 code units, as JS
// does (`_js_code_units`): `'[^'\n]{2,}'` takes one astral character (two units) and a lone
// surrogate pair half plus a letter, and not one BMP letter. replynative.ts's quote rule (owner
// ruling Q9) leans on it to count code points with a lookahead.
// `probe()` is pinned as Node printed it:
//   node -e "import('./tests/fixtures/g7_2_probe.ts').then(m => console.log(JSON.stringify(m.probe())))"

const QUOTED = /'[^'\n]{2,}'/;
const ONE = /^[^x]$/;
const POINTS = /'(?![\ud800-\udbff][\udc00-\udfff]')[^'\n]{2,}'/;

function kind(v: Map<string, string> | Record<string, string> | Set<string> | string[] | string | null): string {
  if (v instanceof Map) return 'map';
  return 'other';
}

function next(renames: Map<string, string> | Readonly<Record<string, string>>, k: string): string | null {
  const got = renames instanceof Map ? renames.get(k) : Object.hasOwn(renames, k) ? renames[k] : undefined;
  return got === undefined ? null : got;
}

export function probe(): unknown {
  const subjects = ["x'😀'y", "x'é'y", "x'ab'y", "x'\ud800a'y", "x'\udc80'y", "x'😀a'y", "''", "x'\ud83d'y"];
  return [
    [kind(new Map([['a', 'b']])), kind({ a: 'b' }), kind(new Set(['a'])), kind(['a']), kind('a'), kind(null)],
    [next(new Map([['a', 'b']]), 'a'), next({ a: 'b' }, 'a'), next({ a: 'b' }, 'toString'), next(new Map(), 'a')],
    subjects.map((s) => QUOTED.test(s)),
    subjects.map((s) => POINTS.test(s)),
    ['😀', 'é', '\ud800', 'ab'].map((s) => ONE.test(s)),
  ];
}
