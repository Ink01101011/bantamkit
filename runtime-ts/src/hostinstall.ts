/**
 * Wire this server into an MCP host's configuration — `--install <host>`.
 *
 * The Node half of `runtime-py/src/bantamkit/hostinstall.py`, sentence for sentence. Read
 * that file for WHY each decision is what it is; this header records only what porting it
 * cost.
 *
 * EVERY OPERATOR-VISIBLE STRING IS COMPARED BYTE FOR BYTE against the reference, so two
 * things that look like implementation detail are not:
 *
 *   1. The JSON in the conflict message goes through `dumpJson(fromJs(...), {sortKeys})`,
 *      never `JSON.stringify`. Python writes `{"args": [], "command": "OLD"}` and
 *      `JSON.stringify` writes `{"args":[],"command":"OLD"}` — same object, different
 *      bytes, and the separators are the whole difference.
 *   2. The file is written through `hostJsonText`, which reproduces the reference's
 *      `json.dumps(data, indent=<the file's own unit>, ensure_ascii=False)` (#118): the user's
 *      Thai text stays Thai, their 4-space or tab indent stays theirs, and the two runtimes
 *      still write identical bytes — `install-host-text` in the install suite compares them.
 *
 * WHAT IS RULED DIFFERENT, and it is one field: the COMMAND. This side records
 * `<absolute node> <absolute .../dist/cli.js>`; the reference records its own console script.
 * The thing installed should be the thing that answers, and neither side should send a host
 * looking for the other's runtime. `docs/porting.md` carries the row.
 *
 * JOB51 CHANGED THIS SIDE'S COMMAND, AND THE REASON IS A MEASUREMENT. It used to be
 * `npx -y bantamkit-mcp`. On npm 11.6.2, with a WARM cache and the network cut (proxies pointed
 * at a closed port, which leaves the cache key alone), that command — pinned, unpinned or
 * `@latest` — hung silently past 45 s with zero bytes on stdout, so a host reports a handshake
 * timeout. A kept `npm install --prefix` launched as `<abs node> <abs dist/cli.js>` answered in
 * 0.11 s under a GUI-shaped PATH (`/usr/bin:/bin:/usr/sbin:/sbin`), where that install's own
 * `.bin/bantamkit-mcp` shim exits 127 (`env: node: No such file or directory`). The user ruled
 * (2026-09-15): `--install` makes a one-time kept install under `~/.bantamkit`, and the host
 * launches it without the network. See `thisCommand`.
 *
 * GENERATED TO PYTHON (#316 G9, J97-4). This file is compiled by crabpot to
 * `runtime-py/src/bantamkit/_generated/hostinstall.py`, and `bantamkit/hostinstall.py` is its shim.
 * What is here is what goes into a host's file: the hosts, the entry, the merge and its refusals, the
 * hook plan, ownership, the gate and every report line. The file's own rules (where it is, the read,
 * the write, the backup) are `hostfile.ts`, compiled too since #316 J105-PT16; what each runtime
 * answers from its own library or launcher is a seam of `hostinstallseams.ts` (not compiled).
 */
import {
  backup,
  backupTarget,
  claudeOwnPath,
  configPath,
  InstallError,
  type PyDict,
  readHostFile,
  settingsPath,
  hostBytes,
  writeHostFile,
} from './hostfile.js';
import {
  type ClaudeRun,
  entryText,
  hookLine,
  lift,
  olderCommands,
  ownCommand,
  type OwnCommand,
  ownHookCommand,
  pathExists,
  replacedRead,
  replacedWrite,
  runClaude,
  sameEntry,
  truthy,
  wantedText,
} from './hostinstallseams.js';
import { keptCli, keptPrefix } from './npminstall.js';
import { dumpJson, type PyValue } from './pyjson.js';
import { pyStrip } from './pysem.js';

export { InstallError, keptCli, keptPrefix };

/** The four hosts, in the order they print in `--help`. */
export const HOSTS = ['claude', 'claude-desktop', 'copilot', 'cursor'] as const;
export type Host = (typeof HOSTS)[number];

/** The entry name written into every host. */
export const ENTRY = 'bantamkit';

/**
 * Each refusal is built here, by its class's name at call time (J97-4): the Python shim lets a
 * caller rebind `InstallError`, `HookDeclined` and `HookConsentUnavailable`, and a compiled
 * module builds a class it defines without reading the name, so the shim rebinds these instead.
 */
function refusal(message: string): InstallError {
  return new InstallError(message);
}

const pyDict = (entries?: Iterable<readonly [string, PyValue]>): PyDict => ({ t: 'dict', v: new Map(entries) });

/**
 * The file `--install <host>` would write, on THIS platform (`configPath`).
 *
 * Resolved from `homedir()` and `APPDATA` and nothing else — point `HOME`/`USERPROFILE` at a
 * temporary directory and every path moves with it, which is what makes the tests possible.
 *
 * `claude` has no entry here: its arm shells out to `claude mcp add` and never names a path.
 */
export function hostConfigPath(host: Host): string {
  return configPath(host);
}

/** `servers` in VS Code, `mcpServers` everywhere else — the word that silently loses entries. */
export function configKey(host: Host): string {
  return host === 'copilot' ? 'servers' : 'mcpServers';
}

/** The server entry, in the shape the host expects. `type` only where the host documents it. */
export function entryFor(host: Host, command: string, args: string[]): Record<string, unknown> {
  return host === 'copilot'
    ? { type: 'stdio', command, args: [...args] }
    : { command, args: [...args] };
}

/**
 * `install`'s refusal of a `command` that is not a string or `args` that are not a list (J103-A2,
 * F8): a `TypeError` with this sentence on both runtimes, before anything is read or run. Until
 * then each runtime raised its own language's error (`'NoneType' object is not iterable` from the
 * Python shim's `list(args)`, `args is not iterable` here) and a string `args` installed its
 * characters on Python (`list('ab')`) and failed on `args.join` here.
 */
export const ARGS_REFUSAL = 'install takes the command as a string and its args as a list';

