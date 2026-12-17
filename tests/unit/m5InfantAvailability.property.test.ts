import fc from 'fast-check';
import { IDBFactory } from 'fake-indexeddb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  m5ArenaIdForProvince,
  m5AvoidAvailability,
  m5ContractAcceptAvailability,
  m5FightAvailability,
  m5TeachAvailability,
  m5TrainingAvailability,
  m5TravelAvailability,
  M5_TEACHER_MIN_XP,
  type M5Availability,
  type M5ContractView,
} from '../../src/app/m5App';
import { localizeM5Text } from '../../src/app/localization';
import { openM5SaveStore } from '../../src/persistence/m5Store';
import { createM5ContentRegistry } from '../../src/simulation/core/m5Content';
import { M5_PROVINCE_IDS } from '../../src/simulation/core/m5Types';
import type {
  M5CharacterInspector,
  M5CharacterRoster,
  M5CharacterRosterEntry,
  M5WorldSummary,
} from '../../src/workers/m5Protocol';
import { M5EngineService } from '../../src/workers/m5EngineService';

const SKILL_ID = 'taijutsu';
const INFANT_MONTHS = 12;

interface Fixture {
  readonly actorId: string;
  readonly otherId: string;
  readonly arenaProvince: string;
  readonly travelDestination: string;
  readonly baseSummary: M5WorldSummary;
  readonly baseInspector: M5CharacterInspector;
  readonly contract: M5ContractView;
}

let service: M5EngineService;
let fixture: Fixture;

beforeAll(async () => {
  const store = openM5SaveStore({
    indexedDB: new IDBFactory(),
    dbName: 'm5-infant-property',
    now: () => 1_000,
  });
  service = new M5EngineService({ store, registry: createM5ContentRegistry() });
  await service.create('m5-infant-property');
  const summaryResult = await service.query({ kind: 'world_summary' });
  if (summaryResult.kind !== 'world_summary') throw new Error('summary unavailable');
  const rosterResult = await service.query({ kind: 'character_roster' });
  if (rosterResult.kind !== 'character_roster') throw new Error('roster unavailable');
  const summary = summaryResult.value;
  const roster = rosterResult.value;
  const actorId = summary.controlledCharacterId;
  if (actorId === null) throw new Error('fresh world has no controlled character');
  const other = roster.characters.find((entry) =>
    entry.characterId !== actorId && entry.status === 'living');
  if (!other) throw new Error('fresh world has no second living character');
  const arenaProvince = M5_PROVINCE_IDS.find((provinceId) => m5ArenaIdForProvince(provinceId) !== null);
  if (!arenaProvince) throw new Error('no arena province exists in the M4 content pack');
  const travelDestination = M5_PROVINCE_IDS.find((provinceId) => provinceId !== arenaProvince);
  if (!travelDestination) throw new Error('no travel destination exists');
  const inspectorResult = await service.query({
    kind: 'character_inspector',
    payload: { characterId: actorId },
  });
  if (inspectorResult.kind !== 'character_inspector' || 'error' in inspectorResult.value) {
    throw new Error('controlled character inspector unavailable');
  }
  fixture = {
    actorId,
    otherId: other.characterId,
    arenaProvince,
    travelDestination,
    baseSummary: summary,
    baseInspector: inspectorResult.value,
    contract: {
      contractId: 'contract_property_fixture',
      status: 'open',
      objective: { kind: 'reach_province', targetProvinceId: travelDestination },
      deadlineMonthIndex: 12,
      rewardResourceId: 'shinobi-m3:resource-currency',
      rewardQuantity: 1,
    },
  };
});

afterAll(() => {
  service.close();
});

function actorEntryFor(ageMonths: number): M5CharacterRosterEntry {
  const base = fixture.baseSummary.controlledCharacter!;
  return {
    ...base,
    ageMonths,
    status: 'living',
    locationId: fixture.arenaProvince,
    skillIds: [SKILL_ID],
    activity: null,
    health: { ...base.health, captivity: null },
  };
}

function otherEntry(): M5CharacterRosterEntry {
  return {
    ...fixture.baseSummary.controlledCharacter!,
    characterId: fixture.otherId,
    controlled: false,
    ageMonths: 240,
    status: 'living',
    locationId: fixture.arenaProvince,
    skillIds: [SKILL_ID],
    activity: null,
    health: { ...fixture.baseSummary.controlledCharacter!.health, captivity: null },
  };
}

function summaryFor(ageMonths: number): M5WorldSummary {
  return {
    ...fixture.baseSummary,
    monthIndex: 1,
    controlledCharacterId: fixture.actorId,
    controlledCharacter: actorEntryFor(ageMonths),
  };
}

