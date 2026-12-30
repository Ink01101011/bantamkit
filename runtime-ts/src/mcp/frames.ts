/**
 * What the server does with one line from a client: pass the message on, answer the line here, or
 * drop it. Text in, a decision out. The two transports (`transport.ts` over `node:stream`,
 * `mcpstdio.py` over asyncio) read the bytes, cut them into lines and carry the decision out.
 *
 * The rule under every refusal: a line the reference's SDK (`mcp`, pydantic) cannot read is
 * answered, never dropped, because a client waits for ever for an answer that does not come.
 */
import { nestedDeeperThan, PARSE_JSON_DEPTH } from '../jsondepth.js';
import { parseJsonHostDepth, parseJsonJs, type PyValue } from '../pyjson.js';
import { pyStrip } from '../pysem.js';

/** JSON-RPC 2.0, section 5.1: the answers to a message no id can be read from. */
export const PARSE_ERROR_FRAME = '{"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error"}}';
export const INVALID_REQUEST_FRAME = '{"jsonrpc":"2.0","id":null,"error":{"code":-32600,"message":"Invalid Request"}}';

/** After the end of stdin: how long a wait may last in which nothing is finished. Both transports read it here. */
export const END_WAIT_MS = 10_000;
/** After the reader of stdout left: how long stdin may be silent before what the client had written counts as read. */
export const LAST_LINES_MS = 250;
/** How often a transport looks whether a wait is over. */
export const POLL_MS = 10;
/**
 * No request is read while the client is owed more than this: a client that reads no answers would
 * fill the memory of the server. So large that one that writes thousands of requests before it reads
 * the first answer, which a small limit would lock up, gets them all.
 */
export const OWED_MAX_BYTES = 64_000_000;
/**
 * What is read ahead meanwhile, and not carried out before the client reads: only so is the end of
 * its input seen. An end that stands behind more than this is not seen until the client reads.
 */
export const AHEAD_MAX_BYTES = 1_000_000;
/** What a request in hand, or an answer that is not written, counts for in that sum; an answer's own length comes on top. */
export const OWED_EACH_BYTES = 2_000;

export type FrameKind = 'request' | 'notification' | 'response' | 'error';

/** A message the SDK is to read. */
export interface PassedFrame {
  readonly act: 'pass';
  readonly kind: FrameKind;
  /** The client's id as the exact JSON text to echo; null when the message carries none. */
  readonly idText: string | null;
  /** The members the SDK's model of this kind has, and no others; numbers as `JSON.parse` reads them. */
  readonly members: Record<string, unknown>;
  /** The reference's model of the method would refuse `params._meta`. */
  readonly metaRefused: boolean;
}

export type FrameDecision = PassedFrame | { readonly act: 'answer'; readonly frame: string } | { readonly act: 'drop' };

const DROP: FrameDecision = { act: 'drop' };
const NOT_JSON: FrameDecision = { act: 'answer', frame: PARSE_ERROR_FRAME };
const NO_MESSAGE: FrameDecision = { act: 'answer', frame: INVALID_REQUEST_FRAME };

/** The containers the reference's JSON parser (jiter) lets a value sit inside. */
const SDK_READER_DEPTH = 200;

/** `serves` says whether the server has a tool of this name. */
export function decideFrame(line: string, serves: (name: string) => boolean): FrameDecision {
  if (pyStrip(line) === '') return DROP;
  const deep = nestedDeeperThan(line, SDK_READER_DEPTH);
  if (deep && nestedDeeperThan(line, PARSE_JSON_DEPTH)) return NOT_JSON;
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return NOT_JSON;
  }
  const whole = longestWhole(line);
  if (whole === 'int') return NOT_JSON;
  if (holdsLoneSurrogate(line)) {
    const refusal = refusalByName(line, parsed, serves);
    return refusal === null ? NO_MESSAGE : { act: 'answer', frame: refusal };
  }
  if (whole === 'float' || (deep && valueTooDeep(line))) return NO_MESSAGE;
  return isObject(parsed) ? messageOf(line, parsed) : NO_MESSAGE;
}

/**
 * The kind the reference's union picks: of the models that take the object, the one that finds the
 * most members, then the first. So an `error` wins over a `method`, and a `method` over a `result`.
 */
function messageOf(line: string, parsed: Record<string, unknown>): FrameDecision {
  if (parsed['jsonrpc'] !== '2.0') return NO_MESSAGE;
  const id = Object.hasOwn(parsed, 'id') ? parsed['id'] : undefined;
  const idText = clientIdText(line, id);
  const error = errorOf(line, parsed['error']);
  if (error !== null && (idText !== null || id === null)) {
    return passed('error', idText, { jsonrpc: '2.0', id, error });
  }
  const method = parsed['method'];
  const params = Object.hasOwn(parsed, 'params') ? parsed['params'] : null;
  if (typeof method === 'string' && (params === null || isObject(params))) {
    const members: Record<string, unknown> = { jsonrpc: '2.0', method };
    if (params !== null) members['params'] = params;
    // An id that is no id (`null`, `1.0`, `true`) is a member the notification has no field for.
    if (idText === null) return passed('notification', null, members);
    members['id'] = id;
    return passed('request', idText, members);
  }
  const result = parsed['result'];
  if (idText !== null && isObject(result)) return passed('response', idText, { jsonrpc: '2.0', id, result });
  return NO_MESSAGE;
}

