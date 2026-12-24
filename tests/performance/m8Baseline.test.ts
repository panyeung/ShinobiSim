import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { createM8ContentRegistry } from '../../src/simulation/core/m8Content';
import { hashM8WorldState } from '../../src/simulation/core/m8State';
import { createM8World } from '../../src/simulation/core/m8WorldCreation';
import type { M8WorldState } from '../../src/simulation/core/m8Types';
import {
  classifyM8BaselineRatio,
  helpText,
  parseM8BaselineArgs,
  runM8PerformanceBaseline,
  validateM8BaselineArchive,
  type M8PerformanceBaselineReport,
} from '../../tools/m8-performance-baseline';

const repositoryRoot = path.resolve(import.meta.dirname, '../..');
const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const CURRENCY = 'shinobi-m3:resource-currency';

describe('M8 performance baseline contract (M8-C10 / M8-T-23 / D33)', () => {
  it('adds only baseline:m8 outside npm run check', () => {
    const packageJson = JSON.parse(readFileSync(path.join(repositoryRoot, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(packageJson.scripts['baseline:m8']).toBe('tsx tools/m8-performance-baseline.ts');
    expect(packageJson.scripts.check).not.toContain('baseline:m8');
    expect(packageJson.scripts.test).not.toContain('m8-performance-baseline');
  });

  it('exposes CLI help for baseline:m8 with the repeatable options', () => {
    const help = execFileSync(
      npmCommand,
      ['run', '--silent', 'baseline:m8', '--', '--help'],
      { cwd: repositoryRoot, encoding: 'utf8', shell: process.platform === 'win32' },
    );
    expect(help).toContain('npm run baseline:m8 --');
    expect(help).toContain('--seeds');
    expect(help).toContain('--months');
    expect(help).toContain('--output');
    expect(help).toContain('--m7-baseline');
    expect(help).toContain(helpText());
  });

  it('parses CLI options and rejects unknown or malformed values', () => {
    expect(parseM8BaselineArgs(['--seeds', 'a,b', '--months', '2', '--m7-baseline', 'none'])).toMatchObject({
      seeds: ['a', 'b'], months: 2, m7Baseline: null, help: false,
    });
    expect(parseM8BaselineArgs(['--help']).help).toBe(true);
    expect(() => parseM8BaselineArgs(['--unknown'])).toThrow(/Unknown/);
    expect(() => parseM8BaselineArgs(['--months', '0'])).toThrow();
  });

  it('measures real M8 generation, tick latency, memory, storage, runtime and archive validity on a bounded run', async () => {
    const report: M8PerformanceBaselineReport = await runM8PerformanceBaseline({
      seeds: ['m8-perf-contract'],
      months: 2,
      warmupMonths: 0,
      featureSuite: { prehistoryMonths: [], legendsWorldMonths: [], snapshotBranch: false },
      exportScaleReportPath: null,
    });
    expect(report.id).toBe('M8-PERF-01');
    expect(report.seeds).toEqual(['m8-perf-contract']);
    expect(report.months).toBe(2);
    expect(report.fixture).toMatchObject({
      engineVersion: '0.10.0',
      schemaVersion: 10,
      eventFormatVersion: 8,
      contentPack: 'shinobi-m8@1.0.0',
      initialCurrency: 144,
      initialPopulation: 6000,
    });
    expect(report.generation.samples).toHaveLength(1);
    expect(report.generation.samples[0]!.runtimeMs).toBeGreaterThan(0);
    expect(report.generation.runtimeMs.p50).toBeGreaterThan(0);
    expect(report.scenarios).toHaveLength(1);
    const scenario = report.scenarios[0]!;
    expect(scenario.seed).toBe('m8-perf-contract');
    expect(scenario.monthsRequested).toBe(2);
    expect(scenario.monthsMeasured).toBe(2);
    expect(scenario.rejection).toBeNull();
    expect(scenario.tickDurationsMs).toHaveLength(2);
    expect(scenario.tickLatencyMs.count).toBe(2);
    expect(scenario.tickLatencyMs.p50).toBeGreaterThan(0);
    expect(scenario.tickLatencyMs.p99).toBeGreaterThanOrEqual(scenario.tickLatencyMs.p95);
    expect(scenario.finalStateHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(scenario.storage.stateJsonBytes).toBeGreaterThan(0);
    expect(scenario.storage.eventsJsonBytes).toBeGreaterThan(0);
    expect(scenario.archiveValidated).toBe(true);
    expect(scenario.invariantFailures).toEqual([]);
    expect(report.tickLatencyMs.count).toBe(2);
    expect(report.memory.peak.heapUsedBytes).toBeGreaterThan(0);
    expect(report.runtime.node).toBe(process.version);
    expect(report.invariantFailures).toEqual([]);
    expect(report.comparison).toBeNull();
    expect(report.comparisonProvisional).toBe(false);
    expect(report.featureTimings.prehistory).toEqual([]);
    expect(report.featureTimings.legends).toEqual([]);
    expect(report.featureTimings.snapshotBranch).toBeNull();
    expect(report.featureTimings.exportScale).toBeNull();
  }, 120_000);

  it('classifies the M7-vs-M8 p50 ratio with D33 strict boundaries (property)', () => {
    expect(classifyM8BaselineRatio(100, 150)).toMatchObject({ ratio: 1.5, verdict: 'passed' });
    expect(classifyM8BaselineRatio(100, 150.01)).toMatchObject({ verdict: 'disclosed_deviation' });
    expect(classifyM8BaselineRatio(100, 200)).toMatchObject({ ratio: 2, verdict: 'disclosed_deviation' });
    expect(classifyM8BaselineRatio(100, 200.01)).toMatchObject({ verdict: 'failed' });
    expect(() => classifyM8BaselineRatio(0, 100)).toThrow(/M7 baseline p50/);
    expect(() => classifyM8BaselineRatio(100, Number.NaN)).toThrow(/M8 baseline p50/);

    const positive = fc.double({ min: 1e-3, max: 1e6, noNaN: true, noDefaultInfinity: true });
    fc.assert(fc.property(
      positive,
      fc.double({ min: 0.001, max: 4, noNaN: true, noDefaultInfinity: true }),
      (m7P50, factor) => {
        const m8P50 = m7P50 * factor;
        const comparison = classifyM8BaselineRatio(m7P50, m8P50);
        const ratio = m8P50 / m7P50;
        const expected = ratio <= 1.5 ? 'passed' : ratio > 2 ? 'failed' : 'disclosed_deviation';
        return comparison.m7P50Ms === m7P50
          && comparison.m8P50Ms === m8P50
          && comparison.ratio === ratio
          && comparison.thresholdPassRatio === 1.5
          && comparison.thresholdFailRatio === 2
          && comparison.verdict === expected;
      },
    ), { numRuns: 60, seed: 20261223 });
  });

  it('embeds comparison verdict when an M7 baseline p50 is supplied', async () => {
    const report = await runM8PerformanceBaseline({
      seeds: ['m8-perf-compare'],
      months: 1,
      warmupMonths: 0,
      m7BaselineP50Ms: 0.001,
      featureSuite: { prehistoryMonths: [], legendsWorldMonths: [], snapshotBranch: false },
      exportScaleReportPath: null,
    });
    expect(report.comparison).not.toBeNull();
    expect(report.comparison!.m7P50Ms).toBe(0.001);
    expect(report.comparison!.m8P50Ms).toBe(report.tickLatencyMs.p50);
    expect(['passed', 'disclosed_deviation', 'failed']).toContain(report.comparison!.verdict);
  }, 120_000);

  it('validateM8BaselineArchive detects tampered conservation and accepts a fresh M8 world', () => {
    const registry = createM8ContentRegistry();
    const state = createM8World({ seed: 'm8-baseline-archive', registry });
    expect(validateM8BaselineArchive(state)).toEqual([]);
    const tampered = structuredClone(state) as M8WorldState;
    tampered.economy.accounts.find((account) => account.resourceId === CURRENCY)!.balance += 1;
    expect(validateM8BaselineArchive(tampered).length).toBeGreaterThan(0);
    expect(hashM8WorldState(state)).toMatch(/^sha256:[a-f0-9]{64}$/);
  });
});
