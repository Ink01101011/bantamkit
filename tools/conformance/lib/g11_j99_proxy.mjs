/**
 * L13 (#316 J105-PT99): the proxy variables. Both clients honour HTTP_PROXY, HTTPS_PROXY, ALL_PROXY,
 * NO_PROXY and their lower-case forms, by httpx's rules. `llm-client` runs every case here on both
 * runtimes: a client is made under the case's variables and asks for a chat, and a loopback proxy and
 * origin log what reached them. A case is an equality of the two sides and a literal of the way taken.
 *
 * ISOLATION. Every address is 127.0.0.1, ::1 or localhost, and a name that is none of them is only ever
 * handed to the proxy, never looked up. The certificate is made per run and trusted through the
 * process's own variable (SSL_CERT_FILE, NODE_EXTRA_CA_CERTS).
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REF = join(dirname(fileURLToPath(import.meta.url)), '..', 'ref', 'g11_j99_proxy_ref.py');
const SECRET = 'PROXYSECRETMARK';

// ------------------------------------------------------------------------------ the certificate

const der = (tag, ...parts) => {
  const body = Buffer.concat(parts);
  const n = body.length;
  return Buffer.concat([Buffer.from(n < 128 ? [tag, n] : n < 256 ? [tag, 0x81, n] : [tag, 0x82, n >> 8, n & 255]), body]);
};
const seq = (...parts) => der(0x30, ...parts);
const oid = (...bytes) => der(0x06, Buffer.from(bytes));

/** A self-signed certificate of 127.0.0.1 and localhost, and its key, as PEM. */
export function selfSigned() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  const algorithm = seq(oid(0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x02));
  const name = seq(der(0x31, seq(oid(0x55, 0x04, 0x03), der(0x0c, Buffer.from('bantamkit loopback stub')))));
  const day = (offset) => der(0x18, Buffer.from(`${new Date(Date.now() + offset * 864e5).toISOString().replace(/[-:T]|\.\d+/g, '')}`));
  const critical = der(0x01, Buffer.from([0xff]));
  const extension = (last, value, ...flags) => seq(oid(0x55, 0x1d, last), ...flags, der(0x04, value));
  const extensions = seq(
    extension(0x13, seq(der(0x01, Buffer.from([0xff]))), critical),
    extension(0x0f, der(0x03, Buffer.from([0x02, 0x84])), critical),
    extension(0x0e, der(0x04, createHash('sha1').update(spki).digest())),
    extension(0x11, seq(der(0x87, Buffer.from([127, 0, 0, 1])), der(0x82, Buffer.from('localhost')))),
  );
  const body = seq(der(0xa0, der(0x02, Buffer.from([2]))), der(0x02, Buffer.from([1])), algorithm, name, seq(day(-1), day(2)), name, spki, der(0xa3, extensions));
  const certificate = seq(body, algorithm, der(0x03, Buffer.from([0]), sign('sha256', body, privateKey)));
  const lines = certificate.toString('base64').match(/.{1,64}/g).join('\n');
  return { cert: `-----BEGIN CERTIFICATE-----\n${lines}\n-----END CERTIFICATE-----\n`, key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
}

// ------------------------------------------------------------------------------------- the stub

/**
 * Four ports: a proxy, the same proxy behind TLS, a TLS origin, and one that is closed. The proxy
 * answers a forwarded request itself and joins a CONNECT to the TLS origin, whatever it names. A proxy
 * user `refused` gets 407.
 */
