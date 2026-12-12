// J103-UM2: Node's side of the probe's two adapters (ts2py does not compile this module; their
// rows point Python at `adapters.py`). `wait` settles after a real timer (a kept adapter); `src`
// is an async iterator whose `next` and `return` each take one microtask turn and report to `note`.
export async function wait(label: string, ms: number): Promise<string> {
  await new Promise((resolve) => setTimeout(resolve, ms));
  return label;
}

export function src(n: number, failAt: number, note: (s: string) => unknown): AsyncIterable<number> {
  let i = 0;
  return {
    [Symbol.asyncIterator]() {
      return this;
    },
    async next() {
      note(`next ${i}`);
      await null;
      if (i === failAt) {
        throw new Error('src fail');
      }
      if (i >= n) {
        return { value: undefined, done: true };
      }
      i += 1;
      return { value: i, done: false };
    },
    async return() {
      note('return');
      await null;
      return { value: undefined, done: true };
    },
  } as AsyncIterable<number>;
}
