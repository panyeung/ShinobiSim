import { describe, expect, it } from 'vitest';

import { executeCommand } from '../../src/simulation/core/engine';
import { createWorld, hashWorldState } from '../../src/simulation/core/state';
import type { WorldState } from '../../src/simulation/core/types';

function advance(state: WorldState, commandId: string, months: number): WorldState {
  const outcome = executeCommand(state, {
    commandId,
    actorId: state.controllerId,
    expectedRevision: state.revision,
    kind: 'advance',
    payload: { months, interruptionPolicy: 'none' },
  });
  if (outcome.result.status === 'rejected') {
    throw new Error(`unexpected rejection: ${outcome.result.code}`);
  }
  return outcome.state;
}

describe('deterministic replay', () => {
  it('produces the same canonical hash for the same seed and commands', () => {
    const first = createWorld({ seed: 'replay-seed' });
    const second = createWorld({ seed: 'replay-seed' });

    const left = advance(advance(first, 'a', 1), 'b', 12);
    const right = advance(advance(second, 'a', 1), 'b', 12);

    expect(hashWorldState(left)).toBe(hashWorldState(right));
    expect(left.rng).toEqual(right.rng);
    expect(left.events).toEqual(right.events);
    expect(left.diagnostics.lastPulse).toBe(right.diagnostics.lastPulse);
  });

  it('produces different state for different seeds', () => {
    const left = advance(createWorld({ seed: 'seed-a' }), 'cmd', 6);
    const right = advance(createWorld({ seed: 'seed-b' }), 'cmd', 6);
    expect(hashWorldState(left)).not.toBe(hashWorldState(right));
  });

  it('[CORE-03] different seeds change the generated world identity', () => {
    const left = createWorld({ seed: 'identity-seed-a' });
    const right = createWorld({ seed: 'identity-seed-b' });

    expect(left.engineVersion).toBe(right.engineVersion);
    expect(left.content.hash).toBe(right.content.hash);
    expect(left.worldId).not.toBe(right.worldId);
    expect(left.controllerId).not.toBe(right.controllerId);
  });

  it('does not consume wall-clock or global randomness while executing', () => {
    const originalRandom = Math.random;
    const originalNow = Date.now;
    Math.random = () => {
      throw new Error('engine used Math.random');
    };
    Date.now = () => {
      throw new Error('engine used Date.now');
    };
    try {
      const world = advance(createWorld({ seed: 'no-globals' }), 'cmd', 3);
      expect(world.tickCount).toBe(3);
    } finally {
      Math.random = originalRandom;
      Date.now = originalNow;
    }
  });
});
