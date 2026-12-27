/**
 * An index of rows brought up to its files (`src/storage/rowpatch.ts`, `RowIndex.refresh` and `sure`): a patched index
 * answers as one just built, and what makes it build whole. `storage-rowpatch-race.test.mjs` has the processes,
 * `tests/python/test_storage_rowpatch.py` compares Node and Python.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { tokens } from '../dist/memory/store.js';
import { HotIndex } from '../dist/storage/hotindex.js';
import { shardOf } from '../dist/storage/indexdoc.js';
import { headOf, headText } from '../dist/storage/indexhead.js';
import { RowIndex } from '../dist/storage/rowindex.js';
import { DamagedPart, printed } from '../dist/storage/rowparts.js';
import { readAll } from '../dist/storage/rowpatch.js';

const scratch = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'rowpatch-')));
after(() => fs.rmSync(scratch, { recursive: true, force: true }));

function random(seed) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const below = (n) => Math.floor(next() * n);
  return { chance: (p) => next() < p, below, of: (list) => list[below(list.length)] };
}

/** The facts under `root` as the index in use lists and reads them. */
function filesOf(root) {
  const facts = join(root, 'facts');
  const hot = new HotIndex(root, 'facts', scratch, join(root, 'unused'));
  return {
    listing: () => fs.readdirSync(facts).filter((f) => f.endsWith('.md')).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))).map((f) => {
      const st = fs.statSync(join(facts, f), { bigint: true });
      return [f, st.mtimeNs.toString(), Number(st.size)];
    }),
    parse: (f) => hot.parse(join(facts, f)),
    dirMtime: () => fs.statSync(facts, { bigint: true }).mtimeNs.toString(),
  };
}

const front = (name, description, more = '') => `---\nname: ${name}\ndescription: ${description}\ntype: project\n${more}---\nbody\n`;

/** A store of its own with `texts` (file -> text), and an index of it. */
function store(texts) {
  const root = fs.mkdtempSync(join(scratch, 's-'));
  fs.mkdirSync(join(root, 'facts'));
  fs.mkdirSync(join(root, 'index'));
  const put = (file, text) => {
    fs.writeFileSync(join(root, 'new'), text);
    fs.renameSync(join(root, 'new'), join(root, 'facts', file));
  };
  for (const [file, text] of Object.entries(texts)) put(file, text);
  const files = filesOf(root);
  const stem = join(root, 'index', 'x.v6');
  const open = () => new RowIndex(stem, 'facts', '/src', files);
  return { root, files, stem, open, put, drop: (file) => fs.rmSync(join(root, 'facts', file)) };
}

const sorted = (m) => [...m].sort((a, b) => (a[0] < b[0] ? -1 : 1));
const QUERY = ['alpha', 'beta', 'gamma', 'was', 'ไท', 'n1', 'n2', 'absent', '10'];

/** Every answer, the rows a view speaks of turned into names. */
function answers(x) {
  const names = [...x.names().keys()].sort();
  const view = x.view(QUERY);
  const runs = sorted(view.runs).map(([t, run]) => {
    const got = [];
    for (let j = 0; j < run.length; j += 3) for (let k = 0; k < run[j + 1]; k += 1) got.push([view.cols.name[run[j] + k], run[j + 2]]);
    return [t, got.sort((a, b) => (a[0] < b[0] ? -1 : 1))];
  });
  const cols = names.filter((n) => n !== '').map((n) => {
    const row = view.rowOf(n);
    return [n, view.cols.name[row], view.cols.file[row], view.cols.length[row], view.cols.types[view.cols.type[row]], view.cols.stale.includes(row)];
  });
  return {
    names, runs, cols, live: view.live, total: view.total, docs: [...x.docs()], lens: names.map((n) => x.lens(n)), fileOf: names.map((n) => x.fileOf(n)),
    postings: sorted(x.postings()), df: sorted(x.df()), avgdl: x.avgdl(), skipped: sorted(x.skipped), loose: x.loose,
    words: sorted(x.queryWords(QUERY, tokens)).map(([w, n]) => [w, [...n].sort()]),
  };
}

/** What a fresh build of the same files answers. */
function built(s) {
  const x = new RowIndex(join(s.root, 'none', 'x.v6'), 'facts', '/src');
  x.build(...readAll(s.files, ''));
  return answers(x);
}

/** What the index in use answers, where it speaks of the same things. */
function hotAnswers(s) {
  const hot = new HotIndex(s.root, 'facts', scratch, fs.mkdtempSync(join(scratch, 'h-')));
  hot.refresh();
  return {
    names: [...hot.names().keys()].sort(), docs: sorted(hot.docs()), postings: sorted(hot.postings()), df: sorted(hot.df()), avgdl: hot.avgdl(),
    total: hot.lensTotal(), skipped: sorted(hot.skipped), loose: hot.loose,
  };
}

