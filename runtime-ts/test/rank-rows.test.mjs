/**
 * A pool whose rows are in no order, with free rows between them (`Pool.rowOf`), is ranked as the
 * same pool in name order: the hits, their order, all bits of each score and weight.
 * tests/python/test_rank_rows.py ranks pools of its own.
 */
import './_sandbox.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { LayerQueries } from '../dist/memory/queryrows.js';
import { BM25F, docTerms, QueryScorer, queryTerms, rankColumns, setContextWeight, weight } from '../dist/memory/retrieval.js';
import { scoreRows } from '../dist/memory/sparserank.js';
import { nameOrderOf } from '../dist/storage/hotindex.js';
import { allNames, inNameOrder, pickHits, poolOf, pooledRanking, poolWeights, poolWithout, rowsByName } from '../dist/memory/store.js';

const rng = (seed) => {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
const WORDS = 'store recall index budget hook ledger session release the a of to ความจำ ค้นหา ก デプロイ café'.split(' ');
const fact = (name, description, type = 'project', keywords = []) => ({ name, description, type, body: '', links: [], keywords });
const terms = (text) => docTerms({ name: '', description: text, keywords: [] });

/** `pool` with its rows shuffled, and `free` rows that hold no fact among them. */
function shuffled(pool, r, free) {
  const olds = [...pool.names.keys(), ...Array.from({ length: free }, () => -1)];
  for (let i = olds.length - 1; i > 0; i -= 1) {
    const j = Math.floor(r() * (i + 1));
    [olds[i], olds[j]] = [olds[j], olds[i]];
  }
  const rowAt = new Map(olds.map((old, row) => [old, row]));
  const segs = new Map();
  for (const [t, seg] of pool.segs) {
    const runs = [];
    for (let j = 0; j < seg.length; j += 3) for (let i = 0; i < seg[j + 1]; i += 1) runs.push([rowAt.get(seg[j] + i), 1, seg[j + 2]]);
    segs.set(t, runs.sort((a, b) => a[0] - b[0]).flat());
  }
  const col = (of, none) => olds.map((old) => (old < 0 ? none : of[old]));
  const names = col(pool.names, '');
  return {
    ...pool,
    names,
    lengths: col(pool.lengths, 7), // what the fact that was there left behind
    types: col(pool.types, 0),
    stale: [...pool.stale.map((i) => rowAt.get(i)), ...names.keys()].filter((i, at) => at < pool.stale.length || (names[i] === '' && r() < 0.5)).sort((a, b) => a - b),
    segs,
    files: names.map((n) => (n === '' ? '' : `${n}.md`)),
    rowOf: rowsByName(names.map((n, i) => (n === '' ? `\0free ${i}` : n))),
  };
}

/** A pool without its files, its runs one row long: runs may be cut anywhere. */
const eachRow = (pool) => ({
  ...pool,
  files: null,
  stale: [...pool.stale].sort((a, b) => a - b),
  segs: new Map([...pool.segs].map(([t, seg]) => [t, seg.flatMap((start, j) => (j % 3 ? [] : Array.from({ length: seg[j + 1] }, (_, i) => [start + i, seg[j + 2]])))])),
});
const asIndex = (facts, q) => ({ ...poolOf(facts, q, true), facts: null, files: facts.map(() => ''), indexed: true });

function makeBed(seed) {
  const r = rng(seed * 7919 + 1);
  const pick = (a) => a[Math.floor(r() * a.length)];
  const phrase = (n) => Array.from({ length: n }, () => (r() < 0.3 ? `w${Math.floor(r() * 70)}` : pick(WORDS))).join(' ');
  const sizes = [[60], [1, 1, 1], [20, 9, 12], [70, 25, 40], [0, 6, 6]][seed % 5];
  const all = [];
  const layers = sizes.map((count, layer) => {
    const facts = new Map();
    for (let i = 0; i < count; i += 1) {
      const name = layer > 0 && r() < 0.4 && all.length > 0 ? pick(all) : `${pick(['n', 'ก', 'Z', '😀', '\uffee'])}${Math.floor(r() * 900)}`;
      const opening = r() < 0.15 ? 'SUPERSEDED ' : '';
      facts.set(name, fact(name, opening + (r() < 0.5 ? 'budget hook same words' : phrase(3 + Math.floor(r() * 7))), pick(['feedback', 'project', 'user', 'odd']), r() < 0.4 ? [phrase(1)] : []));
      all.push(name);
    }
    return [...facts.values()];
  });
  let sides = null;
  if (seed % 3 !== 0) {
    sides = layers.map((facts) => {
      const rows = new Map(facts.filter(() => r() < (seed % 3 === 1 ? 1 : 0.3)).map((f) => [f.name, terms(phrase(2 + Math.floor(r() * 6)))]));
      rows.set('', terms('store hook budget w1 w2 w3')); // no fact bears it: no free row may take it
      return new LayerQueries(rows);
    });
  }
  return { r, pick, phrase, all, layers, sides };
}

const seen = { recalls: 0, picked: 0, every: 0, miss: 0, walked: 0, tied: 0, tieAtCut: 0, used: 0, dropped: 0, mixed: 0, bySaved: 0 };
const by = (pools, got) => got.map(([layer, row]) => [layer, pools[layer].names[row]]);
/** The scores and weights of `scoreRows`, by layer and name; a row it left out is not there. */
function bitsOf(pools, q, saved, usage, context) {
  const got = scoreRows(pools.map((p, i) => [i, p]), q, saved, () => usage, context, poolWeights);
  const at = pools.flatMap((p, layer) => p.names.map((n) => [layer, n]));
  const out = (got.ids ?? at.map((_, i) => i)).map((id, i) => [...at[id], got.scores[i], got.weights[i]]).filter(([layer, n]) => n !== '' || !pools[layer].rowOf);
  return { got, out: out.sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : 1)) };
}

