/**
 * skillinstall (#206 Task 7), port side: mirrors `runtime-py/tests/test_skillinstall.py`, so a
 * Node-only regression is red here before `skill-install` sees it. Every home is a tmp dir;
 * every fixture is synthetic.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, sep } from 'node:path';
import { test } from 'node:test';

import * as sf from '../dist/skillfile.js';
import * as si from '../dist/skillinstall.js';
import { parseNow } from '../dist/storage/retention.js';

const NOW = '2026-10-27T12:00:00.000Z';
const at = (days) => si.iso(parseNow(NOW) + days * si.DAY_MS);
const home = () => mkdtempSync(join(tmpdir(), 'skillinstall-'));
const target = (h, name) => join(sf.skillsRoot(h), name);

const draft = (name) =>
  `---\nname: ${name}\ndescription: Does ${name}. Use when ${name} is asked.\n---\n\n` +
  '## When to use\n\nWhen asked.\n\n## Steps\n\n1. Do it [job1/U1].\n\n## Pitfalls\n\nNone.\n\n## Example\n\nx\n';

function record(name, successes = 6, o = {}) {
  const bar = o.bar ?? 3;
  const rec = {
    auto_bar: 2 * bar,
    auto_eligible: o.autoEligible ?? successes >= 2 * bar,
    bar,
    eligible: successes >= bar,
    evidence: Array.from({ length: successes }, (_, i) => ({
      commits: i === 0 ? ['feat: a (#1)'] : [],
      failure: null,
      id: `job1/U${i + 1}`,
      ok: true,
      paths: ['src/a.py'],
      prompt: 'p'.repeat(120),
      repo: '/r/.git',
      signals: { commit: true, tests: false },
      source: 'shiftwork',
      tools: ['Read', 'Edit'],
      ts: o.ts ?? '2026-01-01T00:00:00Z',
    })),
    id: `c-${name}`,
    keywords: Array.from({ length: 20 }, (_, i) => `k${i}`),
    level: o.level ?? 'user',
    members: successes,
    pitfalls: [],
    repos: [],
    source: 'shiftwork',
    status: o.status ?? 'pending',
    steps: [],
    successes,
    top: o.top ?? null,
  };
  if (o.okDraft !== false) rec.draft = si.draftEntry('endpoint m', draft(name), NOW);
  return rec;
}

const files = (dir) => {
  const out = {};
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[relative(dir, p).split(sep).join('/')] = readFileSync(p).toString('base64');
    }
  };
  walk(dir);
  return out;
};

const throwsSentence = (fn, re) =>
  assert.throws(fn, (e) => e instanceof si.InstallError && re.test(e.message));

// AMENDED job73 C13b: automatic installs are OFF by default in 0.37.0, so the tests of the
// auto rule opt in explicitly (unset used to mean on)
process.env[si.AUTO_ENV] = 'on';

test('install stamps, writes and records', () => {
  const h = home();
  const rec = record('fixing-a');
  const got = si.install(rec, draft('fixing-a'), null, h, NOW, true);
  const text = readFileSync(join(target(h, 'fixing-a'), 'SKILL.md'), 'utf8');
  const doc = sf.parseSkill(text);
  assert.equal(doc.metadata['bantamkit-generated-by'], 'bantamkit');
  assert.deepEqual(doc.metadata['bantamkit-evidence'].split(',').slice(0, 2), ['job1/U1', 'job1/U2']);
  assert.equal(doc.metadata['bantamkit-keywords'].split(',').length, si.KEYWORDS_MAX);
  assert.equal(doc.metadata['bantamkit-version'], '1');
  assert.equal(doc.metadata['bantamkit-cluster'], 'c-fixing-a');
  assert.equal(sf.isEdited(text), false);
  const state = sf.readState(h);
  const entry = state.skills['fixing-a'];
  assert.equal(entry.probation_until, at(30));
  assert.equal(entry.sha256, doc.metadata['bantamkit-sha256']);
  assert.deepEqual(entry.versions, { 1: { false_fires: 0, injects: 0, successes: 0, uses: 0 } });
  assert.deepEqual(state.auto_dates, ['2026-10-27']);
  assert.equal(rec.status, 'installed');
  assert.equal(got.event, 'installed skill fixing-a');
});

test('an approved install has no probation', () => {
  const h = home();
  si.install(record('fixing-a'), draft('fixing-a'), null, h, NOW, false);
  assert.equal('probation_until' in sf.readState(h).skills['fixing-a'], false);
  assert.equal('auto_dates' in sf.readState(h), false);
});

test('evidence cuts prompts by level and keeps commit subjects whole; X4-clean', () => {
  const h = home();
  const rec = record('fixing-a', 6, { level: 'project', top: join(h, 'repo') });
  const user = si.evidenceMarkdown(rec, 'fixing-a', 'user');
  const project = si.evidenceMarkdown(rec, 'fixing-a', 'project');
  assert.ok(user.includes(`  > ${'p'.repeat(120)}`));
  assert.ok(project.includes(`  > ${'p'.repeat(80)}\n`) && !project.includes('p'.repeat(81)));
  assert.ok(project.includes('  - feat: a (#1)'));
  si.install(rec, draft('fixing-a'), null, h, NOW, false);
  assert.equal(readFileSync(join(h, 'repo', '.bantamkit', 'skills', 'fixing-a', 'references', 'evidence.md'), 'utf8'), project);
  const planted = record('fixing-a');
  planted.evidence[0].tool_result = 'PLANTED';
  planted.result = 'PLANTED';
  assert.equal(si.evidenceMarkdown(planted, 'fixing-a', 'user').includes('PLANTED'), false);
});

test('install refusals', () => {
  const h = home();
  throwsSentence(() => si.install(record('fixing-a', 6, { level: 'project' }), draft('fixing-a'), null, h, NOW, true), /names no project/);
  throwsSentence(() => si.install(record('fixing-a'), draft('fixing-a'), 'global', h, NOW, true), /^level must be project or user$/);
  throwsSentence(() => si.install(record('x'), '---\nname: x\ndescription: d\n---\n', null, h, NOW, true), /## Steps is missing/);
  si.install(record('fixing-a'), draft('fixing-a'), null, h, NOW, false);
  throwsSentence(() => si.install(record('fixing-a'), draft('fixing-a'), null, h, NOW, false), /is already installed/);
});

test('a failed rename leaves nothing', () => {
  for (const seam of ['first', 'second']) {
    const h = home();
    const saved = sf.seams.rename;
    let calls = 0;
    sf.seams.rename = (s, d) => {
      calls += 1;
      if (seam === 'first' || calls === 2) throw new Error('injected');
      saved(s, d);
    };
    try {
      assert.throws(() => si.install(record('fixing-a'), draft('fixing-a'), null, h, NOW, true), /injected/);
    } finally {
      sf.seams.rename = saved;
    }
    assert.equal(existsSync(target(h, 'fixing-a')), false);
    assert.deepEqual(sf.readState(h).skills, {});
    const b = join(sf.backupRoot(h), 'fixing-a');
    assert.ok(!existsSync(b) || readdirSync(b).length === 0);
    assert.ok(!existsSync(sf.skillsRoot(h)) || readdirSync(sf.skillsRoot(h)).every((n) => !n.startsWith('fixing-a.')));
  }
});

test('autoStep installs at twice the bar, not at the bar', () => {
  const h = home();
  const state = sf.readState(h);
  assert.deepEqual(si.autoStep({ clusters: [record('at-bar', 3), record('one-below', 5)] }, state, h, NOW), []);
  const props = { clusters: [record('at-auto', 6)] };
  assert.deepEqual(si.autoStep(props, state, h, NOW), ['installed skill at-auto']);
  assert.equal(props.clusters[0].status, 'installed');
  assert.ok('at-auto' in state.skills);
});

test('autoStep needs a passed draft and an open status', () => {
  const h = home();
  const failed = record('gate-failed');
  failed.draft.ok = false;
  const props = {
    clusters: [record('no-draft', 6, { okDraft: false }), record('rejected', 6, { status: 'rejected' }), record('installed', 6, { status: 'installed' }), failed],
  };
  assert.deepEqual(si.autoStep(props, sf.readState(h), h, NOW), []);
  assert.equal(existsSync(sf.skillsRoot(h)), false);
});

test('one a day, the second the next day; best first, then oldest', () => {
  const h = home();
  const state = sf.readState(h);
  const props = { clusters: [record('first', 8), record('second', 7)] };
  assert.deepEqual(si.autoStep(props, state, h, NOW), ['installed skill first']);
  assert.deepEqual(si.autoStep(props, state, h, '2026-10-27T23:59:59.999Z'), []);
  assert.deepEqual(si.autoStep(props, state, h, at(1)), ['installed skill second']);
  const h2 = home();
  const props2 = { clusters: [record('newer', 6, { ts: '2026-02-01T00:00:00Z' }), record('older', 6, { ts: '2026-01-01T00:00:00Z' })] };
  assert.deepEqual(si.autoStep(props2, sf.readState(h2), h2, NOW), ['installed skill older']);
});

test('five live, the sixth waits', () => {
  const h = home();
  const state = sf.readState(h);
  const names = 'abcdef'.split('').map((c) => `skill-${c}`);
  names.slice(0, 5).forEach((n, i) => assert.deepEqual(si.autoStep({ clusters: [record(n)] }, state, h, at(i)), [`installed skill ${n}`]));
  assert.deepEqual(si.autoStep({ clusters: [record(names[5])] }, state, h, at(5)), []);
  si.undo('skill-a', h);
  assert.deepEqual(si.autoStep({ clusters: [record(names[5])] }, sf.readState(h), h, at(6)), ['installed skill skill-f']);
});

test('BANTAMKIT_SKILL_AUTO off', () => {
  for (const value of ['off', 'OFF', ' 0 ', 'false', 'no']) {
    const h = home();
    process.env[si.AUTO_ENV] = value;
    try {
      assert.deepEqual(si.autoStep({ clusters: [record('a-b')] }, sf.readState(h), h, NOW), []);
    } finally {
      process.env[si.AUTO_ENV] = 'on';
    }
  }
});

test('BANTAMKIT_SKILL_AUTO is off by default and on an unknown value (0.37.0)', () => {
  for (const value of [undefined, '', 'banana', 'enabled', 'on please', ' ']) {
    const h = home();
    if (value === undefined) delete process.env[si.AUTO_ENV];
    else process.env[si.AUTO_ENV] = value;
    try {
      assert.equal(si.autoEnabled(), false);
      const props = { clusters: [record('a-b')] };
      assert.deepEqual(si.autoStep(props, sf.readState(h), h, NOW), []);
      assert.equal(props.clusters[0].status, 'pending');
      assert.equal(existsSync(join(sf.skillsRoot(h), 'a-b')), false);
    } finally {
      process.env[si.AUTO_ENV] = 'on';
    }
  }
});

test('BANTAMKIT_SKILL_AUTO opt-in spellings', () => {
  for (const value of ['on', ' ON ', '1', 'true', 'True', 'yes', 'YES']) {
    const h = home();
    process.env[si.AUTO_ENV] = value;
    try {
      assert.equal(si.autoEnabled(), true);
      assert.deepEqual(si.autoStep({ clusters: [record('a-b')] }, sf.readState(h), h, NOW), ['installed skill a-b']);
    } finally {
      process.env[si.AUTO_ENV] = 'on';
    }
  }
});

test('a refused candidate is failed and the next is tried', () => {
  const h = home();
  mkdirSync(join(sf.skillsRoot(h), 'taken'), { recursive: true });
  const props = { clusters: [record('taken', 8), record('free', 7)] };
  assert.deepEqual(si.autoStep(props, sf.readState(h), h, NOW), ['installed skill free']);
  assert.deepEqual(props.clusters.map((r) => r.status), ['failed', 'installed']);
});

const installed = (h) => {
  const state = sf.readState(h);
  si.autoStep({ clusters: [record('fixing-a')] }, state, h, NOW);
  return state;
};

test('probation day 29 kept, day 30 removed, undo restores byte for byte', () => {
  const h = home();
  const state = installed(h);
  const t = target(h, 'fixing-a');
  const before = files(t);
  assert.deepEqual(si.probationStep(state, {}, h, at(29)), []);
  assert.ok(statSync(t).isDirectory());
  assert.deepEqual(si.probationStep(state, {}, h, at(30)), ['removed unused skill fixing-a']);
  assert.equal(existsSync(t), false);
  assert.equal('fixing-a' in state.skills, false);
  assert.equal(si.undo('fixing-a', h), 'restored fixing-a from its backup of 20261126T120000.000Z');
  assert.deepEqual(files(t), before);
  assert.equal('probation_until' in sf.readState(h).skills['fixing-a'], false);
  assert.ok(si.undo('fixing-a', h).startsWith('removed fixing-a; it did not exist before'));
  assert.equal(existsSync(t), false);
  assert.deepEqual(sf.readState(h).skills, {});
});

test('a removal that fails leaves the ones before it out of the state (#316 J105-PT112)', () => {
  const h = home();
  const state = sf.readState(h);
  si.autoStep({ clusters: [record('fixing-a')] }, state, h, NOW);
  si.autoStep({ clusters: [record('fixing-b')] }, state, h, at(1)); // one a day
  assert.deepEqual(Object.keys(state.skills).sort(), ['fixing-a', 'fixing-b']);
  const { rename } = sf.seams;
  sf.seams.rename = (src, dst) => {
    if (basename(dirname(dst)) === 'fixing-b') throw Object.assign(new Error('injected'), { code: 'EACCES' });
    rename(src, dst);
  };
  try {
    assert.throws(() => si.probationStep(state, {}, h, at(31)), /injected/);
  } finally {
    sf.seams.rename = rename;
  }
  assert.equal(existsSync(target(h, 'fixing-a')), false);
  assert.ok(existsSync(target(h, 'fixing-b')));
  const now = sf.readState(h);
  assert.deepEqual([Object.keys(now.skills), Object.keys(now.removed)], [['fixing-b'], ['fixing-a']]);
  assert.deepEqual(si.probationStep(now, {}, h, at(31)), ['removed unused skill fixing-b']);
  assert.deepEqual(sf.readState(h), now);
  assert.deepEqual(Object.keys(now.removed).sort(), ['fixing-a', 'fixing-b']);
});

test('probation day 30 edited is proposed, never deleted', () => {
  const h = home();
  const state = installed(h);
  const skill = join(target(h, 'fixing-a'), 'SKILL.md');
  writeFileSync(skill, readFileSync(skill, 'utf8').replace('When asked.', 'When I ask.'));
  assert.deepEqual(si.probationStep(state, {}, h, at(30)), ['proposed removing edited skill fixing-a']);
  assert.ok(existsSync(skill));
  const entry = sf.readState(h).skills['fixing-a'];
  assert.deepEqual(entry.proposal, { at: at(30), kind: 'remove', status: 'pending' });
  assert.equal('probation_until' in entry, false);
  assert.deepEqual(si.probationStep(state, {}, h, at(60)), []);
});

test('a use leaves probation for good', () => {
  const h = home();
  const state = installed(h);
  assert.deepEqual(si.probationStep(state, { 'fixing-a': 1 }, h, at(10)), []);
  assert.equal('probation_until' in state.skills['fixing-a'], false);
  assert.deepEqual(si.probationStep(state, {}, h, at(90)), []);
  assert.ok(statSync(target(h, 'fixing-a')).isDirectory());
});

test('undo removes no folder but the one of its skill, whatever the state file says', () => {
  const h = home();
  installed(h);
  const file = join(h, '.bantamkit', 'skills-state.json');
  const wrong = [join(h, 'victim'), join(h, 'victim', '.bantamkit', 'skills', 'other'), join(h, 'fixing-a'), join(h, '.claude', 'skills', 'fixing-a')];
  for (const place of wrong) {
    mkdirSync(place, { recursive: true });
    writeFileSync(join(place, 'keep'), 'k');
    const state = JSON.parse(readFileSync(file, 'utf8'));
    state.skills['fixing-a'].path = place;
    writeFileSync(file, JSON.stringify(state));
    assert.throws(() => si.undo('fixing-a', h), /is not the folder of the skill fixing-a, so it was left as it is$/);
    assert.ok(existsSync(join(place, 'keep')), place);
  }
});

test('undo right after an install removes it', () => {
  const h = home();
  installed(h);
  assert.equal(si.undo('fixing-a', h), 'removed fixing-a; it did not exist before 20261027T120000.000Z');
  assert.equal(existsSync(target(h, 'fixing-a')), false);
  assert.deepEqual(sf.readState(h).skills, {});
  throwsSentence(() => si.undo('fixing-a', h), /^no skill named 'fixing-a' is installed$/);
});

test('constants', () => {
  assert.deepEqual([si.AUTO_PER_DAY, si.AUTO_LIVE_MAX, si.PROBATION_DAYS], [1, 5, 30]);
  assert.deepEqual([si.KEYWORDS_MAX, si.EVIDENCE_PROJECT_CHARS, si.EVIDENCE_USER_CHARS], [16, 80, 500]);
});

// ------------------------------------------------------------ trigger phrases (#301 Task 4)

const liveText = (h, name) => readFileSync(join(target(h, name), 'SKILL.md'), 'utf8');

test('triggers key', () => {
  assert.equal(si.TRIGGERS_KEY, 'bantamkit-triggers');
});

test('skillText stamps triggers only when present', () => {
  const rec = record('fixing-a', 6, { okDraft: false });
  const withT = si.skillText({ ...rec, triggers: ['merge feature', 'merge feature into'] }, draft('fixing-a'));
  // skillfile renders every metadata value quoted
  assert.ok(withT.includes('bantamkit-triggers: "merge feature|merge feature into"'));
  assert.equal(sf.isEdited(withT), false);
  assert.ok(!si.skillText({ ...rec, triggers: [] }, draft('fixing-a')).includes('bantamkit-triggers'));
  // a record without the key renders byte for byte as it did before #301
  assert.equal(si.skillText(rec, draft('fixing-a')), si.skillText({ ...rec, triggers: [] }, draft('fixing-a')));
});

test("an install writes the record's triggers", () => {
  const h = home();
  const rec = { ...record('fixing-a'), triggers: ['lexer crash', 'fix lexer crash'] };
  si.install(rec, draft('fixing-a'), null, h, NOW, false);
  const meta = sf.parseSkill(liveText(h, 'fixing-a')).metadata;
  assert.equal(meta['bantamkit-triggers'], 'lexer crash|fix lexer crash');
});

const plainInstall = (h) => {
  si.install(record('fixing-a'), draft('fixing-a'), null, h, NOW, false);
  return 'c-fixing-a';
};

test('triggersStep leaves a skill of job units to a person', () => {
  const h = home();
  const doc = { clusters: [{ id: plainInstall(h), source: 'shiftwork', triggers: ['merge feature'] }] };
  assert.deepEqual(si.triggersStep(sf.readState(h), doc, h, at(1)), []);
});

test('triggersStep backfills an unedited install', () => {
  const h = home();
  const cid = plainInstall(h);
  const doc = { clusters: [{ id: cid, triggers: ['merge feature', 'fix lexer crash'] }] };
  const state = sf.readState(h);
  assert.deepEqual(si.triggersStep(state, doc, h, at(1)), ['added triggers to skill fixing-a']);
  const text = liveText(h, 'fixing-a');
  const meta = sf.parseSkill(text).metadata;
  assert.equal(meta['bantamkit-triggers'], 'merge feature|fix lexer crash');
  assert.equal(meta['bantamkit-version'], '2');
  assert.equal(sf.isEdited(text), false);
  // the caller's state is the state written: a later step does not see a hand edit
  const entry = state.skills['fixing-a'];
  assert.equal(entry.sha256, sf.canonicalHash(text));
  assert.equal(entry.version, 2);
  assert.equal(entry.versions['2'].kind, 'auto');
  assert.ok(statSync(join(target(h, 'fixing-a'), 'references', 'history', 'v1.md')).isFile());
  assert.deepEqual(si.triggersStep(sf.readState(h), doc, h, at(2)), []);
});

test('triggersStep runs with auto off', () => {
  const h = home();
  const cid = plainInstall(h);
  const was = process.env[si.AUTO_ENV];
  process.env[si.AUTO_ENV] = 'off';
  try {
    const doc = { clusters: [{ id: cid, triggers: ['merge feature'] }] };
    assert.deepEqual(si.triggersStep(sf.readState(h), doc, h, at(1)), ['added triggers to skill fixing-a']);
  } finally {
    process.env[si.AUTO_ENV] = was;
  }
});

test('triggersStep never touches an edited skill', () => {
  const h = home();
  const cid = plainInstall(h);
  const skill = join(target(h, 'fixing-a'), 'SKILL.md');
  writeFileSync(skill, readFileSync(skill, 'utf8').replace('When asked.', 'When I ask.'));
  const before = readFileSync(skill);
  const doc = { clusters: [{ id: cid, triggers: ['merge feature'] }] };
  assert.deepEqual(si.triggersStep(sf.readState(h), doc, h, at(1)), []);
  assert.ok(readFileSync(skill).equals(before));
});

test('triggersStep skips no record and an empty list', () => {
  const h = home();
  const cid = plainInstall(h);
  const skill = join(target(h, 'fixing-a'), 'SKILL.md');
  const before = readFileSync(skill);
  for (const doc of [
    { clusters: [] },
    { clusters: [{ id: 'c-other', triggers: ['merge feature'] }] },
    { clusters: [{ id: cid, triggers: [] }] },
    { clusters: [{ id: cid }] },
  ]) {
    assert.deepEqual(si.triggersStep(sf.readState(h), doc, h, at(1)), []);
  }
  assert.ok(readFileSync(skill).equals(before));
});

// A flow list and a number: Node's frontmatter reader refuses a block list or any mapping
// nested this deep, so those never reach the id lookup here (the skill is skipped unread).
for (const bad of [' [c-fixing-a]', ' 7']) {
  test(`triggersStep skips a non-string cluster id only (${JSON.stringify(bad)})`, () => {
    // f2 (#301): a list, mapping or number `bantamkit-cluster` is no id; that skill alone is
    // skipped, as the Python step skips it.
    const h = home();
    for (const name of ['fixing-a', 'fixing-b']) si.install(record(name), draft(name), null, h, NOW, false);
    const skill = join(target(h, 'fixing-a'), 'SKILL.md');
    let text = liveText(h, 'fixing-a');
    text = text.replace(/bantamkit-cluster: .*/, `bantamkit-cluster:${bad}`);
    text = text.replace(/bantamkit-sha256: ".*"/, 'bantamkit-sha256: ""');
    text = text.replace('bantamkit-sha256: ""', `bantamkit-sha256: "${sf.canonicalHash(text)}"`);
    assert.notEqual(typeof sf.parseSkill(text).metadata['bantamkit-cluster'], 'string');
    assert.equal(sf.isEdited(text), false);
    writeFileSync(skill, text);
    const state = sf.readState(h);
    state.skills['fixing-a'].sha256 = sf.canonicalHash(text);
    sf.writeState(h, state);
    const doc = {
      clusters: [
        { id: 'c-fixing-a', triggers: ['merge feature'] },
        { id: 'c-fixing-b', triggers: ['fix lexer crash'] },
      ],
    };
    const before = readFileSync(skill);
    assert.deepEqual(si.triggersStep(sf.readState(h), doc, h, at(1)), ['added triggers to skill fixing-b']);
    assert.ok(readFileSync(skill).equals(before));
  });
}

