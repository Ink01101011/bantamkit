/**
 * The `bantamkit-mcp` command line, written once (#316 J105-PT43): the parser, the checks between
 * flags, which flag acts, every sentence and every exit code. COMPILED to Python
 * (`_generated/servecommand.py`). Each runtime keeps only its host (`ServeHost` below): `cli.ts` over
 * `process`, `bantamkit/_mcp_command.py` over `sys`. What the server does once it runs is not here.
 *
 * THE COMMAND LINE IS DATA, NOT PRINTED TEXT. `PARSER` is the whole description, and
 * `pyargparse.ts` renders it with CPython 3.12 `argparse`'s own algorithm: the help, the usage line
 * at any width, every `bantamkit-mcp: error: …` block. There is no second copy of any of them.
 *
 * STDOUT IS THE JSON-RPC CHANNEL. Every flag that prints there does it and returns before a
 * transport exists; a refusal goes to stderr.
 *
 * Exit codes: 0 done (and ALWAYS for `--hook`), 1 a refusal or a failure the operator must act on,
 * 2 a usage error, or a hook write with nobody to ask.
 */
import { BantamError } from './errors.js';
import {
  type CommandOptions,
  HOSTS,
  type Host,
  HookConsentUnavailable,
  HookDeclined,
  type HookOptions,
  installHooks,
  InstallError,
  installSelf,
  removeHooks,
} from './hostinstall.js';
import { pyJoin, PyOSError, pyOSErrorStrerror, pyStatIsDir } from './memory/pyfs.js';
import { DEFAULT_INDEX_BUDGET } from './memory/store.js';
import {
  ArgvError,
  formatHelp,
  formatUsageBlock,
  HelpRequested,
  parseArgs as parseWithSpec,
  pyIntStrict,
  type ParserSpec,
} from './pyargparse.js';

/** What one runtime hands the command: its streams, its terminal, and what each flag runs. */
export interface ServeHost {
  /** Write to stdout, exactly these characters, LF on every platform. */
  out(text: string): void;
  /** Write to stderr, exactly these characters. */
  err(text: string): void;
  /** The terminal's width, as `shutil.get_terminal_size().columns` answers it. */
  columns(): number;
  /** Whether STDIN is a terminal. No stdin, or one that cannot be asked, is not one. */
  atTerminal(): boolean;
  /** One line typed at the terminal; what there is of it when the terminal goes away. */
  readLine(): string;
  /** Why this install cannot serve (Python without the MCP extra), or `null`. */
  cannotServe(): string | null;
  assetsRoot(): string;
  packFileCount(root: string): number;
  // An async member's name is one of its own: the compiler reads a name as async everywhere.
  /** Run the hook on the event that is on stdin. */
  runHook(): Promise<void>;
  /** Put a hook's failure in its log. */
  hookFailed(error: unknown): Promise<void>;
  mcpReportText(store: string | null, start: string | null): Promise<string>;
  statusLineText(store: string | null, start: string | null): Promise<string>;
  /** `--update`, whole: its exit code. */
  runUpdate(): Promise<number>;
  /** What `--install*` needs to know of this process. */
  commandOptions(): CommandOptions;
  /** Build the memory and serve until the client goes away. */
  serveClient(options: Options): Promise<void>;
}

/** A host's own refusal: the sentence on stderr, exit 1. */
export class Refusal extends Error {}

/**
 * The one description of this command line.
 *
 * POSITION IS WIRE-VISIBLE: argparse prints optionals in the order they were added, so this array
 * decides where `[--assets-root]` sits in the generated usage.
 */