for (let seed = 0; seed < 45; seed += 1) {
  test(`rows in no order rank as rows in name order, bed ${seed}`, () => {
    const { r, pick, phrase, all, layers, sides } = makeBed(seed);
    for (let i = 0; i < 48; i += 1) {
      const prompt = pick([phrase(1 + Math.floor(r() * 5)), phrase(2), `w${Math.floor(r() * 70)}`, 'same words', 'same words', 'same words', 'the of to', 'zzz', '?!']);
      const asked = queryTerms(prompt);
      const q = r() < 0.3 ? queryTerms(phrase(3)) : asked;
      const ratio = pick([0, 0, 0.5, 1]);
      const k = pick([-1, 1, 3, 50]);
      const often = pick([0, 0.1, 0.4]);
      const usage = new Map(all.filter(() => r() < often).map((n) => [n, r() * 5]));
      usage.set('', 9);
      const context = r() < 0.5 ? new Map(all.filter(() => r() < 0.2).map((n) => [n, r()])) : null;
      setContextWeight(context === null ? 0 : 0.5);
      let ordered = layers.map((facts) => asIndex(facts, q));
      // a layer the files answered keeps its order beside the others
      let mixed = ordered.map((p) => (r() < 0.2 ? p : shuffled(p, r, Math.floor(r() * 9))));
      // an index says the name order of its rows as well
      if (i % 2) mixed = mixed.map((p) => (p.rowOf ? { ...p, order: nameOrderOf(p.names, p.rowOf) } : p));
      if (mixed.some((p) => p.rowOf) && mixed.some((p) => !p.rowOf)) seen.mixed += 1;
      assert.deepEqual(mixed.map((p) => [...allNames(p)].sort()), ordered.map((p) => [...allNames(p)].sort()));
      if (layers.length === 3) {
        const shadow = new Set([...allNames(mixed[0]), ...allNames(mixed[1])]);
        if (ordered[2].names.some((n) => shadow.has(n))) seen.dropped += 1;
        ordered = ordered.with(2, poolWithout(ordered[2], shadow));
        mixed = mixed.with(2, poolWithout(mixed[2], shadow));
        assert.deepEqual(eachRow(inNameOrder(mixed[2])), eachRow(ordered[2]));
      }
      const saved = sides === null ? null : { prompt: asked, sides };
      const scorer = () => (sides === null ? BM25F : new QueryScorer(prompt));
      const rows = sides === null ? null : (layer, p) => p.names.map((n) => (n === '' ? null : sides[layer].row(n)));
      const where = JSON.stringify({ seed, i, prompt, q, ratio, k });

      const a = bitsOf(ordered, q, saved, usage, context);
      const b = bitsOf(mixed, q, saved, usage, context);
      const scored = (x) => x.filter((row) => row[2] !== 0);
      assert.deepEqual(scored(b.out), scored(a.out), where); // deepEqual of strict: Object.is on numbers
      const want = by(ordered, [...pooledRanking(ordered, q, ratio, () => usage, context, scorer(), rows, saved)]);
      assert.deepEqual(by(mixed, [...pooledRanking(mixed, q, ratio, () => usage, context, scorer(), rows, saved)]), want, where);
      const store = { resolve: (p, row) => fact(p.names[row], '') };
      const hits = (pools) => pickHits(pools.map(() => store), pools, q, k, ratio, () => usage, () => assert.fail(), true, context, scorer(), rows, saved).map(([layer, f]) => [layer, f.name]);
      assert.deepEqual(hits(mixed), hits(ordered), where);
      // The walk over every row: saved queries past 2^53 tokens, or a scorer of the caller's own.
      const walks = sides === null
        ? [null, { dense: true, fallback: null, label: () => 'own', used: () => 'own', floor: () => 0, column: (cols) => cols.lengths.map((_, at) => 1 + (at % 3)) }]
        : [{ prompt: asked, sides: sides.map(() => ({ side: () => ({ total: Infinity, runs: () => 0 }) })) }, scorer()];
      const walk = (pools) => by(pools, [...pooledRanking(pools, q, ratio, () => usage, context, walks[1], rows ?? ((_, p) => p.names.map(() => 0)), walks[0])]);
      assert.deepEqual(walk(mixed), walk(ordered), where);
      if (sides !== null) assert.deepEqual(walk(mixed), want, where);

      seen.recalls += 1;
      seen.walked += 1;
      seen[b.got.ids === null ? 'every' : b.got.ids.length === 0 ? 'miss' : 'picked'] += 1;
      if (sides !== null) seen.bySaved += 1;
      if (a.out.some(([, n, s]) => s > 0 && usage.has(n))) seen.used += 1;
      const final = rankColumns(a.got.scores, a.got.weights, ratio, 0).map((at) => (a.got.scores[at] * a.got.weights[at]).toFixed(9));
      if (new Set(final).size < final.length) seen.tied += 1;
      if (k > 0 && final.length > k && final[k - 1] === final[k]) seen.tieAtCut += 1;
    }
    setContextWeight(0);
  });
}

