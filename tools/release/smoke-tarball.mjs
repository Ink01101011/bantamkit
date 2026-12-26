#!/usr/bin/env node
/**
 * Install the built npm tarball into an empty folder and use what it promises (#317). The npm
 * half of smoke-wheel.sh.
 *
 *   1. `import 'bantamkit-mcp'` holds exactly the values its declarations export: a name in one
 *      and not in the other is a program that type-checks and fails, or a function nobody can see.
 *   2. Each command of `bin` prints its help, and `bantamkit-mcp --hook` answers `{}` with exit 0.
 *
 * The server over stdio is tools/conformance/npx-cold-start.mjs's part.
 *
 * Usage: node tools/release/smoke-tarball.mjs TARBALL [--modules DIR]
 *   --modules DIR   no npm and no network: unpack the tarball and take its dependencies from DIR,
 *                   an installed `node_modules` (runtime-ts/node_modules)
 * Exit: 0 when all of it holds, 1 when not, 2 on a usage or install error.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const ts = createRequire(join(repo, 'runtime-ts', 'package.json'))('typescript');

const [tarball, flag, modules] = process.argv.slice(2);
if (!tarball || !existsSync(tarball) || (flag && (flag !== '--modules' || !modules))) {
  console.error('usage: node tools/release/smoke-tarball.mjs TARBALL [--modules DIR]');
  process.exit(2);
}

const bed = realpathSync(mkdtempSync(join(tmpdir(), 'bk-smoke-tarball-')));
process.on('exit', () => rmSync(bed, { recursive: true, force: true }));
const app = join(bed, 'app');
const pkg = join(app, 'node_modules', 'bantamkit-mcp');
const home = join(bed, 'home');
mkdirSync(app);
mkdirSync(home);
writeFileSync(join(app, 'package.json'), '{"private": true, "type": "module"}');
// A home of its own: the commands never see this machine's stores or settings.
const env = {
  ...process.env,
  HOME: home,
  USERPROFILE: home,
  BANTAMKIT_RETENTION: 'off',
  BANTAMKIT_SKILL_AUDIT: 'off',
  BANTAMKIT_SKILL_AUTO: 'off',
};

const must = (command, args, options = {}) => {
  const r = spawnSync(command, args, { encoding: 'utf8', ...options });
  if (r.status !== 0) {
    console.error(`smoke-tarball: ${command} ${args[0]} failed\n${r.error?.message ?? ''}${r.stderr}`);
    process.exit(2);
  }
};
if (modules) {
  mkdirSync(pkg, { recursive: true });
  must('tar', ['-xzf', resolve(tarball), '-C', pkg, '--strip-components', '1']);
  symlinkSync(resolve(modules), join(bed, 'node_modules'), 'junction'); // found by walking up
} else {
  must('npm', ['install', '--no-audit', '--no-fund', resolve(tarball)], {
    cwd: app,
    shell: process.platform === 'win32',
  });
}

const problems = [];

// --- 1. the declarations and the module
const use = join(app, 'use.ts');
writeFileSync(use, "import * as bk from 'bantamkit-mcp';\nexport default bk;\n");
const program = ts.createProgram([use], {
  strict: true,
  noEmit: true,
  module: ts.ModuleKind.NodeNext,
  moduleResolution: ts.ModuleResolutionKind.NodeNext,
  target: ts.ScriptTarget.ES2022,
  types: [],
});
for (const d of ts.getPreEmitDiagnostics(program)) {
  problems.push(`declarations: ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`);
}
const checker = program.getTypeChecker();
const index = program.getSourceFile(join(pkg, 'dist', 'index.d.ts'));
const declared = checker
  .getExportsOfModule(checker.getSymbolAtLocation(index))
  .filter((s) => !s.declarations?.some(ts.isTypeOnlyImportOrExportDeclaration)) // `export type { C }`: a type, also for a class
  .map((s) => (s.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(s) : s).flags & ts.SymbolFlags.Value && s.name)
  .filter(Boolean)
  .sort();
writeFileSync(join(app, 'keys.mjs'), "export default Object.keys(await import('bantamkit-mcp')).sort();\n");
const real = (await import(pathToFileURL(join(app, 'keys.mjs')).href)).default;
for (const name of declared.filter((n) => !real.includes(n))) problems.push(`export ${name}: declared, not there`);
for (const name of real.filter((n) => !declared.includes(n))) problems.push(`export ${name}: there, not declared`);
if (real.length === 0) problems.push('the module exports nothing');

// --- 2. the commands
const { bin } = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8'));
const command = (name, args, input) => {
  const r = spawnSync(process.execPath, [join(pkg, bin[name]), ...args], { cwd: app, env, input, encoding: 'utf8' });
  const label = `${name} ${args.join(' ')}`;
  if (r.status !== 0) problems.push(`${label}: exit ${r.status}\n${r.stderr.slice(0, 500)}`);
  return r.stdout;
};
for (const name of Object.keys(bin)) {
  if (!command(name, ['--help']).startsWith(`usage: ${name} `)) problems.push(`${name} --help: no usage line`);
  if (!modules && !existsSync(join(app, 'node_modules', '.bin', name))) problems.push(`${name}: npm linked no command`);
}
command('bantamkit-mcp', ['--hook'], '{}');

for (const problem of problems) console.error(`  FAIL ${problem}`);
if (problems.length === 0) {
  console.log(`smoke-tarball: OK -- ${real.length} exports as declared; ${Object.keys(bin).join(', ')} and --hook run`);
}
process.exitCode = problems.length === 0 ? 0 : 1;
