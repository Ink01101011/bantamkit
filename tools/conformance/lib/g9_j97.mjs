/**
 * J97-1 (#316 G9 prep): the install group's user paths no G9 suite compared one by one, and the
 * divergences a seeded sweep of the hand-written Python against Node found. Each owning suite
 * calls `j97Suite(ctx, '<suite>')` and gets its specs:
 *   - install:     `--install <host>` over a seeded host config, `--install-hooks` /
 *                  `--remove-hooks --yes` over a seeded `~/.claude/settings.json`, and the
 *                  `claude` host against a stub `claude` (as PROCESSES, both CLIs).
 *   - updatecheck: `compareVersions` / `compare_versions` and `updateStatus` / `update_status`
 *                  over odd records (direct calls; Python through `ref/g9_j97_ref.py`).
 *   - mcpreport:   `--mcp-report` over one odd host-log line per bed (as PROCESSES).
 *
 * ISOLATION. Every process runs with an environment built from NOTHING (no variable inherited):
 * HOME / USERPROFILE / XDG_* / APPDATA / CLAUDE_CONFIG_DIR / npm prefix and cache / TMPDIR all
 * under its own scratch home, PATH = a scratch directory of logging stubs (`claude`, `npm`,
 * `npx`, `pip`, `pipx`, `uv`, ...) then `/usr/bin:/bin`, every proxy and package index pointed at
 * the closed port 127.0.0.1:9. No real host configuration, real ~/.bantamkit, installer or
 * network host is reachable from any spec here.
 *
 * One spec is one input on both sides. The observation is {exit, stdout, stderr, files, stub}
 * with the ruled differences masked: the recorded command (each runtime names its own launcher,
 * docs/porting.md), the scratch home, the backup's date. A crash keeps only its error line.
 *   - agree: a differential case, and a literal per side (`g9_j97.pins.json`), so a change
 *     landing on both runtimes is still red.
 *   - unruled (`why` present): the sides differ today. A `ruling: UNRULED DIVERGENCE (J97-1)`
 *     case (required to differ: STALE the day they agree) and a literal per side (red the day
 *     either moves). Not ruled in docs/porting.md and not fixed: the owner rules each one.
 *
 * `BANTAMKIT_J97_RECORD=1` writes the observations as the pins file instead of comparing (and
 * refuses to write if an agree spec differs or an unruled spec agrees).
 */
import { eitherForm } from './recorded.mjs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REF = join(HERE, '..', 'ref', 'g9_j97_ref.py');
const PINS = join(HERE, 'g9_j97.pins.json');
export const UNRULED_J97 = 'UNRULED DIVERGENCE (J97-1): not ruled in docs/porting.md and not fixed; ';
const RECORD = process.env.BANTAMKIT_J97_RECORD === '1';

// ------------------------------------------------------------------------------ the sandbox

const STUB_NAMES = ['npm', 'npx', 'pip', 'pip3', 'pipx', 'uv', 'uvx', 'claude', 'code', 'codex', 'gemini', 'cursor', 'curl', 'wget'];
const STUB = `#!/bin/sh
log="\${STUB_LOG:-/dev/null}"
printf '%s' "$(basename "$0")" >> "$log"; for a in "$@"; do printf ' [%s]' "$a" >> "$log"; done; printf '\\n' >> "$log"
[ -n "$STUB_OUT" ] && printf '%s' "$STUB_OUT"
[ -n "$STUB_ERR" ] && printf '%s' "$STUB_ERR" >&2
exit "\${STUB_EXIT:-0}"
`;
function stubs(root) {
  const dir = join(root, 'stubs');
  mkdirSync(dir, { recursive: true });
  for (const n of STUB_NAMES) {
    writeFileSync(join(dir, n), STUB);
    chmodSync(join(dir, n), 0o755);
  }
  const noexec = join(root, 'stubs-noexec');
  mkdirSync(noexec, { recursive: true });
  writeFileSync(join(noexec, 'claude'), '#!/bin/sh\nexit 0\n');
  chmodSync(join(noexec, 'claude'), 0o644);
  return { dir, noexec };
}
function sandboxEnv(ctx, home, stubDir, extra) {
  const env = {
    PATH: `${stubDir}:/usr/bin:/bin`,
    HOME: home, USERPROFILE: home,
    XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: join(home, '.local/share'), XDG_CACHE_HOME: join(home, '.cache'), XDG_STATE_HOME: join(home, '.local/state'),
    APPDATA: join(home, 'AppData/Roaming'), LOCALAPPDATA: join(home, 'AppData/Local'),
    CLAUDE_CONFIG_DIR: join(home, '.claude'), CODEX_HOME: join(home, '.codex'),
    npm_config_prefix: join(home, '.npm-prefix'), npm_config_cache: join(home, '.npm-cache'), npm_config_userconfig: join(home, '.npmrc'), npm_config_globalconfig: join(home, '.npmrc-global'), npm_config_registry: 'http://127.0.0.1:9/', npm_config_offline: 'true',
    PIP_CONFIG_FILE: '/dev/null', PIP_NO_INDEX: '1', PIP_INDEX_URL: 'http://127.0.0.1:9/simple',
    HTTP_PROXY: 'http://127.0.0.1:9', HTTPS_PROXY: 'http://127.0.0.1:9', http_proxy: 'http://127.0.0.1:9', https_proxy: 'http://127.0.0.1:9', ALL_PROXY: 'http://127.0.0.1:9', NO_PROXY: '',
    PYTHONPATH: join(ctx.repoRoot, 'runtime-py', 'src'), PYTHONDONTWRITEBYTECODE: '1', PYTHONNOUSERSITE: '1',
    TMPDIR: join(home, '.tmp'), LANG: 'en_US.UTF-8',
    STUB_LOG: join(home, '.stub.log'),
    ...extra,
  };
  return env;
}
function runCli(ctx, side, argv, home, stubDir, extra = {}) {
  mkdirSync(join(home, '.tmp'), { recursive: true });
  const [exe, pre] = side === 'py'
    ? [ctx.python, ['-B', '-m', 'bantamkit.mcpserver']]
    : [process.execPath, [join(ctx.runtimeTs, 'dist', 'cli.js')]];
  const r = spawnSync(exe, [...pre, ...argv], { cwd: home, env: sandboxEnv(ctx, home, stubDir, extra), input: '', timeout: 120_000, maxBuffer: 64 << 20 });
  if (r.error) throw new Error(`g9_j97: ${side} ${argv.join(' ')}: ${r.error.message}`);
  return { exit: r.status, signal: r.signal, stdout: r.stdout.toString('utf8'), stderr: r.stderr.toString('utf8') };
}
const sha = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16);
/** Every entry under `home` but the sandbox's own files: type, mode, link target, content hash. */
function snapshot(home, mask) {
  const out = {};
  (function walk(d, rel) {
    for (const n of readdirSync(d).sort()) {
      const r = rel ? `${rel}/${n}` : n;
      if (['.tmp', '.stub.log'].includes(r)) continue;
      const p = join(d, n);
      const st = lstatSync(p);
      const mode = (st.mode & 0o7777).toString(8);
      const placed = configRel(r);
      if (placed === null) { walk(p, r); continue; }
      const key = mask(placed);
      if (st.isSymbolicLink()) out[key] = `link -> ${mask(readlinkSync(p))}`;
      else if (st.isDirectory()) {
        out[key] = `dir ${mode}`;
        try { walk(p, r); } catch { out[key] += ' unreadable'; }
      } else {
        let text;
        try { text = mask(readFileSync(p).toString('latin1')); } catch (e) { text = `UNREADABLE ${e.code}`; }
        out[key] = `file ${mode} ${text.length} ${sha(text)}`;
      }
    }
  })(home, '');
  // In code-point order of the masked names, so `<CONFIG>`'s place does not depend on the platform's
  // spelling of it (J97-X, S6).
  return Object.fromEntries(Object.keys(out).sort().map((k) => [k, out[k]]));
}

