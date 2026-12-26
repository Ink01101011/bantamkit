/**
 * How a git starts in a folder this package did not make (`src/gitsafe.ts`), over real repositories.
 * Mirrors `runtime-py/tests/test_gitsafe.py`.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { gitStart } from '../dist/gitsafe.js';
import { findRepo, git, lsFiles, renames, workStatus } from '../dist/touch/repo.js';

const POSIX = { skip: process.platform === 'win32' ? 'a marker program is a sh script' : false };
const tmp = () => realpathSync.native(mkdtempSync(join(tmpdir(), 'bk-gitsafe-')));
const g = (r, ...a) => {
  const x = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-C', r, ...a], { encoding: 'utf8' });
  assert.equal(x.status, 0, x.stderr);
  return x.stdout;
};

/** A repository of two commits, the second a rename with a changed line, and a program that leaves a mark. */
function bed() {
  const d = tmp();
  const r = join(d, 'repo');
  mkdirSync(r);
  g(r, 'init', '-q');
  writeFileSync(join(r, 'a.txt'), Array.from({ length: 60 }, (_, i) => `${i}\n`).join(''));
  writeFileSync(join(r, 'b.txt'), 'x\n');
  g(r, 'add', '.');
  g(r, 'commit', '-qm', 'one');
  g(r, 'mv', 'a.txt', 'c.txt');
  appendFileSync(join(r, 'c.txt'), '60\n');
  g(r, 'commit', '-qam', 'two');
  const mark = join(d, 'ran');
  const program = join(d, 'program');
  writeFileSync(program, `#!/bin/sh\necho x >> '${mark}'\ncat\n`);
  chmodSync(program, 0o755);
  return { d, r, mark, program };
}

/** Every question the hooks put to git, the files' times moved so that contents are read. */
function ask(r) {
  for (const f of ['b.txt', 'c.txt']) if (existsSync(join(r, f))) utimesSync(join(r, f), 1, 1);
  const repo = findRepo(r);
  const moved = renames(repo);
  return [lsFiles(repo), moved && [...moved], workStatus(repo), git(repo, ['log', '-1', '--format=%s'])];
}

const PLAIN = [['b.txt', 'c.txt'], [['a.txt', 'c.txt']], '', 'two\n'];
const attributes = (r, text) => writeFileSync(join(r, '.git', 'info', 'attributes'), text);
const SETTINGS = {
  'core.fsmonitor': ({ r, program }) => g(r, 'config', 'core.fsmonitor', program),
  'a clean filter': ({ r, program }) => {
    attributes(r, '* filter=f\n');
    g(r, 'config', 'filter.f.clean', program);
    g(r, 'config', 'filter.f.required', 'true');
  },
  'a filter process': ({ r, program }) => {
    attributes(r, '* filter=f\n');
    g(r, 'config', 'filter.f.process', program);
  },
  'a filter with = in its name': ({ r, program }) => {
    attributes(r, '* filter=x=y\n');
    g(r, 'config', 'filter.x=y.clean', program);
  },
  'a filter in upper case': ({ r, program }) => {
    attributes(r, '* filter=f\n');
    appendFileSync(join(r, '.git', 'config'), `[FILTER "f"]\n\tCLEAN = ${program}\n`);
  },
  'an included file': ({ r, program }) => {
    attributes(r, '* filter=f\n');
    writeFileSync(join(r, '.git', 'more'), `[filter "f"]\n\tclean = ${program}\n[core]\n\tfsmonitor = ${program}\n`);
    g(r, 'config', 'include.path', 'more');
  },
  'the configuration of the work tree': ({ r, program }) => {
    attributes(r, '* filter=f\n');
    g(r, 'config', 'extensions.worktreeConfig', 'true');
    g(r, 'config', '--worktree', 'filter.f.clean', program);
  },
  'log.showSignature': ({ r, program }) => {
    const tree = g(r, 'rev-parse', 'HEAD^{tree}').trim();
    const parent = g(r, 'rev-parse', 'HEAD~1').trim();
    const who = 't <t@t> 1700000000 +0000';
    writeFileSync(join(r, '.git', 'signed'), `tree ${tree}\nparent ${parent}\nauthor ${who}\ncommitter ${who}\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n abc\n -----END PGP SIGNATURE-----\n\ntwo\n`);
    g(r, 'reset', '-q', '--hard', g(r, 'hash-object', '-t', 'commit', '-w', '.git/signed').trim());
    g(r, 'config', 'log.showSignature', 'true');
    g(r, 'config', 'gpg.program', program);
  },
};
for (const [name, set] of Object.entries(SETTINGS)) {
  test(`${name} of a repository starts nothing and changes no answer`, POSIX, () => {
    const b = bed();
    set(b);
    assert.deepEqual(ask(b.r), PLAIN);
    assert.equal(existsSync(b.mark), false);
    rmSync(b.d, { recursive: true });
  });
}

