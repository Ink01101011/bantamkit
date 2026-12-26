// job66 J66-6: one-shot flags refused together (#139), a missing assets root counted as zero
// files (#140), and `--k`/`--index-budget` parsed exactly as CPython's `int()` (#174).
// Each literal here is the reference's measured answer, so a regression that landed in BOTH
// runtimes (which the `cli` conformance differential cannot see) still reddens this file.
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { packFileCount } from '../dist/mcp/identity.js';
import { pyIntStrict } from '../dist/pyargparse.js';

const OWN_CLI = join(dirname(dirname(fileURLToPath(import.meta.url))), 'dist', 'cli.js');

function withHome(fn) {
  const home = mkdtempSync(join(tmpdir(), 'bk-oneshot-'));
  try {
    return fn(home);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

function runCli(argv, home, env = {}) {
  const base = { ...process.env, HOME: home, USERPROFILE: home };
  delete base.BANTAMKIT_ASSETS;
  delete base.COLUMNS;
  return spawnSync(process.execPath, [OWN_CLI, ...argv], { input: '', cwd: home, encoding: 'utf8', env: { ...base, ...env } });
}

const STACKED = [
  [['--install', 'cursor', '--assets-root'], '--install', '--assets-root'],
  [['--install-hooks', '--remove-hooks', '--yes'], '--remove-hooks', '--install-hooks'],
  [['--mcp-report', '--install', 'cursor'], '--install', '--mcp-report'],
  [['--update', '--hook'], '--update', '--hook'],
  [['--statusline', '--mcp-report', '--assets-root'], '--mcp-report', '--assets-root'],
];

for (const [argv, second, first] of STACKED) {
  test(`#139: ${argv.join(' ')} is a usage error and writes nothing`, () =>
    withHome((home) => {
      const r = runCli(argv, home);
      assert.equal(r.status, 2, r.stderr);
      assert.equal(r.stdout, '');
      assert.ok(r.stderr.startsWith('usage: bantamkit-mcp '), r.stderr);
      assert.ok(r.stderr.endsWith(`bantamkit-mcp: error: argument ${second}: not allowed with argument ${first}\n`), r.stderr);
      assert.deepEqual(readdirSync(home), []);
    }));
}

const MODIFIERS = [
  [['--hook', '--store', 'x'], '--store is not meaningful with --hook'],
  [['--hook', '--start', 'x'], '--start is not meaningful with --hook'],
  [['--hook', '--yes'], '--yes is only meaningful with --install-hooks or --remove-hooks'],
  [['--hook', '--force'], '--force is only meaningful with --install'],
  [['--statusline', '--force'], '--force is only meaningful with --install'],
  [['--install-hooks', '--force'], '--force is only meaningful with --install'],
  [['--install', 'cursor', '--yes'], '--yes is only meaningful with --install-hooks or --remove-hooks'],
];

for (const [argv, sentence] of MODIFIERS) {
  test(`#139: ${argv.join(' ')} is refused before anything acts`, () =>
    withHome((home) => {
      const r = runCli(argv, home);
      assert.deepEqual([r.status, r.stdout, r.stderr], [1, '', `${sentence}\n`]);
      assert.deepEqual(readdirSync(home), []);
    }));
}

test('#139: the one-shot rule leaves the usage line without a group', () =>
  withHome((home) => {
    const usage = runCli(['-h'], home).stdout.split('\n\n')[0];
    assert.equal(usage.split('|').length - 1, 1, usage);
  }));

test('#140: --assets-root at a missing BANTAMKIT_ASSETS prints the path and 0 files, exit 0', () =>
  withHome((home) => {
    const missing = join(home, 'nope');
    const r = runCli(['--assets-root'], home, { BANTAMKIT_ASSETS: missing });
    assert.deepEqual([r.status, r.stdout, r.stderr], [0, `${missing}\n0 files\n`, '']);
  }));

test('#140: packFileCount mirrors rglob — a missing root, a file root and an unlistable directory count nothing', () =>
  withHome((home) => {
    writeFileSync(join(home, 'file'), 'x');
    mkdirSync(join(home, 'pack', 'locked'), { recursive: true });
    writeFileSync(join(home, 'pack', 'a'), 'a');
    writeFileSync(join(home, 'pack', 'locked', 'b'), 'b');
    assert.equal(packFileCount(join(home, 'nope')), 0);
    assert.equal(packFileCount(join(home, 'file')), 0);
    if (process.platform !== 'win32' && process.getuid?.() !== 0) {
      chmodSync(join(home, 'pack', 'locked'), 0o000);
      try {
        assert.equal(packFileCount(join(home, 'pack')), 1);
      } finally {
        chmodSync(join(home, 'pack', 'locked'), 0o755);
      }
    }
  }));

// CPython 3.12's answers, measured with `int(text)`.
const ACCEPTED = [['٣', 3], [' ٣ ', 3], ['٣_٣', 33], ['1٣', 13], ['𝟑', 3], ['𝟘𝟙', 1], [' 7　', 7], ['\x853', 3], ['١٢', 12], ['๓', 3], ['-0', 0], ['+٣', 3], ['007', 7], ['1'.repeat(4300).slice(0, 15), 111111111111111]];
const REFUSED = ['﻿3', '3\x1c', '_1', '1_', '1__0', '+_1', '²', 'Ⅳ', '1 2', '', '  ', '1.0', '0x10', '1'.repeat(4301)];

test('#174: pyIntStrict accepts what CPython int() accepts', () => {
  for (const [text, value] of ACCEPTED) assert.equal(Object.is(pyIntStrict(text), value), true, JSON.stringify(text));
  assert.doesNotThrow(() => pyIntStrict('1'.repeat(4300)));
});

test('#174: pyIntStrict refuses what CPython int() refuses', () => {
  for (const text of REFUSED) assert.throws(() => pyIntStrict(text), TypeError, JSON.stringify(text));
});

test('#174: --k with an Arabic-Indic digit is parsed, not refused', () =>
  withHome((home) => {
    const r = runCli(['--k', '٣', '--assets-root'], home);
    assert.equal(r.status, 0, r.stderr);
  }));

// #316 J103-AY (J103-AR m2, F21 D3): a build with no package.json above it. Node runs one; the
// CLI died at `version()` with an uncaught ENOENT and Node's stack. `--install` needs no version
// outside an npx cache and writes this build (`checkout`, as the reference answers a tree no
// installer lists); what needs one refuses in one sentence, exit 1, with no stack.
test('a build with no package.json above it installs, and refuses in one sentence where it needs a version', () => {
  withHome((home) => {
    const build = realpathSync(mkdtempSync(join(tmpdir(), 'bk-unowned-')));
    try {
      cpSync(dirname(OWN_CLI), join(build, 'dist'), { recursive: true });
      symlinkSync(join(dirname(dirname(OWN_CLI)), 'node_modules'), join(build, 'node_modules'), 'junction');
      const cli = join(build, 'dist', 'cli.js');
      const run = (argv) =>
        spawnSync(process.execPath, [cli, ...argv], {
          cwd: home,
          env: { ...process.env, HOME: home, USERPROFILE: home },
          encoding: 'utf8',
          input: '',
          timeout: 60_000,
        });
      const installed = run(['--install', 'cursor']);
      assert.equal(installed.status, 0, installed.stderr);
      const entry = JSON.parse(readFileSync(join(home, '.cursor', 'mcp.json'), 'utf8')).mcpServers.bantamkit;
      assert.deepEqual(entry, { command: process.execPath, args: [cli] });
      const served = run([]);
      assert.equal(served.status, 1);
      assert.equal(served.stdout, '');
      assert.equal(
        served.stderr,
        `bantamkit-mcp cannot tell its own version: there is no package.json at ${join(build, 'package.json')}, ` +
          'which every install and checkout of this package has\n',
      );
      assert.ok(existsSync(cli));
    } finally {
      rmSync(build, { recursive: true, force: true });
    }
  });
});

// #316 J105-PT43: `bantamkit-mcp --hook | true`. WAS: exit 1 and a stack, from an `error` event
// nobody listened to. A hook must not fail the host's turn: a line in the hook log, and exit 0.
test('--hook exits 0 when the host closed the pipe before the answer was written', async () => {
  const home = mkdtempSync(join(tmpdir(), 'bk-closed-pipe-'));
  try {
    const child = spawn(process.execPath, [OWN_CLI, '--hook'], {
      cwd: home,
      env: { ...process.env, HOME: home, USERPROFILE: home, BANTAMKIT_MEMORY_DIR: '' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (d) => (stderr += d));
    const closed = new Promise((resolve) => child.on('close', resolve));
    await new Promise((resolve) => child.stdout.once('close', resolve).destroy());
    child.stdin.end(JSON.stringify({ hook_event_name: 'SessionStart', cwd: home }));
    assert.equal(await closed, 0, stderr);
    assert.equal(stderr, '');
    assert.match(readFileSync(join(home, '.bantamkit', 'hooks', 'hook-log.jsonl'), 'utf8'), /"event":"error".*EPIPE/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

// #316 J105-PT45: `bantamkit-mcp --statusline | true`, and the other flags that print and leave.
// WAS: exit 1 and a stack.
test('a printing flag exits 0 in silence when the reader closed the pipe', async () => {
  const home = mkdtempSync(join(tmpdir(), 'bk-closed-pipe-'));
  try {
    for (const flag of ['--statusline', '-h', '--assets-root', '--mcp-report']) {
      const child = spawn(process.execPath, [OWN_CLI, flag], {
        cwd: home,
        env: { ...process.env, HOME: home, USERPROFILE: home, BANTAMKIT_MEMORY_DIR: '' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stderr = '';
      child.stderr.on('data', (d) => (stderr += d));
      const closed = new Promise((resolve) => child.on('close', resolve));
      child.stdout.destroy();
      assert.equal(await closed, 0, `${flag}: ${stderr}`);
      assert.equal(stderr, '', flag);
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
