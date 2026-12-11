/**
 * #351 (J101-1): mixed-runtime concurrency over one scratch checkpoint — the issue's acceptance
 * ("8/16/40 concurrent mixed Python and Node clock_outs still lose no update") and the two holders
 * a lock must survive: one killed mid-write and one slower than the stale window.
 *
 * Each scenario writes a checkpoint of N independent units (every one briefed in the ledger, so
 * each may be clocked out), starts N processes, even ones Python (`bantamkit.shiftwork`) and odd
 * ones Node (`dist/shiftwork.js`), all spinning until one start instant, and has each clock out
 * its own unit, retrying while the answer is the lock refusal (`checkpoint locked by another
 * clock-out`) or the fence (`checkpoint lock lost to another clock-out`), as a caller does. An
 * update is LOST when a process answered `ok` and its unit is not `done` on disk. Every child runs
 * under a hard timeout and is awaited; its pid is recorded in the case notes.
 *
 * The stale window is shortened through the seam both runtimes read (`lockStaleMs` on Node,
 * `bantamkit.shiftwork.LOCK_STALE_MS` on Python, and, so the same harness can be run against the
 * tree before #351, the generated module's constant), never by sleeping 30 s. `widen` makes the
 * windows a race needs wider on purpose: child i sleeps 20 + 6i ms before it unlinks a `*.lock` and
 * 30 ms before it renames its temp over the checkpoint, through the OS calls both runtimes make
 * (Python's `os.unlink` / `os.replace`, Node's `fs.unlinkSync` / `fs.renameSync` swapped with
 * `syncBuiltinESMExports`). `kill` makes one child SIGKILL itself after its temp is written and
 * before the rename (lock held, temp left); `slow` makes one child sleep 3 stale windows there.
 *
 * POSIX only: the killed holder is a signal, and pids are only asked about there.
 */
import { spawn, spawnSync } from 'node:child_process';
import { hostname } from 'node:os';
import { mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const unit = (id) => ({ id, title: id, brief_path: `briefs/${id}.md`, status: 'todo', role: 'implementer', depends_on: [], verify: 'true' });
const doc = (ids) => ({
  version: 1,
  job: { id: 'j101-concurrency', goal: 'g', done_definition: 'd', constraints: ['c'] },
  plan: { cursor: ids[0], units: ids.map(unit) },
  state: { repo: { branch: 'b', head_sha: 'abc1234', dirty: false }, artifacts: [], external: [] },
  history: [],
  retro: [],
  handoff: { next_action: 'go', open_questions: [], do_not: [] },
});

const PY = `
import json, os, signal, sys, time
cp, unit, at, mode, stale, widen, slow, stagger = sys.argv[1], sys.argv[2], float(sys.argv[3]), sys.argv[4], int(sys.argv[5]), sys.argv[6] == "1", int(sys.argv[7]), int(sys.argv[8])
from bantamkit import shiftwork as ops
try:
    import bantamkit._generated.shiftwork as gen
except ImportError:  # 0.40.x: the hand-written module is the engine
    gen = ops
if stale:
    ops.LOCK_STALE_MS = stale
    gen.LOCK_STALE_MS = stale
ops.LOCK_WAIT_MS = 2000
name = os.path.basename(cp)
real_unlink, real_replace = os.unlink, os.replace
def unlink(p, *a, **k):
    if widen and str(p).endswith(".lock"):
        time.sleep((20 + stagger) / 1000)
    return real_unlink(p, *a, **k)
def replace(a, b, *x, **k):
    if str(a).endswith(".tmp") and str(b).endswith(name):
        if mode == "kill":
            os.kill(os.getpid(), signal.SIGKILL)
        if mode == "slow":
            time.sleep(slow / 1000)
        if widen:
            time.sleep(0.03)
    return real_replace(a, b, *x, **k)
os.unlink, os.replace = unlink, replace
while time.time() < at:
    pass
tries, answer, end = 0, None, time.time() + 60
while True:
    tries += 1
    answer = ops.clock_out(cp, unit, "done", {}, {"unit": unit, "outcome": "x"})
    reason = answer.get("reason", "")
    if answer["result"] == "ok" or time.time() > end or not reason.startswith(("checkpoint locked by another clock-out", "checkpoint lock lost to another clock-out")):
        break
print(json.dumps({"pid": os.getpid(), "runtime": "python", "unit": unit, "answer": answer, "tries": tries}))
`;

const nodeChild = (dist) => `
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const [cp, unit, at, mode, stale, widen, slow, stagger] = process.argv.slice(1);
const name = cp.split('/').pop();
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const realUnlink = fs.unlinkSync, realRename = fs.renameSync;
fs.unlinkSync = (p) => { if (widen === '1' && String(p).endsWith('.lock')) sleep(20 + Number(stagger)); return realUnlink(p); };
fs.renameSync = (a, b) => {
  if (String(a).endsWith('.tmp') && String(b).endsWith(name)) {
    if (mode === 'kill') process.kill(process.pid, 'SIGKILL');
    if (mode === 'slow') sleep(Number(slow));
    if (widen === '1') sleep(30);
  }
  return realRename(a, b);
};
syncBuiltinESMExports();
const sw = await import(${JSON.stringify(new URL('shiftwork.js', dist).href)});
const { fromJs, toJs } = await import(${JSON.stringify(new URL('pyjson.js', dist).href)});
while (Date.now() < Number(at) * 1000);
let tries = 0, answer, end = Date.now() + 60000;
const options = { lockWaitMs: 2000, ...(Number(stale) ? { lockStaleMs: Number(stale) } : {}) };
for (;;) {
  tries += 1;
  answer = toJs(sw.clockOut(cp, unit, 'done', fromJs({}), fromJs({ unit, outcome: 'x' }), null, options));
  const reason = answer.reason ?? '';
  if (answer.result === 'ok' || Date.now() > end || !(reason.startsWith('checkpoint locked by another clock-out') || reason.startsWith('checkpoint lock lost to another clock-out'))) break;
}
process.stdout.write(JSON.stringify({ pid: process.pid, runtime: 'node', unit, answer, tries }) + '\\n');
`;

/** Run one child under a hard timeout; resolves `{pid, code, signal, out, timedOut}`. */
function child(cmd, args, env, limitMs) {
  return new Promise((resolve) => {
    const c = spawn(cmd, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      c.kill('SIGKILL');
    }, limitMs);
    c.stdout.on('data', (d) => (out += d));
    c.stderr.on('data', (d) => (err += d));
    c.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ pid: c.pid, code, signal, out, err, timedOut });
    });
  });
}

