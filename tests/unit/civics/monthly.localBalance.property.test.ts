import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import {
  CIVICS_BLUEPRINT_IDS,
  CIVICS_INITIAL_KNOWLEDGE_IDS,
  CIVICS_KNOWLEDGE_IDS,
  type CivicsBlueprintId,
  type CivicsInstitution,
  type CivicsKnowledge,
  type CivicsKnowledgeId,
  type CivicsKnowledgeStatus,
  type CivicsResearch,
  type CivicsState,
} from '../../../src/simulation/civics/types';
import {
  runM6CivicsMonthly,
  type CivicsMonthlyAccount,
  type CivicsMonthlyCharacter,
  type CivicsMonthlyContent,
  type CivicsMonthlyInput,
  type M6CivicsMonthlyResult,
  type CivicsMonthlySettlement,
} from '../../../src/simulation/civics/monthly';
import { CIVICS_RESOURCE_IDS } from '../../../src/simulation/civics/economyEffects';
import { deriveStableId, formatSequenceId } from '../../../src/simulation/core/ids';
import { createM6ContentRegistry, m6Content } from '../../../src/simulation/core/m6Content';
import { advanceM6Month, type M6ArchiveBudgetContext } from '../../../src/simulation/core/m6Engine';
import { createM6World } from '../../../src/simulation/core/m6WorldCreation';
import {
  M6_MAX_INSTITUTIONS,
  M6_MAX_KNOWLEDGE_CARRIERS,
  M6_MAX_RESEARCH_PROJECTS,
  M6_MAX_SETTLEMENTS,
  M6_MAX_SETTLEMENTS_PER_PROVINCE,
  M6_MAX_TRUCES,
  M6_MAX_VILLAGES,
  M6_MAX_WARS,
  type M6WorldState,
} from '../../../src/simulation/core/m6Types';

const RAW_CONTENT = m6Content();
const RAW_RULES = RAW_CONTENT.rules();
const PROVINCE = 'shinobi-m6:province-fixture';
const S1 = 'shinobi-m6:settlement-fixture-1';
const S2 = 'shinobi-m6:settlement-fixture-2';
const OFFICE_1 = 'shinobi-m6:office-fixture-1';
const OFFICE_2 = 'shinobi-m6:office-fixture-2';
const AUTHORITY_GROUP = 'shinobi-m3:authority-office';
const ACADEMY_BLUEPRINT = 'shinobi-m6:blueprint-academy';

const CHARACTER_IDS = Array.from({ length: 8 }, (_, index) => `character-fixture-${index + 1}`);
const RESOURCE_IDS = [
  CIVICS_RESOURCE_IDS.food,
  CIVICS_RESOURCE_IDS.materials,
  CIVICS_RESOURCE_IDS.currency,
] as const;
const RESEARCH_TARGETS: readonly CivicsKnowledgeId[] = [
  'shinobi-m6:knowledge-05',
  'shinobi-m6:knowledge-06',
  'shinobi-m6:knowledge-07',
  'shinobi-m6:knowledge-08',
  'shinobi-m6:knowledge-09',
  'shinobi-m6:knowledge-11',
];

