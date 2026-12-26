/**
 * The package entry's surface: every runtime name and every type-only name is listed here, so a name
 * that comes or goes is red. Also what the entry loads, what `Fact` and `SaveResult` answer to
 * `instanceof`, and a strict consumer of the public types.
 */
import './_sandbox.mjs';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import ts from 'typescript';

import { extractJson as extractTagged } from '../dist/contract.js';
import * as bk from '../dist/index.js';

const root = dirname(dirname(fileURLToPath(import.meta.url)));

const words = (text) => text.trim().split(/\s+/).sort();

const RUNTIME = words(`
  APIError Agent AgentResult AssetNotFound BANTAMKIT_GITIGNORE_TEXT BAR BantamError BodyDiff CAP_BYTES
  CONFIGS Case ContractParseError CritiqueExhausted CritiqueGate DEFAULT_INDEX_BUDGET
  DEFAULT_RELATIVE_PATH DUPLICATE_JACCARD DivergenceReport DocumentFixture DocumentSetupError
  EVENT_LOG_ENV EvalConfigError EventLog Fact FactParseError FileAccessGraph FileRead GUARD_DECISION_RULE
  GroundedCritiqueGate GuardedFamily GuardedReplay JsonAnswerGate LoopGuard MEMORY_DIR_ENV
  MaxTurnsExceeded Memory MemoryBudgetExceeded MemoryStore MemoryValidationError Message OUTCOMES
  OpenAICompatible PAYLOAD_SHA_NOTE PAYLOAD_SHA_RECIPES PROFILE_LAYER PROJECT_LAYER PROJECT_STORE
  PerturbationError READING_RULES RECALL_MIN_SCORE_RATIO REQUIRED_KEYS ReadAccounting ReplayRow Response
  RowIdentity Rubric RubricVariant RunResult SCHEMA_VERSION SUPERSEDED_HEADING SaveResult SchemaGate
  StoredFact StructuredOutputError TaskResult TokenBudget Tool ToolCall ToolDef TrackingClient
  TransportError UnaskedAnswerError UncheckedAnswerError UnparseableFact Usage VALID_TYPES Verdict
  ARTIFACT_WRITE_EXIT EXIT_CONTRACT GUARD_VIOLATION_EXIT REFUSAL_EXIT RENDER_FAILURE_EXIT USAGE_EXIT
  criticMain exitStatus formatTable
  absolutise applyPoint assetsRoot bantamkitStoreRoot blockKey buildDocument cellGuardViolations
  checkExpectedAgainstCorpus checkQuestionAgainstPrompt claimSlot classifyOutcome coerceArguments collapse
  compareStores containsTerm countFacts declaredArguments decodeFactBytes defaultManifestPath defaultPath
  discoverProjectStore documentDir documentNoRows dream effectiveConfig encodeRecord
  ensureBantamkitGitignore evalMain extractJson formatFact formatReport formatTimestamp guardTable
  guardUnion guardedFamily jsonTypeOf loadCases loadContract loadGrants loadManifest loadProfile
  loadRubric loadSchema loadSkill loadTasks loadTool loadToolAsset manifestEntries materialiseDocuments
  materializeManifest memoryHandlers mergeBodies mergeDescriptions mergeLinks mistypedArguments movedWords
  nativeStoreRoot normalizeName packageEntries parseContractDocument parseErrorMessage parseFact
  parseFactText parseFrontmatter parseRubricArg payloadShasRecorded pointAdmissibilityViolations
  profileDefault profileDefaultFloat readStore renderEvidence renderManifest renderPrompt replayScores
  replayVerdicts resolvePath resolveProjectStore responseFormatFor rubricArgShapeProblem
  rubricLabelCollisionProblem runCriticReplay runSuite runTask schemaError schemaRetryFeedback scoreOutput
  selectDeclaredArguments splitBlocks structured substitutionPairMovedWords summarize todayLocal tokens
  truncate truncateCounted unifiedDiff validateDocumentEntry validationErrorMessage wholeTextMovedWords
`);

