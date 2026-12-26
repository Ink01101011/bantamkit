/**
 * The package entry: what a user of the library calls. What only stands in for a Python built-in
 * (`py*`, the YAML and JSON readers and writers, `difflib`) stays inside its module (ruling Q9).
 * `test/surface.test.mjs` holds the list of names.
 */
import { loadTool as loadToolView } from './assets.js';
import { Tool } from './client.js';
import { extractJson as extractTagged } from './contract.js';
import type { Fact as FactRecord } from './memory/factfile.js';
import type { SaveResult as SaveRecord } from './memory/store.js';
import { plainValue } from './pyjson.js';

// --- errors and contracts ---------------------------------------------------------------------
export { BantamError } from './errors.js';
export {
  ContractParseError,
  loadContract,
  parseContractDocument,
  parseErrorMessage,
  renderEvidence,
  REQUIRED_KEYS,
  schemaError,
  schemaRetryFeedback,
  validationErrorMessage,
} from './contract.js';
export type { EvidenceCall, EvidenceMessage } from './contract.js';

/**
 * The first JSON value in a model's reply, as plain data: what `JSON.parse` gives, except that an int
 * past 2**53 is an exact `bigint`, as `loadSchema` and `loadToolAsset` answer it.
 */
export function extractJson(text: string): unknown {
  return plainValue(extractTagged(text));
}

// --- the asset pack and the profiles ----------------------------------------------------------
export { AssetNotFound, assetsRoot, loadSchema, loadSkill, loadToolAsset } from './assets.js';

/** A tool asset as the library's `Tool`: what `ToolDef` and the client take. */
export function loadTool(name: string): Tool {
  const view = loadToolView(name);
  return new Tool(view.name, view.description, view.parameters);
}
export { loadProfile, profileDefault, profileDefaultFloat } from './profile.js';
export { truncate, truncateCounted } from './textutil.js';

// --- records that are classes -----------------------------------------------------------------
// The library answers plain objects, so `instanceof` asks for the record's fields, not for the
// prototype. That keeps the store, and the Python compiled from it, as they were.

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** One stored fact. */
export interface Fact extends FactRecord {}
export class Fact {
  constructor(fields: FactRecord) {
    Object.assign(this, fields);
  }

  static [Symbol.hasInstance](value: unknown): boolean {
    if (Function.prototype[Symbol.hasInstance].call(this, value)) return true;
    return (
      this === Fact &&
      isRecord(value) &&
      ['name', 'description', 'type', 'last_recalled'].every((key) => Object.hasOwn(value, key)) &&
      typeof value['body'] === 'string' &&
      Array.isArray(value['links'])
    );
  }
}

/** What `MemoryStore.save` answers. */
export interface SaveResult extends SaveRecord {}
export class SaveResult {
  constructor(fields: Omit<SaveRecord, 'similar'> & { similar?: SaveRecord['similar'] }) {
    Object.assign(this, { similar: null }, fields);
  }

  static [Symbol.hasInstance](value: unknown): boolean {
    if (Function.prototype[Symbol.hasInstance].call(this, value)) return true;
    return (
      this === SaveResult &&
      isRecord(value) &&
      (value['status'] === 'saved' || value['status'] === 'duplicate') &&
      typeof value['name'] === 'string' &&
      Object.hasOwn(value, 'similar')
    );
  }
}

// --- memory: fact files, stores, layers -------------------------------------------------------
export {
  decodeFactBytes,
  FactParseError,
  formatFact,
  parseFactText,
  parseFrontmatter,
  todayLocal,
} from './memory/factfile.js';
export type { FactMeta, FactValue, ParsedFact } from './memory/factfile.js';
export {
  countFacts,
  discoverProjectStore,
  loadGrants,
  MEMORY_DIR_ENV,
  PROJECT_STORE,
  resolveProjectStore,
} from './memory/layers.js';
export type { StoreBinding } from './memory/layers.js';
export { Memory, normalizeName } from './memory/component.js';
export type {
  AgentHost,
  CompactOutcome,
  DreamOutcome,
  MemoryFactories,
  MemoryOptions,
  RecallOutcome,
  SaveOutcome,
  ToolHandlers,
} from './memory/component.js';
export {
  absolutise,
  blockKey,
  claimSlot,
  collapse,
  dream,
  mergeBodies,
  mergeDescriptions,
  mergeLinks,
  PROFILE_LAYER,
  PROJECT_LAYER,
  splitBlocks,
  SUPERSEDED_HEADING,
} from './memory/dream.js';
export type { DateHit, DreamMerge, DreamResult, SimilarPair, Superseded } from './memory/dream.js';
export {
  BANTAMKIT_GITIGNORE_TEXT,
  DEFAULT_INDEX_BUDGET,
  DUPLICATE_JACCARD,
  ensureBantamkitGitignore,
  MemoryBudgetExceeded,
  MemoryStore,
  MemoryValidationError,
  RECALL_MIN_SCORE_RATIO,
  tokens,
  VALID_TYPES,
} from './memory/store.js';
export type {
  ArchivedFact,
  CompactResult,
  MemoryStoreOptions,
  MergeResult,
  SkippedFact,
  StoreInternals,
} from './memory/store.js';

