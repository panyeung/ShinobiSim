/**
 * M8 performance baseline (M8-C10, design §10 / §13 R3/R4/R6, D33, M8-T-23).
 *
 * Measures a fresh M8 world's monthly tick latency p50/p95/p99 across fixed
 * seeds, process memory, serialized storage bytes, strict invariant/archive
 * validation, device/runtime details and M8 feature timings (prehistory
 * 60/240 months, Legends query latency 24/240 months, snapshot/branch creation
 * and storage growth, plus the 868-month export/import summary read from the
 * `m8:export-scale` report when present).
 *
 * The D33 gate compares M8 monthly tick p50 against a same-day/same-machine
 * `npm run baseline:m7` run: <= 1.5x passes, > 2.0x fails, strictly between is
 * a disclosed deviation. The CLI accepts `--m7-baseline <path>` (default
 * `artifacts/m8-scenarios/baseline/m7-performance-baseline.json`) and embeds
 * the classification.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { IDBFactory } from 'fake-indexeddb';

import { advanceM8Month } from '../src/simulation/core/m8Engine';
import { createM8ContentRegistry } from '../src/simulation/core/m8Content';
import { createM8PortableHistoryV7 } from '../src/persistence/m8Archive';
import { openM8SaveStore } from '../src/persistence/m8Store';
import { M6_INITIAL_TOTAL_POPULATION, M6_TOTAL_CURRENCY } from '../src/simulation/core/m6Types';
import { HASH_VERSION } from '../src/simulation/core/hash';
import {
  buildM8LegendsIndex,
  legendsEntryQuery,
  legendsListQuery,
  legendsOverviewQuery,
} from '../src/simulation/core/m8Queries';
import { checkM8WorldInvariants, hashM8WorldState } from '../src/simulation/core/m8State';
import {
  M8_CONTENT_PACK_VERSION,
  M8_ENGINE_VERSION,
  M8_EVENT_FORMAT_VERSION,
  M8_HISTORICAL_START_MONTHS,
  M8_SCHEMA_VERSION,
  type M8ArchiveEvent,
  type M8WorldState,
} from '../src/simulation/core/m8Types';
import { createM8World } from '../src/simulation/core/m8WorldCreation';
import type { M8HistoricalStartMonths } from '../src/simulation/core/m8WorldCreation';
import {
  memorySnapshot,
  measureJsonUtf8Bytes,
  runtimeDetails,
  summarizeTickLatency,
  type M5TickLatencyStats,
} from './m5-harness';
import {
  checkM8MonthInvariants,
  createM8WorldWithHistory,
  m8NextArchive,
  readM8RawStores,
} from './m8-scenario-lib';

const DEFAULT_SEEDS = ['m8-baseline-1'] as const;
const DEFAULT_MONTHS = 12;
const DEFAULT_WARMUP_MONTHS = 0;
const MAX_BASELINE_MONTHS = 1800;
const DEFAULT_M7_BASELINE_PATH = 'artifacts/m8-scenarios/baseline/m7-performance-baseline.json';
const DEFAULT_EXPORT_SCALE_REPORT = 'artifacts/m8-scenarios/export-scale-868/report.json';
const REGISTRY = createM8ContentRegistry();

export const M8_D33_THRESHOLDS = Object.freeze({
  passRatio: 1.5,
  failRatio: 2,
});

export interface M8PerformanceBaselineOptions {
  readonly seeds: readonly string[];
  readonly months: number;
  readonly warmupMonths?: number;
  /** Optional M7 baseline monthly tick p50 in milliseconds (same machine/day). */
  readonly m7BaselineP50Ms?: number | null;
  readonly featureSuite?: Partial<M8FeatureSuiteOptions>;
  /** Path to `m8:export-scale` report.json; null disables the read. */
  readonly exportScaleReportPath?: string | null;
  readonly repositoryRoot?: string;
}

export interface M8FeatureSuiteOptions {
  readonly prehistoryMonths: readonly M8HistoricalStartMonths[];
  readonly legendsWorldMonths: readonly number[];
  readonly snapshotBranch: boolean;
}

export interface M8BaselineComparison {
  readonly m7P50Ms: number;
  readonly m8P50Ms: number;
  readonly ratio: number;
  readonly thresholdPassRatio: number;
  readonly thresholdFailRatio: number;
  readonly verdict: 'passed' | 'disclosed_deviation' | 'failed';
}

