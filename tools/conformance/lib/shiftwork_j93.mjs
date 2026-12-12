/**
 * #316 G5 prep (J93-1): the shift-work module's paths no session reaches, and every input on which
 * the hand-written Python and the TypeScript port disagree today, Python against Node.
 *
 * WHY A SECOND HARNESS. `suites/shiftwork.mjs` drives whole sessions and cannot see two things G5
 * needs. (1) What is RAISED: its Python half crashes on an exception and its Node half crashes on
 * one, so an input that makes one side raise and the other answer was unrepresentable, and G5
 * generates Python from the TypeScript, so whichever of the two behaviours the port has becomes the
 * shipped Python one. (2) Setup the session list has no verbs for: a planted lock of a given age, a
 * symlink loop for a checkpoint, a draft call. The `j93` op of `ref/shiftwork_ref.py` and `j93Run`
 * below are the same loop on each side: set the directory up, run each call, and record what it
 * answered or raised plus every file under the directory.
 *
 * TWO KINDS OF SPEC, both run through one list so the sides always see the same bytes:
 *   - `agree`: the answers must be identical (the whole step, files included), and `pins` hold the
 *     answer as a literal per side, so a sentence both runtimes changed together still fails.
 *   - `unruled`: the sides differ, `why` says how, and nothing here fixes it. The suite pushes a
 *     `ruling: UNRULED DIVERGENCE` case (required to differ: it goes red the day the sides agree)
 *     and per-side literals (red the day either side moves). The orchestrator rules each one.
 *     J93-2 settled all 46 J93-1 pinned: 45 are `agree` specs named `settled/...`, and one is
 *   - `ruled`: as `unruled`, but the difference is a documented ruling (`docs/porting.md`); the
 *     `ruling:` case carries the ruling's text instead of UNRULED's.
 *
 * The raised CLASS is compared after the port's `Py` prefix is dropped (`PyUnicodeDecodeError` is
 * `UnicodeDecodeError`), and the raised MESSAGE only for an `agree` spec: CPython's and V8's own
 * texts for NUL bytes, recursion and the like are not ours to pin across Python and Node releases,
 * so a literal pin for a raise names the class alone.
 *
 * POSIX only: the specs plant symlinks and read modes the way the `shiftwork` suite's own symlink
 * session does, and that session is withheld on win32 for the same reason.
 */
import fs, { mkdirSync, readFileSync, readdirSync, lstatSync, readlinkSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { hostname } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pathToFileURL } from 'node:url';

/**
 * The literal answers, per spec: `{ name: [[step, brief], ...] }` for an `agree` spec (the sentence
 * or raise both sides gave, read off the reference at 9da1083a and checked by eye) and
 * `{ name: [[step, pythonBrief, nodeBrief], ...] }` for an `unruled` or `ruled` one. Steps whose answer is
 * not a sentence, and sentences that carry an errno (its number differs by OS), are not pinned:
 * the differential compares them. A `pythonBrief` that moves with the CPython version is an object
 * keyed `<=X.Y` / `>=X.Y` (`perInterpreter`, J93-RF: the 20,000-deep checkpoint).
 */
const PINS = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'shiftwork_j93.pins.json'), 'utf8'));

export const UNRULED = 'UNRULED DIVERGENCE (J93-1): not ruled in docs/porting.md and not fixed; ';
/** The `PROBE_TIMEOUT_S` of both runtimes: the slow spec below runs one probe past it. */
export const PROBE_TIMEOUT_S = 30;

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const J = (v) => b64(JSON.stringify(v));
const NOW = 1755930000;

// ====================================================================================== documents

const unit = (id, role, over = {}) => ({
  id,
  title: id,
  brief_path: `briefs/${id}.md`,
  status: 'todo',
  role,
  depends_on: [],
  verify: 'true',
  ...over,
});
const SHA = 'a'.repeat(40);

function baseDoc(over = {}) {
  return {
    version: 1,
    job: { id: 'job93-probe', goal: 'g', done_definition: 'd', constraints: ['c1'], agreements: ['a1'] },
    plan: {
      cursor: 'N1',
      units: [unit('N1', 'implementer'), unit('N2', 'reviewer', { depends_on: ['N1'] }), unit('N3', 'planner', { status: 'blocked' })],
    },
    state: { repo: { branch: 'b', head_sha: 'abc1234', dirty: false }, artifacts: [], external: [] },
    history: [],
    retro: [],
    handoff: { next_action: 'go', open_questions: [], do_not: [] },
    ...over,
  };
}
const withJob = (job) => baseDoc({ job: { id: 'j', goal: 'g', done_definition: 'd', constraints: ['c'], ...job } });
const raw = (d) => `${JSON.stringify(d, null, 2)}\n`;

/** An investigation: R1 (a run) -> R2 (its replay) -> V1 (reviews both) -> C1 (concludes). */
const investigation = () =>
  baseDoc({
    job: {
      id: 'inv', goal: 'g', done_definition: 'd', constraints: ['c'], kind: 'investigation',
      hypotheses: [{ id: 'H1', claim: 'c', falsified_by: 'f' }, { id: 'H2', claim: 'c2', falsified_by: 'f2' }],
    },
    plan: {
      cursor: 'R1',
      units: [
        unit('R1', 'implementer', { tests: ['H1'], procedure: 'p' }),
        unit('R2', 'reviewer', { replay_of: 'R1', procedure: 'p', depends_on: ['R1'] }),
        unit('V1', 'planner', { reviews: ['R1', 'R2'], depends_on: ['R1', 'R2'] }),
        unit('C1', 'planner', { concludes: true, depends_on: ['V1'] }),
      ],
    },
  });
/** An experimentation job: two candidates and a validator of the first. */
const experiment = () =>
  baseDoc({
    job: {
      id: 'exp', goal: 'g', done_definition: 'd', constraints: ['c'], kind: 'experimentation',
      experiment: { objective: 'o', direction: 'minimize', base_sha: SHA, harness: 'h', concurrency_cap: 2, candidate_budget: { tokens: 100 } },
    },
    plan: {
      cursor: 'K1',
      units: [
        unit('K1', 'implementer', { candidate: { workspace: 'w', author_role: 'implementer' } }),
        unit('K2', 'implementer', { candidate: { workspace: 'w2', author_role: 'implementer' } }),
        unit('V1', 'reviewer', { reviews: ['K1'], depends_on: ['K1'] }),
      ],
    },
  });
const budgeted = () => withJob({ budget: { tokens: 100000, units: 10 } });

// ===================================================================================== call verbs

const IN = (unitId = null) => ({ fn: 'clock_in', now: NOW, ...(unitId === null ? {} : { unit_id: unitId }) });
const OUT = (id = 'N1', status = 'done', over = {}) => ({
  fn: 'clock_out',
  unit: id,
  status,
  now: NOW,
  history_entry: J({ unit: id, outcome: 'done' }),
  ...over,
});
const WRITE = (path, content) => ({ fn: 'write', path, content: b64(content) });
const AGED = (path, secondsOld) => ({ fn: 'utime', path, t: NOW - secondsOld });
/** J101-1: `secondsOld` before the REAL clock (AGED is before the fixed NOW, years ago). */
const AGO = (path, secondsOld) => ({ fn: 'utime', path, ago: secondsOld });
const ST = () => ({ fn: 'status' });
const PL = () => ({ fn: 'plan' });

// ============================================================================================ specs

/**
 * `{ name, files, calls, target?, agree | unruled | ruled }`. Its pins are in `PINS` above; `brief()` below says
 * what a brief is.
 * `target` may contain `@DIR@`, replaced by the case's directory on both sides.
 */
const specs = [];
const add = (spec) => specs.push(spec);
const ckpt = (doc) => ({ 'checkpoint.json': b64(typeof doc === 'string' ? doc : raw(doc)) });

// ---- agree: the follow-up refusals no session reached (the role sentence, and the id and brief arms)
{
  const roled = withJob({ roles: { implementer: ['m1'], reviewer: ['m2'] } });
  const fu = (name, items, doc = baseDoc()) =>
    add({
      name: `follow-up/${name}`,
      files: { ...ckpt(doc), 'briefs/F1.md': b64('x\n'), 'briefs/sub/F2.md': b64('y\n') },
      calls: [OUT('N1', 'done', { follow_ups: J(items), ...(doc === roled ? { accounting: J({ tokens: 1, duration_ms: 1, model: 'm1' }) } : {}) })],
      agree: true,
    });
  const good = { id: 'F1', title: 'f one', brief_path: 'briefs/F1.md', role: 'implementer' };
  fu('ok', [good]);
  fu('role-undeclared', [{ ...good, role: 'planner' }], roled);
  fu('role-missing', [{ ...good, role: undefined }], roled);
  fu('role-number', [{ ...good, role: 5 }], roled);
  fu('role-declared-second-undeclared', [good, { id: 'F2', title: 't', brief_path: 'briefs/sub/F2.md', role: 'planner' }], roled);
  fu('id-number', [{ ...good, id: 5 }]);
  fu('id-null', [{ ...good, id: null }]);
  fu('id-missing', [{ ...good, id: undefined }]);
  fu('id-existing-unit', [{ ...good, id: 'N2' }]);
  fu('id-twice', [good, good]);
  fu('id-empty', [{ ...good, id: '' }]);
  fu('id-lone-surrogate', [{ ...good, id: 'F\ud800x' }]);
  fu('title-missing', [{ ...good, title: undefined }]);
  fu('title-number', [{ ...good, title: 5 }]);
  fu('brief-missing', [{ ...good, brief_path: undefined }]);
  fu('brief-number', [{ ...good, brief_path: 5 }]);
  fu('brief-empty', [{ ...good, brief_path: '' }]);
  fu('brief-directory', [{ ...good, brief_path: 'briefs' }]);
  fu('brief-absent', [{ ...good, brief_path: 'briefs/nope.md' }]);
  fu('brief-dotdot', [{ ...good, brief_path: 'briefs/sub/../F1.md' }]);
  fu('brief-above-root', [{ ...good, brief_path: '../briefs/F1.md' }]);
  fu('depends-unknown', [{ ...good, depends_on: ['nope'] }]);
  fu('depends-cycle', [{ ...good, depends_on: ['F2'] }, { id: 'F2', title: 't', brief_path: 'briefs/sub/F2.md', role: 'implementer', depends_on: ['F1'] }]);
  fu('depends-number-item', [{ ...good, depends_on: [5] }]);
  fu('verify-number', [{ ...good, verify: 5 }]);
  fu('touches-list', [{ ...good, touches: ['a', 'b'] }]);
  fu('extra-key', [{ ...good, extra: 1 }]);
  fu('two-with-dependency', [good, { id: 'F2', title: 't', brief_path: 'briefs/sub/F2.md', role: 'reviewer', depends_on: ['F1'] }], roled);
  fu('empty-list', []);
  fu('empty-object-item', [{}]);
}

// ---- agree: the lock, the realpath and the write failure arms the session list does not reach
add({
  name: 'lock/stale-file-is-taken-over',
  files: ckpt(baseDoc()),
  calls: [WRITE('checkpoint.json.lock', '999999\n'), AGED('checkpoint.json.lock', 100), OUT()],
  agree: true,
});
add({
  name: 'lock/stale-empty-file-is-taken-over',
  files: ckpt(baseDoc()),
  calls: [WRITE('checkpoint.json.lock', ''), AGED('checkpoint.json.lock', 100), OUT()],
  agree: true,
});
add({
  name: 'lock/stale-symlink-to-a-stale-file',
  files: ckpt(baseDoc()),
  // J101-1: the stale lock's holder is a reaped child (0.40.x-shaped), not pid 1, which is alive and
  // so, since #351 item 2, keeps a 0.40.x lock for ten stale windows
  calls: [{ fn: 'lock', path: 'real.lock', pid: 'dead', host: 'none' }, AGED('real.lock', 100), { fn: 'symlink', to: 'real.lock', link: 'checkpoint.json.lock' }, OUT()],
  agree: true,
});
add({
  name: 'lock/killed-writer-leftovers-are-ignored',
  files: ckpt(baseDoc()),
  // J101-1: since #351 item 6 a killed writer's temp is removed under the lock when its pid is
  // gone or it is older than the window; aged here so the answer does not hang on whether some
  // process on the host happens to have pid 4242
  calls: [WRITE('checkpoint.json.4242.deadbeef.tmp', '{"half":'), AGED('checkpoint.json.4242.deadbeef.tmp', 100), WRITE('checkpoint.json.lock', '4242\n'), AGED('checkpoint.json.lock', 100), OUT(), ST()],
  agree: true,
});
add({
  name: 'realpath/symlink-loop-checkpoint',
  files: {},
  target: '@DIR@/loop.json',
  calls: [{ fn: 'symlink', to: '@DIR@/loop.json', link: 'loop.json' }, ST(), PL(), IN(), OUT()],
  agree: true,
});
add({
  name: 'realpath/dangling-symlink-checkpoint',
  files: {},
  target: '@DIR@/dang.json',
  calls: [{ fn: 'symlink', to: '@DIR@/nope.json', link: 'dang.json' }, ST(), IN(), OUT()],
  agree: true,
});
add({
  name: 'log/is-a-directory',
  files: ckpt(baseDoc()),
  calls: [{ fn: 'mkdir', path: 'checkpoint.json.log.jsonl' }, IN(), OUT(), ST()],
  agree: true,
});
add({
  name: 'log/is-a-dangling-symlink',
  files: ckpt(baseDoc()),
  calls: [{ fn: 'symlink', to: '/nonexistent/dir/x', link: 'checkpoint.json.log.jsonl' }, IN(), OUT()],
  agree: true,
});

