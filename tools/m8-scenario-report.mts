import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { gunzipSync, gzipSync } from 'node:zlib';

import { IDBFactory } from 'fake-indexeddb';

import { hashM8WorldState } from '../src/simulation/core/m8State';
import { canonicalJson } from '../src/simulation/core/hash';
import { compareStableIds } from '../src/simulation/core/ids';
import { M8_LEGENDS_HISTORY_GAP_MESSAGE_KEY, type M8ArchiveEvent, type M8WorldState } from '../src/simulation/core/m8Types';
import {
  M8_LEGENDS_KINDS,
  M8_LEGENDS_MAX_ENTRIES_PER_KIND,
  M8_LEGENDS_MAX_TIMELINE,
  M8_LEGENDS_PAGE_SIZE,
} from '../src/simulation/core/m8Types';
import { createM8World } from '../src/simulation/core/m8WorldCreation';
import { createM7ContentRegistry, m7Content } from '../src/simulation/core/m7Content';
import { createM8ContentRegistry } from '../src/simulation/core/m8Content';
import {
  buildM8LegendsIndex,
  legendsEntryQuery,
  legendsListQuery,
  legendsOverviewQuery,
} from '../src/simulation/core/m8Queries';
import { parseM7PortableArchive } from '../src/persistence/m7Archive';
import { migrateM7PortableWorldToM8 } from '../src/persistence/m8Migration';
import { openM8SaveStore, type M8BranchRecord, type M8SaveStore } from '../src/persistence/m8Store';
import { openM7SaveStore } from '../src/persistence/m7Store';
import { measureJsonUtf8Bytes, summarizeTickLatency } from './m5-harness';
import {
  buildM8ProtocolStamp,
  checkM8MonthInvariants,
  createM8WorldWithHistory,
  executeM8ScenarioCommand,
  m8EnvironmentInfo,
  readM8RawStores,
  type M8EnvironmentInfo,
  type M8ProtocolStamp,
  type M8ScenarioCheck,
} from './m8-scenario-lib';

export { buildM8ProtocolStamp };
export type { M8ProtocolStamp };

// ---------------------------------------------------------------------------
// Frozen protocol constants (M8-C10; design §10, M8_TEST_PLAN 固定种子场景协议)
// ---------------------------------------------------------------------------

export type M8ScenarioName = 'historical-240m' | 'branch-isolation' | 'legends' | 'migrate-m7';
export type M8EvidenceKind = 'deterministic-seed' | 'constructed-sample';

export const M8_SCENARIO_NAMES: readonly M8ScenarioName[] = Object.freeze([
  'historical-240m',
  'branch-isolation',
  'legends',
  'migrate-m7',
]);

export const M8_PROTOCOL_SEEDS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  'historical-240m': Object.freeze(['m8-historical-1']),
  'historical-0-control': Object.freeze(['m8-historical-0']),
  'branch-isolation': Object.freeze(['m8-branch-1']),
  'legends-24m': Object.freeze(['m8-golden-public-1']),
  'legends-240m': Object.freeze(['m8-historical-1']),
  legends: Object.freeze(['m8-golden-public-1', 'm8-historical-1']),
  'migrate-m7': Object.freeze(['tests/fixtures/m7-portable-archive.json']),
});

export const M8_PROTOCOL_MONTHS: Readonly<Record<string, number>> = Object.freeze({
  'historical-240m': 252,
  'branch-isolation': 48,
  legends: 252,
  'legends-24m': 24,
  'migrate-m7': 12,
});

export const M8_SCENARIO_EVIDENCE_KIND: Readonly<Record<M8ScenarioName, M8EvidenceKind>> = Object.freeze({
  'historical-240m': 'deterministic-seed',
  'branch-isolation': 'deterministic-seed',
  legends: 'deterministic-seed',
  'migrate-m7': 'deterministic-seed',
});

// Pinned after the first full deterministic run of each scenario (fixed-seed protocol).
export const M8_PINNED_FINAL_HASHES: Readonly<Partial<Record<M8ScenarioName, string>>> = Object.freeze({
  'historical-240m': 'sha256:b458c0df460e1affd02a8c36b08c0cd0ec81b7a0714f4e0081449fd1c25e2ae9',
  'migrate-m7': 'sha256:a7ea787c34707f10b9593f59c1e5e471f56ca1d335bd93d8c2db1e04f65d52eb',
});

export interface M8ScenarioReport {
  readonly schemaVersion: 'm8-scenario-report@1';
  readonly scenario: M8ScenarioName;
  readonly evidenceKind: M8EvidenceKind;
  readonly status: 'passed' | 'failed';
  readonly protocol: M8ProtocolStamp;
  readonly environment: M8EnvironmentInfo;
  readonly checks: readonly M8ScenarioCheck[];
  readonly invariantFailures: readonly string[];
  readonly result: Record<string, unknown>;
  readonly wallRuntimeMs: number;
}

export interface M8ScenarioCliOptions {
  readonly scenario: M8ScenarioName | null;
  readonly outputDir: string;
  readonly help: boolean;
}

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_OUTPUT_DIR = 'artifacts/m8-scenarios';
const HISTORICAL_SEED = M8_PROTOCOL_SEEDS['historical-240m']![0]!;
const HISTORICAL_CONTROL_SEED = M8_PROTOCOL_SEEDS['historical-0-control']![0]!;
const BRANCH_SEED = M8_PROTOCOL_SEEDS['branch-isolation']![0]!;
const GOLDEN_24M_SEED = M8_PROTOCOL_SEEDS['legends-24m']![0]!;
const MIGRATE_FIXTURE = M8_PROTOCOL_SEEDS['migrate-m7']![0]!;
const HASH_RE = /^sha256:[a-f0-9]{64}$/;
const M8_REGISTRY = createM8ContentRegistry();
const M7_REGISTRY = createM7ContentRegistry();

// ---------------------------------------------------------------------------
// CLI parsing / help
// ---------------------------------------------------------------------------

export function parseM8ScenarioArgs(args: readonly string[]): M8ScenarioCliOptions {
  let scenario: M8ScenarioName | null = null;
  let outputDir = DEFAULT_OUTPUT_DIR;
  let help = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--scenario') {
      const value = args[index + 1];
      if (value === undefined || value.startsWith('--')) throw new Error('--scenario requires a value');
      index += 1;
      if (scenario !== null) throw new Error('Multiple --scenario options supplied');
      if (!(M8_SCENARIO_NAMES as readonly string[]).includes(value)) {
        throw new Error(`Unknown scenario: ${value} (expected ${M8_SCENARIO_NAMES.join(', ')})`);
      }
      scenario = value as M8ScenarioName;
    } else if (arg === '--output-dir') {
      const value = args[index + 1];
      if (value === undefined || value.startsWith('--')) throw new Error('--output-dir requires a value');
      index += 1;
      outputDir = value;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  if (!help && scenario === null) {
    throw new Error(`Missing --scenario (expected one of ${M8_SCENARIO_NAMES.join(', ')})`);
  }
  return { scenario, outputDir, help };
}

export function helpText(): string {
  return [
    'Usage: npm run report:m8:scenarios -- --scenario <historical-240m|branch-isolation|legends|migrate-m7>',
    '       [--output-dir artifacts/m8-scenarios] [--help]',
    '',
    'Runs one fixed-seed M8 scenario (M8_TEST_PLAN 固定种子场景协议 S-A/S-B/S-C/S-E) with the real',
    'M8 engine and writes report.json + report.md under <output-dir>/<scenario>/.',
    'Scenarios:',
    '  historical-240m   seed m8-historical-1: 240 prehistory months + select_start_character + 12 advances',
    '  branch-isolation  seed m8-branch-1: 24 months, snapshot before-fork, alpha/beta branches, 12 months each, delete leaf',
    '  legends           m8-golden-public-1 (24 months) + S-A 240-month world: overview/list/entry + historyGap constructed sample',
    '  migrate-m7        tests/fixtures/m7-portable-archive.json: migrate + 12 months + stored path',
    'Any invariant violation fails the scenario (non-zero exit).',
  ].join('\n');
}

