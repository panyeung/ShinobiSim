import { describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';

import { deriveStableId } from '../../../src/simulation/core/ids';
import { M7_CREATURE_SPECIES_IDS, m7Content } from '../../../src/simulation/core/m7Content';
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
  m7CreatureId,
  m7GoalId,
  m7MemoryId,
} from '../../../src/simulation/core/m7Types';
import {
  M7_CREATURE_GOAL_KINDS,
  M7_CREATURE_MEMORY_KINDS,
  M7_CREATURE_OBLIGATION_KINDS,
  M7_RUIN_STATUSES,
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
  reportCreatureExtinction,
  resolveCreatureConfrontation,
  resolveCreatureMonthly,
  selectCreatureGoal,
  syncCreatureObligations,
  type M7CreatureCharacterView,
  type M7CreatureEventDraft,
  type M7CreatureHabitatView,
  type M7CreatureRuleConfig,
} from '../../../src/simulation/supernatural/creatures';
import { M7_RNG_STREAMS } from '../../../src/simulation/supernatural/streams';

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

const CONTENT = m7Content();
const SPECIES_RECORDS = CONTENT.creatureSpecies;
const HABITATS: readonly M7CreatureHabitatView[] = SPECIES_RECORDS.map((record) => ({
  speciesId: record.speciesId,
  habitatProvinceIds: record.habitatProvinceIds,
}));
const ALL_PROVINCES = [...new Set(SPECIES_RECORDS.flatMap((record) => [...record.habitatProvinceIds]))];
const CHAR_IDS = ['char-a', 'char-b', 'char-c', 'char-d'] as const;
const PACT_IDS = ['pact-1', 'pact-2', 'pact-3', 'pact-4', 'pact-5'] as const;
const RUIN_IDS = ['shinobi-m7:ruin-a', 'shinobi-m7:ruin-b', 'shinobi-m7:ruin-c'] as const;

const monthArb = fc.integer({ min: 0, max: 90 });
const speciesRecordArb = fc.constantFrom(...SPECIES_RECORDS);
const provinceArb = fc.constantFrom(...ALL_PROVINCES);
const charIdArb = fc.constantFrom(...CHAR_IDS);

const characterArb: fc.Arbitrary<M7CreatureCharacterView> = fc.record({
  characterId: charIdArb,
  alive: fc.boolean(),
  captive: fc.boolean(),
  provinceId: provinceArb,
  vitality: fc.integer({ min: 0, max: 1_000 }),
});

const charactersArb = fc.uniqueArray(characterArb, {
  selector: (character) => character.characterId,
  maxLength: 4,
});

const ruinArb: fc.Arbitrary<M7SupernaturalRuinView> = fc.record({
  ruinId: fc.constantFrom(...RUIN_IDS),
  blueprintId: fc.constant('shinobi-m7:ruin-blueprint'),
  provinceId: provinceArb,
  status: fc.constantFrom(...M7_RUIN_STATUSES),
  wardBroken: fc.boolean(),
  explorationCount: fc.integer({ min: 0, max: 6 }),
  erosionMonths: fc.integer({ min: 0, max: 120 }),
  heldArtifactId: fc.constant(null),
  remainingRelicBlueprintId: fc.constant(null),
});

const ruinsArb = fc.uniqueArray(ruinArb, { selector: (ruin) => ruin.ruinId, maxLength: 3 });

const realmArb: fc.Arbitrary<M7SupernaturalRealmView> = fc.record({
  realmId: fc.constant('shinobi-m7:realm-test'),
  blueprintId: fc.constant('shinobi-m7:realm-test-blueprint'),
  gateRuinId: fc.constant('shinobi-m7:ruin-a'),
  realmLocationId: fc.constant('shinobi-m7:realm-location-test'),
  status: fc.constant('open' as const),
  visitorCharacterId: fc.option(charIdArb, { nil: null }),
  enteredMonthIndex: fc.constant(0),
  monthsInside: fc.constant(1),
  trapMonths: fc.constant(0),
  trialPasses: fc.constant(0),
  fails: fc.constant(0),
  hiddenRelicBlueprintId: fc.constant(null),
});

function goalArb(creatureId: string, monthIndex: number): fc.Arbitrary<M7SupernaturalCreatureGoalView> {
  return fc.record({
    kind: fc.constantFrom(...M7_CREATURE_GOAL_KINDS),
    startedMonthIndex: fc.integer({ min: 0, max: Math.max(0, monthIndex) }),
    expiresChoice: fc.constantFrom<'none' | 'past' | 'current' | 'future'>('none', 'past', 'current', 'future'),
    targetChar: fc.option(charIdArb, { nil: null }),
    targetRuin: fc.constantFrom(...RUIN_IDS),
  }).map(({ kind, startedMonthIndex, expiresChoice, targetChar, targetRuin }) => {
    const targetRef = kind === 'hunt'
      ? { kind: 'character' as const, id: targetChar ?? 'char-a' }
      : kind === 'guard' || kind === 'hoard'
        ? { kind: 'ruin' as const, id: targetRuin }
        : null;
    const expiresMonthIndex = expiresChoice === 'none'
      ? null
      : expiresChoice === 'past'
        ? Math.max(0, monthIndex - 1)
        : expiresChoice === 'current'
          ? monthIndex
          : monthIndex + 2;
    return {
      goalId: m7GoalId(creatureId, startedMonthIndex, kind),
      kind,
      targetRef,
      startedMonthIndex,
      expiresMonthIndex,
    };
  });
}

