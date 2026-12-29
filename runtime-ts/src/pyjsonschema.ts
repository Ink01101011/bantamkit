/**
 * The `jsonschema` seam: `validator_for(schema)(schema).iter_errors` + `exceptions.best_match`.
 *
 * WHY THIS IS NOT AJV — measured, not assumed. Over the 288-case corpus in
 * `tools/conformance/suites/validate.mjs`, ajv 8.20.0 and jsonschema 4.26.0 agree on
 * WHETHER a document is valid in 288/288 cases, and on WHAT TO SAY ABOUT IT in **0 of 281**
 * invalid ones. Not one message matches; ajv's own error list does not even CONTAIN
 * Python's sentence anywhere in 281/281. Beyond the wording, ajv's error count differs in
 * 28/281 (`additionalProperties` fires once per extra key where jsonschema fires once and
 * names them all), its first error points at a different instance path in 11/281 and at a
 * different KEYWORD in 19/281 (`anyOf`, `oneOf` and `contains` become `type`). The one bit
 * ajv would contribute — valid or not — is the one bit that is not the product, and it is
 * a bit this file has to compute anyway on the way to the sentence. So ajv buys nothing and
 * costs a runtime dependency; the whole keyword vocabulary is 286 lines of Python
 * (`jsonschema/_keywords.py`), which is smaller than the translation layer would be.
 *
 * WHAT IS IMPLEMENTED (job65, #125/#126; before it this file was 2020-12 only and RAISED on
 * `$ref`, `$dynamicRef`, `$recursiveRef`, `unevaluatedItems` and `unevaluatedProperties`).
 *
 * THE DIALECT IS READ FROM `$schema`, as `jsonschema.validators.validator_for` reads it:
 * the URI is normalised the way `_META_SCHEMAS` normalises its keys —
 * `urlsplit(uri).geturl()`, which lowercases the scheme and drops an EMPTY fragment or
 * query, so `…/draft-07/schema#` and `…/draft-07/schema` are one key and `https://…/draft-07`
 * or a trailing slash are not — and an unknown URI, or no `$schema`, is draft 2020-12 (the
 * reference warns and uses the latest draft). Drafts 4, 6, 7, 2019-09 and 2020-12 each get
 * their own keyword table and type checker (`1.0` is an `integer` from draft 6 on, not in 4),
 * and from draft 7 back `$ref` silences its siblings (`_legacy_keywords.ignore_ref_siblings`).
 * Every subschema re-dispatches on its OWN `$schema` with the enclosing dialect as the
 * default, because `Validator.evolve` does. Draft 3 is the one dialect the two runtimes
 * REFUSE, with one shared sentence (`contract.py`'s pre-scan says the same words).
 *
 * `$ref` RESOLVES INSIDE THE ONE RESOURCE A CALLER SCHEMA IS. `#`, a JSON pointer `#/…`
 * (percent-decoded as a whole, then `~1`/`~0` per segment, `int()` for a list index — the
 * order `referencing`'s `Resource.pointer` uses) and a plain-name `#anchor` (`$anchor`,
 * plus `$dynamicAnchor` under 2020-12) all resolve against the root document. `$dynamicRef`
 * is the same lookup because `_keywords.dynamicRef` IS `_validate_reference(ref)` in 4.26,
 * and `$recursiveRef` is the root because `lookup_recursive_ref` can only land on the root
 * when there is one resource. What is NOT here is a second resource: a reference with a
 * scheme, host, path or query, or a schema that embeds a `$id` (`id` under draft 4) below
 * its root, is refused BEFORE validation with one sentence both runtimes print — a
 * `PyJsonSchemaRefusal`, which `contract.schemaError` turns into the `{valid: false,
 * feedback}` answer rather than an exception, because a model handed that sentence can act
 * on it and a model handed `isError` cannot. A pointer to nowhere or an unknown anchor is
 * the same refusal, found lazily where Python's `PointerToNowhere`/`NoSuchAnchor` find it.
 *
 * `unevaluatedItems`/`unevaluatedProperties` carry BOTH walkers: `_utils.find_evaluated_*`
 * for 2020-12 and `_legacy_keywords.find_evaluated_*` for 2019-09, which differ in more than
 * `prefixItems` — the 2019 property walker reads the KEYS of an `additionalProperties`
 * subschema as property names, and this port reproduces that because the sentence does.
 * `format` is implemented as the no-op it is — `jsonschema.validate` passes no
 * `format_checker`, so the keyword can never produce an error on this path.
 *
 * THE CALLER SCHEMA IS CHECKED FIRST, as it is in the reference. `jsonschema.validate` calls
 * `cls.check_schema(schema)` before it looks at the instance, so an invalid schema raises
 * `SchemaError` — and `contract.schema_error` catches only `ValidationError`, so that
 * exception escapes `validate_json` to the caller. This port used NOT to run it, and the
 * consequence was not a different sentence but a WRONG ANSWER: the keywords below are
 * written to skip a schema value they do not recognise, which is correct inside
 * `iter_errors` and is `{"valid": true}` at a tool boundary. Measured by N8 on the wire,
 * `{"required": "a"}`, `{"required": 3}`, `{"properties": ["a"]}` and
 * `{"additionalProperties": [1]}` all answered `{"valid": true}`, and `{"type": 3}` answered
 * `{"valid": false}` with a sentence about a schema that is not a schema.
 *
 * `checkSchema` below is the fix and it is NOT the metaschema — the metaschemas are several
 * documents wired together with `$ref`/`$dynamicRef` across resources, which is the second
 * resource this file does not implement. It is the keyword SHAPE table, applied recursively
 * and gated per dialect, because a keyword the dialect does not know is DATA to its
 * metaschema: `{"if": 3}` is a `SchemaError` under draft 7 and a valid schema under draft 4.
 * Measured over 50 malformed shapes under 2020-12 and 121 shapes under each of the five
 * dialects: the refusal bit matches the reference on every row the suite carries, and only
 * the WORDS differ. Registered and NOT fixed here: `validate_json` letting an exception out
 * on caller input is a `runtime-py` defect (invariant 8).
 */
import vm from 'node:vm';

import { cmpCodepoint } from './memory/pyfs.js';
import { reprValue, type PyValue } from './pyjson.js';
import { pyIntText } from './pyint.js';
import { pyRepr } from './pysem.js';
import { isGraphic } from './pyunicode.js';
import { DIGITS, isLetter, LETTERS, NUMBERS } from './unicodetables.js';
import {
  clipText,
  dialectOf,
  noSuchAnchorSentence,
  PATTERN_BUDGET_MS,
  patternBudgetSentence,
  patternNotRegexSentence,
  pointerToNowhereSentence,
  prepareSchema,
  refCycleSentence,
  refNotStringSentence,
  refOutsideSentence,
  pyEqual,
  requirePyValue,
  subschemas,
  unsupportedPatternSentence,
  valueKey,
  COMPARE,
  COMPARED,
  ERROR,
  ERROR_CHARACTER,
  ERROR_PASSED,
  LOOK,
  MAX_VISITS,
  READ,
  tooManyVisitsSentence,
  UNIQUE,
  VISIT,
  VISIT_BOOL,
  type Draft,
} from './schemacheck.js';

// #316 G11 (J103-D6): written once in `schemacheck.ts` (compiled to Python) and re-exported here,
// so this module's export set is what it was.
export {
  checkSchema,
  clipText,
  PATTERN_BUDGET_MS,
  patternBudgetSentence,
  pyEqual,
  pyUrlNormalize,
  unsupportedPatternSentence,
} from './schemacheck.js';
export type { Draft } from './schemacheck.js';

export class PyJsonSchemaUnsupported extends Error {
  constructor(message: string) {
    super(`jsonschema seam: ${message}`);
    this.name = 'PyJsonSchemaUnsupported';
  }
}

/**
 * A schema the validator will not resolve, answered — not raised. `contract.schemaError`
 * returns the message as the feedback sentence, so `validate_json` says `{"valid": false,
 * "feedback": …}` where it used to say `isError` (#125). The Python side prints the same
 * sentence from `contract._unsupported_schema` and from the `referencing` exceptions.
 */
export class PyJsonSchemaRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PyJsonSchemaRefusal';
  }
}

// ------------------------------------------------------------------------ the dialect

// #316 G11 (J103-D6): the dialect table, `pyUrlNormalize` and `dialectOf` are `schemacheck.ts`,
// compiled to Python; this module imports them (and re-exports the names it exported before).

/**
 * `jsonschema.exceptions.ValidationError`, narrowed to the fields the relevance heuristic
 * and `schema_error` read.
 *
 * `path` is the RELATIVE path, which is what `relevance` sorts on, and `parent` is set only
 * for the context errors an `anyOf`/`oneOf` carries. `absolutePath` walks the chain, which
 * is what `schema_error` interpolates. Keeping the two apart is not pedantry: `best_match`
 * ranks context errors by their relative paths and then `schema_error` prints an absolute
 * one, and a port that conflated them would name the wrong field inside every `anyOf`.
 *
 * `draft` is the dialect the keyword ran under — `error._type_checker`, which
 * `_matches_type` consults, and the one place the dialect reaches `best_match`.
 */
export interface PyValidationError {
  message: string;
  validator: string | null;
  instance: PyValue;
  /** The (sub)schema the keyword lives in. `null` stands for a `false` schema. */
  schema: PyValue | boolean;
  path: (string | number)[];
  context: PyValidationError[];
  parent: PyValidationError | null;
  draft: Draft;
}

export function absolutePath(error: PyValidationError): (string | number)[] {
  return error.parent === null ? error.path : [...absolutePath(error.parent), ...error.path];
}

// ---------------------------------------------------------------------------- py helpers

const isDict = (v: PyValue | boolean): v is { t: 'dict'; v: Map<string, PyValue> } =>
  typeof v !== 'boolean' && v.t === 'dict';

const get = (schema: PyValue | boolean, key: string): PyValue | undefined =>
  isDict(schema) ? schema.v.get(key) : undefined;

/** `len(s)`: the code points, a lone surrogate being one. */
function cpLength(s: string): number {
  let length = s.length;
  for (let i = 1; i < s.length; i += 1) {
    if ((s.charCodeAt(i) & 0xfc00) === 0xdc00 && (s.charCodeAt(i - 1) & 0xfc00) === 0xd800) length -= 1;
  }
  return length;
}

const asNumber = (v: PyValue): number => (v.t === 'int' ? Number(v.v) : (v as { v: number }).v);

/**
 * The draft type checkers.
 *
 * Two Python-isms carry: `bool` is not an `int`, so `true` is neither `integer` nor
 * `number`; and draft 6 onward redefines `integer` to accept a float with no fractional
 * part, so `1.0` IS an integer — under draft 6+ only. `draft4_type_checker` is
 * `is_integer` alone, and `{"type": "integer"}` refuses `1.0` there.
 */
function isType(instance: PyValue, type: string, draft: Draft = 2020): boolean {
  switch (type) {
    case 'array':
      return instance.t === 'list';
    case 'boolean':
      return instance.t === 'bool';
    case 'integer':
      if (instance.t === 'int') return true;
      return draft !== 4 && instance.t === 'float' && Number.isInteger(instance.v);
    case 'null':
      return instance.t === 'null';
    case 'number':
      return instance.t === 'int' || instance.t === 'float';
    case 'object':
      return instance.t === 'dict';
    case 'string':
      return instance.t === 'str';
    default:
      // Python never reaches this: `check_schema` rejects the schema first. See the module
      // header — both runtimes refuse, with different words.
      throw new PyJsonSchemaUnsupported(`undefined type check ${JSON.stringify(type)}`);
  }
}

// --------------------------------------------------------------------------- the engine

/** What a keyword needs beyond its own value: the root resource and the dialect in force. */
interface Ctx {
  root: PyValue;
  draft: Draft;
  /** The ROOT's dialect — anchors are found by the resource's specification, not the leaf's. */
  rootDraft: Draft;
  run: Run;
  /** Only the first error is asked for (`isValid`): the engine stops there, as a Python generator does. */
  first: boolean;
  /** The same with the other answer to `first`. */
  twin: Ctx;
}

/** One check: what it has left to spend (`schemacheck.MAX_VISITS`), and what it found out. */
interface Run {
  left: number;
  /** The price of each place of the schema. */
  weights: Map<Map<string, PyValue>, number>;
  /** What each reference points at. */
  found: Map<string, PyValue>;
  /** Every anchor of the root, read at the first reference by name. */
  anchors: Map<string, PyValue> | null;
  /** The length of each long text or number that a keyword measured. */
  lengths: Map<string | bigint, number>;
  /** The reference being followed. */
  last: Reference | null;
}

/** A reference being followed: against what (what the value holds, or itself), and inside which one. */
interface Reference {
  at: unknown;
  ref: string;
  up: Reference | null;
}

/**
 * The same reference twice on end against one value is a circle, which no work would bring to an
 * answer: then the sentence is that one. `contract._Run.refuse` reads the same from Python's stack.
 */
