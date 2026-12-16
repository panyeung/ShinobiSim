import { describe, expect, it } from 'vitest';

import { M5EngineClient, M5WorkerError } from '../../src/workers/m5EngineClient';
import type {
  M5AdvanceCommand,
  M5AdvanceProgress,
  M5NonAdvanceCommand,
  M5WorkerProgressMessage,
  M5WorkerRequest,
  M5WorkerResponse,
} from '../../src/workers/m5Protocol';

type MessageListener = (event: MessageEvent<M5WorkerResponse | M5WorkerProgressMessage>) => void;
type ErrorListener = (event: ErrorEvent) => void;

class FakeWorker {
  readonly messages: M5WorkerRequest[] = [];
  private readonly messageListeners: MessageListener[] = [];
  private readonly errorListeners: ErrorListener[] = [];
  terminated = false;

  postMessage(message: M5WorkerRequest): void {
    this.messages.push(message);
  }

  addEventListener(type: 'message', listener: MessageListener): void;
  addEventListener(type: 'error', listener: ErrorListener): void;
  addEventListener(type: string, listener: (event: never) => void): void {
    if (type === 'message') this.messageListeners.push(listener as unknown as MessageListener);
    else if (type === 'error') this.errorListeners.push(listener as unknown as ErrorListener);
  }

  removeEventListener(type: 'message', listener: MessageListener): void;
  removeEventListener(type: 'error', listener: ErrorListener): void;
  removeEventListener(type: string, listener: (event: never) => void): void {
    if (type === 'message') {
      const index = this.messageListeners.indexOf(listener as unknown as MessageListener);
      if (index >= 0) this.messageListeners.splice(index, 1);
    } else if (type === 'error') {
      const index = this.errorListeners.indexOf(listener as unknown as ErrorListener);
      if (index >= 0) this.errorListeners.splice(index, 1);
    }
  }

  terminate(): void {
    this.terminated = true;
  }

  listenerCounts(): { message: number; error: number } {
    return { message: this.messageListeners.length, error: this.errorListeners.length };
  }

  emit(message: M5WorkerResponse | M5WorkerProgressMessage): void {
    for (const listener of [...this.messageListeners]) {
      listener({ data: message } as MessageEvent<M5WorkerResponse | M5WorkerProgressMessage>);
    }
  }

  emitError(message: string): void {
    for (const listener of [...this.errorListeners]) {
      listener({ message } as ErrorEvent);
    }
  }
}

function clientOn(worker: FakeWorker): M5EngineClient {
  return new M5EngineClient(worker as unknown as Worker);
}

const SANDBOX_COMMAND = {
  commandId: 'cmd-client-sandbox',
  actorId: 'actor_test',
  expectedRevision: 0,
  kind: 'set_sandbox_settings',
  payload: { actingCharacterId: 'actor_test', lifespanScaleBp: 2_500 },
} as unknown as M5NonAdvanceCommand;

const ADVANCE_COMMAND = {
  commandId: 'cmd-client-advance',
  actorId: 'actor_test',
  expectedRevision: 0,
  kind: 'advance',
  payload: { months: 2, interruptionPolicy: 'none' },
} as unknown as M5AdvanceCommand;

