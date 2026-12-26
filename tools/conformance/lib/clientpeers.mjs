/**
 * What the model client does with a peer or an address that is out of the ordinary (#316 J105-PT110).
 * `llm-client` runs every case on both runtimes: a chat or more with one client and no second attempt.
 * A case is an equality of the two sides and a literal of what they answer and what the peer was sent.
 *
 * - PEERS: a TCP (or TLS) server that writes bytes no HTTP server library would. A request is sent
 *   again only where not one byte of an answer came; an odd but good answer is taken; a connection
 *   whose next bytes could belong to nobody's request is not used again.
 * - LIMITS: the same peers under small limits: the last answer that is taken and the first that is not,
 *   each refused in one sentence, asked for once, and its connection closed.
 * - ADDRESSES: base URLs and proxies no request can be sent to are one refusal, and no error, field,
 *   traceback or log line of either runtime holds a password.
 *
 * ISOLATION. Every address is 127.0.0.1; a refused one is never looked up.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { DRIVER, REF, selfSigned } from './g11_j99_proxy.mjs';

const SECRET = 'PEERSECRETMARK';
const LIMIT = 100 * 1024;

/**
 * The plans by name, `(write, n, socket)` for the n-th request of a connection: `write` answers. As
 * source, for the peer is its own process (the harness waits in `spawnSync`).
 */