// --- memory: two stores compared --------------------------------------------------------------
export {
  BodyDiff,
  bantamkitStoreRoot,
  compareStores,
  DivergenceReport,
  nativeStoreRoot,
  parseFact,
  readStore,
  StoredFact,
  UnparseableFact,
} from './memory/divergence.js';

// --- the event log ----------------------------------------------------------------------------
export {
  CAP_BYTES,
  DEFAULT_RELATIVE_PATH,
  defaultPath,
  encodeRecord,
  EVENT_LOG_ENV,
  EventLog,
  formatTimestamp,
  resolvePath,
  SCHEMA_VERSION,
} from './eventlog.js';
export type { DetailValue } from './eventlog.js';

// --- the model client -------------------------------------------------------------------------
export { Tool };
export { APIError, Message, OpenAICompatible, Response, ToolCall, TransportError, Usage } from './client.js';
export type { ChatOptions, ClientOptions, ModelClient } from './client.js';

// --- the agent loop and what it composes ------------------------------------------------------
export {
  Agent,
  AgentResult,
  coerceArguments,
  declaredArguments,
  jsonTypeOf,
  MaxTurnsExceeded,
  mistypedArguments,
  responseFormatFor,
  selectDeclaredArguments,
  ToolDef,
} from './agent.js';
export type { AgentOptions } from './agent.js';
export type { Governor } from './agentseams.js';
export { memoryHandlers } from './agentseams.js';
export type { BatchScope } from './agentseams.js';
export { TokenBudget } from './budget.js';
export { FileAccessGraph, FileRead, ReadAccounting } from './filegraph.js';
export { LoopGuard } from './loopguard.js';
export { JsonAnswerGate, structured, StructuredOutputError } from './structured.js';
export { CritiqueExhausted, CritiqueGate, GroundedCritiqueGate, loadRubric, Rubric } from './critique.js';
export type { CritiqueOptions, GroundedCritiqueOptions } from './critique.js';
export { documentNoRows, manifestEntries, packageEntries, renderManifest } from './docmanifest.js';
export type { ManifestDocument, ManifestOmission, ManifestPart } from './docmanifest.js';

// --- the eval suite ---------------------------------------------------------------------------
export { CONFIGS, effectiveConfig } from './evalconfigs.js';
export { containsTerm, EvalConfigError, loadTasks, scoreOutput } from './evaltasks.js';
export {
  buildDocument,
  documentDir,
  DocumentFixture,
  DocumentSetupError,
  materialiseDocuments,
  validateDocumentEntry,
} from './evaldocs.js';
export {
  checkExpectedAgainstCorpus,
  checkQuestionAgainstPrompt,
  RowIdentity,
  UnaskedAnswerError,
  UncheckedAnswerError,
} from './evalanswers.js';
export { classifyOutcome, OUTCOMES, runSuite, runTask, SchemaGate, TaskResult, TrackingClient } from './evalloop.js';
export type { RunOptions, SuiteOptions } from './evalloop.js';
export { formatReport } from './evalreport.js';
export { evalMain } from './evalcommandseams.js';

// --- the critic replay ------------------------------------------------------------------------
export {
  applyPoint,
  cellGuardViolations,
  defaultManifestPath,
  guardUnion,
  loadManifest,
  materializeManifest,
  movedWords,
  PerturbationError,
  pointAdmissibilityViolations,
  substitutionPairMovedWords,
  unifiedDiff,
  wholeTextMovedWords,
} from './criticpoints.js';
export type { Manifest, Point } from './criticpoints.js';
export { parseRubricArg, rubricArgShapeProblem, rubricLabelCollisionProblem, RubricVariant } from './criticvariants.js';
export { GuardedFamily, guardedFamily, GuardedReplay, guardTable, run as runCriticReplay } from './criticrun.js';
export type { FamilyOptions, ReplayOptions } from './criticrun.js';
export { Case, loadCases, payloadShasRecorded, renderPrompt, replayScores, replayVerdicts, Verdict } from './criticverdict.js';
export {
  BAR,
  GUARD_DECISION_RULE,
  PAYLOAD_SHA_NOTE,
  PAYLOAD_SHA_RECIPES,
  READING_RULES,
  ReplayRow,
  RunResult,
  summarize,
} from './criticstats.js';
export type { CellKey, GuardTable } from './criticstats.js';
export {
  ARTIFACT_WRITE_EXIT,
  EXIT_CONTRACT,
  exitStatus,
  formatTable,
  GUARD_VIOLATION_EXIT,
  REFUSAL_EXIT,
  RENDER_FAILURE_EXIT,
  USAGE_EXIT,
} from './critictable.js';
export { criticMain } from './criticcommandseams.js';