/**
 * The refusal of a host that is not one of the four; `named` is the host as the sentence shows it.
 * The Python shim calls it too, for a host that is not a string (by its `repr`).
 */
function unknownHost(named: string): InstallError {
  return refusal(`unknown host ${named}; choose one of: ${HOSTS.join(', ')}`);
}

/** The host file, or what a test's own reader answers for it (Python's `_read_config`). */
function readConfig(path: string): PyDict {
  return replacedRead(path) ?? readHostFile(path);
}

/** How often a change is made again after the host wrote its file in between. */
const WRITE_TRIES = 3;

/**
 * `change` made to the host file and written. The host may write the same file at any moment, and what
 * it wrote is the user's: where the file changed since it was read, or no longer holds the change just
 * after, it is read and changed again. So a report of success is never about a file without the change.
 */
function changeConfig(path: string, change: (data: PyDict) => void): void {
  for (let left = WRITE_TRIES; left > 0; left -= 1) {
    const seen = hostBytes(path);
    const data = readConfig(path);
    change(data);
    if (replacedWrite(path, data) || writeHostFile(path, data, seen)) return;
  }
  throw refusal(`${path} was changed by another program each time this wrote it; close the host, then run this again`);
}

/**
 * `claude mcp add ...` run, because `~/.claude.json` is the host's file and not an MCP file, and the
 * report's lines for it.
 */
function claudeAdd(command: string, args: string[]): string {
  const argv = ['mcp', 'add', ENTRY, '-s', 'user', '--', command, ...args];
  const ran = runClaude(argv);
  if (!ran.found) {
    throw refusal(
      'the `claude` command is not on PATH, so this cannot register with Claude Code. ' +
        'Install Claude Code, or add the entry by hand — `docs/install.md` gives the shape.',
    );
  }
  if (ran.failure !== null) throw refusal(`could not run ${ran.program}: ${ran.failure}`);
  if (ran.status === 0) return `  ran    : claude ${argv.join(' ')}`;
  const older = olderClaudeEntry(command, args);
  if (older === null) throw refusal(claudeFailed('add', ran));
  // The CLI has no replace: the entry an older release wrote comes out, then this one goes in.
  const drop = ['mcp', 'remove', ENTRY, '-s', 'user'];
  const dropped = runClaude(drop);
  if (dropped.status !== 0) throw refusal(claudeFailed('remove', dropped));
  const again = runClaude(argv);
  if (again.status !== 0) {
    throw refusal(`${claudeFailed('add', again)}\nthe entry that ran ${older} was removed; run --install claude again`);
  }
  return `  ran    : claude ${drop.join(' ')}\n  ran    : claude ${argv.join(' ')}\n${UPGRADE_LINE}${older}`;
}

/** The refusal of a `claude mcp <verb>` that did not end in 0. */
function claudeFailed(verb: string, ran: ClaudeRun): string {
  const detail = pyStrip(ran.stderr !== '' ? ran.stderr : ran.stdout);
  return `\`claude mcp ${verb}\` failed (exit ${ran.status})${detail === '' ? '' : `\n${detail}`}`;
}

/**
 * `olderEntry` for Claude Code's own file, read only when `claude mcp add` refused. The file is the
 * host's: what cannot be read there, or is not exactly such an entry, answers `null`.
 */
function olderClaudeEntry(command: string, args: string[]): string | null {
  try {
    const servers = readHostFile(claudeOwnPath()).v.get('mcpServers');
    const entry = servers !== undefined && servers.t === 'dict' ? servers.v.get(ENTRY) : undefined;
    if (entry === undefined || entry.t !== 'dict') return null;
    const bare = pyDict(entry.v);
    const env = bare.v.get('env');
    if (env !== undefined && env.t === 'dict' && env.v.size === 0) bare.v.delete('env');
    if (strAt(bare, 'type') === 'stdio') bare.v.delete('type');
    return olderEntry(bare, 'claude', command, args);
  } catch {
    return null;
  }
}

/** Register this server with `host`. Returns the report to print; throws `InstallError`. */
export function install(host: Host, command: string, args: string[], force = false): string {
  if (!(HOSTS as readonly string[]).includes(host)) {
    throw unknownHost(`'${host}'`);
  }
  if (typeof command !== 'string' || !Array.isArray(args)) throw new TypeError(ARGS_REFUSAL);

  if (host === 'claude') {
    return `installed bantamkit into claude\n${claudeAdd(command, args)}`;
  }

  const path = hostConfigPath(host);
  const key = configKey(host);
  const wanted = entryFor(host, command, args);

  const data = readConfig(path);
  const serversOf = (from: PyDict): PyDict => {
    const raw = from.v.get(key);
    if (raw !== undefined && raw.t !== 'dict') {
      throw refusal(`${path} has a '${key}' that is not an object; refusing to touch it`);
    }
    return raw === undefined ? pyDict() : raw;
  };
  const servers = serversOf(data);

  // MEMBERSHIP, not a null test: `"bantamkit": null` is an entry (`PY_NONE`, not `undefined`).
  const existing = servers.v.get(ENTRY);
  if (existing !== undefined && sameEntry(existing, wanted)) {
    return `bantamkit is already installed in ${host} and matches\n  file   : ${path}`;
  }
  // An entry an older release of this runtime wrote for this launcher is ours and stale, so it is
  // replaced without `--force` and the report says so (#316 J103-A5); every other entry refuses.
  const older = existing === undefined ? null : olderEntry(existing, host, command, args);
  if (existing !== undefined && older === null && !truthy(force)) {
    throw refusal(
      `${host} already has a bantamkit entry with different settings\n` +
        `  file    : ${path}\n` +
        `  current : ${entryText(existing)}\n` +
        `  proposed: ${wantedText(wanted)}\n` +
        '  re-run with --force to replace it',
    );
  }

  const copied = backup(path);
  changeConfig(path, (now) => {
    const into = serversOf(now);
    into.v.set(ENTRY, lift(wanted));
    now.v.set(key, into);
  });

  const lines = [
    `installed bantamkit into ${host}`,
    `  file   : ${path}`,
    `  key    : ${key}`,
    `  command: ${command} ${args.join(' ')}`.replace(/\s+$/, ''),
  ];
  if (older !== null) lines.push(UPGRADE_LINE + older);
  if (copied !== null) lines.push(`  backup : ${copied}`);
  return lines.join('\n');
}