export const PARSER: ParserSpec = {
  prog: 'bantamkit-mcp',
  description: 'bantamkit MCP server (stdio): per-person memory + JSON validation.',
  actions: [
    {
      optionStrings: ['-h', '--help'],
      dest: 'help',
      kind: 'help',
      help: 'show this help message and exit',
      defaultValue: false,
    },
    {
      optionStrings: ['--assets-root'],
      dest: 'assets_root',
      kind: 'storeTrue',
      help: 'print the resolved asset pack root and its file count, then exit',
      defaultValue: false,
    },
    {
      optionStrings: ['--k'],
      dest: 'k',
      kind: 'store',
      help: 'default recall budget (default: 3)',
      convert: pyIntStrict,
      typeName: 'int',
      defaultValue: 3,
    },
    {
      optionStrings: ['--index-budget'],
      dest: 'index_budget',
      metavar: 'BYTES',
      kind: 'store',
      help: `memory index byte budget (default: ${DEFAULT_INDEX_BUDGET})`,
      convert: pyIntStrict,
      typeName: 'int',
      defaultValue: DEFAULT_INDEX_BUDGET,
    },
    // THE HOOK ADAPTER, AND IT IS A FLAG FOR THE REASON `--mcp-report` GIVES BELOW, ONLY
    // HARDER. `package.json` declares exactly one bin, so anything hung off a second entry
    // point is unreachable in the pure-npx install that is the shipped product -- and the
    // hook adapter was, literally: it lived in `tools/hooks/bantamkit-hook.mjs`, and MEASURED
    // at 0.35.3 with `npm pack --dry-run` the tarball is 174 files under
    // `files: ["dist","assets"]` with not one of them matching `hook`. An operator who
    // installed bantamkit the only way it is published had no adapter on disk to register.
    //
    // POSITION IS WIRE-VISIBLE AND IT IS MEASURED, the same as every flag below it. At the
    // 80-column fallback argparse breaks the usage after `[--index-budget BYTES]`, and that
    // first line is pinned in `test_mcpserver.py`, in `test/cli-surface.test.mjs` and as a
    // THROWING precondition in `tools/conformance/suites/cli.mjs`. Registered HERE -- the
    // first flag AFTER `--index-budget` -- it grows the SECOND usage line only, from 61
    // columns to 70 against a fold at 78. Registering it any earlier would move the pinned
    // line and turn a differential suite into a re-baselining one.
    //
    // BARE, WITH NO METAVAR, AND THE EVENT COMES FROM STDIN. The host sends one JSON object
    // carrying `hook_event_name`, which is what the adapter has always dispatched on; a
    // second spelling of the event on the command line would be a second thing to keep in
    // step with the host, and the registration in `~/.claude/settings.json` would have to
    // carry seven different commands instead of one.
    //
    // THE CONTRACT IS DELIBERATELY NARROW, WHICH IS WHAT MAKES IT GATEABLE: one JSON object
    // in on stdin, at most one JSON object out on stdout, exit 0 ALWAYS. A conformance case
    // can feed both runtimes the same payload and compare the emitted object byte for byte.
    {
      optionStrings: ['--hook'],
      dest: 'hook',
      kind: 'storeTrue',
      help: 'run as a Claude Code hook: one JSON event on stdin, then exit',
      defaultValue: false,
    },
    // WHY THIS IS A FLAG ON THIS PROCESS AND NOT A NEW ENTRY POINT, and why it sits HERE.
    // The lifecycle argument against printing from this process -- stdout is the JSON-RPC
    // channel -- is true of a RUNNING server and not of a flag that prints and returns before
    // a transport exists; `--assets-root` above is the precedent. It is decisive rather than
    // merely convenient on this side: `package.json` declares exactly one bin, so anything
    // hung off a second entry point is unreachable in the pure-npx install that is the
    // shipped product.
    //
    // POSITION IS WIRE-VISIBLE AND IT IS MEASURED. `--assets-root` sits first because it
    // needs NOTHING; this one honours `--store`/`--start` to find the event log, so it is
    // registered after the flags it consumes and before the store group. At the 80-column
    // fallback argparse breaks the usage after `[--index-budget BYTES]`, and that first line
    // is pinned in `test_mcpserver.py` and as a THROWING precondition in
    // `tools/conformance/suites/cli.mjs`. Registering here leaves it byte-identical;
    // registering earlier would move it and turn a differential suite into a re-baselining
    // one. Do not reorder this array to taste.
    {
      optionStrings: ['--mcp-report'],
      dest: 'mcp_report',
      kind: 'storeTrue',
      help: "print an analysis of the host MCP log joined with bantamkit's event log, then exit",
      defaultValue: false,
    },
    // THE SAME THREE ARGUMENTS AS `--mcp-report`, and the same place for the same reason:
    // it prints and returns before a transport exists; the single bin this package declares
    // makes a flag the ONLY reachable surface in the shipped npx install, which is what a
    // Claude Code `statusLine` registration has to name; and it honours `--store`/`--start`
    // to find the event log, so it belongs after the flags it consumes. Registering it here
    // leaves the FIRST line of the 80-column usage -- the pinned one -- byte-identical.
    {
      optionStrings: ['--statusline'],
      dest: 'statusline',
      kind: 'storeTrue',
      help: 'print one status line for a host status bar, then exit',
      defaultValue: false,
    },
    // THE ONE FLAG ON THIS PARSER THAT TOUCHES THE NETWORK, and the placement is what keeps
    // that from spreading. `--assets-root` sits first because it needs NOTHING; this one needs
    // the most of any flag here, so it does NOT go there — and the second reason is the same
    // measured one the comments above give: the FIRST line of the 80-column usage is pinned by
    // `test/cli-surface.test.mjs` and by the `cli` conformance suite, and a flag registered
    // before `--mcp-report` would move it and turn a differential suite into a re-baselining
    // one. Registered HERE — after `--statusline`, before `--install`, the reference's own
    // position at `a590df8` — it grows the SECOND usage line only.
    //
    // DEFAULTS OFF, like every other flag on this parser, which is the whole of AS-7(3): the
    // network is reached when a person asks for it by name and on no other path. There is no
    // startup check, nothing on `bantamkit_status`, and no background poller.
    {
      optionStrings: ['--update'],
      dest: 'update',
      kind: 'storeTrue',
      help: 'check the package index and update this install if it differs, then exit',
      defaultValue: false,
    },
    // THE SAME PLACE AND THE SAME REASON AS THE TWO ABOVE, and the position is copied from
    // the reference rather than chosen: argparse prints optionals in registration order, so
    // this line decides where `[--install {...}]` sits in the generated usage. After
    // `--statusline` leaves the FIRST line of the 80-column usage — pinned by the `cli`
    // conformance suite — byte-identical.
    {
      optionStrings: ['--install'],
      dest: 'install',
      kind: 'store',
      help: "wire this server into a host's MCP configuration, then exit",
      choices: HOSTS,
      defaultValue: null,
    },
    {
      optionStrings: ['--force'],
      dest: 'force',
      kind: 'storeTrue',
      help: 'with --install, replace an existing bantamkit entry',
      defaultValue: false,
    },
    // THE HOOK REGISTRATION, AND IT IS THREE FLAGS, NOT A MODIFIER ON `--install`.
    //
    // S1 RULING Q3.1: hooks are NEVER written as a side effect of `--install <host>`. Somebody
    // asking to register an MCP server has not asked to register seven hooks that run on every
    // tool call. RULING Q3.2 makes it its own opt-in, with a paired `--remove-hooks`, and gives
    // the reason a modifier was refused: `--force`'s help above says "with --install", and
    // overloading `--install` with a second, differently-consented write would make that
    // sentence false.
    //
    // `--yes` IS THE THIRD STATE OF THE GATE, WHICH IS WHY IT IS A FLAG AND NOT AN ENV VAR.
    // RULING Q3.3 makes the no-terminal-and-no-`--yes` case a REFUSAL at exit 2, so `--yes` is
    // the only path a CI or scripted install has, and the ruling requires it to appear in `-h`
    // so nobody has to guess it. It carries `--force`'s "with --install…" phrasing for the
    // same reason `--force` does: a flag that is inert on its own says so in its own help.
    //
    // POSITION IS WIRE-VISIBLE, the same as every flag above. These three land AFTER `--force`
    // and before the `--store`/`--start` group, which leaves the FIRST line of the 80-column
    // usage — the line pinned by `test/cli-surface.test.mjs` and by the `cli` conformance
    // suite — byte-identical, and moves the wrap boundary on the later lines only. The group
    // indices below move with them.
    {
      optionStrings: ['--install-hooks'],
      dest: 'install_hooks',
      kind: 'storeTrue',
      help: "add bantamkit's hook entries to ~/.claude/settings.json, then exit",
      defaultValue: false,
    },
    {
      optionStrings: ['--remove-hooks'],
      dest: 'remove_hooks',
      kind: 'storeTrue',
      help: "take bantamkit's hook entries back out of ~/.claude/settings.json, then exit",
      defaultValue: false,
    },
    {
      optionStrings: ['--yes'],
      dest: 'yes',
      kind: 'storeTrue',
      // NAMES BOTH FLAGS since the user's ruling of 2026-09-20 put the same gate on
      // `--remove-hooks`. RULING Q3.3 requires the non-interactive consent path to be in `-h`
      // so nobody has to guess it; a `--yes` that silently also worked with `--remove-hooks`
      // would leave the only way to script a removal undocumented, which is the defect
      // `--assets-root` shipped once already.
      help: 'with --install-hooks or --remove-hooks, say yes in advance instead of being asked',
      defaultValue: false,
    },
    {
      optionStrings: ['--store'],
      dest: 'store',
      kind: 'store',
      help: 'single memory store path (disables layering)',
      defaultValue: null,
    },
    {
      optionStrings: ['--start'],
      dest: 'start',
      kind: 'store',
      help: 'directory to start project-store discovery from (default: cwd)',
      defaultValue: null,
    },
  ],
  // `--store`/`--start` moved from 6/7 to 8/9 when `--install` and `--force` were added
  // ahead of them, from 8/9 to 9/10 when `--update` was, from 9/10 to 10/11 when `--hook`
  // was, and from 10/11 to 13/14 when `--install-hooks`, `--remove-hooks` and `--yes` were.
  // These are POSITIONS, not names, so adding an action above the group and leaving this
  // line alone would silently make two unrelated flags mutually exclusive.
  groups: [[13, 14]],
};

