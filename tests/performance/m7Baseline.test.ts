import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { createM7ContentRegistry } from '../../src/simulation/core/m7Content';
import { createM7World } from '../../src/simulation/core/m7WorldCreation';
import type { M7WorldState } from '../../src/simulation/core/m7Types';
import {
  classifyM7BaselineRatio,
  runM7PerformanceBaseline,
  validateM7BaselineArchive,
  type M7PerformanceBaselineReport,
} from '../../tools/m7-performance-baseline';

const repositoryRoot = path.resolve(import.meta.dirname, '../..');
const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const CURRENCY = 'shinobi-m3:resource-currency';

describe('M7 performance baseline contract (M7-C13 / M7-T-25)', () => {
  it('adds only the baseline:m7 and report:m7:scenarios npm scripts and keeps slow runs out of check', () => {
    const packageJson = JSON.parse(
      readFileSync(path.join(repositoryRoot, 'package.json'), 'utf8'),
    ) as { scripts: Record<string, string> };
    expect(packageJson.scripts['baseline:m7']).toBe('tsx tools/m7-performance-baseline.ts');
    expect(packageJson.scripts['report:m7:scenarios']).toBe('tsx tools/m7-scenario-report.mts');
    expect(packageJson.scripts['baseline:m6']).toBe('tsx tools/m6-performance-baseline.ts');
    expect(packageJson.scripts['report:m6:scenarios']).toBe('tsx tools/m6-scenario-report.mts');
    expect(packageJson.scripts.check).not.toContain('baseline:m7');
    expect(packageJson.scripts.check).not.toContain('report:m7:scenarios');
    expect(packageJson.scripts.test).not.toContain('m7-scenario');
  });

  it('exposes CLI help for baseline:m7 with the repeatable options', () => {
    const help = execFileSync(
      npmCommand,
      ['run', 'baseline:m7', '--', '--help'],
      { cwd: repositoryRoot, encoding: 'utf8', shell: process.platform === 'win32' },
    );
    expect(help).toContain('npm run baseline:m7 --');
    expect(help).toContain('--seeds');
    expect(help).toContain('--months');
    expect(help).toContain('--output');
    expect(help).toContain('--m6-baseline');
  });

  it('measures real supernatural-active generation, tick latency, memory, storage bytes, runtime and staged coverage', () => {
    const report: M7PerformanceBaselineReport = runM7PerformanceBaseline({
      seeds: ['m7-perf-contract'],
      months: 2,
      warmupMonths: 0,
    });

    expect(report.id).toBe('M7-PERF-01');
    expect(report.seeds).toEqual(['m7-perf-contract']);
    expect(report.months).toBe(2);
    expect(report.fixture).toMatchObject({
      engineVersion: '0.9.0',
      schemaVersion: 9,
      eventFormatVersion: 7,
      contentPack: 'shinobi-m7@1.0.0',
      ruins: 4,
      artifacts: 8,
      creatures: 4,
      realms: 4,
      pactRules: 4,
      breakthroughPaths: 3,
      initialCurrency: 144,
      initialPopulation: 6000,
    });
    expect(report.fixture.baselineSeedFixture.seed).toBe('m7-perf-contract');
    expect(report.fixture.baselineSeedFixture.setupNotes.length).toBeGreaterThanOrEqual(4);
    expect(report.fixture.baselineSeedFixture.preflightCommand).toMatchObject({ status: 'applied' });
    expect(report.fixture.baselineSeedFixture.preflightCommand.eventTypes).toContain('ruin_explored');

    expect(report.generation.samples).toHaveLength(1);
    expect(report.generation.samples[0]).toMatchObject({
      seed: 'm7-perf-contract',
      livingNamedCharacters: 72,
      clans: 4,
      settlements: 6,
      nations: 2,
      knowledgeEntries: 12,
      knownKnowledgeEntries: 4,
      ruins: 4,
      artifacts: 4,
      creatures: 4,
      realms: 4,
      pacts: 0,
      awakenedRecords: 0,
    });
    expect(report.generation.samples[0]!.runtimeMs).toBeGreaterThan(0);
    expect(report.generation.runtimeMs.p50).toBeGreaterThan(0);

    expect(report.scenarios).toHaveLength(1);
    const scenario = report.scenarios[0]!;
    expect(scenario.seed).toBe('m7-perf-contract');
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
    expect(scenario.storage.portableArchiveOutcome).toBe('unavailable_m7_archive_not_in_branch');
    expect(scenario.archiveValidated).toBe(true);
    expect(scenario.invariantFailures).toEqual([]);
    expect(scenario.coverage).toMatchObject({
      exploration: true,
      pact: true,
      realmTrial: true,
      awakened: true,
      counts: {
        activePactsAtStart: 1,
        awakenedActiveAtStart: 1,
      },
    });
    expect(scenario.coverage.counts.ruinExploredEvents).toBeGreaterThanOrEqual(1);
    expect(scenario.coverage.counts.realmTrialResolvedEvents + scenario.coverage.counts.realmTrappedEvents).toBeGreaterThanOrEqual(1);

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

  it('classifies the M6-vs-M7 p50 ratio into pass / disclosed deviation / fail with strict boundaries', () => {
    expect(classifyM7BaselineRatio(100, 150)).toMatchObject({ ratio: 1.5, verdict: 'passed', m6P50Ms: 100, m7P50Ms: 150 });
    expect(classifyM7BaselineRatio(100, 150.01)).toMatchObject({ verdict: 'disclosed_deviation' });
    expect(classifyM7BaselineRatio(100, 200)).toMatchObject({ ratio: 2, verdict: 'disclosed_deviation' });
    expect(classifyM7BaselineRatio(100, 200.01)).toMatchObject({ verdict: 'failed' });
    expect(classifyM7BaselineRatio(250, 100).verdict).toBe('passed');
    expect(() => classifyM7BaselineRatio(0, 100)).toThrow(/M6 baseline p50/);
    expect(() => classifyM7BaselineRatio(Number.NaN, 100)).toThrow(/M6 baseline p50/);
    expect(() => classifyM7BaselineRatio(100, -1)).toThrow(/M7 baseline p50/);
  });

  it('property: ratio classification uses the D33 1.5x/2.0x boundaries monotonically across generated positive inputs', () => {
    const positive = fc.double({ min: 1e-3, max: 1e6, noNaN: true, noDefaultInfinity: true });
    fc.assert(fc.property(
      positive,
      fc.double({ min: 0.001, max: 4, noNaN: true, noDefaultInfinity: true }),
      fc.double({ min: 0.0001, max: 1, noNaN: true, noDefaultInfinity: true }),
      (m6P50, factor, deltaFactor) => {
        const m7P50 = m6P50 * factor;
        const comparison = classifyM7BaselineRatio(m6P50, m7P50);
        const ratio = m7P50 / m6P50;
        const expectedVerdict = ratio <= 1.5 ? 'passed' : ratio > 2 ? 'failed' : 'disclosed_deviation';
        if (comparison.verdict !== expectedVerdict) return false;
        if (comparison.m6P50Ms !== m6P50 || comparison.m7P50Ms !== m7P50) return false;
        if (Math.abs(comparison.ratio - ratio) > 1e-9) return false;
        const bigger = classifyM7BaselineRatio(m6P50, m6P50 * (factor + deltaFactor));
        const rank = { passed: 0, disclosed_deviation: 1, failed: 2 } as const;
        return rank[bigger.verdict] >= rank[comparison.verdict];
      },
    ), { numRuns: 50, seed: 20261219 });
  });

  it('embeds the comparison verdict with both M6 and M7 p50 values when an M6 baseline p50 is supplied', () => {
    const report = runM7PerformanceBaseline({
      seeds: ['m7-perf-contract'],
      months: 1,
      warmupMonths: 0,
      m6BaselineP50Ms: 0.001,
    });
    expect(report.comparison).not.toBeNull();
    expect(report.comparison!.m6P50Ms).toBe(0.001);
    expect(report.comparison!.m7P50Ms).toBe(report.tickLatencyMs.p50);
    expect(report.comparison!.ratio).toBeGreaterThan(1);
    expect(report.comparison!.thresholdPassRatio).toBe(1.5);
    expect(report.comparison!.thresholdFailRatio).toBe(2);
    expect(['passed', 'disclosed_deviation', 'failed']).toContain(report.comparison!.verdict);
  }, 60_000);

  it('validateM7BaselineArchive detects a tampered currency total instead of reporting archiveValidated', () => {
    const registry = createM7ContentRegistry();
    const state = createM7World({ seed: 'm7-baseline-archive', registry });
    expect(validateM7BaselineArchive(state)).toEqual([]);
    const tampered = structuredClone(state) as M7WorldState;
    tampered.economy.accounts.find((account) => account.resourceId === CURRENCY)!.balance += 1;
    const problems = validateM7BaselineArchive(tampered);
    expect(problems.length).toBeGreaterThan(0);
  });

  it('property: any positive currency tamper is detected across generated inputs', () => {
    const registry = createM7ContentRegistry();
    const base = createM7World({ seed: 'm7-baseline-archive', registry });
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 500 }),
      fc.constantFrom<'currency' | 'casualties'>('currency', 'casualties'),
      (delta, kind) => {
        const draft = structuredClone(base) as M7WorldState;
        if (kind === 'currency') {
          draft.economy.accounts.find((account) => account.resourceId === CURRENCY)!.balance += delta;
        } else {
          draft.civics.casualtiesTotal += delta;
        }
        const problems = validateM7BaselineArchive(draft);
        return problems.length > 0;
      },
    ), { numRuns: 5, seed: 20261219 });
  }, 60_000);
});
