/**
 * The model client: the wire types, the client protocol and the OpenAI-compatible adapter.
 *
 * #316 J105-PT30: written once here and compiled to Python by crabpot
 * (`runtime-py/src/bantamkit/_generated/client.py`; `bantamkit/client.py` is its Python surface).
 * `await` is erased there, so `chat` is a plain call in Python. The names of the fields and of the
 * wire methods are Python's (`tool_calls`, `to_wire`), so a Python caller's own message, tool or
 * usage object can be handed to compiled code as it is.
 *
 * Every decision is in this file: what is sent, what is retried and for how long, when
 * `response_format` is dropped, what an answer means and each sentence a caller reads. What is per
 * runtime is `clienthttp.ts`: one request (httpx, `node:http`) and CPython's `json.loads` over bytes.
 */
import { usableAddress } from './clientaddress.js';
import {
  hideField,
  openHttp,
  toolCallFields,
  usageFields,
  wireArguments,
  wireForms,
  wireInt,
  wireLoads,
  wireRepr,
  type FailureKind,
  type HttpLimits,
  type HttpTransport,
} from './clienthttp.js';
import { pyAdd, pyBool, pyEq, pyGet, pyItem, pyIter, pyJsonDumps, pyLen, pyStr } from './contractseams.js';
import { BantamError } from './errors.js';
import { pyIsDict } from './evalseams.js';
import { holdsLongNumber, holdsTooManyValues, longNumber, nestedDeeperThan, nestedTooDeeply, PARSE_JSON_DEPTH, tooManyValues } from './jsondepth.js';
import { pyCut, pyRepr } from './pysem.js';
import { oneLine } from './textutil.js';

export { BantamError };

/** How many code points of a response body a sentence quotes. */
export const BODY_SNIPPET = 200;

/**
 * The one refusal for an API key that cannot travel as an `Authorization` header value unchanged on
 * both runtimes (#316 J103-A3, L11, a security fix). It never quotes the key.
 */
export const API_KEY_REFUSAL =
  'invalid API key: it must be non-empty printable ASCII (tabs allowed) that does not end in ' +
  'a space or tab; nothing was sent';

/**
 * The refusal, before the first attempt, of a base URL with another scheme or none (L8). It does not
 * quote the URL, which may hold credentials.
 */
export const BASE_URL_REFUSAL = 'the model endpoint URL must start with http:// or https://';

/** The refusal, before the first attempt, of a URL no request can be made of. It does not quote it. */
export const ADDRESS_REFUSAL =
  'the model endpoint URL cannot be read: check its host and port, and write / ? # % and @ in a user ' +
  'name or password as %2F %3F %23 %25 and %40; nothing was sent';

/**
 * The refusals, when a client is made, of a proxy variable it cannot use (L13). They do not quote the
 * variable, which may hold a password.
 */
export const PROXY_REFUSALS: Readonly<Record<'socks' | 'address', string>> = {
  socks: 'SOCKS proxies are not supported: HTTP_PROXY, HTTPS_PROXY and ALL_PROXY must name an http:// or https:// proxy',
  address: 'a proxy variable (HTTP_PROXY, HTTPS_PROXY, ALL_PROXY or NO_PROXY) holds an address that cannot be read',
};

/** The failures that say a limit of the client was reached: the next attempt would reach it too. */
type LimitKind = 'too-large' | 'headers' | 'deadline';

/** The default of `max_answer_bytes`: many times the longest answer a model writes. */
export const MAX_ANSWER_BYTES = 16 * 1024 * 1024;
/** The default of `max_header_bytes`, and the most it can be: Python's HTTP library reads no more. */
export const MAX_HEADER_BYTES = 100 * 1024;
/** The default of `deadline`, in milliseconds; twice the timeout where that is longer. */
export const DEADLINE_MS = 30 * 60 * 1000;