export interface Options {
  readonly k: number;
  readonly indexBudget: number;
  readonly store: string | null;
  readonly start: string | null;
  readonly assetsRoot: boolean;
  readonly hook: boolean;
  readonly mcpReport: boolean;
  readonly statusline: boolean;
  readonly update: boolean;
  readonly install: Host | null;
  readonly force: boolean;
  readonly installHooks: boolean;
  readonly removeHooks: boolean;
  readonly yes: boolean;
}

/**
 * job66/#139: the flags that each ACT and then exit, in registration order. At most one may be
 * given. WAS: the first in registration order ran and the rest were dropped at exit 0, so
 * `--install cursor --assets-root` printed the pack root and wrote no host config.
 */
const ONE_SHOT_DESTS: readonly string[] = [
  'assets_root',
  'hook',
  'mcp_report',
  'statusline',
  'update',
  'install',
  'install_hooks',
  'remove_hooks',
];

/**
 * Two one-shot flags together are a USAGE error: the usage block, argparse's mutually-exclusive
 * sentence, exit 2. Not a `groups` entry: the eight are not contiguous, and CPython 3.14 brackets a
 * non-contiguous group in the usage line where 3.12 leaves it out. Checked after the parse, naming
 * the two EARLIEST-REGISTERED flags given.
 */
