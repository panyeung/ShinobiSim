import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { M7EngineClient, M7WorkerError, createM7EngineClient } from '../../src/workers/m7EngineClient';
import type {
  M7AdvanceCommand,
  M7AdvanceProgress,
  M7EngineQuery,
  M7NonAdvanceCommand,
  M7WorkerProgressMessage,
  M7WorkerRequest,
  M7WorkerResponse,
} from '../../src/workers/m7Protocol';

type MessageListener = (event: MessageEvent<M7WorkerResponse | M7WorkerProgressMessage>) => void;
type ErrorListener = (event: ErrorEvent) => void;

class FakeWorker {
  readonly messages: M7WorkerRequest[] = [];
  private readonly messageListeners: MessageListener[] = [];
  private readonly errorListeners: ErrorListener[] = [];
  terminated = false;

  postMessage(message: M7WorkerRequest): void {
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

  emit(message: M7WorkerResponse | M7WorkerProgressMessage): void {
    for (const listener of [...this.messageListeners]) {
      listener({ data: message } as MessageEvent<M7WorkerResponse | M7WorkerProgressMessage>);
    }
  }

  emitError(message: string): void {
    for (const listener of [...this.errorListeners]) {
      listener({ message } as ErrorEvent);
    }
  }
}

function clientOn(worker: FakeWorker): M7EngineClient {
  return new M7EngineClient(worker as unknown as Worker);
}

const EXPLORE_COMMAND = {
  commandId: 'cmd-client-explore',
  actorId: 'character_000001',
  expectedRevision: 0,
  kind: 'explore_ruin',
  payload: {
    actingCharacterId: 'character_000001',
    ruinId: 'ruin_000001',
    approach: 'cautious',
  },
} as unknown as M7NonAdvanceCommand;

const ADVANCE_COMMAND = {
  commandId: 'cmd-client-advance',
  actorId: 'character_000001',
  expectedRevision: 0,
  kind: 'advance',
  payload: { months: 2, interruptionPolicy: 'none' },
} as unknown as M7AdvanceCommand;

describe('M7 engine worker client', () => {
  it('posts strict typed operations and routes responses by request id', async () => {
    const worker = new FakeWorker();
    const client = clientOn(worker);
    const created = client.create('client-seed');
    expect(worker.messages[0]).toEqual({
      requestId: 'm7-1',
      operation: { type: 'create', seed: 'client-seed' },
    });
    worker.emit({
      requestId: 'm7-1',
      ok: true,
      value: { worldId: 'world_abcdefabcdef', revision: 0, schemaVersion: 9, engineVersion: '0.9.0' },
    });
    await expect(created).resolves.toMatchObject({ worldId: 'world_abcdefabcdef', schemaVersion: 9 });

    const query: M7EngineQuery = { kind: 'list_ruins' };
    const queried = client.query(query);
    expect(worker.messages[1]).toEqual({
      requestId: 'm7-2',
      operation: { type: 'query', query: { kind: 'list_ruins' } },
    });
    worker.emit({ requestId: 'm7-2', ok: true, value: { kind: 'list_ruins', value: [] } });
    await expect(queried).resolves.toEqual({ kind: 'list_ruins', value: [] });

    const saved = client.save();
    expect(worker.messages[2]).toEqual({ requestId: 'm7-3', operation: { type: 'save' } });
    worker.emit({ requestId: 'm7-3', ok: true, value: { worldId: 'world_abcdefabcdef', revision: 0 } });
    await expect(saved).resolves.toMatchObject({ revision: 0 });
    client.close();
  });

  it('exposes all six M7 read-only queries with strict payload-free shapes', async () => {
    const worker = new FakeWorker();
    const client = clientOn(worker);
    const queries: M7EngineQuery[] = [
      { kind: 'list_ruins' },
      { kind: 'list_artifacts' },
      { kind: 'list_creatures' },
      { kind: 'list_pacts' },
      { kind: 'list_realms' },
      { kind: 'list_breakthroughs' },
    ];
    for (const [index, query] of queries.entries()) {
      const pending = client.query(query);
      expect(worker.messages[index]).toEqual({
        requestId: `m7-${index + 1}`,
        operation: { type: 'query', query },
      });
      worker.emit({ requestId: `m7-${index + 1}`, ok: true, value: { kind: query.kind, value: [] } });
      await expect(pending).resolves.toEqual({ kind: query.kind, value: [] });
    }

    await expect(client.query({ kind: 'list_ruins', payload: {} } as unknown as M7EngineQuery))
      .rejects.toMatchObject({ name: 'M7WorkerError', code: 'PROTOCOL_ERROR' });
    await expect(client.query({ kind: 'list_nations' } as unknown as M7EngineQuery))
      .rejects.toMatchObject({ name: 'M7WorkerError', code: 'PROTOCOL_ERROR' });
    expect(worker.messages).toHaveLength(6);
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
        requestId: `m7-${index + 1}`,
        operation: { type: 'create', seed: `client-seed-${index}`, professionId },
      });
      worker.emit({
        requestId: `m7-${index + 1}`,
        ok: true,
        value: { worldId: `world_${String(index).repeat(12)}`, revision: 0 },
      });
      await expect(created).resolves.toMatchObject({ revision: 0 });
    }
    const explicitNull = client.create('client-seed-null', null);
    expect(worker.messages[4]).toEqual({
      requestId: 'm7-5',
      operation: { type: 'create', seed: 'client-seed-null', professionId: null },
    });
    worker.emit({ requestId: 'm7-5', ok: true, value: { worldId: 'world_ffffffffffff', revision: 0 } });
    await expect(explicitNull).resolves.toMatchObject({ revision: 0 });

    await expect(client.create('client-seed-invalid', 'shinobi-m5:profession-9')).rejects.toMatchObject({
      name: 'M7WorkerError',
      code: 'PROTOCOL_ERROR',
    });
    await expect(client.create('client-seed-invalid-type', 42 as unknown as string)).rejects.toMatchObject({
      name: 'M7WorkerError',
      code: 'PROTOCOL_ERROR',
    });
    expect(worker.messages).toHaveLength(5);
    client.close();
  });

  it('routes advance progress messages to the matching pending request', async () => {
    const worker = new FakeWorker();
    const client = clientOn(worker);
    const progress: M7AdvanceProgress[] = [];
    const advanced = client.advance(ADVANCE_COMMAND, (entry) => progress.push(entry));
    expect(worker.messages[0]).toEqual({
      requestId: 'm7-1',
      operation: { type: 'advance', command: ADVANCE_COMMAND },
    });

    worker.emit({ requestId: 'unknown', progress: { completedMonths: 9, totalMonths: 9, revision: 9, monthIndex: 9 } });
    worker.emit({ requestId: 'm7-1', progress: { completedMonths: 1, totalMonths: 2, revision: 1, monthIndex: 1 } });
    worker.emit({ requestId: 'm7-1', progress: { completedMonths: 2, totalMonths: 2, revision: 2, monthIndex: 2 } });
    worker.emit({
      requestId: 'm7-1',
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

  it('rejects with typed worker error codes and posts ordinary commands, cancels, migrations and imports', async () => {
    const worker = new FakeWorker();
    const client = clientOn(worker);

    const exported = client.exportPortable('world_abcdefabcdef');
    expect(worker.messages[0]).toEqual({
      requestId: 'm7-1',
      operation: { type: 'export', worldId: 'world_abcdefabcdef' },
    });
    worker.emit({
      requestId: 'm7-1',
      ok: false,
      error: { code: 'EXPORT_TOO_LARGE', message: 'Portable save is larger than the export limit' },
    });
    await expect(exported).rejects.toBeInstanceOf(M7WorkerError);
    await expect(exported).rejects.toMatchObject({
      name: 'M7WorkerError',
      code: 'EXPORT_TOO_LARGE',
      message: 'Portable save is larger than the export limit',
    });

    const commanded = client.command(EXPLORE_COMMAND);
    expect(worker.messages[1]).toEqual({
      requestId: 'm7-2',
      operation: { type: 'command', command: EXPLORE_COMMAND },
    });
    worker.emit({
      requestId: 'm7-2',
      ok: true,
      value: { status: 'applied', commandId: 'cmd-client-explore', revision: 1, duplicate: false, events: [] },
    });
    await expect(commanded).resolves.toMatchObject({ status: 'applied', revision: 1 });

    const cancelled = client.cancel('cmd-client-advance');
    expect(worker.messages[2]).toEqual({
      requestId: 'm7-3',
      operation: { type: 'cancel', commandId: 'cmd-client-advance' },
    });
    worker.emit({ requestId: 'm7-3', ok: true, value: true });
    await expect(cancelled).resolves.toBe(true);

    const migrated = client.migrateStored('m6-world');
    expect(worker.messages[3]).toEqual({
      requestId: 'm7-4',
      operation: { type: 'migrateStored', sourceWorldId: 'm6-world' },
    });
    worker.emit({ requestId: 'm7-4', ok: true, value: { worldId: 'world_000000000001', revision: 0 } });
    await expect(migrated).resolves.toMatchObject({ revision: 0 });

    const imported = client.importPortable('{"format":"x"}');
    expect(worker.messages[4]).toEqual({
      requestId: 'm7-5',
      operation: { type: 'importPortable', text: '{"format":"x"}' },
    });
    worker.emit({ requestId: 'm7-5', ok: true, value: { worldId: 'world_000000000002', revision: 0 } });
    await expect(imported).resolves.toMatchObject({ revision: 0 });
    client.close();
  });

  it('creates a client around an injected worker through the factory', async () => {
    const worker = new FakeWorker();
    const client = createM7EngineClient(worker as unknown as Worker);
    const listed = client.listStored();
    expect(worker.messages[0]).toEqual({ requestId: 'm7-1', operation: { type: 'listStored' } });
    worker.emit({ requestId: 'm7-1', ok: true, value: [] });
    await expect(listed).resolves.toEqual([]);
    client.close();
  });

  it('rejects pending work with typed codes on worker errors and dispose', async () => {
    const worker = new FakeWorker();
    const client = clientOn(worker);
    const first = client.load('world_abcdefabcdef');
    const second = client.query({ kind: 'list_pacts' });
    worker.emitError('M7 worker exploded');
    const settled = await Promise.allSettled([first, second]);
    expect(settled.every((entry) => entry.status === 'rejected')).toBe(true);
    for (const entry of settled) {
      if (entry.status === 'rejected') {
        expect(entry.reason).toBeInstanceOf(M7WorkerError);
        expect((entry.reason as M7WorkerError).code).toBe('WORKER_FAILED');
        expect(String(entry.reason)).toContain('M7 worker exploded');
      }
    }

    const pending = client.query({ kind: 'list_realms' });
    client.close();
    expect(worker.terminated).toBe(true);
    await expect(pending).rejects.toMatchObject({
      name: 'M7WorkerError',
      code: 'CLIENT_CLOSED',
    });
    expect(worker.listenerCounts()).toEqual({ message: 0, error: 0 });
  });
});

describe('[M7-C11] default M7 worker wiring', () => {
  it('default worker URL resolves to an existing worker module', () => {
    const workersDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/workers');
    const source = readFileSync(path.join(workersDir, 'm7EngineClient.ts'), 'utf8');
    const match = /new\s+Worker\s*\(\s*new\s+URL\s*\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url\s*\)/.exec(source);
    expect(match).not.toBeNull();
    const specifier = match?.[1] ?? '';
    expect(specifier).toMatch(/^\.\/[^/]+\.ts$/);
    const target = path.resolve(workersDir, specifier);
    expect(path.basename(target)).toBe('m7EngineWorker.ts');
    expect(existsSync(target)).toBe(true);
  });
});
