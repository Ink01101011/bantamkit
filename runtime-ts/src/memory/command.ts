/**
 * The `bantamkit-memory` command line, written once (#316 J105-PT29): the parser of the ten
 * subcommands, the two number types, `open`, every command body and the exit codes. COMPILED to
 * Python (`_generated/command.py`). Each runtime keeps only its host over its own streams:
 * `memory/cli.ts` (with the shebang) and `memory/__main__.py`.
 *
 * `docs/memory.md` states, as a design decision, that `lint`, `archived` and `restore` are not
 * agent tools ("lifecycle is an operator decision, not a model decision"); this command is the
 * operator's lever. It is a second program, not a flag on `bantamkit-mcp`: that help is compared
 * byte for byte with the reference's, and its stdout carries the MCP protocol.
 *
 * Scope is the writable project layer only: resolving through `discoverProjectStore` keeps this
 * command unable to archive a store it does not own (a read-only grant, the profile store).
 *
 * Exit codes: 0 success, 1 an operational failure the operator must act on (over budget,
 * malformed or unreadable store, refused restore), 2 usage error.
 */
import { BantamError } from '../errors.js';
import {
  ArgumentTypeError,
  ArgvError,
  formatHelp,
  formatUsageBlock,
  HelpRequested,
  parseArgs,
  pyIntStrict,
  type ActionSpec,
  type ParserSpec,
} from '../pyargparse.js';
import { discoverProjectStore } from './layers.js';
import { pyJoin, PyOSError, pyOSErrorText, pyReadText, PyUnicodeDecodeError } from './pyfs.js';
import { pyTruthy, VALID_OUTCOMES } from './factfile.js';
import {
  DEFAULT_INDEX_BUDGET,
  MemoryBudgetExceeded,
  MemoryStore,
  MemoryValidationError,
  pyText,
  VALID_STATUSES,
  VALID_TYPES,
} from './store.js';
import { oneLine, shownText } from '../textutil.js';

/** What one runtime hands the command: its two streams and its terminal. */
export interface CommandHost {
  /** Write to stdout, exactly these characters. */
  out(text: string): void;
  /** Write to stderr, exactly these characters. */
  err(text: string): void;
  /** The terminal's width, as `shutil.get_terminal_size().columns` answers it. */
  columns(): number;
  /** The command ends before any subcommand ran: help (0), a refusal (1), usage (2). */
  stop(code: number): number;
}

/** This CLI's name for itself: the `bin` here and the console script in `runtime-py`. */
export const PROG = 'bantamkit-memory';

/**
 * `_positive`: a budget of 0 or less silently makes every save fail, so refuse it at the edge.
 *
 * The TWO failure sentences are both the reference's and they are different on purpose:
 * `--budget x` never reaches this body (`int()` raises and argparse prints
 * `invalid _positive value: 'x'`), while `--budget 0` gets this `ArgumentTypeError`'s own
 * text. `typeName` below is `_positive` because argparse interpolates the CALLABLE's
 * `__name__`, and the reference's callable is named `_positive`.
 */
function positive(text: string): number {
  const value = pyIntStrict(text);
  if (value < 1) throw new ArgumentTypeError('must be >= 1');
  return value;
}

/**
 * `_nonnegative`: `--reserve 0` is a real request — compact to the budget itself — and the
 * tool's schema says `minimum: 0`, so the CLI accepts it too (#134). WAS `positive`, which
 * refused 0 with `must be >= 1` on both CLIs while `memory_compact` took it. `typeName` is
 * `_nonnegative` for the reason `positive` gives: argparse prints the callable's `__name__`.
 */
function nonnegative(text: string): number {
  const value = pyIntStrict(text);
  if (value < 0) throw new ArgumentTypeError('must be >= 0');
  return value;
}

/**
 * `common(sub)`: the store selector and the budget, on every subcommand.
 *
 * ORDER IS WIRE-VISIBLE. argparse prints optionals in the order they were added, so this
 * array — not any format string — decides that `[--store STORE | --start START]` precedes
 * `[--budget BYTES]` in every sub-usage, and that `--reserve` follows both under `compact`.
 * The mutually exclusive group is `[1, 2]` because `-h` is added first by the parser itself.
 */
