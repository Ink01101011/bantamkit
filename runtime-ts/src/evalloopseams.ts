/**
 * The seam of `evalloop.ts` and `evaltools.ts` (#316 J105-PT61). This file is NOT compiled: each export
 * is an `[[adapter]]` row whose Python half IS the CPython call. The components a run is built from
 * (`newAgent` to `attach`) are looked up in `bantamkit.evalrun` there, so a Python caller's agent, gate
 * or store is the public class, and one put in that module's place is the one that is used.
 *
 * FORCED: a JS number is a double, so a decoded `1.0` is written `1`, and an integer past 2**53 is the
 * nearest double.
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';

import { Agent, type ToolDef } from './agent.js';
import { memoryHandlers } from './agentseams.js';
import { TokenBudget } from './budget.js';
import { pyBelow } from './budgetseams.js';
import type { ChatOptions, Message, ModelClient, Response, Tool } from './client.js';
import { pyInt, pyItem, pyIter } from './contractseams.js';
import { CritiqueGate, GroundedCritiqueGate } from './critique.js';
import type { RunOptions, runTask, TaskResult } from './evalloop.js';
import { FileAccessGraph } from './filegraph.js';
import { LoopGuard } from './loopguard.js';
import { Memory } from './memory/component.js';
import { asPyOSError, pyJoin, pyOSErrorMessage } from './memory/pyfs.js';
import { MemoryStore } from './memory/store.js';
import { dumpJsValue } from './pyjson.js';
import { cmpCodepoint } from './pysem.js';
import { JsonAnswerGate } from './structured.js';

/** `hasattr(v, name)`. */
export function pyHasAttr(v: unknown, name: string): boolean {
  return typeof v === 'object' && v !== null && name in v;
}

/** `int(value)`, or the value itself where that raises `TypeError` or `ValueError`. */
export function pyIntOr(value: unknown): unknown {
  try {
    return pyInt(value);
  } catch (error) {
    if (error instanceof Error && (error.name === 'TypeError' || error.name === 'ValueError')) return value;
    throw error;
  }
}

/** `sorted(v)`: a dict its keys. */
export function pySorted(v: unknown): unknown[] {
  return [...(pyIter(v) as string[])].sort(cmpCodepoint);
}

/** The `TypeError` of `start < 0 or rows < 1`, as its sentence, or null. */
export function comparisonRefusal(start: unknown, rows: unknown): string | null {
  try {
    if (!pyBelow(start, 0)) pyBelow(rows, 1);
    return null;
  } catch (error) {
    return (error as Error).message;
  }
}

/** `f"{type(error).__name__}: {error}"`. */
export function errorLine(error: Error): string {
  return `${error.constructor.name}: ${error.message}`;
}

/** The handlers of the harness's own tools. */
export type HandlerKind = 'lookup' | 'read_file' | 'list_files' | 'list_documents' | 'read_document';

/**
 * A tool handler over `answer`, which takes the arguments as one record. On Python it is a function with
 * that handler's own signature, called with keywords. FORCED: a JS function has none, so a call without a
 * required argument that a `LoopGuard` or a file graph hides from the loop gets the loop's "arguments"
 * sentence here and CPython's `TypeError` there.
 */
export function toolHandler(_kind: HandlerKind, answer: (given: unknown) => string): unknown {
  return (given: unknown) => answer(given ?? {});
}

/**
 * What a `chat` was asked for beside its messages, as `[tools, response_format]`: Node's callers pass
 * one record, Python's the two themselves.
 */
export function askedWith(options: unknown, _responseFormat: unknown): [readonly Tool[] | null, unknown] {
  const given = (options ?? {}) as ChatOptions;
  return [given.tools ?? null, given.response_format ?? null];
}

/** `inner.chat(messages, tools)`, with `response_format=` when it is not null. */
export function askInner(
  inner: ModelClient,
  messages: readonly Message[],
  tools: readonly Tool[] | null,
  responseFormat: unknown,
): Promise<Response> {
  return inner.chat(messages, responseFormat === null ? { tools } : { tools, response_format: responseFormat });
}

/** `agent.add_post_hook(gate)` where the gate can be called, else its `judge`. */
export function addJudge(agent: Agent, gate: { judge(task: string, output: string): string | null }): void {
  agent.addPostHook((task: string, output: string) => gate.judge(task, output));
}

