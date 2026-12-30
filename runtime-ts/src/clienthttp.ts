/**
 * What `client.ts` asks each runtime for (#316 J105-PT30). NOT compiled: each function is an
 * `[[adapter]]` row of `tools/crabpot-bantamkit/crabpot.toml`. No sentence, no retry and no verdict is
 * made here; those are in `client.ts`, once.
 *
 * - `openHttp`: requests over `node:http` / `node:https`, within the limits `client.ts` gives, through the proxies `clientroutes.ts` finds in
 *   the environment -> httpx (`bantamkit._httpx_transport`);
 * - `wireLoads`: `json.loads(bytes)`, which finds UTF-8, UTF-16 and UTF-32 itself -> `json.loads`;
 * - `wireRepr`, `wireInt`: `repr()` and `isinstance(v, int)` of what that read, for which this runtime
 *   needs the tagged value (a JS number does not say whether its text was `5` or `5.0`);
 * - `wireForms`: `to_wire()` of each message or tool, a caller's own class included -> a plain call;
 * - `toolCallFields`: the fields of a tool call, a caller's own class included -> its attributes;
 * - `usageFields`: the same of a usage object;
 * - `hideField`: a field that no printer shows -> nothing (`repr` of the class shows no field);
 * - `wireArguments`: `json.loads` of a tool call's arguments -> `stdlib312.json_loads`.
 */
import type { ClientRequest, IncomingMessage } from 'node:http';
import type { Socket } from 'node:net';
import { brotliDecompressSync, constants, gunzipSync, inflateRawSync, inflateSync } from 'node:zlib';

import type { Usage } from './client.js';
import { LONGEST_MS, ProxyFaultError, Routes, timedOut, unquote, type TunnelOptions } from './clientroutes.js';
import { Gathered, incoming, type Incoming } from './clientseams.js';
import { pyTypeName } from './contractseams.js';
import { decodeCharset, pyCodecModule } from './docseams.js';
import { BantamError } from './errors.js';
import { pyDecodeUtf8 } from './memory/pyfs.js';
import { dumpJson, fromJs, parseJsonHostDepth, plainValue, reprValue, type PyValue } from './pyjson.js';
import { pyRepr } from './pysem.js';

/**
 * Why a request got no answer. `address`: the URL cannot be read, and nothing was sent. `too-large`,
 * `headers` and `deadline`: the limit of `HttpLimits` that was reached; the connection is closed.
 */
export type FailureKind = 'address' | 'too-large' | 'headers' | 'deadline' | 'refused' | 'unknown-host' | 'timed-out' | 'lost' | 'tls' | 'undecodable' | 'other';

/** The answer to one request, or (`failure` not null) that none came and the library's error. */
export interface HttpAnswer {
  readonly failure: FailureKind | null;
  readonly cause: unknown;
  readonly status: number;
  /** The body in the charset its header declares (UTF-8 without one), U+FFFD for what is not in it. */
  readonly text: string;
  readonly content: Uint8Array;
}

/** What one request may cost. */
export interface HttpLimits {
  /** Bytes received for it, interim answers and headers included, and again bytes once unpacked. */
  readonly answerBytes: number;
  /** Bytes of the status line and headers. */
  readonly headerBytes: number;
  /** From the start of the request to the last byte of its answer. */
  readonly deadlineMs: number;
}

/** `send` posts `payload` as JSON (`json.dumps`, compact, not ASCII-escaped) with `Bearer <key>`. */
export interface HttpTransport {
  send(url: string, key: string, payload: Record<string, unknown>, limits: HttpLimits): Promise<HttpAnswer>;
  close(): void;
}

/** A decoded document: `value` as plain data; `error` the refusal, where the text is no JSON. */
export interface WireJson {
  readonly value: unknown;
  readonly tagged: PyValue;
  readonly error: unknown;
}

/** An error named as Python names the one its library raises there. */
function pythonError(name: string, message: string): Error {
  const error = new Error(message);
  error.name = name;
  return error;
}

// ----------------------------------------------------------------------------------- requests

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/** `str.encode("utf-8")`, a lone surrogate refused in CPython's sentence. */
function encodeUtf8(text: string): Buffer {
  const m = LONE_SURROGATE.exec(text);
  if (m !== null) {
    const position = [...text.slice(0, m.index)].length;
    throw pythonError(
      'UnicodeEncodeError',
      `'utf-8' codec can't encode character ${pyRepr(m[0])} in position ${position}: surrogates not allowed`,
    );
  }
  return Buffer.from(text, 'utf8');
}

