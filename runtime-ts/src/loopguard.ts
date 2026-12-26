/**
 * Layer 1: consecutive identical-observation detection on tool calls, `LoopGuard`.
 *
 * #316 J105-PT54: written once here and compiled to Python by crabpot
 * (`runtime-py/src/bantamkit/_generated/loopguard.py`; `bantamkit/loopguard.py` is its Python
 * surface). What is per runtime is `gateseams.ts`: the wrapper around a handler, the digest and the
 * map of streaks.
 */
import type { Agent } from './agent.js';
import { pyAtLeast, pyBelow } from './budgetseams.js';
import { loopNote, loopWarn } from './contractrender.js';
import { PyBuiltinValueError, pyEq } from './contractseams.js';
import { pyReprAny } from './evalseams.js';
import { dropStreak, holdStreak, newStreaks, priorStreak, pyAbove, sha256Hex, wrapTools } from './gateseams.js';
import { profileDefault } from './profile.js';

/**
 * Detects no-info tool loops and talks the model out of them: injection only.
 *
 * Models loop by re-calling tools, never by re-stating prose: the probe's six looping runs each burned
 * a 6-16 call tail of byte-identical observations, while max streak in every passing run was 2.
 * Identity is keyed on observation bytes, NOT call arguments: the 7b flavor paraphrases its arguments
 * while the observation repeats, so args-identity is blind to it.
 *
 * Per tool name, consecutive identical observations are counted as a streak; any different observation
 * resets the streak to 1 (streaks, not totals: a legitimately repeated read later in a long run must
 * not trip it). At `inject_at` the `loop_note` wording is prepended to the observation; at `warn_at`
 * and beyond, `loop_warn` replaces it. Prepended, not appended: the agent truncates observations
 * head-first, so an appended note would be eaten exactly on the oversized no-info tails it targets.
 * Identity stays keyed on the raw inner observation, never on the injected wording. Below the
 * threshold the observation passes through byte-unchanged.
 *
 * A component cannot and must not stop the agent loop (never swallow a scorable answer), so this only
 * ever injects words the model reads.
 *
 * Attach with the agent's `use` (Node: `guard.setup(agent)`); `setup` rewraps and resets streaks, so
 * one instance is reusable across sequential runs, and setting up twice on the same agent unwraps
 * first (the TokenBudget precedent) so observations are never counted once per layer. v1 limitations,
 * documented: tools registered after `setup` are not wrapped, so attach LoopGuard last. And the guard
 * counts only observations produced by tool returns: repeated raising errors and unknown-tool
 * observations cannot streak, because the agent formats those after the wrapper's frame unwinds; the
 * wrapper resets that tool's streak on a raise and re-raises unchanged, so an error between identical
 * results can never count as a repeat the model never saw.
 */
export class LoopGuard {
  // `declare`: a plain field is set to `undefined` first, which a Python subclass's own setter would see.
  declare inject_at: unknown;
  declare warn_at: unknown;
  declare streaks: unknown;

  /** `null` takes the profile's number. */
  constructor(injectAt: number | null = null, warnAt: number | null = null) {
    this.inject_at = injectAt !== null ? injectAt : profileDefault('loop_guard', 'inject_at');
    this.warn_at = warnAt !== null ? warnAt : profileDefault('loop_guard', 'warn_at');
    if (pyBelow(this.inject_at, 1)) {
      throw new PyBuiltinValueError(`inject_at must be >= 1, got ${pyReprAny(this.inject_at)}`);
    }
    if (pyAbove(this.inject_at, this.warn_at)) {
      throw new PyBuiltinValueError(
        `inject_at must be <= warn_at, got inject_at=${pyReprAny(this.inject_at)} warn_at=${pyReprAny(this.warn_at)}`,
      );
    }
    this.streaks = newStreaks();
  }

  /** Wrap every tool of `agent` once and start with no streak. */
  setup(agent: Agent): void {
    this.streaks = newStreaks();
    wrapTools(agent, this);
  }

  /** A call of `tool` raised: its bytes are never seen here, so its streak ends. */
  _forget(tool: string): void {
    dropStreak(this.streaks, tool);
  }

  /** What the model reads for one observation of `tool`. */
  _observe(tool: string, observation: string): string {
    const digest = sha256Hex(observation);
    const [prior, held] = priorStreak(this.streaks, tool);
    const count = pyEq(digest, prior) ? held + 1 : 1;
    holdStreak(this.streaks, tool, digest, count);
    if (pyAtLeast(count, this.warn_at)) return `${loopWarn()}\n${observation}`;
    if (pyAtLeast(count, this.inject_at)) return `${loopNote(count)}\n${observation}`;
    return observation;
  }
}