const WORDS = ['alpha', 'beta', 'gamma', 'delta', '10', 'ไทย', '日本語', '__proto__', 'é', 'was'];

test('200 series of 25 changes: the patched index, held and read, answers as a fresh build', () => {
  const seen = { fresh: 0, patched: 0, rebuilt: 0 };
  for (let seed = 1; seed <= 200; seed += 1) {
    const r = random(seed);
    const text = (name) => {
      const words = Array.from({ length: r.below(6) }, () => r.of(WORDS)).join(' ');
      const keys = r.chance(0.4) ? `keywords: [${r.of(WORDS)}, k${r.below(4)}]\n` : '';
      return front(name, JSON.stringify(words), keys).replace('type: project', `type: ${r.of(['project', 'user', 'odd'])}`).replace('body', `body [[n1]] a/${r.below(9)}.ts`);
    };
    const first = r.of([0, 1, 8, 20, 40]);
    const s = store(Object.fromEntries(Array.from({ length: first }, (_, i) => [`n${i}.md`, text(`n${i}`)])));
    const held = s.open();
    held.refresh();
    let made = first;
    for (let step = 0; step < 25; step += 1) {
      const all = fs.readdirSync(join(s.root, 'facts'));
      const some = all.length === 0 ? 'n0.md' : r.of(all);
      let mode = 'fast';
      const what = r.of(['save', 'save', 'save', 'update', 'update', 'archive', 'archive', 'edit', 'rename', 'duplicate', 'noname', 'malformed', 'loose', 'many', 'most', 'none']);
      if (what === 'save') s.put(`n${(made += 1)}.md`, text(`n${made}`));
      else if (what === 'update') s.put(some, text(some.slice(0, -3)));
      else if (what === 'archive' && all.length > 0) s.drop(some);
      else if (what === 'edit' && all.length > 0) {
        fs.writeFileSync(join(s.root, 'facts', some), text(some.slice(0, -3)));
        mode = 'full';
      } else if (what === 'rename' && all.length > 0) fs.renameSync(join(s.root, 'facts', some), join(s.root, 'facts', `${r.of(['a', 'z'])}${(made += 1)}.md`));
      else if (what === 'duplicate') s.put(`${r.of(['a', 'z'])}${(made += 1)}.md`, text(some.slice(0, -3)));
      else if (what === 'noname' && r.chance(0.4)) s.put('noname.md', text('""'));
      else if (what === 'malformed') s.put(some, 'no fact\n');
      else if (what === 'loose') s.put(`l${(made += 1)}.md`, text(String(r.below(20))));
      else if (what === 'many') for (let i = r.below(9); i > 0; i -= 1) s.put(`n${(made += 1)}.md`, text(`n${made}`));
      else if (what === 'most') for (const f of all) if (r.chance(0.8)) s.drop(f);
      seen[held.refresh(mode)] += 1;
      const tag = `seed ${seed}, step ${step}: ${what}`;
      const want = built(s);
      assert.deepEqual(answers(held), want, `${tag}, held`);
      const second = s.open();
      assert.equal(second.refresh(), 'fresh', tag);
      assert.deepEqual(answers(second), want, `${tag}, read`);
      if (step % 5 === 4) {
        const { names, docs, postings, df, avgdl, total, skipped, loose } = want;
        assert.deepEqual({ names, docs: sorted(docs), postings, df, avgdl, total, skipped, loose }, hotAnswers(s), `${tag}, the index in use`);
      }
    }
  }
  assert.ok(seen.patched > 2500 && seen.rebuilt > 100 && seen.fresh > 100, JSON.stringify(seen));
});

const many = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`n${i}.md`, front(`n${i}`, `alpha w${i % 7} tail${i}`)]));

/** `index` meets a change and must build whole, once; then it answers as a fresh build. */
function buildsWhole(s, index, change, what) {
  const { builds, patches } = index;
  change();
  assert.equal(index.refresh(), 'rebuilt', what);
  assert.deepEqual([index.builds - builds, index.patches - patches], [1, 0], what);
  assert.deepEqual(answers(index), built(s), what);
  s.put('later.md', front('later', 'alpha later'));
  assert.equal(index.refresh(), 'patched', `${what}: the next change`);
  s.drop('later.md');
  index.refresh();
}

