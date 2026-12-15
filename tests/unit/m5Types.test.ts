import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { canonicalJson } from '../../src/simulation/core/hash';
import {
  M5_CONTENT_PACK_VERSION,
  M5_DEFAULT_LIFESPAN_SCALE_BP,
  M5_ENGINE_VERSION,
  M5_EVENT_FORMAT_VERSION,
  M5_SCHEMA_VERSION,
  M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP,
  M5_TECHNIQUE_IDS,
  M5_BLOODLINE_IDS,
  M5_PROFESSION_IDS,
  isExecutableM5Technique,
  m5ArchiveEventSchema,
  m5BloodlineRecordSchema,
  m5ClanExtensionRecordSchema,
  m5ClanRecordSchema,
  m5CharacterTemplateRecordSchema,
  m5EmittedEventSchema,
  m5ExecutableTechniqueRecordSchema,
  m5ExpressesBloodline,
  m5InheritedBloodlineId,
  m5MortalityHazardBP,
  m5ProfessionRecordSchema,
  m5ScaleLifespanThreshold,
  m5ScaledMortalityBands,
  m5TechniqueRecordSchema,
  type M5TechniqueRecord,
} from '../../src/simulation/core/m5Types';
import { m4ArchiveEventSchema } from '../../src/simulation/core/m4Types';
import { m3ArchiveEventSchema } from '../../src/simulation/core/types';
import { M2_RULES_BASELINE } from '../../src/simulation/core/m2Rules';

const sha = 'a'.repeat(64);
const actorA = 'character_aaa';
const actorB = 'character_bbb';
const actorC = 'character_ccc';
const provinceP4 = 'shinobi-m3:province-p4';

type V5Event = Record<string, unknown>;

function v5Event(overrides: V5Event): V5Event {
  return {
    eventFormatVersion: M5_EVENT_FORMAT_VERSION,
    id: 'evt_000002',
    monthIndex: 0,
    sequence: 2,
    participants: [{ kind: 'character', id: actorA }],
    causalRefs: ['evt_000001'],
    visibility: 'objective',
    budgetClass: 'public_command',
    commandExecutionId: 'cmd_00000001',
    ...overrides,
  };
}

const upgradedEvent = {
  eventFormatVersion: 5,
  id: 'evt_000001',
  monthIndex: 0,
  sequence: 1,
  participants: [],
  causalRefs: [],
  visibility: 'objective',
  budgetClass: 'migration',
  commandExecutionId: null,
  type: 'world_upgraded',
  payload: {
    sourceWorldId: 'world_000000000000',
    sourceEngineVersion: '0.6.0',
    sourceSchemaVersion: 6,
    sourceArchiveFloorSequence: 1,
    sourceLegacyEventsUnavailable: 0,
    sourceHistoryDigest: sha,
    targetEngineVersion: M5_ENGINE_VERSION,
    targetSchemaVersion: M5_SCHEMA_VERSION,
    targetOrigin: 'new',
    targetContentVersion: M5_CONTENT_PACK_VERSION,
    targetContentHash: `sha256:${sha}`,
    migrationId: sha,
  },
} as const;



function eventOfExactBytes(targetBytes: number): V5Event {
  const byteLength = (value: unknown): number => new TextEncoder().encode(canonicalJson(value)).byteLength;
  const participants = Array.from({ length: 32 }, (_, index) => ({
    kind: 'character',
    id: `character_${index.toString().padStart(2, '0')}_${'a'.repeat(30)}`,
  }));
  for (let causalCount = 64; causalCount >= 0; causalCount -= 1) {
    for (let goalCount = 64; goalCount >= 0; goalCount -= 1) {
      const goals = Array.from({ length: goalCount }, (_, index) => `goal_${index.toString(36).padStart(2, '0')}`);
      const candidate = v5Event({
        type: 'character_died',
        budgetClass: 'inherited_pipeline',
        participants,
        causalRefs: Array.from(
          { length: causalCount },
          (_, index) => `evt_${index.toString(36).padStart(6, '0')}${'b'.repeat(20)}`,
        ),
        payload: {
          characterId: participants[0]!.id, deathMonthIndex: 0, cause: 'age',
          cancelledGoalIds: goals, endedActivityIds: [], wasFocused: false,
        },
      });
      const rem = targetBytes - byteLength(candidate);
      const lastGoal = goals[goals.length - 1];
      if (lastGoal !== undefined && rem >= 0 && rem <= 64 - lastGoal.length) {
        goals[goals.length - 1] = lastGoal + 'g'.repeat(rem);
        if (byteLength(candidate) === targetBytes) return candidate;
      }
    }
  }
  throw new Error(`Cannot construct an event of exactly ${targetBytes} bytes`);
}