const CONTENT: CivicsMonthlyContent = {
  blueprints: RAW_CONTENT.blueprints() as unknown as CivicsMonthlyContent['blueprints'],
  knowledgeEntries: RAW_CONTENT.knowledgeEntries() as unknown as CivicsMonthlyContent['knowledgeEntries'],
  rules: {
    emergenceBP: RAW_RULES.emergenceBP,
    maxNpcInstitutionFoundingsPerMonth: RAW_RULES.maxNpcInstitutionFoundingsPerMonth,
    adultAgeMonths: RAW_RULES.adultAgeMonths,
    blueprintLifecycle: {
      unpaidMonthsToDecline: RAW_RULES.blueprintLifecycle.unpaidMonthsToDecline,
      vacantMonthsToDissolve: RAW_RULES.blueprintLifecycle.vacantMonthsToDissolve,
      decliningMonthsToDissolve: RAW_RULES.blueprintLifecycle.decliningMonthsToDissolve,
    },
    founding: { ...RAW_RULES.founding },
    villageRates: {
      food: { ...RAW_RULES.villageRates.food },
      materials: { ...RAW_RULES.villageRates.materials },
      currency: { ...RAW_RULES.villageRates.currency },
    },
    legitimacy: { ...RAW_RULES.legitimacy },
    secession: { ...RAW_RULES.secession },
    initialNations: RAW_RULES.initialNations.map((nation) => ({
      nationId: nation.nationId,
      memberSettlementIds: [...nation.memberSettlementIds],
      capitalSettlementId: nation.capitalSettlementId,
      rulingClanId: nation.rulingClanId,
      legitimacyBP: nation.legitimacyBP,
    })),
    war: {
      declaration: { ...RAW_RULES.war.declaration },
      supply: { ...RAW_RULES.war.supply },
      strength: { ...RAW_RULES.war.strength },
      campaign: { ...RAW_RULES.war.campaign },
      casualties: { ...RAW_RULES.war.casualties },
      peace: { ...RAW_RULES.war.peace },
    },
    research: { ...RAW_RULES.research },
  },
  limits: {
    maxInstitutions: M6_MAX_INSTITUTIONS,
    maxKnowledgeCarriers: M6_MAX_KNOWLEDGE_CARRIERS,
    maxResearchProjects: M6_MAX_RESEARCH_PROJECTS,
    maxWars: M6_MAX_WARS,
    maxTruces: M6_MAX_TRUCES,
    maxVillages: M6_MAX_VILLAGES,
    maxSettlements: M6_MAX_SETTLEMENTS,
    maxSettlementsPerProvince: M6_MAX_SETTLEMENTS_PER_PROVINCE,
    provinces: [PROVINCE],
    provinceAdjacency: { [PROVINCE]: [] },
  },
};

const ZERO_RNG = { nextInt: () => 0 };
const UNPAID_TO_DECLINE = RAW_RULES.blueprintLifecycle.unpaidMonthsToDecline;

interface GeneratedCase {
  readonly settlementCount: number;
  readonly monthIndex: number;
  readonly balances: readonly (readonly number[])[];
  readonly thirdKind: string;
  readonly unpaidRaw: number;
  readonly projectCount: number;
  readonly projectTargetPicks: readonly number[];
  readonly skillOffsets: readonly number[];
}

function accountKey(settlementId: string, resourceId: string): string {
  return `${settlementId}|${resourceId}`;
}

function accountIdFor(settlementId: string, resourceId: string): string {
  return deriveStableId('account', `${settlementId}|${resourceId}`);
}

function buildKnowledge(): CivicsKnowledge[] {
  return CIVICS_KNOWLEDGE_IDS.map((knowledgeId): CivicsKnowledge => {
    const initial = (CIVICS_INITIAL_KNOWLEDGE_IDS as readonly string[]).includes(knowledgeId);
    return {
      knowledgeId,
      status: (initial ? 'known' : 'unknown') as CivicsKnowledgeStatus,
      inventedMonthIndex: initial ? 0 : null,
      inventorId: null,
      carrierIds: initial ? [CHARACTER_IDS[0]!] : [],
      archivedInInstitutionId: null,
    };
  });
}

function buildCharacters(skillOffsets: readonly number[]): CivicsMonthlyCharacter[] {
  return CHARACTER_IDS.map((characterId, index) => ({
    characterId,
    alive: true,
    ageMonths: 300,
    locationId: PROVINCE,
    imprisoned: false,
    skillXP: 60 + (skillOffsets[index] ?? 0),
  }));
}

interface BuiltCase {
  readonly input: CivicsMonthlyInput;
  readonly academyUnpaidInput: number;
  readonly projectCount: number;
}

