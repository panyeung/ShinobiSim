/**
 * M9 performance baseline (`baseline:m9`, M9-C10 / D33 / M9-AC-18 / M9-T-34)
 * and the shared M9 tooling helpers used by `tools/m9-scenario-report.mts` and
 * `tools/m9-package-check.mts`.
 *
 * The three C10 tool files own one shared module because `.mts` CLIs cannot
 * import each other extensionless under the project's bundler resolution;
 * this `.ts` module is importable from both CLIs and from `tests/performance/m9*.test.ts`.
 *
 * Measures a fresh M9 world's monthly tick latency p50/p95/p99 across fixed
 * seeds, process memory, serialized storage bytes, strict invariant/archive
 * validation, device/runtime details and the M9 feature timings required by
 * design §9/§12: rule stage (0 rules / fixture scenario / 32 fire cap), package
 * validation (1 KiB and ~1 MiB), dependency resolution (8 packs), scenario
 * world creation, `rule_fired` count and `m9Mods` storage bytes.
 *
 * The D33 gate compares M9 monthly tick p50 against a same-day/same-machine
 * `npm run baseline:m8` run: <= 1.5x passes, > 2.0x fails, strictly between is
 * a disclosed deviation. The CLI accepts `--m8-baseline <path>` (default
 * `artifacts/m9-scenarios/baseline/m8-performance-baseline.json`).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

import { IDBFactory } from 'fake-indexeddb';

import { buildM9ContentRegistry, resolveM9ModSet, resolveM9Scenario, type M9InstalledMod } from '../src/modding/m9ModResolution';
import {
  M9_MOD_ERROR_CODES,
  M9_MOD_PNG_MAGIC,
  M9_PACKAGE_FORMAT,
  M9_PACKAGE_FORMAT_VERSION,
  M9ModError,
  M9_MAX_PACKAGE_FILE_BYTES,
  encodeM9ModPackage,
  validateM9ModPackage,
  type M9ModErrorCode,
  type M9ModManifest,
  type M9ModPackageDraftInput,
  type M9ModValidationOptions,
  type M9ValidatedModPackage,
} from '../src/modding/m9Package';
import { createM9PortableHistoryV8 } from '../src/persistence/m9Archive';
import { openM9SaveStore } from '../src/persistence/m9Store';
import { createM9ContentRegistry } from '../src/simulation/core/m9Content';
import { advanceM9Month, type M9ArchiveBudgetContext } from '../src/simulation/core/m9Engine';
import { checkM9WorldInvariants, hashM9WorldState } from '../src/simulation/core/m9State';
import {
  M9_CONTENT_PACK_VERSION,
  M9_ENGINE_VERSION,
  M9_EVENT_FORMAT_VERSION,
  M9_HISTORICAL_START_MONTHS,
  M9_INDEXEDDB_DATABASE_NAME,
  M9_INDEXEDDB_MODS_STORE,
  M9_PORTABLE_HISTORY_FORMAT_VERSION,
  M9_SCHEMA_VERSION,
  type M9ArchiveEvent,
  type M9WorldState,
} from '../src/simulation/core/m9Types';
import { createM9ScenarioWorld, createM9World } from '../src/simulation/core/m9WorldCreation';
import { M6_INITIAL_TOTAL_POPULATION, M6_TOTAL_CURRENCY } from '../src/simulation/core/m6Types';
import { HASH_VERSION } from '../src/simulation/core/hash';
import { M9_MAX_RULE_FIRES_PER_MONTH } from '../src/simulation/rules/types';
import {
  m8EnvironmentInfo,
  buildM8ProtocolStamp,
  type M8EnvironmentInfo,
  type M8ProtocolStamp,
} from './m8-scenario-lib';
import {
  measureJsonUtf8Bytes,
  memorySnapshot,
  runtimeDetails,
  summarizeTickLatency,
  type M5RuntimeDetails,
  type M5TickLatencyStats,
} from './m5-harness';

// ---------------------------------------------------------------------------
// Constants and shared protocol / environment aliases
// ---------------------------------------------------------------------------

export const M9_D33_THRESHOLDS = Object.freeze({
  passRatio: 1.5,
  failRatio: 2,
});

export const M9_FIXTURE_PACKAGE_PATH = 'tests/fixtures/m9-custom-scenario.package.json';
export const M9_FIXTURE_MOD_ID = 'm9-fixture-cultivation';
export const M9_FIXTURE_SCENARIO_ID = 'm9-fixture-cultivation:scenario-jade-cultivation';
export const M9_STRESS_MOD_ID = 'm9-perf-stress';
export const M9_STRESS_SCENARIO_ID = 'm9-perf-stress:scenario-stress';
export const M9_STRESS_RULE_COUNT = 64;
export const M9_COMPAT_EXPECTED_PATH = 'tests/fixtures/compat-expected.json';
export const M9_BASELINE_DEFAULT_OUTPUT = 'artifacts/m9-scenarios/baseline/m9-performance-baseline.json';
export const M9_BASELINE_DEFAULT_M8_PATH = 'artifacts/m9-scenarios/baseline/m8-performance-baseline.json';
export const M9_DEFAULT_SEEDS = ['m9-baseline-1'] as const;
export const M9_DEFAULT_MONTHS = 12;
export const M9_DEFAULT_WARMUP_MONTHS = 0;
export const M9_MAX_BASELINE_MONTHS = 1800;

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE_REGISTRY = createM9ContentRegistry();
const BASE_VALIDATION_CONTEXT: M9ModValidationOptions = {
  resolvableDefinitions: BASE_REGISTRY.definitions(),
};

type M9ModDraftAsset = NonNullable<M9ModPackageDraftInput['assets']>[number];

export type M9EnvironmentInfo = M8EnvironmentInfo;
export type M9ProtocolStamp = M8ProtocolStamp;
export const m9EnvironmentInfo = m8EnvironmentInfo;
export const buildM9ProtocolStamp = buildM8ProtocolStamp;

// ---------------------------------------------------------------------------
// Scenario protocol names (M9_TEST_PLAN 固定种子场景协议 S-A..S-E)
// ---------------------------------------------------------------------------

export type M9ScenarioName =
  | 'standard-24m'
  | 'custom-scenario-24m'
  | 'rules-stress'
  | 'migrate-m8'
  | 'package-rejections';
export type M9EvidenceKind = 'deterministic-seed' | 'constructed-sample';

export const M9_SCENARIO_NAMES: readonly M9ScenarioName[] = Object.freeze([
  'standard-24m',
  'custom-scenario-24m',
  'rules-stress',
  'migrate-m8',
  'package-rejections',
]);

export const M9_PROTOCOL_SEEDS: Readonly<Record<M9ScenarioName, readonly string[]>> = Object.freeze({
  'standard-24m': Object.freeze(['m9-golden-standard-1']),
  'custom-scenario-24m': Object.freeze(['m9-custom-scenario-1']),
  'rules-stress': Object.freeze(['m9-rules-stress-1']),
  'migrate-m8': Object.freeze(['tests/fixtures/m8-portable-archive.json']),
  'package-rejections': Object.freeze(['tests/fixtures/m9-custom-scenario.package.json']),
});

export const M9_PROTOCOL_MONTHS: Readonly<Record<M9ScenarioName, number>> = Object.freeze({
  'standard-24m': 24,
  'custom-scenario-24m': 24,
  'rules-stress': 12,
  'migrate-m8': 12,
  'package-rejections': 0,
});

export const M9_SCENARIO_EVIDENCE_KIND: Readonly<Record<M9ScenarioName, M9EvidenceKind>> = Object.freeze({
  'standard-24m': 'deterministic-seed',
  'custom-scenario-24m': 'deterministic-seed',
  'rules-stress': 'constructed-sample',
  'migrate-m8': 'deterministic-seed',
  'package-rejections': 'constructed-sample',
});

// ---------------------------------------------------------------------------
// Shared scenario report types (consumed by m9-scenario-report.mts + tests)
// ---------------------------------------------------------------------------

export interface M9ScenarioCheck {
  readonly id: string;
  readonly ok: boolean;
  readonly detail: string;
}

export interface M9ScenarioReport {
  readonly schemaVersion: 'm9-scenario-report@1';
  readonly scenario: M9ScenarioName;
  readonly evidenceKind: M9EvidenceKind;
  readonly status: 'passed' | 'failed';
  readonly protocol: M9ProtocolStamp;
  readonly environment: M9EnvironmentInfo;
  readonly checks: readonly M9ScenarioCheck[];
  readonly invariantFailures: readonly string[];
  readonly result: Record<string, unknown>;
  readonly wallRuntimeMs: number;
}

// ---------------------------------------------------------------------------
// Small shared utilities
// ---------------------------------------------------------------------------

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function errorCode(error: unknown): M9ModErrorCode | null {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { readonly code?: unknown }).code;
    if (typeof code === 'string' && (M9_MOD_ERROR_CODES as readonly string[]).includes(code)) {
      return code as M9ModErrorCode;
    }
  }
  return null;
}

function normalizeSeeds(seeds: readonly string[]): string[] {
  if (!Array.isArray(seeds) || seeds.length === 0) throw new Error('Provide one or more seeds');
  const normalized = seeds.map((seed) => {
    if (typeof seed !== 'string') throw new Error('Every seed must be a string');
    const trimmed = seed.trim();
    if (trimmed.length < 1 || trimmed.length > 128) {
      throw new Error('Every seed must contain between 1 and 128 characters');
    }
    return trimmed;
  });
  if (new Set(normalized).size !== normalized.length) throw new Error('Duplicate seed supplied');
  return normalized;
}

function validateMonths(name: string, months: number): void {
  if (!Number.isSafeInteger(months) || months < 1 || months > M9_MAX_BASELINE_MONTHS) {
    throw new Error(`${name} must be an integer from 1 through ${M9_MAX_BASELINE_MONTHS}`);
  }
}

function validateWarmup(months: number): void {
  if (!Number.isSafeInteger(months) || months < 0 || months > 60) {
    throw new Error('warmupMonths must be an integer from 0 through 60');
  }
}

/** Builds the archived-budget context for the next M9 month (same shape as M9 tests). */
export function m9NextArchive(state: M9WorldState): M9ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  const contractFactsById: Record<string, {
    headRevision: number;
    terminalSettlement: null;
    deliveryReceipt: null;
  }> = {};
  for (const contract of state.contracts) {
    contractFactsById[contract.contractId] = {
      headRevision: state.revision,
      terminalSettlement: null,
      deliveryReceipt: null,
    };
  }
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById,
    budget: {
      monthIndex,
      targetMonthStatus: 'next',
      unclassifiedLegacyEvents: 0,
      emissions: [],
      activeContractIdsAtMonthEntry: state.contracts
        .map((contract) => contract.contractId)
        .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0)),
      ledgerEntryCount: 0,
      retainedLedgerSuffixCount: state.economy.ledger
        .filter((entry) => entry.monthIndex >= monthIndex - 1)
        .length,
    },
  };
}

function totalCurrency(state: M9WorldState): number {
  return state.economy.accounts
    .filter((account) => account.resourceId === 'shinobi-m3:resource-currency')
    .reduce((sum, account) => sum + account.balance, 0);
}

function totalPopulation(state: M9WorldState): number {
  return state.economy.settlements.reduce((sum, settlement) => sum + settlement.population, 0);
}

/** Strict schema/invariant validation plus the frozen D32 conservation checks. */
export function validateM9BaselineArchive(state: M9WorldState): string[] {
  const problems = checkM9WorldInvariants(state);
  const currency = totalCurrency(state);
  if (currency !== M6_TOTAL_CURRENCY) problems.push(`currency total ${currency} != ${M6_TOTAL_CURRENCY}`);
  const population = totalPopulation(state);
  if (population + state.civics.casualtiesTotal !== M6_INITIAL_TOTAL_POPULATION) {
    problems.push(
      `population ${population} + casualties ${state.civics.casualtiesTotal} != ${M6_INITIAL_TOTAL_POPULATION}`,
    );
  }
  return problems;
}

