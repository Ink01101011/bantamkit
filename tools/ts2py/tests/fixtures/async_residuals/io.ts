// J103-UX (F3): Node's side of `main.ts`'s adapters (ts2py does not compile this module; the rows
// point Python at `adapters.py`). `wait` settles after a real timer; `readOne` after a loopback
// socket's far end writes a byte (an I/O callback); `fromThread` after a threadpool call (`fs.stat`).
import fs from 'node:fs';
import net from 'node:net';

export async function wait(label: string, ms: number): Promise<string> {
  await new Promise((resolve) => setTimeout(resolve, ms));
  return label;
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
