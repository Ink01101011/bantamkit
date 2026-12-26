/**
 * The agentic loop: chat, tool call, observe, repeat, within budgets.
 *
 * #316 J105-PT53: written once here and compiled to Python by crabpot
 * (`runtime-py/src/bantamkit/_generated/agent.py`; `bantamkit/agent.py` is its Python surface). `await`
 * is erased there, so `Agent.run` is a plain call in Python and answers a promise here. The names of
 * the fields and of the three overridable steps (`_chat`, `_dispatch`, `_first_feedback`) are Python's:
 * a Python subclass's own step is the one the loop calls.
 *
 * What a caller's client, handler, hook or scope is asked, and how, is `agentseams.ts`.
 */
import {
  attemptCall,
  budgetAllows,
  callClient,
  callHandler,
  callHook,
  findTool,
  handlerAccepts,
  offeredTools,
  pyAttr,
  pyAttrOr,
  pyDictCopy,
  pyFloatOfText,
  pyIntOfText,
  pyIsSequence,
  supportsResponseFormat,
  systemText,
  toolNames,
  withScopes,
  type Governor,
} from './agentseams.js';
import { loadTool } from './assets.js';
import { Message, Tool, Usage, type ModelClient, type Response, type ToolCall } from './client.js';
import { toolArguments, toolArgumentTypes, toolFailed } from './contractrender.js';
import { pyBool, pyGet, pyIter, pyStr } from './contractseams.js';
import { BantamError } from './errors.js';
import { pyIsDict, pyIsInt } from './evalseams.js';
import { profileDefault } from './profile.js';
import { cmpCodepoint, pyLower, pyStrip } from './pysem.js';
import { truncateCounted } from './textutil.js';

/** What a Python client whose `chat` is `async def` is told, at its first call. */
export const ASYNC_CLIENT_REFUSAL =
  "the client's chat() answered an awaitable: Agent.run is synchronous and needs a client whose chat() is a plain function";

/** What a Python governor whose `allow` is `async def` is told: a coroutine would read as a yes. */
export const ASYNC_BUDGET_REFUSAL =
  "the budget's allow() answered an awaitable: Agent.run is synchronous and needs a budget whose allow() is a plain function";

/** What a batch scope that is one callback is told: it would let go at the loop's first `await`. */
export const BATCH_SCOPE_REFUSAL =
  'a batch scope is an object with enter() and leave(held); for a Memory call memory.setup(agent, memoryHandlers(memory))';

/**
 * The wire shape of the constrained-decoding tier, in one place: the one-shot `structured` loop and
 * the agent loop send the same body, and a second spelling would make "same tier" unfalsifiable.
 */
export function responseFormatFor(schema: unknown): Record<string, unknown> {
  return { type: 'json_schema', json_schema: { name: 'output', schema } };
}

/**
 * The loop ended without a final answer inside the turn budget. Carries the transcript up to the
 * raise: without it the runs most worth diagnosing are the ones that record nothing.
 */
export class MaxTurnsExceeded extends BantamError {
  declare messages: Message[];

  constructor(message: string, messages: readonly Message[] | null = null) {
    super(message);
    this.messages = pyBool(messages) ? [...(pyIter(messages) as Message[])] : [];
  }
}

/**
 * Fill in a gate-raised error's transcript slot. A post hook raises from inside `_first_feedback`,
 * where the agent is the last holder of the transcript.
 *
 * Opt-in by declaration and fill-once: only an error that already carries a `messages` list is filled,
 * and only while that list is empty. An error that declares no slot is left as raised: a transport
 * failure is not a gate giving up, and measurement must not invent a payload for it.
 */
function attachTranscript(error: BantamError, messages: readonly Message[]): void {
  const held = pyAttrOr(error, 'messages', null);
  if (Array.isArray(held) && held.length === 0) (error as BantamError & { messages: Message[] }).messages = [...messages];
}

/** A tool and what answers a call of it: `handler(args)` on Node, `handler(**args)` on Python. */
export class ToolDef {
  tool: Tool;
  handler: unknown;

  constructor(tool: Tool, handler: unknown) {
    this.tool = tool;
    this.handler = handler;
  }
}

// ----------------------------------------------------------- the arguments a model sent

/** The `properties` mapping of a tool's schema, or null when it declares none. */
function propertiesOf(parameters: unknown): unknown {
  const properties = pyIsDict(parameters) ? pyGet(parameters, 'properties', null) : null;
  return pyIsDict(properties) ? properties : null;
}

