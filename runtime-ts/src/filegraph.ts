/**
 * The file access graph: which paths a run has read, via which tool, and whether they changed.
 * Deterministic: the write path never involves a model.
 *
 * #316 J105-PT55: written once here and compiled to Python by crabpot
 * (`runtime-py/src/bantamkit/_generated/filegraph.py`; `bantamkit/filegraph.py` is its Python
 * surface). The names of the fields and methods are Python's. What is asked of the agent, of a
 * caller's arguments and of the file is `filegraphseams.ts`.
 *
 * The hook adapter has a filegraph of its own (`hookadapter.ts`, over the operator's reads) and
 * shares no rule with this one: it keys on transcript, path as given, offset and limit, compares
 * mtime and size, and refuses a repeat once. Here the key is the normalised path, the comparison is
 * of what the reader answered, and a repeat is answered, never refused.
 */
import { callHandler, pyAttr } from './agentseams.js';
import { loadSkill, loadTool } from './assets.js';
import { Tool } from './client.js';
import { pyAdd, pyBool, pyIter, pyJsonDumps, pyStr } from './contractseams.js';
import {
  addSystemOn,
  argumentOf,
  copyReaders,
  loadDocument,
  loadedRead,
  newReads,
  normPath,
  readerArg,
  readerHandler,
  readsGet,
  readsSet,
  readsValues,
  registerOn,
  renderHandler,
  sha256Hex,
  toolDef,
  utf8Length,
  wrapRegistration,
  wrapTools,
  writeText,
} from './filegraphseams.js';
import { truncate } from './textutil.js';

/** What the ledger holds of one path. */
export class FileRead {
  path: string;
  tool: string;
  digest: string;
  count: number;
  changed: boolean;

  constructor(path: string, tool: string, digest: string, count = 1, changed = false) {
    this.path = path;
    this.tool = tool;
    this.digest = digest;
    this.count = count;
    this.changed = changed;
  }
}

/**
 * Per-run counters for the read ledger, so a run can report what the ledger saw.
 *
 * One instance per `FileAccessGraph`, and the graph is constructed once per run, so the grain is per
 * run by construction. Every byte field is measured AFTER the loop's own truncation: these count
 * bytes that reach the transcript, not bytes a handler happened to hold.
 *
 * `reader_calls` counts every invocation of a wrapped reader, including the ones the ledger cannot
 * see; `unrecorded_reader_calls` is exactly that carve-out: the path argument was absent, or the
 * observation carried the harness-wide `error:` failure convention. So `reader_calls` is the honest
 * attempt count and `recorded_reader_calls` is the one that reconciles with `reads`. A rate whose
 * numerator comes from the ledger (`repeat_reader_calls`, `collapsed_calls`) must use
 * `recorded_reader_calls` as its denominator.
 */
export class ReadAccounting {
  reader_calls = 0;
  unrecorded_reader_calls = 0;
  repeat_reader_calls = 0;
  collapsed_calls = 0;
  /**
   * SIGNED: bytes removed minus bytes added, so it goes negative when the marker is longer than the
   * observation it replaced; `annotate_marker_bytes` is bytes added. Neither is clamped: a floor at
   * zero would report a cost as a break-even.
   */
  collapsed_bytes = 0;
  annotate_marker_bytes = 0;
  /**
   * `query`'s cost splits into a per-request constant (the tool schema and the skill, counted once
   * here) and what the `file_graph` tool actually returned; they are weighted differently.
   */
  query_setup_bytes = 0;
  query_render_bytes = 0;

  get recorded_reader_calls(): number {
    return this.reader_calls - this.unrecorded_reader_calls;
  }

  get query_bytes(): number {
    return this.query_setup_bytes + this.query_render_bytes;
  }
}

function newRead(path: unknown, tool: unknown, digest: unknown, count: unknown, changed: unknown): FileRead {
  return new FileRead(path as string, tool as string, digest as string, count as number, changed as boolean);
}

/**
 * Records every declared file-read tool call; annotates repeats, collapses unchanged repeats to a
 * short marker (verify on repeat), and exposes the map as a `file_graph` tool.
 */
export class FileAccessGraph {
  /** Tool name to the name of its path argument. */
  readers: Record<string, string>;
  annotate: boolean;
  cache: boolean;
  query: boolean;
  reads: Map<string, FileRead>;
  accounting: ReadAccounting;
  /** Learned from the agent at `setup`; null is "no budget known", and the byte columns do not cut. */
  observation_budget: number | null;

  constructor(readers: Record<string, string> | null = null, annotate = true, cache = true, query = true) {
    this.readers = copyReaders(readers);
    this.annotate = annotate;
    this.cache = cache;
    this.query = query;
    this.reads = newReads();
    this.accounting = new ReadAccounting();
    this.observation_budget = null;
  }

  /**
   * Bytes `text` occupies in the transcript, i.e. after the loop truncates it: above the budget a
   * collapse's saving is capped at the budget.
   */
  _context_len(text: string): number {
    if (this.observation_budget === null) return utf8Length(text);
    return utf8Length(truncate(text, this.observation_budget));
  }

