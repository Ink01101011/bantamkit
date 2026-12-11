/**
 * Locate and load the language-agnostic asset pack.
 *
 * #316 G11 (J103-D3): written once here and compiled to Python by `tools/ts2py`
 * (`runtime-py/src/bantamkit/_generated/assets.py`; `bantamkit/assets.py` is its shim). The one
 * per-runtime fact, where each runtime's own installed package keeps its pack, is the seam
 * `assetsseams.ts` (FORCED: each registry installs its own package). Every answer is the one the
 * hand-written Python module gave before J103-D3; Node moved to it (A1-A3, J99-1's families,
 * directions accepted by the owner as Q10 on 2026-12-11):
 *
 * - A1: a path is built and printed as `pathlib` builds it (`pyJoin`, `str(PurePath(...))`), so
 *   `BANTAMKIT_ASSETS=/x//y/` is the root `/x/y`, and a `..` in the override stays in every path
 *   the loaders open and name, for the OS to resolve;
 * - A2: `loadTool` over a manifest without `name` (or one that is not an object) raises CPython's
 *   `KeyError` / `TypeError`, where Node answered a Tool of `undefined`s;
 * - A3: a JSON asset is read by `pyjson` (CPython's `json.loads`): `NaN` / `Infinity` read, an int
 *   past 2**53 exact (a `bigint` here), a malformed file refused with CPython's sentence.
 */
import { dirname, resolve } from 'node:path';

import { packagedAssetsDir, repoAssetsDir } from './assetsseams.js';
import { BantamError } from './errors.js';
import { pyExists, pyJoin, pyReadText } from './memory/pyfs.js';
import { parseJsonHostDepth, PyJSONDecodeError, type PyValue } from './pyjson.js';
import { PyKeyError, PyTypeError } from './pysem.js';

export class AssetNotFound extends BantamError {}

/** The agent-facing view of a tool asset — Python's `bantamkit.client.Tool`. */
export interface Tool {
  name: string;
  description: string;
  parameters: unknown;
}

/**
 * The three arms, in order.
 *
 *   1. `$BANTAMKIT_ASSETS`, as `pathlib` reads it (A1: `/x//y/` is `/x/y`; a `..` is kept), no
 *      existence check — the override wins even when it is wrong, so a wrong override fails
 *      naming itself rather than falling through to a pack the operator did not ask for.
 *   2. The pack this runtime's installed package carries (`assetsseams.ts`). **The arm npx and
 *      an installed wheel use.**
 *   3. The repository pack, for a development checkout (`assetsseams.ts`, resolved through
 *      symlinks on this arm only).
 *
 * The existence checks are `Path.exists()` (`pyExists`): a pack the OS will not let us look at
 * raises its `OSError` rather than reading as absent.
 */
export function assetsRoot(): string {
  const env = process.env.BANTAMKIT_ASSETS;
  if (env) {
    return pyJoin(env);
  }
  const packaged = packagedAssetsDir();
  if (pyExists(packaged)) {
    return packaged;
  }
  const repo = repoAssetsDir();
  if (pyExists(repo)) {
    return repo;
  }
  throw new AssetNotFound('no assets directory found; set BANTAMKIT_ASSETS');
}

/**
 * job66/#145: the one path every loader below builds, and the containment check on it.
 *
 * `name` is a BARE asset name — `memory`, `shiftwork-checkpoint`, `memory_recall` — and
 * nothing else. Before this, each loader joined `name` under its directory verbatim, so a
 * caller passing user input could read any `.json`/`.md` on disk: `loadSchema('../../x')`
 * parsed a file outside the pack. A name holding a path separator (`/` or `\`, either
 * platform's), `..`, a drive colon or a NUL is refused BEFORE any filesystem access, and the
 * joined path is then checked LEXICALLY to sit directly inside `<root>/<kind>s/` — lexically,
 * not by `realpath`, because a pack is allowed to be a symlink farm and the check is about the
 * name, not about the disk. The refusal is an `AssetNotFound`, so the MCP resource handler's
 * `unknown skill asset: <name>` answer is unchanged.
 */
function assetPath(kind: string, name: string, ext: string): string {
  const dir = pyJoin(assetsRoot(), `${kind}s`);
  const path = pyJoin(dir, `${name}${ext}`);
  if (
    [...'/\\:\u0000'].some((c) => name.includes(c)) ||
    name.includes('..') ||
    dirname(resolve(path)) !== resolve(dir)
  ) {
    throw new AssetNotFound(`${kind} asset name is not a bare name: ${name}`);
  }
  return path;
}

/** The text of one asset (`Path.read_text(encoding='utf-8')`), or the loader's `AssetNotFound`. */
function readAsset(kind: string, name: string, ext: string): string {
  const path = assetPath(kind, name, ext);
  if (!pyExists(path)) {
    throw new AssetNotFound(`${kind} asset not found: ${path}`);
  }
  return pyReadText(path);
}

