import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  customScenarioTraitMeterCheck,
  helpText,
  parseM9ScenarioArgs,
  renderM9ScenarioMarkdown,
  validateM9ScenarioReport,
  validateM9ScenarioResult,
// @ts-expect-error The M9 scenario report CLI is a .mts module exporting pure helpers.
} from '../../tools/m9-scenario-report.mts';
import { validateM9ModPackage, M9_PACKAGE_FORMAT, M9_PACKAGE_FORMAT_VERSION } from '../../src/modding/m9Package';
import { createM9ContentRegistry } from '../../src/simulation/core/m9Content';
import {
  M9_PROTOCOL_MONTHS,
  M9_PROTOCOL_SEEDS,
  M9_SCENARIO_EVIDENCE_KIND,
  M9_SCENARIO_NAMES,
  buildM9StressPackage,
  buildM9ProtocolStamp,
  type M9ProtocolStamp,
  type M9ScenarioName,
  type M9ScenarioReport,
} from '../../tools/m9-performance-baseline';

const repositoryRoot = path.resolve(import.meta.dirname, '../..');
const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const BASE_CONTEXT = { resolvableDefinitions: createM9ContentRegistry().definitions() };

const HASH_A = `sha256:${'a'.repeat(64)}`;
const HASH_B = `sha256:${'b'.repeat(64)}`;
const HASH_C = `sha256:${'c'.repeat(64)}`;
const PACKAGE_HASH = 'd'.repeat(64);

const ENVIRONMENT = {
  node: process.version,
  platform: process.platform,
  osRelease: 'test',
  architecture: process.arch,
  hostname: 'test-host',
  cpuModel: 'test-cpu',
  logicalCpuCount: 8,
  totalMemoryBytes: 16_000_000_000,
  freeMemoryBytes: 8_000_000_000,
  timestamp: '2026-12-25T00:00:00.000Z',
  head: 'a'.repeat(40),
  worktreeClean: true,
  command: 'npm run report:m9:scenarios',
} as const;

function protocolFor(scenario: M9ScenarioName): M9ProtocolStamp {
  const seeds = M9_PROTOCOL_SEEDS[scenario]!;
  const months = M9_PROTOCOL_MONTHS[scenario]!;
  return buildM9ProtocolStamp({ seeds: [...seeds], expectedSeeds: [...seeds], months, expectedMonths: months });
}

function records(count: number): Record<string, unknown>[] {
  return Array.from({ length: count }, (_, index) => ({
    monthIndex: index + 1,
    revision: index + 1,
    hash: HASH_A,
    eventCount: (index + 1) * 100,
    eventsThisMonth: 60,
    ruleFiredThisMonth: 0,
  }));
}

function standardResult(): Record<string, unknown> {
  return {
    scenario: 'standard-24m',
    evidenceKind: 'deterministic-seed',
    seed: 'm9-golden-standard-1',
    engineVersion: '0.11.0',
    schemaVersion: 11,
    contentPack: 'shinobi-m9@1.0.0',
    contentHash: HASH_B,
    origin: 'new',
    modClosure: [],
    months: 24,
    finalMonthIndex: 24,
    finalRevision: 24,
    finalEventCount: 2151,
    finalHash: HASH_A,
    goldenFinalHash: HASH_A,
    goldenFinalHashMatch: true,
    goldenRecordsMatch: true,
    ruleFiredCount: 0,
    ruleFireCounts: {},
    records: records(24),
    controlN0Seed: 'm9-golden-standard-0',
    controlN0DefaultHash: HASH_C,
    controlN0ExplicitHash: HASH_C,
    controlHashesEqual: true,
    monthlyInvariantFailures: 0,
    storage: { stateJsonBytes: 1000, eventsJsonBytes: 2000, fullHistoryEventsBytes: 3000 },
  };
}

