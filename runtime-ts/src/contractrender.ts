/**
 * Layer 2's renderers: every sentence the model reads that is built from a contract template.
 *
 * #316 G11 (J103-D5): written once here and compiled to Python by `crabpot`
 * (`runtime-py/src/bantamkit/_generated/contractrender.py`). `contract.ts` re-exports every name,
 * and `bantamkit/contract.py` imports them from the compiled module, so the two runtimes render
 * one template with one formatter. The WORDING stays in `assets/contracts/default.yaml`, read at
 * call time (`contractdoc.loadContract`); this file holds only how a template is filled.
 *
 * THE RENDERERS TAKE PRIMITIVES (`contract.py` may not import `docread`,
 * `test_layers.py::test_import_direction`): a rendered row is already a string by the time a
 * reader has one, and an omission arrives as `Omission.asDict()`'s plain record. Every operation
 * the reference applied to a caller's value is CPython's builtin, through `contractseams.ts` (not
 * compiled; each export an adapter whose Python half IS the builtin): `str()` of a field,
 * `record[key]`, `record.get(key, default)`, `int()`, `", ".join()`, `bool()`, `len()`, `+`, `-`,
 * and in the reference's order of evaluation, so a record missing two keys raises for the one the
 * reference reached first. Directions (J99-1's families, J103-D1's table, accepted by the owner as
 * Q10 on 2026-12-11):
 *
 * - C6: a template holds `{name}` fields and `{{` / `}}` only; a field the renderer does not supply
 *   (`{0}`, `{}`, `{detail.x}`, `{detail!r}`, `{detail:>12}`) and a lone brace are refused, one
 *   `BantamError` naming the template (Python ran `str.format`; Node passed a lone `}` through);
 * - C7: a field is `str()` of its value (`None`, `True`, `['a', 1]`), where Node printed `String()`;
 * - C8: a record missing a key, or holding a value the builtin refuses, raises CPython's exception
 *   (`KeyError: 'size'`, `ValueError: invalid literal for int() ...`, `TypeError: sequence item 1:
 *   ...`), where Node printed a default; a contract without the key a renderer reads raises
 *   `BantamError: contract missing key: <key>` (Python raised `KeyError`).
 *
 * `renderEvidence` (J105-PT31) takes plain records with `client.Message`'s field names:
 * `contract.render_evidence` turns its dataclasses into them.
 */
import { loadContract } from './contractdoc.js';
import {
  pyAdd,
  pyBool,
  pyEq,
  pyGet,
  pyHashable,
  pyInt,
  pyItem,
  pyIter,
  pyJsonDumps,
  pyLen,
  pyStr,
  pyStrJoin,
  pySub,
  pyUnpack3,
} from './contractseams.js';
import { BantamError } from './errors.js';
import { oneLine, shownName, truncate } from './textutil.js';

/**
 * Fill a contract template: `{name}` fields from `fields` (each `str()` of its value), `{{` and
 * `}}` a literal brace; anything else refused with one `BantamError` naming the template `key`.
 *
 * It is not a `String.replace` for one measured reason: JS gives `$` a meaning in the REPLACEMENT
 * string, so `'{detail}'.replace('{detail}', "'A1' does not match '^[a-z]+$'")` drops the `$'`.
 * A value is never re-scanned: braces inside it are text.
 */
export function fillTemplate(template: string, key: string, fields: Record<string, unknown>): string {
  let parsed = PARSED.get(template);
  if (parsed === undefined) {
    parsed = parseTemplate(template);
    if (PARSED.size < PARSED_LIMIT) PARSED.set(template, parsed);
  }
  const out: string[] = [];
  // J103-D7: a for-of over the pieces, text and field name alternating (`field` flips after each),
  // which crabpot lowers to a Python `for`; the counted form over `parsed.pieces` was a JS loop of
  // `_js_lt` / `_js_len` / `_js_mod` per piece (`parsed` comes out of a Map, so nothing proves
  // `pieces` a list), 60% of `document_manifest`'s time.
  let field = false;
  for (const piece of parsed.pieces) {
    if (!field) {
      out.push(piece);
    } else if (!Object.hasOwn(fields, piece)) {
      throw new BantamError(`contract template '${key}' wants field '${piece}'`);
    } else {
      out.push(pyStr(fields[piece]));
    }
    field = !field;
  }
  if (parsed.error !== null) throw new BantamError(`contract template '${key}' ${parsed.error}`);
  return out.join('');
}