/**
 * How one runtime is started: `python` / `node` are this tree's (`ctx.python`, `ctx.runtimeTs`);
 * `ctx.runtimes` may add others by name (`{ kind: 'python', pythonPath }` / `{ kind: 'node',
 * dist }`), which is how the compatibility matrix brings in a 0.40.x build from outside the tree.
 */
function runtimeOf(ctx, name) {
  if (name === 'python') return { kind: 'python', pythonPath: null };
  if (name === 'node') return { kind: 'node', dist: pathToFileURL(join(ctx.runtimeTs, 'dist', '/')) };
  const r = ctx.runtimes?.[name];
  if (!r) throw new Error(`unknown runtime ${name}`);
  return r.kind === 'node' ? { kind: 'node', dist: pathToFileURL(join(r.dist, '/')) } : r;
}

/**
 * One scenario. `n` children (runtimes cycling through `mix`, Python and Node by default), plus
 * the optional `kill` / `slow` child (its runtime named), which starts first; `stalePlant` plants
 * a lock whose holder is a reaped child on this host, aged past the window, before anyone starts
 * (the herd on a dead lock).
 */
export async function j101Scenario(ctx, root, label, { n, stale = 0, widen = false, kill = null, slow = null, stalePlant = false, mix = ['python', 'node'] }) {
  const dir = join(root, label);
  mkdirSync(dir, { recursive: true });
  const cp = join(dir, 'cp.json');
  const ids = Array.from({ length: n }, (_, i) => `U${i}`);
  const special = kill ?? slow;
  if (special) ids.push('S0');
  writeFileSync(cp, `${JSON.stringify(doc(ids), null, 2)}\n`);
  writeFileSync(`${cp}.log.jsonl`, ids.map((u) => `{"event": "brief", "role": "implementer", "ts": "x", "unit": "${u}"}\n`).join(''));
  if (stalePlant) {
    const dead = spawnSync(process.execPath, ['-e', '0']).pid;
    writeFileSync(`${cp}.lock`, `${dead}\n${hostname()}\n0123456789abcdef\n`);
    const old = Date.now() / 1000 - 3600;
    utimesSync(`${cp}.lock`, old, old);
  }

  const slowMs = stale * 3;
  const start = Date.now() / 1000 + 1.5 + n * 0.05;
  const run = (name, id, mode, at, stagger = 0) => {
    const args = [cp, id, String(at), mode, String(stale), widen ? '1' : '0', String(slowMs), String(stagger)];
    const r = runtimeOf(ctx, name);
    if (r.kind === 'python') {
      const env = { ...process.env, ...(r.pythonPath ? { PYTHONPATH: r.pythonPath } : {}) };
      return child(ctx.python, ['-c', PY, ...args], env, 120000).then((x) => ({ ...x, runtime: name }));
    }
    return child(process.execPath, ['--input-type=module', '-e', nodeChild(r.dist), '--', ...args], { ...process.env }, 120000).then((x) => ({ ...x, runtime: name }));
  };
  const jobs = [];
  if (special) jobs.push(run(special, 'S0', kill ? 'kill' : 'slow', start));
  ids.slice(0, n).forEach((id, i) => jobs.push(run(mix[i % mix.length], id, 'plain', start + (special ? 0.4 : 0), 6 * i)));
  const ran = await Promise.all(jobs);
  const answers = [];
  const broken = [];
  for (const r of ran) {
    const line = r.out.trim().split('\n').pop();
    if (r.timedOut) broken.push(`pid ${r.pid} timed out`);
    else if (kill && r.signal === 'SIGKILL') answers.push({ pid: r.pid, runtime: r.runtime, unit: 'S0', killed: true });
    else {
      try {
        answers.push({ ...JSON.parse(line), runtime: r.runtime });
      } catch {
        broken.push(`pid ${r.pid} exit ${r.code} ${r.signal ?? ''}: ${r.err.slice(-400)}`);
      }
    }
  }
  const onDisk = Object.fromEntries(JSON.parse(readFileSync(cp, 'utf8')).plan.units.map((u) => [u.id, u.status]));
  const lost = answers.filter((a) => a.answer?.result === 'ok' && onDisk[a.unit] !== 'done').map((a) => `${a.runtime} ${a.unit}`);
  const notOk = answers.filter((a) => !a.killed && a.answer?.result !== 'ok').map((a) => `${a.runtime} ${a.unit}: ${a.answer?.reason ?? JSON.stringify(a.answer)}`);
  const left = readdirSync(dir).filter((f) => /\.(lock|steal|tmp)$/.test(f)).sort();
  return {
    label,
    pids: ran.map((r) => r.pid),
    tries: answers.reduce((t, a) => t + (a.tries ?? 0), 0),
    result: { lost, notOk, broken, leftovers: left },
  };
}