export interface M8BaselineGenerationSample {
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

export interface M8BaselineStorageMeasurement {
  readonly stateJsonBytes: number;
  readonly eventsJsonBytes: number;
  readonly fullHistoryEventsBytes: number;
  readonly archiveEventCount: number;
  readonly rollingWindowEventCount: number;
  readonly ledgerEntryCount: number;
}

export interface M8BaselineScenarioResult {
  readonly seed: string;
  readonly monthsRequested: number;
  readonly monthsMeasured: number;
  readonly warmupMonths: number;
  readonly monthsCompleted: number;
  readonly rejection: { readonly monthIndex: number; readonly code: string; readonly message: string } | null;
  readonly tickDurationsMs: readonly number[];
  readonly tickLatencyMs: M5TickLatencyStats;
  readonly finalStateHash: string;
  readonly storage: M8BaselineStorageMeasurement;
  readonly archiveValidated: boolean;
  readonly invariantFailures: readonly string[];
  readonly runtimeMs: number;
}

export interface M8PrehistoryTiming {
  readonly months: number;
  readonly runtimeMs: number;
  readonly finalMonthIndex: number;
  readonly finalRevision: number;
  readonly finalHash: string;
  readonly historyEvents: number;
  readonly stateJsonBytes: number;
  readonly invariantFailures: readonly string[];
}

export interface M8LegendsTiming {
  readonly worldMonths: number;
  readonly worldSeed: string;
  readonly worldFinalMonthIndex: number;
  readonly worldFinalHash: string;
  readonly historyEvents: number;
  readonly buildMs: number;
  readonly overviewMs: number;
  readonly listMs: number;
  readonly entryMs: number | null;
  readonly kindCount: number;
  readonly truncatedKinds: number;
  readonly invariantFailures: readonly string[];
}

export interface M8SnapshotBranchTiming {
  readonly worldMonths: number;
  readonly saveInitialMs: number;
  readonly snapshotCreateMs: number;
  readonly branchCreateMs: number;
  readonly restoreSnapshotMs: number;
  readonly storageBeforeBytes: number;
  readonly afterSnapshotBytes: number;
  readonly afterBranchBytes: number;
  readonly afterRestoreBytes: number;
  readonly snapshotGrowthBytes: number;
  readonly branchGrowthBytes: number;
  readonly restoreGrowthBytes: number;
  readonly snapshotId: string;
  readonly branchId: string;
  readonly restoredBranchId: string;
  readonly mainRevision: number;
}

export interface M8ExportScaleTiming {
  readonly sourcePath: string;
  readonly targetMonth: number;
  readonly spotMonth: number;
  readonly fileBytes: number;
  readonly sha256: string;
  readonly documentBytes: number;
  readonly events: number;
  readonly lastEventSequence: number;
  readonly hash: string;
  readonly encodeMs: number;
  readonly decodeMs: number;
  readonly legendsOverviewMs: number | null;
}

export interface M8PerformanceBaselineReport {
  readonly id: 'M8-PERF-01';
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
    readonly samples: readonly M8BaselineGenerationSample[];
    readonly runtimeMs: M5TickLatencyStats;
  };
  readonly scenarios: readonly M8BaselineScenarioResult[];
  readonly tickLatencyMs: M5TickLatencyStats;
  readonly memory: {
    readonly baseline: ReturnType<typeof memorySnapshot>;
    readonly peak: { readonly heapUsedBytes: number; readonly rssBytes: number };
    readonly after: ReturnType<typeof memorySnapshot>;
  };
  readonly runtime: ReturnType<typeof runtimeDetails>;
  readonly archiveValidationMethod: string;
  readonly comparison: M8BaselineComparison | null;
  readonly comparisonProvisional: boolean;
  readonly comparisonNote: string | null;
  readonly featureTimings: {
    readonly prehistory: readonly M8PrehistoryTiming[];
    readonly legends: readonly M8LegendsTiming[];
    readonly snapshotBranch: M8SnapshotBranchTiming | null;
    readonly exportScale: M8ExportScaleTiming | null;
  };
  readonly invariantFailures: readonly string[];
}

