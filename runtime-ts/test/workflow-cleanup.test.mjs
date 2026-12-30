// J105-BA3: the facts of the machine and the safe deletion. This unit deletes files, so every test
// with real files works in a temp folder of its own, and none names a real worktree.
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync,
  rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';

import { init, next } from 'ex-workflow';
import { drive } from 'ex-workflow/drive';

const dist = new URL('../dist/workflow/', import.meta.url);
const host = await import(new URL('host.js', dist));
const { cleanUp, keepOf, shownOf, sweepTrash } = await import(new URL('cleanup.js', dist));
const { measure, treeFolderOf } = await import(new URL('facts.js', dist));

const POSIX = process.platform !== 'win32';
const MAC = process.platform === 'darwin';
const made = [];
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

// ----------------------------------------------------------------------------- a fake host

const ROOT = '/w/space';
const REPO = '/w/repo';
const EMPTY = { bytes: 7, state: '', memories: [], worktrees: [], repos: [], mount: '' };

/** A host where everything may go, `over` replaces answers; `did` lists what changed the disk. */
function fake(over = {}) {
  const did = [];
  const trash = new Map();
  const base = {
    pathKind: (p) => (trash.has(p) || !p.includes('/.workflow-trash') ? 'folder' : 'missing'),
    namesIn: () => [],
    removeEmpty: () => true,
    realPath: (p) => p,
    fileId: (p) => trash.get(p) ?? p,
    deviceOf: () => '1',
    mountIn: () => '',
    usersOf: () => [],
    lookInto: () => EMPTY,
    changedFiles: () => [],
    trackedIn: () => '',
    ignoredIn: () => '',
    hasOwnCommits: () => false,
    gitPlace: (p) => ({ top: p, common: `${REPO}/.git` }),
    isMerged: () => true,
    newName: () => 'n1',
    makeFolder: () => true,
    rename: (from, to) => (did.push(['rename', from, to]), trash.set(to, from), 'moved'),
    removeWorktree: (repo, p) => (did.push(['worktree', repo, p]), trash.set(p, 'gone'), ''),
    removeTree: (p) => (did.push(['delete', p]), true),
  };
  const made = { ...base, ...over };
  const kindOf = made.pathKind;
  // no earlier clean-up was stopped
  made.pathKind = (p) => (p.includes('/held-') && !trash.has(p) ? 'missing' : kindOf(p));
  return { host: made, did };
}
/** The right to delete is `workflow-rights.test.mjs`'s; here every path has it. */
const refusal = () => '';
const JOB = { workspaceRoot: ROOT, repo: REPO, final: true, keep: [], refusal };
const temp = { item: 'A', path: `${ROOT}/a`, kind: 'temp' };
const tree = { item: 'A', path: `${ROOT}/wt`, kind: 'worktree' };

test('fake host: with every check passed the path is renamed into the trash, nothing is deleted yet', () => {
  const { host: h, did } = fake();
  assert.deepEqual(cleanUp([temp], JOB, h), {
    results: [{ item: 'A', path: temp.path, outcome: 'removed', bytes: 7 }],
    waiting: [],
  });
  const [[, from, aside], [, folder, trash]] = did;
  assert.deepEqual([did.length, from, trash], [2, temp.path, `${ROOT}/.workflow-trash/n1`]);
  assert.equal(aside, `${folder}/a`);
  assert.match(folder, /^\/w\/space\/\.workflow-trash\/held-[0-9a-f]{32}$/);
});

test('fake host: a worktree goes with git, not with a rename', () => {
  let gone = false;
  const { host: h, did } = fake({
    pathKind: (p) => (p === tree.path && gone ? 'missing' : 'folder'),
    removeWorktree: () => ((gone = true), ''),
  });
  assert.equal(cleanUp([tree], JOB, h).results[0].outcome, 'removed');
  assert.deepEqual(did, []);
});

