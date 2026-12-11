/**
 * `--update`'s decision once the index has answered (#316 G9, J97-5): parse the answer, record
 * it, compare, refuse a shape this flag will not touch, run the installer through a seam, read
 * the install back, and say what happened — every sentence byte for byte. Compiled by ts2py to
 * `runtime-py/src/bantamkit/_generated/selfupdatecore.py`, under the hand-written shim
 * `bantamkit/selfupdate.py`.
 *
 * WHAT IS NOT HERE, AND WHY. The async shell stays hand-written on each side (owner ruling
 * 2026-12-02: async shells are not compiled): `update` asks the index (`fetchIndex` /
 * `fetch_index`, the only network step) and maps its failures to `TIMED_OUT` / `UNREACHABLE`,
 * then hands the body here; `runUpdate` / `mcpserver._run_update` own the install shape, the
 * streams and the exit code. The installer spawn, the installed-version read and the upgrade
 * command are each runtime's own and reach this module only as `DecideSeams`. What each runtime
 * answers from its own library (the parse, the JSON path, the route table, the record write,
 * `shlex.join`, `str.strip`, `str.format`) is `selfupdateseams.ts`, not compiled: an adapter
 * row each whose Python half is the hand-written code.
 *
 * The sentences were copied out of `runtime-py/src/bantamkit/selfupdate.py`, which is where they
 * are DEFINED, and they deliberately say `bantamkit-mcp` and never a package name: the PyPI
 * distribution is `bantamkit`, the npm package is `bantamkit-mcp`, and only the COMMAND the
 * operator typed is the same word on both sides. Changing one is a change to both runtimes and
 * to the conformance suite, never to this file alone. `selfupdate.ts` re-exports every name
 * here, so its surface, and every test importing from `dist/selfupdate.js`, is unchanged.
 */
import { nestedDeeperThan, PARSE_JSON_DEPTH } from './jsondepth.js';
import { compareVersions } from './versioncmp.js';
import {
  article,
  exitedNonZero,
  fill,
  indexVersion,
  joinLines,
  originShape,
  parseIndexText,
  printedOrNull,
  recordUpdate,
  refusal,
  renderCommand,
  routeTemplate,
  routeText,
} from './selfupdateseams.js';

/**
 * The command the operator typed, on BOTH runtimes. Not the package name — see the module
 * docstring: PyPI has `bantamkit`, npm has `bantamkit-mcp`, and only this word is the same on
 * both, so only this word can appear in a sentence the reference and this file share verbatim.
 */
export const PROGRAM = 'bantamkit-mcp';

/**
 * What stands in for an installer that printed nothing, so the report has ONE shape rather
 * than a line that is sometimes there. A conditional line is a second thing to port.
 */
export const NO_OUTPUT = '(nothing)';

// --- the sentences ------------------------------------------------------------------

/**
 * Line 1 of every report, and the opening of the no-route refusal. It carries BOTH numbers
 * because "up to date" without them is unfalsifiable by the person reading it.
 */
export const COMPARISON = '{program} {installed} is installed; the package index has {latest}.';

/** The user asked for this word specifically: "ถ้า match ให้แสดงคำ uptodate". */
export const UP_TO_DATE = 'up to date.';

/**
 * The registry BEHIND the installed version. A real state, not a curiosity: a checkout build,
 * or a release that has not been published yet, both land here.
 */
export const AHEAD =
  'the installed version is ahead of the package index; there is nothing to update to.';

/** What the command is about to run. The command itself is divergent; this line is not. */
export const UPDATING = 'updating from the package index: {command}';

/** The installer's own words, never summarised. Both runtimes print the block the same way. */
export const PRINTED = 'the command printed:';

export const UPDATED = 'updated {program} from {installed} to {latest}.';

/** AS-7(1), measured. This is the line that makes the success true rather than plausible. */
export const RESTART =
  'restart the server: a running {program} keeps serving the code it loaded at startup, ' +
  'so bantamkit_status will report {installed} until the host reconnects.';

// --- the refusals -------------------------------------------------------------------
// Thrown as `UpdateRefused`; `runUpdate` prints `error: <message>` on stderr and exits 1.
// Exit 1 and not 0 for ALL of them, including the no-route one: an operator who typed
// `--update` asked for an update, and a command that exits 0 having changed nothing is the
// J46-4 defect. Exit 1 and not 2, because argparse already owns 2 for a usage error and
// `--update` is not one.

/**
 * `{article}` is `a` or `an` by the shape word's first letter (`article`): "a ephemeral
 * install" shipped in every release up to 0.35.7 (#177), because the template carried the
 * article and the shape was substituted after it.
 */
export const NO_ROUTE =
  '{program} {installed} is installed and the package index has {latest}, but this is ' +
  '{article} {shape} install, which --update will not touch. {route}';

export const TIMED_OUT =
  'the package index did not answer within {timeout} seconds; --update needs the network, ' +
  'and nothing was changed.';

