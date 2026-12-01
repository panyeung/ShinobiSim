import { describe, expect, it } from 'vitest';

import { executeCommand, type CommandOutcome } from '../../src/simulation/core/engine';
import { assertWorldInvariants } from '../../src/simulation/core/invariants';
import {
  CORE_CONTENT_PACKS,
  ContentRegistry,
  type ContentPack,
} from '../../src/simulation/core/registry';
import { createWorld } from '../../src/simulation/core/state';
import { M2_RULES_BASELINE } from '../../src/simulation/core/m2Rules';
import type { WorldEvent, WorldState } from '../../src/simulation/core/types';

const LOCATION_HOME = 'm2generation:location-home';
const LOCATION_EAST = 'm2generation:location-east';
const SKILL = 'm2generation:academy';
const TRAIN_GOAL = 'm2generation:goal-train-academy';
const TRAVEL_GOAL = 'm2generation:goal-travel';
const FOUNDER_TEMPLATE = 'm2generation:character-founder';
const CHILD_TEMPLATE = 'm2generation:character-child';
const UNRELATED_TEMPLATE = 'm2generation:character-unrelated';

function generationRegistry(): ContentRegistry {
  const core = CORE_CONTENT_PACKS[0]!;
  const testRules = {
    ...M2_RULES_BASELINE,
    mortalityBands: [
      { maxAgeMonthsExclusive: 240, hazardBP: 0 },
      { maxAgeMonthsExclusive: null, hazardBP: 10_000 },
    ],
  };
  const corePack: ContentPack = {
    ...core,
    version: 'm2-generation-test',
    definitions: core.definitions.map((definition) => definition.id === 'core:m2-rules'
      ? { ...definition, version: 'm2-generation-test', data: testRules }
      : definition),
  };
  const goalIds = [TRAIN_GOAL, TRAVEL_GOAL];
  const character = (
    id: string,
    birthMonthOffset: number,
    initialLocationIds: string[],
    initialSkillXP: Record<string, number> = {},
  ) => ({
    id,
    kind: 'character_template',
    version: '1.0.0',
    data: {
      initialLocationIds,
      birthMonthOffset,
      aptitudeRangeBP: [5000, 5000],
      attributeRanges: { strength: [5000, 5000] },
      goalTemplateIds: goalIds,
      initialSkillXP,
    },
  });
  const scenarioPack: ContentPack = {
    id: 'm2generation',
    version: '1.0.0',
    definitions: [
      { id: LOCATION_HOME, kind: 'location', version: '1.0.0', data: { displayKey: 'home' } },
      { id: LOCATION_EAST, kind: 'location', version: '1.0.0', data: { displayKey: 'east' } },
      ...[
        { id: 'm2generation:route-home-east', fromLocationId: LOCATION_HOME, toLocationId: LOCATION_EAST },
        { id: 'm2generation:route-east-home', fromLocationId: LOCATION_EAST, toLocationId: LOCATION_HOME },
      ].map((edge) => ({
        id: edge.id,
        kind: 'route_edge',
        version: '1.0.0',
        data: { fromLocationId: edge.fromLocationId, toLocationId: edge.toLocationId, durationMonths: 1 },
      })),
      { id: SKILL, kind: 'skill', version: '1.0.0', data: { displayKey: 'academy' } },
      { id: TRAIN_GOAL, kind: 'goal_template', version: '1.0.0', data: { kind: 'improve_skill', skillId: SKILL, targetXP: 1000 } },
      { id: TRAVEL_GOAL, kind: 'goal_template', version: '1.0.0', data: { kind: 'reach_location', targetLocationIds: [LOCATION_HOME, LOCATION_EAST] } },
      character(FOUNDER_TEMPLATE, -180, [LOCATION_HOME], { [SKILL]: 100 }),
      character(CHILD_TEMPLATE, 0, [LOCATION_HOME, LOCATION_EAST]),
      character(UNRELATED_TEMPLATE, 0, [LOCATION_EAST]),
    ],
  };
  return new ContentRegistry([corePack, scenarioPack]);
}

function apply(state: WorldState, commandId: string, kind: string, payload: unknown): CommandOutcome {
  return executeCommand(state, {
    commandId,
    actorId: state.controllerId,
    expectedRevision: state.revision,
    kind,
    payload,
  });
}

function commit(outcome: CommandOutcome, events: WorldEvent[]): WorldState {
  expect(outcome.result.status, outcome.result.status === 'rejected' ? outcome.result.message : undefined)
    .not.toBe('rejected');
  if ('events' in outcome.result) events.push(...outcome.result.events);
  return outcome.state;
}

