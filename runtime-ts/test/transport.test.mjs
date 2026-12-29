/**
 * job66/J66-3: the stdio transport's side table, its two refusal frames, and a closed stdout.
 *
 * The differential is the `j66-3:` block of `tools/conformance/suites/wire.mjs`, which drives
 * both real servers over stdio. What is here is the transport alone, over in-memory streams,
 * so a failure names the mechanism rather than a session:
 *
 * * #146 — two requests in flight under ONE id are two entries, each with its own line and
 *   its own exact result, and each answer carries the client's id back.
 * * #148 — a line that is not JSON is answered `-32700`, JSON that is not a message `-32600`,
 *   both with `id: null`; an integer id past 2^53 is echoed exactly.
 * * #181 — an EPIPE on the output closes the transport quietly; any other error still throws.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { PassThrough } from 'node:stream';
import test from 'node:test';

import { AHEAD_MAX_BYTES, OWED_EACH_BYTES, OWED_MAX_BYTES } from '../dist/mcp/frames.js';
import { INVALID_REQUEST_FRAME, PARSE_ERROR_FRAME, RawStdioTransport } from '../dist/mcp/transport.js';

function wired(endWaitMs = undefined) {
  const input = new PassThrough();
  const output = new PassThrough();
  const written = [];
  output.on('data', (chunk) => written.push(...chunk.toString('utf8').split(/\r?\n/).filter(Boolean)));
  const wire = new RawStdioTransport(input, output, endWaitMs);
  const messages = [];
  wire.onmessage = (message) => messages.push(message);
  return { input, output, wire, messages, written };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));
const until = async (done) => {
  while (!done()) await new Promise((resolve) => setTimeout(resolve, 5));
};
const ping = (id) => `{"jsonrpc":"2.0","id":${id},"method":"ping"}`;

test('#146: two requests under one id are two entries, each answered with its own exact result', async () => {
  const { input, wire, messages, written } = wired();
  await wire.start();
  const a = '{"jsonrpc":"2.0","id":50,"method":"tools/call","params":{"name":"x","arguments":{"n":1}}}';
  const b = '{"jsonrpc":"2.0","id":50,"method":"tools/call","params":{"name":"x","arguments":{"n":2}}}';
  input.write(`${a}\n${b}\n`);
  await tick();
  assert.equal(messages.length, 2);
  const [first, second] = messages.map((m) => m.id);
  assert.notEqual(first, second, 'the SDK must see two distinct ids');
  assert.equal(wire.rawLineFor(first), a);
  assert.equal(wire.rawLineFor(second), b);
  wire.setExactResult(first, '{"n":1.0}');
  wire.setExactResult(second, '{"n":2.0}');
  await wire.send({ jsonrpc: '2.0', id: first, result: {} });
  await wire.send({ jsonrpc: '2.0', id: second, result: {} });
  assert.deepEqual(written, ['{"jsonrpc":"2.0","id":50,"result":{"n":1.0}}', '{"jsonrpc":"2.0","id":50,"result":{"n":2.0}}']);
  assert.equal(wire.rawLineFor(first), undefined, 'an answered entry is dropped');
});

test('#148: an integer id past 2^53 and a string id are echoed as they arrived', async () => {
  const { input, wire, messages, written } = wired();
  await wire.start();
  input.write('{"jsonrpc":"2.0","id":123456789012345678901234567890,"method":"ping"}\n{"jsonrpc":"2.0","id":"r-é","method":"ping"}\n');
  await tick();
  for (const message of messages) await wire.send({ jsonrpc: '2.0', id: message.id, result: {} });
  assert.deepEqual(written, ['{"jsonrpc":"2.0","id":123456789012345678901234567890,"result":{}}', '{"jsonrpc":"2.0","id":"r-é","result":{}}']);
});

test('#148: not JSON is -32700, JSON that is not a message is -32600, in order, id null', async () => {
  const { input, wire, messages, written } = wired();
  await wire.start();
  input.write('{not json\n[{"jsonrpc":"2.0","id":1,"method":"ping"}]\n42\nNaN\n\n{"jsonrpc":"2.0","id":2,"method":"ping"}\n');
  await tick();
  assert.deepEqual(written, [PARSE_ERROR_FRAME, INVALID_REQUEST_FRAME, INVALID_REQUEST_FRAME, PARSE_ERROR_FRAME]);
  assert.equal(PARSE_ERROR_FRAME, '{"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error"}}');
  assert.equal(INVALID_REQUEST_FRAME, '{"jsonrpc":"2.0","id":null,"error":{"code":-32600,"message":"Invalid Request"}}');
  assert.deepEqual(messages.map((m) => m.method), ['ping'], 'the blank line is skipped and the ping still arrives');
});

test('#148: a lone surrogate is -32600 unless #160 refuses it by name; NaN anywhere is -32700', async () => {
  const { input, wire, messages, written } = wired();
  await wire.start();
  const byName = '{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"memory_save","arguments":{"d":"\\ud800"}}}';
  input.write(`{"jsonrpc":"2.0","id":3,"method":"ping","params":{"_meta":{"x":"\\ud800"}}}\n{"jsonrpc":"2.0","id":4,"method":"ping","params":{"_meta":{"x":NaN}}}\n${byName}\n`);
  await tick();
  const text = "Error executing tool memory_save: argument 'd' holds a lone surrogate (U+D800), which is not text; nothing was done";
  assert.deepEqual(written, [
    INVALID_REQUEST_FRAME,
    PARSE_ERROR_FRAME,
    `{"jsonrpc":"2.0","id":5,"result":{"content":[{"text":"${text}","type":"text"}],"isError":true}}`,
  ]);
  assert.equal(messages.length, 0);
});

test('a number the reference cannot read is refused, and a BOM is not a blank line', async () => {
  const { input, wire, messages, written } = wired();
  await wire.start();
  const digits = '1'.repeat(4301);
  const ping = (value) => `{"jsonrpc":"2.0","id":1,"method":"ping","params":{"a":${value}}}\n`;
  input.write(ping(digits) + ping(`${digits}.5`) + '\ufeff\n' + ping(`"${digits}"`) + ping(`1.${digits}`) + ping('1'.repeat(4300)));
  await tick();
  assert.deepEqual(written, [PARSE_ERROR_FRAME, INVALID_REQUEST_FRAME, PARSE_ERROR_FRAME]);
  assert.equal(messages.length, 3);
});

test('the id is read from the message itself, whatever else is called id', async () => {
  const { input, wire, messages, written } = wired();
  await wire.start();
  const nodes = '"params":{"nodes":[{"id":1.0}]}';
  input.write(`{"jsonrpc":"2.0","id":9007199254740993,"method":"ping",${nodes}}\n`);
  input.write(`{"jsonrpc":"2.0","\\u0069d":4,"method":"ping",${nodes}}\n{"jsonrpc":"2.0","id":4,"id":5.0,"method":"ping"}\n`);
  await tick();
  for (const message of messages) if ('id' in message) await wire.send({ jsonrpc: '2.0', id: message.id, result: {} });
  assert.deepEqual(written, ['{"jsonrpc":"2.0","id":9007199254740993,"result":{}}', '{"jsonrpc":"2.0","id":4,"result":{}}']);
  assert.equal(messages.length, 3);
});

test('a line ends at LF, CR or CRLF, wherever the chunks are cut', async () => {
  const { input, wire, messages, written } = wired();
  await wire.start();
  const bytes = Buffer.from('{"jsonrpc":"2.0","id":"é","method":"a"}\r\n{"jsonrpc":"2.0","id":2,"method":"b"}\r{"jsonrpc":"2.0","id":3,"method":"c"}\n\n');
  for (const byte of bytes) input.write(Buffer.from([byte]));
  await tick();
  input.write(bytes);
  await tick();
  assert.deepEqual(messages.map((m) => m.method), ['a', 'b', 'c', 'a', 'b', 'c']);
  assert.deepEqual(written, []);
});

test('an answer to nothing this server asked is not answered', async () => {
  const { input, wire, messages, written } = wired();
  const errors = [];
  wire.onerror = (error) => errors.push(error);
  await wire.start();
  input.write('{"jsonrpc":"2.0","id":123456789012345678901,"result":{}}\n{"jsonrpc":"2.0","method":"ping","params":{"_meta":5}}\n');
  await tick();
  assert.deepEqual([messages, written, errors.length], [[], [], 1]);
});

test('#148: an id that is not a str or an int makes a notification, as pydantic reads it', async () => {
  const { input, wire, messages, written } = wired();
  await wire.start();
  input.write('{"jsonrpc":"2.0","id":1.0,"method":"ping"}\n{"jsonrpc":"2.0","id":null,"method":"ping"}\n{"jsonrpc":"2.0","id":3,"method":"ping","extra":1,"params":null}\n');
  await tick();
  assert.deepEqual(written, []);
  assert.deepEqual(messages.map((m) => ('id' in m ? 'request' : 'notification')), ['notification', 'notification', 'request']);
});

test('#146: a cancellation naming a client id reaches the token that carries it', async () => {
  const { input, wire, messages } = wired();
  await wire.start();
  input.write('{"jsonrpc":"2.0","id":7,"method":"ping"}\n{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":7}}\n');
  await tick();
  assert.equal(messages[1].params.requestId, messages[0].id);
});

test('#181: EPIPE on the output closes the transport quietly; another error still throws', async () => {
  const { input, output, wire, messages } = wired();
  let closed = 0;
  wire.onclose = () => closed++;
  await wire.start();
  output.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }));
  // What the client had already written is still taken.
  input.write('{"jsonrpc":"2.0","method":"late"}\n');
  await until(() => closed > 0);
  assert.deepEqual([closed, messages.map((message) => message.method)], [1, ['late']]);
  assert.equal(input.destroyed, true, 'stdin is released, so an open stdin cannot keep the process alive');
  await wire.send({ jsonrpc: '2.0', id: 'x', result: {} }); // resolves, writes nothing

  const other = wired();
  await other.wire.start();
  assert.throws(() => other.output.emit('error', Object.assign(new Error('boom'), { code: 'EIO' })), /boom/);
});

test('a frame ends in one LF on Windows too', () => {
  // The platform is set before the transport is loaded, so a line ending chosen at load is caught.
  const script = `
    Object.defineProperty(process, 'platform', { value: 'win32' });
    const { RawStdioTransport } = await import(${JSON.stringify(new URL('../dist/mcp/transport.js', import.meta.url).href)});
    const { PassThrough } = await import('node:stream');
    const output = new PassThrough();
    await new RawStdioTransport(new PassThrough(), output).send({ jsonrpc: '2.0', method: 'm' });
    process.stdout.write(output.read().toString('hex'));`;
  const hex = execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
  assert.equal(Buffer.from(hex, 'hex').toString('utf8'), '{"jsonrpc":"2.0","method":"m"}\n');
});

/** A transport whose client ended its input behind `text`; `left` says how `finish` closed it. */
async function ended(text, endWaitMs) {
  const all = wired(endWaitMs);
  const left = { closed: false, unfinished: false };
  all.wire.onclose = () => (left.closed = true);
  all.wire.onunfinished = () => (left.unfinished = true);
  await all.wire.start();
  all.input.write(text);
  await tick();
  return { ...all, left, finished: all.wire.finish() };
}

