/**
 * `merge --apply` and `candidates --apply` archive their facts under one lock with one rebuild of
 * `index.md`, the merge's save included. Reply, exit code and files must be those of archiving the facts one at a time, so each
 * case runs both ways on two equal stores. `tests/python/test_memory_archive_many.py` is the Python half.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs, {
  chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, symlinkSync,
  utimesSync, writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { runCommand } from '../dist/memory/command.js';
import { MemoryStore } from '../dist/memory/store.js';

const STORE_JS = new URL('../dist/memory/store.js', import.meta.url).href;
const LONG_AGO = new Date('2026-01-02T00:00:00Z');
const posix = process.platform !== 'win32';
const proto = MemoryStore.prototype;

const fact = (name, description, more = '') =>
  `---\nname: ${name}\ndescription: ${description}\ntype: project\ncreated: '2026-01-01'\nlast_recalled: null\nlinks: [d-01]\n${more}---\n\nbody of ${name}\n`;
const DONE = 'metadata:\n  status: done\n';
const doneName = (i) => `d-${String(i).padStart(2, '0')}`;
const doneNames = (n) => Array.from({ length: n }, (_, i) => doneName(i));

function put(root, path, text) {
  writeFileSync(join(root, path), text);
  utimesSync(join(root, path), LONG_AGO, LONG_AGO);
}

/** A store of `done` finished facts and two that stay. */
function bed(done) {
  const root = mkdtempSync(join(tmpdir(), 'bk-archive-many-'));
  mkdirSync(join(root, 'facts'));
  mkdirSync(join(root, 'archive'));
  doneNames(done).forEach((name, i) => put(root, `facts/${name}.md`, fact(name, `walnut q${i}a q${i}b q${i}c`, DONE)));
  put(root, 'facts/keep-one.md', fact('keep-one', 'zebra crossing lights'));
  put(root, 'facts/keep-two.md', fact('keep-two', 'quartz mining permit'));
  return root;
}

/** Every entry of the store: a link's target, or a file's text and date (the merged fact's date moves). */
function tree(root) {
  const seen = {};
  for (const entry of readdirSync(root, { recursive: true }).sort()) {
    const path = join(root, entry);
    const st = lstatSync(path);
    if (st.isSymbolicLink()) seen[entry] = `-> ${readlinkSync(path)}`;
    else if (st.isDirectory()) seen[entry] = 'folder';
    else seen[entry] = [readFileSync(path, 'utf8'), st.mtimeMs === LONG_AGO.getTime()];
  }
  return seen;
}

/** Runs `body` with every fact archived on its own, as `archive` called for each name. */
function oneByOne(body) {
  const { archiveHead } = proto;
  proto.archiveHead = () => 0;
  try {
    return body();
  } finally {
    proto.archiveHead = archiveHead;
  }
}

/** The command line's reply, and how often `index.md` was rebuilt for it. */
function run(root, argv) {
  const { rebuildIndex } = proto;
  let rebuilds = 0;
  proto.rebuildIndex = function (...args) {
    rebuilds += 1;
    return rebuildIndex.apply(this, args);
  };
  const reply = { out: '', err: '' };
  const host = {
    out: (text) => { reply.out += text; },
    err: (text) => { reply.err += text; },
    columns: () => 80,
    stop: (code) => code,
  };
  try {
    reply.code = runCommand([...argv, '--store', root], host);
  } finally {
    proto.rebuildIndex = rebuildIndex;
  }
  for (const key of ['out', 'err']) reply[key] = reply[key].replaceAll(root, 'STORE');
  return { reply, rebuilds, files: tree(root) };
}

const CANDIDATES = ['candidates', '--apply'];
const merge = (names, ...more) => [
  'merge', '--names', ...names, '--name', 'merged-one', '--type', 'project', '--description', 'copper kettle descaling',
  '--body', 'the merged body', ...more,
];

/** Both ways on equal stores: the same reply and files. Answers the run in one go and the other's rebuilds. */
function both(done, argv, prepare = () => {}) {
  const [together, single] = [bed(done), bed(done)];
  try {
    for (const root of [together, single]) {
      new MemoryStore(root).index().refresh('fast');
      prepare(root);
    }
    const got = run(together, argv);
    const want = oneByOne(() => run(single, argv));
    assert.deepEqual(got.reply, want.reply);
    assert.deepEqual(got.files, want.files);
    return { ...got, singly: want.rebuilds };
  } finally {
    for (const root of [together, single]) chmodSync(join(root, 'facts'), 0o755);
    rmSync(together, { recursive: true, force: true });
    rmSync(single, { recursive: true, force: true });
  }
}

