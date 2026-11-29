import { readFileSync } from 'node:fs';

import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { ArchiveError, validateArchive } from '../../src/persistence/archive';
import { openSaveStore } from '../../src/persistence/store';

type LegacyArchiveFixture = {
  checksum: string;
  engineVersion: string;
  state: { worldId: string; revision: number };
};

function legacyArchive(): LegacyArchiveFixture {
  return JSON.parse(
    readFileSync(new URL('../fixtures/m0-v1-save.json', import.meta.url), 'utf8'),
  ) as LegacyArchiveFixture;
}

async function openM0Database(factory: IDBFactory, dbName: string, archive = legacyArchive()): Promise<void> {
  const request = factory.open(dbName, 1);
  await new Promise<void>((resolve, reject) => {
    request.onupgradeneeded = () => {
      const database = request.result;
      database.createObjectStore('worlds', { keyPath: 'worldId' });
      const checkpoints = database.createObjectStore('checkpoints', { keyPath: 'checkpointId' });
      checkpoints.createIndex('worldId', 'worldId');
      database.createObjectStore('quarantine', { autoIncrement: true });
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const transaction = database.transaction(['worlds', 'checkpoints'], 'readwrite');
      transaction.objectStore('worlds').put({
        worldId: archive.state.worldId,
        revision: archive.state.revision,
        savedAtEpochMs: 0,
        archive,
      });
      transaction.objectStore('checkpoints').put({
        checkpointId: `${archive.state.worldId}@${archive.state.revision}`,
        worldId: archive.state.worldId,
        revision: archive.state.revision,
        savedAtEpochMs: 0,
        archive,
      });
      transaction.oncomplete = () => {
        database.close();
        resolve();
      };
      transaction.onerror = () => reject(transaction.error);
    };
  });
}

async function readRawRecord(factory: IDBFactory, dbName: string, worldId: string) {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(dbName);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<unknown>((resolve, reject) => {
      const transaction = database.transaction(['worlds', 'checkpoints', 'quarantine'], 'readonly');
      const record = transaction.objectStore('worlds').get(worldId);
      const checkpoints = transaction.objectStore('checkpoints').getAll();
      const quarantine = transaction.objectStore('quarantine').getAll();
      transaction.oncomplete = () =>
        resolve({ record: record.result, checkpoints: checkpoints.result, quarantined: quarantine.result });
      transaction.onerror = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

describe('M1 legacy save compatibility', () => {
  it('[M1-PER-02] accepts the frozen fixture through the independent M0 validator', async () => {
    const modulePath = '../../src/persistence/legacyM0.ts';
    const legacyModule = await import(modulePath).catch(() => null) as
      | { validateM0Archive?: (value: unknown) => unknown }
      | null;
    expect(legacyModule).not.toBeNull();
    if (!legacyModule?.validateM0Archive) return;
    expect(legacyModule.validateM0Archive(legacyArchive())).toBeDefined();
  });

  it('[M1-PER-01] classifies a frozen M0 archive as incompatible before current-state validation', () => {
    const archive = legacyArchive();
    let caught: unknown;
    try {
      validateArchive(archive);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ArchiveError);
    expect(caught).toMatchObject({ code: 'IMPORT_INCOMPATIBLE' });
    expect(archive.engineVersion).toBe('0.1.0');
    expect(archive.state).toBeDefined();
  });

  it('[M1-PER-01] lists and loads M0 saves as incompatible without quarantining or rewriting them', async () => {
    const factory = new IDBFactory();
    const dbName = 'm1-legacy-read-only';
    const archive = legacyArchive();
    await openM0Database(factory, dbName, archive);
    const before = await readRawRecord(factory, dbName, archive.state.worldId);

    const store = openSaveStore({ indexedDB: factory, dbName });
    const listed = (await store.listWorlds()) as unknown as Array<{
      worldId: string;
      compatibility: string;
    }>;
    const loaded = await store.load(archive.state.worldId);
    const after = await readRawRecord(factory, dbName, archive.state.worldId);
    store.close();

    expect(listed.find((entry) => entry.worldId === archive.state.worldId)?.compatibility).toBe(
      'incompatible',
    );
    expect(loaded).toMatchObject({
      status: 'incompatible',
      worldId: archive.state.worldId,
      storedEngineVersion: '0.1.0',
      storedSchemaVersion: 1,
    });
    expect(after).toEqual(before);
  });

  it('[M1-PER-01] does not expose M0 migration controls for a well-formed unsupported version tuple', async () => {
    const factory = new IDBFactory();
    const dbName = 'm1-unsupported-tuple';
    const archive = legacyArchive();
    (archive as unknown as { engineVersion: string }).engineVersion = '0.3.0';
    (archive.state as unknown as { schemaVersion: number }).schemaVersion = 3;
    await openM0Database(factory, dbName, archive);
    const store = openSaveStore({ indexedDB: factory, dbName });
    const listed = await store.listWorlds();
    const item = listed.find((entry) => entry.worldId === archive.state.worldId);

    expect(item).toMatchObject({ compatibility: 'incompatible', legacyM0: false });
    await expect(store.migrateLegacyWorld(archive.state.worldId)).rejects.toThrow();
    store.close();
  });
});
