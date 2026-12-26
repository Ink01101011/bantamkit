/**
 * Test and harness sources that only run on POSIX, caught on any platform (#316, J104-8 W1).
 *
 * `import()` takes a URL. A native path works on POSIX and is refused on Windows
 * (`ERR_UNSUPPORTED_ESM_URL_SCHEME`, the drive letter read as a scheme): wrap it in
 * `pathToFileURL(...).href`. A textual check: a path kept in a variable first is not seen.
 */
import './_sandbox.mjs';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

// A call whose argument starts with `join` or `resolve`, also one spelled inside a child's
// script text, through `JSON.stringify`.
const BARE_PATH_IMPORT = /\bimport\(\s*(?:\$\{\s*JSON\.stringify\(\s*)?(?:path\.)?(?:join|resolve)\(/g;

const sources = (dir) =>
  readdirSync(join(repoRoot, dir), { recursive: true })
    .filter((name) => name.endsWith('.mjs') && !name.includes('node_modules'))
    .map((name) => join(repoRoot, dir, name));

test('the lint sees a bare path handed to import(), and passes a URL', () => {
  const call = 'imp' + 'ort('; // spelled apart, so this file does not flag itself
  const found = (text) => (call + text).match(BARE_PATH_IMPORT) !== null;
  assert.ok(found("join(dir, 'a.js'))"));
  assert.ok(found("path.resolve(dir, 'a.js'))"));
  assert.ok(found("${JSON.stringify(join(dir, 'a.js'))});"));
  assert.ok(!found("pathToFileURL(join(dir, 'a.js')).href)"));
  assert.ok(!found("new URL('a.js', dist))"));
});

test('no test or harness source hands import() a bare joined path', () => {
  const files = [...sources('runtime-ts/test'), ...sources('tools/conformance')];
  assert.ok(files.length > 100, `the scan found its sources: ${files.length}`);
  const sites = files.flatMap((file) => {
    const text = readFileSync(file, 'utf8');
    return [...text.matchAll(BARE_PATH_IMPORT)].map(
      (m) => `${relative(repoRoot, file)}:${text.slice(0, m.index).split('\n').length}`,
    );
  });
  assert.deepEqual(sites, []);
});
