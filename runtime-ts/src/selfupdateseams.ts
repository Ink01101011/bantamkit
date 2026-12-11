/**
 * The seams of `selfupdatecore.ts` (#316 G9, J97-5): every piece of `--update`'s decision where
 * each runtime answers from its own library, its own package manager or its own record, cut out so
 * that the decision (`updateDecide`) can be compiled to Python (`_generated/selfupdatecore.py`)
 * while the Python flag keeps the answers it has always given. This file is NOT compiled: each
 * export the core imports is an `[[adapter]]` row in `tools/ts2py-bantamkit/ts2py.toml` whose
 * Python half is the hand-written `bantamkit/selfupdate.py` code, read from that module at call
 * time (so a caller who rebinds one of its names there is answered as before).
 *
 * What is here, and what the Python half is:
 *
 * - `UpdateRefused` and `refusal`: the refusal class and the one place the core builds it -> the
 *   hand-written `UpdateRefused(Exception)` the shim keeps, read by name at call time;
 * - `fill`: the `{name}` substitution of every sentence -> `str.format(**values)`;
 * - `article`: `a` / `an` by the shape word's first letter -> `_article` (`word[:1].lower()`);
 * - `ROUTES`, `routeTemplate`, `routeText`: the per-shape route sentences, which name each
 *   runtime's own package manager and tree (divergent by construction, J46-31) -> the hand-written
 *   `ROUTES` table, `ROUTES.get(shape, NO_RECORDED_ROUTE)` and its `route.format(...)`;
 * - `parseIndexText`, `indexVersion`: the index answer's parse and the JSON path the version sits
 *   at (the top level of `npm view --json` here, `install[0].metadata.version` of pip's report
 *   there; divergent by construction, J65-19) -> `stdlib312.json_loads` and that path; the version
 *   is trimmed of the whitespace both runtimes strip (`updateseams.trimText`, U2 / U3 ruled);
 * - `recordUpdate`: the update record's write (its key, its entry, its stamp, its bytes, its mode,
 *   the temp file and the rename) -> `record_update` (`tempfile.mkstemp`, 0600, and 0600 here too
 *   since J97-L, ruled 2026-12-10; `json.dumps(indent=2, ensure_ascii=False)`; `now or <stamp>`);
 * - `renderCommand`: the command as one line -> `shlex.join`;
 * - `printedOrNull`, `exitedNonZero`, `joinLines`, `originShape`: the installer's words trimmed
 *   (`updateseams.trimText` on both since J97-L: U2 / U3 of J97-1, ruled 2026-12-10), the exit test
 *   (`code != 0`), the report's lines (`"\n".join`) and the shape read off an `Origin`
 *   (`origin.shape`, an attribute of the frozen dataclass).
 *
 * Every function below is code moved out of `selfupdate.ts` unchanged, or a new name around code
 * that was there: Node's answers are the same (`npm test`, `--suite updatecheck`, `--suite cli`'s
 * `--update` arms). Where a ruling later says "as Node" for one of them, the row for that seam is
 * the one to swap for a compiled port.
 */
import { renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { PACKAGE, shlexJoin } from './npminstall.js';
import { KEY as RECORD_KEY, loadRecord, recordPath, SOURCE_RECORD } from './updatecheck.js';
import { trimText } from './updateseams.js';

/**
 * A refusal carrying the sentence the operator should read. Never a stack trace.
 *
 * The same contract `hostinstall.InstallError` has, and for the same reason: `--update` can
 * fail for four reasons that are all somebody else's to fix, and a stack trace names none.
 */
export class UpdateRefused extends Error {}

/**
 * Every refusal the core raises is built here (J97-5): the Python half builds the shim's own
 * `UpdateRefused`, read by name at call time, so a caller who rebinds the class there is raised
 * as before, and the class stays the hand-written one.
 */
export function refusal(message: string): UpdateRefused {
  return new UpdateRefused(message);
}

/**
 * `str.format` over the one substitution shape these sentences use — `{name}` and nothing else.
 *
 * A missing key THROWS, the way `str.format` raises `KeyError`, rather than leaving `{name}`
 * in the text: an unsubstituted placeholder reaching the operator is a defect the reference's
 * suite asserts against by name, and a silent passthrough is how one ships.
 */
export function fill(template: string, values: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{(\w+)\}/g, (_whole, key: string) => {
    if (!(key in values)) throw new Error(`no value for {${key}} in a --update sentence`);
    return String(values[key]);
  });
}

