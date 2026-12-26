/**
 * The eval harness: one task under one config, and a suite of them, with token accounting (spec §4.6).
 *
 * #316 J105-PT61: written once here, from `evalrun.py`, and compiled to Python by crabpot. A task, a
 * profile and a client are the caller's values and are read as Python reads them. The names of the
 * fields of `TaskResult` are the columns of a JSONL row, and the seed, the transcript's bytes and the
 * wire byte counts are what past runs are compared by: none of them may move. What a run is built
 * from, and what is per runtime, is `evalloopseams.ts`; the arms are `evalconfigs.ts`, the tools
 * `evaltools.ts`.
 */
import { MaxTurnsExceeded, responseFormatFor, type Agent } from './agent.js';
import { pyAttr, pyAttrOr } from './agentseams.js';
import type { TokenBudget } from './budget.js';
import { pyAtLeast, pySetAttr } from './budgetseams.js';
import { Usage, type Message, type ModelClient, type Response, type Tool, type ToolCall } from './client.js';
import { wireForms } from './clienthttp.js';
import { schemaInstruction, schemaRetryFeedback } from './contractrender.js';
import { schemaError } from './contract.js';
import { pyBool, pyEq, pyGet, pyItem, pyIter, pyJsonDumps, pyLen, pyStr } from './contractseams.js';
import { CritiqueExhausted, type CritiqueGate, type GroundedCritiqueGate } from './critique.js';
import { BantamError } from './errors.js';
import { checkExpectedAgainstCorpus, checkQuestionAgainstPrompt } from './evalanswers.js';
import {
  BUDGET_CONFIGS,
  CONFIGS,
  effectiveConfig,
  GRAPH_CONFIGS,
  GUARD_CONFIGS,
  PASTE_CONFIGS,
  READER_CONFIGS,
} from './evalconfigs.js';
import { materialiseDocuments } from './evaldocs.js';
import {
  addJudge,
  askedWith,
  askInner,
  attach,
  errorLine,
  makeTempFolder,
  newAgent,
  newBudget,
  newCritic,
  newGraph,
  newGroundedCritic,
  newGuard,
  newJsonGate,
  printError,
  pyHasAttr,
  runOne,
  seededMemory,
  tellResult,
  writeJson,
} from './evalloopseams.js';
import { checkTaskNames, EvalConfigError, loadTasks, runFolder, scoreOutput } from './evaltasks.js';
import { BUILTIN_TOOLS, documentTools, pasteHead, WORKSPACE_TOOLS, workspaceTools } from './evaltools.js';
import { ReadAccounting, type FileAccessGraph } from './filegraph.js';
import { addSystemOn, registerOn } from './filegraphseams.js';
import { holdsJson, sha256Hex } from './gateseams.js';
import { pyJoin } from './memory/pyfs.js';
import { profileDefault } from './profile.js';
import { structured, StructuredOutputError } from './structured.js';

// ------------------------------------------------------------------------------- the row

/**
 * One finished run. A column is only ever ADDED, at the end and with a default: an old JSONL row lacks
 * it, and is not filled in afterwards, because that would edit evidence.
 */
export class TaskResult {
  task: string;
  config: string;
  family: string;
  passed: boolean;
  tokens: number;
  outcome: string;
  model_calls: number;
  tool_calls: number;
  schema_retries: number;
  critique_rounds: number;
  error: string | null;
  /** Null: no seed was applied, the client has no `seed` to pin. */
  seed: number | null;
  /**
   * The next seven are read off `FileAccessGraph.accounting` (bar §8) and are 0 where no graph was
   * attached, which is not a measured zero. A rate over the ledger divides by
   * `reader_calls - unrecorded_reader_calls`.
   */
  reader_calls: number;
  unrecorded_reader_calls: number;
  repeat_reader_calls: number;
  collapsed_calls: number;
  collapsed_bytes: number;
  annotate_marker_bytes: number;
  query_bytes: number;
  /** Counted by `TrackingClient`. */
  context_bytes_sent: number;
  /** Read off the client that answered (RB-P38), never the name a command line gave; null: it has none. */
  model: string | null;
  /** The finest grain a row can be matched on across arms. */
  repeat: number;