function buildCase(raw: GeneratedCase): BuiltCase {
  const settlementCount = raw.settlementCount === 2 ? 2 : 1;
  const settlementIds = [S1, S2].slice(0, settlementCount);
  const settlements: CivicsMonthlySettlement[] = settlementIds.map((settlementId) => ({
    settlementId,
    provinceId: PROVINCE,
    population: 50,
  }));

  const balances: number[][] = settlementIds.map((_, settlementIndex) => {
    const tuple = raw.balances[settlementIndex] ?? [];
    return [0, 1, 2].map((resourceIndex) => tuple[resourceIndex] ?? 0);
  });
  const accounts: CivicsMonthlyAccount[] = [];
  for (let settlementIndex = 0; settlementIndex < settlementCount; settlementIndex += 1) {
    for (let resourceIndex = 0; resourceIndex < 3; resourceIndex += 1) {
      accounts.push({
        settlementId: settlementIds[settlementIndex]!,
        resourceId: RESOURCE_IDS[resourceIndex]!,
        balance: balances[settlementIndex]![resourceIndex]!,
      });
    }
  }

  // Keep the primary academy active (unpaid or near-decline input variants are
  // still legal states; with a food balance of 0 an input of 2 would tip it
  // into declining this month, so clamp that corner to 1).
  const academySettlement = S1;
  const academyFood = balances[0]![0]!;
  const academyUnpaidInput = academyFood === 0 ? Math.min(raw.unpaidRaw, 1) : raw.unpaidRaw;

  let nextInstitutionSerial = 1;
  const institutions: CivicsInstitution[] = [];
  const addInstitution = (
    blueprintId: CivicsBlueprintId,
    settlementId: string,
    roles: Record<string, string | null>,
    unpaidMonths: number,
  ): string => {
    const institutionId = formatSequenceId('institution', nextInstitutionSerial);
    nextInstitutionSerial += 1;
    institutions.push({
      institutionId,
      blueprintId,
      settlementId,
      status: 'active',
      foundedMonthIndex: 0,
      roles,
      unpaidMonths,
      vacantMonths: 0,
      decliningMonths: 0,
    });
    return institutionId;
  };

  const academyIds: string[] = [];
  academyIds.push(addInstitution(
    'shinobi-m6:blueprint-academy',
    academySettlement,
    { 'scholar-1': CHARACTER_IDS[0]!, 'scholar-2': CHARACTER_IDS[1]! },
    academyUnpaidInput,
  ));
  addInstitution(
    'shinobi-m6:blueprint-granary',
    academySettlement,
    { steward: CHARACTER_IDS[2]! },
    0,
  );

  let thirdKind = raw.thirdKind;
  if (settlementCount === 1 && thirdKind === 'academy') thirdKind = 'none';
  if (thirdKind !== 'none') {
    const thirdSettlement = settlementCount === 2 ? S2 : S1;
    if (thirdKind === 'academy') {
      academyIds.push(addInstitution(
        'shinobi-m6:blueprint-academy',
        thirdSettlement,
        { 'scholar-1': CHARACTER_IDS[3]!, 'scholar-2': CHARACTER_IDS[4]! },
        0,
      ));
    } else if (thirdKind === 'garrison') {
      addInstitution(
        'shinobi-m6:blueprint-garrison',
        thirdSettlement,
        { captain: CHARACTER_IDS[3]! },
        0,
      );
    } else {
      addInstitution(
        'shinobi-m6:blueprint-council',
        thirdSettlement,
        { speaker: CHARACTER_IDS[3]! },
        0,
      );
    }
  }

  const effectiveProjectCount = Math.min(
    Math.max(0, raw.projectCount),
    academyIds.length,
    RESEARCH_TARGETS.length,
  );
  const targets: CivicsKnowledgeId[] = [];
  for (let projectIndex = 0; projectIndex < effectiveProjectCount; projectIndex += 1) {
    let pick = (raw.projectTargetPicks[projectIndex] ?? 0) % RESEARCH_TARGETS.length;
    while (targets.includes(RESEARCH_TARGETS[pick]!)) {
      pick = (pick + 1) % RESEARCH_TARGETS.length;
    }
    targets.push(RESEARCH_TARGETS[pick]!);
  }
  const research: CivicsResearch[] = targets.map((knowledgeId, projectIndex) => ({
    projectId: formatSequenceId('project', projectIndex + 1),
    institutionId: academyIds[projectIndex]!,
    knowledgeId,
    startedMonthIndex: 0,
    points: 0,
    stalledMonths: 0,
    overshootMonths: 0,
  }));

  const offices = settlementIds.map((settlementId, settlementIndex) => ({
    officeId: settlementIndex === 0 ? OFFICE_1 : OFFICE_2,
    settlementId,
    holderId: settlementIndex === 0 ? CHARACTER_IDS[0]! : CHARACTER_IDS[5]!,
    mutuallyExclusiveGroupId: AUTHORITY_GROUP,
  }));
  const memberships = offices.map((office) => ({
    officeId: office.officeId,
    characterId: office.holderId,
    status: 'active' as const,
  }));
  const settlementAuthorityById: Record<string, string> = {};
  for (const office of offices) settlementAuthorityById[office.settlementId] = office.officeId;

  const civics: CivicsState = {
    nextNationSerial: 1,
    nextInstitutionSerial,
    nextWarSerial: 1,
    nextProjectSerial: research.length + 1,
    nations: [],
    villages: [],
    institutions,
    knowledge: buildKnowledge(),
    research,
    wars: [],
    truces: [],
    casualtiesTotal: 0,
    lastVillageFoundedMonthIndex: null,
    parentCooldowns: [],
  };

  const input: CivicsMonthlyInput = {
    monthIndex: raw.monthIndex,
    controlledCharacterId: null,
    characters: buildCharacters(raw.skillOffsets),
    clans: [],
    clanMemberships: [],
    offices,
    memberships,
    settlementAuthorityById,
    delegations: [],
    settlements,
    accounts,
    civics,
    teachingCompletions: [],
    content: CONTENT,
    rng: ZERO_RNG,
  };

  return { input, academyUnpaidInput, projectCount: research.length };
}