/** Which limit was reached, with its number. */
function limitWords(reached: LimitKind, limits: HttpLimits): string {
  if (reached === 'headers') return `the headers of the answer take more than ${limits.headerBytes} bytes`;
  if (reached === 'deadline') return `the answer was not complete after ${limits.deadlineMs / 1000} seconds`;
  return `the answer takes more than ${limits.answerBytes} bytes, as it came or unpacked`;
}

/**
 * What a transport failure is called, by kind (F13): this package's words, the same on both
 * runtimes. The HTTP library's own error, with its errno, is the raised error's cause.
 */
const FAILURE_WORDS: Readonly<Record<Exclude<FailureKind, 'address' | LimitKind>, string>> = {
  refused: 'connection refused',
  'unknown-host': 'unknown host',
  'timed-out': 'timed out',
  lost: 'connection lost',
  tls: 'TLS failure',
  undecodable: 'the answer could not be decompressed',
  other: 'the connection failed',
};

/** HTTP-level failure after bounded retries, or an answer over one of the client's limits. */
export class TransportError extends BantamError {}

/** Non-retryable, non-success response from the model endpoint. */
export class APIError extends BantamError {
  readonly status_code: number;
  readonly body: string;

  constructor(statusCode: number, body: string) {
    super(`API error ${statusCode}: ${pyRepr(pyCut(body, BODY_SNIPPET))}`);
    this.status_code = statusCode;
    this.body = pyCut(body, BODY_SNIPPET);
  }
}

// ------------------------------------------------------------------------------ the wire types

/** One tool call of an assistant message; `arguments` is the decoded object. */
export class ToolCall {
  id: string;
  name: string;
  arguments: unknown;

  constructor(id: string, name: string, args: unknown) {
    this.id = id;
    this.name = name;
    this.arguments = args;
  }
}

function toolCallWire(call: ToolCall): Record<string, unknown> {
  // Read in one step: three reads of an object of any class are most of what a long chat costs Python.
  const [id, name, args] = toolCallFields(call);
  return { id, type: 'function', function: { name, arguments: pyJsonDumps(args) } };
}

export class Message {
  /** `system`, `user`, `assistant` or `tool`. */
  role: string;
  content: string | null;
  tool_calls: ToolCall[];
  tool_call_id: string | null;

  constructor(role: string, content: string | null = null, toolCalls: ToolCall[] = [], toolCallId: string | null = null) {
    this.role = role;
    this.content = content;
    this.tool_calls = toolCalls;
    this.tool_call_id = toolCallId;
  }

  to_wire(): Record<string, unknown> {
    const wire: Record<string, unknown> = { role: this.role, content: this.content };
    if (pyBool(this.tool_calls)) {
      wire['tool_calls'] = pyIter(this.tool_calls).map((call) => toolCallWire(call as ToolCall));
    }
    if (this.tool_call_id !== null) wire['tool_call_id'] = this.tool_call_id;
    return wire;
  }
}

export class Tool {
  name: string;
  description: string;
  /** A JSON Schema. */
  parameters: unknown;

  constructor(name: string, description: string, parameters: unknown) {
    this.name = name;
    this.description = description;
    this.parameters = parameters;
  }

  to_wire(): Record<string, unknown> {
    return {
      type: 'function',
      function: { name: this.name, description: this.description, parameters: this.parameters },
    };
  }
}

// ----------------------------------------------------------------------------------- the usage

/*
 * RB-P53's class, site S4. The four states `prompt_tokens` can be in, as data, because a check has to
 * be able to name one. MEASURED is the only one that licenses arithmetic.
 */
export const MEASURED = 'MEASURED';
/**
 * The response carried no usable `usage.prompt_tokens`: no `usage` object, an empty or null one, one
 * that omits the field, or a negative number. The 0 in `Usage.prompt_tokens` is then this program's
 * default and not anything the endpoint said. It has its own state because a fabricated zero is
 * unequal to any declared window, so without it the emptiest possible response read `MEASURED` (RB-P51).
 */
export const UNREPORTED = 'UNREPORTED';
/**
 * `prompt_tokens` equals the window the caller declared. RB-P53 measured ollama's `/v1` endpoint
 * reporting the CONTEXT WINDOW in that field when it silently clamps a prompt, so at the window the
 * number is the window and not a measurement of anything.
 */
