/**
 * What stands under a file's name in a project is no file: a pipe, a folder, a socket, a link to a
 * device. Nothing waits for it (`regularfile.ts`). Every program here runs under a
 * time limit. The Python half is `runtime-py/tests/test_regularfile.py`.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DIST = fileURLToPath(new URL('../dist/', import.meta.url));
const skip = process.platform === 'win32' ? 'no pipe and no device under a file name there' : false;
const KINDS = ['pipe', 'folder', 'socket', 'device'];

function plant(path, kind) {
  mkdirSync(dirname(path), { recursive: true });
  rmSync(path, { force: true });
  if (kind === 'pipe') assert.equal(spawnSync('mkfifo', [path]).status, 0);
  else if (kind === 'folder') mkdirSync(path);
  else if (kind === 'device') symlinkSync('/dev/null', path);
  else {
    // Bound by a process of its own that is killed: a server that closes removes the name it was
    // given, looked up in the folder the process is in by then. From its folder, since a socket's
    // name has room for about 100 bytes.
    const code = `require('node:net').createServer().listen(${JSON.stringify(basename(path))}, () => process.kill(process.pid, 'SIGKILL'))`;
    spawnSync(process.execPath, ['-e', code], { cwd: dirname(path), timeout: 20_000 });
    assert.ok(lstatSync(path).isSocket());
  }
}

const fact = (name) => `---\nname: ${name}\ndescription: the ${name} fact\ntype: project\ncreated: "2026-01-01"\n---\n${name} body\n`;

function bed() {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'bk-nofile-')));
  const repo = join(home, 'repo');
  mkdirSync(join(repo, '.bantamkit', 'memory', 'facts'), { recursive: true });
  mkdirSync(join(repo, '.git'));
  writeFileSync(join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  writeFileSync(join(repo, '.bantamkit', 'memory', 'facts', 'one.md'), fact('one'));
  return { home, repo };
}

function child({ home, repo }, args, input = '') {
  const env = { ...process.env, HOME: home, USERPROFILE: home, BANTAMKIT_UPDATE_CHECK: 'off', BANTAMKIT_RETENTION: 'off', BANTAMKIT_SKILL_AUDIT: 'off' };
  const r = spawnSync(process.execPath, args, { cwd: repo, env, input, encoding: 'utf8', timeout: 20_000, killSignal: 'SIGKILL' });
  assert.equal(r.signal, null, 'no answer in the time given');
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

/** `body` over the names `m` of a module of dist, in a process of its own; what it returns, as JSON. */
const inChild = (at, module, body) =>
  JSON.parse(child(at, ['--input-type=module', '-e', `import * as m from ${JSON.stringify(pathToFileURL(join(DIST, module)).href)}; const f = async () => { ${body} }; process.stdout.write(JSON.stringify(await f()));`]));

const hook = (at, event, more = {}) =>
  child(at, [join(DIST, 'cli.js'), '--hook'], JSON.stringify({ hook_event_name: event, session_id: 's', cwd: at.repo, ...more }));

