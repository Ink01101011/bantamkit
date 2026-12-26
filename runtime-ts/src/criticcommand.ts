/**
 * The command line of the perturbation bar (#316 J105-PT66): the parser, the order of what a run
 * does, and which exit status it ends with. Written once here and compiled to Python by crabpot.
 * What opens a file, prints, makes the client or can tell that the reader of stdout has gone is each
 * runtime's host: the Python command module, and `criticcommandseams.ts` on Node.
 */
import { pyFloatOfText } from './agentseams.js';
import { pyStr } from './contractseams.js';
import { PerturbationError, type Manifest } from './criticpoints.js';
import type { ReplayOptions } from './criticrun.js';
import type { ReplayRow, RunResult } from './criticstats.js';
import {
  ARTIFACT_WRITE_EXIT,
  EXIT_CONTRACT,
  GUARD_VIOLATION_EXIT,
  REFUSAL_EXIT,
  RENDER_FAILURE_EXIT,
  USAGE_EXIT,
} from './critictable.js';
import { rubricArgShapeProblem, rubricLabelCollisionProblem, type RubricVariant } from './criticvariants.js';
import type { Case } from './criticverdict.js';
import { BantamError } from './errors.js';
import { pyJoin } from './memory/pyfs.js';
import {
  ArgvError,
  formatHelp,
  formatUsage,
  formatUsageBlock,
  HelpRequested,
  parseArgs,
  type ActionSpec,
  type ParserSpec,
  pyIntStrict,
} from './pyargparse.js';
import { pyReprAny } from './evalseams.js';

/** The rows file of one run, open for appending. */
export interface CriticRows {
  /** Append one row as a JSON line, on disk before this returns: a killed run keeps it. */
  addRow(row: ReplayRow): void;
  closeRows(): void;
}

/** What one runtime hands the command. */
export interface CriticHost {
  /** The program's name in the usage and in a refusal. */
  readonly prog: string;
  printHelp(text: string): void;
  printUsage(text: string): void;
  /** One line to stderr. */
  printError(line: string): void;
  /** The terminal's width, as `shutil.get_terminal_size().columns` answers it. */
  columns(): number;
  parseRubric(spec: string): RubricVariant;
  loadManifest(path: string | null, rubricName: string): Manifest;
  loadCases(directory: string, tasks: readonly string[] | null): Case[];
  /** `timeout` in seconds. */
  makeClient(baseUrl: string, model: string, timeout: number): unknown;
  /** The folder of `path` is made first. */
  openRows(path: string): CriticRows;
  run(
    client: unknown,
    variants: RubricVariant[],
    manifest: Manifest,
    cases: Case[],
    options: ReplayOptions,
  ): Promise<RunResult>;
  summarize(result: RunResult, manifestSha256: string): unknown;
  /** Null, or the sentence of the `OSError` that stopped the summary file. */
  writeSummary(path: string, summary: unknown): string | null;
  formatTable(summary: unknown): string;
  /**
   * Write the table to stdout and flush it. Null when it was delivered, or when the reader of stdout
   * had gone and nobody was owed it; else why it could not be rendered.
   */
  printTable(table: string): Promise<string | null>;
  exitStatus(result: RunResult): number;
}

interface CriticArgs {
  rubric: string[];
  manifest: string | null;
  transcripts: string;
  tasks: string[] | null;
  baseUrl: string;
  model: string;
  timeout: number;
  replays: number;
  identityReplays: number;
  identityOnly: boolean;
  guard: string;
  rowsPath: string | null;
  summaryPath: string | null;
  violationsExitZero: boolean;
}

const DESCRIPTION =
  'Perturbation bar: replay one critic over a family of meaning-preserving\n' +
  'edits to its own prompt and report the pass rate with its spread.';

function floatOf(text: string): number {
  const value = pyFloatOfText(text);
  if (value === undefined) throw new TypeError('not a float');
  return value;
}

/** `type=Path`: `''` is the current folder, `a//b/` is `a/b`. */
function pathOf(text: string): string {
  return pyJoin(text);
}

function valued(option: string, dest: string, more: Partial<ActionSpec> = {}): ActionSpec {
  return { optionStrings: [option], dest, kind: 'store', help: '', defaultValue: null, ...more };
}

function flag(option: string, dest: string, help: string): ActionSpec {
  return { optionStrings: [option], dest, kind: 'storeTrue', help, defaultValue: false };
}

/** argparse's `action="append"`: each value is added to `into`. */
function addedTo(into: string[]): (text: string) => unknown {
  return (text) => {
    into.push(text);
    return text;
  };
}

