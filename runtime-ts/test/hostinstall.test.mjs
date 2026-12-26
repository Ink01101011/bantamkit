/**
 * `--install <host>`: the file it writes, and everything it refuses to destroy.
 *
 * The Node half of `runtime-py/tests/test_hostinstall.py`, test for test. Every case points
 * `HOME`/`USERPROFILE` at a scratch directory before the module resolves a path, because this
 * module writes to real configuration files and a test that reached one would edit the
 * machine it was measuring.
 *
 * `os.homedir()` reads the environment on every call on every platform this ships to, so the
 * redirection is total — but it is asserted below rather than assumed, because a test whose
 * isolation is a belief is a test that eventually writes to somebody's Cursor config.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const CMD = '/opt/bantamkit/bin/bantamkit-mcp';

/** Run `body` with HOME pointed at a fresh scratch directory, then put the world back. */
async function withHome(body) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'bk-hostinstall-')));
  const previous = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  process.env.HOME = root;
  process.env.USERPROFILE = root;
  try {
    // The isolation, asserted rather than believed.
    assert.equal(homedir(), root, 'homedir() did not follow HOME; this test would edit a real config');
    const hostinstall = await import('../dist/hostinstall.js');
    await body(hostinstall, root);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(root, { recursive: true, force: true });
  }
}

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const backupsIn = (path) => readdirSync(dirname(path)).filter((n) => n.includes('.backup-'));

test('the key is servers for VS Code and mcpServers for the other three', async () => {
  // A correct server under the wrong key is not an error anywhere: the host reads the key it
  // knows, finds nothing, and says nothing. This is the whole reason the command exists.
  const { configKey } = await import('../dist/hostinstall.js');
  assert.equal(configKey('copilot'), 'servers');
  assert.equal(configKey('cursor'), 'mcpServers');
  assert.equal(configKey('claude-desktop'), 'mcpServers');
});

test('VS Code gets a type field and the others do not', async () => {
  const { entryFor } = await import('../dist/hostinstall.js');
  assert.deepEqual(entryFor('copilot', CMD, []), { type: 'stdio', command: CMD, args: [] });
  assert.deepEqual(entryFor('cursor', CMD, ['-y', 'x']), { command: CMD, args: ['-y', 'x'] });
});

test('a first install creates the file and the directory', async () => {
  await withHome(async (h) => {
    const report = h.install('cursor', CMD, []);
    const path = h.hostConfigPath('cursor');
    assert.deepEqual(readJson(path), { mcpServers: { bantamkit: { command: CMD, args: [] } } });
    assert.match(report, /installed bantamkit into cursor/);
    assert.ok(!report.includes('backup'));
    assert.deepEqual(backupsIn(path), []);
  });
});

test('a second identical install changes nothing and says so', async () => {
  await withHome(async (h) => {
    h.install('cursor', CMD, []);
    const path = h.hostConfigPath('cursor');
    const before = readFileSync(path);
    const report = h.install('cursor', CMD, []);
    assert.ok(report.startsWith('bantamkit is already installed in cursor and matches'));
    assert.deepEqual(readFileSync(path), before);
    assert.deepEqual(backupsIn(path), []);
  });
});

test("someone else's servers and unrelated keys survive", async () => {
  await withHome(async (h) => {
    const path = h.hostConfigPath('cursor');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(
      path,
      JSON.stringify({
        mcpServers: { 'someone-else': { command: 'keep-me', args: ['--important'] } },
        unrelatedTopLevelKey: { keep: 'this too' },
      }),
    );
    h.install('cursor', CMD, []);
    const written = readJson(path);
    assert.deepEqual(written.mcpServers['someone-else'], { command: 'keep-me', args: ['--important'] });
    assert.deepEqual(written.unrelatedTopLevelKey, { keep: 'this too' });
    assert.equal(written.mcpServers.bantamkit.command, CMD);
  });
});

test('a different existing entry is refused and the file is untouched', async () => {
  await withHome(async (h) => {
    h.install('cursor', 'OLD', []);
    const path = h.hostConfigPath('cursor');
    const before = readFileSync(path);
    assert.throws(
      () => h.install('cursor', CMD, []),
      (e) =>
        e instanceof h.InstallError &&
        e.message.includes('"command": "OLD"') &&
        e.message.includes(CMD) &&
        e.message.includes('re-run with --force to replace it'),
    );
    assert.deepEqual(readFileSync(path), before);
  });
});

test('force replaces the entry and leaves a dated backup of what was there', async () => {
  await withHome(async (h) => {
    h.install('cursor', 'OLD', []);
    const path = h.hostConfigPath('cursor');
    const report = h.install('cursor', CMD, [], true);
    assert.equal(readJson(path).mcpServers.bantamkit.command, CMD);
    const backups = backupsIn(path);
    assert.equal(backups.length, 1);
    assert.match(report, /  backup : /);
    // The backup is the file as it WAS, not a copy of what replaced it.
    assert.deepEqual(readJson(join(dirname(path), backups[0])).mcpServers.bantamkit, {
      command: 'OLD',
      args: [],
    });
  });
});

test('a file that is not JSON is refused rather than replaced', async () => {
  // Somebody's configuration, mid-edit. Overwriting destroys the only copy.
  await withHome(async (h) => {
    const path = h.hostConfigPath('cursor');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, '{ "mcpServers": { broken\n');
    const before = readFileSync(path);
    assert.throws(
      () => h.install('cursor', CMD, []),
      (e) => e.message.includes('is not valid JSON, so this refuses to touch it'),
    );
    assert.deepEqual(readFileSync(path), before);
  });
});

test('a JSON file that is not an object is refused', async () => {
  await withHome(async (h) => {
    const path = h.hostConfigPath('cursor');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, '[1, 2, 3]');
    assert.throws(
      () => h.install('cursor', CMD, []),
      (e) => e.message.includes('not an object; refusing to touch it'),
    );
  });
});