/**
 * The report line `install` adds when it replaced an entry an older release wrote (#316
 * J103-A5), followed by the command that entry ran.
 */
const UPGRADE_LINE = '  upgrade: replaced the entry an older bantamkit wrote here, which ran ';

/**
 * The command of the entry an older release of this runtime wrote for this launcher, when
 * `existing` is that entry; else `null`.
 *
 * #316 J103-A5. Until J97-L the Python package, run from a virtual environment, recorded the base
 * interpreter the venv's interpreter links to, which cannot import bantamkit (migration row 109).
 * A plain `--install` from the same venv then met that entry and refused with "different
 * settings ... --force" (`docs/install.md` said to use `--force`). The entry is ours and stale,
 * so it is replaced. Which commands an older release wrote is each runtime's own fact
 * (`olderCommands`, a seam): on Python the running interpreter without `-P`, and the base
 * interpreter of the running venv; none on Node. Nothing else is replaced: the entry must be, to
 * the key, the entry that release would have written for this host.
 */
function olderEntry(existing: PyValue, host: Host, command: string, args: string[]): string | null {
  for (const older of olderCommands()) {
    const line = [older.command, ...older.args].join(' ');
    if (line === [command, ...args].join(' ')) continue;
    if (sameEntry(existing, entryFor(host, older.command, older.args))) return line;
  }
  return null;
}

/** The seams `thisCommand` takes, so no test ever reaches npm or the network. */
export interface CommandOptions {
  /** The install shape. Default: `currentInstall().shape` — never a second detector. */
  readonly shape?: () => string;
  /** Runs an argv and returns `[exit code, output]`. Default: `npminstall.runInstaller`. */
  readonly installer?: (command: string[]) => [number, string];
  /** This process's version. Default: the `package.json` this build ships with. */
  readonly version?: string;
}

/**
 * What a host should run to get THIS server: `<absolute node> <absolute dist/cli.js>`, the KEPT
 * install's when this is an `npx` cache (`ownCommand` in `hostinstallseams.ts` holds the whole
 * of it, and why). Every failure is an `InstallError` thrown BEFORE any host configuration is
 * read or written.
 */
export function thisCommand(options: CommandOptions = {}): OwnCommand {
  return ownCommand(options);
}

const NOTE_LINE = '  note   : ';

/**
 * `--install <host>` whole: resolve the command (making the kept install if this is an `npx`
 * cache), THEN touch the host. The order is the property: a refusal from npm leaves the host's
 * file byte-unchanged with no backup, because `install` has not been reached.
 */
export function installSelf(host: Host, force = false, options: CommandOptions = {}): string {
  if (!(HOSTS as readonly string[]).includes(host)) {
    throw unknownHost(`'${host}'`);
  }
  const { command, args, note } = thisCommand(options);
  const report = install(host, command, args, force);
  // the note is about the command that was written; a matching entry is left as it is
  return typeof note === 'string' && report.startsWith('installed ') ? `${report}\n${NOTE_LINE}${note}` : report;
}

/*
 * ============================================================================================
 * `--install-hooks` / `--remove-hooks` — the SEVEN hook entries in `~/.claude/settings.json`
 * ============================================================================================
 *
 * THIS IS THE ONE SURFACE IN THIS PROGRAM THAT ASKS BEFORE IT WRITES, AND THAT IS A RULING,
 * not a style. `--install` writes a file that exists to hold server entries; this writes the
 * user's own settings file and registers a command that runs on EVERY tool call. The stronger
 * write gets the stronger gate (S1 RULING Q3.3).
 *
 * BOTH FLAGS TAKE IT. RULING Q3.7 used to exempt `--remove-hooks` on the reasoning that taking
 * back out what bantamkit put in is not a write to somebody else's configuration. THE USER
 * OVERTURNED THAT ON 2026-09-20, and the reason is on disk: earlier the same day an
 * unsandboxed probe let the abbreviation `--remove` resolve to the newly-added
 * `--remove-hooks`, and it ran against the operator's REAL `~/.claude/settings.json` with no
 * terminal, no `--yes` and exit 0 — 256 lines / 9031 bytes / 12 hook-event keys / 18 matcher
 * blocks became 188 / 6980 / 10 / 11, with `PreCompact` and `PostCompact` gone. The file it
 * rewrites is the same file either way, so the gate is the same gate either way: an operator
 * who has learned one of these two flags must not be surprised by the other.
 *
 * `tools/hooks/install.mjs` is the ANTI-PATTERN this replaces, not the template. It writes the
 * same seven entries unconditionally: no plan, no question, no backup. Everything below is the
 * same data with a gate and `--install`'s existing write discipline around it.
 *
 * THE THREE-STATE GATE LIVES HERE AND THE TERMINAL DOES NOT. `ask` is a seam: a function when
 * there is a terminal to ask at, `null` when there is none. `cli.ts` supplies the real one off
 * `process.stdin.isTTY` — the same signal `typedBareAtATerminal` uses and for the same reason.
 * Keeping the seam here is what makes the two REFUSING states testable without a pty, and a
 * refusal nothing can test is a refusal nobody has seen work.
 *
 *   ask is a function        -> print the plan, ask, and honour the answer
 *   yes is true              -> print the plan and proceed; `--yes` is written-down consent
 *   ask is null and no --yes -> HookConsentUnavailable. Nothing is printed, nothing is written.
 *
 * WHAT IS NOT WRITTEN HERE, EVER: `BANTAMKIT_DREAM_TIMEOUT_MS`. It is a TEST seam, and a seam
 * that reaches a user's settings file stops being one.
 */

