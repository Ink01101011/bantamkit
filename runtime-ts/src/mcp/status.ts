/**
 * `bantamkit_status`, the degraded footer, and the conditions both are built from: the Node
 * edge. What they look at is `statusread.ts` and what they SAY is `statuscore.ts`, both compiled
 * for Python; here is what only Node holds: the bound memory, the log, the install.
 *
 * A port of the block of the same name in `runtime-py/src/bantamkit/mcpserver.py`. The
 * contract both runtimes emit is `docs/status.md`, and `tools/conformance/suites/wire.mjs`
 * compares the two reports with line 2's build digest masked — the one value
 * `docs/porting.md` already rules divergent, because it fingerprints the executing tree and
 * these are two trees. If you find yourself needing a SECOND mask, something is diverging
 * that the contract says should not.
 *
 * WHY A TOOL RESULT AND NOT A NOTIFICATION, MEASURED BEFORE ANY OF THIS WAS WRITTEN.
 * The request this answers is "let me SEE that the server is alive", and the obvious
 * implementation — push a line at the host — does not exist on any of the five hosts
 * bantamkit targets. Claude Code's own binary carries the sentence `modern protocol
 * revision with no unsolicited notification path`, and its proprietary `claude/channel`
 * capability is gated six ways, one of which is `provider !== "firstParty"` — that rules
 * out Copilot on its own. bantamkit's host log says the same from the running side:
 * `"protocolEra":"modern"` in every `Connection established` record, and ten records of
 * `Channel notifications skipped: server did not declare claude/channel capability`. So the
 * only surface every host is guaranteed to render is a TOOL RESULT, and that is what all
 * three pieces are. Nothing here pushes and nothing here declares `claude/channel`.
 *
 * THE THREE PIECES AND WHO EACH ONE IS FOR:
 *   * `bantamkit_status` — a tool. The MODEL can call it, so an agent mid-conversation can
 *     answer "is this thing working" without the operator leaving the transcript.
 *   * a same-named PROMPT — `prompts/list` was empty on both runtimes while both advertised
 *     `prompts: {listChanged: false}`. A prompt is what a PERSON invokes.
 *   * the FOOTER — one line appended to the OTHER tools' results, and only when something is
 *     wrong. Never on a healthy call: a footer on every result is noise, noise trains the
 *     reader to stop reading, and the one time it matters it is then invisible.
 */
import { homedir } from 'node:os';

import type { EventLog } from '../eventlog.js';
import { Memory } from '../memory/component.js';
import { grantsCondition as grantsConditionOf, type StoreBinding } from '../memory/layers.js';
import { INDEX_PRESSURE_PERCENT } from '../memory/store.js';
import { statusLine } from '../memory/usage.js';
import { statusLine as queriesStatusLine } from '../memory/queries.js';
import type { MemoryStore } from '../memory/store.js';
import { statusLine as replyNativeStatusLine } from '../replynative.js';
import { statusLine as minerStatusLine } from '../skillmine.js';
import { statusLine as skillStatusLine } from '../skillreport.js';
import { currentCwd, statusLines } from '../storage/tiers.js';
import { updateLine } from '../updatecheck.js';
import {
  QUERIES_UNAVAILABLE,
  assetPackFound,
  eventLogFound,
  indexPressureFound,
  installSourceFound,
  statusText,
  type Condition,
} from './statuscore.js';
import {
  assetPackState,
  degraded,
  factCount,
  goneSource,
  indexSize,
  reported,
  type Served,
} from './statusread.js';
import { Undetermined, currentInstall } from './identity.js';
import type { Install } from './identity.js';

export {
  SERVED_PROMPTS,
  SERVED_RESOURCE_TEMPLATES,
  STATUS_NAME,
  STATUS_PROMPT_DESCRIPTION,
  STATUS_PROMPT_TAIL,
  STATUS_PROMPT_TITLE,
  degradedNotice,
  plural,
} from './statuscore.js';
export type { Condition } from './statuscore.js';

/**
 * `INDEX_PRESSURE_PERCENT` is re-exported here, where it used to be DEFINED, so that
 * `import { INDEX_PRESSURE_PERCENT } from './mcp/status.js'` keeps resolving. It moved down
 * to `memory/store.ts` in job46 (J46-5, mirroring the reference's J46-4):
 * `MemoryStore.compact` is the remedy the sentence below names, and it cannot clear a warning
 * whose line it cannot see. The comment that says why the number is 90 moved with it.
 */
