/**
 * The storage lock has an owner (`docs/storage.md`, *Who holds a lock*). A holder that stood still while
 * another writer took its lock over undoes nothing of that writer. `at` puts the other writer right before
 * a rename of the first one, the last moment there is. Mirrored in tests/python/test_lock_owner.py.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { readLedger, updateLedger } from '../dist/hookledger.js';
import { Memory } from '../dist/memory/component.js';
import { dream } from '../dist/memory/dream.js';
import { sidecarPath, writeEntries } from '../dist/memory/queries.js';
import { MemoryStore } from '../dist/memory/store.js';
import { exclusive } from '../dist/storage/lock.js';
import { LogSegment } from '../dist/storage/logsegment.js';
import { proposalsPath, writeProposals } from '../dist/skillminecore.js';

function folder(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'bk-lockowner-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Run `other` once, right before the `nth` rename onto `file`, with `lock` as old as a dead holder's. */
function at(t, file, lock, other, nth = 1) {
  const rename = fs.renameSync;
  const back = () => {
    fs.renameSync = rename;
    syncBuiltinESMExports();
  };
  let seen = 0;
  const run = { done: false };
  fs.renameSync = (from, to) => {
    if (String(to) === file && (seen += 1) === nth) {
      back();
      fs.utimesSync(lock, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
      other();
      run.done = true;
    }
    rename(from, to);
  };
  syncBuiltinESMExports();
  t.after(back);
  return run;
}

const lines = (root) => fs.readFileSync(join(root, 'index.md'), 'utf8').match(/\[\[\w+/g).map((x) => x.slice(2)).sort();
const temps = (dir) => fs.readdirSync(dir, { recursive: true }).filter((n) => n.endsWith('.tmp') || n.endsWith('.lock'));

test('a save whose lock was taken over begins again with what the other writer has saved', (t) => {
  const root = folder(t);
  const store = new MemoryStore(root);
  store.save('project', 'first', 'a fact to begin with', 'x');
  const run = at(t, join(root, 'facts', 'mine.md'), join(root, 'store.lock'), () => {
    assert.equal(new MemoryStore(root).save('project', 'theirs', 'walnut kettle on the stove', 'theirs').status, 'saved');
  });
  const got = store.save('project', 'mine', 'walnut kettle on the stove', 'mine');
  assert.ok(run.done);
  assert.deepEqual([got.status, got.similar], ['duplicate', 'theirs']);
  assert.deepEqual(lines(root), ['first', 'theirs']);
  assert.deepEqual(temps(root), []);
});

test('a save over the budget takes back its own text and no newer one', (t) => {
  const root = folder(t);
  new MemoryStore(root).save('project', 'zero', 'walnut kettle', 'one');
  const file = join(root, 'facts', 'zero.md');
  const run = at(t, file, join(root, 'store.lock'), () => new MemoryStore(root).save('project', 'zero', 'walnut kettle', 'three'), 2);
  assert.throws(() => new MemoryStore(root, { indexBudget: 60 }).save('project', 'zero', `walnut ${'x'.repeat(80)}`, 'two'), /budget/);
  assert.ok(run.done);
  assert.match(fs.readFileSync(file, 'utf8'), /\nthree\n/);
  assert.deepEqual(temps(root), []);
});

test('an archive whose lock is lost before the index is written stays, and the index has both writes', (t) => {
  const root = folder(t);
  const store = new MemoryStore(root);
  for (const [name, words] of [['one', 'walnut kettle'], ['two', 'copper wire']]) store.save('project', name, words, 'x');
  const run = at(t, join(root, 'index.md'), join(root, 'store.lock'), () => new MemoryStore(root).save('project', 'three', 'zebra crossing', 'x'));
  store.archive('one');
  assert.ok(run.done);
  assert.deepEqual(store.archived(), ['one']);
  assert.deepEqual(lines(root), ['three', 'two']);
});

test('queries: two writers, the first one paused at its rename, and both are kept', (t) => {
  const side = join(folder(t), 'q', 'store.json');
  const run = at(t, side, `${side}.lock`, () => assert.equal(writeEntries(side, new Map([['b', [['words of b'], '2']]])), true));
  assert.equal(writeEntries(side, new Map([['a', [['words of a'], '1']]])), true);
  assert.ok(run.done);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(side, 'utf8')).facts), ['a', 'b']);
});

