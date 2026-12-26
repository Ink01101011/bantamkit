/**
 * Reply-native (#292): think in English, reply in the user's language. Port of
 * `runtime-py/src/bantamkit/replynative.py`; every regex is written to mean the same thing in
 * Python `re` (no `\w`, `\b`, `\s`, `$`). Lengths are code points, never UTF-16 units.
 */
import * as fs from 'node:fs';
import { join } from 'node:path';

import { AssetNotFound, loadLang } from './assets.js';
import { pyStrip } from './pysem.js';

export const NATIVE_ENV = 'BANTAMKIT_REPLY_NATIVE';
export const LANG_ENV = 'BANTAMKIT_REPLY_LANG';
export const CORE_MAX = 600;
export const PACK_MAX = 450;
export const INJECT_MAX = 1050;
export const RAW_LANG_MAX = 32;
export const STATE_FILE = 'reply-native.json';
const UNREADABLE = 'reply-native: the last record is unreadable';
const ON = new Set(['on', '1', 'true', 'yes']);
const ISO = /^[a-z]{2}$/;

// Every pattern below is linear: a scan that can fail stops at the next opening character
// (`[^<>]`, `[^“”]`, ...) or is bounded (`{0,31}`), so a long unbroken token or a run of opening
// quotes cannot make frame() quadratic (g1, 0.39.0 release gate).
//
// J95-1C (#316 G7, generated): the tag rule was one pattern,
// `<(pasted_content|ide_[a-z_]+|system-reminder)[^<>]*>[\s\S]*?(?:<\/\1>|(?![\s\S]))` with
// `g`, whose back reference crabpot does not lower. `stripTags` is the same scan: the leftmost
// opening tag (the name the alternation takes first; the body after it always matches, so the
// name is never backtracked), the body to the first `</name>` after it or to the end of the
// text, one space in its place, the next scan from its end.
const TAG_OPEN = /<(pasted_content|ide_[a-z_]+|system-reminder)[^<>]*>/;
// `m.index` read through a binding: crabpot takes `x.index` for a compiled method of that name
// (J86-R; dream.ts's `scan[TAIL]`); the same own-property read.
const INDEX = 'index';
// Owner ruling 2026-12-04 Q9 (J95-1B's S1): a single-quoted span is stripped when it holds two or
// more CHARACTERS (code points), not UTF-16 units: `'😀'` is one character and stays. Spelled
// without the `u` flag (crabpot lowers none): `'[^'\n]{2,}'` over units, except a span that is
// exactly one surrogate pair. The run of `[^'\n]` between the two quotes is maximal (neither
// quote is in the class), so units and code points differ on it only when it is one pair.
const STRIP: RegExp[] = [
  // `[\s\S]` (any unit) as `[\u0000-\uffff]` and `(?![\s\S])` (the end) as `$` (no `m` flag): the
  // same pattern; crabpot lowers no class escape `\s`.
  /```[\u0000-\uffff]*?(?:```|$)/g,
  /`[^`\n]*`/g,
  /[A-Za-z][A-Za-z0-9+.-]{0,31}:\/\/[^ \t\r\n]+/g,
  /(?:[A-Za-z]:[\\/]|\\\\|\.{1,2}\\)[^ \t\r\n"'<>|]+/g,
  /(?:~|\.{1,2})?\/[^ \t\r\n"'<>|]+/g,
  /"[^"\n]*"|“[^“”\n]*”|'(?![\ud800-\udbff][\udc00-\udfff]')[^'\n]{2,}'|「[^「」\n]*」|『[^『』\n]*』/g,
];
const BLANK = /^[ \t\r\n]*$/;
const THAI = /[\u0E01-\u0E2E]/;
const KANA = /[\u3040-\u309F\u30A0-\u30FF]/;

export interface ReplyMode {
  kind: 'off' | 'latest' | 'fixed';
  lang: string | null;
  rawLang: string | null;
  reason: string | null;
}

export interface ReplyPlan {
  parts: string[];
  text: string;
  reason: string | null;
}

// Python's `str.strip()`, not JS `trim()`: the two strip different whitespace (U+0085, U+001F,
// U+FEFF), and one env value must give one mode on both runtimes.
const lower = (s: string): string => pyStrip(s).toLowerCase();

export function mode(env: Record<string, string | undefined>): ReplyMode {
  if (!ON.has(lower(env[NATIVE_ENV] ?? ''))) return { kind: 'off', lang: null, rawLang: null, reason: null };
  const raw = env[LANG_ENV];
  if (raw === undefined || BLANK.test(raw)) return { kind: 'latest', lang: null, rawLang: null, reason: null };
  const norm = lower(raw);
  if (ISO.test(norm)) return { kind: 'fixed', lang: norm, rawLang: null, reason: null };
  return { kind: 'latest', lang: null, rawLang: [...raw].slice(0, RAW_LANG_MAX).join(''), reason: 'invalid-lang' };
}

function stripTags(text: string): string {
  let out = '';
  let rest = text;
  for (;;) {
    const m = TAG_OPEN.exec(rest);
    if (m === null) return out + rest;
    const at = m[INDEX];
    const close = `</${m[1]!}>`;
    const end = rest.indexOf(close, at + m[0].length);
    out += `${rest.slice(0, at)} `;
    if (end < 0) return out;
    rest = rest.slice(end + close.length);
  }
}

export function frame(prompt: string): string {
  let out = stripTags(prompt);
  for (const rx of STRIP) out = out.replace(rx, ' ');
  return BLANK.test(out) ? prompt : out;
}

export function classify(prompt: string): 'th' | 'ja' | null {
  const f = frame(prompt);
  if (THAI.test(f)) return 'th';
  if (KANA.test(f)) return 'ja';
  return null;
}

function pack(lang: string): string | null {
  try {
    return loadLang(lang);
  } catch (e) {
    if (e instanceof AssetNotFound) return null;
    throw e;
  }
}

const empty = (reason: string | null = null): ReplyPlan => ({ parts: [], text: '', reason });

export function plan(m: ReplyMode, lang: string | null, seen: Iterable<string>): ReplyPlan {
  if (m.kind === 'off' || lang === null) return empty();
  if (m.kind === 'fixed' && lang === 'en') return empty('english');
  let core: string;
  try {
    core = loadLang(m.kind === 'fixed' ? 'core-fixed' : 'core-latest');
  } catch (e) {
    if (e instanceof AssetNotFound) return empty('asset-missing');
    throw e;
  }
  if (m.kind === 'fixed') core = core.split('{lang}').join(lang);
  const p = pack(lang);
  if (m.kind === 'latest' && p === null) return empty('asset-missing');
  if (Buffer.byteLength(core) > CORE_MAX || (p !== null && Buffer.byteLength(p) > PACK_MAX)) return empty('over-budget');
  const have = new Set(seen);
  const parts: string[] = [];
  const texts: string[] = [];
  if (!have.has('core')) {
    parts.push('core');
    texts.push(core);
  }
  if (p !== null && !have.has(lang)) {
    parts.push(lang);
    texts.push(p);
  }
  const text = texts.join('\n');
  if (Buffer.byteLength(text) > INJECT_MAX) return empty('over-budget');
  return { parts, text, reason: null };
}

const STRICT = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const isStr = (v: unknown): v is string => typeof v === 'string';
const strOrNull = (v: unknown): boolean => v === null || typeof v === 'string';

/**
 * The record `statusLine` reads, when `rec` is of the shape the hook writes; else null.
 * Owner ruling 2026-12-04 Q11 (J95-1B's S6): every key `statusLine` reads is checked for its
 * written type, so a hand-edited or foreign record (no `lang` on a `fixed` record, a null `lang`
 * or `mode`, `parts` a string, `rawLang` false) is unreadable on both runtimes.
 */
function stateRecord(rec: unknown): Record<string, unknown> | null {
  if (rec === null || typeof rec !== 'object' || Array.isArray(rec)) return null;
  const r = rec as Record<string, unknown>;
  for (const k of ['mode', 'event', 'ts', 'parts', 'bytes']) if (!Object.hasOwn(r, k)) return null;
  if (!isStr(r['mode']) || !isStr(r['event']) || !isStr(r['ts']) || typeof r['bytes'] !== 'number') return null;
  const parts = r['parts'];
  if (!Array.isArray(parts) || !parts.every((p) => typeof p === 'string')) return null;
  if (Object.hasOwn(r, 'lang') ? !strOrNull(r['lang']) : r['mode'] === 'fixed') return null;
  if (r['mode'] === 'fixed' && !isStr(r['lang'])) return null;
  for (const k of ['reason', 'rawLang']) if (Object.hasOwn(r, k) && !strOrNull(r[k])) return null;
  return r;
}

/** The `reply-native:` line of `bantamkit_status`. Never throws. */
export function statusLine(home: string): string {
  const path = join(home, '.bantamkit', 'hooks', STATE_FILE);
  try {
    let exists = true;
    try {
      fs.lstatSync(path);
    } catch {
      exists = false;
    }
    if (!exists) return 'reply-native: off';
    // Strict UTF-8 (Q11): an invalid byte is unreadable, as Python's `read_text` refused it.
    const rec = stateRecord(JSON.parse(STRICT.decode(fs.readFileSync(path))));
    if (rec === null) return UNREADABLE;
    const parts = rec['parts'] as string[];
    const kind = rec['mode'] as string;
    const head = `reply-native: ${kind}` + (kind === 'fixed' ? ` ${rec['lang'] as string}` : '');
    const reason = rec['reason'] as string | null | undefined;
    const what = parts.length
      ? `injected ${parts.join('+')} (${String(rec['bytes'])} bytes)`
      : `nothing injected (${reason || 'nothing to inject'})`;
    const raw = rec['rawLang'] as string | null | undefined;
    const tail = raw !== undefined && raw !== null ? `; ${LANG_ENV}=${raw} invalid, fell back to latest` : '';
    return `${head}; last ${rec['event'] as string} at ${rec['ts'] as string}: ${what}${tail}`;
  } catch {
    return UNREADABLE;
  }
}