/**
 * `a` or `an` for the word that follows, by its first letter — the rule English applies to
 * `ephemeral` and the reference's `_article` applies byte for byte. A letter test and not a
 * table, because `INSTALL_SHAPES` can grow a word this file has never seen.
 */
export function article(word: string): string {
  return /^[aeiou]/i.test(word) ? 'an' : 'a';
}

/**
 * Per shape, what the real update route is — the answer to "then how DO I update this?".
 * DIVERGENT BY CONSTRUCTION and registered in `docs/porting.md` by J46-31: the reference's
 * rows name pip and a Python tree; these name npm and a BUILT one.
 *
 * `registry` is absent on purpose, exactly as it is there. It is the one shape that HAS a
 * route through this flag, so a sentence telling its operator to go do it by hand would never
 * be reachable, and an unreachable sentence is one more thing for nobody to check.
 *
 * `{command}` is the SAME string `upgradeCommand` builds and `UPDATING` prints, never a second
 * spelling of it — `local-file` is the one row whose advice is an actual command, and the
 * README's measured fix for the real incident is exactly this: `npm i --prefix
 * ~/.local/share/bantamkit-mcp bantamkit-mcp@latest`.
 *
 * `linked` and `checkout` BOTH say "rebuild it". That is not padding and it is the difference
 * from the reference that matters most on this side: an editable Python install serves the
 * `.py` files a `git pull` just changed, and a Node install serves `dist/`, which is build
 * output. `README.md#updating`'s checkout row already says `git pull && npm ci && npm run
 * build`, and a route that stopped at `git pull` would be a remedy that changes nothing.
 *
 * `ephemeral` IS NOT A TRANSLATION OF THE REFERENCE'S ROW, and making it one would make it
 * false. There it says "the next run fetches {latest} by itself", which is true of a `pipx
 * run` environment; here the shape is an `npx` cache, and `README.md#silent-version-float`
 * measured that `npx -y bantamkit-mcp` RESOLVES `latest` ONCE AND CACHES IT — two people with
 * byte-identical config can be running builds resolved weeks apart. So this row is true of the
 * cache that actually exists rather than of a fresh resolve that does not happen, and it names
 * the only thing that changes it: the spec on the host's command line.
 *
 * Since J51-5 this row is reached only when there is NO kept install (`keptInstall`): with one,
 * `runUpdate` updates that install instead, so the sentence stays true of what it describes.
 */
export const ROUTES: Record<string, string> = {
  'local-file':
    'It was installed from the file {source}, which is not the package index: reinstall it ' +
    'from that path, or run {command} to move it onto the index.',
  linked:
    'It is a linked install of the tree at {source}: update that tree where it was cloned, ' +
    'with git pull, and rebuild it — dist/ is build output, so a pull alone changes nothing.',
  checkout:
    'It is running out of a source tree at {source} that no installer recorded: update that ' +
    'tree where it was cloned, with git pull, and rebuild it — dist/ is build output, so a ' +
    'pull alone changes nothing.',
  ephemeral:
    'It is running from an npx cache that is discarded after the run and never updated in ' +
    'place, so there is nothing here to update: the next run serves the same cached ' +
    '{installed} unless the host command line asks for {package}@latest.',
};

/**
 * The route sentence for a shape, or `fallback` (`NO_RECORDED_ROUTE`) when `ROUTES` has no row
 * for it. An unknown shape word is a fact about THIS code being behind `INSTALL_SHAPES`, not
 * about the operator's machine, and inventing a route for it would be the guess the whole
 * install-shape surface refuses to make.
 */
export function routeTemplate(shape: string, fallback: string): string {
  return ROUTES[shape] ?? fallback;
}

/**
 * The route sentence filled in. Each runtime's rows name different things (`{package}` and the
 * npm `{command}` here, `{distribution}` there), so the values are this side's: `command` is
 * asked for the rendered upgrade command only here, the one row that names it.
 */
export function routeText(
  route: string,
  origin: { readonly shape: string; readonly source: string },
  installed: string,
  latest: string,
  command: () => string,
): string {
  return fill(route, {
    source: origin.source,
    package: PACKAGE,
    command: command(),
    installed,
    latest,
    article: article(origin.shape),
    shape: origin.shape,
  });
}

/** `origin.shape`: the shape an `Origin` carries. */
export function originShape(origin: { readonly shape: string }): string {
  return origin.shape;
}

/** `[true, value]` for an index answer that is JSON, `[false, null]` for one that is not. */
export function parseIndexText(text: string): [boolean, unknown] {
  try {
    return [true, JSON.parse(text)];
  } catch {
    return [false, null];
  }
}

