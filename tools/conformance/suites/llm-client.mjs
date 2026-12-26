/**
 * llm-client — the OpenAI-compatible chat client on both runtimes (#206 Task 3), byte for byte on
 * the wire. `client.ts` is the source of both (#316 J105-PT30); what is not shared, and so what this
 * can catch, is one request: `node:http` in `clienthttp.ts` against httpx in `client.py`.
 *
 * THE PROPERTY: for the same inputs the two runtimes send the SAME REQUEST — method, path,
 * `Authorization`, `Content-Type`, `Content-Length` and body bytes — the same number of
 * times, and answer the same parsed response or the same error class and sentence.
 *
 * HOW. One stub HTTP server, started here in its OWN process (the harness runs the
 * reference with `spawnSync`, which blocks this process's event loop, so an in-process
 * server could not answer Python). Each runtime is pointed at `/<side>/<scenario>`; the stub
 * picks its answer from the scenario, keeps a per-side counter for the scenarios that change
 * answer over time, and appends every raw request to a JSONL log this suite reads at the end.
 * The `/<side>` prefix is stripped before comparison. Nothing reaches a real endpoint.
 *
 * WHERE THE DIFFERENTIAL IS BLIND, A LITERAL. A change made to both runtimes alike (say both
 * switch to `/v1/chat/completions`) is green in a differential; the per-side literals below
 * pin the path, the header, the body bytes of one request, the retry count and the waits.
 *
 * NO RULING. A failed connection is worded by `client.ts`, by kind (F13); a literal per side pins
 * the words for a refused connection, a hang-up and a timeout.
 */
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { j99Suite } from '../lib/g11_j99.mjs';

export const name = 'llm-client';
export const summary = 'the OpenAI-compatible client: request bytes, retries, sentences, both runtimes';

const here = dirname(dirname(fileURLToPath(import.meta.url)));
const REF = join(here, 'ref', 'llmclient_ref.py');

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');