describe('M5 v5 event contract', () => {
  it('accepts the strict v5 upgrade marker while frozen M4/M3 reject it', () => {
    expect(m5ArchiveEventSchema.parse(upgradedEvent)).toEqual(upgradedEvent);
    expect(m4ArchiveEventSchema.safeParse(upgradedEvent).success).toBe(false);
    expect(m3ArchiveEventSchema.safeParse(upgradedEvent).success).toBe(false);
    expect(m5ArchiveEventSchema.safeParse({ ...upgradedEvent, unlisted: true }).success).toBe(false);
    expect(m5ArchiveEventSchema.safeParse({
      ...upgradedEvent,
      payload: { ...upgradedEvent.payload, sourceSchemaVersion: 5 },
    }).success).toBe(false);
    expect(m5ArchiveEventSchema.safeParse({
      ...upgradedEvent,
      payload: {
        ...upgradedEvent.payload,
        sourceEngineVersion: '0.5.0',
        sourceSchemaVersion: 5,
      },
    }).success).toBe(true);
  });

  it('accepts the extended v5 initialization and birth variants and rejects bridge reuse', () => {
    const initialized = v5Event({
      type: 'character_initialized',
      budgetClass: 'initialization',
      commandExecutionId: null,
      causalRefs: [],
      payload: {
        characterId: actorA,
        templateId: 'shinobi-m5:character-01',
        clanId: 'shinobi-m5:clan-1',
        officeMembershipOfficeIds: [],
        bloodlineId: M5_BLOODLINE_IDS[0],
        professionId: M5_PROFESSION_IDS[0],
      },
    });
    expect(m5ArchiveEventSchema.safeParse(initialized).success).toBe(true);
    expect(m5ArchiveEventSchema.safeParse({
      ...initialized,
      payload: { characterId: actorA, templateId: 'shinobi-m5:character-01', clanId: null, officeMembershipOfficeIds: [] },
    }).success).toBe(false);

    const born = v5Event({
      type: 'character_born',
      participants: [
        { kind: 'character', id: actorB },
        { kind: 'character', id: actorC },
        { kind: 'character', id: actorA },
      ].sort((left, right) => left.id.localeCompare(right.id)),
      causalRefs: [],
      payload: {
        characterId: actorC,
        biologicalParentIds: [actorB],
        socialParentIds: [actorA],
        affiliationParentId: actorA,
        inheritedClanId: 'shinobi-m3:clan-s1-s3',
        inheritedOfficeMembershipOfficeIds: [],
        inheritedBloodlineId: M5_BLOODLINE_IDS[0],
      },
    });
    expect(m5ArchiveEventSchema.safeParse(born).success).toBe(true);
    expect(m5ArchiveEventSchema.safeParse({
      ...born,
      payload: { ...(born.payload as V5Event), affiliationParentId: actorC },
    }).success).toBe(false);
    expect(m5ArchiveEventSchema.safeParse({
      ...born,
      payload: { ...(born.payload as V5Event), unknown: true },
    }).success).toBe(false);
    expect(m5EmittedEventSchema.safeParse({ ...born, eventFormatVersion: 4 }).success).toBe(false);
  });

  it('validates clan_leader_changed transitions and canonical participants', () => {
    const succession = v5Event({
      type: 'clan_leader_changed',
      budgetClass: 'clan_leadership',
      participants: [
        { kind: 'character', id: actorA },
        { kind: 'character', id: actorB },
        { kind: 'clan', id: 'shinobi-m5:clan-1' },
      ],
      causalRefs: [],
      payload: {
        clanId: 'shinobi-m5:clan-1',
        previousLeaderId: actorA,
        leaderId: actorB,
        reason: 'succession',
      },
    });
    expect(m5ArchiveEventSchema.safeParse(succession).success).toBe(true);
    expect(m5ArchiveEventSchema.safeParse({
      ...succession,
      payload: { ...(succession.payload as V5Event), leaderId: null, reason: 'succession' },
    }).success).toBe(false);
    expect(m5ArchiveEventSchema.safeParse({
      ...succession,
      payload: { ...(succession.payload as V5Event), previousLeaderId: null, leaderId: actorB, reason: 'vacancy' },
      participants: [
        { kind: 'character', id: actorB },
        { kind: 'clan', id: 'shinobi-m5:clan-1' },
      ],
    }).success).toBe(true);
    expect(m5ArchiveEventSchema.safeParse({
      ...succession,
      payload: { ...(succession.payload as V5Event), previousLeaderId: actorA, leaderId: null, reason: 'vacancy' },
      participants: [
        { kind: 'character', id: actorA },
        { kind: 'clan', id: 'shinobi-m5:clan-1' },
      ],
    }).success).toBe(true);
    expect(m5ArchiveEventSchema.safeParse({
      ...succession,
      participants: (succession.participants as unknown[]).slice(0, 2),
    }).success).toBe(false);
    expect(m5ArchiveEventSchema.safeParse({ ...succession, budgetClass: 'public_command' }).success).toBe(false);
  });

  it('validates conflict_avoided, sandbox_settings_changed, training_started and free_travel_started', () => {
    const avoided = v5Event({
      type: 'conflict_avoided',
      budgetClass: 'player_action',
      participants: [
        { kind: 'character', id: actorA },
        { kind: 'character', id: actorB },
        { kind: 'province', id: provinceP4 },
      ],
      causalRefs: [],
      payload: { actingCharacterId: actorA, opponentCharacterId: actorB, provinceId: provinceP4 },
    });
    expect(m5ArchiveEventSchema.safeParse(avoided).success).toBe(true);
    expect(m5ArchiveEventSchema.safeParse({
      ...avoided,
      payload: { ...(avoided.payload as V5Event), opponentCharacterId: actorA },
    }).success).toBe(false);
    expect(m5ArchiveEventSchema.safeParse({ ...avoided, budgetClass: 'public_command' }).success).toBe(false);

    const sandbox = v5Event({
      type: 'sandbox_settings_changed',
      budgetClass: 'sandbox',
      participants: [{ kind: 'character', id: actorA }],
      causalRefs: [],
      payload: {
        actingCharacterId: actorA,
        before: { lifespanScaleBp: 10_000 },
        after: { lifespanScaleBp: 2_500 },
      },
    });
    expect(m5ArchiveEventSchema.safeParse(sandbox).success).toBe(true);
    expect(m5ArchiveEventSchema.safeParse({
      ...sandbox,
      payload: {
        actingCharacterId: actorA,
        before: { lifespanScaleBp: 10_000 },
        after: { lifespanScaleBp: 10_000 },
      },
    }).success).toBe(false);
    expect(m5ArchiveEventSchema.safeParse({
      ...sandbox,
      payload: {
        actingCharacterId: actorA,
        before: { lifespanScaleBp: 10_000 },
        after: { lifespanScaleBp: 500 },
      },
    }).success).toBe(false);

    const training = v5Event({
      type: 'training_started',
      budgetClass: 'player_action',
      participants: [{ kind: 'character', id: actorA }],
      causalRefs: [],
      payload: { characterId: actorA, activityId: 'activity_a', goalId: 'goal_a', skillId: 'taijutsu' },
    });
    expect(m5ArchiveEventSchema.safeParse(training).success).toBe(true);
    expect(m5ArchiveEventSchema.safeParse({ ...training, budgetClass: 'public_command' }).success).toBe(false);

    const travel = v5Event({
      type: 'free_travel_started',
      budgetClass: 'player_action',
      participants: [
        { kind: 'character', id: actorA },
        { kind: 'province', id: provinceP4 },
      ],
      causalRefs: [],
      payload: { characterId: actorA, activityId: 'activity_a', goalId: 'goal_a', destinationProvinceId: provinceP4 },
    });
    expect(m5ArchiveEventSchema.safeParse(travel).success).toBe(true);
    expect(m5ArchiveEventSchema.safeParse({
      ...travel,
      participants: [{ kind: 'character', id: actorA }],
    }).success).toBe(false);
  });

  it('re-emits frozen M4 variants at v5 while preserving formats 1-4 history', () => {
    const advanced = v5Event({
      type: 'month_advanced',
      budgetClass: 'inherited_pipeline',
      participants: [],
      causalRefs: [],
      payload: { year: 1, month: 1, pulse: 0 },
    });
    expect(m5ArchiveEventSchema.safeParse(advanced).success).toBe(true);
    expect(m4ArchiveEventSchema.safeParse(advanced).success).toBe(false);
    expect(m5ArchiveEventSchema.safeParse({ ...advanced, budgetClass: 'player_action' }).success).toBe(false);

    const v1 = {
      eventFormatVersion: 1,
      id: 'evt_000003',
      monthIndex: 0,
      sequence: 3,
      participants: [],
      causalRefs: [],
      visibility: 'objective',
      type: 'month_advanced',
      payload: { year: 1, month: 1, pulse: 0 },
    };
    expect(m5ArchiveEventSchema.safeParse(v1).success).toBe(true);
    expect(m5ArchiveEventSchema.safeParse(upgradedEvent).success).toBe(true);

    const v4Combat = {
      eventFormatVersion: 4,
      id: 'evt_000004',
      monthIndex: 0,
      sequence: 4,
      participants: [
        { kind: 'character', id: actorA },
        { kind: 'character', id: actorB },
        { kind: 'province', id: provinceP4 },
      ],
      causalRefs: [],
      visibility: 'objective',
      budgetClass: 'combat',
      commandExecutionId: 'cmd_00000001',
      type: 'combat_encounter_started',
      payload: {
        encounterId: 'encounter_000000000000',
        provinceId: provinceP4,
        arenaId: 'shinobi-m4:arena-p4',
        mode: 'hostile',
        objectiveKind: 'defeat',
        objectiveCharacterId: null,
        allyIds: [actorA],
        opponentIds: [actorB],
        initialDistance: 'middle',
      },
    };
    expect(m5ArchiveEventSchema.safeParse(v4Combat).success).toBe(true);
  });

  it('rejects non-canonical participants, unbounded references and oversized v5 events', () => {
    const event = v5Event({
      type: 'month_advanced',
      budgetClass: 'inherited_pipeline',
      participants: [
        { kind: 'character', id: actorB },
        { kind: 'character', id: actorA },
      ],
      causalRefs: [],
      payload: { year: 1, month: 1, pulse: 0 },
    });
    expect(m5ArchiveEventSchema.safeParse(event).success).toBe(false);
    expect(m5ArchiveEventSchema.safeParse({
      ...event,
      participants: [
        { kind: 'character', id: actorA },
        { kind: 'character', id: actorA },
      ],
    }).success).toBe(false);
    expect(m5ArchiveEventSchema.safeParse({
      ...event,
      participants: [],
      causalRefs: Array.from({ length: 65 }, (_, index) => `evt_${index.toString(36).padStart(6, '0')}`),
    }).success).toBe(false);
    expect(m5ArchiveEventSchema.safeParse({
      ...event,
      participants: Array.from({ length: 33 }, (_, index) => ({
        kind: 'character', id: `character_${index.toString().padStart(2, '0')}`,
      })),
      causalRefs: [],
    }).success).toBe(false);

    const atLimit = eventOfExactBytes(4096);
    expect(new TextEncoder().encode(canonicalJson(atLimit)).byteLength).toBe(4096);
    expect(m5ArchiveEventSchema.safeParse(atLimit).success).toBe(true);
    expect(m5ArchiveEventSchema.safeParse(eventOfExactBytes(4097)).success).toBe(false);
  });
});

