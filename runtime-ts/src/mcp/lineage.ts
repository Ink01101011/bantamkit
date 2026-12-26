/**
 * One answer where the two MCP SDKs differ (F23). The Python server runs `mcp`, the Node server
 * `@modelcontextprotocol/sdk`; they disagree on the version to negotiate, on what an unknown method
 * is told, on the params they refuse and on the order of keys. Each of those is decided here, and
 * both servers ask before their SDK sees the request (`guardRequests` in `server.ts`, `_guard` in
 * `mcpstdio.py`).
 *
 * Where the protocol's text decides, it is followed; elsewhere the reference, `mcp`, is.
 */
import { referenceTakesMeta } from './frames.js';

const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INVALID_REQUEST = -32600;

/** The revisions the `initialize` handshake reaches, oldest first. `2024-10-07` was a draft and is none. */
const HANDSHAKE_VERSIONS: readonly string[] = ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'];
const LATEST_HANDSHAKE = '2025-11-25';

/** The member of `_meta` that only a request of the 2026-07-28 protocol carries. */
const ENVELOPE_KEY = 'io.modelcontextprotocol/protocolVersion';

type Members = Record<string, unknown>;

export interface RequestError {
  readonly code: number;
  readonly message: string;
  readonly data: string | null;
  /** Whether the error on the wire has a `data` member at all. */
  readonly hasData: boolean;
}

/** `serve`: hand the method to its handler with THESE params, which either SDK accepts. */
export type RequestDecision =
  | { readonly act: 'serve'; readonly params: Record<string, unknown> }
  | { readonly act: 'refuse'; readonly error: RequestError };

const refuse = (code: number, message: string, data: string | null, hasData: boolean): RequestDecision => ({
  act: 'refuse',
  error: { code, message, data, hasData },
});

const invalidParams = (): RequestDecision => refuse(INVALID_PARAMS, 'Invalid request parameters', '', true);

/** The version to answer an `initialize` with: the one asked for, else the newest. */
function negotiate(requested: string): string {
  return HANDSHAKE_VERSIONS.includes(requested) ? requested : LATEST_HANDSHAKE;
}

/** The methods this server serves. Every other one is `Method not found`, whatever its params. */
export const SERVED_METHODS: readonly string[] = [
  'initialize',
  'ping',
  'tools/list',
  'tools/call',
  'resources/list',
  'resources/templates/list',
  'resources/read',
  'prompts/list',
  'prompts/get',
];

/** What was asked on one connection so far. */
export interface Session {
  /** A request of the handshake protocol was seen. */
  opened: boolean;
  /** An `initialize` was accepted. */
  accepted: boolean;
}

/**
 * What one request gets before any handler runs. `argumentsOf` has the argument names of each prompt.
 * `paramsRefused` says that a transport found a member to refuse and set it aside.
 *
 * Nothing but `ping` is served before an `initialize` was accepted (#178). `accepted` is set here,
 * so a request written right behind `initialize` is served.
 */
export function decideRequest(
  method: string,
  params: Record<string, unknown> | null,
  paramsRefused: boolean,
  argumentsOf: Record<string, string[]>,
  session: Session,
): RequestDecision {
  const given = params ?? {};
  if (method !== 'initialize' && hasEnvelope(given)) {
    if (session.opened) {
      return refuse(
        INVALID_REQUEST,
        'this connection serves the handshake protocol era; requests carrying the 2026-07-28 envelope are not accepted on it',
        null,
        false,
      );
    }
  } else session.opened = true;
  if (!SERVED_METHODS.includes(method)) return refuse(METHOD_NOT_FOUND, 'Method not found', method, true);
  if (paramsRefused || !referenceTakesMeta(given) || !takesTask(method, given)) return invalidParams();
  const read = readParams(method, given);
  if (read === null) return invalidParams();
  if (method === 'initialize') session.accepted = true;
  else if (!session.accepted && method !== 'ping') return invalidParams();
  if (method === 'prompts/get') {
    const unknown = unknownArguments(read, argumentsOf);
    if (unknown !== null) return refuse(INVALID_PARAMS, unknown, null, true);
  }
  return { act: 'serve', params: read };
}

function hasEnvelope(params: Members): boolean {
  const meta = member(params, '_meta');
  return isObject(meta) && Object.hasOwn(meta, ENVELOPE_KEY);
}

/** An argument the prompt does not declare is refused, as an unknown argument of a tool is. */
function unknownArguments(read: Members, argumentsOf: Record<string, string[]>): string | null {
  const name = read['name'] as string;
  const args = read['arguments'];
  if (!isObject(args) || !Object.hasOwn(argumentsOf, name)) return null;
  const known = argumentsOf[name]!;
  const unknown = Object.keys(args).filter((key) => !known.includes(key));
  return unknown.length === 0 ? null : `Unknown argument for prompt ${name}: ${unknown.sort().join(', ')}`;
}

/**
 * The params of a served method with the members the method has and no others, or null when the
 * protocol's schema refuses one. A `null` member is the member left out (#147).
 */
function readParams(method: string, params: Members): Members | null {
  if (method === 'initialize') return readInitialize(params);
  if (method === 'ping') return {};
  if (method === 'tools/call') {
    const args = member(params, 'arguments');
    return isText(member(params, 'name')) && isOptionalObject(args) ? named(params, args) : null;
  }
  if (method === 'prompts/get') {
    const args = member(params, 'arguments');
    if (!isText(member(params, 'name')) || !isOptionalObject(args)) return null;
    return isObject(args) && !Object.keys(args).every((key) => isText(args[key])) ? null : named(params, args);
  }
  if (method === 'resources/read') {
    const uri = member(params, 'uri');
    return isText(uri) ? { uri } : null;
  }
  const cursor = member(params, 'cursor');
  if (cursor === null) return {};
  return isText(cursor) ? { cursor } : null;
}

