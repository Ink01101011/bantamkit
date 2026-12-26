/**
 * What the eval harness hands an agent to work with (#316 J105-PT61, from `evalrun.py`): the catalogue
 * tools, a task's workspace files, the document reader pair and the `paste` arm's system message.
 * Written once here and compiled to Python by crabpot. How a handler is called (keywords on Python,
 * one record on Node) is `evalloopseams.ts`.
 */
import { ToolDef } from './agent.js';
import { assetsRoot, loadTool } from './assets.js';
import { pyBelow } from './budgetseams.js';
import { Tool } from './client.js';
import { documentError, documentOffsetPastEnd, documentPage, documentPaste, documentUnknown } from './contractrender.js';
import { pyBool, pyGet, pyItem, pyStr, pyStrJoin } from './contractseams.js';
import { documentNoRows, renderManifest } from './docmanifest.js';
import { DEFAULT_ROW_LIMIT, Document, DocumentReadError, extract, page, PAGE_MAX_BYTES, PAGE_MAX_ROWS } from './docread.js';
import type { DocumentFixture } from './evaldocs.js';
import { comparisonRefusal, pyIntOr, pySorted, toolHandler } from './evalloopseams.js';
import { pyIsInt } from './evalseams.js';
import { loadDocument, utf8Length } from './filegraphseams.js';
import { pyJoin } from './memory/pyfs.js';
import { pyLower } from './pysem.js';

// ------------------------------------------------- the catalogue (its data is an asset)

const ITEM_SCHEMA = {
  type: 'object',
  required: ['item'],
  properties: { item: { type: 'string' } },
};

function catalog(): unknown {
  return loadDocument(pyJoin(assetsRoot(), 'evals', 'fixtures', 'catalog.json'));
}

function lookupTool(name: string, description: string, field: string): ToolDef {
  const answer = (given: unknown): string => {
    const item = pyItem(given, 'item') as string;
    const key = pyLower(item);
    const entry = pyGet(catalog(), key, null);
    if (entry === null) return `error: unknown item '${item}'. known items: ${pyStr(pySorted(catalog()))}`;
    return `${key} ${field}: ${pyStr(pyItem(entry, field))}`;
  };
  return new ToolDef(new Tool(name, description, ITEM_SCHEMA), toolHandler('lookup', answer));
}

/** The tools a task names under `tools:` beside the workspace pair. */
export const BUILTIN_TOOLS: Record<string, ToolDef> = {
  price_lookup: lookupTool('price_lookup', 'Get the unit price of an item', 'price'),
  stock_lookup: lookupTool('stock_lookup', 'Get the stock count of an item', 'stock'),
};

// ------------------------------------------------------------------------- the workspace

export const WORKSPACE_TOOLS: readonly string[] = ['read_file', 'list_files'];

const PATH_SCHEMA = {
  type: 'object',
  required: ['path'],
  properties: { path: { type: 'string' } },
};

/** Per-task file tools over the task's `workspace:` mapping (path to content). */
export function workspaceTools(workspace: unknown): Record<string, ToolDef> {
  const readFile = (given: unknown): string => {
    const path = pyItem(given, 'path') as string;
    const content = pyGet(workspace, path, null);
    if (content === null) return `error: unknown file '${pyStr(path)}'. available: ${pyStr(pySorted(workspace))}`;
    return content as string;
  };
  const listFiles = (_given: unknown): string => pyStrJoin('\n', pySorted(workspace));
  return {
    read_file: new ToolDef(
      new Tool('read_file', 'Read the full content of one file by its exact path', PATH_SCHEMA),
      toolHandler('read_file', readFile),
    ),
    list_files: new ToolDef(
      new Tool('list_files', 'List all file paths in the workspace', { type: 'object', properties: {} }),
      toolHandler('list_files', listFiles),
    ),
  };
}

// ------------------------------------------------------------------- the document reader
//
// A DESCRIBER and a PAGER, and the split is what makes an over-window corpus readable at all.
// `document_list` answers "what exists" once; `document_read` answers "what is at offset N". Neither
// searches: a `find`-shaped argument is a FINDER, a different axis, and adding one would make the
// result unable to say whether the reader bought anything.

export const DOCUMENT_PAGE_ROW_LIMIT: number = DEFAULT_ROW_LIMIT;
export const DOCUMENT_PAGE_MAX_ROWS: number = PAGE_MAX_ROWS;
/**
 * Under the loop's `observation_budget` with room for the lines added after `page` has sliced. The
 * ceiling has to be the READER's: the loop cuts an over-budget observation in band and the model then
 * reads a page that lies about where it stopped; `page` stops on a row boundary and says so.
 */
export const DOCUMENT_PAGE_MAX_BYTES: number = PAGE_MAX_BYTES;

/**
 * A model's spelling of a number, bent to the argument the reader takes. The loop already turns `"50"`
 * into `50`; what it cannot decide is what an omitted or null argument means. What does not convert is
 * passed on as it is, so the reader's own validation is what speaks.
 */
export function documentInt(value: unknown, fallback: number): unknown {
  return value === null || value === undefined ? fallback : pyIntOr(value);
}

