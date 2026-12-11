// J103-C1: every accepted async form, each awaited where it is called (SUBSET.md, *Async
// functions*). tests/async_erasure.rs runs `probe()` on Node (the TypeScript, its Promise awaited)
// and on Python (the generated module, called synchronously) and compares what each printed.
import { Svc, fail, log, work } from './lib.js';
import { fetchValue } from './io.js';

export type Sampler = (q: string) => Promise<string>;

interface Asker {
  ask(q: string): Promise<string>;
}

export class EchoAsker {
  async ask(q: string): Promise<string> {
    log.push(`asked ${q}`);
    return `echo ${await work(q.length)}`;
  }
}

async function twice(x: number): Promise<number> {
  return (await work(x)) * 2;
}

async function viaTry(x: number): Promise<string> {
  try {
    const a = await work(x);
    if (x < 0) {
      await fail('negative');
    }
    return `ok ${a}`;
  } catch (e) {
    log.push(`caught ${(e as Error).message}`);
    const b = await work(100);
    return `recovered ${b}`;
  } finally {
    log.push('finally');
    await work(200);
  }
}

async function inLoop(n: number): Promise<number> {
  let total = 0;
  for (let i = 0; i < n; i += 1) {
    total = total + (await work(i));
  }
  let j = 0;
  while ((await work(j)) < 2) {
    j = j + 1;
  }
  return total + j;
}

async function inCondition(x: number): Promise<string> {
  if ((await work(x)) > 2) {
    return 'big';
  }
  return (await work(x + 1)) > 2 ? 'grew' : 'small';
}

async function inTemplate(x: number): Promise<string> {
  return `${await work(x)}-${await fetchValue(x)}`;
}

async function inArguments(x: number): Promise<number> {
  return Math.max(await work(x), await work(x + 5), await fetchValue(x));
}

async function returnAwait(x: number): Promise<number> {
  try {
    return await fail(`return ${x}`);
  } catch (e) {
    log.push(`return-await caught ${(e as Error).message}`);
    return -1;
  }
}

class Runner {
  done: string[] = [];

  async step(x: number): Promise<number> {
    this.done.push(`step ${x}`);
    return await twice(x);
  }

  async run(): Promise<string> {
    const a = await this.step(1);
    const b = await this.step(2);
    return `${a},${b},${this.done.join('/')}`;
  }
}

async function crossModule(): Promise<string> {
  await work(1);
  log.push('after awaited work');
  await new Svc().chat(2);
  log.push('after awaited chat');
  const s = await Svc.make(5);
  return `${await s.chat(3)} ${s.count}`;
}

class Relay {
  send: Sampler;

  constructor(send: Sampler) {
    this.send = send;
  }

  async relay(q: string): Promise<string> {
    log.push(`relay ${q}`);
    return `relayed ${await this.send(q)}`;
  }
}

// J103-CX (review F4): an async member tested against null and for truth, as a binding is.
class Maybe {
  send: Sampler | null;

  constructor(send: Sampler | null) {
    this.send = send;
  }

  async relay(q: string): Promise<string> {
    if (this.send === null || !this.send) {
      return 'no sender';
    }
    return `maybe ${await this.send(q)}`;
  }
}

// J103-CX: a Promise-callable binding read where the subset allows it: tested against null or
// for truth, bound to a binding annotated so, handed to a parameter annotated so.
async function viaParam(s: Sampler, q: string): Promise<string> {
  return `param ${await s(q)}`;
}

export async function askBoth(a: Asker, sample: Sampler | null): Promise<string> {
  if (sample === null || !sample) {
    return 'no sampler';
  }
  const x = await a.ask('q1');
  const y = await sample('q2');
  const z = await new Relay(sample).relay('q3');
  const g: Sampler = sample;
  const w = await g('q4');
  const v = await viaParam(sample, 'q5');
  const t = sample ? 'set' : 'unset';
  const m = `${await new Maybe(sample).relay('q6')}/${await new Maybe(null).relay('q7')}`;
  return `${x}|${y}|${z}|${w}|${v}|${t}|${m}`;
}

export async function probe(): Promise<string> {
  const out: string[] = [];
  out.push(`twice ${await twice(4)}`);
  out.push(await viaTry(3));
  out.push(await viaTry(-1));
  out.push(`loop ${await inLoop(3)}`);
  out.push(await inCondition(1));
  out.push(await inCondition(3));
  out.push(await inTemplate(6));
  out.push(`args ${await inArguments(2)}`);
  out.push(`return-await ${await returnAwait(7)}`);
  out.push(await new Runner().run());
  out.push(await crossModule());
  out.push(`adapter ${await fetchValue(41)}`);
  return `${out.join('\n')}\nlog ${log.join(',')}`;
}

export async function escape(): Promise<string> {
  await work(9);
  await fail('escaping');
  log.push('not reached');
  return 'not reached';
}

export function logLine(): string {
  return log.join(',');
}
