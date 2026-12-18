/**
 * M6 performance baseline (M6-C12, design §3.5/§11, D33, M6-T-23).
 *
 * Measures a civics-active M6 world (fresh world generation, monthly tick
 * latency p50/p95/p99 across fixed seeds, process memory, serialized storage
 * bytes and device/runtime details) with the real M6 engine. The gate compares
 * the M6 monthly tick p50 against a same-day/same-machine `npm run baseline:m5`
 * run: <= 1.5x passes, > 2.0x fails, strictly between is a disclosed deviation.
 *
 * The CLI accepts `--m5-baseline <path>` (or auto-reads
 * `artifacts/m6-scenarios/baseline/m5-performance-baseline.json` when present)
 * and embeds the classification in the report.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { m6Content } from '../src/simulation/core/m6Content';
import { createM6WorldStateSchema, checkM6WorldInvariants, hashM6WorldState } from '../src/simulation/core/m6State';
import { M5_OFFICE_PROVINCE_BY_ID } from '../src/simulation/core/m5State';
import {
  M6_CONTENT_PACK_VERSION,
  M6_ENGINE_VERSION,
  M6_EVENT_FORMAT_VERSION,
  M6_SCHEMA_VERSION,
  M6_TOTAL_CURRENCY,
  m6ArchiveEventSchema,
  type M6WorldState,
} from '../src/simulation/core/m6Types';
import {
  classifyBaselineRatio,
  createM6ContentRegistry,
  createM6World,
  driveM6Months,
  measureJsonUtf8Bytes,
  memorySnapshot,
  runtimeDetails,
  summarizeM6Latency,
  totalCurrency,
  totalPopulation,
  type M6BaselineComparison,
} from './m6-harness';
import type { M5TickLatencyStats } from './m5-harness';

const DEFAULT_SEEDS = ['m6-campaign-1'] as const;
const DEFAULT_MONTHS = 12;
const DEFAULT_WARMUP_MONTHS = 0;
const MAX_BASELINE_MONTHS = 1800;
const DEFAULT_M5_BASELINE_PATH = 'artifacts/m6-scenarios/baseline/m5-performance-baseline.json';

export interface M6PerformanceBaselineOptions {
  readonly seeds: readonly string[];
  readonly months: number;
  readonly warmupMonths?: number;
  /** Optional M5 baseline monthly tick p50 in milliseconds (same machine/day). */
  readonly m5BaselineP50Ms?: number | null;
}

export interface M6StorageMeasurement {
  readonly stateJsonBytes: number;
  readonly eventsJsonBytes: number;
  readonly portableArchiveBytes: null;
  readonly portableArchiveOutcome: 'unavailable_m6_archive_not_in_branch';
  readonly archiveEventCount: number;
  readonly rollingWindowEventCount: number;
  readonly ledgerEntryCount: number;
}

export interface M6BaselineGenerationSample {
  readonly seed: string;
  readonly runtimeMs: number;
  readonly livingNamedCharacters: number;
  readonly clans: number;
  readonly characterRecords: number;
  readonly initialEventCount: number;
  readonly settlements: number;
  readonly nations: number;
  readonly knowledgeEntries: number;
  readonly knownKnowledgeEntries: number;
}

export interface M6BaselineScenarioResult {
  readonly seed: string;
  readonly monthsRequested: number;
  readonly monthsMeasured: number;
  readonly warmupMonths: number;
  readonly monthsCompleted: number;
  readonly rejection: { readonly monthIndex: number; readonly code: string; readonly message: string } | null;
  readonly tickDurationsMs: readonly number[];
  readonly tickLatencyMs: M5TickLatencyStats;
  readonly finalStateHash: string;
  readonly livingAtEnd: number;
  readonly settlementsAtEnd: number;
  readonly nationsAtEnd: number;
  readonly institutionsAtEnd: number;
  readonly villagesAtEnd: number;
  readonly trucesAtEnd: number;
  readonly casualtiesTotal: number;
  readonly storage: M6StorageMeasurement;
  readonly archiveValidated: boolean;
  readonly invariantFailures: readonly string[];
  readonly runtimeMs: number;
}

