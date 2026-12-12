/**
 * J90-P5 (#316 G4): every member the compiled TypeScript reads off an object an ADAPTER makes.
 *
 * WHY. A read of a member an adapter object does not provide answers `undefined` in the generated
 * Python, silently: `_js_object_get` falls through to `undefined` for a name the class does not
 * list, and a dict an adapter returns answers `undefined` for a key it lacks. That is how J90-P4's
 * `Stats.ino` divergence hid (the hot index keyed its held head on `undefined`). Node's object has
 * every member its type declares, so the TypeScript checker, not a grep, is the list of what the
 * compiled modules read: this walks every property read in the compiled sources with the
 * program's own checker, keeps the ones whose member is declared OUTSIDE the compiled sources, and
 * sorts each into a provider row. A read no row claims is red (`adapter/unclassified`), so a new
 * adapter type cannot be read without a row; a row's provider is then asked (`ref/ts2py_ref.py`,
 * `adapters`) what it really provides, and a member it lacks is red.
 */
import { createRequire } from 'node:module';
import { join, relative, sep } from 'node:path';

/**
 * Receiver type name -> the adapter class (`_ts2py_adapters.<cls>`) whose `_js_own` must list the
 * member. Keyed by the declaring file too, so a compiled class of the same name is not caught.
 */
const CLASSES = [
  { file: 'node_modules/@types/node/fs.d.ts', type: 'Stats', cls: 'Stats' },
  { file: 'node_modules/@types/node/fs.d.ts', type: 'BigIntStats', cls: 'BigIntStats' },
  // J94-5 (#316 G6): `readdirSync(p, {withFileTypes: true})`'s entries (skillaudit, skillhost).
  { file: 'node_modules/@types/node/fs.d.ts', type: 'Dirent<string>', cls: 'Dirent' },
  { file: 'node_modules/@types/node/crypto.d.ts', type: 'Hash', cls: 'Hash' },
  { file: 'node_modules/@types/node/util.d.ts', type: 'TextDecoder', cls: 'TextDecoder' },
  { file: 'node_modules/typescript/lib/lib.es5.d.ts', type: 'Date', cls: 'Date' },
  // (`src/memory/skills.ts`'s `SkillStore` was a row until J94-6, #316 G6, compiled memory/skills.ts.)
  { file: 'src/storage/coldfs.ts', type: null, cls: '_ColdFs' },
  { file: 'src/storage/retentionfs.ts', type: null, cls: '_RetentionFs' },
  // J94-9 (#316 G6): the skill audit's test seam (`skillreportDeps`).
  { file: 'src/skillreportdeps.ts', type: null, cls: '_SkillreportDeps' },
  // J94-8 (#316 G6): the touch log the miner reads (touch/log.ts is G7, not compiled).
  { file: 'src/touch/log.ts', type: 'TouchLog', cls: 'TouchLog' },
  // J96-4 (#316 G8): docread's seams (`docseams.ts`, not compiled): the zip reader over `zipfile`,
  // the element over `ET.Element`, and the encrypted / unsupported-method member error.
  { file: 'src/docseams.ts', type: 'ZipReader', cls: 'DocZipReader' },
  { file: 'src/docseams.ts', type: 'XmlElement', cls: 'DocXmlElement' },
  { file: 'src/docseams.ts', type: 'ZipMemberUnreadable', cls: 'DocZipMemberUnreadable' },
  // J98-2 (G8 DZ3): a central name flagged UTF-8 that is not (`zipKind` / `openZip` read `raw`).
  { file: 'src/docseams.ts', type: 'ZipNameNotUtf8', cls: 'DocZipNameNotUtf8' },
];

