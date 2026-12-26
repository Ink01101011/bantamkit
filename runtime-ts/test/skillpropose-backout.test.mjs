/**
 * An approve that fails or is killed on its way (`src/skillproposecore.ts`, the three approves; #316
 * J105-PT87, PT88). The Python half is `runtime-py/tests/test_skillpropose_backout.py`, test for test.
 *
 * Every rename of an approve is a step (in the PT88 tests, every call that changes the disk): each test
 * fails, or kills, the first, the second, ... in turn, until the approve gets through without reaching it.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { hostname, tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { test } from 'node:test';

import * as sf from '../dist/skillfile.js';
import * as si from '../dist/skillinstall.js';
import * as sm from '../dist/skillmine.js';
import { promote } from '../dist/skillpromote.js';
import * as sp from '../dist/skillpropose.js';

const NOW = '2026-10-27T12:00:00.000Z';
const C = sp.COMMAND;

const draft = (name) =>
  `---\nname: ${name}\ndescription: Does ${name}. Use when ${name} is asked.\n---\n\n` +
  `## When to use\n\nWhen asked.\n\n## Steps\n\n1. Do it [job1/U1].\n\n## Pitfalls\n\nNone.\n\n## Example\n\nx\n`;

const record = (name) => ({
  auto_bar: 6,
  auto_eligible: true,
  bar: 3,
  draft: si.draftEntry('endpoint m', draft(name), NOW),
  eligible: true,
  evidence: Array.from({ length: 6 }, (_, i) => ({
    commits: [],
    failure: null,
    id: `job1/U${i + 1}`,
    ok: true,
    paths: ['src/a.py'],
    prompt: 'p'.repeat(120),
    repo: '/r/.git',
    signals: { commit: true, tests: false },
    source: 'shiftwork',
    tools: ['Read', 'Edit'],
    ts: '2026-01-01T00:00:00Z',
  })),
  id: `c-${name}`,
  keywords: ['fix', name],
  level: 'user',
  members: 6,
  pitfalls: [],
  repos: [],
  source: 'shiftwork',
  status: 'pending',
  steps: [],
  successes: 6,
  top: null,
});

const write = (h, ...names) =>
  sm.writeProposals(h, { clusters: names.map(record), miner: { error: null, ms: 0, pieces: { session: 0, shiftwork: 6 } }, ts: NOW, version: 1 });
const render = (h, action, target) => sp.render(action, target, null, h, join(dirname(h), 'cwd'), NOW);

/** A home where `approve <target>` runs `walk` to its end; the skill split or tuned is promoted. */
async function bed(walk) {
  const base = fs.mkdtempSync(join(tmpdir(), 'skillbackout-'));
  const home = join(base, 'home');
  for (const d of [join(home, '.bantamkit'), join(home, '.claude'), join(base, 'cwd')]) fs.mkdirSync(d, { recursive: true });
  if (walk === 'proposal') {
    write(home, 'half-a');
    return [home, 'c-half-a'];
  }
  write(home, 'wide-x');
  assert.match(await render(home, 'approve', 'c-wide-x'), /promoted skill wide-x/);
  const path = join(home, '.bantamkit', 'skills-state.json');
  const state = JSON.parse(fs.readFileSync(path, 'utf8'));
  const entry = state.skills['wide-x'];
  if (walk === 'split') {
    write(home, 'half-a', 'half-b');
    entry.proposal = { at: NOW, into: ['c-half-a', 'c-half-b'], kind: 'split', status: 'pending', successes: 12 };
  } else {
    entry.tune = { at: NOW, kinds: ['widen'] };
    const staged = sp.handoffPath(home, 'tune-wide-x');
    fs.mkdirSync(dirname(staged), { recursive: true });
    fs.writeFileSync(staged, draft('wide-x').replace('Does wide-x.', 'Does wide-x well.'));
  }
  fs.writeFileSync(path, JSON.stringify(state));
  return [home, 'wide-x'];
}

/** What an approve changes: the skills, their links, the state's skills and the proposals. */
function standing(home) {
  const out = {};
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const n of fs.readdirSync(d).sort()) {
      const p = join(d, n);
      const st = fs.lstatSync(p);
      out[relative(home, p)] = st.isSymbolicLink() ? fs.readlinkSync(p) : st.isDirectory() ? null : fs.readFileSync(p, 'utf8');
      if (st.isDirectory()) walk(p);
    }
  };
  walk(join(home, '.bantamkit', 'skills'));
  walk(join(home, '.claude', 'skills'));
  const { skills } = sf.readState(home);
  out.state = Object.entries(skills).map(([n, e]) => {
    const { versions: _v, counted_to: _c, promoted, ...rest } = e;
    return [n, rest, promoted !== undefined];
  });
  out.clusters = sm.readProposals(home).clusters.map((c) => [c.id, c.status, 'draft' in c]);
  return out;
}

