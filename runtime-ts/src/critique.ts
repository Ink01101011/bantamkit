/**
 * Score-and-retry gate: the rubric is data, scoring is schema-enforced, rounds are bounded.
 *
 * #316 J105-PT56: written once here and compiled to Python by crabpot
 * (`runtime-py/src/bantamkit/_generated/critique.py`; `bantamkit/critique.py` is its Python surface).
 * What is per runtime is `critiqueseams.ts`: `str.format`, and how a gate is called. A rubric is read
 * by the pack's YAML reader (`contractdoc.parseAssetDocument`): YAML outside its subset is refused
 * with the line. The names of the fields and of the two overridable steps (`_judge`, `_verdict`) are
 * Python's.
 */
import { ASYNC_BUDGET_REFUSAL, type Agent } from './agent.js';
import { pyAttr, pyAttrOr } from './agentseams.js';
import { AssetNotFound, assetsRoot } from './assets.js';
import { pyAtLeast } from './budgetseams.js';
import type { Message, ModelClient } from './client.js';
import { parseAssetDocument } from './contractdoc.js';
import { critiqueFeedback } from './contractrender.js';
import { pyBool, pyInt, pyItem, pyIter, pyStr } from './contractseams.js';
import { addCritiqueHook, evidenceFor, formatPrompt, judgeFields, optionalAllowed } from './critiqueseams.js';
import { pyIn } from './criticseams.js';
import { BantamError } from './errors.js';
import { pyExists, pyJoin, pyReadText } from './memory/pyfs.js';
import { profileDefault } from './profile.js';
import { structured } from './structured.js';

/**
 * Output stayed below threshold for max_rounds critiques.
 *
 * Carries the transcript up to the raise, same payload and same reason as `MaxTurnsExceeded` and
 * `StructuredOutputError`: the gate raises from inside the agent's post-hook chain, so without a slot
 * every `critique-exhausted` run recorded `messages: []` and RP2 had to monkeypatch the runtime to read
 * one. The agent fills the slot in: the gate itself is handed only the task and the answer.
 */
export class CritiqueExhausted extends BantamError {
  declare messages: Message[];

  constructor(message: string, messages: readonly Message[] | null = null) {
    super(message);
    this.messages = pyBool(messages) ? [...(pyIter(messages) as Message[])] : [];
  }
}

/** What an answer is scored against. `prompt` must hold `{task}` and `{output}`. */
export class Rubric {
  name: string;
  threshold: number;
  prompt: string;
  schema: unknown;

  constructor(name: string, threshold: number, prompt: string, schema: unknown) {
    this.name = name;
    this.threshold = threshold;
    this.prompt = prompt;
    this.schema = schema;
  }
}

function refuseMissing(rubric: Rubric, slots: readonly string[]): void {
  const missing = slots.filter((slot) => !pyIn(slot, rubric.prompt));
  if (missing.length > 0) {
    throw new BantamError(`rubric '${pyStr(rubric.name)}' prompt missing placeholder(s): ${missing.join(', ')}`);
  }
}

/** Refuses a rubric whose prompt lacks `{task}` or `{output}`. */
export function validateRubric(rubric: Rubric): void {
  refuseMissing(rubric, ['{task}', '{output}']);
}

/** The same, then `{evidence}`. */
export function validateGroundedRubric(rubric: Rubric): void {
  validateRubric(rubric);
  refuseMissing(rubric, ['{evidence}']);
}

/** The rubric asset `rubrics/<name>.yaml`. */
export function loadRubric(name: string): Rubric {
  const path = pyJoin(assetsRoot(), 'rubrics', `${pyStr(name)}.yaml`);
  if (!pyExists(path)) throw new AssetNotFound(`rubric asset not found: ${path}`);
  const data: unknown = parseAssetDocument(pyReadText(path));
  const held = pyItem(data, 'name') as string;
  const threshold = pyInt(pyItem(data, 'threshold'));
  const rubric = new Rubric(held, threshold, pyItem(data, 'prompt') as string, pyItem(data, 'schema'));
  validateRubric(rubric);
  return rubric;
}

