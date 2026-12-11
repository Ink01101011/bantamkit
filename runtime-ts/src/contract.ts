/**
 * Layer 2 — the model contract: every string the model reads, every parse of what it writes.
 *
 * A port of the lines of `runtime-py/src/bantamkit/contract.py` that the MCP surface
 * reaches. Measured by `sys.settrace` over a real stdio server, that was 44 lines while the
 * surface was nine tools (served-tools: dated) and none of the `document_*` renderers —
 * before `bantamkit_read` (job43)
 * put the reader on the wire, so `document_manifest`, `document_page`, `document_error`,
 * `document_offset_past_end` and the two sentences that are that tool's own are here now,
 * mirrored from `contract.py` line for line — including `_omission_line`'s subject switch
 * and its printed fallback. The layer rule (`docs/architecture.md`) puts the WORDING in
 * `assets/contracts/default.yaml` and the PARSE in this file, and neither half is duplicated
 * here: the sentences are read from the asset at call time, exactly as Python reads them.
 *
 * THE RENDERERS TAKE PRIMITIVES, as the reference's do: `contract.py` may not import
 * `docread` (`test_layers.py::test_import_direction`) and this file does not import
 * `docread.ts`. A rendered row is already a string by the time a reader has one, and an
 * omission arrives as `Omission.asDict()`'s plain object.
 *
 * THE PROPERTY THIS FILE EXISTS FOR: for every validation failure bantamkit can produce,
 * Node emits the byte-identical string Python emits. Two of these are pinned in the Python
 * suite — `test_layers.py:592` and `test_structured.py:82` — and every one of them reaches
 * either the model's retry turn or a shift-work checkpoint's refusal reason.
 *
 * The two library seams live next door and not in here, the way `memory/pyyaml.ts` and
 * `memory/pyfs.ts` sit next to `memory/store.ts`: `pyjson.ts` is CPython's `json` decoder
 * plus `repr()`, `pyjsonschema.ts` is `jsonschema`'s Draft 2020-12 validator plus
 * `best_match`. Neither is a bantamkit layer; both are third-party behaviour this runtime
 * has to reproduce because its output is quoted verbatim into Layer 2's sentences.
 */
import { loadContract } from './contractdoc.js';
import { BantamError } from './errors.js';
import { pyStrip } from './memory/factfile.js';
import { fromJs, parseJson, PyValueError, rawDecode, reprValue, type PyValue } from './pyjson.js';
import { absolutePath, clipText, PyJsonSchemaRefusal, validate, type PyValidationError } from './pyjsonschema.js';

// ------------------------------------------------------------------- reading the asset

// #316 G11 (J103-D4): the subset reader and `loadContract` are `contractdoc.ts`, compiled to Python
// (`_generated/contractdoc.py`); this module re-exports every name it exported before.
export {
  ContractParseError,
  loadContract,
  parseContractDocument,
  REQUIRED_KEYS,
} from './contractdoc.js';

// --------------------------------------------------------------------------- the strings

/**
 * `str.format(**fields)`, and it is here rather than as a `String.replace` for one measured
 * reason: JS gives `$` a meaning in the REPLACEMENT string. `'{detail}'.replace('{detail}',
 * "'A1' does not match '^[a-z]+$'")` drops the `$'` and emits
 * `'A1' does not match '^[a-z]+`, because `$'` means "everything after the match". Every
 * `pattern` sentence and every regex a model writes back would arrive truncated. Caught by
 * the differential, not by review.
 *
 * `{{` and `}}` are Python's literal braces; a field the caller did not supply is a
 * `KeyError` there and a thrown `BantamError` here, rather than a brace left in the text.
 */
function pyFormat(template: string, fields: Record<string, string>): string {
  let out = '';
  for (let i = 0; i < template.length; i += 1) {
    const ch = template[i]!;
    if (ch === '{' && template[i + 1] === '{') {
      out += '{';
      i += 1;
    } else if (ch === '}' && template[i + 1] === '}') {
      out += '}';
      i += 1;
    } else if (ch === '{') {
      const close = template.indexOf('}', i + 1);
      if (close === -1) throw new BantamError(`unmatched '{' in contract template`);
      const key = template.slice(i + 1, close);
      const value = fields[key];
      if (value === undefined) throw new BantamError(`contract template wants field '${key}'`);
      out += value;
      i = close;
    } else {
      out += ch;
    }
  }
  return out;
}

export function schemaRetryFeedback(error: string): string {
  return pyFormat(loadContract()['schema_retry']!, { error });
}

export function parseErrorMessage(detail: unknown): string {
  const text = detail instanceof Error ? detail.message : String(detail);
  return pyFormat(loadContract()['parse_error']!, { detail: text });
}

