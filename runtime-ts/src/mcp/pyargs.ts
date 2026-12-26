/**
 * Argument validation, in the reference runtime's own words.
 *
 * WHY THIS IS REPRODUCED RATHER THAN RULED. The text below is not a diagnostic in a log —
 * it is the `content[0].text` of a tool result, which means the MODEL reads it and decides
 * what to do next. `zod`'s wording is entirely different, so a port that let zod speak would
 * ship a server whose recovery behaviour differs from the reference's on every mistyped
 * argument, and that is a product difference, not a cosmetic one.
 *
 * WHY THERE IS NO URL (job65/#185). pydantic ends each error with `For further information
 * visit https://errors.pydantic.dev/<major.minor>/v/<type>`, naming whichever pydantic pip
 * resolved. This port used to reproduce it with `2.13` hard-coded, and the reference printed
 * `2.14` the day PyPI resolved 2.14 — the refusal texts differed by install date. The
 * reference now sets `PYDANTIC_ERRORS_INCLUDE_URL=0` at import (`bantamkit.mcpserver`), so
 * neither runtime prints the line; `tools/conformance/suites/wire.mjs` compares the two.
 *
 * EVERY RULE BELOW WAS MEASURED, not read off pydantic's documentation. The probes are in
 * `scratchpad/job38-n7/probe{4,7,8,9}.py` and each drove the real stdio server:
 *
 *   * errors come in MODEL FIELD order, not in the order the arguments arrived (probe7 id 80
 *     sends `body, name, description, type` and gets `type` before `name`);
 *   * `int` is LAX — `True`, `'2'`, `'  3  '`, `'2_0'`, `'+2'` and `3.0` all validate, while
 *     `'2.5'`, `'1e3'`, `'0x10'` and `''` are `int_parsing` and `2.5` is `int_from_float`;
 *   * an integer, and a string of at most 4,300 digits, has no size limit; a FLOAT outside an i64
 *     is `int_parsing_size`, and `1e999` (an infinity) is `finite_number`;
 *   * `input_value` is truncated on the UTF-8 BYTE length of `repr(value)`: over 50 bytes it
 *     becomes head-25-bytes + `...` + tail-24-bytes, each end floored to a character
 *     boundary. Thirty Thai characters are 34 repr CHARACTERS and are still truncated.
 */
import { nestedDeeperThan, PARSE_JSON_DEPTH } from '../jsondepth.js';
import { parseJsonIntLimited, reprValue, type PyValue } from '../pyjson.js';

/** What a parameter accepts. `optional` is `| None = None` in the signature. */
export interface FieldSpec {
  readonly name: string;
  readonly kind: 'str' | 'int' | 'bool' | 'dict' | 'dictInt' | 'dictStr' | 'listDict' | 'listStr';
  readonly optional: boolean;
  /**
   * `false` for a field declared `x: T = <default>` rather than `T | None = None` (job78's
   * `detail: bool = False`): absent is the default, but an explicit `null` is refused as
   * pydantic refuses it, with `T`'s own type frame. Unset means `| None`.
   */
  readonly nullable?: false;
  /** `Field(le=...)`: an inclusive ceiling, checked AFTER the lax int parse succeeds. */
  readonly le?: bigint;
  /**
   * `Field(ge=...)`: an inclusive floor, checked the same way. On a `dictInt` it binds the
   * VALUES — `dict[str, Annotated[int, Field(ge=0)]]` on the reference — so the frame's
   * location is `usage.<key>`, as the type frame's is.
   */
  readonly ge?: bigint;
}

export interface ArgModel {
  /** The pydantic model name, which is the FUNCTION name plus `Arguments`. */
  readonly model: string;
  readonly fields: readonly FieldSpec[];
}

const req = (name: string, kind: FieldSpec['kind']): FieldSpec => ({ name, kind, optional: false });
const opt = (name: string, kind: FieldSpec['kind'], bound: { le?: bigint; ge?: bigint } = {}): FieldSpec => ({
  name,
  kind,
  optional: true,
  ...bound,
});

/** `name: T = <default>`: optional, but `null` is not the default and is refused (job78). */
const dflt = (name: string, kind: FieldSpec['kind']): FieldSpec => ({ name, kind, optional: true, nullable: false });

/**
 * `assets/tools/bantamkit_read.json` `offset.maximum` — `Number.MAX_SAFE_INTEGER`, the
 * largest integer `JSON.parse` reads back unchanged (F1). The reference binds it as
 * `Annotated[int, Field(le=OFFSET_MAXIMUM)]`, so above it the refusal is pydantic's
 * `less_than_equal` frame and the handler never runs; this side reads the JSON with its
 * own decoder, so `9007199254740993` arrives exact and is refused with the same text.
 *
 * EXPORTED so the number can be TIED to the asset rather than copied a fourth time.
 * `assets/tools/bantamkit_read.json` is the published contract and this is the number the
 * signature enforces; `test/document-cache-and-bounds.test.mjs` reads that file OFF DISK and
 * compares it against this constant, against the schema the server actually serves, and
 * against what the handler refuses — the port of `runtime-py`'s
 * `tests/test_document_manifest_parity.py`. Register entries (c) and (l),
 * `docs/roadmap-toolbox.md` row 8. It stays a test rather than a runtime read for the
 * reference's reason: a module-level asset load would make importing this module fail
 * wherever the asset pack is not on disk, which is a worse failure than a refusal to
 * register a tool.
 */