test('a log rewrite whose lock was taken over does not put the old rows back', (t) => {
  const p = join(folder(t), 'log.jsonl');
  const seg = new LogSegment(p);
  for (let i = 0; i < 4; i += 1) seg.append({ i });
  const last = (data) => Buffer.from(`${data.toString().trim().split('\n').at(-1)}\n`);
  const run = at(t, p, `${p}.lock`, () => {
    assert.equal(new LogSegment(p).rewrite(last), true);
    new LogSegment(p).append({ i: 9 });
  });
  seg.rewrite((data) => data);
  assert.ok(run.done);
  assert.equal(fs.readFileSync(p, 'utf8'), '{"i":3}\n{"i":9}\n');
});

test('the release leaves a lock that is another\'s by now', (t) => {
  const target = join(folder(t), 'x');
  const stills = exclusive(target, (held, still) => {
    assert.equal(held, true);
    assert.match(fs.readFileSync(`${target}.lock`, 'utf8'), /^[0-9]+ [0-9a-f]{8}$/);
    const before = still();
    fs.writeFileSync(`${target}.lock`, ''); // 1.0.0's is empty
    return [before, still()];
  });
  assert.deepEqual(stills, [true, false]);
  assert.equal(fs.readFileSync(`${target}.lock`, 'utf8'), '');
});

test('a lock dated far ahead of the clock is stale, one a few seconds ahead is not', (t) => {
  const target = join(folder(t), 'x');
  const held = (ahead) => {
    fs.writeFileSync(`${target}.lock`, '');
    fs.utimesSync(`${target}.lock`, new Date(Date.now() + ahead), new Date(Date.now() + ahead));
    return exclusive(target, (h) => h, { waitMs: 100 });
  };
  assert.equal(held(3_600_000), true);
  assert.equal(held(4_000), false);
});

test('memory_queries says that another held the lock for the whole wait', (t) => {
  const root = folder(t);
  const memory = new Memory(root);
  memory.save('project', 'one', 'walnut kettle', 'x');
  const facts = [{ name: 'one', queries: ['where is the kettle'] }];
  assert.deepEqual(memory.queriesWrite(facts), { result: 'written', written: 1, remaining: 0 });
  const side = sidecarPath(process.env.HOME, root);
  fs.writeFileSync(`${side}.lock`, '');
  t.after(() => fs.rmSync(`${side}.lock`));
  const said = memory.queriesWrite(facts);
  assert.equal(said.note, `The lock ${side}.lock stayed taken, so this was written without it. If no other bantamkit is writing, remove it.`);
});

