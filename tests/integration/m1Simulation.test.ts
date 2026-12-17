import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { executeCommand, runQuery } from '../../src/simulation/core/engine';
import { deriveStableId } from '../../src/simulation/core/ids';
import { assertWorldInvariants } from '../../src/simulation/core/invariants';
import { hashWorldState } from '../../src/simulation/core/state';
import { createArchive, parseArchive, serializeArchive } from '../../src/persistence/archive';
import { ContentRegistry } from '../../src/simulation/core/registry';
import { createWorld } from '../../src/simulation/core/state';
import { worldStateSchema } from '../../src/simulation/core/types';
import { monthIndexToCalendar } from '../../src/simulation/core/clock';
import { RngStreams } from '../../src/simulation/core/rng';
import {
  createM1StarvationWorld,
  createM1TestWorld,
  createM1TestWorldWithTrainingTarget,
  M1_TEST_PACK,
  M1_TEST_ROUTE_EDGES,
} from '../fixtures/m1Content';
import {
  ENGINE_VERSION,
  SCHEMA_VERSION,
  type WorldState,
} from '../../src/simulation/core/types';

type Decision = {
  selectedGoalId: string;
  selectedActionId: string | null;
  weightsVersion: string;
  tieIndex?: number;
  goalCandidates: Array<{ goalId: string; score: number; factors: Record<string, number> }>;
  actionCandidates: Array<{
    actionId: string;
    kind: 'train' | 'travel';
    targetId: string;
    durationMonths: number;
    progressDelta: number;
    remainingGoal: number;
    score: number;
    factors: Record<string, number>;
  }>;
  reasonCodes: string[];
};

type CharacterView = {
  characterId: string;
  controller: 'ai';
  birthMonthIndex: number;
  ageMonths: number;
  aptitudeBP: number;
  locationId: string;
  skills: Record<string, { xp: number }>;
  goalIds: string[];
  activeActivityId: string | null;
  lastDecision: Decision | null;
};

type GoalView = {
  goalId: string;
  actorId: string;
  templateGoalId: string;
  kind: 'improve_skill' | 'reach_location';
  status: 'open' | 'completed' | 'cancelled';
  cycleIndex: number;
  progress: number;
  targetXP?: number;
  targetId?: string;
  cycleStartXp?: number;
  cycleOffset?: number;
  waitMonths: number;
};

type EventView = {
  id: string;
  monthIndex: number;
  sequence: number;
  type: string;
  payload: Record<string, unknown>;
  participants?: string[];
  causalRefs?: string[];
  visibility?: 'objective';
  eventFormatVersion?: 1;
};

type ActivityView = {
  activityId: string;
  actorId: string;
  kind: 'train' | 'travel' | 'teach';
  targetId: string;
  startMonthIndex: number;
  durationMonths: number;
  remainingMonths: number;
  edgeIds?: string[];
  currentLegIndex?: number;
  currentLegRemaining?: number;
};

type M1WorldView = Omit<WorldState, 'events'> & {
  characters: CharacterView[];
  goals: GoalView[];
  activities: ActivityView[];
  events: EventView[];
};

function m1View(state: WorldState): M1WorldView {
  return state as unknown as M1WorldView;
}

function rejectsM1State(state: M1WorldView): boolean {
  const parsed = worldStateSchema.safeParse(state);
  if (!parsed.success) return true;
  try {
    assertWorldInvariants(parsed.data);
    return false;
  } catch {
    return true;
  }
}

function hysteresisState(seed: string, alternativeProgress: number): {
  state: M1WorldView;
  characterId: string;
  previousGoalId: string;
  alternativeGoalId: string;
} {
  let started: M1WorldView | undefined;
  let candidateCharacter: CharacterView | undefined;
  for (let attempt = 0; attempt < 128 && !candidateCharacter; attempt += 1) {
    const candidateSeed = `${seed}-${attempt}`;
    const candidate = m1View(advance(
      createM1TestWorldWithTrainingTarget(candidateSeed, 10000),
      `${candidateSeed}-start`,
      1,
    ));
    const selectedCharacter = candidate.characters.find((character) => {
      const selected = candidate.goals.find((goal) => goal.goalId === character.lastDecision?.selectedGoalId);
      return selected?.kind === 'improve_skill' && character.goalIds.some((goalId) => {
        const goal = candidate.goals.find((item) => item.goalId === goalId);
        return goal?.kind === 'improve_skill' && goal.goalId !== selected.goalId;
      });
    });
    if (selectedCharacter?.lastDecision) {
      started = candidate;
      candidateCharacter = selectedCharacter;
    }
  }
  if (!started || !candidateCharacter?.lastDecision) throw new Error('test seed set did not select a training goal');
  const previousGoalId = candidateCharacter.lastDecision.selectedGoalId;
  const previous = started.goals.find((goal) => goal.goalId === previousGoalId);
  const alternative = started.goals.find((goal) =>
    candidateCharacter.goalIds.includes(goal.goalId) &&
    goal.kind === 'improve_skill' && goal.goalId !== previousGoalId,
  );
  if (!previous || !alternative || !previous.targetId || !alternative.targetId) {
    throw new Error('test fixture does not contain two training goals with skill targets');
  }

  const state = structuredClone(started);
  state.activities = [];
  for (const character of state.characters) character.activeActivityId = null;
  const actor = state.characters.find((character) => character.characterId === candidateCharacter.characterId);
  if (!actor) throw new Error('test character disappeared');
  for (const goalId of actor.goalIds) {
    const goal = state.goals.find((item) => item.goalId === goalId);
    if (!goal || goal.kind !== 'improve_skill' || !goal.targetId) continue;
    goal.cycleStartXp = 0;
    goal.targetXP = 10000;
    goal.progress = goal.goalId === alternative.goalId ? alternativeProgress : 0;
    goal.waitMonths = 0;
    actor.skills[goal.targetId] = { xp: goal.progress };
  }
  return { state, characterId: actor.characterId, previousGoalId, alternativeGoalId: alternative.goalId };
}

function infeasibleTravelPriorState(seed: string): { state: M1WorldView; characterId: string; priorGoalId: string } {
  const started = m1View(advance(createM1TestWorld(seed), `${seed}-start`, 1));
  const actor = started.characters.find((character) => {
    const goal = started.goals.find((item) => item.goalId === character.lastDecision?.selectedGoalId);
    return goal?.kind === 'reach_location';
  });
  if (!actor?.lastDecision) throw new Error('test seed did not select a travel goal');
  const prior = started.goals.find((goal) => goal.goalId === actor.lastDecision?.selectedGoalId);
  if (!prior?.targetId) throw new Error('selected travel goal has no target');
  const state = structuredClone(started);
  state.activities = [];
  for (const character of state.characters) character.activeActivityId = null;
  const targetActor = state.characters.find((character) => character.characterId === actor.characterId);
  if (!targetActor) throw new Error('test character disappeared');
  targetActor.locationId = prior.targetId;
  return { state, characterId: actor.characterId, priorGoalId: prior.goalId };
}