function validateFullHistory(state: M9WorldState, events: readonly M9ArchiveEvent[]): string[] {
  try {
    const marker = events.find((event) =>
      event.sequence === state.worldUpgradedSequence
      && event.type === 'world_upgraded'
      && (event as { readonly eventFormatVersion?: number }).eventFormatVersion === M9_EVENT_FORMAT_VERSION);
    if (marker === undefined) return ['M9 archive is missing its v9 world_upgraded marker'];
    const payload = (marker as unknown as { readonly payload?: Record<string, unknown> }).payload ?? {};
    const history = createM9PortableHistoryV8({
      formatVersion: M9_PORTABLE_HISTORY_FORMAT_VERSION,
      worldId: state.worldId,
      hashAlgorithm: HASH_VERSION,
      sourceWorldId: String(payload.sourceWorldId),
      sourceArchiveFloorSequence: Number(payload.sourceArchiveFloorSequence),
      sourceLegacyEventsUnavailable: Number(payload.sourceLegacyEventsUnavailable),
      sourceHistoryDigest: String(payload.sourceHistoryDigest),
      migrationId: String(payload.migrationId),
      worldUpgradedEventId: marker.id,
      worldUpgradedSequence: state.worldUpgradedSequence,
      archiveFloorSequence: state.archiveFloorSequence,
      headSequence: state.eventSequence,
      legacyEventsUnavailable: state.legacyEventsUnavailable,
      contractFactsStartSequence: state.contractFactsStartSequence,
      events: [...events],
    });
    return history.events.length === events.length ? [] : ['validated history length mismatch'];
  } catch (error) {
    return [`archive validation failed: ${errorMessage(error)}`];
  }
}

// ---------------------------------------------------------------------------
// Fixture package loading and registry construction
// ---------------------------------------------------------------------------

export interface M9LoadedFixturePackage {
  readonly bytes: Uint8Array;
  readonly packageByteLength: number;
  readonly modId: string;
  readonly scenarioId: string;
  readonly validated: M9ValidatedModPackage;
  readonly installed: readonly M9InstalledMod[];
  readonly resolved: ReturnType<typeof resolveM9Scenario>;
  readonly built: ReturnType<typeof buildM9ContentRegistry>;
}

export function loadM9FixturePackage(repositoryRoot: string = REPOSITORY_ROOT): M9LoadedFixturePackage {
  const bytes = new Uint8Array(readFileSync(path.resolve(repositoryRoot, M9_FIXTURE_PACKAGE_PATH)));
  const validated = validateM9ModPackage(bytes, BASE_VALIDATION_CONTEXT);
  const installed: readonly M9InstalledMod[] = [{
    manifest: validated.manifest,
    content: validated.package.content,
  }];
  const resolved = resolveM9Scenario(installed, M9_FIXTURE_SCENARIO_ID, BASE_REGISTRY);
  const built = buildM9ContentRegistry(BASE_REGISTRY, installed, resolved.closureIds);
  return {
    bytes,
    packageByteLength: bytes.byteLength,
    modId: M9_FIXTURE_MOD_ID,
    scenarioId: M9_FIXTURE_SCENARIO_ID,
    validated,
    installed,
    resolved,
    built,
  };
}

function validatedToInstalled(validated: M9ValidatedModPackage): M9InstalledMod {
  return { manifest: validated.manifest, content: validated.package.content };
}

// ---------------------------------------------------------------------------
// PNG + draft helpers shared by stress / sized / matrix builders
// ---------------------------------------------------------------------------

function makePngBytes(width: number, height: number, totalBytes: number): Uint8Array {
  const length = Math.max(totalBytes, 24);
  const bytes = new Uint8Array(length);
  bytes.set(M9_MOD_PNG_MAGIC, 0);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  view.setUint32(8, 13, false);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return bytes;
}

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

function textEntry(key: string, value: string): { locale: 'zh-CN'; key: string; value: string } {
  return { locale: 'zh-CN', key, value };
}

// ---------------------------------------------------------------------------
// Stress rules package (S-C): 64 valid max-shape rules, 32 firing rules/month
// ---------------------------------------------------------------------------

export interface M9StressPackage {
  readonly bytes: Uint8Array;
  readonly modId: string;
  readonly scenarioId: string;
  readonly ruleIds: readonly string[];
  readonly ruleCount: number;
  readonly firingRuleCount: number;
  readonly nonFiringRuleCount: number;
  readonly expectedMonthlyFires: number;
}

/**
 * Builds a deterministic `m9-perf-stress` total-conversion package with 64
 * valid rules at the maximum condition/choice/effect shape. Rules 01..32 fire
 * only for the controlled character (8 conditions including
 * `character.controlled`, 4 choices x 4 `when` x 4 effects, 2 meter costs each)
 * and rules 33..64 never fire (first condition `character.ageMonths >= 1000000`),
 * so a month produces exactly 32 `rule_fired` events (the monthly cap) and
 * applies the same 4 traits while draining the two meters deterministically.
 */
export function buildM9StressPackage(): M9StressPackage {
  const modId = M9_STRESS_MOD_ID;
  const scenarioId = M9_STRESS_SCENARIO_ID;
  const labelKey = `${modId}:label`;
  const traitIds = [1, 2, 3, 4].map((index) => `${modId}:trait-${index}`);
  const meterIds = [1, 2].map((index) => `${modId}:meter-${index}`);
  const ruleIds = Array.from({ length: M9_STRESS_RULE_COUNT }, (_, index) =>
    `${modId}:rule-${String(index + 1).padStart(2, '0')}`);
  const definitions: Array<Record<string, unknown>> = [];
  const text = [textEntry(labelKey, '压力规则包')];
  for (const traitId of traitIds) {
    definitions.push({
      id: traitId,
      kind: 'm9_trait',
      version: '1.0.0',
      data: { labelKey },
    });
  }
  for (const meterId of meterIds) {
    definitions.push({
      id: meterId,
      kind: 'm9_meter',
      version: '1.0.0',
      data: { labelKey, min: 0, max: 1_000, initial: 1_000 },
    });
  }
  const choices = ['a', 'b', 'c', 'd'].map((choiceId, index) => ({
    choiceId,
    weights: index === 0
      ? { needBP: 2_500, costBP: 7_500 }
      : index === 1
        ? { needBP: 5_000, costBP: 5_000 }
        : index === 2
          ? { needBP: 7_500, costBP: 2_500 }
          : { needBP: 10_000, costBP: 0 },
    cost: meterIds.map((meterId) => ({ meterId, amount: 1 })),
    when: Array.from({ length: 4 }, () => ({ kind: 'character.living' })),
    effects: [
      { kind: 'trait.add', traitId: traitIds[0] },
      { kind: 'trait.add', traitId: traitIds[1] },
      { kind: 'trait.add', traitId: traitIds[2] },
      { kind: 'trait.add', traitId: traitIds[3] },
    ],
  }));
  for (let index = 0; index < M9_STRESS_RULE_COUNT; index += 1) {
    const firing = index < 32;
    const conditions = firing
      ? [
        { kind: 'character.controlled' },
        ...Array.from({ length: 7 }, () => ({ kind: 'character.living' })),
      ]
      : [
        { kind: 'character.ageMonths', op: 'gte', value: 1_000_000 },
        ...Array.from({ length: 7 }, () => ({ kind: 'character.living' })),
      ];
    definitions.push({
      id: ruleIds[index]!,
      kind: 'm9_rule',
      version: '1.0.0',
      data: {
        labelKey,
        descriptionKey: labelKey,
        trigger: { kind: 'monthly' },
        appliesTo: 'living_characters',
        capabilities: ['read:frozen', 'write:traits', 'write:meters', 'emit:events'],
        conditions,
        choices,
        maxFiresPerWorld: 1_000,
      },
    });
  }
  definitions.push({
    id: scenarioId,
    kind: 'm9_scenario',
    version: '1.0.0',
    data: {
      labelKey,
      descriptionKey: labelKey,
      modIds: [modId],
      baseRules: 'exclude',
    },
  });
  const draft = {
    format: M9_PACKAGE_FORMAT,
    formatVersion: M9_PACKAGE_FORMAT_VERSION,
    manifest: {
      id: modId,
      version: '1.0.0',
      nameKey: labelKey,
      descriptionKey: labelKey,
      mode: 'total-conversion',
      compatibleEngineRange: '>=0.11.0 <0.12.0',
      dependencies: [],
      conflicts: [],
      contentPackIds: [modId],
      capabilities: ['rules', 'traits', 'meters', 'scenarios'],
      overrides: [],
    },
    content: { packs: [{ id: modId, version: '1.0.0', definitions }] },
    text,
  } as unknown as M9ModPackageDraftInput;
  const bytes = encodeM9ModPackage(draft);
  // Fail fast in the builder if the constructed draft stops being valid.
  validateM9ModPackage(bytes, BASE_VALIDATION_CONTEXT);
  return {
    bytes,
    modId,
    scenarioId,
    ruleIds,
    ruleCount: M9_STRESS_RULE_COUNT,
    firingRuleCount: 32,
    nonFiringRuleCount: 32,
    expectedMonthlyFires: 32,
  };
}

// ---------------------------------------------------------------------------
// Sized valid packages (1 KiB class and ~1 MiB) for package-validation timing
// ---------------------------------------------------------------------------

export interface M9SizedValidPackage {
  readonly bytes: Uint8Array;
  readonly byteLength: number;
  readonly modId: string;
  readonly targetBytes: number;
}

const SIZED_MOD_ID = 'm9-perf-sized';

function sizedBaseDefinitions(paddingRuleCount: number): Array<Record<string, unknown>> {
  const definitions: Array<Record<string, unknown>> = [{
    id: `${SIZED_MOD_ID}:trait-a`,
    kind: 'm9_trait',
    version: '1.0.0',
    data: { labelKey: `${SIZED_MOD_ID}:label` },
  }];
  if (paddingRuleCount === 0) return definitions;
  const meterIds = [1, 2].map((index) => `${SIZED_MOD_ID}:meter-${index}`);
  for (const meterId of meterIds) {
    definitions.push({
      id: meterId,
      kind: 'm9_meter',
      version: '1.0.0',
      data: { labelKey: `${SIZED_MOD_ID}:label`, min: 0, max: 10, initial: 5 },
    });
  }
  for (let index = 1; index <= paddingRuleCount; index += 1) {
    definitions.push({
      id: `${SIZED_MOD_ID}:rule-${String(index).padStart(2, '0')}`,
      kind: 'm9_rule',
      version: '1.0.0',
      data: {
        labelKey: `${SIZED_MOD_ID}:label`,
        descriptionKey: `${SIZED_MOD_ID}:label`,
        trigger: { kind: 'monthly' },
        appliesTo: 'living_characters',
        capabilities: ['read:frozen', 'write:traits', 'write:meters', 'emit:events'],
        conditions: Array.from({ length: 8 }, () => ({ kind: 'character.living' })),
        choices: ['a', 'b', 'c', 'd'].map((choiceId, index) => ({
          choiceId,
          weights: index === 0
            ? { needBP: 2_500, costBP: 7_500 }
            : index === 1
              ? { needBP: 5_000, costBP: 5_000 }
              : index === 2
                ? { needBP: 7_500, costBP: 2_500 }
                : { needBP: 10_000, costBP: 0 },
          cost: meterIds.map((meterId) => ({ meterId, amount: 1 })),
          when: Array.from({ length: 4 }, () => ({ kind: 'character.living' })),
          effects: [
            { kind: 'trait.add', traitId: `${SIZED_MOD_ID}:trait-a` },
            { kind: 'trait.add', traitId: `${SIZED_MOD_ID}:trait-a` },
            { kind: 'trait.add', traitId: `${SIZED_MOD_ID}:trait-a` },
            { kind: 'trait.add', traitId: `${SIZED_MOD_ID}:trait-a` },
          ],
        })),
        maxFiresPerWorld: 1_000,
      },
    });
  }
  return definitions;
}

function sizedDraft(
  fillerCodepoints: number,
  emoji: boolean,
  paddingRuleCount: number,
  assets: readonly M9ModDraftAsset[],
): M9ModPackageDraftInput {
  const text = [textEntry(`${SIZED_MOD_ID}:label`, '性能检查包')];
  let remaining = fillerCodepoints;
  let index = 0;
  while (remaining > 0 && index < 127) {
    const chunk = Math.min(512, remaining);
    text.push(textEntry(`${SIZED_MOD_ID}:filler-${index}`, (emoji ? '😀' : 'a').repeat(chunk)));
    remaining -= chunk;
    index += 1;
  }
  const definitions = sizedBaseDefinitions(paddingRuleCount);
  return {
    format: M9_PACKAGE_FORMAT,
    formatVersion: M9_PACKAGE_FORMAT_VERSION,
    manifest: {
      id: SIZED_MOD_ID,
      version: '1.0.0',
      nameKey: `${SIZED_MOD_ID}:label`,
      descriptionKey: `${SIZED_MOD_ID}:label`,
      mode: 'content',
      compatibleEngineRange: '>=0.11.0 <0.12.0',
      dependencies: [],
      conflicts: [],
      contentPackIds: [SIZED_MOD_ID],
      capabilities: paddingRuleCount === 0 ? ['traits'] : ['rules', 'traits', 'meters'],
      overrides: [],
    },
    content: { packs: [{ id: SIZED_MOD_ID, version: '1.0.0', definitions }] },
    assets: [...assets],
    text,
  } as unknown as M9ModPackageDraftInput;
}

