/**
 * The environment a program and a git start with (`src/gitsafe.ts`), over real repositories. Mirrors
 * `runtime-py/tests/test_gitsafe.py`.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { after, test } from 'node:test';

import { dropGitAnswers, elsewhere, findProgram, gitStart, keepGitAnswers, programEnv, searchPath } from '../dist/gitsafe.js';
import { gitShow } from '../dist/criticseams.js';
import { install } from '../dist/hostinstall.js';
import { runInstaller } from '../dist/npminstall.js';
import { findRepo, git, gitOnPath, lsFiles, renames, workStatus } from '../dist/touch/repo.js';
import { changedFiles, removeWorktree, treeOf } from '../dist/workflow/host.js';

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

/** Runs `body` with a `git` first on PATH that reads no configuration from the environment, as before 2.31. */
function withOldGit(b, body) {
  const bin = join(b.d, 'old');
  const real = findProgram('git', process.env.PATH, '');
  const path = process.env.PATH;
  const here = process.cwd();
  mkdirSync(bin);
  // platform-checked: every caller is POSIX.
  writeFileSync(
    join(bin, 'git'),
    `#!/bin/sh\nif [ "$1" = --version ]; then echo 'git version 2.30.9'; exit 0; fi\nunset GIT_CONFIG_COUNT\nexec '${real}' "$@"\n`,
  );
  chmodSync(join(bin, 'git'), 0o755);
  try {
    process.env.PATH = `${bin}${delimiter}${path}`;
    process.chdir(b.r);
    body();
  } finally {
    process.chdir(here);
    process.env.PATH = path;
  }
}

for (const name of ['core.fsmonitor', 'log.showSignature']) {
  test(`a git before 2.31 starts nothing for ${name} of a repository`, POSIX, () => {
    const b = bed();
    SETTINGS[name](b);
    withOldGit(b, () => {
      assert.deepEqual(ask(b.r), PLAIN);
      assert.match(gitShow('HEAD')[0], /^\+60$/m);
      assert.match(gitShow('none')[1], /^Command '\['git', 'show', '--end-of-options', 'none'\]' returned non-zero/);
      assert.deepEqual(changedFiles(b.r, true), []);
      assert.equal(treeOf(b.r).clean, true);
      assert.equal(existsSync(b.mark), false);
      g(b.r, 'worktree', 'add', '-q', '--detach', join(b.d, 'tree'));
      rmSync(b.mark, { force: true });
      assert.equal(removeWorktree(b.r, join(b.d, 'tree')), '');
    });
    assert.equal(existsSync(b.mark), false);
  });
}

for (const name of ['a clean filter', 'a filter process', 'a filter with = in its name', 'an included file']) {
  test(`a git before 2.31 gives no answer beside ${name}`, POSIX, () => {
    const b = bed();
    SETTINGS[name](b);
    withOldGit(b, () => {
      assert.deepEqual(ask(b.r), [null, null, null, null]);
      assert.deepEqual([gitShow('HEAD')[0], changedFiles(b.r, true), treeOf(b.r)], [null, null, null]);
    });
    assert.equal(existsSync(b.mark), false);
  });
}

// More than 128 KiB of settings, which is what Linux takes in one argument. Not thousands of filters: git needs a
// second for those, and a question to git ends after two.
test('a repository with 600 filters of long names gets its answer', POSIX, () => {
  const b = bed();
  const name = (i) => `f=${'n'.repeat(200)}${i}`;
  attributes(b.r, `* filter=${name(599)}\n`);
  const filters = Array.from({ length: 600 }, (_, i) => `[filter "${name(i)}"]\n\tclean = ${b.program}\n`);
  appendFileSync(join(b.r, '.git', 'config'), filters.join(''));
  assert.deepEqual(ask(b.r), PLAIN);
  assert.equal(existsSync(b.mark), false);
});