export function classifyM8BaselineRatio(m7P50Ms: number, m8P50Ms: number): M8BaselineComparison {
  if (typeof m7P50Ms !== 'number' || !Number.isFinite(m7P50Ms) || m7P50Ms <= 0) {
    throw new Error('M7 baseline p50 must be a positive finite number of milliseconds');
  }
  if (typeof m8P50Ms !== 'number' || !Number.isFinite(m8P50Ms) || m8P50Ms <= 0) {
    throw new Error('M8 baseline p50 must be a positive finite number of milliseconds');
  }
  const ratio = m8P50Ms / m7P50Ms;
  return {
    m7P50Ms,
    m8P50Ms,
    ratio,
    thresholdPassRatio: M8_D33_THRESHOLDS.passRatio,
    thresholdFailRatio: M8_D33_THRESHOLDS.failRatio,
    verdict: ratio <= M8_D33_THRESHOLDS.passRatio ? 'passed'
      : ratio > M8_D33_THRESHOLDS.failRatio ? 'failed'
        : 'disclosed_deviation',
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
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
  if (!Number.isSafeInteger(months) || months < 1 || months > MAX_BASELINE_MONTHS) {
    throw new Error(`${name} must be an integer from 1 through ${MAX_BASELINE_MONTHS}`);
  }
}

function validateWarmup(months: number): void {
  if (!Number.isSafeInteger(months) || months < 0 || months > 60) {
    throw new Error('warmupMonths must be an integer from 0 through 60');
  }
}

function totalCurrency(state: M8WorldState): number {
  return state.economy.accounts
    .filter((account) => account.resourceId === 'shinobi-m3:resource-currency')
    .reduce((sum, account) => sum + account.balance, 0);
}

function totalPopulation(state: M8WorldState): number {
  return state.economy.settlements.reduce((sum, settlement) => sum + settlement.population, 0);
}

export function validateM8BaselineArchive(state: M8WorldState): string[] {
  const problems = checkM8WorldInvariants(state);
  const currency = totalCurrency(state);
  if (currency !== M6_TOTAL_CURRENCY) problems.push(`currency total ${currency} != ${M6_TOTAL_CURRENCY}`);
  const population = totalPopulation(state);
  if (population + state.civics.casualtiesTotal !== M6_INITIAL_TOTAL_POPULATION) {
    problems.push(`population ${population} + casualties ${state.civics.casualtiesTotal} != ${M6_INITIAL_TOTAL_POPULATION}`);
  }
  return problems;
}

function updatePeak(peak: { heapUsedBytes: number; rssBytes: number }): void {
  const usage = memorySnapshot();
  peak.heapUsedBytes = Math.max(peak.heapUsedBytes, usage.heapUsedBytes);
  peak.rssBytes = Math.max(peak.rssBytes, usage.rssBytes);
}

function validateFullHistory(state: M8WorldState, events: readonly M8ArchiveEvent[]): string[] {
  try {
    const marker = events.find((event) => event.sequence === state.worldUpgradedSequence
      && event.type === 'world_upgraded'
      && (event as { readonly eventFormatVersion?: number }).eventFormatVersion === M8_EVENT_FORMAT_VERSION);
    if (marker === undefined) return ['M8 archive is missing its v8 world_upgraded marker'];
    const payload = (marker as { readonly payload?: Record<string, unknown> }).payload ?? {};
    const result = createM8PortableHistoryV7({
      formatVersion: 7,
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
    return result.events.length === events.length ? [] : ['validated history length mismatch'];
  } catch (error) {
    return [`archive validation failed: ${errorMessage(error)}`];
  }
}

function runBaselineScenario(
  seed: string,
  months: number,
  warmupMonths: number,
  peak: { heapUsedBytes: number; rssBytes: number },
): M8BaselineScenarioResult {
  const state = createM8World({ seed, registry: REGISTRY });
  updatePeak(peak);
  const started = performance.now();
  let current = state;
  const fullEvents: M8ArchiveEvent[] = [...(current.events as M8ArchiveEvent[])];
  let rejection: { readonly monthIndex: number; readonly code: string; readonly message: string } | null = null;
  for (let step = 0; step < warmupMonths; step += 1) {
    const outcome = advanceM8Month({ state: current, archive: m8NextArchive(current), interruptionPolicy: 'none' });
    if (outcome.result.status === 'rejected') {
      rejection = { monthIndex: current.clock.monthIndex + 1, code: outcome.result.code, message: outcome.result.message };
      break;
    }
    if (outcome.result.status !== 'applied') {
      rejection = { monthIndex: current.clock.monthIndex + 1, code: outcome.result.status, message: 'warmup advance was not applied' };
      break;
    }
    current = outcome.state;
    fullEvents.push(...(outcome.result.events as M8ArchiveEvent[]));
  }
  const tickDurationsMs: number[] = [];
  const invariantProblems: string[] = [];
  let monthsMeasured = 0;
  let monthsCompleted = 0;
  if (rejection === null) {
    for (let step = 0; step < months; step += 1) {
      const startedTick = performance.now();
      const outcome = advanceM8Month({ state: current, archive: m8NextArchive(current), interruptionPolicy: 'none' });
      const durationMs = performance.now() - startedTick;
      if (outcome.result.status !== 'applied') {
        rejection = outcome.result.status === 'rejected'
          ? { monthIndex: current.clock.monthIndex + 1, code: outcome.result.code, message: outcome.result.message }
          : { monthIndex: current.clock.monthIndex + 1, code: outcome.result.status, message: 'advance was not applied' };
        break;
      }
      const monthIndex = outcome.state.clock.monthIndex;
      const monthEvents = outcome.result.events as M8ArchiveEvent[];
      current = outcome.state;
      fullEvents.push(...monthEvents);
      monthsMeasured += 1;
      monthsCompleted = monthIndex;
      tickDurationsMs.push(durationMs);
      invariantProblems.push(...checkM8MonthInvariants(current, `month ${monthIndex}`));
      updatePeak(peak);
    }
  }
  const runtimeMs = performance.now() - started;
  updatePeak(peak);
  const archiveProblems = validateM8BaselineArchive(current);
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
    finalStateHash: hashM8WorldState(current),
    storage: {
      stateJsonBytes: measureJsonUtf8Bytes(current),
      eventsJsonBytes: measureJsonUtf8Bytes(current.events),
      fullHistoryEventsBytes: measureJsonUtf8Bytes(fullEvents),
      archiveEventCount: current.eventSequence - current.archiveFloorSequence + 1,
      rollingWindowEventCount: current.events.length,
      ledgerEntryCount: current.economy.ledger.length,
    },
    archiveValidated: archiveProblems.length === 0 && historyProblems.length === 0,
    invariantFailures,
    runtimeMs,
  };
}

function buildFeatureWorld(seed: string, months: number, historicalStart: boolean): {
  readonly built: ReturnType<typeof createM8WorldWithHistory>;
  readonly runtimeMs: number;
} {
  const started = performance.now();
  let built: ReturnType<typeof createM8WorldWithHistory>;
  if (historicalStart) {
    built = createM8WorldWithHistory({
      seed,
      registry: REGISTRY,
      historicalStartMonths: months as M8HistoricalStartMonths,
    });
  } else {
    const initial = createM8WorldWithHistory({ seed, registry: REGISTRY, historicalStartMonths: 0 });
    let state = initial.state;
    const events = [...initial.events];
    for (let month = 0; month < months; month += 1) {
      const outcome = advanceM8Month({ state, archive: m8NextArchive(state), interruptionPolicy: 'none' });
      if (outcome.result.status !== 'applied') {
        throw new Error(`feature world ${seed} month ${month + 1} failed: ${outcome.result.status}`);
      }
      state = outcome.state;
      events.push(...(outcome.result.events as M8ArchiveEvent[]));
    }
    built = { state, events };
  }
  return { built, runtimeMs: performance.now() - started };
}

function measureLegendsFeature(
  worldMonths: number,
  built: ReturnType<typeof createM8WorldWithHistory>,
  buildMs: number,
  invariantFailures: readonly string[],
): M8LegendsTiming {
  const { state, events } = built;
  const history = {
    events,
    archiveFloorSequence: state.archiveFloorSequence,
    legacyEventsUnavailable: state.legacyEventsUnavailable,
    headSequence: state.eventSequence,
  };
  const overviewStarted = performance.now();
  const overview = legendsOverviewQuery(state, history);
  const overviewMs = performance.now() - overviewStarted;
  const kind = 'person';
  const listStarted = performance.now();
  const page = legendsListQuery(state, history, { kind, page: 0 });
  const listMs = performance.now() - listStarted;
  let entryMs: number | null = null;
  if (page.entries.length > 0) {
    const entryStarted = performance.now();
    legendsEntryQuery(state, history, page.entries[0]!.entryId);
    entryMs = performance.now() - entryStarted;
  }
  const index = buildM8LegendsIndex(state, history);
  void index;
  return {
    worldMonths,
    worldSeed: state.seed,
    worldFinalMonthIndex: state.clock.monthIndex,
    worldFinalHash: hashM8WorldState(state),
    historyEvents: events.length,
    buildMs,
    overviewMs,
    listMs,
    entryMs,
    kindCount: overview.kinds.length,
    truncatedKinds: overview.kinds.filter((item) => item.truncated).length,
    invariantFailures,
  };
}

async function measureSnapshotBranchFeature(
  built: ReturnType<typeof createM8WorldWithHistory>,
): Promise<M8SnapshotBranchTiming> {
  const factory = new IDBFactory();
  let clock = 1_700_000_000_000;
  const store = openM8SaveStore({ indexedDB: factory, now: () => { clock += 1; return clock; } });
  try {
    const state = built.state;
    const worldId = state.worldId;
    const saveStarted = performance.now();
    await store.save(state, built.events, REGISTRY, {
      worldId,
      branchId: 'main',
      expectedPreviousRevision: null,
    });
    const saveInitialMs = performance.now() - saveStarted;
    const before = await readM8RawStores(factory);
    const snapStarted = performance.now();
    const snapshot = await store.createSnapshot({ worldId, branchId: 'main', label: 'baseline-snap' });
    const snapshotCreateMs = performance.now() - snapStarted;
    const afterSnapshot = await readM8RawStores(factory);
    const branchStarted = performance.now();
    const branch = await store.createBranch({ worldId, branchId: 'main', label: 'baseline-branch', from: 'head' });
    const branchCreateMs = performance.now() - branchStarted;
    const afterBranch = await readM8RawStores(factory);
    const restoreStarted = performance.now();
    const restored = await store.restoreSnapshot({
      worldId,
      branchId: 'main',
      snapshotId: snapshot.snapshotId,
      label: 'baseline-restore',
    });
    const restoreSnapshotMs = performance.now() - restoreStarted;
    const afterRestore = await readM8RawStores(factory);
    const main = await store.loadM8(worldId, 'main', REGISTRY);
    if (main.status !== 'loaded') throw new Error(`baseline snapshot world main load failed: ${main.status}`);
    if (!isDeepStrictEqual(branch.parentBranchId, 'main') || !isDeepStrictEqual(restored.forkRevision, snapshot.revision)) {
      throw new Error('baseline snapshot/branch metadata mismatch');
    }
    return {
      worldMonths: state.clock.monthIndex,
      saveInitialMs,
      snapshotCreateMs,
      branchCreateMs,
      restoreSnapshotMs,
      storageBeforeBytes: before.totalBytes,
      afterSnapshotBytes: afterSnapshot.totalBytes,
      afterBranchBytes: afterBranch.totalBytes,
      afterRestoreBytes: afterRestore.totalBytes,
      snapshotGrowthBytes: afterSnapshot.totalBytes - before.totalBytes,
      branchGrowthBytes: afterBranch.totalBytes - afterSnapshot.totalBytes,
      restoreGrowthBytes: afterRestore.totalBytes - afterBranch.totalBytes,
      snapshotId: snapshot.snapshotId,
      branchId: branch.branchId,
      restoredBranchId: restored.branchId,
      mainRevision: main.revision,
    };
  } finally {
    store.close();
  }
}

function readExportScaleFeature(reportPath: string): M8ExportScaleTiming | null {
  if (!existsSync(reportPath)) return null;
  const raw = JSON.parse(readFileSync(reportPath, 'utf8')) as Record<string, unknown>;
  const months = (raw.months ?? {}) as Record<string, unknown>;
  const exported = (raw.exportResult ?? {}) as Record<string, unknown>;
  const spot = (months.spotCheck ?? {}) as Record<string, unknown>;
  const legends = (raw.legends868 ?? {}) as Record<string, unknown>;
  return {
    sourcePath: reportPath,
    targetMonth: typeof raw.targetMonth === 'number' ? raw.targetMonth : Number(months.finalMonthIndex ?? 0),
    spotMonth: typeof raw.spotMonth === 'number' ? raw.spotMonth : Number(spot.month ?? 0),
    fileBytes: Number(exported.fileBytes ?? 0),
    sha256: String(exported.sha256 ?? ''),
    documentBytes: Number(exported.documentBytes ?? 0),
    events: Number(months.fullHistoryEvents ?? 0),
    lastEventSequence: Number(months.lastEventSequence ?? 0),
    hash: String(months.hash ?? ''),
    encodeMs: Number(exported.encodeMs ?? 0),
    decodeMs: Number(exported.decodeMs ?? 0),
    legendsOverviewMs: typeof legends.overviewMs === 'number' ? legends.overviewMs : null,
  };
}

export async function runM8PerformanceBaseline(options: M8PerformanceBaselineOptions): Promise<M8PerformanceBaselineReport> {
  const seeds = normalizeSeeds(options.seeds);
  validateMonths('months', options.months);
  const warmupMonths = options.warmupMonths ?? DEFAULT_WARMUP_MONTHS;
  validateWarmup(warmupMonths);
  const featureSuite: M8FeatureSuiteOptions = {
    prehistoryMonths: options.featureSuite?.prehistoryMonths ?? [60, 240],
    legendsWorldMonths: options.featureSuite?.legendsWorldMonths ?? [24, 240],
    snapshotBranch: options.featureSuite?.snapshotBranch ?? true,
  };
  for (const months of featureSuite.prehistoryMonths) {
    if (!(M8_HISTORICAL_START_MONTHS as readonly number[]).includes(months)) {
      throw new Error(`feature prehistory month ${months} is not in the historical start menu`);
    }
  }
  const repositoryRoot = options.repositoryRoot ?? process.cwd();
  const baselineMemory = memorySnapshot();
  const peak = { heapUsedBytes: baselineMemory.heapUsedBytes, rssBytes: baselineMemory.rssBytes };
  const generationSamples: M8BaselineGenerationSample[] = [];
  let firstWorld: M8WorldState | null = null;
  for (const seed of seeds) {
    const started = performance.now();
    const state = createM8World({ seed, registry: REGISTRY });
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
  const comparison = options.m7BaselineP50Ms === undefined || options.m7BaselineP50Ms === null
    ? null
    : classifyM8BaselineRatio(options.m7BaselineP50Ms, tickLatencyMs.p50);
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
  const prehistoryTimings: M8PrehistoryTiming[] = [];
  const builtWorlds = new Map<number, ReturnType<typeof createM8WorldWithHistory>>();
  for (const months of featureSuite.prehistoryMonths) {
    const { built, runtimeMs } = buildFeatureWorld(`m8-perf-prehistory-${months}`, months, true);
    const problems = checkM8WorldInvariants(built.state);
    featureInvariantFailures.push(...problems.map((problem) => `prehistory ${months}m: ${problem}`));
    builtWorlds.set(months, built);
    prehistoryTimings.push({
      months,
      runtimeMs,
      finalMonthIndex: built.state.clock.monthIndex,
      finalRevision: built.state.revision,
      finalHash: hashM8WorldState(built.state),
      historyEvents: built.events.length,
      stateJsonBytes: measureJsonUtf8Bytes(built.state),
      invariantFailures: problems,
    });
    updatePeak(peak);
  }

  const legendsTimings: M8LegendsTiming[] = [];
  for (const worldMonths of featureSuite.legendsWorldMonths) {
    let built = builtWorlds.get(worldMonths) ?? null;
    let buildMs = 0;
    if (built === null) {
      const feature = buildFeatureWorld(`m8-perf-legends-${worldMonths}`, worldMonths, false);
      built = feature.built;
      buildMs = feature.runtimeMs;
      builtWorlds.set(worldMonths, built);
    }
    const problems = checkM8WorldInvariants(built.state);
    if (problems.length > 0) {
      featureInvariantFailures.push(...problems.map((problem) => `legends ${worldMonths}m: ${problem}`));
    }
    legendsTimings.push(measureLegendsFeature(worldMonths, built, buildMs, problems));
    updatePeak(peak);
  }

  let snapshotBranch: M8SnapshotBranchTiming | null = null;
  if (featureSuite.snapshotBranch) {
    let world = builtWorlds.get(24) ?? null;
    if (world === null) {
      const feature = buildFeatureWorld('m8-perf-snapshot-24', 24, false);
      world = feature.built;
      builtWorlds.set(24, world);
    }
    snapshotBranch = await measureSnapshotBranchFeature(world);
  }
  const exportScalePath = options.exportScaleReportPath === undefined
    ? DEFAULT_EXPORT_SCALE_REPORT
    : options.exportScaleReportPath;
  const exportScale = exportScalePath === null
    ? null
    : readExportScaleFeature(path.resolve(repositoryRoot, exportScalePath));

  const afterMemory = memorySnapshot();
  const invariantFailures = [
    ...scenarios.flatMap((scenario) => scenario.invariantFailures.map((problem) => `${scenario.seed}: ${problem}`)),
    ...featureInvariantFailures,
  ];
  const first = firstWorld;
  if (first === null) throw new Error('M8 baseline produced no world');
  return {
    id: 'M8-PERF-01',
    seeds,
    months: options.months,
    warmupMonths,
    fixture: {
      engineVersion: M8_ENGINE_VERSION,
      schemaVersion: M8_SCHEMA_VERSION,
      eventFormatVersion: M8_EVENT_FORMAT_VERSION,
      contentPack: M8_CONTENT_PACK_VERSION,
      historicalStartMonths: M8_HISTORICAL_START_MONTHS,
      initialCurrency: totalCurrency(first),
      initialPopulation: totalPopulation(first),
      stagedCoverage: false,
      note: 'M8 baseline monthly ticks use a fresh M8 world (no staged M7 coverage fixture); feature timings measure prehistory, Legends, snapshot/branch and 868-month export separately.',
    },
    generation: { samples: generationSamples, runtimeMs: generationRuntimeMs },
    scenarios,
    tickLatencyMs,
    memory: { baseline: baselineMemory, peak, after: afterMemory },
    runtime: runtimeDetails(),
    archiveValidationMethod: 'strict schema-10 state/invariant validation (checkM8WorldInvariants) per measured month + createM8PortableHistoryV7 full-history/archive validation + D32 currency 144 and population+casualties 6000',
    comparison,
    comparisonProvisional,
    comparisonNote,
    featureTimings: {
      prehistory: prehistoryTimings,
      legends: legendsTimings,
      snapshotBranch,
      exportScale,
    },
    invariantFailures,
  };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

export interface M8BaselineCliOptions {
  readonly seeds: readonly string[];
  readonly months: number;
  readonly warmupMonths: number;
  readonly output: string | null;
  readonly m7Baseline: string | null;
  readonly help: boolean;
}

export function parseM8BaselineArgs(args: readonly string[]): M8BaselineCliOptions {
  let seeds: readonly string[] = DEFAULT_SEEDS;
  let months = DEFAULT_MONTHS;
  let warmupMonths = DEFAULT_WARMUP_MONTHS;
  let output: string | null = null;
  let m7Baseline: string | null = DEFAULT_M7_BASELINE_PATH;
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
    } else if (argument === '--m7-baseline' && args[index + 1]) {
      const value = args[++index]!;
      m7Baseline = value === 'none' ? null : value;
    } else {
      throw new Error(`Unknown or incomplete option: ${argument}`);
    }
  }
  return { seeds, months, warmupMonths, output, m7Baseline, help };
}

export function helpText(): string {
  return [
    'Usage: npm run baseline:m8 -- --seeds m8-baseline-1 --months 12 --output artifacts/m8-scenarios/baseline/m8-performance-baseline.json',
    '       [--warmup-months <n>] [--m7-baseline <path|none>] [--help]',
    '',
    'Measures a fresh M8 world generation, monthly engine tick latencies (p50/p95/p99/max) across fixed seeds,',
    'process memory, serialized state/event bytes, strict archive/invariant validation and device/runtime details.',
    'Feature timings: prehistory 60/240 months, Legends query latency 24/240 months, snapshot/branch creation and',
    'storage growth, and the 868-month export/import summary from artifacts/m8-scenarios/export-scale-868/report.json.',
    `Defaults: --seeds ${DEFAULT_SEEDS.join(',')} --months ${DEFAULT_MONTHS} --warmup-months ${DEFAULT_WARMUP_MONTHS}`,
    `--m7-baseline ${DEFAULT_M7_BASELINE_PATH} (auto-read when present; pass none to skip).`,
    'Gate (D33): M8 tick p50 <= 1.5x M7 baseline p50 passes; > 2.0x fails; between is a disclosed deviation.',
    'Writes JSON to --output when given; prints JSON and a human-readable summary to stdout.',
    'Exits non-zero when any invariant fails or the latency gate fails.',
  ].join('\n');
}

function loadM7BaselineP50(filePath: string): { readonly p50: number; readonly source: string } | null {
  if (!existsSync(filePath)) return null;
  const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as { tickLatencyMs?: { p50?: unknown } };
  const p50 = parsed.tickLatencyMs?.p50;
  if (typeof p50 !== 'number' || !Number.isFinite(p50) || p50 <= 0) {
    throw new Error(`M7 baseline ${filePath} does not carry a positive tickLatencyMs.p50`);
  }
  return { p50, source: filePath };
}

function summaryText(report: M8PerformanceBaselineReport): string {
  const lines = [
    `M8 performance baseline (${report.id})`,
    `seeds=${report.seeds.join(',')} months=${report.months} warmup=${report.warmupMonths}`,
    `fixture: engine=${report.fixture.engineVersion} schema=${report.fixture.schemaVersion} eventFormat=${report.fixture.eventFormatVersion} content=${report.fixture.contentPack} historicalStartMenu=${report.fixture.historicalStartMonths.join('/')} currency=${report.fixture.initialCurrency} population=${report.fixture.initialPopulation}`,
    `generation ms: min=${report.generation.runtimeMs.min.toFixed(2)} p50=${report.generation.runtimeMs.p50.toFixed(2)} max=${report.generation.runtimeMs.max.toFixed(2)}`,
    ...report.scenarios.map((scenario) =>
      `tick seed=${scenario.seed} months=${scenario.monthsMeasured}/${scenario.monthsRequested} p50=${scenario.tickLatencyMs.p50.toFixed(2)}ms p95=${scenario.tickLatencyMs.p95.toFixed(2)}ms p99=${scenario.tickLatencyMs.p99.toFixed(2)}ms max=${scenario.tickLatencyMs.max.toFixed(2)}ms rejected=${scenario.rejection === null ? 'no' : `${scenario.rejection.monthIndex}:${scenario.rejection.code}`} storage(state=${scenario.storage.stateJsonBytes}B events=${scenario.storage.eventsJsonBytes}B history=${scenario.storage.fullHistoryEventsBytes}B) archiveValidated=${String(scenario.archiveValidated)} invariantFailures=${scenario.invariantFailures.length}`),
    `aggregate tick ms: p50=${report.tickLatencyMs.p50.toFixed(2)} p95=${report.tickLatencyMs.p95.toFixed(2)} p99=${report.tickLatencyMs.p99.toFixed(2)} max=${report.tickLatencyMs.max.toFixed(2)} (samples=${report.tickLatencyMs.count})`,
    `memory: heapUsed baseline=${report.memory.baseline.heapUsedBytes} peak=${report.memory.peak.heapUsedBytes} after=${report.memory.after.heapUsedBytes} bytes; rss peak=${report.memory.peak.rssBytes}`,
    `runtime: node=${report.runtime.node} platform=${report.runtime.platform} arch=${report.runtime.architecture} cpu=${report.runtime.cpuModel} x${report.runtime.logicalCpuCount}`,
    ...report.featureTimings.prehistory.map((item) =>
      `prehistory ${item.months}m: runtime=${item.runtimeMs.toFixed(1)}ms finalMonth=${item.finalMonthIndex} events=${item.historyEvents} stateBytes=${item.stateJsonBytes} hash=${item.finalHash}`),
    ...report.featureTimings.legends.map((item) =>
      `legends ${item.worldMonths}m: overview=${item.overviewMs.toFixed(2)}ms list=${item.listMs.toFixed(2)}ms entry=${item.entryMs === null ? 'n/a' : `${item.entryMs.toFixed(2)}ms`} events=${item.historyEvents} hash=${item.worldFinalHash}`),
    report.featureTimings.snapshotBranch === null
      ? 'snapshot/branch: skipped'
      : `snapshot/branch: snapshot=${report.featureTimings.snapshotBranch.snapshotCreateMs.toFixed(1)}ms(+${report.featureTimings.snapshotBranch.snapshotGrowthBytes}B) branch=${report.featureTimings.snapshotBranch.branchCreateMs.toFixed(1)}ms(+${report.featureTimings.snapshotBranch.branchGrowthBytes}B) restore=${report.featureTimings.snapshotBranch.restoreSnapshotMs.toFixed(1)}ms(+${report.featureTimings.snapshotBranch.restoreGrowthBytes}B)`,
    report.featureTimings.exportScale === null
      ? 'export-scale-868: unavailable'
      : `export-scale-868: file=${report.featureTimings.exportScale.fileBytes}B sha256=${report.featureTimings.exportScale.sha256} doc=${report.featureTimings.exportScale.documentBytes}B events=${report.featureTimings.exportScale.events} encode=${report.featureTimings.exportScale.encodeMs.toFixed(1)}ms decode=${report.featureTimings.exportScale.decodeMs.toFixed(1)}ms`,
    `comparison: ${report.comparison === null
      ? 'none (no M7 baseline p50 supplied/found)'
      : `M7 p50=${report.comparison.m7P50Ms.toFixed(2)}ms M8 p50=${report.comparison.m8P50Ms.toFixed(2)}ms ratio=${report.comparison.ratio.toFixed(2)}x verdict=${report.comparison.verdict}${report.comparisonProvisional ? ' (PROVISIONAL: incomplete seed run)' : ''}`}`,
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
  const options = parseM8BaselineArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(`${helpText()}\n`);
    return;
  }
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const m7Baseline = options.m7Baseline === null ? null : loadM7BaselineP50(path.resolve(root, options.m7Baseline));
  const started = performance.now();
  const report = await runM8PerformanceBaseline({
    seeds: options.seeds,
    months: options.months,
    warmupMonths: options.warmupMonths,
    m7BaselineP50Ms: m7Baseline?.p50 ?? null,
    repositoryRoot: root,
  });
  const wallRuntimeMs = performance.now() - started;
  const output = {
    ...report,
    command: `npm run baseline:m8 -- --seeds ${report.seeds.join(',')} --months ${options.months} --warmup-months ${options.warmupMonths}`
      + `${options.m7Baseline === null ? ' --m7-baseline none' : ` --m7-baseline ${options.m7Baseline}`}`
      + `${options.output === null ? '' : ` --output ${options.output}`}`,
    m7BaselineSource: m7Baseline?.source ?? null,
    wallRuntimeMs: Math.round(wallRuntimeMs),
    measuredHead: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    measuredWorktreeClean: execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: root, encoding: 'utf8' }).trim().length === 0,
    timestamp: new Date().toISOString(),
  };
  if (options.output !== null) {
    const outputPath = path.resolve(root, options.output);
    mkdirSync(path.dirname(outputPath), { recursive: true });
    writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`);
  }
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n\n${summaryText(report)}\n`);
  if (report.invariantFailures.length > 0 || report.comparison?.verdict === 'failed') process.exitCode = 1;
}

if (isEntryPoint()) {
  main().catch((error: unknown) => {
    process.stderr.write(`${errorMessage(error)}\n`);
    process.exitCode = 1;
  });
}
