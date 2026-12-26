/**
 * The skill audit as a record and a rendered report, with its disable proposals (#205). Port of
 * `runtime-py/src/bantamkit/skillreport.py`, whose docstring carries the contract;
 * `tools/conformance/suites/skill-host.mjs` compares the two (ops `record`, `render`, `propose`).
 *
 * THE DAILY RUN (Task 4): `daily` writes `~/.bantamkit/skill-audit.json` (`dumpIndex(record) + '\n'`,
 * temp-then-rename under `exclusive`), keeping the previous `surfaced` keys that are still findings;
 * `statusLine` is the `skill audit:` line of `bantamkit_status`, its `off; ` prefix reading
 * `BANTAMKIT_SKILL_AUDIT` (Amendment A3). Ops `daily`, `status`, `child` in the suite.
 *
 * THE SESSIONSTART LINE (Task 5): `sessionLine` names, in one line of at most `LINE_MAX_BYTES`
 * UTF-8 bytes, the surfaceable findings whose `surfaceKey` is not yet in `surfaced`, then adds
 * those keys, so nothing repeats; with nothing new it returns null and writes nothing. Op `line`.
 * `BANTAMKIT_SKILL_AUDIT=off` silences it too: null and no write, even over an older record that
 * still holds unseen findings (orchestrator ruling, job73 A6).
 *
 * THE PROMPT (Task 6): `skill_audit`, the second MCP prompt, answers
 * `renderReport(runLive(home, cwd, now)) + '\n\n' + SKILL_AUDIT_PROMPT_TAIL` as one user message.
 *
 * #206'S SKILLS (spec Component 7, job73 C15): `runLive` audits bantamkit's own skills roots too
 * (`bantamkit-project`, `bantamkit-user`), after `plugins` and before the host's `project` and
 * `user`; the record gains `generated` (counted skills whose metadata carries a
 * `bantamkit-generated-by` string) and `layer` (counted skills in a bantamkit root no host root
 * links to: not in `catalogue_bytes`, never `never-invoked`). The reference's docstring says why.
 * The status line's skill count includes the layer and its bytes do not, so with a layer it says
 * so: `6 skills (3 in bantamkit's [skill] layer only, not in the bytes)` (#245, #234 C15).
 *
 * K2: it REPORTS and PROPOSES a `settings.json` diff; it never edits the file — nothing here
 * opens a file for writing. A plugin is proposed only when usage is present, the transcripts span
 * at least `USAGE_DAYS` days, and every one of its counted skills had zero calls. Skills outside
 * a plugin are reported and never proposed.
 *
 * THE POINTS A PORT GETS WRONG, each held here: every list is sorted by code point
 * (`cmpCodepoint`), never `localeCompare`; the settings file is decoded with a FATAL decoder
 * that keeps a leading U+FEFF, as Python's strict `decode("utf-8")` does; `str.partition(':')`
 * is the FIRST colon; `strip(" \t")` strips spaces and tabs only.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

import { cmpCodepoint, pyRstripChars, pyStripChars } from './pysem.js';
import { readRegular } from './regularfile.js';
import { auditRoots, KIND_NEVER_INVOKED, scanRoots } from './skillaudit.js';
import type { FindingDict, LabelledRoot, OmissionDict, ScannedSkill } from './skillaudit.js';
import { parseSkill } from './skillfile.js';
import { Gathered, HOST_NONE, selectAdapter, USAGE_DAYS } from './skillhost.js';
import type { UsageSummary } from './skillhost.js';
import { dumpIndex } from './storage/hotindex.js';
import { exclusive } from './storage/lock.js';
import { auditEnabled, parseNow } from './storage/retention.js';
import { replaceFile } from './storage/tempfile.js';
import { oneLine } from './textutil.js';

export const STATE_NAME = 'skill-audit.json';
export const STATE_VERSION = 1;
export const NO_ROOTS = 'no skill directory was found for this host';
export const GATHER_FAILED = 'the gather failed';
export const NOT_APPLIED = 'NOT applied; bantamkit never edits settings.json';
/** Component 7 (#206): the labels of bantamkit's own skills roots, and the stamp of a skill it wrote. */
export const OWN_PROJECT = 'bantamkit-project';
export const OWN_USER = 'bantamkit-user';
export const GENERATED_KEY = 'bantamkit-generated-by';
const HOST_LOCAL = ['project', 'user'];
/** Keys read through a binding: `unreadable` and `count` are method names crabpot will not read as a value. */
const UNREADABLE = 'unreadable';
const COUNT = 'count';

