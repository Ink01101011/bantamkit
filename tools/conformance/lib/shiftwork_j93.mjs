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
 *
 * The raised CLASS is compared after the port's `Py` prefix is dropped (`PyUnicodeDecodeError` is
 * `UnicodeDecodeError`), and the raised MESSAGE only for an `agree` spec: CPython's and V8's own
 * texts for NUL bytes, recursion and the like are not ours to pin across Python and Node releases,
 * so a literal pin for a raise names the class alone.
 *
 * POSIX only: the specs plant symlinks and read modes the way the `shiftwork` suite's own symlink
 * session does, and that session is withheld on win32 for the same reason.
 */
import { mkdirSync, readFileSync, readdirSync, lstatSync, readlinkSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pathToFileURL } from 'node:url';

/**
 * The literal answers, per spec: `{ name: [[step, brief], ...] }` for an `agree` spec (the sentence
 * or raise both sides gave, read off the reference at 9da1083a and checked by eye) and
 * `{ name: [[step, pythonBrief, nodeBrief], ...] }` for an `unruled` one. Steps whose answer is
 * not a sentence, and sentences that carry an errno (its number differs by OS), are not pinned:
 * the differential compares them.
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
const ST = () => ({ fn: 'status' });
const PL = () => ({ fn: 'plan' });

// ============================================================================================ specs

/**
 * `{ name, files, calls, target?, agree | unruled }`. Its pins are in `PINS` above; `brief()` below says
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
  calls: [WRITE('real.lock', '1\n'), AGED('real.lock', 100), { fn: 'symlink', to: 'real.lock', link: 'checkpoint.json.lock' }, OUT()],
  agree: true,
});
add({
  name: 'lock/killed-writer-leftovers-are-ignored',
  files: ckpt(baseDoc()),
  calls: [WRITE('checkpoint.json.4242.deadbeef.tmp', '{"half":'), WRITE('checkpoint.json.lock', '4242\n'), AGED('checkpoint.json.lock', 100), OUT(), ST()],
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

// ====================================================================================== divergences

/**
 * Each of these is an input on which the hand-written Python and the TypeScript port answer
 * differently at 9da1083a. None is fixed here. `why` is what the orchestrator reads. Which of the
 * two behaviours is right is the orchestrator's call: G5 generates the Python from the TypeScript,
 * so the port's behaviour is what ships unless a ruling changes it.
 */
