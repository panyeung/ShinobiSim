import { compareStableIds, deriveStableId, formatSequenceId } from '../core/ids';
import { MAX_GOALS_PER_CHARACTER, type M3EntityRef } from '../core/types';
import type { M5RejectionCode } from '../core/m5Commands';
import type { M5WorldState } from '../core/m5Types';
import type { M1Content } from '../core/registry';
import { findRoute } from '../travel/pathfinding';

/**
 * Pure M5 player-action rule slices (M5-15). Each resolver validates the
 * frozen contract preconditions and returns typed operations plus event drafts
 * for M5-16 to commit; rejected commands never mutate inputs and return only
 * M5RejectionCode literals. Dedicated v5 events use `player_action` and the
 * frozen M2 `education_started` bridge uses `public_command`.
 */

export interface M5ActionCharacter {
  readonly characterId: string;
  readonly status: 'living' | 'deceased';
  readonly locationId: string;
  readonly activeActivityId: string | null;
  readonly aptitudeBP: number;
  readonly ageMonths: number;
  readonly skills: Readonly<Record<string, { readonly xp: number }>>;
  readonly goalIds: readonly string[];
}

export type M5ActionGoalRecord =
  | {
    readonly goalId: string;
    readonly templateGoalId: string;
    readonly actorId: string;
    readonly kind: 'improve_skill';
    readonly targetId: string;
    readonly status: 'open' | 'completed' | 'cancelled';
    readonly cycleIndex: number;
    readonly cycleStartXp: number;
    readonly progress: number;
    readonly targetXP: number;
    readonly createdMonthIndex: number;
    readonly waitMonths: number;
  }
  | {
    readonly goalId: string;
    readonly templateGoalId: string;
    readonly actorId: string;
    readonly kind: 'reach_location';
    readonly targetId: string;
    readonly status: 'open' | 'completed' | 'cancelled';
    readonly cycleIndex: number;
    readonly cycleOffset: number;
    readonly progress: number;
    readonly createdMonthIndex: number;
    readonly waitMonths: number;
  }
  | {
    readonly goalId: string;
    readonly templateGoalId: string;
    readonly actorId: string;
    readonly kind: 'reach_province';
    readonly targetProvinceId: string;
    readonly contractId: string;
    readonly status: 'open' | 'completed' | 'cancelled';
    readonly cycleIndex: number;
    readonly progress: number;
    readonly createdMonthIndex: number;
    readonly waitMonths: number;
  };

export interface M5ActionActivityRecord {
  readonly activityId: string;
  readonly actorId: string;
  readonly goalId: string;
  readonly kind: 'train' | 'travel' | 'teach';
  readonly teacherId?: string;
  readonly learnerId?: string;
  readonly contractId?: string;
}

/** Structural subset of schema-7 state read by the slices (never mutated). */
export interface M5ActionWorldState {
  readonly worldId: string;
  readonly clock: { readonly monthIndex: number };
  readonly eventSequence: number;
  readonly characters: readonly M5ActionCharacter[];
  readonly goals: readonly M5ActionGoalRecord[];
  readonly activities: readonly M5ActionActivityRecord[];
}

type M5ActionGoal = Exclude<M5WorldState['goals'][number], { kind: 'reach_province' }>;
type M5ActionActivity = Exclude<M5WorldState['activities'][number], { contractId: string }>;

export type M5ActionOperation =
  | { readonly kind: 'add_goal'; readonly goal: M5ActionGoal }
  | { readonly kind: 'set_goal_ids'; readonly characterId: string; readonly goalIds: readonly string[] }
  | { readonly kind: 'add_activity'; readonly activity: M5ActionActivity }
  | { readonly kind: 'set_active_activity'; readonly characterId: string; readonly activityId: string };

export interface M5TrainingStartedDraft {
  readonly type: 'training_started';
  readonly budgetClass: 'player_action';
  readonly participants: readonly M3EntityRef[];
  readonly causalRefs: readonly string[];
  readonly payload: {
    readonly characterId: string;
    readonly activityId: string;
    readonly goalId: string;
    readonly skillId: string;
  };
}

export interface M5FreeTravelStartedDraft {
  readonly type: 'free_travel_started';
  readonly budgetClass: 'player_action';
  readonly participants: readonly M3EntityRef[];
  readonly causalRefs: readonly string[];
  readonly payload: {
    readonly characterId: string;
    readonly activityId: string;
    readonly goalId: string;
    readonly destinationProvinceId: string;
  };
}

