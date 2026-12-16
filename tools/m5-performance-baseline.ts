import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ArchiveError, MAX_ARCHIVE_BYTES } from '../src/persistence/archive';
import { createM5PortableArchive, serializeM5PortableArchive } from '../src/persistence/m5Archive';
import { createM5ContentRegistry, m5Content } from '../src/simulation/core/m5Content';
import { advanceM5Month, executeM5Command } from '../src/simulation/core/m5Engine';
import { deriveStableId, compareStableIds } from '../src/simulation/core/ids';
import { checkM5WorldInvariants, hashM5WorldState } from '../src/simulation/core/m5State';
import {
  M5_MAX_BIRTHS_PER_MONTH,
  M5_MAX_CHARACTER_RECORDS,
  M5_MAX_LIVING_CHARACTERS,
  type M5ArchiveEvent,
  type M5WorldState,
} from '../src/simulation/core/m5Types';
import {
  M5RunArchiveTracker,
  createFreshM5World,
  measureJsonUtf8Bytes,
  memorySnapshot,
  runtimeDetails,
  summarizeNumbers,
  summarizeTickLatency,
  type M5MemorySnapshot,
  type M5SummaryStats,
  type M5TickLatencyStats,
} from './m5-harness';

const DEFAULT_SEEDS = ['m5-perf-1', 'm5-perf-2', 'm5-perf-3'] as const;
const DEFAULT_MONTHS = 12;
const DEFAULT_HIGH_LOAD_MONTHS = 6;
const DEFAULT_WARMUP_MONTHS = 1;
const MAX_BASELINE_MONTHS = 1800;

export interface M5PerformanceBaselineOptions {
  readonly seeds: readonly string[];
  readonly months: number;
  readonly highLoadSeed?: string | null;
  readonly highLoadMonths?: number;
  readonly warmupMonths?: number;
}

export interface M5StorageMeasurement {
  readonly stateJsonBytes: number;
  readonly eventsJsonBytes: number;
  readonly portableArchiveBytes: number | null;
  readonly portableArchiveOutcome: 'exported' | 'EXPORT_TOO_LARGE' | 'invalid';
  readonly portableArchiveLimitBytes: number;
  readonly archiveEventCount: number;
  readonly archiveFloorSequence: number;
  readonly headSequence: number;
  readonly rollingWindowEventCount: number;
}

export interface M5BaselineScenarioResult {
  readonly seed: string;
  readonly monthsRequested: number;
  readonly monthsMeasured: number;
  readonly warmupMonths: number;
  readonly monthsCompleted: number;
  readonly tickDurationsMs: readonly number[];
  readonly tickLatencyMs: M5TickLatencyStats;
  readonly finalStateHash: string;
  readonly livingAtEnd: number;
  readonly peakLivingCharacters: number;
  readonly characterRecords: number;
  readonly storage: M5StorageMeasurement;
  readonly archiveValidated: boolean;
  readonly invariantFailures: readonly string[];
  readonly runtimeMs: number;
}

export interface M5HighLoadScenarioResult extends Omit<M5BaselineScenarioResult, 'seed' | 'monthsRequested' | 'warmupMonths' | 'monthsCompleted'> {
  readonly seed: string;
  readonly targetLivingCharacters: number;
  readonly rosterLivingCharacters: number;
  readonly birthsCreated: number;
  readonly setupRuntimeMs: number;
  readonly setupMonthsAdvanced: number;
  readonly warmupMonths: number;
  readonly monthsRequested: number;
  readonly monthsCompleted: number;
}

export interface M5GenerationSample {
  readonly seed: string;
  readonly runtimeMs: number;
  readonly livingNamedCharacters: number;
  readonly clans: number;
  readonly characterRecords: number;
  readonly initialEventCount: number;
}

