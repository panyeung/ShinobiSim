import { execFileSync } from 'node:child_process';
import path from 'node:path';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { formatSequenceId, deriveStableId } from '../../src/simulation/core/ids';
import { M6_MAX_EVENTS, type M6ArchiveEvent, type M6WorldState } from '../../src/simulation/core/m6Types';
import { createM6ContentRegistry, M6_CONTENT_RULES } from '../../src/simulation/core/m6Content';
import { createM6World } from '../../src/simulation/core/m6WorldCreation';
import {
  M6_PROTOCOL_MONTHS,
  M6_PROTOCOL_SEEDS,
  M6_SCENARIO_EVIDENCE_KIND,
  M6_SCENARIO_NAMES,
  M6_NPC_WAR_STAGED_CAPITAL_STOCK,
  M6_WAR_END_OUTCOMES,
  buildWarMonthEntries,
  buildProtocolStamp,
  checkM6MonthInvariants,
  checkM6TotalsAndCaps,
  evaluateEmergenceGate,
  evaluateKnowledgeGate,
  evaluateVillageGate,
  evaluateWarGate,
  extractNationChangeTimeline,
  extractResearchStarts,
  extractScenarioSignals,
  reconcileWarMonthEntry,
  reconcileWarPopulation,
  stageM6State,
  stageNpcWarState,
  traceKnowledgeInventions,
  validateScenarioReport,
  warSupplyCost,
  type M6KnowledgeSeedSummary,
  type M6LedgerLite,
  type M6ScenarioReportShape,
  type M6WarMonthEntry,
  type M6WarReconciliationRow,
  type M6WarSeedSummary,
  type M6WarStateLite,
} from '../../tools/m6-harness';
// @ts-expect-error The M6 scenario report CLI is a .mts module exporting pure report helpers.
import { helpText, renderScenarioMarkdown, runM6ScenarioReport } from '../../tools/m6-scenario-report.mts';

const repositoryRoot = path.resolve(import.meta.dirname, '../..');
const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';

type SyntheticEvent = {
  readonly type: string;
  readonly monthIndex?: number;
  readonly payload?: unknown;
  readonly participants?: readonly unknown[];
  readonly causalRefs?: readonly unknown[];
  readonly eventFormatVersion?: number;
};

function fakeEvent(input: SyntheticEvent): M6ArchiveEvent {
  return {
    id: deriveStableId('event', JSON.stringify(input)),
    monthIndex: input.monthIndex ?? 1,
    type: input.type,
    payload: input.payload ?? {},
    participants: input.participants ?? [],
    causalRefs: input.causalRefs ?? [],
    eventFormatVersion: input.eventFormatVersion ?? 6,
  } as unknown as M6ArchiveEvent;
}

const S1 = 'shinobi-m3:settlement-s1';
const FOOD = 'shinobi-m3:resource-food';
const MATERIALS = 'shinobi-m3:resource-materials';
const CURRENCY = 'shinobi-m3:resource-currency';
const NATION_1 = formatSequenceId('nation', 1);
const NATION_2 = formatSequenceId('nation', 2);

function accountId(settlementId: string, resourceId: string): string {
  return deriveStableId('account', `${settlementId}|${resourceId}`);
}

function zeroCost() {
  return { foodA: 0, matsA: 0, foodD: 0, matsD: 0, casualtiesA: 0, casualtiesD: 0 };
}

function warState(warId: string, cost: ReturnType<typeof zeroCost>, score = 0): M6WarStateLite {
  return { warId, aggressorNationId: NATION_1, defenderNationId: NATION_2, score, cost };
}

function ledgerEntry(account: string, resourceId: string, delta: number): M6LedgerLite {
  return { monthIndex: 5, accountId: account, resourceId, delta, reason: 'consumption' };
}

function warMonthEntry(overrides: Partial<M6WarMonthEntry> = {}): M6WarMonthEntry {
  const cost = { foodA: 4, matsA: 1, foodD: 4, matsD: 1, casualtiesA: 10, casualtiesD: 30 };
  return {
    monthIndex: 5,
    warId: 'war_000001',
    aggressorNationId: NATION_1,
    defenderNationId: NATION_2,
    warBefore: warState('war_000001', zeroCost()),
    warAfter: warState('war_000001', cost),
    ended: null,
    shortageByNation: {},
    campaign: { casualtiesA: 10, casualtiesD: 30 },
    ledger: [
      ledgerEntry(accountId(S1, FOOD), FOOD, -4),
      ledgerEntry(accountId(S1, MATERIALS), MATERIALS, -1),
      ledgerEntry(accountId('shinobi-m3:settlement-s4', FOOD), FOOD, -4),
      ledgerEntry(accountId('shinobi-m3:settlement-s4', MATERIALS), MATERIALS, -1),
    ],
    capitalAccountIds: {
      [NATION_1]: [accountId(S1, FOOD), accountId(S1, MATERIALS), accountId(S1, CURRENCY)],
      [NATION_2]: [accountId('shinobi-m3:settlement-s4', FOOD), accountId('shinobi-m3:settlement-s4', MATERIALS), accountId('shinobi-m3:settlement-s4', CURRENCY)],
    },
    supplyFood: 4,
    supplyMaterials: 1,
    ...overrides,
  };
}

function warSeedSummary(overrides: Partial<M6WarSeedSummary> = {}): M6WarSeedSummary {
  const rows = reconcileWarMonthEntry(warMonthEntry());
  return {
    seed: 'm6-war-1',
    status: 'completed',
    invariantProblems: [],
    rows,
    populationChecks: [{
      monthIndex: 5,
      populationBefore: 6000,
      populationAfter: 5960,
      casualtiesTotalBefore: 0,
      casualtiesTotalAfter: 40,
      campaignCasualties: 40,
      ok: true,
      problems: [],
    }],
    warsEnded: [{
      monthIndex: 10,
      warId: 'war_000001',
      outcome: 'victory',
      winnerNationId: NATION_1,
      transferredSettlementId: 'shinobi-m3:settlement-s4',
      indemnityCurrency: 6,
      truceUntilMonthIndex: 34,
      cost: { foodA: 40, matsA: 10, foodD: 40, matsD: 10, casualtiesA: 100, casualtiesD: 300 },
    }],
    declarations: [{ monthIndex: 0, warId: 'war_000001', aggressorNationId: NATION_1, defenderNationId: NATION_2, reason: 'player' }],
    truceChecks: [{ warId: 'war_000001', truceRecorded: true, redeclareCode: 'WAR_TRUCE_ACTIVE' }],
    maxWarDurationMonths: 10,
    currencyTotal: 144,
    totalPopulation: 5600,
    casualtiesTotal: 400,
    ...overrides,
  };
}

function emergenceSeed(seed: string, hash: string, nationChange: boolean, emergenceInstitution: boolean) {
  return {
    seed,
    status: 'completed' as const,
    invariantProblems: [],
    finalStateHash: hash,
    signals: {
      institutionFoundedEmergence: emergenceInstitution ? 1 : 0,
      nationChangeTimeline: nationChange
        ? [{
          monthIndex: 30,
          type: 'nation_formed' as const,
          reason: 'secession',
          reasonValid: true,
          triggerIds: [NATION_1, 'shinobi-m3:clan-s1-s3'],
          participantCount: 3,
          causalRefCount: 0,
          traceable: true,
        }]
        : [],
    },
  };
}

