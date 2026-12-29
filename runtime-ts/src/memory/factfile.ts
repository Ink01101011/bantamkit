/**
 * The fact-file codec: the bytes on disk under `<store>/facts/<name>.md`, both directions.
 *
 * A port of `_write_fact` and the frontmatter half of `_facts` in
 * `runtime-py/src/bantamkit/memory/store.py`. The store itself — `save`, `recall`, the
 * index, scoring, the budget — is NOT here.
 *
 * THE PROPERTY THIS FILE OWES
 * ---------------------------
 * For every fact, the bytes Node writes and the bytes Python writes are identical, and
 * each runtime parses what the other wrote. Both directions matter: the live store already
 * contains 65 files Python wrote, and `_stamp` rewrites a file on every recall hit, so a
 * Node server re-emits Python's files constantly. The differential that proves it runs in
 * `tools/conformance/suites/codec.mjs`; the shapes are pinned in `test/codec.test.mjs`.
 */
import { constructPlain, isArrayIndexKey, PyScalar, safeDumpMapping, YamlEmitError } from './pyyaml.js';
import { pyStrip as strip } from '../pysem.js';
import { skipWellFormed, storeFactText, storeFrontmatter } from './factseams.js';

/**
 * A fact text this codec cannot read. J103-BX (an npm defect older than job B, J103-BR): `name`
 * is the class's own, as Python's class is `FactParseError`; WAS the inherited `'Error'`, so a
 * caught `parseFactText('x')` printed `Error: expected 3 parts ...`. A class field, as
 * `SidecarWriteError`'s (J89-5a: a field is what crabpot compiles).
 */
export class FactParseError extends Error {
  override name = 'FactParseError';
}

/**
 * What one frontmatter value can be.
 *
 * `PyScalar` is not a widening for its own sake: `_facts` in the reference puts
 * `yaml.safe_load`'s answer into the dataclass with no type check, so a hand-edited
 * `description: 2026` really does give the Python store an `int` in a `str` field and the
 * store really does keep working. The three-way is the whole ruling — see `constructPlain`
 * in `pyyaml.ts` for what lands in which arm, and `store.pyText` for how it is rendered.
 */
export type FactValue = string | PyScalar | null;

/**
 * `store.Fact`. `created` is `null` only before a Fact's first write.
 *
 * `source` is the file the Fact was READ FROM — set by `MemoryStore.facts` and by nothing
 * else, absent on a Fact built in memory. `compact` moves THIS path (#122): before it moved
 * `facts/<name>.md` derived from the frontmatter, so a hand-edited `stale.md` whose
 * frontmatter said `name: fresh-one` archived the NEWEST fact and left the stale one live,
 * and a `name: 7` raised for a `facts/7.md` that never existed. The reference's dataclass
 * field is `compare=False`, so nothing here compares it either.
 */
export interface Fact {
  name: FactValue;
  description: FactValue;
  type: FactValue;
  body: string;
  links: FactValue[];
  last_recalled: FactValue;
  created?: FactValue;
  /** #219 / #221. Absent or null = not set; `active` is never written (`formatFact`). */
  outcome?: FactValue;
  status?: FactValue;
  source?: string;
  /**
   * The words the user will type for this fact, in their own language as well as English
   * (#199). Absent and `[]` are the same fact; `formatFact` writes the key only when it is
   * non-empty, so a fact that never had any keeps its bytes. `MemoryStore.readFact` refuses
   * any other shape with `keywords must be a list of strings`, as the reference does.
   */
  keywords?: string[];
  /**
   * Every frontmatter key the store does not own (`OWNED_KEYS`), in file order, with the value
   * the codec read (#199 Task 6, register row (mmmm), user ruling 2026-10-15). `formatFact`
   * re-emits them after the owned keys, so no rewrite loses a hand-written `priority: high`.
   * Absent when there are none. A key the reference's `safe_load` would not read as a string
   * (`true:`, `null:`, `on:`) is not carried, on either side: see `isTextKey`.
   */
  extra?: ReadonlyArray<readonly [string, FactValue | FactValue[]]>;
}

/**
 * The most characters (UTF-16 code units) a frontmatter may have, read or written: more than ten
 * times the longest one measured in 768 fact files.
 */
export const MAX_FRONTMATTER = 32768;

/** The most characters (UTF-16 code units) a whole fact file may have, read or written. */
export const MAX_FACT = 1_048_576;

/** A file of more bytes than this holds more than `MAX_FACT` characters in any UTF-8, so it is not read. */
export const MAX_FACT_BYTES = 4 * MAX_FACT;

/** `tooLongFact` by the size of the file, before it is read. */
export function tooLongFile(bytes: number): string | null {
  return bytes > MAX_FACT_BYTES ? `the file has ${bytes} bytes, and at most ${MAX_FACT} characters are read: shorten it or move it out of facts/` : null;
}

/** Why a fact file of `text` is not read, or null. */
export function tooLongFact(text: string): string | null {
  return text.length > MAX_FACT ? `the file has ${text.length} characters, and at most ${MAX_FACT} are read` : null;
}

/** The deepest a list or mapping may lie in another, read or written. */
export const MAX_FRONTMATTER_DEPTH = 64;

function refuseLong(front: string): void {
  if (front.length > MAX_FRONTMATTER) {
    throw new FactParseError(`the frontmatter has ${front.length} characters, and at most ${MAX_FRONTMATTER} are read`);
  }
}

/** The frontmatter keys `formatFact` writes itself; every other key rides in `Fact.extra`. */
export const OWNED_KEYS: readonly string[] = [
  'name',
  'description',
  'type',
  'created',
  'last_recalled',
  'links',
  'keywords',
  'outcome',
  'status',
];

const OWNED: ReadonlySet<string> = new Set(OWNED_KEYS);

/**
 * Whether PyYAML reads `key` as a `str`. The reference keeps `isinstance(k, str)` keys only:
 * `on:` is `True` and `null:` is `None` there, and this codec reads every key as text, so the
 * two could not spell such a key back alike. Neither carries it.
 */
export function isTextKey(key: string): boolean {
  return typeof constructPlain(key) === 'string';
}

/** `Fact.extra` from a parsed frontmatter: the text keys `OWNED_KEYS` does not name, in order. */
export function extraOf(meta: Record<string, unknown>): Array<[string, FactValue | FactValue[]]> {
  const out: Array<[string, FactValue | FactValue[]]> = [];
  for (const k of Object.keys(meta)) if (!OWNED.has(k) && isTextKey(k)) out.push([k, meta[k] as FactValue | FactValue[]]);
  return out;
}

/** The two outcomes a lesson can carry; the enum `memory_save` accepts (#219). */
export const VALID_OUTCOMES = ['error', 'success'] as const;

/**
 * The memory-keeper / reflexion alias (#219, #221), read-only and never rewritten: `type`,
 * `outcome` and `status` from the top level, falling back to a nested `metadata:` mapping
 * (`loop` for outcome; `done` or `archived` for a done status). `type` is `null` when neither
 * level carries one, which the caller turns into its `KeyError` sentence.
 */
export function lifecycleOf(meta: Record<string, unknown>): {
  type: FactValue;
  outcome: FactValue;
  status: FactValue;
} {
  const raw = meta['metadata'];
  const nested: Record<string, unknown> =
    raw !== null && typeof raw === 'object' && Object.getPrototypeOf(raw) === Object.prototype
      ? (raw as Record<string, unknown>)
      : {};
  const nn = (v: unknown): FactValue => (v === undefined ? null : (v as FactValue));
  const type = meta['type'] !== undefined ? nn(meta['type']) : nn(nested['type']);
  let outcome = nn(meta['outcome']);
  if (outcome === null) {
    const loop = nested['loop'];
    outcome = typeof loop === 'string' && (VALID_OUTCOMES as readonly string[]).includes(loop) ? loop : null;
  }
  let status = nn(meta['status']);
  if (status === null) {
    const ns = nested['status'];
    status = ns === 'done' || ns === 'archived' ? 'done' : null;
  }
  return { type, outcome, status };
}

/** The frontmatter as it comes off disk — exactly the keys the file carries. */
export type FactMeta = Record<string, FactValue | FactValue[]>;

// ------------------------------------------------------------------------ whitespace

/**
 * `str.strip()`, which is NOT `String.prototype.trim()` — `pysem.ts`'s, and no longer a second
 * copy of it (`docs/roadmap-toolbox.md` row 8, entry (n)).
 *
 * Measured over all 0x110000 codepoints: Python strips 29, JS strips 25, and the two sets
 * disagree on six. Python also strips U+001C..U+001F and U+0085; JS also strips U+FEFF.
 * `_write_fact` ends with `fact.body.strip() + "\n"`, so each of those six is a byte of
 * difference in a file the store then compares, hashes and diffs. `docread.ts` had derived
 * the same set independently; the two were diffed over every codepoint and 200,000 random
 * strings before they were merged, and the name stays exported from here.
 */
export const pyStrip = strip;

/**
 * The bytes of a fact file as Python's `Path.read_text(encoding="utf-8")` sees them.
 *
 * Text mode applies universal-newline translation: `\r\n` and a lone `\r` both become
 * `\n`. `readFileSync(p, 'utf8')` does not. Measured in the prep probe: a CRLF fact file
 * splits into 3 frontmatter parts in Python and 1 in Node, so without this the Node store
 * calls a file malformed that the Python store reads fine.
 *
 * The WRITE side deliberately does not mirror Python. See `formatFact`.
 */