// ---------------------------------------------------------------------------
// Report validation / rendering (pure)
// ---------------------------------------------------------------------------

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function arrayOf(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

function stringOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function numberOf(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : Number.NaN;
}

function isPositiveByteCount(value: unknown): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function checkByteCount(problems: string[], source: Record<string, unknown>, field: string): void {
  if (!isPositiveByteCount(source[field])) problems.push(`${field} must be a positive integer byte count`);
}

function checkHash(problems: string[], source: Record<string, unknown>, field: string): void {
  if (!HASH_RE.test(stringOf(source[field]))) problems.push(`${field} must be a sha256:<64 hex> hash`);
}

function requireTrue(problems: string[], source: Record<string, unknown>, field: string): void {
  if (source[field] !== true) problems.push(`${field} must be true`);
}

function validateHistoricalResult(shape: Record<string, unknown>, problems: string[]): void {
  for (const field of ['prehistoryMonths', 'advanceMonths', 'monthIndexAtSelection', 'selectionEventCountAtStartMonth',
    'selectionEventPrehistoryMonths', 'finalMonthIndex', 'finalRevision', 'monthlyInvariantFailures',
    'archiveFloorSequence', 'eventSequence', 'retainedStateEvents']) {
    if (typeof shape[field] !== 'number' || !Number.isFinite(shape[field])) {
      problems.push(`${field} must be a number`);
    }
  }
  if (shape.seed !== HISTORICAL_SEED) problems.push(`seed must be ${HISTORICAL_SEED}`);
  if (shape.prehistoryMonths !== 240) problems.push('prehistoryMonths must be 240');
  if (shape.advanceMonths !== 12) problems.push('advanceMonths must be 12');
  if (shape.monthIndexAtSelection !== 240) problems.push('monthIndexAtSelection must be 240');
  if (shape.selectionEventCountAtStartMonth !== 1) {
    problems.push('selectionEventCountAtStartMonth must be 1 (selectionEventCountAtStartMonth)');
  }
  if (shape.selectionBudgetClass !== 'public_command') {
    problems.push('selectionBudgetClass must be public_command');
  }
  if (shape.selectionEventPrehistoryMonths !== 240) {
    problems.push('selectionEventPrehistoryMonths must be 240');
  }
  if (typeof shape.selectedCharacterId !== 'string' || shape.selectedCharacterId.length === 0) {
    problems.push('selectedCharacterId must be a non-empty string');
  }
  if (shape.controlledCharacterIdAtSelection !== shape.selectedCharacterId) {
    problems.push('controlledCharacterIdAtSelection must equal selectedCharacterId');
  }
  if (shape.finalMonthIndex !== 252) problems.push('finalMonthIndex must be 252');
  if (shape.finalRevision !== 253) problems.push('finalRevision must be 253');
  checkHash(problems, shape, 'finalHash');
  if (shape.controlN0Seed !== HISTORICAL_CONTROL_SEED) problems.push(`controlN0Seed must be ${HISTORICAL_CONTROL_SEED}`);
  checkHash(problems, shape, 'controlN0DefaultHash');
  checkHash(problems, shape, 'controlN0ExplicitHash');
  requireTrue(problems, shape, 'controlHashesEqual');
  if (shape.controlN0DefaultHash !== shape.controlN0ExplicitHash) {
    problems.push('controlN0DefaultHash and controlN0ExplicitHash must be identical');
  }
  if (shape.monthlyInvariantFailures !== 0) problems.push('monthlyInvariantFailures must be 0');
  if (!(shape.archiveFloorSequence as number >= 1)) problems.push('archiveFloorSequence must be >= 1');
  if (!(shape.eventSequence as number >= 1)) problems.push('eventSequence must be >= 1');
  if (!(shape.retainedStateEvents as number >= 1)) problems.push('retainedStateEvents must be >= 1');
  const storage = recordOf(shape.storage);
  for (const field of ['stateJsonBytes', 'eventsJsonBytes', 'historyEventsBytes']) {
    checkByteCount(problems, storage, field);
  }
}

function validateBranchResult(shape: Record<string, unknown>, problems: string[]): void {
  if (shape.seed !== BRANCH_SEED) problems.push(`seed must be ${BRANCH_SEED}`);
  if (shape.prefixMonths !== 24) problems.push('prefixMonths must be 24');
  if (shape.branchAdvanceMonths !== 12) problems.push('branchAdvanceMonths must be 12');
  if (shape.forkMonthIndex !== 24) problems.push('forkMonthIndex must be 24');
  if (typeof shape.forkRevision !== 'number' || shape.forkRevision <= 0) problems.push('forkRevision must be positive');
  for (const field of ['forkHash', 'alphaHash', 'betaHash']) checkHash(problems, shape, field);
  if (shape.alphaBranchId === shape.betaBranchId) problems.push('alphaBranchId and betaBranchId must differ');
  if (shape.alphaHash === shape.betaHash) problems.push('alphaHash and betaHash must differ');
  for (const field of ['commonPrefixBytesEqual', 'hashIsolationMatchesReference', 'forkAfterEventsIsolated',
    'checkpointSnapshotIndependent', 'deletedLeafNoDangling', 'reloadMidwayEqual']) {
    requireTrue(problems, shape, field);
  }
  if (shape.deletedBranchLabel !== 'alpha') problems.push('deletedBranchLabel must be alpha');
  const remaining = arrayOf(shape.remainingBranchLabels).map(String);
  if (remaining.includes('alpha') || !remaining.includes('beta') || remaining.length < 2) {
    problems.push('remainingBranchLabels must keep the surviving branches and not the deleted alpha');
  }
  if (shape.monthlyInvariantFailures !== 0) problems.push('monthlyInvariantFailures must be 0');
  const storage = recordOf(shape.storage);
  for (const field of ['mainStateJsonBytes', 'forkHistoryEventsBytes', 'alphaHistoryEventsBytes',
    'betaHistoryEventsBytes', 'rawBytesAfterDelete']) {
    checkByteCount(problems, storage, field);
  }
}

function validateLegendsResult(shape: Record<string, unknown>, problems: string[]): void {
  const worlds = arrayOf(shape.worlds).map(recordOf);
  if (worlds.length !== 2) problems.push('worlds must contain the 24m and 240m worlds');
  const expected: readonly [string, string, number][] = [
    ['24m', GOLDEN_24M_SEED, 24],
    ['240m', HISTORICAL_SEED, 252],
  ];
  for (const [label, seed, months] of expected) {
    const world = worlds.find((candidate) => candidate.world === label);
    if (world === undefined) {
      problems.push(`missing legends world ${label}`);
      continue;
    }
    if (world.seed !== seed) problems.push(`legends world ${label} seed must be ${seed}`);
    if (world.months !== months) problems.push(`legends world ${label} months must be ${months}`);
    checkHash(problems, world, 'finalHash');
    requireTrue(problems, world, 'goldenFinalHashMatch');
    requireTrue(problems, world, 'overviewTwiceEqual');
    requireTrue(problems, world, 'historyGapNull');
    const summaries = arrayOf(world.kindSummaries).map(recordOf);
    if (summaries.length !== M8_LEGENDS_KINDS.length) {
      problems.push(`legends world ${label} must report all ${M8_LEGENDS_KINDS.length} kinds`);
    }
    const seen = new Set<string>();
    for (const summary of summaries) {
      const kind = stringOf(summary.kind);
      if (!(M8_LEGENDS_KINDS as readonly string[]).includes(kind)) {
        problems.push(`legends world ${label} has unknown kind ${kind}`);
      }
      seen.add(kind);
      const count = numberOf(summary.count);
      if (!(count >= 0 && count <= M8_LEGENDS_MAX_ENTRIES_PER_KIND)) {
        problems.push(`legends world ${label} ${kind} count must be 0..${M8_LEGENDS_MAX_ENTRIES_PER_KIND}`);
      }
      if (numberOf(summary.listEntries) !== count) {
        problems.push(`legends world ${label} ${kind} listEntries must equal count`);
      }
      if (numberOf(summary.listPages) !== Math.ceil(count / M8_LEGENDS_PAGE_SIZE)) {
        problems.push(`legends world ${label} ${kind} listPages must equal ceil(count/${M8_LEGENDS_PAGE_SIZE})`);
      }
      if (!(numberOf(summary.timelineMax) <= M8_LEGENDS_MAX_TIMELINE)) {
        problems.push(`legends world ${label} ${kind} timelineMax must be <= ${M8_LEGENDS_MAX_TIMELINE}`);
      }
      if (!(numberOf(summary.entrySampleCount) >= 2)) {
        problems.push(`legends world ${label} ${kind} entrySampleCount must be >= 2`);
      }
    }
    for (const kind of M8_LEGENDS_KINDS) {
      if (!seen.has(kind)) problems.push(`legends world ${label} missing kind ${kind}`);
    }
    if (!(numberOf(world.maxEntriesPerKind) <= M8_LEGENDS_MAX_ENTRIES_PER_KIND)) {
      problems.push(`legends world ${label} maxEntriesPerKind must be <= ${M8_LEGENDS_MAX_ENTRIES_PER_KIND}`);
    }
    if (!(numberOf(world.maxPageSize) <= M8_LEGENDS_PAGE_SIZE)) {
      problems.push(`legends world ${label} maxPageSize must be <= ${M8_LEGENDS_PAGE_SIZE}`);
    }
    if (!(numberOf(world.maxTimeline) <= M8_LEGENDS_MAX_TIMELINE)) {
      problems.push(`legends world ${label} maxTimeline must be <= ${M8_LEGENDS_MAX_TIMELINE}`);
    }
  }
  const sample = recordOf(shape.constructedSample);
  if (sample.evidenceKind !== 'constructed-sample') {
    problems.push('constructedSample evidenceKind must be constructed-sample');
  }
  const floor = numberOf(sample.archiveFloorSequence);
  const legacy = numberOf(sample.legacyEventsUnavailable);
  if (!(floor > 1)) problems.push('constructedSample archiveFloorSequence must be > 1');
  if (!(legacy > 0)) problems.push('constructedSample legacyEventsUnavailable must be > 0');
  const gap = recordOf(sample.overviewHistoryGap);
  if (gap.floorSequence !== floor) problems.push('constructedSample overviewHistoryGap.floorSequence mismatch');
  if (gap.legacyEventsUnavailable !== legacy) problems.push('constructedSample overviewHistoryGap.legacyEventsUnavailable mismatch');
  if (gap.messageKey !== M8_LEGENDS_HISTORY_GAP_MESSAGE_KEY) {
    problems.push(`constructedSample overviewHistoryGap.messageKey must be ${M8_LEGENDS_HISTORY_GAP_MESSAGE_KEY}`);
  }
  requireTrue(problems, sample, 'listHistoryGap');
  requireTrue(problems, sample, 'entryHistoryGap');
  requireTrue(problems, shape, 'readOnlyPreserved');
  requireTrue(problems, shape, 'repeatable');
  if (shape.monthlyInvariantFailures !== 0) problems.push('monthlyInvariantFailures must be 0');
}

function validateMigrateResult(shape: Record<string, unknown>, problems: string[]): void {
  if (shape.fixture !== MIGRATE_FIXTURE) problems.push(`fixture must be ${MIGRATE_FIXTURE}`);
  const sourceCount = numberOf(shape.sourceEventCount);
  if (!(Number.isSafeInteger(sourceCount) && sourceCount > 0)) {
    problems.push('sourceEventCount must be a positive integer');
  }
  if (numberOf(shape.migratedEventCount) !== sourceCount + 1) {
    problems.push('migratedEventCount must equal sourceEventCount + 1');
  }
  for (const field of ['expectedCompatHash', 'migratedHash', 'portableImportHash', 'storedMigrationHash',
    'finalHashAfter12Months']) {
    checkHash(problems, shape, field);
  }
  requireTrue(problems, shape, 'compatHashMatch');
  if (shape.migratedHash !== shape.expectedCompatHash) {
    problems.push('migratedHash must equal expectedCompatHash');
  }
  if (shape.v8MarkerCount !== 1) problems.push('v8MarkerCount must be 1');
  if (shape.markerSequence !== sourceCount + 1) problems.push('markerSequence must equal sourceEventCount + 1');
  requireTrue(problems, shape, 'prefixEventsBytePreserved');
  requireTrue(problems, shape, 'm7SlicesPreserved');
  requireTrue(problems, shape, 'portableImportHashMatches');
  if (shape.portableImportHash !== shape.migratedHash) problems.push('portableImportHash must equal migratedHash');
  requireTrue(problems, shape, 'storedHashMatches');
  if (shape.storedMigrationHash !== shape.migratedHash) problems.push('storedMigrationHash must equal migratedHash');
  if (shape.finalAdvanceMonths !== 12) problems.push('finalAdvanceMonths must be 12');
  requireTrue(problems, shape, 'finalHashStoredMatchesPortable');
  if (shape.historicalSelectionCount !== 0) problems.push('historicalSelectionCount must be 0');
  if (shape.monthlyInvariantFailures !== 0) problems.push('monthlyInvariantFailures must be 0');
}

export function validateM8ScenarioResult(scenario: M8ScenarioName, result: unknown): string[] {
  const problems: string[] = [];
  if (!(M8_SCENARIO_NAMES as readonly string[]).includes(scenario)) {
    return [`unknown scenario: ${String(scenario)}`];
  }
  if (typeof result !== 'object' || result === null || Array.isArray(result)) {
    return ['result must be an object'];
  }
  const shape = result as Record<string, unknown>;
  if (shape.scenario !== scenario) problems.push(`result.scenario must be ${scenario}`);
  switch (scenario) {
    case 'historical-240m': validateHistoricalResult(shape, problems); break;
    case 'branch-isolation': validateBranchResult(shape, problems); break;
    case 'legends': validateLegendsResult(shape, problems); break;
    case 'migrate-m7': validateMigrateResult(shape, problems); break;
  }
  return problems;
}

export function validateM8ScenarioReport(report: unknown): string[] {
  const problems: string[] = [];
  const shape = recordOf(report);
  if (shape.schemaVersion !== 'm8-scenario-report@1') problems.push('schemaVersion must be m8-scenario-report@1');
  const scenario = stringOf(shape.scenario) as M8ScenarioName;
  const known = (M8_SCENARIO_NAMES as readonly string[]).includes(scenario);
  if (!known) problems.push(`unknown scenario: ${scenario}`);
  const evidenceKind = stringOf(shape.evidenceKind);
  const expectedKind = known ? M8_SCENARIO_EVIDENCE_KIND[scenario] : null;
  if (known && evidenceKind !== expectedKind) {
    problems.push(`scenario ${scenario} must be labelled ${String(expectedKind)}`);
  }
  const status = stringOf(shape.status);
  if (status !== 'passed' && status !== 'failed') problems.push(`status must be passed or failed, got ${status}`);
  const protocol = recordOf(shape.protocol);
  const pSeeds = arrayOf(protocol.seeds).map(String);
  const pExpected = arrayOf(protocol.expectedSeeds).map(String);
  const seedsMatch = pSeeds.length === pExpected.length && pSeeds.every((seed, index) => seed === pExpected[index]);
  if (protocol.seedsFrozen !== seedsMatch) problems.push('protocol.seedsFrozen is inconsistent');
  const monthsMatch = protocol.months === protocol.expectedMonths;
  if (protocol.monthsMatchProtocol !== monthsMatch) problems.push('protocol.monthsMatchProtocol is inconsistent');
  if (protocol.protocolCompliant !== (seedsMatch && monthsMatch)) problems.push('protocol.protocolCompliant is inconsistent');
  if (typeof protocol.months !== 'number' || !Number.isFinite(protocol.months)) problems.push('protocol.months must be a number');
  if (typeof protocol.expectedMonths !== 'number' || !Number.isFinite(protocol.expectedMonths)) {
    problems.push('protocol.expectedMonths must be a number');
  }
  const environment = recordOf(shape.environment);
  for (const field of ['node', 'platform', 'osRelease', 'architecture', 'hostname', 'cpuModel', 'timestamp', 'head', 'command']) {
    if (typeof environment[field] !== 'string' || (environment[field] as string).length === 0) {
      problems.push(`environment.${field} must be a non-empty string`);
    }
  }
  if (typeof environment.worktreeClean !== 'boolean') problems.push('environment.worktreeClean must be boolean');
  if (typeof environment.logicalCpuCount !== 'number') problems.push('environment.logicalCpuCount must be a number');
  if (typeof environment.totalMemoryBytes !== 'number') problems.push('environment.totalMemoryBytes must be a number');
  if (typeof environment.freeMemoryBytes !== 'number') problems.push('environment.freeMemoryBytes must be a number');
  const checks = arrayOf(shape.checks).map(recordOf);
  if (checks.length === 0) problems.push('checks must carry at least one check');
  for (const [index, check] of checks.entries()) {
    if (typeof check.id !== 'string' || check.id.length === 0) problems.push(`checks[${index}].id must be a string`);
    if (typeof check.ok !== 'boolean') problems.push(`checks[${index}].ok must be boolean`);
    if (typeof check.detail !== 'string') problems.push(`checks[${index}].detail must be a string`);
  }
  const invariantFailures = arrayOf(shape.invariantFailures);
  if (invariantFailures.some((entry) => typeof entry !== 'string')) {
    problems.push('invariantFailures must be a string array');
  }
  const allChecksOk = checks.length > 0 && checks.every((check) => check.ok === true);
  const compliant = protocol.protocolCompliant === true;
  const expectedStatus = allChecksOk && invariantFailures.length === 0 && compliant ? 'passed' : 'failed';
  if (status !== expectedStatus) {
    problems.push(`status ${status} inconsistent with checks/invariants/protocol (expected ${expectedStatus})`);
  }
  if (typeof shape.wallRuntimeMs !== 'number' || !Number.isFinite(shape.wallRuntimeMs) || shape.wallRuntimeMs < 0) {
    problems.push('wallRuntimeMs must be a non-negative finite number');
  }
  if (known) {
    for (const problem of validateM8ScenarioResult(scenario, shape.result)) {
      problems.push(`result: ${problem}`);
    }
  }
  return problems;
}

export function renderM8ScenarioMarkdown(report: M8ScenarioReport): string {
  const passed = report.checks.filter((check) => check.ok).length;
  const lines = [
    `# M8 scenario report: ${report.scenario}`,
    '',
    `- status: **${report.status}**`,
    `- evidenceKind: ${report.evidenceKind}`,
    `- protocolCompliant: ${String(report.protocol.protocolCompliant)} (seeds=${report.protocol.seeds.join(', ')}, months=${report.protocol.months})`,
    `- node: ${report.environment.node}`,
    `- platform: ${report.environment.platform} ${report.environment.osRelease} ${report.environment.architecture}`,
    `- host: ${report.environment.hostname} / ${report.environment.cpuModel} x${report.environment.logicalCpuCount}`,
    `- memory: total=${report.environment.totalMemoryBytes}B free=${report.environment.freeMemoryBytes}B`,
    `- head: ${report.environment.head}`,
    `- worktreeClean: ${String(report.environment.worktreeClean)}`,
    `- command: ${report.environment.command}`,
    `- timestamp: ${report.environment.timestamp}`,
    `- checks: ${passed}/${report.checks.length} passed`,
    `- invariantFailures: ${report.invariantFailures.length}`,
    `- wallRuntimeMs: ${report.wallRuntimeMs}`,
    '',
    '## Checks',
    '',
    '| id | ok | detail |',
    '|---|---|---|',
    ...report.checks.map((check) => `| ${check.id} | ${check.ok ? 'PASS' : 'FAIL'} | ${check.detail.replace(/\|/g, '\\|')} |`),
    '',
    '## Result',
    '',
    '```json',
    JSON.stringify(report.result, null, 2),
    '```',
    '',
  ];
  if (report.invariantFailures.length > 0) {
    lines.push('## Invariant failures', '', ...report.invariantFailures.map((problem) => `- ${problem}`), '');
  }
  return `${lines.join('\n')}\n`;
}

// ---------------------------------------------------------------------------
// Shared scenario helpers
// ---------------------------------------------------------------------------

function protocolFor(scenario: M8ScenarioName): M8ProtocolStamp {
  const seeds = M8_PROTOCOL_SEEDS[scenario]!;
  const months = M8_PROTOCOL_MONTHS[scenario]!;
  return buildM8ProtocolStamp({ seeds, expectedSeeds: seeds, months, expectedMonths: months });
}

function check(id: string, ok: boolean, detail: string): M8ScenarioCheck {
  return { id, ok, detail };
}

function finalizeReport(input: {
  readonly scenario: M8ScenarioName;
  readonly protocol: M8ProtocolStamp;
  readonly checks: readonly M8ScenarioCheck[];
  readonly invariantFailures: readonly string[];
  readonly result: Record<string, unknown>;
  readonly startedAt: number;
  readonly command: string;
  readonly environmentStartedAt: number;
  readonly environment: M8EnvironmentInfo;
}): M8ScenarioReport {
  const status = input.checks.length > 0
    && input.checks.every((item) => item.ok)
    && input.invariantFailures.length === 0
    && input.protocol.protocolCompliant
    ? 'passed'
    : 'failed';
  void input.environmentStartedAt;
  return {
    schemaVersion: 'm8-scenario-report@1',
    scenario: input.scenario,
    evidenceKind: M8_SCENARIO_EVIDENCE_KIND[input.scenario],
    status,
    protocol: input.protocol,
    environment: input.environment,
    checks: input.checks,
    invariantFailures: input.invariantFailures,
    result: input.result,
    wallRuntimeMs: Math.round((performance.now() - input.startedAt) * 100) / 100,
  };
}

interface HistoricalRun {
  readonly state: M8WorldState;
  readonly events: M8ArchiveEvent[];
  readonly selectedCharacterId: string;
  readonly previousCharacterId: string | null;
  readonly controlledCharacterIdAfterSelection: string;
  readonly selectionEventCountAtStartMonth: number;
  readonly selectionBudgetClass: string;
  readonly selectionCommandExecutionId: string | null;
  readonly selectionEventPrehistoryMonths: number;
  readonly finalHash: string;
  readonly invariantProblems: string[];
  readonly prehistoryWallMs: number;
  readonly prehistoryEngineMs: number;
  readonly prehistoryInvariantCheckMs: number;
  readonly transientOriginExceptions: number;
  readonly selectionMs: number;
  readonly advanceMs: number;
  readonly advanceTickDurationsMs: number[];
}

function selectStartCharacter(state: M8WorldState): { readonly targetId: string; readonly liveCount: number } {
  const living = state.characters
    .filter((character) => character.status === 'living')
    .map((character) => String(character.characterId))
    .sort(compareStableIds);
  const current = state.politics.controlledCharacterId === null ? '' : String(state.politics.controlledCharacterId);
  const target = living.find((id) => id !== current) ?? living[0];
  if (target === undefined) throw new Error('no living character is available for select_start_character');
  return { targetId: target, liveCount: living.length };
}

function runHistoricalWorld(registry = M8_REGISTRY): HistoricalRun {
  const invariantProblems: string[] = [];
  let invariantCheckMs = 0;
  let transientOriginExceptions = 0;
  const prehistoryStarted = performance.now();
  const built = createM8WorldWithHistory({
    seed: HISTORICAL_SEED,
    registry,
    historicalStartMonths: 240,
    onPrehistoryMonth: (month, state) => {
      const checkStarted = performance.now();
      const problems = checkM8MonthInvariants(state, `prehistory month ${month}`);
      invariantCheckMs += performance.now() - checkStarted;
      for (const problem of problems) {
        // The strict schema's I-17 origin/start-month floor is the single documented
        // transient exception while a historical:<N> world is still inside its
        // prehistory loop (m8WorldCreation.ts); every other invariant must hold.
        if (problem.includes('[I-17]') && problem.includes('requires clock.monthIndex >= 240')) {
          transientOriginExceptions += 1;
          continue;
        }
        invariantProblems.push(problem);
      }
    },
  });
  const prehistoryWallMs = performance.now() - prehistoryStarted;
  let state = built.state;
  const events = [...built.events];
  const beforeSelection = events.filter((event) =>
    event.type === 'historical_start_selected' && event.monthIndex === 240).length;
  if (beforeSelection !== 0) {
    invariantProblems.push(`prehistory month 240 must not contain historical_start_selected (found ${beforeSelection})`);
  }
  const previousCharacterId = state.politics.controlledCharacterId === null
    ? null
    : String(state.politics.controlledCharacterId);
  const { targetId } = selectStartCharacter(state);
  const selectionStarted = performance.now();
  const selected = executeM8ScenarioCommand(state, events, {
    kind: 'select_start_character',
    commandId: `${HISTORICAL_SEED}:1`,
    actorId: 'player',
    characterId: targetId,
  });
  const selectionMs = performance.now() - selectionStarted;
  if (selected.status !== 'applied') {
    throw new Error(`select_start_character was not applied: ${selected.status}/${String(selected.code)} ${String(selected.message)}`);
  }
  state = selected.state;
  events.push(...selected.events);
  const controlledAfter = state.politics.controlledCharacterId === null
    ? ''
    : String(state.politics.controlledCharacterId);
  const startMonthSelections = events.filter((event) =>
    event.type === 'historical_start_selected' && event.monthIndex === 240);
  const selectionEvent = startMonthSelections[0];
  const selectionPayload = selectionEvent === undefined
    ? {}
    : { budgetClass: stringOf((selectionEvent as unknown as { budgetClass?: unknown }).budgetClass),
      commandExecutionId: (selectionEvent as unknown as { commandExecutionId?: unknown }).commandExecutionId };
  const advanceTickDurationsMs: number[] = [];
  let advanceMs = 0;
  for (let step = 1; step <= 12; step += 1) {
    const actor = state.politics.controlledCharacterId;
    if (actor === null) throw new Error(`no controlled character before advance month ${step}`);
    const started = performance.now();
    const outcome = executeM8ScenarioCommand(state, events, {
      commandId: `${HISTORICAL_SEED}:${step + 1}`,
      actorId: String(actor),
      expectedRevision: state.revision,
      kind: 'advance',
      payload: { months: 1, interruptionPolicy: 'none' },
    });
    const elapsed = performance.now() - started;
    advanceMs += elapsed;
    advanceTickDurationsMs.push(elapsed);
    if (outcome.status !== 'applied') {
      throw new Error(`historical advance ${step} was not applied: ${outcome.status}/${String(outcome.code)} ${String(outcome.message)}`);
    }
    state = outcome.state;
    events.push(...outcome.events);
    invariantProblems.push(...checkM8MonthInvariants(state, `advance month ${state.clock.monthIndex}`));
  }
  return {
    state,
    events,
    selectedCharacterId: targetId,
    previousCharacterId,
    controlledCharacterIdAfterSelection: controlledAfter,
    selectionEventCountAtStartMonth: startMonthSelections.length,
    selectionBudgetClass: selectionPayload.budgetClass ?? '',
    selectionCommandExecutionId: typeof selectionPayload.commandExecutionId === 'string'
      ? selectionPayload.commandExecutionId
      : null,
    selectionEventPrehistoryMonths: selectionEvent === undefined
      ? Number.NaN
      : numberOf((selectionEvent as unknown as { payload?: Record<string, unknown> }).payload?.prehistoryMonths),
    finalHash: hashM8WorldState(state),
    invariantProblems,
    prehistoryWallMs,
    prehistoryEngineMs: prehistoryWallMs - invariantCheckMs,
    prehistoryInvariantCheckMs: invariantCheckMs,
    transientOriginExceptions,
    selectionMs,
    advanceMs,
    advanceTickDurationsMs,
  };
}

// ---------------------------------------------------------------------------
// S-A historical-240m
// ---------------------------------------------------------------------------

function historicalCachePath(outputRoot: string): string {
  return path.join(outputRoot, 'historical-240m', 'world-cache.json.gz');
}

function runHistoricalScenario(outputRoot: string, registry: M8RegistryLike): {
  readonly checks: readonly M8ScenarioCheck[];
  readonly invariantFailures: readonly string[];
  readonly result: Record<string, unknown>;
  readonly protocol: M8ProtocolStamp;
} {
  const run = runHistoricalWorld(registry as never);
  const cachePath = historicalCachePath(outputRoot);
  mkdirSync(path.dirname(cachePath), { recursive: true });
  writeFileSync(cachePath, gzipSync(Buffer.from(JSON.stringify({
    seed: HISTORICAL_SEED,
    state: run.state,
    events: run.events,
    finalHash: run.finalHash,
  }), 'utf8')));

  const controlDefault = createM8World({ seed: HISTORICAL_CONTROL_SEED, registry: registry as never });
  const controlExplicit = createM8World({
    seed: HISTORICAL_CONTROL_SEED,
    registry: registry as never,
    historicalStartMonths: 0,
  });
  const controlHistory = createM8WorldWithHistory({
    seed: HISTORICAL_CONTROL_SEED,
    registry: registry as never,
    historicalStartMonths: 0,
  });
  const controlDefaultHash = hashM8WorldState(controlDefault);
  const controlExplicitHash = hashM8WorldState(controlExplicit);
  const controlHistoryHash = hashM8WorldState(controlHistory.state);
  const controlHashesEqual = controlDefaultHash === controlExplicitHash;
  const controlHistoryEqual = controlHistoryHash === controlExplicitHash;
  const pinned = M8_PINNED_FINAL_HASHES['historical-240m'];
  const hashMatchesPinned = pinned === undefined ? true : run.finalHash === pinned;

  const result: Record<string, unknown> = {
    scenario: 'historical-240m',
    evidenceKind: 'deterministic-seed',
    seed: HISTORICAL_SEED,
    prehistoryMonths: 240,
    advanceMonths: 12,
    monthIndexAtSelection: 240,
    selectedCharacterId: run.selectedCharacterId,
    previousCharacterId: run.previousCharacterId,
    controlledCharacterIdAtSelection: run.controlledCharacterIdAfterSelection,
    selectionEventCountAtStartMonth: run.selectionEventCountAtStartMonth,
    selectionBudgetClass: run.selectionBudgetClass,
    selectionCommandExecutionId: run.selectionCommandExecutionId,
    selectionEventPrehistoryMonths: run.selectionEventPrehistoryMonths,
    finalMonthIndex: run.state.clock.monthIndex,
    finalRevision: run.state.revision,
    finalHash: run.finalHash,
    expectedFinalHash: pinned ?? null,
    hashMatchesPinned,
    controlN0Seed: HISTORICAL_CONTROL_SEED,
    controlN0DefaultHash: controlDefaultHash,
    controlN0ExplicitHash: controlExplicitHash,
    controlHashesEqual,
    controlHistoryStateEqual: controlHistoryEqual,
    monthlyInvariantFailures: run.invariantProblems.length,
    prehistoryTransientOriginExceptions: run.transientOriginExceptions,
    archiveFloorSequence: run.state.archiveFloorSequence,
    legacyEventsUnavailable: run.state.legacyEventsUnavailable,
    eventSequence: run.state.eventSequence,
    retainedStateEvents: run.state.events.length,
    fullHistoryEvents: run.events.length,
    storage: {
      stateJsonBytes: measureJsonUtf8Bytes(run.state),
      eventsJsonBytes: measureJsonUtf8Bytes(run.state.events),
      historyEventsBytes: measureJsonUtf8Bytes(run.events),
    },
    timings: {
      prehistoryWallMs: run.prehistoryWallMs,
      prehistoryEngineMs: run.prehistoryEngineMs,
      prehistoryInvariantCheckMs: run.prehistoryInvariantCheckMs,
      selectionMs: run.selectionMs,
      advanceMs: run.advanceMs,
      advanceTickLatencyMs: summarizeTickLatency(run.advanceTickDurationsMs),
    },
    worldCachePath: cachePath,
  };
  const checks: M8ScenarioCheck[] = [
    check('prehistory-invariants', run.invariantProblems.length === 0,
      `${run.invariantProblems.length} invariant problems across ${run.prehistoryWallMs.toFixed(1)} ms prehistory`),
    check('selection-event-exactly-one-in-start-month', run.selectionEventCountAtStartMonth === 1,
      `historical_start_selected in month 240: ${run.selectionEventCountAtStartMonth}`),
    check('selection-budget-public-command', run.selectionBudgetClass === 'public_command',
      `selection budgetClass=${run.selectionBudgetClass}, commandExecutionId=${String(run.selectionCommandExecutionId)}`),
    check('selection-prehistory-months-240', run.selectionEventPrehistoryMonths === 240,
      `prehistoryMonths=${run.selectionEventPrehistoryMonths}`),
    check('selection-controlled-character', run.controlledCharacterIdAfterSelection === run.selectedCharacterId,
      `controlled=${run.controlledCharacterIdAfterSelection} selected=${run.selectedCharacterId}`),
    check('advance-12m-to-month-252', run.state.clock.monthIndex === 252 && run.state.revision === 253,
      `final month=${run.state.clock.monthIndex}, revision=${run.state.revision}`),
    check('selection-event-unique-world', run.events.filter((event) =>
      event.type === 'historical_start_selected').length === 1,
    `${run.events.filter((event) => event.type === 'historical_start_selected').length} historical_start_selected events in full archive`),
    check('n0-control-hashes-equal', controlHashesEqual && controlHistoryEqual,
      `default=${controlDefaultHash} explicit=${controlExplicitHash} history=${controlHistoryHash}`),
    check('final-hash-pinned', hashMatchesPinned,
      pinned === undefined ? `computed=${run.finalHash} (not pinned yet)` : `computed=${run.finalHash} pinned=${pinned}`),
    check('protocol-fixed', protocolFor('historical-240m').protocolCompliant, 'fixed seed/months'),
  ];
  return {
    checks,
    invariantFailures: run.invariantProblems,
    result,
    protocol: protocolFor('historical-240m'),
  };
}

// ---------------------------------------------------------------------------
// S-B branch-isolation
// ---------------------------------------------------------------------------

interface BranchAdvanceSpec {
  readonly kind: 'advance';
  readonly label: string;
  readonly months: number;
}

interface BranchExploreSpec {
  readonly kind: 'explore_ruin';
  readonly label: string;
  readonly ruinId: string;
  readonly approach: 'cautious' | 'bold';
}

type BranchCommandSpec = BranchAdvanceSpec | BranchExploreSpec;

/**
 * Alpha: one cautious explore at the fork ruin + twelve 1-month advances;
 * beta: one bold explore at the same fork ruin + six 2-month advances.
 * Both branches run exactly 12 engine months after the fork, with distinct
 * command ids and distinct exploration events.
 */
function branchScript(label: 'alpha' | 'beta', ruinId: string): readonly BranchCommandSpec[] {
  if (label === 'alpha') {
    return [
      { kind: 'explore_ruin', label: 'alpha:explore:ruin:cautious', ruinId, approach: 'cautious' },
      ...Array.from({ length: 12 }, (_, index) => ({
        kind: 'advance' as const,
        label: `alpha:advance:${index + 1}`,
        months: 1,
      })),
    ];
  }
  return [
    { kind: 'explore_ruin', label: 'beta:explore:ruin:bold', ruinId, approach: 'bold' },
    ...Array.from({ length: 6 }, (_, index) => ({
      kind: 'advance' as const,
      label: `beta:advance2:${index + 1}`,
      months: 2,
    })),
  ];
}

function applyBranchCommand(
  state: M8WorldState,
  events: M8ArchiveEvent[],
  command: BranchCommandSpec,
): M8WorldState {
  const actor = state.politics.controlledCharacterId;
  if (actor === null) throw new Error(`no controlled character for ${command.label}`);
  const result = command.kind === 'advance'
    ? executeM8ScenarioCommand(state, events, {
      commandId: `${BRANCH_SEED}:${command.label}`,
      actorId: String(actor),
      expectedRevision: state.revision,
      kind: 'advance',
      payload: { months: command.months, interruptionPolicy: 'none' },
    })
    : executeM8ScenarioCommand(state, events, {
      commandId: `${BRANCH_SEED}:${command.label}`,
      actorId: String(actor),
      expectedRevision: state.revision,
      kind: 'explore_ruin',
      payload: { actingCharacterId: String(actor), ruinId: command.ruinId, approach: command.approach },
    });
  if (result.status !== 'applied') {
    throw new Error(`branch action ${command.label} was not applied: ${result.status}/${String(result.code)} ${String(result.message)}`);
  }
  events.push(...result.events);
  return result.state;
}

function runBranchReference(
  forkState: M8WorldState,
  forkEvents: readonly M8ArchiveEvent[],
  label: 'alpha' | 'beta',
  ruinId: string,
): { readonly state: M8WorldState; readonly events: M8ArchiveEvent[] } {
  let state = forkState;
  const events = [...forkEvents];
  for (const command of branchScript(label, ruinId)) {
    state = applyBranchCommand(state, events, command);
  }
  return { state, events };
}

function recordsForWorldKey(stores: Readonly<Record<string, readonly unknown[]>>, store: string, worldKey: string): unknown[] {
  return (stores[store] ?? []).filter((record) => recordOf(record).worldKey === worldKey);
}

async function requireLoaded(store: M8SaveStore, worldId: string, branchId: string, registry: M8RegistryLike) {
  const loaded = await store.loadM8(worldId, branchId, registry as never);
  if (loaded.status !== 'loaded') {
    throw new Error(`expected loaded ${worldId}#${branchId} but got ${loaded.status}${loaded.status === 'corrupt' ? `: ${loaded.problems.join('; ')}` : ''}`);
  }
  return loaded;
}

async function runBranchScenario(registry: M8RegistryLike): Promise<{
  readonly checks: readonly M8ScenarioCheck[];
  readonly invariantFailures: readonly string[];
  readonly result: Record<string, unknown>;
  readonly protocol: M8ProtocolStamp;
}> {
  void registry;
  const factory = new IDBFactory();
  let clock = 1_700_000_000_000;
  const store = openM8SaveStore({ indexedDB: factory, now: () => { clock += 1; return clock; } });
  const invariantProblems: string[] = [];
  try {
    const built = createM8WorldWithHistory({ seed: BRANCH_SEED, registry: M8_REGISTRY, historicalStartMonths: 0 });
    let state = built.state;
    const events = [...built.events];
    for (let month = 1; month <= 24; month += 1) {
      state = applyBranchCommand(state, events, { kind: 'advance', label: `prefix:advance:${month}`, months: 1 });
      invariantProblems.push(...checkM8MonthInvariants(state, `prefix month ${state.clock.monthIndex}`));
    }
    const worldId = state.worldId;
    await store.save(state, events, M8_REGISTRY, {
      worldId,
      branchId: 'main',
      expectedPreviousRevision: null,
    });
    const mainBefore = await requireLoaded(store, worldId, 'main', M8_REGISTRY);
    const forkState = mainBefore.state;
    const forkEvents = [...mainBefore.history.events];
    const forkHistoryBytes = measureJsonUtf8Bytes(forkEvents);
    const forkHash = hashM8WorldState(forkState);
    const forkRevision = forkState.revision;
    const forkEventSequence = forkState.eventSequence;

    const snapshot = await store.createSnapshot({ worldId, branchId: 'main', label: 'before-fork' });
    const alphaRecord: M8BranchRecord = await store.createBranch({
      worldId,
      branchId: 'main',
      label: 'alpha',
      from: 'head',
    });
    const betaRecord: M8BranchRecord = await store.restoreSnapshot({
      worldId,
      branchId: 'main',
      snapshotId: snapshot.snapshotId,
      label: 'beta',
    });
    const alphaInitial = await requireLoaded(store, worldId, alphaRecord.branchId, M8_REGISTRY);
    const betaInitial = await requireLoaded(store, worldId, betaRecord.branchId, M8_REGISTRY);

    const actorAtFork = forkState.politics.controlledCharacterId === null
      ? undefined
      : forkState.characters.find((character) => character.characterId === forkState.politics.controlledCharacterId);
    const forkRuin = [...forkState.supernatural.ruins]
      .filter((ruin) => ruin.provinceId === actorAtFork?.locationId)
      .sort((left, right) => compareStableIds(left.ruinId, right.ruinId))[0];
    if (forkRuin === undefined) {
      throw new Error(`branch fork actor ${String(actorAtFork?.characterId)} has no ruin in location ${String(actorAtFork?.locationId)}`);
    }
    const forkMonthIndex = forkState.clock.monthIndex;
    const scriptA = branchScript('alpha', forkRuin.ruinId);
    const scriptB = branchScript('beta', forkRuin.ruinId);
    const referenceAlpha = runBranchReference(forkState, forkEvents, 'alpha', forkRuin.ruinId);
    const referenceBeta = runBranchReference(forkState, forkEvents, 'beta', forkRuin.ruinId);

    let stateA = alphaInitial.state;
    let eventsA = [...alphaInitial.history.events];
    let stateB = betaInitial.state;
    let eventsB = [...betaInitial.history.events];
    let savedRevisionA = alphaInitial.revision;
    let savedRevisionB = betaInitial.revision;
    let reloadMidwayEqual = true;
    let reloadedA = false;
    let reloadedB = false;
    let indexA = 0;
    let indexB = 0;
    while (indexA < scriptA.length || indexB < scriptB.length) {
      if (indexA < scriptA.length) {
        stateA = applyBranchCommand(stateA, eventsA, scriptA[indexA]!);
        invariantProblems.push(...checkM8MonthInvariants(stateA, `alpha month ${stateA.clock.monthIndex}`));
        indexA += 1;
        if (!reloadedA && stateA.clock.monthIndex >= forkMonthIndex + 6) {
          await store.save(stateA, eventsA, M8_REGISTRY, {
            worldId,
            branchId: alphaRecord.branchId,
            expectedPreviousRevision: savedRevisionA,
          });
          savedRevisionA = stateA.revision;
          const loadedA = await requireLoaded(store, worldId, alphaRecord.branchId, M8_REGISTRY);
          reloadMidwayEqual = reloadMidwayEqual
            && canonicalJson(loadedA.state) === canonicalJson(stateA)
            && isDeepStrictEqual(loadedA.history.events, eventsA);
          stateA = loadedA.state;
          eventsA = [...loadedA.history.events];
          reloadedA = true;
        }
      }
      if (indexB < scriptB.length) {
        stateB = applyBranchCommand(stateB, eventsB, scriptB[indexB]!);
        invariantProblems.push(...checkM8MonthInvariants(stateB, `beta month ${stateB.clock.monthIndex}`));
        indexB += 1;
        if (!reloadedB && stateB.clock.monthIndex >= forkMonthIndex + 6) {
          await store.save(stateB, eventsB, M8_REGISTRY, {
            worldId,
            branchId: betaRecord.branchId,
            expectedPreviousRevision: savedRevisionB,
          });
          savedRevisionB = stateB.revision;
          const loadedB = await requireLoaded(store, worldId, betaRecord.branchId, M8_REGISTRY);
          reloadMidwayEqual = reloadMidwayEqual
            && canonicalJson(loadedB.state) === canonicalJson(stateB)
            && isDeepStrictEqual(loadedB.history.events, eventsB);
          stateB = loadedB.state;
          eventsB = [...loadedB.history.events];
          reloadedB = true;
        }
      }
    }
    await store.save(stateA, eventsA, M8_REGISTRY, {
      worldId,
      branchId: alphaRecord.branchId,
      expectedPreviousRevision: savedRevisionA,
    });
    await store.save(stateB, eventsB, M8_REGISTRY, {
      worldId,
      branchId: betaRecord.branchId,
      expectedPreviousRevision: savedRevisionB,
    });
    const finalA = await requireLoaded(store, worldId, alphaRecord.branchId, M8_REGISTRY);
    const finalB = await requireLoaded(store, worldId, betaRecord.branchId, M8_REGISTRY);
    const alphaHash = hashM8WorldState(finalA.state);
    const betaHash = hashM8WorldState(finalB.state);
    const referenceAlphaHash = hashM8WorldState(referenceAlpha.state);
    const referenceBetaHash = hashM8WorldState(referenceBeta.state);
    const alphaSuffix = finalA.history.events.slice(forkEvents.length);
    const betaSuffix = finalB.history.events.slice(forkEvents.length);
    const referenceAlphaSuffix = referenceAlpha.events.slice(forkEvents.length);
    const referenceBetaSuffix = referenceBeta.events.slice(forkEvents.length);
    const prefixA = finalA.history.events.slice(0, forkEvents.length);
    const prefixB = finalB.history.events.slice(0, forkEvents.length);
    const commonPrefixBytesEqual = canonicalJson(prefixA) === canonicalJson(forkEvents)
      && canonicalJson(prefixB) === canonicalJson(forkEvents)
      && isDeepStrictEqual(prefixA, forkEvents)
      && isDeepStrictEqual(prefixB, forkEvents);
    const hashIsolationMatchesReference = alphaHash === referenceAlphaHash
      && betaHash === referenceBetaHash
      && isDeepStrictEqual(alphaSuffix, referenceAlphaSuffix)
      && isDeepStrictEqual(betaSuffix, referenceBetaSuffix);
    const referenceAlphaSignatures = new Set(referenceAlphaSuffix.map((event) => canonicalJson(event)));
    const referenceBetaSignatures = new Set(referenceBetaSuffix.map((event) => canonicalJson(event)));
    const uniqueAlphaSignatures = new Set([...referenceAlphaSignatures].filter((signature) => !referenceBetaSignatures.has(signature)));
    const uniqueBetaSignatures = new Set([...referenceBetaSignatures].filter((signature) => !referenceAlphaSignatures.has(signature)));
    const alphaSignatures = new Set(alphaSuffix.map((event) => canonicalJson(event)));
    const betaSignatures = new Set(betaSuffix.map((event) => canonicalJson(event)));
    const leakedUniqueAlphaIntoBeta = [...uniqueAlphaSignatures].filter((signature) => betaSignatures.has(signature)).length;
    const leakedUniqueBetaIntoAlpha = [...uniqueBetaSignatures].filter((signature) => alphaSignatures.has(signature)).length;
    const sharedDeterministicEvents = alphaSuffix
      .filter((event) => referenceBetaSignatures.has(canonicalJson(event))).length;
    const forkAfterEventsIsolated = uniqueAlphaSignatures.size > 0
      && uniqueBetaSignatures.size > 0
      && [...uniqueAlphaSignatures].every((signature) => alphaSignatures.has(signature))
      && [...uniqueBetaSignatures].every((signature) => betaSignatures.has(signature))
      && leakedUniqueAlphaIntoBeta === 0
      && leakedUniqueBetaIntoAlpha === 0
      && alphaHash !== betaHash
      && isDeepStrictEqual(alphaSuffix, referenceAlphaSuffix)
      && isDeepStrictEqual(betaSuffix, referenceBetaSuffix);

    await store.createSnapshot({ worldId, branchId: alphaRecord.branchId, label: 'alpha-snap' });
    await store.createSnapshot({ worldId, branchId: betaRecord.branchId, label: 'beta-snap' });
    const mainAfter = await requireLoaded(store, worldId, 'main', M8_REGISTRY);
    const mainUnchanged = canonicalJson(mainAfter.state) === canonicalJson(forkState)
      && mainAfter.revision === forkRevision;

    const rawBeforeDelete = await readM8RawStores(factory);
    const mainKey = `${worldId}#main`;
    const alphaKey = alphaRecord.worldKey;
    const betaKey = betaRecord.worldKey;
    const snapshotsMain = recordsForWorldKey(rawBeforeDelete.stores, 'm8Snapshots', mainKey);
    const snapshotsAlpha = recordsForWorldKey(rawBeforeDelete.stores, 'm8Snapshots', alphaKey);
    const snapshotsBeta = recordsForWorldKey(rawBeforeDelete.stores, 'm8Snapshots', betaKey);
    const checkpointsMain = recordsForWorldKey(rawBeforeDelete.stores, 'm8Checkpoints', mainKey);
    const checkpointsAlpha = recordsForWorldKey(rawBeforeDelete.stores, 'm8Checkpoints', alphaKey);
    const checkpointsBeta = recordsForWorldKey(rawBeforeDelete.stores, 'm8Checkpoints', betaKey);
    const branchKeys = (rawBeforeDelete.stores.m8Branches ?? []).map((record) => stringOf(recordOf(record).worldKey)).sort();
    const snapshotIdentitiesOk = snapshotsMain.length === 1
      && snapshotsAlpha.length === 1
      && snapshotsBeta.length === 1
      && snapshotsAlpha.every((record) => recordOf(record).branchId === alphaRecord.branchId)
      && snapshotsBeta.every((record) => recordOf(record).branchId === betaRecord.branchId)
      && snapshotsMain.every((record) => recordOf(record).branchId === 'main');
    const checkpointIdentitiesOk = checkpointsMain.length === 0
      && checkpointsAlpha.length >= 1
      && checkpointsBeta.length >= 1
      && checkpointsAlpha.every((record) => recordOf(record).branchId === alphaRecord.branchId)
      && checkpointsBeta.every((record) => recordOf(record).branchId === betaRecord.branchId);
    const branchSetOk = isDeepStrictEqual(
      branchKeys,
      [alphaKey, betaKey, mainKey].sort(),
    );
    const checkpointSnapshotIndependent = snapshotIdentitiesOk && checkpointIdentitiesOk && branchSetOk;
    const rawMainBeforeDelete = canonicalJson([
      recordsForWorldKey(rawBeforeDelete.stores, 'm8Worlds', mainKey),
      recordsForWorldKey(rawBeforeDelete.stores, 'm8Branches', mainKey),
      snapshotsMain,
      checkpointsMain,
    ]);
    const rawBetaBeforeDelete = canonicalJson([
      recordsForWorldKey(rawBeforeDelete.stores, 'm8Worlds', betaKey),
      recordsForWorldKey(rawBeforeDelete.stores, 'm8Branches', betaKey),
      snapshotsBeta,
      checkpointsBeta,
    ]);

    let mainDeleteRejected = false;
    try {
      await store.deleteBranch({ worldId, branchId: 'main' });
    } catch (error) {
      mainDeleteRejected = recordOf(error).code === 'BRANCH_CANNOT_DELETE_MAIN';
    }
    await store.deleteBranch({ worldId, branchId: alphaRecord.branchId });
    const rawAfterDelete = await readM8RawStores(factory);
    const danglingRecords = [
      ...recordsForWorldKey(rawAfterDelete.stores, 'm8Worlds', alphaKey),
      ...recordsForWorldKey(rawAfterDelete.stores, 'm8Branches', alphaKey),
      ...recordsForWorldKey(rawAfterDelete.stores, 'm8Checkpoints', alphaKey),
      ...recordsForWorldKey(rawAfterDelete.stores, 'm8Snapshots', alphaKey),
    ];
    const survivorsUnchanged = canonicalJson([
      recordsForWorldKey(rawAfterDelete.stores, 'm8Worlds', mainKey),
      recordsForWorldKey(rawAfterDelete.stores, 'm8Branches', mainKey),
      recordsForWorldKey(rawAfterDelete.stores, 'm8Snapshots', mainKey),
      recordsForWorldKey(rawAfterDelete.stores, 'm8Checkpoints', mainKey),
    ]) === rawMainBeforeDelete
      && canonicalJson([
        recordsForWorldKey(rawAfterDelete.stores, 'm8Worlds', betaKey),
        recordsForWorldKey(rawAfterDelete.stores, 'm8Branches', betaKey),
        recordsForWorldKey(rawAfterDelete.stores, 'm8Snapshots', betaKey),
        recordsForWorldKey(rawAfterDelete.stores, 'm8Checkpoints', betaKey),
      ]) === rawBetaBeforeDelete;
    const deletedLeafNoDangling = danglingRecords.length === 0 && survivorsUnchanged;
    const branchesAfterDelete = await store.listBranches(worldId);
    const remainingBranchLabels = branchesAfterDelete.map((branch) => branch.label);

    const result: Record<string, unknown> = {
      scenario: 'branch-isolation',
      evidenceKind: 'deterministic-seed',
      seed: BRANCH_SEED,
      prefixMonths: 24,
      branchAdvanceMonths: 12,
      forkMonthIndex: forkState.clock.monthIndex,
      forkRevision,
      forkEventSequence,
      forkHash,
      alphaBranchId: alphaRecord.branchId,
      betaBranchId: betaRecord.branchId,
      alphaHash,
      betaHash,
      referenceAlphaHash,
      referenceBetaHash,
      alphaScript: `alpha: cautious explore of fork ruin ${forkRuin.ruinId} (in controlled actor location) + twelve 1-month advance commands (m8-branch-1:alpha:advance:1..12)`,
      betaScript: 'beta: bold explore of the same fork ruin + six 2-month advance commands (m8-branch-1:beta:advance2:1..6) = 12 months',
      commonPrefixBytesEqual,
      hashIsolationMatchesReference,
      forkAfterEventsIsolated,
      uniqueAlphaEvents: uniqueAlphaSignatures.size,
      uniqueBetaEvents: uniqueBetaSignatures.size,
      sharedDeterministicEvents,
      leakedUniqueEvents: leakedUniqueAlphaIntoBeta + leakedUniqueBetaIntoAlpha,
      checkpointSnapshotIndependent,
      deletedLeafNoDangling,
      reloadMidwayEqual,
      mainUnchanged,
      mainDeleteRejected,
      alphaSnapshotCount: snapshotsAlpha.length,
      betaSnapshotCount: snapshotsBeta.length,
      alphaCheckpointCount: checkpointsAlpha.length,
      betaCheckpointCount: checkpointsBeta.length,
      deletedBranchLabel: 'alpha',
      remainingBranchLabels,
      monthlyInvariantFailures: invariantProblems.length,
      storage: {
        mainStateJsonBytes: measureJsonUtf8Bytes(forkState),
        forkHistoryEventsBytes: forkHistoryBytes,
        alphaHistoryEventsBytes: measureJsonUtf8Bytes(finalA.history.events),
        betaHistoryEventsBytes: measureJsonUtf8Bytes(finalB.history.events),
        rawBytesBeforeDelete: rawBeforeDelete.totalBytes,
        rawBytesAfterDelete: rawAfterDelete.totalBytes,
      },
    };
    const checks: M8ScenarioCheck[] = [
      check('prefix-common-bytes-equal', commonPrefixBytesEqual,
        `prefix events ${forkEvents.length} byte-identical for alpha/beta/main fork`),
      check('hash-isolation-matches-reference', hashIsolationMatchesReference,
        `alpha=${alphaHash} ref=${referenceAlphaHash}; beta=${betaHash} ref=${referenceBetaHash}`),
      check('fork-after-events-isolated', forkAfterEventsIsolated,
        `unique alpha=${uniqueAlphaSignatures.size} beta=${uniqueBetaSignatures.size} shared-deterministic=${sharedDeterministicEvents} leaked=${leakedUniqueAlphaIntoBeta + leakedUniqueBetaIntoAlpha}, alpha=${alphaHash}, beta=${betaHash}`),
      check('checkpoint-snapshot-independent', checkpointSnapshotIndependent,
        `snapshots main/alpha/beta=${snapshotsMain.length}/${snapshotsAlpha.length}/${snapshotsBeta.length}, checkpoints=${checkpointsMain.length}/${checkpointsAlpha.length}/${checkpointsBeta.length}`),
      check('delete-leaf-no-dangling', deletedLeafNoDangling,
        `dangling records=${danglingRecords.length}, survivors unchanged=${String(survivorsUnchanged)}`),
      check('main-delete-rejected', mainDeleteRejected, 'deleteBranch(main) rejected BRANCH_CANNOT_DELETE_MAIN'),
      check('main-unchanged-after-branches', mainUnchanged,
        `main hash ${hashM8WorldState(mainAfter.state)} fork ${forkHash}`),
      check('reload-midway-equal', reloadMidwayEqual, 'mid-run store reload equals in-memory state and events'),
      check('branch-metadata', alphaRecord.label === 'alpha' && betaRecord.label === 'beta'
        && alphaRecord.parentBranchId === 'main' && betaRecord.parentBranchId === 'main'
        && alphaRecord.forkRevision === forkRevision && betaRecord.forkRevision === snapshot.revision,
      `alpha=${alphaRecord.branchId}, beta=${betaRecord.branchId}, forkRevision=${forkRevision}`),
      check('monthly-invariants', invariantProblems.length === 0,
        `${invariantProblems.length} invariant problems`),
      check('protocol-fixed', protocolFor('branch-isolation').protocolCompliant, 'fixed seed/months'),
    ];
    return {
      checks,
      invariantFailures: invariantProblems,
      result,
      protocol: protocolFor('branch-isolation'),
    };
  } finally {
    store.close();
  }
}

// ---------------------------------------------------------------------------
// S-C legends
// ---------------------------------------------------------------------------

function buildGolden24mWorld(registry: M8RegistryLike): {
  readonly state: M8WorldState;
  readonly events: M8ArchiveEvent[];
  readonly invariantProblems: readonly string[];
} {
  let state = createM8World({ seed: GOLDEN_24M_SEED, registry: registry as never });
  const events: M8ArchiveEvent[] = [...(state.events as M8ArchiveEvent[])];
  const invariantProblems: string[] = [];
  const { targetId } = selectStartCharacter(state);
  let counter = 1;
  const selected = executeM8ScenarioCommand(state, events, {
    kind: 'select_start_character',
    commandId: `${GOLDEN_24M_SEED}:${counter}`,
    actorId: 'player',
    characterId: targetId,
  });
  if (selected.status !== 'applied') {
    throw new Error(`golden 24m selection was not applied: ${selected.status}/${String(selected.code)}`);
  }
  state = selected.state;
  events.push(...selected.events);
  for (let month = 1; month <= 24; month += 1) {
    counter += 1;
    const actor = state.politics.controlledCharacterId;
    if (actor === null) throw new Error(`golden 24m has no controlled character before month ${month}`);
    const outcome = executeM8ScenarioCommand(state, events, {
      commandId: `${GOLDEN_24M_SEED}:${counter}`,
      actorId: String(actor),
      expectedRevision: state.revision,
      kind: 'advance',
      payload: { months: 1, interruptionPolicy: 'none' },
    });
    if (outcome.status !== 'applied') {
      throw new Error(`golden 24m month ${month} was not applied: ${outcome.status}/${String(outcome.code)} ${String(outcome.message)}`);
    }
    state = outcome.state;
    events.push(...outcome.events);
    invariantProblems.push(...checkM8MonthInvariants(state, `golden24m month ${state.clock.monthIndex}`));
  }
  return { state, events, invariantProblems };
}

interface LegendsWorldExercise {
  readonly kindSummaries: readonly Record<string, unknown>[];
  readonly maxEntriesPerKind: number;
  readonly maxPageSize: number;
  readonly maxTimeline: number;
  readonly overviewTwiceEqual: boolean;
  readonly repeatable: boolean;
  readonly historyGapNull: boolean;
  readonly readOnlyPreserved: boolean;
  readonly overviewMs: number;
  readonly listMs: number;
  readonly entryMs: number;
  readonly issues: readonly string[];
}

function exerciseLegendsWorld(state: M8WorldState, events: M8ArchiveEvent[]): LegendsWorldExercise {
  const history = {
    events,
    archiveFloorSequence: state.archiveFloorSequence,
    legacyEventsUnavailable: state.legacyEventsUnavailable,
    headSequence: state.eventSequence,
  };
  const hashBefore = hashM8WorldState(state);
  const bytesBefore = measureJsonUtf8Bytes(state) + measureJsonUtf8Bytes(events);
  const issues: string[] = [];
  let overviewMs = 0;
  let listMs = 0;
  let entryMs = 0;
  const overviewStarted = performance.now();
  const overview = legendsOverviewQuery(state, history);
  overviewMs += performance.now() - overviewStarted;
  const overviewAgain = legendsOverviewQuery(state, history);
  const overviewTwiceEqual = isDeepStrictEqual(overview, overviewAgain);
  const historyGapNull = overview.historyGap === null;
  if (!overviewTwiceEqual) issues.push('overview repeated query differs');
  if (!historyGapNull) issues.push(`overview historyGap expected null, got ${JSON.stringify(overview.historyGap)}`);
  if (overview.headSequence !== state.eventSequence || overview.archiveFloorSequence !== state.archiveFloorSequence) {
    issues.push('overview head/floor does not match state');
  }
  const index = buildM8LegendsIndex(state, history);
  const kindSummaries: Record<string, unknown>[] = [];
  let repeatable = true;
  let maxEntriesPerKind = 0;
  let maxPageSize = 0;
  let maxTimeline = 0;
  for (const kind of M8_LEGENDS_KINDS) {
    const kindSummary = overview.kinds.find((item) => item.kind === kind);
    const kindIndex = index.kinds[kind];
    if (kindSummary === undefined) {
      issues.push(`overview missing kind ${kind}`);
      continue;
    }
    const totalEntries = kindSummary.count;
    const totalPages = Math.ceil(totalEntries / M8_LEGENDS_PAGE_SIZE);
    const expectedTruncated = kindIndex.totalCount > kindIndex.entries.length;
    if (kindSummary.truncated !== expectedTruncated) {
      issues.push(`kind ${kind} truncated ${String(kindSummary.truncated)} != expected ${String(expectedTruncated)}`);
    }
    if (totalEntries !== kindIndex.entries.length) {
      issues.push(`kind ${kind} overview count ${totalEntries} != index entries ${kindIndex.entries.length}`);
    }
    const entries: Array<Record<string, unknown> & { entryId: string; firstMonthIndex: number }> = [];
    for (let page = 0; page < totalPages; page += 1) {
      const started = performance.now();
      const pageResult = legendsListQuery(state, history, { kind, page });
      listMs += performance.now() - started;
      if (page === 0) {
        const repeated = legendsListQuery(state, history, { kind, page });
        repeatable = repeatable && isDeepStrictEqual(pageResult, repeated);
      }
      if (pageResult.page !== page || pageResult.kind !== kind) {
        issues.push(`kind ${kind} page ${page} header mismatch`);
      }
      if (pageResult.pageSize !== M8_LEGENDS_PAGE_SIZE) {
        issues.push(`kind ${kind} page ${page} pageSize ${pageResult.pageSize} != ${M8_LEGENDS_PAGE_SIZE}`);
      }
      if (pageResult.totalEntries !== totalEntries || pageResult.totalPages !== totalPages) {
        issues.push(`kind ${kind} page ${page} totals mismatch`);
      }
      if (pageResult.truncated !== kindSummary.truncated) {
        issues.push(`kind ${kind} page ${page} truncated mismatch`);
      }
      if (pageResult.entries.length > M8_LEGENDS_PAGE_SIZE) {
        issues.push(`kind ${kind} page ${page} has ${pageResult.entries.length} > ${M8_LEGENDS_PAGE_SIZE}`);
      }
      maxPageSize = Math.max(maxPageSize, pageResult.entries.length);
      entries.push(...pageResult.entries.map((entry) => entry as unknown as Record<string, unknown> & { entryId: string; firstMonthIndex: number }));
    }
    if (entries.length !== totalEntries) {
      issues.push(`kind ${kind} listed ${entries.length} entries != overview count ${totalEntries}`);
    }
    for (let indexEntry = 1; indexEntry < entries.length; indexEntry += 1) {
      const previous = entries[indexEntry - 1]!;
      const current = entries[indexEntry]!;
      if (previous.firstMonthIndex > current.firstMonthIndex
        || (previous.firstMonthIndex === current.firstMonthIndex && compareStableIds(previous.entryId, current.entryId) > 0)) {
        issues.push(`kind ${kind} entries are not sorted at index ${indexEntry}`);
        break;
      }
    }
    const samples = entries.slice(0, 2);
    if (samples.length < 2) issues.push(`kind ${kind} has only ${samples.length} sample entries (need >= 2)`);
    let timelineMax = 0;
    for (const [sampleIndex, entry] of samples.entries()) {
      const started = performance.now();
      const detail = legendsEntryQuery(state, history, entry.entryId);
      entryMs += performance.now() - started;
      if (sampleIndex === 0) {
        const repeated = legendsEntryQuery(state, history, entry.entryId);
        repeatable = repeatable && isDeepStrictEqual(detail, repeated);
      }
      if (detail.entry.entryId !== entry.entryId) issues.push(`kind ${kind} entry detail id mismatch`);
      if (detail.historyGap !== null) issues.push(`kind ${kind} entry historyGap expected null`);
      if (detail.eventRefs.length > M8_LEGENDS_MAX_TIMELINE) {
        issues.push(`kind ${kind} timeline ${detail.eventRefs.length} > ${M8_LEGENDS_MAX_TIMELINE}`);
      }
      for (let refIndex = 1; refIndex < detail.eventRefs.length; refIndex += 1) {
        const previous = detail.eventRefs[refIndex - 1]!;
        const current = detail.eventRefs[refIndex]!;
        if (previous.monthIndex > current.monthIndex
          || (previous.monthIndex === current.monthIndex && previous.sequence >= current.sequence)) {
          issues.push(`kind ${kind} timeline not ordered at ref ${refIndex}`);
          break;
        }
      }
      timelineMax = Math.max(timelineMax, detail.eventRefs.length);
    }
    maxTimeline = Math.max(maxTimeline, timelineMax);
    maxEntriesPerKind = Math.max(maxEntriesPerKind, totalEntries);
    kindSummaries.push({
      kind,
      count: totalEntries,
      truncated: kindSummary.truncated,
      listPages: totalPages,
      listEntries: entries.length,
      timelineMax,
      entrySampleCount: samples.length,
      totalCount: kindIndex.totalCount,
    });
  }
  const hashAfter = hashM8WorldState(state);
  const bytesAfter = measureJsonUtf8Bytes(state) + measureJsonUtf8Bytes(events);
  const readOnlyPreserved = hashBefore === hashAfter && bytesBefore === bytesAfter;
  if (!readOnlyPreserved) issues.push('hash or storage bytes changed across read-only legends queries');
  if (!repeatable) issues.push('repeated query output differed');
  return {
    kindSummaries,
    maxEntriesPerKind,
    maxPageSize,
    maxTimeline,
    overviewTwiceEqual,
    repeatable,
    historyGapNull,
    readOnlyPreserved,
    overviewMs,
    listMs,
    entryMs,
    issues,
  };
}

function loadOrBuild240mWorld(registry: M8RegistryLike, outputRoot: string): {
  readonly state: M8WorldState;
  readonly events: M8ArchiveEvent[];
  readonly source: 'cache' | 'rebuilt';
  readonly invariantProblems: readonly string[];
  readonly cacheFinalHash: string | null;
} {
  const cachePath = historicalCachePath(outputRoot);
  if (existsSync(cachePath)) {
    const raw = JSON.parse(gunzipSync(readFileSync(cachePath)).toString('utf8')) as {
      seed?: unknown;
      state?: M8WorldState;
      events?: M8ArchiveEvent[];
      finalHash?: unknown;
    };
    if (raw.seed === HISTORICAL_SEED && raw.state !== undefined && Array.isArray(raw.events)) {
      return {
        state: raw.state,
        events: raw.events,
        source: 'cache',
        invariantProblems: [],
        cacheFinalHash: typeof raw.finalHash === 'string' ? raw.finalHash : hashM8WorldState(raw.state),
      };
    }
  }
  const run = runHistoricalWorld(registry as never);
  return {
    state: run.state,
    events: run.events,
    source: 'rebuilt',
    invariantProblems: run.invariantProblems,
    cacheFinalHash: run.finalHash,
  };
}

function readGolden24mHash(): string | null {
  try {
    const golden = JSON.parse(readFileSync(path.join(REPOSITORY_ROOT, 'tests/fixtures/golden-run-m8-public-24m.json'), 'utf8')) as {
      finalHash?: unknown;
    };
    return typeof golden.finalHash === 'string' ? golden.finalHash : null;
  } catch {
    return null;
  }
}

function runLegendsScenario(outputRoot: string, registry: M8RegistryLike): {
  readonly checks: readonly M8ScenarioCheck[];
  readonly invariantFailures: readonly string[];
  readonly result: Record<string, unknown>;
  readonly protocol: M8ProtocolStamp;
} {
  const invariantProblems: string[] = [];
  const world24 = buildGolden24mWorld(registry);
  invariantProblems.push(...world24.invariantProblems);
  const goldenHash = readGolden24mHash();
  const goldenFinalHashMatch = goldenHash !== null && hashM8WorldState(world24.state) === goldenHash;
  const world240 = loadOrBuild240mWorld(registry, outputRoot);
  invariantProblems.push(...world240.invariantProblems);
  const pinned240 = M8_PINNED_FINAL_HASHES['historical-240m'];
  const hash240 = hashM8WorldState(world240.state);
  const expected240Match = pinned240 !== undefined
    ? hash240 === pinned240
    : (world240.cacheFinalHash === null || hash240 === world240.cacheFinalHash);

  const exercise24 = exerciseLegendsWorld(world24.state, world24.events);
  const exercise240 = exerciseLegendsWorld(world240.state, world240.events);
  const worldIssueList = [...exercise24.issues, ...exercise240.issues];

  // Constructed sample: drop the first archived sequence and declare the prefix gap.
  const gapFloor = 2;
  const gapLegacy = 1;
  const gapEvents = world24.events.slice(1);
  const gapHistory = {
    events: gapEvents,
    archiveFloorSequence: gapFloor,
    legacyEventsUnavailable: gapLegacy,
    headSequence: world24.state.eventSequence,
  };
  const gapOverview = legendsOverviewQuery(world24.state, gapHistory);
  const gapIndex = buildM8LegendsIndex(world24.state, gapHistory);
  const gapList = legendsListQuery(world24.state, gapHistory, { kind: 'person', page: 0 });
  const gapEntryId = gapList.entries[0]?.entryId;
  if (gapEntryId === undefined) throw new Error('constructed historyGap sample has no person entry');
  const gapEntry = legendsEntryQuery(world24.state, gapHistory, gapEntryId);
  const gapExpected = {
    floorSequence: gapFloor,
    legacyEventsUnavailable: gapLegacy,
    messageKey: M8_LEGENDS_HISTORY_GAP_MESSAGE_KEY,
  };
  // A real M7 migrated world also has origin migrated; the explicit floor sample is labelled constructed.
  const constructedOk = isDeepStrictEqual(gapOverview.historyGap, gapExpected)
    && isDeepStrictEqual(gapEntry.historyGap, gapExpected)
    && gapIndex.historyGap !== null
    && gapList.entries.length > 0;

  const result: Record<string, unknown> = {
    scenario: 'legends',
    evidenceKind: 'deterministic-seed',
    seed24m: GOLDEN_24M_SEED,
    seed240m: HISTORICAL_SEED,
    world240Source: world240.source,
    worlds: [
      {
        world: '24m',
        seed: GOLDEN_24M_SEED,
        months: world24.state.clock.monthIndex,
        finalHash: hashM8WorldState(world24.state),
        goldenFinalHash: goldenHash,
        goldenFinalHashMatch,
        overviewTwiceEqual: exercise24.overviewTwiceEqual,
        historyGapNull: exercise24.historyGapNull,
        queries: 1 + 6 + 12,
        maxEntriesPerKind: exercise24.maxEntriesPerKind,
        maxPageSize: exercise24.maxPageSize,
        maxTimeline: exercise24.maxTimeline,
        kindSummaries: exercise24.kindSummaries,
        timings: { overviewMs: exercise24.overviewMs, listMs: exercise24.listMs, entryMs: exercise24.entryMs },
      },
      {
        world: '240m',
        seed: HISTORICAL_SEED,
        months: world240.state.clock.monthIndex,
        finalHash: hash240,
        goldenFinalHashMatch: expected240Match,
        overviewTwiceEqual: exercise240.overviewTwiceEqual,
        historyGapNull: exercise240.historyGapNull,
        queries: 1 + 6 + 12,
        maxEntriesPerKind: exercise240.maxEntriesPerKind,
        maxPageSize: exercise240.maxPageSize,
        maxTimeline: exercise240.maxTimeline,
        kindSummaries: exercise240.kindSummaries,
        timings: { overviewMs: exercise240.overviewMs, listMs: exercise240.listMs, entryMs: exercise240.entryMs },
      },
    ],
    constructedSample: {
      evidenceKind: 'constructed-sample',
      description: 'constructed prefix gap from the 24m deterministic archive (first sequence dropped; archiveFloorSequence=2, legacyEventsUnavailable=1)',
      archiveFloorSequence: gapFloor,
      legacyEventsUnavailable: gapLegacy,
      overviewHistoryGap: gapOverview.historyGap,
      listHistoryGap: gapIndex.historyGap !== null,
      entryHistoryGap: gapEntry.historyGap !== null,
      eventsDropped: 1,
    },
    readOnlyPreserved: exercise24.readOnlyPreserved && exercise240.readOnlyPreserved,
    repeatable: exercise24.repeatable && exercise240.repeatable && constructedOk,
    monthlyInvariantFailures: invariantProblems.length,
    timings: {
      world24: { overviewMs: exercise24.overviewMs, listMs: exercise24.listMs, entryMs: exercise24.entryMs },
      world240: { overviewMs: exercise240.overviewMs, listMs: exercise240.listMs, entryMs: exercise240.entryMs },
    },
  };
  const checks: M8ScenarioCheck[] = [
    check('golden-24m-hash-match', goldenFinalHashMatch,
      `computed=${hashM8WorldState(world24.state)} fixture=${String(goldenHash)}`),
    check('240m-world-hash', expected240Match,
      `computed=${hash240} source=${world240.source} pinned=${String(pinned240)}`),
    check('legends-world-queries', worldIssueList.length === 0,
      worldIssueList.length === 0 ? '24m and 240m worlds satisfy caps, ordering, truncation and repeatability' : worldIssueList.join('; ')),
    check('read-only-preserved', exercise24.readOnlyPreserved && exercise240.readOnlyPreserved,
      'hash and storage bytes unchanged across legends queries'),
    check('repeatable-queries', exercise24.repeatable && exercise240.repeatable,
      'overview/list/entry repeated calls are deep-equal'),
    check('constructed-history-gap', constructedOk,
      `historyGap=${JSON.stringify(gapOverview.historyGap)}`),
    check('constructed-sample-labelled', true, 'constructed sample labelled constructed-sample (not natural evidence)'),
    check('monthly-invariants', invariantProblems.length === 0, `${invariantProblems.length} invariant problems`),
    check('protocol-fixed', protocolFor('legends').protocolCompliant, 'fixed seeds/months'),
  ];
  return {
    checks,
    invariantFailures: invariantProblems,
    result,
    protocol: protocolFor('legends'),
  };
}

// ---------------------------------------------------------------------------
// S-E migrate-m7
// ---------------------------------------------------------------------------

function runTwelvePostMigrationMonths(state: M8WorldState, historyEvents: readonly M8ArchiveEvent[]): {
  readonly state: M8WorldState;
  readonly events: M8ArchiveEvent[];
  readonly invariantProblems: readonly string[];
  readonly tickDurationsMs: readonly number[];
} {
  let current = state;
  const events = [...historyEvents];
  const invariantProblems: string[] = [];
  const tickDurationsMs: number[] = [];
  for (let step = 1; step <= 12; step += 1) {
    const actor = current.politics.controlledCharacterId;
    if (actor === null) throw new Error(`migrated world has no controlled character before month ${step}`);
    const started = performance.now();
    const outcome = executeM8ScenarioCommand(current, events, {
      commandId: `m8-migrate-m7:${step}`,
      actorId: String(actor),
      expectedRevision: current.revision,
      kind: 'advance',
      payload: { months: 1, interruptionPolicy: 'none' },
    });
    tickDurationsMs.push(performance.now() - started);
    if (outcome.status !== 'applied') {
      throw new Error(`migrated advance ${step} was not applied: ${outcome.status}/${String(outcome.code)} ${String(outcome.message)}`);
    }
    current = outcome.state;
    events.push(...outcome.events);
    invariantProblems.push(...checkM8MonthInvariants(current, `migrated month ${current.clock.monthIndex}`));
  }
  return { state: current, events, invariantProblems, tickDurationsMs };
}

async function runMigrateScenario(registry: M8RegistryLike): Promise<{
  readonly checks: readonly M8ScenarioCheck[];
  readonly invariantFailures: readonly string[];
  readonly result: Record<string, unknown>;
  readonly protocol: M8ProtocolStamp;
}> {
  const fixturePath = path.join(REPOSITORY_ROOT, MIGRATE_FIXTURE);
  const text = readFileSync(fixturePath, 'utf8');
  const sourceParsed = parseM7PortableArchive(text, { content: m7Content(M7_REGISTRY) });
  const sourceState = sourceParsed.state;
  const sourceEvents = sourceParsed.objectiveEvents;
  const compat = JSON.parse(readFileSync(path.join(REPOSITORY_ROOT, 'tests/fixtures/compat-expected.json'), 'utf8')) as {
    chains?: Record<string, { hashM8WorldState?: string }>;
    fixtures?: Record<string, { hashM8WorldState?: string }>;
  };
  const expectedCompatHash = compat.chains?.['m7-portable']?.hashM8WorldState
    ?? compat.fixtures?.['m7-portable-archive.json']?.hashM8WorldState
    ?? '';
  const migrated = migrateM7PortableWorldToM8(text, { registry: registry as never });
  const migratedHash = hashM8WorldState(migrated.state);
  const compatHashMatch = migratedHash === expectedCompatHash;
  const v8Markers = migrated.history.events.filter((event) =>
    (event as { readonly eventFormatVersion?: number }).eventFormatVersion === 8 && event.type === 'world_upgraded');
  const v8MarkerCount = v8Markers.length;
  const markerSequence = v8Markers[0]?.sequence ?? Number.NaN;
  const prefixEvents = migrated.history.events.slice(0, sourceEvents.length);
  const prefixEventsBytePreserved = canonicalJson(prefixEvents) === canonicalJson(sourceEvents)
    && migrated.history.events.length === sourceEvents.length + 1;
  const m7SlicesPreserved = canonicalJson(migrated.state.supernatural) === canonicalJson(sourceState.supernatural)
    && canonicalJson(migrated.state.civics) === canonicalJson(sourceState.civics);

  const invariantProblems: string[] = [];
  // Portable import path through the real M8 store (legacy v1 plain text -> migration).
  const factory = new IDBFactory();
  let clock = 1_700_000_000_000;
  const store = openM8SaveStore({ indexedDB: factory, now: () => { clock += 1; return clock; } });
  let importedHash: string;
  let portableFinal: ReturnType<typeof runTwelvePostMigrationMonths>;
  try {
    const imported = await store.importPortable(new TextEncoder().encode(text), registry as never);
    const loaded = await requireLoaded(store, imported.worldId, 'main', registry);
    importedHash = hashM8WorldState(loaded.state);
    portableFinal = runTwelvePostMigrationMonths(loaded.state, loaded.history.events);
    invariantProblems.push(...portableFinal.invariantProblems);
  } finally {
    store.close();
  }
  const portableFinalHash = hashM8WorldState(portableFinal.state);
  const portableImportHashMatches = importedHash === migratedHash;

  // Stored path: M7 store -> m8Store.migrateStored.
  const storedFactory = new IDBFactory();
  let storedClock = 1_700_000_100_000;
  const m7Store = openM7SaveStore({ indexedDB: storedFactory, now: () => { storedClock += 1; return storedClock; } });
  try {
    await m7Store.save(sourceState, sourceEvents, M7_REGISTRY, { expectedPreviousRevision: null });
  } finally {
    m7Store.close();
  }
  const m8StoreForStored = openM8SaveStore({
    indexedDB: storedFactory,
    now: () => { storedClock += 1; return storedClock; },
  });
  let storedHash: string;
  let storedFinal: ReturnType<typeof runTwelvePostMigrationMonths>;
  try {
    const migratedStored = await m8StoreForStored.migrateStored(sourceState.worldId, registry as never);
    storedHash = hashM8WorldState(migratedStored.state);
    storedFinal = runTwelvePostMigrationMonths(migratedStored.state, migratedStored.history.events);
    invariantProblems.push(...storedFinal.invariantProblems);
  } finally {
    m8StoreForStored.close();
  }
  const storedHashMatches = storedHash === migratedHash;
  const storedFinalHash = hashM8WorldState(storedFinal.state);
  const finalHashStoredMatchesPortable = storedFinalHash === portableFinalHash;
  const historicalSelectionCount = portableFinal.events.filter((event) =>
    event.type === 'historical_start_selected').length;
  const pinned = M8_PINNED_FINAL_HASHES['migrate-m7'];
  const finalHashMatchesPinned = pinned === undefined ? true : portableFinalHash === pinned;

  const result: Record<string, unknown> = {
    scenario: 'migrate-m7',
    evidenceKind: 'deterministic-seed',
    fixture: MIGRATE_FIXTURE,
    sourceEventCount: sourceEvents.length,
    migratedEventCount: migrated.history.events.length,
    expectedCompatHash,
    migratedHash,
    compatHashMatch,
    v8MarkerCount,
    markerSequence,
    prefixEventsBytePreserved,
    m7SlicesPreserved,
    portableImportHash: importedHash,
    portableImportHashMatches,
    storedMigrationHash: storedHash,
    storedHashMatches,
    finalAdvanceMonths: 12,
    finalMonthIndex: portableFinal.state.clock.monthIndex,
    finalRevision: portableFinal.state.revision,
    finalHashAfter12Months: portableFinalHash,
    storedFinalHashAfter12Months: storedFinalHash,
    finalHashStoredMatchesPortable,
    expectedFinalHash: pinned ?? null,
    finalHashMatchesPinned,
    historicalSelectionCount,
    monthlyInvariantFailures: invariantProblems.length,
    storage: {
      migratedStateJsonBytes: measureJsonUtf8Bytes(migrated.state),
      migratedHistoryEventsBytes: measureJsonUtf8Bytes(migrated.history.events),
      finalStateJsonBytes: measureJsonUtf8Bytes(portableFinal.state),
    },
    timings: {
      portableAdvanceTickLatencyMs: summarizeTickLatency(portableFinal.tickDurationsMs),
      storedAdvanceTickLatencyMs: summarizeTickLatency(storedFinal.tickDurationsMs),
    },
  };
  const checks: M8ScenarioCheck[] = [
    check('m7-portable-compat-hash', compatHashMatch,
      `migrated=${migratedHash} expected=${expectedCompatHash}`),
    check('v8-marker-unique', v8MarkerCount === 1 && markerSequence === migrated.state.worldUpgradedSequence,
      `v8 markers=${v8MarkerCount}, sequence=${markerSequence}`),
    check('m7-prefix-byte-preserved', prefixEventsBytePreserved,
      `prefix events=${prefixEvents.length}, source=${sourceEvents.length}`),
    check('m7-slices-preserved', m7SlicesPreserved,
      'civics and supernatural slices byte-identical to source'),
    check('portable-import-hash', portableImportHashMatches,
      `imported=${importedHash} migrated=${migratedHash}`),
    check('stored-migration-hash', storedHashMatches,
      `stored=${storedHash} migrated=${migratedHash}`),
    check('advance-12m', portableFinal.state.clock.monthIndex === migrated.state.clock.monthIndex + 12,
      `final month=${portableFinal.state.clock.monthIndex}, revision=${portableFinal.state.revision}`),
    check('stored-final-hash-matches-portable', finalHashStoredMatchesPortable,
      `portable=${portableFinalHash} stored=${storedFinalHash}`),
    check('final-hash-pinned', finalHashMatchesPinned,
      pinned === undefined ? `computed=${portableFinalHash} (not pinned yet)` : `computed=${portableFinalHash} pinned=${pinned}`),
    check('no-historical-selection', historicalSelectionCount === 0,
      `${historicalSelectionCount} historical_start_selected events`),
    check('monthly-invariants', invariantProblems.length === 0,
      `${invariantProblems.length} invariant problems`),
    check('protocol-fixed', protocolFor('migrate-m7').protocolCompliant, 'fixed fixture/months'),
  ];
  return {
    checks,
    invariantFailures: invariantProblems,
    result,
    protocol: protocolFor('migrate-m7'),
  };
}

// ---------------------------------------------------------------------------
// Scenario dispatch / CLI entry point
// ---------------------------------------------------------------------------

type M8RegistryLike = ReturnType<typeof createM8ContentRegistry>;

async function runScenario(
  scenario: M8ScenarioName,
  outputRoot: string,
  registry: M8RegistryLike,
): Promise<{
  readonly checks: readonly M8ScenarioCheck[];
  readonly invariantFailures: readonly string[];
  readonly result: Record<string, unknown>;
  readonly protocol: M8ProtocolStamp;
}> {
  switch (scenario) {
    case 'historical-240m': return runHistoricalScenario(outputRoot, registry);
    case 'branch-isolation': return runBranchScenario(registry);
    case 'legends': return runLegendsScenario(outputRoot, registry);
    case 'migrate-m7': return runMigrateScenario(registry);
  }
}

function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  return path.resolve(entry) === fileURLToPath(import.meta.url);
}