const common = (extra: readonly ActionSpec[] = []): readonly ActionSpec[] => [
  {
    optionStrings: ['-h', '--help'],
    dest: 'help',
    kind: 'help',
    help: 'show this help message and exit',
    defaultValue: false,
  },
  {
    optionStrings: ['--store'],
    dest: 'store',
    kind: 'store',
    help: 'memory store path (skips project discovery)',
    defaultValue: null,
  },
  {
    optionStrings: ['--start'],
    dest: 'start',
    kind: 'store',
    help: 'directory to start project-store discovery from (default: cwd)',
    defaultValue: null,
  },
  {
    optionStrings: ['--budget'],
    dest: 'budget',
    metavar: 'BYTES',
    kind: 'store',
    help: `index byte budget (default: ${DEFAULT_INDEX_BUDGET})`,
    convert: positive,
    typeName: '_positive',
    defaultValue: DEFAULT_INDEX_BUDGET,
  },
  ...extra,
];

const sub = (
  name: string,
  actions: readonly ActionSpec[],
  more: Pick<ParserSpec, 'groups' | 'requiredGroups'> = { groups: [[1, 2]] },
): ParserSpec => ({
  prog: `${PROG} ${name}`,
  // `add_parser` takes no `description=` in the reference, so the sub-help has no paragraph
  // between its usage line and its first section. An empty string is that absence.
  description: '',
  actions,
  ...more,
});

/** `--type {…}`, `--outcome {…}`, `--status {…}`: a plain-string option with `choices=`. */
const choice = (
  flag: string,
  dest: string,
  choices: readonly string[],
  help: string,
  required = false,
): ActionSpec => ({
  optionStrings: [flag],
  dest,
  kind: 'store',
  help,
  choices,
  defaultValue: null,
  ...(required ? { required: true } : {}),
});

/** `sorted(VALID_TYPES)` — `VALID_TYPES` is already in that order. */
const TYPES: readonly string[] = VALID_TYPES;

