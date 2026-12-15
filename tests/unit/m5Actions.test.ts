import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import {
  M5_EVENT_FORMAT_VERSION,
  M5_MAX_PLAYER_ACTION_COMMAND_EVENTS,
  m5EmittedEventSchema,
} from '../../src/simulation/core/m5Types';
import { M5_REJECTION_CODES, type M5RejectionCode } from '../../src/simulation/core/m5Commands';
import { CommandRejection, type M2Command } from '../../src/simulation/core/commands';
import { deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';
import { RngStreams } from '../../src/simulation/core/rng';
import {
  activitySchema,
  goalSchema,
  type WorldEvent,
  type WorldState,
} from '../../src/simulation/core/types';
import { createM3MapRegistry, type M1Content } from '../../src/simulation/core/registry';
import { applyM2Command } from '../../src/simulation/characters/m2Lifecycle';
import { progressM1Activities } from '../../src/simulation/characters/monthly';
import { calculateTrainingXp } from '../../src/simulation/characters/training';
import { findRoute } from '../../src/simulation/travel/pathfinding';
import {
  resolveAvoidConflict,
  resolveStartFreeTravel,
  resolveStartTeaching,
  resolveStartTraining,
  type M5ActionCharacter,
  type M5ActionEventDraft,
  type M5ActionGoalRecord,
  type M5ActionOperation,
  type M5ActionOutcome,
  type M5ActionWorldState,
} from '../../src/simulation/actions/m5Actions';

const LOC_A = 'm1test:location-a';
const LOC_B = 'm1test:location-b';
const LOC_C = 'm1test:location-c';
const LOC_ISOLATED = 'm1test:location-isolated';

const ALICE = 'character_aaa';
const BOB = 'character_bbb';
const CAROL = 'character_ccc';
const DAVE = 'character_ddd';

const M2_RULES: M1Content['m2Rules'] = {
  minBiologicalParentAgeMonths: 144,
  mutationNumerator: 1,
  mutationDenominator: 10,
  mutationDeltaMin: -10,
  mutationDeltaMax: 10,
  teachingDurationMonths: 12,
  teacherMinXp: 100,
  teachingXpMultiplierBP: 5000,
  completionLearnerToTeacherTrustDelta: 100,
  completionLearnerToTeacherObligationDelta: 100,
  completionTeacherToLearnerAffectionDelta: 100,
  interruptionSurvivorToDeceasedTrustDelta: 0,
  mortalityBands: [{ maxAgeMonthsExclusive: null, hazardBP: 0 }],
};

function makeContent(overrides: Partial<M1Content> = {}): M1Content {
  return {
    locations: [LOC_A, LOC_B, LOC_C, LOC_ISOLATED].map((locationId) => ({
      locationId,
      displayKey: `location.${locationId}`,
    })),
    routeEdges: [
      { edgeId: 'm1test:edge-a-b', fromLocationId: LOC_A, toLocationId: LOC_B, durationMonths: 2 },
      { edgeId: 'm1test:edge-b-c', fromLocationId: LOC_B, toLocationId: LOC_C, durationMonths: 3 },
      { edgeId: 'm1test:edge-a-c', fromLocationId: LOC_A, toLocationId: LOC_C, durationMonths: 10 },
      { edgeId: 'm1test:edge-c-b', fromLocationId: LOC_C, toLocationId: LOC_B, durationMonths: 1 },
    ],
    goalTemplates: [
      { templateGoalId: 'm1test:goal-train-ninjutsu', kind: 'improve_skill', skillId: 'ninjutsu', targetXP: 100 },
      { templateGoalId: 'm1test:goal-train-taijutsu', kind: 'improve_skill', skillId: 'taijutsu', targetXP: 100 },
      { templateGoalId: 'm1test:goal-train-genjutsu', kind: 'improve_skill', skillId: 'genjutsu', targetXP: 100 },
      { templateGoalId: 'm1test:goal-travel', kind: 'reach_location', targetLocationIds: [LOC_A, LOC_B, LOC_C] },
    ],
    characterTemplates: [],
    m2Rules: M2_RULES,
    ...overrides,
  };
}

function improveSkillGoal(
  goalId: string,
  actorId: string,
  skillId: string,
  overrides: Partial<Extract<M5ActionGoalRecord, { kind: 'improve_skill' }>> = {},
): M5ActionGoalRecord {
  return {
    goalId,
    templateGoalId: `m1test:goal-train-${skillId}`,
    actorId,
    kind: 'improve_skill',
    targetId: skillId,
    status: 'open',
    cycleIndex: 0,
    cycleStartXp: 0,
    progress: 0,
    targetXP: 100,
    createdMonthIndex: 0,
    waitMonths: 0,
    ...overrides,
  };
}

function reachLocationGoal(
  goalId: string,
  actorId: string,
  targetId: string,
  overrides: Partial<Extract<M5ActionGoalRecord, { kind: 'reach_location' }>> = {},
): M5ActionGoalRecord {
  return {
    goalId,
    templateGoalId: 'm1test:goal-travel',
    actorId,
    kind: 'reach_location',
    targetId,
    status: 'open',
    cycleIndex: 0,
    cycleOffset: 0,
    progress: 0,
    createdMonthIndex: 0,
    waitMonths: 0,
    ...overrides,
  };
}

function makeCharacter(
  characterId: string,
  overrides: Partial<M5ActionCharacter> = {},
): M5ActionCharacter {
  return {
    characterId,
    status: 'living',
    locationId: LOC_A,
    activeActivityId: null,
    aptitudeBP: 10000,
    ageMonths: 240,
    skills: { ninjutsu: { xp: 20 }, taijutsu: { xp: 0 } },
    goalIds: [`goal_${characterId}_ninjutsu`, `goal_${characterId}_taijutsu`],
    ...overrides,
  };
}

function makeState(overrides: Partial<M5ActionWorldState> = {}): M5ActionWorldState {
  return {
    worldId: 'world_aaaaaaaaaaaa',
    clock: { monthIndex: 5 },
    eventSequence: 10,
    characters: [
      makeCharacter(ALICE, { goalIds: ['goal_aaa_ninjutsu', 'goal_aaa_taijutsu'] }),
      makeCharacter(BOB, {
        skills: { ninjutsu: { xp: 500 }, taijutsu: { xp: 500 } },
        goalIds: ['goal_bbb_ninjutsu', 'goal_bbb_taijutsu'],
      }),
      makeCharacter(CAROL, {
        skills: { ninjutsu: { xp: 0 }, taijutsu: { xp: 0 } },
        goalIds: ['goal_ccc_ninjutsu', 'goal_ccc_taijutsu'],
      }),
      makeCharacter(DAVE, { status: 'deceased', goalIds: [], skills: { ninjutsu: { xp: 0 } } }),
    ],
    goals: [
      improveSkillGoal('goal_aaa_ninjutsu', ALICE, 'ninjutsu', { progress: 20 }),
      improveSkillGoal('goal_aaa_taijutsu', ALICE, 'taijutsu'),
      improveSkillGoal('goal_bbb_ninjutsu', BOB, 'ninjutsu', {
        cycleStartXp: 400, progress: 100, targetXP: 200,
      }),
      improveSkillGoal('goal_bbb_taijutsu', BOB, 'taijutsu', {
        cycleStartXp: 400, progress: 100, targetXP: 200,
      }),
      improveSkillGoal('goal_ccc_ninjutsu', CAROL, 'ninjutsu'),
      improveSkillGoal('goal_ccc_taijutsu', CAROL, 'taijutsu'),
    ],
    activities: [],
    ...overrides,
  };
}

function withCharacter(
  state: M5ActionWorldState,
  characterId: string,
  patch: Partial<M5ActionCharacter>,
): M5ActionWorldState {
  return {
    ...state,
    characters: state.characters.map((character) => character.characterId === characterId
      ? { ...character, ...patch }
      : character),
  };
}

function withGoals(
  state: M5ActionWorldState,
  actorId: string,
  goals: readonly M5ActionGoalRecord[],
): M5ActionWorldState {
  const retained = state.goals.filter((goal) => goal.actorId !== actorId);
  const goalIds = goals.filter((goal) => goal.status === 'open').map((goal) => goal.goalId);
  return withCharacter(
    { ...state, goals: [...retained, ...goals] },
    actorId,
    { goalIds },
  );
}

type MutableActionState = {
  worldId: string;
  clock: { monthIndex: number };
  eventSequence: number;
  characters: Array<{
    characterId: string;
    status: 'living' | 'deceased';
    locationId: string;
    activeActivityId: string | null;
    aptitudeBP: number;
    ageMonths: number;
    skills: Record<string, { xp: number }>;
    goalIds: string[];
  }>;
  goals: Array<Record<string, unknown>>;
  activities: Array<Record<string, unknown>>;
};

function commitOperations(
  state: M5ActionWorldState,
  operations: readonly M5ActionOperation[],
): MutableActionState {
  const next = structuredClone(state) as unknown as MutableActionState;
  for (const operation of operations) {
    if (operation.kind === 'add_goal') {
      next.goals.push(structuredClone(operation.goal) as unknown as Record<string, unknown>);
    } else if (operation.kind === 'set_goal_ids') {
      const character = next.characters.find((candidate) => candidate.characterId === operation.characterId);
      if (character) character.goalIds = [...operation.goalIds];
    } else if (operation.kind === 'add_activity') {
      next.activities.push(structuredClone(operation.activity) as unknown as Record<string, unknown>);
    } else {
      const character = next.characters.find((candidate) => candidate.characterId === operation.characterId);
      if (character) character.activeActivityId = operation.activityId;
    }
  }
  return next;
}

function eventTypeOf(event: M5ActionEventDraft): string {
  return event.type;
}

function expectValidV5Event(event: M5ActionEventDraft, monthIndex: number, commandId: string): void {
  const wrapped = {
    eventFormatVersion: M5_EVENT_FORMAT_VERSION,
    id: formatSequenceId('evt', 1),
    monthIndex,
    sequence: 1,
    participants: event.participants,
    causalRefs: event.causalRefs,
    visibility: 'objective',
    budgetClass: event.budgetClass,
    commandExecutionId: commandId,
    type: event.type,
    payload: event.payload,
  };
  expect(m5EmittedEventSchema.safeParse(wrapped).success, `${event.type}: ${JSON.stringify(wrapped)}`).toBe(true);
}

function applyOutcome(
  state: M5ActionWorldState,
  outcome: M5ActionOutcome,
): MutableActionState {
  if (!outcome.ok) throw new Error(`Expected success, got ${outcome.code}`);
  expect(outcome.events).toHaveLength(1);
  expect(outcome.revisionDelta).toBe(1);
  return commitOperations(state, outcome.operations);
}

describe('M5-15 player action rule slices', () => {
  describe('start_training', () => {
    it('starts an M1 train activity on the matching open improve_skill goal and emits training_started', () => {
      const state = makeState();
      const content = makeContent();
      const outcome = resolveStartTraining({
        state,
        content,
        commandId: 'cmd_train_alice_1',
        payload: { actingCharacterId: ALICE, skillId: 'ninjutsu' },
      });
      expect(outcome.ok).toBe(true);
      if (!outcome.ok) return;
      expect(outcome.events).toHaveLength(1);
      const event = outcome.events[0]!;
      expect(event.type).toBe('training_started');
      expect(event.budgetClass).toBe('player_action');
      expect(event.causalRefs).toEqual([]);
      expect(event.participants).toEqual([{ kind: 'character', id: ALICE }]);
      expect(event.payload).toEqual({
        characterId: ALICE,
        activityId: expect.any(String),
        goalId: 'goal_aaa_ninjutsu',
        skillId: 'ninjutsu',
      });
      expect(outcome.operations.map((operation) => operation.kind)).toEqual([
        'add_activity',
        'set_active_activity',
      ]);
      const addActivity = outcome.operations.find((operation) => operation.kind === 'add_activity');
      expect(addActivity).toBeDefined();
      if (addActivity?.kind !== 'add_activity') return;
      expect(activitySchema.safeParse(addActivity.activity).success).toBe(true);
      expect(addActivity.activity).toMatchObject({
        actorId: ALICE,
        goalId: 'goal_aaa_ninjutsu',
        targetId: 'ninjutsu',
        startMonthIndex: 5,
        durationMonths: 1,
        remainingMonths: 1,
        progress: 0,
        status: 'active',
        outcome: null,
        interruptionPolicy: 'none',
        resourceReservations: [],
        kind: 'train',
      });
      expectValidV5Event(event, 5, 'cmd_train_alice_1');
      expect(outcome.operations.some((operation) => operation.kind === 'add_activity'
        && operation.activity.activityId === (event.payload as { activityId: string }).activityId)).toBe(true);
    });

    it('creates a deterministic improve_skill goal when the character has no matching open goal', () => {
      const state = withGoals(makeState(), ALICE, [
        improveSkillGoal('goal_aaa_ninjutsu', ALICE, 'ninjutsu', { progress: 20 }),
        improveSkillGoal('goal_aaa_taijutsu_prev', ALICE, 'taijutsu', {
          status: 'completed', progress: 100, targetXP: 100,
        }),
      ]);
      const content = makeContent();
      const first = resolveStartTraining({
        state,
        content,
        commandId: 'cmd_train_alice_new_goal',
        payload: { actingCharacterId: ALICE, skillId: 'taijutsu' },
      });
      const second = resolveStartTraining({
        state,
        content,
        commandId: 'cmd_train_alice_new_goal',
        payload: { actingCharacterId: ALICE, skillId: 'taijutsu' },
      });
      expect(first).toEqual(second);
      expect(first.ok).toBe(true);
      if (!first.ok) return;
      expect(first.operations.map((operation) => operation.kind)).toEqual([
        'add_goal',
        'set_goal_ids',
        'add_activity',
        'set_active_activity',
      ]);
      const addGoal = first.operations[0]!;
      if (addGoal.kind !== 'add_goal') return;
      expect(goalSchema.safeParse(addGoal.goal).success).toBe(true);
      expect(addGoal.goal).toMatchObject({
        actorId: ALICE,
        kind: 'improve_skill',
        targetId: 'taijutsu',
        status: 'open',
        cycleIndex: 1,
        cycleStartXp: 0,
        progress: 0,
        targetXP: 100,
        createdMonthIndex: 5,
        waitMonths: 0,
      });
      expect((addGoal.goal as { goalId: string }).goalId).toBe(
        deriveStableId('goal', `${ALICE}|m1test:goal-train-taijutsu|1`),
      );
      const setGoalIds = first.operations[1]!;
      if (setGoalIds.kind !== 'set_goal_ids') return;
      expect(setGoalIds.goalIds).toEqual(['goal_aaa_ninjutsu', (addGoal.goal as { goalId: string }).goalId].sort());
      const event = first.events[0]!;
      expect(event.payload).toMatchObject({ goalId: (addGoal.goal as { goalId: string }).goalId });
    });

    it('reuses an existing goal record and preserves M1 monthly training XP semantics', () => {
      const state = makeState();
      const content = makeContent();
      const outcome = resolveStartTraining({
        state,
        content,
        commandId: 'cmd_train_progress',
        payload: { actingCharacterId: ALICE, skillId: 'ninjutsu' },
      });
      const draft = applyOutcome(state, outcome);
      const events: WorldEvent[] = [];
      const emit = (input: unknown): WorldEvent => {
        const event = {
          ...(input as Record<string, unknown>),
          id: formatSequenceId('evt', events.length + 1),
          sequence: events.length + 1,
        } as unknown as WorldEvent;
        events.push(event);
        return event;
      };
      progressM1Activities(draft as unknown as WorldState, content, emit);
      const alice = draft.characters.find((character) => character.characterId === ALICE)!;
      const delta = calculateTrainingXp(10000, 240);
      expect(delta).toBe(100);
      expect(alice.skills.ninjutsu).toEqual({ xp: 120 });
      const goal = draft.goals.find((candidate) => candidate.goalId === 'goal_aaa_ninjutsu') as unknown as {
        progress: number;
        status: string;
      };
      expect(goal.progress).toBe(100);
      expect(goal.status).toBe('completed');
      expect(alice.activeActivityId).toBeNull();
      expect(draft.activities).toHaveLength(0);
      expect(events.map((event) => event.type)).toContain('skill_progressed');
      expect(events.map((event) => event.type)).toContain('activity_completed');
    });

    it('rejects every invalid precondition with the frozen contract code and no mutation', () => {
      const content = makeContent();
      const cases: Array<{ code: M5RejectionCode; state: M5ActionWorldState; actingCharacterId: string; skillId: string }> = [
        { code: 'UNKNOWN_CHARACTER', state: makeState(), actingCharacterId: 'character_missing', skillId: 'ninjutsu' },
        { code: 'CHARACTER_DECEASED', state: makeState(), actingCharacterId: DAVE, skillId: 'ninjutsu' },
        {
          code: 'CHARACTER_BUSY',
          state: withCharacter(makeState(), ALICE, { activeActivityId: 'activity_busy' }),
          actingCharacterId: ALICE,
          skillId: 'ninjutsu',
        },
        {
          code: 'CHARACTER_BUSY',
          state: {
            ...makeState(),
            activities: [{
              activityId: 'activity_busy_teach',
              actorId: BOB,
              goalId: 'goal_bbb_ninjutsu',
              kind: 'teach',
              teacherId: ALICE,
              learnerId: BOB,
            }],
          },
          actingCharacterId: ALICE,
          skillId: 'ninjutsu',
        },
        { code: 'UNKNOWN_SKILL', state: makeState(), actingCharacterId: ALICE, skillId: 'missing-skill' },
        { code: 'UNKNOWN_SKILL', state: makeState(), actingCharacterId: ALICE, skillId: 'genjutsu' },
        { code: 'UNKNOWN_SKILL', state: makeState(), actingCharacterId: CAROL, skillId: 'genjutsu' },
        {
          code: 'GOAL_CAPACITY',
          state: withGoals(
            withCharacter(makeState(), ALICE, { goalIds: [] }),
            ALICE,
            Array.from({ length: 8 }, (_, index) => reachLocationGoal(`goal_full_${index}`, ALICE, LOC_B)),
          ),
          actingCharacterId: ALICE,
          skillId: 'ninjutsu',
        },
      ];
      for (const entry of cases) {
        const before = structuredClone(entry.state);
        const outcome = resolveStartTraining({
          state: entry.state,
          content,
          commandId: `cmd_reject_${entry.code}`,
          payload: { actingCharacterId: entry.actingCharacterId, skillId: entry.skillId },
        });
        expect(outcome.ok, entry.code).toBe(false);
        if (outcome.ok) continue;
        expect(outcome.code, entry.code).toBe(entry.code);
        expect(outcome.message.length).toBeGreaterThan(0);
        expect(structuredClone(entry.state)).toEqual(before);
      }
      expect(M5_MAX_PLAYER_ACTION_COMMAND_EVENTS).toBe(1);
    });
  });

  describe('start_free_travel', () => {
    it('starts an unbound M1 travel activity on the deterministic shortest route', () => {
      const state = makeState();
      const content = makeContent();
      const outcome = resolveStartFreeTravel({
        state,
        content,
        commandId: 'cmd_free_travel_1',
        payload: { actingCharacterId: ALICE, destinationProvinceId: LOC_C },
      });
      expect(outcome.ok).toBe(true);
      if (!outcome.ok) return;
      const event = outcome.events[0]!;
      expect(event.type).toBe('free_travel_started');
      expect(event.budgetClass).toBe('player_action');
      expect(event.causalRefs).toEqual([]);
      expect(event.participants).toEqual([
        { kind: 'character', id: ALICE },
        { kind: 'province', id: LOC_C },
      ]);
      expect(event.payload).toMatchObject({
        characterId: ALICE,
        destinationProvinceId: LOC_C,
      });
      const route = findRoute(content.routeEdges, LOC_A, LOC_C);
      expect(route).toEqual({
        status: 'found',
        edgeIds: ['m1test:edge-a-b', 'm1test:edge-b-c'],
        durationMonths: 5,
      });
      const addActivity = outcome.operations.find((operation) => operation.kind === 'add_activity');
      expect(addActivity).toBeDefined();
      if (addActivity?.kind !== 'add_activity') return;
      const activity = addActivity.activity as unknown as {
        kind: string;
        actorId: string;
        targetId: string;
        durationMonths: number;
        remainingMonths: number;
        progress: number;
        interruptionPolicy: string;
        edgeIds: string[];
        currentLegIndex: number;
        currentLegRemaining: number;
        contractId?: string;
      };
      expect(activitySchema.safeParse(addActivity.activity).success).toBe(true);
      expect(activity).toMatchObject({
        kind: 'travel',
        actorId: ALICE,
        targetId: LOC_C,
        startMonthIndex: 5,
        durationMonths: 5,
        remainingMonths: 5,
        progress: 0,
        status: 'active',
        outcome: null,
        interruptionPolicy: 'none',
        resourceReservations: [],
        edgeIds: ['m1test:edge-a-b', 'm1test:edge-b-c'],
        currentLegIndex: 0,
        currentLegRemaining: 2,
      });
      expect(activity.contractId).toBeUndefined();
      expect(outcome.operations.some((operation) =>
        JSON.stringify(operation).includes('contract') && operation.kind === 'add_activity'
        && 'contractId' in operation.activity)).toBe(false);
      expectValidV5Event(event, 5, 'cmd_free_travel_1');
    });

    it('never creates or mutates contracts', () => {
      const state = {
        ...makeState(),
        contracts: [{ contractId: 'contract_existing' }],
      };
      const before = structuredClone(state);
      const outcome = resolveStartFreeTravel({
        state,
        content: makeContent(),
        commandId: 'cmd_free_travel_no_contract',
        payload: { actingCharacterId: ALICE, destinationProvinceId: LOC_C },
      });
      expect(outcome.ok).toBe(true);
      if (!outcome.ok) return;
      expect(outcome.events.map((event) => event.type)).toEqual(['free_travel_started']);
      expect(JSON.stringify(outcome.operations)).not.toContain('"contractId"');
      expect(JSON.stringify(outcome.operations)).not.toContain('"contracts"');
      expect(structuredClone(state)).toEqual(before);
    });

    it('creates a deterministic reach_location goal when the character has no matching open travel goal', () => {
      const state = makeState();
      const content = makeContent();
      const outcome = resolveStartFreeTravel({
        state,
        content,
        commandId: 'cmd_free_travel_goal',
        payload: { actingCharacterId: ALICE, destinationProvinceId: LOC_C },
      });
      expect(outcome.ok).toBe(true);
      if (!outcome.ok) return;
      const addGoal = outcome.operations.find((operation) => operation.kind === 'add_goal');
      expect(addGoal).toBeDefined();
      if (!addGoal || addGoal.kind !== 'add_goal') return;
      expect(goalSchema.safeParse(addGoal.goal).success).toBe(true);
      expect(addGoal.goal).toMatchObject({
        actorId: ALICE,
        kind: 'reach_location',
        templateGoalId: 'm1test:goal-travel',
        targetId: LOC_C,
        status: 'open',
        cycleIndex: 0,
        cycleOffset: 2,
        progress: 0,
        createdMonthIndex: 5,
        waitMonths: 0,
      });
      const event = outcome.events[0]!;
      expect(event.payload).toMatchObject({ goalId: (addGoal.goal as { goalId: string }).goalId });
    });

    it('reuses an existing open reach_location goal for the destination', () => {
      const state = withGoals(makeState(), ALICE, [
        improveSkillGoal('goal_aaa_ninjutsu', ALICE, 'ninjutsu', { progress: 20 }),
        reachLocationGoal('goal_aaa_travel_c', ALICE, LOC_C),
      ]);
      const outcome = resolveStartFreeTravel({
        state,
        content: makeContent(),
        commandId: 'cmd_free_travel_reuse_goal',
        payload: { actingCharacterId: ALICE, destinationProvinceId: LOC_C },
      });
      expect(outcome.ok).toBe(true);
      if (!outcome.ok) return;
      expect(outcome.operations.some((operation) => operation.kind === 'add_goal')).toBe(false);
      const event = outcome.events[0]!;
      expect(event.payload).toMatchObject({ goalId: 'goal_aaa_travel_c' });
    });

    it('derives cycleOffset from cycleIndex so a second travel goal for the same template satisfies the frozen target/cycle invariant', () => {
      const content = makeContent();
      const state = withGoals(makeState(), ALICE, [
        improveSkillGoal('goal_aaa_ninjutsu', ALICE, 'ninjutsu', { progress: 20 }),
        reachLocationGoal('goal_aaa_travel_b', ALICE, LOC_B, { cycleIndex: 0, cycleOffset: 1 }),
      ]);
      const outcome = resolveStartFreeTravel({
        state,
        content,
        commandId: 'cmd_free_travel_second_cycle',
        payload: { actingCharacterId: ALICE, destinationProvinceId: LOC_C },
      });
      expect(outcome.ok).toBe(true);
      if (!outcome.ok) return;
      const addGoal = outcome.operations.find((operation) => operation.kind === 'add_goal');
      expect(addGoal).toBeDefined();
      if (!addGoal || addGoal.kind !== 'add_goal') return;
      expect(addGoal.goal).toMatchObject({
        templateGoalId: 'm1test:goal-travel',
        targetId: LOC_C,
        cycleIndex: 1,
        status: 'open',
      });
      expectTravelGoalInvariant(addGoal.goal, content);
    });

    it('rejects production P4 travel when no reach_location template targets it and never emits an invalid goal', () => {
      const content = createM3MapRegistry().m1Content();
      expect(content).not.toBeNull();
      if (!content) return;
      const travelTemplates = content.goalTemplates.filter((template) => template.kind === 'reach_location');
      expect(travelTemplates.length).toBeGreaterThan(0);
      for (const template of travelTemplates) {
        if (template.kind !== 'reach_location') continue;
        expect(template.targetLocationIds).not.toContain('shinobi-m3:province-p4');
      }

      const baseState = withCharacter(makeState(), ALICE, { locationId: 'shinobi-m1:location-hidden-leaf' });
      const withPriorTravelGoal = withGoals(baseState, ALICE, [
        improveSkillGoal('goal_aaa_ninjutsu', ALICE, 'ninjutsu', { progress: 20 }),
        reachLocationGoal('goal_aaa_travel_river', ALICE, 'shinobi-m1:location-river-crossing', {
          templateGoalId: 'shinobi-m1:goal-travel-village',
          cycleIndex: 0,
          cycleOffset: 1,
        }),
      ]);
      for (const state of [baseState, withPriorTravelGoal]) {
        const before = structuredClone(state);
        const outcome = resolveStartFreeTravel({
          state,
          content,
          commandId: 'cmd_free_travel_m3_p4',
          payload: { actingCharacterId: ALICE, destinationProvinceId: 'shinobi-m3:province-p4' },
        });
        expect(outcome.ok).toBe(false);
        if (outcome.ok) continue;
        expect(outcome.code).toBe('LOCATION_NOT_ALLOWED');
        expect(structuredClone(state)).toEqual(before);
      }
    });

    it('preserves M1 travel progress, leg arrival and completion semantics over the route graph', () => {
      const state = makeState();
      const content = makeContent();
      const outcome = resolveStartFreeTravel({
        state,
        content,
        commandId: 'cmd_free_travel_progress',
        payload: { actingCharacterId: ALICE, destinationProvinceId: LOC_C },
      });
      const draft = applyOutcome(state, outcome);
      const events: WorldEvent[] = [];
      const emit = (input: unknown): WorldEvent => {
        const event = {
          ...(input as Record<string, unknown>),
          id: formatSequenceId('evt', events.length + 1),
          sequence: events.length + 1,
        } as unknown as WorldEvent;
        events.push(event);
        return event;
      };
      progressM1Activities(draft as unknown as WorldState, content, emit);
      const activity = draft.activities[0] as unknown as {
        currentLegIndex: number;
        currentLegRemaining: number;
        remainingMonths: number;
      };
      expect(activity.currentLegRemaining).toBe(1);
      expect(activity.remainingMonths).toBe(4);
      expect(events).toHaveLength(0);
      progressM1Activities(draft as unknown as WorldState, content, emit);
      const alice = draft.characters.find((character) => character.characterId === ALICE)!;
      expect(alice.locationId).toBe(LOC_B);
      expect((draft.activities[0] as unknown as { currentLegIndex: number }).currentLegIndex).toBe(1);
      expect((draft.activities[0] as unknown as { currentLegRemaining: number }).currentLegRemaining).toBe(3);
      expect(events.some((event) => event.type === 'travel_edge_arrived')).toBe(true);
      for (let month = 0; month < 3; month += 1) {
        progressM1Activities(draft as unknown as WorldState, content, emit);
      }
      expect(alice.locationId).toBe(LOC_C);
      expect(draft.activities).toHaveLength(0);
      expect(alice.activeActivityId).toBeNull();
      expect(events.some((event) => event.type === 'activity_completed')).toBe(true);
    });

    it('chooses deterministically when two routes tie', () => {
      const tiedLocations = ['m1test:t-a', 'm1test:t-b', 'm1test:t-c', 'm1test:t-d'];
      const content = makeContent({
        locations: tiedLocations.map((locationId) => ({ locationId, displayKey: locationId })),
        routeEdges: [
          { edgeId: 'm1test:edge-tie-2', fromLocationId: 'm1test:t-a', toLocationId: 'm1test:t-b', durationMonths: 2 },
          { edgeId: 'm1test:edge-tie-3', fromLocationId: 'm1test:t-b', toLocationId: 'm1test:t-d', durationMonths: 2 },
          { edgeId: 'm1test:edge-tie-1', fromLocationId: 'm1test:t-a', toLocationId: 'm1test:t-c', durationMonths: 2 },
          { edgeId: 'm1test:edge-tie-4', fromLocationId: 'm1test:t-c', toLocationId: 'm1test:t-d', durationMonths: 2 },
        ],
        goalTemplates: [
          ...makeContent().goalTemplates.filter((template) => template.kind === 'improve_skill'),
          { templateGoalId: 'm1test:goal-travel', kind: 'reach_location', targetLocationIds: tiedLocations },
        ],
      });
      const state = withCharacter(makeState(), ALICE, { locationId: 'm1test:t-a' });
      const first = resolveStartFreeTravel({
        state,
        content,
        commandId: 'cmd_free_travel_tie',
        payload: { actingCharacterId: ALICE, destinationProvinceId: 'm1test:t-d' },
      });
      const second = resolveStartFreeTravel({
        state,
        content,
        commandId: 'cmd_free_travel_tie',
        payload: { actingCharacterId: ALICE, destinationProvinceId: 'm1test:t-d' },
      });
      expect(first).toEqual(second);
      expect(first.ok).toBe(true);
      if (!first.ok) return;
      const activity = first.operations.find((operation) => operation.kind === 'add_activity');
      if (!activity || activity.kind !== 'add_activity') return;
      const chosen = activity.activity as unknown as { edgeIds: string[]; durationMonths: number };
      const route = findRoute(content.routeEdges, 'm1test:t-a', 'm1test:t-d');
      expect(route.status).toBe('found');
      if (route.status !== 'found') return;
      expect(chosen.edgeIds).toEqual(route.edgeIds);
      expect(chosen.durationMonths).toBe(route.durationMonths);
    });

    it('rejects every invalid precondition with the frozen contract code and no mutation', () => {
      const content = makeContent();
      const cases: Array<{
        code: M5RejectionCode;
        state?: M5ActionWorldState;
        content?: M1Content;
        actingCharacterId: string;
        destinationProvinceId: string;
      }> = [
        { code: 'UNKNOWN_CHARACTER', actingCharacterId: 'character_missing', destinationProvinceId: LOC_B },
        { code: 'CHARACTER_DECEASED', actingCharacterId: DAVE, destinationProvinceId: LOC_B },
        {
          code: 'CHARACTER_BUSY',
          state: withCharacter(makeState(), ALICE, { activeActivityId: 'activity_busy' }),
          actingCharacterId: ALICE,
          destinationProvinceId: LOC_B,
        },
        { code: 'UNKNOWN_LOCATION', actingCharacterId: ALICE, destinationProvinceId: 'm1test:location-missing' },
        { code: 'LOCATION_NOT_ALLOWED', actingCharacterId: ALICE, destinationProvinceId: LOC_ISOLATED },
        { code: 'ALREADY_AT_DESTINATION', actingCharacterId: ALICE, destinationProvinceId: LOC_A },
        {
          code: 'NO_ROUTE',
          state: withCharacter(makeState(), ALICE, { locationId: LOC_B }),
          actingCharacterId: ALICE,
          destinationProvinceId: LOC_A,
        },
        {
          code: 'GOAL_CAPACITY',
          state: withGoals(
            makeState(),
            ALICE,
            Array.from({ length: 8 }, (_, index) => reachLocationGoal(`goal_full_${index}`, ALICE, LOC_B)),
          ),
          actingCharacterId: ALICE,
          destinationProvinceId: LOC_C,
        },
      ];
      for (const entry of cases) {
        const state = entry.state ?? makeState();
        const before = structuredClone(state);
        const outcome = resolveStartFreeTravel({
          state,
          content: entry.content ?? content,
          commandId: `cmd_reject_travel_${entry.code}`,
          payload: { actingCharacterId: entry.actingCharacterId, destinationProvinceId: entry.destinationProvinceId },
        });
        expect(outcome.ok, entry.code).toBe(false);
        if (outcome.ok) continue;
        expect(outcome.code, entry.code).toBe(entry.code);
        expect(structuredClone(state)).toEqual(before);
      }
    });
  });

  describe('avoid_conflict', () => {
    it('emits exactly one conflict_avoided event and performs no combat, injury, reward or activity change', () => {
      const state = makeState();
      const before = structuredClone(state);
      const outcome = resolveAvoidConflict({
        state,
        payload: { actingCharacterId: ALICE, opponentCharacterId: CAROL },
      });
      expect(outcome.ok).toBe(true);
      if (!outcome.ok) return;
      expect(outcome.operations).toEqual([]);
      expect(outcome.revisionDelta).toBe(1);
      expect(outcome.events).toHaveLength(1);
      const event = outcome.events[0]!;
      expect(event.type).toBe('conflict_avoided');
      expect(event.budgetClass).toBe('player_action');
      expect(event.causalRefs).toEqual([]);
      expect(event.participants).toEqual([
        { kind: 'character', id: ALICE },
        { kind: 'character', id: CAROL },
        { kind: 'province', id: LOC_A },
      ]);
      expect(event.payload).toEqual({
        actingCharacterId: ALICE,
        opponentCharacterId: CAROL,
        provinceId: LOC_A,
      });
      expectValidV5Event(event, 5, 'cmd_avoid_conflict_1');
      const forbidden = ['start_combat', 'combat_encounter_started', 'combat_round_resolved',
        'combat_injury_applied', 'combat_capture_created', 'combat_encounter_resolved', 'injury_recovered',
        'resources_transferred', 'contract_settled', 'activity_started', 'education_started'];
      expect(forbidden).not.toContain(eventTypeOf(event));
      expect(structuredClone(state)).toEqual(before);
    });

    it('sorts character participants canonically when opponent ID sorts first', () => {
      const state = makeState();
      const outcome = resolveAvoidConflict({
        state,
        payload: { actingCharacterId: CAROL, opponentCharacterId: ALICE },
      });
      expect(outcome.ok).toBe(true);
      if (!outcome.ok) return;
      expect(outcome.events[0]!.participants).toEqual([
        { kind: 'character', id: ALICE },
        { kind: 'character', id: CAROL },
        { kind: 'province', id: LOC_A },
      ]);
    });

    it('rejects unknown, deceased, same and not co-located characters with no mutation', () => {
      const cases: Array<{ code: M5RejectionCode; state: M5ActionWorldState; acting: string; opponent: string }> = [
        { code: 'UNKNOWN_CHARACTER', state: makeState(), acting: 'character_missing', opponent: CAROL },
        { code: 'UNKNOWN_CHARACTER', state: makeState(), acting: ALICE, opponent: 'character_missing' },
        { code: 'CHARACTER_DECEASED', state: makeState(), acting: DAVE, opponent: ALICE },
        { code: 'CHARACTER_DECEASED', state: makeState(), acting: ALICE, opponent: DAVE },
        { code: 'ACTORS_NOT_DISTINCT', state: makeState(), acting: ALICE, opponent: ALICE },
        {
          code: 'CHARACTERS_NOT_COLOCATED',
          state: withCharacter(makeState(), CAROL, { locationId: LOC_B }),
          acting: ALICE,
          opponent: CAROL,
        },
      ];
      for (const entry of cases) {
        const before = structuredClone(entry.state);
        const outcome = resolveAvoidConflict({
          state: entry.state,
          payload: { actingCharacterId: entry.acting, opponentCharacterId: entry.opponent },
        });
        expect(outcome.ok, entry.code).toBe(false);
        if (outcome.ok) continue;
        expect(outcome.code, entry.code).toBe(entry.code);
        expect(structuredClone(entry.state)).toEqual(before);
      }
    });
  });

  describe('start_teaching adapter', () => {
    it('starts teaching with the frozen M2 rules for a player-as-teacher request', () => {
      const state = makeState();
      const content = makeContent();
      const outcome = resolveStartTeaching({
        state,
        content,
        commandId: 'cmd_teach_teacher_role',
        payload: { teacherId: BOB, learnerId: ALICE, skillId: 'ninjutsu' },
      });
      expect(outcome.ok).toBe(true);
      if (!outcome.ok) return;
      expect(outcome.events).toHaveLength(1);
      const event = outcome.events[0]!;
      expect(event.type).toBe('education_started');
      expect(event.budgetClass).toBe('public_command');
      expect(event.causalRefs).toEqual([]);
      expect(event.participants).toEqual([
        { kind: 'character', id: ALICE },
        { kind: 'character', id: BOB },
      ]);
      const activityId = (event.payload as { activityId: string }).activityId;
      expect(event.payload).toEqual({
        activityId,
        teacherId: BOB,
        learnerId: ALICE,
        skillId: 'ninjutsu',
        durationMonths: 12,
      });
      expect(outcome.operations.map((operation) => operation.kind)).toEqual([
        'add_activity',
        'set_active_activity',
        'set_active_activity',
      ]);
      const addActivity = outcome.operations[0]!;
      if (addActivity.kind !== 'add_activity') return;
      const activity = addActivity.activity as unknown as Record<string, unknown>;
      expect(activitySchema.safeParse(addActivity.activity).success).toBe(true);
      expect(activity).toMatchObject({
        activityId,
        actorId: ALICE,
        goalId: 'goal_aaa_ninjutsu',
        targetId: 'ninjutsu',
        startMonthIndex: 5,
        durationMonths: 12,
        remainingMonths: 12,
        progress: 0,
        status: 'active',
        outcome: null,
        interruptionPolicy: 'none',
        resourceReservations: [],
        kind: 'teach',
        teacherId: BOB,
        learnerId: ALICE,
        startEventId: formatSequenceId('evt', 11),
      });
      expect(outcome.operations[1]).toEqual({ kind: 'set_active_activity', characterId: BOB, activityId });
      expect(outcome.operations[2]).toEqual({ kind: 'set_active_activity', characterId: ALICE, activityId });
      expectValidV5Event(event, 5, 'cmd_teach_teacher_role');
    });

    it('supports the player as learner as well as teacher and matches frozen M2 behavior exactly', () => {
      const content = makeContent();
      for (const payload of [
        { teacherId: BOB, learnerId: ALICE, skillId: 'ninjutsu' },
        { teacherId: ALICE, learnerId: BOB, skillId: 'ninjutsu' },
      ]) {
        const state = payload.learnerId === BOB
          ? withCharacter(
            withGoals(makeState(), BOB, [
              improveSkillGoal('goal_bbb_ninjutsu', BOB, 'ninjutsu', {
                cycleStartXp: 400, progress: 100, targetXP: 200,
              }),
              improveSkillGoal('goal_bbb_taijutsu', BOB, 'taijutsu', {
                cycleStartXp: 400, progress: 100, targetXP: 200,
              }),
            ]),
            ALICE,
            { skills: { ninjutsu: { xp: 500 }, taijutsu: { xp: 0 } } },
          )
          : makeState();
        const commandId = `cmd_teach_${payload.teacherId}_${payload.learnerId}`;
        const outcome = resolveStartTeaching({
          state,
          content,
          commandId,
          payload,
        });
        const draft = structuredClone(state) as unknown as MutableActionState;
        const emitted: Array<Record<string, unknown>> = [];
        let frozenErrorCode: string | null = null;
        try {
          applyM2Command(
            draft as unknown as WorldState,
            RngStreams.fromSeed('m5-actions-parity', ['character.ai']),
            {
              commandId,
              actorId: ALICE,
              expectedRevision: 0,
              kind: 'start_teaching',
              payload,
            } as unknown as M2Command,
            content,
            (input) => {
              const event = {
                ...(input as Record<string, unknown>),
                id: formatSequenceId('evt', state.eventSequence + 1),
                sequence: state.eventSequence + 1,
              } as unknown as WorldEvent;
              emitted.push(event as unknown as Record<string, unknown>);
              return event;
            },
          );
        } catch (error) {
          if (error instanceof CommandRejection) frozenErrorCode = error.code;
          else throw error;
        }
        expect(frozenErrorCode).toBeNull();
        expect(outcome.ok).toBe(true);
        if (!outcome.ok) continue;
        const addActivity = outcome.operations.find((operation) => operation.kind === 'add_activity');
        if (!addActivity || addActivity.kind !== 'add_activity') throw new Error('missing activity');
        expect(addActivity.activity).toEqual(draft.activities[draft.activities.length - 1]);
        expect(outcome.events[0]!.payload).toEqual(emitted[0]!.payload);
        expect(outcome.events[0]!.type).toBe(emitted[0]!.type);
      }
    });

    it('reproduces every frozen M2 teaching rejection code and message path without mutation', () => {
      const content = makeContent();
      type Case = {
        code: M5RejectionCode;
        prepare?: (state: M5ActionWorldState) => M5ActionWorldState;
        payload: { teacherId: string; learnerId: string; skillId: string };
      };
      const cases: Case[] = [
        { code: 'UNKNOWN_CHARACTER', payload: { teacherId: 'character_missing', learnerId: ALICE, skillId: 'ninjutsu' } },
        { code: 'UNKNOWN_CHARACTER', payload: { teacherId: BOB, learnerId: 'character_missing', skillId: 'ninjutsu' } },
        {
          code: 'CHARACTER_DECEASED',
          prepare: (state) => withCharacter(state, BOB, { status: 'deceased' }),
          payload: { teacherId: BOB, learnerId: ALICE, skillId: 'ninjutsu' },
        },
        {
          code: 'CHARACTER_DECEASED',
          prepare: (state) => withCharacter(state, ALICE, { status: 'deceased' }),
          payload: { teacherId: BOB, learnerId: ALICE, skillId: 'ninjutsu' },
        },
        { code: 'ACTORS_NOT_DISTINCT', payload: { teacherId: ALICE, learnerId: ALICE, skillId: 'ninjutsu' } },
        {
          code: 'CHARACTER_BUSY',
          prepare: (state) => withCharacter(state, BOB, { activeActivityId: 'activity_busy' }),
          payload: { teacherId: BOB, learnerId: ALICE, skillId: 'ninjutsu' },
        },
        {
          code: 'CHARACTER_BUSY',
          prepare: (state) => ({
            ...state,
            activities: [{
              activityId: 'activity_busy_teach_role',
              actorId: ALICE,
              goalId: 'goal_aaa_ninjutsu',
              kind: 'teach',
              teacherId: BOB,
              learnerId: ALICE,
            }],
          }),
          payload: { teacherId: BOB, learnerId: ALICE, skillId: 'ninjutsu' },
        },
        {
          code: 'CHARACTER_BUSY',
          prepare: (state) => withCharacter(state, ALICE, { activeActivityId: 'activity_busy' }),
          payload: { teacherId: BOB, learnerId: ALICE, skillId: 'ninjutsu' },
        },
        {
          code: 'CHARACTERS_NOT_COLOCATED',
          prepare: (state) => withCharacter(state, ALICE, { locationId: LOC_B }),
          payload: { teacherId: BOB, learnerId: ALICE, skillId: 'ninjutsu' },
        },
        { code: 'UNKNOWN_SKILL', payload: { teacherId: BOB, learnerId: ALICE, skillId: 'missing-skill' } },
        {
          code: 'TEACHER_SKILL_UNREGISTERED',
          prepare: (state) => withCharacter(state, BOB, { skills: { taijutsu: { xp: 500 } } }),
          payload: { teacherId: BOB, learnerId: ALICE, skillId: 'ninjutsu' },
        },
        {
          code: 'TEACHER_SKILL_BELOW_THRESHOLD',
          prepare: (state) => {
            const patched = withCharacter(state, BOB, { skills: { ninjutsu: { xp: 99 }, taijutsu: { xp: 500 } } });
            const goals = patched.goals.map((goal) => goal.actorId === BOB && goal.goalId === 'goal_bbb_ninjutsu'
              ? improveSkillGoal('goal_bbb_ninjutsu', BOB, 'ninjutsu', { cycleStartXp: 0, progress: 99, targetXP: 200 })
              : goal);
            return { ...patched, goals };
          },
          payload: { teacherId: BOB, learnerId: ALICE, skillId: 'ninjutsu' },
        },
        {
          code: 'LEARNER_SKILL_UNREGISTERED',
          prepare: (state) => withCharacter(state, ALICE, { skills: { taijutsu: { xp: 0 } } }),
          payload: { teacherId: BOB, learnerId: ALICE, skillId: 'ninjutsu' },
        },
        {
          code: 'LEARNER_GOAL_MISSING',
          prepare: (state) => {
            const retained = state.goals.filter((goal) => goal.goalId !== 'goal_aaa_ninjutsu');
            return withCharacter(
              { ...state, goals: retained },
              ALICE,
              { goalIds: ['goal_aaa_taijutsu'] },
            );
          },
          payload: { teacherId: BOB, learnerId: ALICE, skillId: 'ninjutsu' },
        },
        {
          code: 'LEARNER_GOAL_MISSING',
          prepare: (state) => ({
            ...state,
            goals: state.goals.map((goal) => goal.goalId === 'goal_aaa_ninjutsu'
              ? improveSkillGoal('goal_aaa_ninjutsu', ALICE, 'ninjutsu', { status: 'completed', progress: 100 })
              : goal),
          }),
          payload: { teacherId: BOB, learnerId: ALICE, skillId: 'ninjutsu' },
        },
      ];
      for (const [index, entry] of cases.entries()) {
        const base = makeState();
        const state = entry.prepare ? entry.prepare(base) : base;
        const before = structuredClone(state);
        const outcome = resolveStartTeaching({
          state,
          content,
          commandId: `cmd_teach_reject_${index}`,
          payload: entry.payload,
        });
        expect(outcome.ok, entry.code).toBe(false);
        if (outcome.ok) continue;
        expect(outcome.code, entry.code).toBe(entry.code);
        expect(structuredClone(state)).toEqual(before);
        const draft = structuredClone(state) as unknown as MutableActionState;
        let frozenCode: string | null = null;
        try {
          applyM2Command(
            draft as unknown as WorldState,
            RngStreams.fromSeed('m5-actions-parity-reject', ['character.ai']),
            {
              commandId: `cmd_teach_reject_frozen_${index}`,
              actorId: ALICE,
              expectedRevision: 0,
              kind: 'start_teaching',
              payload: entry.payload,
            } as unknown as M2Command,
            content,
            () => {
              throw new Error('Rejected frozen teaching must not emit');
            },
          );
        } catch (error) {
          if (error instanceof CommandRejection) frozenCode = error.code;
          else throw error;
        }
        expect(frozenCode, entry.code).toBe(entry.code);
      }
    });
  });

  describe('generated properties', () => {
    it('never mutates state for rejected commands and returns only frozen rejection codes', () => {
      const content = makeContent();
      fc.assert(fc.property(
        fc.constantFrom(ALICE, BOB, DAVE, 'character_missing'),
        fc.constantFrom(ALICE, CAROL, DAVE, 'character_missing'),
        fc.constantFrom('ninjutsu', 'genjutsu', 'missing-skill'),
        fc.constantFrom(LOC_A, LOC_B, LOC_C, 'm1test:location-missing'),
        (actorId, otherId, skillId, destinationProvinceId) => {
          const state = makeState();
          const before = structuredClone(state);
          const outcomes: M5ActionOutcome[] = [
            resolveStartTraining({
              state,
              content,
              commandId: 'cmd_prop_reject_1',
              payload: { actingCharacterId: actorId, skillId },
            }),
            resolveStartTraining({
              state,
              content,
              commandId: 'cmd_prop_reject_2',
              payload: { actingCharacterId: actorId, skillId: 'missing-skill' },
            }),
            resolveStartFreeTravel({
              state,
              content,
              commandId: 'cmd_prop_reject_3',
              payload: { actingCharacterId: actorId, destinationProvinceId },
            }),
            resolveAvoidConflict({
              state,
              payload: { actingCharacterId: actorId, opponentCharacterId: otherId },
            }),
            resolveStartTeaching({
              state,
              content,
              commandId: 'cmd_prop_reject_4',
              payload: { teacherId: actorId, learnerId: otherId, skillId },
            }),
          ];
          expect(structuredClone(state)).toEqual(before);
          for (const outcome of outcomes) {
            if (!outcome.ok) expect(M5_REJECTION_CODES).toContain(outcome.code);
          }
          expect(outcomes.some((outcome) => !outcome.ok)).toBe(true);
        },
      ), { numRuns: 80 });
    });

    it('emits only contract event variants with valid v5 payloads on success', () => {
      const content = makeContent();
      fc.assert(fc.property(
        fc.integer({ min: 0, max: 200 }),
        fc.integer({ min: 5000, max: 15000 }),
        fc.integer({ min: 0, max: 1000 }),
        fc.integer({ min: 1, max: 50 }),
        (xp, aptitudeBP, ageMonths, commandSerial) => {
          const commandId = `cmd_prop_ok_${commandSerial}`;
          const base = makeState();
          const state = withCharacter(base, ALICE, {
            aptitudeBP,
            ageMonths,
            skills: { ninjutsu: { xp }, taijutsu: { xp: 0 } },
          });
          const outcomes: Array<{ outcome: M5ActionOutcome; allowedType: string; class: string }> = [
            {
              outcome: resolveStartTraining({
                state,
                content,
                commandId,
                payload: { actingCharacterId: ALICE, skillId: 'ninjutsu' },
              }),
              allowedType: 'training_started',
              class: 'player_action',
            },
            {
              outcome: resolveStartFreeTravel({
                state,
                content,
                commandId,
                payload: { actingCharacterId: ALICE, destinationProvinceId: LOC_C },
              }),
              allowedType: 'free_travel_started',
              class: 'player_action',
            },
            {
              outcome: resolveAvoidConflict({
                state,
                payload: { actingCharacterId: ALICE, opponentCharacterId: CAROL },
              }),
              allowedType: 'conflict_avoided',
              class: 'player_action',
            },
            {
              outcome: resolveStartTeaching({
                state,
                content,
                commandId,
                payload: { teacherId: BOB, learnerId: ALICE, skillId: 'ninjutsu' },
              }),
              allowedType: 'education_started',
              class: 'public_command',
            },
          ];
          for (const { outcome, allowedType, class: budgetClass } of outcomes) {
            expect(outcome.ok).toBe(true);
            if (!outcome.ok) continue;
            expect(outcome.events).toHaveLength(1);
            const event = outcome.events[0]!;
            expect(event.type).toBe(allowedType);
            expect(event.budgetClass).toBe(budgetClass);
            expect(event.causalRefs).toEqual([]);
            expectValidV5Event(event, state.clock.monthIndex, commandId);
            expect(outcome.revisionDelta).toBe(1);
            const allowedOps = ['add_goal', 'set_goal_ids', 'add_activity', 'set_active_activity'];
            for (const operation of outcome.operations) {
              expect(allowedOps).toContain(operation.kind);
              if (operation.kind === 'add_activity') {
                expect(activitySchema.safeParse(operation.activity).success).toBe(true);
              }
              if (operation.kind === 'add_goal') {
                expect(goalSchema.safeParse(operation.goal).success).toBe(true);
              }
            }
          }
        },
      ), { numRuns: 60 });
    });

    it('avoid_conflict never emits combat, injury or reward events or operations', () => {
      fc.assert(fc.property(
        fc.constantFrom(ALICE, BOB, CAROL, DAVE, 'character_missing'),
        fc.constantFrom(ALICE, BOB, CAROL, DAVE, 'character_missing'),
        fc.constantFrom(LOC_A, LOC_B),
        (actingId, opponentId, opponentLocation) => {
          const state = withCharacter(makeState(), CAROL, { locationId: opponentLocation });
          const before = structuredClone(state);
          const outcome = resolveAvoidConflict({
            state,
            payload: { actingCharacterId: actingId, opponentCharacterId: opponentId },
          });
          expect(structuredClone(state)).toEqual(before);
          const forbiddenTypes = new Set([
            'combat_encounter_started', 'combat_round_resolved', 'combat_injury_applied',
            'combat_capture_created', 'combat_encounter_resolved', 'injury_recovered',
            'resources_transferred', 'contract_settled', 'activity_started', 'training_started',
            'free_travel_started', 'education_started',
          ]);
          if (!outcome.ok) {
            expect(['UNKNOWN_CHARACTER', 'CHARACTER_DECEASED', 'ACTORS_NOT_DISTINCT',
              'CHARACTERS_NOT_COLOCATED']).toContain(outcome.code);
            return;
          }
          expect(outcome.events).toHaveLength(1);
          expect(outcome.events[0]!.type).toBe('conflict_avoided');
          expect(outcome.events[0]!.budgetClass).toBe('player_action');
          expect(forbiddenTypes.has(outcome.events[0]!.type)).toBe(false);
          expect(outcome.operations).toEqual([]);
          expect(outcome.revisionDelta).toBe(1);
        },
      ), { numRuns: 100 });
    });

    it('free travel chooses a deterministic route for identical inputs and never creates a contract', () => {
      const locations = ['m1test:loc-0', 'm1test:loc-1', 'm1test:loc-2', 'm1test:loc-3'];
      const baseContent = makeContent();
      fc.assert(fc.property(
        fc.array(fc.record({
          from: fc.integer({ min: 0, max: 3 }),
          to: fc.integer({ min: 0, max: 3 }),
          duration: fc.integer({ min: 1, max: 6 }),
        }), { minLength: 0, maxLength: 8 }),
        fc.integer({ min: 0, max: 3 }),
        fc.integer({ min: 0, max: 3 }),
        (rawEdges, fromIndex, toIndex) => {
          const routeEdges = rawEdges.map((edge, index) => ({
            edgeId: `m1test:prop-edge-${index}`,
            fromLocationId: locations[edge.from]!,
            toLocationId: locations[edge.to]!,
            durationMonths: edge.duration,
          }));
          const content = makeContent({
            locations: locations.map((locationId) => ({ locationId, displayKey: locationId })),
            routeEdges,
            goalTemplates: [
              ...baseContent.goalTemplates.filter((template) => template.kind === 'improve_skill'),
              { templateGoalId: 'm1test:goal-travel', kind: 'reach_location', targetLocationIds: locations },
            ],
          });
          const state = withCharacter(makeState(), ALICE, { locationId: locations[fromIndex]! });
          const before = structuredClone(state);
          const input = {
            state,
            content,
            commandId: 'cmd_prop_travel_determinism',
            payload: { actingCharacterId: ALICE, destinationProvinceId: locations[toIndex]! },
          };
          const first = resolveStartFreeTravel(input);
          const second = resolveStartFreeTravel(input);
          expect(first).toEqual(second);
          expect(structuredClone(state)).toEqual(before);
          onFreeTravelOutcome(first, content, locations[fromIndex]!, locations[toIndex]!);
        },
      ), { numRuns: 80 });
    });
    it('every successful free travel add_goal satisfies the template target and cycle invariant', () => {
      const locations = ['m1test:prop-loc-0', 'm1test:prop-loc-1', 'm1test:prop-loc-2', 'm1test:prop-loc-3'];
      const destinations = [...locations, 'm1test:prop-loc-missing'];
      const baseContent = makeContent();
      fc.assert(fc.property(
        fc.uniqueArray(fc.integer({ min: 0, max: 3 }), { minLength: 2, maxLength: 3 }),
        fc.uniqueArray(fc.integer({ min: 0, max: 3 }), { minLength: 2, maxLength: 3 }),
        fc.integer({ min: 0, max: 3 }),
        fc.integer({ min: 0, max: 4 }),
        fc.array(fc.record({
          cycleIndex: fc.integer({ min: 0, max: 2 }),
          cycleOffset: fc.integer({ min: 0, max: 2 }),
        }), { maxLength: 2 }),
        (firstIndices, secondIndices, fromIndex, destinationIndex, priorGoals) => {
          const templates = [
            {
              templateGoalId: 'm1test:prop-travel-a',
              kind: 'reach_location' as const,
              targetLocationIds: firstIndices.map((index) => locations[index]!),
            },
            {
              templateGoalId: 'm1test:prop-travel-b',
              kind: 'reach_location' as const,
              targetLocationIds: secondIndices.map((index) => locations[index]!),
            },
          ];
          const content = makeContent({
            locations: locations.map((locationId) => ({ locationId, displayKey: locationId })),
            routeEdges: locations.flatMap((from, fromIdx) => locations
              .filter((_, toIdx) => toIdx !== fromIdx)
              .map((to, toIdx) => ({
                edgeId: `m1test:prop-edge-${fromIdx}-${toIdx}`,
                fromLocationId: from,
                toLocationId: to,
                durationMonths: 1 + ((fromIdx + toIdx) % 4),
              }))),
            goalTemplates: [
              ...baseContent.goalTemplates.filter((template) => template.kind === 'improve_skill'),
              ...templates,
            ],
          });
          const destination = destinations[destinationIndex]!;
          const templateA = templates[0]!;
          const existingTravelGoals = priorGoals
            .map((prior) => ({
              targetId: templateA.targetLocationIds[prior.cycleOffset % templateA.targetLocationIds.length]!,
              cycleIndex: prior.cycleIndex,
              cycleOffset: prior.cycleOffset % templateA.targetLocationIds.length,
            }))
            .filter((goal) => goal.targetId !== destination)
            .map((goal, index) => reachLocationGoal(`goal_prop_prior_${index}`, ALICE, goal.targetId, {
              templateGoalId: templateA.templateGoalId,
              cycleIndex: goal.cycleIndex,
              cycleOffset: goal.cycleOffset,
            }));
          const state = withGoals(
            withCharacter(makeState(), ALICE, { locationId: locations[fromIndex]! }),
            ALICE,
            [
              improveSkillGoal('goal_aaa_ninjutsu', ALICE, 'ninjutsu', { progress: 20 }),
              improveSkillGoal('goal_aaa_taijutsu', ALICE, 'taijutsu'),
              ...existingTravelGoals,
            ],
          );
          const before = structuredClone(state);
          const outcome = resolveStartFreeTravel({
            state,
            content,
            commandId: 'cmd_prop_travel_goal_invariant',
            payload: { actingCharacterId: ALICE, destinationProvinceId: destination },
          });
          expect(structuredClone(state)).toEqual(before);
          if (!outcome.ok) {
            expect(['UNKNOWN_LOCATION', 'LOCATION_NOT_ALLOWED', 'ALREADY_AT_DESTINATION'])
              .toContain(outcome.code);
            return;
          }
          for (const operation of outcome.operations) {
            if (operation.kind !== 'add_goal') continue;
            expectTravelGoalInvariant(operation.goal, content);
            expect((operation.goal as { targetId: string }).targetId).toBe(destination);
          }
        },
      ), { numRuns: 120 });
    });
  });
});

function expectTravelGoalInvariant(goal: unknown, content: M1Content): void {
  expect(goalSchema.safeParse(goal).success).toBe(true);
  const record = goal as {
    templateGoalId: string;
    kind: string;
    targetId: string;
    cycleIndex: number;
    cycleOffset: number;
  };
  expect(record.kind).toBe('reach_location');
  const template = content.goalTemplates.find((candidate) => candidate.templateGoalId === record.templateGoalId);
  expect(template?.kind).toBe('reach_location');
  if (template?.kind !== 'reach_location') return;
  expect(template.targetLocationIds).toContain(record.targetId);
  expect(record.cycleOffset).toBeGreaterThanOrEqual(0);
  expect(record.cycleOffset).toBeLessThan(template.targetLocationIds.length);
  expect(record.targetId).toBe(
    template.targetLocationIds[(record.cycleOffset + record.cycleIndex) % template.targetLocationIds.length],
  );
}

function onFreeTravelOutcome(
  outcome: M5ActionOutcome,
  content: M1Content,
  fromLocationId: string,
  toLocationId: string,
): void {
  if (!outcome.ok) {
    expect(['UNKNOWN_LOCATION', 'LOCATION_NOT_ALLOWED', 'ALREADY_AT_DESTINATION', 'NO_ROUTE', 'GOAL_CAPACITY'])
      .toContain(outcome.code);
    return;
  }
  const route = findRoute(content.routeEdges, fromLocationId, toLocationId);
  expect(route.status).toBe('found');
  if (route.status !== 'found') return;
  const addActivity = outcome.operations.find((operation) => operation.kind === 'add_activity');
  expect(addActivity).toBeDefined();
  if (!addActivity || addActivity.kind !== 'add_activity') return;
  const activity = addActivity.activity as unknown as {
    kind: string;
    edgeIds: string[];
    durationMonths: number;
    contractId?: string;
  };
  expect(activity.kind).toBe('travel');
  expect(activity.edgeIds).toEqual(route.edgeIds);
  expect(activity.durationMonths).toBe(route.durationMonths);
  expect(activity.contractId).toBeUndefined();
  for (const operation of outcome.operations) {
    expect(['add_goal', 'set_goal_ids', 'add_activity', 'set_active_activity']).toContain(operation.kind);
    expect(JSON.stringify(operation)).not.toContain('"contractId"');
  }
  expect(outcome.events).toHaveLength(1);
  expect(outcome.events[0]!.type).toBe('free_travel_started');
}