/** Declaring file -> the adapter (or shim) that builds that object as a plain dict. */
const DICTS = [
  // J103-B1: `src/storage/nativefact.ts` (`parse_native`) left this table: the module is compiled.
  // J103-B2: `src/memory/grantconfig.ts` (`parse_config_document`) left it too: compiled.
  { file: 'src/memory/dreamre.ts', provider: 'py_relative_scan' },
  // J94-4P (#316 G6): `parseJsonJs`'s `{t, tags, value}` (`PyJsDocument`), before the file's other
  // shapes, which `parse_json` builds.
  { file: 'src/pyjson.ts', type: 'PyJsDocument', provider: 'parse_json_js' },
  { file: 'src/pyjson.ts', provider: 'parse_json' },
  { file: 'src/touch/context.ts', provider: 'component._context_in' },
  // (J93-3's `{id, score, sha}` entries of `rank`, `experiment_rank`, were a row until J103-D2,
  // #316 G11, compiled experiment.ts.)
  // J93-4 (#316 G5): the `{status, error}` a relay probe's `spawnSync` answers (`spawn_sync`).
  { file: 'node_modules/@types/node/child_process.d.ts', provider: 'spawn_sync' },
  // J94-8 (#316 G6): the `{top, gitdir, id}` repository `findRepo` answers (`find_repo`).
  { file: 'src/touch/repo.ts', provider: 'find_repo' },
  // J95-7B (#316 G7): the hook dispatch's process steps (`hookio.ts`, not compiled): the
  // auto-compact child's `{status, out}` and the dream child's `{stdout, status, signal, ...}`.
  { file: 'src/hookio.ts', type: 'CompactChild', provider: 'hook_compact_child' },
  { file: 'src/hookio.ts', type: 'DreamChild', provider: 'hook_dream_child' },
  // The node-only update signal's `{line, state, probe}` (RULING Q2.4: the Python row's constant).
  { file: 'src/hookio.ts', type: 'UpdateSignal', provider: 'hook_update_signal' },
  // J96-4 (#316 G8): docread's seams: `utf8Scan`'s `{end, invalidAt, reason, incomplete}`, a MIME
  // leaf `{maintype, subtype, type, payload, charset}`, and `ZipReader.infolist`'s entries.
  { file: 'src/docseams.ts', type: 'Utf8Scan', provider: 'doc_utf8_scan' },
  { file: 'src/docseams.ts', type: 'MimeLeaf', provider: 'doc_mime_leaves' },
  { file: 'src/docseams.ts', type: '{ filename: string; fileSize: number; isDir: boolean; }', provider: 'DocZipReader.infolist' },
  // J96-P: `utf8Prefix`'s `{text, invalidAt, reason}` and a worksheet's `sheetTally`
  // `{rows, blank, dated, unplaced, duplicated}`.
  { file: 'src/docseams.ts', type: 'Utf8Prefix', provider: 'doc_utf8_prefix' },
  { file: 'src/docseams.ts', type: 'SheetTally', provider: 'doc_sheet_tally' },
  // J103-D6 (#316 G11): the engine's `{path, message, instance}` (`schemaFailure`; the Python half
  // is `jsonschema`, `bantamkit/contract.py`).
  { file: 'src/pyjsonschema.ts', type: 'SchemaFailure', provider: 'schema_failure' },
  // J103-A5 (#316): the `{command, args}` an older release wrote for this launcher (`olderCommands`).
  { file: 'src/hostinstallseams.ts', type: 'OlderCommand', provider: 'hi_older_commands' },
];

/**
 * Reads the generated Python never answers through an adapter object's member list, each with why
 * an unprovided member cannot hide there.
 */
function runtimeRow(file, type, member) {
  if (/node_modules\/typescript\/lib\/lib\./.test(file)) {
    return 'a JS builtin the runtime implements (a list, str, Map, Set, Error, Math, JSON...): not an adapter object';
  }
  if (file.startsWith('node_modules/@types/node/')) {
    if (type.startsWith('typeof import(') || ['PlatformPath', 'Process', 'Performance', 'BufferConstructor'].includes(type)) {
      return 'a module name ts2py resolves at compile time (an unlisted name is a compile error, adapters.rs)';
    }
    if (/^(Buffer|NonSharedBuffer)\b/.test(type)) {
      return 'a Buffer method the runtime implements (`_js_m_*`; any other is refused)';
    }
    if (type === 'ErrnoException' && member === 'code') {
      return "an exception's `code` (`_js_get`'s exception branch; any other member is refused)";
    }
  }
  // J96-4: `ZipReader.open(path)`, a static the generated code calls on the adapter class itself
  // (`DocZipReader.open`): a Python attribute lookup, which fails loudly if it is absent.
  if (file === 'src/docseams.ts' && type === 'typeof ZipReader' && member === 'open') {
    return 'a static the generated code calls on the adapter class (`DocZipReader.open`), never read off an instance';
  }
  if (file === 'src/memory/pyfs.ts' && type === 'PyOSError' && member === 'code') {
    return "an exception's `code` (`_js_get`'s exception branch; any other member is refused)";
  }
  return null;
}

/**
 * Every property read in `sources` whose member is declared outside them, each sorted into a row.
 * Returns `{ classes, dicts, runtime, unclassified, count }`: `classes[cls]` the members read off
 * that class; `dicts[provider]` one entry per object shape read (`literals`: its string-literal
 * members, a discriminant such as `kind: 'str'`; `members`: what is read off it).
 */