test('a servers block that is not an object is refused', async () => {
  await withHome(async (h) => {
    const path = h.hostConfigPath('cursor');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ mcpServers: ['not', 'a', 'dict'] }));
    assert.throws(() => h.install('cursor', CMD, []), (e) => e instanceof h.InstallError);
  });
});

test('an empty file is an empty config, not a parse error', async () => {
  // A zero-byte file is what a host leaves when it has been started and never configured.
  await withHome(async (h) => {
    const path = h.hostConfigPath('cursor');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, '');
    h.install('cursor', CMD, []);
    assert.equal(readJson(path).mcpServers.bantamkit.command, CMD);
  });
});

test('claude is not written by us and has no path', async () => {
  // `~/.claude.json` is the host's file, carrying state that is not MCP configuration.
  await withHome(async (h) => {
    assert.throws(() => h.hostConfigPath('claude'), (e) => e instanceof h.InstallError);
  });
});

test('#118: the written JSON keeps non-ASCII literal', async () => {
  // AMENDED PIN (#118). This test was 'the written JSON escapes non-ASCII so both runtimes
  // write the same bytes' and pinned `\\u0e01` ON PURPOSE: `ensure_ascii` was how the two
  // runtimes stayed byte-identical. #118 (the repo owner's issue against the released
  // contract) rules that an install leaves the user's text as they wrote it, so both runtimes
  // now write `ensure_ascii=False` bytes and the parity moved to `install-host-text` in the
  // install suite.
  await withHome(async (h) => {
    h.install('cursor', '/opt/ก/bantamkit-mcp', []);
    const raw = readFileSync(h.hostConfigPath('cursor'), 'utf8');
    assert.ok(raw.includes('ก'));
    assert.ok(!raw.includes('\\u0e01'));
  });
});

// --- J51-4: the recorded command is an absolute node and an absolute cli.js --------------------
//
// CHANGED EXPECTATION. Until job51 this block pinned `thisCommand()` to `npx -y bantamkit-mcp`.
// Measured on npm 11.6.2 with a WARM cache and the network cut, that command hangs silently past
// 45 s with zero bytes on stdout, pinned or not; a kept install launched as
// `<abs node> <abs dist/cli.js>` answered in 0.11 s under a GUI-shaped PATH. The user ruled for
// the kept install, so the pin moved with the ruling rather than being deleted.

const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const OWN_CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url));

/** The kept prefix, spelled as a LITERAL here so the exported one is checked against something. */
const keptPrefixIn = (home) => join(home, '.bantamkit', 'mcp');
const keptCliIn = (home) => join(keptPrefixIn(home), 'node_modules', 'bantamkit-mcp', 'dist', 'cli.js');

/** What `npm install --prefix` leaves behind, as far as this module reads it. */
function seedKept(home, version) {
  const cli = keptCliIn(home);
  mkdirSync(dirname(cli), { recursive: true });
  writeFileSync(join(dirname(dirname(cli)), 'package.json'), JSON.stringify({ name: 'bantamkit-mcp', version }));
  writeFileSync(cli, '');
  return cli;
}

/** An installer double: records every argv it is handed and answers with `effect(argv)`. */
function recorder(effect) {
  const calls = [];
  const fn = (argv) => {
    calls.push([...argv]);
    return effect(argv);
  };
  fn.calls = calls;
  return fn;
}

const mustNotInstall = recorder(() => {
  throw new Error('the installer ran on a branch that must stay offline');
});

test('the kept prefix is exported once and lives at <home>/.bantamkit/mcp', async () => {
  await withHome(async (h, root) => {
    assert.equal(h.keptPrefix(), keptPrefixIn(root));
    assert.equal(h.keptCli(), keptCliIn(root));
  });
});

test('ephemeral with no kept install: npm runs once into the kept prefix, then the entry names it', async () => {
  await withHome(async (h, root) => {
    const path = h.hostConfigPath('cursor');
    const installer = recorder(() => {
      // The config is not touched before the kept install exists.
      assert.ok(!existsSync(path), 'a host config was written before the kept install was made');
      seedKept(root, VERSION);
      return [0, 'added 95 packages'];
    });
    h.installSelf('cursor', false, { shape: () => 'ephemeral', installer });
    assert.deepEqual(installer.calls, [
      ['npm', 'install', '--prefix', keptPrefixIn(root), `bantamkit-mcp@${VERSION}`],
    ]);
    assert.deepEqual(readJson(path).mcpServers.bantamkit, { command: process.execPath, args: [keptCliIn(root)] });
  });
});

test('ephemeral with a kept install at this version: npm never runs, same entry', async () => {
  // A second `--install` for another host must work with no network at all.
  await withHome(async (h, root) => {
    seedKept(root, VERSION);
    h.installSelf('copilot', false, { shape: () => 'ephemeral', installer: mustNotInstall });
    assert.deepEqual(readJson(h.hostConfigPath('copilot')).servers.bantamkit, {
      type: 'stdio',
      command: process.execPath,
      args: [keptCliIn(root)],
    });
    assert.deepEqual(mustNotInstall.calls, []);
  });
});

test('ephemeral with a kept install at an OLDER version: npm runs', async () => {
  await withHome(async (h, root) => {
    seedKept(root, '0.0.1');
    const installer = recorder(() => {
      seedKept(root, VERSION);
      return [0, ''];
    });
    h.installSelf('cursor', false, { shape: () => 'ephemeral', installer });
    assert.equal(installer.calls.length, 1);
    assert.equal(installer.calls[0].at(-1), `bantamkit-mcp@${VERSION}`);
    assert.deepEqual(readJson(h.hostConfigPath('cursor')).mcpServers.bantamkit.args, [keptCliIn(root)]);
  });
});