for (const n of [2, 3, 10]) {
  test(`${n} facts: index.md is rebuilt once for the list`, () => {
    const candidates = both(n, CANDIDATES);
    assert.equal(candidates.reply.code, 0);
    assert.match(candidates.reply.out, new RegExp(`archived ${n} — index now`));
    assert.deepEqual([candidates.rebuilds, candidates.singly], [1, n]);

    const merged = both(n, merge(doneNames(n), '--apply'));
    assert.equal(merged.reply.code, 0);
    assert.deepEqual([merged.rebuilds, merged.singly], [1, n + 1]); // one for the save and the list together
    assert.equal(merged.files['index.md'][0].split('\n').length, 4);
  });
}

test('a dry run, no candidate and one candidate are as before', () => {
  assert.equal(both(3, ['candidates']).rebuilds, 0);
  assert.equal(both(3, merge(doneNames(3))).rebuilds, 0);
  assert.equal(both(0, CANDIDATES).rebuilds, 0);
  assert.equal(both(1, CANDIDATES).rebuilds, 1);
});

test('a taken archive name stops the list there, the facts before it archived', () => {
  for (const [at, archived] of [[0, 0], [2, 2], [4, 4]]) {
    const taken = (root) => put(root, `archive/${doneName(at)}.md`, fact(doneName(at), 'an older copy'));
    const { reply, files } = both(5, CANDIDATES, taken);
    assert.equal(reply.code, 1);
    assert.equal(
      reply.err,
      `candidates failed at '${doneName(at)}': fact '${doneName(at)}' is already archived; refusing to overwrite it; ${archived} already archived\n`,
    );
    assert.match(files[join('archive', `${doneName(at)}.md`)][0], /an older copy/);
    assert.equal(both(5, merge(doneNames(5), '--apply'), taken).reply.code, 1);
  }
});

test('a name given twice, a refused name and a malformed neighbour', () => {
  const twice = both(4, CANDIDATES, (root) => put(root, 'facts/other.md', fact('d-01', 'violin string gauge', DONE)));
  assert.match(twice.reply.err, /^candidates failed at 'd-01': fact 'd-01' is already archived; refusing to overwrite it; 2 already archived\n$/);
  assert.ok(twice.files[join('facts', 'other.md')], 'the second file of that name stays');
  const refused = both(3, CANDIDATES, (root) => put(root, 'facts/x_y.md', fact('x_y', 'violin string gauge', DONE)));
  assert.match(refused.reply.err, /^candidates failed at 'x_y': invalid name .*; 3 already archived\n$/);
  assert.equal(both(3, merge(['d-01', 'd-00', 'd-01'], '--apply')).reply.code, 0);
  const malformed = both(3, CANDIDATES, (root) => put(root, 'facts/broken.md', 'no frontmatter\n'));
  assert.deepEqual([malformed.reply.code, malformed.rebuilds], [1, 0]);
});

test('the budget of a merge counts the originals, and a merge over it writes nothing', () => {
  const indexBytes = 400; // more than the index after the merge, less than with the originals beside it
  const over = both(10, [...merge(doneNames(10), '--apply'), '--budget', String(indexBytes)]);
  assert.equal(over.reply.code, 1);
  assert.match(over.reply.err, /memory index is \d+ bytes, budget is 400/);
  assert.equal(over.files[join('facts', 'merged-one.md')], undefined);
  const fits = both(10, merge(doneNames(10), '--apply'));
  assert.ok(Buffer.byteLength(fits.files['index.md'][0]) < indexBytes);
});

test('an index.md that cannot be written puts every fact back', () => {
  const asFolder = (root) => mkdirSync(join(root, 'index.md'));
  const { reply, files } = both(3, CANDIDATES, asFolder);
  assert.equal(reply.code, 1);
  for (const name of doneNames(3)) assert.ok(files[join('facts', `${name}.md`)][1], `${name} is back, with its date`);
  assert.equal(both(3, merge(doneNames(3), '--apply'), asFolder).reply.code, 1);
});

/** `body()` with `fs`'s `link` and `rename` handed to `around`, which makes the call by `go()`. */
function moves(around, body) {
  const real = { linkSync: fs.linkSync, renameSync: fs.renameSync };
  for (const [name, call] of Object.entries(real)) {
    fs[name] = (from, to) => around(String(from), String(to), () => call(from, to));
  }
  syncBuiltinESMExports();
  try {
    return body();
  } finally {
    Object.assign(fs, real);
    syncBuiltinESMExports();
  }
}