// ------------------------------------------------------------------------------ masking

/** Replace the value of every `"bantamkit": {...}` (string-aware) with <ENTRY>: the ruled command. */
function maskEntry(text) {
  let out = '';
  let i = 0;
  for (;;) {
    const k = text.indexOf('"bantamkit"', i);
    if (k < 0) return out + text.slice(i);
    let j = k + 11;
    while (j < text.length && /\s/.test(text[j])) j++;
    if (text[j] !== ':') { out += text.slice(i, k + 11); i = k + 11; continue; }
    j++;
    while (j < text.length && /\s/.test(text[j])) j++;
    if (text[j] !== '{') { out += text.slice(i, j); i = j; continue; }
    let depth = 0;
    let inStr = false;
    let e = j;
    for (; e < text.length; e++) {
      const c = text[e];
      if (inStr) { if (c === '\\') e++; else if (c === '"') inStr = false; continue; }
      if (c === '"') inStr = true;
      else if (c === '{') depth++;
      else if (c === '}') { depth--; if (depth === 0) break; }
    }
    out += `${text.slice(i, j)}<ENTRY>`;
    i = e + 1;
  }
}
let PY_EXE = null;
function masker(ctx, home) {
  // The ruled launcher (docs/porting.md: each runtime records its own interpreter / entry).
  // Both spellings of the Python launcher: the venv's own interpreter, which `this_command` names
  // since J97-L, and the base one it resolved to before (the masks keep the pins the same across).
  PY_EXE ??= spawnSync(ctx.python, ['-c', 'import os,sys;print(os.path.abspath(sys.executable));print(os.path.realpath(sys.executable));print(sys.prefix != sys.base_prefix)'], { encoding: 'utf8' }).stdout.trim().split(/\r?\n/);
  // The longer path first: outside a virtual environment one begins with the other (`python3.12`).
  const [pyExe, pyReal] = PY_EXE.slice(0, 2).sort((a, b) => b.length - a.length);
  const cliJs = join(ctx.runtimeTs, 'dist', 'cli.js');
  const pairs = [
    [join(home, CONFIG_ROOT), '<H>/<CONFIG>'], [home, '<H>'], [`${pyExe} -P -m bantamkit.mcpserver`, '<CMD>'], [`${pyReal} -P -m bantamkit.mcpserver`, '<CMD>'], [`${process.execPath} ${cliJs}`, '<CMD>'],
    [JSON.stringify(pyExe).slice(1, -1), '<EXE>'], [JSON.stringify(pyReal).slice(1, -1), '<EXE>'], [JSON.stringify(process.execPath).slice(1, -1), '<EXE>'],
    ['["-P", "-m", "bantamkit.mcpserver"]', '<ARGS>'], [`[${JSON.stringify(cliJs)}]`, '<ARGS>'], ['[<EXE>] [-P] [-m] [bantamkit.mcpserver]', '[<EXE>] <ARGS>'], [`[<EXE>] [${cliJs}]`, '[<EXE>] <ARGS>'],
    [pyExe, '<EXE>'], [pyReal, '<EXE>'], [process.execPath, '<EXE>'],
  ];
  return (s) => {
    let t = eitherForm(s);
    for (const [a, b] of pairs) t = t.split(a).join(b);
    return maskEntry(t.replace(/\d{4}-\d{2}-\d{2}/g, '<DATE>'));
  };
}
/** A crash keeps only its error line: a traceback's last line, or the Node error's first. */
function crashLine(stderr) {
  if (stderr.includes('Traceback (most recent call last)')) return `TRACEBACK ${stderr.trim().split('\n').slice(-1)[0]}`;
  if (/\nNode\.js v\d/.test(stderr)) {
    const m = stderr.match(/^(\w*Error)(:.*)?$/m) || stderr.match(/^\s*code: '(\w+)'/m);
    return `NODE-CRASH ${m ? m[0].trim() : '?'}`;
  }
  return stderr;
}

// ------------------------------------------------------------------------------ install specs

// J97-X (S6): where `--install copilot` / `claude-desktop` write is per platform (`host_config_path`,
// `configPath`: `Library/Application Support` on macOS, `.config` on Linux, `%APPDATA%` on Windows,
// which the sandbox points at `<home>/AppData/Roaming`). The seeds go there, and the masks spell
// that directory `<CONFIG>` (its ancestors, `Library` and `AppData`, are left out of a snapshot), so
// one pin holds on every platform.
const CONFIG_ROOT = { darwin: 'Library/Application Support', win32: 'AppData/Roaming' }[process.platform] ?? '.config';
const FILE_PATHS = {
  cursor: '.cursor/mcp.json',
  copilot: `${CONFIG_ROOT}/Code/User/mcp.json`,
  'claude-desktop': `${CONFIG_ROOT}/Claude/claude_desktop_config.json`,
};
/** A path relative to a sandbox HOME, its platform's config directory spelled `<CONFIG>`; `null`
 * for an ancestor of that directory (`Library`, `AppData`), which no other platform has. */
function configRel(rel) {
  if (rel === CONFIG_ROOT || rel.startsWith(`${CONFIG_ROOT}/`)) return `<CONFIG>${rel.slice(CONFIG_ROOT.length)}`;
  if (CONFIG_ROOT.startsWith(`${rel}/`)) return null;
  return rel;
}
const SETTINGS = '.claude/settings.json';

