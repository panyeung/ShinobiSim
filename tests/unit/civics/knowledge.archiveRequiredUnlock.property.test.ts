import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import {
  CIVICS_BLUEPRINT_REQUIRED_KNOWLEDGE,
  CIVICS_KNOWLEDGE_IDS,
  type CivicsBlueprintId,
  type CivicsInstitution,
  type CivicsInstitutionStatus,
  type CivicsKnowledge,
  type CivicsKnowledgeId,
  type CivicsKnowledgeStatus,
} from '../../../src/simulation/civics/types';
import { compareStableIds, formatSequenceId } from '../../../src/simulation/core/ids';
import { M6_CONTENT_RULES, m6Content } from '../../../src/simulation/core/m6Content';
import {
  M6_MAX_KNOWLEDGE_CARRIERS,
  M6_MAX_RESEARCH_PROJECTS,
} from '../../../src/simulation/core/m6Types';
import { createM6World } from '../../../src/simulation/core/m6WorldCreation';
import type { CivicsRngSource } from '../../../src/simulation/civics/institutions';
import {
  resolveKnowledgeMonthly,
  type CivicsKnowledgeBlueprintContent,
  type CivicsKnowledgeCharacterProjection,
  type CivicsKnowledgeContentEntry,
  type CivicsKnowledgeEventDraft,
  type CivicsKnowledgeRuleConfig,
  type CivicsTeachingCompletion,
} from '../../../src/simulation/civics/knowledge';
import { applyScenarioCommand, driveM6Months } from '../../../tools/m6-harness';

const CONTENT = m6Content();
const BLUEPRINTS = CONTENT.blueprints() as readonly CivicsKnowledgeBlueprintContent[];
const KNOWLEDGE_ENTRIES = CONTENT.knowledgeEntries() as readonly CivicsKnowledgeContentEntry[];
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

const ARCHIVE = 'shinobi-m6:blueprint-archive' as const;
const K03 = 'shinobi-m6:knowledge-03' as const;
const K11 = 'shinobi-m6:knowledge-11' as const;
const K03_INDEX = CIVICS_KNOWLEDGE_IDS.indexOf(K03);
const K11_INDEX = CIVICS_KNOWLEDGE_IDS.indexOf(K11);
const CHARACTER_IDS = ['character-1', 'character-2', 'character-3', 'character-4'] as const;
const ACTIVE_ARCHIVE_SERIALS = [5, 6] as const;
const DECLINING_ARCHIVE_SERIAL = 7;
const NON_ARCHIVE_BLUEPRINTS: readonly CivicsBlueprintId[] = [
  'shinobi-m6:blueprint-academy',
  'shinobi-m6:blueprint-granary',
  'shinobi-m6:blueprint-workshop',
];
const ZERO_RNG: CivicsRngSource = { nextInt: () => 0 };

type Sample<A> = A extends fc.Arbitrary<infer T> ? T : never;

function makeInstitution(
  serial: number,
  blueprintId: CivicsBlueprintId,
  status: CivicsInstitutionStatus,
): CivicsInstitution {
  return {
    institutionId: formatSequenceId('institution', serial),
    blueprintId,
    settlementId: 'shinobi-m3:settlement-s1',
    status,
    foundedMonthIndex: 0,
    roles: {},
    unpaidMonths: 0,
    vacantMonths: 0,
    decliningMonths: 0,
  };
}

function byInstitutionId(left: CivicsInstitution, right: CivicsInstitution): number {
  return compareStableIds(left.institutionId, right.institutionId);
}

function aliveCarrierCount(
  entry: CivicsKnowledge,
  characters: readonly CivicsKnowledgeCharacterProjection[],
): number {
  const aliveById = new Map(characters.map((character) => [character.characterId, character.alive]));
  return entry.carrierIds.filter((carrierId) => aliveById.get(carrierId) === true).length;
}

function eventsOfType<T extends CivicsKnowledgeEventDraft['type']>(
  events: readonly CivicsKnowledgeEventDraft[],
  type: T,
): Extract<CivicsKnowledgeEventDraft, { type: T }>[] {
  return events.filter((event): event is Extract<CivicsKnowledgeEventDraft, { type: T }> => event.type === type);
}

