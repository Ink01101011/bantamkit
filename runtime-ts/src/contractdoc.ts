/**
 * The pack's YAML subset reader, and the contract loader that reads `contracts/<name>.yaml`
 * through it.
 *
 * #316 G11 (J103-D4): written once here and compiled to Python by `crabpot`
 * (`runtime-py/src/bantamkit/_generated/contractdoc.py`). `contract.ts` re-exports every name, and
 * `bantamkit/contract.py`'s `load_contract` calls the compiled loader, so the Python runtime no
 * longer reads a contract with `yaml.safe_load`. Directions (J99-1's families C1-C5, derived by the
 * planner and accepted by the owner as Q10 on 2026-12-11; docs/porting.md, J103-D1 and J103-D4):
 *
 * - C1: YAML outside the subset (a BOM, `---`/`...`, block or folded scalars, single quotes, flow
 *   collections, anchors, quoted keys, a value over two lines, a plain value that is not a string)
 *   is refused on both runtimes with this file's `ContractParseError` (Python read it with PyYAML);
 * - C2: a malformed document is one `ContractParseError` line naming the line (Python raised
 *   PyYAML's multi-line `ScannerError` / `ParserError` / `ComposerError`);
 * - C3: a line YAML refuses is refused here too (Node read it): a tab outside a double-quoted value
 *   or a comment, `: ` inside a plain value, a YAML line break (U+0085, U+2028, U+2029) outside a
 *   double-quoted value, a character YAML does not allow in a stream, a plain value opening with an
 *   indicator YAML reserves;
 * - C4: a key is its text (`yes:` is the key `"yes"`, where PyYAML built `True`), and a line breaks
 *   only at `\n` (U+0085 inside a double-quoted value is kept, where PyYAML folded it to a space);
 * - C5: an empty or comment-only document is the empty mapping, so the loader names every missing
 *   key (Python crashed with `TypeError`); a document that is not a mapping is refused.
 *
 * THE SUBSET, which is what the shipped `assets/contracts/default.yaml` is (86 lines: comments,
 * one blank line, `name: default`, and 44 `key: "<double-quoted scalar>"` entries on one line each):
 *
 *   - whole-line comments (`#`, after spaces) and blank lines (spaces only);
 *   - one optional `---` before the first entry;
 *   - root entries `key: value`, the key plain text up to the first `:` (which a space or the line's
 *     end follows), not opening with a YAML indicator;
 *   - a value that is a double-quoted scalar closing on its own line (YAML 1.1's escape table in
 *     full), or a plain scalar on one line that PyYAML's resolver reads as a string; either may be
 *     followed by a comment.
 *
 * Everything the reader answers, `yaml.safe_load` answers too, to the same mapping, except the two
 * C4 rules above (the sweep of J103-D4 and `--suite validate`'s comparison of the shipped asset
 * against `yaml.safe_load` measure it). Anything else raises `ContractParseError` naming the line:
 * the failure mode of guessing is a contract key whose value is subtly wrong, reaching the model as
 * a malformed sentence nobody notices; the failure mode of raising is loud. SAFE, in the sense the
 * word carries for YAML, is structural: no tag handling, no anchor or alias expansion, no merge
 * key, no constructor dispatch. One left-to-right pass, no backtracking.
 *
 * ONE MODULE, TWO ENTRY POINTS. `parseContractDocument` is the contract's flat subset above.
 * `parseAssetDocument` (#316 J105-PT33) reads what the other YAML files of `assets/` use (profiles,
 * rubrics, eval tasks, the perturbation and devteam manifests); its subset is written at
 * `AssetReader`. Both answer only what `yaml.safe_load` answers and refuse the rest with one
 * `ContractParseError` sentence naming the line.
 */
import { assetsRoot, AssetNotFound } from './assets.js';
import { BantamError } from './errors.js';
import { pyExists, pyJoin, pyReadText } from './memory/pyfs.js';
import { resolveImplicitTag } from './memory/pyyaml.js';
import { parseJsonPlainHostDepth } from './pyjson.js';

/**
 * `contract.REQUIRED_KEYS`, in Python's order: the order the error message lists them.
 *
 * `bantamkit_read_page_next` and `bantamkit_read_unknown_part` are deliberately NOT here: the
 * reference's tuple does not carry them (R1 added the sentences to the asset and not to the tuple),
 * and `missing key(s): ...` lists this tuple verbatim. The renderers fetch those keys at call time
 * and raise by name if one is absent.
 */
