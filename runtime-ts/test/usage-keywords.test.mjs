/**
 * `UsageLedger.keywordsCopy` reads the log once for all facts. A repair pass must still write what
 * a pass that reads the log for every hit writes, so the cases run both ways on one store path.
 * `tests/python/test_usage_keywords.py` is the Python half.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';

import { Memory } from '../dist/memory/component.js';
import { UsageLedger } from '../dist/memory/usage.js';

const NOW = '2026-10-15T00:00:00Z';
const tmp = () => realpathSync.native(mkdtempSync(join(tmpdir(), 'bk-keywords-')));

// A home of its own: the cases below delete and list the whole usage folder, and `npm test` gives all files one home.
process.env.HOME = tmp();
process.env.USERPROFILE = process.env.HOME;

/** The same questions, each answered by a new ledger: one read of the log for every hit. */
class PerHit extends UsageLedger {
  constructor(home, root, options) {
    super(home, root, options);
    this.again = () => new UsageLedger(home, root, options);
  }
  keywordsCopy(fact) {
    const one = this.again();
    const found = one.keywordsCopy(fact);
    this.skipped = one.skipped;
    return found;
  }
}

const fact = (name, description, stamp = 'null', more = '') =>
  `---\nname: ${name}\ndescription: ${description}\ntype: project\ncreated: '2026-01-01'\nlast_recalled: ${stamp}\nlinks: []\n${more}---\n\nbody\n`;

// The stamped one ranks first: its `seed` append (and a fold it starts) comes before the others are asked.
const FACTS = {
  stamped: fact('stamped', 'walnut walnut walnut walnut', "'2026-10-01'"),
  alpha: fact('alpha', 'walnut zebra crossing lights'),
  bravo: fact('bravo', 'walnut quartz mining permit'),
  charlie: fact('charlie', 'walnut copper kettle descaling'),
  delta: fact('delta', 'walnut harbour tide tables', 'null', 'keywords:\n- tide\n'),
};

const ev = (name, kind = 'save', keywords, extra = {}) =>
  `${JSON.stringify({ ts: '2026-10-02T00:00:00Z', fact: name, kind, ...(keywords === undefined ? {} : { keywords }), ...extra })}\n`;

const LOG =
  ev('alpha', 'save', ['first']) +
  ev('alpha', 'save', ['second', 7, null, 'third']) +
  ev('bravo', 'save', ['before the bare save']) +
  ev('bravo') +
  '{damaged\n' +
  ev('stamped', 'folded', undefined, { weight: 1.5, last: '2026-10-01T00:00:00Z' }) +
  ev('delta', 'save', ['never asked']);

function bed(root, log = LOG) {
  rmSync(root, { recursive: true, force: true });
  mkdirSync(join(root, 'facts'), { recursive: true });
  for (const [name, text] of Object.entries(FACTS)) writeFileSync(join(root, 'facts', `${name}.md`), text);
  const file = new UsageLedger(homedir(), root).path;
  rmSync(dirname(file), { recursive: true, force: true });
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, log);
  return file;
}

/** Every file of the store's `facts/`, `index.md`, and every file of the usage folder, as bytes. */
function snapshot(root, log) {
  const out = {};
  for (const dir of [join(root, 'facts'), dirname(log)]) {
    for (const f of readdirSync(dir).sort()) out[f] = readFileSync(join(dir, f)).toString('base64');
  }
  if (existsSync(join(root, 'index.md'))) out['index.md'] = readFileSync(join(root, 'index.md'), 'utf8');
  return out;
}

/** One stamped recall over a fresh bed, with `Ledger` as the memory's ledger. */
function pass(root, Ledger, { log, options, prepare } = {}) {
  const file = bed(root, log);
  prepare?.(file);
  const made = [];
  const m = new Memory(root, {
    today: () => '2026-10-15',
    now: () => NOW,
    factories: {
      makeLedger: (home, store) => {
        const ledger = new Ledger(home, store, options);
        made.push(ledger);
        return ledger;
      },
    },
  });
  const reply = m.recallOutcome('walnut', 10, 0, true);
  return { reply, repaired: m.repaired, skipped: made.at(-1).skipped, files: snapshot(root, file), log: file };
}

function both(setup = {}) {
  const root = join(tmp(), 'store');
  const want = pass(root, PerHit, setup);
  const got = pass(root, setup.Ledger ?? UsageLedger, setup);
  assert.deepEqual(got, want);
  return { got, root };
}

const text = (root, name) => readFileSync(join(root, 'facts', `${name}.md`), 'utf8');

test('one read for all hits writes what a read for every hit writes', () => {
  const { got, root } = both();
  assert.equal(got.repaired, 3);
  assert.equal(got.skipped, 1);
  assert.match(text(root, 'alpha'), /keywords:\n- second\n- third\n/);
  assert.match(text(root, 'bravo'), /- before the bare save\n/);
  assert.equal(text(root, 'charlie'), FACTS.charlie);
  assert.match(text(root, 'stamped'), /last_recalled: null/);
  const log = Buffer.from(got.files[got.log.split('/').pop()], 'base64').toString();
  assert.equal(log.split('\n').filter((l) => l.includes('"seed"')).length, 1);
});

/** The whole log as segment `.1.gz`, and no live file. */
const asSegment = (file) => {
  writeFileSync(`${file}.1.gz`, gzipSync(readFileSync(file)));
  rmSync(file);
};

