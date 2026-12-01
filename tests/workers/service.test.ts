import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { IDBFactory } from 'fake-indexeddb';

import { MAX_MONTH_INDEX } from '../../src/simulation/core/clock';
import { executeCommand } from '../../src/simulation/core/engine';
import { assertWorldInvariants } from '../../src/simulation/core/invariants';
import { createWorld, hashWorldState } from '../../src/simulation/core/state';
import { MAX_COMMAND_LOG, type WorldState } from '../../src/simulation/core/types';
import { createM1TestWorld } from '../fixtures/m1Content';
import { openSaveStore } from '../../src/persistence/store';
import { EngineService } from '../../src/workers/engineService';
import type { ClientMessage, ServerMessage } from '../../src/workers/protocol';

type Progress = Extract<ServerMessage, { type: 'progress' }>;

function createHarness(
  options: {
    cancelAt?: number;
    onProgress?: (message: Progress, service: EngineService) => void;
  } = {},
) {
  const messages: ServerMessage[] = [];
  let service: EngineService | null = null;
  service = new EngineService((message) => {
    messages.push(message);
    if (
      options.cancelAt !== undefined &&
      message.type === 'progress' &&
      message.completedMonths === options.cancelAt
    ) {
      void service?.handle({ type: 'cancel', commandId: message.commandId });
    }
    if (message.type === 'progress' && options.onProgress && service) {
      options.onProgress(message, service);
    }
  });
  return { messages, service };
}

function nearCalendarEnd(seed: string): WorldState {
  const state = createWorld({ seed });
  const month = MAX_MONTH_INDEX - 2;
  state.clock.monthIndex = month;
  state.tickCount = month;
  state.eventSequence = month;
  state.diagnostics.eventsDropped = month;
  assertWorldInvariants(state);
  return state;
}

async function init(service: EngineService, seed: string): Promise<void> {
  await service.handle({ type: 'init', payload: { mode: 'new', seed } });
}

function command(
  state: { controllerId: string; revision: number },
  commandId: string,
  months: number,
): ClientMessage {
  return {
    type: 'command',
    command: {
      commandId,
      actorId: state.controllerId,
      expectedRevision: state.revision,
      kind: 'advance',
      payload: { months, interruptionPolicy: 'none' },
    },
  };
}

function lastResult(messages: ServerMessage[]) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.type === 'commandResult') return message.result;
  }
  return undefined;
}

function lastSummary(messages: ServerMessage[]) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.type === 'queryResult' && message.result.kind === 'world_summary') {
      return message.result.value;
    }
  }
  return undefined;
}

async function querySummary(service: EngineService, requestId: string) {
  await service.handle({ type: 'query', requestId, query: { kind: 'world_summary' } });
}