function registerReplayAccounts(
  input: CivicsMonthlyInput,
  result: M6CivicsMonthlyResult,
): { balances: Map<string, number>; keyByAccountId: Map<string, string> } {
  const balances = new Map<string, number>();
  const keyByAccountId = new Map<string, string>();
  const register = (settlementId: string, resourceId: string, balance: number, accountId?: string): void => {
    const key = accountKey(settlementId, resourceId);
    balances.set(key, balance);
    keyByAccountId.set(accountId ?? accountIdFor(settlementId, resourceId), key);
  };
  for (const account of input.accounts) {
    register(account.settlementId, account.resourceId, account.balance);
  }
  for (const addition of result.villageAdditions) {
    for (const account of addition.accounts) {
      register(account.settlementId, account.resourceId, account.balance, account.accountId);
    }
  }
  return { balances, keyByAccountId };
}

function assertSequentialSolvency(
  input: CivicsMonthlyInput,
  result: M6CivicsMonthlyResult,
): void {
  const { balances, keyByAccountId } = registerReplayAccounts(input, result);
  for (const [index, operation] of result.economyOperations.entries()) {
    if (operation.kind === 'production' || operation.kind === 'consumption') {
      const key = accountKey(operation.settlementId, operation.resourceId);
      const before = balances.get(key);
      expect(before, `operation ${index} ${operation.kind} targets unknown account ${key}`).toBeDefined();
      const after = operation.kind === 'production'
        ? before! + operation.amount
        : before! - operation.amount;
      expect(
        after,
        `operation ${index} ${operation.kind} ${key} amount=${operation.amount} before=${before} after=${after}`,
      ).toBeGreaterThanOrEqual(0);
      balances.set(key, after);
      continue;
    }
    const sourceKey = keyByAccountId.get(operation.sourceAccountId);
    const destinationKey = keyByAccountId.get(operation.destinationAccountId);
    expect(sourceKey, `transfer ${index} source ${operation.sourceAccountId}`).toBeDefined();
    expect(destinationKey, `transfer ${index} destination ${operation.destinationAccountId}`).toBeDefined();
    const sourceBefore = balances.get(sourceKey!)!;
    expect(
      sourceBefore,
      `transfer ${index} source ${sourceKey} quantity=${operation.quantity} before=${sourceBefore}`,
    ).toBeGreaterThanOrEqual(operation.quantity);
    balances.set(sourceKey!, sourceBefore - operation.quantity);
    balances.set(destinationKey!, balances.get(destinationKey!)! + operation.quantity);
  }
}

