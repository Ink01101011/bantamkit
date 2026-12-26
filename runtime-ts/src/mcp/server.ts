/**
 * bantamkit as an MCP server: memory + validation over stdio, one instance per person.
 *
 * A port of `runtime-py/src/bantamkit/mcpserver.py`'s `build_server`, across two unrelated
 * SDK lineages — Python runs `mcp` 2.3.x (`from mcp.server import MCPServer`), this runs
 * `@modelcontextprotocol/sdk` 1.32.2. Where the two SDKs answer a request differently,
 * `lineage.ts` decides for both (`guardRequests` below). A difference that stays is a `ruling`
 * case in `tools/conformance/suites/wire.mjs`, carrying its reason and required to KEEP
 * differing: a ruling whose case quietly started matching fails the suite too.
 *
 * THE LOW-LEVEL `Server` AND NOT `McpServer`, and the reason is the whole property. The
 * high-level class derives an advertisement from a zod schema and decides its own
 * capabilities; both would have been the TS SDK's answers rather than the reference's. Every
 * payload below is built by hand, out of the asset pack, in the reference's key order, so
 * that `tools/list`, `resources/templates/list` and every tool result are the SAME BYTES the
 * Python server emits. What the SDK is used for is the part that is genuinely protocol —
 * framing, request routing, the initialize handshake, cancellation, error codes.
 *
 * THE `surfaces` GATE IS LOAD-BEARING. `assets/tools/` serves the eval agent too, and three
 * of the seventeen manifests (`document_list`, `document_read`, `file_graph`) claim only
 * `agent`, while two (`bantamkit_read`, `repo_map`) claim NO surface at all since job50 I5
 * (2026-09-12). `fromManifest` REFUSES those by name rather than filtering them out, because
 * a filter is indistinguishable from a typo: a manifest renamed or a surface dropped would
 * silently shrink the served set, and the field would be a comment. `MCP_TOOLS` (`toolrun.ts`) is
 * the one roster of both runtimes, and the asset is the gate on every name in it, not the source of
 * the names, because the served ORDER is part of the wire and no asset carries it.
 */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  type CallToolRequest,
  CallToolRequestSchema,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListResourceTemplatesRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
  type RequestId,
} from '@modelcontextprotocol/sdk/types.js';

import { loadSkill } from '../assets.js';
import { BantamError } from '../errors.js';
import type * as repomap from '../repomap.js';
import { render as renderSkillPropose } from '../skillpropose.js';
import { currentCwd } from '../storage/tiers.js';
import { nowStamp } from '../storage/retention.js';
import { EventLog } from '../eventlog.js';
import type { Memory } from '../memory/component.js';
import { fromJs, parseJsonHostDepth, toJs, type PyValue } from '../pyjson.js';
import { buildIdentity, SERVER_NAME } from './identity.js';
import {
  fromManifest,
  getPrompt,
  promptList,
  readResource,
  resourceTemplates,
  type Answer,
} from './mcpsurface.js';
import { decideRequest, orderedResult, SERVED_METHODS, type Session } from './lineage.js';
import { ARG_MODELS, PyValidationFailure, validateArguments } from './pyargs.js';
import { isOver, sampler, unlessCancelled } from './sampling.js';
import { sdkJson } from './sdkjson.js';
import {
  degradedConditions,
  reportConditions,
  degradedNotice,
  SERVED_PROMPTS,
  SERVED_RESOURCE_TEMPLATES,
  statusReport,
  STATUS_NAME,
  STATUS_PROMPT_DESCRIPTION,
  STATUS_PROMPT_TAIL,
  STATUS_PROMPT_TITLE,
} from './status.js';
import { answerTool, MCP_TOOLS, type ToolHost } from './toolrun.js';
import { repoMapText } from './tools/reporttools.js';
import type { RawStdioTransport } from './transport.js';
import { RENAMED_TOOLS, type WorkflowPort } from './tools/jobtools.js';
import { shownText } from '../textutil.js';

/** The served set, for the call path: a name outside it is unknown, whatever `ARG_MODELS` says. */
const SERVED: ReadonlySet<string> = new Set<string>(MCP_TOOLS);

export { MCP_TOOLS } from './toolrun.js';
export { fromManifest, sortedAnnotations } from './mcpsurface.js';

