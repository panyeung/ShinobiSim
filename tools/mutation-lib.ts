/**
 * Pure core for the curated mutation-testing runner (M5.5 layer 3).
 * No filesystem, process or child-process access here: `mutation-run.mts`
 * injects those through `MutationIo`.
 */

export const MUTATION_REPORT_SCHEMA = 'mutation-report/1' as const;
export const DEFAULT_MIN_KILLED_RATE = 0.8;
export const DEFAULT_MUTATION_TIMEOUT_MS = 240_000;

export interface Mutant {
  readonly id: string;
  readonly file: string;
  readonly find: string;
  readonly replace: string;
  readonly tests: readonly string[];
  readonly note: string;
}

export type MutantStatus = 'killed' | 'survived' | 'error';

export type ApplyResult =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly reason: 'NOT_FOUND' | 'AMBIGUOUS' | 'NOOP' };

export interface ClassifyInput {
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly spawnError: boolean;
}

export interface Classification {
  readonly status: MutantStatus;
  readonly reason: string | null;
}

export interface ExecOutcome {
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly spawnError: boolean;
  readonly failedTests: readonly string[];
}

export interface MutationIo {
  readFile(file: string): string;
  writeFile(file: string, text: string): void;
  exec(tests: readonly string[], timeoutMs: number): ExecOutcome;
}

export interface MutantResult {
  readonly id: string;
  readonly file: string;
  readonly line: number;
  readonly find: string;
  readonly replace: string;
  readonly tests: readonly string[];
  readonly status: MutantStatus;
  readonly reason: string | null;
  readonly durationMs: number;
  readonly failedTests: readonly string[];
}

export interface MutationCounts {
  readonly total: number;
  readonly killed: number;
  readonly survived: number;
  readonly error: number;
}

export interface MutationSummary {
  readonly counts: MutationCounts;
  readonly killedRate: number;
}

export interface MutationReport {
  readonly schema: typeof MUTATION_REPORT_SCHEMA;
  readonly head: string;
  readonly dirty: boolean;
  readonly minKilledRate: number;
  readonly counts: MutationCounts;
  readonly killedRate: number;
  readonly gatePass: boolean;
  readonly durationMs: number;
  readonly generatedAt: string;
  readonly mutants: readonly MutantResult[];
}

export interface RunMutationsOptions {
  readonly timeoutMs?: number;
  readonly baselineRedGroups?: ReadonlySet<string>;
  readonly timeSource?: () => number;
}

const byId = (left: { readonly id: string }, right: { readonly id: string }): number =>
  left.id < right.id ? -1 : left.id > right.id ? 1 : 0;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function countOccurrences(source: string, needle: string): number {
  let count = 0;
  let index = source.indexOf(needle);
  while (index !== -1) {
    count += 1;
    index = source.indexOf(needle, index + needle.length);
  }
  return count;
}

export function applyMutation(
  source: string,
  mutation: { readonly find: string; readonly replace: string },
): ApplyResult {
  if (mutation.find === mutation.replace) return { ok: false, reason: 'NOOP' };
  if (mutation.find.length === 0) return { ok: false, reason: 'NOT_FOUND' };
  const occurrences = countOccurrences(source, mutation.find);
  if (occurrences === 0) return { ok: false, reason: 'NOT_FOUND' };
  if (occurrences > 1) return { ok: false, reason: 'AMBIGUOUS' };
  const index = source.indexOf(mutation.find);
  return {
    ok: true,
    text: `${source.slice(0, index)}${mutation.replace}${source.slice(index + mutation.find.length)}`,
  };
}

/** 1-based line of the anchor start, or 0 when the anchor is absent. */
export function lineOf(source: string, find: string): number {
  if (find.length === 0) return 0;
  const index = source.indexOf(find);
  if (index < 0) return 0;
  let line = 1;
  for (let cursor = 0; cursor < index; cursor += 1) {
    if (source[cursor] === '\n') line += 1;
  }
  return line;
}

/** Dedupes and sorts the test list so equal groups share one baseline run. */
export function groupKey(tests: readonly string[]): string {
  return [...new Set(tests)].sort().join('\n');
}