/** The `skill_audit` MCP prompt (#205 Task 6), a PERSON's command; both servers serve these bytes. */
export const SKILL_AUDIT_NAME = 'skill_audit';
export const SKILL_AUDIT_PROMPT_TITLE = 'bantamkit skill audit';
export const SKILL_AUDIT_PROMPT_DESCRIPTION =
  'Audit the skills this host loads: catalogue bytes, shared trigger phrases, malformed ' +
  'frontmatter and, where the host keeps transcripts, skills with no call in 30 days. Inserts ' +
  'the report and a proposed settings.json change that is never applied for you.';
export const SKILL_AUDIT_PROMPT_TAIL =
  'Show me this report as it stands. Do not edit settings.json yourself; if a change is ' +
  'proposed above, ask me before applying it.';

export interface Proposal {
  plugin: string;
  file: string;
  line: number | null;
  before: string | null;
  after: string | null;
  skills: string[];
}

export interface AuditRecord {
  version: number;
  ts: string;
  host: string;
  roots: [string, string][];
  skills: number;
  catalogue_bytes: number;
  findings: FindingDict[];
  omissions: OmissionDict[];
  usage: UsageSummary | null;
  proposals: Proposal[];
  surfaced: string[];
  /** Component 7: present only when a bantamkit-written or `[skill]`-layer skill was counted. */
  generated?: string[];
  layer?: string[];
}

export interface ErrorRecord {
  version: number;
  ts: string;
  host: string;
  error: string;
  surfaced: string[];
}

export type SkillRecord = AuditRecord | ErrorRecord;

const plural = (count: number, word: string): string => (count === 1 ? `${count} ${word}` : `${count} ${word}s`);

/**
 * The line of `file` that switches `plugin` on, and that line switched off: the first line
 * AFTER the one naming `"enabledPlugins"` that is exactly `<ws>"<plugin>"<ws>:<ws>true<ws>[,]<ws>`
 * (a trailing `\r` dropped). Anything else is "not located". Read-only.
 */
function locate(file: string, plugin: string): [number | null, string | null, string | null] {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readRegular(file));
  } catch {
    return [null, null, null];
  }
  let armed = false;
  const raws = text.split('\n');
  for (let i = 0; i < raws.length; i += 1) {
    const raw = raws[i]!;
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (!armed) {
      armed = line.includes('"enabledPlugins"');
      continue;
    }
    const colon = line.indexOf(':');
    if (colon < 0 || pyStripChars(line.slice(0, colon), ' \t') !== `"${plugin}"`) continue;
    if (pyRstripChars(pyRstripChars(pyStripChars(line.slice(colon + 1), ' \t'), ','), ' \t') !== 'true') continue;
    const at = line.lastIndexOf('true');
    return [i + 1, line, line.slice(0, at) + 'false' + line.slice(at + 4)];
  }
  return [null, null, null];
}

const pluginId = (s: ScannedSkill): string => `${s.plugin}@${s.marketplace}`;

/**
 * The plugins to switch off, each with the settings line that would do it. `found` is
 * `scanRoots`' answer; `sources` maps an enabled plugin id to the settings file its `true` won in.
 */
export function propose(
  found: readonly ScannedSkill[],
  usage: ReadonlyMap<string, number> | null,
  spanDays: number,
  sources: Readonly<Record<string, string>>,
): Proposal[] {
  if (usage === null || spanDays < USAGE_DAYS) return [];
  const plugins = new Map<string, Set<string>>();
  for (const s of found) {
    if (s.omitted === null && s.plugin !== '') {
      const pid = pluginId(s);
      if (!plugins.has(pid)) plugins.set(pid, new Set());
      plugins.get(pid)!.add(s.id);
    }
  }
  const out: Proposal[] = [];
  for (const pid of [...plugins.keys()].sort(cmpCodepoint)) {
    const ids = [...plugins.get(pid)!].sort(cmpCodepoint);
    if (ids.some((i) => (usage.get(i) ?? 0) > 0)) continue;
    if (!Object.hasOwn(sources, pid)) continue;
    const file = sources[pid]!;
    const [line, before, after] = locate(file, pid);
    out.push({ plugin: pid, file, line, before, after, skills: ids });
  }
  return out;
}