function customScenarioResult(): Record<string, unknown> {
  return {
    scenario: 'custom-scenario-24m',
    evidenceKind: 'deterministic-seed',
    seed: 'm9-custom-scenario-1',
    engineVersion: '0.11.0',
    schemaVersion: 11,
    contentPack: 'shinobi-m9@1.0.0',
    contentHash: HASH_B,
    origin: 'scenario:m9-fixture-cultivation/scenario-jade-cultivation',
    modClosure: ['m9-fixture-cultivation'],
    modId: 'm9-fixture-cultivation',
    scenarioId: 'm9-fixture-cultivation:scenario-jade-cultivation',
    fixture: 'tests/fixtures/m9-custom-scenario.package.json',
    packageByteLength: 6177,
    packageHash: PACKAGE_HASH,
    packIds: ['m9-fixture-cultivation'],
    sanitizedCount: 0,
    months: 24,
    finalMonthIndex: 24,
    finalRevision: 24,
    finalEventCount: 2151,
    finalHash: HASH_A,
    goldenFinalHash: HASH_A,
    goldenFinalHashMatch: true,
    goldenRecordsMatch: true,
    ruleFiredCount: 6,
    ruleFireCounts: { 'm9-fixture-cultivation:rule-spiritual-breakthrough': 6 },
    ruleFireCountsWithinMax: true,
    monthlyMaxRuleFired: 5,
    ruleFiredPayloadsValid: true,
    fixtureTraitAdded: true,
    fixtureMeterUpdated: true,
    traitBoundsOk: true,
    meterBoundsOk: true,
    records: records(24),
    monthlyInvariantFailures: 0,
    storage: {
      stateJsonBytes: 1000,
      eventsJsonBytes: 2000,
      fullHistoryEventsBytes: 3000,
      m9ModsRecordJsonBytes: 9000,
    },
  };
}

function stressResult(): Record<string, unknown> {
  return {
    scenario: 'rules-stress',
    evidenceKind: 'constructed-sample',
    seed: 'm9-rules-stress-1',
    engineVersion: '0.11.0',
    schemaVersion: 11,
    contentPack: 'shinobi-m9@1.0.0',
    contentHash: HASH_B,
    origin: 'scenario:m9-perf-stress/scenario-stress',
    modClosure: ['m9-perf-stress'],
    scenarioId: 'm9-perf-stress:scenario-stress',
    ruleCount: 64,
    firingRuleCount: 32,
    nonFiringRuleCount: 32,
    maxRuleFiresPerMonth: 32,
    monthlyCap: 32,
    ruleFiredCount: 384,
    ruleStepsUpperBound: 9_056,
    stepCap: 65_664,
    ruleFireCountsWithinMax: true,
    deterministicRepeatHashMatch: true,
    finalHash: HASH_A,
    months: 12,
    finalMonthIndex: 12,
    finalRevision: 12,
    monthlyRecords: records(12).map((record) => ({
      ...record,
      ruleFiredThisMonth: 32,
    })),
    monthlyInvariantFailures: 0,
    storage: { stateJsonBytes: 1000, eventsJsonBytes: 2000, fullHistoryEventsBytes: 3000 },
  };
}

function migrateResult(): Record<string, unknown> {
  return {
    scenario: 'migrate-m8',
    evidenceKind: 'deterministic-seed',
    seed: 'tests/fixtures/m8-portable-archive.json',
    fixture: 'tests/fixtures/m8-portable-archive.json',
    engineVersion: '0.11.0',
    schemaVersion: 11,
    contentPack: 'shinobi-m9@1.0.0',
    contentHash: HASH_B,
    origin: `migrated:${'e'.repeat(64)}`,
    modClosure: [],
    scenarioId: 'shinobi-m9:scenario-standard',
    sourceEventCount: 6056,
    migratedEventCount: 6057,
    migrationMarkerCount: 1,
    migrationEventsAdded: 1,
    migrationMarkerSequence: 6057,
    rulesEmpty: true,
    compatExpectedHash: HASH_A,
    migratedHash: HASH_A,
    compatHashMatch: true,
    sourceSlicesPreserved: true,
    portableStoredHashMatches: true,
    finalAdvanceMonths: 12,
    finalHashAfter12Months: HASH_C,
    storedFinalHash: HASH_C,
    finalHashStoredMatchesPortable: true,
    expectedFinalHash: HASH_C,
    finalHashMatchesPinned: true,
    monthlyInvariantFailures: 0,
    storage: { migratedStateJsonBytes: 1000, migratedHistoryEventsBytes: 2000, finalStateJsonBytes: 3000 },
  };
}

