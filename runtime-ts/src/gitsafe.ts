/**
 * How this package starts `git` in a folder it did not make. Port of
 * `runtime-py/src/bantamkit/gitsafe.py`.
 *
 * `gitStart(folder)` answers the arguments that stand before the git command and the environment,
 * or `null` when neither can be made, and then git is not to be run. What the USER configured (the
 * system and the global file) counts as it always did. What the FOLDER configures cannot name a
 * program: git answers from its own code and the files alone, and it reaches no other repository,
 * no pager and no network.
 *
 * One thing the caller's own arguments must say: `git status` and `git diff` need
 * `--ignore-submodules=dirty`, since git otherwise starts itself in each submodule under that
 * submodule's configuration.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ASK_MS = 2000;
const ASK_BYTES = 1024 * 1024;

/** Where the user's own configuration and git's own programs are: the `GIT_*` names that stay. */
const KEPT = ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_SYSTEM', 'GIT_CONFIG_NOSYSTEM', 'GIT_EXEC_PATH'];

/**
 * Set over whatever the folder says, as `-c` arguments: a git before 2.31 reads no configuration
 * from the environment, and would read these.
 */
const FIXED = [
  'core.fsmonitor=false',
  'core.hooksPath=/dev/null',
  'core.pager=cat',
  'core.sshCommand=false',
  'credential.helper=',
  'gpg.program=false',
  'gpg.ssh.program=false',
  'gpg.x509.program=false',
  'log.showSignature=false',
  'safe.bareRepository=explicit',
].flatMap((entry) => ['-c', entry]);

/** The key that shows, in git's own answer, that it reads the environment's entries (2.31 on). */
const ASKED = 'bantamkit.asked';

/** This process's environment for a git in `folder`, before the folder's configuration is read. */
function baseEnv(folder: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (!name.toUpperCase().startsWith('GIT_') || KEPT.includes(name)) env[name] = value;
  }
  env['LC_ALL'] = 'C';
  env['GIT_OPTIONAL_LOCKS'] = '0';
  env['GIT_TERMINAL_PROMPT'] = '0';
  env['GIT_PAGER'] = 'cat';
  // No transport: a clone with objects left out would fetch them in the middle of a question.
  env['GIT_ALLOW_PROTOCOL'] = '';
  env['GIT_NO_LAZY_FETCH'] = '1';
  // A `.git` here that git does not accept is no answer, not the repository above it.
  if (fs.existsSync(path.join(folder, '.git'))) env['GIT_CEILING_DIRECTORIES'] = path.dirname(path.resolve(folder));
  return env;
}

/** `env` with `entries` as git's highest configuration. */
function withConfig(env: NodeJS.ProcessEnv, entries: readonly (readonly [string, string])[]): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env, GIT_CONFIG_COUNT: String(entries.length) };
  entries.forEach(([key, value], n) => {
    out[`GIT_CONFIG_KEY_${n}`] = key;
    out[`GIT_CONFIG_VALUE_${n}`] = value;
  });
  return out;
}

/** The text of a small regular file, `''` when nothing is there, null when it is anything else. */
function smallText(p: string): string | null {
  try {
    const st = fs.statSync(p);
    return st.isFile() && st.size <= ASK_BYTES ? fs.readFileSync(p).toString('utf8') : null;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? '' : null;
  }
}

