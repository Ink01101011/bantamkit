#!/usr/bin/env node
/**
 * `bantamkit-mcp` on Node: the host over `process`, and the server's start. The command itself (the
 * parser, the checks, which flag acts, the sentences, the exit codes) is `servecommand.ts`, written
 * once for both runtimes (#316 J105-PT43); the Python host is `bantamkit/_mcp_command.py`.
 *
 * NOTHING IS IMPORTED STATICALLY, ON PURPOSE (job67/#172, J105-PT43). The MCP SDK
 * and its schema library measured ~50 ms of a ~90 ms cold `--hook` (docs/hooks.md, "What one hook
 * call costs"), paid on EVERY tool call by a process that never opens a transport. Each flag imports
 * what it runs. A static import here puts that cost back on `--hook` and `--statusline`. `--hook` alone, which
 * is what every host is given, does not load the parser and the installer either.
 *
 * THERE IS NO `--which` HERE. `tools/bantamkit-mcp-node` has one, which reports where a CHECKOUT
 * resolved its halves; a published package has no second half to report, and `build_identity`
 * answers the question on the wire.
 */
import { readFileSync, readSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Options, ServeHost } from './servecommand.js';

/**
 * Whether stdin is a terminal.
 *
 * `process.stdin.isTTY` is `true` on a terminal and **`undefined`**, not `false`, on a pipe, a file
 * or `/dev/null`, so this is a TRUTHINESS test: `=== false` would hand every host the help table on
 * the JSON-RPC channel. `process.stdin` can be `null`, and its getter can throw for an fd the
 * platform cannot wrap; neither is a person, and neither may take the serving path down.
 */
function atTerminal(): boolean {
  let stream: NodeJS.ReadStream | null;
  try {
    stream = process.stdin;
  } catch {
    return false;
  }
  return Boolean(stream?.isTTY);
}

/**
 * One line of the terminal, READ SYNCHRONOUSLY, ONE BYTE AT A TIME: `readFileSync(0)` would block
 * until Ctrl-D, and what the person typed after the newline is for whoever asks next.
 *
 * EAGAIN IS NOT AN ANSWER. Node leaves a terminal's fd 0 in NON-BLOCKING mode, so a synchronous read
 * of one nobody has typed into yet throws `EAGAIN` instead of waiting (measured on a real pty,
 * 2026-09-20): taken as EOF it answered "no" for a person who had not been given a chance to, and no
 * unit test could see it. `Atomics.wait` is the only synchronous sleep there is.
 */
function readLine(): string {
  const byte = Buffer.alloc(1);
  const idle = new Int32Array(new SharedArrayBuffer(4));
  const line: number[] = [];
  for (;;) {
    let read: number;
    try {
      read = readSync(0, byte, 0, 1, null);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EAGAIN') {
        Atomics.wait(idle, 0, 0, 20); // nothing typed yet; wait for the person, not for the cpu
        continue;
      }
      break; // a closed fd, a stream the platform cannot read this way
    }
    if (read === 0 || byte[0] === 0x0a) break; // EOF (Ctrl-D, a terminal that went away), or Enter
    line.push(byte[0]!);
  }
  return Buffer.from(line).toString('utf8');
}

/** The version this build declares, the same bytes npm packs the tarball from; `null` when there is
 *  no package.json beside it (J103-AY, J103-AR m2). */
function versionOrNull(): string | null {
  let text: string;
  try {
    text = readFileSync(new URL('../package.json', import.meta.url), 'utf8');
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    throw e;
  }
  return (JSON.parse(text) as { version: string }).version;
}

async function version(): Promise<string> {
  const found = versionOrNull();
  if (found === null) {
    const { Refusal } = await import('./servecommand.js');
    throw new Refusal(
      `bantamkit-mcp cannot tell its own version: there is no package.json at ${fileURLToPath(new URL('../package.json', import.meta.url))}, ` +
        'which every install and checkout of this package has',
    );
  }
  return found;
}

/** `os.path.realpath(os.path.expanduser("~"))`: the home the reference's server hands Retention. */
function realHome(): string {
  const home = homedir();
  try {
    return realpathSync.native(home);
  } catch {
    return home;
  }
}

/**
 * Serve over stdio until the client closes stdin.
 *
 * PRODUCTION RUNS LAYERED: no `--store` means `Memory.layered`, which prepends `[project] ` to a
 * recall line. The host's auto-memory is its read-only `[native]` layer (#199 J68-11): the server
 * receives no `transcript_path`, so RULING Q1.2's first two branches only.
 */
