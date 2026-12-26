/**
 * The six workflow tools (J105 spec section 2) and the five Shiftwork names they replace. The tools
 * themselves are in `workflow/`, compiled in a call of their own that this one cannot import, so the
 * host hands them in (`ToolHost.workflow`). Here: the check of the arguments, what each tool is
 * given of the machine, and the join of `workflow_status {search}` with the archive of finished jobs.
 */
import { homedir } from 'node:os';

import { loadSchema, loadToolAsset } from '../../assets.js';
import { schemaError } from '../../contract.js';
import { fromJs, reprValue, toJs, type PyValue } from '../../pyjson.js';
import { schemaFailure } from '../../pyjsonschema.js';
import { prepareSchema } from '../../schemacheck.js';
import { noteWork } from '../../skillminecore.js';
import { searchArchived, searchJobs } from '../../storage/retention.js';
import type { workflowChange } from '../../workflow/change.js';
import type { cleanUp, sweepTrash } from '../../workflow/cleanup.js';
import type { workflowComplete } from '../../workflow/complete.js';
import type { workflowDraft } from '../../workflow/draft.js';
import type { measure } from '../../workflow/facts.js';
import type { lookInto, totalMemory } from '../../workflow/host.js';
import type { workflowNext } from '../../workflow/next.js';
import type { absoluteOf, workflowPlan } from '../../workflow/plan.js';
import type { workflowStatus } from '../../workflow/status.js';
import type { Decision, ToolArgs, ToolFamily, ToolHandler, ToolHost } from '../toolrun.js';

/** The six tools of `workflow/`, and what they are given of the machine. */
export interface WorkflowPort {
  readonly draft: typeof workflowDraft;
  readonly plan: typeof workflowPlan;
  readonly next: typeof workflowNext;
  readonly complete: typeof workflowComplete;
  readonly status: typeof workflowStatus;
  readonly change: typeof workflowChange;
  readonly measure: typeof measure;
  readonly cleanUp: typeof cleanUp;
  readonly sweepTrash: typeof sweepTrash;
  readonly totalMemory: typeof totalMemory;
  readonly lookInto: typeof lookInto;
  readonly absoluteOf: typeof absoluteOf;
}

/**
 * The old names and what took their place. They stay listed for one minor version: served in
 * 1.0.x, to be removed in 1.1.0 (with their assets and this table).
 */
export const RENAMED_TOOLS: Readonly<Record<string, string>> = {
  shiftwork_clock_in: 'workflow_next',
  shiftwork_clock_out: 'workflow_complete',
  shiftwork_plan: 'workflow_plan',
  shiftwork_status: 'workflow_status',
  shiftwork_draft: 'workflow_draft',
};

/** The one answer of an old name. It takes any arguments and writes nothing. */
export function renamedAnswer(name: string): PyValue {
  return fromJs({
    result: 'error',
    reason:
      `${name} is now ${RENAMED_TOOLS[name]}; convert an open checkpoint once with ` +
      'workflow_draft {"from": "<checkpoint>", "write": true}',
  });
}

type Input = Record<string, any>;
type Cleaner = Pick<WorkflowPort, 'cleanUp' | 'sweepTrash'>;

/** `workflow_draft {from}` needs the old schema: it refuses a file that Shiftwork would refuse. */
function draft(input: Input, port: WorkflowPort): object {
  const machine = { totalMemoryBytes: port.totalMemory(), platform: process.platform };
  return port.draft(input as any, machine, port.measure, undefined, (text: string) =>
    schemaError(text, loadSchema('shiftwork-checkpoint')),
  );
}

function status(input: Input, port: WorkflowPort): object {
  const answer = port.status(input as any, port.lookInto);
  const search = input['search'] as string | undefined;
  if (search === undefined || answer.result !== 'status') return answer;
  const state = input['state'] as string | undefined;
  const matches =
    state === undefined
      ? searchJobs(port.absoluteOf((input['repo'] as string | undefined) ?? '.'), search, homedir())
      : searchArchived(port.absoluteOf(state), search, homedir());
  return { ...answer, matches };
}