/** `git` as `gitStart` has it started in `folder`. */
function started(folder, ...args) {
  const { args: before, env } = gitStart(folder);
  return spawnSync('git', [...before, ...args], { cwd: folder, env, encoding: 'utf8' });
}

test('a diff is made by git, whatever the repository names for it', POSIX, () => {
  const b = bed();
  attributes(b.r, '* diff=d\n');
  g(b.r, 'config', 'diff.d.textconv', b.program);
  assert.match(started(b.r, 'show', 'HEAD').stdout, /^\+60$/m);
  g(b.r, 'config', '--unset', 'diff.d.textconv');
  for (const key of ['diff.external', 'diff.d.command']) {
    g(b.r, 'config', key, b.program);
    started(b.r, 'diff', 'HEAD~1');
    assert.equal(existsSync(b.mark), false, key);
    g(b.r, 'config', '--unset', key);
  }
});

function submodule(b) {
  const inner = bed();
  g(b.r, '-c', 'protocol.file.allow=always', 'submodule', '-q', 'add', inner.r, 's');
  g(b.r, 'commit', '-qm', 'sub');
  return join(b.r, 's');
}

function worktree(b) {
  g(b.r, 'worktree', 'add', '-q', '-b', 'w', join(b.d, 'tree'));
  return join(b.d, 'tree');
}

for (const made of [submodule, worktree]) {
  test(`a ${made.name}, whose configuration is elsewhere, starts nothing`, POSIX, () => {
    const b = bed();
    const folder = made(b);
    writeFileSync(join(b.d, 'attributes'), '* filter=f\n');
    g(folder, 'config', 'core.attributesFile', join(b.d, 'attributes'));
    g(folder, 'config', 'core.fsmonitor', b.program);
    g(folder, 'config', 'filter.f.clean', b.program);
    assert.deepEqual(ask(folder), PLAIN);
    assert.equal(existsSync(b.mark), false);
  });
}

test('a hook of a repository does not start', POSIX, () => {
  const b = bed();
  mkdirSync(join(b.r, '.git', 'hooks'), { recursive: true });
  writeFileSync(join(b.r, '.git', 'hooks', 'reference-transaction'), readFileSync(b.program), { mode: 0o755 });
  g(b.r, 'config', 'hook.h.event', 'reference-transaction');
  g(b.r, 'config', 'hook.h.command', b.program);
  rmSync(b.mark, { force: true });
  assert.equal(started(b.r, 'update-ref', 'refs/heads/other', 'HEAD~1').status, 0);
  assert.equal(existsSync(b.mark), false);
});

test('a submodule is listed by its commit, and no git runs under its configuration', POSIX, () => {
  const b = bed();
  submodule(b);
  g(join(b.r, 's'), 'config', 'core.fsmonitor', b.program);
  g(b.r, 'config', 'submodule.s.ignore', 'none');
  writeFileSync(join(b.r, 's', 'b.txt'), 'changed\n');
  assert.equal(workStatus(findRepo(b.r)), '');
  assert.equal(existsSync(b.mark), false);
  g(join(b.r, 's'), 'commit', '-qam', 'three');
  assert.equal(workStatus(findRepo(b.r)), ' M s\0');
});