function inCircle(last: Reference | null): boolean {
  const seen = new Set<string>();
  for (let each = last; each !== null && each.at === last!.at; each = each.up) {
    if (seen.has(each.ref)) return true;
    seen.add(each.ref);
  }
  return false;
}

function context(root: PyValue, draft: Draft, rootDraft: Draft, run: Run): Ctx {
  const all = { root, draft, rootDraft, run, first: false } as Ctx;
  all.twin = { ...all, first: true, twin: all };
  return all;
}

const newRun = (): Run => ({
  left: MAX_VISITS * VISIT, weights: new Map(), found: new Map(), anchors: null, lengths: new Map(), last: null,
});

function spend(run: Run, price: number): void {
  run.left -= price;
  if (run.left < 0) throw new PyJsonSchemaRefusal(inCircle(run.last) ? refCycleSentence() : tooManyVisitsSentence());
}

/** The price of comparing with `value`: of each value in it, and of its texts. */
function priceOfValue(value: PyValue, run: Run): number {
  let price = COMPARE;
  if (value.t === 'str') price += priceOfText(value.v, run);
  else if (value.t === 'list') for (const each of value.v) price += priceOfValue(each, run);
  else if (value.t === 'dict') for (const [name, each] of value.v) price += priceOfText(name, run) + priceOfValue(each, run);
  return price;
}

const priceOfText = (text: string, run: Run): number => (text.length < COMPARED ? 0 : Math.floor(textLength(text, run) / COMPARED));

/** The price of a list of names. */
function priceOfNames(value: PyValue, run: Run): number {
  let price = 0;
  if (value.t === 'list') for (const each of value.v) price += LOOK + (each.t === 'str' ? priceOfText(each.v, run) : 0);
  return price;
}

/** The price of reading one place of the schema, whatever the value: `contract._price` on Python. */
function priceOf(schema: Map<string, PyValue>, run: Run): number {
  let price = VISIT + LOOK * schema.size;
  for (const [keyword, value] of schema) {
    if (keyword === 'const' || keyword === 'enum') price += priceOfValue(value, run);
    else if (keyword === 'required' || keyword === 'type') price += priceOfNames(value, run);
    else if (keyword === '$schema' && value.t === 'str') price += READ * textLength(value.v, run);
    else if (NAMED.has(keyword) && value.t === 'dict') {
      for (const [name, each] of value.v) price += LOOK + priceOfText(name, run) + priceOfNames(each, run);
    }
  }
  return price;
}
const NAMED = new Set(['properties', 'patternProperties', 'dependentRequired', 'dependentSchemas', 'dependencies']);

function visit(run: Run, schema: Map<string, PyValue>): void {
  let price = run.weights.get(schema);
  if (price === undefined) {
    price = priceOf(schema, run);
    run.weights.set(schema, price);
  }
  spend(run, price);
}

const spendOnError = (run: Run, message: string): void => spend(run, ERROR + ERROR_CHARACTER * cpLength(message));

/** `out.push(...more)` for a `more` of any length: a call takes only so many arguments. */
function append<T>(out: T[], more: Iterable<T>): void {
  for (const each of more) out.push(each);
}

/** Add `errors` to `out`; whether that is all that is asked for. */
function add(out: PyValidationError[], errors: readonly PyValidationError[], ctx: Ctx): boolean {
  append(out, errors);
  return ctx.first && out.length > 0;
}

/** `add`, for errors that pass a place on their way out. */
function pass(out: PyValidationError[], errors: readonly PyValidationError[], ctx: Ctx): boolean {
  if (errors.length === 0) return false;
  spend(ctx.run, ERROR_PASSED * errors.length);
  return add(out, errors, ctx);
}

type Emit = (
  message: string,
  extra?: { validator?: string; context?: PyValidationError[] },
) => PyValidationError;

/** One keyword's implementation, transcribed from `jsonschema/_keywords.py` and `_legacy_keywords.py`. */
type Keyword = (
  value: PyValue,
  instance: PyValue,
  schema: PyValue | boolean,
  emit: Emit,
  descend: Descend,
  ctx: Ctx,
) => PyValidationError[];

type Descend = (
  instance: PyValue,
  schema: PyValue | undefined,
  path?: string | number,
) => PyValidationError[];

const falseSchemaError = (instance: PyValue, draft: Draft): PyValidationError => ({
  message: `False schema does not allow ${reprValue(instance)}`,
  validator: null,
  instance,
  schema: false,
  path: [],
  context: [],
  parent: null,
  draft,
});

/**
 * `applicable_validators`: for 2019-09 and 2020-12 it is `methodcaller("items")` — plain
 * dict order, which for a JSON-parsed schema is DOCUMENT order; from draft 7 back it is
 * `_legacy_keywords.ignore_ref_siblings`, which returns `$ref` ALONE when the schema has
 * one. That order decides which error comes first, and `best_match` breaks ties by taking
 * the first maximum, so it is load-bearing.
 */
function applicable(schema: Map<string, PyValue>, draft: Draft): Iterable<[string, PyValue]> {
  if (draft === 4 || draft === 6 || draft === 7) {
    const ref = schema.get('$ref');
    // `schema.get("$ref") is not None` — a JSON null counts as absent.
    if (ref !== undefined && ref.t !== 'null') return [['$ref', ref]];
  }
  return schema;
}

function visitBool(instance: PyValue, schema: boolean, ctx: Ctx): PyValidationError[] {
  spend(ctx.run, VISIT_BOOL);
  if (schema) return [];
  const error = falseSchemaError(instance, ctx.draft);
  spendOnError(ctx.run, error.message);
  return [error];
}

function underDraft(ctx: Ctx, draft: Draft): Ctx {
  const all = context(ctx.root, draft, ctx.rootDraft, ctx.run);
  return ctx.first ? all.twin : all;
}

function iterErrors(instance: PyValue, schema: PyValue | boolean, ctx?: Ctx): PyValidationError[] {
  if (ctx === undefined) {
    // The exported entry (#176): the recursion below always passes a ctx and a real PyValue.
    requirePyValue(instance, 'the instance', false);
    requirePyValue(schema, 'the schema', true);
  }
  const c = ctx ?? rootCtx(schema);
  if (schema === true || schema === false) return visitBool(instance, schema, c);
  if (schema.t === 'bool') return iterErrors(instance, schema.v, c);
  if (schema.t !== 'dict') {
    throw new PyJsonSchemaUnsupported(`a schema must be an object or a boolean, got ${schema.t}`);
  }
  // `Validator.evolve` re-dispatches on the subschema's own `$schema`, defaulting to the
  // enclosing class.
  const draft = dialectOf(schema, c.draft);
  const here = draft === c.draft ? c : underDraft(c, draft);
  visit(c.run, schema.v);
  const table = KEYWORDS_BY_DRAFT[draft];

  const out: PyValidationError[] = [];
  for (const [keyword, value] of applicable(schema.v, draft)) {
    const fn = table[keyword];
    if (fn === undefined) continue; // an annotation, or a keyword of another dialect — jsonschema skips it too
    const emit: Emit = (message, extra = {}) => {
      spendOnError(c.run, message);
      return {
        message,
        validator: extra.validator ?? keyword,
        instance,
        schema,
        path: [],
        context: extra.context ?? [],
        parent: null,
        draft,
      };
    };
    const descend: Descend = (childInstance, childSchema, path) => {
      if (childSchema === undefined) return [];
      // `Validator.descend` handles a boolean subschema and RETURNS, before the loop that
      // prepends `path`. So `{"properties": {"k": false}}` reports at `root` and not at `k`.
      // Measured against Python; a port that prepended here would name a field Python does
      // not name.
      if (childSchema.t === 'bool') return iterErrors(childInstance, childSchema.v, here);
      const errors = iterErrors(childInstance, childSchema, here);
      if (path !== undefined) for (const e of errors) e.path.unshift(path);
      return errors;
    };
    if (pass(out, fn(value, instance, schema, emit, descend, here), here)) break;
  }
  return out;
}

const isValid = (instance: PyValue, schema: PyValue | boolean, ctx: Ctx): boolean =>
  iterErrors(instance, schema, ctx.first ? ctx : ctx.twin).length === 0;

/** For every error, though only the first one of the caller's is asked for. */
const everyError = (ctx: Ctx): Ctx => (ctx.first ? ctx.twin : ctx);

/** The context a bare `iterErrors(instance, schema)` call runs under: the schema is the root. */
function rootCtx(schema: PyValue | boolean): Ctx {
  const draft = dialectOf(schema, 2020);
  const root: PyValue = typeof schema === 'boolean' ? { t: 'bool', v: schema } : schema;
  return context(root, draft, draft, newRun());
}

/** `extras_msg`: `"'a', 'b'", "were"`. */
function extrasMsg(extras: string[]): [string, string] {
  return extrasMsgValues(extras.map((e) => ({ t: 'str', v: e })));
}

function extrasMsgValues(extras: PyValue[]): [string, string] {
  return [extras.map(reprValue).join(', '), extras.length === 1 ? 'was' : 'were'];
}

/** `find_additional_properties`, in instance order. */
function findAdditionalProperties(instance: Map<string, PyValue>, schema: PyValue | boolean, run: Run): string[] {
  let price = LOOK * instance.size;
  for (const property of instance.keys()) price += READ * textLength(property, run);
  spend(run, price);
  const properties = get(schema, 'properties');
  const known = properties && properties.t === 'dict' ? properties.v : new Map<string, PyValue>();
  const pp = get(schema, 'patternProperties');
  const patterns = pp && pp.t === 'dict' ? [...pp.v.keys()].join('|') : '';
  const out: string[] = [];
  for (const property of instance.keys()) {
    if (known.has(property)) continue;
    if (patterns && reSearch(patterns, property)) continue;
    out.push(property);
  }
  return out;
}

// ------------------------------------------------------------- Python `re`, translated

/**
 * `re.search(pattern, string)` — the reference's dialect, translated, bounded (#131, #132).
 *
 * THE DIALECT IS PYTHON'S. Until job65 this was `new RegExp(pattern, 'u')` with a silent
 * fallback to a non-`u` RegExp, so the two runtimes disagreed on 5 of 5 of #131's probes:
 * `\d`/`\w` are Unicode-wide in `re` and ASCII in JS, `$` matches before a final newline in
 * `re`, `(?P<x>…)` refused here, and the fallback read `\Z` as a literal `Z`. JSON Schema
 * recommends ECMA-262, but the product's contract is the reference's verdict, so the pattern
 * is parsed the way `re._parser` parses it and re-emitted as a `v`-mode RegExp whose every
 * construct means what it means in `re`:
 *
 *   - `\d` → `str.isdecimal()`; `\w` → `str.isalnum() or "_"`: Node's `\p{…}` less the code
 *     points newer than `unicodetables.ts` (UCD 15.0, the reference's); `\s` → the 29 codepoints `str.isspace()` names (JS's `\s` adds U+FEFF and drops
 *     U+001C-1F, U+0085); `\b`/`\B` are look-arounds over that `\w`, and `\B` never matches the
 *     empty string (`SRE_AT_UNI_NON_BOUNDARY`, CPython 3.11-3.13). A group name is
 *     `str.isidentifier()` of Unicode 15.0: a letter assigned later is a `bad character in group
 *     name` on every Node.
 *   - `.` → `[^\n]` (JS also stops at `\r`, U+2028, U+2029); `$` → `(?=\n?$)`; `\A` → `^`;
 *     `\Z` → `$`; `(?P<n>…)` → a group; `{,n}` → `{0,n}`; a `{` that is not a repeat is a
 *     literal; every literal is emitted as `\u{…}`, so no JS syntax rule can reach it.
 *
 * A pattern `re` itself refuses is a `PyReError` (what `re.error` is on the reference: the
 * schema check raises it). Constructs with no faithful translation — inline flags,
 * look-behind (fixed-width in `re`, any width in JS), backreferences (a JS backreference to
 * a group that did not take part matches the empty string; `re`'s fails), atomic groups,
 * possessive quantifiers, conditional groups and `\N{…}` (no Unicode name table here) — are
 * parsed, so that a broken pattern is still an error, and then REFUSED on both runtimes with
 * one sentence (`unsupportedPatternSentence`; `contract._pattern_unsupported` on the
 * reference), never answered differently.
 */
export class PyReError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PyReError';
  }
}

interface PyReTranslation {
  /** The `v`-mode source, or `null` when the pattern uses a construct refused above. */
  source: string | null;
}

const RE_SPECIAL = new Set([...'.\\[{()*+?^$|']);
const RE_DIGITS = new Set([...'0123456789']);
const RE_OCT = new Set([...'01234567']);
const RE_HEX = new Set([...'0123456789abcdefABCDEF']);
const RE_WHITESPACE = new Set([...' \t\n\r\v\f']);
const RE_FLAGS: ReadonlyMap<string, number> = new Map([
  ['i', 2], ['L', 4], ['m', 8], ['s', 16], ['x', 64], ['a', 256], ['t', 1], ['u', 32],
]);
const FLAG_UNICODE = 32;
const FLAG_ASCII = 256;
const FLAG_VERBOSE = 64;
const TYPE_FLAGS = 4 | 32 | 256;
const GLOBAL_FLAGS = 1 | 128;
const MAXREPEAT = 4294967295n;
const MAXGROUPS = 1073741823n;

