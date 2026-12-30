/**
 * What every file of the hot index shares: a document, the part a term lives in, the hashes and the one
 * serialisation. It imports nothing that reaches `hotindex.ts` or the store.
 */
import { createHash } from 'node:crypto';

import { dumpJsValue } from '../pyjson.js';
import { nodeRealpath } from './realpath.js';

export const SHARDS = 16;
export const DUPLICATE = 'duplicate name';

export type Field = 'name' | 'description' | 'keywords';

export interface IndexDoc {
  file: string;
  name: string;
  description: string;
  type: string;
  keywords: string[];
  links: string[];
  tags: string[];
  refs: string[];
  /** Decimal: `mtime_ns` is past 2**53, which a JS number rounds. */
  mtime_ns: string;
  size: number;
}

/** The first 16 hex characters of sha256 over the realpath, as UTF-8 (`usage.storeId`). */
export function sha16(p: string): string {
  return createHash('sha256').update(nodeRealpath(p), 'utf8').digest('hex').slice(0, 16);
}

/**
 * The shard a term lives in: the first 32 bits of sha256 over its UTF-8, mod `SHARDS` — the
 * reference's `shard_of`. A lone surrogate (a prompt is not a file) hashes as U+FFFD here and
 * as itself there; no indexed term holds one, so the term is absent either way.
 */
export function shardOf(term: string): number {
  // Memoized (#316 G4, J90-P4): a held index answers the same few query terms on every recall,
  // and the hash is most of a lookup's cost in the generated Python. A pure function of the
  // term, so the memo changes no answer; it is emptied at SHARD_MEMO_MAX terms.
  const got = SHARD_MEMO.get(term);
  if (got !== undefined) return got;
  const i = parseInt(createHash('sha256').update(term, 'utf8').digest('hex').slice(0, 8), 16) % SHARDS;
  if (SHARD_MEMO.size >= SHARD_MEMO_MAX) SHARD_MEMO = new Map();
  SHARD_MEMO.set(term, i);
  return i;
}

const SHARD_MEMO_MAX = 4096;
let SHARD_MEMO = new Map<string, number>();

/** The print of a text of the index: the first 16 hex characters of sha256 over it, as UTF-8. */
export function printOf(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16);
}

/**
 * The index's one serialisation; the reference's `hotindex.dumps`. `avgdl` is a float even when
 * it is integral: Python writes `4.0`, where `fromJs` would write 4 (`dumpJsValue`'s float key).
 */
export function dumpIndex(value: unknown): string {
  return dumpJsValue(value, { sortKeys: true, ensureAscii: false, separators: [',', ':'] }, 'avgdl');
}
