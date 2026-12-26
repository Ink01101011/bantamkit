/**
 * Random legal calls for the `workflow` suite (#375): jobs with random units, each driven by calls
 * that are chosen by the state Node has written. "Legal" means the call fits the state; ex-workflow
 * may still refuse it, and then both sides must refuse it in the same words.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { writer } from './workflow_bed.mjs';

const J = '.workflow/jobs/j.json';
const MODELS = { implementer: ['model-m', 'model-n'], reviewer: ['model-r'], planner: ['model-p'] };
const CALLS_PER_JOB = 16;

/** mulberry32: the same numbers from the same seed on every machine. */
function random(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n) => Math.floor(next() * n);
  const pick = (list) => list[int(list.length)];
  const some = (list, p = 0.3) => list.filter(() => next() < p);
  return { next, int, pick, some, chance: (p) => next() < p };
}

const TEXTS = ['a', 'ดัชนี', '😀 done', 'say "no"', 'line one\nline two', 'back\\slash'];

function unitOf(r, id, earlier, work) {
  const unit = { id, title: `${id} ${r.pick(TEXTS)}` };
  if (earlier.length > 0 && r.chance(0.4)) unit.depends_on = r.some(earlier, 0.4);
  if (r.chance(0.4)) unit.touches = r.some(['src/a.ts', 'src/b.ts', 'docs'], 0.5);
  if (unit.touches?.length === 0) delete unit.touches;
  if (r.chance(0.3)) unit.slot = r.pick(['heavy', 'light', 'alone']);
  if (r.chance(0.3)) unit.estimate = { tokens: r.int(5000), duration_ms: r.int(100000) };
  if (r.chance(0.3)) unit.workspace = [{ path: join(work, `tmp-${id}`), kind: r.pick(['temp', 'build', 'evidence']) }];
  if (r.chance(0.2)) unit.checks = ['lint'];
  if (r.chance(0.1)) unit.verify = 'npm test';
  return unit;
}

function usageOf(r, role) {
  const model = r.pick(MODELS[role] ?? MODELS.implementer);
  const basis = r.pick(['actual', 'actual', 'estimated', 'unknown']);
  const usage = { model, basis };
  if (basis !== 'unknown') {
    if (r.chance(0.7)) usage.tokens = r.int(20000);
    else Object.assign(usage, { tokens_in: r.int(9000), tokens_out: r.int(9000) });
  }
  if (r.chance(0.7)) usage.duration_ms = r.int(100000);
  if (r.chance(0.2)) usage.agent_id = `agent-${r.int(3)}`;
  if (r.chance(0.2)) usage.cumulative = true;
  return usage;
}

