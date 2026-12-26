/**
 * What `bantamkit_status`, its prompt and the degraded footer say, written once for both
 * runtimes. Compiled to `runtime-py/src/bantamkit/_generated/statuscore.py`; the edges are
 * `status.ts` on Node and `mcpserver.py` on Python. `docs/status.md` is the contract.
 *
 * Here: each condition's key and sentence, when it holds, their order (worst first), the footer,
 * the lines of the report and their order. An edge observes (the pack, the layers, the size of
 * the index, the log, the install origin) and hands the values in. No file is read here.
 */

import { INDEX_PRESSURE_PERCENT } from '../memory/store.js';
import { oneLine } from '../textutil.js';

/** The tool and the prompt answer to this one name. */
export const STATUS_NAME = 'bantamkit_status';

/** The prompt's own title, as `prompts/list` advertises it. */
export const STATUS_PROMPT_TITLE = 'bantamkit status';

/**
 * The prompt's description — the sentence a person reads in the host's own command menu,
 * which is why it is addressed to them and not to a model.
 */
export const STATUS_PROMPT_DESCRIPTION =
  "Is bantamkit actually working? Inserts the running server's own status report — active " +
  'or degraded, its version and build fingerprint, the memory store it is bound to, whether ' +
  'the event log is on, and every degraded condition in full. Invoke it when you want the ' +
  'server to answer for itself rather than ask a model to go and check.';

/** What the prompt says after the report: a relay is asked for, not an interpretation. */
export const STATUS_PROMPT_TAIL =
  'Show me that report as it stands. If it says Degraded, tell me which of the problems ' +
  'above you would deal with first and why; if it says Active, say so in one line and stop.';

/**
 * The prompt and resource-template counts the report prints. Neither SDK offers a public count
 * of its registrations; the wire suite and `test_status_surface.py` pin these against a real
 * `prompts/list` and `resources/templates/list`.
 */
export const SERVED_PROMPTS = 3;
export const SERVED_RESOURCE_TEMPLATES = 2;

/** The line that stands for the queries line when its walk fails. */
export const QUERIES_UNAVAILABLE = 'queries: unavailable';

/**
 * One thing that is wrong. `key` is an ASCII token from a closed set, the only form that may
 * reach the event log; `sentence` is what a person reads. It never carries a tool argument, a
 * memory body, a validated output or a grant name: a layer's kind is reportable, its name is not.
 */
export interface Condition {
  readonly key: string;
  readonly sentence: string;
}

/** `1 prompt` / `2 prompts`. */
export function plural(count: number, word: string): string {
  return count === 1 ? `${count} ${word}` : `${count} ${word}s`;
}

/**
 * The asset pack: `unresolved` (no root can be found), `gone` (the resolved root is no longer a
 * folder), else `null`. No path in the sentence: the two runtimes resolve different ones.
 */
export function assetPackFound(state: string | null): Condition | null {
  if (state === 'unresolved') {
    return {
      key: 'asset-pack-missing',
      sentence:
        'the asset pack cannot be resolved at all, so skills, rubrics and tool ' +
        'descriptions have nothing behind them — reinstall the package, or point ' +
        'BANTAMKIT_ASSETS at a real pack and restart the server.',
    };
  }
  if (state === 'gone') {
    return {
      key: 'asset-pack-missing',
      sentence:
        'the asset pack is gone from where this server resolved it, so skills, ' +
        'rubrics and tool descriptions can no longer be re-read — run ' +
        '`bantamkit-mcp --assets-root` to see where it is looking, then restart.',
    };
  }
  return null;
}

/** Memory layers that could not be listed, by label (`project`, `extra:<grant>`, `profile`). */
export function unreadableLayersFound(labels: string[]): Condition | null {
  if (labels.length === 0) return null;
  const kinds = [...new Set(labels.map((label) => label.split(':')[0]!))].sort();
  return {
    key: 'memory-layer-unreadable',
    sentence:
      `${plural(labels.length, 'memory layer')} could not be read ` +
      `(${plural(kinds.length, 'kind')}: ${kinds.join(', ')}), so an empty recall is not ` +
      'evidence that nothing is saved — check that those store directories exist and ' +
      'are readable.',
  };
}

/**
 * The index is nearly as big as its budget. `size` is `null` when it cannot be read. Integer
 * cross-multiplication, never `size / budget >= 0.9`: two runtimes that each rounded a float
 * could land on opposite sides of the line. At or over the budget it is not "close" (#186).
 */
export function indexPressureFound(size: number | null, budget: number): Condition | null {
  if (size === null || size * 100 < INDEX_PRESSURE_PERCENT * budget) return null;
  const consequence =
    size >= budget
      ? 'so it is full and every save is refused until it is compacted'
      : 'so the next save is close to being refused';
  return {
    key: 'index-budget-low',
    sentence:
      `the memory index is ${size} bytes of a ${budget}-byte budget, ${consequence} — ` +
      'archive or shorten facts with `bantamkit-memory compact`.',
  };
}