export function validationErrorMessage(where: string, detail: string): string {
  return pyFormat(loadContract()['validation_error']!, { where, detail });
}

// ---------------------------------------------------- the document reader's sentences

/**
 * The primitive shape of one omission, as `docread.Omission.asDict()` hands it over. The
 * reference reads `dict` keys with `[]` and `.get`; the optional ones are optional here too.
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

/** `str(int)` for a template field — every number in these sentences is an `int`. */
const num = (n: number): string => String(n);

/** A contract key the reference reads with `contract[key]`: a `KeyError` there, a raise here. */
function sentence(contract: Record<string, string>, key: string): string {
  const template = contract[key];
  if (template === undefined) throw new BantamError(`contract missing key: ${key}`);
  return template;
}

/**
 * `_omission_line`: one omission, as one line. An unknown subject is PRINTED, never dropped.
 *
 * The branch order is `contract.py`'s, and the `unread-page` arm chooses between the four
 * reasons in the order `docread._pdf_refusal` chooses, so the page-grain sentence and the
 * document-grain refusal cannot disagree about a file.
 */
function omissionLine(
  contract: Record<string, string>,
  entry: { readonly row_count: number },
  omission: OmissionRecord,
): string {
  const subject = omission.subject;
  if (subject === 'media') {
    return pyFormat(sentence(contract, 'document_manifest_omitted_media'), {
      count: num(omission.count),
      bytes: num(omission.size ?? 0),
    });
  }
  if (subject === 'blank-rows') {
    return pyFormat(sentence(contract, 'document_manifest_omitted_blank'), {
      count: num(omission.count),
      rows: num(entry.row_count),
    });
  }
  if (subject === 'number-format') {
    return pyFormat(sentence(contract, 'document_manifest_omitted_format'), {
      where: (omission.where ?? []).join(', '),
      count: num(omission.count),
      what: omission.what ?? '',
    });
  }
  if (subject === 'unread-page') {
    const facts = omission.facts ?? {};
    const showOps = Math.trunc(facts['show_ops'] ?? 0);
    const vouched = Math.trunc(facts['vouched'] ?? 0);
    const unmapped = Math.trunc(facts['unmapped'] ?? 0);
    let why: string;
    if (showOps === 0) {
      why = sentence(contract, 'document_manifest_unread_no_operator');
    } else if (vouched === 0 && unmapped) {
      why = pyFormat(sentence(contract, 'document_manifest_unread_unmapped'), {
        show_ops: num(showOps),
        unmapped: num(unmapped),
      });
    } else if (vouched) {
      why = pyFormat(sentence(contract, 'document_manifest_unread_whitespace'), {
        show_ops: num(showOps),
        vouched: num(vouched),
      });
    } else {
      why = pyFormat(sentence(contract, 'document_manifest_unread_no_character'), {
        show_ops: num(showOps),
      });
    }
    return pyFormat(sentence(contract, 'document_manifest_omitted_unread_page'), {
      why,
      count: num(Math.trunc(facts['images'] ?? 0)),
      bytes: num(Math.trunc(facts['image_bytes'] ?? 0)),
    });
  }
  if (subject === 'unmapped-text') {
    return pyFormat(sentence(contract, 'document_manifest_omitted_unmapped'), {
      count: num(omission.count),
      what: omission.what ?? '',
    });
  }
  return pyFormat(sentence(contract, 'document_manifest_omitted_other'), {
    count: num(omission.count),
    subject,
    what: omission.what ?? '',
  });
}

function packageMediaLine(
  contract: Record<string, string>,
  document: string,
  omission: OmissionRecord,
): string {
  return pyFormat(sentence(contract, 'document_manifest_package_media'), {
    document,
    count: num(omission.count),
    what: omission.what ?? '',
    bytes: num(omission.size ?? 0),
  });
}

/**
 * `document_manifest`: the answer to "what exists", as one observation — per part, the row
 * count, the numbering, the header, the first and the last data row, and every omission the
 * rendering made. A document's own omissions print before its first part; one whose
 * omissions matched no part is still said, after every part, because `pop` makes that
 * reachable on the reference and dropping the line would put the silence back one level up.
 */