/**
 * Builds a valid package whose encoded UTF-8 byte length is the largest value
 * at or below `targetBytes` (for the 1 KiB-class target) or close under the
 * package cap for the ~1 MiB target.
 */
export function buildM9SizedValidPackage(targetBytes: number): M9SizedValidPackage {
  if (!Number.isSafeInteger(targetBytes) || targetBytes < 512 || targetBytes > M9_MAX_PACKAGE_FILE_BYTES) {
    throw new Error(`targetBytes must be an integer from 512 through ${M9_MAX_PACKAGE_FILE_BYTES}`);
  }
  const smallTarget = targetBytes <= 4096;
  const paddingRuleCount = smallTarget ? 0 : 16;
  const assets: M9ModDraftAsset[] = smallTarget
    ? []
    : Array.from({ length: 8 }, (_, index) => ({
      path: `assets/p${index}.png`,
      bytesBase64: toBase64(makePngBytes(1, 1, 65_536)),
    }));
  const emoji = !smallTarget;
  const maxCodepoints = 127 * 512;
  let low = 0;
  let high = maxCodepoints;
  let best: Uint8Array | null = null;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    let encoded: Uint8Array | null;
    try {
      const pretty = encodeM9ModPackage(sizedDraft(mid, emoji, paddingRuleCount, assets));
      encoded = smallTarget
        ? new TextEncoder().encode(JSON.stringify(JSON.parse(new TextDecoder().decode(pretty))))
        : pretty;
    } catch (error) {
      if (error instanceof M9ModError && error.code === 'MOD_TOO_LARGE') encoded = null;
      else throw error;
    }
    if (encoded !== null && encoded.byteLength <= targetBytes) {
      best = encoded;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  if (best === null) {
    throw new Error(`could not build a valid sized package <= ${targetBytes} bytes (base draft exceeds target)`);
  }
  return { bytes: best, byteLength: best.byteLength, modId: SIZED_MOD_ID, targetBytes };
}

// ---------------------------------------------------------------------------
// Dependency resolution builder (8 packs, closure 8, depth 6)
// ---------------------------------------------------------------------------

export interface M9DependencyPackages {
  readonly modIds: readonly string[];
  readonly rootId: string;
  readonly packages: Readonly<Record<string, Uint8Array>>;
  readonly installed: readonly M9InstalledMod[];
}

/**
 * Builds 8 valid content-mode packages and returns them parsed into installed
 * mods. Graph: 08 -> {07, 02}; 07 -> 06 -> 05 -> 04 -> 03 -> 01; 02 -> 01.
 * Closure = 8, max root depth = 6 (08->07->06->05->04->03->01), deterministic
 * Kahn order = 01, 02, 03, 04, 05, 06, 07, 08.
 */
export function buildM9DependencyResolutionPackages(count = 8): M9DependencyPackages {
  if (!Number.isSafeInteger(count) || count !== 8) {
    throw new Error('M9 dependency resolution baseline fixture requires exactly 8 mods');
  }
  const modIds = Array.from({ length: count }, (_, index) => `m9-res-${String(index + 1).padStart(2, '0')}`);
  const dependencyIds = (index: number): string[] => {
    if (index === 0) return [];
    if (index === 1) return [modIds[0]!];
    if (index === 2) return [modIds[0]!];
    if (index === 7) return [modIds[6]!, modIds[1]!];
    return [modIds[index - 1]!];
  };
  const packages: Record<string, Uint8Array> = {};
  const installed: M9InstalledMod[] = [];
  for (let index = count - 1; index >= 0; index -= 1) {
    const modId = modIds[index]!;
    const labelKey = `${modId}:label`;
    const draft = {
      format: M9_PACKAGE_FORMAT,
      formatVersion: M9_PACKAGE_FORMAT_VERSION,
      manifest: {
        id: modId,
        version: '1.0.0',
        nameKey: labelKey,
        descriptionKey: labelKey,
        mode: 'content',
        compatibleEngineRange: '>=0.11.0 <0.12.0',
        dependencies: dependencyIds(index).map((id) => ({ id, versionRange: '>=1.0.0 <2.0.0' })),
        conflicts: [],
        contentPackIds: [modId],
        capabilities: ['traits'],
        overrides: [],
      },
      content: {
        packs: [{
          id: modId,
          version: '1.0.0',
          definitions: [{
            id: `${modId}:trait-base`,
            kind: 'm9_trait',
            version: '1.0.0',
            data: { labelKey },
          }],
        }],
      },
      text: [
        textEntry(labelKey, '解析包'),
        textEntry(`${modId}:name`, '解析包'),
        textEntry(`${modId}:desc`, '依赖解析基准包'),
      ],
    } as unknown as M9ModPackageDraftInput;
    const bytes = encodeM9ModPackage(draft);
    const validated = validateM9ModPackage(bytes, BASE_VALIDATION_CONTEXT);
    packages[modId] = bytes;
    installed.push(validatedToInstalled(validated));
  }
  installed.sort((left, right) => (left.manifest.id < right.manifest.id ? -1 : left.manifest.id > right.manifest.id ? 1 : 0));
  return {
    modIds,
    rootId: modIds[count - 1]!,
    packages,
    installed,
  };
}

// ---------------------------------------------------------------------------
// Invalid package matrix (M9-AC-06/07/08, M9-T-14/15/16/17/18, M9-T-35)
// ---------------------------------------------------------------------------

export interface M9PackageMatrixFixture {
  readonly fixturePath: string;
  readonly manifestId: string;
  readonly version: string;
  readonly mode: string;
  readonly packageHash: string;
  readonly contentHash: string;
  readonly byteLength: number;
  readonly sanitizedCount: number;
  readonly packIds: readonly string[];
  readonly definitionIds: readonly string[];
  readonly matchesCompatExpected: boolean;
  readonly compatProblems: readonly string[];
}

export interface M9PackageMatrixCaseResult {
  readonly code: M9ModErrorCode;
  readonly name: string;
  readonly expectedCode: M9ModErrorCode;
  readonly actualCode: M9ModErrorCode | null;
  readonly passed: boolean;
  readonly detail: string;
}

export interface M9PackageMatrixOutcome {
  readonly schemaVersion: 'm9-package-check@1';
  readonly fixture: M9PackageMatrixFixture;
  readonly cases: readonly M9PackageMatrixCaseResult[];
  readonly caseCount: number;
  readonly passedCount: number;
  readonly failedCount: number;
  readonly coveredCodes: readonly M9ModErrorCode[];
  readonly missingCodes: readonly M9ModErrorCode[];
  readonly unexpected: readonly string[];
  readonly allPassed: boolean;
  readonly wallRuntimeMs: number;
}

type LooseDoc = Record<string, unknown>;
interface MatrixManifest extends LooseDoc {
  id: unknown;
  version: unknown;
  mode: unknown;
  nameKey: unknown;
  descriptionKey: unknown;
  compatibleEngineRange: unknown;
  dependencies: unknown;
  conflicts: unknown;
  contentPackIds: unknown;
  capabilities: unknown;
  overrides: unknown;
  files: Array<{ path: string; sha256: string; [key: string]: unknown }>;
}
interface MatrixDefinition extends LooseDoc {
  id: unknown;
  kind: unknown;
  version: unknown;
  data: LooseDoc;
}
interface MatrixPack extends LooseDoc {
  id: unknown;
  version: unknown;
  definitions: MatrixDefinition[];
}
interface MatrixAsset extends LooseDoc {
  path: unknown;
  sha256?: unknown;
  bytesBase64: unknown;
}
interface MatrixTextEntry extends LooseDoc {
  locale: unknown;
  key: string;
  value: unknown;
}
interface MatrixDoc extends LooseDoc {
  format?: unknown;
  formatVersion?: unknown;
  manifest: MatrixManifest;
  content: { packs: MatrixPack[]; [key: string]: unknown };
  assets: MatrixAsset[];
  text: MatrixTextEntry[];
}

const MATRIX_MOD_ID = 'm9-pkgcheck';
const MATRIX_TRAIT_A = `${MATRIX_MOD_ID}:trait-a`;
const MATRIX_TRAIT_B = `${MATRIX_MOD_ID}:trait-b`;
const MATRIX_METER = `${MATRIX_MOD_ID}:meter-a`;
const MATRIX_RULE = `${MATRIX_MOD_ID}:rule-breakthrough`;
const MATRIX_SCENARIO = `${MATRIX_MOD_ID}:scenario-demo`;
const MATRIX_OTHER_MOD = 'm9-othermod';
const MATRIX_OTHER_TRAIT = `${MATRIX_OTHER_MOD}:trait-x`;

function matrixRuleData(): Record<string, unknown> {
  return {
    labelKey: `${MATRIX_MOD_ID}:rule.breakthrough.label`,
    descriptionKey: `${MATRIX_MOD_ID}:rule.breakthrough.description`,
    trigger: { kind: 'monthly' },
    appliesTo: 'living_characters',
    capabilities: ['read:frozen', 'write:traits', 'write:meters', 'emit:events'],
    conditions: [
      { kind: 'character.hasBloodline', bloodlineId: 'shinobi-m5:bloodline-1' },
      { kind: 'character.hasAwakened', negate: true },
      { kind: 'character.meter', meterId: MATRIX_METER, op: 'gte', value: 2 },
    ],
    needMeterId: MATRIX_METER,
    choices: [
      {
        choiceId: 'awaken',
        weights: { needBP: 7_000, costBP: 3_000 },
        cost: [{ meterId: MATRIX_METER, amount: 2 }],
        effects: [
          { kind: 'trait.add', traitId: MATRIX_TRAIT_A },
          { kind: 'meter.add', meterId: MATRIX_METER, delta: -1 },
        ],
      },
      { choiceId: 'defer', weights: { needBP: 4_000, costBP: 6_000 }, cost: [], effects: [] },
    ],
    maxFiresPerWorld: 6,
  };
}

function matrixBaseDraft(): M9ModPackageDraftInput {
  const text = [
    textEntry(`${MATRIX_MOD_ID}:name.label`, '检查包'),
    textEntry(`${MATRIX_MOD_ID}:description.label`, '包校验矩阵基准包'),
    textEntry(`${MATRIX_MOD_ID}:trait.a.label`, '特质甲'),
    textEntry(`${MATRIX_MOD_ID}:trait.b.label`, '特质乙'),
    textEntry(`${MATRIX_MOD_ID}:meter.label`, '灵气'),
    textEntry(`${MATRIX_MOD_ID}:rule.breakthrough.label`, '突破'),
    textEntry(`${MATRIX_MOD_ID}:rule.breakthrough.description`, '突破规则描述'),
    textEntry(`${MATRIX_MOD_ID}:scenario.label`, '演示场景'),
    textEntry(`${MATRIX_MOD_ID}:scenario.description`, '演示场景描述'),
  ];
  return {
    format: M9_PACKAGE_FORMAT,
    formatVersion: M9_PACKAGE_FORMAT_VERSION,
    manifest: {
      id: MATRIX_MOD_ID,
      version: '1.0.0',
      nameKey: `${MATRIX_MOD_ID}:name.label`,
      descriptionKey: `${MATRIX_MOD_ID}:description.label`,
      mode: 'total-conversion',
      compatibleEngineRange: '>=0.11.0 <0.12.0',
      dependencies: [],
      conflicts: [],
      contentPackIds: [MATRIX_MOD_ID],
      capabilities: ['rules', 'traits', 'meters', 'scenarios'],
      overrides: [],
    },
    content: {
      packs: [{
        id: MATRIX_MOD_ID,
        version: '1.0.0',
        definitions: [
          { id: MATRIX_TRAIT_A, kind: 'm9_trait', version: '1.0.0', data: { labelKey: `${MATRIX_MOD_ID}:trait.a.label` } },
          { id: MATRIX_TRAIT_B, kind: 'm9_trait', version: '1.0.0', data: { labelKey: `${MATRIX_MOD_ID}:trait.b.label` } },
          {
            id: MATRIX_METER,
            kind: 'm9_meter',
            version: '1.0.0',
            data: { labelKey: `${MATRIX_MOD_ID}:meter.label`, min: 0, max: 10, initial: 3 },
          },
          { id: MATRIX_RULE, kind: 'm9_rule', version: '1.0.0', data: matrixRuleData() },
          {
            id: MATRIX_SCENARIO,
            kind: 'm9_scenario',
            version: '1.0.0',
            data: {
              labelKey: `${MATRIX_MOD_ID}:scenario.label`,
              descriptionKey: `${MATRIX_MOD_ID}:scenario.description`,
              iconPath: 'assets/jade.png',
              modIds: [MATRIX_MOD_ID],
              baseRules: 'exclude',
            },
          },
        ],
      }],
    },
    assets: [{ path: 'assets/jade.png', bytesBase64: toBase64(makePngBytes(1, 1, 40)) }],
    text,
  } as unknown as M9ModPackageDraftInput;
}

function encodeMatrixDraft(edit?: (draft: LooseDoc) => void): Uint8Array {
  const draft = structuredClone(matrixBaseDraft()) as unknown as LooseDoc;
  if (edit) edit(draft);
  return encodeM9ModPackage(draft as unknown as M9ModPackageDraftInput);
}

function matrixDoc(edit?: (doc: MatrixDoc) => void): MatrixDoc {
  const doc = JSON.parse(new TextDecoder().decode(encodeMatrixDraft())) as MatrixDoc;
  if (edit) edit(doc);
  return doc;
}

function rawBytes(doc: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(doc));
}