export const REQUIRED_KEYS = [
  'schema_instruction',
  'schema_retry',
  'critique_feedback',
  'parse_error',
  'validation_error',
  'json_answer_retry',
  'loop_note',
  'loop_warn',
  'evidence_line',
  'evidence_no_observation',
  'evidence_empty',
  'document_manifest_empty',
  'document_manifest_part',
  'document_manifest_header_row',
  'document_manifest_first_row',
  'document_manifest_last_row',
  'document_manifest_package_media',
  'document_manifest_omitted_media',
  'document_manifest_omitted_blank',
  'document_manifest_omitted_format',
  'document_manifest_omitted_unread_page',
  'document_manifest_unread_no_operator',
  'document_manifest_unread_unmapped',
  'document_manifest_unread_whitespace',
  'document_manifest_unread_no_character',
  'document_manifest_omitted_unmapped',
  'document_manifest_omitted_other',
  'document_page_header',
  'document_page_next',
  'document_page_end',
  'document_page_truncated',
  'document_unknown',
  'document_offset_past_end',
  'document_error',
  'document_paste_preamble',
  'document_paste_part',
  'document_paste_complete',
  'document_paste_truncated',
  'document_paste_none',
  'tool_failed',
  'tool_arguments',
  'tool_arguments_none',
  'tool_argument_types',
  'tool_argument_type',
] as const;

/** A pack YAML document outside the subset this module reads; a `BantamError`. */
export class ContractParseError extends BantamError {}

const OUTSIDE = 'which is outside this reader';

/**
 * The characters YAML 1.1 does not allow in a stream (PyYAML's `Reader.NON_PRINTABLE`, less `\r`,
 * which `pyReadText` has already turned into `\n`, and the surrogates, which strict UTF-8 never
 * decodes to).
 */
const NOT_PRINTABLE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x84\x86-\x9f\ufffe\uffff]/;
/** The line breaks YAML 1.1 knows besides `\n` (C4: this reader breaks a line at `\n` only). */
const YAML_BREAK = /[\x85\u2028\u2029]/;
/** What may stand before a whole-line comment's `#`, or make up a blank line (a tab is refused). */
const BLANK_LEAD = /^[ \t]*$/;
/**
 * A root `key:` head: the key, the colon, and the spaces or tabs after it. The key opens with no
 * YAML indicator and (tested apart, `LEADING_SPACE`) no whitespace.
 */