/** A text as the scalar its schema declares, or `undefined` when it does not spell one. */
function convertText(declared: unknown, text: string): unknown {
  if (declared === 'integer') return pyIntOfText(text);
  if (declared === 'number') return pyFloatOfText(text);
  if (declared !== 'boolean') return undefined;
  const word = pyLower(pyStrip(text));
  if (word === 'true') return true;
  return word === 'false' ? false : undefined;
}

/**
 * Adapt string-spelled scalars to the tool's declared parameter schema.
 *
 * Small models send `k` as the JSON string `"10"` and the handler dies comparing int to str: 17 of the
 * 18 tool-argument failures in the 3b probe. Only strings under an `integer`/`number`/`boolean`
 * property are touched, top level only; one that does not convert is passed through as it was sent.
 * Well-typed calls are no-ops.
 */
export function coerceArguments(args: unknown, parameters: unknown): unknown {
  const properties = propertiesOf(parameters);
  if (properties === null) return args;
  const coerced = pyDictCopy(args);
  for (const name of pyIter(args)) {
    const key = name as string;
    const value = pyGet(args, key, null);
    const schema = pyGet(properties, key, null);
    if (typeof value !== 'string' || !pyIsDict(schema)) continue;
    const converted = convertText(pyGet(schema, 'type', null), value);
    if (converted !== undefined) coerced[key] = converted;
  }
  return coerced;
}

/** The argument names a tool's schema declares, sorted, or [] if it declares no mapping. */
export function declaredArguments(parameters: unknown): string[] {
  const properties = propertiesOf(parameters);
  return properties === null ? [] : [...(pyIter(properties) as string[])].sort(cmpCodepoint);
}

/**
 * Drop the arguments a tool's schema does not declare, so an extra key cannot raise.
 *
 * Measured need, 2026-08-20: on `document_list`, whose schema declares NO properties, 5 of 5 seeds on
 * the 4b sent a spurious `document` argument, and 3 of 4 smoke repeats then answered that they were
 * unable to access the workbook. Ignoring the key rather than lecturing about it is deliberate: the
 * tool has no way to act on it, so there is nothing to negotiate. A declared one omitted is still
 * said by `_dispatch`, in the contract's words.
 *
 * Only a schema that declares a `properties` mapping and does not open itself with
 * `additionalProperties: true` is filtered: anywhere else the handler is the only thing that knows
 * what it takes.
 */
export function selectDeclaredArguments(args: unknown, parameters: unknown): unknown {
  const properties = propertiesOf(parameters);
  if (!pyIsDict(args) || properties === null || pyGet(parameters, 'additionalProperties', null) === true) return args;
  const kept: Record<string, unknown> = {};
  for (const name of pyIter(args)) {
    const key = name as string;
    if (pyGet(properties, key, undefined) !== undefined) kept[key] = pyGet(args, key, null);
  }
  return kept;
}

/**
 * Name a sent value in the vocabulary the tool's own schema is written in. The schema says
 * `"type": "string"` and the model wrote JSON; a class name of the runtime's must not reach a model.
 */
export function jsonTypeOf(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'boolean') return 'boolean';
  if (pyIsInt(value)) return 'integer';
  if (typeof value === 'number') return 'number';
  if (typeof value === 'string') return 'string';
  if (pyIsDict(value)) return 'object';
  return pyIsSequence(value) ? 'array' : 'unknown';
}

const JSON_TYPES: readonly string[] = ['string', 'integer', 'number', 'boolean', 'object', 'array'];

/**
 * Which DECLARED arguments hold a value of a type the schema does not declare, as
 * `[argument, declared type, sent type]`, by argument name.
 *
 * `RB-P86`: `llama3.2:3b` emits a JSON-Schema FRAGMENT as the value of a declared parameter, and 13
 * observations read `unhashable type: 'dict'`. REPORTED, not coerced and not dropped:
 *
 * - Coerced is what `coerceArguments` did before this runs, for the one unambiguous conversion.
 *   `0` for a declared `string` is worse than unconvertible: to `docread` an int part key is an INDEX
 *   and a str part key is a NAME, so `"0"` would ask a different question.
 * - Dropped is right for an UNDECLARED key and wrong here: it silently substitutes the handler's
 *   default, and a model that asked for `offset` as an object would be handed page 0.
 * - Reported costs one of ten turns and buys a sentence naming the argument, the type the tool
 *   declares and the type that arrived.
 *
 * `null` is the wire spelling of "omitted" and is passed through; an argument whose schema declares no
 * known `type` is not checked. An integer is a `number`; a float is no `integer`, because a model that
 * sent `4137.5` for a row offset is telling us something about its arithmetic; `true` is neither.
 */