export interface M5ConflictAvoidedDraft {
  readonly type: 'conflict_avoided';
  readonly budgetClass: 'player_action';
  readonly participants: readonly M3EntityRef[];
  readonly causalRefs: readonly string[];
  readonly payload: {
    readonly actingCharacterId: string;
    readonly opponentCharacterId: string;
    readonly provinceId: string;
  };
}

export interface M5EducationStartedDraft {
  readonly type: 'education_started';
  readonly budgetClass: 'public_command';
  readonly participants: readonly M3EntityRef[];
  readonly causalRefs: readonly string[];
  readonly payload: {
    readonly activityId: string;
    readonly teacherId: string;
    readonly learnerId: string;
    readonly skillId: string;
    readonly durationMonths: number;
  };
}

export type M5ActionEventDraft =
  | M5TrainingStartedDraft
  | M5FreeTravelStartedDraft
  | M5ConflictAvoidedDraft
  | M5EducationStartedDraft;

export interface M5ActionApplied {
  readonly ok: true;
  readonly operations: readonly M5ActionOperation[];
  readonly events: readonly M5ActionEventDraft[];
  /** Every applied action increments revision exactly once at commit. */
  readonly revisionDelta: 1;
}

export interface M5ActionRejected {
  readonly ok: false;
  readonly code: M5RejectionCode;
  readonly message: string;
}

export type M5ActionOutcome = M5ActionApplied | M5ActionRejected;

function reject(code: M5RejectionCode, message: string): M5ActionRejected {
  return { ok: false, code, message };
}

function applied(operations: readonly M5ActionOperation[], event: M5ActionEventDraft): M5ActionApplied {
  return { ok: true, operations, events: [event], revisionDelta: 1 };
}

function characterRef(id: string): M3EntityRef {
  return { kind: 'character', id };
}

function provinceRef(id: string): M3EntityRef {
  return { kind: 'province', id };
}

/** Canonical unique participant ordering required by the v5 event envelope. */
function canonicalParticipants(...refs: readonly M3EntityRef[]): M3EntityRef[] {
  const byKey = new Map<string, M3EntityRef>();
  for (const ref of refs) byKey.set(`${ref.kind}\u0000${ref.id}`, ref);
  return [...byKey.values()].sort((left, right) =>
    compareStableIds(left.kind, right.kind) || compareStableIds(left.id, right.id));
}

function findCharacter(state: M5ActionWorldState, characterId: string): M5ActionCharacter | undefined {
  return state.characters.find((character) => character.characterId === characterId);
}

/**
 * Frozen M2 `isBusy` rule (m2Lifecycle.ts:338-343): an active pointer or any
 * activity owned by the character (including a paired teaching role) is busy.
 */
function isCharacterBusy(state: M5ActionWorldState, characterId: string): boolean {
  if (findCharacter(state, characterId)?.activeActivityId !== null) return true;
  return state.activities.some((activity) =>
    activity.actorId === characterId
    || (activity.kind === 'teach'
      && (activity.teacherId === characterId || activity.learnerId === characterId)));
}

function nextGoalCycleIndex(state: M5ActionWorldState, actorId: string, templateGoalId: string): number {
  let maxCycleIndex = -1;
  for (const goal of state.goals) {
    if (goal.actorId === actorId && goal.templateGoalId === templateGoalId) {
      maxCycleIndex = Math.max(maxCycleIndex, goal.cycleIndex);
    }
  }
  return maxCycleIndex + 1;
}

function sortedOpenGoalId(
  state: M5ActionWorldState,
  predicate: (goal: M5ActionGoalRecord) => boolean,
): string | null {
  const matches = state.goals.filter((goal) => goal.status === 'open' && predicate(goal));
  if (matches.length === 0) return null;
  matches.sort((left, right) => compareStableIds(left.goalId, right.goalId));
  return matches[0]!.goalId;
}

export interface StartTrainingInput {
  readonly state: M5ActionWorldState;
  readonly content: M1Content;
  readonly commandId: string;
  readonly payload: { readonly actingCharacterId: string; readonly skillId: string };
}

/**
 * `start_training`: M1 activity semantics (kind `train`, duration/progress 1
 * month, goal-linked; monthly XP uses frozen calculateTrainingXp through
 * monthly.ts:269-289). Rejections match the frozen M5 contract row.
 */
