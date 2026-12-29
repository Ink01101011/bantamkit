/**
 * The caller-schema half of `schema_error`, written once (#316 G11, J103-D6): the dialect a schema
 * names, the one-resource and pattern pre-scans, the schema check and every sentence they answer.
 * Compiled to Python (`_generated/schemacheck.py`); `pyjsonschema.ts` (the Node engine, NOT
 * compiled) and `contract.ts` (compiled) import it.
 *
 * WHAT STAYS PER RUNTIME, AND WHY (FORCED). The JSON Schema ENGINE that walks an instance is a
 * library on Python (`jsonschema`) and its port on Node (`pyjsonschema.ts`), and Python's regular
 * expressions are `re` there and a translation into a `v`-mode `RegExp` here. So three things this
 * module needs are `[[adapter]]` rows whose halves are those engines (`pyjsonschema.ts` holds the
 * Node half, `bantamkit/contract.py` the Python half): `pyRePatternError` (the message `re` refuses
 * a pattern with, or null), `pyRePatternUnsupported` (a pattern `re` parses that uses a construct
 * outside the dialect both runtimes share) and `schemaFailure` (the error `best_match` chooses, see
 * `contract.ts`). How each runtime bounds a pattern's search (a child interpreter on Python, a `vm`
 * timeout on Node) is also its own; the sentence it answers is this module's.
 *
 * NOT FORCED, SO HERE: the dialect table and `urlsplit(uri).geturl()`; the eager one-resource and
 * pattern pre-scans (`contract._unsupported_schema` until J103-D6); `checkSchema`, the keyword SHAPE
 * table applied recursively and gated per dialect (`pyjsonschema.ts` until J103-D6; Python ran
 * `jsonschema`'s `check_schema` and quoted the metaschema, F18); every sentence.
 */
import { reprValue, type PyValue } from './pyjson.js';
import {
  PyJsonSchemaRefusal,
  PyJsonSchemaUnsupported,
  pyRePatternError,
  pyRePatternUnsupported,
  refTargets,
} from './pyjsonschema.js';

// ------------------------------------------------------------------------ the dialect

/** The drafts this port validates. Draft 3 is looked up so it can be refused by name. */
export type Draft = 4 | 6 | 7 | 2019 | 2020;

const DRAFT_BY_URI: ReadonlyMap<string, Draft | 3> = new Map<string, Draft | 3>([
  ['http://json-schema.org/draft-03/schema', 3],
  ['http://json-schema.org/draft-04/schema', 4],
  ['http://json-schema.org/draft-06/schema', 6],
  ['http://json-schema.org/draft-07/schema', 7],
  ['https://json-schema.org/draft/2019-09/schema', 2019],
  ['https://json-schema.org/draft/2020-12/schema', 2020],
]);

/** `urllib.parse.uses_netloc`, which decides whether `urlunsplit` re-inserts `//`. */
const USES_NETLOC = new Set([
  '', 'ftp', 'http', 'gopher', 'nntp', 'telnet', 'imap', 'wais', 'file', 'mms', 'https', 'shttp',
  'snews', 'prospero', 'rtsp', 'rtsps', 'rtspu', 'rsync', 'svn', 'svn+ssh', 'sftp', 'nfs', 'git',
  'git+ssh', 'ws', 'wss', 'itms-services',
]);

/** The first index in `text` from `from` of `/`, `?` or `#`, else -1. */
function netlocEnd(text: string, from: number): number {
  for (let i = from; i < text.length; i += 1) {
    const c = text[i];
    if (c === '/' || c === '?' || c === '#') return i;
  }
  return -1;
}

/**
 * `urllib.parse.urlsplit(uri).geturl()` — `_utils.URIDict.normalize`, the function every
 * `$schema` goes through before `_META_SCHEMAS` is consulted. 3.12 strips leading C0/space,
 * removes every tab/CR/LF, lowercases the scheme, and `urlunsplit` drops an empty query and
 * an empty fragment. Measured in `tools/conformance/suites/validate.mjs` (`dialect/…`).
 */
export function pyUrlNormalize(uri: string): string {
  let url = uri.replace(/^[\u0000- ]+/, '').replace(/[\t\r\n]/g, '');
  let scheme = '';
  const colon = url.indexOf(':');
  if (colon > 0 && /^[A-Za-z][A-Za-z0-9+.-]*$/.test(url.slice(0, colon))) {
    scheme = url.slice(0, colon).toLowerCase();
    url = url.slice(colon + 1);
  }
  let netloc = '';
  if (url.startsWith('//')) {
    const end = netlocEnd(url, 2);
    const stop = end === -1 ? url.length : end;
    netloc = url.slice(2, stop);
    url = url.slice(stop);
  }
  let fragment = '';
  const hash = url.indexOf('#');
  if (hash !== -1) {
    fragment = url.slice(hash + 1);
    url = url.slice(0, hash);
  }
  let query = '';
  const q = url.indexOf('?');
  if (q !== -1) {
    query = url.slice(q + 1);
    url = url.slice(0, q);
  }
  if (netloc !== '' || (scheme !== '' && USES_NETLOC.has(scheme) && !url.startsWith('//'))) {
    if (url !== '' && !url.startsWith('/')) url = `/${url}`;
    url = `//${netloc}${url}`;
  }
  if (scheme !== '') url = `${scheme}:${url}`;
  if (query !== '') url += `?${query}`;
  if (fragment !== '') url += `#${fragment}`;
  return url;
}

/** The sentence both runtimes answer for a (sub)schema whose `$schema` names draft 3. */
export function draft3Sentence(uri: string): string {
  return (
    `the schema's $schema ${JSON.stringify(uri)} names draft 3, which this validator does not ` +
    'support (draft-04, draft-06, draft-07, 2019-09 and 2020-12 are)'
  );
}

/**
 * `validator_for(schema, default=fallback)`: the dialect a (sub)schema is validated under.
 * The root falls back to 2020-12 (`_LATEST_VERSION`); a subschema falls back to the
 * enclosing dialect, which is what `Validator.evolve` passes as `default`.
 */
