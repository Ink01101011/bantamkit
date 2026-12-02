// J94-9P (#316 G6) probe (tests/j94_9p.rs): G6-18, a template literal of five parts or more whose
// every junction is safe (no `_js_cat`) written as one `"".join` of its parts; beside it the forms
// that keep the `+` chain (four parts) or `_js_cat` (a junction where a lead surrogate may meet a
// trail surrogate; a literal surrogate is in `tests/j94_9p.rs`, as mypyc refuses one in a literal). And the two runtime fast paths: unary `-` of a number (`_js_neg`) and
// `every((x) => typeof x === 'string')` (`_js_every_string`).
// `probe()` is pinned as Node printed it:
//   node -e "import('./tests/fixtures/j94_9p_probe.ts').then(m => console.log(JSON.stringify(m.probe())))"

function opaque<T>(v: T): T {
  return v;
}

export function joined(a: string, b: string, n: number, x: unknown): string[] {
  return [
    `<${a}>-<${b}>-<${a}>`, // seven parts, every junction a literal: joined
    `- ${a} ${b}: ${n} — ${x}`, // eight parts, a number and an unknown through `_js_str`: joined
    `${a}:${b}`, // three parts: the `+` chain
    `[${a}|${b}]`, // five parts: joined
    `${a}${b}${a}${b}${a}`, // five parts, no literal between: `_js_cat` at every junction
    `${opaque(a)} and ${opaque(b)} or ${x}.`, // unproven parts through `_js_str`: joined
  ];
}

export function neg(v: unknown): unknown {
  return -(v as number);
}

export function allStrings(xs: unknown[]): boolean {
  return xs.every((x) => typeof x === 'string');
}

export function probe(): unknown[] {
  const texts = ['', 'a', '😀'.slice(0, 1), '😀'.slice(1), '😀', 'é', 'a b'];
  const others: unknown[] = [null, undefined, 0, -0, 1.5, NaN, 1e21, true, [1, [2]], { k: 1 }, 'z'];
  const out: unknown[] = [];
  for (const a of texts) {
    for (const b of texts) out.push(joined(a, b, a.length - b.length, others[(a.length + b.length) % others.length]));
  }
  for (const x of others) out.push(joined('p', 'q', 3, x));
  const nums: unknown[] = [0, -0, 1, -1, 7, 2 ** 53, -(2 ** 53), 2 ** 53 + 2, 1.5, NaN, Infinity, true, false, null, '3', '', ' 4 '];
  out.push(nums.map((v) => {
    const r = neg(v);
    return [r === 0 && 1 / (r as number) < 0 ? '-0' : r, typeof r];
  }));
  const lists: unknown[][] = [[], ['a'], ['a', 'b', 'c'], ['a', 1], [null], ['a', 'b', 'c', 'd', 'e', 'f', 'g'], ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'], ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 1], [1, 'a', 'b'], [undefined, 'a']];
  out.push(lists.map(allStrings));
  return out;
}
