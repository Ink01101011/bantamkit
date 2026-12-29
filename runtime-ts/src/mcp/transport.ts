/**
 * The stdio transport, with the two things the SDK's own one cannot give this port.
 *
 * 1. THE RAW ARGUMENT BYTES. `StdioServerTransport` hands the server `JSON.parse(line)`, and
 *    N6 measured what that costs: a `5.0` that has been through `JSON.parse` is
 *    indistinguishable from `5`, so an accounting field arrives as an integer and the
 *    `.log.jsonl` line Python writes as `5.0` gets written as `5`. Nothing errors. The file
 *    just stops being diffable, silently, from the first successful clock-out.
 *
 *    The SDK exposes no hook for this — `ReadBuffer.readMessage` parses inside the buffer and
 *    the buffer is private — so the buffering is done here instead. It is thirty lines
 *    (`indexOf('\n')`, strip a trailing `\r`) and it keeps the LINE next to the parsed
 *    message, keyed PER MESSAGE (see 3). A handler then re-reads its own arguments with
 *    `pyjson.parseJson`, which tags `5.0` as a float and keeps an integer past 2^53 exact.
 *
 * 2. THE OUTGOING NUMBER LITERALS AND THE ENVELOPE ORDER. `serializeMessage` is
 *    `JSON.stringify(message) + '\n'`, which un-does the work above on the way out: the same
 *    `5.0` in a `structuredContent` leaves as `5`. So a tool handler registers the EXACT text
 *    of its result here, keyed per message, and `send` splices it in. Everything else still
 *    goes through `JSON.stringify`, which is byte-for-byte what pydantic-core writes for
 *    strings, bools, nulls and safe integers.
 *
 *    While the envelope is being built by hand anyway, its keys are written in the reference's
 *    order (`jsonrpc`, `id`, `result`) rather than the SDK's (`result`, `jsonrpc`, `id`). Key
 *    order is not observable to a conforming client, but it costs nothing here and it removes
 *    a difference from the list rather than adding a ruling to it.
 *
 * 3. ONE ENTRY PER MESSAGE, NOT PER ID (#146, #148). The side table used to be keyed by the
 *    client's id, so two requests in flight under ONE id (JSON-RPC forbids it; a client can
 *    still do it) shared one slot: the second line overwrote the first and both answers were
 *    computed from the second request's arguments. And the SDK's schema refuses an integer id
 *    past 2^53 (`JSON.parse` has already rounded it), so such a request got no answer at all.
 *    Both are fixed the same way: every request is handed to the SDK under a TOKEN of this
 *    file's own (`bantamkit-<n>`, unique per message), and the client's id is kept as the
 *    exact TEXT it arrived as, read losslessly with `pyjson.parseJson`; `send` writes that
 *    text back. The reference answers each request from its own arguments and echoes a big
 *    id exactly, so this is the port catching up, not a choice. A `notifications/cancelled`
 *    naming a client id is pointed at the newest token carrying it.
 *
 * 4. A FRAME THE SDK WOULD DROP IS ANSWERED (#148). What a line is worth is decided in
 *    `frames.ts`, which `mcpstdio.py` runs too: pass it on, answer it, drop it. This file cuts
 *    the bytes into lines and carries the decision out.
 *
 * 5. A HOST THAT CLOSED ITS READ END ENDS THE SESSION QUIETLY (#181). `process.stdout` had no
 *    `error` listener, so an EPIPE mid-answer was an unhandled `error` event: exit 1 and a
 *    stack. It is now what stdin EOF already was, the host going away: the lines the client had
 *    already written are taken, the transport closes, stdin is released, and the process exits 0
 *    with nothing on stderr. Any OTHER write error is rethrown and still crashes, because it is not
 *    that.
 *
 * 6. WHAT WAS READ IS CARRIED OUT AND ANSWERED (#316). `finish` closes the session after the end of
 *    stdin, once the client is owed nothing. A last line without its line end counts as a line. The
 *    rules and both limits are `mcpstdio.py`'s (`_Taken`) too.
 *
 * 7. A CLIENT THAT READS NO ANSWERS IS NOT READ EITHER. Above `OWED_MAX_BYTES` nothing that
 *    stdin gives is carried out until some answers are written; `AHEAD_MAX_BYTES` of it are read
 *    ahead, so that the end of stdin is seen, and then stdin is paused.
 *
 * NOTHING IN THIS FILE WRITES TO STDOUT EXCEPT `send`. That is the invariant the whole
 * package is under, and it is checked by `test/server.test.mjs`, which asserts that every
 * line a real session produced parses as a frame and that stdout never ends mid-line.
 */
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import { JSONRPCMessageSchema } from '@modelcontextprotocol/sdk/types.js';