const errorRecord = (now: string, host: string, error: string): ErrorRecord => ({
  version: STATE_VERSION,
  ts: now,
  host,
  error,
  surfaced: [],
});

/** The stored record (`skill-audit.json`, written by the daily run), or its error form. */
const realOr = (p: string): string | null => {
  try {
    return fs.realpathSync(p);
  } catch {
    return null;
  }
};
const isDir = (p: string): boolean => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};
const isLink = (p: string): boolean => {
  try {
    return fs.lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
};

/** bantamkit's skills roots that exist: `<cwd>/.bantamkit/skills`, then `~/.bantamkit/skills`; a
 * root whose real path was already listed is left out (a cwd at the home). */
export function ownRoots(home: string, cwd: string | null): [string, string][] {
  const candidates: [string, string][] = [];
  if (cwd !== null) candidates.push([OWN_PROJECT, path.join(cwd, '.bantamkit', 'skills')]);
  candidates.push([OWN_USER, path.join(home, '.bantamkit', 'skills')]);
  const out: [string, string][] = [];
  const seen = new Set<string>();
  for (const [label, p] of candidates) {
    const real = isDir(p) ? realOr(p) : null;
    if (real === null || seen.has(real)) continue;
    seen.add(real);
    out.push([label, p]);
  }
  return out;
}

/** Whether the `SKILL.md` at `file` carries a `bantamkit-generated-by` string; any failure is false. */
function stamped(file: string): boolean {
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readRegular(file));
    const value = parseSkill(text).metadata[GENERATED_KEY];
    return typeof value === 'string' && value !== '';
  } catch {
    return false; // unreadable, not UTF-8 or not an X9 shape: the audit already reports it
  }
}

/** Whether a host root holds `directory` as a symlink whose real path is `real`. */
function linkedFrom(host: readonly string[], directory: string, real: string | null): boolean {
  for (const r of host) {
    const p = path.join(r, directory);
    if (isLink(p) && real !== null && realOr(p) === real) return true;
  }
  return false;
}

/** `[generated ids, layer ids, layer bytes]` over the counted skills outside a plugin. */
function ownership(found: readonly ScannedSkill[], roots: [string, string][]): [string[], string[], number] {
  const where = new Map(roots);
  const host = HOST_LOCAL.filter((l) => where.has(l)).map((l) => where.get(l)!);
  const generated = new Set<string>();
  const layer = new Set<string>();
  let layerBytes = 0;
  for (const s of found) {
    if (s.omitted !== null || s.plugin !== '') continue;
    const slash = s.relpath.indexOf('/');
    const label = s.relpath.slice(0, slash);
    const file = path.join(where.get(label)!, s.relpath.slice(slash + 1));
    if (stamped(file)) generated.add(s.id);
    if (label !== OWN_PROJECT && label !== OWN_USER) continue;
    const linked = linkedFrom(host, s.directory, realOr(path.dirname(file)));
    if (!linked) {
      layer.add(s.id);
      layerBytes += s.bytes;
    }
  }
  return [[...generated].sort(cmpCodepoint), [...layer].sort(cmpCodepoint), layerBytes];
}

/**
 * The stored record (`skill-audit.json`, written by the daily run), or its error form. `own` is
 * `ownRoots(home, cwd)`: bantamkit's skills roots, audited after the plugins and before the
 * host's project and user roots (Component 7).
 */
export function buildRecord(g: Gathered, now: string, own: [string, string][] = []): SkillRecord {
  const hostRoots: [string, string][] = g.roots.map(([l, p]) => [l, p]);
  const all: [string, string][] = [...hostRoots.filter(([l]) => l === 'plugins'), ...own, ...hostRoots.filter(([l]) => l !== 'plugins')];
  if (all.length === 0) return errorRecord(now, g.host, NO_ROOTS);
  const roots: LabelledRoot[] = all.map(([label, path]) => ({ label, path }));
  const counts = g.usage === null ? null : g.usage.counts;
  const versions = g.versions === null ? null : new Map(Object.entries(g.versions));
  const found = scanRoots(roots, [...g.enabled], versions);
  const result = auditRoots(roots, { enabled: [...g.enabled], usage: counts, versions });
  const span = g.usage === null ? 0 : g.usage.spanDays;
  const [generated, layer, layerBytes] = ownership(found, all);
  const findings = result.findings
    .map((f) => f.asDict())
    .filter((f) => !(f.kind === KIND_NEVER_INVOKED && f.skills.length > 0 && layer.includes(f.skills[0]!)));
  const record: AuditRecord = {
    version: STATE_VERSION,
    ts: now,
    host: g.host,
    roots: all,
    skills: result.skills,
    catalogue_bytes: result.catalogueBytes - layerBytes,
    findings,
    omissions: result.omissions.map((o) => o.asDict()),
    usage: g.usage === null ? null : g.usage.summary(),
    proposals: propose(found, counts, span, g.sources),
    surfaced: [],
  };
  if (generated.length > 0 || layer.length > 0) {
    record.generated = generated;
    record.layer = layer;
  }
  return record;
}

