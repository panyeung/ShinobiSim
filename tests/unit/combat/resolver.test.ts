import { describe, expect, it } from 'vitest';

import { calculateMasteryBP } from '../../../src/simulation/characters/training';
import { RngStreams } from '../../../src/simulation/core/rng';
import { resolveCombat } from '../../../src/simulation/combat';
import type { CombatCharacter, CombatOrderRule, ResolveCombatInput, ResolveCombatResolved } from '../../../src/simulation/combat';
import {
  ARENA,
  ATTACK,
  FINISH_THEN_STRIKE,
  HOLD,
  PROVINCE,
  RESTRAIN_FIRST_STRIKE,
  RETREAT_THEN_GUARD,
  STRIKE_THEN_FINISH,
  STRIKE_THEN_RESTRAIN,
  arena,
  character,
  content,
  encounter,
  expectOperationsAndFinalHealth,
  expectSchemaValid,
  health,
  rule,
} from './fixtures';

const SHARP = { strength: 5000, agility: 10000, focus: 10000 };
const DULL = { strength: 0, agility: 0, focus: 0 };

function resolved(input: ResolveCombatInput): ResolveCombatResolved {
  const result = resolveCombat(input);
  if (result.status !== 'resolved') {
    throw new Error(`Expected resolution but got ${result.code}: ${result.detail}`);
  }
  return result;
}

function rejectedCode(input: ResolveCombatInput): string {
  const result = resolveCombat(input);
  if (result.status !== 'rejected') throw new Error('Expected a rejection');
  return result.code;
}

function roundActions(result: ResolveCombatResolved, roundIndex: number) {
  const round = result.events.find((event) =>
    event.type === 'combat_round_resolved' && event.payload.roundIndex === roundIndex);
  if (!round || round.type !== 'combat_round_resolved') throw new Error(`No round ${roundIndex}`);
  return round.payload.actions;
}

function sharp(id: string, overrides: Parameters<typeof character>[1] = {}) {
  return character(id, { attributes: SHARP, ...overrides });
}