export const OFFSET_MAXIMUM = 9007199254740991n;

/**
 * `assets/tools/skill_audit.json` `budget.maximum` — the same `Number.MAX_SAFE_INTEGER` as
 * `OFFSET_MAXIMUM`, spelled as its own constant because it is tied to a different asset
 * and would stay where it is if the other ever moved. Bound on the reference as
 * `Annotated[int, Field(le=SKILL_BUDGET_MAXIMUM)]` (#133, job65): until then the manifest
 * advertised a ceiling neither runtime enforced, and `budget: 2**53` was audited as if it
 * were a number a catalogue could be measured against.
 */
export const SKILL_BUDGET_MAXIMUM = 9007199254740991n;

/**
 * One model per handler, mirroring `build_server`'s closures signature for signature.
 *
 * `build_identity`'s model is `build_identity_toolArguments` and not `build_identityArguments`
 * — pydantic names it after the PYTHON FUNCTION, and the function is the closure
 * `build_identity_tool`. The same leak is already in the shipped manifest
 * (`output_schema.title` is `build_identity_toolDictOutput`), so the name is not an accident
 * this port gets to tidy: it is on the wire today, and a client that pinned it would break.
 *
 * MEASURED SURVIVOR, AND IT STAYS. A mutation changing this one string to
 * `build_identityArguments` survives both gates, because `build_identity` has no parameters
 * and a model with no fields can never fail — the name is unreachable from the wire. It is
 * still spelled correctly: the day the tool grows an argument, the sweep's kill comes for
 * free, and a name that was wrong until then would be a defect nobody planted. The leak that
 * IS observable is the manifest's `output_schema.title`, and that one is compared byte for
 * byte by the conformance suite's `advertisement: id 2` case.
 */
