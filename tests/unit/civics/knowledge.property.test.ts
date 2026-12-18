import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import {
  CIVICS_INITIAL_KNOWLEDGE_IDS,
  CIVICS_KNOWLEDGE_IDS,
  CIVICS_KNOWLEDGE_PREREQUISITES,
  type CivicsBlueprintId,
  type CivicsInstitution,
  type CivicsKnowledge,
  type CivicsKnowledgeId,
  type CivicsResearch,
} from '../../../src/simulation/civics/types';
import { M6_CONTENT_RULES, m6Content } from '../../../src/simulation/core/m6Content';
import {
  M6_MAX_KNOWLEDGE_CARRIERS,
  M6_MAX_RESEARCH_PROJECTS,
} from '../../../src/simulation/core/m6Types';
import { compareStableIds, formatSequenceId } from '../../../src/simulation/core/ids';
import { M6_RNG_STREAMS } from '../../../src/simulation/civics/streams';
import {
  CIVICS_RESOURCE_IDS,
  type CivicsAccountProjection,
} from '../../../src/simulation/civics/economyEffects';
import type { CivicsRngSource } from '../../../src/simulation/civics/institutions';
import {
  advanceResearchMonth,
  breakthroughProbabilityBP,
  researchPointsForScholar,
  resolveKnowledgeMonthly,
  startResearch,
  type CivicsKnowledgeBlueprintContent,
  type CivicsKnowledgeCharacterProjection,
  type CivicsKnowledgeContentEntry,
  type CivicsKnowledgeEventDraft,
  type CivicsKnowledgeRuleConfig,
} from '../../../src/simulation/civics/knowledge';

const CONTENT = m6Content();
const BLUEPRINTS = CONTENT.blueprints();
const KNOWLEDGE_ENTRIES = CONTENT.knowledgeEntries();
const RULES: CivicsKnowledgeRuleConfig = {
  minScholarSkillXP: M6_CONTENT_RULES.research.minScholarSkillXP,
  skillXpDivisor: M6_CONTENT_RULES.research.skillXpDivisor,
  pointsBase: M6_CONTENT_RULES.research.pointsBase,
  pointsMaxPerScholarPerMonth: M6_CONTENT_RULES.research.pointsMaxPerScholarPerMonth,
  breakthroughBaseBP: M6_CONTENT_RULES.research.breakthroughBaseBP,
  breakthroughStepBP: M6_CONTENT_RULES.research.breakthroughStepBP,
  breakthroughMaxBP: M6_CONTENT_RULES.research.breakthroughMaxBP,
  stallCancelMonths: M6_CONTENT_RULES.research.stallCancelMonths,
  academyTransmissionIntervalMonths: M6_CONTENT_RULES.research.academyTransmissionIntervalMonths,
  academyTransmissionKnowledgePerCycle: M6_CONTENT_RULES.research.academyTransmissionKnowledgePerCycle,
  archiveCapacityBase: M6_CONTENT_RULES.research.archiveCapacityBase,
  archiveCapacityWithSealingLore: M6_CONTENT_RULES.research.archiveCapacityWithSealingLore,
  maxKnowledgeCarriers: M6_MAX_KNOWLEDGE_CARRIERS,
  maxResearchProjects: M6_MAX_RESEARCH_PROJECTS,
  probabilityScaleBP: 10_000,
};

const ACADEMY = 'shinobi-m6:blueprint-academy' as const;
const ARCHIVE = 'shinobi-m6:blueprint-archive' as const;
const S1 = 'shinobi-m3:settlement-s1';
const S2 = 'shinobi-m3:settlement-s2';
const MATERIALS = CIVICS_RESOURCE_IDS.materials;

const K01 = 'shinobi-m6:knowledge-01' as const;
const K02 = 'shinobi-m6:knowledge-02' as const;
const K03 = 'shinobi-m6:knowledge-03' as const;
const K04 = 'shinobi-m6:knowledge-04' as const;
const K05 = 'shinobi-m6:knowledge-05' as const;
const K06 = 'shinobi-m6:knowledge-06' as const;
const K07 = 'shinobi-m6:knowledge-07' as const;
const K08 = 'shinobi-m6:knowledge-08' as const;
const K09 = 'shinobi-m6:knowledge-09' as const;
const K10 = 'shinobi-m6:knowledge-10' as const;
const K11 = 'shinobi-m6:knowledge-11' as const;

const INITIAL_IDS = new Set<string>(CIVICS_INITIAL_KNOWLEDGE_IDS);
const RESEARCHABLE_IDS: readonly CivicsKnowledgeId[] = [
  K05, K06, K07, K08, K09, K10, K11, 'shinobi-m6:knowledge-12',
];
const EXTRA_IDS: readonly CivicsKnowledgeId[] = [
  K05, K06, K07, K08, K09, K10, K11, 'shinobi-m6:knowledge-12',
];
const CASCADE_TARGETS: readonly CivicsKnowledgeId[] = [K05, K06, K07, K09, K11];

type StartInput = Parameters<typeof startResearch>[0];
type Sample<A> = A extends fc.Arbitrary<infer T> ? T : never;

function makeInstitution(
  blueprintId: CivicsBlueprintId,
  serial: number,
  overrides: Partial<CivicsInstitution> = {},
): CivicsInstitution {
  return {
    institutionId: formatSequenceId('institution', serial),
    blueprintId,
    settlementId: S1,
    status: 'active',
    foundedMonthIndex: 0,
    roles: {},
    unpaidMonths: 0,
    vacantMonths: 0,
    decliningMonths: 0,
    ...overrides,
  };
}

function makeAcademy(
  serial: number,
  scholar1: string | null,
  scholar2: string | null,
  settlementId = S1,
): CivicsInstitution {
  return makeInstitution(ACADEMY, serial, {
    settlementId,
    roles: { 'scholar-1': scholar1, 'scholar-2': scholar2 },
  });
}

function makeProject(
  serial: number,
  institutionId: string,
  knowledgeId: CivicsKnowledgeId,
  overrides: Partial<CivicsResearch> = {},
): CivicsResearch {
  return {
    projectId: formatSequenceId('project', serial),
    institutionId,
    knowledgeId,
    startedMonthIndex: 1,
    points: 0,
    stalledMonths: 0,
    overshootMonths: 0,
    ...overrides,
  };
}

function knowledgeEntryFrom(
  knowledgeId: CivicsKnowledgeId,
  status: CivicsKnowledge['status'],
  carrierIds: readonly string[],
  options: { readonly archivedIn?: string | null; readonly inventedMonthIndex?: number | null; readonly inventorId?: string | null } = {},
): CivicsKnowledge {
  const carriers = status === 'unknown' || status === 'lost'
    ? []
    : [...new Set(carrierIds)].sort(compareStableIds).slice(0, M6_MAX_KNOWLEDGE_CARRIERS);
  return {
    knowledgeId,
    status,
    inventedMonthIndex: status === 'unknown'
      ? null
      : options.inventedMonthIndex ?? (status === 'lost' ? 1 : 0),
    inventorId: status === 'unknown'
      ? null
      : options.inventorId ?? (INITIAL_IDS.has(knowledgeId) ? null : 'character-1'),
    carrierIds: carriers,
    archivedInInstitutionId: status === 'known' ? options.archivedIn ?? null : null,
  };
}

function buildKnowledgeState(
  statuses: ReadonlyMap<CivicsKnowledgeId, CivicsKnowledge['status']>,
  carriers: Partial<Record<CivicsKnowledgeId, readonly string[]>> = {},
  archived: Partial<Record<CivicsKnowledgeId, string>> = {},
): CivicsKnowledge[] {
  return CIVICS_KNOWLEDGE_IDS.map((knowledgeId) => knowledgeEntryFrom(
    knowledgeId,
    statuses.get(knowledgeId) ?? 'unknown',
    carriers[knowledgeId] ?? [],
    { archivedIn: archived[knowledgeId] ?? null },
  ));
}

/** Expands extra-known flags through the frozen prerequisite DAG in content order. */
function closedKnownStatuses(
  knownFlags: readonly boolean[],
  lostFlags: readonly boolean[] = EXTRA_IDS.map(() => false),
): Map<CivicsKnowledgeId, CivicsKnowledge['status']> {
  const statuses = new Map<CivicsKnowledgeId, CivicsKnowledge['status']>();
  for (const id of CIVICS_INITIAL_KNOWLEDGE_IDS) statuses.set(id, 'known');
  EXTRA_IDS.forEach((knowledgeId, index) => {
    const prerequisites = CIVICS_KNOWLEDGE_PREREQUISITES[knowledgeId];
    const prerequisitesKnown = prerequisites.every((prerequisiteId) => statuses.get(prerequisiteId) === 'known');
    if (!prerequisitesKnown) {
      statuses.set(knowledgeId, 'unknown');
    } else if (knownFlags[index] === true) {
      statuses.set(knowledgeId, 'known');
    } else if (lostFlags[index] === true) {
      statuses.set(knowledgeId, 'lost');
    } else {
      statuses.set(knowledgeId, 'unknown');
    }
  });
  return statuses;
}