export function classify(input: ClassifyInput): Classification {
  if (input.spawnError) return { status: 'error', reason: 'spawn-error' };
  if (input.timedOut) return { status: 'killed', reason: 'timeout' };
  if (input.exitCode === null) return { status: 'error', reason: 'no-exit-code' };
  if (input.exitCode === 0) return { status: 'survived', reason: null };
  return { status: 'killed', reason: null };
}

export function summarize(results: readonly Pick<MutantResult, 'status'>[]): MutationSummary {
  const tallies = { killed: 0, survived: 0, error: 0 };
  for (const entry of results) tallies[entry.status] += 1;
  const denominator = tallies.killed + tallies.survived;
  return {
    counts: { total: results.length, ...tallies },
    killedRate: denominator === 0 ? 0 : tallies.killed / denominator,
  };
}

/** Errors always fail the gate; the rate denominator excludes errors. */
export function gate(input: {
  readonly counts: MutationCounts;
  readonly killedRate: number;
  readonly minKilledRate: number;
}): boolean {
  return input.counts.error === 0 && input.killedRate >= input.minKilledRate;
}

export function buildReport(input: {
  readonly results: readonly MutantResult[];
  readonly head: string;
  readonly dirty: boolean;
  readonly minKilledRate: number;
  readonly durationMs: number;
  readonly generatedAt: string;
}): MutationReport {
  const mutants = [...input.results].sort(byId);
  const summary = summarize(mutants);
  return {
    schema: MUTATION_REPORT_SCHEMA,
    head: input.head,
    dirty: input.dirty,
    minKilledRate: input.minKilledRate,
    counts: summary.counts,
    killedRate: summary.killedRate,
    gatePass: gate({
      counts: summary.counts,
      killedRate: summary.killedRate,
      minKilledRate: input.minKilledRate,
    }),
    durationMs: input.durationMs,
    generatedAt: input.generatedAt,
    mutants,
  };
}

/**
 * Applies each mutant in turn through `io`, always restoring the original file
 * in `finally` and verifying the restored bytes. Anchor, baseline and exec
 * failures become `error` results instead of being hidden.
 */
export function runMutations(
  mutants: readonly Mutant[],
  io: MutationIo,
  options: RunMutationsOptions = {},
): MutantResult[] {
  const timeoutMs = options.timeoutMs ?? DEFAULT_MUTATION_TIMEOUT_MS;
  const baselineRedGroups = options.baselineRedGroups ?? new Set<string>();
  const now = options.timeSource ?? (() => Date.now());
  const ordered = [...mutants].sort(byId);
  const results: MutantResult[] = [];

  for (const mutant of ordered) {
    const started = now();
    const base = {
      id: mutant.id,
      file: mutant.file,
      find: mutant.find,
      replace: mutant.replace,
      tests: [...mutant.tests],
      failedTests: [] as readonly string[],
    };
    const finish = (entry: Omit<MutantResult, 'id' | 'file' | 'find' | 'replace' | 'tests' | 'durationMs'>): MutantResult => ({
      ...base,
      ...entry,
      durationMs: Math.max(0, now() - started),
    });

    let source: string;
    try {
      source = io.readFile(mutant.file);
    } catch (error) {
      results.push(finish({ line: 0, status: 'error', reason: `read-failed: ${errorMessage(error)}`, failedTests: [] }));
      continue;
    }
    const line = lineOf(source, mutant.find);
    if (baselineRedGroups.has(groupKey(mutant.tests))) {
      results.push(finish({ line, status: 'error', reason: 'baseline-red', failedTests: [] }));
      continue;
    }
    const applied = applyMutation(source, mutant);
    if (!applied.ok) {
      results.push(finish({ line, status: 'error', reason: applied.reason, failedTests: [] }));
      continue;
    }

    let outcome: ExecOutcome | null = null;
    let status: MutantStatus;
    let reason: string | null;
    try {
      io.writeFile(mutant.file, applied.text);
      try {
        outcome = io.exec(mutant.tests, timeoutMs);
        const classified = classify(outcome);
        status = classified.status;
        reason = classified.reason;
      } catch (error) {
        status = 'error';
        reason = `exec-threw: ${errorMessage(error)}`;
      }
    } finally {
      io.writeFile(mutant.file, source);
    }
    if (io.readFile(mutant.file) !== source) {
      throw new Error(`Failed to restore ${mutant.file} after ${mutant.id}`);
    }
    results.push(finish({
      line,
      status,
      reason,
      failedTests: status === 'killed' && outcome !== null ? [...outcome.failedTests].slice(0, 3) : [],
    }));
  }
  return results;
}