test('what makes the index build whole, and nothing else does', () => {
  const s = store(many(140));
  const head = `${s.stem}.head`;
  s.open().refresh();
  let n = 0;
  const change = () => s.put(`more${(n += 1)}.md`, front(`more${n}`, `alpha w3 more${n}`));
  /** The head as data, changed, written with its print right. */
  const rewrite = (edit, kind = 'facts', source = '/src') => {
    const h = headOf(fs.readFileSync(head, 'utf8'), 'facts', '/src');
    edit(h);
    fs.writeFileSync(head, headText(h, kind, source));
  };
  const line2 = (from, to) => {
    const body = fs.readFileSync(head, 'utf8').slice(17);
    assert.ok(body.includes(from), from);
    fs.writeFileSync(head, printed(body.replace(from, to)));
  };
  /** A part changed, its print and the head's name for it right. */
  const part = (key, edit) => {
    const text = printed(edit(fs.readFileSync(`${s.stem}.${key}`, 'utf8').slice(17)));
    fs.writeFileSync(`${s.stem}.${key}`, text);
    rewrite((h) => { (key[0] === 'p' ? h.posts : h.blocks)[Number(key.slice(1))] = text.slice(0, 16); });
  };
  const p = `p${shardOf('alpha')}`;
  const harms = {
    'no head': () => fs.rmSync(head),
    'another version': () => line2('"version":6', '"version":7'),
    'another kind': () => rewrite(() => {}, 'native'),
    'another source': () => rewrite(() => {}, 'facts', '/other'),
    'another boost': () => line2('"boost":[', '"boost":[9,'),
    'a head of another shape': () => rewrite((h) => h.cols.file.pop()),
    'a head cut': () => fs.truncateSync(head, 200),
    'postings gone': () => fs.rmSync(`${s.stem}.${p}`),
    'postings cut': () => fs.truncateSync(`${s.stem}.${p}`, 40),
    'postings changed': () => fs.writeFileSync(`${s.stem}.${p}`, fs.readFileSync(`${s.stem}.${p}`, 'utf8').replace('alpha', 'alphb')),
    'documents gone': () => fs.rmSync(`${s.stem}.d0`),
    'documents cut': () => fs.truncateSync(`${s.stem}.d1`, 40),
    'documents changed': () => fs.writeFileSync(`${s.stem}.d0`, fs.readFileSync(`${s.stem}.d0`, 'utf8').replace('alpha', 'alphb')),
    'a name twice': () => rewrite((h) => { h.cols.name[3] = h.cols.name[2]; }),
    'a run out of order': () => part(p, (t) => t.replace(/alpha\t.*/, 'alpha\t5,1,1,2,1,1')),
  };
  for (const [what, harm] of Object.entries(harms)) {
    harm();
    buildsWhole(s, s.open(), change, what);
  }
  // A document changes, whose row the postings do not have.
  part(p, (t) => t.replace(/alpha\t.*\n/, ''));
  buildsWhole(s, s.open(), () => s.put('n5.md', front('n5', 'beta')), 'a row without its term');

  // The document without a name: when it comes, while it is there, and when it goes.
  const index = s.open();
  index.refresh();
  const builds = index.builds;
  s.put('x.md', front('""', 'alpha apart'));
  assert.equal(index.refresh(), 'rebuilt');
  assert.deepEqual(answers(index), built(s));
  assert.equal(index.refresh('full'), 'fresh', 'nothing moved');
  change();
  assert.equal(index.refresh(), 'rebuilt');
  s.drop('x.md');
  assert.equal(index.refresh(), 'rebuilt');
  change();
  assert.equal(index.refresh(), 'patched');
  assert.equal(index.builds - builds, 3);
  assert.deepEqual(answers(index), built(s));
});

test('a store emptied by and by does not keep its rows', () => {
  const s = store(many(300));
  const index = s.open();
  index.refresh();
  let live = 300;
  const names = Object.keys(many(300));
  const drop = (n) => {
    for (const f of names.splice(0, n)) s.drop(f);
    live -= n;
    return index.refresh();
  };
  for (let i = 0; i < 5; i += 1) assert.equal(drop(30), 'patched');
  assert.equal(index.view([]).cols.name.length, 300, 'half of the rows free');
  assert.equal(drop(1), 'rebuilt');
  assert.equal(index.view([]).cols.name.length, live);
  while (live > 40) assert.equal(drop(9), 'patched', 'under 256 rows free rows stay');
  assert.deepEqual(answers(index), built(s));
});

test('more changed files than a patch is worth are built whole', () => {
  const s = store(many(100));
  const index = s.open();
  index.refresh();
  const touch = (n) => {
    for (let i = 0; i < n; i += 1) s.put(`n${i}.md`, front(`n${i}`, `alpha again${i} ${n}`));
    return index.refresh();
  };
  assert.equal(touch(20), 'patched');
  assert.deepEqual(answers(index), built(s));
  assert.equal(touch(21), 'rebuilt');
  assert.deepEqual(answers(index), built(s));
});