function sortedCarriers(ids: readonly string[]): string[] {
  return [...ids].sort(compareStableIds);
}

function assertCarrierInvariants(entry: CivicsKnowledge, characterById: ReadonlyMap<string, CivicsKnowledgeCharacterProjection>) {
  expect(entry.carrierIds.length).toBeLessThanOrEqual(RULES.maxKnowledgeCarriers);
  expect(new Set(entry.carrierIds).size).toBe(entry.carrierIds.length);
  expect(entry.carrierIds).toEqual(sortedCarriers(entry.carrierIds));
  for (const carrierId of entry.carrierIds) {
    const character = characterById.get(carrierId);
    expect(character, `${entry.knowledgeId} carrier ${carrierId}`).toBeDefined();
    expect(character!.alive).toBe(true);
  }
}

function eventsOfType<T extends CivicsKnowledgeEventDraft['type']>(
  events: readonly CivicsKnowledgeEventDraft[],
  type: T,
): Extract<CivicsKnowledgeEventDraft, { type: T }>[] {
  return events.filter((event): event is Extract<CivicsKnowledgeEventDraft, { type: T }> => event.type === type);
}

function scriptedRng(draws: readonly number[]): { readonly rng: CivicsRngSource; readonly drawCount: () => number } {
  let cursor = 0;
  return {
    rng: {
      nextInt(stream, maxExclusive) {
        expect(stream).toBe(M6_RNG_STREAMS.research);
        expect(maxExclusive).toBe(RULES.probabilityScaleBP);
        return draws[cursor++ % draws.length] ?? 0;
      },
    },
    drawCount: () => cursor,
  };
}

function zeroRng(): CivicsRngSource {
  return { nextInt: () => 0 };
}

function charactersFrom(
  entries: readonly { readonly characterId: string; readonly alive: boolean; readonly skillXP: number }[],
): CivicsKnowledgeCharacterProjection[] {
  return entries.map((entry) => ({ ...entry }));
}

function accountsFor(settlements: readonly string[], materialsBalance: number): CivicsAccountProjection[] {
  return settlements.flatMap((settlementId) => [
    { settlementId, resourceId: CIVICS_RESOURCE_IDS.food, balance: 1000 },
    { settlementId, resourceId: MATERIALS, balance: materialsBalance },
    { settlementId, resourceId: CIVICS_RESOURCE_IDS.currency, balance: 0 },
  ]);
}

describe('property 1: carriers stay bounded, unique, sorted and reference character records', () => {
  const charIds = Array.from({ length: 14 }, (_, index) => `character-${index + 1}`);
  const arb = fc.record({
    aliveTail: fc.array(fc.boolean(), { minLength: 6, maxLength: 6 }),
    skillXPs: fc.array(fc.integer({ min: 0, max: 1200 }), { minLength: 14, maxLength: 14 }),
    initialCarriers: fc.tuple(
      fc.subarray([charIds[0]!, charIds[1]!, charIds[2]!, charIds[3]!], { minLength: 1, maxLength: 4 }),
      fc.subarray([charIds[0]!, charIds[1]!, charIds[2]!, charIds[3]!], { minLength: 1, maxLength: 4 }),
      fc.subarray([charIds[0]!, charIds[1]!, charIds[2]!, charIds[3]!], { minLength: 1, maxLength: 4 }),
      fc.subarray([charIds[0]!, charIds[1]!, charIds[2]!, charIds[3]!], { minLength: 1, maxLength: 4 }),
    ),
    academyCount: fc.integer({ min: 0, max: 2 }),
    academyScholars: fc.array(fc.constantFrom(...charIds), { minLength: 4, maxLength: 4 }),
    teachingCompletions: fc.array(
      fc.record({
        teacherIndex: fc.integer({ min: 0, max: 13 }),
        learnerIndex: fc.integer({ min: 0, max: 13 }),
      }),
      { maxLength: 24 },
    ),
    hasArchive: fc.boolean(),
  });

  const run = (input: Sample<typeof arb>) => {
    const allChars = charIds.map((characterId, index) => ({
      characterId,
      alive: index < 8 ? true : input.aliveTail[index - 8]!,
      skillXP: input.skillXPs[index]!,
    }));
    const characterById = new Map(allChars.map((entry) => [entry.characterId, entry]));
    const knowledge: CivicsKnowledge[] = CIVICS_KNOWLEDGE_IDS.map((knowledgeId, index) => {
      if (index >= 4) return knowledgeEntryFrom(knowledgeId, 'unknown', []);
      return knowledgeEntryFrom(knowledgeId, 'known', input.initialCarriers[index]!);
    });
    const institutions: CivicsInstitution[] = [];
    for (let index = 0; index < input.academyCount; index += 1) {
      institutions.push(makeAcademy(
        index + 1,
        input.academyScholars[index * 2]!,
        input.academyScholars[index * 2 + 1]!,
        index === 0 ? S1 : S2,
      ));
    }
    if (input.hasArchive) institutions.push(makeInstitution(ARCHIVE, 10, { roles: { keeper: null } }));
    const completions = input.teachingCompletions.map((pair) => ({
      teacherId: charIds[pair.teacherIndex]!,
      learnerId: charIds[pair.learnerIndex]!,
    }));
    let maxCarriers = 0;
    for (let monthIndex = 1; monthIndex <= 8; monthIndex += 1) {
      const result = resolveKnowledgeMonthly({
        monthIndex,
        knowledge,
        research: [],
        institutions,
        blueprints: BLUEPRINTS as readonly CivicsKnowledgeBlueprintContent[],
        characters: charactersFrom(allChars),
        knowledgeEntries: KNOWLEDGE_ENTRIES as readonly CivicsKnowledgeContentEntry[],
        teachingCompletions: completions,
        rules: RULES,
        rng: zeroRng(),
      });
      knowledge.length = 0;
      knowledge.push(...result.patch.knowledge);
      for (const entry of knowledge) {
        assertCarrierInvariants(entry, characterById);
        maxCarriers = Math.max(maxCarriers, entry.carrierIds.length);
      }
    }
    return maxCarriers;
  };

  it('holds across generated six-month transmission sequences', () => {
    fc.assert(fc.property(arb, (input) => {
      run(input);
    }), { seed: 20261217, numRuns: 60 });

    const sampledMax = fc.sample(arb, { numRuns: 120, seed: 20261217 }).map((input) => run(input));
    expect(Math.max(...sampledMax)).toBe(RULES.maxKnowledgeCarriers);

    // Deterministic witness: four known entries start with four carriers and
    // receive one new teacher-completed learner each month until the cap.
    const witness: Sample<typeof arb> = {
      aliveTail: [true, true, true, true, true, true],
      skillXPs: Array.from({ length: 14 }, () => 160),
      initialCarriers: [
        ['character-1', 'character-2', 'character-3', 'character-4'],
        ['character-1', 'character-2', 'character-3', 'character-4'],
        ['character-1', 'character-2', 'character-3', 'character-4'],
        ['character-1', 'character-2', 'character-3', 'character-4'],
      ],
      academyCount: 0,
      academyScholars: ['character-1', 'character-1', 'character-1', 'character-1'],
      teachingCompletions: Array.from({ length: 10 }, (_, offset) => ({
        teacherIndex: 0,
        learnerIndex: 4 + offset,
      })),
      hasArchive: false,
    };
    expect(run(witness)).toBe(RULES.maxKnowledgeCarriers);
  });
});

