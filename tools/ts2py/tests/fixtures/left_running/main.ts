// J103-UX3 (M4): what a kept call leaves behind when its boundary answers. Each exported function
// is a boundary's caller; `tests/j103_ux3.rs` runs each in its own process on Node and on the
// generated Python (host: `fixtures/host_loop/io.ts`, `adapters.py`).
import { wait } from './io.js';

export const log: string[] = [];

async function leaf(x: number, n: number): Promise<number> {
  log.push(`s${x}`);
  for (let i = 0; i < n; i += 1) {
    await null;
  }
  log.push(`e${x}`);
  if (x < 0) {
    throw new Error(`neg ${x}`);
  }
  return x;
}

async function slow(label: string, ms: number): Promise<string> {
  const v = await wait(label, ms);
  log.push(`woke ${label}`);
  return v;
}

function boom(flag: boolean): number {
  if (flag) {
    throw new Error('sync');
  }
  return 1;
}

// A: the timeout idiom: race a quick call against a timer; the timer is left running.
async function kA(): Promise<string> {
  const r = await Promise.race([leaf(1, 2), wait("timeout", 30)]);
  return `${r}`;
}
async function oA(): Promise<string> {
  return await kA();
}
export async function raceTimeout(): Promise<string> {
  log.splice(0, log.length);
  const r = await oA();
  return `${r} | ${log.join(',')}`;
}

// B: a pending promise const that would FULFIL, left by a throw the caller catches.
async function kB(): Promise<string> {
  const p = leaf(5, 3);
  boom(true);
  const v = await p;
  return `${v}`;
}
async function kB2(): Promise<string> {
  let r = '';
  try {
    r = await kB();
  } catch (e) {
    r = `caught ${(e as Error).message}`;
  }
  await leaf(6, 6);
  return r;
}
async function oB(): Promise<string> {
  return await kB2();
}
export async function pendingFulfils(): Promise<string> {
  log.splice(0, log.length);
  const r = await oB();
  return `${r} | ${log.join(',')}`;
}

// G: a then-chain whose result is a const, rejected, thrown past.
async function kG(flag: boolean): Promise<string> {
  const p = leaf(-7, 0).then((v) => v + 1);
  boom(flag);
  const v = await p;
  return `${v}`;
}
async function kG2(flag: boolean): Promise<string> {
  let r = '';
  try {
    r = await kG(flag);
  } catch (e) {
    r = `caught ${(e as Error).message}`;
  }
  await leaf(11, 3);
  return r;
}
async function oG(flag: boolean): Promise<string> {
  return await kG2(flag);
}
export async function thenHeld(flag: boolean): Promise<string> {
  log.splice(0, log.length);
  const r = await oG(flag);
  return `${r} | ${log.join(',')}`;
}

// H: allSettled with a slow member: nothing left running; and all() that rejects late.
async function kH(): Promise<string> {
  const r = await Promise.allSettled([leaf(-1, 0), slow('h', 5)]);
  return r.map((x) => x.status).join(',');
}
async function oH(): Promise<string> {
  return await kH();
}
export async function settled(): Promise<string> {
  log.splice(0, log.length);
  const r = await oH();
  return `${r} | ${log.join(',')}`;
}


// B2: the pending promise const REJECTS later, before the kept call settles.
async function kC(): Promise<string> {
  const p = leaf(-5, 3);
  boom(true);
  const v = await p;
  return `${v}`;
}
async function kC2(): Promise<string> {
  let r = '';
  try {
    r = await kC();
  } catch (e) {
    r = `caught ${(e as Error).message}`;
  }
  await leaf(6, 6);
  return r;
}
async function oC(): Promise<string> {
  return await kC2();
}
export async function pendingRejects(): Promise<string> {
  log.splice(0, log.length);
  const r = await oC();
  return `${r} | ${log.join(',')}`;
}

// B3: the pending promise const is still running when the kept call settles.
async function kD2(): Promise<string> {
  let r = '';
  try {
    r = await kB();
  } catch (e) {
    r = `caught ${(e as Error).message}`;
  }
  return r;
}
async function oD(): Promise<string> {
  return await kD2();
}
export async function pendingLeft(): Promise<string> {
  log.splice(0, log.length);
  const r = await oD();
  return `${r} | ${log.join(',')}`;
}

// A2: the race's loser is KEPT code (it would log after the caller resumed).
async function kE(): Promise<string> {
  const r = await Promise.race([leaf(1, 2), slow('late', 30)]);
  return `${r}`;
}
async function oE(): Promise<string> {
  return await kE();
}
export async function raceKept(): Promise<string> {
  log.splice(0, log.length);
  const r = await oE();
  return `${r} | ${log.join(',')}`;
}

// A3: the timer has a `.then` on it: generated code would run when it fires.
async function kF(): Promise<string> {
  const t = wait('timeout', 30);
  const r = await Promise.race([
    leaf(1, 2),
    t.then((v) => {
      log.push(`then ${v}`);
      return v;
    }),
  ]);
  return `${r}`;
}
async function oF(): Promise<string> {
  return await kF();
}
export async function raceThen(): Promise<string> {
  log.splice(0, log.length);
  const r = await oF();
  return `${r} | ${log.join(',')}`;
}

// A4: Promise.all rejects early and leaves a timer.
async function kI(): Promise<string> {
  try {
    await Promise.all([leaf(-1, 0), wait('t', 30)]);
  } catch (e) {
    return `caught ${(e as Error).message}`;
  }
  return 'no';
}
async function oI(): Promise<string> {
  return await kI();
}
export async function allTimer(): Promise<string> {
  log.splice(0, log.length);
  const r = await oI();
  return `${r} | ${log.join(',')}`;
}

// A5: the race's loser is kept code that waits on nothing of the host's (it would log `e2`
// after the caller resumed).
async function kJ(): Promise<string> {
  const r = await Promise.race([leaf(1, 2), leaf(2, 50)]);
  return `${r}`;
}
async function oJ(): Promise<string> {
  return await kJ();
}
export async function raceLeaf(): Promise<string> {
  log.splice(0, log.length);
  const r = await oJ();
  return `${r} | ${log.join(',')}`;
}