test('the end of the input waits for the answer of every request it follows', async () => {
  const { wire, messages, written, left, finished } = await ended(`${ping(1)}\n${ping(2)}`);
  assert.equal(messages.length, 2, 'a last line needs no line end');
  await wire.send({ jsonrpc: '2.0', id: messages[0].id, result: {} });
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(left.closed, false);
  await wire.send({ jsonrpc: '2.0', id: messages[1].id, result: {} });
  await finished;
  assert.deepEqual(left, { closed: true, unfinished: false });
  assert.deepEqual(written, ['{"jsonrpc":"2.0","id":1,"result":{}}', '{"jsonrpc":"2.0","id":2,"result":{}}']);
});

test('the end of the input does not wait for a cancelled request, nor for one that asks the client', async () => {
  const cancel = '{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":1}}';
  const cancelled = await ended(`${ping(1)}\n${cancel}\n`);
  await cancelled.finished;
  assert.deepEqual(cancelled.left, { closed: true, unfinished: false });

  const asking = await ended(`${ping(1)}\n${ping(2)}\n`);
  await asking.wire.send({ jsonrpc: '2.0', id: 0, method: 'sampling/createMessage' });
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(asking.left.closed, false, 'the other request is still owed its answer');
  await asking.wire.send({ jsonrpc: '2.0', id: asking.messages[1].id, result: {} });
  await asking.finished;
  assert.deepEqual(asking.left, { closed: true, unfinished: false });
});