describe('combat resolver eligibility boundary', () => {
  it('rejects malformed commands and ineligible roster states atomically', () => {
    const four = ['ally_a', 'ally_b', 'ally_c', 'ally_d'];
    const commandCases: ResolveCombatInput[] = [
      encounter({ allyIds: [], characters: [character('enemy_a')] }),
      encounter({ allyIds: four, characters: four.map((id) => character(id)).concat(character('enemy_a')) }),
      encounter({ allyIds: ['ally_a', 'ally_a'], characters: [character('ally_a'), character('enemy_a')] }),
      encounter({ allyIds: ['ally_a'], opponentIds: ['ally_a'], characters: [character('ally_a')] }),
      encounter({ actorId: 'ally_b', characters: [character('ally_a'), character('ally_b'), character('enemy_a')] }),
    ];
    const stateCases: ResolveCombatInput[] = [
      encounter({ characters: [character('ally_a', { status: 'deceased' }), character('enemy_a')] }),
      encounter({ characters: [character('ally_a', { health: health({ vitality: 0 }) }), character('enemy_a')] }),
      encounter({ characters: [character('ally_a', { health: health({ captivity: { captorCharacterId: 'enemy_a', capturedMonthIndex: 1 } }) }), character('enemy_a')] }),
      encounter({ characters: [character('ally_a', { locationId: 'province_b' }), character('enemy_a')] }),
      encounter({ characters: [character('ally_a', { activeActivityId: 'activity_a' }), character('enemy_a')] }),
    ];
    for (const input of commandCases) {
      const before = structuredClone(input);
      expect(rejectedCode(input)).toBe('INVALID_COMMAND');
      expect(input).toEqual(before);
    }
    for (const input of stateCases) {
      const before = structuredClone(input);
      expect(rejectedCode(input)).toBe('INVALID_STATE');
      expect(input).toEqual(before);
    }
  });

  it('rejects a missing skills record as INVALID_STATE instead of throwing', () => {
    const missing = { ...character('ally_a'), skills: undefined } as unknown as CombatCharacter;
    const input = encounter({
      characters: [missing, character('enemy_a')],
      ordersByCharacterId: { ally_a: ATTACK },
      strategyIdByCharacterId: { enemy_a: 'hold' },
    });
    const before = structuredClone(input);
    expect(rejectedCode(input)).toBe('INVALID_STATE');
    expect(input).toEqual(before);
  });

  it('rejects a captivity exit month later than the encounter month', () => {
    const input = encounter({
      monthIndex: 7,
      objective: { kind: 'capture', characterId: 'enemy_a' },
      characters: [
        sharp('ally_a'),
        character('enemy_a', { health: health({ vitality: 1, lastCaptivityExitMonthIndex: 8 }) }),
      ],
      ordersByCharacterId: { ally_a: STRIKE_THEN_RESTRAIN },
      strategyIdByCharacterId: { enemy_a: 'hold' },
    });
    expect(rejectedCode(input)).toBe('INVALID_STATE');
  });

  it('rejects an escape attempt month later than the encounter month without touching state or RNG', () => {
    const input = encounter({
      monthIndex: 7,
      objective: { kind: 'escape', characterId: 'ally_a' },
      characters: [
        character('ally_a', { health: health({ lastEscapeAttemptMonthIndex: 8 }) }),
        character('enemy_a'),
      ],
      ordersByCharacterId: { ally_a: RETREAT_THEN_GUARD },
      strategyIdByCharacterId: { enemy_a: 'hold' },
    });
    const before = structuredClone(input);
    const result = resolveCombat(input);
    expect(result.status).toBe('rejected');
    if (result.status !== 'rejected') return;
    expect(result.code).toBe('INVALID_STATE');
    expect(input).toEqual(before);
  });

  it('rejects invalid mode, objective, arena and roster content', () => {
    const base = content();
    expect(rejectedCode(encounter({ mode: 'sparring', objective: { kind: 'capture', characterId: 'enemy_a' } }))).toBe('INVALID_COMMAND');
    expect(rejectedCode(encounter({ objective: { kind: 'escape', characterId: 'enemy_a' } }))).toBe('INVALID_COMMAND');
    expect(rejectedCode(encounter({ objective: { kind: 'protect', characterId: 'enemy_a' } }))).toBe('INVALID_COMMAND');
    expect(rejectedCode(encounter({ objective: { kind: 'capture', characterId: 'ally_a' } }))).toBe('INVALID_COMMAND');
    expect(rejectedCode(encounter({ arenaId: 'arena_missing' }))).toBe('INVALID_COMMAND');
    expect(rejectedCode(encounter({
      content: content({ arenas: [arena({ provinceId: 'province_b' })] }),
    }))).toBe('INVALID_STATE');
    expect(rejectedCode(encounter({
      content: content({ techniques: base.techniques.filter((item) => item.techniqueId !== 'tech_basic') }),
      strategyIdByCharacterId: { ally_a: 'hold', enemy_a: 'hold' },
    }))).toBe('INVALID_COMMAND');
    expect(rejectedCode(encounter({
      objective: { kind: 'escape', characterId: 'ally_a' },
      content: content({ arenas: [arena({ exits: [{ exitId: 'main', open: false }] })] }),
    }))).toBe('INVALID_COMMAND');
  });

  it('requires a valid eight-rule list ending in the unconditional guard fallback', () => {
    expect(rejectedCode(encounter({
      ordersByCharacterId: { ally_a: Array.from({ length: 9 }, () => (HOLD[0]!)) },
    }))).toBe('INVALID_COMMAND');
    expect(rejectedCode(encounter({
      ordersByCharacterId: { ally_a: [rule({ kind: 'always' }, 'strike', 'tech_basic'), rule({ kind: 'exit_open' }, 'guard')] },
    }))).toBe('INVALID_COMMAND');
    expect(rejectedCode(encounter({
      ordersByCharacterId: { ally_a: [rule({ kind: 'always' }, 'strike')] },
    }))).toBe('INVALID_COMMAND');
    expect(rejectedCode(encounter({
      ordersByCharacterId: { ally_a: [rule({ kind: 'always' }, 'strike', 'tech_missing'), HOLD[0]!] },
    }))).toBe('INVALID_COMMAND');
    expect(rejectedCode(encounter({
      strategyIdByCharacterId: { ally_a: 'hold' },
    }))).toBe('INVALID_COMMAND');
  });

  it('does not mutate the input and consumes no RNG when every character guards', () => {
    const input = encounter();
    const before = structuredClone(input);
    const result = resolved(input);
    expect(input).toEqual(before);
    expect(result.rngAfter).toEqual(input.rng);
    expect(result.events).toHaveLength(10);
  });

  it('accepts a legal 3v3 encounter with schema-valid bounded events', () => {
    const allyIds = ['ally_a', 'ally_b', 'ally_c'];
    const opponentIds = ['enemy_a', 'enemy_b', 'enemy_c'];
    const input = encounter({ allyIds, opponentIds });
    const before = structuredClone(input);
    const result = resolved(input);
    const started = result.events[0];
    if (started?.type !== 'combat_encounter_started') throw new Error('missing started event');
    expect(started.payload.allyIds).toEqual(allyIds);
    expect(started.payload.opponentIds).toEqual(opponentIds);
    expect(result.roundCount).toBe(8);
    expect(result.outcome).toBe('stalemate');
    expect(input).toEqual(before);
    expectSchemaValid(result.events, input.monthIndex);
  });
});