/** Only a log that is both on and known to have lost a record is a problem anyone can act on. */
export function eventLogFound(enabled: boolean, writeFailed: boolean): Condition | null {
  if (!(enabled && writeFailed)) return null;
  return {
    key: 'event-log-unwritable',
    sentence:
      'the event log is switched on but a write to it has already failed, so tool ' +
      'outcomes are going unrecorded — check the path in BANTAMKIT_EVENT_LOG and ' +
      'whether its directory is writable.',
  };
}

/**
 * `source` is the recorded origin of this install when it no longer exists, else `null`. The one
 * sentence that names a path: it is the whole actionable content. The remedy is a reinstall by
 * name, since an update where a dangling `file:` install lives is a no-op.
 */
export function installSourceFound(source: string | null): Condition | null {
  if (source === null) return null;
  return {
    key: 'install-source-missing',
    sentence:
      `this server was installed from ${source}, which no longer exists, so nothing ` +
      'can be refreshed in place there — reinstall bantamkit by name from a package registry ' +
      'and restart the server.',
  };
}

/** What the footer's conditions are decided from. */
export interface Observed {
  readonly assetPack: string | null;
  readonly unreadableLabels: string[];
  readonly indexSize: number | null;
  readonly indexBudget: number;
  readonly logEnabled: boolean;
  readonly logWriteFailed: boolean;
  readonly goneSource: string | null;
}

/**
 * Everything wrong, worst first; empty means healthy. The order is severity, since the footer
 * shows the first: a pack that vanished breaks every asset-backed surface, an unreadable layer
 * makes recall answer wrongly, a full index refuses the next save, a broken log costs
 * diagnostics, and a dangling install origin costs nothing until the next update.
 */
export function degradedFrom(seen: Observed): Condition[] {
  const found: Condition[] = [];
  for (const condition of [
    assetPackFound(seen.assetPack),
    unreadableLayersFound(seen.unreadableLabels),
    indexPressureFound(seen.indexSize, seen.indexBudget),
    eventLogFound(seen.logEnabled, seen.logWriteFailed),
    installSourceFound(seen.goneSource),
  ]) {
    if (condition !== null) found.push(condition);
  }
  return found;
}

/**
 * The one line other tools' results carry when something is wrong, `''` when nothing is. A footer
 * on every result is noise, and noise trains a reader to skip it. One shape for any count.
 */
export function degradedNotice(conditions: readonly Condition[]): string {
  if (conditions.length === 0) return '';
  return (
    `⚠️ bantamkit degraded (${conditions.length}): ${conditions[0]!.sentence} ` +
    'Call `bantamkit_status` for the full report.'
  );
}

/** What the report prints. The `...Lines` values are printed as the edge read them. */
export interface StatusValues {
  readonly version: string;
  /** The `build_id`, or the object that says why there is none. */
  readonly build: unknown;
  readonly tools: number;
  readonly prompts: number;
  readonly templates: number;
  /** Facts in the project store, `null` when it cannot be read. */
  readonly facts: number | null;
  readonly indexSize: number | null;
  /** The budget as its edge prints it: an `int` of Python past 1e21 is not a double's text. */
  readonly indexBudget: string;
  readonly root: string;
  readonly logEnabled: boolean;
  readonly updateLine: string;
  readonly storageLines: string[];
  readonly repaired: number;
  /** The usage, queries, skill-audit, miner and reply-native lines, in that order. */
  readonly lastLines: string[];
}

/**
 * The whole answer of `bantamkit_status`. Line 1 is the answer. A new line goes after the ones
 * that exist, so every line keeps its number. The update line is not a condition: a newer
 * version is not a fault.
 */
export function statusText(seen: StatusValues, conditions: readonly Condition[]): string {
  const build = seen.build;
  const lines = [
    `bantamkit ${conditions.length > 0 ? 'Degraded 🟠' : 'Active 🟢'}`,
    `version ${seen.version}, build ` + (typeof build === 'string' ? build : 'unavailable'),
    `serving ${plural(seen.tools, 'tool')}, ${plural(seen.prompts, 'prompt')}, ` +
      `${plural(seen.templates, 'resource template')}`,
    'memory: ' +
      (seen.facts === null
        ? 'the project store could not be read'
        : `${plural(seen.facts, 'fact')} in the project store`) +
      ', index ' +
      (seen.indexSize === null ? 'unreadable' : `${seen.indexSize}`) +
      ` of ${seen.indexBudget} bytes` +
      // #142: the store this line counts, by path, since the walk may pick one up above the project.
      `; bound to ${seen.root}`,
    `event log: ${seen.logEnabled ? 'on' : 'off'}`,
    seen.updateLine,
    ...seen.storageLines,
    `read-repaired: ${seen.repaired} this process`,
    ...seen.lastLines,
  ];
  if (conditions.length > 0) {
    lines.push(`${plural(conditions.length, 'problem')}:`);
    for (const condition of conditions) lines.push(`- ${condition.sentence}`);
  }
  return lines.map((line) => oneLine(line)).join('\n');
}