describe('property 2: known knowledge always has known prerequisites (prerequisite DAG closure)', () => {
  const arb = fc.record({
    mode: fc.constantFrom('cascade' as const, 'general' as const),
    alive: fc.array(fc.boolean(), { minLength: 4, maxLength: 4 }),
    knownFlags: fc.array(fc.boolean(), { minLength: 8, maxLength: 8 }),
    lostFlags: fc.array(fc.boolean(), { minLength: 8, maxLength: 8 }),
    carrierPicks: fc.array(fc.integer({ min: 0, max: 15 }), { minLength: 10, maxLength: 10 }),
    hasArchive: fc.boolean(),
  });

  const run = (input: Sample<typeof arb>) => {
    const charIds = ['character-1', 'character-2', 'character-3', 'character-4'];
    const allChars = charIds.map((characterId, index) => ({
      characterId,
      alive: input.alive[index]!,
      skillXP: 160,
    }));
    let statuses: Map<CivicsKnowledgeId, CivicsKnowledge['status']>;
    const carriers: Partial<Record<CivicsKnowledgeId, string[]>> = {};
    if (input.mode === 'cascade') {
      statuses = new Map<CivicsKnowledgeId, CivicsKnowledge['status']>();
      for (const id of CIVICS_INITIAL_KNOWLEDGE_IDS) statuses.set(id, 'known');
      for (const id of EXTRA_IDS) statuses.set(id, 'unknown');
      statuses.set(K05, 'known');
      carriers[K01] = ['character-1', 'character-2'];
      carriers[K02] = ['character-1'];
      carriers[K03] = ['character-1'];
      carriers[K04] = ['character-1'];
      carriers[K05] = ['character-3'];
    } else {
      statuses = closedKnownStatuses(input.knownFlags, input.lostFlags);
      let cursor = 0;
      for (const knowledgeId of CIVICS_KNOWLEDGE_IDS) {
        const status = statuses.get(knowledgeId)!;
        if (status === 'unknown') continue;
        const pick = input.carrierPicks[cursor % input.carrierPicks.length] ?? 0;
        cursor += 1;
        if (status === 'lost') {
          carriers[knowledgeId] = [];
        } else {
          const chosen = [
            charIds[pick % 4]!,
            ...(pick >= 8 ? [charIds[(pick + 1) % 4]!] : []),
          ];
          carriers[knowledgeId] = [...new Set(chosen)];
        }
      }
    }
    const archived: Partial<Record<CivicsKnowledgeId, string>> = {};
    const institutions: CivicsInstitution[] = [];
    if (input.hasArchive && input.mode === 'general') {
      institutions.push(makeInstitution(ARCHIVE, 1, { roles: { keeper: null } }));
    }
    let knowledge = buildKnowledgeState(statuses, carriers, archived);
    const inputSnapshot = new Map(knowledge.map((entry) => [entry.knowledgeId, entry]));
    const result = resolveKnowledgeMonthly({
      monthIndex: 1,
      knowledge,
      research: [],
      institutions,
      blueprints: BLUEPRINTS as readonly CivicsKnowledgeBlueprintContent[],
      characters: charactersFrom(allChars),
      knowledgeEntries: KNOWLEDGE_ENTRIES as readonly CivicsKnowledgeContentEntry[],
      teachingCompletions: [],
      rules: RULES,
      rng: zeroRng(),
    });
    knowledge = [...result.patch.knowledge];
    const outputById = new Map(knowledge.map((entry) => [entry.knowledgeId, entry]));

    for (const entry of knowledge) {
      if (entry.status !== 'known') continue;
      for (const prerequisiteId of CIVICS_KNOWLEDGE_PREREQUISITES[entry.knowledgeId]) {
        expect(outputById.get(prerequisiteId)?.status, `${entry.knowledgeId} requires ${prerequisiteId}`).toBe('known');
      }
      // Transitive DAG closure.
      const stack = [...CIVICS_KNOWLEDGE_PREREQUISITES[entry.knowledgeId]];
      while (stack.length > 0) {
        const prerequisiteId = stack.pop()!;
        expect(outputById.get(prerequisiteId)?.status).toBe('known');
        stack.push(...CIVICS_KNOWLEDGE_PREREQUISITES[prerequisiteId]);
      }
      if (entry.carrierIds.length === 0) expect(entry.archivedInInstitutionId).not.toBeNull();
    }
    for (const entry of knowledge) {
      if (entry.status !== 'lost') continue;
      expect(entry.carrierIds).toEqual([]);
      expect(entry.archivedInInstitutionId).toBeNull();
    }

    let liveCarrierCascadeLosses = 0;
    for (const entry of knowledge) {
      if (entry.status !== 'lost') continue;
      const before = inputSnapshot.get(entry.knowledgeId)!;
      const hadLiveCarrier = before.status === 'known'
        && before.carrierIds.some((carrierId) => allChars.find((character) => character.characterId === carrierId)?.alive === true);
      if (hadLiveCarrier) liveCarrierCascadeLosses += 1;
    }
    return { liveCarrierCascadeLosses };
  };

  it('keeps the known set prerequisite-closed and cascades loss across generated deaths', () => {
    fc.assert(fc.property(arb, (input) => {
      run(input);
    }), { seed: 20261217, numRuns: 120 });

    const sampled = fc.sample(arb, { numRuns: 200, seed: 20261217 }).map((input) => run(input));
    expect(sampled.some((outcome) => outcome.liveCarrierCascadeLosses > 0)).toBe(true);

    // Deterministic witness: K09 loses its only (dead) carrier while K10 is
    // known with a live carrier; the prerequisite cascade then loses K10.
    const witness: Sample<typeof arb> = {
      mode: 'general',
      alive: [false, false, false, true],
      knownFlags: [false, false, false, false, true, true, false, false],
      lostFlags: [false, false, false, false, false, false, false, false],
      carrierPicks: [3, 3, 3, 3, 0, 3, 0, 0, 0, 0],
      hasArchive: false,
    };
    expect(run(witness).liveCarrierCascadeLosses).toBeGreaterThan(0);
  });
});

describe('property 3: loss happens iff carriers are empty and no active archive preserves the entry', () => {
  const arb = fc.record({
    targetAlive: fc.array(fc.boolean(), { minLength: 3, maxLength: 3 }),
    archiveMode: fc.constantFrom('none' as const, 'archivesTarget' as const, 'fullOther' as const, 'dissolvedArchive' as const),
  });

  const run = (input: Sample<typeof arb>) => {
    const archiveId = formatSequenceId('institution', 1);
    const dissolvedArchiveId = formatSequenceId('institution', 9);
    const allChars = [
      { characterId: 'character-0', alive: true, skillXP: 160 },
      { characterId: 'character-1', alive: input.targetAlive[0]!, skillXP: 160 },
      { characterId: 'character-2', alive: input.targetAlive[1]!, skillXP: 160 },
      { characterId: 'character-3', alive: input.targetAlive[2]!, skillXP: 160 },
    ];
    const statuses = new Map<CivicsKnowledgeId, CivicsKnowledge['status']>();
    for (const id of CIVICS_INITIAL_KNOWLEDGE_IDS) statuses.set(id, 'known');
    for (const id of EXTRA_IDS) statuses.set(id, 'unknown');
    statuses.set(K05, 'known');
    const carriers: Partial<Record<CivicsKnowledgeId, readonly string[]>> = {
      [K01]: ['character-0'],
      [K02]: ['character-0'],
      [K03]: ['character-0'],
      [K04]: ['character-0'],
      [K05]: ['character-1', 'character-2', 'character-3'],
    };
    let archived: Partial<Record<CivicsKnowledgeId, string>> = {};
    const institutions: CivicsInstitution[] = [];
    if (input.archiveMode === 'archivesTarget') {
      institutions.push(makeInstitution(ARCHIVE, 1, { roles: { keeper: null } }));
      archived = { [K01]: archiveId, [K02]: archiveId, [K03]: archiveId, [K05]: archiveId };
    } else if (input.archiveMode === 'fullOther') {
      institutions.push(makeInstitution(ARCHIVE, 1, { roles: { keeper: null } }));
      archived = { [K01]: archiveId, [K02]: archiveId, [K03]: archiveId, [K04]: archiveId };
    } else if (input.archiveMode === 'dissolvedArchive') {
      archived = { [K05]: dissolvedArchiveId };
    }
    const knowledge = buildKnowledgeState(statuses, carriers, archived);
    const result = resolveKnowledgeMonthly({
      monthIndex: 1,
      knowledge,
      research: [],
      institutions,
      blueprints: BLUEPRINTS as readonly CivicsKnowledgeBlueprintContent[],
      characters: charactersFrom(allChars),
      knowledgeEntries: KNOWLEDGE_ENTRIES as readonly CivicsKnowledgeContentEntry[],
      teachingCompletions: [],
      rules: RULES,
      rng: zeroRng(),
    });
    const outputById = new Map(result.patch.knowledge.map((entry) => [entry.knowledgeId, entry]));
    const target = outputById.get(K05)!;
    const lostEvents = eventsOfType(result.events, 'knowledge_lost').filter((event) => event.payload.knowledgeId === K05);
    const cleanedAlive = [0, 1, 2].filter((index) => input.targetAlive[index]).map((index) => `character-${index + 1}`);
    const expectProtected = cleanedAlive.length === 0 && input.archiveMode === 'archivesTarget';
    const expectLost = cleanedAlive.length === 0 && !expectProtected;
    if (cleanedAlive.length > 0) {
      expect(target.status).toBe('known');
      expect(target.carrierIds).toEqual(sortedCarriers(cleanedAlive));
      expect(lostEvents).toEqual([]);
      if (input.archiveMode === 'archivesTarget') expect(target.archivedInInstitutionId).toBe(archiveId);
      else expect(target.archivedInInstitutionId).toBeNull();
    } else if (expectProtected) {
      expect(target.status).toBe('known');
      expect(target.carrierIds).toEqual([]);
      expect(target.archivedInInstitutionId).toBe(archiveId);
      expect(lostEvents).toEqual([]);
    } else {
      expect(target.status).toBe('lost');
      expect(target.carrierIds).toEqual([]);
      expect(target.archivedInInstitutionId).toBeNull();
      const expectedReason = input.archiveMode === 'dissolvedArchive' ? 'archive_dissolved' : 'carriers_dead';
      expect(lostEvents).toEqual([
        { type: 'knowledge_lost', payload: { knowledgeId: K05, reason: expectedReason } },
      ]);
    }
    expect(outputById.get(K01)!.status).toBe('known');
    for (const entry of result.patch.knowledge) {
      if (entry.status === 'lost') {
        expect(entry.carrierIds).toEqual([]);
        expect(entry.archivedInInstitutionId).toBeNull();
      }
    }
    return {
      partialDeath: cleanedAlive.length > 0,
      fullDeath: cleanedAlive.length === 0,
      archiveDissolvedLoss: expectLost && input.archiveMode === 'dissolvedArchive',
      protectedLoss: expectProtected,
    };
  };

  it('matches the loss oracle across generated carrier survivors and archive states', () => {
    fc.assert(fc.property(arb, (input) => {
      run(input);
    }), { seed: 20261217, numRuns: 150 });

    const sampled = fc.sample(arb, { numRuns: 240, seed: 20261217 }).map((input) => run(input));
    expect(sampled.some((outcome) => outcome.partialDeath)).toBe(true);
    expect(sampled.some((outcome) => outcome.fullDeath)).toBe(true);
    expect(sampled.some((outcome) => outcome.archiveDissolvedLoss)).toBe(true);
    expect(sampled.some((outcome) => outcome.protectedLoss)).toBe(true);

    // Deterministic witnesses for each loss/protection branch.
    expect(run({ targetAlive: [true, false, false], archiveMode: 'none' }).partialDeath).toBe(true);
    expect(run({ targetAlive: [false, false, false], archiveMode: 'none' }).fullDeath).toBe(true);
    expect(run({ targetAlive: [false, false, false], archiveMode: 'dissolvedArchive' }).archiveDissolvedLoss).toBe(true);
    expect(run({ targetAlive: [false, false, false], archiveMode: 'archivesTarget' }).protectedLoss).toBe(true);
  });
});