export function resolveStartTraining(input: StartTrainingInput): M5ActionOutcome {
  const { state, content, commandId, payload } = input;
  const character = findCharacter(state, payload.actingCharacterId);
  if (!character) return reject('UNKNOWN_CHARACTER', `Character ${payload.actingCharacterId} does not exist`);
  if (character.status !== 'living') return reject('CHARACTER_DECEASED', `Character ${character.characterId} is deceased`);
  if (isCharacterBusy(state, character.characterId)) {
    return reject('CHARACTER_BUSY', `Character ${character.characterId} already has an active activity`);
  }

  const skillTemplates = content.goalTemplates
    .filter((template): template is Extract<M1Content['goalTemplates'][number], { kind: 'improve_skill' }> =>
      template.kind === 'improve_skill' && template.skillId === payload.skillId)
    .sort((left, right) => compareStableIds(left.templateGoalId, right.templateGoalId));
  if (skillTemplates.length === 0) {
    return reject('UNKNOWN_SKILL', `Skill ${payload.skillId} does not exist in this content`);
  }
  const registeredSkill = character.skills[payload.skillId];
  if (registeredSkill === undefined) {
    return reject('UNKNOWN_SKILL', `Character ${character.characterId} does not have ${payload.skillId} registered`);
  }

  const operations: M5ActionOperation[] = [];
  let goalId = sortedOpenGoalId(state, (goal) =>
    goal.actorId === character.characterId
    && goal.kind === 'improve_skill'
    && goal.targetId === payload.skillId);
  if (goalId === null) {
    // M1 training activities are goal-linked (monthly.ts:269-289 rejects a
    // train activity whose goal is missing or not an open improve_skill goal).
    if (character.goalIds.length >= MAX_GOALS_PER_CHARACTER) {
      return reject('GOAL_CAPACITY', `Character ${character.characterId} already holds ${MAX_GOALS_PER_CHARACTER} open goals`);
    }
    const template = skillTemplates[0]!;
    const cycleIndex = nextGoalCycleIndex(state, character.characterId, template.templateGoalId);
    goalId = deriveStableId('goal', `${character.characterId}|${template.templateGoalId}|${cycleIndex}`);
    if (state.goals.some((goal) => goal.goalId === goalId)) {
      return reject('INVARIANT_VIOLATION', `Training goal ID ${goalId} already exists`);
    }
    const goal = {
      goalId,
      templateGoalId: template.templateGoalId,
      actorId: character.characterId,
      kind: 'improve_skill',
      targetId: payload.skillId,
      status: 'open',
      cycleIndex,
      cycleStartXp: registeredSkill.xp,
      progress: 0,
      targetXP: template.targetXP,
      createdMonthIndex: state.clock.monthIndex,
      waitMonths: 0,
    } as unknown as M5ActionGoal;
    operations.push({ kind: 'add_goal', goal });
    operations.push({
      kind: 'set_goal_ids',
      characterId: character.characterId,
      goalIds: [...character.goalIds, goalId].sort(compareStableIds),
    });
  }

  const activityId = deriveStableId('activity', `${state.worldId}|${commandId}`);
  const activity = {
    activityId,
    actorId: character.characterId,
    goalId,
    targetId: payload.skillId,
    startMonthIndex: state.clock.monthIndex,
    durationMonths: 1,
    remainingMonths: 1,
    progress: 0,
    status: 'active',
    outcome: null,
    interruptionPolicy: 'none',
    resourceReservations: [],
    kind: 'train',
  } as unknown as M5ActionActivity;
  operations.push({ kind: 'add_activity', activity });
  operations.push({ kind: 'set_active_activity', characterId: character.characterId, activityId });

  const event: M5TrainingStartedDraft = {
    type: 'training_started',
    budgetClass: 'player_action',
    participants: canonicalParticipants(characterRef(character.characterId)),
    causalRefs: [],
    payload: { characterId: character.characterId, activityId, goalId, skillId: payload.skillId },
  };
  return applied(operations, event);
}

export interface StartFreeTravelInput {
  readonly state: M5ActionWorldState;
  readonly content: M1Content;
  readonly commandId: string;
  readonly payload: { readonly actingCharacterId: string; readonly destinationProvinceId: string };
}

/**
 * `start_free_travel`: unbound M1 travel (`interruptionPolicy: 'none'`) over
 * the frozen directed route graph using deterministic `findRoute` shortest
 * paths. Never requires or creates a contract; M3 `start_travel` is untouched.
 */
