/**
 * The connections of the client on a Node that looks for unread bytes before it sends a request
 * (nodejs/node#68144: 22.24, 24.24, 26.15). The client runs in a process of its own and is kept busy
 * where another program's work would keep it busy, so that the bytes have come when Node looks.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createSecure } from 'node:https';
import { connect } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { selfSigned } from '../../tools/conformance/lib/g11_j99_proxy.mjs';

const OK = '{"choices":[{"message":{"content":"x"}}]}';
const CLIENT = new URL('../dist/client.js', import.meta.url).href;

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));

/** What `chats` chats of one client answer. `slow` is run first and has `busy(ms)`. */
function chats(base, count, slow, env = {}) {
  const script = `
    import http from 'node:http';
    import tls from 'node:tls';
    import { createRequire } from 'node:module';
    const busy = (ms) => { const until = performance.now() + ms; while (performance.now() < until); };
    ${slow}
    const { OpenAICompatible, Message } = await import(${JSON.stringify(CLIENT)});
    const client = new OpenAICompatible(${JSON.stringify(base)}, 'm', { maxRetries: 1, timeoutMs: 10000 });
    const said = [];
    for (let i = 0; i < ${count}; i += 1) {
      said.push(await client.chat([new Message('user', 'x')]).then((r) => r.message.content, (e) => e.message));
    }
    client.close();
    console.log(JSON.stringify(said));`;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(JSON.parse(out)) : reject(new Error(err))));
  });
}

test('a new tunnel whose handshake has been answered already carries its request', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'client-tunnel-'));
  const { cert, key } = selfSigned();
  const trusted = path.join(dir, 'trusted.crt');
  fs.writeFileSync(trusted, cert);
  const origin = createSecure({ cert, key }, (req, res) => req.resume().on('end', () => res.end(OK)));
  const to = await listen(origin);
  let tunnels = 0;
  const proxy = createServer().on('connect', (req, socket, head) => {
    tunnels += 1;
    const up = connect(to, '127.0.0.1', () => {
      socket.write('HTTP/1.1 200 Connection established\r\n\r\n');
      up.write(head);
      up.pipe(socket).pipe(up);
    });
    for (const side of [up, socket]) side.on('error', () => side.destroy());
  });
  const at = await listen(proxy);
  t.after(() => {
    proxy.close();
    origin.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const slow = `
    const real = tls.connect;
    createRequire(import.meta.url)('node:tls').connect = (...args) => { const stream = real(...args); busy(100); return stream; };`;
  const said = await chats(`https://127.0.0.1:${to}`, 3, slow, { HTTPS_PROXY: `http://127.0.0.1:${at}`, NODE_EXTRA_CA_CERTS: trusted });
  assert.deepEqual(said, ['x', 'x', 'x']);
  assert.equal(tunnels, 1, 'one tunnel carries all three');
});

test('a kept connection that the server closes as a request takes it is replaced', async (t) => {
  let connections = 0;
  const server = createServer({ keepAliveTimeout: 60_000 }, (req, res) => {
    req.resume().on('end', () => {
      res.end(OK);
      setTimeout(() => req.socket.end(), 30);
    });
  }).on('connection', () => (connections += 1));
  const port = await listen(server);
  t.after(() => server.close());
  // Between the agent's own look at the kept connection and the one before the request is sent.
  const slow = `
    const real = http.ClientRequest.prototype.onSocket;
    http.ClientRequest.prototype.onSocket = function (...args) { if (this.reusedSocket) busy(150); return real.apply(this, args); };`;
  assert.deepEqual(await chats(`http://127.0.0.1:${port}`, 3, slow), ['x', 'x', 'x']);
  assert.equal(connections, 3);
});
