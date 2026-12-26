import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { M9EngineClient, M9WorkerError, createM9EngineClient } from '../../src/workers/m9EngineClient';
import type {
  M9AdvanceCommand,
  M9AdvanceProgress,
  M9EngineQuery,
  M9ExportResult,
  M9ModListItem,
  M9NonAdvanceCommand,
  M9WorkerProgressMessage,
  M9WorkerRequest,
  M9WorkerResponse,
} from '../../src/workers/m9Protocol';
import type { M9BranchRecord, M9ModExport, M9ModRecord, M9ScenarioListItem } from '../../src/persistence/m9Store';

type MessageListener = (event: MessageEvent<M9WorkerResponse | M9WorkerProgressMessage>) => void;
type ErrorListener = (event: ErrorEvent) => void;

class FakeWorker {
  readonly messages: M9WorkerRequest[] = [];
  private readonly messageListeners: MessageListener[] = [];
  private readonly errorListeners: ErrorListener[] = [];
  terminated = false;

  postMessage(message: M9WorkerRequest): void {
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

  emit(message: M9WorkerResponse | M9WorkerProgressMessage): void {
    for (const listener of [...this.messageListeners]) {
      listener({ data: message } as MessageEvent<M9WorkerResponse | M9WorkerProgressMessage>);
    }
  }

  emitError(message: string): void {
    for (const listener of [...this.errorListeners]) {
      listener({ message } as ErrorEvent);
    }
  }
}

function clientOn(worker: FakeWorker): M9EngineClient {
  return new M9EngineClient(worker as unknown as Worker);
}

const SELECT_COMMAND = {
  kind: 'select_start_character',
  commandId: 'cmd-client-select',
  actorId: 'player',
  characterId: 'character_000002',
} as unknown as M9NonAdvanceCommand;

const ADVANCE_COMMAND = {
  commandId: 'cmd-client-advance',
  actorId: 'character_000001',
  expectedRevision: 0,
  kind: 'advance',
  payload: { months: 2, interruptionPolicy: 'none' },
} as unknown as M9AdvanceCommand;

const EXPORT_RESULT: M9ExportResult = {
  fileName: '主线-m0-r0.shinobi.gz',
  encoding: 'gzip',
  base64: 'AA==',
  sha256: `sha256:${'a'.repeat(64)}`,
  byteLength: 1,
};

const MOD_RECORD: M9ModRecord = {
  modId: 'm9-fixture-cultivation',
  version: '1.0.0',
  mode: 'total-conversion',
  manifest: {
    id: 'm9-fixture-cultivation',
    version: '1.0.0',
    nameKey: 'm9-fixture-cultivation:name.label',
    descriptionKey: 'm9-fixture-cultivation:description.label',
    mode: 'total-conversion',
    compatibleEngineRange: '>=0.11.0 <0.12.0',
    dependencies: [],
    conflicts: [],
    contentPackIds: ['m9-fixture-cultivation'],
    capabilities: ['scenarios', 'traits'],
    overrides: [],
    files: [],
  },
  packageHash: 'b'.repeat(64),
  packageBytesBase64: 'AA==',
  packageByteLength: 1,
  contentHash: `sha256:${'c'.repeat(64)}`,
  enabled: true,
  installedAtEpochMs: 1_000,
  fileName: 'm9-fixture-cultivation.shinobi-mod.json',
};

const MOD_LIST_ITEM: M9ModListItem = {
  modId: MOD_RECORD.modId,
  version: MOD_RECORD.version,
  mode: MOD_RECORD.mode,
  manifest: MOD_RECORD.manifest,
  packageHash: MOD_RECORD.packageHash,
  packageByteLength: MOD_RECORD.packageByteLength,
  contentHash: MOD_RECORD.contentHash,
  enabled: true,
  installedAtEpochMs: MOD_RECORD.installedAtEpochMs,
  fileName: MOD_RECORD.fileName,
};

const MOD_EXPORT: M9ModExport = {
  fileName: 'm9-fixture-cultivation.shinobi-mod.json',
  base64: 'AA==',
  sha256: 'd'.repeat(64),
  byteLength: 1,
};

describe('M9 engine worker client', () => {
  it('posts strict typed operations for create, scenario create, load, save, export, import, command and listStored', async () => {
    const worker = new FakeWorker();
    const client = clientOn(worker);

    const created = client.create('client-seed');
    expect(worker.messages[0]).toEqual({
      requestId: 'm9-1',
      operation: { type: 'create', seed: 'client-seed' },
    });
    worker.emit({
      requestId: 'm9-1',
      ok: true,
      value: { worldId: 'world_abcdefabcdef', revision: 0, schemaVersion: 11, engineVersion: '0.11.0' },
    });
    await expect(created).resolves.toMatchObject({ worldId: 'world_abcdefabcdef', schemaVersion: 11 });

    const historical = client.create('client-seed-hist', 'shinobi-m5:profession-1', 60, undefined, 'cmd-create-1');
    expect(worker.messages[1]).toEqual({
      requestId: 'm9-2',
      operation: {
        type: 'create',
        seed: 'client-seed-hist',
        professionId: 'shinobi-m5:profession-1',
        historicalStartMonths: 60,
        commandId: 'cmd-create-1',
      },
    });
    worker.emit({
      requestId: 'm9-2',
      ok: true,
      value: { status: 'cancelled', monthsCompleted: 3, totalMonths: 60 },
    });
    await expect(historical).resolves.toEqual({ status: 'cancelled', monthsCompleted: 3, totalMonths: 60 });

    const scenario = client.create(
      'client-seed-scenario',
      undefined,
      undefined,
      undefined,
      undefined,
      'm9-fixture-cultivation:scenario-main',
      ['m9-fixture-cultivation'],
    );
    expect(worker.messages[2]).toEqual({
      requestId: 'm9-3',
      operation: {
        type: 'create',
        seed: 'client-seed-scenario',
        scenarioId: 'm9-fixture-cultivation:scenario-main',
        modIds: ['m9-fixture-cultivation'],
      },
    });
    worker.emit({
      requestId: 'm9-3',
      ok: true,
      value: { worldId: 'world_scenario000001', revision: 0, schemaVersion: 11, engineVersion: '0.11.0' },
    });
    await expect(scenario).resolves.toMatchObject({ worldId: 'world_scenario000001' });

    const loaded = client.load('world_abcdefabcdef', 'main');
    expect(worker.messages[3]).toEqual({
      requestId: 'm9-4',
      operation: { type: 'load', worldId: 'world_abcdefabcdef', branchId: 'main' },
    });
    worker.emit({
      requestId: 'm9-4',
      ok: true,
      value: { worldId: 'world_abcdefabcdef', revision: 0, schemaVersion: 11, engineVersion: '0.11.0' },
    });
    await expect(loaded).resolves.toMatchObject({ revision: 0 });

    const saved = client.save();
    expect(worker.messages[4]).toEqual({ requestId: 'm9-5', operation: { type: 'save' } });
    worker.emit({
      requestId: 'm9-5',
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
    expect(worker.messages[5]).toEqual({
      requestId: 'm9-6',
      operation: { type: 'export', worldId: 'world_abcdefabcdef', branchId: 'main' },
    });
    worker.emit({ requestId: 'm9-6', ok: true, value: EXPORT_RESULT });
    await expect(exported).resolves.toEqual(EXPORT_RESULT);

    const imported = client.importPortable('AA==');
    expect(worker.messages[6]).toEqual({
      requestId: 'm9-7',
      operation: { type: 'importPortable', base64: 'AA==' },
    });
    worker.emit({
      requestId: 'm9-7',
      ok: true,
      value: { worldId: 'world_abcdefabcdef', revision: 0 },
    });
    await expect(imported).resolves.toMatchObject({ worldId: 'world_abcdefabcdef' });

    const commanded = client.command(SELECT_COMMAND);
    expect(worker.messages[7]).toEqual({
      requestId: 'm9-8',
      operation: { type: 'command', command: SELECT_COMMAND },
    });
    worker.emit({
      requestId: 'm9-8',
      ok: true,
      value: { status: 'applied', commandId: 'cmd-client-select', revision: 1, duplicate: false, events: [] },
    });
    await expect(commanded).resolves.toMatchObject({ status: 'applied', revision: 1 });

    const listed = client.listStored();
    expect(worker.messages[8]).toEqual({ requestId: 'm9-9', operation: { type: 'listStored' } });
    worker.emit({ requestId: 'm9-9', ok: true, value: [] });
    await expect(listed).resolves.toEqual([]);
    client.close();
  });

  it('exposes all eleven read-only queries with strict shapes', async () => {
    const worker = new FakeWorker();
    const client = clientOn(worker);
    const queries: M9EngineQuery[] = [
      { kind: 'list_ruins' },
      { kind: 'list_artifacts' },
      { kind: 'list_creatures' },
      { kind: 'list_pacts' },
      { kind: 'list_realms' },
      { kind: 'list_breakthroughs' },
      { kind: 'legends_overview' },
      { kind: 'legends_list', payload: { kind: 'person', page: 0 } },
      { kind: 'legends_entry', payload: { entryId: 'person-character_000001' } },
      { kind: 'rules_overview' },
      { kind: 'character_rules', payload: { characterId: 'character_000001' } },
    ];
    for (const [index, query] of queries.entries()) {
      const pending = client.query(query);
      expect(worker.messages[index]).toEqual({
        requestId: `m9-${index + 1}`,
        operation: { type: 'query', query },
      });
      worker.emit({ requestId: `m9-${index + 1}`, ok: true, value: { kind: query.kind, value: [] } });
      await expect(pending).resolves.toEqual({ kind: query.kind, value: [] });
    }
    await expect(client.query({ kind: 'list_nations' } as unknown as M9EngineQuery))
      .rejects.toMatchObject({ name: 'M9WorkerError', code: 'PROTOCOL_ERROR' });
    await expect(client.query({ kind: 'legends_list', payload: { kind: 'person' } } as unknown as M9EngineQuery))
      .rejects.toMatchObject({ name: 'M9WorkerError', code: 'PROTOCOL_ERROR' });
    await expect(client.query({ kind: 'character_rules' } as unknown as M9EngineQuery))
      .rejects.toMatchObject({ name: 'M9WorkerError', code: 'PROTOCOL_ERROR' });
    await expect(client.create('seed', undefined, 30 as never))
      .rejects.toMatchObject({ name: 'M9WorkerError', code: 'PROTOCOL_ERROR' });
    expect(worker.messages).toHaveLength(queries.length);
    client.close();
  });

  it('posts snapshot and branch operations with explicit worldId + branchId scope', async () => {
    const worker = new FakeWorker();
    const client = clientOn(worker);
    const branch: M9BranchRecord = {
      worldKey: 'world_1#main',
      branchId: 'main',
      worldId: 'world_1',
      parentBranchId: null,
      forkRevision: null,
      forkMonthIndex: null,
      label: '主线',
      createdAtEpochMs: 1,
      createdBy: 'new',
    };
    const calls: Array<{ readonly request: () => Promise<unknown>; readonly operation: unknown; readonly value: unknown }> = [
      {
        request: () => client.createSnapshot({ worldId: 'world_1', branchId: 'main', label: 'S1' }),
        operation: { type: 'createSnapshot', worldId: 'world_1', branchId: 'main', label: 'S1' },
        value: {
          snapshotId: 'snapshot_1', worldKey: 'world_1#main', worldId: 'world_1', branchId: 'main',
          label: 'S1', createdAtEpochMs: 1, revision: 0, monthIndex: 0, stateChecksum: `sha256:${'e'.repeat(64)}`,
        },
      },
      {
        request: () => client.listSnapshots({ worldId: 'world_1', branchId: 'main' }),
        operation: { type: 'listSnapshots', worldId: 'world_1', branchId: 'main' },
        value: [],
      },
      {
        request: () => client.deleteSnapshot({ worldId: 'world_1', branchId: 'main', snapshotId: 'snapshot_1' }),
        operation: { type: 'deleteSnapshot', worldId: 'world_1', branchId: 'main', snapshotId: 'snapshot_1' },
        value: true,
      },
      {
        request: () => client.restoreSnapshot({ worldId: 'world_1', branchId: 'main', snapshotId: 'snapshot_1', label: 'R1' }),
        operation: { type: 'restoreSnapshot', worldId: 'world_1', branchId: 'main', snapshotId: 'snapshot_1', label: 'R1' },
        value: branch,
      },
      {
        request: () => client.createBranch({ worldId: 'world_1', branchId: 'main', label: 'Alpha', from: 'head' }),
        operation: { type: 'createBranch', worldId: 'world_1', branchId: 'main', label: 'Alpha', from: 'head' },
        value: branch,
      },
      {
        request: () => client.listBranches('world_1'),
        operation: { type: 'listBranches', worldId: 'world_1' },
        value: [],
      },
      {
        request: () => client.renameBranch({ worldId: 'world_1', branchId: 'main', label: '主线 2' }),
        operation: { type: 'renameBranch', worldId: 'world_1', branchId: 'main', label: '主线 2' },
        value: { ...branch, label: '主线 2' },
      },
      {
        request: () => client.deleteBranch({ worldId: 'world_1', branchId: 'branch_1' }),
        operation: { type: 'deleteBranch', worldId: 'world_1', branchId: 'branch_1' },
        value: true,
      },
    ];
    for (const [index, call] of calls.entries()) {
      const pending = call.request();
      expect(worker.messages[index]).toEqual({
        requestId: `m9-${index + 1}`,
        operation: call.operation,
      });
      worker.emit({ requestId: `m9-${index + 1}`, ok: true, value: call.value });
      await expect(pending).resolves.toEqual(call.value);
    }
    client.close();
  });

  it('posts the seven M9 mod manager operations and rejects malformed payloads before posting', async () => {
    const worker = new FakeWorker();
    const client = clientOn(worker);
    const validateResult = { ok: true, manifest: MOD_RECORD.manifest, packageHash: MOD_RECORD.packageHash };
    const scenarios: M9ScenarioListItem[] = [{
      scenarioId: 'shinobi-m9:scenario-standard',
      labelKey: 'm9.scenarios.standard.label',
      descriptionKey: 'm9.scenarios.standard.description',
      iconAssetPath: null,
      mode: 'standard',
      modIds: [],
      modClosureReady: true,
      baseRules: 'include',
    }];
    const calls: Array<{ readonly request: () => Promise<unknown>; readonly operation: unknown; readonly value: unknown }> = [
      {
        request: () => client.validateMod('AA=='),
        operation: { type: 'validateMod', base64: 'AA==' },
        value: validateResult,
      },
      {
        request: () => client.installMod('AA==', 'm9-fixture-cultivation.shinobi-mod.json'),
        operation: { type: 'installMod', base64: 'AA==', fileName: 'm9-fixture-cultivation.shinobi-mod.json' },
        value: MOD_RECORD,
      },
      {
        request: () => client.installMod('AA=='),
        operation: { type: 'installMod', base64: 'AA==' },
        value: MOD_RECORD,
      },
      {
        request: () => client.listMods(),
        operation: { type: 'listMods' },
        value: [MOD_LIST_ITEM],
      },
      {
        request: () => client.removeMod('m9-fixture-cultivation'),
        operation: { type: 'removeMod', modId: 'm9-fixture-cultivation' },
        value: true,
      },
      {
        request: () => client.setModEnabled('m9-fixture-cultivation', false),
        operation: { type: 'setModEnabled', modId: 'm9-fixture-cultivation', enabled: false },
        value: { ...MOD_RECORD, enabled: false },
      },
      {
        request: () => client.exportMod('m9-fixture-cultivation'),
        operation: { type: 'exportMod', modId: 'm9-fixture-cultivation' },
        value: MOD_EXPORT,
      },
      {
        request: () => client.listScenarios(),
        operation: { type: 'listScenarios' },
        value: scenarios,
      },
    ];
    for (const [index, call] of calls.entries()) {
      const pending = call.request();
      expect(worker.messages[index]).toEqual({
        requestId: `m9-${index + 1}`,
        operation: call.operation,
      });
      worker.emit({ requestId: `m9-${index + 1}`, ok: true, value: call.value });
      await expect(pending).resolves.toEqual(call.value);
    }
    const posted = worker.messages.length;
    await expect(client.validateMod(undefined as never))
      .rejects.toMatchObject({ name: 'M9WorkerError', code: 'PROTOCOL_ERROR' });
    await expect(client.installMod(undefined as never))
      .rejects.toMatchObject({ name: 'M9WorkerError', code: 'PROTOCOL_ERROR' });
    await expect(client.removeMod('' as never))
      .rejects.toMatchObject({ name: 'M9WorkerError', code: 'PROTOCOL_ERROR' });
    await expect(client.setModEnabled('mod-a', 'yes' as never))
      .rejects.toMatchObject({ name: 'M9WorkerError', code: 'PROTOCOL_ERROR' });
    await expect(client.exportMod('' as never))
      .rejects.toMatchObject({ name: 'M9WorkerError', code: 'PROTOCOL_ERROR' });
    expect(worker.messages).toHaveLength(posted);
    client.close();
  });

  it('routes create and advance progress messages and typed worker errors', async () => {
    const worker = new FakeWorker();
    const client = clientOn(worker);
    const progress: M9AdvanceProgress[] = [];
    const created = client.create('client-seed-progress', undefined, 60, (entry) => progress.push(entry), 'cmd-create');
    expect(worker.messages[0]).toEqual({
      requestId: 'm9-1',
      operation: {
        type: 'create',
        seed: 'client-seed-progress',
        historicalStartMonths: 60,
        commandId: 'cmd-create',
      },
    });
    worker.emit({
      requestId: 'm9-1',
      progress: { completedMonths: 1, totalMonths: 60, revision: 1, monthIndex: 1 },
    } satisfies M9WorkerProgressMessage);
    worker.emit({
      requestId: 'm9-1',
      ok: true,
      value: { status: 'cancelled', monthsCompleted: 1, totalMonths: 60 },
    });
    await expect(created).resolves.toEqual({ status: 'cancelled', monthsCompleted: 1, totalMonths: 60 });
    expect(progress).toEqual([{ completedMonths: 1, totalMonths: 60, revision: 1, monthIndex: 1 }]);

    const advancing = client.advance(ADVANCE_COMMAND, (entry) => progress.push(entry));
    expect(worker.messages[1]).toEqual({
      requestId: 'm9-2',
      operation: { type: 'advance', command: ADVANCE_COMMAND },
    });
    worker.emit({
      requestId: 'm9-2',
      progress: { completedMonths: 1, totalMonths: 2, revision: 2, monthIndex: 2 },
    });
    worker.emit({
      requestId: 'm9-2',
      ok: false,
      error: { code: 'MOD_IN_USE', message: 'pinned' },
    });
    await expect(advancing).rejects.toMatchObject({ name: 'M9WorkerError', code: 'MOD_IN_USE', message: 'pinned' });

    const cancelled = client.cancel('cmd-client-advance');
    expect(worker.messages[2]).toEqual({
      requestId: 'm9-3',
      operation: { type: 'cancel', commandId: 'cmd-client-advance' },
    });
    worker.emit({ requestId: 'm9-3', ok: true, value: true });
    await expect(cancelled).resolves.toBe(true);

    const migrated = client.migrateStored('world_m8');
    expect(worker.messages[3]).toEqual({
      requestId: 'm9-4',
      operation: { type: 'migrateStored', sourceWorldId: 'world_m8' },
    });
    worker.emit({ requestId: 'm9-4', ok: true, value: { worldId: 'world_2', revision: 0 } });
    await expect(migrated).resolves.toMatchObject({ worldId: 'world_2' });
    expect(progress).toHaveLength(2);
    expect(new M9WorkerError('MOD_TOO_LARGE', 'too big')).toMatchObject({
      name: 'M9WorkerError',
      code: 'MOD_TOO_LARGE',
      message: 'too big',
    });
    client.close();
  });

  it('creates a client around an injected worker through the factory and cleans up on close', async () => {
    const worker = new FakeWorker();
    const client = createM9EngineClient(worker as unknown as Worker);
    const listed = client.listStored();
    expect(worker.messages[0]).toEqual({ requestId: 'm9-1', operation: { type: 'listStored' } });
    worker.emit({ requestId: 'm9-1', ok: true, value: [] });
    await expect(listed).resolves.toEqual([]);

    const pending = client.load('world_1', 'main');
    worker.emitError('M9 worker exploded');
    await expect(pending).rejects.toMatchObject({
      name: 'M9WorkerError',
      code: 'WORKER_FAILED',
      message: 'M9 worker exploded',
    });
    const again = client.load('world_1', 'main');
    client.close();
    expect(worker.terminated).toBe(true);
    await expect(again).rejects.toMatchObject({ name: 'M9WorkerError', code: 'CLIENT_CLOSED' });
    expect(worker.listenerCounts()).toEqual({ message: 0, error: 0 });
  });
});

describe('[M9-C6] default M9 worker wiring', () => {
  it('default worker URL resolves to an existing m9EngineWorker module (M8 precedent: .ts source)', () => {
    const workersDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/workers');
    const source = readFileSync(path.join(workersDir, 'm9EngineClient.ts'), 'utf8');
    const match = /new\s+Worker\s*\(\s*new\s+URL\s*\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url\s*\)/.exec(source);
    expect(match).not.toBeNull();
    const specifier = match?.[1] ?? '';
    expect(specifier).toMatch(/^\.\/[^/]+\.ts$/);
    const target = path.resolve(workersDir, specifier);
    expect(path.basename(target)).toBe('m9EngineWorker.ts');
    expect(existsSync(target)).toBe(true);
    const workerSource = readFileSync(target, 'utf8');
    expect(workerSource).toContain('M9EngineService');
    expect(workerSource).toContain('m9WorkerRequestSchema');
  });
});