const STUB = `
import { createServer } from 'node:http';
import { createServer as createSecure } from 'node:https';
import { connect } from 'node:net';
import { appendFileSync, readFileSync } from 'node:fs';
const [log, material] = process.argv.slice(2);
const { cert, key } = JSON.parse(readFileSync(material, 'utf8'));
const OK = '{"choices":[{"message":{"content":"x"}}]}';
const tunnels = new Map();
const basic = (value) => (value === undefined ? null : Buffer.from(value.replace(/^Basic /, ''), 'base64').toString('utf8'));
const shape = (req) => ({ line: req.method + ' ' + req.url, host: req.headers.host, names: Object.keys(req.headers).sort(), connection: req.headers.connection ?? null, proxyUser: basic(req.headers['proxy-authorization']) });
const answer = (at) => (req, res) => {
  req.resume();
  req.on('end', () => {
    const k = /\\/k(\\d+)\\//.exec(req.url)?.[1];
    appendFileSync(log, JSON.stringify({ k, at, request: shape(req), tunnel: tunnels.get(req.socket.remotePort) ?? null }) + '\\n');
    const refused = basic(req.headers['proxy-authorization'])?.startsWith('refused:');
    res.writeHead(refused ? 407 : 200, { 'Content-Type': 'application/json' });
    res.end(refused ? 'no' : OK);
  });
};
let count = 0;
const tunnel = (req, socket, head) => {
  socket.on('error', () => {});
  if (basic(req.headers['proxy-authorization'])?.startsWith('refused:')) return socket.end('HTTP/1.1 407 Proxy Authentication Required\\r\\nContent-Length: 0\\r\\n\\r\\n');
  const up = connect(origin.address().port, '127.0.0.1', () => {
    tunnels.set(up.localPort, { n: (count += 1), ...shape(req) });
    socket.write('HTTP/1.1 200 Connection established\\r\\n\\r\\n');
    up.write(head);
    up.pipe(socket).pipe(up);
  });
  up.on('error', () => socket.destroy());
};
const proxy = createServer(answer('proxy')).on('connect', tunnel);
const secureProxy = createSecure({ cert, key }, answer('tls proxy')).on('connect', tunnel);
const origin = createSecure({ cert, key }, answer('origin'));
const closed = createServer();
const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const c = await listen(closed);
await new Promise((resolve) => closed.close(resolve));
const ports = { p: await listen(proxy), s: await listen(secureProxy), t: await listen(origin), c };
process.stdout.write(JSON.stringify(ports) + '\\n');
process.on('SIGTERM', () => process.exit(0));
`;

/** The Node side; `ref/g11_j99_proxy_ref.py` is the same in Python. */
export const DRIVER = `
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { inspect } from 'node:util';
const { OpenAICompatible, Message } = await import(pathToFileURL(process.argv[2]).href);
const { secret, cases } = JSON.parse(readFileSync(0, 'utf8'));
const out = [];
for (const c of cases) {
  Object.assign(process.env, c.env);
  const answers = [];
  let leak = false;
  const refused = (e) => {
    leak ||= (inspect(e, { depth: 12, showHidden: true }) + e.stack).includes(secret);
    return e.name + ': ' + e.message;
  };
  try {
    const most = c.limits ?? { attempts: 1 };
    const deadlineMs = most.deadline === undefined ? undefined : most.deadline * 1000;
    const cl = new OpenAICompatible(c.base, 'm', { maxRetries: most.attempts ?? 2, timeoutMs: 5000, maxAnswerBytes: most.answer, maxHeaderBytes: most.headers, deadlineMs });
    for (let i = 0; i < c.chats; i += 1) {
      await cl.chat([new Message('user', 'x')]).then((r) => answers.push(['x', 'good'].includes(r.message.content) ? 'ok' : r.message.content), (e) => answers.push(refused(e)));
      await new Promise((resolve) => setTimeout(resolve, c.pause ?? 0));
    }
    cl.close();
  } catch (e) {
    answers.push(refused(e));
  }
  for (const name of Object.keys(c.env)) delete process.env[name];
  out.push({ answers, leak });
}
process.stdout.write(JSON.stringify(out));
`;

// ------------------------------------------------------------------------------------- the cases

/**
 * [name, variables, the way, options]. In a variable or a base `<p>` is the proxy's port, `<s>` the TLS
 * proxy's, `<t>` the TLS origin's and `<c>` the closed one. The base is `http://127.0.0.1:<c>`, so a
 * request that takes no proxy is `refused`.
 */