const unruled = (name, why, spec) => add({ name: `unruled/${name}`, unruled: why, ...spec });
const out1 = (over = {}) => OUT('N1', 'done', over);
{
  // D1 -- arguments of the wrong kind, below the MCP layer (both servers' argument model refuses these first)
  for (const [k, v] of Object.entries({ true: true, one: 1, 'one-and-a-half': 1.5, 'a-string': 'x', 'a-list-of-a-number': [1], 'a-list-of-a-string': ['x'] })) {
    unruled(`handoff-patch-${k}`, 'a handoff_patch that is not an object: Python raises out of `handoff.update(...)` before anything is written; Node reads it as {} and writes', {
      files: ckpt(baseDoc()), calls: [out1({ handoff_patch: J(v) })],
    });
  }
  // D2 -- follow-ups of the wrong kind (the first five are below the MCP layer; the three items are refused there too)
  for (const [k, v] of Object.entries({ true: true, one: 1, 'one-and-a-half': 1.5, 'a-string': 'x', 'an-object': { a: 1 } })) {
    unruled(`follow-ups-${k}`, 'follow_ups that is not a list: Python raises (`for item in follow_ups`); Node reads it as no follow-ups and writes', {
      files: ckpt(baseDoc()), calls: [out1({ follow_ups: J(v) })],
    });
  }
  for (const [k, v] of Object.entries({ 'a-number-item': [1], 'a-string-item': ['x'], 'a-null-item': [null] })) {
    unruled(`follow-ups-${k}`, 'a follow-up item that is not an object: Python raises AttributeError out of `item.get`; Node answers `follow-up None names brief None, which is not a file`', {
      files: ckpt(baseDoc()), calls: [out1({ follow_ups: J(v) })],
    });
  }
  const fb = { id: 'F1', title: 'f one', brief_path: 'briefs/F1.md', role: 'implementer' };
  const fuFiles = { ...ckpt(baseDoc()), 'briefs/F1.md': b64('x\n') };
  unruled('follow-up-id-is-a-list', 'a follow-up id that is unhashable: Python raises TypeError out of `known.add`; Node answers the planner sentence `nodes[3].id must be a string`', {
    files: fuFiles, calls: [out1({ follow_ups: J([{ ...fb, id: ['x'] }]) })],
  });
  unruled('follow-up-id-is-an-object', 'as above, an object id', { files: fuFiles, calls: [out1({ follow_ups: J([{ ...fb, id: { a: 1 } }]) })] });
  unruled('follow-up-brief-path-with-a-nul', 'a follow-up brief_path holding NUL: Python answers `names brief ..., which is not a file`; Node raises PyOSError out of the file test', {
    files: fuFiles, calls: [out1({ follow_ups: J([{ ...fb, brief_path: 'briefs/F1.md\u0000' }]) })],
  });
  unruled('follow-up-depends-on-is-a-string', 'a follow-up depends_on that is a string: Python iterates its characters and the planner answers `node F1 depends on N, which no node declares`; Node writes it and the schema answers `refused to write: ...is not of type array`', {
    files: fuFiles, calls: [out1({ follow_ups: J([{ ...fb, depends_on: 'N1' }]) })],
  });
  unruled('follow-up-touches-is-a-string', 'a follow-up touches that is a string: Python answers the planner sentence `node F1 touches "a", which is not a plain relative path`; Node writes it and the schema answers `refused to write`', {
    files: fuFiles, calls: [out1({ follow_ups: J([{ ...fb, touches: 'a' }]) })],
  });
  // D3 -- agreements of the wrong kind
  for (const [k, v] of Object.entries({ true: true, one: 1, 'one-and-a-half': 1.5, 'a-string': 'x', 'a-list-of-a-number': [1], 'a-list-of-a-string': ['x'] })) {
    unruled(`agreements-${k}`, 'agreements that is not an object: Python raises AttributeError out of `change.get`; Node reads it as no change and writes', {
      files: ckpt(baseDoc()), calls: [out1({ agreements: J(v) })],
    });
  }
  // D3b -- the members of an agreements change that are not strings, or not lists
  for (const [k, v] of Object.entries({ 'adopt-a-number': { adopt: [5] }, 'adopt-a-string': { adopt: 'abc' }, 'adopt-an-object': { adopt: { z: 1 } }, 'retire-a-string': { retire: 'a1' }, 'retire-an-object': { retire: { a1: 1 } }, 'adopt-a-list-item': { adopt: [['x']] } })) {
    unruled(`agreements-${k}`, 'agreements whose adopt or retire holds what is not a list of strings: Python iterates it as it stands (a string by character, an object by key) and adopts or retires what it finds, the schema then refusing a number; Node ignores a member that is not a list and drops a non-string item', {
      files: ckpt(baseDoc()), calls: [out1({ agreements: J(v) })],
    });
  }
  // D4 -- a checkpoint that nests JSON 20,000 deep
  unruled('checkpoint-nested-20000-deep', 'a checkpoint that nests 20000 arrays: both raise, Python RecursionError out of the decoder and Node RangeError out of the stack; between about 2000 and 5000 levels (Python 3.12) Python answers `checkpoint invalid` where Node raises, and on Python 3.11 Python raises from about 990 levels where Node answers up to about 2000', {
    files: { 'checkpoint.json': Buffer.from(`${'['.repeat(20000)}${']'.repeat(20000)}`).toString('base64') }, calls: [ST()],
  });
  // D5 -- a path no filesystem call accepts
  unruled('checkpoint-path-with-a-nul', 'a checkpoint path holding NUL: Python raises ValueError (embedded null byte); Node answers `checkpoint unreadable: [Errno 0] ERR_INVALID_ARG_VALUE...`', {
    files: ckpt(baseDoc()), target: '@DIR@/checkpoint.json\u0000x', calls: [ST()],
  });
  unruled('checkpoint-path-with-a-lone-surrogate', 'a checkpoint path holding a lone surrogate: Python raises UnicodeEncodeError; Node encodes it as U+FFFD and answers `checkpoint unreadable: [Errno 2]`', {
    files: ckpt(baseDoc()), target: '@DIR@/cp\ud800.json', calls: [ST()],
  });
  // D6 -- a relay probe the process cannot be started with
  const relayDoc = (probe) => {
    const d = baseDoc();
    d.handoff.open_questions = [{ q: 'q', kind: 'relay', probe }];
    return d;
  };
  unruled('relay-probe-with-a-nul', 'a relay probe holding NUL: both raise, Python ValueError and Node TypeError, instead of leaving the question pending', {
    files: ckpt(relayDoc('true\u0000false')), calls: [IN()],
  });
  unruled('relay-probe-with-a-lone-surrogate', 'a relay probe holding a lone surrogate: Python raises UnicodeEncodeError; Node starts the shell with U+FFFD in the command and answers by its exit status', {
    files: ckpt(relayDoc('test "\ud800" = "x"')), calls: [IN()],
  });
  unruled('relay-probe-with-an-ignored-lone-surrogate', 'as above, in a comment of a probe that exits 0: Python raises, Node resolves the question and briefs', {
    files: ckpt(relayDoc('true # \ud800')), calls: [IN()],
  });
  // D7 -- a ledger line the port reads through JavaScript numbers
  const exp = experiment();
  unruled('ledger-frozen-base-sha-is-a-float', 'a `frozen` ledger line whose base_sha is the float 1.0: Python spells it `1.0` in the drift sentence; Node reads the ledger through `toJs` and spells it `1`', {
    files: { ...ckpt(exp), 'checkpoint.json.log.jsonl': b64('{"event":"frozen","ts":"x","base_sha":1.0,"harness":"h"}\n') }, calls: [IN('K1')],
  });
  unruled('ledger-frozen-base-sha-is-past-2-53', 'a `frozen` line whose base_sha is 123456789012345678901234567890: Python spells it exactly; Node spells it 1.2345678901234568e+29', {
    files: { ...ckpt(exp), 'checkpoint.json.log.jsonl': b64('{"event":"frozen","ts":"x","base_sha":123456789012345678901234567890,"harness":"h"}\n') }, calls: [IN('K1')],
  });
  unruled('ledger-frozen-base-sha-is-a-list-holding-a-float', 'a `frozen` line whose base_sha is [1, 2.0]: Python spells the list `[1, 2.0]`; Node spells it `[1, 2]`', {
    files: { ...ckpt(exp), 'checkpoint.json.log.jsonl': b64('{"event":"frozen","ts":"x","base_sha":[1,2.0],"harness":"h"}\n') }, calls: [IN('K1')],
  });
  unruled('ledger-candidate-spent-is-past-2-53', 'a candidate whose ledger tokens are 99999999999999999999: Python names that figure in the budget sentence; Node names 100000000000000000000', {
    files: { ...ckpt(exp), 'checkpoint.json.log.jsonl': b64('{"unit":"K1","tokens":99999999999999999999}\n') }, calls: [IN('K1')],
  });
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
  dspec('write/stale-lock-is-taken-over', at(), [WRITE('job.json.lock', '1\n'), AGED('job.json.lock', 100)], { agree: true });
  // the divergences
  const du = (name, why, args) => draftSpecs.push({ name: `unruled/${name}`, unruled: why, files: {}, calls: [{ fn: 'draft', args, now: NOW }, ST()] });
  du('write-title-with-a-lone-surrogate', 'a ticket title holding a lone surrogate, with write true: Python raises UnicodeEncodeError out of `brief["bytes"].encode`; Node writes the brief with U+FFFD and the checkpoint', at({}, { title: 'a\ud800b' }));
  du('write-brief-with-a-lone-surrogate', 'as above, in the brief text', at({}, { brief: 'a\ud800b' }));
  du('write-checkpoint-path-with-a-nul', 'a draft checkpoint path holding NUL, with write true: Python raises ValueError out of `os.path.lexists`; Node answers `checkpoint ... unwritable` and has already written the brief', at({ checkpoint: '@DIR@/job\u0000.json' }));
  du('write-briefs-dir-with-a-nul', 'a briefs_dir holding NUL: Python raises ValueError out of `mkdir`; Node answers `brief ... unwritable`', at({ briefs_dir: '@DIR@/b\u0000' }));
  du('write-checkpoint-path-with-a-lone-surrogate', 'a checkpoint path holding a lone surrogate: Python raises UnicodeEncodeError; Node writes a file named with U+FFFD', at({ checkpoint: '@DIR@/job\ud800.json' }));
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
    target: s.target ? s.target.split('@DIR@').join(dirs[i]) : null,
    calls: list[i].calls.map((c) => {
      const x = withDir(c, dirs[i]);
      return x.fn === 'draft' ? { ...x, args: J(x.args) } : x;
    }),
  }));
  const py = ctx.runPython(refPath, { op: 'j93', cases }).results;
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
    const target = c.target || join(c.dir, 'checkpoint.json');
    const steps = [];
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
        else if (call.fn === 'utime') utimesSync(join(c.dir, call.path), call.t, call.t);
        else throw new Error(`unknown j93 fn ${call.fn}`);
        r = { value: v === null ? null : dumpJson(v) };
      } catch (e) {
        r = { raised: e?.constructor?.name ?? 'Error', msg: String(e?.message ?? e) };
      }
      steps.push({ r, files: snapshot(c.dir) });
    }
    return { name: c.name, steps };
  });
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  return { py, nd, dirs };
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
    } else {
      for (let s = 0; s < steps; s += 1) {
        const a = py[s] ? normal(py[s]) : '(missing)';
        const b = nd[s] ? normal(nd[s]) : '(missing)';
        // A pinned step always gets its ruling case, so a side that comes to agree turns it red
        // instead of making it vanish; an unpinned step has one only while it differs.
        const pinned = (PINS[spec.name] ?? []).some(([step]) => step === s);
        if (!pinned && JSON.stringify(a) === JSON.stringify(b)) continue;
        cases.push({ name: `${prefix}/ruling: ${spec.name}/${s}:${spec.calls[s]?.fn ?? '?'}`, kind: 'json', expected: a, actual: b, ruling: UNRULED + spec.unruled });
      }
      for (const [s, wantPy, wantNd] of PINS[spec.name] ?? []) {
        cases.push({ name: `${prefix}/pin/${spec.name}/${s}`, kind: 'json', expected: { python: wantPy, node: wantNd }, actual: { python: py[s] ? brief(py[s], dir, { raisedClassOnly: true }) : '(missing)', node: nd[s] ? brief(nd[s], dir, { raisedClassOnly: true }) : '(missing)' } });
      }
    }
  });
  return cases;
}
