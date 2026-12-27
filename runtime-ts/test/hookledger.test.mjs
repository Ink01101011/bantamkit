/**
 * The session ledger under lock trouble, resets and damage (`src/hookledger.ts`): no change is lost, and
 * a Read is never refused for a record from before a reset.
 *
 * REAL PROCESSES. A race here is two or more hook processes on one scratch HOME. Three helpers make one:
 *   - `holder`: a process that takes `<ledger>.lock`, reads the ledger, waits, writes ITS copy plus one
 *     record, and lets go. Nothing in it knows of late files, as a hook of 1.0.0 does not.
 *   - `inTheMiddle`: a hook whose temp-name generator first runs another program. The generator is called
 *     after the ledger was read and before the rename, so that program lands exactly in between.
 *   - `settle`: one more Read of another file, which folds what is left in late files into the ledger.
 *
 * With `BANTAMKIT_TEST_PYTHON` (an interpreter that has the package's dependencies) and `PYTHONPATH`, the
 * hooks under test are the Python ones; the helpers stay the same.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const PYTHON = process.env.BANTAMKIT_TEST_PYTHON;
const HOOK = PYTHON ? [PYTHON, '-m', 'bantamkit.mcpserver', '--hook'] : [process.execPath, join(packageRoot, 'dist', 'cli.js'), '--hook'];

const scratch = mkdtempSync(join(tmpdir(), 'bk-hookledger-'));
after(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const SID = 's1';
const PROMPT = 'apple widget river quartz lantern';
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
  for (const f of ['a', 'b', 'c', 'd', 'settle']) writeFileSync(join(bed.cwd, f), `${f}\n`);
  return bed;
}

const envOf = (bed, env = {}) => ({ ...process.env, HOME: bed.home, USERPROFILE: bed.home, ...env });

function run(command, input, options) {
  return new Promise((resolve, reject) => {
    const t0 = performance.now();
    const child = spawn(command[0], command.slice(1), options);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, stdout, stderr, ms: performance.now() - t0 }));
    child.stdin.end(input);
  });
}

const payload = (bed, event) => JSON.stringify({ cwd: bed.cwd, session_id: SID, transcript_path: bed.transcript, ...event });

/** One hook process; its stdout. It never fails and never logs an error. */
async function hook(bed, event, env = {}, command = HOOK) {
  const r = await run(command, payload(bed, event), { cwd: bed.cwd, env: envOf(bed, env) });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, '');
  assert.deepEqual(logOf(bed).filter((l) => l.event === 'error'), []);
  return { out: r.stdout, ms: r.ms, denied: r.stdout.includes('"deny"') };
}

const logOf = (bed) => {
  const p = join(bed.hooks, 'hook-log.jsonl');
  return existsSync(p) ? readFileSync(p, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
};
const readOf = (bed, name) => ({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: join(bed.cwd, name) } });
const SAVE = { hook_event_name: 'PostToolUse', tool_name: 'mcp__bantamkit__memory_save', tool_input: { name: 'z' }, tool_response: {} };
const mirrorOf = (bed) => ({ hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: join(bed.native, 'lesson.md'), content: 'x' } });
const RECALL = { hook_event_name: 'UserPromptSubmit', prompt: PROMPT };
const STOP = { hook_event_name: 'Stop' };
const CLEAR = { hook_event_name: 'SessionStart', source: 'clear' };
const COMPACT = { hook_event_name: 'SessionStart', source: 'compact' };
const POST_COMPACT = { hook_event_name: 'PostCompact' };

const keyOf = (bed, name) => `${bed.transcript}|${join(bed.cwd, name)}||`;
const doc = (p) => JSON.parse(readFileSync(p, 'utf8'));
const names = (bed) => readdirSync(bed.hooks).filter((n) => n.startsWith('ledger-')).sort();
const lateOf = (bed) => names(bed).filter((n) => /\.\d+\.[0-9a-f]{8}\.late\.json$/.test(n));
const beside = (bed, part) => join(bed.hooks, `ledger-${SID}.${part}.json`);
/** The names of the files on record. */
const recorded = (ledger) => Object.values(ledger.reads).map((r) => r.file.split(/[\\/]/).at(-1)).sort();
const recordFor = (bed, name, more = {}) => {
  const st = statSync(join(bed.cwd, name));
  return { sig: `${st.mtimeMs}|${st.size}`, at: AT, count: 1, refused: false, transcript: bed.transcript, file: join(bed.cwd, name), ...more };
};