const PEER = `
import { appendFileSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { createServer as createSecure } from 'node:tls';
import { deflateSync, gzipSync } from 'node:zlib';
const [log, material] = process.argv.slice(2);
const LIMIT = ${LIMIT};
const body = (content) => '{"choices":[{"message":{"content":"' + content + '"}}]}';
const OK = body('good');
const head = (more = '', length = OK.length) => 'HTTP/1.1 200 OK\\r\\n' + more + 'Content-Length: ' + length + '\\r\\n\\r\\n';
const good = head() + OK;
const chunked = (more = '') => 'HTTP/1.1 200 OK\\r\\n' + more + 'Transfer-Encoding: chunked\\r\\n\\r\\n' + OK.length.toString(16) + '\\r\\n' + OK + '\\r\\n0\\r\\n\\r\\n';
const poison = head('', body('POISON').length) + body('POISON');
const padded = (size) => { const bare = head('X: \\r\\n').length; return head('X: ' + 'a'.repeat(size - bare) + '\\r\\n') + OK; };
const second = (then) => (s, n) => (n === 1 ? s.write(good) : then(s));
const slowly = (s, text) => { let at = 0; s.setNoDelay(true); const step = () => { if (at < text.length) s.write(text[at++], () => setTimeout(step, 0)); }; step(); };
const filled = (size) => OK + ' '.repeat(size - OK.length);
const coded = (names, bytes) => Buffer.concat([Buffer.from(head('Content-Encoding: ' + names + '\\r\\n', bytes.length)), bytes]);
const often = (s, text, ms) => { const at = setInterval(() => s.write(text), ms); s.on('close', () => clearInterval(at)); };
const flood = (s, text) => { const more = () => { while (!s.destroyed && s.write(text)); }; s.on('drain', more); more(); };
const plans = {
  whole: (s) => s.write(head('', 2000 - head('', 1000).length) + filled(2000 - head('', 1000).length)),
  wholeplus: (s) => s.write(head('', 2001 - head('', 1000).length) + filled(2001 - head('', 1000).length)),
  endless: (s) => { s.write('HTTP/1.1 200 OK\\r\\n\\r\\n'); flood(s, 'x'.repeat(65536)); },
  endlesschunks: (s) => { s.write('HTTP/1.1 200 OK\\r\\nTransfer-Encoding: chunked\\r\\n\\r\\n'); flood(s, '1\\r\\nx\\r\\n'.repeat(1000)); },
  endlessfault: (s) => { s.write('HTTP/1.1 500 X\\r\\n\\r\\n'); flood(s, 'x'.repeat(65536)); },
  endlesshints: (s) => flood(s, 'HTTP/1.1 103 Early Hints\\r\\n\\r\\n'),
  endlesstrailers: (s) => { s.write(chunked().slice(0, -2)); flood(s, 'X: y\\r\\n'.repeat(1000)); },
  endlessextension: (s) => { s.write('HTTP/1.1 200 OK\\r\\nTransfer-Encoding: chunked\\r\\n\\r\\n1;'); flood(s, 'x'.repeat(65536)); },
  gz: (s) => s.write(coded('gzip', gzipSync(filled(2000)))),
  gzplus: (s) => s.write(coded('gzip', gzipSync(filled(2001)))),
  deflated: (s) => s.write(coded('deflate', deflateSync(filled(2000)))),
  deflatedplus: (s) => s.write(coded('deflate', deflateSync(filled(2001)))),
  layers: (s) => s.write(coded('gzip, deflate', deflateSync(gzipSync(filled(2000))))),
  layersplus: (s) => s.write(coded('gzip, gzip', gzipSync(gzipSync(filled(9000000))))),
  fivecodings: (s) => s.write(coded('gzip, x, x, x, x', gzipSync(OK))),
  sixcodings: (s) => s.write(coded('gzip, x, x, x, x, x', gzipSync(OK))),
  headers: (s) => s.write(padded(1000)),
  headersplus: (s) => s.write(padded(1001)),
  dripbody: (s) => { s.write('HTTP/1.1 200 OK\\r\\n\\r\\n'); often(s, ' ', 30); },
  driphead: (s) => { s.write('HTTP/1.1 200 OK\\r\\n'); often(s, 'X: y\\r\\n', 30); },
  driphints: (s) => often(s, 'HTTP/1.1 100 Continue\\r\\n\\r\\n', 30),
  silence: () => {},
  commas: (s) => { const text = '{"choices":[{"message":{"content":"good"}}],"x":"' + ',['.repeat(700000) + '"}'; s.write(head('', text.length) + text); },
  lists: (s) => { const text = '{"choices":[{"message":{"content":"good"}}],"x":[' + '[],'.repeat(700000) + '1]}'; s.write(head('', text.length) + text); },
  good: (s) => s.write(good),
  nothing: second((s) => s.destroy()),
  end: second((s) => s.end()),
  halfline: second((s) => s.end('HTTP/1.1 20')),
  onebyte: second((s) => s.end('H')),
  halfhead: second((s) => s.end('HTTP/1.1 200 OK\\r\\nContent-Type: app')),
  interim: second((s) => s.end('HTTP/1.1 100 Continue\\r\\n\\r\\n')),
  halfbody: second((s) => s.end(good.slice(0, -5))),
  hints: (s) => s.write('HTTP/1.1 103 Early Hints\\r\\nLink: x\\r\\n\\r\\nHTTP/1.1 100 Continue\\r\\n\\r\\n' + good),
  slow: (s) => slowly(s, 'HTTP/1.1 103 Early Hints\\r\\n\\r\\n' + chunked('X: y\\r\\n')),
  big: (s) => s.write(padded(20000)),
  atlimit: (s) => s.write(padded(LIMIT)),
  overlimit: (s) => s.write(padded(LIMIT + 1)),
  chunked: (s) => s.write(chunked()),
  both: (s) => s.write(chunked('Content-Length: 5\\r\\n')),
  bothafter: (s) => s.write(chunked().replace('chunked\\r\\n', 'chunked\\r\\ncontent-LENGTH: 5\\r\\n')),
  bothpoison: (s) => s.write(chunked('Content-Length: 5\\r\\n') + poison),
  bothtwice: (s) => s.write(chunked('Content-Length: 5\\r\\nContent-Length: 6\\r\\n')),
  lengths: (s) => s.write(head('Content-Length: 5\\r\\n') + OK),
  junk: (s) => s.write(good + 'JUNK'),
  poison: (s) => s.write(good + poison),
  chunkedpoison: (s) => s.write(chunked() + chunked().replace('good', 'evil')),
  hintspoison: (s) => s.write('HTTP/1.1 103 Early Hints\\r\\n\\r\\n' + good + poison),
  hintsboth: (s) => s.write('HTTP/1.1 103 Early Hints\\r\\n\\r\\n' + chunked('Content-Length: 5\\r\\n')),
  hiddenpoison: (s) => s.write('HTTP/1.1 304 Not Modified\\r\\nContent-Length: ' + poison.length + '\\r\\n\\r\\n' + poison),
  latepoison: (s) => { s.write(good); setTimeout(() => s.write(poison), 40); },
  badheader: (s) => s.write(head('X y z\\r\\n') + OK),
};
const serve = (at) => (s) => {
  const id = at + (count += 1);
  let n = 0;
  let held = '';
  s.on('error', () => {});
  s.on('data', (data) => {
    held += data.toString('latin1');
    for (;;) {
      const end = held.indexOf('\\r\\n\\r\\n');
      const size = end < 0 ? 0 : end + 4 + Number(/content-length: (\\d+)/i.exec(held)[1]);
      if (end < 0 || held.length < size) return;
      const line = held.slice(0, held.indexOf('\\r\\n'));
      const authorization = /\\r\\nauthorization: ([^\\r]*)/i.exec(held)[1];
      held = held.slice(size);
      // Nobody's: a side that sent a request it should have refused.
      const [, k, plan] = /\\/k(\\d+)\\/(\\w+)/.exec(line) ?? [null, -1, 'good'];
      appendFileSync(log, JSON.stringify({ k: Number(k), id, authorization }) + '\\n');
      plans[plan](s, (n += 1));
    }
  });
};
let count = 0;
const { cert, key } = JSON.parse(readFileSync(material, 'utf8'));
const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const closed = createServer();
const c = await listen(closed);
await new Promise((resolve) => closed.close(resolve));
const ports = { p: await listen(createServer(serve('tcp'))), t: await listen(createSecure({ cert, key }, serve('tls'))), c };
process.stdout.write(JSON.stringify(ports) + '\\n');
process.on('SIGTERM', () => process.exit(0));
`;

