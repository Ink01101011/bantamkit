/**
 * A save lists `facts/` three times and parses each file once: what a pass reads is kept until the
 * save ends, and used again while the file's stat has not moved. Everything else must be as it is
 * without the keep, so each case runs both ways on two equal stores and compares the reply and
 * every file. `tests/python/test_memory_save_reads.py` is the Python half.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, unlinkSync,
  utimesSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { MemoryStore } from '../dist/memory/store.js';
import { lstatStamp } from '../dist/storage/statstamp.js';

const STORE_JS = new URL('../dist/memory/store.js', import.meta.url).href;
const LONG_AGO = new Date('2026-01-02T00:00:00Z');
const posix = process.platform !== 'win32';

const fact = (name, description, more = '', body = 'body') =>
  `---\nname: ${name}\ndescription: ${description}\ntype: project\ncreated: '2026-01-01'\nlast_recalled: null\nlinks: []\n${more}---\n\n${body}\n`;

const NESTED = 'priority: high\nowners:\n  lead: ann\n  since: 2026-03-04\ntags:\n- one\n- 2\n__proto__: kept\n';

function put(root, file, text) {
  const p = join(root, 'facts', file);
  writeFileSync(p, text);
  utimesSync(p, LONG_AGO, LONG_AGO);
}

/** A store of six facts of every readable shape: plain, hand-written keys, CRLF, undated, one name twice. */
function bed() {
  const root = mkdtempSync(join(tmpdir(), 'bk-save-reads-'));
  mkdirSync(join(root, 'facts'));
  mkdirSync(join(root, 'archive'));
  put(root, 'plain.md', fact('plain', 'zebra crossing lights'));
  put(root, 'nested.md', fact('nested', 'quartz mining permit', NESTED));
  put(root, 'crlf.md', fact('crlf', 'harbour tide tables', 'keywords:\n- tide\n').replace(/\n/g, '\r\n'));
  put(root, 'undated.md', '---\nname: undated\ndescription: violin string gauge\ntype: user\n---\n\nno date\n');
  put(root, 'same.md', fact('same', 'copper kettle descaling'));
  put(root, 'same-again.md', fact('same', 'orchard frost warning'));
  return root;
}

const open = (root, options = {}) =>
  new MemoryStore(root, { today: () => '2026-12-01', now: () => '2026-12-01T00:00:00Z', ...options });

/** `store` as it is without the keep: every pass reads every file. */
function withoutKeep(store) {
  Object.defineProperty(store, 'saveReads', { get: () => null, set() {} });
  return store;
}

/** Calls `each(n)` before the store's n-th listing of `facts/`, from 1. */
function onPass(store, each) {
  const { factPaths } = store;
  let n = 0;
  store.factPaths = function () {
    n += 1;
    each(n);
    return factPaths.call(this);
  };
}

/** The files read from the disk, by name, with how often. */
function countParses(store) {
  const seen = {};
  const { parseFact } = store;
  store.parseFact = function (path, ...rest) {
    const file = path.slice(path.lastIndexOf('/') + 1);
    seen[file] = (seen[file] ?? 0) + 1;
    return parseFact.call(this, path, ...rest);
  };
  return seen;
}

function tree(root) {
  const out = {};
  for (const dir of ['', 'facts', 'archive']) {
    for (const f of readdirSync(join(root, dir)).sort()) {
      const p = join(root, dir, f);
      if (!statSync(p).isFile()) continue;
      try {
        out[join(dir, f)] = readFileSync(p, 'latin1');
      } catch (e) {
        out[join(dir, f)] = e.code;
      }
    }
  }
  return out;
}

/** The reply or the refusal of one save, and the store after it, with the root's own name taken out. */
function outcome(root, args, options, keep, prepare, pass) {
  const s = open(root, options);
  if (!keep) withoutKeep(s);
  prepare?.(root, s);
  if (pass) onPass(s, (n) => pass(root, n));
  let reply;
  try {
    reply = s.save(...args);
  } catch (e) {
    reply = { error: e.name, message: e.message };
  }
  return JSON.parse(JSON.stringify({ reply, tree: tree(root) }).replaceAll(root, '<root>'));
}

function bothWays(args, { options, prepare, pass, make = bed } = {}) {
  const roots = [make(), make()];
  try {
    const [plain, kept] = roots.map((root, i) => outcome(root, args, options, i === 1, prepare, pass));
    assert.deepEqual(kept, plain);
    return kept;
  } finally {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  }
}

const NEW = ['project', 'fresh-one', 'walnut table varnish', 'the body', ['plain'], ['varnish']];

/** Rewrites `file` in place: same size, same inode, mtime put back. */
function sneak(root, file, from, to) {
  assert.equal(from.length, to.length);
  const p = join(root, 'facts', file);
  const before = statSync(p, { bigint: true });
  writeFileSync(p, readFileSync(p, 'utf8').replace(from, to));
  utimesSync(p, LONG_AGO, LONG_AGO);
  const after = statSync(p, { bigint: true });
  for (const k of ['ino', 'size', 'mtimeNs']) assert.equal(after[k], before[k], k);
}