function knowledgeSeed(seed: string, overrides: Partial<M6KnowledgeSeedSummary> = {}): M6KnowledgeSeedSummary {
  return {
    seed,
    evidenceKind: 'natural',
    status: 'completed',
    invariantProblems: [],
    signals: { knowledgeInvented: [], knowledgeLost: [], researchStartedAny: 0 },
    inventionTraces: [],
    lossBonusEvidence: [],
    ...overrides,
  };
}

// npm 10 prints a `> pkg@version script` / `> command` banner on stdout before the script
// output, while npm 12 keeps that banner off stdout (stderr `npm notice` lines are not
// captured by execFileSync). Strip any leading banner so the usage comparison is
// independent of the npm version running the test.
function stripNpmRunBanner(stdout: string): string {
  const lines = stdout.split(/\r?\n/);
  while (lines.length > 0 && (lines[0].trim() === '' || lines[0].startsWith('>'))) {
    lines.shift();
  }
  return lines.join('\n');
}

describe('M6 fixed-seed scenario protocol constants (M6-C12)', () => {
  it('exposes CLI help and the protocol scenario names', () => {
    const help = execFileSync(
      npmCommand,
      ['run', '--silent', 'report:m6:scenarios', '--', '--help'],
      { cwd: repositoryRoot, encoding: 'utf8', shell: process.platform === 'win32' },
    );
    const normalizedHelp = stripNpmRunBanner(help).trimEnd();
    expect(normalizedHelp).toContain('npm run report:m6:scenarios --');
    expect(normalizedHelp).toContain('--scenario');
    expect(normalizedHelp).toContain('--seeds');
    expect(normalizedHelp).toContain('--months');
    expect(normalizedHelp).toContain('--output');
    expect(helpText()).toBe(normalizedHelp);

    const npm10Banner = '\n> shinobi-chronicles@0.1.0 report:m6:scenarios\n> tsx tools/m6-scenario-report.mts --help\n\n';
    expect(stripNpmRunBanner(`${npm10Banner}${helpText()}\n`).trimEnd()).toBe(helpText());
    expect(stripNpmRunBanner(`${helpText()}\n`).trimEnd()).toBe(helpText());
  });

  it('freezes distinct, non-empty protocol seeds and positive month budgets', () => {
    expect(M6_SCENARIO_NAMES).toEqual(['emergence', 'war', 'knowledge', 'village']);
    expect(M6_PROTOCOL_SEEDS.emergence).toEqual(['m6-campaign-1', 'm6-campaign-2', 'm6-campaign-3']);
    expect(M6_PROTOCOL_SEEDS.war).toEqual(['m6-war-1', 'm6-war-2', 'm6-war-3']);
    expect(M6_PROTOCOL_SEEDS.knowledgeNatural).toEqual(['m6-short-1', 'm6-short-2', 'm6-short-3']);
    expect(M6_PROTOCOL_SEEDS.knowledgeStaged).toEqual(['m6-know-1', 'm6-know-2', 'm6-know-3']);
    expect(M6_PROTOCOL_SEEDS.villagePlayer).toEqual(['m6-campaign-1']);
    expect(M6_PROTOCOL_SEEDS.villageNpc).toEqual(['m6-found-1']);
    for (const months of Object.values(M6_PROTOCOL_MONTHS)) expect(months).toBeGreaterThan(0);
    const allSeeds = [
      ...M6_PROTOCOL_SEEDS.emergence, ...M6_PROTOCOL_SEEDS.war,
      ...M6_PROTOCOL_SEEDS.knowledgeNatural, ...M6_PROTOCOL_SEEDS.knowledgeStaged,
      ...M6_PROTOCOL_SEEDS.villageNpc,
    ];
    expect(new Set(allSeeds).size).toBe(allSeeds.length);
    expect(M6_SCENARIO_EVIDENCE_KIND).toEqual({ emergence: 'natural', war: 'staged', knowledge: 'mixed', village: 'mixed' });
  });

  it('stamps seed freeze and month compliance, rejecting reordered, custom or shortened runs', () => {
    const frozen = buildProtocolStamp({
      seeds: ['m6-campaign-1', 'm6-campaign-2', 'm6-campaign-3'],
      expectedSeeds: M6_PROTOCOL_SEEDS.emergence,
      months: M6_PROTOCOL_MONTHS.emergence,
      expectedMonths: M6_PROTOCOL_MONTHS.emergence,
    });
    expect(frozen).toMatchObject({ seedsFrozen: true, monthsMatchProtocol: true, protocolCompliant: true });

    const reordered = buildProtocolStamp({
      seeds: ['m6-campaign-2', 'm6-campaign-1', 'm6-campaign-3'],
      expectedSeeds: M6_PROTOCOL_SEEDS.emergence,
      months: M6_PROTOCOL_MONTHS.emergence,
      expectedMonths: M6_PROTOCOL_MONTHS.emergence,
    });
    expect(reordered).toMatchObject({ seedsFrozen: false, protocolCompliant: false });

    const custom = buildProtocolStamp({
      seeds: ['m6-custom-seed'],
      expectedSeeds: M6_PROTOCOL_SEEDS.emergence,
      months: 2,
      expectedMonths: M6_PROTOCOL_MONTHS.emergence,
    });
    expect(custom).toMatchObject({ seedsFrozen: false, monthsMatchProtocol: false, protocolCompliant: false });
  });
});

describe('M6 per-month invariant assertions (I-01..I-12 + scenario caps)', () => {
  const registry = createM6ContentRegistry();
  const state = createM6World({ seed: 'm6-invariant-contract', registry });

  it('reports no problems for a valid fresh state, then flags each conservation/cap violation', () => {
    expect(checkM6MonthInvariants({ monthIndex: 0, state, monthEvents: [], ledgerEntryCount: 0 })).toEqual([]);

    const currencyTampered = structuredClone(state) as M6WorldState;
    const currency = currencyTampered.economy.accounts.find((a) => a.resourceId === CURRENCY)!;
    currency.balance += 1;
    const currencyProblems = checkM6MonthInvariants({ monthIndex: 1, state: currencyTampered, monthEvents: [], ledgerEntryCount: 0 });
    expect(currencyProblems.some((problem) => problem.includes('(I-03)'))).toBe(true);

    const populationTampered = structuredClone(state) as M6WorldState;
    populationTampered.economy.settlements[0]!.population += 1;
    const populationProblems = checkM6TotalsAndCaps({ monthIndex: 1, state: populationTampered, monthEvents: [], ledgerEntryCount: 0 });
    expect(populationProblems.some((problem) => problem.includes('(I-04)'))).toBe(true);

    const casualtyTampered = structuredClone(state) as M6WorldState;
    casualtyTampered.civics.casualtiesTotal = 1;
    expect(checkM6TotalsAndCaps({ monthIndex: 1, state: casualtyTampered, monthEvents: [], ledgerEntryCount: 0 })
      .some((problem) => problem.includes('(I-04)'))).toBe(true);

    const floodedEvents = Array.from({ length: M6_MAX_EVENTS + 1 }, (_, index) =>
      fakeEvent({ type: 'month_advanced', monthIndex: 1, payload: { index } }));
    expect(checkM6TotalsAndCaps({ monthIndex: 1, state, monthEvents: floodedEvents, ledgerEntryCount: 0 })
      .some((problem) => problem.includes('(I-11)'))).toBe(true);

    expect(checkM6TotalsAndCaps({ monthIndex: 1, state, monthEvents: [], ledgerEntryCount: 541 })
      .some((problem) => problem.includes('(I-10)'))).toBe(true);

    const wrongFormat = [fakeEvent({ type: 'month_advanced', eventFormatVersion: 5 })];
    expect(checkM6TotalsAndCaps({ monthIndex: 1, state, monthEvents: wrongFormat, ledgerEntryCount: 0 })
      .some((problem) => problem.includes('event format'))).toBe(true);
  });

  it('property: any non-zero conservation tamper is detected across generated inputs', () => {
    const base = structuredClone(state) as M6WorldState;
    fc.assert(fc.property(
      fc.integer({ min: -5_000, max: 5_000 }).filter((delta) => delta !== 0),
      fc.constantFrom<'currency' | 'population' | 'casualties'>('currency', 'population', 'casualties'),
      (delta, kind) => {
        const draft = structuredClone(base) as M6WorldState;
        if (kind === 'currency') {
          draft.economy.accounts.find((account) => account.resourceId === CURRENCY)!.balance += delta;
        } else if (kind === 'population') {
          draft.economy.settlements[0]!.population = Math.max(0, draft.economy.settlements[0]!.population + delta);
        } else {
          draft.civics.casualtiesTotal = Math.max(1, Math.abs(delta));
        }
        const problems = checkM6TotalsAndCaps({ monthIndex: 1, state: draft, monthEvents: [], ledgerEntryCount: 0 });
        return problems.some((problem) => problem.includes('(I-03)') || problem.includes('(I-04)'));
      },
    ), { numRuns: 40 });
  });
});