/** `workflow_complete`, and a line on this machine for the skill miner: this work was done here. */
function complete(input: Input, port: WorkflowPort, cleaner: Cleaner): object {
  const answer = port.complete(input as any, port.measure, cleaner);
  if (answer.result === 'recorded') {
    noteWork(homedir(), port.absoluteOf(input['state'] as string), input['unit'] as string, new Date().toISOString());
  }
  return answer;
}

function answerOf(name: string, input: Input, port: WorkflowPort): object {
  const cleaner = { cleanUp: port.cleanUp, sweepTrash: port.sweepTrash };
  if (name === 'workflow_draft') return draft(input, port);
  if (name === 'workflow_plan') return port.plan(input as any, port.measure);
  if (name === 'workflow_next') return port.next(input as any, port.measure, cleaner);
  if (name === 'workflow_complete') return complete(input, port, cleaner);
  if (name === 'workflow_status') return status(input, port);
  return port.change(input as any, port.measure);
}

const REASON_MAX = 400;

/**
 * What is wrong inside the arguments, against the schema the tool advertises; `null` when nothing
 * is. `workflow_change` is not checked here: `change.ts` names an unknown op and field itself.
 */
function faultOf(name: string, input: PyValue): string | null {
  if (name === 'workflow_change') return null;
  const schema = fromJs(loadToolAsset(name)['parameters']);
  const failure = schemaFailure(input, schema, prepareSchema(schema));
  if (failure === null) return null;
  const where = failure.path.map((part) => String(part)).join('.') || 'arguments';
  const said = `${where}: ${failure.message}`;
  // a cut inside a surrogate pair takes the half that is left with it
  const cut = said.slice(0, REASON_MAX).replace(/[\uD800-\uDBFF]$/, '');
  const short = said.length > REASON_MAX ? `${cut}...` : said;
  return `${short}; correct that, then call again`;
}

/** One call: the bound arguments (an absent one is `null`) in, the tool's answer out. */
export function runWorkflowTool(name: string, args: ReadonlyMap<string, PyValue>, port: WorkflowPort): PyValue {
  const given: Input = {};
  for (const [key, value] of args) if (value.t !== 'null') given[key] = toJs(value);
  // lifted and lowered once more, so that `5.0` is the number JavaScript reads, `5`, on both
  const tagged = fromJs(given);
  const fault = faultOf(name, tagged);
  if (fault !== null) return fromJs({ result: 'error', reason: fault });
  // through JSON, so that a field left `undefined` is absent and not `null`
  return fromJs(JSON.parse(JSON.stringify(answerOf(name, toJs(tagged) as Input, port))));
}

/** The decision of an answer is its own `result` key. */
function decided(reply: PyValue): Decision {
  const result = reply.t === 'dict' ? reply.v.get('result') : undefined;
  return { reply, outcome: result === undefined ? 'unknown' : result.t === 'str' ? result.v : reprValue(result) };
}

/** The bound arguments under the names the tool advertises. */
function boundOf(name: string, args: ToolArgs): Map<string, PyValue> {
  const bound = new Map<string, PyValue>();
  const parameters = loadToolAsset(name)['parameters'] as Input;
  for (const key of Object.keys(parameters['properties'])) bound.set(key, args.raw(key));
  return bound;
}

const workflowHandler = (name: string): ToolHandler => (args: ToolArgs, host: ToolHost) =>
  decided(runWorkflowTool(name, boundOf(name, args), host.workflow));

const renamedHandler = (name: string): ToolHandler => () => decided(renamedAnswer(name));

const WORKFLOW_NAMES = [
  'workflow_draft',
  'workflow_plan',
  'workflow_next',
  'workflow_complete',
  'workflow_status',
  'workflow_change',
];

export const JOB_TOOLS: ToolFamily = [
  ...WORKFLOW_NAMES.map((name) => [name, workflowHandler(name)] as const),
  ...Object.keys(RENAMED_TOOLS).map((name) => [name, renamedHandler(name)] as const),
];