export interface M6PerformanceBaselineReport {
  readonly id: 'M6-PERF-01';
  readonly seeds: readonly string[];
  readonly months: number;
  readonly warmupMonths: number;
  readonly fixture: {
    readonly engineVersion: string;
    readonly schemaVersion: number;
    readonly eventFormatVersion: number;
    readonly contentPack: string;
    readonly frozenSettlements: number;
    readonly initialNations: number;
    readonly knowledgeEntries: number;
    readonly initialKnownKnowledge: number;
    readonly initialCurrency: number;
    readonly initialPopulation: number;
    readonly blueprints: number;
  };
  readonly generation: {
    readonly samples: readonly M6BaselineGenerationSample[];
    readonly runtimeMs: M5TickLatencyStats;
  };
  readonly scenarios: readonly M6BaselineScenarioResult[];
  readonly tickLatencyMs: M5TickLatencyStats;
  readonly memory: {
    readonly baseline: ReturnType<typeof memorySnapshot>;
    readonly peak: { readonly heapUsedBytes: number; readonly rssBytes: number };
    readonly after: ReturnType<typeof memorySnapshot>;
  };
  readonly runtime: ReturnType<typeof runtimeDetails>;
  readonly archiveValidationMethod: string;
  readonly comparison: M6BaselineComparison | null;
  readonly comparisonProvisional: boolean;
  readonly comparisonNote: string | null;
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

/**
 * Validates the final M6 state with the strict schema (which replays the full
 * frozen history/invariant refinements) and checks that every retained event
 * parses under the archive event schema plus the currency/population totals.
 * C9's `m6Archive` validator is not in this branch, so archive validation here
 * is the strict state/history schema (disclosed in the report).
 */
export function validateM6BaselineArchive(state: M6WorldState): string[] {
  const problems: string[] = [];
  const schema = createM6WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID);
  const parsed = schema.safeParse(state);
  if (!parsed.success) {
    problems.push(...parsed.error.issues.slice(0, 10).map((issue) => `${issue.path.join('.')}: ${issue.message}`));
    return problems;
  }
  problems.push(...checkM6WorldInvariants(state));
  for (const event of state.events) {
    const eventParsed = m6ArchiveEventSchema.safeParse(event);
    if (!eventParsed.success) {
      problems.push(`retained event ${String((event as { id?: unknown }).id ?? '?')} failed the archive event schema`);
      break;
    }
  }
  const formatCount = state.events.filter((event) => (event as { eventFormatVersion?: number }).eventFormatVersion === M6_EVENT_FORMAT_VERSION).length;
  if (formatCount === 0 && state.clock.monthIndex > 0) problems.push('no v6 events retained in the history window');
  const currency = totalCurrency(state);
  if (currency !== M6_TOTAL_CURRENCY) problems.push(`currency total ${currency} != ${M6_TOTAL_CURRENCY}`);
  return problems;
}

function updatePeak(peak: { heapUsedBytes: number; rssBytes: number }): void {
  const usage = memorySnapshot();
  peak.heapUsedBytes = Math.max(peak.heapUsedBytes, usage.heapUsedBytes);
  peak.rssBytes = Math.max(peak.rssBytes, usage.rssBytes);
}

