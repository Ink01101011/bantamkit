/**
 * The host's own auto-memory directory (RULING Q1.2), A's export into it, and the realpath the
 * hook compares directories with. Split out of `hookadapter.ts` for #316 G7 (J95-6): the
 * capability tiers (`storage/tiers.ts`) ask `nativeMemoryDir`, and while it lived in
 * `hookadapter.ts` that one import put `tiers` and the whole skill family in one import cycle
 * with the hook dispatcher. Both import this module now; it imports neither.
 *
 * Generated into the Python since then (`bantamkit/_generated/hooknative.py`, through the
 * `bantamkit/hooknative.py` shim); `hooks`, `storage-tiers` and `wire` compare the two runtimes.
 *
 * Owner ruling 2026-12-04, Q1 (the `realDir` half; J95-4 landed the `touch/repo` half):
 * `realDir` answers the directory as the DISK spells it, the letter case and the normalisation
 * form the filesystem holds, through `realpathSync.native` (realpath(3)), the helper `touch/repo`'s
 * `realpath` already is. An absolute directory is not NFC-normalised (`findRepo`'s top is not
 * either): only a repo-relative path is, in `relPath`. `HOME` spelled in another case, or NFC
 * where the disk holds NFD, names the profile store the disk names, so a session at the home
 * directory is one layer on both runtimes (no export of the profile, no dream preview of the
 * profile against itself).
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { DURABLE_TYPES, MemoryStore, pyEqualValue, pyText } from './memory/store.js';
import type { Fact } from './memory/store.js';
import { message } from './hookmessage.js';
import { pyRealpath } from './memory/pyfs.js';
import { readSmall } from './regularfile.js';
import { UsageLedger } from './memory/usage.js';

/**
 * The directory `p` names, as the KERNEL names it. `realpathSync.native`, not `realpathSync`.
 *
 * Added 2026-09-11 (J47-7); the mechanism is J47-3B's (`6766033`) and the reason is the same.
 * `fs.realpathSync` hands its argument to `path.resolve` before it resolves anything, and
 * `path.resolve` pops `..` LEXICALLY — before the symlink in front of it has been followed —
 * so it throws `ENOENT` on a directory that is there. `realpathSync.native` is libuv's
 * `uv_fs_realpath`, the platform's own `realpath(3)` / `GetFinalPathNameByHandle`: it pops
 * `..` in the kernel's order, agrees with `os.path.realpath` byte for byte, and keeps the
 * macOS `/var` vs `/private/var` resolution every comparison in this file was written for.
 * `statSync` identity (`dev` + `ino`) was the other candidate and was not taken, for J47-3B's
 * reason: `ino` is not dependable on every Windows filesystem, and this file runs there too.
 *
 * A path that is genuinely not on disk cannot be realpathed at all, and `path.resolve` is the
 * fallback — it can only under-report a match, never invent one.
 */
export function realDir(p: string): string {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
}

/**
 * The realpath of a path that may not exist (J74-4), for the native-mirror check: `os.path.realpath`,
 * which `pyRealpath` is on both runtimes.
 *
 * NOT `realDir`, measured twice on one bed: (1) for a path whose tail does not exist it falls back to
 * `path.resolve` and keeps every link in the prefix (`/tmp` stays `/tmp` on macOS), so an Edit of a
 * missing file under a linked native directory was `not-native`; (2) on a case-insensitive volume it
 * answers the ON-DISK spelling, so `HOST/memory/x.md` was mirrored where CPython's realpath, which
 * never changes case, said `not-native`. Windows keeps `realDir` (owner ruling 2026-12-05).
 */
export function nativeRealpath(filename: string): string {
  return path.sep === '\\' ? realDir(filename) : pyRealpath(filename);
}

/**
 * Whether SessionStart's project store is the profile store: a realpath of each, compared (owner
 * ruling G7-1, 2026-12-10), so a store reached through a link is the store it links to.
 */
export function sameStore(store: string, profile: string): boolean {
  return nativeRealpath(store) === nativeRealpath(profile);
}

