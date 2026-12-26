/**
 * What `criticreplay` replays: the cells it reads (§6.2), one pinned critic request issued N times and
 * the verdicts it gives (§6.1, §8).
 *
 * #316 J105-PT64: written once here and compiled to Python by crabpot
 * (`runtime-py/src/bantamkit/_generated/criticverdict.py`). The fields of the classes are spelled as
 * Python's. The payload shas are compared with recordings made since 2026-08-11: neither recipe may
 * move by a byte. A task file is read by the pack's YAML reader.
 *
 * `CritiqueGate` is not used: its memo keys on the exact prompt, so N replays of a point would be one
 * model call and one repeated verdict. Requests do go through `structured`: a hand-built one scored 9
 * where the committed record has 5.
 */
import { pyAttr, pyAttrOr } from './agentseams.js';
import { assetsRoot } from './assets.js';
import { pySetAttr } from './budgetseams.js';
import type { Message, ModelClient, Response } from './client.js';
import { parseAssetDocument } from './contractdoc.js';
import { pyBool, pyEq, pyGet, pyHashable, pyInt, pyItem, pyIter, pyStr } from './contractseams.js';
import { PerturbationError } from './criticpoints.js';
import { payloadText, pyIn, readTranscript, recordedInt, transcriptFiles } from './criticseams.js';
import type { Rubric } from './critique.js';
import { formatPrompt } from './critiqueseams.js';
import { TrackingClient } from './evalloop.js';
import { askedWith, askInner, pyHasAttr } from './evalloopseams.js';
import { pyIsDict, pyReprAny } from './evalseams.js';
import { sha256Hex } from './gateseams.js';
import { pyIsFile, pyJoin, pyName, pyReadText } from './memory/pyfs.js';
import { structured } from './structured.js';

// ---- the cells, byte-exact from transcripts (§6.2) ----

export class Case {
  task: string;
  repeat: number;
  seed: number;
  /** The frozen suite's task prompt. */
  prompt: string;
  /** The answer, byte-exact from the transcript. */
  output: string;

  constructor(task: string, repeat: number, seed: number, prompt: string, output: string) {
    this.task = task;
    this.repeat = repeat;
    this.seed = seed;
    this.prompt = prompt;
    this.output = output;
  }
}

/** One transcript as an object that records `task` and `repeat`. A file that is none is refused, not
 * skipped: that would be a cell missing from the run without a word. */
function openTranscript(path: string, directory: string): unknown {
  const [data, refusal] = readTranscript(path);
  if (refusal !== null) throw new PerturbationError(`${pyName(path)} is not readable as JSON: ${refusal}`);
  if (!pyIsDict(data) || !pyIn('task', data) || !pyIn('repeat', data)) {
    throw new PerturbationError(
      `${pyName(path)} is in ${directory} but is not a transcript: a ` +
        'transcript is a JSON object recording at least `task` and `repeat`. ' +
        'Point --transcripts at a directory of P8 transcripts, or move this ' +
        'file out of it.',
    );
  }
  return data;
}

function isWanted(tasks: readonly string[], name: unknown): boolean {
  pyHashable(name);
  return tasks.some((task) => pyEq(task, name));
}

/**
 * One cell per (task, repeat) of the `*.json` transcripts of `transcriptsDir`, those of `tasks` alone
 * when it names any. The task's prompt comes from `tasksDir`, the frozen suite by default. A
 * transcript without an answer is skipped; two that disagree about a cell are an error.
 */
