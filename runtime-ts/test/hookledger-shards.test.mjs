/**
 * The read ledger of a long session (`src/hookledger.ts`, SHARDS): above 128 reads they stand in 16 files.
 * The split changes no decision and no order, loses no record, and is dead as a whole after a compaction.
 *
 * REAL PROCESSES, one scratch HOME each. `series` runs many events in one process, for the ledgers that
 * are long; every race, kill and pause is between processes of their own.
 *
 * With `BANTAMKIT_TEST_PYTHON` (an interpreter that has the package's dependencies) and `PYTHONPATH`, the
 * hooks under test are the Python ones. `BANTAMKIT_TEST_BASE` names a built tree of 1.0.0: its hook then
 * stands beside the new one in the mixed cases, and the long run is compared with it byte for byte.
 * Without it a few lines that write the ledger as 1.0.0 does stand in.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const PYTHON = process.env.BANTAMKIT_TEST_PYTHON;
const BASE = process.env.BANTAMKIT_TEST_BASE;
const NODE = [process.execPath, join(packageRoot, 'dist', 'cli.js'), '--hook'];
const HOOK = PYTHON ? [PYTHON, '-m', 'bantamkit.mcpserver', '--hook'] : NODE;

const scratch = mkdtempSync(join(tmpdir(), 'bk-shards-'));
after(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const SID = 's1';
const AT = '2026-11-01T00:00:00.000Z';
const HEX = [...'0123456789abcdef'];
let beds = 0;

function newBed() {
  const root = join(scratch, `b${beds++}`);
  const bed = { root, home: join(root, 'home'), cwd: join(root, 'cwd'), transcript: join(root, 's.jsonl') };
  bed.hooks = join(bed.home, '.bantamkit', 'hooks');
  bed.ledger = join(bed.hooks, `ledger-${SID}.json`);
  for (const d of [bed.hooks, bed.cwd]) mkdirSync(d, { recursive: true });
  writeFileSync(bed.transcript, '{"type":"tool_use"}\n'.repeat(25));
  return bed;
}

const beside = (bed, part) => join(bed.hooks, `ledger-${SID}.${part}.json`);
const doc = (p) => JSON.parse(readFileSync(p, 'utf8'));
const names = (bed) => readdirSync(bed.hooks).filter((n) => n.startsWith('ledger-')).sort();
const lateOf = (bed) => names(bed).filter((n) => /\.\d+\.[0-9a-f]{8}\.late\.json$/.test(n));
const shardNames = HEX.map((h) => `ledger-${SID}.r${h}.json`);
const keyOf = (bed, name, transcript = bed.transcript) => `${transcript}|${join(bed.cwd, name)}||`;
const shardOf = (key) => `r${createHash('sha256').update(key).digest('hex')[0]}`;

function fileOf(bed, name) {
  const file = join(bed.cwd, name);
  if (!existsSync(file)) writeFileSync(file, `${name}\n`);
  return file;
}
const readOf = (bed, name, more = {}) => ({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: fileOf(bed, name) }, ...more });
const readsOf = (bed, prefix, n, more) => Array.from({ length: n }, (_, i) => readOf(bed, `${prefix}${i}`, more));
const keysFor = (bed, prefix, n) => Array.from({ length: n }, (_, i) => keyOf(bed, `${prefix}${i}`));
const SAVE = { hook_event_name: 'PostToolUse', tool_name: 'mcp__bantamkit__memory_save', tool_input: { name: 'z' }, tool_response: {} };
const POST_COMPACT = { hook_event_name: 'PostCompact' };
const PRE_COMPACT = { hook_event_name: 'PreCompact', trigger: 'manual' };

function recordFor(bed, name, more = {}) {
  const st = statSync(fileOf(bed, name));
  return { sig: `${st.mtimeMs}|${st.size}`, at: AT, count: 1, refused: false, transcript: bed.transcript, file: join(bed.cwd, name), ...more };
}
/** A ledger of `n` records as 1.0.0 leaves it: one file. */
function seed(bed, prefix, n, more = {}) {
  const reads = Object.fromEntries(Array.from({ length: n }, (_, i) => [keyOf(bed, `${prefix}${i}`), recordFor(bed, `${prefix}${i}`)]));
  writeFileSync(bed.ledger, JSON.stringify({ reads, ...more }));
}

const payload = (bed, event) => JSON.stringify({ cwd: bed.cwd, session_id: SID, transcript_path: bed.transcript, ...event });