export const ARG_MODELS: Readonly<Record<string, ArgModel>> = {
  memory_save: {
    model: 'memory_saveArguments',
    fields: [req('type', 'str'), req('name', 'str'), req('description', 'str'), req('body', 'str'), opt('links', 'listStr'), opt('keywords', 'listStr'), opt('queries', 'listStr'), opt('outcome', 'str'), opt('status', 'str')],
  },
  memory_recall: {
    model: 'memory_recallArguments',
    fields: [opt('query', 'str'), opt('k', 'int'), opt('include_archived', 'bool'), opt('file', 'str'), opt('outcome', 'str')],
  },
  validate_json: { model: 'validate_jsonArguments', fields: [req('output', 'str'), req('schema', 'dict')] },
  build_identity: { model: 'build_identity_toolArguments', fields: [] },
  // `bantamkit_statusArguments`, not `bantamkit_status_toolArguments`: the model name is
  // pydantic's, derived from the reference's CLOSURE name, and the status handler is called
  // `bantamkit_status` there where the identity one is called `build_identity_tool`. It is
  // the title `assets/tools/bantamkit_status.json` already advertises.
  // job78: `detail: bool = False` on the reference — NOT `| None`, so an explicit `null` is
  // `bool_type`, not the default; absent binds `null` and the handler reads it as false.
  bantamkit_status: { model: 'bantamkit_statusArguments', fields: [dflt('detail', 'bool')] },
  // `reserve: int | None = None` on the reference, so it is the same lax `int` as `k`:
  // `'2'`, `True` and `3.0` validate, `'2.5'` is `int_parsing`, `2.5` is `int_from_float`,
  // and an explicit `null` is the default. Nothing here floors it — a negative value
  // reaches `MemoryStore.compact`, whose `max(0, min(reserve, budget // 2))` is the only
  // clamp on either side (6b966e5) — and since #133 (job65) the manifest no longer
  // advertises a `minimum` it does not enforce: the clamp is stated in the description.
  memory_compact: { model: 'memory_compactArguments', fields: [opt('reserve', 'int')] },
  // `bantamkit_read(path: str, part: str | None = None, offset: int | None = None,
  // limit: int | None = None)` on the reference (job43). `path` and `part` are the strict
  // `str` every other string field is — `123` is `string_type`, measured for `memory_save`
  // and the same validator. `offset` and `limit` are the lax `int` that `k` and `reserve`
  // are: `'2'`, `True` and `3.0` validate, `'2.5'` is `int_parsing`, `2.5` is
  // `int_from_float`, and an explicit `null` is the default. The manifest's `minimum` and
  // `maximum` are advisory to the client for `limit` and for `offset`'s floor; the handler
  // clamps `limit` to `[1, 200]` and `offset` to `>= 0` itself, the way `memory_recall`
  // clamps `k`. `offset`'s CEILING is bound in the model, as it is on the reference (F2).
  // DORMANT — `bantamkit_read` left the roster (job50 I5, 2026-09-12). The model stays so the
  // roster line can return with its validation intact; `tools/call` consults `MCP_TOOLS`
  // before this table, so the entry serves nothing today.
  bantamkit_read: {
    model: 'bantamkit_readArguments',
    fields: [req('path', 'str'), opt('part', 'str'), opt('offset', 'int', { le: OFFSET_MAXIMUM }), opt('limit', 'int')],
  },
  // `skill_audit(root: str, enabled: list[str] | None = None, usage: dict[str,
  // Annotated[int, Field(ge=0)]] | None = None, check: str | None = None, budget:
  // Annotated[int, Field(le=SKILL_BUDGET_MAXIMUM)] | None = None)` on the reference (job44;
  // the two bounds since #133, job65). `usage` is the only `dict[str, int]` on the surface
  // and the reason `dictInt` exists: pydantic validates a typed dict's VALUES, so `{'a':
  // 'x'}` is `usage.a` / `int_parsing` and `{'a': -1}` is `usage.a` /
  // `greater_than_equal`, where `handoff_patch`'s `dict[str, Any]` takes anything. `budget`'s
  // ceiling is the manifest's `maximum`, bound the way `bantamkit_read`'s `offset` is;
  // its floor is still the handler's own refusal (`budget must not be negative`), which
  // the manifest's `minimum: 0` describes and this table does not pre-empt. `versions` is
  // the only `dict[str, str]`, and the reason `dictStr` exists beside it: a `str` field is
  // STRICT even in lax mode, so `{'a': 1}` is `versions.a` / `string_type` where the same
  // value under `usage` would validate.
  // `dry_run: bool | None = None` on the reference (job45 row 5). LAX bool, and every arm
  // below was MEASURED against the real stdio server, not read off pydantic's docs
  // (`scratchpad` probe, 33 inputs): `0`/`1` and `0.0`/`1.0` coerce; any OTHER integral
  // number — `2`, `-1`, `2.0` — is `bool_parsing`; a FRACTIONAL float is `bool_type`, a
  // different frame from the integral one and the reason the float arm is split; a string
  // is matched case-insensitively against two closed sets and is NOT stripped first, so
  // `'true'` validates and `' true '` is `bool_parsing`; `''` is `bool_parsing`; a list or a
  // dict is `bool_type`; and an explicit `null` is the default.
  memory_dream: { model: 'memory_dreamArguments', fields: [opt('dry_run', 'bool')] },
  // `repo_map(root: str, focus: list[str] | None = None, budget: int | None = None)` on
  // the reference (job45 row 10). `root` is the strict `str` every other string field is —
  // `123` is `string_type`. `focus` is the same `list[str]` as `skill_audit`'s `enabled`,
  // so a non-list is `list_type` and a list holding a non-string is `focus.0` /
  // `string_type`. `budget` is the lax `int` that `k`, `reserve` and `limit` are: `'2'`,
  // `True` and `3.0` validate, `'2.5'` is `int_parsing`, `2.5` is `int_from_float`, and an
  // explicit `null` is the default. No `le`, because the reference binds none — the
  // manifest's `minimum: 0` is advisory to the client and the handler's own refusal is the
  // negative one, exactly as `skill_audit`'s `budget` works.
  // DORMANT — `repo_map` left the roster (job50 I5, 2026-09-12); kept for the same reason as
  // `bantamkit_read` above, and equally unreachable from the wire.
  repo_map: {
    model: 'repo_mapArguments',
    fields: [req('root', 'str'), opt('focus', 'listStr'), opt('budget', 'int')],
  },
  // `token_ledger(root: str, model: str | None = None, prices: str | None = None)` on the
  // reference (job46, AS-1(c)). All three are the strict `str` every other string field is —
  // `123` is `string_type`, not a coerced `'123'` — and an explicit `null` is the default for
  // the two optional ones. There is no `int` here at all, which is why this entry is the
  // shortest on the surface: the tool's every number is READ off the corpus rather than
  // passed in, so there is no lax-int arm to measure.
  token_ledger: {
    model: 'token_ledgerArguments',
    fields: [req('root', 'str'), opt('model', 'str'), opt('prices', 'str')],
  },
  skill_audit: {
    model: 'skill_auditArguments',
    fields: [
      req('root', 'str'),
      opt('enabled', 'listStr'),
      opt('usage', 'dictInt', { ge: 0n }),
      opt('check', 'str'),
      opt('budget', 'int', { le: SKILL_BUDGET_MAXIMUM }),
      opt('versions', 'dictStr'),
    ],
  },
  // `work_plan(nodes: list[dict[str, Any]])` on the reference (W4). The only
  // `list[dict[...]]` on the surface and the reason `listDict` exists: pydantic validates
  // the list's ITEMS, one error per bad element and in the list's own order, with the
  // INDEX in the location — `nodes.0`, the way `listStr` reports it. `dict[str, Any]` puts
  // no constraint on what is INSIDE a node, so `{}` and `{'id': 5}` both validate here and
  // reach `workplan.plan`, exactly as they do on the reference.
  work_plan: { model: 'work_planArguments', fields: [req('nodes', 'listDict')] },
  // `memory_queries(facts: list[dict[str, Any]] | None = None)` (#207 amendment 3, Q6): the
  // `listDict` `work_plan` uses, optional; omitted or null lists the facts missing queries.
  memory_queries: { model: 'memory_queriesArguments', fields: [opt('facts', 'listDict')] },
  // The six workflow tools (J105): their top-level arguments. What is inside one is checked against
  // the advertised schema in `workflowtools.ts`. The five `shiftwork_*` names have no model: they
  // take any arguments.
  workflow_draft: {
    model: 'workflow_draftArguments',
    fields: [opt('repo', 'str'), opt('job', 'dict'), opt('units', 'listDict'), opt('config', 'dict'), opt('from', 'str'), opt('write', 'bool')],
  },
  workflow_plan: { model: 'workflow_planArguments', fields: [req('state', 'str')] },
  workflow_next: { model: 'workflow_nextArguments', fields: [req('state', 'str'), opt('units', 'listStr'), opt('max', 'int', { ge: 1n })] },
  workflow_complete: {
    model: 'workflow_completeArguments',
    fields: [req('state', 'str'), req('unit', 'str'), opt('run', 'int', { ge: 1n }), req('verdict', 'str'), req('handoff', 'dict'), req('usage', 'dict')],
  },
  workflow_status: { model: 'workflow_statusArguments', fields: [opt('state', 'str'), opt('repo', 'str'), opt('search', 'str')] },
  workflow_change: { model: 'workflow_changeArguments', fields: [req('state', 'str'), req('op', 'str'), opt('args', 'dict')] },
};