/**
 * Gather and audit now. Never throws: a failure is the error record (spec, "Gather fails"). `select`
 * picks the host's usage adapter; a test hands in one that fails.
 */
export function runLive(home: string, cwd: string | null, now: string, select: typeof selectAdapter = selectAdapter): SkillRecord {
  let host = HOST_NONE;
  try {
    const adapter = select(home);
    host = adapter.host;
    return buildRecord(adapter.gather(home, cwd, parseNow(now)), now, ownRoots(home, cwd));
  } catch {
    // The report says it failed; no hook or tool fails.
    return errorRecord(now, host, GATHER_FAILED);
  }
}

function diffLines(record: AuditRecord): string[] {
  const usage = record.usage;
  const props = record.proposals;
  if (usage === null) {
    return [
      'proposed change: none — this host has no usage adapter, so no skill is called never-invoked and nothing is proposed',
    ];
  }
  if (usage.span_days < USAGE_DAYS) {
    return [`proposed change: none — the transcripts span ${usage.span_days} days; a change needs ${USAGE_DAYS}`];
  }
  if (props.length === 0) {
    return [`proposed change: none — no enabled plugin has every skill at 0 calls over ${USAGE_DAYS} days`];
  }
  const out = [`proposed change — ${NOT_APPLIED}:`];
  for (const file of [...new Set(props.map((p) => p.file))].sort(cmpCodepoint)) {
    const mine = props.filter((p) => p.file === file);
    const located = mine
      .filter((p) => p.line !== null)
      .sort((x, y) => x.line! - y.line! || cmpCodepoint(x.plugin, y.plugin));
    if (located.length > 0) {
      out.push(`--- ${file}`, `+++ ${file}`);
      for (const p of located) out.push(`@@ -${p.line} +${p.line} @@`, `-${p.before}`, `+${p.after}`);
    }
    for (const p of mine.filter((q) => q.line === null).sort((x, y) => cmpCodepoint(x.plugin, y.plugin))) {
      out.push(`set enabledPlugins["${p.plugin}"] to false in ${file} (the line could not be located)`);
    }
  }
  for (const p of [...props].sort((x, y) => cmpCodepoint(x.plugin, y.plugin))) {
    out.push(`${p.plugin}: every skill had 0 calls in ${USAGE_DAYS} days — ${p.skills.join(', ')}`);
  }
  out.push('edit the lines yourself, or save the hunks to a file and run `git apply --unidiff-zero <file>` from `/` (the paths are absolute)');
  return out;
}