/** `body()` while the `at`-th rename (with `keepOn`, each after it too) is refused: the disk is full. */
async function fullAt(at, body, keepOn = false) {
  const real = fs.renameSync;
  let seen = 0;
  fs.renameSync = (from, to) => {
    seen += 1;
    if (seen === at || (keepOn && seen > at)) {
      throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC', errno: -28, syscall: 'rename', path: from });
    }
    return real(from, to);
  };
  syncBuiltinESMExports();
  try {
    const said = await body();
    return { said, reached: seen >= at };
  } catch (error) {
    return { error, reached: true };
  } finally {
    fs.renameSync = real;
    syncBuiltinESMExports();
  }
}

for (const walk of ['proposal', 'split', 'tune']) {
  test(`${walk}: an error at any step leaves everything as it was`, async () => {
    let failed = 0;
    for (let at = 1; at < 40; at += 1) {
      const [home, target] = await bed(walk);
      const before = standing(home);
      const { said, error, reached } = await fullAt(at, () => render(home, 'approve', target));
      if (!reached) break;
      if (error !== undefined) {
        assert.equal(error.code, 'ENOSPC', error.stack);
        assert.deepEqual(standing(home), before, `step ${at}`);
        failed += 1;
      } else {
        // only the promotion of an installed skill may fail without failing the approve
        assert.match(said, /^installed skill half-a .*\nnot promoted: could not link /);
      }
    }
    assert.ok(failed >= 4, String(failed));
  });
}

test('a back-out that fails too says what is left and where', async () => {
  const [home, target] = await bed('split');
  // the disk stays full from the rename of the second half's backup on
  const { said } = await fullAt(4, () => render(home, 'approve', target), true);
  const half = join(home, '.bantamkit', 'skills', 'half-a');
  assert.equal(said, `could not split wide-x: ENOSPC\n- half-a is still installed at ${half}: ENOSPC`);
  assert.ok(fs.existsSync(half));
  assert.equal(
    await render(home, 'approve', target),
    `could not split wide-x: cluster c-half-a already has the skill half-a at ${half} ` +
      `(${C} undo half-a removes it); remove that, then run ${C} approve wide-x again`,
  );
});

const KILLED = `
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const [module, home, cwd, target, at, now] = process.argv.slice(1);
const { render } = await import(module);
const real = fs.renameSync;
let seen = 0;
fs.renameSync = (from, to) => {
  seen += 1;
  if (seen === Number(at)) process.exit(9);
  return real(from, to);
};
syncBuiltinESMExports();
await render('approve', target, null, home, cwd, now);
`;

/** The approve run in a child that dies at its `at`-th rename; false when there is none. */
function kill(home, target, at) {
  const module = new URL('../dist/skillpropose.js', import.meta.url).href;
  const argv = ['--input-type=module', '-e', KILLED, module, home, join(dirname(home), 'cwd'), target, String(at), NOW];
  const done = spawnSync(process.execPath, argv, { encoding: 'utf8' });
  assert.ok(done.status === 0 || done.status === 9, done.stderr);
  // a dead writer's lock is freed by its age, which is not waited for here
  for (const n of fs.readdirSync(home, { recursive: true })) if (n.endsWith('.lock')) fs.rmSync(join(home, n), { recursive: true });
  return done.status === 9;
}

const ENDS = {
  proposal: /^(installed skill half-a |proposal c-half-a is already installed)/,
  split: /^(split skill wide-x into half-a and half-b\.|no pending proposal or change)/,
  tune: /^(improved skill wide-x to v|wide-x was edited by hand, so its tuned|no pending proposal or change)/,
};
const LIVE = { proposal: ['half-a'], split: ['half-a', 'half-b'], tune: ['wide-x'] };

