/**
 * `shlex.join` for a command that is printed: one line an operator can paste back into a shell.
 * Compiled to Python (`_generated/shellwords.py`), so both runtimes quote by this one rule
 * (#316 J105-PT26). `npminstall.ts` re-exports it for its Node callers.
 */

/**
 * `shlex.join`: `shlex.quote` each word and space them.
 *
 * `shlex.quote` quotes a word when it holds anything outside `[A-Za-z0-9_@%+=:,./-]`, by
 * wrapping it in single quotes and writing each single quote inside as `'"'"'`. An empty word is
 * `''`: dropped, the pasted line would run with one argument fewer.
 */
export function shlexJoin(command: readonly string[]): string {
  return command.map(shlexQuote).join(' ');
}

function shlexQuote(word: string): string {
  if (word === '') return "''";
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(word)) return word;
  return `'${word.replaceAll("'", `'"'"'`)}'`;
}