/**
 * The seven events, their matchers, and the ORDER RULING Q3.4 prints them in.
 *
 * The data is `tools/hooks/install.mjs:22–32`; the order is the ruled `events :` line, which
 * is not that file's order. Both runtimes iterate this list, so it also decides the key order
 * of a freshly written `hooks` object and therefore the bytes on disk.
 *
 * `PostToolUse` IS MATCHER-LESS AND MUST STAY THAT WAY. Its arm logs a usage event for EVERY
 * tool call and runs the `memory_save` half only when the tool was that one. A second, narrower
 * entry beside it would fire the save half twice.
 */
export const HOOK_EVENTS: readonly (readonly [string, string | null])[] = [
  ['SessionStart', 'startup|resume|clear|compact'],
  ['PreToolUse', 'Read'],
  ['PostToolUse', null],
  ['UserPromptSubmit', null],
  ['PreCompact', null],
  ['PostCompact', null],
  ['Stop', null],
];

/** The per-entry `timeout`, in seconds, carried from `tools/hooks/install.mjs`. */
export const HOOK_TIMEOUT = 10;

/**
 * The only file these two flags touch: `~/.claude/settings.json`, user scope.
 *
 * RULING Q3.8 — hooks are a Claude Code concept, `--install-hooks` takes no host argument, and
 * the other three hosts in `HOSTS` get nothing. Resolved from `homedir()` and nothing else, so
 * pointing `HOME` at a scratch directory moves it, which is what makes the tests possible.
 */
export function claudeSettingsPath(): string {
  return settingsPath();
}

/** The one command all seven entries run. The event arrives on stdin, never in argv. */
export function hookCommand(command: string, args: readonly string[]): string {
  return hookLine(command, args);
}

/** There is no terminal to ask at and `--yes` was not given. Exit 2, and nothing was written. */
export class HookConsentUnavailable extends Error {}

/** The person was asked and did not say yes. Exit 1, and nothing was written. */
export class HookDeclined extends Error {}

/** `refusal`'s twins for the two hook refusals (J97-4). */
function declined(message: string): HookDeclined {
  return new HookDeclined(message);
}
function unavailable(message: string): HookConsentUnavailable {
  return new HookConsentUnavailable(message);
}

/**
 * THE REFUSAL, FOR BOTH FLAGS, FROM ONE TEMPLATE.
 *
 * Written as a function rather than twice as a literal so the two flags CANNOT grow two
 * different consent stories by drift: the only thing either one may vary is its own name and
 * the verb for what it is about to do to the file. The `--install-hooks` string this produces
 * is byte-identical to the one that shipped before `--remove-hooks` joined it.
 */
function consentUnavailable(flag: string, verb: string): HookConsentUnavailable {
  return unavailable(
    `${flag} ${verb} your ~/.claude/settings.json and needs a terminal to ask.\n` +
      'There is no terminal here, so nothing was written. Re-run it at a prompt, or pass\n' +
      '--yes to say yes in advance.',
  );
}

/** The seams the two hook flags take. Nothing here reaches a terminal or the network. */
export interface HookOptions extends CommandOptions {
  /** Consent. A function when there is a terminal; `null` when there is none. */
  readonly ask?: (() => boolean) | null;
  /** `--yes`: the written-down consent that stands in for the terminal. */
  readonly yes?: boolean;
  /** Where the plan and the question go. Default: nowhere — `cli.ts` sends them to stderr. */
  readonly tell?: (text: string) => void;
}

/**
 * THE OWNERSHIP MARKER, AND IT IS THE WHOLE OF THE ANSWER TO "is this entry ours".
 *
 * WRITTEN ON THE INNER HOOK OBJECT, not on the entry, and that placement is MEASURED rather
 * than assumed (J62-22, Claude Code 2.1.278, extracted from the binary at the `edit_hook`
 * implementation). The host parses a hook with a non-strict zod union and then, on a `/hooks`
 * edit, puts back every key the parse dropped:
 *
 *     function R(e,o){let t=o,a={};
 *       if(h(e)){let n=gSe().safeParse(e);
 *         if(n.success){for(let i of Object.keys(e))if(!(i in n.data)&&!A.has(i))a[i]=e[i]; …}}
 *       let r={...a,...t}; …}                 // A = {"__proto__","constructor","prototype"}
 *
 * That loop is unknown-key preservation written on purpose, and the deny-list it consults holds
 * only the three prototype-pollution names. The surrounding entry is preserved too, but only
 * incidentally (`(d??[]).map((f)=>…?{...f,hooks:[...f.hooks]}:f)` — a raw spread), so the key
 * goes where the host has code that means to keep it.
 *
 * AND THE HOOK STILL FIRES WITH IT THERE. Measured live, not reasoned from the schema: two
 * sandboxed HOMEs, identical settings but for this key, `claude -p` pointed at a dead
 * localhost so the session starts and the model call cannot leave the machine — SessionStart
 * and UserPromptSubmit fired twice on BOTH sides. The control matters: the same probe run
 * through `claude mcp list` fires nothing on either side, and would have "passed" vacuously.
 *
 * PRESENCE IS THE TEST AND THE VALUE IS NEVER READ. A future release may want to write a
 * different value here; if the value were part of the test, that release would orphan every
 * entry the previous one wrote — which is the exact bug this marker exists to end.
 */
export const HOOK_MARKER_KEY = 'bantamkit';
/** What we write today. Informational only — {@link HOOK_MARKER_KEY}'s presence decides. */
export const HOOK_MARKER_VALUE = 'hook';

/** One entry, in the shape Claude Code reads. `matcher` first, and only where there is one. */
function hookEntry(matcher: string | null, command: string): Record<string, unknown> {
  const entry: Record<string, unknown> = {};
  if (matcher !== null) entry['matcher'] = matcher;
  const hook: Record<string, unknown> = { type: 'command', command, timeout: HOOK_TIMEOUT };
  hook[HOOK_MARKER_KEY] = HOOK_MARKER_VALUE;
  entry['hooks'] = [hook];
  return entry;
}

/** The `hooks` object as this module holds it: event -> its entries, in the file's order. */
type HookTable = Map<string, PyValue[]>;