describe('worker engine service', () => {
  it('announces readiness after creating a world', async () => {
    const { messages, service } = createHarness();
    await init(service, 'service-seed');
    expect(messages[0]).toMatchObject({ type: 'ready', revision: 0 });
  });

  it('streams monthly progress and commits one revision per month', async () => {
    const { messages, service } = createHarness();
    await init(service, 'progress-seed');
    await querySummary(service, 'q1');
    const summary = lastSummary(messages);
    if (!summary) throw new Error('missing summary');

    await service.handle(command(summary, 'cmd-progress', 5));

    const progress = messages.filter((message) => message.type === 'progress');
    expect(progress).toHaveLength(5);
    expect(progress.at(-1)).toMatchObject({ completedMonths: 5, totalMonths: 5, revision: 5 });

    const result = lastResult(messages);
    expect(result?.status).toBe('applied');
    if (result?.status === 'applied') {
      expect(result.monthsCompleted).toBe(5);
      expect(result.revision).toBe(5);
      expect(result.events.filter((event) => event.type === 'month_advanced')).toHaveLength(5);
      expect(result.events.some((event) => event.type === 'goal_selected' || event.type === 'activity_started')).toBe(true);
      expect(result.events.map((event) => event.sequence)).toEqual(
        [...result.events].map((event) => event.sequence).sort((left, right) => left - right),
      );
    }
  });

  it('[M1-PROP-04] bounds outer-command deduplication to the world command-log window', async () => {
    await fc.assert(fc.asyncProperty(fc.integer({ min: 1, max: 0xffff }), async (run) => {
      const { messages, service } = createHarness();
      const state = createWorld({ seed: `outer-dedupe-bounds-${run}` });
      await service.handle({ type: 'init', payload: { mode: 'loaded', state } });
      let revision = state.revision;

      for (let index = 0; index <= MAX_COMMAND_LOG; index += 1) {
        await service.handle(command({ controllerId: state.controllerId, revision }, `outer-bounded-${run}-${index}`, 1));
        expect(lastResult(messages)?.status).toBe('applied');
        revision += 1;
      }

      await service.handle(command({ controllerId: state.controllerId, revision: 0 }, `outer-bounded-${run}-0`, 1));
      expect(lastResult(messages)).toMatchObject({ status: 'rejected', code: 'STALE_REVISION' });
    }), { seed: 20261109, numRuns: 2 });
  }, 60_000);

  it('cancels at a month boundary and leaves a committed revision', async () => {
    const { messages, service } = createHarness({ cancelAt: 3 });
    await init(service, 'cancel-seed');
    await querySummary(service, 'q1');
    const summary = lastSummary(messages);
    if (!summary) throw new Error('missing summary');

    await service.handle(command(summary, 'cmd-cancel', 20));

    const result = lastResult(messages);
    expect(result?.status).toBe('cancelled');
    if (result?.status === 'cancelled') {
      expect(result.monthsCompleted).toBe(3);
      expect(result.monthsRequested).toBe(20);
      expect(result.revision).toBe(3);
    }
    expect(messages.filter((message) => message.type === 'progress')).toHaveLength(3);
  });

  it('[M0-PROP-06] cancellation commits exactly the generated safe month prefix', async () => {
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 2, max: 8 }),
      fc.integer({ min: 0, max: 6 }),
      async (monthsRequested, cancelChoice) => {
        const cancelAt = 1 + (cancelChoice % (monthsRequested - 1));
        const { messages, service } = createHarness({ cancelAt });
        await init(service, `cancel-prefix-${monthsRequested}-${cancelChoice}`);
        await querySummary(service, 'cancel-prefix-summary');
        const summary = lastSummary(messages);
        if (!summary) throw new Error('missing summary');
        await service.handle(command(summary, `cancel-prefix-${cancelAt}`, monthsRequested));

        expect(lastResult(messages)).toMatchObject({
          status: 'cancelled',
          monthsCompleted: cancelAt,
          monthsRequested,
          revision: cancelAt,
        });
        expect(messages.filter((message) => message.type === 'progress')
          .map((message) => message.type === 'progress' ? message.completedMonths : -1))
          .toEqual(Array.from({ length: cancelAt }, (_, index) => index + 1));
      },
    ), { seed: 20261110, numRuns: 5 });
  });

  it('[M1-PER-08] cancels during travel, persists the active leg, and resumes after reload', async () => {
    let start: WorldState | undefined;
    let expectedTravelId: string | undefined;
    for (let index = 0; index < 80 && !start; index += 1) {
      const candidate = createM1TestWorld(`m1-cancel-travel-${index}`);
      const firstMonth = executeCommand(candidate, {
        commandId: `m1-cancel-travel-probe-${index}`,
        actorId: candidate.controllerId,
        expectedRevision: candidate.revision,
        kind: 'advance',
        payload: { months: 1, interruptionPolicy: 'none' },
      });
      if (firstMonth.result.status !== 'applied') continue;
      const travel = (firstMonth.state as unknown as {
        activities?: Array<{ activityId: string; kind: string; durationMonths: number }>;
      }).activities?.find((activity) => activity.kind === 'travel' && activity.durationMonths > 2);
      if (travel) {
        start = candidate;
        expectedTravelId = travel.activityId;
      }
    }
    expect(start).toBeDefined();
    expect(expectedTravelId).toBeDefined();
    if (!start || !expectedTravelId) return;

    const { messages, service } = createHarness({ cancelAt: 2 });
    await service.handle({ type: 'init', payload: { mode: 'loaded', state: start } });
    await service.handle(command(start, 'm1-cancel-travel-outer', 20));
    expect(lastResult(messages)?.status).toBe('cancelled');

    await service.handle({ type: 'query', requestId: 'm1-cancel-snapshot', query: { kind: 'snapshot' } });
    const snapshotMessage = messages.at(-1);
    expect(snapshotMessage?.type).toBe('queryResult');
    if (snapshotMessage?.type !== 'queryResult' || snapshotMessage.result.kind !== 'snapshot') return;
    const cancelledState = snapshotMessage.result.value.state as unknown as {
      activities: Array<{ activityId: string; kind: string; currentLegIndex: number }>;
    };
    expect(cancelledState.activities.some((activity) => activity.activityId === expectedTravelId)).toBe(true);

    const factory = new IDBFactory();
    const dbName = 'm1-cancel-travel-indexeddb';
    const firstStore = openSaveStore({ indexedDB: factory, dbName });
    await firstStore.save(snapshotMessage.result.value.state);
    firstStore.close();
    const reopenedStore = openSaveStore({ indexedDB: factory, dbName });
    const loaded = await reopenedStore.load(snapshotMessage.result.value.state.worldId);
    reopenedStore.close();
    expect(loaded.status).toBe('loaded');
    if (loaded.status !== 'loaded') return;
    const reloaded = loaded.state;
    const resumedHarness = createHarness();
    await resumedHarness.service.handle({ type: 'init', payload: { mode: 'loaded', state: reloaded } });
    await resumedHarness.service.handle(command(reloaded, 'm1-cancel-travel-resume', 1));
    await resumedHarness.service.handle({ type: 'query', requestId: 'm1-resume-snapshot', query: { kind: 'snapshot' } });
    const resumedMessage = resumedHarness.messages.at(-1);
    expect(resumedMessage?.type).toBe('queryResult');
    if (resumedMessage?.type !== 'queryResult' || resumedMessage.result.kind !== 'snapshot') return;

    const direct = executeCommand(reloaded, {
      commandId: 'm1-cancel-travel-resume#0',
      actorId: reloaded.controllerId,
      expectedRevision: reloaded.revision,
      kind: 'advance',
      payload: { months: 1, interruptionPolicy: 'none' },
    });
    expect(direct.result.status).toBe('applied');
    if (direct.result.status === 'applied') {
      expect(hashWorldState(resumedMessage.result.value.state)).toBe(hashWorldState(direct.state));
    }
  });

  it('[M1-PER-08] cancels after a training activity is committed and resumes after IndexedDB reopen', async () => {
    let start: WorldState | undefined;
    let expectedTrainingId: string | undefined;
    for (let index = 0; index < 80 && !start; index += 1) {
      const candidate = createM1TestWorld(`m1-cancel-training-${index}`);
      const firstMonth = executeCommand(candidate, {
        commandId: `m1-cancel-training-probe-${index}`,
        actorId: candidate.controllerId,
        expectedRevision: candidate.revision,
        kind: 'advance',
        payload: { months: 1, interruptionPolicy: 'none' },
      });
      if (firstMonth.result.status !== 'applied') continue;
      const training = (firstMonth.state as unknown as {
        activities?: Array<{ activityId: string; kind: string }>;
      }).activities?.find((activity) => activity.kind === 'train');
      if (training) {
        start = candidate;
        expectedTrainingId = training.activityId;
      }
    }
    expect(start).toBeDefined();
    expect(expectedTrainingId).toBeDefined();
    if (!start || !expectedTrainingId) return;

    const { messages, service } = createHarness({ cancelAt: 1 });
    await service.handle({ type: 'init', payload: { mode: 'loaded', state: start } });
    await service.handle(command(start, 'm1-cancel-training-outer', 20));
    expect(lastResult(messages)?.status).toBe('cancelled');
    expect(lastResult(messages)).toMatchObject({ monthsCompleted: 1, revision: start.revision + 1 });

    await service.handle({ type: 'query', requestId: 'm1-cancel-training-snapshot', query: { kind: 'snapshot' } });
    const snapshotMessage = messages.at(-1);
    expect(snapshotMessage?.type).toBe('queryResult');
    if (snapshotMessage?.type !== 'queryResult' || snapshotMessage.result.kind !== 'snapshot') return;
    const cancelledState = snapshotMessage.result.value.state;
    expect(cancelledState.activities.some((activity) => activity.activityId === expectedTrainingId)).toBe(true);

    const factory = new IDBFactory();
    const dbName = 'm1-cancel-training-indexeddb';
    const firstStore = openSaveStore({ indexedDB: factory, dbName });
    await firstStore.save(cancelledState);
    firstStore.close();
    const reopenedStore = openSaveStore({ indexedDB: factory, dbName });
    const loaded = await reopenedStore.load(cancelledState.worldId);
    reopenedStore.close();
    expect(loaded.status).toBe('loaded');
    if (loaded.status !== 'loaded') return;

    const resumedHarness = createHarness();
    await resumedHarness.service.handle({ type: 'init', payload: { mode: 'loaded', state: loaded.state } });
    await resumedHarness.service.handle(command(loaded.state, 'm1-cancel-training-resume', 1));
    await resumedHarness.service.handle({ type: 'query', requestId: 'm1-training-resume-snapshot', query: { kind: 'snapshot' } });
    const resumedMessage = resumedHarness.messages.at(-1);
    expect(resumedMessage?.type).toBe('queryResult');
    if (resumedMessage?.type !== 'queryResult' || resumedMessage.result.kind !== 'snapshot') return;

    const direct = executeCommand(loaded.state, {
      commandId: 'm1-cancel-training-resume#0',
      actorId: loaded.state.controllerId,
      expectedRevision: loaded.state.revision,
      kind: 'advance',
      payload: { months: 1, interruptionPolicy: 'none' },
    });
    expect(direct.result.status).toBe('applied');
    if (direct.result.status === 'applied') {
      expect(hashWorldState(resumedMessage.result.value.state)).toBe(hashWorldState(direct.state));
    }
  });

  it('rejects invalid commands at the worker boundary', async () => {
    const { messages, service } = createHarness();
    await init(service, 'invalid-seed');
    await service.handle({
      type: 'command',
      command: {
        commandId: 'bad',
        actorId: 'player_x',
        expectedRevision: 0,
        kind: 'advance',
        payload: { months: 0 },
      },
    });
    const result = lastResult(messages);
    expect(result?.status).toBe('rejected');
    if (result?.status === 'rejected') expect(result.code).toBe('INVALID_COMMAND');
  });

  it('[WRK-02] rejects malformed message payloads instead of throwing', async () => {
    const { messages, service } = createHarness();
    await init(service, 'malformed-seed');

    await service.handle({ type: 'command' } as unknown as ClientMessage);
    expect(messages.at(-1)).toMatchObject({
      type: 'commandResult',
      result: { status: 'rejected', commandId: 'invalid', code: 'INVALID_COMMAND' },
    });

    await service.handle({ type: 'query', requestId: 'q-malformed' } as unknown as ClientMessage);
    expect(messages.at(-1)).toMatchObject({
      type: 'fault',
      code: 'INVALID_QUERY',
      requestId: 'q-malformed',
    });

    await service.handle({ type: 'init' } as unknown as ClientMessage);
    expect(messages.at(-1)).toMatchObject({ type: 'fault', code: 'INIT_FAILED' });

    await service.handle({ type: 'query', requestId: 'q-still', query: { kind: 'world_summary' } });
    expect(messages.at(-1)).toMatchObject({
      type: 'queryResult',
      requestId: 'q-still',
    });
  });

  it('[WRK-02] rejects an invalid loaded world state without adopting it', async () => {
    const { messages, service } = createHarness();
    const broken = createWorld({ seed: 'broken-loaded' });
    broken.tickCount = 99;

    await service.handle({ type: 'init', payload: { mode: 'loaded', state: broken } });

    expect(messages.at(-1)).toMatchObject({ type: 'fault', code: 'INTERNAL_ERROR' });
    await service.handle({ type: 'query', requestId: 'q-none', query: { kind: 'world_summary' } });
    expect(messages.at(-1)).toMatchObject({ type: 'fault', code: 'NO_WORLD', requestId: 'q-none' });
  });

  it('[WRK-03] rejects a second concurrent command as busy', async () => {
    let secondSent = false;
    let active: { controllerId: string; revision: number } | null = null;
    const { messages, service } = createHarness({
      onProgress: (message, current) => {
        if (message.completedMonths === 1 && active && !secondSent) {
          secondSent = true;
          void current.handle(
            command({ controllerId: active.controllerId, revision: message.revision }, 'cmd-second', 2),
          );
        }
      },
    });
    await init(service, 'busy-seed');
    await querySummary(service, 'q0');
    const summary = lastSummary(messages);
    if (!summary) throw new Error('missing summary');
    active = { controllerId: summary.controllerId, revision: summary.revision };

    await service.handle(command(summary, 'cmd-first', 5));

    const busy = messages.find(
      (message) => message.type === 'commandResult' && message.result.commandId === 'cmd-second',
    );
    expect(busy).toMatchObject({ result: { status: 'rejected', code: 'BUSY' } });
    expect(lastResult(messages)).toMatchObject({
      status: 'applied',
      commandId: 'cmd-first',
      revision: 5,
    });
    expect(messages.filter((message) => message.type === 'progress')).toHaveLength(5);
  });

  it('[M0-PROP-10] queued cancellation before the first boundary commits no month', async () => {
    await fc.assert(fc.asyncProperty(fc.integer({ min: 1, max: 20 }), async (monthsRequested) => {
      const { messages, service } = createHarness();
      await init(service, `cancel-first-${monthsRequested}`);
      await querySummary(service, 'q0');
      const summary = lastSummary(messages);
      if (!summary) throw new Error('missing summary');

      await service.handle({ type: 'cancel', commandId: `cmd-early-${monthsRequested}` });
      await service.handle(command(summary, `cmd-early-${monthsRequested}`, monthsRequested));

      expect(lastResult(messages)).toMatchObject({
        status: 'cancelled',
        commandId: `cmd-early-${monthsRequested}`,
        monthsCompleted: 0,
        monthsRequested,
        revision: 0,
      });
      expect(messages.filter((message) => message.type === 'progress')).toHaveLength(0);
      await querySummary(service, 'q1');
      expect(lastSummary(messages)?.revision).toBe(0);
    }), { seed: 20261111, numRuns: 5 });
  });

  it('[M0-PROP-08] is idempotent for generated repeated outer command IDs', async () => {
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 1, max: 0xffff }),
      fc.integer({ min: 1, max: 6 }),
      async (run, months) => {
        const { messages, service } = createHarness();
        await init(service, `duplicate-seed-${run}`);
        await querySummary(service, 'q1');
        const initialState = lastSummary(messages);
        if (!initialState) throw new Error('missing summary');
        const commandId = `cmd-dup-${run}`;

        await service.handle(command(initialState, commandId, months));
        const progressAfterFirst = messages.filter((message) => message.type === 'progress').length;
        await service.handle({
          type: 'command',
          command: {
            commandId,
            actorId: initialState.controllerId,
            expectedRevision: 0,
            kind: 'advance',
            payload: { months, interruptionPolicy: 'none' },
          },
        });

        expect(lastResult(messages)?.status).toBe('duplicate');
        expect(messages.filter((message) => message.type === 'progress')).toHaveLength(progressAfterFirst);
        await querySummary(service, 'q2');
        expect(lastSummary(messages)?.revision).toBe(months);
        expect(lastSummary(messages)?.tickCount).toBe(months);
      },
    ), { seed: 20261112, numRuns: 5 });
  });

  it('reports an init fault instead of throwing for an invalid seed', async () => {
    const { messages, service } = createHarness();
    await service.handle({ type: 'init', payload: { mode: 'new', seed: '   ' } });
    expect(messages[0]).toMatchObject({ type: 'fault', code: 'INIT_FAILED' });
  });

  it('rejects an invalid query at the worker boundary with its request id', async () => {
    const { messages, service } = createHarness();
    await init(service, 'query-seed');
    await service.handle({
      type: 'query',
      requestId: 'q-bad',
      query: { kind: 'world_summary', extra: true } as never,
    });
    expect(messages.at(-1)).toMatchObject({
      type: 'fault',
      code: 'INVALID_QUERY',
      requestId: 'q-bad',
    });
  });

  it('remaps a mid-advance rejection to the outer id and reports committed months', async () => {
    const { messages, service } = createHarness();
    const nearEnd = nearCalendarEnd('overflow-service');
    await service.handle({ type: 'init', payload: { mode: 'loaded', state: nearEnd } });
    await querySummary(service, 'q0');
    const summary = lastSummary(messages);
    if (!summary) throw new Error('missing summary');

    await service.handle(command(summary, 'cmd-overflow-ui', 5));

    const result = lastResult(messages);
    expect(result).toMatchObject({
      status: 'rejected',
      commandId: 'cmd-overflow-ui',
      code: 'CALENDAR_OVERFLOW',
      monthsCompleted: 2,
      monthsRequested: 5,
      revision: 2,
    });
    expect(messages.filter((message) => message.type === 'progress')).toHaveLength(2);

    await querySummary(service, 'q1');
    expect(lastSummary(messages)?.revision).toBe(2);
  });

  it('rejects init while an advance is running and keeps the original world', async () => {
    let attempted = false;
    const { messages, service } = createHarness({
      onProgress: (message, current) => {
        if (message.completedMonths === 2 && !attempted) {
          attempted = true;
          void current.handle({ type: 'init', payload: { mode: 'new', seed: 'intruder' } });
        }
      },
    });
    await init(service, 'interleave-seed');
    await querySummary(service, 'q0');
    const summary = lastSummary(messages);
    if (!summary) throw new Error('missing summary');

    await service.handle(command(summary, 'cmd-long', 5));

    expect(messages.filter((message) => message.type === 'ready')).toHaveLength(1);
    expect(messages.find((message) => message.type === 'fault')).toMatchObject({
      code: 'BUSY',
    });
    await querySummary(service, 'q1');
    const final = lastSummary(messages);
    expect(final?.worldId).toBe(summary.worldId);
    expect(final?.revision).toBe(5);
  });

  it('[M0-PROP-09] clears command dedupe and cancellation state across generated world switches', async () => {
    await fc.assert(fc.asyncProperty(fc.integer({ min: 1, max: 0xffff }), async (run) => {
      const { messages, service } = createHarness();
      await init(service, `world-a-${run}`);
      await querySummary(service, 'qa');
      const worldA = lastSummary(messages);
      if (!worldA) throw new Error('missing world A');
      await service.handle(command(worldA, `cmd-dup-${run}`, 2));
      expect(lastResult(messages)?.status).toBe('applied');
      await service.handle({ type: 'cancel', commandId: `cmd-reuse-${run}` });

      const worldB = createWorld({ seed: `world-b-${run}` });
      await service.handle({ type: 'init', payload: { mode: 'loaded', state: worldB } });
      await querySummary(service, 'qb');
      const loadedB = lastSummary(messages);
      expect(loadedB?.worldId).toBe(worldB.worldId);
      if (!loadedB) throw new Error('missing world B summary');

      await service.handle(command(loadedB, `cmd-dup-${run}`, 1));
      expect(lastResult(messages)?.status).toBe('applied');
      await querySummary(service, 'qb2');
      const latest = lastSummary(messages);
      if (!latest) throw new Error('missing updated world B summary');
      await service.handle(command(latest, `cmd-reuse-${run}`, 1));
      expect(lastResult(messages)?.status).toBe('applied');
    }), { seed: 20261113, numRuns: 4 });
  });

  it('returns frozen query projections', async () => {
    const { messages, service } = createHarness();
    await init(service, 'frozen-seed');
    await service.handle({ type: 'query', requestId: 'q', query: { kind: 'snapshot' } });
    const message = messages.find((entry) => entry.type === 'queryResult');
    if (!message || message.type !== 'queryResult' || message.result.kind !== 'snapshot') {
      throw new Error('missing snapshot');
    }
    expect(Object.isFrozen(message.result.value)).toBe(true);
    expect(Object.isFrozen(message.result.value.state)).toBe(true);
  });
});