export function documentManifest(
  parts: readonly ManifestPart[],
  documents: readonly ManifestDocument[] | null = null,
): string {
  const contract = loadContract();
  if (parts.length === 0) return sentence(contract, 'document_manifest_empty');
  // `{entry["document"]: entry.get("omissions") or []}` — a later duplicate wins, as in a dict.
  const pkg = new Map<string, readonly OmissionRecord[]>();
  for (const entry of documents ?? []) pkg.set(entry.document, entry.omissions ?? []);
  const lines: string[] = [];
  for (const entry of parts) {
    const rows = entry.rows;
    const last = entry.row_count - 1;
    const pending = pkg.get(entry.document) ?? [];
    pkg.delete(entry.document);
    for (const omission of pending) {
      lines.push(
        omission.subject === 'media'
          ? packageMediaLine(contract, entry.document, omission)
          : omissionLine(contract, entry, omission),
      );
    }
    lines.push(
      pyFormat(sentence(contract, 'document_manifest_part'), {
        document: entry.document,
        kind: entry.kind,
        index: num(entry.index),
        part: entry.part,
        rows: num(entry.row_count),
        last: num(last),
      }),
    );
    if (rows.length > 0) {
      lines.push(pyFormat(sentence(contract, 'document_manifest_header_row'), { row: rows[0]! }));
    }
    if (rows.length > 1) {
      lines.push(pyFormat(sentence(contract, 'document_manifest_first_row'), { row: rows[1]! }));
    }
    if (rows.length > 2) {
      lines.push(
        pyFormat(sentence(contract, 'document_manifest_last_row'), {
          index: num(last),
          row: rows[rows.length - 1]!,
        }),
      );
    }
    for (const omission of entry.omissions ?? []) lines.push(omissionLine(contract, entry, omission));
  }
  for (const [document, omissions] of pkg) {
    for (const omission of omissions) {
      lines.push(
        omission.subject === 'media'
          ? packageMediaLine(contract, document, omission)
          : omissionLine(contract, { row_count: 0 }, omission),
      );
    }
  }
  return lines.join('\n');
}

/**
 * `document_page`: one page, with its own coordinates and its continuation, both in band.
 *
 * `nextKey` names the contract sentence for the continuation, because that sentence names
 * the TOOL to call again: `document_read` for the eval pair, `bantamkit_read` for the MCP
 * reader. Every other line of a page is the same bytes on both.
 */
export function documentPage(
  document: string,
  part: string,
  offset: number,
  rows: readonly string[],
  rowCount: number,
  nextOffset: number | null,
  truncatedBytes = 0,
  nextKey = 'document_page_next',
): string {
  const contract = loadContract();
  const end = rows.length > 0 ? offset + rows.length - 1 : offset;
  const lines = [
    pyFormat(sentence(contract, 'document_page_header'), {
      document,
      part,
      start: num(offset),
      end: num(end),
      rows: num(rowCount),
    }),
  ];
  rows.forEach((row, i) => lines.push(`${offset + i}\t${row}`));
  if (truncatedBytes) {
    lines.push(
      pyFormat(sentence(contract, 'document_page_truncated'), {
        index: num(end),
        dropped: num(truncatedBytes),
      }),
    );
  }
  if (nextOffset === null) {
    lines.push(pyFormat(sentence(contract, 'document_page_end'), { part }));
  } else {
    lines.push(pyFormat(sentence(contract, nextKey), { next_offset: num(nextOffset) }));
  }
  return lines.join('\n');
}

export function documentOffsetPastEnd(part: string, offset: number, rowCount: number): string {
  return pyFormat(sentence(loadContract(), 'document_offset_past_end'), {
    part,
    offset: num(offset),
    rows: num(rowCount),
    last: num(rowCount - 1),
  });
}

/**
 * `bantamkit_read_unknown_part`: a part the file does not have — a fact about the FILE
 * ("in {path}; it has: ...") and not about "this task", which is why it is not
 * `document_unknown`'s sentence.
 */
export function bantamkitReadUnknownPart(part: string, path: string, available: readonly string[]): string {
  return pyFormat(sentence(loadContract(), 'bantamkit_read_unknown_part'), {
    part,
    path,
    available: available.join(', '),
  });
}

/**
 * `document_error`: a reader failure, kept in the reader's own words, with the `error:`
 * prefix every other tool observation in the harness uses. `str(detail)` on the reference;
 * an `Error`'s `message` is that string here (`DocumentReadError` and `PyOSError` both put
 * the whole sentence there).
 */
export function documentError(detail: unknown): string {
  const text = detail instanceof Error ? detail.message : String(detail);
  return pyFormat(sentence(loadContract(), 'document_error'), { detail: text });
}

/**
 * `tool_failed`: a handler raised, and `detail` is the handler's OWN words.
 *
 * The argument-shaped failures are settled before the handler is entered (`validateArguments`
 * here, pydantic on the reference), so what reaches this is an exception from INSIDE one —
 * `skill_audit`'s three refusals are the only ones today. `str(detail)` on the reference; an
 * `Error`'s `message` is that string here, which is what `SkillAuditError` carries.
 */
export function toolFailed(tool: string, detail: unknown): string {
  const text = detail instanceof Error ? detail.message : String(detail);
  return pyFormat(sentence(loadContract(), 'tool_failed'), { tool, detail: text });
}

// ------------------------------------------------------------------------- extract_json

