/**
 * The files of an index of rows under real processes: a writer killed after each file of a change, and writers and
 * readers at once (`RowIndex.refresh` and `view`).
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';

import { SHARDS } from '../dist/storage/indexdoc.js';
import { RowIndex } from '../dist/storage/rowindex.js';
import { readAll } from '../dist/storage/rowpatch.js';

const scratch = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'rowrace-')));
after(() => fs.rmSync(scratch, { recursive: true, force: true }));
const DIST = pathToFileURL(join(import.meta.dirname, '..', 'dist')).href;

/** What every process here has: a source of files whose text is their description, and the way to write one. */
const SHARED = `
import fs from 'node:fs';
export function sourceOf(facts) {
  return {
    listing: () => fs.readdirSync(facts).filter((f) => f.endsWith('.md')).sort().flatMap((f) => {
      try {
        const st = fs.statSync(facts + '/' + f, { bigint: true });
        return [[f, st.mtimeNs.toString(), Number(st.size)]];
      } catch { return []; }
    }),
    parse: (f) => {
      try {
        return { file: f, name: f.slice(0, -3), description: fs.readFileSync(facts + '/' + f, 'utf8'), type: 'user', keywords: [], links: [], tags: [], refs: [], loose: false };
      } catch { return 'gone'; }
    },
    dirMtime: () => fs.statSync(facts, { bigint: true }).mtimeNs.toString(),
  };
}
export function put(facts, name, text) {
  // Beside the folder: a change moves it once.
  fs.writeFileSync(facts + '.' + name, text);
  fs.renameSync(facts + '.' + name, facts + '/' + name + '.md');
}
`;
fs.writeFileSync(join(scratch, 'shared.mjs'), SHARED);
const { sourceOf, put } = await import(pathToFileURL(join(scratch, 'shared.mjs')).href);

function store(n) {
  const root = fs.mkdtempSync(join(scratch, 's-'));
  const facts = join(root, 'facts');
  fs.mkdirSync(facts);
  for (let i = 0; i < n; i += 1) put(facts, `f${i}`, `alpha w${i % 7} tail${i}`);
  const stem = join(root, 'index', 'x.v6');
  const open = () => new RowIndex(stem, 'facts', '/src', sourceOf(facts));
  return { root, facts, stem, open };
}

const code = (s, body) => `
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { RowIndex } from '${DIST}/storage/rowindex.js';
import { sourceOf, put } from '${pathToFileURL(join(scratch, 'shared.mjs')).href}';
const facts = ${JSON.stringify(s.facts)};
const index = new RowIndex(${JSON.stringify(s.stem)}, 'facts', '/src', sourceOf(facts));
${body}`;
const node = ['--input-type=module', '-e'];

function answers(index) {
  const view = index.view(['alpha', 'w3', 'neu', 'eins', 'tail3']);
  const runs = [...view.runs].map(([t, run]) => {
    const got = [];
    for (let j = 0; j < run.length; j += 3) for (let k = 0; k < run[j + 1]; k += 1) got.push(view.cols.name[run[j] + k]);
    return [t, got.sort()];
  });
  return { live: view.live, total: view.total, runs, docs: [...index.sure(() => index.docs())] };
}

function built(s) {
  const index = new RowIndex(join(s.root, 'none'), 'facts', '/src');
  index.build(...readAll(sourceOf(s.facts), ''));
  return answers(index);
}

