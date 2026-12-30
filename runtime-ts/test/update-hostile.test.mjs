/** The update check and `--update` against an index, a record or a folder that means harm (PT-F). */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { BantamError, Message, OpenAICompatible } from '../dist/client.js';
import { runInstaller } from '../dist/npminstall.js';
import { latestFromIndexPayload, recordUpdate, update } from '../dist/selfupdate.js';
import { ownCommand } from '../dist/hostinstallseams.js';
import { keptPrefix } from '../dist/npminstall.js';
import { quoteWords } from '../dist/shellwords.js';
import { loadRecord } from '../dist/updatecheck.js';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const POSIX = { skip: process.platform === 'win32' };
const rooms = [];
const room = () => {
  rooms.push(mkdtempSync(join(tmpdir(), 'update-hostile-')));
  return rooms.at(-1);
};
after(() => rooms.forEach((r) => rmSync(r, { recursive: true, force: true })));

const ENV = { root: '/opt/x', global: false };
const answer = (version) => async () => JSON.stringify({ version });
const refused = async (options) => {
  try {
    await update('1.0.0', { shape: 'registry', source: 'x' }, { environment: ENV, ...options });
  } catch (e) {
    return e.message;
  }
  throw new Error('it was not refused');
};

test('what is no version is refused before an installer runs, and the versions of both registries pass', async () => {
  for (const bad of ['npm:other@1.0.0', 'http://127.0.0.1/x.tgz', 'file:/tmp/x', '9.9.9 --x', '9.9.9\n1', '9.9.9\u001b[2J', '9.9.9\u202e', `9.${'9'.repeat(63)}`, 'latest']) {
    const said = await refused({ fetch: answer(bad), installer: () => assert.fail(`ran for ${bad}`) });
    assert.equal(said, 'the package index answered, but not with a version for bantamkit-mcp: the response carries no version string; nothing was changed.');
  }
  for (const good of ['1.1.0', '1.1.0-rc.1', '1.1.0rc1', '1.1.0-beta.2+build.5', '2', `9.${'9'.repeat(62)}`]) {
    assert.equal(latestFromIndexPayload(JSON.stringify({ version: good })), good);
  }
});

test('the words of npm and of the index are shown without control characters and cut', async () => {
  const fetch = async () => {
    throw new Error(`no\u001b]0;x\u0007 answer\nline two ${'y'.repeat(5000)}`);
  };
  const reason = await refused({ fetch });
  assert.ok(reason.startsWith('the package index could not be reached: no ]0;x  answer\nline two yyy'), reason.slice(0, 90));
  assert.ok(reason.length < 2300, String(reason.length));
  const words = await refused({ fetch: answer('1.1.0'), installer: () => [1, `a\u001b[2Jb\n\tc\n${'z'.repeat(200000)}`], installedVersion: () => '1.0.0' });
  assert.ok(words.includes('the command printed:\n[truncated]\nzzz'), words.slice(0, 300));
  assert.ok(words.length < 66000, String(words.length));
  const short = await refused({ fetch: answer('1.1.0'), installer: () => [1, 'a\u001b[2Jb\n\tc'], installedVersion: () => '1.0.0' });
  assert.ok(short.endsWith('the command printed:\na [2Jb\n\tc'), short);
  // npm names its error last
  const last = await refused({ fetch: answer('1.1.0'), installer: () => [1, `${'z'.repeat(200000)}\nnpm error E401`], installedVersion: () => '1.0.0' });
  assert.ok(last.endsWith('z\nnpm error E401'), last.slice(-60));
});

test('--install shows the last line of a failed npm without control characters and cut', () => {
  const installer = () => [1, `one\nnpm error \u001b]0;x\u0007\u202e${'z'.repeat(300000)}`];
  const home = process.env.HOME;
  process.env.HOME = room();
  try {
    assert.throws(() => ownCommand({ shape: () => 'ephemeral', version: '9.9.9', installer }), (e) => e.message.includes(' exited 1: npm error  ]0;x zzz') && e.message.length < 3000);
  } finally {
    process.env.HOME = home;
  }
});

test('an installer stopped half way is not "nothing was changed"', async () => {
  const run = (installedVersion) => refused({ fetch: answer('1.1.0'), installer: () => [127, 'stopped'], installedVersion });
  assert.match(await run(() => '1.0.0'), /\nbantamkit-mcp 1\.0\.0 is still installed; nothing was changed\.\n/);
  const command = 'npm install --prefix /opt/x bantamkit-mcp@1.1.0';
  for (const [found, named] of [[null, 'no readable version'], ['1.1.0', '1.1.0'], ['x\u001b[2J\ny', 'x [2J y']]) {
    assert.equal(
      await run(() => found),
      `the update command exited 127: ${command}\n` +
        `bantamkit-mcp now reports ${named}, not 1.0.0: the update was stopped half way. Run the command above to repair it.\n` +
        'the command printed:\nstopped',
    );
  }
});