export function resolveStartFreeTravel(input: StartFreeTravelInput): M5ActionOutcome {
  const { state, content, commandId, payload } = input;
  const character = findCharacter(state, payload.actingCharacterId);
  if (!character) return reject('UNKNOWN_CHARACTER', `Character ${payload.actingCharacterId} does not exist`);
  if (character.status !== 'living') return reject('CHARACTER_DECEASED', `Character ${character.characterId} is deceased`);
  if (isCharacterBusy(state, character.characterId)) {
    return reject('CHARACTER_BUSY', `Character ${character.characterId} already has an active activity`);
  }

  const destinationProvinceId = payload.destinationProvinceId;
  if (!content.locations.some((location) => location.locationId === destinationProvinceId)) {
    return reject('UNKNOWN_LOCATION', `Location ${destinationProvinceId} does not exist`);
  }
  if (destinationProvinceId === character.locationId) {
    return reject('ALREADY_AT_DESTINATION', `Character ${character.characterId} is already at ${destinationProvinceId}`);
  }
  const graphNodeIds = new Set(content.routeEdges.flatMap((edge) => [edge.fromLocationId, edge.toLocationId]));
  if (!graphNodeIds.has(destinationProvinceId)) {
    return reject('LOCATION_NOT_ALLOWED', `Location ${destinationProvinceId} is not a travel province in the route graph`);
  }
  const route = findRoute(content.routeEdges, character.locationId, destinationProvinceId);
  if (route.status === 'already_at_target') {
    return reject('ALREADY_AT_DESTINATION', `Character ${character.characterId} is already at ${destinationProvinceId}`);
  }
  if (route.status === 'unreachable') {
    return reject('NO_ROUTE', `No route from ${character.locationId} to ${destinationProvinceId}`);
  }
  if (route.edgeIds.length === 0 || route.durationMonths <= 0) {
    return reject('INVARIANT_VIOLATION', 'Shortest route has no edges or duration');
  }
  const firstEdge = content.routeEdges.find((edge) => edge.edgeId === route.edgeIds[0]);
  if (!firstEdge) return reject('INVARIANT_VIOLATION', `Route first edge ${route.edgeIds[0]} is missing`);

  const operations: M5ActionOperation[] = [];
  let goalId = sortedOpenGoalId(state, (goal) =>
    goal.actorId === character.characterId
    && goal.kind === 'reach_location'
    && goal.targetId === destinationProvinceId);
  if (goalId === null) {
    // M1 free travel uses the unbound `travel` activity reducer (monthly.ts:594-631),
    // which requires an open reach_location goal owned by the actor.
    if (character.goalIds.length >= MAX_GOALS_PER_CHARACTER) {
      return reject('GOAL_CAPACITY', `Character ${character.characterId} already holds ${MAX_GOALS_PER_CHARACTER} open goals`);
    }
    const travelTemplates = content.goalTemplates
      .filter((template): template is Extract<M1Content['goalTemplates'][number], { kind: 'reach_location' }> =>
        template.kind === 'reach_location')
      .sort((left, right) => compareStableIds(left.templateGoalId, right.templateGoalId));
    const template = travelTemplates.find((candidate) => candidate.targetLocationIds.includes(destinationProvinceId));
    if (!template) {
      return reject('LOCATION_NOT_ALLOWED', `No reach_location goal template targets ${destinationProvinceId}`);
    }
    const cycleIndex = nextGoalCycleIndex(state, character.characterId, template.templateGoalId);
    goalId = deriveStableId('goal', `${character.characterId}|${template.templateGoalId}|${cycleIndex}`);
    if (state.goals.some((goal) => goal.goalId === goalId)) {
      return reject('INVARIANT_VIOLATION', `Travel goal ID ${goalId} already exists`);
    }
    // Frozen goal invariant (invariants.ts:165-166) requires
    // targetLocationIds[(cycleOffset + cycleIndex) % len] === targetId, so the
    // offset must be derived from the destination index and the chosen cycle.
    const targetLocationCount = template.targetLocationIds.length;
    const destinationOffset = template.targetLocationIds.indexOf(destinationProvinceId);
    const cycleOffset = ((destinationOffset - (cycleIndex % targetLocationCount)) + targetLocationCount) % targetLocationCount;
    const goal = {
      goalId,
      templateGoalId: template.templateGoalId,
      actorId: character.characterId,
      kind: 'reach_location',
      targetId: destinationProvinceId,
      status: 'open',
      cycleIndex,
      cycleOffset,
      progress: 0,
      createdMonthIndex: state.clock.monthIndex,
      waitMonths: 0,
    } as unknown as M5ActionGoal;
    operations.push({ kind: 'add_goal', goal });
    operations.push({
      kind: 'set_goal_ids',
      characterId: character.characterId,
      goalIds: [...character.goalIds, goalId].sort(compareStableIds),
    });
  }

  const activityId = deriveStableId('activity', `${state.worldId}|${commandId}`);
  const activity = {
    activityId,
    actorId: character.characterId,
    goalId,
    targetId: destinationProvinceId,
    startMonthIndex: state.clock.monthIndex,
    durationMonths: route.durationMonths,
    remainingMonths: route.durationMonths,
    progress: 0,
    status: 'active',
    outcome: null,
    interruptionPolicy: 'none',
    resourceReservations: [],
    kind: 'travel',
    edgeIds: [...route.edgeIds],
    currentLegIndex: 0,
    currentLegRemaining: firstEdge.durationMonths,
  } as unknown as M5ActionActivity;
  operations.push({ kind: 'add_activity', activity });
  operations.push({ kind: 'set_active_activity', characterId: character.characterId, activityId });

  const event: M5FreeTravelStartedDraft = {
    type: 'free_travel_started',
    budgetClass: 'player_action',
    participants: canonicalParticipants(characterRef(character.characterId), provinceRef(destinationProvinceId)),
    causalRefs: [],
    payload: { characterId: character.characterId, activityId, goalId, destinationProvinceId },
  };
  return applied(operations, event);
}

