/**
 * The modules a hook seldom needs, loaded by the first call that does: loading is most of the time of a
 * hook, and one runs on every prompt and tool call. Each function here is the one of its name in the module
 * it comes from. NOT COMPILED: the Python halves are in `tools/crabpot-bantamkit/adapters.py`.
 */
import { createRequire } from 'node:module';

import type { DreamResult } from './memory/dream.js';
import type { ConfigDocument } from './memory/grantconfig.js';
import type { MemoryStore } from './memory/store.js';
import type { SkillDoc, SkillsState } from './skillfile.js';
import type { GraphData, GraphLayer } from './touch/graph.js';
import type { fileLinks as FileLinks } from './touch/recallfile.js';
import type { Repo } from './touch/repo.js';
import type { UpdatePlatform, UpdateSignal } from './updatesignal.js';

interface Modules {
  './memory/dream.js': typeof import('./memory/dream.js');
  './memory/grantconfig.js': typeof import('./memory/grantconfig.js');
  './npminstall.js': typeof import('./npminstall.js');
  './skillfile.js': typeof import('./skillfile.js');
  './storage/retention.js': typeof import('./storage/retention.js');
  './touch/graph.js': typeof import('./touch/graph.js');
  './touch/recallfile.js': typeof import('./touch/recallfile.js');
  './updatesignal.js': typeof import('./updatesignal.js');
}

const LATE = [
  './memory/dream.js', './memory/grantconfig.js', './npminstall.js', './skillfile.js', './storage/retention.js',
  './touch/graph.js', './touch/recallfile.js', './updatesignal.js',
] as const;
const load = createRequire(import.meta.url);
const loaded: Record<string, unknown> = {};

/**
 * Load them all now. For a server: an update may replace the files under it while it is open, and a module
 * loaded after that would be one of the new version among those of the old.
 */
export async function loadLate(): Promise<void> {
  await Promise.all(LATE.map(async (id) => (loaded[id] ??= await import(id))));
}
// `require` of an ES module is Node 20.19 / 22.12; an older Node loads them all here.
if (!(process.features as { require_module?: boolean }).require_module) await loadLate();
const lazy = <K extends (typeof LATE)[number]>(id: K): Modules[K] => (loaded[id] ??= load(id)) as Modules[K];

export const dream = (project: MemoryStore, profile: MemoryStore, dryRun: boolean): DreamResult =>
  lazy('./memory/dream.js').dream(project, profile, dryRun);
export const dreamReply = (status: string, result: DreamResult): string => lazy('./memory/dream.js').dreamReply(status, result);

export const parseSkill = (text: string): SkillDoc => lazy('./skillfile.js').parseSkill(text);
export const readState = (home: string): SkillsState => lazy('./skillfile.js').readState(home);
export const validate = (doc: SkillDoc, dirname: string): string[] => lazy('./skillfile.js').validate(doc, dirname);
/** Whether `e` is a refusal of one of these three. */
export const isSkillFileError = (e: unknown): e is Error => e instanceof lazy('./skillfile.js').SkillFileError;

export const maybeSpawn = (home: string, cwd: string): string => lazy('./storage/retention.js').maybeSpawn(home, cwd);

export const olderHooks = (home: string): string | null => lazy('./updatesignal.js').olderHooks(home);
export const updateSignal = (platform: UpdatePlatform, home: string, warn: (text: string) => void): UpdateSignal =>
  lazy('./updatesignal.js').updateSignal(platform, home, warn);

export const firstTokenTab = (text: string): [number, number] | null => lazy('./memory/grantconfig.js').firstTokenTab(text);
export const parseConfigDocument = (text: string): ConfigDocument => lazy('./memory/grantconfig.js').parseConfigDocument(text);

export const fileLinks = (file: string, layers: readonly GraphLayer[]): ReturnType<typeof FileLinks> =>
  lazy('./touch/recallfile.js').fileLinks(file, layers);
/** `new TouchGraph(home, repo).load(layers)`. */
export const loadGraph = (home: string, repo: Repo, layers: readonly GraphLayer[]): GraphData | null =>
  new (lazy('./touch/graph.js').TouchGraph)(home, repo).load(layers);

/** Where the kept install is. */
export const npmInstall = (): Modules['./npminstall.js'] => lazy('./npminstall.js');