/** The report a person reads: the prompt's body, byte-identical across runtimes. */
export function renderReport(record: SkillRecord): string {
  if ('error' in record) {
    return `skill audit — could not run: ${oneLine(record.error)}. The \`skill_audit\` tool still audits any directory you name as \`root\`.`;
  }
  // The severities counted without a `Map` (J94-9P): a `Map` key is SameValueZero, which is `===`
  // for a string, and only these three keys are read back. Each severity is read once. The loop
  // keeps its spelling, so V8 names the same expression when `findings` is not iterable.
  let high = 0;
  let medium = 0;
  let low = 0;
  for (const f of record.findings) {
    const s = f.severity;
    if (s === 'high') high += 1;
    else if (s === 'medium') medium += 1;
    else if (s === 'low') low += 1;
  }
  const lines = [
    `skill audit — ${record.host}, ${plural(record.skills, 'skill')}, ${record.catalogue_bytes} catalogue bytes`,
    'roots: ' + record.roots.map(([label, path]) => `${label} ${path}`).join('; '),
  ];
  const usage = record.usage;
  if (usage === null) {
    lines.push('usage: none — this host has no usage adapter');
  } else {
    lines.push(
      `usage: ${plural(usage.calls, 'skill call')} over ${usage.span_days} days in ` +
        `${plural(usage.transcripts, 'transcript')} (${usage[UNREADABLE]} unreadable, ` +
        `${usage.skipped_lines} lines skipped)`,
    );
  }
  const generated = record.generated ?? [];
  const layer = record.layer ?? [];
  lines.push(`findings: ${high} high, ${medium} medium, ${low} low`);
  // Each finding's line (J94-9P): its fields read once, in the order the template read them
  // (`skills`, then `severity`, `kind`, `detail`). `marked` is `generated` as a `Set` when it is an
  // array (`includes` and `Set.has` both compare by SameValueZero). A `skills` that is no array
  // takes the `.map` as it was spelled, so it throws as it did, V8's message naming `f.skills.map`.
  const marked = Array.isArray(generated) ? new Set<string>(generated) : null;
  for (const f of record.findings) {
    const skills = f.skills;
    const named: string[] = Array.isArray(skills)
      ? []
      : f.skills.map((s) => (generated.includes(s) ? `${s} (generated)` : s));
    if (Array.isArray(skills)) {
      for (const s of skills) {
        if (marked !== null ? marked.has(s) : generated.includes(s)) named.push(`${s} (generated)`);
        else named.push(s);
      }
    }
    const who = named.length > 0 ? named.join(', ') : 'the catalogue';
    // `${x}` of each field in the template's order; a string is its own `${x}`.
    const severity = f.severity;
    const sv = typeof severity === 'string' ? severity : `${severity}`;
    const kind = f.kind;
    const kd = typeof kind === 'string' ? kind : `${kind}`;
    const detail = f.detail;
    const dt = typeof detail === 'string' ? detail : `${detail}`;
    lines.push(`- ${sv} ${kd}: ${who} — ${dt}`);
  }
  // An array is joined as a copy the compiler proves an array (the same elements; J94-9P).
  if (generated.length > 0) {
    lines.push(
      `generated by bantamkit (${GENERATED_KEY}): ${generated.length} — ${Array.isArray(generated) ? [...generated].join(', ') : (generated as string[]).join(', ')}`,
    );
  }
  if (layer.length > 0) {
    lines.push(
      `in bantamkit's [skill] layer only, so not in the catalogue bytes and never called never-invoked: ${layer.length} — ${Array.isArray(layer) ? [...layer].join(', ') : (layer as string[]).join(', ')}`,
    );
  }
  if (record.omissions.length > 0) {
    lines.push('omissions: ' + record.omissions.map((o) => `${o.subject} ${o[COUNT]} (${o.size} bytes)`).join('; '));
  }
  lines.push(...diffLines(record));
  return lines.map((line) => oneLine(line)).join('\n');
}

// ------------------------------------------------------------------------- the daily run

export function statePath(home: string): string {
  return path.join(home, '.bantamkit', STATE_NAME);
}

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
/** `xs.every(isRecord)` of an array, one loop (no array `readState` sees has a hole; J94-9P). */
function allRecords(xs: readonly unknown[]): boolean {
  for (const v of xs) {
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  }
  return true;
}
/** Python's `_is_int`: a whole number a JS number holds exactly; `true` is not one. */
const isInt = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= -Number.MAX_SAFE_INTEGER && v <= Number.MAX_SAFE_INTEGER;

/**
 * The stored record, or null: missing, unreadable, not JSON, `version !== 1`, or a shape the
 * status line cannot print. A null is recomputed by the next day's run. The bytes are decoded
 * with a FATAL decoder that keeps a leading U+FEFF, so a BOM is refused, as Python refuses it.
 */
export function readState(home: string): SkillRecord | null {
  let doc: unknown;
  try {
    doc = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(fs.readFileSync(statePath(home))));
  } catch {
    return null;
  }
  if (!isRecord(doc) || !isInt(doc['version']) || doc['version'] !== STATE_VERSION) return null;
  if (typeof doc['ts'] !== 'string' || typeof doc['host'] !== 'string') return null;
  const surfaced = doc['surfaced'];
  if (!Array.isArray(surfaced) || !surfaced.every((s) => typeof s === 'string')) return null;
  if (Object.hasOwn(doc, 'error')) return typeof doc['error'] === 'string' ? (doc as unknown as ErrorRecord) : null;
  const findings = doc['findings'];
  const usage = doc['usage'];
  const ok =
    isInt(doc['skills']) &&
    isInt(doc['catalogue_bytes']) &&
    Array.isArray(findings) &&
    allRecords(findings) &&
    Array.isArray(doc['proposals']) &&
    Array.isArray(doc['roots']) &&
    Array.isArray(doc['omissions']) &&
    (usage === null || (isRecord(usage) && isInt(usage['span_days'])));
  return ok ? (doc as unknown as AuditRecord) : null;
}