describe('combat resolver turn order and distance', () => {
  it('orders the round by effective agility descending, then stable character ID', () => {
    const input = encounter({
      allyIds: ['ally_a', 'ally_b'],
      characters: [
        character('ally_a', { attributes: { strength: 5000, agility: 6000, focus: 5000 }, health: health({
          injuries: [{ area: 'leg', level: 3, remainingRecoveryMonths: 8 }],
        }) }),
        character('ally_b', { attributes: { strength: 5000, agility: 5000, focus: 5000 } }),
        character('enemy_a'),
      ],
      strategyIdByCharacterId: { ally_a: 'hold', ally_b: 'hold', enemy_a: 'hold' },
    });
    const result = resolved(input);
    expect(roundActions(result, 1).map((action) => action.actorId)).toEqual(['ally_b', 'enemy_a', 'ally_a']);
  });

  it('starts every pair at the arena distance and advances only one step for one pair', () => {
    const input = encounter({
      characters: [sharp('ally_a'), character('enemy_a', { attributes: DULL })],
      strategyIdByCharacterId: { ally_a: 'advance', enemy_a: 'hold' },
    });
    const result = resolved(input);
    const first = roundActions(result, 1);
    expect(first[0]).toMatchObject({ actorId: 'ally_a', actionId: 'advance', distanceAfter: 'close' });
    const second = roundActions(result, 2);
    expect(second[0]).toMatchObject({ actorId: 'ally_a', actionId: 'strike', techniqueId: 'tech_basic', distanceAfter: null });
  });
});