function start(bed, command, input, env = {}) {
  const child = spawn(command[0], command.slice(1), { cwd: bed.cwd, env: { ...process.env, HOME: bed.home, USERPROFILE: bed.home, PYTHONDONTWRITEBYTECODE: '1', ...env } });
  const done = new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', reject);
    child.on('close', (status, signal) => resolve({ status, signal, stdout, stderr }));
  });
  child.stdin.end(input);
  return done;
}
const logOf = (bed) => {
  const p = join(bed.hooks, 'hook-log.jsonl');
  return existsSync(p) ? readFileSync(p, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
};
async function finished(bed, running) {
  const r = await running;
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, '');
  assert.deepEqual(logOf(bed).filter((l) => l.event === 'error'), []);
  return r.stdout;
}
/** One hook process; its stdout. */
const hook = (bed, event, command = HOOK, env = {}) => finished(bed, start(bed, command, payload(bed, event), env));
const denied = (out) => out.includes('"deny"');

const nodeSeries = (tree) => `
import { readFileSync } from 'node:fs';
const load = (f) => import(${JSON.stringify(pathToFileURL(join(tree, 'dist/')).href)} + f);
const { dispatchHook, hookInput, newRun } = await load('hookadapter.js');
const { NODE_PLATFORM } = await load('hookio.js');
const outs = [];
for (const text of JSON.parse(readFileSync(0, 'utf8'))) {
  let out = '';
  const run = newRun({ platform: { ...NODE_PLATFORM, writeStdout: (t) => { out += t; } } });
  dispatchHook(run, hookInput(run, text), () => null);
  outs.push(out);
}
process.stdout.write(JSON.stringify(outs));
`;
const PYTHON_SERIES = `
import contextlib, io, json, sys
from bantamkit import hookadapter
outs = []
for text in json.loads(sys.stdin.buffer.read()):
    out = io.TextIOWrapper(io.BytesIO(), encoding="utf-8", newline="")
    with contextlib.redirect_stdout(out):
        hookadapter.run_hook(io.BytesIO(text.encode()))
    out.flush()
    outs.append(out.buffer.getvalue().decode())
sys.stdout.write(json.dumps(outs))
`;
const inNode = (tree) => [process.execPath, '--input-type=module', '-e', nodeSeries(tree)];
const SERIES = PYTHON ? [PYTHON, '-c', PYTHON_SERIES] : inNode(packageRoot);
/** Many events, one after another in one process; what each of them answered. */
const series = async (bed, events, command = SERIES) => JSON.parse(await finished(bed, start(bed, command, JSON.stringify(events.map((e) => payload(bed, e))))));

/** Every record of the session, by the rules of the files: only shards of the ledger's own split count. */
function records(bed) {
  const main = existsSync(bed.ledger) ? doc(bed.ledger) : { reads: {} };
  const rows = [];
  for (const h of main.gen ? HEX : []) {
    const p = beside(bed, `r${h}`);
    const shard = existsSync(p) ? doc(p) : {};
    if (shard.gen !== main.gen) continue;
    for (const [key, rec] of Object.entries(shard.reads)) {
      if (key.includes('|')) assert.equal(shardOf(key), `r${h}`);
      rows.push([key, rec]);
    }
  }
  rows.sort((a, b) => a[1].n - b[1].n || (a[0] < b[0] ? -1 : 1));
  return [...rows, ...Object.entries(main.reads)];
}
const keysIn = (bed) => records(bed).map(([key]) => key);
const missing = (bed, keys) => {
  const have = new Set(keysIn(bed));
  return keys.filter((k) => !have.has(k));
};
function assertSplit(bed) {
  const { gen, reads } = doc(bed.ledger);
  assert.match(gen, /^[0-9a-f]{16}$/);
  assert.deepEqual(reads, {});
  for (const h of HEX) assert.equal(doc(beside(bed, `r${h}`)).gen, gen);
  return gen;
}
const clean = (bed) => assert.deepEqual(readdirSync(bed.hooks).filter((n) => /\.(tmp|lock)$/.test(n)), []);
function age(path, seconds = 60) {
  const old = Date.now() / 1000 - seconds;
  utimesSync(path, old, old);
}

/** A process that holds `<file>.lock` until `free()`. */
function hold(file) {
  writeFileSync(`${file}.lock`, '', { flag: 'wx' });
  return { free: () => rmSync(`${file}.lock`) };
}
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The Node hook, which writes the file `mark` when it first touches `lock`. */
function tellsWhenAt(bed, lock, mark) {
  const preload = join(bed.root, 'at-the-lock.mjs');
  writeFileSync(preload, `import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module';
    const { writeFileSync } = fs; let told = false;
    for (const name of ['openSync', 'writeFileSync', 'linkSync', 'lstatSync', 'statSync', 'readFileSync']) {
      const real = fs[name];
      fs[name] = (...args) => {
        if (!told && args.some((arg) => String(arg).endsWith(${JSON.stringify(basename(lock))}))) { told = true; writeFileSync(${JSON.stringify(mark)}, ''); }
        return real(...args);
      };
    }
    syncBuiltinESMExports();`);
  return [process.execPath, '--import', pathToFileURL(preload).href, ...NODE.slice(1)];
}

