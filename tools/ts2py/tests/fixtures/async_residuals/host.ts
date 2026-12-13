// J103-UX (F3, UM2 residual 1 on a host's loop): a host callback whose kept chain races a timer
// against microtask work. Node finishes the work first; on the host's asyncio loop (never changed,
// J103-UX3) the kept step that waited on the timer resumes only once no kept JS job is ready.
import { onRequest, wait } from './hostio.js';
import type { FixtureHost, Req } from './hostio.js';

export const log: string[] = [];

export function note(s: string): void {
  log.push(s);
}

async function spin(n: number): Promise<number> {
  let acc = 0;
  for (let i = 0; i < n; i += 1) {
    acc += i % 7;
    if (i % 1000 === 0) {
      await null;
    }
  }
  log.push('spun');
  return acc;
}

async function timedLeaf(ms: number): Promise<string> {
  const v = await wait(ms);
  log.push('woke');
  return v;
}

async function racer(req: Req): Promise<string> {
  const r = await Promise.race([timedLeaf(1), spin(3000000)]);
  await wait(50);
  return `${req.name} ${r}`;
}

export function buildServer(host: FixtureHost): number {
  onRequest(host, 'race', async (req: Req) => {
    return await racer(req);
  });
  return 1;
}

export function logLine(): string {
  const line = log.join(', ');
  log.splice(0, log.length);
  return line;
}