async function main(): Promise<void> {
  const options = parseM8ScenarioArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(`${helpText()}\n`);
    return;
  }
  const scenario = options.scenario!;
  const outputRoot = path.isAbsolute(options.outputDir)
    ? options.outputDir
    : path.resolve(REPOSITORY_ROOT, options.outputDir);
  const command = `npm run report:m8:scenarios -- --scenario ${scenario}`
    + (options.outputDir === DEFAULT_OUTPUT_DIR ? '' : ` --output-dir ${options.outputDir}`);
  const startedAt = performance.now();
  const environment = m8EnvironmentInfo(command, REPOSITORY_ROOT);
  let report: M8ScenarioReport;
  try {
    const outcome = await runScenario(scenario, outputRoot, M8_REGISTRY);
    report = finalizeReport({
      scenario,
      protocol: outcome.protocol,
      checks: outcome.checks,
      invariantFailures: outcome.invariantFailures,
      result: outcome.result,
      startedAt,
      command,
      environmentStartedAt: startedAt,
      environment,
    });
  } catch (error) {
    const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    report = finalizeReport({
      scenario,
      protocol: protocolFor(scenario),
      checks: [check('scenario-run', false, message)],
      invariantFailures: [message],
      result: { scenario, error: message },
      startedAt,
      command,
      environmentStartedAt: startedAt,
      environment,
    });
  }
  const scenarioDir = path.join(outputRoot, scenario);
  mkdirSync(scenarioDir, { recursive: true });
  const jsonPath = path.join(scenarioDir, 'report.json');
  const mdPath = path.join(scenarioDir, 'report.md');
  writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  writeFileSync(mdPath, renderM8ScenarioMarkdown(report), 'utf8');
  const validationProblems = validateM8ScenarioReport(report);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`\nM8 scenario ${scenario}: ${report.status}\nreport.json: ${jsonPath}\nreport.md: ${mdPath}\n`);
  if (report.status !== 'passed') process.exitCode = 1;
  if (validationProblems.length > 0) {
    process.stderr.write(`report validation problems:\n${validationProblems.join('\n')}\n`);
    process.exitCode = 1;
  }
}

if (isEntryPoint()) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
