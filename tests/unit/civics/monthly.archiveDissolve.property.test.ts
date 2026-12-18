import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import {
  CIVICS_INITIAL_KNOWLEDGE_IDS,
  CIVICS_KNOWLEDGE_IDS,
  type CivicsInstitution,
  type CivicsKnowledge,
  type CivicsKnowledgeStatus,
  type CivicsState,
} from '../../../src/simulation/civics/types';
import {
  runM6CivicsMonthly,
  type CivicsMonthlyAccount,
  type CivicsMonthlyCharacter,
  type CivicsMonthlyContent,
  type CivicsMonthlyInput,
  type CivicsMonthlySettlement,
} from '../../../src/simulation/civics/monthly';
import { formatSequenceId } from '../../../src/simulation/core/ids';
import { m6Content } from '../../../src/simulation/core/m6Content';
import {
  M6_MAX_INSTITUTIONS,
  M6_MAX_KNOWLEDGE_CARRIERS,
  M6_MAX_RESEARCH_PROJECTS,
  M6_MAX_SETTLEMENTS,
  M6_MAX_SETTLEMENTS_PER_PROVINCE,
  M6_MAX_TRUCES,
  M6_MAX_VILLAGES,
  M6_MAX_WARS,
} from '../../../src/simulation/core/m6Types';

const RAW_CONTENT = m6Content();
const RAW_RULES = RAW_CONTENT.rules();
const ARCHIVE_BLUEPRINT = 'shinobi-m6:blueprint-archive' as const;
const ARCHIVE_ID = formatSequenceId('institution', 1);
const ARCH_SETTLEMENT = 'shinobi-m6:settlement-arch';
const ARCH_PROVINCE = 'shinobi-m6:province-arch';
const OTHER_PROVINCE = 'shinobi-m6:province-other';
const CARRIER_IDS = ['character-carrier-1', 'character-carrier-2', 'character-carrier-3', 'character-carrier-4'] as const;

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
    provinces: [ARCH_PROVINCE, OTHER_PROVINCE],
    provinceAdjacency: { [ARCH_PROVINCE]: [], [OTHER_PROVINCE]: [] },
  },
};

const VACANT_THRESHOLD = RAW_RULES.blueprintLifecycle.vacantMonthsToDissolve;
const UNPAID_THRESHOLD = RAW_RULES.blueprintLifecycle.unpaidMonthsToDecline;

const CHARACTERS: CivicsMonthlyCharacter[] = CARRIER_IDS.map((characterId) => ({
  characterId,
  alive: true,
  ageMonths: 300,
  locationId: OTHER_PROVINCE,
  imprisoned: false,
  skillXP: 160,
}));

const SETTLEMENTS: CivicsMonthlySettlement[] = [{
  settlementId: ARCH_SETTLEMENT,
  provinceId: ARCH_PROVINCE,
  population: 10,
}];

const ZERO_RNG = { nextInt: () => 0 };

const MODES = ['vacant-dissolve', 'unpaid-decline', 'newlink-vacant', 'newlink-unpaid'] as const;
type Mode = (typeof MODES)[number];

type Sample<A> = A extends fc.Arbitrary<infer T> ? T : never;

function assertI07(knowledge: readonly CivicsKnowledge[], institutions: readonly CivicsInstitution[]): void {
  const byId = new Map(institutions.map((institution) => [institution.institutionId, institution]));
  for (const entry of knowledge) {
    const link = entry.archivedInInstitutionId;
    if (link === null) continue;
    const institution = byId.get(link);
    expect(institution, `${entry.knowledgeId} -> ${link}`).toBeDefined();
    expect(institution!.status).toBe('active');
    expect(institution!.blueprintId).toBe(ARCHIVE_BLUEPRINT);
  }
}

function lostEventsFor(result: ReturnType<typeof runM6CivicsMonthly>, knowledgeId: string) {
  return result.events
    .filter((event) => event.type === 'knowledge_lost')
    .map((event) => event.payload as { readonly knowledgeId: string; readonly reason: string })
    .filter((payload) => payload.knowledgeId === knowledgeId);
}

function statusEventFor(result: ReturnType<typeof runM6CivicsMonthly>) {
  const events = result.events
    .filter((event) => event.type === 'institution_status_changed')
    .map((event) => event.payload as {
      readonly institutionId: string;
      readonly from: string;
      readonly to: string;
      readonly reason: string;
    });
  return events.find((payload) => payload.institutionId === ARCHIVE_ID);
}

function buildKnowledge(
  carrierFlags: readonly boolean[],
  carrierPicks: readonly number[],
  linkedFlags: readonly boolean[],
): CivicsKnowledge[] {
  return CIVICS_KNOWLEDGE_IDS.map((knowledgeId, index): CivicsKnowledge => {
    if (index >= CIVICS_INITIAL_KNOWLEDGE_IDS.length) {
      return {
        knowledgeId,
        status: 'unknown' as CivicsKnowledgeStatus,
        inventedMonthIndex: null,
        inventorId: null,
        carrierIds: [],
        archivedInInstitutionId: null,
      };
    }
    return {
      knowledgeId,
      status: 'known' as CivicsKnowledgeStatus,
      inventedMonthIndex: 0,
      inventorId: null,
      carrierIds: carrierFlags[index] ? [CARRIER_IDS[carrierPicks[index] ?? 0]!] : [],
      archivedInInstitutionId: linkedFlags[index] ? ARCHIVE_ID : null,
    };
  });
}