  constructor(
    task: string,
    config: string,
    family: string,
    passed: boolean,
    tokens: number,
    outcome: string,
    modelCalls: number,
    toolCalls: number,
    schemaRetries: number,
    critiqueRounds: number,
    error: string | null,
    seed: number | null = null,
    readerCalls = 0,
    unrecordedReaderCalls = 0,
    repeatReaderCalls = 0,
    collapsedCalls = 0,
    collapsedBytes = 0,
    annotateMarkerBytes = 0,
    queryBytes = 0,
    contextBytesSent = 0,
    model: string | null = null,
    repeat = 0,
  ) {
    this.task = task;
    this.config = config;
    this.family = family;
    this.passed = passed;
    this.tokens = tokens;
    this.outcome = outcome;
    this.model_calls = modelCalls;
    this.tool_calls = toolCalls;
    this.schema_retries = schemaRetries;
    this.critique_rounds = critiqueRounds;
    this.error = error;
    this.seed = seed;
    this.reader_calls = readerCalls;
    this.unrecorded_reader_calls = unrecordedReaderCalls;
    this.repeat_reader_calls = repeatReaderCalls;
    this.collapsed_calls = collapsedCalls;
    this.collapsed_bytes = collapsedBytes;
    this.annotate_marker_bytes = annotateMarkerBytes;
    this.query_bytes = queryBytes;
    this.context_bytes_sent = contextBytesSent;
    this.model = model;
    this.repeat = repeat;
  }
}

// ---------------------------------------------------------------- the client, counted

/**
 * Bytes of the transcript-and-roster half of one request, as `OpenAICompatible.chat` serialises it, minus
 * what a wrapper cannot see: `model` and `seed` are per-run constants, so this stays a function of the
 * transcript. The JSON is ASCII, so its length is its bytes.
 */
export function requestWireBytes(messages: readonly Message[], tools: readonly Tool[] | null): number {
  const payload: Record<string, unknown> = { messages: wireForms(messages) };
  if (tools !== null && pyBool(tools)) payload['tools'] = wireForms(tools);
  return pyJsonDumps(payload).length;
}

/** Wraps any client and adds up token usage, calls and bytes sent across all calls. */
export class TrackingClient {
  inner: ModelClient;
  usage: Usage;
  calls: number;
  /**
   * Bar §8, column 7. The transcript is sent again whole on every call, so a byte that entered it once is
   * paid for on every later request: that weighting is what turns a byte share into a token share.
   */
  context_bytes_sent: number;

  constructor(inner: ModelClient) {
    this.inner = inner;
    this.usage = new Usage();
    this.calls = 0;
    this.context_bytes_sent = 0;
  }

  /**
   * The inner client's memo, live: callers duck-type on it and they see the wrapper. An inner client
   * without one makes the wrapper one without it too.
   */
  get _response_format_unsupported(): unknown {
    return pyAttr(this.inner, '_response_format_unsupported');
  }

  async chat(messages: readonly Message[], tools: unknown = null, responseFormat: unknown = null): Promise<Response> {
    const [offered, wanted] = askedWith(tools, responseFormat);
    // Before the call, so a request that raises still counts the bytes it sent.
    this.context_bytes_sent += requestWireBytes(messages, offered);
    // Forwarded only when asked for AND understood: a client whose `chat` takes two arguments must
    // keep working, and it never carries the memo.
    const understood = wanted !== null && pyHasAttr(this.inner, '_response_format_unsupported');
    const answer = await askInner(this.inner, messages, offered, understood ? wanted : null);
    this.usage = this.usage.plus(pyAttr(answer, 'usage') as Usage);
    this.calls += 1;
    return answer;
  }
}

// ------------------------------------------------------------------------- the schema gate

/**
 * Enforce a task schema on the agent's final answer, on `structured`'s retry budget: a violation is fed
 * back, so `full` and `structured` get the same number of shots and the comparison measures the
 * components, not the budget.
 */
export class SchemaGate {
  schema: unknown;
  max_attempts: number;
  retries_used: number;
  _attempts: number;