/** One call that fits the job as `state` has it. */
function choose(r, state, say, ids) {
  const items = Object.values(state.items);
  const drive = state.ext.drive;
  const units = items.filter((i) => i.type !== 'question');
  const by = (...status) => units.filter((i) => status.includes(i.status));
  const running = items.filter((i) => i.status === 'in_progress');
  const todo = by('todo');
  const open = by('todo', 'in_progress', 'blocked');
  const questions = items.filter((i) => i.type === 'question' && i.status === 'todo');
  const change = (op, args, more) => say('change', { state: J, op, args }, undefined, more);
  const reason = () => r.pick(TEXTS);

  const moves = [
    [10, () => say('next', { state: J, ...(r.chance(0.6) ? { max: 1 + r.int(4) } : {}) })],
    [1, () => say('plan', { state: J })],
    [1, () => say('status', { state: J })],
    [1, () => change('agree', { text: `rule ${r.int(1000)}` })],
    [1, () => {
      const id = `N${ids.next++}`;
      change('add', { units: [unitOf(r, id, units.map((i) => i.id), ids.work)] });
    }],
    [1, () => change('update', { job: { notes: reason() }, budget: { tokens: 100000 + r.int(100000) } })],
    [1, () => change('check', { check: 'lint', passed: r.chance(0.8) }, r.chance(0.2) ? { tree: r.pick(['dirty:t1', 'tree2']) } : {})],
    [1, () => change('cleanup', {})],
    [1, () => change('review', {})],
    [1, () => change('measure', { row: 'R1', n: r.int(3) })],
  ];
  if (running.length > 0) {
    moves.push(
      [14, () => {
        const item = r.pick(running);
        const review = (drive.units[item.id]?.reviews ?? []).length > 0;
        const verdict =
          item.type === 'question' || review
            ? 'done'
            : r.pick(['done', 'done', 'done', 'needs-review', 'rework', 'partial', 'blocked', 'escalate']);
        const handoff = { notes: reason() };
        if (r.chance(0.6)) Object.assign(handoff, { lessons: r.chance(0.3) ? [{ text: reason(), scope: 'policy' }] : [], nothing: [] });
        if (r.chance(0.3)) handoff.produced = [{ kind: 'commit', ref: `c${r.int(1000)}` }];
        if (r.chance(0.2)) handoff.do_not = [reason()];
        if (verdict === 'escalate') handoff.open_questions = [`why ${r.int(100)}?`];
        if (verdict === 'done' && r.chance(0.15))
          handoff.follow_ups = [{ id: `F${ids.next++}`, title: reason(), ...(review ? { depends_on: drive.units[item.id].reviews.slice(0, 1) } : {}) }];
        // the number of the run going on, now and then that of the one before
        const run = item.transitions.filter((t) => t.to.status === 'in_progress' && t.from.status !== 'in_progress').length;
        const told = r.chance(0.5) ? { run: r.chance(0.9) ? run : Math.max(1, run - 1) } : {};
        say('complete', { state: J, unit: item.id, ...told, verdict, handoff, usage: usageOf(r, item.role) }, undefined, r.chance(0.05) ? { tree: 'dirty:t1' } : {});
      }],
      [1, () => change('assign', { unit: r.pick(running).id, agent_id: `agent-${r.int(3)}` })],
      [1, () => change('release', { unit: r.pick(running).id, reason: reason() })],
    );
  }
  const blocked = by('blocked');
  if (blocked.length > 0) moves.push([4, () => change('unblock', { unit: r.pick(blocked).id })]);
  if (open.length > 0) {
    moves.push(
      [1, () => change('block', { unit: r.pick(open).id, reason: reason() })],
      [1, () => change('drop', { unit: r.pick(open).id, reason: reason(), waiting: r.pick(['release', 'drop', 'keep']) })],
    );
  }
  if (todo.length > 1)
    moves.push([1, () => {
      const at = 1 + r.int(todo.length - 1);
      change('depends', { unit: todo[at].id, on: r.some(todo.slice(0, at).map((i) => i.id), 0.4) });
    }]);
  if (questions.length > 0) moves.push([5, () => change('answer', { question: r.pick(questions).id, text: reason(), by: 'Kim' })]);
  const stops = state.pending.filter((p) => p.item === undefined);
  if (stops.length > 0) moves.push([8, () => change('resume', { text: reason(), by: 'Kim' })]);
  else moves.push([0.5, () => change('stop', { question: reason() })]);
  const lessons = state.lessons.filter((l) => l.status === 'raised');
  if (lessons.length > 0)
    moves.push([2, () => change('lessons', { [r.pick(['adopt', 'dismiss'])]: [r.pick(lessons).id] })]);
  const ran = drive.runs ?? [];
  if (ran.length > 0) moves.push([1, () => change('usage', { run: r.pick(ran).id, tokens: r.int(3000) })]);
  const finished = by('done');
  if (finished.length > 0)
    moves.push([1, () => change('feedback', { unit: r.pick(finished).id, lessons: [], nothing: [] })]);

  let at = r.next() * moves.reduce((sum, [weight]) => sum + weight, 0);
  for (const [weight, move] of moves) {
    at -= weight;
    if (at < 0) return move();
  }
  return moves.at(-1)[1]();
}

/** The script of job number `n` of `seed`; `tally` counts its calls and those that were not refused. */
export function randomJob(seed, n, tally) {
  return (run, bed) => {
    const r = random(Math.imul(seed, 1000003) + n);
    const { say, put } = writer(run);
    const work = join(bed, 'work');
    const ids = { next: 1, work };
    const units = [];
    const count = 2 + r.int(5);
    for (let k = 0; k < count; k += 1) units.push(unitOf(r, `U${k}`, units.map((u) => u.id), work));
    for (const unit of units) for (const { path } of unit.workspace ?? []) put(`work/${path.slice(work.length + 1)}/left.txt`, unit.id);
    const config = {};
    if (r.chance(0.3)) config.heavy_slots = 1 + r.int(2);
    if (r.chance(0.3)) config.light_slots = 1 + r.int(3);
    if (r.chance(0.2)) config.concurrency = 1 + r.int(3);
    if (r.chance(0.2)) config.review_every_merges = 1 + r.int(3);
    if (r.chance(0.2)) config.feedback = false;
    const job = {
      id: 'j',
      goal: r.pick(TEXTS),
      models: MODELS,
      checks: { lint: { command: 'l' } },
      done_rows: [{ text: 'rows', n: 0, of: 2 }],
      workspace_root: work,
      ...(r.chance(0.2) ? { budget: { turns: 3 + r.int(20) } } : {}),
    };
    const call = (tool, args, want, more) => {
      const answer = say(tool, args, want, more);
      tally.calls += 1;
      if (answer.result !== 'error') tally.taken += 1;
      return answer;
    };
    call('draft', { job, units, config, write: true });
    const file = join(bed, 'repo', J);
    for (let k = 0; k < CALLS_PER_JOB; k += 1) choose(r, JSON.parse(readFileSync(file, 'utf8')), call, ids);
    // a cancel is refused while a unit runs
    for (const item of Object.values(JSON.parse(readFileSync(file, 'utf8')).items))
      if (item.status === 'in_progress')
        call('change', { state: J, op: 'release', args: { unit: item.id, reason: 'end of the random job' } });
    call('change', { state: J, op: 'close', args: { cancel: true, reason: 'end of the random job' } });
    call('status', { state: J });
  };
}