function advance(
  state: WorldState | M1WorldView,
  commandId: string,
  months: number,
): WorldState {
  const result = executeCommand(state as unknown as WorldState, {
    commandId,
    actorId: state.controllerId,
    expectedRevision: state.revision,
    kind: 'advance',
    payload: { months, interruptionPolicy: 'none' },
  });
  if (result.result.status === 'rejected') {
    throw new Error(`unexpected advance rejection: ${result.result.code}: ${result.result.message}`);
  }
  return result.state;
}

function shortestTestPath(from: string, to: string): string[] {
  const paths: Array<{ duration: number; edgeIds: string[] }> = [];
  const visit = (locationId: string, seen: Set<string>, edgeIds: string[], duration: number) => {
    if (locationId === to) {
      paths.push({ duration, edgeIds });
      return;
    }
    for (const edge of M1_TEST_ROUTE_EDGES) {
      if (edge.fromLocationId !== locationId || seen.has(edge.toLocationId)) continue;
      visit(
        edge.toLocationId,
        new Set([...seen, edge.toLocationId]),
        [...edgeIds, edge.edgeId],
        duration + edge.durationMonths,
      );
    }
  };
  visit(from, new Set([from]), [], 0);
  paths.sort((left, right) => {
    if (left.duration !== right.duration) return left.duration - right.duration;
    const leftIds = left.edgeIds.join('\u0000');
    const rightIds = right.edgeIds.join('\u0000');
    return leftIds < rightIds ? -1 : leftIds > rightIds ? 1 : 0;
  });
  const result = paths[0];
  if (!result) throw new Error(`No test route from ${from} to ${to}`);
  return result.edgeIds;
}