describe('combat resolver orders and action legality', () => {
  it('executes the first condition that holds with a usable action and skips unusable ones', () => {
    const input = encounter({
      characters: [
        sharp('ally_a', { health: health({ energy: 0 }) }),
        character('enemy_a', { attributes: DULL }),
      ],
      ordersByCharacterId: {
        ally_a: [
          rule({ kind: 'energy_below', thresholdBP: 10_000 }, 'strike', 'tech_heavy'),
          rule({ kind: 'always' }, 'strike', 'tech_basic'),
          HOLD[0]!,
        ],
      },
      strategyIdByCharacterId: { enemy_a: 'hold' },
    });
    const result = resolved(input);
    expect(roundActions(result, 1)[0]).toMatchObject({ actionId: 'strike', techniqueId: 'tech_basic' });
  });

  it('accepts eight ordered rules and runs the first available one before the guard fallback', () => {
    const eight = [
      rule({ kind: 'always' }, 'strike', 'tech_heavy'),
      rule({ kind: 'always' }, 'assist'),
      rule({ kind: 'always' }, 'restrain'),
      rule({ kind: 'always' }, 'finish'),
      rule({ kind: 'always' }, 'retreat'),
      rule({ kind: 'always' }, 'feint'),
      rule({ kind: 'always' }, 'advance'),
      rule({ kind: 'always' }, 'guard'),
    ] satisfies CombatOrderRule[];
    const input = encounter({
      characters: [
        character('ally_a', { health: health({ energy: 0 }) }),
        character('enemy_a', { attributes: DULL }),
      ],
      ordersByCharacterId: { ally_a: eight },
      strategyIdByCharacterId: { enemy_a: 'hold' },
    });
    const result = resolved(input);
    expect(roundActions(result, 1).find((action) => action.actorId === 'ally_a')).toMatchObject({
      actionId: 'feint',
      targetId: 'enemy_a',
    });
  });

  it('maps thresholds to basis points and compares strictly below', () => {
    const equal = encounter({
      characters: [sharp('ally_a', { health: health({ energy: 500 }) }), character('enemy_a', { attributes: DULL })],
      ordersByCharacterId: {
        ally_a: [rule({ kind: 'energy_below', thresholdBP: 5000 }, 'strike', 'tech_basic'), HOLD[0]!],
      },
      strategyIdByCharacterId: { enemy_a: 'hold' },
    });
    expect(roundActions(resolved(equal), 1)[0]).toMatchObject({ actionId: 'guard' });
    const below = encounter({
      characters: [sharp('ally_a', { health: health({ energy: 500 }) }), character('enemy_a', { attributes: DULL })],
      ordersByCharacterId: {
        ally_a: [rule({ kind: 'energy_below', thresholdBP: 5001 }, 'strike', 'tech_basic'), HOLD[0]!],
      },
      strategyIdByCharacterId: { enemy_a: 'hold' },
    });
    expect(roundActions(resolved(below), 1)[0]).toMatchObject({ actionId: 'strike' });
  });

  it('applies guard to the first incoming attack in that round only', () => {
    const guarder = character('enemy_a', {
      attributes: { strength: 5000, agility: 10000, focus: 0 },
    });
    const attacker = character('ally_a', {
      attributes: { strength: 5000, agility: 9000, focus: 10000 },
    });
    const input = encounter({
      characters: [attacker, guarder],
      strategyIdByCharacterId: { ally_a: 'attack', enemy_a: 'hold' },
    });
    const result = resolved(input);
    const first = roundActions(result, 1).find((action) => action.actorId === 'ally_a')!;
    const baseDamage = 200 + Math.floor(5000 / 100) + Math.floor(calculateMasteryBP(1000) / 100);
    expect(first.hit).toBe(true);
    expect(first.damage).toBe(baseDamage - 75);
    const second = roundActions(result, 2).find((action) => action.actorId === 'ally_a')!;
    expect(second.damage).toBe(baseDamage - 75);
  });

  it('exposes a feinted target until the end of that round only', () => {
    const input = encounter({
      allyIds: ['ally_a', 'ally_b'],
      characters: [
        character('ally_a', { attributes: { strength: 5000, agility: 10000, focus: 5000 }, health: health({ vitality: 1 }) }),
        character('ally_b', { attributes: { strength: 5000, agility: 9000, focus: 10000 } }),
        character('enemy_a', { attributes: { strength: 10000, agility: 10000, focus: 10000 } }),
      ],
      ordersByCharacterId: {
        ally_a: [rule({ kind: 'always' }, 'feint'), HOLD[0]!],
        ally_b: [rule({ kind: 'target_exposed' }, 'strike', 'tech_heavy'), HOLD[0]!],
      },
      strategyIdByCharacterId: { enemy_a: 'attack' },
      seed: 'seed-7',
    });
    const result = resolved(input);
    expect(roundActions(result, 1).map((action) => `${action.actorId}:${action.actionId}`))
      .toEqual(['ally_a:feint', 'enemy_a:strike', 'ally_b:strike']);
    expect(roundActions(result, 2).find((action) => action.actorId === 'ally_b')).toMatchObject({ actionId: 'guard' });
  });

  it('assists a living incapacitated ally for 100 energy and lets it act later in the round', () => {
    const input = encounter({
      allyIds: ['ally_a', 'ally_b'],
      characters: [
        character('ally_a', { attributes: { strength: 5000, agility: 5000, focus: 5000 } }),
        character('ally_b', { attributes: DULL, health: health({ vitality: 1 }) }),
        sharp('enemy_a'),
      ],
      ordersByCharacterId: {
        ally_a: [rule({ kind: 'ally_incapacitated' }, 'assist'), HOLD[0]!],
        ally_b: [rule({ kind: 'always' }, 'strike', 'tech_basic'), HOLD[0]!],
      },
      strategyIdByCharacterId: { enemy_a: 'attack' },
    });
    const result = resolved(input);
    const actions = roundActions(result, 1);
    expect(actions.map((action) => action.actorId)).toEqual(['enemy_a', 'ally_a', 'ally_b']);
    expect(actions[1]).toMatchObject({
      actorId: 'ally_a', actionId: 'assist', targetId: 'ally_b', energyAfter: 900, targetVitalityAfter: 1,
    });
    expect(actions[2]).toMatchObject({ actorId: 'ally_b', actionId: 'strike' });
  });

  it('restrains only a living incapacitated enemy, deterministically and with the encounter province', () => {
    const input = encounter({
      objective: { kind: 'capture', characterId: 'enemy_a' },
      characters: [sharp('ally_a'), character('enemy_a', { health: health({ vitality: 1 }) })],
      ordersByCharacterId: { ally_a: STRIKE_THEN_RESTRAIN },
      strategyIdByCharacterId: { enemy_a: 'hold' },
    });
    const result = resolved(input);
    expect(result.outcome).toBe('objective_succeeded');
    expect(result.roundCount).toBe(2);
    const capture = result.events.find((event) => event.type === 'combat_capture_created');
    expect(capture).toMatchObject({
      type: 'combat_capture_created',
      payload: {
        encounterId: result.encounterId,
        provinceId: PROVINCE,
        captorCharacterId: 'ally_a',
        captiveCharacterId: 'enemy_a',
        capturedMonthIndex: 7,
      },
    });
    expect(result.operations.captures).toEqual([
      { provinceId: PROVINCE, captorCharacterId: 'ally_a', captiveCharacterId: 'enemy_a', capturedMonthIndex: 7 },
    ]);
    const expected = RngStreams.fromSnapshot(input.rng);
    expected.nextInt('combat.actions', 10_000);
    expect(result.rngAfter).toEqual(expected.snapshot());
    expect(roundActions(result, 2)[0]).toMatchObject({ actionId: 'restrain', hit: null, damage: 0 });
  });

  it('finishes only a living incapacitated enemy and never in sparring', () => {
    const roster = {
      allyIds: ['ally_a', 'ally_b'],
      opponentIds: ['enemy_a', 'enemy_b'],
      characters: [
        sharp('ally_a'),
        sharp('ally_b'),
        character('enemy_a', { attributes: DULL, health: health({ vitality: 1 }) }),
        character('enemy_b', { attributes: DULL, health: health({ vitality: 1 }) }),
      ],
      ordersByCharacterId: { ally_a: ATTACK, ally_b: FINISH_THEN_STRIKE },
      strategyIdByCharacterId: { enemy_a: 'hold', enemy_b: 'hold' } as const,
    };
    const hostile = resolved(encounter(roster));
    expect(hostile.operations.deaths).toEqual([{ characterId: 'enemy_a', cause: 'combat' }]);
    expect(hostile.events.find((event) => event.type === 'combat_encounter_resolved')).toMatchObject({
      payload: { deadCharacterIds: ['enemy_a'], outcome: 'objective_succeeded' },
    });

    const sparring = resolved(encounter({ ...roster, mode: 'sparring' }));
    expect(sparring.operations.deaths).toEqual([]);
    expect(sparring.events.find((event) => event.type === 'combat_encounter_resolved')).toMatchObject({
      payload: { deadCharacterIds: [], outcome: 'objective_succeeded' },
    });
  });

  it('releases captives when their captor is captured or dies', () => {
    const capturedCaptor = resolved(encounter({
      objective: { kind: 'capture', characterId: 'enemy_a' },
      characters: [sharp('ally_a'), character('enemy_a', { health: health({ vitality: 1 }) })],
      ordersByCharacterId: { ally_a: STRIKE_THEN_RESTRAIN },
      strategyIdByCharacterId: { enemy_a: 'hold' },
      existingCaptivesByCaptorId: { enemy_a: ['captive_x'] },
    }));
    expect(capturedCaptor.operations.releases).toEqual([
      { captiveCharacterId: 'captive_x', captorCharacterId: 'enemy_a', reason: 'captor_captured' },
    ]);

    const deadCaptor = resolved(encounter({
      objective: { kind: 'capture', characterId: 'enemy_a' },
      characters: [sharp('ally_a'), character('enemy_a', { health: health({ vitality: 1 }) })],
      ordersByCharacterId: { ally_a: STRIKE_THEN_FINISH },
      strategyIdByCharacterId: { enemy_a: 'hold' },
      existingCaptivesByCaptorId: { enemy_a: ['captive_x'] },
    }));
    expect(deadCaptor.operations.releases).toEqual([
      { captiveCharacterId: 'captive_x', captorCharacterId: 'enemy_a', reason: 'captor_died' },
    ]);
  });
});

