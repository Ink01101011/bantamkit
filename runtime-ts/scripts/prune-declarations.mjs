/**
 * Keep only the declarations an importer of the package can reach.
 *
 * `package.json` `exports` names one entry, so an editor or `tsc` reads `dist/index.d.ts` and what it
 * imports, and nothing else: the `.d.ts` of a module that `index.d.ts` never leads to cannot be
 * named from outside. In the files that stay, the comments of private members go: an importer can
 * use none of them. A file that `index.d.ts` does not name itself is there for the types of another
 * alone, so all its comments go. `npm run build` runs this after the declarations are written.
 */
import { existsSync, readdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

/** A class member that only its own class can name: `private x`, or `#x`. */
function isPrivate(node) {
  if (!ts.isClassElement(node)) return false;
  if (node.name !== undefined && ts.isPrivateIdentifier(node.name)) return true;
  return ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.PrivateKeyword);
}

/** The declaration text without the comments that stand before a private member. All else stays byte for byte. */
export function stripPrivateComments(text) {
  const source = ts.createSourceFile('declarations.d.ts', text, ts.ScriptTarget.Latest, true);
  const cuts = [];
  const visit = (node) => {
    if (isPrivate(node)) {
      // A comment on the line of what stands before is not among these: it belongs to that.
      const first = ts.getLeadingCommentRanges(text, node.getFullStart())?.[0];
      if (first !== undefined) cuts.push([first.pos, node.getStart(source)]);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  let out = '';
  let kept = 0;
  for (const [from, to] of cuts) {
    out += text.slice(kept, from);
    kept = to;
  }
  return out + text.slice(kept);
}

/** The declaration text without any comment but `/// <reference …>`, and without the lines that held only one. */
export function stripComments(text) {
  const source = ts.createSourceFile('declarations.d.ts', text, ts.ScriptTarget.Latest, true);
  const found = new Map();
  const visit = (node) => {
    const children = node.getChildren(source);
    if (children.length === 0) {
      const at = node.getFullStart();
      for (const c of [...(ts.getLeadingCommentRanges(text, at) ?? []), ...(ts.getTrailingCommentRanges(text, node.getEnd()) ?? [])]) {
        if (!text.startsWith('/// <', c.pos)) found.set(c.pos, c.end);
      }
    }
    children.forEach(visit);
  };
  visit(source);
  let out = '';
  let kept = 0;
  for (const [from, to] of [...found].sort((a, b) => a[0] - b[0])) {
    const line = text.lastIndexOf('\n', from - 1) + 1;
    const next = text.indexOf('\n', to);
    const alone = text.slice(line, from).trim() === '' && (next < 0 || text.slice(to, next).trim() === '');
    out += text.slice(kept, Math.max(kept, alone ? line : from));
    kept = alone ? (next < 0 ? text.length : next + 1) : to;
  }
  return out + text.slice(kept);
}

function prune() {
  const dist = join(dirname(dirname(fileURLToPath(import.meta.url))), 'dist');
  const entry = join(dist, 'index.d.ts');

  const reached = new Set();
  const named = new Set([entry]);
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
      if (file === entry) named.add(target);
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
  for (const file of reached) {
    const text = readFileSync(file, 'utf8');
    const stripped = named.has(file) ? stripPrivateComments(text) : stripComments(text);
    if (stripped !== text) writeFileSync(file, stripped);
  }
  process.stderr.write(`prune-declarations: kept ${reached.size}, removed ${removed}\n`);
}

// Real paths on both sides: a build reached through a link must still prune.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) prune();