function parserOf(prog: string, rubric: string[], tasks: string[]): ParserSpec {
  return {
    prog,
    description: '',
    groups: [],
    actions: [
      { optionStrings: ['-h', '--help'], dest: 'help', kind: 'help', help: 'show this help message and exit', defaultValue: false },
      valued('--rubric', 'rubric', {
        metavar: 'LABEL=SPEC',
        required: true,
        convert: addedTo(rubric),
        help:
          'repeatable; SPEC is a path, git:<ref>:<path>, or ' +
          'derive:<manifest-path>:<rule-id>:git:<ref>:<path>',
      }),
      valued('--manifest', 'manifest', {
        convert: pathOf,
        typeName: 'Path',
        help: 'perturbation manifest (default: by rubric name)',
      }),
      valued('--transcripts', 'transcripts', {
        convert: pathOf,
        typeName: 'Path',
        required: true,
        help: 'directory of P8 transcripts (the cells)',
      }),
      valued('--task', 'task', { convert: addedTo(tasks), help: 'repeatable; restrict to these tasks' }),
      valued('--base-url', 'base_url', { required: true }),
      valued('--model', 'model', { required: true }),
      valued('--timeout', 'timeout', { convert: floatOf, typeName: 'float', defaultValue: 60 }),
      valued('--replays', 'replays', {
        convert: pyIntStrict,
        typeName: 'int',
        defaultValue: 1,
        help: 'replays per perturbation point',
      }),
      valued('--identity-replays', 'identity_replays', { convert: pyIntStrict, typeName: 'int', defaultValue: 5 }),
      flag('--identity-only', 'identity_only', "RB-P15's standing check"),
      valued('--guard', 'guard', {
        choices: ['warn', 'error'],
        defaultValue: 'warn',
        help:
          'what to do when a point shares a moved word with a cell (spec §3.3 guard 2, ' +
          "computed under BOTH readings and tainted if either flags): 'warn' measures it " +
          "and records both readings on every row and in the summary (default); 'error' " +
          'refuses before any request',
      }),
      valued('--json', 'json', { convert: pathOf, typeName: 'Path', help: 'append one JSON line per replay to this file' }),
      valued('--summary', 'summary', { convert: pathOf, typeName: 'Path', help: 'write the summary JSON here' }),
      flag(
        '--violations-exit-zero',
        'violations_exit_zero',
        `exit 0 instead of ${GUARD_VIOLATION_EXIT} when guard 2 fired on a replayed ` +
          "pair, for a procedure whose violations are EXPECTED and recorded (the anchor " +
          "set's second pass is one). Changes nothing that is written, and prints what " +
          'it suppressed on stderr',
      ),
    ],
  };
}

/**
 * The command line read and judged on its face, before the host is asked anything. EVERY
 * argument-SHAPE rule of this command is here (RB-P32): no path is resolved, no file opened and no
 * `git` run, so what is refused here can never work on any machine. A rule that needs the world is a
 * refusal of the run, for the same argv works once the world changes.
 */
function criticArgs(spec: ParserSpec, rubric: string[], tasks: string[], argv: readonly string[]): CriticArgs {
  const values = parseArgs(spec, argv);
  const replays = values['replays'] as number;
  const identityReplays = values['identity_replays'] as number;
  if (replays < 1 || identityReplays < 1) throw new ArgvError(spec, '--replays and --identity-replays must be >= 1');
  for (const entry of rubric) {
    const problem = rubricArgShapeProblem(entry);
    if (problem !== null) throw new ArgvError(spec, problem);
  }
  const collision = rubricLabelCollisionProblem(rubric);
  if (collision !== null) throw new ArgvError(spec, collision);
  return {
    rubric,
    manifest: values['manifest'] as string | null,
    transcripts: values['transcripts'] as string,
    tasks: tasks.length > 0 ? tasks : null,
    baseUrl: values['base_url'] as string,
    model: values['model'] as string,
    timeout: values['timeout'] as number,
    replays,
    identityReplays,
    identityOnly: values['identity_only'] as boolean,
    guard: values['guard'] as string,
    rowsPath: values['json'] as string | null,
    summaryPath: values['summary'] as string | null,
    violationsExitZero: values['violations_exit_zero'] as boolean,
  };
}

/** argparse's help with `RawDescriptionHelpFormatter`: the description and the epilog as written. */
function helpText(spec: ParserSpec, width: number): string {
  const usage = formatUsage(spec, width);
  const options = formatHelp(spec, width).slice(usage.length);
  return `${usage}${DESCRIPTION}\n\n${options}\n${EXIT_CONTRACT}`.replace(/\n\n\n+/g, '\n\n').replace(/\n+$/, '') + '\n';
}

/** The run's answer: its summary and result, or the status of a refusal that was already printed. */
interface Measured {
  summary: unknown;
  result: RunResult;
}

