// #351 (J101-1): the shift-work checkpoint's write and lock durability, one test per item. Each
// test names the mutation that turns it red; the cross-runtime half is `--suite shiftwork` /
// `--suite shiftwork-draft` (`j101/...` specs). Every test works in a fresh temporary directory.
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const dist = new URL('../dist/', import.meta.url);
const sw = await import(new URL('shiftwork.js', dist));
const { fromJs, toJs } = await import(new URL('pyjson.js', dist));

const fresh = () => realpathSync.native(mkdtempSync(join(tmpdir(), 'bk-durability-')));
const unit = (id) => ({ id, title: id, brief_path: `briefs/${id}.md`, status: 'todo', role: 'implementer', depends_on: [], verify: 'true' });
const checkpoint = (path, ids = ['A']) => {
  const doc = {
    version: 1,
    job: { id: 'j', goal: 'g', done_definition: 'd', constraints: [] },
    plan: { cursor: ids[0], units: ids.map(unit) },
    state: { repo: { branch: 'b', head_sha: 'abc1234', dirty: false }, artifacts: [], external: [] },
    handoff: { next_action: 'n', open_questions: [], do_not: [] },
    history: [],
  };
  writeFileSync(path, `${JSON.stringify(doc, null, 2)}\n`);
  return path;
};
const out = (path, id = 'A', options = {}) =>
  toJs(sw.clockOut(path, id, 'done', fromJs({}), fromJs({ unit: id, outcome: 'x' }), null, options));
const JOB = { id: 'job-x', goal: 'ship', done_definition: 'shipped', constraints: ['c'] };
const REPO = { branch: 'b', head_sha: 'abc1234', dirty: false };
const TICKET = { id: 'a', title: 'do a', role: 'implementer', verify: 'v-a', data_shape: 'a.json', brief: 'Build a.' };

// ------------------------------------------------------------------------------------- item 7

test('#351 item 7: a checkpoint path of "" or "." is refused before any lock is taken', () => {
  // clock_out locked `<cwd>.lock` in the PARENT before the read refused the path. Mutation: drop
  // `workingDirectoryRefusal` and each clock_out waits on the parent's lock and answers `locked`.
  const root = fresh();
  const work = join(root, 'work');
  mkdirSync(work);
  writeFileSync(join(root, 'work.lock'), '1\n');
  const home = process.cwd();
  process.chdir(work);
  try {
    for (const cp of ['', '.', './']) {
      for (const answer of [out(cp, 'A', { lockWaitMs: 50 }), toJs(sw.status(cp)), toJs(sw.planBatches(cp)), toJs(sw.clockIn(cp, null, {}))]) {
        assert.equal(answer.result, 'error', JSON.stringify(answer));
        assert.ok(answer.reason.startsWith('checkpoint unreadable: '), answer.reason);
      }
    }
    for (const cp of ['.', './']) {
      const drafted = toJs(sw.draft({ job: fromJs(JOB), tickets: fromJs([TICKET]), repo: fromJs(REPO), checkpoint: fromJs(cp), briefsDir: fromJs('b'), write: fromJs(true) }));
      assert.deepEqual(drafted, { result: 'error', reason: `checkpoint ${cp} already exists; shiftwork_draft never overwrites a job`, written: [] });
    }
  } finally {
    process.chdir(home);
  }
  assert.equal(readFileSync(join(root, 'work.lock'), 'utf8'), '1\n');
  assert.deepEqual(readdirSync(root).sort(), ['work', 'work.lock']);
  assert.deepEqual(readdirSync(work), []);
  rmSync(root, { recursive: true, force: true });
});