/** A template read once: text and field names alternating, then the refusal that stopped the read. */
interface ParsedTemplate {
  pieces: string[];
  error: string | null;
}

/** Templates already read (a contract holds a few dozen; past the limit a template is read every time). */
const PARSED = new Map<string, ParsedTemplate>();
const PARSED_LIMIT = 256;

function parseTemplate(template: string): ParsedTemplate {
  // One pass, as `str.format`'s parser walks it: `{` decides on the next character (`{{` a brace,
  // else a field up to the first `}`), `}` likewise (`}}`, else refused). Braces are ASCII, so the
  // text between them is copied a slice at a time. A refusal ends the read; the fields before it
  // are still filled first, in order, as `str.format` would have reached them.
  const pieces: string[] = [];
  let text = '';
  let i = 0;
  while (i < template.length) {
    const open = template.indexOf('{', i);
    const close = template.indexOf('}', i);
    if (open < 0 && close < 0) {
      text += template.slice(i);
      break;
    }
    if (close >= 0 && (open < 0 || close < open)) {
      text += template.slice(i, close);
      if (template.slice(close + 1, close + 2) !== '}') {
        pieces.push(text);
        return { pieces, error: "has an unmatched '}'" };
      }
      text += '}';
      i = close + 2;
      continue;
    }
    text += template.slice(i, open);
    if (template.slice(open + 1, open + 2) === '{') {
      text += '{';
      i = open + 2;
      continue;
    }
    const end = template.indexOf('}', open + 1);
    pieces.push(text);
    if (end < 0) return { pieces, error: "has an unmatched '{'" };
    pieces.push(template.slice(open + 1, end));
    text = '';
    i = end + 1;
  }
  pieces.push(text);
  return { pieces, error: null };
}

/** A contract key the renderer reads: the template, or `contract missing key: <key>`. */
function sentence(contract: Record<string, string>, key: unknown): string {
  const name = pyStr(key);
  if (!Object.hasOwn(contract, name)) throw new BantamError(`contract missing key: ${name}`);
  return contract[name]!;
}

// --------------------------------------------------------------- the model-turn sentences

/** `schema_instruction`: the instruction, then `json.dumps(schema)`. */
export function schemaInstruction(schema: unknown): string {
  return sentence(loadContract(), 'schema_instruction') + pyJsonDumps(schema);
}

export function schemaRetryFeedback(error: unknown): string {
  const contract = loadContract();
  return fillTemplate(sentence(contract, 'schema_retry'), 'schema_retry', { error });
}

export function critiqueFeedback(score: unknown, threshold: unknown, feedback: unknown): string {
  const contract = loadContract();
  return fillTemplate(sentence(contract, 'critique_feedback'), 'critique_feedback', { score, threshold, feedback });
}

/** Feedback for a final answer with no extractable JSON at all (P4): the sentence as it is. */
export function jsonAnswerRetry(): string {
  return sentence(loadContract(), 'json_answer_retry');
}

/** Injected when a tool has returned the same observation `count` times in a row. */
export function loopNote(count: unknown): string {
  const contract = loadContract();
  return fillTemplate(sentence(contract, 'loop_note'), 'loop_note', { count });
}

/** The hard wording, past the warn threshold: stop calling tools, answer now (as it is). */
export function loopWarn(): string {
  return sentence(loadContract(), 'loop_warn');
}

/** `parse_error`: `str(detail)`, an exception's own words (`str(e)`; an `Error`'s `message`). */
export function parseErrorMessage(detail: unknown): string {
  const contract = loadContract();
  return fillTemplate(sentence(contract, 'parse_error'), 'parse_error', { detail });
}

export function validationErrorMessage(where: unknown, detail: unknown): string {
  const contract = loadContract();
  return fillTemplate(sentence(contract, 'validation_error'), 'validation_error', { where, detail });
}

// ---------------------------------------------------- the document reader's sentences

/**
 * The primitive shape of one omission, as `docread.Omission.asDict()` hands it over. The reference
 * reads `subject`, `count` with `[]` and `facts` with `.get`; the rest with `[]` in the arm that
 * prints them.
 */