describe('property 4: invention events map one-to-one to research projects and enforce I-08', () => {
  const arb = fc.record({
    skillXPs: fc.array(fc.integer({ min: 0, max: 400 }), { minLength: 3, maxLength: 3 }),
    attempts: fc.array(fc.record({
      month: fc.integer({ min: 1, max: 4 }),
      knowledgeId: fc.constantFrom(...RESEARCHABLE_IDS),
      academyIndex: fc.integer({ min: 0, max: 1 }),
      actorIndex: fc.integer({ min: 0, max: 2 }),
    }), { maxLength: 10 }),
    draws: fc.array(fc.oneof(
      fc.constant(0),
      fc.integer({ min: 0, max: 9999 }),
    ), { minLength: 1, maxLength: 12 }),
  });

  const run = (input: Sample<typeof arb>) => {
    const charIds = ['character-1', 'character-2', 'character-3'];
    const allChars = charIds.map((characterId, index) => ({
      characterId,
      alive: true,
      skillXP: input.skillXPs[index]!,
    }));
    const institutions = [
      makeAcademy(1, 'character-1', 'character-2', S1),
      makeAcademy(2, 'character-2', 'character-3', S2),
    ];
    const activeAcademyIds = new Set(institutions.map((institution) => institution.institutionId));
    const initialCarriers: Partial<Record<CivicsKnowledgeId, string[]>> = {};
    for (const id of CIVICS_INITIAL_KNOWLEDGE_IDS) initialCarriers[id] = ['character-1'];
    let knowledge = buildKnowledgeState(closedKnownStatuses(EXTRA_IDS.map(() => false)), initialCarriers);
    let research: CivicsResearch[] = [];
    let nextProjectSerial = 1;
    const started = new Map<string, { readonly knowledgeId: CivicsKnowledgeId; readonly institutionId: string }>();
    const inventedProjects = new Set<string>();
    const inventedKnowledge = new Set<string>();
    let inventions = 0;
    let busyRejections = 0;
    const rng = scriptedRng(input.draws);

    for (let monthIndex = 1; monthIndex <= 8; monthIndex += 1) {
      for (const attempt of input.attempts) {
        if (attempt.month !== monthIndex) continue;
        const request: StartInput['request'] = {
          actorId: charIds[attempt.actorIndex]!,
          institutionId: institutions[attempt.academyIndex]!.institutionId,
          knowledgeId: attempt.knowledgeId,
          trigger: 'player',
        };
        const before = { research, nextProjectSerial };
        const result = startResearch({
          monthIndex,
          research,
          nextProjectSerial,
          institutions,
          blueprints: BLUEPRINTS as readonly CivicsKnowledgeBlueprintContent[],
          characters: charactersFrom(allChars),
          knowledge,
          knowledgeEntries: KNOWLEDGE_ENTRIES as readonly CivicsKnowledgeContentEntry[],
          accounts: accountsFor([S1, S2], 1000),
          rules: RULES,
          request,
        });
        if (!result.ok) {
          expect(result.code).toMatch(/^(UNAUTHORIZED_ACTOR|KNOWLEDGE_NOT_RESEARCHABLE|RESEARCH_SLOT_BUSY|INSUFFICIENT_STOCK)$/);
          expect(research).toEqual(before.research);
          expect(nextProjectSerial).toBe(before.nextProjectSerial);
          if (result.code === 'RESEARCH_SLOT_BUSY') busyRejections += 1;
          continue;
        }
        research = [...result.patch.research];
        nextProjectSerial = result.patch.nextProjectSerial;
        const startedEvent = eventsOfType(result.events, 'research_started')[0]!;
        started.set(startedEvent.payload.projectId, {
          knowledgeId: startedEvent.payload.knowledgeId,
          institutionId: startedEvent.payload.institutionId,
        });
        expect(result.events).toHaveLength(1);
        expect(result.economy).toEqual([]);
        const duplicate = startResearch({
          monthIndex,
          research,
          nextProjectSerial,
          institutions,
          blueprints: BLUEPRINTS as readonly CivicsKnowledgeBlueprintContent[],
          characters: charactersFrom(allChars),
          knowledge,
          knowledgeEntries: KNOWLEDGE_ENTRIES as readonly CivicsKnowledgeContentEntry[],
          accounts: accountsFor([S1, S2], 1000),
          rules: RULES,
          request,
        });
        expect(duplicate).toEqual({ ok: false, code: 'RESEARCH_SLOT_BUSY' });
        busyRejections += 1;
      }

      const advanced = advanceResearchMonth({
        monthIndex,
        research,
        institutions,
        blueprints: BLUEPRINTS as readonly CivicsKnowledgeBlueprintContent[],
        characters: charactersFrom(allChars),
        knowledge,
        knowledgeEntries: KNOWLEDGE_ENTRIES as readonly CivicsKnowledgeContentEntry[],
        accounts: accountsFor([S1, S2], 1000),
        rules: RULES,
      });
      research = [...advanced.patch.research];

      const monthly = resolveKnowledgeMonthly({
        monthIndex,
        knowledge,
        research,
        institutions,
        blueprints: BLUEPRINTS as readonly CivicsKnowledgeBlueprintContent[],
        characters: charactersFrom(allChars),
        knowledgeEntries: KNOWLEDGE_ENTRIES as readonly CivicsKnowledgeContentEntry[],
        teachingCompletions: [],
        rules: RULES,
        rng: rng.rng,
      });
      knowledge = [...monthly.patch.knowledge];
      research = [...monthly.patch.research];
      const outputById = new Map(knowledge.map((entry) => [entry.knowledgeId, entry]));

      for (const event of eventsOfType(monthly.events, 'knowledge_invented')) {
        const { projectId, knowledgeId, origin, inventorId, carrierIds } = event.payload;
        expect(origin === 'research' || origin === 'reinvention').toBe(true);
        expect(inventorId).not.toBeNull();
        expect(projectId).not.toBeNull();
        const originProject = started.get(projectId!);
        expect(originProject).toBeDefined();
        expect(originProject!.knowledgeId).toBe(knowledgeId);
        expect(inventedProjects.has(projectId!)).toBe(false);
        inventedProjects.add(projectId!);
        inventedKnowledge.add(knowledgeId);
        inventions += 1;
        expect(carrierIds).toEqual(sortedCarriers(carrierIds));
        expect(carrierIds.length).toBeLessThanOrEqual(RULES.maxKnowledgeCarriers);
        expect(outputById.get(knowledgeId)!.status).toBe('known');
        expect(research.some((project) => project.projectId === projectId)).toBe(false);
      }

      // I-08 invariants on the output research projects.
      expect(research.length).toBeLessThanOrEqual(RULES.maxResearchProjects);
      const projectIds = research.map((project) => project.projectId);
      expect(new Set(projectIds).size).toBe(projectIds.length);
      const perAcademy = new Map<string, number>();
      const perKnowledge = new Map<string, number>();
      for (const project of research) {
        expect(started.has(project.projectId)).toBe(true);
        expect(activeAcademyIds.has(project.institutionId)).toBe(true);
        perAcademy.set(project.institutionId, (perAcademy.get(project.institutionId) ?? 0) + 1);
        perKnowledge.set(project.knowledgeId, (perKnowledge.get(project.knowledgeId) ?? 0) + 1);
        expect(outputById.get(project.knowledgeId)!.status).not.toBe('known');
        for (const prerequisiteId of CIVICS_KNOWLEDGE_PREREQUISITES[project.knowledgeId]) {
          expect(outputById.get(prerequisiteId)?.status, `${project.knowledgeId} prerequisite ${prerequisiteId}`).toBe('known');
        }
        expect(project.points).toBeGreaterThanOrEqual(0);
        expect(project.startedMonthIndex).toBeLessThanOrEqual(monthIndex);
      }
      for (const count of perAcademy.values()) expect(count).toBeLessThanOrEqual(1);
      for (const count of perKnowledge.values()) expect(count).toBeLessThanOrEqual(1);
    }

    return { inventions, busyRejections, inventedKnowledge };
  };

  it('links every invention to one started project and keeps project slots unique', () => {
    fc.assert(fc.property(arb, (input) => {
      run(input);
    }), { seed: 20261217, numRuns: 70 });

    const sampled = fc.sample(arb, { numRuns: 90, seed: 20261217 }).map((input) => run(input));
    expect(sampled.reduce((sum, outcome) => sum + outcome.inventions, 0)).toBeGreaterThan(0);
    expect(sampled.reduce((sum, outcome) => sum + outcome.busyRejections, 0)).toBeGreaterThan(0);

    // Deterministic witness: one research start (plus its duplicate rejection)
    // invents K05 within three months when the research draw is 0.
    const witness: Sample<typeof arb> = {
      skillXPs: [400, 400, 400],
      attempts: [{ month: 1, knowledgeId: K05, academyIndex: 0, actorIndex: 0 }],
      draws: [0],
    };
    const outcome = run(witness);
    expect(outcome.inventions).toBeGreaterThan(0);
    expect(outcome.busyRejections).toBeGreaterThan(0);
  });
});

