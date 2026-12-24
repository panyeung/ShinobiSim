import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { createM8ContentRegistry } from '../../src/simulation/core/m8Content';
import { createM8World } from '../../src/simulation/core/m8WorldCreation';
import type { M8WorldState } from '../../src/simulation/core/m8Types';
// @ts-expect-error The M8 scenario report CLI is a .mts module exporting pure helpers.
import { M8_PROTOCOL_MONTHS, M8_PROTOCOL_SEEDS, M8_SCENARIO_EVIDENCE_KIND, M8_SCENARIO_NAMES, buildM8ProtocolStamp, helpText, parseM8ScenarioArgs, renderM8ScenarioMarkdown, validateM8ScenarioReport, validateM8ScenarioResult, type M8ScenarioReport } from '../../tools/m8-scenario-report.mts';
import {
  createM8WorldWithHistory,
  type M8ProtocolStamp,
} from '../../tools/m8-scenario-lib';

const repositoryRoot = path.resolve(import.meta.dirname, '../..');
const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';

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
  timestamp: '2026-12-23T00:00:00.000Z',
  head: 'a'.repeat(40),
  worktreeClean: true,
  command: 'npm run report:m8:scenarios -- --scenario historical-240m',
} as const;

const HASH_A = `sha256:${'a'.repeat(64)}`;
const HASH_B = `sha256:${'b'.repeat(64)}`;

function protocolFor(scenario: string): M8ProtocolStamp {
  const seeds = M8_PROTOCOL_SEEDS[scenario]!;
  const months = M8_PROTOCOL_MONTHS[scenario]!;
  return buildM8ProtocolStamp({ seeds, expectedSeeds: seeds, months, expectedMonths: months });
}

function historicalResult(): Record<string, unknown> {
  return {
    scenario: 'historical-240m',
    seed: M8_PROTOCOL_SEEDS['historical-240m']![0]!,
    prehistoryMonths: 240,
    advanceMonths: 12,
    monthIndexAtSelection: 240,
    selectedCharacterId: 'character_0002',
    controlledCharacterIdAtSelection: 'character_0002',
    selectionEventCountAtStartMonth: 1,
    selectionBudgetClass: 'public_command',
    selectionEventPrehistoryMonths: 240,
    finalMonthIndex: 252,
    finalRevision: 253,
    finalHash: HASH_A,
    controlN0Seed: M8_PROTOCOL_SEEDS['historical-0-control']![0]!,
    controlN0DefaultHash: HASH_B,
    controlN0ExplicitHash: HASH_B,
    controlHashesEqual: true,
    monthlyInvariantFailures: 0,
    archiveFloorSequence: 1,
    eventSequence: 100,
    retainedStateEvents: 100,
    storage: { stateJsonBytes: 1000, eventsJsonBytes: 2000, historyEventsBytes: 3000 },
  };
}

function branchResult(): Record<string, unknown> {
  return {
    scenario: 'branch-isolation',
    seed: M8_PROTOCOL_SEEDS['branch-isolation']![0]!,
    prefixMonths: 24,
    branchAdvanceMonths: 12,
    forkMonthIndex: 24,
    forkRevision: 24,
    forkHash: HASH_A,
    alphaBranchId: 'branch_alpha',
    betaBranchId: 'branch_beta',
    alphaHash: HASH_A,
    betaHash: HASH_B,
    commonPrefixBytesEqual: true,
    hashIsolationMatchesReference: true,
    forkAfterEventsIsolated: true,
    checkpointSnapshotIndependent: true,
    deletedLeafNoDangling: true,
    reloadMidwayEqual: true,
    deletedBranchLabel: 'alpha',
    remainingBranchLabels: ['主线', 'beta'],
    monthlyInvariantFailures: 0,
    storage: {
      mainStateJsonBytes: 1000,
      forkHistoryEventsBytes: 2000,
      alphaHistoryEventsBytes: 3000,
      betaHistoryEventsBytes: 3000,
      rawBytesAfterDelete: 4000,
    },
  };
}