function memoryArb(creatureId: string, monthIndex: number): fc.Arbitrary<M7SupernaturalCreatureMemoryView[]> {
  return fc.uniqueArray(fc.record({
    monthIndex: fc.integer({ min: 0, max: Math.max(0, monthIndex) }),
    kind: fc.constantFrom(...M7_CREATURE_MEMORY_KINDS),
    characterId: fc.option(charIdArb, { nil: null }),
    second: fc.boolean(),
  }), {
    selector: (entry) => `${entry.monthIndex}`,
    maxLength: 10,
  }).map((months) => months.flatMap((entry) => {
    const first: M7SupernaturalCreatureMemoryView = {
      memoryId: m7MemoryId(creatureId, entry.monthIndex, 0),
      monthIndex: entry.monthIndex,
      kind: entry.kind,
      characterId: entry.characterId,
      settlementId: null,
    };
    if (!entry.second) return [first];
    const nextIndex = (M7_CREATURE_MEMORY_KINDS.indexOf(entry.kind) + 1) % M7_CREATURE_MEMORY_KINDS.length;
    return [first, {
      memoryId: m7MemoryId(creatureId, entry.monthIndex, 1),
      monthIndex: entry.monthIndex,
      kind: M7_CREATURE_MEMORY_KINDS[nextIndex]!,
      characterId: null,
      settlementId: null,
    }];
  }));
}

const obligationsArb: fc.Arbitrary<M7SupernaturalCreatureObligationView[]> = fc.uniqueArray(fc.record({
  pactId: fc.constantFrom(...PACT_IDS, 'pact-dead'),
  kind: fc.constantFrom(...M7_CREATURE_OBLIGATION_KINDS),
}), {
  selector: (entry) => `${entry.pactId}|${entry.kind}`,
  maxLength: 6,
}).map((entries) => entries.map((entry) => ({ ...entry, dueMonthIndex: null })));

function creatureArb(monthIndex: number): fc.Arbitrary<M7SupernaturalCreatureView> {
  return speciesRecordArb.chain((species) => {
    const creatureId = m7CreatureId(species.speciesId);
    return fc.record({
      status: fc.constantFrom('active' as const, 'dead' as const),
      provinceId: fc.constantFrom(...species.habitatProvinceIds),
      goals: fc.array(goalArb(creatureId, monthIndex), { maxLength: 3 }),
      memory: memoryArb(creatureId, monthIndex),
      obligations: obligationsArb,
      cooldownChoice: fc.constantFrom<'none' | 'past' | 'active'>('none', 'past', 'active'),
    }).map(({ status, provinceId, goals, memory, obligations, cooldownChoice }) => ({
      creatureId,
      speciesId: species.speciesId,
      provinceId,
      status,
      goals: status === 'dead' ? [] : goals,
      memory,
      obligations: status === 'dead' ? [] : obligations,
      cooldownUntilMonthIndex: status === 'dead' || cooldownChoice === 'none'
        ? null
        : cooldownChoice === 'past'
          ? Math.max(0, monthIndex - 1)
          : monthIndex + 2,
    }));
  });
}

const monthlyScenarioArb = monthArb.chain((monthIndex) => fc.record({
  monthIndex: fc.constant(monthIndex),
  creature: creatureArb(monthIndex),
  ruins: ruinsArb,
  characters: charactersArb,
  realms: fc.array(realmArb, { maxLength: 2 }),
  activePactIds: fc.subarray([...PACT_IDS]),
  hasPact: fc.boolean(),
  roll: fc.integer({ min: 0, max: 9_999 }),
}));

function isRealmVisitor(realms: readonly M7SupernaturalRealmView[], characterId: string): boolean {
  return realms.some((realm) => realm.visitorCharacterId === characterId);
}

function runScenario(scenario: {
  monthIndex: number;
  creature: M7SupernaturalCreatureView;
  ruins: readonly M7SupernaturalRuinView[];
  characters: readonly M7CreatureCharacterView[];
  realms: readonly M7SupernaturalRealmView[];
  activePactIds: readonly string[];
  hasPact: boolean;
  roll: number;
}) {
  const nextInt = vi.fn((_streamName: string, maxExclusive: number) => (
    maxExclusive === 2 ? scenario.roll % 2 : scenario.roll % maxExclusive
  ));
  const result = resolveCreatureMonthly({
    monthIndex: scenario.monthIndex,
    creatures: [scenario.creature],
    characters: scenario.characters,
    ruins: scenario.ruins,
    realms: scenario.realms,
    habitats: HABITATS,
    activePactIds: scenario.activePactIds,
    hasPactCandidate: () => scenario.hasPact,
    nextInt,
    deriveStableId,
    config: CONFIG,
  });
  return { result, nextInt };
}

function encountersOf(events: readonly M7CreatureEventDraft[]) {
  return events.filter((event): event is Extract<M7CreatureEventDraft, { type: 'creature_encounter_resolved' }> =>
    event.type === 'creature_encounter_resolved');
}

function goalChangesOf(events: readonly M7CreatureEventDraft[]) {
  return events.filter((event): event is Extract<M7CreatureEventDraft, { type: 'creature_goal_changed' }> =>
    event.type === 'creature_goal_changed');
}

const nearProvinceArb = fc.constantFrom(ALL_PROVINCES[0]!, ALL_PROVINCES[7]!);

const selectionRuinArb: fc.Arbitrary<M7SupernaturalRuinView> = fc.record({
  ruinId: fc.constantFrom(...RUIN_IDS),
  status: fc.constantFrom(...M7_RUIN_STATUSES),
  provinceId: nearProvinceArb,
}).map(({ ruinId, status, provinceId }) => ({
  ruinId,
  blueprintId: 'shinobi-m7:ruin-blueprint',
  provinceId,
  status,
  wardBroken: false,
  explorationCount: 0,
  erosionMonths: 0,
  heldArtifactId: null,
  remainingRelicBlueprintId: null,
}));

const selectionRuinsArb = fc.uniqueArray(selectionRuinArb, {
  selector: (ruin) => ruin.ruinId,
  maxLength: 3,
});

