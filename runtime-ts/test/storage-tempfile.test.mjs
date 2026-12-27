/**
 * Every file this package replaces as a whole goes through `storage/tempfile.ts` (#316 J105-PT112): a
 * new file with a random name, created exclusively. The Python twin is
 * `runtime-py/tests/test_storage_tempfile.py`.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { dispatchHook, newRun } from '../dist/hookadapter.js';
import { layerTerms, sidecarPath, writeEntries } from '../dist/memory/queries.js';
import { MemoryStore } from '../dist/memory/store.js';
import * as skillreport from '../dist/skillreport.js';
import { ColdIndex } from '../dist/storage/coldindex.js';
import { HotIndex } from '../dist/storage/hotindex.js';
import { removeStaleTemps } from '../dist/storage/lock.js';
import { childSweep } from '../dist/storage/retention.js';
import { retentionFs } from '../dist/storage/retentionfs.js';
import { saveTurn } from '../dist/touch/bashturn.js';
import { TouchGraph } from '../dist/touch/graph.js';
import { nextSeq } from '../dist/touch/log.js';

const posix = { skip: process.platform === 'win32' ? 'links and mode bits are POSIX' : false };
const NOW = '2026-10-16T12:00:00.000Z';
/** Larger than any system's highest pid, so no process has it. */
const DEAD = 2_000_000_000;

function bed(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tempfile-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, '.bantamkit'));
  return dir;
}

function setEnv(t, vars) {
  for (const [name, value] of Object.entries(vars)) {
    const was = process.env[name];
    process.env[name] = value;
    t.after(() => (was === undefined ? delete process.env[name] : (process.env[name] = was)));
  }
}

/** `body` run with `patch` over the exports of `module`. */
function patched(module, patch, body) {
  const real = Object.fromEntries(Object.keys(patch).map((name) => [name, module[name]]));
  Object.assign(module, patch);
  syncBuiltinESMExports();
  try {
    return body();
  } finally {
    Object.assign(module, real);
    syncBuiltinESMExports();
  }
}

const query = (dir) => writeEntries(sidecarPath(dir, dir), new Map([['a', [['what is a'], 'sha']]]));
const doc = { file: 'a.md', name: 'a', description: 'release', type: 'project', keywords: [], links: [], created: '', body: '' };

/** Each writer, and the files it replaces. */
const WRITERS = {
  'the skill audit': [['skill-audit.json'], (dir) => skillreport.daily(dir, null, NOW)],
  'the query sidecar': [['<sha>.json'], query],
  'the term cache': [['<sha>.json', '<sha>.qterms.json'], (dir) => {
    query(dir);
    layerTerms(dir, dir);
  }],
  'the cold index': [['manifest.json', 'seg-000001.json', 'shard-*.json'], (dir) => new ColdIndex('t', dir).addDocs(new Map([['a', doc]]))],
  'the hot index': [['<sha>.v6.d*', '<sha>.v6.head', '<sha>.v6.p*'], (dir) => {
    new MemoryStore(path.join(dir, 'store')).save('project', 'a', 'the release', 'b');
    fs.rmSync(path.join(dir, 'index'), { recursive: true, force: true });
    new HotIndex(path.join(dir, 'store'), 'facts', dir, path.join(dir, 'index')).refresh('full');
  }],
  'the retention record': [['retention.json'], (dir) => childSweep([path.join(dir, 'root'), dir], NOW)],
  'the job archive': [['j.json.gz'], (dir) => retentionFs.writeArchive(path.join(dir, 'archive', 'j.json.gz'), Buffer.from('x'))],
  'the usage log': [['events.jsonl'], (dir) => {
    const projects = path.join(dir, '.claude', 'projects', 'p');
    fs.mkdirSync(projects, { recursive: true });
    fs.writeFileSync(path.join(projects, 'live.jsonl'), '{}\n');
    fs.writeFileSync(path.join(dir, 'events.jsonl'), `${JSON.stringify({ session: 'live', pad: 'x'.repeat(200) })}\n`.repeat(20_000));
    const run = newRun({ platform: { setEnv() {}, writeStdout() {} } });
    dispatchHook(run, { hook_event_name: 'PostToolUse', tool_name: 'Glob', session_id: 'live', cwd: dir }, () => null);
  }],
  'the shell turn': [['ledger-s.turn.json'], (dir) => saveTurn(dir, 's', new Map([['a', [1, 2]]]), 1)],
  'the turn count': [['ledger-s.seq.json'], (dir) => nextSeq(dir, 's')],
  'the touch graph': [['r.json'], (dir) => new TouchGraph(dir, { id: 'r', top: dir }).write('{}')],
};

const plain = (name) => name.replace(/^[0-9a-f]{16}\./, '<sha>.').replace(/-[0-9]{2}\.json$/, '-*.json').replace(/\.v6\.([pd])[0-9]+$/, '.v6.$1*');

