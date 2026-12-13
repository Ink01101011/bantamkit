// J103-UM1: the mixed sync/async mode (SUBSET.md, *Async functions*). `leaf`, `middle`, `outer`,
// `stepDown` and `waitLong` are kept (`[[async_kept]]` rows in tests/async_mixed.rs): Python
// `async def`, their `await` of a kept function kept. `erased` is erased (R1). `run`, `runFails`,
// `escape`, `nested`, `countdown` and `hold` are boundaries (`[[async_boundary]]`): erased, each
// `await` of a kept function there is `_js_run_sync(...)`. Node awaits the same calls; the Rust
// test compares what both printed: values, the order of every effect, errors that cross.
import { failSoon, hang, pause } from './io.js';

export const log: string[] = [];

export class FixtureError extends Error {}

async function leaf(x: number): Promise<number> {
  log.push(`leaf start ${x}`);
  const label = await pause(`p${x}`);
  log.push(`leaf end ${x} ${label}`);
  if (x < 0) {
    throw new FixtureError(`negative ${x}`);
  }
  return x * 2;
}

async function erased(x: number): Promise<number> {
  log.push(`erased ${x}`);
  return x + 100;
}

async function middle(x: number): Promise<number> {
  log.push(`middle ${x}`);
  let total = 0;
  for (let i = 0; i < 2; i += 1) {
    total = total + (await leaf(x + i));
  }
  try {
    total = total + (await leaf(x * 10));
    if (x === 3) {
      await failSoon('three');
    }
  } catch (e) {
    log.push(`middle caught ${(e as Error).message}`);
  } finally {
    log.push('middle finally');
  }
  const big = (await leaf(1)) > 1 ? `big ${await leaf(2)}` : 'small';
  log.push(`middle ${big} ${Math.max(await leaf(3), await erased(x))}`);
  return total + (await erased(x));
}

export async function run(x: number): Promise<string> {
  log.push(`run ${x}`);
  const v = await middle(x);
  log.push(`run end ${v}`);
  return `run ${v}`;
}

export async function runFails(): Promise<string> {
  try {
    await leaf(-1);
    return 'not reached';
  } catch (e) {
    return `caught ${(e as Error).message} ${e instanceof FixtureError}`;
  }
}

export async function escape(): Promise<string> {
  log.push('escape');
  return `${await leaf(-5)}`;
}

async function outer(x: number): Promise<string> {
  log.push('outer');
  const a = await pause('outer');
  const b = await run(x);
  return `${a}/${b}`;
}

export async function nested(x: number): Promise<string> {
  return await outer(x);
}

async function stepDown(n: number): Promise<number> {
  await pause(`down ${n}`);
  log.push(`down ${n}`);
  return n + (await countdown(n - 1));
}

export async function countdown(n: number): Promise<number> {
  if (n <= 0) {
    return 0;
  }
  return await stepDown(n);
}

async function waitLong(label: string): Promise<string> {
  return await hang(label);
}

export async function hold(label: string): Promise<string> {
  return await waitLong(label);
}

export function logLine(): string {
  const line = log.join(',');
  log.splice(0, log.length);
  return line;
}
