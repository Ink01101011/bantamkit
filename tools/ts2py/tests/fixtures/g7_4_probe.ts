// G7-4 (J95-4, #316 G7) probe (tests/g7_4.rs): `s.normalize('NFC')` (and `s.normalize()`) answer
// as Node v26.13.0 (ICU, Unicode 17.0) does, on a CPython whose `unicodedata` is older: the 20
// pairs Unicode 16.0 made composable (Todhri, Tulu-Tigalari, Gurung Khema, Kirat Rai), the marks
// Unicode 15.1-17.0 gave a combining class, canonical reordering around them, Hangul, a lone
// surrogate (kept), ASCII. `probe()` is pinned as Node printed it:
//   node -e "import('./tests/fixtures/g7_4_probe.ts').then(m => console.log(JSON.stringify(m.probe())))"

const ALPHABET = [
  'a', 'e', 'é', '́', '̣', '̕', '̇', '̖', '̀', 'ᄀ', 'ᅡ',
  'ᆨ', '가', '\ud800', '\udc80', '/', '.',
  '\u{105d2}', '\u{105da}', '\u{105c9}', '\u{105e4}', '\u{11382}', '\u{113c9}', '\u{11384}', '\u{113bb}',
  '\u{1138b}', '\u{113c2}', '\u{11390}', '\u{113b8}', '\u{11383}', '\u{113c5}', '\u{113c8}', '\u{1611e}',
  '\u{1611f}', '\u{16120}', '\u{16129}', '\u{16121}', '\u{16126}', '\u{16128}', '\u{16d63}', '\u{16d67}',
  '\u{16d68}', '\u{16d6a}', 'ࢗ', '᫏', '᫝', '᫫', '\u{10d69}', '\u{10efa}',
  '\u{113ce}', '\u{11f41}', '\u{1612f}', '\u{1e08f}', '\u{1e4ec}', '\u{1e4ee}', '\u{1e4ef}', '\u{1e5ee}',
  '\u{1e5ef}', '\u{1e6e3}',
];

const EXAMPLES = [
  'café/x.txt',
  '각',
  '\u{105d2}̇',
  '\u{105d2}̣̇',
  '\u{105d2}̇̕',
  '\u{1611e}\u{1611e}\u{1611f}',
  '\u{16d63}\u{16d67}\u{16d67}',
  'a\u{1e4ec}́',
  'á\u{1e4ee}',
  'x\ud800́',
  'plain/ascii.ts',
];

function points(s: string): number[] {
  return [...s].map((c) => c.codePointAt(0)!);
}

export function probe(): unknown {
  let seed = 20261204;
  let digest = 7;
  const next = (n: number): number => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  for (let i = 0; i < 4000; i += 1) {
    let s = '';
    const len = 1 + next(7);
    for (let k = 0; k < len; k += 1) s += ALPHABET[next(ALPHABET.length)]!;
    const out = i % 2 === 0 ? s.normalize('NFC') : s.normalize();
    for (const p of points(out)) digest = (digest * 131 + p) % 1000000007;
    digest = (digest * 131 + 1) % 1000000007;
  }
  return { examples: EXAMPLES.map((s) => points(s.normalize('NFC'))), digest };
}
