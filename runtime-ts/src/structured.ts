/**
 * JSON-Schema-enforced output: validate, retry with a pointed error, bounded budget.
 *
 * #316 J105-PT54: written once here and compiled to Python by crabpot
 * (`runtime-py/src/bantamkit/_generated/structured.py`; `bantamkit/structured.py` is its Python
 * surface). What is per runtime is `gateseams.ts`: the client's call, the parse and the JSON Schema
 * engine.
 */
import { responseFormatFor, type Agent } from './agent.js';
import { pyAttr, supportsResponseFormat } from './agentseams.js';
import { Message, type ModelClient } from './client.js';
import {
  jsonAnswerRetry,
  parseErrorMessage,
  schemaInstruction,
  schemaRetryFeedback,
  validationErrorMessage,
} from './contractrender.js';
import { pyBool, pyIter, pyStr } from './contractseams.js';
import { BantamError } from './errors.js';
import { addGateHook, askClient, checkAnswer, holdsJson, pyAbove } from './gateseams.js';
import { profileDefault } from './profile.js';

/**
 * No schema-valid output within the retry budget.
 *
 * Carries the transcript up to the raise, same payload and same reason as `MaxTurnsExceeded`: when a
 * schema gate gives up it raises from inside the agent's post-hook chain, and without a slot for the
 * transcript every `schema-exhausted` run wrote `{"output": null, "messages": []}`, the runs most
 * worth diagnosing recording nothing. The agent fills the slot in; a raiser that already has the
 * transcript may pass it here.
 */
export class StructuredOutputError extends BantamError {
  declare messages: Message[];

  constructor(message: string, messages: readonly Message[] | null = null) {
    super(message);
    this.messages = pyBool(messages) ? [...(pyIter(messages) as Message[])] : [];
  }
}

/**
 * Tier 1 constrains the decode, tiers 2-3 (instruction + validate/retry) still gate.
 *
 * A constrained server makes the retries rare; a server that ignores or rejects `response_format`
 * changes nothing, because enforcement is only ever as good as the server and validation is what
 * actually decides.
 */
export async function structured(
  client: ModelClient,
  prompt: string,
  schema: unknown,
  maxRetries: number | null = null,
): Promise<unknown> {
  const attempts = maxRetries !== null ? maxRetries : profileDefault('structured', 'max_retries');
  const responseFormat = responseFormatFor(schema);
  const messages: Message[] = [new Message('system', schemaInstruction(schema)), new Message('user', prompt)];
  let error: string = 'no attempts made';
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    // Re-checked per attempt: a 400 on attempt 1 silently drops the tier from here on.
    const resp = await askClient(client, messages, supportsResponseFormat(client) ? responseFormat : null);
    const message = pyAttr(resp, 'message') as Message;
    const content = pyAttr(message, 'content');
    const checked = checkAnswer(pyBool(content) ? (content as string) : '', schema);
    if (checked.unparsed !== null) {
      error = parseErrorMessage(checked.unparsed);
    } else if (checked.path !== null) {
      const where = checked.path.map((p) => pyStr(p)).join('/') || 'root';
      error = validationErrorMessage(where, checked.message);
    } else {
      return checked.data;
    }
    messages.push(message);
    messages.push(new Message('user', schemaRetryFeedback(error)));
  }
  throw new StructuredOutputError(`no valid output after ${pyStr(attempts)} attempts; last error: ${error}`);
}

/**
 * Rescue the failure the 7b transcripts actually showed: right content, no JSON.
 *
 * Fires only when the final answer has no extractable JSON at all. A parseable answer that violates a
 * schema is `SchemaGate`'s business; a parseable answer that is simply wrong is the scorer's. This
 * gate exists for the measured mechanism (the model detours, answers in fluent prose, and the "ONLY
 * this JSON" instruction is a turn too far away) and it asks for exactly one restatement.
 *
 * Fail-open by construction: once the budget is spent the answer passes through untouched. A gate
 * that raised here would convert a scorable wrong answer into an exception, and scoring must stay the
 * judge.
 *
 * `max_attempts` counts retries the gate may spend (default 1 = one restatement), unlike
 * `SchemaGate`, whose budget counts answers including the last rejected one.
 */
export class JsonAnswerGate {
  // `declare`: a plain field is set to `undefined` first, which a Python subclass's own setter would see.
  declare max_attempts: unknown;
  declare retries_used: number;
  declare _attempts: number;

  /** `null` takes the profile's number. */
  constructor(maxAttempts: number | null = null) {
    this.max_attempts = maxAttempts !== null ? maxAttempts : profileDefault('json_answer', 'max_attempts');
    this.retries_used = 0;
    this._attempts = 0;
  }

  /** Attach to `agent` as a post hook, with the budget full. */
  setup(agent: Agent): void {
    this.retries_used = 0;
    this._attempts = 0;
    addGateHook(agent, this);
  }

  /** The post hook: the feedback for a final answer, or null to let it stand. */
  judge(_task: string, output: string): string | null {
    // The budget is latched for the whole run (reset only in setup): when a later hook (e.g. a
    // critique gate) keeps the run alive past this gate's fail-open, the budget must not re-arm and
    // interleave retries with the critic's feedback.
    if (holdsJson(output)) return null;
    this._attempts += 1;
    if (pyAbove(this._attempts, this.max_attempts)) return null;
    this.retries_used += 1;
    return jsonAnswerRetry();
  }
}
