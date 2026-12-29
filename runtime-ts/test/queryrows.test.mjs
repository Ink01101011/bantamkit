/**
 * Saved queries held between recalls: `layerQueries` answers what `layerTerms` answers for the same
 * files, whatever happened to them in between. The same cases as tests/python/test_queryrows.py.
 */
import './_sandbox.mjs';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import * as Q from '../dist/memory/queries.js';
import { layerQueries } from '../dist/memory/queryrows.js';

const beds = [];
after(() => beds.forEach((t) => fs.rmSync(t, { recursive: true, force: true })));

const SAVED = {
  alpha: ['deploy to staging', 'how do I deploy'],
  beta: ['npm registry token', 'deploy deploy deploy'],
  10: ['release the npm package'],
  9: ['staging registry'],
  orphan: ['deploy an orphan'],
  '': ['deploy without a name'],
  thai: ['ภาษาไทยล้วน'],
};
const entries = (saved) => new Map(Object.entries(saved).map(([n, qs]) => [n, qs === null ? null : [qs, '']]));

function bed(saved = SAVED) {
  const t = fs.mkdtempSync(join(tmpdir(), 'queryrows-'));
  beds.push(t);
  process.env.BANTAMKIT_INDEX_DIR = join(t, 'index');
  const home = join(t, 'home');
  const root = join(t, 'store');
  fs.mkdirSync(home);
  fs.mkdirSync(root);
  const side = Q.sidecarPath(home, root);
  Q.writeEntries(side, entries(saved));
  return { t, home, root, side, cache: Q.termsPath(home, root), ask: () => layerQueries(home, root) };
}

const POOLS = [
  [],
  ['10', '9', 'alpha', 'beta', 'nobody', 'thai'],
  ['', '10', '9', 'alpha', 'beta'],
  ['beta', '', 'alpha', '9', '', 'nobody', 'alpha', '10'], // not in name order, two names twice
];
const PROBES = ['deploy', 'npm', 'staging', 'registry', 'release', 'kilo', 'zulu', 'absent', 'constructor'];

/** `got` against the rows of `layerTerms`, over every pool, with and without free rows. */
function same(got, want) {
  if (want.size === 0) return assert.equal(got, null);
  const terms = new Set(PROBES);
  for (const [w] of want.values()) for (const t of w.keys()) terms.add(t);
  for (const names of POOLS) {
    for (const free of [undefined, false, true]) {
      const rows = names.map((n) => (free && n === '' ? null : (want.get(n) ?? null)));
      const side = got.side(names, free);
      assert.equal(side.total, rows.reduce((sum, r) => sum + (r === null ? 0 : r[1]), 0));
      const lengths = [-1];
      side.lengths(lengths);
      assert.deepEqual(lengths, [-1, ...rows.map((r) => (r === null ? 0 : r[1]))]);
      assert.deepEqual(names.map((_, i) => side.lengthOf(i)), lengths.slice(1));
      for (const t of terms) {
        const runs = [];
        rows.forEach((r, i) => r !== null && r[0].has(t) && runs.push(i + 100, 1, r[0].get(t)));
        const into = [7];
        assert.equal(side.runs(t, 100, into), runs.length / 3, t);
        assert.deepEqual(into, [7, ...runs], t);
      }
    }
  }
  for (const n of [...want.keys(), 'nobody']) {
    const row = got.row(n);
    assert.equal(row === null, !want.has(n));
    if (row !== null) assert.deepEqual(new Map([...row[0].keys()].map((t) => [t, row[0].get(t)])), new Map([...want.get(n)[0].keys()].map((t) => [t, want.get(n)[0].get(t)])));
  }
}

const bytes = (p) => (fs.existsSync(p) ? fs.readFileSync(p, 'latin1') : null);

/** One recall of the bed, checked; the cache file must be as `layerTerms` leaves it. */
function check(b) {
  const got = b.ask();
  const left = bytes(b.cache);
  const want = Q.layerTerms(b.home, b.root);
  assert.equal(left, bytes(b.cache), 'the cache file is the one layerTerms leaves');
  same(got, want);
  return got;
}

/** `change` after 0 to 4 recalls: nothing held, held but not used again, held with the table made. */
function changed(name, change, saved = SAVED) {
  for (let before = 0; before <= 4; before += 1) {
    test(`${name}, after ${before} recalls`, () => {
      const b = bed(saved);
      for (let i = 0; i < before; i += 1) check(b);
      change(b);
      for (let i = 0; i < 4; i += 1) check(b);
    });
  }
}

/** Another valid cache of the same sidecar, in a file of its own, of equal size and mtime where it can be. */
function replaceCache(b, facts) {
  if (!fs.existsSync(b.cache)) Q.layerTerms(b.home, b.root);
  const sha = createHash('sha1').update(fs.readFileSync(b.side)).digest('hex');
  const was = fs.statSync(b.cache);
  const next = `${b.cache}.next`;
  fs.writeFileSync(next, facts === null ? bytes(b.cache).replace('"deploy",3', '"deploy",4') : `{"facts":${facts},"sidecar":"${sha}","v":1}`, 'latin1');
  fs.utimesSync(next, was.atime, was.mtime);
  fs.renameSync(next, b.cache);
}

