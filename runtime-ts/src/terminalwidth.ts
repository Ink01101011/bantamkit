/**
 * The width of the terminal, asked of the platform: Node only, not compiled. The Python runtime asks
 * `shutil.get_terminal_size` itself (`bantamkit.memory.__main__`, `argparse`), whose rules these are.
 */

/** `int(...)` as `shutil.get_terminal_size` calls it: a whole number, nothing else. */
function pyIntOrNull(text: string): number | null {
  if (!/^[ \t\n\r\f\v]*[+-]?\d+(?:_\d+)*[ \t\n\r\f\v]*$/.test(text)) return null;
  return Number(text.trim().replace(/_/g, ''));
}

/**
 * `shutil.get_terminal_size().columns`, which is what `HelpFormatter` asks for.
 *
 * `COLUMNS` wins when it parses to a positive integer; otherwise the size of STDOUT's
 * terminal; otherwise 80. `spawnSync` hands a child pipes rather than a tty, so 80 is the
 * width the conformance suite and every MCP host actually see — the DEFAULT help is the
 * wrapped form, not the wide one.
 */
export function terminalColumns(): number {
  const raw = process.env.COLUMNS;
  const fromEnv = raw === undefined ? null : pyIntOrNull(raw);
  if (fromEnv !== null && fromEnv > 0) return fromEnv;
  if (process.stdout.isTTY && typeof process.stdout.columns === 'number' && process.stdout.columns > 0) {
    return process.stdout.columns;
  }
  return 80;
}

/** `HelpFormatter.__init__`: `width = shutil.get_terminal_size().columns - 2`. */
export const helpWidth = (): number => terminalColumns() - 2;