import { AHEAD_MAX_BYTES, decideFrame, END_WAIT_MS, LAST_LINES_MS, OWED_EACH_BYTES, OWED_MAX_BYTES, type PassedFrame, POLL_MS } from './frames.js';
import { takesTask } from './lineage.js';
import { MCP_TOOLS } from './server.js';

type Readable = NodeJS.ReadableStream;
type Writable = NodeJS.WritableStream;

export { INVALID_REQUEST_FRAME, PARSE_ERROR_FRAME } from './frames.js';

const SERVED: ReadonlySet<string> = new Set<string>(MCP_TOOLS);
const serves = (name: string): boolean => SERVED.has(name);

/** The write errors that mean the reader of stdout is gone, on POSIX and on Windows (libuv EOF). */
const HOST_GONE = new Set(['EPIPE', 'ECONNRESET', 'EOF', 'ERR_STREAM_DESTROYED']);

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** One request in flight: the client's id as it arrived, its line, and its exact result. */
interface InFlight {
  readonly idText: string;
  readonly line: string;
  exact?: string;
  /** The client cancelled it: the SDK sends no answer. */
  cancelled?: boolean;
  /** #147: this request's `_meta` or `task` is refused; the SDK does not get to see it. */
  readonly paramsRefused: boolean;
}

/** The JSON text of an id named INSIDE a message (a cancellation's `requestId`). */
const namedIdText = (id: unknown): string | undefined =>
  typeof id === 'string' ? JSON.stringify(id) : Number.isSafeInteger(id) ? String(id) : undefined;