/** `_parse_args`'s parser, as DATA — the one description of this command line. */
const PARSER: ParserSpec = {
  prog: PROG,
  description:
    'Operator lifecycle for a bantamkit memory store: inspect, list, lint, compact, ' +
    'archive, restore, candidates and merge. Not an agent surface.',
  actions: [
    {
      optionStrings: ['-h', '--help'],
      dest: 'help',
      kind: 'help',
      help: 'show this help message and exit',
      defaultValue: false,
    },
    {
      // `add_subparsers(dest="command", required=True)` — no `help=`, which is why the
      // `{status,…}` row prints bare above its five indented children.
      optionStrings: [],
      dest: 'command',
      kind: 'subparsers',
      help: '',
      defaultValue: null,
      subcommands: [
        { name: 'status', help: 'index size, budget, headroom, archive count', parser: sub('status', common()) },
        {
          name: 'list',
          help: 'one line per live fact, filterable',
          parser: sub('list', [
            ...common(),
            choice('--type', 'type', TYPES, 'keep one type'),
            choice('--outcome', 'outcome', VALID_OUTCOMES, 'keep one outcome'),
            choice('--status', 'status', VALID_STATUSES, 'keep one status (a fact with none is active)'),
          ]),
        },
        {
          name: 'lint',
          help: 'exit 1 if the store is malformed or over budget',
          parser: sub('lint', common()),
        },
        {
          name: 'compact',
          help: 'archive the stalest facts',
          parser: sub(
            'compact',
            common([
              {
                optionStrings: ['--reserve'],
                dest: 'reserve',
                metavar: 'BYTES',
                kind: 'store',
                // The default is `MemoryStore.compact`'s (job46): the sentence quotes it rather
                // than the pre-job46 "largest index line kept" it used to state (#134).
                help:
                  'headroom to leave below the budget (default: the budget minus its 90 percent ' +
                  'warning line, plus the largest index line kept; capped at half the budget)',
                convert: nonnegative,
                typeName: '_nonnegative',
                defaultValue: null,
              },
            ]),
          ),
        },
        {
          name: 'candidates',
          help: 'list facts that look finished; --apply archives them',
          parser: sub(
            'candidates',
            common([
              {
                optionStrings: ['--older-than'],
                dest: 'older_than',
                metavar: 'DAYS',
                kind: 'store',
                help: 'also list facts created more than DAYS days ago',
                convert: nonnegative,
                typeName: '_nonnegative',
                defaultValue: null,
              },
              {
                optionStrings: ['--apply'],
                dest: 'apply',
                kind: 'storeTrue',
                help: 'archive the listed facts (default: dry run)',
                defaultValue: false,
              },
            ]),
          ),
        },
        {
          name: 'merge',
          help: 'merge named facts into one new fact, archiving the originals',
          parser: sub(
            'merge',
            common([
              {
                optionStrings: ['--names'],
                dest: 'names',
                metavar: 'NAME',
                kind: 'store',
                nargs: '+',
                required: true,
                help: 'facts to consume (two or more)',
                defaultValue: null,
              },
              {
                optionStrings: ['--name'],
                dest: 'name',
                kind: 'store',
                required: true,
                help: 'name of the new fact',
                defaultValue: null,
              },
              choice('--type', 'type', TYPES, 'type of the new fact', true),
              {
                optionStrings: ['--description'],
                dest: 'description',
                kind: 'store',
                required: true,
                help: 'one-line description of the new fact',
                defaultValue: null,
              },
              {
                optionStrings: ['--body'],
                dest: 'body',
                kind: 'store',
                help: 'body text of the new fact',
                defaultValue: null,
              },
              {
                optionStrings: ['--body-file'],
                dest: 'body_file',
                kind: 'store',
                help: 'file holding the body text',
                defaultValue: null,
              },
              choice('--outcome', 'outcome', VALID_OUTCOMES, 'outcome of the new fact'),
              choice('--status', 'status', VALID_STATUSES, 'status of the new fact'),
              {
                optionStrings: ['--apply'],
                dest: 'apply',
                kind: 'storeTrue',
                help: 'write the new fact and archive the originals (default: dry run)',
                defaultValue: false,
              },
            ]),
            { groups: [[1, 2], [8, 9]], requiredGroups: [1] },
          ),
        },
        {
          name: 'archived',
          help: 'list what compaction has moved out',
          parser: sub('archived', common()),
        },
        {
          name: 'archive',
          help: 'move one named fact out',
          parser: sub('archive', [
            ...common(),
            {
              optionStrings: [],
              dest: 'name',
              kind: 'positional',
              help: 'name of the fact to archive',
              defaultValue: null,
            },
          ]),
        },
        {
          name: 'restore',
          help: 'move an archived fact back',
          parser: sub('restore', [
            ...common(),
            {
              optionStrings: [],
              dest: 'name',
              kind: 'positional',
              help: 'name of the archived fact',
              defaultValue: null,
            },
          ]),
        },
      ],
    },
  ],
  groups: [],
};

interface Args {
  command: string;
  store: string | null;
  start: string | null;
  budget: number;
  reserve: number | null;
  name: string;
  type: string | null;
  outcome: string | null;
  status: string | null;
  olderThan: number | null;
  apply: boolean;
  names: string[];
  description: string;
  body: string | null;
  bodyFile: string | null;
}

function parse(argv: readonly string[]): Args {
  const values = parseArgs(PARSER, argv);
  return {
    command: values['command'] as string,
    store: values['store'] as string | null,
    start: values['start'] as string | null,
    budget: values['budget'] as number,
    reserve: (values['reserve'] ?? null) as number | null,
    name: values['name'] as string,
    type: (values['type'] ?? null) as string | null,
    outcome: (values['outcome'] ?? null) as string | null,
    status: (values['status'] ?? null) as string | null,
    olderThan: (values['older_than'] ?? null) as number | null,
    apply: (values['apply'] ?? false) as boolean,
    names: (values['names'] ?? []) as string[],
    description: values['description'] as string,
    body: (values['body'] ?? null) as string | null,
    bodyFile: (values['body_file'] ?? null) as string | null,
  };
}

/**
 * The commands that only READ the store (`candidates` without `--apply`). J103-DX (the driver's
 * row 2): they open it without creating its directories, so a read never makes a directory and a
 * store that is not there reads as empty, as `facts()` defines it.
 */
