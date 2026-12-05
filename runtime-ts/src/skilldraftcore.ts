/**
 * The synchronous half of the skill drafter (#206 Task 6; #316 G6, J94-7): the bundle, the prompt,
 * the gate, the drafter configuration and the description tune's prompt and check. Split out of
 * `skilldraft.ts` statement for statement, so Node's answers do not move; `skilldraft.ts`
 * re-exports every name here and keeps the async half (the drafters, whose `ask` awaits the MCP
 * client or `client.ts`, and the X5 walks `draft` and `improve`, which await them).
 *
 * GENERATED FOR PYTHON. `tools/ts2py` compiles this module to
 * `runtime-py/src/bantamkit/_generated/skilldraftcore.py`, in the same call as G1-G6, and
 * `runtime-py/src/bantamkit/skilldraft.py` is the shim over it: it keeps the Python surface (the
 * `GateResult` and `DraftOutcome` dataclasses, tuples for `[system, user]`, `Path`s) and the
 * synchronous drafters and walks, as the G4 retention child keeps its awaited half in Node
 * (`storage/retentionmain.ts`). No `async`, `await` or `client.ts` is lowered.
 *
 * Every length is in CODE POINTS and every sort by code point, as Python's are.
 */
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { wellFormed } from './memory/factfile.js';
import { dumpJsonJs } from './pyjson.js';
import { cmpCodepoint, pyCut, pyRepr } from './pysem.js';
import { KIND_SHARED_PHRASE, auditRoots } from './skillaudit.js';
import type { LabelledRoot } from './skillaudit.js';
import {
  SKILL_FILE,
  SkillFileError,
  parseSkill,
  projectSkillsRoot,
  render,
  skillsRoot,
  validate,
} from './skillfile.js';
import type { SkillDoc } from './skillfile.js';
import { selectAdapter } from './skillhost.js';

export const EVIDENCE_PROMPT_CHARS = 500;
export const DRAFTS_LOG = 'skill-drafts.jsonl';
export const LLM_URL_ENV = 'BANTAMKIT_LLM_URL';
export const LLM_MODEL_ENV = 'BANTAMKIT_LLM_MODEL';
export const DRAFTER_SAMPLING = 'sampling';
export const DRAFTER_HOST = 'host agent';
export const DRAFTER_ENDPOINT = 'endpoint';

/** The directory the draft is audited under: a leading hyphen is no valid skill name. */
export const DRAFT_DIR = '-draft';

/** A "now" so far ahead that the gatherer's usage walk stats every transcript and reads none. */
const NO_USAGE_MS = Number.MAX_SAFE_INTEGER;

export const DRAFT_SYSTEM =
  'You turn evidence of repeated, successful work into one Agent Skill. ' +
  'You answer with the text of one SKILL.md file and nothing else.';

export const DRAFT_INSTRUCTIONS = [
  'Write one SKILL.md in the Agent Skills format (agentskills.io/specification) for the work in',
  "the evidence bundle below. The bundle holds a user's own requests, the tools used in order,",
  'the files touched, and whether each piece of work succeeded.',
  '',
  'The format:',
  '- Start with a frontmatter block between two lines of three hyphens, holding exactly two keys,',
  '  name and description. Leave metadata out: bantamkit adds it.',
  '- name: 1-64 characters of a-z, 0-9 and single inner hyphens, in action or gerund form, for',
  '  example fixing-windows-encoding. Never a generic word such as helper or utils.',
  '- description: at most 1024 characters, third person. What the skill does in half a',
  '  sentence, then Use when... with the words a user would type. No steps in the description:',
  '  an agent that reads a workflow there follows it and skips the body.',
  '- The body after the frontmatter is at most 500 lines, with these four sections in this order:',
  '  ## When to use',
  '  ## Steps',
  '  ## Pitfalls',
  '  ## Example',
  '- ## Steps is a numbered list. Every step cites at least one evidence id from the bundle in',
  '  square brackets, for example [job72/C3] or [s1a2b3c4#2].',
  "- ## Pitfalls names the mistakes in the bundle's pitfalls, each citing its evidence id.",
  '- Use only what the bundle holds. Never invent an evidence id, a file or a command.',
  '',
  'Answer with the SKILL.md text only: no preamble, no explanation, no code fence around it.',
].join('\n');

