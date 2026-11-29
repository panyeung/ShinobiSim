import { compareStableIds, deriveStableId } from '../core/ids';
import type { M1Content, M1RouteEdge } from '../core/registry';
import { findRoute } from '../travel/pathfinding';
import { addSkillXp, calculateTrainingXp } from './training';
import type { RngStreams } from '../core/rng';
import type { ActorId, WorldEvent, WorldState } from '../core/types';

type Goal = WorldState['goals'][number];
type Character = WorldState['characters'][number];
type Activity = WorldState['activities'][number];
type EventInput = WorldEvent extends infer Event
  ? Event extends { id: string; sequence: number }
    ? Omit<Event, 'id' | 'sequence'>
    : never
  : never;
type Emit = (event: EventInput) => WorldEvent;
type DecisionEvidence = NonNullable<Character['lastDecision']>;

const GOAL_WEIGHTS = [4500, 1500, 2500, 1500] as const;
const ACTION_WEIGHTS = [5000, 2500, 1000, 1500] as const;

export function progressM1Month(
  state: WorldState,
  content: M1Content,
  streams: RngStreams,
  idleAtStart: ReadonlySet<ActorId>,
  emit: Emit,
): void {
  const actors = [...state.characters].sort((a, b) => compareStableIds(a.characterId, b.characterId));
  const routeById = new Map(content.routeEdges.map((edge) => [edge.edgeId, edge]));
  const existingGoalIds = new Set(state.goals.map((goal) => goal.goalId));
  const progressedGoalIds = new Set<string>();
  for (const character of actors) {
    const activity = state.activities.find((item) => item.actorId === character.characterId);
    if (!activity) continue;

    const progressed = activity.kind === 'train'
      ? progressTraining(state, content, character, activity, emit)
      : progressTravel(state, content, character, activity, routeById, emit);
    if (progressed) progressedGoalIds.add(activity.goalId);
  }

  // Wait time counts consecutive months an open goal stays feasible without
  // progress. Goals created by this month's cycle reset have not waited yet, and
  // infeasible goals (such as travel already at its target) do not accumulate.
  for (const character of actors) {
    for (const goal of state.goals) {
      if (goal.actorId !== character.characterId || goal.status !== 'open') continue;
      if (!existingGoalIds.has(goal.goalId) || progressedGoalIds.has(goal.goalId)) continue;
      if (!isGoalFeasible(goal, character, content)) {
        goal.waitMonths = 0;
        continue;
      }
      goal.waitMonths = Math.min(1_000_000, goal.waitMonths + 1);
    }
  }

  for (const character of actors) {
    if (!idleAtStart.has(character.characterId)) continue;
    if (state.activities.some((activity) => activity.actorId === character.characterId)) continue;
    chooseAndStart(state, content, character, streams, emit);
  }
}

function progressTraining(state: WorldState, content: M1Content, character: Character, activity: Activity & { kind: 'train' }, emit: Emit): boolean {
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
  completeIfReady(state, content, character, activity, goal, emit);
  return true;
}

function progressTravel(
  state: WorldState,
  content: M1Content,
  character: Character,
  activity: Activity & { kind: 'travel' },
  routeById: ReadonlyMap<string, M1RouteEdge>,
  emit: Emit,
): boolean {
  const goal = state.goals.find((item) => item.goalId === activity.goalId);
  const edgeId = activity.edgeIds[activity.currentLegIndex];
  const edge = edgeId ? routeById.get(edgeId) : undefined;
  if (!goal || goal.kind !== 'reach_location' || goal.status !== 'open' || !edge || edge.fromLocationId !== character.locationId) {
    throw new Error('INVALID_TRAVEL_ACTIVITY');
  }
  activity.progress += 1;
  activity.remainingMonths -= 1;
  activity.currentLegRemaining -= 1;
  if (activity.currentLegRemaining > 0) return false;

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
  } else {
    goal.progress = 1;
    completeIfReady(state, content, character, activity, goal, emit);
  }
  return true;
}

function isGoalFeasible(goal: Goal, character: Character, content: M1Content): boolean {
  if (goal.kind === 'improve_skill') return character.skills[goal.targetId] !== undefined;
  if (goal.targetId === character.locationId) return false;
  return findRoute(content.routeEdges, character.locationId, goal.targetId).status === 'found';
}

function completeIfReady(state: WorldState, content: M1Content, character: Character, activity: Activity, goal: Goal, emit: Emit): void {
  if (activity.remainingMonths > 0) return;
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
function chooseAndStart(state: WorldState, content: M1Content, character: Character, streams: RngStreams, emit: Emit): void {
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
