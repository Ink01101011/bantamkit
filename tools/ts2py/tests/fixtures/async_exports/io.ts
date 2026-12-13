// J103-UM5: Node's side of the fixture's host (ts2py does not compile this module; the rows point
// Python at `adapters.py`). As J103-UM3's and J103-UM4's host: `onRequest` registers a handler, `createMessage`
// sends a request to the client and settles when the client answers, `serve` dispatches requests
// as an SDK does. `Client` stands for an endpoint client: an adapter class whose `complete` is a
// kept method (an `async def` in Python). `pause` is a kept adapter of one turn.
export interface Req {
  name: string;
  action: string;
  text: string;
  turns: number;
  endpoint: boolean;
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

export class Client {
  readonly model: string;
  constructor(model: string) {
    this.model = model;
  }

  async complete(system: string, user: string): Promise<string> {
    await null;
    if (user === 'boom') {
      throw new Error('endpoint down');
    }
    return `${this.model} says ${user}`;
  }
}

function request(name: string, action: string, text: string, endpoint: boolean): Req {
  return { name, action, text, turns: 0, endpoint };
}

function turns(name: string, n: number): Req {
  return { name, action: '', text: '', turns: n, endpoint: false };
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
    const t = dispatch(host, 'tick', turns('t', 16), fixture);
    const a = dispatch(host, 'status', turns('a', 3), fixture);
    const b = dispatch(host, 'status', turns('b', 2), fixture);
    await a;
    await b;
    await t;
    return;
  }
  if (scenario === 'undeclared' || scenario === 'unknown' || scenario === 'list' || scenario === 'badaction') {
    const name = scenario === 'unknown' ? 'bad' : 'p0';
    const action = scenario === 'list' ? '' : scenario === 'badaction' ? 'drop' : 'approve';
    await dispatch(host, 'propose', request(name, action, 'notes', false), fixture);
    return;
  }
  // The first request waits on its sampling request; a second is served meanwhile; then the
  // client answers the first.
  const action = scenario === 'tune' ? 'tune' : 'approve';
  const text = scenario === 'boom' ? 'boom' : 'notes';
  const endpoint = scenario === 'fallback' || scenario === 'boom';
  const first = dispatch(host, 'propose', request('p1', action, text, endpoint), fixture);
  await host.sent;
  await dispatch(host, 'status', turns('s2', 2), fixture);
  const reply = host.replies.shift()!;
  host.note('host replies');
  if (scenario === 'refused') {
    reply.reject(new Error('client refused'));
  } else {
    const empty = scenario === 'empty' || scenario === 'fallback' || scenario === 'boom';
    reply.resolve(empty ? '' : scenario === 'gate' ? 'bad draft' : 'a skill');
  }
  await first;
}