export function dialectOf(schema: PyValue | boolean, fallback: Draft): Draft {
  if (typeof schema === 'boolean' || schema.t !== 'dict') return fallback;
  const v = schema.v.get('$schema');
  if (v === undefined) return fallback;
  // `schema["$schema"] not in _META_SCHEMAS` → `urlsplit(3)` → AttributeError. Both raise.
  if (v.t !== 'str') throw new PyJsonSchemaUnsupported(`$schema must be a string, got ${v.t}`);
  const found = DRAFT_BY_URI.get(pyUrlNormalize(v.v));
  if (found === 3) throw new PyJsonSchemaRefusal(draft3Sentence(v.v));
  return found === undefined ? fallback : found;
}

// ---------------------------------------------------------------------------- py helpers

const asNumber = (v: PyValue): number => (v.t === 'int' ? Number(v.v) : (v as { v: number }).v);

/** `jsonschema._utils.equal`: JSON equality that refuses `True == 1`. */
export function pyEqual(a: PyValue, b: PyValue): boolean {
  if (a.t === 'str' || b.t === 'str') return a.t === 'str' && b.t === 'str' && a.v === b.v;
  if (a.t === 'list' && b.t === 'list') {
    if (a.v.length !== b.v.length) return false;
    for (let i = 0; i < a.v.length; i += 1) if (!pyEqual(a.v[i]!, b.v[i]!)) return false;
    return true;
  }
  if (a.t === 'dict' && b.t === 'dict') {
    if (a.v.size !== b.v.size) return false;
    for (const [k, v] of a.v) {
      const other = b.v.get(k);
      if (other === undefined || !pyEqual(v, other)) return false;
    }
    return true;
  }
  // `unbool`: True and False become unique sentinels, so they equal nothing but themselves.
  if (a.t === 'bool' || b.t === 'bool') return a.t === 'bool' && b.t === 'bool' && a.v === b.v;
  if (a.t === 'null' || b.t === 'null') return a.t === 'null' && b.t === 'null';
  if (a.t === 'int' && b.t === 'int') return a.v === b.v;
  if ((a.t === 'int' || a.t === 'float') && (b.t === 'int' || b.t === 'float')) {
    return asNumber(a) === asNumber(b);
  }
  return false;
}

/**
 * One text for all values that are equal as JSON, so that a list is searched for twins once and not
 * pair by pair: `1` and `1.0` share it, `1` and `true` do not, the order of an object's keys is nothing.
 */
export function valueKey(value: PyValue): string {
  if (value.t === 'null') return 'null';
  if (value.t === 'str') return JSON.stringify(value.v);
  if (value.t === 'list') return `[${value.v.map((each) => valueKey(each)).join(',')}]`;
  if (value.t === 'dict') {
    const rows: string[] = [];
    for (const [name, each] of value.v) rows.push(`${JSON.stringify(name)}:${valueKey(each)}`);
    return `{${rows.sort().join(',')}}`;
  }
  if (value.t === 'float' && Number.isInteger(value.v)) return String(BigInt(value.v));
  return String(value.v);
}

// ------------------------------------------------------------------------ the sentences

/**
 * At most `limit` codepoints of `text`, then `…(N more)` (#153). Codepoints, not UTF-16
 * units, because `len()` on the reference counts codepoints.
 */
export function clipText(text: string, limit = 200): string {
  const cps = [...text];
  if (cps.length <= limit) return text;
  return `${cps.slice(0, limit).join('')}…(${cps.length - limit} more)`;
}

/** The sentence both runtimes answer for a pattern outside the shared dialect (#131). */
export function unsupportedPatternSentence(pattern: string): string {
  return (
    `the pattern ${clipText(reprValue({ t: 'str', v: pattern }))} is not supported: this validator ` +
    'refuses inline flags, look-behind, backreferences, atomic groups, possessive quantifiers, ' +
    'conditional groups and \\N{...} escapes'
  );
}

/** The milliseconds a document's patterns may spend, in total, before the validation is refused (#132). */
export const PATTERN_BUDGET_MS = 500;

/** The sentence both runtimes answer when a document's patterns run past the budget (#132). */
export function patternBudgetSentence(pattern: string): string {
  return (
    `the pattern ${clipText(reprValue({ t: 'str', v: pattern }))} did not finish within the ` +
    `${PATTERN_BUDGET_MS} ms this validator allows a document's patterns; rewrite it so it cannot ` +
    'backtrack catastrophically, as (a+)+$ does'
  );
}

/** What a schema check raises for a pattern `re` refuses (`message` is `re.error`'s `msg`). */
export function patternNotRegexSentence(pattern: string, message: string): string {
  return `pattern ${JSON.stringify(pattern)} is not a regular expression: ${message}`;
}

/**
 * What the engine raises, when it reaches it, for a reference keyword that is not a string: draft 4's
 * metaschema has no `$ref`, so the check lets `{"$ref": 3}` through and the lookup refuses it then
 * (J103-DX, review finding F4 (iii): Python raised `AttributeError` out of `referencing`). `kind` is
 * the value's shape (`int`, `float`, `bool`, `null`, `list`, `dict`).
 */
export function refNotStringSentence(keyword: string, kind: string): string {
  return `${keyword} must be a string, got ${kind}`;
}

/**
 * The sentence both runtimes answer when the engine recurses past the host's stack: a `$ref` that
 * leads back to a schema applied to the same instance (`{"$ref": "#"}`), or a schema nested deeper
 * than the host follows (J103-DX, review finding F4 (iv): Python raised `RecursionError`, Node
 * `RangeError`).
 */
export function refCycleSentence(): string {
  return (
    'the schema refers back to itself without moving into the output (a $ref cycle such as ' +
    '{"$ref": "#"}), or nests deeper than this validator follows, so no output can be checked against it'
  );
}

/** The sentence both runtimes answer for a reference that is not a fragment of the one schema. */
export function refOutsideSentence(ref: string): string {
  return (
    `the reference ${JSON.stringify(ref)} cannot be resolved: only references into this ` +
    'schema ("#", "#/..." and "#name") are supported'
  );
}

