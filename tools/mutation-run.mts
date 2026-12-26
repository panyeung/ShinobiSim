import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import { M6_MUTANTS, M7_MUTANTS, M8_MUTANTS, M9_MUTANTS, MUTANTS } from './mutation-catalog';
import {
  buildReport,
  DEFAULT_MIN_KILLED_RATE,
  DEFAULT_MUTATION_TIMEOUT_MS,
  groupKey,
  renderMarkdown,
  runMutations,
  validateCatalog,
  type ExecOutcome,
  type Mutant,
  type MutationIo,
} from './mutation-lib';

const root = process.cwd();

interface CliOptions {
  readonly out: string;
  readonly minKilledRate: number;
  readonly only: readonly string[] | null;
  readonly catalog: 'm5' | 'm6' | 'm7' | 'm8' | 'm9';
  readonly list: boolean;
}

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

function parseArgs(argv: readonly string[]): CliOptions {
  let out = 'artifacts/m5.5-mutation';
  let minKilledRate = DEFAULT_MIN_KILLED_RATE;
  let only: string[] | null = null;
  let catalog: 'm5' | 'm6' | 'm7' | 'm8' | 'm9' = 'm5';
  let list = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === '--list') {
      list = true;
    } else if (arg === '--catalog') {
      const value = argv[index + 1];
      if (value !== 'm5' && value !== 'm6' && value !== 'm7' && value !== 'm8' && value !== 'm9') {
        fail(`--catalog must be m5, m6, m7, m8 or m9, got ${String(value)}`);
      }
      catalog = value;
      index += 1;
    } else if (arg === '--out') {
      const value = argv[index + 1];
      if (value === undefined || value.length === 0) fail('--out requires a directory');
      out = value;
      index += 1;
    } else if (arg === '--min-killed-rate') {
      const value = argv[index + 1];
      const parsed = value === undefined ? Number.NaN : Number(value);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
        fail(`--min-killed-rate must be a number in [0, 1], got ${String(value)}`);
      }
      minKilledRate = parsed;
      index += 1;
    } else if (arg === '--only') {
      const value = argv[index + 1];
      if (value === undefined || value.length === 0) fail('--only requires a comma-separated id list');
      only = value.split(',').map((id) => id.trim()).filter((id) => id.length > 0);
      if (only.length === 0) fail('--only requires at least one mutant id');
      index += 1;
    } else {
      fail(`unknown argument: ${arg}`);
    }
  }
  return { out, minKilledRate, only, catalog, list };
}