test('a name keeps its row, and a free one goes to the next name', () => {
  const s = store(many(20));
  const index = s.open();
  index.refresh();
  const was = index.view(['alpha']);
  const at = was.rowOf('n5');
  s.drop('n5.md');
  s.put('n7.md', front('n7', 'other'));
  index.refresh();
  s.put('new.md', front('new', 'alpha'));
  index.refresh();
  const now = index.view(['alpha']);
  assert.equal(now.rowOf('new'), at);
  assert.equal(now.rowOf('n7'), was.rowOf('n7'));
  assert.deepEqual([was.rowOf('n5'), was.rowOf('new'), was.cols.name[at], was.live], [at, -1, 'n5', 20], 'the view given before');
});

test('a TypeError on the way is thrown: nothing is written, and no whole build tries again', () => {
  const s = store(many(10));
  const index = s.open();
  index.refresh();
  const before = fs.readFileSync(`${s.stem}.head`, 'utf8');
  const parse = s.files.parse;
  // `patchPart` throws it for a term no line can hold. The words of a text are never such a term, so the source throws it.
  s.files.parse = () => { throw new TypeError('invalid term'); };
  s.put('n1.md', front('n1', 'changed'));
  for (let i = 0; i < 3; i += 1) assert.throws(() => index.refresh(), TypeError);
  assert.deepEqual([index.builds, index.patches], [1, 0]);
  assert.equal(fs.readFileSync(`${s.stem}.head`, 'utf8'), before);
  assert.equal(fs.existsSync(`${s.stem}.head.lock`), false);
  s.files.parse = parse;
  assert.equal(index.refresh(), 'patched');
  assert.deepEqual(answers(index), built(s));
});

test('a read that meets a damaged part takes the newer head, else builds, else says there is no index', () => {
  const s = store(many(30));
  s.open().refresh();
  const [reader, writer] = [s.open(), s.open()];
  assert.equal(reader.refresh(), 'fresh');
  s.put('new.md', front('new', 'alpha'));
  assert.equal(writer.refresh(), 'patched');
  const view = reader.view(['alpha']);
  assert.ok(view.rowOf('new') >= 0 && view.live === 31);
  assert.equal(reader.builds, 0, 'the newer head was enough');

  for (const key of [`p${shardOf('alpha')}`, 'd0']) {
    const index = s.open();
    index.refresh();
    fs.rmSync(`${s.stem}.${key}`);
    const got = key === 'd0' ? index.sure(() => index.docs()).size : index.view(['alpha']).live;
    assert.deepEqual([got, index.builds], [31, 1], key);
    assert.equal(fs.existsSync(`${s.stem}.${key}`), true);
  }

  const index = s.open();
  let asked = 0;
  assert.equal(index.sure(() => { asked += 1; throw new DamagedPart('x'); }), null);
  assert.deepEqual([asked, index.builds], [3, 1], 'the head on disk, then a build');
  assert.throws(() => index.sure(() => { throw new TypeError('x'); }), TypeError);
});

test('where nothing can be written the index is held, and an old head on disk is not taken for a newer one', { skip: process.getuid?.() === 0 }, () => {
  const s = store(many(30));
  s.open().refresh();
  const index = s.open();
  index.refresh();
  s.put('new.md', front('new', 'alpha'));
  fs.rmSync(`${s.stem}.p${shardOf('w3')}`);
  fs.chmodSync(join(s.root, 'index'), 0o500);
  try {
    index.refresh();
    const view = index.view(['alpha', 'w3']);
    assert.ok(view.rowOf('new') >= 0 && view.runs.has('w3'));
    assert.deepEqual(answers(index), built(s));
  } finally {
    fs.chmodSync(join(s.root, 'index'), 0o700);
  }
  assert.notEqual(index.refresh(), undefined);
  assert.deepEqual(answers(index), built(s));
});

test('an index older than ten minutes looks at every file', () => {
  const s = store(many(10));
  const index = s.open();
  index.refresh();
  fs.writeFileSync(join(s.root, 'facts', 'n1.md'), front('n1', 'edited in place'));
  assert.equal(index.refresh(), 'fresh');
  const now = Date.now;
  try {
    Date.now = () => now() + 599_000;
    assert.equal(index.refresh(), 'fresh');
    Date.now = () => now() + 601_000;
    assert.equal(index.refresh(), 'patched');
    assert.equal(index.refresh(), 'fresh');
    assert.equal(index.doc('n1').description, 'edited in place');
  } finally {
    Date.now = now;
  }
});