const OK = JSON.stringify({
  choices: [{ message: { role: 'assistant', content: 'drafted ✓' }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 12, completion_tokens: 3 },
});

/**
 * The stub, as source: written to the scratch and run as its own process.
 *
 * platform-checked: its SIGTERM handler only releases held responses early; on Windows
 * `kill()` is TerminateProcess, the handler does not run, and the process still ends — the
 * log it leaves is complete either way, because every request is appended synchronously.
 */
const STUB = `
import { createServer } from 'node:http';
import { appendFileSync } from 'node:fs';
const log = process.argv[2];
const OK = ${JSON.stringify(OK)};
const counters = new Map();
const answers = {
  ok: () => [200, OK],
  nousage: () => [200, JSON.stringify({ choices: [{ message: { content: 'a' }, finish_reason: 'length' }] })],
  oddusage: () => [200, '{"choices": [{"message": {"role": "assistant"}}], "usage": {"prompt_tokens": 5.0, "completion_tokens": null}}'],
  boolusage: () => [200, '{"choices": [{"message": {"content": null}}], "usage": {"prompt_tokens": true}}'],
  lowusage: () => [200, '{"choices": [{"message": {"content": "a"}}], "usage": {"prompt_tokens": -9, "completion_tokens": -1000}}'],
  nanusage: () => [200, '{"choices": [{"message": {"content": "a"}}], "usage": {"prompt_tokens": 5, "completion_tokens": NaN}}'],
  rf400: (body) => (body.includes('"response_format"') ? [400, 'response_format unsupported'] : [200, OK]),
  bad400: () => [400, 'bad request'],
  e404: () => [404, 'it\\'s "quoted" 🐔 ' + 'x'.repeat(250)],
  e500: () => [500, 'boom 💥 ' + 'y'.repeat(300)],
  e429: () => [429, 'slow down'],
  flaky: (body, n) => (n === 1 ? [500, 'warming'] : [200, OK]),
  e302: () => [302, 'moved', { Location: '/elsewhere' }],
  notjson: () => [200, 'not json'],
  bomjson: () => [200, '\\ufeff' + OK],
  malempty: () => [200, '{}'],
  malnochoice: () => [200, '{"choices": []}'],
  malchoicedict: () => [200, '{"choices": {"a": 1}}'],
  malfloat: () => [200, '{"z": 1.0, "w": 1e100, "t": true, "n": null}'],
  mallong: () => [200, '{"choices": [{"finish_reason": "stop"}], "id": "' + 'i'.repeat(300) + '"}'],
  mallist: () => [200, '[]'],
  malmsgstr: () => [200, '{"choices": [{"message": "hi"}]}'],
  // M6 (#316 J103-AY): an answer nested N deep in all (the outer object counted), N from the path.
  deep: (body, n, rest) => [200, '{"choices": [{"message": {"role": "assistant", "content": "ok"}, "finish_reason": "stop"}], "x": ' + '['.repeat(Number(rest[1]) - 1) + ']'.repeat(Number(rest[1]) - 1) + '}'],
  slow: () => 'slow',
  hangup: () => 'hangup',
};
const pending = [];
const server = createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    const [, side, scenario, ...rest] = req.url.split('/');
    const key = side + '/' + scenario;
    const n = (counters.get(key) ?? 0) + 1;
    counters.set(key, n);
    appendFileSync(log, JSON.stringify({
      side, scenario, n, t: Number(process.hrtime.bigint() / 1000000n),
      method: req.method, path: '/' + [scenario, ...rest].join('/'),
      authorization: req.headers.authorization ?? null,
      contentType: req.headers['content-type'] ?? null,
      contentLength: req.headers['content-length'] ?? null,
      body: body.toString('base64'),
    }) + '\\n');
    const answer = (answers[scenario] ?? (() => [599, 'unknown scenario']))(body.toString('utf8'), n, rest);
    if (answer === 'hangup') { req.socket.destroy(); return; }
    if (answer === 'slow') { pending.push(res); return; }
    const [status, text, headers = {}] = answer;
    res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
    res.end(text);
  });
});
const closed = createServer();
closed.listen(0, '127.0.0.1', () => {
  const closedPort = closed.address().port;
  closed.close(() => {
    server.listen(0, '127.0.0.1', () => {
      process.stdout.write(server.address().port + ' ' + closedPort + '\\n');
    });
  });
});
process.on('SIGTERM', () => { for (const r of pending) r.destroy(); process.exit(0); });
`;

const U = (content) => [{ role: 'user', content }];

/**
 * L11's keys, each holding `L11_MARK`, which must appear in no answer, no request and no byte the
 * reference writes. The three the audit named (a newline, a character past Latin-1, a NUL) and the
 * rest of what one runtime sent and the other refused, or sent altered: a carriage return, DEL,
 * U+001F, a Latin-1 character, a lone surrogate, a trailing space or tab, and the empty key.
 */
const L11_MARK = 'L11SECRETMARK';
const L11_KEYS = [
  ['holding a newline', `sk-${L11_MARK}\nX`],
  ['holding a character past Latin-1', `sk-${L11_MARK}\u4e2dX`],
  ['holding a NUL', `sk-${L11_MARK}\u0000X`],
  ['holding a carriage return', `sk-${L11_MARK}\rX`],
  ['holding DEL', `sk-${L11_MARK}\u007fX`],
  ['holding U+001F', `sk-${L11_MARK}\u001fX`],
  ['holding a Latin-1 character', `sk-${L11_MARK}\u00e9X`],
  ['holding a lone surrogate', `sk-${L11_MARK}\udc80X`],
  ['ending in a space', `sk-${L11_MARK} `],
  ['ending in a tab', `sk-${L11_MARK}\t`],
  ['that is empty', ''],
];
/** `client.API_KEY_REFUSAL`, spelled here so a sentence both runtimes change together is red. */
const L11_SENTENCE =
  'invalid API key: it must be non-empty printable ASCII (tabs allowed) that does not end in a space or tab; nothing was sent';

/** `jsondepth.nestedTooDeeply('chat response')`, spelled here so a sentence both change together is red. */
const M6_SENTENCE = 'chat response is nested too deeply (more than 512 levels), so this refuses to read it';

/**
 * Every case. `scenario` picks the stub's answer; the rest are the client's inputs, spelled
 * once and handed to both runtimes.
 */
const CASES = [
  { id: 'a plain request', scenario: 'ok', messages: [{ role: 'system', content: 'be brief' }, { role: 'user', content: 'draft it' }] },
  {
    id: 'text that JSON.stringify and json.dumps escape differently',
    scenario: 'ok',
    messages: U('héllo "q" \\ \u0001\u001f\u007f  </script> ไทย 🐔\n\t'),
  },
  { id: 'a null content, a key, a seed and a response_format', scenario: 'ok', messages: U(null), apiKey: 'sk-test', seed: 7, responseFormat: { type: 'json_object' } },
  { id: 'a base URL with trailing slashes', scenario: 'ok', trailing: '//', messages: U('x') },
  { id: 'no usage block', scenario: 'nousage', messages: U('x') },
  { id: 'a float prompt_tokens and a null completion_tokens', scenario: 'oddusage', messages: U('x') },
  { id: 'a boolean prompt_tokens and a null content', scenario: 'boolusage', messages: U('x') },
  { id: 'counts below zero are not counts (J105-PT113)', scenario: 'lowusage', messages: U('x') },
  { id: 'a completion_tokens of NaN is 0 (J105-PT113)', scenario: 'nanusage', messages: U('x') },
  { id: 'a 400 that is about response_format, twice on one client', scenario: 'rf400', messages: U('x'), responseFormat: { type: 'json_object' }, calls: 2 },
  { id: 'a 400 that survives the drop', scenario: 'bad400', messages: U('x'), responseFormat: { type: 'json_object' } },
  { id: 'a 400 with no response_format', scenario: 'bad400', messages: U('x') },
  { id: 'a 404 with both quotes and a long body', scenario: 'e404', messages: U('x') },
  { id: 'a 500 every time', scenario: 'e500', messages: U('x') },
  { id: 'a 429 every time, two attempts', scenario: 'e429', messages: U('x'), maxRetries: 2 },
  { id: 'a 500 once, then a 200', scenario: 'flaky', messages: U('x') },
  { id: 'a redirect', scenario: 'e302', messages: U('x') },
  { id: 'one attempt', scenario: 'e500', messages: U('x'), maxRetries: 1 },
  { id: 'zero attempts', scenario: 'ok', messages: U('x'), maxRetries: 0 },
  { id: 'a body that is not JSON', scenario: 'notjson', messages: U('x') },
  { id: 'a body with a UTF-8 BOM', scenario: 'bomjson', messages: U('x') },
  { id: 'an empty object', scenario: 'malempty', messages: U('x') },
  { id: 'no choices', scenario: 'malnochoice', messages: U('x') },
  { id: 'choices as an object', scenario: 'malchoicedict', messages: U('x') },
  { id: 'a malformed body whose repr holds floats and constants', scenario: 'malfloat', messages: U('x') },
  { id: 'a malformed body whose repr is cut at 200', scenario: 'mallong', messages: U('x') },
  { id: 'a list for a body', scenario: 'mallist', messages: U('x') },
  { id: 'a string for a message', scenario: 'malmsgstr', messages: U('x') },
  { id: 'a lone surrogate in a message', scenario: 'ok', messages: U('a\udc80') },
  { id: 'a read that outlasts the timeout', scenario: 'slow', messages: U('x'), maxRetries: 1, timeoutMs: 300 },
  // L11 (#316 J103-A3, a security fix): a key `Bearer <key>` cannot carry unchanged on both is
  // refused before the first attempt, in one sentence that names no character of it.
  ...L11_KEYS.map(([what, apiKey]) => ({ id: `L11: an API key ${what}`, scenario: 'ok', messages: U('x'), apiKey, l11: true })),
  { id: 'L11: an API key with an inner space and tab is sent as it is', scenario: 'ok', messages: U('x'), apiKey: 'sk a\tb' },
  // M6 (#316 J103-AY, J103-AR M6): an answer nested past `PARSE_JSON_DEPTH` (512) is refused before
  // it is parsed, in one sentence on both; until J103-AY Node threw RangeError past ~1,600 and the
  // reference read to CPython's limit (~9,990 on 3.12) and then raised RecursionError.
  ...[2, 511, 512, 513, 1600, 5000, 9995, 20000].map((d) => ({ id: `M6: an answer nested ${d} deep`, scenario: 'deep', trailing: `/${d}`, messages: U('x'), maxRetries: 1, deep: d })),
  // F13: a failure of the connection, in the library's own words.
  { id: 'a refused connection', scenario: 'refused', messages: U('x'), maxRetries: 2, refused: true },
  { id: 'the peer hangs up', scenario: 'hangup', messages: U('x'), maxRetries: 2 },
];

/**
 * Each case gets its own path segment, so its requests can be told apart in the log: the
 * stub answers by the FIRST segment (`scenario`), and a case reusing a scenario adds a
 * second segment that is part of the compared path on both sides alike.
 */
function caseBase(c, side, port, closedPort) {
  const p = c.refused ? closedPort : port;
  const idx = CASES.indexOf(c);
  return `http://127.0.0.1:${p}/${side}/${c.scenario}/k${idx}${c.trailing ?? ''}`;
}

function nodeOutcome(e) {
  const err = { cls: e.name, msg: b64(e.message) };
  if (e.status_code !== undefined) {
    err.status = e.status_code;
    err.body = b64(e.body);
  }
  return { error: err };
}

function startStub(scratch) {
  const script = join(scratch, 'llm-client-stub.mjs');
  const log = join(scratch, 'llm-client-requests.jsonl');
  writeFileSync(script, STUB);
  writeFileSync(log, '');
  const child = spawn(process.execPath, [script, log], { stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((resolve, reject) => {
    let buf = '';
    child.on('error', reject);
    child.stdout.on('data', (d) => {
      buf += d;
      const nl = buf.indexOf('\n');
      if (nl >= 0) {
        const [port, closedPort] = buf.slice(0, nl).split(' ').map(Number);
        resolve({ child, log, port, closedPort });
      }
    });
  });
}

const requestView = (r) => ({
  method: r.method,
  path: r.path,
  authorization: r.authorization,
  contentType: r.contentType,
  contentLength: r.contentLength,
  body: r.body,
});

// platform-checked: `stub.child.kill('SIGTERM')` below only ends the stub; nothing is read
// from a handler, so TerminateProcess on Windows ends it the same way.
export async function run(ctx) {
  const { Message, OpenAICompatible } = await import(pathToFileURL(join(ctx.runtimeTs, 'dist', 'client.js')).href);
  const cases = [];
  const notes = [];
  const l11Streams = { py: null, node: '' };
  const stub = await startStub(ctx.scratch);
  let py;
  const node = [];
  try {
    const pyCase = (c) => ({
      base: caseBase(c, 'py', stub.port, stub.closedPort),
      model: 'm',
      api_key: c.apiKey ?? null,
      timeout: c.timeoutMs === undefined ? null : c.timeoutMs / 1000,
      max_retries: c.maxRetries ?? null,
      seed: c.seed ?? null,
      messages: c.messages,
      response_format: c.responseFormat ?? null,
      calls: c.calls ?? 1,
    });
    py = ctx.runPython(REF, { cases: CASES.map(pyCase) }).out;
    // L11: the reference again over the refused keys alone, its raw stdout and stderr kept.
    const raw = spawnSync(ctx.python, [REF], {
      input: JSON.stringify({ cases: CASES.filter((c) => c.l11).map(pyCase) }),
      encoding: 'utf8',
      timeout: 120_000,
    });
    l11Streams.py = { status: raw.status, text: `${raw.stdout}\n${raw.stderr}` };

    for (const c of CASES) {
      const opts = {};
      if (c.apiKey !== undefined) opts.apiKey = c.apiKey;
      if (c.timeoutMs !== undefined) opts.timeoutMs = c.timeoutMs;
      if (c.maxRetries !== undefined) opts.maxRetries = c.maxRetries;
      if (c.seed !== undefined) opts.seed = c.seed;
      const client = new OpenAICompatible(caseBase(c, 'node', stub.port, stub.closedPort), 'm', opts);
      const calls = [];
      for (let k = 0; k < (c.calls ?? 1); k += 1) {
        try {
          const r = await client.chat(c.messages.map((m) => new Message(m.role, m.content)), c.responseFormat === undefined ? {} : { response_format: c.responseFormat });
          calls.push({
            ok: {
              role: r.message.role,
              content: r.message.content,
              prompt_tokens: r.usage.prompt_tokens,
              completion_tokens: r.usage.completion_tokens,
              finish_reason: r.usage.finish_reason,
              verdict: r.usage.prompt_tokens_verdict,
            },
          });
        } catch (e) {
          calls.push(nodeOutcome(e));
          if (c.l11) l11Streams.node += `${String(e)}\n${e.stack ?? ''}\n`;
        }
      }
      node.push({ calls, memo: client._response_format_unsupported });
    }
  } finally {
    stub.child.kill('SIGTERM');
  }

  const rows = readFileSync(stub.log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const seen = (side, i) => rows.filter((r) => r.side === side && r.path.split('/')[2] === `k${i}`);

  CASES.forEach((c, i) => {
    const pyReq = seen('py', i);
    const ndReq = seen('node', i);
    cases.push({ name: `requests: ${c.id}`, kind: 'json', expected: pyReq.map(requestView), actual: ndReq.map(requestView) });
    cases.push({ name: `answer: ${c.id}`, kind: 'json', expected: py[i], actual: node[i] });
  });

  // ------------------------------------------------------------------ per-side literals

  const literal = (label, expected, pySide, ndSide) => {
    cases.push({ name: `${label} — python`, kind: 'json', expected, actual: pySide });
    cases.push({ name: `${label} — node`, kind: 'json', expected, actual: ndSide });
  };
  const at = (id) => CASES.findIndex((c) => c.id === id);
  const plain = at('a plain request');
  const plainBody =
    '{"model":"m","messages":[{"role":"system","content":"be brief"},{"role":"user","content":"draft it"}]}';
  const literalRequest = (side) =>
    seen(side, plain).map((r) => ({
      method: r.method,
      path: r.path,
      authorization: r.authorization,
      contentType: r.contentType,
      body: Buffer.from(r.body, 'base64').toString('utf8'),
    }));
  literal(
    'a plain request is POST /<base>/chat/completions, Bearer none, these bytes',
    [{ method: 'POST', path: `/ok/k${plain}/chat/completions`, authorization: 'Bearer none', contentType: 'application/json', body: plainBody }],
    literalRequest('py'),
    literalRequest('node'),
  );
  const e500 = at('a 500 every time');
  literal('a 500 is sent three times by default', 3, seen('py', e500).length, seen('node', e500).length);
  // The waits, read off the stub's clock: 0.5 s then 1 s. Lower bounds only, so a loaded
  // machine cannot redden it; a missing or halved wait still does.
  const gaps = (side) => {
    const t = seen(side, e500).map((r) => r.t);
    return [t[1] - t[0] >= 450, t[2] - t[1] >= 950];
  };
  literal('the backoff waits at least 0.5 s then 1 s', [true, true], gaps('py'), gaps('node'));
  const e404 = at('a 404 with both quotes and a long body');
  const msg = (o) => (o.calls[0].error ? Buffer.from(o.calls[0].error.msg, 'base64').toString('utf8') : null);
  literal(
    'a 404 is APIError with the body repr-quoted and cut to 200 code points',
    `API error 404: 'it\\'s "quoted" 🐔 ${'x'.repeat(184)}'`,
    msg(py[e404]),
    msg(node[e404]),
  );
  literal(
    'a 500 every time ends in this sentence',
    `chat failed after 3 attempts: server error 500: boom 💥 ${'y'.repeat(193)}`,
    msg(py[e500]),
    msg(node[e500]),
  );

  const failures = [['a refused connection', 2, 'connection refused'], ['the peer hangs up', 2, 'connection lost'], ['a read that outlasts the timeout', 1, 'timed out']];
  literal(
    'F13: a failed connection is TransportError in the library\'s own words',
    failures.map(([, n, words]) => ({ cls: 'TransportError', msg: `chat failed after ${n} attempts: ${words}` })),
    failures.map(([id]) => ({ cls: py[at(id)].calls[0].error?.cls, msg: msg(py[at(id)]) })),
    failures.map(([id]) => ({ cls: node[at(id)].calls[0].error?.cls, msg: msg(node[at(id)]) })),
  );

  // L11: both refuse every such key before a request, in the one sentence; the key is nowhere.
  const l11 = CASES.map((c, i) => [c, i]).filter(([c]) => c.l11);
  literal(
    'L11: every API key a header cannot carry is refused in one sentence, with no request sent',
    l11.map(() => ({ cls: 'BantamError', msg: L11_SENTENCE, requests: 0 })),
    l11.map(([, i]) => ({ cls: py[i].calls[0].error?.cls ?? 'ok', msg: msg(py[i]), requests: seen('py', i).length })),
    l11.map(([, i]) => ({ cls: node[i].calls[0].error?.cls ?? 'ok', msg: msg(node[i]), requests: seen('node', i).length })),
  );
  const decoded = (o) => o.calls.map((call) => (call.error ? Buffer.from(call.error.msg, 'base64').toString('utf8') : JSON.stringify(call))).join('\n');
  literal(
    'L11: no character of a refused key reaches an answer, a request, stdout or stderr',
    { answers: false, requests: false, streams: false },
    {
      answers: l11.some(([, i]) => decoded(py[i]).includes(L11_MARK)),
      requests: rows.some((r) => r.side === 'py' && JSON.stringify(r).includes(L11_MARK)),
      streams: l11Streams.py === null || l11Streams.py.status !== 0 || l11Streams.py.text.includes(L11_MARK),
    },
    {
      answers: l11.some(([, i]) => decoded(node[i]).includes(L11_MARK)),
      requests: rows.some((r) => r.side === 'node' && JSON.stringify(r).includes(L11_MARK)),
      streams: l11Streams.node.includes(L11_MARK),
    },
  );

  // M6: past 512 both refuse in `nestedTooDeeply`'s sentence; at 512 and under both read the answer.
  const deep = CASES.map((c, i) => [c, i]).filter(([c]) => c.deep !== undefined);
  const deepView = (o) => (o.calls[0].error ? { cls: o.calls[0].error.cls, msg: msg(o) } : { content: o.calls[0].ok.content });
  literal(
    'M6: an answer nested past 512 levels is refused in one sentence; 512 and under are read',
    deep.map(([c]) => (c.deep > 512 ? { cls: 'BantamError', msg: M6_SENTENCE } : { content: 'ok' })),
    deep.map(([, i]) => deepView(py[i])),
    deep.map(([, i]) => deepView(node[i])),
  );
  notes.push('one stub process serves both runtimes; every request is read back off its log, not reported by a runtime');
  // J99-1 (#316 G11 prep): the public answers no case above compared, and the pinned divergences.
  {
    const j99 = await j99Suite(ctx, 'llm-client');
    cases.push(...j99.cases);
    notes.push(...j99.notes);
  }
  return { cases, notes };
}