describe('M6 nation-change timeline and emergence gate (M6-AC-01)', () => {
  it('validates reasons against the closed enum and requires a traceable trigger entity', () => {
    const events = [
      fakeEvent({ type: 'nation_formed', monthIndex: 0, payload: { reason: 'initial', nationId: NATION_1 }, participants: [{ kind: 'nation', id: NATION_1 }] }),
      fakeEvent({ type: 'nation_formed', monthIndex: 12, payload: { reason: 'secession', nationId: 'nation_000003', rulingClanId: 'clan-x' }, participants: [{ kind: 'nation', id: 'nation_000003' }] }),
      fakeEvent({ type: 'settlement_nation_changed', monthIndex: 14, payload: { reason: 'bogus', settlementId: S1 }, participants: [{ kind: 'settlement', id: S1 }] }),
      fakeEvent({ type: 'nation_dissolved', monthIndex: 15, payload: {}, participants: [], causalRefs: [] }),
      fakeEvent({ type: 'nation_dissolved', monthIndex: 16, payload: { reason: 'annexed', nationId: NATION_2 }, participants: [{ kind: 'nation', id: NATION_2 }] }),
    ];
    const timeline = extractNationChangeTimeline(events);
    expect(timeline).toHaveLength(4);
    expect(timeline[0]).toMatchObject({ type: 'nation_formed', reason: 'secession', reasonValid: true, traceable: true });
    expect(timeline[0]!.triggerIds).toEqual(expect.arrayContaining(['nation_000003', 'clan-x']));
    expect(timeline[1]).toMatchObject({ type: 'settlement_nation_changed', reason: 'bogus', reasonValid: false, traceable: false });
    expect(timeline[2]).toMatchObject({ type: 'nation_dissolved', reason: null, reasonValid: false, traceable: false });
    expect(timeline[3]).toMatchObject({ type: 'nation_dissolved', reason: 'annexed', reasonValid: true, traceable: true });
  });

  it('passes only when >=2 seeds change politics, all reasons are traceable, all seeds emerge an institution and hashes differ', () => {
    const good = [
      emergenceSeed('m6-campaign-1', 'sha256:aa', true, true),
      emergenceSeed('m6-campaign-2', 'sha256:bb', true, true),
      emergenceSeed('m6-campaign-3', 'sha256:cc', false, true),
    ];
    expect(evaluateEmergenceGate(good).gate.status).toBe('passed');

    const onlyOneChange = evaluateEmergenceGate([
      emergenceSeed('s1', 'sha256:aa', true, true),
      emergenceSeed('s2', 'sha256:bb', false, true),
      emergenceSeed('s3', 'sha256:cc', false, true),
    ]);
    expect(onlyOneChange.gate.status).toBe('failed');
    expect(onlyOneChange.gate.checks.find((check) => check.id === 'at-least-two-seeds-with-nation-change')?.ok).toBe(false);

    const noEmergence = evaluateEmergenceGate([
      emergenceSeed('s1', 'sha256:aa', true, true),
      emergenceSeed('s2', 'sha256:bb', true, false),
      emergenceSeed('s3', 'sha256:cc', false, true),
    ]);
    expect(noEmergence.gate.checks.find((check) => check.id === 'all-seeds-show-emergence-institution')?.ok).toBe(false);

    const duplicateHashes = evaluateEmergenceGate([
      emergenceSeed('s1', 'sha256:aa', true, true),
      emergenceSeed('s2', 'sha256:aa', true, true),
      emergenceSeed('s3', 'sha256:cc', false, true),
    ]);
    expect(duplicateHashes.gate.checks.find((check) => check.id === 'canonical-hashes-distinct')?.ok).toBe(false);

    const failedSeed = evaluateEmergenceGate([
      { ...emergenceSeed('s1', 'sha256:aa', true, true), status: 'failed' as const, invariantProblems: ['month 5: INVARIANT_VIOLATION'] },
      emergenceSeed('s2', 'sha256:bb', true, true),
      emergenceSeed('s3', 'sha256:cc', false, true),
    ]);
    expect(failedSeed.gate.status).toBe('failed');
    expect(failedSeed.gate.checks.find((check) => check.id === 'seeds-completed-without-invariant-violations')?.ok).toBe(false);
    expect(failedSeed.gate.checks.find((check) => check.id === 'seeds-completed-without-invariant-violations')?.detail).toContain('2/3');
  });
});