test('a copy that comes to archive/ while the list moves is kept, and the list ends there', () => {
  const taken = (root) => join(root, 'archive', 'd-02.md');
  // As soon as the first fact has moved, and right before the move of the fact ahead of it.
  for (const [at, before] of [['d-00.md', false], ['d-01.md', true]]) {
    const root = bed(4);
    const late = (from, to, go) => {
      const now = to === join(root, 'archive', at);
      if (now && before) writeFileSync(taken(root), 'an older copy');
      go();
      if (now && !before) writeFileSync(taken(root), 'an older copy');
    };
    const { reply, files } = moves(late, () => run(root, CANDIDATES));
    assert.deepEqual([reply.code, files[join('archive', 'd-02.md')][0]], [1, 'an older copy']);
    assert.equal(reply.err, "candidates failed at 'd-02': fact 'd-02' is already archived; refusing to overwrite it; 2 already archived\n");
    assert.deepEqual(readdirSync(join(root, 'archive')), ['d-00.md', 'd-01.md', 'd-02.md']);
    assert.deepEqual(readdirSync(join(root, 'facts')), ['d-02.md', 'd-03.md', 'keep-one.md', 'keep-two.md']);
    assert.equal(files['index.md'][0], new MemoryStore(root).indexText());
    rmSync(root, { recursive: true, force: true });
  }
  // A merge, and the same moment as when each fact is archived on its own.
  for (const argv of [CANDIDATES, merge(doneNames(4), '--apply')]) {
    const late = (from, to, go) => {
      go();
      if (to.endsWith(join('archive', 'd-00.md'))) writeFileSync(to.replace('d-00', 'd-02'), 'an older copy');
    };
    assert.equal(moves(late, () => both(4, argv)).reply.code, 1);
  }
});

test('a fact that cannot be put back stays in archive/, the others go back', () => {
  const asFolder = (root) => mkdirSync(join(root, 'index.md'));
  const stuck = (from, to, go) => {
    if (from.endsWith(join('archive', 'd-00.md'))) throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO', errno: -5, syscall: 'rename' });
    go();
  };
  const { reply, files } = moves(stuck, () => both(3, CANDIDATES, asFolder));
  assert.match(reply.err, /^bantamkit-memory: \[Errno 5\] .*d-00\.md/);
  assert.deepEqual(['d-00', 'd-01', 'd-02'].map((name) => join('facts', `${name}.md`) in files), [false, true, true]);
  assert.ok(join('archive', 'd-00.md') in files);
});

// platform-checked: no mode stops root, and on Windows a folder's mode stops nobody.
test('a facts/ that gives no name up is left as it was', { skip: !posix || process.getuid() === 0 }, () => {
  const { reply, files } = both(3, CANDIDATES, (root) => chmodSync(join(root, 'facts'), 0o555));
  assert.equal(reply.code, 1);
  assert.deepEqual(Object.keys(files).filter((name) => name.startsWith('archive')), ['archive']);
});

test('a dangling link in archive/ is left alone unless its fact is archived', { skip: !posix }, () => {
  const link = (root) => symlinkSync('nowhere', join(root, 'archive', 'd-02.md'));
  assert.equal(both(3, CANDIDATES, link).reply.code, 0);
  const stuck = both(3, CANDIDATES, (root) => { link(root); mkdirSync(join(root, 'index.md')); });
  assert.equal(stuck.files[join('archive', 'd-02.md')], '-> nowhere');
});

test('a fault that comes and goes leaves the work to the one-by-one way', () => {
  const root = bed(4);
  const { rebuildIndex } = proto;
  try {
    let calls = 0;
    proto.rebuildIndex = function (...args) {
      calls += 1;
      if (calls === 1) {
        put(root, 'facts/late.md', 'not a fact\n'); // another program's file, gone a moment later
        try {
          return rebuildIndex.apply(this, args);
        } finally {
          rmSync(join(root, 'facts', 'late.md'));
        }
      }
      return rebuildIndex.apply(this, args);
    };
    const store = new MemoryStore(root);
    assert.equal(store.internals().archiveFirst(doneNames(4)), 0);
    assert.deepEqual(readdirSync(join(root, 'archive')), []);
    assert.equal(readFileSync(join(root, 'index.md'), 'utf8'), store.indexText());
    assert.equal(store.internals().archiveFirst(doneNames(4)), 4);
  } finally {
    proto.rebuildIndex = rebuildIndex;
    rmSync(root, { recursive: true, force: true });
  }
});