const REFUSED = new Set(['ECONNREFUSED']);
const UNKNOWN_HOST = new Set(['ENOTFOUND', 'EAI_AGAIN', 'EAI_FAIL', 'EAI_NODATA', 'EAI_NONAME']);
const LOST = new Set(['ECONNRESET', 'ECONNABORTED', 'EPIPE', 'HPE_INVALID_EOF_STATE']);
const TLS = /^(?:EPROTO$|ERR_SSL|ERR_TLS|CERT_|UNABLE_TO_|SELF_SIGNED|DEPTH_ZERO|INVALID_CA|HOSTNAME_MISMATCH)/;

/** The kind of a Node network error, by its code. */
function failureKind(error: Error): FailureKind {
  const code = String((error as NodeJS.ErrnoException).code ?? '');
  if (REFUSED.has(code)) return 'refused';
  if (UNKNOWN_HOST.has(code)) return 'unknown-host';
  // A trailer and a chunk's extension are header lines too: Python's library has one limit for all.
  if (code === 'HPE_HEADER_OVERFLOW' || code === 'HPE_CHUNK_EXTENSIONS_OVERFLOW') return 'headers';
  if (code === 'ERR_BUFFER_TOO_LARGE') return 'too-large';
  if (code === 'ETIMEDOUT') return 'timed-out';
  if (LOST.has(code)) return 'lost';
  return TLS.test(code) ? 'tls' : 'other';
}

// What there is of a body cut short, as `zlib.decompressobj` answers it.
const CUT = { finishFlush: constants.Z_SYNC_FLUSH };

/** More codings than this on one body are no answer (curl's number). */
const MAX_CODINGS = 5;

/** The body without its `Content-Encoding`, as httpx undoes the ones it knows; no step makes more than `most` bytes. */
function decoded(body: Buffer, encoding: string, most: number): Buffer {
  let out = body;
  const names = encoding.split(',').reverse();
  if (names.length > MAX_CODINGS) throw new Error('too many content codings');
  const limit = { maxOutputLength: Math.max(1, most) };
  for (const name of names) {
    const coding = name.trim().toLowerCase();
    if (out.length === 0) return out;
    if (coding === 'gzip') out = gunzipSync(out, { ...CUT, ...limit });
    else if (coding === 'br') out = brotliDecompressSync(out, limit);
    else if (coding === 'deflate') out = (out[0]! & 0x0f) === 8 ? inflateSync(out, { ...CUT, ...limit }) : inflateRawSync(out, { ...CUT, ...limit });
  }
  return out;
}

function charsetOf(contentType: string): string {
  const m = /;\s*charset\s*=\s*(?:"([^"]*)"|([^;\s]*))/i.exec(contentType);
  const charset = m === null ? '' : (m[1] ?? m[2] ?? '');
  return pyCodecModule(charset) === null ? 'utf-8' : charset;
}

/** `Basic <user:password>` for credentials in the URL, which take the key's place, as httpx sends them. */
function authorization(url: URL, key: string): string {
  if (url.username === '' && url.password === '') return `Bearer ${key}`;
  const [user, password] = [url.username, url.password].map((held) => unquote(held.replace(BACKSLASH_ESCAPED, '\\')));
  const plain = `${user}:${password}`;
  return `Basic ${Buffer.from(plain, 'utf8').toString('base64')}`;
}

function answered(res: IncomingMessage, body: Buffer, most: number): HttpAnswer {
  let content: Buffer;
  try {
    content = decoded(body, res.headers['content-encoding'] ?? '', most);
  } catch (error) {
    return failed(failureKind(error as Error) === 'too-large' ? 'too-large' : 'undecodable', error);
  }
  const text = decodeCharset(content, charsetOf(res.headers['content-type'] ?? ''));
  return { failure: null, cause: null, status: res.statusCode ?? 0, text, content };
}

function failed(failure: FailureKind, cause: unknown): HttpAnswer {
  return { failure, cause, status: 0, text: '', content: new Uint8Array(0) };
}

// WHATWG reads a backslash in an http URL as `/`; it is sent as it stands, so it travels as this.
const BACKSLASH = '\uE000';
const BACKSLASH_ESCAPED = /%EE%80%80/g;

/**
 * A request on a kept connection that the server had closed: not one byte of an answer came. Without
 * `came` Node ended the request before it was sent.
 */
class StaleConnection extends Error {}

function isStale(req: ClientRequest, came: Incoming | null, error: Error): boolean {
  return req.reusedSocket && (came === null || came.received === 0) && failureKind(error) === 'lost';
}

