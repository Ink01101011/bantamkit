// J103-UX3 (B1): Node's side of a minimal host for `main.ts` (ts2py does not compile this module;
// the rows point Python at `adapters.py`). `onRequest` registers a handler, `serve` calls it where
// the request arrives and awaits it. `wait` settles after a real timer, `waitFail` rejects after
// one, `readOne` settles after a loopback socket's far end writes a byte (an I/O callback),
// `fromThread` after a threadpool call (`fs.stat`), `pause` after one turn.
import fs from 'node:fs';
import net from 'node:net';

export interface Req {
  name: string;
}

type Handler = (req: Req) => Promise<string>;

export interface FixtureHost {
  note: (s: string) => unknown;
  handlers: Map<string, Handler>;
}

export function makeHost(note: (s: string) => unknown): FixtureHost {
  return { note, handlers: new Map() };
}

export function onRequest(host: FixtureHost, name: string, handler: Handler): void {
  host.handlers.set(name, handler);
}

export async function wait(label: string, ms: number): Promise<string> {
  await new Promise((resolve) => setTimeout(resolve, ms));
  return label;
}

export async function waitFail(ms: number): Promise<string> {
  await new Promise((resolve) => setTimeout(resolve, ms));
  throw new Error('host failed');
}

export async function pause(i: number): Promise<number> {
  await null;
  return i;
}

export async function readOne(): Promise<string> {
  return await new Promise((resolve) => {
    const server = net.createServer((c) => {
      c.end('x');
      server.close();
    });
    server.listen(0, '127.0.0.1', () => {
      const s = net.connect((server.address() as net.AddressInfo).port, '127.0.0.1');
      s.once('data', (d) => {
        s.destroy();
        resolve(d.toString());
      });
    });
  });
}

export async function fromThread(): Promise<string> {
  await fs.promises.stat('.');
  return 'f';
}

export async function serve(host: FixtureHost, name: string): Promise<void> {
  host.note(`host request ${name}`);
  const v = await host.handlers.get(name)!({ name });
  host.note(`host answer ${name}: ${v}`);
}