for (const walk of ['proposal', 'split', 'tune']) {
  test(`${walk}: after a kill the next approve works or says what to remove`, async () => {
    let told = 0;
    for (let at = 1; at < 40; at += 1) {
      const [home, target] = await bed(walk);
      if (!kill(home, target, at)) break;
      let said = '';
      for (let i = 0; i < 4; i += 1) {
        said = await render(home, 'approve', target);
        if (ENDS[walk].test(said)) break;
        told += 1;
        assert.ok(!said.includes('\n'), said);
        const undo = [...said.matchAll(/skill_propose undo ([a-z-]+) /g)].map((m) => m[1]);
        const drop = [...said.matchAll(/(?:: | and )(\S+) holds a skill of cluster /g)].map((m) => m[1]);
        assert.ok(undo.length + drop.length > 0, `step ${at}: ${said}`);
        for (const name of undo) assert.match(await render(home, 'undo', name), /^(removed|restored|demoted) /);
        for (const p of drop) fs.rmSync(p, { recursive: true });
      }
      assert.match(said, ENDS[walk], `step ${at}`);
      assert.deepEqual(Object.keys(sf.readState(home).skills).sort(), LIVE[walk]);
      for (const n of LIVE[walk]) assert.ok(fs.existsSync(join(home, '.bantamkit', 'skills', n, 'SKILL.md')), n);
    }
    assert.ok(told >= 1);
  });
}

test('the staged file of a tune is removed once it is used', async () => {
  // left behind, it would be taken as the answer to the next tune
  const [home, target] = await bed('tune');
  assert.match(await render(home, 'approve', target), /^improved skill wide-x to v2/);
  assert.ok(!fs.existsSync(dirname(sp.handoffPath(home, 'tune-wide-x'))));
});

// ------------------------------------------------------------ what is left behind (#316 J105-PT88)

const WALKS = ['proposal', 'split', 'tune'];
const CHANGES = ['mkdirSync', 'openSync', 'renameSync', 'rmSync', 'rmdirSync', 'symlinkSync', 'unlinkSync', 'writeSync'];
/** What a clean-up does last: refused, it leaves its folder, and no error is raised. */
const CLEANUPS = ['rmSync', 'rmdirSync', 'unlinkSync'];

/** `body()` with `then(name, path, count)` run before every call that changes the disk. */
async function stepping(then, body) {
  const real = Object.fromEntries(CHANGES.map((name) => [name, fs[name]]));
  let seen = 0;
  for (const name of CHANGES) {
    fs[name] = (...args) => {
      if (name !== 'openSync' || (args[1] !== undefined && args[1] !== 'r')) then(name, args[0], (seen += 1));
      return real[name](...args);
    };
  }
  syncBuiltinESMExports();
  try {
    return { said: await body(), seen };
  } catch (error) {
    return { error, seen };
  } finally {
    Object.assign(fs, real);
    syncBuiltinESMExports();
  }
}

const refuse = (code) => {
  throw Object.assign(new Error(`${code}: refused`), { code, errno: -1, syscall: 'x' });
};

/** The temp folders and the empty backup folders of `home`. */
const litter = (home) =>
  fs.readdirSync(home, { recursive: true }).filter((n) => {
    const p = join(home, n);
    if (!fs.lstatSync(p).isDirectory()) return false;
    return /\.(?:tmp|old)-[0-9]+-[0-9]+$/.test(n) || (dirname(p) === sf.backupRoot(home) && fs.readdirSync(p).length === 0);
  });

for (const walk of WALKS) {
  test(`${walk}: a clean back-out leaves nothing behind, whatever step fails`, async () => {
    let failed = 0;
    for (let at = 1; at < 400; at += 1) {
      const [home, target] = await bed(walk);
      const before = standing(home);
      let hit = '';
      const { error, said, seen } = await stepping((name, _p, n) => {
        if (n !== at) return;
        hit = name;
        refuse('ENOSPC');
      }, () => render(home, 'approve', target));
      if (seen < at) break;
      if (CLEANUPS.includes(hit)) continue;
      assert.deepEqual(litter(home), [], `step ${at} ${hit}: ${error?.stack ?? said}`);
      if (error === undefined) continue;
      assert.equal(error.code, 'ENOSPC', error.stack);
      assert.deepEqual(standing(home), before, `step ${at} ${hit}`);
      failed += 1;
    }
    assert.ok(failed >= 8, String(failed));
  });
}

