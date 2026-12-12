/**
 * `assetsRoot()` and the four loaders, against `runtime-py/src/bantamkit/assets.py`.
 *
 * Arms 2 and 3 are tested by BUILDING THE LAYOUT, not by reading the source and
 * agreeing with it. Each arm copies the real build output (`dist/assets.js` +
 * `dist/errors.js`) into a temp directory shaped like the situation that arm serves, and
 * imports it from there. That is the only way the `../..` level count in arm 3 can be
 * proved: a wrong count does not throw, it silently resolves to a DIFFERENT checkout's
 * pack — the same silent-wrong-source class the sh launcher's `PYTHONPATH` comment is
 * about.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { test } from 'node:test';

const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const repoPack = join(dirname(packageRoot), 'assets');
const dist = join(packageRoot, 'dist');

/**
 * Plant `dist/assets.js` at `<base>/<distRel>` and import it from there.
 *
 * The whole of `dist/` is copied rather than a hand-listed two files. `assets.js` reads
 * text through `memory/pyfs.js` — one UTF-8 decode for the package, not a second spelling
 * beside it — and a list that has to be edited whenever an import is added is a list that
 * fails as `ERR_MODULE_NOT_FOUND` in a test about directory arms.
 *
 * THE `package.json` IS PART OF THE LAYOUT, not a workaround for one interpreter.
 * `dist/*.js` is ESM and the only thing that says so is `"type": "module"` in the package
 * root beside `dist/` — which is exactly where the real package keeps it. Omitting it made
 * this fixture lean on Node's module-syntax DETECTION instead, and that is version-gated.
 * MEASURED, same tree, four interpreters, `node --test test/assets.test.mjs`:
 *
 *   v18.20.8  5 pass / 5 fail   SyntaxError: Cannot use import statement outside a module
 *   v20.20.2  10 pass / 0 fail
 *   v22.22.3  10 pass / 0 fail
 *   v25.2.1   10 pass / 0 fail
 *
 * So the thing that did not run on the declared `engines` floor was the FIXTURE, not the
 * product: the shipped package has carried its own `package.json` all along, and the
 * conformance suite (4,462 cases) passes unchanged on v18.20.8. Writing the manifest here
 * makes the fixture resemble the layout it claims to be testing. The arm-3 level count is
 * untouched — `assetsRoot` counts directories up from `import.meta.url` and never looks
 * for a manifest, which is why arm 3 still distinguishes `repo/assets` from the decoy.
 */
async function moduleAt(base, distRel) {
  const target = join(base, distRel);
  mkdirSync(target, { recursive: true });
  cpSync(dist, target, { recursive: true });
  writeFileSync(join(dirname(target), 'package.json'), '{"type":"module"}\n');
  return import(pathToFileURL(join(target, 'assets.js')).href);
}

function scratch(name) {
  // `realpathSync`: `os.tmpdir()` is not canonical — a `/var` symlink on macOS, the 8.3
  // short name on Windows CI. See the note in test/store.test.mjs.
  return realpathSync.native(mkdtempSync(join(tmpdir(), `bk-${name}-`)));
}

function withoutEnv(fn) {
  const saved = process.env.BANTAMKIT_ASSETS;
  delete process.env.BANTAMKIT_ASSETS;
  try {
    return fn();
  } finally {
    if (saved === undefined) delete process.env.BANTAMKIT_ASSETS;
    else process.env.BANTAMKIT_ASSETS = saved;
  }
}

test('arm 1: BANTAMKIT_ASSETS wins verbatim, even when it does not exist', async () => {
  const mod = await moduleAt(scratch('arm1'), 'dist');
  const saved = process.env.BANTAMKIT_ASSETS;
  process.env.BANTAMKIT_ASSETS = '/nowhere/at/all';
  try {
    // Python does no existence check on this arm. A wrong override must fail naming
    // itself, not fall through to a pack the operator did not ask for.
    assert.equal(mod.assetsRoot(), '/nowhere/at/all');
  } finally {
    if (saved === undefined) delete process.env.BANTAMKIT_ASSETS;
    else process.env.BANTAMKIT_ASSETS = saved;
  }
});