async function measure(args: CriticArgs, host: CriticHost): Promise<Measured | null> {
  let rows: CriticRows | null = null;
  try {
    const variants = args.rubric.map((spec) => host.parseRubric(spec));
    const manifest = host.loadManifest(args.manifest, variants[0]!.rubric.name);
    const cases = host.loadCases(args.transcripts, args.tasks);
    if (cases.length === 0) {
      const asked = args.tasks === null ? '' : ` for task(s) ${pyReprAny(args.tasks)}`;
      throw new PerturbationError(`no transcripts with answers in ${args.transcripts}${asked}`);
    }
    const client = host.makeClient(args.baseUrl, args.model, args.timeout);
    let sink: ((row: ReplayRow) => unknown) | null = null;
    if (args.rowsPath !== null) {
      const file = host.openRows(args.rowsPath);
      rows = file;
      sink = (row) => file.addRow(row);
    }
    const result = await host.run(client, variants, manifest, cases, {
      replays: args.replays,
      identityReplays: args.identityReplays,
      identityOnly: args.identityOnly,
      model: args.model,
      guard: args.guard,
      onRow: sink,
    });
    return { summary: host.summarize(result, manifest.sha256), result };
  } catch (error) {
    if (!(error instanceof BantamError)) throw error;
    host.printError(`error: ${pyStr(error)}`);
    return null;
  } finally {
    if (rows !== null) rows.closeRows();
  }
}

/**
 * Everything after the measurement: the summary file, the table, and the status. Each number of the
 * ladder outranks the one below it because the lower one's promise is false about the run.
 */
async function report(args: CriticArgs, host: CriticHost, measured: Measured): Promise<number> {
  // A run that measured may not report that it refused (RB-P24): a summary that cannot be written
  // has its own status, and the table is still printed.
  let unwritten: string | null = null;
  if (args.summaryPath !== null) {
    unwritten = host.writeSummary(args.summaryPath, measured.summary);
    if (unwritten !== null) {
      host.printError(
        `error: measured, but the summary could not be written to ` +
          `${args.summaryPath}: ${unwritten}. The measurement itself went to stdout IF STDOUT ` +
          'TOOK IT, which this line cannot promise: a stdout that failed is ' +
          'reported on its own line below and the status becomes ' +
          `${RENDER_FAILURE_EXIT}, and a stdout whose reader was already gone is ` +
          'not reported at all - the table went nowhere and nobody was waiting ' +
          'for it. The JSONL rows, if --json was passed, are on disk either way.',
      );
    }
  }
  // The table is BUILT outside the host's guard of the write: a failure to build it is a bug.
  const table = host.formatTable(measured.summary);
  const unrendered = await host.printTable(table);
  if (unrendered !== null) {
    // ASCII only: stderr may be wrapped in the codec that just refused the table.
    host.printError(
      `error: measured, but the report could not be rendered on stdout: ` +
        `${unrendered}. The measurement is COMPLETE: the JSONL rows, if --json ` +
        'was passed, and the summary file, if --summary was passed and could be ' +
        'written, are on disk and are the same bytes a run with a live stdout would ' +
        `have left. The table is not in this run's log. Exit status ` +
        `${RENDER_FAILURE_EXIT}.`,
    );
  }
  let status = host.exitStatus(measured.result);
  if (status !== 0 && args.violationsExitZero) {
    host.printError(
      `note: guard 2 fired on a replayed pair; suppressing status ${pyStr(status)} because ` +
        '--violations-exit-zero was passed. The violations are in the GUARD section ' +
        'above and in the artifacts.',
    );
    status = 0;
  }
  // 4 outranks 3 and 5 outranks 4; the hatch is an opt-out from 3 alone.
  if (unwritten !== null) status = ARTIFACT_WRITE_EXIT;
  if (unrendered !== null) status = RENDER_FAILURE_EXIT;
  return status;
}

/**
 * Run one command line. The answer is the status to exit with: of the parser (0 the help, 2 a
 * command line that is wrong), of a refusal, or of a measured run; null for a clean one. What is not
 * a `BantamError` goes to the caller.
 */
export async function runCriticCommand(argv: readonly string[], host: CriticHost): Promise<number | null> {
  const rubric: string[] = [];
  const tasks: string[] = [];
  const spec = parserOf(host.prog, rubric, tasks);
  let args: CriticArgs;
  try {
    args = criticArgs(spec, rubric, tasks, argv);
  } catch (error) {
    if (error instanceof HelpRequested) {
      host.printHelp(helpText(spec, host.columns() - 2));
      return 0;
    }
    if (error instanceof ArgvError) {
      host.printUsage(`${formatUsageBlock(spec, host.columns() - 2)}${spec.prog}: error: ${error.message}\n`);
      return USAGE_EXIT;
    }
    throw error;
  }
  const measured = await measure(args, host);
  if (measured === null) return REFUSAL_EXIT;
  const status = await report(args, host, measured);
  return status === 0 ? null : status;
}