const selectionCharacterArb: fc.Arbitrary<M7CreatureCharacterView> = fc.record({
  characterId: charIdArb,
  alive: fc.boolean(),
  captive: fc.boolean(),
  provinceId: nearProvinceArb,
  vitality: fc.integer({ min: 0, max: 1_000 }),
});

const selectionCharactersArb = fc.uniqueArray(selectionCharacterArb, {
  selector: (character) => character.characterId,
  maxLength: 4,
});

function selectionCreature(provinceId: string): M7SupernaturalCreatureView {
  return {
    creatureId: m7CreatureId(SPECIES_RECORDS[0]!.speciesId),
    speciesId: SPECIES_RECORDS[0]!.speciesId,
    provinceId,
    status: 'active',
    goals: [],
    memory: [],
    obligations: [],
    cooldownUntilMonthIndex: null,
  };
}

const selectionScenarioArb = fc.record({
  creatureProvince: nearProvinceArb,
  ruins: selectionRuinsArb,
  characters: selectionCharactersArb,
  realms: fc.array(realmArb, { maxLength: 2 }),
  hasPact: fc.boolean(),
  cooldownActive: fc.boolean(),
}).map((raw) => ({
  ...raw,
  creature: selectionCreature(raw.creatureProvince),
}));

const priorityMonthlyProvinceArb = fc.constantFrom(...SPECIES_RECORDS[0]!.habitatProvinceIds);

const priorityMonthlyScenarioArb = monthArb.chain((monthIndex) => fc.record({
  monthIndex: fc.constant(monthIndex),
  provinceId: priorityMonthlyProvinceArb,
  targetId: charIdArb,
  hasPact: fc.boolean(),
  cooldownActive: fc.boolean(),
  roll: fc.integer({ min: 0, max: 9_999 }),
}));

const multiCreatureMonthlyArb = monthArb.chain((monthIndex) => fc.record({
  monthIndex: fc.constant(monthIndex),
  species: fc.uniqueArray(speciesRecordArb, { selector: (record) => record.speciesId, minLength: 2, maxLength: 4 }),
  ruins: ruinsArb,
  characters: charactersArb,
  realms: fc.array(realmArb, { maxLength: 2 }),
  activePactIds: fc.subarray([...PACT_IDS]),
  hasPact: fc.boolean(),
  roll: fc.integer({ min: 0, max: 9_999 }),
}));