  /** `maxAttempts` null takes the profile's `schema_gate.max_attempts`. */
  constructor(schema: unknown, maxAttempts: number | null = null) {
    this.schema = schema;
    this.max_attempts = maxAttempts !== null ? maxAttempts : (profileDefault('schema_gate', 'max_attempts') as number);
    this.retries_used = 0;
    this._attempts = 0;
  }

  setup(agent: Agent): void {
    this.retries_used = 0;
    addJudge(agent, this);
  }

  /** The post hook: the feedback for a final answer, or null to let it stand. */
  judge(_task: string, output: string): string | null {
    const error = schemaError(output, this.schema);
    if (error === null) {
      this._attempts = 0;
      return null;
    }
    this._attempts += 1;
    if (pyAtLeast(this._attempts, this.max_attempts)) {
      this._attempts = 0;
      throw new StructuredOutputError(`no valid output after ${pyStr(this.max_attempts)} attempts; last error: ${error}`);
    }
    this.retries_used += 1;
    return schemaRetryFeedback(error);
  }
}

// ----------------------------------------------------------------------------- the verdict

export const OUTCOMES: readonly string[] = [
  'pass',
  'wrong-answer',
  'malformed-output',
  'schema-exhausted',
  'critique-exhausted',
  'turns-exhausted',
  'budget-exhausted',
  'config-error',
  'transport-error',
];

/**
 * One deterministic failure class per run (suite-hardening spec §3.2): content wrong, format broken, a
 * gate gave up or infrastructure, each with a different remedy.
 */
export function classifyOutcome(
  task: unknown,
  passed: boolean,
  output: string | null,
  error: unknown,
  budget: unknown = null,
): string {
  if (passed) return 'pass';
  if (error instanceof EvalConfigError) return 'config-error';
  if (error instanceof StructuredOutputError) return 'schema-exhausted';
  if (error instanceof CritiqueExhausted) return 'critique-exhausted';
  // Agent behaviour, not infrastructure: before the generic branch, which would point the diagnosis at
  // the server (P7).
  if (error instanceof MaxTurnsExceeded) return 'turns-exhausted';
  if (error !== null && error !== undefined) return 'transport-error';
  // Only on a failed run: a truncated but correct answer is a `pass`. Below the raised classes: an
  // exception explains itself better than the ceiling does.
  if (budget !== null && budget !== undefined && pyBool(pyAttr(budget, 'exhausted'))) return 'budget-exhausted';
  if (pyEq(pyItem(pyItem(task, 'scoring'), 'kind'), 'json_equal') && !holdsJson(output ?? '')) return 'malformed-output';
  return 'wrong-answer';
}

/**
 * One deterministic sampling seed per (model, task, repeat): the first 32 bits of a SHA-256.
 *
 * **The config is deliberately left out**: every config of a (task, repeat) shares one seed, so `bare`
 * against `graph` stays exact-equality-falsifiable and pays no sampling noise on the first call (P9).
 */
export function runSeed(model: unknown, taskName: unknown, repeat: number): number {
  return Number.parseInt(sha256Hex(`${pyStr(model)}\x1f${pyStr(taskName)}\x1f${pyStr(repeat)}`).slice(0, 8), 16);
}

// ------------------------------------------------------------------------- the transcript

/** Exactly the fields of a `Message`: the transcript is read afterwards, it is not a wire. */
function messageRecord(message: Message): Record<string, unknown> {
  const calls: Record<string, unknown>[] = [];
  for (const held of pyIter(message.tool_calls)) {
    const call = held as ToolCall;
    calls.push({ id: call.id, name: call.name, arguments: call.arguments });
  }
  return { role: message.role, content: message.content, tool_calls: calls, tool_call_id: message.tool_call_id };
}

/**
 * Write one run's messages beside its verdict, `<config>--<task>--r<repeat>.json`, on pass and failure
 * alike. A write that fails warns and returns: measurement must never change what it measures.
 */
