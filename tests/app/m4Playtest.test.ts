import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { createM4Registry } from '../../src/simulation/core/m4Content';
import { m4CommandSchema } from '../../src/simulation/core/m4Commands';
import { createM4World } from '../../src/persistence/m4Migration';
import { buildM4CombatCommand } from '../../src/app/m4Playtest';

const registry = createM4Registry();

function testState() {
  return createM4World({ seed: 'm4-ui-command', registry });
}

function commandFor(
  state: ReturnType<typeof testState>,
  allyIds: readonly string[],
  opponentIds: readonly string[],
) {
  const actorId = state.politics.controlledCharacterId!;
  const parsed = m4CommandSchema.parse(buildM4CombatCommand({
    state,
    commandId: 'cmd_m4_ui_test',
    allyIds,
    opponentIds,
    mode: 'hostile',
    objective: { kind: 'protect', characterId: actorId },
    rule: {
      condition: { kind: 'energy_below', thresholdBP: 4_000 },
      actionId: 'strike',
    },
  }));
  if (parsed.kind !== 'start_combat') throw new Error('builder must produce start_combat');
  return parsed;
}

describe('M4 playtest command builder', () => {
  it('creates a canonical duel command with a keyboard-configured strategy and guard fallback', () => {
    const state = testState();
    const controlled = state.politics.controlledCharacterId!;
    const others = state.characters.map(({ characterId }) => characterId).filter((id) => id !== controlled);
    const ally = [controlled];
    const opponents = [others[0]!];
    const command = commandFor(state, ally, opponents);

    expect(command.kind).toBe('start_combat');
    expect(command.actorId).toBe(controlled);
    expect(command.payload.allyIds).toEqual(ally);
    expect(command.payload.opponentIds).toEqual(opponents);
    expect(command.payload.ordersByCharacterId[controlled]).toEqual([
      { condition: { kind: 'energy_below', thresholdBP: 4_000 }, actionId: 'strike', techniqueId: 'shinobi-m4:technique-basic-strike' },
      { condition: { kind: 'always' }, actionId: 'guard', techniqueId: null },
    ]);
  });

  it('sorts selectable duel and squad teams independent of selection order', () => {
    const state = testState();
    const ids = state.characters.map(({ characterId }) => characterId).sort();
    const controlled = state.politics.controlledCharacterId!;
    const allies = [controlled, ...ids.filter((id) => id !== controlled).slice(0, 2)];
    const opponents = ids.filter((id) => !allies.includes(id)).slice(0, 3);
    const expectedAllies = [...allies].sort();
    const expectedOpponents = [...opponents].sort();

    fc.assert(fc.property(fc.boolean(), (reverse) => {
      const command = commandFor(
        state,
        reverse ? [...allies].reverse() : allies,
        reverse ? [...opponents].reverse() : opponents,
      );
      expect(command.payload.allyIds).toEqual(expectedAllies);
      expect(command.payload.opponentIds).toEqual(expectedOpponents);
    }), { numRuns: 8 });
  });
});