test('a writer killed after each file of a change: the next reader and the next writer are right', { skip: process.platform === 'win32' && 'the kill is by SIGKILL' }, () => {
  const s = store(150);
  s.open().refresh();
  const lock = `${s.stem}.head.lock`;
  const held = s.open();
  held.refresh();
  let killed = 0;
  let waited = 0;
  for (let at = 1; ; at += 1) {
    // Killed as soon as the \`at\`-th file of the index is in its place.
    const done = spawnSync(process.execPath, [...node, code(s, `
      put(facts, 'neu${at}', 'neu eins alpha w3 x${at}');
      const rename = fs.renameSync;
      let n = 0;
      fs.renameSync = (from, to) => { rename(from, to); if ((n += 1) === ${at}) { process.kill(process.pid, 'SIGKILL'); for (;;); } };
      syncBuiltinESMExports();
      index.refresh();`)], { encoding: 'utf8' });
    if (done.signal !== 'SIGKILL') {
      assert.equal(done.status, 0, done.stderr);
      break;
    }
    killed += 1;
    assert.equal(fs.existsSync(lock), true, 'the lock is left');
    const started = performance.now();
    if (at !== 2) fs.rmSync(lock);
    const reader = s.open();
    reader.refresh();
    if (at === 2) {
      waited = performance.now() - started;
      assert.equal(fs.existsSync(lock), true, 'not ten seconds old: gone on without it');
      fs.rmSync(lock);
    }
    const want = built(s);
    assert.deepEqual(answers(reader), want, `killed after file ${at}: a fresh reader`);
    held.refresh();
    assert.deepEqual(answers(held), want, `killed after file ${at}: a reader that held the index`);
    put(s.facts, `more${at}`, `alpha more${at}`);
    const writer = s.open();
    writer.refresh();
    assert.deepEqual(answers(writer), built(s), `killed after file ${at}: a writer`);
  }
  assert.ok(killed >= 4 && killed <= SHARDS + 3, `parts, documents and the head: ${killed}`);
  assert.ok(waited >= 1900 && waited < 9000, `the lock was waited out once: ${waited} ms`);
});

/** A process of its own; what it prints as JSON. */
const run = (s, body) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, [...node, code(s, body)], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  let err = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { err += d; });
  child.on('close', (status) => (status === 0 ? resolve(JSON.parse(out)) : reject(new Error(err))));
});

test('four writers and two readers at once: nothing lost, nothing wrong, nothing built that need not be', async () => {
  for (let round = 0; round < 3; round += 1) {
    const s = store(300);
    assert.equal(s.open().refresh(), 'rebuilt');
    const stop = join(s.root, 'stop');
    const writers = Array.from({ length: 4 }, (_, p) => run(s, `
      let wrong = 0;
      const there = (mark, name) => { index.refresh(); const v = index.view([mark]); const at = v.rowOf(name); const r = v.runs.get(mark); return at >= 0 && r !== undefined && r[0] === at && r[1] === 1; };
      for (let i = 0; i < 40; i += 1) {
        put(facts, 'p${p}-' + i, 'own${p} mark${p}x' + i + ' zebra' + i);
        if (!there('mark${p}x' + i, 'p${p}-' + i)) wrong += 1;
        if (i % 5 === 4) {
          fs.rmSync(facts + '/p${p}-' + (i - 2) + '.md');
          index.refresh();
          if (index.view(['mark${p}x' + (i - 2)]).runs.size > 0) wrong += 1;
        }
      }
      console.log(JSON.stringify({ wrong, builds: index.builds, patches: index.patches }));`));
    const readers = Array.from({ length: 2 }, () => run(s, `
      let wrong = 0, reads = 0;
      while (!fs.existsSync(${JSON.stringify(stop)})) {
        index.refresh();
        const v = index.view(['tail7', 'w3', 'alpha']);
        const w3 = v.runs.get('w3');
        let n = 0;
        for (let j = 0; j < w3.length; j += 3) for (let k = 0; k < w3[j + 1]; k += 1) n += v.cols.name[w3[j] + k].startsWith('f') ? 1 : 1000;
        if (v.runs.get('tail7')[0] !== v.rowOf('f7') || n !== 43 || v.live < 300) wrong += 1;
        if (index.sure(() => index.doc('f9')).description !== 'alpha w2 tail9') wrong += 1;
        reads += 1;
      }
      console.log(JSON.stringify({ wrong, reads, builds: index.builds, patches: index.patches }));`));
    let done;
    try {
      done = await Promise.all(writers);
    } finally {
      fs.writeFileSync(stop, '');
    }
    const read = await Promise.all(readers);
    const all = [...done, ...read];
    const tag = `round ${round}: ${JSON.stringify(all)}`;
    assert.deepEqual(all.map((x) => [x.wrong, x.builds]), all.map(() => [0, 0]), tag);
    assert.ok(read.every((x) => x.reads > 10), tag);
    const patches = all.reduce((n, x) => n + x.patches, 0);
    assert.ok(patches > 0 && patches <= 4 * 48, `${patches} patches for 192 changes`);
    const index = s.open();
    index.refresh();
    assert.equal(index.builds, 0);
    assert.equal(index.view([]).live, 300 + 4 * 32);
    assert.deepEqual(answers(index), built(s));
    assert.equal(fs.existsSync(`${s.stem}.head.lock`), false);
  }
});
