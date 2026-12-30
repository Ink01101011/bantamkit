/**
 * What `--hook` and a server that starts load. Module loading is most of the time of a hook, which runs on
 * every tool call, so each test here lists the modules one process loaded and names those it may not.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import * as nodeModule from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const CLI = join(packageRoot, 'dist', 'cli.js');
const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'bk-hookload-')));
after(() => rmSync(scratch, { recursive: true, force: true }));

const MARK = 'loaded: ';
const hooks = join(scratch, 'hooks.mjs');
writeFileSync(
  hooks,
  `import { writeSync } from 'node:fs';
export async function load(url, context, next) {
  writeSync(2, ${JSON.stringify(MARK)} + url + '\\n');
  return next(url, context);
}
`,
);
const register = join(scratch, 'register.mjs');
// The hooks on the thread see a module that is loaded with `require` too; an older Node has only the others.
writeFileSync(
  register,
  `import * as module from 'node:module';
import { writeSync } from 'node:fs';
if (module.registerHooks) {
  module.registerHooks({ load(url, context, next) { writeSync(2, ${JSON.stringify(MARK)} + url + '\\n'); return next(url, context); } });
} else module.register(${JSON.stringify(pathToFileURL(hooks).href)});
`,
);

let n = 0;
function newHome(records = {}) {
  const home = join(scratch, `home-${n++}`);
  mkdirSync(join(home, '.bantamkit'), { recursive: true });
  for (const [name, text] of Object.entries(records)) writeFileSync(join(home, '.bantamkit', name), text);
  return home;
}

/** The bare names of the modules of this package, and of the packages it uses, that one run loaded. */
function loadedBy(args, input, home) {
  const run = spawnSync(process.execPath, ['--import', pathToFileURL(register).href, CLI, ...args], {
    cwd: home,
    input,
    encoding: 'utf8',
    env: { ...process.env, HOME: home, USERPROFILE: home, NODE_NO_WARNINGS: '1' },
  });
  assert.equal(run.status, 0, run.stderr);
  const urls = run.stderr.split('\n').filter((line) => line.startsWith(MARK)).map((line) => line.slice(MARK.length));
  return { stdout: run.stdout, names: new Set(urls.map((url) => /node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(url)?.[1] ?? url.split('/').pop())) };
}

const hook = (event, home, more = {}) =>
  loadedBy(['--hook'], JSON.stringify({ hook_event_name: event, session_id: 's', cwd: home, ...more }), home);
const none = (names, unwanted) => assert.deepEqual(unwanted.filter((name) => names.has(name)), []);

const NOT_FOR_A_HOOK = [
  'servecommand.js', 'pyargparse.js', 'pyjsonschema.js', 'schemacheck.js', 'server.js', 'client.js', 'clientroutes.js',
  'docread.js', 'zod', 'ajv', '@modelcontextprotocol/sdk', 'ex-workflow',
];

for (const [event, more] of [
  ['PostToolUse', { tool_name: 'Bash', tool_input: {}, tool_response: {} }],
  ['UserPromptSubmit', { prompt: 'where is the list of tools made' }],
  ['Stop', {}],
  ['SessionStart', { source: 'startup' }],
]) {
  test(`${event} loads no parser, no schema engine, no client and no server`, () => {
    const { names } = hook(event, newHome(), more);
    assert.ok(names.has('hookadapter.js'));
    none(names, [...NOT_FOR_A_HOOK, 'skillreport.js', 'skillpropose.js']);
  });
}

// An older Node cannot `require` an ES module: `lazymodules.ts` loads them all there. Node 20 can, unseen by the
// hooks above: what is loaded late does not show there.
const LAZY = { skip: process.features.require_module && nodeModule.registerHooks ? false : 'this Node loads every module at the start, or does not show the late ones' };

test('the parser of a skill file is not loaded where no skill is', LAZY, () => {
  none(hook('UserPromptSubmit', newHome(), { prompt: 'a word' }).names, ['skillfile.js']);
});

test('only the start of a session loads retention and the update signal', LAZY, () => {
  const start = ['retention.js', 'updatesignal.js', 'updatecheck.js'];
  none(hook('UserPromptSubmit', newHome(), { prompt: 'a word' }).names, [...start, 'npminstall.js']);
  const { names } = hook('SessionStart', newHome(), { source: 'startup' });
  assert.deepEqual(start.filter((name) => !names.has(name)), []);
});

