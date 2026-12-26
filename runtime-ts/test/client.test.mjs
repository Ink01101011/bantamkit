/**
 * Node's OpenAI-compatible client (#206 Task 3): the in-runtime half.
 *
 * `client.ts` is the source of both runtimes (#316 J105-PT30) and the live differential between
 * the two is `tools/conformance/suites/llm-client.mjs`. This file pins the same properties
 * against TYPED literals — the request bytes, the header, the retry count, the sentences —
 * so a change made to both runtimes alike (which a differential cannot see) is still red
 * here.
 *
 * Every server is an in-process `node:http` stub on 127.0.0.1. Nothing reaches a real
 * endpoint. The backoff is replaced through the `sleep` seam, so the retry tests record
 * the waits rather than spend them (Python's tests monkeypatch `time.sleep` the same way).
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { test } from 'node:test';
import { format, inspect } from 'node:util';
import { gzipSync } from 'node:zlib';

import { TokenBudget } from '../dist/budget.js';
import { BantamError } from '../dist/errors.js';
import { pyToolNames } from '../dist/evalseams.js';
import { ADDRESS_REFUSAL, API_KEY_REFUSAL, APIError, BASE_URL_REFUSAL, Message, OpenAICompatible, PROXY_REFUSALS, ToolCall, TransportError, Usage } from '../dist/client.js';

/**
 * A stub that records every raw request and answers from `respond(req, body, n)`, which
 * returns `[status, bodyText, headers?]` or the string `'hangup'`.
 */
async function stub(respond) {
  const seen = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      seen.push({ method: req.method, url: req.url, headers: req.headers, body });
      const out = respond(req, body.toString('utf8'), seen.length);
      if (out === 'hangup') {
        req.socket.destroy();
        return;
      }
      const [status, text, headers = {}] = out;
      res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
      res.end(text);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return { base: `http://127.0.0.1:${port}`, seen, close: () => new Promise((r) => server.close(r)) };
}

