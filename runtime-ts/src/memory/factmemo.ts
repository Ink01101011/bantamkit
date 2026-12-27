/**
 * What `MemoryStore.readFact` keeps of the fact files it parsed: for the life of a process, by the
 * file's text (`getRead`), and for one save, by the file's stat (`SaveReads`).
 */
import type { Fact } from './factfile.js';
import { PyScalar } from './pyyaml.js';

/**
 * What `readFact` answered, by path, beside the text it read: every save and every recall from the
 * files reads every fact, and a server runs for days. An answer from here still opens the file and
 * compares its text, so an edit is seen at once, whatever its size and time. Emptied when it was
 * given more than `READ_MAX` UTF-16 code units of text.
 */
const READ = new Map<string, readonly [string, Fact]>();
const READ_MAX = 1 << 22;
const readSize = { chars: 0 };

/** The text read from `path` and the fact it gave, if they are kept. */
export function getRead(path: string): readonly [string, Fact] | undefined {
  return READ.get(path);
}

/** Keep `fact`, which shares no list with a caller's, as what `text`, read from `path`, gave. */
export function putRead(path: string, text: string, fact: Fact): void {
  readSize.chars += text.length;
  if (readSize.chars > READ_MAX) {
    READ.clear();
    readSize.chars = text.length;
  }
  READ.set(path, [text, fact]);
}

/** The facts one save has read, by path, each beside the `lstatStamp` taken before its file was opened. */
export type SaveReads = Map<string, readonly [string, Fact]>;

/** `value` with every list and mapping rebuilt; text and a `PyScalar` cannot change. */
function copied(value: unknown): unknown {
  if (value === null || typeof value !== 'object' || value instanceof PyScalar) return value;
  if (Array.isArray(value)) return value.map((v: unknown): unknown => copied(v));
  // `fromEntries`, so that a `__proto__` key stays a key.
  return Object.fromEntries(Object.entries(value).map(([k, v]): [string, unknown] => [k, copied(v)]));
}

/** `fact` sharing nothing with it that can change. */
export function copyFact(fact: Fact): Fact {
  const copy: Fact = { ...fact, links: copied(fact.links) as Fact['links'], keywords: [...fact.keywords!] };
  if (fact.extra !== undefined) copy.extra = copied(fact.extra) as Fact['extra'];
  if (fact.created !== null && typeof fact.created !== 'string') copy.created = copied(fact.created) as Fact['created'];
  if (fact.last_recalled !== null && typeof fact.last_recalled !== 'string') copy.last_recalled = copied(fact.last_recalled) as Fact['last_recalled'];
  if (fact.outcome !== null && typeof fact.outcome !== 'string') copy.outcome = copied(fact.outcome) as Fact['outcome'];
  if (fact.status !== null && typeof fact.status !== 'string') copy.status = copied(fact.status) as Fact['status'];
  return copy;
}