const arb = fc.record({
  monthIndex: fc.integer({ min: 1, max: 60 }),
  charAlive: fc.array(fc.boolean(), { minLength: CHARACTER_IDS.length, maxLength: CHARACTER_IDS.length }),
  statusPicks: fc.array(
    fc.constantFrom<CivicsKnowledgeStatus>('known', 'known', 'unknown', 'lost'),
    { minLength: CIVICS_KNOWLEDGE_IDS.length, maxLength: CIVICS_KNOWLEDGE_IDS.length },
  ),
  carrierPicks: fc.array(
    fc.array(fc.integer({ min: 0, max: CHARACTER_IDS.length - 1 }), { minLength: 0, maxLength: 2 }),
    { minLength: CIVICS_KNOWLEDGE_IDS.length, maxLength: CIVICS_KNOWLEDGE_IDS.length },
  ),
  activeArchiveCount: fc.integer({ min: 1, max: 2 }),
  nonArchivePick: fc.option(fc.integer({ min: 0, max: NON_ARCHIVE_BLUEPRINTS.length - 1 }), { nil: null }),
  hasDecliningArchive: fc.boolean(),
  linkedCountPicks: fc.array(fc.integer({ min: 0, max: 7 }), { minLength: 2, maxLength: 2 }),
  linkOffset: fc.integer({ min: 0, max: CIVICS_KNOWLEDGE_IDS.length - 1 }),
  teachingPick: fc.option(
    fc.record({
      teacher: fc.integer({ min: 0, max: CHARACTER_IDS.length - 1 }),
      learner: fc.integer({ min: 0, max: CHARACTER_IDS.length - 1 }),
    }),
    { nil: null },
  ),
  chainMonths: fc.integer({ min: 3, max: 6 }),
  chainTransitions: fc.array(
    fc.record({
      charIndex: fc.integer({ min: 0, max: CHARACTER_IDS.length - 1 }),
      alive: fc.boolean(),
    }),
    { minLength: 6, maxLength: 6 },
  ),
  forceFailureClass: fc.boolean(),
});

interface BuiltWorld {
  readonly knowledge: CivicsKnowledge[];
  readonly characters: CivicsKnowledgeCharacterProjection[];
  readonly institutions: CivicsInstitution[];
  readonly teachingCompletions: CivicsTeachingCompletion[];
}

