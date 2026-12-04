import { compareStableIds, deriveStableId } from '../core/ids';
import type { M1Content, M1RouteEdge, M2Rules } from '../core/registry';
import { findRoute } from '../travel/pathfinding';
import { addSkillXp, calculateTrainingXp } from './training';
import type { RngStreams } from '../core/rng';
import {
  MAX_COMPLETED_GOALS_PER_CHARACTER,
  MAX_MEMORIES_PER_CHARACTER,
  MAX_MENTOR_LINKS,
  MAX_RELATIONSHIPS,
  type ActorId,
  type WorldEvent,
  type WorldState,
  type M3WorldState,
} from '../core/types';

type Goal = WorldState['goals'][number];
type Character = WorldState['characters'][number];
type Activity = WorldState['activities'][number];
type M3ReachProvinceGoal = Extract<M3WorldState['goals'][number], { kind: 'reach_province' }>;
type M3BoundTravelActivity = Extract<M3WorldState['activities'][number], { contractId: string }>;
type EventInput = WorldEvent extends infer Event
  ? Event extends { id: string; sequence: number }
    ? Omit<Event, 'id' | 'sequence'>
    : never
  : never;
type Emit = (event: EventInput) => WorldEvent;
type DecisionEvidence = NonNullable<Character['lastDecision']>;

export type MonthlyEventInput = EventInput;
export type MonthlyEventEmitter = Emit;

export interface M1MortalityHooks {
  readonly beforeCharacterDied?: (input: {
    readonly characterId: ActorId;
    readonly dyingCharacterIds: ReadonlySet<ActorId>;
    readonly boundActivityIds: readonly string[];
    readonly boundGoalIds: readonly string[];
    readonly wasFocused: boolean;
  }) => {
    readonly endedActivityIds?: readonly string[];
    readonly cancelledGoalIds?: readonly string[];
    readonly causalRefs?: readonly string[];
  } | void;
  readonly afterCharacterDied?: (input: {
    readonly characterId: ActorId;
    readonly dyingCharacterIds: ReadonlySet<ActorId>;
    readonly deathEventId: string;
    readonly wasFocused: boolean;
    readonly successorCharacterId: ActorId | null;
  }) => void;
}

const GOAL_WEIGHTS = [4500, 1500, 2500, 1500] as const;
const ACTION_WEIGHTS = [5000, 2500, 1000, 1500] as const;

type StagedM1Completion = {
  kind: 'm1';
  character: Character;
  activity: Activity;
  goal: Goal;
};

type ImproveSkillGoal = Extract<Goal, { kind: 'improve_skill' }>;

type StagedTeachingCompletion = {
  kind: 'teach';
  teacher: Character;
  learner: Character;
  activity: Activity & { kind: 'teach' };
  goal: ImproveSkillGoal;
  finalProgress: WorldEvent;
};

type StagedM3TravelCompletion = {
  kind: 'm3-travel';
  character: Character;
  activity: M3BoundTravelActivity;
  goal: M3ReachProvinceGoal;
};

type StagedCompletion = StagedM1Completion | StagedTeachingCompletion | StagedM3TravelCompletion;

export function progressM1Month(
  state: WorldState,
  content: M1Content,
  streams: RngStreams,
  idleAtStart: ReadonlySet<ActorId>,
  emit: Emit,
): void {
  progressM1Activities(state, content, emit);
  resolveM1Mortality(state, streams, content.m2Rules, emit);
  runM1IdleDecisions(state, content, streams, idleAtStart, emit);
}

/** Applies inherited M1 progress, completion effects and goal wait updates. */
export function progressM1Activities(
  state: WorldState,
  content: M1Content,
  emit: Emit,
): void {
  const actors = [...state.characters].sort((a, b) => compareStableIds(a.characterId, b.characterId));
  const rules = content.m2Rules;
  const routeById = new Map(content.routeEdges.map((edge) => [edge.edgeId, edge]));
  const existingGoalIds = new Set(state.goals.map((goal) => goal.goalId));
  const progressedGoalIds = new Set<string>();
  const completions: StagedCompletion[] = [];
  // Stage every actor's progress events before any completion or effect so a
  // later-sorted actor's progress cannot follow an earlier actor's completion.
  for (const character of actors) {
    if (character.status !== 'living') continue;
    const activity = state.activities.find((item) => item.actorId === character.characterId);
    if (!activity) continue;
    if (activity.kind === 'teach') {
      // Paired teaching progresses once, owned by the learner like M1 training.
      const completion = progressTeaching(state, character, activity, rules, emit);
      if (completion) completions.push(completion);
      progressedGoalIds.add(activity.goalId);
      continue;
    }
    if (activity.kind === 'train') {
      const completion = progressTraining(state, character, activity, emit);
      if (completion) completions.push(completion);
      progressedGoalIds.add(activity.goalId);
      continue;
    }
    if ('contractId' in activity) {
      const boundActivity = activity as unknown as M3BoundTravelActivity;
      const goal = state.goals.find((item) => item.goalId === activity.goalId) as M3ReachProvinceGoal | undefined;
      const progress = progressM3BoundTravel(state, character, boundActivity, goal, routeById, emit);
      if (progress.progressed) progressedGoalIds.add(activity.goalId);
      if (progress.completion) completions.push(progress.completion);
      continue;
    }
    const progress = progressTravel(state, character, activity, routeById, emit);
    if (progress.progressed) progressedGoalIds.add(activity.goalId);
    if (progress.completion) completions.push(progress.completion);
  }

  for (const completion of completions) {
    if (completion.kind === 'teach') {
      completeTeaching(state, content, completion, emit);
    } else if (completion.kind === 'm3-travel') {
      completeM3BoundTravel(state, content, completion, emit);
    } else {
      completeIfReady(state, content, completion.character, completion.activity, completion.goal, emit);
    }
  }

  // Wait time counts consecutive months an open goal stays feasible without
  // progress. Goals created by this month's cycle reset have not waited yet, and
  // infeasible goals (such as travel already at its target) do not accumulate.
  for (const character of actors) {
    for (const goal of state.goals) {
      if (goal.actorId !== character.characterId || goal.status !== 'open') continue;
      if ('contractId' in goal) continue;
      if (!existingGoalIds.has(goal.goalId) || progressedGoalIds.has(goal.goalId)) continue;
      if (!isGoalFeasible(goal, character, content)) {
        goal.waitMonths = 0;
        continue;
      }
      goal.waitMonths = Math.min(1_000_000, goal.waitMonths + 1);
    }
  }

}

