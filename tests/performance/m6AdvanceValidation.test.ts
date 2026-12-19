import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';

import { advanceM6Month, executeM6Command } from '../../src/simulation/core/m6Engine';
import * as m6State from '../../src/simulation/core/m6State';
import type { M6WorldState } from '../../src/simulation/core/m6Types';
import { createM6World } from '../../src/simulation/core/m6WorldCreation';
import { createScenarioRegistry, m6CurrentArchive, m6NextArchive } from '../../tools/m6-harness';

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

function advanceCommandOnce(state: M6WorldState, commandId: string, months = 1): AdvanceSummary {
  const actorId = state.politics.controlledCharacterId;
  if (actorId === null) throw new Error('fixture has no controlled character');
  const outcome = executeM6Command(state, {
    commandId,
    actorId,
    expectedRevision: state.revision,
    kind: 'advance',
    payload: { months, interruptionPolicy: 'none' },
  }, m6CurrentArchive(state));
  if (outcome.result.status === 'applied') return { status: 'applied', code: null, state: outcome.state };
  if (outcome.result.status === 'rejected') return { status: 'rejected', code: outcome.result.code, state: outcome.state };
  return {
    status: 'interrupted',
    code: (outcome.result as { readonly pauseReason?: string }).pauseReason ?? null,
    state: outcome.state,
  };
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

const RECOMPUTED_MONTH_TAMPER_OPS: readonly TamperOp[] = [
  {
    name: 'currentMonthBirthCount = 7',
    apply: (state) => {
      (state as { currentMonthBirthCount: number }).currentMonthBirthCount = 7;
    },
  },
  {
    name: "currentMonthCommandExecutionIds = ['bogus-id']",
    apply: (state) => {
      (state as { currentMonthCommandExecutionIds: string[] }).currentMonthCommandExecutionIds = ['bogus-id'];
    },
  },
  {
    name: 'currentMonthEventCount = 1',
    apply: (state) => {
      (state as { currentMonthEventCount: number }).currentMonthEventCount = 1;
    },
  },
];

describe('M6 advance reuses the strict validation of engine-produced states (M6-C15)', () => {
  it('property: an engine-produced state advances identically to a freshly validated clone', () => {
    const registry = createScenarioRegistry();
    fc.assert(
      fc.property(fc.stringMatching(/^[a-z0-9-]{1,16}$/), (suffix) => {
        const seed = `c15-equiv-${suffix}`;
        const fresh = createM6World({ seed, registry });
        const first = advanceOnce(fresh);
        expect(first.status).toBe('applied');
        // Same content, exact object from the previous advance (top-level calls must fully validate).
        const cached = advanceOnce(first.state);
        // Same content, new identity (also takes the full month-start check).
        const uncached = advanceOnce(structuredClone(first.state));
        expect(cached.status).toBe('applied');
        expect(uncached.status).toBe('applied');
        expect(cached.state.clock.monthIndex).toBe(uncached.state.clock.monthIndex);
        expect(m6State.hashM6WorldState(cached.state)).toBe(m6State.hashM6WorldState(uncached.state));
      }),
      { numRuns: 3 },
    );
  }, 180_000);

  it('property: top-level advanceM6Month rejects recomputed-month-field tampering across generated inputs', () => {
    const registry = createScenarioRegistry();
    const fields = ['currentMonthBirthCount', 'currentMonthCommandExecutionIds', 'currentMonthEventCount'] as const;
    fc.assert(
      fc.property(
        fc.stringMatching(/^[a-z0-9-]{1,10}$/),
        fc.constantFrom(...fields),
        fc.integer({ min: 0, max: 20 }),
        (suffix, field, amount) => {
          const fresh = createM6World({ seed: `c15-prop-tamper-${suffix}`, registry });
          const first = advanceOnce(fresh);
          expect(first.status).toBe('applied');
          const state = first.state;
          const baselineHash = m6State.hashM6WorldState(state);
          if (field === 'currentMonthBirthCount') {
            (state as { currentMonthBirthCount: number }).currentMonthBirthCount = state.currentMonthBirthCount + 1 + amount;
          } else if (field === 'currentMonthCommandExecutionIds') {
            (state as { currentMonthCommandExecutionIds: string[] }).currentMonthCommandExecutionIds = [
              ...state.currentMonthCommandExecutionIds,
              `bogus-${amount}`,
            ];
          } else {
            (state as { currentMonthEventCount: number }).currentMonthEventCount = state.currentMonthEventCount + 1 + amount;
          }
          const tamperedHash = m6State.hashM6WorldState(state);
          expect(tamperedHash).not.toBe(baselineHash);

          const outcome = advanceM6Month({ state, archive: m6NextArchive(state), interruptionPolicy: 'none' });
          expect(outcome.result.status).toBe('rejected');
          if (outcome.result.status === 'rejected') expect(outcome.result.code).toBe('INVARIANT_VIOLATION');
          expect(outcome.state).toBe(state);
          expect(m6State.hashM6WorldState(outcome.state)).toBe(tamperedHash);
        },
      ),
      { numRuns: 4 },
    );
  }, 180_000);

  it('keeps the skip inside one multi-month advance command and matches full top-level month-by-month validation', () => {
    const registry = createScenarioRegistry();
    const world = createM6World({ seed: 'c15-multimonth', registry });
    const actorId = world.politics.controlledCharacterId;
    if (actorId === null) throw new Error('fixture has no controlled character');

    let sequential = world;
    for (let month = 0; month < 3; month += 1) {
      const step = advanceOnce(sequential);
      expect(step.status).toBe('applied');
      sequential = step.state;
    }

    const realCreate = m6State.createM6WorldStateSchema;
    let safeParseCalls = 0;
    let parseCalls = 0;
    const spy = vi.spyOn(m6State, 'createM6WorldStateSchema').mockImplementation((overlay) => {
      const real = realCreate(overlay);
      return new Proxy(real, {
        get(target, property, receiver) {
          if (property === 'safeParse') {
            return (...args: unknown[]) => {
              safeParseCalls += 1;
              return (target.safeParse as (...input: unknown[]) => unknown)(...args);
            };
          }
          if (property === 'parse') {
            return (...args: unknown[]) => {
              parseCalls += 1;
              return (target.parse as (...input: unknown[]) => unknown)(...args);
            };
          }
          return Reflect.get(target, property, receiver);
        },
      }) as typeof real;
    });
    try {
      const outcome = executeM6Command(world, {
        commandId: 'cmd-c15-multimonth',
        actorId,
        expectedRevision: world.revision,
        kind: 'advance',
        payload: { months: 3, interruptionPolicy: 'none' },
      }, m6CurrentArchive(world));
      expect(outcome.result.status).toBe('applied');
      // Command entry parses once; months 2 and 3 skip the month-start safeParse
      // because the exact draft objects came from the previous month in this call.
      expect(safeParseCalls).toBe(1);
      // One strict parse at the end of each month plus the command commit parse.
      expect(parseCalls).toBe(4);

      const normalized = structuredClone(outcome.state);
      normalized.commandLog = normalized.commandLog.slice(0, -1);
      expect(normalized).toEqual(sequential);
      expect(m6State.hashM6WorldState(normalized)).toBe(m6State.hashM6WorldState(sequential));
    } finally {
      spy.mockRestore();
    }
  }, 180_000);

  for (const tamper of RECOMPUTED_MONTH_TAMPER_OPS) {
    it(`rejects a top-level advanceM6Month after recomputed month field tampering (${tamper.name})`, () => {
      const registry = createScenarioRegistry();
      const fresh = createM6World({ seed: `c15-recomputed-${tamper.name.replace(/\s+/g, '-')}`, registry });
      const first = advanceOnce(fresh);
      expect(first.status).toBe('applied');
      const state = first.state;
      const baselineHash = m6State.hashM6WorldState(state);
      tamper.apply(state);
      const tamperedHash = m6State.hashM6WorldState(state);
      expect(tamperedHash).not.toBe(baselineHash);

      const outcome = advanceM6Month({ state, archive: m6NextArchive(state), interruptionPolicy: 'none' });
      expect(outcome.result.status).toBe('rejected');
      if (outcome.result.status === 'rejected') expect(outcome.result.code).toBe('INVARIANT_VIOLATION');
      expect(outcome.state).toBe(state);
      expect(m6State.hashM6WorldState(outcome.state)).toBe(tamperedHash);
    });
  }

  for (const tamper of RECOMPUTED_MONTH_TAMPER_OPS) {
    it(`rejects a top-level command after recomputed month field tampering (${tamper.name})`, () => {
      const registry = createScenarioRegistry();
      const fresh = createM6World({ seed: `c15-command-recomputed-${tamper.name.replace(/\s+/g, '-')}`, registry });
      const first = advanceCommandOnce(fresh, 'cmd-c15-first');
      expect(first.status).toBe('applied');
      const state = first.state;
      const baselineHash = m6State.hashM6WorldState(state);
      tamper.apply(state);
      const tamperedHash = m6State.hashM6WorldState(state);
      expect(tamperedHash).not.toBe(baselineHash);

      const outcome = executeM6Command(state, {
        commandId: 'cmd-c15-second',
        actorId: state.politics.controlledCharacterId!,
        expectedRevision: state.revision,
        kind: 'advance',
        payload: { months: 1, interruptionPolicy: 'none' },
      }, m6CurrentArchive(state));
      expect(outcome.result.status).toBe('rejected');
      if (outcome.result.status === 'rejected') expect(outcome.result.code).toBe('INVARIANT_VIOLATION');
      expect(outcome.state).toBe(state);
      expect(m6State.hashM6WorldState(outcome.state)).toBe(tamperedHash);
    });
  }

  for (const tamper of TAMPER_OPS) {
    it(`rejects an engine-validated state tampered in place (${tamper.name}) without committing`, () => {
      const registry = createScenarioRegistry();
      const fresh = createM6World({ seed: `c15-tamper-${tamper.name.replace(/\s+/g, '-')}`, registry });
      const first = advanceOnce(fresh);
      expect(first.status).toBe('applied');
      // `validated` is the exact object the engine produced and validated at the end of the first month.
      const validated = first.state;
      const baselineHash = m6State.hashM6WorldState(validated);
      tamper.apply(validated);
      const tamperedHash = m6State.hashM6WorldState(validated);
      expect(tamperedHash).not.toBe(baselineHash);

      const outcome = advanceM6Month({ state: validated, archive: m6NextArchive(validated), interruptionPolicy: 'none' });
      expect(outcome.result.status).toBe('rejected');
      if (outcome.result.status === 'rejected') expect(outcome.result.code).toBe('INVARIANT_VIOLATION');
      expect(outcome.state).toBe(validated);
      expect(m6State.hashM6WorldState(outcome.state)).toBe(tamperedHash);
    });
  }
});
