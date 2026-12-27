/**
 * The session ledger when whole hook processes run at once, and when one of them is killed (`kill -9`) in
 * the middle of a write. The single interleavings are in `hookledger.test.mjs`; the long matrix is
 * `tools/eval/perf110/rows/hooks.contention.mjs`.
 *
 * A kill is made by the hook itself: a preload replaces one `node:fs` function, and the process sends
 * itself SIGKILL when it reaches the named point. A test also asserts that the point was reached.
 *
 * `BANTAMKIT_TEST_TREE` runs the hooks of another built tree. With `BANTAMKIT_TEST_PYTHON` (an interpreter
 * that has the package's dependencies) and `PYTHONPATH`, one session is also shared with the Python hooks.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const tree = process.env.BANTAMKIT_TEST_TREE;
const packageRoot = tree ? join(resolve(tree), 'runtime-ts') : dirname(dirname(fileURLToPath(import.meta.url)));
const CLI = join(packageRoot, 'dist', 'cli.js');
const NODE = [process.execPath, CLI, '--hook'];
const PYTHON = process.env.BANTAMKIT_TEST_PYTHON ? [process.env.BANTAMKIT_TEST_PYTHON, '-m', 'bantamkit.mcpserver', '--hook'] : null;

const scratch = mkdtempSync(join(tmpdir(), 'bk-ledgerrace-'));
after(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const SID = 's1';
const AT = '2026-11-01T00:00:00.000Z';
let beds = 0;

/** A scratch HOME, a project with three facts, a host memory folder and a transcript of 25 tool calls. */
function newBed() {
  const root = join(scratch, `bed-${beds++}`);
  const bed = { home: join(root, 'home'), cwd: join(root, 'cwd'), native: join(root, 'host', 'memory'), transcript: join(root, 'host', 's.jsonl') };
  bed.hooks = join(bed.home, '.bantamkit', 'hooks');
  bed.ledger = join(bed.hooks, `ledger-${SID}.json`);
  const facts = join(bed.cwd, '.bantamkit', 'memory', 'facts');
  for (const d of [bed.hooks, bed.native, facts]) mkdirSync(d, { recursive: true });
  for (const [name, words] of [['alpha', 'apple river'], ['beta', 'apple quartz'], ['gamma', 'apple lantern']]) {
    writeFileSync(join(facts, `${name}.md`), `---\nname: ${name}\ndescription: ${words} widget\ntype: project\ncreated: '2026-10-13'\nlast_recalled: null\nlinks: []\n---\n\nbody\n`);
  }
  writeFileSync(join(bed.native, 'MEMORY.md'), '# Memory index\n');
  writeFileSync(join(bed.native, 'lesson.md'), '---\nname: lesson\ndescription: a lesson of its own\nmetadata:\n  type: feedback\n---\n\nThe lesson.\n');
  writeFileSync(bed.transcript, '{"type":"tool_use"}\n'.repeat(25));
  return bed;
}

const keyOf = (bed, name) => `${bed.transcript}|${join(bed.cwd, name)}||`;

function readOf(bed, name) {
  const file = join(bed.cwd, name);
  if (!existsSync(file)) writeFileSync(file, `${name}\n`);
  return { hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: file } };
}

const readsOf = (bed, prefix, n) => Array.from({ length: n }, (_, i) => readOf(bed, `${prefix}${i}`));
const SAVE = { hook_event_name: 'PostToolUse', tool_name: 'mcp__bantamkit__memory_save', tool_input: { name: 'z' }, tool_response: {} };
const POST_COMPACT = { hook_event_name: 'PostCompact' };
const STARTUP = { hook_event_name: 'SessionStart', source: 'startup' };

/** A ledger of `n` records of files nobody reads again, plus `more`. */
function seed(bed, n, more = {}) {
  const reads = {};
  for (let i = 0; i < n; i++) {
    const file = join(bed.cwd, `old${i}`);
    reads[keyOf(bed, `old${i}`)] = { sig: '1.0|1', at: AT, count: 1, refused: false, transcript: bed.transcript, file };
  }
  writeFileSync(bed.ledger, JSON.stringify({ reads, ...more }));
  return Object.keys(reads);
}