function passed(kind: FrameKind, idText: string | null, members: Record<string, unknown>): PassedFrame {
  const params = members['params'];
  return { act: 'pass', kind, idText, members, metaRefused: isObject(params) && !referenceTakesMeta(params) };
}

/** `RequestParams.meta`: absent, null, or an open object whose `progressToken`, if any, is a str or a lax int. */
export function referenceTakesMeta(params: Record<string, unknown>): boolean {
  const meta = Object.hasOwn(params, '_meta') ? params['_meta'] : null;
  if (meta === null) return true;
  if (!isObject(meta)) return false;
  if (!Object.hasOwn(meta, 'progressToken')) return true;
  const token = meta['progressToken'];
  return typeof token === 'string' || laxInt(token) !== null;
}

/** `ErrorData`: a lax int `code`, a str `message`, any `data`. */
function errorOf(line: string, value: unknown): Record<string, unknown> | null {
  if (!isObject(value)) return null;
  const held = value['code'];
  // An int of 310 digits and the float `1e400` are both Infinity to `JSON.parse`; the line tells them apart.
  const code = held === Infinity || held === -Infinity ? (codeIsInt(line) ? held : null) : laxInt(held);
  const message = value['message'];
  if (code === null || typeof message !== 'string') return null;
  return Object.hasOwn(value, 'data') ? { code, message, data: value['data'] } : { code, message };
}

function codeIsInt(line: string): boolean {
  return member(member(parseJsonHostDepth(line), 'error'), 'code').t === 'int';
}

/** Rust's `char::is_whitespace`, which pydantic trims: not U+001C-001F, not U+FEFF. */
const EDGE = '[\\t-\\r \\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]*';
const FROM_ONE = '([1-9][0-9]*(?:_[0-9]+)*)';
/**
 * The texts pydantic reads as an int. Without a leading `-`, a run of `0` and `_` that starts with `0`
 * is dropped, and what follows may be negative: `0__1` is 1 and `0-1` is -1. The groups hold the digits,
 * none of them for zero. Linear on any text.
 */
const INT_TEXT = new RegExp(
  `^${EDGE}(?:(-[0-9]+(?:_[0-9]+)*)|\\+?(?:0[0_]*-_?(?:0|${FROM_ONE})|(?:0[0_]*)?${FROM_ONE}|0(?:[0_]*0)?))(?:\\.0+)?${EDGE}$`,
);
/** pydantic reads no int of more digits, leading zeros not counted. */
const INT_DIGITS = 4300;

/** The number of a text pydantic's lax `int` takes, or null; past 1.8e308 it is Infinity. */
function intOfText(text: string): number | null {
  const found = INT_TEXT.exec(text);
  if (found === null) return null;
  const signed = found[1] ?? (found[2] === undefined ? (found[3] ?? '0') : `-${found[2]}`);
  const digits = signed.replace(/_/g, '');
  return digits.replace(/^-0*/, '').length > INT_DIGITS ? null : Number(digits);
}

/** What pydantic's lax `int` makes of a value, or null. It refuses a float past 2^63; `JSON.parse` cannot tell it from an int, which passes. */
function laxInt(value: unknown): number | null {
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'string') return intOfText(value);
  return typeof value === 'number' && Number.isInteger(value) ? value : null;
}

/** The `i` or the `d` of `"id"` as an escape. */
const SPELLED_LETTER = /\\u006[49]/;
const ID_NUMBER = /"id"[ \t\r\n]*:[ \t\r\n]*(-?[0-9]+)(?![0-9.eE])/;

/**
 * The client's id as the text to echo, or null when it is none: an id is a str or an int, and
 * `1.0` is not an int. `JSON.parse` cannot tell `1.0` from `1` and rounds past 2^53, so a number is
 * read again from the line.
 */
function clientIdText(line: string, id: unknown): string | null {
  if (typeof id === 'string') return JSON.stringify(id);
  if (typeof id !== 'number') return null;
  // One `"id"` in the line, and none spelled with an escape, is the message's own.
  if (line.split('"id"').length === 2 && (line.indexOf('\\u') === -1 || !SPELLED_LETTER.test(line))) {
    const found = ID_NUMBER.exec(line);
    return found === null ? null : intText(found[1]!);
  }
  if (parseJsonJs(line).tags.get('id') !== 'int') return null;
  if (Number.isSafeInteger(id)) return intText(String(id));
  const exact = parseJsonHostDepth(line);
  const value = exact.t === 'dict' ? exact.v.get('id') : undefined;
  return value !== undefined && value.t === 'int' ? value.v.toString() : null;
}

/** `-0` is the int 0. */
const intText = (digits: string): string => (digits === '-0' ? '0' : digits);

