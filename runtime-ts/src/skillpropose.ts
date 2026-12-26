/**
 * #206 Task 11: the `skill_propose` prompt and the skills SessionStart line. Every name is in
 * `skillproposecore.ts`, compiled for Python by crabpot (#316 G6; the approves that await a drafter
 * since J105-PT14); `runtime-py/src/bantamkit/skillpropose.py` carries the full rationale.
 *
 * Loaded by the server, and by the hook only on SessionStart (a dynamic import), so the other
 * hook events never pay for the modules the command needs.
 */
export * from './skillproposecore.js';
