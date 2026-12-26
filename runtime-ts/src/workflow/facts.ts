/**
 * The facts of the machine that one call of ex-workflow's `drive` needs (J105-BA3; spec section 4).
 * Only what the job's config uses is measured. What cannot be measured is left out, and ex-workflow
 * then holds the units that need it and says so.
 */
import type { DriveFacts } from 'ex-workflow/drive';

import { freeDisk, freeMemory, idleCpu, treeOf } from './host.js';

/** What `measure` asks; `host.ts` answers, a test may put in its own. */
export interface FactsHost {
  freeDisk(folder: string): number | null;
  freeMemory(): number | null;
  idleCpu(): number | null;
  treeOf(folder: string): { tree: string; clean: boolean } | null;
}

const MACHINE: FactsHost = { freeDisk, freeMemory, idleCpu, treeOf };

/** The limits of the job's config that need a fact. */
export interface FactsConfig {
  claims?: { minFreeMemoryBytes?: number; minIdleCpuPercent?: number };
  workspace?: { minFreeDiskBytes?: number };
}

export interface FactsCall {
  /** ISO 8601. */
  now: string;
  /** The call may start units (`next`) or says which ones could (`plan`). */
  starts: boolean;
  /** The repository of the job. */
  repo: string;
  workspaceRoot?: string;
  /** Set for `check`, `complete` with done, and `close`: the folder whose tree it is about. */
  treeFolder?: string;
}

export interface Measured {
  facts: DriveFacts;
  /** One sentence for each fact that is needed and missing. */
  missing: string[];
}

/** The folder whose tree a unit hands over: its worktree, else the repository. */
export function treeFolderOf(workspace: { path: string; kind: string }[] | undefined, repo: string): string {
  for (const entry of workspace ?? []) {
    if (entry.kind === 'worktree') return entry.path;
  }
  return repo;
}

/** Slow (git, `vm_stat`): call it before the lock is taken. */
export function measure(config: FactsConfig, call: FactsCall, host: FactsHost = MACHINE): Measured {
  const facts: DriveFacts = { now: call.now };
  const missing: string[] = [];
  if (call.starts) {
    if (config.workspace?.minFreeDiskBytes !== undefined) {
      const free = host.freeDisk(call.workspaceRoot ?? call.repo);
      if (free === null) missing.push('the free disk space cannot be measured');
      else facts.freeDiskBytes = free;
    }
    if (config.claims?.minFreeMemoryBytes !== undefined) {
      const free = host.freeMemory();
      if (free === null) missing.push('the free memory cannot be measured');
      else facts.freeMemoryBytes = free;
    }
    if (config.claims?.minIdleCpuPercent !== undefined) {
      const idle = host.idleCpu();
      if (idle === null) missing.push('the idle CPU cannot be measured on this system');
      else facts.idleCpuPercent = idle;
    }
  }
  if (call.treeFolder !== undefined) {
    const found = host.treeOf(call.treeFolder);
    if (found === null) {
      missing.push(`git cannot tell the tree of ${call.treeFolder}`);
    } else if (!found.clean) {
      missing.push(`check needs a commit: ${call.treeFolder} has uncommitted changes; commit, then call again`);
    } else {
      facts.tree = found.tree;
    }
  }
  return { facts, missing };
}
