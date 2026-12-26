/**
 * What the MCP server offers besides running a tool: the tool list, the three prompts, the two
 * resource templates and their readers. Compiled to Python (`_generated/mcpsurface.py`).
 *
 * Each function takes a request's values and answers plain values: `{ result }`, or
 * `{ error: { code, message, data } }`. The SDK registration, sampling, the status report and the
 * home, folder and clock of the process stay per runtime (`mcp/server.ts`,
 * `bantamkit/_mcp_surface.py`).
 */
import { AssetNotFound, assetsRoot, loadSkill, loadToolAsset } from '../assets.js';
import { BantamError } from '../errors.js';
import { pyIsFile, pyReadText } from '../memory/pyfs.js';
import {
  ARGUMENTS,
  SKILL_PROPOSE_NAME,
  SKILL_PROPOSE_PROMPT_DESCRIPTION,
  SKILL_PROPOSE_PROMPT_TITLE,
} from '../skillproposecore.js';
import {
  renderReport,
  runLive,
  SKILL_AUDIT_NAME,
  SKILL_AUDIT_PROMPT_DESCRIPTION,
  SKILL_AUDIT_PROMPT_TAIL,
  SKILL_AUDIT_PROMPT_TITLE,
} from '../skillreport.js';

/** JSON-RPC's codes, as the reference uses them. */
const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;

export interface SurfaceError {
  readonly code: number;
  readonly message: string;
  readonly data: Record<string, string> | null;
}

export type Answer = { readonly result: Record<string, unknown> } | { readonly error: SurfaceError };

const refusal = (code: number, message: string, data: Record<string, string> | null): Answer => ({
  error: { code, message, data },
});

/** The status prompt as `mcp/status.ts` and `mcpserver.py` word it; `name` is the tool's too. */
export interface StatusWords {
  readonly name: string;
  readonly title: string;
  readonly description: string;
}

/** What `prompts/get` needs from the runtime. Each is asked only by the prompt that uses it. */
export interface PromptHost {
  readonly status: StatusWords;
  /** The text after the status report. */
  readonly statusTail: string;
  readonly statusReport: () => string;
  readonly home: () => string;
  readonly cwd: () => string | null;
  readonly now: () => string;
  /**
   * `skillproposecore.render` with this runtime's sampler. Sampling is per runtime, and offered
   * only to a client that declared it (R11).
   */
  readonly propose: (action: string | null, target: string | null, level: string | null) => Promise<string>;
}

/**
 * The advertisement for one tool, out of its manifest, with the surface checked.
 *
 * Key order is `annotations, description, inputSchema, name, outputSchema, title` because that
 * is the order the reference's wire carries a tool entry in (sorted), and the nested schemas keep
 * the manifest's own key order because both runtimes preserve insertion order in a JSON object.
 *
 * `output_schema` is advertised VERBATIM and is not derived from anything this file knows.
 * That includes `build_identity.json`'s `"title": "build_identity_toolDictOutput"`, which
 * leaks the Python closure name `build_identity_tool` into a Node server's advertisement.
 * IT IS REPRODUCED, NOT FIXED. The manifest is an asset, `build_identity` hashes every asset
 * byte, and changing it would move `assets_digest` — the one field that is supposed to be
 * comparable across the two runtimes.
 */
export function fromManifest(name: string): Record<string, unknown> {
  const asset = loadToolAsset(name);
  const surfaces = (asset['surfaces'] ?? []) as string[];
  if (!surfaces.includes('mcp')) {
    throw new BantamError(`tool asset '${name}' does not claim the mcp surface: ${quotedList(surfaces)}`);
  }
  // `title` and `annotations` (#182, job67) come from the asset like the description, and
  // land where the reference's sorted dump puts them: `annotations` first, `title` last. An
  // asset without them advertises neither key, as the reference's `None` does. The hints are
  // the asset's whatever the environment: the opt-in event log (`BANTAMKIT_EVENT_LOG`) is a
  // diagnostic, not a side effect a hint describes (user ruling (b) on #182 Q1, job67 J67-9).
  const hints = sortedAnnotations(asset);
  return {
    ...(hints === null ? {} : { annotations: hints }),
    description: asset['description'],
    inputSchema: asset['parameters'],
    name: asset['name'],
    outputSchema: asset['output_schema'],
    ...(asset['title'] === undefined ? {} : { title: asset['title'] }),
  };
}

/**
 * The asset's `annotations`, keys sorted as the reference's dump sorts them; `null` for an
 * asset that carries none. Nothing at runtime moves a hint (#182 Q1 ruling (b)).
 */
