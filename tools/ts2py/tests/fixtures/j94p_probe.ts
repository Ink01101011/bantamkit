// J94-3P (#316 G6) probe (tests/j94p.rs): `ch.codePointAt(0)` where `ch` is a for-of `const` over
// a proven string (one code point each pass, so `ord(ch)`), on a proven string held in a name (one
// code point, else the helper), and on an element of an array (the helper). `probe()` is pinned as
// Node printed it:
//   node -e "import('./tests/fixtures/j94p_probe.ts').then(m => console.log(JSON.stringify(m.probe())))"

export function forOf(s: string): number[] {
  const out: number[] = [];
  for (const ch of s) out.push(ch.codePointAt(0)!);
  return out;
}

export function classify(s: string): string {
  let out = '';
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    out += cp >= 0x0e00 && cp <= 0x0e7f ? 'T' : cp > 0xffff ? 'A' : cp >= 0xd800 && cp <= 0xdfff ? 'S' : '.';
  }
  return out;
}

export function named(s: string): number | undefined {
  return s.codePointAt(0);
}

export function elements(xs: string[]): (number | undefined)[] {
  const out: (number | undefined)[] = [];
  for (const x of xs) out.push(x.codePointAt(0));
  return out;
}

export function probe(): unknown[] {
  // Lone surrogates from code points: mypyc refuses a surrogate in a string literal.
  const lone = String.fromCodePoint(0xd800);
  const reversed = String.fromCodePoint(0xdc00, 0xd800);
  const texts = ['', 'a', 'ก่ำ', '\u{1F600}x', lone, reversed, 'é', '\u{10FFFF}', '😀'];
  return [
    texts.map((t) => forOf(t)),
    texts.map((t) => classify(t)),
    texts.map((t) => named(t)),
    elements(texts),
  ];
}