const u = (cp: number): string => `\\u{${cp.toString(16)}}`;
/**
 * The code points `nodeClass` holds and none of `tables` (`unicodetables.ts`, UCD 15.0) does, as
 * class members: what Node's newer Unicode added, empty on a Node whose Unicode is not newer. A
 * supported Node (>= 20) is at 15.0 or later, and assigned characters keep their category, so it
 * lacks none of a table's. Only planes 0-3 are asked: no other plane takes letters or numbers.
 */
function newerThanTables(nodeClass: RegExp, tables: readonly (readonly number[])[]): string {
  const known = new Uint8Array(0x40000);
  for (const table of tables) {
    for (let i = 0; i < table.length; i += 2) known.fill(1, table[i]!, table[i + 1]! + 1);
  }
  // The others as one text, written as UTF-16 units: a few milliseconds cheaper than a string each.
  const units = Buffer.alloc(known.length * 4);
  let length = 0;
  const unit = (value: number): void => {
    length = units.writeUInt16LE(value, length);
  };
  for (let cp = 0; cp < known.length; cp += 1) {
    if (known[cp] !== 0 || (cp >= 0xd800 && cp <= 0xdfff)) continue;
    if (cp < 0x10000) unit(cp);
    else {
      unit(0xd800 + ((cp - 0x10000) >> 10));
      unit(0xdc00 + (cp & 0x3ff));
    }
  }
  const ranges: number[] = [];
  for (const match of units.toString('utf16le', 0, length).matchAll(nodeClass)) {
    for (const char of match[0]) {
      const cp = char.codePointAt(0)!;
      if (ranges.length > 0 && ranges[ranges.length - 1] === cp - 1) ranges[ranges.length - 1] = cp;
      else ranges.push(cp, cp);
    }
  }
  // Written as the characters themselves, which V8 reads faster than `\u{…}`; none is ASCII, so
  // none means anything to the class syntax.
  let out = '';
  for (let i = 0; i < ranges.length; i += 2) {
    out += `${String.fromCodePoint(ranges[i]!)}-${String.fromCodePoint(ranges[i + 1]!)}`;
  }
  return out;
}

/** Node's short class less what is newer than the table: V8 reads a long range list far slower. */
const lessNewer = (items: string, newer: string): string => (newer === '' ? `[${items}]` : `[[${items}]--[${newer}]]`);

// Each built at the first pattern that needs it: the scan costs a few milliseconds, once.
let wordClass: string | null = null;
let digitClass: string | null = null;
const reWord = (): string =>
  (wordClass ??= lessNewer('\\p{L}\\p{N}_', newerThanTables(/[\p{L}\p{N}]+/gu, [LETTERS, NUMBERS])));
const reDigit = (): string => (digitClass ??= lessNewer('\\p{Nd}', newerThanTables(/\p{Nd}+/gu, [DIGITS])));
const RE_SPACE_ITEMS =
  `${u(9)}-${u(13)}${u(0x1c)}-${u(0x20)}${u(0x85)}${u(0xa0)}${u(0x1680)}${u(0x2000)}-${u(0x200a)}` +
  `${u(0x2028)}${u(0x2029)}${u(0x202f)}${u(0x205f)}${u(0x3000)}`;
/** `\d \D \s \S \w \W` as a class member (a nested class where JS needs one), or undefined. */
function categoryClass(escape: string): string | undefined {
  switch (escape) {
    case '\\d':
      return reDigit();
    case '\\D':
      return `[^${reDigit()}]`;
    case '\\w':
      return reWord();
    case '\\W':
      return `[^${reWord()}]`;
    case '\\s':
      return `[${RE_SPACE_ITEMS}]`;
    case '\\S':
      return `[^${RE_SPACE_ITEMS}]`;
    default:
      return undefined;
  }
}

/** `\A \Z \b \B`, or undefined. */
function atSource(escape: string): string | undefined {
  if (escape === '\\A') return '^';
  if (escape === '\\Z') return '$';
  if (escape !== '\\b' && escape !== '\\B') return undefined;
  const w = reWord();
  if (escape === '\\b') return `(?:(?<=${w})(?!${w})|(?<!${w})(?=${w}))`;
  return `(?:(?<=${w})(?=${w})|(?<!${w})(?!${w})(?!(?<![\\s\\S])(?![\\s\\S])))`;
}

const RE_ESCAPES: Record<string, number> = {
  '\\a': 7, '\\b': 8, '\\f': 12, '\\n': 10, '\\r': 13, '\\t': 9, '\\v': 11, '\\\\': 92,
};
const XID_START = /^[\p{XID_Start}_]$/u;
const XID_CONTINUE = /^\p{XID_Continue}$/u;
/** `cls.test(c)` as Unicode 15.0 answers it: nothing assigned later, nor the two dots 15.1 let into a name. */
const inName = (cls: RegExp, c: string): boolean =>
  cls.test(c) && isGraphic(c.codePointAt(0)!) && c !== '\u30fb' && c !== '\uff65';

/** `re._parser.Tokenizer` over codepoints: an escape is one two-character token. */
class ReSource {
  private readonly chars: string[];
  private index = 0;
  next: string | null = null;

  constructor(pattern: string) {
    this.chars = [...pattern];
    this.advance();
  }

  private advance(): void {
    let index = this.index;
    if (index >= this.chars.length) {
      this.next = null;
      return;
    }
    let char = this.chars[index]!;
    if (char === '\\') {
      index += 1;
      if (index >= this.chars.length) throw new PyReError('bad escape (end of pattern)');
      char += this.chars[index]!;
    }
    this.index = index + 1;
    this.next = char;
  }

  match(char: string): boolean {
    if (char === this.next) {
      this.advance();
      return true;
    }
    return false;
  }

  get(): string | null {
    const self = this.next;
    this.advance();
    return self;
  }

  getwhile(n: number, charset: Set<string>): string {
    let result = '';
    for (let i = 0; i < n; i += 1) {
      const c = this.next;
      if (c === null || !charset.has(c)) break;
      result += c;
      this.advance();
    }
    return result;
  }

  getuntil(terminator: string, name: string): string {
    let result = '';
    for (;;) {
      const c = this.next;
      this.advance();
      if (c === null) {
        if (!result) throw new PyReError(`missing ${name}`);
        throw new PyReError(`missing ${terminator}, unterminated name`);
      }
      if (c === terminator) {
        if (!result) throw new PyReError(`missing ${name}`);
        break;
      }
      result += c;
    }
    return result;
  }

  tell(): number {
    return this.index - (this.next === null ? 0 : [...this.next].length);
  }

  seek(index: number): void {
    this.index = index;
    this.advance();
  }
}

/** `re._parser.State`, as far as validity needs it. */
interface ReState {
  flags: number;
  groups: number;
  groupdict: Map<string, number>;
  closed: Set<number>;
  lookbehindgroups: number | null;
  /** Conditional-group numbers, checked against the group count once the pattern is read. */
  grouprefs: number[];
  unsupported: boolean;
}

type ReItemKind = 'at' | 'repeat' | 'atom';
interface ReItem {
  kind: ReItemKind;
  src: string;
}

function checkGroupName(name: string): void {
  const cps = [...name];
  if (!(inName(XID_START, cps[0]!) && cps.slice(1).every((c) => inName(XID_CONTINUE, c)))) {
    throw new PyReError(`bad character in group name ${pyRepr(name)}`);
  }
}

function checkGroup(state: ReState, gid: number): boolean {
  return gid < state.groups && state.closed.has(gid);
}

function checkLookbehindGroup(state: ReState, gid: number): void {
  if (state.lookbehindgroups !== null) {
    if (!checkGroup(state, gid)) throw new PyReError('cannot refer to an open group');
    if (gid >= state.lookbehindgroups) {
      throw new PyReError('cannot refer to group defined in the same lookbehind subpattern');
    }
  }
}

/** `_class_escape`: a literal codepoint, or a category's class-member source. */
function classEscape(source: ReSource, escape: string): { lit: number } | { cat: string } {
  const known = RE_ESCAPES[escape];
  if (known !== undefined) return { lit: known };
  const cat = categoryClass(escape);
  if (cat !== undefined) return { cat };
  return { lit: escapeLiteral(source, escape, true, null) };
}

/** The literal arms `_escape` and `_class_escape` share: `\x \u \U \N`, octal, an identity escape. */
function escapeLiteral(source: ReSource, escape: string, inClass: boolean, state: ReState | null): number {
  const c = escape.slice(1);
  if (c === 'x' || c === 'u' || c === 'U') {
    const width = c === 'x' ? 2 : c === 'u' ? 4 : 8;
    const digits = source.getwhile(width, RE_HEX);
    if (digits.length !== width) throw new PyReError(`incomplete escape ${escape}${digits}`);
    const cp = parseInt(digits, 16);
    if (cp > 0x10ffff) throw new PyReError(`bad escape ${escape}${digits}`);
    return cp;
  }
  if (c === 'N') {
    if (!source.match('{')) throw new PyReError('missing {');
    source.getuntil('}', 'character name');
    // No Unicode name table here: parsed so a broken one is still an error, then refused.
    if (state !== null) state.unsupported = true;
    else NAMED_IN_CLASS.hit = true;
    return 0x3f;
  }
  if (inClass ? RE_OCT.has(c) : c === '0') {
    const digits = c + source.getwhile(2, RE_OCT);
    const cp = parseInt(digits, 8);
    if (cp > 0o377) throw new PyReError(`octal escape value \\${digits} outside of range 0-0o377`);
    return cp;
  }
  if (RE_DIGITS.has(c)) throw new PyReError(`bad escape ${escape}`);
  if (/^[A-Za-z]$/.test(c)) throw new PyReError(`bad escape ${escape}`);
  return c.codePointAt(0)!;
}

/** `\N{…}` inside a class has no state to mark; the class parser reads this flag back. */
const NAMED_IN_CLASS = { hit: false };

function parseClass(source: ReSource, state: ReState): string {
  const items: string[] = [];
  let count = 0;
  const negate = source.match('^');
  NAMED_IN_CLASS.hit = false;
  for (;;) {
    const self = source.get();
    if (self === null) throw new PyReError('unterminated character set');
    if (self === ']' && count > 0) break;
    const code1 = self.startsWith('\\') ? classEscape(source, self) : { lit: self.codePointAt(0)! };
    if (source.match('-')) {
      const that = source.get();
      if (that === null) throw new PyReError('unterminated character set');
      if (that === ']') {
        items.push('lit' in code1 ? u(code1.lit) : code1.cat, u(0x2d));
        count += 2;
        break;
      }
      const code2 = that.startsWith('\\') ? classEscape(source, that) : { lit: that.codePointAt(0)! };
      if (!('lit' in code1) || !('lit' in code2) || code2.lit < code1.lit) {
        throw new PyReError(`bad character range ${self}-${that}`);
      }
      items.push(`${u(code1.lit)}-${u(code2.lit)}`);
    } else {
      items.push('lit' in code1 ? u(code1.lit) : code1.cat);
    }
    count += 1;
  }
  if (NAMED_IN_CLASS.hit) state.unsupported = true;
  return `[${negate ? '^' : ''}${items.join('')}]`;
}

/** `_parse_flags`. Returns `null` for global flags (`(?…)`), else the scoped pair. */
function parseFlags(source: ReSource, state: ReState, first: string): [number, number] | null {
  let char: string | null = first;
  let add = 0;
  let del = 0;
  if (char !== '-') {
    for (;;) {
      const flag = RE_FLAGS.get(char!)!;
      if (char === 'L') throw new PyReError("bad inline flags: cannot use 'L' flag with a str pattern");
      add |= flag;
      if (flag & TYPE_FLAGS && (add & TYPE_FLAGS) !== flag) {
        throw new PyReError("bad inline flags: flags 'a', 'u' and 'L' are incompatible");
      }
      char = source.get();
      if (char === null) throw new PyReError('missing -, : or )');
      if (char === ')' || char === '-' || char === ':') break;
      if (!RE_FLAGS.has(char)) throw new PyReError(isLetter(char.codePointAt(0)!) ? 'unknown flag' : 'missing -, : or )');
    }
  }
  if (char === ')') {
    state.flags |= add;
    return null;
  }
  if (add & GLOBAL_FLAGS) throw new PyReError('bad inline flags: cannot turn on global flag');
  if (char === '-') {
    char = source.get();
    if (char === null) throw new PyReError('missing flag');
    if (!RE_FLAGS.has(char)) throw new PyReError(isLetter(char.codePointAt(0)!) ? 'unknown flag' : 'missing flag');
    for (;;) {
      const flag = RE_FLAGS.get(char!)!;
      if (flag & TYPE_FLAGS) throw new PyReError("bad inline flags: cannot turn off flags 'a', 'u' and 'L'");
      del |= flag;
      char = source.get();
      if (char === null) throw new PyReError('missing :');
      if (char === ':') break;
      if (!RE_FLAGS.has(char)) throw new PyReError(isLetter(char.codePointAt(0)!) ? 'unknown flag' : 'missing :');
    }
  }
  if (del & GLOBAL_FLAGS) throw new PyReError('bad inline flags: cannot turn off global flag');
  if (add & del) throw new PyReError('bad inline flags: flag turned on and off');
  return [add, del];
}