function baseState(institutions: readonly CivicsInstitution[], knowledge: readonly CivicsKnowledge[]): CivicsState {
  return {
    nextNationSerial: 1,
    nextInstitutionSerial: 2,
    nextWarSerial: 1,
    nextProjectSerial: 1,
    nations: [],
    villages: [],
    institutions: [...institutions],
    knowledge: knowledge.map((entry) => ({ ...entry, carrierIds: [...entry.carrierIds] })),
    research: [],
    wars: [],
    truces: [],
    casualtiesTotal: 0,
    lastVillageFoundedMonthIndex: null,
    parentCooldowns: [],
  };
}

function monthlyInput(
  mode: Mode,
  monthIndex: number,
  carrierFlags: readonly boolean[],
  carrierPicks: readonly number[],
  linkedFlags: readonly boolean[],
  vacantSlack: number,
  unpaidSlack: number,
): CivicsMonthlyInput {
  const unpaid = mode === 'unpaid-decline' || mode === 'newlink-unpaid';
  const archive: CivicsInstitution = {
    institutionId: ARCHIVE_ID,
    blueprintId: ARCHIVE_BLUEPRINT,
    settlementId: ARCH_SETTLEMENT,
    status: 'active',
    foundedMonthIndex: 0,
    roles: { keeper: null },
    unpaidMonths: unpaid ? UNPAID_THRESHOLD - 1 : unpaidSlack,
    vacantMonths: unpaid ? Math.min(vacantSlack, VACANT_THRESHOLD - 2) : VACANT_THRESHOLD - 1,
    decliningMonths: 0,
  };
  const knowledge = buildKnowledge(carrierFlags, carrierPicks, linkedFlags);
  const accounts: CivicsMonthlyAccount[] = [
    { settlementId: ARCH_SETTLEMENT, resourceId: 'shinobi-m3:resource-food', balance: unpaid ? 0 : 100 },
    { settlementId: ARCH_SETTLEMENT, resourceId: 'shinobi-m3:resource-materials', balance: 0 },
    { settlementId: ARCH_SETTLEMENT, resourceId: 'shinobi-m3:resource-currency', balance: 0 },
  ];
  return {
    monthIndex,
    controlledCharacterId: null,
    characters: CHARACTERS,
    clans: [],
    clanMemberships: [],
    offices: [],
    memberships: [],
    settlementAuthorityById: {},
    delegations: [],
    settlements: SETTLEMENTS,
    accounts,
    civics: baseState([archive], knowledge),
    teachingCompletions: [],
    content: CONTENT,
    rng: ZERO_RNG,
  };
}