/** The scenarios, run one after another; each answers one `json` case. */
export async function j101Concurrency(ctx, root, { leftoversChecked = true } = {}) {
  const plans = [
    ['mixed-8', { n: 8 }],
    ['mixed-16', { n: 16 }],
    ['mixed-40', { n: 40 }],
    ['herd-on-a-dead-lock-8-widened', { n: 8, widen: true, stalePlant: true, stale: 600 }],
    ['holder-killed-mid-write-python-8', { n: 8, kill: 'python', stale: 600 }],
    ['holder-killed-mid-write-node-8', { n: 8, kill: 'node', stale: 600 }],
    ['holder-slower-than-the-window-python-8', { n: 8, slow: 'python', stale: 600 }],
    ['holder-slower-than-the-window-node-8', { n: 8, slow: 'node', stale: 600 }],
  ];
  const cases = [];
  const notes = [];
  for (const [label, plan] of plans) {
    const r = await j101Scenario(ctx, root, label, plan);
    const want = { lost: [], notOk: [], broken: [], leftovers: [] };
    const got = leftoversChecked ? r.result : { ...r.result, leftovers: r.result.leftovers.filter((f) => !f.endsWith('.tmp')) };
    cases.push({ name: `j101-concurrency/${label}`, kind: 'json', expected: want, actual: got });
    notes.push(`${label}: pids ${r.pids.join(' ')}; ${r.tries} clock_out calls`);
  }
  return { cases, notes };
}