function mutateMatrixDoc(edit: (doc: MatrixDoc) => void): Uint8Array {
  return rawBytes(matrixDoc(edit));
}

function mutateMatrixDraft(edit: (draft: LooseDoc) => void): Uint8Array {
  return encodeMatrixDraft(edit);
}

function matrixDefinitions(doc: MatrixDoc): MatrixDefinition[] {
  return doc.content.packs[0]!.definitions;
}

function matrixRule(doc: MatrixDoc): MatrixDefinition {
  return matrixDefinitions(doc).find((definition) => definition.kind === 'm9_rule')!;
}

function matrixScenario(doc: MatrixDoc): MatrixDefinition {
  return matrixDefinitions(doc).find((definition) => definition.kind === 'm9_scenario')!;
}

function overrideMatrixContext(): M9ModValidationOptions {
  return {
    ...BASE_VALIDATION_CONTEXT,
    resolvableDefinitions: [
      ...(BASE_VALIDATION_CONTEXT.resolvableDefinitions ?? []),
      { id: MATRIX_OTHER_TRAIT, kind: 'm9_trait', data: { labelKey: 'x' } },
    ],
  };
}

interface MatrixCaseDefinition {
  readonly code: M9ModErrorCode;
  readonly name: string;
  readonly run: () => unknown | Promise<unknown>;
}

function resolutionMod(
  id: string,
  options: {
    readonly dependencies?: readonly { id: string; versionRange: string }[];
    readonly version?: string;
    readonly conflicts?: readonly string[];
  } = {},
): M9InstalledMod {
  const version = options.version ?? '1.0.0';
  const manifest: M9ModManifest = {
    id,
    version,
    nameKey: `${id}:label`,
    descriptionKey: `${id}:label`,
    mode: 'content',
    compatibleEngineRange: '>=0.11.0 <0.12.0',
    dependencies: [...(options.dependencies ?? [])],
    conflicts: [...(options.conflicts ?? [])],
    contentPackIds: [id],
    capabilities: ['traits'],
    overrides: [],
    files: [
      { path: 'content/pack-1.json', sha256: 'a'.repeat(64) },
      { path: 'text/zh-CN.json', sha256: 'b'.repeat(64) },
    ],
  };
  return {
    manifest,
    content: {
      packs: [{
        id,
        version,
        definitions: [{
          id: `${id}:trait-base`,
          kind: 'm9_trait',
          version,
          data: { labelKey: `${id}:label` },
        }],
      }],
    },
  };
}

function buildDepthSevenInstalled(): M9InstalledMod[] {
  return Array.from({ length: 8 }, (_, index) => {
    const id = `m9-depth-${String(index).padStart(2, '0')}`;
    const next = Array.from({ length: 8 }, (_, nextIndex) => `m9-depth-${String(nextIndex).padStart(2, '0')}`)[index + 1];
    return resolutionMod(id, {
      dependencies: next === undefined ? [] : [{ id: next, versionRange: '>=1.0.0 <2.0.0' }],
    });
  });
}

function buildClosureNineInstalled(): M9InstalledMod[] {
  const root = 'm9-closure-09';
  const deps = Array.from({ length: 8 }, (_, index) => `m9-closure-${String(index + 1).padStart(2, '0')}`);
  return [
    resolutionMod(root, {
      dependencies: deps.map((id) => ({ id, versionRange: '>=1.0.0 <2.0.0' })),
    }),
    ...deps.map((id) => resolutionMod(id)),
  ];
}

function buildResolutionCases(): readonly MatrixCaseDefinition[] {
  return [
    {
      code: 'MOD_DEPENDENCY_MISSING',
      name: 'resolution: dependency id not installed',
      run: () => resolveM9ModSet([resolutionMod('m9-a', {
        dependencies: [{ id: 'm9-missing', versionRange: '>=1.0.0 <2.0.0' }],
      })], ['m9-a']),
    },
    {
      code: 'MOD_DEPENDENCY_VERSION',
      name: 'resolution: dependency version outside range',
      run: () => resolveM9ModSet([
        resolutionMod('m9-ver-a', {
          dependencies: [{ id: 'm9-ver-b', versionRange: '>=2.0.0 <3.0.0' }],
        }),
        resolutionMod('m9-ver-b', { version: '1.0.0' }),
      ], ['m9-ver-a']),
    },
    {
      code: 'MOD_DEPENDENCY_CYCLE',
      name: 'resolution: two-mod dependency cycle',
      run: () => resolveM9ModSet([
        resolutionMod('m9-cyc-a', {
          dependencies: [{ id: 'm9-cyc-b', versionRange: '>=1.0.0 <2.0.0' }],
        }),
        resolutionMod('m9-cyc-b', {
          dependencies: [{ id: 'm9-cyc-a', versionRange: '>=1.0.0 <2.0.0' }],
        }),
      ], ['m9-cyc-a']),
    },
    {
      code: 'MOD_DEPENDENCY_DEPTH',
      name: 'resolution: dependency depth 7 (chain of 8)',
      run: () => resolveM9ModSet(buildDepthSevenInstalled(), ['m9-depth-00']),
    },
    {
      code: 'MOD_DEPENDENCY_CLOSURE',
      name: 'resolution: closure of 9 mods',
      run: () => resolveM9ModSet(buildClosureNineInstalled(), ['m9-closure-09']),
    },
    {
      code: 'MOD_CONFLICT',
      name: 'resolution: symmetric conflict inside closure',
      run: () => resolveM9ModSet([
        resolutionMod('m9-conf-a', {
          dependencies: [{ id: 'm9-conf-b', versionRange: '>=1.0.0 <2.0.0' }],
          conflicts: ['m9-conf-b'],
        }),
        resolutionMod('m9-conf-b'),
      ], ['m9-conf-a']),
    },
  ];
}

