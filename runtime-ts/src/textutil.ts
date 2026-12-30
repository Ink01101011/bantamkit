/**
 * Byte-budget truncation shared by the agent loop, the file graph and contract rendering.
 *
 * #316 J105-PT33: written once here and compiled to Python by crabpot
 * (`runtime-py/src/bantamkit/_generated/textutil.py`; `bantamkit/textutil.py` is its shim).
 */

/**
 * `truncate`, plus the number of bytes it dropped. Zero when nothing was cut.
 *
 * C-6, 2026-08-19. The cut was already announced, but IN BAND: inside the string handed to the
 * model, as `[truncated N bytes]`. Nothing outside the model's own context could tell a run whose
 * observations were cut from one whose were not. The second value is what makes it a column; it is
 * deliberately not parsed back out of the marker by a caller (RB-P47).
 *
 * The cut falls on a character: a character the budget splits is left out, and its kept bytes are
 * not counted as dropped (Python's `raw[:budget].decode(errors="ignore")`). A budget below zero
 * counts from the end, as that slice does.
 */
export function truncateCounted(text: string, budget: number): [string, number] {
  const raw = Buffer.from(text, 'utf8');
  if (raw.length <= budget) return [text, 0];
  let end = budget < 0 ? Math.max(0, raw.length + budget) : budget;
  while (end > 0 && (raw[end]! & 0xc0) === 0x80) end -= 1;
  const kept = new TextDecoder('utf-8', { fatal: false, ignoreBOM: true }).decode(raw.subarray(0, end));
  const dropped = raw.length - budget;
  return [`${kept}\n[truncated ${dropped} bytes]`, dropped];
}

/** The text of `truncateCounted`, for a caller that does not want the count. */
export function truncate(text: string, budget: number): string {
  return truncateCounted(text, budget)[0];
}

// What a file says is printed as data. A value on a line of bantamkit's own stays on that line, and a
// longer text has no line that starts like one of bantamkit's own notes, `[bantamkit ...]`.

/** The controls (C0, DEL, C1), the line and paragraph separators, and the marks that turn the direction of a text. */
const HIDDEN = /[\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]+/g;
/** The same less the tab and the line feed. */
const HIDDEN_IN_TEXT = /[\x00-\x08\x0b-\x1f\x7f-\x9f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]+/g;
/** Those of them that JSON writes as they are. */
const HIDDEN_IN_JSON = /[\x7f-\x9f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g;
/**
 * The start of a line (each kind of line break counts), its blanks, then bantamkit's own mark. Both
 * cases of a letter are written out: Python's `re` cannot answer a pattern that ignores case and
 * names characters past ASCII, and the matcher that can takes a step for each character.
 */
const OWN_MARK =
  /(^|[\n\r\x0b\x0c\x1c-\x1e\x85\u2028\u2029])([ \t\xa0\u200b-\u200f\u2060\ufeff]*)(\[[bB][aA][nN][tT][aA][mM][kK][iI][tT])/g;

/** `text` on one line: each run of hidden characters and line breaks is a space. */
export function oneLine(text: string): string {
  return text.replace(HIDDEN, ' ');
}

/** A name of a file's own, up to `most` characters: no real one is longer. No pair of units is cut in half. */
export function cutName(name: string, most: number = 1024): string {
  if (name.length <= most) return name;
  const last = name.charCodeAt(most - 1);
  return `${name.slice(0, last >= 0xd800 && last < 0xdc00 ? most - 1 : most)}...`;
}

/** `cutName`, on one line. */
export function shownName(name: string): string {
  return oneLine(cutName(name));
}

/** A text of more than one line, as it is, but a line that starts with bantamkit's own mark is quoted with `> `. */
export function quoted(text: string): string {
  return text.includes('[') ? text.replace(OWN_MARK, '$1$2> $3') : text;
}

/** `quoted`, and each run of hidden characters but the tab and the line feed is a space. */
export function shownText(text: string): string {
  return quoted(text.replace(HIDDEN_IN_TEXT, ' '));
}

/** A text that JSON is about to escape: each hidden character that JSON would write as it is is a space. */
export function shownValue(text: string): string {
  return text.replace(HIDDEN_IN_JSON, ' ');
}

/** A JSON text with its hidden characters as `\\uXXXX`: the same value. */
export function shownJson(json: string): string {
  return json.replace(HIDDEN_IN_JSON, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}