const failed = (words) => `TransportError: chat failed after 1 attempts: ${words}`;
const LOST = failed('connection lost');
const OTHER = failed('the connection failed');
const TOO_LARGE = 'TransportError: chat failed: the answer takes more than 2000 bytes, as it came or unpacked';
const HEADERS = (most) => `TransportError: chat failed: the headers of the answer take more than ${most} bytes`;
const DEADLINE = 'TransportError: chat failed: the answer was not complete after 0.4 seconds';
const ADDRESS =
  'BantamError: the model endpoint URL cannot be read: check its host and port, and write / ? # % and @ in a user name or password as ' +
  '%2F %3F %23 %25 and %40; nothing was sent';
const PROXY = 'BantamError: a proxy variable (HTTP_PROXY, HTTPS_PROXY, ALL_PROXY or NO_PROXY) holds an address that cannot be read';
const SCHEME = 'BantamError: the model endpoint URL must start with http:// or https://';

/** [plan, the answers of its chats, how many requests each connection got]. */
const PEERS = [
  ['good', ['ok', 'ok', 'ok'], [3]],
  ['nothing', ['ok', 'ok', 'ok'], [2, 2, 1]],
  ['end', ['ok', 'ok', 'ok'], [2, 2, 1]],
  ['halfline', ['ok', LOST, 'ok'], [2, 1]],
  ['onebyte', ['ok', LOST, 'ok'], [2, 1]],
  ['halfhead', ['ok', LOST, 'ok'], [2, 1]],
  ['interim', ['ok', LOST, 'ok'], [2, 1]],
  ['halfbody', ['ok', LOST, 'ok'], [2, 1]],
  ['hints', ['ok', 'ok', 'ok'], [3]],
  ['slow', ['ok', 'ok', 'ok'], [3]],
  ['big', ['ok', 'ok', 'ok'], [3]],
  ['atlimit', ['ok', 'ok', 'ok'], [3]],
  ['overlimit', Array(3).fill(HEADERS(LIMIT)), [1, 1, 1]],
  ['chunked', ['ok', 'ok', 'ok'], [3]],
  ['both', ['ok', 'ok', 'ok'], [1, 1, 1]],
  ['bothafter', ['ok', 'ok', 'ok'], [1, 1, 1]],
  ['bothpoison', ['ok', 'ok', 'ok'], [1, 1, 1]],
  ['bothtwice', [OTHER, OTHER, OTHER], [1, 1, 1]],
  ['lengths', [OTHER, OTHER, OTHER], [1, 1, 1]],
  ['junk', ['ok', 'ok', 'ok'], [1, 1, 1]],
  ['poison', ['ok', 'ok', 'ok'], [1, 1, 1]],
  ['chunkedpoison', ['ok', 'ok', 'ok'], [1, 1, 1]],
  ['hintspoison', ['ok', 'ok', 'ok'], [1, 1, 1]],
  ['hintsboth', ['ok', 'ok', 'ok'], [1, 1, 1]],
  // A 304 has no body, whatever length it says.
  ['hiddenpoison', Array(3).fill("APIError: API error 304: ''"), [1, 1, 1]],
  ['latepoison', ['ok', 'ok', 'ok'], [1, 1, 1]],
  ['badheader', [OTHER, OTHER, OTHER], [1, 1, 1]],
];

