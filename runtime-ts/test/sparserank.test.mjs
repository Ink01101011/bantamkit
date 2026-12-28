/**
 * A pooled recall scores only the rows that can score, and answers what the walk over every row
 * answers: all bits of each score and weight, the order, the reply. Two equal beds, one Memory on
 * each; on the second bed the walk is taken. tests/python/test_sparserank.py ranks pools of its own.
 */
import './_sandbox.mjs';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Memory } from '../dist/memory/component.js';
import { formatFact } from '../dist/memory/factfile.js';
import { NativeStore } from '../dist/memory/native.js';
import { sidecarPath, writeEntries } from '../dist/memory/queries.js';
import { LayerQueries, layerQueries } from '../dist/memory/queryrows.js';
import { BM25F, contextWeight, QueryScorer, queryTerms, rankColumns, setContextWeight } from '../dist/memory/retrieval.js';
import { SkillStore } from '../dist/memory/skills.js';
import { scoreRows, sparseRanking } from '../dist/memory/sparserank.js';
import { MemoryStore, poolOf, pooledRanking, poolWeights, rowsByName } from '../dist/memory/store.js';
import { UsageLedger } from '../dist/memory/usage.js';

const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

// ------------------------------------------------------------------ the walk over every row

let walk = null; // while the walk is taken: { columns: [[scores, cols, vecs]], pools }
{
  const column = QueryScorer.prototype.column;
  QueryScorer.prototype.column = function traced(cols, vecs) {
    const got = column.call(this, cols, vecs);
    walk?.columns.push(got);
    return got;
  };
  const plain = BM25F.column.bind(BM25F);
  BM25F.column = (cols) => {
    const got = plain(cols);
    walk?.columns.push(got);
    return got;
  };
  // A token total this size sends the ranking to the walk.
  const side = LayerQueries.prototype.side;
  LayerQueries.prototype.side = function counted(names, free) {
    const got = side.call(this, names, free);
    return walk === null ? got : { total: Infinity, runs: () => 0 };
  };
  for (const Store of [MemoryStore, NativeStore, SkillStore]) {
    const pool = Store.prototype.pool;
    Store.prototype.pool = function kept(...args) {
      const got = pool.apply(this, args);
      walk?.pools.push(got);
      return got;
    };
  }
}

/** `body` with every row walked, and the score columns and pools it saw. */
function walked(body) {
  walk = { columns: [], pools: [] };
  BM25F.dense = true; // a dense scorer of the caller's own is never ranked over fewer rows
  try {
    return { out: body(), ...walk };
  } finally {
    BM25F.dense = false;
    walk = null;
  }
}

// --------------------------------------------------------------------------------- the beds