export interface AvoidConflictInput {
  readonly state: M5ActionWorldState;
  readonly payload: { readonly actingCharacterId: string; readonly opponentCharacterId: string };
}

/**
 * `avoid_conflict`: both characters must be living, distinct and co-located in
 * the same province (M3 same-province access rule: character.locationId is the
 * province ID, matching m4Engine.ts:1386-1387 release_captive). Emits only one
 * `conflict_avoided` event and no combat, injury, reward or activity operation.
 */
export function resolveAvoidConflict(input: AvoidConflictInput): M5ActionOutcome {
  const { state, payload } = input;
  const acting = findCharacter(state, payload.actingCharacterId);
  if (!acting) return reject('UNKNOWN_CHARACTER', `Character ${payload.actingCharacterId} does not exist`);
  const opponent = findCharacter(state, payload.opponentCharacterId);
  if (!opponent) return reject('UNKNOWN_CHARACTER', `Character ${payload.opponentCharacterId} does not exist`);
  if (acting.status !== 'living') return reject('CHARACTER_DECEASED', `Character ${acting.characterId} is deceased`);
  if (opponent.status !== 'living') return reject('CHARACTER_DECEASED', `Character ${opponent.characterId} is deceased`);
  if (acting.characterId === opponent.characterId) {
    return reject('ACTORS_NOT_DISTINCT', 'A character cannot avoid conflict with itself');
  }
  if (acting.locationId !== opponent.locationId) {
    return reject('CHARACTERS_NOT_COLOCATED', 'Characters must share a province to avoid conflict');
  }
  const provinceId = acting.locationId;
  const event: M5ConflictAvoidedDraft = {
    type: 'conflict_avoided',
    budgetClass: 'player_action',
    participants: canonicalParticipants(
      characterRef(acting.characterId),
      characterRef(opponent.characterId),
      provinceRef(provinceId),
    ),
    causalRefs: [],
    payload: { actingCharacterId: acting.characterId, opponentCharacterId: opponent.characterId, provinceId },
  };
  return applied([], event);
}

export interface StartTeachingInput {
  readonly state: M5ActionWorldState;
  readonly content: M1Content;
  readonly commandId: string;
  readonly payload: { readonly teacherId: string; readonly learnerId: string; readonly skillId: string };
}

/**
 * Pure adapter for the frozen M2 `start_teaching` rules in m2Lifecycle.ts:269-336
 * (imported read-only; no frozen M2 code is modified). Validation order and
 * codes reproduce the frozen reducer exactly; operations describe the teaching
 * activity and both active pointers, and the event is the v5 bridge
 * `education_started` with budget class `public_command`.
 */