// ------------------------------------- the host's auto-memory directory, and A's export
//
// WHAT THIS REPLACED, AND WHY IT HAD TO GO (2026-09-20, job62 / J62-6). Until this change the
// question "does the host have an auto-memory store here" was answered by
//
//     const slug = cwd.replace(/[\\/:]/g, '-');
//     fs.existsSync(path.join(run.home, '.claude', 'projects', slug, 'memory', 'MEMORY.md'))
//
// — an incomplete reimplementation of Claude Code's own slug, on the hook path. S0
// (`.shiftwork/notes-job62/S0-prep-probe.md`) dumped the real resolver out of `2.1.278`:
//
//     resolveEntry() = CLAUDE_COWORK_MEMORY_PATH_OVERRIDE
//                   ?? autoMemoryDirectory from policySettings, flagSettings,
//                      [localSettings, projectSettings], userSettings   (in that order)
//                   ?? defaultPath()
//     defaultPath()  = join(<root>, "projects", ok(gitRoot(projectRoot) ?? projectRoot), "memory")
//     ok(e)          = k(e).length <= 200 ? k(e) : k(e).slice(0,200) + "-" + base36(hash(e))
//
// Three things the old rule is missing, and each one is a wrong answer on a real machine: the
// 200-character cap with its base36 hash suffix; the four-branch precedence in front of
// `defaultPath` at all; and — the one that matters most here — the KEY, which is the
// canonicalized git WORKTREE ROOT and not the session cwd. Job62 itself runs inside a
// worktree, which is precisely the case the old rule gets wrong.
//
// The fix is not a better slug. RULING Q1.2/Q1.6 of `.shiftwork/notes-job62/S1-delivery-path.md`
// forbids reimplementing `oS`/`ok`/`Gr` at all, because re-deriving a four-branch resolver from
// a minified binary is the exact instruction/surface drift job60 built its gate to stop. A
// learns the directory by OBSERVATION WITH VERIFICATION instead, and when no branch answers it
// exports nothing rather than guessing (RULING Q1.3): a directory at a slug the host does not
// resolve to is a store nobody reads and nobody prunes.
//
// `native_store_root()` in `runtime-py/src/bantamkit/memory/divergence.py` is a DIFFERENT
// function, off the MCP path, and RULING Q1.6 leaves it exactly where it is.

/** The file whose presence makes a candidate directory an ANSWER rather than a guess. */
export const NATIVE_INDEX = 'MEMORY.md';
/** The host's top-precedence branch, and the one on the MCP passthrough allowlist. */
export const NATIVE_OVERRIDE_ENV = 'CLAUDE_COWORK_MEMORY_PATH_OVERRIDE';
/**
 * The one heading in the host's index that A writes under.
 *
 * A owns this line and nothing else in the file. It does NOT sort its entries into the host's
 * own sections, because the host's taxonomy is the host's to change and a writer that guesses
 * at it has to keep guessing right forever. One heading, appended once, at the end.
 */
export const NATIVE_SECTION = '## bantamkit';
/** Names exported per hook run. The binding bound in practice; see `exportToNative`. */
export const NATIVE_EXPORT_MAX = 10;
/**
 * Bytes A may append to `MEMORY.md` per hook run.
 *
 * This is the budget that means anything, because these are the only bytes the export puts in
 * front of the model: the host injects its index, and reads a fact file only when something
 * asks for it. 2000 B is two thirds of `SESSION_INJECT_MAX`, paid at most once per session and
 * — unlike an injection — never paid again for a name already there.
 */
export const NATIVE_INDEX_BYTES_MAX = 2000;
/**
 * A fact name A is willing to join into a path.
 *
 * `MemoryStore.save` enforces `^[a-z0-9][a-z0-9-]*$`, but `facts()` does NOT revalidate on
 * READ — measured 2026-09-20: a hand-written `facts/*.md` whose frontmatter says
 * `name: ../escape` parses and is handed out with that name. So this guard is reachable from
 * disk, and `nativeexport.test.mjs` drives it with exactly that file.
 */
export const NATIVE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** The host's own auto-memory directory, and which branch named it. */
export interface NativeMemory {
  /** The directory, or `null` when no branch answered. */
  dir: string | null;
  branch: 'env' | 'settings' | 'transcript' | 'unknown';
  /** The branches tried and REJECTED, in order — the one line RULING Q1.3 asks for. */
  tried: string[];
}

// `fs.constants.R_OK` (4 on every OS Node runs on, as `access(2)` defines it), spelled out: crabpot
// reads no `fs.constants` (`touch/repo.ts` spells `X_OK` the same way).
const R_OK = 4;