// J51-9a (review F1). `--install` from a stale npx cache must never move a NEWER kept install
// back: the operator ran `--update` to a later release, and every host already launches that
// kept install. The pair is mixed-digit on purpose — as strings `'0.10.0' < '0.9.0'`, so an
// equality check and a string comparison both run npm here, and only a numeric order passes.
test('ephemeral with a kept install at a NEWER version: npm never runs, the kept install is recorded', async () => {
  await withHome(async (h, root) => {
    seedKept(root, '0.10.0');
    const installer = recorder(() => {
      seedKept(root, '0.9.0');
      return [0, ''];
    });
    h.installSelf('cursor', false, { shape: () => 'ephemeral', installer, version: '0.9.0' });
    assert.deepEqual(installer.calls, [], 'npm ran and would have downgraded the kept install');
    assert.deepEqual(readJson(h.hostConfigPath('cursor')).mcpServers.bantamkit, {
      command: process.execPath,
      args: [keptCliIn(root)],
    });
    assert.equal(readJson(join(dirname(dirname(keptCliIn(root))), 'package.json')).version, '0.10.0');
  });
});

test('ephemeral with a kept install whose version is not dotted numbers: kept, never replaced, no stack trace', async () => {
  // `compareVersions` is total: a non-numeric component sorts after every number in its
  // position, so a version this module cannot read as numbers ranks ABOVE the running one.
  // The kept install is left alone rather than overwritten with something that may be older.
  await withHome(async (h, root) => {
    seedKept(root, 'not-a-version');
    const installer = recorder(() => [0, '']);
    const { command, args } = h.thisCommand({ shape: () => 'ephemeral', installer, version: '0.9.0' });
    assert.deepEqual(installer.calls, []);
    assert.deepEqual({ command, args }, { command: process.execPath, args: [keptCliIn(root)] });
  });
});

test('ephemeral with a kept install at a NEWER version but no cli.js: npm runs, as with no kept install', async () => {
  await withHome(async (h, root) => {
    rmSync(seedKept(root, '0.10.0'));
    const installer = recorder(() => {
      seedKept(root, '0.9.0');
      return [0, ''];
    });
    h.installSelf('cursor', false, { shape: () => 'ephemeral', installer, version: '0.9.0' });
    assert.deepEqual(installer.calls, [['npm', 'install', '--prefix', keptPrefixIn(root), 'bantamkit-mcp@0.9.0']]);
  });
});

test('ephemeral with a kept install reporting a BLANK version: npm runs, as with no readable version', async () => {
  await withHome(async (h, root) => {
    seedKept(root, '   ');
    const installer = recorder(() => {
      seedKept(root, '0.9.0');
      return [0, ''];
    });
    h.installSelf('cursor', false, { shape: () => 'ephemeral', installer, version: '0.9.0' });
    assert.equal(installer.calls.length, 1);
  });
});

test('npm failing is a refusal naming prefix, command and exit; the config is byte-unchanged', async () => {
  await withHome(async (h, root) => {
    const path = h.hostConfigPath('cursor');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ mcpServers: { 'someone-else': { command: 'keep-me', args: [] } } }));
    const before = readFileSync(path);
    const installer = recorder(() => [1, 'npm http fetch GET\nnpm error code ETIMEDOUT\n']);
    assert.throws(
      () => h.installSelf('cursor', false, { shape: () => 'ephemeral', installer }),
      (e) =>
        e instanceof h.InstallError &&
        e.message.includes(keptPrefixIn(root)) &&
        e.message.includes(`npm install --prefix ${keptPrefixIn(root)} bantamkit-mcp@${VERSION}`) &&
        e.message.includes('exited 1') &&
        e.message.includes('npm error code ETIMEDOUT') &&
        !e.message.includes('npm http fetch GET'),
    );
    assert.deepEqual(readFileSync(path), before);
    assert.deepEqual(backupsIn(path), []);
  });
});

test('npm exiting 0 without leaving the cli.js is the same refusal, not a half-install', async () => {
  await withHome(async (h, root) => {
    const installer = recorder(() => [0, 'up to date']);
    assert.throws(
      () => h.installSelf('cursor', false, { shape: () => 'ephemeral', installer }),
      (e) => e instanceof h.InstallError && e.message.includes(keptCliIn(root)) && e.message.includes('exited 0'),
    );
    assert.ok(!existsSync(h.hostConfigPath('cursor')));
  });
});

for (const shape of ['registry', 'local-file', 'linked', 'checkout']) {
  test(`a ${shape} install is already kept: npm never runs, the entry is this process's own cli.js`, async () => {
    await withHome(async (h) => {
      h.installSelf('cursor', false, { shape: () => shape, installer: mustNotInstall });
      assert.deepEqual(readJson(h.hostConfigPath('cursor')).mcpServers.bantamkit, {
        command: process.execPath,
        args: [OWN_CLI],
      });
      assert.deepEqual(mustNotInstall.calls, []);
    });
  });
}

test('the default shape is currentInstall()’s, and this tree is a checkout', async () => {
  await withHome(async (h) => {
    h.installSelf('cursor', false, { installer: mustNotInstall });
    assert.deepEqual(readJson(h.hostConfigPath('cursor')).mcpServers.bantamkit, {
      command: process.execPath,
      args: [OWN_CLI],
    });
    assert.ok(existsSync(OWN_CLI));
  });
});

test('an install shape that cannot be derived inside an npx cache is a refusal, not a guessed command', async () => {
  const { Undetermined } = await import('../dist/mcp/identity.js');
  await withHome(async (h) => {
    const shape = () => {
      throw new Undetermined('this install records its origin as git+https://example/x', true);
    };
    assert.throws(
      () => h.installSelf('cursor', false, { shape, installer: mustNotInstall }),
      (e) => e instanceof h.InstallError && e.message.includes('git+https://example/x'),
    );
    assert.ok(!existsSync(h.hostConfigPath('cursor')));
  });
});

