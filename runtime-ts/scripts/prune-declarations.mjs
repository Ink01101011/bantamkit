/**
 * Keep only the declarations an importer of the package can reach.
 *
 * `package.json` `exports` names one entry, so an editor or `tsc` reads `dist/index.d.ts` and what it
 * imports, and nothing else: the `.d.ts` of a module that `index.d.ts` never leads to cannot be
 * named from outside. `npm run build` runs this after the declarations are written; the kept files
 * are not rewritten.
 */
import { existsSync, readdirSync, readFileSync, unlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

const dist = join(dirname(dirname(fileURLToPath(import.meta.url))), 'dist');
const entry = join(dist, 'index.d.ts');

const reached = new Set();
const queue = [entry];
while (queue.length > 0) {
  const file = queue.pop();
  if (reached.has(file)) continue;
  reached.add(file);
  const { importedFiles, referencedFiles } = ts.preProcessFile(readFileSync(file, 'utf8'), true, true);
  for (const { fileName } of [...importedFiles, ...referencedFiles]) {
    if (!fileName.startsWith('.')) continue;
    const target = resolve(dirname(file), fileName.replace(/(\.d\.ts|\.js)$/, '') + '.d.ts');
    // A declaration that names a file the build did not write must fail the build, not ship short.
    if (!existsSync(target)) throw new Error(`prune-declarations: ${file} imports ${fileName}: no ${target}`);
    queue.push(target);
  }
}

let removed = 0;
for (const entryName of readdirSync(dist, { withFileTypes: true, recursive: true })) {
  if (!entryName.isFile() || !entryName.name.endsWith('.d.ts')) continue;
  const file = join(entryName.parentPath ?? entryName.path, entryName.name);
  if (!reached.has(file)) {
    unlinkSync(file);
    removed += 1;
  }
}
process.stderr.write(`prune-declarations: kept ${reached.size}, removed ${removed}\n`);