/** `_parse_sub`: alternatives joined by `|`. */
function parseSub(source: ReSource, state: ReState, verbose: boolean, nested: number): string {
  const branches: string[] = [];
  for (;;) {
    branches.push(parseSeq(source, state, verbose, nested, nested === 0 && branches.length === 0));
    if (!source.match('|')) break;
    if (nested === 0) verbose = (state.flags & FLAG_VERBOSE) !== 0;
  }
  return branches.length === 1 ? branches[0]! : branches.join('|');
}

/** `_parse`: one branch. */
function parseSeq(source: ReSource, state: ReState, verbose: boolean, nested: number, first: boolean): string {
  const items: ReItem[] = [];
  for (;;) {
    const self = source.next;
    if (self === null || self === '|' || self === ')') break;
    source.get();
    if (verbose) {
      if (RE_WHITESPACE.has(self)) continue;
      if (self === '#') {
        for (;;) {
          const c = source.get();
          if (c === null || c === '\n') break;
        }
        continue;
      }
    }
    if (self.startsWith('\\')) {
      items.push(parseEscape(source, self, state));
    } else if (!RE_SPECIAL.has(self)) {
      items.push({ kind: 'atom', src: u(self.codePointAt(0)!) });
    } else if (self === '[') {
      items.push({ kind: 'atom', src: parseClass(source, state) });
    } else if (self === '*' || self === '+' || self === '?' || self === '{') {
      const here = source.tell();
      let quant: string;
      if (self === '{') {
        if (source.next === '}') {
          items.push({ kind: 'atom', src: u(0x7b) });
          continue;
        }
        let lo = '';
        let hi = '';
        while (source.next !== null && RE_DIGITS.has(source.next)) lo += source.get();
        if (source.match(',')) {
          while (source.next !== null && RE_DIGITS.has(source.next)) hi += source.get();
        } else {
          hi = lo;
        }
        if (!source.match('}')) {
          items.push({ kind: 'atom', src: u(0x7b) });
          source.seek(here);
          continue;
        }
        const min = lo ? BigInt(lo) : 0n;
        const max = hi ? BigInt(hi) : MAXREPEAT;
        if (lo && min >= MAXREPEAT) throw new PyJsonSchemaUnsupported('OverflowError: the repetition number is too large');
        if (hi && max >= MAXREPEAT) throw new PyJsonSchemaUnsupported('OverflowError: the repetition number is too large');
        if (hi && max < min) throw new PyReError('min repeat greater than max repeat');
        quant = max === MAXREPEAT ? `{${min},}` : min === max ? `{${min}}` : `{${min},${max}}`;
      } else {
        quant = self;
      }
      const item = items[items.length - 1];
      if (item === undefined || item.kind === 'at') throw new PyReError('nothing to repeat');
      if (item.kind === 'repeat') throw new PyReError('multiple repeat');
      if (source.match('?')) {
        quant += '?';
      } else if (source.match('+')) {
        state.unsupported = true; // possessive
      }
      items[items.length - 1] = { kind: 'repeat', src: `(?:${item.src})${quant}` };
    } else if (self === '.') {
      items.push({ kind: 'atom', src: `[^${u(10)}]` });
    } else if (self === '(') {
      const item = parseGroup(source, state, verbose, nested, first && items.length === 0);
      if (item === 'global-flags') {
        verbose = (state.flags & FLAG_VERBOSE) !== 0;
        continue;
      }
      if (item !== null) items.push(item);
    } else if (self === '^') {
      items.push({ kind: 'at', src: '^' });
    } else if (self === '$') {
      items.push({ kind: 'at', src: `(?=${u(10)}?$)` });
    } else {
      throw new PyReError(`unexpected ${self}`);
    }
  }
  return items.map((i) => i.src).join('');
}

/** `_escape`, outside a class. */
function parseEscape(source: ReSource, escape: string, state: ReState): ReItem {
  const at = atSource(escape);
  if (at !== undefined) return { kind: 'at', src: at };
  const cat = categoryClass(escape);
  if (cat !== undefined) return { kind: 'atom', src: cat };
  const known = RE_ESCAPES[escape];
  if (known !== undefined) return { kind: 'atom', src: u(known) };
  const c = escape.slice(1);
  if (c !== '0' && RE_DIGITS.has(c)) {
    // An octal escape or a decimal group reference.
    let digits = c;
    if (source.next !== null && RE_DIGITS.has(source.next)) {
      digits += source.get();
      if (RE_OCT.has(digits[0]!) && RE_OCT.has(digits[1]!) && source.next !== null && RE_OCT.has(source.next)) {
        digits += source.get();
        const cp = parseInt(digits, 8);
        if (cp > 0o377) throw new PyReError(`octal escape value \\${digits} outside of range 0-0o377`);
        return { kind: 'atom', src: u(cp) };
      }
    }
    const group = Number(digits);
    if (group < state.groups) {
      if (!checkGroup(state, group)) throw new PyReError('cannot refer to an open group');
      checkLookbehindGroup(state, group);
      state.unsupported = true; // a backreference
      return { kind: 'atom', src: '(?:)' };
    }
    throw new PyReError(`invalid group reference ${group}`);
  }
  return { kind: 'atom', src: u(escapeLiteral(source, escape, false, state)) };
}

/** `(` … — a group, an assertion, a comment, flags, or a Python extension. */
function parseGroup(
  source: ReSource,
  state: ReState,
  verbose: boolean,
  nested: number,
  first: boolean,
): ReItem | null | 'global-flags' {
  let capture = true;
  let name: string | null = null;
  let subVerbose = verbose;
  let wrap = (body: string): string => `(?:${body})`;
  if (source.match('?')) {
    const char = source.get();
    if (char === null) throw new PyReError('unexpected end of pattern');
    if (char === 'P') {
      if (source.match('<')) {
        name = source.getuntil('>', 'group name');
        checkGroupName(name);
      } else if (source.match('=')) {
        const ref = source.getuntil(')', 'group name');
        checkGroupName(ref);
        const gid = state.groupdict.get(ref);
        if (gid === undefined) throw new PyReError(`unknown group name ${pyRepr(ref)}`);
        if (!checkGroup(state, gid)) throw new PyReError('cannot refer to an open group');
        checkLookbehindGroup(state, gid);
        state.unsupported = true; // a named backreference
        return { kind: 'atom', src: '(?:)' };
      } else {
        const next = source.get();
        if (next === null) throw new PyReError('unexpected end of pattern');
        throw new PyReError(`unknown extension ?P${next}`);
      }
    } else if (char === ':') {
      capture = false;
    } else if (char === '#') {
      for (;;) {
        if (source.next === null) throw new PyReError('missing ), unterminated comment');
        if (source.get() === ')') break;
      }
      return null;
    } else if (char === '=' || char === '!' || char === '<') {
      let dir = 1;
      let kind = char;
      let saved: number | null = null;
      if (char === '<') {
        const next = source.get();
        if (next === null) throw new PyReError('unexpected end of pattern');
        if (next !== '=' && next !== '!') throw new PyReError(`unknown extension ?<${next}`);
        kind = next;
        dir = -1;
        saved = state.lookbehindgroups;
        if (saved === null) state.lookbehindgroups = state.groups;
        state.unsupported = true; // look-behind
      }
      const body = parseSub(source, state, verbose, nested + 1);
      if (dir < 0 && saved === null) state.lookbehindgroups = null;
      if (!source.match(')')) throw new PyReError('missing ), unterminated subpattern');
      return { kind: 'atom', src: `(?${dir < 0 ? '<' : ''}${kind}${body})` };
    } else if (char === '(') {
      // A conditional group: parsed for validity, then refused.
      const condname = source.getuntil(')', 'group name');
      if (/^\d+$/.test(condname)) {
        const big = BigInt(condname);
        if (big === 0n) throw new PyReError('bad group number');
        if (big >= MAXGROUPS) throw new PyReError(`invalid group reference ${big}`);
        const gid = Number(big);
        // A forward reference is legal here; `parse` checks it against the final count.
        state.grouprefs.push(gid);
        checkLookbehindGroup(state, gid);
      } else {
        checkGroupName(condname);
        const gid = state.groupdict.get(condname);
        if (gid === undefined) throw new PyReError(`unknown group name ${pyRepr(condname)}`);
        checkLookbehindGroup(state, gid);
      }
      const yes = parseSeq(source, state, verbose, nested + 1, false);
      if (source.match('|')) {
        parseSeq(source, state, verbose, nested + 1, false);
        if (source.next === '|') throw new PyReError('conditional backref with more than two branches');
      }
      if (!source.match(')')) throw new PyReError('missing ), unterminated subpattern');
      state.unsupported = true;
      return { kind: 'atom', src: `(?:${yes})` };
    } else if (char === '>') {
      capture = false;
      state.unsupported = true; // an atomic group
    } else if (RE_FLAGS.has(char) || char === '-') {
      const flags = parseFlags(source, state, char);
      if (flags === null) {
        if (!first) throw new PyReError('global flags not at the start of the expression');
        return 'global-flags';
      }
      const [add, del] = flags;
      state.unsupported = true; // scoped inline flags
      capture = false;
      subVerbose = (verbose || (add & FLAG_VERBOSE) !== 0) && (del & FLAG_VERBOSE) === 0;
    } else {
      throw new PyReError(`unknown extension ?${char}`);
    }
  }
  let group: number | null = null;
  if (capture) {
    group = state.groups;
    state.groups += 1;
    if (name !== null) {
      const ogid = state.groupdict.get(name);
      if (ogid !== undefined) {
        throw new PyReError(`redefinition of group name ${pyRepr(name)} as group ${group}; was group ${ogid}`);
      }
      state.groupdict.set(name, group);
    }
    wrap = (body: string): string => `(${body})`;
  }
  const body = parseSub(source, state, subVerbose, nested + 1);
  if (!source.match(')')) throw new PyReError('missing ), unterminated subpattern');
  if (group !== null) state.closed.add(group);
  return { kind: 'atom', src: wrap(body) };
}

/** A `\N` escape anywhere, an escaped backslash skipped — `contract._names_a_character`. */
function namesACharacter(pattern: string): boolean {
  for (let i = 0; i < pattern.length; i += 1) {
    if (pattern[i] === '\\') {
      if (pattern[i + 1] === 'N') return true;
      i += 1;
    }
  }
  return false;
}

/** `re._parser.parse(pattern)` + `fix_flags`, re-emitted for a `v`-mode RegExp. */
export function translatePyPattern(pattern: string): PyReTranslation {
  // `\N{…}` is refused before the parse, on both runtimes, whatever else the pattern holds:
  // without a Unicode name table the port cannot tell a defined name from an undefined one.
  if (namesACharacter(pattern)) return { source: null };
  const source = new ReSource(pattern);
  const state: ReState = {
    flags: 0,
    groups: 1,
    groupdict: new Map(),
    closed: new Set(),
    lookbehindgroups: null,
    grouprefs: [],
    unsupported: false,
  };
  let body: string;
  try {
    body = parseSub(source, state, false, 0);
  } catch (e) {
    // A pattern nested past the JS stack is past anything `re` would be asked to compile.
    if (e instanceof RangeError) throw new PyReError('pattern too deeply nested');
    throw e;
  }
  if (source.next !== null) throw new PyReError('unbalanced parenthesis');
  for (const g of state.grouprefs) if (g >= state.groups) throw new PyReError(`invalid group reference ${g}`);
  if (state.flags & FLAG_ASCII && state.flags & FLAG_UNICODE) {
    throw new PyJsonSchemaUnsupported('ValueError: ASCII and UNICODE flags are incompatible');
  }
  // `(?u)` alone is the default and changes nothing; every other global flag is refused.
  if (state.flags & ~FLAG_UNICODE) state.unsupported = true;
  return { source: state.unsupported ? null : body };
}

const compiled = new Map<string, RegExp>();

/** The `v`-mode RegExp for a supported pattern; `PyReError` for one `re` refuses. */
function compilePyPattern(pattern: string): RegExp {
  let re = compiled.get(pattern);
  if (re !== undefined) return re;
  let translation: PyReTranslation;
  try {
    translation = translatePyPattern(pattern);
  } catch (e) {
    if (e instanceof PyReError) {
      throw new PyJsonSchemaUnsupported(patternNotRegexSentence(pattern, e.message));
    }
    throw e;
  }
  if (translation.source === null) throw new PyJsonSchemaRefusal(unsupportedPatternSentence(pattern));
  try {
    re = new RegExp(translation.source, 'v');
  } catch (e) {
    throw new PyJsonSchemaUnsupported(
      `pattern ${JSON.stringify(pattern)} translated to a RegExp V8 will not compile: ${(e as Error).message}`,
    );
  }
  if (compiled.size > 256) compiled.clear();
  compiled.set(pattern, re);
  return re;
}