/** `{"event": [...]}` as a `PyValue`, for the one comparison and the one write that need it. */
function asPyValue(table: HookTable): PyValue {
  const out = new Map<string, PyValue>();
  for (const [event, entries] of table) out.set(event, { t: 'list', v: entries });
  return { t: 'dict', v: out };
}

/** The `str` behind a key, or `undefined` when the key is absent or holds something else. */
const strAt = (dict: PyDict, key: string): string | undefined => {
  const value = dict.v.get(key);
  return value !== undefined && value.t === 'str' ? value.v : undefined;
};

/**
 * The two command spellings bantamkit ever wrote, for entries that predate the marker.
 *
 *   1. `tools/hooks/install.mjs` wrote `node <abs>/tools/hooks/bantamkit-hook.mjs`, and its own
 *      ownership test was the literal `bantamkit-hook`. That token is in the FILENAME, so it is
 *      there whatever the checkout is called — this arm is path-independent and stays exact.
 *   2. This module, before the marker, wrote `<program> <arguments> --hook`: `<node> <...>/dist/cli.js`
 *      of the npm package or of a checkout, `<python> [-E] [-P] -m bantamkit.mcpserver`, or
 *      `<...>/bantamkit-mcp`; `docs/hooks.md` tells a person to write `npx bantamkit-mcp --hook`. The PROGRAM is what is asked for, never a word that stands somewhere: a
 *      user's own `python3 ~/bantamkit-tools/audit.py --hook` is theirs. A `dist/cli.js` in a folder
 *      of another name says nothing about who wrote it, and NO entry-local test can claim it. `--install-hooks` never shipped (it is new in 0.35.4), so
 *      that population is bounded to this repository's own development checkouts; `docs/hooks.md`
 *      says so and says to delete those by hand.
 *
 * BOTH ARMS ARE NARROWER THAN THE TEST THEY REPLACE, ON PURPOSE. The old one asked whether the
 * entry's JSON happened to contain `bantamkit` anywhere, so a matcher, a `statusMessage` or a
 * third-party script with the word in its filename was claimed as ours and deleted.
 */