export const UNREACHABLE =
  'the package index could not be reached: {reason}; --update needs the network, and ' +
  'nothing was changed.';

export const NOT_A_VERSION =
  'the package index answered, but not with a version for {program}: {why}; nothing was ' +
  'changed.';

/**
 * Multi-line on purpose. The installer's output is the only thing that says WHY it failed,
 * and a refusal that swallowed it would send the operator to re-run the command by hand.
 */
export const COMMAND_FAILED =
  'the update command exited {code}: {command}\n' +
  '{program} {installed} is still installed; nothing was changed.\n' +
  '{printed}\n' +
  '{output}';

/**
 * The installer exited 0 and the install does not report the version it was told to install
 * (J65-19, #128). The same shape as `COMMAND_FAILED` — the command on line 1, the installer's
 * own words last — because it is the same kind of failure read off the disk instead of off
 * the exit code. Measured 2026-10-13 (#128): with the index stubbed to 9.9.9 and an `npm`
 * that recorded its argv and changed nothing, 0.35.7 printed `updated bantamkit-mcp from 0.35.7
 * to 9.9.9.` and exited 0 with 0.35.7 still on disk. `{found}` is the version the manifest
 * reports now, or `NO_INSTALLED_VERSION` when there is no readable manifest at all.
 */
export const NOT_INSTALLED =
  'the update command exited 0 but did not install {latest}: {command}\n' +
  '{program} now reports {found}, not {latest}; the tree the command names did not take the update.\n' +
  '{printed}\n' +
  '{output}';

/** What `{found}` reads when no manifest could be read back after the installer ran. */
export const NO_INSTALLED_VERSION = 'no readable version';

/**
 * The install shape itself could not be derived — `identity.Undetermined`, which is what an
 * origin that is neither an index nor a path on this machine raises (`git+https://…`). That
 * exception already carries the operator's next step, so this sentence quotes it rather than
 * paraphrasing it, and refuses rather than picking a route.
 */
export const SHAPE_UNKNOWN =
  '--update could not tell how this install was made, so it will not guess an update ' +
  'route: {reason}';

/**
 * The two ways a well-formed answer can still not carry a version, as the `{why}` of
 * `NOT_A_VERSION`. Both runtimes ask a different question and read a different JSON path, so
 * what is compared is that the same two failures produce the same two sentences.
 */
export const NOT_JSON = 'the response is not JSON';
export const NO_VERSION_FIELD = 'the response carries no version string';

/**
 * The fallthrough for a shape word `ROUTES` has never heard of — `INSTALL_SHAPES` growing a
 * sixth word. Not divergent: it names no package manager, so it is the reference's sentence.
 */
export const NO_RECORDED_ROUTE =
  'There is no recorded update route for {article} {shape} install, so --update will not guess one.';

/**
 * The install shape and the path it can be pointed at, as `--update` needs them.
 *
 * DELIBERATELY NOT `identity.Install`. That record carries `sourceReason`, which is the
 * `build_identity` wire shape's business and not this flag's; and this keeps the whole
 * decision table testable by constructing a shape directly, including shape words this
 * runtime would never derive. `runUpdate` does the one-line translation.
 */
export interface Origin {
  readonly shape: string;
  readonly source: string;
}

/**
 * What `updateDecide` asks of the runtime it runs in, once the index has answered: the upgrade
 * command for a version (`upgradeCommand` on the tree `--update` is about, `upgrade_command`
 * on this interpreter), the installer (CAPTURED, never run, in every test), and what the install
 * reports after the installer exited 0. Handed in by each side's async shell.
 */
export interface DecideSeams {
  readonly command: (latest: string) => string[];
  readonly installer: (command: string[]) => [number, string];
  readonly installedVersion: () => string | null;
}

/**
 * The version string out of the index's answer, or a named refusal. Pure — no network here.
 *
 * SPLIT FROM THE FETCH SO THE GARBAGE CASE IS TESTED THROUGH THE REAL PARSER, exactly as the
 * reference splits it: a test that stubbed a parsed version would prove nothing about what
 * happens when a captive-portal login page comes back with a 200, which is the realistic shape
 * of "the index answered and it was not the index".
 *
 * THE JSON PATH IS THE DIVERGENCE (`indexVersion`): `npm view --json` carries it at the top
 * level, pip's report at `install[0].metadata.version`. Both refusals below are the same two
 * sentences.
 */
export function latestFromIndexPayload(text: string): string {
  // U7 / D16 (#316 J103-A3): an answer nested deeper than `PARSE_JSON_DEPTH` (512) levels is not
  // JSON this reads, on both runtimes and both Python builds, decided before either parser
  // recurses. Before, the pure build read to CPython's budget, the compiled build 2-3 levels less
  // (D16), 3.11 about 990, and Node's `JSON.parse` any depth.
  const [parsed, payload] = parseIndexTextAt(text);
  if (!parsed) {
    throw refusal(fill(NOT_A_VERSION, { program: PROGRAM, why: NOT_JSON }));
  }
  const version = indexVersion(payload);
  if (version === '') {
    throw refusal(fill(NOT_A_VERSION, { program: PROGRAM, why: NO_VERSION_FIELD }));
  }
  return version;
}

