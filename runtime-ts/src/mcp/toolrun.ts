/**
 * The one runner of the MCP tools, compiled to Python (`_generated/toolrun.py`).
 *
 * - The table `TOOLS` maps a tool's name to its handler. A family is a file under `tools/` that
 *   exports its `[name, handler]` pairs; it joins with one import line here and its name in
 *   `FAMILIES`. A family imports only TYPES from this file, so there is no import cycle.
 * - A handler gets the bound arguments (`ToolArgs`, an absent one is null) and the host
 *   (`ToolHost`: the memory, the state of this server, what only the runtime knows). It returns a
 *   `Decision`: the reply, what was decided, and the counts for the event log. It writes no record
 *   and adds no notice.
 * - The runner writes the event record, always from `outcome` and `detail`, never from the words
 *   of the reply. A handler that throws is recorded as `raised` by the host's `guarded`, because
 *   what counts as an exception differs per runtime. The degraded notice is added after the
 *   record, so it never moves one. An `outcome` of null means no record and no notice.
 * - Per runtime stay: the SDK registration, the check of the arguments, the wire, the clock and the
 *   facts of the process. `mcp/server.ts` and `bantamkit/_mcp_runner.py` build the host; values
 *   cross as `PyValue`, which keeps `1.0` apart from `1`.
 */
import { BantamError } from '../errors.js';
import type { DetailValue } from '../eventlog.js';
import type { Memory } from '../memory/component.js';
import { toJs, type PyValue } from '../pyjson.js';
import { JOB_TOOLS, type WorkflowPort } from './tools/jobtools.js';
import { MEMORY_TOOLS } from './tools/memorytools.js';
import { REPORT_TOOLS } from './tools/reporttools.js';
import { PLAIN_TOOLS } from './tools/plain.js';
import { STATE_TOOLS } from './tools/statetools.js';
import { shownJson, shownText, shownValue } from '../textutil.js';

/** What a handler decided. */
export interface Decision {
  /** A string is a text reply, a dict a structured one. */
  readonly reply: PyValue;
  /** The text reply is one JSON document, so the notice becomes its last key, not a paragraph. */
  readonly document?: boolean;
  readonly outcome: string | null;
  readonly detail?: Record<string, DetailValue>;
}

export interface ToolHost {
  readonly memory: Memory;
  /** Whether the event log is on: a count that costs a read is taken only then. */
  readonly logging: boolean;
  /** What a family keeps between two calls of one server; empty at the start. */
  readonly state: Map<string, unknown>;
  /** Runs `call`; what escapes from it is recorded as `raised` and goes on up unchanged. */
  readonly guarded: (tool: string, call: () => Decision) => Decision;
  readonly record: (tool: string, outcome: string, detail: Record<string, DetailValue>) => void;
  /** The degraded notice as of now, `''` for a healthy server. Asked on every call, never kept. */
  readonly notice: () => string;
  /** The answer of `build_identity`, a dict. */
  readonly identity: () => PyValue;
  /** The text of `bantamkit_status`. */
  readonly status: (detail: boolean) => string;
  /** The six workflow tools and what they are given (`tools/jobtools.ts`). */
  readonly workflow: WorkflowPort;
}

export type ToolHandler = (args: ToolArgs, host: ToolHost) => Decision;
export type ToolFamily = readonly (readonly [string, ToolHandler])[];

/** The arguments of one call, after the runtime checked and bound them. */
export class ToolArgs {
  private readonly bound: ReadonlyMap<string, PyValue>;

  constructor(bound: ReadonlyMap<string, PyValue>) {
    this.bound = bound;
  }

  /** The tagged value; null when the argument is absent. */
  raw(name: string): PyValue {
    return this.bound.get(name) ?? { t: 'null' };
  }

  /** The value as plain JavaScript, a dict as an object; `1.0` and `1` are the same here. */
  plain(name: string): unknown {
    return toJs(this.raw(name));
  }

  /** A required string. */
  text(name: string): string {
    return this.optionalText(name) ?? '';
  }

  /** null when absent; an empty string stays `''`. */
  optionalText(name: string): string | null {
    const value = this.raw(name);
    return value.t === 'str' ? value.v : null;
  }

  integer(name: string): number | null {
    const value = this.raw(name);
    return value.t === 'int' ? Number(value.v) : null;
  }

  flag(name: string): boolean | null {
    const value = this.raw(name);
    return value.t === 'bool' ? value.v : null;
  }

  /** A list of strings. */
  texts(name: string): string[] | null {
    const value = this.raw(name);
    return value.t === 'list' ? value.v.map((item) => (item.t === 'str' ? item.v : '')) : null;
  }
}