describe('property 5: transmissions respect the shared monthly cap and name the right source', () => {
  const charIds = Array.from({ length: 12 }, (_, index) => `character-${index + 1}`);
  const arb = fc.record({
    aliveTail: fc.array(fc.boolean(), { minLength: 10, maxLength: 10 }),
    knownFlags: fc.array(fc.boolean(), { minLength: 8, maxLength: 8 }),
    assumedCarrierCounts: fc.array(fc.integer({ min: 1, max: 8 }), { minLength: 12, maxLength: 12 }),
    carrierOffsets: fc.array(fc.integer({ min: 0, max: 11 }), { minLength: 12, maxLength: 12 }),
    academyCount: fc.integer({ min: 0, max: 2 }),
    academyScholars: fc.array(fc.integer({ min: 0, max: 5 }), { minLength: 4, maxLength: 4 }),
    teachingCompletions: fc.array(fc.record({
      teacherIndex: fc.integer({ min: 0, max: 11 }),
      learnerIndex: fc.integer({ min: 0, max: 11 }),
    }), { maxLength: 18 }),
    monthIndex: fc.constantFrom(1, 5, 6, 12),
  });

  const run = (input: Sample<typeof arb>) => {
    const allChars = charIds.map((characterId, index) => ({
      characterId,
      alive: index < 2 ? true : input.aliveTail[index - 2]!,
      skillXP: 160,
    }));
    const aliveIds = allChars.filter((entry) => entry.alive).map((entry) => entry.characterId);
    const characterById = new Map(allChars.map((entry) => [entry.characterId, entry]));
    const statuses = closedKnownStatuses(input.knownFlags);
    const carriers: Partial<Record<CivicsKnowledgeId, string[]>> = {};
    let cursor = 0;
    for (const knowledgeId of CIVICS_KNOWLEDGE_IDS) {
      if (statuses.get(knowledgeId) !== 'known') continue;
      const slot = cursor;
      cursor += 1;
      const count = Math.min(input.assumedCarrierCounts[slot]!, aliveIds.length);
      const start = input.carrierOffsets[slot]!;
      const picked = Array.from({ length: count }, (_, offset) => aliveIds[(start + offset) % aliveIds.length]!);
      carriers[knowledgeId] = [...new Set(picked)];
    }
    const inputKnowledge = buildKnowledgeState(statuses, carriers);
    const inputById = new Map(inputKnowledge.map((entry) => [entry.knowledgeId, entry]));
    const institutions: CivicsInstitution[] = [];
    for (let index = 0; index < input.academyCount; index += 1) {
      institutions.push(makeAcademy(
        index + 1,
        charIds[input.academyScholars[index * 2]!]!,
        charIds[input.academyScholars[index * 2 + 1]!]!,
        index === 0 ? S1 : S2,
      ));
    }
    const activeAcademies = institutions.filter((institution) => institution.status === 'active');
    const scholarIds = new Set<string>();
    for (const academy of activeAcademies) {
      for (const holder of Object.values(academy.roles)) if (holder !== null) scholarIds.add(holder);
    }
    const completions = input.teachingCompletions.map((completion) => ({
      teacherId: charIds[completion.teacherIndex]!,
      learnerId: charIds[completion.learnerIndex]!,
    }));
    const result = resolveKnowledgeMonthly({
      monthIndex: input.monthIndex,
      knowledge: inputKnowledge,
      research: [],
      institutions,
      blueprints: BLUEPRINTS as readonly CivicsKnowledgeBlueprintContent[],
      characters: charactersFrom(allChars),
      knowledgeEntries: KNOWLEDGE_ENTRIES as readonly CivicsKnowledgeContentEntry[],
      teachingCompletions: completions,
      rules: RULES,
      rng: zeroRng(),
    });
    const outputById = new Map(result.patch.knowledge.map((entry) => [entry.knowledgeId, entry]));
    for (const entry of result.patch.knowledge) assertCarrierInvariants(entry, characterById);

    const transmitted = eventsOfType(result.events, 'knowledge_transmitted');
    const teachingCounts = new Map<string, number>();
    const monthlyCounts = new Map<string, number>();
    const teachingByTeacher = new Map<string, number>();
    const learnersByKnowledge = new Map<string, string[]>();
    let teachingEvents = 0;
    let academyEvents = 0;
    for (const event of transmitted) {
      const { knowledgeId, learnerId, teacherId, via } = event.payload;
      expect(learnerId).not.toBe(teacherId);
      expect(characterById.get(learnerId)?.alive).toBe(true);
      expect(inputById.get(knowledgeId)!.carrierIds).not.toContain(learnerId);
      expect(outputById.get(knowledgeId)!.carrierIds).toContain(learnerId);
      monthlyCounts.set(knowledgeId, (monthlyCounts.get(knowledgeId) ?? 0) + 1);
      if (via === 'teaching') {
        teachingEvents += 1;
        expect(teacherId).not.toBeNull();
        expect(inputById.get(knowledgeId)!.carrierIds).toContain(teacherId!);
        expect(teacherId).not.toBe(learnerId);
        teachingCounts.set(knowledgeId, (teachingCounts.get(knowledgeId) ?? 0) + 1);
        teachingByTeacher.set(teacherId!, (teachingByTeacher.get(teacherId!) ?? 0) + 1);
      } else {
        academyEvents += 1;
        expect(teacherId).toBeNull();
        expect(scholarIds.has(learnerId)).toBe(true);
      }
      const list = learnersByKnowledge.get(knowledgeId) ?? [];
      list.push(learnerId);
      learnersByKnowledge.set(knowledgeId, list);
    }
    for (const count of teachingCounts.values()) expect(count).toBeLessThanOrEqual(1);
    // Shared monthly cap: teaching and every academy transmit each knowledge at
    // most once per month and the month total stays within the 12-event bucket.
    for (const count of monthlyCounts.values()) expect(count).toBeLessThanOrEqual(1);
    expect(transmitted.length).toBeLessThanOrEqual(12);
    expect(academyEvents).toBeLessThanOrEqual(activeAcademies.length * RULES.academyTransmissionKnowledgePerCycle);
    if (input.monthIndex % RULES.academyTransmissionIntervalMonths !== 0) {
      expect(academyEvents).toBe(0);
    }
    for (const entry of result.patch.knowledge) {
      if (entry.status !== 'known') continue;
      const expectedCarriers = sortedCarriers([
        ...(inputById.get(entry.knowledgeId)!.carrierIds),
        ...(learnersByKnowledge.get(entry.knowledgeId) ?? []),
      ]);
      expect(entry.carrierIds).toEqual(expectedCarriers);
      expect(entry.carrierIds.length).toBeLessThanOrEqual(RULES.maxKnowledgeCarriers);
    }
    return {
      teachingEvents,
      academyEvents,
      maxCarriers: Math.max(0, ...result.patch.knowledge.map((entry) => entry.carrierIds.length)),
      skipped: completions.length > teachingEvents,
      totalTransmissions: transmitted.length,
      duplicateKnowledge: [...monthlyCounts.values()].some((count) => count > 1),
      multiKnowledgeTeaching: [...teachingByTeacher.values()].some((count) => count >= 2),
      twoAcademies: activeAcademies.length === 2,
      sameMonthMultipleCompletions: completions.length >= 2 && teachingEvents >= 2,
    };
  };

  it('bounds teaching and academy transmission across generated months, carriers and schedules', () => {
    fc.assert(fc.property(arb, (input) => {
      run(input);
    }), { seed: 20261217, numRuns: 140 });

    const sampled = fc.sample(arb, { numRuns: 220, seed: 20261217 }).map((input) => run(input));
    expect(sampled.some((outcome) => outcome.teachingEvents > 0)).toBe(true);
    expect(sampled.some((outcome) => outcome.academyEvents > 0)).toBe(true);
    expect(sampled.some((outcome) => outcome.maxCarriers === RULES.maxKnowledgeCarriers)).toBe(true);
    expect(sampled.some((outcome) => outcome.skipped)).toBe(true);
    expect(sampled.some((outcome) => outcome.multiKnowledgeTeaching)).toBe(true);
    expect(sampled.some((outcome) => outcome.twoAcademies)).toBe(true);
    expect(sampled.some((outcome) => outcome.sameMonthMultipleCompletions)).toBe(true);
    expect(sampled.every((outcome) => outcome.totalTransmissions <= 12 && !outcome.duplicateKnowledge)).toBe(true);

    // Deterministic witness: month 6 has an academy cycle, K01 starts at the
    // carrier cap, K05 is known and carried off the teacher; the first
    // completion teaches K02..K04, later completions are skipped while the
    // academy still transmits K05.
    const witness: Sample<typeof arb> = {
      aliveTail: Array.from({ length: 10 }, () => true),
      knownFlags: [true, false, false, false, false, false, false, false],
      assumedCarrierCounts: [8, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
      carrierOffsets: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0],
      academyCount: 1,
      academyScholars: [0, 1, 0, 1],
      teachingCompletions: [
        { teacherIndex: 0, learnerIndex: 8 },
        { teacherIndex: 0, learnerIndex: 9 },
        { teacherIndex: 0, learnerIndex: 0 },
        { teacherIndex: 0, learnerIndex: 1 },
      ],
      monthIndex: 6,
    };
    const outcome = run(witness);
    expect(outcome.teachingEvents).toBeGreaterThan(0);
    expect(outcome.academyEvents).toBeGreaterThan(0);
    expect(outcome.maxCarriers).toBe(RULES.maxKnowledgeCarriers);
    expect(outcome.skipped).toBe(true);

    // Deterministic witness: two multi-knowledge teachers teach K01..K04 to two
    // learners with two active academies in the same month; the shared
    // transmitted set keeps the academy phase from duplicating any knowledge.
    const multiWitness: Sample<typeof arb> = {
      aliveTail: Array.from({ length: 10 }, () => true),
      knownFlags: Array.from({ length: 8 }, () => false),
      assumedCarrierCounts: [2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1],
      carrierOffsets: [0, 0, 2, 2, 0, 0, 0, 0, 0, 0, 0, 0],
      academyCount: 2,
      academyScholars: [4, 5, 4, 5],
      teachingCompletions: [
        { teacherIndex: 0, learnerIndex: 8 },
        { teacherIndex: 2, learnerIndex: 9 },
      ],
      monthIndex: 6,
    };
    const multiOutcome = run(multiWitness);
    expect(multiOutcome.teachingEvents).toBe(4);
    expect(multiOutcome.multiKnowledgeTeaching).toBe(true);
    expect(multiOutcome.twoAcademies).toBe(true);
    expect(multiOutcome.sameMonthMultipleCompletions).toBe(true);
    expect(multiOutcome.totalTransmissions).toBe(4);
    expect(multiOutcome.duplicateKnowledge).toBe(false);

    // Deterministic witness: a teacher carrying all 12 known entries reaches
    // the 12-event monthly transmission bucket and the next completion emits none.
    const capWitness: Sample<typeof arb> = {
      aliveTail: Array.from({ length: 10 }, () => true),
      knownFlags: Array.from({ length: 8 }, () => true),
      assumedCarrierCounts: Array.from({ length: 12 }, () => 1),
      carrierOffsets: Array.from({ length: 12 }, () => 0),
      academyCount: 0,
      academyScholars: [0, 0, 0, 0],
      teachingCompletions: [
        { teacherIndex: 0, learnerIndex: 1 },
        { teacherIndex: 0, learnerIndex: 2 },
      ],
      monthIndex: 1,
    };
    const capOutcome = run(capWitness);
    expect(capOutcome.teachingEvents).toBe(12);
    expect(capOutcome.totalTransmissions).toBe(12);
    expect(capOutcome.duplicateKnowledge).toBe(false);
  });
});