const at = (path, answer, other) => (p) => (p === path ? answer : other(p));
const same = (p) => p;
/** [check, entry, the answers, the reason; `waiting` when nothing is recorded, `removed` for check 0] */
const FAILS = [
  ['0 it is gone', temp, { pathKind: at(temp.path, 'missing', () => 'folder') }, 'removed'],
  ['1 outside', { ...temp, path: `${ROOT}/l/a` }, { realPath: at(`${ROOT}/l`, '/elsewhere', same) }, /outside the workspace/],
  ['1 a link on the way', { ...temp, path: `${ROOT}/l/a` }, { realPath: at(`${ROOT}/l`, `${ROOT}/m`, same) }, /another name of \/w\/space\/m\/a/],
  ['1 another spelling', temp, { realPath: at(temp.path, `${ROOT}/A`, same) }, /another name/],
  ['1 the repository by its id', temp, { fileId: (p) => (p === REPO || p === temp.path ? 'r' : p) }, /the repository/],
  ['1 a .git', { ...temp, path: `${ROOT}/.git/a` }, {}, /\.git/],
  ['1 the trash itself', { ...temp, path: `${ROOT}/.workflow-trash/a` }, { pathKind: () => 'folder' }, /\.workflow-trash/],
  ['2 a link', temp, { pathKind: at(temp.path, 'link', () => 'folder') }, /is a link/],
  ['2 a mount', temp, { deviceOf: at(temp.path, '2', () => '1') }, /is a mount/],
  ['2 a mount on the way', { ...temp, path: `${ROOT}/m/a` }, { deviceOf: (p) => (p.startsWith(`${ROOT}/m`) ? '2' : '1') }, /another disk/],
  ['2 a mount of the same disk in it', temp, { mountIn: () => `${temp.path}/m` }, /holds the mount/],
  ['3 in use', temp, { usersOf: () => [41, 42] }, 'waiting'],
  ['4 a changed file', temp, { changedFiles: () => ['src/x.ts', 'y'] }, /src\/x\.ts/],
  ['4 a file git tracks', temp, { trackedIn: () => 'src/x.ts' }, /src\/x\.ts, which git tracks/],
  ['4 no answer about tracked files', temp, { trackedIn: () => null }, /cannot tell/],
  ['4 a state folder', temp, { lookInto: () => ({ ...EMPTY, state: `${temp.path}/.workflow` }) }, /state folder/],
  ['4 a store of facts in it', temp, { lookInto: () => ({ ...EMPTY, memories: [`${temp.path}/.bantamkit`] }) }, /holds the folder .*\/\.bantamkit/],
  ['4 a mounted disk in it', temp, { lookInto: () => ({ ...EMPTY, mount: `${temp.path}/m` }) }, /holds the mount/],
  ['4 a worktree in it', temp, { lookInto: () => ({ ...EMPTY, worktrees: [`${temp.path}/w`] }) }, /holds the worktree/],
  ['4 commits that are only there', temp, { lookInto: () => ({ ...EMPTY, repos: [`${temp.path}/r`] }), hasOwnCommits: () => true }, /no remote has/],
  ['5 changes', tree, { changedFiles: (_, untracked) => (untracked ? ['new.txt'] : []) }, /has changes: new\.txt/],
  ['5 not merged', tree, { isMerged: () => false }, /is not merged/],
  ['5 of another repository', tree, { gitPlace: (p) => ({ top: p, common: `${p}/.git` }) }, /not a worktree of the repository/],
  // "cannot tell" counts as failed
  ['1 unknown workspace', temp, { realPath: at(ROOT, null, same) }, /cannot tell/],
  ['1 unknown repository', temp, { realPath: at(REPO, null, same) }, /cannot tell/],
  ['1 git does not know the repository', temp, { gitPlace: () => null }, /cannot tell/],
  ['1 unknown name', temp, { realPath: at(temp.path, null, same) }, /cannot tell/],
  ['1 unknown id', temp, { fileId: () => null }, /cannot tell/],
  ['2 unknown kind', temp, { pathKind: at(temp.path, null, () => 'folder') }, /cannot tell/],
  ['2 unknown device', temp, { deviceOf: () => null }, /cannot tell/],
  ['2 unknown mounts', temp, { mountIn: () => null }, /cannot tell/],
  ['3 unknown processes', temp, { usersOf: () => null }, /cannot tell/],
  ['4 unreadable', temp, { lookInto: () => null }, /cannot read/],
  ['4 no git', temp, { changedFiles: () => null }, /cannot tell/],
  ['4 a repository git cannot read', temp, { lookInto: () => ({ ...EMPTY, repos: [`${temp.path}/r`] }), hasOwnCommits: () => null }, /cannot tell/],
  ['5 no answer about the place', tree, { gitPlace: at(tree.path, null, (p) => ({ top: p, common: `${REPO}/.git` })) }, /cannot tell/],
  ['5 no answer about the changes', tree, { changedFiles: (_, untracked) => (untracked ? null : []) }, /cannot tell/],
  ['5 no answer about the merge', tree, { isMerged: () => null }, /cannot tell/],
  ['evidence', { ...temp, kind: 'evidence' }, {}, /always stays/],
];
for (const [name, entry, over, want] of FAILS) {
  test(`fake host: check ${name}: nothing is touched`, () => {
    const { host: h, did } = fake(over);
    const { results, waiting } = cleanUp([entry], JOB, h);
    assert.deepEqual(did, []);
    if (want === 'waiting') {
      assert.deepEqual(results, []);
      assert.match(waiting[0].reason, /41, 42/);
    } else if (want === 'removed') {
      assert.deepEqual(results, [{ item: 'A', path: entry.path, outcome: 'removed', bytes: 0 }]);
    } else {
      assert.equal(results[0].outcome, 'kept');
      assert.match(results[0].reason, want);
    }
  });
}