function run(command, input, options) {
  return new Promise((done, fail) => {
    const child = spawn(command[0], command.slice(1), options);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', fail);
    child.on('close', (status, signal) => done({ status, signal, stdout, stderr }));
    child.stdin.end(input);
  });
}

const spawnHook = (bed, event, command, env = {}) =>
  run(command, JSON.stringify({ cwd: bed.cwd, session_id: SID, transcript_path: bed.transcript, ...event }), {
    cwd: bed.cwd,
    env: { ...process.env, HOME: bed.home, USERPROFILE: bed.home, PYTHONDONTWRITEBYTECODE: '1', ...env },
  });

/** One hook process that runs to its end; its stdout. */
async function hook(bed, event, command = NODE) {
  const r = await spawnHook(bed, event, command);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, '');
  return r.stdout;
}

const denied = (out) => out.includes('"deny"');
const all = (bed, events, command = NODE) => Promise.all(events.map((e) => hook(bed, e, command)));
const names = (bed) => readdirSync(bed.hooks).filter((n) => n.startsWith('ledger-'));
const temps = (bed) => names(bed).filter((n) => n.endsWith('.tmp'));
const lateFiles = (bed) => names(bed).filter((n) => /\.\d+\.[0-9a-f]{8}\.late\.json$/.test(n));

function age(path) {
  const old = Date.now() / 1000 - 60;
  utimesSync(path, old, old);
}

/** The ledger once one more Read has folded whatever is left in late files. Nothing failed on the way. */
async function settle(bed) {
  await hook(bed, readOf(bed, 'settle'));
  assert.deepEqual(lateFiles(bed), []);
  const log = join(bed.hooks, 'hook-log.jsonl');
  if (existsSync(log)) assert.equal(readFileSync(log, 'utf8').includes('"event": "error"'), false);
  return JSON.parse(readFileSync(bed.ledger, 'utf8'));
}

const missing = (ledger, keys) => keys.filter((k) => !Object.hasOwn(ledger.reads, k));
const keysFor = (bed, prefix, n) => Array.from({ length: n }, (_, i) => keyOf(bed, `${prefix}${i}`));

const PRELOAD = join(scratch, 'kill.mjs');
// platform-checked: the suite is skipped on Windows, which reports no signal for a process that ends itself.
writeFileSync(PRELOAD, `
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const late = /\\.\\d+\\.[0-9a-f]{8}\\.late\\.json$/;
const [name, when] = {
  locked: ['openSync', (p) => p.endsWith('.tmp')],
  rename: ['renameSync', (_, to) => to.endsWith('ledger-${SID}.json')],
  flag: ['renameSync', (_, to) => to.endsWith('ledger-${SID}.late.json')],
  late: ['renameSync', (_, to) => late.test(to)],
  folded: ['unlinkSync', (p) => late.test(p)],
  tidy: ['unlinkSync', (p) => p.endsWith('ledger-${SID}.json')],
}[process.env.KILL_AT];
const real = fs[name];
fs[name] = (...args) => {
  if (when(...args.map(String))) process.kill(process.pid, 'SIGKILL');
  return real(...args);
};
syncBuiltinESMExports();
`);

/** `event` as a hook that dies at `point`. */
async function killed(bed, event, point) {
  const r = await spawnHook(bed, event, [process.execPath, '--import', pathToFileURL(PRELOAD).href, CLI, '--hook'], { KILL_AT: point });
  // platform-checked: as above, only reached where the suite runs.
  assert.equal(r.signal, 'SIGKILL', `${point} was not reached: ${r.status} ${r.stderr}`);
  assert.equal(r.stdout, '', 'it died before it answered');
}

/** A Node hook that runs `code` right before it first reads a file whose name ends in `end`. */
function beforeReading(end, code) {
  const preload = join(scratch, `before-${preloads++}.mjs`);
  writeFileSync(preload, `
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
const { readFileSync } = fs;
let ran = false;
fs.readFileSync = (p, ...more) => {
  if (!ran && String(p).endsWith(${JSON.stringify(end)})) {
    ran = true;
    ${code};
  }
  return readFileSync(p, ...more);
};
syncBuiltinESMExports();
`);
  return [process.execPath, '--import', pathToFileURL(preload).href, ...NODE.slice(1)];
}
let preloads = 0;