/** The URL, or null for one this runtime cannot read (its error would quote it, password and all). */
function readUrl(address: string): URL | null {
  try {
    return new URL(address.replaceAll('\\', BACKSLASH));
  } catch {
    return null;
  }
}

/** `until`: when the answer must be complete (`performance.now()`). */
function post(
  routes: Routes,
  address: string,
  key: string,
  body: Buffer,
  timeoutMs: number,
  limits: HttpLimits,
  until: number,
): Promise<HttpAnswer> {
  const url = readUrl(address);
  if (url === null) return Promise.resolve(failed('address', null));
  const { request, agent, forward } = routes.to(url);
  const path = `${url.pathname}${url.search}`.replace(BACKSLASH_ESCAPED, '\\');
  return new Promise<HttpAnswer>((resolve, reject) => {
    let came: Incoming | null = null;
    let used: Socket | null = null;
    let answer: IncomingMessage | null = null;
    const req = request(
      {
        protocol: forward === null ? url.protocol : (agent as { protocol?: string }).protocol,
        hostname: forward === null ? url.hostname.replace(/^\[(.*)\]$/, '$1') : forward.host,
        port: forward === null ? url.port : forward.port,
        path: forward === null ? path : `${url.protocol}//${url.host}${path}`,
        method: 'POST',
        agent,
        until,
        // `Incoming` counts them; the parser's own count is a little different.
        maxHeaderSize: 2 * limits.headerBytes,
        headers: {
          Host: url.host,
          Authorization: authorization(url, key),
          'Content-Type': 'application/json',
          'Content-Length': String(body.length),
          ...forward?.headers,
        },
      } as TunnelOptions,
      (res) => {
        answer = res;
        const held = new Gathered();
        res.on('data', (c: Buffer) => held.add(c));
        res.on('end', () => {
          came?.end();
          try {
            const read = answered(res, held.bytes(), limits.answerBytes);
            // The request is over and `req.destroy()` would leave the socket to the agent.
            if (read.failure === 'too-large') used?.destroy();
            resolve(read);
          } catch (error) {
            reject(error as Error);
          }
        });
        res.on('error', (error) => resolve(failed(failureKind(error), error)));
      },
    );
    const late = (): void => {
      resolve(failed('deadline', null));
      req.destroy();
    };
    const timer = setTimeout(late, Math.min(Math.max(0, until - performance.now()), LONGEST_MS));
    req.on('close', () => clearTimeout(timer));
    req.setTimeout(timeoutMs, () => {
      const error = timedOut();
      resolve(failed('timed-out', error));
      req.destroy(error);
    });
    req.on('socket', (socket) => {
      used = socket;
      came = incoming(socket, limits);
    });
    req.on('error', (error) => {
      // Bytes after a complete answer: it stands, and Node has closed the connection.
      if (answer?.complete) return;
      if (isStale(req, came, error)) reject(new StaleConnection());
      else resolve(failed(failureKind(error), error));
    });
    req.end(body);
  });
}

class NodeTransport implements HttpTransport {
  private readonly timeoutMs: number;
  // `#`: a proxy's password is in here, and `util.inspect` shows a `private` field.
  readonly #routes: Routes;

  constructor(timeoutMs: number) {
    this.timeoutMs = timeoutMs;
    this.#routes = new Routes(timeoutMs);
  }