/**
 * The running validation's pattern clock. `validate` opens one; `reSearch` charges every
 * search to it and refuses — `PyJsonSchemaRefusal`, so the answer is `{valid: false,
 * feedback}` — once the total passes `PATTERN_BUDGET_MS`. A catastrophic search is stopped
 * mid-run by `vm`'s timeout, which interrupts the RegExp engine itself; the server's event
 * loop is blocked for at most the budget, so a `ping` sent behind it is answered within it.
 */
let patternClock: { spentMs: number } | null = null;
let regexContext: vm.Context | null = null;
const regexScript = new vm.Script('r.test(s)');

function reSearch(pattern: string, text: string): boolean {
  const re = compilePyPattern(pattern);
  if (patternClock === null) return re.test(text);
  const remaining = PATTERN_BUDGET_MS - patternClock.spentMs;
  if (remaining <= 0) throw new PyJsonSchemaRefusal(patternBudgetSentence(pattern));
  regexContext ??= vm.createContext(Object.create(null));
  regexContext['r'] = re;
  regexContext['s'] = text;
  const started = performance.now();
  try {
    return regexScript.runInContext(regexContext, { timeout: Math.max(1, Math.ceil(remaining)) }) === true;
  } catch (e) {
    if ((e as { code?: string }).code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') {
      throw new PyJsonSchemaRefusal(patternBudgetSentence(pattern));
    }
    throw e;
  } finally {
    patternClock.spentMs += performance.now() - started;
    regexContext['r'] = undefined;
    regexContext['s'] = undefined;
  }
}

const sortedByStr = (names: string[]): string[] => [...names].sort(cmpCodepoint);

/** Python truthiness for a decoded JSON value: `not aP`, `if uI`. */
function pyTruthy(value: PyValue): boolean {
  switch (value.t) {
    case 'null':
      return false;
    case 'bool':
      return value.v;
    case 'int':
      return value.v !== 0n;
    case 'float':
      return value.v !== 0;
    case 'str':
      return value.v !== '';
    case 'list':
      return value.v.length > 0;
    case 'dict':
      return value.v.size > 0;
  }
}

/** `urllib.parse.unquote(s)`: `%XX` runs decoded as UTF-8 with replacement, a lone `%` kept. */
function pyUnquote(text: string): string {
  return text.replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => {
    const bytes = Uint8Array.from(run.split('%').slice(1), (h) => parseInt(h, 16));
    return new TextDecoder('utf-8').decode(bytes);
  });
}

/** `int(segment)` for a list index. */
function pyIndex(segment: string): number {
  const n = pyIntText(segment);
  if (typeof n === 'string') throw new PyJsonSchemaUnsupported(n);
  return Number(n);
}

const nowhere = (pointer: string): PyJsonSchemaRefusal => new PyJsonSchemaRefusal(pointerToNowhereSentence(pointer));

/**
 * `referencing.Resource.pointer`: the fragment is percent-decoded AS A WHOLE and then split
 * on `/`; a segment into a sequence goes through `int()` (so `-1` is the last element and
 * `a` is a `ValueError`, which escapes), a segment into an object has `~1` then `~0`
 * unescaped. A `str` is a `Sequence` in Python, so a pointer can index into one.
 */
function resolvePointer(pointer: string, root: PyValue): PyValue {
  let contents = root;
  for (const raw of pyUnquote(pointer.slice(1)).split('/')) {
    if (contents.t === 'list' || contents.t === 'str') {
      const seq: PyValue[] = contents.t === 'list' ? contents.v : [...contents.v].map((ch) => ({ t: 'str', v: ch }));
      const index = pyIndex(raw);
      const i = index < 0 ? seq.length + index : index;
      if (i < 0 || i >= seq.length) throw nowhere(pointer);
      contents = seq[i]!;
    } else if (contents.t === 'dict') {
      const next = contents.v.get(raw.replace(/~1/g, '/').replace(/~0/g, '~'));
      if (next === undefined) throw nowhere(pointer);
      contents = next;
    } else {
      // `3["x"]` — a TypeError in Python, not a LookupError, so not a PointerToNowhere.
      throw new PyJsonSchemaUnsupported(`${contents.t} object is not subscriptable`);
    }
  }
  return contents;
}

/** `Resource.anchor(name)`: the subschema carrying `$anchor` (or, under 2020-12, `$dynamicAnchor`) `name`. */
function resolveAnchor(name: string, ctx: Ctx): PyValue {
  const keys = ctx.rootDraft === 2020 ? ['$anchor', '$dynamicAnchor'] : ctx.rootDraft === 2019 ? ['$anchor'] : [];
  // Under draft 7 and earlier an anchor is a fragment-only `$id` below the root, which the
  // eager scan refused with the document; nothing is left here to match.
  if (ctx.run.anchors === null) {
    ctx.run.anchors = new Map();
    for (const { own: sub } of subschemas(ctx.root)) {
      for (const k of keys) {
        const v = sub.get(k);
        if (v !== undefined && v.t === 'str' && !ctx.run.anchors.has(v.v)) ctx.run.anchors.set(v.v, { t: 'dict', v: sub });
      }
    }
  }
  const found = ctx.run.anchors.get(name);
  if (found !== undefined) return found;
  throw new PyJsonSchemaRefusal(noSuchAnchorSentence(name));
}

/** `Resolver.lookup(ref)` inside the one resource: `""` and `"#"` are the root. */
function resolveRef(ref: string, ctx: Ctx): PyValue {
  if (ref === '' || ref === '#') return ctx.root;
  // One the eager scan did not see, for example under a keyword that no dialect knows.
  if (!ref.startsWith('#')) throw new PyJsonSchemaRefusal(refOutsideSentence(ref));
  let found = ctx.run.found.get(ref);
  if (found === undefined) {
    const fragment = ref.slice(1);
    found = fragment.startsWith('/') ? resolvePointer(fragment, ctx.root) : resolveAnchor(fragment, ctx);
    ctx.run.found.set(ref, found);
  }
  return found;
}

const refValue = (keyword: string, value: PyValue): string => {
  // Reached only under draft 4 (the check refuses it eagerly from draft 6); the Python engine's
  // `$ref` raises the same sentence (`contract.py`, `_draft4_ref`; J103-DX, F4 (iii)).
  if (value.t !== 'str') throw new PyJsonSchemaUnsupported(refNotStringSentence(keyword, value.t));
  return value.v;
};

// --------------------------------------------------------------- unevaluated*, two ways

/** A walk over what `schema` evaluates reads it once more, and each part of the value. */
function spendOnWalk(parts: number, schema: PyValue | boolean, run: Run): void {
  spend(run, LOOK * parts + VISIT_BOOL);
  if (isDict(schema)) visit(run, schema.v);
}

/**
 * `_utils.find_evaluated_property_keys_by_schema` (2020-12). A list, not a set, because the
 * reference's is — membership is all it is used for, so the duplicates do not matter.
 */
function evaluatedKeys2020(instance: Map<string, PyValue>, schema: PyValue | boolean, ctx: Ctx): string[] {
  spendOnWalk(instance.size, schema, ctx.run);
  if (typeof schema === 'boolean' || schema.t === 'bool') return [];
  const keys: string[] = [];
  const sub = (child: PyValue | boolean): string[] => evaluatedKeys2020(instance, child, ctx);
  for (const k of ['$ref', '$dynamicRef']) {
    const ref = get(schema, k);
    if (ref !== undefined && ref.t !== 'null') append(keys, sub(resolveRef(refValue(k, ref), ctx)));
  }
  const properties = get(schema, 'properties');
  if (properties !== undefined && properties.t === 'dict') {
    for (const name of properties.v.keys()) if (instance.has(name)) keys.push(name);
  }
  for (const k of ['additionalProperties', 'unevaluatedProperties']) {
    const child = get(schema, k);
    if (child === undefined || child.t === 'null') continue;
    for (const [name, value] of instance) if (isValid(value, child, ctx)) keys.push(name);
  }
  const pp = get(schema, 'patternProperties');
  if (pp !== undefined && pp.t === 'dict') {
    for (const name of instance.keys()) for (const pattern of pp.v.keys()) if (reSearch(pattern, name)) keys.push(name);
  }
  const ds = get(schema, 'dependentSchemas');
  if (ds !== undefined && ds.t === 'dict') {
    for (const [name, child] of ds.v) if (instance.has(name)) append(keys, sub(child));
  }
  for (const k of ['allOf', 'oneOf', 'anyOf']) {
    const list = get(schema, k);
    if (list === undefined || list.t !== 'list') continue;
    for (const child of list.v) if (isValid({ t: 'dict', v: instance }, child, ctx)) append(keys, sub(child));
  }
  append(keys, evaluatedByIf(schema, { t: 'dict', v: instance }, ctx, sub));
  return keys;
}

/** The `if`/`then`/`else` arm all four walkers share. */
function evaluatedByIf<T>(
  schema: PyValue,
  instance: PyValue,
  ctx: Ctx,
  walk: (child: PyValue | boolean) => T[],
): T[] {
  const cond = get(schema, 'if');
  if (cond === undefined) return [];
  if (isValid(instance, cond, ctx)) {
    const then = get(schema, 'then');
    return [...walk(cond), ...(then === undefined ? [] : walk(then))];
  }
  const otherwise = get(schema, 'else');
  return otherwise === undefined ? [] : walk(otherwise);
}

/**
 * `_legacy_keywords.find_evaluated_property_keys_by_schema` (2019-09). Note the second
 * loop: for an OBJECT `additionalProperties`/`unevaluatedProperties` it reads the
 * subschema's KEYS (`type`, `minLength`, …) as property names. Reproduced, not corrected —
 * the sentence that comes out of it is the reference's sentence.
 */
function evaluatedKeys2019(instance: Map<string, PyValue>, schema: PyValue | boolean, ctx: Ctx): string[] {
  spendOnWalk(instance.size, schema, ctx.run);
  if (typeof schema === 'boolean' || schema.t === 'bool') return [];
  const keys: string[] = [];
  const sub = (child: PyValue | boolean): string[] => evaluatedKeys2019(instance, child, ctx);
  const ref = get(schema, '$ref');
  if (ref !== undefined && ref.t !== 'null') append(keys, sub(resolveRef(refValue('$ref', ref), ctx)));
  if (get(schema, '$recursiveRef') !== undefined) append(keys, sub(ctx.root));
  for (const k of ['properties', 'additionalProperties', 'unevaluatedProperties']) {
    const value = get(schema, k);
    if (value === undefined) continue;
    if (value.t === 'bool' && value.v) append(keys, instance.keys());
    else if (value.t === 'dict') for (const name of value.v.keys()) if (instance.has(name)) keys.push(name);
  }
  const pp = get(schema, 'patternProperties');
  if (pp !== undefined && pp.t === 'dict') {
    for (const name of instance.keys()) for (const pattern of pp.v.keys()) if (reSearch(pattern, name)) keys.push(name);
  }
  const ds = get(schema, 'dependentSchemas');
  if (ds !== undefined && ds.t === 'dict') {
    for (const [name, child] of ds.v) if (instance.has(name)) append(keys, sub(child));
  }
  for (const k of ['allOf', 'oneOf', 'anyOf']) {
    const list = get(schema, k);
    if (list === undefined || list.t !== 'list') continue;
    for (const child of list.v) if (isValid({ t: 'dict', v: instance }, child, ctx)) append(keys, sub(child));
  }
  append(keys, evaluatedByIf(schema, { t: 'dict', v: instance }, ctx, sub));
  return keys;
}

const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i);

/** `_utils.find_evaluated_item_indexes_by_schema` (2020-12). */
function evaluatedIndexes2020(instance: PyValue[], schema: PyValue | boolean, ctx: Ctx): number[] {
  spendOnWalk(instance.length, schema, ctx.run);
  if (typeof schema === 'boolean' || schema.t === 'bool') return [];
  if (get(schema, 'items') !== undefined) return range(instance.length);
  const idx: number[] = [];
  const sub = (child: PyValue | boolean): number[] => evaluatedIndexes2020(instance, child, ctx);
  for (const k of ['$ref', '$dynamicRef']) {
    const ref = get(schema, k);
    if (ref !== undefined && ref.t !== 'null') append(idx, sub(resolveRef(refValue(k, ref), ctx)));
  }
  const prefix = get(schema, 'prefixItems');
  if (prefix !== undefined) append(idx, range(pyLen(prefix)));
  const list: PyValue = { t: 'list', v: instance };
  append(idx, evaluatedByIf(schema, list, ctx, sub));
  for (const k of ['contains', 'unevaluatedItems']) {
    const child = get(schema, k);
    if (child === undefined) continue;
    instance.forEach((v, i) => {
      if (isValid(v, child, ctx)) idx.push(i);
    });
  }
  for (const k of ['allOf', 'oneOf', 'anyOf']) {
    const children = get(schema, k);
    if (children === undefined || children.t !== 'list') continue;
    for (const child of children.v) if (isValid(list, child, ctx)) append(idx, sub(child));
  }
  return idx;
}

