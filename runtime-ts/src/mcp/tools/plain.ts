/** The tools that only compute: `validate_json` and `work_plan`. They open no store and no file. */
import { schemaError } from '../../contract.js';
import { schemaRetryFeedback } from '../../contractrender.js';
import { fromJs } from '../../pyjson.js';
import { plan } from '../../workplan.js';
import type { Decision, ToolArgs, ToolFamily } from '../toolrun.js';

/** CPython's exception for a missing key: the text a client reads is the key in quotes. */
class KeyError extends Error {}

function validateJson(args: ToolArgs): Decision {
  const error = schemaError(args.text('output'), args.raw('schema'));
  const feedback = error === null ? null : schemaRetryFeedback(error);
  return { reply: fromJs({ valid: error === null, feedback }), outcome: error === null ? 'valid' : 'invalid' };
}

/**
 * The planner answers the computation; `result` is of the wire, so it is added here. What is inside
 * a node is checked by the planner, which names the first faulty node.
 */
function workPlan(args: ToolArgs): Decision {
  const nodes = args.plain('nodes') as unknown[];
  const answer = plan(nodes);
  if (!('result' in answer)) return { reply: fromJs({ result: 'plan', ...answer }), outcome: 'plan' };
  // A first faulty node with no `id` at all has always been an exception here, not a refusal.
  const fault = /^nodes\[(\d+)\]\.id must be a string$/.exec(answer.reason);
  if (fault !== null && !Object.hasOwn(nodes[Number(fault[1])] as object, 'id')) throw new KeyError("'id'");
  return { reply: fromJs({ result: 'error', reason: answer.reason }), outcome: 'error' };
}

export const PLAIN_TOOLS: ToolFamily = [
  ['validate_json', validateJson],
  ['work_plan', workPlan],
];