export function sortedAnnotations(asset: Record<string, unknown>): Record<string, unknown> | null {
  const raw = asset['annotations'] as Record<string, unknown> | undefined;
  if (raw === undefined) return null;
  return Object.fromEntries(Object.keys(raw).sort().map((k) => [k, raw[k]]));
}

/** Python's `repr` of a list of plain words. */
const quotedList = (words: string[]): string => `[${words.map((w) => `'${w}'`).join(', ')}]`;

/**
 * The answer of `prompts/list`. Key order is `arguments, description, name, title` because that
 * is the order the reference's `Prompt` model dumps in, and `wire` compares the raw bytes.
 */
export function promptList(status: StatusWords): Record<string, unknown> {
  return {
    prompts: [
      {
        // `arguments: []` is emitted, not omitted: the reference's model has a default of `[]`.
        arguments: [],
        description: status.description,
        name: status.name,
        title: status.title,
      },
      {
        // #205 Task 6: the skill audit, second because the reference registers it second.
        arguments: [],
        description: SKILL_AUDIT_PROMPT_DESCRIPTION,
        name: SKILL_AUDIT_NAME,
        title: SKILL_AUDIT_PROMPT_TITLE,
      },
      {
        // #206 Task 11: the skill proposals, third. Its three arguments are optional; each is
        // `description, name, required`, as the reference's `PromptArgument` dumps.
        arguments: ARGUMENTS.map(([name, description]) => ({ description, name, required: false })),
        description: SKILL_PROPOSE_PROMPT_DESCRIPTION,
        name: SKILL_PROPOSE_NAME,
        title: SKILL_PROPOSE_PROMPT_TITLE,
      },
    ],
  };
}

const userMessage = (description: string, text: string): Answer => ({
  result: { description, messages: [{ content: { text, type: 'text' }, role: 'user' }] },
});

/**
 * One `prompts/get`. It CARRIES THE ANSWER, not an instruction to go and get it: it runs
 * server-side, so the report is in the message the host inserts, true as of the moment asked.
 * `action`, `target` and `level` are `skill_propose`'s; the other two prompts read none.
 */
export async function getPrompt(
  name: string,
  action: string | null,
  target: string | null,
  level: string | null,
  host: PromptHost,
): Promise<Answer> {
  if (name === SKILL_PROPOSE_NAME) {
    // Acts NOW; a refusal is a sentence in the message, never an RPC error.
    const text = await host.propose(action, target, level);
    return userMessage(SKILL_PROPOSE_PROMPT_DESCRIPTION, text);
  }
  if (name === SKILL_AUDIT_NAME) {
    // Gathers and audits NOW; it never edits settings.json (K2), and its own switch does not
    // gate it (spec, Opt-out row: the command still works).
    const record = runLive(host.home(), host.cwd(), host.now());
    return userMessage(SKILL_AUDIT_PROMPT_DESCRIPTION, `${renderReport(record)}\n\n${SKILL_AUDIT_PROMPT_TAIL}`);
  }
  if (name === host.status.name) {
    return userMessage(host.status.description, `${host.statusReport()}\n\n${host.statusTail}`);
  }
  return refusal(INVALID_PARAMS, `Unknown prompt: ${name}`, null);
}

/**
 * The answer of `resources/templates/list`. `description: ""` is emitted, not omitted, and `name`
 * is the PYTHON FUNCTION NAME, which is why these read `skill_resource` and `rubric_resource`.
 */
export function resourceTemplates(): Record<string, unknown> {
  return {
    resourceTemplates: [
      { description: '', mimeType: 'text/plain', name: 'skill_resource', uriTemplate: 'bantamkit://skills/{name}' },
      { description: '', mimeType: 'text/plain', name: 'rubric_resource', uriTemplate: 'bantamkit://rubrics/{name}' },
    ],
  };
}

/**
 * `mcp`'s `ResourceTemplate.matches` for a template `<prefix>{name}`: the decoded name, or
 * `null` when the reference's resource manager would answer `Unknown resource` (#180).
 *
 * - `UriTemplate.match`: a URI past 65 536 code points is no match; the literal prefix must
 *   be there; a simple `{name}` stops at `/ ? # & ,`, so a tail holding any of them is no
 *   match. The empty tail matches.
 * - `urllib.parse.unquote`: `%XX` runs decoded as UTF-8 with replacement, so `%6Demory` IS
 *   `memory` and `..%2F..%2Fpackage` is `../../package`. A decoded BOM STAYS, as there.
 * - `ResourceSecurity`'s default policy on the decoded value: a NUL, a `..` that climbs
 *   above the start (`/` and `\` both separators), or an absolute path (`/x`, `\x`, `C:`).
 */