export function mistypedArguments(args: unknown, parameters: unknown): [string, string, string][] {
  const properties = propertiesOf(parameters);
  const wrong: [string, string, string][] = [];
  if (!pyIsDict(args) || properties === null) return wrong;
  for (const key of [...(pyIter(args) as string[])].sort(cmpCodepoint)) {
    const value = pyGet(args, key, null);
    const schema = pyGet(properties, key, null);
    if (value === null || value === undefined || !pyIsDict(schema)) continue;
    const declared = pyGet(schema, 'type', null);
    if (typeof declared !== 'string' || !JSON_TYPES.includes(declared)) continue;
    const sent = jsonTypeOf(value);
    if (sent !== declared && !(declared === 'number' && sent === 'integer')) wrong.push([key, declared, sent]);
  }
  return wrong;
}

// ------------------------------------------------------------------------------ the loop

export class AgentResult {
  output: string;
  messages: Message[];
  usage: Usage;
  /**
   * C-6, 2026-08-19. How many tool observations this run had cut to fit `observation_budget`, and how
   * many bytes went with them. The cut is announced in band (`[truncated N bytes]`), which no caller,
   * scorer or artifact could see. Zero on an uncut run. A DISCLOSURE and not a verdict.
   */
  observations_truncated: number;
  observation_bytes_dropped: number;

  constructor(output: string, messages: Message[], usage: Usage, observationsTruncated = 0, observationBytesDropped = 0) {
    this.output = output;
    this.messages = messages;
    this.usage = usage;
    this.observations_truncated = observationsTruncated;
    this.observation_bytes_dropped = observationBytesDropped;
  }
}

export interface AgentOptions {
  tools?: readonly ToolDef[];
  system?: string | null;
  /** The profile's `agent.max_turns` when not given. */
  maxTurns?: number | null;
  /** Bytes of one tool observation; the profile's `agent.observation_budget` when not given. */
  observationBudget?: number | null;
  /** The spend governor; its `allow` may answer a promise, which is awaited. */
  budget?: Governor | null;
  responseFormat?: unknown;
}

/** One assistant turn's tool calls, and where their observations go. */
export interface CallBatch {
  readonly calls: unknown;
  readonly messages: Message[];
  readonly cut: { observations: number; bytes: number };
}

export class Agent {
  client: ModelClient;
  tools: ToolDef[];
  system: string | null;
  max_turns: number;
  observation_budget: number;
  /**
   * Optional spend governor (`TokenBudget`), duck-typed on purpose: core does not depend on the
   * component, and an agent without one is byte-identical to before.
   */
  budget: Governor | null;
  /**
   * Optional constrained-decoding request for the loop's own model call (`responseFormatFor(schema)`),
   * forwarded only to a client that understands it. It lives on the loop and not on a gate: a gate only
   * sees a violation that already happened, and the decode worth constraining is the first one.
   */
  response_format: unknown;
  _post_hooks: unknown[];
  /** Component state scoped to one assistant turn's tool calls: see `addBatchScope`. */
  _batch_scopes: unknown[];

  constructor(client: ModelClient, options: AgentOptions = {}) {
    this.client = client;
    this.tools = [...(options.tools ?? [])];
    this.system = options.system ?? null;
    this.max_turns = options.maxTurns ?? profileDefault('agent', 'max_turns');
    this.observation_budget = options.observationBudget ?? profileDefault('agent', 'observation_budget');
    this.budget = options.budget ?? null;
    this.response_format = options.responseFormat ?? null;
    this._post_hooks = [];
    this._batch_scopes = [];
  }

  /** Add a tool: a `ToolDef`, or the name of a tool of the asset pack and its handler. */
  registerTool(tool: ToolDef | string, handler: unknown = null): void {
    if (typeof tool !== 'string') {
      this.tools.push(tool);
      return;
    }
    const held = loadTool(tool);
    this.tools.push(new ToolDef(new Tool(held.name, held.description, held.parameters), handler));
  }

  addSystem(text: string): void {
    this.system = pyBool(this.system) ? `${systemText(this.system)}\n\n${systemText(text)}` : text;
  }

  /** `hook(task, output)`, or with the transcript as a third argument when its `wants_transcript` is true. */
  addPostHook(hook: unknown): void {
    this._post_hooks.push(hook);
  }

  /**
   * Register a scope held around each tool-call batch.
   *
   * The model emits a whole batch of tool calls from one view of the world, and this loop dispatches
   * them one after another, so a write early in the batch is visible to a read later in it, which the
   * model cannot anticipate. Only the component knows what "not moving" means for it, and only the loop
   * knows where the turn ends.
   */
  addBatchScope(scope: unknown): void {
    if (typeof scope === 'function') throw new BantamError(BATCH_SCOPE_REFUSAL);
    this._batch_scopes.push(scope);
  }