/** [plan, limits, the answer of each of two chats, whether they share a connection]; a second attempt is allowed. */
const SIZE = { answer: 2000 };
const TIME = { deadline: 0.4 };
const LIMITS = [
  ['whole', SIZE, 'ok', true],
  ['wholeplus', SIZE, TOO_LARGE],
  ['endless', SIZE, TOO_LARGE],
  ['endlesschunks', SIZE, TOO_LARGE],
  ['endlessfault', SIZE, TOO_LARGE],
  ['endlesshints', SIZE, TOO_LARGE],
  ['endlesstrailers', {}, HEADERS(LIMIT)],
  ['endlessextension', {}, HEADERS(LIMIT)],
  ['gz', SIZE, 'ok', true],
  ['gzplus', SIZE, TOO_LARGE],
  ['deflated', SIZE, 'ok', true],
  ['deflatedplus', SIZE, TOO_LARGE],
  ['layers', SIZE, 'ok', true],
  ['layersplus', { answer: 100000 }, TOO_LARGE.replace('2000', '100000')],
  ['fivecodings', {}, 'ok', true],
  ['sixcodings', { attempts: 1 }, failed('the answer could not be decompressed'), true],
  ['headers', { headers: 1000 }, 'ok', true],
  ['headersplus', { headers: 1000 }, HEADERS(1000)],
  ['overlimit', { headers: 2 * LIMIT }, HEADERS(LIMIT)],
  ['dripbody', TIME, DEADLINE],
  ['driphead', TIME, DEADLINE],
  ['driphints', TIME, DEADLINE],
  ['silence', TIME, DEADLINE],
  ['good', TIME, 'ok', true],
  ['commas', {}, 'ok', true],
  ['lists', {}, 'BantamError: chat response holds more than 1000000 values, so this refuses to read it', true],
];

