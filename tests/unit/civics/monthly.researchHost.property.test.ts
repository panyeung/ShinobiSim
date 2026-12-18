import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { m6Content } from '../../../src/simulation/core/m6Content';
import { compareStableIds, formatSequenceId } from '../../../src/simulation/core/ids';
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
} from '../../../src/simulation/core/m6Types';
import {
  runM6CivicsMonthly,
  type CivicsMonthlyAccount,
  type CivicsMonthlyCharacter,
  type CivicsMonthlyContent,
  type CivicsMonthlyInput,
  type CivicsMonthlySettlement,
} from '../../../src/simulation/civics/monthly';
import {
  cancelInactiveResearchProjects,
  type CivicsKnowledgeBlueprintContent,
} from '../../../src/simulation/civics/knowledge';
import {
  CIVICS_BLUEPRINT_IDS,
  CIVICS_INITIAL_KNOWLEDGE_IDS,
  CIVICS_INSTITUTION_STATUSES,
  CIVICS_KNOWLEDGE_IDS,
  type CivicsInstitution,
  type CivicsKnowledge,
  type CivicsState,
  type CivicsResearch,
} from '../../../src/simulation/civics/types';
import { applyScenarioCommand, driveM6Months } from '../../../tools/m6-harness';

const RAW_CONTENT = m6Content();
const RAW_RULES = RAW_CONTENT.rules();
const BLUEPRINTS = RAW_CONTENT.blueprints() as unknown as readonly CivicsKnowledgeBlueprintContent[];
const BLUEPRINT_IDS = [...CIVICS_BLUEPRINT_IDS];

const ACADEMY_BLUEPRINT = 'shinobi-m6:blueprint-academy' as const;
const HOST_SETTLEMENT = 'shinobi-m6:settlement-host';
const HOST_PROVINCE = 'shinobi-m6:province-host';
const OTHER_PROVINCE = 'shinobi-m6:province-other';
const ACADEMY_ID = formatSequenceId('institution', 1);
const RETAINED_ACADEMY_ID = formatSequenceId('institution', 2);
const NATION_2 = formatSequenceId('nation', 2);
const CARRIER_IDS = ['character-carrier-1', 'character-carrier-2', 'character-carrier-3', 'character-carrier-4'] as const;
const RESEARCHABLE_TARGETS = [
  'shinobi-m6:knowledge-05',
  'shinobi-m6:knowledge-06',
  'shinobi-m6:knowledge-07',
  'shinobi-m6:knowledge-08',
  'shinobi-m6:knowledge-09',
  'shinobi-m6:knowledge-11',
] as const;
const UNPAID_THRESHOLD = RAW_RULES.blueprintLifecycle.unpaidMonthsToDecline;
const VACANT_THRESHOLD = RAW_RULES.blueprintLifecycle.vacantMonthsToDissolve;

const MONTHLY_CONTENT: CivicsMonthlyContent = {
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
    provinces: [HOST_PROVINCE, OTHER_PROVINCE],
    provinceAdjacency: { [HOST_PROVINCE]: [], [OTHER_PROVINCE]: [] },
  },
};

const ZERO_RNG = { nextInt: () => 0 };

type Sample<A> = A extends fc.Arbitrary<infer T> ? T : never;

interface HelperSample {
  readonly blueprintIncluded: readonly boolean[];
  readonly institutions: readonly {
    readonly blueprintPick: number;
    readonly status: (typeof CIVICS_INSTITUTION_STATUSES)[number];
  }[];
  readonly projects: readonly {
    readonly hostPick: number;
    readonly knowledgePick: number;
    readonly startedMonthIndex: number;
    readonly points: number;
    readonly stalledMonths: number;
    readonly overshootMonths: number;
  }[];
}