export interface M5PerformanceBaselineReport {
  readonly id: 'M5-PERF-01';
  readonly seeds: readonly string[];
  readonly months: number;
  readonly highLoadSeed: string | null;
  readonly highLoadMonths: number | null;
  readonly warmupMonths: number;
  readonly fixture: {
    readonly livingNamedCharacters: 72;
    readonly clans: 4;
    readonly initialEventCount: number;
    readonly productionCharacterTemplates: number;
  };
  readonly generation: {
    readonly samples: readonly M5GenerationSample[];
    readonly runtimeMs: M5SummaryStats;
  };
  readonly scenarios: readonly M5BaselineScenarioResult[];
  readonly tickLatencyMs: M5TickLatencyStats;
  readonly highLoad: M5HighLoadScenarioResult | null;
  readonly memory: {
    readonly baseline: M5MemorySnapshot;
    readonly peak: { readonly heapUsedBytes: number; readonly rssBytes: number };
    readonly after: M5MemorySnapshot;
  };
  readonly runtime: ReturnType<typeof runtimeDetails>;
  readonly invariantFailures: readonly string[];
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

function advanceMeasuredMonth(
  state: M5WorldState,
  tracker: M5RunArchiveTracker,
  label: string,
): { readonly state: M5WorldState; readonly durationMs: number } {
  const started = performance.now();
  const outcome = advanceM5Month({
    state,
    archive: tracker.nextArchive(state),
    interruptionPolicy: 'none',
  });
  const durationMs = performance.now() - started;
  if (outcome.result.status !== 'applied') {
    const detail = outcome.result.status === 'rejected'
      ? `${outcome.result.code}: ${outcome.result.message}`
      : outcome.result.status;
    throw new Error(`${label} advance failed at month ${state.clock.monthIndex + 1}: ${detail}`);
  }
  tracker.onAdvanceMonth(outcome.result.events);
  return { state: outcome.state, durationMs };
}

function measureStorage(
  state: M5WorldState,
  events: readonly M5ArchiveEvent[],
): { readonly storage: M5StorageMeasurement; readonly archiveValidated: boolean; readonly invariantFailures: readonly string[] } {
  const invariantFailures: string[] = [];
  const stateProblems = checkM5WorldInvariants(state);
  if (stateProblems.length > 0) invariantFailures.push(...stateProblems.map((problem) => `state: ${problem}`));
  let portableArchiveBytes: number | null = null;
  let portableArchiveOutcome: M5StorageMeasurement['portableArchiveOutcome'] = 'exported';
  let archiveValidated = true;
  try {
    const archive = createM5PortableArchive(state, 0, events);
    const text = serializeM5PortableArchive(archive);
    portableArchiveBytes = Buffer.byteLength(text, 'utf8');
  } catch (error) {
    if (error instanceof ArchiveError && error.code === 'EXPORT_TOO_LARGE') {
      portableArchiveOutcome = 'EXPORT_TOO_LARGE';
    } else {
      portableArchiveOutcome = 'invalid';
      archiveValidated = false;
      invariantFailures.push(`archive: ${errorMessage(error)}`);
    }
  }
  return {
    storage: {
      stateJsonBytes: measureJsonUtf8Bytes(state),
      eventsJsonBytes: measureJsonUtf8Bytes(events),
      portableArchiveBytes,
      portableArchiveOutcome,
      portableArchiveLimitBytes: MAX_ARCHIVE_BYTES,
      archiveEventCount: events.length,
      archiveFloorSequence: state.archiveFloorSequence,
      headSequence: state.eventSequence,
      rollingWindowEventCount: state.events.length,
    },
    archiveValidated,
    invariantFailures,
  };
}

function updatePeak(
  peak: { heapUsedBytes: number; rssBytes: number },
): void {
  const usage = memorySnapshot();
  peak.heapUsedBytes = Math.max(peak.heapUsedBytes, usage.heapUsedBytes);
  peak.rssBytes = Math.max(peak.rssBytes, usage.rssBytes);
}

function runStandardScenario(
  seed: string,
  months: number,
  warmupMonths: number,
  registry: ReturnType<typeof createM5ContentRegistry>,
  peak: { heapUsedBytes: number; rssBytes: number },
): M5BaselineScenarioResult {
  const state0 = createFreshM5World(seed, registry);
  updatePeak(peak);
  const tracker = new M5RunArchiveTracker(state0);
  let state = state0;
  let peakLivingCharacters = state.characters.filter((character) => character.status === 'living').length;
  const started = performance.now();
  for (let warmup = 0; warmup < warmupMonths; warmup += 1) {
    const advanced = advanceMeasuredMonth(state, tracker, `M5-PERF seed ${seed} warmup`);
    state = advanced.state;
    updatePeak(peak);
  }
  const tickDurationsMs: number[] = [];
  for (let month = 1; month <= months; month += 1) {
    const advanced = advanceMeasuredMonth(state, tracker, `M5-PERF seed ${seed} measured month ${month}`);
    state = advanced.state;
    tickDurationsMs.push(advanced.durationMs);
    peakLivingCharacters = Math.max(
      peakLivingCharacters,
      state.characters.filter((character) => character.status === 'living').length,
    );
    updatePeak(peak);
  }
  const runtimeMs = performance.now() - started;
  const measured = measureStorage(state, tracker.events);
  updatePeak(peak);
  return {
    seed,
    monthsRequested: months,
    monthsMeasured: months,
    warmupMonths,
    monthsCompleted: state.clock.monthIndex,
    tickDurationsMs,
    tickLatencyMs: summarizeTickLatency(tickDurationsMs),
    finalStateHash: hashM5WorldState(state),
    livingAtEnd: state.characters.filter((character) => character.status === 'living').length,
    peakLivingCharacters,
    characterRecords: state.characters.length,
    storage: measured.storage,
    archiveValidated: measured.archiveValidated,
    invariantFailures: measured.invariantFailures,
    runtimeMs,
  };
}

function oldestLivingAdult(state: M5WorldState, minAgeMonths: number): M5WorldState['characters'][number] | null {
  const adults = state.characters
    .filter((character) => character.status === 'living' && character.ageMonths >= minAgeMonths)
    .sort((left, right) =>
      left.birthMonthIndex - right.birthMonthIndex
      || compareStableIds(left.characterId, right.characterId));
  return adults[0] ?? null;
}

function runHighLoadScenario(
  seed: string,
  months: number,
  warmupMonths: number,
  registry: ReturnType<typeof createM5ContentRegistry>,
  peak: { heapUsedBytes: number; rssBytes: number },
): M5HighLoadScenarioResult {
  const content = m5Content(registry);
  const templates = content.characterTemplates();
  const minParentAge = registry.m1Content()?.m2Rules.minBiologicalParentAgeMonths ?? 180;
  const state0 = createFreshM5World(seed, registry);
  const tracker = new M5RunArchiveTracker(state0);
  let state = state0;
  let birthsCreated = 0;
  let setupMonthsAdvanced = 0;
  const setupStarted = performance.now();
  while (state.characters.filter((character) => character.status === 'living').length < M5_MAX_LIVING_CHARACTERS) {
    const living = state.characters.filter((character) => character.status === 'living').length;
    const controlledId = state.politics.controlledCharacterId;
    if (controlledId === null) {
      throw new Error(`M5-PERF high-load seed ${seed} lost controlled character at ${living} living characters`);
    }
    const controlled = state.characters.find((character) => character.characterId === controlledId);
    if (!controlled || controlled.status !== 'living') {
      throw new Error(`M5-PERF high-load seed ${seed} controlled character ${controlledId} is unavailable`);
    }
    if (state.currentMonthBirthCount >= M5_MAX_BIRTHS_PER_MONTH
      || state.characters.length >= M5_MAX_CHARACTER_RECORDS) {
      const advanced = advanceMeasuredMonth(state, tracker, `M5-PERF high-load seed ${seed} setup`);
      state = advanced.state;
      setupMonthsAdvanced += 1;
      updatePeak(peak);
      continue;
    }
    const parent = controlled.ageMonths >= minParentAge
      ? controlled
      : oldestLivingAdult(state, minParentAge);
    if (parent === null) {
      const advanced = advanceMeasuredMonth(state, tracker, `M5-PERF high-load seed ${seed} setup`);
      state = advanced.state;
      setupMonthsAdvanced += 1;
      updatePeak(peak);
      continue;
    }
    const template = templates[birthsCreated % templates.length]!;
    const locationId = template.initialLocationIds[0];
    if (locationId === undefined) throw new Error(`M5-PERF template ${template.templateId} has no initial location`);
    const outcome = executeM5Command(state, {
      commandId: deriveStableId('cmd', `m5-perf|${seed}|high-load-birth|${birthsCreated}`),
      actorId: controlled.characterId,
      expectedRevision: state.revision,
      kind: 'create_birth',
      payload: {
        templateId: template.templateId,
        locationId,
        biologicalParentIds: [parent.characterId],
        socialParentIds: [],
      },
    }, tracker.currentArchive(state));
    if (outcome.result.status !== 'applied') {
      const detail = outcome.result.status === 'rejected'
        ? `${outcome.result.code}: ${outcome.result.message}`
        : outcome.result.status;
      throw new Error(`M5-PERF high-load seed ${seed} birth ${birthsCreated} failed: ${detail}`);
    }
    state = outcome.state;
    tracker.onCommand(outcome.result.events);
    birthsCreated += 1;
    updatePeak(peak);
  }
  const setupRuntimeMs = performance.now() - setupStarted;
  let peakLivingCharacters = state.characters.filter((character) => character.status === 'living').length;
  const measuredStarted = performance.now();
  for (let warmup = 0; warmup < warmupMonths; warmup += 1) {
    const advanced = advanceMeasuredMonth(state, tracker, `M5-PERF high-load seed ${seed} warmup`);
    state = advanced.state;
    updatePeak(peak);
  }
  const tickDurationsMs: number[] = [];
  for (let month = 1; month <= months; month += 1) {
    const advanced = advanceMeasuredMonth(state, tracker, `M5-PERF high-load seed ${seed} measured month ${month}`);
    state = advanced.state;
    tickDurationsMs.push(advanced.durationMs);
    peakLivingCharacters = Math.max(
      peakLivingCharacters,
      state.characters.filter((character) => character.status === 'living').length,
    );
    updatePeak(peak);
  }
  const runtimeMs = performance.now() - measuredStarted;
  const measured = measureStorage(state, tracker.events);
  updatePeak(peak);
  return {
    seed,
    targetLivingCharacters: M5_MAX_LIVING_CHARACTERS,
    rosterLivingCharacters: state.characters.filter((character) => character.status === 'living').length,
    birthsCreated,
    setupMonthsAdvanced,
    setupRuntimeMs,
    monthsRequested: months,
    monthsMeasured: months,
    warmupMonths,
    monthsCompleted: state.clock.monthIndex,
    tickDurationsMs,
    tickLatencyMs: summarizeTickLatency(tickDurationsMs),
    finalStateHash: hashM5WorldState(state),
    livingAtEnd: state.characters.filter((character) => character.status === 'living').length,
    peakLivingCharacters,
    characterRecords: state.characters.length,
    storage: measured.storage,
    archiveValidated: measured.archiveValidated,
    invariantFailures: measured.invariantFailures,
    runtimeMs,
  };
}

export function runM5PerformanceBaseline(options: M5PerformanceBaselineOptions): M5PerformanceBaselineReport {
  const seeds = normalizeSeeds(options.seeds);
  validateMonths('months', options.months);
  validateWarmup(options.warmupMonths ?? DEFAULT_WARMUP_MONTHS);
  const warmupMonths = options.warmupMonths ?? DEFAULT_WARMUP_MONTHS;
  const highLoadSeed = options.highLoadSeed === undefined ? seeds[0]! : options.highLoadSeed;
  if (highLoadSeed !== null) {
    if (typeof highLoadSeed !== 'string' || highLoadSeed.trim().length === 0 || highLoadSeed.trim().length > 128) {
      throw new Error('highLoadSeed must be null or a non-empty seed of at most 128 characters');
    }
    validateMonths('highLoadMonths', options.highLoadMonths ?? DEFAULT_HIGH_LOAD_MONTHS);
  }
  const highLoadMonths = highLoadSeed === null ? null : (options.highLoadMonths ?? DEFAULT_HIGH_LOAD_MONTHS);
  const normalizedHighLoadSeed = highLoadSeed === null ? null : highLoadSeed.trim();

  const registry = createM5ContentRegistry();
  const baselineMemory = memorySnapshot();
  const peak = { heapUsedBytes: baselineMemory.heapUsedBytes, rssBytes: baselineMemory.rssBytes };

  const generationSamples: M5GenerationSample[] = [];
  for (const seed of seeds) {
    const started = performance.now();
    const state = createFreshM5World(seed, registry);
    const runtimeMs = performance.now() - started;
    updatePeak(peak);
    generationSamples.push({
      seed,
      runtimeMs,
      livingNamedCharacters: state.characters.filter((character) => character.status === 'living').length,
      clans: state.politics.clans.length,
      characterRecords: state.characters.length,
      initialEventCount: state.events.length,
    });
  }
  const generationRuntimeMs = summarizeNumbers(generationSamples.map((sample) => sample.runtimeMs));
  const productionCharacterTemplates = m5Content(registry).characterTemplates().length;

  const scenarios = seeds.map((seed) => runStandardScenario(seed, options.months, warmupMonths, registry, peak));
  const allDurations = scenarios.flatMap((scenario) => scenario.tickDurationsMs);
  const highLoad = normalizedHighLoadSeed === null
    ? null
    : runHighLoadScenario(normalizedHighLoadSeed, highLoadMonths!, warmupMonths, registry, peak);
  const invariantFailures = [
    ...scenarios.flatMap((scenario) => scenario.invariantFailures.map((problem) => `${scenario.seed}: ${problem}`)),
    ...(highLoad === null
      ? []
      : highLoad.invariantFailures.map((problem) => `${highLoad.seed} (high-load): ${problem}`)),
  ];
  const afterMemory = memorySnapshot();

  return {
    id: 'M5-PERF-01',
    seeds,
    months: options.months,
    highLoadSeed: normalizedHighLoadSeed,
    highLoadMonths,
    warmupMonths,
    fixture: {
      livingNamedCharacters: 72,
      clans: 4,
      initialEventCount: generationSamples[0]?.initialEventCount ?? 0,
      productionCharacterTemplates,
    },
    generation: {
      samples: generationSamples,
      runtimeMs: generationRuntimeMs,
    },
    scenarios,
    tickLatencyMs: summarizeTickLatency(allDurations),
    highLoad,
    memory: {
      baseline: baselineMemory,
      peak,
      after: afterMemory,
    },
    runtime: runtimeDetails(),
    invariantFailures,
  };
}

interface CliOptions {
  readonly seeds: readonly string[];
  readonly months: number;
  readonly highLoadSeed: string | null;
  readonly highLoadMonths: number;
  readonly warmupMonths: number;
  readonly output: string | null;
  readonly help: boolean;
}

function parseArgs(args: readonly string[]): CliOptions {
  let seeds: readonly string[] = DEFAULT_SEEDS;
  let months = DEFAULT_MONTHS;
  let highLoadSeed: string | null = DEFAULT_SEEDS[0];
  let highLoadMonths = DEFAULT_HIGH_LOAD_MONTHS;
  let warmupMonths = DEFAULT_WARMUP_MONTHS;
  let output: string | null = null;
  let help = false;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === '--help' || argument === '-h') help = true;
    else if (argument === '--seeds' && args[index + 1]) seeds = args[++index]!.split(',');
    else if (argument === '--months' && args[index + 1]) months = Number(args[++index]);
    else if (argument === '--high-load-seed' && args[index + 1]) {
      const value = args[++index]!;
      highLoadSeed = value === 'none' ? null : value;
    } else if (argument === '--high-load-months' && args[index + 1]) highLoadMonths = Number(args[++index]);
    else if (argument === '--warmup-months' && args[index + 1]) warmupMonths = Number(args[++index]);
    else if (argument === '--output' && args[index + 1]) output = args[++index]!;
    else throw new Error(`Unknown or incomplete option: ${argument}`);
  }
  return { seeds, months, highLoadSeed, highLoadMonths, warmupMonths, output, help };
}

