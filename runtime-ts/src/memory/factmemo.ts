/** The memo of parsed fact files that `MemoryStore.readFact` keeps for the life of a process. */
import type { Fact } from './factfile.js';

/**
 * What `readFact` answered, by path, beside the text it read: a save reads every fact three times,
 * the index and the store each read them, and a server runs for days. Every read still opens the
 * file and compares its text, so an edit is seen at once, whatever its size and time. Emptied when
 * it was given more than `READ_MAX` UTF-16 code units of text.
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