function runBaselineScenario(
  seed: string,
  months: number,
  warmupMonths: number,
  registry: ReturnType<typeof createM6ContentRegistry>,
  peak: { heapUsedBytes: number; rssBytes: number },
): M6BaselineScenarioResult {
  const state0 = createM6World({ seed, registry });
  updatePeak(peak);
  const started = performance.now();
  const warmup = warmupMonths === 0
    ? { state: state0, monthsCompleted: 0, rejection: null as { readonly monthIndex: number; readonly code: string; readonly message: string } | null }
    : driveM6Months({ seed, initialState: state0, months: warmupMonths, checkInvariants: false });
  const warmupRejection = warmup.rejection;
  const drive = warmupRejection === null
    ? driveM6Months({ seed, initialState: warmup.state, months, checkInvariants: true })
    : { state: state0, monthsCompleted: 0, events: [], tickDurationsMs: [], invariantProblems: [], rejection: warmupRejection, maxEventsPerMonth: 0, maxLedgerEntriesPerMonth: 0 };
  const runtimeMs = performance.now() - started;
  const state = drive.state;
  updatePeak(peak);
  const archiveProblems = validateM6BaselineArchive(state);
  const rejectionProblems = drive.rejection === null
    ? []
    : [`advance rejected at month ${drive.rejection.monthIndex}: ${drive.rejection.code}: ${drive.rejection.message}`];
  const invariantFailures = [...drive.invariantProblems, ...rejectionProblems, ...archiveProblems];
  const finalEvents = state.events;
  return {
    seed,
    monthsRequested: months,
    monthsMeasured: drive.monthsCompleted,
    warmupMonths,
    monthsCompleted: state.clock.monthIndex,
    rejection: drive.rejection,
    tickDurationsMs: drive.tickDurationsMs,
    tickLatencyMs: summarizeM6Latency(drive.tickDurationsMs),
    finalStateHash: hashM6WorldState(state),
    livingAtEnd: state.characters.filter((character) => character.status === 'living').length,
    settlementsAtEnd: state.economy.settlements.length,
    nationsAtEnd: state.civics.nations.length,
    institutionsAtEnd: state.civics.institutions.length,
    villagesAtEnd: state.civics.villages.length,
    trucesAtEnd: state.civics.truces.length,
    casualtiesTotal: state.civics.casualtiesTotal,
    storage: {
      stateJsonBytes: measureJsonUtf8Bytes(state),
      eventsJsonBytes: measureJsonUtf8Bytes(finalEvents),
      portableArchiveBytes: null,
      portableArchiveOutcome: 'unavailable_m6_archive_not_in_branch',
      archiveEventCount: state.eventSequence - state.archiveFloorSequence + 1,
      rollingWindowEventCount: state.events.length,
      ledgerEntryCount: state.economy.ledger.length,
    },
    archiveValidated: archiveProblems.length === 0,
    invariantFailures,
    runtimeMs,
  };
}

export function runM6PerformanceBaseline(options: M6PerformanceBaselineOptions): M6PerformanceBaselineReport {
  const seeds = normalizeSeeds(options.seeds);
  validateMonths('months', options.months);
  const warmupMonths = options.warmupMonths ?? DEFAULT_WARMUP_MONTHS;
  validateWarmup(warmupMonths);
  const registry = createM6ContentRegistry();
  const pack = m6Content(registry);
  const baselineMemory = memorySnapshot();
  const peak = { heapUsedBytes: baselineMemory.heapUsedBytes, rssBytes: baselineMemory.rssBytes };

  const generationSamples: M6BaselineGenerationSample[] = [];
  for (const seed of seeds) {
    const started = performance.now();
    const state = createM6World({ seed, registry });
    const runtimeMs = performance.now() - started;
    updatePeak(peak);
    generationSamples.push({
      seed,
      runtimeMs,
      livingNamedCharacters: state.characters.filter((character) => character.status === 'living').length,
      clans: state.politics.clans.length,
      characterRecords: state.characters.length,
      initialEventCount: state.events.length,
      settlements: state.economy.settlements.length,
      nations: state.civics.nations.length,
      knowledgeEntries: state.civics.knowledge.length,
      knownKnowledgeEntries: state.civics.knowledge.filter((entry) => entry.status === 'known').length,
    });
  }
  const generationRuntimeMs = summarizeM6Latency(generationSamples.map((sample) => sample.runtimeMs));
  const scenarios = seeds.map((seed) => runBaselineScenario(seed, options.months, warmupMonths, registry, peak));
  const allDurations = scenarios.flatMap((scenario) => scenario.tickDurationsMs);
  const tickLatencyMs = summarizeM6Latency(allDurations);
  const invariantFailures = [
    ...scenarios.flatMap((scenario) => scenario.invariantFailures.map((problem) => `${scenario.seed}: ${problem}`)),
  ];
  const afterMemory = memorySnapshot();
  const comparison = options.m5BaselineP50Ms === undefined || options.m5BaselineP50Ms === null
    ? null
    : classifyBaselineRatio(options.m5BaselineP50Ms, tickLatencyMs.p50);
  const comparisonProvisional = scenarios.some((scenario) => scenario.monthsMeasured !== scenario.monthsRequested || scenario.rejection !== null || scenario.invariantFailures.length > 0);
  const comparisonNote = comparison === null
    ? null
    : comparisonProvisional
      ? 'PROVISIONAL: at least one seed did not complete the requested months cleanly (see scenarios[].rejection / invariantFailures); the p50 ratio is not acceptance evidence until the engine defect is fixed and the baseline is re-run.'
      : null;
  return {
    id: 'M6-PERF-01',
    seeds,
    months: options.months,
    warmupMonths,
    fixture: {
      engineVersion: M6_ENGINE_VERSION,
      schemaVersion: M6_SCHEMA_VERSION,
      eventFormatVersion: M6_EVENT_FORMAT_VERSION,
      contentPack: M6_CONTENT_PACK_VERSION,
      frozenSettlements: 6,
      initialNations: 2,
      knowledgeEntries: 12,
      initialKnownKnowledge: 4,
      initialCurrency: M6_TOTAL_CURRENCY,
      initialPopulation: totalPopulation(createM6World({ seed: seeds[0]!, registry })),
      blueprints: pack.blueprints().length,
    },
    generation: { samples: generationSamples, runtimeMs: generationRuntimeMs },
    scenarios,
    tickLatencyMs,
    memory: { baseline: baselineMemory, peak, after: afterMemory },
    runtime: runtimeDetails(),
    archiveValidationMethod: 'strict M6 world-state/history schema (createM6WorldStateSchema) + m6ArchiveEventSchema per retained event + currency total; C9 m6Archive portable validation is not present in this branch',
    comparison,
    comparisonProvisional,
    comparisonNote,
    invariantFailures,
  };
}

