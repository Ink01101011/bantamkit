/**
 * The places where Python answers for a function of the fact codec (#316, J105-PT82). Not
 * compiled: on Node each calls the function it is handed. In Python the rows of `crabpot.toml`
 * answer the store's read and write with `bantamkit.memory.factcodec`, which holds Python values
 * (`int`, `date`, ...), caches the read and hands the generated store its own shapes; and
 * `wellFormed` with a `str` check that skips the UTF-16 regex.
 */

/** `parseFrontmatter`'s answer: the codec `read` of `front`. */
export function storeFrontmatter<T>(front: string, read: (front: string) => T): T {
  return read(front);
}

/** `formatFact`'s answer: the codec `write` of `fact`. */
export function storeFactText<T>(fact: T, write: (fact: T) => string): string {
  return write(fact);
}

/** `wellFormed`'s answer: `replace` of `text`, which changes nothing where no surrogate is lone. */
export function skipWellFormed(text: string, replace: (text: string) => string): string {
  return replace(text);
}