// ---- agree: a torn, odd or hostile checkpoint, on every tool that reads one
{
  const good = raw(baseDoc());
  const gb = Buffer.from(good);
  const torn = {
    'empty': Buffer.alloc(0),
    'whitespace': Buffer.from('  \n'),
    'truncated-half': gb.subarray(0, gb.length >> 1),
    'truncated-last-byte': gb.subarray(0, gb.length - 1),
    'bom': Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), gb]),
    'crlf': Buffer.from(good.replace(/\n/g, '\r\n')),
    'nul-in-a-string': Buffer.from(good.replace('"b"', '"b\u0000"')),
    'raw-nul-byte': Buffer.concat([gb.subarray(0, 40), Buffer.from([0]), gb.subarray(40)]),
    'trailing-object': Buffer.from(`${good}{}`),
    'top-level-array': Buffer.from('[]'),
    'top-level-null': Buffer.from('null'),
    'nan-version': Buffer.from(good.replace('"version": 1', '"version": NaN')),
    'version-1.0': Buffer.from(good.replace('"version": 1', '"version": 1.0')),
    'version-true': Buffer.from(good.replace('"version": 1', '"version": true')),
    'duplicate-key': Buffer.from(good.replace('"version": 1,', '"version": 1, "version": 2,')),
    'invalid-utf8': Buffer.concat([gb.subarray(0, 60), Buffer.from([0xff, 0xfe]), gb.subarray(60)]),
    'lone-surrogate-escape': Buffer.from(good.replace('"goal": "g"', '"goal": "\\ud800"')),
    'raw-cesu-surrogate': Buffer.concat([Buffer.from(good.slice(0, 60)), Buffer.from([0xed, 0xa0, 0x80]), Buffer.from(good.slice(60))]),
    'big-exponent': Buffer.from(good.replace('"version": 1', '"version": 1e999')),
    'big-integer': Buffer.from(good.replace('"version": 1', '"version": 100000000000000000000000000000')),
    'single-quotes': Buffer.from(good.replace(/"/g, "'")),
    'nested-500-arrays': Buffer.from(`${'['.repeat(500)}${']'.repeat(500)}`),
    'line-separator-in-a-string': Buffer.from(good.replace('"goal": "g"', '"goal": "g\u2028h"')),
    'invalid-escape': Buffer.from(good.replace('"goal": "g"', '"goal": "g\\qh"')),
  };
  for (const [label, bytes] of Object.entries(torn)) {
    add({
      name: `torn/${label}`,
      files: { 'checkpoint.json': bytes.toString('base64') },
      calls: [ST(), PL(), IN(), OUT('N1', 'done', { accounting: J({ tokens: 1, duration_ms: 1 }) })],
      agree: true,
    });
  }
}

// ---- agree: a ledger a person has edited, and a unit id or note the JSON carries by escape
{
  const logCase = (name, log, calls) => add({ name: `ledger/${name}`, files: { ...ckpt(baseDoc()), 'checkpoint.json.log.jsonl': Buffer.from(log).toString('base64') }, calls, agree: true });
  logCase('huge-line-and-nul-lines', `\u0000\u0000\n{"unit":"N1","event":"brief"}\n${'x'.repeat(200000)}\n`, [OUT(), IN()]);
  logCase('crlf-and-a-partial-last-line', '{"unit":"N1","event":"brief"}\r\n{"unit":"N1","ev', [OUT(), IN()]);
  logCase('unicode-line-boundaries', '{"unit":"N1",\u2028"event":"brief"}\n{"unit":"N2","event":"brief"}\u0085{"unit":"N3","event":"brief"}\n', [OUT(), IN('N2')]);
  for (const [label, id] of [['astral', 'U\ud83d\ude00'], ['thai', 'หนึ่ง'], ['nul', 'U\u0000x'], ['lone-surrogate', 'U\ud800x'], ['quote', 'a"b'], ['slash', 'a/b'], ['line-separator', 'U\u2028x'], ['nel', 'U\u0085x'], ['file-separator', 'U\u001cx'], ['five-thousand-long', 'L'.repeat(5000)]]) {
    const d = baseDoc();
    d.plan.cursor = id;
    d.plan.units[0].id = id;
    d.plan.units[1].depends_on = [id];
    add({
      name: `unit-id/${label}`,
      files: ckpt(d),
      calls: [PL(), IN(), OUT(id, 'done', { history_entry: J({ unit: id, outcome: 'done', notes: 'n' }) }), IN(), OUT('N2', 'done'), ST()],
      agree: true,
    });
  }
  for (const [label, note] of [['nul', 'a\u0000b'], ['lone-high', 'a\ud800b'], ['lone-low', 'a\udc00b'], ['astral-2000', '\ud83d\ude00'.repeat(2000)], ['astral-2001', '\ud83d\ude00'.repeat(2001)], ['lone-2000', '\ud800'.repeat(2000)], ['lone-2001', '\ud800'.repeat(2001)], ['pair-split', '\ud83d\ud83d\ude00']]) {
    add({
      name: `note/${label}`,
      files: ckpt(baseDoc()),
      calls: [OUT('N1', 'done', { history_entry: J({ unit: 'N1', outcome: 'done', notes: note }), handoff_patch: J({ next_action: note || 'x' }), accounting: J({ tokens: 1, duration_ms: 1, note }) }), ST()],
      agree: true,
    });
  }
}

// ---- agree: a path the checkpoint can be spelled by
for (const [label, rel, extra] of [
  ['non-ascii-nfc', 'cp-é.json'], ['non-ascii-nfd', 'cp-e\u0301.json'], ['thai', 'เป้า.json'], ['emoji', 'cp-\ud83d\ude00.json'],
  ['backslash-name', 'a\\b.json'], ['drive-like-name', 'C:\\x.json'], ['unc-like-name', '\\\\srv\\share\\cp.json'], ['colon', 'a:b.json'],
  ['no-suffix', 'checkpoint'], ['tmp-suffix', 'cp.tmp'], ['lock-suffix', 'cp.lock'], ['log-suffix', 'cp.log.jsonl'], ['name-200', `${'x'.repeat(200)}.json`],
]) {
  add({ name: `path/${label}`, files: { [rel]: b64(raw(baseDoc())) }, target: `@DIR@/${rel}`, calls: [ST(), PL(), IN(), OUT()], agree: true, ...(extra ?? {}) });
}
for (const [label, target, files] of [
  ['dot-dot', '@DIR@/sub/../checkpoint.json', { 'checkpoint.json': b64(raw(baseDoc())), 'sub/keep': b64('x') }],
  ['dot-slash', '@DIR@/./checkpoint.json', { 'checkpoint.json': b64(raw(baseDoc())) }],
  ['double-slash', '@DIR@/sub//checkpoint.json', { 'sub/checkpoint.json': b64(raw(baseDoc())) }],
  ['trailing-slash', '@DIR@/checkpoint.json/', { 'checkpoint.json': b64(raw(baseDoc())) }],
  ['is-a-directory', '@DIR@/dircp', { 'dircp/x': b64('x') }],
  ['missing', '@DIR@/nope.json', { other: b64('x') }],
]) {
  add({ name: `path/${label}`, files, target, calls: [ST(), PL(), IN(), OUT()], agree: true });
}

// ---- agree: the investigation, experiment, budget, review and irreversible arms with a malformed input
{
  const run = (u, produced) => OUT(u, 'done', { history_entry: J({ unit: u, outcome: 'done', ...(produced === undefined ? {} : { produced }) }) });
  const RUN_OUT = [{ kind: 'run-output', ref: 'r' }];
  for (const [k, p] of Object.entries({ none: undefined, 'not-a-list': 'x', 'number-item': [5], 'null-item': [null], 'string-item': ['run-output'], 'kind-number': [{ kind: 5, ref: 'a' }], observed: RUN_OUT, 'after-a-non-dict': ['x', ...RUN_OUT], 'a-dict': { kind: 'run-output', ref: 'r' } })) {
    add({ name: `investigation/produced-${k}`, files: ckpt(investigation()), calls: [IN('R1'), run('R1', p), ST()], agree: true });
  }
  const chain = () => ['R1', 'R2', 'V1'].flatMap((u) => [IN(u), run(u, RUN_OUT)]).concat([IN('C1')]);
  const conclude = (c) => OUT('C1', 'done', { conclusion: J(c) });
  for (const [k, c] of Object.entries({
    'a-string': 'x', 'a-number': 5, 'a-list': [1], 'empty-object': {}, 'no-outcome': { evidence: [] }, 'outcome-number': { outcome: 5, evidence: [] },
    inconclusive: { outcome: 'inconclusive', evidence: ['e'] }, 'resolved-no-supported': { outcome: 'resolved', evidence: ['e'] },
    'supported-null': { outcome: 'resolved', supported: null, evidence: [] }, 'supported-number': { outcome: 'resolved', supported: 5, evidence: [] },
    'supported-list': { outcome: 'resolved', supported: ['H1'], evidence: [] }, 'supported-unknown': { outcome: 'resolved', supported: 'H9', evidence: [] },
    'supported-untested': { outcome: 'resolved', supported: 'H2', evidence: [] }, supported: { outcome: 'resolved', supported: 'H1', evidence: ['ok'] },
    'evidence-number': { outcome: 'resolved', supported: 'H1', evidence: 5 }, 'extra-key': { outcome: 'stopped', evidence: [], zzz: 1 },
  })) {
    add({ name: `investigation/conclusion-${k}`, files: ckpt(investigation()), calls: [...chain(), conclude(c), ST()], agree: true });
  }
  add({ name: 'investigation/conclusion-by-a-unit-that-does-not-conclude', files: ckpt(investigation()), calls: [IN('R1'), OUT('R1', 'done', { history_entry: J({ unit: 'R1', outcome: 'done', produced: RUN_OUT }), conclusion: J({ outcome: 'stopped', evidence: [] }) })], agree: true });

  const submit = (u, produced, status = 'done') => OUT(u, status, { history_entry: J({ unit: u, outcome: 'done', ...(produced === undefined ? {} : { produced }) }) });
  const C = { kind: 'commit', ref: SHA };
  const S = (ref) => ({ kind: 'score', ref });
  for (const [k, p] of Object.entries({
    none: undefined, 'not-a-list': 'x', empty: [], 'commit-only': [C], 'score-only': [S('1.5')], ok: [C, S('1.5')], 'short-sha': [{ kind: 'commit', ref: 'abc' }, S('1')],
    'commit-number': [{ kind: 'commit', ref: 5 }, S('1')], 'commit-no-ref': [{ kind: 'commit' }, S('1')], 'commit-list': [{ kind: 'commit', ref: [SHA] }, S('1')],
    'score-number': [C, S(7)], 'score-nan': [C, S('nan')], 'score-inf': [C, S('inf')], 'score-exponent': [C, S('1e3')], 'score-padded': [C, S(' 2 ')],
    'score-underscore': [C, S('1_0')], 'score-hex': [C, S('0x10')], 'score-thai-digit': [C, S('๑')], 'score-negative-zero': [C, S('-0.0')],
    'sha-upper': [{ kind: 'commit', ref: SHA.toUpperCase() }, S('1')], 'sha-64': [{ kind: 'commit', ref: 'b'.repeat(64) }, S('1')], 'non-dict-items': [5, C, null, S('2')],
  })) {
    add({ name: `experiment/candidate-produced-${k}`, files: ckpt(experiment()), calls: [IN('K1'), submit('K1', p), PL()], agree: true });
  }
  for (const [k, p] of Object.entries({ none: undefined, ok: [{ kind: 'validated-sha', ref: SHA }], wrong: [{ kind: 'validated-sha', ref: 'c'.repeat(40) }], number: [{ kind: 'validated-sha', ref: 5 }], list: [{ kind: 'validated-sha', ref: [SHA] }], 'no-ref': [{ kind: 'validated-sha' }] })) {
    add({ name: `experiment/validator-reports-${k}`, files: ckpt(experiment()), calls: [IN('K1'), submit('K1', [C, S('1.5')]), IN('V1'), submit('V1', p), PL(), ST()], agree: true });
  }
  const logged = (name, line, calls) => add({ name, files: { ...ckpt(experiment()), 'checkpoint.json.log.jsonl': b64(`${line}\n`) }, calls, agree: true });
  for (const [k, v] of Object.entries({ number: '5', null: 'null', missing: undefined, 'float-two': '2.5' })) {
    logged(`experiment/frozen-ledger-${k}`, `{"event":"frozen","ts":"x",${v === undefined ? '' : `"base_sha":${v},`}"harness":"h"}`, [IN('K1')]);
  }
  for (const [k, v] of Object.entries({ string: '"9"', float: '100.5', negative: '-5', bool: 'true', exact: '100', null: 'null' })) {
    logged(`experiment/candidate-spent-${k}`, `{"unit":"K1","tokens":${v}}`, [IN('K1'), PL()]);
  }
  for (const [k, acc] of Object.entries({
    'zero-int': { tokens: 0, duration_ms: 1 }, 'zero-float': { tokens: 0.0, duration_ms: 1 }, 'negative-zero': { tokens: -0.0, duration_ms: 1 },
    'zero-estimate': { tokens: 0, duration_ms: 1, estimate: true }, 'zero-estimate-string': { tokens: 0, duration_ms: 1, estimate: 'true' },
    'zero-estimate-one': { tokens: 0, duration_ms: 1, estimate: 1 }, 'zero-estimate-false': { tokens: 0, duration_ms: 1, estimate: false },
    one: { tokens: 1, duration_ms: 1 }, 'exactly-the-limit': { tokens: 100000, duration_ms: 1 }, 'over-the-limit': { tokens: 100001, duration_ms: 1 },
  })) {
    add({ name: `budget/accounting-${k}`, files: ckpt(budgeted()), calls: [IN('N1'), OUT('N1', 'done', { accounting: J(acc) }), PL(), IN()], agree: true });
  }
  for (const [k, lim] of Object.entries({ 'tokens-float-spelled': '{"tokens": 5.0}', 'units-one': '{"units": 1}' })) {
    add({ name: `budget/limit-${k}`, files: ckpt(raw(withJob({})).replace('"constraints": [\n      "c"\n    ]', `"constraints": ["c"], "budget": ${lim}`)), calls: [PL(), IN('N1')], agree: true });
  }
  add({ name: 'agreements/retire-a-number', files: ckpt(baseDoc()), calls: [OUT('N1', 'done', { agreements: J({ retire: [5] }) })], agree: true });
  add({ name: 'agreements/retire-then-adopt-the-same', files: ckpt(baseDoc()), calls: [OUT('N1', 'done', { agreements: J({ retire: ['a1'], adopt: ['a1'] }) }), IN('N2')], agree: true });
  const rv = baseDoc({ plan: { cursor: 'A', units: [unit('A', 'implementer'), unit('B', 'reviewer', { reviews: ['A'], depends_on: ['A'] })] } });
  add({ name: 'reviews/clock-out-of-a-reviewer-whose-target-was-dropped', files: ckpt(rv), calls: [OUT('A', 'dropped'), IN(), OUT('B', 'done')], agree: true });
  const irr = (job, over) => baseDoc({ job: { id: 'j', goal: 'g', done_definition: 'd', constraints: ['c'], ...job }, plan: { cursor: 'N1', units: [unit('N1', 'implementer', over)] } });
  add({ name: 'irreversible/no-prove', files: ckpt(irr({}, { irreversible: 'merge' })), calls: [IN()], agree: true });
  add({ name: 'irreversible/not-authorized', files: ckpt(irr({ authorized: ['tag'] }, { irreversible: 'merge', prove: 'git log' })), calls: [IN()], agree: true });
  add({ name: 'irreversible/authorized', files: ckpt(irr({ authorized: ['merge'] }, { irreversible: 'merge', prove: 'git log' })), calls: [IN()], agree: true });
  add({ name: 'irreversible/authorized-empty-list', files: ckpt(irr({ authorized: [] }, { irreversible: 'merge', prove: 'git log' })), calls: [IN()], agree: true });
}

