// J103-UM2: the concurrent forms of a kept function (SUBSET.md, *Kept async functions and
// boundaries*). Every async function here but `run` is kept (`[[async_kept]]` rows in
// tests/j103_um2.rs), and each runs work at once or shares a task with one that does, so every
// `await` is a real one. `run` is the boundary. Each scenario runs beside `tick`, which logs one
// line per microtask turn: a turn Python took that Node did not (or the other way) moves a `t<n>`
// line, so the log compares the order of every effect turn by turn, not only the values.
import { src, wait } from './io.js';

export const log: string[] = [];

export class FixtureError extends Error {}

function why(e: unknown): string {
  return `${(e as Error).message} ${e instanceof FixtureError}`;
}

// Logs `s<x>`, takes `n` turns, logs `e<x>`; rejects for a negative `x` (with no turn: at once).
async function leaf(x: number, n: number): Promise<number> {
  log.push(`s${x}`);
  for (let i = 0; i < n; i += 1) {
    await null;
  }
  log.push(`e${x}`);
  if (x < 0) {
    throw new FixtureError(`neg ${x}`);
  }
  return x * 2;
}

async function tick(n: number): Promise<number> {
  for (let i = 0; i < n; i += 1) {
    log.push(`t${i}`);
    await null;
  }
  return n;
}

// An async call runs up to its first `await` where it is made.
async function eager(): Promise<string> {
  const p1 = leaf(1, 2);
  const p2 = leaf(2, 0);
  const p3 = leaf(-5, 0);
  log.push('after-calls');
  const all = await Promise.allSettled([p1, p2, p3]);
  return all.map((r) => r.status).join(' ');
}

async function allOk(): Promise<string> {
  const v = await Promise.all([leaf(1, 3), leaf(2, 1), 5, leaf(3, 0)]);
  const empty = await Promise.all([]);
  const mapped = await Promise.all([4, 5].map((x) => leaf(x, 1)));
  return `${v.join(',')} ${empty.length} ${mapped.join(',')}`;
}

// The first rejection IN TIME wins; the others run on, and a later rejection is not reported.
async function allFails(): Promise<string> {
  let out = '';
  try {
    await Promise.all([leaf(-1, 3), leaf(2, 1), leaf(-3, 1), leaf(4, 5)]);
    out = 'not reached';
  } catch (e) {
    out = `caught ${why(e)}`;
  }
  log.push('after-catch');
  await leaf(9, 8);
  return out;
}

async function settled(): Promise<string> {
  const r = await Promise.allSettled([leaf(1, 1), leaf(-2, 2), 3, leaf(-4, 0)]);
  const parts: string[] = [];
  for (const x of r) {
    if (x.status === 'fulfilled') {
      parts.push(`ok ${x.value}`);
    } else {
      parts.push(`no ${why(x.reason)}`);
    }
  }
  return parts.join('; ');
}

async function race(): Promise<string> {
  const a = await Promise.race([leaf(1, 2), 5, leaf(-2, 0)]);
  let b = '';
  try {
    await Promise.race([leaf(3, 3), leaf(-4, 1)]);
    b = 'not reached';
  } catch (e) {
    b = why(e);
  }
  const c = await Promise.race([leaf(5, 2), leaf(6, 1)]);
  await leaf(9, 6);
  return `${a} | ${b} | ${c}`;
}

async function chains(): Promise<string> {
  const v = await leaf(1, 1)
    .then((x) => {
      log.push(`then ${x}`);
      return x + 1;
    })
    .then(async (x) => {
      log.push(`async then ${x}`);
      await null;
      return x * 10;
    })
    .finally(() => {
      log.push('finally');
    });
  const w = await leaf(-1, 1)
    .then(
      (x) => x,
      (e) => {
        log.push(`rejected ${why(e)}`);
        return 7;
      },
    )
    .catch(() => 0);
  let t = '';
  try {
    await leaf(2, 0)
      .then((x) => {
        throw new FixtureError(`in handler ${x}`);
      })
      .finally(async () => {
        log.push('async finally');
        await null;
      });
    t = 'not reached';
  } catch (e) {
    t = why(e);
  }
  const u = await leaf(3, 0).then(() => leaf(5, 1));
  // A handler's answer that is a promise already settled is adopted a job later (Node's
  // NewPromiseResolveThenableJob), an async handler's answer too.
  const u2 = await leaf(4, 0).then(() => leaf(6, 0));
  const u3 = await leaf(7, 0).then(async (x) => x + 1);
  const z = await leaf(-6, 0).catch((e) => `caught ${why(e)}`);
  const held = leaf(8, 2).then((x) => x + 1);
  log.push('held');
  const h = await held;
  return `${v} ${w} ${t} ${u} ${u2} ${u3} ${z} ${h}`;
}

async function arrows(): Promise<string> {
  const twice = async (x: number): Promise<number> => {
    log.push(`twice ${x}`);
    await null;
    return x * 2;
  };
  const a = await twice(1);
  const p = twice(2);
  log.push('held');
  const b = await p;
  const all = await Promise.all(
    [3, 4].map(async (x) => {
      log.push(`map ${x}`);
      const y = await leaf(x, x - 2);
      return y + (await twice(x));
    }),
  );
  let c = '';
  try {
    await Promise.all(
      [1, -2].map(async (x) => {
        await null;
        return await leaf(x, 1);
      }),
    );
  } catch (e) {
    c = why(e);
  }
  return `${a} ${b} ${all.join(',')} ${c}`;
}