/**
 * Whether a call's `task` has the protocol's shape. One that has is then left out: a server that
 * does not declare tasks must answer the request as if it were not there.
 */
export function takesTask(method: string, params: Record<string, unknown>): boolean {
  if (method !== 'tools/call') return true;
  const task = member(params, 'task');
  if (!isObject(task)) return task === null;
  const ttl = member(task, 'ttl');
  return ttl === null || (typeof ttl === 'number' && Number.isInteger(ttl));
}

const named = (params: Members, args: unknown): Members =>
  args === null ? { name: params['name'] } : { name: params['name'], arguments: args };

/** `initialize` with the version already negotiated, and of the client's capabilities the one we use. */
function readInitialize(params: Members): Members | null {
  const version = member(params, 'protocolVersion');
  const capabilities = member(params, 'capabilities');
  const client = member(params, 'clientInfo');
  if (typeof version !== 'string' || !isObject(capabilities) || !isObject(client)) return null;
  if (!takesCapabilities(capabilities) || !takesClient(client)) return null;
  return {
    protocolVersion: negotiate(version),
    capabilities: member(capabilities, 'sampling') === null ? {} : { sampling: {} },
    clientInfo: { name: client['name'], version: client['version'] },
  };
}

function takesClient(client: Members): boolean {
  if (!isText(member(client, 'name')) || !isText(member(client, 'version'))) return false;
  if (!['title', 'description', 'websiteUrl'].every((key) => isOptionalText(member(client, key)))) return false;
  const icons = member(client, 'icons');
  return icons === null || (Array.isArray(icons) && icons.every((icon) => takesIcon(icon)));
}

function takesIcon(icon: unknown): boolean {
  if (!isObject(icon) || !isText(member(icon, 'src')) || !isOptionalText(member(icon, 'mimeType'))) return false;
  const sizes = member(icon, 'sizes');
  const theme = member(icon, 'theme');
  return (
    (sizes === null || (Array.isArray(sizes) && sizes.every((size) => isText(size)))) &&
    (theme === null || theme === 'light' || theme === 'dark')
  );
}

function takesCapabilities(capabilities: Members): boolean {
  const roots = member(capabilities, 'roots');
  if (roots !== null) {
    if (!isObject(roots)) return false;
    const changed = member(roots, 'listChanged');
    if (changed !== null && typeof changed !== 'boolean') return false;
  }
  const tasks = member(capabilities, 'tasks');
  return (
    takesObjects(member(capabilities, 'sampling'), ['context', 'tools']) &&
    takesObjects(member(capabilities, 'elicitation'), ['form', 'url']) &&
    takesObjectMap(member(capabilities, 'experimental')) &&
    takesObjectMap(member(capabilities, 'extensions')) &&
    takesObjects(tasks, ['list', 'cancel', 'requests']) &&
    (tasks === null || takesTaskRequests(member(tasks as Members, 'requests')))
  );
}

function takesTaskRequests(requests: unknown): boolean {
  if (!isObject(requests)) return true;
  return (
    takesObjects(member(requests, 'sampling'), ['createMessage']) &&
    takesObjects(member(requests, 'elicitation'), ['create'])
  );
}

/** Absent, or an object whose members of these names are objects or absent. */
function takesObjects(value: unknown, names: readonly string[]): boolean {
  if (value === null) return true;
  return isObject(value) && names.every((name) => isOptionalObject(member(value, name)));
}

/** Absent, or an object that holds objects only. */
function takesObjectMap(value: unknown): boolean {
  if (value === null) return true;
  return isObject(value) && Object.keys(value).every((key) => isObject(value[key]));
}

/**
 * A result with its keys in the order both servers send them: `initialize` and the tools sorted by
 * name, and a tool's schemas with the members the protocol names first. Every other result is
 * built in its order already.
 */
export function orderedResult(method: string, result: Record<string, unknown>): Record<string, unknown> {
  if (method === 'initialize') return sortedKeys(result);
  if (method !== 'tools/list') return result;
  const tools = result['tools'] as Members[];
  return { ...result, tools: tools.map((tool) => orderedTool(tool)) };
}

function orderedTool(tool: Members): Members {
  const sorted = sortedKeys(tool);
  for (const key of ['inputSchema', 'outputSchema']) {
    if (Object.hasOwn(sorted, key)) sorted[key] = orderedSchema(sorted[key] as Members);
  }
  return sorted;
}

function orderedSchema(schema: Members): Members {
  const first: Members = {};
  for (const key of ['$schema', 'properties', 'required', 'type']) {
    if (Object.hasOwn(schema, key)) first[key] = schema[key];
  }
  return { ...first, ...schema };
}

const sortedKeys = (value: Members): Members =>
  Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, value[key]]),
  );

/** A member's value; null when it is absent. */
const member = (value: Members, key: string): unknown => (Object.hasOwn(value, key) ? value[key] : null);

const isText = (value: unknown): boolean => typeof value === 'string';
const isOptionalText = (value: unknown): boolean => value === null || typeof value === 'string';
const isOptionalObject = (value: unknown): boolean => value === null || isObject(value);

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