function buildInitialState(sample: Sample<typeof arb>): BuiltWorld {
  const characters: CivicsKnowledgeCharacterProjection[] = CHARACTER_IDS.map((characterId, index) => ({
    characterId,
    alive: sample.charAlive[index]!,
    skillXP: 160,
  }));
  const archiveCount = sample.activeArchiveCount;
  const archives: CivicsInstitution[] = [];
  for (let index = 0; index < archiveCount; index += 1) {
    archives.push(makeInstitution(ACTIVE_ARCHIVE_SERIALS[index]!, ARCHIVE, 'active'));
  }
  const institutions: CivicsInstitution[] = [...archives];
  if (sample.nonArchivePick !== null) {
    institutions.push(makeInstitution(1, NON_ARCHIVE_BLUEPRINTS[sample.nonArchivePick]!, 'active'));
  }
  if (sample.hasDecliningArchive) {
    institutions.push(makeInstitution(DECLINING_ARCHIVE_SERIAL, ARCHIVE, 'declining'));
  }

  const statuses: CivicsKnowledgeStatus[] = sample.statusPicks.map((status) => status);
  const carriers: string[][] = CIVICS_KNOWLEDGE_IDS.map((_, index) => {
    if (statuses[index] !== 'known') return [];
    return [...new Set(sample.carrierPicks[index]!.map((pick) => CHARACTER_IDS[pick]!))].sort(compareStableIds);
  });
  if (sample.forceFailureClass) {
    // Witness branch: guarantee the m6-short-1 month-59 failure class
    // (full active archive + R known, carrierless and unlinked).
    statuses[K03_INDEX] = 'known';
    carriers[K03_INDEX] = [];
    statuses[K11_INDEX] = 'known';
    carriers[K11_INDEX] = [CHARACTER_IDS[0]!];
    const others = CIVICS_KNOWLEDGE_IDS
      .map((_, index) => index)
      .filter((index) => index !== K03_INDEX && index !== K11_INDEX)
      .slice(0, RULES.archiveCapacityWithSealingLore);
    for (const index of others) {
      statuses[index] = 'known';
      if (carriers[index]!.length === 0) carriers[index] = [CHARACTER_IDS[1]!];
    }
  }

  const knowledge: CivicsKnowledge[] = CIVICS_KNOWLEDGE_IDS.map((knowledgeId, index) => ({
    knowledgeId,
    status: statuses[index]!,
    inventedMonthIndex: statuses[index] === 'unknown' ? null : statuses[index] === 'lost' ? 1 : 0,
    inventorId: statuses[index] === 'unknown' ? null : 'character-1',
    carrierIds: carriers[index]!,
    archivedInInstitutionId: null,
  }));

  const capacity = statuses[K11_INDEX] === 'known'
    ? RULES.archiveCapacityWithSealingLore
    : RULES.archiveCapacityBase;
  const linkedAlready = new Set<string>();
  archives.forEach((archive, archiveIndex) => {
    let desired = Math.min(sample.linkedCountPicks[archiveIndex] ?? 0, capacity + 1);
    if (sample.forceFailureClass && archiveIndex === 0) {
      desired = capacity;
    }
    const ordered: CivicsKnowledge[] = [];
    for (let step = 0; step < CIVICS_KNOWLEDGE_IDS.length; step += 1) {
      const index = (sample.linkOffset + archiveIndex * 3 + step) % CIVICS_KNOWLEDGE_IDS.length;
      const entry = knowledge[index]!;
      if (entry.status !== 'known') continue;
      if (linkedAlready.has(entry.knowledgeId)) continue;
      if (sample.forceFailureClass && archiveIndex === 0 && entry.knowledgeId === K03) continue;
      ordered.push(entry);
    }
    for (const entry of ordered.slice(0, desired)) {
      entry.archivedInInstitutionId = archive.institutionId;
      linkedAlready.add(entry.knowledgeId);
    }
  });

  const teachingCompletions: CivicsTeachingCompletion[] = sample.teachingPick === null
    ? []
    : [{
        teacherId: CHARACTER_IDS[sample.teachingPick.teacher]!,
        learnerId: CHARACTER_IDS[sample.teachingPick.learner]!,
      }];
  return { knowledge, characters, institutions, teachingCompletions };
}