export function writeTranscript(
  transcriptsDir: string,
  result: TaskResult,
  repeat: number,
  output: string | null,
  messages: unknown,
): void {
  const path = pyJoin(transcriptsDir, `${result.config}--${pyStr(result.task)}--r${pyStr(repeat)}.json`);
  const payload = {
    task: result.task,
    config: result.config,
    repeat,
    passed: result.passed,
    outcome: result.outcome,
    seed: result.seed,
    // The file name holds no model, so two models writing into one folder collide: the key makes the
    // file say whose it is.
    model: result.model,
    output,
    messages: pyIter(messages).map((m) => messageRecord(m as Message)),
  };
  const refusal = writeJson(path, payload);
  if (refusal !== null) printError(`warning: could not write transcript ${path}: ${refusal}`);
}

// --------------------------------------------------------------------------------- one run

/** What a run may be given beside its client, task, config and folder. */
export interface RunOptions {
  /** Where the transcript goes; none is written without it. */
  transcriptsDir?: string | null;
  repeat?: number;
  /** A loaded profile. Null leaves every component on the `default` one it resolves itself (P6). */
  profile?: unknown;
}

function policy(profile: unknown, section: string, key: string): unknown {
  return profile === null ? null : pyItem(pyItem(profile, section), key);
}

function hasKey(mapping: unknown, key: string): boolean {
  return pyGet(mapping, key, undefined) !== undefined;
}

function toolsOf(task: unknown): unknown[] {
  return pyIter(pyGet(task, 'tools', []));
}

/**
 * One task under one config, in `workdir`. A malformed task file raises, before the model is paid for;
 * what the run itself gives up with is in the row.
 */