function legendsResult(): Record<string, unknown> {
  const kindSummary = (kind: string) => ({
    kind,
    count: 2,
    truncated: false,
    listPages: 1,
    listEntries: 2,
    timelineMax: 1,
    entrySampleCount: 2,
  });
  const world = (label: '24m' | '240m', seed: string, months: number) => ({
    world: label,
    seed,
    months,
    finalHash: HASH_A,
    goldenFinalHashMatch: true,
    overviewTwiceEqual: true,
    historyGapNull: true,
    queries: 10,
    maxEntriesPerKind: 2,
    maxPageSize: 2,
    maxTimeline: 1,
    kindSummaries: ['person', 'family', 'place', 'technique', 'artifact', 'event'].map(kindSummary),
  });
  return {
    scenario: 'legends',
    worlds: [
      world('24m', M8_PROTOCOL_SEEDS['legends-24m']![0]!, 24),
      world('240m', M8_PROTOCOL_SEEDS['legends-240m']![0]!, 252),
    ],
    constructedSample: {
      evidenceKind: 'constructed-sample',
      description: 'constructed prefix gap from the 24m deterministic archive (first sequence dropped)',
      archiveFloorSequence: 2,
      legacyEventsUnavailable: 1,
      overviewHistoryGap: {
        floorSequence: 2,
        legacyEventsUnavailable: 1,
        messageKey: 'm8.legends.historyGap',
      },
      listHistoryGap: true,
      entryHistoryGap: true,
    },
    readOnlyPreserved: true,
    repeatable: true,
    monthlyInvariantFailures: 0,
  };
}

function migrateResult(): Record<string, unknown> {
  return {
    scenario: 'migrate-m7',
    fixture: 'tests/fixtures/m7-portable-archive.json',
    sourceEventCount: 6132,
    migratedEventCount: 6133,
    expectedCompatHash: HASH_A,
    migratedHash: HASH_A,
    compatHashMatch: true,
    v8MarkerCount: 1,
    markerSequence: 6133,
    prefixEventsBytePreserved: true,
    m7SlicesPreserved: true,
    portableImportHash: HASH_A,
    portableImportHashMatches: true,
    storedMigrationHash: HASH_A,
    storedHashMatches: true,
    finalAdvanceMonths: 12,
    finalHashAfter12Months: HASH_B,
    finalHashStoredMatchesPortable: true,
    historicalSelectionCount: 0,
    monthlyInvariantFailures: 0,
  };
}

function resultFor(scenario: string): Record<string, unknown> {
  switch (scenario) {
    case 'historical-240m': return historicalResult();
    case 'branch-isolation': return branchResult();
    case 'legends': return legendsResult();
    default: return migrateResult();
  }
}

function validReport(scenario: 'historical-240m' | 'branch-isolation' | 'legends' | 'migrate-m7'): M8ScenarioReport {
  return {
    schemaVersion: 'm8-scenario-report@1',
    scenario,
    evidenceKind: 'deterministic-seed',
    status: 'passed',
    protocol: protocolFor(scenario),
    environment: ENVIRONMENT,
    checks: [{ id: 'all', ok: true, detail: 'ok' }],
    invariantFailures: [],
    result: resultFor(scenario),
    wallRuntimeMs: 10,
  } as unknown as M8ScenarioReport;
}

