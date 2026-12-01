import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { MAX_MONTH_INDEX } from '../../src/simulation/core/clock';
import { commandSchema } from '../../src/simulation/core/commands';
import { executeCommand, runQuery } from '../../src/simulation/core/engine';
import { assertWorldInvariants } from '../../src/simulation/core/invariants';
import { MAX_EVENTS, MAX_COMMAND_LOG } from '../../src/simulation/core/types';
import { createWorld, hashWorldState } from '../../src/simulation/core/state';

function advance(
  state: ReturnType<typeof createWorld>,
  commandId: string,
  months: number,
  overrides: Partial<{
    actorId: string;
    expectedRevision: number;
    interruptionPolicy: 'none';
  }> = {},
) {
  return executeCommand(state, {
    commandId,
    actorId: overrides.actorId ?? state.controllerId,
    expectedRevision: overrides.expectedRevision ?? state.revision,
    kind: 'advance',
    payload: {
      months,
      interruptionPolicy: overrides.interruptionPolicy ?? 'none',
    },
  });
}

describe('atomic commands and queries', () => {
  it('advances exactly one atomic month with an event and a new revision', () => {
    const world = createWorld({ seed: 'atomic-1' });
    const beforeHash = hashWorldState(world);
    const outcome = advance(world, 'cmd-1', 1);

    expect(outcome.result.status).toBe('applied');
    if (outcome.result.status !== 'applied') return;
    expect(outcome.result.revision).toBe(1);
    expect(outcome.result.monthsAdvanced).toBe(1);
    expect(outcome.result.events).toHaveLength(1);
    expect(outcome.state.revision).toBe(1);
    expect(outcome.state.clock.monthIndex).toBe(1);
    expect(outcome.state.tickCount).toBe(1);
    expect(outcome.state.events).toHaveLength(1);
    expect(outcome.state.events[0]?.type).toBe('month_advanced');
    expect(hashWorldState(outcome.state)).not.toBe(beforeHash);
    expect(world.clock.monthIndex).toBe(0);
    expect(world.revision).toBe(0);
    expect(hashWorldState(world)).toBe(beforeHash);
  });

  it('rejects invalid payloads at the typed command boundary', () => {
    expect(
      commandSchema.safeParse({
        commandId: 'cmd-invalid',
        actorId: 'player_test',
        expectedRevision: 0,
        kind: 'advance',
        payload: { months: 0, interruptionPolicy: 'none' },
      }).success,
    ).toBe(false);
    expect(
      commandSchema.safeParse({
        commandId: 'cmd-invalid',
        actorId: 'player_test',
        expectedRevision: 0,
        kind: 'advance',
        payload: { months: 601, interruptionPolicy: 'none' },
      }).success,
    ).toBe(false);
    expect(
      commandSchema.safeParse({
        commandId: 'cmd-invalid',
        actorId: 'player_test',
        expectedRevision: -1,
        kind: 'advance',
        payload: { months: 1, interruptionPolicy: 'start' },
      }).success,
    ).toBe(false);
  });

  it('rejects stale revisions and unauthorized actors without mutation', () => {
    const world = createWorld({ seed: 'rejections' });
    const before = hashWorldState(world);

    const stale = advance(world, 'cmd-stale', 1, { expectedRevision: 3 });
    expect(stale.result.status).toBe('rejected');
    if (stale.result.status === 'rejected') expect(stale.result.code).toBe('STALE_REVISION');

    const unauthorized = advance(world, 'cmd-unauth', 1, { actorId: 'player_someoneelse' });
    expect(unauthorized.result.status).toBe('rejected');
    if (unauthorized.result.status === 'rejected') expect(unauthorized.result.code).toBe('UNAUTHORIZED_ACTOR');

    expect(stale.state).toBe(world);
    expect(unauthorized.state).toBe(world);
    expect(hashWorldState(world)).toBe(before);
    expect(world.revision).toBe(0);
  });

  it('deduplicates accepted command ids and rejects id reuse with a different payload', () => {
    const world = createWorld({ seed: 'idempotent' });
    const first = advance(world, 'cmd-repeat', 2);
    expect(first.result.status).toBe('applied');
    const revisionAfter = first.state.revision;

    const retry = advance(first.state, 'cmd-repeat', 2);
    expect(retry.result.status).toBe('duplicate');
    if (retry.result.status === 'duplicate') {
      expect(retry.result.revision).toBe(revisionAfter);
      expect(retry.result.monthsAdvanced).toBe(2);
    }
    expect(retry.state).toBe(first.state);
    expect(retry.state.tickCount).toBe(2);
    expect(retry.state.commandLog).toHaveLength(1);

    const changed = advance(first.state, 'cmd-repeat', 3);
    expect(changed.result.status).toBe('rejected');
    if (changed.result.status === 'rejected') expect(changed.result.code).toBe('COMMAND_ID_REUSED');
    expect(changed.state).toBe(first.state);
  });

  it('[M0-PROP-07] bounds the command log and keeps the newest ids idempotent', () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 0xffff }), (run) => {
      let state = createWorld({ seed: `bounded-log-${run}` });
      const total = MAX_COMMAND_LOG + 1 + (run % 5);
      for (let index = 0; index < total; index += 1) {
        const outcome = advance(state, `cmd-${run}-${index}`, 1);
        expect(outcome.result.status).toBe('applied');
        state = outcome.state;
      }

      expect(state.commandLog).toHaveLength(MAX_COMMAND_LOG);
      expect(state.commandLog[0]?.commandId).toBe(`cmd-${run}-${total - MAX_COMMAND_LOG}`);
      expect(state.commandLog.at(-1)?.commandId).toBe(`cmd-${run}-${total - 1}`);
      expect(() => assertWorldInvariants(state)).not.toThrow();

      const retry = advance(state, `cmd-${run}-${total - 1}`, 1);
      expect(retry.result.status).toBe('duplicate');
      expect(retry.state).toBe(state);

      const beforeEvictedRetry = hashWorldState(state);
      const evicted = advance(state, `cmd-${run}-0`, 1, { expectedRevision: 0 });
      expect(evicted.result.status).toBe('rejected');
      if (evicted.result.status === 'rejected') expect(evicted.result.code).toBe('STALE_REVISION');
      expect(evicted.state).toBe(state);
      expect(hashWorldState(state)).toBe(beforeEvictedRetry);
    }), { seed: 20261114, numRuns: 2 });
  }, 45_000);

  it('rolls back a failed multi-month tick completely', () => {
    const world = createWorld({ seed: 'rollback' });
    const nearEnd = structuredClone(world);
    nearEnd.clock.monthIndex = MAX_MONTH_INDEX - 1;
    nearEnd.tickCount = MAX_MONTH_INDEX - 1;
    nearEnd.eventSequence = MAX_MONTH_INDEX - 1;
    nearEnd.diagnostics.eventsDropped = MAX_MONTH_INDEX - 1;
    assertWorldInvariants(nearEnd);
    const before = hashWorldState(nearEnd);

    const outcome = advance(nearEnd, 'cmd-overflow', 2);
    expect(outcome.result.status).toBe('rejected');
    if (outcome.result.status === 'rejected') expect(outcome.result.code).toBe('CALENDAR_OVERFLOW');
    expect(outcome.state).toBe(nearEnd);
    expect(hashWorldState(nearEnd)).toBe(before);
    expect(nearEnd.clock.monthIndex).toBe(MAX_MONTH_INDEX - 1);
    expect(nearEnd.tickCount).toBe(MAX_MONTH_INDEX - 1);
    expect(nearEnd.events).toHaveLength(0);
  });

  it('bounds the recent-event log while keeping counters honest', () => {
    const world = createWorld({ seed: 'bounded' });
    const first = advance(world, 'cmd-600', 600);
    const second = advance(first.state, 'cmd-401', 401);
    expect(second.result.status).toBe('applied');
    expect(second.state.tickCount).toBe(1001);
    expect(second.state.events).toHaveLength(MAX_EVENTS);
    expect(second.state.diagnostics.eventsDropped).toBe(1);
    expect(second.state.events.at(-1)?.sequence).toBe(1001);
    expect(second.state.eventSequence).toBe(1001);
  });

  it('returns immutable query projections', () => {
    const world = createWorld({ seed: 'queries' });
    const summary = runQuery(world, { kind: 'world_summary' });
    expect(summary.kind).toBe('world_summary');
    if (summary.kind !== 'world_summary') return;
    expect(summary.value.revision).toBe(0);
    expect(summary.value.calendar).toEqual({ year: 1, month: 1, label: 'Year 1, Month 1' });
    expect(summary.value.hash).toBe(hashWorldState(world));

    const snapshot = runQuery(world, { kind: 'snapshot' });
    expect(snapshot.kind).toBe('snapshot');
    if (snapshot.kind !== 'snapshot') return;
    expect(Object.isFrozen(snapshot.value)).toBe(true);
    expect(Object.isFrozen(snapshot.value.state)).toBe(true);
    expect(Object.isFrozen(snapshot.value.state.events)).toBe(true);
    expect(snapshot.value.hash).toBe(hashWorldState(world));
    expect(snapshot.value.state.worldId).toBe(world.worldId);

    const emptyEvents = runQuery(world, { kind: 'recent_events', payload: { limit: 5 } });
    expect(emptyEvents.kind).toBe('recent_events');
    if (emptyEvents.kind === 'recent_events') expect(emptyEvents.value).toEqual([]);

    const advanced = advance(world, 'cmd-events', 3);
    const recent = runQuery(advanced.state, { kind: 'recent_events', payload: { limit: 2 } });
    expect(recent.kind).toBe('recent_events');
    if (recent.kind === 'recent_events') {
      expect(recent.value.map((event) => event.sequence)).toEqual([2, 3]);
      expect(Object.isFrozen(recent.value)).toBe(true);
    }
  });

  it('[ENG-09] rejects inconsistent counters, duplicate ids, references and content hashes', () => {
    const base = advance(createWorld({ seed: 'invariant-matrix' }), 'cmd-inv', 2).state;
    const cases: Array<{
      label: string;
      mutate: (state: typeof base) => void;
      pattern: RegExp;
    }> = [
      {
        label: 'tick and clock accounting',
        mutate: (state) => {
          state.tickCount = 5;
        },
        pattern: /tickCount .*clock\.monthIndex/,
      },
      {
        label: 'event sequence accounting',
        mutate: (state) => {
          state.eventSequence = 9;
        },
        pattern: /eventSequence/,
      },
      {
        label: 'duplicate command id',
        mutate: (state) => {
          state.commandLog.push(structuredClone(state.commandLog[0]!));
        },
        pattern: /duplicate command id/,
      },
      {
        label: 'event id reference',
        mutate: (state) => {
          (state.events[0] as unknown as { id: string }).id = 'evt_zzzzzz';
        },
        pattern: /does not match its sequence/,
      },
      {
        label: 'content manifest hash',
        mutate: (state) => {
          (state.content as unknown as { hash: string }).hash = `sha256:${'0'.repeat(64)}`;
        },
        pattern: /content manifest hash/,
      },
    ];

    for (const item of cases) {
      const broken = structuredClone(base);
      item.mutate(broken);
      expect(() => assertWorldInvariants(broken), item.label).toThrow(item.pattern);
    }
  });

  it('detects inconsistent authoritative state', () => {
    const world = createWorld({ seed: 'invariants' });
    const broken = structuredClone(world);
    broken.tickCount = 5;
    expect(() => assertWorldInvariants(broken)).toThrow(/tick/i);
  });
});