/** `type(value).__name__`, for the `input_type=` half of the sentence. */
function pyTypeName(value: PyValue): string {
  switch (value.t) {
    case 'null':
      return 'NoneType';
    case 'bool':
      return 'bool';
    case 'int':
      return 'int';
    case 'float':
      return 'float';
    case 'str':
      return 'str';
    case 'list':
      return 'list';
    case 'dict':
      return 'dict';
  }
}

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8');

/**
 * pydantic-core's `truncate_input_value`: 50 UTF-8 bytes, then `head[..25] + "..." + tail[24..]`
 * with both cuts moved off a multi-byte character rather than splitting one.
 *
 * The floor at each end is what makes 30 Thai characters render as 7 + `...` + 7 instead of
 * 8 + `...` + 8 — measured, probe8 case 104.
 */
function truncateRepr(text: string): string {
  const bytes = encoder.encode(text);
  if (bytes.length <= 50) return text;
  let head = 25;
  while (head > 0 && (bytes[head]! & 0xc0) === 0x80) head -= 1;
  let tail = bytes.length - 24;
  while (tail < bytes.length && (bytes[tail]! & 0xc0) === 0x80) tail += 1;
  return `${decoder.decode(bytes.slice(0, head))}...${decoder.decode(bytes.slice(tail))}`;
}

interface RawError {
  readonly loc: string;
  readonly type: string;
  readonly msg: string;
  readonly input: PyValue;
}

/**
 * The two closed sets pydantic-core matches a string against for a lax `bool`, lowercased.
 *
 * No stripping: `' true '` is `bool_parsing` on the reference, measured over the wire.
 */
const BOOL_TRUE = new Set(['1', 'on', 't', 'true', 'y', 'yes']);
const BOOL_FALSE = new Set(['0', 'off', 'f', 'false', 'n', 'no']);

/** i64: past it a number is no candidate for a lax `bool`, and a float none for an `int`. */
const I64_MAX = 9223372036854775807n;
const I64_MIN = -9223372036854775808n;
/** 2**63 as a double: the first float past an i64. pydantic refuses `-2**63` as a float too. */
const I64_FLOAT_LIMIT = 9223372036854775808;

/** What Rust's `str::trim` strips (Unicode `White_Space`): U+0085, which `trim()` keeps, and not U+FEFF. */
const RUST_SPACE =
  '\t\n\v\f\r \x85\xa0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000';

function rustTrim(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && RUST_SPACE.includes(text.charAt(start))) start += 1;
  while (end > start && RUST_SPACE.includes(text.charAt(end - 1))) end -= 1;
  return text.slice(start, end);
}

/** The most digits pydantic-core reads into an integer (CPython's `sys.int_max_str_digits`). */
const INT_MAX_DIGITS = 4300;

/** The integer `text` spells, plain digits after an optional `-`; else the type of the error. */
function plainInt(text: string): bigint | 'int_parsing' | 'int_parsing_size' {
  const digits = /^-?([0-9]*)/.exec(text)![1]!;
  if (digits.length > 1 && digits.startsWith('0')) return 'int_parsing';
  if (digits.length > INT_MAX_DIGITS) return 'int_parsing_size';
  if (digits === '' || !/^-?[0-9]+$/.test(text)) return 'int_parsing';
  return BigInt(text);
}

