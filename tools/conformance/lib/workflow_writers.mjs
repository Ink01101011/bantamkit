/**
 * Node and Python writing one job at once (#375): every writer adds its own units to one job file,
 * all from the same instant, and calls again while the answer is that the lock is held or was taken
 * over, as a caller does. One writer of each runtime kills itself with the lock held, its new text
 * written and not yet renamed over the job. A unit that was answered `changed` must be in the file,
 * a killed writer's unit must not, and the lock of a dead holder must not stop the others.
 *
 * The rename is caught through the OS call both runtimes make (`fs.renameSync`, `os.replace`), and
 * it waits a little in every other writer, so that the writers do overlap.
 *
 * POSIX only: the killed holder is a signal.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const STATE = '.workflow/jobs/w.json';
/** The writers of one runtime that live, and the units each of them adds. */
const WRITERS = 6;
const EACH = 4;

const PY = `
import json, os, signal, sys, time
from bantamkit import workflowtools
name, at, mode, units, state = sys.argv[1], float(sys.argv[2]), sys.argv[3], json.loads(sys.argv[4]), sys.argv[5]
real = os.replace
def replace(a, b, *x, **k):
    if str(b).endswith("w.json"):
        if mode == "kill":
            os.kill(os.getpid(), signal.SIGKILL)
        time.sleep(0.02)
    return real(a, b, *x, **k)
os.replace = replace
while time.time() < at:
    time.sleep(0.001)
done, refused, again, end = [], [], 0, time.time() + 60
for unit in units:
    while True:
        given = {"state": state, "op": "add", "args": {"units": [{"id": unit, "title": unit}]}}
        answer = workflowtools.run_workflow_tool("workflow_change", given)
        reason = str(answer.get("reason", ""))
        held = "is locked by process" in reason or "was taken over" in reason
        if answer["result"] != "error" or time.time() > end or not held:
            break
        again += 1
    if answer["result"] == "changed":
        done.append(unit)
    else:
        refused.append(reason)
print(json.dumps({"writer": name, "done": done, "refused": refused, "again": again}))
`;

const nodeWriter = (dist) => `
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const [name, at, mode, units, state] = process.argv.slice(1);
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const real = fs.renameSync;
fs.renameSync = (a, b) => {
  if (String(b).endsWith('w.json')) {
    if (mode === 'kill') process.kill(process.pid, 'SIGKILL');
    sleep(20);
  }
  return real(a, b);
};
syncBuiltinESMExports();
const { runWorkflowTool } = await import(${JSON.stringify(new URL('mcp/workflowtools.js', dist).href)});
const { fromJs, toJs } = await import(${JSON.stringify(new URL('pyjson.js', dist).href)});
while (Date.now() < Number(at) * 1000) sleep(1);
const done = [], refused = [];
let again = 0;
const end = Date.now() + 60000;
for (const unit of JSON.parse(units)) {
  let answer;
  for (;;) {
    const given = { state, op: 'add', args: { units: [{ id: unit, title: unit }] } };
    answer = toJs(runWorkflowTool('workflow_change', new Map(Object.entries(given).map(([k, v]) => [k, fromJs(v)]))));
    const held = /is locked by process|was taken over/.test(String(answer.reason));
    if (answer.result !== 'error' || Date.now() > end || !held) break;
    again += 1;
  }
  if (answer.result === 'changed') done.push(unit);
  else refused.push(String(answer.reason));
}
process.stdout.write(JSON.stringify({ writer: name, done, refused, again }) + '\\n');
`;

/** One process under a hard limit. */
function child(cmd, args, options) {
  return new Promise((resolve) => {
    const c = spawn(cmd, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000, killSignal: 'SIGKILL' });
    let out = '';
    let err = '';
    c.stdout.on('data', (d) => (out += d));
    c.stderr.on('data', (d) => (err += d));
    c.on('error', (e) => (err += String(e)));
    c.on('close', (code, signal) => resolve({ code, signal, out, err }));
  });
}