const arb: fc.Arbitrary<HelperSample> = fc.record({
  blueprintIncluded: fc.array(fc.boolean(), {
    minLength: BLUEPRINT_IDS.length,
    maxLength: BLUEPRINT_IDS.length,
  }),
  institutions: fc.array(fc.record({
    blueprintPick: fc.integer({ min: 0, max: BLUEPRINT_IDS.length - 1 }),
    status: fc.constantFrom(...CIVICS_INSTITUTION_STATUSES),
  }), { minLength: 0, maxLength: 3 }),
  projects: fc.array(fc.record({
    hostPick: fc.integer({ min: -1, max: 3 }),
    knowledgePick: fc.integer({ min: 0, max: CIVICS_KNOWLEDGE_IDS.length - 1 }),
    startedMonthIndex: fc.integer({ min: 0, max: 60 }),
    points: fc.integer({ min: 0, max: 120 }),
    stalledMonths: fc.integer({ min: 0, max: 5 }),
    overshootMonths: fc.integer({ min: 0, max: 5 }),
  }), { minLength: 0, maxLength: 5 }),
});

function buildInstitutions(input: HelperSample['institutions']): CivicsInstitution[] {
  return input.map((entry, index) => ({
    institutionId: formatSequenceId('institution', index + 1),
    blueprintId: BLUEPRINT_IDS[entry.blueprintPick]!,
    settlementId: 'shinobi-m6:settlement-helper',
    status: entry.status,
    foundedMonthIndex: 0,
    roles: {},
    unpaidMonths: 0,
    vacantMonths: 0,
    decliningMonths: 0,
  }));
}

function buildProjects(
  input: HelperSample['projects'],
  institutions: readonly CivicsInstitution[],
): CivicsResearch[] {
  return input.map((entry, index) => {
    const hostId = entry.hostPick >= 0 && entry.hostPick < institutions.length
      ? institutions[entry.hostPick]!.institutionId
      : formatSequenceId('institution', 40 + entry.hostPick);
    return {
      projectId: formatSequenceId('project', index + 1),
      institutionId: hostId,
      knowledgeId: CIVICS_KNOWLEDGE_IDS[entry.knowledgePick]!,
      startedMonthIndex: entry.startedMonthIndex,
      points: entry.points,
      stalledMonths: entry.stalledMonths,
      overshootMonths: entry.overshootMonths,
    };
  });
}

interface HostSample {
  readonly mode: 'unpaid-decline' | 'vacant-dissolve';
  readonly monthIndex: number;
  readonly targetPickA: number;
  readonly targetOffsetB: number;
  readonly aSerial: number;
  readonly aFirst: boolean;
  readonly holderInProvince: boolean;
  readonly unpaidSlack: number;
  readonly vacantSlack: number;
  readonly retainedUnpaid: number;
  readonly retainedVacant: number;
  readonly carrierPicks: readonly number[];
}

const hostArb: fc.Arbitrary<HostSample> = fc.record({
  mode: fc.constantFrom<'unpaid-decline' | 'vacant-dissolve'>('unpaid-decline', 'vacant-dissolve'),
  monthIndex: fc.integer({ min: 1, max: 10 }),
  targetPickA: fc.integer({ min: 0, max: RESEARCHABLE_TARGETS.length - 1 }),
  targetOffsetB: fc.integer({ min: 1, max: RESEARCHABLE_TARGETS.length - 1 }),
  aSerial: fc.integer({ min: 1, max: 2 }),
  aFirst: fc.boolean(),
  holderInProvince: fc.boolean(),
  unpaidSlack: fc.integer({ min: 0, max: UNPAID_THRESHOLD - 2 }),
  vacantSlack: fc.integer({ min: 0, max: VACANT_THRESHOLD - 2 }),
  retainedUnpaid: fc.integer({ min: 0, max: UNPAID_THRESHOLD - 2 }),
  retainedVacant: fc.integer({ min: 0, max: VACANT_THRESHOLD - 2 }),
  carrierPicks: fc.array(fc.integer({ min: 0, max: CARRIER_IDS.length - 1 }), {
    minLength: CIVICS_INITIAL_KNOWLEDGE_IDS.length,
    maxLength: CIVICS_INITIAL_KNOWLEDGE_IDS.length,
  }),
});

