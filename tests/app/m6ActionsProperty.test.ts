import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { resolveStartFreeTravel, type M5ActionWorldState } from '../../src/simulation/actions/m5Actions';
import { createM6ContentRegistry } from '../../src/simulation/core/m6Content';
import {
  listInstitutions,
  listKnowledge,
  listNations,
  listResearch,
  listSettlementsCivics,
  listWars,
} from '../../src/simulation/core/m6Queries';
import { m6CommandSchema } from '../../src/simulation/core/m6Commands';
import { checkM6WorldInvariants } from '../../src/simulation/core/m6State';
import type { M6WorldState } from '../../src/simulation/core/m6Types';
import { MAX_GOALS_PER_CHARACTER } from '../../src/simulation/core/types';
import { createM6World } from '../../src/simulation/core/m6WorldCreation';
import { M5_PROVINCE_IDS } from '../../src/simulation/core/m5Types';
import {
  buildM6FreeTravelCommand,
  buildM6TrainingCommand,
  m6CommandId,
  m6TrainingAvailability,
  m6TrainingSkillOptions,
  m6TravelAvailability,
  m6TravelDestinationOptions,
  m6WorldActionAvailability,
  type M6ActionFlags,
  type M6ViewData,
} from '../../src/app/m6App';
import {
  localizeM6ProvinceId,
  localizeM6Text,
} from '../../src/app/m6Localization';

const SKILL_IDS = ['taijutsu', 'ninjutsu', 'genjutsu'] as const;
const DESTINATION = fc.constantFrom(...M5_PROVINCE_IDS);
const SKILL = fc.constantFrom(...SKILL_IDS);
const PROPERTY_RUNS = { numRuns: 40, seed: 20261218 };
const HIDDEN_LEAF_PROVINCE_ID = 'shinobi-m1:location-hidden-leaf';
const RIVER_CROSSING_PROVINCE_ID = 'shinobi-m1:location-river-crossing';
const PROVINCE_P7_ID = 'shinobi-m3:province-p7';

const M1_TRAVEL_CONTENT = (() => {
  const content = createM6ContentRegistry().m1Content();
  if (content === null) throw new Error('M6 travel property tests require M1 content');
  return content;
})();

const TRAVEL_PROPERTY_WORLDS = ['m6-travel-prop-a', 'm6-travel-prop-b', 'm6-travel-prop-c']
  .map((seed) => createM6World({ seed }));
const TRAVEL_ACTORS_BY_WORLD = TRAVEL_PROPERTY_WORLDS.map((world) =>
  world.characters
    .filter((character) => character.status === 'living' && character.activeActivityId === null)
    .map((character) => character.characterId));

interface ExistingTravelGoalActor {
  readonly worldIndex: number;
  readonly actorId: string;
  readonly destination: string;
}

const EXISTING_TRAVEL_GOAL_ACTORS: readonly ExistingTravelGoalActor[] = TRAVEL_PROPERTY_WORLDS
  .flatMap((world, worldIndex) => {
    const goalsById = new Map(world.goals.map((goal) => [String(goal.goalId), goal]));
    return world.characters
      .filter((character) => character.status === 'living' && character.activeActivityId === null)
      .flatMap((character) => {
        const openTravelGoal = character.goalIds
          .map((goalId) => goalsById.get(String(goalId)))
          .find((goal) => goal?.status === 'open' && goal.kind === 'reach_location');
        if (openTravelGoal === undefined || openTravelGoal.kind !== 'reach_location') return [];
        if (openTravelGoal.targetId === character.locationId) return [];
        return [{
          worldIndex,
          actorId: String(character.characterId),
          destination: String(openTravelGoal.targetId),
        }];
      });
  });

function engineTravel(state: M6WorldState, actorId: string, destinationProvinceId: string) {
  return resolveStartFreeTravel({
    state: state as unknown as M5ActionWorldState,
    content: M1_TRAVEL_CONTENT,
    commandId: 'cmd_travel_property',
    payload: { actingCharacterId: actorId, destinationProvinceId },
  });
}

