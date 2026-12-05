/**
 * The skill drafter (#206 Task 6): bundle, prompt, gate, and the X5 chain.
 *
 * Port of `runtime-py/src/bantamkit/skilldraft.py`'s design (its docstring is the design note: why
 * the bundle copies named fields only, the gate's fixed reason order, why the first drafter that
 * ANSWERS ends the walk). `tools/conformance/suites/skill-draft.mjs` compares the two.
 *
 * #316 G6 (J94-7): the synchronous half (the bundle, the prompt, the gate, the drafter
 * configuration, the tune's prompt and check) is `skilldraftcore.ts`, re-exported here unchanged
 * and compiled for Python by `tools/ts2py`. This module keeps the async half, which is NOT
 * compiled: the drafters (`ask` awaits the MCP client's sampling or `client.ts`) and the X5 walks
 * `draft` and `improve`, which await them. Python's `bantamkit/skilldraft.py` keeps the same half,
 * synchronous, over the generated core.
 *
 * Every length is in CODE POINTS and every sort by code point, as Python's are.
 */
import { OpenAICompatible } from './client.js';
import {
  DRAFTER_ENDPOINT,
  DRAFTER_HOST,
  DRAFTER_SAMPLING,
  DRAFT_INSTRUCTIONS,
  bundle,
  draftsLog,
  endpointConfig,
  gate,
  improveCheck,
  improvePrompt,
  logLine,
  prompt,
  targetRoot,
  unfence,
} from './skilldraftcore.js';
import type { Bundle, DraftOutcome } from './skilldraftcore.js';
import { LogSegment } from './storage/logsegment.js';

export * from './skilldraftcore.js';

// ------------------------------------------------------------------------------- drafters
export interface Drafter {
  readonly label: string;
  ask(system: string, user: string): Promise<string>;
}

export class Unreachable extends Error {}

/** MCP sampling, inside the server only. `send` null: no `sampling` capability declared. */
export class SamplingDrafter implements Drafter {
  readonly label = DRAFTER_SAMPLING;
  constructor(readonly send: ((system: string, user: string) => Promise<unknown>) | null) {}

  async ask(system: string, user: string): Promise<string> {
    if (this.send === null) throw new Unreachable('the client did not declare sampling');
    const answer = await this.send(system, user);
    if (typeof answer !== 'string') throw new Unreachable('sampling gave no text');
    return answer;
  }
}


export interface EndpointOptions {
  maxRetries?: number;
  /** The client's backoff wait; a test seam only. */
  sleep?: (ms: number) => Promise<void>;
}

/** A configured OpenAI-compatible endpoint (`client.ts`). */
export class EndpointDrafter implements Drafter {
  readonly url: string;
  readonly model: string;
  constructor(
    url: string | null = null,
    model: string | null = null,
    readonly options: EndpointOptions = {},
  ) {
    if (url === null || model === null) [url, model] = endpointConfig() ?? ['', ''];
    this.url = url;
    this.model = model;
  }

  get label(): string {
    return `${DRAFTER_ENDPOINT} ${this.model}`;
  }

  async ask(system: string, user: string): Promise<string> {
    if (!this.url || !this.model) throw new Unreachable('no endpoint is configured');
    const client = new OpenAICompatible(this.url, this.model, {
      maxRetries: this.options.maxRetries ?? 3,
      ...(this.options.sleep ? { sleep: this.options.sleep } : {}),
    });
    const r = await client.chat([
      { role: 'system', content: system },
      { role: 'user', content: user },
    ]);
    if (typeof r.message.content !== 'string') throw new Unreachable('the endpoint gave no text');
    return r.message.content;
  }
}

/** Never drafts. Ends the walk with what the host agent needs to draft it itself. */
export class HostAgentDrafter {
  readonly label = DRAFTER_HOST;
}

export type ChainLink = Drafter | HostAgentDrafter;

/** Sampling when the client declared it, the endpoint when configured, then the host agent. */
export function defaultChain(
  send: ((system: string, user: string) => Promise<unknown>) | null = null,
  hostAgent = true,
): ChainLink[] {
  const chain: ChainLink[] = [];
  if (send !== null) chain.push(new SamplingDrafter(send));
  if (endpointConfig() !== null) chain.push(new EndpointDrafter());
  if (hostAgent) chain.push(new HostAgentDrafter());
  return chain;
}

// ---------------------------------------------------------------------------------- draft

/** Walk `chain` for one proposals record; log the outcome; never write a skill. `own` is passed
 * to the gate (#247: a split's halves are gated with the skill being split as `own`). */
export async function draft(
  cluster: Record<string, unknown>,
  chain: readonly ChainLink[],
  home: string,
  cwd: string | null,
  now: string,
  own: string | null = null,
): Promise<DraftOutcome> {
  const b = bundle(cluster);
  const [system, user] = prompt(b);
  const unreachable: string[] = [];
  let outcome: DraftOutcome | null = null;
  for (const d of chain) {
    if (d instanceof HostAgentDrafter) {
      const handoff = { bundle: b, instructions: DRAFT_INSTRUCTIONS, target: targetRoot(cluster, home) };
      outcome = { drafter: d.label, ok: false, text: null, reasons: [], unreachable, handoff };
      break;
    }
    let answer: string;
    try {
      answer = await d.ask(system, user);
    } catch {
      unreachable.push(d.label); // every failure to answer is "unreachable" (R11)
      continue;
    }
    const text = unfence(answer);
    const g = gate(text, b, home, cwd, own);
    outcome = { drafter: d.label, ok: g.ok, text: g.ok ? text : null, reasons: g.reasons, unreachable, handoff: null };
    break;
  }
  if (outcome === null) outcome = { drafter: null, ok: false, text: null, reasons: [], unreachable, handoff: null };
  new LogSegment(draftsLog(home)).append(logLine(outcome, now, b.cluster));
  return outcome;
}

// ---------------------------------------------------------------- improvement (Task 10b)

/** The X5 walk for a description tune (as `draft`); one drafts-log line. */
export async function improve(
  kinds: readonly string[],
  skillText: string,
  b: Bundle,
  counts: Record<string, number>,
  chain: readonly ChainLink[],
  home: string,
  cwd: string | null,
  now: string,
  own: string,
): Promise<DraftOutcome> {
  const [system, user] = improvePrompt(kinds, skillText, b, counts);
  const unreachable: string[] = [];
  let outcome: DraftOutcome | null = null;
  for (const d of chain) {
    if (d instanceof HostAgentDrafter) {
      outcome = { drafter: d.label, ok: false, text: null, reasons: [], unreachable, handoff: { bundle: b, instructions: user, target: own } };
      break;
    }
    let answer: string;
    try {
      answer = await d.ask(system, user);
    } catch {
      unreachable.push(d.label);
      continue;
    }
    const [text, reasons] = improveCheck(answer, skillText, b, home, cwd, own);
    outcome = { drafter: d.label, ok: text !== null, text, reasons, unreachable, handoff: null };
    break;
  }
  if (outcome === null) outcome = { drafter: null, ok: false, text: null, reasons: [], unreachable, handoff: null };
  new LogSegment(draftsLog(home)).append(logLine(outcome, now, b.cluster));
  return outcome;
}