/** `text` from its first digit that counts, as pydantic-core's `strip_leading_zeros`; null refuses it. */
function withoutLeadingZeros(text: string): string | null {
  if (/^[1-9-]/.test(text)) return text;
  const zeros = /^0[0_]*/.exec(text);
  if (zeros === null) return null;
  const end = zeros[0].length;
  if (end === text.length) return text.slice(-1);
  if (text[end] === '.') return text.slice(end - 1);
  return /^[1-9-]/.test(text.slice(end)) ? text.slice(end) : null;
}

/**
 * pydantic-core's `str_as_int`: the text as it stands, and only then without `+`, leading zeros, an
 * all-zero fraction and single underscores. Compared with pydantic over every text of up to seven
 * characters of `01_+-. ` (J105-PT39); so `'0__1'` is 1 and `'0-1'` is -1 here too, and
 * `int_parsing_size` is said only of a text that starts with its 4,301 digits.
 */
function intFromText(raw: string): bigint | 'int_parsing' | 'int_parsing_size' {
  let text = rustTrim(raw);
  const read = plainInt(text);
  if (read !== 'int_parsing') return read;
  if (text.startsWith('+')) {
    text = text.slice(1);
    if (text.startsWith('-')) return 'int_parsing';
  }
  const minus = text.startsWith('-') ? '-' : '';
  const digits = withoutLeadingZeros(text.slice(minus.length));
  if (digits === null || (minus !== '' && digits.startsWith('-'))) return 'int_parsing';
  const whole = digits.replace(/\.0+$/, '');
  if (/^_|__|_$/.test(whole)) return 'int_parsing';
  const cleaned = plainInt(minus + whole.replace(/_/g, ''));
  return cleaned === 'int_parsing_size' ? 'int_parsing' : cleaned;
}

/** A dict key in an error's location: in backticks when it holds a dot, a lone surrogate as its 3 bytes. */
function keyLocation(key: string): string {
  const text = key.replace(LONE_SURROGATES, '\ufffd\ufffd\ufffd');
  return text.includes('.') ? `\`${text}\`` : text;
}

/**
 * Validate one field, returning either the coerced value or the error pydantic reports.
 *
 * Lax mode, which is pydantic's default and therefore the reference's: `bool` IS an `int`
 * here, and a string that spells an integer IS one. Only `str` is strict, because pydantic
 * refuses every non-`str` for a `str` field even in lax mode (measured: `123` -> string_type).
 */
function checkField(spec: FieldSpec, value: PyValue): { value: PyValue } | RawError[] {
  if (spec.optional && spec.nullable !== false && value.t === 'null') return { value };
  switch (spec.kind) {
    case 'str':
      if (value.t === 'str') return { value };
      return [{ loc: spec.name, type: 'string_type', msg: 'Input should be a valid string', input: value }];
    case 'dict':
      if (value.t === 'dict') return { value };
      return [{ loc: spec.name, type: 'dict_type', msg: 'Input should be a valid dictionary', input: value }];
    case 'dictStr': {
      // `dict[str, str]`. The same shape as `dictInt` next door, with the STRICT `str`
      // validator on the values: one error per bad entry, in the dict's own order, with the
      // KEY in the location — `versions.a`, never `versions.0`.
      if (value.t !== 'dict') {
        return [{ loc: spec.name, type: 'dict_type', msg: 'Input should be a valid dictionary', input: value }];
      }
      const bad: RawError[] = [];
      for (const [key, item] of value.v) {
        if (item.t !== 'str') {
          bad.push({
            loc: `${spec.name}.${keyLocation(key)}`,
            type: 'string_type',
            msg: 'Input should be a valid string',
            input: item,
          });
        }
      }
      return bad.length > 0 ? bad : { value };
    }
    case 'dictInt': {
      // `dict[str, int]`. pydantic validates the VALUES too, one error per bad entry and in
      // the dict's own order, with the KEY in the location — `usage.a`, never `usage.0`. The
      // coerced value is what the handler gets, so `{'a': '0'}` reaches `skillaudit` as `0`
      // and is a `never-invoked` finding exactly as `{'a': 0}` is.
      if (value.t !== 'dict') {
        return [{ loc: spec.name, type: 'dict_type', msg: 'Input should be a valid dictionary', input: value }];
      }
      const bad: RawError[] = [];
      const coerced = new Map<string, PyValue>();
      for (const [key, item] of value.v) {
        const checked = checkBoundedInt(spec, `${spec.name}.${keyLocation(key)}`, item);
        if ('value' in checked) coerced.set(key, checked.value);
        else bad.push(checked);
      }
      return bad.length > 0 ? bad : { value: { t: 'dict', v: coerced } };
    }
    case 'listDict': {
      // `list[dict[str, Any]]`. The same shape as `listStr` below with the `dict`
      // validator on the items: measured against pydantic 2.13, `{'nodes': 'x'}` is one
      // `list_type` at `nodes` and `{'nodes': [1, {...}, 'z']}` is TWO `dict_type` errors,
      // `nodes.0` and `nodes.2` — every bad item, not the first.
      if (value.t !== 'list') {
        return [{ loc: spec.name, type: 'list_type', msg: 'Input should be a valid list', input: value }];
      }
      const bad: RawError[] = [];
      for (let i = 0; i < value.v.length; i += 1) {
        const item = value.v[i]!;
        if (item.t !== 'dict') {
          bad.push({
            loc: `${spec.name}.${i}`,
            type: 'dict_type',
            msg: 'Input should be a valid dictionary',
            input: item,
          });
        }
      }
      return bad.length > 0 ? bad : { value };
    }
    case 'listStr': {
      if (value.t !== 'list') {
        return [{ loc: spec.name, type: 'list_type', msg: 'Input should be a valid list', input: value }];
      }
      // EVERY bad item, not the first: pydantic validates the whole list and reports one
      // error per element, so `links: [1, 'ok', None]` is TWO errors, `links.0` and `links.2`.
      const bad: RawError[] = [];
      for (let i = 0; i < value.v.length; i += 1) {
        const item = value.v[i]!;
        if (item.t !== 'str') {
          bad.push({ loc: `${spec.name}.${i}`, type: 'string_type', msg: 'Input should be a valid string', input: item });
        }
      }
      return bad.length > 0 ? bad : { value };
    }
    case 'bool': {
      const parsing = (): RawError[] => [
        {
          loc: spec.name,
          type: 'bool_parsing',
          msg: 'Input should be a valid boolean, unable to interpret input',
          input: value,
        },
      ];
      const wrongType = (): RawError[] => [
        { loc: spec.name, type: 'bool_type', msg: 'Input should be a valid boolean', input: value },
      ];
      if (value.t === 'bool') return { value };
      if (value.t === 'int') {
        if (value.v === 0n || value.v === 1n) return { value: { t: 'bool', v: value.v === 1n } };
        return value.v > I64_MAX || value.v < I64_MIN ? wrongType() : parsing();
      }
      if (value.t === 'float') {
        // A FRACTIONAL float is `bool_type` and an out-of-range integral one is
        // `bool_parsing`. Measured, and not a distinction anyone would guess: `0.5` and
        // `2.0` are both floats and they refuse under different frames.
        // So is one outside an i64.
        if (!Number.isInteger(value.v) || Math.abs(value.v) >= I64_FLOAT_LIMIT) return wrongType();
        if (value.v === 0 || value.v === 1) return { value: { t: 'bool', v: value.v === 1 } };
        return parsing();
      }
      if (value.t === 'str') {
        const key = value.v.toLowerCase();
        if (BOOL_TRUE.has(key)) return { value: { t: 'bool', v: true } };
        if (BOOL_FALSE.has(key)) return { value: { t: 'bool', v: false } };
        return parsing();
      }
      return wrongType();
    }
    case 'int': {
      const checked = checkBoundedInt(spec, spec.name, value);
      return 'value' in checked ? checked : [checked];
    }
  }
}

