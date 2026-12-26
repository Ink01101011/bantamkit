/**
 * The command line of the eval suite (#316 J105-PT62, from `evalrun.py`'s `main`): the parser, the
 * order of what a run does, and its exit codes. Written once here and compiled to Python by crabpot.
 * What opens a file, prints or makes the client is each runtime's host: `bantamkit/evalrun.py`, and
 * `evalcommandseams.ts` on Node.
 */
import { pyFloatOfText } from './agentseams.js';
import { CONFIG_CHOICES } from './evalconfigs.js';
import { pyJoin } from './memory/pyfs.js';
import {
  ArgumentTypeError,
  ArgvError,
  formatHelp,
  formatUsageBlock,
  HelpRequested,
  parseArgs,
  type ParserSpec,
  pyIntStrict,
} from './pyargparse.js';
import { pyRepr } from './pysem.js';

/** The rows file of one run, open for appending. */
export interface RowsFile {
  /** Append one finished run as a JSON line, on disk before this returns. */
  addRow(row: unknown): void;
  closeRows(): void;
}

/** What `--config`, `--tasks`, `--repeats`, `--transcripts` and `--eval-profile` ask of the suite. */
export interface SuitePlan {
  configs: readonly string[] | null;
  tasksDir: string | null;
  repeats: number;
  /** Null: the flag was not given, and a host leaves the argument out. */
  transcriptsDir: string | null;
  profile: unknown;
}

/** What one runtime hands the command. */
export interface EvalHost {
  /** The program's name in the usage and in a refusal. */
  readonly prog: string;
  printHelp(text: string): void;
  printUsage(text: string): void;
  /** The terminal's width, as `shutil.get_terminal_size().columns` answers it. */
  columns(): number;
  /** The client the suite asks; `timeout` in seconds. */
  makeClient(baseUrl: string, model: string, timeout: number): unknown;
  openRows(path: string): RowsFile;
  /** The folder and its parents; one that is there is fine. */
  makeFolder(path: string): void;
  readProfile(name: string): unknown;
  runPlannedSuite(client: unknown, plan: SuitePlan, rows: RowsFile | null): Promise<unknown>;
  printReport(results: unknown): void;
}

interface EvalArgs {
  baseUrl: string;
  model: string;
  timeout: number;
  rowsPath: string | null;
  plan: SuitePlan;
  evalProfile: string | null;
}

function floatOf(text: string): number {
  const value = pyFloatOfText(text);
  if (value === undefined) throw new TypeError('not a float');
  return value;
}

/** `type=Path`: `''` is the current folder, `a//b/` is `a/b`. */
function pathOf(text: string): string {
  return pyJoin(text);
}

/** The parser. Each `--config` is added to `configs`, which is argparse's `action="append"`. */
function parserOf(prog: string, configs: string[]): ParserSpec {
  const addConfig = (text: string): string => {
    if (!CONFIG_CHOICES.includes(text)) {
      throw new ArgumentTypeError(`invalid choice: ${pyRepr(text)} (choose from ${CONFIG_CHOICES.join(', ')})`);
    }
    configs.push(text);
    return text;
  };
  return {
    prog,
    description: 'Run the bantamkit eval suite.',
    groups: [],
    actions: [
      { optionStrings: ['-h', '--help'], dest: 'help', kind: 'help', help: 'show this help message and exit', defaultValue: false },
      { optionStrings: ['--base-url'], dest: 'base_url', kind: 'store', help: '', defaultValue: null, required: true },
      { optionStrings: ['--model'], dest: 'model', kind: 'store', help: '', defaultValue: null, required: true },
      {
        optionStrings: ['--config'],
        dest: 'config',
        kind: 'store',
        help: 'repeatable; default: all configs',
        choices: CONFIG_CHOICES,
        convert: addConfig,
        defaultValue: null,
      },
      {
        optionStrings: ['--timeout'],
        dest: 'timeout',
        kind: 'store',
        help: 'per-request timeout in seconds (default 60)',
        convert: floatOf,
        typeName: 'float',
        defaultValue: 60,
      },
      {
        optionStrings: ['--repeats'],
        dest: 'repeats',
        kind: 'store',
        help: 'runs per (config, task); default 1',
        convert: pyIntStrict,
        typeName: 'int',
        defaultValue: 1,
      },
      {
        optionStrings: ['--tasks'],
        dest: 'tasks',
        kind: 'store',
        help: 'load tasks from this directory instead of the builtin suite',
        convert: pathOf,
        typeName: 'Path',
        defaultValue: null,
      },
      {
        optionStrings: ['--json'],
        dest: 'json',
        kind: 'store',
        help: 'append one JSON line per finished run to this file',
        convert: pathOf,
        typeName: 'Path',
        defaultValue: null,
      },
      {
        optionStrings: ['--transcripts'],
        dest: 'transcripts',
        kind: 'store',
        help: 'dump one JSON transcript per finished run into this directory',
        convert: pathOf,
        typeName: 'Path',
        defaultValue: null,
      },
      {
        optionStrings: ['--eval-profile'],
        dest: 'eval_profile',
        kind: 'store',
        help: 'run under this named profile asset instead of `default` (e.g. `patient`)',
        defaultValue: null,
      },
    ],
  };
}

function evalArgs(spec: ParserSpec, configs: string[], argv: readonly string[]): EvalArgs {
  const values = parseArgs(spec, argv);
  const repeats = values['repeats'] as number;
  if (repeats < 1) throw new ArgvError(spec, '--repeats must be >= 1');
  return {
    baseUrl: values['base_url'] as string,
    model: values['model'] as string,
    timeout: values['timeout'] as number,
    rowsPath: values['json'] as string | null,
    evalProfile: values['eval_profile'] as string | null,
    plan: {
      configs: configs.length > 0 ? configs : null,
      tasksDir: values['tasks'] as string | null,
      repeats,
      transcriptsDir: values['transcripts'] as string | null,
      profile: null,
    },
  };
}

/**
 * Run one command line. The answer is the exit code of a command that ended in the parser (0 the
 * help, 2 a usage error), or null when the suite ran and its report was printed. What the suite or a
 * file raises goes to the caller: no outcome of a task moves the exit code.
 */
export async function runEvalCommand(argv: readonly string[], host: EvalHost): Promise<number | null> {
  const configs: string[] = [];
  const spec = parserOf(host.prog, configs);
  let args: EvalArgs;
  try {
    args = evalArgs(spec, configs, argv);
  } catch (error) {
    if (error instanceof HelpRequested) {
      host.printHelp(formatHelp(spec, host.columns() - 2));
      return 0;
    }
    if (error instanceof ArgvError) {
      host.printUsage(`${formatUsageBlock(spec, host.columns() - 2)}${spec.prog}: error: ${error.message}\n`);
      return 2;
    }
    throw error;
  }
  const client = host.makeClient(args.baseUrl, args.model, args.timeout);
  const rows = args.rowsPath === null ? null : host.openRows(args.rowsPath);
  let results: unknown;
  try {
    const plan = args.plan;
    if (plan.transcriptsDir !== null) host.makeFolder(plan.transcriptsDir);
    // Read once, here, and passed down as arguments: which profile a run is under is the harness's
    // business and never global state. The library goes on resolving `default` for everyone else.
    if (args.evalProfile !== null && args.evalProfile !== '') plan.profile = host.readProfile(args.evalProfile);
    results = await host.runPlannedSuite(client, plan, rows);
  } finally {
    if (rows !== null) rows.closeRows();
  }
  host.printReport(results);
  return null;
}