test('arm 1: BANTAMKIT_ASSETS is read as pathlib reads it (J103-D3, A1)', async () => {
  const mod = await moduleAt(scratch('arm1p'), 'dist');
  const saved = process.env.BANTAMKIT_ASSETS;
  try {
    // `str(Path(env))`: a doubled or trailing separator and a `.` part dropped, a `..` KEPT (the OS
    // resolves it, through a symlink if there is one), exactly two leading separators kept.
    for (const [env, root] of [['/x//y/', '/x/y'], ['/x/y/.', '/x/y'], ['/x/./y', '/x/y'], ['/x/y/../z', '/x/y/../z'], ['//x', '//x'], ['///x', '/x'], ['rel//p/', 'rel/p']]) {
      process.env.BANTAMKIT_ASSETS = env;
      assert.equal(mod.assetsRoot(), root, env);
    }
    process.env.BANTAMKIT_ASSETS = '/x/y/../z';
    assert.throws(() => mod.loadSkill('s'), { name: 'AssetNotFound', message: 'skill asset not found: /x/y/../z/skills/s.md' });
  } finally {
    if (saved === undefined) delete process.env.BANTAMKIT_ASSETS;
    else process.env.BANTAMKIT_ASSETS = saved;
  }
});

test('arm 2: the packaged pack sits one level above dist/ — the arm npx uses', async () => {
  const base = scratch('arm2');
  mkdirSync(join(base, 'assets'), { recursive: true });
  writeFileSync(join(base, 'assets', 'marker'), 'packaged\n');
  const mod = await moduleAt(base, 'dist');
  withoutEnv(() => {
    assert.equal(readFileSync(join(mod.assetsRoot(), 'marker'), 'utf8'), 'packaged\n');
  });
});

test('arm 3: the repo pack is TWO levels above dist/, not one and not three', async () => {
  // <base>/repo/assets            <- the pack a dev checkout has
  // <base>/repo/runtime-ts/dist/  <- where the build output actually lands
  // <base>/assets                 <- a decoy one level too far up: this is what a wrong
  //                                  count finds, and finding it must NOT happen.
  const base = scratch('arm3');
  mkdirSync(join(base, 'assets'), { recursive: true });
  writeFileSync(join(base, 'assets', 'marker'), 'too-far-up\n');
  mkdirSync(join(base, 'repo', 'assets'), { recursive: true });
  writeFileSync(join(base, 'repo', 'assets', 'marker'), 'repo\n');
  const mod = await moduleAt(base, join('repo', 'runtime-ts', 'dist'));
  withoutEnv(() => {
    assert.equal(readFileSync(join(mod.assetsRoot(), 'marker'), 'utf8'), 'repo\n');
  });
});

test('arm 3 beats arm 2 only when nothing is vendored under runtime-ts/', async () => {
  const base = scratch('arm23');
  mkdirSync(join(base, 'repo', 'assets'), { recursive: true });
  writeFileSync(join(base, 'repo', 'assets', 'marker'), 'repo\n');
  mkdirSync(join(base, 'repo', 'runtime-ts', 'assets'), { recursive: true });
  writeFileSync(join(base, 'repo', 'runtime-ts', 'assets', 'marker'), 'vendored\n');
  const mod = await moduleAt(base, join('repo', 'runtime-ts', 'dist'));
  withoutEnv(() => {
    assert.equal(readFileSync(join(mod.assetsRoot(), 'marker'), 'utf8'), 'vendored\n');
  });
});

test('arm 4: nothing found raises AssetNotFound with Python\'s message, verbatim', async () => {
  const mod = await moduleAt(scratch('arm4'), join('a', 'b', 'c', 'dist'));
  withoutEnv(() => {
    assert.throws(
      () => mod.assetsRoot(),
      (e) =>
        e instanceof mod.AssetNotFound &&
        e.message === 'no assets directory found; set BANTAMKIT_ASSETS',
    );
  });
});

// ---------------------------------------------------------------- the four loaders

const real = await import(pathToFileURL(join(dist, 'assets.js')).href);

function withPack(root, fn) {
  const saved = process.env.BANTAMKIT_ASSETS;
  process.env.BANTAMKIT_ASSETS = root;
  try {
    return fn();
  } finally {
    if (saved === undefined) delete process.env.BANTAMKIT_ASSETS;
    else process.env.BANTAMKIT_ASSETS = saved;
  }
}

test('loadToolAsset returns the manifest VERBATIM, loadTool narrows to three keys', () => {
  withPack(repoPack, () => {
    const full = real.loadToolAsset('memory_recall');
    assert.deepEqual(full, JSON.parse(readFileSync(join(repoPack, 'tools', 'memory_recall.json'), 'utf8')));
    assert.ok('surfaces' in full, 'the fixture no longer exercises the verbatim property');
    const narrow = real.loadTool('memory_recall');
    assert.deepEqual(Object.keys(narrow), ['name', 'description', 'parameters']);
    assert.equal(narrow.name, full.name);
    assert.equal(narrow.description, full.description);
    assert.deepEqual(narrow.parameters, full.parameters);
  });
});