function rosterFor(ageMonths: number): M5CharacterRoster {
  return {
    revision: fixture.baseSummary.revision,
    monthIndex: 1,
    controlledCharacterId: fixture.actorId,
    focusCharacterId: fixture.actorId,
    characters: [actorEntryFor(ageMonths), otherEntry()],
  };
}

function controlledInspector(): M5CharacterInspector {
  return {
    ...fixture.baseInspector,
    characterId: fixture.actorId,
    values: {
      ...fixture.baseInspector.values,
      skills: { [SKILL_ID]: { xp: M5_TEACHER_MIN_XP } },
    },
  };
}

function otherInspector(): M5CharacterInspector {
  return {
    ...fixture.baseInspector,
    characterId: fixture.otherId,
    values: {
      ...fixture.baseInspector.values,
      skills: { [SKILL_ID]: { xp: 0 } },
    },
    goals: [{
      goalId: 'goal-infant-property',
      templateGoalId: 'template-infant-property',
      actorId: fixture.otherId,
      kind: 'improve_skill',
      targetId: SKILL_ID,
      status: 'open',
      cycleIndex: 0,
      cycleStartXp: 0,
      progress: 0,
      targetXP: 100,
      createdMonthIndex: 0,
      waitMonths: 0,
    }] as unknown as M5CharacterInspector['goals'],
  };
}

function actionAvailabilities(ageMonths: number): ReadonlyArray<readonly [string, M5Availability]> {
  const summary = summaryFor(ageMonths);
  const roster = rosterFor(ageMonths);
  return [
    ['train', m5TrainingAvailability(summary, SKILL_ID)],
    ['travel', m5TravelAvailability(summary, fixture.travelDestination)],
    ['avoid', m5AvoidAvailability(summary, roster, fixture.otherId)],
    ['fight', m5FightAvailability({
      summary,
      roster,
      allyIds: [fixture.actorId],
      opponentIds: [fixture.otherId],
      mode: 'sparring',
      objectiveKind: 'defeat',
      targetId: '',
    })],
    ['teach', m5TeachAvailability({
      mode: 'teacher',
      summary,
      roster,
      controlledInspector: controlledInspector(),
      otherInspector: otherInspector(),
      otherCharacterId: fixture.otherId,
      skillId: SKILL_ID,
    })],
    ['contract', m5ContractAcceptAvailability(summary, fixture.contract)],
  ];
}

describe('M5 infant action gate (ageMonths < 12)', () => {
  it('property: generated ageMonths 0..120 blocks every action below 12 months and matches the pre-existing adult availability at 12+', () => {
    const reference = actionAvailabilities(240);
    for (const [label, availability] of reference) {
      expect(availability.enabled, `fixture precondition for ${label}: ${availability.reason}`).toBe(true);
    }
    const infantReason = localizeM5Text('m5.reason.infant');
    let infantSamples = 0;
    let adultSamples = 0;

    fc.assert(fc.property(
      fc.integer({ min: 0, max: 120 }),
      (ageMonths) => {
        const availabilities = actionAvailabilities(ageMonths);
        if (ageMonths < INFANT_MONTHS) {
          infantSamples += 1;
          for (const [label, availability] of availabilities) {
            expect(availability.enabled, `${label} at ageMonths=${ageMonths}`).toBe(false);
            expect(availability.reason, `${label} at ageMonths=${ageMonths}`).toBe(infantReason);
            expect(availability.reason).toMatch(/[\u3400-\u9fff]/);
          }
        } else {
          adultSamples += 1;
          expect(availabilities, `ageMonths=${ageMonths}`).toEqual(reference);
        }
      },
    ), { seed: 20261216, numRuns: 300 });

    expect(infantSamples).toBeGreaterThan(0);
    expect(adultSamples).toBeGreaterThan(0);
  });

  it('regression: ageMonths 0 and 11 are infants, ageMonths 12 keeps the pre-existing enabled availability', () => {
    const infantReason = localizeM5Text('m5.reason.infant');
    for (const ageMonths of [0, 10, 11]) {
      for (const [label, availability] of actionAvailabilities(ageMonths)) {
        expect(availability.enabled, `${label} at ${ageMonths}`).toBe(false);
        expect(availability.reason, `${label} at ${ageMonths}`).toBe(infantReason);
      }
    }
    for (const [label, availability] of actionAvailabilities(12)) {
      expect(availability.enabled, `${label} at 12 months`).toBe(true);
    }
  });
});
