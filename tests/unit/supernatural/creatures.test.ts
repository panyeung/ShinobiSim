import { describe, expect, it, vi } from 'vitest';

import { deriveStableId } from '../../../src/simulation/core/ids';
import { M5_PROVINCE_IDS } from '../../../src/simulation/core/m5Types';
import { M7_CREATURE_SPECIES_IDS } from '../../../src/simulation/core/m7Content';
import { M7_REJECTION_CODES } from '../../../src/simulation/core/m7Commands';
import {
  M7_CREATURE_GOAL_MONTHS,
  M7_CREATURE_MAUL_BP,
  M7_CREATURE_MAUL_VITALITY,
  M7_CREATURE_MAX_GOALS,
  M7_CREATURE_MEMORY_CAP,
  M7_CREATURE_OBLIGATIONS_CAP,
  M7_CONFRONT_BASE_BP,
  M7_CONFRONT_MAX_BP,
  M7_CONFRONT_MIN_BP,
  m7GoalId,
  m7MemoryId,
} from '../../../src/simulation/core/m7Types';
import { M7_RNG_STREAMS } from '../../../src/simulation/supernatural/streams';
import {
  M7_CREATURE_MEMORY_KINDS,
  type M7CreatureGoalKind,
  type M7SupernaturalCreatureGoalView,
  type M7SupernaturalCreatureMemoryView,
  type M7SupernaturalCreatureObligationView,
  type M7SupernaturalCreatureView,
  type M7SupernaturalRealmView,
  type M7SupernaturalRuinView,
} from '../../../src/simulation/supernatural/types';
import {
  addCreatureObligation,
  appendCreatureMemory,
  checkConfrontCreaturePrecondition,
  createCreatureGoal,
  creatureConfrontSuccessBP,
  removeCreatureObligationsForPact,
  reportCreatureExtinction,
  resolveCreatureConfrontation,
  resolveCreatureMonthly,
  selectCreatureGoal,
  syncCreatureObligations,
  type M7ConfrontRejectionCodes,
  type M7CreatureCharacterView,
  type M7CreatureEventDraft,
  type M7CreatureHabitatView,
  type M7CreatureRuleConfig,
} from '../../../src/simulation/supernatural/creatures';

const P = {
  p1: M5_PROVINCE_IDS[0]!,
  p2: M5_PROVINCE_IDS[1]!,
  p3: M5_PROVINCE_IDS[2]!,
  p4: M5_PROVINCE_IDS[3]!,
  p5: M5_PROVINCE_IDS[4]!,
} as const;

const SPECIES = {
  ape: 'shinobi-m7:creature-stone-ape',
  fox: 'shinobi-m7:creature-ash-fox',
} as const;

const CONFIG: M7CreatureRuleConfig = {
  maxGoals: M7_CREATURE_MAX_GOALS,
  maxMemory: M7_CREATURE_MEMORY_CAP,
  maxObligations: M7_CREATURE_OBLIGATIONS_CAP,
  maulBP: M7_CREATURE_MAUL_BP,
  maulVitality: M7_CREATURE_MAUL_VITALITY,
  goalMonths: M7_CREATURE_GOAL_MONTHS,
  confrontBaseBP: M7_CONFRONT_BASE_BP,
  confrontMinBP: M7_CONFRONT_MIN_BP,
  confrontMaxBP: M7_CONFRONT_MAX_BP,
};

const REJECTION_CODES: M7ConfrontRejectionCodes = {
  creatureNotFound: 'CREATURE_NOT_FOUND',
  creatureDead: 'CREATURE_DEAD',
  notAtCreatureProvince: 'NOT_AT_CREATURE_PROVINCE',
  characterUnavailable: 'CHARACTER_UNAVAILABLE',
  invalidApproach: 'INVALID_APPROACH',
};

const HABITATS: readonly M7CreatureHabitatView[] = [
  { speciesId: SPECIES.ape, habitatProvinceIds: [P.p4, P.p5] },
  { speciesId: SPECIES.fox, habitatProvinceIds: [P.p1, P.p2] },
];

function creature(overrides: Partial<M7SupernaturalCreatureView> = {}): M7SupernaturalCreatureView {
  return {
    creatureId: 'shinobi-m7:creature-ape',
    speciesId: SPECIES.ape,
    provinceId: P.p4,
    status: 'active',
    goals: [],
    memory: [],
    obligations: [],
    cooldownUntilMonthIndex: null,
    ...overrides,
  };
}

function character(
  characterId: string,
  overrides: Partial<M7CreatureCharacterView> = {},
): M7CreatureCharacterView {
  return { characterId, alive: true, captive: false, provinceId: P.p4, vitality: 500, ...overrides };
}

function ruin(
  ruinId: string,
  provinceId: string,
  overrides: Partial<M7SupernaturalRuinView> = {},
): M7SupernaturalRuinView {
  return {
    ruinId,
    blueprintId: `${ruinId}-blueprint`,
    provinceId,
    status: 'sealed',
    wardBroken: false,
    explorationCount: 0,
    erosionMonths: 0,
    heldArtifactId: null,
    remainingRelicBlueprintId: null,
    ...overrides,
  };
}