/** After a kill: a session start takes the temps away, and nothing older is missing. */
async function recovered(bed, older) {
  for (const n of temps(bed)) age(join(bed.hooks, n));
  await hook(bed, STARTUP);
  assert.deepEqual(temps(bed), []);
  const ledger = await settle(bed);
  assert.deepEqual(missing(ledger, older), []);
  return ledger;
}

const options = { concurrency: 4, skip: process.platform === 'win32' && 'the kills are by SIGKILL' };
describe('the hook ledger, processes at once and killed', options, () => {
  for (const size of [1, 55]) {
    test(`10 Reads and 10 saves at once on ${size} records: none lost`, async () => {
      const bed = newBed();
      const older = seed(bed, size);
      const outs = await all(bed, [...readsOf(bed, 'n', 10), ...Array(10).fill(SAVE)]);
      assert.equal(outs.slice(0, 10).filter(denied).length, 0);
      const ledger = await settle(bed);
      assert.deepEqual(missing(ledger, [...older, ...keysFor(bed, 'n', 10)]), []);
      assert.equal(ledger.saved, 10);
    });
  }

  const WRITERS = {
    mirror: {
      event: (bed) => ({ hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: join(bed.native, 'lesson.md'), content: 'x' } }),
      holds: (l) => l.saved === 1,
    },
    'recall context': { event: () => ({ hook_event_name: 'UserPromptSubmit', prompt: 'apple widget river quartz lantern' }), holds: (l, bed) => Object.keys(l.injected?.[bed.transcript] ?? {}).length === 3 },
    stop: { event: () => ({ hook_event_name: 'Stop' }), holds: (l) => l.stopNudged === true },
    '/clear': { event: () => ({ hook_event_name: 'SessionStart', source: 'clear' }), holds: (l, bed) => !l.injected?.[bed.transcript]?.sentinel },
  };
  for (const [name, { event, holds }] of Object.entries(WRITERS)) {
    test(`${name} beside 8 Reads: its change and theirs are all there`, async () => {
      const bed = newBed();
      const older = seed(bed, 55, name === '/clear' ? { injected: { [bed.transcript]: { sentinel: AT } } } : {});
      await all(bed, [event(bed), ...readsOf(bed, 'n', 8)]);
      const ledger = await settle(bed);
      assert.deepEqual(missing(ledger, [...older, ...keysFor(bed, 'n', 8)]), []);
      assert.ok(holds(ledger, bed), JSON.stringify(ledger));
    });
  }

  for (const [name, reset] of [['SessionStart compact', { hook_event_name: 'SessionStart', source: 'compact' }], ['PostCompact', POST_COMPACT]]) {
    test(`${name} beside 8 Reads: no older record is left, every later one is`, async () => {
      const bed = newBed();
      const older = seed(bed, 55);
      const beside = readsOf(bed, 'n', 8).map((e) => hook(bed, e));
      await hook(bed, reset);
      await Promise.all([...beside, all(bed, readsOf(bed, 'later', 4))]);
      const ledger = await settle(bed);
      assert.deepEqual(older.filter((k) => Object.hasOwn(ledger.reads, k)), []);
      assert.deepEqual(missing(ledger, keysFor(bed, 'later', 4)), []);
    });
  }

  for (const [point, state] of [['locked', 'holding the lock'], ['rename', 'between the temp and the rename']]) {
    test(`killed ${state}: ten hooks at once find the stale lock; nothing is lost, no temp stays`, async () => {
      const bed = newBed();
      const older = seed(bed, 55, { saved: 2 });
      await killed(bed, readOf(bed, 'victim'), point);
      assert.ok(existsSync(`${bed.ledger}.lock`), 'the lock stays behind');
      assert.equal(temps(bed).length, point === 'rename' ? 1 : 0);
      age(`${bed.ledger}.lock`);
      await all(bed, [...readsOf(bed, 'n', 5), ...Array(5).fill(SAVE)]);
      const ledger = await recovered(bed, [...older, ...keysFor(bed, 'n', 5)]);
      assert.equal(ledger.saved, 7);
    });
  }

  // The lock is another process's, so the victim writes a late file; it waits its 2 s first.
  for (const [point, state] of [['flag', 'before the flag of a late file'], ['late', 'before the rename of a late file']]) {
    test(`killed ${state}: the next hook answers, nothing older is lost, no temp stays`, async () => {
      const bed = newBed();
      const older = seed(bed, 5);
      writeFileSync(`${bed.ledger}.lock`, '');
      await killed(bed, readOf(bed, 'victim'), point);
      assert.equal(temps(bed).length, 1);
      rmSync(`${bed.ledger}.lock`);
      await recovered(bed, older);
    });
  }

  test('killed between the ledger and the delete of a late file: it is counted once', async () => {
    const bed = newBed();
    const older = seed(bed, 5);
    writeFileSync(join(bed.hooks, `ledger-${SID}.1.00000001.late.json`), JSON.stringify({ epoch: '', n: 1, op: 'saved' }));
    writeFileSync(join(bed.hooks, `ledger-${SID}.late.json`), '{}');
    await killed(bed, readOf(bed, 'victim'), 'folded');
    age(`${bed.ledger}.lock`);
    const ledger = await recovered(bed, [...older, keyOf(bed, 'victim')]);
    assert.equal(ledger.saved, 1);
  });

  test('a late file folded while PreCompact looks: its record is in the list', async () => {
    const bed = newBed();
    seed(bed, 1);
    const file = readOf(bed, 'b').tool_input.file_path;
    writeFileSync(join(bed.hooks, `ledger-${SID}.9.aaaaaaaa.late.json`),
      JSON.stringify({ epoch: '', n: 1, op: 'read', key: keyOf(bed, 'b'), sig: '1|1', at: AT, transcript: bed.transcript, file, refused: false }));
    writeFileSync(join(bed.hooks, `ledger-${SID}.late.json`), '{}');
    // Another Read, whole, right before the first late file is read: it folds and deletes it.
    const input = JSON.stringify({ cwd: bed.cwd, session_id: SID, transcript_path: bed.transcript, ...readOf(bed, 'c') });
    const other = `spawnSync(${JSON.stringify(NODE[0])}, ${JSON.stringify(NODE.slice(1))}, { input: ${JSON.stringify(input)} })`;
    const out = await hook(bed, { hook_event_name: 'PreCompact', trigger: 'manual' }, beforeReading('.aaaaaaaa.late.json', other));
    assert.deepEqual(lateFiles(bed), [], 'the other Read ran');
    assert.ok(out.includes(`- ${file}\n`), out);
  });

  test('a hook with nothing to change leaves a lock alone that is another\'s by now', async () => {
    const bed = newBed();
    seed(bed, 1);
    const lock = JSON.stringify(`${bed.ledger}.lock`);
    const taken = `fs.rmSync(${lock}); fs.writeFileSync(${lock} + '.keep', ''); fs.writeFileSync(${lock}, '')`;
    await hook(bed, { hook_event_name: 'SessionStart', source: 'clear' }, beforeReading(`ledger-${SID}.json`, taken));
    assert.ok(existsSync(`${bed.ledger}.lock`));
  });

  test('a compaction killed while it tidies: what it forgot stays forgotten', async () => {
    const bed = newBed();
    await hook(bed, readOf(bed, 'a'));
    await killed(bed, POST_COMPACT, 'tidy');
    age(`${bed.ledger}.lock`);
    assert.equal(denied(await hook(bed, readOf(bed, 'a'))), false);
    assert.equal((await settle(bed)).reads[keyOf(bed, 'a')].count, 1);
  });

  test('a Node hook and a Python hook in one session', { skip: !PYTHON && 'BANTAMKIT_TEST_PYTHON is not set' }, async () => {
    const bed = newBed();
    const older = seed(bed, 55);
    const mine = readsOf(bed, 'n', 5);
    const theirs = readsOf(bed, 'p', 5);
    await Promise.all([all(bed, [...mine, SAVE, SAVE, SAVE]), all(bed, [...theirs, SAVE, SAVE, SAVE], PYTHON)]);
    const ledger = await settle(bed);
    assert.deepEqual(missing(ledger, [...older, ...keysFor(bed, 'n', 5), ...keysFor(bed, 'p', 5)]), []);
    assert.equal(ledger.saved, 6);
    assert.ok(denied(await hook(bed, mine[0], PYTHON)), 'Python refuses what Node recorded');
    assert.ok(denied(await hook(bed, theirs[0])), 'Node refuses what Python recorded');
  });
});