export function decodeFactBytes(bytes: Uint8Array): string {
  return new TextDecoder('utf-8').decode(bytes).replace(/\r\n?/g, '\n');
}

// ----------------------------------------------------------------------------- encode

/**
 * The exact bytes `_write_fact` writes, as a string.
 *
 * NEWLINES: both runtimes write LF on every platform, so one Fact gives the same bytes on every
 * machine and every byte count the store computes is the file's. Reading is universal-newline on
 * both sides.
 */
export function formatFact(fact: Fact | ParsedFact): string {
  return storeFactText(fact, formatFactCodec);
}

/** `formatFact`'s bytes from the codec itself (`factseams.ts`: what Python's `factcodec` calls). */
export function formatFactCodec(fact: Fact | ParsedFact): string {
  if (isParsed(fact)) fact = factOfParsed(fact);
  const entries: Array<readonly [string, FactValue | FactValue[]]> = [
    ['name', fact.name],
    ['description', fact.description],
    ['type', fact.type],
    ['created', fact.created ?? null],
    ['last_recalled', fact.last_recalled ?? null],
    ['links', fact.links],
    // #199: only when non-empty, after `links` — the reference's `_fact_text` adds the key
    // to its dict in the same place under the same condition.
    ...(fact.keywords && fact.keywords.length > 0 ? [['keywords', fact.keywords] as const] : []),
    // #219 / #221 (0.36.2): after `keywords`, before the hand-written keys.
    ...(fact.outcome != null ? ([['outcome', fact.outcome]] as Array<[string, FactValue]>) : []),
    ...(fact.status != null && fact.status !== 'active'
      ? ([['status', fact.status]] as Array<[string, FactValue]>)
      : []),
    // #199 Task 6: after the owned keys, in the order the file had them.
    ...(fact.extra ?? []).filter(([k]) => !OWNED_KEYS.includes(k)),
  ];
  for (const [key, value] of entries) refuseUnreadable(key, value);
  const front = safeDumpMapping(entries);
  if (front.length > MAX_FRONTMATTER) {
    throw new YamlEmitError(`cannot emit a frontmatter of ${front.length} characters: at most ${MAX_FRONTMATTER} are read back`);
  }
  const text = '---\n' + front + '---\n\n' + pyStrip(fact.body) + '\n';
  if (text.length > MAX_FACT) {
    throw new YamlEmitError(`cannot write a fact of ${text.length} characters: at most ${MAX_FACT} are read back`);
  }
  return text;
}

/** A list or a plain-object mapping, the two collections a frontmatter value can be. */
function isCollection(value: unknown): boolean {
  return (
    Array.isArray(value) ||
    (value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype)
  );
}

/**
 * Refuse, before a byte is written, a frontmatter entry the readers refuse (J103-BX, J103-BR m1,
 * J103-B6's stopped shapes): this writer never writes what this codec and the store do not read
 * back.
 *
 * WAS: written, then refused by the next read on both runtimes (programmatic reach, through a
 * `Fact` or `formatFact`): `{}` at any depth (`top: {}`, read `"{" starts a flow mapping`), a list
 * or mapping inside a key the store owns (`links: [['a']]`, written `- - a`), an array-index key at
 * the top level (`'7': x`, read `frontmatter line is not a plain "key:" mapping entry`), and since
 * J103-BX a list or mapping as `name`, `description` or `type` (`malformed ...: <key> is not a
 * scalar`). NOW each is a `YamlEmitError`, in the emitter's `cannot emit` family; the top-level
 * key in the nested key's sentence.
 */
function refuseUnreadable(key: string, value: unknown): void {
  const owned = OWNED_KEYS.includes(key);
  if (!owned && isArrayIndexKey(key)) {
    throw new YamlEmitError(
      `cannot emit key ${key}: an array-index key is listed first by Object.entries, so the mapping no longer holds its own order`,
    );
  }
  if ((key === 'name' || key === 'description' || key === 'type') && isCollection(value)) {
    throw new YamlEmitError(`cannot emit ${key}: a list or mapping inside a key the store owns does not read back`);
  }
  // An explicit stack, not recursion: a value nests as deep as a caller builds it. A collection
  // seen before is left to the emitter, which refuses it by name (an alias, or a cycle).
  const stack: Array<[unknown, string, number]> = [[value, key, 0]];
  const seen = new Set<unknown>();
  while (stack.length > 0) {
    const [v, path, depth] = stack.pop()!;
    if (!isCollection(v) || seen.has(v)) continue;
    seen.add(v);
    if (depth >= MAX_FRONTMATTER_DEPTH) {
      throw new YamlEmitError(`cannot emit ${key}: lists and mappings more than ${MAX_FRONTMATTER_DEPTH} levels deep do not read back`);
    }
    if (owned && depth > 0) {
      throw new YamlEmitError(`cannot emit ${path}: a list or mapping inside a key the store owns does not read back`);
    }
    if (Array.isArray(v)) {
      for (let i = (v as unknown[]).length - 1; i >= 0; i -= 1) stack.push([(v as unknown[])[i], `${path}[${i}]`, depth + 1]);
      continue;
    }
    const items = Object.entries(v as Record<string, unknown>);
    if (items.length === 0) {
      throw new YamlEmitError(`cannot emit ${path}: an empty mapping is written as {}, which does not read back`);
    }
    for (let i = items.length - 1; i >= 0; i -= 1) stack.push([items[i]![1], `${path}.${items[i]![0]}`, depth + 1]);
  }
}

/** What `parseFactText` returns: the frontmatter exactly as the file carries it, and the body. */
export interface ParsedFact {
  meta: FactMeta;
  body: string;
}

/** `{meta, body}` and not a `Fact`: a `Fact` always carries `name`, a parse never does at the top. */
function isParsed(fact: Fact | ParsedFact): fact is ParsedFact {
  return typeof fact === 'object' && fact !== null && 'meta' in fact && !('name' in fact);
}

/**
 * `parseFactText`'s result as the `Fact` the store would build from it (#176), so
 * `formatFact(parseFactText(x))` writes the bytes a recall stamp writes back for `x`.
 *
 * WAS: `formatFact` took only a `Fact`, and handed `{meta, body}` it emitted `meta` as an
 * unknown key and threw `cannot emit undefined for key name` — two exported functions whose
 * shapes did not meet. NOW: the same mapping `_facts` makes — `name`, `description` and
 * `type` are required (Python's `KeyError`, named here), `created` and `last_recalled` may
 * be absent, and `links` is `list(meta.get("links") or [])`.
 */
function factOfParsed(parsed: ParsedFact): Fact {
  const { meta, body } = parsed;
  const alias = lifecycleOf(meta as Record<string, unknown>);
  for (const key of ['name', 'description', 'type']) {
    if (key === 'type' ? !('type' in meta) && alias.type === null : !(key in meta)) {
      throw new FactParseError(
        `formatFact: the frontmatter has no '${key}' key, and a fact must carry name, description and type`,
      );
    }
  }
  const one = (key: string): FactValue => meta[key] as FactValue;
  return {
    name: one('name'),
    description: one('description'),
    type: alias.type,
    outcome: alias.outcome,
    status: alias.status,
    created: meta['created'] === undefined ? null : one('created'),
    last_recalled: meta['last_recalled'] === undefined ? null : one('last_recalled'),
    links: pyList(meta['links']),
    ...(Array.isArray(meta['keywords']) && meta['keywords'].every((k) => typeof k === 'string')
      ? { keywords: [...(meta['keywords'] as string[])] }
      : {}),
    ...(extraOf(meta).length > 0 ? { extra: extraOf(meta) } : {}),
    body,
  };
}

/**
 * `bool(value)` for a frontmatter value.
 *
 * `_facts` asks it twice — `meta.get("links") or []` and `meta.get("created") or
 * _mtime_date(path)` — and the answer is not "is it a non-empty string". A `PyScalar`
 * carries Python's own answer (`0`, `0.0` and `false` are falsy; a `date` never is), an
 * empty list is falsy, and `undefined` stands for the absent key.
 */
export function pyTruthy(value: FactValue | FactValue[] | undefined): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return value !== '';
  if (Array.isArray(value)) return value.length > 0;
  return value.truthy;
}

/**
 * `list(meta.get("links") or [])`.
 *
 * A string is iterated into its CHARACTERS, which the spread does over codepoints — the
 * same faithful-not-tidy answer as before. What is new is the last arm: `list(7)` is a
 * `TypeError` in Python and the `except (ValueError, KeyError, yaml.YAMLError)` in `_facts`
 * does NOT catch it, so it escapes the store with CPython's own sentence rather than
 * becoming `malformed fact file …`. That is reproduced, message and escape route both,
 * because a caller that catches `MemoryValidationError` would swallow one and not the
 * other. Not fixed in `runtime-py` (invariant 8) — registered.
 */
export function pyList(value: FactValue | FactValue[] | undefined): FactValue[] {
  if (!pyTruthy(value)) return [];
  if (Array.isArray(value)) return [...value];
  if (typeof value === 'string') return [...value];
  const e = new TypeError(`'${(value as PyScalar).pyType}' object is not iterable`);
  e.name = 'TypeError';
  throw e;
}

