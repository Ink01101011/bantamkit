/**
 * The storage lock has an owner (`docs/storage.md`, *Who holds a lock*). A holder that stood still while
 * another writer took its lock over undoes nothing of that writer. `at` puts the other writer right before
 * a rename of the first one, the last moment there is. Mirrored in tests/python/test_lock_owner.py.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { Memory } from '../dist/memory/component.js';
import { sidecarPath, writeEntries } from '../dist/memory/queries.js';
import { MemoryStore } from '../dist/memory/store.js';
import { exclusive } from '../dist/storage/lock.js';
import { LogSegment } from '../dist/storage/logsegment.js';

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