/** Runs `script` in a process of its own that may use at most 20 seconds of CPU. */
const limited = ['-c', 'ulimit -t 20; exec "$0" "$@"', process.execPath, '--input-type=module', '-e'];

for (const [what, call, kept] of [
  ['the list', `store.internals().archiveFirst(${JSON.stringify(doneNames(6))})`, []],
  ['a merge', `store.merge(${JSON.stringify(doneNames(6))}, 'merged-one', 'project', 'copper kettle descaling', 'b', null, null, true)`, ['merged-one']],
]) test(`a process killed in ${what} loses no fact and doubles none`, { skip: !posix }, () => {
  for (const after of [0, 3, 6]) {
    const root = bed(6);
    try {
      const first = new MemoryStore(root);
      first.index().refresh('fast');
      writeFileSync(join(root, 'index.md'), first.indexText());
      const before = readFileSync(join(root, 'index.md'), 'utf8');
      const killed = spawnSync('/bin/sh', [...limited, `
        import fs from 'node:fs';
        import { syncBuiltinESMExports } from 'node:module';
        import { MemoryStore } from ${JSON.stringify(STORE_JS)};
        const store = new MemoryStore(${JSON.stringify(root)});
        const die = () => process.kill(process.pid, 'SIGKILL');
        const { renameSync } = fs;
        let moves = 0;
        fs.renameSync = (from, to) => {
          if (String(to).includes('/archive/') && (moves += 1) === ${after + 1}) die();
          return renameSync(from, to);
        };
        syncBuiltinESMExports();
        store.rebuildIndex = die;
        ${call};
      `]);
      assert.equal(killed.signal, 'SIGKILL', String(killed.stderr));
      const live = readdirSync(join(root, 'facts'));
      const gone = readdirSync(join(root, 'archive'));
      assert.deepEqual(gone, doneNames(after).map((name) => `${name}.md`));
      assert.deepEqual([...live, ...gone].sort(), [...doneNames(6), 'keep-one', 'keep-two', ...kept].map((name) => `${name}.md`));
      assert.equal(readFileSync(join(root, 'index.md'), 'utf8'), before);

      rmSync(join(root, 'store.lock')); // the dead process's lock goes stale after ten seconds
      const store = new MemoryStore(root);
      assert.equal(store.save('project', 'next-one', 'harbour tide tables', 'b').status, 'saved');
      assert.equal(readFileSync(join(root, 'index.md'), 'utf8'), store.indexText());
      assert.equal(store.recall('walnut', 20, false).length, 6 - after);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test('a save of another process waits for the list, and neither is lost', async () => {
  const root = bed(6);
  const { rebuildIndex } = proto;
  try {
    const ready = join(root, 'ready');
    const saver = spawn(process.execPath, ['--input-type=module', '-e', `
      import { writeFileSync, existsSync } from 'node:fs';
      import { MemoryStore } from ${JSON.stringify(STORE_JS)};
      const store = new MemoryStore(${JSON.stringify(root)});
      const until = Date.now() + 10_000; // a list without a lock must not leave this process behind
      while (Date.now() < until && !existsSync(${JSON.stringify(join(root, 'store.lock'))})) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2);
      writeFileSync(${JSON.stringify(ready)}, '');
      process.exit(store.save('project', 'other-one', 'harbour tide tables', 'b').status === 'saved' ? 0 : 1);
    `], { stdio: 'inherit' });
    const ended = new Promise((done) => { saver.on('exit', done); });
    const nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    proto.rebuildIndex = function (...args) {
      proto.rebuildIndex = rebuildIndex;
      for (let i = 0; i < 5000 && !existsSync(ready); i += 1) nap(2);
      nap(200);
      assert.ok(existsSync(ready), 'the other process never started its save');
      assert.ok(!existsSync(join(root, 'facts', 'other-one.md')), 'it wrote while the list held the lock');
      return rebuildIndex.apply(this, args);
    };
    const store = new MemoryStore(root);
    assert.equal(store.internals().archiveFirst(doneNames(6)), 6);
    assert.equal(await ended, 0);
    assert.deepEqual(readdirSync(join(root, 'facts')).sort(), ['keep-one.md', 'keep-two.md', 'other-one.md']);
    assert.equal(readdirSync(join(root, 'archive')).length, 6);
    assert.equal(readFileSync(join(root, 'index.md'), 'utf8'), store.indexText());
  } finally {
    proto.rebuildIndex = rebuildIndex;
    rmSync(root, { recursive: true, force: true });
  }
});