test('a check without an answer and unsaved work wait for the next call, unless the cleanup was asked for by name', () => {
  for (const [name, entry, over, want] of FAILS) {
    if (!(want instanceof RegExp)) continue;
    const { host: h, did } = fake(over);
    const { results, waiting } = cleanUp([entry], { ...JOB, final: false }, h);
    assert.deepEqual(did, [], name);
    const reason = cleanUp([entry], JOB, fake(over).host).results[0].reason;
    const open = /cannot (tell|read)|has changes|have changes|not merged|no remote has/.test(reason);
    assert.deepEqual([results.length, waiting.length], open ? [0, 1] : [1, 0], `${name}: ${reason}`);
    assert.equal((open ? waiting : results)[0].reason, reason, name);
  }
});

test('fake host: a worktree merged into the branch of the job is merged', () => {
  const asked = [];
  const { host: h, did } = fake({ isMerged: (_r, _w, into) => (asked.push(into), into !== 'HEAD') });
  cleanUp([tree], { ...JOB, branch: 'feat/x' }, h);
  // once before the slow checks, once right before the delete
  assert.deepEqual(asked, ['HEAD', 'refs/heads/feat/x', 'HEAD', 'refs/heads/feat/x']);
  assert.equal(did.length, 1);
});

test('fake host: a worktree that waits for its merge costs no slow check; one that gets a commit meanwhile stays', () => {
  const slow = () => assert.fail('a slow check ran');
  const waits = fake({ isMerged: () => false, usersOf: slow, lookInto: slow });
  assert.equal(cleanUp([tree], { ...JOB, final: false }, waits.host).waiting[0].reason, 'is not merged');
  let merged = true;
  const late = fake({ isMerged: () => merged, usersOf: () => ((merged = false), []) });
  assert.equal(cleanUp([tree], { ...JOB, final: false }, late.host).waiting[0].reason, 'is not merged');
  assert.deepEqual(late.did, []);
});

test('fake host: what holds a path that stays is not touched and gets no answer', () => {
  const inner = { item: 'A', path: `${ROOT}/wt/tmp`, kind: 'temp' };
  for (const users of [[9], null]) {
    const { host: h, did } = fake({ usersOf: at(inner.path, users, () => []) });
    const { waiting } = cleanUp([inner, tree], JOB, h);
    assert.deepEqual(did, []);
    assert.match(waiting.at(-1).reason, /holds \/w\/space\/wt\/tmp, which stays/);
  }
});

test('fake host: a refused rename keeps, a busy one waits, a swapped path goes back', () => {
  const refused = fake({ rename: () => null });
  assert.match(cleanUp([temp], JOB, refused.host).results[0].reason, /refused to move/);
  const busy = fake({ rename: () => 'busy' });
  assert.equal(cleanUp([temp], JOB, busy.host).waiting.length, 1);
  const swapped = fake({ fileId: (p) => (p.includes('.workflow-trash') ? 'other' : p) });
  assert.match(cleanUp([temp], JOB, swapped.host).results[0].reason, /was replaced/);
  assert.deepEqual([swapped.did.length, swapped.did[1][2]], [2, temp.path]);
});

test('keepOf: briefs, evidence, foreign paths and handed-off files; not what the plan holds', () => {
  const units = {
    A: { brief_path: 'b/A.md', workspace: [temp, { path: `${ROOT}/a/in`, kind: 'build' }, { path: `${ROOT}/e`, kind: 'evidence' }] },
    B: { workspace: [{ path: `${ROOT}/b`, kind: 'worktree' }] },
  };
  const paths = keepOf(units, [{ unit: 'A', ref: 'out.json' }], [temp]).map((k) => k.path);
  assert.deepEqual(paths, ['b/A.md', `${ROOT}/e`, `${ROOT}/b`, 'out.json']);
});

// ----------------------------------------------------------------------------- real files

const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
const put = (p, text = 'x') => {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, text);
};
/** `<temp>/repo` with one commit, `<temp>/space` as the workspace root. */
function world() {
  const top = realpathSync.native(mkdtempSync(join(tmpdir(), 'bk-cleanup-'))).replaceAll('\\', '/');
  made.push(top);
  const repo = `${top}/repo`;
  const root = `${top}/space`;
  mkdirSync(root);
  put(`${repo}/kept.txt`);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'one');
  return { top, repo, root, job: { workspaceRoot: root, repo, final: true, keep: [], refusal } };
}
const plan = (path, kind = 'temp') => [{ item: 'A', path, kind }];
/** The one path stays, with this reason, and nothing went to the trash. */
function stays(w, entries, reason, job = w.job) {
  const { results, waiting } = cleanUp(entries, job);
  assert.deepEqual(waiting, []);
  assert.equal(results[0].outcome, 'kept', JSON.stringify(results));
  assert.match(results[0].reason, reason);
  // a kept path can be asked for again: no check may count on the call before
  assert.deepEqual(cleanUp(entries, job), { results, waiting });
  assert.equal(existsSync(`${w.root}/.workflow-trash`), false);
}
const worktree = (w, name) => {
  git(w.repo, 'worktree', 'add', '-q', '-b', name, `${w.root}/${name}`);
  return `${w.root}/${name}`;
};

