// J103-C1: the imported half of the async-erasure probe (tests/async_erasure.rs). Its async
// functions and methods are awaited by `main.ts`, across the module boundary.
export const log: string[] = [];

export async function work(x: number): Promise<number> {
  log.push(`work start ${x}`);
  await tick();
  log.push(`work end ${x}`);
  return x;
}

async function tick(): Promise<void> {
  log.push('tick');
}

export async function fail(why: string): Promise<number> {
  log.push(`fail ${why}`);
  await tick();
  throw new Error(`failed: ${why}`);
}

export class Svc {
  count = 0;

  async chat(x: number): Promise<number> {
    log.push(`chat ${x}`);
    const n = await this.bump();
    log.push(`chat end ${x} ${n}`);
    return x * 10;
  }

  async bump(): Promise<number> {
    await tick();
    this.count = this.count + 1;
    return this.count;
  }

  static async make(start: number): Promise<Svc> {
    const s = new Svc();
    s.count = await work(start);
    return s;
  }
}