export interface OmissionRecord {
  readonly subject: string;
  readonly count: number;
  readonly size?: number;
  readonly where?: readonly string[];
  readonly what?: string;
  readonly facts?: Readonly<Record<string, number>>;
}

/** One part of a manifest, as `evalrun._document_tools` and `bantamkit_read` build it. */
export interface ManifestPart {
  readonly document: string;
  readonly kind: string;
  readonly index: number;
  readonly part: string;
  readonly row_count: number;
  readonly rows: readonly string[];
  readonly omissions?: readonly OmissionRecord[];
}

/** A document's own omissions, which the manifest prints before that document's parts. */
export interface ManifestDocument {
  readonly document: string;
  readonly omissions?: readonly OmissionRecord[];
}

/** A text of the file, or its own name, in a line of ours: on one line, a name in it of at most 1,024 characters. Another value is as it is. */
function shown(value: unknown, name: boolean = true): unknown {
  if (typeof value !== 'string') return value;
  return name ? shownName(value) : oneLine(value);
}

/**
 * The characters one manifest gives to the lines about what is left out, and to those that show a row.
 * Twenty thousand scanned pages take half of the first, and the rows of one document that are not one
 * row again half of the second.
 */
const OMISSION_LINES_MAX = 16 * 1024 * 1024;
const ROW_LINES_MAX = 64 * 1024 * 1024;

/** `x or fallback`, CPython's: `x` when `bool(x)`, else the fallback. */
function orElse(value: unknown, fallback: unknown): unknown {
  return pyBool(value) ? value : fallback;
}

/**
 * `_omission_line`: one omission, as one line. An unknown subject is PRINTED, never dropped.
 *
 * The branch order is the reference's, and the `unread-page` arm chooses between the four reasons
 * in the order `docread._pdf_refusal` chooses, so the page-grain sentence and the document-grain
 * refusal cannot disagree about a file.
 */
function omissionLine(contract: Record<string, string>, entry: unknown, omission: unknown): string {
  const subject = pyItem(omission, 'subject');
  if (subject === 'media') {
    return fillTemplate(sentence(contract, 'document_manifest_omitted_media'), 'document_manifest_omitted_media', {
      count: pyItem(omission, 'count'),
      bytes: pyItem(omission, 'size'),
    });
  }
  if (subject === 'blank-rows') {
    return fillTemplate(sentence(contract, 'document_manifest_omitted_blank'), 'document_manifest_omitted_blank', {
      count: pyItem(omission, 'count'),
      rows: pyItem(entry, 'row_count'),
    });
  }
  if (subject === 'number-format') {
    return fillTemplate(sentence(contract, 'document_manifest_omitted_format'), 'document_manifest_omitted_format', {
      where: pyStrJoin(', ', pyItem(omission, 'where')),
      count: pyItem(omission, 'count'),
      what: shown(pyItem(omission, 'what')),
    });
  }
  if (subject === 'unread-page') {
    const facts = orElse(pyGet(omission, 'facts', null), {});
    const showOps = pyInt(pyGet(facts, 'show_ops', 0));
    const vouched = pyInt(pyGet(facts, 'vouched', 0));
    const unmapped = pyInt(pyGet(facts, 'unmapped', 0));
    let why: string;
    if (showOps === 0) {
      why = sentence(contract, 'document_manifest_unread_no_operator');
    } else if (vouched === 0 && unmapped !== 0) {
      why = fillTemplate(sentence(contract, 'document_manifest_unread_unmapped'), 'document_manifest_unread_unmapped', { show_ops: showOps, unmapped });
    } else if (vouched !== 0) {
      why = fillTemplate(sentence(contract, 'document_manifest_unread_whitespace'), 'document_manifest_unread_whitespace', { show_ops: showOps, vouched });
    } else {
      why = fillTemplate(sentence(contract, 'document_manifest_unread_no_character'), 'document_manifest_unread_no_character', { show_ops: showOps });
    }
    const t = sentence(contract, 'document_manifest_omitted_unread_page');
    return fillTemplate(t, 'document_manifest_omitted_unread_page', {
      why,
      count: pyInt(pyGet(facts, 'images', 0)),
      bytes: pyInt(pyGet(facts, 'image_bytes', 0)),
    });
  }
  if (subject === 'unmapped-text') {
    return fillTemplate(sentence(contract, 'document_manifest_omitted_unmapped'), 'document_manifest_omitted_unmapped', {
      count: pyItem(omission, 'count'),
      what: shown(pyItem(omission, 'what'), false),
    });
  }
  return fillTemplate(sentence(contract, 'document_manifest_omitted_other'), 'document_manifest_omitted_other', {
    count: pyItem(omission, 'count'),
    subject,
    what: shown(pyItem(omission, 'what'), false),
  });
}