// ---- agree: a relay question, which runs a shell
{
  const relay = (name, probe, over = {}) => {
    const d = baseDoc();
    d.handoff.open_questions = [{ q: 'is it so?', kind: 'relay', probe }];
    add({ name: `relay/${name}`, files: { ...ckpt(d), ...(over.files ?? {}) }, calls: [IN(), ST()], agree: true });
  };
  relay('true', 'true');
  relay('false', 'false');
  relay('exit-3', 'exit 3');
  relay('kills-itself-9', 'kill -9 $$');
  relay('kills-itself-15', 'kill -15 $$');
  relay('no-such-command', 'nonexistent_cmd_xyz_93');
  relay('non-ascii', 'test "é" = "é"');
  relay('astral', 'test "\ud83d\ude00" = "\ud83d\ude00"');
  relay('whitespace', ' ');
  relay('one-megabyte', `true #${'x'.repeat(1 << 20)}`);
  relay('reads-stdin', 'cat >/dev/null');
  relay('floods-stdout', 'yes | head -c 5000000');
  relay('background-child', 'sleep 2 & exit 0');
  relay('runs-in-the-repo-root', 'test -d .git', { files: { '.git/HEAD': b64('x') } });
  relay('runs-in-the-checkpoint-dir', 'test -f checkpoint.json');
  const mixed = baseDoc();
  mixed.handoff.open_questions = [{ q: 'q', kind: 'relay', probe: 'true' }, 'a decision', { q: 'q2', kind: 'relay', probe: 'true' }];
  add({ name: 'relay/answered-ones-leave-the-decision', files: ckpt(mixed), calls: [IN(), ST()], agree: true });
}

// ============================================================================ the settled divergences

/**
 * J93-1 pinned 46 inputs on which the hand-written Python and the TypeScript port answered
 * differently, in 17 groups. J93-2 settled them by the owner's ruling of 2026-11-24, in BOTH
 * runtimes, and each is now an `agree` spec with a literal per side (the name keeps the J93-1
 * spec name after `settled/`):
 *
 *   1-4   a library caller's `handoff_patch`, `follow_ups`, `agreements` of the wrong kind, or a
 *         follow-up item that is not an object: one refusal sentence on both sides, nothing
 *         written (Python raised; Node read it as nothing and wrote).
 *   5-9   reachable over MCP: a follow-up id that is a list or an object answers the core's
 *         `nodes[<i>].id must be a string`, as a number id always did; a follow-up brief_path
 *         holding NUL is `not a file`; a follow-up depends_on or touches that is a string is
 *         refused by the schema, never iterated as characters; agreements whose adopt is not a
 *         list of strings, or whose retire is not a list, are refused by name.
 *   10    the 20,000-deep checkpoint: a documented ruling until #316 J103-A3 (F11), now refused on
 *         both before either parser recurses, past the one fixed depth (`PARSE_JSON_DEPTH`, 512).
 *   11-14, 16  a NUL or a lone surrogate in a checkpoint path, a relay probe, a drafted brief's
 *         text or a drafted path: a refusal sentence, never an exception, never a U+FFFD name.
 *   15    the ledger keeps `1.0`, `[1, 2.0]` and integers past 2**53 on Node, as Python reads them.
 *   17    a relay probe that ignores SIGTERM is killed at PROBE_TIMEOUT_S (`J93_SLOW_SPECS`).
 *
 * Further `agree` specs below each group close an input the J93-1 list did not name but that the
 * same fix decides (a falsy argument of the wrong kind, a U+FFFD-named file beside a
 * lone-surrogate path, a ledger sum past 2**53), each red against the old side it changed.
 *
 * J93-2F adds six more J93-2 found past the list (a non-finite ledger figure under a candidate
 * cap, a follow-up depends_on or touches item that is not a string, a relay probe holding a NUL or
 * a lone surrogate added at clock_out), at the end of the block, red against ebe23bbb.
 */
const settled = (name, spec) => add({ name: `settled/${name}`, agree: true, ...spec });
const out1 = (over = {}) => OUT('N1', 'done', over);
{
  // groups 1-4: arguments of the wrong kind, below the MCP layer (the servers' argument model refuses these first)
  for (const [k, v] of Object.entries({ true: true, one: 1, 'one-and-a-half': 1.5, 'a-string': 'x', 'a-list-of-a-number': [1], 'a-list-of-a-string': ['x'], 'an-empty-list': [], zero: 0, 'an-empty-string': '', false: false })) {
    settled(`handoff-patch-${k}`, { files: ckpt(baseDoc()), calls: [out1({ handoff_patch: J(v) }), ST()] });
  }
  for (const [k, v] of Object.entries({ true: true, one: 1, 'one-and-a-half': 1.5, 'a-string': 'x', 'an-object': { a: 1 }, 'an-empty-object': {}, zero: 0, 'an-empty-string': '' })) {
    settled(`follow-ups-${k}`, { files: ckpt(baseDoc()), calls: [out1({ follow_ups: J(v) }), ST()] });
  }
  for (const [k, v] of Object.entries({ 'a-number-item': [1], 'a-string-item': ['x'], 'a-null-item': [null], 'a-list-item': [[]] })) {
    settled(`follow-ups-${k}`, { files: ckpt(baseDoc()), calls: [out1({ follow_ups: J(v) }), ST()] });
  }
  // the item index is the first one that is not an object, after a good one
  settled('follow-ups-a-second-item-not-an-object', {
    files: { ...ckpt(baseDoc()), 'briefs/F1.md': b64('x\n') },
    calls: [out1({ follow_ups: J([{ id: 'F1', title: 't', brief_path: 'briefs/F1.md', role: 'implementer' }, 'x']) }), ST()],
  });
  for (const [k, v] of Object.entries({ true: true, one: 1, 'one-and-a-half': 1.5, 'a-string': 'x', 'a-list-of-a-number': [1], 'a-list-of-a-string': ['x'], 'an-empty-list': [], zero: 0 })) {
    settled(`agreements-${k}`, { files: ckpt(baseDoc()), calls: [out1({ agreements: J(v) }), ST()] });
  }
  // the null arm stays the empty value on every argument, on both sides
  settled('arguments-null', { files: ckpt(baseDoc()), calls: [out1({ handoff_patch: J(null), follow_ups: J(null), agreements: J({ adopt: null, retire: null }) }), ST()] });

  // groups 5-9: reachable over MCP
  const fb = { id: 'F1', title: 'f one', brief_path: 'briefs/F1.md', role: 'implementer' };
  const fuFiles = { ...ckpt(baseDoc()), 'briefs/F1.md': b64('x\n') };
  settled('follow-up-id-is-a-list', { files: fuFiles, calls: [out1({ follow_ups: J([{ ...fb, id: ['x'] }]) }), ST()] });
  settled('follow-up-id-is-an-object', { files: fuFiles, calls: [out1({ follow_ups: J([{ ...fb, id: { a: 1 } }]) }), ST()] });
  // a non-string id is never a unit id: two equal numbers go on to the core too (Python said `is already a unit`)
  settled('follow-up-id-a-number-twice', { files: fuFiles, calls: [out1({ follow_ups: J([{ ...fb, id: 5 }, { ...fb, id: 5 }]) }), ST()] });
  settled('follow-up-id-missing-twice', { files: fuFiles, calls: [out1({ follow_ups: J([{ ...fb, id: undefined }, { ...fb, id: undefined }]) }), ST()] });
  settled('follow-up-brief-path-with-a-nul', { files: fuFiles, calls: [out1({ follow_ups: J([{ ...fb, brief_path: 'briefs/F1.md\u0000' }]) }), ST()] });
  // a U+FFFD-named brief beside the lone-surrogate one: Node tested the substituted name and found it
  settled('follow-up-brief-path-with-a-lone-surrogate', {
    files: { ...fuFiles, 'briefs/F\ufffd.md': b64('x\n') },
    calls: [out1({ follow_ups: J([{ ...fb, brief_path: 'briefs/F\ud800.md' }]) }), ST()],
  });
  settled('follow-up-depends-on-is-a-string', { files: fuFiles, calls: [out1({ follow_ups: J([{ ...fb, depends_on: 'N1' }]) }), ST()] });
  settled('follow-up-depends-on-is-an-object', { files: fuFiles, calls: [out1({ follow_ups: J([{ ...fb, depends_on: { N1: 1 } }]) }), ST()] });
  settled('follow-up-touches-is-a-string', { files: fuFiles, calls: [out1({ follow_ups: J([{ ...fb, touches: 'a' }]) }), ST()] });
  settled('follow-up-touches-is-an-object', { files: fuFiles, calls: [out1({ follow_ups: J([{ ...fb, touches: { a: 1 } }]) }), ST()] });
  for (const [k, v] of Object.entries({
    'adopt-a-number': { adopt: [5] }, 'adopt-a-string': { adopt: 'abc' }, 'adopt-an-object': { adopt: { z: 1 } }, 'adopt-a-list-item': { adopt: [['x']] },
    'adopt-an-empty-string': { adopt: '' }, 'adopt-a-string-after-a-good-one': { adopt: ['ok', 5] },
    'retire-a-string': { retire: 'a1' }, 'retire-an-object': { retire: { a1: 1 } }, 'retire-an-empty-string': { retire: '' },
  })) {
    settled(`agreements-${k}`, { files: ckpt(baseDoc()), calls: [out1({ agreements: J(v) }), ST()] });
  }

  // group 10: a checkpoint nested past the one fixed depth (#316 J103-A3, F11; RULED different
  // until then: Python raised RecursionError, or read it on 3.14, and Node RangeError). Past 512
  // levels, the top-level value counted, every tool refuses it in one sentence before either
  // parser recurses; at 512 it is read and the schema answers. Lists and objects, 513 and 20,000.
  const deepList = (n) => `${'['.repeat(n)}${']'.repeat(n)}`;
  const deepObj = (n) => `${'{"k":'.repeat(n - 1)}{}${'}'.repeat(n - 1)}`;
  for (const [label, text] of [
    ['checkpoint-nested-20000-deep', deepList(20000)],
    ['checkpoint-nested-513-deep-lists', deepList(513)],
    ['checkpoint-nested-513-deep-objects', deepObj(513)],
    ['checkpoint-nested-512-deep-lists', deepList(512)],
    ['checkpoint-nested-512-deep-objects', deepObj(512)],
  ]) {
    settled(label, { files: { 'checkpoint.json': b64(text) }, calls: [ST(), IN(), out1()] });
  }

  // group 11: a path no filesystem call accepts, on every tool that takes one
  const every = [ST(), PL(), IN(), out1()];
  settled('checkpoint-path-with-a-nul', { files: ckpt(baseDoc()), target: '@DIR@/checkpoint.json\u0000x', calls: every });
  settled('checkpoint-path-with-a-lone-surrogate', { files: ckpt(baseDoc()), target: '@DIR@/cp\ud800.json', calls: every });
  // a U+FFFD-named checkpoint beside it: Node read, briefed and wrote the substituted name
  settled('checkpoint-path-with-a-lone-surrogate-beside-its-substitute', { files: { 'cp\ufffd.json': b64(raw(baseDoc())) }, target: '@DIR@/cp\ud800.json', calls: every });
  settled('checkpoint-path-with-a-lone-low-surrogate', { files: ckpt(baseDoc()), target: '@DIR@/cp\udc00.json', calls: [ST(), out1()] });

  // group 13: a relay probe the process cannot be started with
  const relayDoc = (...questions) => {
    const d = baseDoc();
    d.handoff.open_questions = questions;
    return d;
  };
  const rq = (probe, q = 'q') => ({ q, kind: 'relay', probe });
  settled('relay-probe-with-a-nul', { files: ckpt(relayDoc(rq('true\u0000false'))), calls: [IN(), ST()] });
  settled('relay-probe-with-a-lone-surrogate', { files: ckpt(relayDoc(rq('test "\ud800" = "x"'))), calls: [IN(), ST()] });
  settled('relay-probe-with-an-ignored-lone-surrogate', { files: ckpt(relayDoc(rq('true # \ud800'))), calls: [IN(), ST()] });
  // checked over every question before any probe runs: the first probe would touch a file and log `resolved`
  settled('relay-probe-unrunnable-after-a-runnable-one', { files: ckpt(relayDoc(rq('touch ran', 'first'), rq('true\u0000', 'second'))), calls: [IN(), ST()] });
  // a lone surrogate in the QUESTION is text, not a command: the probe runs and answers it
  settled('relay-question-text-with-a-lone-surrogate', { files: ckpt(relayDoc(rq('true', 'q\ud800'))), calls: [IN()] });

  // group 15: a ledger line read as `json.loads` reads it
  const exp = experiment();
  const logged = (name, log, calls = [IN('K1')]) => settled(name, { files: { ...ckpt(exp), 'checkpoint.json.log.jsonl': b64(log) }, calls });
  logged('ledger-frozen-base-sha-is-a-float', '{"event":"frozen","ts":"x","base_sha":1.0,"harness":"h"}\n');
  logged('ledger-frozen-base-sha-is-past-2-53', '{"event":"frozen","ts":"x","base_sha":123456789012345678901234567890,"harness":"h"}\n');
  logged('ledger-frozen-base-sha-is-a-list-holding-a-float', '{"event":"frozen","ts":"x","base_sha":[1,2.0],"harness":"h"}\n');
  logged('ledger-frozen-base-sha-is-an-object-holding-a-float', '{"event":"frozen","ts":"x","base_sha":{"a":1.0,"b":"c"},"harness":"h"}\n');
  logged('ledger-frozen-base-sha-is-2-53-plus-one', '{"event":"frozen","ts":"x","base_sha":9007199254740993,"harness":"h"}\n');
  logged('ledger-frozen-base-sha-is-true', '{"event":"frozen","ts":"x","base_sha":true,"harness":"h"}\n');
  logged('ledger-frozen-harness-is-a-float-exponent', `{"event":"frozen","ts":"x","base_sha":"${SHA}","harness":1e400}\n`);
  logged('ledger-candidate-spent-is-past-2-53', '{"unit":"K1","tokens":99999999999999999999}\n');
  logged('ledger-candidate-spent-sums-past-2-53', '{"unit":"K1","tokens":9007199254740993}\n{"unit":"K1","tokens":0}\n', [IN('K1'), PL()]);
  logged('ledger-candidate-spent-float-past-2-53', '{"unit":"K1","tokens":1e20}\n');
  // the job budget's route keeps the generated jobbudget's numbers (J87-1F/J87-1G) on both sides
  settled('ledger-job-budget-past-2-53', {
    files: { ...ckpt(budgeted()), 'checkpoint.json.log.jsonl': b64('{"unit":"N1","tokens":99999999999999999999,"duration_ms":1.0}\n{"unit":"N2","tokens":9007199254740993}\n') },
    calls: [PL(), IN('N1')],
  });

  // J93-2F: the six differences J93-2 found past its own list, under the same ruling.
  // 1-2: a non-finite figure a person typed into the ledger. The spend is unknown, so a candidate
  // whose budget caps that dimension is refused by name (Python raised OverflowError/ValueError;
  // Node read NaN as 0 and briefed, and Infinity as `spent: Infinity`). -Infinity is no better.
  for (const [k, v] of Object.entries({ infinity: 'Infinity', '1e400': '1e400', nan: 'NaN', 'minus-infinity': '-Infinity' })) {
    logged(`ledger-candidate-spent-is-${k}`, `{"unit":"K1","tokens":${v}}\n`);
  }
  logged('ledger-candidate-spent-nan-after-a-finite-line', '{"unit":"K1","tokens":5}\n{"unit":"K1","tokens":NaN}\n');
  // an `uncommitted` event annuls the non-finite line as it annuls any other
  logged('ledger-candidate-spent-infinity-uncommitted', '{"unit":"K1","tokens":Infinity}\n{"unit":"K1","event":"uncommitted"}\n');
  // a dimension the budget does not cap is not read: no refusal, no exception
  logged('ledger-candidate-wallclock-nan-uncapped', '{"unit":"K1","tokens":1,"duration_ms":NaN}\n');
  // 3: a follow-up depends_on item that is not a string answers the core's sentence (Python raised TypeError)
  settled('follow-up-depends-on-holds-a-list', { files: fuFiles, calls: [out1({ follow_ups: J([{ ...fb, depends_on: [['x']] }]) }), ST()] });
  settled('follow-up-depends-on-holds-an-object', { files: fuFiles, calls: [out1({ follow_ups: J([{ ...fb, depends_on: [{}] }]) }), ST()] });
  settled('follow-up-depends-on-holds-a-number', { files: fuFiles, calls: [out1({ follow_ups: J([{ ...fb, depends_on: [5] }]) }), ST()] });
  // 4-5: a follow-up touches item that is not a string, spelled as plain JSON (Node printed its
  // internal tagged form for a list and threw on serializing a number)
  settled('follow-up-touches-holds-a-list', { files: fuFiles, calls: [out1({ follow_ups: J([{ ...fb, touches: [['x']] }]) }), ST()] });
  settled('follow-up-touches-holds-an-object', { files: fuFiles, calls: [out1({ follow_ups: J([{ ...fb, touches: [{ a: 1 }] }]) }), ST()] });
  settled('follow-up-touches-holds-a-number', { files: fuFiles, calls: [out1({ follow_ups: J([{ ...fb, touches: [5] }]) }), ST()] });
  settled('follow-up-touches-holds-a-boolean', { files: fuFiles, calls: [out1({ follow_ups: J([{ ...fb, touches: ['a', true] }]) }), ST()] });
  // 6: a relay probe no shell can start, added at clock_out, is refused there with the clock_in
  // sentence and nothing written (it was written, and every later clock_in refused)
  const patchOf = (...questions) => out1({ handoff_patch: J({ open_questions: questions }) });
  settled('relay-probe-with-a-nul-at-clock-out', { files: ckpt(baseDoc()), calls: [patchOf(rq('true\u0000false')), ST(), IN()] });
  settled('relay-probe-with-a-lone-surrogate-at-clock-out', { files: ckpt(baseDoc()), calls: [patchOf(rq('test "\ud800" = "x"')), ST()] });
  // per question, in order: a missing probe before it is still the missing-probe sentence
  settled('relay-probe-unrunnable-after-a-missing-one-at-clock-out', { files: ckpt(baseDoc()), calls: [patchOf({ q: 'first', kind: 'relay' }, rq('true\u0000', 'second')), ST()] });
}

