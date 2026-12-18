import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { advanceM6Month } from '../../src/simulation/core/m6Engine';
import { hashM6WorldState } from '../../src/simulation/core/m6State';
import type { M6WorldState } from '../../src/simulation/core/m6Types';
import { createM6World } from '../../src/simulation/core/m6WorldCreation';
import { createScenarioRegistry, m6NextArchive } from '../../tools/m6-harness';

interface AdvanceSummary {
  readonly status: 'applied' | 'rejected' | 'interrupted';
  readonly code: string | null;
  readonly state: M6WorldState;
}

function advanceOnce(state: M6WorldState): AdvanceSummary {
  const outcome = advanceM6Month({ state, archive: m6NextArchive(state), interruptionPolicy: 'none' });
  if (outcome.result.status === 'applied') return { status: 'applied', code: null, state: outcome.state };
  if (outcome.result.status === 'rejected') return { status: 'rejected', code: outcome.result.code, state: outcome.state };
  return { status: 'interrupted', code: outcome.result.pauseReason, state: outcome.state };
}

interface TamperOp {
  readonly name: string;
  readonly apply: (state: M6WorldState) => void;
}

const TAMPER_OPS: readonly TamperOp[] = [
  {
    name: 'currency account balance +1',
    apply: (state) => {
      const account = state.economy.accounts.find((candidate) => candidate.resourceId === 'shinobi-m3:resource-currency');
      if (account === undefined) throw new Error('fixture has no currency account');
      (account as { balance: number }).balance += 1;
    },
  },
  {
    name: 'casualtiesTotal +1',
    apply: (state) => {
      (state.civics as { casualtiesTotal: number }).casualtiesTotal += 1;
    },
  },
  {
    name: 'drop last retained event',
    apply: (state) => {
      (state.events as unknown as unknown[]).pop();
    },
  },
  {
    name: 'unknown clan leader reference',
    apply: (state) => {
      const clan = state.politics.clans[0];
      if (clan === undefined) throw new Error('fixture has no clan');
      (clan as { leaderCharacterId: string }).leaderCharacterId = 'character-does-not-exist';
    },
  },
  {
    name: 'drop last character record',
    apply: (state) => {
      (state.characters as unknown as unknown[]).pop();
    },
  },
];

describe('M6 advance reuses the strict validation of engine-produced states (M6-C15)', () => {
  it('property: a cached engine-validated state advances identically to a freshly validated clone', () => {
    const registry = createScenarioRegistry();
    fc.assert(
      fc.property(fc.stringMatching(/^[a-z0-9-]{1,16}$/), (suffix) => {
        const seed = `c15-equiv-${suffix}`;
        const fresh = createM6World({ seed, registry });
        const first = advanceOnce(fresh);
        expect(first.status).toBe('applied');
        // Same content, exact object from the previous advance (month-start strict parse may be skipped).
        const cached = advanceOnce(first.state);
        // Same content, new identity (month-start strict parse definitely runs).
        const uncached = advanceOnce(structuredClone(first.state));
        expect(cached.status).toBe('applied');
        expect(uncached.status).toBe('applied');
        expect(cached.state.clock.monthIndex).toBe(uncached.state.clock.monthIndex);
        expect(hashM6WorldState(cached.state)).toBe(hashM6WorldState(uncached.state));
      }),
      { numRuns: 3 },
    );
  }, 180_000);

  for (const tamper of TAMPER_OPS) {
    it(`rejects an engine-validated state tampered in place (${tamper.name}) without committing`, () => {
      const registry = createScenarioRegistry();
      const fresh = createM6World({ seed: `c15-tamper-${tamper.name.replace(/\s+/g, '-')}`, registry });
      const first = advanceOnce(fresh);
      expect(first.status).toBe('applied');
      // `validated` is the exact object the engine produced and validated at the end of the first month.
      const validated = first.state;
      const baselineHash = hashM6WorldState(validated);
      tamper.apply(validated);
      const tamperedHash = hashM6WorldState(validated);
      expect(tamperedHash).not.toBe(baselineHash);

      const outcome = advanceM6Month({ state: validated, archive: m6NextArchive(validated), interruptionPolicy: 'none' });
      expect(outcome.result.status).toBe('rejected');
      if (outcome.result.status === 'rejected') expect(outcome.result.code).toBe('INVARIANT_VIOLATION');
      expect(outcome.state).toBe(validated);
      expect(hashM6WorldState(outcome.state)).toBe(tamperedHash);
    });
  }
});