const ITEM = /^[ \t]{0,3}(?:[-*+]|[0-9]{1,9}[.)])(?:[ \t]|$)/;
// The `[` inside the class escaped and `\f\v` spelled `\x0c\x0b`: the same class (an identity
// escape without the u flag; the same two code units), in the syntax ts2py lowers.
const CITE = /\[([^\[\] \t\r\n\x0c\x0b]+)\](?!\()/g;
const HEADING_BREAK = /^#{1,2}(?:[ \t]|$)/;
const FENCE_OPEN = /^```[A-Za-z0-9_-]*[ \t]*\n/;
const EDGE_WS = /^[ \t\r\n]+|[ \t\r\n]+$/g;
const SAFE_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// --------------------------------------------------------------------------------- bundle

export interface EvidenceItem {
  id: string;
  paths: string[];
  prompt: string;
  signals: Record<string, boolean>;
  tools: string[];
}

export interface Bundle {
  cluster: string;
  evidence: EvidenceItem[];
  keywords: string[];
  level: string;
  pitfalls: { failure: string | null; id: string }[];
  steps: string[];
}

// `wellFormed` (each lone surrogate U+FFFD) was this module's own `clean`, the same replace by the
// same pattern (J94-7P: factfile's, whose adapter row answers a `str` with no surrogate as it is).
const str = (v: unknown): string => (typeof v === 'string' ? wellFormed(v) : '');
const strs = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').map((x) => wellFormed(x)) : [];
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function signals(v: unknown): Record<string, boolean> {
  if (!isObj(v)) return {};
  const out: Record<string, boolean> = {};
  for (const k of Object.keys(v).sort(cmpCodepoint)) {
    const x = v[k];
    if (typeof x === 'boolean') out[wellFormed(k)] = x;
  }
  return out;
}

/**
 * The evidence bundle for one proposals record, built from named fields only (X4). J94-7P: each
 * field is read once into a local the `typeof` test narrows (the same values for a record of data
 * properties, which every caller passes), so ts2py proves what it tests.
 */
export function bundle(cluster: Record<string, unknown>): Bundle {
  const evidence: EvidenceItem[] = [];
  const ev = cluster.evidence;
  for (const e of Array.isArray(ev) ? ev : []) {
    if (!isObj(e)) continue;
    // Cut on the raw text, then `wellFormed`: Python's `str[:n]` counts a lone surrogate as one.
    const raw = e.prompt;
    const cut = typeof raw === 'string' ? wellFormed(pyCut(raw, EVIDENCE_PROMPT_CHARS)) : '';
    evidence.push({
      id: str(e.id),
      paths: strs(e.paths),
      prompt: cut,
      signals: signals(e.signals),
      tools: strs(e.tools),
    });
  }
  const pitfalls: Bundle['pitfalls'] = [];
  const pf = cluster.pitfalls;
  for (const p of Array.isArray(pf) ? pf : []) {
    if (!isObj(p)) continue;
    const failure = p.failure;
    pitfalls.push({ failure: typeof failure === 'string' ? wellFormed(failure) : null, id: str(p.id) });
  }
  return {
    cluster: str(cluster.id),
    evidence,
    keywords: strs(cluster.keywords),
    level: str(cluster.level),
    pitfalls,
    steps: strs(cluster.steps),
  };
}

export function bundleJson(b: Bundle): string {
  return dumpJsonJs(b, { indent: 2, sortKeys: true, ensureAscii: false });
}

/** `[system, user]`: the exact two messages every drafter that drafts is sent. */
export function prompt(b: Bundle): [string, string] {
  return [DRAFT_SYSTEM, `${DRAFT_INSTRUCTIONS}\n\nThe evidence bundle:\n\n\`\`\`json\n${bundleJson(b)}\n\`\`\`\n`];
}

export function evidenceIds(b: Bundle): Set<string> {
  const ids = new Set<string>();
  for (const e of b.evidence) ids.add(e.id);
  for (const p of b.pitfalls) ids.add(p.id);
  ids.delete('');
  return ids;
}

