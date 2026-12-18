import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { createM6ContentRegistry } from '../../src/simulation/core/m6Content';
import { createM6World } from '../../src/simulation/core/m6WorldCreation';
import { classifyBaselineRatio, totalCurrency } from '../../tools/m6-harness';
import {
  runM6PerformanceBaseline,
  validateM6BaselineArchive,
  type M6PerformanceBaselineReport,
} from '../../tools/m6-performance-baseline';

const repositoryRoot = path.resolve(import.meta.dirname, '../..');
const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';

describe('M6 performance baseline contract (M6-C12 / M6-T-23)', () => {
  it('adds only the baseline:m6 and report:m6:scenarios npm scripts and keeps slow runs out of check', () => {
    const packageJson = JSON.parse(
      readFileSync(path.join(repositoryRoot, 'package.json'), 'utf8'),
    ) as { scripts: Record<string, string> };
    expect(packageJson.scripts['baseline:m6']).toBe('tsx tools/m6-performance-baseline.ts');
    expect(packageJson.scripts['report:m6:scenarios']).toBe('tsx tools/m6-scenario-report.mts');
    // Existing scripts that course through the same collision hotspot stay untouched.
    expect(packageJson.scripts['baseline:m5']).toBe('tsx tools/m5-performance-baseline.ts');
    expect(packageJson.scripts['report:m5:longrun']).toBe('tsx tools/m5-long-run-report.ts');
    expect(packageJson.scripts['golden:run']).toBe('tsx tools/golden-run.mts');
    expect(packageJson.scripts.check).not.toContain('report:m6:scenarios');
    expect(packageJson.scripts.check).not.toContain('baseline:m6');
    expect(packageJson.scripts.test).not.toContain('m6-scenario');
  });

  it('exposes CLI help for baseline:m6 with the repeatable options', () => {
    const help = execFileSync(
      npmCommand,
      ['run', 'baseline:m6', '--', '--help'],
      { cwd: repositoryRoot, encoding: 'utf8', shell: process.platform === 'win32' },
    );
    expect(help).toContain('npm run baseline:m6 --');
    expect(help).toContain('--seeds');
    expect(help).toContain('--months');
    expect(help).toContain('--output');
    expect(help).toContain('--m5-baseline');
  });

  it('measures real civics-active generation, tick latency, memory, storage bytes and runtime', () => {
    const report: M6PerformanceBaselineReport = runM6PerformanceBaseline({
      seeds: ['m6-perf-contract'],
      months: 2,
      warmupMonths: 0,
    });

    expect(report.id).toBe('M6-PERF-01');
    expect(report.seeds).toEqual(['m6-perf-contract']);
    expect(report.months).toBe(2);
    expect(report.fixture).toMatchObject({
      engineVersion: '0.8.0',
      schemaVersion: 8,
      eventFormatVersion: 6,
      contentPack: 'shinobi-m6@1.0.0',
      frozenSettlements: 6,
      initialNations: 2,
      knowledgeEntries: 12,
      initialKnownKnowledge: 4,
      initialCurrency: 144,
      initialPopulation: 6000,
      blueprints: 6,
    });
    expect(report.generation.samples).toHaveLength(1);
    expect(report.generation.samples[0]).toMatchObject({
      seed: 'm6-perf-contract',
      livingNamedCharacters: 72,
      clans: 4,
      settlements: 6,
      nations: 2,
      knowledgeEntries: 12,
      knownKnowledgeEntries: 4,
    });
    expect(report.generation.samples[0]!.runtimeMs).toBeGreaterThan(0);
    expect(report.generation.runtimeMs.p50).toBeGreaterThan(0);

    expect(report.scenarios).toHaveLength(1);
    const scenario = report.scenarios[0]!;
    expect(scenario.seed).toBe('m6-perf-contract');
    expect(scenario.monthsRequested).toBe(2);
    expect(scenario.monthsMeasured).toBe(2);
    expect(scenario.monthsCompleted).toBe(2);
    expect(scenario.rejection).toBeNull();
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
    expect(scenario.storage.portableArchiveBytes).toBeNull();
    expect(scenario.storage.portableArchiveOutcome).toBe('unavailable_m6_archive_not_in_branch');
    expect(scenario.archiveValidated).toBe(true);
    expect(scenario.invariantFailures).toEqual([]);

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
    expect(report.comparison).toBeNull();
  }, 120_000);

  it('classifies the M6-vs-M5 p50 ratio into pass / disclosed deviation / fail with strict boundaries', () => {
    expect(classifyBaselineRatio(100, 150)).toMatchObject({ ratio: 1.5, verdict: 'passed' });
    expect(classifyBaselineRatio(100, 150.01)).toMatchObject({ verdict: 'disclosed_deviation' });
    expect(classifyBaselineRatio(100, 200)).toMatchObject({ ratio: 2, verdict: 'disclosed_deviation' });
    expect(classifyBaselineRatio(100, 200.01)).toMatchObject({ verdict: 'failed' });
    expect(classifyBaselineRatio(250, 100).verdict).toBe('passed');
    expect(() => classifyBaselineRatio(0, 100)).toThrow(/M5 baseline p50/);
    expect(() => classifyBaselineRatio(Number.NaN, 100)).toThrow(/M5 baseline p50/);
    expect(() => classifyBaselineRatio(100, -1)).toThrow(/M6 baseline p50/);
  });

  it('embeds the comparison verdict when an M5 baseline p50 is supplied', () => {
    const report = runM6PerformanceBaseline({
      seeds: ['m6-perf-contract'],
      months: 1,
      warmupMonths: 0,
      m5BaselineP50Ms: 0.001,
    });
    expect(report.comparison).not.toBeNull();
    expect(report.comparison!.m5P50Ms).toBe(0.001);
    expect(report.comparison!.ratio).toBeGreaterThan(1);
    expect(['passed', 'disclosed_deviation', 'failed']).toContain(report.comparison!.verdict);
  }, 60_000);

  it('validateM6BaselineArchive detects a tampered currency total instead of reporting archiveValidated', () => {
    const registry = createM6ContentRegistry();
    const state = createM6World({ seed: 'm6-baseline-archive', registry });
    expect(validateM6BaselineArchive(state)).toEqual([]);
    const tampered = structuredClone(state);
    const currencyAccount = tampered.economy.accounts.find((account) => account.resourceId === 'shinobi-m3:resource-currency')!;
    currencyAccount.balance += 1;
    expect(totalCurrency(tampered)).not.toBe(144);
    const problems = validateM6BaselineArchive(tampered);
    expect(problems.length).toBeGreaterThan(0);
  });
});
