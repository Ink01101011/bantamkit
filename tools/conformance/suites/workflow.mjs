/**
 * The six workflow tools (#375): the same calls on both runtimes, every answer and every file under
 * the bed compared byte for byte after each call. The clock, the ids and the facts of the machine are
 * made up and the same for both.
 *
 * Two parts. Scripted calls (`lib/workflow_scenarios.mjs`): every tool, op and verdict and the
 * refusals, each with a pin per side of what it must answer. Random legal calls
 * (`lib/workflow_random.mjs`): 200 jobs from a seed that is printed; `--seed N` runs another or
 * the same one again, `--jobs N` another number of jobs. Then writers of both runtimes on one job
 * at once (`lib/workflow_writers.mjs`).
 */
import { runBed, scenarioCases } from '../lib/workflow_bed.mjs';
import { randomJob } from '../lib/workflow_random.mjs';
import { SCENARIOS } from '../lib/workflow_scenarios.mjs';
import { writerCases } from '../lib/workflow_writers.mjs';

export const name = 'workflow';
export const summary = 'the workflow tools: scripted calls and random legal calls, same answers and same file bytes';

const TOOLS = ['change', 'complete', 'draft', 'next', 'plan', 'status'];
const OPS = [
  'add', 'agree', 'answer', 'assign', 'block', 'check', 'cleanup', 'close', 'depends', 'drop', 'feedback',
  'lessons', 'measure', 'release', 'resume', 'review', 'stop', 'unblock', 'update', 'usage',
];
const VERDICTS = ['blocked', 'done', 'escalate', 'needs-review', 'partial', 'rework'];
const DEFAULT_SEED = 375;
const DEFAULT_JOBS = 200;

/** What the scripts did with success: a tool or op that was only ever refused is not covered. */
function covered(ran) {
  const tools = new Set();
  const ops = new Set();
  const verdicts = new Set();
  for (const { steps, node } of ran)
    steps.forEach((step, i) => {
      if (step.do !== 'call' || step.via === 'server' || JSON.parse(node[i][0]).result === 'error') return;
      tools.add(step.tool.replace('workflow_', ''));
      if (step.tool === 'workflow_change') ops.add(step.args.op);
      if (step.tool === 'workflow_complete') verdicts.add(step.args.verdict);
    });
  return { tools: [...tools].sort(), ops: [...ops].sort(), verdicts: [...verdicts].sort() };
}

export async function run(ctx) {
  const names = Object.keys(SCENARIOS);
  const scripted = await runBed(ctx, 'workflow-bed', Object.values(SCENARIOS));
  const cases = scenarioCases(names, scripted);
  cases.push({
    name: 'covered: every tool, op and verdict was taken at least once',
    kind: 'json',
    expected: { tools: TOOLS, ops: OPS, verdicts: VERDICTS },
    actual: covered(scripted),
  });

  const seed = Number(ctx.options.seed ?? DEFAULT_SEED);
  const jobs = Number(ctx.options.jobs ?? DEFAULT_JOBS);
  console.log(`  workflow: random legal calls, seed ${seed}, ${jobs} jobs (--seed ${seed} --jobs ${jobs} runs them again)`);
  const tally = { calls: 0, taken: 0 };
  const ran = await runBed(
    ctx,
    'workflow-random-bed',
    Array.from({ length: jobs }, (_, n) => randomJob(seed, n, tally)),
  );
  ran.forEach(({ steps, node, python }, n) => {
    // one case per job, cut at its first step that differs, so that the report names it
    let at = steps.findIndex((_, i) => node[i][0] !== python[i][0] || node[i][1] !== python[i][1]);
    const where = at < 0 ? '' : `, first difference at step ${at} (${steps[at].tool ?? steps[at].do})`;
    const text = (side) => (at < 0 ? side.map((s) => s.join('\n')).join('\n') : side[at].join('\n'));
    cases.push({ name: `random/seed ${seed}, job ${n}${where}`, kind: 'string', expected: text(python), actual: text(node) });
  });
  // a generator that only draws refusals would compare two sentences and nothing else
  cases.push({
    name: 'random: at least three calls in four were taken',
    kind: 'json',
    expected: true,
    actual: tally.taken * 4 >= tally.calls * 3 || tally,
  });
  const atOnce = await writerCases(ctx);
  cases.push(...atOnce.cases);
  const calls = scripted.reduce((sum, { steps }) => sum + steps.filter((s) => s.do === 'call').length, 0);
  return {
    cases,
    notes: [
      `${names.length} scripted scenarios, ${calls} calls`,
      `random legal calls: seed ${seed}, ${jobs} jobs, ${tally.calls} calls, ${tally.taken} not refused`,
      ...atOnce.notes,
    ],
  };
}