/** `kind<TAB>skills,joined<TAB>detail`: what `surfaced` remembers was already shown. */
export function surfaceKey(finding: FindingDict | Record<string, unknown>): string {
  const f = finding as Record<string, unknown>;
  // `skills` read once, and joined as a copy the compiler proves an array (the same elements;
  // J94-9P); `kind` and `detail` in the template's order, a string its own `String(x)`.
  const list = f['skills'];
  const skills = Array.isArray(list) ? [...(list as unknown[])].join(',') : '';
  const kind = f['kind'];
  const kd = typeof kind === 'string' ? kind : String(kind ?? 'None');
  const detail = f['detail'];
  const dt = typeof detail === 'string' ? detail : String(detail ?? 'None');
  return kd + '\t' + skills + '\t' + dt;
}

function writeRecord(p: string, record: SkillRecord): void {
  replaceFile(p, `${dumpIndex(record)}\n`);
}

/** The once-a-day run the Retention child makes (K1). Silent; never throws. */
export function daily(home: string, cwd: string | null, now: string): void {
  try {
    const record = runLive(home, cwd, now);
    const p = statePath(home);
    exclusive(p, (held) => {
      if (!held) return;
      const prev = readState(home);
      if (prev !== null && !('error' in record)) {
        const keys = new Set(record.findings.map((f) => surfaceKey(f)));
        record.surfaced = prev.surfaced.filter((k) => keys.has(k)).sort(cmpCodepoint);
      }
      writeRecord(p, record);
    });
  } catch {
    /* recomputed at the next day's run */
  }
}

/**
 * The status line's split (#245, #234 C15): `skills` counts the `layer` skills and
 * `catalogue_bytes` does not, so a line naming both says how many of the first are not in the
 * second. Empty when there is no layer, or when `layer` is not an array (a hand edit).
 */
function layerSplit(record: { layer?: unknown }): string {
  const layer = record.layer;
  if (!Array.isArray(layer) || layer.length === 0) return '';
  return ` (${layer.length} in bantamkit's [skill] layer only, not in the bytes)`;
}

/** The `skill audit:` line of `bantamkit_status`. Never throws. */
export function statusLine(home: string): string {
  const prefix = auditEnabled() ? '' : 'off; ';
  const unreadable = `skill audit: ${prefix}the last record is unreadable; the next run recomputes it`;
  try {
    let exists = true;
    try {
      fs.lstatSync(statePath(home));
    } catch {
      exists = false;
    }
    if (!exists) return `skill audit: ${prefix}never ran; usage adapter ${selectAdapter(home).host}`;
    const record = readState(home);
    if (record === null) return unreadable;
    if ('error' in record) return `skill audit: ${prefix}last ran ${record.ts}; no report — ${record.error}`;
    let high = 0;
    let medium = 0;
    let low = 0;
    for (const f of record.findings) {
      const s = f.severity;
      if (s === 'high') high += 1;
      else if (s === 'medium') medium += 1;
      else if (s === 'low') low += 1;
    }
    const usage = record.usage;
    const clause =
      usage === null
        ? `usage: none — ${record.host} has no usage adapter, so nothing is called never-invoked`
        : usage.span_days < USAGE_DAYS
          ? `usage over ${usage.span_days} days (a proposed change needs ${USAGE_DAYS})`
          : `usage over ${USAGE_DAYS} days; ${plural(record.proposals.length, 'change')} proposed`;
    return (
      `skill audit: ${prefix}last ran ${record.ts} on ${record.host}; ` +
      `${plural(record.skills, 'skill')}${layerSplit(record)}, ${record.catalogue_bytes} catalogue bytes; ` +
      `findings ${high} high, ${medium} medium, ${low} low; ${clause}`
    );
  } catch {
    return unreadable;
  }
}

// --------------------------------------------------------------------- the SessionStart line