/**
 * J93-3 found two differences that predate it; the owner ruled both Python as Node (2026-11-27),
 * and the generated pure half gives Node's answer on both sides. J93-4 pins them as `agree` specs,
 * with `literal` checks that hold the ruled value itself on each side (a brief line cannot see a
 * hint's contents). (a) #324's review hint over a hand-edited ledger: a non-string `agent_id` is
 * the JS number (5.0 is 5, 2**60 is 1.152921504606847e+18), and a clock-out line whose `unit` is 5
 * or 5.0 is a writer of unit '5' through `String(unit)`. (b) is the draft spec
 * `ruled-j93-3/declared-roles-sort-by-utf16-code-unit` below.
 */
{
  const hinted = baseDoc({
    plan: {
      cursor: 'B',
      units: [
        unit('A', 'implementer', { status: 'done', touches: ['p'] }),
        unit('5', 'implementer', { status: 'done', touches: ['p'] }),
        unit('B', 'reviewer', { reviews: ['A'], depends_on: ['A'] }),
      ],
    },
  });
  const hintOf = (v) => v.hints?.review ?? null;
  const hint = (name, log, want) =>
    add({
      name: `ruled-j93-3/${name}`,
      files: { ...ckpt(hinted), 'checkpoint.json.log.jsonl': b64(log) },
      calls: [IN('B')],
      agree: true,
      literal: [[0, (v, raw) => { const h = hintOf(v); return h === null ? null : { thread: /"thread": ([^,}]*)/.exec(raw)?.[1] ?? '(none)', changed: h.members.map((m) => m.changed) }; }, want]],
    });
  const A = '{"unit":"A","status":"done"}\n';
  hint('review-hint-agent-id-5.0-is-5', `${A}{"unit":"B","status":"failed","agent_id":5.0}\n`, { thread: '5', changed: [false] });
  hint('review-hint-agent-id-2-60-is-a-float', `${A}{"unit":"B","status":"failed","agent_id":1152921504606846976}\n`, { thread: '1.152921504606847e+18', changed: [false] });
  hint('review-hint-writer-unit-5-is-unit-5', `${A}{"unit":"B","status":"failed","agent_id":"t1"}\n{"unit":5,"status":"done"}\n`, { thread: '"t1"', changed: [true] });
  hint('review-hint-writer-unit-5.0-is-unit-5', `${A}{"unit":"B","status":"failed","agent_id":"t1"}\n{"unit":5.0,"status":"done"}\n`, { thread: '"t1"', changed: [true] });
  hint('review-hint-writer-unit-6-is-no-unit', `${A}{"unit":"B","status":"failed","agent_id":"t1"}\n{"unit":6,"status":"done"}\n`, { thread: '"t1"', changed: [false] });
}

/**
 * J93-4 (#316 G5) found three inputs on which the hand-written Python and the port answered
 * differently (both at b302d343), kept them per side behind a host seam and pinned them UNRULED.
 * The owner ruled all three on 2026-11-28 under one principle, RESOLVE PATHS THE WAY THE OS DOES,
 * and J93-4R generated the one implementation on both sides (no seam is left). Each is an `agree`
 * spec with a `literal` per side that holds the ruled answer itself, so a side that goes back to
 * its old answer is red even while the other is unchanged. D3 is the draft spec
 * `ruled-j93-4/draft-error-path-*` below.
 *   D1  Node as Python: a follow-up brief_path is joined as `pathlib` joins it and `..` is left to
 *       the OS, so `briefs/nosuch/../F1.md` (`nosuch` missing) is refused "which is not a file".
 *   D2  Python as Node: the checkpoint path is resolved first, then walked up to the nearest
 *       ancestor holding `.git`, so `<dir>/sub/../checkpoint.json` has root `<dir>` and its relay
 *       probe never runs in `<dir>/sub`, nor is a follow-up brief looked for under it.
 */
{
  const d = baseDoc();
  const F1 = (bp) => OUT('N1', 'done', { follow_ups: J([{ id: 'F1', title: 'f one', brief_path: bp, role: 'implementer' }]) });
  add({
    name: 'ruled-j93-4/follow-up-brief-through-a-missing-directory-and-dot-dot',
    agree: true,
    files: { ...ckpt(d), 'briefs/F1.md': b64('x\n') },
    calls: [F1('briefs/nosuch/../F1.md'), ST()],
    literal: [[0, (v) => v.reason ?? v.result, 'follow-up F1 names brief briefs/nosuch/../F1.md, which is not a file']],
  });
  // the same `..` through a directory that DOES exist is the file the OS opens, on both sides
  add({
    name: 'ruled-j93-4/follow-up-brief-through-an-existing-directory-and-dot-dot',
    agree: true,
    files: { ...ckpt(d), 'briefs/F1.md': b64('x\n'), 'briefs/there/keep': b64('') },
    calls: [F1('briefs/there/../F1.md'), ST()],
    literal: [[0, (v) => v.reason ?? v.result, 'ok']],
  });
  // J93-4R found a fourth difference, no `..` in it: a trailing separator. `pathlib` drops it, so
  // Python found `briefs/F1.md/` a file; Node handed it to the OS (ENOTDIR) and refused. Ruled by
  // the owner 2026-11-28 (J93-4S), the same principle: refused on both sides, the OS asked about
  // the path as given; also with two separators, and for a directory named with one
  const NF = (bp) => `follow-up F1 names brief ${bp}, which is not a file`;
  for (const [k, bp, extra] of [
    ['follow-up-brief-with-a-trailing-separator', 'briefs/F1.md/', {}],
    ['follow-up-brief-with-two-trailing-separators', 'briefs/F1.md//', {}],
    ['follow-up-brief-naming-a-directory-with-a-trailing-separator', 'briefs/there/', { 'briefs/there/keep': b64('') }],
  ]) {
    add({
      name: `ruled-j93-4/${k}`,
      agree: true,
      files: { ...ckpt(d), 'briefs/F1.md': b64('x\n'), ...extra },
      calls: [F1(bp), ST()],
      literal: [[0, (v) => v.reason ?? v.result, NF(bp)]],
    });
  }
  const q = baseDoc();
  // the probe passes only where `sub` is a child, i.e. in `<dir>`, and leaves `probe-ran` there
  q.handoff.open_questions = [{ q: 'is sub here?', kind: 'relay', probe: 'test -d sub && touch probe-ran' }];
  const ran = (v, raw, files) => ({ result: v.result, ran: Object.keys(files).filter((k) => k.endsWith('probe-ran')).sort() });
  add({
    name: 'ruled-j93-4/repo-root-of-a-checkpoint-path-with-dot-dot',
    agree: true,
    files: { ...ckpt(q), 'sub/.git/HEAD': b64('x') },
    target: '@DIR@/sub/../checkpoint.json',
    calls: [IN(), ST()],
    literal: [[0, ran, { result: 'brief', ran: ['probe-ran'] }]],
  });
  // the root a follow-up brief is looked for under: `<dir>`, not `<dir>/sub` (which holds .git and
  // the only `briefs/F1.md`), so the brief is not a file
  add({
    name: 'ruled-j93-4/repo-root-of-a-checkpoint-path-with-dot-dot-for-a-follow-up',
    agree: true,
    files: { ...ckpt(d), 'sub/.git/HEAD': b64('x'), 'sub/briefs/F1.md': b64('x\n') },
    target: '@DIR@/sub/../checkpoint.json',
    calls: [F1('briefs/F1.md'), ST()],
    literal: [[0, (v) => v.reason ?? v.result, 'follow-up F1 names brief briefs/F1.md, which is not a file']],
  });
}