function packageRejectionsResult(): Record<string, unknown> {
  return {
    scenario: 'package-rejections',
    evidenceKind: 'constructed-sample',
    seed: 'tests/fixtures/m9-custom-scenario.package.json',
    fixture: 'tests/fixtures/m9-custom-scenario.package.json',
    fixtureByteLength: 6177,
    fixturePackageHash: PACKAGE_HASH,
    fixtureContentHash: HASH_B,
    fixtureMatchesCompatExpected: true,
    matrixCaseCount: 40,
    matrixPassedCount: 40,
    matrixFailedCount: 0,
    coveredCodes: ['MOD_TOO_LARGE', 'MOD_INVALID_JSON'],
    missingCodes: [],
    unexpected: [],
    allPassed: true,
  };
}

function resultFor(scenario: M9ScenarioName): Record<string, unknown> {
  switch (scenario) {
    case 'standard-24m': return standardResult();
    case 'custom-scenario-24m': return customScenarioResult();
    case 'rules-stress': return stressResult();
    case 'migrate-m8': return migrateResult();
    case 'package-rejections': return packageRejectionsResult();
  }
}

function validReport(scenario: M9ScenarioName): M9ScenarioReport {
  return {
    schemaVersion: 'm9-scenario-report@1',
    scenario,
    evidenceKind: M9_SCENARIO_EVIDENCE_KIND[scenario],
    status: 'passed',
    protocol: protocolFor(scenario),
    environment: ENVIRONMENT,
    checks: [{ id: 'all', ok: true, detail: 'ok' }],
    invariantFailures: [],
    result: resultFor(scenario),
    wallRuntimeMs: 10,
  };
}