/** `before` and `after` each rename onto `file`; each gets the temp's path. They rename without being seen. */
function around(t, file, before, after = () => {}) {
  const rename = fs.renameSync;
  const put = (f) => {
    fs.renameSync = f;
    syncBuiltinESMExports();
  };
  const watched = (from, to) => {
    if (String(to) !== file) return rename(from, to);
    put(rename);
    try {
      before(String(from));
      rename(from, to);
      after();
    } finally {
      put(watched);
    }
    return undefined;
  };
  put(watched);
  t.after(() => put(rename));
  return () => put(rename);
}
const stale = (lock) => fs.utimesSync(lock, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
const bodyOf = (file) => fs.readFileSync(file, 'utf8').trim().split('\n').at(-1);

test('a save without the lock waits once, begins again when it is disturbed, and is not refused', (t) => {
  const root = folder(t);
  const store = new MemoryStore(root);
  store.save('project', 'one', 'walnut kettle', 'first');
  const file = join(root, 'facts', 'one.md');
  const theirs = fs.readFileSync(file, 'utf8').replace('first', 'theirs');
  fs.writeFileSync(join(root, 'store.lock'), '');
  let turns = 0;
  const from = performance.now();
  around(
    t,
    file,
    (temp) => {
      turns += 1;
      if (turns < 6) fs.unlinkSync(temp); // another writer without the lock has just written
    },
    () => {
      if (turns === 6) fs.writeFileSync(file, theirs); // one that had read the text before ours
    },
  );
  assert.equal(store.save('project', 'one', 'walnut kettle', 'mine').status, 'saved');
  assert.equal(turns, 7);
  assert.equal(bodyOf(file), 'mine');
  assert.ok(performance.now() - from < 3500);
});

test('a save that is disturbed to the end writes as 1.0.0 did', (t) => {
  const root = folder(t);
  const store = new MemoryStore(root);
  store.save('project', 'one', 'walnut kettle', 'first');
  const file = join(root, 'facts', 'one.md');
  const theirs = fs.readFileSync(file, 'utf8').replace('first', 'theirs');
  fs.writeFileSync(join(root, 'store.lock'), '');
  around(t, file, () => {}, () => fs.writeFileSync(file, theirs));
  assert.equal(store.save('project', 'one', 'walnut kettle', 'mine').status, 'saved');
});

test('queries written without the lock are looked at afterwards', (t) => {
  const side = join(folder(t), 'q.json');
  writeEntries(side, new Map([['a', [['words of a'], '1']]]));
  const before = fs.readFileSync(side);
  fs.writeFileSync(`${side}.lock`, '');
  let turns = 0;
  around(t, side, () => {}, () => {
    turns += 1;
    if (turns === 1) fs.writeFileSync(side, before);
  });
  assert.equal(writeEntries(side, new Map([['b', [['words of b'], '2']]])), false);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(side, 'utf8')).facts), ['a', 'b']);
});

test('an archive looks before its move', (t) => {
  const root = folder(t);
  const store = new MemoryStore(root);
  store.save('project', 'one', 'walnut kettle', 'old');
  const mkdir = fs.mkdirSync;
  const back = () => {
    fs.mkdirSync = mkdir;
    syncBuiltinESMExports();
  };
  t.after(back);
  fs.mkdirSync = (p, ...rest) => {
    if (String(p).endsWith('archive')) {
      back();
      stale(join(root, 'store.lock'));
      const other = new MemoryStore(root);
      other.archive('one');
      other.save('project', 'one', 'walnut kettle', 'new');
    }
    return mkdir(p, ...rest);
  };
  syncBuiltinESMExports();
  assert.throws(() => store.archive('one'), /already/);
  assert.equal(bodyOf(join(root, 'facts', 'one.md')), 'new');
  assert.equal(bodyOf(join(root, 'archive', 'one.md')), 'old');
});

test('a save compares the text it read right before the rename', (t) => {
  const root = folder(t);
  const store = new MemoryStore(root);
  store.save('project', 'one', 'walnut kettle', 'first');
  const file = join(root, 'facts', 'one.md');
  const open = fs.openSync;
  let done = false;
  const back = () => {
    fs.openSync = open;
    syncBuiltinESMExports();
  };
  t.after(back);
  fs.openSync = (p, ...rest) => {
    if (!done && String(p).startsWith(`${file}.`)) {
      done = true; // a writer without the lock adds a key by hand
      fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('\ntype:', '\nteam: blue\ntype:'));
    }
    return open(p, ...rest);
  };
  syncBuiltinESMExports();
  store.save('project', 'one', 'walnut kettle', 'mine');
  back();
  assert.ok(done);
  assert.match(fs.readFileSync(file, 'utf8'), /\nteam: blue\n[^]*\nmine\n/);
});

test('a dream that begins again under a new lock does not refuse what it has done itself', (t) => {
  const [here, there] = [folder(t), folder(t)];
  new MemoryStore(here).save('project', 'one', 'walnut kettle', 'here');
  new MemoryStore(there).save('project', 'one', 'walnut kettle', 'there');
  const run = at(t, join(here, 'index.md'), join(here, 'store.lock'), () => new MemoryStore(here).save('project', 'two', 'copper wire', 'x'));
  const did = dream(new MemoryStore(here), new MemoryStore(there), false);
  assert.ok(run.done);
  assert.deepEqual([did.merged.map((m) => m.name), did.refused, did.consumed], [['one'], [], ['one']]);
  assert.deepEqual(lines(here), ['one', 'two']);
});