/** The answer with surrounding blank space cut, and one code fence around it all removed. */
export function unfence(answer: string): string {
  let text = wellFormed(answer).split('\r\n').join('\n').replace(EDGE_WS, '');
  const m = FENCE_OPEN.exec(text);
  if (m !== null && text.endsWith('\n```')) {
    text = text.slice(m[0].length, text.length - '\n```'.length).replace(EDGE_WS, '');
  }
  return text;
}

// ----------------------------------------------------------------------------------- gate

export interface GateResult {
  ok: boolean;
  reasons: string[];
  doc: SkillDoc | null;
}

/** The `## Steps` items: list items, or every non-blank line when there is no list. */
function steps(body: string): string[] {
  const lines = body.split('\n');
  let section: string[] | null = null;
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i]!.replace(/[ \t]+$/, '') !== '## Steps') continue;
    section = [];
    for (const nxt of lines.slice(i + 1)) {
      if (HEADING_BREAK.test(nxt)) break;
      section.push(nxt);
    }
    break;
  }
  if (section === null || section.length === 0) return [];
  const items: string[] = [];
  let started = false;
  for (const line of section) {
    if (ITEM.test(line)) {
      items.push(line);
      started = true;
    } else if (started) {
      const last = items.length - 1;
      items[last] = `${items[last]!}\n${line}`;
    }
  }
  if (items.length > 0) return items;
  return section.filter((line) => line.replace(/^[ \t]+|[ \t]+$/g, '') !== '');
}

function citations(body: string, ids: Set<string>): string[] {
  const out: string[] = [];
  steps(body).forEach((item, i) => {
    const n = i + 1;
    const cited: string[] = [];
    // Each whole match is `[` + group 1 + `]`: group 1 is the match without its two brackets.
    for (const whole of item.match(CITE) ?? []) {
      const c = whole.slice(1, whole.length - 1);
      if (!cited.includes(c)) cited.push(c);
    }
    if (cited.length === 0) {
      out.push(`step ${n} cites no evidence id`);
      return;
    }
    for (const c of cited) if (!ids.has(c)) out.push(`step ${n} cites ${c}, which is not in the evidence`);
  });
  return out;
}