test('an installer that prints more than a megabyte is not stopped', () => {
  const [code, output] = runInstaller([process.execPath, '-e', "process.stdout.write('x'.repeat(3e6))"]);
  assert.deepEqual([code, output.length], [0, 3e6]);
});

test('a record that is a pipe, or larger than one is, is unreadable, and nobody waits for it', POSIX, () => {
  const file = join(room(), 'update-check.json');
  assert.equal(spawnSync('mkfifo', [file]).status, 0);
  const read = `const u = await import(${JSON.stringify(pathToFileURL(join(ROOT, 'dist', 'updatecheck.js')).href)}); console.log(u.loadRecord(process.argv[1]).source)`;
  const done = spawnSync(process.execPath, ['--input-type=module', '-e', read, file], { encoding: 'utf8', timeout: 20000 });
  assert.deepEqual([done.status, done.stdout], [0, 'unreadable\n']);

  const home = room();
  mkdirSync(join(home, '.bantamkit'));
  const pipe = join(home, '.bantamkit', 'update-check.json');
  assert.equal(spawnSync('mkfifo', [pipe]).status, 0);
  const write = `const s = await import(${JSON.stringify(pathToFileURL(join(ROOT, 'dist', 'selfupdate.js')).href)}); console.log(s.recordUpdate('1.1.0'))`;
  const wrote = spawnSync(process.execPath, ['--input-type=module', '-e', write], { encoding: 'utf8', timeout: 20000, env: { ...process.env, HOME: home } });
  assert.deepEqual([wrote.status, wrote.stdout], [0, 'false\n']);

  const at = room();
  mkdirSync(join(at, '.bantamkit'));
  const large = join(at, '.bantamkit', 'update-check.json');
  const text = (pad) => JSON.stringify({ npm: { latest: '9.9.9', checked_at: '2026-12-01' }, pad: 'x'.repeat(pad) });
  writeFileSync(large, text(1024 * 1024));
  assert.equal(loadRecord(large).source, 'unreadable');
  const before = process.env.HOME;
  process.env.HOME = at;
  try {
    assert.equal(recordUpdate('1.1.0'), true, 'a check replaces it');
  } finally {
    process.env.HOME = before;
  }
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(large, 'utf8'))), ['npm']);
  writeFileSync(large, text(1000));
  assert.equal(loadRecord(large).source, 'record');
});

test('an int of more than 4,300 digits is no JSON in the record and in the index answer, as on Python', () => {
  const file = join(room(), 'r.json');
  const text = (digits) => `{"version":"9.9.9","npm":{"latest":"9.9.9"},"x":${'9'.repeat(digits)}}`;
  for (const [digits, source] of [[4300, 'record'], [4301, 'unreadable']]) {
    writeFileSync(file, text(digits));
    assert.equal(loadRecord(file).source, source);
  }
  assert.equal(latestFromIndexPayload(text(4300)), '9.9.9');
  assert.throws(() => latestFromIndexPayload(text(4301)), /nothing was changed/);
});

test('the command a hook shows for the kept install is read by a shell as the path', POSIX, () => {
  const home = join(realpathSync(room()), "it's $(exit 7)");
  const pack = join(keptPrefix(home), 'node_modules', 'bantamkit-mcp');
  mkdirSync(join(pack, 'dist'), { recursive: true });
  writeFileSync(join(pack, 'package.json'), '{"version":"1.0.0"}');
  writeFileSync(join(pack, 'dist', 'cli.js'), '');
  writeFileSync(join(home, '.bantamkit', 'update-check.json'), JSON.stringify({ npm: { latest: ' 9.9.9\t', checked_at: new Date().toISOString() } }));
  const input = JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: 's', cwd: home });
  const env = { PATH: process.env.PATH, HOME: home, BANTAMKIT_RETENTION: 'off', npm_config_registry: 'http://127.0.0.1:1/', PIP_INDEX_URL: 'http://127.0.0.1:1/' };
  const done = spawnSync(process.execPath, [join(ROOT, 'dist', 'cli.js'), '--hook'], { input, env, encoding: 'utf8', timeout: 20000 });
  const context = JSON.parse(done.stdout).hookSpecificOutput.additionalContext;
  assert.ok(context.includes('the package index has 9.9.9 \u2014 run'), context.slice(0, 600));
  const shown = /run `(.*) --update`/.exec(context)[1];
  const read = spawnSync('/bin/sh', ['-c', `printf '%s\n' ${shown}`], { encoding: 'utf8' });
  assert.equal(read.stdout, `${process.execPath}\n${join(pack, 'dist', 'cli.js')}\n`);
});

