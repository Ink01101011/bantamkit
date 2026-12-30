/**
 * The stale-install signal at SessionStart (#316 PT28; job57 J57-4), written once for both runtimes:
 * one line when the install this hook can SEE is older than what the package index serves, and a
 * detached probe that keeps the record it reads from fresh. Compiled into the Python.
 *
 * NOTHING ON THIS PATH REACHES THE NETWORK. The line is decided from one file on disk; the only
 * thing that asks a registry is the probe, which is started detached and never waited for
 * (measured 2026-09-19: one registry GET is 0.14-0.46 s on a good network, 10 s on a captive one).
 *
 * What the platform forces is an `UpdatePlatform`, handed in by each entry: which install is
 * compared, the command that updates it, the probe's command line and the spawn. `docs/hooks.md`,
 * *The stale-install signal*, says what each side compares and which keys its probe asks.
 */
import { homedir } from 'node:os';
import { join } from 'node:path';

import { message } from './hookmessage.js';
import { readFileSync, statSync } from './osfs.js';
import { capBytes } from './touch/summary.js';
import { decide, KEY, loadRecord, PROGRAM, recordPath, SOURCE_RECORD, STATE_AVAILABLE, type State } from './updatecheck.js';
import { trimText } from './versionseams.js';

/** `off` (or `0`, `false`, `no`), any case: no line and no probe. */
export const UPDATE_CHECK_ENV = 'BANTAMKIT_UPDATE_CHECK';
const OFF = new Set(['off', '0', 'false', 'no']);

/**
 * How old an answer may get before it is asked for again. THE AGE LIMIT LIVES HERE AND IN NO
 * READER: an old record cannot make a false "you are stale", because the running version is what it
 * is compared with. Freshness is the writer's problem.
 */
export const UPDATE_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * The line's byte budget. It carries up to three absolute paths, and a cut line is a cut command,
 * so the cap bounds a long home and does not trim the sentence (job66/#171).
 */
const UPDATE_LINE_MAX = 1024;

/**
 * THE SENTENCE, in the stale state only. Not `updatecheck.UPDATE_AVAILABLE`: a caller of
 * `bantamkit_status` knows which endpoint answered it, while this line names the install it
 * compared so the claim can be checked. `{command}` names an absolute interpreter, so it runs from
 * a GUI-launched host's PATH. "then reconnect the host": a running server keeps the code it loaded.
 */
const UPDATE_LINE =
  '[bantamkit] {program} {installed} at {path} is running; the package index has {latest} — run `{command}`, then reconnect the host.';

/** The install a line speaks for. */
export interface SeenInstall {
  version: string;
  /** The file that carries the version. */
  path: string;
  /** What updates it, ready for a shell. */
  command: string;
}

/** What the signal needs from its own runtime. */
export interface UpdatePlatform {
  /** `null` when there is no install to compare. */
  install: (home: string) => SeenInstall | null;
  /** The record keys the probe asks for. */
  probeKeys: string[];
  /** The probe's argv, `null` when this install carries none. */
  probeCommand: () => string[] | null;
  /** Start it detached from the host's pipes and forget it; throws when it cannot be started. */
  startProbe: (argv: string[]) => void;
}

export interface UpdateSignal {
  line: string | null;
  state: State | null;
  /** The word the log records: `off`, `fresh`, `missing`, `spawned`, `failed`. */
  probe: string;
}

/** The command a Python install recorded for a hook before 1.0.0, up to its interpreter. */
const OLDER_HOOK = /^(\S.*) -m bantamkit\.mcpserver --hook$/;
/** A settings file larger than this is not read here. */
const SETTINGS_MAX = 4 * 1024 * 1024;

/**
 * The sentence for hook commands an older version recorded in `~/.claude/settings.json` in a form
 * this one no longer writes, or `null`. `--install-hooks` replaces them (`hostinstall.ts`,
 * `isLegacyOurs`); the command names the interpreter they run. An observation: a file that cannot
 * be read as settings answers `null`.
 */
export function olderHooks(home: string): string | null {
  const file = join(home, '.claude', 'settings.json');
  let hooks: unknown;
  try {
    const st = statSync(file);
    if (!st.isFile() || st.size > SETTINGS_MAX) return null;
    const settings = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown> | null;
    hooks = settings?.['hooks'];
  } catch {
    return null;
  }
  let count = 0;
  let python = '';
  for (const blocks of listsOf(hooks)) {
    for (const block of blocks) {
      const inner = typeof block === 'object' && block !== null ? (block as Record<string, unknown>)['hooks'] : null;
      if (!Array.isArray(inner)) continue;
      for (const hook of inner as unknown[]) {
        const command = typeof hook === 'object' && hook !== null ? (hook as Record<string, unknown>)['command'] : null;
        const found = typeof command === 'string' ? OLDER_HOOK.exec(command) : null;
        if (found === null || found[1]!.endsWith(' -P')) continue;
        count += 1;
        if (python === '') python = found[1]!;
      }
    }
  }
  if (count === 0) return null;
  return fillLine(OLDER_HOOKS, { count: String(count), file, python });
}

const OLDER_HOOKS =
  '{file} holds hook commands an older bantamkit wrote ({count}): run `{python} -E -P -m bantamkit.mcpserver --install-hooks` in a terminal to replace them.';

/** The values of an object that are lists. */
function listsOf(table: unknown): unknown[][] {
  if (typeof table !== 'object' || table === null || Array.isArray(table)) return [];
  return Object.values(table).filter((value): value is unknown[] => Array.isArray(value));
}

/** `olderHooks` as `bantamkit_status` lists it. */
export function olderHooksCondition(home: string = homedir()): { key: string; sentence: string } | null {
  const sentence = olderHooks(home);
  return sentence === null ? null : { key: 'hooks-older', sentence };
}

function enabled(): boolean {
  return !OFF.has((process.env[UPDATE_CHECK_ENV] ?? '').trim().toLowerCase());
}

/** `{name}` substitution. A missing key is left alone rather than rendered `undefined`. */
function fillLine(template: string, values: Readonly<Record<string, string>>): string {
  return template.replace(/\{([a-z]+)\}/g, (whole, name: string) => values[name] ?? whole);
}

/** The record's entry under `key`, or `null` when it is not an object. */
function entryOf(record: Record<string, unknown>, key: string): Record<string, unknown> | null {
  const entry = Object.hasOwn(record, key) ? record[key] : undefined;
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return null;
  return entry as Record<string, unknown>;
}

/**
 * The line to inject (or `null`), and what was done about the record. The record is read ONCE: the
 * line and the probe decision come from the same load.
 */
export function updateSignal(platform: UpdatePlatform, home: string, warn: (text: string) => void): UpdateSignal {
  if (!enabled()) return { line: null, state: null, probe: 'off' };
  const { source, record } = loadRecord(recordPath(home));

  let line: string | null = null;
  let state: State | null = null;
  const seen = platform.install(home);
  if (seen !== null) {
    state = decide(seen.version, source, record, KEY, seen.command).state;
    if (state === STATE_AVAILABLE && record !== null) {
      line = capBytes(
        fillLine(UPDATE_LINE, {
          program: PROGRAM,
          installed: seen.version,
          path: seen.path,
          command: seen.command,
          latest: trimText(String(entryOf(record, KEY)?.['latest'])),
        }),
        UPDATE_LINE_MAX,
      );
    }
  }
  return { line, state, probe: maybeProbe(platform, source === SOURCE_RECORD ? record : null, warn) };
}

/** What the writers of the record stamp: `selfupdatecore.stamp`, and `toISOString` with its milliseconds. */
const STAMP = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{3})?Z$/;