describe('M5 sandbox and bloodline helpers', () => {
  it('reproduces the frozen M2 mortality hazard at default lifespan scale 10000', () => {
    const frozenHazard = (ageMonths: number): number => {
      for (const band of M2_RULES_BASELINE.mortalityBands) {
        if (band.maxAgeMonthsExclusive === null || ageMonths < band.maxAgeMonthsExclusive) return band.hazardBP;
      }
      return 0;
    };
    expect(M5_DEFAULT_LIFESPAN_SCALE_BP).toBe(10_000);
    for (let age = 0; age <= 2_000; age += 1) {
      expect(m5MortalityHazardBP(age, M2_RULES_BASELINE.mortalityBands)).toBe(frozenHazard(age));
    }
    expect(m5ScaledMortalityBands(M2_RULES_BASELINE.mortalityBands, 10_000))
      .toEqual(M2_RULES_BASELINE.mortalityBands.map((band) => ({ ...band })));
  });

  it('scales numeric thresholds by floor and leaves the open-ended band unchanged', () => {
    expect(m5ScaleLifespanThreshold(720, 2_500)).toBe(180);
    expect(m5ScaleLifespanThreshold(840, 2_500)).toBe(210);
    expect(m5ScaleLifespanThreshold(960, 2_500)).toBe(240);
    expect(m5ScaleLifespanThreshold(null, 2_500)).toBeNull();
    fc.assert(fc.property(fc.integer({ min: 1_000, max: 10_000 }), fc.integer({ min: 1, max: 100_000 }), (scale, threshold) => {
      expect(m5ScaleLifespanThreshold(threshold, scale)).toBe(Math.floor((threshold * scale) / 10_000));
    }), { seed: 20261215, numRuns: 100 });
    expect(M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP).toBeLessThan(M5_DEFAULT_LIFESPAN_SCALE_BP);
    expect(() => m5ScaleLifespanThreshold(720, 999)).toThrow(RangeError);
    expect(() => m5ScaleLifespanThreshold(720, 10_001)).toThrow(RangeError);
    expect(m5MortalityHazardBP(179, M2_RULES_BASELINE.mortalityBands, 2_500)).toBe(0);
    expect(m5MortalityHazardBP(180, M2_RULES_BASELINE.mortalityBands, 2_500)).toBe(20);
  });

  it('inherits bloodlines deterministically from stable-id parents without expression side effects', () => {
    const bloodlines = new Map<string, string | null>([
      ['character_aaa', null],
      ['character_bbb', M5_BLOODLINE_IDS[1]],
      ['character_ccc', M5_BLOODLINE_IDS[2]],
    ]);
    expect(m5InheritedBloodlineId(['character_ccc', 'character_bbb'], [], bloodlines)).toBe(M5_BLOODLINE_IDS[1]);
    expect(m5InheritedBloodlineId(['character_aaa'], ['character_ccc'], bloodlines)).toBe(M5_BLOODLINE_IDS[2]);
    expect(m5InheritedBloodlineId(['character_aaa'], [], bloodlines)).toBeNull();
    expect(m5ExpressesBloodline(M5_BLOODLINE_IDS[1], M5_BLOODLINE_IDS[1])).toBe(true);
    expect(m5ExpressesBloodline(null, M5_BLOODLINE_IDS[1])).toBe(false);
  });
});

