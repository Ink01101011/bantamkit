/**
 * The bytes of an answer before Node's HTTP parser reads them (#316 J105-PT110). NOT compiled: Python's
 * side is `bantamkit.client._Trace` and `_settled`, over h11.
 *
 * - whether one byte of an answer came: only a request without any may be sent again;
 * - the limits of `HttpLimits` that are counted in bytes received;
 * - `Transfer-Encoding` beside `Content-Length`, which Node refuses: the length is taken out (RFC 9112,
 *   6.3) and the connection is not used again;
 * - a byte that arrives while no request waits belongs to no answer: the connection is closed.
 */
import type { Socket } from 'node:net';

import type { HttpLimits } from './clienthttp.js';

const INTERIM = /^HTTP\/\d\.\d 1(?!01)\d\d/;
const LENGTH = /(?<=\n)content-length[ \t]*:([^\n]*)\n/gi;

/** The head without the `Content-Length` that `Transfer-Encoding` overrides, else as it is. */
function framedOnce(head: Buffer): Buffer {
  const text = head.toString('latin1');
  if (!/\ntransfer-encoding[ \t]*:/i.test(text)) return head;
  const lengths = new Set([...text.matchAll(LENGTH)].flatMap(([, value]) => value!.split(',').map((one) => one.trim())));
  // Two lengths, or one that is no number, are a broken answer on both runtimes: the parser says so.
  if (lengths.size !== 1 || !/^\d+$/.test([...lengths][0]!)) return head;
  return Buffer.from(text.replace(LENGTH, '').replace('\n', '\nConnection: close\r\n'), 'latin1');
}

/** Bytes in the order they came, in one buffer: a body can come in as many pieces as it has bytes. */
export class Gathered {
  private held = Buffer.alloc(0);
  private used = 0;

  add(chunk: Buffer): void {
    const size = this.used + chunk.length;
    if (size > this.held.length) {
      const wider = Buffer.allocUnsafe(Math.max(size, 2 * this.held.length));
      this.held.copy(wider, 0, 0, this.used);
      this.held = wider;
    }
    chunk.copy(this.held, this.used);
    this.used = size;
  }

  bytes(): Buffer {
    return this.held.subarray(0, this.used);
  }
}

/** What one socket received, request by request. */
class Incoming {
  /** The bytes that came since the last request was given this socket. */
  received = 0;
  private waiting = true;
  /** The head as far as it came; null once it was handed on. */
  private held: Buffer[] | null = [];
  private size = 0;
  /** The last characters looked at: the blank line can be cut in two. */
  private tail = '';
  private readonly socket: Socket;
  private limits: HttpLimits;
  private readonly hand: (chunk: Buffer | null) => boolean;

  constructor(socket: Socket, limits: HttpLimits) {
    this.socket = socket;
    this.limits = limits;
    this.hand = socket.push.bind(socket);
    socket.push = (chunk: Buffer | null) => this.push(chunk);
  }

  begin(limits: HttpLimits): void {
    this.limits = limits;
    this.received = 0;
    this.waiting = true;
    this.nextHead();
  }

  /** The answer is complete. */
  end(): void {
    this.waiting = false;
  }

  private nextHead(): void {
    this.held = [];
    this.size = 0;
    this.tail = '';
  }

  private refuse(what: string, code: string): false {
    this.socket.destroy(Object.assign(new Error(`${what} too large`), { code }));
    return false;
  }

  private push(chunk: Buffer | null): boolean {
    if (chunk === null) {
      if (this.held !== null && this.held.length > 0) this.hand(Buffer.concat(this.held));
      this.held = null;
      return this.hand(null);
    }
    if (!this.waiting) {
      this.socket.destroy();
      return false;
    }
    this.received += chunk.length;
    if (this.received > this.limits.answerBytes) return this.refuse('the answer is', 'ERR_BUFFER_TOO_LARGE');
    let more = true;
    let rest = chunk;
    while (this.held !== null && rest.length > 0) {
      const text = this.tail + rest.toString('latin1');
      const blank = /\n\r?\n/.exec(text);
      const used = blank === null ? rest.length : blank.index + blank[0].length - this.tail.length;
      this.held.push(rest.subarray(0, used));
      this.size += used;
      this.tail = text.slice(-2);
      rest = rest.subarray(used);
      if (this.size > this.limits.headerBytes) return this.refuse('the headers of the answer are', 'HPE_HEADER_OVERFLOW');
      if (blank === null) return true;
      const head = Buffer.concat(this.held);
      if (INTERIM.test(head.toString('latin1', 0, 12))) {
        this.nextHead();
        more = this.hand(head);
      } else {
        this.held = null;
        rest = Buffer.concat([framedOnce(head), rest]);
      }
    }
    return rest.length > 0 ? this.hand(rest) : more;
  }
}

const known = new WeakMap<Socket, Incoming>();

/** The record of a socket that was just given a request. */
export function incoming(socket: Socket, limits: HttpLimits): Incoming {
  let held = known.get(socket);
  if (held === undefined) known.set(socket, (held = new Incoming(socket, limits)));
  else held.begin(limits);
  return held;
}

export type { Incoming };