/**
 * Group 17, out of the default suite: one relay probe that ignores SIGTERM and would, once past
 * `PROBE_TIMEOUT_S`, exit 0 and leave a file. Killed at the timeout (Python always; Node since
 * J93-2's `killSignal: 'SIGKILL'`), the question stays pending and nothing is left; Node before
 * sent SIGTERM, the shell ran on, exited 0 at 33 s, resolved the question and briefed. Each side
 * takes about 30 s, so it runs only with `BANTAMKIT_CONFORMANCE_SLOW=1`:
 *
 *     BANTAMKIT_CONFORMANCE_SLOW=1 node tools/conformance/run.mjs --suite shiftwork
 */
export const J93_SLOW_SPECS = [];
{
  const d = baseDoc();
  d.handoff.open_questions = [{ q: 'past the timeout', kind: 'relay', probe: `trap '' TERM; sleep ${PROBE_TIMEOUT_S + 3}; touch late; exit 0` }];
  J93_SLOW_SPECS.push({ name: 'settled/relay-probe-ignores-sigterm', agree: true, files: ckpt(d), calls: [IN(), ST()] });
}

/** `draft` specs: the owning suite is `shiftwork-draft`, which calls `j93Run` with these. */
const draftSpecs = [];
{
  const JOB = { id: 'job-x', goal: 'ship', done_definition: 'shipped', constraints: ['c'] };
  const REPO = { branch: 'b', head_sha: 'abc1234', dirty: false };
  const T = (id, extra = {}) => ({ id, title: `do ${id}`, role: 'implementer', verify: `v-${id}`, data_shape: `${id}.json`, brief: `Build ${id}.`, ...extra });
  const dspec = (name, args, pre = [], tail = {}) => draftSpecs.push({ name, files: {}, calls: [...pre, { fn: 'draft', args, now: NOW }, ST()], ...tail });
  const dr = (over = {}, ticket = {}) => ({ job: JOB, tickets: [T('a', ticket)], repo: REPO, ...over });
  const at = (over = {}, ticket = {}) => dr({ checkpoint: '@DIR@/job.json', briefs_dir: '@DIR@/b', write: true, ...over }, ticket);
  // the five request refusals the draft suite's fixed order never sent
  for (const [k, v] of Object.entries({
    'checkpoint-number': { checkpoint: 5 }, 'checkpoint-empty': { checkpoint: '' }, 'briefs-dir-empty': { briefs_dir: '' }, 'briefs-dir-number': { briefs_dir: 3 },
    'handoff-string': { handoff: 'x' }, 'handoff-list': { handoff: [] }, 'artifacts-string': { artifacts: 'x' }, 'artifacts-object': { artifacts: {} },
    'write-number': { write: 1 }, 'write-string': { write: 'true' },
  })) dspec(`request/${k}`, dr(v), [], { agree: true });
  for (const [k, v] of Object.entries({ 'checkpoint-null': { checkpoint: null }, 'write-null': { write: null }, 'handoff-order': { handoff: { do_not: ['x'], open_questions: [] } }, 'handoff-next-action': { handoff: { next_action: 'mine', do_not: ['q'] } }, 'handoff-extra-key': { handoff: { zzz: 1 } }, 'artifacts-item': { artifacts: [{ path: 'p', role: 'r' }] }, 'artifacts-bad-item': { artifacts: [5] }, 'job-roles-empty': { job: { ...JOB, roles: {} } }, 'job-roles-string': { job: { ...JOB, roles: 'x' } }, 'job-roles-bad': { job: { ...JOB, roles: { implementer: 'm' } } }, 'briefs-dir-slashes': { briefs_dir: 'x///' }, 'briefs-dir-root': { briefs_dir: '/' } })) dspec(`request/${k}`, dr(v), [], { agree: true });
  for (const [k, t] of Object.entries({ 'depends-on-string': { depends_on: 'a' }, 'depends-on-number': { depends_on: 5 }, 'depends-on-null': { depends_on: null }, 'depends-on-number-item': { depends_on: [5] }, 'priority-string': { priority: 'hi' }, 'priority-float': { priority: 1.5 }, 'priority-bool': { priority: true }, 'priority-null': { priority: null }, 'priority-huge': { priority: 1e30 }, 'touches-string': { touches: 'a' }, 'touches-dup': { touches: ['a', 'a'] }, 'touches-number': { touches: [5] }, 'unit-key-reviews': { reviews: [] }, 'unit-key-unknown': { zzz: 1 }, 'unit-key-status': { status: 'done' }, 'unit-key-brief-path': { brief_path: 'x' }, 'title-nul': { title: 'a\u0000b' }, 'title-lone-surrogate': { title: 'a\ud800b' }, 'brief-crlf': { brief: 'x\r\n\r\n\r\n' }, 'brief-lone-cr': { brief: 'x\ry\r' }, 'brief-line-separator': { brief: 'x\u2028y' }, 'verify-backtick': { verify: 'a`b' }, 'data-shape-trailing-lines': { data_shape: 'x\n\n\n' } })) dspec(`ticket/${k}`, dr({}, t), [], { agree: true });
  for (const [k, id] of Object.entries({ 'id-astral': '\ud83d\ude00', 'id-long': 'L'.repeat(3000), 'id-dotted': 'a.b', 'id-trailing-dot': 'a.', 'id-spaces': ' a ', 'id-nul': 'a\u0000', 'id-lone-surrogate': 'a\ud800' })) dspec(`ticket/${k}`, dr({ tickets: [T(id)] }), [], { agree: true });
  dspec('ticket/same-priority-order', dr({ tickets: [T('b'), T('a')] }), [], { agree: true });
  dspec('ticket/duplicate-dependency', dr({ tickets: [T('b', { depends_on: ['a', 'a'] }), T('a')] }), [], { agree: true });
  // the write side: each failure arm
  dspec('write/ok', at(), [], { agree: true });
  dspec('write/spelled-with-dots-and-slashes', at({ checkpoint: '@DIR@/./sw//job.json', briefs_dir: '@DIR@/sw/./briefs///' }), [], { agree: true });
  dspec('write/twice', at(), [{ fn: 'draft', args: at(), now: NOW }], { agree: true });
  dspec('write/checkpoint-parent-is-a-file', at({ checkpoint: '@DIR@/file/job.json' }), [WRITE('file', 'x')], { agree: true });
  dspec('write/briefs-dir-is-a-file', at({ briefs_dir: '@DIR@/file' }), [WRITE('file', 'x')], { agree: true });
  dspec('write/brief-exists-same', at(), [WRITE('b/a.md', '# a — do a\n\nBuild a.\n\n## Data shape\n\na.json\n\n## Verify\n\n`v-a`\n')], { agree: true });
  dspec('write/brief-exists-different', at(), [WRITE('b/a.md', 'other')], { agree: true });
  dspec('write/brief-is-a-directory', at(), [{ fn: 'mkdir', path: 'b/a.md' }], { agree: true });
  dspec('write/brief-is-a-dangling-symlink', at(), [{ fn: 'mkdir', path: 'b' }, { fn: 'symlink', to: '/nonexistent/x', link: 'b/a.md' }], { agree: true });
  dspec('write/checkpoint-is-a-dangling-symlink', at(), [{ fn: 'symlink', to: '@DIR@/nonexistent/x', link: 'job.json' }], { agree: true });
  dspec('write/checkpoint-with-a-trailing-slash', at({ checkpoint: '@DIR@/job.json/' }), [], { agree: true });
  dspec('write/checkpoint-with-dot-dot', at({ checkpoint: '@DIR@/x/../job.json' }), [], { agree: true });
  dspec('write/name-300-long', at({ checkpoint: `@DIR@/${'c'.repeat(300)}.json` }), [], { agree: true });
  dspec('write/ticket-id-astral', at({ tickets: [T('\ud83d\ude00')] }), [], { agree: true });
  // J101-1: a reaped child's 0.40.x lock, not pid 1's (alive: ten windows since #351 item 2)
  dspec('write/stale-lock-is-taken-over', at(), [{ fn: 'lock', path: 'job.json.lock', pid: 'dead', host: 'none' }, AGED('job.json.lock', 100)], { agree: true });
  // groups 14 and 16, settled by J93-2: a NUL or a lone surrogate in a drafted path, or a lone
  // surrogate in a brief's text, is refused before anything is written (the name keeps J93-1's)
  const ds = (name, args, pre = []) => dspec(`settled/${name}`, args, pre, { agree: true });
  ds('write-title-with-a-lone-surrogate', at({}, { title: 'a\ud800b' }));
  ds('write-brief-with-a-lone-surrogate', at({}, { brief: 'a\ud800b' }));
  ds('write-data-shape-with-a-lone-low-surrogate', at({}, { data_shape: 'a\udc00b' }));
  ds('write-checkpoint-path-with-a-nul', at({ checkpoint: '@DIR@/job\u0000.json' }));
  ds('write-briefs-dir-with-a-nul', at({ briefs_dir: '@DIR@/b\u0000' }));
  ds('write-checkpoint-path-with-a-lone-surrogate', at({ checkpoint: '@DIR@/job\ud800.json' }));
  ds('write-briefs-dir-with-a-lone-surrogate', at({ briefs_dir: '@DIR@/b\ud800' }));
  // the ticket id names the brief file, so it is a path too
  ds('write-ticket-id-with-a-nul', at({ tickets: [T('a\u0000')] }));
  ds('write-ticket-id-with-a-lone-surrogate', at({ tickets: [T('a\ud800')] }));
  // a second ticket's brief: the first is NOT written before the refusal
  ds('write-second-brief-with-a-lone-surrogate', at({ tickets: [T('a'), T('b', { brief: 'x\ud800' })] }));
  // the checkpoint's U+FFFD twin exists: Node answered `already exists` about a file it was not asked about
  ds('write-checkpoint-path-with-a-lone-surrogate-beside-its-substitute', at({ checkpoint: '@DIR@/job\ud800.json' }), [WRITE('job\ufffd.json', '{}')]);
  // a NUL in a brief's TEXT is writable bytes, and stays written on both sides
  ds('write-title-with-a-nul', at({}, { title: 'a\u0000b' }));
  // write false touches nothing, so it composes as before
  ds('no-write-checkpoint-path-with-a-nul', dr({ checkpoint: 'job\u0000.json' }));
  // J93-4 D3, ruled Python as Node 2026-11-28 (J93-4R): a write-side OS error names the path as
  // the caller gave it (Python named it as `pathlib` normalised it: `_at` was handed `Path(...)`)
  const said = (v, raw, files, dir) => (v.reason ?? v.result).split(dir).join('<dir>');
  dspec('ruled-j93-4/draft-error-path-checkpoint-under-a-file', at({ checkpoint: '@DIR@/file//job.json' }), [WRITE('file', 'x')], {
    agree: true,
    literal: [[1, said, "checkpoint <dir>/file//job.json unwritable: [Errno 17] File exists: '<dir>/file//job.json'"]],
  });
  dspec('ruled-j93-4/draft-error-path-brief-under-a-file', at({ briefs_dir: '@DIR@/file/./b' }), [WRITE('file', 'x')], {
    agree: true,
    literal: [[1, said, "brief <dir>/file/./b/a.md unwritable: [Errno 20] Not a directory: '<dir>/file/./b/a.md'"]],
  });
  // J93-3 (b), ruled Python as Node 2026-11-27: the `declared is ...` list sorts job.roles' keys by
  // UTF-16 code unit (an astral key, high surrogate U+D83D, before U+FFFF), not by code point
  const astral = '😀';
  dspec('ruled-j93-3/declared-roles-sort-by-utf16-code-unit', dr({ job: { ...JOB, roles: { '￿': ['m'], [astral]: ['m'], implementer: ['m'], 'é': ['m'] } } }, { role: 'planner' }), [], {
    agree: true,
    literal: [[0, (v) => v.reason ?? null, `ticket a names role planner, which job.roles does not declare; declared is implementer, é, ${astral}, ￿`]],
  });
}

// ============================================================== J101-1 (#351): lock and write durability
//
// Each block below is red on 2ea1bd8e (the tree before #351) and green after; the commit that
// added it says which item it pins. `fault` and `lock` are the two verbs J101-1 added to both
// runners: `lock` plants a lock whose holder is a reaped child (`dead`), this process (`live`) or
// a pid as given, on this host, another one or none (0.40.x's `<pid>\n`); `fault` traces or fails
// an OS call (`trace`, `lock-write-enospc`, `off` answering the trace).
const LOCK = (path, pid, host = 'here') => ({ fn: 'lock', path, pid, host });
const FAULT = (kind) => ({ fn: 'fault', kind });
const isRefusedAsUnreadable = (v) => typeof v.reason === 'string' && String(v.reason).startsWith('checkpoint unreadable: ');
const leftIn = (name) => (v, raw, files) => Object.prototype.hasOwnProperty.call(files, name);