// #316 J103-AY (J103-AR (3e)): outside an npx cache the command is this build's own `cli.js`,
// which needs no origin, so the entry is written as the reference writes it from a git install.
test('an install shape that cannot be derived outside an npx cache still writes this build', async () => {
  const { Undetermined } = await import('../dist/mcp/identity.js');
  await withHome(async (h) => {
    const shape = () => {
      throw new Undetermined('this install records its origin as git+https://example/x');
    };
    h.installSelf('cursor', false, { shape, installer: mustNotInstall });
    assert.deepEqual(readJson(h.hostConfigPath('cursor')).mcpServers.bantamkit, {
      command: process.execPath,
      args: [OWN_CLI],
    });
  });
});

test('the claude arm hands `claude mcp add` the same absolute pair', { skip: process.platform === 'win32' }, async () => {
  const { chmodSync } = await import('node:fs');
  await withHome(async (h, root) => {
    const bin = join(root, 'bin');
    mkdirSync(bin, { recursive: true });
    const seen = join(root, 'argv.txt');
    writeFileSync(join(bin, 'claude'), `#!/bin/sh\nfor a in "$@"; do printf '%s\\n' "$a"; done > '${seen}'\nexit 0\n`);
    chmodSync(join(bin, 'claude'), 0o755);
    const previousPath = process.env.PATH;
    process.env.PATH = `${bin}:${previousPath}`;
    try {
      const installer = recorder(() => {
        seedKept(root, VERSION);
        return [0, ''];
      });
      h.installSelf('claude', false, { shape: () => 'ephemeral', installer });
      assert.deepEqual(readFileSync(seen, 'utf8').split('\n').slice(0, -1), [
        'mcp', 'add', 'bantamkit', '-s', 'user', '--', process.execPath, keptCliIn(root),
      ]);
    } finally {
      process.env.PATH = previousPath;
    }
  });
});

test('--install on the real CLI records the absolute node and this tree’s cli.js, never npx', () => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'bk-hostinstall-cli-')));
  try {
    const r = spawnSync(process.execPath, [OWN_CLI, '--install', 'cursor'], {
      input: '',
      encoding: 'utf8',
      env: { ...process.env, HOME: root, USERPROFILE: root },
    });
    assert.equal(r.status, 0, r.stderr);
    const entry = readJson(join(root, '.cursor', 'mcp.json')).mcpServers.bantamkit;
    assert.deepEqual(entry, { command: process.execPath, args: [OWN_CLI] });
    assert.ok(isAbsolute(entry.command) && isAbsolute(entry.args[0]));
    assert.ok(r.stdout.includes(`  command: ${process.execPath} ${OWN_CLI}`), r.stdout);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// --- the five things review found that no test could see ------------------------------------

for (const [payload, name] of [
  ['"hello"', 'str'],
  ['5', 'int'],
  ['5.5', 'float'],
  ['true', 'bool'],
  ['null', 'NoneType'],
]) {
  test(`the refusal names CPython's type for JSON ${payload}`, async () => {
    // `[1, 2, 3]` was the only input the first pair of tests used, and it was the wrong one:
    // `list` is the ONE type name the two languages spell the same, so a port answering
    // `string`, `number` and `boolean` passed both suites. Review measured it.
    await withHome(async (h) => {
      const path = h.hostConfigPath('cursor');
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, payload);
      assert.throws(
        () => h.install('cursor', CMD, []),
        (e) => e.message.includes(`holds ${name}, not an object`),
      );
    });
  });
}

test('a null entry is present and is not replaced without force', async () => {
  // `"bantamkit": null` is an ENTRY. The reference used `.get() is not None` at first and
  // rewrote the file where this side refused — one config, two outcomes.
  await withHome(async (h) => {
    const path = h.hostConfigPath('cursor');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ mcpServers: { bantamkit: null } }));
    const before = readFileSync(path);
    assert.throws(
      () => h.install('cursor', CMD, []),
      (e) => e.message.includes('current : null'),
    );
    assert.deepEqual(readFileSync(path), before);
    h.install('cursor', CMD, [], true);
    assert.equal(readJson(path).mcpServers.bantamkit.command, CMD);
  });
});

test('the file’s mode survives the replace', { skip: process.platform === 'win32' }, async () => {
  // A host config carries API keys in per-server `env`; 0600 must not come back 0644. The
  // write is a temp file plus a rename and a fresh temp file gets the process umask.
  const { chmodSync, statSync } = await import('node:fs');
  await withHome(async (h) => {
    const path = h.hostConfigPath('cursor');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ mcpServers: {} }));
    chmodSync(path, 0o600);
    h.install('cursor', CMD, []);
    assert.equal(statSync(path).mode & 0o777, 0o600);
  });
});

test('the claude arm prints a command someone can re-run', { skip: process.platform === 'win32' }, async () => {
  // Nothing tested this arm at all, because it shells out. A stub on PATH is enough to pin
  // what it prints — and the reference printed `mcp add bantamkit ...` without the verb.
  const { chmodSync } = await import('node:fs');
  await withHome(async (h, root) => {
    const bin = join(root, 'bin');
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, 'claude'), '#!/bin/sh\nexit 0\n');
    chmodSync(join(bin, 'claude'), 0o755);
    const previousPath = process.env.PATH;
    process.env.PATH = `${bin}:${previousPath}`;
    try {
      const report = h.install('claude', CMD, ['--flag']);
      assert.equal(
        report.split('\n')[1],
        `  ran    : claude mcp add bantamkit -s user -- ${CMD} --flag`,
      );
    } finally {
      process.env.PATH = previousPath;
    }
  });
});