const rng = (seed) => {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
const EN = 'store recall index budget hook ledger session release branch merge review gate the a of to is and'.split(' ');
const TH = ['ความจำ', 'ค้นหา', 'ทดสอบ', 'ก', 'デプロイ', 'café', 'ＡＢＣ'];
const SHAPES = [[40, 0, 0], [1, 1, 1], [12, 5, 6], [60, 20, 30], [120, 40, 0], [0, 0, 0]];
const NOW = '2026-10-01T00:00:00Z';

function makeBed(seed) {
  const r = rng(seed * 977 + 3);
  const pick = (a) => a[Math.floor(r() * a.length)];
  const word = () => (r() < 0.2 ? pick(TH) : r() < 0.3 ? `w${Math.floor(r() * 90)}` : pick(EN));
  const phrase = (n) => Array.from({ length: n }, word).join(' ');
  const top = realpathSync(mkdtempSync(join(tmpdir(), 'sparserank-')));
  dirs.push(top);
  const at = (side) => {
    const home = join(top, side);
    const project = join(home, 'project');
    return { home, project, store: join(project, '.bantamkit', 'memory'), profile: join(home, '.bantamkit', 'memory'), native: join(home, 'native') };
  };
  const [one, two] = [at('one'), at('two')];
  const roots = [one.store, one.profile, one.native];
  for (const d of [join(one.store, 'facts'), join(one.profile, 'facts'), one.native]) mkdirSync(d, { recursive: true });
  const names = [[], [], []];
  const all = [];
  SHAPES[seed % SHAPES.length].forEach((count, layer) => {
    for (let i = 0; i < count; i += 1) {
      const name = layer > 0 && r() < 0.3 && all.length > 0 ? pick(all) : `${pick(EN)}-${pick(EN)}-${layer}${i}`;
      if (names[layer].includes(name)) continue;
      names[layer].push(name);
      all.push(name);
      const opening = r() < 0.15 ? pick(['SUPERSEDED ', 'CLOSED: ', 'REFUTED ']) : '';
      const description = opening + (r() < 0.4 ? 'budget hook same words' : phrase(3 + Math.floor(r() * 9)));
      const type = pick(['feedback', 'project', 'reference', 'user']);
      if (layer === 2) {
        writeFileSync(join(one.native, `${name}.md`), `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\nmetadata:\n  type: ${type}\n---\n\nbody\n`);
        continue;
      }
      const fact = { name, description, type, created: '2026-01-01', last_recalled: null, links: [], keywords: r() < 0.5 ? [word(), word()] : [], body: `body ${i}` };
      if (r() < 0.4) fact.outcome = pick(['error', 'success']);
      writeFileSync(join(roots[layer], 'facts', `${name}.md`), formatFact(fact));
    }
  });
  cpSync(one.home, two.home, { recursive: true });
  const share = [0.3, 0, 1][Math.floor(seed / SHAPES.length) % 3];
  const saved = roots.map((_, layer) => {
    const entries = new Map();
    if (share === 0 || (layer > 0 && r() < 0.4)) return entries;
    for (const n of names[layer]) if (r() < share) entries.set(n, [Array.from({ length: 1 + Math.floor(r() * 4) }, () => phrase(2 + Math.floor(r() * 4))), 'x']);
    entries.set('an-orphan', [[phrase(4)], 'x']);
    return entries;
  });
  const uses = Array.from({ length: all.length === 0 ? 0 : 60 }, (_, i) => [pick(all), `2026-0${1 + (i % 9)}-11T00:00:00Z`]);
  const lost = names[0].slice(0, 3); // their keywords are in the ledger and no longer in the file
  for (const side of [one, two]) {
    process.env.HOME = side.home;
    [side.store, side.profile, side.native].forEach((root, layer) => {
      if (saved[layer].size > 0) writeEntries(sidecarPath(side.home, root), saved[layer]);
    });
    const ledger = new UsageLedger(side.home, side.store);
    for (const [name, ts] of uses) ledger.append(name, 'recall_hit', ts);
    for (const name of lost) ledger.append(name, 'save', '2026-01-01T00:00:00Z', ['lostword', 'budget']);
  }
  return { one, two, r, pick, phrase, all, layered: SHAPES[seed % SHAPES.length][1] > 0, saved: saved.some((s) => s.size > 0) };
}

const open = (b, side) => {
  const options = { now: () => NOW, today: () => '2026-10-01', native: b.layered ? side.native : null, indexBudget: 1e6 };
  return b.layered ? Memory.layered(side.project, options) : new Memory(side.store, options);
};
const on = (side, body) => {
  process.env.HOME = side.home;
  return body();
};
const files = (dir) => (existsSync(dir) ? readdirSync(dir) : []).sort().map((f) => [f, statSync(join(dir, f)).isFile() ? readFileSync(join(dir, f), 'utf8') : '']);

const seen = { recalls: 0, picked: 0, every: 0, miss: 0, shadowed: 0, tieAtCut: 0, stale: 0, used: 0, inContext: 0, bySaved: 0, repaired: 0 };

/** `scoreRows` on the pools the walk scored: the same bits at each row it picked, 0 at every other. */
function sameBits(b, memory, w, q, prompt, context, k) {
  const live = w.pools.map((p, i) => [i, p]);
  const sides = b.saved ? memory.layers.map(([, store]) => layerQueries(b.two.home, store.root)) : null;
  const usage = new UsageLedger(b.two.home, b.two.store).weights(NOW);
  const got = scoreRows(live, q, sides === null ? null : { prompt, sides }, () => usage, context, poolWeights);
  const full = w.columns[0] ?? [];
  const weights = live.flatMap(([, p]) => poolWeights(p, usage, context));
  assert.equal(full.length, weights.length);
  const ids = got.ids ?? full.map((_, i) => i);
  let j = 0;
  full.forEach((score, i) => {
    if (ids[j] !== i) return assert.ok(Object.is(score, 0), `row ${i} scores ${score} and was left out`);
    assert.ok(Object.is(got.scores[j], score), `score of row ${i}`);
    assert.ok(Object.is(got.weights[j], weights[i]), `weight of row ${i}`);
    j += 1;
  });
  assert.equal(j, ids.length);
  // what this recall covered
  const names = live.flatMap(([, p]) => p.names);
  const stale = new Set(live.flatMap(([, p], at) => p.stale.map((i) => i + got.starts[at])));
  if (ids.length === 0) seen.miss += 1;
  else if (got.ids === null) seen.every += 1;
  else seen.picked += 1;
  if (ids.some((i) => stale.has(i))) seen.stale += 1;
  if (ids.some((i) => usage.get(names[i]) > 0)) seen.used += 1;
  if (contextWeight() > 0 && ids.some((i) => context?.get(names[i]) > 0)) seen.inContext += 1;
  const order = rankColumns(full, weights, 0, 0);
  const final = (i) => (full[order[i]] * weights[order[i]]).toFixed(9);
  if (order.length > k && k > 0 && final(k - 1) === final(k)) seen.tieAtCut += 1;
}

const QUERIES = {
  words: (b) => b.phrase(1 + Math.floor(b.r() * 5)),
  rare: (b) => `w${Math.floor(b.r() * 90)}`,
  thai: (b) => `${b.pick(TH)} ${b.pick(TH)}`,
  stop: () => 'the of to',
  tie: () => 'same words',
  lost: () => 'lostword budget',
  miss: () => 'zzz qqq',
  none: () => '?!',
};

for (let seed = 0; seed < 36; seed += 1) {
  test(`picked rows and every row answer alike, bed ${seed}`, () => {
    const b = makeBed(seed);
    let mine;
    let theirs;
    for (let i = 0; i < 60; i += 1) {
      if (i % 12 === 0) {
        seen.repaired += mine?.repaired ?? 0;
        mine = on(b.one, () => open(b, b.one));
        theirs = on(b.two, () => open(b, b.two));
      }
      const query = QUERIES[b.pick(['words', 'words', 'words', ...Object.keys(QUERIES)])](b);
      const head = b.r() < 0.3 ? b.phrase(3) : null;
      const outcome = b.r() < 0.15 ? b.pick(['error', 'success']) : null;
      const ratio = b.pick([0, 0, 0.5, 1]);
      const k = b.pick([-1, 1, 3, 50]);
      const stamp = b.r() < 0.2;
      const near = b.r() < 0.4 ? new Map(b.all.filter(() => b.r() < 0.2).map((n) => [n, b.r()])) : null;
      const context = near === null ? null : { weights: near, strongWindow: [], graph: null };
      setContextWeight(near === null ? 0 : b.pick([0, 0.5]));
      const recall = (m) => () => m.recallOutcome(query, k, ratio, stamp, false, context, head, outcome);
      const deep = (m) => () => m.rankAll(query, k, head).map((f) => [f.name, f.source]);
      // The scores first: a stamped recall moves the usage they are weighed with.
      const w = on(b.two, () => walked(deep(theirs)));
      const q = queryTerms(head === null ? query : head);
      on(b.two, () => sameBits(b, theirs, w, q, queryTerms(query), near, k));
      const where = JSON.stringify({ seed, i, query, head, outcome, ratio, k, stamp });
      const text = (out) => JSON.stringify(out).replaceAll(b.one.home, 'HOME').replaceAll(b.two.home, 'HOME');
      assert.equal(text(on(b.one, deep(mine))), text(w.out), where);
      assert.equal(text(on(b.one, recall(mine))), text(on(b.two, () => walked(recall(theirs))).out), where);
      seen.recalls += 1;
      if (b.saved) seen.bySaved += 1;
      if (new Set(b.all).size < b.all.length) seen.shadowed += 1;
    }
    setContextWeight(0);
    assert.equal(mine.repaired, theirs.repaired);
    assert.deepEqual(files(join(b.one.store, 'facts')), files(join(b.two.store, 'facts')));
    assert.deepEqual(files(join(b.one.home, '.bantamkit', 'usage')).map((f) => f[1]), files(join(b.two.home, '.bantamkit', 'usage')).map((f) => f[1]));
  });
}

test('the beds covered what they are for', (t) => {
  t.diagnostic(JSON.stringify(seen));
  assert.ok(seen.recalls >= 2000, JSON.stringify(seen));
  for (const [what, count] of Object.entries(seen)) assert.ok(count >= (what === 'repaired' || what === 'tieAtCut' ? 10 : 50), `${what}: ${JSON.stringify(seen)}`);
});

// ------------------------------------------------------------------- the ranking on its own

const fact = (name, description, type = 'project') => ({ name, description, type, body: '', links: [], keywords: [] });
const FACTS = Array.from({ length: 20 }, (_, i) => fact(`f${String(i).padStart(2, '0')}`, `${i % 2 ? 'budget hook' : 'ledger'} ${i % 5 ? 'gate' : 'index index'} w${i}`));
const terms = (text) => new Map(text.split(' ').map((t) => [t, 1]));
const nothing = () => new Map();
/** Scored by BM25F, but a dense scorer of the caller's own: every row is walked. */
const dense = { dense: true, fallback: null, label: () => 'own', used: () => 'own', floor: () => 0, column: (cols) => BM25F.column(cols) };

test('damaged runs are answered as the walk answers them, never as a miss', () => {
  const q = ['budget', 'index'];
  const damages = {
    'a run twice': (seg) => [...seg, ...seg.slice(0, 3)],
    'out of order': (seg) => [...seg.slice(3), ...seg.slice(0, 3)],
    'one row, two weights': (seg) => [seg[0], 1, 5, ...seg],
  };
  for (const [what, damage] of Object.entries(damages)) {
    const pools = [poolOf(FACTS, q, true), poolOf(FACTS.slice(3, 9), q, true)];
    pools[0].segs.set('index', damage(pools[0].segs.get('index')));
    const got = [...pooledRanking(pools, q, 0, nothing)];
    assert.ok(got.length > 0, what);
    assert.deepEqual(got, [...pooledRanking(pools, q, 0, nothing, null, dense)], what);
  }
});

test('a term asked twice counts twice, as in the walk', () => {
  const pools = [poolOf(FACTS, ['budget', 'index']), null, poolOf(FACTS.slice(5), ['budget', 'index'])];
  const q = ['budget', 'index', 'budget'];
  assert.deepEqual([...pooledRanking(pools, q, 0, nothing)], [...pooledRanking(pools, q, 0, nothing, null, dense)]);
  // One pool alone is read as it stands: the term still counts twice, and the pool stays as it was.
  const alone = poolOf(FACTS, ['budget', 'index']);
  const before = structuredClone(alone.segs);
  const bits = (terms) => scoreRows([[0, alone]], terms, null, nothing, null, poolWeights).scores;
  const walked = [];
  const own = { ...dense, column: (cols) => (walked.push(...BM25F.column(cols)), BM25F.column(cols)) };
  assert.deepEqual([...pooledRanking([alone], q, 0, nothing)], [...pooledRanking([alone], q, 0, nothing, null, own)]);
  assert.deepEqual(bits(q), walked);
  assert.notDeepEqual(bits(q), bits(['budget', 'index']));
  assert.deepEqual(alone.segs, before);
});

test('a scorer of the caller is asked for every row, and its miss is BM25F', () => {
  const q = ['budget'];
  const pools = [poolOf(FACTS, q, true)];
  let asked = 0;
  const own = { ...dense, column: (cols) => ((asked = cols.lengths.length), cols.lengths.map((_, i) => (i === 4 ? 2 : 1))) };
  assert.deepEqual([...pooledRanking(pools, q, 1, nothing, null, own)], [[0, 4]]);
  assert.equal(asked, FACTS.length);
  const gives = { ...dense, floor: () => 99, column: () => null };
  assert.deepEqual([...pooledRanking(pools, q, 0, nothing, null, gives)], [...pooledRanking(pools, q, 0, nothing)]);
});

test('saved queries with more tokens than a double counts are walked', () => {
  const q = ['budget'];
  const pools = [poolOf(FACTS, q, true)];
  const rowsOf = (sides) => (layer, p) => p.names.map((n) => sides[layer].row(n));
  for (const [length, walks] of [[10, 0], [2 ** 53 - 1, 1]]) {
    const sides = [new LayerQueries(new Map([['f01', [terms('hook now'), length]], ['f02', [terms('hook'), length]], ['f03', [terms('now'), 3]]]))];
    let asked = 0;
    const scorer = new QueryScorer('hook');
    const column = scorer.column.bind(scorer);
    scorer.column = (cols, vecs) => ((asked += 1), column(cols, vecs));
    const got = [...pooledRanking(pools, q, 0, nothing, null, scorer, rowsOf(sides), { prompt: ['hook'], sides })];
    assert.equal(asked, walks);
    assert.deepEqual(got, [...pooledRanking(pools, q, 0, nothing, null, new QueryScorer('hook'), rowsOf(sides))]);
  }
});

test('a ranking is read to its end, or left early, and stays ended', () => {
  for (const [q, worn] of [[['budget'], false], [['budget'], true], [['nowhere'], false]]) {
    const pool = poolOf(FACTS, q, true);
    if (worn) pool.rowOf = rowsByName(pool.names);
    const ranking = () => sparseRanking([[0, pool]], q, null, 0, 0, nothing, null, poolWeights);
    const whole = [...ranking()];
    assert.equal(whole.length > 0, q[0] === 'budget');
    assert.deepEqual(whole, [...pooledRanking([poolOf(FACTS, q, true)], q, 0, nothing)]);
    for (let read = 0; read <= whole.length; read += 1) {
      const walk = ranking();
      for (let i = 0; i < read; i += 1) assert.deepEqual(walk.next(), { value: whole[i], done: false });
      for (let i = 0; i < 2; i += 1) assert.equal(walk.return().done, true);
      assert.equal(walk.next().done, true);
    }
    const walk = ranking();
    assert.deepEqual([...walk], whole);
    assert.deepEqual([...walk], []);
  }
});

test('a name that a search in names out of order does not reach has no usage, as in the walk', () => {
  const names = ['c', 'b', 'a', 'd'];
  const pool = {
    n: 4, total: 4, df: new Map([['word', 1]]), names, lengths: [1, 1, 1, 1], types: [0, 0, 0, 0], typeNames: ['user'], stale: [],
    segs: new Map([['word', [0, 1, 1]]]), facts: null, files: ['', '', '', ''], indexed: true, every: null,
  };
  const seen = [];
  for (const [usage, context] of [[new Map([['c', 3]]), null], [new Map(), new Map([['c', 0.5]])], [new Map([['d', 3]]), null]]) {
    const got = scoreRows([[0, pool]], ['word'], null, () => usage, context, poolWeights);
    assert.deepEqual(got.ids, [0]);
    assert.deepEqual(got.weights, [poolWeights(pool, usage, context)[0]]);
    seen.push(got.weights[0]);
  }
  assert.equal(new Set(seen).size, 1, 'the row of `c` weighs the same, used or not');
});
