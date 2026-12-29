/**
 * bash-turn (#200, E5, Task 3), port side. Mirrors `runtime-py/tests/test_touch_bashturn.py` and
 * the two bash-turn tests at the end of `test_hookadapter.py`, so a Node-only regression is red
 * here before `touch-turn` sees it.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { startGit } from '../dist/hookshell.js';
import { changed, findRepo, loadTurn, saveTurn, snapshot } from '../dist/touch/index.js';

const CLI = join(dirname(dirname(fileURLToPath(import.meta.url))), 'dist', 'cli.js');
const tmp = () => realpathSync.native(mkdtempSync(join(tmpdir(), 'bk-touch-turn-')));

function g(r, ...a) {
  const x = spawnSync('git', ['-C', r, ...a], { encoding: 'utf8' });
  assert.equal(x.status, 0, x.stderr);
}

function repoBed(d) {
  const r = join(d, 'repo');
  mkdirSync(r);
  g(r, 'init', '-q');
  g(r, 'config', 'user.email', 't@t');
  g(r, 'config', 'user.name', 't');
  writeFileSync(join(r, 'a.txt'), '1\n');
  writeFileSync(join(r, 'dirty.txt'), '1\n');
  g(r, 'add', '.');
  g(r, 'commit', '-qm', 'c');
  writeFileSync(join(r, 'dirty.txt'), '2\n'); // dirty before the turn
  return r;
}

test('the diff sees new, modified and re-dirtied paths', () => {
  const r = repoBed(tmp());
  const repo = findRepo(r);
  const before = snapshot(repo);
  writeFileSync(join(r, 'a.txt'), 'changed by bash\n');
  mkdirSync(join(r, 'new'));
  writeFileSync(join(r, 'new', 'n.txt'), 'n\n');
  writeFileSync(join(r, 'dirty.txt'), '3, longer\n'); // already dirty: only the stat moves
  assert.deepEqual(changed(before, snapshot(repo)), ['a.txt', 'dirty.txt', 'new/n.txt']);
});

test('a revert to clean is a change', () => {
  const r = repoBed(tmp());
  const repo = findRepo(r);
  const before = snapshot(repo);
  writeFileSync(join(r, 'dirty.txt'), '1\n');
  assert.deepEqual(changed(before, snapshot(repo)), ['dirty.txt']);
});

test('a rename keys on the destination', () => {
  const r = repoBed(tmp());
  g(r, 'mv', 'a.txt', 'b.txt');
  const snap = snapshot(findRepo(r));
  assert.ok(snap.has('b.txt') && !snap.has('a.txt'));
  assert.equal(snap.get('b.txt')[0], 'R ');
});

test('snapshot is null when git fails', () => {
  const r = join(tmp(), 'notgit');
  mkdirSync(join(r, '.git'), { recursive: true });
  assert.equal(snapshot(findRepo(r)), null);
});

test('the turn round-trips with sorted keys', () => {
  const d = tmp();
  saveTurn(d, 's/1', new Map([['a', ['??', '1', 2]]]), 7);
  const t = loadTurn(d, 's/1');
  assert.equal(t[0], 7);
  assert.deepEqual([...t[1]], [['a', ['??', '1', 2]]]);
  assert.equal(readFileSync(join(d, 'ledger-s_1.turn.json'), 'utf8'), '{"seq":7,"status":{"a":["??","1",2]}}');
});

test('loadTurn refuses junk', () => {
  const d = tmp();
  assert.equal(loadTurn(d, 'none'), null);
  for (const junk of ['{"seq":', '[1]', '{"seq":"7","status":{}}', '{"seq":7,"status":[]}', '{"seq":true,"status":{}}']) {
    writeFileSync(join(d, 'ledger-j.turn.json'), junk);
    assert.equal(loadTurn(d, 'j'), null, junk);
  }
});

function hook(payload, { home, cwd, session = 's1' }) {
  const r = spawnSync(process.execPath, [CLI, '--hook'], {
    input: JSON.stringify({ cwd, session_id: session, ...payload }),
    encoding: 'utf8',
    env: { ...process.env, HOME: home, USERPROFILE: home },
  });
  assert.equal(r.status, 0, r.stderr);
  return r;
}

function touchLog(home) {
  const dir = join(home, '.bantamkit', 'touch');
  const log = join(dir, readdirSync(dir).find((n) => n.endsWith('.jsonl')));
  return { log, rows: readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) };
}

test('Stop records a bash-turn write once and never an edited file', () => {
  const d = tmp();
  const home = join(d, 'home');
  mkdirSync(home);
  const r = join(d, 'repo');
  mkdirSync(r);
  g(r, 'init', '-q');
  writeFileSync(join(r, 'a.txt'), '1\n');
  hook({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } }, { home, cwd: r });
  hook({ hook_event_name: 'UserPromptSubmit', prompt: 'hi' }, { home, cwd: r }); // short: the skip still opens
  hook({ hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: join(r, 'a.txt') } }, { home, cwd: r });
  writeFileSync(join(r, 'b.txt'), 'by bash\n');
  writeFileSync(join(r, 'a.txt'), 'again, longer\n');
  hook({ hook_event_name: 'Stop' }, { home, cwd: r });
  const { log, rows } = touchLog(home);
  const turns = rows.filter((x) => x.via === 'bash-turn').map((x) => [x.op, x.path, x.from, x.seq]);
  assert.deepEqual(turns, [['write', 'b.txt', 1, 2]]);
  const before = readFileSync(log);
  hook({ hook_event_name: 'Stop', stop_hook_active: true }, { home, cwd: r });
  assert.deepEqual(readFileSync(log), before);
});

test('Stop outside a repo or without a turn records nothing', () => {
  const d = tmp();
  const home = join(d, 'home');
  mkdirSync(home);
  const plain = join(d, 'plain');
  mkdirSync(plain);
  hook({ hook_event_name: 'UserPromptSubmit', prompt: 'hi' }, { home, cwd: plain });
  hook({ hook_event_name: 'Stop' }, { home, cwd: plain });
  assert.ok(!existsSync(join(home, '.bantamkit', 'touch')));
  assert.ok(!existsSync(join(home, '.bantamkit', 'hooks', 'ledger-s1.turn.json')));
  const r = join(d, 'repo');
  mkdirSync(r);
  g(r, 'init', '-q');
  writeFileSync(join(r, 'x.txt'), 'x\n');
  hook({ hook_event_name: 'Stop' }, { home, cwd: r, session: 's2' });
  assert.ok(!existsSync(join(home, '.bantamkit', 'touch')));
});

// ---- the prompt hook's git runs beside its work: its limits, and what a kill leaves

const POSIX = { skip: process.platform === 'win32' ? 'a program made of a shell script' : false };
const PROMPT = { hook_event_name: 'UserPromptSubmit', prompt: 'hi' };
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** A repository with a turn already open, and a `git` first on PATH that is this script. */
function turnBed(script) {
  const d = tmp();
  const home = join(d, 'home');
  mkdirSync(home);
  const r = repoBed(d);
  hook(PROMPT, { home, cwd: r });
  const turn = join(home, '.bantamkit', 'hooks', 'ledger-s1.turn.json');
  const bin = join(d, 'bin');
  mkdirSync(bin);
  const pid = join(d, 'pid');
  if (script !== null) writeFileSync(join(bin, 'git'), `#!/bin/sh\necho $$ > '${pid}'\n${script}\n`, { mode: 0o755 });
  const env = { ...process.env, HOME: home, USERPROFILE: home, PATH: script === null ? bin : `${bin}:${process.env.PATH}` };
  return { home, r, turn, old: readFileSync(turn, 'utf8'), pidFile: pid, pid: () => Number(readFileSync(pid, 'utf8')), env };
}