// ---- item 7: a checkpoint path of '' or '.' names the working directory. clock_out took the
// lock `<cwd>.lock` in the PARENT directory before the read refused the path, so a lock held
// there (here pid 1's, alive, 0.40.x-shaped) made it wait LOCK_WAIT_MS and answer `checkpoint
// locked by another clock-out`. Now every tool refuses before any lock, with the sentence the
// read has always answered (an errno sentence, so it is held by its head, not pinned), and the
// lock in the parent is never touched; draft answers its existing `already exists`.
for (const [label, cp] of [['empty', ''], ['dot', '.'], ['dot-slash', './']]) {
  add({
    name: `j101/working-directory-checkpoint-${label}`,
    files: { ...ckpt(baseDoc()), 'work/keep': b64('x') },
    cwd: '@DIR@/work',
    target: cp,
    calls: [LOCK('work.lock', 1, 'none'), OUT(), ST(), PL(), IN()],
    agree: true,
    literal: [[1, isRefusedAsUnreadable, true], [1, leftIn('work.lock'), true], [2, isRefusedAsUnreadable, true], [3, isRefusedAsUnreadable, true], [4, isRefusedAsUnreadable, true]],
  });
}
// J101-X (item 6 of J101-R): any path whose target is a directory is refused the same way, before
// any lock or sweep: `..` from `a/b` took `<dir>/a.lock` (here held, so it waited and answered
// `locked`), and an existing directory `sub` took `sub.lock`. The read's sentence is unchanged.
for (const [label, cp, cwd, lock] of [
  ['dot-dot', '..', '@DIR@/a/b', 'a.lock'],
  ['a-dot-dot', 'x/..', '@DIR@/a/b', 'a/b.lock'],
  ['existing-directory', '@DIR@/sub', null, 'sub.lock'],
  ['existing-directory-slash', '@DIR@/sub/', null, 'sub.lock'],
]) {
  add({
    name: `j101/directory-checkpoint-${label}`,
    files: { ...ckpt(baseDoc()), 'a/b/x/keep': b64('x'), 'sub/keep': b64('x') },
    ...(cwd ? { cwd } : {}),
    target: cp,
    calls: [LOCK(lock, 1, 'none'), OUT(), ST(), PL(), IN()],
    agree: true,
    literal: [[1, isRefusedAsUnreadable, true], [1, leftIn(lock), true], [2, isRefusedAsUnreadable, true], [3, isRefusedAsUnreadable, true], [4, isRefusedAsUnreadable, true]],
  });
}
{
  const JOB = { id: 'job-x', goal: 'ship', done_definition: 'shipped', constraints: ['c'] };
  const REPO = { branch: 'b', head_sha: 'abc1234', dirty: false };
  const T = { id: 'a', title: 'do a', role: 'implementer', verify: 'v-a', data_shape: 'a.json', brief: 'Build a.' };
  for (const [label, cp, cwd, lock] of [['dot-dot', '..', '@DIR@/a/b', 'a.lock'], ['existing-directory', '@DIR@/sub', null, 'sub.lock']]) {
    draftSpecs.push({
      name: `j101/draft-directory-checkpoint-${label}`,
      files: { 'a/b/keep': b64('x'), 'sub/keep': b64('x') },
      ...(cwd ? { cwd } : {}),
      calls: [LOCK(lock, 1, 'none'), { fn: 'draft', args: { job: JOB, tickets: [T], repo: REPO, checkpoint: cp, briefs_dir: '@DIR@/b', write: true }, now: NOW }],
      agree: true,
      literal: [[1, (v) => String(v.reason).endsWith(' already exists; shiftwork_draft never overwrites a job'), true], [1, leftIn(lock), true], [1, leftIn('b/a.md'), false]],
    });
  }
}
{
  const JOB = { id: 'job-x', goal: 'ship', done_definition: 'shipped', constraints: ['c'] };
  const REPO = { branch: 'b', head_sha: 'abc1234', dirty: false };
  const T = { id: 'a', title: 'do a', role: 'implementer', verify: 'v-a', data_shape: 'a.json', brief: 'Build a.' };
  for (const [label, cp] of [['dot', '.'], ['dot-slash', './']]) {
    draftSpecs.push({
      name: `j101/draft-working-directory-checkpoint-${label}`,
      files: { 'work/keep': b64('x') },
      cwd: '@DIR@/work',
      calls: [LOCK('work.lock', 1, 'none'), { fn: 'draft', args: { job: JOB, tickets: [T], repo: REPO, checkpoint: cp, briefs_dir: '@DIR@/b', write: true }, now: NOW }],
      agree: true,
      literal: [[1, leftIn('work.lock'), true], [1, leftIn('b/a.md'), false]],
    });
  }
}

// ---- item 1: the checkpoint's temp is fsynced before the rename and its directory after it
// (the house pattern, `retentionfs.ts`); a draft does the same for each brief and the checkpoint.
// The trace names each fsync by the inode it reached; 2ea1bd8e traced the renames alone.
const TEMP_OF = (name) => `${name}.<pid>.<random>.tmp`;
add({
  name: 'j101/fsync-clock-out-temp-then-directory',
  files: ckpt(baseDoc()),
  calls: [FAULT('trace'), OUT(), FAULT('off')],
  agree: true,
  literal: [[2, (v) => v, [`fsync ${TEMP_OF('checkpoint.json')}`, `rename ${TEMP_OF('checkpoint.json')} -> checkpoint.json`, 'fsync .']]],
});
// J101-X (item 2 of J101-R): each of those fsyncs is the call Node's is (libuv's `uv__fs_fsync`):
// F_FULLFSYNC on darwin, which flushes the drive's cache; 1d62ab44's Python made plain fsync(2)
// there, which does not, so a power cut could still lose a checkpoint Python had renamed.
// Windows is not run (no fcntl; both sides call FlushFileBuffers by their sources).
const SYNC = process.platform === 'darwin' ? 'F_FULLFSYNC' : 'fsync';
add({
  name: 'j101/fsync-is-libuvs-call-on-this-platform',
  files: ckpt(baseDoc()),
  calls: [FAULT('trace-sync-kind'), OUT(), FAULT('off')],
  agree: true,
  literal: [[2, (v) => v, [`${SYNC} ${TEMP_OF('checkpoint.json')}`, `${SYNC} .`]]],
});
{
  const JOB = { id: 'job-x', goal: 'ship', done_definition: 'shipped', constraints: ['c'] };
  const REPO = { branch: 'b', head_sha: 'abc1234', dirty: false };
  const T = { id: 'a', title: 'do a', role: 'implementer', verify: 'v-a', data_shape: 'a.json', brief: 'Build a.' };
  draftSpecs.push({
    name: 'j101/draft-fsync-each-temp-then-its-directory',
    files: {},
    calls: [FAULT('trace'), { fn: 'draft', args: { job: JOB, tickets: [T], repo: REPO, checkpoint: '@DIR@/job.json', briefs_dir: '@DIR@/b', write: true }, now: NOW }, FAULT('off')],
    agree: true,
    literal: [[2, (v) => v, [`fsync ${TEMP_OF('b/a.md')}`, `rename ${TEMP_OF('b/a.md')} -> b/a.md`, 'fsync b', `fsync ${TEMP_OF('job.json')}`, `rename ${TEMP_OF('job.json')} -> job.json`, 'fsync .']]],
  });
}

// ---- item 3 (the fence): the lock is taken over by another writer right after this one wrote it
// (`rob-lock-after-acquire`). 2ea1bd8e wrote anyway, answered ok over the other writer's lock and
// then unlinked that lock; now the writer finds its bytes gone before the rename, writes nothing,
// marks its ledger line uncommitted, and leaves the other writer's lock where it is.
add({
  name: 'j101/fence-a-robbed-holder-writes-nothing',
  files: ckpt(baseDoc()),
  calls: [FAULT('rob-lock-after-acquire'), OUT(), FAULT('off'), ST()],
  agree: true,
  literal: [
    [1, leftIn('checkpoint.json.lock'), true],
    [1, (v, _raw, files) => files['checkpoint.json'] === ckpt(baseDoc())['checkpoint.json'], true],
    [1, (v) => String(v.reason).startsWith('checkpoint lock lost to another clock-out, last log line uncommitted: /') && String(v.reason).endsWith('/checkpoint.json.lock'), true],
  ],
});

// ---- J101-X (BLOCKER 1 of J101-R): a holder frozen past the cap after its fence finds, when it
// renames, its lock taken and its temp swept by the taker. 76a5d8a4 answered `checkpoint
// unwritable, last log line uncommitted: [Errno 2] No such file or directory: '<checkpoint>'`,
// naming a file that is there; now it answers the lock-lost sentence, and the checkpoint is the
// taker's (here untouched).
add({
  name: 'j101/a-holder-whose-temp-was-swept-answers-lock-lost',
  files: ckpt(baseDoc()),
  calls: [FAULT('rob-and-sweep-before-rename'), OUT(), FAULT('off'), ST()],
  agree: true,
  literal: [
    [1, (v, _raw, files) => files['checkpoint.json'] === ckpt(baseDoc())['checkpoint.json'], true],
    [1, (v) => String(v.reason).startsWith('checkpoint lock lost to another clock-out, last log line uncommitted: /') && String(v.reason).endsWith('/checkpoint.json.lock'), true],
  ],
});

// ---- item 3 (the steal): a stale lock is removed only by the waiter holding `<lock>.steal`. A
// marker whose holder is alive (here this runner's own pid) keeps the lock where it is; one whose
// holder is dead is cleared, and the lock with it.
const STEAL_LOCKED = (v) => (v.result === 'ok' ? 'ok' : String(v.reason).startsWith('checkpoint locked by another clock-out') ? 'locked' : v.reason);
add({
  name: 'j101/steal-a-live-waiters-marker-keeps-the-lock',
  files: ckpt(baseDoc()),
  calls: [LOCK('checkpoint.json.lock', 'dead', 'here'), LOCK('checkpoint.json.lock.steal', 'live', 'here'), OUT('N1', 'done', { lock_wait_ms: 300 })],
  agree: true,
  literal: [[2, STEAL_LOCKED, 'locked'], [2, leftIn('checkpoint.json.lock'), true], [2, leftIn('checkpoint.json.lock.steal'), true]],
});
add({
  name: 'j101/steal-a-dead-waiters-marker-is-cleared',
  files: ckpt(baseDoc()),
  calls: [LOCK('checkpoint.json.lock', 'dead', 'here'), LOCK('checkpoint.json.lock.steal', 'dead', 'here'), OUT('N1', 'done', { lock_wait_ms: 3000 })],
  agree: true,
  literal: [[2, STEAL_LOCKED, 'ok'], [2, leftIn('checkpoint.json.lock'), false], [2, leftIn('checkpoint.json.lock.steal'), false]],
});

// ---- item 5: writing the holder's line into a new lock fails (here ENOSPC, injected on a write
// to an open `*.lock`). 2ea1bd8e raised out of clock_out (`OSError` / Node's `Error`) and left the
// lock behind, blocking every writer for the stale window; now the lock is removed. J101-X (item 5
// of J101-R): and the call is refused with nothing written (76a5d8a4 went on unlocked and landed).
const LOCK_UNWRITABLE = (v) => String(v.reason).startsWith('checkpoint lock unwritable, nothing written: /') && String(v.reason).endsWith('.lock');
add({
  name: 'j101/lock-write-fails-the-lock-is-removed',
  files: ckpt(baseDoc()),
  calls: [FAULT('lock-write-enospc'), OUT(), FAULT('off'), ST()],
  agree: true,
  literal: [
    [1, (v) => v.result, 'error'],
    [1, LOCK_UNWRITABLE, true],
    [1, leftIn('checkpoint.json.lock'), false],
    [1, (v, _raw, files) => files['checkpoint.json'] === ckpt(baseDoc())['checkpoint.json'], true],
    [1, leftIn('checkpoint.json.log.jsonl'), false],
  ],
});
{
  const JOB = { id: 'job-x', goal: 'ship', done_definition: 'shipped', constraints: ['c'] };
  const REPO = { branch: 'b', head_sha: 'abc1234', dirty: false };
  const T = { id: 'a', title: 'do a', role: 'implementer', verify: 'v-a', data_shape: 'a.json', brief: 'Build a.' };
  draftSpecs.push({
    name: 'j101/draft-lock-write-fails-the-lock-is-removed',
    files: {},
    calls: [FAULT('lock-write-enospc'), { fn: 'draft', args: { job: JOB, tickets: [T], repo: REPO, checkpoint: '@DIR@/job.json', briefs_dir: '@DIR@/b', write: true }, now: NOW }, FAULT('off')],
    agree: true,
    literal: [[1, (v) => v.result, 'error'], [1, LOCK_UNWRITABLE, true], [1, leftIn('job.json.lock'), false], [1, leftIn('job.json'), false], [1, leftIn('b/a.md'), false]],
  });
}

// ---- item 2: a lock is judged by its holder. One that names this host and a pid no process
// holds (a reaped child) is a dead holder's and is taken at once; 2ea1bd8e judged by mtime alone
// and waited LOCK_WAIT_MS. A live holder here, any holder on another host, a 0.40.x lock
// (`<pid>\n`: no host, so its pid proves nothing) and an unreadable one are judged by age; a
// 0.40.x lock whose pid is alive here is given ten windows, because 0.40.x never refreshes it.
const LOCKED = 'error: checkpoint locked by another clock-out, nothing written: <dir>/checkpoint.json.lock';
const lockSpec = (name, setup, step1) =>
  add({
    name: `j101/lock-${name}`,
    files: ckpt(baseDoc()),
    calls: [...setup, OUT('N1', 'done', { lock_wait_ms: 300 })],
    agree: true,
    literal: [[setup.length, LOCK_ANSWER, step1]],
  });
// J101-X: `foreign` is the refusal of a lock path holding a file no clock-out wrote (item 3 of J101-R)
const LOCK_ANSWER = (v) =>
  v.result === 'ok'
    ? 'ok'
    : String(v.reason).startsWith('checkpoint locked by another clock-out')
      ? 'locked'
      : String(v.reason).startsWith('checkpoint lock is a file no clock-out wrote, nothing written: ')
        ? 'foreign'
        : v.reason;
