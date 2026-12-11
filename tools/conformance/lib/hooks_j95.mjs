/**
 * #316 G7 prep (J95-1): the hook adapter's user paths no `hooks`/`touch-*` case reached, the
 * hand-written Python against the port, as PROCESSES, before any G7 module is generated.
 *
 * WHY. G7 generates the Python of the hook adapter and the touch modules from their TypeScript,
 * and a two-runtime differential is blind to a bug Node already has: once generated, Python
 * inherits it. These specs feed `bantamkit-mcp --hook` RAW STDIN BYTES (the `hooks` suite only
 * ever sends `JSON.stringify(payload)`), over a git bed shaped like a user's: a file path or cwd
 * spelled in another case on a case-insensitive disk, a linked worktree, a `.git` file with a
 * BOM, a symlinked cwd, a bare repo, no git on PATH, an NFD file name, a NUL in a path, a
 * non-string cwd, a BOM / invalid UTF-8 / a lone surrogate / a truncated object on stdin, and a
 * prompt larger than one 64 KiB pipe chunk; and the PostToolUse usage event
 * (`~/.claude/tool-metrics/events.jsonl`) for Skill / Agent / MCP tools and odd scalar shapes.
 *
 * ONE BED PATH, TWO RUNS. Each spec builds its bed once at one absolute path, runs the reference,
 * restores the bed, runs the port; HOME is per side. What is compared is the exit code, stdout,
 * the hook-log records (`ts`/`ms` dropped, an `error` reduced to its exception line) and every
 * file the run left under `<HOME>/.bantamkit` except the hook log, with the bed path, HOME and
 * each touch-log `ts` masked and a touch log's repo id named by which spelling it hashes.
 *
 * TWO KINDS OF SPEC (the J93-1/J94-1 shape):
 *   - agree: the observations must be identical, and each side must equal the literal in
 *     `hooks_j95.pins.json`, so a change made to both sides at once still fails.
 *   - unruled: the sides differ today. A `ruling: UNRULED DIVERGENCE (J95-1)` case (required to
 *     differ: red, STALE, the day they agree) and a literal per side (red the day either moves).
 *     Not ruled in docs/porting.md and not fixed: the owner rules each one. (None left since
 *     J98-1: the owner ruled the last four on 2026-12-10.)
 *   - ruled (`ruled: true`, J98-1): the owner ruled the sides to stay different (G7-2). The
 *     ruling case (`RULED DIFFERENT`, STALE the day they agree), the rest of the observation
 *     compared with the ruled text masked (`ruledMask`), and a literal per side.
 *
 * `--j95-record=<file>` (a runner option) writes the observations as a pins file instead of
 * comparing; `--j95-only=1` runs these specs and nothing else of `hooks`.
 * POSIX only (symlinks, a case-insensitive-disk probe); the case-variant specs are withheld
 * where the bed's disk is case-sensitive, since there the variant spelling does not exist.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI_REF = join(HERE, '..', 'ref', 'cli_ref.py');
const PINS = join(HERE, 'hooks_j95.pins.json');
export const UNRULED = 'UNRULED DIVERGENCE (J95-1): not ruled in docs/porting.md and not fixed; ';
export const RULED_G7_2 =
  'RULED DIFFERENT by the owner on 2026-12-10 (G7-2; docs/porting.md, *G7 as it stands*): at a cwd holding a NUL each runtime logs its own ' +
  "sentence for the path its OS call refused (CPython's `lstat: embedded null character in path` ValueError, Node's `ERR_INVALID_ARG_VALUE` " +
  'OSError), and on UserPromptSubmit its own error class. Log-only; the rest of the run is compared with that text masked, and each side is ' +
  'held to its literal; ';

const SCRUBBED = ['BANTAMKIT_MEMORY_DIR', 'CLAUDE_COWORK_MEMORY_PATH_OVERRIDE', 'TOOL_METRICS_DIR', 'BANTAMKIT_DREAM_TIMEOUT_MS', 'BANTAMKIT_ASSETS', 'COLUMNS', 'LINES', 'BANTAMKIT_REPLY_NATIVE', 'BANTAMKIT_REPLY_LANG', 'BANTAMKIT_VIA'];
const GIT_ENV = { GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: 'a@b', GIT_COMMITTER_NAME: 'a', GIT_COMMITTER_EMAIL: 'a@b', GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z', GIT_CONFIG_NOSYSTEM: '1' };
const git = (cwd, ...a) => execFileSync('git', a, { cwd, stdio: 'ignore', env: { ...process.env, ...GIT_ENV } });
const sha16 = (s) => createHash('sha256').update(s, 'utf8').digest('hex').slice(0, 16);

function repo(root, files = { 'Src/Main.ts': 'x\n', 'README.md': 'r\n' }) {
  const top = join(root, 'Proj');
  mkdirSync(top, { recursive: true });
  git(top, 'init', '-q');
  git(top, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  for (const [p, t] of Object.entries(files)) {
    mkdirSync(dirname(join(top, p)), { recursive: true });
    writeFileSync(join(top, p), t);
  }
  git(top, 'add', '-A');
  git(top, 'commit', '-q', '-m', 'init');
  return top;
}
const worktree = (r) => git(join(r, 'Proj'), 'worktree', 'add', '-q', join(r, 'WT'), '-b', 'wt');
const J = (o) => Buffer.from(JSON.stringify(o), 'utf8');
const post = (cwd, file) => J({ hook_event_name: 'PostToolUse', session_id: 's1', transcript_path: '', cwd, tool_name: 'Edit', tool_input: { file_path: file }, tool_response: {} });
/** PostToolUse Edit of `<repo>/Src/<esc>.ts`, `esc` spliced into the JSON text as written (escapes kept). */
const postRaw = (r, esc) => Buffer.from(`{"hook_event_name":"PostToolUse","session_id":"s1","transcript_path":"","cwd":${JSON.stringify(join(r, 'Proj'))},"tool_name":"Edit","tool_input":{"file_path":${JSON.stringify(join(r, 'Proj', 'Src')).slice(0, -1)}/${esc}.ts"},"tool_response":{}}`, 'utf8');
const ups = (cwd, prompt) => J({ hook_event_name: 'UserPromptSubmit', session_id: 's1', transcript_path: '', cwd, prompt });

// ======================================================================================== specs