describe('combat resolver outcomes', () => {
  it('succeeds at defeat when every opponent is incapacitated and fails when every ally is', () => {
    const success = resolved(encounter({
      characters: [sharp('ally_a'), character('enemy_a', { attributes: DULL })],
      strategyIdByCharacterId: { ally_a: 'attack', enemy_a: 'hold' },
    }));
    expect(success.outcome).toBe('objective_succeeded');
    expect(success.roundCount).toBe(4);

    const failure = resolved(encounter({
      characters: [character('ally_a', { attributes: DULL, health: health({ vitality: 1 }) }), sharp('enemy_a')],
      strategyIdByCharacterId: { ally_a: 'hold', enemy_a: 'attack' },
    }));
    expect(failure.outcome).toBe('objective_failed');
    expect(failure.roundCount).toBe(1);
  });

  it('requires the capture target to be restrained and fails if it dies first', () => {
    const success = resolved(encounter({
      objective: { kind: 'capture', characterId: 'enemy_a' },
      characters: [sharp('ally_a'), character('enemy_a', { attributes: DULL })],
      ordersByCharacterId: { ally_a: STRIKE_THEN_RESTRAIN },
      strategyIdByCharacterId: { enemy_a: 'hold' },
    }));
    expect(success.outcome).toBe('objective_succeeded');
    expect(success.roundCount).toBe(5);

    const deathFirst = resolved(encounter({
      objective: { kind: 'capture', characterId: 'enemy_a' },
      characters: [sharp('ally_a'), character('enemy_a', { health: health({ vitality: 1 }) })],
      ordersByCharacterId: { ally_a: STRIKE_THEN_FINISH },
      strategyIdByCharacterId: { enemy_a: 'hold' },
    }));
    expect(deathFirst.outcome).toBe('objective_failed');
    expect(deathFirst.operations.deaths).toEqual([{ characterId: 'enemy_a', cause: 'combat' }]);
  });

  it('reaches the five-capture maximum in a legal 3v3 where one captor stays free', () => {
    const ids = ['ally_a', 'ally_b', 'ally_c', 'enemy_a', 'enemy_b', 'enemy_c'];
    const vitality: Record<string, number> = {
      ally_a: 100, ally_b: 100, ally_c: 1_000,
      enemy_a: 100, enemy_b: 100, enemy_c: 100,
    };
    const agility: Record<string, number> = {
      enemy_a: 10_000, ally_a: 9_500, enemy_b: 9_000,
      ally_b: 8_500, enemy_c: 8_000, ally_c: 7_500,
    };
    const focus: Record<string, number> = {
      ally_a: 0, ally_b: 0, ally_c: 10_000,
      enemy_a: 10_000, enemy_b: 10_000, enemy_c: 0,
    };
    const input = encounter({
      seed: 's0',
      allyIds: ['ally_a', 'ally_b', 'ally_c'],
      opponentIds: ['enemy_a', 'enemy_b', 'enemy_c'],
      objective: { kind: 'capture', characterId: 'enemy_c' },
      characters: ids.map((id) => character(id, {
        attributes: { strength: 5000, agility: agility[id]!, focus: focus[id]! },
        skills: { skill_blade: { xp: 1000 } },
        health: health({ vitality: vitality[id]! }),
      })),
      ordersByCharacterId: Object.fromEntries(ids.map((id) => [id, RESTRAIN_FIRST_STRIKE])),
      strategyIdByCharacterId: Object.fromEntries(ids.map((id) => [id, 'hold' as const])),
    });
    const result = resolved(input);
    expectSchemaValid(result.events, input.monthIndex);
    expect(result.outcome).toBe('objective_succeeded');
    expect(result.operations.deaths).toEqual([]);
    expect(result.operations.captures).toHaveLength(5);
    const capturedIds = result.operations.captures.map((capture) => capture.captiveCharacterId);
    expect(new Set(capturedIds).size).toBe(5);
    const resolvedEvent = result.events.at(-1);
    if (resolvedEvent?.type !== 'combat_encounter_resolved') throw new Error('missing resolved event');
    expect(resolvedEvent.payload.capturedCharacterIds).toEqual([
      'ally_a', 'ally_b', 'enemy_a', 'enemy_b', 'enemy_c',
    ]);

    const finalHealth = expectOperationsAndFinalHealth(input, result);
    expect(finalHealth.size).toBe(6);
    for (const capture of result.operations.captures) {
      expect(capture.capturedMonthIndex).toBe(input.monthIndex);
      expect(capture.provinceId).toBe(PROVINCE);
      expect(capture.captorCharacterId).not.toBe(capture.captiveCharacterId);
    }
    const captorIds = new Set(result.operations.captures.map((capture) => capture.captorCharacterId));
    expect(captorIds.size).toBeLessThanOrEqual(5);
  });

  it('fails protect when the protectee dies and succeeds when all opponents are out', () => {
    const failure = resolved(encounter({
      allyIds: ['ally_a', 'ally_b'],
      objective: { kind: 'protect', characterId: 'ally_b' },
      characters: [
        character('ally_a'),
        character('ally_b', { attributes: DULL, health: health({ vitality: 1 }) }),
        sharp('enemy_a'),
      ],
      ordersByCharacterId: { ally_a: HOLD, ally_b: HOLD },
      strategyIdByCharacterId: { enemy_a: 'finish' },
    }));
    expect(failure.outcome).toBe('objective_failed');
    expect(failure.operations.deaths).toEqual([{ characterId: 'ally_b', cause: 'combat' }]);

    const success = resolved(encounter({
      objective: { kind: 'protect', characterId: 'ally_a' },
      characters: [sharp('ally_a'), character('enemy_a', { attributes: DULL })],
      strategyIdByCharacterId: { ally_a: 'attack', enemy_a: 'hold' },
    }));
    expect(success.outcome).toBe('objective_succeeded');
  });

  it('succeeds escape only through the designated character retreat and fails if it is disabled first', () => {
    const success = resolved(encounter({
      objective: { kind: 'escape', characterId: 'ally_a' },
      strategyIdByCharacterId: { ally_a: 'retreat', enemy_a: 'hold' },
    }));
    expect(success.outcome).toBe('objective_succeeded');
    expect(success.roundCount).toBe(1);
    expect(success.operations.escapes).toEqual([{ characterId: 'ally_a', provinceId: PROVINCE }]);

    const failure = resolved(encounter({
      objective: { kind: 'escape', characterId: 'ally_a' },
      characters: [character('ally_a', { attributes: DULL, health: health({ vitality: 1 }) }), sharp('enemy_a')],
      strategyIdByCharacterId: { ally_a: 'retreat', enemy_a: 'attack' },
    }));
    expect(failure.outcome).toBe('objective_failed');
    expect(failure.roundCount).toBe(1);
  });

  it('treats retreat as unavailable unless the objective is a legal escape with an open exit', () => {
    const noObjective = resolved(encounter({
      characters: [sharp('ally_a'), character('enemy_a', { attributes: DULL })],
      strategyIdByCharacterId: { ally_a: 'retreat', enemy_a: 'hold' },
    }));
    expect(noObjective.outcome).toBe('stalemate');
    expect(noObjective.roundCount).toBe(8);
    expect(roundActions(noObjective, 1)[0]).toMatchObject({ actionId: 'guard' });
  });

  it('ends at round eight with a stalemate when neither side resolves', () => {
    const result = resolved(encounter());
    expect(result.outcome).toBe('stalemate');
    expect(result.roundCount).toBe(8);
    expect(result.events.filter((event) => event.type === 'combat_round_resolved')).toHaveLength(8);
    expect(result.events.find((event) => event.type === 'combat_encounter_resolved')).toMatchObject({
      payload: { roundCount: 8, outcome: 'stalemate' },
    });
  });
});