/**
 * Whether the critic's own calls carry a pinned sampling seed, seen through wrappers.
 *
 * Exactly that and no more: a seed is *set*, which is not the same claim as sampling being
 * deterministic. Whether the backend honours the pin is not visible from here; that half is the
 * caller's to affirm (`deterministicSampling`).
 *
 * Duck-typed, as `supportsResponseFormat` is: `OpenAICompatible` carries a `seed` and the eval harness
 * pins it per run, while a client that has none is free to resample.
 *
 * The walk down `.inner` is not decoration. A gate inherits `agent.client`, which in the eval harness
 * is `TrackingClient` (no seed of its own and, unlike the budget's client, no attribute passthrough)
 * wrapped around the adapter that actually holds the seed. Reading only the outermost object would
 * report every seeded eval run as unseeded.
 */
export function samplingIsPinned(client: unknown): boolean {
  const seen: unknown[] = [];
  let at: unknown = client ?? null;
  while (at !== null && !seen.some((held) => held === at)) {
    seen.push(at);
    if (pyAttrOr(at, 'seed', null) !== null) return true;
    at = pyAttrOr(at, 'inner', null);
  }
  return false;
}

export interface CritiqueOptions {
  /** The critic; the agent's own client when not given. */
  client?: ModelClient | null;
  /** The profile's `critique.max_rounds` when not given. */
  maxRounds?: number | null;
  /**
   * Affirms that this critic's backend reproduces a verdict's *decision*, its score, for a fixed
   * request and a pinned seed.
   *
   * Narrowed to that, and no wider, because that is what is measured (RB-P15). Across 30 replay
   * requests over six cells the score never moved within a cell; the verdict *text* did, at an
   * identical request payload sha, both inside one process and across five. So the old wording,
   * "reproduces a sample exactly", claimed byte stability this backend does not deliver. The score is
   * the only thing the gate branches on, so the narrower claim is also the only one the memo needs.
   *
   * It is off by default and it is the caller's claim to make, because the library cannot check it:
   * one adapter covers Ollama, vLLM, llama.cpp and OpenRouter, and on the batching ones a seed is
   * best-effort. See `verdictOf` for what the affirmation buys.
   */
  deterministicSampling?: boolean;
}

export interface GroundedCritiqueOptions extends CritiqueOptions {
  /** Bytes of rendered evidence; the profile's `critique.evidence_budget` when not given. */
  evidenceBudget?: number | null;
}

/** What both gates hold: the one state a run of rounds reads and moves. */
interface Gate {
  rubric: Rubric;
  client: ModelClient | null;
  deterministic_sampling: boolean;
  max_rounds: number;
  _rounds: number;
  rounds_used: number;
  budget: unknown;
  _last_prompt: string | null;
  _last_verdict: unknown;
  _judge(fields: Record<string, string>): Promise<string | null>;
  _verdict(prompt: string): Promise<unknown>;
}

function rubricOf(given: string | Rubric): Rubric {
  if (!(given instanceof Rubric)) return loadRubric(given);
  validateRubric(given);
  return given;
}

/** The state of a run that has spent no round, on a gate just attached to `agent`. */
function startRun(gate: Gate, agent: Agent): void {
  if (gate.client === null) gate.client = pyAttr(agent, 'client') as ModelClient;
  gate.rounds_used = 0;
  // The consecutive-below-threshold streak, and the one piece of per-run state this reset used to
  // miss. It is zeroed by a passing verdict or by the raise, neither of which happens to a run whose
  // turn budget expires while the gate is still feeding back, so on a reused instance the next run
  // started part-way to exhaustion and could raise "after N rounds" having spent one.
  gate._rounds = 0;
  gate._last_prompt = null;
  gate._last_verdict = null;
  // Duck-typed and optional: a run with no governor keeps every round it had. Attach the budget
  // before this gate, or the handle is null for the whole run, and the client captured above is the
  // unwrapped one, so critic spend never reaches the governor either. Budget first, always.
  gate.budget = pyAttrOr(agent, 'budget', null);
}