/** The sentence both runtimes answer for a JSON pointer `#<pointer>` that reaches nothing. */
export function pointerToNowhereSentence(pointer: string): string {
  return `the reference ${JSON.stringify(`#${pointer}`)} points at nothing in this schema`;
}

/** The sentence both runtimes answer for a `#<name>` reference no `$anchor` carries. */
export function noSuchAnchorSentence(name: string): string {
  return `the reference ${JSON.stringify(`#${name}`)} names no anchor in this schema`;
}

// ------------------------------------------------------------------- the one resource

const REF_KEYWORDS = ['$ref', '$dynamicRef', '$recursiveRef'];
/** The keywords that have one place of the schema read more than once against one value. */
const MULTIPLIERS = new Set([...REF_KEYWORDS, 'unevaluatedItems', 'unevaluatedProperties']);

/** The keywords whose value is a schema, in ANY dialect — the walk the pre-scan takes. */
const WALK_SUBSCHEMA = new Set([
  'additionalItems', 'additionalProperties', 'contains', 'else', 'if', 'items', 'not',
  'propertyNames', 'then', 'unevaluatedItems', 'unevaluatedProperties',
]);
/** …whose value is an object whose VALUES are schemas (or, for `dependencies`, string lists). */
const WALK_MAP = new Set(['$defs', 'definitions', 'dependencies', 'dependentSchemas', 'patternProperties', 'properties']);
/** …whose value is an array of schemas. */
const WALK_LIST = new Set(['allOf', 'anyOf', 'oneOf', 'prefixItems']);

/**
 * Every subschema of `schema`, root first, in document order, with its path in the form
 * the refusal sentence prints. Structural, not blind: a PROPERTY named `$ref` is not a
 * reference, and this walk never mistakes it for one.
 */
export function subschemas(schema: PyValue, path = ''): [string, Map<string, PyValue>][] {
  const out: [string, Map<string, PyValue>][] = [];
  collectSubschemas(schema, path, out);
  return out;
}

function collectSubschemas(schema: PyValue, path: string, out: [string, Map<string, PyValue>][]): void {
  if (schema.t !== 'dict') return;
  out.push([path, schema.v]);
  for (const [k, v] of schema.v) {
    const at = path === '' ? k : `${path}/${k}`;
    if (k === 'items' && v.t === 'list') {
      for (let i = 0; i < v.v.length; i += 1) collectSubschemas(v.v[i]!, `${at}/${i}`, out);
    } else if (WALK_SUBSCHEMA.has(k)) {
      collectSubschemas(v, at, out);
    } else if (WALK_MAP.has(k) && v.t === 'dict') {
      for (const [n, x] of v.v) collectSubschemas(x, `${at}/${n}`, out);
    } else if (WALK_LIST.has(k) && v.t === 'list') {
      for (let i = 0; i < v.v.length; i += 1) collectSubschemas(v.v[i]!, `${at}/${i}`, out);
    }
  }
}

/**
 * The eager half of the one-resource rule (#125), run BEFORE `checkSchema`. Three refusals, in
 * document order:
 *
 *   - a subschema whose `$schema` names draft 3;
 *   - a `$ref`/`$dynamicRef` that is not fragment-only (`$recursiveRef`'s value is never
 *     read by the reference, so it is never judged here either);
 *   - a `$id` (`id` under draft 4) below the root while the document holds any reference.
 *
 * Eager rather than on first use, deliberately: the reference resolves a `$ref` only when
 * validation reaches it, but it resolves it against a base URI this port does not model.
 * Both runtimes refusing the same document is the property; refusing a branch the
 * instance never reached is the price, and it is the same trade `pattern` already takes.
 */
function refuseUnsupportedReferences(subs: readonly [string, Map<string, PyValue>][], draft: Draft): void {
  const idKey = draft === 4 ? 'id' : '$id';
  const refs: [string, string][] = [];
  const ids: string[] = [];
  for (const [path, sub] of subs) {
    if (path !== '') {
      const nested = sub.get('$schema');
      if (nested !== undefined && nested.t === 'str' && DRAFT_BY_URI.get(pyUrlNormalize(nested.v)) === 3) {
        throw new PyJsonSchemaRefusal(draft3Sentence(nested.v));
      }
      const id = sub.get(idKey);
      if (id !== undefined && id.t === 'str') ids.push(path);
    }
    for (const k of REF_KEYWORDS) {
      const v = sub.get(k);
      if (v !== undefined && v.t === 'str') refs.push([k, v.v]);
    }
  }
  for (const [k, v] of refs) {
    if (k !== '$recursiveRef' && v !== '' && !v.startsWith('#')) {
      throw new PyJsonSchemaRefusal(refOutsideSentence(v));
    }
  }
  if (refs.length > 0 && ids.length > 0) {
    throw new PyJsonSchemaRefusal(
      `the schema declares "${idKey}" at ${ids[0]}; references are only resolved in a schema ` +
        'with a single resource',
    );
  }
}

/**
 * The eager half of #131, run after the one-resource scan: every `pattern` and every
 * `patternProperties` key, in document order, that `re` parses but the two runtimes do not
 * share is refused with one sentence. A pattern `re` itself refuses is left to `checkSchema`.
 */
function refuseUnsupportedPatterns(subs: readonly [string, Map<string, PyValue>][]): void {
  for (const [, sub] of subs) {
    const candidates: string[] = [];
    const pattern = sub.get('pattern');
    if (pattern !== undefined && pattern.t === 'str') candidates.push(pattern.v);
    const pp = sub.get('patternProperties');
    if (pp !== undefined && pp.t === 'dict') for (const k of pp.v.keys()) candidates.push(k);
    for (const candidate of candidates) {
      if (pyRePatternUnsupported(candidate)) throw new PyJsonSchemaRefusal(unsupportedPatternSentence(candidate));
    }
  }
}

// ------------------------------------------------------------------------ the schema check

