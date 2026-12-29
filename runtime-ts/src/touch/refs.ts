/**
 * Path references in fact text, resolved against the repo (#200, E4). The port of
 * `runtime-py/src/bantamkit/touch/refs.py`; `REF_RE` is the same source text.
 *
 * A match is a reference only when it holds a `/` or ends in `.<letter>[A-Za-z0-9]{0,7}`; a
 * `:line` / `:a-b` suffix is dropped and a `#symbol` kept as `path#symbol`. Every URL span is
 * blanked first (same length, spaces), so a URL is never a path. ASCII classes only: the two
 * engines disagree on Unicode classes.
 */
import { cmpCodepoint, pyRstripChars } from '../pysem.js';

// What a recall says of its two arguments, a query and a file.
export const RECALL_NEEDS_QUERY_OR_FILE = 'memory_recall needs a query or a file.';
export const QUERY_IGNORED = '(query ignored: file was given)';

export const REF_RE =
  /(?<![A-Za-z0-9_./~-])(\/?(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*)(?::[0-9]+(?:-[0-9]+)?|#([A-Za-z_][A-Za-z0-9_.]*))?/g;
export const URL_RE = /[a-z][a-z0-9+.-]*:\/\/[^ \t\n<>"')]*/g;
const EXT = /\.[A-Za-z][A-Za-z0-9]{0,7}$/;
export const RENAME_HOPS = 32;
// J95-1C (#316 G7, generated): `URL_RE` and `REF_RE` as split separators. A split by a regex with groups answers the text between the
// matches and each match's groups in order, scanning as `matchAll` does (leftmost match, the next
// scan from its end; neither pattern matches the empty string), so the pieces at 1, 4, 7, ... of
// `REF_SPLIT` are each match's group 1 and those at 2, 5, 8, ... its group 2 (`undefined` when
// it took no part). crabpot lowers `split` and not `matchAll` or a `replace` callback.
//
// `URL_SPLIT` finds the spans of `URL_RE` and looks once at each run of scheme characters, where `URL_RE`
// looks at the rest of the run again from every letter in it: what stands in a run before its first letter
// is group 1 and no part of the URL, group 2 is the URL.
const URL_SPLIT = /(?<![a-z0-9+.-])([0-9+.-]*)([a-z][a-z0-9+.-]*:\/\/[^ \t\n<>"')]*)/;
const REF_SPLIT =
  /(?<![A-Za-z0-9_./~-])(\/?(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*)(?::[0-9]+(?:-[0-9]+)?|#([A-Za-z_][A-Za-z0-9_.]*))?/;

// Each run of a reference's characters (with `:`, `#` and `~`, which end or bar one) that holds a `.`
// or a `/`, without which it is no reference. `REF_SPLIT` never matches across such a run's ends.
const REF_RUN = /(?<![A-Za-z0-9_.\/~:#-])[A-Za-z0-9_~:#-]*[.\/][A-Za-z0-9_.\/~:#-]*/g;

/** Python's `len`: code points, not UTF-16 units. */
const cpLen = (s: string): number => [...s].length;

/** `text` with every `URL_RE` span blanked (as many spaces as it has UTF-16 units). */
function blankUrls(text: string): string {
  if (!text.includes('://')) return text;
  const pieces = text.split(URL_SPLIT);
  for (let i = 2; i < pieces.length; i += 3) pieces[i] = ' '.repeat(pieces[i]!.length);
  return pieces.join('');
}

/** Raw references in first-appearance order, deduped. */
export function extractRefs(text: string): string[] {
  const out: string[] = [];
  const runs = blankUrls(text).match(REF_RUN);
  if (runs === null) return out;
  // J95-1C: first appearance kept through a Set (the test `includes` makes), not a scan of `out`.
  const seen = new Set<string>();
  const pieces = runs.join(' ').split(REF_SPLIT);
  for (let i = 1; i + 1 < pieces.length; i += 3) {
    const p = pyRstripChars(pieces[i]!, '.'); // a sentence's full stop is not the path's
    const sym = pieces[i + 1];
    if (!p || (!p.includes('/') && !EXT.test(p))) continue;
    const raw = sym ? `${p}#${sym}` : p;
    if (seen.has(raw)) continue;
    seen.add(raw);
    out.push(raw);
  }
  return out;
}

/** `extractRefs` over the description, each keyword, then the body, deduped in that order. */
export function factRefs(description: string, keywords: readonly string[], body: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const text of [description, ...keywords, body]) {
    for (const r of extractRefs(String(text))) {
      if (seen.has(r)) continue;
      seen.add(r);
      out.push(r);
    }
  }
  return out;
}

/** The files whose last components are the same, and, once asked for, the same files by one component more. */
class Under {
  readonly files: string[] = [];
  private longer: Map<string, Under> | null = null;
  private readonly length: number; // of the common suffix, its leading `/` not counted; -1 for none

  constructor(length: number) {
    this.length = length;
  }

  /** The files whose next component is `part`. */
  next(part: string): Under | undefined {
    if (this.longer === null) {
      const by = new Map<string, Under>();
      for (const f of this.files) {
        const end = f.length - this.length - 1; // where the next component ends
        if (end < 0) continue; // the suffix is all of `f`
        const start = end === 0 ? 0 : f.lastIndexOf('/', end - 1) + 1;
        const key = f.slice(start, end);
        let u = by.get(key);
        if (u === undefined) {
          u = new Under(f.length - start);
          by.set(key, u);
        }
        u.files.push(f);
      }
      this.longer = by;
    }
    return this.longer.get(part);
  }
}

/** The tracked files of a repo, repo-relative with `/` separators. */
export class FileSet {
  readonly files: Set<string>;
  private readonly all = new Under(-1);

  constructor(files: readonly string[]) {
    this.files = new Set(files);
    for (const f of [...this.files].sort(cmpCodepoint)) this.all.files.push(f);
  }

  /** `[p]` when tracked; else the longest tracked `f` that `p` ends with as `.../f`; else the
   * tracked files ending with `/p`, sorted. */
  matches(p: string): string[] {
    if (this.files.has(p)) return [p];
    // From the last component on, as far as a tracked file ends with what was read.
    let deeper: string | null = null;
    let u: Under | undefined = this.all;
    let end = p.length;
    while (end >= 0) {
      const start = end === 0 ? 0 : p.lastIndexOf('/', end - 1) + 1;
      u = u.next(p.slice(start, end));
      if (u === undefined) break;
      const suffix = p.slice(start);
      if (start > 0 && this.files.has(suffix)) deeper = suffix;
      end = start - 1;
    }
    if (deeper !== null) return [deeper];
    return u === undefined ? [] : [...u.files];
  }

  /** The fewest trailing components of `p` that `matches` answers with `[p]`; else `p`. */
  shortest(p: string): string {
    let u: Under | undefined = this.all;
    let end = p.length;
    while (end >= 0) {
      const start = end === 0 ? 0 : p.lastIndexOf('/', end - 1) + 1;
      u = u.next(p.slice(start, end));
      const suffix = p.slice(start);
      // A tracked suffix is what every longer one is answered with.
      if (start === 0 || u === undefined || this.files.has(suffix)) return p;
      if (u.files.length === 1 && u.files[0] === p) return suffix;
      end = start - 1;
    }
    return p;
  }
}

/** `[path, symbol]` for one raw reference; `null` when it is missing or ambiguous. */
export function resolveRef(
  raw: string,
  fs: FileSet,
  renames: Readonly<Record<string, string>> | Map<string, string>,
  top: string,
): [string, string | null] | null {
  const hash = raw.indexOf('#');
  let p = hash < 0 ? raw : raw.slice(0, hash);
  const sym = hash < 0 ? '' : raw.slice(hash + 1);
  if (p.startsWith(`${top}/`)) p = p.slice(top.length + 1);
  p = pyRstripChars(p, '/');
  if (p.startsWith('./')) p = p.slice(2);
  const next = (k: string): string | undefined =>
    renames instanceof Map ? renames.get(k) : Object.hasOwn(renames, k) ? renames[k] : undefined;
  for (let i = 0; i < RENAME_HOPS; i += 1) {
    const found = fs.matches(p);
    if (found.length === 1) return [found[0]!, sym || null];
    const n = next(p);
    if (found.length > 1 || n === undefined) return null;
    p = n;
  }
  return null;
}

/** The fewest trailing components `s` with `fs.matches(s) == [path]`; else the full path. */
export function shortestSuffix(p: string, fs: FileSet): string {
  return fs.shortest(p);
}
