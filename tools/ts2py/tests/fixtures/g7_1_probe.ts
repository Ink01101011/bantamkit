// G7-1 (J95-3, #316 G7) probe (tests/g7_1.rs): an arrow callback with a parameter spelled `_`
// (`rows.map((_, i) => i)`, touch/log.ts's `age`). The extra arguments go to `*_js_extra`, since
// `lambda _, i, *_:` repeats a parameter name and Python refuses the whole module. A callback
// without such a parameter keeps `*_`. J95-X: a constructor's parameter spelled `_` too
// (`def __init__(self, _, b, *_)` did not import); a constructor without one keeps `*_`.
// `probe()` is pinned as Node printed it:
//   node -e "import('./tests/fixtures/g7_1_probe.ts').then(m => console.log(JSON.stringify(m.probe())))"

class Skip {
  b: number;
  constructor(_: number, b: number) {
    this.b = b + _;
  }
}

class Keep {
  b: number;
  constructor(a: number, b: number) {
    this.b = a - b;
  }
}

export function probe(): unknown {
  const xs = ['a', 'bb', 'ccc', 'dd'];
  const drop = new Set<number>([1]);
  return [
    xs.map((_, i) => i),
    xs.filter((_, i) => !drop.has(i)),
    xs.map((_) => _.length),
    xs.reduce((a, _) => a + 1, 0),
    xs.every((_, i) => i < 4),
    xs.map((x) => x + '!'),
    xs.reduce((a, x) => a + x.length, 0),
    new Skip(1, 2).b,
    new Keep(5, 2).b,
  ];
}