export const LINE_MAX_BYTES = 200;
export const COMMAND = '/mcp__bantamkit__skill_audit';
const TAIL = ` — ${COMMAND} has the report.`;
const ELLIPSIS = '…';
const bytes = (text: string): number => Buffer.byteLength(text, 'utf8');

/** The longest prefix of whole code points that fits `room` bytes with the ellipsis. */
function clip(text: string, room: number): string {
  let out = '';
  for (const ch of text) {
    if (bytes(out + ch) + bytes(ELLIPSIS) > room) break;
    out += ch;
  }
  return out + ELLIPSIS;
}

/** Python's `_well_formed`: a finding the line can name and `surfaced` can key. */
function wellFormed(f: Record<string, unknown>): boolean {
  const skills = f['skills'];
  return (
    typeof f['kind'] === 'string' &&
    typeof f['detail'] === 'string' &&
    Array.isArray(skills) &&
    skills.every((s) => typeof s === 'string')
  );
}

/** Every `high` finding, and `never-invoked` only once usage spans `USAGE_DAYS` days. Record order. */
export function surfaceable(record: AuditRecord): FindingDict[] {
  const usage = record.usage;
  const longEnough = isRecord(usage) && (usage.span_days ?? 0) >= USAGE_DAYS;
  const findings = record.findings;
  if (!Array.isArray(findings)) {
    return record.findings.filter((f) => {
      const d = f as unknown as Record<string, unknown>;
      return wellFormed(d) && (d['severity'] === 'high' || (d['kind'] === 'never-invoked' && longEnough));
    });
  }
  // The filter above as one loop over an array (J94-9P): `wellFormed`'s reads in its order
  // (`skills`, `kind`, `detail`), then `severity`; `kind` is read once.
  const out: FindingDict[] = [];
  for (const f of findings) {
    const d = f as unknown as Record<string, unknown>;
    const skills = d['skills'];
    const kind = d['kind'];
    if (typeof kind !== 'string' || typeof d['detail'] !== 'string') continue;
    if (!Array.isArray(skills) || !skills.every((s) => typeof s === 'string')) continue;
    if (d['severity'] === 'high' || (kind === 'never-invoked' && longEnough)) out.push(f);
  }
  return out;
}

function item(f: FindingDict): string {
  if (f.kind === 'never-invoked' && f.skills.length) return `${f.skills[0]} ${USAGE_DAYS} days without a call`;
  return `${f.kind}: ${f.skills.length ? f.skills.join(', ') : f.detail}`;
}

/** Python's `render_line`: whole items while they fit; a first item that cannot is clipped. */
export function renderLine(items: string[]): string {
  const head = `[bantamkit] skill audit: ${items.length} new — `;
  const room = LINE_MAX_BYTES - bytes(head) - bytes(TAIL);
  let body = '';
  for (const [i, it] of items.entries()) {
    const left = items.length - i - 1;
    const more = left ? `; +${left} more` : '';
    const cand = body ? `${body}; ${it}` : it;
    if (bytes(cand + more) <= room) {
      body = cand;
      continue;
    }
    body = body ? `${body}; +${items.length - i} more` : clip(it, room - bytes(more)) + more;
    break;
  }
  return oneLine(head + body + TAIL);
}

/**
 * One line for SessionStart, only for what `surfaced` has not seen (K1). null — and no write —
 * when nothing is new, so SessionStart adds 0 bytes. Otherwise the shown keys join `surfaced`
 * under the lock, if the record is still the one read (same `ts`). Never throws.
 * `BANTAMKIT_SKILL_AUDIT=off` silences it: null, nothing written, whatever the record holds.
 */
export function sessionLine(home: string): string | null {
  try {
    if (!auditEnabled()) return null;
    const record = readState(home);
    if (record === null || 'error' in record) return null;
    const shown = new Set(record.surfaced);
    const fresh = surfaceable(record).filter((f) => !shown.has(surfaceKey(f)));
    if (!fresh.length) return null;
    const line = renderLine(fresh.map(item));
    const p = statePath(home);
    exclusive(p, (held) => {
      if (!held) return;
      const again = readState(home);
      if (again !== null && !('error' in again) && again.ts === record.ts) {
        const keys = new Set([...again.surfaced, ...fresh.map((f) => surfaceKey(f))]);
        again.surfaced = [...keys].sort(cmpCodepoint);
        writeRecord(p, again);
      }
    });
    return line;
  } catch {
    return null;
  }
}