test('the claude arm reports the host’s own failure', { skip: process.platform === 'win32' }, async () => {
  const { chmodSync } = await import('node:fs');
  await withHome(async (h, root) => {
    const bin = join(root, 'bin');
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, 'claude'), "#!/bin/sh\necho 'no such scope' >&2\nexit 3\n");
    chmodSync(join(bin, 'claude'), 0o755);
    const previousPath = process.env.PATH;
    process.env.PATH = `${bin}:${previousPath}`;
    try {
      assert.throws(
        () => h.install('claude', CMD, []),
        (e) => e.message.includes('`claude mcp add` failed (exit 3)') && e.message.includes('no such scope'),
      );
    } finally {
      process.env.PATH = previousPath;
    }
  });
});

// --- the Windows arm, which is the only code on this branch that was never run -------------
//
// `installViaClaudeCli` passes `shell: true` on win32 because an npm-installed `claude` is a
// `claude.cmd` shim and `spawnSync` cannot launch a batch file without one — it returns
// ENOENT, which this module would report as "not on PATH", the one message guaranteed to send
// someone looking in the wrong place.
//
// That whole paragraph was REASONED, not measured: it was written on a Mac. The two tests
// above that exercise the arm are skipped on win32 because their stub is a `#!/bin/sh` script,
// so a Windows CI run would have skipped exactly the thing in question and reported green.
// These two are the mirror image — they run ONLY on Windows, against a real `.cmd`.

const winOnly = { skip: process.platform !== 'win32' };

test('a claude.cmd shim is launched rather than reported as missing', winOnly, async () => {
  await withHome(async (h, root) => {
    const bin = join(root, 'bin');
    mkdirSync(bin, { recursive: true });
    // `@echo off` so the shim's own echo does not become the output under test.
    writeFileSync(join(bin, 'claude.cmd'), '@echo off\r\nexit /b 0\r\n');
    const previousPath = process.env.PATH;
    process.env.PATH = `${bin};${previousPath}`;
    try {
      const report = h.install('claude', CMD, ['--flag']);
      assert.equal(
        report.split('\n')[1],
        `  ran    : claude mcp add bantamkit -s user -- ${CMD} --flag`,
      );
    } finally {
      process.env.PATH = previousPath;
    }
  });
});

test('a path with a space survives the shell on Windows', winOnly, async () => {
  // The quoting is the half most likely to be wrong: `cmd.exe` scans `"` to toggle its own
  // quoting state while the child parses argv by C-runtime rules, and those are two different
  // sets of rules. `C:\Program Files\...` is the normal case on Windows, not an edge one, so
  // if the escaping is wrong this is where it shows.
  await withHome(async (h, root) => {
    const bin = join(root, 'bin');
    mkdirSync(bin, { recursive: true });
    // The shim writes its own arguments out, so the assertion is about what ARRIVED, not just
    // about the exit code — a shell that mangled the quoting would still exit 0.
    writeFileSync(join(bin, 'claude.cmd'), `@echo off\r\necho %* > "${join(root, 'seen.txt')}"\r\nexit /b 0\r\n`);
    const previousPath = process.env.PATH;
    process.env.PATH = `${bin};${previousPath}`;
    const spaced = 'C:\\Program Files\\bantamkit\\bantamkit-mcp.exe';
    try {
      h.install('claude', spaced, []);
      const seen = readFileSync(join(root, 'seen.txt'), 'utf8');
      assert.ok(
        seen.includes(spaced),
        `the shim received ${JSON.stringify(seen)}, which does not contain the spaced path`,
      );
    } finally {
      process.env.PATH = previousPath;
    }
  });
});

// ------------------------------------------------------------------- J54-3 (2026-09-18)
//
// THE INSTALL PATH IS A `.bantamkit` CREATOR TOO, and it skipped the one call that decides
// whether such a directory gets its self-ignoring `.gitignore`. `--install` from an `npx`
// cache runs `npm install --prefix <home>/.bantamkit/mcp`, and npm creates that whole path
// itself (measured, npm 11.6.2 — see `thisCommand`'s docstring). Measured on the machine
// this was found on: `~/.bantamkit` held 28 MB of install tree and the whole memory store,
// with no `.gitignore` — every byte of it untracked in a `$HOME` that is a git repository.
//
// The rule is unchanged (user ruling #2): only the `.bantamkit` THIS call brings into
// existence is ignored. A kept install that is already there, or a `~/.bantamkit` that
// predates this run, is left exactly as it is.

const GITIGNORE_TEXT =
  '# Created by bantamkit: this directory is local state. Delete this file to commit it.\n*\n';

test('J54-3: a kept install npm creates gets ~/.bantamkit/.gitignore', async () => {
  await withHome(async (h, root) => {
    assert.equal(existsSync(join(root, '.bantamkit')), false, 'the fake HOME already had one');
    // The installer double stands in for npm exactly where npm stands: it is what brings
    // `<home>/.bantamkit/mcp/...` — and therefore `<home>/.bantamkit` — into existence.
    const installer = recorder(() => {
      seedKept(root, VERSION);
      return [0, 'added 95 packages'];
    });
    h.installSelf('cursor', false, { shape: () => 'ephemeral', installer });

    const gitignore = join(root, '.bantamkit', '.gitignore');
    assert.equal(existsSync(gitignore), true, 'the installer created ~/.bantamkit and nothing ignored it');
    assert.equal(readFileSync(gitignore, 'utf8'), GITIGNORE_TEXT);
  });
});

test('J54-3: a ~/.bantamkit that predates the install never gets one (ruling #2)', async () => {
  await withHome(async (h, root) => {
    mkdirSync(join(root, '.bantamkit'), { recursive: true });
    const installer = recorder(() => {
      seedKept(root, VERSION);
      return [0, ''];
    });
    h.installSelf('cursor', false, { shape: () => 'ephemeral', installer });

    assert.equal(installer.calls.length, 1, 'npm did not run, so this proves nothing');
    assert.equal(existsSync(join(root, '.bantamkit', '.gitignore')), false);
  });
});