async function buildPackageValidationCases(): Promise<readonly MatrixCaseDefinition[]> {
  const raw = (text: string): Uint8Array => new TextEncoder().encode(text);
  const depthDoc = (containers: number): string =>
    `{"x":${'['.repeat(containers - 1)}${']'.repeat(containers - 1)}}`;
  const oversized = new Uint8Array(M9_MAX_PACKAGE_FILE_BYTES + 1);
  oversized.fill(0x20);
  oversized.set(new TextEncoder().encode('{}'), 0);
  const assetLimitBytes = encodeMatrixDraft((draft) => {
    const doc = draft as unknown as MatrixDoc;
    doc.assets = [
      ...Array.from({ length: 7 }, (_, index) => ({
        path: `assets/p${index}.png`,
        bytesBase64: toBase64(makePngBytes(1, 1, 65_536)),
      })),
      { path: 'assets/p7.png', bytesBase64: toBase64(makePngBytes(1, 1, 65_513)) },
      { path: 'assets/p8.png', bytesBase64: toBase64(makePngBytes(1, 1, 24)) },
    ];
    delete matrixScenario(doc).data.iconPath;
  });
  const validateWith = (bytes: Uint8Array, context: M9ModValidationOptions = BASE_VALIDATION_CONTEXT) =>
    () => validateM9ModPackage(bytes, context);
  return [
    { code: 'MOD_TOO_LARGE', name: 'package bytes = 1,048,577', run: validateWith(oversized) },
    { code: 'MOD_INVALID_JSON', name: 'malformed JSON', run: validateWith(raw('{')) },
    { code: 'MOD_UNSUPPORTED_FORMAT', name: 'format other-mod', run: validateWith(mutateMatrixDoc((doc) => { doc.format = 'other-mod'; })) },
    { code: 'MOD_TOO_COMPLEX', name: 'JSON nesting depth 33', run: validateWith(raw(depthDoc(33))) },
    { code: 'MOD_MANIFEST_INVALID', name: 'manifest missing mode', run: validateWith(mutateMatrixDoc((doc) => { delete doc.manifest.mode; })) },
    { code: 'MOD_ID_INVALID', name: 'manifest id Bad_Id', run: validateWith(mutateMatrixDoc((doc) => { doc.manifest.id = 'Bad_Id'; })) },
    { code: 'MOD_VERSION_INVALID', name: 'manifest version 1.0', run: validateWith(mutateMatrixDoc((doc) => { doc.manifest.version = '1.0'; })) },
    { code: 'MOD_RANGE_INVALID', name: 'engine range missing upper bound', run: validateWith(mutateMatrixDoc((doc) => { doc.manifest.compatibleEngineRange = '>=0.11.0'; })) },
    {
      code: 'MOD_INCOMPATIBLE_ENGINE',
      name: 'engine range excludes 0.11.0',
      run: validateWith(mutateMatrixDraft((draft) => {
        (draft.manifest as LooseDoc).compatibleEngineRange = '>=0.10.0 <0.11.0';
      })),
    },
    {
      code: 'MOD_LIMIT',
      name: '17 dependencies exceeds limit 16',
      run: validateWith(mutateMatrixDoc((doc) => {
        doc.manifest.dependencies = Array.from({ length: 17 }, (_, index) => ({
          id: `dep-${index}`, versionRange: '>=1.0.0 <2.0.0',
        }));
      })),
    },
    {
      code: 'MOD_PACK_ID_MISMATCH',
      name: 'contentPackIds not equal manifest id',
      run: validateWith(mutateMatrixDoc((doc) => { doc.manifest.contentPackIds = [MATRIX_OTHER_MOD]; })),
    },
    {
      code: 'MOD_DEFINITION_CONFLICT',
      name: 'duplicate definition id inside pack',
      run: validateWith(mutateMatrixDoc((doc) => {
        matrixDefinitions(doc)[1]!.id = matrixDefinitions(doc)[0]!.id;
      })),
    },
    {
      code: 'MOD_DEFINITION_KIND_UNKNOWN',
      name: 'definition kind m9_unknown',
      run: validateWith(mutateMatrixDoc((doc) => { matrixDefinitions(doc)[0]!.kind = 'm9_unknown'; })),
    },
    {
      code: 'MOD_RULE_INVALID',
      name: 'maxFiresPerWorld 0',
      run: validateWith(mutateMatrixDoc((doc) => { matrixRule(doc).data.maxFiresPerWorld = 0; })),
    },
    {
      code: 'MOD_PREDICATE_INVALID',
      name: 'unknown predicate kind',
      run: validateWith(mutateMatrixDoc((doc) => {
        matrixRule(doc).data.conditions = [{ kind: 'character.unknown' }];
      })),
    },
    {
      code: 'MOD_PREDICATE_REFERENCE',
      name: 'hasTrait references missing own trait',
      run: validateWith(mutateMatrixDoc((doc) => {
        matrixRule(doc).data.conditions = [{ kind: 'character.hasTrait', traitId: `${MATRIX_MOD_ID}:trait-missing` }];
      })),
    },
    {
      code: 'MOD_EFFECT_INVALID',
      name: 'unknown effect kind frozen.write',
      run: validateWith(mutateMatrixDoc((doc) => {
        const rule = matrixRule(doc);
        ((rule.data.choices as LooseDoc[])[0]!.effects as unknown[])[0] = { kind: 'frozen.write', traitId: MATRIX_TRAIT_A };
      })),
    },
    {
      code: 'MOD_EFFECT_REFERENCE',
      name: 'trait.add references missing own trait',
      run: validateWith(mutateMatrixDoc((doc) => {
        const rule = matrixRule(doc);
        ((rule.data.choices as LooseDoc[])[0]!.effects as unknown[])[0] = {
          kind: 'trait.add', traitId: `${MATRIX_MOD_ID}:trait-missing`,
        };
      })),
    },
    {
      code: 'MOD_CAPABILITY_UNKNOWN',
      name: 'rule capability write:all',
      run: validateWith(mutateMatrixDoc((doc) => {
        matrixRule(doc).data.capabilities = [
          'read:frozen', 'write:traits', 'write:meters', 'emit:events', 'write:all',
        ];
      })),
    },
    {
      code: 'MOD_CAPABILITY_MISSING',
      name: 'rule missing read:frozen',
      run: validateWith(mutateMatrixDoc((doc) => {
        matrixRule(doc).data.capabilities = ['write:traits', 'write:meters', 'emit:events'];
      })),
    },
    {
      code: 'MOD_FILES_MISMATCH',
      name: 'manifest files omits text/zh-CN.json',
      run: validateWith(mutateMatrixDoc((doc) => {
        doc.manifest.files = doc.manifest.files.filter((file) => file.path !== 'text/zh-CN.json');
      })),
    },
    {
      code: 'MOD_HASH_MISMATCH',
      name: 'tampered content file sha256',
      run: validateWith(mutateMatrixDoc((doc) => {
        doc.manifest.files.find((file) => file.path === 'content/pack-1.json')!.sha256 = 'b'.repeat(64);
      })),
    },
    {
      code: 'MOD_ASSET_TYPE',
      name: 'non-PNG asset path assets/jade.svg',
      run: validateWith(mutateMatrixDoc((doc) => { doc.assets[0]!.path = 'assets/jade.svg'; })),
    },
    {
      code: 'MOD_ASSET_INVALID',
      name: 'invalid asset path assets/Bad.png',
      run: validateWith(mutateMatrixDoc((doc) => { doc.assets[0]!.path = 'assets/Bad.png'; })),
    },
    {
      code: 'MOD_ASSET_TOO_LARGE',
      name: 'single PNG 65,537 bytes',
      run: validateWith(encodeMatrixDraft((draft) => {
        const doc = draft as unknown as MatrixDoc;
        doc.assets = [{ path: 'assets/jade.png', bytesBase64: toBase64(makePngBytes(1, 1, 65_537)) }];
      })),
    },
    {
      code: 'MOD_ASSET_LIMIT',
      name: 'total asset bytes 524,289',
      run: validateWith(assetLimitBytes),
    },
    {
      code: 'MOD_ASSET_DIMENSION',
      name: 'PNG dimension 513x1',
      run: validateWith(encodeMatrixDraft((draft) => {
        const doc = draft as unknown as MatrixDoc;
        doc.assets = [{ path: 'assets/jade.png', bytesBase64: toBase64(makePngBytes(513, 1, 32)) }];
      })),
    },
    {
      code: 'MOD_ASSET_MISSING',
      name: 'scenario iconPath missing from assets',
      run: validateWith(encodeMatrixDraft((draft) => {
        const doc = draft as unknown as MatrixDoc;
        delete (doc as LooseDoc).assets;
      })),
    },
    {
      code: 'MOD_TEXT_INVALID',
      name: 'empty text value after sanitization',
      run: validateWith(mutateMatrixDoc((doc) => { doc.text[0]!.value = ''; })),
    },
    {
      code: 'MOD_TEXT_TOO_LONG',
      name: 'text value 513 codepoints',
      run: validateWith(mutateMatrixDoc((doc) => { doc.text[0]!.value = 'a'.repeat(513); })),
    },
    {
      code: 'MOD_TEXT_KEY_MISSING',
      name: 'rule labelKey does not resolve',
      run: validateWith(mutateMatrixDoc((doc) => {
        doc.text = doc.text.filter((entry) => entry.key !== `${MATRIX_MOD_ID}:rule.breakthrough.label`);
      })),
    },
    {
      code: 'MOD_SCENARIO_INVALID',
      name: 'total-conversion scenario with baseRules include',
      run: validateWith(encodeMatrixDraft((draft) => {
        const doc = draft as unknown as MatrixDoc;
        matrixScenario(doc).data.baseRules = 'include';
      })),
    },
    {
      code: 'MOD_UNRESOLVED_REFERENCE',
      name: 'cross-mod trait reference outside closure',
      run: validateWith(mutateMatrixDoc((doc) => {
        matrixRule(doc).data.conditions = [{ kind: 'character.hasTrait', traitId: MATRIX_OTHER_TRAIT }];
      })),
    },
    {
      code: 'MOD_OVERRIDE_FORBIDDEN',
      name: 'override of frozen namespace shinobi-m8',
      run: validateWith(encodeMatrixDraft((draft) => {
        (draft.manifest as LooseDoc).overrides = [{ target: 'shinobi-m8:trait-x', with: MATRIX_TRAIT_A }];
      }), overrideMatrixContext()),
    },
    {
      code: 'MOD_OVERRIDE_CONFLICT',
      name: 'two overrides of the same target',
      run: validateWith(encodeMatrixDraft((draft) => {
        (draft.manifest as LooseDoc).overrides = [
          { target: MATRIX_OTHER_TRAIT, with: MATRIX_TRAIT_A },
          { target: MATRIX_OTHER_TRAIT, with: MATRIX_TRAIT_B },
        ];
      }), overrideMatrixContext()),
    },
    {
      code: 'MOD_OVERRIDE_TARGET_MISSING',
      name: 'override target missing from closure',
      run: validateWith(encodeMatrixDraft((draft) => {
        (draft.manifest as LooseDoc).overrides = [
          { target: `${MATRIX_OTHER_MOD}:missing-x`, with: MATRIX_TRAIT_A },
        ];
      }), overrideMatrixContext()),
    },
    ...buildResolutionCases(),
  ];
}

async function buildStoreCases(repositoryRoot: string): Promise<readonly MatrixCaseDefinition[]> {
  const fixture = loadM9FixturePackage(repositoryRoot);
  const openStore = (factory: IDBFactory) => openM9SaveStore({
    indexedDB: factory,
    now: () => 1_700_000_000_000,
  });
  return [
    {
      code: 'MOD_ALREADY_INSTALLED',
      name: 'store: install same mod id with a different package hash',
      run: async () => {
        const factory = new IDBFactory();
        const store = openStore(factory);
        try {
          await store.installModRecord(encodeMatrixDraft());
          const changed = encodeMatrixDraft((draft) => {
            const doc = draft as unknown as MatrixDoc;
            doc.manifest.version = '1.0.1';
            doc.content.packs[0]!.version = '1.0.1';
          });
          await store.installModRecord(changed);
        } finally {
          store.close();
        }
      },
    },
    {
      code: 'MOD_NOT_FOUND',
      name: 'store: delete an uninstalled mod id',
      run: async () => {
        const factory = new IDBFactory();
        const store = openStore(factory);
        try {
          await store.deleteModRecord('m9-missing-mod');
        } finally {
          store.close();
        }
      },
    },
    {
      code: 'MOD_IN_USE',
      name: 'store: delete a mod pinned by a stored scenario world',
      run: async () => {
        const factory = new IDBFactory();
        const store = openStore(factory);
        try {
          await store.installModRecord(fixture.bytes);
          const state = createM9ScenarioWorld({
            seed: 'm9-pin-check-1',
            scenario: fixture.resolved,
            closureRegistry: fixture.built.registry,
          });
          await store.save(state, state.events, {
            worldId: state.worldId,
            branchId: 'main',
            expectedPreviousRevision: null,
          });
          await store.deleteModRecord(fixture.modId);
        } finally {
          store.close();
        }
      },
    },
  ];
}

function readCompatExpected(repositoryRoot: string): LooseDoc {
  const pathFile = path.resolve(repositoryRoot, M9_COMPAT_EXPECTED_PATH);
  if (!existsSync(pathFile)) return {};
  return JSON.parse(readFileSync(pathFile, 'utf8')) as LooseDoc;
}

function inspectFixturePins(fixture: M9LoadedFixturePackage, repositoryRoot: string): M9PackageMatrixFixture {
  const compat = readCompatExpected(repositoryRoot);
  const fixtures = (compat.fixtures ?? {}) as LooseDoc;
  const expected = (fixtures['m9-custom-scenario.package.json'] ?? {}) as LooseDoc;
  const pkg = fixture.validated.package;
  const packIds = pkg.content.packs.map((pack) => pack.id).sort();
  const definitionIds = pkg.content.packs
    .flatMap((pack) => pack.definitions.map((definition) => definition.id))
    .sort();
  const problems: string[] = [];
  const expectEqual = (field: string, actual: unknown, wanted: unknown): void => {
    if (!isDeepStrictEqual(actual, wanted)) {
      problems.push(`${field}: actual=${JSON.stringify(actual)} expected=${JSON.stringify(wanted)}`);
    }
  };
  expectEqual('modId', fixture.modId, expected.modId);
  expectEqual('version', fixture.validated.manifest.version, expected.version);
  expectEqual('mode', fixture.validated.manifest.mode, expected.mode);
  expectEqual('packageHash', fixture.validated.packageHash, expected.packageHash);
  expectEqual('contentHash', fixture.built.manifestHash, expected.contentHash);
  expectEqual('packageByteLength', fixture.packageByteLength, expected.packageByteLength);
  expectEqual('packIds', packIds, expected.packIds);
  expectEqual('definitionIds', definitionIds, expected.definitionIds);
  expectEqual('assetCount', pkg.assets.length, expected.assetCount);
  expectEqual('textCount', pkg.text.length, expected.textCount);
  expectEqual('sanitizedCount', fixture.validated.sanitizedCount, expected.sanitizedCount);
  return {
    fixturePath: M9_FIXTURE_PACKAGE_PATH,
    manifestId: fixture.validated.manifest.id,
    version: fixture.validated.manifest.version,
    mode: fixture.validated.manifest.mode,
    packageHash: fixture.validated.packageHash,
    contentHash: fixture.built.manifestHash,
    byteLength: fixture.packageByteLength,
    sanitizedCount: fixture.validated.sanitizedCount,
    packIds,
    definitionIds,
    matchesCompatExpected: problems.length === 0,
    compatProblems: problems,
  };
}

export async function runM9PackageMatrix(
  options: { readonly repositoryRoot?: string } = {},
): Promise<M9PackageMatrixOutcome> {
  const repositoryRoot = options.repositoryRoot ?? REPOSITORY_ROOT;
  const started = performance.now();
  const fixture = loadM9FixturePackage(repositoryRoot);
  const fixtureResult = inspectFixturePins(fixture, repositoryRoot);
  const cases: MatrixCaseDefinition[] = [
    ...(await buildPackageValidationCases()),
    ...(await buildStoreCases(repositoryRoot)),
  ];
  const results: M9PackageMatrixCaseResult[] = [];
  for (const item of cases) {
    let actualCode: M9ModErrorCode | null = null;
    let detail: string;
    try {
      await item.run();
      detail = 'no error thrown';
    } catch (error) {
      actualCode = errorCode(error);
      detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    }
    results.push({
      code: item.code,
      name: item.name,
      expectedCode: item.code,
      actualCode,
      passed: actualCode === item.code,
      detail,
    });
  }
  const unexpected = results
    .filter((item) => !item.passed)
    .map((item) => `${item.code} (${item.name}): expected ${item.expectedCode}, got ${actualCodeOf(item)} — ${item.detail}`);
  const coveredSet = new Set<M9ModErrorCode>(results.filter((item) => item.passed).map((item) => item.code));
  const coveredCodes = M9_MOD_ERROR_CODES.filter((code) => coveredSet.has(code));
  const missingCodes = M9_MOD_ERROR_CODES.filter((code) => !coveredSet.has(code));
  const passedCount = results.filter((item) => item.passed).length;
  return {
    schemaVersion: 'm9-package-check@1',
    fixture: fixtureResult,
    cases: results,
    caseCount: results.length,
    passedCount,
    failedCount: results.length - passedCount,
    coveredCodes,
    missingCodes,
    unexpected,
    allPassed: unexpected.length === 0 && missingCodes.length === 0 && fixtureResult.matchesCompatExpected,
    wallRuntimeMs: Math.round((performance.now() - started) * 100) / 100,
  };
}