describe('M5 content record schemas', () => {
  const characterTemplate = {
    templateId: 'shinobi-m5:character-01',
    displayNameKey: 'character.m5.01',
    initialLocationIds: ['shinobi-m3:province-p4'],
    birthMonthOffset: -240,
    aptitudeRangeBP: [8_000, 12_000],
    attributeRanges: { strength: [3_000, 8_000] },
    goalTemplateIds: ['shinobi-m1:goal-train-ninjutsu', 'shinobi-m1:goal-train-taijutsu'],
    bloodlineId: M5_BLOODLINE_IDS[0],
    professionId: M5_PROFESSION_IDS[0],
  };

  it('accepts strict production record shapes and rejects unknown fields', () => {
    expect(m5CharacterTemplateRecordSchema.safeParse(characterTemplate).success).toBe(true);
    expect(m5CharacterTemplateRecordSchema.safeParse({ ...characterTemplate, extra: 1 }).success).toBe(false);
    expect(m5CharacterTemplateRecordSchema.safeParse({
      ...characterTemplate,
      birthMonthOffset: 1,
    }).success).toBe(false);
    expect(m5BloodlineRecordSchema.safeParse({
      bloodlineId: M5_BLOODLINE_IDS[0],
      displayNameKey: 'bloodline.m5.1',
      descriptionKey: 'bloodline.m5.1.desc',
      inheritanceRule: 'lowest_stable_parent',
      expressionRule: 'direct_carrier',
    }).success).toBe(true);
    expect(m5BloodlineRecordSchema.safeParse({
      bloodlineId: M5_BLOODLINE_IDS[0],
      displayNameKey: 'bloodline.m5.1',
      descriptionKey: 'bloodline.m5.1.desc',
      inheritanceRule: 'random',
      expressionRule: 'direct_carrier',
    }).success).toBe(false);
    expect(m5ProfessionRecordSchema.safeParse({
      professionId: M5_PROFESSION_IDS[0],
      displayNameKey: 'profession.m5.1',
      descriptionKey: 'profession.m5.1.desc',
    }).success).toBe(true);
    const clanMembers = Array.from({ length: 18 }, (_, index) => `shinobi-m5:character-${String(index + 1).padStart(2, '0')}`);
    expect(m5ClanRecordSchema.safeParse({
      clanId: 'shinobi-m5:clan-1',
      displayNameKey: 'clan.m5.1',
      initialMemberTemplateIds: clanMembers,
      initialLeaderTemplateId: clanMembers[0],
    }).success).toBe(true);
    expect(m5ClanRecordSchema.safeParse({
      clanId: 'shinobi-m5:clan-1',
      displayNameKey: 'clan.m5.1',
      initialMemberTemplateIds: clanMembers.slice(0, 17),
      initialLeaderTemplateId: clanMembers[0],
    }).success).toBe(false);
    expect(m5ClanExtensionRecordSchema.safeParse({
      clanId: 'shinobi-m3:clan-s1-s3',
      memberTemplateIds: clanMembers.slice(0, 15),
    }).success).toBe(true);
    expect(m5ClanExtensionRecordSchema.safeParse({
      clanId: 'shinobi-m3:clan-s1-s3',
      memberTemplateIds: clanMembers.slice(0, 14),
    }).success).toBe(false);
  });

  it('pins 15 techniques to the frozen M4 executable content boundary', () => {
    expect(M5_TECHNIQUE_IDS).toHaveLength(15);
    const technique: M5TechniqueRecord = {
      techniqueId: M5_TECHNIQUE_IDS[0]!,
      displayNameKey: 'technique.m5.01',
      allowedDistances: ['close', 'middle'],
      energyCost: 50,
      skillId: 'taijutsu',
      hitModifierBP: 0,
      damageType: 'blunt',
      injuryArea: 'torso',
      targetRuleId: 'hostile_living',
      counterTechniqueIds: [],
    };
    expect(m5TechniqueRecordSchema.safeParse(technique).success).toBe(true);
    expect(m5ExecutableTechniqueRecordSchema.safeParse(technique).success).toBe(true);
    expect(isExecutableM5Technique(technique)).toBe(true);
    for (const override of [
      { damageType: 'cutting' },
      { targetRuleId: 'ally_incapacitated' },
      { counterTechniqueIds: [M5_TECHNIQUE_IDS[1]!] },
    ] as Partial<M5TechniqueRecord>[]) {
      const record = { ...technique, ...override };
      expect(m5TechniqueRecordSchema.safeParse(record).success).toBe(true);
      expect(m5ExecutableTechniqueRecordSchema.safeParse(record).success).toBe(false);
      expect(isExecutableM5Technique(record)).toBe(false);
    }
    expect(m5TechniqueRecordSchema.safeParse({ ...technique, unknown: true }).success).toBe(false);
  });
});