const W = {
  keyNull: 'a `null` under the server key: Python takes it for absent and installs (backup taken), Node refuses ("has a \'mcpServers\' that is not an object"). Recommend: refuse (Node), as `"hooks": null` already does on both.',
  nonUtf8: 'a config that is not UTF-8: Python dies with an uncaught UnicodeDecodeError traceback and writes nothing; Node decodes with U+FFFD, rewrites the file with the replacement characters (the original bytes survive only in the backup) and exits 0. Recommend: refuse in one sentence on both ("is not UTF-8, so this refuses to touch it").',
  utf16: 'a UTF-16 config with its BOM: Python dies with an uncaught UnicodeDecodeError traceback; Node refuses "is not valid JSON". Recommend: one refusal sentence on both (the non-UTF-8 one).',
  bomOnly: 'a file holding only a UTF-8 BOM: Python refuses "Unexpected UTF-8 BOM"; Node\'s `trim()` strips U+FEFF, takes the file for empty and overwrites it (backup taken). Recommend: Python (refuse), as a BOM before `{` is refused on both.',
  stripOnly: 'a file holding only U+001C / U+0085: Python\'s `strip()` takes it for empty and overwrites it (backup taken); Node\'s `trim()` keeps it and refuses "not valid JSON". Recommend: Node (refuse): only JSON whitespace should count as empty.',
  crLines: 'invalid JSON with bare CR line ends: Python\'s `read_text` turns CR into LF first, so the refusal names (line 3, column 1); Node parses the raw text and names (line 1, column 19). Recommend: Node (read the bytes, newline="")—the column then points into the real file.',
  u2028: 'a string value holding U+2028/U+2029 followed by spaces, in a file indented by 4 spaces or tabs: Node\'s re-indent (`/^((?: {2})+)/gm` over text where U+2028 is already literal) rewrites the spaces INSIDE THE STRING (a foreign value changed); Python keeps the value. Recommend: Python (no `m`-flag `^` after U+2028/2029).',
  osSentence: 'an OS error while reading, backing up or writing the config: both refuse with the same prefix, then the text is each standard library\'s own (CPython `[Errno 13] Permission denied: \'<p>\'` vs libuv `EACCES: permission denied, open \'<p>\'`). No docs/porting.md row covers hostinstall. Recommend: rule it like the hooks `nativeError` row, or have the generated code speak CPython\'s text through pyfs (`pyOSErrorText`), as G2-G8 do.',
  parentUnreadable: 'a config directory that cannot be listed (mode 000): both crash uncaught, Python with PermissionError from `stdlib312.path_exists` (3.12 re-raises EACCES), Node with EACCES from `lstat` of the temp file. Recommend: one refusal sentence on both ("cannot read <path>: ...").',
  claudeNoexec: 'a `claude` on PATH that is not executable: Python (`shutil.which` skips it) says "the `claude` command is not on PATH"; Node (spawn EACCES) says "could not run claude: spawnSync claude EACCES". Recommend: Python\'s sentence (it names the fix).',
  hookNull: '`--install-hooks` over an event list holding `null`: Python drops the `null` entry from the user\'s list when it rewrites it (a foreign entry lost); Node keeps it. Recommend: Node (keep every foreign entry, as the numbers and strings in the same list are kept on both).',
  crashDeep: 'a config nested 5,000 or 100,000 levels: both crash uncaught (Python RecursionError in `_non_finite_in` or `json`, Node RangeError in pyjson\'s scanner); the error lines differ. Recommend: one refusal sentence on both ("is nested too deeply").',
  crashParentFile: 'the config\'s parent directory is a regular file: both crash uncaught on mkdir (Python FileExistsError, Node EEXIST). Recommend: one refusal sentence on both ("cannot write <path>: ...").',
};
// RULED 2026-12-10 (the owner; landed by J97-L): D1, D5, D7 and D9 as Node, D4 and D8 as Python,
// D10 Python's sentence, D2 / D3 one "is not UTF-8" refusal, D12 one "nested too deeply" refusal;
// those beds now agree. D11 and D13 are one "cannot read" / "cannot write" refusal, whose OS text
// is D14's. D14 (each runtime's own OS text) was ruled different, as the hooks `nativeError` row;
// the 2026-12-11 definition superseded that ruling and J103-A2 moved Node to CPython's
// `str(OSError)` (`pyOSErrorMessage`), so those beds agree too (`RULED_D14` is gone).
const LANDED = new Set([W.keyNull, W.nonUtf8, W.utf16, W.bomOnly, W.stripOnly, W.crLines, W.u2028, W.claudeNoexec, W.hookNull, W.crashDeep, W.osSentence, W.parentUnreadable, W.crashParentFile]);
const classify = (why) => (!why || LANDED.has(why) ? {} : { why });
const SEEDS = [
  ['absent', null],
  ['dir-only', { dir: true }],
  ['empty', ''],
  ['empty-object', '{}'],
  ['other-servers', '{\n  "zzz": 1,\n  "mcpServers": {\n    "other": {"command": "x", "args": ["a"]}\n  },\n  "servers": {"vs": {"type": "stdio", "command": "y"}},\n  "9": "k"\n}\n'],
  ['jsonc-comments', '{\n  // a comment\n  "mcpServers": {\n    /* block */ "other": {"command": "x"},\n  },\n  "servers": {"vs": {"command": "y"},},\n}\n'],
  ['corrupt', '{"mcpServers": {'],
  ['top-array', '[]'],
  ['top-null', 'null'],
  ['key-array', '{"mcpServers": [], "servers": []}'],
  ['key-string', '{"mcpServers": "x", "servers": "x"}'],
  ['key-null', '{"mcpServers": null, "servers": null}', W.keyNull],
  ['bom', '\ufeff{"mcpServers": {"other": {"command": "x"}}}\n'],
  ['bom-only', '\ufeff', W.bomOnly],
  ['fs-only', '\x1c', W.stripOnly],
  ['nel-only', '\u0085', W.stripOnly],
  ['dup-keys', '{"mcpServers": {"a": {"command": "1"}}, "servers": {"a": {"command": "1"}}, "mcpServers": {"b": {"command": "2"}}, "servers": {"b": {"command": "2"}}}\n'],
  ['dup-entry', '{"mcpServers": {"bantamkit": {"command": "old"}, "bantamkit": {"command": "older"}}, "servers": {"bantamkit": {"command": "old"}, "bantamkit": {"command": "older"}}}\n'],
  ['lone-surrogate-escaped', '{"mcpServers": {"o": {"command": "a\\ud800b", "env": {"K": "\\udfff"}}}, "servers": {"o": {"command": "\\ud83d"}}}\n'],
  ['non-ascii-raw', '{"mcpServers": {"ไทย": {"command": "é 🎉"}}, "servers": {"ไทย": {"command": "é 🎉"}}}\n'],
  ['non-utf8', Buffer.from('{"mcpServers": {"o": {"command": "caf\xe9"}}}\n', 'latin1'), W.nonUtf8],
  ['utf16le-bom', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('{"mcpServers": {}}', 'utf16le')]), W.utf16],
  ['crlf', '{\r\n  "mcpServers": {\r\n    "o": {"command": "x"}\r\n  }\r\n}\r\n'],
  ['cr-only-invalid', '{\r"mcpServers": {\r,}\r}', W.crLines],
  ['tabs', '{\n\t"mcpServers": {\n\t\t"o": {\n\t\t\t"command": "x"\n\t\t}\n\t}\n}\n'],
  ['no-trailing-newline', '{"mcpServers": {"o": {"command": "x"}}}'],
  ['trailing-garbage', '{"mcpServers": {}} x'],
  ['big-numbers', '{"n": 12345678901234567890123, "f": 1.10, "neg0": -0, "small": 5e-324, "mcpServers": {}}\n'],
  ['non-finite', '{"n": NaN, "i": Infinity, "e": 1E400, "mcpServers": {}}\n'],
  ['proto', '{"__proto__": {"polluted": 1}, "mcpServers": {"__proto__": {"command": "p"}, "constructor": {"command": "c"}}, "servers": {"__proto__": {"command": "p"}}}\n'],
  ['deep-nest', `{"x": ${'['.repeat(5000)}${']'.repeat(5000)}, "mcpServers": {}}`, W.crashDeep],
  ['existing-same', 'SAME'],
  ['existing-different', '{"mcpServers": {"bantamkit": {"command": "/old/bin", "args": []}}, "servers": {"bantamkit": {"command": "/old/bin", "args": []}}}\n'],
  ['existing-different --force', '{"mcpServers": {"bantamkit": {"command": "/old/bin", "args": []}}, "servers": {"bantamkit": {"command": "/old/bin", "args": []}}}\n', null, ['--force']],
  ['existing-not-object', '{"mcpServers": {"bantamkit": "x"}, "servers": {"bantamkit": "x"}}\n'],
  ['read-only-file', { text: '{"mcpServers": {}}\n', mode: 0o444 }],
  ['read-only-dir', { text: '{"mcpServers": {}}\n', dirMode: 0o555 }, W.osSentence],
  ['unreadable-file', { text: '{"mcpServers": {}}\n', mode: 0o000 }, W.osSentence],
  ['parent-unreadable', { text: '{"mcpServers": {}}\n', dirMode: 0o000 }, W.parentUnreadable],
  ['symlinked-file', { link: true, text: '{"mcpServers": {"o": {"command": "x"}}}\n' }],
  ['dangling-symlink', { dangling: true }],
  ['symlink-loop', { loop: true }],
  ['symlinked-dir', { linkDir: true, text: '{"mcpServers": {}}\n' }],
  ['path-is-dir', { isDir: true }, W.osSentence],
  ['parent-is-file', { parentFile: true }, W.crashParentFile],
  ['u2028-raw', '{"mcpServers": {"o": {"command": "a\u2028b"}}}\n'],
  ['u2028-spaces-4indent', '{\n    "mcpServers": {\n        "o": {"command": "a\\u2028    b\\u2029  c"}\n    }\n}\n', W.u2028],
  ['u2028-spaces-tabs', '{\n\t"mcpServers": {\n\t\t"o": {"command": "a\\u2028  b"}\n\t}\n}\n', W.u2028],
  ['nul-and-escapes', '{"mcpServers": {"o": {"command": "a\u0000b \\/ \\u00e9"}}}\n'],
];
// copilot and claude-desktop share cursor's writer; the key and path differ, so a subset each.
const SUBSET = new Set(['absent', 'other-servers', 'jsonc-comments', 'key-null', 'non-utf8', 'bom-only', 'existing-same', 'existing-different', 'read-only-file', 'symlinked-file', 'u2028-spaces-4indent', 'non-ascii-raw']);
const HOOK_SEEDS = [
  ['absent', null],
  ['empty', ''],
  ['other-hooks', '{\n  "model": "x",\n  "hooks": {\n    "PreToolUse": [\n      {"matcher": "Bash", "hooks": [{"type": "command", "command": "/usr/local/bin/guard"}]}\n    ],\n    "Stop": []\n  },\n  "permissions": {"allow": ["Read"]}\n}\n'],
  ['corrupt', '{"hooks": '],
  ['hooks-array', '{"hooks": []}'],
  ['hooks-null', '{"hooks": null}'],
  ['event-not-list', '{"hooks": {"PreToolUse": {}}}'],
  ['block-not-object', '{"hooks": {"PreToolUse": [1, "x", null]}}', { install: W.hookNull }],
  ['inner-hooks-not-list', '{"hooks": {"PreToolUse": [{"matcher": "x", "hooks": "y"}]}}'],
  ['lone-surrogate-escaped', '{"model": "\\ud800", "hooks": {}}\n'],
  ['non-utf8', Buffer.from('{"model": "caf\xe9"}\n', 'latin1'), { install: W.nonUtf8, remove: W.nonUtf8 }],
  ['bom', '\ufeff{"hooks": {}}\n'],
  ['dup-keys', '{"hooks": {"Stop": []}, "hooks": {"PreCompact": []}}\n'],
  ['crlf', '{\r\n  "hooks": {}\r\n}\r\n'],
  ['read-only-file', { text: '{"hooks": {}}\n', mode: 0o444 }],
  ['read-only-dir', { text: '{"hooks": {}}\n', dirMode: 0o555 }, { install: W.osSentence }],
  ['symlinked-file', { link: true, text: '{"hooks": {}}\n' }],
  ['dangling-symlink', { dangling: true }],
  ['path-is-dir', { isDir: true }, { install: W.osSentence, remove: W.osSentence }],
  ['proto', '{"__proto__": {"x": 1}, "hooks": {"__proto__": []}}\n'],
  ['existing-same', 'SAME'],
];