function realm(visitorCharacterId: string | null): M7SupernaturalRealmView {
  return {
    realmId: 'shinobi-m7:realm-test',
    blueprintId: 'shinobi-m7:realm-test-blueprint',
    gateRuinId: ruin('shinobi-m7:ruin-gate', P.p4).ruinId,
    realmLocationId: 'shinobi-m7:realm-location-test',
    status: 'open',
    visitorCharacterId,
    enteredMonthIndex: visitorCharacterId === null ? null : 0,
    monthsInside: visitorCharacterId === null ? 0 : 1,
    trapMonths: 0,
    trialPasses: 0,
    fails: 0,
    hiddenRelicBlueprintId: null,
  };
}

function goal(
  creatureId: string,
  startedMonthIndex: number,
  kind: M7CreatureGoalKind,
  overrides: Partial<M7SupernaturalCreatureGoalView> = {},
): M7SupernaturalCreatureGoalView {
  return {
    goalId: m7GoalId(creatureId, startedMonthIndex, kind),
    kind,
    targetRef: null,
    startedMonthIndex,
    expiresMonthIndex: startedMonthIndex + CONFIG.goalMonths,
    ...overrides,
  };
}

function memoryEntry(
  creatureId: string,
  monthIndex: number,
  kind: M7SupernaturalCreatureMemoryView['kind'],
  characterId: string | null = null,
): M7SupernaturalCreatureMemoryView {
  return {
    memoryId: m7MemoryId(creatureId, monthIndex, 0),
    monthIndex,
    kind,
    characterId,
    settlementId: null,
  };
}

function runMonthly(input: {
  monthIndex: number;
  creatures: readonly M7SupernaturalCreatureView[];
  characters?: readonly M7CreatureCharacterView[];
  ruins?: readonly M7SupernaturalRuinView[];
  realms?: readonly M7SupernaturalRealmView[];
  habitats?: readonly M7CreatureHabitatView[];
  activePactIds?: readonly string[];
  hasPactCandidate?: (creature: M7SupernaturalCreatureView) => boolean;
  roll: number;
}) {
  const nextInt = vi.fn((_streamName: string, _maxExclusive: number) => input.roll);
  const result = resolveCreatureMonthly({
    monthIndex: input.monthIndex,
    creatures: input.creatures,
    characters: input.characters ?? [],
    ruins: input.ruins ?? [],
    realms: input.realms ?? [],
    habitats: input.habitats ?? HABITATS,
    activePactIds: input.activePactIds ?? [],
    hasPactCandidate: input.hasPactCandidate ?? (() => false),
    nextInt,
    deriveStableId,
    config: CONFIG,
  });
  return { result, nextInt };
}

function encounterEvents(events: readonly M7CreatureEventDraft[]) {
  return events.filter((event): event is Extract<M7CreatureEventDraft, { type: 'creature_encounter_resolved' }> =>
    event.type === 'creature_encounter_resolved');
}

describe('M7-C5 selectCreatureGoal priority', () => {
  it('prefers guard over hoard, seek_pact and hunt and picks the lowest ruin id in the province', () => {
    const choice = selectCreatureGoal({
      creature: creature(),
      ruins: [
        ruin('shinobi-m7:ruin-b', P.p4, { status: 'open' }),
        ruin('shinobi-m7:ruin-a', P.p4, { status: 'sealed' }),
        ruin('shinobi-m7:ruin-c', P.p1, { status: 'sealed' }),
      ],
      characters: [character('char-a')],
      realms: [],
      hasPactCandidate: () => true,
      cooldownActive: false,
    });
    expect(choice).toEqual({ kind: 'guard', targetRef: { kind: 'ruin', id: 'shinobi-m7:ruin-a' } });
  });

  it('falls back to hoard over collapsed and depleted ruins when no standing ruin exists', () => {
    const choice = selectCreatureGoal({
      creature: creature(),
      ruins: [
        ruin('shinobi-m7:ruin-z', P.p4, { status: 'depleted' }),
        ruin('shinobi-m7:ruin-a', P.p4, { status: 'collapsed' }),
      ],
      characters: [character('char-a')],
      realms: [],
      hasPactCandidate: () => true,
      cooldownActive: false,
    });
    expect(choice).toEqual({ kind: 'hoard', targetRef: { kind: 'ruin', id: 'shinobi-m7:ruin-a' } });
  });

  it('hunts the lowest stable living, non-realm character id in the same province when no ruin or pact candidate is present', () => {
    const choice = selectCreatureGoal({
      creature: creature(),
      ruins: [ruin('shinobi-m7:ruin-x', P.p1, { status: 'sealed' })],
      characters: [
        character('char-b', { alive: false }),
        character('char-a', { alive: false }),
        character('char-0', { provinceId: P.p1 }),
        character('char-z', { provinceId: P.p4 }),
        character('char-realm'),
      ],
      realms: [realm('char-realm')],
      hasPactCandidate: () => false,
      cooldownActive: false,
    });
    expect(choice).toEqual({ kind: 'hunt', targetRef: { kind: 'character', id: 'char-z' } });
  });

  it('prefers seek_pact over hunt when a pact candidate exists even though a hunt target is available', () => {
    const choice = selectCreatureGoal({
      creature: creature(),
      ruins: [ruin('shinobi-m7:ruin-x', P.p1, { status: 'sealed' })],
      characters: [
        character('char-b', { alive: false }),
        character('char-0', { provinceId: P.p1 }),
        character('char-z', { provinceId: P.p4 }),
      ],
      realms: [realm('char-realm')],
      hasPactCandidate: () => true,
      cooldownActive: false,
    });
    expect(choice).toEqual({ kind: 'seek_pact', targetRef: null });
  });

  it('selects seek_pact when only a pact candidate exists and wander when nothing qualifies', () => {
    const huntless = selectCreatureGoal({
      creature: creature(),
      ruins: [],
      characters: [character('char-dead', { alive: false })],
      realms: [],
      hasPactCandidate: () => true,
      cooldownActive: false,
    });
    expect(huntless).toEqual({ kind: 'seek_pact', targetRef: null });
    const wandering = selectCreatureGoal({
      creature: creature(),
      ruins: [],
      characters: [],
      realms: [],
      hasPactCandidate: () => false,
      cooldownActive: false,
    });
    expect(wandering).toEqual({ kind: 'wander', targetRef: null });
  });

  it('skips hunt while cooldown is active and falls through to seek_pact or wander', () => {
    const canPact = selectCreatureGoal({
      creature: creature(),
      ruins: [],
      characters: [character('char-a')],
      realms: [],
      hasPactCandidate: () => true,
      cooldownActive: true,
    });
    expect(canPact).toEqual({ kind: 'seek_pact', targetRef: null });
    const wander = selectCreatureGoal({
      creature: creature(),
      ruins: [],
      characters: [character('char-a')],
      realms: [],
      hasPactCandidate: () => false,
      cooldownActive: true,
    });
    expect(wander).toEqual({ kind: 'wander', targetRef: null });
  });
});

