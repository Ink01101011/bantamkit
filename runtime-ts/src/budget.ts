/**
 * Layer 1: a global spend governor for one agent run, `TokenBudget`.
 *
 * #316 J105-PT52: written once here and compiled to Python by crabpot
 * (`runtime-py/src/bantamkit/_generated/budget.py`; `bantamkit/budget.py` is its Python surface). The
 * names of the attributes are Python's, as in `client.ts`. What is per runtime is `budgetseams.ts`:
 * CPython's operators over a caller's numbers, and the client wrapper.
 */
import { budgetedClient, pyAtLeast, pyBelow, pyGetAttr, pySetAttr, pyTimes, unwrappedClient } from './budgetseams.js';
import { pyAdd, PyBuiltinValueError, pyEq } from './contractseams.js';
import { pyReprAny } from './evalseams.js';
import { profileDefault, profileDefaultFloat } from './profile.js';

/**
 * A governor, not an odometer: it decides what a run may still spend.
 *
 * Every gate already caps its own retries; composition multiplies those caps and nothing bounded the
 * total (3b `full`: 214,698 tokens for 15/66). This component bounds the run and degrades it in two
 * steps instead of one:
 *
 * - past `ceiling * optional_cutoff` spent, `allow('optional')` is denied, so optional work is
 *   skipped and a `full` run degrades toward `lean`/`bare`;
 * - past `ceiling`, everything is denied and the agent's run stops at the top of the next turn,
 *   returning the last assistant content as a best-effort result.
 *
 * The gap between the cutoff and the ceiling IS the reserve: the final answer emission always fits.
 *
 * Priority classification (v1, deliberately coarse: no cost estimation, which would be guesswork
 * until a measured need exists):
 *
 * - `optional`: critique rounds, blind and grounded. Denied means "accept the answer", never an
 *   exception.
 * - `required`: the agent's own turns and the schema / json-answer retries. Cheap, high-value, and
 *   denied only past the hard ceiling.
 *
 * Spend is booked at the client boundary: `setup` wraps the agent's client, so every call made
 * through it moves `spent`: the agent's own turns and the critic calls the gates issue through
 * `structured()` on that same client. `structured()` is still not budgeted as a loop: it never asks
 * `allow()` between its own retries, which stay bounded by `max_retries`.
 *
 * Attach with the agent's `use`; `setup` resets per-run state, so one instance may not measure two
 * runs at once but can be reused across sequential ones.
 */
export class TokenBudget {
  // `declare`: a plain field is set to `undefined` first, which a Python subclass's own setter would see.
  declare ceiling: unknown;
  declare optional_cutoff: unknown;
  declare spent: unknown;
  /** The hard ceiling denied work in this run. */
  declare exhausted: boolean;

  /** `null` takes the profile's number. */
  constructor(ceiling: number | null = null, optionalCutoff: number | null = null) {
    this.ceiling = ceiling !== null ? ceiling : profileDefault('token_budget', 'ceiling');
    this.optional_cutoff = optionalCutoff !== null ? optionalCutoff : profileDefaultFloat('token_budget', 'optional_cutoff');
    this.spent = 0;
    this.exhausted = false;
  }

  /** Attach to `agent` (its `client` and its `budget`) for one run. */
  setup(agent: unknown): void {
    this.spent = 0;
    this.exhausted = false;
    // Unwrap first: setting up twice on the same agent (or reusing an agent across budgets) must
    // leave exactly one wrapper, or every call would be booked once per layer.
    const inner = unwrappedClient(pyGetAttr(agent, 'client'));
    pySetAttr(agent, 'client', budgetedClient(inner, this));
    pySetAttr(agent, 'budget', this);
  }

  /**
   * Book one chat response against the budget. Called by the client wrapper. What a call cost never
   * makes the run cheaper: a total that is negative or NaN counts as 0. A huge one is booked as it
   * came, which ends the run.
   */
  record(usage: unknown): void {
    const spent = pyAdd(this.spent, pyGetAttr(usage, 'total'));
    if (pyAtLeast(spent, this.spent)) this.spent = spent;
  }

  /** Ask before spending. `priority` is `required` or `optional`. */
  allow(priority: string): boolean {
    if (!pyEq(priority, 'required') && !pyEq(priority, 'optional')) {
      throw new PyBuiltinValueError(`unknown budget priority ${pyReprAny(priority)}`);
    }
    if (pyAtLeast(this.spent, this.ceiling)) {
      // Latched for the run: the hard ceiling denied work, which is what `budget-exhausted` reports.
      // Cutoff-band denials are degradation, not exhaustion, and deliberately do not set this.
      this.exhausted = true;
      return false;
    }
    if (pyEq(priority, 'optional')) return pyBelow(this.spent, pyTimes(this.ceiling, this.optional_cutoff));
    return true;
  }
}