test('real files: a folder goes to the trash, the sweep deletes it, a second call finds nothing', () => {
  const w = world();
  put(`${w.root}/a/b/f`, '12345');
  if (POSIX) symlinkSync(w.repo, `${w.root}/a/link`);
  const { results } = cleanUp(plan(`${w.root}/a`), w.job);
  assert.equal(results[0].outcome, 'removed');
  assert.ok(results[0].bytes >= 5);
  assert.equal(existsSync(`${w.root}/a`), false);
  assert.equal(readdirSync(`${w.root}/.workflow-trash`).length, 1);
  assert.equal(sweepTrash(w.root), true);
  assert.equal(existsSync(`${w.root}/.workflow-trash`), false);
  assert.ok(existsSync(`${w.repo}/kept.txt`), 'a link in it is not followed');
  assert.deepEqual(cleanUp(plan(`${w.root}/a`), w.job).results[0], { item: 'A', path: `${w.root}/a`, outcome: 'removed', bytes: 0 });
});

test('real files: a link as the path, and a link in the middle of it', { skip: !POSIX }, () => {
  const w = world();
  put(`${w.top}/other/x/f`);
  put(`${w.root}/b/x/f`);
  symlinkSync(`${w.top}/other`, `${w.root}/out`);
  symlinkSync(`${w.root}/b`, `${w.root}/in`);
  stays(w, plan(`${w.root}/out`), /is a link/);
  stays(w, plan(`${w.root}/out/x`), /outside the workspace/);
  stays(w, plan(`${w.root}/in/x`), /another name of .*\/b\/x/);
  assert.ok(existsSync(`${w.top}/other/x/f`) && existsSync(`${w.root}/b/x/f`));
});

test('real files: a root behind a link works, and what must stay is found behind it', { skip: !POSIX }, () => {
  const w = world();
  symlinkSync(w.root, `${w.top}/alias`);
  put(`${w.root}/a/brief.md`);
  put(`${w.root}/b/f`);
  const job = { workspaceRoot: `${w.top}/alias`, repo: w.repo, refusal, keep: [{ what: 'the brief of "B"', path: `${w.root}/a/brief.md` }] };
  stays(w, plan(`${w.top}/alias/a`), /holds the brief of "B"/, job);
  assert.equal(cleanUp(plan(`${w.top}/alias/b`), job).results[0].outcome, 'removed');
});

test('real files: a second spelling of a path', () => {
  const w = world();
  put(`${w.root}/a/f`);
  put(`${w.root}/b/f`);
  stays(w, plan(`${w.root}/a/../b`), /another name of/);
  stays(w, plan(`${w.root}/a/../../repo`), /outside the workspace/);
  if (existsSync(`${w.root}/B`)) stays(w, plan(`${w.root}/B`), /another name of .*\/b/);
  assert.ok(existsSync(`${w.root}/b/f`));
});

test('real files: the repository, a folder above it, its .git, the root', () => {
  const w = world();
  const job = { ...w.job, workspaceRoot: dirname(w.top).replaceAll('\\', '/') };
  const name = `${job.workspaceRoot}/${w.top.split('/').at(-1)}`;
  stays(w, plan(`${name}/repo`), /is the repository/, job);
  stays(w, plan(name), /holds the repository/, job);
  stays(w, plan(`${name}/repo/.git`), /\.git/, job);
  stays(w, plan(`${name}/repo/.git/refs`), /\.git/, job);
  stays(w, plan(w.root), /outside the workspace/);
});

test('macOS: the repository named through the data volume is still the repository', { skip: !MAC }, () => {
  const w = world();
  const data = `/System/Volumes/Data${w.top}`;
  if (!existsSync(data)) return;
  assert.equal(host.realPath(data), w.top);
  stays(w, plan(`${data}/repo`), /is the repository/, { ...w.job, workspaceRoot: data });
});

test('real files: changes under version control, state folders, briefs', () => {
  const w = world();
  const job = { ...w.job, workspaceRoot: w.repo };
  put(`${w.repo}/t/tracked.txt`);
  git(w.repo, 'add', '.');
  stays(w, plan(`${w.repo}/t`), /t\/tracked\.txt/, job);
  git(w.repo, 'commit', '-q', '-m', 'two');
  put(`${w.repo}/t/tracked.txt`, 'changed');
  stays(w, plan(`${w.repo}/t`), /t\/tracked\.txt/, job);
  stays(w, plan(`${w.repo}/t/tracked.txt`), /t\/tracked\.txt/, job);
  put(`${w.root}/s/deep/.workflow/jobs/j.json`);
  stays(w, plan(`${w.root}/s`), /state folder .*\/deep\/\.workflow/);
  put(`${w.root}/s2/.shiftwork/c.json`);
  stays(w, plan(`${w.root}/s2`), /\.shiftwork/);
  put(`${w.root}/n/A.md`);
  stays(w, plan(`${w.root}/n`), /holds the brief/, { ...w.job, keep: [{ what: 'the brief of "A"', path: 'n/A.md' }] });
});