const SPECS = [
  // ----------------------------------------------------------------------- agreeing paths
  { name: 'post-edit/canonical', agree: true, bed: repo, stdin: (r) => post(join(r, 'Proj'), join(r, 'Proj/Src/Main.ts')) },
  { name: 'post-edit/relative-file-from-process-cwd', agree: true, bed: repo, stdin: (r) => post(join(r, 'Proj'), 'Src/Main.ts'), cwd: (r) => join(r, 'Proj') },
  { name: 'post-edit/symlinked-cwd', agree: true, bed: (r) => { repo(r); symlinkSync(join(r, 'Proj'), join(r, 'Link')); }, stdin: (r) => post(join(r, 'Link'), join(r, 'Link/Src/Main.ts')) },
  { name: 'post-edit/linked-worktree', agree: true, bed: (r) => { repo(r); worktree(r); }, stdin: (r) => post(join(r, 'WT'), join(r, 'WT/Src/Main.ts')) },
  { name: 'post-edit/bare-repo-cwd', agree: true, bed: (r) => { repo(r); git(r, 'clone', '-q', '--bare', join(r, 'Proj'), join(r, 'Bare.git')); }, stdin: (r) => post(join(r, 'Bare.git'), join(r, 'Bare.git/HEAD')) },
  { name: 'post-edit/no-git-on-path', agree: true, bed: repo, stdin: (r) => post(join(r, 'Proj'), join(r, 'Proj/Src/Main.ts')), env: { PATH: '/nonexistent-j95' } },
  { name: 'post-edit/file-outside-repo', agree: true, bed: (r) => { repo(r); writeFileSync(join(r, 'out.txt'), 'o'); }, stdin: (r) => post(join(r, 'Proj'), join(r, 'out.txt')) },
  { name: 'stdin/bom-before-object', agree: true, bed: repo, stdin: (r) => Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), post(join(r, 'Proj'), join(r, 'Proj/Src/Main.ts'))]) },
  { name: 'stdin/invalid-utf8-in-a-string', agree: true, bed: repo, stdin: (r) => Buffer.concat([ups(join(r, 'Proj'), 'how do I fix the hook').subarray(0, -2), Buffer.from([0xff, 0xfe, 0xc3]), Buffer.from('"}')]) },
  { name: 'stdin/lone-surrogate-escape-in-prompt', agree: true, bed: repo, stdin: (r) => Buffer.from(ups(join(r, 'Proj'), '@').toString('utf8').replace('"prompt":"@"', '"prompt":"why does \\ud800 the hook break when saving memory"'), 'utf8') },
  { name: 'stdin/truncated-object', agree: true, stdin: () => Buffer.from('{"hook_event_name":"UserPromptSubmit","prompt":"secret pass') },
  { name: 'stdin/unknown-event', agree: true, stdin: () => Buffer.from('{"hook_event_name":"Notification"}') },
  { name: 'stdin/big-non-ascii-prompt-no-store', agree: true, // agrees only because no arm reads the prompt with no store: see the chunk divergence below
    bed: repo, stdin: (r) => ups(join(r, 'Proj'), 'ทดสอบ'.repeat(40000)) },
  // File names a touch row can carry that are not on disk or not plain text.
  { name: 'post-edit/name-not-on-disk', agree: true, bed: repo, stdin: (r) => postRaw(r, 'Gone') },
  { name: 'post-edit/name-with-a-newline', agree: true, bed: repo, stdin: (r) => postRaw(r, 'a\\nb') },
  { name: 'post-edit/name-astral', agree: true, bed: repo, stdin: (r) => postRaw(r, '\\ud83d\\ude00') },
  // Q7 (owner ruling 2026-12-04, landed in J95-4): no touch row for a lone low surrogate either
  // (both runtimes recorded `Src/\\udc80.ts` before; the literal moved, the sides still agree).
  { name: 'post-edit/name-lone-low-surrogate', agree: true, bed: repo, stdin: (r) => postRaw(r, '\\udc80') },
  // The PostToolUse usage event for Skill / Agent / MCP tools and odd scalar shapes (no suite read
  // `tool-metrics/events.jsonl` before J95-1). The cwd is outside any repo, so only the usage event is written.
  ...[
    ['skill-string', { tool_name: 'Skill', tool_input: { skill: 'pdf' }, tool_use_id: 'tu1' }],
    ['skill-number-and-big-tool-use-id', { tool_name: 'Skill', tool_input: { skill: 7 }, tool_use_id: 1e21 }],
    ['skill-array', { tool_name: 'Skill', tool_input: { skill: ['a', null, 2.5] } }],
    ['skill-object-null-tool-use-id', { tool_name: 'Skill', tool_input: { skill: { a: 1 } }, tool_use_id: null }],
    ['agent-empty-type', { tool_name: 'Agent', tool_input: { subagent_type: '' } }],
    ['agent-zero-type', { tool_name: 'Agent', tool_input: { subagent_type: 0 } }],
    ['mcp-tool', { tool_name: 'mcp__bantamkit__memory_recall', tool_input: { query: 'x' } }],
    ['no-tool-name', {}],
    ['session-number', { tool_name: 'Bash', session_id: 12 }],
    ['windows-cwd', { tool_name: 'Bash', cwd: 'C:\\Users\\me\\proj' }],
    ['tool-input-array', { tool_name: 'Skill', tool_input: ['x'] }],
  ].map(([n, extra]) => ({ name: `usage-event/${n}`, agree: true, stdin: () => J({ hook_event_name: 'PostToolUse', session_id: 's1', transcript_path: '', cwd: '/nonexistent-j95/x', tool_input: {}, tool_response: {}, ...extra }) })),
  // ---------------------------------------------------------------------- the divergences
  {
    name: 'post-edit/file-path-in-another-case',
    caseInsensitive: true,
    agree: true,
    // Q1 (owner ruling 2026-12-04, landed in J95-4): both runtimes answer the on-disk spelling (Python's realpath is the `realpath_sync_native` adapter), so the touch is recorded as `Src/Main.ts` on both. Was UNRULED (J95-1): Python kept the spelling given and recorded nothing.
    bed: repo,
    stdin: (r) => post(join(r, 'Proj'), join(r, 'proj/src/main.ts')),
  },
  {
    name: 'post-edit/cwd-in-another-case',
    caseInsensitive: true,
    agree: true,
    // Q1 (owner ruling 2026-12-04, landed in J95-4): `find_repo` answers the on-disk top `<bed>/Proj` and its canonical id on both, and records the touch there (the job94 OQ2 seam closed). Was UNRULED (J95-1): Python kept the cwd spelling `<bed>/proj`.
    bed: repo,
    stdin: (r) => post(join(r, 'proj/src'), join(r, 'Proj/Src/Main.ts')),
  },
  {
    name: 'post-edit/gitfile-with-a-bom',
    agree: true,
    // Q1 (owner ruling 2026-12-04, landed in J95-4): a `.git` file's BOM is stripped on both (the generated `findRepo` trims as JS does), so the worktree is found. Was UNRULED (J95-1): Python walked past it.
    bed: (r) => { repo(r); worktree(r); writeFileSync(join(r, 'WT/.git'), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), readFileSync(join(r, 'WT/.git'))])); },
    stdin: (r) => post(join(r, 'WT'), join(r, 'WT/Src/Main.ts')),
  },
  {
    name: 'post-edit/nfd-name-on-disk-given-nfc',
    caseInsensitive: true,
    agree: true,
    // Q1 (owner ruling 2026-12-04, landed in J95-4): `relPath` answers NFC on both, so the row is `café/x.txt` (U+00E9), the spelling `git ls-files` lists on macOS. Was UNRULED (J95-1): Node recorded the on-disk NFD bytes.
    bed: (r) => repo(r, { 'cafe\u0301/x.txt': 'x\n' }),
    stdin: (r) => post(join(r, 'Proj'), join(r, 'Proj/caf\u00e9/x.txt')),
  },
  {
    name: 'pre-read/nul-in-file-path',
    agree: true,
    // Q4 (owner ruling 2026-12-04, landed in J95-7): a NUL in a Read `file_path` is a missing file, nothing logged (Node's answer). Was UNRULED (J95-1, D5): Python's `os.stat` raised ValueError past the arm and the hook logged an `error` record.
    bed: repo,
    stdin: (r) => J({ hook_event_name: 'PreToolUse', session_id: 's1', transcript_path: 't', cwd: join(r, 'Proj'), tool_name: 'Read', tool_input: { file_path: `${join(r, 'Proj/README.md')}\u0000x` } }),
  },
  {
    name: 'post-edit/cwd-is-an-array',
    agree: true,
    // Q5 (owner ruling 2026-12-04, landed in J95-7): a non-string `cwd` is absent on both, so every arm reads the process cwd (`<bed>/Other`, no repo: nothing recorded) and the usage event's `project` is ''. Was UNRULED (J95-1, D6): Python `str([...])` was a relative path and the usage event named `<bed>/Proj`; Node `String([...])` was `<bed>/Proj` and `applyRegistrationStorePin` threw ERR_INVALID_ARG_TYPE.
    bed: (r) => { repo(r); mkdirSync(join(r, 'Other')); },
    stdin: (r) => post([join(r, 'Proj')], join(r, 'Proj/Src/Main.ts')),
    cwd: (r) => join(r, 'Other'),
  },
  {
    name: 'usage-event/tool-name-a-number',
    agree: true,
    // Q6 (owner ruling 2026-12-04, landed in J95-7): a non-string `tool_name` logs the usage event with tool `?` and the remaining arms run (Python's answer). Was UNRULED (J95-1, D10): Node's `tool.startsWith` threw TypeError, logged as an `error`, no usage event.
    stdin: () => J({ hook_event_name: 'PostToolUse', session_id: 's1', transcript_path: '', cwd: '/nonexistent-j95/x', tool_name: 5, tool_input: {}, tool_response: {} }),
  },
  {
    name: 'post-edit/name-lone-high-surrogate',
    agree: true,
    // Q7 (owner ruling 2026-12-04, landed in J95-4): no touch row for a file name holding a lone surrogate, on both (`relPath` answers null). Was UNRULED (J95-1): Node recorded `Src/\\ud800.ts`.
    bed: repo,
    stdin: (r) => postRaw(r, '\\ud800'),
  },
  {
    // J95-1B: the row `post-edit/name-lone-low-surrogate` records on both sides, read back by the
    // next SessionStart. The home is seeded with that row and a fresh update-check record (so
    // Node spawns no update probe). Owner ruling 2026-12-05 (landed in J95-F): Python injects the
    // touch line `[bantamkit touch] last session here (...): edited 1 file — Src/\\udc80.ts` as Node
    // does (`touchBytes: 104`, 450 bytes). Was UNRULED (J95-1B): the hand-written touch summary's
    // strict encode raised and the line was dropped (`touchBytes: 0`, 344 bytes), held by a shim
    // wrapper on `compact_line` / `last_session_line` until J95-F.
    name: 'session-start/after-a-lone-low-surrogate-row',
    agree: true,
    bed: repo,
    home: (h, r) => {
      mkdirSync(join(h, '.bantamkit', 'touch'), { recursive: true });
      writeFileSync(join(h, '.bantamkit', 'update-check.json'), JSON.stringify({ checked_at: new Date().toISOString(), npm: { latest: '0.0.0' } }));
      writeFileSync(join(h, '.bantamkit', 'touch', `${sha16(join(r, 'Proj'))}.jsonl`), '{"ts":"2026-01-01T00:00:00Z","session":"s1","seq":1,"op":"edit","path":"Src/\\udc80.ts"}\n');
    },
    stdin: (r) => J({ hook_event_name: 'SessionStart', session_id: 's2', transcript_path: '', cwd: join(r, 'Proj'), source: 'startup' }),
    // The seeded update-check stamp and the age of the 2026-01-01 row move with the clock;
    // `updateProbe` is ruled different (docs/porting.md: Python `node-only`, Node `fresh`).
    mask: (text) => text.replace(/\\"checked_at\\":\\"[^\\"]*\\"/g, '<CHECKED_AT>').replace(/\(2026-01-01, [^)]*\)/g, '(2026-01-01, <AGE>)').replace(/"updateProbe":"[^"]*"/g, '"updateProbe":"<RULED>"'),
  },
  // F1 (owner ruling 2026-12-05, landed in J95-F): a cwd or a file path holding a NUL answers the
  // repository above it, as Node: an Edit of `Src/a\u0000b.ts` records that row on both (v0.40.0's
  // Python recorded none: its `relpath` answered None), and a NUL cwd reads as the repository
  // above. Every file-system call the NUL reaches is refused before any system call with Node's
  // `ERR_INVALID_ARG_VALUE` TypeError (`_node_path`; `readFileSync` too since J95-F, where the
  // generated dispatch's `.mcp.json` read had logged a ts2py refusal as `error`).
  { name: 'f1/post-edit/file-path-holding-a-nul', agree: true, bed: repo, stdin: (r) => post(join(r, 'Proj'), join(r, 'Proj', 'Src', 'a\u0000b.ts')) },
  ...[
    ['post-edit', (c, r) => ({ hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: join(r, 'Proj', 'Src', 'Main.ts') }, tool_response: {}, cwd: c })],
    ['pre-read', (c, r) => ({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: join(r, 'Proj', 'Src', 'Main.ts') }, cwd: c })],
    ['post-bash', (c) => ({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'ls' }, tool_response: {}, cwd: c })],
    ['pre-bash', (c) => ({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' }, cwd: c })],
    ['pre-compact', (c) => ({ hook_event_name: 'PreCompact', trigger: 'auto', cwd: c })],
  ].map(([n, body]) => ({
    name: `f1/${n}/cwd-holding-a-nul`,
    agree: true,
    bed: repo,
    stdin: (r) => J({ session_id: 's1', transcript_path: '', ...body(join(r, 'Proj', 'a\u0000b'), r) }),
    // The read ledger's signature carries the file's mtime and its `at` the clock.
    mask: (text) => text.replace(/\\"sig\\":\\"[0-9.]+\|/g, '\\"sig\\":\\"<MTIME>|').replace(/\\"at\\":\\"[^\\"]*\\"/g, '<AT>'),
  })),
  // Found by J95-F while following F1's NUL: a cwd holding a NUL in SessionStart, UserPromptSubmit
  // and Stop reaches the store's `pyResolve`. CPython's `realpath` raises ValueError (`lstat:
  // embedded null character in path`) out of it; Node's port treats the failed `lstat` as "not a
  // link" and answers the path, and the store's next fs call throws the `OSError` (errno 0,
  // `ERR_INVALID_ARG_VALUE`) `asPyOSError` makes, which the arms catch. J95-X restored v0.40.0's
  // Python answers (the `py_resolve` adapter raises the ValueError with JS's Error face, so the
  // generated catch holds it as v0.40.0's `except Exception` did). What differs is the message each
  // side logs, and on UserPromptSubmit the error class: RULED DIFFERENT by the owner on 2026-12-10
  // (G7-2, landed in J98-1; UNRULED since J95-D). Each spec is a `ruled` one: the ruling case (the
  // sides must differ), the rest of the observation compared with the ruled text masked
  // (`ruledMask`), and the literal per side (red the day either side moves).
  ...[
    ['session-start', (c) => ({ hook_event_name: 'SessionStart', source: 'startup', cwd: c }), 'SessionStart: both warn twice and inject their context (344 bytes); Python (as v0.40.0) warns `lstat: embedded null character in path`, Node `[Errno 0] ERR_INVALID_ARG_VALUE: The argument \'path\' must be …`.'],
    ['user-prompt', (c) => ({ hook_event_name: 'UserPromptSubmit', prompt: 'how do I fix the touch hook', cwd: c }), 'UserPromptSubmit: both log `error`, Python `ValueError: lstat: embedded null character in path` (as v0.40.0), Node `OSError: [Errno 0] ERR_INVALID_ARG_VALUE: …`.'],
    ['stop', (c) => ({ hook_event_name: 'Stop', cwd: c }), 'Stop: both log `dream-skip` / `unresolved-store`; Python (as v0.40.0) with `lstat: embedded null character in path`, Node with the `ERR_INVALID_ARG_VALUE` OSError text.'],
  ].map(([n, body, why]) => ({
    name: `f1/${n}/cwd-holding-a-nul`,
    why: `a cwd holding a NUL reaches the store's \`pyResolve\` (J95-F; J95-X restored v0.40.0's Python). ${why}`,
    ruled: true,
    // The ruled text: every hook-log `warn` (after its `queries: ` prefix) and `error` line. Only
    // these three specs log one, and only the NUL's sentence; everything else must agree.
    ruledMask: (o) => ({ ...o, log: o.log && o.log.map((r) => ({ ...r, ...(typeof r.warn === 'string' ? { warn: r.warn.replace(/^(queries: )?[\s\S]*$/, '$1<RULED G7-2>') } : {}), ...(typeof r.error === 'string' ? { error: '<RULED G7-2>' } : {}) })) }),
    bed: repo,
    home: (h) => {
      mkdirSync(join(h, '.bantamkit'), { recursive: true });
      writeFileSync(join(h, '.bantamkit', 'update-check.json'), JSON.stringify({ checked_at: new Date().toISOString(), npm: { latest: '0.0.0' } }));
    },
    stdin: (r) => J({ session_id: 's1', transcript_path: '', ...body(join(r, 'Proj', 'a\u0000b')) }),
    mask: (text) => text.replace(/\\"checked_at\\":\\"[^\\"]*\\"/g, '<CHECKED_AT>').replace(/"updateProbe":"[^"]*"/g, '"updateProbe":"<RULED>"'),
  })),
  // J95-X (F1 as ruled, review finding A): a cwd holding a lone surrogate, high (U+D800, no
  // encoding takes it) or low (U+DC80, a POSIX surrogateescape byte), on every event that reads
  // the cwd. Node writes an unencodable one as U+FFFD to the OS. Python answered `error` (a ts2py
  // refusal) on every event until J95-X: the generated dispatch's `.mcp.json` read went through a
  // path check that refused a lone surrogate; then, for U+D800, CPython's own encode raised
  // `UnicodeEncodeError` out of `pyResolve`, `sameStore`'s realpath and the dream and retention
  // child argv. Each now hands the OS what Node's fs and spawn hand it (`_node_path` / `_os_text`).
  // The dream state's `fingerprint` hashes the store roots, which hold each side's HOME (two
  // directories here), so it is masked. Measured with one HOME (J95-X scratch probe): at the U+D800
  // cwd the two fingerprints are equal; at the U+DC80 cwd Python hashes the real byte (0x80) and
  // Node U+FFFD, the ruled G2 target-specific row (docs/porting.md).
  ...[
    ['lone-high-surrogate', (r) => join(r, 'Proj', 'Src', `x${String.fromCharCode(0xd800)}y`)],
    ['lone-low-surrogate', (r) => join(r, 'Proj', 'Src', `x${String.fromCharCode(0xdc80)}y`)],
  ].flatMap(([kind, cwdOf]) => [
    ['session-start', (c) => ({ hook_event_name: 'SessionStart', source: 'startup', cwd: c })],
    ['user-prompt', (c) => ({ hook_event_name: 'UserPromptSubmit', prompt: 'see Src/Main.ts', cwd: c })],
    ['pre-read', (c, r) => ({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: join(r, 'Proj', 'README.md') }, cwd: c })],
    ['post-edit', (c, r) => ({ hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: join(r, 'Proj', 'Src', 'Main.ts') }, tool_response: {}, cwd: c })],
    ['stop', (c) => ({ hook_event_name: 'Stop', cwd: c })],
    ['pre-compact', (c) => ({ hook_event_name: 'PreCompact', trigger: 'auto', cwd: c })],
  ].map(([n, body]) => ({
    name: `f1/${n}/cwd-holding-a-${kind}`,
    agree: true,
    bed: repo,
    home: (h) => {
      mkdirSync(join(h, '.bantamkit'), { recursive: true });
      writeFileSync(join(h, '.bantamkit', 'update-check.json'), JSON.stringify({ checked_at: new Date().toISOString(), npm: { latest: '0.0.0' } }));
    },
    stdin: (r) => J({ session_id: 's1', transcript_path: '', ...body(cwdOf(r), r) }),
    mask: (text) => {
      const t = text.replace(/\\"checked_at\\":\\"[^\\"]*\\"/g, '<CHECKED_AT>').replace(/"updateProbe":"[^"]*"/g, '"updateProbe":"<RULED>"')
        .replace(/\\"sig\\":\\"[0-9.]+\|/g, '\\"sig\\":\\"<MTIME>|').replace(/\\"at\\":\\"[^\\"]*\\"/g, '<AT>')
        .replace(/"ms\\": \d+/g, '"ms\\": <MS>').replace(/\\"ts\\":\\"[^\\"]*\\"/g, '<TS>');
      return t.replace(/\\"fingerprint\\":\\"[0-9a-f]{64}\\"/g, '<FINGERPRINT>');
    },
  }))),
  // J95-X (review finding B, v0.40.0 restored): a cwd inside a symlink loop (`<bed>/loop` a link to
  // itself). 3.12's `Path.resolve` raises `RuntimeError` (`Symlink loop from …`), Node's port
  // throws its `PyRuntimeError` with the same text. v0.40.0's Python and Node both warn twice and
  // inject on SessionStart and log `dream-skip` / `unresolved-store` on Stop, and both log
  // `error` on UserPromptSubmit; J95-7B's generated catch took JS errors only, so Python logged
  // `error` on all three until the `py_resolve` adapter raised it with JS's Error face (J95-X).
  ...[
    ['session-start', (c) => ({ hook_event_name: 'SessionStart', source: 'startup', cwd: c })],
    ['user-prompt', (c) => ({ hook_event_name: 'UserPromptSubmit', prompt: 'see Src/Main.ts', cwd: c })],
    ['stop', (c) => ({ hook_event_name: 'Stop', cwd: c })],
  ].map(([n, body]) => ({
    name: `b/${n}/cwd-in-a-symlink-loop`,
    agree: true,
    bed: (r) => { repo(r); symlinkSync(join(r, 'loop'), join(r, 'loop')); },
    home: (h) => {
      mkdirSync(join(h, '.bantamkit'), { recursive: true });
      writeFileSync(join(h, '.bantamkit', 'update-check.json'), JSON.stringify({ checked_at: new Date().toISOString(), npm: { latest: '0.0.0' } }));
    },
    stdin: (r) => J({ session_id: 's1', transcript_path: '', ...body(join(r, 'loop', 'x')) }),
    mask: (text) => text.replace(/\\"checked_at\\":\\"[^\\"]*\\"/g, '<CHECKED_AT>').replace(/"updateProbe":"[^"]*"/g, '"updateProbe":"<RULED>"')
      .replace(/"ms\\": \d+/g, '"ms\\": <MS>').replace(/\\"ts\\":\\"[^\\"]*\\"/g, '<TS>'),
  })),
  // H1 (owner ruling 2026-12-05, landed in J95-F): a payload holding `NaN` / `Infinity` is a
  // parse error on both, as `JSON.parse` reads it. Was held by J95-7B's shell (CPython's `json`
  // read it first and the payload was dispatched: the usage event was logged).
  ...[['nan', '{"hook_event_name":"PostToolUse","session_id":"s1","transcript_path":"","cwd":"/nonexistent-j95/x","tool_name":"Bash","tool_input":{"n":NaN},"tool_response":{}}'],
    ['infinity', '{"hook_event_name":"PostToolUse","session_id":"s1","transcript_path":"","cwd":"/nonexistent-j95/x","tool_name":"Bash","tool_input":{"n":-Infinity},"tool_response":{}}'],
  ].map(([n, text]) => ({ name: `stdin/${n}-in-the-payload`, agree: true, stdin: () => Buffer.from(text) })),
  // H2 (owner ruling 2026-12-05, landed in J95-F): a PostToolUse `tool_name` that is a list or an
  // object is not a mirror tool: the usage event is logged (tool `?`) and nothing else. Was held by
  // J95-7B's shell (the hand-written `in MIRROR_TOOLS` raised TypeError, logged as `error`).
  ...[['a-list', ['Write']], ['an-object', { a: 'Write' }]].map(([n, tool]) => ({
    name: `usage-event/tool-name-${n}`,
    agree: true,
    stdin: () => J({ hook_event_name: 'PostToolUse', session_id: 's1', transcript_path: '', cwd: '/nonexistent-j95/x', tool_name: tool, tool_input: {}, tool_response: {} }),
  })),
  {
    // H3 (owner ruling 2026-12-05, landed in J95-F): an `OSError` out of the native mirror's save
    // (here `index.md` is a directory, so the index rename fails EISDIR) is `mirror-refused` on
    // both, as Node's bare `catch`. Was held by J95-7B's `mirrorRefusal` adapter row (the
    // hand-written arm caught `BantamError` only: the error propagated and was logged as `error`).
    name: 'mirror/an-oserror-out-of-the-save',
    agree: true,
    bed: (r) => {
      mkdirSync(join(r, 'Proj', '.bantamkit', 'memory', 'facts'), { recursive: true });
      mkdirSync(join(r, 'Proj', '.bantamkit', 'memory', 'index.md'));
      mkdirSync(join(r, 'host', 'memory'), { recursive: true });
      writeFileSync(join(r, 'host', 'memory', 'MEMORY.md'), '# Memory index\n');
      writeFileSync(join(r, 'host', 'session.jsonl'), '');
      writeFileSync(join(r, 'host', 'memory', 'lesson-one.md'), '---\nname: lesson-one\ndescription: a lesson\nmetadata:\n  type: feedback\n---\n\nThe lesson.\n');
    },
    stdin: (r) => J({ hook_event_name: 'PostToolUse', session_id: 's1', transcript_path: join(r, 'host', 'session.jsonl'), cwd: join(r, 'Proj'), tool_name: 'Write', tool_input: { file_path: join(r, 'host', 'memory', 'lesson-one.md'), content: 'x' }, tool_response: {} }),
    cwd: (r) => join(r, 'Proj'),
    // The index temp's name carries the pid and random bytes.
    mask: (text) => text.replace(/index\.md\.\d+\.[0-9a-f]+\.tmp/g, 'index.md.<PID>.<RAND>.tmp'),
  },
  // Q3 (owner ruling 2026-12-04, landed in J95-7): no `hook_event_name` (empty stdin, `null`, an array): the `ignored` record omits `event` on both (Node's answer). Was UNRULED (J95-1, D4/D9): Python logged `"event": null`.
  { name: 'stdin/empty', agree: true, stdin: () => Buffer.alloc(0) },
  { name: 'stdin/top-level-array', agree: true, stdin: () => Buffer.from('[1]') },
  // The control: an explicit `null` event is still logged as `null`, on both.
  { name: 'stdin/event-null', agree: true, stdin: () => Buffer.from('{"hook_event_name":null}') },
  // Q2 (owner ruling 2026-12-04, landed in J95-7): stdin is collected whole and decoded ONCE on both (Python's answer, D3). Was UNRULED (J95-1): Node decoded each 64 KiB pipe chunk on its own, so a character the pipe cut became U+FFFD pieces: here the parse-error record's `bytes` was 9 over the input and its `sha256` not the input's.
  {
    name: 'stdin/multibyte-split-across-64k-pipe-chunks',
    agree: true,
    stdin: () => Buffer.from(`{"x":"${'ก'.repeat(70000)}`, 'utf8'),
  },
  // Q2, the valid half (J95-7): a 108,000-code-point Thai prompt that recalls a fact, so the
  // injection record carries the prompt's fingerprint (`chars`, `bytes`, `sha256`). J95-1 measured
  // 107,999 code points logged on Python and 108,002 on Node (the cut characters as U+FFFD pairs).
  {
    name: 'stdin/big-non-ascii-prompt-split-across-64k-pipe-chunks',
    agree: true,
    home: (h) => {
      mkdirSync(join(h, '.bantamkit', 'memory', 'facts'), { recursive: true });
      writeFileSync(join(h, '.bantamkit', 'update-check.json'), JSON.stringify({ checked_at: new Date().toISOString(), npm: { latest: '0.0.0' } }));
      writeFileSync(join(h, '.bantamkit', 'memory', 'facts', 'saving-memory.md'), '---\nname: saving-memory\ndescription: how the hook keeps saving memory\ntype: feedback\ncreated: 2026-01-01\n---\nbody text\n');
    },
    stdin: (r) => {
      const head = 'how does the hook keep saving memory ';
      return ups(r, head + 'ก'.repeat(108000 - head.length));
    },
    // The seeded update-check stamp and the ledger's injection stamp move with the clock.
    mask: (text) => text.replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/g, '<ISO>'),
  },
  // J95-6 (#316 G7): `realDir` generated (`hooknative.ts`). Owner ruling 2026-12-04, Q1, the
  // realDir half: both runtimes compare directories as the DISK spells them, so HOME given in
  // another case, or NFC where the disk holds NFD, names the same store as the project at that
  // home. Was UNRULED (never pinned before J95-6): the hand-written Python kept the spelling given,
  // so at a cwd = HOME it read the profile store and the project store as two: with the payload's
  // cwd spelled as given it did not export the profile into the host's native memory (Node did);
  // with the payload's cwd spelled as the disk spells it, SessionStart exported and Stop previewed
  // a dream merging the store into itself (Node did neither). `homeAs` makes HOME the given
  // spelling of a directory the disk spells `disk`; the process cwd is that home.
  ...[
    ['home-in-another-case', { disk: 'HomeDir', given: 'homedir' }],
    ['home-nfc-given-nfd-on-disk', { disk: 'cafe\u0301home', given: 'caf\u00e9home' }],
  ].flatMap(([n, homeAs]) => [['', 'given'], ['cwd-on-disk/', 'disk']].flatMap(([sub, cwdAs]) => ['SessionStart', 'Stop'].map((event) => ({
    name: `realdir/${n}/${sub}${event}`,
    agree: true,
    caseInsensitive: n === 'home-in-another-case',
    homeAs,
    cwd: (r, h) => h,
    home: (h) => {
      mkdirSync(join(h, '.bantamkit', 'memory', 'facts'), { recursive: true });
      writeFileSync(join(h, '.bantamkit', 'update-check.json'), JSON.stringify({ checked_at: new Date().toISOString(), npm: { latest: '0.0.0' } }));
      writeFileSync(join(h, '.bantamkit', 'memory', 'facts', 'a-fact.md'), '---\nname: a-fact\ndescription: hook probe fact about saving memory\ntype: feedback\ncreated: 2026-01-01\n---\nbody text\n');
      mkdirSync(join(h, 'native'), { recursive: true });
      writeFileSync(join(h, 'native', 'MEMORY.md'), '# idx\n');
      mkdirSync(join(h, '.claude'), { recursive: true });
      writeFileSync(join(h, '.claude', 'settings.json'), JSON.stringify({ autoMemoryDirectory: join(dirname(h), homeAs.given, 'native') }));
    },
    // The payload's cwd is HOME as given, or (`cwd-on-disk/`) as the disk spells it.
    stdin: (r, h, given) => J({ hook_event_name: event, session_id: 's1', transcript_path: '', cwd: cwdAs === 'given' ? given : h, ...(event === 'SessionStart' ? { source: 'startup' } : {}) }),
    // The seeded update-check stamp moves with the clock; `updateProbe` is ruled different
    // (docs/porting.md: Python `node-only`, Node `fresh`) and masked here.
    mask: (text) => text.replace(/\\"checked_at\\":\\"[^\\"]*\\"/g, '<CHECKED_AT>').replace(/"updateProbe":"[^"]*"/g, '"updateProbe":"<RULED>"'),
  })))),
  // sameStore (J95-7's `hook_same_store` adapter row). Owner ruling G7-1 of 2026-12-10, landed in
  // J98-1: Node moves to a realpath compare (Python's answer, as v0.40.0): the project store
  // `<proj>/.bantamkit/memory`, a symlink to the profile store `~/.bantamkit/memory`, is one store
  // on both, so SessionStart injects the profile index and exports nothing into the host's
  // auto-memory directory. Was UNRULED (J95-D): Node compared `path.resolve` of both, called them
  // two stores and exported the PROFILE fact there (J95-F found that unsafe and did not land the
  // 2026-12-05 "as Node").
  {
    name: 'same-store/project-store-a-link-to-the-profile-store',
    agree: true,
    native: true,
    bed: repo,
    home: (h, r) => {
      mkdirSync(join(h, '.bantamkit', 'memory', 'facts'), { recursive: true });
      writeFileSync(join(h, '.bantamkit', 'update-check.json'), JSON.stringify({ checked_at: new Date().toISOString(), npm: { latest: '0.0.0' } }));
      writeFileSync(join(h, '.bantamkit', 'memory', 'facts', 'prof-fact.md'), '---\nname: prof-fact\ndescription: a profile fact about saving memory\ntype: user\ncreated: 2026-01-01\n---\nbody text\n');
      mkdirSync(join(h, 'native'), { recursive: true });
      writeFileSync(join(h, 'native', 'MEMORY.md'), '# idx\n');
      mkdirSync(join(h, '.claude'), { recursive: true });
      writeFileSync(join(h, '.claude', 'settings.json'), JSON.stringify({ autoMemoryDirectory: join(h, 'native') }));
      mkdirSync(join(r, 'Proj', '.bantamkit'), { recursive: true });
      symlinkSync(join(h, '.bantamkit', 'memory'), join(r, 'Proj', '.bantamkit', 'memory'));
    },
    stdin: (r) => J({ hook_event_name: 'SessionStart', session_id: 's1', transcript_path: '', cwd: join(r, 'Proj'), source: 'startup' }),
    // The seeded update-check stamp moves with the clock; `updateProbe` is ruled different.
    mask: (text) => text.replace(/\\"checked_at\\":\\"[^\\"]*\\"/g, '<CHECKED_AT>').replace(/"updateProbe":"[^"]*"/g, '"updateProbe":"<RULED>"'),
  },
];