describe('M6 war cost reconciliation and gate (M6-AC-07/08/09)', () => {
  it('reconciles a clean war month, then flags missing ledger entries, wrong cost deltas and tampered endings', () => {
    const clean = reconcileWarMonthEntry(warMonthEntry());
    expect(clean).toHaveLength(2);
    expect(clean.every((row) => row.ok)).toBe(true);
    expect(clean[0]).toMatchObject({ nationId: NATION_1, expectedFood: 4, expectedMaterials: 1, ledgerFoodFound: true, ledgerMaterialsFound: true });

    const missingLedger = reconcileWarMonthEntry(warMonthEntry({ ledger: [] }));
    expect(missingLedger.every((row) => !row.ok)).toBe(true);
    expect(missingLedger[0]!.problems.join(' ')).toContain('missing ledger consumption entry');

    const wrongCost = warMonthEntry();
    const wrongCostResult = reconcileWarMonthEntry({
      ...wrongCost,
      warAfter: warState('war_000001', { foodA: 5, matsA: 1, foodD: 4, matsD: 1, casualtiesA: 10, casualtiesD: 30 }),
    });
    expect(wrongCostResult[0]!.ok).toBe(false);
    expect(wrongCostResult[0]!.problems.join(' ')).toContain('supply food cost delta 5 != expected 4');

    const shortage = reconcileWarMonthEntry(warMonthEntry({
      shortageByNation: { [NATION_1]: { foodShort: true, materialsShort: false } },
      warAfter: warState('war_000001', { foodA: 0, matsA: 0, foodD: 4, matsD: 1, casualtiesA: 10, casualtiesD: 30 }),
      ledger: [
        ledgerEntry(accountId(S1, FOOD), FOOD, -4),
        ledgerEntry(accountId(S1, MATERIALS), MATERIALS, -1),
        ledgerEntry(accountId('shinobi-m3:settlement-s4', FOOD), FOOD, -4),
        ledgerEntry(accountId('shinobi-m3:settlement-s4', MATERIALS), MATERIALS, -1),
      ].filter((entry) => entry.accountId !== accountId(S1, FOOD) && entry.accountId !== accountId(S1, MATERIALS)),
      capitalAccountIds: {
        [NATION_1]: [accountId(S1, FOOD), accountId(S1, MATERIALS)],
        [NATION_2]: [accountId('shinobi-m3:settlement-s4', FOOD), accountId('shinobi-m3:settlement-s4', MATERIALS)],
      },
    }));
    // The cleaned ledger still contains the defender's entries only; the
    // shortage side paid nothing (atomic) and its expected values are zero.
    expect(shortage[0]).toMatchObject({ nationId: NATION_1, shortage: true, expectedFood: 0, expectedMaterials: 0, ok: true });
    expect(shortage[1]).toMatchObject({ nationId: NATION_2, shortage: false, ok: true });

    const ending = reconcileWarMonthEntry(warMonthEntry({
      warBefore: warState('war_000001', { foodA: 8, matsA: 2, foodD: 8, matsD: 2, casualtiesA: 30, casualtiesD: 50 }),
      warAfter: null,
      ended: {
        warId: 'war_000001',
        outcome: 'victory',
        winnerNationId: NATION_1,
        indemnityCurrency: 6,
        truceUntilMonthIndex: 30,
        cost: { foodA: 12, matsA: 3, foodD: 12, matsD: 3, casualtiesA: 40, casualtiesD: 80 },
      },
    }));
    expect(ending.every((row) => row.ok)).toBe(true);

    const tamperedEnding = reconcileWarMonthEntry(warMonthEntry({
      warBefore: warState('war_000001', { foodA: 8, matsA: 2, foodD: 8, matsD: 2, casualtiesA: 30, casualtiesD: 50 }),
      warAfter: null,
      ended: {
        warId: 'war_000001',
        outcome: 'victory',
        winnerNationId: NATION_1,
        indemnityCurrency: 6,
        truceUntilMonthIndex: 30,
        cost: { foodA: 13, matsA: 3, foodD: 12, matsD: 3, casualtiesA: 40, casualtiesD: 80 },
      },
    }));
    expect(tamperedEnding[0]!.ok).toBe(false);
  });

  it('derives per-war month entries for declarations in the same month and reconciles population/casualties', () => {
    const entries = buildWarMonthEntries({
      months: [{
        monthIndex: 7,
        warsBefore: [],
        warsAfter: [warState('war_000001', { foodA: 4, matsA: 1, foodD: 4, matsD: 1, casualtiesA: 5, casualtiesD: 15 })],
        warDeclared: [{ warId: 'war_000001', aggressorNationId: NATION_1, defenderNationId: NATION_2 }],
        warEnded: [],
        shortageEvents: [],
        campaignEvents: [{ warId: 'war_000001', casualtiesA: 5, casualtiesD: 15 }],
        ledger: [
          ledgerEntry(accountId(S1, FOOD), FOOD, -4),
          ledgerEntry(accountId(S1, MATERIALS), MATERIALS, -1),
          ledgerEntry(accountId('shinobi-m3:settlement-s4', FOOD), FOOD, -4),
          ledgerEntry(accountId('shinobi-m3:settlement-s4', MATERIALS), MATERIALS, -1),
        ],
        nationCapitalAccountIds: {
          [NATION_1]: [accountId(S1, FOOD), accountId(S1, MATERIALS)],
          [NATION_2]: [accountId('shinobi-m3:settlement-s4', FOOD), accountId('shinobi-m3:settlement-s4', MATERIALS)],
        },
        supplyFood: 4,
        supplyMaterials: 1,
      }],
    });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ aggressorNationId: NATION_1, defenderNationId: NATION_2, warBefore: null, campaign: { casualtiesA: 5, casualtiesD: 15 } });
    const rows = reconcileWarMonthEntry(entries[0]!);
    expect(rows.every((row) => row.ok)).toBe(true);

    expect(reconcileWarPopulation({
      monthIndex: 7,
      populationBefore: 6000,
      populationAfter: 5980,
      casualtiesTotalBefore: 0,
      casualtiesTotalAfter: 20,
      campaignCasualties: 20,
    }).ok).toBe(true);
    const mismatch = reconcileWarPopulation({
      monthIndex: 7,
      populationBefore: 6000,
      populationAfter: 5990,
      casualtiesTotalBefore: 0,
      casualtiesTotalAfter: 20,
      campaignCasualties: 20,
    });
    expect(mismatch.ok).toBe(false);
    expect(mismatch.problems.join(' ')).toContain('population drop 10 != campaign casualties 20');
  });

  it('property: war supply rows reject any tampered ledger amount or removed entry', () => {
    const base = warMonthEntry();
    const baseRows = reconcileWarMonthEntry(base);
    expect(baseRows.every((row) => row.ok)).toBe(true);

    fc.assert(fc.property(
      fc.integer({ min: 0, max: 6 }),
      fc.constantFrom<'food' | 'materials' | 'remove'>('food', 'materials', 'remove'),
      (delta, mode) => {
        const draft = structuredClone(base) as M6WarMonthEntry;
        const ledger: M6LedgerLite[] = [...draft.ledger];
        const targetAccount = accountId(S1, mode === 'materials' ? MATERIALS : FOOD);
        if (mode === 'remove') {
          const filtered = ledger.filter((entry) => entry.accountId !== targetAccount || entry.resourceId !== FOOD);
          const rows = reconcileWarMonthEntry({ ...draft, ledger: filtered });
          return rows[0]!.ok === false && rows[1]!.ok === true;
        }
        const resourceId = mode === 'materials' ? MATERIALS : FOOD;
        const original = ledger.find((entry) => entry.accountId === targetAccount) ?? ledgerEntry(targetAccount, resourceId, 0);
        const mutated: M6LedgerLite[] = [
          ...ledger.filter((entry) => !(entry.accountId === targetAccount && entry.resourceId === resourceId)),
          { ...original, delta: original.delta - delta },
        ];
        const rows = reconcileWarMonthEntry({ ...draft, ledger: mutated });
        if (delta === 0) return rows.every((row) => row.ok);
        const tampered = rows[0]!;
        return tampered.ok === false
          && tampered.problems.some((problem) => problem.includes('missing ledger consumption entry'))
          && rows[1]!.ok === true;
      },
    ), { numRuns: 25, seed: 20261218 });
  });

  it('property: war supply rows reject tampered warAfter.cost and warEnded.cost deltas', () => {
    const base = warMonthEntry();
    const endingBase: M6WarMonthEntry = {
      ...base,
      warBefore: warState('war_000001', { foodA: 8, matsA: 2, foodD: 8, matsD: 2, casualtiesA: 30, casualtiesD: 50 }),
      warAfter: null,
      ended: {
        warId: 'war_000001',
        outcome: 'victory',
        winnerNationId: NATION_1,
        indemnityCurrency: 6,
        truceUntilMonthIndex: 30,
        cost: { foodA: 12, matsA: 3, foodD: 12, matsD: 3, casualtiesA: 40, casualtiesD: 80 },
      },
    };
    expect(reconcileWarMonthEntry(base).every((row) => row.ok)).toBe(true);
    expect(reconcileWarMonthEntry(endingBase).every((row) => row.ok)).toBe(true);
    fc.assert(fc.property(
      fc.constantFrom<'warAfter' | 'warEnded'>('warAfter', 'warEnded'),
      fc.constantFrom<'foodA' | 'matsA' | 'foodD' | 'matsD' | 'casualtiesA' | 'casualtiesD'>(
        'foodA', 'matsA', 'foodD', 'matsD', 'casualtiesA', 'casualtiesD',
      ),
      fc.integer({ min: 1, max: 10 }),
      (target, field, tamper) => {
        const draft = structuredClone(target === 'warAfter' ? base : endingBase) as M6WarMonthEntry;
        const cost = target === 'warAfter'
          ? (draft.warAfter as M6WarStateLite).cost as unknown as Record<string, number>
          : (draft.ended as NonNullable<M6WarMonthEntry['ended']>).cost as unknown as Record<string, number>;
        cost[field] = (cost[field] ?? 0) + tamper;
        const rows = reconcileWarMonthEntry(draft);
        const tamperedIndex = field.endsWith('A') ? 0 : 1;
        return rows[tamperedIndex]!.ok === false
          && rows[tamperedIndex]!.problems.length > 0
          && rows[1 - tamperedIndex]!.ok === true;
      },
    ), { numRuns: 30, seed: 20261218 });
  });

  it('passes the war gate only with reconciled rows, allowed endings, <=24 months and a truce-blocked redeclaration', () => {
    const seed = warSeedSummary();
    const good = evaluateWarGate({ seeds: [seed, seed, seed], expectedEvidenceKind: 'staged' });
    expect(good.status).toBe('passed');

    const annexed = evaluateWarGate({
      seeds: [warSeedSummary({
        warsEnded: [{ ...seed.warsEnded[0]!, outcome: 'annexed', winnerNationId: NATION_1, transferredSettlementId: null, indemnityCurrency: 0 }],
      })],
      expectedEvidenceKind: 'staged',
    });
    expect(annexed.status).toBe('passed');

    const badOutcome = evaluateWarGate({
      seeds: [warSeedSummary({ warsEnded: [{ ...seed.warsEnded[0]!, outcome: 'mutual_destruction' }] })],
      expectedEvidenceKind: 'staged',
    });
    expect(badOutcome.checks.find((check) => check.id === 'all-wars-end-in-allowed-outcomes')?.ok).toBe(false);

    const tooLong = evaluateWarGate({ seeds: [warSeedSummary({ maxWarDurationMonths: 25 })], expectedEvidenceKind: 'staged' });
    expect(tooLong.checks.find((check) => check.id === 'war-duration-at-most-24-months')?.ok).toBe(false);

    const truceBypass = evaluateWarGate({
      seeds: [warSeedSummary({ truceChecks: [{ warId: 'war_000001', truceRecorded: true, redeclareCode: 'INSUFFICIENT_STOCK' }] })],
      expectedEvidenceKind: 'staged',
    });
    expect(truceBypass.checks.find((check) => check.id === 'truce-blocks-redeclaration')?.ok).toBe(false);

    const badRows: M6WarReconciliationRow[] = seed.rows.map((row, index) => (index === 0 ? { ...row, ok: false, problems: ['missing ledger consumption entry'] } : row));
    const brokenCost = evaluateWarGate({ seeds: [warSeedSummary({ rows: badRows })], expectedEvidenceKind: 'staged' });
    expect(brokenCost.checks.find((check) => check.id === 'war-supply-and-casualty-reconciliation')?.ok).toBe(false);

    const unconserved = evaluateWarGate({ seeds: [warSeedSummary({ currencyTotal: 143 })], expectedEvidenceKind: 'staged' });
    expect(unconserved.checks.find((check) => check.id === 'currency-144-and-population-6000')?.ok).toBe(false);

    expect(M6_WAR_END_OUTCOMES.victoryClass).toEqual(['victory', 'annexed']);
    expect(warSupplyCost([])).toEqual({ food: 4, materials: 1 });
    expect(warSupplyCost([{ knowledgeId: 'shinobi-m6:knowledge-07', status: 'known' }])).toEqual({ food: 3, materials: 1 });
  });
});