function seed(home, rel, s) {
  if (s === null || s === 'SAME') return;
  const p = join(home, rel);
  mkdirSync(dirname(p), { recursive: true });
  if (typeof s === 'string' || Buffer.isBuffer(s)) return writeFileSync(p, s);
  if (s.dir) return;
  if (s.isDir) return mkdirSync(p, { recursive: true });
  if (s.parentFile) { rmSync(dirname(p), { recursive: true, force: true }); return writeFileSync(dirname(p), 'file'); }
  if (s.loop) return symlinkSync(p, p);
  if (s.dangling) return symlinkSync(join(home, 'nowhere', 'cfg.json'), p);
  if (s.link) {
    mkdirSync(join(home, 'real'), { recursive: true });
    writeFileSync(join(home, 'real', 'cfg.json'), s.text);
    return symlinkSync(join(home, 'real', 'cfg.json'), p);
  }
  if (s.linkDir) {
    rmSync(dirname(p), { recursive: true, force: true });
    mkdirSync(join(home, 'realdir'), { recursive: true });
    writeFileSync(join(home, 'realdir', p.split('/').pop()), s.text);
    return symlinkSync(join(home, 'realdir'), dirname(p));
  }
  writeFileSync(p, s.text);
  if (s.mode !== undefined) chmodSync(p, s.mode);
  if (s.dirMode !== undefined) chmodSync(dirname(p), s.dirMode);
}

function installSpecs() {
  const specs = [];
  for (const host of Object.keys(FILE_PATHS)) {
    for (const [name, s, why, more] of SEEDS) {
      if (host !== 'cursor' && !SUBSET.has(name)) continue;
      specs.push({ name: `--install ${host}/${name}`, rel: FILE_PATHS[host], seed: s, argv: ['--install', host, ...(more || [])], ...classify(why) });
    }
  }
  specs.push({ name: '--install claude/stub answers 0', seed: null, argv: ['--install', 'claude'] });
  specs.push({ name: '--install claude/stub exits 1 with stderr', seed: null, argv: ['--install', 'claude'], extra: { STUB_EXIT: '1', STUB_ERR: 'boom\n' } });
  specs.push({ name: '--install claude/stub exits 3, stdout only', seed: null, argv: ['--install', 'claude'], extra: { STUB_EXIT: '3', STUB_OUT: 'out only\n' } });
  specs.push({ name: '--install claude/stub exits 1, stderr not UTF-8', seed: null, argv: ['--install', 'claude'], extra: { STUB_EXIT: '1', STUB_ERR: 'caf\xe9\n' } });
  specs.push({ name: '--install claude/not on PATH', seed: null, argv: ['--install', 'claude'], path: 'none' });
  specs.push({ name: '--install claude/on PATH but not executable', seed: null, argv: ['--install', 'claude'], path: 'noexec', ...classify(W.claudeNoexec) });
  for (const [name, s, why] of HOOK_SEEDS) {
    specs.push({ name: `--install-hooks/${name}`, rel: SETTINGS, seed: s, argv: ['--install-hooks', '--yes'], ...classify(why?.install) });
    specs.push({ name: `--remove-hooks/${name}`, rel: SETTINGS, seed: s, argv: ['--remove-hooks', '--yes'], ...classify(why?.remove) });
  }
  specs.push({ name: '--install-hooks/no --yes and no terminal', rel: SETTINGS, seed: HOOK_SEEDS[2][1], argv: ['--install-hooks'] });
  specs.push({ name: '--remove-hooks/after --install-hooks', rel: SETTINGS, seed: null, prime: ['--install-hooks', '--yes'], argv: ['--remove-hooks', '--yes'] });
  return specs;
}

function observeCli(ctx, root, st, spec, idx) {
  const res = {};
  for (const side of ['py', 'node']) {
    const home = join(root, String(idx), side);
    if (existsSync(home)) spawnSync('/bin/chmod', ['-R', 'u+rwX', home]);
    rmSync(home, { recursive: true, force: true });
    mkdirSync(home, { recursive: true });
    const stubDir = spec.path === 'none' ? '/nonexistent-j97' : spec.path === 'noexec' ? st.noexec : st.dir;
    if (spec.prime) runCli(ctx, side, spec.prime, home, stubDir);
    if (spec.seed === 'SAME') runCli(ctx, side, spec.argv, home, stubDir);
    else if (spec.bed) spec.bed(home);
    else seed(home, spec.rel ?? '', spec.seed);
    const r = runCli(ctx, side, spec.argv, home, stubDir, { ...(spec.extra || {}), ...(spec.env ? spec.env(home) : {}) });
    const mask = masker(ctx, home);
    let stub = '';
    try { stub = readFileSync(join(home, '.stub.log'), 'utf8'); } catch { /* none */ }
    res[side] = {
      exit: r.exit,
      signal: r.signal,
      stdout: mask(r.stdout),
      stderr: mask(crashLine(r.stderr)),
      files: spec.noFiles ? null : snapshot(home, mask),
      stub: mask(stub),
    };
    spawnSync('/bin/chmod', ['-R', 'u+rwX', home]);
  }
  return res;
}

