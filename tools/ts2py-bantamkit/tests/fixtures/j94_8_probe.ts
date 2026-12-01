/**
 * J94-8 (#316 G6: skillinstallcore, skillminecore, skillpromote): the emitter rules and adapter
 * rows generating them needed, run by Node (which strips the types) and by the generated Python;
 * `tests/j94_8.rs` holds Node's printed answer (`fixtures/j94_8_probe.node.txt`):
 *
 * - `delete o[k]` / `delete o.k` (G6-14): the key gone, `true` there or not, a key written again
 *   last, a nested object's key, a key named as a number, `__proto__` as an own key;
 * - a class extending an Error class imported from another compiled module (G6-15), and one
 *   extending that: `instanceof` each, `name`, `message`, and a catch telling them apart;
 * - the rows `path.isAbsolute`, `fs.symlinkSync` / `fs.readlinkSync`, `isOsError`, `assignOwn`,
 *   `Buffer.from(buffer)` and `fs.writeFileSync(path, buffer)`;
 * - `fs.rmSync(p, {recursive: true, force: true})` over a tree it cannot wholly remove (a
 *   read-only subdirectory, an unreadable one): libc++'s `remove_all` goes on past a failed
 *   entry, removes what it can and answers the failure of the top directory (ENOTEMPTY).
 *
 * `probe(dir)` answers one JSON line naming no part of `dir`. `dir` holds, made beforehand, two
 * trees: `one` (`SKILL.md`, `z`, `b/g`, and `references/e.md` with `references` mode 0o555) and
 * `two` (the same with `a/e.md` for `references`, `a` mode 0o000). The
 * test compiles it as `runtime-ts/src/j94_8_probe.ts` beside `j94_8_base.ts`, so `./oserror.js`
 * and `./pyjson.js` are the runtime's modules (their adapter rows). Node ran it from a scratch
 * directory holding this file, `j94_8_base.ts` stripped to `j94_8_base.js`, and links to
 * `runtime-ts/dist/oserror.js` and `runtime-ts/dist/pyjson.js`:
 *
 *   node -e "import('<scratch>/j94_8_probe.ts')
 *     .then((m) => console.log(JSON.stringify(m.probe(process.argv[1]))))" <dir>
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

import { BaseError, MidError } from './j94_8_base.js';
import { isOsError } from './oserror.js';
import { assignOwn } from './pyjson.js';

export class LeafError extends MidError {
  override name = 'LeafError';
}

function kinds(e: unknown): string[] {
  const out: string[] = [];
  if (e instanceof Error) out.push('Error');
  if (e instanceof BaseError) out.push('BaseError');
  if (e instanceof MidError) out.push('MidError');
  if (e instanceof LeafError) out.push('LeafError');
  return out;
}

function caught(f: () => void): string {
  try {
    f();
    return 'none';
  } catch (e) {
    if (e instanceof LeafError) return `leaf ${e.name}: ${e.message}`;
    if (e instanceof MidError) return `mid ${e.name}: ${e.message}`;
    if (e instanceof BaseError) return `base ${e.name}: ${e.message}`;
    if (isOsError(e)) return `os ${(e as { code?: unknown }).code}`;
    return 'other';
  }
}

function removeAll(p: string): string {
  return caught(() => fs.rmSync(p, { recursive: true, force: true }));
}

export function probe(dir: string): Record<string, unknown> {
  const o: Record<string, unknown> = { a: 1, b: 2, c: 3 };
  const d1 = delete o['b'];
  const d2 = delete o['missing'];
  o['b'] = 4;
  const nested: Record<string, unknown> = { inner: { x: 1, y: 2 } };
  const inner = nested['inner'] as Record<string, unknown>;
  delete inner.x;
  const numeric: Record<string, unknown> = {};
  numeric['7'] = 'seven';
  numeric['k'] = 'kay';
  const d3 = delete numeric[7];
  const proto: Record<string, unknown> = JSON.parse('{"__proto__": 1, "z": 2}');
  const d4 = delete proto['__proto__'];
  const keys: string[] = [];
  for (const k of Object.keys(proto)) keys.push(k);
  const target: Record<string, unknown> = { a: 1, b: 2 };
  assignOwn(target, JSON.parse('{"b": 3, "__proto__": 4, "c": 5}'));
  const abs = ['', '/', '/a', 'a', './a', '//a', 'C:\\a', '\\a'].map((p) => path.isAbsolute(p));
  fs.mkdirSync(path.join(dir, 'real'));
  fs.symlinkSync('real', path.join(dir, 'link'), 'dir');
  fs.symlinkSync('nowhere/\u00e9', path.join(dir, 'dangling'), 'dir');
  const read = [fs.readlinkSync(path.join(dir, 'link')), fs.readlinkSync(path.join(dir, 'dangling'))];
  const linkAgain = caught(() => fs.symlinkSync('real', path.join(dir, 'link'), 'dir'));
  const notALink = caught(() => fs.readlinkSync(path.join(dir, 'real')));
  const copy = Buffer.from(Buffer.from('h\u00e9', 'utf8'));
  fs.writeFileSync(path.join(dir, 'out.bin'), copy);
  const back = fs.readFileSync(path.join(dir, 'out.bin'), 'utf8');
  const rm = [
    removeAll(path.join(dir, 'one')),
    fs.readdirSync(path.join(dir, 'one')).sort().join(','),
    fs.readdirSync(path.join(dir, 'one', 'references')).sort().join(','),
    removeAll(path.join(dir, 'two')),
    fs.readdirSync(path.join(dir, 'two')).sort().join(','),
  ];
  return {
    deleted: [d1, d2, d3, d4],
    o: Object.keys(o).map((k) => `${k}=${String(o[k])}`),
    inner: Object.keys(inner),
    numeric: Object.keys(numeric),
    proto: keys,
    assigned: Object.keys(target).map((k) => `${k}=${String(target[k])}`),
    abs,
    read,
    linkAgain,
    notALink,
    back,
    rm,
    equal: copy.equals(Buffer.from('h\u00e9', 'utf8')),
    errors: [
      kinds(new BaseError('b')),
      kinds(new MidError('m')),
      kinds(new LeafError('l')),
      [new BaseError('b').name, new MidError('m').name, new LeafError('l').name, new LeafError('l').message],
      caught(() => {
        throw new LeafError('leaf thrown');
      }),
      caught(() => {
        throw new MidError('mid thrown');
      }),
      caught(() => {
        throw new BaseError('base thrown');
      }),
      caught(() => {
        throw new Error('plain');
      }),
    ],
  };
}