export function loadCases(
  transcriptsDir: string,
  tasks: readonly string[] | null = null,
  tasksDir: string | null = null,
): Case[] {
  const suite = pyBool(tasksDir) ? pyJoin(tasksDir!) : pyJoin(assetsRoot(), 'evals', 'tasks');
  const cases: Case[] = [];
  const files: string[] = [];
  const known = new Map<unknown, Map<number, number>>();
  for (const path of transcriptFiles(transcriptsDir)) {
    const data = openTranscript(path, transcriptsDir);
    const file = pyName(path);
    const name = pyItem(data, 'task');
    if (pyBool(tasks) && !isWanted(tasks!, name)) continue;
    const output = pyGet(data, 'output', null);
    if (output === null) continue;
    if (pyGet(data, 'seed', null) === null) {
      throw new PerturbationError(`${file} records no seed; the bar reports seeded numbers only`);
    }
    const repeat = recordedInt(pyItem(data, 'repeat'));
    const seed = recordedInt(pyItem(data, 'seed'));
    const made = new Case(name as string, repeat, seed, taskPrompt(suite, name), output as string);
    pyHashable(name);
    const repeats = known.get(name) ?? new Map<number, number>();
    known.set(name, repeats);
    const at = repeats.get(repeat);
    if (at === undefined) {
      repeats.set(repeat, cases.length);
      cases.push(made);
      files.push(file);
    } else if (!pyEq(cases[at]!.prompt, made.prompt) || !pyEq(cases[at]!.output, made.output)) {
      throw new PerturbationError(
        `transcripts ${files[at]!} and ${file} disagree about cell (${pyReprAny(name)}, ${repeat}): the ` +
          '{task}/{output} region must be identical for every variant of a cell',
      );
    }
  }
  return cases;
}

export function taskPrompt(tasksDir: string, name: unknown): string {
  const path = pyJoin(tasksDir, `${pyStr(name)}.yaml`);
  if (!pyIsFile(path)) throw new PerturbationError(`task asset not found: ${path}`);
  return pyItem(parseAssetDocument(pyReadText(path)), 'prompt') as string;
}

/**
 * The critic's literal input. A perturbation runs on the template alone and the cell is filled in
 * afterwards, so it cannot reach `{task}` or `{output}`.
 */
export function renderPrompt(template: string, cell: Case): string {
  return formatPrompt(template, { task: cell.prompt, output: cell.output });
}

// ---- one verdict, and what its payload shas name (RB-P18) ----

export class Verdict {
  score: number;
  feedback: string;
  tokens_in: number;
  tokens_out: number;
  calls: number;
  prompt_sha256: string;
  payload_sha256: string;
  /** The same wire body key-sorted: the column two records may be compared on. */
  payload_canonical_sha256: string;
  /**
   * Guard 2's verdict for the (point, cell) this replay came from. Empty from `replayVerdicts`, which
   * cannot tell the point: blank, not clean. `GuardedReplay.replayOn` fills both.
   */
  guard_violations: string[];
  guard_readings: Record<string, string[]>;

  constructor(
    score: number,
    feedback: string,
    tokensIn: number,
    tokensOut: number,
    calls: number,
    promptSha256: string,
    payloadSha256: string,
    payloadCanonicalSha256 = '',
    guardViolations: string[] = [],
    guardReadings: Record<string, string[]> = {},
  ) {
    this.score = score;
    this.feedback = feedback;
    this.tokens_in = tokensIn;
    this.tokens_out = tokensOut;
    this.calls = calls;
    this.prompt_sha256 = promptSha256;
    this.payload_sha256 = payloadSha256;
    this.payload_canonical_sha256 = payloadCanonicalSha256;
    this.guard_violations = guardViolations;
    this.guard_readings = guardReadings;
  }
}

/**
 * The shas a record's `payload_sha256` states. A bar row holds one; an SA3 entry is a cell and holds
 * the list of the distinct shas its processes showed, whose length is itself the claim. So the answer
 * is always a list, never its first item.
 */
export function payloadShasRecorded(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value) && value.every((item) => typeof item === 'string')) return [...(value as string[])];
  throw new PerturbationError(
    `a \`payload_sha256\` field is a sha string or a list of sha strings, got ${pyReprAny(value)}`,
  );
}