async function settle(bed) {
  await hook(bed, readOf(bed, 'settle'));
  assert.deepEqual(lateOf(bed), [], 'every late file is folded and gone');
  assert.deepEqual(readdirSync(bed.hooks).filter((n) => n.endsWith('.tmp')), []);
  return doc(bed.ledger);
}

const HOLDER = `
const fs = require('node:fs');
const [ledger, ms, record] = process.argv.slice(1);
fs.closeSync(fs.openSync(ledger + '.lock', 'wx'));
const mine = fs.existsSync(ledger) ? JSON.parse(fs.readFileSync(ledger, 'utf8')) : { reads: {} };
console.log('held');
setTimeout(() => {
  Object.assign(mine.reads, JSON.parse(record));
  fs.writeFileSync(ledger + '.holder', JSON.stringify(mine));
  fs.renameSync(ledger + '.holder', ledger);
  fs.rmSync(ledger + '.lock');
}, Number(ms));
`;

/** The slow holder, once it has the lock. It adds the record of file `d`. */
async function holder(bed, ms = 3000) {
  const record = JSON.stringify({ [keyOf(bed, 'd')]: recordFor(bed, 'd') });
  const child = spawn(process.execPath, ['-e', HOLDER, bed.ledger, String(ms), record], { stdio: ['ignore', 'pipe', 'inherit'] });
  const done = new Promise((resolve) => child.on('close', resolve));
  await new Promise((resolve) => child.stdout.once('data', resolve));
  return { child, done };
}

const NODE_MIDDLE = `
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
const load = (f) => import(${JSON.stringify(new URL('../dist/', import.meta.url).href)} + f);
const { dispatchHook, hookInput, newRun } = await load('hookadapter.js');
const { NODE_PLATFORM } = await load('hookio.js');
const [command, input] = JSON.parse(process.env.MIDDLE);
let ran = false;
const run = newRun({ platform: NODE_PLATFORM, randomBytes: (n) => {
  if (!ran) {
    ran = true;
    const r = spawnSync(command[0], command.slice(1), { input, encoding: 'utf8' });
    if (r.status !== 0) throw new Error('middle: ' + r.stderr);
  }
  return randomBytes(n);
} });
dispatchHook(run, hookInput(run, readFileSync(0, 'utf8')), () => null);
if (!ran) throw new Error('the generator was not called');
`;
const PYTHON_MIDDLE = `
import json, os, secrets, subprocess
command, given = json.loads(os.environ["MIDDLE"])
token_hex = secrets.token_hex
ran = []
def middle(n):
    if not ran:
        ran.append(1)
        subprocess.run(command, input=given.encode(), stdout=subprocess.DEVNULL, check=True)
    return token_hex(n)
secrets.token_hex = middle
from bantamkit import hookadapter
hookadapter.run_hook()
assert ran
`;
const MIDDLE = PYTHON ? [PYTHON, '-c', PYTHON_MIDDLE] : [process.execPath, '--input-type=module', '-e', NODE_MIDDLE];

/** `event` as a hook that runs `other` (an event, or a script for `node -e` over the ledger's path) between its read and its rename. */
function inTheMiddle(bed, event, other) {
  const middle = typeof other === 'string' ? [[process.execPath, '-e', other, bed.ledger], ''] : [HOOK, payload(bed, other)];
  return hook(bed, event, { MIDDLE: JSON.stringify(middle) }, MIDDLE);
}

/** What each writer other than a Read leaves in the ledger. */
const WRITERS = {
  save: { event: () => SAVE, holds: (l) => l.saved === 1 },
  mirror: { event: mirrorOf, holds: (l) => l.saved === 1 },
  recall: { event: () => RECALL, holds: (l, bed) => Object.keys(l.injected?.[bed.transcript] ?? {}).length === 3 },
  stop: { event: () => STOP, holds: (l) => l.stopNudged === true },
};