// Direct calls of `install` (J97-L): the refusal sentences the owner ruled on 2026-12-10 that only a
// caller of the function reaches (the unknown host's quoting, D15's trimmed line, the TypeError).
// F8 (J103-A2): a command that is not a string or args that are not a list is one `TypeError`
// sentence on both (`ARGS_REFUSAL`; `RULED_ARGS` held each runtime's own until then), raised after
// the host check and before anything is read or run. A tuple is Python's alone (refused there too;
// `--suite install` has no way to send one, the J103-A2 sweep does).
const INSTALL_CALLS = [
  ['cursor', null, null],
  ['cursor', '/x', null],
  ['cursor', null, []],
  ['cursor', '/x', 'ab'],
  ['cursor', '/x', { a: 1 }],
  ['claude', '/x', null],
  ['nope', null, null],
  ["it's", '/x', []],
  ['a\u0000b', '/x', []],
  ['Cursor', '/x', []],
  ['cursor', '/x', ['a\u001c']],
  ['cursor', '/y', ['a\u0085']],
  ['cursor', '/z', ['a\ufeff']],
  ['cursor', '/w\u001f', []],
];
function installDirectSpecs() {
  return [
    ...INSTALL_CALLS.map(([host, command, args]) => ({
      name: `install(${JSON.stringify(host)}, ${JSON.stringify(command)}, ${JSON.stringify(args)})`,
      fn: 'install', args: [host, command, args], writes: host === 'cursor' && typeof command === 'string' && Array.isArray(args),
    })),
    // J97-X: `this_command` from a virtual environment (J97-L, CHANGELOG 109) names the
    // interpreter it runs under (outside one, that interpreter with its links resolved), as Node's `thisCommand` names `process.execPath`: each side's
    // answer is classified against its own interpreter and entry, so the base interpreter the
    // Python package named before 1.0.0 reads `the base interpreter` and fails the case.
    { name: 'this_command() from the harness interpreter', fn: 'this_command', args: [] },
  ];
}
function classifyCommand(ctx, side, answer) {
  if (!answer.ok) return answer;
  const [command, args] = side === 'py' ? answer.ok : [answer.ok.command, answer.ok.args];
  const [pyExe, pyReal, inVenv] = PY_EXE;
  const own = side === 'py' ? (inVenv === 'True' ? pyExe : pyReal) : process.execPath;
  const entry = side === 'py' ? '["-P", "-m", "bantamkit.mcpserver"]' : JSON.stringify([join(ctx.runtimeTs, 'dist', 'cli.js')]);
  const which = command === own ? 'the interpreter it runs under' : side === 'py' && command === pyReal ? 'the base interpreter' : `another: ${command}`;
  return { ok: [which, eitherForm(JSON.stringify(args).split('","').join('", "')) === entry ? 'its own entry' : `other args: ${JSON.stringify(args)}`] };
}
async function observeInstallDirect(ctx, specs, root) {
  PY_EXE ??= spawnSync(ctx.python, ['-c', 'import os,sys;print(os.path.abspath(sys.executable));print(os.path.realpath(sys.executable));print(sys.prefix != sys.base_prefix)'], { encoding: 'utf8' }).stdout.trim().split(/\r?\n/);
  const homes = { py: join(root, 'direct', 'py'), node: join(root, 'direct', 'node') };
  for (const h of Object.values(homes)) mkdirSync(h, { recursive: true });
  const answer = ctx.runPython(REF, { calls: specs.map((s) => ({ fn: s.fn, args: s.args })) }, { HOME: homes.py, USERPROFILE: homes.py });
  const hi = await import(pathToFileURL(join(ctx.runtimeTs, 'dist', 'hostinstall.js')).href);
  const saved = [process.env.HOME, process.env.USERPROFILE];
  process.env.HOME = homes.node;
  process.env.USERPROFILE = homes.node;
  const mask = (side, v) => JSON.parse(JSON.stringify(v).split(homes[side]).join('<H>').replace(/\d{4}-\d{2}-\d{2}/g, '<DATE>'));
  try {
    return specs.map((s, i) => {
      let node;
      try {
        node = { ok: s.fn === 'this_command' ? hi.thisCommand() : hi.install(...s.args, true) };
      } catch (e) {
        node = { threw: e.constructor.name, message: e.message };
      }
      if (s.fn === 'this_command') return { py: classifyCommand(ctx, 'py', answer.results[i]), node: classifyCommand(ctx, 'node', node) };
      return { py: mask('py', answer.results[i]), node: mask('node', node) };
    });
  } finally {
    [process.env.HOME, process.env.USERPROFILE] = saved;
  }
}

// ------------------------------------------------------------------------------ mcpreport specs

// RULED 2026-12-10 (the owner; landed by J97-L): M1, M2 and M3 as Node, M4 as Python. The beds
// below now agree; what each one was, kept for the record:
const MW = {
  digits: 'a host-log line whose duration or timestamp is spelled in non-ASCII digits (Arabic-Indic, fullwidth): Python\'s `\\d` matches them (the call counts as completed / failed, the stamp parses), JS `\\d` is ASCII-only (the call counts as incomplete, the line as a lifecycle or unclassified record). Recommend: Node (ASCII `[0-9]`): the host writes ASCII.',
  deep: 'a host-log line nested 100,000 levels: Python dies with an uncaught RecursionError traceback (exit 1, no report); Node counts the line and reports. Recommend: Node (an unparsable line is counted, never fatal).',
  // J97-3 (#316 G9): two more, found by J97-3's sweep and held by `mcpreportseams.ts` seams.
  lineSep: 'J97-3, M3: a failure message with U+2028 or CR after its colon and a second `\' failed after Ns:` beyond it: Python\'s `.` crosses U+2028 and CR, so the greedy tool capture runs to the second one and is no tool name (the record is `other`, the call incomplete); JS `.` stops at both, so the capture is the tool and the call failed. Recommend: Node (the tool ends at the first quote the host wrote).',
  bigDuration: 'J97-3, M4: matched pairs whose host durations are above 2^53 ms: Python prints the integers the host wrote (`max=18014398509481985`); Node reads them as doubles and prints `max=18014398509481984`. Recommend: either; the host has never written a duration near 2^53.',
};
const BASE_MS = Date.UTC(2026, 7, 24, 9, 0, 0, 0);
const at = (o) => new Date(BASE_MS + o).toISOString();
const SA = 'aaaaaaaa-0000-4000-8000-000000000001';
const hline = (r) => `${JSON.stringify({ ...r, cwd: '/Users/x/proj' })}\n`;
const dbg = (m, o, s = SA, ts = at(o)) => hline({ debug: m, timestamp: ts, sessionId: s });
const ok = (tool, start, ms, msText = String(ms)) => dbg(`Calling MCP tool: ${tool}`, start) + dbg(`Tool '${tool}' completed successfully in ${msText}ms`, start + ms);
const done5 = dbg("Tool 'memory_save' completed successfully in 5ms", 5);
const MCPR_BEDS = [
  ['duration in Arabic-Indic digits', ok('memory_save', 0, 51, '٥١')],
  ['failure seconds in fullwidth digits', dbg('Calling MCP tool: memory_save', 0) + dbg("Tool 'memory_save' failed after ２s: boom", 2000)],
  ['timestamp in Arabic-Indic digits', dbg('Calling MCP tool: memory_save', 0, SA, '٢٠٢٦-08-24T09:00:00.000Z') + done5],
  ['a 10^21 ms duration', ok('memory_save', 0, 5, '1000000000000000000000')],
  ['a 2^53+1 ms duration', ok('memory_save', 0, 5, '9007199254740993')],
  ['a tool name holding U+2028', ok('memory\u2028save', 0, 5)],
  ['a tool name holding CR', ok('memory\rsave', 0, 5)],
  ['an astral tool name', ok('memory_😀', 0, 5)],
  ['a Thai session id', dbg('Calling MCP tool: memory_save', 0, 'ไทย') + dbg("Tool 'memory_save' completed successfully in 5ms", 5, 'ไทย')],
  ['a leap-second stamp', dbg('Calling MCP tool: memory_save', 0, SA, '2026-06-30T23:59:60.000Z') + done5],
  ['a February 30 stamp', dbg('Calling MCP tool: memory_save', 0, SA, '2026-02-30T00:00:00.000Z') + done5],
  ['a year-0000 stamp', dbg('Calling MCP tool: memory_save', 0, SA, '0000-01-01T00:00:00.000Z') + done5],
  ['a NaN inside a line', `{"debug": "Calling MCP tool: memory_save", "timestamp": "2026-08-24T09:00:00.000Z", "sessionId": "${SA}", "x": NaN}\n${done5}`],
  ['a BOM before the first line', `\ufeff${ok('memory_save', 0, 5)}`],
  ['a line that is not UTF-8', Buffer.concat([Buffer.from('{"debug": "Calling MCP tool: memory_save\xff", "timestamp": "2026-08-24T09:00:00.000Z"}\n', 'latin1'), Buffer.from(ok('memory_save', 10, 5))])],
  ['CRLF line ends', ok('memory_save', 0, 5).replace(/\n/g, '\r\n')],
  ['a lone surrogate in a message', dbg('Calling MCP tool: memory_save\ud800', 0) + ok('memory_save', 10, 5)],
  ['a line nested 100,000 levels', `{"x": ${'['.repeat(100000)}${']'.repeat(100000)}}\n${ok('memory_save', 0, 5)}`],
  ['a message ending in a newline', dbg('Calling MCP tool: memory_save', 0) + dbg("Tool 'memory_save' completed successfully in 5ms\n", 5)],
  ['a failure message holding U+2028 after its colon', dbg('Calling MCP tool: memory_save', 0) + dbg("Tool 'memory_save' failed after 1s:\u2028' failed after 2s:", 1000)],
  ['a failure message holding CR after its colon', dbg('Calling MCP tool: memory_save', 0) + dbg("Tool 'memory_save' failed after 0s:\r' failed after 2s: x", 1000)],
  ['matched durations above 2^53 ms', ['9007199254740993', '9007199254740992', '18014398509481985'].map((ms, i) => ok('memory_save', i * 2000, 1, ms)).join(''), undefined,
    [0, 1, 2].map((i) => `${JSON.stringify({ v: 1, ts: at(i * 2000), tool: 'memory_save', outcome: 'saved', detail: {} })}\n`).join('')],
  // J97-X (S3): M2 reaches the event log too. `parse_event_line` reads through the same
  // `loadsOrNull`, so an event-log line nested past the parser is one unreadable record on both
  // runtimes and the report is printed (Python died with a `RecursionError` traceback before G9).
  ['an event-log line nested 100,000 levels', ok('memory_save', 0, 5), undefined,
    `{"v": 1, "ts": "${at(0)}", "x": ${'['.repeat(100000)}${']'.repeat(100000)}}\n${JSON.stringify({ v: 1, ts: at(0), tool: 'memory_save', outcome: 'saved', detail: {} })}\n`],
];
function mcpreportSpecs() {
  return MCPR_BEDS.map(([name, text, why, events]) => ({
    name: `--mcp-report/${name}`,
    bed: (home) => {
      const p = join(home, 'hostlogs', '-Users-x-proj', 'mcp-logs-bantamkit', '2026-08-24T09-00-00-000Z.jsonl');
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, text);
      if (events !== undefined) writeFileSync(join(home, 'events.jsonl'), events);
    },
    argv: null,
    env: (home) => ({ BANTAMKIT_HOST_LOG_ROOT: join(home, 'hostlogs'), BANTAMKIT_EVENT_LOG: events === undefined ? 'off' : join(home, 'events.jsonl') }),
    noFiles: true,
    why,
  }));
}

