/**
 * The tools that answer a report about a directory: `skill_audit`, `repo_map`, `token_ledger`.
 * The first and the last answer one JSON document as text; `repo_map` answers prose.
 * `repo_map` is not served (job50 I5): its handler moves with the others so that the roster line
 * can come back without a second implementation.
 */
import { toolFailed } from '../../contract.js';
import { statSync } from '../../osfs.js';
import { asPyOSError } from '../../memory/pyfs.js';
import { PriceTableError } from '../../pricing.js';
import { fromJs, type PyValue } from '../../pyjson.js';
import { DEFAULT_BUDGET, repoMap, type RepoMap } from '../../repomap.js';
import { audit, SkillAuditError } from '../../skillaudit.js';
import { asJson, read as readLedger, TokenLedgerError } from '../../tokenledger.js';
import type { Decision, ToolArgs, ToolFamily } from '../toolrun.js';

/**
 * The last paragraph of every `repo_map` reply, refusal excepted: the build gate of the feature
 * was refuted by measurement, and the budget is bytes, not tokens.
 */
export const REPO_MAP_TAIL =
  'This is a precision pass, not a token saving: this feature\'s build gate was REFUTED ' +
  'by measurement — discovery is 0.114% of real prompt tokens, because 97.8% of the ' +
  'bill is cache_read — so a map does not make a session cheaper. What it buys is the ' +
  'right file found sooner.\n' +
  'The budget above is UTF-8 BYTES of listing, not tokens: neither runtime carries a ' +
  'model tokenizer and this tool will not pretend to one.';

/** What a listing says when there is nothing to list. */
export const REPO_MAP_EMPTY = '(nothing listed: no file under this root scanned into a definition)';

/** The codes `Path.exists` and `Path.is_dir` swallow; any other failure of the stat goes up. */
const NOT_HERE: ReadonlySet<string> = new Set(['ENOENT', 'ENOTDIR', 'EBADF', 'ELOOP']);

/** The `repo_map` reply. `budget` is the number as the client wrote it, which may pass 2^53. */
export function repoMapText(result: RepoMap, budget: string): string {
  const focus =
    result.focus.length > 0
      ? result.focus.join(', ')
      : '(none) — plain centrality over the whole tree';
  const head =
    `repo map: ${result.nodes} files scanned, ${result.definitions} definitions, ` +
    `${result.edges} edges.\n` +
    `focus: ${focus}\n` +
    `budget: ${budget} UTF-8 bytes; listing ${result.listingBytes} bytes; ` +
    `rendered ${result.filesRendered} files, ` +
    `${result.definitionsRendered} definitions.`;
  const body = result.text !== '' ? result.text : REPO_MAP_EMPTY;
  return `${head}\n\n${body}\n\n${REPO_MAP_TAIL}`;
}

function refused(tool: string, detail: unknown): Decision {
  return { reply: { t: 'str', v: toolFailed(tool, detail) }, outcome: 'refused' };
}

/** A count by name, the numbers exact; null when the argument is absent. */
function counts(value: PyValue): Map<string, bigint> | null {
  if (value.t !== 'dict') return null;
  const out = new Map<string, bigint>();
  for (const [key, count] of value.v) out.set(key, count.t === 'int' ? count.v : 0n);
  return out;
}

function texts(value: PyValue): Map<string, string> | null {
  if (value.t !== 'dict') return null;
  const out = new Map<string, string>();
  for (const [key, text] of value.v) out.set(key, text.t === 'str' ? text.v : '');
  return out;
}

function skillAudit(args: ToolArgs): Decision {
  const given = args.raw('budget');
  const options = {
    enabled: args.texts('enabled'),
    usage: counts(args.raw('usage')),
    check: args.optionalText('check') ?? 'all',
    budget: given.t === 'int' ? given.v : null,
    versions: texts(args.raw('versions')),
  };
  try {
    const result = audit(args.text('root'), options);
    return {
      reply: { t: 'str', v: result.asJson() },
      document: true,
      outcome: 'audited',
      detail: {
        skills: result.skills,
        bytes: result.catalogueBytes,
        findings: result.findings.length,
        omissions: result.omissions.length,
      },
    };
  } catch (e) {
    if (!(e instanceof SkillAuditError)) throw e;
    return refused('skill_audit', e);
  }
}

/** `root` as `pathlib.Path` spells it: no empty and no `.` segment. */
function pathText(root: string): string {
  const parts = root.split('/').filter((part, at) => part !== '.' && (part !== '' || at === 0));
  const joined = parts.join('/');
  if (joined !== '') return joined;
  return root.startsWith('/') ? '/' : '.';
}

/** Whether `path` is a directory; null when nothing is there. */
function isDirectory(path: string): boolean | null {
  if (path.includes('\0')) return null;
  try {
    return statSync(path).isDirectory();
  } catch (e) {
    const failure = asPyOSError(e, path);
    if (!NOT_HERE.has(failure.code)) throw failure;
    return null;
  }
}

/**
 * The argument checks are of the tool and not of `repoMap`, which answers an empty map for a root
 * that does not exist. The record holds counts only, never a path.
 */
function repoMapTool(args: ToolArgs): Decision {
  const root = args.text('root');
  const given = args.raw('budget');
  if (root === '') return refused('repo_map', 'root must not be empty; name the directory to map');
  if (given.t === 'int' && given.v < 0n) {
    return refused('repo_map', `budget must not be negative; got ${String(given.v)}`);
  }
  const base = pathText(root);
  const directory = isDirectory(base);
  if (directory === null) return refused('repo_map', `no such directory: ${root}`);
  if (!directory) return refused('repo_map', `${root} is a file, not a directory to map`);
  const budget = given.t === 'int' ? Number(given.v) : DEFAULT_BUDGET;
  const result = repoMap(base, { focus: args.texts('focus') ?? [], budget });
  const shown = given.t === 'int' ? String(given.v) : String(DEFAULT_BUDGET);
  return {
    reply: fromJs(repoMapText(result, shown)),
    outcome: 'mapped',
    detail: {
      definitions: result.definitions,
      edges: result.edges,
      files_rendered: result.filesRendered,
      listing_bytes: result.listingBytes,
      nodes: result.nodes,
    },
  };
}

/** The record holds four counts: no path and no token count. */
function tokenLedger(args: ToolArgs): Decision {
  try {
    const options = { model: args.optionalText('model'), prices: args.optionalText('prices') };
    const result = readLedger(args.text('root'), options);
    return {
      reply: { t: 'str', v: asJson(result) },
      document: true,
      outcome: 'read',
      detail: {
        transcripts: result.transcripts,
        lines: result.lines,
        requests: result.requests,
        sessions: result.sessions.length,
      },
    };
  } catch (e) {
    if (!(e instanceof TokenLedgerError) && !(e instanceof PriceTableError)) throw e;
    return refused('token_ledger', e);
  }
}

export const REPORT_TOOLS: ToolFamily = [
  ['skill_audit', skillAudit],
  ['repo_map', repoMapTool],
  ['token_ledger', tokenLedger],
];