function packageMediaLine(contract: Record<string, string>, document: unknown, omission: unknown): string {
  return fillTemplate(sentence(contract, 'document_manifest_package_media'), 'document_manifest_package_media', {
    document: shown(document, false),
    count: pyItem(omission, 'count'),
    what: shown(pyItem(omission, 'what'), false),
    bytes: pyItem(omission, 'size'),
  });
}

/** One package's line for an omission: the media sentence, or `_omission_line`'s. */
function packageLine(contract: Record<string, string>, entry: unknown, document: unknown, omission: unknown): string {
  return pyItem(omission, 'subject') === 'media'
    ? packageMediaLine(contract, document, omission)
    : omissionLine(contract, entry, omission);
}

/**
 * `document_manifest`: the answer to "what exists", as one observation: per part, the row count,
 * the numbering, the header, the first and the last data row, and every omission the rendering
 * made. A document's own omissions print before its first part; one whose omissions matched no
 * part is still said, after every part (`pop` makes that reachable, and dropping the line would put
 * the silence back one level up). Sheets that name one part show its rows and omissions each:
 * past `ROW_LINES_MAX` and `OMISSION_LINES_MAX` such lines are counted, in one last line.
 */
export function documentManifest(parts: unknown, documents: unknown = null): string {
  const contract = loadContract();
  if (!pyBool(parts)) return sentence(contract, 'document_manifest_empty');
  // `{entry["document"]: entry.get("omissions") or [] for entry in documents or []}`: a later
  // duplicate wins, as in a dict; the first one keeps its place.
  const keys: unknown[] = [];
  const values: unknown[] = [];
  const alive: boolean[] = [];
  let used = 0;
  // A `str` key equals only a `str`, so text keys are found by a Map; any other key by `==`.
  const byText = new Map<string, number>();
  const find = (document: unknown): number => {
    if (typeof document === 'string') {
      const at = byText.get(document);
      return at !== undefined && alive[at] ? at : -1;
    }
    for (let i = 0; i < keys.length; i += 1) if (alive[i] && pyEq(keys[i], document)) return i;
    return -1;
  };
  for (const entry of pyIter(orElse(documents, []))) {
    const document = pyItem(entry, 'document');
    const omissions = orElse(pyGet(entry, 'omissions', null), []);
    pyHashable(document);
    const at = find(document);
    if (at === -1) {
      if (typeof document === 'string') byText.set(document, keys.length);
      keys.push(document);
      values.push(omissions);
      alive.push(true);
      used += 1;
    } else {
      values[at] = omissions;
    }
  }
  const lines: string[] = [];
  let room = OMISSION_LINES_MAX;
  let rowRoom = ROW_LINES_MAX;
  let untold = 0;
  const tell = (omissions: unknown, line: (omission: unknown) => string): void => {
    const list = pyIter(omissions);
    if (room < 0) {
      untold += list.length;
      return;
    }
    for (const omission of list) {
      const told = room < 0 ? '' : line(omission);
      room -= told.length;
      if (room < 0) untold += 1;
      else lines.push(told);
    }
  };
  const show = (key: string, fields: Record<string, unknown>): void => {
    const line = rowRoom < 0 ? '' : fillTemplate(sentence(contract, key), key, fields);
    rowRoom -= line.length;
    if (rowRoom < 0) untold += 1;
    else lines.push(line);
  };
  for (const entry of pyIter(parts)) {
    const rows = pyItem(entry, 'rows');
    const last = pySub(pyItem(entry, 'row_count'), 1);
    const document = pyItem(entry, 'document');
    // `dict.pop` hashes the key only when the dict holds an entry (CPython answers an empty one's
    // default at once).
    if (used > 0) pyHashable(document);
    const at = find(document);
    let pending: unknown = [];
    if (at !== -1) {
      pending = values[at];
      alive[at] = false;
      used -= 1;
    }
    tell(pending, (omission) => packageLine(contract, entry, document, omission));
    const t = sentence(contract, 'document_manifest_part');
    lines.push(
      fillTemplate(t, 'document_manifest_part', {
        document: shown(pyItem(entry, 'document'), false),
        kind: pyItem(entry, 'kind'),
        index: pyItem(entry, 'index'),
        part: shown(pyItem(entry, 'part')),
        rows: pyItem(entry, 'row_count'),
        last,
      }),
    );
    if (pyBool(rows)) show('document_manifest_header_row', { row: pyItem(rows, 0) });
    if (pyLen(rows) > 1) show('document_manifest_first_row', { row: pyItem(rows, 1) });
    if (pyLen(rows) > 2) show('document_manifest_last_row', { index: last, row: pyItem(rows, -1) });
    tell(orElse(pyGet(entry, 'omissions', null), []), (omission) => omissionLine(contract, entry, omission));
  }
  for (let i = 0; i < keys.length; i += 1) {
    if (!alive[i]) continue;
    tell(values[i], (omission) => packageLine(contract, { row_count: 0 }, keys[i], omission));
  }
  if (untold > 0) {
    const t = sentence(contract, 'document_manifest_omitted_other');
    lines.push(
      fillTemplate(t, 'document_manifest_omitted_other', {
        count: untold,
        subject: 'more lines of this manifest',
        what: `it gives ${ROW_LINES_MAX} characters to the rows it shows and ${OMISSION_LINES_MAX} to what is left out`,
      }),
    );
  }
  return lines.join('\n');
}

