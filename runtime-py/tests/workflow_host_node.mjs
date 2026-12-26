// The Node half of test_workflow_host.py: answers one JSON line per question from
// `runtime-ts/src/workflow/host.ts`, imported as it is (Node strips the types).
//
// argv: `{platform?, proc?}`: what `process.platform` says, and the folder read in place of `/proc`.
// A question: `{fn, args, script?, load?, git?}`. `script`: answers for the commands, in their order,
// instead of running them (`null`: it did not run); `load`: `[cpus, load]`; `git`: `GIT_*` variables.
import childProcess from 'node:child_process';
import fs from 'node:fs';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import { createInterface } from 'node:readline';

const setup = JSON.parse(process.argv[2]);
if (setup.platform) Object.defineProperty(process, 'platform', { value: setup.platform });
if (setup.proc) {
  for (const name of ['readFileSync', 'readlinkSync', 'readdirSync']) {
    const real = fs[name];
    fs[name] = (p, ...rest) => real(typeof p === 'string' && p.startsWith('/proc') ? setup.proc + p.slice(5) : p, ...rest);
  }
}

let question;
let log;
const spawn = childProcess.spawnSync;
childProcess.spawnSync = (command, args, options) => {
  if (question.script === undefined) return spawn(command, args, options);
  const env = Object.keys(options.env).filter((k) => k.startsWith('GIT_') || k === 'LC_ALL').sort();
  log.push([[command, ...args], options.timeout, options.maxBuffer, env.map((k) => `${k}=${options.env[k]}`)]);
  const answer = question.script.shift();
  if (answer === null || answer === undefined) return { status: null, error: new Error('no answer') };
  const [status, stdout, stderr] = answer;
  return { status, stdout: stdout.replaceAll('{self}', String(process.pid)), stderr };
};
const { cpus, loadavg } = os;
os.cpus = () => (question.load ? Array(question.load[0]).fill({}) : cpus());
os.loadavg = () => (question.load ? [question.load[1], 0, 0] : loadavg());
syncBuiltinESMExports();

// a source file names its neighbour as `x.js`
registerHooks({
  resolve: (name, context, next) => next(/^\.\.?\/.*\.js$/.test(name) && context.parentURL?.endsWith('.ts') ? name.replace(/js$/, 'ts') : name, context),
});
const host = await import(new URL('../../runtime-ts/src/workflow/host.ts', import.meta.url));
console.log(JSON.stringify({ ready: Object.keys(host).sort() }));
for await (const line of createInterface({ input: process.stdin })) {
  question = JSON.parse(line);
  log = [];
  Object.assign(process.env, question.git ?? {});
  let answer;
  try {
    answer = { value: host[question.fn](...question.args) };
  } catch (e) {
    answer = { threw: String(e.code ?? e) };
  }
  for (const k of Object.keys(question.git ?? {})) delete process.env[k];
  console.log(JSON.stringify({ ...answer, log }));
}