function progressM3BoundTravel(
  state: WorldState,
  character: Character,
  activity: M3BoundTravelActivity,
  goal: M3ReachProvinceGoal | undefined,
  routeById: ReadonlyMap<string, M1RouteEdge>,
  emit: Emit,
): { progressed: boolean; completion: StagedM3TravelCompletion | null } {
  const edgeId = activity.edgeIds[activity.currentLegIndex];
  const edge = edgeId ? routeById.get(edgeId) : undefined;
  if (!goal || goal.kind !== 'reach_province' || goal.contractId !== activity.contractId
    || goal.status !== 'open' || goal.actorId !== character.characterId
    || goal.targetProvinceId !== activity.targetId || !edge || edge.fromLocationId !== character.locationId) {
    throw new Error('INVALID_BOUND_TRAVEL_ACTIVITY');
  }
  activity.progress += 1;
  activity.remainingMonths -= 1;
  activity.currentLegRemaining -= 1;
  if (activity.currentLegRemaining > 0) return { progressed: false, completion: null };

  const fromLocationId = character.locationId;
  character.locationId = edge.toLocationId;
  emit(m1Event(state, character, 'travel_edge_arrived', {
    characterId: character.characterId,
    activityId: activity.activityId,
    edgeId: edge.edgeId,
    fromLocationId,
    toLocationId: edge.toLocationId,
  }));
  goal.waitMonths = 0;
  if (activity.currentLegIndex + 1 < activity.edgeIds.length) {
    activity.currentLegIndex += 1;
    const nextEdge = routeById.get(activity.edgeIds[activity.currentLegIndex]!);
    if (!nextEdge) throw new Error('INVALID_BOUND_TRAVEL_ACTIVITY');
    activity.currentLegRemaining = nextEdge.durationMonths;
    return { progressed: true, completion: null };
  }
  goal.progress = 1;
  return {
    progressed: true,
    completion: { kind: 'm3-travel', character, activity, goal },
  };
}

function completeM3BoundTravel(
  state: WorldState,
  content: M1Content,
  completion: StagedM3TravelCompletion,
  emit: Emit,
): void {
  const { character, activity, goal } = completion;
  activity.remainingMonths = 0;
  emit(m1Event(state, character, 'activity_completed', {
    characterId: character.characterId,
    activityId: activity.activityId,
    goalId: goal.goalId,
    outcome: 'completed',
  }));
  state.activities = state.activities.filter((item) => item.activityId !== activity.activityId);
  character.activeActivityId = null;
  emit(m1Event(state, character, 'goal_cycle_completed', completeM3BoundGoalCycle(state, character, goal, content)));
}

export function completeM3BoundGoalCycle(
  state: { readonly clock: { readonly monthIndex: number }; goals: Array<Goal | M3ReachProvinceGoal>; characters: Character[] },
  character: Character,
  goal: M3ReachProvinceGoal,
  content: M1Content,
): { characterId: string; templateGoalId: string; completedGoalId: string; nextGoalId: string; cycleIndex: number } {
  goal.status = 'completed';
  goal.progress = 1;
  character.goalIds = character.goalIds.filter((id) => id !== goal.goalId);
  const replacement = state.goals
    .filter((item): item is ImproveSkillGoal => item.actorId === character.characterId
      && item.status === 'open' && item.kind === 'improve_skill')
    .sort((left, right) => compareStableIds(left.goalId, right.goalId))[0];
  if (!replacement) throw new Error('BOUND_TRAVEL_REPLACEMENT_GOAL_UNAVAILABLE');
  const nextGoalId = deriveStableId('goal', `${character.characterId}|${replacement.templateGoalId}|${replacement.cycleIndex + 1}`);
  const nextGoal = nextGoalFrom(replacement, nextGoalId, character, content, state.clock.monthIndex);
  state.goals.push(nextGoal);
  character.goalIds.push(nextGoalId);
  return {
    characterId: character.characterId,
    templateGoalId: goal.templateGoalId,
    completedGoalId: goal.goalId,
    nextGoalId,
    cycleIndex: goal.cycleIndex,
  };
}

/** Applies the inherited M2 mortality and death-cleanup pass. */
export function resolveM1Mortality(
  state: WorldState,
  streams: RngStreams,
  rules: M2Rules,
  emit: Emit,
  hooks: M1MortalityHooks = {},
): void {
  applyMortality(state, streams, rules, emit, hooks);
}

/** Applies the inherited idle-at-month-start selector after all earlier phases. */
export function runM1IdleDecisions(
  state: WorldState,
  content: M1Content,
  streams: RngStreams,
  idleAtStart: ReadonlySet<ActorId>,
  emit: Emit,
  options: { readonly allowTravelStarts?: boolean } = {},
): void {
  const allowTravelStarts = options.allowTravelStarts ?? true;
  const actors = [...state.characters].sort((a, b) => compareStableIds(a.characterId, b.characterId));
  for (const character of actors) {
    if (character.status !== 'living') continue;
    if (!idleAtStart.has(character.characterId)) continue;
    if (state.activities.some((activity) => activity.actorId === character.characterId)) continue;
    chooseAndStart(state, content, character, streams, emit, allowTravelStarts);
  }
}

function progressTraining(state: WorldState, character: Character, activity: Activity & { kind: 'train' }, emit: Emit): StagedM1Completion | null {
  const goal = state.goals.find((item) => item.goalId === activity.goalId);
  if (!goal || goal.kind !== 'improve_skill' || goal.status !== 'open') throw new Error('INVALID_TRAINING_ACTIVITY');
  const currentXp = character.skills[goal.targetId]?.xp;
  if (currentXp === undefined) throw new Error('INVALID_TRAINING_SKILL');
  const delta = calculateTrainingXp(character.aptitudeBP, character.ageMonths);
  const xpTotal = addSkillXp(currentXp, delta);
  character.skills[goal.targetId] = { xp: xpTotal };
  goal.progress = Math.min(goal.targetXP, xpTotal - goal.cycleStartXp);
  goal.waitMonths = 0;
  activity.progress += 1;
  activity.remainingMonths -= 1;
  emit(m1Event(state, character, 'skill_progressed', {
    characterId: character.characterId,
    activityId: activity.activityId,
    skillId: goal.targetId,
    xpDelta: delta,
    xpTotal,
  }));
  return activity.remainingMonths <= 0 ? { kind: 'm1', character, activity, goal } : null;
}