const READS = new Set(['status', 'list', 'lint', 'archived']);
const isRead = (args: Args): boolean => READS.has(args.command) || (args.command === 'candidates' && !args.apply);

/** `_open`: the writable project store, and nothing else this CLI could reach. */
function open(args: Args): MemoryStore {
  const create = !isRead(args);
  if (args.store !== null) {
    return new MemoryStore(args.store, { indexBudget: args.budget, create });
  }
  return new MemoryStore(discoverProjectStore(args.start), { indexBudget: args.budget, create });
}

/**
 * `len(store.index_text().encode())` — the number the budget is compared against.
 *
 * It is the LF text's length, and the file is written with LF on every platform.
 */
const size = (store: MemoryStore): number => Buffer.byteLength(store.indexText(), 'utf8');

const out = (host: CommandHost, text: string): void => {
  // the tabs are the columns' own
  host.out(`${text.split('\t').map((cell) => oneLine(cell)).join('\t')}\n`);
};
const err = (host: CommandHost, text: string): void => {
  host.err(`${shownText(text)}\n`);
};

function cmdStatus(store: MemoryStore, args: Args, host: CommandHost): number {
  const bytes = size(store);
  out(host, `store: ${oneLine(store.root)}`);
  out(host, `facts: ${store.factCount()}`);
  out(host, `index: ${bytes} bytes`);
  out(host, `budget: ${store.indexBudget}`);
  out(host, `headroom: ${store.indexBudget - bytes}`);
  out(host, `archived: ${store.archived().length}`);
  return 0;
}

function cmdLint(store: MemoryStore, args: Args, host: CommandHost): number {
  try {
    store.lint();
  } catch (error) {
    if (error instanceof MemoryBudgetExceeded) {
      // Not the store's own message: that one names `compact()`, which is a call in a
      // language and the wrong remedy to hand someone holding a shell.
      const where = `--store ${oneLine(store.root)}`;
      err(host,
        `lint: FAIL — index is ${size(store)} bytes, budget is ${store.indexBudget}\n` +
          `  try: ${PROG} compact ${where} --budget ${store.indexBudget}`,
      );
      return 1;
    }
    if (error instanceof MemoryValidationError) {
      err(host, `lint: FAIL — ${error.message}`);
      return 1;
    }
    throw error;
  }
  out(host, `lint: ok — ${store.factCount()} facts, ${size(store)}/${store.indexBudget} bytes`);
  return 0;
}

function cmdCompact(store: MemoryStore, args: Args, host: CommandHost): number {
  const before = size(store);
  const result = store.compact(args.reserve);
  out(host, `compacted ${result.archived.length} fact(s)`);
  out(host,
    `index: ${before} -> ${result.indexAfter} bytes ` +
      `(budget ${result.budget}, target ${result.target}, ` +
      `reserve ${result.reserve}, headroom ${result.headroom})`,
  );
  if (result.archived.length === 0) {
    out(host, 'nothing to archive — the index is already at or below the target');
    return 0;
  }
  // `archive/` is on disk and nothing reads it back on its own, so the names have to land
  // here or the operator never learns what left.
  out(host, `archived -> ${oneLine(result.archiveDir)}`);
  for (const fact of result.archived) {
    out(host, `  ${pyText(fact.name)} (${pyText(fact.type)}, ${fact.indexBytes} bytes)`);
  }
  out(host, `restore one with: ${PROG} restore <name> --store ${oneLine(store.root)}`);
  return 0;
}

function cmdList(store: MemoryStore, args: Args, host: CommandHost): number {
  const facts = store.listFacts(args.type, args.outcome, args.status);
  out(host, `facts: ${facts.length} (${oneLine(pyJoin(store.root, 'facts'))})`);
  for (const fact of facts) {
    const outcome = pyTruthy(fact.outcome ?? null) ? pyText(fact.outcome) : '-';
    const status = pyTruthy(fact.status ?? null) ? pyText(fact.status) : 'active';
    out(host, `${pyText(fact.name)}\t${pyText(fact.type)}\t${outcome}\t${status}\t${pyText(fact.description)}`);
  }
  return 0;
}