function refuseStackedOneShots(values: Record<string, unknown>): void {
  const given = PARSER.actions.filter(
    (action) => ONE_SHOT_DESTS.includes(action.dest) && values[action.dest] !== null && values[action.dest] !== false,
  );
  if (given.length > 1) {
    const first = given[0]!.optionStrings.join('/');
    const second = given[1]!.optionStrings.join('/');
    throw new ArgvError(PARSER, `argument ${second}: not allowed with argument ${first}`);
  }
}

/** The command line, parsed; throws `HelpRequested` or `ArgvError`. */
export function parseArgs(argv: readonly string[]): Options {
  const values = parseWithSpec(PARSER, argv);
  refuseStackedOneShots(values);
  return {
    k: values['k'] as number,
    indexBudget: values['index_budget'] as number,
    store: values['store'] as string | null,
    start: values['start'] as string | null,
    assetsRoot: values['assets_root'] as boolean,
    hook: values['hook'] as boolean,
    mcpReport: values['mcp_report'] as boolean,
    statusline: values['statusline'] as boolean,
    update: values['update'] as boolean,
    install: values['install'] as Host | null,
    force: values['force'] as boolean,
    installHooks: values['install_hooks'] as boolean,
    removeHooks: values['remove_hooks'] as boolean,
    yes: values['yes'] as boolean,
  };
}

/**
 * A modifier given to a flag that does not read it, refused BEFORE any flag acts (job66/#139).
 *
 * `--force` alone is a typo with a plausible reading: somebody meant to install and dropped the flag
 * that says where. `--store`/`--start` beside `--hook` are refused and not honoured: the hook binds
 * the store from the cwd the HOST put in the event, so `--hook --store X` injected nothing from X.
 */
function modifierRefusal(options: Options): string | null {
  if (options.force && options.install === null) return '--force is only meaningful with --install';
  if (options.yes && !(options.installHooks || options.removeHooks)) {
    return '--yes is only meaningful with --install-hooks or --remove-hooks';
  }
  if (options.hook && options.store !== null) return '--store is not meaningful with --hook';
  if (options.hook && options.start !== null) return '--start is not meaningful with --hook';
  return null;
}

/** Why the memory these options name must not be served, or `null`. Nothing is created here. */
export function memoryRefusal(options: Options): string | null {
  if (options.k < 1) return '--k must be >= 1';
  if (options.indexBudget < 1) return '--index-budget must be >= 1';
  if (options.store !== null) {
    if (options.store === '') return '--store requires a non-empty path';
    return storeRefusal(options.store);
  }
  return options.start === null ? null : startRefusal(options.start);
}

