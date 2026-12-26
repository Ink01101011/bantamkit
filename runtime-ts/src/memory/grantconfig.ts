/**
 * The `config.yaml` reader `layers.ts`'s `loadGrants` asks, in its own module since #316 G3 U3
 * (J89-5b).
 *
 * ONE READER ON BOTH RUNTIMES (J103-B2, owner ruling R5, 2026-12-11). This module is compiled to
 * Python by `crabpot` with layers.ts (`_generated/grantconfig.py`), so `runtime-py` reads the
 * grants config with this code, not PyYAML. WAS (J89-5b to J103-B2): this module was not compiled,
 * the generated layers module reached `firstTokenTab` and `parseConfigDocument` through adapters
 * onto `yaml.safe_load`, and a document outside this reader's language (an anchor, an alias, a
 * merge key, a tag, a flow mapping, a double-quoted escape, ...) was RULED different. Both runtimes
 * answer it alike now (`--suite recall-strings`, `J103-B2 config family, one reader: ...`).
 *
 * J103-BX (J103-BR M3): WAS, from J103-B2 to J103-BX, that one answer was NOT always a refusal: an
 * anchor, an alias or a tag on an item, a nested block sequence (`- - g`), a double-quoted escape
 * other than `\\`, `\"`, `\/` and a backslash before a blank (`"g\t"` read as `gt`, `"\x67"` as
 * `x67`, `"a\0b"` as `a0b`) and a no-break space after an item's `-` were read as a DIFFERENT
 * path, and failed closed only because that path rarely exists. NOW each is refused: an item or
 * a value starting with `!`, `&` or `*` by the tag sentence, one starting with `- ` by the
 * nested-sequence sentence, an escape by `a double-quoted escape other than \\, \", \/ and a
 * backslash before a blank is outside this reader`, and an item marker is a `-` followed by
 * spaces only. A grant is never a path the document did not spell. The doc comments below still
 * describe this reader as a reduction of PyYAML's `safe_load`, which is what it was written against.
 */
import { resolveImplicitTag } from './pyyaml.js';
import { pyStrip } from './factfile.js';

/**
 * The first tab PyYAML's scanner would refuse, as 1-based `[line, column]`, or `null`.
 *
 * MEASURED, not read off the spec: PyYAML 6.0.3's `scan_to_next_token` skips SPACES only, and
 * a plain scalar stops at a tab, so every tab outside a quoted scalar and outside a comment
 * is `found character '\t' that cannot start any token` — leading indentation, after `:`,
 * after `-`, inside `[ ]`, between a value and its comment, trailing, alone on a line, and
 * after `---`. A tab inside `'...'`/`"..."` or after a ` #` is accepted. The probe battery
 * is in `.shiftwork/notes-job65/J65-10.md`. A quote OPENS a scalar only where a token can
 * start (line start, or after a space, `[`, `{` or `,`) — `it's` is a plain scalar — and an
 * open quote carries across lines, as a flow scalar does.
 */
export function firstTokenTab(text: string): [number, number] | null {
  const lines = text.split('\n');
  let quote: string | null = null;
  let flow = 0;
  let plain = false; // inside a plain scalar, where a quote, `[` or ` ` is content
  let plainIndent = 0; // the indentation of the line that plain scalar started on
  for (let n = 0; n < lines.length; n += 1) {
    const line = lines[n]!;
    // A plain scalar continues onto a MORE-indented next line (a multi-line plain scalar);
    // anything else starts a token. An approximation of PyYAML's indent rule.
    const indent = line.length - line.replace(/^ +/, '').length;
    if (plain && indent <= plainIndent) plain = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i]!;
      if (quote !== null) {
        if (quote === '"' && ch === '\\') i += 1;
        else if (quote === "'" && ch === "'" && line[i + 1] === "'") i += 1;
        else if (ch === quote) quote = null;
        continue;
      }
      if (ch === '\t') return [n + 1, i + 1];
      const next = line[i + 1] ?? ' ';
      if (ch === ' ') {
        if (plain && next === '#') plain = false;
        continue;
      }
      if (plain) {
        if (ch === ':' && (next === ' ' || next === '\t' || (flow > 0 && ',[]{}'.includes(next)))) plain = false;
        else if (flow > 0 && ',[]{}'.includes(ch)) plain = false;
        else continue;
      }
      // A token starts here.
      if (ch === '#') break;
      if (ch === "'" || ch === '"') quote = ch;
      else if (ch === '[' || ch === '{') flow += 1;
      else if ((ch === ']' || ch === '}') && flow > 0) flow -= 1;
      else if (ch === ',' && flow > 0) continue;
      else if ((ch === '-' || ch === ':' || ch === '?') && (next === ' ' || next === '\t')) continue;
      else {
        plain = true;
        plainIndent = indent;
      }
    }
  }
  return null;
}