export { INDEX_PRESSURE_PERCENT };

export function assetPackCondition(): Condition | null {
  return assetPackFound(assetPackState());
}

export function indexPressureCondition(memory: Memory): Condition | null {
  return indexPressureFound(indexSize(memory.store.root), memory.store.indexBudget);
}

export function eventLogCondition(log: EventLog): Condition | null {
  return eventLogFound(log.enabled, log.writeFailed);
}

export function installSourceCondition(install: Install | null): Condition | null {
  return installSourceFound(goneSource(install === null ? null : install.source));
}

/**
 * The shape, or nothing. A shape that could not be derived is a REPORTED gap.
 *
 * `buildIdentity` is where that gap is named, with its reason. It is not a degraded condition:
 * an install this code cannot classify is not, on that evidence, an install that is broken, and
 * a footer on every tool call saying otherwise would be the noise `degradedNotice` exists to
 * avoid.
 */
function currentInstallOrNull(): Install | null {
  try {
    return currentInstall();
  } catch (e) {
    if (!(e instanceof Undetermined)) throw e;
    return null;
  }
}

/** What the compiled half reads of this server. Two private fields of `Memory` are read by element access. */
function served(memory: Memory, log: EventLog): Served {
  const install = currentInstallOrNull();
  const layers = memory['layers'] as ReadonlyArray<readonly [string, MemoryStore, boolean]>;
  const binding = memory['binding'] as StoreBinding | null;
  return {
    root: memory.store.root,
    indexBudget: memory.store.indexBudget,
    layers: layers.map(([label, store]) => [label, store.root]),
    projectStore: binding === null ? null : binding.path,
    logEnabled: log.enabled,
    logWriteFailed: log.writeFailed,
    source: install === null ? null : install.source,
  };
}

/** Everything wrong right now, worst first; an empty array means healthy. Runs on every tool call. */
export function degradedConditions(memory: Memory, log: EventLog): Condition[] {
  return degraded(served(memory, log));
}

/** The grants config beside the bound project store, read now, is refused (`reported`). */
export function grantsCondition(memory: Memory): Condition | null {
  const binding = memory['binding'] as StoreBinding | null;
  return grantsConditionOf(binding === null ? null : binding.path);
}

/** What `bantamkit_status` (tool and prompt) reports: `degradedConditions` and what is looked at on demand only. */
export function reportConditions(memory: Memory, log: EventLog): Condition[] {
  return reported(served(memory, log));
}

/**
 * The whole answer `bantamkit_status` returns; the words and their order are `statusText`.
 *
 * `build` is the one field that is not comparable across runtimes: it fingerprints the running
 * tree (`docs/porting.md`). `identity` arrives as an argument, unlike the reference's: it needs
 * the package and SDK versions, which the server resolves. `detail` (job78) is the one argument
 * value that reaches this. The server's state is read in the order the lines are printed.
 */
export function statusReport(
  memory: Memory,
  log: EventLog,
  conditions: readonly Condition[],
  identity: ReadonlyMap<string, unknown>,
  tools: number,
  prompts: number,
  templates: number,
  sampling = false,
  detail = false,
): string {
  const version = identity.get('version') as string;
  return statusText(
    {
      version,
      build: identity.get('build_id'),
      tools,
      prompts,
      templates,
      facts: factCount(memory.store.root),
      indexSize: indexSize(memory.store.root),
      indexBudget: `${memory.store.indexBudget}`,
      root: memory.store.root,
      logEnabled: log.enabled,
      // `updatecheck` opens one file; `cli.ts` stays the only module reaching `selfupdate.js`.
      updateLine: updateLine(version),
      storageLines: statusLines(memory, homedir(), currentCwd(), detail),
      repaired: memory.repaired,
      lastLines: [
        statusLine(...memory.usageCensus()),
        queriesLine(memory),
        skillStatusLine(homedir()),
        minerStatusLine(homedir(), sampling),
        replyNativeStatusLine(homedir()),
      ],
    },
    conditions,
  );
}

/** The queries line, or its stand-in when the walk throws. The reference's `_queries_line`. */
function queriesLine(memory: Memory): string {
  try {
    return queriesStatusLine(...memory.queriesCoverage());
  } catch {
    return QUERIES_UNAVAILABLE;
  }
}