function monthlyInputFor(sample: HostSample): {
  readonly input: CivicsMonthlyInput;
  readonly projectA: CivicsResearch;
  readonly projectB: CivicsResearch;
} {
  const holderInProvince = sample.mode === 'unpaid-decline' && sample.holderInProvince;
  const characters: CivicsMonthlyCharacter[] = CARRIER_IDS.map((characterId, index) => ({
    characterId,
    alive: true,
    ageMonths: 300,
    locationId: index === 0 && holderInProvince ? HOST_PROVINCE : OTHER_PROVINCE,
    imprisoned: false,
    skillXP: 0,
  }));
  const knowledge: CivicsKnowledge[] = CIVICS_KNOWLEDGE_IDS.map((knowledgeId, index) => {
    if (index >= CIVICS_INITIAL_KNOWLEDGE_IDS.length) {
      return {
        knowledgeId,
        status: 'unknown',
        inventedMonthIndex: null,
        inventorId: null,
        carrierIds: [],
        archivedInInstitutionId: null,
      };
    }
    return {
      knowledgeId,
      status: 'known',
      inventedMonthIndex: 0,
      inventorId: null,
      carrierIds: [CARRIER_IDS[sample.carrierPicks[index] ?? 0]!],
      archivedInInstitutionId: null,
    };
  });
  const academy: CivicsInstitution = {
    institutionId: ACADEMY_ID,
    blueprintId: ACADEMY_BLUEPRINT,
    settlementId: HOST_SETTLEMENT,
    status: 'active',
    foundedMonthIndex: 0,
    roles: holderInProvince
      ? { 'scholar-1': CARRIER_IDS[0], 'scholar-2': null }
      : { 'scholar-1': null, 'scholar-2': null },
    unpaidMonths: sample.mode === 'unpaid-decline' ? UNPAID_THRESHOLD - 1 : sample.unpaidSlack,
    vacantMonths: sample.mode === 'vacant-dissolve'
      ? VACANT_THRESHOLD - 1
      : (holderInProvince ? 0 : Math.min(sample.vacantSlack, VACANT_THRESHOLD - 2)),
    decliningMonths: 0,
  };
  const retainedAcademy: CivicsInstitution = {
    institutionId: RETAINED_ACADEMY_ID,
    blueprintId: ACADEMY_BLUEPRINT,
    settlementId: HOST_SETTLEMENT,
    status: 'active',
    foundedMonthIndex: 0,
    roles: { 'scholar-1': null, 'scholar-2': null },
    unpaidMonths: sample.retainedUnpaid,
    vacantMonths: sample.retainedVacant,
    decliningMonths: 0,
  };
  const aProjectSerial = sample.aSerial === 1 ? 1 : 2;
  const bProjectSerial = sample.aSerial === 1 ? 2 : 1;
  const targetA = RESEARCHABLE_TARGETS[sample.targetPickA]!;
  const targetB = RESEARCHABLE_TARGETS[(sample.targetPickA + sample.targetOffsetB) % RESEARCHABLE_TARGETS.length]!;
  const projectA: CivicsResearch = {
    projectId: formatSequenceId('project', aProjectSerial),
    institutionId: ACADEMY_ID,
    knowledgeId: targetA,
    startedMonthIndex: 0,
    points: 0,
    stalledMonths: 0,
    overshootMonths: 0,
  };
  const projectB: CivicsResearch = {
    projectId: formatSequenceId('project', bProjectSerial),
    institutionId: RETAINED_ACADEMY_ID,
    knowledgeId: targetB,
    startedMonthIndex: 0,
    points: 0,
    stalledMonths: 0,
    overshootMonths: 0,
  };
  const research = sample.aFirst ? [projectA, projectB] : [projectB, projectA];
  const civics: CivicsState = {
    nextNationSerial: 1,
    nextInstitutionSerial: 3,
    nextWarSerial: 1,
    nextProjectSerial: 3,
    nations: [],
    villages: [],
    institutions: [academy, retainedAcademy],
    knowledge,
    research,
    wars: [],
    truces: [],
    casualtiesTotal: 0,
    lastVillageFoundedMonthIndex: null,
    parentCooldowns: [],
  };
  const accounts: CivicsMonthlyAccount[] = [
    { settlementId: HOST_SETTLEMENT, resourceId: 'shinobi-m3:resource-food', balance: 0 },
    { settlementId: HOST_SETTLEMENT, resourceId: 'shinobi-m3:resource-materials', balance: 4 },
    { settlementId: HOST_SETTLEMENT, resourceId: 'shinobi-m3:resource-currency', balance: 0 },
  ];
  const settlements: CivicsMonthlySettlement[] = [{
    settlementId: HOST_SETTLEMENT,
    provinceId: HOST_PROVINCE,
    population: 10,
  }];
  return {
    input: {
      monthIndex: sample.monthIndex,
      controlledCharacterId: null,
      characters,
      clans: [],
      clanMemberships: [],
      offices: [],
      memberships: [],
      settlementAuthorityById: {},
      delegations: [],
      settlements,
      accounts,
      civics,
      teachingCompletions: [],
      content: MONTHLY_CONTENT,
      rng: ZERO_RNG,
    },
    projectA,
    projectB,
  };
}