// ----------------------------------------------------------------------------- decode

/**
 * `text.split("---\n", 2)` plus `yaml.safe_load(front)`, and the `body.strip()` after it.
 *
 * Python unpacks the split into three names, so fewer than three parts is a `ValueError`
 * that `_facts` turns into `MemoryValidationError`. Here it is a `FactParseError`; the
 * sentence the model finally sees is the store's to phrase, not this module's.
 */
export function parseFactText(text: string): { meta: FactMeta; body: string } {
  const parts = splitFactText(text);
  if (parts.length !== 3) {
    throw new FactParseError(`expected 3 parts from split('---\\n', 2), got ${parts.length}`);
  }
  return { meta: parseFrontmatterCodec(parts[1]!), body: pyStrip(parts[2]!) };
}

/**
 * A fact file's three parts, `pySplit(text, '---\n', 2)` with ONE difference (J103-B6): the
 * CLOSING fence is a `---` line, not the first `---\n` anywhere after the opening one.
 *
 * WAS: `text.split("---\n", 2)`, so a frontmatter line that ENDED in `---` closed the
 * frontmatter there. The writer puts one there for any value that ends in `---` at a line end
 * (`description: abc---`, a `- z---` link, a wrap after a ` --- `), so `memory_save` with the
 * description `a subject---` wrote a file the next read refused (`'type'`: the keys after it had
 * become body), and a link `link---` came back `link` with the rest of the frontmatter in the
 * body. NOW the first `---\n` that starts a line (or follows the opening fence directly) closes
 * it; the writer never starts a frontmatter line with `---` (it quotes the scalar `---`, and a
 * continuation line is indented). A file with no such line is split as before, so every file
 * that read before still reads. The opening fence is unchanged.
 */
export function splitFactText(text: string): string[] {
  const open = text.indexOf('---\n');
  if (open === -1) return [text];
  const start = open + 4;
  const first = text.indexOf('---\n', start);
  let at = first;
  while (at !== -1 && at !== start && text[at - 1] !== '\n') at = text.indexOf('---\n', at + 1);
  if (at === -1) return pySplit(text, '---\n', 2);
  const parts = [text.slice(0, open), text.slice(start, at), text.slice(at + 4)];
  // J103-BX (J103-BR m3): WAS, from J103-B6, a hand-written file whose frontmatter line ENDED in
  // `---` with body text before the next `---` line (`note: x---` then `body line`, then `---`)
  // stopped reading (`frontmatter line is not a plain "key:" mapping entry: "body line"`); it read
  // before, closed at that line end. NOW, only when the two splits differ and the line-start one
  // does not parse while the old one does, the old one is the answer: every file that read
  // before J103-B6 reads again, and every file J103-B6 made readable keeps its new reading.
  if (first !== at) {
    const old = [parts[0]!, text.slice(start, first), text.slice(first + 4)];
    if (parts[1]!.length <= MAX_FRONTMATTER && !parses(parts[1]!) && parses(old[1]!)) return old;
  }
  return parts;
}

/** Whether `parseFrontmatter` reads `front` (for `splitFactText`'s fallback only). */
function parses(front: string): boolean {
  try {
    parseFrontmatterCodec(front);
    return true;
  } catch {
    return false;
  }
}

/**
 * `str.split(sep, maxsplit)` — JS's `String.split` has no maxsplit and would over-split.
 *
 * Exported because `store._facts` does this split ITSELF in the reference, and needs the
 * part count to build Python's own `ValueError` text for a truncated file. Two spellings of
 * one split is how the two would drift.
 */
export function pySplit(text: string, sep: string, maxsplit: number): string[] {
  const out: string[] = [];
  let from = 0;
  while (out.length < maxsplit) {
    const at = text.indexOf(sep, from);
    if (at === -1) break;
    out.push(text.slice(from, at));
    from = at + sep.length;
  }
  out.push(text.slice(from));
  return out;
}

/**
 * The frontmatter mapping, for the language `safeDumpMapping` emits and no more.
 *
 * RULING — SCOPE. This is not a YAML parser and does not try to be. It accepts a
 * root-level block mapping of plain keys whose values are plain, single-quoted or
 * double-quoted scalars (wrapped or not), `[]`, or a block sequence of such scalars at
 * column 0 — which is exactly what PyYAML emits for a `Fact` at these dump settings —
 * plus, since #120, the two shapes a human writes by hand that the emitter never does:
 * block scalars (`|`, `>`, every chomping and indentation indicator) and a one-line flow
 * sequence of scalars (`[a, 'b c', 2]`), each read exactly as PyYAML reads it, and blank
 * and comment lines between entries — since job67 (#120 ruling) also between, before and after
 * the items of a block sequence, and after a `key: ` that leaves its line empty. Anything else RAISES instead of guessing: every
 * indicator in `REFUSED_INDICATORS`, a nested or multi-line flow sequence, a tab in a
 * plain scalar. Before #120 most of those fell through to the plain-scalar scanner, so
 * `description: |` became the text `| hand edited block` and the first recall stamped
 * that guess back to disk; the conformance suite now generates 1500 frontmatters a run and
 * requires the port never to answer one differently from PyYAML. The reason is the failure mode this whole unit
 * exists for: a parser that silently produces something plausible for input it does not
 * understand turns a hand-edited fact file into a wrong `Fact`, and nothing anywhere
 * reports it. A raise is visible; `_facts` already has a sentence for it.
 *
 * KNOWN NON-IDENTICAL BEHAVIOUR, registered rather than hidden: for input outside that
 * language, Python and Node both fail but with different message text (PyYAML's scanner
 * error vs this module's). `_facts` interpolates that text into
 * `malformed fact file {name}: {e}`, so the string a model sees for a corrupt file is not
 * byte-identical across runtimes. Making it identical would mean porting PyYAML's scanner
 * diagnostics, which is a far larger surface than the codec, and no test in
 * `runtime-py/tests` pins those strings. Owner: whichever unit takes `_facts`.
 */
export function parseFrontmatter(front: string): FactMeta {
  return storeFrontmatter(front, parseFrontmatterCodec);
}

/**
 * `parseFrontmatter` from the codec itself: no store's answer in between (`factseams.ts`). The
 * hook's native mirror reads with it (J103-B1), and so does Python's `factcodec`.
 */
export function parseFrontmatterCodec(front: string): FactMeta {
  refuseLong(front);
  // J103-B6: the whole block language the writer emits, for a hand-written key; the nine keys
  // the store owns keep the #120 language (see `readMapping`).
  const usual = readUsual(front);
  if (usual !== null) return usual;
  const meta = readMapping(front, true, 0);
  // #212: only a `\u`/`\U` escape can put a surrogate into a strict-UTF-8 file's frontmatter,
  // so without one there is nothing to normalise and the walk is skipped (the reference's
  // `store.well_formed_frontmatter` makes the same test).
  return front.includes('\\u') || front.includes('\\U') ? (wellFormedValue(meta) as FactMeta) : meta;
}

/**
 * The frontmatter in the #120 language alone, one level of nesting and scalar sequence items
 * (J103-B6): what `parseFrontmatter` read before J103-B6, for the skill file, which reads a
 * `SKILL.md` frontmatter with it (owner rulings 2026-11-29 and 2026-11-30: Python as Node). A
 * skill file is not a fact file and the fact writer never writes one, so the round trip that
 * widened `parseFrontmatter` is not its question, and its answers do not move.
 */
export function parseFrontmatterFlat(front: string): FactMeta {
  refuseLong(front);
  const meta = readMapping(front, false, 0);
  return front.includes('\\u') || front.includes('\\U') ? wellFormedMeta(meta) : meta;
}

type Read = FactValue | FactValue[];

/**
 * One entry as the writer writes nearly every one: `key: text` (wrapped or not), `key: 'text'` with no
 * quote inside, `key: []`, or `key:` and its `- text` lines, through the line's end. A plain text starts
 * with a letter or a character past ASCII, and no `:` in it has a blank after it. The groups: key, plain
 * text, quoted text, items. An entry starts a line, so a long line is tried once.
 */