describe('M7-C5 goal creation, memory and obligations maintenance', () => {
  it('derives a goal id from creature, start month and kind and expires after the goal window', () => {
    const created = createCreatureGoal(
      'shinobi-m7:creature-ape',
      7,
      { kind: 'hunt', targetRef: { kind: 'character', id: 'char-a' } },
      deriveStableId,
      CONFIG,
    );
    expect(created.goalId).toBe(m7GoalId('shinobi-m7:creature-ape', 7, 'hunt'));
    expect(created.goalId).toBe(deriveStableId('goal', 'shinobi-m7:creature-ape|7|hunt'));
    expect(created.startedMonthIndex).toBe(7);
    expect(created.expiresMonthIndex).toBe(7 + M7_CREATURE_GOAL_MONTHS);
    expect(created.targetRef).toEqual({ kind: 'character', id: 'char-a' });
  });

  it('derives memory ids from creature, month and per-month index and sorts entries', () => {
    const creatureId = 'shinobi-m7:creature-ape';
    const first = appendCreatureMemory(creatureId, [], {
      monthIndex: 3, kind: 'sighted', characterId: null, settlementId: null,
    }, deriveStableId, CONFIG);
    expect(first.memoryId).toBe(m7MemoryId(creatureId, 3, 0));
    expect(first.memoryId).toBe(deriveStableId('memory', `${creatureId}|3|0`));
    const second = appendCreatureMemory(creatureId, first.memory, {
      monthIndex: 3, kind: 'attacked', characterId: 'char-a', settlementId: null,
    }, deriveStableId, CONFIG);
    expect(second.memoryId).toBe(m7MemoryId(creatureId, 3, 1));
    expect(second.memory).toHaveLength(2);
    expect(second.memory[0]!.monthIndex).toBe(3);
    expect(second.memory[0]!.memoryId < second.memory[1]!.memoryId).toBe(true);
    for (const kind of M7_CREATURE_MEMORY_KINDS) {
      const appended = appendCreatureMemory(creatureId, second.memory, {
        monthIndex: 4, kind, characterId: null, settlementId: null,
      }, deriveStableId, CONFIG);
      expect(appended.memory.some((entry) => entry.kind === kind)).toBe(true);
    }
  });

  it('drops the oldest memory beyond the cap and keeps the newest sorted window', () => {
    const creatureId = 'shinobi-m7:creature-ape';
    let memory: readonly M7SupernaturalCreatureMemoryView[] = [];
    for (let monthIndex = 0; monthIndex < M7_CREATURE_MEMORY_CAP + 2; monthIndex += 1) {
      memory = appendCreatureMemory(creatureId, memory, {
        monthIndex, kind: 'sighted', characterId: null, settlementId: null,
      }, deriveStableId, CONFIG).memory;
    }
    expect(memory).toHaveLength(M7_CREATURE_MEMORY_CAP);
    expect(memory[0]!.monthIndex).toBe(2);
    expect(memory.at(-1)!.monthIndex).toBe(M7_CREATURE_MEMORY_CAP + 1);
  });

  it('keeps memory ids unique when more than the cap of same-month memories are appended', () => {
    const creatureId = 'shinobi-m7:creature-ape';
    let memory: readonly M7SupernaturalCreatureMemoryView[] = [];
    for (let step = 0; step < 12; step += 1) {
      memory = appendCreatureMemory(creatureId, memory, {
        monthIndex: 5, kind: 'sighted', characterId: null, settlementId: null,
      }, deriveStableId, CONFIG).memory;
    }
    expect(memory).toHaveLength(M7_CREATURE_MEMORY_CAP);
    const ids = memory.map((entry) => entry.memoryId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('adds, syncs, caps and removes obligations against active pacts only', () => {
    const active = ['pact-1', 'pact-2', 'pact-3', 'pact-4', 'pact-5'];
    let obligations: readonly M7SupernaturalCreatureObligationView[] = [];
    for (const pactId of active) {
      obligations = addCreatureObligation(obligations, {
        pactId, kind: 'tithe_watch', dueMonthIndex: null,
      }, active, CONFIG);
    }
    expect(obligations).toHaveLength(M7_CREATURE_OBLIGATIONS_CAP);
    expect(obligations.map((entry) => entry.pactId)).toEqual(['pact-1', 'pact-2', 'pact-3', 'pact-4']);
    const ignored = addCreatureObligation(obligations, {
      pactId: 'pact-dead', kind: 'pact_service', dueMonthIndex: 9,
    }, active, CONFIG);
    expect(ignored).toEqual(obligations);
    const synced = syncCreatureObligations([
      ...obligations,
      { pactId: 'pact-dead', kind: 'pact_service', dueMonthIndex: 9 },
      { pactId: 'pact-1', kind: 'tithe_watch', dueMonthIndex: 1 },
    ], ['pact-1', 'pact-3'], CONFIG);
    expect(synced).toEqual([
      { pactId: 'pact-1', kind: 'tithe_watch', dueMonthIndex: null },
      { pactId: 'pact-3', kind: 'tithe_watch', dueMonthIndex: null },
    ]);
    expect(removeCreatureObligationsForPact(synced, 'pact-1')).toEqual([
      { pactId: 'pact-3', kind: 'tithe_watch', dueMonthIndex: null },
    ]);
  });
});

describe('M7-C5 resolveCreatureMonthly', () => {
  it('moves a wandering creature between its two habitats with one m7_creature draw and no event', () => {
    const input = creature({
      goals: [goal('shinobi-m7:creature-ape', 0, 'wander', { expiresMonthIndex: null })],
    });
    const { result, nextInt } = runMonthly({ monthIndex: 1, creatures: [input], roll: 1 });
    expect(nextInt).toHaveBeenCalledTimes(1);
    expect(nextInt).toHaveBeenCalledWith(M7_RNG_STREAMS.creature, 2);
    expect(result.events).toEqual([]);
    expect(result.creaturePatches[0]!.provinceId).toBe(P.p5);
    expect(result.creaturePatches[0]!.goals).toEqual(input.goals);
  });

  it('keeps a guarding creature in place without drawing or emitting events', () => {
    const guardGoal = goal('shinobi-m7:creature-ape', 0, 'guard', {
      targetRef: { kind: 'ruin', id: 'shinobi-m7:ruin-a' },
      expiresMonthIndex: null,
    });
    const input = creature({ goals: [guardGoal] });
    const { result, nextInt } = runMonthly({
      monthIndex: 1,
      creatures: [input],
      ruins: [ruin('shinobi-m7:ruin-a', P.p4)],
      roll: 0,
    });
    expect(nextInt).not.toHaveBeenCalled();
    expect(result.events).toEqual([]);
    expect(result.creaturePatches[0]!.provinceId).toBe(P.p4);
    expect(result.creaturePatches[0]!.goals).toEqual([guardGoal]);
  });

  it('selects hunt and resolves a mauling encounter when the m7_creature roll is below the maul threshold', () => {
    const target = character('char-a', { vitality: 500 });
    const { result, nextInt } = runMonthly({
      monthIndex: 4,
      creatures: [creature()],
      characters: [target],
      roll: M7_CREATURE_MAUL_BP - 1,
    });
    expect(nextInt).toHaveBeenCalledTimes(1);
    expect(nextInt).toHaveBeenCalledWith(M7_RNG_STREAMS.creature, 10_000);
    const patch = result.creaturePatches[0]!;
    expect(patch.status).toBe('active');
    expect(patch.cooldownUntilMonthIndex).toBe(4 + M7_CREATURE_GOAL_MONTHS);
    expect(patch.goals).toEqual([goal('shinobi-m7:creature-ape', 4, 'wander')]);
    expect(patch.memory.map((entry) => [entry.kind, entry.characterId])).toEqual([['attacked', 'char-a']]);
    expect(result.vitalityPatches).toEqual([{ characterId: 'char-a', previousVitality: 500, vitality: 200 }]);
    expect(result.events).toEqual([
      {
        type: 'creature_encounter_resolved',
        payload: {
          creatureId: 'shinobi-m7:creature-ape',
          characterId: 'char-a',
          source: 'hunt',
          approach: 'hunt',
          outcome: 'mauled',
          vitalityAfter: 200,
        },
      },
    ]);
  });

  it('resolves a sighting at the maul threshold boundary and clamps vitality loss at 1', () => {
    const sighted = runMonthly({
      monthIndex: 4,
      creatures: [creature()],
      characters: [character('char-a', { vitality: 500 })],
      roll: M7_CREATURE_MAUL_BP,
    });
    expect(sighted.result.vitalityPatches).toEqual([]);
    expect(sighted.result.events).toEqual([
      {
        type: 'creature_encounter_resolved',
        payload: {
          creatureId: 'shinobi-m7:creature-ape',
          characterId: 'char-a',
          source: 'hunt',
          approach: 'hunt',
          outcome: 'sighted',
          vitalityAfter: 500,
        },
      },
    ]);
    expect(sighted.result.creaturePatches[0]!.memory.map((entry) => entry.kind)).toEqual(['sighted']);
    const mauled = runMonthly({
      monthIndex: 4,
      creatures: [creature()],
      characters: [character('char-a', { vitality: 100 })],
      roll: 0,
    });
    expect(mauled.result.vitalityPatches).toEqual([{ characterId: 'char-a', previousVitality: 100, vitality: 1 }]);
    expect(encounterEvents(mauled.result.events)[0]!.payload.vitalityAfter).toBe(1);
  });

  it('resolves a lingering hunt goal for a valid target and emits goal change before the encounter', () => {
    const input = creature({
      goals: [goal('shinobi-m7:creature-ape', 4, 'hunt', {
        targetRef: { kind: 'character', id: 'char-a' },
        expiresMonthIndex: 7,
      })],
    });
    const { result } = runMonthly({
      monthIndex: 5,
      creatures: [input],
      characters: [character('char-a')],
      roll: 0,
    });
    expect(result.events).toEqual([
      { type: 'creature_goal_changed', payload: { creatureId: 'shinobi-m7:creature-ape', fromKind: 'hunt', toKind: 'wander', reason: 'encounter' } },
      {
        type: 'creature_encounter_resolved',
        payload: { creatureId: 'shinobi-m7:creature-ape', characterId: 'char-a', source: 'hunt', approach: 'hunt', outcome: 'mauled', vitalityAfter: 200 },
      },
    ]);
    expect(result.creaturePatches[0]!.cooldownUntilMonthIndex).toBe(5 + M7_CREATURE_GOAL_MONTHS);
  });

  it('never resolves a hunt against a dead, absent, foreign-province or realm-bound target', () => {
    const base = creature({
      goals: [goal('shinobi-m7:creature-ape', 4, 'hunt', {
        targetRef: { kind: 'character', id: 'char-a' },
        expiresMonthIndex: 7,
      })],
    });
    for (const [characters, realms] of [
      [[character('char-a', { alive: false })], []],
      [[], []],
      [[character('char-a', { provinceId: P.p1 })], []],
      [[character('char-a')], [realm('char-a')]],
    ] as const) {
      const { result } = runMonthly({
        monthIndex: 5,
        creatures: [base],
        characters,
        realms,
        roll: 0,
      });
      expect(encounterEvents(result.events)).toEqual([]);
      expect(result.creaturePatches[0]!.memory).toEqual([]);
      expect(result.creaturePatches[0]!.cooldownUntilMonthIndex).toBeNull();
    }
  });

  it('clears an invalid hunt target and reselects with reason decided', () => {
    const input = creature({
      goals: [goal('shinobi-m7:creature-ape', 4, 'hunt', {
        targetRef: { kind: 'character', id: 'char-a' },
        expiresMonthIndex: 7,
      })],
    });
    const { result } = runMonthly({
      monthIndex: 5,
      creatures: [input],
      characters: [character('char-a', { alive: false })],
      roll: 0,
    });
    expect(result.events).toEqual([
      { type: 'creature_goal_changed', payload: { creatureId: 'shinobi-m7:creature-ape', fromKind: 'hunt', toKind: 'wander', reason: 'decided' } },
    ]);
    expect(result.creaturePatches[0]!.goals).toEqual([goal('shinobi-m7:creature-ape', 5, 'wander')]);
  });

  it('keeps an unexpired seek_pact target even after candidates vanish and a ruin or hunt target appears', () => {
    const held = goal('shinobi-m7:creature-ape', 4, 'seek_pact', { expiresMonthIndex: 7 });
    const { result, nextInt } = runMonthly({
      monthIndex: 5,
      creatures: [creature({ goals: [held] })],
      characters: [character('char-a')],
      ruins: [ruin('shinobi-m7:ruin-a', P.p4, { status: 'open' })],
      hasPactCandidate: () => false,
      roll: 0,
    });
    expect(result.events).toEqual([]);
    expect(result.creaturePatches[0]!.goals).toEqual([held]);
    expect(result.creaturePatches[0]!.provinceId).toBe(P.p4);
    expect(nextInt).not.toHaveBeenCalled();
  });

  it('expires a goal and emits reason expired when the reselected kind changes', () => {
    const input = creature({
      goals: [goal('shinobi-m7:creature-ape', 0, 'guard', {
        targetRef: { kind: 'ruin', id: 'shinobi-m7:ruin-a' },
        expiresMonthIndex: 1,
      })],
    });
    const { result } = runMonthly({ monthIndex: 2, creatures: [input], roll: 1 });
    expect(result.events).toEqual([
      { type: 'creature_goal_changed', payload: { creatureId: 'shinobi-m7:creature-ape', fromKind: 'guard', toKind: 'wander', reason: 'expired' } },
    ]);
    const patch = result.creaturePatches[0]!;
    expect(patch.goals).toEqual([goal('shinobi-m7:creature-ape', 2, 'wander')]);
    expect(patch.provinceId).toBe(P.p5);
  });

  it('refreshes an expired goal silently when the same kind is reselected', () => {
    const input = creature({
      goals: [goal('shinobi-m7:creature-ape', 0, 'guard', {
        targetRef: { kind: 'ruin', id: 'shinobi-m7:ruin-a' },
        expiresMonthIndex: 1,
      })],
    });
    const { result } = runMonthly({
      monthIndex: 2,
      creatures: [input],
      ruins: [ruin('shinobi-m7:ruin-a', P.p4)],
      roll: 0,
    });
    expect(result.events).toEqual([]);
    expect(result.creaturePatches[0]!.goals).toEqual([goal('shinobi-m7:creature-ape', 2, 'guard', {
      targetRef: { kind: 'ruin', id: 'shinobi-m7:ruin-a' },
    })]);
  });

  it('blocks hunt selection during cooldown with reason cooldown and clears cooldown once past it', () => {
    const input = creature({
      cooldownUntilMonthIndex: 6,
      goals: [goal('shinobi-m7:creature-ape', 0, 'guard', {
        targetRef: { kind: 'ruin', id: 'shinobi-m7:ruin-a' },
        expiresMonthIndex: 1,
      })],
    });
    const blocked = runMonthly({
      monthIndex: 2,
      creatures: [input],
      characters: [character('char-a')],
      roll: 0,
    });
    expect(blocked.result.events).toEqual([
      { type: 'creature_goal_changed', payload: { creatureId: 'shinobi-m7:creature-ape', fromKind: 'guard', toKind: 'wander', reason: 'cooldown' } },
    ]);
    expect(blocked.result.creaturePatches[0]!.cooldownUntilMonthIndex).toBe(6);
    expect(encounterEvents(blocked.result.events)).toEqual([]);
    const cleared = runMonthly({
      monthIndex: 7,
      creatures: [creature({ cooldownUntilMonthIndex: 6, goals: [goal('shinobi-m7:creature-ape', 6, 'wander', { expiresMonthIndex: null })] })],
      roll: 0,
    });
    expect(cleared.result.creaturePatches[0]!.cooldownUntilMonthIndex).toBeNull();
  });

  it('skips dead creatures, repairs obligations against active pacts and processes in stable creature id order', () => {
    const dead = creature({
      creatureId: 'shinobi-m7:creature-z',
      speciesId: SPECIES.fox,
      status: 'dead',
      memory: [memoryEntry('shinobi-m7:creature-z', 1, 'sighted')],
    });
    const live = creature({
      creatureId: 'shinobi-m7:creature-ape',
      obligations: [
        { pactId: 'pact-live', kind: 'tithe_watch', dueMonthIndex: null },
        { pactId: 'pact-dead', kind: 'pact_service', dueMonthIndex: 4 },
      ],
    });
    const { result, nextInt } = runMonthly({
      monthIndex: 2,
      creatures: [dead, live],
      activePactIds: ['pact-live'],
      roll: 1,
    });
    expect(result.creaturePatches.map((patch) => patch.creatureId)).toEqual([
      'shinobi-m7:creature-ape',
      'shinobi-m7:creature-z',
    ]);
    expect(result.creaturePatches[1]).toEqual({
      creatureId: 'shinobi-m7:creature-z',
      status: 'dead',
      provinceId: P.p4,
      goals: [],
      memory: [memoryEntry('shinobi-m7:creature-z', 1, 'sighted')],
      obligations: [],
      cooldownUntilMonthIndex: null,
    });
    expect(result.creaturePatches[0]!.obligations).toEqual([
      { pactId: 'pact-live', kind: 'tithe_watch', dueMonthIndex: null },
    ]);
    expect(nextInt).toHaveBeenCalledTimes(1);
    expect(result.events.filter((event) => event.payload.creatureId === 'shinobi-m7:creature-z')).toEqual([]);
  });

  it('applies sequential mauling vitality when two creatures hunt the same character in stable creature order', () => {
    const first = creature({ creatureId: 'shinobi-m7:creature-a', speciesId: SPECIES.ape, provinceId: P.p4 });
    const second = creature({ creatureId: 'shinobi-m7:creature-b', speciesId: SPECIES.ape, provinceId: P.p4 });
    const { result } = runMonthly({
      monthIndex: 2,
      creatures: [second, first],
      characters: [character('char-a', { vitality: 700 })],
      habitats: [{ speciesId: SPECIES.ape, habitatProvinceIds: [P.p4, P.p5] }],
      roll: 0,
    });
    expect(result.creaturePatches.map((patch) => patch.creatureId)).toEqual([
      'shinobi-m7:creature-a',
      'shinobi-m7:creature-b',
    ]);
    expect(encounterEvents(result.events).map((event) => event.payload.vitalityAfter)).toEqual([400, 100]);
    expect(result.vitalityPatches).toEqual([{ characterId: 'char-a', previousVitality: 700, vitality: 100 }]);
  });

  it('never emits creature_died from the monthly creature stage', () => {
    for (let roll = 0; roll < 10_000; roll += 1_999) {
      const { result } = runMonthly({
        monthIndex: 3,
        creatures: [creature({ goals: [goal('shinobi-m7:creature-ape', 2, 'hunt', { targetRef: { kind: 'character', id: 'char-a' } })] })],
        characters: [character('char-a')],
        roll,
      });
      expect(result.events.some((event) => event.type === 'creature_died')).toBe(false);
    }
  });
});

describe('M7-C5 resolveCreatureConfrontation', () => {
  it('computes the clamped success BP formula with floor division', () => {
    expect(creatureConfrontSuccessBP(6_500, 6_500, CONFIG)).toBe(5_000);
    expect(creatureConfrontSuccessBP(8_000, 6_500, CONFIG)).toBe(5_750);
    expect(creatureConfrontSuccessBP(6_001, 6_500, CONFIG)).toBe(4_750);
    expect(creatureConfrontSuccessBP(0, 6_500, CONFIG)).toBe(1_750);
    expect(creatureConfrontSuccessBP(0, 100_000, CONFIG)).toBe(M7_CONFRONT_MIN_BP);
    expect(creatureConfrontSuccessBP(100_000, 0, CONFIG)).toBe(M7_CONFRONT_MAX_BP);
  });

  it('treats rollBP below successBP as success and the exact boundary as failure', () => {
    const base = {
      creature: creature(),
      actorId: 'char-a',
      actorVitality: 500,
      monthIndex: 6,
      actorBandBP: 6_500,
      mightBP: 6_500,
      deriveStableId,
      config: CONFIG,
    } as const;
    const success = resolveCreatureConfrontation({ ...base, approach: 'drive_off', rollBP: 4_999 });
    expect(success.success).toBe(true);
    expect(success.successBP).toBe(5_000);
    const failure = resolveCreatureConfrontation({ ...base, approach: 'drive_off', rollBP: 5_000 });
    expect(failure.success).toBe(false);
    expect(failure.outcome).toBe('mauled');
  });

  it('resolves a successful drive_off with one event, driven_off memory, wander goal and cooldown', () => {
    const result = resolveCreatureConfrontation({
      creature: creature({ memory: [memoryEntry('shinobi-m7:creature-ape', 5, 'sighted')] }),
      actorId: 'char-a',
      actorVitality: 500,
      approach: 'drive_off',
      monthIndex: 6,
      actorBandBP: 6_500,
      mightBP: 6_500,
      rollBP: 0,
      deriveStableId,
      config: CONFIG,
    });
    expect(result.success).toBe(true);
    expect(result.outcome).toBe('driven_off');
    expect(result.creatureDied).toBe(false);
    expect(result.actorVitality).toBe(500);
    expect(result.event).toEqual({
      type: 'creature_encounter_resolved',
      payload: {
        creatureId: 'shinobi-m7:creature-ape',
        characterId: 'char-a',
        source: 'confront',
        approach: 'drive_off',
        outcome: 'driven_off',
        vitalityAfter: 500,
      },
    });
    expect(result.creature).toEqual({
      creatureId: 'shinobi-m7:creature-ape',
      status: 'active',
      provinceId: P.p4,
      goals: [goal('shinobi-m7:creature-ape', 6, 'wander')],
      memory: [
        memoryEntry('shinobi-m7:creature-ape', 5, 'sighted'),
        {
          memoryId: m7MemoryId('shinobi-m7:creature-ape', 6, 0),
          monthIndex: 6,
          kind: 'driven_off',
          characterId: 'char-a',
          settlementId: null,
        },
      ],
      obligations: [],
      cooldownUntilMonthIndex: 6 + M7_CREATURE_GOAL_MONTHS,
    });
  });

  it('resolves a successful slay as creature death while keeping memory', () => {
    const memory = [memoryEntry('shinobi-m7:creature-ape', 5, 'sighted')];
    const result = resolveCreatureConfrontation({
      creature: creature({
        memory,
        goals: [goal('shinobi-m7:creature-ape', 5, 'wander')],
        obligations: [{ pactId: 'pact-1', kind: 'tithe_watch', dueMonthIndex: null }],
        cooldownUntilMonthIndex: 8,
      }),
      actorId: 'char-a',
      actorVitality: 500,
      approach: 'slay',
      monthIndex: 6,
      actorBandBP: 8_000,
      mightBP: 6_500,
      rollBP: 0,
      deriveStableId,
      config: CONFIG,
    });
    expect(result.success).toBe(true);
    expect(result.outcome).toBe('slay');
    expect(result.creatureDied).toBe(true);
    expect(result.actorVitality).toBe(500);
    expect(result.event).toEqual({
      type: 'creature_died',
      payload: { creatureId: 'shinobi-m7:creature-ape', killerCharacterId: 'char-a', approach: 'slay' },
    });
    expect(result.creature).toEqual({
      creatureId: 'shinobi-m7:creature-ape',
      status: 'dead',
      provinceId: P.p4,
      goals: [],
      memory,
      obligations: [],
      cooldownUntilMonthIndex: null,
    });
  });

  it('resolves any failure as a mauling, vitality loss, attacked memory and actor hunt goal for three months', () => {
    for (const approach of ['drive_off', 'slay'] as const) {
      const result = resolveCreatureConfrontation({
        creature: creature({ memory: [memoryEntry('shinobi-m7:creature-ape', 5, 'sighted')] }),
        actorId: 'char-a',
        actorVitality: 100,
        approach,
        monthIndex: 6,
        actorBandBP: 6_500,
        mightBP: 6_500,
        rollBP: 5_000,
        deriveStableId,
        config: CONFIG,
      });
      expect(result.success).toBe(false);
      expect(result.outcome).toBe('mauled');
      expect(result.creatureDied).toBe(false);
      expect(result.actorVitality).toBe(1);
      expect(result.event).toEqual({
        type: 'creature_encounter_resolved',
        payload: {
          creatureId: 'shinobi-m7:creature-ape',
          characterId: 'char-a',
          source: 'confront',
          approach,
          outcome: 'mauled',
          vitalityAfter: 1,
        },
      });
      expect(result.creature.status).toBe('active');
      expect(result.creature.cooldownUntilMonthIndex).toBeNull();
      expect(result.creature.goals).toEqual([goal('shinobi-m7:creature-ape', 6, 'hunt', {
        targetRef: { kind: 'character', id: 'char-a' },
      })]);
      expect(result.creature.memory.at(-1)).toEqual({
        memoryId: m7MemoryId('shinobi-m7:creature-ape', 6, 0),
        monthIndex: 6,
        kind: 'attacked',
        characterId: 'char-a',
        settlementId: null,
      });
    }
  });

  it('checks confront preconditions and returns the injected rejection codes', () => {
    const base = {
      creature: creature(),
      actor: character('char-a'),
      approach: 'drive_off',
      realms: [] as readonly M7SupernaturalRealmView[],
    };
    expect(checkConfrontCreaturePrecondition(base, REJECTION_CODES)).toBeNull();
    expect(checkConfrontCreaturePrecondition({ ...base, approach: 'charge' }, REJECTION_CODES))
      .toBe('INVALID_APPROACH');
    expect(checkConfrontCreaturePrecondition({ ...base, creature: null }, REJECTION_CODES))
      .toBe('CREATURE_NOT_FOUND');
    expect(checkConfrontCreaturePrecondition({ ...base, creature: creature({ status: 'dead' }) }, REJECTION_CODES))
      .toBe('CREATURE_DEAD');
    for (const actor of [
      null,
      character('char-a', { alive: false }),
      character('char-a', { captive: true }),
    ]) {
      expect(checkConfrontCreaturePrecondition({ ...base, actor }, REJECTION_CODES))
        .toBe('CHARACTER_UNAVAILABLE');
    }
    expect(checkConfrontCreaturePrecondition({
      ...base,
      actor: character('char-a'),
      realms: [realm('char-a')],
    }, REJECTION_CODES)).toBe('CHARACTER_UNAVAILABLE');
    expect(checkConfrontCreaturePrecondition({
      ...base,
      actor: character('char-a', { provinceId: P.p1 }),
    }, REJECTION_CODES)).toBe('NOT_AT_CREATURE_PROVINCE');
    for (const code of Object.values(REJECTION_CODES)) {
      expect(M7_REJECTION_CODES).toContain(code);
    }
  });
});

describe('M7-C5 reportCreatureExtinction', () => {
  it('reports species without an active creature as extinct and keeps the report sorted', () => {
    const report = reportCreatureExtinction([
      creature({ creatureId: 'shinobi-m7:creature-fox', speciesId: SPECIES.fox, status: 'dead' }),
      creature({ creatureId: 'shinobi-m7:creature-ape', speciesId: SPECIES.ape }),
    ], [SPECIES.fox, SPECIES.ape, 'shinobi-m7:creature-storm-raven']);
    expect(report.species).toEqual([
      { speciesId: SPECIES.fox, livingCount: 0, extinct: true },
      { speciesId: SPECIES.ape, livingCount: 1, extinct: false },
      { speciesId: 'shinobi-m7:creature-storm-raven', livingCount: 0, extinct: true },
    ]);
    expect(report.extinctSpeciesIds).toEqual([SPECIES.fox, 'shinobi-m7:creature-storm-raven']);
    expect(report.anyExtinct).toBe(true);
    const living = reportCreatureExtinction([creature()], [SPECIES.ape]);
    expect(living).toEqual({
      species: [{ speciesId: SPECIES.ape, livingCount: 1, extinct: false }],
      extinctSpeciesIds: [],
      anyExtinct: false,
    });
  });

  it('treats a fully dead roster as extinction across all four species', () => {
    const speciesIds = [...M7_CREATURE_SPECIES_IDS];
    const report = reportCreatureExtinction(
      speciesIds.map((speciesId) => creature({
        creatureId: `id-${speciesId}`,
        speciesId,
        status: 'dead',
      })),
      speciesIds,
    );
    expect(report.extinctSpeciesIds).toEqual([...speciesIds].sort());
    expect(report.anyExtinct).toBe(true);
  });
});
