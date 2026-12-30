#!/usr/bin/env node
// Makes an arm: a tree from a commit (git archive), built. The base arm is 1.0.0.
//   node base.mjs --out DIR [--commit e7e4f8cb] [--no-build]   then patch, then: node base.mjs --build DIR
// The TypeScript build uses the installed packages of the tree this file is in (a link, not a copy).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, symlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const args = process.argv.slice(2);
const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const out = value('--out');
const only = value('--build');
if (!out && !only) {
  console.log('usage: node base.mjs --out DIR [--commit e7e4f8cb] [--no-build] | --build DIR');
  process.exit(0);
}
const tree = resolve(out ?? only);
if (out) {
  if (existsSync(tree)) throw new Error(`${tree} exists already`);
  mkdirSync(tree, { recursive: true });
  const tar = execFileSync('git', ['-C', repo, 'archive', value('--commit') ?? 'e7e4f8cb'], { maxBuffer: 1 << 29 });
  execFileSync('tar', ['-x', '-C', tree], { input: tar });
  symlinkSync(join(repo, 'runtime-ts', 'node_modules'), join(tree, 'runtime-ts', 'node_modules'));
}
if (!args.includes('--no-build')) {
  execFileSync('npm', ['run', 'build'], { cwd: join(tree, 'runtime-ts'), stdio: 'inherit' });
}
console.log(tree);