const USUAL_ENTRY =
  /(?<![^\n])([A-Za-z_][A-Za-z0-9_-]*):(?: ([^\x00-@[-`{-\x7f][^\n\t:]*(?::(?=[^ \n])[^\n\t:]*)*(?:\n +[^ \n\t:][^\n\t:]*(?::(?=[^ \n])[^\n\t:]*)*)*)| '([^'\n]*)'| \[\]|((?:\n- [^\x00-@[-`{-\x7f][^\n\t:]*(?::(?=[^ \n])[^\n\t:]*)*)+))\n/;

/** Blanks and line breaks other than the space, the tab and `\n`: they end a key as those do. */
const OTHER_BLANKS = ['\r', '\x85', '\u2028', '\u2029'];

/** The plain texts that start with a letter and are not text to YAML 1.1. */
const NOT_TEXT: ReadonlySet<string> = new Set(
  ['yes', 'no', 'true', 'false', 'on', 'off', 'null'].flatMap((w) => [w, w[0]!.toUpperCase() + w.slice(1), w.toUpperCase()]),
);

const usualText = (text: string): FactValue => (NOT_TEXT.has(text) ? constructPlain(text) : text);

/**
 * What `readMapping` answers for a frontmatter whose every entry is a `USUAL_ENTRY`, with a match for
 * each entry and not a step for each token; null for any other, which `readMapping` reads.
 */
function readUsual(front: string): FactMeta | null {
  if (front.includes(' #') || front.includes(' \n') || OTHER_BLANKS.some((c) => front.includes(c))) return null;
  const parts = front.split(USUAL_ENTRY) as Array<string | undefined>;
  const last = parts.length - 1;
  if (last === 0 || parts[last] !== '') return null;
  const entries: Array<[string, Read]> = [];
  for (let i = 0; i < last; i += 5) {
    if (parts[i] !== '') return null;
    const plain = parts[i + 2];
    const quoted = parts[i + 3];
    const items = parts[i + 4];
    let value: Read;
    if (plain !== undefined) value = usualText(plain.includes('\n') ? plain.replace(/\n +/g, ' ') : plain);
    else if (quoted !== undefined) value = quoted;
    else value = items === undefined ? [] : items.slice(3).split('\n- ').map(usualText);
    entries.push([parts[i + 1]!, value]);
  }
  return Object.fromEntries(entries);
}

/**
 * The index after the blank and comment lines that start at `pos`: `/^(?: *(?:#[^\n]*)?\n)*\/` from
 * there, without a copy of the rest of the text. `toEnd`: the last one may end with the text.
 */
function skipBlankLines(front: string, pos: number, toEnd = false): number {
  let at = pos;
  for (;;) {
    let i = at;
    while (front[i] === ' ') i += 1;
    if (front[i] === '#') {
      const eol = front.indexOf('\n', i);
      i = eol === -1 ? front.length : eol;
    }
    if (front[i] !== '\n') {
      if (toEnd && i >= front.length) return front.length;
      return at;
    }
    at = i + 1;
  }
}

/** `text` without the spaces at its end. */
function withoutEndSpaces(text: string): string {
  let end = text.length;
  while (end > 0 && text[end - 1] === ' ') end -= 1;
  return end === text.length ? text : text.slice(0, end);
}

/**
 * A block mapping whose keys sit at column 0 of `front`.
 *
 * `deep` false is the #120 language exactly as it stood before J103-B6: plain keys
 * (`[A-Za-z_][A-Za-z0-9_-]*`), a value that is a scalar, a one-line flow sequence, a column-0
 * block sequence of scalars, or a one-level mapping of `  key: scalar` lines.
 *
 * `deep` true (J103-B6, the round trip J103-B1 found broken: the codec WROTE shapes it then
 * refused, 301 of 1,500 fuzz facts) adds every block shape `safeDumpMapping` writes, read as
 * PyYAML reads it: a key PyYAML writes quoted or plain outside that pattern (`'True':`,
 * `a b:`, `ключ:`), a `? key` / `: value` complex key, a mapping or sequence at any depth
 * (an indented block is cut out, outdented and read as its own document), and a sequence item
 * or complex value that is itself a collection (`- - a`, `- k: v`, `- []`, `: - a`). Each was
 * refused by name before; the shapes #120's ruling (2026-10-15) made final stay refused (an
 * anchor, a tag, a flow mapping, `{}` among them), as does anything else outside this.
 *
 * At the ROOT (`depth` 0; a collection inside another is one deeper), a key the store owns (`OWNED_KEYS`) keeps the #120 language for its value even
 * when `deep`: the store renders those values as text, and a collection inside `links` (or a
 * deeper one inside `description`) is where JS's `String` and Python's `str` part, which no
 * ruling covers (J103-B6 stopped on it). A hand-written key rides in `Fact.extra` and is only
 * carried and written back, so it takes the whole language.
 */
function readMapping(front: string, deep: boolean, depth: number): FactMeta {
  // The entries in file order, made an object ONCE by `Object.fromEntries` (#316 G3, J89-1F):
  // each key an own data property, so a `__proto__:` line is a key as it is to PyYAML, never
  // the object's prototype (`meta[key] =` dropped it, and a save over the fact lost the line).
  // A repeated key keeps its first place and its last value, as assignment did.
  const entries: Array<[string, Read]> = [];
  let pos = 0;
  while (pos < front.length) {
    // A blank line, or a line holding only a comment, is not an entry to PyYAML's scanner
    // (`scan_to_next_token` steps over both), so it is not one here either. A block scalar's
    // trailing `#` line at column 0 is the shape that needs this (#120).
    const first = front[pos];
    if (first === '\n' || first === ' ' || first === '#') {
      const next = skipBlankLines(front, pos, true);
      if (next > pos) {
        pos = next;
        continue;
      }
    }
    let name: string;
    const key = /^([A-Za-z_][A-Za-z0-9_-]*):/.exec(front.slice(pos, front.indexOf('\n', pos) + 1 || undefined));
    if (key) {
      name = key[1]!;
      pos += key[0].length;
    } else if (deep && front[pos] === '?' && blankOrEnd(front[pos + 1])) {
      const [k, value, next] = readComplexEntry(front, pos, depth);
      entries.push([k, value]);
      pos = next;
      continue;
    } else {
      const wide = deep ? scanKey(front, pos) : null;
      if (wide === null) {
        throw new FactParseError(`frontmatter line is not a plain "key:" mapping entry: ${line(front, pos)}`);
      }
      [name, pos] = wide;
    }
    // J103-BX (m5): a value on the key's own line (`key: v`, the shape of nearly every key the
    // writer emits) is read without `readValue`'s call, its blank-line test and its tuple; that
    // arm of `readValue` is this same `readSameLine`.
    const c = front[pos + 1];
    let value: Read;
    if (front[pos] === ' ' && c !== undefined && c !== ' ' && c !== '#' && c !== '\n') {
      [value, pos] = readSameLine(front, pos + 1, name);
    } else {
      [value, pos] = readValue(front, pos, name, deep, deep, depth, depth === 0);
    }
    entries.push([name, value]);
  }
  return Object.fromEntries(entries);
}

/** A value on its key's line, from `pos` (past the `: `), through the line's end. */
function readSameLine(front: string, pos: number, label: string): [Read, number] {
  const [value, end] = scanNode(front, pos);
  const at = skipTrailingComment(front, end);
  if (at < front.length && front[at] !== '\n') {
    throw new FactParseError(`trailing content after the value of "${label}": ${line(front, at)}`);
  }
  return [value, at + 1];
}

/**
 * The value after `key:` (`pos` just past the colon), and the index of the line after it. `deep`
 * is the value's language; `keys` whether the mapping around it has the whole language's keys, so
 * that a column-0 `-x:` after a block sequence is the next key and not a malformed item.
 */
function readValue(
  front: string,
  pos: number,
  label: string,
  deep: boolean,
  keys: boolean,
  depth: number,
  root = false,
): [Read, number] {
  let value: Read;
  // `key: ` and `key: # c` hold nothing on their own line either, so a block sequence on
  // the lines below is their value, as it is for a bare `key:` — PyYAML reads
  // `links: \n- a` as `[a]`, and the port refused it (#120 ruling, block sequences).
  if (front[pos] === ' ') {
    let at = pos + 1;
    while (front[at] === ' ') at += 1;
    if (front[at] === '#') {
      const eol = front.indexOf('\n', at);
      at = eol === -1 ? front.length : eol;
    }
    if (front[at] === '\n') pos = at;
  }
  if (front[pos] === '\n') {
    pos += 1;
    // At the ROOT a key the store owns keeps the #120 language (see `readMapping`). Asked here,
    // where a value on the lines below is read, not for every key (J103-BX, m5: the load cost).
    if (root && deep && OWNED_KEYS.includes(label)) deep = false;
    // Blank and comment lines between `key:` and its first `- ` are stepped over, as
    // PyYAML's scanner steps over them (#120 ruling: blank lines in a block sequence).
    const first = skipBlankLines(front, pos);
    if (startsItem(front, first)) {
      [value, pos] = scanBlockSequence(front, first, deep, keys, depth + 1);
    } else if (deep) {
      // J103-B6: an indented mapping or sequence of any depth, read as a document of its own.
      const block = indentedBlock(front, pos);
      const node = block === null ? null : readCollection(block.text, depth + 1);
      if (block !== null && node !== null) {
        [value, pos] = [node, block.end];
      } else {
        value = null; // `key:` with nothing after it is null in YAML
      }
    } else {
      const nested = scanNestedMapping(front, pos);
      if (nested !== null) {
        [value, pos] = [nested[0] as unknown as FactValue, nested[1]];
      } else {
        value = null; // `key:` with nothing after it is null in YAML
      }
    }
  } else if (front[pos] === ' ') {
    [value, pos] = readSameLine(front, pos + 1, label);
  } else {
    throw new FactParseError(`expected " " or end of line after "${label}:"`);
  }
  return [value, pos];
}

/**
 * A key PyYAML reads on one line that the plain pattern does not take (J103-B6): a single- or
 * double-quoted scalar, or a plain scalar up to the first `:` followed by a blank, then that
 * `:`. Returns the key's text and the index just past the colon, or null when `pos` holds no
 * such key. A plain key is its text, as every key here is (`on:` is the key `on`, and the
 * store drops a key that is not text to YAML, `isTextKey`); one PyYAML cannot construct
 * (`<<:`, `=:`, an impossible date) is not a key, nor is one holding a tab or a YAML 1.1 line
 * break, which PyYAML's scanner reads otherwise. Nor is an array-index key (`1:`, `'7':`), quoted
 * or not: a JS object lists those first, so the mapping would no longer hold the file's order
 * (the writer refuses one in a nested mapping for the same reason, `isArrayIndexKey`).
 */
function scanKey(front: string, pos: number): [string, number] | null {
  const key = scanKeyText(front, pos);
  return key !== null && /^(?:0|[1-9][0-9]{0,9})$/.test(key[0]) && Number(key[0]) < 4294967295 ? null : key;
}

function scanKeyText(front: string, pos: number): [string, number] | null {
  const nl = front.indexOf('\n', pos);
  const eol = nl === -1 ? front.length : nl;
  const ch = front[pos];
  if (ch === "'" || ch === '"') {
    let quoted: [string, number];
    try {
      quoted = scanQuoted(front, pos, ch);
    } catch (e) {
      if (e instanceof FactParseError) return null;
      throw e;
    }
    let j = quoted[1];
    if (j > eol) return null;
    while (front[j] === ' ') j += 1;
    return front[j] === ':' && blankOrEnd(front[j + 1]) ? [quoted[0], j + 1] : null;
  }
  let j = pos;
  while (j < eol && !(front[j] === ':' && blankOrEnd(front[j + 1]))) j += 1;
  if (j >= eol) return null;
  const text = withoutEndSpaces(front.slice(pos, j));
  if (text === '' || ch === ' ' || /[\t\r\x85\u2028\u2029]/.test(text) || text.includes(' #')) return null;
  if (',[]{}#&*!|>\'"%@`'.includes(ch!) || ('-?:'.includes(ch!) && blankOrEnd(front[pos + 1]))) return null;
  try {
    constructPlain(text);
  } catch {
    return null;
  }
  return [text, j + 1];
}

/**
 * `? key` / `: value` (J103-B6): the form PyYAML writes for a key it cannot write simple (123
 * codepoints or more, empty, or over several lines). The key is one scalar; the value follows a
 * `:` at the start of the next line that holds anything, and is a scalar, a collection on that
 * line (`: - a`, `: k: v`) or a block below it. No `:` line is a null value, as in PyYAML.
 */
function readComplexEntry(front: string, pos: number, depth: number): [string, Read, number] {
  let at = pos + 1;
  while (front[at] === ' ') at += 1;
  if (at >= front.length || front[at] === '\n') {
    throw new FactParseError(`frontmatter line is not a plain "key:" mapping entry: ${line(front, pos)}`);
  }
  const keyBlock = compactBlock(front, at);
  const [key, used] = scanNode(keyBlock.text, 0);
  if (typeof key !== 'string' || keyBlock.text.slice(skipTrailingComment(keyBlock.text, used)).trim() !== '') {
    throw new FactParseError(`frontmatter line is not a plain "key:" mapping entry: ${line(front, pos)}`);
  }
  let i = keyBlock.end;
  const next = skipBlankLines(front, i);
  if (!(front[next] === ':' && blankOrEnd(front[next + 1]))) return [key, null, i];
  i = next + 1;
  let v = i;
  while (front[v] === ' ') v += 1;
  if (v < front.length && front[v] !== '\n' && startsCollection(front, v)) {
    const block = compactBlock(front, v);
    return [key, readCollection(block.text, depth + 1)!, block.end];
  }
  const [value, end] = readValue(front, i, key, true, true, depth);
  return [key, value, end];
}

/** Whether a `-` and a space, a line's end or the text's end stand at `pos`. */
function startsItem(front: string, pos: number): boolean {
  const after = front[pos + 1];
  return front[pos] === '-' && (after === ' ' || after === '\n' || after === undefined);
}

/** Whether a collection starts at `pos` on its line: `- `, `? ` or a key and its `:`. */
function startsCollection(front: string, pos: number): boolean {
  const ch = front[pos];
  if ((ch === '-' || ch === '?') && blankOrEnd(front[pos + 1])) return true;
  return /^[A-Za-z_][A-Za-z0-9_-]*:(?:[ \n]|$)/.test(front.slice(pos, front.indexOf('\n', pos) + 1 || undefined)) ||
    scanKey(front, pos) !== null;
}

/**
 * A mapping or a sequence whose first line holding anything starts at column 0 of `text`, read
 * to the end of `text`; null when that line starts neither (a scalar is not read from a block).
 */
function readCollection(text: string, depth: number): Read | null {
  const first = skipBlankLines(text, 0);
  if (startsItem(text, first)) {
    const [items, end] = scanBlockSequence(text, first, true, true, depth);
    const rest = skipBlankLines(text, end, true);
    if (rest < text.length) {
      throw new FactParseError(`frontmatter line is not a plain "key:" mapping entry: ${line(text, rest)}`);
    }
    return items;
  }
  if (!startsCollection(text, first)) return null;
  refuseDeep(depth);
  return readMapping(text, true, depth) as unknown as FactValue;
}

function refuseDeep(depth: number): void {
  if (depth > MAX_FRONTMATTER_DEPTH) {
    throw new FactParseError(`a list or mapping more than ${MAX_FRONTMATTER_DEPTH} levels deep is not read`);
  }
}

/**
 * The lines from `start` that hold an indented block: the first line holding anything sets the
 * indent (none at column 0), and the block runs while each line is blank or indented at least
 * that far (a comment line at any indent above 0 too). Outdented by the indent and ended with
 * `\n`; `end` is the index of the line after its last line holding anything.
 */
function indentedBlock(front: string, start: number): { text: string; end: number } | null {
  let i = start;
  let indent = -1;
  while (i < front.length) {
    const nl = front.indexOf('\n', i);
    const text = front.slice(i, nl === -1 ? front.length : nl);
    const lead = /^ */.exec(text)![0].length;
    if (lead < text.length) {
      indent = lead;
      break;
    }
    i = nl === -1 ? front.length : nl + 1;
  }
  if (indent <= 0) return null;
  return blockLines(front, i, i + indent, indent);
}

/** The block of a collection starting at `pos` mid-line (`- ` item, `? ` key, `: ` value). */
function compactBlock(front: string, pos: number): { text: string; end: number } {
  return blockLines(front, front.lastIndexOf('\n', pos - 1) + 1, pos, column(front, pos));
}

function blockLines(front: string, lineStart: number, first: number, indent: number): { text: string; end: number } {
  const out: string[] = [];
  let kept = 0;
  let end = lineStart;
  let i = lineStart;
  while (i < front.length) {
    const nl = front.indexOf('\n', i);
    const stop = nl === -1 ? front.length : nl;
    const text = front.slice(i === lineStart ? first : i, stop);
    if (i !== lineStart) {
      const lead = /^ */.exec(text)![0].length;
      const blankLine = lead === text.length;
      if (!blankLine && lead < indent && !(lead > 0 && text[lead] === '#')) break;
      out.push(text.slice(Math.min(indent, lead)));
      if (!blankLine) kept = out.length;
    } else {
      out.push(text);
      kept = 1;
    }
    i = nl === -1 ? front.length : nl + 1;
    if (kept === out.length) end = i;
  }
  return { text: `${out.slice(0, kept).join('\n')}\n`, end };
}

/**
 * Each lone surrogate a lone U+FFFD (#212) — the rule a UTF-8 encode already applies here,
 * which is how this port wrote U+FFFD to disk while the reference raised. Named once so the
 * read applies it on purpose rather than leaving it to whichever writer runs first.
 */
const LONE_SURROGATES = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

/** `text` with every lone surrogate replaced by U+FFFD; the reference's `store.well_formed`. */
export function wellFormed(text: string): string {
  return skipWellFormed(text, replaceLoneSurrogates);
}

function replaceLoneSurrogates(text: string): string {
  return text.replace(LONE_SURROGATES, '\ufffd');
}

/**
 * THE ONE SEAM (#212): a fact file is UTF-8, so a lone surrogate can only arrive through a
 * double-quoted YAML escape, and every frontmatter read — the store's, the hot index's, the
 * native shape's — comes through `parseFrontmatter`. Normalised here, the in-memory fact
 * holds the same text the reference's `well_formed_value` gives it, and every writer after
 * (the index, a recall stamp, an MCP reply) agrees with Python instead of with its encoder.
 * Keys are plain YAML words here (`[A-Za-z_]…`), so only values can hold one.
 */
/**
 * `store.well_formed_value` (#212) over a whole read: every string at any depth, keys too
 * (J103-B6). `wellFormedMeta` normalised the top-level values and the items of a top-level
 * list only, which was the whole of what the codec read until a mapping or a sequence could
 * nest; the reference has always walked every depth, keys included.
 */
function wellFormedValue(value: unknown): unknown {
  if (typeof value === 'string') return wellFormed(value);
  if (Array.isArray(value)) return value.map(wellFormedValue);
  if (value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    // Rebuilt by `Object.fromEntries`, so a `__proto__` key stays a key (J89-1F).
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]): [string, unknown] => [wellFormed(k), wellFormedValue(v)]),
    );
  }
  return value;
}