test('a diff is made by git, whatever the repository names for it', POSIX, () => {
  const b = bed();
  attributes(b.r, '* diff=d\n');
  g(b.r, 'config', 'diff.d.textconv', b.program);
  const run = (...args) => {
    const start = gitStart(b.r);
    return spawnSync('git', [...start.args, ...args], { cwd: b.r, env: start.env, encoding: 'utf8' });
  };
  const show = run('show', 'HEAD');
  assert.match(show.stdout, /^\+60$/m);
  g(b.r, 'config', '--unset', 'diff.d.textconv');
  for (const key of ['diff.external', 'diff.d.command']) {
    g(b.r, 'config', key, b.program);
    run('diff', 'HEAD~1');
    assert.equal(existsSync(b.mark), false, key);
    g(b.r, 'config', '--unset', key);
  }
  g(b.r, 'config', 'diff.external', b.program);
  const plain = run('diff', '--no-ext-diff', 'HEAD~1');
  assert.match(plain.stdout, /^\+60$/m);
  assert.equal(existsSync(b.mark), false);
});

test('a hook and a merge driver of the repository do not start, and its filter keeps the user\'s values', POSIX, () => {
  const b = bed();
  g(b.r, 'config', 'hook.h.event', 'reference-transaction');
  g(b.r, 'config', 'hook.h.command', b.program);
  g(b.r, 'config', 'merge.m.driver', b.program);
  g(b.r, 'config', 'filter.f.clean', b.program);
  // platform-checked: POSIX above skips this test on Windows.
  mkdirSync(join(b.r, '.git', 'hooks'), { recursive: true });
  cpSync(b.program, join(b.r, '.git', 'hooks', 'reference-transaction'));
  rmSync(b.mark, { force: true });
  const { args, env } = gitStart(b.r);
  assert.equal(spawnSync('git', [...args, 'update-ref', 'refs/heads/other', 'HEAD~1'], { cwd: b.r, env }).status, 0);
  assert.equal(existsSync(b.mark), false);
  const set = (key) => spawnSync('git', [...args, 'config', '--get', key], { cwd: b.r, env, encoding: 'utf8' }).stdout;
  assert.deepEqual(['merge.m.driver', 'filter.f.clean', 'filter.f.required'].map(set), ['false\n', '\n', 'false\n']);
  assert.equal(gitStart(`${b.r}\0`), null);
});

for (const [name, make] of [
  ['submodule', (b) => {
    g(b.d, 'clone', '-q', b.r, join(b.d, 'inner'));
    g(b.r, '-c', 'protocol.file.allow=always', 'submodule', '-q', 'add', join(b.d, 'inner'), 's');
    return join(b.r, 's');
  }],
  ['worktree', (b) => {
    g(b.r, 'worktree', 'add', '-q', '-b', 'w', join(b.d, 'tree'));
    return join(b.d, 'tree');
  }],
]) {
  test(`a ${name}, whose configuration is in another folder, starts nothing`, POSIX, () => {
    const b = bed();
    const folder = make(b);
    writeFileSync(join(b.d, 'attributes'), '* filter=f\n');
    g(folder, 'config', 'core.attributesFile', join(b.d, 'attributes'));
    g(folder, 'config', 'core.fsmonitor', b.program);
    g(folder, 'config', 'filter.f.clean', b.program);
    rmSync(b.mark, { force: true });
    assert.deepEqual(ask(folder), PLAIN);
    assert.equal(existsSync(b.mark), false);
  });
}