export function templateName(uri: string, prefix: string): string | null {
  if ([...uri].length > 65_536 || !uri.startsWith(prefix)) return null;
  const raw = uri.slice(prefix.length);
  if (/[/?#&,]/.test(raw)) return null;
  const name = raw.replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) =>
    new TextDecoder('utf-8', { ignoreBOM: true }).decode(
      Uint8Array.from(run.split('%').slice(1).map((h) => parseInt(h, 16))),
    ),
  );
  if (name.includes('\0') || climbs(name) || isAbsolutePath(name)) return null;
  return name;
}

/** `mcp.shared.path_security.contains_path_traversal`: does a `..` climb above the start? */
function climbs(value: string): boolean {
  let depth = 0;
  for (const part of value.replace(/\\/g, '/').split('/')) {
    if (part === '..') {
      depth -= 1;
      if (depth < 0) return true;
    } else if (part !== '' && part !== '.') depth += 1;
  }
  return false;
}

/** `mcp.shared.path_security.is_absolute_path`: POSIX, UNC/root-relative, or a drive letter. */
const isAbsolutePath = (value: string): boolean =>
  value !== '' && (value[0] === '/' || value[0] === '\\' || /^[A-Za-z]:/.test(value));

const contents = (uri: string, text: string): Answer => ({
  result: { contents: [{ mimeType: 'text/plain', text, uri }] },
});

/** What the reference's SDK answers when the reader of a template raised something unexpected. */
const readerFailed = (uri: string): Answer =>
  refusal(INTERNAL_ERROR, `Error creating resource from template ${uri}`, { uri });

/**
 * `bantamkit://skills/{name}`, the name already decoded.
 *
 * A skill that pairs with a tool is served on that tool's surfaces and no other. The pairing is
 * the one `filegraph.py` spells — `load_tool("file_graph")` beside `load_skill("file-graph")`,
 * the skill's name with `-` for `_`. `file-graph` is the eval agent's snippet telling it to call
 * `file_graph`, whose asset claims only `agent`; handing it to an MCP client names a tool
 * `tools/list` does not carry (job60 row 46). The `instructions` suite gates it.
 */
export function readSkill(name: string, uri: string): Answer {
  try {
    const paired = name.replace(/-/g, '_');
    let surfaces: string[] | null = null;
    try {
      surfaces = (loadToolAsset(paired)['surfaces'] ?? []) as string[];
    } catch (e) {
      if (!(e instanceof AssetNotFound)) throw e;
    }
    if (surfaces !== null && !surfaces.includes('mcp')) {
      return refusal(
        INTERNAL_ERROR,
        `skill asset ${name} is not served here: it pairs with tool ${paired}, whose asset claims surfaces ${quotedList(surfaces)}, not mcp`,
        { uri },
      );
    }
    try {
      return contents(uri, loadSkill(name));
    } catch (e) {
      if (!(e instanceof AssetNotFound)) throw e;
      return refusal(INTERNAL_ERROR, `unknown skill asset: ${name}`, { uri });
    }
  } catch {
    return readerFailed(uri);
  }
}

/** `bantamkit://rubrics/{name}`, the name already decoded. */
export function readRubric(name: string, uri: string): Answer {
  try {
    // Joined as TEXT: a lexical join folds `x/../y`, the reference's `Path / f"{name}.yaml"`
    // does not, so `x%2F..%2Fcode-quality` would read here and nothing there.
    const path = `${assetsRoot()}/rubrics/${name}.yaml`;
    if (!pyIsFile(path)) return refusal(INTERNAL_ERROR, `unknown rubric asset: ${name}`, { uri });
    return contents(uri, pyReadText(path));
  } catch {
    return readerFailed(uri);
  }
}

/** One `resources/read`: the template that takes the URI, or `Unknown resource` (#180). */
export function readResource(uri: string): Answer {
  const skill = templateName(uri, 'bantamkit://skills/');
  if (skill !== null) return readSkill(skill, uri);
  const rubric = templateName(uri, 'bantamkit://rubrics/');
  if (rubric !== null) return readRubric(rubric, uri);
  return refusal(INVALID_PARAMS, `Unknown resource: ${uri}`, { uri });
}