/**
 * `document_page`: one page, with its own coordinates and its continuation, both in band. Each row
 * is prefixed with its own number; `nextKey` names the contract sentence for the continuation,
 * because that sentence names the TOOL to call again (`document_read` for the eval pair,
 * `bantamkit_read` for the MCP reader).
 */
export function documentPage(
  document: unknown,
  part: unknown,
  offset: unknown,
  rows: unknown,
  rowCount: unknown,
  nextOffset: unknown,
  truncatedBytes: unknown = 0,
  nextKey: unknown = 'document_page_next',
): string {
  const contract = loadContract();
  const end = pyBool(rows) ? pySub(pyAdd(offset, pyLen(rows)), 1) : offset;
  const header = sentence(contract, 'document_page_header');
  const lines = [
    fillTemplate(header, 'document_page_header', { document: shown(document, false), part: shown(part), start: offset, end, rows: rowCount }),
  ];
  pyIter(rows).forEach((row, i) => lines.push(`${pyStr(pyAdd(offset, i))}\t${pyStr(row)}`));
  if (pyBool(truncatedBytes)) {
    const t = sentence(contract, 'document_page_truncated');
    lines.push(fillTemplate(t, 'document_page_truncated', { index: end, dropped: truncatedBytes }));
  }
  if (nextOffset === null || nextOffset === undefined) {
    lines.push(fillTemplate(sentence(contract, 'document_page_end'), 'document_page_end', { part: shown(part) }));
  } else {
    const t = sentence(contract, nextKey);
    lines.push(fillTemplate(t, pyStr(nextKey), { next_offset: nextOffset }));
  }
  return lines.join('\n');
}

/** `document_unknown`: a document this task does not have, and the ones it does. */
export function documentUnknown(name: unknown, available: unknown): string {
  const contract = loadContract();
  const t = sentence(contract, 'document_unknown');
  return fillTemplate(t, 'document_unknown', { name: shown(name, false), available: shown(pyStrJoin(', ', available), false) });
}

export function documentOffsetPastEnd(part: unknown, offset: unknown, rowCount: unknown): string {
  const contract = loadContract();
  const t = sentence(contract, 'document_offset_past_end');
  return fillTemplate(t, 'document_offset_past_end', {
    part: shown(part),
    offset,
    rows: rowCount,
    last: pySub(rowCount, 1),
  });
}

/**
 * `bantamkit_read_unknown_part`: a part the file does not have, a fact about the FILE ("in {path};
 * it has: ...") and not about "this task", which is why it is not `document_unknown`'s sentence.
 */