test('the beds covered what they are for', (t) => {
  t.diagnostic(JSON.stringify(seen));
  assert.ok(seen.recalls >= 2000);
  for (const [what, count] of Object.entries(seen)) assert.ok(count >= 50, `${what}: ${JSON.stringify(seen)}`);
});

test('a fact named \'\' in a pool made from files keeps its saved queries', () => {
  const facts = [fact('', 'alpha beta'), ...Array.from({ length: 9 }, (_, i) => fact(`f${i}`, `alpha w${i}`))];
  const prompt = queryTerms('yankee');
  const pools = [poolOf(facts, prompt, true)];
  const sides = [new LayerQueries(new Map([['', terms('zulu yankee')], ['f3', terms('zulu')]]))];
  const got = [...pooledRanking(pools, prompt, 0, () => new Map(), null, new QueryScorer('yankee'), null, { prompt, sides })];
  assert.deepEqual(by(pools, got), [[0, '']]);
  assert.deepEqual([...allNames(pools[0])].sort(), facts.map((f) => f.name).sort());
  // The same entry beside a free row: no fact bears the name.
  const freed = [shuffled(asIndex(facts.slice(1), prompt), rng(5), 4)];
  assert.deepEqual([...pooledRanking(freed, prompt, 0, () => new Map(), null, new QueryScorer('yankee'), null, { prompt, sides })], []);
  assert.equal(allNames(freed[0]).length, 9);
});

test('a pool of free rows only holds nothing', () => {
  const none = shuffled(asIndex([], ['alpha']), rng(1), 5);
  const pools = [none, asIndex([fact('f', 'alpha')], ['alpha'])];
  assert.deepEqual(by(pools, [...pooledRanking(pools, ['alpha'], 0, () => new Map([['f', 1]]))]), [[1, 'f']]);
  assert.deepEqual(allNames(none), []);
  assert.equal(poolWithout(none, new Set(['f', ''])), none);
});

test('a row of a pool weighs what its fact weighs, by its place or by its name', () => {
  const r = rng(11);
  const kinds = ['user', 'feedback', 'project', 'reference', 'odd'];
  for (let round = 0; round < 60; round += 1) {
    const facts = Array.from({ length: 1 + Math.floor(r() * 30) }, (_, i) =>
      fact(`f${String(i).padStart(2, '0')}`, r() < 0.3 ? 'SUPERSEDED store' : 'store recall', kinds[Math.floor(r() * 5)]));
    const usage = new Map([['nobody', 3]]);
    for (const { name } of facts) if (r() < 0.7) usage.set(name, [0, -1, NaN, 1e300, Infinity, r() * 9, r() / 1e9][Math.floor(r() * 7)]);
    const context = r() < 0.5 ? null : new Map(facts.filter(() => r() < 0.3).map(({ name }) => [name, r() * 2 - 0.5]));
    const plain = poolOf(facts, ['store'], true);
    const of = new Map(facts.map((f) => [f.name, weight(f, usage, context)]));
    for (const pool of [plain, shuffled(plain, r, 5)]) {
      const got = poolWeights(pool, usage, context);
      pool.names.forEach((n, i) => n !== '' && assert.ok(Object.is(got[i], of.get(n)), `${n}: ${got[i]}`));
    }
  }
});