  /** The loop to a final answer, or `MaxTurnsExceeded`. */
  async run(prompt: string): Promise<AgentResult> {
    const messages: Message[] = [];
    if (pyBool(this.system)) messages.push(new Message('system', this.system));
    messages.push(new Message('user', prompt));
    const cut = { observations: 0, bytes: 0 };
    let usage = new Usage();
    let lastContent = '';
    const turns = this.max_turns;
    for (let turn = 0; turn < turns; turn += 1) {
      // Past the hard ceiling. Stop iterating and hand back what the run already produced: a truncated
      // answer is still scorable, and an exception here would convert it into a loss.
      if (this.budget !== null && !(await budgetAllows(this.budget, ASYNC_BUDGET_REFUSAL))) {
        return new AgentResult(lastContent, messages, usage, cut.observations, cut.bytes);
      }
      const answer = await this._chat(messages);
      usage = usage.plus(pyAttr(answer, 'usage') as Usage);
      const message = pyAttr(answer, 'message') as Message;
      messages.push(message);
      const content = pyAttr(message, 'content');
      if (pyBool(content)) lastContent = content as string;

      const calls = pyAttr(message, 'tool_calls');
      if (pyBool(calls)) {
        await withScopes(this, { calls, messages, cut });
        continue;
      }

      const output = pyBool(content) ? (content as string) : '';
      let feedback: string | null;
      try {
        feedback = await this._first_feedback(prompt, output, messages);
      } catch (e) {
        // Recording only: the error goes up unchanged, so no verdict can move.
        if (e instanceof BantamError) attachTranscript(e, messages);
        throw e;
      }
      if (feedback === null) return new AgentResult(output, messages, usage, cut.observations, cut.bytes);
      messages.push(new Message('user', feedback));
    }
    throw new MaxTurnsExceeded(`no final answer within ${pyStr(this.max_turns)} turns`, messages);
  }

  /**
   * One model call, with the constrained-decoding tier when it is available. Asked again every turn: a
   * 400 on turn 1 flips the client's memo and drops the tier from there on.
   */
  async _chat(messages: Message[]): Promise<Response> {
    const tools = offeredTools(this.tools);
    const constrained = this.response_format !== null && supportsResponseFormat(this.client);
    return callClient(
      this.client,
      messages,
      tools.length > 0 ? tools : null,
      constrained ? this.response_format : null,
      ASYNC_CLIENT_REFUSAL,
    );
  }

  /** Dispatch a turn's calls one after another, each observation cut to the budget. */
  async _dispatch_all(batch: CallBatch): Promise<void> {
    for (const call of pyIter(batch.calls)) {
      const said = await this._dispatch(call as ToolCall);
      const [observation, dropped] = truncateCounted(said, this.observation_budget);
      if (dropped !== 0) {
        batch.cut.observations += 1;
        batch.cut.bytes += dropped;
      }
      batch.messages.push(new Message('tool', observation, [], pyAttr(call, 'id') as string));
    }
  }

  /** What the model reads for one tool call. A handler that raises is an observation, not a crash. */
  async _dispatch(call: ToolCall): Promise<string> {
    const name = pyAttr(call, 'name');
    const held = findTool(this.tools, name);
    if (held === null) return `error: unknown tool '${pyStr(name)}'. available tools: ${pyStr(toolNames(this.tools))}`;
    const tried = await attemptCall(this, held, call);
    return tried.failed ? toolFailed(name, tried.error) : tried.value;
  }

  /** One call answered: the handler's text, or the sentence that says why it was not called. */
  async _answer(tooldef: unknown, call: ToolCall): Promise<string> {
    const name = pyAttr(call, 'name');
    const parameters = pyAttr(pyAttr(tooldef, 'tool'), 'parameters');
    const args = selectDeclaredArguments(coerceArguments(pyAttr(call, 'arguments'), parameters), parameters);
    const mistyped = mistypedArguments(args, parameters);
    if (mistyped.length > 0) return toolArgumentTypes(name, mistyped);
    const handler = pyAttr(tooldef, 'handler');
    if (!handlerAccepts(handler, args, parameters)) return toolArguments(name, declaredArguments(parameters));
    return pyStr(await callHandler(handler, args));
  }

  /** The first post hook's feedback that is not null; the hooks after it are not asked. */
  async _first_feedback(task: string, output: string, messages: Message[]): Promise<string | null> {
    for (const hook of this._post_hooks) {
      const feedback = await callHook(hook, task, output, messages);
      if (feedback !== null) return feedback;
    }
    return null;
  }
}
