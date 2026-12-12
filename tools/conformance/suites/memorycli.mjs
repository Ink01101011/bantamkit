/**
 * memorycli — the operator lifecycle CLI as a PROCESS, `python -m bantamkit.memory` against
 * `bantamkit-memory`, on stdout, on stderr, on the exit code, AND on the store afterwards.
 *
 * WHY THIS SUITE EXISTS. `runtime-ts` grew a second `bin` so an operator holding an npx
 * install can `status`, `lint`, `compact`, `archived` and `restore`. That port was written
 * twice and measured by the person who wrote it. CLAUDE.md is explicit that this is not
 * enough: "A feature is not ported because someone wrote it twice; it is ported when
 * `node tools/conformance/run.mjs --all` compares the two answers and they match." This file
 * is that comparison, and it is the only thing in the repository that would NOTICE if either
 * half moved.
 *
 * THE PROPERTY, STATED SO IT CAN FAIL. For the same store contents and the same argv, the
 * two CLIs produce the same stdout, the same stderr, the same exit code AND the same
 * directory afterwards — after substituting `python -m bantamkit.memory` for
 * `bantamkit-memory`, and nothing else.
 *
 *
 * THE ONE SUBSTITUTION, AND WHY A RULING ALONE WOULD BE A LICENCE
 * --------------------------------------------------------------
 * `prog` cannot be the same string on the two sides: the reference's is a Python `-m`
 * invocation and a pure-npm install has no Python in it, while `bantamkit-memory` names a
 * console script CPython does not install. Two sentences move with it and MUST — `lint`'s
 * `try: … compact …` line and `compact`'s `restore one with: …` line each name a command for
 * the reader to run, and printing a `python -m` invocation to someone holding an npx install
 * is an instruction they cannot follow.
 *
 * A `ruling:` case proves the two sides DIFFER. It never proves either is right, and on its
 * own it is a licence for anything else in the same bytes to drift with it. So a ruling here
 * is meant to sit beside an unruled case that holds the rest of those bytes still. This suite
 * emits 29 rulings and ALL 29 HAVE ONE — the last family to get one was `help-top/w40` on
 * 2026-08-25; see its entry below for what it took and what was wrong before.
 *
 * THE COUNTS BELOW ARE PER-FAMILY SIZES, NOT CONSTANTS: each is `one per <declared thing>`,
 * and every one of them moved when `archive` was added (2026-09-05). They were stale before
 * that too — this block said 24 while the run printed 26, because the two feedback scenarios
 * added a remediation ruling each and nobody re-counted. All 29, by family:
 *
 *   - 14 `…/stderr-raw`, one per prog-bearing shape in `ARGV_SHAPES`. Companion: that
 *     shape's `…/stderr`, the same stream compared after the substitution.
 *   - 5 `…/w200/prog-line-raw`, one per help form — line 1 alone, where the usage line fits.
 *     Companion: the unruled `…/w200/usage-block`, which CONTAINS that line substituted.
 *   - 5 `…/w80/usage-block`, one per help form, carrying `HANGING_INDENT_RULING`. Companion:
 *     `…/w80/usage-block-compensated`, the reference re-run `DELTA` columns wider and
 *     dedented, which must match exactly and is what actually watches the wrap.
 *   - 4 `…/remediation-line-raw`, on `lint`'s `try: …` and `compact`'s `restore one with: …`,
 *     one per scenario that prints one. Companion: `…/remediation-line`, the same line
 *     substituted — and the whole sentence rides again inside the unruled `…/transcript` of
 *     every scenario that prints it.
 *   - 1 `help-top/w40/usage-block`, carrying `BRANCH_SPLIT_RULING`. Companion:
 *     `help-top/w40/usage-block-compensated`, added 2026-08-25 and built the same way as the
 *     w80 ones.
 *
 *     THIS ENTRY USED TO READ "NO COMPANION", and the reason given for that was wrong. It
 *     said no compensation could exist at 40 because the reference sits in argparse's FLAT
 *     branch there, where the indent no longer depends on prog, so widening the reference
 *     would over-correct. What that overlooks is that widening is what MOVES THE REFERENCE
 *     OUT OF THE FLAT BRANCH. The branch test is
 *     `len(prefix) + len(prog) <= 0.75 * (COLUMNS - 2)`, and COLUMNS is the term the
 *     compensation changes: at 40 the reference needs 33 columns against an allowance of
 *     0.75 * 38 = 28.5 and goes flat, and at 40 + DELTA = 50 it needs 33 against
 *     0.75 * 48 = 36 and hangs. So at the compensated width both sides are in the hanging
 *     branch — the branch where the compensation is EXACT — and the blocks match byte for
 *     byte. Verified by hand before the case was written, `COLUMNS=40` on the port against
 *     `COLUMNS=50` on the reference, substituted and dedented by DELTA.
 *
 *     The emission condition is now `ruling` rather than `width === 80`, which is the
 *     property that was actually wanted all along: a companion belongs wherever a ruling is.
 *     Before it, MEASURED over a run of this suite — every ruled case's node-side bytes
 *     against the union of every unruled case's — 23 rulings were covered whole and this
 *     one's 120 bytes were covered by NOTHING. `…/w40/body` begins at the first blank line
 *     and excludes the usage block by construction, so it never stood in.
 *
 *     `BRANCH_SPLIT_RULING`'s sibling argument still holds and is still worth keeping: at
 *     this same width the three SUB-PARSER forms are unruled and byte-identical, their
 *     longer progs putting both runtimes in the flat branch. That says the split is a BAND
 *     the top parser alone falls out of rather than a second rendering algorithm. It is now
 *     an argument standing beside a gate rather than in place of one.
 *
 * Everything else is UNRULED and compares the SAME bytes after the substitution — every
 * `…/stdout`, `…/stderr`, `…/body`, `…/transcript`, `…/tree`, `…/remediation-line` and
 * exit-code case. Those are what stop the drift.
 *
 * The substitution is applied to the reference side only, is a plain string replacement of
 * one literal, and is spelled once in `PY_PROG`/`NODE_PROG` below.
 *
 *
 * THE WRAP, WHICH IS A FUNCTION AND NOT A STRING
 * ----------------------------------------------
 * argparse's hanging indent is `len(prefix) + len(prog) + 1`, so a usage line long enough to
 * wrap wraps at a different column on each side even though both sides run the same
 * algorithm. MEASURED on this checkout, at every width from 40 to 120: the difference is 10
 * columns, exactly `PY_PROG.length - NODE_PROG.length`, and it is confined to the usage
 * BLOCK — the help body below it is prog-independent and is byte-identical at every width.
 *
 * Comparing only at a wide `COLUMNS` would leave the wrap watched by nothing at all. So the
 * matrix runs three widths and splits each help form in two:
 *
 *   COLUMNS=200 — the usage line fits. `usage-block` is UNRULED and must match.
 *   COLUMNS=80  — both sides take argparse's hanging-indent branch. `usage-block` is RULED
 *                 (31 columns against 41), and beside it `usage-block-compensated` is
 *                 UNRULED: the reference is re-run at `80 + DELTA`, which makes the width
 *                 available to the wrapped parts equal on the two sides, and its
 *                 continuation lines are dedented by `DELTA`. That case must MATCH, and it
 *                 is what actually watches the wrap: it goes red if either runtime changes
 *                 where it breaks, how it packs parts, or how deep it indents.
 *   COLUMNS=40  — narrow enough that `len(prefix) + len(prog) > 0.75 * (COLUMNS - 2)` and
 *                 argparse abandons the hanging indent, putting `prog` on its own line under
 *                 a 7-column indent. That branch is prog-INDEPENDENT, so the three
 *                 subcommand forms are UNRULED there and must match with no compensation at
 *                 all. `top` is RULED at 40 and only there, because 40 lands inside the band
 *                 where the short prog is still in the hanging branch and the long one is
 *                 not — the one place the two runtimes choose different LAYOUTS.
 *
 * The compensation is exact in the hanging branch and WRONG in the other one (there the
 * indent no longer depends on `prog`, so widening the reference over-corrects). That is why
 * it is applied at 80 and nowhere else, and why 40 is compared plainly instead.
 *
 * WHAT THIS LEAVES UNWATCHED: nothing between the widths. Three widths sample a step
 * function; a runtime that broke the wrap only at, say, 63 columns would pass here. The
 * `usage-block-compensated` case is what makes that unlikely rather than merely unmeasured —
 * it compares the whole wrapped block, not a boundary.
 *
 *
 * THREE DIFFERENCES C4 FOUND, AND WHAT THIS SUITE DOES WITH EACH
 * -------------------------------------------------------------
 * 1. A TRACEBACK IS NOT A PORTABLE ARTIFACT — HANDED BACK, FIXED, AND NOW COMPARED.
 *    `_cmd_status`, `_cmd_compact` and `_cmd_archived` used to catch nothing, so an
 *    unreadable `facts/` escaped `main` and CPython printed a traceback — carrying
 *    interpreter paths and line numbers — where the port printed `bantamkit-memory:
 *    <message>`. Both exited 1.
 *
 *    It was NOT RULED, because a ruling is the price of a DELIBERATE difference and this one
 *    was a defect in `runtime-py`: an operator CLI that answers a permission error with a
 *    stack trace is not a design decision anybody made. Ruling it would have enshrined it in
 *    `docs/porting.md` as intended behaviour and made the port's better answer the deviation.
 *    It was handed back, and `main` now catches `BantamError` — and nothing wider, so a bug
 *    in bantamkit is still a traceback — and prints `f"{_PROG}: {e}"` at exit 1.
 *
 *    So the exclusion is GONE with the reason for it. `…/stderr` below is UNRULED and
 *    compares the whole of stderr after the one substitution and the bed scrub, beside the
 *    exit code (the refusal bit: 1 on both), stdout (empty on both), the older
 *    `…/stderr-said-something`, and the tree, which is what proves neither side wrote to a
 *    store it could not read.
 *
 *    NO `stderr-raw` RULING SITS BESIDE IT, unlike the prog-bearing argv shapes. A ruling
 *    asserts the two sides DIFFER, and here they only differ where the platform actually
 *    refuses: `archived` reads `archive/`, never `facts/`, so it succeeds with empty stderr
 *    on both sides even on this one — and on Windows all three do. A ruling would be stale
 *    on every one of those, which is a failure reporting a platform rather than a drift.
 *    The prog is already pinned raw by `…/prog-line-raw` and `…/remediation-line-raw`.
 *
 * 2. CRLF — HANDED BACK, FIXED AT THE STREAM, AND WHAT REMAINS IS A DIFFERENT LAYER.
 *    `bantamkit/memory/__main__.py` used to print through plain `print()` onto streams opened
 *    with `newline=None`, so on Windows every line it emitted was CRLF while the port wrote
 *    LF. `fbcf7c8` fixed it, and NOT with the `sys.stdout.buffer` idiom `mcpreport` uses:
 *    `argparse` writes 19 of the 27 measured CRLFs into `sys.stdout`/`sys.stderr` BY NAME,
 *    from frames no call site in that module owns, so a sweep of the `print()` calls would
 *    have fixed 8 and left 19. `main()` reconfigures both streams to `newline="\n"` and
 *    `encoding="utf-8"` before `_parse_args` runs. The STREAMS now agree on every platform.
 *
 *    What is NOT fixed is the store's DISK writes, one layer down: `store.py`'s
 *    `_rebuild_index` and `_write_fact` still call `write_text` with `newline=None`, so on
 *    Windows `index.md` and every fact file the reference writes is CRLF where the port's is
 *    LF. Here that is carried by the `…/tree` cases, since `manifest` compares each file's
 *    BYTES rather than a digest — not by the transcripts any more. Still NOT NORMALISED, and
 *    that is still deliberate: `ref/cli_ref.py` states the rule for this directory — "NO
 *    NEWLINE NORMALISATION, and no text mode … a reference that decoded with universal
 *    newlines would erase the evidence either way it went". A second CLI suite that quietly
 *    normalised would contradict its sibling and hide a difference the operator can see.
 *    HANDED BACK as a `runtime-py` defect, not ruled. The sibling `store` suite measures the
 *    same class on a real Windows cell; see the note this suite prints for the run.
 *
 * 3. `os.rename` vs `pyReplace` IN `compact` — HANDED BACK, FIXED, NOW A WINDOWS-ONLY GUARD.
 *    The reference used to move an archived fact with `os.rename`, which raises
 *    `FileExistsError` on Windows when `archive/<name>.md` already exists and replaces
 *    silently on POSIX; the port replaced on both. `d239480` moved the reference onto
 *    `path.replace`, so the two now agree on both operating systems.
 *
 *    `compact re-archives over an existing archive entry` below STAYS, because it is the only
 *    fixture here that reaches an occupied `archive/<name>.md` during compaction — `restore`
 *    moves the archived copy OUT and so cannot build that state. But note what it can and
 *    cannot see: on POSIX `rename` and `replace` are indistinguishable over an occupied
 *    destination, so a regression back to `rename` would leave this case GREEN on this
 *    platform and redden only on a Windows cell. It is a Windows-only regression guard.
 *
 *
 * NOTHING TOUCHES A REAL STORE. `BANTAMKIT_MEMORY_DIR` outranks `--start` and the cwd walk in
 * `discover_project_store`, and this repository's own `.mcp.json` sets one — so it is deleted
 * on both sides, together with `COLUMNS`, `LINES` and `BANTAMKIT_ASSETS`. Every step runs
 * with an explicit `cwd` and `HOME` inside harness scratch, and every scenario materialises
 * its fixture TWICE, into `py/` and `node/`, so the two runtimes mutate their own copy and
 * the trees can be compared afterwards.
 */