test('J54-3: a second --install writes no ignore file, and a deleted one stays deleted', async () => {
  await withHome(async (h, root) => {
    const installer = recorder(() => {
      seedKept(root, VERSION);
      return [0, ''];
    });
    h.installSelf('cursor', false, { shape: () => 'ephemeral', installer });
    const gitignore = join(root, '.bantamkit', '.gitignore');
    assert.equal(existsSync(gitignore), true);

    // Second run: the kept install is current, so npm never runs and nothing is created.
    rmSync(gitignore);
    h.installSelf('copilot', false, { shape: () => 'ephemeral', installer: mustNotInstall });
    assert.deepEqual(mustNotInstall.calls, []);
    assert.equal(existsSync(gitignore), false, 'the ignore file came back after the operator deleted it');
  });
});

test('J54-3: a failed install that made no directory writes no ignore file', async () => {
  await withHome(async (h, root) => {
    const installer = recorder(() => [1, 'npm ERR! code E404']);
    assert.throws(() => h.installSelf('cursor', false, { shape: () => 'ephemeral', installer }));
    // The helper never creates the directory itself, so there is nothing to ignore and
    // nothing is written -- not even an orphan `.gitignore` in a `.bantamkit` nobody made.
    assert.equal(existsSync(join(root, '.bantamkit')), false);
    assert.equal(existsSync(join(root, '.bantamkit', '.gitignore')), false);
  });
});

test('J54-3: a FAILED install that npm left a ~/.bantamkit behind still ignores it', () => {
  // MEASURED, not assumed (2026-09-18, npm 11.6.2, `npm_config_offline=true` against an empty
  // cache): `npm install --prefix <home>/.bantamkit/mcp bantamkit-mcp@0.34.2` exits 1 AND
  // leaves `<home>/.bantamkit/mcp` on disk. So the ignore decision is taken on what npm did,
  // not on whether it succeeded -- otherwise the one case that leaves junk behind is the one
  // case that leaves it visible to git.
  return withHome(async (h, root) => {
    const installer = recorder(() => {
      mkdirSync(join(root, '.bantamkit', 'mcp'), { recursive: true });
      return [1, 'npm ERR! code ENOTCACHED'];
    });
    assert.throws(() => h.installSelf('cursor', false, { shape: () => 'ephemeral', installer }));
    const gitignore = join(root, '.bantamkit', '.gitignore');
    assert.equal(existsSync(gitignore), true, 'npm left a ~/.bantamkit and nothing ignored it');
    assert.equal(readFileSync(gitignore, 'utf8'), GITIGNORE_TEXT);
  });
});

// ------------------------------------------------------------ job65: #118, #136, #138

const symlinksNeedAPrivilegeOnWindows = { skip: process.platform === 'win32' };

test('#118: foreign numbers and key order survive the write', async () => {
  await withHome(async (h) => {
    const path = h.hostConfigPath('cursor');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(
      path,
      '{"zzz": 1, "mcpServers": {"other": {"port": 12345678901234567890, "ratio": 1.0, "e": 1e5}}, "9": "int-like key"}\n',
      'utf8',
    );

    h.install('cursor', CMD, []);

    const text = readFileSync(path, 'utf8');
    assert.ok(text.includes('"port": 12345678901234567890'), text);
    assert.ok(text.includes('"ratio": 1.0'), text);
    assert.ok(text.includes('"e": 100000.0'), text);
    // Read off the TEXT: `Object.keys(JSON.parse(...))` would put the integer-like key first
    // itself, which is the very reordering this test is here to rule out.
    assert.deepEqual([...text.matchAll(/^ {2}"([^"]+)":/gm)].map((m) => m[1]), ['zzz', 'mcpServers', '9']);
    assert.equal(JSON.parse(text).mcpServers.bantamkit.command, CMD);
  });
});

for (const [literal, spelled] of [
  ['1e400', 'Infinity'],
  ['-1e400', '-Infinity'],
  ['NaN', 'NaN'],
  ['Infinity', 'Infinity'],
]) {
  test(`#118: a number JSON cannot carry (${literal}) is refused and the file is untouched`, async () => {
    await withHome(async (h) => {
      const path = h.hostConfigPath('cursor');
      mkdirSync(dirname(path), { recursive: true });
      const before = Buffer.from(`{"mcpServers": {"other": {"command": "x", "huge": ${literal}}}}\n`);
      writeFileSync(path, before);

      assert.throws(
        () => h.install('cursor', CMD, []),
        (e) =>
          e instanceof h.InstallError &&
          e.message === `${path} has a number at mcpServers.other.huge that JSON cannot carry (${spelled}); refusing to touch it`,
      );
      assert.deepEqual(readFileSync(path), before);
      assert.deepEqual(backupsIn(path), []);
    });
  });
}

test('#118: a non-finite number inside a list is named by index', async () => {
  await withHome(async (h) => {
    const path = h.hostConfigPath('cursor');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, '{"mcpServers": {}, "list": [0, [1e400]]}\n', 'utf8');
    assert.throws(
      () => h.install('cursor', CMD, []),
      (e) => e.message.includes('has a number at list[1][0] that JSON cannot carry (Infinity)'),
    );
  });
});

test('#118: the parse error names CPython’s message, line and column', async () => {
  await withHome(async (h) => {
    const path = h.hostConfigPath('cursor');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, '{ "mcpServers": { broken\n', 'utf8');
    assert.throws(
      () => h.install('cursor', CMD, []),
      (e) =>
        e.message ===
        `${path} is not valid JSON, so this refuses to touch it: Expecting property name enclosed in double quotes (line 1, column 19)`,
    );
  });
});

// #118, the remainder (J66-7): the host's TEXT survives, not just its values. `»` marks one
// indent unit. The same two templates sit in `runtime-py/tests/test_hostinstall.py` (see the
// comment there for what each of the five escape spellings pins), so a regression landing on
// both sides is red on each.
const HOST_TEXT_SEED =
  '{\n»"mcpServers": {\n»»"other": {\n»»»"command": "x",\n' +
  '»»»"env": {"K": "ไทย 🎉", "E": "\\u0e01", "L": "\\ud800", "B": "\\\\u0e01", ' +
  '"D": "\\u007f", "S": "\\u2028"}\n»»}\n»},\n»"note": "สวัสดี"\n}\n';