test('loadSchema parses a schema asset', () => {
  withPack(repoPack, () => {
    const schema = real.loadSchema('shiftwork-checkpoint');
    assert.equal(typeof schema, 'object');
    assert.ok('$schema' in schema || 'type' in schema);
  });
});

test('loadSkill returns skill text', () => {
  withPack(repoPack, () => {
    const text = real.loadSkill('memory');
    assert.equal(text, readFileSync(join(repoPack, 'skills', 'memory.md'), 'utf8'));
  });
});

test('the memory_queries instructions and manifest load (#207 amendment 3, Q5-Q7)', () => {
  withPack(repoPack, () => {
    const text = real.loadSkill('memory-queries');
    assert.ok(text.startsWith('# Likely-prompt queries\n'));
    assert.ok(text.includes('memory_queries') && text.includes('never copy more than'));
    assert.ok(real.loadSkill('memory').includes('## Likely-prompt queries'));
    const t = real.loadTool('memory_queries');
    assert.equal(t.name, 'memory_queries');
    assert.deepEqual(Object.keys(t.parameters.properties), ['facts']);
    assert.deepEqual(real.loadToolAsset('memory_queries').surfaces, ['mcp']);
    const q = real.loadTool('memory_save').parameters.properties.queries;
    assert.equal(q.type, 'array');
    assert.deepEqual(q.items, { type: 'string' });
  });
});

test('each loader names the path it could not find', () => {
  const empty = scratch('empty');
  withPack(empty, () => {
    assert.throws(() => real.loadToolAsset('nope'), {
      name: 'AssetNotFound',
      message: `tool asset not found: ${join(empty, 'tools', 'nope.json')}`,
    });
    assert.throws(() => real.loadSchema('nope'), {
      name: 'AssetNotFound',
      message: `schema asset not found: ${join(empty, 'schemas', 'nope.json')}`,
    });
    assert.throws(() => real.loadSkill('nope'), {
      name: 'AssetNotFound',
      message: `skill asset not found: ${join(empty, 'skills', 'nope.md')}`,
    });
  });
});

test('a CRLF asset reads back LF, the way Python text mode does', () => {
  // `Path.read_text()` applies universal-newline translation; `readFileSync(p,'utf8')`
  // does not. Without the explicit translation the two runtimes hand the model different
  // bytes for the same file on disk. Cross-checked by running BOTH runtimes over the
  // same fixture: CPython's `load_skill` and this one both return 'one\ntwo\nthree\nfour\n'.
  const root = scratch('crlf');
  mkdirSync(join(root, 'skills'), { recursive: true });
  writeFileSync(join(root, 'skills', 'crlf.md'), 'one\r\ntwo\rthree\nfour\n');
  withPack(root, () => {
    assert.equal(real.loadSkill('crlf'), 'one\ntwo\nthree\nfour\n');
  });
});

test('job66/#145: every loader refuses a name that is not bare, before touching the disk', () => {
  // A pack with a real `x` of each kind, and `outside.*` in the pack root (one `..` up from
  // each kind's directory) and beside the pack (two up). Before #145 `loadSchema('../outside')`
  // parsed the pack-root file and `loadTool('../schemas/x')` returned a Tool of three
  // `undefined`s. The sentence is the reference's (`assets.py::_asset_path`), compared across
  // runtimes by `node tools/conformance/run.mjs --suite validate` (`asset-load/*`).
  const parent = scratch('bare');
  const root = join(parent, 'pack');
  for (const d of ['tools', 'schemas', 'skills']) mkdirSync(join(root, d), { recursive: true });
  writeFileSync(join(root, 'tools', 'x.json'), '{"name": "x", "description": "d", "parameters": {}}');
  writeFileSync(join(root, 'schemas', 'x.json'), '{"type": "object"}');
  writeFileSync(join(root, 'skills', 'x.md'), 'x\n');
  for (const dir of [root, parent]) {
    writeFileSync(join(dir, 'outside.json'), '{"leaked": true}');
    writeFileSync(join(dir, 'outside.md'), 'secret notes\n');
  }
  const loaders = { tool: real.loadTool, schema: real.loadSchema, skill: real.loadSkill };
  withPack(root, () => {
    for (const [kind, load] of Object.entries(loaders)) {
      assert.doesNotThrow(() => load('x'), `${kind}('x') is a bare name and must still load`);
      for (const name of ['../outside', '../../outside', '..\\outside', 'a/b', '..', 'C:outside', 'x\0']) {
        assert.throws(() => load(name), {
          name: 'AssetNotFound',
          message: `${kind} asset name is not a bare name: ${name}`,
        });
      }
    }
    assert.throws(() => real.loadToolAsset('../schemas/x'), {
      name: 'AssetNotFound',
      message: 'tool asset name is not a bare name: ../schemas/x',
    });
  });
});

