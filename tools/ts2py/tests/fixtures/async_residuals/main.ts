// J103-UX (F3): the three residuals J103-UM2 documented (SUBSET.md, *Concurrent forms in kept
// functions*), each an accepted program; Python now answers as Node or refuses loudly. Every async
// function but the `outer*` boundaries is kept (rows in tests/j103_ux.rs). `wait` (io.ts) settles
// after a real timer, `readOne` after an I/O event, `fromThread` after a threadpool call.
import { fromThread, readOne, wait } from './io.js';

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

function boom(flag: boolean): number {
  if (flag) {
    throw new Error('sync');
  }
  return 1;
}

// (2) A member a rejected `Promise.all` leaves running past the boundary: Node runs it on after
// the caller resumes; Python refuses.
async function kept(): Promise<string> {
  await Promise.all([leaf(-1, 0), leaf(2, 20)]);
  return 'ok';
}

async function outer(): Promise<string> {
  let r = '';
  try {
    r = await kept();
  } catch (e) {
    r = 'caught';
  }
  log.push(`after ${r}`);
  return r;
}

export async function leftover(): Promise<string> {
  log.splice(0, log.length);
  const r = await outer();
  log.push(`main ${r}`);
  return log.join(',');
}

// (3) A synchronous throw between a promise `const` and the statement that observes it.
async function unobserved(flag: boolean, x: number, n: number): Promise<string> {
  const p = leaf(x, n);
  const k = boom(flag);
  const v = await p;
  return `${v + k}`;
}

async function outer2(flag: boolean, x: number, n: number): Promise<string> {
  let r = '';
  try {
    r = await unobserved(flag, x, n);
  } catch (e) {
    r = `caught ${(e as Error).message}`;
  }
  return r;
}

export async function unobservedRun(flag: boolean, x: number, n: number): Promise<string> {
  log.splice(0, log.length);
  const r = await outer2(flag, x, n);
  return `${r} | ${log.join(',')}`;
}

// The same throw caught inside the kept function itself.
async function inside(): Promise<string> {
  let r = '';
  try {
    const p = leaf(-9, 0);
    boom(true);
    await p;
  } catch (e) {
    r = `caught ${(e as Error).message}`;
  }
  await leaf(3, 2);
  return r;
}

async function outer4(): Promise<string> {
  return await inside();
}

export async function insideRun(): Promise<string> {
  log.splice(0, log.length);
  const r = await outer4();
  return `${r} | ${log.join(',')}`;
}

// (1) A timer that falls due while microtask work still runs: Node finishes the work first.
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
  const v = await wait('t', ms);
  log.push('woke');
  return v;
}

async function racer(): Promise<string> {
  const r = await Promise.race([timedLeaf(1), spin(3000000)]);
  await wait('rest', 50);
  return `${r}`;
}

async function outer3(): Promise<string> {
  return await racer();
}

export async function timerRun(): Promise<string> {
  log.splice(0, log.length);
  const r = await outer3();
  return `${r} | ${log.join(',')}`;
}

// Two timers due together: Node runs the jobs the first one makes before the second.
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

async function outer5(): Promise<string> {
  return await twoTimers();
}

export async function twoTimersRun(): Promise<string> {
  log.splice(0, log.length);
  const r = await outer5();
  return `${r} | ${log.join(',')}`;
}

// An I/O callback and a threadpool answer racing microtask work: Node finishes the work first.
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

// Each leaf is awaited to its end before the next race, so the log does not hang on how long the
// host's own I/O takes (a loopback connection on Node, a socket pair in Python).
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

async function outer6(): Promise<string> {
  return await ioRacer();
}

export async function ioRun(): Promise<string> {
  log.splice(0, log.length);
  const r = await outer6();
  return `${r} | ${log.join(',')}`;
}