function helpText(): string {
  return [
    'Usage: npm run baseline:m5 -- --seeds m5-perf-1,m5-perf-2,m5-perf-3 --months 12 --output artifacts/m5/performance-baseline.json',
    'Measures real M5 world generation (fresh 72 living named characters, 4 clans), monthly engine tick',
    'latencies (p50/p95/p99/max) across fixed seeds, a higher-load living roster at the 128 cap,',
    'process memory, serialized state/event/portable-archive bytes and device/runtime details.',
    `Defaults: --seeds ${DEFAULT_SEEDS.join(',')} --months ${DEFAULT_MONTHS} --high-load-seed ${DEFAULT_SEEDS[0]}`,
    `--high-load-months ${DEFAULT_HIGH_LOAD_MONTHS} --warmup-months ${DEFAULT_WARMUP_MONTHS}; pass --high-load-seed none to skip`,
    'the higher-load scenario. Output JSON and a human-readable summary go to stdout; --output writes JSON.',
    'Deterministic seeds; uses the real M5 engine and archive validators without mutating stored worlds or content.',
  ].join('\n');
}

function summaryText(report: M5PerformanceBaselineReport): string {
  const lines = [
    `M5 performance baseline (${report.id})`,
    `seeds=${report.seeds.join(',')} months=${report.months} warmup=${report.warmupMonths}`,
    `fixture: ${report.fixture.livingNamedCharacters} living named characters, ${report.fixture.clans} clans, ${report.fixture.productionCharacterTemplates} production templates`,
    `generation ms: min=${report.generation.runtimeMs.min.toFixed(2)} p50=${report.generation.runtimeMs.p50.toFixed(2)} max=${report.generation.runtimeMs.max.toFixed(2)}`,
    ...report.scenarios.map((scenario) =>
      `tick seed=${scenario.seed} months=${scenario.monthsMeasured} p50=${scenario.tickLatencyMs.p50.toFixed(2)}ms p95=${scenario.tickLatencyMs.p95.toFixed(2)}ms p99=${scenario.tickLatencyMs.p99.toFixed(2)}ms max=${scenario.tickLatencyMs.max.toFixed(2)}ms living=${scenario.livingAtEnd} storage(state=${scenario.storage.stateJsonBytes}B events=${scenario.storage.eventsJsonBytes}B portable=${scenario.storage.portableArchiveBytes ?? scenario.storage.portableArchiveOutcome}B archive=${scenario.storage.portableArchiveOutcome})`),
    `aggregate tick ms: p50=${report.tickLatencyMs.p50.toFixed(2)} p95=${report.tickLatencyMs.p95.toFixed(2)} p99=${report.tickLatencyMs.p99.toFixed(2)} max=${report.tickLatencyMs.max.toFixed(2)} (samples=${report.tickLatencyMs.count})`,
    ...(report.highLoad === null
      ? ['high-load: skipped']
      : [
        `high-load seed=${report.highLoad.seed} roster=${report.highLoad.rosterLivingCharacters}/${report.highLoad.targetLivingCharacters} births=${report.highLoad.birthsCreated} months=${report.highLoad.monthsMeasured} p50=${report.highLoad.tickLatencyMs.p50.toFixed(2)}ms p95=${report.highLoad.tickLatencyMs.p95.toFixed(2)}ms p99=${report.highLoad.tickLatencyMs.p99.toFixed(2)}ms max=${report.highLoad.tickLatencyMs.max.toFixed(2)}ms storage(state=${report.highLoad.storage.stateJsonBytes}B events=${report.highLoad.storage.eventsJsonBytes}B portable=${report.highLoad.storage.portableArchiveBytes ?? report.highLoad.storage.portableArchiveOutcome}B)`,
      ]),
    `memory: heapUsed baseline=${report.memory.baseline.heapUsedBytes} peak=${report.memory.peak.heapUsedBytes} after=${report.memory.after.heapUsedBytes} bytes; rss peak=${report.memory.peak.rssBytes}`,
    `runtime: node=${report.runtime.node} platform=${report.runtime.platform} arch=${report.runtime.architecture} cpu=${report.runtime.cpuModel} x${report.runtime.logicalCpuCount}`,
    `invariantFailures=${report.invariantFailures.length}`,
  ];
  return lines.join('\n');
}

