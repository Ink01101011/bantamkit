/**
 * The bed of the `workflow` and `workflow-migrate` suites (#375). A scenario is a list of steps run
 * over one directory, `<bed>/repo` (the working directory) and `<bed>/work` (the workspace root),
 * first by Node here, then by `ref/workflow_ref.py` over the same path, rebuilt. After every step the
 * answer and every file under the bed, byte for byte, are kept.
 *
 * Steps:
 *   { do: 'call', tool, args, now?, tree?, steal?, via? }   one tool call. `tree` is the made-up git
 *        tree (`dirty:<hash>`, or null for no repository); `steal` takes the job's lock away while
 *        the clean-up runs; `via: 'server'` goes through the MCP layer (argument faults, old names);
 *        `raw`, with `via: 'server'`, is the arguments as JSON text, for a number or a key that JS
 *        would change on the way (`1e20`, `5.0`, `-0`, `__proto__`). A server takes its own clock,
 *        so a scenario with such a step is compared with the times masked
 *   { do: 'put', path, text | bytes }, { do: 'link', path, to }, { do: 'move', path, from } and
 *   { do: 'rm', path }   the bed is changed, path and from below the bed
 *
 * The clock and the facts of the machine are made up, the same on both sides.
 */
import { lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REF = join(dirname(dirname(fileURLToPath(import.meta.url))), 'ref', 'workflow_ref.py');
const MACHINE = { totalMemoryBytes: 16_000_000_000, platform: 'linux' };

/** The helpers a script writes its steps with. */
export function writer(run) {
  return {
    say: (tool, args, want, more) =>
      run({ do: 'call', tool: `workflow_${tool}`, args, ...(want === undefined ? {} : { want: [].concat(want) }), ...more }),
    put: (path, text) => run({ do: 'put', path, text }),
    link: (path, to) => run({ do: 'link', path, to }),
    move: (from, path) => run({ do: 'move', path, from }),
    rm: (path) => run({ do: 'rm', path }),
  };
}

/**
 * Linux stamps a new file with the clock of its last timer tick, up to 10 ms behind `Date.now()`, so a file made
 * right after the call that names it looks no newer. `_next_tick` in `ref/workflow_ref.py` is the same.
 */
function nextTick() {
  if (process.platform === 'linux') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
}

/** The time of the step at `index` of its scenario: one second apart, so no two are the same. */
const timeOf = (index) => new Date(Date.UTC(2026, 11, 25, 10) + index * 1000).toISOString();

async function loadNode(ctx) {
  const load = (file) => import(pathToFileURL(join(ctx.runtimeTs, 'dist', file)).href);
  const names = ['draft', 'plan', 'next', 'complete', 'status', 'change', 'facts', 'cleanup', 'host'];
  const modules = await Promise.all(names.map((n) => load(`workflow/${n}.js`)));
  const tools = Object.assign({}, ...modules);
  const { schemaError } = await load('contract.js');
  const { loadSchema } = await load('assets.js');
  const server = await load('mcp/workflowtools.js');
  const { fromJs, toJs, parseJson } = await load('pyjson.js');
  return { tools, server, fromJs, toJs, parseJson, problemOf: (text) => schemaError(text, loadSchema('shiftwork-checkpoint')) };
}

function callNode(node, step) {
  const { tool, args, now } = step;
  const { tools, server } = node;
  if (step.via === 'server') {
    const bound =
      step.raw === undefined
        ? new Map(Object.entries(args).map(([k, v]) => [k, node.fromJs(v)]))
        : node.parseJson(step.raw).v;
    try {
      return JSON.stringify(node.toJs(server.runWorkflowTool(tool, bound)));
    } catch (error) {
      // a tool never throws: kept as the answer, so the case is red
      return JSON.stringify({ result: 'raised', error: `${error.name}: ${error.message}` });
    }
  }
  const tree = 'tree' in step ? step.tree : 'tree1';
  const host = {
    freeDisk: () => 1_000_000_000_000,
    freeMemory: () => 100_000_000_000,
    idleCpu: () => 90,
    treeOf: () => (tree === null ? null : { tree: tree.replace(/^dirty:/, ''), clean: !tree.startsWith('dirty:') }),
  };
  const facts = (config, call) => tools.measure(config, call, host);
  const cleaner = {
    cleanUp: (plan, job) => {
      if (step.steal !== undefined) writeFileSync(`${step.steal}.lock`, '1\nelsewhere\n00000000000000ff\n');
      return tools.cleanUp(plan, job);
    },
    sweepTrash: tools.sweepTrash,
  };
  const given = JSON.parse(JSON.stringify(args));
  const run = {
    workflow_draft: () => tools.workflowDraft(given, MACHINE, facts, now, node.problemOf),
    workflow_plan: () => tools.workflowPlan(given, facts, now),
    workflow_next: () => tools.workflowNext(given, facts, cleaner, now),
    workflow_complete: () => tools.workflowComplete(given, facts, cleaner, now),
    workflow_status: () => tools.workflowStatus(given, tools.lookInto, now),
    workflow_change: () => tools.workflowChange(given, facts, now),
  };
  return JSON.stringify(run[tool]());
}

function listing(bed) {
  const out = [];
  const walk = (dir, rel) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      const path = rel ? `${rel}/${name}` : name;
      const seen = lstatSync(full);
      if (seen.isSymbolicLink()) out.push([path, ` -> ${readlinkSync(full)}`]);
      else if (seen.isDirectory()) {
        out.push([path, '/']);
        walk(full, path);
      } else out.push([path, `\n${readFileSync(full).toString('utf8')}`]);
    }
  };
  walk(bed, '');
  out.sort((a, b) => (a[0] < b[0] ? -1 : 1));
  return out.map(([path, body]) => path + body).join('\n');
}