describe('M7-C5 creature rule properties', () => {
  // RED-first counterexample (old hunt-before-seek_pact order): seed 20261219,
  // path 19:2:2:3:4:4 shrunk to no ruins, char-a alive in the creature's
  // province (p7), hasPact=true, cooldownActive=false; old returned hunt(char-a),
  // new returns seek_pact.
  it('selects guard > hoard > seek_pact > hunt > wander with lowest stable ids and no order dependence', () => {
    let sawGuard = false;
    let sawHoard = false;
    let sawPactOverHunt = false;
    let sawHunt = false;
    let sawWander = false;
    fc.assert(fc.property(selectionScenarioArb, (scenario) => {
      const { creature, ruins, characters, realms, hasPact, cooldownActive } = scenario;
      const input = {
        creature,
        ruins,
        characters,
        realms,
        hasPactCandidate: () => hasPact,
        cooldownActive,
      };
      const choice = selectCreatureGoal(input);
      const provinceRuins = [...ruins]
        .filter((ruin) => ruin.provinceId === creature.provinceId)
        .sort((left, right) => left.ruinId < right.ruinId ? -1 : left.ruinId > right.ruinId ? 1 : 0);
      const standingRuin = provinceRuins.find((ruin) => ruin.status !== 'collapsed' && ruin.status !== 'depleted');
      const visitors = new Set(realms.map((realm) => realm.visitorCharacterId).filter((id): id is string => id !== null));
      const huntTarget = [...characters]
        .filter((character) => character.alive
          && character.provinceId === creature.provinceId
          && !visitors.has(character.characterId))
        .sort((left, right) => left.characterId < right.characterId ? -1 : left.characterId > right.characterId ? 1 : 0)[0];

      if (standingRuin !== undefined) {
        expect(choice).toEqual({ kind: 'guard', targetRef: { kind: 'ruin', id: standingRuin.ruinId } });
        sawGuard = true;
      } else if (provinceRuins.length > 0) {
        expect(choice).toEqual({ kind: 'hoard', targetRef: { kind: 'ruin', id: provinceRuins[0]!.ruinId } });
        sawHoard = true;
      } else if (hasPact) {
        expect(choice).toEqual({ kind: 'seek_pact', targetRef: null });
        if (huntTarget !== undefined && !cooldownActive) sawPactOverHunt = true;
      } else if (!cooldownActive && huntTarget !== undefined) {
        expect(choice).toEqual({ kind: 'hunt', targetRef: { kind: 'character', id: huntTarget.characterId } });
        sawHunt = true;
      } else {
        expect(choice).toEqual({ kind: 'wander', targetRef: null });
        sawWander = true;
      }

      expect(selectCreatureGoal({
        ...input,
        ruins: [...ruins].reverse(),
        characters: [...characters].reverse(),
        realms: [...realms].reverse(),
      })).toEqual(choice);
    }), { seed: 20261219, numRuns: 500 });
    expect(sawGuard).toBe(true);
    expect(sawHoard).toBe(true);
    expect(sawPactOverHunt).toBe(true);
    expect(sawHunt).toBe(true);
    expect(sawWander).toBe(true);
  });

  // RED-first counterexample (old hunt-before-seek_pact order): seed 20261219,
  // path 0:0:0:1:1 shrunk to monthIndex 0, province p4, char-a, hasPact=true,
  // cooldownActive=false, roll 0; old selected hunt -> wander + cooldown, new
  // selects seek_pact with zero RNG draws.
  it('selects seek_pact over an available hunt target without drawing RNG, while cooldown only blocks hunt', () => {
    let sawPactOverHunt = false;
    let sawHunt = false;
    let sawCooldownWander = false;
    fc.assert(fc.property(priorityMonthlyScenarioArb, (scenario) => {
      const { monthIndex, provinceId, targetId, hasPact, cooldownActive, roll } = scenario;
      const species = SPECIES_RECORDS[0]!;
      const creatureId = m7CreatureId(species.speciesId);
      const nextInt = vi.fn((_streamName: string, maxExclusive: number) => roll % maxExclusive);
      const cooldownUntilMonthIndex = cooldownActive ? monthIndex + 2 : null;
      const result = resolveCreatureMonthly({
        monthIndex,
        creatures: [{
          creatureId,
          speciesId: species.speciesId,
          provinceId,
          status: 'active',
          goals: [],
          memory: [],
          obligations: [],
          cooldownUntilMonthIndex,
        }],
        characters: [{ characterId: targetId, alive: true, captive: false, provinceId, vitality: 500 }],
        ruins: [],
        realms: [],
        habitats: HABITATS,
        activePactIds: [],
        hasPactCandidate: () => hasPact,
        nextInt,
        deriveStableId,
        config: CONFIG,
      });
      const patch = result.creaturePatches[0]!;
      expect(patch.goals).toHaveLength(1);
      const goal = patch.goals[0]!;
      if (hasPact) {
        expect(goal).toEqual({
          goalId: m7GoalId(creatureId, monthIndex, 'seek_pact'),
          kind: 'seek_pact',
          targetRef: null,
          startedMonthIndex: monthIndex,
          expiresMonthIndex: monthIndex + CONFIG.goalMonths,
        });
        expect(result.events).toEqual([]);
        expect(nextInt).not.toHaveBeenCalled();
        expect(patch.cooldownUntilMonthIndex).toBe(cooldownUntilMonthIndex);
        if (!cooldownActive) sawPactOverHunt = true;
      } else if (!cooldownActive) {
        const encounters = encountersOf(result.events);
        expect(encounters).toHaveLength(1);
        expect(encounters[0]!.payload.characterId).toBe(targetId);
        expect(goal.kind).toBe('wander');
        expect(nextInt).toHaveBeenCalledTimes(1);
        expect(nextInt).toHaveBeenCalledWith(M7_RNG_STREAMS.creature, 10_000);
        expect(patch.cooldownUntilMonthIndex).toBe(monthIndex + CONFIG.goalMonths);
        sawHunt = true;
      } else {
        expect(result.events).toEqual([]);
        expect(goal.kind).toBe('wander');
        expect(nextInt).toHaveBeenCalledTimes(1);
        expect(nextInt).toHaveBeenCalledWith(M7_RNG_STREAMS.creature, 2);
        expect(patch.cooldownUntilMonthIndex).toBe(cooldownUntilMonthIndex);
        sawCooldownWander = true;
      }
    }), { seed: 20261219, numRuns: 200 });
    expect(sawPactOverHunt).toBe(true);
    expect(sawHunt).toBe(true);
    expect(sawCooldownWander).toBe(true);
  });

  it('is invariant to input creature, ruin, character and realm order for the monthly stage', () => {
    fc.assert(fc.property(multiCreatureMonthlyArb, (scenario) => {
      const creatures: M7SupernaturalCreatureView[] = scenario.species.map((species) => ({
        creatureId: m7CreatureId(species.speciesId),
        speciesId: species.speciesId,
        provinceId: species.habitatProvinceIds[0]!,
        status: 'active',
        goals: [],
        memory: [],
        obligations: [],
        cooldownUntilMonthIndex: null,
      }));
      const run = (input: {
        creatures: readonly M7SupernaturalCreatureView[];
        ruins: readonly M7SupernaturalRuinView[];
        characters: readonly M7CreatureCharacterView[];
        realms: readonly M7SupernaturalRealmView[];
      }) => {
        const nextInt = vi.fn((_streamName: string, maxExclusive: number) => scenario.roll % maxExclusive);
        const result = resolveCreatureMonthly({
          monthIndex: scenario.monthIndex,
          creatures: input.creatures,
          characters: input.characters,
          ruins: input.ruins,
          realms: input.realms,
          habitats: HABITATS,
          activePactIds: scenario.activePactIds,
          hasPactCandidate: () => scenario.hasPact,
          nextInt,
          deriveStableId,
          config: CONFIG,
        });
        return { result, draws: nextInt.mock.calls.length };
      };
      const baseline = run({
        creatures,
        ruins: scenario.ruins,
        characters: scenario.characters,
        realms: scenario.realms,
      });
      const reordered = run({
        creatures: [...creatures].reverse(),
        ruins: [...scenario.ruins].reverse(),
        characters: [...scenario.characters].reverse(),
        realms: [...scenario.realms].reverse(),
      });
      expect(reordered.result).toEqual(baseline.result);
      expect(reordered.draws).toBe(baseline.draws);
    }), { seed: 20261219, numRuns: 150 });
  });

  it('keeps goals, memory and obligations within their bounds and sorted for arbitrary monthly states', () => {
    fc.assert(fc.property(monthlyScenarioArb, (scenario) => {
      const { result, nextInt } = runScenario(scenario);
      expect(result.creaturePatches).toHaveLength(1);
      const patch = result.creaturePatches[0]!;
      expect(patch.creatureId).toBe(scenario.creature.creatureId);

      expect(patch.goals.length).toBeLessThanOrEqual(CONFIG.maxGoals);
      expect(patch.memory.length).toBeLessThanOrEqual(CONFIG.maxMemory);
      for (let index = 1; index < patch.memory.length; index += 1) {
        const previous = patch.memory[index - 1]!;
        const current = patch.memory[index]!;
        expect(
          previous.monthIndex < current.monthIndex
          || (previous.monthIndex === current.monthIndex && previous.memoryId < current.memoryId),
        ).toBe(true);
      }
      const activePacts: ReadonlySet<string> = new Set(scenario.activePactIds);
      expect(patch.obligations.length).toBeLessThanOrEqual(CONFIG.maxObligations);
      for (const obligation of patch.obligations) {
        expect(activePacts.has(obligation.pactId)).toBe(true);
      }

      const goalChanges = goalChangesOf(result.events);
      const encounters = encountersOf(result.events);
      expect(goalChanges.length).toBeLessThanOrEqual(1);
      expect(encounters.length).toBeLessThanOrEqual(1);
      expect(result.events.length).toBeLessThanOrEqual(2);
      for (const change of goalChanges) {
        expect(change.payload.fromKind).not.toBe(change.payload.toKind);
        expect(change.payload.creatureId).toBe(scenario.creature.creatureId);
      }
      expect(result.events.some((event) => event.type === 'creature_died')).toBe(false);
      if (scenario.creature.status === 'dead') {
        expect(result.events).toEqual([]);
        expect(patch.goals).toEqual([]);
        expect(patch.obligations).toEqual([]);
        expect(patch.cooldownUntilMonthIndex).toBeNull();
      }
      if (patch.status === 'dead') {
        expect(patch.goals).toEqual([]);
        expect(patch.obligations).toEqual([]);
        expect(patch.cooldownUntilMonthIndex).toBeNull();
      }

      const twice = runScenario(scenario);
      expect(twice.result).toEqual(result);
      expect(twice.nextInt.mock.calls).toEqual(nextInt.mock.calls);
    }), { seed: 20261219, numRuns: 300 });
  });

  it('only resolves hunt encounters against a living, same-province, non-realm character with a hunt goal available', () => {
    let sawEncounter = false;
    let sawMauled = false;
    let sawSighted = false;
    fc.assert(fc.property(monthlyScenarioArb, (scenario) => {
      const { result } = runScenario(scenario);
      const patch = result.creaturePatches[0]!;
      const encounters = encountersOf(result.events);
      for (const encounter of encounters) {
        sawEncounter = true;
        const payload = encounter.payload;
        expect(payload.source).toBe('hunt');
        expect(payload.approach).toBe('hunt');
        expect(['mauled', 'sighted']).toContain(payload.outcome);
        expect(scenario.creature.status).toBe('active');
        expect(patch.status).toBe('active');
        expect(patch.provinceId).toBe(scenario.creature.provinceId);
        const target = scenario.characters.find((character) => character.characterId === payload.characterId);
        expect(target).toBeDefined();
        expect(target!.alive).toBe(true);
        expect(target!.provinceId).toBe(scenario.creature.provinceId);
        expect(isRealmVisitor(scenario.realms, payload.characterId)).toBe(false);

        const expiredBefore = scenario.creature.goals.some(
          (goal) => goal.expiresMonthIndex !== null && goal.expiresMonthIndex < scenario.monthIndex,
        );
        const huntWasHeld = scenario.creature.goals[0]?.kind === 'hunt';
        expect(huntWasHeld || scenario.creature.goals.length === 0 || expiredBefore).toBe(true);

        const sameMonthExisting = scenario.creature.memory
          .filter((entry) => entry.monthIndex === scenario.monthIndex).length;
        const expectedMemoryId = m7MemoryId(scenario.creature.creatureId, scenario.monthIndex, sameMonthExisting);
        const keptNew = patch.memory.find((entry) => entry.memoryId === expectedMemoryId);
        if (keptNew === undefined) {
          expect(scenario.creature.memory.length).toBe(CONFIG.maxMemory);
        } else {
          expect(keptNew.kind).toBe(payload.outcome === 'mauled' ? 'attacked' : 'sighted');
          expect(keptNew.characterId).toBe(payload.characterId);
        }
        expect(patch.cooldownUntilMonthIndex).toBe(scenario.monthIndex + CONFIG.goalMonths);
        expect(patch.goals.map((goal) => goal.kind)).toEqual(['wander']);

        if (payload.outcome === 'mauled') {
          sawMauled = true;
          expect(payload.vitalityAfter).toBe(Math.max(1, target!.vitality - CONFIG.maulVitality));
          expect(result.vitalityPatches).toEqual(payload.vitalityAfter === target!.vitality
            ? []
            : [{
              characterId: payload.characterId,
              previousVitality: target!.vitality,
              vitality: payload.vitalityAfter,
            }]);
        } else {
          sawSighted = true;
          expect(payload.vitalityAfter).toBe(target!.vitality);
          expect(result.vitalityPatches).toEqual([]);
        }
      }
    }), { seed: 20261219, numRuns: 400 });
    expect(sawEncounter).toBe(true);
    expect(sawMauled).toBe(true);
    expect(sawSighted).toBe(true);
  });

  it('never encounters while a live non-hunt goal is held', () => {
    const nonHuntKinds: readonly M7CreatureGoalKind[] = ['guard', 'hoard', 'seek_pact', 'wander'];
    fc.assert(fc.property(
      monthArb,
      speciesRecordArb,
      fc.constantFrom(...nonHuntKinds),
      fc.integer({ min: 0, max: 9_999 }),
      (monthIndex, species, kind, roll) => {
        const creatureId = m7CreatureId(species.speciesId);
        const provinceId = species.habitatProvinceIds[0];
        const targetRef = kind === 'guard' || kind === 'hoard'
          ? { kind: 'ruin' as const, id: RUIN_IDS[0] }
          : null;
        const heldGoal: M7SupernaturalCreatureGoalView = {
          goalId: m7GoalId(creatureId, 0, kind),
          kind,
          targetRef,
          startedMonthIndex: 0,
          expiresMonthIndex: monthIndex + 5,
        };
        const { result } = runScenario({
          monthIndex,
          creature: {
            creatureId,
            speciesId: species.speciesId,
            provinceId,
            status: 'active',
            goals: [heldGoal],
            memory: [],
            obligations: [],
            cooldownUntilMonthIndex: null,
          },
          ruins: [{
            ruinId: RUIN_IDS[0],
            blueprintId: 'shinobi-m7:ruin-blueprint',
            provinceId,
            status: 'sealed',
            wardBroken: false,
            explorationCount: 0,
            erosionMonths: 0,
            heldArtifactId: null,
            remainingRelicBlueprintId: null,
          }],
          characters: [{ characterId: 'char-a', alive: true, captive: false, provinceId, vitality: 500 }],
          realms: [],
          activePactIds: [],
          hasPact: true,
          roll,
        });
        expect(encountersOf(result.events)).toEqual([]);
        expect(result.vitalityPatches).toEqual([]);
        expect(result.creaturePatches[0]!.goals).toEqual([heldGoal]);
      },
    ), { seed: 20261219, numRuns: 100 });
  });

  it('confrontation success BP stays clamped, emits exactly one event and applies approach outcomes', () => {
    let sawDriveOff = false;
    let sawSlay = false;
    let sawFailure = false;
    let sawClampLow = false;
    let sawClampHigh = false;
    const confrontScenarioArb = monthArb.chain((monthIndex) => fc.record({
      monthIndex: fc.constant(monthIndex),
      creature: creatureArb(monthIndex),
      actorBandBP: fc.integer({ min: -2_000, max: 12_000 }),
      mightBP: fc.integer({ min: 0, max: 10_000 }),
      rollBP: fc.integer({ min: 0, max: M7_CONFRONT_BASE_BP * 2 - 1 }),
      approach: fc.constantFrom('drive_off' as const, 'slay' as const),
      actorVitality: fc.integer({ min: 0, max: 1_000 }),
    }));
    fc.assert(fc.property(
      confrontScenarioArb,
      (scenario) => {
        const { monthIndex, actorBandBP, mightBP, rollBP, approach, actorVitality } = scenario;
        const sortedMemory = [...scenario.creature.memory]
          .sort((left, right) => left.monthIndex - right.monthIndex
            || (left.memoryId < right.memoryId ? -1 : left.memoryId > right.memoryId ? 1 : 0))
          .slice(-CONFIG.maxMemory);
        const livingCreature: M7SupernaturalCreatureView = {
          ...scenario.creature,
          status: 'active',
          goals: scenario.creature.goals.slice(0, CONFIG.maxGoals),
          memory: sortedMemory,
          obligations: scenario.creature.obligations.slice(0, CONFIG.maxObligations),
        };
        const result = resolveCreatureConfrontation({
          creature: livingCreature,
          actorId: 'char-a',
          actorVitality,
          approach,
          monthIndex,
          actorBandBP,
          mightBP,
          rollBP,
          deriveStableId,
          config: CONFIG,
        });
        const expectedSuccessBP = Math.max(1_000, Math.min(9_000,
          5_000 + Math.floor((actorBandBP - mightBP) / 2)));
        expect(result.successBP).toBe(expectedSuccessBP);
        expect(result.successBP).toBeGreaterThanOrEqual(CONFIG.confrontMinBP);
        expect(result.successBP).toBeLessThanOrEqual(CONFIG.confrontMaxBP);
        expect(result.success).toBe(rollBP < expectedSuccessBP);
        if (expectedSuccessBP === 1_000) sawClampLow = true;
        if (expectedSuccessBP === 9_000) sawClampHigh = true;

        expect(result.creature.memory.length).toBeLessThanOrEqual(CONFIG.maxMemory);
        for (let index = 1; index < result.creature.memory.length; index += 1) {
          const previous = result.creature.memory[index - 1]!;
          const current = result.creature.memory[index]!;
          expect(previous.monthIndex < current.monthIndex
            || (previous.monthIndex === current.monthIndex && previous.memoryId < current.memoryId)).toBe(true);
        }
        expect(result.creature.goals.length).toBeLessThanOrEqual(CONFIG.maxGoals);
        expect(result.creature.obligations.length).toBeLessThanOrEqual(CONFIG.maxObligations);

        if (result.success && approach === 'slay') {
          sawSlay = true;
          expect(result.event).toEqual({
            type: 'creature_died',
            payload: { creatureId: livingCreature.creatureId, killerCharacterId: 'char-a', approach: 'slay' },
          });
          expect(result.creatureDied).toBe(true);
          expect(result.creature.status).toBe('dead');
          expect(result.creature.goals).toEqual([]);
          expect(result.creature.obligations).toEqual([]);
          expect(result.creature.cooldownUntilMonthIndex).toBeNull();
          expect(result.creature.memory).toEqual(livingCreature.memory);
          expect(result.actorVitality).toBe(actorVitality);
          return;
        }
        expect(result.event.type).toBe('creature_encounter_resolved');
        if (result.success) {
          sawDriveOff = true;
          expect(approach).toBe('drive_off');
          expect(result.event).toEqual({
            type: 'creature_encounter_resolved',
            payload: {
              creatureId: livingCreature.creatureId,
              characterId: 'char-a',
              source: 'confront',
              approach: 'drive_off',
              outcome: 'driven_off',
              vitalityAfter: actorVitality,
            },
          });
          expect(result.creature.status).toBe('active');
          expect(result.creature.cooldownUntilMonthIndex).toBe(monthIndex + CONFIG.goalMonths);
          expect(result.creature.goals).toEqual([{
            goalId: m7GoalId(livingCreature.creatureId, monthIndex, 'wander'),
            kind: 'wander',
            targetRef: null,
            startedMonthIndex: monthIndex,
            expiresMonthIndex: monthIndex + CONFIG.goalMonths,
          }]);
          const sameMonthExisting = livingCreature.memory.filter((entry) => entry.monthIndex === monthIndex).length;
          const expectedMemoryId = m7MemoryId(livingCreature.creatureId, monthIndex, sameMonthExisting);
          const newMemory = result.creature.memory.find((entry) => entry.memoryId === expectedMemoryId);
          if (newMemory) {
            expect(newMemory).toMatchObject({ monthIndex, kind: 'driven_off', characterId: 'char-a' });
          } else {
            expect(livingCreature.memory.length).toBe(CONFIG.maxMemory);
          }
          expect(result.actorVitality).toBe(actorVitality);
        } else {
          sawFailure = true;
          const expectedVitality = Math.max(1, actorVitality - CONFIG.maulVitality);
          expect(result.creatureDied).toBe(false);
          expect(result.actorVitality).toBe(expectedVitality);
          expect(result.event).toEqual({
            type: 'creature_encounter_resolved',
            payload: {
              creatureId: livingCreature.creatureId,
              characterId: 'char-a',
              source: 'confront',
              approach,
              outcome: 'mauled',
              vitalityAfter: expectedVitality,
            },
          });
          expect(result.creature.status).toBe('active');
          expect(result.creature.cooldownUntilMonthIndex).toBe(livingCreature.cooldownUntilMonthIndex);
          expect(result.creature.goals).toEqual([{
            goalId: m7GoalId(livingCreature.creatureId, monthIndex, 'hunt'),
            kind: 'hunt',
            targetRef: { kind: 'character', id: 'char-a' },
            startedMonthIndex: monthIndex,
            expiresMonthIndex: monthIndex + CONFIG.goalMonths,
          }]);
          const sameMonthExisting = livingCreature.memory.filter((entry) => entry.monthIndex === monthIndex).length;
          const expectedMemoryId = m7MemoryId(livingCreature.creatureId, monthIndex, sameMonthExisting);
          const newMemory = result.creature.memory.find((entry) => entry.memoryId === expectedMemoryId);
          if (newMemory) {
            expect(newMemory).toMatchObject({ monthIndex, kind: 'attacked', characterId: 'char-a' });
          } else {
            expect(livingCreature.memory.length).toBe(CONFIG.maxMemory);
          }
        }
      },
    ), { seed: 20261219, numRuns: 300 });
    expect(sawDriveOff).toBe(true);
    expect(sawSlay).toBe(true);
    expect(sawFailure).toBe(true);
    expect(sawClampLow).toBe(true);
    expect(sawClampHigh).toBe(true);
  });

  it('keeps a driven-off creature in wander cooldown for three months and resumes hunt afterwards', () => {
    fc.assert(fc.property(monthArb, speciesRecordArb, (monthIndex, species) => {
      const [provinceA, provinceB] = species.habitatProvinceIds;
      const creatureId = m7CreatureId(species.speciesId);
      const base: M7SupernaturalCreatureView = {
        creatureId,
        speciesId: species.speciesId,
        provinceId: provinceA,
        status: 'active',
        goals: [],
        memory: [],
        obligations: [],
        cooldownUntilMonthIndex: null,
      };
      const confront = resolveCreatureConfrontation({
        creature: base,
        actorId: 'char-a',
        actorVitality: 500,
        approach: 'drive_off',
        monthIndex,
        actorBandBP: 5_000,
        mightBP: 5_000,
        rollBP: 0,
        deriveStableId,
        config: CONFIG,
      });
      expect(confront.success).toBe(true);
      let current: M7SupernaturalCreatureView = {
        ...base,
        status: confront.creature.status,
        provinceId: confront.creature.provinceId,
        goals: confront.creature.goals,
        memory: confront.creature.memory,
        obligations: confront.creature.obligations,
        cooldownUntilMonthIndex: confront.creature.cooldownUntilMonthIndex,
      };
      const characters: M7CreatureCharacterView[] = [
        { characterId: 'char-a', alive: true, captive: false, provinceId: provinceA, vitality: 500 },
        { characterId: 'char-b', alive: true, captive: false, provinceId: provinceB, vitality: 500 },
      ];
      for (let offset = 1; offset <= CONFIG.goalMonths; offset += 1) {
        const step = resolveCreatureMonthly({
          monthIndex: monthIndex + offset,
          creatures: [current],
          characters,
          ruins: [],
          realms: [],
          habitats: HABITATS,
          activePactIds: [],
          hasPactCandidate: () => false,
          nextInt: () => 0,
          deriveStableId,
          config: CONFIG,
        });
        expect(encountersOf(step.events)).toEqual([]);
        const patch = step.creaturePatches[0]!;
        expect(patch.cooldownUntilMonthIndex).toBe(monthIndex + CONFIG.goalMonths);
        expect(patch.goals.map((goal) => goal.kind)).toEqual(['wander']);
        current = { ...current, ...patch };
      }
      const resumed = resolveCreatureMonthly({
        monthIndex: monthIndex + CONFIG.goalMonths + 1,
        creatures: [current],
        characters,
        ruins: [],
        realms: [],
        habitats: HABITATS,
        activePactIds: [],
        hasPactCandidate: () => false,
        nextInt: () => 0,
        deriveStableId,
        config: CONFIG,
      });
      expect(encountersOf(resumed.events)).toHaveLength(1);
      expect(resumed.creaturePatches[0]!.cooldownUntilMonthIndex)
        .toBe(monthIndex + CONFIG.goalMonths + 1 + CONFIG.goalMonths);
    }), { seed: 20261219, numRuns: 40 });
  });

  it('keeps memory ids unique across repeated same-month appends even after the cap evicts older entries', () => {
    let sawAtLeastTen = false;
    fc.assert(fc.property(
      speciesRecordArb,
      monthArb,
      fc.integer({ min: 1, max: 20 }),
      fc.constantFrom(...M7_CREATURE_MEMORY_KINDS),
      (species, monthIndex, appends, kind) => {
        const creatureId = m7CreatureId(species.speciesId);
        let memory: readonly M7SupernaturalCreatureMemoryView[] = [];
        for (let step = 1; step <= appends; step += 1) {
          memory = appendCreatureMemory(creatureId, memory, {
            monthIndex, kind, characterId: null, settlementId: null,
          }, deriveStableId, CONFIG).memory;
          const ids = memory.map((entry) => entry.memoryId);
          expect(new Set(ids).size).toBe(ids.length);
          expect(memory.length).toBeLessThanOrEqual(CONFIG.maxMemory);
        }
        if (appends >= 10) {
          sawAtLeastTen = true;
          expect(memory).toHaveLength(CONFIG.maxMemory);
        }
      },
    ), { seed: 20261219, numRuns: 300 });
    expect(sawAtLeastTen).toBe(true);
  });

  it('appends memory with derived ids, sorts entries and drops only the oldest beyond the cap', () => {
    fc.assert(fc.property(
      memoryArb('shinobi-m7:creature-stone-ape', 50),
      fc.integer({ min: 0, max: 60 }),
      fc.constantFrom(...M7_CREATURE_MEMORY_KINDS),
      charIdArb,
      (existing, monthIndex, kind, characterId) => {
        const creatureId = 'shinobi-m7:creature-stone-ape';
        const result = appendCreatureMemory(creatureId, existing, {
          monthIndex, kind, characterId, settlementId: null,
        }, deriveStableId, CONFIG);
        const sameMonth = existing.filter((entry) => entry.monthIndex === monthIndex);
        const expectedId = deriveStableId('memory', `${creatureId}|${monthIndex}|${sameMonth.length}`);
        expect(result.memoryId).toBe(expectedId);
        expect(result.memory.length).toBeLessThanOrEqual(CONFIG.maxMemory);
        for (let index = 1; index < result.memory.length; index += 1) {
          const previous = result.memory[index - 1]!;
          const current = result.memory[index]!;
          expect(previous.monthIndex < current.monthIndex
            || (previous.monthIndex === current.monthIndex && previous.memoryId < current.memoryId)).toBe(true);
        }
        expect(new Set(result.memory.map((entry) => entry.memoryId)).size).toBe(result.memory.length);
        const biggestAmongAll = [...existing, {
          memoryId: expectedId, monthIndex, kind, characterId, settlementId: null,
        }].sort((left, right) => left.monthIndex - right.monthIndex
          || (left.memoryId < right.memoryId ? -1 : left.memoryId > right.memoryId ? 1 : 0))
          .slice(-CONFIG.maxMemory);
        expect(result.memory).toEqual(biggestAmongAll);
      },
    ), { seed: 20261219, numRuns: 200 });
  });

  it('syncs obligations to active pacts with a stable sorted cap', () => {
    fc.assert(fc.property(
      obligationsArb,
      fc.subarray([...PACT_IDS]),
      fc.constantFrom(...PACT_IDS, 'pact-dead'),
      (obligations, activePactIds, addedPactId) => {
        const activeSet: ReadonlySet<string> = new Set(activePactIds as readonly string[]);
        const synced = syncCreatureObligations(obligations, activePactIds, CONFIG);
        expect(synced.length).toBeLessThanOrEqual(CONFIG.maxObligations);
        for (const entry of synced) expect(activeSet.has(entry.pactId)).toBe(true);
        for (let index = 1; index < synced.length; index += 1) {
          const previous = synced[index - 1]!;
          const current = synced[index]!;
          expect(previous.pactId < current.pactId
            || (previous.pactId === current.pactId && previous.kind <= current.kind)).toBe(true);
        }
        const added = addCreatureObligation(synced, {
          pactId: addedPactId, kind: 'pact_service', dueMonthIndex: 12,
        }, activePactIds, CONFIG);
        expect(added.length).toBeLessThanOrEqual(CONFIG.maxObligations);
        for (const entry of added) expect(activeSet.has(entry.pactId)).toBe(true);
        if (activeSet.has(addedPactId) && !synced.some((entry) => entry.pactId === addedPactId
          && entry.kind === 'pact_service') && synced.length < CONFIG.maxObligations) {
          expect(added.some((entry) => entry.pactId === addedPactId && entry.kind === 'pact_service')).toBe(true);
        }
      },
    ), { seed: 20261219, numRuns: 200 });
  });

  it('keeps dead creatures inert and reports extinction exactly for species with no active member', () => {
    fc.assert(fc.property(
      fc.array(fc.record({
        speciesId: fc.constantFrom(...M7_CREATURE_SPECIES_IDS),
        status: fc.constantFrom('active' as const, 'dead' as const),
      }), { maxLength: 8 }),
      (entries) => {
        const creatures = entries.map((entry, index) => ({
          creatureId: `creature-${index}`,
          speciesId: entry.speciesId,
          provinceId: ALL_PROVINCES[index % ALL_PROVINCES.length]!,
          status: entry.status,
          goals: [],
          memory: [],
          obligations: [],
          cooldownUntilMonthIndex: null,
        } satisfies M7SupernaturalCreatureView));
        const report = reportCreatureExtinction(creatures, M7_CREATURE_SPECIES_IDS);
        expect(report.species.map((entry) => entry.speciesId)).toEqual([...M7_CREATURE_SPECIES_IDS].sort());
        for (const entry of report.species) {
          const living = creatures.filter((creature) => creature.speciesId === entry.speciesId
            && creature.status === 'active').length;
          expect(entry.livingCount).toBe(living);
          expect(entry.extinct).toBe(living === 0);
        }
        expect(report.extinctSpeciesIds).toEqual(
          report.species.filter((entry) => entry.extinct).map((entry) => entry.speciesId),
        );
        expect(report.anyExtinct).toBe(report.extinctSpeciesIds.length > 0);
      },
    ), { seed: 20261219, numRuns: 200 });
  });
});