test('a ledger whose temp was deleted keeps the change', (t) => {
  const run = { state: folder(t), randomBytes };
  const saved = () => updateLedger(run, 'S', () => ({ op: 'saved' }));
  saved();
  let first = true;
  around(t, join(run.state, 'ledger-S.json'), (temp) => {
    if (first) fs.unlinkSync(temp);
    first = false;
  });
  saved();
  assert.equal(first, false);
  assert.equal(readLedger(run, 'S').saved, 2);
});

test('a write that is disturbed to the end at index.md says what it has done', (t) => {
  const root = folder(t);
  const memory = new Memory(root);
  memory.save('project', 'one', 'walnut kettle', 'x');
  const stop = around(t, join(root, 'index.md'), (temp) => {
    stale(join(root, 'store.lock'));
    fs.unlinkSync(temp);
    fs.rmSync(join(root, 'store.lock'));
  });
  const why = `${join(root, 'store.lock')} was taken over`;
  assert.equal(memory.save('project', 'two', 'copper wire', 'x'), `saved 'two' (index.md not written: ${why}; the next save writes it)`);
  assert.throws(() => memory.store.archive('one'), {
    message: `fact 'one' is archived, but index.md is not written: ${why} again and again; the next save writes it`,
  });
  stop();
  assert.deepEqual(memory.store.archived(), ['one']);
  assert.equal(memory.save('project', 'three', 'blue paint', 'x'), "saved 'three'");
  assert.deepEqual(lines(root), ['three', 'two']);
});

test('a save over the budget is taken back again until it is, or the answer says that it stands', (t) => {
  const root = folder(t);
  new MemoryStore(root).save('project', 'zero', 'walnut', 'one');
  const file = join(root, 'facts', 'zero.md');
  let renames = 0;
  let most = 2;
  const stop = around(t, file, (temp) => {
    renames += 1;
    if (renames > 1 && renames <= most) fs.unlinkSync(temp);
  });
  const over = () => new Memory(root, { indexBudget: 60 }).save('project', 'zero', `walnut ${'x'.repeat(80)}`, 'two');
  assert.match(over(), /budget is 60: .*Nothing was saved/);
  assert.equal(bodyOf(file), 'one');
  renames = 0;
  most = 99;
  assert.match(over(), /budget is 60: .*\. Fact 'zero' was written all the same and could not be taken back: another process deleted each new file$/);
  stop();
  assert.equal(bodyOf(file), 'two');
  assert.match(fs.readFileSync(join(root, 'index.md'), 'utf8'), /xxx/);
});

test('a takeover deletes the temps of our writers and no other file', (t) => {
  const root = folder(t);
  const store = new MemoryStore(root);
  store.save('project', 'one', 'walnut kettle', 'x');
  const facts = join(root, 'facts');
  const theirs = ['draft.2026.tmp', 'my.notes.20261230.tmp', 'my.notes.7.deadbeef.tmp', 'one.md.7.tmp', 'notes.tmp'];
  for (const name of [...theirs, 'one.md.7.deadbeef.tmp']) fs.writeFileSync(join(facts, name), 'mine');
  fs.mkdirSync(join(facts, 'd.md.8.deadbeef.tmp'));
  if (process.platform !== 'win32') fs.symlinkSync(join(facts, 'one.md'), join(facts, 'l.md.8.deadbeef.tmp'));
  fs.writeFileSync(join(root, 'store.lock'), '');
  stale(join(root, 'store.lock'));
  store.save('project', 'two', 'copper wire', 'x');
  const left = fs.readdirSync(facts).filter((n) => n !== 'l.md.8.deadbeef.tmp').sort();
  assert.deepEqual(left, [...theirs, 'd.md.8.deadbeef.tmp', 'one.md', 'two.md'].sort());
  if (process.platform !== 'win32') assert.ok(fs.lstatSync(join(facts, 'l.md.8.deadbeef.tmp')).isSymbolicLink());
});