const HOST_TEXT_WRITTEN =
  '{\n»"mcpServers": {\n»»"other": {\n»»»"command": "x",\n»»»"env": {\n' +
  '»»»»"K": "ไทย 🎉",\n»»»»"E": "ก",\n»»»»"L": "\\ud800",\n»»»»"B": "\\\\u0e01",\n' +
  '»»»»"D": "\x7f",\n»»»»"S": "\u2028"\n»»»}\n»»},\n' +
  '»»"bantamkit": {\n»»»"command": "/opt/bantamkit/bin/bantamkit-mcp",\n»»»"args": []\n»»}\n' +
  '»},\n»"note": "สวัสดี"\n}\n';

for (const [label, unit] of [
  ['four spaces', '    '],
  ['a tab', '\t'],
  ['two spaces', '  '],
]) {
  test(`#118: the host file keeps its text and its indent (${label})`, async () => {
    await withHome(async (h) => {
      const path = h.hostConfigPath('cursor');
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, HOST_TEXT_SEED.replaceAll('»', unit), 'utf8');

      h.install('cursor', CMD, []);

      assert.equal(readFileSync(path, 'utf8'), HOST_TEXT_WRITTEN.replaceAll('»', unit));
    });
  });
}

test('#118: a file with no indented line is written at two spaces', async () => {
  await withHome(async (h) => {
    const path = h.hostConfigPath('cursor');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, '{"mcpServers": {}}', 'utf8');

    h.install('cursor', CMD, []);

    assert.equal(
      readFileSync(path, 'utf8'),
      `{\n  "mcpServers": {\n    "bantamkit": {\n      "command": "${CMD}",\n      "args": []\n    }\n  }\n}\n`,
    );
  });
});

// #118, review J66-12 B1: a host file whose lines end in a bare CR (classic Mac) keeps its
// indent. The reference reads through universal newlines, so `\r` is a line break there; this
// side splitting on `\n` alone saw one line and wrote two spaces. The same seed and literal sit
// in `runtime-py/tests/test_hostinstall.py`, so a regression on both sides is red on each.
test('#118: a CR-only host file keeps its indent', async () => {
  await withHome(async (h) => {
    const path = h.hostConfigPath('cursor');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, '{\r    "mcpServers": {\r        "other": {"command": "x"}\r    }\r}\r', 'utf8');

    h.install('cursor', CMD, []);

    assert.equal(
      readFileSync(path, 'utf8'),
      '{\n    "mcpServers": {\n        "other": {\n            "command": "x"\n        },\n' +
        `        "bantamkit": {\n            "command": "${CMD}",\n            "args": []\n        }\n    }\n}\n`,
    );
  });
});

test('#136: a symlinked config is written through and stays a link', symlinksNeedAPrivilegeOnWindows, async () => {
  await withHome(async (h, root) => {
    const { symlinkSync, lstatSync } = await import('node:fs');
    const dotfiles = join(root, 'dotfiles');
    mkdirSync(dotfiles);
    const target = join(dotfiles, 'cursor.json');
    const original = Buffer.from('{"mcpServers": {}}\n');
    writeFileSync(target, original);
    const path = h.hostConfigPath('cursor');
    mkdirSync(dirname(path), { recursive: true });
    symlinkSync(target, path);

    const report = h.install('cursor', CMD, []);

    assert.ok(lstatSync(path).isSymbolicLink(), 'the link was replaced by a regular file');
    assert.deepEqual(readJson(target).mcpServers.bantamkit, { command: CMD, args: [] });
    assert.ok(report.includes(`  file   : ${path}`));
    const backups = backupsIn(path);
    assert.equal(backups.length, 1);
    assert.ok(!lstatSync(join(dirname(path), backups[0])).isSymbolicLink());
    assert.deepEqual(readFileSync(join(dirname(path), backups[0])), original);
  });
});

test('#138: a second same-day write never overwrites the earlier backup', async () => {
  await withHome(async (h) => {
    const path = h.hostConfigPath('cursor');
    mkdirSync(dirname(path), { recursive: true });
    const original = Buffer.from('{"mcpServers": {"mine": {"command": "ORIGINAL"}}}\n');
    writeFileSync(path, original);
    const pad = (n) => String(n).padStart(2, '0');
    const now = new Date();
    const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

    const first = h.install('cursor', CMD, []);
    const afterFirst = readFileSync(path);
    const second = h.install('cursor', 'NEW', [], true);

    const names = backupsIn(path).sort();
    assert.deepEqual(names, [`mcp.json.backup-${stamp}`, `mcp.json.backup-${stamp}.1`]);
    assert.deepEqual(readFileSync(join(dirname(path), names[0])), original);
    assert.deepEqual(readFileSync(join(dirname(path), names[1])), afterFirst);
    assert.ok(`${first}\n`.includes(`  backup : ${path}.backup-${stamp}\n`), first);
    assert.ok(second.includes(`  backup : ${path}.backup-${stamp}.1`), second);
  });
});

// ---------------------------------------------------------------------------------------------
// The owner's rulings of 2026-12-10 (#316 G9, J97-L): one answer on both runtimes for each of
// D1-D13 (D14, the OS text inside a refusal, stays each runtime's own). These are the answers
// Node moved to, and the ones it already gave that the Python package moved to.

const seedConfig = (h, bytes) => {
  const path = h.hostConfigPath('cursor');
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
  return path;
};