export async function runTask(
  client: ModelClient,
  task: unknown,
  config: string,
  workdir: string,
  options: RunOptions = {},
): Promise<TaskResult> {
  const transcriptsDir = options.transcriptsDir ?? null;
  const repeat = options.repeat ?? 0;
  const profile = options.profile ?? null;

  // By duck typing: a client that carries a `seed` gets this run's; any other records null, because a
  // seed the client ignored would be provenance fiction.
  let seed: number | null = null;
  if (pyHasAttr(client, 'seed')) {
    seed = runSeed(pyHasAttr(client, 'model') ? pyAttr(client, 'model') : '', pyItem(task, 'name'), repeat);
    pySetAttr(client, 'seed', seed);
  }
  // Read now, so it is the model in force when the run started.
  const model = pyAttrOr(client, 'model', null) as string | null;
  // `config` itself stays the label of the row.
  const effective = effectiveConfig(config);

  // Every arm reads the same bytes, whatever its config. All three raise out of here rather than become
  // a row: a defect in the task file must not be reported as one of the model, nor after paying for it.
  // The two folders of the run are asked first, so a name that leads out of `workdir` writes nothing.
  if (pyGet(task, 'name', null) !== null) runFolder(workdir, task, config, 'mem');
  const documents = materialiseDocuments(task, workdir, config);
  checkExpectedAgainstCorpus(task, documents);
  checkQuestionAgainstPrompt(task, documents);

  const name = pyItem(task, 'name') as string;
  const tracking = new TrackingClient(client);
  const declared = pyGet(task, 'workspace', null);
  const files = workspaceTools(pyBool(declared) ? declared : {});
  const tools = toolsOf(task).map((tool) => {
    const asked = tool as string;
    return hasKey(files, asked) ? files[asked]! : (pyItem(BUILTIN_TOOLS, asked) as (typeof files)[string]);
  });
  const agent = newAgent(
    tracking,
    tools,
    policy(profile, 'agent', 'max_turns'),
    policy(profile, 'agent', 'observation_budget'),
  );

  const composed = effective === 'lean' || effective === 'full';
  let schemaGate: SchemaGate | null = null;
  let critic: CritiqueGate | GroundedCritiqueGate | null = null;
  let budget: TokenBudget | null = null;
  if (Object.hasOwn(BUDGET_CONFIGS, config)) {
    // Before every gate: a critique gate reads the agent's budget and client once, at its setup.
    budget = newBudget(policy(profile, 'token_budget', 'ceiling'), policy(profile, 'token_budget', 'optional_cutoff'));
    attach(agent, budget);
  }
  const facts = pyGet(task, 'memory_setup', null);
  const remembers = (effective === 'memory' || composed) && pyBool(facts);
  if (remembers) attach(agent, seededMemory(runFolder(workdir, task, config, 'mem'), facts));
  // `document_setup:` gates the reader as `memory_setup:` gates the memory tools: without a corpus it
  // could only answer that there is none.
  if (documents.length > 0 && (Object.hasOwn(READER_CONFIGS, config) || composed)) {
    for (const tool of documentTools(documents)) registerOn(agent, tool);
  }
  // No tool on this arm: these bytes are the only difference between a `bare` row and a `paste` row.
  if (documents.length > 0 && Object.hasOwn(PASTE_CONFIGS, config)) addSystemOn(agent, pasteHead(documents));
  if (composed && hasKey(task, 'schema')) {
    const schema = pyItem(task, 'schema');
    // The agent owns the loop, so it needs the instruction `structured` gives. The gate goes before the
    // critic: a malformed answer is fixed for free rather than by spending a critique call on it.
    addSystemOn(agent, schemaInstruction(schema));
    // On the loop's own call and not in the gate: a gate sees a violation that already happened, and
    // the decode worth constraining is the first one (RP1).
    agent.response_format = responseFormatFor(schema);
    schemaGate = new SchemaGate(schema, policy(profile, 'schema_gate', 'max_attempts') as number | null);
    attach(agent, schemaGate);
  }
  if ((effective === 'memory' || composed) && pyEq(pyItem(pyItem(task, 'scoring'), 'kind'), 'json_equal')) {
    // After the schema gate, whose error says more: the fallback for a task without a schema.
    attach(agent, newJsonGate(policy(profile, 'json_answer', 'max_attempts')));
  }
  // The gates inherit `agent.client`, which puts critic spend in front of the governor. Both affirm
  // deterministic sampling: every bar here is a seeded number already (RB-P15, `critique.ts`).
  if (effective === 'critique') {
    critic = newCritic('task-completion', policy(profile, 'critique', 'max_rounds'));
    attach(agent, critic);
  }
  // RB-P8. A config that attaches no store hands the agent a question whose only source it withheld:
  // the deliberate control arm. A critic that verifies answers against sources has none to check there,
  // and on 4b that spent ten `critique-exhausted` runs no round could have fixed. The recipe changes and
  // not the gate: "pass when there is no evidence" would make every consumer's gate defeatable by
  // calling no tool.
  const sourceWithheld = pyBool(facts) && !remembers;
  if ((effective === 'grounded' || effective === 'full') && !sourceWithheld) {
    critic = newGroundedCritic(policy(profile, 'critique', 'max_rounds'), policy(profile, 'critique', 'evidence_budget'));
    attach(agent, critic);
  }
  let graph: FileAccessGraph | null = null;
  if (Object.hasOwn(GRAPH_CONFIGS, effective) && toolsOf(task).some((tool) => WORKSPACE_TOOLS.includes(tool as string))) {
    graph = newGraph({ read_file: 'path' }, GRAPH_CONFIGS[effective]!);
    attach(agent, graph);
  }
  if (Object.hasOwn(GUARD_CONFIGS, config)) {
    // LAST: the guard wraps the tools registered by the time it is set up, and last means all of them.
    attach(agent, newGuard(policy(profile, 'loop_guard', 'inject_at'), policy(profile, 'loop_guard', 'warn_at')));
  }

  const alone = effective === 'structured' && hasKey(task, 'schema');
  let output: string | null = null;
  let messages: Message[] = [];
  let caught: BantamError | null = null;
  let passed = false;
  try {
    if (!hasKey(task, 'family')) throw new EvalConfigError(`task '${pyStr(name)}' is missing required key 'family'`);
    if (alone) {
      // `structured` drives its own loop, so there is no agent transcript to score against.
      if (pyEq(pyItem(pyItem(task, 'scoring'), 'kind'), 'tool_trace')) {
        throw new EvalConfigError(
          `task '${pyStr(name)}' uses schema + tool_trace scoring, which the ` +
            'structured config cannot score: it has no agent transcript',
        );
      }
      const retries = policy(profile, 'structured', 'max_retries') as number | null;
      const data = await structured(tracking, pyItem(task, 'prompt') as string, pyItem(task, 'schema'), retries);
      output = pyJsonDumps(data);
    } else {
      const answer = await agent.run(pyItem(task, 'prompt') as string);
      output = answer.output;
      messages = answer.messages;
    }
    passed = scoreOutput(task, output, messages);
  } catch (error) {
    if (!(error instanceof BantamError)) throw error;
    passed = false;
    caught = error;
  }

  // `structured` has no gate object; it makes exactly one call per attempt.
  let schemaRetries = schemaGate !== null ? schemaGate.retries_used : 0;
  if (alone) schemaRetries = tracking.calls > 1 ? tracking.calls - 1 : 0;
  let toolCalls = 0;
  // Empty when the run raised, so a gate-exhausted run counts 0.
  for (const message of messages) toolCalls += pyLen(message.tool_calls);
  const read = graph !== null ? graph.accounting : new ReadAccounting();
  const result = new TaskResult(
    name,
    config,
    pyGet(task, 'family', 'unknown') as string,
    passed,
    tracking.usage.total,
    classifyOutcome(task, passed, output, caught, budget),
    tracking.calls,
    toolCalls,
    schemaRetries,
    critic !== null ? critic.rounds_used : 0,
    caught !== null ? errorLine(caught) : null,
    seed,
    read.reader_calls,
    read.unrecorded_reader_calls,
    read.repeat_reader_calls,
    read.collapsed_calls,
    read.collapsed_bytes,
    read.annotate_marker_bytes,
    read.query_bytes,
    tracking.context_bytes_sent,
    model,
    repeat,
  );
  if (transcriptsDir !== null) {
    // The run most worth reading is the one that raised: its transcript is on the error.
    let said: unknown = messages;
    if (messages.length === 0 && caught !== null) said = pyAttrOr(caught, 'messages', []);
    writeTranscript(transcriptsDir, result, repeat, output, said);
  }
  return result;
}

