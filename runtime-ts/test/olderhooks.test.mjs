/**
 * The sentence for hook commands an older Python install recorded (`updatesignal.olderHooks`), and
 * the three places that say it. Mirrors the last tests of `runtime-py/tests/test_module_path.py`.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { runUpdate } from '../dist/selfupdate.js';
import { olderHooks, olderHooksCondition } from '../dist/updatesignal.js';

const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url));

function bed(...commands) {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'bk-older-')));
  mkdirSync(join(home, '.claude'));
  const file = join(home, '.claude', 'settings.json');
  const blocks = commands.map((command) => ({ hooks: [{ type: 'command', command }] }));
  writeFileSync(file, JSON.stringify({ hooks: { Stop: blocks } }));
  return { home, file };
}

const OLD = "'/a b/python' -m bantamkit.mcpserver --hook";

test('the sentence counts the commands, names the file and the interpreter they run', () => {
  const { home, file } = bed(OLD, 'x --hook', OLD);
  const said = `${file} holds hook commands an older bantamkit wrote (2): run \`'/a b/python' -E -P -m bantamkit.mcpserver --install-hooks\` in a terminal to replace them.`;
  assert.equal(olderHooks(home), said);
  assert.deepEqual(olderHooksCondition(home), { key: 'hooks-older', sentence: said });
});

test('every other command, and a file of another shape, has no sentence', () => {
  const { home, file } = bed('/p -P -m bantamkit.mcpserver --hook', '/p -m bantamkit.mcpserver --hook-x', '/bin/bantamkit-mcp --hook', '/n /cli.js --hook');
  assert.equal(olderHooks(home), null);
  for (const text of ['', '[]', '{', '{"hooks": 3}', '{"hooks": {"Stop": [{"hooks": 1}, 2, {"hooks": [null, {"command": 1}]}]}}']) {
    writeFileSync(file, text);
    assert.equal(olderHooks(home), null, text);
  }
  assert.equal(olderHooks(join(home, 'none')), null);
});

test('SessionStart says it, and --install-hooks replaces them', () => {
  const { home, file } = bed(OLD, 'x --hook');
  const env = { ...process.env, HOME: home, USERPROFILE: home, BANTAMKIT_UPDATE_CHECK: 'off' };
  const input = JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: 's' });
  const start = () => spawnSync(process.execPath, [CLI, '--hook'], { cwd: home, env, input, encoding: 'utf8' }).stdout;
  assert.ok(JSON.parse(start()).hookSpecificOutput.additionalContext.includes(`[bantamkit] ${olderHooks(home)}`));
  assert.equal(spawnSync(process.execPath, [CLI, '--install-hooks', '--yes'], { cwd: home, env }).status, 0);
  const text = readFileSync(file, 'utf8');
  assert.equal(text.includes('-m bantamkit.mcpserver'), false);
  assert.ok(text.includes('x --hook'));
  assert.equal(start().includes('older bantamkit'), false);
});

test('--update says it after its report', async () => {
  const { home } = bed(OLD);
  const held = [process.env.HOME, process.env.USERPROFILE];
  const said = [];
  try {
    process.env.HOME = process.env.USERPROFILE = home;
    const code = await runUpdate((t) => said.push(t), (t) => said.push(t), '1.0.0', home, {
      install: () => ({ shape: 'registry', source: null }),
      fetch: () => '{"version": "1.0.0"}',
      environment: { root: home, global: false },
    });
    assert.equal(code, 0, said.join(''));
    assert.equal(said.at(-1), `${olderHooks(home)}\n`);
  } finally {
    for (const [i, name] of ['HOME', 'USERPROFILE'].entries()) held[i] === undefined ? delete process.env[name] : (process.env[name] = held[i]);
  }
});
