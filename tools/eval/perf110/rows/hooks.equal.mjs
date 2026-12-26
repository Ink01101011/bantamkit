#!/usr/bin/env node
// Edges of two arms' `buildWeak`, compared as the bytes the graph file holds, on random logs.
//   node hooks.equal.mjs --base TREE --cand TREE [--logs 200] [--seed 1]
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { rng } from '../profiles.mjs';
import { touchRows } from './hooks.mjs';

const a = Object.fromEntries(process.argv.slice(2).join(' ').split('--').filter(Boolean).map((x) => x.trim().split(' ')));
const load = (tree, rel) => import(pathToFileURL(join(resolve(tree), 'runtime-ts/dist', rel)).href);
const { buildWeak: base } = await load(a.base, 'touch/graph.js');
const { buildWeak: cand } = await load(a.cand, 'touch/graph.js');
const { dumpIndex } = await load(a.base, 'storage/hotindex.js');

let edges = 0;
let differ = 0;
const compare = (rows) => {
  const [x, y] = [dumpIndex(base(rows)), dumpIndex(cand(rows))];
  edges += (x.match(/\[/g) ?? []).length;
  if (x !== y) differ++;
};
const logs = Number(a.logs ?? 200);
for (let n = 0; n < logs; n++) {
  const r = rng(Number(a.seed ?? 1) * 100_003 + n);
  const int = (k) => Math.floor(r() * k);
  const names = ['a', 'é', 'ก', '__proto__', 'constructor', '\u{1f600}', '\uffff', ''];
  const top = [30, 200, 2000][int(3)];
  const seq = () => {
    const q = r();
    if (q < 0.03) return [null, '7', 1.5, true, undefined][int(5)]; // a malformed ordinal
    if (q < 0.05) return -int(50);
    // Past 2^53 in one log of ten: neighbours round to one another.
    return n % 10 === 0 && q < 0.3 ? 2 ** 53 - 20 + int(60) * (1 + int(2)) : int(top); // duplicates and any order
  };
  const rows = Array.from({ length: 20 + int(500) }, () => {
    const s = seq();
    const row = { session: r() < 0.02 ? 5 : `s${int(1 + (n % 7))}`, seq: s, ts: r() < 0.02 ? null : `2026-11-01T00:00:${String(int(60)).padStart(2, '0')}Z` };
    if (r() < 0.35) return { ...row, op: 'use', fact: r() < 0.02 ? 1 : `${names[int(8)]}${int(6)}` };
    const touch = { ...row, op: ['read', 'edit', 'write', 'other'][int(4)], path: r() < 0.02 ? null : `${names[int(8)]}/${int(12)}` };
    return r() < 0.4 ? { ...touch, via: r() < 0.9 ? 'bash-turn' : 'x', from: r() < 0.9 && typeof s === 'number' ? s - int(120) : seq() } : touch;
  });
  compare(rows);
}
for (const shape of ['real', '1000', '10000']) compare(touchRows(shape));
console.log(JSON.stringify({ case: 'weak-edges-equal', logs: logs + 3, edges, differ }));
process.exit(differ ? 1 : 0);
