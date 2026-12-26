import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { resolveM9ModSet } from '../../src/modding/m9ModResolution';
import { createM9ContentRegistry } from '../../src/simulation/core/m9Content';
import { createM9World } from '../../src/simulation/core/m9WorldCreation';
import type { M9WorldState } from '../../src/simulation/core/m9Types';
import {
  M9_D33_THRESHOLDS,
  buildM9DependencyResolutionPackages,
  classifyM9BaselineRatio,
  helpText,
  m9NextArchive,
  parseM9BaselineArgs,
  runM9PerformanceBaseline,
  validateM9BaselineArchive,
  type M9PerformanceBaselineReport,
} from '../../tools/m9-performance-baseline';

const repositoryRoot = path.resolve(import.meta.dirname, '../..');
const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const CURRENCY = 'shinobi-m3:resource-currency';
const BASE_REGISTRY = createM9ContentRegistry();

const FAST_FEATURES = {
  ruleStage: false,
  packageValidation: false,
  dependencyResolution: false,
  scenarioWorldCreation: false,
  m9ModsStorage: false,
} as const;

describe('M9 performance baseline contract (M9-C10 / M9-T-34 / D33)', () => {
  it('adds only the three M9 scripts outside npm run check', () => {
    const packageJson = JSON.parse(readFileSync(path.join(repositoryRoot, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(packageJson.scripts['report:m9:scenarios']).toBe('tsx tools/m9-scenario-report.mts');
    expect(packageJson.scripts['baseline:m9']).toBe('tsx tools/m9-performance-baseline.ts');
    expect(packageJson.scripts['m9:package-check']).toBe('tsx tools/m9-package-check.mts');
    for (const key of ['report:m9:scenarios', 'baseline:m9', 'm9:package-check']) {
      expect(packageJson.scripts.check).not.toContain(key);
      expect(packageJson.scripts.test).not.toContain(key);
    }
  });

  it('exposes CLI help for baseline:m9 with the repeatable options', () => {
    const help = execFileSync(
      npmCommand,
      ['run', '--silent', 'baseline:m9', '--', '--help'],
      { cwd: repositoryRoot, encoding: 'utf8', shell: process.platform === 'win32' },
    );
    expect(help).toContain('npm run baseline:m9 --');
    expect(help).toContain('--seeds');
    expect(help).toContain('--months');
    expect(help).toContain('--output');
    expect(help).toContain('--m8-baseline');
    expect(help).toContain(helpText());
  });

  it('parses CLI options and rejects unknown or malformed values', () => {
    expect(parseM9BaselineArgs(['--seeds', 'a,b', '--months', '2', '--m8-baseline', 'none'])).toMatchObject({
      seeds: ['a', 'b'], months: 2, m8Baseline: null, help: false,
    });
    expect(parseM9BaselineArgs(['--help']).help).toBe(true);
    expect(() => parseM9BaselineArgs(['--unknown'])).toThrow(/Unknown/);
    expect(() => parseM9BaselineArgs(['--months', '0'])).toThrow();
  });

  it('measures real M9 generation, tick latency, memory, storage, runtime and archive validity on a bounded run', async () => {
    const report: M9PerformanceBaselineReport = await runM9PerformanceBaseline({
      seeds: ['m9-perf-contract'],
      months: 1,
      warmupMonths: 0,
      featureSuite: FAST_FEATURES,
      repositoryRoot,
    });
    expect(report.id).toBe('M9-PERF-01');
    expect(report.seeds).toEqual(['m9-perf-contract']);
    expect(report.months).toBe(1);
    expect(report.fixture).toMatchObject({
      engineVersion: '0.11.0',
      schemaVersion: 11,
      eventFormatVersion: 9,
      contentPack: 'shinobi-m9@1.0.0',
      initialCurrency: 144,
      initialPopulation: 6000,
    });
    expect(report.generation.samples).toHaveLength(1);
    expect(report.generation.samples[0]!.runtimeMs).toBeGreaterThan(0);
    expect(report.scenarios).toHaveLength(1);
    const scenario = report.scenarios[0]!;
    expect(scenario.seed).toBe('m9-perf-contract');
    expect(scenario.monthsRequested).toBe(1);
    expect(scenario.monthsMeasured).toBe(1);
    expect(scenario.rejection).toBeNull();
    expect(scenario.tickDurationsMs).toHaveLength(1);
    expect(scenario.tickLatencyMs.count).toBe(1);
    expect(scenario.tickLatencyMs.p50).toBeGreaterThan(0);
    expect(scenario.tickLatencyMs.p99).toBeGreaterThanOrEqual(scenario.tickLatencyMs.p95);
    expect(scenario.finalStateHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(scenario.storage.stateJsonBytes).toBeGreaterThan(0);
    expect(scenario.storage.eventsJsonBytes).toBeGreaterThan(0);
    expect(scenario.archiveValidated).toBe(true);
    expect(scenario.invariantFailures).toEqual([]);
    expect(report.tickLatencyMs.count).toBe(1);
    expect(report.memory.peak.heapUsedBytes).toBeGreaterThan(0);
    expect(report.runtime.node).toBe(process.version);
    expect(report.invariantFailures).toEqual([]);
    expect(report.comparison).toBeNull();
    expect(report.comparisonProvisional).toBe(false);
    expect(report.featureTimings.ruleStage).toBeNull();
    expect(report.featureTimings.packageValidation).toBeNull();
    expect(report.featureTimings.dependencyResolution).toBeNull();
    expect(report.featureTimings.scenarioWorldCreation).toBeNull();
    expect(report.featureTimings.m9ModsStorage).toBeNull();
  }, 120_000);

  it('classifies the M8-vs-M9 p50 ratio with D33 strict boundaries (property)', () => {
    expect(M9_D33_THRESHOLDS).toEqual({ passRatio: 1.5, failRatio: 2 });
    expect(classifyM9BaselineRatio(100, 150)).toMatchObject({ ratio: 1.5, verdict: 'passed' });
    expect(classifyM9BaselineRatio(100, 150.01)).toMatchObject({ verdict: 'disclosed_deviation' });
    expect(classifyM9BaselineRatio(100, 200)).toMatchObject({ ratio: 2, verdict: 'disclosed_deviation' });
    expect(classifyM9BaselineRatio(100, 200.01)).toMatchObject({ verdict: 'failed' });
    expect(() => classifyM9BaselineRatio(0, 100)).toThrow(/M8 baseline p50/);
    expect(() => classifyM9BaselineRatio(100, Number.NaN)).toThrow(/M9 baseline p50/);

    const positive = fc.double({ min: 1e-3, max: 1e6, noNaN: true, noDefaultInfinity: true });
    fc.assert(fc.property(
      positive,
      fc.double({ min: 0.001, max: 4, noNaN: true, noDefaultInfinity: true }),
      (m8P50, factor) => {
        const m9P50 = m8P50 * factor;
        const comparison = classifyM9BaselineRatio(m8P50, m9P50);
        const ratio = m9P50 / m8P50;
        const expected = ratio <= 1.5 ? 'passed' : ratio > 2 ? 'failed' : 'disclosed_deviation';
        return comparison.m8P50Ms === m8P50
          && comparison.m9P50Ms === m9P50
          && comparison.ratio === ratio
          && comparison.thresholdPassRatio === 1.5
          && comparison.thresholdFailRatio === 2
          && comparison.verdict === expected;
      },
    ), { numRuns: 60, seed: 20261225 });
  });

  it('embeds comparison verdict when an M8 baseline p50 is supplied', async () => {
    const report = await runM9PerformanceBaseline({
      seeds: ['m9-perf-compare'],
      months: 1,
      warmupMonths: 0,
      m8BaselineP50Ms: 0.001,
      featureSuite: FAST_FEATURES,
      repositoryRoot,
    });
    expect(report.comparison).not.toBeNull();
    expect(report.comparison!.m8P50Ms).toBe(0.001);
    expect(report.comparison!.m9P50Ms).toBe(report.tickLatencyMs.p50);
    expect(['passed', 'disclosed_deviation', 'failed']).toContain(report.comparison!.verdict);
  }, 120_000);

  it('validateM9BaselineArchive detects tampered conservation and accepts a fresh M9 world', () => {
    const state = createM9World({ seed: 'm9-baseline-archive', registry: BASE_REGISTRY });
    expect(validateM9BaselineArchive(state)).toEqual([]);
    const tampered = structuredClone(state) as M9WorldState;
    tampered.economy.accounts.find((account) => account.resourceId === CURRENCY)!.balance += 1;
    expect(validateM9BaselineArchive(tampered).join(' | ')).toContain('currency');
    const population = structuredClone(state) as M9WorldState;
    population.economy.settlements[0]!.population += 1;
    expect(validateM9BaselineArchive(population).join(' | ')).toContain('population');
    const noHash = structuredClone(state) as M9WorldState;
    noHash.rules.ruleFireCounts['ghost:rule'] = 1;
    expect(validateM9BaselineArchive(noHash).length).toBeGreaterThan(0);
  });

  it('records M9 feature timings (package validation, dependency resolution 8 packs, scenario creation, m9Mods bytes)', async () => {
    const report = await runM9PerformanceBaseline({
      seeds: ['m9-perf-features'],
      months: 1,
      warmupMonths: 0,
      featureSuite: {
        ruleStage: false,
        packageValidation: true,
        dependencyResolution: true,
        scenarioWorldCreation: true,
        m9ModsStorage: true,
      },
      repositoryRoot,
    });
    const pkg = report.featureTimings.packageValidation;
    expect(pkg).not.toBeNull();
    expect(pkg!.smallBytes).toBeGreaterThan(900);
    expect(pkg!.smallBytes).toBeLessThanOrEqual(1024);
    expect(pkg!.largeBytes).toBeGreaterThan(1_000_000);
    expect(pkg!.largeBytes).toBeLessThanOrEqual(1_048_576);
    expect(pkg!.smallMs).toBeGreaterThanOrEqual(0);
    expect(pkg!.largeMs).toBeGreaterThanOrEqual(0);
    expect(pkg!.largePackageHash).toMatch(/^[a-f0-9]{64}$/);

    const resolution = report.featureTimings.dependencyResolution;
    expect(resolution).not.toBeNull();
    expect(resolution!.modCount).toBe(8);
    expect(resolution!.closureCount).toBe(8);
    expect(resolution!.order).toHaveLength(8);
    expect(resolution!.resolveMs).toBeGreaterThanOrEqual(0);
    expect(resolution!.manifestHash).toMatch(/^sha256:[a-f0-9]{64}$/);

    const creation = report.featureTimings.scenarioWorldCreation;
    expect(creation).not.toBeNull();
    expect(creation!.seed).toBe('m9-perf-scenario-1');
    expect(creation!.runtimeMs).toBeGreaterThan(0);
    expect(creation!.contentHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(creation!.finalHash).toMatch(/^sha256:[a-f0-9]{64}$/);

    const storage = report.featureTimings.m9ModsStorage;
    expect(storage).not.toBeNull();
    expect(storage!.modId).toBe('m9-fixture-cultivation');
    expect(storage!.packageByteLength).toBe(6177);
    expect(storage!.recordJsonBytes).toBeGreaterThan(storage!.packageByteLength);
    expect(report.featureTimings.ruleStage).toBeNull();
    expect(report.invariantFailures).toEqual([]);
  }, 180_000);

  it('builds 8 dependency-linked valid packages whose deterministic closure is 8 with depth <= 6', () => {
    const built = buildM9DependencyResolutionPackages(8);
    expect(built.modIds).toHaveLength(8);
    expect(built.rootId).toBe('m9-res-08');
    expect(built.installed).toHaveLength(8);
    const resolved = resolveM9ModSet(built.installed, [built.rootId]);
    expect(resolved.closureIds).toHaveLength(8);
    expect(resolved.order).toHaveLength(8);
  });

  it('advances through m9NextArchive deterministically across repeated calls', () => {
    const first = createM9World({ seed: 'm9-next-archive', registry: BASE_REGISTRY });
    const second = createM9World({ seed: 'm9-next-archive', registry: BASE_REGISTRY });
    const left = m9NextArchive(first);
    const right = m9NextArchive(second);
    expect(left).toEqual(right);
    expect(left.budget.monthIndex).toBe(1);
    expect(left.budget.targetMonthStatus).toBe('next');
  });
});
