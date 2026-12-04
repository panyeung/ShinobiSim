import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  progressM1Activities,
  progressM1Month,
  resolveM1Mortality,
  runM1IdleDecisions,
} from '../../src/simulation/characters/monthly';
import { executeCommand } from '../../src/simulation/core/engine';
import { createM1Registry } from '../../src/simulation/core/registry';
import { createM3MapRegistry } from '../../src/simulation/core/registry';
import { createM3World, createWorld } from '../../src/simulation/core/state';
import { RngStreams } from '../../src/simulation/core/rng';
import { compareStableIds, formatSequenceId } from '../../src/simulation/core/ids';
import type { M3WorldState, WorldEvent, WorldState } from '../../src/simulation/core/types';

type EventInput = Parameters<typeof progressM1Month>[4] extends (event: infer Event) => unknown ? Event : never;

function emitFor(state: WorldState): (event: EventInput) => WorldEvent {
  return (input) => {
    state.eventSequence += 1;
    const event = {
      ...input,
      id: formatSequenceId('evt', state.eventSequence),
      sequence: state.eventSequence,
    } as WorldEvent;
    state.events.push(event);
    return event;
  };
}

function runWorld(seed: string, phased: boolean) {
  const registry = createM1Registry();
  const content = registry.m1Content();
  if (!content) throw new Error('M1 fixture content is unavailable');
  const state = structuredClone(createWorld({ seed, registry }));
  state.clock.monthIndex = 1;
  state.tickCount = 1;
  for (const character of state.characters) character.ageMonths = 1 - character.birthMonthIndex;
  const idleAtStart = new Set(state.characters.filter((character) => character.activeActivityId === null)
    .map((character) => character.characterId));
  const streams = RngStreams.fromSnapshot(state.rng);
  const emit = emitFor(state);

  if (phased) {
    progressM1Activities(state, content, emit);
    resolveM1Mortality(state, streams, content.m2Rules, emit);
    runM1IdleDecisions(state, content, streams, idleAtStart, emit);
  } else {
    progressM1Month(state, content, streams, idleAtStart, emit);
  }
  return { state, streams: streams.snapshot() };
}