function assertAggregateBudget(
  input: CivicsMonthlyInput,
  result: M6CivicsMonthlyResult,
): void {
  const starting = new Map<string, number>();
  for (const account of input.accounts) {
    starting.set(accountKey(account.settlementId, account.resourceId), account.balance);
  }
  for (const addition of result.villageAdditions) {
    for (const account of addition.accounts) {
      starting.set(accountKey(account.settlementId, account.resourceId), account.balance);
    }
  }
  const keyByAccountId = new Map<string, string>();
  for (const key of starting.keys()) {
    const separator = key.indexOf('|');
    const settlementId = key.slice(0, separator);
    const resourceId = key.slice(separator + 1);
    keyByAccountId.set(accountIdFor(settlementId, resourceId), key);
  }
  for (const addition of result.villageAdditions) {
    for (const account of addition.accounts) {
      keyByAccountId.set(account.accountId, accountKey(account.settlementId, account.resourceId));
    }
  }

  const totals = new Map<string, { production: number; consumption: number; netOut: number }>();
  const entryFor = (key: string) => {
    let entry = totals.get(key);
    if (!entry) {
      entry = { production: 0, consumption: 0, netOut: 0 };
      totals.set(key, entry);
    }
    return entry;
  };
  for (const operation of result.economyOperations) {
    if (operation.kind === 'production' || operation.kind === 'consumption') {
      const entry = entryFor(accountKey(operation.settlementId, operation.resourceId));
      if (operation.kind === 'production') entry.production += operation.amount;
      else entry.consumption += operation.amount;
      continue;
    }
    const sourceKey = keyByAccountId.get(operation.sourceAccountId);
    const destinationKey = keyByAccountId.get(operation.destinationAccountId);
    expect(sourceKey, `transfer source ${operation.sourceAccountId}`).toBeDefined();
    expect(destinationKey, `transfer destination ${operation.destinationAccountId}`).toBeDefined();
    entryFor(sourceKey!).netOut += operation.quantity;
    entryFor(destinationKey!).netOut -= operation.quantity;
  }

  const keys = [...new Set([...starting.keys(), ...totals.keys()])].sort();
  for (const key of keys) {
    const totalsForKey = totals.get(key) ?? { production: 0, consumption: 0, netOut: 0 };
    const start = starting.get(key) ?? 0;
    expect(
      totalsForKey.consumption + totalsForKey.netOut,
      `account ${key} consumption=${totalsForKey.consumption} netOut=${totalsForKey.netOut} start=${start} production=${totalsForKey.production}`,
    ).toBeLessThanOrEqual(start + totalsForKey.production);
  }
}

function assertResearchHostsActive(result: M6CivicsMonthlyResult): void {
  const institutionById = new Map(result.civics.institutions.map((entry) => [entry.institutionId, entry] as const));
  for (const project of result.civics.research) {
    const host = institutionById.get(project.institutionId);
    expect(host, `project ${project.projectId} host ${project.institutionId}`).toBeDefined();
    expect(host!.status, `project ${project.projectId} host status`).toBe('active');
    expect(host!.blueprintId, `project ${project.projectId} host blueprint`).toBe(ACADEMY_BLUEPRINT);
  }
}

function hasResearchThenLaterConsumption(result: M6CivicsMonthlyResult): boolean {
  const consumptionCounts = new Map<string, number>();
  for (const operation of result.economyOperations) {
    if (operation.kind !== 'consumption' || operation.resourceId !== CIVICS_RESOURCE_IDS.materials) continue;
    const key = accountKey(operation.settlementId, operation.resourceId);
    const count = (consumptionCounts.get(key) ?? 0) + 1;
    if (count >= 2) return true;
    consumptionCounts.set(key, count);
  }
  return false;
}

const GENERATED_CASE = fc.record({
  settlementCount: fc.constantFrom(1, 2),
  monthIndex: fc.integer({ min: 1, max: 12 }),
  balances: fc.array(
    fc.tuple(
      fc.integer({ min: 0, max: 24 }),
      fc.integer({ min: 0, max: 24 }),
      fc.integer({ min: 0, max: 24 }),
    ),
    { minLength: 2, maxLength: 2 },
  ),
  thirdKind: fc.constantFrom('none', 'garrison', 'council', 'academy'),
  unpaidRaw: fc.integer({ min: 0, max: 2 }),
  projectCount: fc.integer({ min: 0, max: 2 }),
  projectTargetPicks: fc.array(fc.integer({ min: 0, max: 5 }), { minLength: 2, maxLength: 2 }),
  skillOffsets: fc.array(fc.integer({ min: 0, max: 140 }), { minLength: 8, maxLength: 8 }),
});