const LONG_RUN = /(?<![0-9])[0-9]{4301}/;
const STRING = /"[^"\\]*(?:\\[\u0000-\uffff][^"\\]*)*"/g;
const LONG_INT = /(?<![0-9.eE+]|[eE]-)[0-9]{4301,}(?![0-9.eE])/;
const LONG_WHOLE = /(?<![0-9.eE+]|[eE]-)[0-9]{4301}/;

/**
 * Whether valid JSON holds a number with more than 4,300 digits before its point or exponent.
 * CPython reads no such int, so the line is not JSON; a float it reads, and the SDK's parser does not.
 */
function longestWhole(line: string): 'int' | 'float' | null {
  if (!mayHoldLongRun(line) || !LONG_RUN.test(line)) return null;
  const bare = line.replace(STRING, '""');
  if (LONG_INT.test(bare)) return 'int';
  return LONG_WHOLE.test(bare) ? 'float' : null;
}

/** A run of 4,300 digits covers one of these places, so a line with no digit there holds none: 2,400 looks at 10 MB. */
function mayHoldLongRun(line: string): boolean {
  for (let i = 4299; i < line.length; i += 4300) {
    const c = line.charCodeAt(i);
    if (c >= 0x30 && c <= 0x39) return true;
  }
  return false;
}

const SURROGATE_ESCAPE = /\\u[dD][89a-fA-F][0-9a-fA-F]{2}/;
const PAIR_ESCAPE = /\\u[dD][89abAB][0-9a-fA-F]{2}\\u[dD][c-fC-F][0-9a-fA-F]{2}/g;

/** Whether a string of valid JSON holds a lone surrogate. UTF-8 has none, so only an escape spells one. */
function holdsLoneSurrogate(line: string): boolean {
  if (line.indexOf('\\u') === -1 || !SURROGATE_ESCAPE.test(line)) return false;
  // An escaped backslash is taken out first: in `\\ud83d\ude00` only the second half is an escape.
  return SURROGATE_ESCAPE.test(line.replace(/\\\\/g, '--').replace(PAIR_ESCAPE, '-'));
}

/**
 * A `tools/call` of a served tool with a lone surrogate in an argument is answered as the tool's own
 * error, with the client's id: the caller learns which argument it was.
 */
function refusalByName(line: string, parsed: unknown, serves: (name: string) => boolean): string | null {
  if (!isObject(parsed) || parsed['method'] !== 'tools/call' || !isObject(parsed['params'])) return null;
  const name = parsed['params']['name'];
  const idText = clientIdText(line, Object.hasOwn(parsed, 'id') ? parsed['id'] : undefined);
  if (idText === null || typeof name !== 'string' || !serves(name)) return null;
  // Read again: the sentence names the first one in the order of the text, which an object does not keep.
  const params = member(parseJsonHostDepth(line), 'params');
  const sentence = loneSurrogateArgument(member(params, 'arguments'));
  if (sentence === null) return null;
  const text = JSON.stringify(`Error executing tool ${name}: ${sentence}`);
  return `{"jsonrpc":"2.0","id":${idText},"result":{"content":[{"text":${text},"type":"text"}],"isError":true}}`;
}

function member(value: PyValue, key: string): PyValue {
  return (value.t === 'dict' ? value.v.get(key) : undefined) ?? { t: 'null' };
}

const LONE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/**
 * The sentence for the first lone surrogate in the arguments, or null. The path is the argument's
 * name, then `[i]` for an item and `.key` for a member. Keys are not looked at.
 */
export function loneSurrogateArgument(args: PyValue): string | null {
  if (args.t !== 'dict') return null;
  for (const [key, item] of args.v) {
    const hit = loneIn(item, key);
    if (hit !== null) return hit;
  }
  return null;
}

function loneIn(value: PyValue, where: string): string | null {
  if (value.t === 'str') {
    const found = LONE.exec(value.v);
    if (found === null) return null;
    const code = found[0].charCodeAt(0).toString(16).toUpperCase();
    return `argument '${where}' holds a lone surrogate (U+${code}), which is not text; nothing was done`;
  }
  if (value.t === 'list') {
    for (let i = 0; i < value.v.length; i += 1) {
      const hit = loneIn(value.v[i]!, `${where}[${i}]`);
      if (hit !== null) return hit;
    }
  }
  if (value.t === 'dict') {
    for (const [key, item] of value.v) {
      const hit = loneIn(item, `${where}.${key}`);
      if (hit !== null) return hit;
    }
  }
  return null;
}

/** Whether valid JSON has a value inside more than `SDK_READER_DEPTH` containers: an empty one may sit one deeper. */
function valueTooDeep(line: string): boolean {
  const bare = line.replace(STRING, '0').replace(/[ \t\r\n]+/g, '');
  let level = 0;
  for (let i = 0; i < bare.length; i += 1) {
    const c = bare.charAt(i);
    if (c === '[' || c === '{') {
      level += 1;
      if (level > SDK_READER_DEPTH && bare.charAt(i + 1) !== (c === '[' ? ']' : '}')) return true;
    } else if (c === ']' || c === '}') level -= 1;
  }
  return false;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
