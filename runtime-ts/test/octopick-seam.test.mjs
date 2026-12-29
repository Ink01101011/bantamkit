/**
 * The seam to Octopick (`src/octopick.ts`), and `--hook` in an install where a module cannot be loaded.
 * The answers of the seam in Node and in Python are compared by `tests/python/test_octopick_seam.py`.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const dist = join(packageRoot, 'dist');
const CLI = join(dist, 'cli.js');
const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'bk-octopick-')));
after(() => rmSync(scratch, { recursive: true, force: true }));

const filesOf = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));

test('the seam has the three names', async () => {
  const seam = await import(pathToFileURL(join(dist, 'octopick.js')).href);
  assert.deepEqual(Object.keys(seam).sort(), ['PostingTable', 'RowTable', 'projectRuns']);
});

test('only octopick.ts imports the package', () => {
  const src = join(packageRoot, 'src');
  const asks = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"]octopick(?:\/[^'"]*)?['"]/;
  const found = filesOf(src).filter((file) => asks.test(readFileSync(file, 'utf8'))).map((file) => relative(src, file));
  assert.deepEqual(found, ['octopick.ts']);
});

const sources = process.env.CRABPOT_SOURCES;
test('the pinned Octopick sources do not name bantamkit', { skip: sources ? false : 'CRABPOT_SOURCES is not set: no pinned sources to read' }, () => {
  const pin = JSON.parse(readFileSync(join(packageRoot, '..', 'tools', 'crabpot', 'pin.json'), 'utf8'));
  const files = filesOf(join(sources, `octopick-${pin.packages.octopick.rev}`, 'src'));
  assert.ok(files.length > 0);
  assert.deepEqual(files.filter((file) => /bantam/i.test(readFileSync(file, 'utf8'))), []);
});

// A loader that does not find one module: a package by its bare name, or a file of the build by its path.
const MARK = 'refused: ';
const hooks = join(scratch, 'hooks.mjs');
writeFileSync(
  hooks,
  `import { writeSync } from 'node:fs';
let name;
export async function initialize(data) { name = data; }
function refuse() {
  writeSync(2, ${JSON.stringify(MARK)} + name + '\\n');
  throw Object.assign(new Error('Cannot find module ' + name), { code: 'ERR_MODULE_NOT_FOUND' });
}
export async function resolve(specifier, context, next) {
  if (specifier === name) refuse();
  const found = await next(specifier, context);
  if (found.url.endsWith('/dist/' + name)) refuse();
  return found;
}
`,
);
function registerFor(name) {
  const file = join(scratch, `register-${name.replaceAll('/', '-')}.mjs`);
  writeFileSync(file, `import { register } from 'node:module';\nregister(${JSON.stringify(pathToFileURL(hooks).href)}, { data: ${JSON.stringify(name)} });\n`);
  return pathToFileURL(file).href;
}

let n = 0;
function newHome() {
  const home = join(scratch, `home-${n++}`);
  mkdirSync(home, { recursive: true });
  return home;
}
const logOf = (home) => join(home, '.bantamkit', 'hooks', 'hook-log.jsonl');
const linesOf = (home) => (existsSync(logOf(home)) ? readFileSync(logOf(home), 'utf8').split('\n').filter(Boolean) : []);
const envFor = (home) => ({ ...process.env, HOME: home, USERPROFILE: home, NODE_NO_WARNINGS: '1' });

function hookWithout(name, event, more) {
  const home = newHome();
  const run = spawnSync(process.execPath, ['--import', registerFor(name), CLI, '--hook'], {
    cwd: home,
    input: JSON.stringify({ hook_event_name: event, session_id: 's', cwd: home, ...more }),
    encoding: 'utf8',
    env: envFor(home),
  });
  return { run, lines: linesOf(home), refused: run.stderr.includes(MARK + name) };
}

test('the loader of these tests refuses the package', () => {
  const run = spawnSync(process.execPath, ['--import', registerFor('octopick'), '--input-type=module', '-e', `await import(${JSON.stringify(pathToFileURL(join(dist, 'octopick.js')).href)})`], {
    encoding: 'utf8',
    env: envFor(newHome()),
  });
  assert.notEqual(run.status, 0);
  assert.ok(run.stderr.includes(`${MARK}octopick`), run.stderr);
});

const EVENTS = [
  ['UserPromptSubmit', { prompt: 'where is the list of tools made' }],
  ['SessionStart', { source: 'startup' }],
  ['PreToolUse', { tool_name: 'Read', tool_input: { file_path: 'a.txt' } }],
  ['PostToolUse', { tool_name: 'Bash', tool_input: {}, tool_response: {} }],
];

/** `required`: whether a hook reaches the module today. Where it does not, the hook runs as with it. */
for (const [name, required] of [['octopick', false], ['memory/store.js', true]]) {
  for (const [event, more] of EVENTS) {
    test(`${event} without ${name} ends with exit 0`, () => {
      const { run, lines, refused } = hookWithout(name, event, more);
      assert.equal(run.status, 0, run.stderr);
      if (required) assert.ok(refused, 'the hook no longer reaches this module: choose another');
      if (!refused) return;
      assert.equal(run.stdout, '');
      assert.equal(lines.length, 1, lines.join('\n'));
      const row = JSON.parse(lines[0]);
      assert.deepEqual(Object.keys(row), ['ts', 'ms', 'event', 'error']);
      assert.equal(row.event, 'error');
      assert.ok(row.error.includes(`Cannot find module ${name}`), row.error);
    });
  }
}

test('hookfailure writes the error line where the adapter logs, and rotates as it does', async () => {
  const load = (file) => import(pathToFileURL(join(dist, file)).href);
  const [mine, adapter] = await Promise.all([load('hookfailure.js'), load('hookadapter.js')]);
  // The adapter's own log line: input that is no JSON object.
  const adapterLogs = () => adapter.hookInput(adapter.newRun({}), 'no json');
  const before = [process.env.HOME, process.env.USERPROFILE];
  const written = (log, failure, held) => {
    const home = newHome();
    process.env.HOME = process.env.USERPROFILE = home;
    if (held) {
      mkdirSync(dirname(logOf(home)), { recursive: true });
      writeFileSync(logOf(home), held);
    }
    log(failure);
    const rotated = existsSync(`${logOf(home)}.1.gz`);
    return { rotated, lines: linesOf(home).map((line) => line.replace(/^\{"ts":"[^"]*","ms":\d+,/, '{')) };
  };
  try {
    for (const failure of [new Error('é \u{1F600} \ud800 "q"\nnext'), 'a string', undefined, { toString: () => 'object' }]) {
      const got = written(mine.logHookFailure, failure);
      const error = String((failure instanceof Error && failure.stack) || failure);
      assert.deepEqual(got, { rotated: false, lines: [JSON.stringify({ event: 'error', error })] });
    }
    const full = `${'{"a":1}\n'.repeat(130_000)}`;
    // `written` reads the one log both name: each leaves its line there, in the same shape.
    assert.equal(written(adapterLogs).lines.length, 1);
    const [got, theirs] = [written(mine.logHookFailure, 'x', full), written(adapterLogs, undefined, full)];
    assert.ok(got.rotated);
    assert.ok(theirs.rotated);
    assert.equal(got.lines.length, theirs.lines.length);
  } finally {
    [process.env.HOME, process.env.USERPROFILE] = before;
  }
});