/** The time of a stamp of that form, NaN for anything else: `Date.parse` reads more forms, and not the same ones on each runtime. */
function stampTime(stamp: unknown): number {
  if (typeof stamp !== 'string' || !STAMP.test(stamp)) return NaN;
  const at = Date.parse(stamp);
  // a day or an hour that does not exist (`02-30`, `24:00`) may be read as a later one
  return Number.isFinite(at) && new Date(at).toISOString().slice(0, 19) === stamp.slice(0, 19) ? at : NaN;
}

/**
 * Whether `key`'s answer is younger than the limit. Its own stamp dates it, else the record's
 * (J62-13, `updatecheck.checkedDate`'s choice). A stamp that cannot be read is due, not fresh.
 */
function fresh(record: Record<string, unknown>, key: string, now: number): boolean {
  const entry = entryOf(record, key);
  const stamp = entry !== null && Object.hasOwn(entry, 'checked_at') ? entry['checked_at'] : record['checked_at'];
  const at = stampTime(stamp);
  return Number.isFinite(at) && now - at < UPDATE_TTL_MS;
}

/**
 * At most one probe per call, and none while every key it would ask for is fresh. A probe that got
 * no answer writes nothing, so the next SessionStart starts another: that retry is the only back-off.
 */
function maybeProbe(platform: UpdatePlatform, record: Record<string, unknown> | null, warn: (text: string) => void): string {
  const now = Date.now();
  if (record !== null && platform.probeKeys.every((key) => fresh(record, key, now))) return 'fresh';
  const argv = platform.probeCommand();
  if (argv === null) return 'missing';
  try {
    platform.startProbe(argv);
    return 'spawned';
  } catch (e) {
    // A spawn this hook cannot make is a log line, never a session that fails to start.
    warn(`update-probe: ${message(e)}`);
    return 'failed';
  }
}