/**
 * `cls.check_schema(schema)`, which `jsonschema.validate` runs before it looks at the instance,
 * so an invalid schema is refused before validation and escapes `validate_json` to the caller.
 *
 * NOT the metaschema — the metaschemas are several documents wired together with
 * `$ref`/`$dynamicRef` across resources, which is the second resource neither runtime resolves.
 * It is the keyword SHAPE table the metaschema demands of each value, applied recursively through
 * the keywords whose values hold subschemas, and GATED BY DIALECT — the metaschema of draft 4
 * knows no `if`, so `{"if": 3}` is data there and a refusal from draft 7 on; draft 4 allows no
 * boolean subschema, requires `maximum` beside `exclusiveMaximum: true`, refuses an empty
 * `required`/`enum` and reads `2.0` as a non-integer. Since J103-DX (review finding F4 (ii)) it also
 * covers every annotation and content keyword the metaschemas type (`title`, `description`,
 * `$comment`, `examples`, `readOnly`, `writeOnly`, `deprecated`, `contentMediaType`,
 * `contentEncoding`, `contentSchema`, `$vocabulary`, `$recursiveAnchor`), `prefixItems` being
 * non-empty and `dependentRequired`'s uniqueness, so no schema is refused by `jsonschema`'s metaschema
 * alone (a schema only Python refused, Node validated with). Not covered: a `format` the metaschema
 * asserts through a checker the Python environment may or may not have installed (`uri` and
 * `uri-reference` need `rfc3987`; this one installs none). The refusal BIT was measured
 * against `jsonschema`'s `check_schema` over 50 malformed shapes under 2020-12 and 121 shapes under
 * each of the five dialects (`tools/conformance/suites/validate.mjs`); since J103-D6 (F18) both
 * runtimes also say the same words: `PyJsonSchemaUnsupported` naming the keyword and the shape.
 */
const SIMPLE_TYPES = new Set(['array', 'boolean', 'integer', 'null', 'number', 'object', 'string']);

/** Keywords whose value is itself a schema, and the first dialect that knows them. */
const SUBSCHEMA: ReadonlyMap<string, Draft> = new Map<string, Draft>([
  ['additionalProperties', 4],
  ['contains', 6],
  ['else', 7],
  ['if', 7],
  ['not', 4],
  ['propertyNames', 6],
  ['then', 7],
  ['unevaluatedItems', 2019],
  ['unevaluatedProperties', 2019],
  ['contentSchema', 2019],
]);
/** Keywords whose value is an object whose VALUES are schemas. */
const SUBSCHEMA_MAP: ReadonlyMap<string, Draft> = new Map<string, Draft>([
  ['$defs', 2019],
  ['definitions', 4],
  ['dependentSchemas', 2019],
  ['patternProperties', 4],
  ['properties', 4],
]);
/** Keywords whose value is a non-empty array of schemas. */
const SUBSCHEMA_LIST = new Set(['allOf', 'anyOf', 'oneOf']);
/** Keywords whose value is a non-negative integer, and the first dialect that knows them. */
const COUNT_KEYWORDS: ReadonlyMap<string, Draft> = new Map<string, Draft>([
  ['maxContains', 2019],
  ['maxItems', 4],
  ['maxLength', 4],
  ['maxProperties', 4],
  ['minContains', 2019],
  ['minItems', 4],
  ['minLength', 4],
  ['minProperties', 4],
]);
/** Annotation and content keywords whose value is a string, and the first dialect that types them. */
const STRING_KEYWORDS: ReadonlyMap<string, Draft> = new Map<string, Draft>([
  ['$comment', 7],
  ['contentEncoding', 7],
  ['contentMediaType', 7],
  ['description', 4],
  ['title', 4],
]);
/** Annotation keywords whose value is a boolean, and the first dialect that types them. */
const BOOLEAN_KEYWORDS: ReadonlyMap<string, Draft> = new Map<string, Draft>([
  ['deprecated', 2019],
  ['readOnly', 7],
  ['writeOnly', 2019],
]);
/** `$anchor`'s pattern changed between the two dialects that have it. */
const ANCHOR_2019 = /^[A-Za-z][-A-Za-z0-9.:_]*$/;
const ANCHOR_2020 = /^[A-Za-z_][-A-Za-z0-9._]*$/;
const ANCHOR_2019_SOURCE = '^[A-Za-z][-A-Za-z0-9.:_]*$';
const ANCHOR_2020_SOURCE = '^[A-Za-z_][-A-Za-z0-9._]*$';

const PY_TAGS = new Set(['null', 'bool', 'int', 'float', 'str', 'list', 'dict']);

/**
 * What a module-api caller actually passed, when it is not a `PyValue` (#176): the entry points
 * name the JS type they got and say how to convert it.
 */
function jsKind(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'a JS array';
  if (value instanceof Map) return 'a Map';
  if (typeof value === 'object') return 'a plain JS object';
  if (typeof value === 'undefined') return 'undefined';
  return `a JS ${typeof value}`;
}

/** Refuse anything that is not a tagged `PyValue` (JS booleans pass where `allowBoolean`). */
export function requirePyValue(value: unknown, where: string, allowBoolean: boolean): void {
  if (allowBoolean && typeof value === 'boolean') return;
  if (typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Map)) {
    const tag = (value as { t?: unknown }).t;
    if (typeof tag === 'string' && PY_TAGS.has(tag)) return;
  }
  throw new PyJsonSchemaUnsupported(
    `${where} must be a PyValue — convert a plain JS value with fromJs() — got ${jsKind(value)}`,
  );
}

function refuse(where: string, expected: string, got: PyValue | boolean): never {
  const kind = typeof got === 'boolean' ? 'boolean' : got.t;
  throw new PyJsonSchemaUnsupported(`${where} must be ${expected}, got ${kind}`);
}

/** Draft 4's metaschema says `"type": "object"` for every subschema; draft 6 added the booleans. */
const isSchemaValue = (v: PyValue, draft: Draft): boolean => v.t === 'dict' || (v.t === 'bool' && draft !== 4);

const schemaWord = (draft: Draft): string => (draft === 4 ? 'an object' : 'an object or a boolean');