for (const kind of KINDS) {
  test(`a ${kind} is refused by each reader, a file and a link to one are read`, { skip }, async () => {
    const { openRegular, readRegular, readRegularText } = await import('../dist/regularfile.js');
    const at = bed();
    const path = join(at.repo, 'x');
    writeFileSync(path, 'a\r\nb');
    symlinkSync('x', join(at.repo, 'l'));
    for (const p of [path, join(at.repo, 'l')]) {
      assert.equal(readRegular(p).toString(), 'a\r\nb');
      assert.equal(readRegularText(p), 'a\nb');
    }
    plant(path, kind);
    if (kind === 'folder') {
      assert.throws(() => readRegular(path), { code: 'EISDIR' });
      assert.throws(() => readRegularText(path), { message: `[Errno 21] Is a directory: '${path}'` });
      return;
    }
    const said = { code: 'EINVAL', message: `[Errno 22] Not a regular file: '${path}'` };
    for (const read of [openRegular, readRegular, readRegularText]) assert.throws(() => read(path), said);
  });

  test(`a hook answers with a ${kind} as .mcp.json, and as a fact`, { skip }, async () => {
    const at = bed();
    const plain = hook(at, 'SessionStart', { source: 'startup' });
    assert.match(plain, /the one fact/);
    plant(join(at.repo, '.mcp.json'), kind);
    assert.match(hook(at, 'SessionStart', { source: 'startup' }), /the one fact/);
    plant(join(at.repo, '.bantamkit', 'memory', 'facts', 'two.md'), kind);
    assert.match(hook(at, 'SessionStart', { source: 'startup' }), /the one fact/);
    hook(at, 'Stop');
  });

  test(`a ${kind} as git's commondir or HEAD reads as none`, { skip }, async () => {
    const at = bed();
    const print = `return m.headPrint({ top: ${JSON.stringify(at.repo)}, gitdir: ${JSON.stringify(join(at.repo, '.git'))}, id: 'x' });`;
    const without = inChild(at, 'touch/repo.js', print);
    plant(join(at.repo, '.git', 'commondir'), kind);
    assert.equal(inChild(at, 'touch/repo.js', print), without);
    assert.equal(inChild(at, 'skillminecore.js', `return m.repoKey(${JSON.stringify(at.repo)});`), join(at.repo, '.git'));
    plant(join(at.repo, '.git', 'HEAD'), kind);
    assert.equal(typeof inChild(at, 'touch/repo.js', print), 'string');
  });

  test(`a ${kind} as a skill, a transcript or a source file is left out`, { skip }, async () => {
    const at = bed();
    plant(join(at.repo, 'skills', 'x', 'SKILL.md'), kind);
    plant(join(at.repo, 't.jsonl'), kind);
    plant(join(at.repo, 'b.py'), kind);
    writeFileSync(join(at.repo, 'a.py'), 'def a():\n    pass\n');
    const messages = [
      { id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } },
      { method: 'notifications/initialized' },
      { id: 2, method: 'tools/call', params: { name: 'skill_audit', arguments: { root: join(at.repo, 'skills') } } },
      { id: 3, method: 'tools/call', params: { name: 'token_ledger', arguments: { root: at.repo } } },
    ];
    const input = messages.map((m) => `${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`).join('');
    const answers = child(at, [join(DIST, 'cli.js')], input).trim().split('\n').map((l) => JSON.parse(l)).filter((m) => m.id > 1);
    assert.equal(answers.length, 2);
    if (kind !== 'folder') for (const a of answers) assert.match(a.result.content[0].text, /unreadable-file|undecodable-file/);
    const map = inChild(at, 'repomap.js', `return m.repoMap(${JSON.stringify(at.repo)});`);
    assert.match(JSON.stringify(map), /a\.py/);
    assert.doesNotMatch(JSON.stringify(map), /b\.py/);
  });

  test(`a ${kind} as an archive or an old checkpoint is refused`, { skip }, async () => {
    const at = bed();
    const old = join(at.repo, '.shiftwork', 'checkpoint-a.json');
    mkdirSync(dirname(old));
    writeFileSync(old, JSON.stringify({ job: { id: 'a' }, plan: { units: [{ id: 'u', status: 'done' }] } }));
    plant(join(at.repo, '.shiftwork', 'archive', 'a.json.gz'), kind);
    const { refused } = inChild(at, 'storage/retention.js', `process.env.BANTAMKIT_RETENTION = 'on'; return m.runRetention(${JSON.stringify(at.home)}, [${JSON.stringify(at.repo)}], '2027-06-01T00:00:00.000Z');`);
    assert.deepEqual(refused.map((r) => r.reason), ['archive exists and differs']);
    plant(old, kind);
    const call = { id: 2, method: 'tools/call', params: { name: 'workflow_draft', arguments: { repo: at.repo, from: old } } };
    const start = { id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } };
    const input = [start, { method: 'notifications/initialized' }, call].map((m) => `${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`).join('');
    assert.match(child(at, [join(DIST, 'cli.js')], input), kind === 'folder' ? /could not be read: \[Errno 21\]/ : /could not be read: \[Errno 22\] Not a regular file/);
  });

  test(`a line is not appended to a ${kind}`, { skip }, async () => {
    const at = bed();
    const log = join(at.repo, 'log.jsonl');
    plant(log, kind);
    const said = inChild(at, 'storage/logsegment.js', `const s = new m.LogSegment(${JSON.stringify(log)}); return [s.read(), s.append({ a: 1 }, true)];`);
    assert.deepEqual(said, [[], false]);
  });
}

test('a file larger than its reader takes is refused unread', async () => {
  const { readRegularText, readSmall, readTranscript } = await import('../dist/regularfile.js');
  const path = join(bed().repo, 'x');
  const said = { code: 'EFBIG', message: `[Errno 27] File too large: '${path}'` };
  for (const [size, read] of [[64_000_001, readSmall], [512_000_001, readTranscript]]) {
    writeFileSync(path, '');
    truncateSync(path, size); // sparse: it costs no room
    assert.throws(() => read(path), said);
  }
  writeFileSync(path, 'a\r\nb');
  assert.equal(readRegularText(path, 4), 'a\nb');
  for (const read of [readSmall, readTranscript]) assert.equal(read(path).toString(), 'a\r\nb');
  assert.throws(() => readRegularText(path, 3), said);
});

test('a config, a settings file, a skill and a transcript of gigabytes are not read', { skip }, () => {
  const at = bed();
  const big = (path) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, '');
    truncateSync(path, 3_000_000_000); // more than one read of Node takes
  };
  big(join(at.home, '.claude', 'settings.json'));
  big(join(at.repo, '.claude', 'settings.json'));
  assert.deepEqual(inChild(at, 'storage/tiers.js', `return m.tiers(${JSON.stringify(at.home)}, ${JSON.stringify(at.repo)});`), { core: true, hook: false, host_data: false });
  big(join(at.home, 'logs', 's.jsonl'));
  const ledger = inChild(at, 'tokenledger.js', `return JSON.parse(m.asJson(m.read(${JSON.stringify(join(at.home, 'logs'))})));`);
  assert.deepEqual(ledger.omissions.map((o) => o.subject), ['undecodable-file']);
  big(join(at.repo, '.bantamkit', 'config.yaml'));
  const said = inChild(at, 'memory/layers.js', `try { m.loadGrants(${JSON.stringify(join(at.repo, '.bantamkit', 'memory'))}); return ''; } catch (e) { return e.message; }`);
  assert.match(said, /^invalid memory config .*: the file has 3000000000 bytes, and at most 1048576 are read$/);
});