test('a host file that is not UTF-8 is refused and left as it was (D2, D3)', async () => {
  await withHome(async (h, root) => {
    for (const bytes of [Buffer.from('{"mcpServers": {"o": {"command": "caf\xe9"}}}\n', 'latin1'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('{}', 'utf16le')])]) {
      const path = seedConfig(h, bytes);
      assert.throws(() => h.install('cursor', CMD, []), { message: `${path} is not UTF-8, so this refuses to touch it` });
      assert.deepEqual(readFileSync(path), bytes);
      assert.deepEqual(backupsIn(path), []);
    }
    const settings = h.claudeSettingsPath();
    mkdirSync(dirname(settings), { recursive: true });
    writeFileSync(settings, Buffer.from('{"model": "caf\xe9"}\n', 'latin1'));
    assert.throws(() => h.installHooks({ yes: true }), { message: `${settings} is not UTF-8, so this refuses to touch it` });
    assert.throws(() => h.removeHooks({ yes: true }), { message: `${settings} is not UTF-8, so this refuses to touch it` });
    void root;
  });
});

test('a file holding only a BOM is refused; only shared whitespace makes a file empty (D4, D5)', async () => {
  await withHome(async (h) => {
    let path = seedConfig(h, '﻿');
    assert.throws(() => h.install('cursor', CMD, []), { message: new RegExp(`^${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} is not valid JSON, so this refuses to touch it: Unexpected UTF-8 BOM`) });
    for (const only of ['\x1c', '\u0085']) {
      path = seedConfig(h, only);
      assert.throws(() => h.install('cursor', CMD, []), /is not valid JSON, so this refuses to touch it: Expecting value \(line 1, column 1\)/);
    }
    path = seedConfig(h, '  　\n');
    assert.match(h.install('cursor', CMD, []), /installed bantamkit into cursor/);
  });
});

test('a string holding U+2028 keeps its spaces in a file indented by four (D8)', async () => {
  await withHome(async (h) => {
    const path = seedConfig(h, '{\n    "mcpServers": {\n        "o": {"command": "a\\u2028    b\\u2029  c"}\n    }\n}\n');
    h.install('cursor', CMD, []);
    assert.equal(readJson(path).mcpServers.o.command, 'a     b   c');
  });
});

test('a file nested past 988 levels is refused, and nothing throws past it (D12)', async () => {
  await withHome(async (h) => {
    const nested = (n) => `{"x": ${'['.repeat(n - 1)}${']'.repeat(n - 1)}}`;
    let path = seedConfig(h, nested(988));
    assert.match(h.install('cursor', CMD, [], true), /installed bantamkit into cursor/);
    for (const n of [989, 5000, 100000]) {
      path = seedConfig(h, nested(n));
      assert.throws(() => h.install('cursor', CMD, [], true), { message: `${path} is nested too deeply (more than 988 levels), so this refuses to touch it` });
    }
  });
});

test('a directory that cannot be searched is unreadable, a parent that is a file unwritable (D11, D13)', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async () => {
  await withHome(async (h) => {
    const path = seedConfig(h, '{"mcpServers": {}}\n');
    spawnSync('/bin/chmod', ['000', dirname(path)]);
    try {
      // J103-A2: CPython's `str(OSError)` on both runtimes (it was libuv's `EACCES: ...` here).
      assert.throws(() => h.install('cursor', CMD, []), { message: `cannot read ${path}: [Errno 13] Permission denied: '${path}'` });
    } finally {
      spawnSync('/bin/chmod', ['755', dirname(path)]);
    }
    rmSync(dirname(path), { recursive: true, force: true });
    writeFileSync(dirname(path), 'a file');
    assert.throws(() => h.install('cursor', CMD, []), { message: `cannot write ${path}: [Errno 17] File exists: '${dirname(path)}'` });
  });
});

test('a command that is not a string or args that are not a list are one TypeError (F8, J103-A2)', async () => {
  await withHome(async (h) => {
    const sentence = 'install takes the command as a string and its args as a list';
    for (const [host, command, args] of [['cursor', '/b', null], ['cursor', null, []], ['cursor', '/b', 'ab'], ['claude', '/b', undefined]]) {
      assert.throws(() => h.install(host, command, args), (e) => e.constructor === TypeError && e.message === sentence);
    }
    assert.throws(() => h.install('nope', null, null), { message: /^unknown host 'nope'/ });
  });
});

test('a claude on PATH that cannot be run is not on PATH (D10)', { skip: process.platform === 'win32' }, async () => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'bk-noexec-')));
  const previous = process.env.PATH;
  try {
    writeFileSync(join(dir, 'claude'), '#!/bin/sh\nexit 0\n', { mode: 0o644 });
    process.env.PATH = dir;
    const { install } = await import('../dist/hostinstall.js');
    assert.throws(() => install('claude', CMD, []), { message: /^the `claude` command is not on PATH, so this cannot register with Claude Code\./ });
  } finally {
    process.env.PATH = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});

// #316 J103-A5: the commands an older npm release wrote for the launcher running now. None: v0.29.0
// to v0.33.x wrote `npx -y bantamkit-mcp` (other ARGS, so the ordinary "different settings"
// refusal), and v0.34.0 on wrote `<process.execPath> <dist/cli.js>`, this release's own spelling.
// The Python package's list is the base interpreter of its venv (J97-L); `install` replaces such an
// entry without `--force`. Here an entry that differs only in its command is still refused.
test('no older npm release wrote another command for this launcher, so nothing is migrated', async () => {
  const seams = await import('../dist/hostinstallseams.js');
  assert.deepEqual(seams.olderCommands(), []);
  await withHome(async (hostinstall, root) => {
    const path = join(root, '.cursor', 'mcp.json');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ mcpServers: { bantamkit: { command: '/usr/bin/node', args: [CMD] } } }));
    assert.throws(() => hostinstall.install('cursor', process.execPath, [CMD]), /different settings/);
    assert.doesNotMatch(hostinstall.install('cursor', process.execPath, [CMD], true), /upgrade:/);
  });
});