import { spawnSync } from 'node:child_process';
import {
  accessSync,
  chmodSync,
  constants as fsConstants,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const name = 'memorycli';
export const summary = 'the `bantamkit-memory` operator CLI: streams, exit codes, and the store after';

const here = dirname(dirname(fileURLToPath(import.meta.url)));
const repoRoot = dirname(dirname(here));
const REF = join(here, 'ref', 'memorycli_ref.py');
const CLI = join(repoRoot, 'runtime-ts', 'dist', 'memory', 'cli.js');

/** The two spellings of the same command, and the only text this suite substitutes. */
const PY_PROG = 'python -m bantamkit.memory';
const NODE_PROG = 'bantamkit-memory';

/**
 * How much wider the reference's usage line starts out, in columns.
 *
 * Derived, not pasted: it is the whole reason a wrapped usage block differs, and the amount
 * by which the reference must be widened for the compensated comparison below to line up.
 */
const DELTA = PY_PROG.length - NODE_PROG.length;

/** Same list `memorycli_ref.py` scrubs. Kept literal on both sides so the two cannot drift. */
const SCRUBBED = ['COLUMNS', 'LINES', 'BANTAMKIT_ASSETS', 'BANTAMKIT_MEMORY_DIR'];

const unb64 = (s) => Buffer.from(s, 'base64');
const dec = (buf) => buf.toString('utf8');

// -------------------------------------------------------------------------------- the runs

/** Spawn the Node CLI the same way `memorycli_ref.py` spawns the Python one. */
function runNodeStep(step) {
  const env = { ...process.env };
  for (const key of SCRUBBED) delete env[key];
  for (const [key, value] of Object.entries(step.env ?? {})) {
    if (value === null) delete env[key];
    else env[key] = String(value);
  }
  const r = spawnSync(process.execPath, [CLI, ...(step.argv ?? [])], {
    input: '',
    cwd: step.cwd ?? repoRoot,
    env,
    timeout: 60_000,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.error && r.error.code !== 'ETIMEDOUT') throw r.error;
  return {
    stdout: r.stdout ?? Buffer.alloc(0),
    stderr: r.stderr ?? Buffer.alloc(0),
    exit: r.status,
    timedOut: r.signal !== null && r.status === null,
  };
}

const runNode = (steps) => steps.map(runNodeStep);

function runPy(ctx, steps) {
  const answer = ctx.runPython(REF, { steps, timeout: 60 });
  if (answer.error) throw new Error(`memorycli_ref.py: ${answer.error}`);
  return answer.steps.map((s) => ({
    stdout: unb64(s.stdout),
    stderr: unb64(s.stderr),
    exit: s.exit,
    timedOut: s.timedOut,
  }));
}

// ------------------------------------------------------------------------------ text tools

/** The substitution, and the only one. Applied to the REFERENCE side, never to the port's. */
const substitute = (text) => text.split(PY_PROG).join(NODE_PROG);

/**
 * Take the fixture's own bed out of a message before comparing.
 *
 * The two sides run in `py/` and `node/` under one scratch bed, and `status`, `compact` and
 * `archived` all PRINT the store root — so an un-scrubbed comparison would fail on the one
 * difference the harness itself created. The path is not dropped: it is replaced by a
 * marker, so a message naming the WRONG path still differs.
 */
const scrubBed = (text, bed) => text.split(bed).join('<BED>');

/** Lines up to the first blank one: argparse's usage block, however many lines it took. */
function usageBlock(text) {
  const lines = text.split('\n');
  const blank = lines.indexOf('');
  return `${lines.slice(0, blank < 0 ? lines.length : blank).join('\n')}\n`;
}

/** Everything from the first blank line on: the part of the help that `prog` cannot reach. */
function helpBody(text) {
  const lines = text.split('\n');
  const blank = lines.indexOf('');
  return blank < 0 ? '' : lines.slice(blank).join('\n');
}

/** Pull `n` columns off every CONTINUATION line, leaving line 1 alone. */
const dedent = (text, n) =>
  text
    .split('\n')
    .map((line, i) => (i > 0 && line.startsWith(' '.repeat(n)) ? line.slice(n) : line))
    .join('\n');

/** The one line that starts with `prefix`, or '' — how a remediation sentence is lifted out. */
const lineStartingWith = (text, prefix) =>
  text.split('\n').find((line) => line.startsWith(prefix)) ?? '';

// ------------------------------------------------------------------------------- the fixture

/**
 * Every path under `root`, with what it is and what it holds.
 *
 * Same shape as `store.mjs`'s walker and for the same reason: a port that answered correctly
 * while leaving an `.md.tmp` behind, or that archived a different file than it named, would
 * pass a stdout-only diff. Contents are base64 so `index.md` is compared byte for byte —
 * strictly more than the sha256 C4 compared, and it names the file that moved when it fails.
 */
function manifest(root) {
  const lines = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir);
    } catch (e) {
      lines.push(`${relative(root, dir) || '.'}\tUNREADABLE\t${e.code}`);
      return;
    }
    for (const entry of entries.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
      const full = join(dir, entry);
      const rel = relative(root, full);
      const st = lstatSync(full);
      if (st.isSymbolicLink()) lines.push(`${rel}\tlink\t${readlinkSync(full)}`);
      else if (st.isDirectory()) {
        lines.push(`${rel}\tdir`);
        walk(full);
      } else {
        const bytes = readFileSync(full);
        lines.push(`${rel}\tfile\t${bytes.length}\t${bytes.toString('base64')}`);
      }
    }
  };
  walk(root);
  return `${lines.join('\n')}\n`;
}

/** A fact file's bytes, spelled out so a fixture is bytes and not a call into the product. */
const factFile = (
  n,
  { description = `about ${n}`, type = 'project', created = '2026-08-01', body = `body of ${n}`, outcome, status } = {},
) =>
  `---\nname: ${n}\ndescription: ${description}\ntype: ${type}\n` +
  `created: '${created}'\nlast_recalled: null\nlinks: []\n` +
  (outcome ? `outcome: ${outcome}\n` : '') +
  (status ? `status: ${status}\n` : '') +
  `---\n\n${body}\n`;

/**
 * Four facts in which the two STALEST are `feedback`, so a purely temporal eviction order
 * archives the user's standing instructions first and the class-aware one cannot.
 *
 * The dates make the temporal answer unambiguous: nothing is ever recalled, so both sides
 * fall back to `created`, and `afb`/`bfb` (January) are older than `cpj`/`dpj` (August). Every
 * description is the same byte length; only the name and the type word vary, so each feedback
 * line is 62 bytes, each project line 61, and the index is 246.
 *
 * WHAT THIS FIXTURE DOES AND DOES NOT DO, corrected in review round 4 (M3 / I2-F3 == I3-F6).
 * The comment here used to claim that this fixture "is what makes the two compaction
 * scenarios below FAIL against a temporal-only key on BOTH runtimes rather than merely
 * differ". THAT CLAIM IS FALSE and was disproved by mutation, not by argument. Every case in
 * this suite is `expected` = Python's answer against `actual` = Node's (`run.mjs:32-36`), and
 * a differential comparator cannot see a change applied identically to both sides. Measured
 * on full copies of the tree with the class rank removed from BOTH runtimes
 * (`store.py::_eviction_key` -> temporal only, `store.ts` `rank` -> `() => 0`), rebuilt:
 *
 *     node tools/conformance/run.mjs --suite memorycli
 *       -> PASS: 210 cases, 26 ruled-different, 0 failures        # UNCHANGED, green
 *     the same mutant's CLIs on this fixture at budget 200:
 *       python archived afb.md bfb.md | node archived afb.md bfb.md   <-- feedback evicted
 *
 * So the defect the change exists to prevent — the user's standing instructions archived
 * first — was fully present in the mutant and this suite said PASS. What the SCENARIOS give
 * is a one-sided-drift detector, which is real and worth having.
 *
 * What makes the two scenarios fail against a temporal key on BOTH runtimes is the
 * `archived-names` LITERAL each of them now carries — the same pattern `wire.mjs:1538-1540`
 * already states for its own case, where a joint drift on both sides fails and not only a
 * divergence. The three `runtime-py/tests/test_memory.py` tests and the Node
 * `runtime-ts/test/store.test.mjs` cases I5 added at `e59f91f` hold it per runtime.
 */
const FEEDBACK_STALEST = {
  dirs: ['facts', 'archive'],
  files: {
    'facts/afb.md': factFile('afb', { description: 'a reasonably long description of afb', type: 'feedback', created: '2026-01-01' }),
    'facts/bfb.md': factFile('bfb', { description: 'a reasonably long description of bfb', type: 'feedback', created: '2026-01-02' }),
    'facts/cpj.md': factFile('cpj', { description: 'a reasonably long description of cpj', created: '2026-08-01' }),
    'facts/dpj.md': factFile('dpj', { description: 'a reasonably long description of dpj', created: '2026-08-02' }),
  },
};

/** Four facts with enough weight in the index that a budget can be set below it. */
const FOUR_FACTS = {
  dirs: ['facts', 'archive'],
  files: {
    'facts/alpha.md': factFile('alpha', { description: 'a reasonably long description of alpha' }),
    'facts/beta.md': factFile('beta', { description: 'a reasonably long description of beta', created: '2026-08-02' }),
    'facts/gamma.md': factFile('gamma', { description: 'a reasonably long description of gamma', created: '2026-08-03' }),
    'facts/delta.md': factFile('delta', { description: 'a reasonably long description of delta', created: '2026-08-04' }),
  },
};

/**
 * Three hand-edit fixtures for #121 and #122 (job65). `factFile` quotes `created`, as the
 * store does; these spell the frontmatter out because the whole point is what the store
 * would never have written.
 */
const handFact = (name, description, created, body) =>
  `---\nname: ${name}\ndescription: ${description}\ntype: project\n` +
  `created: ${created}\nlast_recalled: null\nlinks: []\n---\n\n${body}\n`;
/** Three written facts and one hand-edited `created: 2026-01-01` (unquoted, the stalest). */
const UNQUOTED_DATE = {
  dirs: ['facts', 'archive'],
  files: {
    'facts/f1.md': factFile('f1', { description: 'fact number one about topic one', created: '2026-10-11' }),
    'facts/f2.md': factFile('f2', { description: 'fact number two about topic two', created: '2026-10-12' }),
    'facts/f3.md': factFile('f3', { description: 'fact number three about topic three', created: '2026-10-13' }),
    'facts/hand-edit.md': handFact('hand-edit', 'hand edited fact', '2026-01-01', 'body h'),
  },
};
/** `stale.md` says `name: fresh-one` and is the stalest; `fresh-one.md` is the newest. */
const MISNAMED_FILE = {
  dirs: ['facts', 'archive'],
  files: {
    'facts/fresh-one.md': factFile('fresh-one', { description: 'the newest fact', created: '2026-10-01', body: 'NEW' }),
    'facts/keep-a.md': factFile('keep-a', { description: 'keep this one', created: '2026-10-02' }),
    'facts/stale.md': factFile('fresh-one', { description: 'the stalest fact', created: '2020-01-01', body: 'OLD' }),
  },
};
/**
 * The 0.36.2 lifecycle store (#219 #220 #221): one `error` and one `success` lesson, a
 * `status: done` project, a live project, a `feedback` fact whose description holds a
 * done-word (never a candidate by its words), and a memory-keeper file whose `metadata:`
 * block is the only place its type, outcome and status live.
 */
const LIFECYCLE = {
  dirs: ['facts', 'archive'],
  files: {
    'facts/bad-one.md': factFile('bad-one', { description: 'lesson about zeta failed', type: 'feedback', outcome: 'error' }),
    'facts/good-one.md': factFile('good-one', { description: 'lesson about zeta worked', type: 'feedback', outcome: 'success' }),
    'facts/p-done.md': factFile('p-done', { description: 'a finished thing', status: 'done' }),
    'facts/p-live.md': factFile('p-live', { description: 'a live thing' }),
    'facts/f-word.md': factFile('f-word', { description: 'close issues when done', type: 'feedback' }),
    'facts/old-keeper.md': `---\nname: old-keeper\ndescription: a memory-keeper lesson\nmetadata:\n  type: feedback\n  loop: error\n  status: done\n---\n\nbody\n`,
  },
};
/**
 * J73-6's review findings as fixtures: `created` shapes only CPython 3.11's `fromisoformat`
 * took (the reference aged them, the port did not), and a `type:` holding null beside a
 * nested `metadata.type` (0.36.1 read it with type None; the first alias draft skipped it as
 * malformed on both sides).
 */
const ODD_CREATED = {
  dirs: ['facts', 'archive'],
  files: {
    'facts/c-iso.md': factFile('c-iso', { description: 'an iso day', type: 'user', created: '2026-01-01' }),
    'facts/c-basic.md': factFile('c-basic', { description: 'a basic-format day', type: 'user', created: '20260101' }),
    'facts/c-week.md': factFile('c-week', { description: 'a week date', type: 'user', created: '2026-W01-1' }),
  },
};
const TYPE_NULL = {
  dirs: ['facts', 'archive'],
  files: {
    'facts/t.md': '---\nname: t\ndescription: a null type\ntype:\nmetadata:\n  type: feedback\n---\n\nbody\n',
  },
};
/** `seven.md` says `name: 7`: no `facts/7.md` exists for the old move to find. */
const NUMERIC_NAME = {
  dirs: ['facts', 'archive'],
  files: {
    'facts/seven.md': factFile('7', { description: 'a numeric name', created: '2020-01-01', body: 'OLD' }),
    'facts/keep-a.md': factFile('keep-a', { description: 'keep this one', created: '2026-10-02' }),
  },
};