/**
 * job65/#142: `--start` must name a directory that is there.
 *
 * WAS: unchecked. The walk climbed the nonexistent parents of a typo'd `--start` to the first real
 * one and bound whatever store sat above it as the WRITABLE project layer. Unlike `--store`, a
 * missing `--start` is not a designation: nothing is ever created at a start directory.
 */
function startRefusal(raw: string): string | null {
  const start = pyJoin(raw);
  try {
    return pyStatIsDir(start) ? null : `--start is not a directory: ${start}`;
  } catch (e) {
    if (!(e instanceof PyOSError)) throw e;
    if (e.code === 'ENOENT') return `--start does not exist: ${start}`;
    return `--start is unreachable: ${start}: ${pyOSErrorStrerror(e)}`;
  }
}

/**
 * `--store` may name a store that is missing, never one that is not a store.
 *
 * It is `layers.pinnedStore`'s check minus one arm: the pin refuses a path that is not there, and
 * this flag must not. The sibling CLI's identical flag is contracted to CREATE one
 * (`status-creates-a-missing-store` in the `memorycli` suite), and a missing store is a designated
 * state everywhere in this program: the first save makes it or refuses by name. What is left is a
 * path that EXISTS and is NOT A DIRECTORY, which never becomes a store.
 *
 * `pyStatIsDir` and not an exists/isDirectory pair: a predicate that swallows a permission error
 * would report an operator's real store as a typo.
 *
 * NOT `pyExpanduser`, unlike the pin: the store's root is built from this string verbatim, so
 * expanding here would check one path and serve another (`--store ~/x` left unexpanded by the
 * shell). `pyJoin` of the one argument is the normalisation the store applies to its root.
 */
function storeRefusal(raw: string): string | null {
  const store = pyJoin(raw);
  try {
    return pyStatIsDir(store) ? null : `--store is not a directory: ${store}`;
  } catch (e) {
    if (!(e instanceof PyOSError)) throw e;
    if (e.code === 'ENOENT') return null; // designated, not broken
    return `--store is unreachable: ${store}: ${pyOSErrorStrerror(e)}; nothing was created`;
  }
}

const refuse = (host: ServeHost, sentence: string): number => {
  host.err(`${sentence}\n`);
  return 1;
};

/**
 * RULING Q3.4's question, on stderr, answered on stdin. Only ever called at a terminal.
 *
 * ANYTHING OTHER THAN `y` OR `Y` MEANS NO, including empty and including EOF: the default is spelled
 * `[y/N]`, so the safe answer is the one you get by pressing Enter or closing the terminal. `\r` is
 * dropped because a Windows terminal delivers CRLF. The newline is written AFTER the answer.
 */
function askAtTheTerminal(host: ServeHost, question: string): boolean {
  host.err(`${question} [y/N] `);
  const line = host.readLine();
  host.err('\n');
  const said = line.replaceAll('\r', '').trim();
  return said === 'y' || said === 'Y';
}

/** Consent for the two flags that rewrite `~/.claude/settings.json`: the plan and the question go
 *  to stderr, the report to stdout, so a caller piping stdout gets the report and not the prompt. */
function hookOptions(options: Options, host: ServeHost, question: string): HookOptions {
  return {
    ...host.commandOptions(),
    yes: options.yes,
    ask: host.atTerminal() ? (): boolean => askAtTheTerminal(host, question) : null,
    tell: (text: string): void => {
      host.err(text);
    },
  };
}

/**
 * Print what an installer reports, or its refusal. THREE EXITS (S1 RULING Q3.3/Q3.4, and for
 * `--remove-hooks` the user's ruling of 2026-09-20):
 *
 *   0  written or removed, or there was nothing to do
 *   1  the person was asked and did not say yes; or an `InstallError`, with `error:`
 *   2  there was no terminal to ask at and no `--yes`
 *
 * The two consent refusals carry no `error:`: nothing went wrong, the program asked, or found it
 * could not ask, and then did nothing.
 */
function report(host: ServeHost, work: () => string): number {
  let text: string;
  try {
    text = work();
  } catch (e) {
    if (e instanceof HookConsentUnavailable) {
      host.err(`${e.message}\n`);
      return 2;
    }
    if (e instanceof HookDeclined) return refuse(host, e.message);
    if (e instanceof InstallError) return refuse(host, `error: ${e.message}`);
    throw e;
  }
  host.out(`${text}\n`);
  return 0;
}