function actualCodeOf(item: M9PackageMatrixCaseResult): string {
  return item.actualCode ?? 'null';
}

// ---------------------------------------------------------------------------
// D33 comparison
// ---------------------------------------------------------------------------

export interface M9BaselineComparison {
  readonly m8P50Ms: number;
  readonly m9P50Ms: number;
  readonly ratio: number;
  readonly thresholdPassRatio: number;
  readonly thresholdFailRatio: number;
  readonly verdict: 'passed' | 'disclosed_deviation' | 'failed';
}

export function classifyM9BaselineRatio(m8P50Ms: number, m9P50Ms: number): M9BaselineComparison {
  if (typeof m8P50Ms !== 'number' || !Number.isFinite(m8P50Ms) || m8P50Ms <= 0) {
    throw new Error('M8 baseline p50 must be a positive finite number of milliseconds');
  }
  if (typeof m9P50Ms !== 'number' || !Number.isFinite(m9P50Ms) || m9P50Ms <= 0) {
    throw new Error('M9 baseline p50 must be a positive finite number of milliseconds');
  }
  const ratio = m9P50Ms / m8P50Ms;
  return {
    m8P50Ms,
    m9P50Ms,
    ratio,
    thresholdPassRatio: M9_D33_THRESHOLDS.passRatio,
    thresholdFailRatio: M9_D33_THRESHOLDS.failRatio,
    verdict: ratio <= M9_D33_THRESHOLDS.passRatio ? 'passed'
      : ratio > M9_D33_THRESHOLDS.failRatio ? 'failed'
        : 'disclosed_deviation',
  };
}

// ---------------------------------------------------------------------------
// Baseline measurement types and feature timings
// ---------------------------------------------------------------------------

export interface M9FeatureSuiteOptions {
  readonly ruleStage: boolean;
  readonly packageValidation: boolean;
  readonly dependencyResolution: boolean;
  readonly scenarioWorldCreation: boolean;
  readonly m9ModsStorage: boolean;
}

export interface M9PerformanceBaselineOptions {
  readonly seeds: readonly string[];
  readonly months: number;
  readonly warmupMonths?: number;
  readonly m8BaselineP50Ms?: number | null;
  readonly featureSuite?: Partial<M9FeatureSuiteOptions>;
  readonly repositoryRoot?: string;
}

export interface M9BaselineGenerationSample {
  readonly seed: string;
  readonly runtimeMs: number;
  readonly monthIndex: number;
  readonly eventCount: number;
  readonly eventSequence: number;
  readonly livingNamedCharacters: number;
  readonly clans: number;
  readonly settlements: number;
  readonly ruins: number;
  readonly artifacts: number;
  readonly creatures: number;
  readonly realms: number;
}

export interface M9BaselineStorageMeasurement {
  readonly stateJsonBytes: number;
  readonly eventsJsonBytes: number;
  readonly fullHistoryEventsBytes: number;
  readonly archiveEventCount: number;
  readonly rollingWindowEventCount: number;
  readonly ledgerEntryCount: number;
  readonly ruleFireCountsBytes: number;
}

export interface M9BaselineScenarioResult {
  readonly seed: string;
  readonly monthsRequested: number;
  readonly monthsMeasured: number;
  readonly warmupMonths: number;
  readonly monthsCompleted: number;
  readonly rejection: { readonly monthIndex: number; readonly code: string; readonly message: string } | null;
  readonly tickDurationsMs: readonly number[];
  readonly tickLatencyMs: M5TickLatencyStats;
  readonly finalStateHash: string;
  readonly storage: M9BaselineStorageMeasurement;
  readonly archiveValidated: boolean;
  readonly invariantFailures: readonly string[];
  readonly runtimeMs: number;
}

export interface M9RuleStageFeatureTimings {
  readonly zeroRulesMonths: number;
  readonly zeroRulesTickMs: M5TickLatencyStats;
  readonly zeroRulesRuleFiredCount: number;
  readonly fixtureScenarioMonths: number;
  readonly fixtureScenarioTickMs: M5TickLatencyStats;
  readonly fixtureRuleFiredCount: number;
  readonly fixtureRuleFireCounts: Readonly<Record<string, number>>;
  readonly stressMaxFiresMonths: number;
  readonly stressMaxFiresTickMs: M5TickLatencyStats;
  readonly stressMaxFiresPerMonth: number;
  readonly stressRuleFiredCount: number;
  readonly ruleMonthlyCap: number;
}

export interface M9PackageValidationFeatureTimings {
  readonly smallBytes: number;
  readonly smallMs: number;
  readonly smallPackageHash: string;
  readonly largeBytes: number;
  readonly largeMs: number;
  readonly largePackageHash: string;
}

export interface M9DependencyResolutionFeatureTimings {
  readonly modCount: number;
  readonly closureCount: number;
  readonly order: readonly string[];
  readonly resolveMs: number;
  readonly buildRegistryMs: number;
  readonly manifestHash: string;
}

export interface M9ScenarioCreationFeatureTimings {
  readonly seed: string;
  readonly runtimeMs: number;
  readonly stateJsonBytes: number;
  readonly contentHash: string;
  readonly finalHash: string;
  readonly ruleFiredCount: number;
}

export interface M9ModsStorageFeatureTimings {
  readonly modId: string;
  readonly packageByteLength: number;
  readonly recordJsonBytes: number;
  readonly rawRecordJsonBytes: number;
  readonly rawRecordCount: number;
}

export interface M9FeatureTimings {
  readonly ruleStage: M9RuleStageFeatureTimings | null;
  readonly packageValidation: M9PackageValidationFeatureTimings | null;
  readonly dependencyResolution: M9DependencyResolutionFeatureTimings | null;
  readonly scenarioWorldCreation: M9ScenarioCreationFeatureTimings | null;
  readonly m9ModsStorage: M9ModsStorageFeatureTimings | null;
}

export interface M9PerformanceBaselineReport {
  readonly id: 'M9-PERF-01';
  readonly seeds: readonly string[];
  readonly months: number;
  readonly warmupMonths: number;
  readonly fixture: {
    readonly engineVersion: string;
    readonly schemaVersion: number;
    readonly eventFormatVersion: number;
    readonly contentPack: string;
    readonly historicalStartMonths: readonly number[];
    readonly initialCurrency: number;
    readonly initialPopulation: number;
    readonly stagedCoverage: false;
    readonly note: string;
  };
  readonly generation: {
    readonly samples: readonly M9BaselineGenerationSample[];
    readonly runtimeMs: M5TickLatencyStats;
  };
  readonly scenarios: readonly M9BaselineScenarioResult[];
  readonly tickLatencyMs: M5TickLatencyStats;
  readonly memory: {
    readonly baseline: ReturnType<typeof memorySnapshot>;
    readonly peak: { readonly heapUsedBytes: number; readonly rssBytes: number };
    readonly after: ReturnType<typeof memorySnapshot>;
  };
  readonly runtime: M5RuntimeDetails;
  readonly archiveValidationMethod: string;
  readonly comparison: M9BaselineComparison | null;
  readonly comparisonProvisional: boolean;
  readonly comparisonNote: string | null;
  readonly featureTimings: M9FeatureTimings;
  readonly invariantFailures: readonly string[];
}

type Peak = { heapUsedBytes: number; rssBytes: number };

function updatePeak(peak: Peak): void {
  const usage = memorySnapshot();
  peak.heapUsedBytes = Math.max(peak.heapUsedBytes, usage.heapUsedBytes);
  peak.rssBytes = Math.max(peak.rssBytes, usage.rssBytes);
}

function runBaselineScenario(
  seed: string,
  months: number,
  warmupMonths: number,
  peak: Peak,
): M9BaselineScenarioResult {
  const state = createM9World({ seed, registry: BASE_REGISTRY });
  updatePeak(peak);
  const started = performance.now();
  let current = state;
  const fullEvents: M9ArchiveEvent[] = [...(current.events as M9ArchiveEvent[])];
  let rejection: { readonly monthIndex: number; readonly code: string; readonly message: string } | null = null;
  for (let step = 0; step < warmupMonths; step += 1) {
    const outcome = advanceM9Month({ state: current, archive: m9NextArchive(current), interruptionPolicy: 'none' });
    if (outcome.result.status === 'rejected') {
      rejection = {
        monthIndex: current.clock.monthIndex + 1,
        code: outcome.result.code,
        message: outcome.result.message,
      };
      break;
    }
    if (outcome.result.status !== 'applied') {
      rejection = { monthIndex: current.clock.monthIndex + 1, code: outcome.result.status, message: 'warmup advance was not applied' };
      break;
    }
    current = outcome.state;
    fullEvents.push(...(outcome.result.events as M9ArchiveEvent[]));
  }
  const tickDurationsMs: number[] = [];
  const invariantProblems: string[] = [];
  let monthsMeasured = 0;
  let monthsCompleted = 0;
  if (rejection === null) {
    for (let step = 0; step < months; step += 1) {
      const startedTick = performance.now();
      const outcome = advanceM9Month({ state: current, archive: m9NextArchive(current), interruptionPolicy: 'none' });
      const durationMs = performance.now() - startedTick;
      if (outcome.result.status !== 'applied') {
        rejection = outcome.result.status === 'rejected'
          ? { monthIndex: current.clock.monthIndex + 1, code: outcome.result.code, message: outcome.result.message }
          : { monthIndex: current.clock.monthIndex + 1, code: outcome.result.status, message: 'advance was not applied' };
        break;
      }
      const monthIndex = outcome.state.clock.monthIndex;
      current = outcome.state;
      fullEvents.push(...(outcome.result.events as M9ArchiveEvent[]));
      monthsMeasured += 1;
      monthsCompleted = monthIndex;
      tickDurationsMs.push(durationMs);
      invariantProblems.push(...checkM9WorldInvariants(current));
      updatePeak(peak);
    }
  }
  const runtimeMs = performance.now() - started;
  updatePeak(peak);
  const archiveProblems = validateM9BaselineArchive(current);
  const historyProblems = rejection === null ? validateFullHistory(current, fullEvents) : [];
  const rejectionProblems = rejection === null
    ? []
    : [`advance rejected at month ${rejection.monthIndex}: ${rejection.code}: ${rejection.message}`];
  const invariantFailures = [...invariantProblems, ...archiveProblems, ...historyProblems, ...rejectionProblems];
  return {
    seed,
    monthsRequested: months,
    monthsMeasured,
    warmupMonths,
    monthsCompleted,
    rejection,
    tickDurationsMs,
    tickLatencyMs: summarizeTickLatency(tickDurationsMs),
    finalStateHash: hashM9WorldState(current),
    storage: {
      stateJsonBytes: measureJsonUtf8Bytes(current),
      eventsJsonBytes: measureJsonUtf8Bytes(current.events),
      fullHistoryEventsBytes: measureJsonUtf8Bytes(fullEvents),
      archiveEventCount: current.eventSequence - current.archiveFloorSequence + 1,
      rollingWindowEventCount: current.events.length,
      ledgerEntryCount: current.economy.ledger.length,
      ruleFireCountsBytes: measureJsonUtf8Bytes(current.rules.ruleFireCounts),
    },
    archiveValidated: archiveProblems.length === 0 && historyProblems.length === 0,
    invariantFailures,
    runtimeMs,
  };
}

function advanceWorldMonths(
  initial: M9WorldState,
  months: number,
  invariantFailures: string[],
): {
  readonly state: M9WorldState;
  readonly tickDurationsMs: number[];
  readonly monthlyRuleFiredCounts: number[];
  readonly firedTotal: number;
} {
  let current = initial;
  const tickDurationsMs: number[] = [];
  const monthlyRuleFiredCounts: number[] = [];
  let firedTotal = 0;
  for (let step = 0; step < months; step += 1) {
    const started = performance.now();
    const outcome = advanceM9Month({ state: current, archive: m9NextArchive(current), interruptionPolicy: 'none' });
    tickDurationsMs.push(performance.now() - started);
    if (outcome.result.status !== 'applied') {
      const detail = outcome.result.status === 'rejected'
        ? `${outcome.result.code}: ${outcome.result.message}`
        : outcome.result.status;
      invariantFailures.push(`advance rejected at month ${current.clock.monthIndex + 1}: ${detail}`);
      break;
    }
    current = outcome.state;
    const events = outcome.result.events as M9ArchiveEvent[];
    const fired = events.filter((event) => event.type === 'rule_fired').length;
    monthlyRuleFiredCounts.push(fired);
    firedTotal += fired;
    invariantFailures.push(...checkM9WorldInvariants(current).map((problem) => `month ${current.clock.monthIndex}: ${problem}`));
  }
  return { state: current, tickDurationsMs, monthlyRuleFiredCounts, firedTotal };
}

