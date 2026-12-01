import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { executeCommand, runQuery } from '../../src/simulation/core/engine';
import { createM1Registry } from '../../src/simulation/core/registry';
import { createWorld } from '../../src/simulation/core/state';
import { createM1TestWorldWithTrainingTarget } from '../fixtures/m1Content';

type M2TestState = ReturnType<typeof createM1TestWorldWithTrainingTarget> & {
  parentage: Array<{ biologicalParentIds: string[]; socialParentIds: string[]; establishedMonthIndex: number }>;
  focusCharacterId: string | null;
};

function m2Command(state: ReturnType<typeof createM1TestWorldWithTrainingTarget>, commandId: string, kind: string, payload: unknown) {
  return {
    commandId,
    actorId: state.controllerId,
    expectedRevision: state.revision,
    kind,
    payload,
  };
}

describe('M2 state-changing commands', () => {
  it('[M2-UI-BIRTH][M2-PROP] birth choices expose only each template allowed initial locations', () => {
    const state = createWorld({ seed: 'm2-birth-choice-property', registry: createM1Registry() });
    const content = createM1Registry().m1Content();
    if (!content) throw new Error('Expected M1 character content');
    const projection = runQuery(state, { kind: 'character_roster' });
    if (projection.kind !== 'character_roster') throw new Error('Expected character roster projection');
    const birthOptions = (projection.value as typeof projection.value & {
      birthOptions?: Array<{ templateId: string; locationIds: string[] }>;
    }).birthOptions;

    fc.assert(fc.property(
      fc.integer({ min: 0, max: content.characterTemplates.length - 1 }),
      (templateIndex) => {
        const template = content.characterTemplates[templateIndex]!;
        const option = birthOptions?.find((item) => item.templateId === template.templateId);
        expect(option?.locationIds).toEqual([...template.initialLocationIds].sort());
        expect(option?.locationIds.every((locationId) => template.initialLocationIds.includes(locationId))).toBe(true);
      },
    ), { seed: 20261130, numRuns: 100 });
  });

  it('[M2-UI-01] inspector projection exposes family, relationships, education, focus and objective history', () => {
    const state = createM1TestWorldWithTrainingTarget('m2-inspector-projection', 1000);
    const teacher = state.characters[0]!;
    const learner = state.characters[1]!;
    const evidenceEventId = state.events[0]!.id;
    state.focusCharacterId = teacher.characterId;
    state.parentage.push({
      childId: learner.characterId,
      biologicalParentIds: [teacher.characterId],
      socialParentIds: [],
      establishedMonthIndex: 0,
    });
    state.relationships.push({
      fromId: learner.characterId,
      toId: teacher.characterId,
      trust: 50,
      affection: 0,
      fear: 0,
      obligation: 25,
      rivalry: 0,
      updatedMonthIndex: 0,
      lastEventId: evidenceEventId,
    });
    state.mentorLinks.push({
      teacherId: teacher.characterId,
      learnerId: learner.characterId,
      establishedMonthIndex: 0,
      educationEventId: evidenceEventId,
    });
    state.completedTeachings.push({
      teacherId: teacher.characterId,
      learnerId: learner.characterId,
      eventId: evidenceEventId,
      completedMonthIndex: 0,
    });
    state.memories.push({
      ownerId: learner.characterId,
      eventId: evidenceEventId,
      salience: 5000,
      confidence: 10_000,
      recordedMonthIndex: 0,
    });

    const inspector = runQuery(state, {
      kind: 'character_inspector',
      payload: { characterId: learner.characterId },
    });

    expect(inspector).toMatchObject({
      kind: 'character_inspector',
      value: {
        focusCharacterId: teacher.characterId,
        parentage: [{ childId: learner.characterId, biologicalParentIds: [teacher.characterId] }],
        relationships: [{ fromId: learner.characterId, toId: teacher.characterId, trust: 50, obligation: 25 }],
        mentorLinks: [{ teacherId: teacher.characterId, learnerId: learner.characterId }],
        completedTeachings: [{ teacherId: teacher.characterId, learnerId: learner.characterId }],
        memories: [{ ownerId: learner.characterId, eventId: evidenceEventId }],
        history: expect.arrayContaining([expect.objectContaining({ participants: expect.arrayContaining([learner.characterId]) })]),
      },
    });
  });

  it('creates an explicitly requested child with stable parentage and objective events', () => {
    const state = createM1TestWorldWithTrainingTarget('m2-birth-contract', 1000);
    const parent = state.characters[0]!;
    const beforeCount = state.characters.length;
    const command = m2Command(state, 'm2-create-birth-001', 'create_birth', {
      templateId: 'm1test:character-alpha',
      locationId: 'm1test:location-home',
      biologicalParentIds: [parent.characterId],
      socialParentIds: [],
    });

    const outcome = executeCommand(state, command);

    expect(outcome.result.status).toBe('applied');
    expect(outcome.state.characters).toHaveLength(beforeCount + 1);
    expect((outcome.state as M2TestState).parentage.at(-1)).toMatchObject({
      biologicalParentIds: [parent.characterId],
      socialParentIds: [],
      establishedMonthIndex: 0,
    });
    expect(outcome.state.events.slice(state.events.length).map((event) => event.type)).toEqual([
      'character_born',
      'parentage_established',
      'character_initialized',
    ]);
    expect(outcome.state.events.at(-1)).toMatchObject({
      eventFormatVersion: 1,
      type: 'character_initialized',
      payload: { characterId: outcome.state.characters.at(-1)?.characterId, templateId: 'm1test:character-alpha' },
    });
  });

  it('rejects a birth location outside the selected template allowed-location set', () => {
    const state = createM1TestWorldWithTrainingTarget('m2-birth-location-contract', 1000);
    const parent = state.characters[0]!;
    const outcome = executeCommand(state, m2Command(state, 'm2-create-birth-invalid-location', 'create_birth', {
      templateId: 'm1test:character-alpha',
      locationId: 'm1test:location-river',
      biologicalParentIds: [parent.characterId],
      socialParentIds: [],
    }));

    expect(outcome.result).toMatchObject({ status: 'rejected', code: 'LOCATION_NOT_ALLOWED' });
    expect(outcome.state).toBe(state);
  });

  it('deduplicates an identical birth without creating a second child or event batch', () => {
    const state = createM1TestWorldWithTrainingTarget('m2-birth-dedupe', 1000);
    const parent = state.characters[0]!;
    const command = m2Command(state, 'm2-create-birth-dedupe', 'create_birth', {
      templateId: 'm1test:character-alpha',
      locationId: 'm1test:location-home',
      biologicalParentIds: [parent.characterId],
      socialParentIds: [],
    });
    const first = executeCommand(state, command);
    expect(first.result.status).toBe('applied');

    const retry = executeCommand(first.state, { ...command, expectedRevision: first.state.revision });

    expect(retry.result.status).toBe('duplicate');
    expect(retry.state.characters).toHaveLength(first.state.characters.length);
    expect(retry.state.events).toHaveLength(first.state.events.length);
  });

  it('sets a living NPC as focus and clears focus to observer mode', () => {
    const state = createM1TestWorldWithTrainingTarget('m2-focus-contract', 1000);
    const character = state.characters[0]!;
    const selected = executeCommand(state, m2Command(state, 'm2-focus-select', 'set_focus', {
      characterId: character.characterId,
    }));
    const selectedState = selected.state as M2TestState;

    expect(selected.result.status).toBe('applied');
    expect(selectedState.focusCharacterId).toBe(character.characterId);
    expect(selectedState.events.at(-1)?.type).toBe('legacy_focus_changed');

    const observer = executeCommand(selectedState, {
      ...m2Command(selectedState, 'm2-focus-observer', 'set_focus', { characterId: null }),
      expectedRevision: selectedState.revision,
    });
    expect(observer.result.status).toBe('applied');
    expect((observer.state as M2TestState).focusCharacterId).toBeNull();
  });

  it('starts one paired teaching activity for a co-located eligible teacher and learner', () => {
    const state = createM1TestWorldWithTrainingTarget('m2-teaching-contract', 1000);
    const teacher = state.characters[0]!;
    const learner = state.characters[1]!;
    teacher.skills.ninjutsu!.xp = 100;
    const teacherGoal = state.goals.find((goal) => goal.actorId === teacher.characterId && goal.kind === 'improve_skill' && goal.targetId === 'ninjutsu')!;
    teacherGoal.progress = 100;
    learner.locationId = teacher.locationId;

    const outcome = executeCommand(state, m2Command(state, 'm2-teaching-start', 'start_teaching', {
      teacherId: teacher.characterId,
      learnerId: learner.characterId,
      skillId: 'ninjutsu',
    }));

    expect(outcome.result.status).toBe('applied');
    expect(outcome.state.activities).toHaveLength(1);
    expect(outcome.state.activities[0]).toMatchObject({
      kind: 'teach',
      actorId: learner.characterId,
      teacherId: teacher.characterId,
      learnerId: learner.characterId,
      durationMonths: 12,
      remainingMonths: 12,
    });
    expect(outcome.state.characters.find((item) => item.characterId === teacher.characterId)?.activeActivityId).toBe(outcome.state.activities[0]!.activityId);
    expect(outcome.state.characters.find((item) => item.characterId === learner.characterId)?.activeActivityId).toBe(outcome.state.activities[0]!.activityId);
  });
});
