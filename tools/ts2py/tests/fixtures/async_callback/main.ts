// J103-UM3: host callbacks (SUBSET.md, *Host callbacks*), on a fixture shaped as a protocol server
// that samples its client while it serves (porting.md names the real sites): a sync exported
// function builds the server, holds an async arrow `sample` that awaits the host's loop-bound
// `createMessage`, and registers async arrows with the host's `onRequest`; the host awaits each on
// its own loop. The prompt handler awaits `render`, which hands `sample` down a kept chain
// (`render` -> `draft`, a renderer and its drafter) to the await that calls it. Rows:
// tests/j103_um3.rs (`onRequest`'s third parameter is an `[[async_callback]]`; `createMessage`
// and `pause` are kept adapters; `render`, `draft`, `status`, `count`, `tick` and `ask` are kept;
// `proposeSync` is a boundary).
import { createMessage, declared, onRequest, pause } from './io.js';

export const log: string[] = [];

export class FixtureError extends Error {}

interface Req {
  name: string;
  text: string;
  turns: number;
}

type Sampler = (system: string, user: string) => Promise<string | null>;

const SYSTEM = 'draft one skill';

// The drafter: it awaits the sampler it was handed.
async function draft(text: string, sampler: Sampler | null): Promise<string> {
  log.push(`draft ${text}`);
  if (sampler === null) {
    return 'no sampling';
  }
  try {
    const answer = await sampler(SYSTEM, text);
    log.push(`drafted ${answer}`);
    if (answer === null) {
      throw new FixtureError('sampling gave no text');
    }
    return answer;
  } catch (e) {
    // A host's cancellation is no error here: Python's `except Exception` lets it pass.
    log.push(`caught ${(e as Error).message}`);
    throw e;
  }
}

// The renderer: the sampler is passed on to a kept callee.
async function render(req: Req, sampler: Sampler | null): Promise<string> {
  log.push(`render ${req.name}`);
  try {
    const text = await draft(req.text, sampler);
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

// A named kept function registered as a callback: a second request the host serves while the
// first waits on sampling.
async function status(req: Req): Promise<string> {
  let n = 0;
  for (let i = 0; i < req.turns; i += 1) {
    n += await count(req.name, i);
  }
  return `status ${n}`;
}

// A third handler, a ticker: one log line per turn, so beside it the log places every other
// effect turn by turn.
async function tick(req: Req): Promise<string> {
  for (let i = 0; i < req.turns; i += 1) {
    log.push(`t${i}`);
    await null;
  }
  return `ticked ${req.turns}`;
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
  onRequest(host, 'status', status);
  onRequest(host, 'tick', tick);
  return log.length;
}

// A kept function only a boundary reaches: the sync API hands it a sampler (in Python a plain
// function, or an `async def`; on Node an async function) and it awaits it.
async function ask(text: string, sampler: Sampler): Promise<string> {
  log.push(`ask ${text}`);
  const answer = await sampler(SYSTEM, text);
  return `asked: ${answer}`;
}

export async function proposeSync(text: string, sampler: Sampler): Promise<string> {
  return await ask(text, sampler);
}

export function note(s: string): void {
  log.push(s);
}

export function logLine(): string {
  const line = log.join(', ');
  log.splice(0, log.length);
  return line;
}