describe('property 6: reinvention uses the reinvention origin and stays learnable', () => {
  const arb = fc.record({
    targetId: fc.constantFrom(...CASCADE_TARGETS),
    skillXPs: fc.array(fc.integer({ min: 60, max: 400 }), { minLength: 2, maxLength: 2 }),
    draws: fc.array(fc.integer({ min: 0, max: 9999 }), { minLength: 1, maxLength: 10 }),
    startMonth: fc.integer({ min: 1, max: 8 }),
  });

  const run = (input: Sample<typeof arb>) => {
    const allChars = [
      { characterId: 'character-1', alive: true, skillXP: input.skillXPs[0]! },
      { characterId: 'character-2', alive: true, skillXP: input.skillXPs[1]! },
      { characterId: 'character-3', alive: true, skillXP: 160 },
      { characterId: 'character-4', alive: true, skillXP: 160 },
    ];
    const academyA = makeAcademy(1, 'character-1', 'character-2', S1);
    const academyB = makeAcademy(2, 'character-3', 'character-4', S2);
    const statuses = new Map<CivicsKnowledgeId, CivicsKnowledge['status']>();
    for (const id of CIVICS_INITIAL_KNOWLEDGE_IDS) statuses.set(id, 'known');
    for (const id of EXTRA_IDS) statuses.set(id, 'unknown');
    statuses.set(input.targetId, 'lost');
    const carriers: Partial<Record<CivicsKnowledgeId, string[]>> = {};
    for (const id of CIVICS_INITIAL_KNOWLEDGE_IDS) {
      carriers[id] = ['character-1', 'character-2', 'character-3'];
    }
    let knowledge = buildKnowledgeState(statuses, carriers);

    const start = startResearch({
      monthIndex: input.startMonth,
      research: [],
      nextProjectSerial: 1,
      institutions: [academyA, academyB],
      blueprints: BLUEPRINTS as readonly CivicsKnowledgeBlueprintContent[],
      characters: charactersFrom(allChars),
      knowledge,
      knowledgeEntries: KNOWLEDGE_ENTRIES as readonly CivicsKnowledgeContentEntry[],
      accounts: accountsFor([S1, S2], 100_000),
      rules: RULES,
      request: {
        actorId: 'character-1',
        institutionId: academyA.institutionId,
        knowledgeId: input.targetId,
        trigger: 'player',
      },
    });
    expect(start.ok).toBe(true);
    if (!start.ok) return { invented: false, taught: false };
    let research = [...start.patch.research];
    const projectId = research[0]!.projectId;
    knowledge = [...start.patch.knowledge];
    const rng = scriptedRng(input.draws);

    let invented = false;
    let inventedAt = input.startMonth;
    let inventedCarriers: readonly string[] = [];
    for (let monthIndex = input.startMonth + 1; monthIndex <= input.startMonth + 24 && !invented; monthIndex += 1) {
      const advanced = advanceResearchMonth({
        monthIndex,
        research,
        institutions: [academyA, academyB],
        blueprints: BLUEPRINTS as readonly CivicsKnowledgeBlueprintContent[],
        characters: charactersFrom(allChars),
        knowledge,
        knowledgeEntries: KNOWLEDGE_ENTRIES as readonly CivicsKnowledgeContentEntry[],
        accounts: accountsFor([S1, S2], 100_000),
        rules: RULES,
      });
      research = [...advanced.patch.research];
      const monthly = resolveKnowledgeMonthly({
        monthIndex,
        knowledge,
        research,
        institutions: [academyA, academyB],
        blueprints: BLUEPRINTS as readonly CivicsKnowledgeBlueprintContent[],
        characters: charactersFrom(allChars),
        knowledgeEntries: KNOWLEDGE_ENTRIES as readonly CivicsKnowledgeContentEntry[],
        teachingCompletions: [],
        rules: RULES,
        rng: rng.rng,
      });
      knowledge = [...monthly.patch.knowledge];
      research = [...monthly.patch.research];
      const events = eventsOfType(monthly.events, 'knowledge_invented');
      if (events.length === 0) continue;
      expect(events).toHaveLength(1);
      const event = events[0]!;
      expect(event.payload.origin).toBe('reinvention');
      expect(event.payload.projectId).toBe(projectId);
      expect(event.payload.inventorId).not.toBeNull();
      expect(event.payload.carrierIds).toEqual(sortedCarriers(event.payload.carrierIds));
      expect(event.payload.carrierIds).toContain(event.payload.inventorId!);
      const entry = knowledge.find((candidate) => candidate.knowledgeId === input.targetId)!;
      expect(entry.status).toBe('known');
      expect(entry.carrierIds).toEqual(event.payload.carrierIds);
      invented = true;
      inventedAt = monthIndex;
      inventedCarriers = [...event.payload.carrierIds];
    }
    expect(invented).toBe(true);

    // The next 6-month academy cycle transmits the reinvented knowledge to a scholar
    // of the second academy: it has fewer carriers than the initial entries and
    // neither of academy B's scholars carries it yet.
    const nextCycleMonth = Math.floor(inventedAt / RULES.academyTransmissionIntervalMonths)
      * RULES.academyTransmissionIntervalMonths + RULES.academyTransmissionIntervalMonths;
    const taughtRun = resolveKnowledgeMonthly({
      monthIndex: nextCycleMonth,
      knowledge,
      research,
      institutions: [academyA, academyB],
      blueprints: BLUEPRINTS as readonly CivicsKnowledgeBlueprintContent[],
      characters: charactersFrom(allChars),
      knowledgeEntries: KNOWLEDGE_ENTRIES as readonly CivicsKnowledgeContentEntry[],
      teachingCompletions: [],
      rules: RULES,
      rng: zeroRng(),
    });
    const transmitted = eventsOfType(taughtRun.events, 'knowledge_transmitted').filter((event) =>
      event.payload.knowledgeId === input.targetId);
    expect(transmitted).toHaveLength(1);
    expect(transmitted[0]!.payload.via).toBe('academy');
    expect(transmitted[0]!.payload.teacherId).toBeNull();
    expect(transmitted[0]!.payload.learnerId).toBe('character-3');
    const afterTeach = taughtRun.patch.knowledge.find((entry) => entry.knowledgeId === input.targetId)!;
    expect(afterTeach.status).toBe('known');
    expect(afterTeach.carrierIds).toEqual(sortedCarriers([...inventedCarriers, 'character-3']));
    expect(afterTeach.carrierIds).toContain('character-3');
    return { invented: true, taught: true };
  };

  it('emits reinvention origins and keeps the reinvented knowledge learnable', () => {
    fc.assert(fc.property(arb, (input) => {
      const outcome = run(input);
      expect(outcome).toEqual({ invented: true, taught: true });
    }), { seed: 20261217, numRuns: 50 });

    const sampled = fc.sample(arb, { numRuns: 60, seed: 20261217 }).map((input) => run(input));
    expect(sampled.every((outcome) => outcome.invented && outcome.taught)).toBe(true);
  });
});