/** Builds a schema-valid state where the actor holds MAX_GOALS_PER_CHARACTER open goals. */
function atGoalCapacity(state: M6WorldState, actorId: string): void {
  const actor = state.characters.find((character) => character.characterId === actorId);
  if (actor === undefined) throw new Error(`Missing actor ${actorId}`);
  const openImproveGoal = state.goals.find((goal) =>
    goal.actorId === actorId && goal.status === 'open' && goal.kind === 'improve_skill');
  if (openImproveGoal === undefined) throw new Error(`Actor ${actorId} has no open improve_skill goal`);
  let serial = 0;
  while (actor.goalIds.length < MAX_GOALS_PER_CHARACTER) {
    serial += 1;
    const goalId = `goal_cap${String(serial).padStart(6, '0')}`;
    state.goals.push({
      ...openImproveGoal,
      goalId,
      cycleIndex: openImproveGoal.cycleIndex + 1000 + serial,
    } as M6WorldState['goals'][number]);
    actor.goalIds.push(goalId);
  }
  actor.goalIds.sort();
}

function viewDataFor(state: M6WorldState): M6ViewData {
  return {
    state,
    nations: listNations(state),
    settlements: listSettlementsCivics(state),
    institutions: listInstitutions(state),
    knowledge: listKnowledge(state),
    research: listResearch(state),
    wars: listWars(state),
  };
}

function freshWorld(seed = 'm6-actions-property'): M6WorldState {
  return structuredClone(createM6World({ seed }));
}

function controlledActor(state: M6WorldState): M6WorldState['characters'][number] {
  const actorId = state.politics.controlledCharacterId;
  if (actorId === null) throw new Error('Missing controlled character');
  const actor = state.characters.find((character) => character.characterId === actorId);
  if (!actor) throw new Error('Controlled character not found');
  return actor;
}

