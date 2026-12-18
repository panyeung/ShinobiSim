import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  listInstitutions,
  listKnowledge,
  listNations,
  listResearch,
  listSettlementsCivics,
  listWars,
} from '../../src/simulation/core/m6Queries';
import { m6CommandSchema } from '../../src/simulation/core/m6Commands';
import type { M6WorldState } from '../../src/simulation/core/m6Types';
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

  it('disables travel exactly at the actor location and enables every other route-map province', () => {
    const base = freshWorld('m6-actions-prop-travel-avail');
    const actorId = base.politics.controlledCharacterId!;
    fc.assert(fc.property(DESTINATION, DESTINATION, (actorLocation, destination) => {
      const state = structuredClone(base);
      const actor = state.characters.find((character) => character.characterId === actorId)!;
      actor.locationId = actorLocation;
      actor.activeActivityId = null;
      const availability = m6TravelAvailability(viewDataFor(state), destination);
      if (destination === actorLocation) {
        expect(availability.enabled).toBe(false);
        expect(availability.reason).toBe(localizeM6Text('m6.reason.alreadyAtDestination'));
      } else {
        expect(availability.enabled).toBe(true);
        expect(availability.reason).toBe('');
      }
    }), PROPERTY_RUNS);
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