/**
 * The one flag that was given, or the server. `parseArgs` lets at most one of these arms be reached,
 * and every one of them returns before a store, a memory or a transport exists: somebody who asked
 * for a report has not asked for a `.bantamkit/memory` directory in whatever cwd they stood in.
 */
async function dispatch(argv: readonly string[], options: Options, host: ServeHost): Promise<number> {
  const refused = modifierRefusal(options);
  if (refused !== null) return refuse(host, refused);
  if (options.assetsRoot) {
    // THE TWO RUNTIMES PRINT DIFFERENT PATHS ON PURPOSE: each resolves its own copy of the pack.
    // The count is `build_identity`'s own, so one process cannot contradict itself.
    const root = host.assetsRoot();
    host.out(`${root}\n${host.packFileCount(root)} files\n`);
    return 0;
  }
  if (options.hook) {
    // EXIT 0 ALWAYS, AND THAT IS THE CONTRACT. A hook that exits non-zero or lets a stack reach
    // stderr is rendered by the host as an error on the user's screen, so every failure is a line in
    // `~/.bantamkit/hooks/hook-log.jsonl` and nothing else.
    try {
      await host.runHook();
    } catch (e) {
      await host.hookFailed(e);
    }
    return 0;
  }
  if (options.mcpReport) {
    const text = await host.mcpReportText(options.store, options.start);
    host.out(text);
    return 0;
  }
  if (options.statusline) {
    const line = await host.statusLineText(options.store, options.start);
    host.out(`${line}\n`);
    return 0;
  }
  if (options.update) return await host.runUpdate();
  const wanted = options.install;
  if (wanted !== null) {
    // The command is resolved inside `installSelf`: on an `npx` cache it makes the kept install
    // first, and npm failing there is an `InstallError` like any other.
    return report(host, () => installSelf(wanted, options.force, host.commandOptions()));
  }
  if (options.installHooks) {
    return report(host, () => installHooks(hookOptions(options, host, 'Write these hook entries?')));
  }
  if (options.removeHooks) {
    return report(host, () => removeHooks(hookOptions(options, host, 'Remove these hook entries?')));
  }
  // A PERSON TYPED IT, with nothing after it: the help, as `-h` prints it, and not a mute server that
  // looks like a hang (the user, 2026-09-11: "ให้แสดงเหมือน --help"). The bare form over a pipe is
  // the PRODUCTION LAUNCH PATH (`"args": []` in every host's registration) and must serve, so
  // stdin's being a terminal is the only signal: stdout is the JSON-RPC channel and says nothing
  // about who is asking. The empty argv is a scope: `--store X` typed at a prompt still serves.
  if (argv.length === 0 && host.atTerminal()) {
    host.out(formatHelp(PARSER, host.columns() - 2));
    return 0;
  }
  const unfit = memoryRefusal(options);
  if (unfit !== null) return refuse(host, unfit);
  await host.serveClient(options);
  return 0;
}

/** Run one command line and return its exit code. */
export async function runCommand(argv: readonly string[], host: ServeHost): Promise<number> {
  let options: Options;
  try {
    options = parseArgs(argv);
  } catch (e) {
    // `-h` is an ACTION: argparse prints and exits 0 the moment it is taken, so `-h --nope` is help.
    if (e instanceof HelpRequested) {
      host.out(formatHelp(PARSER, host.columns() - 2));
      return 0;
    }
    if (e instanceof ArgvError) {
      host.err(`${formatUsageBlock(PARSER, host.columns() - 2)}${PARSER.prog}: error: ${e.message}\n`);
      return 2;
    }
    throw e;
  }
  // job66/#173: asked AFTER the parse, and not of the flags hosts run on every event, which need no
  // MCP library: a plain `pip install bantamkit` must run them.
  if (!(options.assetsRoot || options.hook || options.mcpReport || options.statusline)) {
    const why = host.cannotServe();
    if (why !== null) return refuse(host, why);
  }
  try {
    return await dispatch(argv, options, host);
  } catch (e) {
    // What is ABOUT the operator's store or install is one sentence that names it; anything else is
    // a bug, and escapes with its stack.
    if (e instanceof Refusal) return refuse(host, e.message);
    if (e instanceof BantamError) return refuse(host, `${PARSER.prog}: ${e.message}`);
    throw e;
  }
}
