import { describe, expect, it } from 'vitest';

import { executeCommand } from '../../src/simulation/core/engine';
import { monthIndexToCalendar } from '../../src/simulation/core/clock';
import { formatSequenceId } from '../../src/simulation/core/ids';
import { RngStreams } from '../../src/simulation/core/rng';
import type { WorldEvent } from '../../src/simulation/core/types';
import { createM1TestWorldWithTrainingTarget } from '../fixtures/m1Content';

type TestState = ReturnType<typeof createM1TestWorldWithTrainingTarget> & {
  focusCharacterId: string | null;
  parentage: Array<{ childId: string; biologicalParentIds: string[]; socialParentIds: string[]; establishedMonthIndex: number }>;
};

function command(state: ReturnType<typeof createM1TestWorldWithTrainingTarget>, commandId: string, kind: string, payload: unknown) {
  return { commandId, actorId: state.controllerId, expectedRevision: state.revision, kind, payload };
}

function emittedEvents(outcome: ReturnType<typeof executeCommand>) {
  return 'events' in outcome.result ? outcome.result.events : [];
}

function seedWithLifeDrawBelow(threshold: number): string {
  for (let index = 0; index < 100_000; index += 1) {
    const seed = `m2-life-roll-${threshold}-${index}`;
    const state = createM1TestWorldWithTrainingTarget(seed, 1000);
    const character = state.characters[0]!;
    const roll = RngStreams.fromSnapshot(state.rng).nextInt(`character.life.${character.characterId}`, 10_000);
    if (roll < threshold) return seed;
  }
  throw new Error(`could not find a deterministic life draw below ${threshold}`);
}

function worldWithFirstCharacterAtNextAge(seed: string, ageMonths: number) {
  const state = createM1TestWorldWithTrainingTarget(seed, 1000);
  const character = state.characters[0]!;
  character.birthMonthIndex = 1 - ageMonths;
  character.ageMonths = ageMonths - 1;
  return state;
}