/** `Agent(client=, tools=, max_turns=, observation_budget=)`. */
export function newAgent(client: ModelClient, tools: ToolDef[], maxTurns: unknown, observationBudget: unknown): Agent {
  return new Agent(client, {
    tools,
    maxTurns: maxTurns as number | null,
    observationBudget: observationBudget as number | null,
  });
}

/** `TokenBudget(ceiling=, optional_cutoff=)`. */
export function newBudget(ceiling: unknown, optionalCutoff: unknown): TokenBudget {
  return new TokenBudget(ceiling as number | null, optionalCutoff as number | null);
}

/** `JsonAnswerGate(max_attempts=)`. */
export function newJsonGate(maxAttempts: unknown): JsonAnswerGate {
  return new JsonAnswerGate(maxAttempts as number | null);
}

/** `CritiqueGate(rubric, max_rounds=, deterministic_sampling=True)`. */
export function newCritic(rubric: string, maxRounds: unknown): CritiqueGate {
  return new CritiqueGate(rubric, { maxRounds: maxRounds as number | null, deterministicSampling: true });
}

/** `GroundedCritiqueGate(max_rounds=, evidence_budget=, deterministic_sampling=True)`. */
export function newGroundedCritic(maxRounds: unknown, evidenceBudget: unknown): GroundedCritiqueGate {
  return new GroundedCritiqueGate(undefined, {
    maxRounds: maxRounds as number | null,
    evidenceBudget: evidenceBudget as number | null,
    deterministicSampling: true,
  });
}

/** `FileAccessGraph(readers=, **flags)`. */
export function newGraph(readers: Record<string, string>, flags: Record<string, boolean>): FileAccessGraph {
  return new FileAccessGraph(readers, flags['annotate'], flags['cache'], flags['query']);
}

/** `LoopGuard(inject_at=, warn_at=)`. */
export function newGuard(injectAt: unknown, warnAt: unknown): LoopGuard {
  return new LoopGuard(injectAt as number | null, warnAt as number | null);
}

/** `Memory(store=directory)` over a `MemoryStore` that every fact of `facts` was saved into. */
export function seededMemory(directory: string, facts: unknown): Memory {
  const store = new MemoryStore(directory);
  for (const fact of pyIter(facts)) {
    const field = (name: string): string => pyItem(fact, name) as string;
    store.save(field('type'), field('name'), field('description'), field('body'));
  }
  return new Memory(directory);
}

/** `agent.use(component)`. */
export function attach(agent: Agent, component: unknown): void {
  if (component instanceof Memory) component.setup(agent, memoryHandlers(component));
  else (component as { setup(agent: Agent): void }).setup(agent);
}

/**
 * `Path(path).write_text(json.dumps(payload, indent=2), encoding="utf-8", newline="\n")`: null, or the
 * sentence of the `OSError`, `TypeError` or `ValueError` it raised.
 */
export function writeJson(path: string, payload: unknown): string | null {
  try {
    const text = dumpJsValue(payload, { indent: 2 });
    try {
      writeFileSync(path, text, 'utf8');
    } catch (error) {
      throw asPyOSError(error, path, undefined, 'crt');
    }
    return null;
  } catch (error) {
    return pyOSErrorMessage(error, path);
  }
}

/** `on_result(result)`; a promise it answers is awaited. */
export async function tellResult(onResult: unknown, result: TaskResult): Promise<void> {
  await (onResult as (result: TaskResult) => unknown)(result);
}

/** `runner(client, task, config, Path(workdir), transcripts_dir=, repeat=, profile=)`. */
export function runOne(
  runner: unknown,
  client: ModelClient,
  task: unknown,
  config: string,
  workdir: string,
  options: RunOptions,
): Promise<TaskResult> {
  return (runner as typeof runTask)(client, task, config, workdir, options);
}

/** `print(line, file=sys.stderr)`. */
export function printError(line: string): void {
  process.stderr.write(`${line}\n`);
}

/** `tempfile.mkdtemp(prefix=prefix)`. */
export function makeTempFolder(prefix: string): string {
  return mkdtempSync(pyJoin(tmpdir(), prefix));
}
