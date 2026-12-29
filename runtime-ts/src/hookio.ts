/**
 * The Node-only half of the hook process: what reaches the PROCESS rather than the files. NOT
 * COMPILED (`import.meta.url`, `spawn`, `process.execPath`). `NODE_PLATFORM` is handed to the
 * dispatch by `hookshell.ts`; the Python entry hands in its own (`_PLATFORM`). What is done with it
 * is compiled: `hookchildren.ts`, `updatesignal.ts` and `hookadapter.ts`.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { HookPlatform } from './hookchildren.js';
import type { SeenInstall, UpdatePlatform } from './updatesignal.js';

/** This module's own directory: `<package>/dist` in an install, `runtime-ts/dist` in a checkout. */
const HERE = path.dirname(fileURLToPath(import.meta.url));
/** The built memory layer, beside this module. Was `<repo>/runtime-ts/dist/memory`. */
const DIST = path.join(HERE, 'memory');

// Where the kept install is, asked at the start of a session only. An older Node than 20.19 / 22.12 loads it here.
let npmInstall: typeof import('./npminstall.js') | undefined;
if (!(process.features as { require_module?: boolean }).require_module) npmInstall = await import('./npminstall.js');
const load = createRequire(import.meta.url);

/** The dream preview child's program. */
const DREAM_SCRIPT = `(async () => {
    const { Memory } = await import(${JSON.stringify(path.join(DIST, 'component.js'))});
    // DRY RUN, by the ruling of 2026-09-12 (J50-2A). Passing \`false\` here is what archived
    // the user's profile facts; \`true\` is the J45 default and the only value this arm may pass.
    const o = Memory.layered(process.argv[1]).dreamOutcome(true);
    process.stdout.write(JSON.stringify({ status: o.status, dryRun: o.dryRun, merged: o.merged, consumed: o.consumed,
      absolutised: o.absolutised, superseded: o.superseded, changes: o.result ? o.result.changes : 0,
      indexBefore: o.indexBefore, indexAfter: o.indexAfter, budget: o.budget }));
  })().catch((e) => { process.stderr.write(String(e && e.stack || e)); process.exit(1); });`;

/**
 * The detached writer, which lives in the CHECKOUT and not in the package: `<repo>/tools/hooks` from
 * `<repo>/runtime-ts/dist`, and absent from an npm install, where the signal logs `missing`.
 */
const UPDATE_PROBE = path.resolve(HERE, '..', '..', 'tools', 'hooks', 'update-probe.mjs');

/**
 * The kept install (`<homedir>/.bantamkit/mcp`), the one `--install` makes and a host launches, or
 * `null` when there is none. Its command is its own `cli.js` run by THIS node, both absolute and
 * quoted: `--install` puts the bare `bantamkit-mcp` on nobody's PATH, and a GUI-launched host's
 * PATH has no `node` either (job66/#171).
 */
function keptInstall(home: string): SeenInstall | null {
  const { keptCli, keptManifest, keptPrefix } = (npmInstall ??= load('./npminstall.js') as typeof import('./npminstall.js'));
  const prefix = keptPrefix(home);
  const manifest = keptManifest(prefix);
  try {
    const parsed = JSON.parse(fs.readFileSync(manifest, 'utf8')) as { version?: unknown };
    const version = parsed && typeof parsed.version === 'string' ? parsed.version.trim() : '';
    if (version === '') return null;
    return { path: manifest, version, command: `"${process.execPath}" "${keptCli(prefix)}" --update` };
  } catch {
    return null;
  }
}

const UPDATE: UpdatePlatform = {
  install: keptInstall,
  // `update-probe.mjs` asks both registries.
  probeKeys: ['npm', 'pypi'],
  probeCommand: () => (fs.existsSync(UPDATE_PROBE) ? [process.execPath, UPDATE_PROBE] : null),
  // Its own process group, so the host reaping this hook does not reap it; no pipe it could hold
  // open; and unref'd, so this process exits while it runs.
  startProbe: (argv) => {
    const child = spawn(argv[0]!, argv.slice(1), { detached: true, stdio: 'ignore' });
    child.on('error', () => undefined);
    child.unref();
  },
};

/** Node's half of the hook process (`hookchildren.HookPlatform`): the policy is there, not here. */
export const NODE_PLATFORM: HookPlatform = {
  writeStdout: (text) => {
    process.stdout.write(text);
  },
  setEnv: (name, value) => {
    process.env[name] = value;
  },
  compactCommand: [process.execPath, path.join(DIST, 'cli.js')],
  dreamCommand: [process.execPath, '-e', DREAM_SCRIPT],
  update: UPDATE,
  runChild: (argv, timeoutMs) => {
    const r = spawnSync(argv[0]!, argv.slice(1), { encoding: 'utf8', timeout: timeoutMs });
    // `timedOut` AND NOT `signal`: `spawnSync` reports the timeout kill as an `ETIMEDOUT` error on
    // every platform, whereas on Windows there is no SIGTERM to report.
    const err = r.error as (Error & { code?: string }) | undefined;
    return {
      status: r.status,
      signal: r.signal ?? null,
      stdout: r.stdout || '',
      stderr: r.stderr || '',
      timedOut: err !== undefined && err.code === 'ETIMEDOUT',
      failure: String(err?.message || ''),
    };
  },
};