describe('property: archive dissolution or decline detaches links and loses unprotected knowledge next month', () => {
  const arb = fc.record({
    mode: fc.constantFrom<Mode>(...MODES),
    monthIndex: fc.integer({ min: 1, max: 12 }),
    carrierFlags: fc.array(fc.boolean(), { minLength: CIVICS_INITIAL_KNOWLEDGE_IDS.length, maxLength: CIVICS_INITIAL_KNOWLEDGE_IDS.length }),
    carrierPicks: fc.array(fc.integer({ min: 0, max: CARRIER_IDS.length - 1 }), {
      minLength: CIVICS_INITIAL_KNOWLEDGE_IDS.length,
      maxLength: CIVICS_INITIAL_KNOWLEDGE_IDS.length,
    }),
    linkedFlags: fc.array(fc.boolean(), { minLength: CIVICS_INITIAL_KNOWLEDGE_IDS.length, maxLength: CIVICS_INITIAL_KNOWLEDGE_IDS.length }),
    vacantSlack: fc.integer({ min: 0, max: 4 }),
    unpaidSlack: fc.integer({ min: 0, max: UNPAID_THRESHOLD - 2 }),
  });

  const coverage = {
    vacantDissolved: 0,
    unpaidDecline: 0,
    newLinkWitnesses: 0,
    nextMonthArchiveDissolvedLosses: 0,
  };

  const run = (input: Sample<typeof arb>) => {
    const isNewLinkMode = input.mode === 'newlink-vacant' || input.mode === 'newlink-unpaid';
    const carrierFlags = [...input.carrierFlags];
    const linkedFlags = [...input.linkedFlags];
    if (isNewLinkMode) {
      carrierFlags[CIVICS_INITIAL_KNOWLEDGE_IDS.length - 1] = false;
      linkedFlags[CIVICS_INITIAL_KNOWLEDGE_IDS.length - 1] = false;
    }
    const firstInput = monthlyInput(
      input.mode,
      input.monthIndex,
      carrierFlags,
      input.carrierPicks,
      linkedFlags,
      input.vacantSlack,
      input.unpaidSlack,
    );
    const startKnowledge = firstInput.civics.knowledge;
    const startCarrierFlags = startKnowledge
      .slice(0, CIVICS_INITIAL_KNOWLEDGE_IDS.length)
      .map((entry) => entry.carrierIds.length > 0);
    const startNewLinkCandidateIds = startKnowledge
      .slice(0, CIVICS_INITIAL_KNOWLEDGE_IDS.length)
      .filter((entry) => entry.status === 'known' && entry.carrierIds.length === 0 && entry.archivedInInstitutionId === null)
      .map((entry) => entry.knowledgeId);

    const first = runM6CivicsMonthly(firstInput);
    assertI07(first.civics.knowledge, first.civics.institutions);

    const statusEvent = statusEventFor(first);
    expect(statusEvent).toBeDefined();
    expect(statusEvent!.from).toBe('active');
    if (input.mode === 'vacant-dissolve' || input.mode === 'newlink-vacant') {
      expect(statusEvent!.to).toBe('dissolved');
      expect(statusEvent!.reason).toBe('roles_vacant');
      expect(first.civics.institutions.some((institution) => institution.institutionId === ARCHIVE_ID)).toBe(false);
      coverage.vacantDissolved += 1;
    } else {
      expect(statusEvent!.to).toBe('declining');
      expect(statusEvent!.reason).toBe('upkeep_unpaid');
      const archive = first.civics.institutions.find((institution) => institution.institutionId === ARCHIVE_ID);
      expect(archive?.status).toBe('declining');
      coverage.unpaidDecline += 1;
    }

    for (let index = 0; index < CIVICS_INITIAL_KNOWLEDGE_IDS.length; index += 1) {
      const knowledgeId = CIVICS_INITIAL_KNOWLEDGE_IDS[index]!;
      const before = startKnowledge[index]!;
      const after = first.civics.knowledge.find((entry) => entry.knowledgeId === knowledgeId)!;
      expect(after.status).toBe('known');
      expect(after.archivedInInstitutionId).toBeNull();
      expect(after.carrierIds).toEqual(before.carrierIds);
      expect(lostEventsFor(first, knowledgeId)).toEqual([]);
    }
    for (const candidateId of startNewLinkCandidateIds) {
      const after = first.civics.knowledge.find((entry) => entry.knowledgeId === candidateId)!;
      if (after.status === 'known' && after.archivedInInstitutionId === null) coverage.newLinkWitnesses += 1;
    }

    const secondInput: CivicsMonthlyInput = {
      ...firstInput,
      monthIndex: input.monthIndex + 1,
      civics: first.civics,
    };
    const second = runM6CivicsMonthly(secondInput);
    assertI07(second.civics.knowledge, second.civics.institutions);
    for (const event of second.events) {
      if (event.type !== 'knowledge_lost') continue;
      const payload = event.payload as { readonly knowledgeId: string; readonly reason: string };
      expect(payload.reason, payload.knowledgeId).toBe('archive_dissolved');
    }
    for (let index = 0; index < CIVICS_INITIAL_KNOWLEDGE_IDS.length; index += 1) {
      const knowledgeId = CIVICS_INITIAL_KNOWLEDGE_IDS[index]!;
      const after = second.civics.knowledge.find((entry) => entry.knowledgeId === knowledgeId)!;
      const losses = lostEventsFor(second, knowledgeId);
      if (startCarrierFlags[index]) {
        expect(after.status).toBe('known');
        expect(losses).toEqual([]);
      } else {
        expect(after.status).toBe('lost');
        expect(after.carrierIds).toEqual([]);
        expect(losses).toEqual([
          { knowledgeId, reason: 'archive_dissolved' },
        ]);
        coverage.nextMonthArchiveDissolvedLosses += 1;
      }
    }
  };

  it('holds across generated archive outcomes, carriers and links', () => {
    fc.assert(fc.property(arb, (input) => {
      run(input);
    }), { seed: 20261217, numRuns: 80 });

    expect(coverage.vacantDissolved).toBeGreaterThan(0);
    expect(coverage.unpaidDecline).toBeGreaterThan(0);
    expect(coverage.newLinkWitnesses).toBeGreaterThan(0);
    expect(coverage.nextMonthArchiveDissolvedLosses).toBeGreaterThan(0);
  });

  it('regresses the seed-20261217 minimal counterexample: vacant dissolve with unlinked zero-carrier entries', () => {
    // Shrunk counterexample from fast-check (seed 20261217) against 1eeba96:
    // before the fix, month 1 ended with four entries still linked to the dissolved archive.
    run({
      mode: 'vacant-dissolve',
      monthIndex: 1,
      carrierFlags: [false, false, false, false],
      carrierPicks: [0, 0, 0, 0],
      linkedFlags: [false, false, false, false],
      vacantSlack: 0,
      unpaidSlack: 0,
    });
  });
});