function materialise(root, spec) {
  mkdirSync(root, { recursive: true });
  for (const dir of spec.dirs ?? []) mkdirSync(join(root, dir), { recursive: true });
  for (const [path, content] of Object.entries(spec.files ?? {})) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), Buffer.from(content, 'utf8'));
  }
  // `links` is the shape `store.mjs` and `recall-strings.mjs` already had and this suite did
  // not, which is why review round 5's dangling-symlink prediction had no CLI case: nothing
  // here could BUILD one. The target is written as given and is never created, so a target
  // that does not exist is exactly the fixture wanted — `Path.exists()` says absent,
  // `os.path.lexists` says present, and the guard between them is what register entry (z)
  // is about. On Windows this needs the developer-mode symlink privilege; where the call is
  // refused the scenario is SKIPPED by name rather than silently compared over a missing
  // file, and the note says so.
  for (const [path, target] of Object.entries(spec.links ?? {})) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    symlinkSync(target, join(root, path));
  }
}

/** Whether this host will let the suite create a symlink at all (Windows may not). */
function canSymlink(scratch) {
  const probe = join(scratch, 'symlink-probe');
  try {
    symlinkSync('nowhere-at-all', probe);
    rmSync(probe, { force: true });
    return true;
  } catch {
    return false;
  }
}

/**
 * Apply one fixture spec's modes to a bed, or put them back.
 *
 * platform-checked: BOTH BEDS GET THE SAME CALL FROM THE SAME SPEC — `applyModes` is invoked
 * once per side (`for (const side of ['py', 'node'])`) with one `spec`, so a platform that
 * ignores the mode removes the restriction from the reference's tree and the port's tree
 * identically. That is the property this suite's comparison rests on, and it holds on every
 * platform because it is a property of the harness rather than of the filesystem.
 *
 * WHAT IS NOT CLAIMED, and it is not claimed because it is not measured: whether the
 * resulting comparison still has teeth on Windows. It does not — an unrestricted bed answers
 * a question nobody asked — and this repository has no Windows run to show it with, because
 * Actions is off on this account. `recall-strings.mjs` shows the shape that would measure it:
 * a probe that tries the denied operation, and a `notes.push('NOT MEASURED: ...')` when the
 * mode was not honoured. Registered rather than written here, because a sentence asserting
 * Windows behaviour nobody has run is the thing this gate's own docstring warns about.
 */
const applyModes = (root, spec, on) => {
  for (const [path, mode] of Object.entries(spec.modes ?? {})) {
    chmodSync(join(root, path), on ? mode : 0o755);
  }
};

// ------------------------------------------------------------------------------- the matrix

/**
 * The five help forms. `restore` is here because it was the first sub-parser with a
 * positional, and a positional is rendered in a section the top parser's help does not have.
 *
 * `archive` is here because it is the SECOND, and because nothing else in this repository
 * compares its help at all. `help-top`'s body already carries the one-line subcommand entry,
 * but `archive -h` is a whole page — a usage line, a `positional arguments:` section, and the
 * three shared options — that the port had to render itself, and CLAUDE.md's gate is a
 * conformance case rather than the fact that someone wrote it twice. Its prog is
 * `bantamkit-memory archive`, exactly as long as `bantamkit-memory restore`, so it lands in
 * the same argparse branch as `restore` at every width here and is ruled in the same cell.
 */
const HELP_FORMS = [
  ['help-top', ['-h']],
  ['help-status', ['status', '-h']],
  ['help-compact', ['compact', '-h']],
  ['help-archive', ['archive', '-h']],
  ['help-restore', ['restore', '-h']],
];

const HELP_WIDTHS = [40, 80, 200];

/**
 * Which `(form, width)` cells are RULED to differ, and why each one is.
 *
 * Stated here rather than derived from what the run produced. A suite that decided at
 * runtime which cells to rule would re-baseline itself onto whatever the two sides currently
 * print, which is the failure mode `cli.mjs`'s pinned usage line exists to prevent. Getting
 * a cell wrong in either direction is caught: a ruling that matches fails as STALE, and an
 * unruled cell that differs fails as a mismatch.
 */
const HANGING_INDENT_RULING =
  'the usage line WRAPS at this width and argparse hangs its continuation at ' +
  '`len(prefix) + len(prog) + 1`, so the two runtimes indent to different columns — ' +
  `${'usage: '.length + NODE_PROG.length + 1} here against ` +
  `${'usage: '.length + PY_PROG.length + 1} there for the top parser, and the same ` +
  `${DELTA}-column offset on every sub-parser. Same algorithm, different input: prog. The ` +
  'unruled `usage-block-compensated` case beside this one re-runs the reference at ' +
  `COLUMNS + ${DELTA}, which equalises the width left for the wrapped parts, and requires the ` +
  'blocks to match exactly — so the ruling licenses the indent and nothing else.';

const BRANCH_SPLIT_RULING =
  'at this width the two runtimes take DIFFERENT argparse branches, and that is the whole ' +
  'difference. `_format_usage` keeps its hanging indent only while ' +
  '`len(prefix) + len(prog) <= 0.75 * (COLUMNS - 2)`; below that it puts prog on a line of ' +
  `its own under a 7-column indent. At COLUMNS=40 the port's ${NODE_PROG.length}-character ` +
  `prog is still inside the hanging branch and the reference's ${PY_PROG.length}-character ` +
  'one is not, so one prints a hanging block and the other prints a prog line plus a flat ' +
  'block. The three sub-parser forms are UNRULED at this same width — their longer progs put ' +
  'both runtimes in the flat branch, where the layout is prog-independent and must match ' +
  'byte for byte with no compensation at all. That pair is what says this is a band, not a ' +
  'second rendering algorithm.';

const RULED_USAGE = new Map([
  ['help-top@40', BRANCH_SPLIT_RULING],
  ['help-top@80', HANGING_INDENT_RULING],
  ['help-status@80', HANGING_INDENT_RULING],
  ['help-compact@80', HANGING_INDENT_RULING],
  // DECLARED, not observed: `bantamkit-memory archive` is 24 characters against the
  // reference's 34, the same pair of lengths as `restore`, so at 80 both sides are in the
  // hanging branch and indent to different columns, and at 40 both are in the flat branch and
  // must match with no compensation. If either half of that is wrong the run says so — a
  // ruling that matches fails as STALE and an unruled cell that differs fails as a mismatch.
  ['help-archive@80', HANGING_INDENT_RULING],
  ['help-restore@80', HANGING_INDENT_RULING],
]);

const PROG_LINE_RULING =
  'line 1 of a usage block NAMES THE COMMAND THE READER MUST TYPE, and the two operators ' +
  `type different things: \`${PY_PROG} …\` needs a CPython that a pure-npm install does not ` +
  `have, and \`${NODE_PROG}\` names a console script CPython does not install. There is no ` +
  'third spelling. This case is the pin on the substitution itself: it fails as a STALE ' +
  'RULING the moment either runtime stops spelling its own prog, and every other case in ' +
  'this suite compares the same bytes with the substitution applied.';

/**
 * argv lines that never reach a store: argparse refuses them, or `_open` does.
 *
 * `progBearing` says whether the refusal PRINTS the prog — every argparse error does, in the
 * usage block and again in the `…: error:` prefix, while `--store ''` is a `SystemExit` whose
 * message names no command. It decides whether a ruled raw case is added, and it is declared
 * rather than sniffed for the reason `RULED_USAGE` is.
 */
const ARGV_SHAPES = [
  ['no-subcommand', [], true],
  ['bad-choice', ['nope'], true],
  ['restore-missing-positional', ['restore'], true],
  // The mirror of the line above. `archive <name>` is the exact inverse of `restore <name>`,
  // so argparse refuses the two the same way and this is the case that says the port's
  // second positional is wired the same as its first — same sentence, same stream, exit 2.
  ['archive-missing-positional', ['archive'], true],
  ['budget-not-an-int', ['status', '--budget', 'notanint'], true],
  ['budget-zero', ['status', '--budget', '0'], true],
  ['budget-negative', ['status', '--budget', '-5'], true],
  // WAS `reserve-zero`, pinning `--reserve 0` REFUSED with `must be >= 1`. Issue #134 (job65)
  // outranks that pin: the tool schema says `minimum: 0` and `memory_compact` takes 0, so
  // both CLIs now accept it (`compact-with-reserve-zero` below) and the refusal shape moved
  // to the first value that is still refused, with the new `_nonnegative` sentence.
  ['reserve-negative', ['compact', '--reserve', '-1'], true],
  ['store-and-start', ['status', '--store', '/a', '--start', '/b'], true],
  ['ambiguous-abbreviation', ['status', '--st', '/a'], true],
  ['unrecognized-under-subcommand', ['status', '--nope'], true],
  ['unrecognized-before-subcommand', ['--nope', 'status'], true],
  ['leftover-after-subcommand', ['status', 'extra'], true],
  ['store-missing-value', ['status', '--store'], true],
  // The one refusal in this list that is NOT argparse's: `_open` raises `SystemExit` with a
  // sentence that names no command, so nothing here moves with prog and there is nothing to
  // rule. Exit 1, not 2, and that is the datum.
  ['store-empty-string', ['status', '--store', ''], false],
];

/**
 * The scenarios that touch a store. Each materialises its fixture TWICE and runs its steps
 * against its own copy, so the tree afterwards is comparable.
 *
 * `{BED}` in an argv element or a cwd is replaced by that side's own root. It is left
 * LITERAL in the transcript header, so the two transcripts carry the same command line.
 */
/** The tail every `merge` row that writes `zeta-pattern` shares. */
const MERGE_TAIL = ['--type', 'feedback', '--description', 'the zeta pattern', '--body', 'always zeta'];

