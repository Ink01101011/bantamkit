// J93-PF (#316 G5) probe (tests/j93pf.rs): a `&&` / `||` / `??` inside an inline `some` / `every`
// callback, whose thunk reads the generator expression's variable. mypyc 2.4.1 compiled the
// unbound thunk (`any(_js_and(done(u), lambda: reviewed(u)) for u in units)`) to raise
// `UnboundLocalError: local variable "u"`. `probe()` is pinned as Node printed it:
//   node -e "import('./tests/fixtures/j93pf_probe.ts').then(m => console.log(JSON.stringify(m.probe())))"

export function probe(): unknown[] {
  const units = [0, 1, 2, 3, 4, 5];
  const seen: string[] = [];
  const done = (u: number): boolean => u % 2 === 1;
  const reviewed = (u: number): boolean => {
    seen.push(`r${u}`);
    return u > 2;
  };
  const late = (u: number): boolean => {
    seen.push(`l${u}`);
    return u === 4;
  };
  const named = new Map<number, number>([[2, 7]]);
  const lookup = (u: number): number | undefined => {
    seen.push(`k${u}`);
    return named.get(u);
  };
  const fallback = (u: number): number => {
    seen.push(`f${u}`);
    return u;
  };
  const out: unknown[] = [];
  // `&&` in `some`: the conclusionRefusal shape. `reviewed` runs only for a done unit (1, then 3).
  out.push(units.some((u) => done(u) && reviewed(u)), seen.splice(0));
  // `||` in `every`: `late` runs only where `done` is false, and `every` stops at the first miss.
  out.push(units.every((u) => done(u) || late(u)), seen.splice(0));
  // `??` in `some`: `fallback` runs only where `lookup` answers undefined.
  out.push(units.some((u) => (lookup(u) ?? fallback(u)) > 6), seen.splice(0));
  // A thunk inside a thunk, both reading `u`.
  out.push(units.some((u) => done(u) && (reviewed(u) || late(u))), seen.splice(0));
  // A generator expression inside a callback: the thunk reads `v` (the generator's) and `u`
  // (the callback's parameter).
  out.push(
    units.map((u) => units.some((v) => done(v) && v + u > 6)),
    seen.splice(0),
  );
  // The list-comprehension forms (`map`, `filter`), which mypyc compiled correctly unbound.
  out.push(units.filter((u) => done(u) && reviewed(u)), seen.splice(0));
  out.push(units.map((u) => lookup(u) ?? -1), seen.splice(0));
  return out;
}