describe('M8 fixed-seed scenario protocol (M8-C10 / M8-T-19..21)', () => {
  it('registers the four scenario scripts and keeps them outside npm run check', () => {
    const packageJson = JSON.parse(readFileSync(path.join(repositoryRoot, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(packageJson.scripts['report:m8:scenarios']).toBe('tsx tools/m8-scenario-report.mts');
    expect(packageJson.scripts['baseline:m8']).toBe('tsx tools/m8-performance-baseline.ts');
    expect(packageJson.scripts['m8:export-scale']).toBe('tsx tools/m8-export-scale.mts');
    expect(packageJson.scripts.check).not.toContain('report:m8:scenarios');
    expect(packageJson.scripts.check).not.toContain('baseline:m8');
    expect(packageJson.scripts.check).not.toContain('m8:export-scale');
  });

  it('exposes CLI help through report:m8:scenarios', () => {
    const help = execFileSync(
      npmCommand,
      ['run', '--silent', 'report:m8:scenarios', '--', '--help'],
      { cwd: repositoryRoot, encoding: 'utf8', shell: process.platform === 'win32' },
    );
    expect(help).toContain('npm run report:m8:scenarios --');
    expect(help).toContain('--scenario');
    expect(help).toContain('historical-240m');
    expect(help).toContain('branch-isolation');
    expect(help).toContain('legends');
    expect(help).toContain('migrate-m7');
    expect(help).toContain(helpText());
  });

  it('parses exactly one known scenario and rejects unknown, duplicate or missing scenarios', () => {
    expect(parseM8ScenarioArgs(['--scenario', 'historical-240m'])).toMatchObject({
      scenario: 'historical-240m',
      help: false,
    });
    expect(parseM8ScenarioArgs(['--scenario', 'legends', '--output-dir', 'artifacts/x'])).toMatchObject({
      scenario: 'legends',
      outputDir: 'artifacts/x',
    });
    expect(parseM8ScenarioArgs(['--help']).help).toBe(true);
    expect(() => parseM8ScenarioArgs([])).toThrow(/scenario/);
    expect(() => parseM8ScenarioArgs(['--scenario', 'unknown'])).toThrow(/Unknown scenario/);
    expect(() => parseM8ScenarioArgs(['--scenario', 'legends', '--scenario', 'legends'])).toThrow(/Multiple/);
    expect(() => parseM8ScenarioArgs(['--bogus'])).toThrow(/Unknown option/);
  });

  it('freezes scenario names, seeds, months and evidence kinds', () => {
    expect(M8_SCENARIO_NAMES).toEqual(['historical-240m', 'branch-isolation', 'legends', 'migrate-m7']);
    expect(M8_PROTOCOL_SEEDS['historical-240m']).toEqual(['m8-historical-1']);
    expect(M8_PROTOCOL_SEEDS['historical-0-control']).toEqual(['m8-historical-0']);
    expect(M8_PROTOCOL_SEEDS['branch-isolation']).toEqual(['m8-branch-1']);
    expect(M8_PROTOCOL_SEEDS['legends-24m']).toEqual(['m8-golden-public-1']);
    expect(M8_PROTOCOL_SEEDS['legends-240m']).toEqual(['m8-historical-1']);
    expect(M8_PROTOCOL_MONTHS['historical-240m']).toBe(252);
    expect(M8_PROTOCOL_MONTHS['branch-isolation']).toBe(48);
    expect(M8_PROTOCOL_MONTHS['legends-24m']).toBe(24);
    expect(M8_PROTOCOL_MONTHS['migrate-m7']).toBe(12);
    expect(M8_SCENARIO_EVIDENCE_KIND).toEqual({
      'historical-240m': 'deterministic-seed',
      'branch-isolation': 'deterministic-seed',
      legends: 'deterministic-seed',
      'migrate-m7': 'deterministic-seed',
    });
  });

  it('stamps protocol compliance from exact seeds and months (property)', () => {
    const scenario = fc.constantFrom('historical-240m', 'branch-isolation', 'legends', 'migrate-m7') as fc.Arbitrary<
      'historical-240m' | 'branch-isolation' | 'legends' | 'migrate-m7'
    >;
    fc.assert(fc.property(
      scenario,
      fc.array(fc.constantFrom('m8-historical-1', 'm8-branch-1', 'm8-golden-public-1', 'other'), { maxLength: 3 }),
      fc.integer({ min: 0, max: 300 }),
      (name, seeds, months) => {
        const expectedSeeds = M8_PROTOCOL_SEEDS[name]!;
        const expectedMonths = M8_PROTOCOL_MONTHS[name]!;
        const stamp = buildM8ProtocolStamp({ seeds, expectedSeeds, months, expectedMonths });
        const seedsMatch = seeds.length === expectedSeeds.length && seeds.every((seed, index) => seed === expectedSeeds[index]);
        const monthsMatch = months === expectedMonths;
        return stamp.seedsFrozen === seedsMatch
          && stamp.monthsMatchProtocol === monthsMatch
          && stamp.protocolCompliant === (seedsMatch && monthsMatch);
      },
    ), { numRuns: 50, seed: 20261223 });
  });
});

describe('M8 scenario report validation (pure, property)', () => {
  it('accepts a complete report for every scenario and labels evidence kinds', () => {
    expect(validateM8ScenarioReport(validReport('historical-240m'))).toEqual([]);
    expect(validateM8ScenarioReport(validReport('branch-isolation'))).toEqual([]);
    expect(validateM8ScenarioReport(validReport('legends'))).toEqual([]);
    expect(validateM8ScenarioReport(validReport('migrate-m7'))).toEqual([]);
    for (const scenario of M8_SCENARIO_NAMES) {
      expect(validateM8ScenarioResult(scenario, resultFor(scenario))).toEqual([]);
    }
  });

  it('rejects wrong labels, inconsistent status and missing/failed checks', () => {
    const wrongLabel = { ...validReport('historical-240m'), evidenceKind: 'constructed-sample' };
    expect(validateM8ScenarioReport(wrongLabel).join('; ')).toContain('deterministic-seed');
    const failedCheck = { ...validReport('legends'), checks: [{ id: 'x', ok: false, detail: 'bad' }] };
    expect(validateM8ScenarioReport(failedCheck).join('; ')).toContain('status');
    const noChecks = { ...validReport('migrate-m7'), checks: [] };
    expect(validateM8ScenarioReport(noChecks).join('; ')).toContain('at least one check');
    const badStatus = { ...validReport('branch-isolation'), status: 'passed' as const, invariantFailures: ['boom'] };
    expect(validateM8ScenarioReport(badStatus).join('; ')).toContain('invariant');
    const badProtocol = {
      ...validReport('historical-240m'),
      protocol: { ...protocolFor('historical-240m'), seedsFrozen: false },
    };
    expect(validateM8ScenarioReport(badProtocol).join('; ')).toContain('protocol');
  });

  it('rejects result mutations that drop counts, hashes or required isolation booleans', () => {
    expect(validateM8ScenarioResult('historical-240m', { ...historicalResult(), selectionEventCountAtStartMonth: 0 }))
      .toEqual(expect.arrayContaining([expect.stringContaining('selectionEventCountAtStartMonth')]));
    expect(validateM8ScenarioResult('historical-240m', { ...historicalResult(), selectionBudgetClass: 'initialization' }))
      .toEqual(expect.arrayContaining([expect.stringContaining('selectionBudgetClass')]));
    expect(validateM8ScenarioResult('historical-240m', { ...historicalResult(), finalHash: 'sha256:bad' }))
      .toEqual(expect.arrayContaining([expect.stringContaining('finalHash')]));
    expect(validateM8ScenarioResult('historical-240m', { ...historicalResult(), controlHashesEqual: false }))
      .toEqual(expect.arrayContaining([expect.stringContaining('controlHashesEqual')]));
    expect(validateM8ScenarioResult('branch-isolation', { ...branchResult(), commonPrefixBytesEqual: false }))
      .toEqual(expect.arrayContaining([expect.stringContaining('commonPrefixBytesEqual')]));
    expect(validateM8ScenarioResult('branch-isolation', { ...branchResult(), alphaHash: HASH_A, betaHash: HASH_A }))
      .toEqual(expect.arrayContaining([expect.stringContaining('differ')]));
    expect(validateM8ScenarioResult('legends', {
      ...legendsResult(),
      constructedSample: { ...legendsResult().constructedSample as object, evidenceKind: 'deterministic-seed' },
    })).toEqual(expect.arrayContaining([expect.stringContaining('constructed-sample')]));
    expect(validateM8ScenarioResult('migrate-m7', { ...migrateResult(), v8MarkerCount: 2 }))
      .toEqual(expect.arrayContaining([expect.stringContaining('v8MarkerCount')]));
    expect(validateM8ScenarioResult('migrate-m7', { ...migrateResult(), compatHashMatch: false }))
      .toEqual(expect.arrayContaining([expect.stringContaining('compatHashMatch')]));
  });

  it('property: any flipped required boolean or broken hash is flagged by result validation', () => {
    fc.assert(fc.property(
      fc.constantFrom(
        'commonPrefixBytesEqual', 'hashIsolationMatchesReference', 'forkAfterEventsIsolated',
        'checkpointSnapshotIndependent', 'deletedLeafNoDangling', 'reloadMidwayEqual',
      ),
      (field) => {
        const mutated = { ...branchResult(), [field]: false };
        return validateM8ScenarioResult('branch-isolation', mutated).some((problem) => problem.includes(field));
      },
    ), { numRuns: 30, seed: 20261223 });
  });

  it('renders a scannable markdown report with scenario, environment, checks and timings', () => {
    const markdown = renderM8ScenarioMarkdown(validReport('historical-240m'));
    expect(markdown).toContain('# M8 scenario report: historical-240m');
    expect(markdown).toContain('evidenceKind: deterministic-seed');
    expect(markdown).toContain(`node: ${process.version}`);
    expect(markdown).toContain('checks: 1/1 passed');
    expect(markdown).toContain('wallRuntimeMs: 10');
  });

  it('builds the N=0 world with history identical to createM8World and flags tampered state', () => {
    const registry = createM8ContentRegistry();
    const built = createM8WorldWithHistory({ seed: 'm8-history-contract', registry, historicalStartMonths: 0 });
    const direct = createM8World({ seed: 'm8-history-contract', registry });
    expect(built.state).toEqual(direct);
    expect(built.events).toEqual(direct.events);
    const tampered = structuredClone(built.state) as M8WorldState;
    tampered.economy.accounts[0]!.balance += 1;
    expect(JSON.stringify(tampered)).not.toBe(JSON.stringify(built.state));
  });
});