function scenarios(symlinksWork) {
  const brokenFacts = (content) => ({ dirs: ['facts', 'archive'], files: { 'facts/bad.md': content } });
  const archived = (names) => ({
    dirs: ['facts', 'archive'],
    files: Object.fromEntries(names.map((n) => [`archive/${n}.md`, factFile(n)])),
  });
  return [
    // ---- status
    ['status-populated', FOUR_FACTS, [['status', '--store', '{BED}']]],
    ['status-empty-store', { dirs: ['facts', 'archive'] }, [['status', '--store', '{BED}']]],
    // No `facts/` and no `archive/`: `MemoryStore` creates them, and the tree case is what
    // says the two runtimes create the SAME two and nothing else.
    ['status-creates-a-missing-store', { dirs: [] }, [['status', '--store', '{BED}/nowhere']]],
    ['status-with-archive', { ...FOUR_FACTS, ...archived(['old-one', 'old-two']) }, [['status', '--store', '{BED}']]],

    // ---- lint
    ['lint-ok', FOUR_FACTS, [['lint', '--store', '{BED}']]],
    ['lint-over-budget', FOUR_FACTS, [['lint', '--store', '{BED}', '--budget', '100']], { remediation: '  try: ' }],
    // Three malformed shapes with three different sentences, all of them reached through
    // `MemoryValidationError`. A YAML shape whose PyYAML wording the codec deliberately does
    // not reproduce is left out on purpose: that divergence belongs to `store.mjs`, which
    // already rules it, and re-testing it here would rule the codec from the CLI's suite.
    ['lint-malformed-missing-key', brokenFacts('---\ndescription: d\ntype: project\nlinks: []\n---\n\nb\n'),
      [['lint', '--store', '{BED}']]],
    ['lint-malformed-not-a-mapping', brokenFacts('---\n- a\n- b\n---\n\nb\n'), [['lint', '--store', '{BED}']]],
    ['lint-malformed-no-frontmatter', brokenFacts('just a body\n'), [['lint', '--store', '{BED}']]],

    // ---- compact
    ['compact-nothing-to-archive', FOUR_FACTS, [['compact', '--store', '{BED}']]],
    ['compact-archives-the-stalest', FOUR_FACTS, [['compact', '--store', '{BED}', '--budget', '200']],
      { remediation: 'restore one with: ' }],
    ['compact-with-reserve', FOUR_FACTS, [['compact', '--store', '{BED}', '--budget', '300', '--reserve', '150']]],
    // `--reserve 0` is ACCEPTED and the target is the budget itself (#134, job65): the
    // 258-byte index against a 200-byte budget archives exactly the one stalest line (65) and
    // lands at 193. The exit code and the printed target are literals on each side below,
    // because a both-sides return to `_positive` would refuse identically and the transcript
    // differential would stay green. Mutation: `_positive` restored on both CLIs reddens
    // `compact-with-reserve-zero/exit-codes` and `/step-1-stdout-literal`; see J65-2's note.
    ['compact-with-reserve-zero', FOUR_FACTS,
      [['compact', '--store', '{BED}', '--budget', '200', '--reserve', '0'], ['status', '--store', '{BED}', '--budget', '200']],
      { remediation: 'restore one with: ', archived: ['alpha'], exits: [0, 0],
        stdoutLines: { 1: ['compacted 1 fact(s)', 'index: 258 -> 193 bytes (budget 200, target 200, reserve 0, headroom 7)'] } }],

    // ---- (#121, #122) the two hand-edit shapes compact now tolerates and lint names
    //
    // `created: 2026-01-01` UNQUOTED is a YAML date. Every file the store writes quotes it,
    // so this only ever reaches a store by hand, and until job65 it killed `compact` on
    // both runtimes (`'<' not supported between instances of 'datetime.date' and 'str'`,
    // exit 1 with a traceback) while `recall`, `save` and `lint` all accepted the store:
    // the one remedy the budget refusal names, dead on the store that named it. Both
    // runtimes now read the date as its `str()` and sort it with the strings; the hand
    // -edited fact is the stalest here and is the one that leaves. `archived` is a literal
    // so a both-sides return to the crash (which would agree on exit 1 and an empty
    // archive) stays red. The index is 216 bytes, so `--budget 215 --reserve 0` makes
    // exactly one line go, and the eviction order alone decides which.
    ['compact-with-an-unquoted-created-date', UNQUOTED_DATE,
      [['compact', '--store', '{BED}', '--budget', '215', '--reserve', '0'], ['archived', '--store', '{BED}']],
      { remediation: 'restore one with: ', archived: ['hand-edit'], exits: [0, 0] }],
    // `lint` is where the shape is NAMED: file, field, what it was read as, and the fix.
    // A typed sentence on each side, because the whole transcript is a differential.
    ['lint-names-an-unquoted-timestamp', UNQUOTED_DATE, [['lint', '--store', '{BED}']],
      { exits: [1], stderr: ["lint: FAIL — fact 'hand-edit' in hand-edit.md: created is the unquoted timestamp 2026-01-01, read as '2026-01-01'; quote it\n"] }],
    // `stale.md` whose frontmatter says `name: fresh-one` — the stalest fact by date, in a
    // file not named after it. Until job65 `compact` moved `facts/<name>.md`, i.e.
    // `fresh-one.md`, the NEWEST fact, and reported the stalest as gone. Now it moves the
    // file it read. The literals: `archive/` holds `stale` (not `fresh-one`), and
    // `facts/fresh-one.md` still carries its NEW body. The index is 134 bytes (47 + 41 + 47;
    // two lines share a name and are counted as two), so `--budget 133 --reserve 0` moves
    // exactly the stalest line.
    ['compact-archives-the-file-it-read-not-the-name', MISNAMED_FILE,
      [['compact', '--store', '{BED}', '--budget', '133', '--reserve', '0']],
      { remediation: 'restore one with: ', archived: ['stale'], exits: [0],
        files: { 'facts/fresh-one.md': factFile('fresh-one', { description: 'the newest fact', created: '2026-10-01', body: 'NEW' }) } }],
    // The variant that CRASHED: `name: 7` in `seven.md`. `facts/7.md` never existed, so the
    // move raised `FileNotFoundError` on both sides; now `seven.md` is what moves. The index
    // is 78 bytes (37 + 41), so `--budget 77 --reserve 0` moves exactly the stalest line.
    ['compact-with-a-numeric-name-in-a-misnamed-file', NUMERIC_NAME,
      [['compact', '--store', '{BED}', '--budget', '77', '--reserve', '0']],
      { remediation: 'restore one with: ', archived: ['seven'], exits: [0] }],
    ['lint-names-a-file-whose-name-is-not-the-facts', MISNAMED_FILE, [['lint', '--store', '{BED}']],
      { exits: [1], stderr: ["lint: FAIL — fact 'fresh-one' in stale.md: the file name does not match the fact name; rename the file to fresh-one.md or the fact to stale\n"] }],
    // The occupied-destination reach: `archive/alpha.md` is already there when `compact` moves
    // `facts/alpha.md` on top of it, and nothing else here builds that state. Both sides now
    // `replace`, so this is a REGRESSION GUARD rather than a live difference — and only on
    // Windows, where `rename` and `replace` part company. See the header.
    ['compact-re-archives-over-an-existing-entry',
      { ...FOUR_FACTS, files: { ...FOUR_FACTS.files, 'archive/alpha.md': factFile('alpha', { description: 'a STALE archived copy' }) } },
      [['compact', '--store', '{BED}', '--budget', '200']]],
    // A `feedback` fact is a standing instruction from the user: it holds until revoked and its
    // worth does not decay with time-since-last-recall, so the temporal key ranks that class
    // exactly backwards — the better an instruction is internalised, the less anything recalls
    // it, the staler it looks, and the sooner it is archived out of the index that is loaded at
    // session start. MEASURED on the real project store (index 21698 of a 24000-byte budget):
    // ONE auto-compaction archived 15 facts and 6 of them were `feedback`, three of those
    // loaded into that same session's profile. Both runtimes now exhaust every non-feedback
    // candidate first, and these two cases are the only thing in the repository that compares
    // the two eviction orders on a store where the feedback facts are the STALEST.
    //
    // Budget 200 over a 246-byte index: the default reserve is the largest line (62), so the
    // target is 138 and two lines must go. The temporal answer is [afb, bfb]; the answer that
    // holds the property is [cpj, dpj] — the project facts, in their own unchanged staleness
    // order, even though both are NEWER than either feedback fact.
    //
    // AMENDED (job46, J46-6). THE SENTENCE ABOVE DESCRIBES A DEFAULT THAT NO LONGER EXISTS,
    // and it stays because it is the record of what this case was measured against. The
    // default `reserve` is no longer "the largest line": since `87cc1f7` / `55575c3` it is
    // `(budget - undegraded_index_ceiling(budget)) + largest line`, which at budget 200 is
    // 21 + 62 = 83 and puts the target at 117 rather than 138. MEASURED on both CLIs on this
    // fixture: the default now archives `[cpj, dpj, afb]` — the same three names as the
    // sibling scenario below — so this case went RED on its `archived-names` literal at
    // `87cc1f7` (the reference alone; the two runtimes DIFFERED there, Python 3 names against
    // Node 2) and stayed red at `55575c3` with the two sides agreeing byte for byte.
    //
    // THE REPAIR IS AN EXPLICIT `--reserve 62`, NOT A BUMPED LITERAL, and the difference is
    // what the case still distinguishes. Bumping the literal to the three names would also be
    // green, and would make this scenario's answer IDENTICAL to
    // `compact-archives-feedback-once-nothing-else-is-left` below — the pair would stop
    // separating "the priority holds" from "the priority is not a veto", which is the only
    // thing the pair is for. An explicit reserve is what every other eviction-order node in
    // this repository already passes, for exactly this reason: it makes the case fail on
    // ORDER and never on reserve policy, and reserve policy now has its own cases in
    // `wire.mjs` (`index-band`) and `store.mjs` (the ceiling sweep). 62 is the largest index
    // line this fixture holds, so `--reserve 62` reproduces the pre-job46 default byte for
    // byte: `index: 246 -> 124 bytes (budget 200, target 138, reserve 62, headroom 76)` on
    // both CLIs, archiving `[cpj, dpj]`.
    ['compact-spares-feedback-until-the-other-classes-are-gone', FEEDBACK_STALEST,
      [['compact', '--store', '{BED}', '--budget', '200', '--reserve', '62'], ['status', '--store', '{BED}', '--budget', '200']],
      { remediation: 'restore one with: ', archived: ['cpj', 'dpj'] }],
    // The other side of the same rule: a PRIORITY is not a veto. `--budget 100 --reserve 1`
    // sets a target of 99, and archiving BOTH project facts only gets the index to 124, so
    // `afb` — the stalest feedback fact — goes too and compaction still lands at or below the
    // target. A rule that let the index sit over budget forever would be a worse defect than
    // the one being fixed. (`--reserve 0` was refused by both parsers when this was written;
    // since job65 (#134) it is accepted and `compact-with-reserve-zero` pins that. 1 is kept
    // here because the scenario is about the veto, not about the floor.)
    ['compact-archives-feedback-once-nothing-else-is-left', FEEDBACK_STALEST,
      [['compact', '--store', '{BED}', '--budget', '100', '--reserve', '1'], ['archived', '--store', '{BED}']],
      { remediation: 'restore one with: ', archived: ['afb', 'cpj', 'dpj'] }],

    // ---- archived
    ['archived-empty', FOUR_FACTS, [['archived', '--store', '{BED}']]],
    ['archived-populated', { ...FOUR_FACTS, ...archived(['old-one', 'old-two']) },
      [['archived', '--store', '{BED}']]],

    // ---- archive <name>: the door out, and the exact inverse of `restore <name>`
    //
    // Everything above moves a fact out by RANK — `compact` picks its own victims and stops
    // as soon as the index fits, so it can neither be pointed at one fact nor run at all on a
    // store already under budget. These SEVEN are the by-name direction, and they are new on
    // both runtimes in the same job (2026-09-05). Read them against the `restore` block
    // below: the same three shapes in the opposite direction, plus the one place the two
    // deliberately do NOT mirror, plus two name-validation shapes `restore` does not have.
    // Five when the block was written; review round 5 added `archive-invalid-name` and
    // `archive-traversal-name`, and strengthened two of the original five — each of those
    // three edits because a MUTATION showed the case as written could not see the property
    // it was named for. The counts on the two refusals below say which mutation.
    ['archive-ok', FOUR_FACTS, [['archive', 'alpha', '--store', '{BED}']], { archived: ['alpha'] }],
    // Out, listed, and back — the sequence the operator actually performs, over one store, so
    // the `archived` in step 2 reads what step 1 left and the `archived` in step 4 reads what
    // step 3 undid. `old-one` is archived from the start and is never named by any step: it
    // is what makes the closing literal `['old-one']` DISTINGUISHING rather than vacuous. An
    // empty archive dir is also what an untouched fixture has, so `[]` would pass whether or
    // not `restore` had done anything; `['old-one']` fails if alpha did not come back, and
    // fails the other way if the round trip took the bystander with it.
    //
    // THE CLOSING LITERAL ALONE IS STILL VACUOUS AGAINST JOINT DRIFT — review round 5, M4.
    // It describes the state AFTER a round trip, and a round trip that never happened leaves
    // the same state: with `archive` a no-op on BOTH runtimes, step 3's `restore` refuses
    // ("no archived fact 'alpha'"), the two transcripts agree because both sides refuse, and
    // `archive/` still ends `['old-one']`. MEASURED: both-sides no-op, `--suite memorycli`
    // stayed at 0 failures. What closes it is `archivedAt`, the same typed literal taken at
    // the MIDDLE of the sequence — step 2 must see `['alpha', 'old-one']`, which is a state
    // only a working `archive` produces and only a working `restore` undoes.
    ['archive-then-archived-then-restore',
      { ...FOUR_FACTS, files: { ...FOUR_FACTS.files, 'archive/old-one.md': factFile('old-one') } },
      [
        ['archive', 'alpha', '--store', '{BED}'],
        ['archived', '--store', '{BED}'],
        ['restore', 'alpha', '--store', '{BED}'],
        ['archived', '--store', '{BED}'],
        ['status', '--store', '{BED}'],
      ],
      { archived: ['old-one'], archivedAt: { 2: ['alpha', 'old-one'], 4: ['old-one'] } }],
    // Refusal 1, the mirror of `restore-no-such-name`: the name is in neither directory. The
    // sentence names `facts/` where restore's names `archive/`, and the bed scrub leaves the
    // rest of the path to be compared. The `[]` literal here is one-directional and says so:
    // it fails if a refused archive nevertheless put SOMETHING in `archive/` on either side,
    // and it cannot fail the other way because the fixture starts with nothing to remove.
    ['archive-no-such-name', FOUR_FACTS, [['archive', 'nope', '--store', '{BED}']], { archived: [] }],
    // Refusal 2, and the fixture is the whole point of the case. The second guard fires when
    // `archive/<name>.md` is ALREADY THERE, and an ordinarily-archived fact cannot reach it —
    // it has already left `facts/`, so it trips the first guard instead. The only state that
    // reaches the second is the same name present in BOTH directories at once, which nothing
    // this CLI can do builds: it has to be materialised. The stale archived copy differs from
    // the fact in `facts/` by one description byte-run, so the tree case afterwards says
    // which of the two survived and not merely that one did.
    //
    // AND THE NAME LITERAL ALONE COULD NOT SAY THAT — review round 5, M3. `['alpha']` is what
    // a refusal leaves AND what an overwrite leaves: the guard's whole job is to stop the
    // live fact being renamed on top of the stale archived copy, and both outcomes put a file
    // called `alpha.md` in `archive/`. MEASURED: with the guard deleted from BOTH runtimes
    // the mutant destroys the stale copy on both sides and `--suite memorycli` stayed at 0
    // failures — the `/tree` case compares Python to Node and both had been mutated the same
    // way. `files` below is the typed literal that separates them: the CONTENT of
    // `archive/alpha.md` afterwards, which is the fixture's bytes if the guard held and the
    // live fact's bytes if it did not.
    ['archive-already-archived',
      { ...FOUR_FACTS,
        files: { ...FOUR_FACTS.files, 'archive/alpha.md': factFile('alpha', { description: 'a STALE archived copy' }) } },
      [['archive', 'alpha', '--store', '{BED}'], ['archived', '--store', '{BED}']],
      { archived: ['alpha'],
        files: {
          'archive/alpha.md': factFile('alpha', { description: 'a STALE archived copy' }),
          'facts/alpha.md': factFile('alpha', { description: 'a reasonably long description of alpha' }),
        } }],
    // Refusal 3, added by review round 5 (L8): `NAME_RE` is now enforced HERE and not only on
    // `save`, because `archive` is the direction that CREATES the archive-side filename.
    // MEASURED on macOS before the check, on both runtimes: `archive ALPHA` against a live
    // `facts/alpha.md` exited 0 and left `archive/ALPHA.md` whose frontmatter says
    // `name: alpha` — the case-insensitive filesystem matched the source and nothing asked
    // the store's naming rule about the destination. The same argv on a case-sensitive
    // filesystem refused with "no fact", so ONE command meant two things on two filesystems.
    // It now refuses with the same sentence `save` prints, everywhere, on both runtimes.
    ['archive-invalid-name', FOUR_FACTS,
      [['archive', 'ALPHA', '--store', '{BED}'], ['archived', '--store', '{BED}']],
      { archived: [] }],
    // Traversal was NEVER the hole — `..`, an absolute path and `sub/alpha` all refused
    // identically on both runtimes before L8, because `facts/<name>.md` is simply not there.
    // The case is here anyway: they refuse for a different REASON now, and a suite that only
    // pinned the case-fold shape would not notice if one runtime kept the old sentence.
    ['archive-traversal-name', FOUR_FACTS,
      [['archive', '../alpha', '--store', '{BED}'], ['archive', 'sub/alpha', '--store', '{BED}']],
      { archived: [] }],
    // THE ONE PLACE THE INVERSE IS NOT A MIRROR. `restore-over-budget` below refuses at
    // exit 1 because bringing a line back can push the index over; archiving REMOVES a line,
    // so the same guard could not fail and neither runtime runs it. This is that decision as
    // a case rather than as a docstring: the index here is 246 bytes, the budget asked for is
    // 100, archiving `alpha` leaves it at 185 — still far over — and both sides print the
    // success line with `185/100` in it and exit 0. A runtime that grew a budget check in
    // this direction would redden here.
    ['archive-does-not-check-the-budget', FOUR_FACTS,
      [['archive', 'alpha', '--store', '{BED}', '--budget', '100']], { archived: ['alpha'] }],

    // ---- (y) the two entrances where an OS exception used to reach the operator
    //
    // `docs/roadmap-toolbox.md` row 8 (y). Both `archive` and `restore` had two places where
    // the platform can refuse mid-command, and neither runtime caught it: CPython printed a
    // `Traceback (most recent call last)` carrying interpreter paths and line numbers where
    // Node printed a `node:fs`/`pyfs.js` stack ending in `PyOSError`. Both exited 1, so only
    // the TEXT differed — which is why the register asked for one sentence and one exit code
    // rather than a ruling.
    //
    // NOT ROWS IN `UNREADABLE_SCENARIOS`, and the reason is worth writing down because that
    // is where the register pointed. That table denies ONE directory at `0o000` and runs one
    // argv over it; neither of these shapes is that. The first needs `archive/` WRITE-denied
    // but still readable (`0o555`) so both guards PASS and the MOVE is what fails — at
    // `0o000` the first guard's stat is refused instead and the command never reaches the
    // move, which is the row `unreadable-archive-archive` already covers. The second needs
    // `index.md` to be a DIRECTORY, which is not a mode at all.
    //
    // MEASURED 2026-09-06 on macOS, all three, both runtimes: the same sentence to stderr and
    // exit 1, and the store unchanged — `archived-names` and `/tree` are what say the last
    // part, and for the `index.md` rows they say it about a ROLLBACK, because there the move
    // succeeded and `_rebuild_index` is what raised.
    //
    // `0o555` and not `0o500`: the directory must stay LISTABLE, because `_cmd_archive`
    // prints the index size afterwards and a mode that also denied reading would refuse
    // somewhere else and prove a different thing.
    ['archive-into-a-write-denied-archive-directory',
      { ...FOUR_FACTS, modes: { archive: 0o555 } },
      [['archive', 'alpha', '--store', '{BED}']],
      { archived: [],
        stderr: ["archive failed: a filesystem error stopped the move of 'alpha'; nothing under <BED> changed\n"],
        exits: [1] }],
    // The second entrance, on `archive`: the move SUCCEEDS and `_rebuild_index` is refused,
    // so what this pins is the rollback as much as the sentence. `alpha` must be back in
    // `facts/` and `archive/` must hold only the fact the fixture put there.
    ['archive-with-index-md-a-directory',
      { dirs: ['facts', 'archive', 'index.md'],
        files: { ...FOUR_FACTS.files, 'archive/old-one.md': factFile('old-one') } },
      [['archive', 'alpha', '--store', '{BED}']],
      { archived: ['old-one'],
        stderr: ["archive failed: a filesystem error stopped the move of 'alpha'; nothing under <BED> changed\n"],
        exits: [1] }],
    // The same entrance on `restore`, which is where it was NEWLY reachable: `restore`'s
    // final `_rebuild_index()` used to run outside the method's own `try`, so a failure there
    // left the fact moved out of `archive/` and into `facts/` with nothing putting it back.
    // The literals below are that rollback: `back` is in `archive/` afterwards and `facts/`
    // holds only `keep`.
    ['restore-with-index-md-a-directory',
      { dirs: ['facts', 'archive', 'index.md'],
        files: { 'facts/keep.md': factFile('keep'), 'archive/back.md': factFile('back') } },
      [['restore', 'back', '--store', '{BED}']],
      { archived: ['back'],
        stderr: ["restore failed: a filesystem error stopped the move of 'back'; nothing under <BED> changed\n"],
        exits: [1],
        files: { 'archive/back.md': factFile('back') } }],

    // ---- restore
    ['restore-ok', { dirs: ['facts', 'archive'], files: { 'facts/keep.md': factFile('keep'), 'archive/back.md': factFile('back') } },
      [['restore', 'back', '--store', '{BED}']]],
    ['restore-no-such-name', { ...FOUR_FACTS, ...archived(['old-one']) }, [['restore', 'nope', '--store', '{BED}']]],
    ['restore-over-budget', { dirs: ['facts', 'archive'], files: { 'facts/keep.md': factFile('keep'), 'archive/back.md': factFile('back') } },
      [['restore', 'back', '--store', '{BED}', '--budget', '40']]],
    // `--` ends option parsing, so the NAME is `--weird`. Nothing here names a command, so
    // the two outputs are identical with no substitution at all — which the unruled
    // transcript case says on its own.
    ['restore-name-after-double-dash', { dirs: ['facts', 'archive'] },
      [['restore', '--store', '{BED}', '--', '--weird']]],

    // ---- (z) `restore` validates the name it is handed, and its guard sees a dangling link
    //
    // `docs/roadmap-toolbox.md` row 8 (z), the mirror of the two holes review round 5 closed
    // on `archive` (L8 and H1) one directory over. Deliberately shaped like
    // `archive-invalid-name` / `archive-traversal-name` above, because the property is that
    // the two directions now refuse in the SAME sentence: `restore` builds `facts/<name>.md`
    // and `facts/` is the directory a bad name can plant a file in that no other command can
    // name back out.
    //
    // MEASURED 2026-09-06 on both runtimes: `restore failed: invalid name 'BACK'; must match
    // ^[a-z0-9][a-z0-9-]*$`, exit 1, `archive/` untouched.
    ['restore-invalid-name',
      { dirs: ['facts', 'archive'], files: { 'facts/keep.md': factFile('keep'), 'archive/back.md': factFile('back') } },
      [['restore', 'BACK', '--store', '{BED}']],
      { archived: ['back'],
        stderr: ["restore failed: invalid name 'BACK'; must match ^[a-z0-9][a-z0-9-]*$\n"],
        exits: [1] }],
    // Traversal was never the hole here either — `archive/../back.md` is simply not there —
    // and the case is here for the same reason its `archive` twin is: the REASON changed, and
    // a suite that only pinned the case-fold shape would not notice one runtime keeping the
    // old "no archived fact" sentence.
    ['restore-traversal-name',
      { dirs: ['facts', 'archive'], files: { 'facts/keep.md': factFile('keep'), 'archive/back.md': factFile('back') } },
      [['restore', '../back', '--store', '{BED}'], ['restore', 'sub/back', '--store', '{BED}']],
      { archived: ['back'],
        stderr: [
          "restore failed: invalid name '../back'; must match ^[a-z0-9][a-z0-9-]*$\n",
          "restore failed: invalid name 'sub/back'; must match ^[a-z0-9][a-z0-9-]*$\n",
        ],
        exits: [1, 1] }],
    // THE DANGLING SYMLINK, which is the half of (z) neither runtime answered the same way
    // and neither answered accurately. `restore`'s destination guard is `Path.exists()`,
    // which FOLLOWS symlinks, so `facts/back.md -> ../nowhere/gone.md` reports ABSENT and the
    // "already live" refusal is skipped. What happened next differed by runtime: `runtime-py`
    // reached `_facts()`'s pre-read, which lists the entry, calls `read_text()` on it and
    // raises a bare `FileNotFoundError` — dressed up by (y)'s new catch as "a filesystem
    // error stopped the move", true about nothing changing and false about a move having been
    // attempted; `runtime-ts` added its own `lexists` check and answered "is already live",
    // false of a link that resolves to nothing. Two runtimes, two reasons, two sentences.
    // Both now refuse BEFORE the pre-read with one sentence naming what is actually there.
    //
    // The `/tree` case is what says the link SURVIVED: a refusal that had replaced it would
    // leave a regular file at `facts/back.md`, and `manifest()` records links as `link\t<target>`.
    ...(symlinksWork
      ? [[
          'restore-over-a-dangling-symlink',
          { dirs: ['facts', 'archive'],
            files: { 'facts/keep.md': factFile('keep'), 'archive/back.md': factFile('back') },
            links: { 'facts/back.md': '../nowhere/gone.md' } },
          [['restore', 'back', '--store', '{BED}']],
          { archived: ['back'],
            stderr: ['restore failed: facts/back.md already exists but cannot be read as a fact; refusing to restore over it\n'],
            exits: [1] },
        ]]
      : []),

    // ---- store selection
    ['start-walks-up-to-a-store',
      { dirs: ['proj/.bantamkit/memory/facts', 'proj/.bantamkit/memory/archive', 'proj/sub/deep'],
        files: { 'proj/.bantamkit/memory/facts/found.md': factFile('found') } },
      [['status', '--start', '{BED}/proj/sub/deep']]],
    ['start-designates-when-nothing-is-found', { dirs: ['empty'] }, [['status', '--start', '{BED}/empty']]],
    // No `--store` and no `--start`: the walk starts at the cwd. This is the ONLY scenario
    // that exercises the default, and it is the one an operator actually types.
    ['discovery-from-the-cwd',
      { dirs: ['proj/.bantamkit/memory/facts', 'proj/.bantamkit/memory/archive', 'proj/sub'],
        files: { 'proj/.bantamkit/memory/facts/found.md': factFile('found') } },
      [{ argv: ['status'], cwd: '{BED}/proj/sub' }]],

    // ---- list, candidates, merge (0.36.2, #219 #220 #221). Every row carries a typed literal
    // beside the differential: `stdoutAll` (the step's whole stdout), `treeUnchanged` (the
    // bed against a fresh copy of its fixture), `refusal` (stderr past the prog), `archived`.
    ['list-all', LIFECYCLE, [['list', '--store', '{BED}']], { stdoutAll: { 1: [
      'facts: 6 (<BED>/facts)',
      'bad-one\tfeedback\terror\tactive\tlesson about zeta failed',
      'f-word\tfeedback\t-\tactive\tclose issues when done',
      'good-one\tfeedback\tsuccess\tactive\tlesson about zeta worked',
      'old-keeper\tfeedback\terror\tdone\ta memory-keeper lesson',
      'p-done\tproject\t-\tdone\ta finished thing',
      'p-live\tproject\t-\tactive\ta live thing',
    ] }, treeUnchanged: true }],
    ['list-outcome-error', LIFECYCLE, [['list', '--outcome', 'error', '--store', '{BED}']],
      { stdoutAll: { 1: ['facts: 2 (<BED>/facts)', 'bad-one\tfeedback\terror\tactive\tlesson about zeta failed', 'old-keeper\tfeedback\terror\tdone\ta memory-keeper lesson'] } }],
    ['list-outcome-success', LIFECYCLE, [['list', '--outcome', 'success', '--store', '{BED}']],
      { stdoutAll: { 1: ['facts: 1 (<BED>/facts)', 'good-one\tfeedback\tsuccess\tactive\tlesson about zeta worked'] } }],
    ['list-type-status', LIFECYCLE, [['list', '--type', 'project', '--status', 'active', '--store', '{BED}']],
      { stdoutAll: { 1: ['facts: 1 (<BED>/facts)', 'p-live\tproject\t-\tactive\ta live thing'] } }],
    ['list-bad-filter', LIFECYCLE, [['list', '--outcome', 'meh', '--store', '{BED}']], { exits: [2] }],
    ['list-type-null', TYPE_NULL, [['list', '--store', '{BED}']],
      { stdoutAll: { 1: ['facts: 1 (<BED>/facts)', 't\tNone\t-\tactive\ta null type'] } }],
    ['candidates-dry', LIFECYCLE, [['candidates', '--store', '{BED}'], ['archived', '--store', '{BED}']],
      { archived: [], treeUnchanged: true, stdoutAll: { 1: ['archive candidates: 2 (<BED>/facts)', 'old-keeper\tstatus: done\ta memory-keeper lesson', 'p-done\tstatus: done\ta finished thing', 'dry run; rerun with --apply to archive these 2'] } }],
    ['candidates-apply', LIFECYCLE, [['candidates', '--apply', '--store', '{BED}'], ['status', '--store', '{BED}']],
      { archived: ['old-keeper', 'p-done'], exits: [0, 0] }],
    ['candidates-apply-stops-midway', { ...LIFECYCLE, files: { ...LIFECYCLE.files, 'archive/p-done.md': factFile('p-done', { description: 'an older archived copy' }) } },
      [['candidates', '--apply', '--store', '{BED}']],
      { archived: ['old-keeper', 'p-done'], exits: [1],
        refusal: ["candidates failed at 'p-done': fact 'p-done' is already archived; refusing to overwrite it; 1 already archived\n"],
        files: { 'facts/p-done.md': factFile('p-done', { description: 'a finished thing', status: 'done' }) } }],
    ['candidates-odd-created', ODD_CREATED, [['candidates', '--older-than', '3', '--store', '{BED}']],
      { stdoutAll: { 1: ['archive candidates: 1 (<BED>/facts)', 'c-iso\tolder than 3d (created 2026-01-01)\tan iso day', 'dry run; rerun with --apply to archive these 1'] } }],
    ['merge-dry', LIFECYCLE, [['merge', '--names', 'bad-one', 'good-one', 'f-word', '--name', 'zeta-pattern', ...MERGE_TAIL, '--store', '{BED}']],
      { archived: [], treeUnchanged: true }],
    ['merge-apply-then-restore', LIFECYCLE, [
      ['merge', '--names', 'bad-one', 'good-one', 'f-word', '--name', 'zeta-pattern', ...MERGE_TAIL, '--apply', '--store', '{BED}'],
      ['archived', '--store', '{BED}'],
      ['restore', 'good-one', '--store', '{BED}'],
      ['list', '--store', '{BED}'],
    ], { archived: ['bad-one', 'f-word'], archivedAt: { 2: ['bad-one', 'f-word', 'good-one'] }, exits: [0, 0, 0, 0] }],
    // The J73-6 defect: the new description is bad-one's own, so `save`'s duplicate check
    // against the (still live) originals answered `duplicate` unwritten, and the originals
    // were archived anyway under `merged 2`. Literal: the new fact's file exists.
    ['merge-apply-resembling-originals', LIFECYCLE, [
      ['merge', '--names', 'bad-one', 'good-one', '--name', 'zeta-lesson', '--type', 'feedback', '--description', 'lesson about zeta failed', '--body', 'z', '--apply', '--store', '{BED}'],
    ], { archived: ['bad-one', 'good-one'], exits: [0], factsPresent: ['zeta-lesson'] }],
    ['merge-refuses-duplicate', LIFECYCLE, [
      ['merge', '--names', 'bad-one', 'good-one', '--name', 'live-two', '--type', 'project', '--description', 'a live thing', '--body', 'b', '--store', '{BED}'],
      ['merge', '--names', 'bad-one', 'good-one', '--name', 'live-two', '--type', 'project', '--description', 'a live thing', '--body', 'b', '--apply', '--store', '{BED}'],
    ], { archived: [], exits: [1, 1], treeUnchanged: true,
      refusal: ["cannot merge into 'live-two': it duplicates the live fact 'p-live'\n", "cannot merge into 'live-two': it duplicates the live fact 'p-live'\n"] }],
    ['merge-refuses-missing', LIFECYCLE, [['merge', '--names', 'bad-one', 'nope', '--name', 'x', '--type', 'feedback', '--description', 'd', '--body', 'b', '--store', '{BED}']],
      { archived: [], exits: [1], refusal: ['merge needs at least two distinct live facts; missing: nope\n'] }],
    ['merge-refuses-one-name-twice', LIFECYCLE, [['merge', '--names', 'bad-one', 'bad-one', '--name', 'x', '--type', 'feedback', '--description', 'd', '--body', 'b', '--apply', '--store', '{BED}']],
      { archived: [], exits: [1], refusal: ['merge needs at least two distinct live facts; missing: none\n'] }],
    ['merge-refuses-existing-target', LIFECYCLE, [['merge', '--names', 'bad-one', 'good-one', '--name', 'p-live', '--type', 'feedback', '--description', 'd', '--body', 'b', '--store', '{BED}']],
      { archived: [], exits: [1], refusal: ["cannot merge into 'p-live': a fact of that name exists\n"] }],
    ['merge-refuses-a-consumed-target', LIFECYCLE, [['merge', '--names', 'bad-one', 'good-one', '--name', 'good-one', '--type', 'feedback', '--description', 'd', '--body', 'b', '--apply', '--store', '{BED}']],
      { archived: [], exits: [1], refusal: ["cannot merge into 'good-one': it is one of the facts being merged\n"] }],
    ['merge-refuses-outcome-on-reference', LIFECYCLE, [['merge', '--names', 'bad-one', 'good-one', '--name', 'r-new', '--type', 'reference', '--description', 'd', '--body', 'b', '--outcome', 'error', '--apply', '--store', '{BED}']],
      { archived: [], exits: [1], refusal: ["invalid outcome 'error' for type 'reference'; outcome is only for feedback and project facts\n"] }],
    // Over budget at the save: the order guarantee (save BEFORE any archive) is what leaves
    // every original live. The budget sits between the index now and the index with the new
    // line (299 bytes before, 241 after the merge, ~349 at the save), so only the save trips it.
    ['merge-budget-refusal-archives-nothing', LIFECYCLE, [
      ['merge', '--names', 'bad-one', 'good-one', '--name', 'zeta-pattern', ...MERGE_TAIL, '--apply', '--budget', '320', '--store', '{BED}'],
    ], { archived: [], exits: [1], factsAbsent: ['zeta-pattern'] }],

    // ---- the sequence, over one store
    //
    // C4 ran thirteen mutations by hand and reported an identical tree at the end. That was
    // evidence about C4's run; this is the thing that would NOTICE if it stopped being true.
    // Every step's stdout, stderr and exit code is in the transcript, so a divergence at
    // step 4 is not hidden by agreement at step 13, and the tree case compares what the two
    // sequences LEFT — including `index.md`, byte for byte.
    ['thirteen-step-lifecycle', FOUR_FACTS, [
      ['status', '--store', '{BED}'],
      ['lint', '--store', '{BED}', '--budget', '100'],
      ['compact', '--store', '{BED}', '--budget', '200'],
      ['status', '--store', '{BED}'],
      ['archived', '--store', '{BED}'],
      ['lint', '--store', '{BED}', '--budget', '200'],
      ['restore', 'alpha', '--store', '{BED}', '--budget', '150'],
      ['restore', 'alpha', '--store', '{BED}', '--budget', '400'],
      ['archived', '--store', '{BED}'],
      ['status', '--store', '{BED}', '--budget', '400'],
      ['restore', 'nope', '--store', '{BED}'],
      ['compact', '--store', '{BED}', '--budget', '400'],
      ['lint', '--store', '{BED}', '--budget', '400'],
    ]],
  ];
}