export function bantamkitReadUnknownPart(part: unknown, path: unknown, available: unknown): string {
  const contract = loadContract();
  const t = sentence(contract, 'bantamkit_read_unknown_part');
  return fillTemplate(t, 'bantamkit_read_unknown_part', {
    part: shown(part, false),
    path: shown(path, false),
    available: shown(pyStrJoin(', ', available), false),
  });
}

/**
 * `document_error`: a reader failure, kept in the reader's own words (`str(detail)`), with the
 * `error:` prefix every other tool observation in the harness uses.
 */
export function documentError(detail: unknown): string {
  const contract = loadContract();
  return fillTemplate(sentence(contract, 'document_error'), 'document_error', { detail });
}

/**
 * `document_paste`: the whole of what the `paste` arm tells the model, rendered from primitives.
 * The completeness sentence is a separate contract string per case (complete, partial, nothing
 * fitted), and the rows are emitted VERBATIM, with no row-number prefix (a paste has no next call).
 */
export function documentPaste(parts: unknown): string {
  const contract = loadContract();
  const lines: unknown[] = [sentence(contract, 'document_paste_preamble')];
  for (const entry of pyIter(parts)) {
    const rows = pyItem(entry, 'rows');
    const total = pyItem(entry, 'row_count');
    const last = pySub(total, 1);
    const head = sentence(contract, 'document_paste_part');
    lines.push(
      fillTemplate(head, 'document_paste_part', {
        document: shown(pyItem(entry, 'document'), false),
        kind: pyItem(entry, 'kind'),
        index: pyItem(entry, 'index'),
        part: shown(pyItem(entry, 'part')),
        rows: total,
        last,
        shown: pyLen(rows),
      }),
    );
    if (!pyBool(rows)) {
      lines.push(fillTemplate(sentence(contract, 'document_paste_none'), 'document_paste_none', { part: shown(pyItem(entry, 'part')) }));
      continue;
    }
    if (pyEq(pyLen(rows), total)) {
      const t = sentence(contract, 'document_paste_complete');
      lines.push(fillTemplate(t, 'document_paste_complete', { part: shown(pyItem(entry, 'part')), last_shown: pyLen(rows) - 1 }));
    } else {
      const t = sentence(contract, 'document_paste_truncated');
      lines.push(
        fillTemplate(t, 'document_paste_truncated', {
          part: shown(pyItem(entry, 'part')),
          last_shown: pyLen(rows) - 1,
          first_missing: pyLen(rows),
          last,
        }),
      );
    }
    for (const row of pyIter(rows)) lines.push(row);
  }
  return pyStrJoin('\n', lines);
}

// --------------------------------- what the model is told when a tool CALL cannot be made, or fails

/**
 * `tool_failed`: a handler raised, and `detail` is the handler's OWN words (`str(detail)`; an
 * `Error`'s `message`). The argument-shaped failures are settled before the handler is entered.
 */
export function toolFailed(tool: unknown, detail: unknown): string {
  const contract = loadContract();
  return fillTemplate(sentence(contract, 'tool_failed'), 'tool_failed', { tool, detail });
}

/**
 * `tool_arguments`: the call could not be made with the arguments given; name what the tool does
 * take. A tool that takes nothing is a SEPARATE contract string, not an `if` inside a format field.
 */
export function toolArguments(tool: unknown, accepts: unknown): string {
  const contract = loadContract();
  if (!pyBool(accepts)) return fillTemplate(sentence(contract, 'tool_arguments_none'), 'tool_arguments_none', { tool });
  const t = sentence(contract, 'tool_arguments');
  return fillTemplate(t, 'tool_arguments', { tool, accepts: pyStrJoin(', ', accepts) });
}

/**
 * `tool_argument_types`: DECLARED arguments that arrived with a type their schema does not
 * declare. `problems` is `(argument, declared type, sent type)` each; the item is a SEPARATE
 * contract string, so a call with three wrong arguments is one sentence naming three.
 */
export function toolArgumentTypes(tool: unknown, problems: unknown): string {
  const contract = loadContract();
  const item = sentence(contract, 'tool_argument_type');
  const rendered = pyIter(problems)
    .map((problem) => {
      const [argument, expected, actual] = pyUnpack3(problem);
      return fillTemplate(item, 'tool_argument_type', { argument, expected, actual });
    })
    .join('; ');
  return fillTemplate(sentence(contract, 'tool_argument_types'), 'tool_argument_types', { tool, problems: rendered });
}