function wellFormedMeta(meta: FactMeta): FactMeta {
  // Rebuilt by `Object.fromEntries`, not assigned key by key, so a `__proto__` key stays a key.
  const out: Array<[string, FactValue | FactValue[]]> = [];
  for (const [k, v] of Object.entries(meta)) {
    if (typeof v === 'string') out.push([k, wellFormed(v)]);
    else if (Array.isArray(v)) out.push([k, v.map((x) => (typeof x === 'string' ? wellFormed(x) : x))]);
    else out.push([k, v]);
  }
  return Object.fromEntries(out);
}

/**
 * A one-level block mapping of `  key: scalar` lines, which is the shape the memory-keeper
 * `metadata:` block takes (#219). Anything else indented under a bare `key:` is `null` here,
 * and the caller's next-line check refuses it as it always did.
 */
function scanNestedMapping(front: string, start: number): [Record<string, FactValue | FactValue[]>, number] | null {
  // Own keys by `Object.fromEntries`, as in `parseFrontmatter`: `  __proto__: x` is a key (J89-1F).
  const out: Array<[string, FactValue | FactValue[]]> = [];
  let pos = start;
  let indent = -1;
  let any = false;
  while (pos < front.length) {
    const eol = front.indexOf('\n', pos);
    const end = eol === -1 ? front.length : eol;
    const text = front.slice(pos, end);
    const m = /^( +)([A-Za-z_][A-Za-z0-9_-]*):(?= |$)/.exec(text);
    if (m === null || (indent !== -1 && m[1]!.length !== indent)) break;
    indent = m[1]!.length;
    const [value, after] = scanNode(text + '\n', m[0].length);
    const tail = skipTrailingComment(text + '\n', after);
    if (tail < text.length) {
      throw new FactParseError(`trailing content after the value of "${m[2]}": ${line(text, tail)}`);
    }
    out.push([m[2]!, value]);
    any = true;
    pos = eol === -1 ? front.length : eol + 1;
  }
  return any ? [Object.fromEntries(out), pos] : null;
}