describe('property: active archive required-knowledge protection (Phase 5b)', () => {
  it('keeps an active archive required unlock known and archived across generated months', () => {
    const coverage = {
      failureClassWitness: 0,
      forcedPlaceholderMonths: 0,
      p1PremiseMonths: 0,
      capacityBaseMonths: 0,
      capacityWithSealingMonths: 0,
      chainMonthsTotal: 0,
      retainedRequiredLinks: 0,
      retainedRequiredLinksMonths: 0,
    };

    const run = (sample: Sample<typeof arb>): void => {
      const built = buildInitialState(sample);
      const baseInput = {
        monthIndex: sample.monthIndex,
        knowledge: built.knowledge,
        research: [],
        institutions: built.institutions,
        blueprints: BLUEPRINTS,
        characters: built.characters,
        knowledgeEntries: KNOWLEDGE_ENTRIES,
        teachingCompletions: built.teachingCompletions,
        rules: RULES,
        rng: ZERO_RNG,
      };
      const baseSnapshot = structuredClone({
        knowledge: built.knowledge,
        institutions: built.institutions,
        characters: built.characters,
        teachingCompletions: built.teachingCompletions,
      });
      const first = resolveKnowledgeMonthly(baseInput);
      const second = resolveKnowledgeMonthly({
        ...baseInput,
        knowledge: structuredClone(baseSnapshot.knowledge),
        institutions: structuredClone(baseSnapshot.institutions),
        characters: structuredClone(baseSnapshot.characters),
        teachingCompletions: structuredClone(baseSnapshot.teachingCompletions),
      });
      // P4: determinism and input purity.
      expect(second).toEqual(first);
      expect({
        knowledge: built.knowledge,
        institutions: built.institutions,
        characters: built.characters,
        teachingCompletions: built.teachingCompletions,
      }).toEqual(baseSnapshot);

      const activeArchives = built.institutions
        .filter((institution) => institution.status === 'active' && institution.blueprintId === ARCHIVE)
        .sort(byInstitutionId);
      const activeArchiveIds = new Set(activeArchives.map((archive) => archive.institutionId));

      let monthKnowledge: readonly CivicsKnowledge[] = built.knowledge;
      let monthCharacters: readonly CivicsKnowledgeCharacterProjection[] = built.characters;
      let result = first;
      const totalMonths = 1 + sample.chainMonths;
      for (let step = 0; step < totalMonths; step += 1) {
        const monthStartKnowledge = monthKnowledge;
        if (step > 0) {
          const transition = sample.chainTransitions[step - 1]!;
          monthCharacters = monthCharacters.map((character, index) =>
            index === transition.charIndex ? { ...character, alive: transition.alive } : character);
          const monthInput = {
            monthIndex: sample.monthIndex + step,
            knowledge: monthStartKnowledge,
            research: result.patch.research,
            institutions: built.institutions,
            blueprints: BLUEPRINTS,
            characters: monthCharacters,
            knowledgeEntries: KNOWLEDGE_ENTRIES,
            teachingCompletions: [],
            rules: RULES,
            rng: ZERO_RNG,
          };
          result = resolveKnowledgeMonthly(monthInput);
          monthKnowledge = result.patch.knowledge;
        }
        const monthStartCharacters = monthCharacters;
        const outputById = new Map(result.patch.knowledge.map((entry) => [entry.knowledgeId, entry]));
        const k11Known = monthStartKnowledge.find((entry) => entry.knowledgeId === K11)?.status === 'known';
        const capacity = k11Known
          ? RULES.archiveCapacityWithSealingLore
          : RULES.archiveCapacityBase;
        if (k11Known) coverage.capacityWithSealingMonths += 1;
        else coverage.capacityBaseMonths += 1;
        coverage.chainMonthsTotal += 1;

        const requiredEntry = monthStartKnowledge.find((entry) => entry.knowledgeId === K03)!;
        const requiredAliveCarriers = aliveCarrierCount(requiredEntry, monthStartCharacters);
        const requiredArchivedInActive = requiredEntry.archivedInInstitutionId !== null
          && activeArchiveIds.has(requiredEntry.archivedInInstitutionId);
        const forcedPlaceholder = requiredEntry.status === 'known'
          && requiredAliveCarriers === 0
          && !requiredArchivedInActive;
        if (forcedPlaceholder) coverage.forcedPlaceholderMonths += 1;

        for (const archive of activeArchives) {
          const monthLinkedKnown = monthStartKnowledge
            .filter((entry) => entry.status === 'known' && entry.archivedInInstitutionId === archive.institutionId)
            .map((entry) => entry.knowledgeId);
          if (
            monthLinkedKnown.length >= capacity
            && requiredEntry.status === 'known'
            && requiredAliveCarriers === 0
            && requiredEntry.archivedInInstitutionId === null
          ) {
            coverage.failureClassWitness += 1;
          }

          // P2: no active archive exceeds the month's capacity.
          const outputLinkedKnown = result.patch.knowledge.filter(
            (entry) => entry.status === 'known' && entry.archivedInInstitutionId === archive.institutionId,
          );
          expect(outputLinkedKnown.length, `month ${sample.monthIndex + step} ${archive.institutionId} linked <= capacity`)
            .toBeLessThanOrEqual(capacity);

          // P5: 5b evicts at most one linked entry per archive per month; with
          // spare capacity and no forced placeholder nothing is evicted.
          const excess = Math.max(0, monthLinkedKnown.length - capacity);
          const leftKnown = monthLinkedKnown.filter((knowledgeId) => {
            const after = outputById.get(knowledgeId)!;
            return after.status === 'known' && after.archivedInInstitutionId !== archive.institutionId;
          });
          expect(leftKnown.length, `month ${sample.monthIndex + step} ${archive.institutionId} evicted <= excess + 1`)
            .toBeLessThanOrEqual(excess + 1);
          if (monthLinkedKnown.length <= capacity && !forcedPlaceholder) {
            expect(leftKnown.length, `month ${sample.monthIndex + step} ${archive.institutionId} no eviction without placeholder`)
              .toBe(0);
          }
        }

        // P1 + P3 + capacity-eviction protection for every active archive's required knowledge.
        for (const archive of activeArchives) {
          const requiredId = CIVICS_BLUEPRINT_REQUIRED_KNOWLEDGE[archive.blueprintId];
          if (requiredId === null || requiredId === undefined) continue;
          const startEntry = monthStartKnowledge.find((entry) => entry.knowledgeId === requiredId);
          if (startEntry === undefined || startEntry.status !== 'known') continue;
          const outputEntry = outputById.get(requiredId)!;
          coverage.p1PremiseMonths += 1;
          expect(outputEntry.status, `month ${sample.monthIndex + step} ${requiredId} stays known`).toBe('known');
          const archivedInActive = outputEntry.archivedInInstitutionId !== null
            && activeArchiveIds.has(outputEntry.archivedInInstitutionId);
          expect(
            outputEntry.carrierIds.length > 0 || archivedInActive,
            `month ${sample.monthIndex + step} ${requiredId} is carried or archived in an active archive`,
          ).toBe(true);
          const lostEvents = eventsOfType(result.events, 'knowledge_lost')
            .filter((event) => event.payload.knowledgeId === requiredId);
          expect(lostEvents, `month ${sample.monthIndex + step} no knowledge_lost for ${requiredId}`).toEqual([]);

          // Rule 2: capacity eviction never drops the archive's own required entry
          // when it was already linked to that active archive.
          if (startEntry.archivedInInstitutionId === archive.institutionId) {
            coverage.retainedRequiredLinks += 1;
            expect(
              outputEntry.archivedInInstitutionId,
              `month ${sample.monthIndex + step} required entry kept in ${archive.institutionId}`,
            ).toBe(archive.institutionId);
          }
        }
        if (activeArchives.some((archive) =>
          monthStartKnowledge.find((entry) => entry.knowledgeId === CIVICS_BLUEPRINT_REQUIRED_KNOWLEDGE[archive.blueprintId])?.archivedInInstitutionId === archive.institutionId)) {
          coverage.retainedRequiredLinksMonths += 1;
        }
      }
    };

    fc.assert(fc.property(arb, (sample) => {
      run(sample);
    }), { seed: 20261217, numRuns: 200 });

    fc.sample(arb, { numRuns: 200, seed: 20261217 }).forEach((sample) => {
      run(sample);
    });

    expect(coverage.failureClassWitness).toBeGreaterThan(0);
    expect(coverage.forcedPlaceholderMonths).toBeGreaterThan(0);
    expect(coverage.p1PremiseMonths).toBeGreaterThan(0);
    expect(coverage.capacityBaseMonths).toBeGreaterThan(0);
    expect(coverage.capacityWithSealingMonths).toBeGreaterThan(0);
    expect(coverage.chainMonthsTotal).toBeGreaterThan(0);
    expect(coverage.retainedRequiredLinksMonths).toBeGreaterThan(0);
    console.log(`ARCHIVE_REQUIRED_UNLOCK_COVERAGE ${JSON.stringify(coverage)}`);

    // Deterministic witness: the m6-short-1 month-59 failure class (full active
    // archive + required entry known, carrierless and unlinked).
    const witness: Sample<typeof arb> = {
      monthIndex: 59,
      charAlive: [true, true, true, false],
      statusPicks: CIVICS_KNOWLEDGE_IDS.map(() => 'unknown' as CivicsKnowledgeStatus),
      carrierPicks: CIVICS_KNOWLEDGE_IDS.map(() => [] as number[]),
      activeArchiveCount: 1,
      nonArchivePick: null,
      hasDecliningArchive: false,
      linkedCountPicks: [6, 0],
      linkOffset: 0,
      teachingPick: null,
      chainMonths: 3,
      chainTransitions: Array.from({ length: 6 }, () => ({ charIndex: 0, alive: true })),
      forceFailureClass: true,
    };
    const witnessHitsBefore = coverage.failureClassWitness;
    run(witness);
    expect(coverage.failureClassWitness).toBeGreaterThan(witnessHitsBefore);
  });
});