const OK = JSON.stringify({
  choices: [{ message: { role: 'assistant', content: 'drafted' }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 12, completion_tokens: 3 },
});

const noSleep = (log) => async (ms) => {
  log.push(ms);
};

test('the request: path, bearer header, content type and the exact body bytes', async () => {
  const s = await stub(() => [200, OK]);
  try {
    const c = new OpenAICompatible(`${s.base}/v9/`, 'm');
    const r = await c.chat([
      new Message('system', 'be brief'),
      new Message('user', 'héllo "q" \u0001 🐔'),
    ]);
    assert.equal(s.seen.length, 1);
    const q = s.seen[0];
    assert.equal(q.method, 'POST');
    // `base_url.rstrip("/")` and then `/chat/completions` — not `/v1/...`.
    assert.equal(q.url, '/v9/chat/completions');
    assert.equal(q.headers.authorization, 'Bearer none');
    assert.equal(q.headers['content-type'], 'application/json');
    // httpx's `json=`: compact separators, ensure_ascii=False, C0 as \u00XX, keys in
    // `to_wire` order (role before content) whatever order the caller wrote them in.
    assert.equal(
      q.body.toString('utf8'),
      '{"model":"m","messages":[{"role":"system","content":"be brief"},' +
        '{"role":"user","content":"héllo \\"q\\" \\u0001 🐔"}]}',
    );
    assert.equal(Number(q.headers['content-length']), q.body.length);
    assert.deepEqual(r.message, new Message('assistant', 'drafted'));
    assert.deepEqual(r.usage, new Usage(12, 3, 'stop', 'UNCHECKED'));
  } finally {
    await s.close();
  }
});

test('seed and response_format follow messages, in that order; an api key is sent as given', async () => {
  const s = await stub(() => [200, OK]);
  try {
    const c = new OpenAICompatible(s.base, 'm', { apiKey: 'sk-test', seed: 7 });
    await c.chat([new Message('user', null)], { response_format: { type: 'json_object' } });
    assert.equal(s.seen[0].headers.authorization, 'Bearer sk-test');
    assert.equal(
      s.seen[0].body.toString('utf8'),
      '{"model":"m","messages":[{"role":"user","content":null}],"seed":7,"response_format":{"type":"json_object"}}',
    );
  } finally {
    await s.close();
  }
});

test('a 500 is retried maxRetries times with 0.5 s then 1 s between, then TransportError', async () => {
  const s = await stub(() => [500, 'boom']);
  const sleeps = [];
  try {
    const c = new OpenAICompatible(s.base, 'm', { sleep: noSleep(sleeps) });
    await assert.rejects(c.chat([new Message('user', 'x')]), (e) => {
      assert.ok(e instanceof TransportError);
      assert.ok(e instanceof BantamError);
      assert.equal(e.message, 'chat failed after 3 attempts: server error 500: boom');
      return true;
    });
    assert.equal(s.seen.length, 3);
    assert.deepEqual(sleeps, [500, 1000]);
  } finally {
    await s.close();
  }
});

test('a 429 is retried like a 500; a 500 then a 200 succeeds after one wait', async () => {
  const s = await stub((req, body, n) => (req.url.startsWith('/a') ? [429, 'slow'] : n % 2 === 0 ? [200, OK] : [500, 'x']));
  const sleeps = [];
  try {
    const a = new OpenAICompatible(`${s.base}/a`, 'm', { maxRetries: 2, sleep: noSleep(sleeps) });
    await assert.rejects(a.chat([new Message('user', 'x')]), {
      message: 'chat failed after 2 attempts: server error 429: slow',
    });
    const b = new OpenAICompatible(`${s.base}/b`, 'm', { sleep: noSleep(sleeps) });
    const r = await b.chat([new Message('user', 'x')]);
    assert.equal(r.message.content, 'drafted');
    assert.deepEqual(sleeps, [500, 500]);
  } finally {
    await s.close();
  }
});

test('a server error body is one line without control characters', async () => {
  const s = await stub(() => [503, 'bo\x1b[2Jom\r\n\u202eend']);
  try {
    const c = new OpenAICompatible(s.base, 'm', { maxRetries: 1 });
    await assert.rejects(c.chat([new Message('user', 'x')]), { message: 'chat failed after 1 attempts: server error 503: bo [2Jom end' });
  } finally {
    await s.close();
  }
});

test('a server error body is cut to 200 code points, not UTF-16 units', async () => {
  const body = '🐔'.repeat(250);
  const s = await stub(() => [503, body]);
  try {
    const c = new OpenAICompatible(s.base, 'm', { maxRetries: 1 });
    await assert.rejects(c.chat([new Message('user', 'x')]), {
      message: `chat failed after 1 attempts: server error 503: ${'🐔'.repeat(200)}`,
    });
  } finally {
    await s.close();
  }
});

test('a 4xx is APIError at once, its body as a Python repr cut to 200 code points', async () => {
  const s = await stub(() => [404, `it's "x" ${'y'.repeat(300)}`]);
  try {
    const c = new OpenAICompatible(s.base, 'm', { sleep: () => assert.fail('no retry') });
    await assert.rejects(c.chat([new Message('user', 'x')]), (e) => {
      assert.ok(e instanceof APIError);
      assert.ok(e instanceof BantamError);
      assert.equal(e.status_code, 404);
      assert.equal(e.body.length, 200);
      // Python's repr picks `'` and escapes it, because the text holds both quotes.
      assert.equal(e.message, `API error 404: 'it\\'s "x" ${'y'.repeat(191)}'`);
      return true;
    });
    assert.equal(s.seen.length, 1);
  } finally {
    await s.close();
  }
});

test('a redirect is not followed: APIError 302', async () => {
  const s = await stub(() => [302, 'moved', { Location: '/elsewhere' }]);
  try {
    const c = new OpenAICompatible(s.base, 'm');
    await assert.rejects(c.chat([new Message('user', 'x')]), { message: "API error 302: 'moved'" });
    assert.equal(s.seen.length, 1);
  } finally {
    await s.close();
  }
});

test('a 400 with response_format drops it once, retries, and memoizes; no backoff spent', async () => {
  const s = await stub((req, body) => (body.includes('response_format') ? [400, 'no rf'] : [200, OK]));
  const sleeps = [];
  try {
    const c = new OpenAICompatible(s.base, 'm', { sleep: noSleep(sleeps) });
    assert.equal(c._response_format_unsupported, false);
    const r = await c.chat([new Message('user', 'x')], { response_format: { type: 'json_object' } });
    assert.equal(r.message.content, 'drafted');
    assert.equal(s.seen.length, 2);
    assert.ok(s.seen[0].body.toString().includes('"response_format"'));
    assert.ok(!s.seen[1].body.toString().includes('response_format'));
    assert.equal(c._response_format_unsupported, true);
    assert.deepEqual(sleeps, []);
  } finally {
    await s.close();
  }
});

test('a 400 that survives the drop is APIError; a 400 without response_format is not retried', async () => {
  const s = await stub(() => [400, 'bad']);
  try {
    const c = new OpenAICompatible(s.base, 'm');
    await assert.rejects(c.chat([new Message('user', 'x')], { response_format: { type: 'json_object' } }), {
      message: "API error 400: 'bad'",
    });
    assert.equal(s.seen.length, 2);
    await assert.rejects(c.chat([new Message('user', 'x')]), { message: "API error 400: 'bad'" });
    assert.equal(s.seen.length, 3);
  } finally {
    await s.close();
  }
});

test('a refused connection is TransportError after every attempt', async () => {
  const s = await stub(() => [200, OK]);
  const base = s.base;
  await s.close();
  const sleeps = [];
  const c = new OpenAICompatible(base, 'm', { maxRetries: 2, sleep: noSleep(sleeps) });
  await assert.rejects(c.chat([new Message('user', 'x')]), (e) => {
    assert.ok(e instanceof TransportError);
    assert.equal(e.message, 'chat failed after 2 attempts: connection refused');
    assert.equal(e.cause.code, 'ECONNREFUSED');
    return true;
  });
  assert.deepEqual(sleeps, [500]);
});

test('a read that outlasts timeoutMs is TransportError "timed out"', async () => {
  // A server that accepts and never answers.
  const pending = [];
  const slow = createServer((req, res) => pending.push(res));
  await new Promise((r) => slow.listen(0, '127.0.0.1', r));
  try {
    const c = new OpenAICompatible(`http://127.0.0.1:${slow.address().port}`, 'm', { maxRetries: 1, timeoutMs: 100 });
    await assert.rejects(c.chat([new Message('user', 'x')]), { message: 'chat failed after 1 attempts: timed out' });
  } finally {
    for (const res of pending) res.destroy();
    slow.closeAllConnections?.();
    await new Promise((r) => slow.close(r));
  }
});

test('maxRetries 0 sends nothing and says None, as Python does', async () => {
  const s = await stub(() => [200, OK]);
  try {
    const c = new OpenAICompatible(s.base, 'm', { maxRetries: 0 });
    await assert.rejects(c.chat([new Message('user', 'x')]), { message: 'chat failed after 0 attempts: None' });
    assert.equal(s.seen.length, 0);
  } finally {
    await s.close();
  }
});

test('usage: a missing block is UNREPORTED, a float or boolean prompt_tokens is not a count', async () => {
  const bodies = [
    { choices: [{ message: { content: 'a' }, finish_reason: 'length' }] },
    '{"choices": [{"message": {"content": "b"}}], "usage": {"prompt_tokens": 5.0}}',
    { choices: [{ message: { content: 'c' } }], usage: { prompt_tokens: true, completion_tokens: null } },
  ];
  let i = 0;
  const s = await stub(() => {
    const b = bodies[i++];
    return [200, typeof b === 'string' ? b : JSON.stringify(b)];
  });
  try {
    const c = new OpenAICompatible(s.base, 'm');
    const u = [];
    for (let k = 0; k < 3; k += 1) u.push((await c.chat([new Message('user', 'x')])).usage);
    assert.deepEqual(u, [
      new Usage(0, 0, 'length', 'UNREPORTED'),
      new Usage(0, 0, null, 'UNREPORTED'),
      new Usage(0, null, null, 'UNREPORTED'),
    ]);
  } finally {
    await s.close();
  }
});

test('malformed responses: Python sentences, Python repr, and the escapes Python lets through', async () => {
  const bodies = [
    '{}',
    '{"choices": []}',
    '{"choices": {"a": 1}}',
    '{"z": 1.0, "w": 1e100, "t": true, "n": null}',
    `{"choices": [{"finish_reason": "stop"}], "id": "${'i'.repeat(300)}"}`,
    '[]',
    '{"choices": [{"message": "hi"}]}',
    'not json',
    '﻿' + OK,
  ];
  let i = 0;
  const s = await stub(() => [200, bodies[i++]]);
  try {
    const c = new OpenAICompatible(s.base, 'm', { sleep: () => assert.fail('a parse failure is not retried') });
    const out = [];
    for (let k = 0; k < bodies.length; k += 1) {
      try {
        out.push(['ok', (await c.chat([new Message('user', 'x')])).message.content]);
      } catch (e) {
        out.push([e instanceof BantamError ? 'BantamError' : e.name, e.message]);
      }
    }
    const longRepr = `{'choices': [{'finish_reason': 'stop'}], 'id': '${'i'.repeat(300)}'}`.slice(0, 200);
    assert.deepEqual(out, [
      ['BantamError', 'malformed chat response: {}'],
      ['BantamError', "malformed chat response: {'choices': []}"],
      ['BantamError', "malformed chat response: {'choices': {'a': 1}}"],
      ['BantamError', "malformed chat response: {'z': 1.0, 'w': 1e+100, 't': True, 'n': None}"],
      ['BantamError', `malformed chat response: ${longRepr}`],
      ['TypeError', 'list indices must be integers or slices, not str'],
      ['AttributeError', "'str' object has no attribute 'get'"],
      ['JSONDecodeError', 'Expecting value: line 1 column 1 (char 0)'],
      ['ok', 'drafted'],
    ]);
    assert.equal(s.seen.length, bodies.length);
  } finally {
    await s.close();
  }
});

test('a lone surrogate refuses before any request, with Python\'s UnicodeEncodeError sentence', async () => {
  const s = await stub(() => [200, OK]);
  try {
    const c = new OpenAICompatible(s.base, 'm');
    await assert.rejects(c.chat([new Message('user', 'a\udc80')]), {
      name: 'UnicodeEncodeError',
      message: "'utf-8' codec can't encode character '\\udc80' in position 52: surrogates not allowed",
    });
    assert.equal(s.seen.length, 0);
  } finally {
    await s.close();
  }
});

test('the seed is writable after construction and reaches the next request', async () => {
  const s = await stub(() => [200, OK]);
  try {
    const c = new OpenAICompatible(s.base, 'm');
    c.seed = 11;
    await c.chat([new Message('user', 'x')]);
    assert.ok(s.seen[0].body.toString().endsWith(',"seed":11}'));
  } finally {
    await s.close();
  }
});

// L11 (#316 J103-A3, a security fix): an API key no header can carry is refused before the first
// attempt, in one BantamError sentence that never quotes it, as Python's `client.py` refuses it.
// Until J103-A3 Node's own header check threw `TypeError: Invalid character in header content
// ["authorization"]` for some (the key reached a request attempt and its retries), sent an empty
// key as `Bearer`, and trimmed a trailing space or tab off the key it sent.
const L11_MARK = 'L11SECRETMARK';
const L11_KEYS = ['', `${L11_MARK}\n`, `${L11_MARK}\r`, `${L11_MARK}\u0000x`, `${L11_MARK}\u007f`, `${L11_MARK}\u001f`,
  `${L11_MARK}\u00e9`, `${L11_MARK}\u4e2d`, `${L11_MARK}\udc80`, `${L11_MARK} `, `${L11_MARK}\t`];

test('an API key a header cannot carry is refused in one sentence, unquoted and unsent (L11)', async () => {
  const s = await stub(() => [200, OK]);
  try {
    for (const apiKey of L11_KEYS) {
      const waits = [];
      const c = new OpenAICompatible(s.base, 'm', { apiKey, maxRetries: 3, sleep: noSleep(waits) });
      const err = await c.chat([new Message('user', 'x')]).then(() => null, (e) => e);
      assert.ok(err instanceof BantamError, JSON.stringify(apiKey));
      assert.equal(err.constructor, BantamError);
      assert.equal(err.message, API_KEY_REFUSAL);
      assert.ok(!String(err).includes(L11_MARK) && !String(err.stack).includes(L11_MARK));
      assert.equal(err.cause, undefined);
      assert.deepEqual(waits, []);
    }
    assert.equal(s.seen.length, 0);
  } finally {
    await s.close();
  }
});

test('an API key a header can carry is sent as it is (L11)', async () => {
  const s = await stub(() => [200, OK]);
  try {
    const keys = ['sk a\tb', ' sk-lead', 'sk-~!', 'x'];
    for (const apiKey of keys) await new OpenAICompatible(s.base, 'm', { apiKey }).chat([new Message('user', 'x')]);
    assert.deepEqual(s.seen.map((q) => q.headers.authorization), keys.map((k) => `Bearer ${k}`));
  } finally {
    await s.close();
  }
});

// F13: the sentence after the attempts is the library's own, by the kind of failure; the runtime's
// error, with its errno, is `cause`.
const answering = (answer) => ({ send: async () => answer, close: () => {} });
const failing = (failure, cause) => answering({ failure, cause, status: 0, text: '', content: new Uint8Array() });

test('each kind of transport failure has one sentence and keeps its error as the cause (F13)', async () => {
  for (const [kind, words] of [['refused', 'connection refused'], ['unknown-host', 'unknown host'], ['timed-out', 'timed out'],
    ['lost', 'connection lost'], ['tls', 'TLS failure'], ['undecodable', 'the answer could not be decompressed'], ['other', 'the connection failed']]) {
    const cause = new Error('ECONNSOMETHING 61');
    const c = new OpenAICompatible('http://127.0.0.1:9', 'm', { maxRetries: 1, http: failing(kind, cause) });
    const err = await c.chat([new Message('user', 'x')]).then(() => null, (e) => e);
    assert.ok(err instanceof TransportError);
    assert.equal(err.message, `chat failed after 1 attempts: ${words}`);
    assert.equal(err.cause, cause);
  }
});

test('a peer that hangs up is "connection lost"', async () => {
  const s = await stub(() => 'hangup');
  try {
    const c = new OpenAICompatible(s.base, 'm', { maxRetries: 1 });
    await assert.rejects(c.chat([new Message('user', 'x')]), { message: 'chat failed after 1 attempts: connection lost' });
  } finally {
    await s.close();
  }
});

test('a base URL that is not http(s) is refused before any attempt', async () => {
  const waits = [];
  for (const base of ['', 'localhost:11434/v1', 'ftp://127.0.0.1/v1', ' http://127.0.0.1/v1', '/v1']) {
    const c = new OpenAICompatible(base, 'm', { sleep: noSleep(waits), http: { send: () => assert.fail('sent'), close: () => {} } });
    const err = await c.chat([new Message('user', 'x')]).then(() => null, (e) => e);
    assert.equal(err.constructor, BantamError);
    assert.equal(err.message, BASE_URL_REFUSAL);
  }
  assert.deepEqual(waits, []);
});

test('tool calls travel both ways; broken and too deep arguments are named', async () => {
  const reply = (args) => [200, JSON.stringify({ choices: [{ message: { content: null, tool_calls: [{ id: 'c1', function: { name: 'look', arguments: args } }] } }] })];
  const texts = ['{"a": [1, "é"]}', '{"a": 1', `${'['.repeat(513)}${']'.repeat(513)}`];
  let i = 0;
  const s = await stub(() => reply(texts[i++]));
  try {
    const c = new OpenAICompatible(s.base, 'm');
    const { message } = await c.chat([new Message('user', 'x')]);
    assert.deepEqual(message.tool_calls, [new ToolCall('c1', 'look', { a: [1, 'é'] })]);
    await assert.rejects(c.chat([message, new Message('tool', '42', [], 'c1')]), { message: "tool call 'look' has malformed JSON arguments: '{\"a\": 1'" });
    assert.ok(s.seen[1].body.toString().includes(
      '{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"look","arguments":"{\\"a\\": [1, \\"\\\\u00e9\\"]}"}}]},{"role":"tool","content":"42","tool_call_id":"c1"}'));
    await assert.rejects(c.chat([new Message('user', 'x')]), { message: "tool call 'look' is nested too deeply (more than 512 levels), so this refuses to read it" });
  } finally {
    await s.close();
  }
});

test('an eval trace names the tools the messages of a chat called', () => {
  const messages = [
    new Message('user', 'x'),
    new Message('assistant', null, [new ToolCall('c1', 'look', {}), new ToolCall('c2', 'read', {})]),
    new Message('tool', '42', [], 'c1'),
    new Message('assistant', null, [new ToolCall('c3', 'look', {})]),
  ];
  assert.deepEqual(pyToolNames(messages), ['look', 'read', 'look']);
});

// L7 (J105-PT99): a connection is kept for the next chat, and one the server closed meanwhile is no
// failed chat. `answer(n, socket)` is called for the n-th request of a connection.
async function connections(answer) {
  const counts = [];
  const server = createTcpServer((socket) => {
    const at = counts.push(0) - 1;
    socket.on('error', () => {});
    socket.on('data', (data) => data.toString().endsWith('}]}') && answer((counts[at] += 1), socket));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${server.address().port}`, counts, close: () => new Promise((r) => server.close(r)) };
}

const RAW_OK = `HTTP/1.1 200 OK\r\nContent-Length: ${Buffer.byteLength(OK)}\r\n\r\n${OK}`;

async function chats(s, count) {
  const c = new OpenAICompatible(s.base, 'm', { maxRetries: 1 });
  try {
    for (let i = 0; i < count; i += 1) {
      assert.equal((await c.chat([new Message('user', 'x')])).message.content, 'drafted');
      await new Promise((r) => setTimeout(r, 20));
    }
  } finally {
    c.close();
    await s.close();
  }
  return s.counts;
}

test('the chats of a client share one connection (L7)', async () => {
  assert.deepEqual(await chats(await connections((n, socket) => socket.write(RAW_OK)), 3), [3]);
});

test('a connection the server closed between two chats costs no attempt (L7)', async () => {
  assert.deepEqual(await chats(await connections((n, socket) => socket.end(RAW_OK)), 3), [1, 1, 1]);
});

test('a kept connection that is closed as the next request arrives costs no attempt (L7)', async () => {
  const s = await connections((n, socket) => (n === 1 ? socket.write(RAW_OK) : socket.destroy()));
  assert.deepEqual(await chats(s, 3), [2, 2, 1]);
});

test('an answer that breaks off on a kept connection is lost, and not asked for again (L7)', async () => {
  const s = await connections((n, socket) => (n === 1 ? socket.write(RAW_OK) : socket.end(RAW_OK.slice(0, -5))));
  await assert.rejects(chats(s, 2), { message: 'chat failed after 1 attempts: connection lost' });
  assert.deepEqual(s.counts, [2]);
});

// J105-PT110, findings 4 to 6 of J105-PT84. Every plan of a peer, TCP and TLS, and every address is a
// case of `tools/conformance/lib/clientpeers.mjs`, on both runtimes; here is one of each kind.
test('a request is not sent again once a byte of an answer came', async () => {
  for (const begun of ['H', 'HTTP/1.1 100 Continue\r\n\r\n', RAW_OK.slice(0, 30)]) {
    const s = await connections((n, socket) => (n === 1 ? socket.write(RAW_OK) : socket.end(begun)));
    await assert.rejects(chats(s, 2), { message: 'chat failed after 1 attempts: connection lost' });
    assert.deepEqual(s.counts, [2]);
  }
});

const CHUNKED = `Transfer-Encoding: chunked\r\n\r\n${Buffer.byteLength(OK).toString(16)}\r\n${OK}\r\n0\r\n\r\n`;

test('an odd but good answer is taken, and its connection not used again', async () => {
  for (const answered of [`${RAW_OK}JUNK`, RAW_OK + RAW_OK, `HTTP/1.1 200 OK\r\n${CHUNKED}${RAW_OK}`, `HTTP/1.1 200 OK\r\nContent-Length: 5\r\n${CHUNKED}`]) {
    assert.deepEqual(await chats(await connections((n, socket) => socket.write(answered)), 3), [1, 1, 1]);
  }
});

test('bytes that come between two chats are nobody\'s answer', async () => {
  const late = RAW_OK.replace('drafted', 'POISONS');
  let poisoned;
  const s = await connections((n, socket) => socket.write(RAW_OK, () => setTimeout(() => socket.write(late, () => poisoned()), 5)));
  const c = new OpenAICompatible(s.base, 'm', { maxRetries: 1 });
  try {
    for (let i = 0; i < 2; i += 1) {
      const came = new Promise((r) => (poisoned = r));
      assert.equal((await c.chat([new Message('user', 'x')])).message.content, 'drafted');
      await came;
      await new Promise((r) => setTimeout(r, 50));
    }
  } finally {
    c.close();
    await s.close();
  }
  assert.deepEqual(s.counts, [1, 1]);
});

test('large headers are read to one limit, however they arrive', async () => {
  const padded = (size) => RAW_OK.replace('\r\n\r\n', `\r\nX: ${'a'.repeat(size - RAW_OK.indexOf('\r\n\r\n') - 9)}\r\n\r\n`);
  const limit = 100 * 1024;
  assert.deepEqual(await chats(await connections((n, socket) => socket.write(padded(limit))), 2), [2]);
  const over = { message: `chat failed: the headers of the answer take more than ${limit} bytes` };
  await assert.rejects(chats(await connections((n, socket) => socket.write(padded(limit + 1))), 1), over);
  await assert.rejects(chats(await connections((n, socket) => socket.write(`HTTP/1.1 200 OK\r\nX: ${'a'.repeat(limit)}`)), 1), over);
});

test('an address no request can be sent to is one BantamError that does not quote it', async () => {
  for (const rest of ['MARK@127.0.0.1:65536', 'MARK@bad host', 'MARK@', 'MARK/x@127.0.0.1:1', 'MARK?x@127.0.0.1:1', 'MARK#x@127.0.0.1:1', '1#MARK@127.0.0.1:1', 'MARK@[::1', 'MARK@127.0.0.1:1\n', 'MARK@a\uffff']) {
    const c = new OpenAICompatible(`http://u:${rest}`, 'm');
    const err = await c.chat([new Message('user', 'x')]).then(() => null, (e) => e);
    assert.equal(err.constructor, BantamError);
    assert.equal(err.message, ADDRESS_REFUSAL);
    assert.ok(!(inspect(err, { depth: 9, showHidden: true }) + err.stack).includes('MARK'));
  }
});

test('a password in the base URL is sent as it is meant, a backslash too', async () => {
  const s = await stub(() => [200, OK]);
  try {
    const c = new OpenAICompatible(s.base.replace('//', '//u:p%2F\\@'), 'm', { maxRetries: 1 });
    await c.chat([new Message('user', 'x')]);
    c.close();
  } finally {
    await s.close();
  }
  assert.equal(s.seen[0].headers.authorization, `Basic ${Buffer.from('u:p/\\').toString('base64')}`);
});

test('a body that is not the gzip it says is a TransportError; one that is, is read', async () => {
  const bodies = [Buffer.from('{}'), gzipSync(OK)];
  const s = await stub(() => [200, bodies.shift(), { 'Content-Encoding': 'gzip' }]);
  const c = new OpenAICompatible(s.base, 'm', { maxRetries: 1 });
  try {
    await assert.rejects(c.chat([new Message('user', 'x')]), (e) => {
      assert.ok(e instanceof TransportError);
      assert.equal(e.message, 'chat failed after 1 attempts: the answer could not be decompressed');
      assert.equal(e.cause.code, 'Z_DATA_ERROR');
      return true;
    });
    assert.equal((await c.chat([new Message('user', 'x')])).message.content, 'drafted');
  } finally {
    c.close();
    await s.close();
  }
});

test('a proxy variable no client can use is refused without quoting it (L13)', () => {
  const held = process.env.HTTPS_PROXY;
  try {
    for (const [value, words] of [['socks5://u:MARK@127.0.0.1:1', PROXY_REFUSALS.socks], ['http://u:MARK/x@127.0.0.1:1', PROXY_REFUSALS.address],
      ['http://u:MARK@127.0.0.1:65536', PROXY_REFUSALS.address], ['http://u:MARK@', PROXY_REFUSALS.address]]) {
      process.env.HTTPS_PROXY = value;
      assert.throws(() => new OpenAICompatible('http://127.0.0.1:9', 'm'), (e) => {
        assert.equal(e.constructor, BantamError);
        assert.equal(e.message, words);
        assert.ok(!inspect(e, { depth: 9, showHidden: true }).includes('MARK'));
        return true;
      });
    }
  } finally {
    if (held === undefined) delete process.env.HTTPS_PROXY;
    else process.env.HTTPS_PROXY = held;
  }
});

// J105-PT113.
const KEY = 'sk-KEYMARK-1234';
const quoting = (status, wrap = (t) => t, lead = 183) => (req) => [status, wrap('.'.repeat(lead) + req.headers.authorization)];

test('nothing that shows a client shows its key, its URL or a proxy\'s password', (t) => {
  t.after(() => delete process.env.HTTP_PROXY);
  process.env.HTTP_PROXY = 'http://u:PROXYMARK@127.0.0.1:9';
  const client = new OpenAICompatible('http://u:URLMARK@127.0.0.1:9/v1', 'm', { apiKey: KEY });
  const agent = { client };
  new TokenBudget(5).setup(agent);
  for (const held of [client, agent, agent.client]) {
    for (const text of [inspect(held), inspect(held, { depth: 20, showHidden: true }), format('%s %o %O %j', held, held, held, held), JSON.stringify(held), JSON.stringify({ ...held })]) {
      assert.doesNotMatch(text, /MARK/);
    }
  }
  assert.deepEqual([client.api_key, client.base_url, agent.client.api_key], [KEY, 'http://u:URLMARK@127.0.0.1:9/v1', KEY]);
  client.api_key = 'other';
  assert.equal(agent.client.api_key, 'other');
});

test('an error that quotes the server holds no API key', async () => {
  const callOf = (args) => `{"choices": [{"message": {"tool_calls": [{"id": "1", "function": {"name": "t", "arguments": "${args}"}}]}}]}`;
  for (const respond of [quoting(401), quoting(500), quoting(200, (text) => `{"error": "${text}"}`, 175), quoting(200, callOf)]) {
    const s = await stub(respond);
    try {
      const client = new OpenAICompatible(s.base, 'm', { apiKey: KEY, maxRetries: 1 });
      await assert.rejects(client.chat([new Message('user', 'x')]), (e) => {
        assert.match(e.message, /Bearer/);
        assert.doesNotMatch(inspect(e, { depth: 9 }), /sk-/);
        return true;
      });
      client.close();
    } finally {
      await s.close();
    }
  }
});

test('a key under 8 characters is taken out only after Bearer', async () => {
  const s = await stub((req) => [400, `none found: ${req.headers.authorization}`]);
  try {
    const client = new OpenAICompatible(s.base, 'm');
    await assert.rejects(client.chat([new Message('user', 'x')]), { body: 'none found: Bearer [API key]' });
    client.close();
  } finally {
    await s.close();
  }
});

test('a count a server cannot mean is 0, and a huge one stays', async () => {
  let usage;
  const s = await stub(() => [200, `{"choices": [{"message": {"content": "x"}}], "usage": ${usage}}`]);
  const client = new OpenAICompatible(s.base, 'm');
  try {
    for (const [sent, want] of [
      ['{"prompt_tokens": -9, "completion_tokens": 2}', [0, 2, 'UNREPORTED']],
      ['{"prompt_tokens": 5, "completion_tokens": -1000}', [5, 0, 'UNCHECKED']],
      ['{"prompt_tokens": 5, "completion_tokens": NaN}', [5, 0, 'UNCHECKED']],
      ['{"prompt_tokens": 5, "completion_tokens": -Infinity}', [5, 0, 'UNCHECKED']],
      ['{"prompt_tokens": 5, "completion_tokens": 1e999}', [5, Infinity, 'UNCHECKED']],
    ]) {
      usage = sent;
      const got = (await client.chat([new Message('user', 'x')])).usage;
      assert.deepEqual([got.prompt_tokens, got.completion_tokens, got.prompt_tokens_verdict], want, sent);
    }
  } finally {
    client.close();
    await s.close();
  }
});

test('a usage object that is no Usage is added by its fields', () => {
  assert.deepEqual({ ...new Usage(1, 1).plus({ prompt_tokens: 3, completion_tokens: 4 }) }, { ...new Usage(4, 5) });
});

// Every limit, on both runtimes and over TLS, is a case of `tools/conformance/lib/clientpeers.mjs`.
test('an answer over a limit is refused once, and its connection not used again', async () => {
  const s = await connections((n, socket) => socket.write(RAW_OK));
  const small = new OpenAICompatible(s.base, 'm', { maxAnswerBytes: RAW_OK.length - 1 });
  const exact = new OpenAICompatible(s.base, 'm', { maxAnswerBytes: RAW_OK.length });
  try {
    for (let i = 0; i < 2; i += 1) {
      await assert.rejects(small.chat([new Message('user', 'x')]), {
        name: 'TransportError',
        message: `chat failed: the answer takes more than ${RAW_OK.length - 1} bytes, as it came or unpacked`,
      });
    }
    for (let i = 0; i < 2; i += 1) await exact.chat([new Message('user', 'x')]);
  } finally {
    small.close();
    exact.close();
    await s.close();
  }
  assert.deepEqual(s.counts, [1, 1, 2]);
});
