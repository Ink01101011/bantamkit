// J94-4P (#316 G6) probe (tests/j94_4p.rs): the fast forms the skill file's speed needed, each
// beside an `opaque` twin the compiler cannot prove anything of. `probe()` is pinned as Node
// printed it:
//   node -e "import('./tests/fixtures/j94_4p_probe.ts').then(m => console.log(JSON.stringify(m.probe())))"

const TABLE = { a: 'A', '"': '\\"', toString: 'own', b: 'B' };

function opaque<T>(v: T): T {
  return v;
}

// A plain module object read by a proven string (a for-of code point, and a parameter).
export function table(s: string): string[] {
  const out: string[] = [];
  for (const ch of s) out.push(TABLE[ch as 'a'] ?? `-${ch}`);
  return out;
}

export function tableKey(k: string): string {
  return TABLE[k as 'a'] ?? 'none';
}

export function tableKeyOpaque(k: string): string {
  return TABLE[opaque(k) as 'a'] ?? 'none';
}

// `s.split(sep)` of two strings: its elements are strings, so a regex `replace` on each is the
// fast form; and `^[C]+` / `[C]+$` replaced by nothing is `lstrip` / `rstrip`.
export function lines(s: string): string[] {
  const out: string[] = [];
  for (const line of s.split('\n')) {
    out.push(line.replace(/[ \t]+$/, '|'), line.replace(/^[ \t.]+/, ''), line.replace(/[ \t]+$/, ''));
  }
  return out;
}

export function linesOpaque(s: string): string[] {
  const out: string[] = [];
  for (const line of opaque(s).split(opaque('\n'))) {
    out.push(line.replace(/[ \t]+$/, '|'), line.replace(/^[ \t.]+/, ''), line.replace(/[ \t]+$/, ''));
  }
  return out;
}

// `s.split(sep).length`.
export function parts(s: string, sep: string): number {
  return s.split(sep).length;
}

export function partsOpaque(s: string, sep: string): number {
  return opaque(s.split(sep)).length;
}

// `t += r` of two strings: in place, `_js_cat`'s join where a lead meets a trail.
export function append(s: string, tail: string): string[] {
  let out = '';
  for (const ch of s) out += ch;
  let joined = out;
  joined += tail;
  let safe = out;
  safe += 'x';
  safe += `<${tail}>`;
  return [out, joined, safe, String([...joined].length)];
}

export function appendOpaque(s: string, tail: string): string[] {
  let out = opaque('');
  for (const ch of s) out = opaque(out + ch);
  let joined = out;
  joined = opaque(joined + tail);
  let safe = out;
  safe = opaque(safe + 'x');
  safe = opaque(safe + `<${tail}>`);
  return [out, joined, safe, String([...joined].length)];
}

// `[...s].length` of a string: its code points.
export function cpLen(s: string): number {
  return [...s].length;
}

export function cpLenOpaque(s: string): number {
  return opaque([...s]).length;
}

// `n.toString(R)` of an index.
export function radix(): string[] {
  const out: string[] = [];
  for (let i = 0; i < 40; i += 1) out.push(i.toString(2), i.toString(8), i.toString(10), i.toString(16), i.toString(36));
  return out;
}

export function probe(): unknown[] {
  // Lone surrogates from code points: mypyc refuses a surrogate in a string literal.
  const lead = String.fromCodePoint(0xd83d);
  const trail = String.fromCodePoint(0xde00);
  const texts = ['', 'ab"c', 'toString', 'ก่ำ', `${lead}x${trail}`, '\u{1F600}a', `${lead}`];
  const multi = `  a \t\n..b. \n\t\n${lead} \nก \t\n\u{1F600}.\n`;
  const seps: Array<[string, string]> = [
    ['a,b,,c', ','],
    ['', ','],
    ['abc', ''],
    ['\u{1F600}\u{1F600}', ''],
    [`x${lead}y${lead}`, lead],
    ['\u{1F600}', trail],
    ['aaaa', 'aa'],
    ['ก\nข\n', '\n'],
  ];
  return [
    texts.map((t) => table(t)),
    ['a', 'b', 'zz', 'toString', '"', ''].map((k) => [tableKey(k), tableKeyOpaque(k)]),
    [lines(multi), linesOpaque(multi)],
    seps.map(([s, sep]) => [parts(s, sep), partsOpaque(s, sep)]),
    texts.map((t) => [append(t, trail), appendOpaque(t, trail), append(`${t}${lead}`, trail), appendOpaque(`${t}${lead}`, trail)]),
    radix(),
    texts.map((t) => [cpLen(t), cpLenOpaque(t), cpLen(`${t}${trail}`), cpLenOpaque(`${t}${trail}`)]),
  ];
}
