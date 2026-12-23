import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { M8EngineClient, M8WorkerError, createM8EngineClient } from '../../src/workers/m8EngineClient';
import type {
  M8AdvanceCommand,
  M8AdvanceProgress,
  M8EngineQuery,
  M8ExportResult,
  M8NonAdvanceCommand,
  M8WorkerProgressMessage,
  M8WorkerRequest,
  M8WorkerResponse,
} from '../../src/workers/m8Protocol';

type MessageListener = (event: MessageEvent<M8WorkerResponse | M8WorkerProgressMessage>) => void;
type ErrorListener = (event: ErrorEvent) => void;

class FakeWorker {
  readonly messages: M8WorkerRequest[] = [];
  private readonly messageListeners: MessageListener[] = [];
  private readonly errorListeners: ErrorListener[] = [];
  terminated = false;

  postMessage(message: M8WorkerRequest): void {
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

  emit(message: M8WorkerResponse | M8WorkerProgressMessage): void {
    for (const listener of [...this.messageListeners]) {
      listener({ data: message } as MessageEvent<M8WorkerResponse | M8WorkerProgressMessage>);
    }
  }

  emitError(message: string): void {
    for (const listener of [...this.errorListeners]) {
      listener({ message } as ErrorEvent);
    }
  }
}

function clientOn(worker: FakeWorker): M8EngineClient {
  return new M8EngineClient(worker as unknown as Worker);
}

const SELECT_COMMAND = {
  kind: 'select_start_character',
  commandId: 'cmd-client-select',
  actorId: 'player',
  characterId: 'character_000002',
} as unknown as M8NonAdvanceCommand;

const ADVANCE_COMMAND = {
  commandId: 'cmd-client-advance',
  actorId: 'character_000001',
  expectedRevision: 0,
  kind: 'advance',
  payload: { months: 2, interruptionPolicy: 'none' },
} as unknown as M8AdvanceCommand;

const EXPORT_RESULT: M8ExportResult = {
  fileName: '主线-m0-r0.shinobi.gz',
  encoding: 'gzip',
  base64: 'AA==',
  sha256: `sha256:${'a'.repeat(64)}`,
  byteLength: 1,
};

describe('M8 engine worker client', () => {
  it('posts strict typed operations for create, load, save, export, import and commands', async () => {
    const worker = new FakeWorker();
    const client = clientOn(worker);

    const created = client.create('client-seed');
    expect(worker.messages[0]).toEqual({
      requestId: 'm8-1',
      operation: { type: 'create', seed: 'client-seed' },
    });
    worker.emit({
      requestId: 'm8-1',
      ok: true,
      value: { worldId: 'world_abcdefabcdef', revision: 0, schemaVersion: 10, engineVersion: '0.10.0' },
    });
    await expect(created).resolves.toMatchObject({ worldId: 'world_abcdefabcdef', schemaVersion: 10 });

    const historical = client.create('client-seed-hist', 'shinobi-m5:profession-1', 60, undefined, 'cmd-create-1');
    expect(worker.messages[1]).toEqual({
      requestId: 'm8-2',
      operation: {
        type: 'create',
        seed: 'client-seed-hist',
        professionId: 'shinobi-m5:profession-1',
        historicalStartMonths: 60,
        commandId: 'cmd-create-1',
      },
    });
    worker.emit({
      requestId: 'm8-2',
      ok: true,
      value: { status: 'cancelled', monthsCompleted: 3, totalMonths: 60 },
    });
    await expect(historical).resolves.toEqual({ status: 'cancelled', monthsCompleted: 3, totalMonths: 60 });

    const loaded = client.load('world_abcdefabcdef', 'main');
    expect(worker.messages[2]).toEqual({
      requestId: 'm8-3',
      operation: { type: 'load', worldId: 'world_abcdefabcdef', branchId: 'main' },
    });
    worker.emit({
      requestId: 'm8-3',
      ok: true,
      value: { worldId: 'world_abcdefabcdef', revision: 0, schemaVersion: 10, engineVersion: '0.10.0' },
    });
    await expect(loaded).resolves.toMatchObject({ revision: 0 });

    const saved = client.save();
    expect(worker.messages[3]).toEqual({ requestId: 'm8-4', operation: { type: 'save' } });
    worker.emit({
      requestId: 'm8-4',
      ok: true,
      value: {
        worldId: 'world_abcdefabcdef',
        branchId: 'main',
        worldKey: 'world_abcdefabcdef#main',
        revision: 0,
        checksum: `sha256:${'b'.repeat(64)}`,
        savedAtEpochMs: 1,
        checkpointCreated: false,
      },
    });
    await expect(saved).resolves.toMatchObject({ revision: 0 });

    const exported = client.exportPortable('world_abcdefabcdef', 'main');
    expect(worker.messages[4]).toEqual({
      requestId: 'm8-5',
      operation: { type: 'export', worldId: 'world_abcdefabcdef', branchId: 'main' },
    });
    worker.emit({ requestId: 'm8-5', ok: true, value: EXPORT_RESULT });
    await expect(exported).resolves.toEqual(EXPORT_RESULT);

    const imported = client.importPortable('AA==');
    expect(worker.messages[5]).toEqual({
      requestId: 'm8-6',
      operation: { type: 'importPortable', base64: 'AA==' },
    });
    worker.emit({
      requestId: 'm8-6',
      ok: true,
      value: { worldId: 'world_abcdefabcdef', revision: 0 },
    });
    await expect(imported).resolves.toMatchObject({ worldId: 'world_abcdefabcdef' });

    const commanded = client.command(SELECT_COMMAND);
    expect(worker.messages[6]).toEqual({
      requestId: 'm8-7',
      operation: { type: 'command', command: SELECT_COMMAND },
    });
    worker.emit({
      requestId: 'm8-7',
      ok: true,
      value: { status: 'applied', commandId: 'cmd-client-select', revision: 1, duplicate: false, events: [] },
    });
    await expect(commanded).resolves.toMatchObject({ status: 'applied', revision: 1 });

    const listed = client.listStored();
    expect(worker.messages[7]).toEqual({ requestId: 'm8-8', operation: { type: 'listStored' } });
    worker.emit({ requestId: 'm8-8', ok: true, value: [] });
    await expect(listed).resolves.toEqual([]);
    client.close();
  });

  it('exposes all nine read-only queries with strict shapes', async () => {
    const worker = new FakeWorker();
    const client = clientOn(worker);
    const queries: M8EngineQuery[] = [
      { kind: 'list_ruins' },
      { kind: 'list_artifacts' },
      { kind: 'list_creatures' },
      { kind: 'list_pacts' },
      { kind: 'list_realms' },
      { kind: 'list_breakthroughs' },
      { kind: 'legends_overview' },
      { kind: 'legends_list', payload: { kind: 'person', page: 0 } },
      { kind: 'legends_entry', payload: { entryId: 'person-character_000001' } },
    ];
    for (const [index, query] of queries.entries()) {
      const pending = client.query(query);
      expect(worker.messages[index]).toEqual({
        requestId: `m8-${index + 1}`,
        operation: { type: 'query', query },
      });
      worker.emit({ requestId: `m8-${index + 1}`, ok: true, value: { kind: query.kind, value: [] } });
      await expect(pending).resolves.toEqual({ kind: query.kind, value: [] });
    }
    await expect(client.query({ kind: 'list_nations' } as unknown as M8EngineQuery))
      .rejects.toMatchObject({ name: 'M8WorkerError', code: 'PROTOCOL_ERROR' });
    await expect(client.query({ kind: 'legends_list', payload: { kind: 'person' } } as unknown as M8EngineQuery))
      .rejects.toMatchObject({ name: 'M8WorkerError', code: 'PROTOCOL_ERROR' });
    await expect(client.create('seed', undefined, 30 as never))
      .rejects.toMatchObject({ name: 'M8WorkerError', code: 'PROTOCOL_ERROR' });
    expect(worker.messages).toHaveLength(queries.length);
    client.close();
  });

  it('posts snapshot and branch operations with explicit worldId + branchId scope', async () => {
    const worker = new FakeWorker();
    const client = clientOn(worker);
    const calls: Array<{ readonly request: () => Promise<unknown>; readonly operation: unknown }> = [
      {
        request: () => client.createSnapshot({ worldId: 'world_1', branchId: 'main', label: 'S1' }),
        operation: { type: 'createSnapshot', worldId: 'world_1', branchId: 'main', label: 'S1' },
      },
      {
        request: () => client.listSnapshots({ worldId: 'world_1', branchId: 'main' }),
        operation: { type: 'listSnapshots', worldId: 'world_1', branchId: 'main' },
      },
      {
        request: () => client.deleteSnapshot({ worldId: 'world_1', branchId: 'main', snapshotId: 'snapshot_1' }),
        operation: { type: 'deleteSnapshot', worldId: 'world_1', branchId: 'main', snapshotId: 'snapshot_1' },
      },
      {
        request: () => client.restoreSnapshot({ worldId: 'world_1', branchId: 'main', snapshotId: 'snapshot_1', label: 'R1' }),
        operation: { type: 'restoreSnapshot', worldId: 'world_1', branchId: 'main', snapshotId: 'snapshot_1', label: 'R1' },
      },
      {
        request: () => client.createBranch({ worldId: 'world_1', branchId: 'main', label: 'Alpha', from: 'head' }),
        operation: { type: 'createBranch', worldId: 'world_1', branchId: 'main', label: 'Alpha', from: 'head' },
      },
      {
        request: () => client.listBranches('world_1'),
        operation: { type: 'listBranches', worldId: 'world_1' },
      },
      {
        request: () => client.renameBranch({ worldId: 'world_1', branchId: 'main', label: '主线 2' }),
        operation: { type: 'renameBranch', worldId: 'world_1', branchId: 'main', label: '主线 2' },
      },
      {
        request: () => client.deleteBranch({ worldId: 'world_1', branchId: 'branch_1' }),
        operation: { type: 'deleteBranch', worldId: 'world_1', branchId: 'branch_1' },
      },
    ];
    for (const [index, call] of calls.entries()) {
      const pending = call.request();
      expect(worker.messages[index]).toEqual({
        requestId: `m8-${index + 1}`,
        operation: call.operation,
      });
      worker.emit({ requestId: `m8-${index + 1}`, ok: true, value: true });
      await expect(pending).resolves.toBe(true);
    }
    client.close();
  });

  it('routes create and advance progress messages and typed worker errors', async () => {
    const worker = new FakeWorker();
    const client = clientOn(worker);
    const progress: M8AdvanceProgress[] = [];
    const created = client.create('client-seed-progress', undefined, 60, (entry) => progress.push(entry), 'cmd-create');
    expect(worker.messages[0]).toEqual({
      requestId: 'm8-1',
      operation: { type: 'create', seed: 'client-seed-progress', historicalStartMonths: 60, commandId: 'cmd-create' },
    });
    worker.emit({ requestId: 'm8-1', progress: { completedMonths: 1, totalMonths: 60, revision: 1, monthIndex: 1 } });
    worker.emit({ requestId: 'm8-1', progress: { completedMonths: 2, totalMonths: 60, revision: 2, monthIndex: 2 } });
    worker.emit({ requestId: 'unknown', progress: { completedMonths: 9, totalMonths: 9, revision: 9, monthIndex: 9 } });
    worker.emit({ requestId: 'm8-1', ok: true, value: { worldId: 'world_1', revision: 2 } });
    await expect(created).resolves.toMatchObject({ revision: 2 });
    expect(progress).toEqual([
      { completedMonths: 1, totalMonths: 60, revision: 1, monthIndex: 1 },
      { completedMonths: 2, totalMonths: 60, revision: 2, monthIndex: 2 },
    ]);

    const advanceProgress: M8AdvanceProgress[] = [];
    const advanced = client.advance(ADVANCE_COMMAND, (entry) => advanceProgress.push(entry));
    expect(worker.messages[1]).toEqual({
      requestId: 'm8-2',
      operation: { type: 'advance', command: ADVANCE_COMMAND },
    });
    worker.emit({ requestId: 'm8-2', progress: { completedMonths: 1, totalMonths: 2, revision: 1, monthIndex: 1 } });
    worker.emit({
      requestId: 'm8-2',
      ok: true,
      value: { status: 'cancelled', commandId: 'cmd-client-advance', revision: 1, monthsCompleted: 1, monthsRequested: 2 },
    });
    await expect(advanced).resolves.toMatchObject({ status: 'cancelled', monthsCompleted: 1 });
    expect(advanceProgress).toEqual([{ completedMonths: 1, totalMonths: 2, revision: 1, monthIndex: 1 }]);

    const exported = client.exportPortable('world_1', 'main');
    worker.emit({
      requestId: 'm8-3',
      ok: false,
      error: { code: 'EXPORT_TOO_LARGE', message: 'Portable archive is too large' },
    });
    await expect(exported).rejects.toBeInstanceOf(M8WorkerError);
    await expect(exported).rejects.toMatchObject({
      name: 'M8WorkerError',
      code: 'EXPORT_TOO_LARGE',
      message: 'Portable archive is too large',
    });

    const cancelled = client.cancel('cmd-client-advance');
    expect(worker.messages[3]).toEqual({
      requestId: 'm8-4',
      operation: { type: 'cancel', commandId: 'cmd-client-advance' },
    });
    worker.emit({ requestId: 'm8-4', ok: true, value: true });
    await expect(cancelled).resolves.toBe(true);

    const migrated = client.migrateStored('world_m7');
    expect(worker.messages[4]).toEqual({
      requestId: 'm8-5',
      operation: { type: 'migrateStored', sourceWorldId: 'world_m7' },
    });
    worker.emit({ requestId: 'm8-5', ok: true, value: { worldId: 'world_2', revision: 0 } });
    await expect(migrated).resolves.toMatchObject({ worldId: 'world_2' });
    client.close();
  });

  it('creates a client around an injected worker through the factory and cleans up on close', async () => {
    const worker = new FakeWorker();
    const client = createM8EngineClient(worker as unknown as Worker);
    const listed = client.listStored();
    expect(worker.messages[0]).toEqual({ requestId: 'm8-1', operation: { type: 'listStored' } });
    worker.emit({ requestId: 'm8-1', ok: true, value: [] });
    await expect(listed).resolves.toEqual([]);

    const pending = client.load('world_1', 'main');
    worker.emitError('M8 worker exploded');
    await expect(pending).rejects.toMatchObject({
      name: 'M8WorkerError',
      code: 'WORKER_FAILED',
      message: 'M8 worker exploded',
    });
    const again = client.load('world_1', 'main');
    client.close();
    expect(worker.terminated).toBe(true);
    await expect(again).rejects.toMatchObject({ name: 'M8WorkerError', code: 'CLIENT_CLOSED' });
    expect(worker.listenerCounts()).toEqual({ message: 0, error: 0 });
  });
});

describe('[M8-C6] default M8 worker wiring', () => {
  it('default worker URL resolves to an existing m8EngineWorker module', () => {
    const workersDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/workers');
    const source = readFileSync(path.join(workersDir, 'm8EngineClient.ts'), 'utf8');
    const match = /new\s+Worker\s*\(\s*new\s+URL\s*\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url\s*\)/.exec(source);
    expect(match).not.toBeNull();
    const specifier = match?.[1] ?? '';
    expect(specifier).toMatch(/^\.\/[^/]+\.ts$/);
    const target = path.resolve(workersDir, specifier);
    expect(path.basename(target)).toBe('m8EngineWorker.ts');
    expect(existsSync(target)).toBe(true);
    const workerSource = readFileSync(target, 'utf8');
    expect(workerSource).toContain('M8EngineService');
    expect(workerSource).toContain('m8WorkerRequestSchema');
  });
});
