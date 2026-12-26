/**
 * The seam of `loopguard.ts` and `structured.ts` (#316 J105-PT54). This file is NOT compiled: each
 * export is an `[[adapter]]` row whose Python half IS the CPython (or `jsonschema`) call.
 *
 * FORCED: the JSON Schema engine is a library on Python (`jsonschema.validate`) and its port here; a
 * JS number is a double, so a decoded `1.0` is handed back as `1`.
 */
import { createHash } from 'node:crypto';

import { ToolDef, type Agent } from './agent.js';
import type { Message, ModelClient, Response } from './client.js';
import { extractJson } from './contract.js';
import { PyBuiltinValueError, pyStr, pyTypeName } from './contractseams.js';
import { fromJs, PyJSONDecodeError, toJs } from './pyjson.js';
import { absolutePath, validate } from './pyjsonschema.js';

/** `a > b` over numbers. */
export function pyAbove(a: unknown, b: unknown): boolean {
  const number = (v: unknown): v is number | boolean => typeof v === 'number' || typeof v === 'boolean';
  if (!number(a) || !number(b)) {
    const error = new Error(`'>' not supported between instances of '${pyTypeName(a)}' and '${pyTypeName(b)}'`);
    error.name = 'TypeError';
    throw error;
  }
  return Number(a) > Number(b);
}

/** `sha256(text.encode()).hexdigest()`: a text with a lone surrogate has no encoding. */
export function sha256Hex(text: string): string {
  const lone = /[\ud800-\udfff]/u.exec(text);
  if (lone !== null) {
    const code = lone[0].charCodeAt(0).toString(16);
    const error = new Error(
      `'utf-8' codec can't encode character '\\u${code}' in position ${[...text.slice(0, lone.index)].length}: surrogates not allowed`,
    );
    error.name = 'UnicodeEncodeError';
    throw error;
  }
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

type Streaks = Map<string, [string, number]>;

/** An empty `dict` of tool name to (digest, count). */
export function newStreaks(): unknown {
  return new Map<string, [string, number]>();
}

/** `streaks.get(tool, ("", 0))`. */
export function priorStreak(streaks: unknown, tool: string): [string, number] {
  return (streaks as Streaks).get(tool) ?? ['', 0];
}

/** `streaks[tool] = (digest, count)`. */
export function holdStreak(streaks: unknown, tool: string, digest: string, count: number): void {
  (streaks as Streaks).set(tool, [digest, count]);
}

/** `streaks.pop(tool, None)`. */
export function dropStreak(streaks: unknown, tool: string): void {
  (streaks as Streaks).delete(tool);
}

/** What the wrapper tells its guard. */
export interface Observer {
  _observe(tool: string, observation: string): string | Promise<string>;
  _forget(tool: string): void | Promise<void>;
}

/** A wrapper keeps the `ToolDef` it wraps, so setting up again leaves exactly one layer. */
interface Wrapped {
  (args: unknown): Promise<string>;
  _loopguard_inner?: ToolDef;
}

function wrapped(guard: Observer, held: ToolDef): ToolDef {
  const inner = held.handler as (args: unknown) => unknown;
  const name = held.tool.name;
  const handler: Wrapped = async (args: unknown) => {
    let result: unknown;
    try {
      result = (await inner(args)) ?? null;
    } catch (error) {
      await guard._forget(name);
      throw error;
    }
    return guard._observe(name, pyStr(result));
  };
  handler._loopguard_inner = held;
  return new ToolDef(held.tool, handler);
}

/** Every tool of `agent`, in the same list, behind one wrapper of `guard`. */
export function wrapTools(agent: Agent, guard: Observer): void {
  agent.tools.forEach((held, at) => {
    agent.tools[at] = wrapped(guard, (held.handler as Wrapped | null)?._loopguard_inner ?? held);
  });
}

/** `agent.add_post_hook(gate)`: the gate is the hook on Python, its `judge` behind a function here. */
export function addGateHook(agent: Agent, gate: { judge(task: string, output: string): string | null | Promise<string | null> }): void {
  agent.addPostHook((task: string, output: string) => gate.judge(task, output));
}

/** `client.chat(messages)`, with `response_format=` when it is not null, and no `tools`. */
export function askClient(client: ModelClient, messages: readonly Message[], responseFormat: unknown): Promise<Response> {
  return client.chat(messages, responseFormat === null ? {} : { response_format: responseFormat });
}

/** `extract_json`'s `ValueError`: the decoder's, or one of the two it words itself. */
function isValueError(e: unknown): boolean {
  return e instanceof PyJSONDecodeError || e instanceof PyBuiltinValueError;
}

/** Whether `extract_json(text)` answers rather than raising `ValueError`. */
export function holdsJson(text: string): boolean {
  try {
    extractJson(text);
    return true;
  } catch (e) {
    if (isValueError(e)) return false;
    throw e;
  }
}

/** One answer read against the schema: at most one of `unparsed` and `path` is not null. */
export interface Checked {
  readonly data: unknown;
  readonly unparsed: unknown;
  readonly path: readonly unknown[] | null;
  readonly message: string;
}

/** `extract_json(content)` then `jsonschema.validate(data, schema)`, each refusal as a record. */
export function checkAnswer(content: string, schema: unknown): Checked {
  let data;
  try {
    data = extractJson(content);
  } catch (e) {
    if (isValueError(e)) return { data: null, unparsed: e, path: null, message: '' };
    throw e;
  }
  const error = validate(data, fromJs(schema));
  if (error !== null) return { data: null, unparsed: null, path: absolutePath(error), message: error.message };
  return { data: toJs(data), unparsed: null, path: null, message: '' };
}