function git(args: readonly string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync('git', args, { encoding: 'utf8' });
  return {
    status: typeof result.status === 'number' ? result.status : null,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

const ANSI_PATTERN = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, 'g');

function stripAnsi(text: string): string {
  return text.replace(ANSI_PATTERN, '');
}

function extractFailedTests(output: string): string[] {
  const failed: string[] = [];
  for (const rawLine of stripAnsi(output).split(/\r?\n/)) {
    const line = rawLine.trim();
    const match = /^FAIL\s+(tests\/.+)$/.exec(line);
    if (match === null) continue;
    const name = match[1]!.trim();
    if (name.length > 0 && !failed.includes(name)) failed.push(name);
    if (failed.length >= 3) break;
  }
  if (failed.length > 0) return failed;
  // Fallback for reporters that only print per-file failure headers.
  for (const rawLine of stripAnsi(output).split(/\r?\n/)) {
    const match = /^\s*(?:❯|×|✗)\s+(tests\/\S+\.test\.ts)/.exec(rawLine);
    if (match === null) continue;
    const name = match[1]!;
    if (!failed.includes(name)) failed.push(name);
    if (failed.length >= 3) break;
  }
  return failed;
}

function runVitest(tests: readonly string[], timeoutMs: number): ExecOutcome {
  const result = spawnSync(
    'npx',
    ['vitest', 'run', ...tests, '--maxWorkers=1', '--bail=1'],
    {
      cwd: root,
      encoding: 'utf8',
      timeout: timeoutMs,
      maxBuffer: 32 * 1024 * 1024,
      env: process.env,
    },
  );
  const errorCode = (result.error as NodeJS.ErrnoException | undefined)?.code;
  const timedOut = errorCode === 'ETIMEDOUT';
  const spawnError = result.error !== undefined && !timedOut;
  const exitCode = typeof result.status === 'number' ? result.status : null;
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  return { exitCode, timedOut, spawnError, failedTests: extractFailedTests(output) };
}

const options = parseArgs(process.argv.slice(2));
const catalog = options.catalog === 'm6'
  ? M6_MUTANTS
  : options.catalog === 'm7'
    ? M7_MUTANTS
    : options.catalog === 'm8'
      ? M8_MUTANTS
      : options.catalog === 'm9'
        ? M9_MUTANTS
        : MUTANTS;
const minCatalogCount = options.catalog === 'm5' ? 12 : options.catalog === 'm8' ? 10 : options.catalog === 'm9' ? 12 : 8;
const catalogErrors = validateCatalog(catalog, minCatalogCount);
if (catalogErrors.length > 0) fail(`invalid mutation catalog:\n${catalogErrors.join('\n')}`);

let selected: readonly Mutant[] = catalog;
if (options.only !== null) {
  const known = new Set(catalog.map((mutant) => mutant.id));
  const unknown = options.only.filter((id) => !known.has(id));
  if (unknown.length > 0) fail(`unknown mutant id(s): ${unknown.join(', ')}`);
  const wanted = new Set(options.only);
  selected = catalog.filter((mutant) => wanted.has(mutant.id));
}

if (options.list) {
  for (const mutant of selected) {
    process.stdout.write(`${mutant.id}\t${mutant.file}\t${mutant.tests.join(',')}\n`);
  }
  process.exit(0);
}

const dirtyCheck = git(['status', '--porcelain']);
if (dirtyCheck.status !== 0) fail(`git status failed: ${dirtyCheck.stderr.trim()}`);
const dirty = dirtyCheck.stdout.trim().length > 0;
const touchedFiles = [...new Set(selected.map((mutant) => mutant.file))].sort();
for (const file of touchedFiles) {
  const status = git(['status', '--porcelain', '--', file]);
  if (status.status !== 0) fail(`git status failed for ${file}: ${status.stderr.trim()}`);
  if (status.stdout.trim().length > 0) {
    fail(`refusing to run: ${file} has uncommitted changes (${status.stdout.trim()}); restore in place would overwrite them`);
  }
}
const headResult = git(['rev-parse', 'HEAD']);
if (headResult.status !== 0) fail(`git rev-parse HEAD failed: ${headResult.stderr.trim()}`);
const head = headResult.stdout.trim();

const originals = new Map<string, string>();
let pendingRestore: { file: string; original: string } | null = null;

function restorePending(): void {
  if (pendingRestore === null) return;
  const { file, original } = pendingRestore;
  pendingRestore = null;
  try {
    writeFileSync(path.resolve(root, file), original, 'utf8');
  } catch (error) {
    process.stderr.write(`failed to restore ${file}: ${error instanceof Error ? error.message : String(error)}\n`);
  }
}

function handleSignal(signal: NodeJS.Signals): never {
  restorePending();
  process.exit(signal === 'SIGINT' ? 130 : 143);
}
process.on('SIGINT', () => handleSignal('SIGINT'));
process.on('SIGTERM', () => handleSignal('SIGTERM'));

const io: MutationIo = {
  readFile: (file) => {
    const text = readFileSync(path.resolve(root, file), 'utf8');
    originals.set(file, text);
    return text;
  },
  writeFile: (file, text) => {
    writeFileSync(path.resolve(root, file), text, 'utf8');
    const original = originals.get(file);
    if (original !== undefined && text !== original) {
      pendingRestore = { file, original };
    } else if (pendingRestore !== null && pendingRestore.file === file && text === pendingRestore.original) {
      pendingRestore = null;
    }
  },
  exec: (tests, timeoutMs) => runVitest(tests, timeoutMs),
};

const startedAt = Date.now();
// The M8 prehistory killer test (tests/integration/m8HistoricalStart.test.ts)
// runs 60 real prehistory months plus 60 manual months (~165 s on the dev
// host), so the default 240 s per-mutant cap leaves too little margin.
const M8_MUTATION_TIMEOUT_MS = 480_000;
const timeoutMs = options.catalog === 'm8' ? M8_MUTATION_TIMEOUT_MS : DEFAULT_MUTATION_TIMEOUT_MS;

const groups = new Map<string, readonly string[]>();
for (const mutant of selected) {
  const key = groupKey(mutant.tests);
  if (!groups.has(key)) groups.set(key, mutant.tests);
}
const baselineRedGroups = new Set<string>();
for (const [key, tests] of groups) {
  const label = tests.join(', ');
  process.stdout.write(`baseline: ${label} ... `);
  const outcome = runVitest(tests, timeoutMs);
  const green = outcome.exitCode === 0 && !outcome.timedOut && !outcome.spawnError;
  process.stdout.write(
    green
      ? 'green\n'
      : `RED (${outcome.timedOut ? 'timeout' : outcome.spawnError ? 'spawn-error' : `exit ${String(outcome.exitCode)}`})\n`,
  );
  if (!green) baselineRedGroups.add(key);
}

process.stdout.write(`mutants: ${selected.length} (${touchedFiles.length} source files), timeout ${timeoutMs} ms each\n`);
const results = runMutations(selected, io, { timeoutMs, baselineRedGroups });
const durationMs = Date.now() - startedAt;

for (const entry of results) {
  const detail = entry.reason === null ? '' : ` (${entry.reason})`;
  process.stdout.write(`${entry.id}\t${entry.status}${detail}\t${(entry.durationMs / 1000).toFixed(1)}s\t${entry.file}:${entry.line}\n`);
}

const report = buildReport({
  results,
  head,
  dirty,
  minKilledRate: options.minKilledRate,
  durationMs,
  generatedAt: new Date().toISOString(),
});
const outDir = path.resolve(root, options.out);
mkdirSync(outDir, { recursive: true });
writeFileSync(path.join(outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
writeFileSync(path.join(outDir, 'report.md'), renderMarkdown(report), 'utf8');

const scored = report.counts.killed + report.counts.survived;
process.stdout.write(
  `summary: total=${report.counts.total} killed=${report.counts.killed} survived=${report.counts.survived} error=${report.counts.error} ` +
  `killedRate=${report.killedRate.toFixed(3)} (${report.counts.killed}/${scored}) min=${options.minKilledRate} ` +
  `gate=${report.gatePass ? 'PASS' : 'FAIL'} duration=${(durationMs / 1000).toFixed(1)}s\n`,
);
process.stdout.write(`report: ${path.relative(root, outDir)}/report.json, ${path.relative(root, outDir)}/report.md\n`);
if (!report.gatePass) process.exit(1);