describe('M3 monthly phase seam', () => {
  it('keeps the inherited M2 monthly transaction identical when run as explicit phases', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 1_000_000 }), (seed) => {
      expect(runWorld(`monthly-phases-${seed}`, true)).toEqual(runWorld(`monthly-phases-${seed}`, false));
    }), { seed: 20261203, numRuns: 30 });
  });

  it('progresses and completes a bound M3 route without creating an unbound travel cycle', () => {
    const registry = createM3MapRegistry();
    const content = registry.m1Content()!;
    const edges = content.routeEdges;
    fc.assert(fc.property(fc.constantFrom(...edges), (edge) => {
      const state = structuredClone(createM3World({ seed: `bound-route-${edge.edgeId}`, registry }));
      const character = state.characters.filter((candidate) => candidate.status === 'living')
        .sort((left, right) => compareStableIds(left.characterId, right.characterId))[0]!;
      const templateGoalId = content.goalTemplates.find((goal) => goal.kind === 'reach_location')?.templateGoalId ?? 'core:contract-travel';
      const goalId = `goal_${edge.edgeId.replace(/[^a-z0-9]/gi, '_')}`;
      const activityId = `activity_${edge.edgeId.replace(/[^a-z0-9]/gi, '_')}`;
      character.locationId = edge.fromLocationId;
      character.activeActivityId = activityId;
      character.goalIds.push(goalId);
      state.goals.push({
        goalId, templateGoalId, actorId: character.characterId, kind: 'reach_province',
        targetProvinceId: edge.toLocationId, contractId: `contract_${edge.edgeId.replace(/[^a-z0-9]/gi, '_')}`,
        status: 'open', cycleIndex: 0, progress: 0, createdMonthIndex: 0, waitMonths: 0,
      } as M3WorldState['goals'][number]);
      state.activities.push({
        activityId, actorId: character.characterId, goalId, targetId: edge.toLocationId,
        startMonthIndex: 0, durationMonths: edge.durationMonths, remainingMonths: edge.durationMonths, progress: 0,
        status: 'active', outcome: null, interruptionPolicy: 'contract_terminal', resourceReservations: [],
        kind: 'travel', edgeIds: [edge.edgeId], currentLegIndex: 0, currentLegRemaining: edge.durationMonths,
        contractId: `contract_${edge.edgeId.replace(/[^a-z0-9]/gi, '_')}`,
      } as M3WorldState['activities'][number]);
      const goalCount = state.goals.length;
      const mutable = state as unknown as WorldState;
      progressM1Activities(mutable, content, emitFor(mutable));

      if (edge.durationMonths === 1) {
        expect(character.locationId).toBe(edge.toLocationId);
        expect(character.activeActivityId).toBeNull();
        expect(state.activities.some((activity) => activity.activityId === activityId)).toBe(false);
        expect(state.goals.find((goal) => goal.goalId === goalId)?.status).toBe('completed');
        expect(state.goals).toHaveLength(goalCount);
        expect(character.goalIds).not.toContain(goalId);
        expect(state.events.some((event) => event.type === 'goal_cycle_completed'
          && event.payload.completedGoalId === goalId)).toBe(false);
      } else {
        expect(character.locationId).toBe(edge.fromLocationId);
        expect(character.activeActivityId).toBe(activityId);
        expect(state.activities.find((activity) => activity.activityId === activityId)).toMatchObject({
          progress: 1,
          remainingMonths: edge.durationMonths - 1,
          currentLegRemaining: edge.durationMonths - 1,
        });
        expect(state.goals.find((goal) => goal.goalId === goalId)).toMatchObject({ status: 'open', waitMonths: 0 });
      }
      expect(state.goals.some((goal) => goal.actorId === character.characterId
        && goal.status === 'open' && goal.kind === 'reach_location')).toBe(false);
    }), { seed: 20261204, numRuns: Math.min(25, edges.length) });
  });

  it('orders bound-contract death settlement before death and controlled succession before focus succession', () => {
    fc.assert(fc.property(fc.boolean(), fc.boolean(), (isControlled, isFocused) => {
      const registry = createM3MapRegistry();
      const content = registry.m1Content()!;
      const state = structuredClone(createM3World({ seed: `death-order-${isControlled}-${isFocused}`, registry }));
      const character = state.characters.filter((candidate) => candidate.status === 'living')
        .sort((left, right) => compareStableIds(left.characterId, right.characterId))[0]!;
      state.clock.monthIndex = 1;
      state.tickCount = 1;
      character.ageMonths = 1 - character.birthMonthIndex;
      state.focusCharacterId = isFocused ? character.characterId : null;
      const edge = content.routeEdges.find((candidate) => candidate.fromLocationId === character.locationId)!;
      const activityId = 'activity_death_bound';
      const goalId = 'goal_death_bound';
      const contractId = 'contract_death_bound';
      character.activeActivityId = activityId;
      character.goalIds.push(goalId);
      state.goals.push({
        goalId, templateGoalId: content.goalTemplates.find((goal) => goal.kind === 'reach_location')!.templateGoalId,
        actorId: character.characterId, kind: 'reach_province', targetProvinceId: edge.toLocationId,
        contractId, status: 'open', cycleIndex: 0, progress: 0, createdMonthIndex: 0, waitMonths: 0,
      } as M3WorldState['goals'][number]);
      state.activities.push({
        activityId, actorId: character.characterId, goalId, targetId: edge.toLocationId,
        startMonthIndex: 0, durationMonths: edge.durationMonths, remainingMonths: edge.durationMonths,
        progress: 0, status: 'active', outcome: null, interruptionPolicy: 'contract_terminal',
        resourceReservations: [], kind: 'travel', edgeIds: [edge.edgeId], currentLegIndex: 0,
        currentLegRemaining: edge.durationMonths, contractId,
      } as M3WorldState['activities'][number]);
      expect(state.activities.filter((activity) => activity.actorId === character.characterId
        && 'contractId' in activity)).toHaveLength(1);
      const streams = RngStreams.fromSnapshot(state.rng);
      const rules = { ...content.m2Rules, mortalityBands: [{ maxAgeMonthsExclusive: null, hazardBP: 10_000 }] };
      const trace: string[] = [];
      const mutable = state as unknown as WorldState;
      const emit = (input: EventInput): WorldEvent => {
        const event = emitFor(mutable)(input);
        trace.push(`${event.type}:${event.id}`);
        return event;
      };

      resolveM1Mortality(mutable, streams, rules, emit, {
        beforeCharacterDied: ({ characterId: deceasedId, boundActivityIds, boundGoalIds }) => {
          if (deceasedId !== character.characterId) return;
          expect(boundActivityIds).toEqual([activityId]);
          expect(boundGoalIds).toEqual([goalId]);
          trace.push('activity_interrupted', 'contract_failed', 'contract_settled');
          return { endedActivityIds: boundActivityIds, cancelledGoalIds: boundGoalIds, causalRefs: ['evt_contract'] };
        },
        afterCharacterDied: ({ characterId: deceasedId, deathEventId }) => {
          if (isControlled && deceasedId === character.characterId) trace.push(`controlled_character_changed:${deathEventId}`);
        },
      });

      const death = state.events.find((event) => event.type === 'character_died'
        && event.payload.characterId === character.characterId);
      const deathIndex = trace.indexOf(`character_died:${death?.id}`);
      expect(deathIndex).toBeGreaterThanOrEqual(3);
      expect(trace.slice(0, 3)).toEqual(['activity_interrupted', 'contract_failed', 'contract_settled']);
      if (isControlled) expect(trace[deathIndex + 1]).toMatch(/^controlled_character_changed:evt_/);
      else expect(trace[deathIndex + 1]).not.toMatch(/^controlled_character_changed:/);
      if (isFocused) {
        const controlIndex = trace.findIndex((entry) => entry.startsWith('controlled_character_changed:'));
        const focusIndex = trace.findIndex((entry) => entry.startsWith('legacy_focus_changed:'));
        if (isControlled) expect(controlIndex).toBeLessThan(focusIndex);
        else expect(focusIndex).toBeGreaterThan(deathIndex);
      }
      const deathEvidence = death as unknown as {
        payload: { endedActivityIds: string[]; cancelledGoalIds: string[] };
        causalRefs: string[];
      };
      expect(deathEvidence.payload.endedActivityIds).toContain(activityId);
      expect(deathEvidence.payload.cancelledGoalIds).toContain(goalId);
      expect(deathEvidence.causalRefs).toContain('evt_contract');
      expect(state.activities.some((activity) => activity.activityId === activityId)).toBe(false);
      expect(state.goals.find((goal) => goal.goalId === goalId)?.status).toBe('cancelled');
    }), { seed: 20261205, numRuns: 30 });
  });

  it('keeps the inherited M2 advance command transaction unchanged', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 5_000 }), (seed) => {
      const registry = createM1Registry();
      const state = createWorld({ seed: `m2-compat-${seed}`, registry });
      const outcome = executeCommand(state, {
        commandId: `m2-compat-advance-${seed}`,
        actorId: state.controllerId,
        expectedRevision: state.revision,
        kind: 'advance',
        payload: { months: 1, interruptionPolicy: 'none' },
      });
      expect(outcome.state).not.toBe(state);
      expect(outcome.result).toMatchObject({ status: 'applied', monthsAdvanced: 1, monthsCompleted: 1 });
      expect(outcome.state.revision).toBe(state.revision + 1);
      if (outcome.result.status === 'applied') {
        expect(outcome.result.events.every((event) =>
          !('eventFormatVersion' in event) || Number(event.eventFormatVersion) !== 3)).toBe(true);
      }
    }), { seed: 20261221, numRuns: 10 });
  });
});