function cmdCandidates(store: MemoryStore, args: Args, host: CommandHost): number {
  const found = store.candidatesDone(args.olderThan);
  out(host, `archive candidates: ${found.length} (${oneLine(pyJoin(store.root, 'facts'))})`);
  for (const [fact, reason] of found) out(host, `${pyText(fact.name)}\t${reason}\t${pyText(fact.description)}`);
  if (!args.apply) {
    out(host, `dry run; rerun with --apply to archive these ${found.length}`);
    return 0;
  }
  const names = found.map(([fact]) => pyText(fact.name));
  const { archiveFirst } = store.internals();
  let done = archiveFirst(names);
  for (const name of names.slice(done)) {
    try {
      store.archive(name);
    } catch (error) {
      if (error instanceof MemoryValidationError) {
        err(host, `candidates failed at '${name}': ${error.message}; ${done} already archived`);
        return 1;
      }
      throw error;
    }
    done += 1;
  }
  out(host, `archived ${done} — index now ${size(store)}/${store.indexBudget} bytes`);
  return 0;
}

function cmdMerge(store: MemoryStore, args: Args, host: CommandHost): number {
  const body = args.body !== null ? args.body : pyReadText(pyJoin(args.bodyFile!));
  const result = store.merge(
    args.names,
    args.name,
    args.type!,
    args.description,
    body,
    args.outcome,
    args.status,
    args.apply,
  );
  out(host, 'consumes:');
  for (const fact of result.consumed) {
    out(host, `  ${pyText(fact.name)}\t${pyText(fact.type)}\t${pyText(fact.description)}`);
  }
  out(host, 'produces:');
  host.out(result.producedText);
  out(host, 'links pointing at consumed facts:');
  for (const line of result.linkedFrom) out(host, `  ${line}`);
  if (!result.applied) {
    out(host, 'dry run; rerun with --apply to write');
    return 0;
  }
  out(host, `merged ${result.consumed.length} into '${args.name}' — index now ${size(store)}/${store.indexBudget} bytes`);
  return 0;
}

function cmdArchived(store: MemoryStore, args: Args, host: CommandHost): number {
  const names = store.archived();
  out(host, `archived facts: ${names.length} (${oneLine(pyJoin(store.root, 'archive'))})`);
  for (const name of names) out(host, `  ${name}`);
  return 0;
}

/**
 * job44 (y): an uncaught OS exception used to reach the operator here as a raw stack trace.
 * Measured 2026-09-05 on macOS, both entrances: `archive/` at 0o555 (the guards pass,
 * `pyMkdirParents` is a no-op on a directory that is already there, and the MOVE is refused)
 * and `index.md` as a directory (the move succeeds, `rebuildIndex` raises, the rollback
 * restores the store correctly, and the exception then escapes `main` the same way). Both
 * already exited 1 — Node's default for an uncaught exception — so only the TEXT differed:
 * a `node:fs` / `pyfs.js` stack ending in `PyOSError` here, a CPython traceback ending in
 * `PermissionError: [Errno 13]` on the reference. `PyOSError` does not extend `BantamError`,
 * so it reached neither this catch nor the top-level `BantamError` arm below — it fell all
 * the way to `throw error` and out of the process.
 *
 * THE SENTENCE DELIBERATELY DOES NOT INTERPOLATE THE UNDERLYING ERROR, the same reason
 * `cmdLint`'s budget sentence is not the store's own message: `PyOSError`'s text is a
 * translation of Node's `errno`/`code`, and `OSError`'s is CPython's `strerror` — the two
 * are never going to read the same, so printing either would just move the divergence from
 * a stack trace into a sentence. RECONCILED WITH U7's published wording (job44 handoff).
 *
 * "NOTHING UNDER `store.root` CHANGED" IS A CLAIM, NOT A FLOURISH, and it was FALSE on the
 * reference until U7's own reconciliation: `restore`'s final `_rebuild_index()` used to sit
 * OUTSIDE its only `try`, so the same `index.md`-is-a-directory fault this comment describes
 * left a restored fact stuck in `facts/`, gone from `archive/`, with no rollback at all.
 * MEASURED the same way on this side before printing this sentence, not reasoned from the
 * code shape: driving that exact fault against the pre-reconciliation `restore` here left
 * `facts/alpha.md` present and `archive/` empty afterwards — the same hole, open on both
 * runtimes. `restore`'s two-step tail is now ONE `try` (`checkIndexBudget` and the closing
 * `rebuildIndex` together) for exactly that reason, so this sentence is true when it prints.
 * `archive` never had the hole — its one write step was inside its only `try` from the start
 * — and is untouched by that fix.
 */