async function forAwaits(): Promise<string> {
  for await (const v of [leaf(1, 2), 7, leaf(2, 0)]) {
    log.push(`a ${v}`);
  }
  log.push('a end');
  for await (const v of [leaf(3, 1), leaf(4, 3)]) {
    log.push(`b ${v}`);
    break;
  }
  log.push('b end');
  let c = '';
  try {
    for await (const v of [leaf(5, 0), leaf(-6, 1), leaf(7, 0)]) {
      log.push(`c ${v}`);
    }
  } catch (e) {
    c = why(e);
  }
  let d = '';
  try {
    for await (const v of [1, 2]) {
      log.push(`d ${v}`);
      throw new FixtureError('body');
    }
  } catch (e) {
    d = why(e);
  }
  await leaf(9, 4);
  return `${c} | ${d}`;
}

async function iterables(): Promise<string> {
  for await (const v of src(2, -1, (s) => log.push(s))) {
    log.push(`ga ${v}`);
  }
  log.push('ga end');
  for await (const v of src(3, -1, (s) => log.push(s))) {
    log.push(`gb ${v}`);
    if (v === 2) {
      break;
    }
  }
  log.push('gb end');
  let c = '';
  try {
    for await (const v of src(3, 1, (s) => log.push(s))) {
      log.push(`gc ${v}`);
    }
  } catch (e) {
    c = why(e);
  }
  let d = '';
  try {
    for await (const v of src(3, -1, (s) => log.push(s))) {
      log.push(`gd ${v}`);
      await null;
      throw new FixtureError('body');
    }
  } catch (e) {
    d = why(e);
  }
  return `${c} | ${d}`;
}

// What JS cannot iterate: V8's TypeError, its message naming the call.
function bad(k: number): AsyncIterable<number> {
  if (k === 0) {
    return 5 as unknown as AsyncIterable<number>;
  }
  if (k === 1) {
    return null as unknown as AsyncIterable<number>;
  }
  if (k === 3) {
    return 'ab' as unknown as AsyncIterable<number>;
  }
  return {} as unknown as AsyncIterable<number>;
}

async function notIterable(): Promise<string> {
  const out: string[] = [];
  for (const k of [0, 1, 2]) {
    try {
      for await (const v of bad(k)) {
        log.push(`bad ${v}`);
      }
    } catch (e) {
      out.push(`${(e as Error).message} ${e instanceof TypeError}`);
    }
    await null;
  }
  return out.join(' / ');
}

// Python-only (checks.py): JS iterates a string synchronously; the subset does not.
async function syncIterable(): Promise<string> {
  const out: string[] = [];
  for await (const v of bad(3)) {
    out.push(`${v}`);
  }
  return out.join(',');
}

// Real timers, 30 ms apart or more: Node runs every microtask before any timer, asyncio has no
// such split (a timer that is due runs between two loop turns), so a timer due while microtasks
// still run would wake earlier in Python. The margins keep every timer here later than the work.
async function timed(label: string, ms: number): Promise<string> {
  const v = await wait(label, ms);
  log.push(`woke ${v}`);
  return v;
}

async function timers(): Promise<string> {
  const v = await Promise.all([timed('slow', 150), leaf(1, 2), timed('fast', 30)]);
  const r = await Promise.race([timed('late', 150), timed('soon', 30)]);
  await wait('rest', 250);
  return `${v.join(',')} ${r}`;
}

// Python-only (checks.py): a member a rejected `Promise.all` leaves running past the scenario,
// and members that wait until they are cancelled.
async function leftover(): Promise<string> {
  try {
    await Promise.all([leaf(-1, 0), leaf(2, 20)]);
  } catch (e) {
    log.push(`left ${why(e)}`);
  }
  return 'returned';
}

async function hangs(): Promise<string> {
  const v = await Promise.all([wait('a', -1), leaf(1, 1), wait('b', -1)]);
  return v.join(',');
}

async function scenario(name: string): Promise<string> {
  if (name === 'leftover') {
    return await leftover();
  }
  if (name === 'hang') {
    return await hangs();
  }
  if (name === 'eager') {
    return await eager();
  }
  if (name === 'allOk') {
    return await allOk();
  }
  if (name === 'allFails') {
    return await allFails();
  }
  if (name === 'settled') {
    return await settled();
  }
  if (name === 'race') {
    return await race();
  }
  if (name === 'chains') {
    return await chains();
  }
  if (name === 'arrows') {
    return await arrows();
  }
  if (name === 'forAwaits') {
    return await forAwaits();
  }
  if (name === 'iterables') {
    return await iterables();
  }
  if (name === 'syncIterable') {
    return await syncIterable();
  }
  if (name === 'notIterable') {
    return await notIterable();
  }
  return await timers();
}

async function ticked(name: string, turns: number): Promise<string> {
  const both = await Promise.all([tick(turns), scenario(name)]);
  return `${both[1]}`;
}

export async function run(name: string, turns: number): Promise<string> {
  return await ticked(name, turns);
}

export function logLine(): string {
  const line = log.join(',');
  log.splice(0, log.length);
  return line;
}