// J97-X: the float window (ruled as Node 2026-12-10, CHANGELOG 100) as a case: `build_report`'s
// `window-ms:` line for a window of each number, given to Python as `float(text)` and to Node as
// `Number(text)`.
const WINDOWS = ['250', '2.5', '1e21', '-0', 'NaN', 'Infinity'];
// J97-X: P1 (ruled as Python 2026-12-10, CHANGELOG 34 (npm)) as a case: whether two `(session,
// tool)` / `(tool, outcome)` pairs get one key. The command line cannot reach it (a host-log tool
// and session are `[a-z0-9_]` / id tokens, so neither holds a NUL), so the seam is asked directly:
// Python's `mr_pair_key`, Node's `pairKey`.
const PAIRS = [[['a\u0000b', 'c'], ['a', 'b\u0000c']], [['a', 'b'], ['a', 'b']], [['', 'a\u0000'], ['\u0000a', '']], [['ab', ''], ['a', 'b']]];
function mcprDirectSpecs() {
  return [
    ...WINDOWS.map((w) => ({ name: `build_report window ${w}`, fn: 'window', args: [w] })),
    ...PAIRS.map(([x, y]) => ({ name: `pairKey${JSON.stringify(x)} is pairKey${JSON.stringify(y)}`.replace(/\\u0000/g, '\\0'), fn: 'pair_key', args: [x, y] })),
  ];
}
async function observeMcprDirect(ctx, specs, root) {
  const logs = join(root, 'direct-hostlogs');
  mkdirSync(logs, { recursive: true });
  const answer = ctx.runPython(REF, { calls: specs.map((s) => ({ fn: s.fn, args: [...s.args, logs] })) }, { HOME: root, USERPROFILE: root });
  const mr = await import(pathToFileURL(join(ctx.runtimeTs, 'dist', 'mcpreport.js')).href);
  const seams = await import(pathToFileURL(join(ctx.runtimeTs, 'dist', 'mcpreportseams.js')).href);
  return specs.map((s, i) => {
    let node;
    if (s.fn === 'pair_key') return { py: answer.results[i], node: { ok: seams.pairKey(...s.args[0]) === seams.pairKey(...s.args[1]) } };
    try {
      const out = mr.buildReport({ BANTAMKIT_HOST_LOG_ROOT: logs }, null, { windowMs: Number(s.args[0]), platform: 'darwin' });
      node = { ok: out.split('\n').filter((l) => l.startsWith('window-ms:')) };
    } catch (e) {
      node = { threw: e.constructor.name };
    }
    return { py: answer.results[i], node };
  });
}

// ------------------------------------------------------------------------------ direct calls

