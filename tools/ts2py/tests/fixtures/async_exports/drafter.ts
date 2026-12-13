// J103-UM5 (owner ruling 2026-12-13): kept EXPORTS under a private Python name, on a fixture shaped
// like the MCP GetPrompt chain across its three modules (porting.md, *J103-UM5*, names the real
// sites): `server.ts` (registration and handler, as `mcp/server.ts`) -> `render.ts` (as
// `skillpropose.ts`) -> this module (as `skilldraft.ts`): the `Drafter` interface, the drafters
// whose `ask` is a kept PUBLIC method of an exported class, the chain's other links, and the
// exported walks `draft` and `improve`. Every export is exported as the real chain exports it.
// Rows: tests/j103_um5.rs. In Python each kept export is `_js_kept_<name>` (an `async def`); the
// public names `draft`, `improve`, `SamplingDrafter.ask` and `EndpointDrafter.ask` are sync `def`s
// crossing into it (`public = "boundary"`), as Python callers have them today.
import { Client, pause } from './io.js';

const log: string[] = [];

export function note(s: string): void {
  log.push(s);
}

export function logLine(): string {
  const line = log.join(', ');
  log.splice(0, log.length);
  return line;
}

export type Sampler = (system: string, user: string) => Promise<string | null>;

export const DRAFT_SYSTEM = 'draft one skill';
export const IMPROVE_SYSTEM = 'tune one description';

export interface Drafter {
  readonly label: string;
  ask(system: string, user: string): Promise<string>;
}

export class Unreachable extends Error {}

// MCP sampling, inside the server only. `send` null: no `sampling` capability declared. The
// constructor is handed the sampler; the kept method awaits it on the loop the caller runs on.
export class SamplingDrafter implements Drafter {
  readonly label: string = 'sampling';
  readonly send: Sampler | null;
  constructor(send: Sampler | null) {
    this.send = send;
  }

  async ask(system: string, user: string): Promise<string> {
    log.push(`sampling ask ${user}`);
    if (this.send === null) {
      throw new Unreachable('the client did not declare sampling');
    }
    const answer = await this.send(system, user);
    if (answer === null) {
      throw new Unreachable('sampling gave no text');
    }
    return answer;
  }
}

// A configured endpoint: its kept method awaits an adapter class's kept method (the endpoint
// client, as `client.ts`'s `chat`).
export class EndpointDrafter implements Drafter {
  readonly label: string;
  readonly client: Client;
  constructor(model: string) {
    this.label = `endpoint ${model}`;
    this.client = new Client(model);
  }

  async ask(system: string, user: string): Promise<string> {
    log.push(`endpoint ask ${user}`);
    const answer = await this.client.complete(system, user);
    if (answer === '') {
      throw new Unreachable('the endpoint gave no text');
    }
    return answer;
  }
}

// Never drafts. Ends the walk with a handoff.
export class HostAgentDrafter {
  readonly label: string = 'host agent';
}

export type ChainLink = Drafter | HostAgentDrafter;

// Sync, exported, erased: sampling when the client declared it, the endpoint when asked for, then
// the host agent. What Python's sync callers build a chain with.
export function defaultChain(send: Sampler | null = null, endpoint: boolean = false, hostAgent: boolean = true): ChainLink[] {
  const chain: ChainLink[] = [];
  if (send !== null) {
    chain.push(new SamplingDrafter(send));
  }
  if (endpoint) {
    chain.push(new EndpointDrafter('m1'));
  }
  if (hostAgent) {
    chain.push(new HostAgentDrafter());
  }
  return chain;
}

export interface DraftOutcome {
  drafter: string | null;
  ok: boolean;
  text: string | null;
  unreachable: string[];
  handoff: boolean;
}

// The walk for one proposal: the first link that answers ends it; every failure to answer is
// "unreachable". Exported and kept: the call through the interface, `d.ask(...)`, is a real await.
export async function draft(text: string, chain: readonly ChainLink[]): Promise<DraftOutcome> {
  const unreachable: string[] = [];
  let outcome: DraftOutcome | null = null;
  for (const d of chain) {
    if (d instanceof HostAgentDrafter) {
      outcome = { drafter: d.label, ok: false, text: null, unreachable, handoff: true };
      break;
    }
    let answer: string;
    try {
      answer = await d.ask(DRAFT_SYSTEM, text);
    } catch (e) {
      log.push(`unreachable ${d.label}: ${(e as Error).message}`);
      unreachable.push(d.label);
      continue;
    }
    const ok = answer.length > 0 && !answer.startsWith('bad');
    outcome = { drafter: d.label, ok, text: ok ? answer : null, unreachable, handoff: false };
    break;
  }
  if (outcome === null) {
    outcome = { drafter: null, ok: false, text: null, unreachable, handoff: false };
  }
  log.push(`draft logged ${outcome.drafter}`);
  return outcome;
}

// The walk for a description tune (as `draft`).
export async function improve(kinds: readonly string[], text: string, chain: readonly ChainLink[]): Promise<DraftOutcome> {
  const user = `${kinds.join('+')} ${text}`;
  const unreachable: string[] = [];
  let outcome: DraftOutcome | null = null;
  for (const d of chain) {
    if (d instanceof HostAgentDrafter) {
      outcome = { drafter: d.label, ok: false, text: null, unreachable, handoff: true };
      break;
    }
    let answer: string;
    try {
      answer = await d.ask(IMPROVE_SYSTEM, user);
    } catch (e) {
      log.push(`unreachable ${d.label}: ${(e as Error).message}`);
      unreachable.push(d.label);
      continue;
    }
    outcome = { drafter: d.label, ok: true, text: answer, unreachable, handoff: false };
    break;
  }
  if (outcome === null) {
    outcome = { drafter: null, ok: false, text: null, unreachable, handoff: false };
  }
  log.push(`improve logged ${outcome.drafter}`);
  return outcome;
}

// Exported and kept with NO Python public name (`public = "none"`): one turn of a second request
// the host serves while the first waits. Only compiled kept code reaches it.
export async function count(name: string, i: number): Promise<number> {
  log.push(`${name} turn ${i}`);
  await null;
  return await pause(i);
}