describe('combat resolver damage, injuries and events', () => {
  it('applies the mastery conversion and damage bounds to strikes', () => {
    const unskilled = resolved(encounter({
      characters: [
        character('ally_a', { attributes: { strength: 0, agility: 10000, focus: 10000 }, skills: {} }),
        character('enemy_a', { attributes: DULL }),
      ],
      strategyIdByCharacterId: { ally_a: 'attack', enemy_a: 'hold' },
    }));
    const skilled = resolved(encounter({
      characters: [
        character('ally_a', {
          attributes: { strength: 0, agility: 10000, focus: 10000 },
          skills: { skill_blade: { xp: 1000 } },
        }),
        character('enemy_a', { attributes: DULL }),
      ],
      strategyIdByCharacterId: { ally_a: 'attack', enemy_a: 'hold' },
    }));
    expect(roundActions(unskilled, 1)[0]!.damage).toBe(200);
    expect(roundActions(skilled, 1)[0]!.damage).toBe(250);
  });

  it('records one injury per character at the cumulative 250/500/750 level', () => {
    const level3 = resolved(encounter({
      characters: [sharp('ally_a'), character('enemy_a', { attributes: DULL })],
      strategyIdByCharacterId: { ally_a: 'attack', enemy_a: 'hold' },
    }));
    expect(level3.operations.injuries).toEqual([
      { characterId: 'enemy_a', area: 'torso', level: 3, recoveryMonths: 8, cumulativeDamage: 1_000 },
    ]);

    const level2 = resolved(encounter({
      objective: { kind: 'escape', characterId: 'ally_a' },
      characters: [
        character('ally_a', { attributes: DULL, health: health({ vitality: 251 }) }),
        character('enemy_a', { attributes: { strength: 10000, agility: 10000, focus: 10000 }, skills: { skill_blade: { xp: 9000 } } }),
      ],
      strategyIdByCharacterId: { ally_a: 'hold', enemy_a: 'attack' },
    }));
    expect(level2.operations.injuries).toEqual([
      { characterId: 'ally_a', area: 'torso', level: 2, recoveryMonths: 4, cumulativeDamage: 500 },
    ]);

    const level1 = resolved(encounter({
      objective: { kind: 'escape', characterId: 'ally_a' },
      characters: [
        character('ally_a', { attributes: DULL, health: health({ vitality: 251 }) }),
        sharp('enemy_a'),
      ],
      strategyIdByCharacterId: { ally_a: 'hold', enemy_a: 'attack' },
    }));
    expect(level1.operations.injuries).toEqual([
      { characterId: 'ally_a', area: 'torso', level: 2, recoveryMonths: 4, cumulativeDamage: 500 },
    ]);
  });

  it('never applies an injury to a character killed in the same encounter', () => {
    const result = resolved(encounter({
      allyIds: ['ally_a', 'ally_b'],
      opponentIds: ['enemy_a', 'enemy_b'],
      characters: [
        sharp('ally_a'),
        sharp('ally_b'),
        character('enemy_a', { attributes: DULL, health: health({ vitality: 300 }) }),
        character('enemy_b', { attributes: DULL }),
      ],
      ordersByCharacterId: { ally_a: ATTACK, ally_b: FINISH_THEN_STRIKE },
      strategyIdByCharacterId: { enemy_a: 'hold', enemy_b: 'hold' },
    }));
    const resolvedEvent = result.events.find((event) => event.type === 'combat_encounter_resolved');
    if (resolvedEvent?.type !== 'combat_encounter_resolved') throw new Error('missing resolved event');
    expect(resolvedEvent.payload.deadCharacterIds).toContain('enemy_a');
    expect(result.operations.injuries.map((injury) => injury.characterId)).not.toContain('enemy_a');
    expect(result.events.some((event) =>
      event.type === 'combat_injury_applied' && event.payload.characterId === 'enemy_a')).toBe(false);
  });

  it('uses the first action area when the largest single hits tie', () => {
    const result = resolved(encounter({
      allyIds: ['ally_a', 'ally_b'],
      opponentIds: ['enemy_a', 'enemy_b'],
      objective: { kind: 'escape', characterId: 'ally_a' },
      characters: [
        character('ally_a', { attributes: DULL, health: health({ vitality: 251 }) }),
        character('ally_b', { attributes: DULL }),
        sharp('enemy_a'),
        sharp('enemy_b'),
      ],
      ordersByCharacterId: {
        ally_a: HOLD,
        ally_b: HOLD,
        enemy_a: [rule({ kind: 'always' }, 'strike', 'tech_heavy'), HOLD[0]!],
        enemy_b: ATTACK,
      },
    }));
    expect(result.operations.injuries[0]).toMatchObject({ characterId: 'ally_a', area: 'head', level: 2 });
  });

  it('caps sparring injuries at level one and never kills or captures', () => {
    const result = resolved(encounter({
      mode: 'sparring',
      characters: [sharp('ally_a'), character('enemy_a', { attributes: DULL })],
      strategyIdByCharacterId: { ally_a: 'attack', enemy_a: 'hold' },
    }));
    const resolvedEvent = result.events.find((event) => event.type === 'combat_encounter_resolved');
    expect(resolvedEvent).toMatchObject({
      payload: { outcome: 'objective_succeeded', capturedCharacterIds: [], deadCharacterIds: [], escapedCharacterIds: [] },
    });
    expect(result.operations.injuries).toEqual([
      { characterId: 'enemy_a', area: 'torso', level: 1, recoveryMonths: 2, cumulativeDamage: 499 },
    ]);
  });

  it('produces schema-valid event drafts in deterministic order and sorted result lists', () => {
    const input = encounter({
      allyIds: ['ally_a', 'ally_b'],
      characters: [
        sharp('ally_a'),
        sharp('ally_b'),
        character('enemy_a', { attributes: DULL }),
        character('enemy_b', { attributes: DULL }),
      ],
      ordersByCharacterId: { ally_a: STRIKE_THEN_RESTRAIN, ally_b: STRIKE_THEN_FINISH },
      strategyIdByCharacterId: { enemy_a: 'hold', enemy_b: 'hold' },
    });
    const result = resolved(input);
    expectSchemaValid(result.events, input.monthIndex);
    expect(result.events[0]?.type).toBe('combat_encounter_started');
    expect(result.events.at(-1)?.type).toBe('combat_encounter_resolved');
    const resolvedEvent = result.events.at(-1);
    if (resolvedEvent?.type !== 'combat_encounter_resolved') throw new Error('missing resolved event');
    expect(resolvedEvent.payload.capturedCharacterIds).toEqual([...resolvedEvent.payload.capturedCharacterIds].sort());
    expect(new Set(resolvedEvent.payload.capturedCharacterIds).size).toBe(resolvedEvent.payload.capturedCharacterIds.length);
  });

  it('is reproducible for the same seed and can diverge across seeds', () => {
    const input = encounter({
      characters: [sharp('ally_a'), character('enemy_a', { attributes: DULL })],
      strategyIdByCharacterId: { ally_a: 'attack', enemy_a: 'hold' },
    });
    const first = resolved(input);
    const second = resolved(input);
    expect(second).toEqual(first);

    const divergent = resolved({ ...input, rng: encounter({ seed: 'seed-4' }).rng });
    expect(divergent).not.toEqual(first);
  });
});

describe('combat resolver initialization event', () => {
  it('records the objective and canonical rosters on the started event', () => {
    const input = encounter({
      objective: { kind: 'capture', characterId: 'enemy_a' },
      allyIds: ['ally_a', 'ally_b'],
      characters: [sharp('ally_a'), sharp('ally_b'), character('enemy_a', { attributes: DULL })],
      ordersByCharacterId: { ally_a: STRIKE_THEN_RESTRAIN, ally_b: HOLD },
      strategyIdByCharacterId: { enemy_a: 'hold' },
    });
    const result = resolved(input);
    expect(result.events[0]).toMatchObject({
      type: 'combat_encounter_started',
      payload: {
        encounterId: result.encounterId,
        provinceId: PROVINCE,
        arenaId: ARENA,
        mode: 'hostile',
        objectiveKind: 'capture',
        objectiveCharacterId: 'enemy_a',
        allyIds: ['ally_a', 'ally_b'],
        opponentIds: ['enemy_a'],
        initialDistance: 'middle',
      },
    });
    expect(result.encounterId).toMatch(/^encounter_[0-9a-f]{12}$/);
  });
});