function fixtureScenarioWorld(
  seed: string,
  fixture: M9LoadedFixturePackage,
  invariantFailures: string[],
): M9WorldState {
  const created = createM9ScenarioWorld({
    seed,
    scenario: fixture.resolved,
    closureRegistry: fixture.built.registry,
  });
  const problems = checkM9WorldInvariants(created);
  if (problems.length > 0) invariantFailures.push(...problems.map((problem) => `create: ${problem}`));
  return created;
}

function stressScenarioRegistry(invariantFailures: string[]): { readonly state: M9WorldState; readonly ruleCount: number } {
  const stress = buildM9StressPackage();
  const validated = validateM9ModPackage(stress.bytes, BASE_VALIDATION_CONTEXT);
  const installed = [validatedToInstalled(validated)];
  const resolved = resolveM9Scenario(installed, stress.scenarioId, BASE_REGISTRY);
  const built = buildM9ContentRegistry(BASE_REGISTRY, installed, resolved.closureIds);
  const state = createM9ScenarioWorld({
    seed: 'm9-perf-stress-1',
    scenario: resolved,
    closureRegistry: built.registry,
  });
  const problems = checkM9WorldInvariants(state);
  if (problems.length > 0) invariantFailures.push(...problems.map((problem) => `stress create: ${problem}`));
  return { state, ruleCount: stress.ruleCount };
}

function measureRuleStageFeatures(
  zeroRulesTickMs: M5TickLatencyStats,
  zeroRulesMonths: number,
  fixture: M9LoadedFixturePackage,
  peak: Peak,
): M9RuleStageFeatureTimings {
  const invariantFailures: string[] = [];
  const fixtureWorld = fixtureScenarioWorld('m9-perf-fixture-1', fixture, invariantFailures);
  const fixtureAdvance = advanceWorldMonths(fixtureWorld, 12, invariantFailures);
  const stressWorld = stressScenarioRegistry(invariantFailures);
  const stressAdvance = advanceWorldMonths(stressWorld.state, 2, invariantFailures);
  updatePeak(peak);
  if (invariantFailures.length > 0) {
    throw new Error(`M9 rule stage feature timings hit invariant failures: ${invariantFailures.slice(0, 4).join(' | ')}`);
  }
  const fixtureRuleFireCounts = fixtureAdvance.state.rules.ruleFireCounts;
  const stressFired = stressAdvance.monthlyRuleFiredCounts.length > 0
    ? Math.max(...stressAdvance.monthlyRuleFiredCounts)
    : 0;
  return {
    zeroRulesMonths,
    zeroRulesTickMs,
    zeroRulesRuleFiredCount: 0,
    fixtureScenarioMonths: 12,
    fixtureScenarioTickMs: summarizeTickLatency(fixtureAdvance.tickDurationsMs),
    fixtureRuleFiredCount: fixtureAdvance.firedTotal,
    fixtureRuleFireCounts: { ...fixtureRuleFireCounts },
    stressMaxFiresMonths: 2,
    stressMaxFiresTickMs: summarizeTickLatency(stressAdvance.tickDurationsMs),
    stressMaxFiresPerMonth: stressFired,
    stressRuleFiredCount: stressAdvance.firedTotal,
    ruleMonthlyCap: M9_MAX_RULE_FIRES_PER_MONTH,
  };
}

function measurePackageValidationFeature(): M9PackageValidationFeatureTimings {
  const small = buildM9SizedValidPackage(1024);
  const firstStarted = performance.now();
  const smallValidated = validateM9ModPackage(small.bytes, BASE_VALIDATION_CONTEXT);
  const smallMs = performance.now() - firstStarted;
  const large = buildM9SizedValidPackage(1_048_576);
  const secondStarted = performance.now();
  const largeValidated = validateM9ModPackage(large.bytes, BASE_VALIDATION_CONTEXT);
  const largeMs = performance.now() - secondStarted;
  return {
    smallBytes: small.byteLength,
    smallMs,
    smallPackageHash: smallValidated.packageHash,
    largeBytes: large.byteLength,
    largeMs,
    largePackageHash: largeValidated.packageHash,
  };
}

function measureDependencyResolutionFeature(): M9DependencyResolutionFeatureTimings {
  const built = buildM9DependencyResolutionPackages(8);
  const resolveStarted = performance.now();
  const resolved = resolveM9ModSet(built.installed, [built.rootId]);
  const resolveMs = performance.now() - resolveStarted;
  const buildStarted = performance.now();
  const registry = buildM9ContentRegistry(BASE_REGISTRY, built.installed, resolved.closureIds);
  const buildRegistryMs = performance.now() - buildStarted;
  return {
    modCount: built.modIds.length,
    closureCount: resolved.closureIds.length,
    order: [...resolved.order],
    resolveMs,
    buildRegistryMs,
    manifestHash: registry.manifestHash,
  };
}

function measureScenarioWorldCreationFeature(fixture: M9LoadedFixturePackage): M9ScenarioCreationFeatureTimings {
  const seed = 'm9-perf-scenario-1';
  const started = performance.now();
  const state = createM9ScenarioWorld({
    seed,
    scenario: fixture.resolved,
    closureRegistry: fixture.built.registry,
  });
  const runtimeMs = performance.now() - started;
  const ruleFiredCount = Object.values(state.rules.ruleFireCounts)
    .reduce((sum, value) => sum + value, 0);
  return {
    seed,
    runtimeMs,
    stateJsonBytes: measureJsonUtf8Bytes(state),
    contentHash: state.content.hash,
    finalHash: hashM9WorldState(state),
    ruleFiredCount,
  };
}

async function readRawStoreRecords(factory: IDBFactory, storeName: string): Promise<unknown[]> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(M9_INDEXEDDB_DATABASE_NAME, 1);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<unknown[]>((resolve, reject) => {
      const transaction = database.transaction([storeName], 'readonly');
      const request = transaction.objectStore(storeName).getAll();
      request.onsuccess = () => resolve(request.result as unknown[]);
      request.onerror = () => reject(request.error);
    });
  } finally {
    database.close();
  }
}

export async function measureM9ModsStorage(fixture: M9LoadedFixturePackage): Promise<M9ModsStorageFeatureTimings> {
  const factory = new IDBFactory();
  const store = openM9SaveStore({ indexedDB: factory, now: () => 1_700_000_000_000 });
  try {
    const record = await store.installModRecord(fixture.bytes, 'm9-custom-scenario.package.json');
    const rawRecords = await readRawStoreRecords(factory, M9_INDEXEDDB_MODS_STORE);
    return {
      modId: record.modId,
      packageByteLength: record.packageByteLength,
      recordJsonBytes: measureJsonUtf8Bytes(record),
      rawRecordJsonBytes: measureJsonUtf8Bytes(rawRecords[0] ?? null),
      rawRecordCount: rawRecords.length,
    };
  } finally {
    store.close();
  }
}

export async function runM9PerformanceBaseline(
  options: M9PerformanceBaselineOptions,
): Promise<M9PerformanceBaselineReport> {
  const seeds = normalizeSeeds(options.seeds);
  validateMonths('months', options.months);
  const warmupMonths = options.warmupMonths ?? M9_DEFAULT_WARMUP_MONTHS;
  validateWarmup(warmupMonths);
  const featureSuite: M9FeatureSuiteOptions = {
    ruleStage: options.featureSuite?.ruleStage ?? true,
    packageValidation: options.featureSuite?.packageValidation ?? true,
    dependencyResolution: options.featureSuite?.dependencyResolution ?? true,
    scenarioWorldCreation: options.featureSuite?.scenarioWorldCreation ?? true,
    m9ModsStorage: options.featureSuite?.m9ModsStorage ?? true,
  };
  const repositoryRoot = options.repositoryRoot ?? REPOSITORY_ROOT;
  const baselineMemory = memorySnapshot();
  const peak: Peak = {
    heapUsedBytes: baselineMemory.heapUsedBytes,
    rssBytes: baselineMemory.rssBytes,
  };
  const generationSamples: M9BaselineGenerationSample[] = [];
  let firstWorld: M9WorldState | null = null;
  for (const seed of seeds) {
    const started = performance.now();
    const state = createM9World({ seed, registry: BASE_REGISTRY });
    const runtimeMs = performance.now() - started;
    firstWorld ??= state;
    updatePeak(peak);
    generationSamples.push({
      seed,
      runtimeMs,
      monthIndex: state.clock.monthIndex,
      eventCount: state.events.length,
      eventSequence: state.eventSequence,
      livingNamedCharacters: state.characters.filter((character) => character.status === 'living').length,
      clans: state.politics.clans.length,
      settlements: state.economy.settlements.length,
      ruins: state.supernatural.ruins.length,
      artifacts: state.supernatural.artifacts.length,
      creatures: state.supernatural.creatures.length,
      realms: state.supernatural.realms.length,
    });
  }
  const generationRuntimeMs = summarizeTickLatency(generationSamples.map((sample) => sample.runtimeMs));
  const scenarios = seeds.map((seed) => runBaselineScenario(seed, options.months, warmupMonths, peak));
  const allDurations = scenarios.flatMap((scenario) => scenario.tickDurationsMs);
  const tickLatencyMs = summarizeTickLatency(allDurations);
  const comparison = options.m8BaselineP50Ms === undefined || options.m8BaselineP50Ms === null
    ? null
    : classifyM9BaselineRatio(options.m8BaselineP50Ms, tickLatencyMs.p50);
  const comparisonProvisional = scenarios.some((scenario) =>
    scenario.monthsMeasured !== scenario.monthsRequested
    || scenario.rejection !== null
    || scenario.invariantFailures.length > 0);
  const comparisonNote = comparison === null
    ? null
    : comparisonProvisional
      ? 'PROVISIONAL: at least one seed did not complete the requested months cleanly; the p50 ratio is not acceptance evidence until re-run.'
      : null;

  const featureInvariantFailures: string[] = [];
  const fixture = featureSuite.ruleStage || featureSuite.scenarioWorldCreation || featureSuite.m9ModsStorage
    ? loadM9FixturePackage(repositoryRoot)
    : null;
  let ruleStage: M9RuleStageFeatureTimings | null = null;
  if (featureSuite.ruleStage) {
    ruleStage = measureRuleStageFeatures(tickLatencyMs, options.months, fixture!, peak);
  }
  const packageValidation = featureSuite.packageValidation ? measurePackageValidationFeature() : null;
  const dependencyResolution = featureSuite.dependencyResolution ? measureDependencyResolutionFeature() : null;
  const scenarioWorldCreation = featureSuite.scenarioWorldCreation
    ? measureScenarioWorldCreationFeature(fixture!)
    : null;
  const m9ModsStorage = featureSuite.m9ModsStorage
    ? await measureM9ModsStorage(fixture!)
    : null;
  updatePeak(peak);

  const afterMemory = memorySnapshot();
  const invariantFailures = [
    ...scenarios.flatMap((scenario) => scenario.invariantFailures.map((problem) => `${scenario.seed}: ${problem}`)),
    ...featureInvariantFailures,
  ];
  const first = firstWorld;
  if (first === null) throw new Error('M9 baseline produced no world');
  return {
    id: 'M9-PERF-01',
    seeds,
    months: options.months,
    warmupMonths,
    fixture: {
      engineVersion: M9_ENGINE_VERSION,
      schemaVersion: M9_SCHEMA_VERSION,
      eventFormatVersion: M9_EVENT_FORMAT_VERSION,
      contentPack: M9_CONTENT_PACK_VERSION,
      historicalStartMonths: M9_HISTORICAL_START_MONTHS,
      initialCurrency: totalCurrency(first),
      initialPopulation: totalPopulation(first),
      stagedCoverage: false,
      note: 'M9 baseline monthly ticks use a fresh standard M9 world (0 rules); feature timings measure the fixture custom-scenario rule stage, the 32-fire stress package, 1 KiB/~1 MiB package validation, 8-pack dependency resolution, scenario world creation, rule_fired counts and m9Mods storage separately.',
    },
    generation: { samples: generationSamples, runtimeMs: generationRuntimeMs },
    scenarios,
    tickLatencyMs,
    memory: { baseline: baselineMemory, peak, after: afterMemory },
    runtime: runtimeDetails(),
    archiveValidationMethod: 'strict schema-11 state/invariant validation (checkM9WorldInvariants) per measured month + createM9PortableHistoryV8 full-history/archive validation + D32 currency 144 and population+casualties 6000',
    comparison,
    comparisonProvisional,
    comparisonNote,
    featureTimings: {
      ruleStage,
      packageValidation,
      dependencyResolution,
      scenarioWorldCreation,
      m9ModsStorage,
    },
    invariantFailures,
  };
}

