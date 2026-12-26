/**
 * The memory tools: `memory_save`, `memory_recall`, `memory_compact`, `memory_dream` and
 * `memory_queries`. The store decides; each handler hands its sentence on and takes the record
 * from the outcome, never from the words.
 */
import type { DetailValue } from '../../eventlog.js';
import { refusedByStore } from '../../memory/store.js';
import { fromJs } from '../../pyjson.js';
import { RECALL_NEEDS_QUERY_OR_FILE } from '../../touch/recallfile.js';
import type { Decision, ToolArgs, ToolFamily, ToolHost } from '../toolrun.js';

function memorySave(args: ToolArgs, host: ToolHost): Decision {
  const outcome = host.memory.saveOutcome(
    args.text('type'),
    args.text('name'),
    args.text('description'),
    args.text('body'),
    args.texts('links'),
    args.texts('keywords'),
    args.texts('queries'),
    args.optionalText('outcome'),
    args.optionalText('status'),
  );
  const detail: Record<string, DetailValue> = {};
  // Only when a log is on: `indexAccounting` reads `facts/` again.
  if (host.logging) {
    const [indexBytes, budget] = host.memory.indexAccounting();
    detail['budget'] = budget;
    if (indexBytes !== null) detail['index_bytes'] = indexBytes;
  }
  return { reply: { t: 'str', v: outcome.reply }, outcome: outcome.status, detail };
}

function memoryRecall(args: ToolArgs, host: ToolHost): Decision {
  // Clamped to the advertised bounds, not refused: a client may ignore the schema.
  let k = args.integer('k');
  if (k !== null) k = Math.max(1, Math.min(k, 5));
  const includeArchived = args.flag('include_archived') === true;
  // `file` wins over `query`, and the reply says so; neither is the one refusal added here.
  const file = args.optionalText('file');
  const query = args.optionalText('query');
  let outcome;
  if (file !== null) {
    outcome = host.memory.recallFile(file, k, query);
  } else {
    if (query === null) throw refusedByStore(RECALL_NEEDS_QUERY_OR_FILE);
    outcome = host.memory.recallOutcome(query, k, undefined, true, includeArchived, null, null, args.optionalText('outcome'));
  }
  const detail: Record<string, DetailValue> = {
    budget: outcome.budget,
    candidates: outcome.candidates,
    layers: outcome.layers,
    reached: outcome.reached,
    returned: outcome.returned,
    unreadable: outcome.unreadable,
  };
  if (outcome.source !== null) detail['source'] = outcome.source;
  if (file !== null) detail['file'] = true;
  return { reply: { t: 'str', v: outcome.reply }, outcome: outcome.status, detail };
}

function memoryCompact(args: ToolArgs, host: ToolHost): Decision {
  // No floor here: the store clamps `reserve` itself.
  const outcome = host.memory.compactOutcome(args.integer('reserve'));
  const detail: Record<string, DetailValue> = {
    archived: outcome.archived,
    budget: outcome.budget,
    index_after: outcome.indexAfter,
    index_before: outcome.indexBefore,
  };
  return { reply: { t: 'str', v: outcome.reply }, outcome: outcome.status, detail };
}

function memoryDream(args: ToolArgs, host: ToolHost): Decision {
  // It writes into the user's home directory, so a call that does not say is the preview.
  const dryRun = args.flag('dry_run');
  const outcome = host.memory.dreamOutcome(dryRun === null ? true : dryRun);
  const detail: Record<string, DetailValue> = {
    absolutised: outcome.absolutised,
    consumed: outcome.consumed,
    dry_run: outcome.dryRun,
    merged: outcome.merged,
  };
  return { reply: { t: 'str', v: outcome.reply }, outcome: outcome.status, detail };
}

/** No `facts`: the facts that have no likely-prompt queries. With `facts`: theirs are written. */
function memoryQueries(args: ToolArgs, host: ToolHost): Decision {
  const answer =
    args.raw('facts').t === 'null'
      ? host.memory.queriesMissing()
      : host.memory.queriesWrite(args.plain('facts') as unknown[]);
  const result = answer['result'];
  return { reply: fromJs(answer), outcome: typeof result === 'string' ? result : 'unknown' };
}

export const MEMORY_TOOLS: ToolFamily = [
  ['memory_save', memorySave],
  ['memory_recall', memoryRecall],
  ['memory_compact', memoryCompact],
  ['memory_dream', memoryDream],
  ['memory_queries', memoryQueries],
];