describe('M6 knowledge traceability, loss bonus and gate (M6-AC-10/11/12)', () => {
  it('traces a research invention to research_started and materials consumption, rejecting missing links', () => {
    const traces = traceKnowledgeInventions({
      invented: [
        { monthIndex: 4, knowledgeId: 'shinobi-m6:knowledge-06', origin: 'research', inventorId: 'c1', projectId: 'project_000001' },
        { monthIndex: 9, knowledgeId: 'shinobi-m6:knowledge-05', origin: 'reinvention', inventorId: 'c2', projectId: 'project_000002' },
        { monthIndex: 0, knowledgeId: 'shinobi-m6:knowledge-01', origin: 'initial', inventorId: null, projectId: null },
      ],
      starts: extractResearchStarts([
        fakeEvent({ type: 'research_started', monthIndex: 1, payload: { projectId: 'project_000001', institutionId: 'institution_000001', knowledgeId: 'shinobi-m6:knowledge-06', trigger: 'emergence' } }),
        fakeEvent({ type: 'research_started', monthIndex: 6, payload: { projectId: 'project_000002', institutionId: 'institution_000001', knowledgeId: 'shinobi-m6:knowledge-05', trigger: 'emergence' } }),
      ]),
      consumptionByMonth: { 1: [S1], 2: [S1], 6: [S1], 8: [S1] },
    });
    expect(traces).toHaveLength(2);
    expect(traces[0]).toMatchObject({ knowledgeId: 'shinobi-m6:knowledge-06', origin: 'research', traceable: true, startMonthIndex: 1 });
    expect(traces[0]!.materialConsumptionMonths).toEqual([1, 2]);
    expect(traces[1]).toMatchObject({ knowledgeId: 'shinobi-m6:knowledge-05', origin: 'reinvention', traceable: true, startMonthIndex: 6 });

    const noConsumption = traceKnowledgeInventions({
      invented: [{ monthIndex: 4, knowledgeId: 'shinobi-m6:knowledge-06', origin: 'research', inventorId: 'c1', projectId: 'project_000001' }],
      starts: extractResearchStarts([
        fakeEvent({ type: 'research_started', monthIndex: 1, payload: { projectId: 'project_000001', institutionId: 'institution_000001', knowledgeId: 'shinobi-m6:knowledge-06', trigger: 'emergence' } }),
      ]),
      consumptionByMonth: {},
    });
    expect(noConsumption[0]!.traceable).toBe(false);

    const mismatched = traceKnowledgeInventions({
      invented: [{ monthIndex: 4, knowledgeId: 'shinobi-m6:knowledge-07', origin: 'research', inventorId: 'c1', projectId: 'project_000999' }],
      starts: extractResearchStarts([
        fakeEvent({ type: 'research_started', monthIndex: 1, payload: { projectId: 'project_000001', institutionId: 'institution_000001', knowledgeId: 'shinobi-m6:knowledge-06', trigger: 'emergence' } }),
      ]),
      consumptionByMonth: { 1: [S1] },
    });
    expect(mismatched[0]!.traceable).toBe(false);
  });

  it('passes only with a traceable research invention, staged loss + bonus drop and a traceable reinvention', () => {
    const inventedResearch = {
      monthIndex: 4, knowledgeId: 'shinobi-m6:knowledge-06', origin: 'research', inventorId: 'c1', projectId: 'project_000001',
    };
    const inventedReinvention = {
      monthIndex: 12, knowledgeId: 'shinobi-m6:knowledge-05', origin: 'reinvention', inventorId: 'c1', projectId: 'project_000002',
    };
    const trace = (origin: string, knowledgeId: string, projectId: string) => ({
      knowledgeId, origin, projectId, startMonthIndex: 1, inventionMonthIndex: 4,
      materialConsumptionMonths: [1, 2], traceable: true,
    });
    const natural = [knowledgeSeed('m6-short-1'), knowledgeSeed('m6-short-2'), knowledgeSeed('m6-short-3')];
    const staged = [
      knowledgeSeed('m6-know-1', {
        evidenceKind: 'staged',
        signals: { knowledgeInvented: [inventedResearch, inventedReinvention], knowledgeLost: [{ monthIndex: 1, knowledgeId: 'shinobi-m6:knowledge-05', reason: 'carriers_dead' }], researchStartedAny: 2 },
        inventionTraces: [trace('research', 'shinobi-m6:knowledge-06', 'project_000001'), trace('reinvention', 'shinobi-m6:knowledge-05', 'project_000002')],
        lossBonusEvidence: [{ seed: 'm6-know-1', knowledgeId: 'shinobi-m6:knowledge-05', lossMonthIndex: 1, lossReason: 'carriers_dead', hostSettlementId: S1, productionBeforeLoss: 20, productionAfterLoss: 18, expectedDrop: 2, observedDrop: 2, ok: true }],
      }),
    ];
    const good = evaluateKnowledgeGate({ natural, staged });
    expect(good.gate.status).toBe('passed');

    const bonusStillThere = evaluateKnowledgeGate({
      natural,
      staged: [{
        ...staged[0]!,
        lossBonusEvidence: [{ ...staged[0]!.lossBonusEvidence[0]!, productionAfterLoss: 20, observedDrop: 0, ok: false }],
      }],
    });
    expect(bonusStillThere.gate.checks.find((check) => check.id === 'loss-removes-ledger-bonus')?.ok).toBe(false);

    const noStagedLoss = evaluateKnowledgeGate({
      natural,
      staged: [{ ...staged[0]!, signals: { ...staged[0]!.signals, knowledgeLost: [] } }],
    });
    expect(noStagedLoss.gate.checks.find((check) => check.id === 'staged-knowledge-loss-with-reason')?.ok).toBe(false);

    const untraceableResearch = evaluateKnowledgeGate({
      natural,
      staged: [{
        ...staged[0]!,
        inventionTraces: [{ ...staged[0]!.inventionTraces[0]!, traceable: false }, staged[0]!.inventionTraces[1]!],
      }],
    });
    expect(untraceableResearch.gate.checks.find((check) => check.id === 'research-invention-with-traceable-chain')?.ok).toBe(false);

    const noReinvention = evaluateKnowledgeGate({
      natural,
      staged: [{
        ...staged[0]!,
        signals: { ...staged[0]!.signals, knowledgeInvented: [inventedResearch] },
      }],
    });
    expect(noReinvention.gate.checks.find((check) => check.id === 'reinvention-after-loss')?.ok).toBe(false);
  });

  it('rejects a staged loss whose matching reinvention is earlier than the loss or lives in another seed', () => {
    const inventedResearch = {
      monthIndex: 4, knowledgeId: 'shinobi-m6:knowledge-06', origin: 'research', inventorId: 'c1', projectId: 'project_000001',
    };
    const inventedReinvention = {
      monthIndex: 4, knowledgeId: 'shinobi-m6:knowledge-05', origin: 'reinvention', inventorId: 'c1', projectId: 'project_000002',
    };
    const traceAt = (origin: string, knowledgeId: string, projectId: string, inventionMonthIndex: number) => ({
      knowledgeId, origin, projectId, startMonthIndex: 1, inventionMonthIndex,
      materialConsumptionMonths: [2], traceable: true,
    });
    const natural = [knowledgeSeed('m6-short-1')];
    const lossAt = (monthIndex: number) => knowledgeSeed('m6-know-1', {
      evidenceKind: 'staged',
      signals: {
        knowledgeInvented: [inventedResearch, inventedReinvention],
        knowledgeLost: [{ monthIndex, knowledgeId: 'shinobi-m6:knowledge-05', reason: 'carriers_dead' }],
        researchStartedAny: 2,
      },
      inventionTraces: [
        traceAt('research', 'shinobi-m6:knowledge-06', 'project_000001', 4),
        traceAt('reinvention', 'shinobi-m6:knowledge-05', 'project_000002', 4),
      ],
    });

    const reinventionBeforeLoss = evaluateKnowledgeGate({ natural, staged: [lossAt(6)] });
    expect(reinventionBeforeLoss.gate.checks.find((check) => check.id === 'reinvention-after-loss')?.ok).toBe(false);
    expect(reinventionBeforeLoss.gate.status).toBe('failed');

    const reinventionAtLossMonth = evaluateKnowledgeGate({ natural, staged: [lossAt(4)] });
    expect(reinventionAtLossMonth.gate.checks.find((check) => check.id === 'reinvention-after-loss')?.ok).toBe(true);

    const reinventionInAnotherSeed = evaluateKnowledgeGate({
      natural,
      staged: [
        knowledgeSeed('m6-know-1', {
          evidenceKind: 'staged',
          signals: {
            knowledgeInvented: [inventedResearch],
            knowledgeLost: [{ monthIndex: 1, knowledgeId: 'shinobi-m6:knowledge-05', reason: 'carriers_dead' }],
            researchStartedAny: 1,
          },
          inventionTraces: [traceAt('research', 'shinobi-m6:knowledge-06', 'project_000001', 4)],
        }),
        knowledgeSeed('m6-know-2', {
          evidenceKind: 'staged',
          signals: { knowledgeInvented: [inventedReinvention], knowledgeLost: [], researchStartedAny: 0 },
          inventionTraces: [traceAt('reinvention', 'shinobi-m6:knowledge-05', 'project_000002', 8)],
        }),
      ],
    });
    expect(reinventionInAnotherSeed.gate.checks.find((check) => check.id === 'reinvention-after-loss')?.ok).toBe(false);
  });

  it('property: pairs each staged loss with a traceable same-seed, same-knowledge reinvention at or after the loss month', () => {
    const natural = [knowledgeSeed('m6-short-1')];
    fc.assert(fc.property(
      fc.integer({ min: 0, max: 40 }),
      fc.integer({ min: 0, max: 40 }),
      fc.boolean(),
      fc.constantFrom('shinobi-m6:knowledge-05', 'shinobi-m6:knowledge-06'),
      fc.constantFrom('shinobi-m6:knowledge-05', 'shinobi-m6:knowledge-06'),
      (lossMonth, reinventionMonth, sameSeed, lossKnowledgeId, reinventionKnowledgeId) => {
        const traceAt = (origin: string, knowledgeId: string, projectId: string, inventionMonthIndex: number) => ({
          knowledgeId, origin, projectId,
          startMonthIndex: Math.max(0, inventionMonthIndex - 2),
          inventionMonthIndex,
          materialConsumptionMonths: [Math.max(0, inventionMonthIndex - 1)],
          traceable: true,
        });
        const inventedAt = (origin: string, knowledgeId: string, projectId: string, monthIndex: number) => ({
          monthIndex, knowledgeId, origin, inventorId: 'c1', projectId,
        });
        const researchTrace = traceAt('research', 'shinobi-m6:knowledge-06', 'project_000001', 4);
        const reinventionTrace = traceAt('reinvention', reinventionKnowledgeId, 'project_000002', reinventionMonth);
        const lossSeed = knowledgeSeed('m6-know-1', {
          evidenceKind: 'staged',
          signals: {
            knowledgeInvented: [
              inventedAt('research', 'shinobi-m6:knowledge-06', 'project_000001', 4),
              ...(sameSeed ? [inventedAt('reinvention', reinventionKnowledgeId, 'project_000002', reinventionMonth)] : []),
            ],
            knowledgeLost: [{ monthIndex: lossMonth, knowledgeId: lossKnowledgeId, reason: 'carriers_dead' }],
            researchStartedAny: 1,
          },
          inventionTraces: sameSeed ? [researchTrace, reinventionTrace] : [researchTrace],
        });
        const otherSeed = knowledgeSeed('m6-know-2', {
          evidenceKind: 'staged',
          signals: {
            knowledgeInvented: sameSeed ? [] : [inventedAt('reinvention', reinventionKnowledgeId, 'project_000002', reinventionMonth)],
            knowledgeLost: [],
            researchStartedAny: 0,
          },
          inventionTraces: sameSeed ? [] : [reinventionTrace],
        });
        const result = evaluateKnowledgeGate({ natural, staged: [lossSeed, otherSeed] });
        const expected = sameSeed
          && reinventionKnowledgeId === lossKnowledgeId
          && reinventionMonth >= lossMonth;
        return result.gate.checks.find((check) => check.id === 'reinvention-after-loss')?.ok === expected;
      },
    ), { numRuns: 40, seed: 20261218 });
  });
});

