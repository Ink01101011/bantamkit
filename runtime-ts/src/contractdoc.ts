/**
 * The pack's YAML subset reader, and the contract loader that reads `contracts/<name>.yaml`
 * through it.
 *
 * #316 G11 (J103-D4): written once here and compiled to Python by `tools/ts2py`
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
 * ONE READER. A YAML asset that needs a wider subset (J102-C row 32: `profile`, `critique`,
 * `evalrun`, `criticreplay`) extends THIS module (a shape added to `readScalar`, or a reader built
 * from `documentLines` / `readRootEntry` / `readScalar`), so the pack has one documented subset and
 * one refusal sentence per shape, rather than a second reader.
 */
import { assetsRoot, AssetNotFound } from './assets.js';
import { BantamError } from './errors.js';
import { pyExists, pyJoin, pyReadText } from './memory/pyfs.js';
import { resolveImplicitTag } from './memory/pyyaml.js';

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
    const esc = body[i + 1];
    if (esc === undefined) break; // a line-continuation fold: multi-line, outside this reader
    const width = YAML_HEX[esc];
    if (width !== undefined) {
      const digits = body.slice(i + 2, i + 2 + width);
      const code = /^[0-9a-fA-F]+$/.test(digits) ? parseInt(digits, 16) : -1;
      if (digits.length !== width || code < 0 || code > 0x10ffff) {
        throw new ContractParseError(`line ${lineNumber} has a malformed \\${esc} escape, ${OUTSIDE}`);
      }
      out += String.fromCodePoint(code);
      i += 2 + width;
      continue;
    }
    const mapped = YAML_ESCAPES.get(esc);
    if (mapped === undefined) {
      throw new ContractParseError(`line ${lineNumber} has an unknown escape \\${esc}, ${OUTSIDE}`);
    }
    out += mapped;
    i += 2;
  }
  throw new ContractParseError(
    `line ${lineNumber} has a double-quoted scalar that does not close on its own line, ${OUTSIDE}`,
  );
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