/** `_legacy_keywords.find_evaluated_item_indexes_by_schema` (2019-09). */
function evaluatedIndexes2019(instance: PyValue[], schema: PyValue | boolean, ctx: Ctx): number[] {
  spendOnWalk(instance.length, schema, ctx.run);
  if (typeof schema === 'boolean' || schema.t === 'bool') return [];
  const idx: number[] = [];
  const sub = (child: PyValue | boolean): number[] => evaluatedIndexes2019(instance, child, ctx);
  const ref = get(schema, '$ref');
  if (ref !== undefined && ref.t !== 'null') append(idx, sub(resolveRef(refValue('$ref', ref), ctx)));
  if (get(schema, '$recursiveRef') !== undefined) append(idx, sub(ctx.root));
  const items = get(schema, 'items');
  if (items !== undefined) {
    if (get(schema, 'additionalItems') !== undefined) return range(instance.length);
    if (items.t === 'dict') return range(instance.length);
    append(idx, range(pyLen(items)));
  }
  const list: PyValue = { t: 'list', v: instance };
  append(idx, evaluatedByIf(schema, list, ctx, sub));
  for (const k of ['contains', 'unevaluatedItems']) {
    const child = get(schema, k);
    if (child === undefined) continue;
    instance.forEach((v, i) => {
      if (isValid(v, child, ctx)) idx.push(i);
    });
  }
  for (const k of ['allOf', 'oneOf', 'anyOf']) {
    const children = get(schema, k);
    if (children === undefined || children.t !== 'list') continue;
    for (const child of children.v) if (isValid(list, child, ctx)) append(idx, sub(child));
  }
  return idx;
}

/** `len(value)` where the reference calls it on a schema value: a list, a dict, a string — never a bool. */
function pyLen(value: PyValue): number {
  if (value.t === 'list') return value.v.length;
  if (value.t === 'dict') return value.v.size;
  if (value.t === 'str') return cpLength(value.v);
  throw new PyJsonSchemaUnsupported(`object of type '${value.t}' has no len()`);
}

function unevaluatedItemsWith(walker: (instance: PyValue[], schema: PyValue | boolean, ctx: Ctx) => number[]): Keyword {
  return (_value, instance, schema, emit, _descend, ctx) => {
    if (instance.t !== 'list') return [];
    const evaluated = new Set(walker(instance.v, schema, ctx));
    const unevaluated = instance.v.filter((_, i) => !evaluated.has(i));
    if (unevaluated.length === 0) return [];
    const [joined, verb] = extrasMsgValues(unevaluated);
    return [emit(`Unevaluated items are not allowed (${joined} ${verb} unexpected)`)];
  };
}

function unevaluatedPropertiesWith(walker: (instance: Map<string, PyValue>, schema: PyValue | boolean, ctx: Ctx) => string[]): Keyword {
  return (value, instance, schema, emit, _descend, ctx) => {
    if (instance.t !== 'dict') return [];
    const evaluated = new Set(walker(instance.v, schema, ctx));
    const unevaluated: string[] = [];
    for (const [name, v] of instance.v) {
      if (evaluated.has(name)) continue;
      // `for _ in validator.descend(...)`: appended ONCE PER ERROR, so a subschema that
      // fails a property twice names it twice. Reproduced.
      for (const _ of iterErrors(v, value, everyError(ctx))) unevaluated.push(name);
    }
    if (unevaluated.length === 0) return [];
    if (value.t === 'bool' && !value.v) {
      const [joined, verb] = extrasMsg(sortedByStr(unevaluated));
      return [emit(`Unevaluated properties are not allowed (${joined} ${verb} unexpected)`)];
    }
    const [joined, verb] = extrasMsg(unevaluated);
    return [
      emit(`Unevaluated properties are not valid under the given schema (${joined} ${verb} unevaluated and invalid)`),
    ];
  };
}

// ------------------------------------------------------------------------- the keywords

/** `len(text)`, counted once for a long one. */
function textLength(text: string, run: Run): number {
  if (text.length < 1000) return cpLength(text);
  let length = run.lengths.get(text);
  if (length === undefined) {
    length = cpLength(text);
    run.lengths.set(text, length);
  }
  return length;
}

/** The hexadecimal digits of a long number. */
function digitsOf(value: bigint, run: Run): number {
  let digits = run.lengths.get(value);
  if (digits === undefined) {
    digits = value.toString(16).replace('-', '').length;
    run.lengths.set(value, digits);
  }
  return digits;
}

/** A whole number past this is long. */
const LONG = 1n << 64n;

/** What `uniqueItems` reads: every value in the list, and the texts. */
function spendOnTwins(value: PyValue, run: Run): void {
  let price = UNIQUE;
  if (value.t === 'str') price += textLength(value.v, run);
  else if (value.t === 'int') price += value.v > LONG || value.v < -LONG ? digitsOf(value.v, run) : 0;
  else if (value.t === 'list') for (const each of value.v) spendOnTwins(each, run);
  else if (value.t === 'dict') {
    for (const [name, each] of value.v) {
      price += textLength(name, run);
      spendOnTwins(each, run);
    }
  }
  spend(run, price);
}

/** One more reference against `instance`. What comes back is what `left` puts back. */
function enter(instance: PyValue, ref: string, run: Run): Reference | null {
  const up = run.last;
  run.last = { at: instance.t === 'list' || instance.t === 'dict' ? instance.v : instance, ref, up };
  return up;
}
/** `left(run, enter(…), descend(…))`: in one expression, for a deep output is as deep a stack. */
function left(run: Run, before: Reference | null, errors: PyValidationError[]): PyValidationError[] {
  run.last = before;
  return errors;
}

