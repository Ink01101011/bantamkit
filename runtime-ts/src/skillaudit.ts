/**
 * Price the skill catalogue a session pays for, and name the collisions in it.
 *
 * The Node half of `runtime-py/src/bantamkit/skillaudit.py`. Same tool, same name, same
 * input schema, same output shape — and the same JSON BYTES, which is the only claim
 * anybody can rerun: `Audit.asJson` is `JSON.stringify(doc, null, 2)` and the reference's
 * is `json.dumps(..., indent=2, ensure_ascii=False)`, compared over the committed fixture
 * by `tools/conformance/suites/skillaudit.mjs`.
 *
 * A skill's `description:` frontmatter is loaded into the agent's context in EVERY session;
 * its body is read only when the skill is invoked. So the descriptions are the standing bill.
 *
 * **The collision metric is EXACT match on literal quoted phrases, and a similarity score was
 * measured and refuted.** Jaccard over description tokens was run across 820 real pairs
 * (2026-09-04): the maximum any pair reached was 0.239, and the two collisions a person would
 * call real ranked 118th and 791st of 820. There is no score here at all, and adding one back
 * is a regression however plausible it reads.
 *
 * **The apostrophe is the whole difficulty.** `'race condition'` is a quoted phrase and
 * `don't` is a contraction, so a `'` delimits only when it is NOT flanked by letters on both
 * sides. `"` has no such problem and is always a delimiter.
 *
 * **A whole-value quoted scalar is YAML's quoting, not the author's.** The host's parser
 * strips those quotes before a session sees the description, so they are not `catalogueBytes`
 * and only quotes INSIDE the value delimit a phrase. The rule lives in the PARSER, after the
 * fold, so it applies to every key: `name: "s"` is the name `s` and `router: "true"` is a
 * router.
 *
 * **One version per plugin, resolved BEFORE anything is counted.** A plugin cache holds every
 * version directory a plugin was ever installed at and the host serves exactly one, so ONE
 * version directory is resolved per (marketplace, plugin) first and its skills are the
 * plugin's skills. Deduping by the (marketplace, plugin, name) triple instead merges versions
 * rather than choosing between them, and a name the winning version DROPPED then has nothing
 * to displace it: measured 2026-09-05 on a real cache, 31 skills / 9,280 bytes against a host
 * serving 22 / 3,396. The winner is the version directory name that sorts LAST in byte order —
 * total, free, identical on both runtimes, and workable on names that are not versions at all
 * (this machine spells nine of them as content hashes plus the literal `unknown`). What it
 * gets wrong is stated, not hidden: `10.0.0` loses to `9.0.0`, and among non-version names the
 * winner is deterministic but arbitrary. A loser whose name IS in the resolved version is a
 * `duplicate-skill`; one whose name is NOT is a `stale-version`, which is the subject that
 * makes a removed skill visible instead of resurrected.
 *
 * **Byte order is the FALLBACK, because the caller can just say.** The host records the
 * directory it serves as `installPath` in `installed_plugins.json`, the same file `enabled` is
 * read out of; `versions` carries it in, keyed the way `enabled` is keyed, and where it names
 * a plugin the guess is not made. Measured 2026-09-05: byte order picks `unknown` for
 * `frontend-design` where the host serves `1dd995193ba2`.
 *
 * **A version directory exists on disk, not in the skills that survived reading.** The
 * candidates are directories spelled `<marketplace>/<plugin>/<version>/skills`, whatever is
 * under them; choosing among surviving skills instead makes an EMPTY newer version invisible
 * and an older one win in silence. Both runtimes did that until 2026-09-05 and both agreed,
 * which is why the differential could not see it.
 *
 * **Nothing is dropped in silence.** Counted skills plus omissions account for every
 * `SKILL.md` found, and an omission is `{subject, count, size, what}`.
 *
 * PORTING NOTES — the four places JavaScript is not Python, and what is done about each:
 *
 *   1. `sorted()` is a CODE POINT sort and `Array.prototype.sort` is a UTF-16 one, which
 *      disagree above U+FFFF. Every ordering here goes through `cmpCodepoint`.
 *   2. `str.strip()` is not `String.trim()` — they disagree on six code points — so the
 *      frontmatter parser uses `pyStrip`, the same set `memory/factfile.ts` measured.
 *   3. `bytes.decode("utf-8")` is STRICT and `Buffer.toString('utf8')` substitutes
 *      `U+FFFD`. A `TextDecoder` with `fatal: true` is what makes `bad-bytes` an
 *      `unreadable-file` record rather than a description nobody wrote. `ignoreBOM: true`
 *      keeps the BOM the parser then strips itself, exactly where Python strips it.
 *   4. A `budget` is a Python `int` and has no ceiling, so it travels as a `bigint` and the
 *      overage arithmetic is done in `bigint`. `catalogueBytes` is a byte count and a
 *      `number`.
 */
import { readdirSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { BantamError } from './errors.js';
import { cmpCodepoint, pyStartsWithSpace, pyStrip } from './pysem.js';
import { readRegular } from './regularfile.js';
import { reprValue } from './pyjson.js';
import { endsWithLetter, hasAlnum, startsWithLetter } from './unicodetables.js';

// The file a skill IS. Case-sensitive: the host loads this name and so does this reader.
export const SKILL_FILE = 'SKILL.md';

// The literal segment a plugin's skills live under.
export const SKILLS_SEGMENT = 'skills';

// `<marketplace>/<plugin>/<version>/skills/<name>/SKILL.md` — six segments relative to the
// root. Any other shape is a skill outside a plugin.
export const PLUGIN_PATH_SEGMENTS = 6;

// `<marketplace>/<plugin>/<version>/skills` — the first four of those, and the DIRECTORY that
// declares a version directory exists. Version resolution is over these, not over the files
// under them: a version directory that holds no readable `SKILL.md` still exists, and the host
// still serves it. See `resolveVersions`.
const VERSION_PATH_SEGMENTS = 4;

// The subjects an `Omission` can carry. Stable tokens, because a renderer switches on them
// and a caller filters on them.
export const OMIT_NOT_ENABLED = 'plugin-not-enabled';
export const OMIT_DUPLICATE = 'duplicate-skill';
export const OMIT_STALE_VERSION = 'stale-version';
export const OMIT_UNREADABLE = 'unreadable-file';
export const OMIT_UNPARSED = 'unparsed-frontmatter';

/**
 * Reporting order for omissions. Fixed, so two runtimes emit the same document. The two
 * version subjects are adjacent because they are the two halves of one rule.
 */
export const OMISSION_ORDER = [
  OMIT_NOT_ENABLED,
  OMIT_DUPLICATE,
  OMIT_STALE_VERSION,
  OMIT_UNREADABLE,
  OMIT_UNPARSED,
] as const;

// The finding kinds. Severity is fixed per kind and is NOT an argument.
export const KIND_SHARED_PHRASE = 'shared-trigger-phrase';
export const KIND_OVER_BUDGET = 'catalogue-over-budget';
export const KIND_NEVER_INVOKED = 'never-invoked';
export const KIND_FRONTMATTER = 'frontmatter-malformed';
export const KIND_NAME_MISMATCH = 'name-mismatch';

export const SEVERITY: Readonly<Record<string, string>> = Object.fromEntries([
  [KIND_SHARED_PHRASE, 'high'],
  [KIND_OVER_BUDGET, 'high'],
  [KIND_NEVER_INVOKED, 'low'],
  [KIND_FRONTMATTER, 'medium'],
  [KIND_NAME_MISMATCH, 'medium'],
]);

/** Reporting order for findings, and the order the contract lists them in. */
export const FINDING_ORDER = [
  KIND_SHARED_PHRASE,
  KIND_OVER_BUDGET,
  KIND_NEVER_INVOKED,
  KIND_FRONTMATTER,
  KIND_NAME_MISMATCH,
] as const;

/**
 * `check` selects a FAMILY, not a kind: an operator asking about the bill wants both the
 * overage and the skills nobody ever called, and one asking about frontmatter wants both the
 * block that will not parse and the name that does not match its directory.
 */
export const CHECK_FAMILIES: Readonly<Record<string, readonly string[]>> = {
  all: FINDING_ORDER,
  phrase: [KIND_SHARED_PHRASE],
  budget: [KIND_OVER_BUDGET, KIND_NEVER_INVOKED],
  frontmatter: [KIND_FRONTMATTER, KIND_NAME_MISMATCH],
};

// The three ways frontmatter is malformed, as tokens rather than sentences. The first two
// also cost the skill its place in the count; the third does not.
export const BAD_NO_BLOCK = 'no-frontmatter';
export const BAD_UNTERMINATED = 'unterminated-frontmatter';
export const BAD_NO_DESCRIPTION = 'no-description';

// The frontmatter delimiter, and the keys this reader consults. Every other key is parsed and
// ignored — parsing it is what makes `router: true` findable without a YAML dependency.
const FRONTMATTER_FENCE = '---';
const KEY_NAME = 'name';
const KEY_DESCRIPTION = 'description';
const KEY_ROUTER = 'router';

/** The values YAML spells `true` with. A `router:` carrying anything else is not a router. */
const TRUE_VALUES = new Set(['true', 'True', 'TRUE', 'yes', 'Yes', 'YES', 'on', 'On', 'ON']);

// The escape character inside a DOUBLE-quoted scalar, and the only two sequences this reader
// resolves — `\"` for a quote and `\\` for a backslash. Every other `\x` is left as written,
// because inventing YAML's full escape table is a second thing two runtimes would have to
// agree about character for character.
const BACKSLASH = '\\';
const DOUBLE_QUOTE = '"';
const SINGLE_QUOTE = "'";

/**
 * The audit could not be run at all: the message names what was seen at `root`.
 *
 * Reserved for a failure of the SCAN. A file that will not decode, a block that will not
 * parse and a plugin that is switched off are all recorded as omissions and counted, never
 * raised: an audit that refuses because one of twenty-six files is malformed has told the
 * operator nothing about the other twenty-five.
 */
export class SkillAuditError extends BantamError {}

// -------------------------------------------------------------- Python string semantics

/**
 * `str.strip()` and `sorted()`'s order are `pysem.ts`'s, and no longer a third copy.
 *
 * This module carried its own `pyStrip` (a `PY_SPACE` Set of 29 codepoints, spread over
 * `[...text]`) and its own `cmpCodepoint` (paired iterators returning `cx - cy`) —
 * independently re-derived, and the two spellings `pysem.ts` explicitly REJECTED when it
 * unified `docread.ts`'s and `memory/`'s copies for `docs/roadmap-toolbox.md` row 8, entry
 * (n). That entry named only those two homes, so this third copy survived its closure while
 * `pysem.ts`'s header claimed the semantics were written ONCE.
 *
 * **The pairs were gated before they were merged** (2026-09-06, job44 unit F4, the method U2
 * used, against `dist/pysem.js` with this module's two functions transcribed beside it):
 *
 * * the SET — 29 codepoints on each side, and an EMPTY symmetric difference walking every
 *   codepoint from 0 to 0x10FFFF, surrogates skipped;
 * * `pyStrip` — 0 disagreements over 200,000 random strings built from the union alphabet
 *   plus `a Z 0 U+1F414 U+FEFF U+200B U+FF1A` as non-space padding (the last three are the
 *   characters `String.prototype.trim()` and `str.strip()` argue about);
 * * `startsWithSpace` — 0 disagreements against `` new RegExp(`^${PY_WS_CLASS}`) `` over
 *   eight hand-picked shapes AND over `String.fromCodePoint(cp) + 'x'` for every codepoint,
 *   which is what lets the Set membership test below become a regex test;
 * * `cmpCodepoint` — **0 sign disagreements** over 324 exhaustive pairs and 200,000 random
 *   astral-bearing pairs, and **167,851 NUMBER disagreements** in the same run, the first
 *   being `cmp('', 'ab')`: `-1` in the spelling deleted here, `-2` in `pysem.ts`'s. Same
 *   order, different function. Safe only because every one of this module's six uses reads
 *   the sign alone — `cmpParts` (`!== 0`, and itself only ever a `.sort` comparator), the
 *   `> 0` version pick, and four bare `.sort()` calls — so the numbers were never observable
 *   from here. A future use that subtracts or scales one of these values is NOT covered by
 *   that argument and would have to re-establish it.
 */

/** `line[:1].isspace()`: whether the line is a FOLD rather than a key (`pysem.pyStartsWithSpace`). */
function startsWithSpace(line: string): boolean {
  return pyStartsWithSpace(line);
}

/** `sorted(paths, key=lambda p: p.parts)`: a tuple comparison, segment by segment. */
function cmpParts(a: readonly string[], b: readonly string[]): number {
  const shared = Math.min(a.length, b.length);
  for (let i = 0; i < shared; i += 1) {
    const order = cmpCodepoint(a[i]!, b[i]!);
    if (order !== 0) return order;
  }
  return a.length - b.length;
}

// `str.isalpha()` of the code point a text starts or ends with (`L*` and nothing wider) and
// `str.isalnum()` over a phrase (`L*` plus every numeric category) are `unicodetables.ts`'s: one
// table (UCD 15.0) for both runtimes, so a phrase is found on both or on neither.

// ---------------------------------------------------------------------------- the answer

export interface OmissionDict {
  readonly subject: string;
  readonly count: number;
  readonly size: number;
  readonly what: string;
}

/**
 * A `SKILL.md` that was found and not counted, as a COUNT and the fact behind it.
 *
 * `size` is the UTF-8 description bytes those files would have added to the catalogue, `0`
 * where that is not knowable — exactly the two cases where the description could not be read
 * at all. `what` is the paths, relative to the root, in scan order.
 */
export class Omission {
  public readonly subject: string;
  public readonly count: number;
  public readonly size: number;
  public readonly what: string;

  constructor(subject: string, count: number, size: number = 0, what: string = '') {
    this.subject = subject;
    this.count = count;
    this.size = size;
    this.what = what;
  }

  asDict(): OmissionDict {
    return { subject: this.subject, count: this.count, size: this.size, what: this.what };
  }
}

export interface FindingDict {
  readonly kind: string;
  readonly severity: string;
  readonly skills: string[];
  readonly detail: string;
}

/**
 * One thing wrong with the catalogue.
 *
 * `severity` is not stored independently — it is `SEVERITY[kind]`, fixed per kind. `detail`
 * is a machine fact and not a sentence. Wording for a person is Layer 2's job.
 */
export class Finding {
  public readonly kind: string;
  public readonly skills: readonly string[];
  public readonly detail: string;

  constructor(kind: string, skills: readonly string[], detail: string) {
    this.kind = kind;
    this.skills = skills;
    this.detail = detail;
  }

  get severity(): string {
    return SEVERITY[this.kind]!;
  }

  asDict(): FindingDict {
    return { kind: this.kind, severity: this.severity, skills: [...this.skills], detail: this.detail };
  }
}

export interface AuditDict {
  readonly roots: string[];
  readonly skills: number;
  readonly catalogue_bytes: number;
  readonly findings: FindingDict[];
  readonly omissions: OmissionDict[];
}

/** The whole answer. `skills` plus every omission's `count` is every `SKILL.md` found. */
export class Audit {
  public readonly roots: readonly string[];
  public readonly skills: number;
  public readonly catalogueBytes: number;
  public readonly findings: readonly Finding[];
  public readonly omissions: readonly Omission[];

  constructor(
    roots: readonly string[],
    skills: number,
    catalogueBytes: number,
    findings: readonly Finding[] = [],
    omissions: readonly Omission[] = [],
  ) {
    this.roots = roots;
    this.skills = skills;
    this.catalogueBytes = catalogueBytes;
    this.findings = findings;
    this.omissions = omissions;
  }

  asDict(): AuditDict {
    return {
      roots: [...this.roots],
      skills: this.skills,
      catalogue_bytes: this.catalogueBytes,
      findings: this.findings.map((f) => f.asDict()),
      omissions: this.omissions.map((o) => o.asDict()),
    };
  }

  /**
   * Two-space indent and no ASCII escaping, so the reference's
   * `json.dumps(..., indent=2, ensure_ascii=False)` produces the same bytes.
   */
  asJson(): string {
    return JSON.stringify(this.asDict(), null, 2);
  }
}

/** One `SKILL.md` as it was found, before anything has been decided about it. */
interface Skill {
  relpath: string;
  directory: string;
  marketplace: string;
  plugin: string;
  version: string;
  description: string;
  name: string;
  router: boolean;
  /** `null` while the file is still a candidate; one of the `OMIT_*` tokens once it is not. */
  omitted: string | null;
  /** A `BAD_*` token when the frontmatter is malformed, `null` when it is not. */
  malformed: string | null;
  phrases: readonly string[];
  /** Reached through a symlinked directory (#245); `dropAliases` reads it. */
  linked: boolean;
  /** The real path of the directory holding the file, compared and never reported. */
  real: string;
}

const inPlugin = (s: Skill): boolean => s.plugin !== '';

/**
 * `<plugin>:<name>` — the spelling the host uses and the key `usage` is looked up by.
 *
 * The name is always the DIRECTORY's, never the frontmatter's: the host loads by directory,
 * so a frontmatter `name:` that disagrees is the thing that is wrong (`name-mismatch`)
 * rather than a second identity.
 */
const skillId = (s: Skill): string => (inPlugin(s) ? `${s.plugin}:${s.directory}` : s.directory);

/** `<plugin>@<marketplace>`, the way settings.json spells an enabled plugin. */
const pluginId = (s: Skill): string => `${s.plugin}@${s.marketplace}`;

const descriptionBytes = (s: Skill): number => Buffer.byteLength(s.description, 'utf8');

// ------------------------------------------------------------------------------ the scan

/** `root` and the entry names the walk read under it. */
const joinAll = (root: string, parts: readonly string[]): string => join(root, ...parts);

const WINDOWS = process.platform === 'win32';

/** `os.path.realpath`: the real path, or the path as given when it cannot be resolved. */
function realOf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/**
 * One walk, three answers: every `SKILL.md` under `root` as relative path parts, every
 * VERSION DIRECTORY, and which of those files were reached THROUGH a symlinked directory.
 *
 * The walk is depth-first with each directory's entries in code-point order, and `files` is
 * sorted by path parts after it, which is the same order. Sorting is what makes the scan
 * order — and therefore the omission `what` lists, the duplicate tie-break's "last wins" and
 * which of two links to one directory is walked — the same everywhere. A directory that will
 * not open is skipped in silence, which is `os.walk`'s `onerror=None`.
 *
 * SYMLINKED DIRECTORIES ARE FOLLOWED (#245, #234 N4). A skill directory a person linked into
 * `~/.claude/skills` is loaded by the host every session, so a walk that stops at the link
 * under-reports the catalogue by every such skill. A directory is NOT walked when its real
 * path is on the chain of real directories above it (a link back to an ancestor: the loop),
 * and a link is not walked when an earlier link in this walk already entered its real
 * directory (two links to one directory: the second is not walked). A dangling link is not a
 * directory and is passed over; only a dangling link NAMED `SKILL.md` is listed, and it is
 * then `unreadable`, as before. `dropAliases` later drops a linked file whose real directory
 * is already counted, so a skill is counted once per real directory.
 *
 * THE SECOND ANSWER IS WHY THIS IS NOT JUST A FILE LIST. A version directory declares itself
 * by holding a `skills/` directory, and it declares itself whether or not anything under it
 * can be read. Resolving over the files instead makes an EMPTY newer version invisible, so an
 * older directory wins in silence; see `resolveVersions`. A directory reached through a
 * symlink declares itself like any other, because every skill under it carries that version.
 */
function scanTree(root: string): { files: string[][]; versions: string[][]; linked: Set<string> } {
  const found: string[][] = [];
  const versions: string[][] = [];
  const linked = new Set<string>();
  const entered = new Set<string>();
  // `hereReal` is `realOf(here)`: a directory in it that is no link has that path and its own name, so
  // only a link is resolved. Windows has directories that are neither (a junction), so each one is there.
  const visit = (rel: string[], here: string, hereReal: string, chain: ReadonlySet<string>, viaLink: boolean): void => {
    let entries;
    try {
      entries = readdirSync(here, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => cmpCodepoint(a.name, b.name));
    if (rel.length === VERSION_PATH_SEGMENTS && rel[3] === SKILLS_SEGMENT) {
      versions.push([rel[0]!, rel[1]!, rel[2]!]);
    }
    for (const entry of entries) {
      const link = entry.isSymbolicLink();
      // `os.scandir`'s `is_dir()` FOLLOWS a symlink (and answers False when the stat fails).
      let directory = entry.isDirectory();
      if (link) {
        try {
          directory = statSync(join(here, entry.name)).isDirectory();
        } catch {
          directory = false;
        }
      }
      if (!directory) {
        if (entry.name === SKILL_FILE) {
          const parts = [...rel, entry.name];
          found.push(parts);
          if (viaLink) linked.add(parts.join('/'));
        }
        continue;
      }
      const path = join(here, entry.name);
      const real = link || WINDOWS ? realOf(path) : join(hereReal, entry.name);
      if (chain.has(real)) continue;
      const next = new Set(chain).add(real);
      if (link) {
        if (entered.has(real)) continue;
        entered.add(real);
        visit([...rel, entry.name], path, real, next, true);
      } else {
        visit([...rel, entry.name], path, real, next, viaLink);
      }
    }
  };
  const rootReal = realOf(root);
  visit([], join(root), rootReal, new Set([rootReal]), false);
  found.sort(cmpParts);
  versions.sort(cmpParts);
  return { files: found, versions, linked };
}

// -------------------------------------------------------------- the whole-value scalar

/**
 * A scalar opened at index 0 whose CLOSING quote is its last unit: the whole value is one scalar.
 *
 * YAML has exactly two escape rules for this and this reader implements exactly two: inside a
 * `"` scalar a backslash escapes whatever unit follows it, so `\"` does not close; inside a `'`
 * scalar a doubled `''` is one literal apostrophe, so it does not close either. The first quote
 * neither rule consumes closes the scalar, and a value is one scalar only when that quote is its
 * last unit; one that is never closed is a literal.
 *
 * Each pattern is that scan written as its token loop (J94-5P, #316 G6): after the opening quote,
 * runs of plain units and escape tokens (`\` and any unit, spelled as the two classes that make
 * up "any": a quote or a backslash, or neither; `''`), then the closing quote at `$` (the end of
 * the input: no `m` flag). The tokens are told apart by their first unit, so the only way through
 * is the scan's own, and `$` holds exactly when the quote the scan stops at is the last unit.
 * Without the `u` flag a class matches one UTF-16 unit, as the scan read one, and a negated class
 * matches a line terminator too.
 */
const WHOLE_DOUBLE = /^"[^"\\]*(?:\\(?:["\\]|[^"\\])[^"\\]*)*"$/;
const WHOLE_SINGLE = /^'[^']*(?:''[^']*)*'$/;

/**
 * The content of a `"` scalar as the host's parser would hand it over: `\\` is one backslash and
 * `\"` one quote, and every other `\x` stays as written.
 *
 * Scanned left to right, a run of backslashes pairs up from its first (nothing before a run can
 * reach into it: an escape takes one unit and the unit before the run is not a backslash), which
 * is how `split` cuts it; inside each piece no `\\` is left, so every `\"` there is an escape.
 */
function unescapeDouble(content: string): string {
  if (!content.includes(BACKSLASH)) return content;
  return content
    .split(BACKSLASH + BACKSLASH)
    .map((piece) => piece.split(BACKSLASH + DOUBLE_QUOTE).join(DOUBLE_QUOTE))
    .join(BACKSLASH);
}

/**
 * A whole-value quoted YAML scalar without its quotes; every other value unchanged.
 *
 * `"Use when a test is \"flaky in prod\""` is one scalar and unwraps. `"a" and "b"` opens and
 * ends with `"` and is NOT one — its first quote closes at index 2 — so it is left alone and
 * both of its phrases survive. `"never closed` never closes and is left alone too.
 */
export function unwrapScalar(value: string): string {
  if (WHOLE_DOUBLE.test(value)) return unescapeDouble(value.slice(1, -1));
  if (WHOLE_SINGLE.test(value)) return value.slice(1, -1).split(SINGLE_QUOTE + SINGLE_QUOTE).join(SINGLE_QUOTE);
  return value;
}

// ------------------------------------------------------------------------ the frontmatter

/**
 * The `---` block as a flat mapping, or `null` and the token saying why not.
 *
 * A deliberately small subset of YAML, and the smallness is the point: the alternative is a
 * parser dependency that this half would have to match bug for bug. What is supported is what
 * a `SKILL.md` frontmatter actually uses — top-level `key: value` pairs, and a value FOLDED
 * over following indented lines, joined with single spaces the way YAML's folded scalar is.
 *
 * A leading BOM is stripped before the first line is examined: an editor that writes one has
 * not thereby made the file's frontmatter malformed.
 *
 * Every value is unwrapped once the block closes, AFTER the fold and never during it: a
 * scalar quoted whole may be folded over several lines, so its closing quote is not known
 * until the last of them has been joined on. Unwrapping happens HERE rather than at
 * `description:` alone because it is a fact about YAML scalars, and one rule in one place is
 * one rule for either runtime to get wrong.
 */
function parseFrontmatter(text: string): [Map<string, string> | null, string | null] {
  let body = text;
  if (body.startsWith('﻿')) body = body.slice(1);
  const lines = body.split('\n').map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line));
  if (lines.length === 0 || pyStrip(lines[0]!) !== FRONTMATTER_FENCE) return [null, BAD_NO_BLOCK];
  const fields = new Map<string, string>();
  let current: string | null = null;
  for (const line of lines.slice(1)) {
    if (pyStrip(line) === FRONTMATTER_FENCE) {
      const unwrapped = new Map<string, string>();
      for (const [key, value] of fields) unwrapped.set(key, unwrapScalar(value));
      return [unwrapped, null];
    }
    if (pyStrip(line) === '') {
      current = null;
      continue;
    }
    if (startsWithSpace(line)) {
      if (current !== null) fields.set(current, pyStrip(`${fields.get(current)!} ${pyStrip(line)}`));
      continue;
    }
    // `str.partition(":")`: the FIRST colon, and no separator means no key at all.
    const cut = line.indexOf(':');
    const key = cut === -1 ? line : line.slice(0, cut);
    const value = cut === -1 ? '' : line.slice(cut + 1);
    if (cut === -1 || key === '' || pyStrip(key) !== key) {
      current = null;
      continue;
    }
    current = key;
    fields.set(key, pyStrip(value));
  }
  return [null, BAD_UNTERMINATED];
}

// ----------------------------------------------------------------------------- phrases

/**
 * The texts between consecutive APOSTROPHE delimiters in `text`, the text before the first and
 * after the last included (one more than there are delimiters). For `"`, which always delimits,
 * that is `text.split('"')`.
 *
 * `'` delimits only where it is not flanked by letters on BOTH sides, which is what separates
 * `'race condition'` from `don't`. Measured on the fixture tree: the naive rule reports a third
 * `shared-trigger-phrase` over the junk string between two contractions, so this is the one line
 * that separates a correct reader from a plausible one.
 *
 * `split` cuts at every `'` (an ASCII unit never cuts a surrogate pair); a `'` that does not
 * delimit is put back between its two pieces. Its neighbours are the CODE POINT the piece before
 * it ends with and the one the piece after it starts with (`endsWithLetter`,
 * `startsWithLetter`); an empty side is the start or the end of the text or another `'`, none
 * of them a letter. Code points, not units, for the reason porting note 1 gives: `str[i]` in
 * Python is the i-th code point, `str[i]` in JavaScript is the i-th UTF-16 code UNIT, and above
 * U+FFFF those are not the same character. A unit would hand the letter test a lone surrogate, which is
 * not a letter in any category, so a non-BMP letter beside an apostrophe would stop flanking it
 * and the apostrophe would become a delimiter the reference suppressed. Measured on
 * `trigger-kit/1.0.0/skills/astral-a` and `astral-b`: unit indexing invents a
 * `shared-trigger-phrase` over `并发` that the reference does not emit.
 */
function betweenApostrophes(text: string): string[] {
  const out: string[] = [];
  let current: string | null = null;
  let before = '';
  for (const piece of text.split("'")) {
    if (current === null) {
      current = piece;
    } else if (endsWithLetter(before) && startsWithLetter(piece)) {
      current += "'" + piece;
    } else {
      out.push(current);
      current = piece;
    }
    before = piece;
  }
  if (current !== null) out.push(current);
  return out;
}

/**
 * Into `found`, each pair's text not yet in it: the text between the first and second delimiter,
 * the third and fourth, ... (the odd entries of `texts`, never the last: the text after the last
 * delimiter opens nothing).
 */
function pairTexts(found: string[], texts: readonly string[]): void {
  for (let i = 1; i + 1 < texts.length; i += 2) {
    const phrase = texts[i]!;
    if (hasContent(phrase) && !found.includes(phrase)) found.push(phrase);
  }
}

/**
 * A phrase with no letter and no digit in it is not a trigger phrase: `" - "` between two
 * quoted phrases is punctuation, and reporting two skills that both use a dash as a collision
 * is the metric failing, not a finding.
 */
const hasContent = (phrase: string): boolean => hasAlnum(phrase);

/**
 * Every literal quoted phrase in `text`, in order, deduplicated.
 *
 * Delimiters are paired sequentially — first with second, third with fourth — per quote
 * character, and an unpaired trailing delimiter opens nothing.
 */
export function phrases(text: string): string[] {
  const found: string[] = [];
  pairTexts(found, text.split('"'));
  pairTexts(found, betweenApostrophes(text));
  return found;
}

// -------------------------------------------------------------------------- one file

/** Python's `bytes.decode("utf-8")`: strict, and the BOM left where the parser expects it. */
const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/**
 * `Path.name`, which is `basename` with every trailing `.` component dropped first.
 *
 * `PurePath` DROPS `.` components when it parses a path, so `Path('D/.')` and `Path('D/./')`
 * are both the path `D` and their name is `D` — where `basename` answers `'.'` for the first
 * and `'.'` for the second. Handling only the bare `.` (which is what this did until
 * 2026-09-05) left `D/.` naming `''` on this side and `D` on the reference, and that name is
 * the key `usage` is looked up by, so a caller's call counts would silently miss.
 *
 * Every other case follows from `basename`, and the loop stops where `dirname` stops moving:
 * `Path('.')` and `Path('./.')` are both `''`, `Path('/')` is `''`, and `..` keeps its
 * spelling on both sides — `Path('a/..').name` is `'..'`, not `'a'`, because `PurePath`
 * parsing does not resolve it.
 *
 * It matters for exactly one input — a `SKILL.md` sitting directly at the root — where the
 * root's own name is the only identity the file has.
 */
function pyPathName(path: string): string {
  let text = path;
  for (;;) {
    const base = basename(text);
    if (base !== '.') return base;
    const parent = dirname(text);
    if (parent === text) return '';
    text = parent;
  }
}

/** One file read, decoded and parsed. Every failure lands in a field, none of them raise. */
function load(root: string, parts: readonly string[]): Skill {
  const relpath = parts.join('/');
  const skill: Skill = {
    relpath,
    // `parts[-2]` — or, for a `SKILL.md` sitting directly at the root, the root's own name.
    directory: parts.length > 1 ? parts[parts.length - 2]! : pyPathName(root),
    marketplace: '',
    plugin: '',
    version: '',
    description: '',
    name: '',
    router: false,
    omitted: null,
    malformed: null,
    phrases: [],
    linked: false,
    real: '',
  };
  if (parts.length === PLUGIN_PATH_SEGMENTS && parts[3] === SKILLS_SEGMENT) {
    skill.marketplace = parts[0]!;
    skill.plugin = parts[1]!;
    skill.version = parts[2]!;
  }
  let text: string;
  try {
    text = STRICT_UTF8.decode(readRegular(joinAll(root, parts)));
  } catch {
    // A byte no strict decoder accepts, or a file that would not open. NOT repaired with
    // `U+FFFD` and not skipped in silence: what the catalogue would have paid for it is
    // unknowable, so `size` is 0 and the path is the record.
    skill.omitted = OMIT_UNREADABLE;
    return skill;
  }
  const [fields, bad] = parseFrontmatter(text);
  if (fields === null) {
    skill.omitted = OMIT_UNPARSED;
    skill.malformed = bad;
    return skill;
  }
  skill.name = fields.get(KEY_NAME) ?? '';
  skill.router = TRUE_VALUES.has(fields.get(KEY_ROUTER) ?? '');
  if (!fields.has(KEY_DESCRIPTION)) {
    // The block parses and carries no description. This one IS a skill — the host loads
    // nothing from it per session, so it costs zero bytes — and the operator is still told.
    skill.malformed = BAD_NO_DESCRIPTION;
    return skill;
  }
  skill.description = fields.get(KEY_DESCRIPTION)!;
  skill.phrases = phrases(skill.description);
  return skill;
}

// -------------------------------------------------------------------- enabled and dedupe

/**
 * Switch off every skill under a plugin the host does not have enabled.
 *
 * `enabled` omitted means every skill counts; `enabled` given and EMPTY means no plugin is
 * on, which is a real state and not the same thing. A skill outside a plugin is never
 * excluded here: a plugin list cannot speak to a skill that belongs to no plugin, and
 * dropping one would under-report a personal skills directory by every file in it.
 */
function applyEnabled(found: Skill[], enabled: readonly string[] | null): void {
  if (enabled === null) return;
  const allowed = new Set(enabled);
  for (const skill of found) {
    if (skill.omitted === null && inPlugin(skill) && !allowed.has(pluginId(skill))) {
      skill.omitted = OMIT_NOT_ENABLED;
    }
  }
}

/**
 * Resolve ONE version directory per (marketplace, plugin), and omit every other one.
 *
 * This runs BEFORE `applyDedupe` and it is the whole fix for the resurrection defect: the
 * winning version's skills are the plugin's skills, and a name absent from it is absent — it
 * is never merged in from another directory, however many versions the cache still holds.
 *
 * The winner is the version directory name that sorts LAST in byte order. The loser's subject
 * depends on whether the resolved version has a skill of the same name to stand in for it:
 * `duplicate-skill` when it does, `stale-version` when it does not.
 *
 * **THE CANDIDATES ARE DIRECTORIES ON DISK, NOT SURVIVING SKILLS.** This function used to
 * choose the winner from the skills that had come through `load` and `applyEnabled`, which is
 * the resurrection defect arriving through the other door: a version directory holding no
 * `SKILL.md`, or only files that would not decode or would not parse, contributed no skill, so
 * it was never a candidate and an OLDER directory won in silence — no omission, no finding,
 * and no mention of the directory the host actually serves. Measured 2026-09-05 with
 * `mk/kit/2.0.0/skills/` empty beside a populated `1.0.0`: BOTH runtimes answered from
 * `1.0.0` and said nothing, so the differential could not see it either. `versionDirs` comes
 * from `scanTree` and names every directory that exists, whatever is under it.
 *
 * The losing case is then visible where every other skipped file already is: each skill under
 * a directory that did not win gets an omission record, and when the winner serves nothing at
 * all every one of them is a `stale-version`.
 *
 * **`versions` IS HOST TRUTH AND IT OVERRIDES THE BYTE ORDER.** Byte order is total, free and
 * identical on two runtimes, and it is still a GUESS: `10.0.0` loses to `9.0.0`, and among
 * names that are not versions the winner is arbitrary. The host does not guess — it records
 * the directory it serves as `installPath` in `installed_plugins.json`, the same file the
 * caller already reads `enabled` out of — so a caller that knows may say so, keyed the way
 * `enabled` is keyed. Measured 2026-09-05: byte order picks `unknown` for `frontend-design`
 * where the host serves `1dd995193ba2`, and the installed directory is discarded as a
 * duplicate, harmless only because all nine copies carry a byte-identical description.
 *
 * An entry naming a plugin with no version directory under `root` does nothing; one naming a
 * directory that is not there resolves to it anyway and every directory that IS there loses,
 * which is the honest answer and is named in `stale-version` records. Neither is a refusal,
 * for the reason `enabled` does not refuse an unknown plugin id either.
 *
 * A skill outside a plugin keys on two empty strings with an empty version, so every one of
 * them is in the resolved version by construction and none is ever omitted here. No real path
 * can produce that key — every path segment is non-empty — so it is seeded, not found, and the
 * override loop skips it because it names no plugin.
 */
function resolveVersions(
  found: Skill[],
  versionDirs: readonly (readonly string[])[],
  versions: ReadonlyMap<string, string> | null,
): void {
  // The same key spelling the dedupe uses, one field shorter. The separator is a NUL byte —
  // written `\0` here, because the character itself is INVISIBLE in a comment and the
  // sentence then reads as if a space were the separator. NUL cannot occur in a path
  // segment on any platform, so it is the one separator that cannot collide.
  const pluginKey = (s: Skill): string => `${s.marketplace} ${s.plugin}`;
  const resolved = new Map<string, string>([[` `, '']]);
  for (const [marketplace, plugin, version] of versionDirs) {
    const key = `${marketplace} ${plugin}`;
    const held = resolved.get(key);
    if (held === undefined || cmpCodepoint(version!, held) > 0) resolved.set(key, version!);
  }
  if (versions !== null) {
    for (const [marketplace, plugin] of [...resolved.keys()].map((k) => k.split('\x00'))) {
      if (plugin === '') continue;
      const told = versions.get(`${plugin}@${marketplace}`);
      if (told !== undefined) resolved.set(`${marketplace} ${plugin}`, told);
    }
  }
  // The names the resolved version actually SERVES, which is a different question from which
  // directory won: a winner whose files were all unreadable, unparsable or switched off serves
  // nothing and is in no entry here. The `?? EMPTY` below is that case, and it is the one this
  // function used to be unable to reach at all — it read `kept.get(key)!` and would have
  // thrown on it.
  const kept = new Map<string, Set<string>>();
  for (const skill of found) {
    if (skill.omitted !== null || skill.version !== resolved.get(pluginKey(skill))) continue;
    let names = kept.get(pluginKey(skill));
    if (names === undefined) {
      names = new Set();
      kept.set(pluginKey(skill), names);
    }
    names.add(skill.directory);
  }
  const EMPTY: ReadonlySet<string> = new Set();
  for (const skill of found) {
    if (skill.omitted !== null || skill.version === resolved.get(pluginKey(skill))) continue;
    const standsIn = (kept.get(pluginKey(skill)) ?? EMPTY).has(skill.directory);
    skill.omitted = standsIn ? OMIT_DUPLICATE : OMIT_STALE_VERSION;
  }
}

/**
 * One skill per (marketplace, plugin, name) INSIDE the resolved version; the last one wins.
 *
 * Only reachable for skills outside a plugin: inside one version directory a name is a
 * directory name and the filesystem has already made it unique. Two files claiming the same
 * bare name are still a duplicate, and saying so is better than counting a personal skill
 * twice. Scan order decides, which is path order and therefore the same on both runtimes.
 */
function applyDedupe(found: Skill[]): void {
  const winners = new Map<string, Skill>();
  for (const skill of found) {
    if (skill.omitted !== null) continue;
    // The key is the (marketplace, plugin, name) TRIPLE, and a Map takes one string. The
    // separator is a NUL byte — written `\0` here, because the character itself is INVISIBLE
    // in a comment and the sentence then reads as if a space were the separator. NUL cannot
    // occur in a path segment on any platform, so it is the one separator that cannot collide.
    const key = [skill.marketplace, skill.plugin, skill.directory].join(' ');
    const held = winners.get(key);
    if (held !== undefined) held.omitted = OMIT_DUPLICATE;
    winners.set(key, skill);
  }
}

// ------------------------------------------------------------------------- the findings

/** Phrases held by two or more skills. Routers are not in this index at all. */
/** Stamp how the walk reached `parts`: through a link or not, and the real directory. */
function reach(skill: Skill, root: string, parts: readonly string[], linked: ReadonlySet<string>): Skill {
  skill.linked = linked.has(parts.join('/'));
  skill.real = realOf(joinAll(root, parts.slice(0, -1)));
  return skill;
}

/**
 * One counted skill per REAL directory (#245): a skill reached through a symlink is dropped
 * when its real directory is already counted — by a skill reached without a link anywhere in
 * the scan, or by an earlier linked one in scan order. Runs after the version resolution and
 * before the name dedupe, and removes the alias rather than recording an omission: one
 * directory on disk is one skill, not a duplicate of itself. A skill reached WITHOUT a link is
 * never dropped, so overlapping roots behave as before, and a skill #206 promoted by symlink is
 * still counted once, at its source. The reference's `_drop_aliases`.
 */
function dropAliases(found: readonly Skill[]): Skill[] {
  const direct = new Set(found.filter((s) => s.omitted === null && !s.linked).map((s) => s.real));
  const seen = new Set<string>();
  const out: Skill[] = [];
  for (const skill of found) {
    if (skill.omitted === null && skill.linked) {
      if (direct.has(skill.real) || seen.has(skill.real)) continue;
      seen.add(skill.real);
    }
    out.push(skill);
  }
  return out;
}

function sharedPhraseFindings(counted: readonly Skill[]): Finding[] {
  const index = new Map<string, string[]>();
  for (const skill of counted) {
    if (skill.router) continue;
    for (const phrase of skill.phrases) {
      let holders = index.get(phrase);
      if (holders === undefined) {
        holders = [];
        index.set(phrase, holders);
      }
      const id = skillId(skill);
      if (!holders.includes(id)) holders.push(id);
    }
  }
  return [...index.keys()]
    .sort(cmpCodepoint)
    .filter((phrase) => index.get(phrase)!.length > 1)
    .map((phrase) => new Finding(KIND_SHARED_PHRASE, [...index.get(phrase)!].sort(cmpCodepoint), phrase));
}

/** One record per subject, carrying the count, the bytes and the paths. */
function omissionRecords(found: readonly Skill[]): Omission[] {
  const records: Omission[] = [];
  for (const subject of OMISSION_ORDER) {
    const members = found.filter((s) => s.omitted === subject);
    if (members.length === 0) continue;
    records.push(
      new Omission(
        subject,
        members.length,
        members.reduce((sum, s) => sum + descriptionBytes(s), 0),
        members.map((s) => s.relpath).join(', '),
      ),
    );
  }
  return records;
}

// ------------------------------------------------------------------------------ the audit

export interface AuditOptions {
  /** Plugin ids that are switched on, `<plugin>@<marketplace>`. `null` counts everything. */
  readonly enabled?: readonly string[] | null;
  /** The caller's own call counts, keyed by skill id. `null` is NO measurement. */
  readonly usage?: ReadonlyMap<string, number | bigint> | null;
  /** Which family of findings to report; `all` by default. */
  readonly check?: string;
  /** The catalogue byte budget. `null` means the budget finding cannot fire. */
  readonly budget?: number | bigint | null;
  /**
   * The version directory the host actually serves, per `<plugin>@<marketplace>`. Host truth
   * the caller supplies, the same class of argument `enabled` is; a plugin absent from it
   * falls back to the byte order. `null` is every plugin absent.
   */
  readonly versions?: ReadonlyMap<string, string> | null;
}

/**
 * Walk `root` and answer the whole audit.
 *
 * `usage` omitted is not the same as `usage` empty. An empty map is a measurement saying
 * nothing was called; an absent map is no measurement at all, and reporting every skill as
 * `never-invoked` on the strength of it would be an assertion about data this tool was never
 * given. So `never-invoked` fires only when `usage` is supplied — the same discipline
 * `catalogue-over-budget` follows for `budget`.
 *
 * An empty `root` is refused rather than resolved: `Path("")` is `Path(".")` on the reference
 * and `statSync('')` throws here, so the two answered a CWD-relative audit and a refusal for
 * the same input, and the reference's half contradicts the determinism the contract claims.
 *
 * `versions` is the same kind of argument `enabled` is: host truth the caller supplies rather
 * than a fact this tool can read off `root`. It names, per `<plugin>@<marketplace>`, the
 * version directory the host actually serves; a plugin absent from it falls back to the byte
 * order, which is deterministic and — among names that are not versions — arbitrary.
 *
 * `skills`, `catalogueBytes` and `omissions` are reported whatever `check` says: they are the
 * measurement, and `check` selects which family of FINDINGS is worth reporting on top of it.
 */
/** One `SKILL.md` as `scan` hands it back: the record `audit` then counts or omits. */
export interface ScannedSkill {
  readonly id: string;
  readonly relpath: string;
  readonly directory: string;
  readonly marketplace: string;
  readonly plugin: string;
  readonly version: string;
  readonly description: string;
  readonly name: string;
  readonly router: boolean;
  readonly omitted: string | null;
  readonly malformed: string | null;
  readonly phrases: readonly string[];
  readonly bytes: number;
}

/**
 * The scan, decided but not yet reported: every `SKILL.md` found, with `enabled`, the version
 * resolution and the dedupe already applied. `skillaudit._scan` on the reference.
 *
 * ONE seam rather than four calls in a fixed order, because the order IS the rule — the
 * version resolution runs after `enabled` and before the dedupe — and a caller reproducing it
 * by hand can get it wrong or miss an argument the four grow later. The per-skill byte table
 * is the only oracle that can tell a headline that is right from a headline that is right for
 * two cancelling reasons: `audit` is the product surface, this is how a test asks which skill
 * paid what.
 */
function decide(
  root: string,
  enabled: readonly string[] | null,
  versions: ReadonlyMap<string, string> | null,
): Skill[] {
  const tree = scanTree(root);
  let found = tree.files.map((parts) => reach(load(root, parts), root, parts, tree.linked));
  applyEnabled(found, enabled);
  resolveVersions(found, tree.versions, versions);
  found = dropAliases(found);
  applyDedupe(found);
  return found;
}

/** One decided `Skill` as the exported `ScannedSkill` record `scan` and `scanRoots` hand back. */
const toScanned = (s: Skill): ScannedSkill => ({
  id: skillId(s),
  relpath: s.relpath,
  directory: s.directory,
  marketplace: s.marketplace,
  plugin: s.plugin,
  version: s.version,
  description: s.description,
  name: s.name,
  router: s.router,
  omitted: s.omitted,
  malformed: s.malformed,
  phrases: s.phrases,
  bytes: descriptionBytes(s),
});

export function scan(
  root: string,
  enabled: readonly string[] | null = null,
  versions: ReadonlyMap<string, string> | null = null,
): ScannedSkill[] {
  return decide(root, enabled, versions).map(toScanned);
}

/** The argument refusals `audit` and `auditRoots` share, in the order both raise them. */
function checkArgs(check: string, budget: bigint | null): void {
  if (!Object.hasOwn(CHECK_FAMILIES, check)) {
    throw new SkillAuditError(
      `unknown check ${reprValue({ t: 'str', v: check })}; this tool checks: ` +
        `${Object.keys(CHECK_FAMILIES).sort(cmpCodepoint).join(', ')}`,
    );
  }
  if (budget !== null && budget < 0n) throw new SkillAuditError(`budget must not be negative; got ${budget}`);
}

/** One root's three refusals, the same sentences for `audit` and for each labelled root. */
function checkRoot(root: string): void {
  // `Path("")` is `Path(".")` on the reference, so an empty root audited whatever directory
  // the SERVER happened to be standing in — a different answer per host, out of a tool whose
  // whole claim is that it reads `root` and nothing else — while `statSync('')` throws here
  // and answered `no such directory: `. `''` passes JSON-schema `string` and pydantic `str`
  // alike, so it reaches the module; both refuse it in the same sentence now.
  if (root === '') throw new SkillAuditError('root must not be empty; name the directory of skills to scan');
  let stats;
  try {
    stats = statSync(root);
  } catch {
    throw new SkillAuditError(`no such directory: ${root}`);
  }
  if (!stats.isDirectory()) throw new SkillAuditError(`${root} is a file, not a directory of skills`);
}

/**
 * The findings block `audit` and `auditRoots` share, so a one-root audit's bytes cannot move
 * when the many-root one is added. `_findings` on the reference.
 */
function findingsOf(
  found: readonly Skill[],
  check: string,
  budget: bigint | null,
  usage: ReadonlyMap<string, number | bigint> | null,
): { counted: Skill[]; catalogueBytes: number; findings: Finding[] } {
  const counted = found.filter((s) => s.omitted === null);
  const catalogueBytes = counted.reduce((sum, s) => sum + descriptionBytes(s), 0);

  const wanted = new Set(CHECK_FAMILIES[check]!);
  const findings: Finding[] = [];
  if (wanted.has(KIND_SHARED_PHRASE)) findings.push(...sharedPhraseFindings(counted));
  if (wanted.has(KIND_OVER_BUDGET) && budget !== null && BigInt(catalogueBytes) > budget) {
    const over = BigInt(catalogueBytes) - budget;
    findings.push(new Finding(KIND_OVER_BUDGET, [], `${catalogueBytes} > ${budget}, over by ${over}`));
  }
  if (wanted.has(KIND_NEVER_INVOKED) && usage !== null) {
    for (const skill of [...counted].sort((a, b) => cmpCodepoint(skillId(a), skillId(b)))) {
      // `usage.get(id, 0) == 0` on the reference, which never raises: a float compares, and
      // `0.0 == 0` is True. This used to be `BigInt(calls ?? 0) === 0n`, which throws an
      // UNCAUGHT `RangeError` on any fractional value where the reference simply answers.
      // Not reachable through MCP — `pyargs` refuses a non-integer first — but `audit` is an
      // exported entry point and the conformance suite calls it directly.
      const calls = usage.get(skillId(skill)) ?? 0;
      const uncalled = typeof calls === 'bigint' ? calls === 0n : calls === 0;
      if (uncalled) findings.push(new Finding(KIND_NEVER_INVOKED, [skillId(skill)], '0 calls'));
    }
  }
  if (wanted.has(KIND_FRONTMATTER)) {
    for (const skill of [...found].sort((a, b) => cmpCodepoint(skillId(a), skillId(b)))) {
      if (skill.malformed !== null) findings.push(new Finding(KIND_FRONTMATTER, [skillId(skill)], skill.malformed));
    }
  }
  if (wanted.has(KIND_NAME_MISMATCH)) {
    for (const skill of [...counted].sort((a, b) => cmpCodepoint(skillId(a), skillId(b)))) {
      if (skill.name !== '' && skill.name !== skill.directory) {
        findings.push(new Finding(KIND_NAME_MISMATCH, [skillId(skill)], skill.name));
      }
    }
  }
  // `list.sort` is stable on both sides, so within a kind the order above survives.
  findings.sort((a, b) => FINDING_ORDER.indexOf(a.kind as never) - FINDING_ORDER.indexOf(b.kind as never));
  return { counted, catalogueBytes, findings };
}

export function audit(root: string, options: AuditOptions = {}): Audit {
  const enabled = options.enabled ?? null;
  const usage = options.usage ?? null;
  const check = options.check ?? 'all';
  const budget = options.budget === undefined || options.budget === null ? null : BigInt(options.budget);
  const versions = options.versions ?? null;
  checkArgs(check, budget);
  checkRoot(root);

  const found = decide(root, enabled, versions);
  const { counted, catalogueBytes, findings } = findingsOf(found, check, budget, usage);

  return new Audit([root], counted.length, catalogueBytes, findings, omissionRecords(found));
}

// ------------------------------------------------------------------- the labelled roots

/** One directory of skills and the label its `relpath`s carry (#205). */
export interface LabelledRoot {
  readonly label: string;
  readonly path: string;
}

/**
 * `decide` over several LABELLED roots, as one catalogue. `scan_roots` on the reference.
 *
 * Each root is walked and read exactly as `decide` does; `relpath` gains `<label>/`. `enabled`,
 * the version resolution and the dedupe then run ONCE over the concatenation, in root order, so
 * a bare name in two roots is one `duplicate-skill` and the later root wins. A plugin skill
 * never collides with a local one (Amendment A1): the dedupe key carries marketplace and plugin.
 */
function decideMany(
  roots: readonly LabelledRoot[],
  enabled: readonly string[] | null,
  versions: ReadonlyMap<string, string> | null,
): Skill[] {
  let found: Skill[] = [];
  const versionDirs: string[][] = [];
  for (const labelled of roots) {
    const label = labelOf(labelled);
    const root = labelled.path;
    const tree = scanTree(root);
    for (const parts of tree.files) {
      const skill = reach(load(root, parts), root, parts, tree.linked);
      skill.relpath = `${label}/${skill.relpath}`;
      found.push(skill);
    }
    versionDirs.push(...tree.versions);
  }
  versionDirs.sort(cmpParts);
  applyEnabled(found, enabled);
  resolveVersions(found, versionDirs, versions);
  found = dropAliases(found);
  applyDedupe(found);
  return found;
}

/**
 * `r.label`, read by a key held in a binding: `memory/retrieval.ts`'s classes declare a `label()`
 * METHOD, and crabpot, which has no type checker, refuses a member of that name read as a value on
 * any receiver (J86-R). The same own-property read on Node.
 */
const LABEL_KEY = 'label';
function labelOf(r: LabelledRoot): string {
  return r[LABEL_KEY];
}

export function scanRoots(
  roots: readonly LabelledRoot[],
  enabled: readonly string[] | null = null,
  versions: ReadonlyMap<string, string> | null = null,
): ScannedSkill[] {
  return decideMany(roots, enabled, versions).map(toScanned);
}

/**
 * `audit` over several labelled roots as one catalogue — the gatherer's entry (#205).
 * Refuses, in this order: `check` and `budget`; an empty `roots`; a label that is empty, holds
 * `/` or repeats; then each root's path. `Audit.roots` is the root PATHS in order.
 */
export function auditRoots(roots: readonly LabelledRoot[], options: AuditOptions = {}): Audit {
  const check = options.check ?? 'all';
  const budget = options.budget === undefined || options.budget === null ? null : BigInt(options.budget);
  checkArgs(check, budget);
  if (roots.length === 0) throw new SkillAuditError('roots must not be empty; name at least one directory of skills');
  const labels = roots.map((r) => labelOf(r));
  for (const label of labels) {
    if (label === '' || label.includes('/') || labels.filter((l) => l === label).length > 1) {
      throw new SkillAuditError(
        `root label ${reprValue({ t: 'str', v: label })} must be unique, non-empty and hold no '/'`,
      );
    }
  }
  for (const labelled of roots) checkRoot(labelled.path);
  const found = decideMany(roots, options.enabled ?? null, options.versions ?? null);
  const { counted, catalogueBytes, findings } = findingsOf(found, check, budget, options.usage ?? null);
  return new Audit(
    roots.map((r) => r.path),
    counted.length,
    catalogueBytes,
    findings,
    omissionRecords(found),
  );
}