test('rotated segments are read, and an empty log restores nothing', () => {
  assert.equal(both({ prepare: asSegment }).got.repaired, 3);
  assert.equal(both({ log: '' }).got.repaired, 1);
});

test('the log is read once in a pass, after the read for the weights', () => {
  const { events } = UsageLedger.prototype;
  let reads = 0;
  UsageLedger.prototype.events = function () {
    reads += 1;
    return events.call(this);
  };
  try {
    pass(join(tmp(), 'store'), UsageLedger);
  } finally {
    UsageLedger.prototype.events = events;
  }
  assert.equal(reads, 2);
});

test("a fold started by the pass's own seed event is read again", () => {
  // The log has 7 lines and the five hits add one each: the seed event is the 13th, so the fold
  // starts after the first question, not at the hits' own append.
  const { got, root } = both({ options: { foldLines: 12 } });
  assert.equal(got.repaired, 2);
  assert.equal(text(root, 'bravo'), FACTS.bravo); // the fold kept the bare save only
});

test("this ledger's keyword append and fold are seen, another kind of append keeps the map", () => {
  const d = tmp();
  const led = new UsageLedger(d, join(d, 'store'));
  assert.equal(led.keywordsCopy('a'), null);
  led.append('a', 'save', NOW, ['x', 'y']);
  const first = led.keywordsCopy('a');
  assert.deepEqual(first, ['x', 'y']);
  first.push('mine');
  assert.deepEqual(led.keywordsCopy('a'), ['x', 'y']);
  led.append('__proto__', 'save', NOW, []);
  assert.deepEqual(led.keywordsCopy('__proto__'), []);
  assert.equal(led.keywordsCopy('constructor'), null);
  appendFileSync(led.path, '{damaged\n');
  led.append('a', 'save', NOW);
  led.append('b', 'save', NOW, ['z']);
  assert.deepEqual(led.keywordsCopy('b'), ['z']);
  assert.equal(led.skipped, 1);
  led.skipped = 0;
  led.keywordsCopy('b');
  assert.equal(led.skipped, 1);
  led.append('a', 'seed', NOW);
  appendFileSync(led.path, ev('b', 'save', ['from outside']));
  assert.deepEqual(led.keywordsCopy('b'), ['z']);
  led.fold(NOW);
  assert.deepEqual(led.keywordsCopy('b'), ['from outside']);
  assert.equal(led.keywordsCopy('a'), null);
});

// Two facts the pass has not repaired yet when it first asks, saved again with unlike descriptions.
const OTHERS = { alpha: 'saved meanwhile: orchard frost warning', bravo: 'saved meanwhile: violin string gauge' };
const COMPONENT = new URL('../dist/memory/component.js', import.meta.url).href;
const USAGE = new URL('../dist/memory/usage.js', import.meta.url).href;

/** A ledger that runs `code` in another process right after its first answer. */
const interrupted = (Base, code) =>
  class extends Base {
    keywordsCopy(name) {
      const found = super.keywordsCopy(name);
      if (!this.ran) {
        this.ran = true;
        const got = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' });
        assert.equal(got.status, 0, got.stderr);
      }
      return found;
    }
  };

test("another process's save between the read and the write is kept", () => {
  const root = join(tmp(), 'store');
  const save = `import { Memory } from ${JSON.stringify(COMPONENT)};
    const m = new Memory(${JSON.stringify(root)}, { today: () => '2026-10-15', now: () => '${NOW}' });
    for (const [name, about] of Object.entries(${JSON.stringify(OTHERS)})) {
      const got = m.store.save('project', name, about, 'newer', [], ['newer']);
      if (got.status !== 'saved') throw new Error(got.status);
    }`;
  pass(root, interrupted(UsageLedger, save));
  for (const [name, about] of Object.entries(OTHERS)) {
    assert.ok(text(root, name).includes(about));
    assert.match(text(root, name), /keywords:\n- newer\n/);
  }
});

const folding = (root) => `import { UsageLedger } from ${JSON.stringify(USAGE)};
  const led = new UsageLedger(${JSON.stringify(homedir())}, ${JSON.stringify(root)}, { foldLines: 1, rotateBytes: 1 });
  led.append('delta', 'recall_hit', '${NOW}');`;

test('a log another process folds and rotates during the pass', () => {
  const root = join(tmp(), 'store');
  const log = LOG.replace(ev('bravo'), '');
  const want = pass(root, interrupted(PerHit, folding(root)), { log });
  const got = pass(root, interrupted(UsageLedger, folding(root)), { log });
  // `skipped` is each read's own: the fold dropped the damaged line.
  assert.deepEqual({ ...got, skipped: 0 }, { ...want, skipped: 0 });
  assert.equal(got.repaired, 3);
  assert.ok(Object.keys(got.files).some((f) => f.endsWith('.1.gz')));
});

// The one difference from a read for every hit: a fold keeps a fact's latest save line only, so when
// that line has no keywords the earlier ones are gone from the log, but not from what was read.
test('keywords read before another process folded them away are still restored', () => {
  const root = join(tmp(), 'store');
  pass(root, interrupted(UsageLedger, folding(root)));
  assert.match(text(root, 'bravo'), /- before the bare save\n/);
});