/**
 * `yaml.safe_load` reduced to the question `load_grants` actually asks.
 *
 * HOW THIS IS PARSED, AND WHY THAT IS SAFE WITH NO GENERAL YAML PARSER IN THE PACKAGE.
 * `load_grants` needs exactly three answers out of the document: is it null, is it a
 * mapping, and — if it is — is `extra_stores` a list of strings. Nothing else about the file
 * reaches a caller. So this reads the shape a person writes a `config.yaml` in: an optional
 * leading `---`, comments, blank lines, and root-level `key:` entries whose value is a plain
 * or quoted scalar, an inline `[a, b]`, or a block sequence of those at any indent. The
 * scalar-vs-null-vs-number question is `resolveImplicitTag`, the same resolver the emitter
 * uses to decide what must be quoted, so the two cannot disagree about what `null` or
 * `2026-08-23` means.
 *
 * SAFE, in the sense the word carries for YAML, is structural: there is no tag handling, no
 * anchor or alias expansion, no merge key, no multi-document stream and no constructor
 * dispatch of any kind, so there is no input that makes this build an object rather than a
 * string. `yaml.safe_load` earns the name by refusing `!!python/object`; this refuses every
 * `!`, `&` and `*` by refusing them (J103-BX: an item or value starting with one is refused, not
 * read as text). The reader is a single left-to-right pass over
 * the lines with no backtracking, so a hostile file costs time linear in its length.
 *
 * ANYTHING OUTSIDE THAT LANGUAGE RAISES rather than guessing, and that is the same stance
 * `parseFrontmatter` takes one module over: a parser that silently produces something
 * plausible for input it does not understand turns a hand-edited config into a wrong set of
 * grants, and nothing anywhere reports it.
 *
 * RULING — THE MESSAGE FOR INPUT OUTSIDE THE LANGUAGE. `load_grants` interpolates the
 * exception into `invalid memory config {path}: {e}`, and PyYAML's is a `ScannerError`
 * carrying line/column marks and a rendered snippet. This port emits its own reason after
 * the identical prefix. Matching would mean porting PyYAML's scanner diagnostics — a surface
 * larger than the whole memory package — for strings no runtime-py test pins. Carried as a
 * must-differ case in the conformance suite, alongside a battery of documents where the
 * OUTCOME (grants, or which sentence) is required to be identical.
 */
export type ConfigScalar =
  | { kind: 'str'; value: string }
  | { kind: 'other'; value: string | null };
export type ConfigValue = ConfigScalar | { kind: 'seq'; items: ConfigScalar[] };
export type ConfigDocument =
  | { kind: 'null' }
  | { kind: 'other' }
  | { kind: 'mapping'; entries: Map<string, ConfigValue> };

class ConfigParseError extends Error {}