describe('property 7: research consumption, stall cancellation and capped breakthrough odds', () => {
  it('never deducts when materials are short and otherwise deducts exactly the monthly cost', () => {
    const arb = fc.record({
      targetId: fc.constantFrom(K05 as CivicsKnowledgeId, K10 as CivicsKnowledgeId),
      materialsBalance: fc.integer({ min: 0, max: 6 }),
      skillXPs: fc.array(fc.integer({ min: 0, max: 500 }), { minLength: 2, maxLength: 2 }),
      projectPoints: fc.integer({ min: 0, max: 120 }),
      stalledMonths: fc.integer({ min: 0, max: 3 }),
      overshootMonths: fc.integer({ min: 0, max: 6 }),
    });

    const run = (input: Sample<typeof arb>) => {
      const allChars = [
        { characterId: 'character-1', alive: true, skillXP: input.skillXPs[0]! },
        { characterId: 'character-2', alive: true, skillXP: input.skillXPs[1]! },
      ];
      const academy = makeAcademy(1, 'character-1', 'character-2');
      const statuses = new Map<CivicsKnowledgeId, CivicsKnowledge['status']>();
      for (const id of CIVICS_INITIAL_KNOWLEDGE_IDS) statuses.set(id, 'known');
      for (const id of EXTRA_IDS) statuses.set(id, 'unknown');
      statuses.set(K09, 'known');
      const carriers: Partial<Record<CivicsKnowledgeId, string[]>> = {};
      for (const id of [...CIVICS_INITIAL_KNOWLEDGE_IDS, K09]) carriers[id] = ['character-1'];
      const knowledge = buildKnowledgeState(statuses, carriers);
      const project = makeProject(1, academy.institutionId, input.targetId, {
        points: input.projectPoints,
        stalledMonths: input.stalledMonths,
        overshootMonths: input.overshootMonths,
        startedMonthIndex: 1,
      });
      const entry = KNOWLEDGE_ENTRIES.find((candidate) => candidate.knowledgeId === input.targetId)!;
      const cost = entry.materialsPerMonth!;
      const target = entry.researchPoints!;
      const result = advanceResearchMonth({
        monthIndex: 1,
        research: [project],
        institutions: [academy],
        blueprints: BLUEPRINTS as readonly CivicsKnowledgeBlueprintContent[],
        characters: charactersFrom(allChars),
        knowledge,
        knowledgeEntries: KNOWLEDGE_ENTRIES as readonly CivicsKnowledgeContentEntry[],
        accounts: accountsFor([S1], input.materialsBalance),
        rules: RULES,
      });
      const output = result.patch.research[0]!;
      if (input.materialsBalance < cost) {
        expect(result.economy).toEqual([]);
        expect(output).toEqual({ ...project, stalledMonths: input.stalledMonths + 1 });
        return { paid: false };
      }
      const scholarPoints = allChars.reduce((sum, character) => sum + researchPointsForScholar(character.skillXP, RULES), 0);
      expect(result.economy).toEqual([
        { kind: 'consumption', settlementId: S1, resourceId: MATERIALS, amount: cost },
      ]);
      expect(input.materialsBalance - cost).toBeGreaterThanOrEqual(0);
      expect(output.points).toBe(input.projectPoints + scholarPoints);
      expect(output.stalledMonths).toBe(0);
      expect(output.overshootMonths).toBe(input.overshootMonths + (input.projectPoints >= target ? 1 : 0));
      return { paid: true };
    };

    fc.assert(fc.property(arb, (input) => {
      run(input);
    }), { seed: 20261217, numRuns: 150 });

    const sampled = fc.sample(arb, { numRuns: 200, seed: 20261217 }).map((input) => run(input));
    expect(sampled.some((outcome) => outcome.paid)).toBe(true);
    expect(sampled.some((outcome) => !outcome.paid)).toBe(true);

    // Deterministic witnesses: enough materials for K05's monthly cost (2) and none.
    const paidWitness: Sample<typeof arb> = {
      targetId: K05,
      materialsBalance: 6,
      skillXPs: [0, 0],
      projectPoints: 0,
      stalledMonths: 0,
      overshootMonths: 0,
    };
    const unpaidWitness: Sample<typeof arb> = {
      targetId: K05,
      materialsBalance: 0,
      skillXPs: [0, 0],
      projectPoints: 0,
      stalledMonths: 0,
      overshootMonths: 0,
    };
    expect(run(paidWitness).paid).toBe(true);
    expect(run(unpaidWitness).paid).toBe(false);
  });

  it('cancels exactly on the third consecutive stalled month and never charges during stalls', () => {
    const arb = fc.record({
      initialStalledMonths: fc.integer({ min: 0, max: 2 }),
      initialPoints: fc.integer({ min: 0, max: 80 }),
      skillXPs: fc.array(fc.integer({ min: 0, max: 400 }), { minLength: 2, maxLength: 2 }),
    });

    const run = (input: Sample<typeof arb>) => {
      const allChars = [
        { characterId: 'character-1', alive: true, skillXP: input.skillXPs[0]! },
        { characterId: 'character-2', alive: true, skillXP: input.skillXPs[1]! },
      ];
      const academy = makeAcademy(1, 'character-1', 'character-2');
      const statuses = new Map<CivicsKnowledgeId, CivicsKnowledge['status']>();
      for (const id of CIVICS_INITIAL_KNOWLEDGE_IDS) statuses.set(id, 'known');
      for (const id of EXTRA_IDS) statuses.set(id, 'unknown');
      const carriers: Partial<Record<CivicsKnowledgeId, string[]>> = {};
      for (const id of CIVICS_INITIAL_KNOWLEDGE_IDS) carriers[id] = ['character-1'];
      const knowledge = buildKnowledgeState(statuses, carriers);
      let research: CivicsResearch[] = [makeProject(1, academy.institutionId, K05, {
        points: input.initialPoints,
        stalledMonths: input.initialStalledMonths,
      })];
      const monthsToCancel = RULES.stallCancelMonths - input.initialStalledMonths;
      let cancelledAt = -1;
      let economyTotal = 0;
      for (let month = 1; month <= monthsToCancel + 2; month += 1) {
        const advanced = advanceResearchMonth({
          monthIndex: month,
          research,
          institutions: [academy],
          blueprints: BLUEPRINTS as readonly CivicsKnowledgeBlueprintContent[],
          characters: charactersFrom(allChars),
          knowledge,
          knowledgeEntries: KNOWLEDGE_ENTRIES as readonly CivicsKnowledgeContentEntry[],
          accounts: accountsFor([S1], 0),
          rules: RULES,
        });
        economyTotal += advanced.economy.reduce((sum, operation) => sum + operation.amount, 0);
        research = [...advanced.patch.research];
        const monthly = resolveKnowledgeMonthly({
          monthIndex: month,
          knowledge,
          research,
          institutions: [academy],
          blueprints: BLUEPRINTS as readonly CivicsKnowledgeBlueprintContent[],
          characters: charactersFrom(allChars),
          knowledgeEntries: KNOWLEDGE_ENTRIES as readonly CivicsKnowledgeContentEntry[],
          teachingCompletions: [],
          rules: RULES,
          rng: zeroRng(),
        });
        const cancellations = eventsOfType(monthly.events, 'research_cancelled');
        research = [...monthly.patch.research];
        if (month < monthsToCancel) {
          expect(cancellations).toEqual([]);
          expect(research).toHaveLength(1);
          expect(research[0]!.points).toBe(input.initialPoints);
        } else if (month === monthsToCancel) {
          expect(cancellations).toEqual([
            { type: 'research_cancelled', payload: { projectId: formatSequenceId('project', 1), reason: 'stalled' } },
          ]);
          expect(research).toEqual([]);
          cancelledAt = month;
        } else {
          expect(cancellations).toEqual([]);
          expect(research).toEqual([]);
        }
      }
      expect(cancelledAt).toBe(monthsToCancel);
      expect(economyTotal).toBe(0);
      return { monthsToCancel };
    };

    fc.assert(fc.property(arb, (input) => {
      run(input);
    }), { seed: 20261217, numRuns: 100 });

    expect(new Set(fc.sample(arb, { numRuns: 60, seed: 20261217 }).map((input) => run(input).monthsToCancel)).size).toBe(3);

    // Deterministic witnesses for all three monthsToCancel values.
    const witnessMonths = new Set([0, 1, 2].map((initialStalledMonths) =>
      run({ initialStalledMonths, initialPoints: 0, skillXPs: [0, 0] }).monthsToCancel));
    expect([...witnessMonths].sort()).toEqual([1, 2, 3]);
  });

  it('invents iff the draw beats the capped 3500 + 1500 * overshoot probability', () => {
    const arb = fc.record({
      overshootMonths: fc.integer({ min: 0, max: 8 }),
      draw: fc.integer({ min: 0, max: 9999 }),
      reached: fc.boolean(),
      skillXPs: fc.array(fc.integer({ min: 60, max: 1000 }), { minLength: 2, maxLength: 2 }),
    });

    const run = (input: Sample<typeof arb>) => {
      const allChars = [
        { characterId: 'character-1', alive: true, skillXP: input.skillXPs[0]! },
        { characterId: 'character-2', alive: true, skillXP: input.skillXPs[1]! },
      ];
      const academy = makeAcademy(1, 'character-1', 'character-2');
      const statuses = new Map<CivicsKnowledgeId, CivicsKnowledge['status']>();
      for (const id of CIVICS_INITIAL_KNOWLEDGE_IDS) statuses.set(id, 'known');
      for (const id of EXTRA_IDS) statuses.set(id, 'unknown');
      const carriers: Partial<Record<CivicsKnowledgeId, string[]>> = {};
      for (const id of CIVICS_INITIAL_KNOWLEDGE_IDS) carriers[id] = ['character-1'];
      const knowledge = buildKnowledgeState(statuses, carriers);
      const entry = KNOWLEDGE_ENTRIES.find((candidate) => candidate.knowledgeId === K05)!;
      const project = makeProject(1, academy.institutionId, K05, {
        points: input.reached ? entry.researchPoints! : entry.researchPoints! - 1,
        overshootMonths: input.overshootMonths,
      });
      const script = scriptedRng([input.draw]);
      const result = resolveKnowledgeMonthly({
        monthIndex: 3,
        knowledge,
        research: [project],
        institutions: [academy],
        blueprints: BLUEPRINTS as readonly CivicsKnowledgeBlueprintContent[],
        characters: charactersFrom(allChars),
        knowledgeEntries: KNOWLEDGE_ENTRIES as readonly CivicsKnowledgeContentEntry[],
        teachingCompletions: [],
        rules: RULES,
        rng: script.rng,
      });
      const probability = breakthroughProbabilityBP(input.overshootMonths, RULES);
      expect(probability).toBe(Math.min(10_000, 3500 + 1500 * input.overshootMonths));
      expect(probability).toBeLessThanOrEqual(10_000);
      if (input.overshootMonths >= 5) expect(probability).toBe(10_000);
      expect(script.drawCount()).toBe(input.reached ? 1 : 0);
      const invented = eventsOfType(result.events, 'knowledge_invented');
      if (!input.reached) {
        expect(invented).toEqual([]);
        expect(result.patch.research).toEqual([project]);
      } else if (input.draw < probability) {
        expect(invented).toHaveLength(1);
        expect(invented[0]!.payload.origin).toBe('research');
        expect(invented[0]!.payload.projectId).toBe(project.projectId);
        expect(result.patch.research).toEqual([]);
        expect(result.patch.knowledge.find((candidate) => candidate.knowledgeId === K05)!.status).toBe('known');
      } else {
        expect(invented).toEqual([]);
        expect(result.patch.research).toEqual([project]);
      }
      return { probability, invented: invented.length === 1 };
    };

    fc.assert(fc.property(arb, (input) => {
      run(input);
    }), { seed: 20261217, numRuns: 180 });

    const sampled = fc.sample(arb, { numRuns: 200, seed: 20261217 }).map((input) => run(input));
    expect(sampled.some((outcome) => outcome.invented)).toBe(true);
    expect(sampled.some((outcome) => outcome.probability === 10_000)).toBe(true);
    expect(sampled.some((outcome) => outcome.probability === 3500)).toBe(true);

    // Deterministic witnesses for the base and capped breakthrough probabilities.
    const baseProbability: Sample<typeof arb> = {
      overshootMonths: 0,
      draw: 0,
      reached: true,
      skillXPs: [60, 60],
    };
    const minimumOutcome = run(baseProbability);
    expect(minimumOutcome.probability).toBe(3500);
    expect(minimumOutcome.invented).toBe(true);
    expect(run({ ...baseProbability, overshootMonths: 5 }).probability).toBe(10_000);
  });
});