describe('property: M6-3 academy decline/dissolve cancels hosted research in the same month (I-08)', () => {
  it('leaves no project hosted by a non-active academy and emits exactly one research_cancelled per removed project', () => {
    const coverage = { declined: 0, dissolved: 0, cancelled: 0 };

    fc.assert(fc.property(hostArb, (sample: Sample<typeof hostArb>) => {
      const { input, projectA, projectB } = monthlyInputFor(sample);
      const result = runM6CivicsMonthly(input);

      // Non-vacuous witness: M6-3 really moved the host out of active.
      const academyAfter = result.civics.institutions.find((entry) => entry.institutionId === ACADEMY_ID);
      const statusEvents = result.events
        .filter((event) => event.type === 'institution_status_changed')
        .map((event) => event.payload as { institutionId: string; from: string; to: string; reason: string })
        .filter((payload) => payload.institutionId === ACADEMY_ID);
      if (sample.mode === 'unpaid-decline') {
        expect(academyAfter?.status).toBe('declining');
        expect(statusEvents).toEqual([{
          institutionId: ACADEMY_ID,
          from: 'active',
          to: 'declining',
          reason: 'upkeep_unpaid',
        }]);
        coverage.declined += 1;
      } else {
        expect(academyAfter).toBeUndefined();
        expect(statusEvents).toEqual([{
          institutionId: ACADEMY_ID,
          from: 'active',
          to: 'dissolved',
          reason: 'roles_vacant',
        }]);
        coverage.dissolved += 1;
      }

      // P1: every surviving project is hosted by an active academy.
      const institutionsById = new Map(result.civics.institutions.map((entry) => [entry.institutionId, entry]));
      for (const project of result.civics.research) {
        const host = institutionsById.get(project.institutionId);
        expect(host, project.projectId).toBeDefined();
        expect(host!.status, project.projectId).toBe('active');
        expect(host!.blueprintId, project.projectId).toBe(ACADEMY_BLUEPRINT);
      }
      // The retained active-host project keeps its fields and position; A's is removed.
      expect(result.civics.research).toEqual([projectB]);

      // P2: exactly one research_cancelled event for A, no duplicate, correct reason and refs.
      const cancelledEvents = result.events
        .filter((event) => event.type === 'research_cancelled')
        .map((event) => ({
          budgetClass: event.budgetClass,
          participants: event.participants,
          payload: event.payload as { projectId: string; reason: string },
        }));
      expect(cancelledEvents).toEqual([{
        budgetClass: 'knowledge_monthly',
        participants: [{ kind: 'project', id: projectA.projectId }],
        payload: { projectId: projectA.projectId, reason: 'institution_dissolved' },
      }]);
      expect(cancelledEvents.some((entry) => entry.payload.projectId === projectB.projectId)).toBe(false);
      coverage.cancelled += cancelledEvents.length;
    }), { seed: 20261217, numRuns: 60 });

    expect(coverage.declined).toBeGreaterThan(0);
    expect(coverage.dissolved).toBeGreaterThan(0);
    expect(coverage.cancelled).toBeGreaterThan(0);
  });
});