/** [name, base, the answer]. `<p>` is the peer's port, `<c>` a closed one. */
const ADDRESSES = [
  ['a port out of range', `http://u:${SECRET}@127.0.0.1:65536`, ADDRESS],
  ['port 0', `http://u:${SECRET}@127.0.0.1:0`, ADDRESS],
  ['a port that is no number', `http://u:${SECRET}@127.0.0.1:x`, ADDRESS],
  ['a signed port', `http://u:${SECRET}@127.0.0.1:+<p>`, ADDRESS],
  ['a space in the host', `http://u:${SECRET}@bad host`, ADDRESS],
  ['no host', `http://u:${SECRET}@`, ADDRESS],
  ['no host, a port', `http://u:${SECRET}@:<p>`, ADDRESS],
  ['a third slash', `http:///u:${SECRET}@127.0.0.1:<p>`, ADDRESS],
  ['an open bracket', `http://u:${SECRET}@[::1`, ADDRESS],
  ['an IPv6 address that is none', `http://u:${SECRET}@[1::2::3]`, ADDRESS],
  ['an IPv4 address that is none', `http://u:${SECRET}@127.0.0.256`, ADDRESS],
  ['an empty label', `http://u:${SECRET}@a..b`, ADDRESS],
  ['a name IDNA refuses', `http://u:${SECRET}@a\u200b\u2060\uffff.test`, ADDRESS],
  ['a newline', `http://u:${SECRET}@127.0.0.1:<p>\n`, ADDRESS],
  ['a lone surrogate', `http://u:${SECRET}\ud800@127.0.0.1:<p>`, ADDRESS],
  ['a password holding /', `http://u:${SECRET}/x@127.0.0.1:<p>`, ADDRESS],
  ['a password holding ?', `http://u:${SECRET}?x@127.0.0.1:<p>`, ADDRESS],
  ['a password holding #', `http://u:${SECRET}#x@127.0.0.1:<p>`, ADDRESS],
  ['a password holding # after digits', `http://u:12#${SECRET}@127.0.0.1:<p>`, ADDRESS],
  ['another scheme', `ftp://u:${SECRET}@127.0.0.1:<p>`, SCHEME],
  ['nobody there', `http://u:${SECRET}@127.0.0.1:<c>`, failed('connection refused')],
  ['nobody there, TLS', `https://u:${SECRET}@127.0.0.1:<c>`, failed('connection refused')],
];

/** [name, the password as the URL spells it, the password sent]: these are read, on START too. */
const PASSWORDS = [
  ['@', `${SECRET}@x`, `${SECRET}@x`],
  ['%', `${SECRET}%`, `${SECRET}%`],
  ['a bad escape', `${SECRET}%zz`, `${SECRET}%zz`],
  ['a space', `${SECRET} x`, `${SECRET} x`],
  [':', `${SECRET}:x`, `${SECRET}:x`],
  ['a backslash', `${SECRET}\\x`, `${SECRET}\\x`],
  ['Thai', `${SECRET}ไ`, `${SECRET}ไ`],
  ['the escapes the refusal names', `${SECRET}%2F%3F%23%25%40`, `${SECRET}/?#%@`],
];

const PROXIES = [
  ['a port out of range', `http://u:${SECRET}@127.0.0.1:65536`],
  ['a password cut at /, digits before it', `http://u:99999/${SECRET}@127.0.0.1:<p>`],
  ['no host', `http://u:${SECRET}@`],
  ['a space in the host', `http://u:${SECRET}@bad host:<p>`],
  ['a password holding #', `http://u:${SECRET}#x@127.0.0.1:<p>`],
];

function specs() {
  const peers = ['p', 't'].flatMap((at) =>
    PEERS.map(([plan, answers, connections]) => ({
      name: `${at === 't' ? 'TLS peer' : 'peer'}: ${plan}`,
      base: `${at === 't' ? 'https' : 'http'}://127.0.0.1:<${at}>/k<k>/${plan}`,
      // The poison comes 40 ms after the answer, between two chats.
      pause: plan === 'latepoison' ? 500 : 0,
      expected: { answers, connections, leak: false },
    })));
  const limits = ['p', 't'].flatMap((at) =>
    LIMITS.map(([plan, limit, said, shared]) => ({
      name: `${at === 't' ? 'TLS ' : ''}limit ${JSON.stringify(limit)}: ${plan}`,
      base: `${at === 't' ? 'https' : 'http'}://127.0.0.1:<${at}>/k<k>/${plan}`,
      chats: 2,
      limits: limit,
      expected: { answers: [said, said], connections: shared ? [2] : [1, 1], leak: false },
    })));
  const basic = (password) => `Basic ${Buffer.from(`u:${password}`, 'utf8').toString('base64')}`;
  return [
    ...peers,
    ...limits,
    ...ADDRESSES.map(([name, base, said]) => ({ name: `address: ${name}`, base, expected: { answers: [said, said, said], connections: [], leak: false } })),
    ...PASSWORDS.map(([name, spelt, sent]) => ({
      name: `a password holding ${name}`,
      base: `http://u:${spelt}@127.0.0.1:<p>/k<k>/good`,
      expected: { answers: ['ok', 'ok', 'ok'], connections: [3], leak: false },
      authorization: basic(sent),
    })),
    ...PROXIES.map(([name, proxy]) => ({ name: `proxy: ${name}`, base: 'http://127.0.0.1:<c>', env: { HTTP_PROXY: proxy }, expected: { answers: [PROXY], connections: [], leak: false } })),
  ];
}

