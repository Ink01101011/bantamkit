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
import { PyBuiltinValueError } from './contractseams.js';
import { BantamError } from './errors.js';
import { nestedDeeperThan, nestedTooDeeply, PARSE_JSON_DEPTH } from './jsondepth.js';
import { pyExists, pyJoin, pyReadText } from './memory/pyfs.js';
import { parseJsonHostDepth, parseJsonPlainHostDepth, PyJSONDecodeError } from './pyjson.js';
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
  return readAssetAt(kind, assetPath(kind, name, ext));
}

/** `readAsset` at a path `assetPath` built. */
function readAssetAt(kind: string, path: string): string {
  if (!pyExists(path)) {
    throw new AssetNotFound(`${kind} asset not found: ${path}`);
  }
  return pyReadText(path);
}

/**
 * `json.loads` of a JSON asset (A3), as plain data: `pyjson.parseJsonPlainHostDepth`, the value
 * CPython's decoder builds lowered as J103-D3's `plain` lowered the tagged value (a dict an object
 * with an own data property per key, `__proto__` included, in the dict's order; a list an array; an
 * int a number when a double holds it exactly and a `bigint` past 2**53, which `JSON.parse` rounded;
 * a float a number, `NaN` and the infinities included), at any depth `json.loads` read. J103-D7:
 * one call, which never builds the tagged tree on Python (the generated `plain` over it cost 0.8 ms
 * on the large schema).
 *
 * A text that is not JSON is `pyjson`'s `PyJSONDecodeError`, CPython's sentence, with the `name`
 * `SyntaxError`: the name `JSON.parse`'s refusal had, which `shiftwork.ts`'s `accountingSchema`
 * reads to answer `ACCOUNTING_SHAPE_UNREADABLE`. CPython's class name, `JSONDecodeError`, waits
 * until that catch also holds `PyJSONDecodeError` (J103-D3: `shiftwork.ts` is J103-A3's in wave 1).
 *
 * A document nested deeper than `PARSE_JSON_DEPTH` is refused before it is parsed, as the
 * `ValueError` (`PyBuiltinValueError`) `nestedTooDeeply` words with `what` (`<kind> asset <path>`),
 * on every loader (#316 G11 A3, J103-DM; J103-AY's refusal for `loadToolAsset`, one limit and one
 * sentence): past it CPython's `json.loads` raised `RecursionError` and Node's parser `RangeError`,
 * each at its own depth (about 9,994 on CPython 3.12, 1,562 on a cold Node stack).
 */
function decodeAsset(text: string, what: string): unknown {
  if (nestedDeeperThan(text, PARSE_JSON_DEPTH)) throw new PyBuiltinValueError(nestedTooDeeply(what));
  try {
    return parseJsonPlainHostDepth(text);
  } catch (e) {
    if (e instanceof PyJSONDecodeError) e.name = 'SyntaxError';
    throw e;
  }
}

/**
 * `data[key]` over a decoded JSON value, as CPython answers it (A2): a dict without the key is a
 * `KeyError`, a list or a str subscripted by a str and any other value the `TypeError` CPython
 * raises. Which other value (`int` or `float`: `1` and `1.0` are one number in JS) is the tag of
 * the document `text` holds, read again: a scalar, so the read cannot refuse.
 */
function pyItem(data: unknown, key: string, text: string): void {
  if (typeof data === 'object' && data !== null && !Array.isArray(data)) {
    if (!Object.hasOwn(data, key)) throw new PyKeyError(key);
    return;
  }
  if (Array.isArray(data)) throw new PyTypeError('list indices must be integers or slices, not str');
  if (typeof data === 'string') throw new PyTypeError("string indices must be integers, not 'str'");
  const t = parseJsonHostDepth(text).t;
  throw new PyTypeError(`'${t === 'null' ? 'NoneType' : t}' object is not subscriptable`);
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
  // #316 J103-AY (J103-AX's deep-pack finding, the M6 family): a manifest nested past
  // `PARSE_JSON_DEPTH` is refused before it is parsed (`decodeAsset`).
  return readJsonAsset('tool', name) as Record<string, unknown>;
}

/**
 * The decoded JSON asset `<kind>s/<name>.json` (`decodeAsset`, whose depth refusal names it), and
 * its text, which `loadTool` reads again for a `TypeError`'s type name.
 */
function readJsonAssetText(kind: string, name: string): [unknown, string] {
  const path = assetPath(kind, name, '.json');
  const text = readAssetAt(kind, path);
  return [decodeAsset(text, `${kind} asset ${path}`), text];
}

function readJsonAsset(kind: string, name: string): unknown {
  return readJsonAssetText(kind, name)[0];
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
  const [decoded, text] = readJsonAssetText('tool', name);
  const data = decoded as Record<string, unknown>;
  for (const key of ['name', 'description', 'parameters']) pyItem(data, key, text);
  return {
    name: data['name'] as string,
    description: data['description'] as string,
    parameters: data['parameters'],
  };
}

/** Return a JSON Schema asset (parsed) — e.g. the shift-work checkpoint contract. */
export function loadSchema(name: string): Record<string, unknown> {
  return readJsonAsset('schema', name) as Record<string, unknown>;
}

export function loadSkill(name: string): string {
  return readAsset('skill', name, '.md');
}

/** A reply-native directive (`assets/langs/<name>.md`, #292), trailing newline stripped. */
export function loadLang(name: string): string {
  return readAsset('lang', name, '.md').replace(/[\r\n]+$/, '');
}