function readPage(name: string, doc: Document, given: unknown): string {
  const part = pyGet(given, 'part', null);
  const key = pyBool(part) ? (part as string) : 0;
  let target;
  try {
    target = doc.part(key);
  } catch (error) {
    if (!(error instanceof DocumentReadError)) throw error;
    return documentError(error.message); // names every part it does have
  }
  const start = documentInt(pyGet(given, 'offset', null), 0);
  let rows = documentInt(pyGet(given, 'limit', null), DOCUMENT_PAGE_ROW_LIMIT);
  // An offset of 0 is not past the end of a part with NO rows: it has a sentence of its own, the one
  // the MCP server says (`wire.mjs`, `read: id 12`).
  if (target.rowCount === 0) return documentNoRows(target.name, name);
  // `page` would answer an empty page with no next offset, which reads as "the part ended here": a
  // dead end the model cannot tell from a real one.
  if (pyIsInt(start) && !pyBelow(start, target.rowCount)) return documentOffsetPastEnd(target.name, start, target.rowCount);
  if (pyIsInt(rows) && !pyBelow(rows, DOCUMENT_PAGE_MAX_ROWS)) rows = DOCUMENT_PAGE_MAX_ROWS;
  const refusal = comparisonRefusal(start, rows);
  if (refusal !== null) return documentError(refusal);
  // `page`'s own refusal, said here because a number past 2**53 keeps its digits in `pyStr`.
  if (pyBelow(start, 0) || pyBelow(rows, 1)) {
    return documentError(`offset must be >= 0 and limit >= 1, got ${pyStr(start)} and ${pyStr(rows)}`);
  }
  const got = page(doc, key, start as number, rows as number, DOCUMENT_PAGE_MAX_BYTES);
  return documentPage(name, got.part, got.offset, got.rows, got.totalRows, got.nextOffset, got.truncatedBytes);
}

/**
 * The pair, bound to the documents this run materialised.
 *
 * Extraction happens once here and not per call: `page` slices an already rendered `Document`, and a
 * per-call `extract` would price the tool by the corpus size. It extracts again and does not reuse what
 * `materialiseDocuments` parsed, because a `DocumentFixture` is a MEASUREMENT record.
 */
export function documentTools(fixtures: readonly DocumentFixture[]): ToolDef[] {
  const docs = new Map<string, Document>();
  for (const fixture of fixtures) docs.set(fixture.name, extract(fixture.path));
  const names = [...docs.keys()];
  const first = names.length > 0 ? names[0]! : '';
  // `renderManifest` is the ONE renderer, shared with the MCP reader: the reader counts what the
  // rendering left out, the contract words it, this only carries it.
  const list = (_given: unknown): string => renderManifest(docs);
  const read = (given: unknown): string => {
    const asked = pyGet(given, 'document', null);
    const name = pyBool(asked) ? (asked as string) : first;
    const doc = docs.get(name);
    if (doc === undefined) return documentUnknown(name, pySorted(names));
    return readPage(name, doc, given);
  };
  return [
    assetTool('document_list', toolHandler('list_documents', list)),
    assetTool('document_read', toolHandler('read_document', read)),
  ];
}

function assetTool(name: string, handler: unknown): ToolDef {
  const asset = loadTool(name);
  return new ToolDef(new Tool(asset.name, asset.description, asset.parameters), handler);
}

// ------------------------------------------------------------------------- the paste arm

/**
 * ONE constant over BOTH document corpora, not tuned per corpus: the size of the COMPLETE small one.
 * The small cell is a level comparison only if the paste is whole there, so it cannot be lower, and
 * every byte above it spends the margin that keeps the large paste inside the served window
 * (`docs/eval-data/2026-08-20-document-read-bar.md` §10.2 and its AMENDMENT 1, §12). Changing it is
 * another amendment, never a silent adjustment.
 */
export const PASTE_MAX_BYTES = 8621;

/**
 * The `paste` arm's system message: the head of the corpus, cut on a row boundary (§10.2 of the bar).
 *
 * Whole rows are added in declaration order while the running total, each row PLUS its newline, stays
 * within `PASTE_MAX_BYTES`; the row that would cross it stops the part, because half a row is a value
 * the model can misread as a whole one. One running total over every part, not a ceiling per part: it is
 * a ceiling on what the SYSTEM PROMPT carries. A part reached with nothing left is still announced with
 * its true row count and no rows.
 */
export function pasteHead(fixtures: readonly DocumentFixture[]): string {
  let remaining = PASTE_MAX_BYTES;
  const entries: Record<string, unknown>[] = [];
  for (const fixture of fixtures) {
    const doc = extract(fixture.path);
    for (const part of doc.parts) {
      const kept: string[] = [];
      for (const row of part.rows) {
        const cost = utf8Length(row) + 1;
        if (cost > remaining) break;
        remaining -= cost;
        kept.push(row);
      }
      entries.push({
        document: fixture.name,
        kind: doc.kind,
        index: part.index,
        part: part.name,
        row_count: part.rowCount,
        rows: kept,
      });
    }
  }
  return documentPaste(entries);
}