  /** Attach to `agent` for one run: wrap its readers, now and as they are registered. */
  setup(agent: unknown): void {
    // Read before anything is wrapped: the accounting must know the budget the loop will apply after
    // this component returns, or every byte column overstates.
    this.observation_budget = pyAttr(agent, 'observation_budget') as number;
    wrapTools(agent, this);
    wrapRegistration(agent, this);
    if (pyBool(this.query)) {
      const asset = loadTool('file_graph');
      const tool = new Tool(asset.name, asset.description, asset.parameters);
      const skill = loadSkill('file-graph');
      registerOn(agent, toolDef(tool, renderHandler(this)));
      addSystemOn(agent, skill);
      this.accounting.query_setup_bytes = utf8Length(pyJsonDumps(tool.to_wire())) + utf8Length(skill);
    }
  }

  /** A reader's `ToolDef` behind the ledger; any other tool itself. */
  _wrap(tooldef: unknown): unknown {
    const tool = pyAttr(tooldef, 'tool');
    const name = pyAttr(tool, 'name') as string;
    const pathArg = readerArg(this.readers, name);
    if (pathArg === null) return tooldef;
    return toolDef(tool, readerHandler(this, name, pathArg, pyAttr(tooldef, 'handler')));
  }

  /** One call of a wrapped reader: what the model reads for it. */
  async _observe(tool: string, pathArg: string, inner: unknown, args: unknown): Promise<string> {
    this.accounting.reader_calls += 1;
    const observation = pyStr(await callHandler(inner, args));
    const raw = argumentOf(args, pathArg);
    // `error:` is the harness-wide failure convention (the agent emits it too), so genuine file
    // content starting with "error:" is invisible to the ledger. Counted rather than dropped: a run
    // that asks ten times for a path that does not exist records zero reads.
    if (raw === null || observation.startsWith('error:')) {
      this.accounting.unrecorded_reader_calls += 1;
      return observation;
    }
    return this._record(tool, normPath(raw), observation);
  }

  _record(tool: string, path: string, observation: string): string {
    const digest = sha256Hex(observation);
    const prior = readsGet(this.reads, path);
    if (prior === null) {
      readsSet(this.reads, path, new FileRead(path, tool, digest));
      return observation;
    }
    prior.count = pyAdd(prior.count, 1) as number;
    this.accounting.repeat_reader_calls += 1;
    prior.tool = tool;
    const unchanged = prior.digest === digest;
    prior.changed = pyBool(prior.changed) ? prior.changed : !unchanged;
    prior.digest = digest;
    if (unchanged && pyBool(this.cache)) {
      const size = utf8Length(observation);
      const marker = `[file-graph] ${path} unchanged since your last read — ${size} bytes not repeated (read #${pyStr(prior.count)} via ${tool})`;
      // `size` is the model-facing wording. The COLUMN is what the transcript stops carrying, marker
      // included and truncation applied, so it never overstates the saving; it is signed, since the
      // marker runs about 100 bytes and collapsing a smaller file ADDS bytes.
      this.accounting.collapsed_calls += 1;
      this.accounting.collapsed_bytes += this._context_len(observation) - this._context_len(marker);
      return marker;
    }
    if (pyBool(this.annotate)) {
      const note = unchanged ? 'unchanged since your last read' : 'CHANGED since your last read';
      const annotated = `[file-graph] read #${pyStr(prior.count)} of ${path} via ${tool} — ${note}\n${observation}`;
      // Signed too: above the budget the loop's truncation can eat part of the observation instead.
      this.accounting.annotate_marker_bytes += this._context_len(annotated) - this._context_len(observation);
      return annotated;
    }
    return observation;
  }

  /** The map as the `file_graph` tool answers it. */
  render(): string {
    const lines: string[] = [];
    for (const r of readsValues(this.reads)) {
      const state = pyBool(r.changed) ? 'changed' : 'unchanged';
      lines.push(`${pyStr(r.path)} — ${pyStr(r.count)} read(s) via ${pyStr(r.tool)}, ${state}`);
    }
    const rendered = lines.length === 0 ? 'no files read yet' : lines.join('\n');
    this.accounting.query_render_bytes += this._context_len(rendered);
    return rendered;
  }

  /** The ledger as one line of JSON, the same bytes on both runtimes. */
  save(path: string): void {
    const records: unknown[] = [];
    for (const r of readsValues(this.reads)) {
      records.push({ path: r.path, tool: r.tool, digest: r.digest, count: r.count, changed: r.changed });
    }
    writeText(path, pyJsonDumps(records));
  }

  /**
   * Restore a saved ledger. Precondition: only resume a ledger together with the transcript it was
   * built against: restored entries collapse repeat reads to markers, which a model that never saw
   * the original content cannot act on. A damaged file raises; the records before the bad one stay.
   */
  load(path: string): void {
    for (const entry of pyIter(loadDocument(path))) {
      const held = loadedRead(entry, newRead);
      readsSet(this.reads, held[0], held[1]);
    }
  }
}