export function parseConfigDocument(text: string): ConfigDocument {
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop(); // the trailing newline is not a line
  let i = 0;
  const isBlank = (line: string): boolean => pyStrip(line) === '' || /^\s*#/.test(line);
  while (i < lines.length && isBlank(lines[i]!)) i += 1;
  // `/^---\s*$/` is `trimEnd() === '---'`: JS's `\s` is exactly the set `trimEnd` strips.
  if (i < lines.length && /^---\s*$/.test(lines[i]!)) {
    i += 1;
    while (i < lines.length && isBlank(lines[i]!)) i += 1;
  }
  if (i >= lines.length) return { kind: 'null' };

  const first = lines[i]!;
  if (/^\s*(?:-(?:\s|$)|\[)/.test(first)) return { kind: 'other' }; // a sequence document
  if (/^\s*(?:[!&*]|<<|---|\.\.\.)/.test(first)) {
    throw new ConfigParseError('a tag, an anchor, an alias or a second document is outside this reader');
  }

  const entries = new Map<string, ConfigValue>();
  let indent: string | null = null;
  while (i < lines.length) {
    const line = lines[i]!;
    if (isBlank(line)) {
      i += 1;
      continue;
    }
    // A key: not starting with a flow indicator, a quote or a comment, and followed by a
    // colon and whitespace — `a:b` is a plain SCALAR in YAML, not a mapping entry.
    // The first character's class is `[^\s#:'"[\]{}&*!]` with JS's `\s` spelled out (crabpot
    // takes no `\s` inside a class: J103-B2, the same set, G3-25's list).
    const head =
      /^([ \t]*)([^\t\n\x0b\x0c\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff#:'"\[\]{}&*!][^:]*):([ \t]|$)/.exec(
        line,
      );
    if (!head || (indent !== null && head[1] !== indent)) {
      // The very first content line deciding not to be a mapping entry is a scalar
      // document, which is what PyYAML answers too; anything later is malformed. A key at
      // a different indent from the first is a nested mapping, which this reader refuses
      // rather than flattening into a grant list that was never written.
      if (entries.size === 0 && !head) return { kind: 'other' };
      throw new ConfigParseError(`line ${i + 1} is not a root "key: value" mapping entry`);
    }
    indent = head[1]!;
    const key = pyStrip(head[2]!);
    const rest = line.slice(head[1]!.length + head[2]!.length + 1);
    i += 1;
    if (pyStrip(stripComment(rest)) === '') {
      const [items, next] = scanBlockSequence(lines, i);
      entries.set(key, items === null ? { kind: 'other', value: null } : { kind: 'seq', items });
      i = next;
    } else {
      entries.set(key, scanValue(pyStrip(stripComment(rest))));
    }
  }
  return { kind: 'mapping', entries };
}

/** A block sequence under a key, at whatever indent; `null` when there is none. */
function scanBlockSequence(lines: string[], from: number): [ConfigScalar[] | null, number] {
  const items: ConfigScalar[] = [];
  let i = from;
  for (;;) {
    while (i < lines.length && (pyStrip(lines[i]!) === '' || /^\s*#/.test(lines[i]!))) i += 1;
    if (i >= lines.length) break;
    // J103-BX (M3): indentation and the gap after `-` are SPACES (a tab is refused earlier, by
    // `firstTokenTab`). WAS `\s`, so `-` and a no-break space read as an item, and was granted.
    const item = /^( *)-( +|$)/.exec(lines[i]!);
    if (!item) break;
    const rest = pyStrip(stripComment(lines[i]!.slice(item[0].length)));
    if (rest === '') {
      throw new ConfigParseError('a null item in a block sequence is outside this reader');
    }
    const value = scanValue(rest);
    if (value.kind === 'seq') throw new ConfigParseError('a nested sequence is outside this reader');
    items.push(value);
    i += 1;
  }
  return [items.length === 0 ? null : items, i];
}

/**
 * One value: a flow sequence, a quoted scalar, or a plain one resolved by tag.
 *
 * J103-B2: a flow sequence is read in ONE pass over its text, not by recursing into a nested one
 * and splitting each level's body again. The recursive reader ran out of CPython's recursion
 * limit in the compiled Python on `[[[...]]]` 1,000 deep (Node read it, and overflowed its own
 * stack near 4,400), and re-splitting every level was quadratic in the depth (minutes in pure
 * Python for 20,000). The answers are the recursive reader's, byte for byte:
 *
 * - A level's body is split at every `,` outside quotes (`'...'`, and `"..."` where `\` takes
 *   the next character), as before; a body that ends inside a quote is `an unterminated quoted
 *   scalar`. The quotes are scanned once, over the outermost body: a nested level the reader
 *   enters is a piece that ended outside quotes and whose closing `]` was read outside quotes,
 *   so its own scan would see the very states the outer scan saw, and never ends inside one.
 * - A nested sequence is always refused, so only one path is walked: at each level the pieces
 *   before the first one starting with `[` are read (and may refuse), and that piece is entered;
 *   the deepest level's own refusal wins, else `a nested sequence is outside this reader`.
 * - Trimming is JS's `trim()`, whose set is exactly JS's `\s`.
 */
function scanValue(text: string): ConfigValue {
  if (!text.startsWith('[')) return scanScalar(text);
  if (!text.endsWith(']')) throw new ConfigParseError('an unterminated flow sequence');
  let start = 1;
  let end = text.length - 1;
  while (start < end && /\s/.test(text[start]!)) start += 1;
  while (end > start && /\s/.test(text[end - 1]!)) end -= 1;
  if (start === end) return { kind: 'seq', items: [] };
  const commas: number[] = [];
  let quote: string | null = null;
  for (let i = start; i < end; i += 1) {
    const ch = text[i]!;
    if (quote !== null) {
      if (ch === '\\' && quote === '"') i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') quote = ch;
    else if (ch === ',') commas.push(i);
  }
  if (quote !== null) throw new ConfigParseError('an unterminated quoted scalar');
  const items: ConfigScalar[] = [];
  let next = 0; // the first comma not yet passed; pieces only move forward
  let depth = 0;
  for (;;) {
    let inner = -1;
    let innerEnd = -1;
    let from = start;
    for (;;) {
      while (next < commas.length && commas[next]! < from) next += 1;
      const to = next < commas.length && commas[next]! < end ? commas[next]! : end;
      let lo = from;
      let hi = to;
      while (lo < hi && /\s/.test(text[lo]!)) lo += 1;
      while (hi > lo && /\s/.test(text[hi - 1]!)) hi -= 1;
      if (lo < hi && text[lo] === '[') {
        inner = lo;
        innerEnd = hi;
        break;
      }
      const value = scanScalar(text.slice(lo, hi));
      if (depth === 0) items.push(value);
      if (to >= end) break;
      from = to + 1;
    }
    if (inner < 0) {
      if (depth > 0) throw new ConfigParseError('a nested sequence is outside this reader');
      return { kind: 'seq', items };
    }
    if (text[innerEnd - 1] !== ']') throw new ConfigParseError('an unterminated flow sequence');
    start = inner + 1;
    end = innerEnd - 1;
    while (start < end && /\s/.test(text[start]!)) start += 1;
    while (end > start && /\s/.test(text[end - 1]!)) end -= 1;
    if (start === end) throw new ConfigParseError('a nested sequence is outside this reader');
    depth += 1;
  }
}

/** A value that is not a flow sequence: a quoted scalar, or a plain one resolved by tag. */
function scanScalar(text: string): ConfigScalar {
  if (text.startsWith('{')) throw new ConfigParseError('a flow mapping is outside this reader');
  // J103-BX (M3): a tag, an anchor or an alias, and a nested block sequence, are refused here,
  // not read as a plain scalar that spells them (`&x g`, `*x`, `!!str g`, `- g`).
  if (text.startsWith('!') || text.startsWith('&') || text.startsWith('*')) {
    throw new ConfigParseError('a tag, an anchor, an alias or a second document is outside this reader');
  }
  if (text === '-' || text.startsWith('- ')) throw new ConfigParseError('a nested sequence is outside this reader');
  if (text.startsWith("'") || text.startsWith('"')) {
    return { kind: 'str', value: unquote(text) };
  }
  const tag = resolveImplicitTag(text);
  if (tag === 'tag:yaml.org,2002:str') return { kind: 'str', value: text };
  if (tag === 'tag:yaml.org,2002:null') return { kind: 'other', value: null };
  return { kind: 'other', value: text };
}

/**
 * A single-line quoted scalar: `''` is a literal quote inside `'`; inside `"`, the escapes YAML
 * maps to the character after the backslash (`\\`, `\"`, `\/`, a backslash before a space or a
 * tab) are read, and any other is refused (J103-BX, M3: WAS read as the character after the
 * backslash, `\t` as `t`).
 */
function unquote(text: string): string {
  const quote = text[0]!;
  let out = '';
  let i = 1;
  let from = 1; // what is read and not yet in `out`
  for (;;) {
    if (i >= text.length) throw new ConfigParseError('an unterminated quoted scalar');
    const ch = text[i]!;
    if (ch === quote) {
      if (quote === "'" && text[i + 1] === "'") {
        out += text.slice(from, i + 1);
        i += 2;
        from = i;
        continue;
      }
      if (pyStrip(text.slice(i + 1)) !== '') {
        throw new ConfigParseError('trailing content after a quoted scalar');
      }
      return out + text.slice(from, i);
    }
    if (quote === '"' && ch === '\\') {
      const esc = text[i + 1] ?? '';
      if (esc !== '' && !'\\"/ \t'.includes(esc)) {
        throw new ConfigParseError('a double-quoted escape other than \\\\, \\", \\/ and a backslash before a blank is outside this reader');
      }
      out += text.slice(from, i) + esc;
      i += 2;
      from = i;
      continue;
    }
    i += 1;
  }
}

/** A ` #` outside quotes starts a comment. Inside them it is content. */
function stripComment(text: string): string {
  let quote: string | null = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (quote !== null) {
      if (ch === '\\' && quote === '"') i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === '#' && (i === 0 || /\s/.test(text[i - 1]!))) return text.slice(0, i);
  }
  return text;
}