/**
 * The lax int parse, then the field's `ge`/`le` bounds on what it parsed.
 *
 * A constraint frame names the ORIGINAL input, as every pydantic constraint error does:
 * `usage: {'a': '-1'}` is `greater_than_equal` with `input_value='-1', input_type=str`, the
 * string the client sent and not the `-1` it parsed to. Measured against pydantic 2.13 on
 * `dict[str, Annotated[int, Field(ge=0)]]` and `Annotated[int, Field(le=2**53-1)]`,
 * 2026-10-15 (job65 J65-13 note, §3), and compared over stdio by `suites/wire.mjs`.
 */
function checkBoundedInt(spec: FieldSpec, loc: string, value: PyValue): { value: PyValue } | RawError {
  const checked = checkInt(loc, value);
  if (!('value' in checked) || checked.value.t !== 'int') return checked;
  if (spec.ge !== undefined && checked.value.v < spec.ge) {
    return {
      loc,
      type: 'greater_than_equal',
      msg: `Input should be greater than or equal to ${spec.ge}`,
      input: value,
    };
  }
  if (spec.le !== undefined && checked.value.v > spec.le) {
    return { loc, type: 'less_than_equal', msg: `Input should be less than or equal to ${spec.le}`, input: value };
  }
  return checked;
}

const INT_TOO_LONG = 'Unable to parse input string as an integer, exceeded maximum size';

function checkInt(loc: string, value: PyValue): { value: PyValue } | RawError {
  if (value.t === 'int') return { value };
  if (value.t === 'bool') return { value: { t: 'int', v: value.v ? 1n : 0n } };
  if (value.t === 'float') {
    if (!Number.isFinite(value.v)) {
      return { loc, type: 'finite_number', msg: 'Input should be a finite number', input: value };
    }
    if (!Number.isInteger(value.v)) {
      return {
        loc,
        type: 'int_from_float',
        msg: 'Input should be a valid integer, got a number with a fractional part',
        input: value,
      };
    }
    if (Math.abs(value.v) >= I64_FLOAT_LIMIT) return { loc, type: 'int_parsing_size', msg: INT_TOO_LONG, input: value };
    return { value: { t: 'int', v: BigInt(value.v) } };
  }
  if (value.t === 'str') {
    const parsed = intFromText(value.v);
    if (parsed === 'int_parsing_size') return { loc, type: parsed, msg: INT_TOO_LONG, input: value };
    if (parsed === 'int_parsing') {
      return {
        loc,
        type: parsed,
        msg: 'Input should be a valid integer, unable to parse string as an integer',
        input: value,
      };
    }
    return { value: { t: 'int', v: parsed } };
  }
  return { loc, type: 'int_type', msg: 'Input should be a valid integer', input: value };
}