export const VOID = 'VOID';
/** No window was declared, so nothing could be compared: a different verdict from MEASURED (RB-P51). */
export const UNCHECKED = 'UNCHECKED';

/**
 * Worst first. A sum containing a non-measurement is a non-measurement, and a sum containing an
 * unchecked component is not a measured total either. UNREPORTED outranks VOID: a VOID call at least
 * returned a number the endpoint chose, while an UNREPORTED one contributed a zero this module
 * invented, so a total containing one is short by an unknown amount.
 */
const VERDICT_SEVERITY: readonly string[] = [UNREPORTED, VOID, UNCHECKED, MEASURED];

/**
 * Stop reasons that mean the generation was CUT rather than finished. A completion that hit the cap is
 * not a shorter answer, it is an unfinished one.
 */
export const TRUNCATING_FINISH_REASONS: readonly string[] = ['length'];

function isTruncating(reason: unknown): boolean {
  return TRUNCATING_FINISH_REASONS.some((held) => held === reason);
}

/**
 * The worse of two `prompt_tokens` verdicts; `null` contributes nothing. `null` is the zero value's
 * state and NOT `UNCHECKED`: a `Usage` nobody filled is the seed of a fold, it carries no tokens and
 * no claim, and it must not poison the sum.
 */
function worseVerdict(a: string | null, b: string | null): string | null {
  const held = [a, b];
  for (const verdict of VERDICT_SEVERITY) {
    if (held.includes(verdict)) return verdict;
  }
  return a !== null ? a : b;
}

/**
 * An aggregate has no single finish reason, but a truncation must not be summed away: a cut anywhere
 * in the fold survives it, and two different reasons that are no cut collapse to `null` rather than
 * to whichever came first.
 */
function worseFinishReason(a: unknown, b: unknown): unknown {
  if (isTruncating(a)) return a;
  if (isTruncating(b)) return b;
  if (pyEq(a, b)) return a;
  if (b === null) return a;
  return a === null ? b : null;
}

export class Usage {
  prompt_tokens: number;
  /** The endpoint's value as it came; 0 when it sent none, a negative number or NaN. */
  completion_tokens: number;
  /** What the endpoint said stopped the generation, verbatim, or `null` when it said nothing. */
  finish_reason: string | null;
  /** `MEASURED`, `VOID`, `UNCHECKED`, `UNREPORTED`, or `null` for a `Usage` no response produced. */
  prompt_tokens_verdict: string | null;

  constructor(promptTokens = 0, completionTokens = 0, finishReason: string | null = null, verdict: string | null = null) {
    this.prompt_tokens = promptTokens;
    this.completion_tokens = completionTokens;
    this.finish_reason = finishReason;
    this.prompt_tokens_verdict = verdict;
  }

  /** The sum of two calls (`+` in Python). */
  plus(other: Usage): Usage {
    // By name and in one step: a caller's own client may answer a usage object of its own class.
    const [prompt, completion, reason, verdict] = usageFields(other);
    return new Usage(
      pyAdd(this.prompt_tokens, prompt) as number,
      pyAdd(this.completion_tokens, completion) as number,
      worseFinishReason(this.finish_reason, reason) as string | null,
      worseVerdict(this.prompt_tokens_verdict, verdict),
    );
  }

  get total(): number {
    return pyAdd(this.prompt_tokens, this.completion_tokens) as number;
  }

  /** The generation was cut by a cap rather than finished. */
  get truncated(): boolean {
    return isTruncating(this.finish_reason);
  }
}

export class Response {
  message: Message;
  usage: Usage;

  constructor(message: Message, usage: Usage) {
    this.message = message;
    this.usage = usage;
  }
}

// ---------------------------------------------------------------------------------- the client

/** What a call may ask for beside the messages: Python's keyword arguments of `chat`. */
export interface ChatOptions {
  readonly tools?: readonly Tool[] | null;
  readonly response_format?: unknown;
}