function line(text: string, pos: number): string {
  const end = text.indexOf('\n', pos);
  return JSON.stringify(text.slice(pos, end === -1 ? undefined : end));
}

/**
 * What a YAML indicator this codec does NOT implement means to PyYAML, keyed by the
 * character that starts the value. RULING (#120): each of these RAISES a named
 * `FactParseError` instead of falling through to `scanPlain`. Before #120 they fell through,
 * so `description: &a x` was read as the string `&a x` where Python reads `x`, and the first
 * recall stamped that guess back to disk quoted — the hand-edited YAML was gone for good.
 * A refusal names the file and changes nothing; a guess rewrites it.
 *
 * `|` and `>` are not here: block scalars ARE implemented (`scanBlockScalar`). Nor is `[`:
 * a one-line flow sequence of scalars is implemented (`scanFlowSequence`). Nor is `#`: a
 * comment where the value should be leaves the value null, which is what PyYAML reads.
 */
const REFUSED_INDICATORS: Record<string, string> = {
  '&': 'an anchor',
  '*': 'an alias',
  '!': 'a tag',
  '%': 'a directive',
  '@': 'a reserved indicator',
  '`': 'a reserved indicator',
  '{': 'a flow mapping',
  '}': 'a flow-mapping end outside a flow collection',
  ']': 'a flow-sequence end outside a flow collection',
  ',': 'a flow-entry separator outside a flow collection',
  '\t': 'a tab, which cannot start a YAML token',
};

/** `'\0 \t\r\n\x85\u2028\u2029'` in PyYAML's scanner: end of input, whitespace or a break. */
function blankOrEnd(ch: string | undefined): boolean {
  return ch === undefined || ' \t\r\n\x85\u2028\u2029'.includes(ch);
}

function refuseIndicator(front: string, pos: number, what: string): never {
  throw new FactParseError(
    `${JSON.stringify(front[pos])} starts ${what} — YAML this codec does not implement, ` +
      `so it is refused rather than read as plain text: ${line(front, pos)}`,
  );
}

/**
 * After a value: spaces, then an optional comment to end of line. PyYAML's
 * `scan_to_next_token` skips exactly that (spaces, never tabs), so `'x' # note` and
 * `[a]#note` are the value and nothing more. A plain scalar has already eaten its own
 * ` #` comment, and a block scalar ends at a line break, so this is a no-op for both.
 */
function skipTrailingComment(front: string, pos: number): number {
  let i = pos;
  while (front[i] === ' ') i += 1;
  if (front[i] === '#') {
    while (i < front.length && front[i] !== '\n') i += 1;
    return i;
  }
  return i === front.length || front[i] === '\n' ? i : pos;
}

/** A single-line-or-wrapped scalar starting at `pos`. Returns the value and the index after it. */
function scanNode(front: string, pos: number): [FactValue | FactValue[], number] {
  // PyYAML steps over SPACES before a token (never tabs), so `description:   'x'` is `x`
  // and not the plain text `'x'` it used to be here.
  while (front[pos] === ' ') pos += 1;
  const ch = front[pos];
  if (ch === undefined || ch === '\n') return [null, pos]; // `key:   ` is null, as `key:` is
  if (ch === '#') {
    // A comment where the value should be: the value is empty, so null.
    const eol = front.indexOf('\n', pos);
    return [null, eol === -1 ? front.length : eol];
  }
  if (ch === "'") return scanQuoted(front, pos, "'");
  if (ch === '"') return scanQuoted(front, pos, '"');
  if (ch === '[') return scanFlowSequence(front, pos);
  if (ch === '|' || ch === '>') return scanBlockScalar(front, pos);
  const refused = REFUSED_INDICATORS[ch];
  if (refused !== undefined) refuseIndicator(front, pos, refused);
  if ((ch === '-' || ch === '?' || ch === ':') && blankOrEnd(front[pos + 1])) {
    refuseIndicator(
      front,
      pos,
      ch === '-' ? 'a sequence entry' : ch === '?' ? 'a mapping key' : 'a mapping value',
    );
  }
  return scanPlain(front, pos);
}

/** The column of `pos`: characters since the last `\n`. PyYAML's `self.column`. */
function column(front: string, pos: number): number {
  return pos - (front.lastIndexOf('\n', pos - 1) + 1);
}

/**
 * A block scalar, `|` (literal) or `>` (folded), with its chomping and indentation
 * indicators. A port of PyYAML's `scan_block_scalar` and its three helpers, line for line,
 * including the folding rule PyYAML picked where the spec is ambiguous (a more-indented
 * line keeps its break). Implemented rather than refused (#120) because it is the shape a
 * human reaches for when a description runs to two lines, and refusing it bricks the whole
 * store for Node while Python serves it.
 *
 * The value is a mapping value or a column-0 sequence item, so PyYAML's `self.indent` is 0
 * and `min_indent` is 1 in both places. Returns the value and the index of the `\n` that ends
 * its last consumed line (or the end of input), the same contract `scanPlain` keeps.
 *
 * Line breaks other than `\n` (`\x85`, `\u2028`, `\u2029`, a stray `\r`) are breaks to
 * PyYAML and not to this port, so a block scalar holding one is refused, not misread.
 */
function scanBlockScalar(front: string, pos: number): [string, number] {
  const folded = front[pos] === '>';
  const bad = (why: string): FactParseError =>
    new FactParseError(`while scanning a block scalar, ${why}: ${line(front, pos)}`);
  const digit = (c: string | undefined): boolean => c !== undefined && c >= '0' && c <= '9';
  let i = pos + 1;

  // scan_block_scalar_indicators
  let chomping: boolean | null = null;
  let increment: number | null = null;
  if (front[i] === '+' || front[i] === '-') {
    chomping = front[i] === '+';
    i += 1;
    if (digit(front[i])) {
      increment = Number(front[i]);
      if (increment === 0) throw bad('expected indentation indicator in the range 1-9, but found 0');
      i += 1;
    }
  } else if (digit(front[i])) {
    increment = Number(front[i]);
    if (increment === 0) throw bad('expected indentation indicator in the range 1-9, but found 0');
    i += 1;
    if (front[i] === '+' || front[i] === '-') {
      chomping = front[i] === '+';
      i += 1;
    }
  }
  if (!(i === front.length || front[i] === ' ' || front[i] === '\n')) {
    throw bad(`expected chomping or indentation indicators, but found ${JSON.stringify(front[i])}`);
  }

  // scan_block_scalar_ignored_line
  while (front[i] === ' ') i += 1;
  if (front[i] === '#') {
    while (i < front.length && front[i] !== '\n') {
      if ('\r\x85\u2028\u2029'.includes(front[i]!)) throw bad('a line break other than \\n');
      i += 1;
    }
  }
  if (i < front.length && front[i] !== '\n') {
    throw bad(`expected a comment or a line break, but found ${JSON.stringify(front[i])}`);
  }
  if (i < front.length) i += 1;

  // Where the line of `i` starts, so that a column (PyYAML's `self.column`) is a subtraction.
  let lineStart = i;

  // scan_block_scalar_breaks
  const scanBreaks = (indent: number): string[] => {
    const chunks: string[] = [];
    while (i - lineStart < indent && front[i] === ' ') i += 1;
    while (front[i] === '\n') {
      chunks.push('\n');
      i += 1;
      lineStart = i;
      while (i - lineStart < indent && front[i] === ' ') i += 1;
    }
    return chunks;
  };

  const minIndent = 1;
  let indent: number;
  let breaks: string[];
  if (increment === null) {
    // scan_block_scalar_indentation
    breaks = [];
    let maxIndent = 0;
    while (front[i] === ' ' || front[i] === '\n') {
      if (front[i] === '\n') {
        breaks.push('\n');
        i += 1;
        lineStart = i;
      } else {
        i += 1;
        maxIndent = Math.max(maxIndent, i - lineStart);
      }
    }
    indent = Math.max(minIndent, maxIndent);
  } else {
    indent = minIndent + increment - 1;
    breaks = scanBreaks(indent);
  }

  const chunks: string[] = [];
  let lineBreak = '';
  while (i - lineStart === indent && i < front.length) {
    chunks.push(...breaks);
    const leadingNonSpace = front[i] !== ' ' && front[i] !== '\t';
    const eol = front.indexOf('\n', i);
    const end = eol === -1 ? front.length : eol;
    const text = front.slice(i, end);
    if (/[\r\x85\u2028\u2029]/.test(text)) throw bad('a line break other than \\n');
    chunks.push(text);
    i = end;
    lineBreak = i < front.length ? '\n' : '';
    if (lineBreak) {
      i += 1;
      lineStart = i;
    }
    breaks = scanBreaks(indent);
    if (i - lineStart === indent && i < front.length) {
      if (folded && lineBreak === '\n' && leadingNonSpace && front[i] !== ' ' && front[i] !== '\t') {
        if (breaks.length === 0) chunks.push(' ');
      } else {
        chunks.push(lineBreak);
      }
    } else {
      break;
    }
  }
  if (chomping !== false) chunks.push(lineBreak);
  if (chomping === true) chunks.push(...breaks);

  // What follows must be the next entry at column 0 (or nothing). A less-indented line that
  // is not at column 0 is a parser error to PyYAML (`|\n  a\n x` is measured), so it is one
  // here; nothing after the scalar is read as part of it. The one exception is a comment,
  // which PyYAML's `scan_to_next_token` steps over at any column.
  if (i < front.length && i !== lineStart && front[i] === '#') {
    const eol = front.indexOf('\n', i);
    return [chunks.join(''), eol === -1 ? front.length : eol];
  }
  if (i < front.length && i !== lineStart) {
    throw new FactParseError(`content after a block scalar is not at column 0: ${line(front, i)}`);
  }
  return [chunks.join(''), i === front.length ? i : i - 1];
}