describe('M9 fixed-seed scenario protocol (M9-C10 / M9-T-30 / M9-AC-10 / M9-AC-18)', () => {
  it('registers the three M9 scripts with exact values and keeps them outside npm run check', () => {
    const packageJson = JSON.parse(readFileSync(path.join(repositoryRoot, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(packageJson.scripts['report:m9:scenarios']).toBe('tsx tools/m9-scenario-report.mts');
    expect(packageJson.scripts['baseline:m9']).toBe('tsx tools/m9-performance-baseline.ts');
    expect(packageJson.scripts['m9:package-check']).toBe('tsx tools/m9-package-check.mts');
    expect(packageJson.scripts.check).not.toContain('report:m9:scenarios');
    expect(packageJson.scripts.check).not.toContain('baseline:m9');
    expect(packageJson.scripts.check).not.toContain('m9:package-check');
  });

  it('exposes CLI help through report:m9:scenarios', () => {
    const help = execFileSync(
      npmCommand,
      ['run', '--silent', 'report:m9:scenarios', '--', '--help'],
      { cwd: repositoryRoot, encoding: 'utf8', shell: process.platform === 'win32' },
    );
    expect(help).toContain('npm run report:m9:scenarios');
    expect(help).toContain('--scenario');
    expect(help).toContain('--output-dir');
    for (const scenario of M9_SCENARIO_NAMES) expect(help).toContain(scenario);
    expect(help).toContain(helpText());
  });

  it('parses zero or one known scenario and rejects unknown, duplicate or missing values', () => {
    expect(parseM9ScenarioArgs([])).toMatchObject({
      scenario: null,
      outputDir: 'artifacts/m9-scenarios',
      help: false,
    });
    expect(parseM9ScenarioArgs(['--scenario', 'standard-24m'])).toMatchObject({
      scenario: 'standard-24m',
      help: false,
    });
    expect(parseM9ScenarioArgs(['--scenario', 'rules-stress', '--output-dir', 'artifacts/x'])).toMatchObject({
      scenario: 'rules-stress',
      outputDir: 'artifacts/x',
    });
    expect(parseM9ScenarioArgs(['--help']).help).toBe(true);
    expect(() => parseM9ScenarioArgs(['--scenario', 'unknown'])).toThrow(/Unknown scenario/);
    expect(() => parseM9ScenarioArgs(['--scenario', 'standard-24m', '--scenario', 'rules-stress'])).toThrow(/Multiple/);
    expect(() => parseM9ScenarioArgs(['--scenario'])).toThrow(/requires a value/);
    expect(() => parseM9ScenarioArgs(['--bogus'])).toThrow(/Unknown option/);
  });

  it('freezes scenario names, seeds, months and evidence kinds', () => {
    expect(M9_SCENARIO_NAMES).toEqual([
      'standard-24m', 'custom-scenario-24m', 'rules-stress', 'migrate-m8', 'package-rejections',
    ]);
    expect(M9_PROTOCOL_SEEDS).toEqual({
      'standard-24m': ['m9-golden-standard-1'],
      'custom-scenario-24m': ['m9-custom-scenario-1'],
      'rules-stress': ['m9-rules-stress-1'],
      'migrate-m8': ['tests/fixtures/m8-portable-archive.json'],
      'package-rejections': ['tests/fixtures/m9-custom-scenario.package.json'],
    });
    expect(M9_PROTOCOL_MONTHS).toEqual({
      'standard-24m': 24,
      'custom-scenario-24m': 24,
      'rules-stress': 12,
      'migrate-m8': 12,
      'package-rejections': 0,
    });
    expect(M9_SCENARIO_EVIDENCE_KIND).toEqual({
      'standard-24m': 'deterministic-seed',
      'custom-scenario-24m': 'deterministic-seed',
      'rules-stress': 'constructed-sample',
      'migrate-m8': 'deterministic-seed',
      'package-rejections': 'constructed-sample',
    });
  });

  it('stamps protocol compliance from exact seeds and months (property)', () => {
    const scenario = fc.constantFrom(...M9_SCENARIO_NAMES);
    fc.assert(fc.property(
      scenario,
      fc.array(fc.constantFrom('m9-golden-standard-1', 'm9-custom-scenario-1', 'm9-rules-stress-1', 'other'), { maxLength: 2 }),
      fc.integer({ min: 0, max: 30 }),
      (name, seeds, months) => {
        const expectedSeeds = M9_PROTOCOL_SEEDS[name]!;
        const expectedMonths = M9_PROTOCOL_MONTHS[name]!;
        const stamp = buildM9ProtocolStamp({ seeds, expectedSeeds: [...expectedSeeds], months, expectedMonths });
        const seedsMatch = seeds.length === expectedSeeds.length && seeds.every((seed, index) => seed === expectedSeeds[index]);
        const monthsMatch = months === expectedMonths;
        return stamp.seedsFrozen === seedsMatch
          && stamp.monthsMatchProtocol === monthsMatch
          && stamp.protocolCompliant === (seedsMatch && monthsMatch);
      },
    ), { numRuns: 50, seed: 20261225 });
  });
});

describe('M9 scenario report validation (pure, property)', () => {
  it('accepts a complete report for every scenario and labels evidence kinds', () => {
    for (const scenario of M9_SCENARIO_NAMES) {
      expect(validateM9ScenarioResult(scenario, resultFor(scenario))).toEqual([]);
      expect(validateM9ScenarioReport(validReport(scenario))).toEqual([]);
    }
  });

  it('rejects wrong labels, inconsistent status and missing/failed checks', () => {
    const wrongLabel = { ...validReport('standard-24m'), evidenceKind: 'constructed-sample' };
    expect(validateM9ScenarioReport(wrongLabel).join('; ')).toContain('deterministic-seed');
    const failedCheck = { ...validReport('rules-stress'), checks: [{ id: 'x', ok: false, detail: 'bad' }] };
    expect(validateM9ScenarioReport(failedCheck).join('; ')).toContain('status');
    const noChecks = { ...validReport('migrate-m8'), checks: [] };
    expect(validateM9ScenarioReport(noChecks).join('; ')).toContain('at least one check');
    const badInvariants = { ...validReport('custom-scenario-24m'), invariantFailures: ['boom'] };
    expect(validateM9ScenarioReport(badInvariants).join('; ')).toContain('status');
    const badProtocol = {
      ...validReport('standard-24m'),
      protocol: { ...protocolFor('standard-24m'), seedsFrozen: false },
    };
    expect(validateM9ScenarioReport(badProtocol).join('; ')).toContain('protocol');
    expect(validateM9ScenarioReport({ ...validReport('standard-24m'), schemaVersion: 'other' }).join('; '))
      .toContain('schemaVersion');
  });

  it('rejects result mutations that drop counts, hashes or required booleans', () => {
    expect(validateM9ScenarioResult('standard-24m', { ...standardResult(), goldenFinalHashMatch: false }))
      .toEqual(expect.arrayContaining([expect.stringContaining('goldenFinalHashMatch')]));
    expect(validateM9ScenarioResult('standard-24m', { ...standardResult(), ruleFiredCount: 1 }))
      .toEqual(expect.arrayContaining([expect.stringContaining('ruleFiredCount')]));
    expect(validateM9ScenarioResult('standard-24m', { ...standardResult(), finalHash: 'sha256:bad' }))
      .toEqual(expect.arrayContaining([expect.stringContaining('finalHash')]));
    expect(validateM9ScenarioResult('standard-24m', {
      ...standardResult(), goldenFinalHashMatch: true, finalHash: HASH_C, goldenFinalHash: HASH_A,
    })).toEqual(expect.arrayContaining([expect.stringContaining('goldenFinalHashMatch')]));
    expect(validateM9ScenarioResult('custom-scenario-24m', {
      ...customScenarioResult(), origin: 'new',
    })).toEqual(expect.arrayContaining([expect.stringContaining('origin')]));
    expect(validateM9ScenarioResult('custom-scenario-24m', {
      ...customScenarioResult(), packageHash: 'not-a-hash',
    })).toEqual(expect.arrayContaining([expect.stringContaining('packageHash')]));
    expect(validateM9ScenarioResult('custom-scenario-24m', {
      ...customScenarioResult(), ruleFiredCount: 0,
    })).toEqual(expect.arrayContaining([expect.stringContaining('ruleFiredCount')]));
    expect(validateM9ScenarioResult('rules-stress', {
      ...stressResult(), ruleStepsUpperBound: 65_665,
    })).toEqual(expect.arrayContaining([expect.stringContaining('ruleStepsUpperBound')]));
    expect(validateM9ScenarioResult('rules-stress', {
      ...stressResult(), maxRuleFiresPerMonth: 33,
    })).toEqual(expect.arrayContaining([expect.stringContaining('maxRuleFiresPerMonth')]));
    expect(validateM9ScenarioResult('migrate-m8', {
      ...migrateResult(), migrationMarkerCount: 2,
    })).toEqual(expect.arrayContaining([expect.stringContaining('migrationMarkerCount')]));
    expect(validateM9ScenarioResult('migrate-m8', {
      ...migrateResult(), rulesEmpty: false,
    })).toEqual(expect.arrayContaining([expect.stringContaining('rulesEmpty')]));
    expect(validateM9ScenarioResult('package-rejections', {
      ...packageRejectionsResult(), matrixFailedCount: 1, matrixPassedCount: 39,
    })).toEqual(expect.arrayContaining([expect.stringContaining('matrixFailedCount')]));
    expect(validateM9ScenarioResult('package-rejections', {
      ...packageRejectionsResult(), missingCodes: ['MOD_CONFLICT'],
    })).toEqual(expect.arrayContaining([expect.stringContaining('missingCodes')]));
  });

  it('property: any flipped required boolean or broken hash is flagged by result validation', () => {
    const booleanMutations: Array<[M9ScenarioName, string]> = [
      ['standard-24m', 'goldenFinalHashMatch'],
      ['standard-24m', 'goldenRecordsMatch'],
      ['standard-24m', 'controlHashesEqual'],
      ['custom-scenario-24m', 'ruleFireCountsWithinMax'],
      ['custom-scenario-24m', 'ruleFiredPayloadsValid'],
      ['custom-scenario-24m', 'traitBoundsOk'],
      ['custom-scenario-24m', 'meterBoundsOk'],
      ['rules-stress', 'deterministicRepeatHashMatch'],
      ['migrate-m8', 'compatHashMatch'],
      ['migrate-m8', 'sourceSlicesPreserved'],
      ['migrate-m8', 'finalHashMatchesPinned'],
      ['package-rejections', 'fixtureMatchesCompatExpected'],
    ];
    fc.assert(fc.property(
      fc.constantFrom(...booleanMutations),
      fc.stringMatching(/^[a-f0-9]{64}$/),
      ([scenario, field], hex) => {
        const mutated = { ...resultFor(scenario), [field]: false };
        const problems = validateM9ScenarioResult(scenario, mutated);
        return problems.some((problem) => problem.includes(field))
          && (field !== 'finalHash' || problems.some((problem) => problem.includes(hex) || problem.includes('finalHash')));
      },
    ), { numRuns: 30, seed: 20261225 });
  });

  it('regression: custom-scenario-24m with fixtureTraitAdded/fixtureMeterUpdated=false is never accepted as passed', () => {
    const notUpdated = {
      ...customScenarioResult(),
      fixtureTraitAdded: false,
      fixtureMeterUpdated: false,
      traitBoundsOk: true,
      meterBoundsOk: true,
    };
    const effectCheck = customScenarioTraitMeterCheck({
      traitBoundsOk: true,
      meterBoundsOk: true,
      fixtureTraitAdded: false,
      fixtureMeterUpdated: false,
      traits: 0,
      meters: 0,
    });
    expect(effectCheck.id).toBe('trait-meter-bounds');
    expect(effectCheck.ok).toBe(false);
    expect(effectCheck.detail).toContain('fixtureTraitAdded=false');
    expect(effectCheck.detail).toContain('fixtureMeterUpdated=false');
    expect(effectCheck.detail).toContain('traits=0');
    expect(effectCheck.detail).toContain('meters=0');

    const problems = validateM9ScenarioResult('custom-scenario-24m', notUpdated);
    expect(problems).toEqual(expect.arrayContaining([
      expect.stringContaining('fixtureTraitAdded'),
      expect.stringContaining('fixtureMeterUpdated'),
    ]));
    for (const field of ['fixtureTraitAdded', 'fixtureMeterUpdated'] as const) {
      const single = { ...customScenarioResult(), [field]: false };
      expect(validateM9ScenarioResult('custom-scenario-24m', single).join('; ')).toContain(field);
    }

    const passedReport: M9ScenarioReport = {
      ...validReport('custom-scenario-24m'),
      status: 'passed',
      checks: [effectCheck],
      result: notUpdated,
    };
    const passedProblems = validateM9ScenarioReport(passedReport).join('; ');
    expect(passedProblems).toContain('status');
    expect(passedProblems).toContain('fixtureTraitAdded');
    expect(passedProblems).toContain('fixtureMeterUpdated');
    const failedReport: M9ScenarioReport = { ...passedReport, status: 'failed' };
    const failedProblems = validateM9ScenarioReport(failedReport).join('; ');
    expect(failedProblems).toContain('fixtureTraitAdded');
    expect(failedProblems).toContain('fixtureMeterUpdated');
  });

  it('regression: custom-scenario-24m with trait/meter updated and bounds ok is accepted and passes', () => {
    const effectCheck = customScenarioTraitMeterCheck({
      traitBoundsOk: true,
      meterBoundsOk: true,
      fixtureTraitAdded: true,
      fixtureMeterUpdated: true,
      traits: 2,
      meters: 1,
    });
    expect(effectCheck.id).toBe('trait-meter-bounds');
    expect(effectCheck.ok).toBe(true);
    expect(effectCheck.detail).toContain('fixtureTraitAdded=true');
    expect(effectCheck.detail).toContain('fixtureMeterUpdated=true');
    expect(validateM9ScenarioResult('custom-scenario-24m', customScenarioResult())).toEqual([]);
    const report: M9ScenarioReport = {
      ...validReport('custom-scenario-24m'),
      checks: [effectCheck],
    };
    expect(validateM9ScenarioReport(report)).toEqual([]);
  });

  it('property: custom-scenario trait/meter update flags gate the check and result acceptance', () => {
    let sawUpdated = false;
    let sawNotUpdated = false;
    fc.assert(fc.property(
      fc.boolean(),
      fc.boolean(),
      fc.boolean(),
      fc.boolean(),
      fc.integer({ min: 0, max: 8 }),
      fc.integer({ min: 0, max: 8 }),
      (traitBoundsOk, meterBoundsOk, fixtureTraitAdded, fixtureMeterUpdated, traits, meters) => {
        const expectedAccepted = traitBoundsOk && meterBoundsOk && fixtureTraitAdded && fixtureMeterUpdated;
        if (fixtureTraitAdded && fixtureMeterUpdated) sawUpdated = true;
        else sawNotUpdated = true;
        const effectCheck = customScenarioTraitMeterCheck({
          traitBoundsOk,
          meterBoundsOk,
          fixtureTraitAdded,
          fixtureMeterUpdated,
          traits,
          meters,
        });
        if (effectCheck.ok !== expectedAccepted) return false;
        const result = {
          ...customScenarioResult(),
          traitBoundsOk,
          meterBoundsOk,
          fixtureTraitAdded,
          fixtureMeterUpdated,
        };
        const resultProblems = validateM9ScenarioResult('custom-scenario-24m', result);
        const passedReport: M9ScenarioReport = {
          ...validReport('custom-scenario-24m'),
          status: 'passed',
          checks: [effectCheck],
          result,
        };
        const reportProblems = validateM9ScenarioReport(passedReport);
        return expectedAccepted
          ? resultProblems.length === 0 && reportProblems.length === 0
          : resultProblems.length > 0 && reportProblems.length > 0;
      },
    ), { numRuns: 100, seed: 20261225 });
    expect(sawNotUpdated).toBe(true);
    expect(sawUpdated).toBe(true);
  });

  it('renders a scannable markdown report with scenario, environment, checks and result', () => {
    const markdown = renderM9ScenarioMarkdown(validReport('custom-scenario-24m'));
    expect(markdown).toContain('# M9 scenario report: custom-scenario-24m');
    expect(markdown).toContain('evidenceKind: deterministic-seed');
    expect(markdown).toContain(`node: ${process.version}`);
    expect(markdown).toContain('checks: 1/1 passed');
    expect(markdown).toContain('wallRuntimeMs: 10');
    expect(markdown).toContain('"scenario": "custom-scenario-24m"');
  });

  it('builds a valid 64-rule stress package at max conditions/choices/effects with 32 firing rules', () => {
    const stress = buildM9StressPackage();
    expect(stress.ruleCount).toBe(64);
    expect(stress.firingRuleCount).toBe(32);
    expect(stress.nonFiringRuleCount).toBe(32);
    expect(stress.expectedMonthlyFires).toBe(32);
    expect(stress.ruleIds).toHaveLength(64);
    const validated = validateM9ModPackage(stress.bytes, BASE_CONTEXT);
    expect(validated.manifest.id).toBe('m9-perf-stress');
    expect(validated.manifest.mode).toBe('total-conversion');
    expect(validated.manifest.contentPackIds).toEqual(['m9-perf-stress']);
    expect(validated.package.format).toBe(M9_PACKAGE_FORMAT);
    expect(validated.package.formatVersion).toBe(M9_PACKAGE_FORMAT_VERSION);
    const pack = validated.package.content.packs[0]!;
    const rules = pack.definitions.filter((definition) => definition.kind === 'm9_rule');
    expect(rules).toHaveLength(64);
    for (const rule of rules) {
      const data = rule.data as { conditions: unknown[]; choices: Array<{ effects: unknown[]; when: unknown[]; cost: unknown[] }> };
      expect(data.conditions).toHaveLength(8);
      expect(data.choices).toHaveLength(4);
      for (const choice of data.choices) {
        expect(choice.effects).toHaveLength(4);
        expect(choice.when).toHaveLength(4);
        expect(choice.cost).toHaveLength(2);
      }
    }
  }, 60_000);
});