function isLegacyOurs(hook: PyDict): boolean {
  if (strAt(hook, 'type') !== 'command') return false;
  const command = strAt(hook, 'command');
  if (command === undefined) return false;
  // more than one command, or an output that goes somewhere: a line somebody wrote around ours
  if (/[;&|<>`\n]/.test(command.replace(/'[^']*'|"[^"]*"/g, ''))) return false;
  // one blank between two words, and none in a word
  const line = (command.match(SHELL_WORD) ?? []).map((word) => word.replace(/['"]/g, '').replace(/\s/g, '_')).join(' ');
  return OUR_LINES.some((form) => form.test(line)) || OLD_SCRIPT.test(command);
}

/** A word as a shell splits a line; its quotes are still on it. */
const SHELL_WORD = /(?:'[^']*'|"[^"]*"|[^\s'"])+/g;
/**
 * What our installers wrote, and what our documents tell a person to write: the command by itself or
 * through `env`, `npx` or `uvx`, `cli.js` by node, the module by python, and the script of a checkout by node.
 */
const OUR_LINES = [
  /^(?:(?:\S*[\\/])?env )?(?:\S*[\\/])?bantamkit-mcp(?:\.exe|\.cmd)? --hook$/,
  /^(?:(?:\S*[\\/])?env )?(?:\S*[\\/])?(?:npx|uvx)(?:\.cmd|\.exe)?(?: (?:--from|--package|-p) \S+| -(?!-from |-package |p )\S+)* bantamkit-mcp(?:@\S+)? --hook$/,
  /^(?:(?:\S*[\\/])?env )?(?:\S*[\\/])?node(?:js)?[-v\d.]*(?:\.exe)? \S*[\\/](?:runtime-ts|bantamkit-mcp|bantamkit)[\\/]dist[\\/]cli\.js --hook$/i,
  /^(?:(?:\S*[\\/])?env )?(?:\S*[\\/])?(?:python|pypy|py)[tw\d.]*(?:-intel64)?(?:\.exe)?(?: -[A-Za-z]+)* -m bantamkit\.mcpserver --hook$/i,
  /^(?:(?:\S*[\\/])?env )?(?:\S*[\\/])?node(?:js)?[-v\d.]*(?:\.exe)? (?:\S*[\\/])?tools[\\/]hooks[\\/]bantamkit-hook\.mjs$/i,
];
/**
 * `tools/hooks/install.mjs` wrote the path without quotes, so one with a blank is several words. No
 * second path, option or script starts in it: `node /me/run.mjs /x/tools/…` runs something else.
 */
const OLD_SCRIPT = /^(?:\S*[\\/])?node(?:js)?[-v\d.]*(?:\.exe)? (?:[A-Za-z]:)?[\\/](?!.*\s(?:[\\/~$]|-\S))(?!.*\.[cm]?js\s).*[\\/]tools[\\/]hooks[\\/]bantamkit-hook\.mjs$/;

/**
 * A marker-less entry whose command is, to the byte, the one THIS install writes (0.40.1).
 *
 * THE MARKER IS NOT ENOUGH ANY MORE, because the host removes it. Measured on Claude Code
 * 2.1.327 with a schema-valid `settings.json` in a scratch `CLAUDE_CONFIG_DIR`: one `claude
 * plugin marketplace add` rewrote the `hooks` object from its parsed form, and every key the
 * host's schema does not name was gone from both the block and the hook object. What came back
 * was `type`, `command`, `if`, `shell`, `timeout`, `statusMessage`, `once` and `async`. No key
 * of ours survives there, so on an install path that never says `bantamkit` a stripped entry
 * named nobody: `--install-hooks` added seven beside it and `--remove-hooks` reported none,
 * which is J62-22 reached through the host.
 *
 * THE COMMAND IS THE ONE FIELD THE HOST MUST KEEP VERBATIM, so it is what this arm reads.
 * Equality, not a substring: `own` is `hookCommand(...)` over this install's own command, the
 * string this process would write, and an entry is claimed only when its command is that
 * string. Another tool's `--hook` is not claimed, and neither is an entry a different install
 * of ours wrote.
 *
 * `own` IS `null` WHEN THE CALLER HAS NO COMMAND TO COMPARE, and then this arm claims nothing:
 * `isOurs(entry)` with one argument answers exactly as it did before 0.40.1.
 *
 * WHAT IT CANNOT RESCUE: a stripped entry at a neutral path whose install has since MOVED.
 * Nothing in such an entry names us and its command is no longer ours. `docs/hooks.md` says so.
 */
function isExactlyOurs(hook: PyDict, own: string | null): boolean {
  return own !== null && strAt(hook, 'type') === 'command' && strAt(hook, 'command') === own;
}

/** ONE inner hook object: ours by marker, by a legacy spelling, or by its exact command. */
function isOurHook(hook: PyValue, own: string | null = null): boolean {
  return hook.t === 'dict' && (hook.v.has(HOOK_MARKER_KEY) || isLegacyOurs(hook) || isExactlyOurs(hook, own));
}

/**
 * RULING Q3.6's idempotence rule, RE-DECIDED ON THE ENTRY ALONE (J62-22).
 *
 * It used to read `dumps(entry, null, true).includes('bantamkit')` — does this entry's JSON
 * happen to contain the product's name. On this machine every checkout is called `bantamkit*`,
 * so the entry's own command carried the word and the test looked correct. MEASURED from an
 * install tree whose path does not: three `--install-hooks --yes` left TWENTY-ONE entries
 * instead of seven, and `--remove-hooks --yes` then answered `no bantamkit hooks are installed`
 * on BOTH runtimes — hook entries in a user's settings that neither runtime could ever take
 * back out, growing by seven on every reinstall. An npm install under another name, a Docker
 * image that copies `dist/` to `/app/dist/`, and any vendored build all reach it.
 *
 * Ownership is now a property of the ENTRY and of nothing else: our marker, or one of the two
 * shapes we wrote before the marker existed. Where any binary lives is not consulted.
 *
 * AMENDED 0.40.1: one arm does consult it. With `own` given, an entry whose command equals it
 * exactly is ours too ({@link isExactlyOurs}), because the host removes the marker.
 */
function isOurs(entry: PyValue, own: string | null = null): boolean {
  if (entry.t !== 'dict') return false;
  const hooks = entry.v.get('hooks');
  if (hooks === undefined || hooks.t !== 'list') return false;
  return hooks.v.some((hook) => isOurHook(hook, own));
}

/**
 * `entry` with bantamkit's own command objects taken out, and how many came out.
 *
 * THE UNIT OF OWNERSHIP IS THE COMMAND OBJECT, NOT THE MATCHER BLOCK (#129). `isOurs` answers
 * "does this block hold one of ours", and dropping the whole block on that answer deleted a
 * user's `notify-send` that shared the block with ours — after a plan that had just promised
 * their hooks were left byte for byte. So: a block that is not ours comes back untouched (the
 * same object, nothing removed); a block that holds ours loses ONLY those objects and keeps
 * every other key it had; and a block left with no hooks at all is `null`, because
 * `{"matcher": ..., "hooks": []}` is an artefact nobody wrote.
 */
function withoutOurs(entry: PyValue, own: string | null = null): [PyValue | null, number] {
  if (!isOurs(entry, own) || entry.t !== 'dict') return [entry, 0];
  const hooks = entry.v.get('hooks');
  if (hooks === undefined || hooks.t !== 'list') return [entry, 0];
  const kept = hooks.v.filter((hook) => !isOurHook(hook, own));
  const removed = hooks.v.length - kept.length;
  if (kept.length === 0) return [null, removed];
  const trimmed = pyDict(entry.v);
  trimmed.v.set('hooks', { t: 'list', v: kept });
  return [trimmed, removed];
}

/** The `hooks` object, validated. Refuses by name rather than crashing on somebody's file. */
function readHooks(path: string, data: PyDict): HookTable {
  const raw = data.v.get('hooks');
  if (raw === undefined) return new Map();
  if (raw.t !== 'dict') {
    throw refusal(`${path} has a 'hooks' that is not an object; refusing to touch it`);
  }
  const hooks: HookTable = new Map();
  for (const [event, entries] of raw.v) {
    if (entries.t !== 'list') {
      throw refusal(`${path} has a 'hooks.${event}' that is not a list; refusing to touch it`);
    }
    hooks.set(event, [...entries.v]);
  }
  return hooks;
}

/**
 * The `hooks` object this run wants, built from whatever is there now, the events that change,
 * and how many of OUR command objects came out.
 *
 * ONE PASS OVER THE SEVEN EVENTS AND NOTHING ELSE: every event keeps its non-bantamkit hooks in
 * their existing order and their existing blocks, ours is appended after them, and an event
 * left with none loses its key rather than holding an empty list — `install.mjs`'s rule, kept
 * because a settings file full of empty arrays is a worse artefact than one with nothing in
 * it. A block is dropped only when taking ours out of it leaves it empty (`withoutOurs`).
 *
 * Events outside the seven are not read, not reordered and not removed.
 *
 * `own` is this install's command for {@link isExactlyOurs}, or `null` to leave that arm off.
 */
function plannedHooks(
  current: HookTable,
  command: string,
  remove: boolean,
  own: string | null = null,
): { hooks: HookTable; touched: string[]; removed: number } {
  const hooks: HookTable = new Map(current);
  const touched: string[] = [];
  let removed = 0;
  for (const [event, matcher] of HOOK_EVENTS) {
    const before = hooks.get(event) ?? [];
    const kept: PyValue[] = [];
    let removedHere = 0;
    for (const entry of before) {
      const [trimmed, count] = withoutOurs(entry, own);
      removedHere += count;
      if (trimmed !== null) kept.push(trimmed);
    }
    removed += removedHere;
    if (remove) {
      if (removedHere > 0) touched.push(event);
    } else {
      kept.push(lift(hookEntry(matcher, command)));
      touched.push(event);
    }
    if (kept.length > 0) hooks.set(event, kept);
    else hooks.delete(event);
  }
  return { hooks, touched, removed };
}

/**
 * `table` as the idempotence test reads it: every hook object WITHOUT the ownership marker.
 *
 * THE HOST TAKES THE MARKER OFF, so its absence cannot be a reason to rewrite (0.40.1). The note
 * on {@link HOOK_MARKER_KEY} measured `/hooks` edits on Claude Code 2.1.278, which put unknown
 * keys back. A settings write that is not a `/hooks` edit does not. MEASURED on 2.1.327 in a
 * scratch `CLAUDE_CONFIG_DIR` holding one marked hook: `claude plugin marketplace add <dir>`
 * re-serialised `settings.json` and the hook came back as `{type, command, timeout}`, the marker
 * gone. Comparing the marker made every such file "not matching": `--install-hooks` then asked
 * for consent to write back seven entries that differed from the file's by this key alone, and
 * with no terminal that is exit 2 on an install that is correct — the same exit a stale command
 * gets, so a caller could not tell the two apart.
 *
 * THE COMMAND, THE TIMEOUT, THE MATCHER AND THE ORDER ARE STILL COMPARED. Only the key whose
 * value is never read is left out, on both sides, so a stale path still fails to match.
 *
 * THIS DOES NOT MAKE A MARKER-LESS ENTRY OURS. Whose it is stays {@link isOurHook}'s question,
 * and an entry with no marker is claimed only through {@link isLegacyOurs}.
 */
function withoutMarkers(table: HookTable): PyValue {
  const stripped: HookTable = new Map();
  for (const [event, entries] of table) {
    const bare: PyValue[] = [];
    for (const entry of entries) bare.push(entryWithoutMarkers(entry));
    stripped.set(event, bare);
  }
  return asPyValue(stripped);
}

/** One matcher block with the marker taken off each of its hook objects (`withoutMarkers`). */
function entryWithoutMarkers(entry: PyValue): PyValue {
  if (entry.t !== 'dict') return entry;
  const hooks = entry.v.get('hooks');
  if (hooks === undefined || hooks.t !== 'list') return entry;
  const copy = pyDict(entry.v);
  copy.v.set('hooks', { t: 'list', v: hooks.v.map((hook) => hookWithoutMarker(hook)) });
  return copy;
}

/** One hook object without the ownership marker (`withoutMarkers`). */
function hookWithoutMarker(hook: PyValue): PyValue {
  if (hook.t !== 'dict' || !hook.v.has(HOOK_MARKER_KEY)) return hook;
  const copy = pyDict(hook.v);
  copy.v.delete(HOOK_MARKER_KEY);
  return copy;
}

function eventNames(): string {
  const names: string[] = [];
  for (const [event] of HOOK_EVENTS) names.push(event);
  return names.join(' ');
}

const EVENT_NAMES = eventNames();

/**
 * RULING Q3.4's plan, printed before any question and before any write.
 *
 * THE `backup :` LINE IS OMITTED WHEN THERE IS NO FILE TO BACK UP, which is `--install`'s own
 * report discipline (`backup` returns `null` and the line does not print). The ruled template
 * shows the line because the ordinary case has a file; printing a backup path for a file that
 * does not exist would be the plan stating something the write will not do.
 */
function hookPlan(path: string, command: string): string {
  const lines = [
    `bantamkit would add ${HOOK_EVENTS.length} hook entries to ${path}`,
    `  events : ${EVENT_NAMES}`,
    `  command: ${command}`,
  ];
  if (pathExists(path)) lines.push(`  backup : ${backupTarget(path)}`);
  lines.push("Existing hooks are left byte-for-byte; only bantamkit's own entries are replaced.");
  return `${lines.join('\n')}\n`;
}

/**
 * The same plan for the other direction: what is about to come OUT, and out of what.
 *
 * FOUR LINES, NOT FIVE. There is no `command:` line because `removeHooks` never resolves one —
 * see its own note — and printing one would be the plan naming something the write will not
 * touch. The `backup :` line is UNCONDITIONAL here, where `hookPlan`'s is guarded: the gate is
 * only reached when at least one entry is actually coming out, and an entry cannot be in a
 * file that does not exist.
 *
 * `events :` NAMES ONLY THE EVENTS THAT LOSE SOMETHING, not all seven, which is the honest
 * answer to "what will this do to my file" when only some of ours are there. The count on the
 * first line is entries, not events, for the same reason.
 */
function removalPlan(path: string, events: readonly string[], entries: number): string {
  return (
    [
      `bantamkit would remove ${entries} hook entries from ${path}`,
      `  events : ${events.join(' ')}`,
      `  backup : ${backupTarget(path)}`,
      "Existing hooks are left byte-for-byte; only bantamkit's own entries are removed.",
    ].join('\n') + '\n'
  );
}

/**
 * `--install-hooks`: the seven entries, in ONE write, AFTER asking.
 *
 * THE ORDER IS THE PROPERTY, and it is `installSelf`'s order for `installSelf`'s reason:
 *
 *   1. resolve the command — on an `npx` cache this makes the kept install, and npm failing
 *      there is an `InstallError` thrown before the settings file has been opened at all;
 *   2. read and validate the settings file — a file that does not parse is reported, never
 *      overwritten;
 *   3. ALREADY-INSTALLED-AND-MATCHING RETURNS HERE, before the gate. There is no write to
 *      consent to, so a second `--install-hooks` is a no-op at exit 0 whether or not anybody
 *      is at a terminal, which is what makes it safe in a setup script. "Matching" is read
 *      without the ownership marker, which the host removes (`withoutMarkers`, 0.40.1);
 *   4. print the plan, then the gate;
 *   5. dated backup, then one atomic write.
 *
 * The write itself is `writeConfig` — the same temp-file replace, the same carried mode, the
 * same detected indent and literal non-ASCII through `hostJsonText` (#118) — so the bytes this
 * leaves and the bytes `--install` leaves are produced by one function (RULING Q3.5).
 */
export function installHooks(options: HookOptions = {}): string {
  const { command, args, note } = thisCommand(options);
  const rendered = hookCommand(command, args);
  const path = claudeSettingsPath();
  const data = readConfig(path);
  const current = readHooks(path, data);
  const { hooks } = plannedHooks(current, rendered, false, rendered);

  // The marker is left out of this comparison, and `withoutMarkers` says why (0.40.1).
  if (dumpJson(withoutMarkers(hooks), { sortKeys: true }) === dumpJson(withoutMarkers(current), { sortKeys: true })) {
    return `bantamkit hooks are already installed in ${path} and match`;
  }

  const tell = options.tell ?? ((): void => {});
  const yes = options.yes ?? false;
  const ask = options.ask ?? null;
  if (!truthy(yes)) {
    if (ask === null) {
      // NOTHING IS PRINTED HERE. The plan describes a write that is not going to happen, and
      // the refusal is the whole message.
      throw consentUnavailable('--install-hooks', 'writes');
    }
    tell(hookPlan(path, rendered));
    if (!truthy(ask())) throw declined('no hooks were written');
  } else {
    tell(hookPlan(path, rendered));
  }

  const copied = backup(path);
  changeConfig(path, (now) => {
    now.v.set('hooks', asPyValue(plannedHooks(readHooks(path, now), rendered, false, rendered).hooks));
  });

  const lines = [
    `installed bantamkit hooks into ${path}`,
    `  events : ${EVENT_NAMES}`,
    `  command: ${rendered}`,
  ];
  if (copied !== null) lines.push(`  backup : ${copied}`);
  if (typeof note === 'string') lines.push(NOTE_LINE + note);
  lines.push('restart Claude Code (or run /hooks) for this to take effect');
  return lines.join('\n');
}

/**
 * `--remove-hooks`: take out what bantamkit wrote, and nothing else — AFTER asking.
 *
 * THE GATE IS `installHooks`' GATE, deliberately identical: a TTY answer, or `--yes`, or a
 * refusal at exit 2 with nothing written. RULING Q3.7 exempted this flag; the user overturned
 * that on 2026-09-20 after this exact flag, unsandboxed and unasked, rewrote the operator's
 * real settings file. The module header above carries the measurement. Two flags that rewrite
 * one file do not get two consent stories.
 *
 * THE ORDER IS `installHooks`' ORDER, minus the step it does not have:
 *
 *   1. read and validate the settings file — a file that does not parse is reported, never
 *      overwritten;
 *   2. NOTHING-TO-REMOVE RETURNS HERE, BEFORE THE GATE, which is the mirror of install's
 *      already-installed no-op and matters for the same reason: there is no write to consent
 *      to, so a second `--remove-hooks` stays exit 0 with no terminal and no `--yes`, and a
 *      teardown script that runs it twice does not suddenly start refusing;
 *   3. print the plan, then the gate;
 *   4. dated backup, then one atomic write.
 *
 * AMENDED 0.40.1: this install's command IS now read, through `ownHookCommand`, and only to
 * recognise an entry the host stripped the marker from. It never runs npm and a failure there
 * is `null`, never a refusal. The paragraph below is otherwise as it was written.
 *
 * `thisCommand` IS STILL NOT CALLED. Removal does not need to know what a host should launch,
 * and calling it would put an `npx` cache's kept install between an operator and the ability
 * to undo. That is also why the plan this prints has no `command:` line.
 */
export function removeHooks(options: HookOptions = {}): string {
  const path = claudeSettingsPath();
  const data = readConfig(path);
  const current = readHooks(path, data);
  const own = ownHookCommand(options);
  const { touched, removed: entries } = plannedHooks(current, '', true, own);

  if (touched.length === 0) return `no bantamkit hooks are installed in ${path}`;

  // `entries` counts OUR COMMAND OBJECTS, not events and not matcher blocks: an event can hold
  // more than one of ours if somebody hand-edited the file, and a block that also holds a
  // user's hook stays while ours leaves it (#129) — the plan has to say what is actually going.

  const tell = options.tell ?? ((): void => {});
  const yes = options.yes ?? false;
  const ask = options.ask ?? null;
  if (!truthy(yes)) {
    if (ask === null) {
      // NOTHING IS PRINTED HERE, the same as install: the plan describes a write that is not
      // going to happen, and the refusal is the whole message.
      throw consentUnavailable('--remove-hooks', 'rewrites');
    }
    tell(removalPlan(path, touched, entries));
    if (!truthy(ask())) throw declined('no hooks were removed');
  } else {
    tell(removalPlan(path, touched, entries));
  }

  const copied = backup(path);
  changeConfig(path, (now) => {
    now.v.set('hooks', asPyValue(plannedHooks(readHooks(path, now), '', true, own).hooks));
  });

  const lines = [`removed bantamkit hooks from ${path}`, `  events : ${touched.join(' ')}`];
  if (copied !== null) lines.push(`  backup : ${copied}`);
  lines.push('restart Claude Code (or run /hooks) for this to take effect');
  return lines.join('\n');
}

/**
 * Whether the settings file at `path` carries one of bantamkit's own hooks (#204, S2).
 *
 * Read exactly as `installHooks` reads it — `readConfig`, `readHooks`, ownership by `isOurs` —
 * but as an OBSERVATION: the capability tiers ask it, and a file this module would refuse to
 * touch (not JSON, not an object, a `hooks` of the wrong shape, unreadable, not UTF-8) answers
 * false rather than throwing. A missing tier is silent, never an error. The reference's
 * `has_bantamkit_hooks`.
 *
 * AMENDED 0.40.1: an entry the host stripped the marker from is seen here too, by the same
 * exact-command arm the two flags use ({@link isExactlyOurs}). The command compared is this
 * process's own, so the answer is about THIS install: on an `npx` cache, or when the command
 * cannot be worked out, the arm is off and the answer is the entry-local one.
 */
export function hasBantamkitHooks(path: string): boolean {
  const own = ownHookCommand({});
  let hooks: HookTable;
  try {
    hooks = readHooks(path, readConfig(path));
  } catch {
    return false;
  }
  for (const entries of hooks.values()) {
    for (const entry of entries) if (isOurs(entry, own)) return true;
  }
  return false;
}