test("the first error is what the user reads, the back-out's is added", async () => {
  // the state cannot be written, then nothing can be renamed: the new files stay
  const stuck = (home) => {
    let down = false;
    return (name, path, _n) => {
      if (name !== 'renameSync') return;
      if (down) refuse('EACCES');
      if (String(path).startsWith(sf.statePath(home))) {
        down = true;
        refuse('ENOSPC');
      }
    };
  };
  const [home, target] = await bed('proposal');
  const half = join(sf.skillsRoot(home), 'half-a');
  const { said } = await stepping(stuck(home), () => render(home, 'approve', target));
  assert.equal(
    said,
    `could not install proposal c-half-a: ENOSPC; ${half} could not be removed again: EACCES\n` +
      `- ${half} holds a skill of cluster c-half-a that is not installed (delete that directory)`,
  );

  const [h2, name] = await bed('tune');
  const wide = join(sf.skillsRoot(h2), name);
  const text = fs.readFileSync(join(wide, 'SKILL.md'), 'utf8').replace(/^ {2}bantamkit-sha256.*\n/m, '');
  const { error } = await stepping(stuck(h2), () => si.newVersion(name, text, h2, NOW, 'approved'));
  const backups = join(sf.backupRoot(h2), name);
  const kept = fs.readdirSync(backups).sort().at(-1);
  assert.equal(error.message, `ENOSPC; wide-x could not be put back at ${wide} from its backup ${join(backups, kept)}: EACCES`);
  assert.equal(error.first.code, 'ENOSPC');
});

test('a promotion that cannot be listed takes its link, or its copy, back', async () => {
  for (const right of [true, false]) {
    for (const stays of [false, true]) {
      const [home] = await bed('tune');
      await render(home, 'demote', 'wide-x');
      const link = join(home, '.claude', 'skills', 'wide-x');
      const symlink = right ? null : () => refuse('EPERM');
      let down = false;
      const { error } = await stepping(
        (name, path) => {
          if (down && stays && (name === 'unlinkSync' || name === 'renameSync') && path === link) refuse('EACCES');
          if (name === 'renameSync' && String(path).startsWith(sf.statePath(home))) {
            down = true;
            refuse('ENOSPC');
          }
        },
        () => promote('wide-x', home, null, NOW, null, { symlink }),
      );
      assert.equal(error.message, stays ? `ENOSPC; the ${right ? 'link' : 'copy'} at ${link} is still there: EACCES` : 'ENOSPC: refused');
      assert.equal(fs.existsSync(link), stays);
      if (!stays) assert.deepEqual(litter(home), []);
    }
  }
});

test('a skill removed while it is promoted gets no link', async () => {
  const [home] = await bed('tune');
  await render(home, 'demote', 'wide-x');
  const symlink = (to, link) => {
    fs.symlinkSync(to, link, 'dir');
    sf.updateState(home, (state) => void delete state.skills['wide-x']);
  };
  const got = promote('wide-x', home, null, NOW, null, { symlink });
  assert.deepEqual(got, { ok: false, mode: null, reason: "no skill named 'wide-x' is installed" });
  assert.deepEqual(fs.readdirSync(join(home, '.claude', 'skills')), []);
});

const KILLED_AT = `
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const [module, home, cwd, action, target, at, now, names] = process.argv.slice(1);
const { render } = await import(module);
let seen = 0;
for (const name of names.split(',')) {
  const real = fs[name];
  fs[name] = (...args) => {
    if (name !== 'openSync' || (args[1] !== undefined && args[1] !== 'r')) seen += 1;
    if (seen === Number(at)) process.kill(process.pid, 'SIGKILL');
    return real(...args);
  };
}
syncBuiltinESMExports();
await render(action, target, null, home, cwd, now);
`;

/** `action target` in a child killed (SIGKILL) before its `at`-th change of the disk; false: it ended. */
function killAt(home, action, target, at, names = CHANGES) {
  const module = new URL('../dist/skillpropose.js', import.meta.url).href;
  const argv = ['--input-type=module', '-e', KILLED_AT, module, home, join(dirname(home), 'cwd'), action, target, String(at), NOW, names.join(',')];
  const done = spawnSync(process.execPath, argv, { encoding: 'utf8' });
  assert.ok(done.status === 0 || done.signal === 'SIGKILL', done.stderr);
  for (const n of fs.readdirSync(home, { recursive: true })) if (n.endsWith('.lock')) fs.rmSync(join(home, n), { recursive: true });
  return done.signal === 'SIGKILL';
}

const posix = { skip: process.platform === 'win32' }; // there a pid answers nothing, only a note's age
const EVERY = Number(process.env.BANTAMKIT_KILL_EVERY ?? 3);