describe('M6 village gate (M6-AC-04)', () => {
  const finding = {
    seed: 'm6-campaign-1',
    evidenceKind: 'natural' as const,
    trigger: 'player' as const,
    settlementId: 'shinobi-m6:settlement-v1',
    parentSettlementId: S1,
    provinceId: 'shinobi-m1:location-river-crossing',
    governorCharacterId: 'c9',
    governorHeldOfficeBefore: false,
    settlementsAfter: 7,
    officesAfter: 7,
    villagesAfter: 1,
    currencyAfter: 144,
    totalPopulationAfter: 6000,
    monthIndex: 2,
  };
  const playerSeed = {
    seed: 'm6-campaign-1',
    evidenceKind: 'natural' as const,
    status: 'completed' as const,
    invariantProblems: [],
    findings: [finding],
    currencyTotal: 144,
    totalPopulation: 6000,
    settlements: 7,
    offices: 7,
  };
  const npcSeed = {
    seed: 'm6-found-1',
    evidenceKind: 'staged' as const,
    status: 'completed' as const,
    invariantProblems: [],
    findings: [{ ...finding, seed: 'm6-found-1', evidenceKind: 'staged' as const, trigger: 'emergence' as const, monthIndex: 18 }],
    currencyTotal: 144,
    totalPopulation: 6000,
    settlements: 7,
    offices: 7,
  };

  it('passes with both paths, seven settlements/offices, a non-office governor and conservation; fails any violation', () => {
    const good = evaluateVillageGate({ player: [playerSeed], npc: [npcSeed] });
    expect(good.gate.status).toBe('passed');
    expect(good.uiPathCoveredByCli).toBe(false);

    const officeGovernor = evaluateVillageGate({
      player: [playerSeed],
      npc: [{ ...npcSeed, findings: [{ ...npcSeed.findings[0]!, governorHeldOfficeBefore: true }] }],
    });
    expect(officeGovernor.gate.checks.find((check) => check.id === 'governor-is-not-office-holder')?.ok).toBe(false);

    const sixSettlements = evaluateVillageGate({ player: [playerSeed], npc: [{ ...npcSeed, findings: [{ ...npcSeed.findings[0]!, settlementsAfter: 6 }] }] });
    expect(sixSettlements.gate.checks.find((check) => check.id === 'seven-settlements-and-seven-offices')?.ok).toBe(false);

    const lostCurrency = evaluateVillageGate({ player: [{ ...playerSeed, currencyTotal: 132 }], npc: [npcSeed] });
    expect(lostCurrency.gate.checks.find((check) => check.id === 'currency-and-population-conserved')?.ok).toBe(false);

    const noNpc = evaluateVillageGate({ player: [playerSeed], npc: [{ ...npcSeed, findings: [] }] });
    expect(noNpc.gate.checks.find((check) => check.id === 'npc-staged-village-path')?.ok).toBe(false);
  });
});