for (const [name, script, least, most] of [
  ['hangs', 'exec sleep 30', 2000, 8000],
  ['hangs and refuses to end', "trap '' TERM\nwhile :; do sleep 0.1; done", 2000, 8000],
  ['leaves a program that holds its output', 'sleep 9 &\nexit 0', 2000, 8000],
  ['prints more than 64 MiB', 'exec head -c 67108865 /dev/zero', 0, 8000],
  ['prints more than 64 MiB of errors', 'exec head -c 67108865 /dev/zero >&2', 0, 8000],
  ['fails after an answer', "printf ' M a.txt\\0'\nexit 3", 0, 8000],
  ['is not installed', null, 0, 8000],
]) {
  test(`a git that ${name}: the prompt hook ends, the turn before stays, git is gone`, POSIX, () => {
    const bed = turnBed(script);
    const from = performance.now();
    const r = spawnSync(process.execPath, [CLI, '--hook'], { input: JSON.stringify({ cwd: bed.r, session_id: 's1', ...PROMPT }), encoding: 'utf8', env: bed.env });
    const took = performance.now() - from;
    assert.deepEqual([r.status, r.stderr], [0, '']);
    assert.ok(took >= least && took < most, `${took} ms`);
    assert.equal(readFileSync(bed.turn, 'utf8'), bed.old);
    if (script !== null) assert.equal(alive(bed.pid()), false);
  });
}