test("the user's value of a filter stands where the folder has another", POSIX, () => {
  const b = bed();
  writeFileSync(join(b.d, 'global'), '[filter "f"]\n\tclean = cat\n');
  g(b.r, 'config', 'filter.f.clean', b.program);
  const before = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = join(b.d, 'global');
  try {
    const { args, env } = gitStart(b.r);
    const got = spawnSync('git', [...args, 'config', '--get', 'filter.f.clean'], { cwd: b.r, env, encoding: 'utf8' });
    assert.equal(got.stdout, 'cat\n');
  } finally {
    if (before === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = before;
  }
});

test('git gets no other repository, no network, no pager and no question to a terminal', () => {
  const { r } = bed();
  const { args, env } = gitStart(r);
  for (const entry of ['core.pager=cat', 'core.sshCommand=false', 'credential.helper=', 'safe.bareRepository=explicit']) {
    assert.equal(args[args.indexOf(entry) - 1], '-c', entry);
  }
  const want = {
    GIT_ALLOW_PROTOCOL: '',
    GIT_CEILING_DIRECTORIES: dirname(r),
    GIT_NO_LAZY_FETCH: '1',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_PAGER: 'cat',
    GIT_TERMINAL_PROMPT: '0',
  };
  assert.deepEqual(Object.fromEntries(Object.keys(want).map((k) => [k, env[k]])), want);
});

test('a submodule is listed by its commit, and no git runs under its configuration', POSIX, () => {
  const b = bed();
  const inner = bed();
  g(b.r, '-c', 'protocol.file.allow=always', 'submodule', '-q', 'add', inner.r, 's');
  g(b.r, 'commit', '-qm', 'sub');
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
  // NOSYSTEM: a machine with Git LFS for every user has a filter of this name too
  for (const [name, value] of [['GIT_CONFIG_GLOBAL', global], ['GIT_CONFIG_NOSYSTEM', '1']]) {
    const before = process.env[name];
    after(() => (before === undefined ? delete process.env[name] : (process.env[name] = before)));
    process.env[name] = value;
  }
  g(b.r, 'config', 'lfs.repositoryformatversion', '0');
  assert.deepEqual(ask(b.r), PLAIN);
  assert.equal(existsSync(b.mark), true);
  rmSync(b.mark);
  g(b.r, 'config', 'lfs.extension.e.clean', 'other');
  assert.deepEqual(ask(b.r), PLAIN);
  assert.equal(existsSync(b.mark), false);
  g(b.r, 'config', '--unset', 'lfs.extension.e.clean');
  g(b.r, 'config', 'lfs.https://x.standalonetransferagent', 'other');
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

test('a PATH entry that names a place in the working folder is not looked at', POSIX, () => {
  const b = bed();
  const here = process.cwd();
  const path = process.env.PATH;
  // platform-checked: POSIX above skips this test on Windows.
  writeFileSync(join(b.r, 'git'), `#!/bin/sh\necho x >> '${b.mark}'\n`);
  chmodSync(join(b.r, 'git'), 0o755);
  g(b.r, 'add', 'git');
  g(b.r, 'commit', '-qm', 'three');
  try {
    process.chdir(b.r);
    process.env.PATH = `.${delimiter}${delimiter}${path}`;
    assert.equal(gitOnPath(), true);
    assert.equal(git(findRepo(b.r), ['log', '-1', '--format=%s']), 'three\n');
    assert.equal(existsSync(b.mark), false);
    assert.equal(findProgram('git', '.::', ''), null);
    assert.equal(programEnv().PATH, searchPath(path));
  } finally {
    process.chdir(here);
    process.env.PATH = path;
  }
});

test('searchPath keeps absolute entries as written, and is never empty', () => {
  assert.equal(searchPath('/a::.:b/c:/usr//bin:./d', false), '/a:/usr//bin');
  assert.equal(searchPath('.', false), '/usr/bin:/bin');
  assert.equal(searchPath('C:\\a;.;b;\\\\host\\c;', true), 'C:\\a;\\\\host\\c');
});

test('of the GIT_ variables only those that say where the configuration is stay', () => {
  const held = { ...process.env };
  const { r } = bed();
  try {
    process.env.GIT_DIR = '/x';
    process.env.GIT_SSH_COMMAND = 'x';
    process.env.GIT_CONFIG_GLOBAL = join(homedir(), 'none');
    const { env } = gitStart(r);
    assert.equal('GIT_DIR' in env || 'GIT_SSH_COMMAND' in env, false);
    assert.equal(env.GIT_CONFIG_GLOBAL, join(homedir(), 'none'));
  } finally {
    for (const k of ['GIT_DIR', 'GIT_SSH_COMMAND', 'GIT_CONFIG_GLOBAL']) (k in held ? (process.env[k] = held[k]) : delete process.env[k]);
  }
});

test('npm and claude are found on absolute entries and start in the home folder', POSIX, () => {
  // platform-checked: POSIX above skips this test on Windows.
  const d = tmp();
  const bin = join(d, 'bin');
  const here = join(d, 'here');
  for (const [folder, said] of [[bin, 'found'], [here, 'other']]) {
    mkdirSync(folder);
    for (const name of ['npm', 'claude']) {
      writeFileSync(join(folder, name), `#!/bin/sh\necho "${said} $PWD $PATH" >> '${join(d, 'log')}'\n`);
      chmodSync(join(folder, name), 0o755);
    }
  }
  const held = [process.cwd(), process.env.PATH];
  try {
    process.chdir(here);
    process.env.PATH = `.::${bin}:/usr/bin:/bin`;
    assert.equal(runInstaller(['npm', 'install'])[0], 0);
    install('claude', '/x', []);
  } finally {
    process.chdir(held[0]);
    process.env.PATH = held[1];
  }
  assert.equal(elsewhere(), homedir());
  const line = `found ${realpathSync.native(homedir())} ${bin}:/usr/bin:/bin`;
  assert.deepEqual(readFileSync(join(d, 'log'), 'utf8').trim().split('\n'), [line, line]);
});

test('a program is given the absolute entries of PYTHONPATH', POSIX, () => {
  // platform-checked: POSIX above skips this test on Windows.
  const held = process.env.PYTHONPATH;
  try {
    for (const [given, kept] of [[':/a', '/a'], ['/a:', '/a'], ['/a::b:./c:/d', '/a:/d'], ['.', undefined], ['', undefined], ['/a', '/a']]) {
      process.env.PYTHONPATH = given;
      assert.equal(programEnv().PYTHONPATH, kept, given);
    }
  } finally {
    if (held === undefined) delete process.env.PYTHONPATH;
    else process.env.PYTHONPATH = held;
  }
});

/** Whether git had to be asked for the folder's configuration (a plain one is read here). */
const asked = (r) => {
  const start = gitStart(r);
  return start === null || 'GIT_CONFIG_COUNT' in start.env;
};

test('git is asked where the folder could be taken for another repository', POSIX, () => {
  const { d, r } = bed();
  assert.equal(asked(r), false);
  writeFileSync(join(r, 'HEAD'), '');
  assert.equal(asked(r), true);
  rmSync(join(r, 'HEAD'));
  renameSync(r, join(d, 'a:b')); // no single ceiling directory
  assert.equal(asked(join(d, 'a:b')), true);
});

test('a name git reads as bytes is not taken for the text it decodes to', POSIX, () => {
  for (const [named, plain] of [[Buffer.from('moved'), true], [Buffer.from([0x67, 0xff]), false], [Buffer.from('g\ufffd'), false]]) {
    const { d, r } = bed();
    const folder = join(d, 'moved');
    const text = named.toString('utf8');
    renameSync(join(r, '.git'), folder);
    if (text !== 'moved') symlinkSync(folder, join(d, text));
    writeFileSync(join(r, '.git'), Buffer.concat([Buffer.from('gitdir: ../'), named, Buffer.from('\n')]));
    assert.equal(asked(r), !plain, text);

    const own = join(d, 'own');
    cpSync(folder, own, { recursive: true });
    writeFileSync(join(own, 'commondir'), Buffer.concat([Buffer.from('../'), named, Buffer.from('\n')]));
    writeFileSync(join(r, '.git'), 'gitdir: ../own\n');
    assert.equal(asked(r), !plain, text);
  }
});

test('one hook event asks for a configuration once, and nothing else keeps an answer', POSIX, () => {
  const { r, d } = bed();
  g(r, 'config', 'lfs.repositoryformatversion', '0');
  const count = () => Number(gitStart(r).env.GIT_CONFIG_COUNT);
  const first = count();
  const more = (name) => g(r, 'config', `filter.${name}.clean`, join(d, 'program'));
  more('a');
  const second = count();
  assert.ok(second > first);
  keepGitAnswers();
  try {
    assert.equal(count(), second);
    more('b');
    assert.equal(count(), second);
  } finally {
    dropGitAnswers();
  }
  assert.ok(count() > second);
});