test('a new fact, an update and a duplicate', () => {
  const made = bothWays(NEW);
  assert.equal(made.reply.status, 'saved');
  assert.equal(made.tree['index.md'].split('\n').length, 8);
  const updated = bothWays(['project', 'nested', 'quartz mining permit renewed', 'new body']);
  assert.match(updated.tree['facts/nested.md'], /owners:\n {2}lead: ann\n {2}since: 2026-03-04\ntags:\n- one\n- 2\n__proto__: kept\n/);
  assert.equal(bothWays(['project', 'other', 'zebra crossing lights plain', 'b']).reply.similar, 'plain');
  assert.equal(bothWays(['project', 'same', 'copper kettle polish', 'b']).reply.status, 'saved');
});

test('an empty store', () => {
  const make = () => mkdtempSync(join(tmpdir(), 'bk-save-reads-'));
  assert.equal(bothWays(NEW, { make }).reply.status, 'saved');
});

test('a budget refusal puts back a new and an existing fact', () => {
  const options = { indexBudget: 120 };
  for (const args of [NEW, ['project', 'plain', 'zebra crossing repainted', 'other body']]) {
    const got = bothWays(args, { options });
    assert.equal(got.reply.error, 'MemoryBudgetExceeded');
    assert.equal(got.tree['facts/fresh-one.md'], undefined);
    assert.match(got.tree['facts/plain.md'], /zebra crossing lights/);
  }
});

test('a neighbour that cannot be read is skipped with its sentence, and never overwritten', () => {
  const prepare = (root) => {
    put(root, 'broken.md', 'no frontmatter\n');
    put(root, 'badkeys.md', fact('badkeys', 'gravel path', 'keywords: 7\n'));
    writeFileSync(join(root, 'facts', 'bytes.md'), Buffer.from([0x2d, 0xff, 0xfe]));
    mkdirSync(join(root, 'facts', 'folder.md'));
  };
  const got = bothWays(NEW, { prepare });
  assert.deepEqual(got.reply.skipped.map((s) => s.file).sort(), ['badkeys.md', 'broken.md', 'bytes.md', 'folder.md']);
  const refused = bothWays(['project', 'broken', 'walnut table varnish', 'b'], { prepare });
  assert.match(refused.reply.message, /would overwrite that file, so nothing was saved/);
});

test('an unreadable neighbour and a link', { skip: !posix || process.getuid() === 0 }, () => {
  const got = bothWays(NEW, {
    prepare(root) {
      put(root, 'shut.md', fact('shut', 'gravel path'));
      chmodSync(join(root, 'facts', 'shut.md'), 0);
      symlinkSync(join(root, 'facts', 'plain.md'), join(root, 'facts', 'link.md'));
    },
  });
  assert.deepEqual(got.reply.skipped.map((s) => s.file).sort(), ['link.md', 'shut.md']);
});

