import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { resolveCombat } from '../../../src/simulation/combat';
import type {
  CombatCharacter,
  CombatContent,
  CombatInjury,
  CombatMode,
  CombatObjective,
  ResolveCombatInput,
  ResolveCombatResolved,
} from '../../../src/simulation/combat';
import { canonicalJson } from '../../../src/simulation/core/hash';
import {
  ATTACK,
  FINISH_THEN_STRIKE,
  STRATEGIES,
  character,
  encounter,
  expectOperationsAndFinalHealth,
  expectSchemaValid,
  health,
} from './fixtures';
import type { StrategyId } from './fixtures';

const ALL_IDS = {
  ally: ['ally_a', 'ally_b', 'ally_c'],
  enemy: ['enemy_a', 'enemy_b', 'enemy_c'],
} as const;
const AREAS = ['arm', 'head', 'leg', 'torso'] as const;
const STRATEGY_IDS = Object.keys(STRATEGIES) as StrategyId[];
const SHARP = { strength: 5000, agility: 10_000, focus: 10_000 } as const;
const DULL = { strength: 0, agility: 0, focus: 0 } as const;

function injuriesOf(entries: readonly (readonly [typeof AREAS[number], number, number])[]): CombatInjury[] {
  const byArea = new Map<string, CombatInjury>();
  for (const [area, level, recovery] of entries) {
    if (!byArea.has(area)) {
      byArea.set(area, { area, level: level as 1 | 2 | 3, remainingRecoveryMonths: recovery });
    }
  }
  return [...byArea.values()].sort((left, right) => (left.area < right.area ? -1 : 1));
}

function buildInput(
  mode: CombatMode,
  objectiveKind: 'defeat' | 'escape' | 'capture' | 'protect',
  allyCount: number,
  enemyCount: number,
  traits: readonly {
    readonly strength: number;
    readonly agility: number;
    readonly focus: number;
    readonly vitality: number;
    readonly energy: number;
    readonly xp: number;
  }[],
  injuryEntries: readonly (readonly [typeof AREAS[number], number, number])[],
  strategyIds: readonly StrategyId[],
  seed: string,
): ResolveCombatInput {
  const allyIds = ALL_IDS.ally.slice(0, allyCount);
  const opponentIds = ALL_IDS.enemy.slice(0, enemyCount);
  const ids = [...allyIds, ...opponentIds];
  const objective: CombatObjective = objectiveKind === 'defeat'
    ? { kind: 'defeat' }
    : objectiveKind === 'capture'
      ? { kind: 'capture', characterId: opponentIds[0]! }
      : { kind: objectiveKind, characterId: allyIds[0]! };
  const characters: CombatCharacter[] = ids.map((id, index) => {
    const trait = traits[index % traits.length]!;
    return character(id, {
      attributes: { strength: trait.strength, agility: trait.agility, focus: trait.focus },
      skills: { skill_blade: { xp: trait.xp } },
      health: health({ vitality: trait.vitality, energy: trait.energy, injuries: injuriesOf(injuryEntries) }),
    });
  });
  return encounter({
    mode,
    objective,
    allyIds,
    opponentIds,
    characters,
    strategyIdByCharacterId: Object.fromEntries(ids.map((id, index) => [id, strategyIds[index % strategyIds.length]!])),
    seed,
  });
}

function resolved(input: ResolveCombatInput): ResolveCombatResolved {
  const result = resolveCombat(input);
  if (result.status !== 'resolved') {
    throw new Error(`Generated encounter rejected: ${result.code} ${result.detail}\n${canonicalJson(input)}`);
  }
  return result;
}