type RelationshipDimensions = {
  trust: number;
  affection: number;
  fear: number;
  obligation: number;
  rivalry: number;
};

const RELATIONSHIP_DIMENSIONS = ['trust', 'affection', 'fear', 'obligation', 'rivalry'] as const;
const ZERO_DIMENSIONS: RelationshipDimensions = { trust: 0, affection: 0, fear: 0, obligation: 0, rivalry: 0 };
const MEMORY_CONFIDENCE = 10_000;
const EDUCATION_COMPLETION_SALIENCE = 5_000;
const RELATIONSHIP_CHANGE_SALIENCE = 2_500;
const DEATH_SALIENCE = 10_000;

/**
 * One teaching lesson: the learner's XP goes through the M1 addSkillXp reducer
 * and goal progress first, then the M2 education event reports the same totals.
 * Completion is staged until every actor has emitted its monthly progress.
 */
function progressTeaching(
  state: WorldState,
  learner: Character,
  activity: Activity & { kind: 'teach' },
  rules: M2Rules,
  emit: Emit,
): StagedTeachingCompletion | null {
  const goal = state.goals.find((item) => item.goalId === activity.goalId);
  if (!goal || goal.kind !== 'improve_skill' || goal.status !== 'open') throw new Error('INVALID_TEACHING_ACTIVITY');
  const teacher = state.characters.find((candidate) => candidate.characterId === activity.teacherId);
  if (!teacher) throw new Error('INVALID_TEACHING_TEACHER');
  const currentXp = learner.skills[goal.targetId]?.xp;
  if (currentXp === undefined) throw new Error('INVALID_TEACHING_SKILL');

  const delta = Math.max(
    1,
    Math.floor((calculateTrainingXp(learner.aptitudeBP, learner.ageMonths) * rules.teachingXpMultiplierBP) / 10_000),
  );
  const xpTotal = addSkillXp(currentXp, delta);
  learner.skills[goal.targetId] = { xp: xpTotal };
  goal.progress = Math.min(goal.targetXP, xpTotal - goal.cycleStartXp);
  goal.waitMonths = 0;
  activity.progress += 1;
  activity.remainingMonths -= 1;
  emit(m1Event(state, learner, 'skill_progressed', {
    characterId: learner.characterId,
    activityId: activity.activityId,
    skillId: goal.targetId,
    xpDelta: delta,
    xpTotal,
  }));
  const finalProgress = emit(m2Event(state, 'education_progressed', [teacher.characterId, learner.characterId], {
    activityId: activity.activityId,
    teacherId: teacher.characterId,
    learnerId: learner.characterId,
    skillId: goal.targetId,
    xpDelta: delta,
    xpTotal,
    remainingMonths: activity.remainingMonths,
  }, [activity.startEventId]));

  const goalReached = goal.progress >= goal.targetXP;
  if (!goalReached && activity.remainingMonths > 0) return null;
  return { kind: 'teach', teacher, learner, activity, goal, finalProgress };
}

/**
 * Completes a staged course: M1 activity goal cycle first, then the M2
 * education completion, memories, directed relationships and mentor link.
 */
function completeTeaching(
  state: WorldState,
  content: M1Content,
  completion: StagedTeachingCompletion,
  emit: Emit,
): void {
  const { teacher, learner, activity, goal, finalProgress } = completion;
  const goalReached = goal.progress >= goal.targetXP;
  completeIfReady(state, content, learner, activity, goal, emit, true);
  teacher.activeActivityId = null;
  const completed = emit(m2Event(state, 'education_completed', [teacher.characterId, learner.characterId], {
    activityId: activity.activityId,
    teacherId: teacher.characterId,
    learnerId: learner.characterId,
    skillId: goal.targetId,
    outcome: goalReached ? 'goal_reached' : 'completed',
    goalId: goal.goalId,
  }, [activity.startEventId, finalProgress.id]));
  recordCompletedTeaching(state, teacher.characterId, learner.characterId, completed);
  recordEventMemories(state, completed, [teacher.characterId, learner.characterId], EDUCATION_COMPLETION_SALIENCE);
  applyCompletionRelationships(state, teacher, learner, content.m2Rules, completed, emit);
  establishMentorLink(state, teacher, learner, completed, emit);
}

/**
 * Writes the durable disciple evidence once per ordered pair, before any mentor
 * link applies, so eligibility outlives the rolling event window and survives a
 * skipped link at capacity. The projection is bounded by 32x31 distinct pairs.
 */
function recordCompletedTeaching(
  state: WorldState,
  teacherId: ActorId,
  learnerId: ActorId,
  completion: WorldEvent,
): void {
  if (teacherId === learnerId) return;
  const recorded = state.completedTeachings.some((record) =>
    record.teacherId === teacherId && record.learnerId === learnerId);
  if (recorded) return;
  state.completedTeachings.push({
    teacherId,
    learnerId,
    eventId: completion.id,
    completedMonthIndex: state.clock.monthIndex,
  });
}

function applyCompletionRelationships(
  state: WorldState,
  teacher: Character,
  learner: Character,
  rules: M2Rules,
  completion: WorldEvent,
  emit: Emit,
): void {
  const pairs = [
    {
      fromId: learner.characterId,
      toId: teacher.characterId,
      deltas: {
        trust: rules.completionLearnerToTeacherTrustDelta,
        obligation: rules.completionLearnerToTeacherObligationDelta,
      },
    },
    {
      fromId: teacher.characterId,
      toId: learner.characterId,
      deltas: { affection: rules.completionTeacherToLearnerAffectionDelta },
    },
  ].sort((left, right) => compareStableIds(left.fromId, right.fromId) || compareStableIds(left.toId, right.toId));
  for (const pair of pairs) applyDirectedRelationshipChange(state, pair.fromId, pair.toId, pair.deltas, completion, emit);
}