/**
 * The commands run over a store the platform will not let them read.
 *
 * WAS three: `facts/` at 0o000, and each of `status`, `compact`, `archived` run over it. The
 * reference printed a traceback where the port printed one line; both exited 1. That defect
 * was handed back and fixed, so NOTHING here is out of the matrix any more — stdout, stderr,
 * the exit code and the tree are all compared, and all of them unruled.
 *
 * NOW FIVE, and the two new rows are `archive` — review round 5, H2. `archive` introduced two
 * new "I was not allowed to look" sentences, `_FACT_UNREACHABLE` and
 * `_ARCHIVE_DESTINATION_UNREACHABLE`, spelled by hand in `store.py` and again in `store.ts`.
 * They are the halves of `restore`'s pair with the SIDES SWAPPED — each names the directory
 * the fact is still on when the stat is refused — so a copy-paste that kept restore's wording
 * would be wrong in a way only a reader would catch. NOTHING referenced either string:
 * MEASURED by corrupting BOTH of them in the Node build, after which `--all` still printed
 * 0 failures. These two rows are what reaches them, one per side of the move:
 *
 *   - `facts/` at 0o000 and `archive a` -> the first guard's stat of `facts/a.md` is refused
 *     -> `_FACT_UNREACHABLE`.
 *   - `archive/` at 0o000 and `archive a` -> the first guard passes on a readable `facts/`
 *     and the SECOND guard's stat of `archive/a.md` is refused ->
 *     `_ARCHIVE_DESTINATION_UNREACHABLE`. `facts/a.md` must be there for this to be reached
 *     at all, which is why this row carries its own fixture rather than sharing the one above.
 *
 * Only `status`, `compact` and the two `archive` rows actually reach a refusal: `archived`
 * lists `archive/`, which its fixture leaves readable, so it exits 0 with empty stderr on
 * both sides. Its four cases still compare a success on both, which is worth having and is
 * not a refusal.
 *
 * On Windows `chmod 0o000` does not make a directory unreadable, so every row simply succeeds
 * there and every case compares a success. That is not a hole this suite can close; it is
 * what the platform makes reachable, which is why the note records what was reached rather
 * than assuming. `store.mjs` runs its own 0o000 fixtures on the same terms.
 */
