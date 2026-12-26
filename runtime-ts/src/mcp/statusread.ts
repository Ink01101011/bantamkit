/**
 * What the degraded footer and `bantamkit_status` look at on disk, and the order they look in. Compiled to
 * `runtime-py/src/bantamkit/_generated/statusread.py`; `statuscore.ts` decides and words what is found. The edges
 * (`status.ts`, `mcpserver.py`) hand in what only they hold: the bound memory, the event log and the origin of the
 * install.
 *
 * EVERY CONDITION IS OBSERVED, NOT INFERRED, and the cost is bounded because `degraded` runs on every tool call: one
 * `stat` for the pack, one directory listing per memory layer, one `stat` for the index, one for the install origin.
 * No fact file is opened.
 */
import { join } from 'node:path';

import { AssetNotFound, assetsRoot } from '../assets.js';
import { countFacts, grantsCondition } from '../memory/layers.js';
import { PyOSError } from '../memory/pyfs.js';
import { statSync } from '../osfs.js';
import { olderHooksCondition } from '../updatesignal.js';
import { isDirectory, originState } from './identitycore.js';
import { degradedFrom, type Condition } from './statuscore.js';

/** A running server's memory and log, as their runtime holds them now. */
export interface Served {
  /** The folder of the writable store. */
  readonly root: string;
  readonly indexBudget: number;
  /** Label and folder of each bound layer. */
  readonly layers: [string, string][];
  /** The project store the walk or a pin named; `null` for a memory bound with `--store`, which reads no grants. */
  readonly projectStore: string | null;
  readonly logEnabled: boolean;
  readonly logWriteFailed: boolean;
  /** Where this install came from, when that is recorded. */
  readonly source: string | null;
}

/**
 * The size of the store's `index.md` on disk, `null` if it cannot be read.
 *
 * THE STAT, NOT THE PARSE: `Memory.indexAccounting()` reads every fact file, which a footer on every call cannot pay.
 * A store whose facts were edited behind the server's back has a stale `index.md`, and this reports the stale size:
 * the condition is a warning, and the check that refuses a save still measures the parse.
 *
 * ABSENT IS 0 AND UNREADABLE IS `null`: a store never saved to spends nothing of its budget; one whose folder refuses
 * a `stat` has an unknown index, and 0 would claim infinite headroom when there may be none.
 */
export function indexSize(root: string): number | null {
  try {
    return statSync(join(root, 'index.md')).size;
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === undefined) throw e;
    return code === 'ENOENT' ? 0 : null;
  }
}

/** Is the pack this build loads still there? A running server can lose it after it read the descriptions. */
export function assetPackState(): string | null {
  let root: string;
  try {
    root = assetsRoot();
  } catch (e) {
    if (!(e instanceof AssetNotFound)) throw e;
    return 'unresolved';
  }
  return isDirectory(root) ? null : 'gone';
}

/** The labels of the layers that cannot be LISTED: "unreadable" as recall means it. */
export function unreadableLabels(layers: [string, string][]): string[] {
  return layers.filter(([, root]) => factCount(root) === null).map(([label]) => label);
}

/** How many facts a store holds, `null` when its folder cannot be listed. */
export function factCount(root: string): number | null {
  try {
    return countFacts(root);
  } catch (e) {
    if (e instanceof PyOSError) return null;
    throw e;
  }
}

/** The origin when it is known to be gone. The install's shape is read once a process, and this every time. */
export function goneSource(source: string | null): string | null {
  return source !== null && originState(source).present === false ? source : null;
}

/** Everything wrong right now, worst first (`degradedFrom`); empty means healthy. */
export function degraded(served: Served): Condition[] {
  return degradedFrom({
    assetPack: assetPackState(),
    unreadableLabels: unreadableLabels(served.layers),
    indexSize: indexSize(served.root),
    indexBudget: served.indexBudget,
    logEnabled: served.logEnabled,
    logWriteFailed: served.logWriteFailed,
    goneSource: goneSource(served.source),
  });
}

/**
 * What `bantamkit_status` (tool and prompt) reports: `degraded`, then the grants config beside the project store when
 * it is refused as it stands now (the next start will refuse, and the prompt hook recalls nothing meanwhile), then
 * hooks written by an older version. ON DEMAND ONLY: reading that config parses a file and resolves every grant,
 * which the footer's cost excludes.
 */
export function reported(served: Served): Condition[] {
  const found = degraded(served);
  for (const condition of [grantsCondition(served.projectStore), olderHooksCondition()]) {
    if (condition !== null) found.push(condition);
  }
  return found;
}
