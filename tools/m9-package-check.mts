/**
 * M9 package check CLI (`m9:package-check`, M9-C10 / M9-T-35 / M9-AC-06 /
 * M9-AC-07 / M9-AC-08).
 *
 * Validates `tests/fixtures/m9-custom-scenario.package.json` against the
 * committed compat-expected pins, runs the invalid package matrix (every
 * closed MOD_* code from M9_MOD_ERROR_CODES), prints the code table and writes
 * `package-check.json` + `package-check.md` under the output directory.
 * Exits non-zero when any matrix case misses its expected code, a code is
 * uncovered, the fixture pins differ, or a store-level case fails.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  runM9PackageMatrix,
  type M9PackageMatrixCaseResult,
  type M9PackageMatrixOutcome,
} from './m9-performance-baseline';

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_OUTPUT_DIR = 'artifacts/m9-scenarios/package-rejections';

export interface M9PackageCheckCliOptions {
  readonly help: boolean;
  readonly outputDir: string;
}

export function parseM9PackageCheckArgs(args: readonly string[]): M9PackageCheckCliOptions {
  let help = false;
  let outputDir = DEFAULT_OUTPUT_DIR;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--output-dir') {
      const value = args[index + 1];
      if (value === undefined || value.startsWith('--')) throw new Error('--output-dir requires a value');
      index += 1;
      outputDir = value;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return { help, outputDir };
}

export function m9PackageCheckHelpText(): string {
  return [
    `Usage: npm run m9:package-check [-- --output-dir ${DEFAULT_OUTPUT_DIR}] [--help]`,
    '',
    'Validates tests/fixtures/m9-custom-scenario.package.json against the committed compat-expected pins',
    '(manifest id/version/mode, packageHash, contentHash, byte length, pack/definition ids, sanitizedCount)',
    'and runs the invalid package matrix: every closed MOD_* code from M9_MOD_ERROR_CODES is exercised and',
    'must be returned by the expected validator/resolver/store path (zero-write failures).',
    'Writes package-check.json + package-check.md under --output-dir and prints the markdown code table.',
    'Exits non-zero on any mismatch, uncovered code, unexpected error or fixture pin difference.',
  ].join('\n');
}

function escapeCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

function renderCaseRow(item: M9PackageMatrixCaseResult): string {
  return `| ${item.code} | ${escapeCell(item.name)} | ${item.expectedCode} | ${item.actualCode ?? 'none'} | ${item.passed ? 'PASS' : 'FAIL'} |`;
}

export function renderM9PackageCheckMarkdown(outcome: M9PackageMatrixOutcome): string {
  const lines = [
    '# M9 package check',
    '',
    `- schemaVersion: ${outcome.schemaVersion}`,
    `- allPassed: ${String(outcome.allPassed)}`,
    `- cases: ${outcome.passedCount}/${outcome.caseCount} passed`,
    `- failed: ${outcome.failedCount}`,
    `- covered codes: ${outcome.coveredCodes.length}`,
    `- missingCodes: ${outcome.missingCodes.length}${outcome.missingCodes.length === 0 ? '' : ` (${outcome.missingCodes.join(', ')})`}`,
    `- unexpected: ${outcome.unexpected.length}`,
    `- wallRuntimeMs: ${outcome.wallRuntimeMs}`,
    '',
    '## Fixture package',
    '',
    `- path: ${outcome.fixture.fixturePath}`,
    `- manifest: id=${outcome.fixture.manifestId} version=${outcome.fixture.version} mode=${outcome.fixture.mode}`,
    `- packageHash: ${outcome.fixture.packageHash}`,
    `- contentHash: ${outcome.fixture.contentHash}`,
    `- byteLength: ${outcome.fixture.byteLength}`,
    `- sanitizedCount: ${outcome.fixture.sanitizedCount}`,
    `- packIds: ${outcome.fixture.packIds.join(', ')}`,
    `- definitionIds: ${outcome.fixture.definitionIds.join(', ')}`,
    `- matchesCompatExpected: ${String(outcome.fixture.matchesCompatExpected)}`,
    ...(outcome.fixture.compatProblems.length === 0
      ? []
      : ['', '### Fixture pin problems', '', ...outcome.fixture.compatProblems.map((problem) => `- ${problem}`)]),
    '',
    '## Code coverage',
    '',
    '| code | covered |',
    '|---|---|',
    ...outcome.cases.map((item) => `| ${item.code} | ${item.passed ? 'yes' : 'no'} |`),
    '',
    '## Cases',
    '',
    '| code | case | expected | actual | result |',
    '|---|---|---|---|---|',
    ...outcome.cases.map(renderCaseRow),
    '',
  ];
  if (outcome.unexpected.length > 0) {
    lines.push('## Unexpected results', '', ...outcome.unexpected.map((entry) => `- ${entry}`), '');
  }
  return `${lines.join('\n')}\n`;
}

function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  return path.resolve(entry) === fileURLToPath(import.meta.url);
}

async function main(): Promise<void> {
  const options = parseM9PackageCheckArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(`${m9PackageCheckHelpText()}\n`);
    return;
  }
  const root = REPOSITORY_ROOT;
  const outputDir = path.isAbsolute(options.outputDir)
    ? options.outputDir
    : path.resolve(root, options.outputDir);
  const outcome = await runM9PackageMatrix({ repositoryRoot: root });
  const markdown = renderM9PackageCheckMarkdown(outcome);
  mkdirSync(outputDir, { recursive: true });
  const jsonPath = path.join(outputDir, 'package-check.json');
  const mdPath = path.join(outputDir, 'package-check.md');
  writeFileSync(jsonPath, `${JSON.stringify(outcome, null, 2)}\n`, 'utf8');
  writeFileSync(mdPath, markdown, 'utf8');
  process.stdout.write(markdown);
  process.stdout.write(`\nM9 package check: ${outcome.allPassed ? 'PASSED' : 'FAILED'}\n`);
  process.stdout.write(`package-check.json: ${jsonPath}\npackage-check.md: ${mdPath}\n`);
  if (!outcome.allPassed) {
    for (const entry of outcome.unexpected) process.stderr.write(`FAIL ${entry}\n`);
    if (outcome.missingCodes.length > 0) {
      process.stderr.write(`missing codes: ${outcome.missingCodes.join(', ')}\n`);
    }
    if (!outcome.fixture.matchesCompatExpected) {
      for (const problem of outcome.fixture.compatProblems) process.stderr.write(`fixture: ${problem}\n`);
    }
    process.exitCode = 1;
  }
}

if (isEntryPoint()) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