test('real files: a temp or build path on a source folder stays, changed or not', () => {
  const w = world();
  const job = { ...w.job, workspaceRoot: w.top };
  put(`${w.repo}/Src/a.ts`);
  git(w.repo, 'add', '.');
  git(w.repo, 'commit', '-q', '-m', 'two');
  put(`${w.repo}/Src/new.js`);
  for (const kind of ['temp', 'build']) stays(w, plan(`${w.repo}/Src`, kind), /holds Src\/a\.ts, which git tracks/, job);
  stays(w, plan(`${w.repo}/Src/a.ts`), /which git tracks/, job);
  // on a disk that does not tell the cases apart the folder can have another name than git knows
  renameSync(`${w.repo}/Src`, `${w.repo}/x`);
  renameSync(`${w.repo}/x`, `${w.repo}/src`);
  stays(w, plan(`${w.repo}/src`), /src\/a\.ts/i, job);
  put(`${w.repo}/out[1]/new.js`);
  assert.equal(cleanUp(plan(`${w.repo}/out[1]`), job).results[0].outcome, 'removed');
});

test('real files: a repository in the folder stays while a commit exists only there', () => {
  const w = world();
  git(w.top, 'clone', '-q', w.repo, `${w.root}/c/clone`);
  assert.equal(host.hasOwnCommits(`${w.root}/c/clone`), false);
  put(`${w.root}/c/clone/n.txt`);
  git(`${w.root}/c/clone`, 'add', '.');
  stays(w, plan(`${w.root}/c`), /clone\/n\.txt/);
  git(`${w.root}/c/clone`, 'commit', '-q', '-m', 'mine');
  stays(w, plan(`${w.root}/c`), /no remote has/);
  git(`${w.root}/c/clone`, 'push', '-q', 'origin', 'HEAD:refs/heads/saved');
  assert.equal(cleanUp(plan(`${w.root}/c`), w.job).results[0].outcome, 'removed');
  git(w.top, 'clone', '-q', '--bare', w.repo, `${w.root}/d/bare`);
  stays({ root: `${w.root}/none` }, plan(`${w.root}/d`), /bare with commits that no remote has/, w.job);
});

test('real files: worktrees: dirty, not merged, merged, not one at all', () => {
  const w = world();
  const wt = worktree(w, 'one');
  stays(w, plan(wt), /is a worktree/);
  put(`${wt}/new.txt`);
  stays(w, plan(wt, 'worktree'), /has changes: new\.txt/);
  git(wt, 'add', '.');
  git(wt, 'commit', '-q', '-m', 'work');
  stays(w, plan(wt, 'worktree'), /is not merged/);
  git(w.repo, 'branch', 'joined', 'one');
  assert.equal(host.isMerged(w.repo, wt, 'refs/heads/joined'), true);
  stays(w, plan(wt, 'worktree'), /cannot tell whether it is merged/, { ...w.job, branch: 'no-such' });
  git(w.repo, 'merge', '-q', 'one');
  git(w.repo, 'worktree', 'lock', wt);
  stays(w, plan(wt, 'worktree'), /git worktree remove: .*locked/);
  git(w.repo, 'worktree', 'unlock', wt);
  const { results } = cleanUp(plan(wt, 'worktree'), w.job);
  assert.equal(results[0].outcome, 'removed');
  assert.equal(existsSync(wt), false);
  assert.doesNotMatch(git(w.repo, 'worktree', 'list'), /one/);
  put(`${w.root}/plain/f`);
  stays(w, plan(`${w.root}/plain`, 'worktree'), /not a worktree of the repository/);
  const two = worktree(w, 'two');
  put(`${two}/w`);
  git(two, 'add', '.');
  git(two, 'commit', '-q', '-m', 'w');
  git(w.repo, 'branch', 'side', 'two');
  assert.equal(cleanUp(plan(two, 'worktree'), { ...w.job, branch: 'side' }).results[0].outcome, 'removed');
});