describe('regression: pinned m6-short-1 month-59 minimal state', () => {
  it('pins k-03 into the full active archive and evicts the most-carried non-required entry', () => {
    const archive = makeInstitution(5, ARCHIVE, 'active');
    const aliveCharacters: CivicsKnowledgeCharacterProjection[] = Array.from({ length: 6 }, (_, index) => ({
      characterId: `character-alive-${index + 1}`,
      alive: true,
      skillXP: 160,
    }));
    const characters: CivicsKnowledgeCharacterProjection[] = [
      ...aliveCharacters,
      { characterId: 'character-last-carrier', alive: false, skillXP: 160 },
    ];
    const aliveId = (index: number) => aliveCharacters[index]!.characterId;
    const carriersByKnowledge: Partial<Record<CivicsKnowledgeId, readonly string[]>> = {
      'shinobi-m6:knowledge-01': [aliveId(0)],
      'shinobi-m6:knowledge-02': [aliveId(0)],
      'shinobi-m6:knowledge-03': ['character-last-carrier'],
      'shinobi-m6:knowledge-04': [aliveId(0)],
      'shinobi-m6:knowledge-05': [aliveId(1)],
      'shinobi-m6:knowledge-06': [aliveId(2)],
      'shinobi-m6:knowledge-07': [aliveId(3)],
      'shinobi-m6:knowledge-08': [aliveId(4)],
      'shinobi-m6:knowledge-09': [aliveId(5)],
      'shinobi-m6:knowledge-11': [aliveId(0)],
    };
    const linkedIds = new Set<CivicsKnowledgeId>([
      'shinobi-m6:knowledge-04',
      'shinobi-m6:knowledge-05',
      'shinobi-m6:knowledge-06',
      'shinobi-m6:knowledge-07',
      'shinobi-m6:knowledge-08',
      'shinobi-m6:knowledge-09',
    ]);
    const knowledge: CivicsKnowledge[] = CIVICS_KNOWLEDGE_IDS.map((knowledgeId) => {
      const carriers = carriersByKnowledge[knowledgeId];
      const known = carriers !== undefined;
      return {
        knowledgeId,
        status: known ? 'known' : 'unknown',
        inventedMonthIndex: known ? 0 : null,
        inventorId: known ? 'character-inventor' : null,
        carrierIds: carriers === undefined ? [] : [...carriers].sort(compareStableIds),
        archivedInInstitutionId: linkedIds.has(knowledgeId) ? archive.institutionId : null,
      };
    });

    const result = resolveKnowledgeMonthly({
      monthIndex: 59,
      knowledge,
      research: [],
      institutions: [archive],
      blueprints: BLUEPRINTS,
      characters,
      knowledgeEntries: KNOWLEDGE_ENTRIES,
      teachingCompletions: [],
      rules: RULES,
      rng: ZERO_RNG,
    });

    const byId = new Map(result.patch.knowledge.map((entry) => [entry.knowledgeId, entry]));
    const k03 = byId.get(K03)!;
    expect(k03.status).toBe('known');
    expect(k03.carrierIds).toEqual([]);
    expect(k03.archivedInInstitutionId).toBe(archive.institutionId);
    // All six linked entries carry one alive carrier, so the tie goes to the larger id.
    const evicted = byId.get('shinobi-m6:knowledge-09')!;
    expect(evicted.archivedInInstitutionId).toBeNull();
    expect(evicted.status).toBe('known');
    expect(eventsOfType(result.events, 'knowledge_lost')).toEqual([]);
    const linked = result.patch.knowledge.filter(
      (entry) => entry.status === 'known' && entry.archivedInInstitutionId === archive.institutionId,
    );
    expect(linked).toHaveLength(RULES.archiveCapacityWithSealingLore);
    expect(linked.map((entry) => entry.knowledgeId)).toEqual([
      'shinobi-m6:knowledge-03',
      'shinobi-m6:knowledge-04',
      'shinobi-m6:knowledge-05',
      'shinobi-m6:knowledge-06',
      'shinobi-m6:knowledge-07',
      'shinobi-m6:knowledge-08',
    ]);
  });

  it('protects k-03 from capacity eviction when sealing lore is lost', () => {
    const archive = makeInstitution(5, ARCHIVE, 'active');
    const characters: CivicsKnowledgeCharacterProjection[] = Array.from({ length: 4 }, (_, index) => ({
      characterId: `character-${index + 1}`,
      alive: true,
      skillXP: 160,
    }));
    const byIndex = (index: number) => characters[index]!.characterId;
    const linkedIds = new Set<CivicsKnowledgeId>([
      K03,
      'shinobi-m6:knowledge-04',
      'shinobi-m6:knowledge-05',
      'shinobi-m6:knowledge-06',
      'shinobi-m6:knowledge-07',
    ]);
    const carriersByKnowledge: Partial<Record<CivicsKnowledgeId, readonly string[]>> = {
      'shinobi-m6:knowledge-01': [byIndex(0)],
      'shinobi-m6:knowledge-02': [byIndex(0)],
      // k-03 has the most carriers; the original comparator would evict it first.
      [K03]: [byIndex(0), byIndex(1), byIndex(2)],
      'shinobi-m6:knowledge-04': [byIndex(0)],
      'shinobi-m6:knowledge-05': [byIndex(1)],
      'shinobi-m6:knowledge-06': [byIndex(2)],
      'shinobi-m6:knowledge-07': [byIndex(3)],
    };
    const knowledge: CivicsKnowledge[] = CIVICS_KNOWLEDGE_IDS.map((knowledgeId) => {
      const carriers = carriersByKnowledge[knowledgeId];
      const known = carriers !== undefined;
      return {
        knowledgeId,
        status: known ? 'known' : 'unknown',
        inventedMonthIndex: known ? 0 : null,
        inventorId: known ? 'character-inventor' : null,
        carrierIds: carriers === undefined ? [] : [...carriers].sort(compareStableIds),
        archivedInInstitutionId: linkedIds.has(knowledgeId) ? archive.institutionId : null,
      };
    });

    const result = resolveKnowledgeMonthly({
      monthIndex: 12,
      knowledge,
      research: [],
      institutions: [archive],
      blueprints: BLUEPRINTS,
      characters,
      knowledgeEntries: KNOWLEDGE_ENTRIES,
      teachingCompletions: [],
      rules: RULES,
      rng: ZERO_RNG,
    });

    const byId = new Map(result.patch.knowledge.map((entry) => [entry.knowledgeId, entry]));
    expect(byId.get(K03)!.archivedInInstitutionId).toBe(archive.institutionId);
    expect(byId.get('shinobi-m6:knowledge-07')!.archivedInInstitutionId).toBeNull();
    const linked = result.patch.knowledge.filter(
      (entry) => entry.status === 'known' && entry.archivedInInstitutionId === archive.institutionId,
    );
    expect(linked).toHaveLength(RULES.archiveCapacityBase);
  });
});