/** `"format": "regex"`: a pattern `re` refuses is refused here, before the instance. */
function checkPattern(pattern: string): void {
  const message = pyRePatternError(pattern);
  if (message !== null) throw new PyJsonSchemaUnsupported(patternNotRegexSentence(pattern, message));
}

function nonEmpty(value: PyValue, at: string): PyValue[] {
  if (value.t !== 'list') refuse(at, 'an array', value);
  if (value.v.length === 0) throw new PyJsonSchemaUnsupported(`${at} must be a non-empty array`);
  return value.v;
}

function stringList(value: PyValue, at: string, mustHaveItems: boolean): void {
  if (value.t !== 'list') refuse(at, 'an array', value);
  if (mustHaveItems && value.v.length === 0) throw new PyJsonSchemaUnsupported(`${at} must be a non-empty array`);
  const seen = new Set<string>();
  for (let i = 0; i < value.v.length; i += 1) {
    const v = value.v[i]!;
    if (v.t !== 'str') refuse(`${at}/${i}`, 'a string', v);
    if (seen.has(v.v)) {
      throw new PyJsonSchemaUnsupported(`${at} must have unique items, got ${reprValue(v)} twice`);
    }
    seen.add(v.v);
  }
}

function stringValue(value: PyValue, at: string): string {
  if (value.t !== 'str') refuse(at, 'a string', value);
  return value.v;
}

function checkAnchor(value: PyValue, at: string, d: Draft): void {
  const text = stringValue(value, at);
  const ok = d === 2019 ? ANCHOR_2019.test(text) : ANCHOR_2020.test(text);
  if (!ok) {
    const source = d === 2019 ? ANCHOR_2019_SOURCE : ANCHOR_2020_SOURCE;
    throw new PyJsonSchemaUnsupported(`${at} must match ${source}, got ${reprValue(value)}`);
  }
}

function checkSubschema(v: PyValue, at: string, d: Draft, boolOk: boolean): void {
  if (!(boolOk && v.t === 'bool') && !isSchemaValue(v, d)) refuse(at, schemaWord(d), v);
  checkSchema(v, at, d);
}

function checkSchemaList(value: PyValue, at: string, d: Draft): void {
  const items = nonEmpty(value, at);
  for (let i = 0; i < items.length; i += 1) checkSubschema(items[i]!, `${at}/${i}`, d, false);
}

function checkType(value: PyValue, at: string): void {
  const each = (v: PyValue, place: string): string => {
    if (v.t !== 'str') refuse(place, 'a simple type name', v);
    if (!SIMPLE_TYPES.has(v.v)) {
      throw new PyJsonSchemaUnsupported(`${place} must be a simple type name, got ${reprValue(v)}`);
    }
    return v.v;
  };
  if (value.t !== 'list') {
    each(value, at);
    return;
  }
  // `{"type": [...]}` is `"minItems": 1, "uniqueItems": true` in the validation vocabulary.
  if (value.v.length === 0) throw new PyJsonSchemaUnsupported(`${at} must be a non-empty array`);
  const seen = new Set<string>();
  for (let i = 0; i < value.v.length; i += 1) {
    const v = value.v[i]!;
    const name = each(v, `${at}/${i}`);
    if (seen.has(name)) {
      throw new PyJsonSchemaUnsupported(`${at} must have unique items, got ${reprValue(v)} twice`);
    }
    seen.add(name);
  }
}