const UNREADABLE_SCENARIOS = [
  ['unreadable-facts-status', ['status'], 'facts'],
  ['unreadable-facts-compact', ['compact'], 'facts'],
  ['unreadable-facts-archived', ['archived'], 'facts'],
  ['unreadable-facts-archive', ['archive', 'a'], 'facts'],
  ['unreadable-archive-archive', ['archive', 'a'], 'archive'],
];

// ------------------------------------------------------------------------------------ run

export async function run(ctx) {
  const cases = [];
  const notes = [];
  const root = join(ctx.scratch, 'memorycli');
  const home = join(root, 'home');
  const cwd = join(root, 'cwd');
  mkdirSync(home, { recursive: true });
  mkdirSync(cwd, { recursive: true });

  /** Every step in this suite gets scratch for a home and an explicit cwd. */
  const envFor = (width) => ({ HOME: home, USERPROFILE: home, ...(width === null ? {} : { COLUMNS: String(width) }) });

  // ------------------------------------------------------------------------- the help forms

  for (const [label, argv] of HELP_FORMS) {
    for (const width of HELP_WIDTHS) {
      const step = { argv, cwd, env: envFor(width) };
      const [py] = runPy(ctx, [step]);
      const [node] = runNode([step]);
      const pyOut = substitute(dec(py.stdout));
      const nodeOut = dec(node.stdout);
      const ruling = RULED_USAGE.get(`${label}@${width}`);

      cases.push({
        name: `${label}/w${width}/usage-block`,
        kind: 'bytes',
        expected: usageBlock(pyOut),
        actual: usageBlock(nodeOut),
        ...(ruling ? { ruling } : {}),
      });
      cases.push({
        name: `${label}/w${width}/body`,
        kind: 'bytes',
        expected: helpBody(pyOut),
        actual: helpBody(nodeOut),
      });
      cases.push({ name: `${label}/w${width}/stderr`, kind: 'bytes', expected: py.stderr, actual: node.stderr });
      cases.push({
        name: `${label}/w${width}/exit`,
        kind: 'json',
        expected: { exit: py.exit, timedOut: py.timedOut },
        actual: { exit: node.exit, timedOut: node.timedOut },
      });

      if (ruling) {
        // The wrap, compared rather than ruled. See the header: widening the reference by
        // DELTA equalises the room left for the wrapped parts, and dedenting its
        // continuations by DELTA removes the one thing prog is allowed to move.
        //
        // THE CONDITION IS `ruling`, NOT `width === 80`, and that is the fix for the one
        // hole this suite used to ship with. A ruling says "these bytes are allowed to
        // differ"; the companion is what keeps them from differing in some OTHER way, so
        // the companion belongs wherever the ruling is — which is the four forms at 80 AND
        // `help-top` at 40. Under `width === 80` the w40 ruling had no companion at all
        // and 120 of its 120 bytes were compared by nothing.
        //
        // The header used to argue no compensation could exist at 40, on the grounds that
        // the reference is in argparse's FLAT branch there and widening over-corrects an
        // indent that no longer depends on prog. MEASURED 2026-08-25, and the premise is
        // wrong: widening by DELTA moves the reference OUT of the flat branch and back
        // into the hanging one, because the branch test is
        // `len(prefix) + len(prog) <= 0.75 * (COLUMNS - 2)` and COLUMNS is what changed.
        // At 40 the reference needs 33 against a 0.75 * 38 = 28.5 allowance and goes flat;
        // at 50 it needs 33 against 0.75 * 48 = 36 and hangs. So the compensated case is
        // in exactly the branch where the compensation is exact, and it matches.
        //
        // Note this deliberately does NOT emit at `help-status|compact|restore` @40: those
        // are unruled there, both sides sit in the flat branch, and their plain
        // `usage-block` case already compares the bytes with no compensation at all.
        const [wide] = runPy(ctx, [{ argv, cwd, env: envFor(width + DELTA) }]);
        cases.push({
          name: `${label}/w${width}/usage-block-compensated`,
          kind: 'bytes',
          expected: dedent(substitute(usageBlock(dec(wide.stdout))), DELTA),
          actual: usageBlock(nodeOut),
        });
      }
      if (width === 200) {
        cases.push({
          name: `${label}/w${width}/prog-line-raw`,
          kind: 'string',
          expected: dec(py.stdout).split('\n')[0] ?? '',
          actual: nodeOut.split('\n')[0] ?? '',
          ruling: PROG_LINE_RULING,
        });
      }
    }
  }

  // --------------------------------------------------------------- the argv lines that refuse

  for (const [label, argv, progBearing] of ARGV_SHAPES) {
    const step = { argv, cwd, env: envFor(200) };
    const [py] = runPy(ctx, [step]);
    const [node] = runNode([step]);
    cases.push({
      name: `${label}/stdout`,
      kind: 'bytes',
      expected: substitute(dec(py.stdout)),
      actual: node.stdout,
    });
    cases.push({
      name: `${label}/stderr`,
      kind: 'bytes',
      expected: substitute(dec(py.stderr)),
      actual: node.stderr,
    });
    cases.push({
      name: `${label}/exit`,
      kind: 'json',
      expected: { exit: py.exit, timedOut: py.timedOut },
      actual: { exit: node.exit, timedOut: node.timedOut },
    });
    if (progBearing) {
      cases.push({
        name: `${label}/stderr-raw`,
        kind: 'bytes',
        expected: py.stderr,
        actual: node.stderr,
        ruling: PROG_LINE_RULING,
      });
    }
  }

  // ------------------------------------------------------------- the scenarios that touch a store

  const symlinksWork = canSymlink(root);
  const list = scenarios(symlinksWork);
  for (const [label, spec, steps, extra = {}] of list) {
    const bed = join(root, label);
    const beds = { py: join(bed, 'py'), node: join(bed, 'node') };
    for (const side of ['py', 'node']) {
      materialise(beds[side], spec);
      applyModes(beds[side], spec, true);
    }
    const shape = (raw) => (Array.isArray(raw) ? { argv: raw } : raw);
    const stepsFor = (side) =>
      steps.map(shape).map((s) => ({
        argv: s.argv.map((a) => a.split('{BED}').join(beds[side])),
        cwd: (s.cwd ?? '{BED}').split('{BED}').join(beds[side]),
        env: envFor(200),
      }));
    const pyRuns = runPy(ctx, stepsFor('py'));
    const nodeRuns = runNode(stepsFor('node'));
    for (const side of ['py', 'node']) applyModes(beds[side], spec, false);

    /** One transcript per side: every step's command, both streams, and its exit code. */
    const transcript = (runs, side) =>
      runs
        .map((r, i) => {
          const argv = steps.map(shape)[i].argv.join(' ');
          const body =
            `# step ${i + 1}: ${argv}\n--- stdout ---\n${dec(r.stdout)}` +
            `--- stderr ---\n${dec(r.stderr)}--- exit ${r.exit} ---\n`;
          return scrubBed(body, beds[side]);
        })
        .join('');
    const pyTranscript = substitute(transcript(pyRuns, 'py'));
    const nodeTranscript = transcript(nodeRuns, 'node');

    cases.push({ name: `${label}/transcript`, kind: 'bytes', expected: pyTranscript, actual: nodeTranscript });
    cases.push({ name: `${label}/tree`, kind: 'bytes', expected: manifest(beds.py), actual: manifest(beds.node) });
    cases.push({
      name: `${label}/exits`,
      kind: 'json',
      expected: pyRuns.map((r) => ({ exit: r.exit, timedOut: r.timedOut })),
      actual: nodeRuns.map((r) => ({ exit: r.exit, timedOut: r.timedOut })),
    });

    if (extra.archived) {
      // THE EVICTION ORDER, AS A LITERAL ON EACH SIDE — review round 4, M3.
      //
      // Every other case in this suite compares Python's answer to Node's, so two runtimes
      // that regress TOGETHER stay green: measured, a both-sides revert to a temporal-only
      // key archived the user's `feedback` facts and `--suite memorycli` still printed
      // `210 cases, 0 failures`. This case is what closes that. The expected side is a typed
      // literal, not either runtime's output, so it fails if EITHER side drifts and not only
      // if the two part — the pattern `wire.mjs` already uses for the sentences it pins.
      //
      // The names come from the archive directory rather than from stdout, because the
      // property is what MOVED, not what was printed about it.
      //
      // TWO PROPERTIES RIDE ON THIS ONE MECHANISM, which is why the case is no longer named
      // after the first of them. For the two compaction scenarios the literal is the
      // EVICTION ORDER — which facts the ranker chose. For the `archive <name>` scenarios
      // added 2026-09-05 it is WHICH FACT THE NAME MOVED, and for the refusals it is that
      // nothing moved at all. Same failure mode in both directions: a differential
      // comparator cannot see a change applied identically to both sides, and a typed
      // literal can.
      const archivedNames = (b) =>
        readdirSync(join(b, 'archive'))
          .filter((f) => f.endsWith('.md'))
          .map((f) => f.slice(0, -3))
          .sort();
      cases.push({
        name: `${label}/archived-names: what archive/ holds afterwards, as a literal on each side`,
        kind: 'json',
        expected: { python: extra.archived, node: extra.archived },
        actual: { python: archivedNames(beds.py), node: archivedNames(beds.node) },
      });
    }

    if (extra.archivedAt) {
      // THE SAME LITERAL, TAKEN IN THE MIDDLE OF A SEQUENCE — review round 5, M4.
      //
      // `archived-names` above describes the state the LAST step left, and for a round trip
      // that is a state a sequence which never ran also leaves: archive out and restore back
      // returns `archive/` to exactly what it held before, so a jointly dead pair is
      // indistinguishable from a working one at the end. The names printed by an `archived`
      // STEP are what tell them apart, and they are read out of that step's stdout rather
      // than off the disk because the disk no longer remembers.
      //
      // `_cmd_archived` prints `archived facts: N (<dir>)` and then two spaces and a name per
      // line, so the parse is the indented lines and nothing else. Typed on the expected
      // side, per side on the actual, for the reason `archived-names` gives: a differential
      // cannot see a change applied identically to both runtimes.
      const printedNames = (stdout) =>
        dec(stdout)
          .split('\n')
          .filter((line) => /^ {2}\S/.test(line))
          .map((line) => line.slice(2));
      for (const [at, names] of Object.entries(extra.archivedAt)) {
        const i = Number(at) - 1;
        cases.push({
          name: `${label}/archived-at-step-${at}: what that step PRINTED, as a literal on each side`,
          kind: 'json',
          expected: { python: names, node: names },
          actual: { python: printedNames(pyRuns[i].stdout), node: printedNames(nodeRuns[i].stdout) },
        });
      }
    }

    if (extra.files) {
      // THE CONTENT OF A NAMED FILE AFTERWARDS, AS A LITERAL — review round 5, M3.
      //
      // `archived-names` says WHICH names are in `archive/`, and for the already-archived
      // refusal that is the same answer whether the guard held or the live fact was renamed
      // on top of the stale copy: both leave one `alpha.md`. The bytes are what differ, and
      // the `/tree` case cannot stand in for them — it compares Python to Node, so a guard
      // deleted from both sides destroys the same file on both and the comparison agrees.
      //
      // Read with the store's own newline fold, so a Windows disk is compared on the text the
      // fixture declared rather than on the translation, exactly as `factFile` spells it. A
      // file that is GONE answers a marker rather than throwing: "the mutant moved it away"
      // is an answer this case must be able to report, and a harness that dies instead
      // reports nothing at all — measured, the first M3 mutation run crashed the suite on an
      // ENOENT for `facts/alpha.md` before this line existed.
      const fileText = (b, rel) => {
        try {
          return readFileSync(join(b, rel), 'utf8').split('\r\n').join('\n');
        } catch (e) {
          return `<no file at ${rel}: ${e.code}>`;
        }
      };
      for (const [rel, expected] of Object.entries(extra.files)) {
        cases.push({
          name: `${label}/content-of-${rel}: the bytes that survived, as a literal on each side`,
          kind: 'json',
          expected: { python: expected, node: expected },
          actual: { python: fileText(beds.py, rel), node: fileText(beds.node, rel) },
        });
      }
    }

    if (extra.stdoutLines) {
      // NAMED STDOUT LINES OF ONE STEP, AS LITERALS ON EACH SIDE — job65 (J65-2). The
      // arithmetic line `compact` prints is where `--reserve 0` shows its target IS the
      // budget; read out of the step's stdout and compared to typed text, scrubbed of the
      // bed like the transcript and not substituted (no prog in it).
      for (const [at, lines] of Object.entries(extra.stdoutLines)) {
        const i = Number(at) - 1;
        const firstLines = (r, side) => scrubBed(dec(r.stdout), beds[side]).split('\n').slice(0, lines.length);
        cases.push({
          name: `${label}/step-${at}-stdout-literal: the first ${lines.length} stdout lines, as a literal on each side`,
          kind: 'json',
          expected: { python: lines, node: lines },
          actual: { python: firstLines(pyRuns[i], 'py'), node: firstLines(nodeRuns[i], 'node') },
        });
      }
    }

    if (extra.stdoutAll) {
      // THE WHOLE STDOUT OF ONE STEP, AS A LITERAL ON EACH SIDE — 0.36.2 (J73-6). Unlike
      // `stdoutLines` above (the FIRST n lines), every non-empty line is compared, so a
      // listing that grows a line it should have filtered out is red, not a matching prefix.
      for (const [at, lines] of Object.entries(extra.stdoutAll)) {
        const i = Number(at) - 1;
        const all = (r, side) => scrubBed(dec(r.stdout), beds[side]).split('\n').filter(Boolean);
        cases.push({
          name: `${label}/stdout-lines@${at}: the listing as a literal on each side`,
          kind: 'json',
          expected: { python: lines, node: lines },
          actual: { python: all(pyRuns[i], 'py'), node: all(nodeRuns[i], 'node') },
        });
      }
    }

    if (extra.treeUnchanged) {
      // THE BED AGAINST A FRESH COPY OF ITS OWN FIXTURE — 0.36.2 (J73-6). `/tree` compares
      // Python's bed to Node's, so a dry run that wrote the same bytes on both sides stays
      // green there; this compares each side to what it was handed.
      const fresh = join(bed, 'fresh');
      materialise(fresh, spec);
      const want = manifest(fresh);
      cases.push({
        name: `${label}/tree-unchanged: the bed is byte for byte the fixture, as a literal on each side`,
        kind: 'json',
        expected: { python: want, node: want },
        actual: { python: manifest(beds.py), node: manifest(beds.node) },
      });
    }

    for (const [key, want] of [['factsPresent', true], ['factsAbsent', false]]) {
      if (!extra[key]) continue;
      const present = (b) => extra[key].filter((n) => existsSync(join(b, 'facts', `${n}.md`)) === want);
      cases.push({
        name: `${label}/${key}: facts/<name>.md ${want ? 'exists' : 'does not exist'}, as a literal on each side`,
        kind: 'json',
        expected: { python: extra[key], node: extra[key] },
        actual: { python: present(beds.py), node: present(beds.node) },
      });
    }

    if (extra.refusal) {
      // The sentence past `<prog>: ` (or the whole line where nothing precedes it), typed:
      // the two progs differ by ruling, the sentence must not.
      const past = (text) => {
        const m = /^(?:python -m bantamkit\.memory|bantamkit-memory): /.exec(text);
        return m ? text.slice(m[0].length) : text;
      };
      extra.refusal.forEach((line, i) => {
        if (line === null) return;
        cases.push({
          name: `${label}/step-${i + 1}-refusal: the sentence past the prog, as a literal on each side`,
          kind: 'json',
          expected: { python: line, node: line },
          actual: {
            python: past(scrubBed(dec(pyRuns[i].stderr), beds.py)),
            node: past(scrubBed(dec(nodeRuns[i].stderr), beds.node)),
          },
        });
      });
    }

    if (extra.stderr) {
      // THE REFUSAL SENTENCE AND THE EXIT CODE, AS LITERALS ON EACH SIDE — job44 U3, (y)/(z).
      //
      // Every case above this line compares Python's stderr to Node's, and both runtimes
      // grew these sentences in the SAME job: revert both halves and the two sides agree on
      // a traceback, `<label>/transcript` compares two tracebacks and passes, and the whole
      // register entry goes green having measured nothing. That is the shape three parity
      // bugs already survived in this repository, so the expected side here is TYPED —
      // it fails if either runtime drifts and not only if the two part.
      //
      // Scrubbed the same way the transcript is (`<BED>` for the fixture root) and NOT
      // substituted: none of these sentences names the prog, which is itself worth pinning —
      // a remediation clause naming `python -m bantamkit.memory` would have to be ruled.
      extra.stderr.forEach((line, i) => {
        if (line === null) return;
        cases.push({
          name: `${label}/step-${i + 1}-stderr: the refusal sentence, as a literal on each side`,
          kind: 'bytes',
          expected: JSON.stringify({ python: line, node: line }),
          actual: JSON.stringify({
            python: scrubBed(dec(pyRuns[i].stderr), beds.py),
            node: scrubBed(dec(nodeRuns[i].stderr), beds.node),
          }),
        });
      });
    }

    if (extra.exits) {
      // The exit CODE beside the sentence, also typed. `<label>/exits` above compares the two
      // runtimes to each other; this says what the number has to BE, so a pair that both
      // started exiting 0 on a refusal — the failure an operator's `set -e` would feel first
      // — fails here rather than agreeing quietly.
      cases.push({
        name: `${label}/exit-codes: the status each step must end with, as a literal on each side`,
        kind: 'json',
        expected: { python: extra.exits, node: extra.exits },
        actual: { python: pyRuns.map((r) => r.exit), node: nodeRuns.map((r) => r.exit) },
      });
    }

    if (extra.remediation) {
      // The two sentences the port could not copy, pinned twice: RULED on the raw line,
      // because a remediation that named the other runtime's command would be an
      // instruction the reader cannot follow — and UNRULED after the substitution, because
      // everything else in that sentence (the flag, the store path, the budget) must match.
      const rawPy = transcript(pyRuns, 'py');
      cases.push({
        name: `${label}/remediation-line-raw`,
        kind: 'string',
        expected: lineStartingWith(rawPy, extra.remediation),
        actual: lineStartingWith(nodeTranscript, extra.remediation),
        ruling: PROG_LINE_RULING,
      });
      cases.push({
        name: `${label}/remediation-line`,
        kind: 'string',
        expected: lineStartingWith(pyTranscript, extra.remediation),
        actual: lineStartingWith(nodeTranscript, extra.remediation),
      });
    }
  }

  // -------------------------------------------- the commands run over an unreadable store

  const unreadableReached = [];
  for (const [label, argv, denied] of UNREADABLE_SCENARIOS) {
    // One fixture shape, one directory of it denied. `facts/a.md` is there in both, because
    // the `archive/`-denied row needs the FIRST guard to pass before the second is reached.
    const unreadable = {
      dirs: ['facts', 'archive'],
      files: { 'facts/a.md': factFile('a') },
      modes: { [denied]: 0o000 },
    };
    const bed = join(root, label);
    const beds = { py: join(bed, 'py'), node: join(bed, 'node') };
    for (const side of ['py', 'node']) {
      materialise(beds[side], unreadable);
      applyModes(beds[side], unreadable, true);
    }
    const stepFor = (side) => [{ argv: [...argv, '--store', beds[side]], cwd, env: envFor(200) }];
    const [py] = runPy(ctx, stepFor('py'));
    const [node] = runNode(stepFor('node'));
    for (const side of ['py', 'node']) applyModes(beds[side], unreadable, false);
    // Recorded per row, not once: `archived` never touches `facts/`, so "the platform
    // refused" is true of `status`, `compact` and both `archive` rows here and false of that
    // one — and on Windows it is false of all five. A note that generalised from the first
    // row would claim a refusal the others did not earn.
    unreadableReached.push(`${label}: ${py.exit === 1 && node.exit === 1 ? 'refused, exit 1 on both' : `exit ${py.exit}/${node.exit} — compared a success`}`);

    cases.push({
      name: `${label}/stdout`,
      kind: 'bytes',
      expected: substitute(scrubBed(dec(py.stdout), beds.py)),
      actual: scrubBed(dec(node.stdout), beds.node),
    });
    // The SENTENCE ITSELF, unruled, on the same terms as every other stream in this suite:
    // the reference after the one prog substitution, both sides after the bed scrub. This
    // case did not exist while `runtime-py` answered with a traceback; it is the exclusion
    // being lifted now that the traceback is gone. See the header for why no `stderr-raw`
    // ruling sits beside it.
    cases.push({
      name: `${label}/stderr`,
      kind: 'bytes',
      expected: substitute(scrubBed(dec(py.stderr), beds.py)),
      actual: scrubBed(dec(node.stderr), beds.node),
    });
    // The REFUSAL BIT, which is the portable half: both runtimes fail, and both fail with 1.
    cases.push({
      name: `${label}/exit`,
      kind: 'json',
      expected: { exit: py.exit, timedOut: py.timedOut },
      actual: { exit: node.exit, timedOut: node.timedOut },
    });
    cases.push({
      name: `${label}/stderr-said-something`,
      kind: 'json',
      expected: { nonEmpty: py.stderr.length > 0 },
      actual: { nonEmpty: node.stderr.length > 0 },
    });
    cases.push({ name: `${label}/tree`, kind: 'bytes', expected: manifest(beds.py), actual: manifest(beds.node) });
  }

  // ---------------------------------------------------------------------------------- notes

  notes.push(
    `job44 (y)/(z): six scenarios pin one sentence and one exit code as a TYPED literal on each ` +
      `side — archive into a 0o555 archive/, archive and restore with index.md a directory, restore ` +
      `with an invalid name, restore with a traversal name, and restore over a dangling symlink. ` +
      `symlinks ${symlinksWork ? 'work on this host, so the dangling-link row RAN' : 'are refused on this host (Windows without the developer-mode privilege), so the dangling-link row is NOT MEASURED HERE'}. ` +
      `the literals are what carry these: measured 2026-09-06, removing restore's NAME_RE guard from ` +
      `BOTH runtimes reddened 5 cases and not one differential case, and removing its lexists guard ` +
      `from both left the two runtimes AGREEING on "a filesystem error stopped the move" — a sentence ` +
      `that is false about a move nobody attempted`,
  );
  notes.push(
    `the substitution is one literal: ${JSON.stringify(PY_PROG)} -> ${JSON.stringify(NODE_PROG)}, ` +
      `${DELTA} columns shorter. every ruled case here is paired with an unruled case over the ` +
      'same text after that substitution, so a ruling licenses the prog and nothing that ' +
      'travels beside it.',
  );
  notes.push(
    `the wrap is compared, not just ruled: at COLUMNS=80 the reference is re-run at ` +
      `${80 + DELTA} and dedented by ${DELTA}, which equalises the width argparse leaves for the ` +
      'wrapped parts, and the resulting usage blocks must match byte for byte. at COLUMNS=40 ' +
      'the three sub-parser forms are compared with NO compensation, because below ' +
      '0.75 * (COLUMNS - 2) argparse drops the hanging indent and the layout stops depending ' +
      'on prog. what is unwatched: the widths between 40, 80 and 200.',
  );
  notes.push(
    'HANDED BACK, FIXED, AND NO LONGER EXCLUDED (1/3): _cmd_status, _cmd_compact and ' +
      '_cmd_archived in runtime-py/src/bantamkit/memory/__main__.py used to catch nothing, so ' +
      'an unreadable facts/ escaped main and CPython printed a TRACEBACK carrying interpreter ' +
      'paths and line numbers, where the port printed one line. it was never ruled, it was ' +
      'handed back, and main now catches BantamError — and nothing wider — and prints ' +
      '"<prog>: <message>" at exit 1. so the stderr TEXT of the unreadable-store ' +
      'scenarios is now COMPARED, unruled, after the one substitution: this suite excludes ' +
      'nothing from its matrix. WIDENED 2026-09-05 by review round 5 (H2) from three rows to ' +
      'five: `archive` spelled two new "could not be stat\'d" sentences by hand in both ' +
      'runtimes and NOTHING referenced either — measured, both were corrupted in the Node ' +
      'build and --all still printed 0 failures. unreadable-facts-archive reaches the first ' +
      '(_FACT_UNREACHABLE) and unreadable-archive-archive, whose fixture denies archive/ ' +
      'instead so the first guard passes, reaches the second ' +
      '(_ARCHIVE_DESTINATION_UNREACHABLE). what each scenario reached on this platform — ' +
      `${unreadableReached.join('; ')} — because chmod 0o000 does not refuse everywhere, and ` +
      'archived lists archive/ rather than facts/ anywhere.',
  );
  notes.push(
    'HANDED BACK, FIXED AT THE STREAM — AND WHAT IS LEFT IS THE DISK (2/3): this CLI\'s ' +
      'STREAMS no longer differ. fbcf7c8 has main() reconfigure sys.stdout and sys.stderr to ' +
      'newline="\\n", encoding="utf-8" before _parse_args runs, and NOT through ' +
      'sys.stdout.buffer the way mcpreport does: argparse writes 19 of the 27 measured CRLFs ' +
      'into those two streams BY NAME, from frames no call site in __main__.py owns, so a ' +
      'sweep of the print() calls would have fixed 8 and left 19. the stream translates, so ' +
      'the stream was fixed. the transcript cases here are no longer the ones at risk. ' +
      'AMENDED 2026-08-25 — THE REST OF THIS NOTE WAS OUT OF DATE AND IS CORRECTED HERE. it ' +
      'said "WHAT STILL IS: the store\'s DISK writes ... on Windows every line ... the ' +
      'reference writes lands as CRLF while the port writes LF", and the second half of that ' +
      'has not been true since the CRLF ruling was REVERSED. runtime-ts writes through ' +
      'pyfs.pyWriteText -> pyNewlineOut, which is CRLF on win32 and a no-op elsewhere: ' +
      'CPython\'s newline=None translation, deliberately reproduced. BOTH runtimes translate, ' +
      'so the /tree cases here compare equal bytes on Windows too and there is no divergence ' +
      'left for them to carry. the 132 failures at GitHub run 32645443625, job 97208893561, ' +
      'the `store/... — tree` family, are REAL and are HISTORY: that run predates the ' +
      'reversal, which codec.mjs made off run 32646521489 where the LF ruling measured out at ' +
      '83 of 132. this suite has never itself run on a Windows cell (that run is 4229 cases ' +
      'against this branch\'s 4831), so it has no Windows observation of its own either way. ' +
      'WHAT IS ACTUALLY LEFT is not a divergence at all: both sides count the index budget on ' +
      'the LF text and neither stats index.md, so on Windows the file on disk is one byte per ' +
      'line longer than the number either runtime checks — identically, on both. that is the ' +
      'design (a store is judged the same number on every machine that opens it) and the ' +
      'sibling store suite\'s notes carry the full argument. this suite still does NOT ' +
      'normalise newlines: ref/cli_ref.py states that rule for this directory.',
  );
  notes.push(
    'HANDED BACK, FIXED, AND NOW A WINDOWS-ONLY GUARD (3/3): compact no longer moves an ' +
      'archived fact with os.rename. d239480 moved it onto path.replace — the call ' +
      'runtime-ts already made as pyReplace — so both runtimes now replace on both operating ' +
      'systems and the difference is closed. `compact-re-archives-over-an-existing-entry` ' +
      'STAYS, and this is what it still distinguishes: it is the only fixture in this ' +
      'repository that reaches an occupied archive/<name>.md during compaction, because ' +
      'restore moves the archived copy OUT and so cannot build that state. but it ' +
      'distinguishes it ONLY ON WINDOWS. measured on this platform: Path.rename and ' +
      'Path.replace over an occupied destination both replace silently and both leave no ' +
      'source, so a regression from replace back to rename would keep this case GREEN here ' +
      'and redden only on a Windows cell. it is a Windows-only regression guard, and the ' +
      'suite says so rather than going quiet about it.',
  );
  // J103-DX (the driver's row 2): a store at the filesystem root, and reads that made directories.
  // Was: `status --store /` (and `list`, `candidates`, `archived`) ran the store's mkdir; Python
  // said `memory store is not writable: /: Read-only file system; ...` and Node `memory store could
  // not be created: /; ...`, because Node's recursive `mkdirSync` reports ENOENT where `os.mkdir`
  // reports EROFS. Now a READ opens the store without creating it (an absent store reads as
  // empty, and nothing is made), and a WRITE at `/` is the one sentence on both (`pyMkdirParents`
  // is CPython's algorithm, one `mkdir` at a time). The write runs only where `/` is NOT writable
  // by this user, so it can never create anything; elsewhere it is withheld and says so.
  {
    const rootWritable = (() => {
      try {
        accessSync('/', fsConstants.W_OK);
        return true;
      } catch {
        return false;
      }
    })();
    const bed = join(root, 'j103-dx-row2');
    const lines = (r) => ({ exit: r.exit, stdout: scrubBed(dec(r.stdout), bed), stderr: scrubBed(dec(r.stderr), bed) });
    const side = (label) => join(bed, label, 'absent', '.bantamkit', 'memory');
    mkdirSync(join(bed, 'py'), { recursive: true });
    mkdirSync(join(bed, 'node'), { recursive: true });
    const reads = (store) => [
      { argv: ['status', '--store', store], cwd, env: envFor(null) },
      { argv: ['list', '--store', store], cwd, env: envFor(null) },
      { argv: ['candidates', '--store', store], cwd, env: envFor(null) },
      { argv: ['archived', '--store', store], cwd, env: envFor(null) },
      { argv: ['lint', '--store', store], cwd, env: envFor(null) },
    ];
    const pyR = runPy(ctx, reads(side('py'))).map(lines);
    const nodeR = runNode(reads(side('node'))).map(lines);
    const normSide = (rows, label) => rows.map((r) => ({ ...r, stdout: r.stdout.split(`<BED>/${label}/`).join('<SIDE>/'), stderr: substitute(r.stderr).split(`<BED>/${label}/`).join('<SIDE>/') }));
    const after = (label) => existsSync(join(bed, label, 'absent'));
    const rName = 'reads of a store that is not there make no directory (J103-DX)';
    cases.push({
      name: rName,
      kind: 'json',
      expected: { steps: normSide(pyR, 'py'), made: after('py') },
      actual: { steps: normSide(nodeR, 'node'), made: after('node') },
    });
    cases.push({
      name: `LITERAL: ${rName} (both)`,
      kind: 'json',
      expected: { exits: [0, 0, 0, 0, 0], made: [false, false], status: 'facts: 0' },
      actual: {
        exits: nodeR.map((r) => r.exit),
        made: [after('py'), after('node')],
        status: [pyR[0].stdout, nodeR[0].stdout].every((t) => t.includes('\nfacts: 0\n')) ? 'facts: 0' : [pyR[0].stdout, nodeR[0].stdout],
      },
    });
    const rootSteps = [
      { argv: ['status', '--store', '/'], cwd, env: envFor(null) },
      ...(rootWritable ? [] : [{ argv: ['compact', '--store', '/'], cwd, env: envFor(null) }]),
    ];
    const pyRoot = runPy(ctx, rootSteps).map((r) => ({ exit: r.exit, stdout: dec(r.stdout), stderr: substitute(dec(r.stderr)) }));
    const nodeRoot = runNode(rootSteps).map((r) => ({ exit: r.exit, stdout: dec(r.stdout), stderr: dec(r.stderr) }));
    const oName = 'a store at the filesystem root: a read answers, a write is one sentence (J103-DX)';
    cases.push({ name: oName, kind: 'json', expected: pyRoot, actual: nodeRoot });
    if (rootWritable) {
      notes.push(`${oName}: the compact step is withheld, / is writable by this user and the step would create /facts`);
    } else {
      const prefix = `${NODE_PROG}: memory store is not writable: /: `;
      cases.push({
        name: `LITERAL: ${oName} (both)`,
        kind: 'json',
        expected: { status: [0, 0], compact: [1, 1], prefix: [true, true] },
        actual: {
          status: [pyRoot[0].exit, nodeRoot[0].exit],
          compact: [pyRoot[1].exit, nodeRoot[1].exit],
          prefix: [pyRoot[1].stderr.startsWith(prefix), nodeRoot[1].stderr.startsWith(prefix)],
        },
      });
    }
  }

  notes.push(
    `${list.length} store scenarios, each materialised twice and compared on three things: the ` +
      'transcript of every step, the exit codes, and the TREE afterwards — index.md included, ' +
      'byte for byte, which is strictly more than a sha256 and names the file when it moves.',
  );
  notes.push(
    'BANTAMKIT_MEMORY_DIR is deleted on both sides. it outranks --start and the cwd walk in ' +
      "discover_project_store, and this repository's own .mcp.json sets one — left in place " +
      'it would aim every unpinned scenario at the operator\'s real fact store.',
  );

  return { cases, notes };
}