// RULED 2026-12-10 (the owner; landed by J97-L): V1 and V4 as Python, V2 and V3 as Node, U1 and U2
// as Node, U3 as Python, U4 neither raises (a record nested past the limit is unreadable on both).
// The specs below now agree; what each one was, kept for the record:
const UW = {
  nonFinite: 'a record holding NaN / Infinity anywhere: Python\'s `json` reads it and answers from the record; Node\'s `JSON.parse` refuses, so the record is `unreadable`. Recommend: Node (unreadable): the writers never write either.',
  stripChars: 'a `latest` padded with U+001C or U+0085: Python\'s `strip()` removes them and answers; Node\'s `trim()` keeps them, the version check fails, `unreadable`. Recommend: Node (only the whitespace both agree on).',
  feff: 'a `latest` or `checked_at` led by U+FEFF: Node\'s `trim()` removes it and answers; Python\'s `strip()` keeps it, `unreadable`. Recommend: Python (`unreadable`).',
  deep: 'a record nested 200,000 levels: Python\'s `update_status` RAISES RecursionError (reaching `bantamkit_status`); Node answers from the record. Recommend: neither raises: `unreadable` on both, or Node\'s answer.',
  bigInt: 'version parts past 2^53 (`99999999999999999999` vs `100000000000000000000`): Python compares exact integers (-1), Node\'s `Number` rounds both to 1e20 (0). Recommend: Python (BigInt or digit-string compare).',
  superscript: 'a part `str.isdigit()` accepts and `int()` refuses (`²`): Python RAISES ValueError, Node sorts it as a string. Recommend: Node (ASCII digits only), as npminstall.ts already documents.',
  unicodeDigit: 'a part in non-ASCII decimal digits (`٣`, `𝟗`): Python reads it as a number, Node as a string. Recommend: Node (ASCII digits only).',
  utf16Order: 'string parts compared across the BMP/astral boundary (`\\uffff` vs `😀`): Python orders by code point, Node by UTF-16 unit. Recommend: Python (code points), the rule every other bantamkit sort follows (`cmpCodepoint`).',
};
const CMP = [
  ['0.9.0', '0.10.0'], ['0.30', '0.30.0'], ['0.31.0', '0.31.0rc1'], ['0.31.0-rc.1', '0.31.0'], ['1.0.0+build', '1.0.0'], ['01.0', '1.0'],
  ['1.a', '1.B'], ['1..0', '1.0'], ['', ''], ['', '0'], ['1.0a', '1.0b'], ['v1.0', '1.0'], [' 1.0', '1.0'], ['1.0\n', '1.0'], ['1.-1', '1.0'], ['1.1e3', '1.1000'], ['1.0x10', '1.16'], ['1.Ⅻ', '1.12'],
  ['99999999999999999999', '100000000000000000000'], ['9007199254740993', '9007199254740992'],
  ['1.²', '1.2'], ['1.٣', '1.3'], ['1.𝟗', '1.9'], ['1.\uffff', '1.😀'],
];
const rec = (v, d = '2026-11-01T00:00:00Z') => JSON.stringify({ pypi: { latest: v, checked_at: d }, npm: { latest: v, checked_at: d } });
const RECORDS = [
  ['NaN inside an entry', '{"pypi":{"latest":"0.41.0","checked_at":"2026-11-01T00:00:00Z","x":NaN},"npm":{"latest":"0.41.0","checked_at":"2026-11-01T00:00:00Z","x":NaN}}'],
  ['Infinity beside the entries', '{"pypi":{"latest":"0.41.0","checked_at":"2026-11-01T00:00:00Z"},"npm":{"latest":"0.41.0","checked_at":"2026-11-01T00:00:00Z"},"n":Infinity}'],
  ['nested 5,000 levels', `{"pypi":{"latest":"0.41.0","checked_at":"2026-11-01T00:00:00Z"},"npm":{"latest":"0.41.0","checked_at":"2026-11-01T00:00:00Z"},"x":${'['.repeat(5000)}${']'.repeat(5000)}}`],
  // U7 (#316 J103-A3): the one fixed depth, the record's own object counted: 512 reads, 513 is unreadable.
  ['nested 512 levels', `{"pypi":{"latest":"0.41.0","checked_at":"2026-11-01T00:00:00Z"},"npm":{"latest":"0.41.0","checked_at":"2026-11-01T00:00:00Z"},"x":${'['.repeat(511)}${']'.repeat(511)}}`],
  ['nested 513 levels', `{"pypi":{"latest":"0.41.0","checked_at":"2026-11-01T00:00:00Z"},"npm":{"latest":"0.41.0","checked_at":"2026-11-01T00:00:00Z"},"x":${'['.repeat(512)}${']'.repeat(512)}}`],
  ['nested 200,000 levels', `{"pypi":{"latest":"0.41.0","checked_at":"2026-11-01T00:00:00Z"},"npm":{"latest":"0.41.0","checked_at":"2026-11-01T00:00:00Z"},"x":${'['.repeat(200000)}${']'.repeat(200000)}}`],
  ['latest led by U+001C', rec('\x1c0.41.0')],
  ['latest ending in U+0085', rec('0.41.0\x85')],
  ['latest led by U+FEFF', rec('\ufeff0.41.0')],
  ['checked_at led by U+FEFF', rec('0.41.0', '\ufeff2026-11-01T00:00:00Z')],
  ['latest led by NBSP', rec('\u00a00.41.0')],
  ['latest in Arabic-Indic digits', rec('0.٤١.0')],
  ['checked_at in Arabic-Indic digits', rec('0.41.0', '٢٠٢٦-11-01')],
  ['duplicate keys', '{"pypi":{"latest":"0.1.0","checked_at":"2026-11-01T00:00:00Z"},"pypi":{"latest":"0.41.0","checked_at":"2026-11-01T00:00:00Z"},"npm":{"latest":"0.1.0","checked_at":"2026-11-01T00:00:00Z"},"npm":{"latest":"0.41.0","checked_at":"2026-11-01T00:00:00Z"}}'],
  ['__proto__ keys', '{"__proto__":{"latest":"0.41.0","checked_at":"2026-11-01T00:00:00Z"},"pypi":{"__proto__":{"latest":"9"},"checked_at":"2026-11-01T00:00:00Z"},"npm":{"__proto__":{"latest":"9"},"checked_at":"2026-11-01T00:00:00Z"}}'],
  ['a lone surrogate in latest', '{"pypi":{"latest":"0.41.0\\ud800","checked_at":"2026-11-01T00:00:00Z"},"npm":{"latest":"0.41.0\\ud800","checked_at":"2026-11-01T00:00:00Z"}}'],
  ['latest 1e400', '{"pypi":{"latest":1e400,"checked_at":"2026-11-01T00:00:00Z"},"npm":{"latest":1e400,"checked_at":"2026-11-01T00:00:00Z"}}'],
  ['UTF-16 with its BOM', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(rec('0.41.0'), 'utf16le')])],
  ['a BOM and CRLF', `\ufeff${rec('0.41.0').replace(/,/g, ',\r\n')}`],
  ['only the record-level checked_at', '{"checked_at":"2026-11-01T00:00:00Z","pypi":{"latest":"0.41.0"},"npm":{"latest":"0.41.0"}}'],
  ['a numeric checked_at', '{"checked_at":20261101,"pypi":{"latest":"0.41.0"},"npm":{"latest":"0.41.0"}}'],
];

// J97-X: U2 / U3 in `--update` as cases (ruled 2026-12-10, CHANGELOG 97): the index's version and
// the installer's words keep U+FEFF (U3, as Python) and U+0085 (U2, as Node) and lose only the
// whitespace both runtimes strip. `update("0.40.0", ...)` over a stub index (pip's report / npm's
// view, each runtime's own) and an installer that prints the given words; the command it names is
// each runtime's own and masked.
const NESTED_INDEX = [512, 513, 9996, 100000];
const UPDATES = [
  ['\ufeff0.41.0', 'ok'], ['\u00850.41.0', 'ok'], [' \u3000\u20280.41.0\t', 'ok'], ['0.41.0', '\ufeff'], ['0.41.0', ' \u0085 '], ['0.41.0', ' \u2028 '],
];
// J97-X: the record's mode as a case (ruled 2026-12-10, CHANGELOG 32 (npm)): 0600, less the umask.
const UMASKS = ['022', '077', '277'];
const maskUpdate = (text) => String(text).replace(/(updating from the package index: |did not install [^:\n]*: )[^\n]*/g, '$1<CMD>');