/**
 * The version string at this side's JSON path, trimmed, or `''` when there is none.
 *
 * THE JSON PATH IS THE DIVERGENCE. PyPI's report nests it at `install[0].metadata.version`;
 * `npm view <pkg>@latest --json` carries it at the top level.
 */
export function indexVersion(payload: unknown): string {
  let version = '';
  if (typeof payload === 'object' && payload !== null && !Array.isArray(payload)) {
    const raw = (payload as Record<string, unknown>)['version'];
    if (typeof raw === 'string') version = trimText(raw);
  }
  return version;
}

/** The upgrade command as one line an operator can paste: `shlex.join`'s quoting. */
export function renderCommand(command: readonly string[]): string {
  return shlexJoin(command);
}

/** The installer's words trimmed, or `null` when it printed nothing but whitespace. */
export function printedOrNull(output: string): string | null {
  const trimmed = trimText(output);
  return trimmed === '' ? null : trimmed;
}

/** Whether the installer's exit code is a failure. */
export function exitedNonZero(code: number): boolean {
  return code !== 0;
}

/** The report's lines, one per line. */
export function joinLines(lines: readonly string[]): string {
  return lines.join('\n');
}

/**
 * The `checked_at` stamp's shape, spelled rather than defaulted.
 *
 * `toISOString()` renders `.000Z` and CPython's `isoformat()` renders `+00:00`, so a record
 * written by the two runtimes would differ in bytes neither reader cares about. The reference
 * formats `%Y-%m-%dT%H:%M:%SZ`; this strips the milliseconds to reach the same shape.
 */
function stamp(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Put the version this flag just fetched into the record `bantamkit_status` reads.
 *
 * THE PORT OF `selfupdate.record_update`. Its docstring carries the argument and is not
 * restated: no second network call and no new failure mode (`update` already holds `latest`),
 * no directory is ever created, the other runtime's key is left exactly as found, and the
 * write goes through a temp file and a rename so no reader sees half a record. That includes
 * its AMENDED 2026-09-21 clause — this writer stamps its OWN entry's `checked_at` and never
 * the record's, because the record's stamp means "a writer refreshed the whole record" and
 * `--update` holds one registry's answer by construction.
 *
 * WHY THE WRITER IS HERE AND NOT IN `updatecheck.ts`. That module is the READER, and
 * `test/updatecheck.test.mjs` gates its source against `writeFileSync`, `renameSync`,
 * `mkdirSync` and the rest by name — the same claim `test_updatecheck.py` makes over the
 * reference's AST. The split is structural on both sides, so a future reader cannot grow a
 * write by accident. `updatecheck.js` is imported here for the PATH and the KEY, which is the
 * direction that keeps one spelling of each.
 *
 * `renameSync` is atomic on POSIX and on Windows, and the temp file is made in the SAME
 * directory so the rename is never across a filesystem.
 *
 * RETURNS whether it wrote, and THROWS FOR NOTHING. A failed write must not turn a successful
 * `--update` into a failure: the operator's install was updated either way, and the worst case
 * is a status line that still says `never checked`.
 *
 * A SEAM SINCE J97-5: the record's key (`npm` / `pypi`), its entry (`package` / `distribution`),
 * its stamp (`??` here, `or` there) and its bytes are each runtime's own. Its mode is 0600 on both
 * (ruled 2026-12-10, J97-L: Node wrote at the umask, about 0644, where `mkstemp` gives 0600).
 */
export function recordUpdate(latest: string, now?: string): boolean {
  const path = recordPath();
  const directory = dirname(path);
  try {
    if (!statSync(directory).isDirectory()) return false;
  } catch {
    // No `<homedir>/.bantamkit` at all: an install makes that directory, and `--update` does
    // not get to decide where this toolbox's home lives. Writing nothing is the answer.
    return false;
  }
  const { source, record } = loadRecord(path);
  // An UNREADABLE record is replaced rather than merged: there is nothing in it to preserve.
  const payload: Record<string, unknown> =
    source === SOURCE_RECORD && record !== null ? { ...record } : {};
  const at = now ?? stamp();
  payload[RECORD_KEY] = { package: PACKAGE, latest, checked_at: at };
  const temporary = join(directory, `.update-check-${process.pid}-${Date.now()}.json`);
  try {
    writeFileSync(temporary, `${JSON.stringify(payload, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
    renameSync(temporary, path);
  } catch {
    try {
      unlinkSync(temporary);
    } catch {
      /* the temp file never existed, or is already gone: either way there is nothing to do */
    }
    return false;
  }
  return true;
}