const TYPE_ONLY = words(`
  AgentHost AgentOptions ArchivedFact BatchScope CellKey ChatOptions ClientOptions CompactOutcome
  CompactResult CritiqueOptions DateHit DetailValue DreamMerge DreamOutcome DreamResult EvidenceCall
  EvidenceMessage FactMeta FactValue FamilyOptions Governor GroundedCritiqueOptions GuardTable Manifest
  ManifestDocument ManifestOmission ManifestPart MemoryFactories MemoryOptions MemoryStoreOptions
  MergeResult ModelClient ParsedFact Point RecallOutcome ReplayOptions RunOptions SaveOutcome
  SimilarPair SkippedFact StoreBinding StoreInternals SuiteOptions Superseded ToolHandlers
`);

test('the runtime names of the entry', () => {
  assert.deepEqual(Object.keys(bk).sort(), RUNTIME);
});

test('the type-only names of the entry', () => {
  const file = join(root, 'src', 'index.ts');
  const program = ts.createProgram([file], {
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    target: ts.ScriptTarget.ES2022,
    noEmit: true,
  });
  const checker = program.getTypeChecker();
  const entry = checker.getSymbolAtLocation(program.getSourceFile(file));
  const names = checker.getExportsOfModule(entry).map((symbol) => symbol.name);
  assert.deepEqual(names.filter((name) => !(name in bk)).sort(), TYPE_ONLY);
});

test('importing the entry loads no PDF reader and no decoder', () => {
  const hook = 'export async function load(u, c, next) { process.stdout.write(u + "\\n"); return next(u, c); }';
  const script = `
    import { register } from 'node:module';
    register('data:text/javascript,' + encodeURIComponent(${JSON.stringify(hook)}));
    await import(${JSON.stringify(pathToFileURL(join(root, 'dist', 'index.js')).href)});
  `;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const loaded = r.stdout.split('\n').map((url) => url.split('/').pop());
  assert.ok(loaded.includes('index.js'), 'the hook saw the entry');
  const heavy = /^(pdfdoc|pdffilters|pdffonts|pdflex|pdfread|pdfrun|cjkseams|statefulcharsets|lzma|bz2)\.js$/;
  assert.deepEqual(loaded.filter((name) => heavy.test(name)), []);
});