function applyDirectedRelationshipChange(
  state: WorldState,
  fromId: ActorId,
  toId: ActorId,
  deltas: Partial<RelationshipDimensions>,
  cause: WorldEvent,
  emit: Emit,
): void {
  const existing = state.relationships.find((edge) => edge.fromId === fromId && edge.toId === toId);
  const before: RelationshipDimensions = existing
    ? {
        trust: existing.trust,
        affection: existing.affection,
        fear: existing.fear,
        obligation: existing.obligation,
        rivalry: existing.rivalry,
      }
    : { ...ZERO_DIMENSIONS };
  const after: RelationshipDimensions = {
    trust: clampDimension(before.trust + (deltas.trust ?? 0)),
    affection: clampDimension(before.affection + (deltas.affection ?? 0)),
    fear: clampDimension(before.fear + (deltas.fear ?? 0)),
    obligation: clampDimension(before.obligation + (deltas.obligation ?? 0)),
    rivalry: clampDimension(before.rivalry + (deltas.rivalry ?? 0)),
  };
  const changed = RELATIONSHIP_DIMENSIONS.filter((dimension) => before[dimension] !== after[dimension]);
  if (changed.length === 0) return;
  if (!existing && state.relationships.length >= MAX_RELATIONSHIPS) {
    emit({
      eventFormatVersion: 2,
      monthIndex: state.clock.monthIndex,
      type: 'relationship_effect_skipped',
      participants: sortedIds([fromId, toId]),
      causalRefs: [cause.id],
      visibility: 'objective',
      payload: { fromId, toId, dimensions: changed, reason: 'RELATIONSHIP_CAP', sourceEventId: cause.id },
    } as unknown as EventInput);
    return;
  }

  const event = emit({
    eventFormatVersion: 2,
    monthIndex: state.clock.monthIndex,
    type: 'relationship_changed',
    participants: sortedIds([fromId, toId]),
    causalRefs: [cause.id],
    visibility: 'objective',
    payload: { fromId, toId, before, after, causalEventIds: [cause.id] },
  } as unknown as EventInput);
  const month = state.clock.monthIndex;
  if (existing) {
    existing.trust = after.trust;
    existing.affection = after.affection;
    existing.fear = after.fear;
    existing.obligation = after.obligation;
    existing.rivalry = after.rivalry;
    existing.updatedMonthIndex = month;
    existing.lastEventId = event.id;
  } else {
    state.relationships.push({ fromId, toId, ...after, updatedMonthIndex: month, lastEventId: event.id });
  }
  recordEventMemories(state, event, [fromId, toId], RELATIONSHIP_CHANGE_SALIENCE);
}

function establishMentorLink(
  state: WorldState,
  teacher: Character,
  learner: Character,
  completion: WorldEvent,
  emit: Emit,
): void {
  const existing = state.mentorLinks.find((link) =>
    link.teacherId === teacher.characterId && link.learnerId === learner.characterId);
  if (existing) return;
  if (state.mentorLinks.length >= MAX_MENTOR_LINKS) {
    emit({
      eventFormatVersion: 2,
      monthIndex: state.clock.monthIndex,
      type: 'mentor_link_skipped',
      participants: sortedIds([teacher.characterId, learner.characterId]),
      causalRefs: [completion.id],
      visibility: 'objective',
      payload: {
        teacherId: teacher.characterId,
        learnerId: learner.characterId,
        educationEventId: completion.id,
        reason: 'MENTOR_LINK_CAP',
      },
    } as unknown as EventInput);
    return;
  }
  state.mentorLinks.push({
    teacherId: teacher.characterId,
    learnerId: learner.characterId,
    establishedMonthIndex: state.clock.monthIndex,
    educationEventId: completion.id,
  });
}

function recordEventMemories(
  state: WorldState,
  event: WorldEvent,
  ownerIds: readonly string[],
  salience: number,
): void {
  for (const ownerId of sortedIds(ownerIds)) {
    const owner = state.characters.find((character) => character.characterId === ownerId);
    if (!owner || owner.status !== 'living') continue;
    state.memories.push({
      ownerId: owner.characterId,
      eventId: event.id,
      salience,
      confidence: MEMORY_CONFIDENCE,
      recordedMonthIndex: event.monthIndex,
    });
    pruneMemories(state, owner.characterId);
  }
}

/** Retains the 64 highest-salience entries: newer month, then smaller event ID. */
function pruneMemories(state: WorldState, ownerId: ActorId): void {
  const owned = state.memories.filter((memory) => memory.ownerId === ownerId);
  if (owned.length <= MAX_MEMORIES_PER_CHARACTER) return;
  const keep = new Set(owned
    .slice()
    .sort((left, right) =>
      right.salience - left.salience ||
      right.recordedMonthIndex - left.recordedMonthIndex ||
      compareStableIds(left.eventId, right.eventId))
    .slice(0, MAX_MEMORIES_PER_CHARACTER)
    .map((memory) => memory.eventId));
  state.memories = state.memories.filter((memory) => memory.ownerId !== ownerId || keep.has(memory.eventId));
}

function clampDimension(value: number): number {
  return Math.max(-10_000, Math.min(10_000, value));
}

function sortedIds(ids: readonly string[]): string[] {
  return [...new Set(ids)].sort(compareStableIds);
}

function m2Event(
  state: WorldState,
  type: 'education_progressed' | 'education_completed',
  participants: readonly string[],
  payload: Record<string, unknown>,
  causalRefs: readonly string[] = [],
): EventInput {
  return {
    eventFormatVersion: 2,
    monthIndex: state.clock.monthIndex,
    type,
    participants: sortedIds(participants),
    causalRefs,
    visibility: 'objective',
    payload,
  } as unknown as EventInput;
}

