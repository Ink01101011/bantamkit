/**
 * The tools that tell the state of the server and of a file: `build_identity`, `bantamkit_status`
 * and `bantamkit_read`.
 */
import { realpathSync } from 'node:fs';

import {
  bantamkitReadUnknownPart,
  documentError,
  documentManifest,
  documentOffsetPastEnd,
  documentPage,
} from '../../contractrender.js';
import {
  DEFAULT_ROW_LIMIT,
  DocumentReadError,
  extract,
  page,
  PAGE_MAX_BYTES,
  PAGE_MAX_ROWS,
  type Document,
  type Page,
  type Part,
} from '../../docread.js';
import type { DetailValue } from '../../eventlog.js';
import { asPyOSError, PyOSError } from '../../memory/pyfs.js';
import { statFile } from '../../storage/statstamp.js';
import type { Decision, ToolArgs, ToolFamily, ToolHost } from '../toolrun.js';

function buildIdentity(args: ToolArgs, host: ToolHost): Decision {
  const reply = host.identity();
  // The COUNT of underivable fields, not the fields: a code digest differs between the runtimes.
  const listed = reply.t === 'dict' ? reply.v.get('unavailable') : undefined;
  const unavailable = listed !== undefined && listed.t === 'list' ? listed.v.length : 0;
  return { reply, outcome: unavailable ? 'partial' : 'complete', detail: { unavailable } };
}

/** No record and no notice: the report observes, and it names every condition itself. */
function bantamkitStatus(args: ToolArgs, host: ToolHost): Decision {
  return { reply: { t: 'str', v: host.status(args.flag('detail') === true) }, outcome: null };
}

/**
 * The last `docread.extract` result of one server, and what it was OF. ONE entry: two callers that
 * alternate cost one parse per call, which is what no cache costs, and a `Document` can hold 16 MiB.
 */
class DocumentCache {
  private key: string | null = null;
  private doc: Document | null = null;

  /** The cached document for `key`, or `null`; a `null` key never matches. */
  get(key: string | null): Document | null {
    if (key === null || key !== this.key) return null;
    return this.doc;
  }

  put(key: string | null, doc: Document): void {
    if (key === null) return;
    this.key = key;
    this.doc = doc;
  }
}

function cacheOf(host: ToolHost): DocumentCache {
  let cache = host.state.get('documentCache') as DocumentCache | undefined;
  if (cache === undefined) {
    cache = new DocumentCache();
    host.state.set('documentCache', cache);
  }
  return cache;
}

/**
 * What identifies the bytes at `path` (realpath, size, mtime in ns), or `null`: "do not cache". A
 * path that cannot be keyed must not change what the caller reads, so nothing is refused here. A
 * rewrite inside one timestamp tick that keeps the size is not seen.
 */
function documentKey(path: string): string | null {
  try {
    const [mtimeNs, size] = statFile(path);
    // NUL cannot occur in a path on either platform, so the join is unambiguous.
    return `${realpathSync(path)}\0${size}\0${mtimeNs}`;
  } catch {
    return null;
  }
}

/** A rejection of the filesystem, on Node: a number `errno` AND the `syscall` it came from. */
function isFsError(e: unknown): boolean {
  const err = e as { errno?: unknown; syscall?: unknown };
  return e instanceof Error && typeof err.errno === 'number' && typeof err.syscall === 'string';
}

/** The sentence's subject when `extract` refused the file; anything else goes on up. */
function refusalOf(e: unknown, path: string): unknown {
  // A `PyOSError` the reader raised itself is already the reference's sentence.
  if (e instanceof DocumentReadError || e instanceof PyOSError) return e;
  if (isFsError(e)) return asPyOSError(e, path, undefined, 'crt');
  throw e;
}

const worded = (reply: string, outcome: string, detail: Record<string, DetailValue>): Decision => ({
  reply: { t: 'str', v: reply },
  outcome,
  detail,
});

/**
 * The reader on the MCP surface (job43): `docread` digests, `contract` words it. NOT ON THE ROSTER
 * since job50 I5. The record is the branch taken, never the reply, and never a path, a part name or
 * a row. `limit` is clamped to `[1, 200]` and `offset` to `>= 0`: a client may ignore the schema.
 */
function bantamkitRead(args: ToolArgs, host: ToolHost): Decision {
  const path = args.text('path');
  const part = args.optionalText('part');
  const offsetArg = args.integer('offset');
  const start = offsetArg === null ? 0 : Math.max(0, offsetArg);
  const limitArg = args.integer('limit');
  const rows = limitArg === null ? DEFAULT_ROW_LIMIT : Math.max(1, Math.min(limitArg, PAGE_MAX_ROWS));
  const cache = cacheOf(host);
  const key = documentKey(path);
  let doc = cache.get(key);
  if (doc === null) {
    try {
      doc = extract(path);
    } catch (e) {
      return worded(documentError(refusalOf(e, path)), 'refused-unreadable', {});
    }
    // A refusal is not cached: the next call reaches the reader again.
    cache.put(key, doc);
  }
  const detail: Record<string, DetailValue> = { kind: doc.kind, parts: doc.parts.length };
  if (part === null) {
    const reply = documentManifest(
      doc.parts.map((p) => ({
        document: path,
        kind: doc.kind,
        index: p.index,
        part: p.name,
        row_count: p.rowCount,
        rows: p.rows,
        omissions: p.omissions.map((o) => o.asDict()),
      })),
      doc.omissions.length ? [{ document: path, omissions: doc.omissions.map((o) => o.asDict()) }] : [],
    );
    detail['rows'] = doc.parts.reduce((sum, p) => sum + p.rowCount, 0);
    detail['bytes'] = doc.textBytes;
    return worded(reply, 'manifest', detail);
  }
  let target: Part;
  try {
    target = doc.part(part);
  } catch (e) {
    if (!(e instanceof DocumentReadError)) throw e;
    const reply = bantamkitReadUnknownPart(part, path, doc.parts.map((p) => p.name));
    return worded(reply, 'refused-unknown-part', detail);
  }
  if (target.rowCount === 0) {
    return worded(documentError(`"${target.name}" in ${path} has no rows`), 'refused-offset', detail);
  }
  if (start >= target.rowCount) {
    return worded(documentOffsetPastEnd(target.name, start, target.rowCount), 'refused-offset', detail);
  }
  const got: Page = page(doc, part, start, rows, PAGE_MAX_BYTES);
  detail['rows'] = got.rows.length;
  const { text: body } = got;
  detail['bytes'] = Buffer.byteLength(body, 'utf8');
  const reply = documentPage(
    path,
    got.part,
    got.offset,
    got.rows,
    got.totalRows,
    got.nextOffset,
    got.truncatedBytes,
    'bantamkit_read_page_next',
  );
  return worded(reply, 'page', detail);
}

export const STATE_TOOLS: ToolFamily = [
  ['build_identity', buildIdentity],
  ['bantamkit_status', bantamkitStatus],
  ['bantamkit_read', bantamkitRead],
];
