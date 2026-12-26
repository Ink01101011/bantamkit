/**
 * What the `crabpot` and `crabpot-codec` suites compile: all of `tools/crabpot/modules.json`, in
 * package mode, with the pinned compiler, through `tools/crabpot/regen.py`. `CRABPOT_BIN` names a
 * compiler binary, `CRABPOT_CARGO` the cargo that builds the pinned one (`run.mjs` sets it before
 * HOME moves). No compiler means a red suite with the reason, never a skip.
 */
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export function modulesOf(repoRoot) {
  const modules = JSON.parse(readFileSync(join(repoRoot, 'tools', 'crabpot', 'modules.json'), 'utf8'));
  return { ...modules, sources: modules.calls.flatMap((call) => call.sources) };
}

/**
 * The files every call compiles, as regen.py hands them to the compiler: a source of a package
 * (`ex-workflow/core/state.ts`) is no path of this repository, it lies under `$CRABPOT_SOURCES`.
 * `aliases` is what each `--package` maps, `{ 'ex-workflow': <folder or file>, ... }`. regen.py
 * answers both, so its pin and content-hash checks hold here too.
 */
export function compiledSources(ctx) {
  const script = [
    'import json, pathlib, sys',
    'sys.path.insert(0, sys.argv[1])',
    'import regen',
    'root = pathlib.Path(sys.argv[1])',
    'pin, modules = (json.loads((root / n).read_text(encoding="utf-8")) for n in ("pin.json", "modules.json"))',
    'files, aliases = [], {}',
    'for call in modules["calls"]:',
    '    sources, arguments = regen.package_call(call, pin)',
    '    files += sources',
    '    aliases.update(a.split("=", 1) for f, a in zip(arguments, arguments[1:]) if f == "--package")',
    'print(json.dumps({"files": files, "aliases": aliases}))',
  ].join('\n');
  const r = spawnSync(ctx.python, ['-B', '-c', script, join(ctx.repoRoot, 'tools', 'crabpot')], {
    cwd: ctx.repoRoot,
    encoding: 'utf8',
    timeout: 120_000,
  });
  if (r.error) throw new Error(`crabpot: could not run ${ctx.python}: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`crabpot: could not resolve the compiled sources (exit ${r.status})\n${r.stderr}`);
  return JSON.parse(r.stdout);
}

/** Compile fresh into `out`. Throws (a red suite) with regen's own words. */
export function regen(ctx, out) {
  const script = join(ctx.repoRoot, 'tools', 'crabpot', 'regen.py');
  const r = spawnSync(ctx.python, [script, '--out', out], {
    cwd: ctx.repoRoot,
    encoding: 'utf8',
    timeout: 900_000,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.error) throw new Error(`crabpot: could not run ${ctx.python} ${script}: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`crabpot: regen.py --out ${out} failed (exit ${r.status})\n${r.stderr}`);
}

/** Every file under `folder` as sorted `/`-separated relative paths, without `kept` and built files. */
export function generatedFiles(folder, kept = []) {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name).slice(folder.length + 1).split('\\').join('/'))
    .filter((f) => !kept.includes(f) && !/(^|\/)__pycache__\/|\.(pyc|pyd|so)$/.test(f))
    .sort();
}
