/**
 * What a project, a session or another program can hand the hooks, the status line and the installer
 * without being trusted: links in place of state files, pipes, NULs, option-like and endless names,
 * a host that writes its file meanwhile. The Python half is `tests/python/test_hostile_input.py`.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const posix = { skip: process.platform === 'win32' };
const root = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), 'bk-hostile-')));
after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

let n = 0;
/** A home with the folders the hooks write to, and a git project. */
function bed() {
  const home = join(root, `home${(n += 1)}`);
  const cwd = join(root, `project${n}`);
  for (const d of ['.bantamkit/hooks', '.bantamkit/touch', '.claude/tool-metrics']) fs.mkdirSync(join(home, d), { recursive: true });
  fs.mkdirSync(cwd);
  execFileSync('git', ['init', '-q', cwd]);
  return { home, cwd, env: { ...process.env, HOME: home, USERPROFILE: home } };
}
const event = (b, name, more = {}) => JSON.stringify({ hook_event_name: name, session_id: 's1', cwd: b.cwd, ...more });
const hook = (b, name, more = {}) =>
  spawnSync(process.execPath, [CLI, '--hook'], { input: event(b, name, more), env: b.env, cwd: b.cwd, encoding: 'utf8', timeout: 20_000 });
const logged = (b) => fs.readFileSync(join(b.home, '.bantamkit/hooks/hook-log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const SKILL = { tool_name: 'Skill', tool_input: { skill: 'k' }, tool_response: {} };

test('state is never written through a link, and a log that is a link gets its lines and stays one', posix, () => {
  const b = bed();
  const edited = join(b.cwd, 'a.txt');
  fs.writeFileSync(edited, 'a');
  const all = () => {
    hook(b, 'SessionStart', { source: 'startup' });
    hook(b, 'PreToolUse', { tool_name: 'Read', tool_input: { file_path: edited } });
    hook(b, 'PostToolUse', { tool_name: 'Edit', tool_input: { file_path: edited }, tool_response: {} });
    hook(b, 'PostToolUse', SKILL);
    hook(b, 'Stop');
  };
  all();
  const linked = ['.bantamkit/hooks', '.bantamkit/touch', '.claude/tool-metrics']
    .flatMap((d) => fs.readdirSync(join(b.home, d)).map((f) => join(b.home, d, f)))
    .filter((f) => fs.statSync(f).isFile())
    .map((file, i) => {
      const target = join(root, `outside${n}-${i}`);
      const log = file.endsWith('.jsonl');
      fs.writeFileSync(target, log ? '{}\n' : 'mine\n');
      fs.rmSync(file);
      fs.symlinkSync(target, file);
      return { file, target, log };
    });
  assert.ok(linked.some((l) => l.file.endsWith('dream-state.json')));
  assert.equal(linked.filter((l) => l.log).length, 3); // the hook log, the touch log, the events
  all();
  for (const { file, target, log } of linked) {
    const text = fs.readFileSync(target, 'utf8');
    if (log) assert.ok(text.startsWith('{}\n{"') && fs.lstatSync(file).isSymbolicLink(), file);
    else assert.equal(text, 'mine\n', file);
  }
});

test('shortening an events log that is a link leaves the link', posix, () => {
  const b = bed();
  const target = join(root, `events${n}`);
  const file = join(b.home, '.claude/tool-metrics/events.jsonl');
  fs.mkdirSync(join(b.home, '.claude/projects/p'), { recursive: true });
  fs.writeFileSync(join(b.home, '.claude/projects/p/known.jsonl'), '{}\n');
  fs.writeFileSync(target, `${JSON.stringify({ session: 'known', x: 'y'.repeat(300) })}\n`.repeat(14_000));
  fs.symlinkSync(target, file);
  hook(b, 'PostToolUse', SKILL);
  assert.ok(fs.lstatSync(file).isSymbolicLink());
  assert.equal(fs.readFileSync(target, 'utf8').trim().split('\n').length, 1);
});

test('a line written to a log that was replaced meanwhile is written again', async () => {
  const { appendLine } = await import('../dist/storage/logsegment.js');
  const file = join(root, 'replaced.jsonl');
  fs.writeFileSync(file, 'old\n');
  const real = fs.writeSync;
  let writes = 0;
  fs.writeSync = (...args) => {
    if ((writes += 1) === 1) {
      fs.writeFileSync(`${file}.new`, 'kept\n');
      fs.renameSync(`${file}.new`, file);
    }
    return real(...args);
  };
  syncBuiltinESMExports();
  try {
    appendLine(file, 'mine');
  } finally {
    fs.writeSync = real;
    syncBuiltinESMExports();
  }
  assert.equal(fs.readFileSync(file, 'utf8'), 'kept\nmine\n');
});

test('no line of the events log is lost while other hooks shorten it', async () => {
  const b = bed();
  const file = join(b.home, '.claude/tool-metrics/events.jsonl');
  const projects = join(b.home, '.claude/projects/p');
  fs.mkdirSync(projects, { recursive: true });
  fs.writeFileSync(join(projects, 'known.jsonl'), '{}\n');
  const lost = [];
  for (let round = 0; round < 6; round += 1) {
    fs.writeFileSync(file, `${JSON.stringify({ session: 'gone', x: 'y'.repeat(300) })}\n`.repeat(14_000));
    const names = Array.from({ length: 8 }, (_, i) => `r${round}-${i}`);
    await Promise.all(names.map((skill) => new Promise((done) => {
      const child = spawn(process.execPath, [CLI, '--hook'], { env: b.env, cwd: b.cwd, stdio: ['pipe', 'ignore', 'ignore'] });
      child.on('close', done);
      child.stdin.end(event(b, 'PostToolUse', { ...SKILL, tool_input: { skill } }));
    })));
    const text = fs.readFileSync(file, 'utf8');
    lost.push(...names.filter((name) => !text.includes(`"${name}"`)));
  }
  assert.deepEqual(lost, []);
});

test("a NUL in the store a project's .mcp.json names does not stop the hook", () => {
  const b = bed();
  const mcp = { mcpServers: { bantamkit: { command: 'x', env: { BANTAMKIT_MEMORY_DIR: 'a\u0000b' } } } };
  fs.writeFileSync(join(b.cwd, '.mcp.json'), JSON.stringify(mcp));
  const r = hook(b, 'SessionStart', { source: 'startup' });
  assert.deepEqual([r.status, r.stderr], [0, '']);
  assert.ok(logged(b).some((l) => l.event === 'SessionStart'));
});

test('a path no system takes is no file of the project, and is cheap', async () => {
  const { relPath } = await import('../dist/touch/repo.js');
  const top = fs.realpathSync.native(root);
  assert.equal(relPath({ top, id: 'x' }, join(top, 'a', 'b.txt')), 'a/b.txt');
  assert.equal(relPath({ top, id: 'x' }, join(top, 'd/'.repeat(1500))), 'd/'.repeat(1500).slice(0, -1));
  const real = fs.realpathSync.native;
  let asked = 0;
  fs.realpathSync.native = (p) => ((asked += 1), real(p));
  try {
    assert.equal(relPath({ top, id: 'x' }, join(top, 'd/'.repeat(20_000))), null);
    assert.equal(asked, 0);
    assert.equal(relPath({ top, id: 'x' }, join(top, 'd/'.repeat(8000))), 'd/'.repeat(8000).slice(0, -1));
    assert.ok(asked < 2100, `${asked} calls`);
  } finally {
    fs.realpathSync.native = real;
  }
});

test('a folder whose name is an option of node is a folder', posix, () => {
  const b = bed();
  const canary = join(b.home, 'canary');
  const module = join(b.home, 'm.mjs');
  fs.writeFileSync(module, `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(canary)}, 'x');`);
  const r = hook(b, 'Stop', { cwd: `--import=${module}` });
  assert.equal(r.status, 0);
  assert.equal(fs.existsSync(canary), false);
});

test('a pipe in place of the transcript or of the event log holds nothing up', posix, () => {
  const b = bed();
  const pipe = join(b.home, 'pipe');
  execFileSync('mkfifo', [pipe]);
  for (const name of ['Stop', 'PreCompact', 'UserPromptSubmit']) {
    assert.equal(hook(b, name, { transcript_path: pipe, prompt: 'go on' }).status, 0, name);
  }
  const events = join(b.cwd, '.bantamkit/memory/events');
  fs.mkdirSync(events, { recursive: true });
  execFileSync('mkfifo', [join(events, 'mcp.jsonl')]);
  const r = spawnSync(process.execPath, [CLI, '--status'], { input: '{}', env: { ...b.env, BANTAMKIT_EVENT_LOG: 'on' }, cwd: b.cwd, encoding: 'utf8', timeout: 20_000 });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /event log unreadable/);
});

/** `body(module, settings)` with the installer's home at a scratch folder. */
async function installer(settings, body) {
  const b = bed();
  const path = join(b.home, '.claude/settings.json');
  fs.writeFileSync(path, settings);
  const before = [process.env.HOME, process.env.USERPROFILE];
  process.env.HOME = process.env.USERPROFILE = b.home;
  try {
    await body(await import('../dist/hostinstall.js'), path);
  } finally {
    [process.env.HOME, process.env.USERPROFILE] = before;
  }
}
const quiet = { shape: () => 'checkout', tell: () => {} };
const commands = (path) => Object.values(JSON.parse(fs.readFileSync(path, 'utf8')).hooks).flat().flatMap((e) => e.hooks.map((h) => h.command));

const THEIRS = [
  '/me/bantamkit-guard.sh --hook',
  'python3 /me/dev/bantamkit-tools/audit.py --hook',
  '/me/run.sh /opt/bantamkit-mcp --hook',
  'node /me/bantamkit/lint.js --hook',
  'cat /me/notes/bantamkit-hook.md',
  '/me/bantamkit-mcp-wrapper --hook',
  'node /me/log.js /x/tools/hooks/bantamkit-hook.mjs',
  'npx other bantamkit-mcp --hook',
  '/me/node-wrap /x/bantamkit/dist/cli.js --hook',
  '/me/count.sh -m bantamkit.mcpserver --hook',
  'bantamkit-mcp --hook | tee /me/log',
  'cd /me; node /x/tools/hooks/bantamkit-hook.mjs',
  'timeout 5 bantamkit-mcp --hook',
];
const OLD = [
  'bantamkit-mcp --hook',
  '/old/path/to/bantamkit-mcp --hook',
  "'/a b/bin/bantamkit-mcp' --hook",
  '"C:\\Program Files\\Python\\Scripts\\bantamkit-mcp.exe" --hook',
  'node /x/bantamkit/dist/cli.js --hook',
  "/usr/bin/node '/a b/runtime-ts/dist/cli.js' --hook",
  '/v/node /home/.bantamkit/node_modules/bantamkit-mcp/dist/cli.js --hook',
  "'/a b/python' -m bantamkit.mcpserver --hook",
  '/v/bin/python3 -P -m bantamkit.mcpserver --hook',
  '/v/bin/python3 -E -P -m bantamkit.mcpserver --hook',
  'node /x/tools/hooks/bantamkit-hook.mjs',
  'node /a b/tools/hooks/bantamkit-hook.mjs',
  'npx bantamkit-mcp --hook',
  '/v/node22.exe /x/bantamkit/dist/cli.js --hook',
  '/v/bin/python3.13t -P -m bantamkit.mcpserver --hook',
  'npx -y bantamkit-mcp@latest --hook',
  'npx -p bantamkit-mcp bantamkit-mcp --hook',
  '/x/python3.12-intel64 -E -P -m bantamkit.mcpserver --hook',
  'uvx --from bantamkit[mcp] bantamkit-mcp --hook',
  '/usr/bin/env bantamkit-mcp --hook',
  'python -I -m bantamkit.mcpserver --hook',
  'node "$HOME/x/tools/hooks/bantamkit-hook.mjs"',
  'node ~/x/tools/hooks/bantamkit-hook.mjs',
  '"/a b/node" /x/tools/hooks/bantamkit-hook.mjs',
  'node /a/Work - b/tools/hooks/bantamkit-hook.mjs',
];

test("only the commands our installers wrote are ours, never a user's that names bantamkit", async () => {
  const entry = (command) => ({ hooks: [{ type: 'command', command }] });
  const seeded = JSON.stringify({ hooks: { Stop: [...THEIRS, ...OLD].map(entry) } });
  await installer(seeded, (h, path) => {
    h.removeHooks({ ...quiet, yes: true, ask: null });
    assert.deepEqual(commands(path), THEIRS);
  });
});

test('what the host writes while its file is changed stays, and the hooks are in it', async () => {
  await installer('{"a": 1}', (h, path) => {
    h.installHooks({ ...quiet, ask: () => (fs.writeFileSync(path, '{"a": 2, "theirs": true}'), true) });
    const now = JSON.parse(fs.readFileSync(path, 'utf8'));
    assert.deepEqual([now.a, now.theirs, Object.keys(now.hooks).length], [2, true, 7]);
  });
});

test('what the host writes just before the rename stays', async () => {
  await installer('{"a": 1}', (h, path) => {
    const real = fs.openSync;
    let once = false;
    fs.openSync = (p, ...more) => {
      if (String(p).endsWith('.bantamkit-tmp') && !once) {
        once = true;
        fs.writeFileSync(path, '{"a": 2}');
      }
      return real(p, ...more);
    };
    syncBuiltinESMExports();
    try {
      h.installHooks({ ...quiet, ask: () => true });
    } finally {
      fs.openSync = real;
      syncBuiltinESMExports();
    }
    const now = JSON.parse(fs.readFileSync(path, 'utf8'));
    assert.deepEqual([once, now.a, Object.keys(now.hooks).length], [true, 2, 7]);
  });
});

test('success is never reported for a file that does not hold the hooks', async () => {
  await installer('{"a": 1}', (h, path) => {
    const real = fs.renameSync;
    let writes = 0;
    fs.renameSync = (from, to) => {
      real(from, to);
      if (String(to) === path) fs.writeFileSync(path, `{"a": ${(writes += 1)}}`);
    };
    syncBuiltinESMExports();
    try {
      assert.throws(() => h.installHooks({ ...quiet, ask: () => true }), /was changed by another program/);
    } finally {
      fs.renameSync = real;
      syncBuiltinESMExports();
    }
    assert.equal(writes, 3);
  });
});

test('a host file above 16 MB is refused and left as it is', async () => {
  const big = `{"a": "${'x'.repeat(17 * 1024 * 1024)}"}`;
  await installer(big, (h, path) => {
    assert.throws(() => h.installHooks({ ...quiet, ask: () => true }), /File too large/);
    assert.equal(fs.readFileSync(path, 'utf8'), big);
  });
});

test('of a prompt above 1 MB recall reads the start, and the log names the whole', () => {
  const b = bed();
  const facts = join(b.cwd, '.bantamkit/memory/facts');
  fs.mkdirSync(facts, { recursive: true });
  fs.writeFileSync(join(facts, 'zebra.md'), '---\nname: zebra\ndescription: parser release\ntype: project\ncreated: 2026-01-01\n---\n\nbody\n');
  const prompt = `the parser release ${'x'.repeat(1024 * 1024 - 20)}${'😀'.repeat(1024 * 1024)}`;
  hook(b, 'UserPromptSubmit', { prompt });
  const line = logged(b).find((l) => l.action === 'inject');
  assert.deepEqual([line.prompt.chars, line.prompt.bytes], [[...prompt].length, Buffer.byteLength(prompt)]);
});

test('a list 2,000 deep where a text belongs ends no hook', () => {
  const b = bed();
  const deep = `${'['.repeat(2000)}${']'.repeat(2000)}`;
  fs.mkdirSync(join(b.cwd, '.shiftwork'));
  fs.writeFileSync(join(b.cwd, '.shiftwork/checkpoint.json'), `{"plan":{"cursor":"U1","units":[{"id":"U1","status":"todo","title":${deep}}]}}`);
  const r = hook(b, 'PreCompact', { trigger: 'auto' });
  assert.equal(r.status, 0);
  assert.ok(r.stdout.includes('unit U1 (todo).'), r.stdout);
  for (const [name, field] of [['UserPromptSubmit', `"prompt":${deep}`], ['PostToolUse', `"tool_name":"Skill","tool_input":{"skill":${deep}}`]]) {
    const input = `{"hook_event_name":"${name}","session_id":"s1","cwd":${JSON.stringify(b.cwd)},${field}}`;
    assert.equal(spawnSync(process.execPath, [CLI, '--hook'], { input, env: b.env, cwd: b.cwd }).status, 0, name);
  }
});