/**
 * `FuncMetadata.pre_parse_json` — the SDK step that runs BEFORE `model_validate`.
 *
 * WHY THIS EXISTS AT ALL. The reference does not validate the arguments a client sent; it
 * validates the arguments the SDK handed pydantic, and the SDK unwraps a JSON-encoded string
 * first, because "Claude Desktop is prone to this — in fact it seems incapable of NOT doing
 * it" (the SDK's own words). Until this function the port skipped that step entirely, so the
 * two runtimes read the same `tools/call` differently on every non-`str` argument. Measured
 * over the real stdio servers on both sides, 2026-09-21, sixteen shapes disagreed, including
 * the register's own item: `validate_json(output='{"a": 1}', schema='{"type": "object"}')`
 * answered `{"valid": true}` on Python and `dict_type` on Node. The reference is the
 * reference, so the port gains the step rather than the reference losing it.
 *
 * THE RULE IS THE SDK'S, NOT A PARAPHRASE. A key is unwrapped when all of this holds:
 *
 *   * the key names a field of the model — an unknown key is not in `key_to_field_info` and
 *     is left alone (since #133 it never gets this far: `unknownArgument` refuses it first);
 *   * the value is a string;
 *   * the field's annotation `is not str`. That is an IDENTITY test on the annotation
 *     object, so `str | None` is NOT `str` and DOES get unwrapped: `skill_audit(check=
 *     'null')` reaches the handler as `None` on the reference. Here that is exactly
 *     "required `str`" — every other kind, and every OPTIONAL `str`, qualifies;
 *   * `json.loads` succeeds. It can fail two ways and both keep the string: a decode error,
 *     and an integer of more than 4,300 digits, which CPython refuses (`parseJsonIntLimited`);
 *   * the result is not a `str`, `int` or `float`. `isinstance(True, int)` is true in
 *     Python, so a `bool` is skipped by that same line — `dry_run='true'` stays the string
 *     `'true'` and pydantic's lax bool parse is what reads it. What is left, and what this
 *     therefore replaces, is exactly a list, a dict, or `null`.
 *
 * It is NOT applied per tool. The reference's one opt-out, `_NO_JSON_UNWRAP`, is dormant —
 * `bantamkit_read` left the roster in job50 — so every served tool unwraps today, and a
 * roster line coming back is the moment to give this function the same set.
 */
export function preParseJson(model: ArgModel, args: PyValue): PyValue {
  if (args.t !== 'dict') return args;
  const byName = new Map(model.fields.map((field) => [field.name, field]));
  let unwrapped: Map<string, PyValue> | null = null;
  for (const [key, value] of args.v) {
    const spec = byName.get(key);
    if (spec === undefined || value.t !== 'str') continue;
    if (spec.kind === 'str' && !spec.optional) continue;
    // #316 J103-AY (J103-AR M6): a string nested past `PARSE_JSON_DEPTH` stays the string, as a
    // string that is not JSON does, on both runtimes (the SDK's `pre_parse_json`).
    // Before, Node kept it past its stack (~1,600) and Python unwrapped it to CPython's limit.
    if (nestedDeeperThan(value.v, PARSE_JSON_DEPTH)) continue;
    let parsed: PyValue;
    try {
      parsed = parseJsonIntLimited(value.v);
    } catch {
      continue;
    }
    if (parsed.t === 'str' || parsed.t === 'int' || parsed.t === 'float' || parsed.t === 'bool') continue;
    if (unwrapped === null) unwrapped = new Map(args.v);
    unwrapped.set(key, parsed);
  }
  return unwrapped === null ? args : { t: 'dict', v: unwrapped };
}

/**
 * The pydantic `ValidationError` text, WITHOUT the `Error executing tool <name>: ` prefix.
 *
 * Every failure a tool can have gets that prefix — not just an argument one — so it belongs at the
 * one place that catches them all.
 */
export class PyValidationFailure extends Error {
  constructor(readonly detail: string) {
    super(detail);
    this.name = 'PyValidationFailure';
  }
}

/**
 * A LONE SURROGATE IN ANY STRING ARGUMENT IS REFUSED BY NAME (job65/#160), before any other
 * check. JSON can spell `\ud800` on its own; no UTF-8 file or frame can carry it. This port
 * used to accept it and write U+FFFD ("saved", data silently altered); the reference never
 * answered at all, because the SDK's frame parser rejects the escape and drops the request.
 * Both now answer `Error executing tool <name>: argument '<path>' holds a lone surrogate
 * (U+XXXX), which is not text; nothing was done` — the reference from its stdio reader
 * (`bantamkit.mcpstdio`), this port from here. `<path>` is the top-level argument, then
 * `[i]` for a list item and `.key` for a dict member; the first in document order wins.
 * Keys are not inspected, and an unknown key's VALUE is walked too: this check runs before
 * the unknown-key refusal (#133) on both sides.
 */
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
const LONE_SURROGATES = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