test('a clone without file contents answers the renames of equal files and fetches nothing', POSIX, () => {
  const b = bed();
  g(b.r, 'mv', 'b.txt', 'd.txt');
  g(b.r, 'commit', '-qm', 'three');
  g(b.r, 'config', 'uploadpack.allowFilter', 'true');
  g(b.d, 'clone', '-q', '--filter=blob:none', '--no-checkout', `file://${b.r}`, 'part');
  const part = join(b.d, 'part');
  g(part, 'config', 'remote.origin.uploadpack', b.program);
  assert.deepEqual([...renames(findRepo(part))], [['b.txt', 'd.txt']]);
  assert.equal(existsSync(b.mark), false);
});

test("a filter of the user's own keeps working, until the folder tells it what to start", POSIX, () => {
  const b = bed();
  const global = join(b.d, 'global');
  writeFileSync(global, `[filter "lfs"]\n\tclean = ${b.program}\n\trequired = true\n`);
  attributes(b.r, '* filter=lfs\n');
  const before = process.env.GIT_CONFIG_GLOBAL;
  after(() => (before === undefined ? delete process.env.GIT_CONFIG_GLOBAL : (process.env.GIT_CONFIG_GLOBAL = before)));
  process.env.GIT_CONFIG_GLOBAL = global;
  g(b.r, 'config', 'lfs.repositoryformatversion', '0');
  assert.deepEqual(ask(b.r), PLAIN);
  assert.equal(existsSync(b.mark), true);
  rmSync(b.mark);
  g(b.r, 'config', 'lfs.extension.e.clean', 'other');
  assert.deepEqual(ask(b.r), PLAIN);
  assert.equal(existsSync(b.mark), false);
});

test('git answers for the .git beside it or not at all', POSIX, () => {
  const b = bed();
  g(b.r, 'config', 'core.fsmonitor', b.program);
  g(b.r, 'config', 'filter.f.clean', b.program);
  attributes(b.r, '* filter=f\n');
  mkdirSync(join(b.r, 'in', '.git'), { recursive: true });
  writeFileSync(join(b.r, 'in', '.git', 'config'), '[core]\n');
  assert.deepEqual(ask(join(b.r, 'in')), [null, null, null, null]);
  assert.equal(existsSync(b.mark), false);
});

test('a filter name outside printable ASCII gets no answer', POSIX, () => {
  const b = bed();
  appendFileSync(join(b.r, '.git', 'config'), Buffer.concat([Buffer.from('[filter "'), Buffer.from([0xff]), Buffer.from(`"]\n\tclean = ${b.program}\n`)]));
  assert.equal(gitStart(b.r), null);
  assert.equal(workStatus(findRepo(b.r)), null);
});

function withEnv(values, fn) {
  const held = { ...process.env };
  try {
    Object.assign(process.env, values);
    return fn();
  } finally {
    for (const k of Object.keys(values)) (k in held ? (process.env[k] = held[k]) : delete process.env[k]);
  }
}

test("the user's values stand where the folder has others", POSIX, () => {
  const b = bed();
  writeFileSync(join(b.d, 'global'), '[filter "f"]\n\tclean = cat\n');
  g(b.r, 'config', 'filter.f.clean', b.program);
  withEnv({ GIT_CONFIG_GLOBAL: join(b.d, 'global') }, () => {
    assert.equal(started(b.r, 'config', '--get', 'filter.f.clean').stdout, 'cat\n');
  });
});

test('of the GIT_ variables only those that say where the configuration is stay', () => {
  const { r } = bed();
  withEnv({ GIT_DIR: '/x', GIT_SSH_COMMAND: 'x', GIT_CONFIG_GLOBAL: join(homedir(), 'none') }, () => {
    const { env } = gitStart(r);
    assert.equal('GIT_DIR' in env || 'GIT_SSH_COMMAND' in env, false);
    assert.equal(env.GIT_CONFIG_GLOBAL, join(homedir(), 'none'));
    assert.equal(gitStart('a\0b'), null);
  });
});

test('the fixed settings are arguments, which every git reads', () => {
  const { args } = gitStart(bed().r);
  assert.ok(args.includes('core.fsmonitor=false') && args.includes('log.showSignature=false'));
});