describe('the hook ledger', { concurrency: 4 }, () => {
  test('a Read beside a holder of 3 s: both records are kept, the repeat is refused once', async () => {
    const bed = newBed();
    const slow = await holder(bed);
    assert.equal((await hook(bed, readOf(bed, 'a'))).denied, false);
    assert.equal(lateOf(bed).length, 1, 'written without the lock: a file of its own');
    await slow.done;
    assert.equal((await hook(bed, readOf(bed, 'a'))).denied, true);
    assert.equal((await hook(bed, readOf(bed, 'a'))).denied, false);
    assert.deepEqual(recorded(await settle(bed)), ['a', 'd', 'settle']);
  });

  for (const [name, { event, holds }] of Object.entries(WRITERS)) {
    test(`${name} beside a holder of 3 s: its change is there afterwards`, async () => {
      const bed = newBed();
      const slow = await holder(bed);
      await hook(bed, event(bed));
      await slow.done;
      const ledger = await settle(bed);
      assert.ok(holds(ledger, bed), JSON.stringify(ledger));
      assert.deepEqual(recorded(ledger), ['d', 'settle']);
    });

    test(`${name} in the middle of a Read: its change is there afterwards`, async () => {
      const bed = newBed();
      await inTheMiddle(bed, readOf(bed, 'a'), event(bed));
      const ledger = await settle(bed);
      assert.ok(holds(ledger, bed), JSON.stringify(ledger));
      assert.deepEqual(recorded(ledger), ['a', 'settle']);
    });
  }

  test('/clear beside a holder of 3 s: the seen-sets are gone, the reads stay', async () => {
    const bed = newBed();
    await hook(bed, readOf(bed, 'a'));
    await hook(bed, RECALL);
    assert.ok(doc(bed.ledger).injected);
    const slow = await holder(bed);
    await hook(bed, CLEAR);
    await slow.done;
    const ledger = await settle(bed);
    assert.equal(ledger.injected, undefined);
    assert.deepEqual(recorded(ledger), ['a', 'd', 'settle']);
  });

  for (const [name, reset] of [['PostCompact', POST_COMPACT], ['SessionStart compact', COMPACT]]) {
    test(`${name} in the middle of a save: nothing from before it comes back`, async () => {
      const bed = newBed();
      await hook(bed, readOf(bed, 'a'));
      await inTheMiddle(bed, SAVE, reset);
      assert.equal((await hook(bed, readOf(bed, 'a'))).denied, false, 'its content left the window');
      const ledger = await settle(bed);
      assert.deepEqual(recorded(ledger), ['a', 'settle']);
      assert.equal(ledger.reads[keyOf(bed, 'a')].count, 1);
      assert.equal(ledger.epoch, readFileSync(beside(bed, 'epoch'), 'utf8'));
    });

    test(`${name} forgets late files too, and leaves no dead file behind`, async () => {
      const bed = newBed();
      const slow = await holder(bed);
      await hook(bed, readOf(bed, 'a'));
      await slow.done;
      await hook(bed, reset);
      assert.deepEqual(names(bed), [`ledger-${SID}.epoch.json`, `ledger-${SID}.late.json`]);
      assert.equal((await hook(bed, readOf(bed, 'a'))).denied, false);
      assert.equal((await hook(bed, readOf(bed, 'd'))).denied, false);
    });

    test(`${name} beside a holder: the copy it writes back later is dead`, async () => {
      const bed = newBed();
      await hook(bed, readOf(bed, 'a'));
      const slow = await holder(bed);
      await hook(bed, reset);
      await slow.done;
      assert.equal((await hook(bed, readOf(bed, 'a'))).denied, false);
      assert.deepEqual(recorded(await settle(bed)), ['a', 'settle']);
    });
  }

  test('a compaction in the middle of a Read, with no ledger, after an earlier compaction, or with 16 shards: the next Read is allowed', async () => {
    const none = newBed();
    const again = newBed();
    await hook(again, readOf(again, 'b'));
    await hook(again, POST_COMPACT);
    const split = newBed();
    const reads = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`${split.transcript}|/old${i}||`, recordFor(split, 'd')]));
    writeFileSync(split.ledger, JSON.stringify({ reads }));
    await hook(split, SAVE);
    assert.ok(existsSync(beside(split, 'rf')));
    for (const bed of [none, again, split]) {
      await inTheMiddle(bed, readOf(bed, 'a'), POST_COMPACT);
      assert.equal((await hook(bed, readOf(bed, 'a'))).denied, false, 'its content left the window');
      assert.deepEqual(recorded(await settle(bed)), ['a', 'settle']);
    }
    // A Read that has the epoch and not yet the lock leaves no sign of itself: every later compaction counts.
    const quiet = newBed();
    await hook(quiet, readOf(quiet, 'b'));
    await hook(quiet, POST_COMPACT);
    const epoch = readFileSync(beside(quiet, 'epoch'), 'utf8');
    await hook(quiet, POST_COMPACT);
    assert.notEqual(readFileSync(beside(quiet, 'epoch'), 'utf8'), epoch);
  });

  test('a folder at the flag of the late files, and the lock is busy: the change is kept', async () => {
    const bed = newBed();
    mkdirSync(beside(bed, 'late'));
    const slow = await holder(bed);
    assert.equal((await hook(bed, readOf(bed, 'a'))).denied, false);
    await slow.done;
    assert.equal((await hook(bed, readOf(bed, 'a'))).denied, true);
    assert.deepEqual(recorded(await settle(bed)), ['a', 'd', 'settle']);
  });

  test('an old flag of the late files is written again with the next late file; a young one is left alone', async () => {
    for (const [days, renewed] of [[6, true], [0, false]]) {
      const bed = newBed();
      const flag = beside(bed, 'late');
      writeFileSync(flag, '{}');
      const then = new Date(Date.now() - days * 86_400_000 - 60_000);
      utimesSync(flag, then, then);
      const slow = await holder(bed);
      assert.equal((await hook(bed, readOf(bed, 'a'))).denied, false);
      assert.equal(statSync(flag).mtimeMs > then.getTime() + 1000, renewed);
      await slow.done;
      assert.equal((await hook(bed, readOf(bed, 'a'))).denied, true);
    }
  });

  test('names that every object has: odd late files are ignored and deleted, such a key in the ledger is one like any other', async () => {
    const bed = newBed();
    writeFileSync(beside(bed, 'late'), '{}');
    const { count: _c, ...rec } = recordFor(bed, 'b');
    const seen = { epoch: '', n: 1, op: 'seen', field: 'injected', transcript: 't', at: AT };
    const bad = [...['__proto__', 'constructor', 'toString'].map((key) => ({ epoch: '', n: 1, op: 'read', ...rec, key })),
      { ...seen, names: ['x', '__proto__'] }, { ...seen, field: 'replyNative', names: ['__proto__'] }];
    bad.forEach((c, i) => writeFileSync(beside(bed, `${i}.0000000${i}.late`), JSON.stringify(c)));
    writeFileSync(beside(bed, '9.00000009.late'), JSON.stringify({ ...seen, names: ['constructor'], transcript: 'toString' })); // a fact may have that name
    const odd = JSON.stringify(recordFor(bed, 'c'));
    writeFileSync(bed.ledger, `{"reads":{"__proto__":${odd},"constructor":${odd}}}`);
    assert.equal((await hook(bed, readOf(bed, 'a'))).denied, false);
    assert.equal((await hook(bed, readOf(bed, 'a'))).denied, true);
    assert.deepEqual(lateOf(bed), []);
    const ledger = doc(bed.ledger);
    assert.deepEqual(Object.keys(ledger.reads), ['__proto__', 'constructor', keyOf(bed, 'a')]);
    assert.deepEqual(ledger.injected, { toString: { constructor: AT } });
  });

  test('the lock taken away in the middle: both changes are kept, and the lock of the other is left alone', async () => {
    const bed = newBed();
    await hook(bed, readOf(bed, 'a'));
    const record = JSON.stringify({ [keyOf(bed, 'd')]: recordFor(bed, 'd') });
    await inTheMiddle(bed, SAVE, `
      const fs = require('node:fs'); const p = process.argv[1];
      fs.rmSync(p + '.lock'); fs.writeFileSync(p + '.keep', ''); fs.writeFileSync(p + '.lock', '');
      const l = JSON.parse(fs.readFileSync(p, 'utf8')); Object.assign(l.reads, ${record}); fs.writeFileSync(p, JSON.stringify(l));`);
    assert.ok(existsSync(`${bed.ledger}.lock`), 'a lock of another process');
    rmSync(`${bed.ledger}.lock`);
    const ledger = await settle(bed);
    assert.equal(ledger.saved, 1);
    assert.deepEqual(recorded(ledger), ['a', 'd', 'settle']);
  });

  test('a new epoch and a late file of it in the middle: that record is kept', async () => {
    const bed = newBed();
    await hook(bed, readOf(bed, 'a'));
    writeFileSync(beside(bed, 'late'), '{}'); // the folder is listed from the start
    const { count: _c, ...rec } = recordFor(bed, 'b');
    const late = { epoch: '"0123456789abcdef"', n: Date.now(), op: 'read', key: keyOf(bed, 'b'), ...rec };
    // Before the save lists the folder there is only the late file; its epoch comes in the middle.
    writeFileSync(beside(bed, '1.00000001.late'), JSON.stringify(late));
    writeFileSync(beside(bed, 'epoch'), '"old"');
    await inTheMiddle(bed, SAVE, `require('node:fs').writeFileSync(process.argv[1].replace(/json$/, 'epoch.json'), '"0123456789abcdef"')`);
    const ledger = await settle(bed);
    assert.deepEqual(recorded(ledger), ['b', 'settle']);
    assert.equal(ledger.saved, undefined, 'the save belongs to the epoch before');
  });

  test('a refusal beside a holder of 3 s is not forgotten: refused once, then allowed', async () => {
    const bed = newBed();
    await hook(bed, readOf(bed, 'a'));
    const slow = await holder(bed);
    assert.equal((await hook(bed, readOf(bed, 'a'))).denied, true);
    await slow.done;
    assert.equal((await hook(bed, readOf(bed, 'a'))).denied, false);
    const { reads } = await settle(bed);
    assert.equal(reads[keyOf(bed, 'a')].count, 3);
    assert.equal(reads[keyOf(bed, 'a')].refused, true);
  });

  test('a late file the ledger already holds is not applied twice', async () => {
    const bed = newBed();
    const name = `ledger-${SID}.1.00000001.late.json`;
    writeFileSync(join(bed.hooks, name), JSON.stringify({ epoch: '', n: 1, op: 'saved' }));
    writeFileSync(beside(bed, 'late'), '{}');
    writeFileSync(bed.ledger, JSON.stringify({ reads: {}, saved: 1, folded: [name] }));
    assert.equal((await settle(bed)).saved, 1);
    await hook(bed, SAVE);
    const ledger = doc(bed.ledger);
    assert.equal(ledger.saved, 2);
    assert.equal(ledger.folded, undefined, 'gone with the file it names');
  });

  test('a late file is counted by a reader before it is folded, and is dead after a compaction', async () => {
    const bed = newBed();
    const { count: _c, ...rec } = recordFor(bed, 'a');
    writeFileSync(beside(bed, '1.00000001.late'), JSON.stringify({ epoch: '', n: 1, op: 'read', key: keyOf(bed, 'a'), ...rec }));
    writeFileSync(beside(bed, 'late'), '{}');
    assert.ok((await hook(bed, { hook_event_name: 'PreCompact', trigger: 'manual' })).out.includes(`- ${rec.file}`));
    assert.equal(lateOf(bed).length, 1, 'a reader changes nothing');
    // The compaction's new epoch, its tidying not done.
    writeFileSync(beside(bed, 'epoch'), '"0123456789abcdef"');
    assert.equal((await hook(bed, { hook_event_name: 'PreCompact', trigger: 'manual' })).out.includes(rec.file), false);
    assert.equal((await hook(bed, readOf(bed, 'a'))).denied, false);
    assert.equal((await settle(bed)).reads[keyOf(bed, 'a')].count, 1);
  });

  test('a killed holder: three Reads wait, a fourth finds the stale lock; four records', async () => {
    const bed = newBed();
    const dead = await holder(bed, 60_000);
    // platform-checked: no handler is meant to run; TerminateProcess leaves the lock behind too.
    dead.child.kill('SIGKILL');
    await dead.done;
    await Promise.all(['a', 'b', 'c'].map((f) => hook(bed, readOf(bed, f))));
    assert.equal(lateOf(bed).length, 3);
    const old = Date.now() / 1000 - 11;
    utimesSync(`${bed.ledger}.lock`, old, old);
    assert.deepEqual(recorded(await settle(bed)), ['a', 'b', 'c', 'settle']);
    assert.deepEqual(names(bed), [`ledger-${SID}.json`, `ledger-${SID}.late.json`]);
  });

  test('one hook waits for the lock once, however many changes it makes', async () => {
    const bed = newBed();
    const reply = { BANTAMKIT_REPLY_NATIVE: 'on', BANTAMKIT_REPLY_LANG: 'th' };
    const thai = { hook_event_name: 'UserPromptSubmit', prompt: `ทำไมมันยังพังอยู่ครับ ${PROMPT}` };
    await hook(bed, RECALL);
    const slow = await holder(bed, 8000);
    const clear = await hook(bed, CLEAR, reply);
    const prompt = await hook(bed, thai, { ...reply, BANTAMKIT_REPLY_LANG: '' });
    // Two waits are 4 s; one is 2 s and the start of a process.
    assert.ok(clear.ms < 3600, `/clear with reply-native: ${clear.ms} ms`);
    assert.ok(prompt.ms < 3600, `reply-native with recall: ${prompt.ms} ms`);
    await slow.done;
    const ledger = await settle(bed);
    assert.equal(Object.keys(ledger.injected[bed.transcript]).length, 3, 'shown again after /clear');
    assert.ok(ledger.replyNative[bed.transcript].th);
  });

  test('damaged, empty and foreign late files and a damaged epoch: a Read is allowed, nothing fails', async () => {
    const bed = newBed();
    writeFileSync(beside(bed, 'late'), '');
    const bad = ['', '{', 'null', '[]', '{"epoch":"","n":1}', '{"epoch":"","n":"1","op":"saved"}', '{"epoch":"","n":1,"op":"read","key":"k"}',
      '{"epoch":"","n":1,"op":"seen","field":"reads","transcript":"t","at":"a","names":[]}', '{"epoch":"","n":1,"op":"seen","field":"injected","transcript":"t","at":"a","names":[1]}'];
    bad.forEach((text, i) => writeFileSync(beside(bed, `${i}.0000000${i}.late`), text));
    const foreign = `ledger-${SID}.notes.late.json`;
    writeFileSync(join(bed.hooks, foreign), 'x');
    assert.equal((await hook(bed, readOf(bed, 'a'))).denied, false);
    assert.deepEqual(names(bed), [`ledger-${SID}.json`, `ledger-${SID}.late.json`, foreign].sort());
    assert.deepEqual(Object.keys(doc(bed.ledger)), ['reads', 'folded']);

    for (const make of [(p) => mkdirSync(p), (p) => writeFileSync(p, ''), (p) => writeFileSync(p, Buffer.from([0xff, 0xfe]))]) {
      rmSync(beside(bed, 'epoch'), { recursive: true, force: true });
      rmSync(bed.ledger);
      make(beside(bed, 'epoch'));
      assert.equal((await hook(bed, readOf(bed, 'a'))).denied, false);
      assert.equal((await hook(bed, readOf(bed, 'a'))).denied, true);
      await hook(bed, POST_COMPACT);
      assert.equal((await hook(bed, readOf(bed, 'a'))).denied, false, 'reset, whatever stands at the epoch');
    }
  });

  test('without lock trouble or a compaction: one file, as it always was', async () => {
    const bed = newBed();
    const plain = () => readFileSync(bed.ledger, 'utf8').replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'T');
    const rec = (name, count, refused) => {
      const { sig, transcript, file } = recordFor(bed, name);
      return JSON.stringify({ sig, at: 'T', count, refused, transcript, file });
    };
    const key = (name) => JSON.stringify(keyOf(bed, name));
    await hook(bed, readOf(bed, 'a'));
    assert.equal(plain(), `{"reads":{${key('a')}:${rec('a', 1, false)}}}`);
    await hook(bed, readOf(bed, 'b'));
    assert.equal((await hook(bed, readOf(bed, 'a'))).denied, true);
    await hook(bed, readOf(bed, 'a'));
    const reads = `"reads":{${key('a')}:${rec('a', 3, true)},${key('b')}:${rec('b', 1, false)}}`;
    assert.equal(plain(), `{${reads}}`);
    assert.ok((await hook(bed, STOP)).out.includes('"block"'));
    assert.equal((await hook(bed, STOP)).out, '');
    await hook(bed, SAVE);
    await hook(bed, CLEAR);
    assert.equal(plain(), `{${reads},"stopNudged":true,"saved":1}`);
    assert.deepEqual(names(bed), [`ledger-${SID}.json`]);

    const empty = newBed();
    for (const event of [CLEAR, COMPACT, POST_COMPACT]) await hook(empty, event);
    assert.deepEqual(names(empty), [], 'nothing to forget: nothing is written');
  });

  test('a session start removes the temps a killed hook left, and only those', async () => {
    const bed = newBed();
    const gone = spawn(process.execPath, ['-e', '']);
    await new Promise((resolve) => gone.on('close', resolve));
    const old = Date.now() / 1000 - 60;
    const plant = (name) => {
      writeFileSync(join(bed.hooks, name), '');
      utimesSync(join(bed.hooks, name), old, old);
    };
    const live = `ledger-${SID}.json.${process.pid}.00000002.tmp`;
    const other = `notes.json.${gone.pid}.00000003.tmp`;
    for (const name of [`ledger-${SID}.json.${gone.pid}.00000001.tmp`, `ledger-x.epoch.json.${gone.pid}.00000001.tmp`, live, other]) plant(name);
    await hook(bed, { hook_event_name: 'SessionStart', source: 'startup' });
    assert.deepEqual(readdirSync(bed.hooks).filter((n) => n.endsWith('.tmp')).sort(), [live, other].sort());
  });
});