describe('M6 report structure: natural/staged labels, seed freeze and failure honesty', () => {
  const protocolNatural = buildProtocolStamp({
    seeds: M6_PROTOCOL_SEEDS.emergence,
    expectedSeeds: M6_PROTOCOL_SEEDS.emergence,
    months: M6_PROTOCOL_MONTHS.emergence,
    expectedMonths: M6_PROTOCOL_MONTHS.emergence,
  });
  const passedGate = { gate: 'M6-AC-01', status: 'passed' as const, checks: [{ id: 'ok', ok: true, detail: 'ok' }] };
  const seedShape = (seed: string, evidenceKind: 'natural' | 'staged', extra: Partial<{ invariantProblems: string[]; status: 'completed' | 'failed' | 'passed' }> = {}) => ({
    seed,
    evidenceKind,
    status: extra.status ?? 'completed' as const,
    invariantProblems: extra.invariantProblems ?? [],
    signals: { nationChangeTimeline: [], institutionFoundedEmergence: 1 },
  });

  function validReport(): M6ScenarioReportShape {
    return {
      scenario: 'emergence',
      evidenceKind: 'natural',
      status: 'passed',
      protocol: protocolNatural,
      gate: passedGate,
      invariantProblems: [],
      seeds: M6_PROTOCOL_SEEDS.emergence.map((seed) => seedShape(seed, 'natural')),
    };
  }

  it('accepts a well-formed passed natural report and rejects mislabels, unfrozen seeds and invariant violations', () => {
    expect(validateScenarioReport(validReport())).toEqual([]);

    const mislabelled = { ...validReport(), evidenceKind: 'staged' as const };
    expect(validateScenarioReport(mislabelled).some((problem) => problem.includes('must be labelled natural'))).toBe(true);

    const mixed = validReport();
    const mixedComponent = validateScenarioReport({
      ...mixed,
      scenario: 'village',
      evidenceKind: 'mixed',
      components: {
        player: { evidenceKind: 'natural', protocol: protocolNatural, seeds: [seedShape('m6-campaign-1', 'natural')] },
        npc: { evidenceKind: 'staged', protocol: protocolNatural, seeds: [seedShape('m6-found-1', 'natural')] },
      },
    });
    expect(mixedComponent.some((problem) => problem.includes('only accepts staged'))).toBe(true);

    const frozenLie = validateScenarioReport({
      ...validReport(),
      protocol: { ...protocolNatural, seedsFrozen: true, seeds: ['m6-campaign-1'] },
    });
    expect(frozenLie.some((problem) => problem.includes('seedsFrozen is inconsistent'))).toBe(true);

    const hiddenViolation = validateScenarioReport({
      ...validReport(),
      seeds: [seedShape('m6-campaign-1', 'natural', { invariantProblems: ['month 3: currency 145 != 144'], status: 'passed' })],
    });
    expect(hiddenViolation.some((problem) => problem.includes('invariant violations but claims status passed'))).toBe(true);

    const failedGateClaim = validateScenarioReport({ ...validReport(), gate: { ...passedGate, status: 'failed' } });
    expect(failedGateClaim.some((problem) => problem.includes('claims passed despite a failed gate'))).toBe(true);

    const unfrozenClaim = validateScenarioReport({
      ...validReport(),
      protocol: { ...protocolNatural, seedsFrozen: false, seeds: ['m6-custom'], protocolCompliant: false, monthsMatchProtocol: false },
    });
    expect(unfrozenClaim.some((problem) => problem.includes('without protocol-compliant seeds'))).toBe(true);
  });

  it('renders per-seed staging roles and disclosure notes in report.md', () => {
    const markdown = renderScenarioMarkdown({
      ...validReport(),
      scenario: 'war',
      evidenceKind: 'staged',
      seeds: [],
      seedRoles: [{
        seed: 'm6-war-3',
        staging: 'npc_declares_then_propose_peace',
        evidenceKind: 'staged',
        playerOrNpc: 'npc_declares_then_player_propose_peace',
      }],
      disclosure: 'traceKnowledgeInventions scope: inventionMonthIndex is the knowledge_invented event month.',
    });
    expect(markdown).toContain('## Seed roles');
    expect(markdown).toContain('- m6-war-3: staging=`npc_declares_then_propose_peace`');
    expect(markdown).toContain('npc_declares_then_player_propose_peace');
    expect(markdown).toContain('- Disclosure: traceKnowledgeInventions scope:');
  });

  it('runs a bounded real emergence scenario through the report tool and stamps non-frozen seeds honestly', () => {
    const outputs = runM6ScenarioReport({ scenario: 'emergence', seeds: ['m6-bounded-contract'], months: 2 });
    expect(outputs).toHaveLength(1);
    const output = outputs[0]!;
    expect(output.scenario).toBe('emergence');
    const report = output.report as unknown as M6ScenarioReportShape & { seeds: { evidenceKind: string; monthsCompleted: number; source: string }[] };
    expect(report.evidenceKind).toBe('natural');
    expect(report.protocol).toMatchObject({ seedsFrozen: false, monthsMatchProtocol: false, protocolCompliant: false });
    expect(report.status).toBe('failed');
    expect(report.seeds).toHaveLength(1);
    expect(report.seeds[0]!.evidenceKind).toBe('natural');
    expect(validateScenarioReport(report)).toEqual([]);
    const markdown = renderScenarioMarkdown(output.report);
    expect(markdown).toContain('# M6 scenario report — emergence');
    expect(markdown).toContain('Protocol compliant: `false`');
  }, 60_000);
});