/** One critique round: the feedback, or null when the answer stands. */
async function judgeRound(gate: Gate, fields: Record<string, string>): Promise<string | null> {
  // A critique round is optional work (see `TokenBudget`): it is the largest per-answer cost and the
  // run is still correct without it. Denied means accept the answer, never an exception, and the round
  // counters are left alone, because a round that was never spent is not a round.
  if (gate.budget !== null && !(await optionalAllowed(gate.budget, ASYNC_BUDGET_REFUSAL))) return null;
  const verdict = await gate._verdict(formatPrompt(gate.rubric.prompt, fields));
  if (pyAtLeast(pyItem(verdict, 'score'), gate.rubric.threshold)) {
    gate._rounds = 0;
    return null;
  }
  gate._rounds += 1;
  // Counted before the exhaustion check, not after: the round that raises is a round that was spent.
  // Counting it afterwards meant every exhausted run recorded one round fewer than the critic calls its
  // own error text quoted ("after 3 rounds" beside a recorded 2), and per-round token attribution
  // computed from the column came out a third too high.
  gate.rounds_used += 1;
  if (pyAtLeast(gate._rounds, gate.max_rounds)) {
    gate._rounds = 0;
    throw new CritiqueExhausted(
      `below threshold ${pyStr(gate.rubric.threshold)} after ${pyStr(gate.max_rounds)} rounds; ` +
        `last feedback: ${pyStr(pyItem(verdict, 'feedback'))}`,
    );
  }
  return critiqueFeedback(pyItem(verdict, 'score'), gate.rubric.threshold, pyItem(verdict, 'feedback'));
}

/**
 * The critic's judgement of this prompt, bought once per distinct prompt.
 *
 * Where sampling is deterministic, the critic's *decision* is a deterministic function of its prompt,
 * so a round that re-judges an unchanged answer is spend for a verdict already in hand. RP2 measured
 * the shape: on the 14b `nav-prod-port` cell every round judged the identical `{"port": 9443}` and
 * got back the identical score, and each of those rounds was a provably unwinnable one, because an
 * unchanged answer guarantees an unchanged score guarantees exhaustion.
 *
 * Reuse, never a short cut around the loop. The reused verdict runs the same counting and the same
 * exhaustion check the paid one would have, so `rounds_used` and the raised error come out exactly as
 * they did: one model call fewer is the entire difference. The *feedback bytes* are one of the
 * samples the backend would have produced at that score, not necessarily the one this round would
 * have drawn (RB-P15): verdict text is not byte-stable across processes. Nothing branches on those
 * bytes; they are relayed to the answerer, and the alternative, paying for a call whose decision is
 * already known, buys a different wording and not a different outcome. Stopping the loop early instead
 * would be the cheaper fix and the wrong one: the answerer sees a longer conversation each round and
 * may still change its answer on the round after a repeat, so raising there could turn a run that
 * would have passed into a loss.
 *
 * The key is the rendered prompt's exact bytes, which is the literal input the critic would have
 * received; for `GroundedCritiqueGate` that includes the evidence, so a new tool observation is
 * correctly a new question even under an unchanged answer. An answer that changed *textually* is
 * likewise a new question and is paid for, even when it means the same thing as the last one (RP4d:
 * the answerer sometimes appeases the critic by re-emitting the same value pretty-printed). Byte
 * equality is the only equality this layer can prove; semantic equality is a judgement, and judging
 * is the critic's job.
 *
 * Off by default, and on only when both halves of "the verdict is predictable" hold. That rule (this
 * may only skip a call whose result it can predict, never one it merely expects) is the whole
 * justification, and one half of it is not checkable from inside the library:
 *
 * - the caller affirmed `deterministic_sampling`, i.e. this backend reproduces a verdict's decision,
 *   its score and not its bytes, for a fixed request and a pinned seed. Ollama does at the score
 *   level; `client.ts` covers vLLM and OpenRouter with the same adapter, and there a seed is
 *   best-effort (continuous batching, upstream fingerprint drift). A seed being *set* proves nothing
 *   about that, so the affirmation cannot be inferred: it has to be stated, and stating it wrongly is
 *   the one way to lose a round;
 * - and a seed is in fact pinned for this run (`samplingIsPinned`). Mechanical, so the gate checks it
 *   rather than taking it on trust: the affirmation is about the backend, this is about the client
 *   actually in hand.
 *
 * Without both, the same text may legitimately draw a different sample, and a consumer whose next
 * round would have scored above threshold keeps that round. The cost of defaulting off is one
 * re-judged verdict per repeat; the cost of defaulting on is a lucky would-pass turned into an
 * exhaustion, on a backend the library advertises support for. Fail closed: pay for the call.
 */