/**
 * What 1.0.0 does with the ledger. Without a tree of it: a Read that finds its record unchanged and not
 * yet refused refuses, and the whole file is written again; a compaction unlinks the file.
 */
const STAND_IN = `
const fs = require('node:fs');
const e = JSON.parse(fs.readFileSync(0, 'utf8'));
const p = process.argv[1];
if (e.hook_event_name === 'PostCompact') { fs.rmSync(p, { force: true }); process.exit(0); }
const l = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : { reads: {} };
const file = e.tool_input.file_path; const st = fs.statSync(file); const sig = st.mtimeMs + '|' + st.size;
const key = e.transcript_path + '|' + file + '||'; const prev = l.reads[key]; const same = !!prev && prev.sig === sig;
if (same) { prev.count++; if (!prev.refused) { prev.refused = true; process.stdout.write('"deny"'); } }
else l.reads[key] = { sig, at: new Date().toISOString(), count: (prev ? prev.count : 0) + 1, refused: false, transcript: e.transcript_path, file };
fs.writeFileSync(p, JSON.stringify(l));
`;
const old = (bed, event) => hook(bed, event, BASE ? [process.execPath, join(BASE, 'runtime-ts', 'dist', 'cli.js'), '--hook'] : [process.execPath, '-e', STAND_IN, bed.ledger]);

/**
 * `event` as a hook that runs `middle` (a command and its input) once, right after it let go of the lock
 * of shard `part` for the first time.
 */
const NODE_AFTER = join(scratch, 'after.mjs');
writeFileSync(NODE_AFTER, `
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
const [end, command, input] = JSON.parse(process.env.AFTER);
delete process.env.AFTER;
let ran = false;
const { rmSync } = fs;
fs.rmSync = (p, ...more) => {
  rmSync(p, ...more);
  if (ran || !String(p).endsWith(end)) return;
  ran = true;
  const r = spawnSync(command[0], command.slice(1), { input, encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '' } });
  if (r.status !== 0) throw new Error('middle: ' + r.stderr);
};
syncBuiltinESMExports();
process.on('exit', () => { if (!ran) process.stderr.write('the point was not reached'); });
`);
const PYTHON_AFTER = `
import json, os, subprocess
end, command, given = json.loads(os.environ.pop("AFTER"))
from bantamkit import hookadapter
from bantamkit._generated import hookledger
release = hookledger.release_lock
ran = []
def after(lock, held):
    release(lock, held)
    if not ran and lock.endswith(end):
        ran.append(1)
        subprocess.run(command, input=given.encode(), stdout=subprocess.DEVNULL, check=True)
hookledger.release_lock = after
hookadapter.run_hook()
assert ran
`;
const afterShard = (bed, event, part, middle) =>
  hook(bed, event, PYTHON ? [PYTHON, '-c', PYTHON_AFTER] : [process.execPath, '--import', pathToFileURL(NODE_AFTER).href, ...NODE.slice(1)], {
    AFTER: JSON.stringify([`.${part}.json.lock`, ...middle]),
  });