// CIVICS_BLUEPRINT_IDS is the frozen catalog; guard the fixture blueprint IDs
// stay pinned to it so a content rename cannot silently make the generator vacuous.
for (const blueprintId of [
  ACADEMY_BLUEPRINT,
  'shinobi-m6:blueprint-granary',
  'shinobi-m6:blueprint-garrison',
  'shinobi-m6:blueprint-council',
]) {
  if (!(CIVICS_BLUEPRINT_IDS as readonly string[]).includes(blueprintId)) {
    throw new Error(`Fixture blueprint ${blueprintId} is not in CIVICS_BLUEPRINT_IDS`);
  }
}

describe('property: M6-1 local account projection stays solvent for emitted economy operations', () => {
  it('P1: every emitted operation applies in order without overdraw and research hosts stay active academies', () => {
    const coverage = {
      witness: 0,
      unpaidVariant: 0,
      nearDeclineVariant: 0,
      projectSamples: 0,
    };
    fc.assert(fc.property(GENERATED_CASE, (raw) => {
      const built = buildCase(raw);
      const result = runM6CivicsMonthly(built.input);
      assertSequentialSolvency(built.input, result);
      assertResearchHostsActive(result);
      if (built.academyUnpaidInput > 0) coverage.unpaidVariant += 1;
      if (built.academyUnpaidInput === UNPAID_TO_DECLINE - 1) coverage.nearDeclineVariant += 1;
      if (built.projectCount > 0) coverage.projectSamples += 1;
      if (hasResearchThenLaterConsumption(result)) coverage.witness += 1;
    }), { seed: 20261217, numRuns: 120 });

    expect(coverage.witness, 'samples with M6-1 research consumption and a later-stage consumption').toBeGreaterThan(0);
    expect(coverage.unpaidVariant, 'samples with a non-zero academy unpaidMonths input').toBeGreaterThan(0);
    expect(coverage.nearDeclineVariant, 'samples with an academy at unpaidMonthsToDecline - 1').toBeGreaterThan(0);
    expect(coverage.projectSamples, 'samples with at least one research project').toBeGreaterThan(0);
  });

  it('P2: per settlement×resource monthly consumption + net transfer-out never exceeds start + production', () => {
    fc.assert(fc.property(GENERATED_CASE, (raw) => {
      const built = buildCase(raw);
      const result = runM6CivicsMonthly(built.input);
      assertAggregateBudget(built.input, result);
    }), { seed: 20261217, numRuns: 120 });
  });
});

// ---------------------------------------------------------------------------
// Deterministic engine regressions for the original failing seeds
// ---------------------------------------------------------------------------

const REGISTRY = createM6ContentRegistry();

function contractFactsFor(state: M6WorldState): NonNullable<M6ArchiveBudgetContext['contractFactsById']> {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }])) as unknown as NonNullable<M6ArchiveBudgetContext['contractFactsById']>;
}

function nextArchive(state: M6WorldState): M6ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: contractFactsFor(state),
    budget: {
      monthIndex,
      targetMonthStatus: 'next',
      unclassifiedLegacyEvents: 0,
      emissions: [],
      activeContractIdsAtMonthEntry: state.contracts.map(({ contractId }) => contractId).sort(),
      ledgerEntryCount: 0,
      retainedLedgerSuffixCount: state.economy.ledger.filter((entry) => entry.monthIndex >= monthIndex - 1).length,
    },
  };
}

function advanceMonths(seed: string, months: number): string[] {
  let state = createM6World({ seed, registry: REGISTRY });
  const failures: string[] = [];
  for (let month = 1; month <= months; month += 1) {
    const outcome = advanceM6Month({
      state,
      archive: nextArchive(state),
      interruptionPolicy: 'none',
    });
    if (outcome.result.status !== 'applied') {
      const detail = outcome.result.status === 'rejected'
        ? `${outcome.result.code} ${outcome.result.message}`
        : outcome.result.status;
      failures.push(`month ${month}: ${detail}`);
      break;
    }
    state = outcome.state;
  }
  return failures;
}

describe('regression: M6-1 local balance drift no longer rejects the original campaign seeds', () => {
  it('applies m6-campaign-1 for 12 months (month 11 was the original rejection)', () => {
    expect(advanceMonths('m6-campaign-1', 12)).toEqual([]);
  });

  it('applies m6-know-3 for 8 months (month 7 was the original rejection)', () => {
    expect(advanceMonths('m6-know-3', 8)).toEqual([]);
  });
});