/** Whether the folder holds an entry of that name, a link to nothing included. */
function present(p: string): boolean {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * The path the file `p` names in the form `form`, or null. Bytes that are no UTF-8 are a path to
 * git and none here, and U+FFFD is what they are read as: either is null.
 */
function namedIn(p: string, form: RegExp): string | null {
  const text = smallText(p) ?? '';
  return text.includes('\ufffd') ? null : (form.exec(text)?.[1] ?? null);
}

/** `named` from `folder`, left as written: `a/..` is the system's to follow, not a text to shorten. */
function below(folder: string, named: string): string {
  return path.isAbsolute(named) ? named : `${folder}/${named}`;
}

/** A section or key that names a program under a name of its own, or brings another file in. */
const SPEAKS = /filter|include|lfs|textconv|external|\bcommand/i;

/**
 * Whether the configuration files of the repository at `folder` are seen, as text, to hold nothing
 * of the kind: then git need not be asked, which is a process per question. `false` when in doubt.
 * A section's name is written out in the file; git has no escape for it.
 */
function plainConfig(folder: string): boolean {
  // `HEAD` beside `.git`: git could take the folder itself for a bare repository, with its own
  // config. A path that holds the list separator is not one ceiling directory.
  if (path.resolve(folder).includes(path.delimiter) || present(path.join(folder, 'HEAD'))) return false;
  const dot = path.join(folder, '.git');
  let own = dot;
  try {
    if (!fs.statSync(dot).isDirectory()) {
      const named = namedIn(dot, /^gitdir: ([^\r\n]+)\r?\n?$/);
      if (named === null) return false;
      own = below(folder, named);
    }
  } catch {
    return false;
  }
  let shared = own;
  if (smallText(`${own}/commondir`) !== '') {
    const named = namedIn(`${own}/commondir`, /^([^\r\n]+)\r?\n?$/);
    if (named === null) return false;
    shared = below(own, named);
  }
  const text = smallText(`${shared}/config`);
  const more = smallText(`${own}/config.worktree`);
  return text !== null && text !== '' && more !== null && !SPEAKS.test(text) && !SPEAKS.test(more);
}

/**
 * What the folder's configuration names by a name of its own, turned off: `[key, value]` pairs, or
 * null when git gave no answer. A filter of the user's own (Git LFS, as `git lfs install` sets it
 * up) stays, with the user's values where the folder has others, unless the folder tells that
 * program what to start (`lfs.extension.*`, `lfs.customtransfer.*`): then every filter is off, and
 * a file whose time changed and whose content did not is listed as changed.
 */
function foldersOwn(folder: string, env: NodeJS.ProcessEnv): [string, string][] | null {
  let stdout: Buffer;
  try {
    const ask = ['config', '--null', '--show-scope', '--get-regexp', '^(filter|diff|hook|lfs|bantamkit)\\.'];
    const r = spawnSync('git', [...FIXED, ...ask], {
      cwd: folder,
      env: withConfig(env, [[ASKED, 'yes']]),
      timeout: ASK_MS,
      windowsHide: true,
      encoding: 'buffer',
      maxBuffer: ASK_BYTES,
    });
    if (r.error || r.signal || r.status !== 0) return null;
    stdout = r.stdout;
  } catch {
    return null;
  }
  // scope NUL key [LF value] NUL ...
  const fields = stdout.toString('utf8').split('\0');
  let asked = false;
  let all = false;
  const users = new Map<string, string>();
  // The folder's own keys. One it does not set is left alone: an empty `process` stops `clean` too.
  const folders = new Set<string>();
  const others: [string, string][] = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const own = fields[i] !== 'system' && fields[i] !== 'global';
    const entry = fields[i + 1]!;
    const line = entry.indexOf('\n');
    const key = line < 0 ? entry : entry.slice(0, line);
    if (key === ASKED) {
      asked = true;
      continue;
    }
    if (!own) {
      if (key.startsWith('filter.')) users.set(key, line < 0 ? 'true' : entry.slice(line + 1));
      continue;
    }
    // A name the environment might carry in other bytes than the file holds is not guessed at.
    if (!/^[ -~]+$/.test(key)) return null;
    if (/^lfs\.(?:extension|customtransfer|.*standalonetransferagent)/i.test(key)) all = true;
    const named = key.slice(0, key.lastIndexOf('.'));
    if (key.startsWith('filter.')) folders.add(key);
    // Nothing that a diff could start in its place says the same: such a diff fails.
    else if (/^diff\.(?:external|.*\.command)$/.test(key)) others.push([key, 'false']);
    else if (key.startsWith('hook.')) others.push([`${named}.enabled`, 'false']);
    else if (/^diff\..*\.textconv$/.test(key)) others.push([key, 'cat']);
  }
  if (!asked) return null;
  if (all) {
    for (const key of users.keys()) folders.add(key);
    users.clear();
  }
  const out: [string, string][] = [];
  for (const key of folders) {
    const required = `${key.slice(0, key.lastIndexOf('.'))}.required`;
    if (key !== required) out.push([key, users.get(key) ?? '']);
    // a required filter without a program is an error
    out.push([required, users.get(required) ?? 'false']);
  }
  return [...out, ...others];
}

export interface GitStart {
  /** what stands between `git` and its command */
  readonly args: readonly string[];
  readonly env: NodeJS.ProcessEnv;
}

/** What `foldersOwn` answered, by folder, inside `oneEvent`; null outside it: ask each time. */
let answers: Map<string, [string, string][] | null> | null = null;

/**
 * One hook event: git is asked once per folder for its configuration, however many git commands
 * follow. The answers go with the event. A server runs in no event, so it asks each time and never
 * holds an answer that has changed since.
 */
export async function oneEvent<T>(work: () => Promise<T>): Promise<T> {
  answers = new Map();
  try {
    return await work();
  } finally {
    answers = null;
  }
}

/** How to start a `git` in `folder`; null: do not start it. */
export function gitStart(folder: string): GitStart | null {
  const env = baseEnv(folder);
  if (plainConfig(folder)) return { args: FIXED, env };
  let own = answers?.get(folder);
  if (own === undefined) {
    own = foldersOwn(folder, env);
    answers?.set(folder, own);
  }
  return own === null ? null : { args: FIXED, env: withConfig(env, own) };
}