test('one save parses each file once, a refused file in every pass, and keeps nothing after', () => {
  const root = bed();
  try {
    put(root, 'broken.md', 'no frontmatter\n');
    const s = open(root);
    const seen = countParses(s);
    s.save(...NEW);
    assert.deepEqual(seen, {
      'broken.md': 3, 'crlf.md': 1, 'fresh-one.md': 1, 'nested.md': 1, 'plain.md': 1, 'same-again.md': 1, 'same.md': 1, 'undated.md': 1,
    });
    assert.equal(s.saveReads, null);
    s.save('project', 'fresh-one', 'walnut table wax', 'b');
    assert.equal(seen['plain.md'], 2);
    const tight = open(root, { indexBudget: 10 });
    assert.throws(() => tight.save(...NEW), /budget is 10/);
    assert.equal(tight.saveReads, null);
    onPass(s, () => { throw new RangeError('stop'); });
    assert.throws(() => s.save(...NEW), RangeError);
    assert.equal(s.saveReads, null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('what a pass hands out is a copy, down to nested values', () => {
  const root = bed();
  try {
    const s = open(root);
    const { readFact } = s;
    const handed = [];
    s.readFact = function (path, ...rest) {
      const got = readFact.call(this, path, ...rest);
      if (path.endsWith('nested.md')) {
        handed.push(structuredClone(got));
        got.links.push('x');
        got.keywords.push('x');
        for (const [, v] of got.extra) {
          if (Array.isArray(v)) v.push('x');
          else if (v !== null && typeof v === 'object') v.lead = 'x';
        }
        got.extra.push(['x', 'x']);
        got.description = 'x';
      }
      return got;
    };
    s.save(...NEW);
    assert.equal(handed.length, 3);
    assert.deepEqual(handed[1], handed[0]);
    assert.deepEqual(handed[2], handed[0]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

for (const at of [2, 3]) {
  test(`an edit from outside before pass ${at} is seen, with size and mtime put back`, () => {
    const got = bothWays(NEW, { pass: (root, n) => n === at && sneak(root, 'plain.md', 'zebra crossing', 'llama crossing') });
    assert.match(got.tree['index.md'], /llama crossing lights/);
    const gone = bothWays(NEW, { pass: (root, n) => n === at && put(root, 'same.md', 'x') });
    assert.doesNotMatch(gone.tree['index.md'], /copper/);
  });

  test(`an edit right after pass ${at - 1} has read the file is seen by the next`, () => {
    const got = bothWays(NEW, {
      prepare(root, s) {
        let pass = 0;
        let left = 1;
        onPass(s, (n) => { pass = n; });
        const { parseFact } = s;
        s.parseFact = function (path, ...rest) {
          const read = parseFact.call(this, path, ...rest);
          // In a later pass it is read again only if it was edited since: the first edit is made in pass 1.
          if (path.endsWith('plain.md') && left > 0 && pass === at - 1) {
            left -= 1;
            sneak(root, 'plain.md', 'zebra crossing', 'llama crossing');
          } else if (path.endsWith('plain.md') && pass < at - 1) sneak(root, 'plain.md', 'body', 'BODY');
          return read;
        };
      },
    });
    assert.match(got.tree['index.md'], /llama crossing lights/);
  });

  test(`a file deleted and one added before pass ${at}`, () => {
    const got = bothWays(NEW, {
      pass(root, n) {
        if (n !== at) return;
        unlinkSync(join(root, 'facts', 'plain.md'));
        put(root, 'added.md', fact('added', 'glacier melt survey'));
        unlinkSync(join(root, 'facts', 'crlf.md'));
        put(root, 'crlf.md', fact('crlf', 'harbour crane rota'));
      },
    });
    assert.doesNotMatch(got.tree['index.md'], /zebra|tide tables/);
    assert.match(got.tree['index.md'], /glacier melt survey[^]*crane rota/);
  });
}

const child = (root, body) =>
  ['--input-type=module', '-e', `import { MemoryStore } from ${JSON.stringify(STORE_JS)};
const s = new MemoryStore(${JSON.stringify(root)});\n${body}`];

test('the stamp is of a regular file, and null for anything else', () => {
  const root = bed();
  try {
    const p = join(root, 'facts', 'plain.md');
    const st = statSync(p, { bigint: true });
    assert.equal(lstatStamp(p), [st.dev, st.ino, st.size, st.mtimeNs, st.ctimeNs].join(':'));
    const others = [join(root, 'facts'), join(root, 'none.md'), join(p, 'below'), 'nul\0byte'];
    if (posix) {
      symlinkSync(p, join(root, 'link'));
      symlinkSync(join(root, 'none.md'), join(root, 'dangling'));
      others.push(join(root, 'link'), join(root, 'dangling'));
    }
    for (const other of others) assert.equal(lstatStamp(other), null, other);
    // platform-checked: `posix` leaves this out on Windows, where a mode takes no right away.
    if (posix && process.getuid() !== 0) {
      chmodSync(p, 0);
      assert.match(lstatStamp(p), /^\d+:\d+:/); // the mode of the file does not stop a stat
      chmodSync(join(root, 'facts'), 0);
      const shut = lstatStamp(p);
      chmodSync(join(root, 'facts'), 0o755);
      assert.equal(shut, null);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('two processes save at once and no fact is lost', { timeout: 60_000 }, async () => {
  const root = bed();
  try {
    const run = (tag) =>
      new Promise((done) => {
        const p = spawn(process.execPath, child(root, `for (let i = 0; i < 20; i += 1) {
          const got = s.save('project', '${tag}-' + i, ['a', 'b', 'c', 'd'].map((w) => w + '${tag}' + i).join(' '), 'b');
          if (got.status !== 'saved') throw new Error(JSON.stringify(got));
        }`), { stdio: ['ignore', 'ignore', 'inherit'] });
        p.on('close', done);
      });
    assert.deepEqual(await Promise.all([run('left'), run('right')]), [0, 0]);
    const index = readFileSync(join(root, 'index.md'), 'utf8');
    for (const tag of ['left', 'right']) for (let i = 0; i < 20; i += 1) assert.ok(index.includes(`[[${tag}-${i}]]`), `${tag}-${i}`);
    assert.equal(index.split('\n').length - 1, 46);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a save killed between the fact and index.md is repaired by the next', { skip: !posix, timeout: 30_000 }, () => {
  const root = bed();
  try {
    open(root).save(...NEW);
    const args = child(root, `s.rebuildIndex = () => process.kill(process.pid, 'SIGKILL');
      s.save('project', 'cut-short', 'falcon nest camera', 'b'); setTimeout(() => {}, 5000);`);
    assert.equal(spawnSync(process.execPath, args).signal, 'SIGKILL');
    assert.ok(existsSync(join(root, 'facts', 'cut-short.md')));
    assert.doesNotMatch(readFileSync(join(root, 'index.md'), 'utf8'), /cut-short/);
    open(root).save('project', 'later', 'mosaic tile grout', 'b');
    assert.match(readFileSync(join(root, 'index.md'), 'utf8'), /cut-short[^]*later/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