for (const walk of WALKS) {
  test(`${walk}: the approve after a kill removes the dead process's folders`, posix, async () => {
    let left = 0;
    for (let at = 1; at < 400; at += EVERY) {
      const [home, target] = await bed(walk);
      if (!killAt(home, 'approve', target, at)) break;
      if (litter(home).length > 0) left += 1;
      let said = '';
      for (let i = 0; i < 4; i += 1) {
        said = await render(home, 'approve', target);
        if (ENDS[walk].test(said)) break;
        for (const m of said.matchAll(/skill_propose undo ([a-z-]+) /g)) await render(home, 'undo', m[1]);
        for (const m of said.matchAll(/(?:: | and )(\S+) holds a skill of cluster /g)) fs.rmSync(m[1], { recursive: true });
      }
      assert.match(said, ENDS[walk], `step ${at}`);
      assert.deepEqual(litter(home), [], `step ${at}`);
    }
    assert.ok(left >= 2, String(left));
  });
}

/** A home with the note and the folders a write of `half-a` by process `pid` leaves. */
async function leftBy(pid, host = hostname()) {
  const [home, target] = await bed('proposal');
  const root = sf.skillsRoot(home);
  for (const n of [`half-a.tmp-${pid}-1`, `half-a.old-${pid}-2`]) fs.mkdirSync(join(root, n), { recursive: true });
  const note = join(home, '.bantamkit', 'skill-writes', `half-a.${pid}`);
  fs.mkdirSync(dirname(note));
  fs.writeFileSync(note, `${host}\n${join(root, 'half-a')}`);
  return [home, target, note];
}

test("a live process's folders, another machine's and the user's stay", posix, async () => {
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  const live = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
  try {
    for (const [pid, host] of [[live.pid, hostname()], [dead, 'elsewhere']]) {
      const [home, target, note] = await leftBy(pid, host);
      await render(home, 'approve', target);
      assert.deepEqual(litter(home).length, 2);
      assert.ok(fs.existsSync(note));
    }
  } finally {
    live.kill();
  }
  const [home, target, note] = await leftBy(dead);
  const mine = [`half-a.old-${dead + 1}-1`, 'half-a.old-2026-12', `half-a.tmp-${dead}-1-mine`, `half-b.old-${dead}-1`];
  for (const n of mine) fs.mkdirSync(join(sf.skillsRoot(home), n));
  await render(home, 'approve', target);
  assert.deepEqual(fs.readdirSync(sf.skillsRoot(home)).sort(), ['half-a', ...mine].sort());
  assert.ok(!fs.existsSync(note));
});

test('a set aside skill stays while nothing is in its place', posix, async () => {
  const [home, target] = await bed('tune');
  const live = join(sf.skillsRoot(home), target, 'SKILL.md');
  fs.appendFileSync(live, 'mine\n');
  const mine = fs.readFileSync(live, 'utf8');
  sf.backupDir(sf.backupRoot(home), dirname(live), NOW);
  await render(home, 'demote', target);
  // the undo sets the skill aside with its first rename and dies at the second
  assert.ok(killAt(home, 'undo', target, 2, ['renameSync']));
  const [aside] = litter(home).filter((n) => /\.old-/.test(n));
  assert.ok(!fs.existsSync(live));
  promote(target, home, null, NOW);
  await render(home, 'approve', target);
  assert.equal(fs.readFileSync(join(home, aside, target, 'SKILL.md'), 'utf8'), mine);
});

test('a link a killed promotion left is listed by the next, or goes with its skill', posix, async () => {
  for (const next of ['promote', 'undo']) {
    const [home] = await bed('tune');
    await render(home, 'demote', 'wide-x');
    const link = join(home, '.claude', 'skills', 'wide-x');
    // the state's rename is the only one of a promotion
    assert.ok(killAt(home, 'promote', 'wide-x', 1, ['renameSync']));
    assert.ok(fs.lstatSync(link).isSymbolicLink());
    assert.equal(sf.readState(home).skills['wide-x'].promoted, undefined);
    await render(home, next, 'wide-x');
    if (next === 'promote') {
      assert.equal(sf.readState(home).skills['wide-x'].promoted.link, link);
      assert.equal(await render(home, 'demote', 'wide-x'), 'demoted skill wide-x');
    }
    assert.deepEqual(fs.readdirSync(dirname(link)), []);
  }
});