function assertEncounterInvariants(input: ResolveCombatInput, result: ResolveCombatResolved): void {
  expect(result.encounterId).toMatch(/^encounter_[0-9a-f]{12}$/);
  expect(result.roundCount).toBeGreaterThanOrEqual(1);
  expect(result.roundCount).toBeLessThanOrEqual(8);
  expect(['objective_succeeded', 'objective_failed', 'stalemate']).toContain(result.outcome);
  expectSchemaValid(result.events, input.monthIndex);
  expect(result.events.length).toBeLessThanOrEqual(22);
  expect(result.events[0]?.type).toBe('combat_encounter_started');
  expect(result.events.at(-1)?.type).toBe('combat_encounter_resolved');

  const rounds = result.events.filter((event) => event.type === 'combat_round_resolved');
  expect(rounds.map((round) => round.payload.roundIndex)).toEqual(
    Array.from({ length: rounds.length }, (_, index) => index + 1),
  );
  expect(rounds.length).toBe(result.roundCount);

  const captured = new Set<string>();
  const dead = new Set<string>();
  const escaped = new Set<string>();
  for (const round of rounds) {
    expect(round.payload.actions.length).toBeGreaterThanOrEqual(1);
    expect(round.payload.actions.length).toBeLessThanOrEqual(6);
    expect(new Set(round.payload.actions.map((action) => action.actorId)).size)
      .toBe(round.payload.actions.length);
    for (const action of round.payload.actions) {
      expect(captured.has(action.actorId)).toBe(false);
      expect(dead.has(action.actorId)).toBe(false);
      expect(escaped.has(action.actorId)).toBe(false);
      if (action.targetId !== null) {
        expect(captured.has(action.targetId)).toBe(false);
        expect(dead.has(action.targetId)).toBe(false);
        expect(escaped.has(action.targetId)).toBe(false);
      }
      if (action.actionId === 'restrain' && action.targetId !== null) captured.add(action.targetId);
      if (action.actionId === 'finish' && action.targetId !== null) dead.add(action.targetId);
      if (action.actionId === 'retreat') escaped.add(action.actorId);
    }
  }

  const resolvedEvent = result.events.at(-1);
  if (resolvedEvent?.type !== 'combat_encounter_resolved') throw new Error('missing resolved event');
  expect(captured.size).toBeLessThanOrEqual(6);
  expect(captured.size).toBe(result.operations.captures.length);
  expect(new Set(result.operations.captures.map((capture) => capture.captiveCharacterId)).size)
    .toBe(result.operations.captures.length);
  expect(resolvedEvent.payload.capturedCharacterIds).toEqual([...captured].sort());
  expect(resolvedEvent.payload.deadCharacterIds).toEqual([...dead].sort());
  expect(resolvedEvent.payload.escapedCharacterIds).toEqual([...escaped].sort());
  const listed = [
    ...resolvedEvent.payload.capturedCharacterIds,
    ...resolvedEvent.payload.deadCharacterIds,
    ...resolvedEvent.payload.escapedCharacterIds,
  ];
  expect(new Set(listed).size).toBe(listed.length);
  for (const ids of [
    resolvedEvent.payload.capturedCharacterIds,
    resolvedEvent.payload.deadCharacterIds,
    resolvedEvent.payload.escapedCharacterIds,
  ]) {
    expect(ids).toEqual([...ids].sort());
  }
  if (input.mode === 'sparring') {
    expect(resolvedEvent.payload.capturedCharacterIds).toEqual([]);
    expect(resolvedEvent.payload.deadCharacterIds).toEqual([]);
  }
  const deadIds = new Set(resolvedEvent.payload.deadCharacterIds);
  for (const injury of result.operations.injuries) {
    expect(deadIds.has(injury.characterId)).toBe(false);
  }
  for (const event of result.events) {
    if (event.type === 'combat_injury_applied') {
      expect(deadIds.has(event.payload.characterId)).toBe(false);
    }
  }
}

function assertUniqueRefs(refs: readonly { readonly kind: string; readonly id: string }[]): void {
  const keys = refs.map((ref) => `${ref.kind}\u0000${ref.id}`);
  expect(new Set(keys).size).toBe(keys.length);
}

