// J103-UX (F3): Node's side of a minimal host for `host.ts` (ts2py does not compile this module;
// the rows point Python at `hostadapters.py`). `onRequest` registers a handler, `serve` calls it
// where the request arrives and awaits it, `wait` settles after a real timer.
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

export async function wait(ms: number): Promise<string> {
  await new Promise((resolve) => setTimeout(resolve, ms));
  return 't';
}

export async function serve(host: FixtureHost, name: string): Promise<void> {
  host.note(`host request ${name}`);
  const v = await host.handlers.get(name)!({ name });
  host.note(`host answer ${name}: ${v}`);
}
