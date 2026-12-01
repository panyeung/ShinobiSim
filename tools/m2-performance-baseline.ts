import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus, freemem, hostname, platform, release, totalmem } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createM1PerformanceWorld } from '../tests/fixtures/m1Content';
import {
  ArchiveError,
  MAX_ARCHIVE_BYTES,
  OBJECTIVE_ARCHIVE_FORMAT_VERSION,
  createArchive,
  portableHistoryChecksum,
  serializePortableArchive,
  validatePortableHistory,
  type PortableArchive,
} from '../src/persistence/archive';
import { executeCommand } from '../src/simulation/core/engine';
import { checkWorldInvariants } from '../src/simulation/core/invariants';
import { findContentRegistry } from '../src/simulation/core/registry';
import { hashWorldState } from '../src/simulation/core/state';
import type { WorldEvent, WorldState } from '../src/simulation/core/types';

type Options = { seed: string; months: number; output: string };
type BaselineOptions = Pick<Options, 'seed' | 'months'>;

function percentile(values: readonly number[], fraction: number): number {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)] ?? 0;
}

function advance(state: WorldState, commandId: string): { state: WorldState; events: WorldEvent[] } {
  const outcome = executeCommand(state, {
    commandId,
    actorId: state.controllerId,
    expectedRevision: state.revision,
    kind: 'advance',
    payload: { months: 1, interruptionPolicy: 'none' },
  });
  if (outcome.result.status !== 'applied') {
    throw new Error(`M2-PERF tick ${commandId} failed: ${outcome.result.status}`);
  }
  return { state: outcome.state, events: outcome.result.events };
}

export function runM2PerformanceBaseline({ seed, months }: BaselineOptions) {
  if (!seed.trim()) throw new Error('M2-PERF seed must not be empty');
  if (!Number.isInteger(months) || months < 1 || months > 1800) {
    throw new Error('M2-PERF months must be an integer from 1 through 1800');
  }

  let state = createM1PerformanceWorld(seed);
  const content = findContentRegistry(state.content.hash)?.m1Content();
  if (!content || state.characters.length !== 32 || content.locations.length !== 16 || content.routeEdges.length !== 64) {
    throw new Error('M2-PERF fixture dimensions must be 32 characters, 16 locations and 64 route edges');
  }
  const initialMemory = process.memoryUsage();
  let peakHeapUsedBytes = initialMemory.heapUsed;
  let peakRssBytes = initialMemory.rss;
  let peakLivingCharacters = state.characters.filter((character) => character.status === 'living').length;
  const events = [...state.events];
  const tickDurationsMs: number[] = [];
  const invariantFailures: string[] = [];
  const generationStarted = performance.now();

  for (let month = 1; month <= months; month += 1) {
    const started = performance.now();
    const result = advance(state, `m2-perf-${month.toString().padStart(4, '0')}`);
    tickDurationsMs.push(performance.now() - started);
    state = result.state;
    events.push(...result.events);
    invariantFailures.push(...checkWorldInvariants(state).map((issue) => `month ${month}: ${issue}`));
    peakLivingCharacters = Math.max(peakLivingCharacters, state.characters.filter((character) => character.status === 'living').length);
    const memory = process.memoryUsage();
    peakHeapUsedBytes = Math.max(peakHeapUsedBytes, memory.heapUsed);
    peakRssBytes = Math.max(peakRssBytes, memory.rss);
  }
  const generationRuntimeMs = performance.now() - generationStarted;

  const baseArchive = createArchive(state, 1_700_000_000_000);
  validatePortableHistory(baseArchive.state, events);
  const historyBody = {
    formatVersion: OBJECTIVE_ARCHIVE_FORMAT_VERSION,
    archiveFloorSequence: state.archiveFloorSequence,
    headSequence: state.eventSequence,
    legacyEventsUnavailable: state.legacyEventsUnavailable,
    events,
  };
  const portable: PortableArchive = {
    ...baseArchive,
    objectiveHistory: { ...historyBody, checksum: portableHistoryChecksum(historyBody) },
  };
  const portableJson = JSON.stringify(portable);
  const portableExportBytes = Buffer.byteLength(portableJson, 'utf8');
  let portableExportOutcome: 'exported' | 'EXPORT_TOO_LARGE';
  try {
    const serialized = serializePortableArchive(portable);
    if (Buffer.byteLength(serialized, 'utf8') !== portableExportBytes) {
      throw new Error('M2-PERF portable export byte measurement differs from serialized output');
    }
    portableExportOutcome = 'exported';
  } catch (error) {
    if (error instanceof ArchiveError && error.code === 'EXPORT_TOO_LARGE') portableExportOutcome = 'EXPORT_TOO_LARGE';
    else throw error;
  }

  return {
    id: 'M2-PERF-01',
    seed,
    monthsRequested: months,
    monthsCompleted: state.clock.monthIndex,
    generationRuntimeMs,
    fixture: { characters: 32, locations: 16, routeEdges: 64 },
    tickDurationsMs,
    p50TickMs: percentile(tickDurationsMs, 0.5),
    p95TickMs: percentile(tickDurationsMs, 0.95),
    initialHeapUsedBytes: initialMemory.heapUsed,
    peakHeapUsedBytes,
    peakRssBytes,
    peakLivingCharacters,
    archiveEventCount: events.length,
    eventArchiveBytes: Buffer.byteLength(JSON.stringify(events), 'utf8'),
    portableExportBytes,
    portableExportLimitBytes: MAX_ARCHIVE_BYTES,
    portableExportOutcome,
    finalStateHash: hashWorldState(state),
    invariantFailures,
    runtime: {
      node: process.version,
      platform: platform(),
      osRelease: release(),
      hostname: hostname(),
      cpu: cpus()[0]?.model ?? 'unknown',
      logicalCpuCount: cpus().length,
      totalMemoryBytes: totalmem(),
      freeMemoryBytesAtStart: freemem(),
    },
  };
}

function parseArgs(args: string[]): Options {
  let seed = 'm2-perf-fixed';
  let months = 1800;
  let output = 'artifacts/m2/performance-baseline.json';
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === '--seed' && args[index + 1]) seed = args[++index]!;
    else if (argument === '--months' && args[index + 1]) months = Number(args[++index]);
    else if (argument === '--output' && args[index + 1]) output = args[++index]!;
    else if (argument === '--help' || argument === '-h') {
      process.stdout.write('Usage: npm run baseline:m2 -- --seed m2-perf-fixed --months 1800 --output artifacts/m2/performance-baseline.json\n');
      process.exit(0);
    } else throw new Error(`Unknown or incomplete option: ${argument}`);
  }
  if (!Number.isInteger(months) || months < 1 || months > 1800) throw new Error('--months must be an integer from 1 through 1800');
  if (!seed.trim()) throw new Error('--seed must not be empty');
  return { seed, months, output };
}

function main(): void {
  const options = parseArgs(process.argv.slice(2));
  const report = runM2PerformanceBaseline(options);
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const output = {
    ...report,
    command: `npm run baseline:m2 -- --seed ${options.seed} --months ${options.months} --output ${options.output}`,
    measuredHead: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    measuredWorktreeClean: execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).trim().length === 0,
    timestamp: new Date().toISOString(),
  };
  const outputPath = path.resolve(root, options.output);
  mkdirSync(path.dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`);
  process.stdout.write(JSON.stringify({ output: options.output, months: report.monthsCompleted, finalStateHash: report.finalStateHash, portableExportBytes: report.portableExportBytes, portableExportOutcome: report.portableExportOutcome }) + '\n');
  if (report.invariantFailures.length > 0) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