const KEYWORDS: Record<string, Keyword> = {
  type(value, instance, _schema, emit, _descend, ctx) {
    // `ensure_list`: a bare string becomes a one-element list, anything else passes through.
    const types = value.t === 'str' ? [value] : value.t === 'list' ? value.v : [value];
    if (types.some((t) => t.t === 'str' && isType(instance, t.v, ctx.draft))) return [];
    const reprs = types.map(reprValue).join(', ');
    return [emit(`${reprValue(instance)} is not of type ${reprs}`)];
  },

  properties(value, instance, _schema, _emit, descend, ctx) {
    if (instance.t !== 'dict' || value.t !== 'dict') return [];
    const out: PyValidationError[] = [];
    for (const [property, subschema] of value.v) {
      const child = instance.v.get(property);
      if (instance.v.has(property) && add(out, descend(child!, subschema, property), ctx)) break;
    }
    return out;
  },

  required(value, instance, _schema, emit, _descend, ctx) {
    if (instance.t !== 'dict' || value.t !== 'list') return [];
    const out: PyValidationError[] = [];
    for (const property of value.v) {
      const name = (property as { v: string }).v;
      if (!instance.v.has(name)) {
        if (add(out, [emit(`${reprValue(property)} is a required property`)], ctx)) break;
      }
    }
    return out;
  },

  additionalProperties(value, instance, schema, emit, descend, ctx) {
    if (instance.t !== 'dict') return [];
    const extras = findAdditionalProperties(instance.v, schema, ctx.run);
    if (value.t === 'dict') {
      const out: PyValidationError[] = [];
      // A `set` in the library, whose order is a hash order: `contract.py` gives it this order, so
      // that both stop at the same error and have spent the same.
      for (const extra of sortedByStr(extras)) if (add(out, descend(instance.v.get(extra)!, value, extra), ctx)) break;
      return out;
    }
    if (!pyTruthy(value) && extras.length > 0) {
      const pp = get(schema, 'patternProperties');
      if (pp !== undefined) {
        const verb = extras.length === 1 ? 'does' : 'do';
        const joined = sortedByStr(extras).map((e) => reprValue({ t: 'str', v: e })).join(', ');
        const patterns = sortedByStr(pp.t === 'dict' ? [...pp.v.keys()] : [])
          .map((e) => reprValue({ t: 'str', v: e }))
          .join(', ');
        return [emit(`${joined} ${verb} not match any of the regexes: ${patterns}`)];
      }
      const [joined, verb] = extrasMsg(sortedByStr(extras));
      return [emit(`Additional properties are not allowed (${joined} ${verb} unexpected)`)];
    }
    return [];
  },

  patternProperties(value, instance, _schema, _emit, descend, ctx) {
    if (instance.t !== 'dict' || value.t !== 'dict') return [];
    const out: PyValidationError[] = [];
    for (const [pattern, subschema] of value.v) {
      for (const [k, v] of instance.v) {
        if (reSearch(pattern, k) && add(out, descend(v, subschema, k), ctx)) return out;
      }
    }
    return out;
  },

  propertyNames(value, instance, _schema, _emit, descend, ctx) {
    if (instance.t !== 'dict') return [];
    const out: PyValidationError[] = [];
    // No `path`: jsonschema descends on the KEY with no path component, so the error points
    // at the object and not at a property that does not exist.
    for (const property of instance.v.keys()) if (add(out, descend({ t: 'str', v: property }, value), ctx)) break;
    return out;
  },

  prefixItems(value, instance, _schema, _emit, descend, ctx) {
    if (instance.t !== 'list' || value.t !== 'list') return [];
    const out: PyValidationError[] = [];
    const n = Math.min(instance.v.length, value.v.length);
    for (let i = 0; i < n; i += 1) if (add(out, descend(instance.v[i]!, value.v[i]!, i), ctx)) break;
    return out;
  },

  /** `_keywords.items` (2020-12): everything past `prefixItems`. */
  items(value, instance, schema, emit, descend, ctx) {
    if (instance.t !== 'list') return [];
    const pi = get(schema, 'prefixItems');
    const prefix = pi && pi.t === 'list' ? pi.v.length : 0;
    const total = instance.v.length;
    const extra = total - prefix;
    if (extra <= 0) return [];
    if (value.t === 'bool' && value.v === false) {
      const rest = extra !== 1 ? { t: 'list' as const, v: instance.v.slice(prefix) } : instance.v[prefix]!;
      const item = prefix !== 1 ? 'items' : 'item';
      return [emit(`Expected at most ${prefix} ${item} but found ${extra} extra: ${reprValue(rest)}`)];
    }
    const out: PyValidationError[] = [];
    for (let i = prefix; i < total; i += 1) if (add(out, descend(instance.v[i]!, value, i), ctx)) break;
    return out;
  },

  /** `_keywords.contains` (2019-09 and 2020-12): with `minContains`/`maxContains`. */
  contains(value, instance, schema, emit, _descend, ctx) {
    if (instance.t !== 'list') return [];
    const minRaw = get(schema, 'minContains');
    const maxRaw = get(schema, 'maxContains');
    const minContains = minRaw === undefined ? 1 : asNumber(minRaw);
    const maxContains = maxRaw === undefined ? instance.v.length : asNumber(maxRaw);
    let matches = 0;
    for (const each of instance.v) {
      if (isValid(each, value, ctx)) {
        matches += 1;
        if (matches > maxContains) {
          return [
            emit(`Too many items match the given schema (expected at most ${maxContains})`, {
              validator: 'maxContains',
            }),
          ];
        }
      }
    }
    if (matches < minContains) {
      if (matches === 0) {
        return [emit(`${reprValue(instance)} does not contain items matching the given schema`)];
      }
      return [
        emit(
          `Too few items match the given schema (expected at least ${minContains} but only ` +
            `${matches} matched)`,
          { validator: 'minContains' },
        ),
      ];
    }
    return [];
  },

  const(value, instance, _schema, emit) {
    return pyEqual(instance, value) ? [] : [emit(`${reprValue(value)} was expected`)];
  },

  enum(value, instance, _schema, emit) {
    if (value.t !== 'list') return [];
    if (value.v.some((each) => pyEqual(each, instance))) return [];
    return [emit(`${reprValue(instance)} is not one of ${reprValue(value)}`)];
  },

  minimum(value, instance, _schema, emit) {
    if (!isType(instance, 'number')) return [];
    if (numLess(instance, value)) {
      return [emit(`${reprValue(instance)} is less than the minimum of ${reprValue(value)}`)];
    }
    return [];
  },

  maximum(value, instance, _schema, emit) {
    if (!isType(instance, 'number')) return [];
    if (numLess(value, instance)) {
      return [emit(`${reprValue(instance)} is greater than the maximum of ${reprValue(value)}`)];
    }
    return [];
  },

  exclusiveMinimum(value, instance, _schema, emit) {
    if (!isType(instance, 'number')) return [];
    if (!numLess(value, instance)) {
      return [
        emit(`${reprValue(instance)} is less than or equal to the minimum of ${reprValue(value)}`),
      ];
    }
    return [];
  },

  exclusiveMaximum(value, instance, _schema, emit) {
    if (!isType(instance, 'number')) return [];
    if (!numLess(instance, value)) {
      return [
        emit(`${reprValue(instance)} is greater than or equal to the maximum of ${reprValue(value)}`),
      ];
    }
    return [];
  },

  multipleOf(value, instance, _schema, emit) {
    if (!isType(instance, 'number')) return [];
    let failed: boolean;
    if (value.t === 'float') {
      const quotient = asNumber(instance) / value.v;
      if (!Number.isFinite(quotient)) {
        // `int(quotient)` raises OverflowError in Python and it falls back to exact Fraction
        // arithmetic. Reached only for an enormous instance over a tiny divisor.
        throw new PyJsonSchemaUnsupported('multipleOf overflowed; the Fraction fallback is not ported');
      }
      failed = Math.trunc(quotient) !== quotient;
    } else if (value.t === 'int') {
      if (value.v === 0n) throw new PyJsonSchemaUnsupported('multipleOf 0 divides by zero');
      failed =
        instance.t === 'int'
          ? instance.v % value.v !== 0n
          : asNumber(instance) % Number(value.v) !== 0;
    } else {
      throw new PyJsonSchemaUnsupported(`multipleOf must be a number, got ${value.t}`);
    }
    // `{dB}` is str(), not repr(): an int prints the same either way and a float does too
    // for every value `str` and `repr` share, which since 3.1 is all of them.
    return failed ? [emit(`${reprValue(instance)} is not a multiple of ${reprValue(value)}`)] : [];
  },

  minItems(value, instance, _schema, emit) {
    if (instance.t !== 'list' || instance.v.length >= asNumber(value)) return [];
    const message = asNumber(value) === 1 ? 'should be non-empty' : 'is too short';
    return [emit(`${reprValue(instance)} ${message}`)];
  },

  maxItems(value, instance, _schema, emit) {
    if (instance.t !== 'list' || instance.v.length <= asNumber(value)) return [];
    const message = asNumber(value) === 0 ? 'is expected to be empty' : 'is too long';
    return [emit(`${reprValue(instance)} ${message}`)];
  },

  minLength(value, instance, _schema, emit, _descend, ctx) {
    if (instance.t !== 'str' || textLength(instance.v, ctx.run) >= asNumber(value)) return [];
    const message = asNumber(value) === 1 ? 'should be non-empty' : 'is too short';
    return [emit(`${reprValue(instance)} ${message}`)];
  },

  maxLength(value, instance, _schema, emit, _descend, ctx) {
    if (instance.t !== 'str' || textLength(instance.v, ctx.run) <= asNumber(value)) return [];
    const message = asNumber(value) === 0 ? 'is expected to be empty' : 'is too long';
    return [emit(`${reprValue(instance)} ${message}`)];
  },

  minProperties(value, instance, _schema, emit) {
    if (instance.t !== 'dict' || instance.v.size >= asNumber(value)) return [];
    const message = asNumber(value) === 1 ? 'should be non-empty' : 'does not have enough properties';
    return [emit(`${reprValue(instance)} ${message}`)];
  },

  maxProperties(value, instance, _schema, emit) {
    if (instance.t !== 'dict' || instance.v.size <= asNumber(value)) return [];
    const message = asNumber(value) === 0 ? 'is expected to be empty' : 'has too many properties';
    return [emit(`${reprValue(instance)} ${message}`)];
  },

  uniqueItems(value, instance, _schema, emit, _descend, ctx) {
    if (!pyTruthy(value) || instance.t !== 'list') return [];
    spendOnTwins(instance, ctx.run);
    const keys = new Set(instance.v.map(valueKey));
    return keys.size === instance.v.length ? [] : [emit(`${reprValue(instance)} has non-unique elements`)];
  },

  pattern(value, instance, _schema, emit) {
    if (instance.t !== 'str' || value.t !== 'str') return [];
    if (reSearch(value.v, instance.v)) return [];
    return [emit(`${reprValue(instance)} does not match ${reprValue(value)}`)];
  },

  /** `jsonschema.validate` passes no `format_checker`, so this keyword cannot ever fire. */
  format() {
    return [];
  },

  dependentRequired(value, instance, _schema, emit, _descend, ctx) {
    if (instance.t !== 'dict' || value.t !== 'dict') return [];
    const out: PyValidationError[] = [];
    for (const [property, dependency] of value.v) {
      if (!instance.v.has(property)) continue;
      if (dependency.t !== 'list') continue;
      for (const each of dependency.v) {
        const name = (each as { v: string }).v;
        if (!instance.v.has(name)) {
          if (add(out, [emit(`${reprValue(each)} is a dependency of ${reprValue({ t: 'str', v: property })}`)], ctx)) return out;
        }
      }
    }
    return out;
  },

  dependentSchemas(value, instance, _schema, _emit, descend, ctx) {
    if (instance.t !== 'dict' || value.t !== 'dict') return [];
    const out: PyValidationError[] = [];
    for (const [property, dependency] of value.v) {
      if (!instance.v.has(property)) continue;
      if (add(out, descend(instance, dependency), ctx)) break;
    }
    return out;
  },

  allOf(value, instance, _schema, _emit, descend, ctx) {
    if (value.t !== 'list') return [];
    const out: PyValidationError[] = [];
    for (const subschema of value.v) if (add(out, descend(instance, subschema), ctx)) break;
    return out;
  },

  anyOf(value, instance, _schema, emit, _descend, ctx) {
    if (value.t !== 'list') return [];
    const allErrors: PyValidationError[] = [];
    for (const subschema of value.v) {
      const errs = iterErrors(instance, subschema, everyError(ctx));
      if (errs.length === 0) return [];
      add(allErrors, errs, ctx);
    }
    const error = emit(`${reprValue(instance)} is not valid under any of the given schemas`, {
      context: allErrors,
    });
    for (const child of allErrors) child.parent = error;
    return [error];
  },

  oneOf(value, instance, _schema, emit, _descend, ctx) {
    if (value.t !== 'list') return [];
    const out: PyValidationError[] = [];
    const allErrors: PyValidationError[] = [];
    let firstValid: PyValue | null = null;
    let index = 0;
    for (; index < value.v.length; index += 1) {
      const errs = iterErrors(instance, value.v[index]!, everyError(ctx));
      if (errs.length === 0) {
        firstValid = value.v[index]!;
        break;
      }
      add(allErrors, errs, ctx);
    }
    if (firstValid === null) {
      const error = emit(`${reprValue(instance)} is not valid under any of the given schemas`, {
        context: allErrors,
      });
      for (const child of allErrors) child.parent = error;
      return [error];
    }
    // `subschemas` is one shared iterator in Python: the comprehension below resumes where
    // the loop above broke, so the schemas already tried are never re-checked.
    const moreValid = value.v.slice(index + 1).filter((each) => isValid(instance, each, ctx));
    if (moreValid.length > 0) {
      const reprs = [...moreValid, firstValid!].map(reprValue).join(', ');
      out.push(emit(`${reprValue(instance)} is valid under each of ${reprs}`));
    }
    return out;
  },

  not(value, instance, _schema, emit, _descend, ctx) {
    if (!isValid(instance, value, ctx)) return [];
    return [emit(`${reprValue(instance)} should not be valid under ${reprValue(value)}`)];
  },

  if(value, instance, schema, _emit, descend, ctx) {
    if (isValid(instance, value, ctx)) {
      const then = get(schema, 'then');
      return then === undefined ? [] : descend(instance, then);
    }
    const otherwise = get(schema, 'else');
    return otherwise === undefined ? [] : descend(instance, otherwise);
  },

  /** `_keywords.ref`: `descend(instance, resolved.contents)` — no path, no `$ref` in the schema path. */
  $ref(value, instance, _schema, _emit, descend, ctx) {
    return left(ctx.run, enter(instance, `$ref ${refValue('$ref', value)}`, ctx.run), descend(instance, resolveRef(refValue('$ref', value), ctx)));
  },

  /** `_keywords.dynamicRef` is `_validate_reference(ref=dynamicRef)` — the same lookup. */
  $dynamicRef(value, instance, _schema, _emit, descend, ctx) {
    return left(ctx.run, enter(instance, `$dynamicRef ${refValue('$dynamicRef', value)}`, ctx.run), descend(instance, resolveRef(refValue('$dynamicRef', value), ctx)));
  },

  /** `_legacy_keywords.recursiveRef` never reads its value; in one resource it is the root. */
  $recursiveRef(_value, instance, _schema, _emit, descend, ctx) {
    return left(ctx.run, enter(instance, '$recursiveRef', ctx.run), descend(instance, ctx.root));
  },

  unevaluatedItems: unevaluatedItemsWith(evaluatedIndexes2020),
  unevaluatedProperties: unevaluatedPropertiesWith(evaluatedKeys2020),
};

/** `_legacy_keywords`: the keywords whose shape or sentence is older than 2020-12. */
const LEGACY: Record<string, Keyword> = {
  /** `items_draft3_draft4`: an object applies to every item, anything else is zipped. */
  itemsDraft4(value, instance, _schema, _emit, descend, ctx) {
    if (instance.t !== 'list') return [];
    const out: PyValidationError[] = [];
    if (value.t === 'dict') {
      for (const [i, item] of instance.v.entries()) if (add(out, descend(item, value, i), ctx)) break;
    } else if (value.t === 'list') {
      const n = Math.min(instance.v.length, value.v.length);
      for (let i = 0; i < n; i += 1) if (add(out, descend(instance.v[i]!, value.v[i]!, i), ctx)) break;
    }
    return out;
  },

  /** `items_draft6_draft7_draft201909`: an array is zipped, anything else applies to every item. */
  itemsDraft6(value, instance, _schema, _emit, descend, ctx) {
    if (instance.t !== 'list') return [];
    const out: PyValidationError[] = [];
    if (value.t === 'list') {
      const n = Math.min(instance.v.length, value.v.length);
      for (let i = 0; i < n; i += 1) if (add(out, descend(instance.v[i]!, value.v[i]!, i), ctx)) break;
    } else {
      for (const [i, item] of instance.v.entries()) if (add(out, descend(item, value, i), ctx)) break;
    }
    return out;
  },

  additionalItems(value, instance, schema, emit, descend, ctx) {
    if (instance.t !== 'list') return [];
    // `schema.get("items", {})` is an object when absent, so the keyword applies only
    // beside a LIST `items`; `len(True)` beside a boolean one is a TypeError that escapes.
    const items = get(schema, 'items');
    if (items === undefined || items.t === 'dict') return [];
    const lenItems = pyLen(items);
    if (value.t === 'dict') {
      const out: PyValidationError[] = [];
      for (let i = lenItems; i < instance.v.length; i += 1) if (add(out, descend(instance.v[i]!, value, i), ctx)) break;
      return out;
    }
    if (!pyTruthy(value) && instance.v.length > lenItems) {
      const [joined, verb] = extrasMsgValues(instance.v.slice(lenItems));
      return [emit(`Additional items are not allowed (${joined} ${verb} unexpected)`)];
    }
    return [];
  },

  /** `dependencies_draft4_draft6_draft7`: a list is `dependentRequired`, anything else a schema. */
  dependencies(value, instance, _schema, emit, descend, ctx) {
    if (instance.t !== 'dict' || value.t !== 'dict') return [];
    const out: PyValidationError[] = [];
    for (const [property, dependency] of value.v) {
      if (!instance.v.has(property)) continue;
      if (dependency.t === 'list') {
        for (const each of dependency.v) {
          const name = (each as { v: string }).v;
          if (!instance.v.has(name)) {
            if (add(out, [emit(`${reprValue(each)} is a dependency of ${reprValue({ t: 'str', v: property })}`)], ctx)) return out;
          }
        }
      } else {
        if (add(out, descend(instance, dependency), ctx)) return out;
      }
    }
    return out;
  },

  /** `maximum_draft3_draft4`: a truthy `exclusiveMaximum` sibling makes the bound exclusive. */
  maximumDraft4(value, instance, schema, emit) {
    if (!isType(instance, 'number')) return [];
    const exclusive = get(schema, 'exclusiveMaximum');
    if (exclusive !== undefined && pyTruthy(exclusive)) {
      if (!numLess(instance, value)) {
        return [emit(`${reprValue(instance)} is greater than or equal to the maximum of ${reprValue(value)}`)];
      }
      return [];
    }
    if (numLess(value, instance)) {
      return [emit(`${reprValue(instance)} is greater than the maximum of ${reprValue(value)}`)];
    }
    return [];
  },

  minimumDraft4(value, instance, schema, emit) {
    if (!isType(instance, 'number')) return [];
    const exclusive = get(schema, 'exclusiveMinimum');
    if (exclusive !== undefined && pyTruthy(exclusive)) {
      if (!numLess(value, instance)) {
        return [emit(`${reprValue(instance)} is less than or equal to the minimum of ${reprValue(value)}`)];
      }
      return [];
    }
    if (numLess(instance, value)) {
      return [emit(`${reprValue(instance)} is less than the minimum of ${reprValue(value)}`)];
    }
    return [];
  },

  /** `contains_draft6_draft7`: no `minContains`, and a different sentence. */
  containsDraft6(value, instance, _schema, emit, _descend, ctx) {
    if (instance.t !== 'list') return [];
    if (instance.v.some((element) => isValid(element, value, ctx))) return [];
    return [emit(`None of ${reprValue(instance)} are valid under the given schema`)];
  },

  unevaluatedItems2019: unevaluatedItemsWith(evaluatedIndexes2019),
  unevaluatedProperties2019: unevaluatedPropertiesWith(evaluatedKeys2019),
};