function escapeCell(value: string): string {
  return value.replaceAll('|', '\\|').replace(/\r?\n/g, '⏎').replace(/\r/g, '⏎');
}

function formatDuration(durationMs: number): string {
  return `${(durationMs / 1000).toFixed(1)}s`;
}

export function renderMarkdown(report: MutationReport): string {
  const scored = report.counts.killed + report.counts.survived;
  const lines: string[] = [];
  lines.push('# 变异测试报告');
  lines.push('');
  lines.push(`- head: \`${escapeCell(report.head)}\``);
  lines.push(`- killedRate: ${report.killedRate.toFixed(3)} (${report.counts.killed}/${scored}) | 门槛: ≥ ${report.minKilledRate} | ${report.gatePass ? 'GATE PASS' : 'GATE FAIL'}`);
  lines.push(`- counts: total=${report.counts.total} killed=${report.counts.killed} survived=${report.counts.survived} error=${report.counts.error}`);
  lines.push(`- dirty: ${String(report.dirty)} | durationMs: ${report.durationMs} | generatedAt: ${escapeCell(report.generatedAt)}`);
  lines.push('');
  lines.push('| ID | 文件:行 | 变异 | 结果 | 耗时 | 失败用例 |');
  lines.push('| --- | --- | --- | --- | --- | --- |');
  for (const entry of report.mutants) {
    const change = `\`${escapeCell(entry.find)}\` → \`${escapeCell(entry.replace)}\``;
    const failed = entry.failedTests.length > 0
      ? entry.failedTests.map((name) => `\`${escapeCell(name)}\``).join('<br>')
      : (entry.reason === null ? '' : escapeCell(entry.reason));
    lines.push(`| ${escapeCell(entry.id)} | \`${escapeCell(entry.file)}:${entry.line}\` | ${change} | ${entry.status} | ${formatDuration(entry.durationMs)} | ${failed} |`);
  }
  lines.push('');
  lines.push('## 存活（需 reviewer 判断是否补测试）');
  lines.push('');
  const survivors = report.mutants.filter((entry) => entry.status === 'survived');
  if (survivors.length === 0) {
    lines.push('- 无');
  } else {
    for (const entry of survivors) {
      lines.push(`- **${escapeCell(entry.id)}** \`${escapeCell(entry.file)}:${entry.line}\` — \`${escapeCell(entry.find)}\` → \`${escapeCell(entry.replace)}\``);
    }
  }
  lines.push('');
  return lines.join('\n');
}

export function validateCatalog(mutants: readonly Mutant[], minCount = 12): string[] {
  const errors: string[] = [];
  if (mutants.length < minCount) errors.push(`catalog: expected at least ${minCount} mutants, found ${mutants.length}`);
  const seen = new Set<string>();
  const testPattern = /^tests\/.+\.test\.ts$/;
  for (const mutant of mutants) {
    const label = mutant.id.length === 0 ? '<missing id>' : mutant.id;
    if (mutant.id.length === 0) errors.push(`${label}: id must not be empty`);
    if (seen.has(mutant.id)) errors.push(`${label}: duplicate id`);
    seen.add(mutant.id);
    if (mutant.find === mutant.replace) errors.push(`${label}: find and replace must differ`);
    if (mutant.find.length === 0) errors.push(`${label}: find must not be empty`);
    if (!mutant.file.startsWith('src/')) errors.push(`${label}: file must be under src/ (${mutant.file})`);
    if (mutant.tests.length === 0) errors.push(`${label}: tests must not be empty`);
    for (const test of mutant.tests) {
      if (!testPattern.test(test)) errors.push(`${label}: invalid test path ${test}`);
    }
  }
  return errors;
}