test('a question that was answered or withdrawn does not stand for a request', async () => {
  for (const settle of [
    ({ input }) => input.write('{"jsonrpc":"2.0","id":0,"result":{}}\n'),
    ({ wire }) => wire.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 0 } }),
  ]) {
    const all = wired(100);
    let unfinished = false;
    all.wire.onunfinished = () => (unfinished = true);
    await all.wire.start();
    all.input.write(`${ping(1)}\n`);
    await tick();
    await all.wire.send({ jsonrpc: '2.0', id: 0, method: 'sampling/createMessage' });
    settle(all);
    await tick();
    await all.wire.finish();
    assert.equal(unfinished, true, 'the request was still in hand');
  }
});

test('writers that wait for a slow reader share one listener', async () => {
  const output = new PassThrough({ highWaterMark: 1 });
  const wire = new RawStdioTransport(new PassThrough(), output);
  await wire.start();
  const sent = Array.from({ length: 12 }, () => wire.send({ jsonrpc: '2.0', method: 'm' }));
  assert.equal(output.listenerCount('drain'), 1);
  output.resume();
  await Promise.all(sent);
});

test('no request is taken while the client is owed too much, and a cancelled one is owed nothing', async () => {
  const { input, output, wire, messages, written } = wired();
  output.removeAllListeners('data'); // a client that reads nothing
  output.pause();
  await wire.start();
  const text = 'x'.repeat(OWED_MAX_BYTES + 1);
  input.write(`${ping(1)}\n`);
  await tick();
  const sent = wire.send({ jsonrpc: '2.0', id: messages[0].id, result: { text } });
  input.write(`${ping(2)}\n`);
  await tick();
  input.write(`${ping(3)}\n`);
  await tick();
  assert.equal(messages.length, 1, 'what comes meanwhile waits');
  output.on('data', (chunk) => written.push(chunk.length));
  output.resume();
  await sent;
  await until(() => messages.length === 3);
  assert.deepEqual(messages.map((m) => m.method), ['ping', 'ping', 'ping']);
});