function real(p: string): string {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

function exists(p: string): boolean {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

function isDir(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** `[label, path]` of bantamkit's own skills roots: the project's, then the user's. */
function bantamkitRoots(home: string, cwd: string | null): [string, string][] {
  const candidates: [string, string][] = [];
  if (cwd !== null) candidates.push(['bantamkit-project', projectSkillsRoot(cwd)]);
  candidates.push(['bantamkit-user', skillsRoot(home)]);
  const seen = new Set<string>();
  const out: [string, string][] = [];
  for (const [label, p] of candidates) {
    const r = real(p);
    if (seen.has(r)) continue;
    seen.add(r);
    out.push([label, p]);
  }
  return out;
}

function collisions(
  name: string,
  hostRoots: readonly (readonly [string, string])[],
  own: readonly (readonly [string, string])[],
  itself: string | null = null,
): string[] {
  if (!SAFE_NAME.test(name)) return [];
  const out: string[] = [];
  for (const [label, root] of [...hostRoots, ...own]) {
    if (label === 'plugins') continue; // a plugin skill is namespaced `<plugin>:<name>`
    const target = path.join(root, name);
    if (itself !== null && real(target) === itself) continue; // the skill being improved, or a link to it
    if (exists(target)) out.push(`a skill named ${pyRepr(name)} already exists at ${target}`);
  }
  return out;
}

function shared(
  doc: SkillDoc,
  roots: readonly (readonly [string, string])[],
  enabled: readonly string[],
  versions: Record<string, string> | null,
  itself: string | null = null,
): string[] {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bantamkit-draft-'));
  let findings;
  try {
    const d = path.join(tmp, DRAFT_DIR);
    fs.mkdirSync(d);
    // What the installer would write, so a key the X9 shape drops cannot hide the draft.
    const text = render({ name: doc.name, description: doc.description, metadata: {}, body: '' });
    // The string written as UTF-8 is the bytes `Buffer.from(text, 'utf8')` was (a lone surrogate
    // U+FFFD either way), in the call shape ts2py lowers.
    fs.writeFileSync(path.join(d, SKILL_FILE), text, 'utf8');
    const labelled: LabelledRoot[] = [...roots, ['draft', tmp] as const].map(([label, p]) => ({ label, path: p }));
    findings = auditRoots(labelled, {
      enabled: [...enabled],
      check: 'phrase',
      versions: versions === null ? null : new Map(Object.entries(versions)),
    }).findings;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  const out: string[] = [];
  for (const f of findings) {
    if (f.kind !== KIND_SHARED_PHRASE || !f.skills.includes(DRAFT_DIR)) continue;
    for (const s of f.skills) {
      if (s !== DRAFT_DIR && s !== itself) out.push(`trigger phrase ${pyRepr(f.detail)} is shared with ${s}`);
    }
  }
  return out;
}

/** Every reason `text` may not be kept, in the fixed order; `ok` when there is none. */
/**
 * `own` is the directory of the installed skill `text` would become a new version of (Task 10a):
 * the reference's `gate` says what it leaves out.
 */
export function gate(text: string, b: Bundle, home: string, cwd: string | null, own: string | null = null): GateResult {
  // A lone surrogate is U+FFFD before any reader sees it (PyYAML refuses one raw).
  text = wellFormed(text);
  let doc: SkillDoc;
  try {
    doc = parseSkill(text);
  } catch (e) {
    if (e instanceof SkillFileError) return { ok: false, reasons: [e.message], doc: null };
    throw e;
  }
  const reasons = validate(doc);
  const gathered = selectAdapter(home).gather(home, cwd, NO_USAGE_MS);
  const hostRoots = gathered.roots;
  const ownRoots = bantamkitRoots(home, cwd);
  const itself = own !== null ? real(own) : null;
  reasons.push(...collisions(doc.name, hostRoots, ownRoots, itself));
  const audit = [...hostRoots, ...ownRoots.filter(([, p]) => isDir(p))];
  reasons.push(...shared(doc, audit, gathered.enabled, gathered.versions, itself !== null ? path.basename(itself) : null));
  reasons.push(...citations(doc.body, evidenceIds(b)));
  return { ok: reasons.length === 0, reasons, doc };
}

// --------------------------------------------------------------------- drafter configuration

/** `[url, model]` when `BANTAMKIT_LLM_URL` and `BANTAMKIT_LLM_MODEL` are both set. */
export function endpointConfig(): [string, string] | null {
  const url = (process.env[LLM_URL_ENV] ?? '').replace(EDGE_WS, '');
  const model = (process.env[LLM_MODEL_ENV] ?? '').replace(EDGE_WS, '');
  return url && model ? [url, model] : null;
}

/** Where the skill goes (X3/X7): the project's root for a project cluster with a top. */
export function targetRoot(cluster: Record<string, unknown>, home: string): string {
  const top = cluster.top;
  if (cluster.level === 'project' && typeof top === 'string' && top) return projectSkillsRoot(top);
  return skillsRoot(home);
}

/** `sampling` | `endpoint <model>` | `host agent`, for the status line. */
export function activeDrafter(sampling: boolean): string {
  if (sampling) return DRAFTER_SAMPLING;
  const cfg = endpointConfig();
  return cfg !== null ? `${DRAFTER_ENDPOINT} ${cfg[1]}` : DRAFTER_HOST;
}

// ---------------------------------------------------------------------------------- draft

export interface Handoff {
  bundle: Bundle;
  instructions: string;
  target: string;
}

export interface DraftOutcome {
  drafter: string | null;
  ok: boolean;
  text: string | null;
  reasons: string[];
  unreachable: string[];
  /** The host agent's hand-off; null for every other end. */
  handoff: Handoff | null;
}

export const draftsLog = (home: string): string => path.join(home, '.bantamkit', DRAFTS_LOG);

export function logLine(o: DraftOutcome, ts: string, cluster: string): Record<string, unknown> {
  return {
    ts,
    cluster,
    drafter: o.drafter,
    ok: o.ok,
    reasons: [...o.reasons],
    unreachable: [...o.unreachable],
  };
}

/** SHA-256 of the UTF-8 system message, a NUL, and the user message: the per-side literal. */
export function promptSha256(b: Bundle): string {
  const [system, user] = prompt(b);
  return createHash('sha256').update(Buffer.from(`${system}\0${user}`, 'utf8')).digest('hex');
}

// ---------------------------------------------------------------- improvement (Task 10b)
//
// The reference's design note: a drafter tunes a live skill's DESCRIPTION only; only the
// description of its answer is spliced into the skill bantamkit holds, and the result passes
// the same gate as a new skill (with `own`).

export const TUNE_NARROW = 'narrow';
export const TUNE_WIDEN = 'widen';
export const TUNE_KINDS: readonly string[] = [TUNE_NARROW, TUNE_WIDEN];

export const IMPROVE_SYSTEM =
  'You improve the description of one Agent Skill from evidence of how it was used. ' +
  'You answer with the text of one SKILL.md file and nothing else.';

export const IMPROVE_NARROW =
  'The skill below was put in front of sessions that did not use it: its description matches ' +
  'requests it does not serve. Rewrite its description so it names the work in the evidence ' +
  'more precisely, and drop the words that drew the other requests.';

export const IMPROVE_WIDEN =
  'Work the skill below covers was done without it: its description missed those requests. ' +
  'Rewrite its description so it also matches the words of the requests in the evidence.';

export const IMPROVE_TAIL =
  'Change only the description. Keep the name, the metadata and the body exactly as they are. ' +
  'The description stays at most 1024 characters, third person, ending with Use when... and ' +
  'no steps. Answer with the whole SKILL.md text only: no preamble, no explanation, no code ' +
  'fence around it.';

/** The reference's `improve_bundle`: the record's bundle plus an empty entry per cited id. */
export function improveBundle(cluster: Record<string, unknown> | null, clusterId: string, ids: readonly string[]): Bundle {
  const b: Bundle =
    cluster !== null
      ? bundle(cluster)
      : { cluster: wellFormed(clusterId), evidence: [], keywords: [], level: '', pitfalls: [], steps: [] };
  const have = evidenceIds(b);
  for (const i of ids) {
    if (typeof i !== 'string' || !i || have.has(wellFormed(i))) continue;
    have.add(wellFormed(i));
    b.evidence.push({ id: wellFormed(i), paths: [], prompt: '', signals: {}, tools: [] });
  }
  return b;
}

/** `[system, user]` for a description tune; `kinds` in `TUNE_KINDS` order. */
export function improvePrompt(
  kinds: readonly string[],
  skillText: string,
  b: Bundle,
  counts: Record<string, number>,
): [string, string] {
  const parts = kinds.includes(TUNE_NARROW) ? [IMPROVE_NARROW] : [];
  if (kinds.includes(TUNE_WIDEN)) parts.push(IMPROVE_WIDEN);
  parts.push(IMPROVE_TAIL);
  const c = (k: string): number => counts[k] ?? 0;
  const user =
    parts.join('\n\n') +
    `\n\nThe counts: ${c('injects')} injections, ${c('false_fires')} of them in a session ` +
    `that never used it; ${c('misses')} pieces of its work done without it.\n\n` +
    `The skill now:\n\n\`\`\`markdown\n${wellFormed(skillText)}\`\`\`\n\n` +
    `The evidence bundle:\n\n\`\`\`json\n${bundleJson(b)}\n\`\`\`\n`;
  return [IMPROVE_SYSTEM, user];
}

/** `skillText` with the description of `answer`; SkillFileError when it has none to take. */
export function spliceDescription(answer: string, skillText: string): string {
  const got = parseSkill(unfence(answer));
  const doc = parseSkill(wellFormed(skillText));
  return render({ name: doc.name, description: got.description, metadata: doc.metadata, body: doc.body });
}

/** `[spliced text, []]` when the answer's description, in the skill, passes the gate. */
export function improveCheck(
  answer: string,
  skillText: string,
  b: Bundle,
  home: string,
  cwd: string | null,
  own: string,
): [string | null, string[]] {
  let text: string;
  try {
    text = spliceDescription(answer, skillText);
  } catch (e) {
    if (e instanceof SkillFileError) return [null, [e.message]];
    throw e;
  }
  const g = gate(text, b, home, cwd, own);
  return [g.ok ? text : null, g.reasons];
}