test('Fact and SaveResult are classes, and what the store answers is an instance', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bk-surface-'));
  try {
    const store = new bk.MemoryStore(dir);
    const saved = store.save('user', 'alpha', 'the first letter of an alphabet', 'body');
    const again = store.save('user', 'alpha-two', 'the first letter of an alphabet', 'body');
    assert.equal(again.status, 'duplicate');
    for (const result of [saved, again]) assert.ok(result instanceof bk.SaveResult);
    const held = store.lookup('alpha');
    assert.ok(held instanceof bk.Fact);
    assert.ok(store.listFacts().every((fact) => fact instanceof bk.Fact));
    assert.ok(!(held instanceof bk.SaveResult) && !(saved instanceof bk.Fact));

    const made = new bk.Fact({ ...held });
    assert.ok(made instanceof bk.Fact);
    assert.equal(made.constructor, bk.Fact);
    assert.equal(bk.formatFact(made), bk.formatFact(held));
    const answer = new bk.SaveResult({ status: 'saved', name: 'alpha' });
    assert.ok(answer instanceof bk.SaveResult);
    assert.equal(answer.similar, null);

    class Narrower extends bk.Fact {}
    assert.ok(new Narrower({ ...held }) instanceof Narrower);
    assert.ok(!(held instanceof Narrower), 'a subclass asks for its prototype');

    const notFacts = [null, 'alpha', [], {}, bk.parseFactText(bk.formatFact(held))];
    for (const value of notFacts) assert.ok(!(value instanceof bk.Fact) && !(value instanceof bk.SaveResult));
    assert.ok(!({ status: 'saved', reply: 'x' } instanceof bk.SaveResult), 'a SaveOutcome is not one');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('extractJson answers plain data', () => {
  const reply = 'Here:\n```json\n{"a": {"b": [1.0, 2.5, null, true, "s"]}, "n": 9007199254740993, "m": -5}\n```';
  assert.deepStrictEqual(bk.extractJson(reply), {
    a: { b: [1, 2.5, null, true, 's'] },
    n: 9007199254740993n,
    m: -5,
  });
  const refusal = (call) => {
    try {
      call();
    } catch (error) {
      return [error.name, error.message];
    }
    return assert.fail('not refused');
  };
  for (const text of ['no value here', '{"a": }', '['.repeat(100_000)]) {
    assert.deepEqual(refusal(() => bk.extractJson(text)), refusal(() => extractTagged(text)));
  }
  assert.deepEqual(refusal(() => bk.extractJson('none')), ['ValueError', 'no JSON object found in output']);
});

test('loadTool answers a Tool', () => {
  const tool = bk.loadTool('memory_recall');
  assert.ok(tool instanceof bk.Tool);
  const { name, description, parameters } = tool;
  assert.deepEqual(tool.to_wire(), { type: 'function', function: { name, description, parameters } });
  assert.equal(new bk.ToolDef(tool, null).tool, tool);
});

const CONSUMER = `
import {
  Agent, AgentResult, Fact, Memory, MemoryStore, OpenAICompatible, SaveResult, Tool, ToolDef, loadTool, runSuite,
  structured,
} from 'bantamkit-mcp';
import type {
  AgentOptions, ArchivedFact, ChatOptions, FactValue, ModelClient, RunOptions, SuiteOptions,
} from 'bantamkit-mcp';

export const client: ModelClient = new OpenAICompatible('http://localhost', 'm', { seed: 1 });
export const asset: Tool = loadTool('file_graph');
export const tool: ToolDef = new ToolDef(loadTool('file_graph'), () => 'x');
export const asked = client.chat([], { tools: [loadTool('file_graph')] });
export function facts(store: MemoryStore, value: unknown): Fact[] {
  const result: SaveResult = store.save('user', 'a', 'b', 'c');
  const name: string = result.name;
  if (value instanceof Fact) return [value, new Fact({ ...value, name })];
  const found: Fact | null = store.lookup(name);
  return found === null ? store.listFacts() : [found];
}
export type Records = [AgentOptions, ArchivedFact, ChatOptions, FactValue, RunOptions, SuiteOptions, AgentResult];
export const used = [Agent, Memory, runSuite, structured];
`;

test('a strict consumer type-checks against the public types', () => {
  const consumer = realpathSync.native(mkdtempSync(join(tmpdir(), 'bk-surface-consumer-')));
  try {
    const modules = join(consumer, 'node_modules');
    const pkg = join(modules, 'bantamkit-mcp');
    mkdirSync(pkg, { recursive: true });
    cpSync(join(root, 'dist'), join(pkg, 'dist'), { recursive: true });
    cpSync(join(root, 'package.json'), join(pkg, 'package.json'));
    for (const name of readdirSync(join(root, 'node_modules'))) {
      if (name === '@types' || name === 'typescript' || name.startsWith('.')) continue;
      symlinkSync(join(root, 'node_modules', name), join(modules, name), 'junction');
    }
    writeFileSync(join(consumer, 'package.json'), '{"type": "module"}');
    writeFileSync(join(consumer, 'use.ts'), CONSUMER);
    const compilerOptions = {
      strict: true,
      noEmit: true,
      module: 'nodenext',
      moduleResolution: 'nodenext',
      types: [],
      lib: ['es2022'],
      skipLibCheck: false,
      preserveSymlinks: true,
    };
    writeFileSync(join(consumer, 'tsconfig.json'), JSON.stringify({ compilerOptions, files: ['use.ts'] }));
    const tsc = join(root, 'node_modules', 'typescript', 'bin', 'tsc');
    const r = spawnSync(process.execPath, [tsc, '-p', consumer], { encoding: 'utf8' });
    assert.equal(`${r.stdout}${r.stderr}`, '', 'tsc printed diagnostics');
    assert.equal(r.status, 0);
  } finally {
    rmSync(consumer, { recursive: true, force: true });
  }
});