/**
 * A flow sequence on ONE line, of plain, single- or double-quoted scalars: `[a, 'b c', 2]`.
 * A port of how PyYAML's scanner reads a plain scalar at `flow_level > 0` (it ends at `,`,
 * `?`, `[`, `]`, `{`, `}`, at `: ` and at ` #`), with each item resolved exactly as a
 * mapping value is. A trailing comma is allowed, as PyYAML allows it.
 *
 * RULING (#120): the empty `[]` was all this accepted before, and `links: [a, b]` made Node
 * refuse the whole store while Python served it. What is still REFUSED, each a named
 * `FactParseError`: a nested collection (`[a, [b]]`, `[a, {b: c}]`), a single-pair mapping
 * (`[a: b]`, `[? x]`), and a sequence that continues onto the next line. Python reads all
 * three; registered in `docs/porting.md` with the other scanner shapes.
 */
function scanFlowSequence(front: string, pos: number): [FactValue[], number] {
  const eol = front.indexOf('\n', pos);
  const end = eol === -1 ? front.length : eol;
  const refuse = (why: string): never => {
    throw new FactParseError(`a flow sequence ${why} is outside this codec's language: ${line(front, pos)}`);
  };
  const items: FactValue[] = [];
  let i = pos + 1;
  const skipSpaces = (): void => {
    while (front[i] === ' ') i += 1;
  };
  skipSpaces();
  if (front[i] === ']') return [items, i + 1];
  for (;;) {
    if (i >= end) refuse('that continues past its line');
    const ch = front[i]!;
    if (ch === "'" || ch === '"') {
      const [value, next] = scanQuoted(front, i, ch);
      if (next > end) refuse('whose quoted item spans lines');
      items.push(value);
      i = next;
    } else if (ch === '[' || ch === '{') {
      refuse('holding a nested collection');
    } else if (ch === '?' || ch === ':') {
      refuse('holding a mapping entry');
    } else if (ch === '-' && blankOrEnd(front[i + 1])) {
      refuse('holding a block sequence entry');
    } else if (REFUSED_INDICATORS[ch] !== undefined || ch === '#' || ch === '|' || ch === '>') {
      refuseIndicator(front, i, ch === '#' ? 'a comment' : ch === '|' || ch === '>' ? 'a block scalar' : REFUSED_INDICATORS[ch]!);
    } else {
      // scan_plain at flow_level > 0, confined to this line.
      let text = '';
      let spaces = '';
      for (;;) {
        if (front[i] === '#') break;
        let length = 0;
        for (;;) {
          const c = front[i + length];
          if (blankOrEnd(c)) break;
          if (c === ':' && (blankOrEnd(front[i + length + 1]) || ',[]{}'.includes(front[i + length + 1]!))) break;
          if (',?[]{}'.includes(c!)) break;
          length += 1;
        }
        if (length === 0) break;
        text += spaces + front.slice(i, i + length);
        i += length;
        const from = i;
        while (front[i] === ' ') i += 1;
        spaces = front.slice(from, i);
        if (i >= end) refuse('that continues past its line');
        if (spaces === '' || front[i] === '#') break;
      }
      items.push(constructPlain(text));
    }
    skipSpaces();
    if (front[i] === ']') return [items, i + 1];
    if (front[i] !== ',') {
      if (front[i] === ':' || front[i] === '?') refuse('holding a mapping entry');
      if (i >= end) refuse('that continues past its line');
      refuse(`with ${JSON.stringify(front[i])} where "," or "]" belongs`);
    }
    i += 1;
    skipSpaces();
    if (front[i] === ']') return [items, i + 1];
    if (front[i] === ',') refuse('with an empty entry');
  }
}

/**
 * A plain scalar and its wrapped continuation lines.
 *
 * A continuation line is one that starts with a space; a new mapping key and a sequence
 * dash both sit at column 0, so nothing else is needed to find the end. Line breaks fold
 * to a single space, which is the inverse of the emitter dropping the space it broke at.
 */
function scanPlain(front: string, pos: number): [FactValue, number] {
  const pieces: string[] = [];
  let i = pos;
  for (;;) {
    const eol = front.indexOf('\n', i);
    const raw = eol === -1 ? front.slice(i) : front.slice(i, eol);
    // A ` #` starts a comment in a plain scalar. PyYAML's emitter never produces one — it
    // quotes instead — so this only matters for a hand-edited file, where matching what
    // Python reads is the point.
    const hash = raw.indexOf(' #');
    const cut = hash === -1 ? raw : raw.slice(0, hash);
    // A tab is not whitespace to PyYAML's PURE-PYTHON plain-scalar scanner
    // (`scan_plain_spaces` takes spaces only), and a tab cannot start a token, so `x\t` and
    // `a\tb` are a ScannerError to `yaml.SafeLoader` (#120, measured). libyaml does NOT reject
    // them: `CSafeLoader` reads `a\tb` as `'a\tb'` and `x\t` as `'x'` (measured J89-1F,
    // PyYAML 6.0.3), and runtime-py's read falls back to libyaml when it is installed
    // (`factcodec._pyyaml_load`), so there the reference READS what this codec refuses. The
    // sentence below names the pure scanner, the PyYAML that does reject it (J89-1F reported it
    // said `PyYAML rejects it too`, false wherever libyaml is installed; corrected by J89-2 on the
    // orchestrator's ruling: the refusal itself is unchanged, the `node-refuses` class).
    if (cut.includes('\t')) {
      throw new FactParseError(
        `a tab inside a plain scalar is not readable YAML — PyYAML's pure-Python scanner rejects it too: ${line(front, i)}`,
      );
    }
    const piece = withoutEndSpaces(cut).replace(/^ +/, '');
    if (pieces.length > 0 && piece === '') {
      // A continuation line that is only spaces, or spaces and a comment, ENDS the scalar
      // when the next line holding anything else is not a continuation — PyYAML reads
      // `- a\n  \n- b` and `x: a\n  # c\ny: b` that way (#120, user ruling 2026-10-15: the
      // blank lines hand edits put inside a block sequence). The scalar ends at the last
      // line that held content; the caller steps over the blank lines. A blank line followed
      // by more continuation text folds in PyYAML and is still refused here, by name.
      const after = skipBlankLines(front, i);
      if (after >= front.length || front[after] !== ' ') {
        i -= 1; // back onto the `\n` that ended the last content line
        break;
      }
      throw new FactParseError('a blank line inside a plain scalar is outside this codec\'s language');
    }
    pieces.push(piece);
    const next = eol === -1 ? front.length : eol + 1;
    if (hash !== -1) {
      // The comment ran to end of line; the value ends here.
      i = eol === -1 ? front.length : eol;
      break;
    }
    if (next >= front.length || front[next] !== ' ') {
      i = eol === -1 ? front.length : eol;
      break;
    }
    i = next;
  }
  const value = pieces.join(' ');
  // `:` followed by a blank ends a plain scalar in PyYAML's block context, whatever precedes
  // it — `a: b` and `a:` are both `mapping values are not allowed here`. The old pattern
  // demanded a blank BEFORE the colon too, so `a: b` was answered (#120, measured).
  if (/:([ \t]|$)/.test(value)) {
    throw new FactParseError(
      `a plain scalar containing ": " is not readable YAML — PyYAML rejects it too: ${JSON.stringify(value)}`,
    );
  }
  return [resolvePlain(value), i];
}