/**
 * `json.loads` of a JSON asset (A3), as the tagged value `pyjson` reads.
 *
 * A text that is not JSON is `pyjson`'s `PyJSONDecodeError`, CPython's sentence, with the `name`
 * `SyntaxError`: the name `JSON.parse`'s refusal had, which `shiftwork.ts`'s `accountingSchema`
 * reads to answer `ACCOUNTING_SHAPE_UNREADABLE`. CPython's class name, `JSONDecodeError`, waits
 * until that catch also holds `PyJSONDecodeError` (J103-D3: `shiftwork.ts` is J103-A3's in wave 1).
 */
function readJsonAsset(kind: string, name: string): PyValue {
  const text = readAsset(kind, name, '.json');
  try {
    return parseJsonHostDepth(text);
  } catch (e) {
    if (e instanceof PyJSONDecodeError) e.name = 'SyntaxError';
    throw e;
  }
}

/** 2**53: the widest int a double holds exactly at both ends, as `_js_num` and the J99-1 tags count it. */
const EXACT = 9007199254740992n;

/**
 * The value `json.loads` built, as plain JS: a dict an object (an own data property per key,
 * `__proto__` included, in the dict's order), a list an array, an int a number when a double holds
 * it exactly and a `bigint` past 2**53 (A3: `JSON.parse` rounded it), a float a number (`NaN` and
 * the infinities included).
 *
 * Breadth first, without recursion: `json.loads` reads deeper than either runtime's stack allows a
 * recursive walk (CPython 3.12 to ~9,994 levels), and a document it read must not then be refused
 * here. Each node's children follow each other in `nodes`, from `first[i]`; they are lowered before
 * their parent because `nodes` is walked backwards.
 */
function plain(doc: PyValue): unknown {
  const nodes: PyValue[] = [doc];
  const first: number[] = [];
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i]!;
    first.push(nodes.length);
    if (node.t === 'list') {
      for (const item of node.v) nodes.push(item);
    } else if (node.t === 'dict') {
      for (const item of node.v.values()) nodes.push(item);
    }
  }
  const out: unknown[] = [];
  for (let i = 0; i < nodes.length; i += 1) out.push(null);
  for (let i = nodes.length - 1; i >= 0; i -= 1) {
    const node = nodes[i]!;
    const at = first[i]!;
    if (node.t === 'list') {
      const items: unknown[] = [];
      for (let j = 0; j < node.v.length; j += 1) items.push(out[at + j]);
      out[i] = items;
    } else if (node.t === 'dict') {
      const pairs: [string, unknown][] = [];
      for (const key of node.v.keys()) pairs.push([key, out[at + pairs.length]]);
      out[i] = Object.fromEntries(pairs);
    } else if (node.t === 'int') {
      out[i] = node.v >= -EXACT && node.v <= EXACT ? Number(node.v) : node.v;
    } else if (node.t === 'null') {
      out[i] = null;
    } else {
      out[i] = node.v;
    }
  }
  return out[0];
}

/**
 * `data[key]` over a decoded JSON value, as CPython answers it (A2): a dict without the key is a
 * `KeyError`, a list or a str subscripted by a str and any other value the `TypeError` CPython
 * raises.
 */
function pyItem(data: PyValue, key: string): void {
  if (data.t === 'dict') {
    if (!data.v.has(key)) throw new PyKeyError(key);
    return;
  }
  if (data.t === 'list') throw new PyTypeError('list indices must be integers or slices, not str');
  if (data.t === 'str') throw new PyTypeError("string indices must be integers, not 'str'");
  throw new PyTypeError(`'${data.t === 'null' ? 'NoneType' : data.t}' object is not subscriptable`);
}

/**
 * Return one tool asset VERBATIM — every key, including the ones no surface uses.
 *
 * `loadTool` below narrows the same file to the three fields a model is shown. This
 * returns the whole manifest entry, because a server has to read `surfaces` (may I
 * register this at all?) and `output_schema` (what do I advertise as the return shape?)
 * and neither belongs on the agent-facing `Tool`.
 */
export function loadToolAsset(name: string): Record<string, unknown> {
  return plain(readJsonAsset('tool', name)) as Record<string, unknown>;
}

/**
 * The agent-facing view of a tool asset: name, description, input schema.
 *
 * The three keys are named EXPLICITLY rather than splatted. `assets/tools/` is shared by
 * two tool surfaces and carries fields that only the MCP one consumes; a loader that
 * passed the dict through would add them to every tool definition an eval-run model is
 * shown, changing the agent surface every time the manifest grows. Each key is read as
 * `data["name"]` reads it (A2), in this order.
 */
export function loadTool(name: string): Tool {
  const doc = readJsonAsset('tool', name);
  for (const key of ['name', 'description', 'parameters']) pyItem(doc, key);
  const data = plain(doc) as Record<string, unknown>;
  return {
    name: data['name'] as string,
    description: data['description'] as string,
    parameters: data['parameters'],
  };
}

/** Return a JSON Schema asset (parsed) — e.g. the shift-work checkpoint contract. */
export function loadSchema(name: string): Record<string, unknown> {
  return plain(readJsonAsset('schema', name)) as Record<string, unknown>;
}

export function loadSkill(name: string): string {
  return readAsset('skill', name, '.md');
}

/** A reply-native directive (`assets/langs/<name>.md`, #292), trailing newline stripped. */
export function loadLang(name: string): string {
  return readAsset('lang', name, '.md').replace(/[\r\n]+$/, '');
}