describe('M6 civilization actions invariants (fast-check)', () => {
  it('builds schema-valid start_free_travel commands for every route-map province', () => {
    const state = freshWorld('m6-actions-prop-travel');
    const actorId = state.politics.controlledCharacterId!;
    const revision = state.revision;
    fc.assert(fc.property(DESTINATION, fc.integer({ min: 0, max: 1_000 }), (destinationProvinceId, sequence) => {
      const commandId = m6CommandId(state.worldId, revision, 'start_free_travel', sequence);
      const command = buildM6FreeTravelCommand({
        commandId,
        actorId,
        expectedRevision: revision,
        destinationProvinceId,
      });
      const parsed = m6CommandSchema.parse(command);
      expect(parsed).toEqual(command);
      expect(parsed.kind).toBe('start_free_travel');
      expect(parsed).toMatchObject({
        commandId,
        actorId,
        expectedRevision: revision,
        payload: { actingCharacterId: actorId, destinationProvinceId },
      });
    }), PROPERTY_RUNS);
  });

  it('builds schema-valid start_training commands for every scholar skill', () => {
    const state = freshWorld('m6-actions-prop-train');
    const actorId = state.politics.controlledCharacterId!;
    const revision = state.revision;
    fc.assert(fc.property(SKILL, fc.integer({ min: 0, max: 1_000 }), (skillId, sequence) => {
      const commandId = m6CommandId(state.worldId, revision, 'start_training', sequence);
      const command = buildM6TrainingCommand({
        commandId,
        actorId,
        expectedRevision: revision,
        skillId,
      });
      const parsed = m6CommandSchema.parse(command);
      expect(parsed).toEqual(command);
      expect(parsed.kind).toBe('start_training');
      expect(parsed).toMatchObject({
        commandId,
        actorId,
        expectedRevision: revision,
        payload: { actingCharacterId: actorId, skillId },
      });
    }), PROPERTY_RUNS);
  });

  it('matches engine travel acceptance for every actor location and destination', () => {
    const base = freshWorld('m6-actions-prop-travel-avail');
    const actorId = base.politics.controlledCharacterId!;
    fc.assert(fc.property(DESTINATION, DESTINATION, (actorLocation, destination) => {
      const state = structuredClone(base);
      const actor = state.characters.find((character) => character.characterId === actorId)!;
      actor.locationId = actorLocation;
      actor.activeActivityId = null;
      const availability = m6TravelAvailability(viewDataFor(state), destination);
      const engine = engineTravel(state, actorId, destination);
      if (destination === actorLocation) {
        expect(availability.enabled).toBe(false);
        expect(availability.reason).toBe(localizeM6Text('m6.reason.alreadyAtDestination'));
        expect(engine.ok).toBe(false);
        if (!engine.ok) expect(engine.code).toBe('ALREADY_AT_DESTINATION');
      } else {
        expect(availability.enabled).toBe(engine.ok);
        if (engine.ok) {
          expect(availability.reason).toBe('');
        } else {
          expect(availability.reason.length).toBeGreaterThan(0);
          expect(/[\u3400-\u9fff]/.test(availability.reason)).toBe(true);
        }
      }
    }), PROPERTY_RUNS);
  });

  it('keeps the UI accepted travel set identical to engine acceptance across real worlds, actors, templates and goal capacity', () => {
    const coverage = {
      enabled: 0,
      disabled: 0,
      createdGoals: 0,
      rejectedByCapacity: 0,
      destinations: new Set<string>(),
      actors: new Set<string>(),
      locations: new Set<string>(),
    };
    fc.assert(fc.property(
      fc.integer({ min: 0, max: TRAVEL_PROPERTY_WORLDS.length - 1 }),
      fc.integer({ min: 0, max: 10_000 }),
      fc.boolean(),
      (worldIndex, actorPick, atCapacity) => {
        const state = structuredClone(TRAVEL_PROPERTY_WORLDS[worldIndex]!);
        const actorIds = TRAVEL_ACTORS_BY_WORLD[worldIndex]!;
        const actorId = actorIds[actorPick % actorIds.length]!;
        state.politics.controlledCharacterId = actorId as M6WorldState['politics']['controlledCharacterId'];
        const actor = state.characters.find((character) => character.characterId === actorId)!;
        expect(actor.activeActivityId).toBeNull();
        if (atCapacity) atGoalCapacity(state, actorId);
        const view = viewDataFor(state);
        for (const destination of M5_PROVINCE_IDS) {
          const ui = m6TravelAvailability(view, destination);
          const engine = engineTravel(state, actorId, destination);
          expect(ui.enabled, `${actorId} ${actor.locationId} -> ${destination} capacity=${String(atCapacity)}`)
            .toBe(engine.ok);
          coverage.destinations.add(destination);
          coverage.actors.add(actorId);
          coverage.locations.add(String(actor.locationId));
          if (ui.enabled) {
            coverage.enabled += 1;
            expect(ui.reason).toBe('');
            if (!engine.ok) throw new Error('UI enabled an engine-rejected destination');
            const reusableGoal = state.goals.some((goal) =>
              goal.status === 'open'
              && goal.kind === 'reach_location'
              && goal.actorId === actorId
              && goal.targetId === destination);
            expect(engine.operations.some((operation) => operation.kind === 'add_goal')).toBe(!reusableGoal);
            if (!reusableGoal) coverage.createdGoals += 1;
          } else {
            coverage.disabled += 1;
            expect(ui.reason.length).toBeGreaterThan(0);
            expect(/[\u3400-\u9fff]/.test(ui.reason)).toBe(true);
            if (!engine.ok && engine.code === 'GOAL_CAPACITY') coverage.rejectedByCapacity += 1;
          }
        }
      },
    ), PROPERTY_RUNS);
    expect(coverage.enabled).toBeGreaterThan(0);
    expect(coverage.disabled).toBeGreaterThan(0);
    expect(coverage.createdGoals).toBeGreaterThan(0);
    expect(coverage.rejectedByCapacity).toBeGreaterThan(0);
    for (const provinceId of M5_PROVINCE_IDS) {
      expect(coverage.destinations.has(provinceId), provinceId).toBe(true);
    }
    expect(coverage.actors.size).toBeGreaterThan(1);
    expect(coverage.locations.size).toBeGreaterThan(1);
  });

  it('enables an idle actor to reuse an existing open reach_location goal at goal capacity', () => {
    expect(EXISTING_TRAVEL_GOAL_ACTORS.length).toBeGreaterThan(0);
    let reusedAtCapacity = 0;
    fc.assert(fc.property(
      fc.integer({ min: 0, max: EXISTING_TRAVEL_GOAL_ACTORS.length - 1 }),
      fc.boolean(),
      (actorPick, atCapacity) => {
        const entry = EXISTING_TRAVEL_GOAL_ACTORS[actorPick % EXISTING_TRAVEL_GOAL_ACTORS.length]!;
        const state = structuredClone(TRAVEL_PROPERTY_WORLDS[entry.worldIndex]!);
        state.politics.controlledCharacterId = entry.actorId as M6WorldState['politics']['controlledCharacterId'];
        if (atCapacity) atGoalCapacity(state, entry.actorId);
        const ui = m6TravelAvailability(viewDataFor(state), entry.destination);
        const engine = engineTravel(state, entry.actorId, entry.destination);
        expect(ui).toEqual({ enabled: true, reason: '' });
        expect(engine.ok).toBe(true);
        if (engine.ok) {
          expect(engine.operations.some((operation) => operation.kind === 'add_goal')).toBe(false);
        }
        if (atCapacity) reusedAtCapacity += 1;
      },
    ), PROPERTY_RUNS);
    expect(reusedAtCapacity).toBeGreaterThan(0);
  });

  it('accepts the P2 river-crossing positive case and rejects P7 with the no-template reason', () => {
    const state = freshWorld('m6-actions-prop-travel-avail');
    const actorId = state.politics.controlledCharacterId!;
    const actor = state.characters.find((character) => character.characterId === actorId)!;
    actor.locationId = HIDDEN_LEAF_PROVINCE_ID;
    actor.activeActivityId = null;
    const view = viewDataFor(state);

    const p2 = m6TravelAvailability(view, RIVER_CROSSING_PROVINCE_ID);
    expect(p2).toEqual({ enabled: true, reason: '' });
    const p2Engine = engineTravel(state, actorId, RIVER_CROSSING_PROVINCE_ID);
    expect(p2Engine.ok).toBe(true);
    if (p2Engine.ok) {
      expect(p2Engine.operations.some((operation) => operation.kind === 'add_goal')).toBe(true);
    }

    const p7 = m6TravelAvailability(view, PROVINCE_P7_ID);
    expect(p7.enabled).toBe(false);
    expect(p7.reason).toBe(localizeM6Text('m6.reason.noTravelGoalTemplate'));
    const p7Engine = engineTravel(state, actorId, PROVINCE_P7_ID);
    expect(p7Engine.ok).toBe(false);
    if (!p7Engine.ok) expect(p7Engine.code).toBe('LOCATION_NOT_ALLOWED');
  });

  it('blocks a new-goal destination at goal capacity in a schema-valid state', () => {
    const state = freshWorld('m6-actions-prop-travel-avail');
    const actorId = state.politics.controlledCharacterId!;
    const actor = state.characters.find((character) => character.characterId === actorId)!;
    actor.locationId = HIDDEN_LEAF_PROVINCE_ID;
    actor.activeActivityId = null;
    atGoalCapacity(state, actorId);
    expect(checkM6WorldInvariants(state)).toEqual([]);

    const p2 = m6TravelAvailability(viewDataFor(state), RIVER_CROSSING_PROVINCE_ID);
    expect(p2.enabled).toBe(false);
    expect(p2.reason).toBe(localizeM6Text('m6.reason.goalCapacity'));
    const engine = engineTravel(state, actorId, RIVER_CROSSING_PROVINCE_ID);
    expect(engine.ok).toBe(false);
    if (!engine.ok) expect(engine.code).toBe('GOAL_CAPACITY');
  });

  it('disables travel and training whenever the controlled actor is busy with an activity', () => {
    fc.assert(fc.property(DESTINATION, SKILL, fc.constantFrom('travel', 'training'), (destination, skillId, kind) => {
      const state = freshWorld('m6-actions-prop-busy');
      controlledActor(state).activeActivityId = 'activity_000001';
      const view = viewDataFor(state);
      const availability = kind === 'travel'
        ? m6TravelAvailability(view, destination)
        : m6TrainingAvailability(view, skillId);
      expect(availability.enabled).toBe(false);
      expect(availability.reason).toBe(localizeM6Text('m6.reason.actorBusy'));
    }), PROPERTY_RUNS);
  });

  it('gates travel, training and world actions on busy/advancing/refreshing flags and world presence', () => {
    const flagCases: ReadonlyArray<{ readonly flags: M6ActionFlags; readonly key: 'm6.reason.busy' | 'm6.reason.busyAdvancing' | 'm6.reason.refreshing' }> = [
      { flags: { busy: true, advancing: false, refreshing: false }, key: 'm6.reason.busy' },
      { flags: { busy: false, advancing: true, refreshing: false }, key: 'm6.reason.busyAdvancing' },
      { flags: { busy: false, advancing: false, refreshing: true }, key: 'm6.reason.refreshing' },
    ];
    fc.assert(fc.property(DESTINATION, SKILL, fc.constantFrom(...flagCases), (destination, skillId, flagCase) => {
      const view = viewDataFor(freshWorld('m6-actions-prop-flags'));
      const expected = localizeM6Text(flagCase.key);
      for (const availability of [
        m6TravelAvailability(view, destination, flagCase.flags),
        m6TrainingAvailability(view, skillId, flagCase.flags),
        m6WorldActionAvailability(view, flagCase.flags),
      ]) {
        expect(availability.enabled).toBe(false);
        expect(availability.reason).toBe(expected);
      }
    }), PROPERTY_RUNS);

    expect(m6WorldActionAvailability(null).enabled).toBe(false);
    expect(m6WorldActionAvailability(null).reason).toBe(localizeM6Text('m6.reason.noWorld'));
    const idle = m6WorldActionAvailability(viewDataFor(freshWorld('m6-actions-prop-world')));
    expect(idle.enabled).toBe(true);
    expect(idle.reason).toBe('');
  });

  it('accepts only registered training skills and explains missing or invalid skills', () => {
    const base = freshWorld('m6-actions-prop-skills');
    const actorId = base.politics.controlledCharacterId!;
    fc.assert(fc.property(SKILL, (presentSkill) => {
      const state = structuredClone(base);
      const actor = state.characters.find((character) => character.characterId === actorId)!;
      const skills = actor.skills as unknown as Record<string, unknown>;
      for (const skillId of SKILL_IDS) delete skills[skillId];
      skills[presentSkill] = { xp: 0 };
      const view = viewDataFor(state);
      for (const skillId of SKILL_IDS) {
        const availability = m6TrainingAvailability(view, skillId);
        if (skillId === presentSkill) {
          expect(availability.enabled).toBe(true);
          expect(availability.reason).toBe('');
        } else {
          expect(availability.enabled).toBe(false);
          expect(availability.reason).toBe(localizeM6Text('m6.reason.noSkill'));
        }
      }
      const invalid = m6TrainingAvailability(view, 'unknown-skill');
      expect(invalid.enabled).toBe(false);
      expect(invalid.reason).toBe(localizeM6Text('m6.reason.invalidSkill'));
    }), PROPERTY_RUNS);
  });

  it('disables travel and training without a living controlled actor', () => {
    fc.assert(fc.property(DESTINATION, SKILL, fc.constantFrom('missing', 'deceased'), (destination, skillId, mode) => {
      const state = freshWorld('m6-actions-prop-actor');
      if (mode === 'missing') state.politics.controlledCharacterId = null;
      else controlledActor(state).status = 'deceased';
      const view = viewDataFor(state);
      for (const availability of [
        m6TravelAvailability(view, destination),
        m6TrainingAvailability(view, skillId),
      ]) {
        expect(availability.enabled).toBe(false);
        expect(availability.reason).toBe(localizeM6Text('m6.reason.noActor'));
      }
    }), PROPERTY_RUNS);
  });

  it('exposes zh-CN options for all route-map provinces and the three scholar skills', () => {
    const options = m6TravelDestinationOptions();
    expect(options.map((option) => option.value)).toEqual([...M5_PROVINCE_IDS]);
    for (const option of options) {
      expect(option.label).toBe(localizeM6ProvinceId(option.value));
      expect(/[\u3400-\u9fff]/.test(option.label)).toBe(true);
      expect(option.label).not.toContain('shinobi-m');
    }
    expect(new Set(options.map((option) => option.label)).size).toBe(M5_PROVINCE_IDS.length);
    const skills = m6TrainingSkillOptions();
    expect(skills.map((option) => option.value)).toEqual([...SKILL_IDS]);
    for (const option of skills) {
      expect(option.label).toBe(localizeM6Text(`m6.train.skill.${option.value}` as 'm6.train.skill.taijutsu'));
      expect(/[\u3400-\u9fff]/.test(option.label)).toBe(true);
    }
  });
});
