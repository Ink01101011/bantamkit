/**
 * The count of `facts/` a `Memory` holds between recalls, by the stamp of the directory: after every change it
 * gives the number `countFacts` gives, or the same error, and a stamp younger than 2 s is never trusted.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import fs, { chmodSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, mock, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { Memory } from '../dist/memory/component.js';
import { countFacts } from '../dist/memory/layers.js';
import { dirStamp } from '../dist/storage/statstamp.js';

const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'bk-heldcount-')));
after(() => rmSync(scratch, { recursive: true, force: true }));
const root = process.getuid?.() === 0;

const fact = (name) => `---\nname: ${name}\ndescription: alpha ${name}\ntype: project\n---\nbody\n`;
const put = (store, name) => writeFileSync(join(store, 'facts', `${name}.md`), fact(name));

let n = 0;
/** A project layer and a profile layer under a HOME of their own, each with the facts named. */
function bed(project = ['p-one'], profile = ['q-one', 'q-two']) {
  const base = join(scratch, `bed-${n++}`);
  process.env.HOME = process.env.USERPROFILE = join(base, 'home');
  const stores = [join(base, 'work', '.bantamkit', 'memory'), join(base, 'home', '.bantamkit', 'memory')];
  [project, profile].forEach((names, i) => {
    mkdirSync(join(stores[i], 'facts'), { recursive: true });
    for (const name of names) put(stores[i], name);
  });
  return { project: stores[0], profile: stores[1], memory: Memory.layered(join(base, 'work')) };
}

/** `countFacts`, or null where it raises: the layer is then one that could not be read. */
function listed(store) {
  try {
    return countFacts(store);
  } catch {
    return null;
  }
}

/** A recall that finds facts and one that finds none, against a listing of both layers made now. */
function agrees({ project, profile, memory }, label) {
  const counts = [listed(project), listed(profile)];
  const want = counts.reduce((sum, count) => sum + (count ?? 0), 0);
  assert.equal(memory.recallOutcome('alpha', null, undefined, false).candidates, want, `${label}: candidates`);
  const miss = memory.recallOutcome('zzznothing', null, undefined, false);
  const status = want > 0 ? 'empty-no-match' : counts.includes(null) ? 'empty-unreadable-layer' : 'empty-nothing-saved';
  assert.equal(miss.status, status, `${label}: status`);
  assert.equal(miss.candidates, want, `${label}: candidates of a miss`);
}

/** Run `read` with the clock 10 s ahead, so that every stamp it takes is settled and its count is kept. */
function settled(read) {
  const now = Date.now;
  const later = mock.method(Date, 'now', () => now() + 10_000);
  try {
    return read();
  } finally {
    later.mock.restore();
  }
}

/** Keep the count, change the directory, ask again. The pause outlasts a tick of the file system's clock. */
async function change(held, label, mutate) {
  settled(() => agrees(held, `before ${label}`));
  await sleep(30);
  mutate();
  agrees(held, label);
  settled(() => agrees(held, `${label}, kept`));
}

test('dirStamp names the directory and says whether its times are 2 s old', () => {
  const dir = join(scratch, 'stamped');
  mkdirSync(dir);
  const [stamp, old] = dirStamp(dir);
  assert.match(stamp, /^\d+:\d+:\d+:\d+$/);
  assert.equal(old, false);
  assert.deepEqual(settled(() => dirStamp(dir)), [stamp, true]);
  assert.equal(dirStamp(join(scratch, 'absent')), null);
});

for (const layer of ['project', 'profile']) {
  test(`add, remove and rename in ${layer}: the number countFacts gives`, async () => {
    const held = bed();
    const store = held[layer];
    const file = (name) => join(store, 'facts', name);
    await change(held, 'add', () => put(store, 'added-one'));
    await change(held, 'remove', () => unlinkSync(file('added-one.md')));
    put(store, 'moved-one');
    await change(held, 'rename away from .md', () => renameSync(file('moved-one.md'), file('moved-one.txt')));
    await change(held, 'rename back', () => renameSync(file('moved-one.txt'), file('moved-one.md')));
  });
}

// An empty project layer, so that the status of a miss says what became of the profile layer.
test('the profile facts/ unreadable and back', { skip: root && 'root reads a directory of mode 000' }, async () => {
  const held = bed([]);
  const facts = join(held.profile, 'facts');
  try {
    await change(held, 'chmod 000', () => chmodSync(facts, 0o000));
    assert.equal(listed(held.profile), null);
    await change(held, 'chmod back', () => chmodSync(facts, 0o755));
  } finally {
    chmodSync(facts, 0o755);
  }
});

test('facts/ gone, made again, a dangling link, a file', async () => {
  const held = bed([]);
  const facts = join(held.profile, 'facts');
  await change(held, 'gone', () => rmSync(facts, { recursive: true }));
  await change(held, 'made again', () => {
    mkdirSync(facts);
    put(held.profile, 'new-one');
  });
  await change(held, 'a dangling link', () => {
    rmSync(facts, { recursive: true });
    symlinkSync(join(held.profile, 'nowhere'), facts);
  });
  await change(held, 'the link leads somewhere', () => {
    mkdirSync(join(held.profile, 'nowhere'));
    put(held.profile, 'linked-one');
  });
  await change(held, 'a file', () => {
    unlinkSync(facts);
    writeFileSync(facts, 'not a directory');
  });
  await change(held, 'a directory again', () => {
    unlinkSync(facts);
    mkdirSync(facts);
  });
});

/** `node:fs` with `method` replaced, for the modules that imported it as a namespace too. */
function replaced(method, make) {
  const real = fs[method];
  const fake = mock.method(fs, method, make(real));
  syncBuiltinESMExports();
  return () => {
    fake.mock.restore();
    syncBuiltinESMExports();
  };
}

test('two changes under one stamp, with a count between them: the next recall counts again', () => {
  const held = bed();
  const facts = join(held.profile, 'facts');
  const young = BigInt(Date.now()) * 1_000_000n;
  const restore = replaced('statSync', (real) => (path, options) => {
    const st = real(path, options);
    if (String(path) !== facts || !options?.bigint) return st;
    return Object.assign(Object.create(Object.getPrototypeOf(st)), st, { mtimeNs: young, ctimeNs: young });
  });
  try {
    const first = dirStamp(facts)[0];
    put(held.profile, 'first-change');
    agrees(held, 'the first change');
    put(held.profile, 'second-change');
    assert.equal(dirStamp(facts)[0], first, 'the stamp is the same');
    agrees(held, 'the second change');
  } finally {
    restore();
  }
});

test('a directory dated in the future is listed at every recall', () => {
  const listings = (future) => {
    const held = bed();
    const facts = join(held.profile, 'facts');
    if (future) utimesSync(facts, new Date(), new Date(Date.now() + 86_400_000));
    let count = 0;
    const restore = replaced('readdirSync', (real) => (path, ...rest) => {
      if (String(path) === facts) count += 1;
      return real(path, ...rest);
    });
    try {
      return settled(() => {
        const recall = () => held.memory.recallOutcome('alpha', null, undefined, false).candidates;
        recall();
        const before = count;
        const got = [recall(), recall(), recall()];
        assert.deepEqual(got, [3, 3, 3]);
        return count - before;
      });
    } finally {
      restore();
    }
  };
  assert.equal(listings(true) - listings(false), 3);
});