function directSpecs(dir) {
  mkdirSync(dir, { recursive: true });
  const specs = CMP.map(([a, b, why]) => ({ name: `compareVersions(${JSON.stringify(a)}, ${JSON.stringify(b)})`, fn: 'compare', args: [a, b], why }));
  const esc = (t) => JSON.stringify(t).replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  for (const [version, words] of UPDATES) specs.push({ name: `update/index ${esc(version)}/installer printed ${esc(words)}`, fn: 'update', args: [version, words] });
  // U7 / D16 (#316 J103-A3): the index's answer nested to the one fixed depth (512 reads) and past it.
  for (const depth of NESTED_INDEX) specs.push({ name: `update/index nested ${depth} levels`, fn: 'update_nested', args: [depth] });
  if (process.platform !== 'win32') for (const umask of UMASKS) specs.push({ name: `recordUpdate mode under umask ${umask}`, fn: 'record_mode', args: [umask, '0.41.0'] });
  RECORDS.forEach(([name, text, why], i) => {
    const p = join(dir, `record-${i}.json`);
    writeFileSync(p, text);
    for (const key of ['pypi', 'npm']) for (const inst of ['0.41.0', '0.40.1']) {
      specs.push({ name: `updateStatus/${name}/${key}/${inst}`, fn: 'status', args: [inst, key, p, 'CMD'], why });
    }
  });
  return specs;
}
async function observeDirect(ctx, specs, home) {
  const answer = ctx.runPython(REF, { calls: specs.map((s) => ({ fn: s.fn, args: s.args })) }, { HOME: home, USERPROFILE: home });
  const uc = await import(pathToFileURL(join(ctx.runtimeTs, 'dist', 'updatecheck.js')).href);
  const su = await import(pathToFileURL(join(ctx.runtimeTs, 'dist', 'selfupdate.js')).href);
  const nodeHome = join(home, '..', 'node-home');
  mkdirSync(join(nodeHome, '.bantamkit'), { recursive: true });
  const out = [];
  for (const [i, s] of specs.entries()) {
    let node;
    try {
      if (s.fn === 'compare') node = { ok: uc.compareVersions(...s.args) };
      else if (s.fn === 'status') node = { ok: (({ state, line }) => [state, line])(uc.updateStatus(...s.args)) };
      else if (s.fn === 'update') {
        const [version, words] = s.args;
        node = { ok: await su.update('0.40.0', { shape: 'registry', source: '/x' }, { fetch: async () => JSON.stringify({ name: 'bantamkit-mcp', version }), installer: () => [0, words], environment: { root: '/opt/x', global: false }, installedVersion: () => '0.41.0' }) };
      } else if (s.fn === 'update_nested') {
        const inner = `${'['.repeat(s.args[0] - 1)}${']'.repeat(s.args[0] - 1)}`;
        const body = `{"name": "bantamkit-mcp", "version": "0.41.0", "x": ${inner}}`;
        node = { ok: await su.update('0.40.0', { shape: 'registry', source: '/x' }, { fetch: async () => body, installer: () => [0, 'ok'], environment: { root: '/opt/x', global: false }, installedVersion: () => '0.41.0' }) };
      } else {
        const saved = process.env.HOME;
        const path = join(nodeHome, '.bantamkit', 'update-check.json');
        rmSync(path, { force: true });
        process.env.HOME = nodeHome;
        const before = process.umask(parseInt(s.args[0], 8));
        let wrote;
        try {
          wrote = su.recordUpdate(s.args[1], '2026-12-11T00:00:00Z');
        } finally {
          process.umask(before);
          process.env.HOME = saved;
        }
        node = { ok: [wrote, (lstatSync(path).mode & 0o777).toString(8)] };
      }
    } catch (e) {
      node = s.fn === 'update' || s.fn === 'update_nested' ? { threw: e.constructor.name, message: e.message } : { threw: e.constructor.name };
    }
    let py = answer.results[i];
    if (s.fn === 'update' || s.fn === 'update_nested') {
      py = py.ok !== undefined ? { ok: maskUpdate(py.ok) } : { ...py, message: maskUpdate(py.message) };
      node = node.ok !== undefined ? { ok: maskUpdate(node.ok) } : { ...node, message: maskUpdate(node.message) };
    }
    out.push({ py, node });
  }
  return out;
}

// ------------------------------------------------------------------------------ the cases

function casesFor(suite, specs, observed, pins, record, notes, how) {
  const cases = [];
  const bad = [];
  specs.forEach((spec, i) => {
    const o = observed[i];
    const key = `${suite}::${spec.name}`;
    const same = JSON.stringify(o.py) === JSON.stringify(o.node);
    if (record) {
      if (spec.why && same) bad.push(`${key}: UNRULED but agrees`);
      if (!spec.why && !same) bad.push(`${key}: agree but differs:\n  py   ${JSON.stringify(o.py).slice(0, 600)}\n  node ${JSON.stringify(o.node).slice(0, 600)}`);
      record[key] = { py: o.py, node: o.node };
      return;
    }
    const pin = pins[key];
    if (spec.why) {
      cases.push({ name: `J97-1 ${key}`, kind: 'json', expected: o.py, actual: o.node, ruling: UNRULED_J97 + spec.why });
    } else {
      cases.push({ name: `J97-1 ${key}`, kind: 'json', expected: o.py, actual: o.node });
    }
    for (const side of ['py', 'node']) {
      cases.push({ name: `LITERAL: J97-1 ${key} (${side})`, kind: 'json', expected: pin ? pin[side] : 'NO PIN RECORDED (BANTAMKIT_J97_RECORD=1)', actual: o[side] });
    }
  });
  if (bad.length) throw new Error(`g9_j97: refusing to record pins:\n${bad.join('\n')}`);
  notes.push(`J97-1 (#316 G9 prep): ${specs.filter((s) => !s.why).length} agreeing and ${specs.filter((s) => s.why).length} UNRULED DIVERGENCE specs (${cases.length} cases); ${how}`);
  return cases;
}

export async function j97Suite(ctx, suite) {
  const root = join(ctx.scratch, `g9-j97-${suite}`);
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  const notes = [];
  let specs;
  let observed;
  if (suite === 'install' || suite === 'mcpreport') {
    // J97-X (S6): the command-line specs run each runtime under `/bin/sh` stubs on a `:`-joined PATH,
    // seed POSIX modes and symlinks and reopen them with `/bin/chmod`: withheld on Windows (as
    // `hooks_j95.mjs` withholds its hook processes), where only the direct calls that name no path run.
    const posix = process.platform !== 'win32';
    if (!posix) notes.push(`J97-X: the ${suite} command-line specs (POSIX stubs, modes, symlinks) are withheld on win32; ${suite === 'install' ? 'the direct calls that write no file run' : 'the direct calls run'}`);
    const st = posix ? stubs(root) : null;
    specs = !posix ? [] : suite === 'install' ? installSpecs() : mcpreportSpecs().map((s) => ({ ...s, argv: ['--mcp-report', '--store', '<STORE>'] }));
    observed = specs.map((spec, i) => {
      const s = spec.argv.includes('<STORE>') ? { ...spec, argv: ['--mcp-report', '--store', join(root, String(i), 'store-unused')] } : spec;
      return observeCli(ctx, root, st, s, i);
    });
    if (suite === 'install') {
      const direct = installDirectSpecs().filter((s) => posix || !s.writes);
      specs = [...specs, ...direct];
      observed = [...observed, ...(await observeInstallDirect(ctx, direct, root))];
    }
    if (suite === 'mcpreport') {
      // the store path names the bed's directory, which the masker does not know about
      for (const o of observed) for (const side of ['py', 'node']) o[side].stdout = o[side].stdout.split(root).join('<ROOT>');
      const direct = mcprDirectSpecs();
      specs = [...specs, ...direct];
      observed = [...observed, ...(await observeMcprDirect(ctx, direct, root))];
    }
  } else if (suite === 'updatecheck') {
    const home = join(root, 'home');
    mkdirSync(home, { recursive: true });
    specs = directSpecs(join(root, 'records'));
    observed = await observeDirect(ctx, specs, home);
    for (const o of observed) for (const side of ['py', 'node']) if (o[side].ok && Array.isArray(o[side].ok)) o[side].ok = o[side].ok.map((x) => String(x).split(root).join('<ROOT>'));
  } else {
    return { cases: [], notes };
  }
  const pinsAll = existsSync(PINS) ? JSON.parse(readFileSync(PINS, 'utf8')) : {};
  const record = RECORD ? {} : null;
  const how = suite === 'updatecheck' ? 'direct calls on both sides, HOME redirected to scratch, records under scratch' : 'every process with an environment built from nothing: a scratch HOME, stub executables first on PATH, proxies and indexes at 127.0.0.1:9';
  const cases = casesFor(suite, specs, observed, pinsAll, record, notes, how);
  if (RECORD) {
    for (const k of Object.keys(pinsAll)) if (k.startsWith(`${suite}::`)) delete pinsAll[k];
    Object.assign(pinsAll, record);
    const sorted = Object.fromEntries(Object.keys(pinsAll).sort().map((k) => [k, pinsAll[k]]));
    writeFileSync(PINS, `${JSON.stringify(sorted, null, 1)}\n`);
    notes.push(`J97-1: recorded ${Object.keys(record).length} ${suite} pins into ${PINS}`);
  }
  return { cases, notes };
}
