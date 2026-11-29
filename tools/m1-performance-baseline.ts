import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, freemem, hostname, platform, release, totalmem } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createM1PerformanceWorld } from '../tests/fixtures/m1Content';
import { createArchive, serializeArchive } from '../src/persistence/archive';
import { executeCommand } from '../src/simulation/core/engine';
import { hashWorldState } from '../src/simulation/core/state';
import type { WorldState } from '../src/simulation/core/types';

type Options = { seed: string; output: string; help: boolean };

function parseArgs(args: string[]): Options {
  let seed = 'm1-perf-fixed';
  let output = 'artifacts/m1/performance-baseline.json';
  let help = false;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === '--help' || argument === '-h') help = true;
    else if (argument === '--seed' && args[index + 1]) seed = args[++index]!;
    else if (argument === '--output' && args[index + 1]) output = args[++index]!;
    else throw new Error(`Unknown or incomplete option: ${argument}`);
  }
  return { seed, output, help };
}

function helpText(): string {
  return [
    'Usage: npm run baseline:m1 -- --seed m1-perf-fixed --output artifacts/m1/performance-baseline.json',
    'Measures 20 warm-up and 200 measured one-month ticks on the 32-character, 16-location, 64-edge fixture.',
    'Records raw tick milliseconds, Node heap/RSS samples, archive bytes, legacy backup bytes and environment metadata.',
  ].join('\n');
}

function percentile(sorted: number[], fraction: number): number {
  return sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)] ?? 0;
}

function advanceOneMonth(state: WorldState, tick: number): WorldState {
  const outcome = executeCommand(state, {
    commandId: `m1-perf-${tick.toString().padStart(3, '0')}`,
    actorId: state.controllerId,
    expectedRevision: state.revision,
    kind: 'advance',
    payload: { months: 1, interruptionPolicy: 'none' },
  });
  if (outcome.result.status !== 'applied') {
    throw new Error(`PERF tick ${tick} failed: ${outcome.result.status}`);
  }
  return outcome.state;
}

function main(): void {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(`${helpText()}\n`);
    return;
  }

  const state = createM1PerformanceWorld(options.seed);
  if ((state as unknown as { characters?: unknown[] }).characters?.length !== 32) {
    throw new Error('PERF fixture dimensions mismatch: expected 32 characters, 16 locations, 64 edges');
  }

  const memoryBefore = process.memoryUsage();
  let peakHeapUsedBytes = memoryBefore.heapUsed;
  let peakRssBytes = memoryBefore.rss;
  let current = state;
  for (let tick = 1; tick <= 20; tick += 1) {
    current = advanceOneMonth(current, tick);
    const memory = process.memoryUsage();
    peakHeapUsedBytes = Math.max(peakHeapUsedBytes, memory.heapUsed);
    peakRssBytes = Math.max(peakRssBytes, memory.rss);
  }

  const tickDurationsMs: number[] = [];
  const heapSamplesBytes: number[] = [];
  const rssSamplesBytes: number[] = [];
  for (let tick = 21; tick <= 220; tick += 1) {
    const start = performance.now();
    current = advanceOneMonth(current, tick);
    tickDurationsMs.push(performance.now() - start);
    const memory = process.memoryUsage();
    heapSamplesBytes.push(memory.heapUsed);
    rssSamplesBytes.push(memory.rss);
    peakHeapUsedBytes = Math.max(peakHeapUsedBytes, memory.heapUsed);
    peakRssBytes = Math.max(peakRssBytes, memory.rss);
  }

  const sortedDurations = [...tickDurationsMs].sort((a, b) => a - b);
  const archiveText = serializeArchive(createArchive(current, Date.now()));
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const legacyBackupBytes = readFileSync(
    path.join(repoRoot, 'tests/fixtures/m0-v1-save.json'),
  ).byteLength;
  const argsText = `npm run baseline:m1 -- --seed ${options.seed} --output ${options.output}`;
  const output = {
    id: 'M1-PERF-01',
    command: argsText,
    commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim(),
    timestamp: new Date().toISOString(),
    seed: options.seed,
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
    fixture: { characters: 32, locations: 16, directedEdges: 64, warmupTicks: 20, measuredTicks: 200 },
    result: {
      finalRevision: current.revision,
      finalMonthIndex: current.clock.monthIndex,
      finalStateHash: hashWorldState(current),
      tickDurationMs: {
        p50: percentile(sortedDurations, 0.5),
        p95: percentile(sortedDurations, 0.95),
        raw: tickDurationsMs,
      },
      processMemoryBytes: {
        heapBaseline: memoryBefore.heapUsed,
        heapPeak: peakHeapUsedBytes,
        heapDelta: peakHeapUsedBytes - memoryBefore.heapUsed,
        heapSamples: heapSamplesBytes,
        rssBaseline: memoryBefore.rss,
        rssPeak: peakRssBytes,
        rssDelta: peakRssBytes - memoryBefore.rss,
        rssSamples: rssSamplesBytes,
      },
      serializedM1ArchiveBytes: Buffer.byteLength(archiveText, 'utf8'),
      m0BackupBytes: legacyBackupBytes,
      threeCheckpointsPlusBackupEstimateBytes:
        Buffer.byteLength(archiveText, 'utf8') * 3 + legacyBackupBytes,
    },
  };

  const outputPath = path.resolve(repoRoot, options.output);
  mkdirSync(path.dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ output: options.output, finalStateHash: output.result.finalStateHash, samples: tickDurationsMs.length })}\n`);
}

try {
  main();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
