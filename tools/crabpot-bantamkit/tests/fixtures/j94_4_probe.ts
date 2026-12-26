/**
 * J94-4 (#316 G6: skillfile): the constructs and adapter rows generating it needed, run by Node
 * (which strips the types) and by the generated Python; `tests/j94_4.rs` holds Node's printed
 * answers (`fixtures/j94_4_probe.node.txt`):
 *
 * * - a call `o.f(...)` of a module `const` object literal of module functions (a seam table),
 *   which reads the function the key holds when the call runs;
 * - `new Date(ms).getUTCMilliseconds()` beside the six fields J93-3 lowered;
 * - `fs.mkdirSync(p)` with no options, `fs.rmSync(p, {recursive: true, force: true})`,
 *   `fs.writeSync(fd, buf, offset, length)`, `fs.fsyncSync(fd)` and a NUL in a path.
 *
 * `probe(dir)` answers one JSON line; no answer names `dir` (every path in it is relative). `dir`
 * holds, made beforehand (crabpot has no `symlinkSync` row): `keep/inside/k`, `t/x/y/z`, `t/w`,
 * `t/link -> ../keep` and `l -> keep` (the files holding their own name).
 *
 *   node -e "import('./tools/crabpot-bantamkit/tests/fixtures/j94_4_probe.ts').then((m) =>
 *     console.log(JSON.stringify(m.probe(process.argv[1]))))" <dir>
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

function double(x: number): number {
  return x * 2;
}

function triple(x: number): number {
  return x * 3;
}

function shout(s: string): string {
  return `${s}!`;
}

function called(x: number): number {
  return seams.twice(x) + 1;
}

export const seams = {
  twice: double,
  loud: shout,
};

function code(e: unknown): string {
  const c = (e as NodeJS.ErrnoException).code;
  return typeof c === 'string' ? c : 'none';
}

function tree(root: string, rel: string, out: string[]): void {
  const names = fs.readdirSync(path.join(root, rel)).sort();
  for (const name of names) {
    const r = rel === '' ? name : `${rel}/${name}`;
    const st = fs.lstatSync(path.join(root, r));
    if (st.isSymbolicLink()) out.push(`${r} ->`);
    else if (st.isDirectory()) {
      out.push(`${r}/`);
      tree(root, r, out);
    } else out.push(r);
  }
}

function listing(root: string): string[] {
  const out: string[] = [];
  tree(root, '', out);
  return out;
}

const INSTANTS = [
  0, 1, 999, 1000, 1001, -1, -999, -1000, -1001, 1.5, -1.5, 0.999, -0.999, 1764417600123, -62198755200001,
  8.64e15, -8.64e15, 8.64e15 + 1, NaN, Infinity, -Infinity, -0, 253402300799999, 253402300800000,
];

export function probe(dir: string): unknown[] {
  const out: unknown[] = [];
  // 1. the seam table, read when the call runs
  out.push([seams.twice(5), seams.loud('a'), called(4)]);
  seams.twice = triple;
  out.push([seams.twice(5), called(4)]);
  seams.twice = double;
  // 2. getUTCMilliseconds
  out.push(INSTANTS.map((ms) => String(new Date(ms).getUTCMilliseconds())));
  out.push(INSTANTS.map((ms) => String(new Date(ms).getUTCSeconds())));
  out.push(listing(dir));
  // 3. mkdirSync with no options
  const a = path.join(dir, 'a');
  fs.mkdirSync(a);
  try {
    fs.mkdirSync(a);
    out.push('made twice');
  } catch (e) {
    out.push(code(e));
  }
  try {
    fs.mkdirSync(path.join(dir, 'missing', 'b'));
    out.push('made under a missing parent');
  } catch (e) {
    out.push(code(e));
  }
  // 4. writeSync of a slice, fsyncSync
  const file = path.join(a, 'f');
  const fd = fs.openSync(file, 'wx', 0o644);
  const data = Buffer.from('hello world', 'utf8');
  let off = 0;
  const counts: number[] = [];
  while (off < data.length) {
    const n = fs.writeSync(fd, data, off, Math.min(4, data.length - off));
    counts.push(n);
    off += n;
  }
  fs.fsyncSync(fd);
  fs.closeSync(fd);
  out.push([counts, fs.readFileSync(file).toString('utf8')]);
  const empty = path.join(a, 'empty');
  const fd2 = fs.openSync(empty, 'wx', 0o644);
  out.push(fs.writeSync(fd2, Buffer.alloc(0), 0, 0));
  fs.closeSync(fd2);
  // 5. rmSync recursive: a tree holding a symlink to a directory outside it (the link removed,
  // never followed), a symlink to a directory itself, a missing path, a file
  fs.rmSync(path.join(dir, 't'), { recursive: true, force: true });
  out.push(listing(dir));
  fs.rmSync(path.join(dir, 'l'), { recursive: true, force: true });
  out.push(listing(dir));
  fs.rmSync(path.join(dir, 'nothing', 'here'), { recursive: true, force: true });
  fs.rmSync(file, { recursive: true, force: true });
  out.push(listing(dir));
  // 6. a NUL in a path: Node's TypeError, its code and its sentence (the argument named)
  const nul = 'a\u0000b';
  const said = (f: () => void): string[] => {
    try {
      f();
      return ['no error'];
    } catch (e) {
      return [code(e), (e as Error).message];
    }
  };
  out.push(said(() => fs.mkdirSync(nul)));
  out.push(said(() => fs.mkdirSync(nul, { recursive: true })));
  out.push(said(() => fs.openSync(nul, 'wx', 0o644)));
  out.push(said(() => fs.renameSync(nul, 'c')));
  out.push(said(() => fs.renameSync('c', nul)));
  out.push(said(() => fs.rmSync(nul, { recursive: true, force: true })));
  out.push(said(() => fs.lstatSync(`${'x'.repeat(200)}${nul}`)));
  return out;
}