function specs() {
  const P = 'http://127.0.0.1:<p>';
  const S = 'https://127.0.0.1:<s>';
  const secure = { base: 'https://127.0.0.1:<t>' };
  const local = { base: 'http://localhost:<c>' };
  const named = { base: 'http://api.example.test:8080' };
  const six = { base: 'http://[::1]:<c>' };
  const exempt = (value, way, o) => [`NO_PROXY=${value}${o ? `, ${o.base.replace(/^https?:\/\//, '')}` : ''}`, { HTTP_PROXY: P, NO_PROXY: value }, way, o];
  return [
    // which variable
    ['HTTP_PROXY', { HTTP_PROXY: P }, 'proxy'],
    ['http_proxy', { http_proxy: P }, 'proxy'],
    ['http_proxy wins over HTTP_PROXY', { http_proxy: P, HTTP_PROXY: 'http://127.0.0.1:<c>' }, 'proxy'],
    ['an empty http_proxy takes HTTP_PROXY away', { HTTP_PROXY: P, http_proxy: '' }, 'refused'],
    ['ALL_PROXY', { ALL_PROXY: P }, 'proxy'],
    ['all_proxy', { all_proxy: P }, 'proxy'],
    ['HTTP_PROXY wins over ALL_PROXY', { ALL_PROXY: 'http://127.0.0.1:<c>', HTTP_PROXY: P }, 'proxy'],
    ['HTTPS_PROXY says nothing of an http base', { HTTPS_PROXY: P }, 'refused'],
    ['HTTP_PROXY says nothing of an https base', { HTTP_PROXY: 'http://127.0.0.1:<c>' }, 'origin', secure],
    ['a CGI script\'s HTTP_PROXY', { HTTP_PROXY: P, REQUEST_METHOD: 'GET' }, 'refused'],
    ['a CGI script\'s http_proxy', { http_proxy: P, REQUEST_METHOD: 'GET' }, 'proxy'],
    ['a proxy that is not there', { HTTP_PROXY: 'http://127.0.0.1:<c>' }, 'refused', named],
    // its address
    ['a proxy without a scheme', { HTTP_PROXY: '127.0.0.1:<p>' }, 'proxy'],
    ['a proxy with a slash and a space at its end', { HTTP_PROXY: `${P}/ ` }, 'proxy'],
    ['a proxy with an upper-case scheme', { HTTP_PROXY: 'HTTP://127.0.0.1:<p>' }, 'proxy'],
    ['a user and a password', { HTTP_PROXY: `http://u:${SECRET}@127.0.0.1:<p>` }, 'proxy'],
    ['an escaped password', { HTTP_PROXY: `http://u:%40${SECRET}%zz%E0%B8%81@127.0.0.1:<p>` }, 'proxy'],
    ['a password holding @', { HTTP_PROXY: `http://u:@${SECRET}@127.0.0.1:<p>` }, 'proxy'],
    ['a user alone', { HTTP_PROXY: 'http://u@127.0.0.1:<p>' }, 'proxy'],
    ['a password alone', { HTTP_PROXY: `http://:${SECRET}@127.0.0.1:<p>` }, 'proxy'],
    ['a refused password', { HTTP_PROXY: `http://refused:${SECRET}@127.0.0.1:<p>` }, '407'],
    ['a password, the proxy not there', { HTTP_PROXY: `http://u:${SECRET}@127.0.0.1:<c>` }, 'refused'],
    ['an https proxy', { HTTP_PROXY: S }, 'tls proxy'],
    ['an https proxy, a named base', { HTTP_PROXY: S }, 'tls proxy', named],
    // which hosts it leaves alone
    exempt('127.0.0.1', 'refused'),
    exempt('10.0.0.1', 'proxy'),
    exempt('*', 'refused'),
    exempt('example.test,*', 'refused'),
    exempt(' example.test , 127.0.0.1 ', 'refused'),
    exempt('127.0.0.1:<c>', 'refused'),
    exempt('127.0.0.1:1', 'proxy'),
    exempt('127.0.0.1/32', 'refused'),
    exempt('127.0.0.0/8', 'proxy'),
    exempt('0.0.1', 'refused'),
    exempt('.0.0.1', 'refused'),
    exempt('.127.0.0.1', 'proxy'),
    exempt('7.0.0.1', 'proxy'),
    exempt('localhost', 'refused', local),
    exempt('LOCALHOST', 'refused', local),
    exempt('localhost', 'proxy'),
    exempt('host', 'proxy', local),
    exempt('.localhost', 'proxy', local),
    exempt('example.org,ample.test,.api.example.test', 'proxy', named),
    exempt('http://127.0.0.1', 'refused'),
    exempt('https://127.0.0.1', 'proxy'),
    exempt('http://', 'refused'),
    exempt('::1', 'refused', six),
    // Not here: an IPv6 base that IS sent to a proxy. httpcore 1.0.9 writes its host without brackets
    // (`POST http://::1:80/`), which is no address; Node writes `[::1]`.
    ['no_proxy wins over NO_PROXY', { HTTP_PROXY: P, NO_PROXY: '*', no_proxy: 'example.test' }, 'proxy'],
    ['NO_PROXY and no proxy', { NO_PROXY: 'example.test' }, 'refused'],
    // CONNECT
    ['HTTPS_PROXY, an https base', { HTTPS_PROXY: P }, 'tunnel', secure],
    ['ALL_PROXY, an https base', { ALL_PROXY: P }, 'tunnel', secure],
    ['HTTPS_PROXY, a named https base', { HTTPS_PROXY: P }, 'tls', { base: 'https://api.example.test' }],
    ['CONNECT with a password', { HTTPS_PROXY: `http://u:${SECRET}@127.0.0.1:<p>` }, 'tunnel', secure],
    ['CONNECT refused', { HTTPS_PROXY: `http://refused:${SECRET}@127.0.0.1:<p>` }, 'failed', secure],
    ['CONNECT through an https proxy', { HTTPS_PROXY: S }, 'tunnel', secure],
    ['three chats through one tunnel', { HTTPS_PROXY: P }, 'tunnel', { ...secure, chats: 3 }],
    ['NO_PROXY, an https base', { HTTPS_PROXY: P, NO_PROXY: '127.0.0.1' }, 'origin', secure],
    ['an https proxy that is not there', { HTTPS_PROXY: 'http://127.0.0.1:<c>' }, 'refused', secure],
    ['a certificate nobody trusts, through CONNECT', { HTTPS_PROXY: P }, 'tls', { ...secure, untrusted: true }],
    ['a certificate nobody trusts, the proxy\'s', { HTTP_PROXY: S }, 'tls', { untrusted: true }],
    // what no client can be made with
    ['a SOCKS proxy', { ALL_PROXY: `socks5://u:${SECRET}@127.0.0.1:<p>` }, 'socks'],
    ['a SOCKS proxy for another scheme', { HTTPS_PROXY: 'socks5h://127.0.0.1:<p>' }, 'socks'],
    ['a SOCKS proxy under NO_PROXY=*', { ALL_PROXY: 'socks5://127.0.0.1:<p>', NO_PROXY: '*' }, 'refused'],
    ['a proxy with an unknown scheme', { HTTP_PROXY: `ftp://u:${SECRET}@127.0.0.1:<p>` }, 'address'],
    ['a password holding a slash', { HTTP_PROXY: `http://u:${SECRET}/x@127.0.0.1:<p>` }, 'address'],
    ['a proxy address that is none', { HTTP_PROXY: 'http://999.0.0.1:<p>' }, 'address'],
    exempt('[::1]', 'address'),
  ].map(([name, env, way, o = {}]) => ({ name, env, way, base: 'http://127.0.0.1:<c>', chats: 1, untrusted: false, ...o }));
}

const WAYS = {
  refused: 'TransportError: chat failed after 1 attempts: connection refused',
  failed: 'TransportError: chat failed after 1 attempts: the connection failed',
  tls: 'TransportError: chat failed after 1 attempts: TLS failure',
  407: "APIError: API error 407: 'no'",
  socks: 'BantamError: SOCKS proxies are not supported: HTTP_PROXY, HTTPS_PROXY and ALL_PROXY must name an http:// or https:// proxy',
  address: 'BantamError: a proxy variable (HTTP_PROXY, HTTPS_PROXY, ALL_PROXY or NO_PROXY) holds an address that cannot be read',
};

/** The word of `specs` for what a side did. */
function wayOf(side) {
  const said = side.answers.find((answer) => answer !== 'ok');
  if (said !== undefined) return Object.keys(WAYS).find((way) => WAYS[way] === said) ?? said;
  const ways = new Set(side.requests.map((r) => (r.tunnel === null ? r.at : 'tunnel')));
  return [...ways].join(' + ');
}

function start(root) {
  const [script, log, material] = ['stub.mjs', 'requests.jsonl', 'certificate.json'].map((name) => join(root, name));
  const made = selfSigned();
  writeFileSync(script, STUB);
  writeFileSync(log, '');
  writeFileSync(material, JSON.stringify(made), { mode: 0o600 });
  writeFileSync(join(root, 'trusted.crt'), made.cert);
  const child = spawn(process.execPath, [script, log, material], { stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((resolve, reject) => {
    let said = '';
    child.on('error', reject);
    child.on('exit', (code) => reject(new Error(`g11_j99_proxy: the stub ended (${code})`)));
    child.stdout.on('data', (data) => {
      said += data;
      if (said.includes('\n')) resolve({ child, log, ports: JSON.parse(said) });
    });
  });
}

/** `runs(command, args, input, env)` per side and trust; what each client answered and what arrived. */
async function observe(ctx, root, bareEnv, all) {
  const driver = join(root, 'driver.mjs');
  writeFileSync(driver, DRIVER);
  const stub = await start(root);
  const put = (text) => text.replace(/<([pstc])>/g, (_, port) => stub.ports[port]);
  const hide = (value) => JSON.parse(Object.entries(stub.ports).reduce((text, [name, port]) => text.replace(new RegExp(`:${port}(?!\\d)`, 'g'), `:<${name}>`), JSON.stringify(value)));
  const seen = { py: [], node: [] };
  try {
    for (const untrusted of [false, true]) {
      const trusted = untrusted ? {} : { SSL_CERT_FILE: join(root, 'trusted.crt'), NODE_EXTRA_CA_CERTS: join(root, 'trusted.crt') };
      const env = bareEnv(join(root, 'home'), trusted);
      const chosen = all.map((spec, i) => ({ spec, i })).filter(({ spec }) => spec.untrusted === untrusted);
      for (const [side, command, args] of [['py', ctx.python, [REF]], ['node', process.execPath, [driver, join(ctx.runtimeTs, 'dist', 'client.js')]]]) {
        const offset = side === 'py' ? 0 : all.length;
        const cases = chosen.map(({ spec, i }) => ({ env: Object.fromEntries(Object.entries(spec.env).map(([k, v]) => [k, put(v)])), base: `${put(spec.base)}/k${i + offset}/v1`, chats: spec.chats }));
        const r = spawnSync(command, args, { input: JSON.stringify({ secret: SECRET, cases }), env, timeout: 300_000, maxBuffer: 64 << 20 });
        if (r.error || r.status !== 0) throw new Error(`g11_j99_proxy: ${side} failed: ${r.error?.message ?? ''}${r.stderr}`);
        const answers = JSON.parse(r.stdout.toString('utf8'));
        chosen.forEach(({ i }, j) => (seen[side][i] = answers[j]));
      }
    }
  } finally {
    stub.child.removeAllListeners('exit');
    stub.child.kill('SIGTERM');
  }
  const rows = readFileSync(stub.log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
  return all.map((_, i) =>
    Object.fromEntries(['py', 'node'].map((side) => {
      const k = i + (side === 'py' ? 0 : all.length);
      const mine = rows.filter((row) => Number(row.k) === k);
      // A tunnel is numbered within its case.
      const numbers = [...new Set(mine.flatMap((row) => (row.tunnel === null ? [] : [row.tunnel.n])))];
      const requests = mine.map(({ at, request, tunnel }) => ({ at, request: { ...request, line: request.line.replace(`/k${k}/`, '/<k>/') }, tunnel: tunnel && { ...tunnel, n: numbers.indexOf(tunnel.n) } }));
      return [side, hide({ ...seen[side][i], requests })];
    })));
}

export async function proxyCases(ctx, root, bareEnv) {
  mkdirSync(join(root, 'home'), { recursive: true });
  const all = specs();
  const observed = await observe(ctx, root, bareEnv, all);
  const cases = all.flatMap((spec, i) => [
    { name: `L13: ${spec.name}`, kind: 'json', expected: observed[i].py, actual: observed[i].node },
    ...['py', 'node'].map((side) => ({ name: `LITERAL: L13: ${spec.name}: the way, and no password said (${side})`, kind: 'json', expected: { way: spec.way, leak: false }, actual: { way: wayOf(observed[i][side]), leak: observed[i][side].leak } })),
  ]);
  return { cases, notes: [`L13 (J105-PT99): ${all.length} proxy and NO_PROXY specs, each an equality and a literal per side; loopback proxy, TLS proxy and TLS origin`] };
}
