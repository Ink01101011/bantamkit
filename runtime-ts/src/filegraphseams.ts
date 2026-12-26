/**
 * The seam of `filegraph.ts` (#316 J105-PT55): the CPython `dict` of the ledger, what is asked of the
 * agent and of a caller's arguments, and the file. This file is NOT compiled: each export is an
 * `[[adapter]]` row whose Python half is the CPython call.
 */
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';

import type { Agent, ToolDef as ToolDefClass } from './agent.js';
import { ToolDef } from './agent.js';
import { loadTool } from './assets.js';
import { Tool } from './client.js';
import { pyBool, pyStr, pyTypeName } from './contractseams.js';
import { normJoin } from './docseams.js';
import type { FileAccessGraph, FileRead } from './filegraph.js';
import { asPyOSError, pyReadText } from './memory/pyfs.js';
import { parseJsonPlainHostDepth } from './pyjson.js';

/** `{}`: the ledger, a `dict` on Python. */
export function newReads(): Map<string, FileRead> {
  return new Map();
}

export function readsGet(reads: Map<string, FileRead>, path: string): FileRead | null {
  return reads.get(path) ?? null;
}

/** `reads[key] = record`; a list or an object cannot be a key. */
export function readsSet(reads: Map<string, FileRead>, key: unknown, record: unknown): void {
  if (typeof key === 'object' && key !== null) throw named('TypeError', `unhashable type: '${pyTypeName(key)}'`);
  reads.set(key as string, record as FileRead);
}

export function readsValues(reads: Map<string, FileRead>): FileRead[] {
  return [...reads.values()];
}

/** `dict(readers or {})`. */
export function copyReaders(readers: unknown): Record<string, string> {
  return pyBool(readers) ? { ...(readers as Record<string, string>) } : {};
}

/** `readers.get(tool)`: the reader's path argument, or null for a tool that reads no file. */
export function readerArg(readers: Record<string, string>, tool: string): string | null {
  return Object.hasOwn(readers, tool) ? readers[tool]! : null;
}

/** `kwargs.get(name)`. */
export function argumentOf(args: unknown, name: string): unknown {
  return Object.hasOwn(args as object, name) ? (args as Record<string, unknown>)[name] : null;
}

/** `posixpath.normpath(str(raw))`: the path as the ledger holds it. No link is resolved, no case folded. */
export function normPath(raw: unknown): string {
  return normJoin('', pyStr(raw));
}

function named(name: string, message: string): Error {
  const error = new Error(message);
  error.name = name;
  return error;
}

/** `text.encode()`: a lone surrogate has no UTF-8 form. */
function encoded(text: string): Buffer {
  const at = [...text].findIndex((ch) => ch.length === 1 && ch >= '\ud800' && ch <= '\udfff');
  if (at < 0) return Buffer.from(text, 'utf8');
  const code = [...text][at]!.charCodeAt(0).toString(16);
  throw named('UnicodeEncodeError', `'utf-8' codec can't encode character '\\u${code}' in position ${at}: surrogates not allowed`);
}

/** `len(text.encode())`. */
export function utf8Length(text: string): number {
  return encoded(text).length;
}

/** `hashlib.sha256(text.encode()).hexdigest()`. */
export function sha256Hex(text: string): string {
  return createHash('sha256').update(encoded(text)).digest('hex');
}

/** `ToolDef(tool=tool, handler=handler)`, the class a caller builds. */
export function toolDef(tool: unknown, handler: unknown): ToolDefClass {
  return new ToolDef(tool as Tool, handler);
}

/** `agent.tools[:] = [graph._wrap(td) for td in agent.tools]`. */
export function wrapTools(agent: unknown, graph: FileAccessGraph): void {
  const { tools } = agent as Agent;
  tools.splice(0, tools.length, ...tools.map((held) => graph._wrap(held) as ToolDefClass));
}

/**
 * The agent's own `registerTool` (`register_tool` on Python) replaced by one that wraps first, so a
 * reader registered after `use(graph)` is wrapped too. A tool named by a text is built here, as the
 * agent builds it.
 */
export function wrapRegistration(agent: unknown, graph: FileAccessGraph): void {
  const held = agent as Agent;
  const original = held.registerTool.bind(held);
  held.registerTool = (tool: ToolDefClass | string, handler: unknown = null): void => {
    let def = tool;
    if (typeof def === 'string') {
      const asset = loadTool(def);
      def = new ToolDef(new Tool(asset.name, asset.description, asset.parameters), handler);
    }
    original(graph._wrap(def) as ToolDefClass);
  };
}

export function registerOn(agent: unknown, tooldef: unknown): void {
  (agent as Agent).registerTool(tooldef as ToolDefClass);
}

export function addSystemOn(agent: unknown, text: string): void {
  (agent as Agent).addSystem(text);
}

/** The handler of a wrapped reader: it asks `graph._observe` with the arguments as one record. */
export function readerHandler(graph: FileAccessGraph, tool: string, pathArg: string, inner: unknown): unknown {
  return (args: unknown) => graph._observe(tool, pathArg, inner, args);
}

/** The handler of `file_graph`. */
export function renderHandler(graph: FileAccessGraph): unknown {
  return () => graph.render();
}

/** `Path(path).write_text(text, encoding="utf-8", newline="\n")`. */
export function writeText(path: string, text: string): void {
  try {
    writeFileSync(path, text, 'utf8');
  } catch (error) {
    throw asPyOSError(error, path, undefined, 'crt');
  }
}

/** `json.loads(Path(path).read_text(encoding="utf-8"))`. */
export function loadDocument(path: string): unknown {
  return parseJsonPlainHostDepth(pyReadText(path));
}

const FIELDS: readonly string[] = ['path', 'tool', 'digest', 'count', 'changed'];

/**
 * `record = FileRead(**entry)` and `[entry["path"], record]`, with what CPython says of an entry that
 * is no saved record. `count` and `changed` may be absent, as in a ledger of an older form.
 */
export function loadedRead(entry: unknown, make: (...fields: unknown[]) => unknown): unknown[] {
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
    throw named('TypeError', `bantamkit.filegraph.FileRead() argument after ** must be a mapping, not ${pyTypeName(entry)}`);
  }
  const held = entry as Record<string, unknown>;
  const unknown = Object.keys(held).find((name) => !FIELDS.includes(name));
  if (unknown !== undefined) throw named('TypeError', `FileRead.__init__() got an unexpected keyword argument '${unknown}'`);
  const missing = FIELDS.slice(0, 3).filter((name) => !Object.hasOwn(held, name)).map((name) => `'${name}'`);
  if (missing.length > 0) {
    const last = missing.pop()!;
    const listed = missing.length === 0 ? last : `${missing.join(', ')}${missing.length > 1 ? ',' : ''} and ${last}`;
    const count = missing.length + 1;
    throw named('TypeError', `FileRead.__init__() missing ${count} required positional argument${count > 1 ? 's' : ''}: ${listed}`);
  }
  const record = make(
    held['path'],
    held['tool'],
    held['digest'],
    Object.hasOwn(held, 'count') ? held['count'] : 1,
    Object.hasOwn(held, 'changed') ? held['changed'] : false,
  );
  return [held['path'], record];
}