interface CliOptions {
  readonly seeds: readonly string[];
  readonly months: number;
  readonly warmupMonths: number;
  readonly output: string | null;
  readonly m5Baseline: string | null;
  readonly help: boolean;
}

function parseArgs(args: readonly string[]): CliOptions {
  let seeds: readonly string[] = DEFAULT_SEEDS;
  let months = DEFAULT_MONTHS;
  let warmupMonths = DEFAULT_WARMUP_MONTHS;
  let output: string | null = null;
  let m5Baseline: string | null = DEFAULT_M5_BASELINE_PATH;
  let help = false;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === '--help' || argument === '-h') help = true;
    else if (argument === '--seeds' && args[index + 1]) seeds = args[++index]!.split(',').map((seed) => seed.trim()).filter((seed) => seed.length > 0);
    else if (argument === '--months' && args[index + 1]) months = Number(args[++index]);
    else if (argument === '--warmup-months' && args[index + 1]) warmupMonths = Number(args[++index]);
    else if (argument === '--output' && args[index + 1]) output = args[++index]!;
    else if (argument === '--m5-baseline' && args[index + 1]) {
      const value = args[++index]!;
      m5Baseline = value === 'none' ? null : value;
    } else throw new Error(`Unknown or incomplete option: ${argument}`);
  }
  return { seeds, months, warmupMonths, output, m5Baseline, help };
}

export function helpText(): string {
  return [
    'Usage: npm run baseline:m6 -- --seeds m6-campaign-1 --months 12 --output artifacts/m6-scenarios/baseline/m6-performance-baseline.json',
    '       [--warmup-months <n>] [--m5-baseline <path|none>] [--help]',
    '',
    'Measures a civics-active M6 world generation, monthly engine tick latencies (p50/p95/p99/max) across',
    'fixed seeds, process memory, serialized state/event bytes and device/runtime details with the real M6 engine.',
    `Defaults: --seeds ${DEFAULT_SEEDS.join(',')} --months ${DEFAULT_MONTHS} --warmup-months ${DEFAULT_WARMUP_MONTHS}`,
    `--m5-baseline ${DEFAULT_M5_BASELINE_PATH} (auto-read when present; pass none to skip).`,
    'Gate (D33): M6 tick p50 <= 1.5x M5 baseline p50 passes; > 2.0x fails; between is a disclosed deviation.',
    'Writes JSON to --output when given; prints JSON and a human-readable summary to stdout.',
    'Exits non-zero when any monthly invariant fails or the latency gate fails.',
  ].join('\n');
}

function loadM5BaselineP50(filePath: string): { readonly p50: number; readonly source: string } | null {
  if (!existsSync(filePath)) return null;
  const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as {
    tickLatencyMs?: { p50?: unknown };
  };
  const p50 = parsed.tickLatencyMs?.p50;
  if (typeof p50 !== 'number' || !Number.isFinite(p50) || p50 <= 0) {
    throw new Error(`M5 baseline ${filePath} does not carry a positive tickLatencyMs.p50`);
  }
  return { p50, source: filePath };
}