describe('M2 three-generation integration', () => {
  it('[M2-INTEG-01] completes two explicit births, teaching, deaths and focus successions', () => {
    let state = createWorld({ seed: 'm2-three-generation-fixed', registry: generationRegistry() });
    expect(state.characters).toHaveLength(3);
    const founder = state.characters.find((character) => character.templateId === FOUNDER_TEMPLATE);
    expect(founder).toBeDefined();
    if (!founder) return;
    expect(founder.birthMonthIndex).toBe(-180);
    expect(founder.skills[SKILL]?.xp).toBe(100);
    const scenarioEvents: WorldEvent[] = [];

    const focused = apply(state, 'm2-generation-focus-founder', 'set_focus', { characterId: founder.characterId });
    state = commit(focused, scenarioEvents);
    const bornB = apply(state, 'm2-generation-birth-b', 'create_birth', {
      templateId: CHILD_TEMPLATE,
      locationId: founder.locationId,
      biologicalParentIds: [founder.characterId],
      socialParentIds: [],
    });
    state = commit(bornB, scenarioEvents);
    const childBId = state.parentage.find((link) => link.biologicalParentIds.includes(founder.characterId))?.childId;
    expect(childBId).toBeDefined();
    if (!childBId) return;
    const childB = state.characters.find((character) => character.characterId === childBId);
    expect(childB?.birthMonthIndex).toBe(0);

    state = commit(apply(state, 'm2-generation-teaching-b', 'start_teaching', {
      teacherId: founder.characterId,
      learnerId: childBId,
      skillId: SKILL,
    }), scenarioEvents);
    const teaching = apply(state, 'm2-generation-first-12', 'advance', {
      months: 12,
      interruptionPolicy: 'none',
    });
    state = commit(teaching, scenarioEvents);
    expect(state.characters.find((character) => character.characterId === childBId)?.skills[SKILL]?.xp).toBe(444);
    expect(state.clock.monthIndex).toBe(12);

    const firstLife = apply(state, 'm2-generation-until-founder-death', 'advance', {
      months: 48,
      interruptionPolicy: 'important-events',
    });
    if ('events' in firstLife.result) scenarioEvents.push(...firstLife.result.events);
    expect(firstLife.result.status).toBe('interrupted');
    if (firstLife.result.status !== 'interrupted') return;
    state = firstLife.state;
    expect(state.clock.monthIndex).toBe(60);
    expect(state.focusCharacterId).toBe(childBId);
    expect(state.characters.find((character) => character.characterId === founder.characterId)?.status).toBe('deceased');

    const untilGrandchildBirth = apply(state, 'm2-generation-month-180', 'advance', {
      months: 120,
      interruptionPolicy: 'none',
    });
    state = commit(untilGrandchildBirth, scenarioEvents);
    expect(state.clock.monthIndex).toBe(180);
    const currentB = state.characters.find((character) => character.characterId === childBId);
    expect(currentB?.ageMonths).toBe(180);
    if (!currentB) return;

    state = commit(apply(state, 'm2-generation-birth-c', 'create_birth', {
      templateId: CHILD_TEMPLATE,
      locationId: currentB.locationId,
      biologicalParentIds: [childBId],
      socialParentIds: [],
    }), scenarioEvents);
    const childCId = state.parentage.find((link) => link.biologicalParentIds.includes(childBId))?.childId;
    expect(childCId).toBeDefined();
    if (!childCId) return;
    expect(state.characters.find((character) => character.characterId === childCId)?.skills[SKILL]?.xp).toBe(0);

    const secondLife = apply(state, 'm2-generation-until-b-death', 'advance', {
      months: 60,
      interruptionPolicy: 'important-events',
    });
    if ('events' in secondLife.result) scenarioEvents.push(...secondLife.result.events);
    expect(secondLife.result.status).toBe('interrupted');
    if (secondLife.result.status !== 'interrupted') return;
    state = secondLife.state;
    expect(state.clock.monthIndex).toBe(240);
    expect(state.focusCharacterId).toBe(childCId);
    expect(state.characters.find((character) => character.characterId === childBId)?.status).toBe('deceased');
    expect(new Set([founder.characterId, childBId, childCId]).size).toBe(3);
    const successions = scenarioEvents.filter((event) =>
      event.type === 'legacy_focus_changed' && event.payload.reason === 'succession');
    expect(successions).toHaveLength(2);
    expect(successions.map((event) => event.type === 'legacy_focus_changed'
      ? [event.payload.previousId, event.payload.currentId]
      : [])).toEqual([[founder.characterId, childBId], [childBId, childCId]]);
    expect(() => assertWorldInvariants(state)).not.toThrow();
  });
});