test('the end of stdin is seen while the client is owed too much', async () => {
  const run = async (reads) => {
    const { input, output, messages, written } = wired();
    output.removeAllListeners('data');
    output.pause();
    const wire = new RawStdioTransport(input, output, 300);
    wire.onmessage = (message) => messages.push(message);
    let left = false;
    wire.onunfinished = () => (left = true);
    input.on('end', () => void wire.finish());
    await wire.start();
    input.write(`${ping(1)}\n`);
    await tick();
    void wire.send({ jsonrpc: '2.0', id: messages[0].id, result: { text: 'x'.repeat(OWED_MAX_BYTES + 1) } });
    input.end(`${ping(2)}\n${ping(3)}`); // the last line has no line end
    await tick();
    assert.equal(messages.length, 1);
    if (reads) {
      output.on('data', (chunk) => written.push(chunk.length));
      output.resume();
      await until(() => messages.length === 3);
    }
    await until(() => left);
    return messages.length;
  };
  assert.equal(await run(false), 1, 'given up, as every wait after the end');
  assert.equal(await run(true), 3, 'nothing that was read ahead is lost');
});

test('no more than the limit is read ahead', async () => {
  const { input, output, wire, messages } = wired();
  output.removeAllListeners('data');
  output.pause();
  await wire.start();
  input.write(`${ping(1)}\n`);
  await tick();
  void wire.send({ jsonrpc: '2.0', id: messages[0].id, result: { text: 'x'.repeat(OWED_MAX_BYTES + 1) } });
  input.write(' '.repeat(AHEAD_MAX_BYTES));
  await tick();
  assert.equal(input.isPaused(), false);
  input.write('  ');
  await tick();
  assert.equal(input.isPaused(), true);
  output.resume();
  await until(() => !input.isPaused());
});

test('requests that were cancelled do not stop the reading', async () => {
  const { input, wire, messages } = wired();
  await wire.start();
  const many = OWED_MAX_BYTES / OWED_EACH_BYTES + 10;
  const cancel = (id) => `{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":${id}}}`;
  for (let id = 0; id < many; id += 1) input.write(`${ping(id)}\n${cancel(id)}\n${id % 7 === 0 ? `${cancel(id)}\n` : ''}`);
  input.write(`${ping('"last"')}\n`);
  await until(() => messages.at(-1)?.method === 'ping' && messages.length > 2 * many);
});
