import { describe, expect, it } from 'vitest';

import { MAX_MONTH_INDEX } from '../../src/simulation/core/clock';
import { assertWorldInvariants } from '../../src/simulation/core/invariants';
import { createWorld } from '../../src/simulation/core/state';
import type { WorldState } from '../../src/simulation/core/types';
import { EngineClient, type WorkerPort } from '../../src/workers/engineClient';
import { EngineService } from '../../src/workers/engineService';
import type { ClientMessage, ServerMessage } from '../../src/workers/protocol';

type MessageListener = (event: MessageEvent<ServerMessage>) => void;
type ErrorListener = (event: ErrorEvent) => void;
type MessageErrorListener = (event: MessageEvent) => void;

class FakeWorker implements WorkerPort {
  readonly messages: ClientMessage[] = [];
  private readonly messageListeners: MessageListener[] = [];
  private readonly errorListeners: ErrorListener[] = [];
  private readonly messageErrorListeners: MessageErrorListener[] = [];
  terminated = false;

  postMessage(message: ClientMessage): void {
    this.messages.push(message);
  }

  addEventListener(type: 'message', listener: MessageListener): void;
  addEventListener(type: 'error', listener: ErrorListener): void;
  addEventListener(type: 'messageerror', listener: MessageErrorListener): void;
  addEventListener(type: string, listener: (event: never) => void): void {
    if (type === 'message') {
      this.messageListeners.push(listener as unknown as MessageListener);
    } else if (type === 'error') {
      this.errorListeners.push(listener as unknown as ErrorListener);
    } else {
      this.messageErrorListeners.push(listener as unknown as MessageErrorListener);
    }
  }

  terminate(): void {
    this.terminated = true;
  }

  emit(message: ServerMessage): void {
    for (const listener of this.messageListeners) {
      listener({ data: message } as MessageEvent<ServerMessage>);
    }
  }

  emitError(message: string): void {
    for (const listener of this.errorListeners) {
      listener({ message } as ErrorEvent);
    }
  }

  emitMessageError(): void {
    for (const listener of this.messageErrorListeners) {
      listener({} as MessageEvent);
    }
  }
}

class ServiceWorker extends FakeWorker {
  readonly service: EngineService;

  constructor() {
    super();
    this.service = new EngineService((message) => this.emit(message));
  }

  override postMessage(message: ClientMessage): void {
    void this.service.handle(message);
  }
}

const READY: ServerMessage = {
  type: 'ready',
  worldId: 'world_abcdefabcdef',
  revision: 0,
  tickCount: 0,
  monthIndex: 0,
  calendar: { year: 1, month: 1, label: 'Year 1, Month 1' },
};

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