function summaryText(report: M6PerformanceBaselineReport): string {
  const lines = [
    `M6 performance baseline (${report.id})`,
    `seeds=${report.seeds.join(',')} months=${report.months} warmup=${report.warmupMonths}`,
    `fixture: engine=${report.fixture.engineVersion} schema=${report.fixture.schemaVersion} eventFormat=${report.fixture.eventFormatVersion} content=${report.fixture.contentPack} settlements=${report.fixture.frozenSettlements} nations=${report.fixture.initialNations} knowledge=${report.fixture.initialKnownKnowledge}/${report.fixture.knowledgeEntries} blueprints=${report.fixture.blueprints}`,
    `generation ms: min=${report.generation.runtimeMs.min.toFixed(2)} p50=${report.generation.runtimeMs.p50.toFixed(2)} max=${report.generation.runtimeMs.max.toFixed(2)}`,
    ...report.scenarios.map((scenario) =>
      `tick seed=${scenario.seed} months=${scenario.monthsMeasured}/${scenario.monthsRequested} p50=${scenario.tickLatencyMs.p50.toFixed(2)}ms p95=${scenario.tickLatencyMs.p95.toFixed(2)}ms p99=${scenario.tickLatencyMs.p99.toFixed(2)}ms max=${scenario.tickLatencyMs.max.toFixed(2)}ms rejected=${scenario.rejection === null ? 'no' : `${scenario.rejection.monthIndex}:${scenario.rejection.code}`} storage(state=${scenario.storage.stateJsonBytes}B events=${scenario.storage.eventsJsonBytes}B) archiveValidated=${String(scenario.archiveValidated)} invariantFailures=${scenario.invariantFailures.length}`),
    `aggregate tick ms: p50=${report.tickLatencyMs.p50.toFixed(2)} p95=${report.tickLatencyMs.p95.toFixed(2)} p99=${report.tickLatencyMs.p99.toFixed(2)} max=${report.tickLatencyMs.max.toFixed(2)} (samples=${report.tickLatencyMs.count})`,
    `memory: heapUsed baseline=${report.memory.baseline.heapUsedBytes} peak=${report.memory.peak.heapUsedBytes} after=${report.memory.after.heapUsedBytes} bytes; rss peak=${report.memory.peak.rssBytes}`,
    `runtime: node=${report.runtime.node} platform=${report.runtime.platform} arch=${report.runtime.architecture} cpu=${report.runtime.cpuModel} x${report.runtime.logicalCpuCount}`,
    `comparison: ${report.comparison === null
      ? 'none (no M5 baseline p50 supplied/found)'
      : `M5 p50=${report.comparison.m5P50Ms.toFixed(2)}ms M6 p50=${report.comparison.m6P50Ms.toFixed(2)}ms ratio=${report.comparison.ratio.toFixed(2)}x verdict=${report.comparison.verdict}${report.comparisonProvisional ? ' (PROVISIONAL: incomplete seed run)' : ''}`}`,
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

function main(): void {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(`${helpText()}\n`);
    return;
  }
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const m5Baseline = options.m5Baseline === null ? null : loadM5BaselineP50(path.resolve(root, options.m5Baseline));
  const started = performance.now();
  const report = runM6PerformanceBaseline({
    seeds: options.seeds,
    months: options.months,
    warmupMonths: options.warmupMonths,
    m5BaselineP50Ms: m5Baseline?.p50 ?? null,
  });
  const wallRuntimeMs = performance.now() - started;
  const output = {
    ...report,
    command: `npm run baseline:m6 -- --seeds ${report.seeds.join(',')} --months ${options.months} --warmup-months ${options.warmupMonths}${options.m5Baseline === null ? ' --m5-baseline none' : ` --m5-baseline ${options.m5Baseline}`}${options.output === null ? '' : ` --output ${options.output}`}`,
    m5BaselineSource: m5Baseline?.source ?? null,
    wallRuntimeMs: Math.round(wallRuntimeMs),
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
  if (report.invariantFailures.length > 0 || report.comparison?.verdict === 'failed') process.exitCode = 1;
}

if (isEntryPoint()) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`${errorMessage(error)}\n`);
    process.exitCode = 1;
  }
}