/**
 * `[payload_sha256, payload_canonical_sha256]` of the body `OpenAICompatible.chat` sends: one record,
 * written in the order of its keys and with its keys sorted (`criticstats.PAYLOAD_SHA_RECIPES`). The
 * first is what every row before 2026-08-14 holds, the second is SA3's frozen column.
 */
export function payloadShas(
  model: unknown,
  seed: unknown,
  messages: readonly Message[],
  responseFormat: unknown,
): [string, string] {
  const payload: Record<string, unknown> = { model, messages: pyIter(messages).map((m) => (m as Message).to_wire()) };
  if (seed !== null) payload['seed'] = seed;
  if (responseFormat !== null) payload['response_format'] = responseFormat;
  return [sha256Hex(payloadText(payload, false)), sha256Hex(payloadText(payload, true))];
}

/**
 * Reads the shas off the first request `structured` really sends, and changes nothing. Rebuilding the
 * request beside it would make "the same request" a claim nothing could refute.
 */
export class PayloadSpy {
  inner: ModelClient;
  model: unknown;
  seed: unknown;
  payload_sha256: string | null;
  payload_canonical_sha256: string | null;

  constructor(inner: ModelClient, model: unknown, seed: unknown) {
    this.inner = inner;
    this.model = model;
    this.seed = seed;
    this.payload_sha256 = null;
    this.payload_canonical_sha256 = null;
  }

  /** The inner client's memo, live; without one there, the spy has none either. */
  get _response_format_unsupported(): unknown {
    return pyAttr(this.inner, '_response_format_unsupported');
  }

  async chat(messages: readonly Message[], tools: unknown = null, responseFormat: unknown = null): Promise<Response> {
    const [offered, wanted] = askedWith(tools, responseFormat);
    if (this.payload_sha256 === null) {
      const [written, canonical] = payloadShas(this.model, this.seed, messages, wanted);
      this.payload_sha256 = written;
      this.payload_canonical_sha256 = canonical;
    }
    return askInner(this.inner, messages, offered, wanted);
  }
}

// ---- the replay (§6.1, §8) ----

/** `getattr(client, "model", "")`. */
export function modelOf(client: ModelClient): unknown {
  return pyHasAttr(client, 'model') ? pyAttr(client, 'model') : '';
}

/**
 * One pinned critic request issued `replays` times, every verdict kept. A primitive: it holds no
 * point, so its verdicts carry no guard. The route to a family is `guardedFamily`, then `replayOn`.
 */
export async function replayVerdicts(
  client: ModelClient,
  rubric: Rubric,
  cell: Case,
  replays = 1,
): Promise<Verdict[]> {
  if (replays < 1) throw new PerturbationError(`replays must be >= 1, got ${pyStr(replays)}`);
  if (pyHasAttr(client, 'seed')) pySetAttr(client, 'seed', cell.seed);
  const prompt = renderPrompt(rubric.prompt, cell);
  const promptSha = sha256Hex(prompt);
  const model = modelOf(client);
  const seed = pyAttrOr(client, 'seed', null);
  const verdicts: Verdict[] = [];
  for (let at = 0; at < replays; at += 1) {
    const tracking = new TrackingClient(client);
    const spy = new PayloadSpy(tracking, model, seed);
    const data = await structured(spy, prompt, rubric.schema);
    const score = pyInt(pyItem(data, 'score'));
    const said = pyGet(data, 'feedback', null);
    verdicts.push(
      new Verdict(
        score,
        pyBool(said) ? pyStr(said) : '',
        tracking.usage.prompt_tokens,
        tracking.usage.completion_tokens,
        tracking.calls,
        promptSha,
        spy.payload_sha256 ?? '',
        spy.payload_canonical_sha256 ?? '',
      ),
    );
  }
  return verdicts;
}

/** The scores alone: RB-P15's standing check is N of them at one seed. */
export async function replayScores(client: ModelClient, rubric: Rubric, cell: Case, replays = 1): Promise<number[]> {
  const verdicts = await replayVerdicts(client, rubric, cell, replays);
  return verdicts.map((verdict) => verdict.score);
}