/**
 * `metadata.version("mcp")`'s analogue: the SDK's own manifest, found by walking UP.
 *
 * NOT `import.meta.resolve('@modelcontextprotocol/sdk/package.json')`. That resolves through
 * the SDK's `exports` map, whose `"./*"` arm points into `dist/esm/`, so it returns
 * `dist/esm/package.json` — the two-key `{"type": "module"}` marker file, with no `version`
 * at all. Measured: that route reported `mcp_sdk_version: null` from BOTH a dev checkout and
 * an installed tarball, which is exactly the sentinel `RB-P51` forbids — a field typed as a
 * version holding a value that reads as one. Found by driving the packaged install, not by
 * the suite, which is why there is now a case for it.
 *
 * So: resolve a real module, then walk parents until a `package.json` names the SDK AND
 * carries a version. Anything short of that is the unavailable object, never a sentinel.
 */
function sdkVersion(): string | { unavailable: string } {
  const unavailable = {
    unavailable:
      'no package.json naming @modelcontextprotocol/sdk with a version was found above the ' +
      'resolved SDK module, so the SDK version is not knowable here',
  };
  try {
    let dir = dirname(fileURLToPath(import.meta.resolve('@modelcontextprotocol/sdk/server/index.js')));
    for (let up = 0; up < 8; up += 1) {
      const candidate = join(dir, 'package.json');
      if (existsSync(candidate)) {
        const parsed = JSON.parse(readFileSync(candidate, 'utf8')) as { name?: string; version?: string };
        if (parsed.name === '@modelcontextprotocol/sdk' && typeof parsed.version === 'string') return parsed.version;
      }
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  } catch {
    return unavailable;
  }
  return unavailable;
}

/**
 * A JSON-RPC error, and NOT `McpError`.
 *
 * `new McpError(code, message)` sets `.message` to `MCP error <code>: <message>`, and
 * `Protocol` copies `.message` straight onto the wire — so the SDK's own error class would
 * put a prefix in a field the reference fills with the bare sentence. The protocol reads
 * `code`, `message` and `data` off whatever is thrown, so a plain `Error` carrying the three
 * is both simpler and exact.
 */
function rpcError(code: number, message: string, data: unknown): Error {
  return Object.assign(new Error(message), { code, data });
}

/** A compiled answer as the SDK takes it: the result, or the error thrown. */
function unwrap(answer: Answer): Record<string, unknown> {
  if ('error' in answer) throw rpcError(answer.error.code, answer.error.message, answer.error.data);
  return answer.result;
}

const asDict = (value: PyValue): Map<string, PyValue> => (value.t === 'dict' ? value.v : new Map());

export { REPO_MAP_EMPTY, REPO_MAP_TAIL } from './tools/reporttools.js';

/** The `repo_map` tool's prose from the structured result (the `repomap` suite compares it). */
export function repoMapReply(result: repomap.RepoMap): string {
  return repoMapText(result, String(result.budget));
}

/**
 * Run `body` and, if it throws, record the exception's TYPE before letting it fly on.
 *
 * The host already logs that a tool failed and how long it took; what it cannot say is which
 * exception the component threw — and the one place it tried, it leaked an argument value
 * doing it (`eventlog.ts`'s comment, measured). So the constructor name and nothing else, via
 * `EventLog.raised`, which has no other input available to it.
 *
 * The rethrow is unconditional: nothing here decides whether the tool fails, only whether the
 * failure was written down. `EventLog.record` swallows its own system errors, so this cannot
 * mask the original.
 */
function recordRaise<T>(log: EventLog, tool: string, body: () => T): T {
  try {
    return body();
  } catch (e) {
    log.raised(tool, e);
    throw e;
  }
}

/**
 * The functions behind the six workflow tools, with the engine under them: about 10 ms of modules that
 * the list of tools does not need, so the first call of one of the six loads them.
 */
let workflowPort: WorkflowPort | null = null;
let workflowFault: unknown = null;
let workflowLoading: Promise<void> | null = null;

async function loadWorkflow(): Promise<void> {
  try {
    workflowPort = (await import('./workflowtools.js')).WORKFLOW_PORT;
  } catch (e) {
    workflowFault = e;
  }
  workflowLoading = null;
}

/** Runs `answer` now, or once the workflow modules are there. A call that comes in meanwhile waits too, so
 *  calls are always answered in the order they came. */
function inTurn<T>(name: string, answer: () => T): T | Promise<T> {
  if (workflowPort === null && name.startsWith('workflow_')) workflowLoading ??= loadWorkflow();
  return workflowLoading === null ? answer() : workflowLoading.then(answer);
}

/** What the compiled runner (`toolrun.ts`) gets from this runtime. */
function toolHost(
  memory: Memory,
  version: string,
  log: EventLog,
  state: Map<string, unknown>,
  sampling: boolean,
): ToolHost {
  return {
    memory,
    get workflow() {
      if (workflowPort === null) throw workflowFault;
      return workflowPort;
    },
    logging: log.enabled,
    state,
    guarded: (tool, call) => recordRaise(log, tool, call),
    record: (tool, outcome, detail) => log.record(tool, outcome, detail),
    // Never cached: a condition that came or went between two calls shows on the next one.
    notice: () => degradedNotice(degradedConditions(memory, log)),
    identity: () => fromJs(buildIdentity(version, sdkVersion())),
    status: (detail) =>
      statusReport(
        memory,
        log,
        reportConditions(memory, log),
        buildIdentity(version, sdkVersion()),
        MCP_TOOLS.length,
        SERVED_PROMPTS,
        SERVED_RESOURCE_TEMPLATES,
        sampling,
        detail,
      ),
  };
}

/**
 * Run one tool of the table in `toolrun.ts` (the code that Python runs too) and say how the SDK
 * would send its answer: a handler annotated `-> str` in the reference goes under a `result` key,
 * a dict passes through as itself.
 *
 * An argument refusal is raised by `validateArguments` before this function is entered, exactly as
 * pydantic does before the reference's handler is entered, so it writes no record on either side.
 */
function runTool(
  name: string,
  memory: Memory,
  args: Map<string, PyValue>,
  version: string,
  log: EventLog,
  state: Map<string, unknown>,
  sampling = false,
): { value: PyValue; wrapped: boolean } {
  const host = toolHost(memory, version, log, state, sampling);
  const value = answerTool(name, args, host);
  return { value, wrapped: value.t === 'str' };
}

/**
 * Assemble the MCP server around one Memory instance (the per-person state).
 *
 * `wire` is the transport, and it is a parameter rather than something this function creates
 * because the handlers need it twice: to read the RAW request line (so `5.0` is still a float
 * when it reaches a handler) and to register the EXACT result text (so it is still
 * a float on the way back out).
 *
 * `log` is the event-log sink (`docs/eventlog.md`), resolved from `BANTAMKIT_EVENT_LOG` when
 * the caller does not supply one and DISABLED unless that variable asks for it. It is a
 * parameter and not only an environment read so that a test can inject a fixed clock and a
 * scratch path without setting a process-wide variable — the same seam `runtime-py`'s
 * `build_server(memory, log=None)` offers.
 */
export function buildServer(
  memory: Memory,
  wire: RawStdioTransport,
  version: string,
  log: EventLog = EventLog.fromEnv(memory.store.root),
): Server {
  const server = new Server(
    { name: SERVER_NAME, version },
    {
      // The reference's advertisement, verbatim. The TS SDK's own default would be
      // `{tools:{listChanged:true},resources:{listChanged:true}}` with no `prompts` and no
      // `experimental` — a client that switched on any of those four would behave
      // differently against the two servers, which is the difference this exists to remove.
      capabilities: {
        experimental: {},
        prompts: { listChanged: false },
        resources: { listChanged: false, subscribe: false },
        tools: { listChanged: false },
      },
      instructions: loadSkill('memory'),
    },
  );

  // Per SERVER, not per process: two servers in one interpreter (the tests build several)
  // must not answer each other's files, and the entry dies with the server rather than
  // outliving it in a module global. The reference does the same, inside `build_server`.
  const state = new Map<string, unknown>();

  // Startup, not call time: a tool without a manifest, or with the wrong surface, must stop
  // the process before a client ever sees a `tools/list`. The reference gets this from
  // `MCPServer(..., tools=[...])`; here it is one eager pass.
  const advertised = MCP_TOOLS.map((name) => fromManifest(name));
  const statusWords = { name: STATUS_NAME, title: STATUS_PROMPT_TITLE, description: STATUS_PROMPT_DESCRIPTION };

  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: advertised }));
  server.setRequestHandler(ListResourcesRequestSchema, () => ({ resources: [] }));

  // THE PROMPT, AND WHY IT IS NOT A DUPLICATE OF THE TOOL ABOVE.
  //
  // `prompts/list` was EMPTY on both runtimes while both advertised `prompts: {listChanged:
  // false}`, so this is a new surface rather than an addition to one. A tool is what the MODEL
  // can call; a prompt is what a PERSON invokes — in Claude Code it is a slash command in the
  // operator's own menu. The person wanting to know whether their server is alive is the
  // operator, and until now the only way for them to ask was to talk a model into asking.
  server.setRequestHandler(ListPromptsRequestSchema, () => promptList(statusWords));

  /**
   * #206 Task 11 (R11): whether this server may ask its client for a completion. Only a client
   * that DECLARED `sampling` is ever sent `sampling/createMessage`.
   */
  const samplingDeclared = (): boolean => server.getClientCapabilities()?.sampling !== undefined;

  server.setRequestHandler(GetPromptRequestSchema, async (request, extra) => {
    const args = request.params.arguments ?? {};
    const answer = getPrompt(
      request.params.name,
      args['action'] ?? null,
      args['target'] ?? null,
      args['level'] ?? null,
      {
        status: statusWords,
        statusTail: STATUS_PROMPT_TAIL,
        statusReport: () => {
          const conditions = reportConditions(memory, log);
          return statusReport(
            memory,
            log,
            conditions,
            buildIdentity(version, sdkVersion()),
            MCP_TOOLS.length,
            SERVED_PROMPTS,
            SERVED_RESOURCE_TEMPLATES,
            samplingDeclared(),
          );
        },
        home: homedir,
        cwd: currentCwd,
        now: nowStamp,
        propose: (action, target, level) =>
          renderSkillPropose(
            action,
            target,
            level,
            homedir(),
            currentCwd(),
            nowStamp(),
            samplingDeclared() ? sampler(server, extra.signal) : null,
            isOver(server, extra.signal),
          ),
      },
    );
    return unwrap(await unlessCancelled(extra.signal, answer));
  });

  server.setRequestHandler(ListResourceTemplatesRequestSchema, () => resourceTemplates());
  server.setRequestHandler(ReadResourceRequestSchema, (request) => unwrap(readResource(request.params.uri)));

  const callTool = (request: CallToolRequest, requestId: RequestId) => {
    const name = request.params.name;
    const raw = wire.rawLineFor(requestId);
    // The whole reason the transport keeps the line: `JSON.parse` has already destroyed the
    // int/float distinction by the time `request.params` exists, and `5.0` in an accounting
    // record has to reach the `.log.jsonl` as `5.0`.
    const args = raw !== undefined ? argumentsFrom(raw) : fromJs(request.params.arguments ?? {});

    let text: string;
    let structured: string | null;
    let structuredValue: PyValue | null = null;
    let isError: boolean;
    try {
      // The roster decides what exists, not the argument table: `ARG_MODELS` still carries
      // the DORMANT `bantamkit_read` and `repo_map` models (job50 I5), and the reference
      // answers `Unknown tool:` for a handler it never registered.
      // An old name takes any arguments, so none of them is checked.
      const renamed = Object.hasOwn(RENAMED_TOOLS, name);
      const model = SERVED.has(name) ? ARG_MODELS[name] : undefined;
      if (model === undefined && !renamed) throw new BantamError(`Unknown tool: ${name}`);
      const bound = renamed ? new Map<string, PyValue>() : validateArguments(model!, args);
      const { value, wrapped } = runTool(name, memory, bound, version, log, state, samplingDeclared());
      // `_convert_to_content` runs BEFORE the `{"result": ...}` wrap, so a str tool's text
      // block is the RAW STRING and a dict tool's is `to_json(..., indent=2)`.
      text = value.t === 'str' ? value.v : sdkJson(value, 2);
      structuredValue = wrapped ? { t: 'dict', v: new Map([['result', value]]) } : value;
      structured = sdkJson(structuredValue);
      isError = false;
    } catch (e) {
      // Every exception out of a tool becomes `ToolError(f"Error executing tool {name}: {e}")`
      // in the reference and reaches the client as an isError RESULT, never a JSON-RPC error.
      // `Unknown tool:` is the one that is already a full sentence and is not prefixed.
      // Any other text may quote a file, so it is printed as one.
      const message = e instanceof PyValidationFailure ? e.detail : (e as Error).message;
      text = message.startsWith('Unknown tool: ') ? message : `Error executing tool ${name}: ${shownText(message)}`;
      structured = null;
      structuredValue = null;
      isError = true;
    }

    wire.setExactResult(
      requestId,
      `{"content":[{"text":${JSON.stringify(text)},"type":"text"}],"isError":${isError}` +
        `${structured === null ? '' : `,"structuredContent":${structured}`}}`,
    );
    return {
      content: [{ type: 'text' as const, text }],
      isError,
      ...(structuredValue === null ? {} : { structuredContent: toJs(structuredValue) as Record<string, unknown> }),
    };
  };
  server.setRequestHandler(CallToolRequestSchema, (request, extra) =>
    inTurn(request.params.name, () => callTool(request, extra.requestId)),
  );

  guardRequests(server, wire, promptArguments(promptList(statusWords)));
  return server;
}

