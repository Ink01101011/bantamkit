// The Node half of test_workflow_turns.py: one workflow tool call per JSON line `{name, args, now}`,
// run by the built `runtime-ts/dist` with the made-up machine facts of the test.
import { createInterface } from 'node:readline';

const load = (file) => import(new URL(`../../runtime-ts/dist/${file}`, import.meta.url));
const { workflowDraft } = await load('workflow/draft.js');
const { workflowPlan } = await load('workflow/plan.js');
const { workflowNext } = await load('workflow/next.js');
const { workflowComplete } = await load('workflow/complete.js');
const { workflowStatus } = await load('workflow/status.js');
const { workflowChange } = await load('workflow/change.js');
const { cleanUp, sweepTrash } = await load('workflow/cleanup.js');
const { lookInto, totalMemory } = await load('workflow/host.js');
const { schemaError } = await load('contract.js');
const { loadSchema } = await load('assets.js');

const measure = (_config, { now }) => ({
  facts: { now, freeDiskBytes: 1e12, freeMemoryBytes: 1e11, idleCpuPercent: 90 },
  missing: [],
});
const cleaner = { cleanUp, sweepTrash };
const machine = { totalMemoryBytes: totalMemory(), platform: process.platform };
const oldProblem = (text) => schemaError(text, loadSchema('shiftwork-checkpoint'));
const RUN = {
  workflow_draft: (input, now) => workflowDraft(input, machine, measure, now, oldProblem),
  workflow_plan: (input, now) => workflowPlan(input, measure, now),
  workflow_next: (input, now) => workflowNext(input, measure, cleaner, now),
  workflow_complete: (input, now) => workflowComplete(input, measure, cleaner, now),
  workflow_status: (input, now) => workflowStatus(input, lookInto, now),
  workflow_change: (input, now) => workflowChange(input, measure, now),
};
console.log('ready');
for await (const line of createInterface({ input: process.stdin })) {
  const { name, args, now } = JSON.parse(line);
  let answer;
  try {
    answer = RUN[name](args, now);
  } catch (e) {
    answer = { threw: String(e.stack) };
  }
  console.log(JSON.stringify(answer));
}