  async send(url: string, key: string, payload: Record<string, unknown>, limits: HttpLimits): Promise<HttpAnswer> {
    const until = performance.now() + limits.deadlineMs;
    const body = encodeUtf8(dumpJson(fromJs(payload), { ensureAscii: false, separators: [',', ':'] }));
    // `setTimeout(0)` is no limit to Node; no time at all is what a timeout of 0 says.
    if (this.timeoutMs <= 0) return failed('timed-out', new Error('timed out'));
    for (;;) {
      try {
        return await post(this.#routes, url, key, body, this.timeoutMs, limits, until);
      } catch (error) {
        // Each lap used up one kept connection; a new one is never stale.
        if (!(error instanceof StaleConnection)) throw error;
      }
    }
  }

  /** Closes the connections kept for a next request. */
  close(): void {
    this.#routes.close();
  }
}

/**
 * The runtime's own HTTP client, each step of a request given `timeoutMs`. A proxy variable it cannot
 * use is refused in the words of `refusals`, which never quote it: it may hold a password.
 */
export function openHttp(timeoutMs: number, refusals: Readonly<Record<'socks' | 'address', string>>): HttpTransport {
  try {
    return new NodeTransport(timeoutMs);
  } catch (error) {
    if (error instanceof ProxyFaultError) throw new BantamError(refusals[error.fault]);
    throw error;
  }
}

// ---------------------------------------------------------------------------------------- json

/** `json.detect_encoding(b)`. */
function detectEncoding(b: Uint8Array): string {
  const starts = (...lead: number[]): boolean => b.length >= lead.length && lead.every((v, i) => b[i] === v);
  if (starts(0xff, 0xfe, 0, 0) || starts(0, 0, 0xfe, 0xff)) return 'utf-32';
  if (starts(0xff, 0xfe) || starts(0xfe, 0xff)) return 'utf-16';
  if (starts(0xef, 0xbb, 0xbf)) return 'utf-8-sig';
  if (b.length >= 4) {
    if (b[0] === 0) return b[1] !== 0 ? 'utf-16-be' : 'utf-32-be';
    if (b[1] === 0) return b[2] !== 0 || b[3] !== 0 ? 'utf-16-le' : 'utf-32-le';
  } else if (b.length === 2) {
    if (b[0] === 0) return 'utf-16-be';
    if (b[1] === 0) return 'utf-16-le';
  }
  return 'utf-8';
}

/** UTF-16 or UTF-32 bytes as text; a last unit cut short is CPython's `truncated data`. */
function decodeWide(content: Uint8Array, encoding: string): string {
  const unit = encoding.startsWith('utf-16') ? 2 : 4;
  const over = content.length % unit;
  if (over > 0) {
    const big = encoding.endsWith('-be') || (!encoding.endsWith('-le') && (content[0] === 0xfe || content[0] === 0));
    const first = content.length - over;
    const where =
      over === 1
        ? `byte 0x${content[first]!.toString(16).padStart(2, '0')} in position ${first}`
        : `bytes in position ${first}-${content.length - 1}`;
    throw pythonError('UnicodeDecodeError', `'utf-${unit * 8}-${big ? 'be' : 'le'}' codec can't decode ${where}: truncated data`);
  }
  return decodeCharset(content, encoding);
}

/** `json.loads(content)`. */
export function wireLoads(content: Uint8Array): WireJson {
  const encoding = detectEncoding(content);
  let text: string;
  if (encoding === 'utf-8') text = pyDecodeUtf8(content);
  else if (encoding === 'utf-8-sig') text = pyDecodeUtf8(content.subarray(3));
  else text = decodeWide(content, encoding);
  const tagged = parseJsonHostDepth(text);
  return { value: plainValue(tagged), tagged, error: null };
}

/** `repr(document)`. */
export function wireRepr(document: WireJson): string {
  return reprValue(document.tagged);
}

/** `document[outer][key]` where that is an `int` (a `bool` is none), else null. */
export function wireInt(document: WireJson, outer: string, key: string): number | null {
  const held = document.tagged.t === 'dict' ? document.tagged.v.get(outer) : undefined;
  const value = held?.t === 'dict' ? held.v.get(key) : undefined;
  return value?.t === 'int' ? (plainValue(value) as number) : null;
}

/** `[item.to_wire() for item in items]`. */
export function wireForms(items: readonly { to_wire(): Record<string, unknown> }[]): Record<string, unknown>[] {
  return items.map((item) => item.to_wire());
}

/** `(call.id, call.name, call.arguments)`. */
export function toolCallFields(call: { id: string; name: string; arguments: unknown }): [string, string, unknown] {
  return [call.id, call.name, call.arguments];
}

/**
 * Make `name` of `held` a pair of accessors over a closure: it is read and written as any field, and
 * `util.inspect` (with `showHidden` too), `JSON.stringify` and a spread do not hold its value.
 */
export function hideField(held: object, name: string): void {
  let value: unknown;
  Object.defineProperty(held, name, { configurable: true, get: () => value, set: (v: unknown) => (value = v) });
}

/** The fields of a usage object, a caller's own class included. */
export function usageFields(usage: Usage): [number, number, string | null, string | null] {
  return [usage.prompt_tokens, usage.completion_tokens, usage.finish_reason ?? null, usage.prompt_tokens_verdict ?? null];
}

/** `json.loads(raw)`, a `ValueError` answered as `error`; what is not a `str` is CPython's `TypeError`. */
export function wireArguments(raw: unknown): WireJson {
  if (typeof raw !== 'string') {
    throw pythonError('TypeError', `the JSON object must be str, bytes or bytearray, not ${pyTypeName(raw)}`);
  }
  try {
    const tagged = parseJsonHostDepth(raw);
    return { value: plainValue(tagged), tagged, error: null };
  } catch (error) {
    return { value: null, tagged: { t: 'null' }, error };
  }
}