export function resolveStartTeaching(input: StartTeachingInput): M5ActionOutcome {
  const { state, content, commandId, payload } = input;
  const teacher = findCharacter(state, payload.teacherId);
  if (!teacher) return reject('UNKNOWN_CHARACTER', `Character ${payload.teacherId} does not exist`);
  const learner = findCharacter(state, payload.learnerId);
  if (!learner) return reject('UNKNOWN_CHARACTER', `Character ${payload.learnerId} does not exist`);
  if (teacher.status !== 'living') return reject('CHARACTER_DECEASED', `Teacher ${teacher.characterId} is deceased`);
  if (learner.status !== 'living') return reject('CHARACTER_DECEASED', `Learner ${learner.characterId} is deceased`);
  if (teacher.characterId === learner.characterId) {
    return reject('ACTORS_NOT_DISTINCT', 'Teacher and learner must be different characters');
  }
  if (isCharacterBusy(state, teacher.characterId)) {
    return reject('CHARACTER_BUSY', `Teacher ${teacher.characterId} already has an active activity`);
  }
  if (isCharacterBusy(state, learner.characterId)) {
    return reject('CHARACTER_BUSY', `Learner ${learner.characterId} already has an active activity`);
  }
  if (teacher.locationId !== learner.locationId) {
    return reject('CHARACTERS_NOT_COLOCATED', 'Teacher and learner must share a location');
  }

  const knownSkills = new Set(content.goalTemplates.flatMap((template) =>
    template.kind === 'improve_skill' ? [template.skillId] : []));
  if (!knownSkills.has(payload.skillId)) {
    return reject('UNKNOWN_SKILL', `Skill ${payload.skillId} does not exist in this content`);
  }
  const rules = content.m2Rules;
  const teacherSkill = teacher.skills[payload.skillId];
  if (teacherSkill === undefined) {
    return reject('TEACHER_SKILL_UNREGISTERED', `Teacher ${teacher.characterId} does not have ${payload.skillId}`);
  }
  if (teacherSkill.xp < rules.teacherMinXp) {
    return reject('TEACHER_SKILL_BELOW_THRESHOLD', `Teacher ${teacher.characterId} is below the ${rules.teacherMinXp} XP teaching threshold`);
  }
  if (learner.skills[payload.skillId] === undefined) {
    return reject('LEARNER_SKILL_UNREGISTERED', `Learner ${learner.characterId} does not have ${payload.skillId}`);
  }
  const goal = state.goals.find((candidate) =>
    candidate.actorId === learner.characterId
    && candidate.status === 'open'
    && candidate.kind === 'improve_skill'
    && candidate.targetId === payload.skillId);
  if (!goal) {
    return reject('LEARNER_GOAL_MISSING', `Learner ${learner.characterId} has no open ${payload.skillId} goal`);
  }

  const activityId = deriveStableId('activity', `${state.worldId}|${commandId}`);
  // The frozen M2 reducer emits education_started before pushing the activity;
  // M5 command event groups append in producer order, so its id is the next
  // contiguous event sequence.
  const startEventId = formatSequenceId('evt', state.eventSequence + 1);
  const activity = {
    activityId,
    actorId: learner.characterId,
    goalId: goal.goalId,
    targetId: payload.skillId,
    startMonthIndex: state.clock.monthIndex,
    durationMonths: rules.teachingDurationMonths,
    remainingMonths: rules.teachingDurationMonths,
    progress: 0,
    status: 'active',
    outcome: null,
    interruptionPolicy: 'none',
    resourceReservations: [],
    kind: 'teach',
    teacherId: teacher.characterId,
    learnerId: learner.characterId,
    startEventId,
  } as unknown as M5ActionActivity;
  const event: M5EducationStartedDraft = {
    type: 'education_started',
    budgetClass: 'public_command',
    participants: canonicalParticipants(
      characterRef(teacher.characterId),
      characterRef(learner.characterId),
    ),
    causalRefs: [],
    payload: {
      activityId,
      teacherId: teacher.characterId,
      learnerId: learner.characterId,
      skillId: payload.skillId,
      durationMonths: rules.teachingDurationMonths,
    },
  };
  return applied([
    { kind: 'add_activity', activity },
    { kind: 'set_active_activity', characterId: teacher.characterId, activityId },
    { kind: 'set_active_activity', characterId: learner.characterId, activityId },
  ], event);
}