test('a backfill on probation day 30 is still removed as unused', () => {
  const h = home();
  const state = installed(h);
  const doc = { clusters: [{ id: 'c-fixing-a', triggers: ['merge feature'] }] };
  assert.deepEqual(si.triggersStep(state, doc, h, at(30)), ['added triggers to skill fixing-a']);
  assert.deepEqual(si.probationStep(state, {}, h, at(30)), ['removed unused skill fixing-a']);
});
// J94-8P: `appendToSection` (one pass), `evidenceMarkdown` (each field read once), `clean` (factfile's
// `wellFormed` for a string) and `cut` (`pyCut`) answer as before on the edges their new forms could
// get wrong (Node's answers at e3e5c2aa); mirrored in test_skillinstall.py.
test('the J94-8P respellings of the installer answer as before on their edges', () => {
  const B = '# T\n\n## Steps\n\n1. a\n\n## Pitfalls\n\n- p\n';
  const cases = [
    [B, '## Steps', ['2. b']],
    [B, '## Pitfalls', ['- q']],
    [B, '## When to use', ['x']],
    ['## Steps\n## Pitfalls\n- p', '## Steps', ['1. a']],
    ['## Steps \t\n\n  None.  \n\n## Pitfalls\n', '## Steps', ['1. a', '2. b']],
    ['## Steps\n\nNone.\nx\n', '## Steps', ['1. a']],
    ['## Steps\n#x\n### deep\n#\t\n1. a\n', '## Steps', ['2. b']],
    ['## Steps\n1. a\n#', '## Steps', ['2. b']],
    ['x\n## Steps\n1. a\n   \n\t\n## Next\n', '## Steps', ['2. b']],
    ['', '## Steps', ['1. a']],
    ['## Steps\n\n1. a\n## Steps\n\n1. z\n', '## Steps', ['2. b']],
  ];
  assert.deepEqual(
    cases.map(([b, h, l]) => si.appendToSection(b, h, l)),
    [
    "# T\n\n## Steps\n\n1. a\n2. b\n\n## Pitfalls\n\n- p\n",
    "# T\n\n## Steps\n\n1. a\n\n## Pitfalls\n\n- p\n- q\n",
    "# T\n\n## Steps\n\n1. a\n\n## Pitfalls\n\n- p\n\n## When to use\n\nx",
    "## Steps\n\n1. a\n\n## Pitfalls\n- p",
    "## Steps \t\n\n1. a\n2. b\n\n## Pitfalls\n",
    "## Steps\n\nNone.\nx\n1. a\n",
    "## Steps\n#x\n### deep\n2. b\n\n#\t\n1. a\n",
    "## Steps\n1. a\n2. b\n\n#",
    "x\n## Steps\n1. a\n2. b\n   \n\t\n## Next\n",
    "## Steps\n\n1. a",
    "## Steps\n\n1. a\n2. b\n\n## Steps\n\n1. z\n"
  ],
  );
  const evidence = [
    {
      id: 'e1',
      ok: true,
      ts: 't',
      signals: { b: true, a: true, c: false },
      tools: ['T'],
      paths: ['p'],
      commits: ['c1'],
      failure: 'corrected in the next turn: no\ud800',
      prompt: 'x'.repeat(10),
    },
    { id: '', ok: false },
    { id: 5 },
    'junk',
    { id: 'e2', ok: null, failure: '', prompt: '' },
    { id: 'e3', failure: 3, prompt: 7, ts: 9, signals: [] },
  ];
  const cl = { id: 'c\ud800', source: 's', successes: 2, members: 3, evidence };
  assert.deepEqual(
    si.evidenceMarkdown(cl, 'n\udc00', 'user').split('\n'),
    [
    "# Evidence: n\ufffd",
    "",
    "Cluster `c\ufffd` (s): 2 successful of 3 pieces of work, user level.",
    "Every step in SKILL.md cites one of the ids below. Prompts are cut to 500 characters.",
    "",
    "## e1",
    "",
    "- Result: success",
    "- Time: t",
    "- Signals: a, b",
    "- Tools: T",
    "- Paths: `p`",
    "- Commits:",
    "  - c1",
    "- Failure: corrected in the next turn: no\ufffd",
    "- Prompt:",
    "",
    "  > xxxxxxxxxx",
    "",
    "## e2",
    "",
    "- Result: not known",
    "- Time: not known",
    "- Signals: none",
    "- Tools: none",
    "- Paths: none",
    "",
    "## e3",
    "",
    "- Result: not known",
    "- Time: not known",
    "- Signals: none",
    "- Tools: none",
    "- Paths: none",
    ""
  ],
  );
  assert.deepEqual(si.evidenceMarkdown({ evidence: 'x' }, 'n', 'project').split('\n'), ["# Evidence: n", "", "Cluster `` (): 0 successful of 0 pieces of work, project level.", "Every step in SKILL.md cites one of the ids below. Prompts are cut to 80 characters.", ""]);
  assert.equal(si.pitfallLine('e\ud800', 'corrected in the next turn:  a\nb'), "- [e\ufffd] a");
  // A shape the types exclude keeps Node's TypeError (the `s.replace` of the old `clean`).
  assert.throws(() => si.pitfallLine(5, 'x'), { name: 'TypeError', message: 's.replace is not a function' });
  assert.throws(() => si.evidenceMarkdown({}, 5, 'user'), { name: 'TypeError', message: 's.replace is not a function' });
});