export class RawStdioTransport implements Transport {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: JSONRPCMessage) => void;
  sessionId?: string;
  /** The session is closed, and requests that did not finish in time still hold the process. */
  onunfinished?: () => void;

  /** The bytes of a line whose end has not come yet. */
  private held: Buffer[] = [];
  private closed = false;
  private started = false;
  private outputGone = false;
  private sequence = 0;
  /** Token (the id the SDK sees) -> the request it stands for. One entry per MESSAGE. */
  private readonly inFlight = new Map<string, InFlight>();
  /** Client id text -> the newest token carrying it, for `notifications/cancelled`. */
  private readonly newest = new Map<string, string>();
  /** The questions put to the client (`sampling/createMessage`) that it has not answered. */
  private readonly asked = new Set<unknown>();
  /** The writers that wait for the output to drain. */
  private waiting: (() => void)[] = [];
  /** How many entries of `inFlight` are cancelled: nobody waits for them. */
  private cancelled = 0;
  /** What was read while the client was owed too much, in order. */
  private ahead: Buffer[] = [];
  private aheadBytes = 0;
  private catchingUp = false;
  private ended = false;
  private lastRead = 0;
  private readonly ondata = (chunk: Buffer): void => {
    this.lastRead = performance.now();
    this.ahead.push(chunk);
    this.aheadBytes += chunk.length;
    this.goOn();
    if (!this.closed && this.aheadBytes > AHEAD_MAX_BYTES) this.input.pause();
  };
  private readonly onstreamerror = (error: Error): void => this.onerror?.(error);
  private readonly onoutputerror = (error: NodeJS.ErrnoException): void => {
    if (!HOST_GONE.has(error.code ?? '')) throw error;
    if (this.outputGone) return;
    this.outputGone = true;
    this.drained();
    void this.leave();
  };

  constructor(
    private readonly input: Readable = process.stdin,
    private readonly output: Writable = process.stdout,
    private readonly endWaitMs = END_WAIT_MS,
  ) {}

  /** The verbatim request line this message token stands for, or `undefined` if it is gone. */
  rawLineFor(id: unknown): string | undefined {
    return typeof id === 'string' ? this.inFlight.get(id)?.line : undefined;
  }

  /**
   * #147: whether this request is refused on its `_meta` or its `task` alone, two members the TS
   * SDK checks before any handler and the reference only per method.
   */
  paramsRefused(id: unknown): boolean {
    return typeof id === 'string' && this.inFlight.get(id)?.paramsRefused === true;
  }

  /** Register the exact JSON text to send as this message's `result`. */
  setExactResult(id: unknown, json: string): void {
    const entry = typeof id === 'string' ? this.inFlight.get(id) : undefined;
    if (entry !== undefined) entry.exact = json;
  }

  async start(): Promise<void> {
    if (this.started) throw new Error('RawStdioTransport already started');
    this.started = true;
    this.input.on('data', this.ondata);
    this.input.on('error', this.onstreamerror);
    this.output.on('error', this.onoutputerror);
  }

  async close(): Promise<void> {
    this.input.off('data', this.ondata);
    this.input.off('error', this.onstreamerror);
    if (this.input.listenerCount('data') === 0) this.input.pause();
    this.held = [];
    this.ahead = [];
    this.aheadBytes = 0;
    this.closed = true;
    this.inFlight.clear();
    this.cancelled = 0;
    this.newest.clear();
    this.asked.clear();
    this.onclose?.();
  }

  /**
   * The client ended its input. What was read is carried out and answered first, but for a request
   * that waits for the client's own answer, which cannot come any more. When nothing was finished
   * for `endWaitMs`, what is still in hand is given up.
   */
  async finish(): Promise<void> {
    if (this.closed) return;
    this.ended = true;
    this.takeLast();
    let owed = this.owed();
    let since = performance.now();
    while (owed !== '' && performance.now() - since <= this.endWaitMs) {
      await sleep(POLL_MS);
      const now = this.owed();
      if (now !== owed) since = performance.now();
      owed = now;
    }
    if (this.closed) return;
    await this.close();
    if (owed !== '') this.onunfinished?.();
  }

  /** A last line without its line end, once stdin has ended and everything before it is carried out. */
  private takeLast(): void {
    if (!this.ended || this.closed || this.ahead.length > 0 || this.held.length === 0) return;
    const last = Buffer.concat(this.held).toString('utf8');
    this.held = [];
    this.take(last);
  }

  /** What the client is still owed, as a text that changes when some of it is finished; '' is nothing. */
  private owed(): string {
    let requests = -this.asked.size;
    for (const entry of this.inFlight.values()) if (entry.cancelled !== true) requests += 1;
    const bytes = this.outputGone ? 0 : ((this.output as { writableLength?: number }).writableLength ?? 0);
    return requests > 0 || bytes > 0 || this.aheadBytes > 0 ? `${requests} ${bytes} ${this.aheadBytes}` : '';
  }

  /**
   * The host is gone, so nothing will ever read another answer. The lines it had written before are
   * taken, and then the reading stops, or a stdin the host left open would keep the process alive.
   */
  private async leave(): Promise<void> {
    const until = performance.now() + END_WAIT_MS;
    this.lastRead = performance.now();
    while (!this.closed && performance.now() - this.lastRead < LAST_LINES_MS && performance.now() < until) {
      await sleep(POLL_MS);
    }
    (this.input as { destroy?: () => void }).destroy?.();
    await this.finish();
  }

  private drained(): void {
    const waiting = this.waiting;
    this.waiting = [];
    for (const resolve of waiting) resolve();
    this.goOn();
  }

  private crowded(): boolean {
    if (this.outputGone) return false;
    const bytes = (this.output as { writableLength?: number }).writableLength ?? 0;
    return bytes + (this.inFlight.size - this.cancelled + this.waiting.length) * OWED_EACH_BYTES > OWED_MAX_BYTES;
  }

  /** Carry out what was read, piece by piece, as long as the client is not owed too much. */
  private goOn(): void {
    if (this.catchingUp || this.ahead.length === 0) return;
    this.catchingUp = true;
    const full = this.aheadBytes > AHEAD_MAX_BYTES;
    while (this.ahead.length > 0 && !this.crowded()) {
      const chunk = this.ahead.shift()!;
      this.aheadBytes -= chunk.length;
      this.consume(chunk);
    }
    this.catchingUp = false;
    this.takeLast();
    if (full && !this.closed && this.aheadBytes <= AHEAD_MAX_BYTES) this.input.resume();
  }

  /** After `close` nothing is written: the client's ids are gone, and a frame would carry a token. */
  send(message: JSONRPCMessage): Promise<void> {
    if (this.closed) return Promise.resolve();
    const written = this.write(this.frame(message));
    this.goOn();
    return written;
  }

  private write(text: string): Promise<void> {
    return new Promise((resolve) => {
      if (this.outputGone) {
        resolve();
        return;
      }
      // LF on every platform: MCP's stdio transport delimits messages by newlines, and
      // `mcpstdio.py` writes the same (owner's ruling, 2026-12-12).
      if (this.output.write(`${text}\n`)) {
        resolve();
        return;
      }
      // One listener for all of them: Node warns on stderr about the eleventh.
      if (this.waiting.length === 0) this.output.once('drain', () => this.drained());
      this.waiting.push(resolve);
    });
  }

  /**
   * One frame, in the reference's key order, with an exact `result` when one was registered.
   *
   * The raw line and the exact text are both dropped here rather than in the handler: the
   * handler cannot know whether the protocol will actually send its answer (a cancelled
   * request never reaches `send`), and a map that only ever grows is a leak in a process
   * that is meant to run for a session.
   */
  private frame(message: JSONRPCMessage): string {
    const framed = message as { id?: unknown; result?: unknown; error?: unknown; method?: unknown };
    if ('method' in framed) {
      const { params } = message as { params?: { requestId?: unknown } };
      if (framed.id !== undefined) this.asked.add(framed.id);
      else if (framed.method === 'notifications/cancelled') this.asked.delete(params?.requestId);
      return JSON.stringify(message);
    }
    if (framed.id === undefined) return JSON.stringify(message);
    const entry = typeof framed.id === 'string' ? this.inFlight.get(framed.id) : undefined;
    if (entry !== undefined) {
      this.inFlight.delete(framed.id as string);
      if (entry.cancelled === true) this.cancelled -= 1;
      if (this.newest.get(entry.idText) === framed.id) this.newest.delete(entry.idText);
    }
    const id = entry?.idText ?? JSON.stringify(framed.id);
    if ('result' in framed) {
      return `{"jsonrpc":"2.0","id":${id},"result":${entry?.exact ?? JSON.stringify(framed.result)}}`;
    }
    if ('error' in framed) return `{"jsonrpc":"2.0","id":${id},"error":${JSON.stringify(framed.error)}}`;
    return JSON.stringify(message);
  }

  /**
   * A line ends at LF or at CR, as the reference's text stream reads it. CRLF then leaves an empty
   * line behind, which is dropped like any other.
   */
  private consume(chunk: Buffer): void {
    let from = 0;
    let lf = chunk.indexOf(0x0a);
    let cr = chunk.indexOf(0x0d);
    while ((lf !== -1 || cr !== -1) && !this.closed) {
      const at = lf === -1 || (cr !== -1 && cr < lf) ? cr : lf;
      const rest = chunk.subarray(from, at);
      const bytes = this.held.length === 0 ? rest : Buffer.concat([...this.held, rest]);
      this.held = [];
      from = at + 1;
      if (at === lf) lf = chunk.indexOf(0x0a, from);
      else cr = chunk.indexOf(0x0d, from);
      if (bytes.length > 0) this.take(bytes.toString('utf8'));
    }
    if (from < chunk.length && !this.closed) this.held.push(chunk.subarray(from));
  }

  private take(line: string): void {
    const decision = decideFrame(line, serves);
    if (decision.act === 'drop') return;
    if (decision.act === 'answer') {
      void this.write(decision.frame);
      return;
    }
    // The reference's model of a notification refuses it on its `_meta` and nothing is answered.
    if (decision.kind === 'notification' && decision.metaRefused) return;
    let token: string | undefined;
    let taskRefused = false;
    if (decision.kind === 'request' && decision.idText !== null) {
      token = `bantamkit-${++this.sequence}`;
      decision.members['id'] = token;
      // The SDK refuses a `task` before any handler; the protocol says a server that declares no
      // tasks answers as if it were not there. `lineage.ts` leaves it out for both servers.
      const params = decision.members['params'] as Record<string, unknown> | undefined;
      if (params !== undefined) {
        taskRefused = !takesTask(decision.members['method'] as string, params);
        delete params['task'];
      }
    }
    const message = this.sdkMessage(decision);
    if (message === undefined) return;
    if (token !== undefined && decision.idText !== null) {
      this.inFlight.set(token, { idText: decision.idText, line, paramsRefused: decision.metaRefused || taskRefused });
      this.newest.set(decision.idText, token);
    } else {
      if (decision.kind === 'response' || decision.kind === 'error') this.asked.delete(decision.members['id']);
      this.retarget(message);
    }
    this.onmessage?.(message);
  }

  /**
   * The message as this SDK types it. Its envelope checks `params._meta`, which the reference leaves
   * to the method's model, so a `_meta` it refuses is set aside (#147). What it still refuses is an
   * answer to a request this server never made (an id past 2^53, an error with `id: null`).
   */
  private sdkMessage(frame: PassedFrame): JSONRPCMessage | undefined {
    const read = JSONRPCMessageSchema.safeParse(frame.members);
    if (read.success) return read.data;
    const params = frame.members['params'];
    if (params !== undefined) {
      const { _meta: _dropped, ...rest } = params as Record<string, unknown>;
      const again = JSONRPCMessageSchema.safeParse({ ...frame.members, params: rest });
      if (again.success) return again.data;
    }
    this.onerror?.(read.error);
    return undefined;
  }

  /** Point a `notifications/cancelled` at the token now standing for the id it names. */
  private retarget(message: JSONRPCMessage): void {
    const note = message as { method?: unknown; params?: { requestId?: unknown } };
    if (note.method !== 'notifications/cancelled' || note.params === undefined) return;
    const named = namedIdText(note.params.requestId);
    const token = named === undefined ? undefined : this.newest.get(named);
    if (token === undefined) return;
    note.params.requestId = token;
    const entry = this.inFlight.get(token)!;
    if (entry.cancelled !== true) this.cancelled += 1;
    entry.cancelled = true;
  }
}