describe('the read ledger in shards', { concurrency: 4 }, () => {
  test('128 reads stay in one file, the next one splits it once; every decision is that of one file', async () => {
    const bed = newBed();
    await series(bed, readsOf(bed, 'f', 128));
    assert.deepEqual(names(bed), [`ledger-${SID}.json`]);
    assert.deepEqual(Object.keys(doc(bed.ledger)), ['reads']);
    await hook(bed, readOf(bed, 'f128'));
    const gen = assertSplit(bed);
    assert.deepEqual(names(bed), [...shardNames, `ledger-${SID}.json`].sort());
    assert.deepEqual(keysIn(bed), keysFor(bed, 'f', 129));
    assert.deepEqual(records(bed).map(([, r]) => r.n).slice(0, 129), Array.from({ length: 129 }, (_, i) => i));

    const outs = await series(bed, readsOf(bed, 'f', 1000));
    assert.deepEqual(outs.map(denied), outs.map((_, i) => i < 129), 'read before the split: refused');
    assert.equal(denied(await hook(bed, readOf(bed, 'f3'))), false, 'once only');
    writeFileSync(join(bed.cwd, 'f4'), 'changed');
    assert.equal(denied(await hook(bed, readOf(bed, 'f4'))), false);
    assert.equal(denied(await hook(bed, readOf(bed, 'f4'))), true, 'the change arms it again');
    assert.equal(assertSplit(bed), gen, 'one split');
    assert.deepEqual(keysIn(bed), keysFor(bed, 'f', 1000));
    const byKey = Object.fromEntries(records(bed));
    assert.deepEqual([3, 4].map((i) => byKey[keyOf(bed, `f${i}`)].count), [3, 4]);
    // Several in one millisecond, and not in the order of their names.
    const down = Array.from({ length: 80 }, (_, i) => `z${99 - i}`);
    await series(bed, down.map((name) => readOf(bed, name)));
    assert.deepEqual(keysIn(bed).slice(1000), down.map((name) => keyOf(bed, name)));
    clean(bed);
  });

  test('the other fields stay in the ledger, and their writers leave the shards alone', async () => {
    const bed = newBed();
    seed(bed, 'f', 129, { saved: 1, grantsNotice: 'x' });
    await hook(bed, SAVE);
    const gen = assertSplit(bed);
    const shards = HEX.map((h) => readFileSync(beside(bed, `r${h}`), 'utf8'));
    await hook(bed, SAVE);
    await hook(bed, { hook_event_name: 'SessionStart', source: 'clear' });
    assert.deepEqual(doc(bed.ledger), { reads: {}, saved: 3, grantsNotice: 'x', gen });
    assert.deepEqual(HEX.map((h) => readFileSync(beside(bed, `r${h}`), 'utf8')), shards);
    assert.equal(await hook(bed, { hook_event_name: 'Stop' }), '', 'a session that saved is not nudged');
  });

  for (const listed of [39, 40, 41, 200]) {
    test(`PreCompact with ${listed} files among another transcript's: the list, order and bytes of one file`, async () => {
      const bed = newBed();
      const other = { transcript_path: join(bed.root, 'other.jsonl') };
      const events = [];
      for (let i = 0; i < listed; i++) events.push(readOf(bed, `m${i}`), readOf(bed, `o${i}`, other));
      for (let i = 0; i < 100; i++) events.push(readOf(bed, `p${i}`, other));
      await series(bed, events);
      // Read again, one of them changed: neither moves in the list.
      writeFileSync(join(bed.cwd, 'm1'), 'changed');
      await series(bed, [readOf(bed, 'm0'), readOf(bed, 'm1'), readOf(bed, 'm2', other)]);
      assertSplit(bed);
      const out = await hook(bed, PRE_COMPACT);
      const lines = out.split('\n').filter((l) => l.startsWith('- '));
      assert.ok(lines.length > 20);
      assert.deepEqual(lines, Array.from({ length: listed }, (_, i) => `- ${join(bed.cwd, `m${i}`)}`).slice(0, lines.length));
      const split = logOf(bed).at(-1);
      assert.equal(split.ledgerFiles, listed);
      // The same reads in one file, as 1.0.0 holds them.
      const reads = Object.fromEntries(records(bed).map(([key, { n, ...rec }]) => [key, rec]));
      for (const h of HEX) rmSync(beside(bed, `r${h}`));
      writeFileSync(bed.ledger, JSON.stringify({ reads }));
      assert.equal(await hook(bed, PRE_COMPACT), out);
      const { ts, ms, ...log } = logOf(bed).at(-1);
      assert.deepEqual({ ...split, ts, ms }, { ...log, ts, ms });
      if (BASE) assert.equal(await old(bed, PRE_COMPACT), out);
    });
  }

  test('a long run beside 1.0.0: every answer, log line and record is the same', { skip: !BASE && 'BANTAMKIT_TEST_BASE is not set' }, async () => {
    const bed = newBed();
    const other = { transcript_path: join(bed.root, 'other.jsonl') };
    const events = [...readsOf(bed, 'f', 200), ...readsOf(bed, 'f', 90, other), SAVE, ...readsOf(bed, 'f', 150), PRE_COMPACT, ...readsOf(bed, 'f', 220),
      { ...PRE_COMPACT, ...other }, readOf(bed, 'f7', { tool_input: { file_path: fileOf(bed, 'f7'), offset: 5, limit: 9 } }), POST_COMPACT, ...readsOf(bed, 'f', 140), ...readsOf(bed, 'f', 3), PRE_COMPACT];
    const flat = (v) => JSON.stringify(v).replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'T').replace(/"ms":[\d.]+/g, '"ms":0');
    const side = async (command) => {
      const outs = await series(bed, events, command);
      const seen = { outs, log: logOf(bed), records: records(bed).map(([key, { n, ...rec }]) => [key, rec]), saved: doc(bed.ledger).saved };
      rmSync(bed.hooks, { recursive: true });
      mkdirSync(bed.hooks);
      return flat(seen);
    };
    assert.equal(await side(SERIES), await side(inNode(join(BASE, 'runtime-ts'))));
  });

  test('a one-file ledger of 200 reads is taken over by the first Read: all records, same order', async () => {
    const bed = newBed();
    seed(bed, 'f', 200);
    const before = Object.entries(doc(bed.ledger).reads);
    // An entry that is no record stays where it is, and is still "not read".
    const odd = keyOf(bed, 'odd');
    writeFileSync(bed.ledger, JSON.stringify({ reads: { [odd]: null, ...Object.fromEntries(before) } }));
    assert.equal(denied(await hook(bed, readOf(bed, 'new'))), false);
    assert.deepEqual(doc(bed.ledger).reads, { [odd]: null });
    const now = records(bed).filter(([key]) => key !== odd);
    assert.deepEqual(now.slice(0, 200).map(([key, { n, ...rec }]) => [key, rec]), before);
    assert.equal(now.length, 201);
    assert.equal(denied(await hook(bed, readOf(bed, 'f150'))), true, 'read before the update');
    assert.equal(denied(await hook(bed, readOf(bed, 'odd'))), false);
    assert.equal(denied(await hook(bed, readOf(bed, 'odd'))), true);
    assert.equal(doc(beside(bed, shardOf(odd))).reads[odd].count, 2);
  });

  test('a split killed after seven shards: the ledger is whole, the next Read splits', { skip: process.platform === 'win32' && 'the kill is by SIGKILL' }, async () => {
    const bed = newBed();
    seed(bed, 'f', 200);
    const before = readFileSync(bed.ledger, 'utf8');
    const preload = join(bed.root, 'kill.mjs');
    // platform-checked: skipped on Windows.
    writeFileSync(preload, `import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module';
      const { renameSync } = fs; fs.renameSync = (a, b) => { if (String(b).endsWith('.r7.json')) process.kill(process.pid, 'SIGKILL'); renameSync(a, b); }; syncBuiltinESMExports();`);
    const r = await start(bed, [process.execPath, '--import', pathToFileURL(preload).href, ...NODE.slice(1)], payload(bed, readOf(bed, 'victim')));
    assert.equal(r.signal, 'SIGKILL');
    assert.equal(readFileSync(bed.ledger, 'utf8'), before);
    assert.equal(names(bed).filter((n) => /\.r[0-9a-f]\.json$/.test(n)).length, 7);
    assert.ok((await hook(bed, PRE_COMPACT)).includes('/f0\n'), 'read from the ledger, not from the seven');
    for (const n of names(bed).filter((x) => x.endsWith('.lock'))) age(join(bed.hooks, n));
    await hook(bed, readOf(bed, 'next'));
    assertSplit(bed);
    assert.deepEqual(keysIn(bed), [...keysFor(bed, 'f', 200), keyOf(bed, 'next')]);
  });

  test('20 processes across the split: no record is lost', async () => {
    const bed = newBed();
    seed(bed, 'f', 120);
    const outs = await Promise.all([...readsOf(bed, 'n', 15), ...Array(5).fill(SAVE)].map((e) => hook(bed, e)));
    assert.equal(outs.some(denied), false);
    await hook(bed, readOf(bed, 'settle'));
    assertSplit(bed);
    assert.deepEqual(lateOf(bed), []);
    assert.deepEqual(missing(bed, [...keysFor(bed, 'f', 120), ...keysFor(bed, 'n', 15)]), []);
    assert.equal(doc(bed.ledger).saved, 5);
    clean(bed);
  });

  test('a compaction among 20 processes on a split ledger: nothing from before it, everything after', async () => {
    const bed = newBed();
    seed(bed, 'f', 200);
    await hook(bed, readOf(bed, 'first'));
    const besideIt = readsOf(bed, 'n', 20).map((e) => hook(bed, e));
    await hook(bed, POST_COMPACT);
    // Again above the limit, so the session splits a second time while the first one's writers run.
    const later = series(bed, readsOf(bed, 'later', 140));
    await Promise.all([...besideIt, later]);
    await hook(bed, readOf(bed, 'settle'));
    const have = new Set(keysIn(bed));
    assert.deepEqual([...keysFor(bed, 'f', 200), keyOf(bed, 'first')].filter((k) => have.has(k)), []);
    assert.deepEqual(missing(bed, keysFor(bed, 'later', 140)), []);
    assertSplit(bed);
  });

  test('a compaction leaves no shard behind, and every file may be read again', async () => {
    const bed = newBed();
    seed(bed, 'f', 200);
    await hook(bed, readOf(bed, 'f0'));
    await hook(bed, POST_COMPACT);
    assert.deepEqual(names(bed), [`ledger-${SID}.epoch.json`]);
    assert.equal(denied(await hook(bed, readOf(bed, 'f0'))), false);
    assert.equal(denied(await hook(bed, readOf(bed, 'f1'))), false);
  });

  for (const compacted of [true, false]) {
    test(`a Read waits for its shard while the session is split anew${compacted ? ' after a compaction' : ''}: the new shard keeps its records`, async () => {
      const bed = newBed();
      seed(bed, 'f', 200);
      await hook(bed, readOf(bed, 'x')); // recorded: a second look at the old shard would refuse it
      const key = keyOf(bed, 'x');
      const shard = beside(bed, shardOf(key));
      const lock = hold(shard);
      const at = join(bed.root, 'at-the-lock');
      const waiting = hook(bed, readOf(bed, 'x'), PYTHON ? HOOK : tellsWhenAt(bed, `${shard}.lock`, at));
      // it has read the ledger once it is at the lock; its wait there is 2 s
      if (PYTHON) await pause(600);
      else for (let i = 0; i < 1500 && !existsSync(at); i++) await pause(20);
      if (!PYTHON) assert.ok(existsSync(at), 'the hook came to the lock');
      const epoch = '"0123456789abcdef"';
      const gen = 'f'.repeat(16);
      if (compacted) writeFileSync(beside(bed, 'epoch'), epoch);
      writeFileSync(bed.ledger, JSON.stringify({ reads: {}, gen, ...(compacted ? { epoch } : {}) }));
      const kept = Array.from({ length: 64 }, (_, i) => keyOf(bed, `k${i}`));
      for (const h of HEX) {
        const reads = Object.fromEntries(kept.filter((k) => shardOf(k) === `r${h}`).map((k, n) => [k, { ...recordFor(bed, k.split('/').at(-1).slice(0, -2)), n }]));
        writeFileSync(beside(bed, `r${h}`), JSON.stringify({ gen, reads }));
      }
      lock.free();
      assert.equal(denied(await waiting), false);
      assert.equal(assertSplit(bed), gen);
      assert.deepEqual(missing(bed, kept), []);
      assert.equal(keysIn(bed).includes(key), !compacted, 'a Read from before the compaction is forgotten with it');
    });
  }

  test('PreCompact while the session is split anew: the list of the new split, not half of each', async () => {
    const bed = newBed();
    seed(bed, 'f', 200);
    await hook(bed, SAVE);
    // The state after the second split, made by the product in a bed of the same paths.
    const [first, second] = [new Map(), new Map()];
    const keep = (into) => names(bed).forEach((n) => into.set(n, readFileSync(join(bed.hooks, n), 'utf8')));
    keep(first);
    await hook(bed, POST_COMPACT);
    seed(bed, 'g', 200, { epoch: readFileSync(beside(bed, 'epoch'), 'utf8') });
    await hook(bed, SAVE);
    keep(second);
    const lay = (from) => {
      for (const n of names(bed)) rmSync(join(bed.hooks, n));
      for (const [n, text] of from) writeFileSync(join(bed.hooks, n), text);
    };
    const whole = await hook(bed, PRE_COMPACT, NODE);
    lay(first);
    const preload = join(bed.root, 'switch.mjs');
    writeFileSync(preload, `import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module';
      const files = ${JSON.stringify([...second].map(([n, text]) => [join(bed.hooks, n), text]))}; let ran = false;
      const { readFileSync } = fs; fs.readFileSync = (p, ...more) => { const got = readFileSync(p, ...more);
        if (!ran && String(p).endsWith('.r5.json')) { ran = true; for (const [f, text] of files) fs.writeFileSync(f, text); } return got; }; syncBuiltinESMExports();`);
    const out = await hook(bed, PRE_COMPACT, [process.execPath, '--import', pathToFileURL(preload).href, ...NODE.slice(1)]);
    assert.ok(out.includes('/g0\n'));
    assert.equal(out, whole);
  });

  test('two splitters, the lock of the first taken away after shard 3: every record is there', async () => {
    const bed = newBed();
    seed(bed, 'f', 200);
    // A whole second split, by a process that found the first one's lock gone.
    const second = `const fs = require('node:fs'); fs.rmSync(${JSON.stringify(`${bed.ledger}.lock`)});
      const r = require('node:child_process').spawnSync(${JSON.stringify(HOOK[0])}, ${JSON.stringify(HOOK.slice(1))}, { input: fs.readFileSync(0) }); process.exit(r.status);`;
    await afterShard(bed, readOf(bed, 'one'), 'r3', [[process.execPath, '-e', second], payload(bed, readOf(bed, 'two'))]);
    assertSplit(bed);
    assert.deepEqual(missing(bed, [...keysFor(bed, 'f', 200), keyOf(bed, 'one'), keyOf(bed, 'two')]), []);
    clean(bed);
  });

  test('a shard whose lock cannot be had: a late file of its own, one refusal, folded by the next Read', async () => {
    const bed = newBed();
    seed(bed, 'f', 200);
    await hook(bed, SAVE);
    const key = keyOf(bed, 'f5');
    const part = shardOf(key);
    const lock = hold(beside(bed, part));
    const [again, fresh] = await Promise.all([hook(bed, readOf(bed, 'f5')), hook(bed, readOf(bed, 'f6'))]);
    assert.deepEqual([again, fresh].map(denied), [true, true]);
    assert.ok(lateOf(bed).length >= 1 && lateOf(bed).every((n) => n.startsWith(`ledger-${SID}.${part}.`)));
    assert.ok((await hook(bed, PRE_COMPACT)).includes('/f5\n'));
    lock.free();
    assert.equal(denied(await hook(bed, readOf(bed, 'f5'))), false);
    assert.deepEqual(lateOf(bed), []);
    const rec = Object.fromEntries(records(bed))[key];
    assert.deepEqual([rec.count, rec.refused, rec.n], [3, true, 5]);
  });

  test('damaged, foreign and missing shards: a Read is allowed and recorded, nothing fails', async () => {
    const bed = newBed();
    seed(bed, 'f', 200);
    await hook(bed, SAVE);
    const part = shardOf(keyOf(bed, 'f5'));
    writeFileSync(beside(bed, `${part}.late`), '{}');
    writeFileSync(beside(bed, `${part}.1.00000001.late`), JSON.stringify({ epoch: '', n: 1, gen: 'other', op: 'read', ...recordFor(bed, 'f5'), key: keyOf(bed, 'f5') }));
    for (const text of ['', '{', '[]', 'null', '{"gen":"other","reads":{}}', null]) {
      if (text === null) for (const h of HEX) rmSync(beside(bed, `r${h}`)); // the first shard, which tells of the others, too
      else writeFileSync(beside(bed, part), text);
      assert.equal(denied(await hook(bed, readOf(bed, 'f5'))), false, String(text));
      assert.equal(denied(await hook(bed, readOf(bed, 'f5'))), true, String(text));
      assert.deepEqual(lateOf(bed), []);
    }
  });

  test('the first shard, which tells of the others, is gone: the others still count', async () => {
    const bed = newBed();
    seed(bed, 'f', 200);
    await hook(bed, SAVE);
    rmSync(beside(bed, 'r0'));
    const name = Array.from({ length: 200 }, (_, i) => `f${i}`).find((f) => shardOf(keyOf(bed, f)) !== 'r0');
    assert.equal(denied(await hook(bed, readOf(bed, name))), true);
    assert.deepEqual(doc(bed.ledger).reads, {});
  });

  test('names that every object has, as keys: moved into the shards and listed like any other', async () => {
    const bed = newBed();
    seed(bed, 'f', 130);
    const { reads } = doc(bed.ledger);
    const [odd, more] = [recordFor(bed, 'p'), recordFor(bed, 'q')];
    writeFileSync(bed.ledger, `{"reads":{"__proto__":${JSON.stringify(odd)},"constructor":${JSON.stringify(more)},${JSON.stringify(reads).slice(1)}}`);
    const before = await hook(bed, PRE_COMPACT);
    assert.ok(before.includes('/p\n') && before.includes('/q\n'));
    await hook(bed, SAVE);
    assertSplit(bed);
    assert.equal(await hook(bed, PRE_COMPACT), before);
    // One written into every shard by hand: Reads of all of them go on.
    for (const h of HEX) {
      const p = beside(bed, `r${h}`);
      writeFileSync(p, readFileSync(p, 'utf8').replace('"reads":{', '"reads":{"__proto__":{"sig":"q","at":"t","count":1,"refused":false},').replace(',}', '}'));
    }
    await series(bed, readsOf(bed, 'g', 40));
    assert.deepEqual(missing(bed, keysFor(bed, 'g', 40)), []);
  });

  test('Reads renew a ledger they no longer write, once a day', async () => {
    const bed = newBed();
    seed(bed, 'f', 200);
    await hook(bed, SAVE);
    const text = readFileSync(bed.ledger, 'utf8');
    age(bed.ledger, 3600);
    const hour = statSync(bed.ledger).mtimeMs;
    await hook(bed, readOf(bed, 'f1'));
    assert.equal(statSync(bed.ledger).mtimeMs, hour);
    age(bed.ledger, 2 * 86_400);
    await hook(bed, readOf(bed, 'f2'));
    assert.ok(Date.now() - statSync(bed.ledger).mtimeMs < 60_000);
    assert.equal(readFileSync(bed.ledger, 'utf8'), text);
  });

  // ---- a 1.0.0 hook and the new one in one session

  test('beside 1.0.0, up to 128 reads: one file, and each refuses what the other recorded', async () => {
    const bed = newBed();
    seed(bed, 'f', 20);
    await hook(bed, readOf(bed, 'a'));
    await old(bed, readOf(bed, 'b'));
    assert.equal(denied(await old(bed, readOf(bed, 'a'))), true);
    assert.equal(denied(await hook(bed, readOf(bed, 'b'))), true);
    assert.deepEqual(names(bed), [`ledger-${SID}.json`]);
  });

  test('beside 1.0.0, above 128: it allows once more, and the new hook reads what it wrote', async () => {
    const bed = newBed();
    seed(bed, 'f', 200);
    await hook(bed, readOf(bed, 'a'));
    assert.equal(denied(await hook(bed, readOf(bed, 'a'))), true);
    assert.equal(denied(await old(bed, readOf(bed, 'a'))), false, 'it does not see the shards');
    await old(bed, readOf(bed, 'b'));
    assert.match(doc(bed.ledger).gen, /^[0-9a-f]{16}$/, 'written back with the rest');
    assert.equal(denied(await hook(bed, readOf(bed, 'a'))), false, 'refused once already: the shard says so');
    assert.equal(denied(await hook(bed, readOf(bed, 'b'))), true, 'its record counts');
    assert.equal(denied(await hook(bed, readOf(bed, 'b'))), false);
  });

  test('beside 1.0.0, its unlocked writer puts the unsplit copy back: the next Read splits again', async () => {
    const bed = newBed();
    seed(bed, 'f', 200);
    const copy = readFileSync(bed.ledger, 'utf8');
    await hook(bed, readOf(bed, 'since'));
    const gen = assertSplit(bed);
    writeFileSync(bed.ledger, copy);
    assert.equal(denied(await hook(bed, readOf(bed, 'since'))), false, 'lost: allowed once more');
    assert.notEqual(assertSplit(bed), gen);
    assert.deepEqual(missing(bed, [...keysFor(bed, 'f', 200), keyOf(bed, 'since')]), []);
  });

  test('beside 1.0.0, a compaction by the new hook: what 1.0.0 writes into a ledger of its own is ignored', async () => {
    const bed = newBed();
    seed(bed, 'f', 200);
    await hook(bed, readOf(bed, 'a'));
    await hook(bed, POST_COMPACT);
    await old(bed, readOf(bed, 'b'));
    assert.equal(denied(await hook(bed, readOf(bed, 'a'))), false);
    assert.equal(denied(await hook(bed, readOf(bed, 'b'))), false, 'a refusal lost, none given wrongly');
  });

  test('beside 1.0.0, a compaction whose tidying had no lock: only 1.0.0 still believes the dead ledger', async () => {
    const bed = newBed();
    seed(bed, 'f', 20);
    const lock = hold(bed.ledger);
    await hook(bed, POST_COMPACT);
    lock.free();
    assert.equal((await hook(bed, PRE_COMPACT)).includes('/f0\n'), false);
    assert.equal(denied(await old(bed, readOf(bed, 'f0'))), true);
    assert.equal(denied(await hook(bed, readOf(bed, 'f1'))), false);
  });

  test('beside 1.0.0, a compaction by it: the shards are dead with the ledger; an unfolded late file is not', async () => {
    const bed = newBed();
    seed(bed, 'f', 200);
    await hook(bed, readOf(bed, 'a'));
    await old(bed, POST_COMPACT);
    assert.ok(existsSync(beside(bed, 'r0')));
    for (const name of ['a', 'f0', 'f1']) assert.equal(denied(await hook(bed, readOf(bed, name))), false);

    const small = newBed();
    seed(small, 'f', 5);
    const lock = hold(small.ledger);
    await hook(small, readOf(small, 'a'));
    lock.free();
    await old(small, POST_COMPACT);
    assert.equal(denied(await hook(small, readOf(small, 'f0'))), false);
    assert.equal(denied(await hook(small, readOf(small, 'a'))), true, 'the one wrong refusal that both versions together can give');
  });

  test('beside 1.0.0, its unlocked rewrite around its own compaction: the old records are back, as between two of it', async () => {
    const bed = newBed();
    seed(bed, 'f', 200);
    await hook(bed, readOf(bed, 'a'));
    const copy = readFileSync(bed.ledger, 'utf8');
    await old(bed, POST_COMPACT);
    writeFileSync(bed.ledger, copy);
    assert.equal(denied(await hook(bed, readOf(bed, 'a'))), true, 'the new hook cannot tell');
  });

  test('Retention: after 8 days every file of the ledger goes, the hook log stays', async () => {
    const bed = newBed();
    seed(bed, 'f', 200);
    await hook(bed, readOf(bed, 'a'));
    for (const part of ['epoch', 'late', '7.0000000a.late', 'r3.late', 'r3.7.0000000a.late']) writeFileSync(beside(bed, part), '{}');
    assert.equal(names(bed).length, 22);
    for (const n of readdirSync(bed.hooks)) age(join(bed.hooks, n), 8 * 86_400);
    // Retention is off in the sandbox: a process of its own, whose home is the bed.
    const RETENTION = `import(${JSON.stringify(new URL('../dist/storage/retention.js', import.meta.url).href)}).then((m) => m.runRetention(${JSON.stringify(bed.home)}, [], new Date().toISOString()))`;
    await finished(bed, start(bed, [process.execPath, '-e', RETENTION], '', { BANTAMKIT_RETENTION: 'on', BANTAMKIT_INDEX_DIR: join(bed.root, 'index') }));
    assert.deepEqual(names(bed), []);
    assert.ok(existsSync(join(bed.hooks, 'hook-log.jsonl')));
  });
});