const pick = (names: string[]): Record<string, Keyword> =>
  Object.fromEntries(names.map((n) => [n, KEYWORDS[n]!]));

/** `Draft4Validator.VALIDATORS` … `Draft202012Validator.VALIDATORS`, name for name. */
const KEYWORDS_BY_DRAFT: Record<Draft, Record<string, Keyword>> = {
  4: {
    ...pick([
      '$ref', 'additionalProperties', 'allOf', 'anyOf', 'enum', 'format', 'maxItems', 'maxLength',
      'maxProperties', 'minItems', 'minLength', 'minProperties', 'multipleOf', 'not', 'oneOf',
      'pattern', 'patternProperties', 'properties', 'required', 'type', 'uniqueItems',
    ]),
    additionalItems: LEGACY['additionalItems']!,
    dependencies: LEGACY['dependencies']!,
    items: LEGACY['itemsDraft4']!,
    maximum: LEGACY['maximumDraft4']!,
    minimum: LEGACY['minimumDraft4']!,
  },
  6: {
    ...pick([
      '$ref', 'additionalProperties', 'allOf', 'anyOf', 'const', 'enum', 'exclusiveMaximum',
      'exclusiveMinimum', 'format', 'maxItems', 'maxLength', 'maxProperties', 'maximum', 'minItems',
      'minLength', 'minProperties', 'minimum', 'multipleOf', 'not', 'oneOf', 'pattern',
      'patternProperties', 'properties', 'propertyNames', 'required', 'type', 'uniqueItems',
    ]),
    additionalItems: LEGACY['additionalItems']!,
    contains: LEGACY['containsDraft6']!,
    dependencies: LEGACY['dependencies']!,
    items: LEGACY['itemsDraft6']!,
  },
  7: {
    ...pick([
      '$ref', 'additionalProperties', 'allOf', 'anyOf', 'const', 'enum', 'exclusiveMaximum',
      'exclusiveMinimum', 'format', 'if', 'maxItems', 'maxLength', 'maxProperties', 'maximum',
      'minItems', 'minLength', 'minProperties', 'minimum', 'multipleOf', 'not', 'oneOf', 'pattern',
      'patternProperties', 'properties', 'propertyNames', 'required', 'type', 'uniqueItems',
    ]),
    additionalItems: LEGACY['additionalItems']!,
    contains: LEGACY['containsDraft6']!,
    dependencies: LEGACY['dependencies']!,
    items: LEGACY['itemsDraft6']!,
  },
  2019: {
    ...pick([
      '$recursiveRef', '$ref', 'additionalProperties', 'allOf', 'anyOf', 'const', 'contains',
      'dependentRequired', 'dependentSchemas', 'enum', 'exclusiveMaximum', 'exclusiveMinimum',
      'format', 'if', 'maxItems', 'maxLength', 'maxProperties', 'maximum', 'minItems', 'minLength',
      'minProperties', 'minimum', 'multipleOf', 'not', 'oneOf', 'pattern', 'patternProperties',
      'properties', 'propertyNames', 'required', 'type', 'uniqueItems',
    ]),
    additionalItems: LEGACY['additionalItems']!,
    items: LEGACY['itemsDraft6']!,
    unevaluatedItems: LEGACY['unevaluatedItems2019']!,
    unevaluatedProperties: LEGACY['unevaluatedProperties2019']!,
  },
  2020: pick([
    '$dynamicRef', '$ref', 'additionalProperties', 'allOf', 'anyOf', 'const', 'contains',
    'dependentRequired', 'dependentSchemas', 'enum', 'exclusiveMaximum', 'exclusiveMinimum',
    'format', 'if', 'items', 'maxItems', 'maxLength', 'maxProperties', 'maximum', 'minItems',
    'minLength', 'minProperties', 'minimum', 'multipleOf', 'not', 'oneOf', 'pattern',
    'patternProperties', 'prefixItems', 'properties', 'propertyNames', 'required', 'type',
    'unevaluatedItems', 'unevaluatedProperties', 'uniqueItems',
  ]),
};
// Own members only: `toString` is a keyword of no dialect, whatever a plain object inherits.
for (const table of Object.values(KEYWORDS_BY_DRAFT)) Object.setPrototypeOf(table, null);

/** `a < b` over Python numbers, exact for two ints of any size. */
function numLess(a: PyValue, b: PyValue): boolean {
  if (a.t === 'int' && b.t === 'int') return a.v < b.v;
  return asNumber(a) < asNumber(b);
}

// ------------------------------------------------------------------------- the heuristic

const WEAK_MATCHES = new Set(['anyOf', 'oneOf']);
// `STRONG_MATCHES` is `frozenset()` in 4.26 — the third tuple slot is always False. Kept
// visible rather than folded away, so a jsonschema release that fills it is a one-line edit.
const STRONG_MATCHES = new Set<string>();

/** `error._matches_type()`. A `false` schema has no `["type"]`, so it answers False. */
function matchesType(error: PyValidationError): boolean {
  const expected = get(error.schema, 'type');
  if (expected === undefined) return false;
  if (expected.t === 'str') return isType(error.instance, expected.v, error.draft);
  if (expected.t === 'list') {
    return expected.v.some((t) => isType(error.instance, (t as { v: string }).v, error.draft));
  }
  return false;
}

type Relevance = [number, (string | number)[], boolean, boolean, boolean];

/** `jsonschema.exceptions.relevance`, the default key of `by_relevance()`. */
function relevance(error: PyValidationError): Relevance {
  const validator = error.validator;
  return [
    -error.path.length,
    error.path,
    validator === null || !WEAK_MATCHES.has(validator),
    validator !== null && STRONG_MATCHES.has(validator),
    !matchesType(error),
  ];
}

/** Python tuple comparison, with `deque` lexicographic ordering for the path slot. */
function cmpRelevance(a: Relevance, b: Relevance): number {
  if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1;
  const p = cmpPath(a[1], b[1]);
  if (p !== 0) return p;
  for (const i of [2, 3, 4] as const) {
    if (a[i] !== b[i]) return a[i] ? 1 : -1; // False < True
  }
  return 0;
}

function cmpPath(a: (string | number)[], b: (string | number)[]): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 1) {
    const x = a[i]!;
    const y = b[i]!;
    if (typeof x === 'number' && typeof y === 'number') {
      if (x !== y) return x < y ? -1 : 1;
      continue;
    }
    if (typeof x === 'string' && typeof y === 'string') {
      const c = cmpCodepoint(x, y);
      if (c !== 0) return c;
      continue;
    }
    // Python raises TypeError comparing str with int. It cannot happen for errors from one
    // instance — at each position the container is fixed by the shared prefix — and if it
    // ever does, refusing beats inventing an order.
    throw new PyJsonSchemaUnsupported(`cannot order path components ${String(x)} and ${String(y)}`);
  }
  return a.length === b.length ? 0 : a.length < b.length ? -1 : 1;
}

/**
 * `jsonschema.exceptions.best_match`.
 *
 * THE CHOICE IS THE PRODUCT, not just the formatting. One invalid document usually produces
 * several errors and Python raises exactly one of them, so a port that reports the first
 * error it finds emits a correct-looking sentence about the wrong field. Two rules do the
 * work: `max` prefers the SHALLOWEST error (`-len(path)`) and returns the FIRST maximum on a
 * tie; and once a winner is found, the loop descends into its `context` — the sub-errors an
 * `anyOf`/`oneOf` carries — unless the two most relevant children tie, in which case the
 * parent stands.
 */
export function bestMatch(errors: PyValidationError[]): PyValidationError | null {
  if (errors.length === 0) return null;
  let best = errors[0]!;
  let bestKey = relevance(best);
  for (let i = 1; i < errors.length; i += 1) {
    const key = relevance(errors[i]!);
    if (cmpRelevance(key, bestKey) > 0) {
      best = errors[i]!;
      bestKey = key;
    }
  }
  while (best.context.length > 0) {
    // `heapq.nsmallest(2, ..., key)` is documented as `sorted(iterable, key=key)[:2]`, and
    // its decoration by index makes it stable, so ties keep the earlier child.
    const ordered = best.context
      .map((e, i) => ({ e, i, k: relevance(e) }))
      .sort((x, y) => cmpRelevance(x.k, y.k) || x.i - y.i);
    const smallest = ordered.slice(0, 2);
    if (smallest.length === 2 && cmpRelevance(smallest[0]!.k, smallest[1]!.k) === 0) return best;
    best = smallest[0]!.e;
  }
  return best;
}

// ------------------------------------------------------- the engine, as `schemacheck.ts` sees it

/**
 * `[[adapter]]` `pyRePatternError` (#316 G11, J103-D6): the message `re` refuses `pattern` with
 * (`re.error.msg`, no position), or `null` when it compiles. `schemacheck.checkSchema` turns it into
 * `patternNotRegexSentence`. The Python half is `re.compile` (`bantamkit/contract.py`).
 */
export function pyRePatternError(pattern: string): string | null {
  try {
    translatePyPattern(pattern);
  } catch (e) {
    if (e instanceof PyReError) return e.message;
    throw e;
  }
  return null;
}

/**
 * `[[adapter]]` `pyRePatternUnsupported` (J103-D6): `re` parses `pattern` and it uses a construct
 * outside the dialect both runtimes share (`unsupportedPatternSentence`); a pattern `re` refuses
 * is not this function's (false). The Python half is `contract._pattern_unsupported`.
 */
export function pyRePatternUnsupported(pattern: string): boolean {
  try {
    return translatePyPattern(pattern).source === null;
  } catch {
    return false;
  }
}

/** The error `best_match` chooses, as `schema_error` reads it: where, what, and the value. */
export interface SchemaFailure {
  path: (string | number)[];
  message: string;
  instance: PyValue;
}

/** V8's stack overflow (`RangeError: Maximum call stack size exceeded`), and nothing else. */
const isStackOverflow = (e: unknown): boolean =>
  e instanceof RangeError && e.message === 'Maximum call stack size exceeded';

/**
 * `[[adapter]]` `schemaFailure` (J103-D6): the ENGINE, run on a schema `schemacheck.prepareSchema`
 * has already checked, under `draft`: `best_match(cls(schema).iter_errors(instance))` with the
 * document's pattern clock, or `null`. A pattern past the budget, a pointer to nowhere or an
 * unknown anchor is a `PyJsonSchemaRefusal` (answered). The Python half is `jsonschema`
 * (`bantamkit/contract.py`, `_schema_failure`).
 */
export function schemaFailure(instance: PyValue, schema: PyValue, draft: Draft): SchemaFailure | null {
  const outer = patternClock;
  patternClock = { spentMs: 0 };
  try {
    const error = bestMatch(iterErrors(instance, schema, context(schema, draft, draft, newRun())));
    if (error === null) return null;
    return { path: absolutePath(error), message: error.message, instance: error.instance };
  } catch (e) {
    // J103-DX (F4 (iv)): a `$ref` cycle (or a schema past the stack) is answered, as `jsonschema`'s
    // `RecursionError` is on Python (`contract.py`, `_schema_failure`); any other `RangeError` escapes.
    if (isStackOverflow(e)) throw new PyJsonSchemaRefusal(refCycleSentence());
    throw e;
  } finally {
    patternClock = outer;
  }
}

/**
 * `jsonschema.validate(instance, schema)` reduced to what `contract.schema_error` needs:
 * the single error `best_match` chooses, or `null`.
 *
 * In the reference's order: `schemacheck.prepareSchema` (the dialect, the one-resource and
 * pattern pre-scans, the schema check), then the instance. A `PyJsonSchemaRefusal` out of here is
 * an ANSWER — `contract.schemaError` returns its sentence — and a `PyJsonSchemaUnsupported` is a
 * raise.
 */
export function validate(instance: PyValue, schema: PyValue): PyValidationError | null {
  requirePyValue(instance, 'the instance', false);
  const draft = prepareSchema(schema);
  const outer = patternClock;
  patternClock = { spentMs: 0 };
  try {
    return bestMatch(iterErrors(instance, schema, context(schema, draft, draft, newRun())));
  } finally {
    patternClock = outer;
  }
}

export { iterErrors };