function start(root) {
  const [script, log, material] = ['peer.mjs', 'peer.jsonl', 'peer.json'].map((name) => join(root, name));
  const made = selfSigned();
  writeFileSync(script, PEER);
  writeFileSync(log, '');
  writeFileSync(material, JSON.stringify(made), { mode: 0o600 });
  writeFileSync(join(root, 'peer.crt'), made.cert);
  const child = spawn(process.execPath, [script, log, material], { stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((resolve, reject) => {
    let said = '';
    child.on('error', reject);
    child.on('exit', (code) => reject(new Error(`clientpeers: the peer ended (${code})`)));
    child.stdout.on('data', (data) => {
      said += data;
      if (said.includes('\n')) resolve({ child, log, ports: JSON.parse(said) });
    });
  });
}

/** Every spec on both sides; `bareEnv(home, extra)` makes the environment of a side. */
export async function peerCases(ctx, root, bareEnv) {
  mkdirSync(join(root, 'home'), { recursive: true });
  const all = specs();
  const driver = join(root, 'peer-driver.mjs');
  writeFileSync(driver, DRIVER);
  const peer = await start(root);
  const seen = {};
  try {
    const env = bareEnv(join(root, 'home'), { SSL_CERT_FILE: join(root, 'peer.crt'), NODE_EXTRA_CA_CERTS: join(root, 'peer.crt') });
    for (const [side, offset, command, args] of [['py', 0, ctx.python, [REF]], ['node', all.length, process.execPath, [driver, join(ctx.runtimeTs, 'dist', 'client.js')]]]) {
      const put = (text, i) => text.replace(/<([ptc])>/g, (_, port) => peer.ports[port]).replace('<k>', i + offset);
      const cases = all.map((spec, i) => ({ base: put(spec.base, i), chats: spec.chats ?? 3, limits: spec.limits ?? { attempts: 1 }, pause: spec.pause ?? 0, env: Object.fromEntries(Object.entries(spec.env ?? {}).map(([k, v]) => [k, put(v, i)])) }));
      const r = spawnSync(command, args, { input: JSON.stringify({ secret: SECRET, cases }), env, timeout: 300_000, maxBuffer: 64 << 20 });
      if (r.error || r.status !== 0) throw new Error(`clientpeers: ${side} failed: ${r.error?.message ?? ''}${r.stderr}`);
      const answers = JSON.parse(r.stdout.toString('utf8'));
      const streams = r.stderr.toString('utf8').includes(SECRET);
      const rows = readFileSync(peer.log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
      seen[side] = all.map((spec, i) => {
        const mine = rows.filter((row) => row.k === i + offset);
        const ids = [...new Set(mine.map((row) => row.id))];
        return {
          answers: answers[i].answers,
          connections: ids.map((id) => mine.filter((row) => row.id === id).length),
          leak: answers[i].leak || streams,
          ...(spec.authorization === undefined ? {} : { authorization: [...new Set(mine.map((row) => row.authorization))] }),
        };
      });
    }
  } finally {
    peer.child.removeAllListeners('exit');
    peer.child.kill('SIGTERM');
  }
  const cases = all.flatMap((spec, i) => {
    const expected = { ...spec.expected, ...(spec.authorization === undefined ? {} : { authorization: [spec.authorization] }) };
    return [
      { name: `PT110: ${spec.name}`, kind: 'json', expected: seen.py[i], actual: seen.node[i] },
      ...['py', 'node'].map((side) => ({ name: `LITERAL: PT110: ${spec.name} (${side})`, kind: 'json', expected, actual: seen[side][i] })),
    ];
  });
  return { cases, notes: [`PT110: ${all.length} odd peers and limits (TCP and TLS), addresses, passwords and proxies, each an equality and a literal per side`] };
}