/**
 * `extract_json`: a fenced block if there is one, otherwise the first `{`/`[` onward.
 *
 * Both arms are here because both reach the model. The fence is `re.search` with `DOTALL`
 * and a non-greedy body, so it takes the FIRST fence and prose on either side is discarded;
 * with no fence, `find` takes the earliest brace or bracket — including one inside a string
 * of prose, which is faithful and occasionally wrong in exactly Python's way. `raw_decode`
 * then stops at the end of that one value, which is why `{"a": 1} — anything else?` parses.
 */
/** `_unfenced`: the text `extract_json` searches — stripped, and the first fence's body if any. */
function unfenced(text: string): string {
  let body = pyStrip(text);
  // `re.DOTALL` — JS needs `[\s\S]`, and `\s*` after the opening fence is Python's `\s*`.
  const fence = /```(?:json)?[\s\S]*?```/.exec(body);
  if (fence !== null) {
    const inner = /```(?:json)?\s*([\s\S]*?)```/.exec(body);
    body = pyStrip(inner![1]!);
  }
  return body;
}

export function extractJson(text: string): PyValue {
  const body = unfenced(text);
  const startBrace = body.indexOf('{');
  const startBracket = body.indexOf('[');
  let start: number;
  if (startBrace === -1 && startBracket === -1) {
    throw new PyValueError('no JSON object found in output');
  } else if (startBrace === -1) {
    start = startBracket;
  } else if (startBracket === -1) {
    start = startBrace;
  } else {
    start = Math.min(startBrace, startBracket);
  }
  return rawDecode(body.slice(start))[0];
}

// -------------------------------------------------------------------------- schema_error

/**
 * `schema_error`: a pointed validation error for `output`, or `null` if it satisfies
 * `schema`.
 *
 * `where` is `"/".join(e.absolute_path)` with `"root"` standing in for the empty path, and
 * `detail` is `ValidationError.message` VERBATIM. The error is the one `best_match` chose,
 * not the first one found — see `pyjsonschema.bestMatch`.
 *
 * The schema may be a `PyValue` (exact — use `pyjson.parseJson` when the raw text is still
 * in hand) or a plain JS value, which is lifted with `pyjson.fromJs` and its one documented
 * loss.
 */
export function schemaError(output: string, schema: PyValue | unknown): string | null {
  const isValueError = (e: unknown): boolean =>
    e instanceof Error && (e.name === 'PyValueError' || e.name === 'PyJSONDecodeError');
  let data: PyValue;
  try {
    // #152: a whole-text JSON document of any type first — `"x"`, `1.0` and `null` are JSON
    // texts — and only then the object/array search `extract_json` does (`json.loads` then
    // `extract_json` on the reference).
    data = parseJson(unfenced(output));
  } catch (whole) {
    if (!isValueError(whole)) throw whole;
    try {
      data = extractJson(output);
    } catch (e) {
      // `except ValueError` — and `json.JSONDecodeError` IS a `ValueError`, which is how
      // CPython's decoder text reaches the model.
      if (isValueError(e)) return parseErrorMessage(e);
      throw e;
    }
  }
  const asPy = isPyValue(schema) ? schema : fromJs(schema);
  let error: PyValidationError | null;
  try {
    error = validate(data, asPy);
  } catch (e) {
    // A schema the validator will not resolve — a reference outside the one resource, a
    // draft-3 `$schema` — is ANSWERED with its sentence, not raised (#125). The Python side
    // returns the same sentence from `_unsupported_schema` and from the `referencing`
    // exceptions, so `validate_json` says `{"valid": false, "feedback": …}` on both.
    if (e instanceof PyJsonSchemaRefusal) return e.message;
    throw e;
  }
  if (error === null) return null;
  const where = absolutePath(error).map(String).join('/') || 'root';
  return validationErrorMessage(clipText(where), clipDetail(error.message, error.instance));
}

/**
 * #153: the offending value quoted at most 200 codepoints, the sentence at most 1000 —
 * `contract._clip_detail`. Every `repr` of the instance is clipped first, so a `maxLength`
 * failure on a 1 MiB string still says `is too long`; the whole-sentence cap then bounds
 * what a message quotes from PARTS of the instance (an unexpected property's name).
 */
function clipDetail(message: string, instance: PyValue): string {
  const quoted = reprValue(instance);
  if ([...quoted].length > 200) message = message.split(quoted).join(clipText(quoted));
  return clipText(message, 1000);
}

function isPyValue(value: unknown): value is PyValue {
  return (
    typeof value === 'object' &&
    value !== null &&
    't' in value &&
    typeof (value as { t: unknown }).t === 'string' &&
    ['null', 'bool', 'int', 'float', 'str', 'list', 'dict'].includes((value as { t: string }).t)
  );
}
