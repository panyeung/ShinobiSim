import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { runM5PerformanceBaseline } from '../../tools/m5-performance-baseline';

const repositoryRoot = path.resolve(import.meta.dirname, '../..');
const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';

describe('M5 performance baseline', () => {
  it('[M5-T-17] adds the documented npm scripts without changing existing scripts', () => {
    const packageJson = JSON.parse(
      readFileSync(path.join(repositoryRoot, 'package.json'), 'utf8'),
    ) as { scripts: Record<string, string> };
    expect(packageJson.scripts['baseline:m5']).toBe('tsx tools/m5-performance-baseline.ts');
    expect(packageJson.scripts['report:m5:longrun']).toBe('tsx tools/m5-long-run-report.ts');
  });

  it('[M5-T-17] exposes CLI help for the repeatable baseline command', () => {
    const help = execFileSync(
      npmCommand,
      ['run', 'baseline:m5', '--', '--help'],
      { cwd: repositoryRoot, encoding: 'utf8', shell: process.platform === 'win32' },
    );
    expect(help).toContain('npm run baseline:m5 --');
    expect(help).toContain('--seeds');
    expect(help).toContain('--months');
    expect(help).toContain('--output');
  });

  it('[M5-T-17] records real generation, tick latency, memory, storage and runtime measurements', () => {
    const report = runM5PerformanceBaseline({
      seeds: ['m5-perf-contract'],
      months: 2,
      warmupMonths: 0,
      highLoadSeed: null,
    });

    expect(report.id).toBe('M5-PERF-01');
    expect(report.seeds).toEqual(['m5-perf-contract']);
    expect(report.months).toBe(2);
    expect(report.fixture).toMatchObject({ livingNamedCharacters: 72, clans: 4 });
    expect(report.generation.samples).toHaveLength(1);
    expect(report.generation.samples[0]).toMatchObject({
      seed: 'm5-perf-contract',
      livingNamedCharacters: 72,
      clans: 4,
    });
    expect(report.generation.samples[0]!.runtimeMs).toBeGreaterThan(0);
    expect(report.generation.runtimeMs.p50).toBeGreaterThan(0);

    expect(report.scenarios).toHaveLength(1);
    const scenario = report.scenarios[0]!;
    expect(scenario.seed).toBe('m5-perf-contract');
    expect(scenario.monthsRequested).toBe(2);
    expect(scenario.monthsCompleted).toBe(2);
    expect(scenario.tickDurationsMs).toHaveLength(2);
    expect(scenario.tickLatencyMs.count).toBe(2);
    expect(scenario.tickLatencyMs.p50).toBeGreaterThan(0);
    expect(scenario.tickLatencyMs.p99).toBeGreaterThanOrEqual(scenario.tickLatencyMs.p95);
    expect(scenario.tickLatencyMs.p95).toBeGreaterThanOrEqual(scenario.tickLatencyMs.p50);
    expect(scenario.tickLatencyMs.max).toBeGreaterThanOrEqual(scenario.tickLatencyMs.p99);
    expect(scenario.finalStateHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(scenario.storage.stateJsonBytes).toBeGreaterThan(0);
    expect(scenario.storage.eventsJsonBytes).toBeGreaterThan(0);
    expect(scenario.storage.archiveEventCount).toBeGreaterThan(0);
    expect(scenario.archiveValidated).toBe(true);

    expect(report.tickLatencyMs.count).toBe(2);
    expect(report.tickLatencyMs.p50).toBeGreaterThan(0);
    expect(report.memory.baseline.heapUsedBytes).toBeGreaterThan(0);
    expect(report.memory.peak.rssBytes).toBeGreaterThan(0);
    expect(report.memory.after.heapUsedBytes).toBeGreaterThan(0);
    expect(report.runtime.node).toBe(process.version);
    expect(report.runtime.platform).toBe(process.platform);
    expect(report.runtime.cpuModel.length).toBeGreaterThan(0);
    expect(report.runtime.logicalCpuCount).toBeGreaterThan(0);
    expect(report.invariantFailures).toEqual([]);
  }, 60_000);

  it('[M5-T-17] measures the higher-load living roster up to the 128-character cap', () => {
    const report = runM5PerformanceBaseline({
      seeds: ['m5-perf-high-load-contract'],
      months: 1,
      warmupMonths: 0,
      highLoadSeed: 'm5-perf-high-load-contract',
      highLoadMonths: 1,
    });

    expect(report.highLoad).not.toBeNull();
    expect(report.highLoad).toMatchObject({
      seed: 'm5-perf-high-load-contract',
      targetLivingCharacters: 128,
      rosterLivingCharacters: 128,
      birthsCreated: 56,
      monthsRequested: 1,
      monthsMeasured: 1,
    });
    expect(report.highLoad!.tickDurationsMs).toHaveLength(1);
    expect(report.highLoad!.tickLatencyMs.p50).toBeGreaterThan(0);
    expect(report.highLoad!.archiveValidated).toBe(true);
    expect(report.highLoad!.storage.eventsJsonBytes).toBeGreaterThan(0);
    expect(report.highLoad!.invariantFailures).toEqual([]);
    expect(report.invariantFailures).toEqual([]);
  }, 120_000);
});