function assertParticipantConsistency(input: ResolveCombatInput, result: ResolveCombatResolved): void {
  const roster = [...input.allyIds, ...input.opponentIds];
  const rosterSet = new Set(roster);
  expect(rosterSet.size).toBe(roster.length);
  expect(input.allyIds.some((id) => input.opponentIds.includes(id))).toBe(false);

  const started = result.events[0];
  if (started?.type !== 'combat_encounter_started') throw new Error('missing started event');
  expect(new Set(started.payload.allyIds).size).toBe(started.payload.allyIds.length);
  expect(new Set(started.payload.opponentIds).size).toBe(started.payload.opponentIds.length);
  expect(started.payload.allyIds.some((id) => started.payload.opponentIds.includes(id))).toBe(false);
  expect([...started.payload.allyIds].sort()).toEqual([...input.allyIds].sort());
  expect([...started.payload.opponentIds].sort()).toEqual([...input.opponentIds].sort());
  assertUniqueRefs(started.participants);
  expect(new Set(started.participants.filter((ref) => ref.kind === 'character').map((ref) => ref.id)))
    .toEqual(rosterSet);

  for (const event of result.events) {
    assertUniqueRefs(event.participants);
    if (event.type === 'combat_round_resolved') {
      const actors = event.payload.actions.map((action) => action.actorId);
      expect(new Set(actors).size).toBe(actors.length);
      for (const action of event.payload.actions) {
        expect(rosterSet.has(action.actorId)).toBe(true);
        if (action.targetId !== null) expect(rosterSet.has(action.targetId)).toBe(true);
      }
      const named = new Set(event.payload.actions.flatMap((action) =>
        action.targetId === null ? [action.actorId] : [action.actorId, action.targetId]));
      expect(new Set(event.participants.filter((ref) => ref.kind === 'character').map((ref) => ref.id)))
        .toEqual(named);
    }
    if (event.type === 'combat_capture_created') {
      expect(rosterSet.has(event.payload.captorCharacterId)).toBe(true);
      expect(rosterSet.has(event.payload.captiveCharacterId)).toBe(true);
      expect(event.payload.captorCharacterId).not.toBe(event.payload.captiveCharacterId);
      expect(event.payload.provinceId).toBe(result.provinceId);
      expect(event.payload.capturedMonthIndex).toBe(input.monthIndex);
    }
    if (event.type === 'combat_injury_applied') {
      expect(rosterSet.has(event.payload.characterId)).toBe(true);
    }
  }

  const resolvedEvent = result.events.at(-1);
  if (resolvedEvent?.type !== 'combat_encounter_resolved') throw new Error('missing resolved event');
  expect(new Set(resolvedEvent.participants.filter((ref) => ref.kind === 'character').map((ref) => ref.id)))
    .toEqual(rosterSet);
  const listed = [
    ...resolvedEvent.payload.escapedCharacterIds,
    ...resolvedEvent.payload.capturedCharacterIds,
    ...resolvedEvent.payload.deadCharacterIds,
  ];
  for (const id of listed) expect(rosterSet.has(id)).toBe(true);
  expect(new Set(listed).size).toBe(listed.length);
  for (const ids of [
    resolvedEvent.payload.escapedCharacterIds,
    resolvedEvent.payload.capturedCharacterIds,
    resolvedEvent.payload.deadCharacterIds,
  ]) {
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual([...ids].sort());
  }

  const captured = new Set(resolvedEvent.payload.capturedCharacterIds);
  const dead = new Set(resolvedEvent.payload.deadCharacterIds);
  const escaped = new Set(resolvedEvent.payload.escapedCharacterIds);
  expect([...captured].some((id) => dead.has(id) || escaped.has(id))).toBe(false);
  expect([...dead].some((id) => escaped.has(id))).toBe(false);
  expect(result.operations.captures.length).toBe(captured.size);
  expect(result.operations.captures.length).toBeLessThanOrEqual(6);
  expect(new Set(result.operations.captures.map((capture) => capture.captiveCharacterId)).size)
    .toBe(result.operations.captures.length);
  expect(result.roundCount).toBeGreaterThanOrEqual(1);
  expect(result.roundCount).toBeLessThanOrEqual(8);
}

const traitArb = fc.record({
  strength: fc.integer({ min: 0, max: 10_000 }),
  agility: fc.integer({ min: 0, max: 10_000 }),
  focus: fc.integer({ min: 0, max: 10_000 }),
  vitality: fc.integer({ min: 1, max: 1_000 }),
  energy: fc.integer({ min: 0, max: 1_000 }),
  xp: fc.integer({ min: 0, max: 5_000 }),
});