test('a lock that no disk space is left for is not named as another\'s', (t) => {
  const memory = new Memory(folder(t));
  const { openSync, writeSync } = fs;
  const locks = new Set();
  let refused = 0;
  const back = () => {
    Object.assign(fs, { openSync, writeSync });
    syncBuiltinESMExports();
  };
  t.after(back);
  fs.openSync = (p, ...rest) => {
    const fd = openSync(p, ...rest);
    if (String(p).endsWith('store.lock')) locks.add(fd);
    else locks.delete(fd);
    return fd;
  };
  fs.writeSync = (fd, ...rest) => {
    if (locks.has(fd)) refused += 1;
    if (locks.has(fd)) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
    return writeSync(fd, ...rest);
  };
  syncBuiltinESMExports();
  const said = memory.save('project', 'one', 'walnut kettle', 'x');
  back();
  assert.ok(refused > 0);
  assert.equal(said, "saved 'one'");
});

test('proposals whose lock was taken over are written again, or the call fails', (t) => {
  const home = folder(t);
  const file = proposalsPath(home);
  const doc = (mark) => ({ version: 1, mark, clusters: [] });
  writeProposals(home, doc('first'));
  const run = at(t, file, `${file}.lock`, () => writeProposals(home, doc('B')));
  assert.equal(writeProposals(home, doc('A')), file);
  assert.ok(run.done);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).mark, 'A');
  around(t, file, (temp) => fs.unlinkSync(temp));
  assert.throws(() => writeProposals(home, doc('C')), /was not written: its lock was taken over again and again/);
});

test('a save sees a fact of its name that came after it had listed the facts', (t) => {
  const root = folder(t);
  const store = new MemoryStore(root);
  store.save('project', 'one', 'walnut kettle', 'x');
  const real = store.facts;
  let first = true;
  store.facts = function facts(...args) {
    const listed = real.apply(this, args);
    if (first) {
      first = false;
      const text = fs.readFileSync(join(root, 'facts', 'one.md'), 'utf8');
      fs.writeFileSync(join(root, 'facts', 'two.md'), text.replace('name: one', 'name: two'));
    }
    return listed;
  };
  assert.equal(store.save('project', 'two', 'copper wire', 'mine').status, 'saved');
  assert.equal(bodyOf(join(root, 'facts', 'two.md')), 'mine');
});

/** `index.md` as a folder: no file can take its place. */
function blockIndex(root) {
  fs.rmSync(join(root, 'index.md'));
  fs.mkdirSync(join(root, 'index.md'));
}

test('a compact that cannot write index.md names what it has archived', (t) => {
  const root = folder(t);
  for (const name of ['ant', 'bee', 'cat']) new MemoryStore(root).save('project', name, `${name} walnut`, 'x');
  blockIndex(root);
  const store = new MemoryStore(root, { indexBudget: 80 });
  assert.throws(() => store.compact(0), {
    name: 'MemoryValidationError',
    message: /^archived 'ant', but index\.md is not written: [^:]+; the next save writes it$/,
  });
  assert.deepEqual(store.archived(), ['ant']);
  assert.throws(() => store.compact(0), /^\w+: \[Errno 21\]/); // nothing was moved: the bare error, as before
  fs.rmdirSync(join(root, 'index.md'));
  assert.equal(store.compact(0).archived.length, 0);
  assert.deepEqual(lines(root), ['bee', 'cat']);
});

test('a dream that cannot write index.md names what it has changed', (t) => {
  const [here, there] = [folder(t), folder(t)];
  new MemoryStore(here).save('project', 'one', 'walnut kettle', 'here');
  new MemoryStore(there).save('project', 'one', 'walnut kettle', 'there');
  fs.rmSync(join(there, 'index.md'));
  blockIndex(here);
  assert.throws(() => dream(new MemoryStore(here), new MemoryStore(there), false), (e) => {
    assert.ok(e.message.startsWith(`rewrote 'one' and archived the profile's 'one', but ${join(here, 'index.md')} is not written: `), e.message);
    return e.message.endsWith('; the next save to that store writes it');
  });
  assert.deepEqual(new MemoryStore(there).archived(), ['one']);
});