const ROOT_HEAD = /^([^#:'"[\]{}&*!%@`,|>][^:]*):(?:[ \t]+|$)/;
const LEADING_SPACE = /^\s/;
/** A line opening another document, a tag, an anchor, an alias or a merge key. */
const STRUCTURE = /^\s*(?:[!&*]|<<|---|\.\.\.)/;

/** `U+XXXX`, as the refusals name a character. */
function codePointName(ch: string): string {
  return `U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`;
}

/** How many code points `s` holds (YAML counts characters, not UTF-16 units). */
function codePoints(s: string): number {
  let n = 0;
  for (const _ of s) n += 1;
  return n;
}

/** Strip the spaces YAML strips around a plain scalar (a tab is refused before this runs). */
function stripSpaces(s: string): string {
  let start = 0;
  let end = s.length;
  while (start < end && s[start] === ' ') start += 1;
  while (end > start && s[end - 1] === ' ') end -= 1;
  return s.slice(start, end);
}

/**
 * The document's lines, split at `\r\n`, `\r` and `\n` (CPython's universal newlines, which
 * `loadContract` already applies through `pyReadText`, so a text answers here what the same file
 * answers there; J103-DX), the empty piece after a final break dropped; a character YAML does not
 * allow anywhere in the text is refused first, naming its line.
 */
export function documentLines(text: string): string[] {
  const lines = text.split(/\r\n|\r|\n/);
  if (lines[lines.length - 1] === '') lines.pop();
  for (let i = 0; i < lines.length; i += 1) {
    const bad = NOT_PRINTABLE.exec(lines[i]!);
    if (bad !== null) {
      throw new ContractParseError(
        `line ${i + 1} holds ${codePointName(bad[0]!)}, a character YAML does not allow, ${OUTSIDE}`,
      );
    }
  }
  return lines;
}

/** The refusals every part of a line outside a double-quoted scalar answers to. */
function refuseOutsideQuotes(part: string, lineNumber: number, tabs: boolean): void {
  const brk = YAML_BREAK.exec(part);
  if (brk !== null) {
    throw new ContractParseError(
      `line ${lineNumber} holds ${codePointName(brk[0])}, a YAML line break, outside a ` +
        `double-quoted value, ${OUTSIDE}`,
    );
  }
  if (tabs && part.includes('\t')) {
    throw new ContractParseError(
      `line ${lineNumber} has a tab outside a double-quoted value or a comment, ${OUTSIDE}`,
    );
  }
}

/** Whether `line` is blank or a whole-line comment (refusing a break or a tab before its `#`). */
function isBlankOrComment(line: string, lineNumber: number): boolean {
  const hash = line.indexOf('#');
  const lead = hash === -1 ? line : line.slice(0, hash);
  if (!BLANK_LEAD.test(lead)) return false;
  // YAML ends a comment at U+0085, U+2028 or U+2029 and reads on: refused, as on any other line.
  refuseOutsideQuotes(line, lineNumber, false);
  refuseOutsideQuotes(lead, lineNumber, true);
  return true;
}

/** One root `key: value` line: the key and the text after the colon and its spaces. */
export function readRootEntry(line: string, lineNumber: number): [string, string] {
  if (STRUCTURE.test(line)) {
    throw new ContractParseError(
      `line ${lineNumber} uses a tag, an anchor, an alias or a second document, ${OUTSIDE}`,
    );
  }
  const head = LEADING_SPACE.test(line) ? null : ROOT_HEAD.exec(line);
  const indicator = line[0] === '-' || line[0] === '?';
  const spaced = line.length === 1 || line[1] === ' ' || line[1] === '\t';
  if (head === null || (indicator && spaced) || head[1]!.includes(' #')) {
    throw new ContractParseError(
      `line ${lineNumber} is not a root "key: value" entry, ${OUTSIDE}`,
    );
  }
  refuseOutsideQuotes(head[0], lineNumber, true);
  // YAML's implicit key is at most 1024 characters up to its `:` (PyYAML counts code points).
  if (codePoints(head[1]!) > 1024) {
    throw new ContractParseError(`line ${lineNumber} has a key over 1024 characters, ${OUTSIDE}`);
  }
  return [stripSpaces(head[1]!), line.slice(head[0].length)];
}

/**
 * The subset reader: the shipped contract's shape, every root key to its string value, in file
 * order (a repeated key keeps its first place and takes its last value, as a Python dict does).
 */
export function parseContractDocument(text: string): Map<string, string> {
  const lines = documentLines(text);
  const entries = new Map<string, string>();
  let started = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (isBlankOrComment(line, i + 1)) continue;
    if (!started && stripSpaces(line) === '---') {
      started = true;
      continue;
    }
    started = true;
    const [key, rest] = readRootEntry(line, i + 1);
    entries.set(key, readScalar(rest, i + 1));
  }
  return entries;
}

/** One value, on one line: a double-quoted scalar or a plain one, either with a comment after. */
export function readScalar(rest: string, lineNumber: number): string {
  if (rest.startsWith('"')) {
    const [value, end] = readDoubleQuoted(rest, lineNumber);
    const tail = rest.slice(end);
    const hash = tail.indexOf('#');
    refuseOutsideQuotes(tail, lineNumber, false);
    refuseOutsideQuotes(hash === -1 ? tail : tail.slice(0, hash), lineNumber, true);
    const after = stripSpaces(tail);
    if (after !== '' && !after.startsWith('#')) {
      throw new ContractParseError(
        `line ${lineNumber} has content after the closing quote, ${OUTSIDE}`,
      );
    }
    return value;
  }
  refuseOutsideQuotes(rest, lineNumber, false);
  // A plain scalar ends at ` #`; a `#` right after the colon's spaces opens a comment.
  const cut = rest.startsWith('#') ? 0 : rest.indexOf(' #');
  const raw = cut === -1 ? rest : rest.slice(0, cut);
  refuseOutsideQuotes(raw, lineNumber, true);
  const body = stripSpaces(raw);
  if (body === '' || body.startsWith('|') || body.startsWith('>')) {
    throw new ContractParseError(
      `line ${lineNumber} opens a block scalar or an empty value, ${OUTSIDE}`,
    );
  }
  if (/^['[{!&*]|^\?\s|^:\s/.test(body)) {
    throw new ContractParseError(
      `line ${lineNumber} opens the value with a single quote, a flow collection, a tag, an ` +
        `anchor or an alias, ${OUTSIDE}`,
    );
  }
  if (/^[%@`,\]}]|^[-?:](?: |$)/.test(body)) {
    throw new ContractParseError(
      `line ${lineNumber} opens the value with the YAML indicator '${body[0]!}', ${OUTSIDE}`,
    );
  }
  if (/:(?: |$)/.test(body)) {
    throw new ContractParseError(
      `line ${lineNumber} has ': ' or a final ':' inside a plain value, ${OUTSIDE}`,
    );
  }
  const tag = resolveImplicitTag(body);
  if (tag !== 'tag:yaml.org,2002:str') {
    throw new ContractParseError(
      `line ${lineNumber} is a plain scalar resolving to ${tag}, and every contract value ` +
        'is a string; that is outside this reader',
    );
  }
  return body;
}

/** YAML 1.1's double-quoted escape table, which is a superset of JSON's. */
const YAML_ESCAPES = new Map<string, string>([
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
const YAML_HEX: Record<string, number> = { x: 2, u: 4, U: 8 };

/** The escape whose backslash is `body[at]` and which has a next character: its text and its end. */
function readEscape(body: string, at: number, lineNumber: number): [string, number] {
  const esc = body[at + 1]!;
  const width = YAML_HEX[esc];
  if (width !== undefined) {
    const digits = body.slice(at + 2, at + 2 + width);
    const code = /^[0-9a-fA-F]+$/.test(digits) ? parseInt(digits, 16) : -1;
    if (digits.length !== width || code < 0 || code > 0x10ffff) {
      throw new ContractParseError(`line ${lineNumber} has a malformed \\${esc} escape, ${OUTSIDE}`);
    }
    return [String.fromCodePoint(code), at + 2 + width];
  }
  const mapped = YAML_ESCAPES.get(esc);
  if (mapped === undefined) {
    throw new ContractParseError(`line ${lineNumber} has an unknown escape \\${esc}, ${OUTSIDE}`);
  }
  return [mapped, at + 2];
}

function readDoubleQuoted(body: string, lineNumber: number): [string, number] {
  let out = '';
  let i = 1;
  while (i < body.length) {
    const ch = body[i]!;
    if (ch === '"') return [out, i + 1];
    if (ch !== '\\') {
      out += ch;
      i += 1;
      continue;
    }
    if (body[i + 1] === undefined) break; // a line-continuation fold: multi-line, outside this reader
    const [text, next] = readEscape(body, i, lineNumber);
    out += text;
    i = next;
  }
  throw new ContractParseError(
    `line ${lineNumber} has a double-quoted scalar that does not close on its own line, ${OUTSIDE}`,
  );
}

/** What `parseAssetDocument` answers: what `yaml.safe_load` builds, as JSON has it. */
export type AssetValue = string | number | boolean | null | AssetValue[] | { [key: string]: AssetValue };

/** `---` or `...` at the start of a line: another document begins or this one ends. */
const SEPARATOR = /^(?:---|\.\.\.)(?:[ \t]|$)/;
const BLOCK_HEADER = /^[|>]([+-]?)([1-9]?)([+-]?)(?: *| +#.*)$/;
const PLAIN_INT = /^[-+]?(?:0|[1-9][0-9]*)$/;
const PLAIN_FLOAT = /^([-+]?)([0-9]*)\.([0-9]*)((?:[eE][-+][0-9]+)?)$/;
/** A key JavaScript lists before the others (an array index), so the file's order would be lost. */
const INDEX_KEY = /^(?:0|[1-9][0-9]{0,9})$/;
/** How deep collections may nest: far past any asset, and short of either runtime's stack. */
const ASSET_DEPTH = 64;

function refuse(row: number, what: string): ContractParseError {
  return new ContractParseError(`line ${row + 1} ${what}, ${OUTSIDE}`);
}

/** How many spaces `line` opens with. */
function leadingSpaces(line: string): number {
  let n = 0;
  while (n < line.length && line[n] === ' ') n += 1;
  return n;
}

/** The first position at or after `at` that is not a space. */
function pastSpaces(line: string, at: number): number {
  let i = at;
  while (i < line.length && line[i] === ' ') i += 1;
  return i;
}

/** What a line break followed by `breaks` blank lines folds to. */
function fold(breaks: number): string {
  return breaks === 0 ? ' ' : '\n'.repeat(breaks);
}

/** Whether `line[at]` is a `- ` entry of a block list. */
function isDash(line: string, at: number): boolean {
  return line[at] === '-' && (at + 1 === line.length || line[at + 1] === ' ');
}

/** PyYAML's `check_plain`: whether a plain scalar may open at `line[at]`. */
function opensPlain(line: string, at: number, flow: boolean): boolean {
  const ch = line[at]!;
  if (ch === '-' || (!flow && (ch === '?' || ch === ':'))) {
    const next = line[at + 1];
    return next !== undefined && next !== ' ' && next !== '\t';
  }
  return !'-?:,[]{}#&*!|>\'"%@` \t'.includes(ch);
}

/** The value of a plain scalar: PyYAML's resolver, for the spellings JSON has too. */
function plainValue(text: string, row: number): string | number | boolean | null {
  const tag = resolveImplicitTag(text);
  if (tag === 'tag:yaml.org,2002:str') return text;
  if (tag === 'tag:yaml.org,2002:null') return null;
  if (tag === 'tag:yaml.org,2002:bool') return /^(?:yes|true|on)$/i.test(text);
  if (tag === 'tag:yaml.org,2002:int' && PLAIN_INT.test(text)) {
    const value = Number(text);
    if (Number.isSafeInteger(value)) return value === 0 ? 0 : value;
  }
  const float = tag === 'tag:yaml.org,2002:float' ? PLAIN_FLOAT.exec(text) : null;
  if (float !== null) {
    // Read as a JSON number, so `1.0` stays a float where the language has one (Python).
    const sign = float[1] === '-' ? '-' : '';
    const whole = float[2]!.replace(/^0+(?=[0-9])/, '');
    const digits = `${sign}${whole === '' ? '0' : whole}.${float[3] === '' ? '0' : float[3]!}${float[4]!}`;
    if (Number.isFinite(Number(digits))) return parseJsonPlainHostDepth(digits) as number;
  }
  throw refuse(row, `has the plain value '${text}', which YAML reads as ${tag} and JSON cannot hold as written`);
}

/**
 * The reader behind `parseAssetDocument`: PyYAML's scanner and parser for the shapes the shipped
 * assets use, line by line. THE SUBSET:
 *
 *   - block mappings and block lists, nested to `ASSET_DEPTH`, a list also at its key's own column;
 *     `- key: value` and `- - item`; a root that is a mapping, a list or a flow collection;
 *   - plain, single-quoted and double-quoted scalars, on one line or folded over several;
 *   - block scalars `|` and `>` with `+`, `-` and an indentation digit;
 *   - flow lists and maps (`[a, b]`, `{k: v}`), nested, over several lines, every key with a value;
 *   - null, booleans, decimal integers a double holds exactly, decimal floats;
 *   - comments, blank lines, one `---` before the first entry.
 *
 * REFUSED, though `yaml.safe_load` reads some of it: tags, anchors, aliases, merge keys, `? ` keys,
 * directives, a second document, a key that is not text (`yes:`, `1:`), a key that is an array index
 * or `__proto__`, a flow entry without a value or a `[k: v]` pair, dates, integers in another base
 * or with `_`, `.inf` and `.nan`, a tab outside quotes, comments and block scalars, a byte order
 * mark, U+0085, U+2028 and U+2029, a `\u` escape naming half a surrogate pair, a document that is
 * one scalar.
 *
 * `row` is the next line to read; `col` is the position in it while a quoted scalar or a flow
 * collection is read. Every reader of a block value leaves `row` on the line after the value.
 */
class AssetReader {
  private readonly lines: string[];
  /** Whether the last line ends with a line break (a block scalar keeps it). */
  private readonly closed: boolean;
  private row = 0;
  private col = 0;

  constructor(text: string) {
    this.lines = documentLines(text);
    this.closed = text.endsWith('\n') || text.endsWith('\r');
    for (let i = 0; i < this.lines.length; i += 1) {
      const bad = YAML_BREAK.exec(this.lines[i]!);
      if (bad !== null) throw refuse(i, `holds ${codePointName(bad[0]!)}, a YAML line break`);
    }
    if (text.startsWith('\ufeff')) throw refuse(0, 'opens with a byte order mark');
  }

  document(): AssetValue {
    let at = this.nextContent(true);
    if (at === 0 && stripSpaces(this.lines[this.row]!) === '---') {
      this.row += 1;
      at = this.nextContent(false);
    }
    if (at === -1) return null;
    const line = this.lines[this.row]!;
    const start = this.row;
    if (SEPARATOR.test(line)) throw refuse(start, 'opens or ends a document');
    if (!isDash(line, at) && line[at] !== '[' && line[at] !== '{' && this.keyColon(line, at) === -1) {
      throw refuse(start, 'is not a "key: value" entry or a list item');
    }
    const value = this.node(at, -1, 0);
    if (this.nextContent(false) !== -1) throw refuse(this.row, 'does not belong to the document above it');
    return value;
  }

  /** Move `row` to the next line that holds something; its column, or -1 at the end. */
  private nextContent(first: boolean): number {
    while (this.row < this.lines.length) {
      const line = this.lines[this.row]!;
      if (!isBlankOrComment(line, this.row + 1)) {
        if (!first && SEPARATOR.test(line)) throw refuse(this.row, 'opens or ends a document');
        const at = leadingSpaces(line);
        if (line[at] === '\t') refuseOutsideQuotes(line, this.row + 1, true);
        return at;
      }
      this.row += 1;
    }
    return -1;
  }

  /** The block value whose first character is at `at` of the line `row`; `parent` holds it. */
  private node(at: number, parent: number, depth: number): AssetValue {
    if (depth >= ASSET_DEPTH) throw refuse(this.row, `nests deeper than ${ASSET_DEPTH} levels`);
    const line = this.lines[this.row]!;
    if (isDash(line, at)) return this.list(at, false, depth);
    if (this.keyColon(line, at) !== -1) return this.mapping(at, depth);
    return this.scalarOrFlow(at, parent, depth);
  }

  private mapping(column: number, depth: number): AssetValue {
    const out: { [key: string]: AssetValue } = {};
    let at = column;
    while (at === column) {
      const line = this.lines[this.row]!;
      const colon = isDash(line, column) ? -1 : this.keyColon(line, column);
      if (colon === -1) throw refuse(this.row, 'is not a "key: value" entry');
      const key = this.key(line, column, colon);
      out[key] = this.entryValue(colon + 1, column, true, depth);
      at = this.nextContent(false);
    }
    if (at > column) throw refuse(this.row, 'is indented under a value that is complete');
    return out;
  }

  private list(column: number, atKey: boolean, depth: number): AssetValue {
    const out: AssetValue[] = [];
    let at = column;
    while (at === column && isDash(this.lines[this.row]!, column)) {
      out.push(this.entryValue(column + 1, column, false, depth));
      at = this.nextContent(false);
    }
    if (at > column) throw refuse(this.row, 'is indented under a value that is complete');
    if (at === column && !atKey) throw refuse(this.row, 'is not a list item, as the lines above it are');
    return out;
  }

  /** What follows a key's `:` or a list's `-`, on its line or below it. */
  private entryValue(from: number, column: number, atKey: boolean, depth: number): AssetValue {
    const line = this.lines[this.row]!;
    if (!isBlankOrComment(line.slice(from), this.row + 1)) {
      const at = pastSpaces(line, from);
      if (!atKey) return this.node(at, column, depth + 1);
      return this.scalarOrFlow(at, column, depth + 1);
    }
    this.row += 1;
    const at = this.nextContent(false);
    if (at > column) return this.node(at, column, depth + 1);
    if (atKey && at === column && isDash(this.lines[this.row]!, at)) return this.list(at, true, depth + 1);
    return null;
  }

  /** Where the `:` of the key opening at `line[at]` is, or -1 when no key opens there. */
  private keyColon(line: string, at: number): number {
    const quote = line[at]!;
    let colon: number;
    if (quote === '"' || quote === "'") {
      const close = closingQuote(line, at + 1, quote);
      if (close === -1) return -1;
      colon = pastSpaces(line, close + 1);
      if (line[colon] !== ':' || (colon + 1 < line.length && line[colon + 1] !== ' ')) return -1;
      return colon;
    }
    if (!opensPlain(line, at, false)) return -1;
    const comment = line.indexOf(' #', at);
    colon = line.indexOf(':', at);
    while (colon !== -1 && colon + 1 < line.length && line[colon + 1] !== ' ') {
      colon = line.indexOf(':', colon + 1);
    }
    return comment !== -1 && colon > comment ? -1 : colon;
  }

  /** The key between `at` and its colon. */
  private key(line: string, at: number, colon: number): string {
    if (line[at] === '"' || line[at] === "'") {
      const row = this.row;
      this.col = at;
      const quoted = this.quoted();
      this.row = row;
      return this.checkedKey(quoted, line.slice(at, colon));
    }
    const text = line.slice(at, colon);
    refuseOutsideQuotes(text, this.row + 1, true);
    return this.checkedKey(this.plainKey(stripSpaces(text)), text);
  }

  private plainKey(key: string): string {
    if (resolveImplicitTag(key) !== 'tag:yaml.org,2002:str') {
      throw refuse(this.row, `has the key '${key}', which YAML does not read as text`);
    }
    return key;
  }

  private checkedKey(key: string, source: string): string {
    if (codePoints(source) > 1024) throw refuse(this.row, 'has a key over 1024 characters');
    if (key === '__proto__' || INDEX_KEY.test(key)) {
      throw refuse(this.row, `has the key '${key}', which JavaScript does not keep in its place`);
    }
    return key;
  }

  /** A value that is no block collection, from `at` of the line `row`. */
  private scalarOrFlow(at: number, parent: number, depth: number): AssetValue {
    const line = this.lines[this.row]!;
    const ch = line[at]!;
    if (ch === '|' || ch === '>') return this.blockScalar(at, parent);
    if (ch !== '"' && ch !== "'" && ch !== '[' && ch !== '{') return this.plain(at, parent);
    this.col = at;
    const value = this.flowOrQuoted(depth);
    if (!isBlankOrComment(this.lines[this.row]!.slice(this.col), this.row + 1)) {
      throw refuse(this.row, 'has content after the end of a value');
    }
    this.row += 1;
    return value;
  }

  /** A plain scalar and the deeper lines it folds in. */
  private plain(at: number, parent: number): AssetValue {
    const start = this.row;
    let from = at;
    if (!opensPlain(this.lines[start]!, at, false)) {
      throw refuse(start, `opens a value with the YAML indicator '${this.lines[start]![at]!}'`);
    }
    let text = '';
    let breaks = 0;
    for (;;) {
      const line = this.lines[this.row]!;
      const comment = line.indexOf(' #', from);
      const part = comment === -1 ? line.slice(from) : line.slice(from, comment);
      refuseOutsideQuotes(part, this.row + 1, true);
      if (/:(?: |$)/.test(part)) throw refuse(this.row, "has ': ' or a final ':' inside a plain value");
      text += (this.row === start ? '' : fold(breaks)) + stripSpaces(part);
      this.row += 1;
      if (comment !== -1) break;
      let next = this.row;
      while (next < this.lines.length && leadingSpaces(this.lines[next]!) === this.lines[next]!.length) next += 1;
      if (next === this.lines.length) break;
      from = leadingSpaces(this.lines[next]!);
      if (from <= parent || this.lines[next]![from] === '#') break;
      breaks = next - this.row;
      this.row = next;
    }
    return plainValue(text, start);
  }

  /** `|` and `>`: PyYAML's `scan_block_scalar`, the header at `at`. */
  private blockScalar(at: number, parent: number): string {
    const head = BLOCK_HEADER.exec(this.lines[this.row]!.slice(at));
    if (head === null || (head[1] !== '' && head[3] !== '')) {
      throw refuse(this.row, 'has a malformed block scalar header');
    }
    const folded = this.lines[this.row]![at] === '>';
    const chomp = head[1]! + head[3]!;
    this.row += 1;
    let indent = parent + 1;
    if (head[2] !== '') {
      indent = parent + Number(head[2]);
    } else {
      // The deepest of the blank lines before the text and of its first line.
      for (let i = this.row; i < this.lines.length; i += 1) {
        const lead = leadingSpaces(this.lines[i]!);
        if (lead > indent) indent = lead;
        if (lead < this.lines[i]!.length) break;
      }
    }
    let breaks = this.blockBreaks(indent);
    let out = '';
    let lineBreak = '';
    while (this.holdsText(indent)) {
      out += '\n'.repeat(breaks);
      const text = this.lines[this.row]!.slice(indent);
      const flush = text[0] !== ' ' && text[0] !== '\t';
      out += text;
      lineBreak = this.row < this.lines.length - 1 || this.closed ? '\n' : '';
      this.row += 1;
      breaks = this.blockBreaks(indent);
      if (!this.holdsText(indent)) break;
      const next = this.lines[this.row]![indent];
      if (!folded || !flush || next === ' ' || next === '\t') out += lineBreak;
      else if (breaks === 0) out += ' ';
    }
    if (chomp !== '-') out += lineBreak;
    if (chomp === '+') out += '\n'.repeat(breaks);
    return out;
  }

  /** Pass the blank lines before a block scalar's next text; how many line breaks they hold. */
  private blockBreaks(indent: number): number {
    let breaks = 0;
    while (this.row < this.lines.length) {
      const line = this.lines[this.row]!;
      if (line.length > indent || leadingSpaces(line) < line.length) break;
      if (this.row < this.lines.length - 1 || this.closed) breaks += 1;
      this.row += 1;
    }
    return breaks;
  }

  private holdsText(indent: number): boolean {
    if (this.row >= this.lines.length) return false;
    const line = this.lines[this.row]!;
    return line.length > indent && leadingSpaces(line) >= indent;
  }

  /** The quoted scalar or flow collection at `row`, `col`; both end just after it. */
  private flowOrQuoted(depth: number): AssetValue {
    const ch = this.lines[this.row]![this.col]!;
    if (ch === '"' || ch === "'") return this.quoted();
    if (depth >= ASSET_DEPTH) throw refuse(this.row, `nests deeper than ${ASSET_DEPTH} levels`);
    this.col += 1;
    return ch === '[' ? this.flowList(depth) : this.flowMapping(depth);
  }

  private quoted(): string {
    const start = this.row;
    const quote = this.lines[start]![this.col]!;
    let line = this.lines[start]!;
    let i = this.col + 1;
    let out = '';
    // Spaces before a line break are dropped, except those an escape wrote (before `kept`).
    let kept = 0;
    for (;;) {
      let end = line.indexOf(quote, i);
      if (end === -1) end = line.length;
      const slash = quote === '"' ? line.indexOf('\\', i) : -1;
      if (slash !== -1 && slash < end) end = slash;
      out += line.slice(i, end);
      if (end < line.length && line[end] === '\\' && end + 1 < line.length) {
        const [text, next] = readEscape(line, end, this.row + 1);
        const code = text.codePointAt(0)!;
        if (code >= 0xd800 && code <= 0xdfff) {
          throw refuse(this.row, 'has an escape naming half a surrogate pair');
        }
        out += text;
        kept = out.length;
        i = next;
        continue;
      }
      if (end < line.length && line[end] === quote) {
        if (quote === '"' || line[end + 1] !== "'") {
          this.col = end + 1;
          return out;
        }
        out += "'";
        i = end + 2;
        continue;
      }
      const escaped = end < line.length;
      if (!escaped) {
        let cut = out.length;
        while (cut > kept && (out[cut - 1] === ' ' || out[cut - 1] === '\t')) cut -= 1;
        out = out.slice(0, cut);
      }
      let breaks = -1;
      do {
        breaks += 1;
        this.row += 1;
        if (this.row >= this.lines.length) throw refuse(start, 'opens a quoted value that does not close');
        line = this.lines[this.row]!;
        if (SEPARATOR.test(line)) throw refuse(this.row, 'opens or ends a document inside a quoted value');
      } while (BLANK_LEAD.test(line));
      out += escaped ? '\n'.repeat(breaks) : fold(breaks);
      kept = out.length;
      i = 0;
      while (line[i] === ' ' || line[i] === '\t') i += 1;
    }
  }

  /** Move to the next token of a flow collection and answer its first character. */
  private flowToken(): string {
    for (;;) {
      if (this.row >= this.lines.length) throw refuse(this.lines.length - 1, 'ends inside a flow collection');
      const line = this.lines[this.row]!;
      if (this.col === 0 && SEPARATOR.test(line)) throw refuse(this.row, 'opens or ends a document');
      this.col = pastSpaces(line, this.col);
      if (this.col < line.length && line[this.col] !== '#') {
        if (line[this.col] === '\t') refuseOutsideQuotes(line, this.row + 1, true);
        return line[this.col]!;
      }
      this.row += 1;
      this.col = 0;
    }
  }

  private flowList(depth: number): AssetValue {
    const out: AssetValue[] = [];
    let ch = this.flowToken();
    while (ch !== ']') {
      out.push(this.flowValue(depth + 1));
      ch = this.flowNext(']');
    }
    this.col += 1;
    return out;
  }

  private flowMapping(depth: number): AssetValue {
    const out: { [key: string]: AssetValue } = {};
    let ch = this.flowToken();
    while (ch !== '}') {
      const row = this.row;
      const at = this.col;
      const line = this.lines[row]!;
      const key = ch === '"' || ch === "'" ? this.quoted() : this.plainKey(this.flowPlain());
      if (this.row !== row) throw refuse(row, 'has a flow key that does not end on its line');
      const colon = pastSpaces(line, this.col);
      if (line[colon] !== ':') throw refuse(row, 'has a flow mapping entry that is not "key: value"');
      this.checkedKey(key, line.slice(at, colon));
      this.col = colon + 1;
      this.flowToken();
      out[key] = this.flowValue(depth + 1);
      ch = this.flowNext('}');
    }
    this.col += 1;
    return out;
  }

  /** After a flow entry: past its comma to the next entry, or at the closing bracket. */
  private flowNext(close: string): string {
    const ch = this.flowToken();
    if (ch === close) return ch;
    if (ch !== ',') throw refuse(this.row, `has a flow collection entry not followed by ',' or '${close}'`);
    this.col += 1;
    return this.flowToken();
  }

  private flowValue(depth: number): AssetValue {
    const ch = this.lines[this.row]![this.col]!;
    if (ch === '"' || ch === "'" || ch === '[' || ch === '{') return this.flowOrQuoted(depth);
    const row = this.row;
    return plainValue(this.flowPlain(), row);
  }

  /** A plain scalar inside a flow collection, folded over lines as PyYAML's `scan_plain` does. */
  private flowPlain(): string {
    let line = this.lines[this.row]!;
    if (!opensPlain(line, this.col, true)) {
      throw refuse(this.row, `opens a flow entry with the YAML indicator '${line[this.col]!}'`);
    }
    let text = '';
    for (;;) {
      const end = flowPlainEnd(line, this.col);
      const part = line.slice(this.col, end);
      refuseOutsideQuotes(part, this.row + 1, true);
      text += stripSpaces(part);
      this.col = end;
      if (end < line.length) return text;
      let next = this.row + 1;
      while (next < this.lines.length && leadingSpaces(this.lines[next]!) === this.lines[next]!.length) next += 1;
      if (next === this.lines.length) return text;
      const following = this.lines[next]!;
      const from = leadingSpaces(following);
      if (following[from] === '#' || SEPARATOR.test(following) || flowPlainEnd(following, from) === from) return text;
      text += fold(next - this.row - 1);
      this.row = next;
      this.col = from;
      line = following;
    }
  }
}

/** Where a plain scalar in a flow collection stops on `line`, read from `from`. */
function flowPlainEnd(line: string, from: number): number {
  for (let i = from; i < line.length; i += 1) {
    const ch = line[i]!;
    if (',?[]{}'.includes(ch)) return i;
    if (ch === ' ' && line[i + 1] === '#') return i;
    if (ch === ':' && (i + 1 === line.length || ' \t,[]{}'.includes(line[i + 1]!))) return i;
  }
  return line.length;
}

/** Where the quote opened before `from` closes on `line`, or -1. */
function closingQuote(line: string, from: number, quote: string): number {
  let i = from;
  while (i < line.length) {
    if (line[i] === quote) {
      if (quote === '"' || line[i + 1] !== "'") return i;
      i += 2;
    } else {
      i += quote === '"' && line[i] === '\\' ? 2 : 1;
    }
  }
  return -1;
}

/**
 * The value of a pack YAML asset (`AssetReader` has the subset): what `yaml.safe_load` answers for
 * the same text, or a `ContractParseError` naming the line. An empty document is `null`. `text` is a
 * decoded file (`pyReadText`), so it holds no half of a surrogate pair.
 */
export function parseAssetDocument(text: string): AssetValue {
  return new AssetReader(text).document();
}

/**
 * `load_contract`. Reads the asset EVERY call: `contracts/default.yaml` is touched only on a
 * validation failure, so a cache would buy nothing and would make a hot-edited contract silently
 * stale. The path is built as `pathlib` builds it (`pyJoin`, as the asset loaders do since J103-D3).
 */
export function loadContract(name = 'default'): Record<string, string> {
  const path = pyJoin(assetsRoot(), 'contracts', `${name}.yaml`);
  if (!pyExists(path)) throw new AssetNotFound(`contract asset not found: ${path}`);
  const data = parseContractDocument(pyReadText(path));
  const missing = REQUIRED_KEYS.filter((k) => !data.has(k));
  if (missing.length > 0) {
    throw new BantamError(`contract '${name}' missing key(s): ${missing.join(', ')}`);
  }
  const out: Record<string, string> = {};
  for (const [key, value] of data) out[key] = value;
  return out;
}
