/**
 * Which way a request of `clienthttp.ts` travels, and the connections it keeps (#316 J105-PT99). NOT
 * compiled: Python's side is httpx, whose rules for the proxy variables these are.
 *
 * - `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`, `NO_PROXY` and their lower-case forms, read once, when a
 *   client is made (`urllib.request.getproxies_environment`, `httpx._utils.get_environment_proxies`);
 * - an http base is asked of the proxy with an absolute request line, an https base through CONNECT;
 * - a connection is kept for the next chat, as httpx keeps it: 5 seconds idle, then dropped.
 *
 * `node:http`, `node:https` and `node:tls` cost about 10 ms to load, and a hook or a server that starts
 * reaches this module without asking a model: `wire()` loads them for the first route.
 */
import type * as Http from 'node:http';
import type { Agent as HttpAgent, RequestOptions } from 'node:http';
import type * as Https from 'node:https';
import { createRequire } from 'node:module';
import { isIP, isIPv4, isIPv6 } from 'node:net';
import type { Duplex } from 'node:stream';
import type * as Tls from 'node:tls';
import type { ConnectionOptions } from 'node:tls';
import { domainToASCII, domainToUnicode } from 'node:url';

import { usableAddress } from './clientaddress.js';

/** What a proxy variable may hold that no client can be made with. */
export type ProxyFault = 'socks' | 'address';

export class ProxyFaultError extends Error {
  readonly fault: ProxyFault;

  constructor(fault: ProxyFault) {
    super(fault);
    this.fault = fault;
  }
}

/** The way to one URL: what to ask, with which agent, and what is added for a proxy that forwards. */
export interface Route {
  readonly request: typeof Http.request;
  readonly agent: HttpAgent;
  /** The proxy that is sent the absolute request line, or null where the target itself is asked. */
  readonly forward: { readonly host: string; readonly port: number; readonly headers: Record<string, string> } | null;
}

// ----------------------------------------------------------------------------------- addresses

/** The parts of a URL that matter here, as httpx reads them (`httpx._urlparse`). */
interface Address {
  readonly scheme: string;
  readonly user: string;
  readonly password: string;
  readonly host: string;
  /** Null for none, and for the scheme's own. */
  readonly port: number | null;
}

const DEFAULT_PORT: Readonly<Record<string, number>> = { http: 80, https: 443, ftp: 21, ws: 80, wss: 443 };

/** `urllib.parse.unquote`: valid `%XX` runs as UTF-8, everything else as it stands. */
export function unquote(text: string): string {
  return text.replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => Buffer.from(run.replaceAll('%', ''), 'hex').toString('utf8'));
}

function readHost(host: string): string {
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    if (!isIPv4(host)) throw new ProxyFaultError('address');
    return host;
  }
  if (host.startsWith('[') && host.endsWith(']')) {
    if (!isIPv6(host.slice(1, -1))) throw new ProxyFaultError('address');
    return host.slice(1, -1);
  }
  if (/^[\x20-\x7e]*$/.test(host)) return host.toLowerCase();
  // IDNA has no `*`, which httpx writes before a name of NO_PROXY.
  const ascii = host.includes('*') ? '' : domainToASCII(host);
  if (ascii === '') throw new ProxyFaultError('address');
  return ascii;
}

/** `int(text)`. */
function readPort(text: string, scheme: string): number | null {
  if (text === '') return null;
  const digits = text.trim();
  if (!/^[+-]?\d+(?:_\d+)*$/.test(digits)) throw new ProxyFaultError('address');
  const port = Number(digits.replaceAll('_', ''));
  return port === DEFAULT_PORT[scheme] ? null : port;
}