/** The argument names of each prompt, by the prompt's name. */
function promptArguments(list: Record<string, unknown>): Record<string, string[]> {
  const prompts = list['prompts'] as { name: string; arguments: { name: string }[] }[];
  return Object.fromEntries(prompts.map((prompt) => [prompt.name, prompt.arguments.map((argument) => argument.name)]));
}

/**
 * Asks `lineage.ts` about every request before this SDK answers it (#147, #178, F23). The handler
 * then gets the params `lineage.ts` read, which the SDK's own schema accepts.
 *
 * The gate opens SYNCHRONOUSLY when a valid `initialize` arrives: a request written in the same
 * chunk behind it is served, as by the reference, because the next handler call is a later
 * microtask in arrival order.
 *
 * A method without a handler reaches `fallbackRequestHandler`, which is public. THE SEAM FOR THE
 * REST IS THE SDK'S HANDLER TABLE, `Protocol._requestHandlers`: TypeScript-private, and the only
 * place that sees `initialize` and `ping`, which the SDK registers itself. Pinned to the capped
 * SDK, and checked here: a table that is not a Map, or one whose methods are not exactly
 * `SERVED_METHODS`, stops the server at startup rather than serving it unguarded.
 */
function guardRequests(server: Server, wire: RawStdioTransport, argumentsOf: Record<string, string[]>): void {
  type Request = { method: string; params?: unknown };
  type Handler = (request: Request, extra: { requestId?: unknown }) => unknown;
  const table = (server as unknown as { _requestHandlers?: unknown })._requestHandlers;
  if (!(table instanceof Map)) {
    throw new Error('the MCP SDK keeps no _requestHandlers map: the #147/#178 request guard has no seam');
  }
  const handlers = table as Map<string, Handler>;
  const session: Session = { opened: false, accepted: false };
  const read = (request: Request, extra: { requestId?: unknown }): Record<string, unknown> => {
    // `?.`: the in-memory test harnesses hand `buildServer` a two-method stub for `wire`.
    const refused = wire.paramsRefused?.(extra.requestId) === true;
    const params = (request.params ?? null) as Record<string, unknown> | null;
    const decision = decideRequest(request.method, params, refused, argumentsOf, session);
    if (decision.act === 'serve') return decision.params;
    const { code, message, data, hasData } = decision.error;
    throw rpcError(code, message, hasData ? data : undefined);
  };
  for (const method of SERVED_METHODS) {
    if (!handlers.has(method)) throw new Error(`no handler for the served method ${method}`);
  }
  for (const [method, handler] of [...handlers]) {
    if (!SERVED_METHODS.includes(method)) throw new Error(`lineage.ts has no rule for the served method ${method}`);
    handlers.set(method, async (request, extra) => {
      const result = await handler({ ...request, params: read(request, extra) }, extra);
      return orderedResult(method, result as Record<string, unknown>);
    });
  }
  server.fallbackRequestHandler = async (request, extra) => {
    read(request, extra);
    throw new Error(`lineage.ts serves ${request.method}, which has no handler`);
  };
}

/** `params.arguments` out of the raw request line, with every number literal intact. */
function argumentsFrom(line: string): PyValue {
  try {
    const params = asDict(parseJsonHostDepth(line)).get('params');
    const args = params === undefined ? undefined : asDict(params).get('arguments');
    // `arguments: null` is no arguments (pydantic's `dict | None = None`, #147).
    return args === undefined || args.t === 'null' ? { t: 'dict', v: new Map() } : args;
  } catch {
    // Unreachable over a line the SDK already parsed; a re-parse failure must not be the
    // thing that decides a tool call, so it falls back to the parsed view.
    return { t: 'dict', v: new Map() };
  }
}