/**
 * RULING — WHAT A PLAIN SCALAR RESOLVES TO. Decided by N10; the reason the old ruling stood
 * on was measured false by N8 and is deleted with the behaviour it justified.
 *
 * PyYAML resolves a plain scalar by pattern, so a hand-edited `created: 2026-08-23` comes
 * back as a `datetime.date` and `links:\n- 12` as an `int`. This function used to RAISE for
 * every tag but `str` and `null`, on the belief — written into the comment as if it were a
 * ruling — that Python "reaches the model as a `TypeError` several frames away". It does
 * not. Measured against the reference over 26 shapes, CPython raises on FOUR (three
 * out-of-range timestamps and the two constructor-less tags) and answers on the rest: it
 * interpolates the value, writes a working `index.md` line, answers `memory_recall`, stamps
 * the file and accepts the next `memory_save`. A bare `created: 2026-08-23` round-trips
 * through `_stamp` unquoted.
 *
 * What the raise COST was not a wrong sentence, it was the store: one such file made
 * `memory_recall`, `memory_save` and the index rebuild all raise `MemoryValidationError`
 * naming that one file, while a Python server bound to the same directory kept working.
 * Fact files are Markdown a human is invited to edit, so the shape is reachable — 13 of 17
 * scalar shapes N8 tried did it. Nothing this codec WRITES is affected: every value it
 * emits is quoted when quoting is what keeps the tag.
 *
 * So: `constructPlain` builds what `SafeConstructor` builds, and the store renders it with
 * `pyText`. The full width — which tags are constructed, which raise, and the three shapes
 * where CPython and this codec genuinely disagree because this codec has no SCANNER — is
 * written at `constructPlain` in `pyyaml.ts` and re-measured by the `frontmatter scalar`
 * scenarios in `tools/conformance/suites/store.mjs` on every run.
 */
function resolvePlain(value: string): FactValue {
  // The constructor lives with the emitter and the resolver: the quoting decision on the
  // way out is the same question this asks on the way in.
  return constructPlain(value);
}

/**
 * A quoted scalar, from its opening quote to its closing one, across as many lines as it
 * takes. Line folding is YAML's: one break becomes a space, n>1 breaks become n-1
 * newlines, and whitespace either side of a break is dropped. That is the exact inverse of
 * `write_single_quoted`'s `breaks` arm, which emits one extra break so that a `\n` in the
 * value survives as a blank line on disk.
 */
function scanQuoted(front: string, pos: number, quote: "'" | '"'): [string, number] {
  const out: string[] = [];
  let i = pos + 1;
  for (;;) {
    if (i >= front.length) {
      throw new FactParseError(`unterminated ${quote === "'" ? 'single' : 'double'}-quoted scalar`);
    }
    const ch = front[i]!;
    if (ch === quote) {
      if (quote === "'" && front[i + 1] === "'") {
        out.push("'");
        i += 2;
        continue;
      }
      return [out.join(''), i + 1];
    }
    if (quote === '"' && ch === '\\') {
      const next = front[i + 1];
      if (next === '\n') {
        // An escaped line break contributes nothing, and the indent after it is not content.
        i += 2;
        while (front[i] === ' ' || front[i] === '\t') i += 1;
        continue;
      }
      const [text, used] = unescape(front, i);
      out.push(text);
      i += used;
      continue;
    }
    if (ch === '\n') {
      while (out.length > 0 && /^[ \t]$/.test(out[out.length - 1]!)) out.pop();
      let breaks = 0;
      while (front[i] === '\n') {
        breaks += 1;
        i += 1;
        while (front[i] === ' ' || front[i] === '\t') i += 1;
      }
      out.push(breaks === 1 ? ' ' : '\n'.repeat(breaks - 1));
      continue;
    }
    out.push(ch);
    i += 1;
  }
}

/** The reader's half of `ESCAPE_REPLACEMENTS`, plus the numeric escapes. */
const UNESCAPE = new Map<string, string>([
  ['0', '\0'],
  ['a', '\x07'],
  ['b', '\b'],
  ['t', '\t'],
  ['\t', '\t'],
  ['n', '\n'],
  ['v', '\v'],
  ['f', '\f'],
  ['r', '\r'],
  ['e', '\x1b'],
  [' ', ' '],
  ['"', '"'],
  ['/', '/'],
  ['\\', '\\'],
  ['N', '\x85'],
  ['_', '\xa0'],
  ['L', '\u2028'],
  ['P', '\u2029'],
]);

const NUMERIC_ESCAPE: Record<string, number> = { x: 2, u: 4, U: 8 };

function unescape(front: string, at: number): [string, number] {
  const code = front[at + 1];
  if (code === undefined) throw new FactParseError('a double-quoted scalar ends in a backslash');
  const simple = UNESCAPE.get(code);
  if (simple !== undefined) return [simple, 2];
  const width = NUMERIC_ESCAPE[code];
  if (width === undefined) throw new FactParseError(`unknown escape \\${code}`);
  const digits = front.slice(at + 2, at + 2 + width);
  if (!new RegExp(`^[0-9A-Fa-f]{${width}}$`).test(digits)) {
    throw new FactParseError(`malformed \\${code} escape: ${JSON.stringify(digits)}`);
  }
  return [String.fromCodePoint(parseInt(digits, 16)), 2 + width];
}

/** Whether a sequence entry's `-` is at `at` (`keys`: only a `-` a blank or the end follows). */
function isEntry(front: string, at: number, keys: boolean): boolean {
  return front[at] === '-' && (!keys || blankOrEnd(front[at + 1]));
}

/**
 * A block sequence whose dashes are at column 0 — the only shape PyYAML emits here.
 * (`deep`, J103-B6: an item may also be a collection; see `readMapping`.)
 *
 * An item resolves exactly as a mapping value does, so `links:\n- 12` is a one-element list
 * holding an `int` in both runtimes. It used to raise `a sequence item must be a string`,
 * which took the whole store down for a file Python read.
 */
function scanBlockSequence(
  front: string,
  pos: number,
  deep: boolean,
  keys: boolean,
  depth: number,
): [FactValue[], number] {
  refuseDeep(depth);
  const items: FactValue[] = [];
  let i = pos;
  for (;;) {
    // A blank line, or one holding only a comment, between two items does not end the
    // sequence — PyYAML reads `links:\n- a\n\n- b` as `[a, b]` (#120, user ruling
    // 2026-10-15; it was refused by name until then). Only a `-` at column 0 continues it.
    const next = skipBlankLines(front, i);
    // (`keys`, J103-B6: a `-` that no blank follows starts a KEY such as `-x:`, which ends
    // the sequence, as it does to PyYAML; the #120 language has no such key.)
    if (isEntry(front, next, keys)) i = next;
    if (!(i < front.length && isEntry(front, i, keys))) break;
    if (front[i + 1] === '\n' || i + 1 === front.length) {
      // `- ` with nothing after it is a null item, which `list()` keeps and `represent_none`
      // writes back as `- null`. Python has no complaint about it, so neither does this.
      items.push(null);
      i += 2;
      continue;
    }
    if (front[i + 1] !== ' ') {
      throw new FactParseError(`expected "- " at the start of a sequence item: ${line(front, i)}`);
    }
    if (deep) {
      // J103-B6: an item that is itself a collection, as the writer writes one (`- - a`,
      // `- k: v`, `- ? k`), read from its block, outdented to the column it starts at.
      let at = i + 2;
      while (front[at] === ' ') at += 1;
      if (at < front.length && front[at] !== '\n' && startsCollection(front, at)) {
        const block = compactBlock(front, at);
        items.push(readCollection(block.text, depth + 1) as FactValue);
        i = block.end;
        continue;
      }
    }
    const [value, end] = scanNode(front, i + 2);
    if (Array.isArray(value) && !deep) {
      // A nested block sequence is outside the emitter's language and outside this codec's.
      // (J103-B6: in the whole language a one-line flow sequence item, `- []`, is a list.)
      throw new FactParseError('a nested sequence item is not in this codec\'s language');
    }
    items.push(value as FactValue);
    const after = skipTrailingComment(front, end);
    if (after < front.length && front[after] !== '\n') {
      throw new FactParseError(`trailing content after a sequence item: ${line(front, after)}`);
    }
    i = after + 1;
  }
  return [items, i];
}

// ------------------------------------------------------------------------------ clock

/**
 * `date.today().isoformat()`, which is LOCAL.
 *
 * `new Date().toISOString().slice(0, 10)` is UTC and is a different date for part of every
 * day — measured against CPython under four zones and twelve instants, the local getters
 * agreed in all twelve and the UTC slice disagreed in four. `created` and `last_recalled`
 * are written with this, while shift-work's `ts` is UTC; they are not the same clock and
 * the store must not borrow one for the other.
 *
 * The parameter exists so a caller can freeze it. Every comparison against Python is
 * otherwise a race across midnight, and `_stamp` fires on every recall hit.
 */
export function todayLocal(now: Date = new Date()): string {
  const pad = (n: number, w = 2): string => String(n).padStart(w, '0');
  return `${pad(now.getFullYear(), 4)}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