describe('worker client facade', () => {
  it('posts an init message and resolves on ready', async () => {
    const worker = new FakeWorker();
    const client = new EngineClient(worker);
    const pending = client.initNew('seed-a');
    expect(worker.messages[0]).toMatchObject({ type: 'init', payload: { mode: 'new', seed: 'seed-a' } });
    worker.emit(READY);
    await expect(pending).resolves.toMatchObject({ worldId: 'world_abcdefabcdef' });
  });

  it('routes progress and command results by command id', async () => {
    const worker = new FakeWorker();
    const client = new EngineClient(worker);
    const progress: number[] = [];
    const pending = client.advance(
      { commandId: 'ui-1', actorId: 'player_test', expectedRevision: 0, months: 2 },
      (message) => progress.push(message.completedMonths),
    );
    expect(client.active).toBe('ui-1');
    expect(worker.messages[0]).toMatchObject({ type: 'command', command: { commandId: 'ui-1' } });

    worker.emit({ type: 'progress', commandId: 'ui-1', completedMonths: 1, totalMonths: 2, revision: 1 });
    worker.emit({ type: 'progress', commandId: 'ui-1', completedMonths: 2, totalMonths: 2, revision: 2 });
    worker.emit({
      type: 'commandResult',
      result: {
        status: 'applied',
        commandId: 'ui-1',
        revision: 2,
        duplicate: false,
        monthsAdvanced: 2,
        monthsCompleted: 2,
        events: [],
      },
    });

    await expect(pending).resolves.toMatchObject({ status: 'applied', revision: 2 });
    expect(progress).toEqual([1, 2]);
    expect(client.active).toBeNull();
  });

  it('settles an advance rejected after committed months with the outer id', async () => {
    const worker = new ServiceWorker();
    const client = new EngineClient(worker);
    const nearEnd = nearCalendarEnd('client-overflow');
    await client.initLoaded(nearEnd);
    const progress: number[] = [];

    const pending = client.advance(
      {
        commandId: 'ui-overflow',
        actorId: nearEnd.controllerId,
        expectedRevision: nearEnd.revision,
        months: 5,
      },
      (message) => progress.push(message.completedMonths),
    );
    const timed = new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error('advance promise did not settle')), 2000);
    });
    const result = await Promise.race([pending, timed]);

    expect(result).toMatchObject({
      status: 'rejected',
      commandId: 'ui-overflow',
      code: 'CALENDAR_OVERFLOW',
      monthsCompleted: 2,
      monthsRequested: 5,
      revision: 2,
    });
    expect(progress).toEqual([1, 2]);
    expect(client.active).toBeNull();
  });

  it('posts a cancel message for the active command', () => {
    const worker = new FakeWorker();
    const client = new EngineClient(worker);
    client.cancel('ui-9');
    expect(worker.messages).toEqual([{ type: 'cancel', commandId: 'ui-9' }]);
  });

  it('routes queries by request id and rejects them on worker faults', async () => {
    const worker = new FakeWorker();
    const client = new EngineClient(worker);
    const pending = client.query('req-1', { kind: 'recent_events', payload: { limit: 5 } });
    worker.emit({ type: 'queryResult', requestId: 'req-1', result: { kind: 'recent_events', value: [] } });
    await expect(pending).resolves.toEqual({ kind: 'recent_events', value: [] });

    const failed = client.query('req-2', { kind: 'world_summary' });
    worker.emit({
      type: 'fault',
      code: 'INVALID_QUERY',
      message: 'bad query',
      requestId: 'req-2',
    });
    await expect(failed).rejects.toThrow('bad query');
    expect(client.fault).toContain('INVALID_QUERY');
  });

  it('rejects a pending init when the worker reports a fault', async () => {
    const worker = new FakeWorker();
    const client = new EngineClient(worker);
    const pending = client.initNew('   ');
    worker.emit({ type: 'fault', code: 'INIT_FAILED', message: 'World seed must not be empty' });
    await expect(pending).rejects.toThrow('World seed must not be empty');
  });

  it('rejects all pending work when the worker emits an error', async () => {
    const worker = new FakeWorker();
    const client = new EngineClient(worker);
    const init = client.initNew('crash-seed');
    const command = client.advance({
      commandId: 'ui-crash',
      actorId: 'player_test',
      expectedRevision: 0,
      months: 2,
    });
    const query = client.query('req-crash', { kind: 'world_summary' });

    worker.emitError('worker exploded');

    const settled = await Promise.allSettled([init, command, query]);
    expect(settled.every((entry) => entry.status === 'rejected')).toBe(true);
    for (const entry of settled) {
      if (entry.status === 'rejected') {
        expect(String(entry.reason)).toContain('worker exploded');
      }
    }
    expect(client.active).toBeNull();
    expect(client.fault).toContain('WORKER_FAILURE');
  });

  it('rejects all pending work on a message deserialization error', async () => {
    const worker = new FakeWorker();
    const client = new EngineClient(worker);
    const pending = client.query('req-message', { kind: 'world_summary' });
    worker.emitMessageError();
    await expect(pending).rejects.toThrow(/deserialized/i);
    expect(client.fault).toContain('WORKER_FAILURE');
  });

  it('terminates the worker and rejects pending work on dispose', async () => {
    const worker = new FakeWorker();
    const client = new EngineClient(worker);
    const pending = client.query('req-1', { kind: 'world_summary' });
    client.dispose();
    expect(worker.terminated).toBe(true);
    await expect(pending).rejects.toThrow(/disposed/i);
  });
});
