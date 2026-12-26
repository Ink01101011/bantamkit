/**
 * The arms of the eval harness (#316 J105-PT61, from `evalrun.py`): the permanent matrix and the
 * calibration-only names that mirror one of it. Written once here and compiled to Python by crabpot.
 */
import { cmpCodepoint } from './pysem.js';

/** The permanent matrix. */
export const CONFIGS: readonly string[] = ['bare', 'structured', 'critique', 'grounded', 'graph', 'memory', 'lean', 'full'];

/**
 * The file graph's flags by config. `bare -> graph-annotate -> graph-cache -> graph` isolates one flag
 * per step. `graph-off` is rung zero WITH the ledger: it records and changes nothing the model sees, the
 * only arm that can tell "the collapse did not help" from "the collapse never fired".
 */
export const GRAPH_CONFIGS: Record<string, Record<string, boolean>> = {
  graph: { annotate: true, cache: true, query: true },
  'graph-annotate': { annotate: true, cache: false, query: false },
  'graph-cache': { annotate: true, cache: true, query: false },
  'graph-off': { annotate: false, cache: false, query: false },
};

// Calibration only, as the ablations above: each name mirrors the headline config it maps to exactly,
// plus ONE component, and earns a place in `CONFIGS` only when a bar says it did.

/** `full` under a `TokenBudget`. */
export const BUDGET_CONFIGS: Record<string, string> = { budgeted: 'full' };
/** The headline config plus a `LoopGuard`, attached last so it wraps every tool. */
export const GUARD_CONFIGS: Record<string, string> = { 'graph-guarded': 'graph', 'memory-guarded': 'memory' };
/** `bare` plus the document tool pair: what an over-window corpus costs with a reader. */
export const READER_CONFIGS: Record<string, string> = { reader: 'bare' };
/**
 * `bare` plus one system message carrying as much of the corpus as fits: the reader's REAL comparison,
 * what a practitioner without a reader does (`docs/eval-data/2026-08-20-document-read-bar.md` §10.2).
 */
export const PASTE_CONFIGS: Record<string, string> = { paste: 'bare' };

/** `GRAPH_CONFIGS` is not here: its names resolve to themselves, the flags are looked up by them. */
export const MIRROR_CONFIGS: readonly Record<string, string>[] = [
  GUARD_CONFIGS,
  BUDGET_CONFIGS,
  READER_CONFIGS,
  PASTE_CONFIGS,
];

/** The headline config a calibration-only name mirrors, or the name itself. */
export function effectiveConfig(config: string): string {
  for (const family of MIRROR_CONFIGS) {
    if (Object.hasOwn(family, config)) return family[config]!;
  }
  return config;
}

function calibrationNames(): string[] {
  const names = Object.keys(GRAPH_CONFIGS);
  for (const family of MIRROR_CONFIGS) names.push(...Object.keys(family));
  return names.filter((name) => !CONFIGS.includes(name)).sort(cmpCodepoint);
}

/** Every config name `runTask` takes: the permanent matrix, then the calibration-only ones. */
export const CONFIG_CHOICES: readonly string[] = [...CONFIGS, ...calibrationNames()];