function osErrorSentence(command: 'archive' | 'restore', name: string, store: MemoryStore): string {
  return (
    `${command} failed: a filesystem error stopped the move of '${name}'; ` +
    `nothing under ${oneLine(store.root)} changed`
  );
}

function cmdArchive(store: MemoryStore, args: Args, host: CommandHost): number {
  try {
    store.archive(args.name);
  } catch (error) {
    if (error instanceof MemoryValidationError) {
      err(host, `archive failed: ${error.message}`);
      return 1;
    }
    if (error instanceof PyOSError) {
      err(host, osErrorSentence('archive', args.name, store));
      return 1;
    }
    throw error;
  }
  out(host, `archived '${args.name}' — index now ${size(store)}/${store.indexBudget} bytes`);
  return 0;
}

function cmdRestore(store: MemoryStore, args: Args, host: CommandHost): number {
  try {
    store.restore(args.name);
  } catch (error) {
    if (error instanceof MemoryBudgetExceeded) {
      err(host,
        `restore failed: '${args.name}' would put the index over the budget of ` +
          `${store.indexBudget} bytes. Nothing changed — raise --budget or compact first.`,
      );
      return 1;
    }
    if (error instanceof MemoryValidationError) {
      err(host, `restore failed: ${error.message}`);
      return 1;
    }
    if (error instanceof PyOSError) {
      err(host, osErrorSentence('restore', args.name, store));
      return 1;
    }
    throw error;
  }
  out(host, `restored '${args.name}' — index now ${size(store)}/${store.indexBudget} bytes`);
  const { alsoArchived } = store.internals();
  const others = alsoArchived(args.name);
  if (others.length > 0) out(host, `'${args.name}' is also the name in archive/: ${others.join(', ')}`);
  return 0;
}

const COMMANDS: Record<string, (store: MemoryStore, args: Args, host: CommandHost) => number> = {
  status: cmdStatus,
  list: cmdList,
  lint: cmdLint,
  compact: cmdCompact,
  candidates: cmdCandidates,
  merge: cmdMerge,
  archived: cmdArchived,
  archive: cmdArchive,
  restore: cmdRestore,
};

/** `-h` prints help and a bad line prints usage, each under the parser that met it. */
function parserExit(error: unknown, host: CommandHost): number {
  if (error instanceof HelpRequested) {
    // `-h` is an ACTION: argparse prints and exits 0 the moment it is taken. `error.spec` is
    // WHOSE help: `restore -h` prints the sub-parser's.
    host.out(formatHelp(error.spec ?? PARSER, host.columns() - 2));
    return host.stop(0);
  }
  if (error instanceof ArgvError) {
    // And whose USAGE: a bad `--budget` under `status` is `bantamkit-memory status: error: …`,
    // while an unrecognized argument handed back by a sub-parser is reported by the top one.
    const spec = error.spec ?? PARSER;
    host.err(`${formatUsageBlock(spec, host.columns() - 2)}${spec.prog}: error: ${error.message}\n`);
    return host.stop(2);
  }
  throw error;
}

/** Run one command line and return its exit code. */
export function runCommand(argv: readonly string[], host: CommandHost): number {
  let args: Args;
  try {
    args = parse(argv);
  } catch (error) {
    return parserExit(error, host);
  }
  if (args.store === '') {
    err(host, '--store requires a non-empty path');
    return host.stop(1);
  }
  try {
    return COMMANDS[args.command]!(open(args), args, host);
  } catch (error) {
    // What is ABOUT the operator's files (a store that cannot be read, listed or written, a
    // `--body-file` that cannot be read) is one sentence; anything else is a bug and escapes.
    if (error instanceof BantamError || error instanceof PyUnicodeDecodeError) {
      err(host, `${PROG}: ${error.message}`);
      return 1;
    }
    if (error instanceof PyOSError) {
      err(host, `${PROG}: ${pyOSErrorText(error)}`);
      return 1;
    }
    throw error;
  }
}