/** Anything that answers a chat: the client below, or a caller's own. */
export interface ModelClient {
  chat(messages: readonly Message[], options?: ChatOptions): Promise<Response>;
}

export interface ClientOptions {
  apiKey?: string;
  /** How long one step of a request may take, in milliseconds. */
  timeoutMs?: number;
  maxRetries?: number;
  /**
   * The most bytes an answer may take, its headers included, as it comes and again when it is
   * unpacked (`MAX_ANSWER_BYTES`).
   */
  maxAnswerBytes?: number;
  /** The most bytes its status line and headers may take (`MAX_HEADER_BYTES`, never more). */
  maxHeaderBytes?: number;
  /**
   * How long one request may take from its first byte to the last of its answer, however steadily the
   * bytes come, in milliseconds: `DEADLINE_MS`, or twice `timeoutMs` where that is longer.
   */
  deadlineMs?: number;
  /** Sampling seed, sent only when set. */
  seed?: number | null;
  /** The context window the endpoint is configured with (`OpenAICompatible.context_window`). */
  contextWindow?: number | null;
  /** The backoff wait, a test's seam. */
  sleep?: (ms: number) => Promise<void>;
  /** The transport, when it is not the one `clienthttp.ts` opens. */
  http?: HttpTransport;
}

/**
 * Refuse, before the first attempt, a key `Bearer <key>` cannot carry unchanged (L11): every character
 * a tab or U+0020-U+007E, the last one visible. A key that is not a string is spelled as text.
 */
function checkApiKey(key: unknown): void {
  if (typeof key === 'string' && !/^[\t\x20-\x7e]*[\x21-\x7e]$/.test(key)) throw new BantamError(API_KEY_REFUSAL);
}

/** What stands for the API key in a sentence that quotes a server. */
const KEY_MASK = '[API key]';

/**
 * A server's text without the API key, which some servers quote back. A key under 8 characters
 * (`none`, `ollama`) is no secret and may be a plain word: it is taken out only after `Bearer`.
 */
function withoutKey(text: string, key: unknown): string {
  if (typeof key !== 'string') return text;
  return text.replaceAll(key.length < 8 ? `Bearer ${key}` : key, key.length < 8 ? `Bearer ${KEY_MASK}` : KEY_MASK);
}

/** The text without the slashes at its end. */
function withoutTrailingSlashes(text: string): string {
  let end = text.length;
  while (end > 0 && text.charAt(end - 1) === '/') end -= 1;
  return text.slice(0, end);
}