function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  return path.resolve(entry) === fileURLToPath(import.meta.url);
}

function main(): void {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(`${helpText()}\n`);
    return;
  }
  const started = performance.now();
  const report = runM5PerformanceBaseline({
    seeds: options.seeds,
    months: options.months,
    highLoadSeed: options.highLoadSeed,
    highLoadMonths: options.highLoadMonths,
    warmupMonths: options.warmupMonths,
  });
  const wallRuntimeMs = performance.now() - started;
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const output = {
    ...report,
    command: `npm run baseline:m5 -- --seeds ${report.seeds.join(',')} --months ${options.months} --high-load-seed ${options.highLoadSeed ?? 'none'} --high-load-months ${options.highLoadMonths} --warmup-months ${options.warmupMonths}${options.output === null ? '' : ` --output ${options.output}`}`,
    wallRuntimeMs,
    measuredHead: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    measuredWorktreeClean: execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).trim().length === 0,
    timestamp: new Date().toISOString(),
  };
  if (options.output !== null) {
    const outputPath = path.resolve(root, options.output);
    mkdirSync(path.dirname(outputPath), { recursive: true });
    writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`);
  }
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n\n${summaryText(report)}\n`);
  if (report.invariantFailures.length > 0) process.exitCode = 1;
}

if (isEntryPoint()) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`${errorMessage(error)}\n`);
    process.exitCode = 1;
  }
}