// ================================================================================== the runs

function runSide(ctx, side, spec, bedRoot, home, homeDir) {
  const input = spec.stdin ? spec.stdin(bedRoot, homeDir, home) : Buffer.alloc(0);
  const cwd = spec.cwd ? spec.cwd(bedRoot, homeDir) : bedRoot;
  const extra = spec.env || {};
  if (side === 'py') {
    const env = { HOME: home, USERPROFILE: home, ...extra };
    for (const k of SCRUBBED) if (!(k in env)) env[k] = null;
    const a = ctx.runPython(CLI_REF, { argv: ['--hook'], cwd, env, timeout: 120, stdin: input.toString('base64') });
    if (a.error) throw new Error(`hooks_j95: cli_ref.py: ${a.error}`);
    return { exit: a.exit, stdout: Buffer.from(a.stdout || '', 'base64').toString('utf8') };
  }
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  for (const k of SCRUBBED) delete env[k];
  Object.assign(env, extra);
  const r = spawnSync(process.execPath, [join(ctx.runtimeTs, 'dist', 'cli.js'), '--hook'], { input, cwd, env, timeout: 120_000, maxBuffer: 1 << 26 });
  if (r.error) throw r.error;
  return { exit: r.status, stdout: (r.stdout || Buffer.alloc(0)).toString('utf8') };
}

