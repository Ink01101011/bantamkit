/**
 * The report of an eval suite (#316 J105-PT62, from `evalrun.py`): scores and tokens by config, by
 * family, the failure outcomes, the rescue matrix and the explicit failures. Written once here and
 * compiled to Python by crabpot; the text is what past reports are compared with.
 */
import { pyAdd, pyBool, pyStr, pyStrJoin } from './contractseams.js';
import { CONFIG_CHOICES } from './evalconfigs.js';
import type { TaskResult } from './evalloop.js';
import { pySorted } from './evalloopseams.js';
import { pyRoundFloat } from './pysem.js';

function passes(rows: readonly TaskResult[]): number {
  let count = 0;
  for (const row of rows) if (pyBool(row.passed)) count += 1;
  return count;
}

function tokensOf(rows: readonly TaskResult[]): number {
  let total: unknown = 0;
  for (const row of rows) total = pyAdd(total, row.tokens);
  return total as number;
}

function scoreCell(rows: readonly TaskResult[]): string {
  return `${passes(rows)}/${rows.length}`;
}

/** `f"{value:.2f}"`: half to even on the exact binary value, which `toFixed` alone is not. */
function twoDecimals(value: number): string {
  return pyRoundFloat(value, 2).toFixed(2);
}

function headline(byConfig: ReadonlyMap<string, TaskResult[]>): string[] {
  const lines = ['| config | score | tokens | score/1k tok |', '|---|---|---|---|'];
  for (const [config, rows] of byConfig) {
    const tokens = tokensOf(rows);
    const per1k = tokens === 0 ? 0 : passes(rows) / (tokens / 1000);
    lines.push(`| ${config} | ${scoreCell(rows)} | ${pyStr(tokens)} | ${twoDecimals(per1k)} |`);
  }
  return lines;
}

function familyTable(byConfig: ReadonlyMap<string, TaskResult[]>, families: unknown[]): string[] {
  const lines = [
    '',
    'Per family (score · tokens):',
    `| config | ${pyStrJoin(' | ', families)} |`,
    `${'|---'.repeat(families.length + 1)}|`,
  ];
  for (const [config, rows] of byConfig) {
    const cells = families.map((family) => {
      const held = rows.filter((row) => row.family === family);
      return `${scoreCell(held)} · ${pyStr(tokensOf(held))} tok`;
    });
    lines.push(`| ${config} | ${cells.join(' | ')} |`);
  }
  return lines;
}

function failureOutcomes(byConfig: ReadonlyMap<string, TaskResult[]>): string[] {
  const lines: string[] = [];
  for (const [config, rows] of byConfig) {
    const counts = new Map<string, number>();
    for (const row of rows) {
      if (!pyBool(row.passed)) counts.set(row.outcome, (counts.get(row.outcome) ?? 0) + 1);
    }
    if (counts.size === 0) continue;
    const outcomes = pySorted([...counts.keys()]) as string[];
    lines.push(`- ${config}: ${outcomes.map((outcome) => `${outcome} ×${counts.get(outcome)!}`).join(', ')}`);
  }
  return lines.length > 0 ? ['', 'Failure outcomes:', ...lines] : lines;
}

/** One task's runs under each config, in the order of the columns. */
interface MatrixRow {
  task: string;
  passed: number[];
  runs: number[];
}

/**
 * Pass-fraction grid over the tasks some run failed.
 *
 * "Discriminating" is fully passed under at least one config AND fully failed under at least one: the
 * tasks that actually separate configs. The count is the suite-quality headline.
 */
function rescueMatrix(results: readonly TaskResult[], configs: readonly string[]): string[] {
  const grid = new Map<string, MatrixRow>();
  for (const result of results) {
    let row = grid.get(result.task);
    if (row === undefined) {
      row = { task: result.task, passed: configs.map(() => 0), runs: configs.map(() => 0) };
      grid.set(result.task, row);
    }
    const at = configs.indexOf(result.config);
    row.runs[at]! += 1;
    if (pyBool(result.passed)) row.passed[at]! += 1;
  }
  const failed = [...grid.values()].filter((row) => row.runs.some((runs, at) => row.passed[at]! < runs));
  if (failed.length === 0) return ['', `Discriminating tasks: 0/${grid.size}`];
  let discriminating = 0;
  for (const row of failed) {
    const rescued = row.runs.some((runs, at) => runs > 0 && row.passed[at]! === runs);
    if (rescued && row.runs.some((runs, at) => runs > 0 && row.passed[at]! === 0)) discriminating += 1;
  }
  const lines = [
    '',
    `Discriminating tasks: ${discriminating}/${grid.size}`,
    `| task | ${configs.join(' | ')} |`,
    `${'|---'.repeat(configs.length + 1)}|`,
  ];
  for (const row of failed) {
    lines.push(`| ${pyStr(row.task)} | ${row.runs.map((runs, at) => `${row.passed[at]!}/${runs}`).join(' | ')} |`);
  }
  return lines;
}

/** The whole report of a suite's rows, as the command prints it. */
export function formatReport(results: readonly TaskResult[]): string {
  const seen = new Set(results.map((result) => result.config));
  const configs = CONFIG_CHOICES.filter((config) => seen.has(config));
  // A row under a name nobody knows is never dropped in silence.
  configs.push(...(pySorted([...seen].filter((config) => !CONFIG_CHOICES.includes(config))) as string[]));
  const byConfig = new Map<string, TaskResult[]>();
  for (const config of configs) byConfig.set(config, results.filter((result) => result.config === config));

  const lines = headline(byConfig);
  const families = pySorted([...new Set(results.map((result) => result.family))]);
  if (families.length > 1) lines.push(...familyTable(byConfig, families));
  lines.push(...failureOutcomes(byConfig));
  if (configs.length > 1) lines.push(...rescueMatrix(results, configs));
  const errors = results.filter((result) => pyBool(result.error));
  if (errors.length > 0) lines.push('', 'Explicit failures:');
  for (const result of errors) lines.push(`- ${result.config}/${pyStr(result.task)}: ${pyStr(result.error)}`);
  return lines.join('\n');
}