/** One adapter covers Ollama / vLLM / LM Studio / llama.cpp server / OpenRouter. */
export class OpenAICompatible implements ModelClient {
  // `declare`: a plain field is set to `undefined` first, which a Python subclass's own setter would see.
  declare model: string;
  declare max_retries: number;
  /**
   * The context window this endpoint is configured with, DECLARED by the caller. It is never sent and
   * changes no request: it exists so that `usage.prompt_tokens == context_window` can be given a
   * verdict (`VOID`). Left unset, every response says `UNCHECKED` rather than `MEASURED`.
   *
   * A DETECTOR, NOT A PREVENTER: it cannot stop a clamp, it cannot detect one below the window, and it
   * cannot tell a clamped prompt from a genuine one that is exactly that many tokens long.
   */
  declare context_window: number | null;
  /** Writable per run: the eval harness pins one per task. */
  declare seed: number | null;
  /**
   * The capability memo of the constrained-decoding tier, flipped by the first HTTP 400 on a request
   * that carried `response_format`. Its presence is also the signal callers test before they send one.
   */
  _response_format_unsupported = false;
  /** Not shown by `util.inspect`, `console.log` or `JSON.stringify`: a URL can hold a password. */
  declare base_url: string;
  /** Not shown either. */
  declare api_key: string;
  /** The last URL that was found usable: it is judged once. */
  #readUrl = '';
  private readonly http: HttpTransport;
  private readonly limits: HttpLimits;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(baseUrl: string, model: string, options: ClientOptions = {}) {
    hideField(this, 'base_url');
    hideField(this, 'api_key');
    this.base_url = withoutTrailingSlashes(baseUrl);
    this.model = model;
    this.api_key = options.apiKey ?? 'none';
    this.max_retries = options.maxRetries ?? 3;
    this.context_window = options.contextWindow ?? null;
    this.seed = options.seed ?? null;
    const timeoutMs = options.timeoutMs ?? 60_000;
    this.limits = {
      answerBytes: options.maxAnswerBytes ?? MAX_ANSWER_BYTES,
      headerBytes: Math.min(options.maxHeaderBytes ?? MAX_HEADER_BYTES, MAX_HEADER_BYTES),
      deadlineMs: options.deadlineMs ?? Math.max(DEADLINE_MS, 2 * timeoutMs),
    };
    this.http = options.http ?? openHttp(timeoutMs, PROXY_REFUSALS);
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  /** Release the connections the transport keeps. Idempotent. */
  close(): void {
    this.http.close();
  }

  async chat(messages: readonly Message[], options: ChatOptions = {}): Promise<Response> {
    const tools = options.tools ?? null;
    const responseFormat = options.response_format ?? null;
    const payload: Record<string, unknown> = { model: this.model, messages: wireForms(messages) };
    if (tools !== null && tools.length > 0) payload['tools'] = wireForms(tools);
    if (this.seed !== null) payload['seed'] = this.seed;
    if (responseFormat !== null) payload['response_format'] = responseFormat;
    checkApiKey(this.api_key);
    if (!/^https?:\/\//i.test(this.base_url)) throw new BantamError(BASE_URL_REFUSAL);
    const url = `${this.base_url}/chat/completions`;
    if (url !== this.#readUrl) {
      if (!usableAddress(url)) throw new BantamError(ADDRESS_REFUSAL);
      this.#readUrl = url;
    }
    let said = 'None';
    let cause: unknown = null;
    for (let attempt = 0; attempt < this.max_retries; attempt += 1) {
      let answer = await this.http.send(url, this.api_key, payload, this.limits);
      if (answer.failure === null && answer.status === 400 && 'response_format' in payload) {
        // That single 400 IS the capability detection: no probe request, no server allowlist. Drop the
        // field, remember it for every later call on this client, and let this call still succeed. A
        // 400 that survives the drop was never about response_format and is refused below.
        this._response_format_unsupported = true;
        delete payload['response_format'];
        answer = await this.http.send(url, this.api_key, payload, this.limits);
      }
      // A host only the library can judge (a name past ASCII).
      if (answer.failure === 'address') throw new BantamError(ADDRESS_REFUSAL);
      if (answer.failure === 'too-large' || answer.failure === 'headers' || answer.failure === 'deadline') {
        const refusal = new TransportError(`chat failed: ${limitWords(answer.failure, this.limits)}`);
        if (answer.cause !== null) refusal.cause = answer.cause;
        throw refusal;
      }
      if (answer.failure !== null) {
        said = FAILURE_WORDS[answer.failure];
        cause = answer.cause;
      } else if (answer.status === 429 || answer.status >= 500) {
        said = `server error ${answer.status}: ${oneLine(pyCut(withoutKey(answer.text, this.api_key), BODY_SNIPPET))}`;
        cause = null;
      } else if (answer.status < 200 || answer.status >= 300) {
        // Not retried. Covers 1xx and 3xx too: redirects are not followed.
        throw new APIError(answer.status, withoutKey(answer.text, this.api_key));
      } else {
        if (holdsTooManyValues(answer.text)) throw new BantamError(tooManyValues('chat response'));
        // Past `PARSE_JSON_DEPTH` the answer is refused before it is parsed (#316 J103-AY, M6).
        if (nestedDeeperThan(answer.text, PARSE_JSON_DEPTH)) throw new BantamError(nestedTooDeeply('chat response'));
        if (holdsLongNumber(answer.text)) throw new BantamError(longNumber('chat response'));
        return parseResponse(answer.content, this.context_window, this.api_key);
      }
      // No wait after the last attempt: nothing follows it but the refusal.
      if (attempt < this.max_retries - 1) await this.sleep(500 * 2 ** attempt);
    }
    const refusal = new TransportError(`chat failed after ${this.max_retries} attempts: ${said}`);
    if (cause !== null) refusal.cause = cause;
    throw refusal;
  }
}

// ---------------------------------------------------------------------------------- the answer

/** `container[key]`, or `undefined` where Python raises KeyError or IndexError; its TypeError stays. */
function lookup(container: unknown, key: string | number): unknown {
  if (pyIsDict(container)) return typeof key === 'string' ? pyGet(container, key, undefined) : undefined;
  if (typeof key === 'number' && (Array.isArray(container) || typeof container === 'string') && pyLen(container) <= key) {
    return undefined;
  }
  return pyItem(container, key);
}

function parseToolCall(call: unknown, key: unknown): ToolCall {
  const fn = pyItem(call, 'function');
  const name = pyItem(fn, 'name');
  const raw = pyItem(fn, 'arguments');
  let args = raw;
  // An endpoint sends the arguments as JSON text, or as the object itself.
  if (!pyIsDict(raw)) {
    if (typeof raw === 'string' && nestedDeeperThan(raw, PARSE_JSON_DEPTH)) {
      throw new BantamError(nestedTooDeeply(`tool call '${withoutKey(pyStr(name), key)}'`));
    }
    if (typeof raw === 'string' && holdsTooManyValues(raw)) {
      throw new BantamError(tooManyValues(`tool call '${withoutKey(pyStr(name), key)}'`));
    }
    if (typeof raw === 'string' && holdsLongNumber(raw)) {
      throw new BantamError(longNumber(`tool call '${withoutKey(pyStr(name), key)}'`));
    }
    const read = wireArguments(raw);
    if (read.error !== null) {
      const quoted = pyCut(pyRepr(withoutKey(raw as string, key)), 200);
      const refusal = new BantamError(`tool call '${withoutKey(pyStr(name), key)}' has malformed JSON arguments: ${quoted}`);
      refusal.cause = read.error;
      throw refusal;
    }
    args = read.value;
  }
  return new ToolCall(pyItem(call, 'id') as string, name as string, args);
}

function parseResponse(content: Uint8Array, contextWindow: number | null, key: unknown): Response {
  const answer = wireLoads(content);
  const data = answer.value;
  // `finish_reason` lives on the CHOICE, not on the message inside it.
  const choices = lookup(data, 'choices');
  const choice = choices === undefined ? undefined : lookup(choices, 0);
  const message = choice === undefined ? undefined : lookup(choice, 'message');
  if (message === undefined) {
    throw new BantamError(`malformed chat response: ${pyCut(withoutKey(wireRepr(answer), key), 200)}`);
  }

  const calls = pyGet(message, 'tool_calls', null);
  const toolCalls = pyBool(calls) ? pyIter(calls).map((call) => parseToolCall(call, key)) : [];

  // A count below zero, or NaN, would lower what a budget has seen spent: it counts as not sent.
  const sent = wireInt(answer, 'usage', 'prompt_tokens');
  const reported = sent !== null && sent < 0 ? null : sent;
  const rawUsage = pyGet(data, 'usage', null);
  const completion = pyIsDict(rawUsage) ? pyGet(rawUsage, 'completion_tokens', 0) : 0;
  // UNREPORTED is tested first because it is a fact about what arrived, and the window question does
  // not arise for a number that was never sent.
  let verdict = MEASURED;
  if (reported === null) verdict = UNREPORTED;
  else if (contextWindow === null) verdict = UNCHECKED;
  else if (pyEq(reported, contextWindow)) verdict = VOID;
  return new Response(
    new Message('assistant', pyGet(message, 'content', null) as string | null, toolCalls),
    new Usage(
      reported === null ? 0 : reported,
      typeof completion === 'number' && !(completion >= 0) ? 0 : (completion as number),
      pyGet(choice, 'finish_reason', null) as string | null,
      verdict,
    ),
  );
}
