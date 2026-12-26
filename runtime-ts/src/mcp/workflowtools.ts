/**
 * The Node edge of the six workflow tools: the table of the functions of `workflow/` that the
 * compiled handlers (`tools/jobtools.ts`) run in. `bantamkit/workflowtools.py` is the Python half.
 */
import { type PyValue } from '../pyjson.js';
import { workflowChange } from '../workflow/change.js';
import { cleanUp, sweepTrash } from '../workflow/cleanup.js';
import { workflowComplete } from '../workflow/complete.js';
import { workflowDraft } from '../workflow/draft.js';
import { measure } from '../workflow/facts.js';
import { lookInto, totalMemory } from '../workflow/host.js';
import { workflowNext } from '../workflow/next.js';
import { absoluteOf, workflowPlan } from '../workflow/plan.js';
import { workflowStatus } from '../workflow/status.js';
import { runWorkflowTool as run, type WorkflowPort } from './tools/jobtools.js';

export { RENAMED_TOOLS, renamedAnswer } from './tools/jobtools.js';

export const WORKFLOW_PORT: WorkflowPort = {
  draft: workflowDraft,
  plan: workflowPlan,
  next: workflowNext,
  complete: workflowComplete,
  status: workflowStatus,
  change: workflowChange,
  measure,
  cleanUp,
  sweepTrash,
  totalMemory,
  lookInto,
  absoluteOf,
};

/** One call: the bound arguments (an absent one is `null`) in, the tool's answer out. */
export function runWorkflowTool(name: string, args: Map<string, PyValue>): PyValue {
  return run(name, args, WORKFLOW_PORT);
}
