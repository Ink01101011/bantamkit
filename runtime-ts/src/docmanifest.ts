/**
 * One rendering of a `docread.Document` as a manifest, for every caller that has one.
 *
 * #316 J105-PT52: written once here and compiled to Python by crabpot
 * (`runtime-py/src/bantamkit/_generated/docmanifest.py`; `bantamkit/docmanifest.py` is its shim).
 *
 * Register entries (b) and (h), `docs/roadmap-toolbox.md` row 8. The entry
 * `{document, kind, index, part, row_count, rows, omissions}` that `documentManifest` takes was built
 * by hand in the eval harness and again in the MCP server, and the two did not agree about a part
 * with no rows. It is its own module because the entry is the contract layer's input shape, not the
 * reader's, and `docread` is deliberately ignorant of who renders it: this adapter reads fields off
 * what it is handed and takes the sentences from the contract.
 *
 * `documentNoRows` is the one sentence that is not in `assets/contracts/default.yaml`; moving it
 * there is a contract change and is registered, not done here.
 */
import { documentError, documentManifest } from './contractrender.js';
import { pyStr } from './contractseams.js';
import { oneLine, shownName } from './textutil.js';

/** What is read off a `docread` omission: its primitive form. */
export interface ManifestOmission {
  asDict(): unknown;
}

/** What is read off a `docread` part. */
export interface ManifestPart {
  readonly index: number;
  readonly name: string;
  readonly rowCount: number;
  readonly rows: readonly string[];
  readonly omissions: readonly ManifestOmission[];
}

/** What is read off a `docread` document. */
export interface ManifestDocument {
  readonly kind: string;
  readonly parts: readonly ManifestPart[];
  readonly omissions: readonly ManifestOmission[];
}

/**
 * The PART-grain entries for one document, keyed by the label the caller uses: a path on the MCP
 * surface, a fixture name in the eval harness. The label is the only thing about this rendering that
 * legitimately differs between the two; everything else is a fact about the bytes.
 */
export function manifestEntries(document: string, doc: Pick<ManifestDocument, 'kind' | 'parts'>): Record<string, unknown>[] {
  // Sheets that name one part share its omissions, which can be thousands: each list is made once.
  const made = new Map<readonly ManifestOmission[], unknown[]>();
  const primitive = (omissions: readonly ManifestOmission[]): unknown[] => {
    let list = made.get(omissions);
    if (list === undefined) {
      list = omissions.map((omission) => omission.asDict());
      made.set(omissions, list);
    }
    return list;
  };
  return doc.parts.map((part) => ({
    document,
    kind: doc.kind,
    index: part.index,
    part: part.name,
    row_count: part.rowCount,
    rows: part.rows,
    omissions: primitive(part.omissions),
  }));
}

/**
 * The DOCUMENT-grain entries: what the container holds that belongs to no part. Empty when the
 * document has no such omissions: `documentManifest` renders it as it did before the disclosure
 * existed.
 */
export function packageEntries(document: string, doc: Pick<ManifestDocument, 'omissions'>): Record<string, unknown>[] {
  if (doc.omissions.length === 0) return [];
  return [{ document, omissions: doc.omissions.map((omission) => omission.asDict()) }];
}

/** The manifest for one or many (label, document) pairs, as one observation. */
export function renderManifest(documents: Iterable<readonly [string, ManifestDocument]>): string {
  const parts: Record<string, unknown>[] = [];
  const packages: Record<string, unknown>[] = [];
  for (const [document, doc] of documents) {
    for (const entry of manifestEntries(document, doc)) parts.push(entry);
    for (const entry of packageEntries(document, doc)) packages.push(entry);
  }
  return documentManifest(parts, packages);
}

/**
 * The refusal for a part that has no rows at all, NOT an offset past the end: `documentOffsetPastEnd`
 * over it prints `numbered 0 to -1`, a range with no members, about an offset of 0, which is not past
 * anything. The string is pinned on the wire for both runtimes by `tools/conformance/suites/wire.mjs`
 * (`read: id 12`).
 */
export function documentNoRows(part: unknown, document: unknown): string {
  return documentError(`"${shownName(pyStr(part))}" in ${oneLine(pyStr(document))} has no rows`);
}