function tree(dir, base = dir, out = {}) {
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir).sort()) {
    const p = join(dir, f);
    const rel = p.slice(base.length + 1);
    if (statSync(p).isDirectory()) tree(p, base, out);
    else if (rel !== join('hooks', 'hook-log.jsonl')) out[rel] = readFileSync(p).toString('utf8');
  }
  return out;
}

function observe(ctx, side, spec, bedRoot, given, home = given) {
  // `given` is HOME as the process receives it; `home` the directory as the disk spells it.
  const r = runSide(ctx, side, spec, bedRoot, given, home);
  const logf = join(home, '.bantamkit', 'hooks', 'hook-log.jsonl');
  const log = existsSync(logf)
    ? readFileSync(logf, 'utf8').split('\n').filter((l) => l.trim()).map((l) => {
        const o = JSON.parse(l);
        delete o.ts;
        delete o.ms;
        if (typeof o.error === 'string') {
          // Python: the traceback's last line; Node: the stack's first line. The class and message.
          const lines = o.error.split('\n').filter((x) => x.trim());
          o.error = side === 'py' ? lines[lines.length - 1] : lines[0];
        }
        if (o.event === 'parse-error') {
          // The input carries the bed path, so its size and digest move with the scratch dir: kept
          // as how far each is from the bytes actually sent.
          const sent = spec.stdin(bedRoot, home, given);
          o.bytesOver = o.bytes - sent.length;
          o.sha256IsOfTheInput = o.sha256 === createHash('sha256').update(sent).digest('hex');
          delete o.bytes;
          delete o.sha256;
        }
        return o;
      })
    : null;
  const ids = { [sha16(join(bedRoot, 'Proj'))]: '<ID Proj>', [sha16(join(bedRoot, 'proj'))]: '<ID proj>', [sha16(join(bedRoot, 'WT'))]: '<ID WT>' };
  const files = {};
  for (const [k, v] of Object.entries(tree(join(home, '.bantamkit')))) {
    const key = k.replace(/[0-9a-f]{16}/g, (m) => ids[m] || '<ID ?>');
    files[key] = k.startsWith('touch') ? v.replace(/"ts":"[^"]*"/g, '"ts":"<TS>"') : k.endsWith('git-probe.json') ? '<probe>' : v;
  }
  // The PostToolUse usage event (`~/.claude/tool-metrics/events.jsonl`; TOOL_METRICS_DIR is scrubbed).
  for (const [k, v] of Object.entries(tree(join(home, '.claude')))) files[`~claude/${k}`] = v.replace(/"ts":"[^"]*"/g, '"ts":"<TS>"');
  // J95-6: what the run left in the host's native memory directory, when the spec seeds one.
  if (spec.homeAs || spec.native) for (const [k, v] of Object.entries(tree(join(home, 'native')))) files[`~native/${k}`] = v;
  let text = JSON.stringify({ exit: r.exit, stdout: r.stdout, log, files });
  if (spec.mask) text = spec.mask(text);
  // The usage event's `project` is the cwd with `/`, `\\` and `:` turned into `-`: mask that spelling too.
  const slug = bedRoot.replace(/[\\/:]/g, '-');
  // J95-6: both spellings of a `homeAs` home are masked (the given one first: it may be the longer).
  for (const h of [given, given.normalize('NFC'), given.normalize('NFD'), home]) text = text.replaceAll(JSON.stringify(h).slice(1, -1), '<HOME>').replaceAll(h, '<HOME>');
  return JSON.parse(text.replaceAll(bedRoot, '<BED>').replaceAll(slug, '<BED-SLUG>'));
}