describe('M5 engine worker client', () => {
  it('posts strict typed operations and routes responses by request id', async () => {
    const worker = new FakeWorker();
    const client = clientOn(worker);
    const created = client.create('client-seed');
    expect(worker.messages[0]).toEqual({
      requestId: 'm5-1',
      operation: { type: 'create', seed: 'client-seed' },
    });
    worker.emit({
      requestId: 'm5-1',
      ok: true,
      value: { worldId: 'world_abcdefabcdef', revision: 0 },
    });
    await expect(created).resolves.toEqual({ worldId: 'world_abcdefabcdef', revision: 0 });

    const queried = client.query({ kind: 'recent_events', payload: { limit: 5 } });
    expect(worker.messages[1]).toEqual({
      requestId: 'm5-2',
      operation: { type: 'query', query: { kind: 'recent_events', payload: { limit: 5 } } },
    });
    worker.emit({ requestId: 'm5-2', ok: true, value: { kind: 'recent_events', value: [] } });
    await expect(queried).resolves.toEqual({ kind: 'recent_events', value: [] });

    const saved = client.save();
    expect(worker.messages[2]).toEqual({ requestId: 'm5-3', operation: { type: 'save' } });
    worker.emit({ requestId: 'm5-3', ok: true, value: { worldId: 'world_abcdefabcdef', revision: 0 } });
    await expect(saved).resolves.toMatchObject({ revision: 0 });
    client.close();
  });

  it('posts an optional starting profession on create and rejects invalid ids before posting', async () => {
    const worker = new FakeWorker();
    const client = clientOn(worker);
    const professionIds = [
      'shinobi-m5:profession-1',
      'shinobi-m5:profession-2',
      'shinobi-m5:profession-3',
      'shinobi-m5:profession-4',
    ];
    for (const [index, professionId] of professionIds.entries()) {
      const created = client.create(`client-seed-${index}`, professionId);
      expect(worker.messages[index]).toEqual({
        requestId: `m5-${index + 1}`,
        operation: { type: 'create', seed: `client-seed-${index}`, professionId },
      });
      worker.emit({
        requestId: `m5-${index + 1}`,
        ok: true,
        value: { worldId: `world_${String(index).repeat(12)}`, revision: 0 },
      });
      await expect(created).resolves.toMatchObject({ revision: 0 });
    }
    const explicitNull = client.create('client-seed-null', null);
    expect(worker.messages[4]).toEqual({
      requestId: 'm5-5',
      operation: { type: 'create', seed: 'client-seed-null', professionId: null },
    });
    worker.emit({ requestId: 'm5-5', ok: true, value: { worldId: 'world_ffffffffffff', revision: 0 } });
    await expect(explicitNull).resolves.toMatchObject({ revision: 0 });

    await expect(client.create('client-seed-invalid', 'shinobi-m5:profession-9')).rejects.toMatchObject({
      name: 'M5WorkerError',
      code: 'PROTOCOL_ERROR',
    });
    await expect(client.create('client-seed-invalid-type', 42 as unknown as string)).rejects.toMatchObject({
      name: 'M5WorkerError',
      code: 'PROTOCOL_ERROR',
    });
    expect(worker.messages).toHaveLength(5);
    client.close();
  });

  it('routes advance progress messages to the matching pending request', async () => {
    const worker = new FakeWorker();
    const client = clientOn(worker);
    const progress: M5AdvanceProgress[] = [];
    const advanced = client.advance(ADVANCE_COMMAND, (entry) => progress.push(entry));
    expect(worker.messages[0]).toEqual({
      requestId: 'm5-1',
      operation: { type: 'advance', command: ADVANCE_COMMAND },
    });

    worker.emit({ requestId: 'unknown', progress: { completedMonths: 9, totalMonths: 9, revision: 9, monthIndex: 9 } });
    worker.emit({ requestId: 'm5-1', progress: { completedMonths: 1, totalMonths: 2, revision: 1, monthIndex: 1 } });
    worker.emit({ requestId: 'm5-1', progress: { completedMonths: 2, totalMonths: 2, revision: 2, monthIndex: 2 } });
    worker.emit({
      requestId: 'm5-1',
      ok: true,
      value: {
        status: 'applied',
        commandId: 'cmd-client-advance',
        revision: 2,
        duplicate: false,
        events: [],
      },
    });
    await expect(advanced).resolves.toMatchObject({ status: 'applied', revision: 2 });
    expect(progress).toEqual([
      { completedMonths: 1, totalMonths: 2, revision: 1, monthIndex: 1 },
      { completedMonths: 2, totalMonths: 2, revision: 2, monthIndex: 2 },
    ]);
    client.close();
  });

  it('rejects with typed worker error codes and posts ordinary commands and cancels', async () => {
    const worker = new FakeWorker();
    const client = clientOn(worker);

    const exported = client.exportPortable('world_abcdefabcdef');
    expect(worker.messages[0]).toEqual({
      requestId: 'm5-1',
      operation: { type: 'export', worldId: 'world_abcdefabcdef' },
    });
    worker.emit({
      requestId: 'm5-1',
      ok: false,
      error: { code: 'EXPORT_TOO_LARGE', message: 'Portable save is larger than the export limit' },
    });
    await expect(exported).rejects.toBeInstanceOf(M5WorkerError);
    await expect(exported).rejects.toMatchObject({
      name: 'M5WorkerError',
      code: 'EXPORT_TOO_LARGE',
      message: 'Portable save is larger than the export limit',
    });

    const commanded = client.command(SANDBOX_COMMAND);
    expect(worker.messages[1]).toEqual({
      requestId: 'm5-2',
      operation: { type: 'command', command: SANDBOX_COMMAND },
    });
    worker.emit({
      requestId: 'm5-2',
      ok: true,
      value: { status: 'applied', commandId: 'cmd-client-sandbox', revision: 1, duplicate: false, events: [] },
    });
    await expect(commanded).resolves.toMatchObject({ status: 'applied', revision: 1 });

    const cancelled = client.cancel('cmd-client-advance');
    expect(worker.messages[2]).toEqual({
      requestId: 'm5-3',
      operation: { type: 'cancel', commandId: 'cmd-client-advance' },
    });
    worker.emit({ requestId: 'm5-3', ok: true, value: true });
    await expect(cancelled).resolves.toBe(true);
    client.close();
  });

  it('rejects pending work with typed codes on worker errors and dispose', async () => {
    const worker = new FakeWorker();
    const client = clientOn(worker);
    const first = client.load('world_abcdefabcdef');
    const second = client.query({ kind: 'world_summary' });
    worker.emitError('M5 worker exploded');
    const settled = await Promise.allSettled([first, second]);
    expect(settled.every((entry) => entry.status === 'rejected')).toBe(true);
    for (const entry of settled) {
      if (entry.status === 'rejected') {
        expect(entry.reason).toBeInstanceOf(M5WorkerError);
        expect((entry.reason as M5WorkerError).code).toBe('WORKER_FAILED');
        expect(String(entry.reason)).toContain('M5 worker exploded');
      }
    }

    const pending = client.query({ kind: 'world_summary' });
    client.close();
    expect(worker.terminated).toBe(true);
    await expect(pending).rejects.toMatchObject({
      name: 'M5WorkerError',
      code: 'CLIENT_CLOSED',
    });
    expect(worker.listenerCounts()).toEqual({ message: 0, error: 0 });
  });
});
