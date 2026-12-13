// J103-UM4: kept methods, calls through an interface and a sampler held through a constructor
// (SUBSET.md, *Kept methods*), on a fixture shaped like the MCP prompt-sampling chain below
// `draft` (porting.md, *J103-UM4*, names the real sites): a registration adapter -> a host
// callback -> a kept renderer that hands the sampler to `new SamplingLink(sampler)` -> the walk's
// call through the interface, `d.askNow(...)` -> the kept method awaiting the held sampler on the
// host's loop. Rows: tests/j103_um4.rs (`SamplingLink.askNow`, `EndpointLink.askNow`,
// `LoudProbe.level` and `Counter.spin` are kept methods, `Client.complete` an adapter class's kept
// method; `SamplingDrafter.ask` and `Counter.run` are boundary methods).
import { Client, createMessage, declared, onRequest, pause } from './io.js';

export const log: string[] = [];

export class FixtureError extends Error {}

export class Unreachable extends Error {}

interface Req {
  name: string;
  text: string;
  turns: number;
  endpoint: boolean;
}

type Sampler = (system: string, user: string) => Promise<string | null>;

const SYSTEM = 'draft one skill';

// What a link of the walk answers: the walk calls `askNow` through this interface.
interface Asker {
  readonly label: string;
  askNow(system: string, user: string): Promise<string>;
}

// A sampling link: its constructor is handed the sampler, its kept method awaits it.
class SamplingLink implements Asker {
  readonly label: string = 'sampling';
  readonly sampler: Sampler | null;
  constructor(sampler: Sampler | null) {
    this.sampler = sampler;
  }

  async askNow(system: string, user: string): Promise<string> {
    log.push(`sampling ask ${user}`);
    if (this.sampler === null) {
      throw new Unreachable('the client did not declare sampling');
    }
    const answer = await this.sampler(system, user);
    if (answer === null) {
      throw new Unreachable('sampling gave no text');
    }
    return answer;
  }
}

// An endpoint link: its kept method awaits an adapter class's kept method.
class EndpointLink implements Asker {
  readonly label: string;
  readonly client: Client;
  constructor(model: string) {
    this.label = `endpoint ${model}`;
    this.client = new Client(model);
  }

  async askNow(system: string, user: string): Promise<string> {
    log.push(`endpoint ask ${user}`);
    const answer = await this.client.complete(system, user);
    if (answer === '') {
      throw new Unreachable('the endpoint gave no text');
    }
    return answer;
  }
}

// Never answers: it ends the walk with a handoff.
class HostLink {
  readonly label: string = 'host agent';
}

type Link = Asker | HostLink;

// The walk: the first link that answers ends it.
async function draft(text: string, chain: Link[]): Promise<string> {
  const unreachable: string[] = [];
  for (const d of chain) {
    if (d instanceof HostLink) {
      log.push(`handoff after [${unreachable.join(', ')}]`);
      return 'handed off';
    }
    try {
      const answer = await d.askNow(SYSTEM, text);
      log.push(`drafted by ${d.label}`);
      return `${d.label}: ${answer}`;
    } catch (e) {
      if (!(e instanceof Unreachable)) {
        throw e;
      }
      log.push(`unreachable ${d.label}: ${(e as Error).message}`);
      unreachable.push(d.label);
    }
  }
  return 'nothing answered';
}

// The renderer: builds the walk's chain in a kept body, handing the sampler to a constructor.
async function render(req: Req, sampler: Sampler | null): Promise<string> {
  log.push(`render ${req.name}`);
  const chain: Link[] = [];
  if (sampler !== null) {
    chain.push(new SamplingLink(sampler));
  }
  if (req.endpoint) {
    chain.push(new EndpointLink('m1'));
  }
  chain.push(new HostLink());
  try {
    const text = await draft(req.text, chain);
    return `proposed: ${text}`;
  } finally {
    log.push(`render end ${req.name}`);
  }
}

async function count(name: string, i: number): Promise<number> {
  log.push(`${name} turn ${i}`);
  await null;
  return await pause(i);
}

// A second request the host serves while the first waits on its sampling request.
async function status(req: Req): Promise<string> {
  let n = 0;
  for (let i = 0; i < req.turns; i += 1) {
    n += await count(req.name, i);
  }
  return `status ${n}`;
}

// A ticker: one log line per turn, so beside it the log places every other effect turn by turn.
async function tick(req: Req): Promise<string> {
  for (let i = 0; i < req.turns; i += 1) {
    log.push(`t${i}`);
    await null;
  }
  return `ticked ${req.turns}`;
}

// An override whose base is erased: `Probe.level` answers at once, `LoudProbe.level` is kept (a
// `private` member makes `LoudProbe` nominal, so a receiver declared `LoudProbe` is one).
class Probe extends Error {
  async level(): Promise<number> {
    return 1;
  }
}

class LoudProbe extends Probe {
  private readonly tag: string = 'loud';
  async level(): Promise<number> {
    log.push(`${this.tag} level ${this.message}`);
    await pause(0);
    return 2;
  }
}

async function probe(req: Req): Promise<string> {
  const p = new LoudProbe(req.text);
  const level = await p.level();
  return `level ${level} ${p instanceof Probe} ${p instanceof Error}`;
}

// Sync, exported, erased: what Python's sync callers see is unchanged.
export function buildServer(host: unknown): number {
  const sample = async (system: string, user: string): Promise<string | null> => {
    log.push(`sample ${user}`);
    const result = await createMessage(host, system, user);
    return result === '' ? null : result;
  };
  onRequest(host, 'propose', async (req: Req) => {
    if (req.name === 'bad') {
      throw new FixtureError(`unknown prompt ${req.name}`);
    }
    const text = await render(req, declared(host) ? sample : null);
    log.push(`handler done ${req.name}`);
    return text;
  });
  // A host callback that hands the sampler to the constructor itself and calls the kept method.
  onRequest(host, 'direct', async (req: Req) => {
    const link = new SamplingLink(declared(host) ? sample : null);
    return await link.askNow(SYSTEM, req.text);
  });
  onRequest(host, 'status', status);
  onRequest(host, 'tick', tick);
  onRequest(host, 'probe', probe);
  return log.length;
}

// The exported shape of a drafter: the public method is a boundary (a sync `def` in Python) that
// hands its sampler to a link and awaits the link's kept method.
export class SamplingDrafter {
  readonly label: string = 'sampling';
  readonly send: Sampler | null;
  constructor(send: Sampler | null) {
    this.send = send;
  }

  async ask(system: string, user: string): Promise<string> {
    return await new SamplingLink(this.send).askNow(system, user);
  }
}

// The other exported shape: a private kept method (`_js_kept_spin` in Python) and the public
// boundary method that awaits it.
export class Counter {
  readonly name: string;
  constructor(name: string) {
    this.name = name;
  }

  async run(turns: number): Promise<number> {
    return await this.spin(turns);
  }

  private async spin(turns: number): Promise<number> {
    let n = 0;
    for (let i = 0; i < turns; i += 1) {
      log.push(`${this.name} spin ${i}`);
      n += await pause(i);
    }
    return n;
  }
}

export function note(s: string): void {
  log.push(s);
}

export function logLine(): string {
  const line = log.join(', ');
  log.splice(0, log.length);
  return line;
}