describe('M6 staged NPC war state construction (S-B npc_declares)', () => {
  it('property: every generated seed yields a schema-valid staged state whose capitals satisfy the declaration stock gate and provocation threshold', () => {
    const registry = createM6ContentRegistry();
    const declaration = M6_CONTENT_RULES.war.declaration;
    fc.assert(fc.property(fc.string({ minLength: 1, maxLength: 40 }), (seed) => {
      const base = createM6World({ seed, registry });
      const staged = stageNpcWarState(base, seed);
      expect(staged.civics.nations.length).toBe(2);
      for (const nation of staged.civics.nations) {
        expect(nation.legitimacyBP).toBeLessThan(declaration.provocationLegitimacyBelowBP);
        const capitalAccounts = staged.economy.accounts.filter((account) =>
          account.kind === 'settlement' && account.settlementId === nation.capitalSettlementId);
        for (const resourceId of [FOOD, MATERIALS]) {
          const account = capitalAccounts.find((candidate) => candidate.resourceId === resourceId);
          expect(account).toBeDefined();
          expect(account!.balance).toBe(M6_NPC_WAR_STAGED_CAPITAL_STOCK);
          expect(staged.economy.ledgerCheckpoint.balancesByAccountId[account!.accountId]).toBe(M6_NPC_WAR_STAGED_CAPITAL_STOCK);
        }
        const food = capitalAccounts.find((candidate) => candidate.resourceId === FOOD)!.balance;
        const materials = capitalAccounts.find((candidate) => candidate.resourceId === MATERIALS)!.balance;
        expect(food).toBeGreaterThanOrEqual(declaration.capitalMinFood);
        expect(materials).toBeGreaterThanOrEqual(declaration.capitalMinMaterials);
      }
      // The staged stock must be enough to survive the declaration window: the
      // fresh world drains S1 materials to 0 by month 6 and S4 food below 16 by
      // month 8, so a staging below the window drain would silently stop draws.
      expect(M6_NPC_WAR_STAGED_CAPITAL_STOCK).toBeGreaterThanOrEqual(
        declaration.capitalMinMaterials * M6_PROTOCOL_MONTHS.warMaxAfterDeclaration,
      );
    }), { numRuns: 5 });
  }, 60_000);

  it('rejects an unmirrored stock top-up (checkpoint reconciliation) and a fresh world misses the provocation floor', () => {
    const registry = createM6ContentRegistry();
    const base = createM6World({ seed: 'm6-war-2', registry });
    expect(() => stageM6State(base, (draft) => {
      const account = draft.economy.accounts.find((candidate) => candidate.kind === 'settlement' && candidate.resourceId === MATERIALS);
      if (account === undefined) throw new Error('no settlement materials account');
      account.balance += 100;
    }, 'unmirrored-stock')).toThrow(/does not reconcile with checkpoint and ledger/);
    expect(base.civics.nations.some((nation) => nation.legitimacyBP >= M6_CONTENT_RULES.war.declaration.provocationLegitimacyBelowBP)).toBe(true);
  });
});

describe('M6 scenario signal extraction', () => {
  it('counts institution triggers, village triggers, war declarations and knowledge origins without collapsing them', () => {
    const signals = extractScenarioSignals([
      fakeEvent({ type: 'institution_founded', monthIndex: 2, payload: { trigger: 'emergence' } }),
      fakeEvent({ type: 'institution_founded', monthIndex: 3, payload: { trigger: 'player' } }),
      fakeEvent({ type: 'village_founded', monthIndex: 4, payload: { trigger: 'emergence' } }),
      fakeEvent({ type: 'village_founded', monthIndex: 5, payload: { trigger: 'player' } }),
      fakeEvent({ type: 'war_declared', monthIndex: 6, payload: { reason: 'player', warId: 'war_000001' } }),
      fakeEvent({ type: 'war_declared', monthIndex: 7, payload: { reason: 'legitimacy', warId: 'war_000002' } }),
      fakeEvent({ type: 'research_started', monthIndex: 1, payload: { trigger: 'emergence', projectId: 'p1', knowledgeId: 'k', institutionId: 'i' } }),
      fakeEvent({ type: 'knowledge_invented', monthIndex: 4, payload: { knowledgeId: 'k', origin: 'research', inventorId: 'c', projectId: 'p1' } }),
      fakeEvent({ type: 'knowledge_invented', monthIndex: 8, payload: { knowledgeId: 'k', origin: 'reinvention', inventorId: 'c', projectId: 'p2' } }),
      fakeEvent({ type: 'knowledge_lost', monthIndex: 9, payload: { knowledgeId: 'k', reason: 'archive_dissolved' } }),
    ]);
    expect(signals.institutionFoundedAny).toBe(2);
    expect(signals.institutionFoundedEmergence).toBe(1);
    expect(signals.institutionFoundedPlayer).toBe(1);
    expect(signals.firstInstitutionMonth).toBe(2);
    expect(signals.firstEmergenceInstitutionMonth).toBe(2);
    expect(signals.npcVillageFoundings).toBe(1);
    expect(signals.playerVillageFoundings).toBe(1);
    expect(signals.npcVillageFoundingMonths).toEqual([4]);
    expect(signals.warDeclared).toBe(2);
    expect(signals.warDeclaredPlayer).toBe(1);
    expect(signals.warDeclaredNpc).toBe(1);
    expect(signals.researchStartedAny).toBe(1);
    expect(signals.researchStartedEmergence).toBe(1);
    expect(signals.knowledgeInvented.map((entry) => entry.origin)).toEqual(['research', 'reinvention']);
    expect(signals.knowledgeLost).toEqual([{ monthIndex: 9, knowledgeId: 'k', reason: 'archive_dissolved' }]);
    expect(signals.nationChangeTimeline).toEqual([]);
  });
});