function progressTravel(
  state: WorldState,
  character: Character,
  activity: Activity & { kind: 'travel' },
  routeById: ReadonlyMap<string, M1RouteEdge>,
  emit: Emit,
): { progressed: boolean; completion: StagedM1Completion | null } {
  const goal = state.goals.find((item) => item.goalId === activity.goalId);
  const edgeId = activity.edgeIds[activity.currentLegIndex];
  const edge = edgeId ? routeById.get(edgeId) : undefined;
  if (!goal || goal.kind !== 'reach_location' || goal.status !== 'open' || !edge || edge.fromLocationId !== character.locationId) {
    throw new Error('INVALID_TRAVEL_ACTIVITY');
  }
  activity.progress += 1;
  activity.remainingMonths -= 1;
  activity.currentLegRemaining -= 1;
  if (activity.currentLegRemaining > 0) return { progressed: false, completion: null };

  const fromLocationId = character.locationId;
  character.locationId = edge.toLocationId;
  emit(m1Event(state, character, 'travel_edge_arrived', {
    characterId: character.characterId,
    activityId: activity.activityId,
    edgeId: edge.edgeId,
    fromLocationId,
    toLocationId: edge.toLocationId,
  }));
  goal.waitMonths = 0;
  if (activity.currentLegIndex + 1 < activity.edgeIds.length) {
    activity.currentLegIndex += 1;
    const nextEdge = routeById.get(activity.edgeIds[activity.currentLegIndex]!);
    if (!nextEdge) throw new Error('INVALID_TRAVEL_ACTIVITY');
    activity.currentLegRemaining = nextEdge.durationMonths;
    return { progressed: true, completion: null };
  }
  goal.progress = 1;
  return { progressed: true, completion: { kind: 'm1', character, activity, goal } };
}

function isGoalFeasible(goal: Goal, character: Character, content: M1Content): boolean {
  if (goal.kind === 'improve_skill') return character.skills[goal.targetId] !== undefined;
  if (goal.targetId === character.locationId) return false;
  return findRoute(content.routeEdges, character.locationId, goal.targetId).status === 'found';
}

function completeIfReady(state: WorldState, content: M1Content, character: Character, activity: Activity, goal: Goal, emit: Emit, force = false): void {
  if (!force && activity.remainingMonths > 0) return;
  activity.remainingMonths = 0;
  emit(m1Event(state, character, 'activity_completed', {
    characterId: character.characterId,
    activityId: activity.activityId,
    goalId: goal.goalId,
    outcome: 'completed',
  }));
  state.activities = state.activities.filter((item) => item.activityId !== activity.activityId);
  character.activeActivityId = null;
  const goalReached = goal.kind === 'improve_skill'
    ? goal.progress >= goal.targetXP
    : goal.progress >= 1;
  if (!goalReached) return;
  goal.status = 'completed';
  character.goalIds = character.goalIds.filter((id) => id !== goal.goalId);

  const nextGoalId = deriveStableId('goal', `${character.characterId}|${goal.templateGoalId}|${goal.cycleIndex + 1}`);
  const nextGoal = nextGoalFrom(goal, nextGoalId, character, content, state.clock.monthIndex);
  state.goals.push(nextGoal);
  character.goalIds.push(nextGoal.goalId);
  const retained = state.goals
    .filter((item) => item.actorId === character.characterId && item.status === 'completed')
    .sort((a, b) => a.createdMonthIndex - b.createdMonthIndex || a.cycleIndex - b.cycleIndex);
  for (const old of retained.slice(0, Math.max(0, retained.length - 32))) {
    state.goals = state.goals.filter((item) => item.goalId !== old.goalId);
  }
  emit(m1Event(state, character, 'goal_cycle_completed', {
    characterId: character.characterId,
    templateGoalId: goal.templateGoalId,
    completedGoalId: goal.goalId,
    nextGoalId,
    cycleIndex: goal.cycleIndex + 1,
  }));
}

function nextGoalFrom(goal: Goal, goalId: string, character: Character, content: M1Content, month: number): Goal {
  if (goal.kind === 'improve_skill') {
    const currentXp = character.skills[goal.targetId]?.xp ?? 0;
    return { ...goal, goalId, status: 'open', cycleIndex: goal.cycleIndex + 1, cycleStartXp: currentXp, progress: 0, createdMonthIndex: month, waitMonths: 0 };
  }
  const template = content.goalTemplates.find((item) => item.templateGoalId === goal.templateGoalId);
  if (!template || template.kind !== 'reach_location') throw new Error('INVALID_TRAVEL_GOAL_TEMPLATE');
  return {
    ...goal,
    goalId,
    status: 'open',
    cycleIndex: goal.cycleIndex + 1,
    targetId: template.targetLocationIds[(goal.cycleOffset + goal.cycleIndex + 1) % template.targetLocationIds.length]!,
    cycleOffset: goal.cycleOffset,
    progress: 0,
    createdMonthIndex: month,
    waitMonths: 0,
  };
}