function readAddress(text: string): Address {
  if (/[\x00-\x1f\x7f]/.test(text)) throw new ProxyFaultError('address');
  const [, scheme = '', authority = '', path = ''] = /^(?:([a-zA-Z][a-zA-Z0-9+.-]*)?:)?(?:\/\/([^/?#]*))?([^?#]*)/.exec(text)!;
  const [, userinfo = '', host = '', port = ''] = /^(?:(.*)@)?(\[.*\]|[^:@]*):?(.*)/s.exec(authority)!;
  if (scheme === '' && authority === '' && path.startsWith('//')) throw new ProxyFaultError('address');
  const colon = userinfo.indexOf(':');
  return {
    scheme: scheme.toLowerCase(),
    user: unquote(colon < 0 ? userinfo : userinfo.slice(0, colon)),
    password: colon < 0 ? '' : unquote(userinfo.slice(colon + 1)),
    host: readHost(host),
    port: readPort(port, scheme),
  };
}

// ------------------------------------------------------------------------- the proxy variables

/** `urllib.request.getproxies_environment()`: `http`, `https`, `all`, `no` -> the variable's value. */
function proxyVariables(env: NodeJS.ProcessEnv): Map<string, string> {
  const named = Object.entries(env).flatMap(([name, value]) =>
    /._proxy$/is.test(name) && value !== undefined ? [{ name, value, key: name.slice(0, -6).toLowerCase() }] : [],
  );
  const found = new Map<string, string>();
  for (const { key, value } of named) if (value !== '') found.set(key, value);
  // CVE-2016-1000110: a CGI script's HTTP_PROXY is a request header, not a setting.
  if (env['REQUEST_METHOD'] !== undefined) found.delete('http');
  // The lower-case form wins, and an empty one says there is no proxy.
  for (const { name, key, value } of named) {
    if (!name.endsWith('_proxy')) continue;
    if (value === '') found.delete(key);
    else found.set(key, value);
  }
  return found;
}

/** The pattern httpx makes of one name of NO_PROXY. */
function exemption(name: string): string {
  if (name.includes('://')) return name;
  const address = name.split('/')[0]!;
  if (isIPv4(address)) return `all://${name}`;
  if (isIPv6(address)) return `all://[${name}]`;
  return name.toLowerCase() === 'localhost' ? `all://${name}` : `all://*${name}`;
}

/** Pattern -> the proxy's address, or null for none. */
function proxyPatterns(env: NodeJS.ProcessEnv): Map<string, string | null> {
  const variables = proxyVariables(env);
  const patterns = new Map<string, string | null>();
  for (const scheme of ['http', 'https', 'all']) {
    const proxy = variables.get(scheme);
    if (proxy !== undefined) patterns.set(`${scheme}://`, proxy.includes('://') ? proxy : `http://${proxy}`);
  }
  for (const name of (variables.get('no') ?? '').split(',').map((held) => held.trim())) {
    if (name === '*') return new Map();
    if (name !== '') patterns.set(exemption(name), null);
  }
  return patterns;
}

/** `httpx._utils.URLPattern.matches`. */
function covers(pattern: Address, target: Address): boolean {
  if (pattern.scheme !== '' && pattern.scheme !== target.scheme) return false;
  if (pattern.port !== null && pattern.port !== target.port) return false;
  const { host } = pattern;
  if (host === '' || host === '*') return true;
  if (host.startsWith('*.')) return target.host.length > host.length - 1 && target.host.endsWith(host.slice(1));
  if (host.startsWith('*')) return target.host === host.slice(1) || target.host.endsWith(`.${host.slice(1)}`);
  return target.host === host;
}

/** `URLPattern.priority`: one with a port first, then the longer host, then the longer scheme. */
function byPriority(a: Address, b: Address): number {
  const size = (p: Address): number => (p.host === '*' ? 0 : p.host.length);
  return Number(a.port === null) - Number(b.port === null) || size(b) - size(a) || b.scheme.length - a.scheme.length;
}

// ------------------------------------------------------------------------------ the connections

/** How long an idle connection is kept: httpx's `keepalive_expiry`. */
const IDLE_MS = 5000;

/** An idle connection is dropped after `IDLE_MS`, or sooner where the server says so. */
function expireIdle(socket: Duplex): void {
  const held = socket as Duplex & { timeout?: number; setTimeout(ms: number): void };
  held.setTimeout(held.timeout ? Math.min(held.timeout, IDLE_MS) : IDLE_MS);
}

type Connected = (error: Error | null, stream: Duplex) => void;

/**
 * Hands a new TLS stream over a connected tunnel to its request. Node 22.24, 24.24 and 26.15 end a
 * request whose socket holds unread bytes as `socket hang up` (nodejs/node#68144): right for a kept
 * connection, but what a new one holds is the server's side of the handshake, or a session ticket after
 * it. The look is hidden until the request has the stream (Node takes it in the next tick, queued by
 * `hand`), and is back before the connection is ever used again.
 */
function handNew(stream: Duplex, hand: () => void): void {
  const handle = (stream as Duplex & { _handle?: { hasPendingRead?: unknown } | null })._handle;
  if (typeof handle?.hasPendingRead !== 'function') return hand();
  handle.hasPendingRead = () => false;
  hand();
  process.nextTick(() => {
    delete handle.hasPendingRead;
  });
}

/** `host:port` with an IPv6 host in brackets. */
function hostPort(host: string, port: number): string {
  return `${isIPv6(host) ? `[${host}]` : host}:${port}`;
}

/** `until`: when the answer must be complete (`performance.now()`), the way through a proxy included. */
export interface TunnelOptions extends RequestOptions {
  readonly until: number;
}

/** The longest a Node timer waits. */
export const LONGEST_MS = 2 ** 31 - 1;

export function timedOut(): Error {
  return Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' });
}

function proxyPort(proxy: Address): number {
  return proxy.port ?? DEFAULT_PORT[proxy.scheme]!;
}

/** The SNI name: an address has none. */
function serverName(host: string): string {
  return isIP(host) === 0 ? host : '';
}

function proxyHeaders(proxy: Address): Record<string, string> {
  if (proxy.user === '' && proxy.password === '') return {};
  return { 'Proxy-Authorization': `Basic ${Buffer.from(`${proxy.user}:${proxy.password}`, 'utf8').toString('base64')}` };
}

/** Node's HTTP modules and the agents made of them. */
interface Wire {
  readonly http: typeof Http;
  readonly https: typeof Https;
  readonly plainAgent: () => HttpAgent;
  readonly secureAgent: (servername?: string) => HttpAgent;
  readonly tunnelAgent: (proxy: Address, timeoutMs: number) => HttpAgent;
}

const load = createRequire(import.meta.url);
let loaded: Wire | null = null;

function wire(): Wire {
  return (loaded ??= openWire());
}

function openWire(): Wire {
  const http = load('node:http') as typeof Http;
  const https = load('node:https') as typeof Https;
  const tls = load('node:tls') as typeof Tls;

  class KeptHttp extends http.Agent {
    override keepSocketAlive(socket: Duplex): boolean {
      const kept = super.keepSocketAlive(socket) as unknown as boolean;
      if (kept) expireIdle(socket);
      return kept;
    }
  }

  class KeptHttps extends https.Agent {
    override keepSocketAlive(socket: Duplex): boolean {
      const kept = super.keepSocketAlive(socket) as unknown as boolean;
      if (kept) expireIdle(socket);
      return kept;
    }
  }

  /** TLS inside the tunnel a proxy opens for `CONNECT host:port`. */
  class TunnelAgent extends KeptHttps {
    private readonly proxy: Address;
    private readonly timeoutMs: number;

    constructor(proxy: Address, timeoutMs: number) {
      super({ keepAlive: true });
      this.proxy = proxy;
      this.timeoutMs = timeoutMs;
    }

    override createConnection(options: RequestOptions, connected?: Connected): undefined {
      const done = connected!;
      // An agent reads the stream only where there is no error.
      const fail = (error: Error): void => done(error, null as unknown as Duplex);
      const target = hostPort(String(options.host), Number(options.port));
      const secure = this.proxy.scheme === 'https';
      const ask = (secure ? https.request : http.request)({
        host: this.proxy.host,
        port: proxyPort(this.proxy),
        ...(secure ? { servername: serverName(this.proxy.host) } : {}),
        method: 'CONNECT',
        path: target,
        agent: false,
        headers: { Host: target, Accept: '*/*', ...proxyHeaders(this.proxy) },
      });
      ask.removeHeader('Connection');
      ask.setTimeout(this.timeoutMs, () => ask.destroy(timedOut()));
      // The request itself has been answered by then; this ends what it asked of the proxy.
      const late = setTimeout(() => ask.destroy(), Math.max(0, Math.min((options as TunnelOptions).until - performance.now(), LONGEST_MS)));
      ask.on('close', () => clearTimeout(late));
      ask.on('error', fail);
      ask.on('connect', (res, socket, head) => {
        const status = res.statusCode ?? 0;
        if (status < 200 || status > 299) {
          socket.destroy();
          fail(new Error(`the proxy answered CONNECT with ${status} ${res.statusMessage ?? ''}`));
          return;
        }
        clearTimeout(late);
        socket.setTimeout(0);
        if (head.length > 0) socket.unshift(head);
        const stream = tls.connect({ ...(options as ConnectionOptions), socket });
        handNew(stream, () => done(null, stream));
      });
      ask.end();
      return undefined;
    }
  }

  return {
    http,
    https,
    plainAgent: () => new KeptHttp({ keepAlive: true }),
    secureAgent: (servername) => new KeptHttps(servername === undefined ? { keepAlive: true } : { keepAlive: true, servername }),
    tunnelAgent: (proxy, timeoutMs) => new TunnelAgent(proxy, timeoutMs),
  };
}

// ------------------------------------------------------------------------------------ the routes

/** The ways one proxy (null: none) offers, each agent made when it is first needed. */
class Way {
  private readonly proxy: Address | null;
  private readonly timeoutMs: number;
  private plain: Route | null = null;
  private secure: Route | null = null;

  constructor(proxy: Address | null, timeoutMs: number) {
    this.proxy = proxy;
    this.timeoutMs = timeoutMs;
  }

  to(scheme: string): Route {
    if (scheme === 'https') return (this.secure ??= this.openSecure());
    return (this.plain ??= this.openPlain());
  }

  private openSecure(): Route {
    const { https, secureAgent, tunnelAgent } = wire();
    const agent = this.proxy === null ? secureAgent() : tunnelAgent(this.proxy, this.timeoutMs);
    return { request: https.request, agent, forward: null };
  }

  private openPlain(): Route {
    const { proxy } = this;
    const { http, https, plainAgent, secureAgent } = wire();
    if (proxy === null) return { request: http.request, agent: plainAgent(), forward: null };
    const forward = { host: proxy.host, port: proxyPort(proxy), headers: proxyHeaders(proxy) };
    if (proxy.scheme === 'http') return { request: http.request, agent: plainAgent(), forward };
    // The certificate is the proxy's, whatever the `Host` header says.
    return { request: https.request, agent: secureAgent(serverName(proxy.host)), forward };
  }

  close(): void {
    this.plain?.agent.destroy();
    this.secure?.agent.destroy();
  }
}

/** Every way the environment names. A variable no proxy can be made of is a `ProxyFaultError`. */
export class Routes {
  private readonly direct: Way;
  private readonly ways: readonly { readonly pattern: Address; readonly way: Way }[];

  constructor(timeoutMs: number, env: NodeJS.ProcessEnv = process.env) {
    this.direct = new Way(null, timeoutMs);
    // Every proxy is read before the names of NO_PROXY, so which fault is told is httpx's choice too.
    const patterns = [...proxyPatterns(env)];
    const read = patterns.map(([text, address]) => ({ text, proxy: address === null ? null : readProxy(address) }));
    if (read.some(({ proxy }) => proxy?.scheme.startsWith('socks'))) throw new ProxyFaultError('socks');
    // What httpx takes at first and no request can be sent to: a port out of range, no host.
    if (patterns.some(([, address]) => address !== null && !usableAddress(address))) throw new ProxyFaultError('address');
    this.ways = read
      .map(({ text, proxy }) => ({ pattern: readPattern(text), way: proxy === null ? this.direct : new Way(proxy, timeoutMs) }))
      .sort((a, b) => byPriority(a.pattern, b.pattern));
  }

  to(url: URL): Route {
    const scheme = url.protocol.slice(0, -1);
    const host = compared(url.hostname.replace(/^\[(.*)\]$/, '$1'));
    const target = { scheme, user: '', password: '', host, port: url.port === '' ? null : Number(url.port) };
    return (this.ways.find(({ pattern }) => covers(pattern, target))?.way ?? this.direct).to(scheme);
  }

  close(): void {
    this.direct.close();
    for (const { way } of this.ways) way.close();
  }
}

/** A host as httpx compares it (`URL.host`): one that starts with a punycode label, decoded. */
function compared(host: string): string {
  return host.startsWith('xn--') ? domainToUnicode(host) : host;
}

function readPattern(text: string): Address {
  const pattern = readAddress(text);
  return { ...pattern, host: compared(pattern.host), scheme: pattern.scheme === 'all' ? '' : pattern.scheme };
}

const PROXY_SCHEMES = ['http', 'https', 'socks5', 'socks5h'];

function readProxy(text: string): Address {
  const proxy = readAddress(text);
  if (!PROXY_SCHEMES.includes(proxy.scheme)) throw new ProxyFaultError('address');
  return proxy;
}