test('real files: a merge driver of the repository does not say what is merged', () => {
  const w = world();
  put(`${w.repo}/.gitattributes`, 'kept.txt merge=mine\n');
  git(w.repo, 'add', '.');
  git(w.repo, 'commit', '-q', '-m', 'attributes');
  git(w.repo, 'config', 'merge.mine.driver', 'true');
  const wt = worktree(w, 'one');
  put(`${wt}/kept.txt`, 'work');
  git(wt, 'commit', '-q', '-am', 'work');
  put(`${w.repo}/kept.txt`, 'other');
  git(w.repo, 'commit', '-q', '-am', 'other');
  const open = (where) => assert.equal(host.isMerged(w.repo, wt, 'HEAD'), false, where);
  open('.gitattributes');
  put(`${w.top}/attributes`, '* merge=mine\n');
  git(w.repo, 'config', 'core.attributesFile', `${w.top}/attributes`);
  open('core.attributesFile');
  git(w.repo, 'config', 'merge.default', 'mine');
  open('merge.default');
  put(`${w.repo}/.git/info/attributes`, '* merge=mine\n');
  open('info/attributes');
  rmSync(`${w.repo}/.git/info/attributes`);
  // a squash merge is still seen
  put(`${w.repo}/kept.txt`, 'work');
  git(w.repo, 'commit', '-q', '-am', 'squash');
  assert.equal(host.isMerged(w.repo, wt, 'HEAD'), true);
});

test('real files: a worktree keeps a handed-off file that git ignores', () => {
  const w = world();
  put(`${w.repo}/.gitignore`, 'out/\n*.html\n');
  put(`${w.repo}/docs/a.md`);
  git(w.repo, 'add', '.');
  git(w.repo, 'commit', '-q', '-m', 'ignore');
  const wt = worktree(w, 'one');
  put(`${wt}/out/deep/report.json`);
  put(`${wt}/docs/b.html`);
  const entries = plan(wt, 'worktree');
  const units = { A: { workspace: [{ path: wt, kind: 'worktree' }] } };
  const after = (ref) => ({ ...w.job, keep: keepOf(units, [{ unit: 'A', ref }], entries) });
  for (const ref of [`${wt}/out/deep/report.json`, `${wt}/out`, 'out/deep/report.json']) {
    stays(w, entries, /holds "[^"]*out[^"]*", which "A" handed off; git ignores out\/deep\/report\.json/, after(ref));
  }
  stays(w, entries, /git ignores docs\/b\.html/, after('docs'));
  // it waits: once the file is somewhere else the worktree goes
  assert.equal(cleanUp(entries, { ...after('out'), final: false }).waiting.length, 1);
  rmSync(`${wt}/docs/b.html`);
  // what a commit holds, the worktree itself and what is not there hold nothing back
  const refs = ['docs', 'docs/a.md', wt, '.', 'out/none', 'HEAD'].map((ref) => ({ unit: 'A', ref }));
  const { results } = cleanUp(entries, { ...w.job, keep: keepOf(units, refs, entries) });
  assert.equal(results[0].outcome, 'removed', JSON.stringify(results));
});

test('real files: GIT_DIR of a hook does not send the questions to another repository', () => {
  const w = world();
  const other = world();
  const wt = worktree(w, 'one');
  put(`${wt}/kept.txt`, 'changed');
  process.env.GIT_DIR = `${other.repo}/.git`;
  process.env.GIT_WORK_TREE = other.repo;
  try {
    assert.deepEqual(host.changedFiles(wt, false), ['kept.txt']);
  } finally {
    delete process.env.GIT_DIR;
    delete process.env.GIT_WORK_TREE;
  }
});

/** A node process in `cwd` that runs `code` and is ready once it has printed. */
async function child(cwd, code) {
  const p = spawn(process.execPath, ['--input-type=commonjs', '-e', `${code};console.log('ready');setInterval(() => {}, 1000)`], { cwd, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((done) => p.stdout.once('data', done));
  return p;
}
const ended = (p) => new Promise((done) => (p.exitCode ?? p.signalCode) === null ? p.once('exit', done) : done());

test('real files: a process that works in the folder, or holds a file of it open', { skip: !POSIX }, async () => {
  const w = world();
  // the C locale of lsof writes these letters as \xNN
  const root = `${w.top}/งาน`;
  const job = { ...w.job, workspaceRoot: root };
  put(`${root}/a/deep/f`);
  put(`${root}/ab/f`);
  const inside = await child(`${root}/a/deep`, '');
  const open = await child(w.top, `require('fs').openSync(${JSON.stringify(`${root}/a/deep/f`)})`);
  try {
    const { results, waiting } = cleanUp(plan(`${root}/a`), job);
    assert.deepEqual(results, []);
    const pids = [inside.pid, open.pid].sort((a, b) => a - b);
    assert.equal(waiting[0].reason, `in use by process ${pids.join(', ')}`);
    assert.deepEqual(shownOf({ results, waiting }).kept, [{ unit: 'A', path: `${root}/a`, reason: waiting[0].reason }]);
    assert.deepEqual(host.usersOf(`${root}/ab`), [], 'a longer name is another folder');
  } finally {
    inside.kill('SIGKILL');
    open.kill('SIGKILL');
  }
  await Promise.all([ended(inside), ended(open)]);
  assert.equal(cleanUp(plan(`${root}/a`), job).results[0].outcome, 'removed');
});

test('real files: a kill between the rename and the delete', { skip: !POSIX }, async () => {
  const w = world();
  put(`${w.root}/a/f`);
  const code = `import { cleanUp } from ${JSON.stringify(new URL('cleanup.js', dist).href)};
    cleanUp(${JSON.stringify(plan(`${w.root}/a`))}, { ...${JSON.stringify(w.job)}, refusal: () => '' });
    process.kill(process.pid, 'SIGKILL');`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code]);
  assert.equal(r.signal, 'SIGKILL');
  const [nonce] = readdirSync(`${w.root}/.workflow-trash`);
  assert.equal(readFileSync(`${w.root}/.workflow-trash/${nonce}/a/f`, 'utf8'), 'x');
  assert.deepEqual(cleanUp(plan(`${w.root}/a`), w.job).results[0], { item: 'A', path: `${w.root}/a`, outcome: 'removed', bytes: 0 });
  assert.equal(sweepTrash(w.root), true);
  assert.equal(existsSync(`${w.root}/.workflow-trash`), false);
});