/**
 * The tools both servers advertise, in the order of `tools/list`; the five `shiftwork_*` names are
 * stubs (`RENAMED_TOOLS`). The order is part of the wire (`runtime-py/tests/data/
 * served-tool-surface.json`), so a new tool goes last. A name whose asset does not claim `mcp`
 * stops the server at startup (`fromManifest`). `bantamkit_read` and `repo_map` have a handler and
 * are not here (user ruling 2026-09-12, job50 I5): no caller used them, and every request carried
 * their descriptions. `tools/release/roster-probe.mjs` and `tools/conformance/npx-cold-start.mjs`
 * read this list as text.
 */
export const MCP_TOOLS = [
  'memory_save',
  'memory_recall',
  'validate_json',
  'shiftwork_clock_in',
  'shiftwork_clock_out',
  'shiftwork_status',
  'build_identity',
  'bantamkit_status',
  'memory_compact',
  'skill_audit',
  'memory_dream',
  'token_ledger',
  'work_plan',
  'shiftwork_plan',
  'memory_queries',
  'shiftwork_draft',
  'workflow_draft',
  'workflow_plan',
  'workflow_next',
  'workflow_complete',
  'workflow_status',
  'workflow_change',
] as const;

const FAMILIES: readonly ToolFamily[] = [PLAIN_TOOLS, MEMORY_TOOLS, REPORT_TOOLS, JOB_TOOLS, STATE_TOOLS];

const TOOLS: ReadonlyMap<string, ToolHandler> = new Map(FAMILIES.flat());

/** One call: the bound arguments in, the reply out, its event record written. */
export function answerTool(name: string, bound: ReadonlyMap<string, PyValue>, host: ToolHost): PyValue {
  const handler = TOOLS.get(name);
  if (handler === undefined) throw new BantamError(`Unknown tool: ${name}`);
  const decision = host.guarded(name, () => handler(new ToolArgs(bound), host));
  const document = decision.document === true;
  // what `validate_json` answers is about the caller's own text, and is handed back as it came
  // and a memory's text is held where it is put together, which keeps the body as it was saved
  const own = name === 'validate_json' || (name.startsWith('memory_') && decision.reply.t === 'str');
  const reply = own ? decision.reply : shownReply(decision.reply, document);
  if (decision.outcome === null) return reply;
  host.record(name, decision.outcome, decision.detail ?? {});
  return noted(reply, host.notice(), document);
}

/** A reply without hidden characters: a JSON text has them escaped, any other text a space. */
export function shownReply(reply: PyValue, document: boolean): PyValue {
  if (reply.t === 'str') return { t: 'str', v: document ? shownJson(reply.v) : shownText(reply.v) };
  return reply.t === 'dict' ? lifted(reply) : reply;
}

function lifted(value: PyValue): PyValue {
  if (value.t === 'str') return { t: 'str', v: shownValue(value.v) };
  if (value.t === 'list') return { t: 'list', v: value.v.map((item) => lifted(item)) };
  if (value.t !== 'dict') return value;
  const out = new Map<string, PyValue>();
  for (const [key, item] of value.v) out.set(shownValue(key), lifted(item));
  return { t: 'dict', v: out };
}

/** A reply with the degraded notice; the reply itself when the notice is empty. */
export function noted(reply: PyValue, notice: string, document: boolean = false): PyValue {
  if (notice === '') return reply;
  if (reply.t === 'dict') return notedDict(reply, notice);
  if (reply.t !== 'str') return reply;
  return { t: 'str', v: document ? notedDocument(reply.v, notice) : notedText(reply.v, notice) };
}

export function notedText(reply: string, notice: string): string {
  return notice === '' ? reply : `${reply}\n\n${notice}`;
}

/**
 * A structured reply has no margin to write in, so the notice is one reserved key, last. Every such
 * tool advertises `additionalProperties: true`, so a key that comes and goes is inside its contract.
 */
export function notedDict(reply: PyValue, notice: string): PyValue {
  if (notice === '' || reply.t !== 'dict') return reply;
  const out = new Map(reply.v);
  out.set('bantamkit_degraded', { t: 'str', v: notice });
  return { t: 'dict', v: out };
}

/**
 * A text that is one JSON document, indented by two and ending `\n}`: the key goes into the text, so
 * every byte before it is the healthy reply's (#124).
 */
export function notedDocument(reply: string, notice: string): string {
  if (notice === '') return reply;
  return `${reply.slice(0, -2)},\n  "bantamkit_degraded": ${JSON.stringify(notice)}\n}`;
}