test('a path is quoted so that a shell reads the path', POSIX, () => {
  assert.equal(quoteWords(['/usr/bin/node', '/a b/cli.js']), '"/usr/bin/node" "/a b/cli.js"');
  assert.equal(quoteWords(['C:\\a$b\\node.exe']), '"C:\\a$b\\node.exe"');
  for (const path of ['/x/$(exit 7)y', '/x/`exit 7`', '/x/a"b', '/x/a\\\\b', "/x/$HOME'z", '/x/!!']) {
    const done = spawnSync('/bin/sh', ['-c', `printf %s ${quoteWords([path])}`], { encoding: 'utf8' });
    assert.deepEqual([done.status, done.stdout], [0, path]);
  }
});

test('a package called `tools` beside an install is not run by a hook; the probe of a checkout is', POSIX, () => {
  const start = (inside, checkout) => {
    const top = room();
    const home = room();
    mkdirSync(join(home, '.bantamkit'));
    const pack = join(top, inside);
    mkdirSync(pack, { recursive: true });
    cpSync(join(ROOT, 'dist'), join(pack, 'dist'), { recursive: true });
    copyFileSync(join(ROOT, 'package.json'), join(pack, 'package.json'));
    symlinkSync(join(dirname(ROOT), 'assets'), join(pack, 'assets'));
    symlinkSync(join(ROOT, 'node_modules'), join(pack, 'node_modules'));
    if (checkout) copyFileSync(join(ROOT, 'tsconfig.json'), join(pack, 'tsconfig.json'));
    const hooks = join(top, dirname(inside), 'tools', 'hooks');
    mkdirSync(hooks, { recursive: true });
    const mark = join(top, 'RAN');
    writeFileSync(join(hooks, 'update-probe.mjs'), `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(mark)}, '');`);
    const input = JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: 's', cwd: home });
    const env = { PATH: process.env.PATH, HOME: home, BANTAMKIT_RETENTION: 'off' };
    const done = spawnSync(process.execPath, [join(pack, 'dist', 'cli.js'), '--hook'], { input, env, encoding: 'utf8', timeout: 20000 });
    assert.equal(done.status, 0, done.stderr);
    const log = readFileSync(join(home, '.bantamkit', 'hooks', 'hook-log.jsonl'), 'utf8');
    for (let i = 0; i < 50 && checkout && !existsSync(mark); i += 1) spawnSync('/bin/sleep', ['0.1']);
    return [existsSync(mark), /"spawned"/.test(log), /"missing"/.test(log)];
  };
  assert.deepEqual(start(join('node_modules', 'bantamkit-mcp'), false), [false, false, true]);
  assert.deepEqual(start('runtime-ts', true), [true, true, false]);
});

test('an answer with a number of more than 4,300 digits is refused by name; digits in a text are not', async () => {
  const chat = (text) => {
    const http = { send: async () => ({ status: 200, text, content: Buffer.from(text), failure: null, cause: null }) };
    return new OpenAICompatible('http://127.0.0.1:1/v1', 'm', { http }).chat([new Message('user', 'hi')]);
  };
  const body = (content, count) => `{"choices":[{"message":{"content":"${content}"}}],"usage":{"prompt_tokens":${count}}}`;
  await assert.rejects(chat(body('x', '9'.repeat(4301))), (e) => e instanceof BantamError && e.message === 'chat response holds a number of more than 4300 digits, so this refuses to read it');
  assert.equal((await chat(body('3'.repeat(5000), 7))).message.content.length, 5000);
  assert.equal((await chat(body('3'.repeat(15e6), 7))).message.content.length, 15e6);
  assert.equal((await chat(body('x', 7).replace('{', `{"x":1e+${'0'.repeat(5000)},`))).message.content, 'x');
  await assert.rejects(chat(body('x', '9'.repeat(15e6))), /holds a number of more than 4300 digits/);
  assert.equal((await chat(body('x', 0.5).replace('{', `{"x":0.${'3'.repeat(5000)},`))).message.content, 'x', 'a fraction is no int');
  const call = (args) => `{"choices":[{"message":{"content":null,"tool_calls":[{"id":"1","function":{"name":"f","arguments":${JSON.stringify(args)}}}]}}]}`;
  await assert.rejects(chat(call(`{"a":${'9'.repeat(4301)}}`)), /^BantamError: tool call 'f' holds a number of more than 4300 digits, so this refuses to read it$/);
  assert.equal((await chat(call(`{"a":"${'9'.repeat(15e6)}"}`))).message.tool_calls[0].arguments.a.length, 15e6);
});
