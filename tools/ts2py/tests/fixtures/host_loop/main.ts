// J103-UX3 (B1): kept work on a HOST's own event loop (a host callback the host awaits there).
// Every async function here is kept (rows in tests/j103_ux3.rs); each scenario is a handler the
// host serves. `wait` (io.ts) settles after a real timer, `waitFail` rejects after one, `readOne`
// settles after an I/O event, `fromThread` after a threadpool call, `pause` after one turn (it
// waits on nothing). Node runs every microtask before the macrotask that delivers a timer or an
// I/O completion; Python's host loop is left as it is, and the kept step that waited on the host
// resumes only once no kept job is ready.
import { fromThread, onRequest, pause, readOne, wait, waitFail } from './io.js';
import type { FixtureHost, Req } from './io.js';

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

// A timer that falls due while microtask work still runs.
async function timedLeaf(ms: number): Promise<string> {
  const v = await wait('t', ms);
  log.push('woke');
  return v;
}

async function racer(): Promise<string> {
  const r = await Promise.race([timedLeaf(1), spin(3000000)]);
  await wait('rest', 50);
  return `${r}`;
}

// The host's promise itself a member of the race.
async function direct(): Promise<string> {
  const r = await Promise.race([wait('t', 1), spin(3000000)]);
  await wait('rest', 50);
  return `${r}`;
}

// Two timers due together: the jobs the first one makes run before the second is observed.
async function timedLog(label: string): Promise<string> {
  await wait(label, 5);
  log.push(`woke ${label}`);
  await null;
  log.push(`after ${label}`);
  await null;
  log.push(`then ${label}`);
  return label;
}

async function twoTimers(): Promise<string> {
  const r = await Promise.all([timedLog('a'), timedLog('b'), spin(20000)]);
  return r.join(',');
}

// One host completion with two reactions: both run before the jobs either makes.
async function same(): Promise<string> {
  const p = wait('p', 5);
  const a = p.then((v) => {
    log.push(`a ${v}`);
    return 'a';
  });
  const b = p.then((v) => {
    log.push(`b ${v}`);
    return 'b';
  });
  const r = await Promise.all([a, b, spin(20000)]);
  return r.join(',');
}

// A host promise that rejects while microtask work still runs.
async function failLeaf(): Promise<string> {
  let r = '';
  try {
    await waitFail(1);
    r = 'no';
  } catch (e) {
    r = `caught ${(e as Error).message}`;
    log.push(r);
  }
  return r;
}

async function failing(): Promise<string> {
  const r = await Promise.all([failLeaf(), spin(3000000)]);
  return `${r[0]}`;
}

// An I/O callback and a threadpool answer racing microtask work.
async function readLeaf(): Promise<string> {
  const v = await readOne();
  log.push('read');
  return v;
}

async function threadLeaf(): Promise<string> {
  const v = await fromThread();
  log.push('thread');
  return v;
}

async function ioRacer(): Promise<string> {
  const rp = readLeaf();
  const r = await Promise.race([rp, spin(3000000)]);
  await rp;
  const tp = threadLeaf();
  const t = await Promise.race([tp, spin(3000000)]);
  await tp;
  await wait('rest', 50);
  return `${r} ${t}`;
}

// A host function that waits on nothing (one turn) beside a ticker: its completion is a job.
async function ticker(n: number): Promise<string> {
  for (let i = 0; i < n; i += 1) {
    await null;
    log.push(`t${i}`);
  }
  return 'ticked';
}

async function stepper(n: number): Promise<string> {
  for (let i = 0; i < n; i += 1) {
    await pause(i);
    log.push(`p${i}`);
  }
  return 'stepped';
}

async function turns(): Promise<string> {
  const r = await Promise.all([ticker(8), stepper(3)]);
  return r.join(',');
}

// A kept function that waits on kept promises, beside a ticker: its completion is a JS job (the
// step that awaits it runs among the ticks), not a host completion (which would wait for the
// ticker's last job). The generated module names itself to the runtime for this.
async function waiter(): Promise<string> {
  await Promise.all([ticker(2), ticker(1)]);
  return 'w';
}

async function getter(): Promise<string> {
  const w = await waiter();
  log.push(`got ${w}`);
  return w;
}

async function nested(): Promise<string> {
  const r = await Promise.all([getter(), ticker(8)]);
  return r.join(',');
}

export function buildServer(host: FixtureHost): number {
  onRequest(host, 'race', async (req: Req) => {
    return `${req.name} ${await racer()}`;
  });
  onRequest(host, 'direct', async (req: Req) => {
    return `${req.name} ${await direct()}`;
  });
  onRequest(host, 'twoTimers', async (req: Req) => {
    return `${req.name} ${await twoTimers()}`;
  });
  onRequest(host, 'same', async (req: Req) => {
    return `${req.name} ${await same()}`;
  });
  onRequest(host, 'failing', async (req: Req) => {
    return `${req.name} ${await failing()}`;
  });
  onRequest(host, 'io', async (req: Req) => {
    return `${req.name} ${await ioRacer()}`;
  });
  onRequest(host, 'turns', async (req: Req) => {
    return `${req.name} ${await turns()}`;
  });
  onRequest(host, 'nested', async (req: Req) => {
    return `${req.name} ${await nested()}`;
  });
  return 7;
}

export function logLine(): string {
  const line = log.join(', ');
  log.splice(0, log.length);
  return line;
}