type Candidate = { goal: Goal; actions: Array<{ kind: 'train' | 'travel'; targetId: string; duration: number; edgeIds: string[]; progressDelta: number; remainingGoal: number }> };
function chooseAndStart(
  state: WorldState,
  content: M1Content,
  character: Character,
  streams: RngStreams,
  emit: Emit,
  allowTravelStarts = true,
): void {
  const candidates: Candidate[] = [];
  const reasonCodes = new Set<DecisionEvidence['reasonCodes'][number]>();
  for (const goal of state.goals.filter((item) => item.actorId === character.characterId && item.status === 'open').sort((a, b) => compareStableIds(a.goalId, b.goalId))) {
    if (goal.kind === 'improve_skill') {
      const xp = character.skills[goal.targetId]?.xp;
      if (xp === undefined) { reasonCodes.add('INVALID_TARGET'); continue; }
      const delta = calculateTrainingXp(character.aptitudeBP, character.ageMonths);
      candidates.push({ goal, actions: [{ kind: 'train', targetId: goal.targetId, duration: 1, edgeIds: [], progressDelta: delta, remainingGoal: goal.targetXP - goal.progress }] });
      continue;
    }
    if (!allowTravelStarts) continue;
    if (goal.targetId === character.locationId) { reasonCodes.add('ALREADY_AT_TARGET'); continue; }
    const route = findRoute(content.routeEdges, character.locationId, goal.targetId);
    if (route.status !== 'found') { reasonCodes.add(route.reason); continue; }
    candidates.push({ goal, actions: [{ kind: 'travel', targetId: goal.targetId, duration: route.durationMonths, edgeIds: route.edgeIds, progressDelta: 1, remainingGoal: 1 }] });
  }
  if (candidates.length === 0) return;

  const goalCandidateData = candidates.map(({ goal, actions }) => {
    const progressTarget = goal.kind === 'improve_skill' ? goal.targetXP : 1;
    const factors = {
      progress: Math.min(10000, Math.floor((10000 * goal.progress) / progressTarget)),
      urgency: Math.min(10000, Math.floor((10000 * goal.waitMonths) / 24)),
      feasibility: actions.length > 0 ? 10000 : 0,
      continuity: character.lastDecision?.selectedGoalId === goal.goalId ? 10000 : 0,
    };
    return { goal, score: weighted(factors, GOAL_WEIGHTS), factors };
  });
  const waiting = goalCandidateData.filter((candidate) => candidate.goal.waitMonths >= 120);
  const base = waiting.length
    ? waiting.filter((candidate) => candidate.goal.waitMonths === Math.max(...waiting.map((item) => item.goal.waitMonths)))
    : goalCandidateData;
  const maximum = Math.max(...base.map((item) => item.score));
  const tied = base.filter((item) => item.score === maximum).sort((a, b) => compareStableIds(a.goal.goalId, b.goal.goalId));
  let selected: typeof tied[number] | undefined;
  let tieIndex: number | undefined;
  if (!waiting.length && character.lastDecision) {
    const previous = goalCandidateData.find((item) => item.goal.goalId === character.lastDecision?.selectedGoalId);
    const highestOther = Math.max(-1, ...goalCandidateData.filter((item) => item.goal.goalId !== previous?.goal.goalId).map((item) => item.score));
    if (previous && highestOther <= previous.score + 500) selected = previous;
  }
  if (!selected) {
    if (tied.length > 1) tieIndex = streams.nextInt('character.ai', tied.length);
    selected = tied[tieIndex ?? 0]!;
  }
  const action = candidates.find((candidate) => candidate.goal.goalId === selected.goal.goalId)!.actions[0]!;
  const actionFactors = {
    goalFit: 10000,
    expectedProgress: Math.min(10000, Math.floor((10000 * action.progressDelta) / Math.max(1, action.remainingGoal))),
    durationCost: 10000 - Math.min(10000, Math.floor((10000 * action.duration) / 12)),
    feasibility: 10000,
  };
  const actionId = `${action.kind}:${action.targetId}`;
  const activityId = deriveStableId('activity', `${character.characterId}|${state.clock.monthIndex}|${actionId}`);
  const eventReasons = [...reasonCodes].sort() as DecisionEvidence['reasonCodes'];
  const decision = {
    monthIndex: state.clock.monthIndex,
    weightsVersion: 'm1-selector-v1' as const,
    goalCandidates: goalCandidateData.map(({ goal, score, factors }) => ({ goalId: goal.goalId, score, factors })),
    actionCandidates: [{ actionId, kind: action.kind, targetId: action.targetId, durationMonths: action.duration, progressDelta: action.progressDelta, remainingGoal: Math.max(1, action.remainingGoal), score: weighted(actionFactors, ACTION_WEIGHTS), factors: actionFactors }],
    selectedGoalId: selected.goal.goalId,
    selectedActionId: actionId,
    selectedGoalCycleIndex: selected.goal.cycleIndex,
    selectedActionCycleIndex: selected.goal.cycleIndex,
    ...(tieIndex === undefined ? {} : { tieIndex, rngStateAfterTie: streams.snapshot().streams['character.ai'] }),
    reasonCodes: [...eventReasons, ...(waiting.length ? ['GOAL_STARVATION_OVERRIDE' as const] : []), ...(tieIndex === undefined ? [] : ['TIE_SEEDED' as const])],
  };
  character.lastDecision = decision;
  character.recentDecisionIds = [...character.recentDecisionIds, {
    decisionId: deriveStableId('decision', `${character.characterId}|${state.clock.monthIndex}|${selected.goal.goalId}|${actionId}`),
    monthIndex: state.clock.monthIndex,
    goalId: selected.goal.goalId,
    actionId,
  }].slice(-32);
  emit(m1Event(state, character, 'goal_selected', {
    characterId: character.characterId,
    goalId: selected.goal.goalId,
    score: selected.score,
    reasonCodes: decision.reasonCodes,
  }));
  const activity: Activity = action.kind === 'train'
    ? { activityId, actorId: character.characterId, goalId: selected.goal.goalId, targetId: action.targetId, startMonthIndex: state.clock.monthIndex, durationMonths: action.duration, remainingMonths: action.duration, progress: 0, status: 'active', outcome: null, interruptionPolicy: 'none', resourceReservations: [], kind: 'train' }
    : { activityId, actorId: character.characterId, goalId: selected.goal.goalId, targetId: action.targetId, startMonthIndex: state.clock.monthIndex, durationMonths: action.duration, remainingMonths: action.duration, progress: 0, status: 'active', outcome: null, interruptionPolicy: 'none', resourceReservations: [], kind: 'travel', edgeIds: action.edgeIds, currentLegIndex: 0, currentLegRemaining: content.routeEdges.find((edge) => edge.edgeId === action.edgeIds[0])!.durationMonths };
  state.activities.push(activity);
  character.activeActivityId = activityId;
  emit(m1Event(state, character, 'activity_started', { characterId: character.characterId, goalId: selected.goal.goalId, activityId, kind: action.kind, targetId: action.targetId }));
}

function weighted(factors: Record<string, number>, weights: readonly number[]): number {
  const values = Object.values(factors);
  return values.reduce((sum, factor, index) => sum + Math.floor((factor * weights[index]!) / 10000), 0);
}

function m1Event(state: WorldState, character: Character, type: string, payload: Record<string, unknown>): EventInput {
  return {
    eventFormatVersion: 1,
    monthIndex: state.clock.monthIndex,
    type,
    participants: [character.characterId],
    causalRefs: [],
    visibility: 'objective',
    payload,
  } as unknown as EventInput;
}

/** Approved age-band hazard in basis points; the final band is open-ended. */
function mortalityHazardBP(ageMonths: number, rules: M2Rules): number {
  for (const band of rules.mortalityBands) {
    if (band.maxAgeMonthsExclusive === null || ageMonths < band.maxAgeMonthsExclusive) return band.hazardBP;
  }
  return 0;
}