/** The schema check: see the block above. `draft` defaults to the dialect `$schema` names. */
export function checkSchema(schema: PyValue | boolean, where = 'the schema', draft?: Draft): void {
  if (typeof schema === 'boolean' || schema.t === 'bool') return;
  const d = draft === undefined ? dialectOf(schema, 2020) : draft;
  if (schema.t !== 'dict') refuse(where, 'an object or a boolean', schema);
  const own = schema.v;
  for (const [keyword, value] of own) {
    const at = `${where}: ${keyword}`;
    if (SUBSCHEMA_LIST.has(keyword)) {
      // `allOf`/`anyOf`/`oneOf` carry `"minItems": 1` in every dialect's metaschema.
      checkSchemaList(value, at, d);
    } else if (keyword === 'prefixItems') {
      // `schemaArray`: `"minItems": 1` (J103-DX, F4 (ii): `[]` was refused by the metaschema alone).
      if (d === 2020) checkSchemaList(value, at, d);
    } else if (keyword === 'items') {
      if (value.t === 'list') {
        // A tuple `items` is `schemaArray` (non-empty) through 2019-09 and not a schema at all in 2020-12.
        if (d === 2020) refuse(at, 'an object or a boolean', value);
        checkSchemaList(value, at, d);
      } else checkSubschema(value, at, d, false);
    } else if (keyword === 'additionalItems') {
      // Draft 4 allows no boolean subschema EXCEPT here and on `additionalProperties`, whose
      // metaschema entries are `anyOf: [{type: boolean}, {$ref: "#"}]`.
      if (d !== 2020) checkSubschema(value, at, d, true);
    } else if (keyword === 'additionalProperties') {
      checkSubschema(value, at, d, true);
    } else if (SUBSCHEMA.has(keyword)) {
      if (d >= SUBSCHEMA.get(keyword)!) checkSubschema(value, at, d, false);
    } else if (SUBSCHEMA_MAP.has(keyword)) {
      if (d < SUBSCHEMA_MAP.get(keyword)!) continue;
      if (value.t !== 'dict') refuse(at, 'an object', value);
      // From draft 6 the metaschema says `"propertyNames": {"format": "regex"}` here, so a key
      // `re` cannot compile is refused even when no property ever meets it (job65, #131).
      if (keyword === 'patternProperties' && d >= 6) for (const k of value.v.keys()) checkPattern(k);
      for (const [k, v] of value.v) checkSubschema(v, `${at}/${k}`, d, false);
    } else if (keyword === 'dependencies') {
      // Each value is a schema or a `stringArray` (non-empty under draft 4). Still a SHAPE in
      // the 2019-09 and 2020-12 metaschemas — deprecated there, but `{"dependencies": {"a": 3}}`
      // is refused under every dialect — even though it is no longer a keyword either
      // validator runs. Measured: `check_schema/gated` in `tools/conformance/suites/validate.mjs`.
      if (value.t !== 'dict') refuse(at, 'an object', value);
      for (const [k, v] of value.v) {
        if (v.t === 'list') stringList(v, `${at}/${k}`, d === 4);
        else checkSubschema(v, `${at}/${k}`, d, false);
      }
    } else if (keyword === 'type') {
      checkType(value, at);
    } else if (keyword === 'required') {
      // Draft 4's `stringArray` carries `"minItems": 1`; later drafts default it to `[]`.
      stringList(value, at, d === 4);
    } else if (keyword === 'dependentRequired') {
      if (d < 2019) continue;
      if (value.t !== 'dict') refuse(at, 'an object', value);
      // Each value a `stringArray`: strings, `"uniqueItems": true` (J103-DX, F4 (ii)).
      for (const [k, v] of value.v) stringList(v, `${at}/${k}`, false);
    } else if (keyword === 'enum') {
      if (value.t !== 'list') refuse(at, 'an array', value);
      if (d === 4) {
        // Draft 4: `"minItems": 1, "uniqueItems": true`; draft 6 on, any array.
        if (value.v.length === 0) throw new PyJsonSchemaUnsupported(`${at} must be a non-empty array`);
        const seen = new Set<string>();
        for (const each of value.v) {
          const key = valueKey(each);
          if (seen.has(key)) {
            throw new PyJsonSchemaUnsupported(`${at} must have unique items, got ${reprValue(each)} twice`);
          }
          seen.add(key);
        }
      }
    } else if (keyword === 'uniqueItems') {
      if (value.t !== 'bool') refuse(at, 'a boolean', value);
    } else if (keyword === 'pattern' || keyword === 'format') {
      if (value.t !== 'str') refuse(at, 'a string', value);
      // `"format": "regex"` on `pattern` in the metaschema, and jsonschema's own format checker
      // compiles it, so `{"pattern": "("}` is refused before the instance.
      if (keyword === 'pattern') checkPattern(value.v);
    } else if (keyword === 'multipleOf') {
      if (value.t !== 'int' && value.t !== 'float') refuse(at, 'a number', value);
      if (value.t === 'int' ? value.v <= 0n : value.v <= 0) {
        throw new PyJsonSchemaUnsupported(`${at} must be a number greater than 0, got ${reprValue(value)}`);
      }
    } else if (keyword === 'maximum' || keyword === 'minimum') {
      if (value.t !== 'int' && value.t !== 'float') refuse(at, 'a number', value);
    } else if (keyword === 'exclusiveMaximum' || keyword === 'exclusiveMinimum') {
      if (d === 4) {
        // Draft 4: a boolean modifier, and the metaschema's `dependencies` demand the bound.
        if (value.t !== 'bool') refuse(at, 'a boolean', value);
        const bound = keyword === 'exclusiveMaximum' ? 'maximum' : 'minimum';
        if (!own.has(bound)) {
          throw new PyJsonSchemaUnsupported(`${where}: '${bound}' is a dependency of '${keyword}'`);
        }
      } else if (value.t !== 'int' && value.t !== 'float') refuse(at, 'a number', value);
    } else if (COUNT_KEYWORDS.has(keyword)) {
      if (d < COUNT_KEYWORDS.get(keyword)!) continue;
      // `draft4_type_checker` has no float-with-no-fraction clause: `2.0` is not an integer there.
      const integral = value.t === 'int' || (d !== 4 && value.t === 'float' && Number.isInteger(value.v));
      if (!integral) refuse(at, 'a non-negative integer', value);
      if (value.t === 'int' ? value.v < 0n : asNumber(value) < 0) {
        throw new PyJsonSchemaUnsupported(`${at} must be a non-negative integer, got ${reprValue(value)}`);
      }
    } else if (keyword === '$schema') {
      stringValue(value, at);
    } else if (keyword === '$ref') {
      // Draft 4's metaschema has no `$ref` property; the lookup refuses a non-string lazily.
      if (d !== 4) stringValue(value, at);
    } else if (keyword === '$dynamicRef') {
      if (d === 2020) stringValue(value, at);
    } else if (keyword === '$recursiveRef') {
      if (d >= 2019) stringValue(value, at);
    } else if (keyword === '$id') {
      if (d === 4) continue;
      const id = stringValue(value, at);
      // 2019-09 and 2020-12: `"pattern": "^[^#]*#?$"` — an empty fragment at most.
      if (d >= 2019 && !/^[^#]*#?$/.test(id)) {
        throw new PyJsonSchemaUnsupported(`${at} must match ^[^#]*#?$, got ${reprValue(value)}`);
      }
    } else if (keyword === 'id') {
      if (d === 4) stringValue(value, at);
    } else if (keyword === '$anchor') {
      if (d >= 2019) checkAnchor(value, at, d);
    } else if (keyword === '$dynamicAnchor') {
      if (d === 2020) checkAnchor(value, at, d);
    } else if (STRING_KEYWORDS.has(keyword)) {
      // J103-DX (F4 (ii)): the annotation and content keywords the metaschemas type.
      if (d >= STRING_KEYWORDS.get(keyword)!) stringValue(value, at);
    } else if (BOOLEAN_KEYWORDS.has(keyword)) {
      if (d >= BOOLEAN_KEYWORDS.get(keyword)!) {
        if (value.t !== 'bool') refuse(at, 'a boolean', value);
      }
    } else if (keyword === 'examples') {
      if (d >= 6 && value.t !== 'list') refuse(at, 'an array', value);
    } else if (keyword === '$recursiveAnchor') {
      // A boolean in 2019-09; deprecated in 2020-12, whose metaschema types it as an anchor string.
      if (d === 2019) {
        if (value.t !== 'bool') refuse(at, 'a boolean', value);
      } else if (d === 2020) checkAnchor(value, at, d);
    } else if (keyword === '$vocabulary') {
      if (d < 2019) continue;
      if (value.t !== 'dict') refuse(at, 'an object', value);
      for (const [k, v] of value.v) if (v.t !== 'bool') refuse(`${at}/${k}`, 'a boolean', v);
    }
  }
}

// ------------------------------------------------------------------ what a check may cost

/**
 * The visits one check may take: a visit is one place of the schema read against one place of the
 * output. Counted and not timed, so that both runtimes give one answer: the count is made from the
 * schema and the output alone, before the engine runs, and is never less than what the engine does.
 */
const MAX_VISITS = 250_000;
/** What one visit weighs, in characters of the values that a failing keyword quotes. */
const VISIT = 1000;
/** A schema that never multiplies is not counted while its places times the output's characters stay under this. */
const SMALL = 200_000;
/**
 * The visits allowed when a reference leads back to a place that is being read against the same value. The
 * engine may never come to it, so the schema is not refused for that; if it does, it goes round until its
 * stack ends, and each round does the work again.
 */
const MAX_CIRCLED = 2000;

/** The sentence both runtimes answer for a check past `MAX_VISITS`. */
export function tooManyVisitsSentence(): string {
  return (
    `checking this output against the schema takes more than ${MAX_VISITS} steps, so it was not checked; ` +
    'a schema whose $ref or anyOf branches multiply does that: flatten it, or check a smaller output'
  );
}

/** A value of the output and its weight. */
interface Sized {
  size: number;
  items: Sized[];
  names: Map<string, Sized>;
}

function sized(value: PyValue): Sized {
  const out: Sized = { size: 10, items: [], names: new Map() };
  if (value.t === 'str') out.size += value.v.length;
  else if (value.t === 'int') out.size += value.v > 1_000_000_000n || value.v < -1_000_000_000n ? String(value.v).length : 0;
  else if (value.t === 'list') {
    for (const each of value.v) {
      const item = sized(each);
      out.size += item.size;
      out.items.push(item);
    }
  } else if (value.t === 'dict') {
    for (const [name, each] of value.v) {
      const item = sized(each);
      out.size += item.size + name.length;
      out.names.set(name, item);
    }
  }
  return out;
}

/** A place of the schema: which places are read against the same value, and which against its parts. */
interface Place {
  /** One visit, and what its keywords quote or go through. */
  cost: number;
  /** The places in it, itself included. */
  all: number;
  /** The most that a value costs under it, and any one part of that value, as `settle` last found them. */
  here: number;
  below: number;
  same: Place[];
  refs: string[];
  /** By position, and by name. */
  first: Place[];
  names: Map<string, Place>;
  /** Every item, every property (or its name), every property that `names` lacks. */
  items: Place[];
  values: Place[];
  others: Place[];
  /** It holds `unevaluatedItems` or `unevaluatedProperties`, which reads its branches once more. */
  again: boolean;
}

const IN_PLACE = new Set(['allOf', 'anyOf', 'oneOf', 'not', 'if', 'then', 'else', 'dependencies', 'dependentSchemas']);
const PER_ITEM = new Set(['additionalItems', 'contains', 'items', 'unevaluatedItems']);
const QUOTED = new Set(['const', 'enum', 'not']);
const NAME_LISTS = new Set(['dependencies', 'dependentRequired', 'required']);

/** What a keyword's own value adds to a visit: it is quoted, gone through, or an error for each name. */
function weightOf(keyword: string, value: PyValue): number {
  if (QUOTED.has(keyword)) return sized(value).size * 5;
  if (keyword === 'properties') return value.t === 'dict' ? value.v.size * 10 : 0;
  let names = 0;
  if (NAME_LISTS.has(keyword)) {
    for (const each of value.t === 'dict' ? value.v.values() : [value]) if (each.t === 'list') names += each.v.length;
  }
  return names * (VISIT / 2);
}

function placeOf(schema: PyValue): Place {
  const out: Place = {
    cost: VISIT, all: 1, here: 0, below: 0, same: [], refs: [], first: [], names: new Map(), items: [], values: [], others: [], again: false,
  };
  if (schema.t !== 'dict') return out;
  for (const [keyword, value] of schema.v) {
    out.cost += weightOf(keyword, value);
    if (keyword === 'unevaluatedItems' || keyword === 'unevaluatedProperties') out.again = true;
    if (keyword === '$recursiveRef') out.refs.push('#');
    else if (keyword === '$ref' || keyword === '$dynamicRef') {
      if (value.t === 'str') out.refs.push(value.v);
    } else if (keyword === 'properties') {
      if (value.t !== 'dict') continue;
      for (const [name, each] of value.v) {
        const place = placeOf(each);
        out.all += place.all;
        out.names.set(name, place);
      }
    } else if (IN_PLACE.has(keyword) || WALK_SUBSCHEMA.has(keyword) || keyword === 'prefixItems' || keyword === 'patternProperties') {
      let held = [value];
      if (value.t === 'list') held = value.v;
      else if (value.t === 'dict' && WALK_MAP.has(keyword)) held = [...value.v.values()];
      let into = out.others;
      if (IN_PLACE.has(keyword)) into = out.same;
      else if (keyword === 'prefixItems' || (keyword === 'items' && value.t === 'list')) into = out.first;
      else if (PER_ITEM.has(keyword)) into = out.items;
      else if (keyword === 'patternProperties' || keyword === 'propertyNames') into = out.values;
      // a branch that fails keeps its errors until the whole schema is judged
      const more = keyword === 'anyOf' || keyword === 'oneOf' ? 2 * VISIT : 0;
      for (const each of held) {
        const place = placeOf(each);
        place.cost += more;
        out.all += place.all;
        into.push(place);
      }
    }
  }
  return out;
}

/** What `#/a/b` points at when it is spelled plainly and leads through objects only, else `null`: ask the engine. */
function plainTarget(schema: PyValue, ref: string): PyValue | null {
  if (!ref.startsWith('#/') || ref.includes('%') || ref.includes('~')) return null;
  let at: PyValue | undefined = schema;
  for (const name of ref.slice(2).split('/')) {
    if (at === undefined || at.t !== 'dict') return null;
    at = at.v.get(name);
  }
  return at ?? null;
}

/**
 * Set `here` and `below` of `place` and of what it holds, whatever the output is. A reference counts as what
 * its target was last found to cost, so they hold once a round over all targets changes none.
 */
function settle(place: Place, follow: (ref: string) => Place | null): void {
  let named = 0;
  for (const each of place.names.values()) {
    settle(each, follow);
    named = Math.max(named, each.here, each.below);
  }
  let parts = 0;
  for (const each of [...place.values, ...place.others, ...place.first, ...place.items]) {
    settle(each, follow);
    parts += Math.max(each.here, each.below);
  }
  let here = place.again ? Infinity : place.cost;
  let below = named + parts;
  for (const each of place.same) {
    settle(each, follow);
    here += each.here;
    below += each.below;
  }
  for (const ref of place.refs) {
    const target = follow(ref);
    if (target === null) continue;
    here += target.here;
    below += target.below;
  }
  place.here = here;
  place.below = below;
}

/** One visit still to follow. `again` is the second reading that `unevaluated…` makes. */
interface Visit {
  place: Place;
  value: Sized;
  again: boolean;
  /** The visit of the same value that led here. */
  up: Visit | null;
}

/** Refuse a check that would take more than `MAX_VISITS`: see there. */
function refuseTooManyVisits(schema: PyValue, length: number, instance: () => PyValue, draft: Draft): void {
  let targetOf: ((ref: string) => PyValue | null) | null = null;
  const targets = new Map<string, Place | null>();
  const todo: Visit[] = [];
  let left = MAX_VISITS * VISIT;
  let circles = false;
  const add = (place: Place, value: Sized, up: Visit | null, again: boolean): void => {
    left -= place.cost + value.size;
    if (left < 0) throw new PyJsonSchemaRefusal(tooManyVisitsSentence());
    todo.push({ place, value, again, up });
  };
  const whole = placeOf(schema);
  targets.set('#', whole);
  const follow = (ref: string): Place | null => {
    let target = targets.get(ref);
    if (target === undefined) {
      let found = plainTarget(schema, ref);
      if (found === null) {
        targetOf ??= refTargets(schema, draft);
        found = targetOf(ref);
      }
      target = found === null ? null : placeOf(found);
      targets.set(ref, target);
      // reading the target is work too, and a pointer has many spellings
      if (target !== null) left -= target.all * VISIT;
      if (left < 0) throw new PyJsonSchemaRefusal(tooManyVisitsSentence());
    }
    return target;
  };
  // Most schemas cannot multiply, and then the output need not be gone through. A value takes two characters,
  // so this leaves half of the bound for what nested values quote.
  for (let round = 0; round < 5; round += 1) {
    let settled = true;
    for (const target of [...targets.values()].reverse()) {
      if (target === null) continue;
      const { here, below } = target;
      settle(target, follow);
      if (here !== target.here || below !== target.below) settled = false;
    }
    if (settled) {
      if (Math.max(whole.here, whole.below) * length <= MAX_VISITS * VISIT) return;
      break;
    }
  }
  add(whole, sized(instance()), null, false);
  for (let visit = todo.pop(); visit !== undefined; visit = todo.pop()) {
    const { place, value, again } = visit;
    for (const each of place.same) {
      add(each, value, visit, false);
      if (again) add(each, value, visit, true);
    }
    for (const ref of place.refs) {
      const target = follow(ref);
      let before: Visit | null = visit;
      while (before !== null && (before.place !== target || before.again !== again)) {
        left -= VISIT / 50;
        before = before.up;
      }
      if (before !== null) circles = true;
      else if (target !== null) add(target, value, visit, again);
    }
    if (place.again && !again) add(place, value, visit, true);
    for (const item of value.items) for (const each of place.items) add(each, item, null, false);
    for (const [name, item] of value.names) {
      const own = place.names.get(name);
      if (own !== undefined && !again) add(own, item, null, false);
      if (own === undefined || again) for (const each of place.others) add(each, item, null, false);
      if (!again) for (const each of place.values) add(each, item, null, false);
    }
    if (!again) {
      for (let i = 0; i < place.first.length && i < value.items.length; i += 1) add(place.first[i]!, value.items[i]!, null, false);
    }
  }
  if (circles && left < (MAX_VISITS - MAX_CIRCLED) * VISIT) throw new PyJsonSchemaRefusal(refCycleSentence());
}

/** Whether a check is small whatever the output holds: no place is read twice against one value. */
function isSmall(subs: readonly [string, Map<string, PyValue>][], length: number): boolean {
  let weight = subs.length * VISIT;
  for (const [, sub] of subs) {
    for (const [keyword, value] of sub) {
      if (MULTIPLIERS.has(keyword)) return false;
      weight += weightOf(keyword, value);
    }
  }
  return (weight / VISIT) * length <= SMALL;
}

/**
 * Everything `schema_error` does to a caller schema before it looks at the instance, in the
 * reference's order: the dialect (`validator_for`, which raises on a non-string `$schema`), the
 * one-resource and pattern pre-scans (each a `PyJsonSchemaRefusal`, ANSWERED as its sentence),
 * then the schema check (a `PyJsonSchemaUnsupported`, which escapes). Returns the dialect the
 * engine validates the instance under.
 */
export function prepareSchema(schema: PyValue): Draft {
  return prepared(schema)[0];
}

/** `prepareSchema`, and then the bound on what checking an output of `length` characters may cost. */
export function prepareCheck(schema: PyValue, length: number, instance: () => PyValue): Draft {
  const [draft, subs] = prepared(schema);
  if (!isSmall(subs, length)) refuseTooManyVisits(schema, length, instance, draft);
  return draft;
}

function prepared(schema: PyValue): [Draft, [string, Map<string, PyValue>][]] {
  requirePyValue(schema, 'the schema', false);
  const draft = dialectOf(schema, 2020);
  const subs = subschemas(schema);
  refuseUnsupportedReferences(subs, draft);
  refuseUnsupportedPatterns(subs);
  checkSchema(schema, 'the schema', draft);
  return [draft, subs];
}
