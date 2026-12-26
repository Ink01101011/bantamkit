/**
 * The seam of `agent.ts` (#316 J105-PT53): what the loop asks of a caller's own objects (a client, a
 * handler, a post hook, a batch scope), and the CPython conversions it applies to what a model sent.
 * This file is NOT compiled: each function up to `memoryHandlers` is an `[[adapter]]` row whose Python
 * half calls the object as Python callers write it (keywords, `inspect.signature`, `with`).
 */
import type { ToolDef } from './agent.js';
import type { Message, ModelClient, Response, Tool } from './client.js';
import { pyBool, pyEq, pyInt, pyTypeName } from './contractseams.js';
import { SEPARATORS } from './pyint.js';
import type { Memory, ToolHandlers } from './memory/component.js';
import { pyStrip } from './pysem.js';
import { decimalValue } from './unicodetables.js';

/** `getattr(v, name)`: a field of an object the caller may have made. */
export function pyAttr(v: unknown, name: string): unknown {
  return (v as Record<string, unknown>)[name];
}

/** `getattr(v, name, fallback)`. */
export function pyAttrOr(v: unknown, name: string, fallback: unknown): unknown {
  return (v as Record<string, unknown>)[name] ?? fallback;
}

/** `isinstance(v, (list, tuple))`. */
export function pyIsSequence(v: unknown): boolean {
  return Array.isArray(v);
}

/** What `dict(v)` says of item `at` of a list or a text, or null where it takes it as a pair. */
function pairRefusal(item: unknown, at: number): string | null {
  if (typeof item !== 'string' && (typeof item !== 'object' || item === null)) {
    return `cannot convert dictionary update sequence element #${at} to a sequence`;
  }
  const parts: unknown[] = typeof item === 'string' ? [...item] : Array.isArray(item) ? item : Object.keys(item);
  if (parts.length !== 2) return `dictionary update sequence element #${at} has length ${parts.length}; 2 is required`;
  const key = parts[0];
  return typeof key === 'object' && key !== null ? `unhashable type: '${pyTypeName(key)}'` : null;
}

/**
 * `dict(v)`, a copy, of a value whose `.items()` is read next. A model can send arguments that are no
 * JSON object; CPython's sentence for each is what the model is told.
 */
export function pyDictCopy(v: unknown): Record<string, unknown> {
  if (typeof v === 'object' && v !== null && !Array.isArray(v)) return { ...(v as Record<string, unknown>) };
  if (typeof v !== 'string' && !Array.isArray(v)) throw new Error(`'${pyTypeName(v)}' object is not iterable`);
  const items: unknown[] = [...v];
  for (let at = 0; at < items.length; at += 1) {
    const refusal = pairRefusal(items[at], at);
    if (refusal !== null) throw new Error(refusal);
  }
  throw new Error(`'${pyTypeName(v)}' object has no attribute 'items'`);
}

/**
 * `int(text)`, or `undefined` where it raises `ValueError`. FORCED: an integer past 2**53 has no exact
 * JS number, so it is not converted here and the model is told the type is wrong, where Python hands
 * the handler the exact `int`.
 */