for (const [what, [targets, write]] of Object.entries(WRITERS)) {
  test(`${what} goes through a new file with a random name`, (t) => {
    const dir = bed(t);
    setEnv(t, { HOME: dir, USERPROFILE: dir, TOOL_METRICS_DIR: dir, BANTAMKIT_RETENTION: 'on', BANTAMKIT_SKILL_AUDIT: 'on' });
    const made = new Set();
    const landed = new Set();
    const { openSync, renameSync } = fs;
    patched(fs, {
      openSync(p, flags, ...rest) {
        if (flags === 'wx') made.add(p);
        return openSync(p, flags, ...rest);
      },
      renameSync(from, to) {
        if (!to.includes(`${path.sep}facts${path.sep}`) && !to.endsWith('index.md')) {
          assert.ok(made.has(from), `${from} was not created exclusively`);
          assert.match(from.slice(to.length), new RegExp(`^\\.${process.pid}\\.[0-9a-f]{8}\\.tmp$`));
          landed.add(plain(path.basename(to)));
        }
        return renameSync(from, to);
      },
    }, () => write(dir));
    assert.deepEqual([...landed].filter((name) => targets.includes(name)).sort(), [...targets].sort());
    assert.deepEqual(fs.readdirSync(dir, { recursive: true }).filter((n) => n.endsWith('.tmp')), []);
  });
}

test('a link at the very name is refused, and the file it points at is left alone', posix, async (t) => {
  const { replaceFile } = await import('../dist/storage/tempfile.js');
  const dir = bed(t);
  const victim = path.join(dir, 'user.md');
  const file = path.join(dir, 'f.json');
  fs.writeFileSync(victim, 'keep');
  fs.symlinkSync(victim, `${file}.${process.pid}.01020304.tmp`);
  patched(crypto, { randomBytes: () => Buffer.from([1, 2, 3, 4]) }, () => {
    assert.throws(() => replaceFile(file, 'mine'), { code: 'EEXIST' });
  });
  assert.equal(fs.readFileSync(victim, 'utf8'), 'keep');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['.bantamkit', `f.json.${process.pid}.01020304.tmp`, 'user.md']);
});

test('a new file is its owner\'s alone, a replaced one keeps its mode, a link is replaced', posix, async (t) => {
  const { replaceFile } = await import('../dist/storage/tempfile.js');
  const dir = bed(t);
  const file = path.join(dir, 'f.json');
  const mode = () => fs.lstatSync(file).mode & 0o7777;
  replaceFile(file, 'é\ud800');
  assert.equal(mode(), 0o600);
  assert.deepEqual(fs.readFileSync(file), Buffer.from('é\ufffd'));
  // platform-checked: `posix` skips this on Windows, which has no mode bits to keep
  fs.chmodSync(file, 0o644);
  replaceFile(file, Buffer.from([0, 255]));
  assert.equal(mode(), 0o644);
  assert.deepEqual(fs.readFileSync(file), Buffer.from([0, 255]));
  replaceFile(file, '', 0o600);
  assert.equal(mode(), 0o600);
  fs.renameSync(file, path.join(dir, 'target'));
  fs.symlinkSync(path.join(dir, 'target'), file);
  replaceFile(file, 'x');
  assert.ok(fs.lstatSync(file).isFile());
  assert.equal(fs.readFileSync(path.join(dir, 'target'), 'utf8'), '');
});

for (const step of ['writeSync', 'closeSync', 'renameSync', 'written']) {
  test(`a replacement whose ${step} fails leaves the old file and no temp`, async (t) => {
    const { replaceFile } = await import('../dist/storage/tempfile.js');
    const dir = bed(t);
    const file = path.join(dir, 'f.json');
    fs.writeFileSync(file, 'old');
    const full = () => {
      throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
    };
    const { closeSync } = fs;
    const fail = step === 'closeSync' ? (fd) => (closeSync(fd), full()) : full;
    patched(fs, step === 'written' ? {} : { [step]: fail }, () => {
      assert.throws(() => replaceFile(file, 'new', undefined, step === 'written' ? full : undefined), { code: 'ENOSPC' });
    });
    assert.equal(fs.readFileSync(file, 'utf8'), 'old');
    assert.deepEqual(fs.readdirSync(dir).sort(), ['.bantamkit', 'f.json']);
  });
}

test('the sweep removes both forms of name, of dead processes only', posix, (t) => {
  const dir = bed(t);
  const old = Date.now() / 1000 - 60;
  const plant = (name, at = old) => {
    fs.writeFileSync(path.join(dir, name), 'partial');
    fs.utimesSync(path.join(dir, name), at, at);
  };
  const gone = [`a.json.${DEAD}.0badc0de.tmp`, `a.json.${DEAD}.tmp`];
  const kept = [
    `a.json.${process.pid}.0badc0de.tmp`, // this process
    `a.json.${process.ppid}.tmp`,
    'a.json.1.tmp', // another user's process: it may not be asked, but it lives
    `b.json.${DEAD}.0badc0de.tmp`, // another file's
    `a.json.${DEAD}.0badc0d.tmp`, // seven digits
    `a.json.${DEAD}.0BADC0DE.tmp`,
    'a.json.0badc0de.tmp', // no pid
    `${DEAD}.0badc0de.tmp`,
    `.${DEAD}.tmp`,
    '.tmp',
  ];
  for (const name of [...gone, ...kept]) plant(name);
  plant(`a.json.${DEAD + 1}.0badc0de.tmp`, Date.now() / 1000); // too young
  fs.mkdirSync(path.join(dir, `a.json.${DEAD + 2}.0badc0de.tmp`));
  fs.symlinkSync('nowhere', path.join(dir, `a.json.${DEAD + 3}.0badc0de.tmp`));
  const before = fs.readdirSync(dir);
  assert.deepEqual(removeStaleTemps(dir, (base) => base === 'a.json'), gone);
  assert.deepEqual(fs.readdirSync(dir).sort(), before.filter((n) => !gone.includes(n)).sort());
});