/** `p` is a regular file this process can read. Not "exists": a directory is not an index. */
export function readableFile(p: string): boolean {
  try {
    if (!fs.statSync(p).isFile()) return false;
    fs.accessSync(p, R_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * `os.path.lexists`: something is AT this path, symlink or not.
 *
 * `existsSync` follows links, so a dangling symlink would read as absent and A would write
 * THROUGH it into whatever it points at. A dangling link is an entry A did not create, and
 * "absent" is the only condition under which A writes.
 */
function lexists(p: string): boolean {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * RULING Q1.2 — the four branches, first one that ANSWERS wins.
 *
 *   1. `CLAUDE_COWORK_MEMORY_PATH_OVERRIDE`, non-empty → that value IS the directory, with no
 *      verification: it is the host's own top-precedence branch, so there is nothing above it
 *      that could overrule what A sees.
 *   2. `autoMemoryDirectory` from `<home>/.claude/settings.json` ONLY. A CANDIDATE, never an
 *      answer: three higher-precedence sources exist in the host (`policySettings`,
 *      `flagSettings`, and the env var) that A cannot read, so the candidate is accepted only
 *      when it holds a readable `MEMORY.md`.
 *   3. `dirname(transcript_path)/memory`, with the same `MEMORY.md` test. This is reading back
 *      the slug the HOST computed, which is the whole distinction invariant 5 is about.
 *   4. UNKNOWN. No fallback slug, no mkdir.
 *
 * Branch 3 is why A is a rider on B and not a feature of its own (RULING Q1.4): only a hook
 * receives `transcript_path`.
 */
export function resolveNativeMemory(home: string, transcriptPath: unknown): NativeMemory {
  const tried: string[] = [];

  const override = String(process.env[NATIVE_OVERRIDE_ENV] ?? '').trim();
  if (override) return { dir: override, branch: 'env', tried };
  tried.push('env');

  try {
    const raw = readSmall(path.join(home, '.claude', 'settings.json')).toString('utf8');
    const settings = JSON.parse(raw) as Record<string, unknown>;
    const configured = settings['autoMemoryDirectory'];
    if (typeof configured === 'string' && configured.trim()) {
      const dir = configured.trim();
      if (readableFile(path.join(dir, NATIVE_INDEX))) return { dir, branch: 'settings', tried };
    }
  } catch {
    /* no settings file, unreadable, or not JSON — all of them mean "this branch has no answer" */
  }
  tried.push('settings');

  const transcript = String(transcriptPath ?? '').trim();
  if (transcript) {
    const dir = path.join(path.dirname(transcript), 'memory');
    if (readableFile(path.join(dir, NATIVE_INDEX))) return { dir, branch: 'transcript', tried };
  }
  tried.push('transcript');

  return { dir: null, branch: 'unknown', tried };
}

/**
 * RULING Q1.2 for a caller with no hook payload: branches 1 and 2 only (#204, J69-7). The
 * capability tiers ask this from the MCP server, which never receives `transcript_path`, so
 * branch 3 has nothing to read. Never throws; `null` is "no host data". The reference's
 * `native_memory_dir`.
 */
export function nativeMemoryDir(home: string): string | null {
  return resolveNativeMemory(home, undefined).dir;
}

/** What one export run did, in numbers the operator can rerun the arm against. */
export interface NativeExport {
  /** Names for which SOMETHING was written this run. */
  exported: number;
  files: number;
  indexLines: number;
  bytes: number;
  indexBytes: number;
  skipped: string[];
  /** Fact files that could not be read as a fact, left out of the export (#119). */
  unparsed: SkippedFact[];
  /** Whether the host's index was there to append to. A never creates it. */
  index: 'present' | 'absent';
  error?: string;
}

/**
 * Whitespace collapsed to single spaces, then trimmed.
 *
 * THE CLASS IS SPELLED OUT rather than `\s`, and the Python half must spell it the same way:
 * `\s` is not the same set in the two languages (JavaScript's includes NBSP, BOM and the
 * Unicode separators; Python's `str` pattern includes its own list), so a description carrying
 * one of those characters would be exported differently by the two runtimes — a divergence
 * invented by a helper nobody would think to compare.
 */
export function collapseWhitespace(text: string): string {
  return String(text)
    .replace(/[ \t\n\r\u000c\u000b]+/g, ' ')
    .trim();
}

/**
 * One exported file, in the host's own auto-memory shape: `name`, `description`,
 * `metadata.type`, and a body.
 *
 * THE BODY IS NOT THE FACT'S BODY, and the unit is titled for it: A exports DESCRIPTIONS. The
 * file is an entry that names where the body lives, for two reasons. The description is what
 * the host injects; and copying a user's fact bodies into a store whose dream rewords and
 * deletes them would be duplicating the user's data into a place bantamkit does not own.
 *
 * `metadata.source: bantamkit` is provenance, so an operator reading this directory can see at
 * a glance which entries are exports. Nothing reads it back — RULING Q1.5 forbids A treating
 * its own writes as state, and the test that deletes both halves and re-runs pins that.
 *
 * The description is a JSON string, which is a valid YAML 1.2 double-quoted scalar, so the
 * escaping needs no YAML writer on either side. `json.dumps(desc, ensure_ascii=False)` agrees
 * with `JSON.stringify` byte for byte on this input, except a lone surrogate, which
 * `JSON.stringify` escapes and `json.dumps` wrote raw (J95-6; ruled 2026-12-05 S5 as this
 * escape on both, J95-F; the export never hands one over). Exported for that direct-call case
 * (`g7_j95b`, storage-tiers) only.
 */
export function nativeFactText(name: string, type: string, description: string): string {
  return [
    '---',
    `name: ${name}`,
    `description: ${JSON.stringify(description)}`,
    'metadata:',
    '  node_type: memory',
    `  type: ${type}`,
    '  source: bantamkit',
    '---',
    '',
    "Exported from bantamkit's project memory store. The body of this fact is not here: call",
    `\`mcp__bantamkit__memory_recall\` with the name \`${name}\` to read it.`,
    '',
    'Written once, only because the name was absent from this directory. bantamkit never',
    'rewrites and never deletes an entry here, so whatever the host does to this file stands.',
    '',
  ].join('\n');
}

/** One index line, in the host's own index shape. The em dash is a raw U+2014. */
function nativeIndexLine(name: string, description: string): string {
  return `- [${name}](${name}.md) — ${description}\n`;
}

/**
 * A — the export, one way and non-destructive (RULING Q1.5).
 *
 * WRITE A NAME ONLY WHEN IT IS ABSENT. The two halves are gated INDEPENDENTLY: the fact file
 * is written when nothing is at its path, the index line is appended when `](<name>.md)` does
 * not appear in the index. They are independent because job59 measured Claude Code's own dream
 * rewording or removing 8 of 8 foreign index lines and deleting one file, so the two halves
 * really do go missing separately, and A must do exactly the one thing that is missing.
 *
 * A NEVER READS BACK ITS OWN WRITES AS STATE. The presence check above is not "did we export
 * this" — it is "is this name in the host's directory right now", which is the write-when-absent
 * predicate itself. When the dream removes an entry, A puts it back next session; when the
 * dream REWORDS one, A leaves it alone, because the name is still there. Any later unit that
 * wants "have we exported X" must answer it from bantamkit's own store.
 *
 * A NEVER CREATES ANYTHING THE HOST WOULD NOT HAVE. No `mkdir`, and no `MEMORY.md`: when the
 * index is absent (reachable only through branch 1, which accepts its directory unverified)
 * the files are written and no index is conjured into existence.
 *
 * ORDER IS `SESSION_DROP_RULE`, the same order the session block keeps facts in, so a store
 * larger than one run's budget exports its most durable and most recently used facts first and
 * the rest on later sessions. A failed write is caught, recorded and ends the run: an arm whose
 * whole posture is exit 0 does not get to throw, and retrying every remaining name against a
 * directory that just refused one is spending syscalls to learn the same thing again.
 */
export function exportToNative(dir: string, store: string): NativeExport {
  const result: NativeExport = {
    exported: 0,
    files: 0,
    indexLines: 0,
    bytes: 0,
    indexBytes: 0,
    skipped: [],
    unparsed: [],
    index: 'absent',
  };
  const indexFile = path.join(dir, NATIVE_INDEX);
  let seeded = '';
  if (readableFile(indexFile)) {
    try {
      seeded = fs.readFileSync(indexFile, 'utf8');
      result.index = 'present';
    } catch {
      /* readable a moment ago, not now: treat it as absent rather than as empty */
    }
  }
  let named = seeded;
  const appended: string[] = [];
  try {
    const source = new MemoryStore(store);
    const { indexLine } = source.internals();
    const { facts, skipped } = tolerantFacts(source);
    result.unparsed = skipped;
    const ranked = rankBySessionDropRule(
      facts.map((fact, position) => ({
        fact,
        position,
        line: indexLine(fact),
        name: pyText(fact.name),
      })),
      new UsageLedger(os.homedir(), source.root).lastUsedMap(),
    );
    for (const f of ranked) {
      if (result.exported >= NATIVE_EXPORT_MAX) break;
      const name = f.name;
      if (!NATIVE_NAME_RE.test(name) || name === 'MEMORY') {
        result.skipped.push(name);
        continue;
      }
      const file = path.join(dir, `${name}.md`);
      const needFile = !lexists(file);
      const needLine = result.index === 'present' && !named.includes(`](${name}.md)`);
      if (!needFile && !needLine) continue;
      const description = collapseWhitespace(f.fact.description == null ? '' : pyText(f.fact.description));
      const line = needLine ? nativeIndexLine(name, description) : '';
      if (result.indexBytes + Buffer.byteLength(line) > NATIVE_INDEX_BYTES_MAX) break;
      if (needFile) {
        const text = nativeFactText(name, pyText(f.fact.type), description);
        fs.writeFileSync(file, text, { flag: 'wx' });
        result.files += 1;
        result.bytes += Buffer.byteLength(text);
      }
      if (needLine) {
        appended.push(line);
        named += line;
        result.indexLines += 1;
        result.indexBytes += Buffer.byteLength(line);
        result.bytes += Buffer.byteLength(line);
      }
      result.exported += 1;
    }
    if (appended.length) {
      // The heading is emitted only when the file does not already carry it as a whole LINE,
      // so a second session appends under the first session's heading. If the host later moves
      // that heading, A's later lines land at the end of the file rather than under it — a
      // cosmetic limit, accepted, because the alternative is A rewriting the host's index.
      const separator = seeded.endsWith('\n') ? '' : '\n';
      const heading = seeded.split('\n').includes(NATIVE_SECTION) ? '' : `\n${NATIVE_SECTION}\n\n`;
      fs.appendFileSync(indexFile, `${separator}${heading}${appended.join('')}`);
    }
  } catch (e) {
    result.error = message(e);
  }
  return result;
}

export interface IndexedFact {
  fact: Fact;
  position: number;
  line: string;
  name: string;
}

/**
 * `SESSION_DROP_RULE` as a sort, extracted 2026-09-20 (J62-6) so that the session block and
 * A's export cannot come to disagree about which facts matter most.
 *
 * It was inline in `cappedIndex` and had exactly one caller; the export is the second, and a
 * second copy of a four-key comparator is how "the same rule" stops being the same rule.
 */
export function rankBySessionDropRule(
  all: readonly IndexedFact[],
  used: ReadonlyMap<string, string> = new Map(),
): IndexedFact[] {
  const text = (value: unknown): string => (value == null ? '' : pyText(value));
  const decays = (f: IndexedFact): number =>
    DURABLE_TYPES.some((durable) => pyEqualValue(f.fact.type, durable)) ? 0 : 1;
  // SINCE #199 (D5): the store's usage ledger first (read-only here — the hook writes nothing),
  // because recall no longer dates `last_recalled`. The reference's `evidence`.
  const evidence = (f: IndexedFact): string =>
    (typeof f.fact.name === 'string' ? used.get(f.fact.name) : undefined) ||
    text(f.fact.last_recalled) ||
    text(f.fact.created);
  const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  return [...all].sort(
    (a, b) =>
      decays(a) - decays(b) || cmp(evidence(b), evidence(a)) || cmp(a.name, b.name) || a.position - b.position,
  );
}

// ------------------------------------------- one unreadable fact costs one fact (#119)
// `MemoryStore.facts()` parses EVERY file and throws on the first it cannot read as a fact,
// so before job65 one empty, truncated or non-UTF-8 file in the profile store blanked
// SessionStart outright (the profile block was outside any try) and one in the project store
// silenced every UserPromptSubmit injection. The hook's contract is "never loud" and the
// memory doc's is "one bad neighbour cannot take down recall"; neither was true of one file.
//
// The store DECLARES the tolerant read (job65/J65-9): `MemoryStore.readableFacts()` answers
// every fact it can parse and `{file, reason}` for each file it cannot, and
// `Memory.recallOutcome` reads every layer the same way and hands the left-out files back as
// `RecallOutcome.skipped`. The hook used to get there by narrowing the store's private
// `factPaths` on its own instance; it now asks the store, so a file the hook keeps is a file
// the store read, through the one parser, with no seam the store does not declare.

/** One fact file left out, and the store's own sentence for why. */
export interface SkippedFact {
  file: string;
  reason: string;
}

/**
 * Every fact `store` can read, and the files it could not: `MemoryStore.readableFacts`. A
 * store whose `facts/` cannot be LISTED still throws, exactly as before: that is a layer that
 * could not be read, not a fact.
 */
export function tolerantFacts(store: MemoryStore): { facts: Fact[]; skipped: SkippedFact[] } {
  return store.readableFacts();
}