test('real files: a trash that is a link is neither used nor swept', { skip: !POSIX }, () => {
  const w = world();
  put(`${w.top}/other/f`);
  put(`${w.root}/a/f`);
  symlinkSync(`${w.top}/other`, `${w.root}/.workflow-trash`);
  assert.match(cleanUp(plan(`${w.root}/a`), w.job).results[0].reason, /not a folder/);
  assert.equal(sweepTrash(w.root), false);
  assert.deepEqual(readdirSync(`${w.top}/other`), ['f']);
  assert.ok(existsSync(`${w.root}/a/f`));
});

test('real files: a folder swapped after the checks goes back to its place', () => {
  const w = world();
  put(`${w.root}/a/old`);
  put(`${w.root}/new/mine`);
  const swap = {
    ...host,
    rename: (from, to) => {
      if (from === `${w.root}/a`) {
        renameSync(from, `${w.top}/a-old`);
        renameSync(`${w.root}/new`, from);
      }
      const answer = host.rename(from, to);
      // another job that uses the same workspace sweeps before the moved folder is looked at
      sweepTrash(w.root);
      return answer;
    },
  };
  assert.match(cleanUp(plan(`${w.root}/a`), w.job, swap).results[0].reason, /was replaced/);
  assert.ok(existsSync(`${w.root}/a/mine`));
  assert.equal(existsSync(`${w.root}/.workflow-trash`), false);
});

test('real files: a kill before the moved folder was looked at: it goes back and is judged anew', { skip: !POSIX }, () => {
  const w = world();
  const owner = '/r/.workflow/jobs/j.json';
  const kill = () => {
    put(`${w.root}/a/f`);
    const code = `import * as host from ${JSON.stringify(new URL('host.js', dist).href)};
      import { cleanUp } from ${JSON.stringify(new URL('cleanup.js', dist).href)};
      const rename = (from, to) => (host.rename(from, to), process.kill(process.pid, 'SIGKILL'));
      cleanUp(${JSON.stringify(plan(`${w.root}/a`))}, { ...${JSON.stringify({ ...w.job, owner })}, refusal: () => '' }, { ...host, rename });`;
    assert.equal(spawnSync(process.execPath, ['--input-type=module', '-e', code]).signal, 'SIGKILL');
    assert.equal(existsSync(`${w.root}/a`), false);
    assert.equal(sweepTrash(w.root), true, 'no other job deletes it');
  };
  kill();
  const keep = [{ what: 'the brief of "B"', path: `${w.root}/a/f` }];
  assert.match(cleanUp(plan(`${w.root}/a`), { ...w.job, owner, keep }).results[0].reason, /holds the brief of "B"/);
  assert.ok(existsSync(`${w.root}/a/f`));
  kill();
  assert.equal(cleanUp(plan(`${w.root}/a`), { ...w.job, owner }).results[0].outcome, 'removed');
  assert.equal(sweepTrash(w.root), true);
  assert.equal(existsSync(`${w.root}/.workflow-trash`), false);
  // the path was made again meanwhile: neither is touched
  kill();
  put(`${w.root}/a/new`);
  const { reason } = cleanUp(plan(`${w.root}/a`), { ...w.job, owner }).results[0];
  assert.match(reason, /an earlier clean-up was stopped; what it had moved is in .*\/held-[0-9a-f]{32}\/a$/);
  assert.ok(existsSync(`${w.root}/a/new`) && existsSync(`${reason.slice(reason.indexOf(w.root))}/f`));
});

test('real files: read-only folders are swept, an unreadable one stays where it is', { skip: !POSIX || process.getuid() === 0 }, () => {
  const w = world();
  put(`${w.root}/a/mod/f`);
  chmodSync(`${w.root}/a/mod`, 0o555);
  assert.equal(cleanUp(plan(`${w.root}/a`), w.job).results[0].outcome, 'removed');
  assert.equal(sweepTrash(w.root), true);
  put(`${w.root}/b/secret/f`);
  chmodSync(`${w.root}/b/secret`, 0o000);
  stays(w, plan(`${w.root}/b`), /cannot read all of it/);
  chmodSync(`${w.root}/b/secret`, 0o700);
});