test('J103-D3 (A2, A3): a JSON asset reads as CPython json reads it; loadTool raises as data["name"] does', async () => {
  const base = scratch('a3');
  const mod = await import(pathToFileURL(join(dist, 'assets.js')).href);
  for (const d of ['tools', 'schemas']) mkdirSync(join(base, d), { recursive: true });
  const files = {
    'tools/nan.json': '{"name": "n", "description": "d", "parameters": {"maximum": NaN, "minimum": -Infinity}}',
    'tools/big.json': '{"name": "n", "description": "d", "parameters": {"a": 9007199254740992, "b": 12345678901234567890}}',
    'tools/nameless.json': '{"description": "d", "parameters": {}}',
    'tools/list.json': '[1, 2]',
    'tools/null.json': 'null',
    'tools/proto.json': '{"name": "p", "description": "d", "parameters": {"__proto__": {"x": 1}}}',
    'schemas/bom.json': '\ufeff{}',
    'schemas/trailing.json': '{"a": 1} x',
  };
  for (const [rel, text] of Object.entries(files)) writeFileSync(join(base, rel), text);
  const saved = process.env.BANTAMKIT_ASSETS;
  process.env.BANTAMKIT_ASSETS = base;
  try {
    const nan = mod.loadToolAsset('nan').parameters;
    assert.ok(Number.isNaN(nan.maximum));
    assert.equal(nan.minimum, -Infinity);
    // an int a double holds is a number; one past 2**53 the exact BigInt
    assert.deepEqual(mod.loadTool('big').parameters, { a: 9007199254740992, b: 12345678901234567890n });
    assert.deepEqual(Object.keys(mod.loadToolAsset('proto').parameters), ['__proto__']);
    assert.throws(() => mod.loadTool('nameless'), { name: 'KeyError', message: "'name'" });
    assert.throws(() => mod.loadTool('list'), { name: 'TypeError', message: 'list indices must be integers or slices, not str' });
    assert.throws(() => mod.loadTool('null'), { name: 'TypeError', message: "'NoneType' object is not subscriptable" });
    // CPython's sentence and class name (J103-DM, F4 (i); it was `SyntaxError` since J103-D3)
    assert.throws(() => mod.loadSchema('bom'), { name: 'JSONDecodeError', message: 'Unexpected UTF-8 BOM (decode using utf-8-sig): line 1 column 1 (char 0)' });
    assert.throws(() => mod.loadSchema('trailing'), { name: 'JSONDecodeError', message: 'Extra data: line 1 column 10 (char 9)' });
  } finally {
    if (saved === undefined) delete process.env.BANTAMKIT_ASSETS;
    else process.env.BANTAMKIT_ASSETS = saved;
  }
});

test('J103-DM (A3 deep): every JSON loader refuses an asset nested past 512 in one sentence', async () => {
  const base = scratch('a3deep');
  const mod = await import(pathToFileURL(join(dist, 'assets.js')).href);
  for (const d of ['tools', 'schemas']) mkdirSync(join(base, d), { recursive: true });
  const saved = process.env.BANTAMKIT_ASSETS;
  process.env.BANTAMKIT_ASSETS = base;
  try {
    for (const depth of [513, 100000]) {
      const deep = '['.repeat(depth - 1) + ']'.repeat(depth - 1);
      writeFileSync(join(base, 'tools', 'deep.json'), `{"name": "n", "description": "d", "parameters": ${deep}}`);
      writeFileSync(join(base, 'schemas', 'deep.json'), `{"a": ${deep}}`);
      for (const [kind, load] of [['tool', mod.loadToolAsset], ['tool', mod.loadTool], ['schema', mod.loadSchema]]) {
        const message = `${kind} asset ${join(base, `${kind}s`, 'deep.json')} is nested too deeply (more than 512 levels), so this refuses to read it`;
        assert.throws(() => load('deep'), { name: 'ValueError', message }, `${kind} ${depth}`);
      }
    }
    writeFileSync(join(base, 'schemas', 'ok.json'), `{"a": ${'['.repeat(511)}${']'.repeat(511)}}`);
    assert.deepEqual(Object.keys(mod.loadSchema('ok')), ['a']);
  } finally {
    if (saved === undefined) delete process.env.BANTAMKIT_ASSETS;
    else process.env.BANTAMKIT_ASSETS = saved;
  }
});