/**
 * One monthly mortality roll per living character on its own
 * `character.life.<characterId>` stream, in stable actor order, including
 * zero-hazard months. Deaths are collected before cleanup so succession can
 * never settle on a character this month's cleanup also kills.
 */
function applyMortality(
  state: WorldState,
  streams: RngStreams,
  rules: M2Rules,
  emit: Emit,
  hooks: M1MortalityHooks,
): void {
  const living = [...state.characters]
    .filter((character) => character.status === 'living')
    .sort((left, right) => compareStableIds(left.characterId, right.characterId));
  const dying: Character[] = [];
  for (const character of living) {
    const roll = streams.nextInt(`character.life.${character.characterId}`, 10_000);
    if (roll < mortalityHazardBP(character.ageMonths, rules)) dying.push(character);
  }
  if (dying.length === 0) return;

  const dyingIds = new Set(dying.map((character) => character.characterId));
  for (const character of dying) {
    const wasFocused = state.focusCharacterId === character.characterId;
    const successor = wasFocused ? selectSuccessor(state, character.characterId, dyingIds) : null;
    const deathExtras = hooks.beforeCharacterDied?.({
      characterId: character.characterId,
      dyingCharacterIds: dyingIds,
      boundActivityIds: state.activities
        .filter((activity) => activity.actorId === character.characterId && 'contractId' in activity)
        .map((activity) => activity.activityId)
        .sort(compareStableIds),
      boundGoalIds: state.goals
        .filter((goal) => goal.actorId === character.characterId && goal.status === 'open' && 'contractId' in goal)
        .map((goal) => goal.goalId)
        .sort(compareStableIds),
      wasFocused,
    });
    const partnerIds: string[] = [];
    const endedActivityIds = [...(deathExtras?.endedActivityIds ?? [])];
    const interruptionEventIds = [...(deathExtras?.causalRefs ?? [])];

    for (const activity of [...state.activities]) {
      if (activity.kind === 'teach') {
        const isTeacher = activity.teacherId === character.characterId;
        const isLearner = activity.learnerId === character.characterId;
        if (!isTeacher && !isLearner) continue;
        const survivorId = isTeacher ? activity.learnerId : activity.teacherId;
        const survivor = state.characters.find((candidate) => candidate.characterId === survivorId)!;
        partnerIds.push(survivorId);
        endedActivityIds.push(activity.activityId);
        const interruption = emit({
          eventFormatVersion: 2,
          monthIndex: state.clock.monthIndex,
          type: 'activity_interrupted',
          participants: sortedIds([activity.teacherId, activity.learnerId]),
          causalRefs: teachingInterruptionCausalRefs(state, activity),
          visibility: 'objective',
          payload: {
            activityId: activity.activityId,
            actorId: character.characterId,
            reason: isTeacher ? 'teacher_died' : 'learner_died',
          },
        } as unknown as EventInput);
        interruptionEventIds.push(interruption.id);
        // The trust delta assumes a survivor. When both partners die this month
        // the pair records the interruption but no relationship change between
        // two dead characters.
        if (!dyingIds.has(survivorId)) {
          applyDirectedRelationshipChange(
            state,
            survivorId,
            character.characterId,
            { trust: rules.interruptionSurvivorToDeceasedTrustDelta },
            interruption,
            emit,
          );
          survivor.activeActivityId = null;
        }
        state.activities = state.activities.filter((candidate) => candidate.activityId !== activity.activityId);
        continue;
      }
      if (activity.actorId !== character.characterId) continue;
      endedActivityIds.push(activity.activityId);
      state.activities = state.activities.filter((candidate) => candidate.activityId !== activity.activityId);
    }

    character.activeActivityId = null;
    const cancelledGoalIds = state.goals
      .filter((goal) => goal.actorId === character.characterId && goal.status === 'open')
      .map((goal) => goal.goalId)
      .concat(deathExtras?.cancelledGoalIds ?? [])
      .filter((goalId, index, ids) => ids.indexOf(goalId) === index)
      .sort(compareStableIds);
    for (const goal of state.goals) {
      if (goal.actorId === character.characterId && goal.status === 'open') goal.status = 'cancelled';
    }
    character.goalIds = [];
    character.status = 'deceased';
    character.deathMonthIndex = state.clock.monthIndex;
    character.deathCause = 'age';
    pruneTerminalGoals(state, character.characterId);

    const deathParticipants = sortedIds([
      character.characterId,
      ...partnerIds,
      ...(successor ? [successor.characterId] : []),
    ]);
    const deathEvent = emit({
      eventFormatVersion: 2,
      monthIndex: state.clock.monthIndex,
      type: 'character_died',
      participants: deathParticipants,
      causalRefs: [...new Set(interruptionEventIds)].sort(compareStableIds),
      visibility: 'objective',
      payload: {
        characterId: character.characterId,
        deathMonthIndex: state.clock.monthIndex,
        cause: 'age',
        cancelledGoalIds,
        endedActivityIds: [...new Set(endedActivityIds)].sort(compareStableIds),
        wasFocused,
      },
    } as unknown as EventInput);
    recordEventMemories(state, deathEvent, deathParticipants, DEATH_SALIENCE);
    hooks.afterCharacterDied?.({
      characterId: character.characterId,
      dyingCharacterIds: dyingIds,
      deathEventId: deathEvent.id,
      wasFocused,
      successorCharacterId: successor?.characterId ?? null,
    });

    if (wasFocused) {
      state.focusCharacterId = successor?.characterId ?? null;
      emit({
        eventFormatVersion: 2,
        monthIndex: state.clock.monthIndex,
        type: 'legacy_focus_changed',
        participants: sortedIds([character.characterId, ...(successor ? [successor.characterId] : [])]),
        causalRefs: [deathEvent.id],
        visibility: 'objective',
        payload: {
          previousId: character.characterId,
          currentId: successor?.characterId ?? null,
          reason: successor ? 'succession' : 'no_eligible_heir',
        },
      } as unknown as EventInput);
    }
  }
}