// J101-X (BLOCKER 1 of J101-R): a live holder on this host is never taken by age alone below
// LOCK_LIVE_CAP_WINDOWS (10) windows; 76a5d8a4 took it past one window, which let a holder frozen
// after its fence overwrite the taker's update. Past the cap it is taken (a reused pid).
lockSpec('live-holder-on-this-host-past-one-window-is-waited-on', [LOCK('checkpoint.json.lock', 'live', 'here'), AGO('checkpoint.json.lock', 100)], 'locked');
lockSpec('live-holder-on-this-host-past-the-cap-is-taken', [LOCK('checkpoint.json.lock', 'live', 'here'), AGO('checkpoint.json.lock', 400)], 'ok');
lockSpec('dead-holder-on-this-host-is-taken-at-once', [LOCK('checkpoint.json.lock', 'dead', 'here')], 'ok');
lockSpec('live-holder-on-this-host-is-waited-on', [LOCK('checkpoint.json.lock', 'live', 'here')], 'locked');
lockSpec('dead-pid-on-another-host-is-waited-on', [LOCK('checkpoint.json.lock', 'dead', 'other')], 'locked');
lockSpec('dead-pid-on-another-host-past-the-window-is-taken', [LOCK('checkpoint.json.lock', 'dead', 'other'), AGO('checkpoint.json.lock', 100)], 'ok');
lockSpec('0.40-lock-with-a-dead-pid-is-waited-on', [LOCK('checkpoint.json.lock', 'dead', 'none')], 'locked');
lockSpec('0.40-lock-with-a-live-pid-past-one-window-is-waited-on', [LOCK('checkpoint.json.lock', 'live', 'none'), AGO('checkpoint.json.lock', 100)], 'locked');
lockSpec('0.40-lock-with-a-live-pid-past-ten-windows-is-taken', [LOCK('checkpoint.json.lock', 'live', 'none'), AGO('checkpoint.json.lock', 400)], 'ok');
// J101-X (item 3 of J101-R): a lock path holding a file no clock-out wrote (a user's `yarn.lock`
// beside a checkpoint named `yarn`) is refused at once and kept, fresh or old: 76a5d8a4 waited on a
// fresh one and REMOVED an old one, then wrote. An empty lock, and a lock half written (a prefix of
// the format), are a clock-out's and keep their answers.
lockSpec('garbage-lock-is-refused-and-kept', [WRITE('checkpoint.json.lock', 'not a pid\n')], 'foreign');
lockSpec('pid-zero-lock-is-refused-and-kept', [WRITE('checkpoint.json.lock', '0\nh\n0123456789abcdef\n')], 'foreign');
lockSpec('a-users-old-lock-file-is-refused-and-kept', [WRITE('checkpoint.json.lock', '# yarn lockfile v1\n'), AGO('checkpoint.json.lock', 3600)], 'foreign');
lockSpec('an-old-empty-lock-is-taken', [WRITE('checkpoint.json.lock', ''), AGO('checkpoint.json.lock', 3600)], 'ok');
lockSpec('an-old-half-written-lock-is-taken', [WRITE('checkpoint.json.lock', '4242\nho'), AGO('checkpoint.json.lock', 3600)], 'ok');
add({
  name: 'j101/a-users-lock-file-is-never-removed',
  files: ckpt(baseDoc()),
  calls: [WRITE('checkpoint.json.lock', '# yarn lockfile v1\n'), AGO('checkpoint.json.lock', 3600), OUT('N1', 'done', { lock_wait_ms: 300 })],
  agree: true,
  literal: [[2, leftIn('checkpoint.json.lock'), true], [2, (v, _raw, files) => files['checkpoint.json'] === ckpt(baseDoc())['checkpoint.json'], true]],
});
{
  const JOB = { id: 'job-x', goal: 'ship', done_definition: 'shipped', constraints: ['c'] };
  const REPO = { branch: 'b', head_sha: 'abc1234', dirty: false };
  const T = { id: 'a', title: 'do a', role: 'implementer', verify: 'v-a', data_shape: 'a.json', brief: 'Build a.' };
  draftSpecs.push({
    name: 'j101/draft-a-users-lock-file-is-never-removed',
    files: {},
    calls: [WRITE('job.json.lock', '# yarn lockfile v1\n'), AGO('job.json.lock', 3600), { fn: 'draft', args: { job: JOB, tickets: [T], repo: REPO, checkpoint: '@DIR@/job.json', briefs_dir: '@DIR@/b', write: true }, now: NOW }],
    agree: true,
    literal: [[2, (v) => v.result, 'error'], [2, leftIn('job.json.lock'), true], [2, leftIn('job.json'), false], [2, leftIn('b/a.md'), false]],
  });
}

// ---- item 6: under the lock, a killed writer's `<checkpoint>.<pid>.<8 hex>.tmp` is removed when
// its pid is provably gone (99999999: past every host's pid_max, so kill(pid, 0) is ESRCH on both
// runtimes) or it is older than the stale window; a live writer's young temp (pid 1, always
// alive), another checkpoint's temp, a name that is not the pattern and a directory are left.
// 2ea1bd8e left every one of them.
const SWEEP_SETUP = [
  WRITE('checkpoint.json.99999999.0badc0de.tmp', '{"half":'),
  WRITE('checkpoint.json.1.0badc0de.tmp', '{"half":'),
  WRITE('checkpoint.json.1.0badc0df.tmp', '{"half":'),
  AGO('checkpoint.json.1.0badc0df.tmp', 100),
  WRITE('other.json.99999999.0badc0de.tmp', '{"half":'),
  WRITE('checkpoint.json.99999999.notahex.tmp', '{"half":'),
  { fn: 'mkdir', path: 'checkpoint.json.99999999.0badc0dd.tmp' },
];
add({
  name: 'j101/sweep-a-dead-or-old-writers-temp-only',
  files: ckpt(baseDoc()),
  calls: [...SWEEP_SETUP, OUT()],
  agree: true,
  literal: [
    [SWEEP_SETUP.length, (v) => v.result, 'ok'],
    [SWEEP_SETUP.length, leftIn('checkpoint.json.99999999.0badc0de.tmp'), false],
    [SWEEP_SETUP.length, leftIn('checkpoint.json.1.0badc0df.tmp'), false],
    [SWEEP_SETUP.length, leftIn('checkpoint.json.1.0badc0de.tmp'), true],
    [SWEEP_SETUP.length, leftIn('other.json.99999999.0badc0de.tmp'), true],
    [SWEEP_SETUP.length, leftIn('checkpoint.json.99999999.notahex.tmp'), true],
  ],
});
{
  const JOB = { id: 'job-x', goal: 'ship', done_definition: 'shipped', constraints: ['c'] };
  const REPO = { branch: 'b', head_sha: 'abc1234', dirty: false };
  const T = { id: 'a', title: 'do a', role: 'implementer', verify: 'v-a', data_shape: 'a.json', brief: 'Build a.' };
  draftSpecs.push({
    name: 'j101/draft-sweep-a-dead-writers-temp',
    files: {},
    calls: [WRITE('job.json.99999999.0badc0de.tmp', '{"half":'), { fn: 'draft', args: { job: JOB, tickets: [T], repo: REPO, checkpoint: '@DIR@/job.json', briefs_dir: '@DIR@/b', write: true }, now: NOW }],
    agree: true,
    literal: [[1, (v) => v.result, 'draft'], [1, leftIn('job.json.99999999.0badc0de.tmp'), false]],
  });
}

// ---- J101-X (item 4 of J101-R): a draft to `<existing>/` (a trailing separator) overwrote the
// job there: `lexists` answered false (ENOTDIR) while the rename landed on the file itself. It is
// now refused as the name without the separator is, and the job is left byte for byte.
{
  const JOB = { id: 'job-x', goal: 'ship', done_definition: 'shipped', constraints: ['c'] };
  const REPO = { branch: 'b', head_sha: 'abc1234', dirty: false };
  const T = { id: 'a', title: 'do a', role: 'implementer', verify: 'v-a', data_shape: 'a.json', brief: 'Build a.' };
  draftSpecs.push({
    name: 'j101/draft-to-an-existing-job-with-a-trailing-slash-is-refused',
    files: ckpt(baseDoc()),
    calls: [{ fn: 'draft', args: { job: JOB, tickets: [T], repo: REPO, checkpoint: '@DIR@/checkpoint.json/', briefs_dir: '@DIR@/b', write: true }, now: NOW }],
    agree: true,
    literal: [
      [0, (v) => String(v.reason).endsWith('/checkpoint.json/ already exists; shiftwork_draft never overwrites a job'), true],
      [0, (v, _raw, files) => files['checkpoint.json'] === ckpt(baseDoc())['checkpoint.json'], true],
      [0, leftIn('b/a.md'), false],
    ],
  });
}

// ---- J101-X (item 7 of J101-R): a draft is fenced as clock_out is. Its lock is taken over right
// after it wrote it (`rob-lock-after-acquire`): 76a5d8a4 renamed the checkpoint anyway (`draft`),
// over whatever the new holder made; now it writes the briefs it had, no checkpoint, and answers
// the lock-lost sentence, leaving the other writer's lock.
{
  const JOB = { id: 'job-x', goal: 'ship', done_definition: 'shipped', constraints: ['c'] };
  const REPO = { branch: 'b', head_sha: 'abc1234', dirty: false };
  const T = { id: 'a', title: 'do a', role: 'implementer', verify: 'v-a', data_shape: 'a.json', brief: 'Build a.' };
  draftSpecs.push({
    name: 'j101/draft-fence-a-robbed-holder-writes-no-checkpoint',
    files: {},
    calls: [FAULT('rob-lock-after-acquire'), { fn: 'draft', args: { job: JOB, tickets: [T], repo: REPO, checkpoint: '@DIR@/job.json', briefs_dir: '@DIR@/b', write: true }, now: NOW }, FAULT('off')],
    agree: true,
    literal: [
      [1, (v) => v.result, 'error'],
      [1, (v) => String(v.reason).startsWith('checkpoint lock lost to another clock-out, checkpoint not written: /') && String(v.reason).endsWith('/job.json.lock'), true],
      [1, leftIn('job.json'), false],
      [1, leftIn('job.json.lock'), true],
    ],
  });
}

export const J93_SPECS = specs;
export const J93_DRAFT_SPECS = draftSpecs;

// ===================================================================================== the runner

/** A step as one short line: what the call answered, or what it raised. Paths in it are `<dir>`. */
export function brief(step, dir, { raisedClassOnly = false } = {}) {
  const r = step.r;
  const un = (s) =>
    s
      .split(dir)
      .join('<dir>')
      .replace(/\.\d+\.[0-9a-f]{8}\.tmp/g, '.<pid>.<random>.tmp')
      .replace(/(ERR_INVALID_ARG_VALUE): .*$/s, '$1');
  if (r.raised !== undefined) {
    const cls = r.raised.replace(/^Py/, '');
    return raisedClassOnly ? `RAISE ${cls}` : `RAISE ${cls}: ${un(r.msg)}`;
  }
  if (r.value === null) return 'null';
  const v = JSON.parse(r.value);
  if (v.result === 'error') return `error: ${un(v.reason)}`;
  return [v.result, v.cursor ? `cursor=${v.cursor}` : null, v.reason ? un(v.reason) : null].filter(Boolean).join(' ');
}

/** The step, with the exception class normalised and the files kept as the harness read them. */
function normal(step) {
  const r = step.r.raised === undefined ? step.r : { raised: step.r.raised.replace(/^Py/, ''), msg: step.r.msg };
  return { r, files: step.files };
}