describe('regression: month-6 research-host rejection on protocol seeds', () => {
  it('m6-war-1: fresh world + month-0 player declare_war on nation_000002 applies 6 months', () => {
    const initial = createM6World({ seed: 'm6-war-1' });
    const actorId = initial.politics.controlledCharacterId;
    if (actorId === null) throw new Error('m6-war-1 has no controlled character');
    const declared = applyScenarioCommand(initial, {
      seed: 'm6-war-1',
      label: 'declare-war',
      kind: 'declare_war',
      payload: { actingCharacterId: actorId, targetNationId: NATION_2 },
    });
    expect(declared.observation.status).toBe('applied');
    const drive = driveM6Months({
      seed: 'm6-war-1',
      initialState: declared.state,
      months: 6,
    });
    expect(drive.rejection).toBeNull();
    expect(drive.monthsCompleted).toBe(6);
    expect(drive.invariantProblems).toEqual([]);
  });

  it('m6-short-1: sandbox lifespanScaleBp=2500 + 6 months all applied', () => {
    const initial = createM6World({ seed: 'm6-short-1' });
    const actorId = initial.politics.controlledCharacterId;
    if (actorId === null) throw new Error('m6-short-1 has no controlled character');
    const sandbox = applyScenarioCommand(initial, {
      seed: 'm6-short-1',
      label: 'sandbox-lifespan-2500',
      kind: 'set_sandbox_settings',
      payload: { actingCharacterId: actorId, lifespanScaleBp: 2_500 },
    });
    expect(sandbox.observation.status).toBe('applied');
    const drive = driveM6Months({
      seed: 'm6-short-1',
      initialState: sandbox.state,
      months: 6,
    });
    expect(drive.rejection).toBeNull();
    expect(drive.monthsCompleted).toBe(6);
    expect(drive.invariantProblems).toEqual([]);
  });
});

describe('property: cancelInactiveResearchProjects is pure, idempotent and exact', () => {
  it('removes exactly the projects whose host is not an active academy, preserving input order and fields', () => {
    const coverage = {
      cancelled: 0,
      retainedActiveAcademy: 0,
      cancelledMissingHost: 0,
      cancelledNonActiveHost: 0,
      cancelledNonAcademyHost: 0,
    };

    fc.assert(fc.property(arb, (input: Sample<typeof arb>) => {
      const blueprints = BLUEPRINTS.filter((_, index) => input.blueprintIncluded[index]);
      const blueprintsById = new Map(blueprints.map((blueprint) => [blueprint.blueprintId, blueprint]));
      const institutions = buildInstitutions(input.institutions);
      const institutionsById = new Map(institutions.map((institution) => [institution.institutionId, institution]));
      const research = buildProjects(input.projects, institutions);

      const snapshot = structuredClone({ research, institutions, blueprints });
      const result = cancelInactiveResearchProjects({ research, institutions, blueprints });

      // The helper never mutates any input list or entry.
      expect({ research, institutions, blueprints }).toEqual(snapshot);

      const retained: CivicsResearch[] = [];
      const cancelled: { projectId: string; reason: 'institution_dissolved' }[] = [];
      for (const project of research) {
        const host = institutionsById.get(project.institutionId);
        const blueprint = host === undefined ? undefined : blueprintsById.get(host.blueprintId);
        const validHost = host !== undefined
          && host.status === 'active'
          && blueprint !== undefined
          && blueprint.effect.kind === 'research_and_transmission';
        if (validHost) {
          retained.push(project);
          coverage.retainedActiveAcademy += 1;
          continue;
        }
        cancelled.push({ projectId: project.projectId, reason: 'institution_dissolved' });
        coverage.cancelled += 1;
        if (host === undefined) coverage.cancelledMissingHost += 1;
        else if (host.status !== 'active') coverage.cancelledNonActiveHost += 1;
        else coverage.cancelledNonAcademyHost += 1;
      }
      cancelled.sort((left, right) => compareStableIds(left.projectId, right.projectId));

      expect(result.research).toEqual(retained);
      expect(result.cancelled).toEqual(cancelled);

      // Idempotence: a second application keeps the same research list and has nothing left to cancel.
      const again = cancelInactiveResearchProjects({ research: result.research, institutions, blueprints });
      expect(again.research).toEqual(result.research);
      expect(again.cancelled).toEqual([]);
    }), { seed: 20261217, numRuns: 200 });

    expect(coverage.cancelled).toBeGreaterThan(0);
    expect(coverage.retainedActiveAcademy).toBeGreaterThan(0);
    expect(coverage.cancelledMissingHost).toBeGreaterThan(0);
    expect(coverage.cancelledNonActiveHost).toBeGreaterThan(0);
    expect(coverage.cancelledNonAcademyHost).toBeGreaterThan(0);
  });
});