/** Interruption references its start event and the latest retained progress. */
function teachingInterruptionCausalRefs(state: WorldState, activity: Activity & { kind: 'teach' }): string[] {
  const causalRefs = [activity.startEventId];
  for (let index = state.events.length - 1; index >= 0; index -= 1) {
    const event = state.events[index]!;
    if (event.type === 'education_progressed' && event.payload.activityId === activity.activityId) {
      causalRefs.push(event.id);
      break;
    }
  }
  return causalRefs;
}

/** Keeps at most 32 terminal goals: newest month, then cycle, then smallest ID. */
function pruneTerminalGoals(state: WorldState, actorId: ActorId): void {
  const terminal = state.goals
    .filter((goal) => goal.actorId === actorId && goal.status !== 'open')
    .sort((left, right) =>
      right.createdMonthIndex - left.createdMonthIndex ||
      right.cycleIndex - left.cycleIndex ||
      compareStableIds(left.goalId, right.goalId));
  const retained = new Set(
    terminal.slice(0, MAX_COMPLETED_GOALS_PER_CHARACTER).map((goal) => goal.goalId),
  );
  state.goals = state.goals.filter((goal) =>
    goal.actorId !== actorId || goal.status === 'open' || retained.has(goal.goalId));
}

type SuccessorCandidate = {
  readonly characterId: ActorId;
  readonly tier: number;
  readonly distance: number;
  readonly birthMonthIndex: number;
};

const HEIR_TIERS = { descendant: 0, blood: 1, social: 2, disciple: 3 } as const;

function compareSuccessorCandidates(left: SuccessorCandidate, right: SuccessorCandidate): number {
  return left.tier - right.tier ||
    left.distance - right.distance ||
    left.birthMonthIndex - right.birthMonthIndex ||
    compareStableIds(left.characterId, right.characterId);
}

/**
 * Approved succession priority: biological descendants, other blood relatives,
 * social children/adopted heirs, then disciples with a completed teaching
 * record. Character death cleanup marks this month's other deaths first, so
 * `unavailable` keeps focus off a character marked deceased in this tick.
 */
function selectSuccessor(
  state: WorldState,
  deceasedId: ActorId,
  unavailable: ReadonlySet<string>,
): Character | null {
  const charactersById = new Map<string, Character>(state.characters.map((character) => [character.characterId, character]));
  const isAvailable = (characterId: string): boolean => {
    if (characterId === deceasedId || unavailable.has(characterId)) return false;
    return charactersById.get(characterId)?.status === 'living';
  };
  const best = new Map<string, SuccessorCandidate>();
  const consider = (characterId: string, tier: number, distance: number): void => {
    if (!isAvailable(characterId)) return;
    const character = charactersById.get(characterId)!;
    const candidate: SuccessorCandidate = {
      characterId: character.characterId,
      tier,
      distance,
      birthMonthIndex: character.birthMonthIndex,
    };
    const existing = best.get(characterId);
    if (!existing || compareSuccessorCandidates(candidate, existing) < 0) best.set(characterId, candidate);
  };

  const descendants = descendantDistances(state.parentage, deceasedId);
  for (const [characterId, distance] of descendants) {
    consider(characterId, HEIR_TIERS.descendant, distance);
  }
  for (const [characterId, distance] of bloodRelativeDistances(state.parentage, deceasedId)) {
    if (descendants.has(characterId)) continue;
    consider(characterId, HEIR_TIERS.blood, distance);
  }
  for (const record of state.parentage) {
    if (record.socialParentIds.includes(deceasedId)) consider(record.childId, HEIR_TIERS.social, 1);
  }
  for (const learnerId of discipleIds(state, deceasedId)) {
    consider(learnerId, HEIR_TIERS.disciple, 0);
  }

  const selected = [...best.values()].sort(compareSuccessorCandidates)[0];
  return selected ? charactersById.get(selected.characterId) ?? null : null;
}

type Parentage = WorldState['parentage'][number];

/** Shortest directed biological child-to-descendant edge counts. */
function descendantDistances(parentage: readonly Parentage[], ancestorId: ActorId): Map<string, number> {
  const childrenByParent = new Map<string, string[]>();
  for (const record of parentage) {
    for (const parentId of record.biologicalParentIds) {
      const children = childrenByParent.get(parentId) ?? [];
      children.push(record.childId);
      childrenByParent.set(parentId, children);
    }
  }
  const distances = new Map<string, number>();
  let frontier = childrenByParent.get(ancestorId) ?? [];
  let distance = 1;
  while (frontier.length > 0) {
    const next: string[] = [];
    for (const childId of frontier) {
      if (childId === ancestorId || distances.has(childId)) continue;
      distances.set(childId, distance);
      next.push(...(childrenByParent.get(childId) ?? []));
    }
    frontier = next;
    distance += 1;
  }
  return distances;
}

/** Shortest undirected biological parent-child edge counts, excluding the origin. */
function bloodRelativeDistances(parentage: readonly Parentage[], originId: ActorId): Map<string, number> {
  const neighbours = new Map<string, string[]>();
  const link = (left: string, right: string): void => {
    const adjacent = neighbours.get(left) ?? [];
    adjacent.push(right);
    neighbours.set(left, adjacent);
  };
  for (const record of parentage) {
    for (const parentId of record.biologicalParentIds) {
      link(record.childId, parentId);
      link(parentId, record.childId);
    }
  }
  const distances = new Map<string, number>();
  let frontier = neighbours.get(originId) ?? [];
  let distance = 1;
  while (frontier.length > 0) {
    const next: string[] = [];
    for (const characterId of frontier) {
      if (characterId === originId || distances.has(characterId)) continue;
      distances.set(characterId, distance);
      next.push(...(neighbours.get(characterId) ?? []));
    }
    frontier = next;
    distance += 1;
  }
  return distances;
}

/**
 * Learners with a completed teaching record from the teacher. The durable
 * projection, not the retained event window or capped mentor links, defines
 * eligibility, so eviction and a skipped mentor link never erase a disciple.
 */
function discipleIds(state: WorldState, teacherId: ActorId): string[] {
  const learners = new Set<string>();
  for (const record of state.completedTeachings) {
    if (record.teacherId !== teacherId) continue;
    if (record.learnerId !== teacherId) learners.add(record.learnerId);
  }
  return [...learners].sort(compareStableIds);
}
