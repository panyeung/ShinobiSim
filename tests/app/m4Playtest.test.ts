import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { createM4Registry, M4_CONTENT_PACK } from '../../src/simulation/core/m4Content';
import { m4CommandSchema } from '../../src/simulation/core/m4Commands';
import { createM4World } from '../../src/persistence/m4Migration';
import { buildM4CaptivityCommand, buildM4CombatCommand, canReleaseM4Captive } from '../../src/app/m4Playtest';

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
  it('builds strict player escape and authorized release commands for the selected captive', () => {
    const state = testState();
    const actorId = state.politics.controlledCharacterId!;
    const captiveId = state.characters.find(({ characterId }) => characterId !== actorId)!.characterId;

    const escape = buildM4CaptivityCommand({ state, commandId: 'cmd_m4_ui_escape', kind: 'attempt_escape', captiveCharacterId: actorId });
    expect(escape).toEqual({
      commandId: 'cmd_m4_ui_escape', actorId, expectedRevision: state.revision,
      kind: 'attempt_escape', payload: { captiveCharacterId: actorId },
    });
    state.politics.controlledCharacterId = captiveId;
    const release = buildM4CaptivityCommand({ state, commandId: 'cmd_m4_ui_release', kind: 'release_captive', captiveCharacterId: actorId });
    expect(release).toEqual({
      commandId: 'cmd_m4_ui_release', actorId: captiveId, expectedRevision: state.revision,
      kind: 'release_captive', payload: { captiveCharacterId: actorId },
    });
    expect(m4CommandSchema.parse(escape)).toEqual(escape);
    expect(m4CommandSchema.parse(release)).toEqual(release);
  });

  it('allows release only for a co-located captor or combat authority', () => {
    const state = testState();
    const controllerId = state.politics.controlledCharacterId!;
    const [captive, captor] = state.characters.filter(({ characterId }) => characterId !== controllerId);
    if (!captive || !captor) throw new Error('expected a fresh M4 roster');
    const controller = state.characters.find(({ characterId }) => characterId === controllerId)!;
    const overlay = M4_CONTENT_PACK.definitions.find((entry) => entry.kind === 'm4_office_authority'
      && (entry.data as { officeId: string }).officeId === state.politics.offices.find(({ holderId }) => holderId === controllerId)?.officeId);
    if (!overlay || overlay.kind !== 'm4_office_authority') throw new Error('controlled office has no M4 authority overlay');
    const combatProvinceId = (overlay.data as { combatProvinceId: string }).combatProvinceId;
    captive.locationId = controller.locationId;
    captor.locationId = controller.locationId;
    state.healthByCharacterId[captive.characterId]!.captivity = {
      captorCharacterId: captor.characterId,
      capturedMonthIndex: state.clock.monthIndex,
    };
    expect(canReleaseM4Captive(state, captive.characterId)).toBe(true);
    state.politics.controlledCharacterId = captor.characterId;
    expect(canReleaseM4Captive(state, captive.characterId)).toBe(true);
    state.politics.controlledCharacterId = controllerId;
    controller.locationId = 'shinobi-m1:location-river-crossing';
    expect(canReleaseM4Captive(state, captive.characterId)).toBe(false);
    controller.locationId = combatProvinceId;
    captive.locationId = combatProvinceId;
    expect(canReleaseM4Captive(state, captive.characterId)).toBe(true);
  });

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
