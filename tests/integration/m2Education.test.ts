import { describe, expect, it } from 'vitest';

import { executeCommand } from '../../src/simulation/core/engine';
import { deriveStableId } from '../../src/simulation/core/ids';
import { createPortableArchive } from '../../src/persistence/archive';
import { createM1TestWorldWithTrainingTarget } from '../fixtures/m1Content';

function command(state: ReturnType<typeof createM1TestWorldWithTrainingTarget>, commandId: string, kind: string, payload: unknown) {
  return {
    commandId,
    actorId: state.controllerId,
    expectedRevision: state.revision,
    kind,
    payload,
  };
}

describe('M2 teaching progress', () => {
  it('[M2-EDU-01] returns the exact teaching rejection for every failed precondition without mutation', () => {
    const cases: Array<{ code: string; prepare: (state: ReturnType<typeof createM1TestWorldWithTrainingTarget>, teacherId: string, learnerId: string) => { teacherId: string; learnerId: string; skillId: string } }> = [
      { code: 'UNKNOWN_CHARACTER', prepare: (_state, _teacher, learner) => ({ teacherId: 'character_missing001', learnerId: learner, skillId: 'ninjutsu' }) },
      { code: 'UNKNOWN_CHARACTER', prepare: (_state, teacher, _learner) => ({ teacherId: teacher, learnerId: 'character_missing001', skillId: 'ninjutsu' }) },
      { code: 'CHARACTER_DECEASED', prepare: (state, teacherId, learnerId) => {
        const teacher = state.characters.find((character) => character.characterId === teacherId)!;
        teacher.status = 'deceased';
        teacher.deathMonthIndex = state.clock.monthIndex;
        teacher.deathCause = 'age';
        teacher.goalIds = [];
        if (state.focusCharacterId === teacherId) state.focusCharacterId = null;
        for (const goal of state.goals.filter((candidate) => candidate.actorId === teacherId && candidate.status === 'open')) {
          goal.status = 'completed';
          if (goal.kind === 'improve_skill') {
            goal.progress = goal.targetXP;
            teacher.skills[goal.targetId]!.xp = goal.cycleStartXp + goal.targetXP;
          } else goal.progress = 1;
        }
        return { teacherId, learnerId, skillId: 'ninjutsu' };
      } },
      { code: 'CHARACTER_DECEASED', prepare: (state, teacherId, learnerId) => {
        const learner = state.characters.find((character) => character.characterId === learnerId)!;
        learner.status = 'deceased';
        learner.deathMonthIndex = state.clock.monthIndex;
        learner.deathCause = 'age';
        learner.goalIds = [];
        if (state.focusCharacterId === learnerId) state.focusCharacterId = null;
        for (const goal of state.goals.filter((candidate) => candidate.actorId === learnerId && candidate.status === 'open')) {
          goal.status = 'completed';
          if (goal.kind === 'improve_skill') {
            goal.progress = goal.targetXP;
            learner.skills[goal.targetId]!.xp = goal.cycleStartXp + goal.targetXP;
          } else goal.progress = 1;
        }
        return { teacherId, learnerId, skillId: 'ninjutsu' };
      } },
      { code: 'ACTORS_NOT_DISTINCT', prepare: (_state, teacherId, _learnerId) => ({ teacherId, learnerId: teacherId, skillId: 'ninjutsu' }) },
      { code: 'CHARACTER_BUSY', prepare: (_state, teacherId, learnerId) => ({ teacherId, learnerId, skillId: 'ninjutsu' }) },
      { code: 'CHARACTERS_NOT_COLOCATED', prepare: (state, _teacherId, learnerId) => {
        state.characters.find((character) => character.characterId === learnerId)!.locationId = 'm1test:location-river';
        return { teacherId: state.characters[0]!.characterId, learnerId, skillId: 'ninjutsu' };
      } },
      { code: 'UNKNOWN_SKILL', prepare: (_state, teacherId, learnerId) => ({ teacherId, learnerId, skillId: 'm1test:skill-missing' }) },
      { code: 'TEACHER_SKILL_UNREGISTERED', prepare: (state, teacherId, learnerId) => {
        const teacher = state.characters.find((character) => character.characterId === teacherId)!;
        delete teacher.skills.ninjutsu;
        const goal = state.goals.find((candidate) => candidate.actorId === teacherId && candidate.kind === 'improve_skill' && candidate.targetId === 'ninjutsu')!;
        state.goals = state.goals.filter((candidate) => candidate.goalId !== goal.goalId);
        teacher.goalIds = teacher.goalIds.filter((goalId) => goalId !== goal.goalId);
        return { teacherId, learnerId, skillId: 'ninjutsu' };
      } },
      { code: 'TEACHER_SKILL_BELOW_THRESHOLD', prepare: (state, teacherId, learnerId) => {
        const teacher = state.characters.find((character) => character.characterId === teacherId)!;
        teacher.skills.ninjutsu!.xp = 99;
        state.goals.find((goal) => goal.actorId === teacherId && goal.kind === 'improve_skill' && goal.targetId === 'ninjutsu')!.progress = 99;
        return { teacherId, learnerId, skillId: 'ninjutsu' };
      } },
      { code: 'LEARNER_SKILL_UNREGISTERED', prepare: (state, teacherId, learnerId) => {
        const learner = state.characters.find((character) => character.characterId === learnerId)!;
        delete learner.skills.ninjutsu;
        const goal = state.goals.find((candidate) => candidate.actorId === learnerId && candidate.kind === 'improve_skill' && candidate.targetId === 'ninjutsu')!;
        state.goals = state.goals.filter((candidate) => candidate.goalId !== goal.goalId);
        learner.goalIds = learner.goalIds.filter((goalId) => goalId !== goal.goalId);
        return { teacherId, learnerId, skillId: 'ninjutsu' };
      } },
      { code: 'LEARNER_GOAL_MISSING', prepare: (state, teacherId, learnerId) => {
        const learner = state.characters.find((character) => character.characterId === learnerId)!;
        const goal = state.goals.find((candidate) => candidate.actorId === learnerId && candidate.kind === 'improve_skill' && candidate.targetId === 'ninjutsu')!;
        state.goals = state.goals.filter((candidate) => candidate.goalId !== goal.goalId);
        learner.goalIds = learner.goalIds.filter((goalId) => goalId !== goal.goalId);
        return { teacherId, learnerId, skillId: 'ninjutsu' };
      } },
    ];

    for (const [index, entry] of cases.entries()) {
      const state = createM1TestWorldWithTrainingTarget(`m2-teaching-rejection-${index}`, 5000);
      const teacher = state.characters[0]!;
      const learner = state.characters[1]!;
      const teacherGoal = state.goals.find((goal) => goal.actorId === teacher.characterId && goal.kind === 'improve_skill' && goal.targetId === 'ninjutsu')!;
      teacher.skills.ninjutsu!.xp = 100;
      teacherGoal.progress = 100;
      learner.locationId = teacher.locationId;

      let candidateState = state;
      if (entry.code === 'CHARACTER_BUSY') {
        const first = executeCommand(candidateState, command(candidateState, `m2-teaching-busy-first-${index}`, 'start_teaching', {
          teacherId: teacher.characterId,
          learnerId: learner.characterId,
          skillId: 'ninjutsu',
        }));
        candidateState = first.state;
      }
      const payload = entry.prepare(candidateState, teacher.characterId, learner.characterId);
      const outcome = executeCommand(candidateState, command(candidateState, `m2-teaching-rejection-${index}`, 'start_teaching', payload));

      expect(outcome.result, entry.code).toMatchObject({ status: 'rejected', code: entry.code });
      expect(outcome.state).toBe(candidateState);
    }
  });

  it('[M2-EDU-02] awards one lesson through the M1 skill-goal progress path', () => {
    const state = createM1TestWorldWithTrainingTarget('m2-teaching-one-lesson', 1000);
    const teacher = state.characters[0]!;
    const learner = state.characters[1]!;
    const teacherGoal = state.goals.find((goal) =>
      goal.actorId === teacher.characterId && goal.kind === 'improve_skill' && goal.targetId === 'ninjutsu',
    );
    const learnerGoal = state.goals.find((goal) =>
      goal.actorId === learner.characterId && goal.kind === 'improve_skill' && goal.targetId === 'ninjutsu',
    );
    if (!teacherGoal || !learnerGoal) throw new Error('teaching fixture requires matching skill goals');

    teacher.skills.ninjutsu!.xp = 100;
    teacherGoal.progress = 100;
    learner.locationId = teacher.locationId;
    const started = executeCommand(state, command(state, 'm2-teaching-one-lesson-start', 'start_teaching', {
      teacherId: teacher.characterId,
      learnerId: learner.characterId,
      skillId: 'ninjutsu',
    }));
    expect(started.result.status).toBe('applied');
    const startEvent = started.state.events.find((event) =>
      event.type === 'education_started' && event.payload.activityId === started.state.activities[0]?.activityId,
    );
    expect(startEvent).toBeDefined();
    expect(started.state.activities[0]).toHaveProperty('startEventId', startEvent!.id);
    expect(started.state.events.some((event) => event.type === 'activity_started')).toBe(false);

    const advanced = executeCommand(started.state, command(started.state, 'm2-teaching-one-lesson-advance', 'advance', {
      months: 1,
      interruptionPolicy: 'none',
    }));
    expect(advanced.result.status).toBe('applied');

    const taught = advanced.state.characters.find((character) => character.characterId === learner.characterId)!;
    const unchangedTeacher = advanced.state.characters.find((character) => character.characterId === teacher.characterId)!;
    const progressEvents = advanced.state.events.slice(state.events.length + 1)
      .filter((event) => 'payload' in event && 'activityId' in event.payload && event.payload.activityId === started.state.activities[0]?.activityId);
    const skillProgress = progressEvents.find((event) => event.type === 'skill_progressed');
    const educationProgress = progressEvents.find((event) => event.type === 'education_progressed');

    expect(taught.skills.ninjutsu?.xp).toBe(150);
    expect(advanced.state.goals.find((goal) => goal.goalId === learnerGoal.goalId)?.progress).toBe(150);
    expect(unchangedTeacher.skills.ninjutsu?.xp).toBe(100);
    expect(advanced.state.activities.find((activity) => activity.activityId === started.state.activities[0]?.activityId))
      .toMatchObject({ progress: 1, remainingMonths: 11 });
    expect(skillProgress).toBeDefined();
    expect(educationProgress).toMatchObject({
      type: 'education_progressed',
      payload: { xpDelta: 150, xpTotal: 150, remainingMonths: 11 },
      causalRefs: [startEvent!.id],
    });
    expect(skillProgress!.sequence).toBeLessThan(educationProgress!.sequence);
  });

  it('[M2-EDU-02] completes the course through the M1 goal-cycle path when the skill target is reached', () => {
    const state = createM1TestWorldWithTrainingTarget('m2-teaching-goal-reached', 300);
    const teacher = state.characters[0]!;
    const learner = state.characters[1]!;
    const originalGoal = state.goals.find((goal) =>
      goal.actorId === learner.characterId && goal.kind === 'improve_skill' && goal.targetId === 'ninjutsu',
    );
    if (!originalGoal) throw new Error('teaching fixture requires a learner skill goal');

    teacher.skills.ninjutsu!.xp = 100;
    state.goals.find((goal) => goal.actorId === teacher.characterId && goal.kind === 'improve_skill' && goal.targetId === 'ninjutsu')!.progress = 100;
    learner.locationId = teacher.locationId;
    const started = executeCommand(state, command(state, 'm2-teaching-goal-reached-start', 'start_teaching', {
      teacherId: teacher.characterId,
      learnerId: learner.characterId,
      skillId: 'ninjutsu',
    }));
    expect(started.result.status).toBe('applied');
    const startEvent = started.state.events.find((event) =>
      event.type === 'education_started' && event.payload.activityId === started.state.activities[0]?.activityId,
    )!;
    const advance = executeCommand(started.state, command(started.state, 'm2-teaching-goal-reached-advance', 'advance', {
      months: 2,
      interruptionPolicy: 'none',
    }));

    expect(advance.result.status).toBe('applied');
    const events = advance.state.events.filter((event) => event.sequence > started.state.eventSequence);
    const teachingActivityId = started.state.activities[0]!.activityId;
    const skillProgress = events.filter((event) => event.type === 'skill_progressed' && event.payload.activityId === teachingActivityId);
    const educationProgress = events.filter((event) => event.type === 'education_progressed' && event.payload.activityId === teachingActivityId);
    const activityCompleted = events.find((event) => event.type === 'activity_completed' && event.payload.activityId === teachingActivityId);
    const goalCompleted = events.find((event) => event.type === 'goal_cycle_completed');
    const educationCompleted = events.find((event) => event.type === 'education_completed');
    const learnerAfter = advance.state.characters.find((character) => character.characterId === learner.characterId)!;
    const nextGoal = advance.state.goals.find((goal) =>
      goal.actorId === learner.characterId && goal.kind === 'improve_skill' && goal.targetId === 'ninjutsu' && goal.status === 'open',
    );

    expect(skillProgress).toHaveLength(2);
    expect(educationProgress).toHaveLength(2);
    expect(learnerAfter.skills.ninjutsu?.xp).toBe(300);
    expect(advance.state.goals.find((goal) => goal.goalId === originalGoal.goalId)).toMatchObject({ status: 'completed', progress: 300 });
    expect(nextGoal).toMatchObject({ cycleIndex: originalGoal.cycleIndex + 1, cycleStartXp: 300, progress: 0 });
    expect(activityCompleted?.sequence).toBeLessThan(goalCompleted!.sequence);
    expect(goalCompleted?.sequence).toBeLessThan(educationCompleted!.sequence);
    expect(educationCompleted).toMatchObject({
      type: 'education_completed',
      payload: { outcome: 'goal_reached', goalId: originalGoal.goalId },
      causalRefs: [startEvent.id, educationProgress.at(-1)!.id],
    });
    expect(advance.state.activities.some((activity) => activity.activityId === teachingActivityId)).toBe(false);
    expect(learnerAfter.activeActivityId).toBeNull();
  });

  it('[M2-EDU-02] settles every activity progress event before any same-month completion effects', () => {
    const state = createM1TestWorldWithTrainingTarget('m2-phase-order', 150);
    const teacher = state.characters[0]!;
    const learner = state.characters[1]!;
    const independentNpcId = state.characters[2]!.characterId;
    const teacherGoal = state.goals.find((goal) =>
      goal.actorId === teacher.characterId && goal.kind === 'improve_skill' && goal.targetId === 'ninjutsu',
    )!;
    const independentGoal = state.goals.find((goal) =>
      goal.actorId === independentNpcId && goal.kind === 'improve_skill' && goal.targetId === 'ninjutsu',
    )!;
    teacher.skills.ninjutsu!.xp = 100;
    teacherGoal.progress = 100;
    learner.locationId = teacher.locationId;
    const teachingStart = executeCommand(state, command(state, 'm2-phase-order-teaching-start', 'start_teaching', {
      teacherId: teacher.characterId,
      learnerId: learner.characterId,
      skillId: 'ninjutsu',
    }));
    expect(teachingStart.result.status).toBe('applied');

    const independentNpc = teachingStart.state.characters.find((character) => character.characterId === independentNpcId)!;
    const trainingActivityId = deriveStableId('activity', `${state.worldId}|m2-phase-order-independent-training`);
    independentNpc.activeActivityId = trainingActivityId;
    teachingStart.state.activities.push({
      activityId: trainingActivityId,
      actorId: independentNpc.characterId,
      goalId: independentGoal.goalId,
      targetId: 'ninjutsu',
      startMonthIndex: 0,
      durationMonths: 1,
      remainingMonths: 1,
      progress: 0,
      status: 'active',
      outcome: null,
      interruptionPolicy: 'none',
      resourceReservations: [],
      kind: 'train',
    });

    const advance = executeCommand(teachingStart.state, command(teachingStart.state, 'm2-phase-order-advance', 'advance', {
      months: 1,
      interruptionPolicy: 'none',
    }));
    expect(advance.result.status).toBe('applied');
    const teachingActivityId = teachingStart.state.activities.find((activity) => activity.kind === 'teach')!.activityId;
    const monthEvents = advance.state.events.filter((event) => event.monthIndex === 1);
    const independentProgress = monthEvents.find((event) =>
      event.type === 'skill_progressed' && event.payload.activityId === trainingActivityId,
    );
    const teachingCompletion = monthEvents.find((event) =>
      event.type === 'education_completed' && event.payload.activityId === teachingActivityId,
    );
    const teachingActivityCompleted = monthEvents.find((event) =>
      event.type === 'activity_completed' && event.payload.activityId === teachingActivityId,
    );

    expect(independentProgress).toBeDefined();
    expect(independentProgress!.sequence).toBeLessThan(teachingActivityCompleted!.sequence);
    expect(independentProgress!.sequence).toBeLessThan(teachingCompletion!.sequence);
    expect(teachingActivityCompleted!.sequence).toBeLessThan(teachingCompletion!.sequence);
  });

  it('[M2-EDU-02/REL-02/MEM-01] completes twelve lessons, updates both directions and records event memories', () => {
    const state = createM1TestWorldWithTrainingTarget('m2-teaching-completion', 5000);
    const teacher = state.characters[0]!;
    const learner = state.characters[1]!;
    const teacherGoal = state.goals.find((goal) =>
      goal.actorId === teacher.characterId && goal.kind === 'improve_skill' && goal.targetId === 'ninjutsu',
    );
    const learnerGoal = state.goals.find((goal) =>
      goal.actorId === learner.characterId && goal.kind === 'improve_skill' && goal.targetId === 'ninjutsu',
    );
    if (!teacherGoal || !learnerGoal) throw new Error('teaching fixture requires matching skill goals');

    teacher.skills.ninjutsu!.xp = 100;
    teacherGoal.progress = 100;
    learner.locationId = teacher.locationId;
    const started = executeCommand(state, command(state, 'm2-teaching-completion-start', 'start_teaching', {
      teacherId: teacher.characterId,
      learnerId: learner.characterId,
      skillId: 'ninjutsu',
    }));
    expect(started.result.status).toBe('applied');
    const startEventSequence = started.state.eventSequence;
    const startEvent = started.state.events.find((event) =>
      event.type === 'education_started' && event.payload.activityId === started.state.activities[0]?.activityId,
    )!;

    const advanced = executeCommand(started.state, command(started.state, 'm2-teaching-completion-advance', 'advance', {
      months: 12,
      interruptionPolicy: 'none',
    }));

    expect(advanced.result.status).toBe('applied');
    const learnerAfter = advanced.state.characters.find((character) => character.characterId === learner.characterId)!;
    const teacherAfter = advanced.state.characters.find((character) => character.characterId === teacher.characterId)!;
    const teachingActivity = started.state.activities[0]!;
    const events = advanced.state.events.filter((event) => event.sequence > startEventSequence);
    const lessonProgress = events.filter((event) => event.type === 'education_progressed' && event.payload.activityId === teachingActivity.activityId);
    const skillProgress = events.filter((event) => event.type === 'skill_progressed' && event.payload.activityId === teachingActivity.activityId);
    const completion = events.find((event) => event.type === 'education_completed' && event.payload.activityId === teachingActivity.activityId);
    const relationshipChanges = events.filter((event) => event.type === 'relationship_changed');
    const memories = (advanced.state as typeof advanced.state & {
      memories: Array<{ ownerId: string; eventId: string; salience: number; confidence: number; recordedMonthIndex: number }>;
      mentorLinks: Array<{ teacherId: string; learnerId: string; establishedMonthIndex: number; educationEventId: string }>;
    }).memories;
    const mentorLinks = (advanced.state as typeof advanced.state & {
      mentorLinks: Array<{ teacherId: string; learnerId: string; establishedMonthIndex: number; educationEventId: string }>;
    }).mentorLinks;

    expect(lessonProgress).toHaveLength(12);
    expect(skillProgress).toHaveLength(12);
    for (let index = 0; index < 12; index += 1) {
      expect(skillProgress[index]!.sequence).toBeLessThan(lessonProgress[index]!.sequence);
      expect(lessonProgress[index]).toMatchObject({
        payload: { xpDelta: 150, xpTotal: (index + 1) * 150, remainingMonths: 11 - index },
        causalRefs: [startEvent.id],
      });
    }
    expect(learnerAfter.skills.ninjutsu?.xp).toBe(1800);
    expect(advanced.state.goals.find((goal) => goal.goalId === learnerGoal.goalId)?.progress).toBe(1800);
    expect(teacherAfter.skills.ninjutsu?.xp).toBe(100);
    expect(advanced.state.activities.some((activity) => activity.activityId === teachingActivity.activityId)).toBe(false);
    expect(learnerAfter.activeActivityId).toBeNull();
    expect(teacherAfter.activeActivityId).toBeNull();
    expect(completion).toMatchObject({
      type: 'education_completed',
      payload: { outcome: 'completed', goalId: learnerGoal.goalId },
      causalRefs: [startEvent.id, lessonProgress.at(-1)!.id],
    });
    const activityCompleted = events.find((event) => event.type === 'activity_completed' && event.payload.activityId === teachingActivity.activityId);
    expect(activityCompleted?.sequence).toBeLessThan(completion!.sequence);

    const relationValues = advanced.state.relationships.map((relationship) => ({
      fromId: relationship.fromId,
      toId: relationship.toId,
      trust: relationship.trust,
      affection: relationship.affection,
      obligation: relationship.obligation,
    }));
    expect(relationValues).toContainEqual({
      fromId: learner.characterId,
      toId: teacher.characterId,
      trust: 50,
      affection: 0,
      obligation: 25,
    });
    expect(relationValues).toContainEqual({
      fromId: teacher.characterId,
      toId: learner.characterId,
      trust: 0,
      affection: 25,
      obligation: 0,
    });
    expect(relationshipChanges).toHaveLength(2);
    expect(relationshipChanges.every((event) => event.causalRefs.includes(completion!.id))).toBe(true);
    expect(mentorLinks).toEqual([{
      teacherId: teacher.characterId,
      learnerId: learner.characterId,
      establishedMonthIndex: 12,
      educationEventId: completion!.id,
    }]);

    const expectedMemoryEvents = [completion!, ...relationshipChanges];
    expect(memories).toHaveLength(6);
    for (const event of expectedMemoryEvents) {
      const eventMemories = memories.filter((memory) => memory.eventId === event.id);
      expect(eventMemories).toHaveLength(2);
      expect(eventMemories.map((memory) => memory.ownerId).sort()).toEqual([teacher.characterId, learner.characterId].sort());
      expect(eventMemories.every((memory) => memory.confidence === 10_000)).toBe(true);
      expect(eventMemories.every((memory) => memory.recordedMonthIndex === event.monthIndex)).toBe(true);
      expect(eventMemories.every((memory) => memory.salience === (event.type === 'education_completed' ? 5000 : 2500))).toBe(true);
    }
    expect(events.findIndex((event) => event.type === 'education_completed'))
      .toBeLessThan(events.findIndex((event) => event.type === 'relationship_changed'));
    expect(advanced.state.activities.find((activity) => activity.activityId === teachingActivity.activityId)).toBeUndefined();
    expect(createPortableArchive(advanced.state, 1_700_000_000_000, advanced.state.events).objectiveHistory.events)
      .toEqual(advanced.state.events);
  }, 120_000);
});