describe('regression: whole-sim m6-short-1 reaches month 60', () => {
  it('applies 60 months under lifespanScaleBp=2500 without invariant rejection', () => {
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
    const snapshots = new Map<number, typeof sandbox.state>();
    const drive = driveM6Months({
      seed: 'm6-short-1',
      initialState: sandbox.state,
      months: 60,
      checkInvariants: true,
      onMonth: (observation) => {
        if (observation.monthIndex === 59 || observation.monthIndex === 60) {
          snapshots.set(observation.monthIndex, observation.after);
        }
      },
    });
    expect(drive.rejection).toBeNull();
    expect(drive.invariantProblems).toEqual([]);
    expect(drive.monthsCompleted).toBe(60);
    for (const monthIndex of [59, 60]) {
      const state = snapshots.get(monthIndex);
      expect(state, `snapshot month ${monthIndex}`).toBeDefined();
      const archive = state!.civics.institutions.find((entry) => entry.institutionId === formatSequenceId('institution', 5));
      expect(archive, `month ${monthIndex} institution_000005`).toBeDefined();
      expect(archive!.status, `month ${monthIndex} institution_000005 active`).toBe('active');
      const k03 = state!.civics.knowledge.find((entry) => entry.knowledgeId === K03);
      expect(k03, `month ${monthIndex} knowledge-03`).toBeDefined();
      expect(k03!.status, `month ${monthIndex} knowledge-03 known`).toBe('known');
      const activeArchiveIds = new Set(state!.civics.institutions
        .filter((institution) => institution.status === 'active' && institution.blueprintId === ARCHIVE)
        .map((institution) => institution.institutionId));
      expect(k03!.archivedInInstitutionId, `month ${monthIndex} knowledge-03 archived`).not.toBeNull();
      expect(activeArchiveIds.has(k03!.archivedInInstitutionId!), `month ${monthIndex} knowledge-03 archived in active archive`).toBe(true);
    }
  }, 240_000);
});