function caseInsensitiveDisk(dir) {
  mkdirSync(join(dir, 'CaseProbe'), { recursive: true });
  const yes = existsSync(join(dir, 'caseprobe'));
  rmSync(join(dir, 'CaseProbe'), { recursive: true, force: true });
  return yes;
}

/** The cases and notes for the `hooks` suite. */
export async function j95Suite(ctx) {
  const cases = [];
  const notes = [];
  if (process.platform === 'win32') {
    notes.push('J95-1: the hook-process specs are POSIX only and are withheld on win32');
    return { cases, notes };
  }
  const recordTo = ctx.options && ctx.options['j95-record'];
  const pins = recordTo ? {} : JSON.parse(readFileSync(PINS, 'utf8'));
  const recorded = {};
  const top = join(ctx.scratch, 'hooks-j95');
  mkdirSync(top, { recursive: true });
  const ci = caseInsensitiveDisk(top);
  let withheld = 0;
  for (const spec of SPECS) {
    if (spec.caseInsensitive && !ci) {
      withheld += 1;
      continue;
    }
    const root = join(top, spec.name.replace(/[^\w.-]+/g, '_'));
    const bedRoot = join(root, 'bed');
    rmSync(root, { recursive: true, force: true });
    mkdirSync(bedRoot, { recursive: true });
    if (spec.bed) spec.bed(bedRoot);
    cpSync(bedRoot, `${root}.pristine`, { recursive: true, verbatimSymlinks: true });
    const obs = {};
    for (const side of ['py', 'node']) {
      rmSync(bedRoot, { recursive: true, force: true });
      cpSync(`${root}.pristine`, bedRoot, { recursive: true, verbatimSymlinks: true });
      const home = join(root, `home-${side}`);
      rmSync(home, { recursive: true, force: true });
      mkdirSync(home, { recursive: true });
      // J95-6 `homeAs`: HOME is `given`, the disk holds `disk` (a case or normalisation variant).
      const homeDir = spec.homeAs ? join(home, spec.homeAs.disk) : home;
      const given = spec.homeAs ? join(home, spec.homeAs.given) : home;
      mkdirSync(homeDir, { recursive: true });
      if (spec.home) spec.home(homeDir, bedRoot);
      obs[side] = observe(ctx, side, spec, bedRoot, given, homeDir);
    }
    rmSync(root, { recursive: true, force: true });
    rmSync(`${root}.pristine`, { recursive: true, force: true });
    const label = `J95-1 ${spec.name}`;
    if (recordTo) {
      recorded[spec.name] = spec.agree ? { pin: obs.py } : { py: obs.py, nd: obs.node };
      continue;
    }
    const pin = pins[spec.name];
    if (!pin) throw new Error(`hooks_j95: no pin for ${spec.name} in ${PINS}`);
    if (spec.agree) {
      cases.push({ name: `${label}: the two runtimes agree`, kind: 'json', expected: obs.py, actual: obs.node });
      cases.push({ name: `${label}: the reference`, kind: 'json', expected: pin.pin, actual: obs.py });
      cases.push({ name: `${label}: the port`, kind: 'json', expected: pin.pin, actual: obs.node });
    } else {
      cases.push({ name: `${label}: ruling`, kind: 'json', expected: obs.py, actual: obs.node, ruling: (spec.ruled ? RULED_G7_2 : UNRULED) + spec.why });
      // A ruling proves only that the sides still differ: the rest of the run must agree.
      if (spec.ruled) cases.push({ name: `${label}: everything but the ruled text agrees`, kind: 'json', expected: spec.ruledMask(obs.py), actual: spec.ruledMask(obs.node) });
      cases.push({ name: `${label}: the reference`, kind: 'json', expected: pin.py, actual: obs.py });
      cases.push({ name: `${label}: the port`, kind: 'json', expected: pin.nd, actual: obs.node });
    }
  }
  if (recordTo) writeFileSync(recordTo, `${JSON.stringify(recorded, null, 1)}\n`);
  notes.push(
    `J95-1: ${SPECS.filter((s) => s.agree).length} agreeing, ${SPECS.filter((s) => s.ruled).length} RULED DIFFERENT (G7-2) and ${SPECS.filter((s) => !s.agree && !s.ruled).length} UNRULED DIVERGENCE hook-process specs` +
      ` (${cases.length} cases${withheld ? `, ${withheld} case-variant specs withheld: case-sensitive disk` : ''})`,
  );
  return { cases, notes };
}
