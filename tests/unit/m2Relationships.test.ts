import { describe, expect, it } from 'vitest';

import { checkWorldInvariants } from '../../src/simulation/core/invariants';
import { worldStateSchema } from '../../src/simulation/core/types';
import { createM1TestWorld } from '../fixtures/m1Content';

function directedState() {
  const state = createM1TestWorld('m2-directed-relationship-schema');
  const [first, second] = state.characters;
  const event = state.events[0];
  if (!first || !second || !event) throw new Error('relationship fixture requires two characters and an event');
  return {
    state,
    first,
    second,
    event,
    edge: {
      fromId: first.characterId,
      toId: second.characterId,
      trust: 250,
      affection: 0,
      fear: 0,
      obligation: 0,
      rivalry: 0,
      updatedMonthIndex: 0,
      lastEventId: event.id,
    },
    memory: {
      ownerId: first.characterId,
      eventId: event.id,
      salience: 10_000,
      confidence: 10_000,
      recordedMonthIndex: 0,
    },
  };
}

describe('M2 relationship and memory state contract', () => {
  it('[M2-REL-01] accepts distinct directed edges without creating reverse state', () => {
    const { state, first, second, edge } = directedState();
    const reverse = {
      ...edge,
      fromId: second.characterId,
      toId: first.characterId,
      trust: -750,
    };
    const parsed = worldStateSchema.safeParse({
      ...state,
      relationships: [edge, reverse],
      memories: [],
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      const data = parsed.data as typeof parsed.data & { relationships: typeof edge[] };
      expect(data.relationships).toHaveLength(2);
      expect(data.relationships[0]?.trust).not.toBe(data.relationships[1]?.trust);
    }
  });

  it.each([
    ['self-edge', (edge: ReturnType<typeof directedState>['edge']) => ({ ...edge, toId: edge.fromId })],
    ['dimension outside the approved bounds', (edge: ReturnType<typeof directedState>['edge']) => ({ ...edge, fear: 10_001 })],
  ])('[M2-REL-01] rejects a %s', (_label, mutate) => {
    const { state, edge } = directedState();
    const parsed = worldStateSchema.safeParse({
      ...state,
      relationships: [mutate(edge)],
      memories: [],
    });

    expect(parsed.success).toBe(false);
  });

  it('[M2-REL-01] rejects duplicate records for the same directed pair', () => {
    const { state, edge } = directedState();
    const parsed = worldStateSchema.parse({
      ...state,
      relationships: [edge, { ...edge, trust: -100 }],
      memories: [],
    });

    expect(checkWorldInvariants(parsed).some((problem) => problem.includes('duplicate relationship'))).toBe(true);
  });

  it('[M2-MEM-01] accepts a bounded memory that references an objective event', () => {
    const { state, memory } = directedState();
    const parsed = worldStateSchema.safeParse({
      ...state,
      relationships: [],
      memories: [memory],
    });

    expect(parsed.success).toBe(true);
  });

  it('[M2-MEM-01] rejects an owner who is not a character', () => {
    const { state, memory } = directedState();
    const parsed = worldStateSchema.safeParse({
      ...state,
      relationships: [],
      memories: [{ ...memory, ownerId: 'character_missing' }],
    });

    expect(parsed.success).toBe(false);
  });
});