export async function writerCases(ctx) {
  if (process.platform === 'win32') return { cases: [], notes: ['writers at once: skipped on win32'] };
  const repo = join(ctx.scratch, 'workflow-writers');
  rmSync(repo, { recursive: true, force: true });
  mkdirSync(repo, { recursive: true });
  const dist = pathToFileURL(join(ctx.runtimeTs, 'dist', '/'));
  const env = {
    ...process.env,
    BANTAMKIT_ASSETS: join(ctx.repoRoot, 'assets'),
    PYTHONPATH: [join(ctx.repoRoot, 'runtime-py', 'src'), process.env.PYTHONPATH].filter(Boolean).join(':'),
    PYTHONDONTWRITEBYTECODE: '1',
  };
  const evaluate = (script, args) =>
    child(process.execPath, ['--input-type=module', '-e', script, '--', ...args], { cwd: repo, env });
  const script = nodeWriter(dist);
  const run = (runtime, name, at, mode, units) => {
    const args = [name, String(at), mode, JSON.stringify(units), STATE];
    return runtime === 'python' ? child(ctx.python, ['-c', PY, ...args], { cwd: repo, env }) : evaluate(script, args);
  };

  const opened = await evaluate(
    `const { runWorkflowTool } = await import(${JSON.stringify(new URL('mcp/workflowtools.js', dist).href)});
     const { fromJs, toJs } = await import(${JSON.stringify(new URL('pyjson.js', dist).href)});
     const given = { job: { id: 'w', goal: 'g' }, units: [{ id: 'first', title: 'first' }], write: true };
     console.log(toJs(runWorkflowTool('workflow_draft', new Map(Object.entries(given).map(([k, v]) => [k, fromJs(v)])))).result);`,
    [],
  );
  const cases = [
    { name: 'writers at once: the job was opened', kind: 'string', expected: 'written', actual: opened.out.trim() || opened.err.slice(-400) },
  ];

  // the two that die start first, so that each takes the lock while no other writer holds it
  const start = Date.now() / 1000 + 2;
  const dying = ['python', 'node'].map((runtime, i) =>
    run(runtime, `${runtime}-killed`, start + i * 0.8, 'kill', [`${runtime}-killed`]),
  );
  const writers = [];
  for (let n = 0; n < WRITERS; n++)
    for (const runtime of ['python', 'node'])
      writers.push(
        run(runtime, `${runtime}-${n}`, start + 0.4, 'plain', Array.from({ length: EACH }, (_, k) => `${runtime}-${n}-${k}`)),
      );
  const [killed, ran] = await Promise.all([Promise.all(dying), Promise.all(writers)]);

  const done = [];
  const refused = [];
  const broken = [];
  let again = 0;
  for (const r of ran) {
    try {
      const answer = JSON.parse(r.out.trim().split('\n').pop());
      done.push(...answer.done);
      refused.push(...answer.refused);
      again += answer.again;
    } catch {
      broken.push(`exit ${r.code} ${r.signal ?? ''}: ${r.err.slice(-400)}`);
    }
  }
  let units = [];
  try {
    units = Object.keys(JSON.parse(readFileSync(join(repo, STATE), 'utf8')).items);
  } catch (e) {
    broken.push(`the job file does not read: ${e.message}`);
  }
  const locks = readdirSync(join(repo, '.workflow', 'jobs')).filter((f) => f.endsWith('.lock'));
  cases.push({
    name: 'writers at once: the two holders were killed',
    kind: 'json',
    expected: ['SIGKILL', 'SIGKILL'],
    actual: killed.map((r) => r.signal ?? `exit ${r.code}: ${r.out}${r.err.slice(-400)}`),
  });
  cases.push({
    name: 'writers at once: no write is lost, none is refused and no lock is left',
    kind: 'json',
    expected: { done: WRITERS * EACH * 2, lost: [], killedWrites: [], refused: [], broken: [], locks: [] },
    actual: {
      done: done.length,
      lost: done.filter((u) => !units.includes(u)),
      killedWrites: units.filter((u) => u.endsWith('-killed')),
      refused,
      broken,
      locks,
    },
  });
  rmSync(repo, { recursive: true, force: true });
  return { cases, notes: [`writers at once: ${WRITERS * 2} writers of ${EACH} units, ${again} calls made again`] };
}