/**
 * Both sides over one bed. `scripts` are functions `(run) => void` that call `run(step)` for each
 * step and may read the answer before they choose the next; Node runs them, Python replays the steps.
 * Answers one `{steps, node, python}` per script, each side a list of `[answer, files]`.
 */
export async function runBed(ctx, bedName, scripts) {
  const node = await loadNode(ctx);
  const bed = join(ctx.scratch, bedName);
  const back = process.cwd();
  const done = [];
  try {
    for (const script of scripts) {
      process.chdir(ctx.scratch);
      rmSync(bed, { recursive: true, force: true });
      mkdirSync(join(bed, 'repo'), { recursive: true });
      mkdirSync(join(bed, 'work'));
      process.chdir(join(bed, 'repo'));
      const steps = [];
      const seen = [];
      const run = (given) => {
        const step = given.do === 'call' ? { now: timeOf(steps.length), ...given } : given;
        let answer = '';
        if (step.do === 'call') answer = callNode(node, step);
        else {
          const target = join(bed, step.path);
          if (step.do === 'rm') {
            rmSync(target, { force: true });
          } else {
            if (steps.at(-1)?.do === 'call') nextTick();
            mkdirSync(dirname(target), { recursive: true });
            if (step.do === 'link') symlinkSync(step.to, target);
            else if (step.do === 'move') renameSync(join(bed, step.from), target);
            else writeFileSync(target, step.text ?? Buffer.from(step.bytes));
          }
        }
        steps.push(step);
        seen.push([answer, listing(bed)]);
        return step.do === 'call' ? JSON.parse(answer) : null;
      };
      script(run, bed);
      done.push({ steps, node: seen });
    }
  } finally {
    process.chdir(back);
  }
  const env = { BANTAMKIT_ASSETS: join(ctx.repoRoot, 'assets') };
  const { results } = ctx.runPython(REF, { bed, scenarios: done.map((d) => d.steps) }, env);
  rmSync(bed, { recursive: true, force: true });
  return done.map((d, at) => ({ ...d, python: results[at] }));
}

/** The text of a lock that is held for some seconds says for how long, which is the clock's matter. */
const mask = (text) => text.replace(/ for \d+ s;/g, ' for N s;');
const maskTimes = (text) => text.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g, '<time>');

/**
 * The cases of scripted scenarios: for each step the answer and the files, Python against Node, and
 * for each call with `want: [result, text the answer holds]`, one pin per side, so that two equal
 * refusals where a result was meant are not a pass.
 */
export function scenarioCases(names, ran) {
  const cases = [];
  ran.forEach(({ steps, node, python }, s) => {
    const plain = steps.some((step) => step.raw !== undefined) ? maskTimes : (text) => text;
    steps.forEach((step, i) => {
      const id = `${names[s]}/${i}-${step.do === 'call' ? step.tool.replace('workflow_', '') : step.do}`;
      if (step.do === 'call')
        cases.push({ name: `${id}/answer`, kind: 'string', expected: plain(mask(python[i][0])), actual: plain(mask(node[i][0])) });
      cases.push({ name: `${id}/files`, kind: 'string', expected: plain(python[i][1]), actual: plain(node[i][1]) });
      if (step.want === undefined) return;
      const [result, holds = ''] = step.want;
      for (const [side, seen] of [['python', python], ['node', node]]) {
        const answer = mask(seen[i][0]);
        // as written, or as it stands inside a JSON string (a `reason` that quotes something)
        const found = answer.includes(holds) || answer.includes(JSON.stringify(holds).slice(1, -1));
        cases.push({
          name: `${id}: says ${result} — ${side}`,
          kind: 'json',
          expected: { result, holds: true },
          actual: { result: JSON.parse(answer).result, holds: found || answer },
        });
      }
    });
  });
  return cases;
}