/** `parseIndexText`, or `[false, null]` for an answer nested past `PARSE_JSON_DEPTH`, unread. */
function parseIndexTextAt(text: string): [boolean, unknown] {
  if (nestedDeeperThan(text, PARSE_JSON_DEPTH)) return [false, null];
  return parseIndexText(text);
}

/**
 * `compareVersions(installed, latest)`, the order the report is decided by. Its own name (J97-5)
 * so the Python shim can hand a rebound comparator to this call as the hand-written `update`
 * asked it (`order == 0`, then `order > 0`, by Python's rules).
 */
function versionOrder(installed: string, latest: string): number {
  return compareVersions(installed, latest);
}

/**
 * Whether the version the install reports is NOT the one this flag compared — by the same
 * comparator, so `0.30` and `0.30.0` are one release. Its own name for the reason above
 * (`compare_versions(found, latest) != 0` there).
 */
function notLanded(found: string, latest: string): boolean {
  return compareVersions(found, latest) !== 0;
}

/**
 * Everything `--update` decides after the index body is in hand: ask the index's answer for a
 * version, record it, compare, and act — or refuse, by name.
 *
 * THE INDEX IS ASKED BEFORE THE SHAPE IS JUDGED, and that order is the reference's and is
 * deliberate. The user asked the flag to go and check the latest version; an operator on a
 * checkout five releases behind is owed that number even though this flag will not be the thing
 * that installs it. The shape decides the ACTION, never whether the question is asked.
 */
export function updateDecide(installed: string, origin: Origin, body: string, seams: DecideSeams): string {
  const latest = latestFromIndexPayload(body);
  const commandFor = seams.command;
  const installer = seams.installer;
  const installedVersion = seams.installedVersion;

  // THE RECORD IS WRITTEN HERE AND NOT IN ONE OF THE ARMS BELOW, because what it records is
  // "the index said X on this date" — which is true the moment the fetch returned, whatever
  // this flag then decides to do about it. An operator whose shape has no route gets the
  // refusal AND a `bantamkit_status` that now knows the number; one who is already current
  // gets a line that says so with a date. The return value is deliberately dropped: a record
  // that could not be written is not a reason to fail an update that worked.
  recordUpdate(latest);

  const header = fill(COMPARISON, { program: PROGRAM, installed, latest });
  const order = versionOrder(installed, latest);
  if (order === 0) return `${header}\n${UP_TO_DATE}`;
  if (order > 0) return `${header}\n${AHEAD}`;

  const shape = originShape(origin);
  if (shape !== 'registry') {
    // An unknown shape word is a fact about THIS code being behind `INSTALL_SHAPES`, not about
    // the operator's machine, and inventing a route for it would be the guess the whole
    // install-shape surface refuses to make.
    const route = routeTemplate(shape, NO_RECORDED_ROUTE);
    throw refusal(
      fill(NO_ROUTE, {
        program: PROGRAM,
        installed,
        latest,
        article: article(shape),
        shape,
        route: routeText(route, origin, installed, latest, () => renderCommand(commandFor(latest))),
      }),
    );
  }

  const command = commandFor(latest);
  const rendered = renderCommand(command);
  const [code, output] = installer(command);
  const printed = printedOrNull(output) ?? NO_OUTPUT;
  if (exitedNonZero(code)) {
    throw refusal(
      fill(COMMAND_FAILED, {
        code,
        command: rendered,
        program: PROGRAM,
        installed,
        printed: PRINTED,
        output: printed,
      }),
    );
  }
  // THE SUCCESS LINE IS READ OFF THE DISK, NOT OFF THE INDEX (J65-19, #128). An installer that
  // exited 0 has said nothing about which version it left behind: npm resolves its own spec,
  // against its own registry, and `npm install` in a tree that already satisfies the range is
  // a no-op that exits 0. So the install is read back and compared with the version this flag
  // compared, by the same comparator — `0.30` and `0.30.0` are one release — and a mismatch, or
  // nothing readable at all, is a refusal carrying the installer's words.
  const found = installedVersion();
  if (found === null || notLanded(found, latest)) {
    throw refusal(
      fill(NOT_INSTALLED, {
        latest,
        command: rendered,
        program: PROGRAM,
        found: found ?? NO_INSTALLED_VERSION,
        printed: PRINTED,
        output: printed,
      }),
    );
  }
  return joinLines([
    header,
    fill(UPDATING, { command: rendered }),
    PRINTED,
    printed,
    fill(UPDATED, { program: PROGRAM, installed, latest }),
    fill(RESTART, { program: PROGRAM, installed }),
  ]);
}