describe('M1 character simulation contract', () => {
  it('[M1-CORE-01] creates a versioned deterministic character world', () => {
    const left = createM1TestWorld('m1-core-version');
    const right = createM1TestWorld('m1-core-version');

    expect(ENGINE_VERSION).toBe('0.4.0');
    expect(SCHEMA_VERSION).toBe(4);
    expect(left.engineVersion).toBe('0.4.0');
    expect(left.schemaVersion).toBe(4);
    expect(left.worldId).toBe(right.worldId);
    expect(hashWorldState(left)).toBe(hashWorldState(right));

    const changedContent = createM1TestWorld('m1-core-version', '1.0.1');
    expect(changedContent.content.hash).not.toBe(left.content.hash);
    expect(changedContent.worldId).not.toBe(left.worldId);
    expect(left.worldId).toBe(
      deriveStableId(
        'world',
        `${left.engineVersion}|${left.schemaVersion}|${left.content.hash}|${left.seed}`,
      ),
    );
    expect(
      deriveStableId('world', `0.3.1|${left.schemaVersion}|${left.content.hash}|${left.seed}`),
    ).not.toBe(left.worldId);
    expect(
      deriveStableId('world', `${left.engineVersion}|${left.schemaVersion + 1}|${left.content.hash}|${left.seed}`),
    ).not.toBe(left.worldId);
  });

  it('[M1-CORE-02] derives distinct stable AI rosters from different seeds', () => {
    const first = m1View(createM1TestWorld('m1-roster-a'));
    const second = m1View(createM1TestWorld('m1-roster-b'));
    const firstIds = (first.characters ?? []).map((character) => character.characterId);
    const secondIds = (second.characters ?? []).map((character) => character.characterId);

    expect(firstIds.length).toBeGreaterThanOrEqual(3);
    expect(firstIds).toHaveLength(new Set(firstIds).size);
    expect(secondIds).toHaveLength(new Set(secondIds).size);
    expect(firstIds).not.toEqual(secondIds);
    expect((first.characters ?? []).every((character) => character.controller === 'ai')).toBe(true);
  });

  it('[M1-CORE-03] rejects malformed M1 schema, ownership, score, event, and bound cases', () => {
    const state = m1View(advance(createM1TestWorld('m1-invariants'), 'm1-invariants-start', 1));
    expect(state.characters).toBeDefined();
    expect(state.characters?.length ?? 0).toBeGreaterThanOrEqual(3);
    expect(state.goals.length).toBeGreaterThan(0);
    expect(state.activities.length).toBeGreaterThan(0);
    const first = state.characters?.[0];
    const second = state.characters?.[1];
    const active = state.activities.find((activity) => activity.actorId === first?.characterId);
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    expect(active).toBeDefined();
    if (!first || !second || !active) return;

    const cases: Array<{ label: string; mutate: (broken: M1WorldView) => void }> = [
      { label: 'duplicate character ID', mutate: (broken) => { broken.characters[1]!.characterId = broken.characters[0]!.characterId; } },
      { label: 'non-AI controller', mutate: (broken) => { (broken.characters[0] as unknown as { controller: string }).controller = 'player'; } },
      { label: 'invalid observer controller identity', mutate: (broken) => { broken.controllerId = 'player_invalid123' as WorldState['controllerId']; } },
      { label: 'unknown character location', mutate: (broken) => { broken.characters[0]!.locationId = 'm1test:location-missing'; } },
      { label: 'negative age', mutate: (broken) => { broken.characters[0]!.ageMonths = -1; } },
      { label: 'birth before minimum', mutate: (broken) => { broken.characters[0]!.birthMonthIndex = -1201; } },
      { label: 'birth after current month', mutate: (broken) => { broken.characters[0]!.birthMonthIndex = broken.clock.monthIndex + 1; } },
      { label: 'unknown goal owner', mutate: (broken) => { broken.goals[0]!.actorId = 'character_missing' as typeof broken.goals[number]['actorId']; } },
      { label: 'incorrect open-goal count', mutate: (broken) => { broken.characters[0]!.goalIds = []; } },
      { label: 'unknown goal target', mutate: (broken) => { broken.goals[0]!.targetId = 'm1test:missing-target'; } },
      { label: 'duplicate goal ID', mutate: (broken) => { broken.goals[1]!.goalId = broken.goals[0]!.goalId; } },
      { label: 'broken reciprocal activity link', mutate: (broken) => { broken.characters[0]!.activeActivityId = null; } },
      { label: 'duplicate activity ID', mutate: (broken) => { broken.activities[1]!.activityId = broken.activities[0]!.activityId; } },
      { label: 'zero activity duration', mutate: (broken) => { broken.activities[0]!.durationMonths = 0; } },
      { label: 'oversized completed-goal history', mutate: (broken) => {
        const goal = structuredClone(broken.goals[0]!);
        goal.status = 'completed';
        goal.goalId = `${goal.goalId}-extra`;
        for (let index = 0; index < 33; index += 1) {
          broken.goals.push({ ...goal, goalId: `${goal.goalId}-${index}` });
        }
      } },
      { label: 'malformed decision factor', mutate: (broken) => {
        const decision = broken.characters[0]!.lastDecision;
        if (decision?.goalCandidates[0]) decision.goalCandidates[0].factors.progress = 10001;
      } },
      { label: 'invalid RNG stream name', mutate: (broken) => { delete broken.rng.streams['character.ai']; } },
      { label: 'malformed content hash', mutate: (broken) => { broken.content.hash = 'invalid'; } },
      { label: 'event beyond current month', mutate: (broken) => { broken.events[0]!.monthIndex = broken.clock.monthIndex + 1; } },
      { label: 'duplicate event sequence', mutate: (broken) => { broken.events[1]!.sequence = broken.events[0]!.sequence; } },
      { label: 'duplicate event ID', mutate: (broken) => { broken.events[1]!.id = broken.events[0]!.id; } },
      { label: 'malformed event payload', mutate: (broken) => { broken.events[0]!.payload = {}; } },
    ];
    for (const item of cases) {
      const broken = structuredClone(state);
      item.mutate(broken);
      expect(rejectsM1State(broken), item.label).toBe(true);
    }
  });

  it('[M1-CORE-04] replays identical seed and commands to identical events and hashes', () => {
    const run = () => {
      let state = createM1TestWorld('m1-replay');
      state = advance(state, 'm1-replay-1', 1);
      state = advance(state, 'm1-replay-2', 24);
      return state;
    };
    const left = run();
    const right = run();

    expect(hashWorldState(left)).toBe(hashWorldState(right));
    expect(m1View(left).events).toEqual(m1View(right).events);
  });

  it('[M1-CORE-03] derives adult age at month zero and keeps age aligned across the year boundary', () => {
    let state = m1View(createM1TestWorld('m1-age-boundary'));
    const character = state.characters[0];
    expect(character).toBeDefined();
    if (!character) return;
    expect(character.ageMonths).toBe(-character.birthMonthIndex);
    expect(character.ageMonths).toBeGreaterThanOrEqual(240);

    state = m1View(advance(state, 'm1-age-boundary-to-month-11', 11));
    const month11 = state.characters.find((item) => item.characterId === character.characterId);
    expect(monthIndexToCalendar(state.clock.monthIndex)).toEqual({ year: 1, month: 12 });
    expect(month11?.ageMonths).toBe(state.clock.monthIndex - character.birthMonthIndex);

    state = m1View(advance(state, 'm1-age-boundary-to-month-12', 1));
    const month12 = state.characters.find((item) => item.characterId === character.characterId);
    expect(monthIndexToCalendar(state.clock.monthIndex)).toEqual({ year: 2, month: 1 });
    expect(month12?.ageMonths).toBe(state.clock.monthIndex - character.birthMonthIndex);
  });

  it('[M1-CORE-05] persists exact factor, weight, tie, and RNG evidence', () => {
    const initial = createM1TestWorld('m1-fixed-point');
    const start = m1View(structuredClone(initial));
    const uniqueActor = start.characters[0];
    const uniqueGoal = start.goals.find(
      (goal) => goal.actorId === uniqueActor?.characterId && goal.kind === 'improve_skill',
    );
    if (uniqueActor && uniqueGoal?.kind === 'improve_skill') {
      uniqueGoal.cycleStartXp = 0;
      uniqueGoal.progress = uniqueGoal.targetXP - 1;
      uniqueActor.skills[uniqueGoal.targetId] = { xp: uniqueGoal.targetXP - 1 };
    }
    const state = m1View(advance(start, 'm1-fixed-point-run', 1));
    expect(state.characters?.length ?? 0).toBeGreaterThan(0);

    const goalWeights = [4500, 1500, 2500, 1500] as const;
    const actionWeights = [5000, 2500, 1000, 1500] as const;
    const goalFactorOrder = ['progress', 'urgency', 'feasibility', 'continuity'] as const;
    const actionFactorOrder = ['goalFit', 'expectedProgress', 'durationCost', 'feasibility'] as const;
    const score = (factors: Record<string, number>, names: readonly string[], weights: readonly number[]) =>
      names.reduce((total, name, index) => {
        const factor = factors[name];
        expect(Number.isInteger(factor)).toBe(true);
        expect(factor).toBeGreaterThanOrEqual(0);
        expect(factor).toBeLessThanOrEqual(10000);
        return total + Math.floor((factor * weights[index]!) / 10000);
      }, 0);

    const expectedRng = RngStreams.fromSnapshot(initial.rng);
    let uniqueActorWasUnique = false;
    let tieCount = 0;
    for (const character of state.characters ?? []) {
      const decision = character.lastDecision;
      expect(decision).toBeDefined();
      if (!decision) continue;
      expect(decision.weightsVersion).toBe('m1-selector-v1');
      for (const candidate of decision.goalCandidates) {
        expect(candidate.score).toBe(score(candidate.factors, goalFactorOrder, goalWeights));
        const goal = state.goals.find((item) => item.goalId === candidate.goalId);
        expect(goal).toBeDefined();
        if (!goal) continue;
        const targetProgress = goal.kind === 'improve_skill'
          ? goal.targetXP
          : 1;
        expect(candidate.factors.progress).toBe(
          Math.min(10000, Math.floor((10000 * goal.progress) / targetProgress)),
        );
        expect(candidate.factors.urgency).toBe(
          Math.min(10000, Math.floor((10000 * goal.waitMonths) / 24)),
        );
        expect(candidate.factors.feasibility).toBe(10000);
        expect(candidate.factors.continuity).toBe(0);
      }
      for (const candidate of decision.actionCandidates) {
        expect(candidate.score).toBe(score(candidate.factors, actionFactorOrder, actionWeights));
        expect(candidate.factors.goalFit).toBe(10000);
        const selectedGoal = state.goals.find(
          (goal) => goal.goalId === decision.selectedGoalId,
        );
        expect(selectedGoal).toBeDefined();
        if (selectedGoal?.kind === 'improve_skill') {
          expect(candidate.remainingGoal).toBe(selectedGoal.targetXP - selectedGoal.progress);
        }
        expect(candidate.factors.expectedProgress).toBe(
          Math.min(10000, Math.floor((10000 * candidate.progressDelta) / candidate.remainingGoal)),
        );
        expect(candidate.factors.durationCost).toBe(
          10000 - Math.min(10000, Math.floor((10000 * candidate.durationMonths) / 12)),
        );
        expect(candidate.factors.feasibility).toBe(10000);
      }
      expect(decision.goalCandidates.map((candidate) => candidate.goalId)).toEqual(
        [...decision.goalCandidates.map((candidate) => candidate.goalId)].sort(),
      );
      expect(decision.actionCandidates.map((candidate) => candidate.actionId)).toEqual(
        [...decision.actionCandidates.map((candidate) => candidate.actionId)].sort(),
      );

      const maximum = Math.max(...decision.goalCandidates.map((candidate) => candidate.score));
      const tied = decision.goalCandidates.filter((candidate) => candidate.score === maximum);
      if (tied.length > 1) {
        expect(decision.tieIndex).toBeGreaterThanOrEqual(0);
        expect(decision.tieIndex).toBeLessThan(tied.length);
        expectedRng.nextInt('character.ai', tied.length);
        tieCount += 1;
      } else {
        expect(decision.tieIndex).toBeUndefined();
        if (character.characterId === uniqueActor?.characterId) uniqueActorWasUnique = true;
      }
    }
    expect(uniqueActorWasUnique).toBe(true);
    expect(tieCount).toBeGreaterThan(0);
    expect(state.rng.streams['character.ai']).toBe(expectedRng.snapshot().streams['character.ai']);
  });

  it('[M1-CORE-07] emits sequenced character initialization events at month zero', () => {
    const state = m1View(createM1TestWorld('m1-initial-events'));
    const initialized = state.events.filter((event) => String(event.type) === 'character_initialized');

    expect(state.revision).toBe(0);
    expect(state.clock.monthIndex).toBe(0);
    expect(state.characters).toBeDefined();
    expect(initialized).toHaveLength(state.characters?.length ?? 0);
    expect(initialized.map((event) => event.monthIndex)).toEqual(
      initialized.map(() => 0),
    );
    expect(initialized.map((event) => event.sequence)).toEqual(
      [...initialized.map((event) => event.sequence)].sort((a, b) => a - b),
    );
    expect(new Set(state.events.map((event) => event.id)).size).toBe(state.events.length);
  });

  it('[M1-CORE-07] orders multiple monthly events and accounts for retained and dropped events', () => {
    const state = m1View(advance(createM1TestWorld('m1-event-order'), 'm1-event-order-run', 2));
    const currentMonthEvents = state.events.filter((event) => event.monthIndex === 2);
    const sequences = state.events.map((event) => event.sequence);

    expect(currentMonthEvents.length).toBeGreaterThan(1);
    expect(sequences).toEqual([...sequences].sort((left, right) => left - right));
    expect(state.events.length + state.diagnostics.eventsDropped).toBe(state.eventSequence);
    expect(state.tickCount).toBe(state.clock.monthIndex);
    expect(currentMonthEvents[0]?.type).toBe('month_advanced');
    expect(currentMonthEvents[0]?.visibility).toBe('objective');
    expect(currentMonthEvents[0]?.participants).toEqual([]);
    expect(currentMonthEvents[0]?.causalRefs).toEqual([]);
    expect(currentMonthEvents.length).toBeLessThanOrEqual(97);
  });

  it('[M1-ENG-02] selects both training and travel and makes declared goal progress', () => {
    const selectedKinds = new Set<string>();
    const allEvents: EventView[] = [];
    let state = m1View(createM1TestWorld('m1-choice-positive-progress'));
    for (let month = 1; month <= 180; month += 1) {
      const previousSequence = state.eventSequence;
      state = m1View(advance(state, `m1-choice-positive-progress-${month}`, 1));
      allEvents.push(...state.events.filter((event) => event.sequence > previousSequence));
    }

    const actionStarts = allEvents.filter((event) =>
      event.type === 'activity_started' && event.monthIndex <= 160,
    );
    for (const started of actionStarts) {
      const kind = String(started.payload.kind);
      selectedKinds.add(kind);
      const activityId = String(started.payload.activityId);
      const goalId = String(started.payload.goalId);
      const targetId = String(started.payload.targetId);
      if (kind === 'train') {
        const progress = allEvents.find((event) =>
          event.type === 'skill_progressed' &&
          event.payload.activityId === activityId &&
          event.payload.skillId === targetId &&
          Number(event.payload.xpDelta) > 0,
        );
        expect(progress, `training action ${activityId} advanced its target skill`).toBeDefined();
        expect(allEvents.some((event) =>
          event.type === 'goal_cycle_completed' && event.payload.completedGoalId === goalId,
        )).toBe(true);
      } else {
        const arrival = allEvents.find((event) =>
          event.type === 'travel_edge_arrived' &&
          event.payload.activityId === activityId &&
          event.payload.toLocationId === targetId,
        );
        expect(arrival, `travel action ${activityId} reached its target`).toBeDefined();
        expect(allEvents.some((event) =>
          event.type === 'goal_cycle_completed' && event.payload.completedGoalId === goalId,
        )).toBe(true);
      }
    }

    expect(selectedKinds).toEqual(new Set(['train', 'travel']));
    expect(actionStarts.length).toBeGreaterThan(0);
  }, 120_000);

  it('[M1-ENG-01] records the goal and action evidence for autonomous choices', () => {
    const initial = m1View(createM1TestWorld('m1-choice'));
    const next = m1View(advance(initial, 'm1-choice-month', 1));

    expect(next.characters?.length ?? 0).toBeGreaterThanOrEqual(3);
    for (const character of next.characters ?? []) {
      expect(character.lastDecision).not.toBeNull();
      expect(character.lastDecision?.selectedGoalId).toBeTruthy();
      expect(character.lastDecision?.selectedActionId).toBeTruthy();
      expect(character.lastDecision?.goalCandidates.length).toBeGreaterThanOrEqual(2);
      expect(character.lastDecision?.actionCandidates.length).toBeGreaterThan(0);
    }
    expect(next.activities?.length ?? 0).toBeGreaterThan(0);
  });

  it('[M1-ENG-06] defers new decisions until the month after activity completion', () => {
    const prepared = m1View(createM1TestWorld('m1-month-order'));
    const trainingOnly = structuredClone(prepared);
    const retainedGoalIds = new Set<string>();
    for (const character of trainingOnly.characters) {
      character.goalIds = character.goalIds.filter((goalId) => {
        const goal = trainingOnly.goals.find((item) => item.goalId === goalId);
        return goal?.kind === 'improve_skill';
      }).slice(0, 2);
      character.goalIds.forEach((goalId) => retainedGoalIds.add(goalId));
    }
    trainingOnly.goals = trainingOnly.goals.filter((goal) => retainedGoalIds.has(goal.goalId));
    const monthOne = m1View(advance(trainingOnly as unknown as WorldState, 'm1-month-order-1', 1));
    const activeActors = monthOne.characters.filter((character) => character.activeActivityId !== null);
    expect(activeActors.length).toBeGreaterThanOrEqual(2);
    const idleCharacter = monthOne.characters.find(
      (character) => character.characterId !== activeActors[0]?.characterId,
    );
    expect(idleCharacter).toBeDefined();
    if (!idleCharacter) return;
    const mixed = structuredClone(monthOne);
    mixed.activities = mixed.activities.filter((activity) => activity.actorId !== idleCharacter.characterId);
    const idleActor = mixed.characters.find((character) => character.characterId === idleCharacter.characterId);
    if (!idleActor) return;
    idleActor.activeActivityId = null;
    const monthTwo = m1View(advance(mixed as unknown as WorldState, 'm1-month-order-2', 1));
    const events = monthTwo.events.filter((event) => event.monthIndex === 2);
    const completedActors = new Set(
      events
        .filter((event) => event.type === 'activity_completed')
        .map((event) => String(event.payload.characterId)),
    );
    const decisionActors = new Set(
      events
        .filter((event) => event.type === 'goal_selected' || event.type === 'activity_started')
        .map((event) => String(event.payload.characterId)),
    );

    expect(events[0]?.type).toBe('month_advanced');
    const typeOrder = events.map((event) => event.type);
    const progressIndex = typeOrder.indexOf('skill_progressed');
    const completionIndex = typeOrder.indexOf('activity_completed');
    const cycleIndex = typeOrder.indexOf('goal_cycle_completed');
    const decisionIndex = typeOrder.indexOf('goal_selected');
    const startIndex = typeOrder.indexOf('activity_started');
    expect(progressIndex).toBeGreaterThan(0);
    expect(completionIndex).toBeGreaterThan(progressIndex);
    expect(cycleIndex).toBeGreaterThan(completionIndex);
    expect(decisionIndex).toBeGreaterThan(cycleIndex);
    expect(startIndex).toBeGreaterThan(decisionIndex);
    const newlyStartedIds = new Set(
      events.filter((event) => event.type === 'activity_started')
        .map((event) => event.payload.activityId),
    );
    expect(events.some((event) =>
      (event.type === 'skill_progressed' || event.type === 'travel_edge_arrived') &&
      newlyStartedIds.has(event.payload.activityId),
    )).toBe(false);
    expect(monthTwo.characters?.length ?? 0).toBeGreaterThanOrEqual(3);
    for (const actorId of completedActors) expect(decisionActors.has(actorId)).toBe(false);
    for (const character of monthTwo.characters ?? []) {
      expect(character.ageMonths).toBe(monthTwo.clock.monthIndex - character.birthMonthIndex);
    }
  });

  it('[M1-ENG-07] rejects an invariant-breaking month without changing the input state', () => {
    const state = m1View(createM1TestWorld('m1-atomic-reject'));
    expect(state.characters).toBeDefined();
    if (!state.characters?.[0]) return;
    const broken = structuredClone(state);
    broken.characters[0]!.ageMonths = -1;
    const before = hashWorldState(broken as unknown as WorldState);

    const outcome = executeCommand(broken as unknown as WorldState, {
      commandId: 'm1-invalid-state-advance',
      actorId: broken.controllerId,
      expectedRevision: broken.revision,
      kind: 'advance',
      payload: { months: 1, interruptionPolicy: 'none' },
    });

    expect(outcome.result.status).toBe('rejected');
    expect(outcome.state).toBe(broken);
    expect(hashWorldState(outcome.state)).toBe(before);
  });

  it('[M1-ENG-03] rejects unreachable goal content before it can enter a playable world', () => {
    const brokenPack = {
      ...M1_TEST_PACK,
      definitions: M1_TEST_PACK.definitions.filter(
        (definition) => definition.id !== 'm1test:route-home-next',
      ),
    };

    expect(() =>
      createWorld({ seed: 'm1-disconnected-content', registry: new ContentRegistry([brokenPack]) }),
    ).toThrow(/reachable|route|content/i);
  });

  it('[M1-TRAIN-01] applies the fixed-point training XP formula at the declared fixture values', () => {
    const state = m1View(
      advance(createM1TestWorld('m1-training-formula'), 'm1-training-formula-run', 2),
    );
    const progress = state.events.filter((event) => event.type === 'skill_progressed');

    expect(progress.length).toBeGreaterThan(0);
    for (const event of progress) {
      const character = state.characters.find(
        (item) => item.characterId === event.payload.characterId,
      );
      expect(character).toBeDefined();
      if (!character) continue;
      expect(character.aptitudeBP).toBe(10000);
      expect(event.payload.xpDelta).toBe(100);
      expect(event.payload.xpTotal).toBeGreaterThanOrEqual(event.payload.xpDelta as number);
    }
  });

  it('[M1-ENG-04] preserves an active multimonth activity until completion', () => {
    const initial = m1View(createM1TestWorld('m1-activity-continuity'));
    const started = m1View(advance(initial, 'm1-activity-start', 1));
    const active = new Map(
      (started.activities ?? [])
        .filter((activity) => activity.remainingMonths > 1)
        .map((activity) => [activity.actorId, activity.activityId]),
    );
    const next = m1View(advance(started, 'm1-activity-progress', 1));

    for (const [actorId, activityId] of active) {
      expect(next.activities.some((activity) => activity.actorId === actorId && activity.activityId === activityId)).toBe(true);
    }
  });

  it('[M1-CORE-05] retains the prior feasible goal at 500 points and switches at 501', () => {
    for (const item of [
      { seed: 'm1-deadband-500', progress: 4446, expectedPrevious: true },
      { seed: 'm1-deadband-501', progress: 4448, expectedPrevious: false },
    ]) {
      const fixture = hysteresisState(item.seed, item.progress);
      const result = m1View(advance(fixture.state, `${item.seed}-decision`, 1));
      const actor = result.characters.find((character) => character.characterId === fixture.characterId);
      expect(actor?.lastDecision?.selectedGoalId).toBe(
        item.expectedPrevious ? fixture.previousGoalId : fixture.alternativeGoalId,
      );
    }
  });

  it('[M1-ENG-04] releases a previously selected travel goal when it is already satisfied by location', () => {
    const fixture = infeasibleTravelPriorState('m1-deadband-infeasible');
    const result = m1View(advance(fixture.state, 'm1-deadband-infeasible-decision', 1));
    const actor = result.characters.find((character) => character.characterId === fixture.characterId);
    expect(actor?.lastDecision?.selectedGoalId).not.toBe(fixture.priorGoalId);
    expect(actor?.lastDecision?.reasonCodes).toContain('ALREADY_AT_TARGET');
  });

  it('[M1-TRAVEL-01] chooses the minimum-duration path and stable edge-ID tie break', () => {
    let selected: { state: M1WorldView; activity: ActivityView } | undefined;
    for (let index = 0; index < 40 && !selected; index += 1) {
      const state = m1View(
        advance(createM1TestWorld(`m1-travel-path-${index}`), `m1-travel-path-${index}`, 1),
      );
      const activity = (state.activities ?? []).find((candidate) => candidate.kind === 'travel');
      if (activity) selected = { state, activity };
    }
    expect(selected).toBeDefined();
    if (!selected) return;

    const actor = selected.state.characters.find(
      (character) => character.characterId === selected?.activity.actorId,
    );
    expect(actor).toBeDefined();
    if (!actor) return;
    expect(selected.activity.edgeIds).toEqual(
      shortestTestPath(actor.locationId, selected.activity.targetId),
    );

    let arrived = selected.state;
    for (let month = 0; month < selected.activity.durationMonths; month += 1) {
      arrived = m1View(advance(arrived, `m1-travel-complete-${month}`, 1));
    }
    const arrivals = arrived.events.filter(
      (event) =>
        event.type === 'travel_edge_arrived' &&
        event.payload.activityId === selected?.activity.activityId,
    );
    expect(arrivals.map((event) => event.payload.edgeId)).toEqual(selected.activity.edgeIds);
    expect(
      arrived.characters.find((character) => character.characterId === actor.characterId)?.locationId,
    ).toBe(selected.activity.targetId);
  });

  it('[M1-TRAVEL-02] changes location only on planned edge arrivals and resumes the next leg later', () => {
    let started: M1WorldView | undefined;
    let travel: ActivityView | undefined;
    for (let index = 0; index < 40 && !travel; index += 1) {
      const candidate = m1View(
        advance(createM1TestWorld(`m1-travel-legs-${index}`), `m1-travel-legs-${index}`, 1),
      );
      const activity = (candidate.activities ?? []).find((item) => item.kind === 'travel');
      if (activity) {
        started = candidate;
        travel = activity;
      }
    }
    expect(started).toBeDefined();
    expect(travel).toBeDefined();
    if (!started || !travel) return;

    const characterBefore = started.characters.find((item) => item.characterId === travel?.actorId);
    expect(characterBefore).toBeDefined();
    if (!characterBefore) return;
    const beforeLocation = characterBefore.locationId;
    let state = m1View(advance(started, 'm1-travel-leg-first-month', 1));
    const firstMonthArrivals = state.events.filter(
      (event) =>
        event.type === 'travel_edge_arrived' && event.payload.activityId === travel?.activityId,
    );
    if (firstMonthArrivals.length === 0) {
      expect(
        state.characters.find((item) => item.characterId === characterBefore.characterId)?.locationId,
      ).toBe(beforeLocation);
    }
    while (state.clock.monthIndex < started.clock.monthIndex + travel.durationMonths) {
      state = m1View(advance(state, `m1-travel-leg-${state.clock.monthIndex}`, 1));
    }

    const arrivals = state.events.filter(
      (event) =>
        event.type === 'travel_edge_arrived' && event.payload.activityId === travel?.activityId,
    );
    expect(arrivals).toHaveLength(travel.edgeIds?.length ?? 0);
    expect(
      state.characters.find((item) => item.characterId === characterBefore.characterId)?.locationId,
    ).toBe(travel.targetId);
  });

  it('[M1-TRAVEL-03] rejects a serialized activity with a broken edge chain', () => {
    let state: M1WorldView | undefined;
    let travel: ActivityView | undefined;
    for (let index = 0; index < 40 && !travel; index += 1) {
      const candidate = m1View(
        advance(createM1TestWorld(`m1-travel-invalid-${index}`), `m1-travel-invalid-${index}`, 1),
      );
      const activity = (candidate.activities ?? []).find((item) => item.kind === 'travel');
      if (activity) {
        state = candidate;
        travel = activity;
      }
    }
    expect(state).toBeDefined();
    expect(travel?.edgeIds?.length).toBeGreaterThan(0);
    if (!state || !travel?.edgeIds?.length) return;

    const broken = structuredClone(state);
    const activity = broken.activities.find((item) => item.activityId === travel.activityId);
    expect(activity).toBeDefined();
    if (activity?.kind !== 'travel' || !activity.edgeIds.length) return;
    activity.edgeIds[0] = 'm1test:route-unknown';
    expect(() => assertWorldInvariants(broken as unknown as WorldState)).toThrow();
    expect(() => createArchive(broken as unknown as WorldState, 0)).toThrow();
  });

  it('[M1-ENG-05] services the same continuously feasible starved goal within the bound', () => {
    let state: M1WorldView | undefined;
    let observedActorId: string | undefined;
    let observedGoalId: string | undefined;
    for (let index = 0; index < 40 && !observedGoalId; index += 1) {
      const candidate = m1View(advance(
        createM1StarvationWorld(`m1-starvation-deterministic-${index}`),
        `m1-starvation-deterministic-${index}-start`,
        1,
      ));
      const traveler = candidate.characters.find((character) => character.activeActivityId &&
        candidate.activities.some((activity) => activity.activityId === character.activeActivityId && activity.kind === 'travel'));
      if (!traveler?.activeActivityId) continue;
      const waitingTraining = candidate.goals.find((goal) => goal.actorId === traveler.characterId &&
        goal.status === 'open' && goal.kind === 'improve_skill' && goal.goalId !== traveler.lastDecision?.selectedGoalId);
      if (!waitingTraining) continue;
      waitingTraining.waitMonths = 119;
      state = candidate;
      observedActorId = traveler.characterId;
      observedGoalId = waitingTraining.goalId;
    }
    expect(state, 'a deterministic seed must start a bounded travel activity').toBeDefined();
    expect(observedGoalId).toBeTruthy();
    if (!state || !observedActorId || !observedGoalId) return;
    expect(state.characters.every((character) => character.goalIds.length === 8)).toBe(true);
    const observed = new Map<string, { actorId: string; goalId: string; activityId: string }>();
    const progressMonths = new Map<string, number>();
    const allEvents: EventView[] = [];
    let laterCycleActionScoreSeen = false;
    let maxObservedWait = 0;

    for (let month = 1; month <= 360; month += 1) {
      const priorSequence = state.eventSequence;
      state = m1View(advance(state, `m1-starvation-${month}`, 1));
      allEvents.push(...state.events.filter((event) => event.sequence > priorSequence));
      for (const character of state.characters) {
        const selectedGoal = state.goals.find(
          (goal) => goal.goalId === character.lastDecision?.selectedGoalId,
        );
        if (selectedGoal?.kind === 'improve_skill' && selectedGoal.status === 'open' && selectedGoal.cycleIndex > 0) {
          const skillXp = character.skills[selectedGoal.targetId!]?.xp;
          expect(skillXp).toBeGreaterThan(selectedGoal.targetXP!);
          expect(character.lastDecision?.actionCandidates.length).toBeGreaterThan(0);
          for (const action of character.lastDecision?.actionCandidates ?? []) {
            expect(action.remainingGoal).toBe(selectedGoal.targetXP! - selectedGoal.progress);
          }
          laterCycleActionScoreSeen = true;
        }
        for (const goalId of character.goalIds) {
          const goal = state.goals.find((item) => item.goalId === goalId);
          expect(goal).toBeDefined();
          if (!goal) continue;
          if (goal.kind === 'reach_location') {
            expect(goal.targetId).not.toBe(character.locationId);
          }
          expect(goal.waitMonths, `${character.characterId}/${goalId}`).toBeLessThanOrEqual(229);
          const previousProgressMonth = progressMonths.get(goalId);
          if (previousProgressMonth !== undefined && goal.progress === 0) {
            expect(state.clock.monthIndex - previousProgressMonth).toBeLessThanOrEqual(229);
          }
          if (goal.progress > 0 || goal.status === 'completed') {
            progressMonths.set(goalId, state.clock.monthIndex);
          }
          if (goal.waitMonths >= 120 && character.activeActivityId) {
            const previous = observed.get(goalId);
            if (!previous) {
              observed.set(goalId, {
                actorId: character.characterId,
                goalId,
                activityId: character.activeActivityId,
              });
            }
          }
          maxObservedWait = Math.max(maxObservedWait, goal.waitMonths);
        }
      }
    }

    const matchedOverride = [...observed.values()].some(({ actorId, goalId, activityId }) => {
      const previousActivityCompletion = allEvents.find((event) =>
        event.type === 'activity_completed' &&
        event.payload.characterId === actorId &&
        event.payload.activityId === activityId,
      );
      const selection = allEvents.find((event) =>
        event.type === 'goal_selected' &&
        event.payload.characterId === actorId &&
        event.payload.goalId === goalId &&
        Array.isArray(event.payload.reasonCodes) &&
        event.payload.reasonCodes.includes('GOAL_STARVATION_OVERRIDE'),
      );
      if (!selection || !previousActivityCompletion || selection.sequence <= previousActivityCompletion.sequence) return false;
      const start = allEvents.find((event) =>
        event.type === 'activity_started' &&
        event.payload.characterId === actorId &&
        event.payload.goalId === goalId &&
        event.sequence > selection.sequence,
      );
      if (!start) return false;
      return allEvents.some((event) =>
        ((event.type === 'skill_progressed' || event.type === 'travel_edge_arrived') &&
          event.payload.characterId === actorId &&
          event.payload.activityId === start.payload.activityId &&
          event.sequence > start.sequence),
      );
    });
    expect(observed.has(observedGoalId), `maximum observed goal wait was ${maxObservedWait}`).toBe(true);
    expect(matchedOverride).toBe(true);
    expect(laterCycleActionScoreSeen).toBe(true);
  }, 120_000);

  it('[M1-PROP-02] resets wait time for every generated infeasible-at-target goal', () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: 1_000_000 }),
      fc.integer({ min: 1, max: 0xffff }),
      (waitMonths, run) => {
        const state = m1View(createM1TestWorld(`m1-infeasible-wait-${run}`));
        const character = state.characters[0];
        expect(character).toBeDefined();
        if (!character) return;
        const goal = state.goals.find((item) => item.actorId === character.characterId && item.kind === 'reach_location');
        expect(goal).toBeDefined();
        if (!goal) return;

        character.locationId = goal.targetId!;
        goal.waitMonths = waitMonths;
        expect(() => assertWorldInvariants(state as unknown as WorldState)).not.toThrow();

        const next = m1View(advance(state, `m1-infeasible-wait-month-${run}`, 1));
        expect(next.goals.find((item) => item.goalId === goal.goalId)).toMatchObject({
          status: 'open',
          waitMonths: 0,
        });
      },
    ), { seed: 20261115, numRuns: 20 });
  });

  it('[M1-PROP-03] resets wait time whenever an active training goal makes progress', () => {
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 1_000_000 }),
      fc.integer({ min: 1, max: 20 }),
      (waitMonths, run) => {
        let started: M1WorldView | undefined;
        for (let seedIndex = 0; seedIndex < 40 && !started; seedIndex += 1) {
          const seed = `m1-progress-wait-${run}-${seedIndex}`;
          const candidate = m1View(advance(
            createM1TestWorldWithTrainingTarget(seed, 10_000),
            `${seed}-start`,
            1,
          ));
          if (candidate.activities.some((activity) => activity.kind === 'train')) started = candidate;
        }
        expect(started, 'fixture seed search must start a training activity').toBeDefined();
        if (!started) return;
        const activity = started.activities.find((item) => item.kind === 'train');
        expect(activity).toBeDefined();
        if (!activity) return;
        const goal = started.goals.find((item) => item.goalId === activity.goalId);
        expect(goal?.kind).toBe('improve_skill');
        if (!goal || goal.kind !== 'improve_skill') return;
        goal.waitMonths = waitMonths;
        const priorProgress = goal.progress;

        const next = m1View(advance(started, `m1-progress-wait-next-${run}`, 1));
        const advancedGoal = next.goals.find((item) => item.goalId === goal.goalId);
        expect(advancedGoal?.progress).toBeGreaterThan(priorProgress);
        expect(advancedGoal?.waitMonths).toBe(0);
      },
    ), { seed: 20261116, numRuns: 5 });
  });

  it('[M1-CORE-06] returns an immutable inspector projection without changing simulation state', () => {
    const state = createM1TestWorld('m1-inspector');
    const characterId = m1View(state).characters?.[0]?.characterId;
    expect(characterId).toBeTruthy();
    if (!characterId) return;
    const before = hashWorldState(state);
    const query = { kind: 'character_inspector', payload: { characterId } } as never;

    const result = runQuery(state, query) as unknown as {
      kind: string;
      value: { character: CharacterView; lastDecision: Decision | null };
    } | undefined;

    expect(result?.kind).toBe('character_inspector');
    if (!result || result.kind !== 'character_inspector') return;
    expect(result.value.character.characterId).toBe(characterId);
    expect(Object.isFrozen(result.value)).toBe(true);
    expect(hashWorldState(state)).toBe(before);
  });

  it('[M1-TRAIN-02] produces identical training evidence across save and resume', () => {
    const uninterrupted = advance(
      advance(createM1TestWorld('m1-training-resume'), 'm1-training-first', 18),
      'm1-training-second',
      18,
    );
    const partial = advance(createM1TestWorld('m1-training-resume'), 'm1-training-first', 18);
    const resumed = advance(
      parseArchive(serializeArchive(createArchive(partial, 2000))),
      'm1-training-second',
      18,
    );

    expect(hashWorldState(resumed)).toBe(hashWorldState(uninterrupted));
    expect(m1View(resumed).events).toEqual(m1View(uninterrupted).events);
  });

  it('[M1-ENG-08] cycles goals over thirty years and keeps actors active at year ten', () => {
    const start = m1View(createM1TestWorld('m1-long-run'));
    let state = start;
    let tenYearState: M1WorldView | null = null;
    const runEvents: EventView[] = [];
    const trainingCycles = new Map<string, number>();
    let travelCycles = 0;

    for (let month = 1; month <= 360; month += 1) {
      const priorSequence = state.eventSequence;
      state = m1View(advance(state, `m1-long-run-${month}`, 1));
      const emitted = state.events.filter((event) => event.sequence > priorSequence);
      expect(emitted.length, `month ${month} emitted event count`).toBeLessThanOrEqual(97);
      runEvents.push(...emitted);
      for (const cycleEvent of emitted.filter((event) => event.type === 'goal_cycle_completed')) {
        const completed = state.goals.find(
          (goal) => goal.goalId === cycleEvent.payload.completedGoalId,
        );
        expect(completed).toBeDefined();
        if (!completed) continue;
        const next = state.goals.find(
          (goal) => goal.actorId === completed.actorId && goal.templateGoalId === completed.templateGoalId &&
            goal.cycleIndex === completed.cycleIndex + 1 && goal.status === 'open',
        );
        expect(next).toBeDefined();
        if (!next) continue;

        if (completed.kind === 'improve_skill') {
          const progress = emitted.filter((event) =>
            event.type === 'skill_progressed' &&
            event.payload.characterId === completed.actorId &&
            event.payload.skillId === completed.targetId,
          ).at(-1);
          expect(progress).toBeDefined();
          expect(next.kind).toBe('improve_skill');
          if (next.kind !== 'improve_skill') continue;
          expect(next.cycleStartXp).toBe(progress?.payload.xpTotal);
          expect(next.progress).toBe(0);
          expect(next.targetXP).toBe(completed.targetXP);
          trainingCycles.set(
            completed.actorId,
            (trainingCycles.get(completed.actorId) ?? 0) + 1,
          );
        } else {
          const arrival = emitted.filter((event) =>
            event.type === 'travel_edge_arrived' &&
            event.payload.characterId === completed.actorId,
          ).at(-1);
          expect(arrival).toBeDefined();
          expect(next.targetId, JSON.stringify({ completed: completed.targetId, cycle: completed.cycleIndex, offset: completed.cycleOffset, arrival: arrival?.payload.toLocationId, next: next.targetId })).not.toBe(arrival?.payload.toLocationId);
          travelCycles += 1;
        }
      }
      if (month === 120) tenYearState = state;
    }

    expect(tenYearState).not.toBeNull();
    if (tenYearState) {
      for (const character of tenYearState.characters) {
        const openGoals = tenYearState.goals.filter(
          (goal) => character.goalIds.includes(goal.goalId) && goal.status === 'open',
        );
        expect(openGoals.length).toBeGreaterThanOrEqual(2);
        expect(openGoals.length).toBeLessThanOrEqual(8);
        expect(openGoals.some((goal) => goal.kind === 'improve_skill')).toBe(true);
        expect(runEvents.some((event) =>
          event.type === 'activity_started' &&
          event.payload.characterId === character.characterId &&
          event.monthIndex <= 120,
        )).toBe(true);
        expect(character.lastDecision?.selectedGoalId).toBeTruthy();
      }
    }
    for (const character of state.characters) {
      expect(trainingCycles.get(character.characterId) ?? 0).toBeGreaterThanOrEqual(2);
      const retainedCompleted = state.goals.filter(
        (goal) => goal.actorId === character.characterId && goal.status === 'completed',
      );
      expect(retainedCompleted.length).toBeLessThanOrEqual(32);
    }
    expect(travelCycles).toBeGreaterThan(0);
  }, 60_000);

  it('[M1-PER-07] saves midway through autonomous activity and replays like an uninterrupted run', () => {
    const uninterrupted = advance(
      advance(createM1TestWorld('m1-save-resume'), 'm1-save-first', 30),
      'm1-save-second',
      30,
    );
    const firstHalf = advance(createM1TestWorld('m1-save-resume'), 'm1-save-first', 30);
    const resumed = advance(parseArchive(serializeArchive(createArchive(firstHalf, 1000))), 'm1-save-second', 30);

    expect(hashWorldState(resumed)).toBe(hashWorldState(uninterrupted));
    expect(m1View(resumed).events).toEqual(m1View(uninterrupted).events);
  });

  it('[M1-NPC-01] retains last-decision evidence after the bounded event queue evicts older events', () => {
    const state = m1View(advance(createM1TestWorld('m1-decision-retention'), 'm1-decision-retention-run', 400));
    expect(state.diagnostics.eventsDropped).toBeGreaterThan(0);
    expect(state.characters.length).toBeGreaterThanOrEqual(3);
    for (const character of state.characters) {
      const result = runQuery(state as unknown as WorldState, {
        kind: 'character_inspector',
        payload: { characterId: character.characterId },
      } as never) as unknown as {
        kind: string;
        value: { lastDecision: Decision | null };
      };
      expect(result.kind).toBe('character_inspector');
      expect(result.value.lastDecision).toEqual(character.lastDecision);
    }
  });

  it('[M1-NPC-02] reports deterministic goal and action frequencies over a fixed seed set', () => {
    const frequencies = new Map<string, number>();
    for (let index = 0; index < 12; index += 1) {
      const state = m1View(
        advance(createM1TestWorld(`m1-distribution-${index}`), `m1-distribution-run-${index}`, 36),
      );
      for (const event of state.events) {
        if (event.type !== 'activity_started') continue;
        const kind = String(event.payload.kind);
        frequencies.set(kind, (frequencies.get(kind) ?? 0) + 1);
      }
    }
    const report = Object.fromEntries([...frequencies.entries()].sort(([a], [b]) => (a < b ? -1 : 1)));
    expect(frequencies.get('train') ?? 0, JSON.stringify(report)).toBeGreaterThan(0);
    expect(frequencies.get('travel') ?? 0, JSON.stringify(report)).toBeGreaterThan(0);
  });
});