const withDir = (v, dir) => JSON.parse(JSON.stringify(v).split('@DIR@').join(dir.replace(/\\/g, '\\\\').replace(/"/g, '\\"')));

// ---- J101-1 (#351): the lock a spec plants, and the OS calls a spec traces or fails, per side.

/**
 * A pid no process holds: a child this harness started and reaped. Each side makes its own, so
 * the snapshot masks it (`<dead>`), as it masks this process's own pid (`<live>`) and the host.
 */
function deadPid() {
  const r = spawnSync(process.execPath, ['-e', '0']);
  return r.pid;
}

/**
 * `{fn: 'lock', path, pid, host, nonce}`: plant `path` as a lock file. `pid` is `dead`, `live` (this
 * process) or a number; `host` is `here`, `other` or `none` (a 0.40.x lock: `<pid>\n` alone); the
 * nonce, when asked for, is a fixed one. `raw` plants the bytes as given instead.
 */
function lockText(call, subs) {
  if (call.raw !== undefined) return Buffer.from(call.raw, 'base64');
  let pid = call.pid;
  if (pid === 'dead') {
    pid = deadPid();
    subs.set(String(pid), '<dead>');
  } else if (pid === 'live') {
    pid = process.pid;
    subs.set(String(pid), '<live>');
  }
  if (call.host === 'none') return `${pid}\n`;
  const host = call.host === 'here' ? hostname() : 'host-that-is-not-this-one.invalid';
  if (call.host === 'here') subs.set(host, '<host>');
  return `${pid}\n${host}\n${'0123456789abcdef'}\n`;
}

/** The snapshot with every lock-like file's pids and host masked (`lockText`). */
function masked(files, subs) {
  if (subs.size === 0) return files;
  const out = {};
  for (const [name, content] of Object.entries(files)) {
    if (!/\.(lock|steal)$/.test(name) || content.startsWith('->')) {
      out[name] = content;
      continue;
    }
    const text = Buffer.from(content, 'base64').toString('utf8');
    const lines = text.split('\n').map((line) => subs.get(line) ?? line);
    out[name] = Buffer.from(lines.join('\n'), 'utf8').toString('base64');
  }
  return out;
}

/** The name, relative to `root`, of the entry under it with this inode, or `null`. */
function nameOfInode(root, ino) {
  const walk = (d) => {
    if (lstatSync(d, { bigint: true }).ino === ino) return relative(root, d) || '.';
    let names = [];
    try {
      names = readdirSync(d).sort();
    } catch {
      return null;
    }
    for (const n of names) {
      const p = join(d, n);
      const st = lstatSync(p, { bigint: true });
      if (st.ino === ino) return relative(root, p);
      if (st.isDirectory()) {
        const hit = walk(p);
        if (hit !== null) return hit;
      }
    }
    return null;
  };
  return walk(root);
}

const TEMP = /\.\d+\.[0-9a-f]{8}\.tmp$/;
const templess = (name) => (name === null ? '(outside)' : name.replace(TEMP, '.<pid>.<random>.tmp'));
/** The bytes `rob-lock-after-acquire` puts in a lock: another writer's, on another host. */
const ROBBER = '1\nrobber.invalid\nfedcba9876543210\n';
const SAVED = { fsyncSync: fs.fsyncSync, renameSync: fs.renameSync, writeSync: fs.writeSync };
let tracing = null;

/**
 * `{fn: 'fault', kind}`: `trace` records each fsync (of what, by inode) and rename under the case
 * directory; `lock-write-enospc` makes a write to an open `*.lock` file fail ENOSPC; `off` puts the
 * calls back and answers the trace. Node's own `fs` exports are swapped (`syncBuiltinESMExports`),
 * so the compiled modules' named imports see it; the reference swaps `os.fsync` / `os.replace` /
 * `os.write` the same way.
 */
function fault(kind, root) {
  if (kind === 'off') {
    Object.assign(fs, SAVED);
    syncBuiltinESMExports();
    const trace = tracing;
    tracing = null;
    return trace;
  }
  if (kind === 'trace') {
    tracing = [];
    fs.fsyncSync = (fd) => {
      tracing.push(`fsync ${templess(nameOfInode(root, fs.fstatSync(fd, { bigint: true }).ino))}`);
      return SAVED.fsyncSync(fd);
    };
    const real = fs.realpathSync(root);
    fs.renameSync = (a, b) => {
      const inside = (p) => {
        for (const r of [root, real]) if (String(p).startsWith(`${r}/`)) return templess(relative(r, String(p)));
        return '(outside)';
      };
      tracing.push(`rename ${inside(a)} -> ${inside(b)}`);
      return SAVED.renameSync(a, b);
    };
  } else if (kind === 'trace-sync-kind') {
    // J101-X (#351, item 2 of J101-R): the call the OS receives for each `fs.fsyncSync`. Node does
    // not expose it; this is libuv's `uv__fs_fsync` as written: F_FULLFSYNC on darwin (it falls
    // back to F_BARRIERFSYNC, then fsync(2), only where the file system refuses it), fsync(2)
    // elsewhere. The reference traces the calls CPython actually makes.
    tracing = [];
    const how = process.platform === 'darwin' ? 'F_FULLFSYNC' : 'fsync';
    fs.fsyncSync = (fd) => {
      tracing.push(`${how} ${templess(nameOfInode(root, fs.fstatSync(fd, { bigint: true }).ino))}`);
      return SAVED.fsyncSync(fd);
    };
  } else if (kind === 'rob-lock-after-acquire') {
    // the moment a lock is written, another writer's bytes replace it: a holder robbed at once
    let robbing = false;
    fs.writeSync = (fd, ...rest) => {
      const n = SAVED.writeSync(fd, ...rest);
      if (robbing) return n;
      const name = nameOfInode(root, fs.fstatSync(fd, { bigint: true }).ino);
      if (name !== null && name.endsWith('.lock')) {
        robbing = true;
        try {
          writeFileSync(join(root, name), ROBBER);
        } finally {
          robbing = false;
        }
      }
      return n;
    };
  } else if (kind === 'rob-and-sweep-before-rename') {
    // J101-X: a holder frozen past the cap after its fence: by the time it renames, another writer
    // has taken its lock and swept its temp (the rename's source is gone)
    fs.renameSync = (a, b) => {
      if (TEMP.test(String(a)) && !TEMP.test(String(b))) {
        writeFileSync(`${b}.lock`, ROBBER);
        fs.unlinkSync(a);
      }
      return SAVED.renameSync(a, b);
    };
  } else if (kind === 'lock-write-enospc') {
    fs.writeSync = (fd, ...rest) => {
      const name = nameOfInode(root, fs.fstatSync(fd, { bigint: true }).ino);
      if (name !== null && name.endsWith('.lock')) {
        throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC', errno: -28, syscall: 'write' });
      }
      return SAVED.writeSync(fd, ...rest);
    };
  } else throw new Error(`unknown fault ${kind}`);
  syncBuiltinESMExports();
  return null;
}

/** Run `list` on each side over the same directories; answers `{ py, nd, dirs }`. */
export async function j93Run(ctx, list, refPath, label) {
  const dist = pathToFileURL(join(ctx.runtimeTs, 'dist', '/'));
  const sw = await import(new URL('shiftwork.js', dist));
  const { dumpJson, parseJson } = await import(new URL('pyjson.js', dist));
  const dirs = list.map((_, i) => join(ctx.scratch, `j93-${label}-${i}`));
  const cases = list.map((s, i) => ({
    name: s.name,
    dir: dirs[i],
    files: s.files,
    target: typeof s.target === 'string' ? s.target.split('@DIR@').join(dirs[i]) : null,
    cwd: s.cwd ? s.cwd.split('@DIR@').join(dirs[i]) : null,
    calls: list[i].calls.map((c) => {
      const x = withDir(c, dirs[i]);
      return x.fn === 'draft' ? { ...x, args: J(x.args) } : x;
    }),
  }));
  const answer = ctx.runPython(refPath, { op: 'j93', cases });
  const py = answer.results;
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  const ub = (s) => Buffer.from(s, 'base64');
  const snapshot = (root) => {
    const out = {};
    const walk = (d) => {
      let names = [];
      try {
        names = readdirSync(d).sort();
      } catch {
        return;
      }
      for (const n of names) {
        const p = join(d, n);
        const st = lstatSync(p);
        if (st.isSymbolicLink()) out[relative(root, p)] = `->${readlinkSync(p)}`;
        else if (st.isDirectory()) walk(p);
        else {
          try {
            out[relative(root, p)] = readFileSync(p).toString('base64');
          } catch {
            out[relative(root, p)] = b64('<unreadable>');
          }
        }
      }
    };
    walk(root);
    return out;
  };
  const nd = cases.map((c) => {
    mkdirSync(c.dir, { recursive: true });
    for (const [rel, content] of Object.entries(c.files ?? {})) {
      try {
        const p = join(c.dir, rel);
        mkdirSync(join(p, '..'), { recursive: true });
        writeFileSync(p, ub(content));
      } catch {
        /* the same setup failure as the reference's */
      }
    }
    const target = c.target ?? join(c.dir, 'checkpoint.json');
    const steps = [];
    const home = process.cwd();
    const subs = new Map();
    if (c.cwd) {
      mkdirSync(c.cwd, { recursive: true });
      process.chdir(c.cwd);
    }
    for (const call of c.calls) {
      let r;
      try {
        let v = null;
        const arg = (s) => (s === null || s === undefined ? null : parseJson(ub(s).toString('utf8')));
        if (call.fn === 'clock_in') v = sw.clockIn(target, call.unit_id ?? null, { now: call.now ?? 0 });
        else if (call.fn === 'status') v = sw.status(target);
        else if (call.fn === 'plan') v = sw.planBatches(target);
        else if (call.fn === 'clock_out') {
          v = sw.clockOut(target, call.unit, call.status, arg(call.handoff_patch), arg(call.history_entry), arg(call.accounting), {
            now: call.now ?? 0,
            ...(call.follow_ups ? { followUps: arg(call.follow_ups) } : {}),
            ...(call.agreements ? { agreements: arg(call.agreements) } : {}),
            ...(call.conclusion ? { conclusion: arg(call.conclusion) } : {}),
            ...(call.agent_id ? { agentId: arg(call.agent_id) } : {}),
            ...(call.lock_wait_ms !== undefined ? { lockWaitMs: call.lock_wait_ms } : {}),
          });
        } else if (call.fn === 'draft') {
          const a = arg(call.args);
          const g = (k) => (a.v.has(k) ? a.v.get(k) : undefined);
          v = sw.draft({ job: g('job'), tickets: g('tickets'), repo: g('repo'), checkpoint: g('checkpoint'), briefsDir: g('briefs_dir'), handoff: g('handoff'), artifacts: g('artifacts'), write: g('write') });
        } else if (call.fn === 'write') {
          const p = join(c.dir, call.path);
          mkdirSync(join(p, '..'), { recursive: true });
          writeFileSync(p, ub(call.content));
        } else if (call.fn === 'mkdir') mkdirSync(join(c.dir, call.path), { recursive: true });
        else if (call.fn === 'symlink') symlinkSync(call.to, join(c.dir, call.link));
        else if (call.fn === 'utime') {
          // `ago` (J101-1): seconds before the real clock, for a lock judged by its real age
          const t = call.ago !== undefined ? Date.now() / 1000 - call.ago : call.t;
          utimesSync(join(c.dir, call.path), t, t);
        }
        else if (call.fn === 'lock') writeFileSync(join(c.dir, call.path), lockText(call, subs));
        else if (call.fn === 'fault') {
          const trace = fault(call.kind, c.dir);
          if (trace !== null) v = parseJson(JSON.stringify(trace));
        } else throw new Error(`unknown j93 fn ${call.fn}`);
        r = { value: v === null ? null : dumpJson(v) };
      } catch (e) {
        r = { raised: e?.constructor?.name ?? 'Error', msg: String(e?.message ?? e) };
      }
      steps.push({ r, files: masked(snapshot(c.dir), subs) });
    }
    fault('off', c.dir);
    process.chdir(home);
    return { name: c.name, steps };
  });
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  return { py, nd, dirs, python: answer.python };
}

/**
 * J93-RF: a pin that is not one value on every supported CPython. `want` is the brief itself, or
 * `{ '<=3.13': brief, '>=3.14': brief }`, keyed on the `[major, minor]` the reference interpreter
 * reported for this run (`shiftwork_ref.py`'s `j93` op). An interpreter no key admits, or a run
 * that reported none, is an error, never a silent pass.
 */
export function perInterpreter(want, python) {
  if (want === null || typeof want !== 'object' || Array.isArray(want)) return want;
  if (!Array.isArray(python)) throw new Error('a per-interpreter pin needs the reference interpreter version, and the run reported none');
  const [major, minor] = python;
  const at = major * 1000 + minor;
  for (const [key, value] of Object.entries(want)) {
    const m = /^(<=|>=)(\d+)\.(\d+)$/.exec(key);
    if (!m) throw new Error(`per-interpreter pin key ${JSON.stringify(key)} is not <=X.Y or >=X.Y`);
    const bound = Number(m[2]) * 1000 + Number(m[3]);
    if (m[1] === '<=' ? at <= bound : at >= bound) return value;
  }
  throw new Error(`no per-interpreter pin for Python ${major}.${minor}: ${JSON.stringify(Object.keys(want))}`);
}

/**
 * Turn one `j93Run` into suite cases. `agree` specs: one differential case per step plus a literal
 * per side for each pin. `unruled` specs: one `ruling:` case per differing step (required to
 * differ) and a literal per side for each pin, which is how a side that moves while the other
 * stays put is still caught. `unpinned` collects the specs that carry no pin, so a run can say so.
 */
export function j93Cases(list, run, prefix) {
  const cases = [];
  list.forEach((spec, i) => {
    const dir = run.dirs[i];
    const py = run.py[i].steps;
    const nd = run.nd[i].steps;
    const steps = Math.max(py.length, nd.length);
    if (spec.agree) {
      for (let s = 0; s < steps; s += 1) {
        cases.push({ name: `${prefix}/${spec.name}/${s}:${spec.calls[s]?.fn ?? '?'}`, kind: 'json', expected: py[s] ? normal(py[s]) : '(missing)', actual: nd[s] ? normal(nd[s]) : '(missing)' });
      }
      for (const [s, want] of PINS[spec.name] ?? []) {
        cases.push({ name: `${prefix}/pin/${spec.name}/${s}`, kind: 'json', expected: { python: want, node: want }, actual: { python: py[s] ? brief(py[s], dir) : '(missing)', node: nd[s] ? brief(nd[s], dir) : '(missing)' } });
      }
      // `literal`: [step, extract(answer, its dumped text, the files after the step, the case
      // directory), value] — a value read out of the answer (or what it left), held per side
      const read = (st, f) => {
        if (!st) return '(missing)';
        if (st.r.raised !== undefined) return `RAISE ${st.r.raised.replace(/^Py/, '')}`;
        return st.r.value === null ? null : f(JSON.parse(st.r.value), st.r.value, st.files, dir);
      };
      for (const [s, f, want] of spec.literal ?? []) {
        cases.push({ name: `${prefix}/literal/${spec.name}/${s}`, kind: 'json', expected: { python: want, node: want }, actual: { python: read(py[s], f), node: read(nd[s], f) } });
      }
    } else {
      for (let s = 0; s < steps; s += 1) {
        const a = py[s] ? normal(py[s]) : '(missing)';
        const b = nd[s] ? normal(nd[s]) : '(missing)';
        // A pinned step always gets its ruling case, so a side that comes to agree turns it red
        // instead of making it vanish; an unpinned step has one only while it differs.
        const pinned = (PINS[spec.name] ?? []).some(([step]) => step === s);
        if (!pinned && JSON.stringify(a) === JSON.stringify(b)) continue;
        cases.push({ name: `${prefix}/ruling: ${spec.name}/${s}:${spec.calls[s]?.fn ?? '?'}`, kind: 'json', expected: a, actual: b, ruling: spec.ruled ?? UNRULED + spec.unruled });
      }
      for (const [s, wantPy, wantNd] of PINS[spec.name] ?? []) {
        cases.push({ name: `${prefix}/pin/${spec.name}/${s}`, kind: 'json', expected: { python: perInterpreter(wantPy, run.python), node: wantNd }, actual: { python: py[s] ? brief(py[s], dir, { raisedClassOnly: true }) : '(missing)', node: nd[s] ? brief(nd[s], dir, { raisedClassOnly: true }) : '(missing)' } });
      }
    }
  });
  return cases;
}