changed('nothing changes', () => {});
changed('the sidecar is changed', (b) => Q.writeEntries(b.side, entries({ alpha: null, beta: ['kilo'], nobody: ['zulu deploy'] })));
changed('the sidecar is cut', (b) => fs.truncateSync(b.side, fs.statSync(b.side).size - 9));
changed('the sidecar is empty', (b) => fs.writeFileSync(b.side, ''));
changed('the sidecar has no entry left', (b) => Q.writeEntries(b.side, new Map(Object.keys(SAVED).map((n) => [n, null]))));
changed('the sidecar is deleted', (b) => fs.rmSync(b.side));
changed('the cache is changed in place', (b) => {
  Q.layerTerms(b.home, b.root);
  fs.writeFileSync(b.cache, `${bytes(b.cache).replace('"deploy",3', '"deploy",40')}`, 'latin1');
});
changed('the cache is cut', (b) => fs.existsSync(b.cache) && fs.truncateSync(b.cache, 40));
changed('the cache is deleted', (b) => fs.rmSync(b.cache, { force: true }));
changed('the cache is replaced by one of equal size and time', (b) => replaceCache(b, null));
changed('the cache is replaced by one with a count of 0, a term twice and a length of 0', (b) =>
  replaceCache(b, '{"alpha":[3,["deploy",0,"kilo",2.0,"kilo",5]],"beta":[0,["deploy",-0]],"thai":[-0,[]],"orphan":[9,["deploy",9]]}'));
changed('the cache is replaced by one without an entry', (b) => replaceCache(b, '{}'));
changed('only an orphan has queries', () => {}, { orphan: ['deploy'] });

for (const before of [0, 1, 3]) {
  test(`a sidecar that appears after ${before} recalls is seen by the next one`, () => {
    const b = bed();
    fs.rmSync(b.side);
    for (let i = 0; i < before; i += 1) assert.equal(b.ask(), null);
    Q.writeEntries(b.side, entries(SAVED));
    assert.notEqual(check(b), null);
  });
}

test('entries are held while the files are the same, and only then', () => {
  const b = bed();
  b.ask(); // writes the cache
  const held = b.ask();
  assert.equal(b.ask(), held);
  assert.equal(held.side(POOLS[1]), held.side([...POOLS[1]])); // equal names in a new array
  replaceCache(b, null);
  assert.notEqual(b.ask(), held);
});

test('a pool that changes its array of names in place gets rows of its own', () => {
  const b = bed();
  const got = b.ask();
  const names = [...POOLS[1]];
  assert.equal(got.side(names).lengthOf(4), 0);
  names[4] = 'beta';
  assert.equal(got.side(names).lengthOf(4), got.row('beta')[1]);
});

test('at most eight stores are held, and a ninth is answered', () => {
  const all = Array.from({ length: 9 }, (_, i) => bed({ alpha: [`deploy ${'kilo '.repeat(i + 1)}`] }));
  const ask = (b) => {
    process.env.BANTAMKIT_INDEX_DIR = join(b.t, 'index');
    return check(b);
  };
  for (const b of all) ask(b);
  const first = all.map(ask);
  const again = [...all.keys()].reverse().map((i) => ask(all[i]) === first[i]);
  assert.ok(again.includes(true));
  assert.ok(again.includes(false));
});

/** Run `body` with `seen(path)` called after each whole read of a file, by its path or its descriptor. */
function watched(seen, body) {
  const real = fs.readFileSync;
  const open = fs.openSync;
  const paths = new Map();
  fs.openSync = (p, ...rest) => {
    const fd = open(p, ...rest);
    paths.set(fd, String(p));
    return fd;
  };
  fs.readFileSync = (p, ...rest) => {
    const out = real(p, ...rest);
    seen(typeof p === 'number' ? paths.get(p) : String(p));
    return out;
  };
  syncBuiltinESMExports();
  try {
    return body();
  } finally {
    fs.readFileSync = real;
    fs.openSync = open;
    syncBuiltinESMExports();
  }
}

test('the sidecar is read once per recall', () => {
  const b = bed();
  const counts = [];
  const recall = () => {
    let n = 0;
    watched((p) => (n += p === b.side ? 1 : 0), b.ask);
    counts.push(n);
  };
  recall(); // no cache yet
  recall(); // read from the cache
  recall(); // held
  fs.rmSync(b.cache);
  recall();
  Q.writeEntries(b.side, entries({ beta: ['kilo'] }));
  recall();
  assert.deepEqual(counts, [1, 1, 1, 1, 1]);
});

for (const cacheOf of ['neither', 'the old bytes', 'the young bytes']) {
  test(`a sidecar that changes during a recall and gets its old bytes back later, the cache of ${cacheOf}`, () => {
    const b = bed({ alpha: ['zulu'] });
    const old = fs.readFileSync(b.side);
    if (cacheOf === 'the old bytes') Q.layerTerms(b.home, b.root);
    Q.writeEntries(b.side, entries({ alpha: null, beta: ['kilo'] }));
    const young = fs.readFileSync(b.side);
    if (cacheOf === 'the young bytes') Q.layerTerms(b.home, b.root);
    fs.writeFileSync(b.side, old);
    let reads = 0;
    const during = watched((p) => {
      if (p === b.side && (reads += 1) === 1) fs.writeFileSync(b.side, young);
    }, b.ask);
    assert.ok(reads >= 1);
    assert.ok(during.row('alpha') !== null && during.row('beta') === null); // the bytes it read
    fs.writeFileSync(b.side, old);
    for (let i = 0; i < 3; i += 1) check(b);
  });
}

test('a cache that is replaced while it is read is read again by the next recall', () => {
  const b = bed();
  b.ask();
  let reads = 0;
  watched((p) => {
    if (p === b.cache && (reads += 1) === 1) replaceCache(b, '{"alpha":[2,["kilo",2]]}');
  }, b.ask);
  assert.ok(reads >= 1);
  for (let i = 0; i < 3; i += 1) check(b);
});
