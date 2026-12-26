/**
 * The policy of the report's lines and numbers: the error pattern, the call patterns, the lower median, the
 * durations line and a printed number. Both runtimes run this one text: it is compiled to
 * `_generated/mcpreportpolicy.py`. What each runtime answers from its own library stays in `mcpreportseams.ts`,
 * which re-exports these names (and holds the stamp's parser, a row for speed).
 */

const ERROR_TOOL = /^Error executing tool ([a-z0-9_]{1,64}):/;

/** The tool an `error` record names (`Error executing tool <name>:`), or `null`. */
export function errorTool(error: string): string | null {
  const hit = ERROR_TOOL.exec(error);
  return hit ? hit[1]! : null;
}

// The closed set. Each pattern deliberately stops before any free text: the `failed after` arm
// matches the colon and NOT what follows it, so the error string is never even captured, let
// alone stored.
const CALL_START = /^Calling MCP tool: (.+)\n?$/;
const CALL_OK = /^Tool '(.+)' completed successfully in ([0-9]+)ms\n?$/;
const CALL_FAIL = /^Tool '(.+)' failed after ([0-9]+)s:/;

/**
 * A duration the host wrote, EXACTLY (M4, ruled as Python 2026-12-10): a `number` while it is a
 * safe integer, a `BigInt` past 2^53, which `durationText` compares and prints as written. Typed
 * `number` for the report, which only carries it to `durationText`.
 */
function exactMs(digits: string, scale: number): number {
  const n = Number(digits) * scale;
  return (Number.isSafeInteger(n) ? n : BigInt(digits) * BigInt(scale)) as number;
}

/**
 * Which call pattern a host `debug` message matches: `['call-start', tool, null]`, `['call-ok',
 * tool, ms]`, `['call-fail', tool, ms]`, or `null` for none. `tool` is the raw capture, not yet
 * checked against the tool token. The failure arm's number is SECONDS in the host's spelling
 * (`failed after 0s`), handed back as milliseconds like the success arm's.
 *
 * The first letters choose the pattern: every line of a host log comes here, and three patterns
 * tried one after the other add twice as much to the report's time in the generated Python.
 */
export function callArm(message: string): [string, string, number | null] | null {
  if (message.startsWith('Calling MCP tool: ')) {
    const start = CALL_START.exec(message);
    return start === null ? null : ['call-start', start[1]!, null];
  }
  if (!message.startsWith("Tool '")) return null;
  const ok = CALL_OK.exec(message);
  if (ok !== null) return ['call-ok', ok[1]!, exactMs(ok[2]!, 1)];
  const failed = CALL_FAIL.exec(message);
  return failed === null ? null : ['call-fail', failed[1]!, exactMs(failed[2]!, 1000)];
}

/**
 * The LOWER median: an element of the input, never a mean.
 *
 * A mean of two integers is a float, a float has to be formatted, and two runtimes format
 * floats differently at the edges. `Array.prototype.sort` is LEXICOGRAPHIC by default, so
 * the numeric comparator is not decoration: `[9, 51]` sorts to `[51, 9]` without it.
 */
export function p50(values: readonly number[]): number {
  // `<` and `>` only where a `BigInt` is one side: a duration past 2^53 is one (M4), which `-`
  // refuses to mix with a number. Everything else is ordered by `a - b`, as before G9, so what that
  // leaves unordered (a `NaN`, text: `['b', 'a', 'c']` answers `'a'`) stays so (J97-X, S7).
  // Asked once for the list, not per comparison: that was the durations line's cost in the
  // generated Python (J105-PT17).
  const big = values.some((v) => typeof v === 'bigint');
  const ordered = big
    ? [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    : [...values].sort((a, b) => a - b);
  return ordered[(ordered.length - 1) >> 1]!;
}

/**
 * `min=<m> p50=<p> max=<M>` of a non-empty list of durations. `min` and `max` are LOOPS, not
 * `Math.min(...values)`: a spread is call arguments, which V8 caps at the stack (#130,
 * `mcpreport.ts`'s `minOf`).
 */
export function durationText(values: readonly number[]): string {
  let least = values[0]!;
  let most = values[0]!;
  for (let i = 1; i < values.length; i += 1) {
    if (values[i]! < least) least = values[i]!;
    if (values[i]! > most) most = values[i]!;
  }
  return `min=${least} p50=${p50(values)} max=${most}`;
}

/** `${n}`: a number as the report prints it (the reference's f-string). */
export function numberText(n: number): string {
  return `${n}`;
}