test('a prompt hook killed while git runs: Stop names what Bash edits after it', POSIX, async () => {
  const bed = turnBed('exec sleep 3');
  const child = spawn(process.execPath, [CLI, '--hook'], { stdio: ['pipe', 'ignore', 'ignore'], env: bed.env });
  child.stdin.end(JSON.stringify({ cwd: bed.r, session_id: 's1', ...PROMPT }));
  const ended = new Promise((resolve) => child.on('exit', resolve));
  for (let i = 0; i < 400 && !existsSync(bed.pidFile); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(existsSync(bed.pidFile));
  child.kill('SIGKILL'); // platform-checked: this test is skipped on Windows (POSIX above)
  await ended;
  assert.equal(readFileSync(bed.turn, 'utf8'), bed.old);
  writeFileSync(join(bed.r, 'edited.txt'), 'by Bash\n');
  hook({ hook_event_name: 'Stop' }, { home: bed.home, cwd: bed.r });
  assert.deepEqual(touchLog(bed.home).rows.map((r) => [r.path, r.via]), [['edited.txt', 'bash-turn']]);
});

test('a turn asked for earlier does not overwrite a later one; Stop always writes', () => {
  const d = tmp();
  const at = Date.now();
  const turn = (name) => new Map([[name, [' M', '1', 1]]]);
  const saved = () => [...loadTurn(d, 's')[1].keys()];
  saveTurn(d, 's', turn('second'), 0, at - 1000);
  saveTurn(d, 's', turn('first'), 0, at - 2000);
  assert.deepEqual(saved(), ['second']);
  saveTurn(d, 's', turn('third'), 0, at - 500);
  assert.deepEqual(saved(), ['third']);
  saveTurn(d, 's', turn('stop'), 0);
  saveTurn(d, 's', turn('late'), 0, at - 400);
  assert.deepEqual(saved(), ['stop']);
});

test('a git that only waited for a reader is not killed for the time the hook took', POSIX, async () => {
  const d = tmp();
  const call = { program: '/bin/sh', argv: ['-c', 'head -c 300000 /dev/zero'], cwd: d, env: { PATH: process.env.PATH } };
  const answer = startGit(call);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2300); // the hook's own work, longer than git may take
  assert.equal((await answer())?.length, 300000);
});

test('a git that cannot be started answers null', async () => {
  const d = tmp();
  const call = { program: join(d, 'none'), argv: ['status'], cwd: d, env: {} };
  assert.equal(await startGit(call)(), null);
  rmSync(d, { recursive: true });
  assert.equal(await startGit({ ...call, program: process.execPath })(), null);
});

test('a repository that holds the files of the hook is asked before they are written', () => {
  const r = repoBed(tmp());
  hook({ ...PROMPT, prompt: 'a prompt long enough' }, { home: r, cwd: r });
  const [, status] = loadTurn(join(r, '.bantamkit', 'hooks'), 's1');
  assert.deepEqual([...status.keys()], ['dirty.txt']);
});