async function serve(options: Options): Promise<void> {
  const { Memory } = await import('./memory/component.js');
  const shared = { k: options.k, indexBudget: options.indexBudget };
  let memory: InstanceType<typeof Memory>;
  if (options.store !== null) {
    memory = new Memory(options.store, shared);
  } else {
    const { nativeMemoryDir } = await import('./hooknative.js');
    memory = Memory.layered(options.start, { ...shared, native: nativeMemoryDir(homedir()) });
  }
  const [{ buildServer }, { RawStdioTransport }, { maybeSpawn }] = await Promise.all([
    import('./mcp/server.js'),
    import('./mcp/transport.js'),
    import('./storage/retention.js'),
    import('./lazymodules.js').then(({ loadLate }) => loadLate()),
  ]);
  const wire = new RawStdioTransport();
  const server = buildServer(memory, wire, await version());
  // RETENTION (#204, J69-6), for a host with no hooks: the same detached daily child the
  // SessionStart hook starts, standing down when a hook wrote its log within the TTL.
  maybeSpawn(realHome(), process.cwd(), { server: true });
  // The process stays alive on the stdin listener until the transport closes, which is what an EOF
  // on stdin means: the host has gone. `server.onclose` and not `wire.onclose`: that one is the SDK's
  // own, which ends the requests in flight, and a sampling request left waiting keeps the process.
  const closed = new Promise<void>((resolve) => {
    server.onclose = resolve;
  });
  await server.connect(wire);
  // What did not finish waits for a model's endpoint, and its open connection keeps the process.
  wire.onunfinished = () => process.exit(0);
  process.stdin.on('end', () => void wire.finish());
  await closed;
}

/**
 * A reader that closed the pipe wants no more of the answer: `write` does not throw, the stream
 * emits EPIPE, and an `error` nobody listens to is a stack and exit 1.
 */
function closedPipe(e: NodeJS.ErrnoException): void {
  if (e.code !== 'EPIPE') throw e;
}

function out(text: string): void {
  if (!process.stdout.listeners('error').includes(closedPipe)) process.stdout.on('error', closedPipe);
  process.stdout.write(text);
}

function err(text: string): void {
  if (!process.stderr.listeners('error').includes(closedPipe)) process.stderr.on('error', closedPipe);
  process.stderr.write(text);
}

async function runHook(): Promise<void> {
  // First, and on its own: it is what logs a failure of the imports below, so it reaches none of them.
  const { logHookFailure } = await import('./hookfailure.js');
  // A host that closes the pipe before the answer is written: `write` does not throw, the stream
  // emits EPIPE, and an `error` nobody listens to is exit 1. A line in the log, and exit 0.
  process.stdout.on('error', logHookFailure);
  await (await import('./hookshell.js')).runHook();
}

async function hookFailed(e: unknown): Promise<void> {
  (await import('./hookfailure.js')).logHookFailure(e);
}

/** Any command line but `--hook` alone. */
async function command(argv: readonly string[]): Promise<number> {
  const [{ assetsRoot }, { packFileCount }, { runCommand }, { terminalColumns }] = await Promise.all([
    import('./assets.js'),
    import('./mcp/identity.js'),
    import('./servecommand.js'),
    import('./terminalwidth.js'),
  ]);
  const host: ServeHost = {
    out,
    err,
    columns: terminalColumns,
    atTerminal,
    readLine,
    cannotServe: () => null, // the MCP SDK is a dependency of this package, not an extra
    assetsRoot,
    packFileCount,
    runHook,
    hookFailed,
    mcpReportText: async (store, start) => {
      const { buildReport, resolveEventLogPath } = await import('./mcpreport.js');
      return buildReport(process.env, resolveEventLogPath(process.env, store, start));
    },
    statusLineText: async (store, start) => (await import('./statusline.js')).statusLine(process.env, store, start),
    runUpdate: async () => {
      const { runUpdate } = await import('./selfupdate.js');
      // The directory of the code being executed: `dist/` in an install, the built tree in a checkout.
      return runUpdate(out, err, await version(), dirname(fileURLToPath(import.meta.url)));
    },
    commandOptions: () => {
      const found = versionOrNull();
      return found === null ? {} : { version: found };
    },
    serveClient: serve,
  };
  return runCommand(argv, host);
}

/** `--hook` alone, as the command runs it: exit 0 always, and a failure is a line in the hook's log. */
async function hook(): Promise<number> {
  try {
    await runHook();
  } catch (e) {
    await hookFailed(e);
  }
  return 0;
}

const argv = process.argv.slice(2);
process.exitCode = argv.length === 1 && argv[0] === '--hook' ? await hook() : await command(argv);