// ------------------------------------------------------------------------------- the suite

export interface SuiteOptions {
  /** `CONFIGS` when not given, or empty. */
  configs?: readonly string[] | null;
  /** Where the runs keep their stores and documents. Without one it is a temporary folder,
   * left in place on purpose: the documents of a failed run are what it is diagnosed from. */
  workdir?: string | null;
  /** The shipped tasks when not given. */
  tasksDir?: string | null;
  repeats?: number;
  /**
   * A caller's own run of one task, in place of `runTask`: what lets `bantamkit.evalrun.run_suite` call
   * the `run_task` its module holds at that moment.
   */
  runner?: unknown;
  /** Called with each row as it is finished. */
  onResult?: unknown;
  transcriptsDir?: string | null;
  profile?: unknown;
}

/** Every task under every config, `repeats` times: configs first, then tasks in file order. */
export async function runSuite(client: ModelClient, options: SuiteOptions = {}): Promise<TaskResult[]> {
  const configs = pyBool(options.configs) ? options.configs! : CONFIGS;
  const repeats = options.repeats ?? 1;
  const onResult = options.onResult ?? null;
  const runner = options.runner ?? null;
  const run: RunOptions = { transcriptsDir: options.transcriptsDir ?? null, profile: options.profile ?? null };
  const tasks = loadTasks(options.tasksDir ?? null);
  checkTaskNames(tasks);
  const workdir = options.workdir ?? makeTempFolder('bantamkit-eval-');
  const results: TaskResult[] = [];
  for (const config of configs) {
    for (const task of tasks) {
      for (let i = 0; i < repeats; i += 1) {
        // A folder per repeat: a memory store must not leak between repeats.
        const folder = pyJoin(workdir, `repeat-${i}`);
        const one: RunOptions = { ...run, repeat: i };
        const result =
          runner === null
            ? await runTask(client, task, config, folder, one)
            : await runOne(runner, client, task, config, folder, one);
        results.push(result);
        if (onResult !== null) await tellResult(onResult, result);
      }
    }
  }
  return results;
}
