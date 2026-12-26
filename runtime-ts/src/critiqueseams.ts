/**
 * The seam of `critique.ts` (#316 J105-PT56). This file is NOT compiled: each export is an
 * `[[adapter]]` row whose Python half IS the CPython call.
 *
 * FORCED: `str.format` runs Python attribute and format-spec code, so a prompt field here is a name
 * and nothing else.
 */
import type { Agent } from './agent.js';
import type { Governor } from './agentseams.js';
import type { Message } from './client.js';
import { renderEvidence } from './contractrender.js';
import { PyBuiltinValueError, pyStr } from './contractseams.js';
import { BantamError } from './errors.js';
import { PyKeyError } from './pysem.js';

const FIELD_NAME = /^[^\s\d{}!:.[\]][^{}!:.[\]]*$/u;

/**
 * `prompt.format(**fields)`: `{name}` filled once (a brace inside a value is text), `{{` and `}}` one
 * brace, a malformed brace CPython's `ValueError` and an unknown name its `KeyError`. A field with a
 * conversion, a format spec, an attribute or a position is refused by name.
 */
export function formatPrompt(prompt: string, fields: Record<string, string>): string {
  let out = '';
  let at = 0;
  while (at < prompt.length) {
    const ch = prompt[at]!;
    if (ch !== '{' && ch !== '}') {
      out += ch;
      at += 1;
      continue;
    }
    if (prompt[at + 1] === ch) {
      out += ch;
      at += 2;
      continue;
    }
    if (ch === '}' || at + 1 === prompt.length) {
      throw new PyBuiltinValueError(`Single '${ch}' encountered in format string`);
    }
    const end = prompt.indexOf('}', at);
    if (end < 0) throw new PyBuiltinValueError("expected '}' before end of string");
    const name = prompt.slice(at + 1, end);
    if (!FIELD_NAME.test(name)) {
      throw new BantamError(`rubric prompt field '{${name}}' is not a plain {name}; write a literal brace as {{ or }}`);
    }
    if (!Object.hasOwn(fields, name)) throw new PyKeyError(name);
    out += pyStr(fields[name]);
    at = end + 1;
  }
  return out;
}

/** `contract.render_evidence(messages, budget)`. */
export function evidenceFor(messages: readonly Message[], budget: number): string {
  return renderEvidence(messages, budget);
}

/**
 * `budget.allow("optional")`, awaited: a promise is never a yes. Python raises
 * `BantamError(asyncRefusal)` when `allow` answers an awaitable.
 */
export async function optionalAllowed(budget: unknown, _asyncRefusal: string): Promise<boolean> {
  return Boolean(await (budget as Governor).allow('optional'));
}

/** `gate._judge(**fields)`: a Python subclass's `_judge` takes keywords. */
export function judgeFields(
  gate: { _judge(fields: Record<string, string>): Promise<string | null> },
  fields: Record<string, string>,
): Promise<string | null> {
  return gate._judge(fields);
}

/**
 * `agent.add_post_hook(gate)`: the gate is the hook on Python, its `critique` behind a function here,
 * with the gate's `wants_transcript` on it.
 */
export function addCritiqueHook(
  agent: Agent,
  gate: { wants_transcript?: boolean; critique(task: string, output: string, messages?: readonly Message[]): Promise<string | null> },
): void {
  const hook = (task: string, output: string, messages?: readonly Message[]): Promise<string | null> =>
    gate.critique(task, output, messages);
  hook.wants_transcript = gate.wants_transcript === true;
  agent.addPostHook(hook);
}