// ---------------------------------------------------------------------------
// CLI: baseline:m9
// ---------------------------------------------------------------------------

export interface M9BaselineCliOptions {
  readonly seeds: readonly string[];
  readonly months: number;
  readonly warmupMonths: number;
  readonly output: string;
  readonly m8Baseline: string | null;
  readonly help: boolean;
}

export function parseM9BaselineArgs(args: readonly string[]): M9BaselineCliOptions {
  let seeds: readonly string[] = M9_DEFAULT_SEEDS;
  let months = M9_DEFAULT_MONTHS;
  let warmupMonths = M9_DEFAULT_WARMUP_MONTHS;
  let output = M9_BASELINE_DEFAULT_OUTPUT;
  let m8Baseline: string | null = M9_BASELINE_DEFAULT_M8_PATH;
  let help = false;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index]!;
    if (argument === '--help' || argument === '-h') help = true;
    else if (argument === '--seeds' && args[index + 1]) {
      seeds = args[++index]!.split(',').map((seed) => seed.trim()).filter((seed) => seed.length > 0);
    } else if (argument === '--months' && args[index + 1]) {
      months = Number(args[++index]);
      validateMonths('months', months);
    } else if (argument === '--warmup-months' && args[index + 1]) {
      warmupMonths = Number(args[++index]);
      validateWarmup(warmupMonths);
    } else if (argument === '--output' && args[index + 1]) {
      output = args[++index]!;
    } else if (argument === '--m8-baseline' && args[index + 1]) {
      const value = args[++index]!;
      m8Baseline = value === 'none' ? null : value;
    } else {
      throw new Error(`Unknown or incomplete option: ${argument}`);
    }
  }
  return { seeds, months, warmupMonths, output, m8Baseline, help };
}

export function helpText(): string {
  return [
    'Usage: npm run baseline:m9 -- --seeds m9-baseline-1 --months 12 --output artifacts/m9-scenarios/baseline/m9-performance-baseline.json',
    '       [--warmup-months <n>] [--m8-baseline <path|none>] [--help]',
    '',
    'Measures a fresh M9 standard world generation, monthly engine tick latencies (p50/p95/p99/max) across fixed seeds,',
    'process memory, serialized state/event bytes, strict archive/invariant validation and device/runtime details.',
    'Feature timings: rule stage (0 rules / fixture scenario / 32 fire cap), package validation (1 KiB and ~1 MiB),',
    'dependency resolution (8 packs), scenario world creation, rule_fired count and m9Mods storage bytes.',
    `Defaults: --seeds ${M9_DEFAULT_SEEDS.join(',')} --months ${M9_DEFAULT_MONTHS} --warmup-months ${M9_DEFAULT_WARMUP_MONTHS}`,
    `--output ${M9_BASELINE_DEFAULT_OUTPUT}`,
    `--m8-baseline ${M9_BASELINE_DEFAULT_M8_PATH} (auto-read when present; pass none to skip).`,
    'Gate (D33): M9 tick p50 <= 1.5x M8 baseline p50 passes; > 2.0x fails; between is a disclosed deviation.',
    'Writes JSON to --output; prints JSON and a human-readable summary to stdout.',
    'Exits non-zero when any invariant fails or the latency gate fails.',
  ].join('\n');
}

function loadM8BaselineP50(filePath: string): { readonly p50: number; readonly source: string } | null {
  if (!existsSync(filePath)) return null;
  const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as { tickLatencyMs?: { p50?: unknown } };
  const p50 = parsed.tickLatencyMs?.p50;
  if (typeof p50 !== 'number' || !Number.isFinite(p50) || p50 <= 0) {
    throw new Error(`M8 baseline ${filePath} does not carry a positive tickLatencyMs.p50`);
  }
  return { p50, source: filePath };
}

function summaryText(report: M9PerformanceBaselineReport): string {
  const lines = [
    `M9 performance baseline (${report.id})`,
    `seeds=${report.seeds.join(',')} months=${report.months} warmup=${report.warmupMonths}`,
    `fixture: engine=${report.fixture.engineVersion} schema=${report.fixture.schemaVersion} eventFormat=${report.fixture.eventFormatVersion} content=${report.fixture.contentPack} historicalStartMenu=${report.fixture.historicalStartMonths.join('/')} currency=${report.fixture.initialCurrency} population=${report.fixture.initialPopulation}`,
    `generation ms: min=${report.generation.runtimeMs.min.toFixed(2)} p50=${report.generation.runtimeMs.p50.toFixed(2)} max=${report.generation.runtimeMs.max.toFixed(2)}`,
    ...report.scenarios.map((scenario) =>
      `tick seed=${scenario.seed} months=${scenario.monthsMeasured}/${scenario.monthsRequested} p50=${scenario.tickLatencyMs.p50.toFixed(2)}ms p95=${scenario.tickLatencyMs.p95.toFixed(2)}ms p99=${scenario.tickLatencyMs.p99.toFixed(2)}ms max=${scenario.tickLatencyMs.max.toFixed(2)}ms rejected=${scenario.rejection === null ? 'no' : `${scenario.rejection.monthIndex}:${scenario.rejection.code}`} storage(state=${scenario.storage.stateJsonBytes}B events=${scenario.storage.eventsJsonBytes}B history=${scenario.storage.fullHistoryEventsBytes}B) archiveValidated=${String(scenario.archiveValidated)} invariantFailures=${scenario.invariantFailures.length}`),
    `aggregate tick ms: p50=${report.tickLatencyMs.p50.toFixed(2)} p95=${report.tickLatencyMs.p95.toFixed(2)} p99=${report.tickLatencyMs.p99.toFixed(2)} max=${report.tickLatencyMs.max.toFixed(2)} (samples=${report.tickLatencyMs.count})`,
    `memory: heapUsed baseline=${report.memory.baseline.heapUsedBytes} peak=${report.memory.peak.heapUsedBytes} after=${report.memory.after.heapUsedBytes} bytes; rss peak=${report.memory.peak.rssBytes}`,
    `runtime: node=${report.runtime.node} platform=${report.runtime.platform} arch=${report.runtime.architecture} cpu=${report.runtime.cpuModel} x${report.runtime.logicalCpuCount}`,
    report.featureTimings.ruleStage === null
      ? 'rule stage: skipped'
      : `rule stage: zeroRules(${report.featureTimings.ruleStage.zeroRulesMonths}m) p50=${report.featureTimings.ruleStage.zeroRulesTickMs.p50.toFixed(2)}ms; fixture(${report.featureTimings.ruleStage.fixtureScenarioMonths}m) p50=${report.featureTimings.ruleStage.fixtureScenarioTickMs.p50.toFixed(2)}ms ruleFired=${report.featureTimings.ruleStage.fixtureRuleFiredCount} counts=${JSON.stringify(report.featureTimings.ruleStage.fixtureRuleFireCounts)}; stressMaxFires(${report.featureTimings.ruleStage.stressMaxFiresMonths}m) p50=${report.featureTimings.ruleStage.stressMaxFiresTickMs.p50.toFixed(2)}ms firesPerMonth=${report.featureTimings.ruleStage.stressMaxFiresPerMonth}/${report.featureTimings.ruleStage.ruleMonthlyCap} totalFires=${report.featureTimings.ruleStage.stressRuleFiredCount}`,
    report.featureTimings.packageValidation === null
      ? 'package validation: skipped'
      : `package validation: small=${report.featureTimings.packageValidation.smallBytes}B ${report.featureTimings.packageValidation.smallMs.toFixed(2)}ms hash=${report.featureTimings.packageValidation.smallPackageHash}; large=${report.featureTimings.packageValidation.largeBytes}B ${report.featureTimings.packageValidation.largeMs.toFixed(2)}ms hash=${report.featureTimings.packageValidation.largePackageHash}`,
    report.featureTimings.dependencyResolution === null
      ? 'dependency resolution: skipped'
      : `dependency resolution: mods=${report.featureTimings.dependencyResolution.modCount} closure=${report.featureTimings.dependencyResolution.closureCount} order=${report.featureTimings.dependencyResolution.order.join(',')} resolve=${report.featureTimings.dependencyResolution.resolveMs.toFixed(2)}ms build=${report.featureTimings.dependencyResolution.buildRegistryMs.toFixed(2)}ms manifestHash=${report.featureTimings.dependencyResolution.manifestHash}`,
    report.featureTimings.scenarioWorldCreation === null
      ? 'scenario world creation: skipped'
      : `scenario world creation: seed=${report.featureTimings.scenarioWorldCreation.seed} ${report.featureTimings.scenarioWorldCreation.runtimeMs.toFixed(2)}ms bytes=${report.featureTimings.scenarioWorldCreation.stateJsonBytes} contentHash=${report.featureTimings.scenarioWorldCreation.contentHash}`,
    report.featureTimings.m9ModsStorage === null
      ? 'm9Mods storage: skipped'
      : `m9Mods storage: mod=${report.featureTimings.m9ModsStorage.modId} packageBytes=${report.featureTimings.m9ModsStorage.packageByteLength} recordJsonBytes=${report.featureTimings.m9ModsStorage.recordJsonBytes} rawJsonBytes=${report.featureTimings.m9ModsStorage.rawRecordJsonBytes}`,
    `comparison: ${report.comparison === null
      ? 'none (no M8 baseline p50 supplied/found)'
      : `M8 p50=${report.comparison.m8P50Ms.toFixed(2)}ms M9 p50=${report.comparison.m9P50Ms.toFixed(2)}ms ratio=${report.comparison.ratio.toFixed(2)}x verdict=${report.comparison.verdict}${report.comparisonProvisional ? ' (PROVISIONAL: incomplete seed run)' : ''}`}`,
    ...(report.comparisonNote === null ? [] : [`comparisonNote: ${report.comparisonNote}`]),
    `invariantFailures=${report.invariantFailures.length}`,
  ];
  return lines.join('\n');
}

function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  return path.resolve(entry) === fileURLToPath(import.meta.url);
}

async function main(): Promise<void> {
  const options = parseM9BaselineArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(`${helpText()}\n`);
    return;
  }
  const root = REPOSITORY_ROOT;
  const m8Baseline = options.m8Baseline === null
    ? null
    : loadM8BaselineP50(path.resolve(root, options.m8Baseline));
  const started = performance.now();
  const report = await runM9PerformanceBaseline({
    seeds: options.seeds,
    months: options.months,
    warmupMonths: options.warmupMonths,
    m8BaselineP50Ms: m8Baseline?.p50 ?? null,
    repositoryRoot: root,
  });
  const wallRuntimeMs = performance.now() - started;
  const output = {
    ...report,
    command: `npm run baseline:m9 -- --seeds ${report.seeds.join(',')} --months ${options.months} --warmup-months ${options.warmupMonths}`
      + `${options.m8Baseline === null ? ' --m8-baseline none' : ` --m8-baseline ${options.m8Baseline}`}`
      + ` --output ${options.output}`,
    m8BaselineSource: m8Baseline?.source ?? null,
    wallRuntimeMs: Math.round(wallRuntimeMs),
    measuredHead: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    measuredWorktreeClean: execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], {
      cwd: root,
      encoding: 'utf8',
    }).trim().length === 0,
    timestamp: new Date().toISOString(),
  };
  const outputPath = path.resolve(root, options.output);
  mkdirSync(path.dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n\n${summaryText(report)}\n`);
  if (report.invariantFailures.length > 0 || report.comparison?.verdict === 'failed') process.exitCode = 1;
}

if (isEntryPoint()) {
  main().catch((error: unknown) => {
    process.stderr.write(`${errorMessage(error)}\n`);
    process.exitCode = 1;
  });
}
