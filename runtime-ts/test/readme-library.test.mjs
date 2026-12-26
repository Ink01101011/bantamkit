/**
 * The library section of the npm README: its small agent, pasted into a strict TypeScript project,
 * compiles and runs against a scripted endpoint on this machine; its names are exports.
 */
import './_sandbox.mjs';

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

import * as bk from '../dist/index.js';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const readme = readFileSync(join(root, 'README.md'), 'utf8').replaceAll('\r\n', '\n');
const section = readme.slice(readme.indexOf('## 🧩 Module API'), readme.indexOf('## 🧱 Under the hood'));
const example = /### A small agent\n[\s\S]*?```ts\n([\s\S]*?)```/.exec(section)?.[1];
const ENDPOINT = 'http://localhost:11434/v1';

/** The example as a consumer's own project compiles it: the folder of the built program. */
function compile(source) {
  const consumer = realpathSync.native(mkdtempSync(join(tmpdir(), 'bk-readme-')));
  const modules = join(consumer, 'node_modules');
  const pkg = join(modules, 'bantamkit-mcp');
  mkdirSync(pkg, { recursive: true });
  for (const name of ['dist', 'package.json']) cpSync(join(root, name), join(pkg, name), { recursive: true });
  // What is in a checkout beside the package and not in the built copy: the asset pack.
  cpSync(bk.assetsRoot(), join(pkg, 'assets'), { recursive: true });
  for (const name of readdirSync(join(root, 'node_modules'))) {
    if (name === 'typescript' || name.startsWith('.')) continue;
    symlinkSync(join(root, 'node_modules', name), join(modules, name), 'junction');
  }
  writeFileSync(join(consumer, 'package.json'), '{"type": "module"}');
  writeFileSync(join(consumer, 'agent.ts'), source);
  const program = ts.createProgram([join(consumer, 'agent.ts')], {
    strict: true,
    noUncheckedIndexedAccess: true,
    skipLibCheck: false,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    target: ts.ScriptTarget.ES2022,
    types: ['node'],
    typeRoots: [join(modules, '@types')],
    outDir: join(consumer, 'out'),
    rootDir: consumer,
  });
  const emitted = program.emit();
  const said = [...ts.getPreEmitDiagnostics(program), ...emitted.diagnostics].map((d) =>
    ts.flattenDiagnosticMessageText(d.messageText, '\n'),
  );
  assert.deepEqual(said, []);
  return consumer;
}

/** An endpoint that gives these answers in turn, and keeps what it was asked. */
async function endpoint(answers) {
  const asked = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      asked.push(JSON.parse(body));
      const [status, answer] = answers.shift() ?? [500, {}];
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(answer));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { asked, server, url: `http://127.0.0.1:${server.address().port}/v1` };
}

const reply = (message) => [
  200,
  { choices: [{ message: { role: 'assistant', ...message }, finish_reason: 'stop' }], usage: { prompt_tokens: 7, completion_tokens: 3 } },
];
const wantsPrice = reply({
  content: null,
  tool_calls: [{ id: 'c1', type: 'function', function: { name: 'price_lookup', arguments: '{"item": "widget"}' } }],
});

async function runAgainst(answers) {
  const { asked, server, url } = await endpoint(answers);
  let consumer;
  try {
    assert.ok(example.includes(`'${ENDPOINT}'`), 'the example names the endpoint this test replaces');
    consumer = compile(example.replace(ENDPOINT, url));
    const child = spawn(process.execPath, [join(consumer, 'out', 'agent.js')], {
      env: { ...process.env, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1' },
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk) => (out += chunk));
    child.stderr.on('data', (chunk) => (err += chunk));
    const status = await new Promise((resolve) => child.on('close', resolve));
    return { asked, status, out, err };
  } finally {
    server.close();
    if (consumer) rmSync(consumer, { recursive: true, force: true });
  }
}

test('the README agent compiles strictly, calls its tool and prints the answer', async () => {
  const run = await runAgainst([wantsPrice, reply({ content: 'A widget costs 25.' })]);
  assert.equal(run.status, 0, run.err);
  assert.equal(run.out, 'A widget costs 25.\ntokens: 20\n');
  assert.equal(run.asked[1].messages.at(-1).content, 'widget price: 25');
});

test('the README agent says why a refused model call ended the run', async () => {
  const run = await runAgainst([[401, { error: 'no such key' }]]);
  assert.equal(run.status, 0, run.err);
  assert.equal(run.out, '');
  assert.match(run.err, /^the run failed: API error 401/);
});

test('every name in the README table of the library is exported', () => {
  const rows = section.split('\n').filter((line) => line.startsWith('| ') && !line.includes('specifier'));
  const names = rows.slice(rows.findIndex((line) => line.startsWith('| area |')) + 1).flatMap((line) =>
    [...line.matchAll(/`([^`]+)`/g)].map((m) => m[1]),
  );
  assert.ok(names.length > 30, 'the table was found');
  const entry = readFileSync(join(root, 'dist', 'index.d.ts'), 'utf8');
  const types = new Set([...entry.matchAll(/export type \{([^}]*)\}/g)].flatMap((m) => m[1].split(',').map((n) => n.trim())));
  assert.deepEqual(names.filter((name) => !(name in bk) && !types.has(name)), []);
});