describe('M2 mortality and personal succession', () => {
  it('[M2-LIFE-01] applies the exact age-band boundary with a reproducible per-character draw', () => {
    const seed = seedWithLifeDrawBelow(20);
    const belowBoundary = worldWithFirstCharacterAtNextAge(seed, 719);
    const atBoundary = worldWithFirstCharacterAtNextAge(seed, 720);
    const belowCharacter = belowBoundary.characters[0]!;
    const atCharacter = atBoundary.characters[0]!;
    const stream = `character.life.${atCharacter.characterId}`;
    expect(atCharacter.characterId).toBe(belowCharacter.characterId);
    expect(RngStreams.fromSnapshot(atBoundary.rng).nextInt(stream, 10_000)).toBeLessThan(20);

    const below = executeCommand(belowBoundary, command(belowBoundary, 'm2-life-boundary-below', 'advance', {
      months: 1,
      interruptionPolicy: 'none',
    }));
    const at = executeCommand(atBoundary, command(atBoundary, 'm2-life-boundary-at', 'advance', {
      months: 1,
      interruptionPolicy: 'none',
    }));

    expect(below.state.characters.find((character) => character.characterId === belowCharacter.characterId)).toMatchObject({
      status: 'living',
      ageMonths: 719,
    });
    expect(at.state.characters.find((character) => character.characterId === atCharacter.characterId)).toMatchObject({
      status: 'deceased',
      ageMonths: 720,
      deathMonthIndex: 1,
      deathCause: 'age',
    });
    expect(at.result).toMatchObject({ status: 'applied', monthsCompleted: 1, monthsAdvanced: 1 });
    expect(emittedEvents(at).filter((event) => event.type === 'character_died')).toHaveLength(1);
  });

  it('[M2-LIFE-02] preserves a focused character tombstone and returns to observer mode when there is no heir', () => {
    const state = worldWithFirstCharacterAtNextAge(seedWithLifeDrawBelow(500), 960) as TestState;
    const deceased = state.characters[0]!;
    const originalSkills = structuredClone(deceased.skills);
    const focused = executeCommand(state, command(state, 'm2-life-no-heir-focus', 'set_focus', {
      characterId: deceased.characterId,
    }));
    if (focused.result.status !== 'applied') throw new Error(JSON.stringify(focused.result));

    const outcome = executeCommand(focused.state, command(focused.state, 'm2-life-no-heir-death', 'advance', {
      months: 1,
      interruptionPolicy: 'none',
    }));
    const dead = outcome.state.characters.find((character) => character.characterId === deceased.characterId)!;
    const death = emittedEvents(outcome).find((event) => event.type === 'character_died');

    expect(outcome.result.status).toBe('applied');
    expect(dead).toMatchObject({ status: 'deceased', deathMonthIndex: 1, deathCause: 'age', goalIds: [], activeActivityId: null });
    expect(dead.skills).toEqual(originalSkills);
    expect(outcome.state.goals.filter((goal) => goal.actorId === deceased.characterId && goal.status === 'open')).toHaveLength(0);
    expect(death).toMatchObject({
      type: 'character_died',
      payload: { characterId: deceased.characterId, deathMonthIndex: 1, cause: 'age', wasFocused: true },
    });
    expect(outcome.state.focusCharacterId).toBeNull();
    expect(emittedEvents(outcome).filter((event) => event.type === 'legacy_focus_changed').at(-1)).toMatchObject({
      type: 'legacy_focus_changed',
      payload: { previousId: deceased.characterId, currentId: null, reason: 'no_eligible_heir' },
    });
  });

  it('[M2-SUCC-01/02/03] transfers focus to a living biological child and pauses after the committed death month', () => {
    const state = worldWithFirstCharacterAtNextAge(seedWithLifeDrawBelow(500), 960) as TestState;
    const founder = state.characters[0]!;
    const focused = executeCommand(state, command(state, 'm2-life-heir-focus', 'set_focus', {
      characterId: founder.characterId,
    }));
    expect(focused.result.status).toBe('applied');

    const born = executeCommand(focused.state, command(focused.state, 'm2-life-heir-birth', 'create_birth', {
      templateId: founder.templateId,
      locationId: founder.locationId,
      biologicalParentIds: [founder.characterId],
      socialParentIds: [],
    }));
    expect(born.result.status).toBe('applied');
    const heir = born.state.characters.at(-1)!;
    expect(born.state.parentage.find((record) => record.childId === heir.characterId)?.biologicalParentIds).toContain(founder.characterId);
    const heirSkills = structuredClone(heir.skills);
    const revisionBeforeDeath = born.state.revision;

    const outcome = executeCommand(born.state, command(born.state, 'm2-life-focused-death', 'advance', {
      months: 1,
      interruptionPolicy: 'important-events',
    }));
    const deathIndex = emittedEvents(outcome).findIndex((event) => event.type === 'character_died');
    const focusIndex = emittedEvents(outcome).findIndex((event) => event.type === 'legacy_focus_changed');

    expect(outcome.result).toMatchObject({
      status: 'interrupted',
      revision: revisionBeforeDeath + 1,
      monthsCompleted: 1,
      monthsRequested: 1,
      pauseReason: 'FOCUSED_CHARACTER_DIED',
    });
    expect(outcome.state.focusCharacterId).toBe(heir.characterId);
    expect(outcome.state.characters.find((character) => character.characterId === heir.characterId)?.skills).toEqual(heirSkills);
    expect(deathIndex).toBeGreaterThanOrEqual(0);
    expect(focusIndex).toBeGreaterThan(deathIndex);
    expect(outcome.state.clock.monthIndex).toBe(1);
  });

  it('[M2-SUCC-01] keeps completed teaching eligibility after its event leaves the rolling window', () => {
    let seedIndex = 0;
    let state: ReturnType<typeof createM1TestWorldWithTrainingTarget>;
    let teacher: (typeof state.characters)[number];
    while (true) {
      state = createM1TestWorldWithTrainingTarget(`m2-disciple-${seedIndex}`, 5000);
      teacher = state.characters[0]!;
      const teacherStream = `character.life.${teacher.characterId}`;
      const probe = RngStreams.fromSnapshot(state.rng);
      for (let month = 0; month < 12; month += 1) probe.nextInt(teacherStream, 10_000);
      if (probe.nextInt(teacherStream, 10_000) < 500) break;
      seedIndex += 1;
      state = createM1TestWorldWithTrainingTarget(`m2-disciple-${seedIndex}`, 5000);
      teacher = state.characters[0]!;
    }
    const learner = state.characters[1]!;
    teacher.skills.ninjutsu!.xp = 100;
    state.goals.find((goal) => goal.actorId === teacher.characterId && goal.kind === 'improve_skill' && goal.targetId === 'ninjutsu')!.progress = 100;
    learner.locationId = teacher.locationId;
    const started = executeCommand(state, command(state, 'm2-disciple-course-start', 'start_teaching', {
      teacherId: teacher.characterId,
      learnerId: learner.characterId,
      skillId: 'ninjutsu',
    }));
    expect(started.result.status).toBe('applied');
    const completed = executeCommand(started.state, command(started.state, 'm2-disciple-course-complete', 'advance', {
      months: 12,
      interruptionPolicy: 'none',
    }));
    const education = 'events' in completed.result
      ? completed.result.events.find((event) => event.type === 'education_completed')
      : undefined;
    expect(education?.type).toBe('education_completed');
    if (education?.type !== 'education_completed') throw new Error('teaching fixture did not complete');

    const archivedState = completed.state;
    const firstFillerSequence = archivedState.eventSequence + 1;
    const fillerEvents: WorldEvent[] = [];
    for (let offset = 0; offset < 1000; offset += 1) {
      const sequence = firstFillerSequence + offset;
      const monthIndex = Math.floor(offset / 77);
      fillerEvents.push({
        eventFormatVersion: 1,
        id: formatSequenceId('evt', sequence),
        sequence,
        monthIndex,
        type: 'month_advanced',
        participants: [],
        causalRefs: [],
        visibility: 'objective',
        payload: { ...monthIndexToCalendar(monthIndex), pulse: 0 },
      });
    }
    archivedState.events = fillerEvents;
    archivedState.eventSequence = fillerEvents.at(-1)!.sequence;
    archivedState.diagnostics.eventsDropped = archivedState.eventSequence - fillerEvents.length;
    teacher = archivedState.characters.find((character) => character.characterId === teacher.characterId)!;
    teacher.birthMonthIndex = archivedState.clock.monthIndex - 959;
    teacher.ageMonths = 959;
    const focused = executeCommand(archivedState, command(archivedState, 'm2-disciple-focus', 'set_focus', {
      characterId: teacher.characterId,
    }));
    if (focused.result.status !== 'applied') throw new Error(JSON.stringify(focused.result));

    const outcome = executeCommand(focused.state, command(focused.state, 'm2-disciple-succession', 'advance', {
      months: 1,
      interruptionPolicy: 'none',
    }));

    expect(outcome.state.events.some((event) => event.id === education.id)).toBe(false);
    expect(outcome.state.characters.find((character) => character.characterId === teacher.characterId)?.status).toBe('deceased');
    expect(outcome.state.focusCharacterId).toBe(learner.characterId);
  });

  it('[M2-LIFE-02] applies interruption trust only to a teaching partner who survives the same-month deaths', () => {
    let seedIndex = 0;
    let state: ReturnType<typeof createM1TestWorldWithTrainingTarget>;
    let teacher: (typeof state.characters)[number];
    let learner: (typeof state.characters)[number];
    const findRoll = (snapshot: typeof state.rng, characterId: string): number =>
      RngStreams.fromSnapshot(snapshot).nextInt(`character.life.${characterId}`, 10_000);
    while (true) {
      state = createM1TestWorldWithTrainingTarget(`m2-paired-death-${seedIndex}`, 5000);
      teacher = state.characters[0]!;
      learner = state.characters[1]!;
      if (findRoll(state.rng, teacher.characterId) < 500 && findRoll(state.rng, learner.characterId) < 500) break;
      seedIndex += 1;
    }
    teacher.birthMonthIndex = -959;
    teacher.ageMonths = 959;
    learner.birthMonthIndex = -959;
    learner.ageMonths = 959;
    teacher.skills.ninjutsu!.xp = 100;
    state.goals.find((goal) => goal.actorId === teacher.characterId && goal.kind === 'improve_skill' && goal.targetId === 'ninjutsu')!.progress = 100;
    learner.locationId = teacher.locationId;
    const started = executeCommand(state, command(state, 'm2-paired-death-start', 'start_teaching', {
      teacherId: teacher.characterId,
      learnerId: learner.characterId,
      skillId: 'ninjutsu',
    }));
    expect(started.result.status).toBe('applied');

    const outcome = executeCommand(started.state, command(started.state, 'm2-paired-death-month', 'advance', {
      months: 1,
      interruptionPolicy: 'none',
    }));
    const deadIds = new Set<string>([teacher.characterId, learner.characterId]);
    const pairedTrustChanges = ('events' in outcome.result ? outcome.result.events : []).filter((event) =>
      event.type === 'relationship_changed' && deadIds.has(event.payload.fromId) && deadIds.has(event.payload.toId),
    );

    expect(outcome.state.characters.filter((character) => deadIds.has(character.characterId)).every((character) => character.status === 'deceased')).toBe(true);
    expect(pairedTrustChanges).toHaveLength(0);
  });
});