async function verdictOf(gate: Gate, prompt: string): Promise<unknown> {
  if (gate._last_prompt === prompt && gate._last_verdict !== null) {
    if (pyBool(gate.deterministic_sampling) && samplingIsPinned(gate.client)) return gate._last_verdict;
  }
  const verdict = await structured(gate.client!, prompt, gate.rubric.schema);
  gate._last_prompt = prompt;
  gate._last_verdict = verdict;
  return verdict;
}

/** A post hook that has a critic score each final answer, and sends its feedback back. */
export class CritiqueGate {
  // `declare`: a plain field is set to `undefined` first, which a Python subclass's own setter would see.
  declare rubric: Rubric;
  declare client: ModelClient | null;
  declare deterministic_sampling: boolean;
  declare max_rounds: number;
  declare _rounds: number;
  /** Critique rounds that judged the answer below threshold, in this run. */
  declare rounds_used: number;
  declare budget: unknown;
  /** Per run: the last critic prompt and the verdict it bought. See `verdictOf`. */
  declare _last_prompt: string | null;
  declare _last_verdict: unknown;

  constructor(rubric: string | Rubric, options: CritiqueOptions = {}) {
    this.rubric = rubricOf(rubric);
    this.client = options.client ?? null;
    this.deterministic_sampling = options.deterministicSampling === undefined ? false : options.deterministicSampling;
    this.max_rounds = options.maxRounds ?? profileDefault('critique', 'max_rounds');
    this._rounds = 0;
    this.rounds_used = 0;
    this.budget = null;
    this._last_prompt = null;
    this._last_verdict = null;
  }

  /** Attach to `agent` as a post hook, with no round spent. */
  setup(agent: Agent): void {
    startRun(this, agent);
    addCritiqueHook(agent, this);
  }

  /** The post hook: the feedback for a final answer, or null to let it stand. */
  async critique(task: string, output: string): Promise<string | null> {
    return judgeFields(this, { task, output });
  }

  async _judge(fields: Record<string, string>): Promise<string | null> {
    return judgeRound(this, fields);
  }

  async _verdict(prompt: string): Promise<unknown> {
    return verdictOf(this, prompt);
  }
}

/**
 * `CritiqueGate` whose critic also sees the run's tool call/observation pairs. A subclass of it on
 * Python; a class of its own here, because the compiler extends nothing but errors.
 */
export class GroundedCritiqueGate {
  // `declare`: a plain field is set to `undefined` first, which a Python subclass's own setter would see.
  declare rubric: Rubric;
  declare client: ModelClient | null;
  declare deterministic_sampling: boolean;
  declare max_rounds: number;
  declare _rounds: number;
  /** Critique rounds that judged the answer below threshold, in this run. */
  declare rounds_used: number;
  declare budget: unknown;
  /** Per run: the last critic prompt and the verdict it bought. See `verdictOf`. */
  declare _last_prompt: string | null;
  declare _last_verdict: unknown;
  declare evidence_budget: number;

  constructor(rubric: string | Rubric = 'grounded-completion', options: GroundedCritiqueOptions = {}) {
    this.rubric = rubricOf(rubric);
    this.client = options.client ?? null;
    this.deterministic_sampling = options.deterministicSampling === undefined ? false : options.deterministicSampling;
    this.max_rounds = options.maxRounds ?? profileDefault('critique', 'max_rounds');
    this._rounds = 0;
    this.rounds_used = 0;
    this.budget = null;
    this._last_prompt = null;
    this._last_verdict = null;
    validateGroundedRubric(this.rubric);
    this.evidence_budget = options.evidenceBudget ?? profileDefault('critique', 'evidence_budget');
  }

  /** The agent hands this gate the transcript as a third argument. */
  get wants_transcript(): boolean {
    return true;
  }

  /** Attach to `agent` as a post hook, with no round spent. */
  setup(agent: Agent): void {
    startRun(this, agent);
    addCritiqueHook(agent, this);
  }

  async critique(task: string, output: string, messages: readonly Message[] = []): Promise<string | null> {
    const evidence = evidenceFor(messages, this.evidence_budget);
    return judgeFields(this, { task, output, evidence });
  }

  async _judge(fields: Record<string, string>): Promise<string | null> {
    return judgeRound(this, fields);
  }

  async _verdict(prompt: string): Promise<unknown> {
    return verdictOf(this, prompt);
  }
}
