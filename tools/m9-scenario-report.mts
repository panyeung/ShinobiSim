/**
 * M9 fixed-seed scenario reports (`report:m9:scenarios`, M9-C10 / M9-T-30 /
 * M9-AC-10 / M9-AC-11 / M9-AC-18 / M9_TEST_PLAN S-A..S-E).
 *
 * Writes `artifacts/m9-scenarios/<scenario>/report.json` + `report.md` for:
 *   S-A standard-24m        seed m9-golden-standard-1, 24 advance months, 0 rule_fired
 *   S-B custom-scenario-24m seed m9-custom-scenario-1 + fixture package, 24 months
 *   S-C rules-stress        seed m9-rules-stress-1 + 64-rule max-shape package, 12 months x2
 *   S-D migrate-m8          tests/fixtures/m8-portable-archive.json -> M9 + 12 months (portable + stored)
 *   S-E package-rejections  fixture + invalid package matrix code table
 *
 * Any invariant violation fails the scenario (non-zero exit).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

import { IDBFactory } from 'fake-indexeddb';

import {
  buildM9ContentRegistry,
  resolveM9Scenario,
  type M9InstalledMod,
} from '../src/modding/m9ModResolution';
import {
  M9ModError,
  validateM9ModPackage,
} from '../src/modding/m9Package';
import { parseM8PortableArchive } from '../src/persistence/m8Archive';
import { migrateM8PortableWorldToM9 } from '../src/persistence/m9Migration';
import { openM8SaveStore } from '../src/persistence/m8Store';
import { openM9SaveStore } from '../src/persistence/m9Store';
import { createM8ContentRegistry } from '../src/simulation/core/m8Content';
import type { M8ArchiveEvent } from '../src/simulation/core/m8Types';
import {
  createM9ContentRegistry,
  M9_STANDARD_SCENARIO_ID,
} from '../src/simulation/core/m9Content';
import { advanceM9Month } from '../src/simulation/core/m9Engine';
import { checkM9WorldInvariants, hashM9WorldState } from '../src/simulation/core/m9State';
import {
  M9_CONTENT_PACK_VERSION,
  M9_ENGINE_VERSION,
  M9_EVENT_FORMAT_VERSION,
  M9_SCHEMA_VERSION,
  type M9ArchiveEvent,
  type M9WorldState,
} from '../src/simulation/core/m9Types';
import { createM9ScenarioWorld, createM9World } from '../src/simulation/core/m9WorldCreation';
import { canonicalJson } from '../src/simulation/core/hash';
import {
  M9_RULE_STEP_CAP_PER_MONTH,
  type M9RuleDefinition,
} from '../src/simulation/rules/types';
import {
  M9_COMPAT_EXPECTED_PATH,
  M9_FIXTURE_MOD_ID,
  M9_FIXTURE_PACKAGE_PATH,
  M9_FIXTURE_SCENARIO_ID,
  M9_PROTOCOL_MONTHS,
  M9_PROTOCOL_SEEDS,
  M9_SCENARIO_EVIDENCE_KIND,
  M9_SCENARIO_NAMES,
  M9_STRESS_MOD_ID,
  M9_STRESS_SCENARIO_ID,
  buildM9ProtocolStamp,
  buildM9StressPackage,
  measureM9ModsStorage,
  m9EnvironmentInfo,
  m9NextArchive,
  runM9PackageMatrix,
  type M9EnvironmentInfo,
  type M9LoadedFixturePackage,
  type M9ModsStorageFeatureTimings,
  type M9ProtocolStamp,
  type M9ScenarioCheck,
  type M9ScenarioName,
  type M9ScenarioReport,
} from './m9-performance-baseline';

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_OUTPUT_DIR = 'artifacts/m9-scenarios';
const PACKAGE_HASH_RE = /^[a-f0-9]{64}$/u;
const HASH_RE = /^sha256:[a-f0-9]{64}$/u;
const EMPTY_RULES = { traitIdsByCharacterId: {}, metersByCharacterId: {}, ruleFireCounts: {} };
const FIXTURE_TRAIT_MARK = `${M9_FIXTURE_MOD_ID}:trait-awakened-mark`;
const FIXTURE_METER_ENERGY = `${M9_FIXTURE_MOD_ID}:meter-spirit-energy`;
const FIXTURE_METER_INITIAL = 3;
const STANDARD_CONTROL_SEED = 'm9-golden-standard-0';

// Pinned after the first full deterministic run (S-D final hash after 12 months).
export const M9_PINNED_FINAL_HASHES: Readonly<Partial<Record<M9ScenarioName, string>>> = Object.freeze({
  'migrate-m8': 'sha256:3572482149976e9e5a5eac37550962b075f11c74f6f3a5c1431b030de01f970b',
});

// ---------------------------------------------------------------------------
// CLI parsing / help
// ---------------------------------------------------------------------------

export interface M9ScenarioCliOptions {
  readonly scenario: M9ScenarioName | null;
  readonly outputDir: string;
  readonly help: boolean;
}

export function parseM9ScenarioArgs(args: readonly string[]): M9ScenarioCliOptions {
  let scenario: M9ScenarioName | null = null;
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
      if (!(M9_SCENARIO_NAMES as readonly string[]).includes(value)) {
        throw new Error(`Unknown scenario: ${value} (expected ${M9_SCENARIO_NAMES.join(', ')})`);
      }
      scenario = value as M9ScenarioName;
    } else if (arg === '--output-dir') {
      const value = args[index + 1];
      if (value === undefined || value.startsWith('--')) throw new Error('--output-dir requires a value');
      index += 1;
      outputDir = value;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return { scenario, outputDir, help };
}

export function helpText(): string {
  return [
    `Usage: npm run report:m9:scenarios [-- --scenario <${M9_SCENARIO_NAMES.join('|')}>] [--output-dir ${DEFAULT_OUTPUT_DIR}] [--help]`,
    '',
    'Runs the fixed-seed M9 scenarios (M9_TEST_PLAN 固定种子场景协议 S-A..S-E) with the real M9 engine',
    'and writes report.json + report.md under <output-dir>/<scenario>/. With no --scenario, all five run.',
    'Scenarios:',
    '  standard-24m         seed m9-golden-standard-1, 24 advance months, 0 rule_fired (golden hash + monthly records)',
    '  custom-scenario-24m  fixture package m9-fixture-cultivation, seed m9-custom-scenario-1, 24 months (>=1 rule_fired, golden hash)',
    '  rules-stress         seed m9-rules-stress-1, 64-rule max-shape package, 12 months x2, <=32 fires/month',
    '  migrate-m8           tests/fixtures/m8-portable-archive.json -> M9 (portable + stored), 12 months',
    '  package-rejections   fixture + invalid package matrix code table (m9:package-check)',
    'Any invariant violation fails the scenario (non-zero exit).',
  ].join('\n');
}

// ---------------------------------------------------------------------------
// Report validation (pure, property-testable)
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

function isHash(value: unknown): boolean {
  return typeof value === 'string' && HASH_RE.test(value);
}

function isPackageHash(value: unknown): boolean {
  return typeof value === 'string' && PACKAGE_HASH_RE.test(value);
}

function isPositiveInt(value: unknown): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function isNonNegInt(value: unknown): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isNonNegNumber(value: unknown): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function checkHash(problems: string[], source: Record<string, unknown>, field: string): void {
  if (!isHash(source[field])) problems.push(`${field} must be a sha256:<64 hex> hash`);
}

function requireTrue(problems: string[], source: Record<string, unknown>, field: string): void {
  if (source[field] !== true) problems.push(`${field} must be true`);
}

function checkPositiveInt(problems: string[], source: Record<string, unknown>, field: string): void {
  if (!isPositiveInt(source[field])) problems.push(`${field} must be a positive integer`);
}

function checkBytePositive(problems: string[], source: Record<string, unknown>, field: string): void {
  if (!isPositiveInt(source[field])) problems.push(`${field} must be a positive integer byte count`);
}

function checkString(problems: string[], source: Record<string, unknown>, field: string, expected?: string): void {
  if (typeof source[field] !== 'string') {
    problems.push(`${field} must be a string`);
  } else if (expected !== undefined && source[field] !== expected) {
    problems.push(`${field} must be ${expected}`);
  }
}

function checkStringArray(
  problems: string[],
  source: Record<string, unknown>,
  field: string,
  expected?: readonly string[],
): void {
  const value = source[field];
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string')) {
    problems.push(`${field} must be a string array`);
    return;
  }
  if (expected !== undefined && !isDeepStrictEqual(value, expected)) {
    problems.push(`${field} must equal ${JSON.stringify(expected)}`);
  }
}

function validateRecords(
  problems: string[],
  field: string,
  value: unknown,
  expectedLength: number,
  options: { readonly maxRuleFired: number; readonly requireZeroFired?: boolean },
): void {
  const records = arrayOf(value).map(recordOf);
  if (records.length !== expectedLength) {
    problems.push(`${field} must contain ${expectedLength} monthly records`);
    return;
  }
  for (const [index, record] of records.entries()) {
    if (record.monthIndex !== index + 1) problems.push(`${field}[${index}].monthIndex must be ${index + 1}`);
    if (!isNonNegInt(record.revision)) problems.push(`${field}[${index}].revision must be a non-negative integer`);
    if (!isHash(record.hash)) problems.push(`${field}[${index}].hash must be a sha256 hash`);
    if (!isPositiveInt(record.eventCount) && !isNonNegInt(record.eventCount)) {
      problems.push(`${field}[${index}].eventCount must be a non-negative integer`);
    }
    if (!isNonNegInt(record.eventsThisMonth)) {
      problems.push(`${field}[${index}].eventsThisMonth must be a non-negative integer`);
    }
    const fired = record.ruleFiredThisMonth;
    if (!isNonNegInt(fired)) {
      problems.push(`${field}[${index}].ruleFiredThisMonth must be a non-negative integer`);
    } else if ((fired as number) > options.maxRuleFired) {
      problems.push(`${field}[${index}].ruleFiredThisMonth must be <= ${options.maxRuleFired}`);
    } else if (options.requireZeroFired === true && fired !== 0) {
      problems.push(`${field}[${index}].ruleFiredThisMonth must be 0`);
    }
  }
}

function validateStandardResult(shape: Record<string, unknown>, problems: string[]): void {
  checkString(problems, shape, 'engineVersion', M9_ENGINE_VERSION);
  if (shape.schemaVersion !== M9_SCHEMA_VERSION) problems.push(`schemaVersion must be ${M9_SCHEMA_VERSION}`);
  checkString(problems, shape, 'contentPack', M9_CONTENT_PACK_VERSION);
  checkHash(problems, shape, 'contentHash');
  checkString(problems, shape, 'origin', 'new');
  checkStringArray(problems, shape, 'modClosure', []);
  if (shape.months !== 24) problems.push('months must be 24');
  if (shape.finalMonthIndex !== 24) problems.push('finalMonthIndex must be 24');
  if (shape.finalRevision !== 24) problems.push('finalRevision must be 24');
  checkPositiveInt(problems, shape, 'finalEventCount');
  checkHash(problems, shape, 'finalHash');
  checkHash(problems, shape, 'goldenFinalHash');
  requireTrue(problems, shape, 'goldenFinalHashMatch');
  if (shape.finalHash !== shape.goldenFinalHash) {
    problems.push('goldenFinalHashMatch requires finalHash === goldenFinalHash');
  }
  requireTrue(problems, shape, 'goldenRecordsMatch');
  if (shape.ruleFiredCount !== 0) problems.push('ruleFiredCount must be 0');
  if (!isDeepStrictEqual(shape.ruleFireCounts, {})) problems.push('ruleFireCounts must be {}');
  validateRecords(problems, 'records', shape.records, 24, { maxRuleFired: 32, requireZeroFired: true });
  checkString(problems, shape, 'controlN0Seed', STANDARD_CONTROL_SEED);
  checkHash(problems, shape, 'controlN0DefaultHash');
  checkHash(problems, shape, 'controlN0ExplicitHash');
  requireTrue(problems, shape, 'controlHashesEqual');
  if (shape.controlN0DefaultHash !== shape.controlN0ExplicitHash) {
    problems.push('controlN0DefaultHash must equal controlN0ExplicitHash');
  }
  if (shape.monthlyInvariantFailures !== 0) problems.push('monthlyInvariantFailures must be 0');
  const storage = recordOf(shape.storage);
  for (const field of ['stateJsonBytes', 'eventsJsonBytes', 'fullHistoryEventsBytes']) {
    checkBytePositive(problems, storage, field);
  }
}

function validateCustomScenarioResult(shape: Record<string, unknown>, problems: string[]): void {
  checkString(problems, shape, 'engineVersion', M9_ENGINE_VERSION);
  if (shape.schemaVersion !== M9_SCHEMA_VERSION) problems.push(`schemaVersion must be ${M9_SCHEMA_VERSION}`);
  checkString(problems, shape, 'contentPack', M9_CONTENT_PACK_VERSION);
  checkHash(problems, shape, 'contentHash');
  checkString(problems, shape, 'origin', 'scenario:m9-fixture-cultivation/scenario-jade-cultivation');
  checkStringArray(problems, shape, 'modClosure', [M9_FIXTURE_MOD_ID]);
  checkString(problems, shape, 'modId', M9_FIXTURE_MOD_ID);
  checkString(problems, shape, 'scenarioId', M9_FIXTURE_SCENARIO_ID);
  checkString(problems, shape, 'fixture', M9_FIXTURE_PACKAGE_PATH);
  checkPositiveInt(problems, shape, 'packageByteLength');
  if (!isPackageHash(shape.packageHash)) problems.push('packageHash must be a 64-hex sha256 digest');
  checkStringArray(problems, shape, 'packIds', [M9_FIXTURE_MOD_ID]);
  if (!isNonNegInt(shape.sanitizedCount)) problems.push('sanitizedCount must be a non-negative integer');
  if (shape.months !== 24) problems.push('months must be 24');
  if (shape.finalMonthIndex !== 24) problems.push('finalMonthIndex must be 24');
  if (shape.finalRevision !== 24) problems.push('finalRevision must be 24');
  checkPositiveInt(problems, shape, 'finalEventCount');
  checkHash(problems, shape, 'finalHash');
  checkHash(problems, shape, 'goldenFinalHash');
  requireTrue(problems, shape, 'goldenFinalHashMatch');
  if (shape.finalHash !== shape.goldenFinalHash) {
    problems.push('goldenFinalHashMatch requires finalHash === goldenFinalHash');
  }
  requireTrue(problems, shape, 'goldenRecordsMatch');
  if (!isPositiveInt(shape.ruleFiredCount)) problems.push('ruleFiredCount must be >= 1');
  const fireCounts = recordOf(shape.ruleFireCounts);
  if (Object.keys(fireCounts).length === 0) problems.push('ruleFireCounts must contain at least one rule');
  for (const [ruleId, count] of Object.entries(fireCounts)) {
    if (!isPositiveInt(count) || (count as number) > 6) {
      problems.push(`ruleFireCounts[${ruleId}] must be an integer from 1 through 6`);
    }
  }
  requireTrue(problems, shape, 'ruleFireCountsWithinMax');
  if (!isPositiveInt(shape.monthlyMaxRuleFired) || (shape.monthlyMaxRuleFired as number) > 32) {
    problems.push('monthlyMaxRuleFired must be an integer from 1 through 32');
  }
  requireTrue(problems, shape, 'ruleFiredPayloadsValid');
  if (typeof shape.fixtureTraitAdded !== 'boolean') problems.push('fixtureTraitAdded must be boolean');
  else requireTrue(problems, shape, 'fixtureTraitAdded');
  if (typeof shape.fixtureMeterUpdated !== 'boolean') problems.push('fixtureMeterUpdated must be boolean');
  else requireTrue(problems, shape, 'fixtureMeterUpdated');
  requireTrue(problems, shape, 'traitBoundsOk');
  requireTrue(problems, shape, 'meterBoundsOk');
  validateRecords(problems, 'records', shape.records, 24, { maxRuleFired: 32 });
  if (shape.monthlyInvariantFailures !== 0) problems.push('monthlyInvariantFailures must be 0');
  const storage = recordOf(shape.storage);
  for (const field of ['stateJsonBytes', 'eventsJsonBytes', 'fullHistoryEventsBytes', 'm9ModsRecordJsonBytes']) {
    checkBytePositive(problems, storage, field);
  }
}

function validateStressResult(shape: Record<string, unknown>, problems: string[]): void {
  checkString(problems, shape, 'engineVersion', M9_ENGINE_VERSION);
  if (shape.schemaVersion !== M9_SCHEMA_VERSION) problems.push(`schemaVersion must be ${M9_SCHEMA_VERSION}`);
  checkString(problems, shape, 'contentPack', M9_CONTENT_PACK_VERSION);
  checkHash(problems, shape, 'contentHash');
  checkString(problems, shape, 'origin', 'scenario:m9-perf-stress/scenario-stress');
  checkStringArray(problems, shape, 'modClosure', [M9_STRESS_MOD_ID]);
  checkString(problems, shape, 'scenarioId', M9_STRESS_SCENARIO_ID);
  if (shape.ruleCount !== 64) problems.push('ruleCount must be 64');
  if (shape.firingRuleCount !== 32) problems.push('firingRuleCount must be 32');
  if (shape.nonFiringRuleCount !== 32) problems.push('nonFiringRuleCount must be 32');
  if (!isPositiveInt(shape.maxRuleFiresPerMonth) || (shape.maxRuleFiresPerMonth as number) > 32) {
    problems.push('maxRuleFiresPerMonth must be an integer from 1 through 32');
  }
  if (shape.monthlyCap !== 32) problems.push('monthlyCap must be 32');
  checkPositiveInt(problems, shape, 'ruleFiredCount');
  if (!isPositiveInt(shape.ruleStepsUpperBound) || (shape.ruleStepsUpperBound as number) > M9_RULE_STEP_CAP_PER_MONTH) {
    problems.push(`ruleStepsUpperBound must be an integer from 1 through ${M9_RULE_STEP_CAP_PER_MONTH}`);
  }
  if (shape.stepCap !== M9_RULE_STEP_CAP_PER_MONTH) problems.push(`stepCap must be ${M9_RULE_STEP_CAP_PER_MONTH}`);
  requireTrue(problems, shape, 'ruleFireCountsWithinMax');
  requireTrue(problems, shape, 'deterministicRepeatHashMatch');
  checkHash(problems, shape, 'finalHash');
  if (shape.months !== 12) problems.push('months must be 12');
  if (shape.finalMonthIndex !== 12) problems.push('finalMonthIndex must be 12');
  if (shape.finalRevision !== 12) problems.push('finalRevision must be 12');
  validateRecords(problems, 'monthlyRecords', shape.monthlyRecords, 12, { maxRuleFired: 32 });
  if (shape.monthlyInvariantFailures !== 0) problems.push('monthlyInvariantFailures must be 0');
  const storage = recordOf(shape.storage);
  for (const field of ['stateJsonBytes', 'eventsJsonBytes', 'fullHistoryEventsBytes']) {
    checkBytePositive(problems, storage, field);
  }
}

function validateMigrateResult(shape: Record<string, unknown>, problems: string[]): void {
  const fixture = 'tests/fixtures/m8-portable-archive.json';
  checkString(problems, shape, 'engineVersion', M9_ENGINE_VERSION);
  if (shape.schemaVersion !== M9_SCHEMA_VERSION) problems.push(`schemaVersion must be ${M9_SCHEMA_VERSION}`);
  checkString(problems, shape, 'contentPack', M9_CONTENT_PACK_VERSION);
  checkHash(problems, shape, 'contentHash');
  checkString(problems, shape, 'fixture', fixture);
  if (typeof shape.origin !== 'string' || !/^migrated:[0-9a-f]{64}$/u.test(shape.origin)) {
    problems.push('origin must be migrated:<64 hex>');
  }
  checkStringArray(problems, shape, 'modClosure', []);
  checkString(problems, shape, 'scenarioId', M9_STANDARD_SCENARIO_ID);
  checkPositiveInt(problems, shape, 'sourceEventCount');
  if (shape.migratedEventCount !== (shape.sourceEventCount as number) + 1) {
    problems.push('migratedEventCount must equal sourceEventCount + 1');
  }
  if (shape.migrationMarkerCount !== 1) problems.push('migrationMarkerCount must be 1');
  if (shape.migrationEventsAdded !== 1) problems.push('migrationEventsAdded must be 1');
  checkPositiveInt(problems, shape, 'migrationMarkerSequence');
  requireTrue(problems, shape, 'rulesEmpty');
  checkHash(problems, shape, 'compatExpectedHash');
  checkHash(problems, shape, 'migratedHash');
  requireTrue(problems, shape, 'compatHashMatch');
  if (shape.migratedHash !== shape.compatExpectedHash) problems.push('migratedHash must equal compatExpectedHash');
  requireTrue(problems, shape, 'sourceSlicesPreserved');
  requireTrue(problems, shape, 'portableStoredHashMatches');
  if (shape.finalAdvanceMonths !== 12) problems.push('finalAdvanceMonths must be 12');
  checkHash(problems, shape, 'finalHashAfter12Months');
  checkHash(problems, shape, 'storedFinalHash');
  requireTrue(problems, shape, 'finalHashStoredMatchesPortable');
  if (shape.storedFinalHash !== shape.finalHashAfter12Months) {
    problems.push('storedFinalHash must equal finalHashAfter12Months');
  }
  if (shape.expectedFinalHash !== null && !isHash(shape.expectedFinalHash)) {
    problems.push('expectedFinalHash must be null or a sha256 hash');
  }
  requireTrue(problems, shape, 'finalHashMatchesPinned');
  if (shape.expectedFinalHash !== null && shape.finalHashAfter12Months !== shape.expectedFinalHash) {
    problems.push('finalHashAfter12Months must equal expectedFinalHash');
  }
  if (shape.monthlyInvariantFailures !== 0) problems.push('monthlyInvariantFailures must be 0');
  const storage = recordOf(shape.storage);
  for (const field of ['migratedStateJsonBytes', 'migratedHistoryEventsBytes', 'finalStateJsonBytes']) {
    checkBytePositive(problems, storage, field);
  }
}

function validatePackageRejectionsResult(shape: Record<string, unknown>, problems: string[]): void {
  checkString(problems, shape, 'fixture', M9_FIXTURE_PACKAGE_PATH);
  checkPositiveInt(problems, shape, 'fixtureByteLength');
  if (!isPackageHash(shape.fixturePackageHash)) problems.push('fixturePackageHash must be a 64-hex sha256 digest');
  checkHash(problems, shape, 'fixtureContentHash');
  requireTrue(problems, shape, 'fixtureMatchesCompatExpected');
  checkPositiveInt(problems, shape, 'matrixCaseCount');
  if (shape.matrixPassedCount !== shape.matrixCaseCount) {
    problems.push('matrixPassedCount must equal matrixCaseCount');
  }
  if (shape.matrixFailedCount !== 0) problems.push('matrixFailedCount must be 0');
  if (Array.isArray(shape.coveredCodes) && (shape.coveredCodes as unknown[]).length === 0) {
    problems.push('coveredCodes must be non-empty');
  } else {
    checkStringArray(problems, shape, 'coveredCodes');
  }
  checkStringArray(problems, shape, 'missingCodes', []);
  checkStringArray(problems, shape, 'unexpected', []);
  requireTrue(problems, shape, 'allPassed');
}

export function validateM9ScenarioResult(scenario: M9ScenarioName, result: unknown): string[] {
  const problems: string[] = [];
  if (!(M9_SCENARIO_NAMES as readonly string[]).includes(scenario)) {
    return [`unknown scenario: ${String(scenario)}`];
  }
  if (typeof result !== 'object' || result === null || Array.isArray(result)) {
    return ['result must be an object'];
  }
  const shape = result as Record<string, unknown>;
  if (shape.scenario !== scenario) problems.push(`result.scenario must be ${scenario}`);
  if (shape.evidenceKind !== M9_SCENARIO_EVIDENCE_KIND[scenario]) {
    problems.push(`result.evidenceKind must be ${M9_SCENARIO_EVIDENCE_KIND[scenario]}`);
  }
  if (shape.seed !== M9_PROTOCOL_SEEDS[scenario]![0]) {
    problems.push(`result.seed must be ${M9_PROTOCOL_SEEDS[scenario]![0]}`);
  }
  switch (scenario) {
    case 'standard-24m': validateStandardResult(shape, problems); break;
    case 'custom-scenario-24m': validateCustomScenarioResult(shape, problems); break;
    case 'rules-stress': validateStressResult(shape, problems); break;
    case 'migrate-m8': validateMigrateResult(shape, problems); break;
    case 'package-rejections': validatePackageRejectionsResult(shape, problems); break;
  }
  return problems;
}

export function validateM9ScenarioReport(report: unknown): string[] {
  const problems: string[] = [];
  const shape = recordOf(report);
  if (shape.schemaVersion !== 'm9-scenario-report@1') problems.push('schemaVersion must be m9-scenario-report@1');
  const scenario = stringOf(shape.scenario) as M9ScenarioName;
  const known = (M9_SCENARIO_NAMES as readonly string[]).includes(scenario);
  if (!known) problems.push(`unknown scenario: ${scenario}`);
  const evidenceKind = stringOf(shape.evidenceKind);
  const expectedKind = known ? M9_SCENARIO_EVIDENCE_KIND[scenario] : null;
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
  if (!isNonNegNumber(shape.wallRuntimeMs)) problems.push('wallRuntimeMs must be a non-negative finite number');
  if (known) {
    for (const problem of validateM9ScenarioResult(scenario, shape.result)) {
      problems.push(`result: ${problem}`);
    }
  }
  return problems;
}

export function renderM9ScenarioMarkdown(report: M9ScenarioReport): string {
  const passed = report.checks.filter((check) => check.ok).length;
  const lines = [
    `# M9 scenario report: ${report.scenario}`,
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
// Shared report helpers
// ---------------------------------------------------------------------------

function readJson(root: string, relativePath: string): Record<string, unknown> {
  const fullPath = path.resolve(root, relativePath);
  if (!existsSync(fullPath)) throw new Error(`missing fixture/report: ${relativePath}`);
  return JSON.parse(readFileSync(fullPath, 'utf8')) as Record<string, unknown>;
}

function check(id: string, ok: boolean, detail: string): M9ScenarioCheck {
  return { id, ok, detail };
}

function protocolFor(scenario: M9ScenarioName): M9ProtocolStamp {
  const seeds = M9_PROTOCOL_SEEDS[scenario]!;
  const months = M9_PROTOCOL_MONTHS[scenario]!;
  return buildM9ProtocolStamp({
    seeds: [...seeds],
    expectedSeeds: [...seeds],
    months,
    expectedMonths: months,
  });
}

function finalizeReport(input: {
  readonly scenario: M9ScenarioName;
  readonly protocol: M9ProtocolStamp;
  readonly checks: readonly M9ScenarioCheck[];
  readonly invariantFailures: readonly string[];
  readonly result: Record<string, unknown>;
  readonly startedAt: number;
  readonly environment: M9EnvironmentInfo;
}): M9ScenarioReport {
  const status = input.checks.length > 0
    && input.checks.every((item) => item.ok)
    && input.invariantFailures.length === 0
    && input.protocol.protocolCompliant
    ? 'passed'
    : 'failed';
  return {
    schemaVersion: 'm9-scenario-report@1',
    scenario: input.scenario,
    evidenceKind: M9_SCENARIO_EVIDENCE_KIND[input.scenario],
    status,
    protocol: input.protocol,
    environment: input.environment,
    checks: input.checks,
    invariantFailures: input.invariantFailures,
    result: input.result,
    wallRuntimeMs: Math.round((performance.now() - input.startedAt) * 100) / 100,
  };
}

interface MonthAdvanceOutcome {
  readonly state: M9WorldState;
  readonly records: readonly Record<string, unknown>[];
  readonly tickDurationsMs: readonly number[];
  readonly invariantProblems: readonly string[];
  readonly monthlyRuleEvents: readonly (readonly M9ArchiveEvent[])[];
  readonly fullEvents: readonly M9ArchiveEvent[];
  readonly maxRuleFiredPerMonth: number;
  readonly maxLivingCharacters: number;
}

function advanceMonthsWithRecords(
  initial: M9WorldState,
  months: number,
  options: { readonly label: string; readonly verifyFiredPayloads: boolean; readonly registryLookup?: (id: string) => { readonly kind: string; readonly data: unknown } | undefined },
): MonthAdvanceOutcome {
  let state = initial;
  const records: Record<string, unknown>[] = [];
  const tickDurationsMs: number[] = [];
  const invariantProblems: string[] = [];
  const monthlyRuleEvents: M9ArchiveEvent[][] = [];
  const fullEvents: M9ArchiveEvent[] = [...(initial.events as M9ArchiveEvent[])];
  let maxRuleFiredPerMonth = 0;
  let maxLivingCharacters = 0;
  for (let step = 1; step <= months; step += 1) {
    const started = performance.now();
    const outcome = advanceM9Month({
      state,
      archive: m9NextArchive(state),
      interruptionPolicy: 'none',
    });
    tickDurationsMs.push(performance.now() - started);
    if (outcome.result.status !== 'applied') {
      const detail = outcome.result.status === 'rejected'
        ? `${outcome.result.code}: ${outcome.result.message}`
        : outcome.result.status;
      invariantProblems.push(`${options.label} month ${state.clock.monthIndex + 1} rejected: ${detail}`);
      break;
    }
    state = outcome.state;
    const events = outcome.result.events as M9ArchiveEvent[];
    fullEvents.push(...events);
    const ruleEvents = events.filter((event) => event.type === 'rule_fired');
    monthlyRuleEvents.push(ruleEvents);
    for (const event of ruleEvents) {
      if (options.verifyFiredPayloads) {
        invariantProblems.push(...validateRuleFiredEvent(event, options.registryLookup));
      }
    }
    const ruleFiredThisMonth = ruleEvents.length;
    maxRuleFiredPerMonth = Math.max(maxRuleFiredPerMonth, ruleFiredThisMonth);
    invariantProblems.push(...checkM9WorldInvariants(state).map((problem) => `${options.label} month ${state.clock.monthIndex}: ${problem}`));
    maxLivingCharacters = Math.max(
      maxLivingCharacters,
      state.characters.filter((character) => character.status === 'living').length,
    );
    records.push({
      monthIndex: state.clock.monthIndex,
      revision: state.revision,
      hash: hashM9WorldState(state),
      eventCount: state.events.length,
      eventsThisMonth: events.length,
      ruleFiredThisMonth,
      commandStatuses: ['advance:applied'],
    });
  }
  return {
    state,
    records,
    tickDurationsMs,
    invariantProblems,
    monthlyRuleEvents,
    fullEvents,
    maxRuleFiredPerMonth,
    maxLivingCharacters,
  };
}

function validateRuleFiredEvent(
  event: M9ArchiveEvent,
  registryLookup?: (id: string) => { readonly kind: string; readonly data: unknown } | undefined,
): string[] {
  const problems: string[] = [];
  const shape = event as unknown as {
    readonly budgetClass?: unknown;
    readonly payload?: Record<string, unknown>;
  };
  if (shape.budgetClass !== 'rule_monthly') problems.push(`rule_fired ${event.sequence}: budgetClass must be rule_monthly`);
  const payload = shape.payload ?? {};
  const ruleId = stringOf(payload.ruleId);
  const choiceId = stringOf(payload.choiceId);
  if (ruleId.length === 0) problems.push(`rule_fired ${event.sequence}: payload.ruleId must be a string`);
  if (stringOf(payload.characterId).length === 0) problems.push(`rule_fired ${event.sequence}: payload.characterId must be a string`);
  if (choiceId.length === 0) problems.push(`rule_fired ${event.sequence}: payload.choiceId must be a string`);
  if (!Number.isSafeInteger(payload.scoreBP) || (payload.scoreBP as number) < 0 || (payload.scoreBP as number) > 10_000) {
    problems.push(`rule_fired ${event.sequence}: payload.scoreBP must be an integer 0..10000`);
  }
  if (typeof payload.tie !== 'boolean') problems.push(`rule_fired ${event.sequence}: payload.tie must be boolean`);
  const outcomes = recordOf(payload.outcomes);
  if (!Array.isArray(outcomes.traitsAdded) || !Array.isArray(outcomes.traitsRemoved) || !Array.isArray(outcomes.meterChanges)) {
    problems.push(`rule_fired ${event.sequence}: payload.outcomes arrays missing`);
  }
  if (registryLookup !== undefined && ruleId.length > 0) {
    const definition = registryLookup(ruleId);
    if (definition === undefined || definition.kind !== 'm9_rule') {
      problems.push(`rule_fired ${event.sequence}: ruleId ${ruleId} is not a pinned m9_rule`);
    } else {
      const choices = (definition.data as { readonly choices?: readonly { readonly choiceId?: string }[] }).choices ?? [];
      if (!choices.some((choice) => choice.choiceId === choiceId)) {
        problems.push(`rule_fired ${event.sequence}: choiceId ${choiceId} is not defined on ${ruleId}`);
      }
    }
  }
  return problems;
}

function goldenDifferences(
  records: readonly Record<string, unknown>[],
  goldenRecordsValue: unknown,
): readonly string[] {
  const goldenRecords = arrayOf(goldenRecordsValue).map(recordOf);
  const problems: string[] = [];
  if (goldenRecords.length !== records.length) {
    return [`golden records length ${goldenRecords.length} != ${records.length}`];
  }
  for (const [index, record] of records.entries()) {
    const golden = goldenRecords[index]!;
    for (const field of ['monthIndex', 'revision', 'hash', 'eventCount', 'eventsThisMonth', 'ruleFiredThisMonth']) {
      if (record[field] !== golden[field]) {
        problems.push(`record ${index + 1}.${field}: computed=${String(record[field])} golden=${String(golden[field])}`);
      }
    }
  }
  return problems;
}

function sumRuleFireCounts(state: M9WorldState): number {
  return Object.values(state.rules.ruleFireCounts).reduce((sum, value) => sum + value, 0);
}

// ---------------------------------------------------------------------------
// S-A standard-24m
// ---------------------------------------------------------------------------

function runStandard24m(root: string): {
  readonly checks: readonly M9ScenarioCheck[];
  readonly invariantFailures: readonly string[];
  readonly result: Record<string, unknown>;
} {
  const seed = M9_PROTOCOL_SEEDS['standard-24m']![0]!;
  const golden = readJson(root, 'tests/fixtures/golden-run-m9-standard-24m.json');
  const initial = createM9World({ seed, registry: createM9ContentRegistry() });
  const advance = advanceMonthsWithRecords(initial, 24, { label: 'standard-24m', verifyFiredPayloads: false });
  const state = advance.state;
  const finalHash = hashM9WorldState(state);
  const goldenFinalHash = stringOf(golden.finalHash);
  const goldenFinalHashMatch = finalHash === goldenFinalHash;
  const recordProblems = goldenDifferences(advance.records, golden.records);
  const controlDefault = createM9World({ seed: STANDARD_CONTROL_SEED, registry: createM9ContentRegistry() });
  const controlExplicit = createM9World({
    seed: STANDARD_CONTROL_SEED,
    registry: createM9ContentRegistry(),
    historicalStartMonths: 0,
  });
  const controlDefaultHash = hashM9WorldState(controlDefault);
  const controlExplicitHash = hashM9WorldState(controlExplicit);
  const controlHashesEqual = controlDefaultHash === controlExplicitHash;
  const ruleFireCounts = { ...state.rules.ruleFireCounts };
  const ruleFiredCount = sumRuleFireCounts(state);
  const invariantFailures = [...advance.invariantProblems, ...recordProblems];
  const result: Record<string, unknown> = {
    scenario: 'standard-24m',
    evidenceKind: 'deterministic-seed',
    seed,
    engineVersion: M9_ENGINE_VERSION,
    schemaVersion: M9_SCHEMA_VERSION,
    contentPack: M9_CONTENT_PACK_VERSION,
    contentHash: state.content.hash,
    origin: state.origin,
    modClosure: [],
    months: 24,
    finalMonthIndex: state.clock.monthIndex,
    finalRevision: state.revision,
    finalEventCount: state.events.length,
    finalHash,
    goldenFinalHash,
    goldenFinalHashMatch,
    goldenRecordsMatch: recordProblems.length === 0,
    ruleFiredCount,
    ruleFireCounts,
    records: advance.records,
    controlN0Seed: STANDARD_CONTROL_SEED,
    controlN0DefaultHash: controlDefaultHash,
    controlN0ExplicitHash: controlExplicitHash,
    controlHashesEqual,
    monthlyInvariantFailures: advance.invariantProblems.length,
    storage: {
      stateJsonBytes: measureBytes(state),
      eventsJsonBytes: measureBytes(state.events),
      fullHistoryEventsBytes: measureBytes(advance.fullEvents),
    },
    timings: {
      advanceMs: advance.tickDurationsMs.reduce((sum, value) => sum + value, 0),
      tickLatencyMs: summarize(advance.tickDurationsMs),
    },
  };
  const checks: M9ScenarioCheck[] = [
    check('final-hash-golden', goldenFinalHashMatch, `computed=${finalHash} golden=${goldenFinalHash}`),
    check('golden-monthly-records', recordProblems.length === 0,
      recordProblems.length === 0 ? '24 monthly hashes/counts equal golden-run-m9-standard-24m.json' : recordProblems.slice(0, 4).join('; ')),
    check('no-rule-fired', ruleFiredCount === 0 && Object.keys(ruleFireCounts).length === 0,
      `ruleFiredCount=${ruleFiredCount} ruleFireCounts=${JSON.stringify(ruleFireCounts)}`),
    check('advance-24m', state.clock.monthIndex === 24 && state.revision === 24,
      `final month=${state.clock.monthIndex} revision=${state.revision} events=${state.eventSequence}`),
    check('n0-control-hashes-equal', controlHashesEqual,
      `default=${controlDefaultHash} explicit=${controlExplicitHash}`),
    check('monthly-invariants', advance.invariantProblems.length === 0, `${advance.invariantProblems.length} invariant problems`),
    check('protocol-fixed', protocolFor('standard-24m').protocolCompliant, 'fixed seed/months'),
  ];
  return { checks, invariantFailures, result };
}

export function customScenarioTraitMeterCheck(input: {
  readonly traitBoundsOk: boolean;
  readonly meterBoundsOk: boolean;
  readonly fixtureTraitAdded: boolean;
  readonly fixtureMeterUpdated: boolean;
  readonly traits: number;
  readonly meters: number;
}): M9ScenarioCheck {
  return check(
    'trait-meter-bounds',
    input.traitBoundsOk && input.meterBoundsOk && input.fixtureTraitAdded && input.fixtureMeterUpdated,
    `traitBounds=${String(input.traitBoundsOk)} meterBounds=${String(input.meterBoundsOk)} fixtureTraitAdded=${String(input.fixtureTraitAdded)} fixtureMeterUpdated=${String(input.fixtureMeterUpdated)} traits=${input.traits} meters=${input.meters}`,
  );
}

// ---------------------------------------------------------------------------
// S-B custom-scenario-24m
// ---------------------------------------------------------------------------

async function runCustomScenario24m(root: string): Promise<{
  readonly checks: readonly M9ScenarioCheck[];
  readonly invariantFailures: readonly string[];
  readonly result: Record<string, unknown>;
  readonly fixtureBytes: Uint8Array;
}> {
  const seed = M9_PROTOCOL_SEEDS['custom-scenario-24m']![0]!;
  const golden = readJson(root, 'tests/fixtures/golden-run-m9-custom-scenario-24m.json');
  const fixturePath = path.resolve(root, M9_FIXTURE_PACKAGE_PATH);
  const bytes = new Uint8Array(readFileSync(fixturePath));
  const baseRegistry = createM9ContentRegistry();
  const validationContext = { resolvableDefinitions: baseRegistry.definitions() };
  const validationStarted = performance.now();
  const validated = validateM9ModPackage(bytes, validationContext);
  const packageValidationMs = performance.now() - validationStarted;
  const installed: readonly M9InstalledMod[] = [{
    manifest: validated.manifest,
    content: validated.package.content,
  }];
  const resolved = resolveM9Scenario(installed, M9_FIXTURE_SCENARIO_ID, baseRegistry);
  const registryStarted = performance.now();
  const built = buildM9ContentRegistry(baseRegistry, installed, resolved.closureIds);
  const registryBuildMs = performance.now() - registryStarted;
  const fixtureForStorage: M9LoadedFixturePackage = {
    bytes,
    packageByteLength: bytes.byteLength,
    modId: M9_FIXTURE_MOD_ID,
    scenarioId: M9_FIXTURE_SCENARIO_ID,
    validated,
    installed,
    resolved,
    built,
  };
  const createStarted = performance.now();
  const initial = createM9ScenarioWorld({
    seed,
    scenario: resolved,
    closureRegistry: built.registry,
  });
  const scenarioWorldCreationMs = performance.now() - createStarted;
  const modClosure = [...resolved.modIds];
  const initialRules = canonicalJson(initial.rules);
  const registryLookup = (id: string) => {
    const definition = built.registry.get(id);
    return definition === undefined ? undefined : { kind: definition.kind, data: definition.data };
  };
  const advance = advanceMonthsWithRecords(initial, 24, {
    label: 'custom-scenario-24m',
    verifyFiredPayloads: true,
    registryLookup,
  });
  const state = advance.state;
  const invariantProblems = [...advance.invariantProblems];
  const finalHash = hashM9WorldState(state);
  const goldenFinalHash = stringOf(golden.finalHash);
  const goldenFinalHashMatch = finalHash === goldenFinalHash;
  const recordProblems = goldenDifferences(advance.records, golden.records);
  const ruleFireCounts = { ...state.rules.ruleFireCounts };
  const ruleFiredCount = sumRuleFireCounts(state);
  const fixtureRule = built.registry.get(`${M9_FIXTURE_MOD_ID}:rule-spiritual-breakthrough`);
  const fixtureMaxFires = fixtureRule === undefined
    ? 0
    : ((fixtureRule.data as M9RuleDefinition).maxFiresPerWorld);
  let ruleFireCountsWithinMax = Object.keys(ruleFireCounts).length > 0;
  for (const [ruleId, count] of Object.entries(ruleFireCounts)) {
    const definition = built.registry.get(ruleId);
    const maxFires = definition === undefined || definition.kind !== 'm9_rule'
      ? 0
      : (definition.data as M9RuleDefinition).maxFiresPerWorld;
    if (count > maxFires || maxFires < 1) {
      ruleFireCountsWithinMax = false;
      invariantProblems.push(`ruleFireCounts[${ruleId}]=${count} exceeds maxFiresPerWorld ${maxFires}`);
    }
  }
  // Trait/meter state bounds + fixture-specific observed effects.
  let traitBoundsOk = true;
  let meterBoundsOk = true;
  let fixtureTraitAdded = false;
  let fixtureMeterUpdated = false;
  for (const [characterId, traits] of Object.entries(state.rules.traitIdsByCharacterId)) {
    if (traits.length > 8) {
      traitBoundsOk = false;
      invariantProblems.push(`character ${characterId} has ${traits.length} traits > 8`);
    }
    for (const traitId of traits) {
      const definition = built.registry.get(traitId);
      if (definition === undefined || definition.kind !== 'm9_trait') {
        traitBoundsOk = false;
        invariantProblems.push(`character ${characterId} trait ${traitId} is not a pinned m9_trait`);
      }
      if (traitId === FIXTURE_TRAIT_MARK) fixtureTraitAdded = true;
    }
  }
  for (const [characterId, meters] of Object.entries(state.rules.metersByCharacterId)) {
    if (Object.keys(meters).length > 8) {
      meterBoundsOk = false;
      invariantProblems.push(`character ${characterId} has ${Object.keys(meters).length} meters > 8`);
    }
    for (const [meterId, value] of Object.entries(meters)) {
      const definition = built.registry.get(meterId);
      if (definition === undefined || definition.kind !== 'm9_meter') {
        meterBoundsOk = false;
        invariantProblems.push(`character ${characterId} meter ${meterId} is not a pinned m9_meter`);
        continue;
      }
      const data = definition.data as { readonly min: number; readonly max: number };
      if (!Number.isSafeInteger(value) || value < data.min || value > data.max) {
        meterBoundsOk = false;
        invariantProblems.push(`character ${characterId} meter ${meterId}=${value} outside [${data.min}, ${data.max}]`);
      }
      if (meterId === FIXTURE_METER_ENERGY && value < FIXTURE_METER_INITIAL) fixtureMeterUpdated = true;
    }
  }
  if (initialRules !== canonicalJson(EMPTY_RULES)) {
    invariantProblems.push('custom scenario world rules slice must start empty');
  }
  if (initial.origin !== `scenario:${M9_FIXTURE_MOD_ID}/scenario-jade-cultivation`) {
    invariantProblems.push(`custom scenario origin mismatch: ${String(initial.origin)}`);
  }
  if (initial.content.hash !== built.manifestHash) {
    invariantProblems.push(`custom scenario content hash ${initial.content.hash} != closure manifest ${built.manifestHash}`);
  }
  const modStorage: M9ModsStorageFeatureTimings = await measureM9ModsStorage(fixtureForStorage);
  const invariantFailures = [...invariantProblems, ...recordProblems];
  const result: Record<string, unknown> = {
    scenario: 'custom-scenario-24m',
    evidenceKind: 'deterministic-seed',
    seed,
    engineVersion: M9_ENGINE_VERSION,
    schemaVersion: M9_SCHEMA_VERSION,
    contentPack: M9_CONTENT_PACK_VERSION,
    contentHash: initial.content.hash,
    origin: initial.origin,
    modClosure,
    modId: M9_FIXTURE_MOD_ID,
    scenarioId: resolved.scenarioId,
    fixture: M9_FIXTURE_PACKAGE_PATH,
    packageByteLength: bytes.byteLength,
    packageHash: validated.packageHash,
    packIds: [M9_FIXTURE_MOD_ID],
    sanitizedCount: validated.sanitizedCount,
    fixtureMaxFires: fixtureMaxFires,
    months: 24,
    finalMonthIndex: state.clock.monthIndex,
    finalRevision: state.revision,
    finalEventCount: state.events.length,
    finalHash,
    goldenFinalHash,
    goldenFinalHashMatch,
    goldenRecordsMatch: recordProblems.length === 0,
    ruleFiredCount,
    ruleFireCounts,
    ruleFireCountsWithinMax,
    monthlyMaxRuleFired: advance.maxRuleFiredPerMonth,
    ruleFiredPayloadsValid: advance.invariantProblems.length === 0,
    fixtureTraitAdded,
    fixtureMeterUpdated,
    traitBoundsOk,
    meterBoundsOk,
    records: advance.records,
    monthlyInvariantFailures: advance.invariantProblems.length,
    storage: {
      stateJsonBytes: measureBytes(state),
      eventsJsonBytes: measureBytes(state.events),
      fullHistoryEventsBytes: measureBytes(advance.fullEvents),
      m9ModsRecordJsonBytes: modStorage.recordJsonBytes,
    },
    timings: {
      packageValidationMs,
      registryBuildMs,
      scenarioWorldCreationMs,
      advanceMs: advance.tickDurationsMs.reduce((sum, value) => sum + value, 0),
      tickLatencyMs: summarize(advance.tickDurationsMs),
    },
  };
  const checks: M9ScenarioCheck[] = [
    check('fixture-origin', initial.origin === `scenario:${M9_FIXTURE_MOD_ID}/scenario-jade-cultivation`,
      `origin=${String(initial.origin)}`),
    check('closure-pinned', initial.content.hash === built.manifestHash && modClosure.join(',') === M9_FIXTURE_MOD_ID,
      `contentHash=${initial.content.hash} modClosure=${modClosure.join(',')}`),
    check('rules-start-empty', initialRules === canonicalJson(EMPTY_RULES), 'rules slice initialized empty'),
    check('final-hash-golden', goldenFinalHashMatch, `computed=${finalHash} golden=${goldenFinalHash}`),
    check('golden-monthly-records', recordProblems.length === 0,
      recordProblems.length === 0 ? '24 monthly hashes/counts equal golden-run-m9-custom-scenario-24m.json' : recordProblems.slice(0, 4).join('; ')),
    check('rule-fired-observed', ruleFiredCount >= 1 && Object.keys(ruleFireCounts).length >= 1,
      `ruleFiredCount=${ruleFiredCount} ruleFireCounts=${JSON.stringify(ruleFireCounts)}`),
    check('rule-fire-counts-within-max', ruleFireCountsWithinMax,
      `counts=${JSON.stringify(ruleFireCounts)} fixtureMaxFires=${fixtureMaxFires}`),
    check('monthly-fire-cap', advance.maxRuleFiredPerMonth <= 32 && advance.maxRuleFiredPerMonth >= 1,
      `maxRuleFiredPerMonth=${advance.maxRuleFiredPerMonth} <= 32`),
    check('rule-fired-payloads', advance.invariantProblems.length === 0,
      `${advance.invariantProblems.length} payload/invariant problems`),
    customScenarioTraitMeterCheck({
      traitBoundsOk,
      meterBoundsOk,
      fixtureTraitAdded,
      fixtureMeterUpdated,
      traits: Object.keys(state.rules.traitIdsByCharacterId).length,
      meters: Object.keys(state.rules.metersByCharacterId).length,
    }),
    check('monthly-invariants', advance.invariantProblems.length === 0, `${advance.invariantProblems.length} invariant problems`),
    check('protocol-fixed', protocolFor('custom-scenario-24m').protocolCompliant, 'fixed seed/months'),
  ];
  return { checks, invariantFailures, result, fixtureBytes: bytes };
}

// ---------------------------------------------------------------------------
// S-C rules-stress
// ---------------------------------------------------------------------------

function runStressOnce(
  root: string,
  options: { readonly verifyPayloads: boolean },
): {
  readonly state: M9WorldState;
  readonly records: readonly Record<string, unknown>[];
  readonly tickDurationsMs: readonly number[];
  readonly invariantProblems: readonly string[];
  readonly maxRuleFiredPerMonth: number;
  readonly maxLivingCharacters: number;
  readonly ruleCount: number;
  readonly firingRuleCount: number;
  readonly nonFiringRuleCount: number;
  readonly expectedMonthlyFires: number;
  readonly fullEvents: readonly M9ArchiveEvent[];
} {
  void root;
  const stress = buildM9StressPackage();
  const baseRegistry = createM9ContentRegistry();
  const validated = validateM9ModPackage(stress.bytes, { resolvableDefinitions: baseRegistry.definitions() });
  const installed: readonly M9InstalledMod[] = [{ manifest: validated.manifest, content: validated.package.content }];
  const resolved = resolveM9Scenario(installed, stress.scenarioId, baseRegistry);
  const built = buildM9ContentRegistry(baseRegistry, installed, resolved.closureIds);
  const seed = M9_PROTOCOL_SEEDS['rules-stress']![0]!;
  const initial = createM9ScenarioWorld({ seed, scenario: resolved, closureRegistry: built.registry });
  const registryLookup = (id: string) => {
    const definition = built.registry.get(id);
    return definition === undefined ? undefined : { kind: definition.kind, data: definition.data };
  };
  const advance = advanceMonthsWithRecords(initial, 12, {
    label: 'rules-stress',
    verifyFiredPayloads: options.verifyPayloads,
    registryLookup,
  });
  const invariantProblems = [...advance.invariantProblems];
  if (advance.maxRuleFiredPerMonth > 32) {
    invariantProblems.push(`maxRuleFiredPerMonth ${advance.maxRuleFiredPerMonth} > 32`);
  }
  return {
    state: advance.state,
    records: advance.records,
    tickDurationsMs: advance.tickDurationsMs,
    invariantProblems,
    maxRuleFiredPerMonth: advance.maxRuleFiredPerMonth,
    maxLivingCharacters: advance.maxLivingCharacters,
    ruleCount: stress.ruleCount,
    firingRuleCount: stress.firingRuleCount,
    nonFiringRuleCount: stress.nonFiringRuleCount,
    expectedMonthlyFires: stress.expectedMonthlyFires,
    fullEvents: advance.fullEvents,
  };
}

function runRulesStress(root: string): {
  readonly checks: readonly M9ScenarioCheck[];
  readonly invariantFailures: readonly string[];
  readonly result: Record<string, unknown>;
} {
  const first = runStressOnce(root, { verifyPayloads: true });
  const inv = [...first.invariantProblems];
  // Exact upper bound for the stress rules: 32 firing rules each evaluate
  // (L-1)*1 condition for non-controlled characters + 8 conditions for the
  // controlled character + 4 choices * 4 when predicates + 4 applied effects;
  // 32 non-firing rules each stop at their first (false) condition for L living.
  const stepsUpperBound = first.firingRuleCount * (first.maxLivingCharacters + 27)
    + first.nonFiringRuleCount * first.maxLivingCharacters;
  if (stepsUpperBound > M9_RULE_STEP_CAP_PER_MONTH) {
    inv.push(`rule steps upper bound ${stepsUpperBound} exceeds cap ${M9_RULE_STEP_CAP_PER_MONTH}`);
  }
  if (first.maxRuleFiredPerMonth > 32) inv.push(`maxRuleFiredPerMonth ${first.maxRuleFiredPerMonth} > 32`);
  if (first.records.some((record) => (record.ruleFiredThisMonth as number) > 32)) {
    inv.push('a month exceeded 32 rule_fired events');
  }
  const second = runStressOnce(root, { verifyPayloads: false });
  const firstHash = hashM9WorldState(first.state);
  const secondHash = hashM9WorldState(second.state);
  const repeatHashMatch = firstHash === secondHash;
  if (!repeatHashMatch) inv.push(`repeat run hash mismatch: ${firstHash} != ${secondHash}`);
  const ruleFireCounts = { ...first.state.rules.ruleFireCounts };
  const ruleFiredCount = sumRuleFireCounts(first.state);
  let ruleFireCountsWithinMax = Object.keys(ruleFireCounts).length > 0;
  for (const [ruleId, count] of Object.entries(ruleFireCounts)) {
    if (count > 1_000 || count < 1) {
      ruleFireCountsWithinMax = false;
      inv.push(`ruleFireCounts[${ruleId}]=${count} outside 1..1000`);
    }
  }
  const result: Record<string, unknown> = {
    scenario: 'rules-stress',
    evidenceKind: 'constructed-sample',
    seed: M9_PROTOCOL_SEEDS['rules-stress']![0]!,
    engineVersion: M9_ENGINE_VERSION,
    schemaVersion: M9_SCHEMA_VERSION,
    contentPack: M9_CONTENT_PACK_VERSION,
    contentHash: first.state.content.hash,
    origin: first.state.origin,
    modClosure: [M9_STRESS_MOD_ID],
    scenarioId: M9_STRESS_SCENARIO_ID,
    ruleCount: first.ruleCount,
    firingRuleCount: first.firingRuleCount,
    nonFiringRuleCount: first.nonFiringRuleCount,
    maxRuleFiresPerMonth: first.maxRuleFiredPerMonth,
    monthlyCap: 32,
    ruleFiredCount,
    ruleFireCounts,
    ruleFireCountsWithinMax,
    ruleStepsUpperBound: stepsUpperBound,
    stepCap: M9_RULE_STEP_CAP_PER_MONTH,
    maxLivingCharacters: Math.max(first.maxLivingCharacters, second.maxLivingCharacters),
    deterministicRepeatHashMatch: repeatHashMatch,
    finalHash: firstHash,
    months: 12,
    finalMonthIndex: first.state.clock.monthIndex,
    finalRevision: first.state.revision,
    monthlyRecords: first.records,
    monthlyInvariantFailures: first.invariantProblems.length,
    storage: {
      stateJsonBytes: measureBytes(first.state),
      eventsJsonBytes: measureBytes(first.state.events),
      fullHistoryEventsBytes: measureBytes(first.fullEvents),
    },
    timings: {
      firstRunTickLatencyMs: summarize(first.tickDurationsMs),
      secondRunTickLatencyMs: summarize(second.tickDurationsMs),
      firstRunMs: first.tickDurationsMs.reduce((sum, value) => sum + value, 0),
    },
  };
  const checks: M9ScenarioCheck[] = [
    check('stress-package-64-rules', first.ruleCount === 64 && first.firingRuleCount === 32 && first.nonFiringRuleCount === 32,
      `rules=${first.ruleCount} firing=${first.firingRuleCount} nonFiring=${first.nonFiringRuleCount} expectedMonthlyFires=${first.expectedMonthlyFires}`),
    check('max-fires-per-month-cap', first.maxRuleFiredPerMonth <= 32,
      `maxRuleFiredPerMonth=${first.maxRuleFiredPerMonth} cap=32`),
    check('rule-steps-upper-bound', stepsUpperBound <= M9_RULE_STEP_CAP_PER_MONTH,
      `upperBound=${stepsUpperBound} cap=${M9_RULE_STEP_CAP_PER_MONTH} maxLiving=${first.maxLivingCharacters}`),
    check('deterministic-repeat-hash', repeatHashMatch, `first=${firstHash} second=${secondHash}`),
    check('rule-fire-counts-within-max', ruleFireCountsWithinMax, `counts=${Object.keys(ruleFireCounts).length} rules`),
    check('monthly-invariants', first.invariantProblems.length === 0, `${first.invariantProblems.length} invariant problems`),
    check('protocol-fixed', protocolFor('rules-stress').protocolCompliant, 'fixed seed/months'),
  ];
  return { checks, invariantFailures: inv, result };
}

// ---------------------------------------------------------------------------
// S-D migrate-m8
// ---------------------------------------------------------------------------

function advanceMigratedMonths(state: M9WorldState, label: string): {
  readonly state: M9WorldState;
  readonly invariantProblems: readonly string[];
  readonly tickDurationsMs: readonly number[];
} {
  let current = state;
  const invariantProblems: string[] = [];
  const tickDurationsMs: number[] = [];
  for (let step = 1; step <= 12; step += 1) {
    const started = performance.now();
    const outcome = advanceM9Month({ state: current, archive: m9NextArchive(current), interruptionPolicy: 'none' });
    tickDurationsMs.push(performance.now() - started);
    if (outcome.result.status !== 'applied') {
      const detail = outcome.result.status === 'rejected'
        ? `${outcome.result.code}: ${outcome.result.message}`
        : outcome.result.status;
      invariantProblems.push(`${label} month ${step} rejected: ${detail}`);
      break;
    }
    current = outcome.state;
    invariantProblems.push(...checkM9WorldInvariants(current).map((problem) => `${label} month ${current.clock.monthIndex}: ${problem}`));
  }
  return { state: current, invariantProblems, tickDurationsMs };
}

async function runMigrateM8(root: string): Promise<{
  readonly checks: readonly M9ScenarioCheck[];
  readonly invariantFailures: readonly string[];
  readonly result: Record<string, unknown>;
}> {
  const fixturePath = 'tests/fixtures/m8-portable-archive.json';
  const text = readFileSync(path.resolve(root, fixturePath), 'utf8');
  const compat = readJson(root, M9_COMPAT_EXPECTED_PATH);
  const fixtures = recordOf(compat.fixtures);
  const expected = recordOf(fixtures[fixturePath.slice('tests/fixtures/'.length)]);
  const compatExpectedHash = stringOf(expected.hashM9WorldState);
  const expectedSourceEventCount = numberOf(expected.eventCount);
  const parsed = parseM8PortableArchive(text, { compression: 'none' });
  if (parsed.kind !== 'm8') {
    throw new Error(`expected m8 portable archive, got ${parsed.kind}`);
  }
  const sourceState = parsed.archive.state;
  const sourceEvents = parsed.archive.objectiveHistory.events;
  const migrationStarted = performance.now();
  const migration = await migrateM8PortableWorldToM9(text, { registry: createM9ContentRegistry() });
  const migrationMs = performance.now() - migrationStarted;
  const migratedHash = hashM9WorldState(migration.state);
  const compatHashMatch = migratedHash === compatExpectedHash;
  const sourceEventCount = sourceEvents.length;
  const v9Markers = migration.history.events.filter((event) =>
    event.type === 'world_upgraded'
    && (event as { readonly eventFormatVersion?: number }).eventFormatVersion === M9_EVENT_FORMAT_VERSION);
  const migrationMarkerCount = v9Markers.length;
  const migrationMarkerSequence = v9Markers[0]?.sequence ?? 0;
  const migratedEventCount = migration.history.events.length;
  const migrationEventsAdded = migratedEventCount - sourceEventCount;
  const rulesEmpty = isDeepStrictEqual(migration.state.rules, EMPTY_RULES);
  const sourceSlicesPreserved = canonicalJson(migration.state.supernatural) === canonicalJson(sourceState.supernatural)
    && canonicalJson(migration.state.civics) === canonicalJson(sourceState.civics);
  const header = migration.header;
  const modClosure = [...header.modClosure];
  const scenarioId = header.scenarioId ?? '';

  const portableAdvance = advanceMigratedMonths(migration.state, 'migrate-m8 portable');
  const invariantProblems = [...portableAdvance.invariantProblems];
  if (expectedSourceEventCount !== sourceEventCount) {
    invariantProblems.push(`sourceEventCount ${sourceEventCount} != compat-expected ${expectedSourceEventCount}`);
  }

  // Stored path: save the frozen M8 source into m8Store, then migrateStored on m9Store.
  let storedHash = '';
  let storedFinalHash = '';
  const storedProblems: string[] = [];
  try {
    const factory = new IDBFactory();
    let clock = 1_700_000_000_000;
    const now = (): number => {
      clock += 1;
      return clock;
    };
    const m8Store = openM8SaveStore({ indexedDB: factory, now });
    try {
      await m8Store.save(sourceState, sourceEvents as M8ArchiveEvent[], createM8ContentRegistry(), {
        worldId: sourceState.worldId,
        branchId: 'main',
        expectedPreviousRevision: null,
      });
    } finally {
      m8Store.close();
    }
    const m9Store = openM9SaveStore({ indexedDB: factory, now });
    try {
      const outcome = await m9Store.migrateStored(sourceState.worldId);
      storedHash = hashM9WorldState(outcome.state);
      const storedAdvance = advanceMigratedMonths(outcome.state, 'migrate-m8 stored');
      storedProblems.push(...storedAdvance.invariantProblems);
      storedFinalHash = hashM9WorldState(storedAdvance.state);
    } finally {
      m9Store.close();
    }
  } catch (error) {
    storedProblems.push(`stored migration path failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  invariantProblems.push(...storedProblems);
  const portableStoredHashMatches = storedHash !== '' && storedHash === migratedHash;
  const finalHashAfter12Months = hashM9WorldState(portableAdvance.state);
  const finalHashStoredMatchesPortable = storedFinalHash !== '' && storedFinalHash === finalHashAfter12Months;
  const pinned = M9_PINNED_FINAL_HASHES['migrate-m8'];
  const expectedFinalHash = pinned === undefined || pinned === '' ? null : pinned;
  const finalHashMatchesPinned = expectedFinalHash === null ? true : finalHashAfter12Months === expectedFinalHash;
  const invariantFailures = [...invariantProblems];
  const result: Record<string, unknown> = {
    scenario: 'migrate-m8',
    evidenceKind: 'deterministic-seed',
    seed: fixturePath,
    fixture: fixturePath,
    engineVersion: M9_ENGINE_VERSION,
    schemaVersion: M9_SCHEMA_VERSION,
    contentPack: M9_CONTENT_PACK_VERSION,
    contentHash: migration.state.content.hash,
    origin: migration.state.origin,
    modClosure,
    scenarioId,
    sourceEventCount,
    migratedEventCount,
    migrationMarkerCount,
    migrationEventsAdded,
    migrationMarkerSequence,
    rulesEmpty,
    compatExpectedHash,
    migratedHash,
    compatHashMatch,
    sourceSlicesPreserved,
    portableStoredHashMatches,
    storedHash,
    finalAdvanceMonths: 12,
    finalMonthIndex: portableAdvance.state.clock.monthIndex,
    finalRevision: portableAdvance.state.revision,
    finalHashAfter12Months,
    storedFinalHash,
    finalHashStoredMatchesPortable,
    expectedFinalHash,
    finalHashMatchesPinned,
    monthlyInvariantFailures: invariantProblems.length,
    storage: {
      migratedStateJsonBytes: measureBytes(migration.state),
      migratedHistoryEventsBytes: measureBytes(migration.history.events),
      finalStateJsonBytes: measureBytes(portableAdvance.state),
    },
    timings: {
      migrationMs,
      advanceMs: portableAdvance.tickDurationsMs.reduce((sum, value) => sum + value, 0),
      tickLatencyMs: summarize(portableAdvance.tickDurationsMs),
    },
  };
  const checks: M9ScenarioCheck[] = [
    check('compat-hash', compatHashMatch, `computed=${migratedHash} expected=${compatExpectedHash}`),
    check('v9-marker-unique', migrationMarkerCount === 1 && migrationEventsAdded === 1,
      `v9 markers=${migrationMarkerCount} addedEvents=${migrationEventsAdded} sequence=${migrationMarkerSequence}`),
    check('rules-slice-empty', rulesEmpty, `rules=${JSON.stringify(migration.state.rules)}`),
    check('standard-pin', modClosure.length === 0 && scenarioId === M9_STANDARD_SCENARIO_ID,
      `modClosure=${JSON.stringify(modClosure)} scenarioId=${scenarioId}`),
    check('m7-m8-slices-preserved', sourceSlicesPreserved,
      'supernatural and civics byte-identical to frozen M8 source'),
    check('stored-path-hash-match', portableStoredHashMatches,
      `stored=${storedHash} portable=${migratedHash}`),
    check('stored-final-hash', finalHashStoredMatchesPortable,
      `stored=${storedFinalHash} portable=${finalHashAfter12Months}`),
    check('advance-12m', portableAdvance.state.clock.monthIndex === 12 + 36,
      `final month=${portableAdvance.state.clock.monthIndex} revision=${portableAdvance.state.revision}`),
    check('final-hash-pinned', finalHashMatchesPinned,
      expectedFinalHash === null ? `computed=${finalHashAfter12Months} (not pinned yet)` : `computed=${finalHashAfter12Months} pinned=${expectedFinalHash}`),
    check('monthly-invariants', invariantProblems.length === 0, `${invariantProblems.length} invariant problems`),
    check('protocol-fixed', protocolFor('migrate-m8').protocolCompliant, 'fixed fixture/months'),
  ];
  return { checks, invariantFailures, result };
}

// ---------------------------------------------------------------------------
// S-E package-rejections
// ---------------------------------------------------------------------------

async function runPackageRejections(root: string): Promise<{
  readonly checks: readonly M9ScenarioCheck[];
  readonly invariantFailures: readonly string[];
  readonly result: Record<string, unknown>;
}> {
  const outcome = await runM9PackageMatrix({ repositoryRoot: root });
  const invariantFailures: string[] = [];
  if (!outcome.fixture.matchesCompatExpected) {
    invariantFailures.push(...outcome.fixture.compatProblems.map((problem) => `fixture: ${problem}`));
  }
  if (outcome.unexpected.length > 0) invariantFailures.push(...outcome.unexpected);
  if (outcome.missingCodes.length > 0) {
    invariantFailures.push(`missing error codes: ${outcome.missingCodes.join(', ')}`);
  }
  const result: Record<string, unknown> = {
    scenario: 'package-rejections',
    evidenceKind: 'constructed-sample',
    seed: M9_PROTOCOL_SEEDS['package-rejections']![0]!,
    fixture: M9_FIXTURE_PACKAGE_PATH,
    fixtureByteLength: outcome.fixture.byteLength,
    fixturePackageHash: outcome.fixture.packageHash,
    fixtureContentHash: outcome.fixture.contentHash,
    fixtureMatchesCompatExpected: outcome.fixture.matchesCompatExpected,
    matrixCaseCount: outcome.caseCount,
    matrixPassedCount: outcome.passedCount,
    matrixFailedCount: outcome.failedCount,
    coveredCodes: outcome.coveredCodes,
    missingCodes: outcome.missingCodes,
    unexpected: outcome.unexpected,
    allPassed: outcome.allPassed,
    wallRuntimeMs: outcome.wallRuntimeMs,
  };
  const checks: M9ScenarioCheck[] = [
    check('fixture-compat-pins', outcome.fixture.matchesCompatExpected,
      `packageHash=${outcome.fixture.packageHash} contentHash=${outcome.fixture.contentHash} bytes=${outcome.fixture.byteLength}`),
    check('matrix-all-cases', outcome.failedCount === 0 && outcome.unexpected.length === 0,
      `${outcome.passedCount}/${outcome.caseCount} cases matched their expected MOD_* code`),
    check('matrix-code-table-complete', outcome.missingCodes.length === 0,
      `covered=${outcome.coveredCodes.length} missing=${outcome.missingCodes.join(', ') || 'none'}`),
    check('protocol-fixed', protocolFor('package-rejections').protocolCompliant, 'fixed fixture/constructed matrix'),
  ];
  return { checks, invariantFailures, result };
}

// ---------------------------------------------------------------------------
// Scenario dispatch / CLI entry point
// ---------------------------------------------------------------------------

function measureBytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength;
}

function summarize(values: readonly number[]): Record<string, number> {
  if (values.length === 0) return { min: 0, p50: 0, p95: 0, p99: 0, max: 0, count: 0 };
  const sorted = [...values].sort((left, right) => left - right);
  const pick = (fraction: number): number => sorted[Math.min(sorted.length - 1, Math.floor(fraction * sorted.length))]!;
  return {
    min: sorted[0]!,
    p50: pick(0.5),
    p95: pick(0.95),
    p99: pick(0.99),
    max: sorted[sorted.length - 1]!,
    count: sorted.length,
  };
}

interface ScenarioOutcome {
  readonly checks: readonly M9ScenarioCheck[];
  readonly invariantFailures: readonly string[];
  readonly result: Record<string, unknown>;
  readonly fixtureBytes?: Uint8Array;
}

async function runScenario(scenario: M9ScenarioName, root: string): Promise<ScenarioOutcome> {
  switch (scenario) {
    case 'standard-24m': return runStandard24m(root);
    case 'custom-scenario-24m': return runCustomScenario24m(root);
    case 'rules-stress': return runRulesStress(root);
    case 'migrate-m8': return runMigrateM8(root);
    case 'package-rejections': return runPackageRejections(root);
  }
}

function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  return path.resolve(entry) === fileURLToPath(import.meta.url);
}

async function main(): Promise<void> {
  const options = parseM9ScenarioArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(`${helpText()}\n`);
    return;
  }
  const root = REPOSITORY_ROOT;
  const outputRoot = path.isAbsolute(options.outputDir)
    ? options.outputDir
    : path.resolve(root, options.outputDir);
  const command = `npm run report:m9:scenarios`
    + (options.scenario === null ? '' : ` -- --scenario ${options.scenario}`)
    + (options.outputDir === DEFAULT_OUTPUT_DIR ? '' : ` --output-dir ${options.outputDir}`);
  const scenarios = options.scenario === null ? [...M9_SCENARIO_NAMES] : [options.scenario];
  let failed = false;
  for (const scenario of scenarios) {
    const startedAt = performance.now();
    const environment = m9EnvironmentInfo(command, root);
    let report: M9ScenarioReport;
    let fixtureBytes: Uint8Array | undefined;
    try {
      const outcome = await runScenario(scenario, root);
      fixtureBytes = outcome.fixtureBytes;
      report = finalizeReport({
        scenario,
        protocol: protocolFor(scenario),
        checks: outcome.checks,
        invariantFailures: outcome.invariantFailures,
        result: outcome.result,
        startedAt,
        environment,
      });
    } catch (error) {
      const message = error instanceof M9ModError
        ? `${error.name}(${error.code}): ${error.message}`
        : error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      report = finalizeReport({
        scenario,
        protocol: protocolFor(scenario),
        checks: [check('scenario-run', false, message)],
        invariantFailures: [message],
        result: { scenario, error: message },
        startedAt,
        environment,
      });
    }
    const scenarioDir = path.join(outputRoot, scenario);
    mkdirSync(scenarioDir, { recursive: true });
    if (scenario === 'custom-scenario-24m' && fixtureBytes !== undefined) {
      writeFileSync(path.join(scenarioDir, 'm9-fixture-cultivation-1.0.0.shinobi-mod.json'), fixtureBytes);
    }
    const jsonPath = path.join(scenarioDir, 'report.json');
    const mdPath = path.join(scenarioDir, 'report.md');
    writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    writeFileSync(mdPath, renderM9ScenarioMarkdown(report), 'utf8');
    const validationProblems = validateM9ScenarioReport(report);
    process.stdout.write(`M9 scenario ${scenario}: ${report.status}\n`);
    process.stdout.write(`  checks: ${report.checks.filter((item) => item.ok).length}/${report.checks.length} passed; invariantFailures=${report.invariantFailures.length}; wallRuntimeMs=${report.wallRuntimeMs}\n`);
    process.stdout.write(`  report.json: ${jsonPath}\n  report.md: ${mdPath}\n`);
    if (report.status !== 'passed' || validationProblems.length > 0) {
      failed = true;
      if (validationProblems.length > 0) {
        process.stderr.write(`report validation problems for ${scenario}:\n${validationProblems.join('\n')}\n`);
      }
      if (report.invariantFailures.length > 0) {
        process.stderr.write(`invariant failures for ${scenario}:\n${report.invariantFailures.slice(0, 12).join('\n')}\n`);
      }
      for (const item of report.checks.filter((entry) => !entry.ok)) {
        process.stderr.write(`check ${item.id} FAIL: ${item.detail}\n`);
      }
    }
  }
  if (failed) process.exitCode = 1;
}

if (isEntryPoint()) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