export function loneSurrogateArgument(args: PyValue): string | null {
  // A path is a text per value, so it is built only when there is something to name.
  const holds = (value: PyValue): boolean => {
    const tag = value.t;
    if (tag === 'str') return LONE_SURROGATE.test(value.v);
    if (tag === 'list') {
      for (const item of value.v) {
        if (holds(item)) return true;
      }
    } else if (tag === 'dict') {
      for (const [, item] of value.v) {
        if (holds(item)) return true;
      }
    }
    return false;
  };
  const walk = (value: PyValue, where: string): string | null => {
    if (value.t === 'str') {
      const found = LONE_SURROGATE.exec(value.v);
      if (found === null) return null;
      const unit = found[0].charCodeAt(0).toString(16).toUpperCase().padStart(4, '0');
      return `argument '${where}' holds a lone surrogate (U+${unit}), which is not text; nothing was done`;
    }
    if (value.t === 'list') {
      for (let i = 0; i < value.v.length; i += 1) {
        const hit = walk(value.v[i]!, `${where}[${i}]`);
        if (hit !== null) return hit;
      }
    }
    if (value.t === 'dict') {
      for (const [key, item] of value.v) {
        const hit = walk(item, `${where}.${key}`);
        if (hit !== null) return hit;
      }
    }
    return null;
  };
  if (args.t !== 'dict' || !holds(args)) return null;
  for (const [key, item] of args.v) {
    const hit = walk(item, key);
    if (hit !== null) return hit;
  }
  return null;
}

/**
 * The refusal for the first top-level key `model` does not name, or `null` (#133).
 *
 * The sentence is shared with the reference byte for byte; `known` is the model's field
 * order, which is the asset's `parameters.properties` order (`test/pyargs-unknown.test.mjs`
 * ties the two). Only a dict is inspected: a non-object `arguments` never reaches here.
 */
export function unknownArgument(model: ArgModel, args: PyValue): string | null {
  if (args.t !== 'dict') return null;
  const names = model.fields.map((field) => field.name);
  for (const key of args.v.keys()) {
    if (!names.includes(key)) {
      return `unknown argument '${key}'; known: ${names.length === 0 ? '(none)' : names.join(', ')}`;
    }
  }
  return null;
}

/**
 * `model.model_validate(arguments)` for one tool, or the exact `ValidationError` text.
 *
 * AN UNKNOWN TOP-LEVEL KEY IS REFUSED BY NAME (#133, user ruling 2026-10-15), after the
 * lone-surrogate check and before anything else: `unknown argument '<key>'; known: <the
 * model's fields, in schema order, comma-separated>` (`known: (none)` for a tool that takes
 * no argument), the first unknown key in the order the arguments arrived. Until 0.36.0 both
 * runtimes IGNORED such a key, pydantic's default, so `unitId` for `unit_id` ran the call as
 * if the argument had never been sent. Python runs this function, compiled, and every served asset now
 * advertises `additionalProperties: false` at the top level. The absent-key case
 * and the explicit-`null` case are different: `{}` is `missing`, `{"handoff_patch": null}` is
 * `dict_type`, and only an OPTIONAL field treats `null` as its default.
 *
 * `preParseJson` runs FIRST, and what it returns is what every error below reports. That
 * ordering is the SDK's: `model_validate` never sees the arguments a client sent, only the
 * unwrapped ones, so a `missing` error on `memory_recall(k='[1]')` carries `{'k': [1]}` as
 * its `input_value` and not the string the wire held.
 */
export function validateArguments(model: ArgModel, args: PyValue): Map<string, PyValue> {
  const lone = loneSurrogateArgument(args);
  if (lone !== null) throw new Error(lone);
  const unknown = unknownArgument(model, args);
  if (unknown !== null) throw new Error(unknown);
  const unwrapped = preParseJson(model, args);
  const supplied = unwrapped.t === 'dict' ? unwrapped.v : new Map<string, PyValue>();
  const errors: RawError[] = [];
  const bound = new Map<string, PyValue>();
  for (const spec of model.fields) {
    if (!supplied.has(spec.name)) {
      if (spec.optional) {
        bound.set(spec.name, { t: 'null' });
        continue;
      }
      errors.push({ loc: spec.name, type: 'missing', msg: 'Field required', input: unwrapped });
      continue;
    }
    const checked = checkField(spec, supplied.get(spec.name)!);
    if (Array.isArray(checked)) errors.push(...checked);
    else bound.set(spec.name, checked.value);
  }
  if (errors.length === 0) return bound;

  const count = errors.length;
  const head = `${count} validation error${count === 1 ? '' : 's'} for ${model.model}`;
  const body = errors
    .map(
      (e) =>
        `${e.loc}\n  ${e.msg} [type=${e.type}, input_value=${truncateRepr(reprValue(e.input))}, ` +
        `input_type=${pyTypeName(e.input)}]`,
    )
    .join('\n');
  throw new PyValidationFailure(`${head}\n${body}`);
}