test('no hook loads the grants reader or the touch graph without a grant or a file asked for', LAZY, () => {
  for (const event of ['UserPromptSubmit', 'SessionStart', 'Stop']) none(hook(event, newHome(), { prompt: 'a word' }).names, ['grantconfig.js', 'graph.js', 'recallfile.js']);
});

test('no hook loads the dream pass: it runs in a child', LAZY, () => {
  for (const event of ['UserPromptSubmit', 'SessionStart', 'Stop']) none(hook(event, newHome(), { prompt: 'a word' }).names, ['dream.js', 'dreamre.js']);
});

test('SessionStart loads the module of a skill line where its record is', () => {
  const audit = hook('SessionStart', newHome({ 'skill-audit.json': '{}' }), { source: 'startup' }).names;
  assert.deepEqual([audit.has('skillreport.js'), audit.has('skillpropose.js')], [true, false]);
  for (const name of ['skills-state.json', 'skill-proposals.json']) {
    const { names } = hook('SessionStart', newHome({ [name]: '{}' }), { source: 'startup' });
    assert.ok(names.has('skillpropose.js'), name);
  }
});

test('the names of the records are those of the modules that write them', async () => {
  const load = (name) => import(`../dist/${name}.js`);
  const { LINE_FILES } = await load('hookshell');
  assert.deepEqual(LINE_FILES.audit, [(await load('skillreport')).STATE_NAME]);
  assert.deepEqual(LINE_FILES.propose, [(await load('skillfile')).STATE_NAME, (await load('skillminecore')).PROPOSALS_NAME]);
});

const frame = (id, method, params) => JSON.stringify({ jsonrpc: '2.0', ...(id === null ? {} : { id }), method, params });
const HELLO = [
  frame(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } }),
  frame(null, 'notifications/initialized', {}),
];

test('a server lists its tools without the workflow engine, and loads it for a workflow tool', () => {
  const serve = (...lines) => {
    const home = newHome();
    return loadedBy(['--store', join(home, 'store')], `${[...HELLO, ...lines].join('\n')}\n`, home);
  };
  const listed = serve(frame(2, 'tools/list', {}));
  assert.ok(listed.stdout.includes('workflow_status'));
  none(listed.names, ['workflowtools.js', 'ex-workflow']);
  const called = serve(frame(2, 'tools/call', { name: 'workflow_status', arguments: {} }));
  assert.ok(called.names.has('ex-workflow'));
});

test('a server that starts has every module a hook loads late: an update may replace the files under it', () => {
  const text = readFileSync(new URL('../src/lazymodules.ts', import.meta.url), 'utf8');
  const late = new Set([...text.matchAll(/typeof import\('([^']+)'\)|lazy\('([^']+)'\)/g)].map((m) => (m[1] ?? m[2]).split('/').pop()));
  assert.ok(late.size >= 8, [...late].join());
  const home = newHome();
  const { names } = loadedBy([], `${HELLO.join('\n')}\n`, home);
  assert.deepEqual([...late].filter((name) => !names.has(name)), []);
});

test('calls written behind the first workflow call are answered after it, in order', () => {
  const home = newHome();
  const call = (id, name, args) => frame(id, 'tools/call', { name, arguments: args });
  const { stdout } = loadedBy(
    ['--store', join(home, 'store')],
    `${[
      ...HELLO,
      call(2, 'memory_recall', { query: 'anything' }),
      call(3, 'workflow_status', { path: join(home, 'none.json') }),
      call(4, 'memory_recall', { query: 'anything' }),
      call(5, 'workflow_status', { path: join(home, 'none.json') }),
      call(6, 'build_identity', {}),
    ].join('\n')}\n`,
    home,
  );
  const ids = stdout.trim().split('\n').map((line) => JSON.parse(line).id);
  assert.deepEqual(ids, [1, 2, 3, 4, 5, 6]);
});

test('the HTTP modules of Node are loaded for the first route, not with the client', () => {
  const at = JSON.stringify(pathToFileURL(join(packageRoot, 'dist', 'clientroutes.js')).href);
  const code = `const { Routes } = await import(${at});
const has = () => process.moduleLoadList.includes('NativeModule http');
const before = has(); const routes = new Routes(1000, {}); const made = has();
routes.to(new URL('http://127.0.0.1:1/')); console.log(JSON.stringify([before, made, has()])); routes.close();`;
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' });
  assert.equal(run.stdout.trim(), '[false,false,true]', run.stderr);
});
