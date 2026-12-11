/**
 * Layer 2 — the model contract: every string the model reads, every parse of what it writes.
 *
 * Since #316 G11 the logic is written once in TS and compiled to the Python package: the loader
 * is `contractdoc.ts` (J103-D4), the renderers `contractrender.ts` (J103-D5), and this module
 * re-exports both. What stays here is `extract_json` and `schema_error` (job D's D6), which
 * `contract.py` still mirrors by hand. The layer rule (`docs/architecture.md`) puts the WORDING in
 * `assets/contracts/default.yaml` and the PARSE in code: the sentences are read from the asset at
 * call time, on both runtimes.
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
import { parseErrorMessage, validationErrorMessage } from './contractrender.js';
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

// #316 G11 (J103-D5): the renderers are `contractrender.ts`, compiled to Python
// (`_generated/contractrender.py`); this module re-exports every name it exported before, plus
// `fillTemplate` and nine of the ten sentences only Python had (`schemaInstruction`,
// `critiqueFeedback`, `jsonAnswerRetry`, `loopNote`, `loopWarn`, `documentUnknown`, `documentPaste`,
// `toolArguments`, `toolArgumentTypes`; `render_evidence` stays Python's until job G's `Message`).
// `index.ts` does not export them: they are not the agent API J103-V1 exports.
export {
  bantamkitReadUnknownPart,
  critiqueFeedback,
  documentError,
  documentManifest,
  documentOffsetPastEnd,
  documentPage,
  documentPaste,
  documentUnknown,
  fillTemplate,
  jsonAnswerRetry,
  loopNote,
  loopWarn,
  parseErrorMessage,
  schemaInstruction,
  schemaRetryFeedback,
  toolArguments,
  toolArgumentTypes,
  toolFailed,
  validationErrorMessage,
} from './contractrender.js';
export type { ManifestDocument, ManifestPart, OmissionRecord } from './contractrender.js';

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