export function pyIntOfText(text: string): number | undefined {
  try {
    const value = pyInt(text);
    return Number.isSafeInteger(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

const DIGITS = '\\d+(?:_\\d+)*';
const FLOAT_TEXT = new RegExp(`^[+-]?(?:${DIGITS}(?:\\.(?:${DIGITS})?)?|\\.${DIGITS})(?:[eE][+-]?${DIGITS})?$`);

/** `float(text)`, or `undefined` where it raises `ValueError`. */
export function pyFloatOfText(text: string): number | undefined {
  if (SEPARATORS.test(text)) return undefined;
  const plain = [...pyStrip(text)]
    .map((ch) => {
      const digit = decimalValue(ch.codePointAt(0)!);
      return digit >= 0 ? String(digit) : ch;
    })
    .join('');
  const special = /^([+-]?)(?:(inf|infinity)|nan)$/i.exec(plain);
  if (special !== null) {
    if (special[2] === undefined) return Number.NaN;
    return special[1] === '-' ? -Infinity : Infinity;
  }
  return FLOAT_TEXT.test(plain) ? Number(plain.replaceAll('_', '')) : undefined;
}

/**
 * Whether the client says it understands `response_format`, duck-typed as `seed` is.
 *
 * A client that does exposes the memo (`OpenAICompatible` starts it `false`); one that has met a 400
 * has flipped it to `true`. A fake client or an adapter that never heard of the option lacks the field
 * and is never sent it.
 */
export function supportsResponseFormat(client: unknown): boolean {
  const memo = (client as Record<string, unknown>)['_response_format_unsupported'];
  return memo !== undefined && !pyBool(memo);
}

/**
 * One call of the caller's client: `client.chat(messages, tools=..., response_format=...)` with
 * keywords on Python, the options record here. `response_format` is sent only when it is not null.
 * Python raises `BantamError(asyncRefusal)` when `chat` answers an awaitable.
 */
export function callClient(
  client: ModelClient,
  messages: readonly Message[],
  tools: readonly Tool[] | null,
  responseFormat: unknown,
  _asyncRefusal: string,
): Promise<Response> {
  return client.chat(messages, responseFormat === null ? { tools } : { tools, response_format: responseFormat });
}

/** What an agent asks before it spends: a `TokenBudget`, or a caller's own. A promise is awaited. */
export interface Governor {
  allow(priority: 'required' | 'optional'): boolean | Promise<boolean>;
}

/**
 * `budget.allow("required")`, awaited: a promise is never a yes. Python, whose `run` is synchronous,
 * raises `BantamError(asyncRefusal)` when `allow` answers an awaitable.
 */
export async function budgetAllows(budget: Governor, _asyncRefusal: string): Promise<boolean> {
  return Boolean(await budget.allow('required'));
}

/** `[held.tool for held in tools]`, in one step: the roster is sent with every turn. */
export function offeredTools(tools: readonly ToolDef[]): Tool[] {
  return tools.map((held) => held.tool);
}

/** The first tool whose name `==` the called one, or null. */
export function findTool(tools: readonly ToolDef[], name: unknown): ToolDef | null {
  return tools.find((held) => pyEq(held.tool.name, name)) ?? null;
}

/** `[held.tool.name for held in tools]`. */
export function toolNames(tools: readonly ToolDef[]): unknown[] {
  return tools.map((held) => held.tool.name);
}

/** `f"{v}"`, the text of any object on Python. What is no string has no such text here: a `TypeError`. */
export function systemText(v: unknown): string {
  if (typeof v === 'string') return v;
  const error = new Error(`the system text of an agent is a string, not ${typeof v === 'object' ? 'an object' : `a ${typeof v}`}`);
  error.name = 'TypeError';
  throw error;
}

/**
 * Whether the handler can be called with these arguments, asked without calling it. Python binds its
 * signature (`agent.handler_accepts`). A JS function has none to bind, so here the names the tool's
 * schema calls `required` must be there.
 */
export function handlerAccepts(_handler: unknown, args: unknown, parameters: unknown): boolean {
  if (typeof args !== 'object' || args === null || Array.isArray(args)) return false;
  const required = (parameters as Record<string, unknown> | null)?.['required'];
  return !Array.isArray(required) || required.every((name) => Object.hasOwn(args, String(name)));
}

/** `handler(**args)` on Python; here the handler gets the arguments as one record. */
export async function callHandler(handler: unknown, args: unknown): Promise<unknown> {
  return (await (handler as (args: unknown) => unknown)(args)) ?? null;
}

/** A post hook's feedback, or null. It gets the transcript when it says `wants_transcript`. */
export async function callHook(
  hook: unknown,
  task: string,
  output: string,
  messages: readonly Message[],
): Promise<string | null> {
  const ask = hook as ((...given: unknown[]) => unknown) & { wants_transcript?: boolean };
  const said = ask.wants_transcript ? await ask(task, output, messages) : await ask(task, output);
  return (said ?? null) as string | null;
}

/** What a call answered, or what it raised. */
export interface Attempt {
  readonly failed: boolean;
  readonly value: string;
  readonly error: unknown;
}

/**
 * `agent._answer(tooldef, call)`, with an `Exception` it raises answered rather than raised: a
 * compiled `catch` holds only what JavaScript could have thrown, and a handler raises anything.
 * `KeyboardInterrupt` and `SystemExit` go up and end the run.
 */
export async function attemptCall<C>(
  agent: { _answer(tooldef: unknown, call: C): Promise<string> },
  tooldef: unknown,
  call: C,
): Promise<Attempt> {
  try {
    return { failed: false, value: await agent._answer(tooldef, call), error: null };
  } catch (error) {
    return { failed: true, value: '', error };
  }
}

/**
 * What holds component state still over one assistant turn's tool calls; `leave` gets what `enter`
 * answered. A pair and not a callback: the loop awaits the handlers between the two. On Python it is a
 * context-manager factory.
 */
export interface BatchScope {
  enter(): unknown;
  leave(held: unknown): unknown;
}

/**
 * `agent._dispatch_all(batch)` inside every scope of the agent: entered in order, left in reverse,
 * also when something throws.
 */
export async function withScopes<B>(
  agent: { _batch_scopes: unknown[]; _dispatch_all(batch: B): Promise<void> },
  batch: B,
): Promise<void> {
  const inside = async (scopes: readonly unknown[]): Promise<void> => {
    if (scopes.length === 0) return agent._dispatch_all(batch);
    const scope = scopes[0] as BatchScope;
    const held = await scope.enter();
    try {
      await inside(scopes.slice(1));
    } finally {
      await scope.leave(held);
    }
  };
  await inside(agent._batch_scopes);
}

/**
 * `Memory`'s tools for an `Agent` on Node: `memory.setup(agent, memoryHandlers(memory))`. Each handler
 * takes the model's arguments as one record, and the batch is `enterBatch` / `leaveBatch`, so the
 * pinned facts stay pinned while the loop awaits a handler.
 */
export function memoryHandlers(memory: Memory): ToolHandlers {
  type Given = Record<string, unknown>;
  return {
    save: (a: Given) =>
      memory.save(
        ...([
          a['type'], a['name'], a['description'], a['body'], a['links'],
          a['keywords'], a['queries'], a['outcome'], a['status'],
        ] as Parameters<Memory['save']>),
      ),
    recall: (a: Given) =>
      memory.recall(
        ...([a['query'], a['k'], undefined, a['include_archived'], a['file'], a['outcome']] as Parameters<Memory['recall']>),
      ),
    compact: (a: Given) => memory.compact(a['reserve'] as number | undefined),
    batch: {
      enter: () => memory.enterBatch(),
      leave: (held: ReturnType<Memory['enterBatch']>) => memory.leaveBatch(held),
    },
  };
}
