// J94-7P (#316 G6) probe (tests/j94_7p.rs): G6-16, `^[C]+|[C]+$` with the `g` flag replaced by
// nothing as `str.strip(C)`, the pattern read through a module `const` as through the literal; and
// G6-17, a `replace` a compiled class also declares, whose answer under an operand a round has not
// proven yet stays optimistic. Each fast form beside forms that must keep the general path.
// `probe()` is pinned as Node printed it:
//   node -e "import('./tests/fixtures/j94_7p_probe.ts').then(m => console.log(JSON.stringify(m.probe())))"

const EDGE = /^[ \t\r\n]+|[ \t\r\n]+$/g;
const LEFT = /^[ \t]+/;
// Kept general: two classes, a one-sided `g`, the alternation without `g` (one match only), an
// exported pattern. (A local shadowing the module's name is refused, so none is tested.)
const MIXED = /^[ \t]+|[ \t\n]+$/g;
const ONE_G = /^[ \t]+/g;
const NO_G = /^[ \t]+|[ \t]+$/;
export const SHARED = /^[ \t]+|[ \t]+$/g;

function opaque<T>(v: T): T {
  return v;
}

// A compiled class declaring `replace`: every `.replace` call is dispatched (`_js_dispatch`).
export class Box {
  replace(_a: unknown, _b: unknown): string {
    return 'box';
  }
}

export function edges(s: string): string[] {
  return [
    s.replace(EDGE, ''),
    s.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, ''),
    s.replace(LEFT, ''),
    s.replace(MIXED, ''),
    s.replace(ONE_G, ''),
    s.replace(NO_G, ''),
    s.replace(SHARED, ''),
    s.replace(EDGE, '-'),
    opaque(s).replace(EDGE, ''),
  ];
}

// The binding a dispatched `replace` initialises: proven a string once the pattern is.
export function bound(s: string): string[] {
  let text = s.replace(EDGE, '');
  if (text.endsWith('`')) text = text.slice(1, text.length - 1).replace(EDGE, '');
  return [text, String(text.length)];
}

export function probe(): unknown[] {
  // Lone surrogates from code points: mypyc refuses a surrogate in a string literal.
  const lead = String.fromCodePoint(0xd83d);
  const trail = String.fromCodePoint(0xde00);
  const texts = [
    '',
    ' ',
    ' \t\r\n',
    'a',
    '  a b  ',
    '\t\r\n a\n\t',
    '\n\n`x`\n',
    ` ${lead} `,
    `\t${trail}a${lead}\n`,
    ' \u{1F600} ',
    '\u000b a \u000c',
    '\u00a0a\u00a0',
    '\u2028a\u2029',
    ' ก ',
    `${lead}${trail}`,
    ' `` ',
  ];
  return [
    texts.map((t) => edges(t)),
    texts.map((t) => bound(t)),
    [new Box().replace(EDGE, ''), opaque<{ replace: (a: unknown, b: unknown) => string }>(new Box()).replace(EDGE, '')],
  ];
}
