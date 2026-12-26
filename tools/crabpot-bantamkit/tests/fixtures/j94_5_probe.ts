/**
 * J94-5 (#316 G6: skillaudit, skillhost): the constructs and adapter rows generating them needed,
 * run by Node (which strips the types) and by the generated Python; `tests/j94_5.rs` holds Node's
 * printed answers (`fixtures/j94_5_probe.node.txt`):
 *
 * - `fs.realpathSync(p)` (Node's JS walk) and `fs.realpathSync.native(p)` (realpath(3), the
 *   `ns.f.g(...)` emitter rule) over live, relative, absolute, dangling and looping links, a link
 *   whose target crosses another link with `..`, `..` in the path through a link, a link to a
 *   FIFO with a tail under it, a missing tail and a file used as a directory;
 * - `fs.readdirSync(p, {withFileTypes: true})`: each `Dirent`'s name and three type tests;
 * - a Buffer searched for a Buffer (`indexOf` with an offset, `includes`) and for a byte from the
 *   end (`lastIndexOf` with an offset), on a Buffer and on a `subarray` of one.
 *
 * `probe(dir)` answers one JSON line; no answer names `dir` (each path in it starts `<dir>`). `dir`
 * holds, made beforehand (crabpot has no `symlinkSync` row): the files `file2` and `real/file2`
 * (holding their own path), the directory `real/dir`, the FIFO `fifo` and the links `link -> real`,
 * `abs -> <dir>/real` (absolute), `deep -> real/dir`, `cross -> deep/..`, `dangling -> missing`,
 * `loop1 -> loop2`, `loop2 -> loop1`, `tofifo -> fifo`; and `list/` holding `f` (a file), `d/` (a
 * directory), `lf -> f`, `ld -> d`, `gone -> nowhere`, `p` (a FIFO), `é` and `\u{1F600}`.
 *
 *   node -e "import('./tools/crabpot-bantamkit/tests/fixtures/j94_5_probe.ts').then((m) =>
 *     console.log(JSON.stringify(m.probe(process.argv[1]))))" <dir>
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

const PATHS = [
  'real',
  'link',
  'link/dir',
  'abs',
  'abs/dir',
  'deep',
  'cross',
  'deep/../file2',
  'link/../file2',
  'dangling',
  'dangling/x',
  'loop1',
  'tofifo',
  'tofifo/x',
  'real/missing',
  'real/missing/x',
  'file2/x',
  '.',
];

function shown(top: string, p: string): string {
  return p.startsWith(top) ? `<dir>${p.slice(top.length)}` : p;
}

function viaJs(top: string, dir: string, p: string): string {
  try {
    return shown(top, fs.realpathSync(path.join(dir, p)));
  } catch (e) {
    return `ERR ${(e as { code?: string }).code}`;
  }
}

function viaNative(top: string, dir: string, p: string): string {
  try {
    return shown(top, fs.realpathSync.native(path.join(dir, p)));
  } catch (e) {
    return `ERR ${(e as { code?: string }).code}`;
  }
}

function listing(dir: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(path.join(dir, 'list'), { withFileTypes: true })) {
    out.push(`${e.name}:${e.isDirectory()}:${e.isFile()}:${e.isSymbolicLink()}`);
  }
  return out.sort();
}

function buffers(): unknown[] {
  const data = Buffer.from('ab"Skill"\nxx<c>\n"Skill" "tool_use"\né"Skill"', 'utf8');
  const needle = Buffer.from('"Skill"', 'utf8');
  const absent = Buffer.from('zz', 'utf8');
  const sub = data.subarray(10, 34);
  return [
    data.indexOf(needle),
    data.indexOf(needle, 3),
    data.indexOf(needle, -10),
    data.indexOf(needle, 100),
    data.indexOf(needle, -100),
    data.indexOf(absent),
    data.includes(needle),
    data.includes(absent),
    data.lastIndexOf(0x0a),
    data.lastIndexOf(0x0a, 5),
    data.lastIndexOf(0x0a, 9),
    data.lastIndexOf(0x0a, -3),
    data.lastIndexOf(0x0a, -100),
    data.lastIndexOf(0x0a, 100),
    data.lastIndexOf(0x61, 0),
    data.lastIndexOf(0x62, 0),
    data.lastIndexOf(0x10a, 40),
    sub.includes(needle),
    sub.indexOf(needle),
    sub.indexOf(needle, 7),
    sub.lastIndexOf(0x0a),
    sub.lastIndexOf(0x0a, 4),
    sub.includes(absent),
  ];
}

export function probe(dir: string): unknown {
  const top = fs.realpathSync.native(dir);
  const js: string[] = [];
  const native: string[] = [];
  for (const p of PATHS) {
    js.push(viaJs(top, dir, p));
    native.push(viaNative(top, dir, p));
  }
  return { js, native, listing: listing(dir), buffers: buffers() };
}
