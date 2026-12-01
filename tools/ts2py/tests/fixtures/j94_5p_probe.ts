// J94-5P (#316 G6) probe (tests/j94_5p.rs): the forms the skill audit's and host facts' speed
// needed, each beside an `opaque` twin the compiler cannot prove anything of. `probe()` is pinned
// as Node printed it:
//   node -e "import('./tests/fixtures/j94_5p_probe.ts').then(m => console.log(JSON.stringify(m.probe())))"

function opaque<T>(v: T): T {
  return v;
}

type Rec = Record<string, unknown>;

// G6-12: `Object.hasOwn(o, k) ? o[k] : undefined`, by a name and by a string literal.
export function ownOf(o: Rec, k: string): unknown {
  return Object.hasOwn(o, k) ? o[k] : undefined;
}

export function ownLiteral(o: Rec): unknown {
  return Object.hasOwn(o, 'toString') ? o['toString'] : undefined;
}

export function ownOpaque(o: Rec, k: string): unknown {
  return Object.hasOwn(opaque(o), k) ? o[k] : undefined;
}

// Not G6-12: the read is by another key than the test's.
export function ownOther(o: Rec, k: string, j: string): unknown {
  return Object.hasOwn(o, k) ? o[j] : undefined;
}

// G6-13: `xs.slice(a, b).join(sep)` of a proven list: the join of the slice is the list join.
export function head(s: string, n: number): string {
  return [...s].slice(0, n).join('');
}

export function headOpaque(s: string, n: number): string {
  return opaque([...s]).slice(0, n).join('');
}

export function middle(s: string): string {
  return s.split(',').slice(1, -1).join('+');
}

export function glued(s: string): string {
  return s.split(',').slice(0, 2).join('');
}

const shown = (v: unknown): unknown => (v === undefined ? '<undefined>' : v);

export function probe(): unknown[] {
  // Lone surrogates from code points: mypyc refuses a surrogate in a string literal.
  const lead = String.fromCodePoint(0xd83d);
  const trail = String.fromCodePoint(0xde00);
  const proto = JSON.parse('{"__proto__": "own", "a": 1, "toString": "t", "u": null}') as Rec;
  const plain: Rec = { a: 1, b: 'two', '': 'empty', constructor: 'c' };
  const keys = ['a', 'b', '', '__proto__', 'toString', 'constructor', 'hasOwnProperty', 'u', 'zz'];
  const texts = ['', 'abc', 'ก่ำ', `${lead}x${trail}`, '\u{1F600}a\u{1F600}', `a${lead}`];
  return [
    keys.map((k) => [shown(ownOf(proto, k)), shown(ownOpaque(proto, k)), shown(ownOf(plain, k)), shown(ownOpaque(plain, k))]),
    [shown(ownLiteral(proto)), shown(ownLiteral(plain))],
    [shown(ownOther(plain, 'a', 'b')), shown(ownOther(plain, 'zz', 'b')), shown(ownOther(plain, 'a', 'zz'))],
    texts.map((t) => [0, 1, 2, 5].map((n) => [head(t, n), headOpaque(t, n)])),
    ['', 'a', 'a,b', 'a,b,c', `x,${lead},${trail},y`, ',,'].map((t) => middle(t)),
    // A lead and a trail joined side by side are one code point in JS.
    [`${lead},${trail}`, `${lead},${trail},x`, `a,${trail}`, `${lead}`].map((t) => glued(t)),
  ];
}
