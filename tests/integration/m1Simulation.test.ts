import { describe, expect, it } from 'vitest';

import { executeCommand, runQuery } from '../../src/simulation/core/engine';
import { deriveStableId } from '../../src/simulation/core/ids';
import { assertWorldInvariants } from '../../src/simulation/core/invariants';
import { hashWorldState } from '../../src/simulation/core/state';
import { createArchive, parseArchive, serializeArchive } from '../../src/persistence/archive';
import { ContentRegistry } from '../../src/simulation/core/registry';
import { createWorld } from '../../src/simulation/core/state';
import { createM1TestWorld, M1_TEST_PACK, M1_TEST_ROUTE_EDGES } from '../fixtures/m1Content';
import {
  ENGINE_VERSION,
  SCHEMA_VERSION,
  type WorldState,
} from '../../src/simulation/core/types';

type Decision = {
  selectedGoalId: string;
  selectedActionId: string | null;
  goalCandidates: Array<{ goalId: string; score: number; factors: Record<string, number> }>;
  actionCandidates: Array<{ actionId: string; score: number; factors: Record<string, number> }>;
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
  status: 'open' | 'completed';
  cycleIndex: number;
  progress: number;
  target: number;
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
};

type ActivityView = {
  activityId: string;
  actorId: string;
  kind: 'train' | 'travel';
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
    throw new Error(`unexpected advance rejection: ${result.result.code}`);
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

    expect(ENGINE_VERSION).toBe('0.2.0');
    expect(SCHEMA_VERSION).toBe(2);
    expect(left.engineVersion).toBe('0.2.0');
    expect(left.schemaVersion).toBe(2);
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

  it('[M1-CORE-03] rejects broken character ownership and age invariants', () => {
    const state = m1View(createM1TestWorld('m1-invariants'));
    expect(state.characters).toBeDefined();
    expect(state.characters?.length ?? 0).toBeGreaterThanOrEqual(3);
    expect(state.goals).toBeDefined();
    if (!state.characters?.[0] || state.characters.length < 2 || !state.goals?.[0]) return;

    const cases: Array<{ mutate: (broken: M1WorldView) => void }> = [
      { mutate: (broken) => { broken.characters[0]!.ageMonths = -1; } },
      { mutate: (broken) => { broken.characters[1]!.characterId = broken.characters[0]!.characterId; } },
      {
        mutate: (broken) => {
          (broken.characters[0] as unknown as { controller: string }).controller = 'player';
        },
      },
      { mutate: (broken) => { broken.characters[0]!.locationId = 'm1test:location-missing'; } },
      { mutate: (broken) => { broken.goals[0]!.actorId = 'character_missing'; } },
    ];
    for (const item of cases) {
      const broken = structuredClone(state);
      item.mutate(broken);
      expect(() => assertWorldInvariants(broken as unknown as WorldState)).toThrow();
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

  it('[M1-CORE-05] persists integer factor evidence and scores candidates in the specified order', () => {
    const state = m1View(advance(createM1TestWorld('m1-fixed-point'), 'm1-fixed-point-run', 1));
    expect(state.characters?.length ?? 0).toBeGreaterThan(0);
    const decision = state.characters?.[0]?.lastDecision;
    expect(decision).toBeDefined();
    if (!decision) return;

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

    for (const candidate of decision.goalCandidates) {
      expect(candidate.score).toBe(score(candidate.factors, goalFactorOrder, goalWeights));
    }
    for (const candidate of decision.actionCandidates) {
      expect(candidate.score).toBe(score(candidate.factors, actionFactorOrder, actionWeights));
    }
    expect(decision.goalCandidates.map((candidate) => candidate.goalId)).toEqual(
      [...decision.goalCandidates.map((candidate) => candidate.goalId)].sort(),
    );
    expect(decision.actionCandidates.map((candidate) => candidate.actionId)).toEqual(
      [...decision.actionCandidates.map((candidate) => candidate.actionId)].sort(),
    );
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
  });

  it('[M1-ENG-02] selects both training and travel and makes declared goal progress', () => {
    const selectedKinds = new Set<string>();
    const eventTypes = new Set<string>();
    for (const seed of ['m1-choice-a', 'm1-choice-b', 'm1-choice-c']) {
      const result = m1View(advance(createM1TestWorld(seed), `m1-choice-${seed}`, 60));
      for (const event of result.events) {
        eventTypes.add(event.type);
        if (String(event.type) === 'activity_started') {
          selectedKinds.add(String(event.payload.kind));
        }
      }
    }

    expect(selectedKinds).toEqual(new Set(['train', 'travel']));
    expect(eventTypes.has('skill_progressed')).toBe(true);
    expect(eventTypes.has('travel_edge_arrived')).toBe(true);
  });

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
    const start = m1View(createM1TestWorld('m1-month-order'));
    const monthOne = m1View(advance(start, 'm1-month-order-1', 1));
    const monthTwo = m1View(advance(monthOne, 'm1-month-order-2', 1));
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
    if (!activity?.edgeIds) return;
    activity.edgeIds[0] = 'm1test:route-unknown';
    expect(() => assertWorldInvariants(broken as unknown as WorldState)).toThrow();
    expect(() => createArchive(broken as unknown as WorldState, 0)).toThrow();
  });

  it('[M1-ENG-05] applies the starvation override within the bounded wait horizon', () => {
    const start = m1View(createM1TestWorld('m1-starvation'));
    expect((start.characters ?? []).every((character) => character.goalIds.length === 8)).toBe(true);
    const end = m1View(advance(start, 'm1-starvation-run', 145));
    const decisions = (end.characters ?? [])
      .map((character) => character.lastDecision)
      .filter(Boolean);

    expect(
      (end.goals ?? [])
        .filter((goal) => goal.status === 'open')
        .every((goal) => goal.waitMonths <= 145),
    ).toBe(true);
    expect(
      decisions.some((decision) => decision?.reasonCodes.includes('GOAL_STARVATION_OVERRIDE')) ||
        end.events.some(
          (event) =>
            event.monthIndex >= 120 &&
            Array.isArray(event.payload.reasonCodes) &&
            event.payload.reasonCodes.includes('GOAL_STARVATION_OVERRIDE'),
        ),
    ).toBe(true);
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

  it('[M1-ENG-08] cycles completed goals and keeps actors active over ten years', () => {
    const start = m1View(createM1TestWorld('m1-long-run'));
    const initialGoalIds = new Set((start.goals ?? []).map((goal) => goal.goalId));
    const end = m1View(advance(start, 'm1-long-run-120', 120));

    expect(end.characters?.length ?? 0).toBeGreaterThanOrEqual(3);
    for (const character of end.characters ?? []) {
      const openGoals = (end.goals ?? []).filter(
        (goal) => character.goalIds.includes(goal.goalId) && goal.status === 'open',
      );
      expect(openGoals.length).toBeGreaterThanOrEqual(2);
      expect(openGoals.length).toBeLessThanOrEqual(8);
      expect(character.activeActivityId).toBeTruthy();
      expect(character.lastDecision?.selectedGoalId).toBeTruthy();
    }
    const completedInitialGoals = (end.goals ?? []).filter(
      (goal) => initialGoalIds.has(goal.goalId) && goal.status === 'completed',
    );
    expect(completedInitialGoals.length).toBeGreaterThan(0);
    expect(
      completedInitialGoals.every((completed) =>
        (end.goals ?? []).some(
          (goal) =>
            goal.templateGoalId === completed.templateGoalId &&
            goal.cycleIndex > completed.cycleIndex,
        ),
      ),
    ).toBe(true);
  });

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