// ------------------------------------------------------------------------- with ex-workflow

test('the ceremony cleanup takes the results, and the plan is empty afterwards', () => {
  const w = world();
  const now = '2026-12-25T00:00:00.000Z';
  const m = drive();
  const call = (state, name, input) => m.ceremonies[name](state, { by: 'planner', now, ...input }).state;
  let state = init({ methodology: m, config: {}, now }).state;
  state = call(state, 'open', {
    job: { id: 'job1', goal: 'g', workspace_root: w.root, repo: w.repo },
    units: ['A', 'B'].map((id) => ({ item: { id, title: id }, unit: { workspace: [{ path: `${w.root}/${id}`, kind: 'temp' }] } })),
  });
  put(`${w.root}/A/f`);
  put(`${w.root}/B/.workflow/f`);
  // a cleanup needs a run that ended: put the units through one
  state = next(state, m, { now, max: 2 }).state;
  for (const id of ['A', 'B']) state = call(state, 'release', { item: id, reason: 'agent gone' });
  const remove = () => m.report(state).workspace.remove;
  assert.deepEqual(remove().map((r) => r.item).sort(), ['A', 'B']);
  const done = cleanUp(remove(), { ...w.job, keep: keepOf(state.ext.drive.units, [], remove()) });
  state = call(state, 'cleanup', { results: done.results });
  assert.deepEqual(remove(), []);
  assert.deepEqual(done.results.map((r) => r.outcome).sort(), ['kept', 'removed']);
});

// ----------------------------------------------------------------------------------- facts

const GB = 1024 ** 3;
const CALL = { now: '2026-12-25T00:00:00.000Z', starts: true, repo: '/r' };

test('facts: only what the config uses is asked for', () => {
  const asked = [];
  const answers = {
    freeDisk: (p) => (asked.push(`disk ${p}`), 5),
    freeMemory: () => (asked.push('memory'), 6),
    idleCpu: () => (asked.push('cpu'), 7),
    treeOf: (p) => (asked.push(`tree ${p}`), { tree: 't', clean: true }),
  };
  assert.deepEqual(measure({ claims: {}, workspace: {} }, CALL, answers), { facts: { now: CALL.now }, missing: [] });
  assert.deepEqual(asked, []);
  const all = { claims: { minFreeMemoryBytes: 1, minIdleCpuPercent: 1 }, workspace: { minFreeDiskBytes: 1 } };
  assert.deepEqual(measure(all, { ...CALL, workspaceRoot: '/s', treeFolder: '/r' }, answers).facts, {
    now: CALL.now, freeDiskBytes: 5, freeMemoryBytes: 6, idleCpuPercent: 7, tree: 't',
  });
  assert.deepEqual(asked.splice(0), ['disk /s', 'memory', 'cpu', 'tree /r']);
  measure(all, { ...CALL, starts: false }, answers);
  assert.deepEqual(asked, []);
});

test('facts: what cannot be measured is left out and said', () => {
  const none = { freeDisk: () => null, freeMemory: () => null, idleCpu: () => null, treeOf: () => null };
  const all = { claims: { minFreeMemoryBytes: 1, minIdleCpuPercent: 1 }, workspace: { minFreeDiskBytes: 1 } };
  const { facts, missing } = measure(all, { ...CALL, treeFolder: '/r' }, none);
  assert.deepEqual(facts, { now: CALL.now });
  assert.equal(missing.length, 4);
  const dirty = measure({}, { ...CALL, treeFolder: '/r' }, { ...none, treeOf: () => ({ tree: 't', clean: false }) });
  assert.equal('tree' in dirty.facts, false);
  assert.deepEqual(dirty.missing, ['check needs a commit: /r has uncommitted changes; commit, then call again']);
});

test('facts: this machine', () => {
  const w = world();
  assert.ok(host.freeDisk(w.root) > 0);
  assert.equal(typeof host.freeDisk(`${w.root}/not/yet`), 'number');
  assert.ok(host.freeMemory() > GB / 16);
  const idle = host.idleCpu();
  assert.ok(POSIX ? idle >= 0 && idle <= 100 : idle === null);
  assert.deepEqual(host.treeOf(w.repo), { tree: git(w.repo, 'rev-parse', 'HEAD^{tree}'), clean: true });
  put(`${w.repo}/new`);
  assert.equal(host.treeOf(w.repo).clean, false);
  assert.equal(host.treeOf(w.root), null);
  assert.equal(treeFolderOf([{ path: '/t', kind: 'temp' }, { path: '/w', kind: 'worktree' }], '/r'), '/w');
  assert.equal(treeFolderOf(undefined, '/r'), '/r');
});