const injuriesArb = fc.array(
  fc.tuple(fc.constantFrom(...AREAS), fc.integer({ min: 1, max: 3 }), fc.integer({ min: 1, max: 8 })),
  { maxLength: 4 },
);

const LEGAL_MODE_OBJECTIVES = fc.constantFrom(
  { mode: 'hostile' as const, objectiveKind: 'defeat' as const },
  { mode: 'hostile' as const, objectiveKind: 'capture' as const },
  { mode: 'hostile' as const, objectiveKind: 'escape' as const },
  { mode: 'hostile' as const, objectiveKind: 'protect' as const },
  { mode: 'sparring' as const, objectiveKind: 'defeat' as const },
  { mode: 'sparring' as const, objectiveKind: 'escape' as const },
  { mode: 'sparring' as const, objectiveKind: 'protect' as const },
);

describe('combat resolver generated encounters', () => {
  it('produces identical output for 1000 generated legal encounters', () => {
    fc.assert(fc.property(
      LEGAL_MODE_OBJECTIVES,
      fc.integer({ min: 1, max: 3 }),
      fc.integer({ min: 1, max: 3 }),
      fc.array(traitArb, { minLength: 6, maxLength: 6 }),
      injuriesArb,
      fc.array(fc.constantFrom(...STRATEGY_IDS), { minLength: 6, maxLength: 6 }),
      fc.constantFrom('seed-0', 'seed-1', 'seed-2', 'seed-3', 'seed-4', 'seed-7'),
      (modeObjective, allyCount, enemyCount, traits, injuries, strategyIds, seed) => {
        const input = buildInput(
          modeObjective.mode,
          modeObjective.objectiveKind,
          allyCount,
          enemyCount,
          traits,
          injuries,
          strategyIds,
          seed,
        );
        const before = structuredClone(input);
        const first = resolved(input);
        expect(input).toEqual(before);
        expect(canonicalJson(resolved(input))).toBe(canonicalJson(first));
      },
    ), { seed: 20261213, numRuns: 1_000 });
  });

  it('keeps legal 3v3 encounters schema-valid with consistent participants and disjoint results', () => {
    fc.assert(fc.property(
      LEGAL_MODE_OBJECTIVES,
      fc.array(traitArb, { minLength: 6, maxLength: 6 }),
      injuriesArb,
      fc.array(fc.constantFrom(...STRATEGY_IDS), { minLength: 6, maxLength: 6 }),
      fc.constantFrom('seed-0', 'seed-1', 'seed-2', 'seed-3', 'seed-4', 'seed-7'),
      (modeObjective, traits, injuries, strategyIds, seed) => {
        const input = buildInput(
          modeObjective.mode,
          modeObjective.objectiveKind,
          3,
          3,
          traits,
          injuries,
          strategyIds,
          seed,
        );
        const result = resolved(input);
        assertEncounterInvariants(input, result);
        assertParticipantConsistency(input, result);
        expectOperationsAndFinalHealth(input, result);
      },
    ), { seed: 20261214, numRuns: 150 });
  });

  it('resolves generated hostile and sparring encounters with schema-valid bounded events', () => {
    fc.assert(fc.property(
      fc.constantFrom<CombatMode>('hostile', 'sparring'),
      fc.constantFrom<'defeat' | 'escape' | 'capture' | 'protect'>('defeat', 'capture', 'escape', 'protect'),
      fc.integer({ min: 1, max: 2 }),
      fc.integer({ min: 1, max: 2 }),
      fc.array(traitArb, { minLength: 4, maxLength: 4 }),
      injuriesArb,
      fc.array(fc.constantFrom(...STRATEGY_IDS), { minLength: 4, maxLength: 4 }),
      fc.constantFrom('seed-0', 'seed-1', 'seed-2', 'seed-3', 'seed-4', 'seed-7'),
      (mode, objectiveKind, allyCount, enemyCount, traits, injuries, strategyIds, seed) => {
        fc.pre(mode !== 'sparring' || objectiveKind !== 'capture');
        const input = buildInput(mode, objectiveKind, allyCount, enemyCount, traits, injuries, strategyIds, seed);
        const before = structuredClone(input);
        const result = resolved(input);
        expect(input).toEqual(before);
        assertEncounterInvariants(input, result);
        expect(resolved(input)).toEqual(result);
      },
    ), { seed: 20261205, numRuns: 120 });
  });

  it('is invariant to roster, character and content array order', () => {
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 2 }),
      fc.integer({ min: 1, max: 2 }),
      fc.array(traitArb, { minLength: 4, maxLength: 4 }),
      injuriesArb,
      fc.array(fc.constantFrom(...STRATEGY_IDS), { minLength: 4, maxLength: 4 }),
      fc.constantFrom<'defeat' | 'escape' | 'capture' | 'protect'>('defeat', 'capture', 'escape', 'protect'),
      fc.constantFrom('seed-0', 'seed-1', 'seed-2', 'seed-7'),
      (allyCount, enemyCount, traits, injuries, strategyIds, objectiveKind, seed) => {
        const input = buildInput('hostile', objectiveKind, allyCount, enemyCount, traits, injuries, strategyIds, seed);
        const permutedContent: CombatContent = {
          arenas: [...input.content.arenas].reverse(),
          techniques: [...input.content.techniques].reverse(),
          strategies: [...input.content.strategies].reverse(),
        };
        const permuted: ResolveCombatInput = {
          ...input,
          allyIds: [...input.allyIds].reverse(),
          opponentIds: [...input.opponentIds].reverse(),
          characters: [...input.characters].reverse(),
          ordersByCharacterId: Object.fromEntries(Object.entries(input.ordersByCharacterId).reverse()),
          strategyIdByCharacterId: Object.fromEntries(Object.entries(input.strategyIdByCharacterId).reverse()),
          content: permutedContent,
        };
        expect(canonicalJson(resolved(permuted))).toBe(canonicalJson(resolved(input)));
      },
    ), { seed: 20261206, numRuns: 120 });
  });

  it('consumes no RNG when generated orders never strike', () => {
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 2 }),
      fc.integer({ min: 1, max: 2 }),
      fc.constantFrom('seed-0', 'seed-1', 'seed-2'),
      (allyCount, enemyCount, seed) => {
        const traits = Array.from({ length: 4 }, () => ({
          strength: 5000, agility: 5000, focus: 5000, vitality: 1000, energy: 1000, xp: 0,
        }));
        const input = buildInput('hostile', 'defeat', allyCount, enemyCount, traits, [], ['hold'], seed);
        const result = resolved(input);
        expect(result.rngAfter).toEqual(input.rng);
        expect(result.outcome).toBe('stalemate');
        expect(result.roundCount).toBe(8);
      },
    ), { seed: 20261207, numRuns: 20 });
  });

  it('keeps every participant alive when the mode is sparring', () => {
    fc.assert(fc.property(
      fc.array(traitArb, { minLength: 4, maxLength: 4 }),
      fc.array(fc.constantFrom(...STRATEGY_IDS), { minLength: 4, maxLength: 4 }),
      fc.constantFrom('seed-0', 'seed-1', 'seed-2'),
      (traits, strategyIds, seed) => {
        const input = buildInput('sparring', 'defeat', 2, 2, traits, [], strategyIds, seed);
        const result = resolved(input);
        expect(result.operations.deaths).toEqual([]);
        expect(result.operations.captures).toEqual([]);
        const resolvedEvent = result.events.at(-1);
        if (resolvedEvent?.type !== 'combat_encounter_resolved') throw new Error('missing resolved event');
        expect(resolvedEvent.payload.deadCharacterIds).toEqual([]);
        expect(resolvedEvent.payload.capturedCharacterIds).toEqual([]);
        for (const injury of result.operations.injuries) {
          expect(injury.level).toBe(1);
          expect(injury.recoveryMonths).toBe(2);
          expect(injury.cumulativeDamage).toBeLessThan(500);
        }
      },
    ), { seed: 20261208, numRuns: 60 });
  });

  it('returns INVALID_STATE instead of throwing when the skills record is missing or malformed', () => {
    fc.assert(fc.property(
      fc.constantFrom<unknown>(undefined, null, 5, 'skill_blade', [], [{ xp: -1 }]),
      (skills) => {
        const input = encounter({
          characters: [
            { ...character('ally_a'), skills } as unknown as CombatCharacter,
            character('enemy_a'),
          ],
          ordersByCharacterId: { ally_a: ATTACK },
          strategyIdByCharacterId: { enemy_a: 'hold' },
        });
        expect(() => resolveCombat(input)).not.toThrow();
        const result = resolveCombat(input);
        expect(result.status).toBe('rejected');
        if (result.status !== 'rejected') return;
        expect(result.code).toBe('INVALID_STATE');
      },
    ), { seed: 20261209, numRuns: 30 });
  });

  it('rejects any captivity exit month later than the encounter month', () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: 2_000 }),
      fc.integer({ min: 1, max: 24 }),
      (monthIndex, offset) => {
        const input = encounter({
          monthIndex,
          characters: [
            character('ally_a'),
            character('enemy_a', {
              health: health({ lastCaptivityExitMonthIndex: monthIndex + offset }),
            }),
          ],
          strategyIdByCharacterId: { ally_a: 'hold', enemy_a: 'hold' },
        });
        const result = resolveCombat(input);
        expect(result.status).toBe('rejected');
        if (result.status !== 'rejected') return;
        expect(result.code).toBe('INVALID_STATE');
      },
    ), { seed: 20261210, numRuns: 80 });
  });

  it('accepts null, past and current escape months and rejects future months atomically', () => {
    fc.assert(fc.property(
      fc.constantFrom('null', 'past', 'current', 'future'),
      fc.integer({ min: 0, max: 2_000 }),
      fc.integer({ min: 1, max: 24 }),
      (kind, monthIndex, offset) => {
        fc.pre(kind !== 'past' || monthIndex >= offset);
        const lastEscapeAttemptMonthIndex = kind === 'null'
          ? null
          : kind === 'past'
            ? monthIndex - offset
            : kind === 'current'
              ? monthIndex
              : monthIndex + offset;
        const input = encounter({
          monthIndex,
          characters: [
            character('ally_a', { health: health({ lastEscapeAttemptMonthIndex }) }),
            character('enemy_a'),
          ],
          strategyIdByCharacterId: { ally_a: 'hold', enemy_a: 'hold' },
        });
        const before = structuredClone(input);
        const result = resolveCombat(input);
        if (kind === 'future') {
          expect(result.status).toBe('rejected');
          if (result.status !== 'rejected') return;
          expect(result.code).toBe('INVALID_STATE');
          expect(result).not.toHaveProperty('rngAfter');
          expect(input).toEqual(before);
          return;
        }
        expect(result.status).toBe('resolved');
        if (result.status !== 'resolved') return;
        expect(input).toEqual(before);
        expect(result.rngAfter).toEqual(input.rng);
      },
    ), { seed: 20261215, numRuns: 120 });
  });

  it('never applies an injury to a character killed in the same encounter', () => {
    fc.assert(fc.property(
      fc.integer({ min: 250, max: 400 }),
      fc.constantFrom('seed-0', 'seed-1', 'seed-2', 'seed-3'),
      (vitality, seed) => {
        const input = encounter({
          seed,
          allyIds: ['ally_a', 'ally_b'],
          opponentIds: ['enemy_a', 'enemy_b'],
          characters: [
            character('ally_a', { attributes: SHARP }),
            character('ally_b', { attributes: SHARP }),
            character('enemy_a', { attributes: DULL, health: health({ vitality }) }),
            character('enemy_b', { attributes: DULL }),
          ],
          ordersByCharacterId: { ally_a: ATTACK, ally_b: FINISH_THEN_STRIKE },
          strategyIdByCharacterId: { enemy_a: 'hold', enemy_b: 'hold' },
        });
        const result = resolved(input);
        const resolvedEvent = result.events.at(-1);
        if (resolvedEvent?.type !== 'combat_encounter_resolved') throw new Error('missing resolved event');
        expect(resolvedEvent.payload.deadCharacterIds).toContain('enemy_a');
        expect(result.operations.injuries.map((injury) => injury.characterId)).not.toContain('enemy_a');
        expect(result.events.some((event) =>
          event.type === 'combat_injury_applied' && event.payload.characterId === 'enemy_a')).toBe(false);
      },
    ), { seed: 20261211, numRuns: 40 });
  });
});