export function adapterReads(repoRoot, sources) {
  const runtimeTs = join(repoRoot, 'runtime-ts');
  const require = createRequire(join(runtimeTs, 'package.json'));
  const ts = require('typescript');
  const config = ts.getParsedCommandLineOfConfigFile(join(runtimeTs, 'tsconfig.json'), {}, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic(d) {
      throw new Error(ts.flattenDiagnosticMessageText(d.messageText, '\n'));
    },
  });
  const files = sources.map((s) => join(repoRoot, s));
  const program = ts.createProgram(files, config.options);
  const checker = program.getTypeChecker();
  const compiled = new Set(files.map((f) => f.split(sep).join('/')));
  // A declaration under node_modules is named from there on (a worktree may link node_modules
  // from another checkout); anything else relative to runtime-ts.
  const rel = (f) => {
    const p = f.split(sep).join('/');
    const at = p.lastIndexOf('/node_modules/');
    return at >= 0 ? p.slice(at + 1) : relative(runtimeTs, f).split(sep).join('/');
  };
  const classes = {};
  const dicts = {};
  const runtime = {};
  const unclassified = new Set();
  let count = 0;
  for (const file of files) {
    const sf = program.getSourceFile(file);
    if (!sf) throw new Error(`adapter audit: ${file} is not in the program`);
    const visit = (node) => {
      let member = null;
      let receiver = null;
      if (ts.isPropertyAccessExpression(node)) {
        member = node.name.text;
        receiver = node.expression;
      } else if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
        member = node.argumentExpression.text;
        receiver = node.expression;
      }
      if (member !== null) {
        const type = checker.getTypeAtLocation(receiver);
        for (const part of type.isUnion() ? type.types : [type]) {
          const prop = checker.getPropertyOfType(checker.getApparentType(part), member);
          const decls = (prop && prop.declarations) || [];
          // No declaration: an index signature (`Record<string, unknown>`, JSON data), not an
          // object anything builds with a fixed member list.
          if (decls.length === 0) continue;
          const where = decls.map((d) => d.getSourceFile().fileName.split(sep).join('/'));
          if (where.some((f) => compiled.has(f))) continue;
          count += 1;
          const declFile = rel(where[0]);
          const name = checker.typeToString(part);
          const site = `${relative(repoRoot, file).split(sep).join('/')}:${sf.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
          // `new Date(...).toISOString()` is lowered at compile time (lower.rs, J88-2 / J89-4a),
          // never read off the adapter's `Date`.
          if (member === 'toISOString' && name === 'Date' && ts.isNewExpression(receiver)) {
            (runtime['`new Date(...).toISOString()`, which lower.rs lowers to the runtime\'s ISO formatter'] ??= new Set()).add(`${name}.${member}`);
            continue;
          }
          // J93-3: `new Date(ms).getUTC<Field>()` is lowered at compile time too (`_js_date_utc`); J94-4: `Milliseconds`.
          if (/^getUTC(FullYear|Month|Date|Hours|Minutes|Seconds|Milliseconds)$/.test(member) && name === 'Date' && ts.isNewExpression(receiver)) {
            (runtime['`new Date(ms).getUTC<Field>()`, which lower.rs lowers to the runtime\'s `_js_date_utc`'] ??= new Set()).add(`${name}.${member}`);
            continue;
          }
          // J94-5 (G6-11): `fs.realpathSync.native(p)` is lowered at compile time to the `node:fs`
          // row named `realpathSync.native`, never read off the adapter's `realpathSync`.
          if (member === 'native' && name === 'typeof realpathSync' && ts.isCallExpression(node.parent)) {
            (runtime['`ns.f.g(...)` of a namespace-imported module, which lower.rs lowers to the row named `f.g`'] ??= new Set()).add(`${name}.${member}`);
            continue;
          }
          const cls = CLASSES.find((c) => c.file === declFile && (c.type === null || c.type === name));
          if (cls) {
            (classes[cls.cls] ??= new Set()).add(member);
            continue;
          }
          const dict = DICTS.find((d) => d.file === declFile && (d.type === undefined || d.type === name));
          if (dict) {
            const literals = {};
            const declared = [];
            for (const p of checker.getPropertiesOfType(part)) {
              declared.push(p.name);
              const t = checker.getTypeOfSymbol(p);
              if (t.isStringLiteral()) literals[p.name] = t.value;
            }
            const key = `${dict.provider} ${JSON.stringify(declared.sort())} ${JSON.stringify(literals)}`;
            const row = ((dicts[dict.provider] ??= {})[key] ??= { literals, members: new Set() });
            row.members.add(member);
            continue;
          }
          const why = runtimeRow(declFile, name, member);
          if (why) {
            (runtime[why] ??= new Set()).add(`${name}.${member}`);
            continue;
          }
          unclassified.add(`${declFile} ${name}.${member} (${site})`);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return {
    count,
    classes: Object.fromEntries(Object.entries(classes).map(([k, v]) => [k, [...v].sort()])),
    dicts: Object.fromEntries(
      Object.entries(dicts).map(([k, rows]) => [
        k,
        Object.values(rows).map((r) => ({ literals: r.literals, members: [...r.members].sort() })),
      ]),
    ),
    runtime: Object.fromEntries(Object.entries(runtime).map(([k, v]) => [k, [...v].sort()])),
    unclassified: [...unclassified].sort(),
  };
}