// ------------------------------------------------------------------- the critic's evidence

/** `client.ToolCall`, as a plain record. */
export interface EvidenceCall {
  readonly id: string;
  readonly name: string;
  readonly arguments: unknown;
}

/** `client.Message`, as a plain record; an absent field is the dataclass's default. */
export interface EvidenceMessage {
  readonly role: string;
  readonly content?: string | null;
  readonly tool_calls?: readonly EvidenceCall[];
  readonly tool_call_id?: string | null;
}

/** The byte budget of `renderEvidence` when the caller gives none. */
export const EVIDENCE_BUDGET = 4096;

const LINE_BREAK = /\r\n|[\n\r\v\f\x85\u2028\u2029]/g;

/**
 * A later line of a result that could be read as `evidence_line`'s own form: one word and its
 * arguments, or the end of a JSON object of arguments, then the arrow.
 */
const CALL_LIKE =
  /[\n\r\v\f\x85\u2028\u2029](?:[ \t]*[^\s()\x85]+\([^\n\r\v\f\x85\u2028\u2029]*|[^\n\r\v\f\x85\u2028\u2029]*\}[ \t]*)\)[ \t]*(?:->|\u2192)/;

/** What each later line of such a result begins with. */
const RESULT_LINE = '  | ';

/**
 * A result as the evidence quotes it. One that holds a line like a call has every later line marked
 * as its own, so an unmarked line of that form is always a call the run made; any other result is
 * written as it came.
 */
function quotedResult(observation: unknown): unknown {
  if (typeof observation !== 'string') return observation;
  // Asked first, for the pattern is slow over a long result.
  if (!observation.includes('->') && !observation.includes('\u2192')) return observation;
  if (!CALL_LIKE.test(observation)) return observation;
  return observation.replace(LINE_BREAK, (found) => found + RESULT_LINE);
}

const NAME_BREAK = /[(\n\r\v\f\x85\u2028\u2029]/;

/** The name is the model's own text too: one that could end the line, or the call, is a JSON string. */
function quotedName(name: unknown): unknown {
  return typeof name === 'string' && NAME_BREAK.test(name) ? pyJsonDumps(name) : name;
}

/** The positions of the `tool` messages of each id, the first of them last. */
function resultPositions(messages: readonly EvidenceMessage[]): Map<string | null, number[]> {
  const positions = new Map<string | null, number[]>();
  for (let at = messages.length - 1; at >= 0; at -= 1) {
    const message = messages[at]!;
    if (message.role !== 'tool') continue;
    const id = message.tool_call_id ?? null;
    const held = positions.get(id);
    if (held === undefined) positions.set(id, [at]);
    else held.push(at);
  }
  return positions;
}

/** The first position after `position` that no call took, or -1; one before this call is before every later one. */
function takeResult(held: number[], position: number): number {
  while (held.length > 0) {
    const at = held.pop()!;
    if (at > position) return at;
  }
  return -1;
}

/**
 * `render_evidence`: tool call/observation pairs from a run's transcript, as critic-readable
 * lines. A call is paired with the first later `tool` message of its id that no earlier call took.
 */
export function renderEvidence(messages: readonly EvidenceMessage[], budget: number = EVIDENCE_BUDGET): string {
  const contract = loadContract();
  const lines: string[] = [];
  const positions = resultPositions(messages);
  let position = 0;
  for (const message of messages) {
    for (const call of message.tool_calls ?? []) {
      let observation: unknown = sentence(contract, 'evidence_no_observation');
      const held = positions.get(call.id);
      const at = held === undefined ? -1 : takeResult(held, position);
      if (at !== -1) observation = quotedResult(messages[at]!.content ?? null);
      lines.push(
        fillTemplate(sentence(contract, 'evidence_line'), 'evidence_line', {
          name: quotedName(call.name),
          arguments: pyJsonDumps(call.arguments),
          observation,
        }),
      );
    }
    position += 1;
  }
  if (lines.length === 0) return sentence(contract, 'evidence_empty');
  return truncate(lines.join('\n'), budget);
}
