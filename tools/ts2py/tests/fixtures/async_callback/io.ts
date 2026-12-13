// J103-UM3: Node's side of the fixture's host (ts2py does not compile this module; the rows point
// Python at `adapters.py`). It plays the MCP SDK's part: `onRequest` registers a handler (the
// `setRequestHandler` shape), `createMessage` sends a request to the client and settles when the
// client answers (the `server.createMessage` shape: it needs this host and its loop), and `serve`
// dispatches requests as the SDK does, starting a handler where the request arrives and serving
// the next one while an earlier handler waits. `pause` is a kept adapter of one turn.
export interface Req {
  name: string;
  text: string;
  turns: number;
}

type Handler = (req: Req) => Promise<string>;

interface Reply {
  resolve: (v: string) => void;
  reject: (e: unknown) => void;
}

export interface FixtureHost {
  sampling: boolean;
  note: (s: string) => unknown;
  handlers: Map<string, Handler>;
  replies: Reply[];
  sent: Promise<void>;
  wake: () => void;
}

export function makeHost(sampling: boolean, note: (s: string) => unknown): FixtureHost {
  const host = { sampling, note, handlers: new Map(), replies: [], wake: () => {} } as unknown as FixtureHost;
  host.sent = new Promise((resolve) => {
    host.wake = resolve;
  });
  return host;
}

export function onRequest(host: FixtureHost, name: string, handler: Handler): void {
  host.note(`registered ${name}`);
  host.handlers.set(name, handler);
}

export function declared(host: FixtureHost): boolean {
  return host.sampling;
}

export async function createMessage(host: FixtureHost, system: string, user: string): Promise<string> {
  host.note(`createMessage ${system} | ${user}`);
  const answer = new Promise<string>((resolve, reject) => {
    host.replies.push({ resolve, reject });
  });
  host.wake();
  return await answer;
}

export async function pause(i: number): Promise<number> {
  await null;
  return i;
}

async function dispatch(host: FixtureHost, handler: string, req: Req, fixture: unknown): Promise<void> {
  host.note(`host request ${req.name}`);
  try {
    const v = await host.handlers.get(handler)!(req);
    host.note(`host answer ${req.name}: ${v}`);
  } catch (e) {
    const ours = e instanceof (fixture as new () => Error);
    host.note(`host error ${req.name}: ${(e as Error).message} ${ours}`);
  }
}

export async function serve(host: FixtureHost, scenario: string, fixture: unknown): Promise<void> {
  if (scenario === 'interleave') {
    const t = dispatch(host, 'tick', { name: 't', text: '', turns: 16 }, fixture);
    const a = dispatch(host, 'status', { name: 'a', text: '', turns: 3 }, fixture);
    const b = dispatch(host, 'status', { name: 'b', text: '', turns: 2 }, fixture);
    await a;
    await b;
    await t;
    return;
  }
  if (scenario === 'undeclared' || scenario === 'unknown') {
    const name = scenario === 'unknown' ? 'bad' : 'p0';
    await dispatch(host, 'propose', { name, text: 'notes', turns: 0 }, fixture);
    return;
  }
  // `sampling`, `empty`, `refused`: the second request is served while the first waits on its
  // sampling request; then the client answers the first.
  const first = dispatch(host, 'propose', { name: 'p1', text: 'notes', turns: 0 }, fixture);
  await host.sent;
  await dispatch(host, 'status', { name: 's2', text: '', turns: 2 }, fixture);
  const reply = host.replies.shift()!;
  host.note('host replies');
  if (scenario === 'refused') {
    reply.reject(new Error('client refused'));
  } else {
    reply.resolve(scenario === 'empty' ? '' : 'a skill');
  }
  await first;
}
