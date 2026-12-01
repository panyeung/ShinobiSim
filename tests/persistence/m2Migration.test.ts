import { readFileSync } from 'node:fs';

import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { hashCanonical } from '../../src/simulation/core/hash';
import { createM1Registry } from '../../src/simulation/core/registry';
import { openSaveStore } from '../../src/persistence/store';
import { failObjectStoreWrites, readRawRecord } from './m1TestStoreHelpers';

type LegacyM1Archive = {
  format: 'shinobi-chronicles-save';
  formatVersion: 1;
  hashAlgorithm: string;
  engineVersion: '0.2.0';
  contentManifestHash: string;
  checksum: string;
  exportedAtEpochMs: number;
  state: Record<string, unknown> & {
    worldId: string;
    revision: number;
    tickCount: number;
    characters: Array<Record<string, unknown> & { characterId: string }>;
    goals: Array<Record<string, unknown> & { goalId: string }>;
    activities: Array<Record<string, unknown> & { activityId: string }>;
    events: Array<Record<string, unknown> & { id: string }>;
  };
};

function legacyM1Archive(): LegacyM1Archive {
  return JSON.parse(readFileSync(new URL('../fixtures/m1-v2-save.json', import.meta.url), 'utf8')) as LegacyM1Archive;
}

async function writeM1Database(factory: IDBFactory, dbName: string, archive: LegacyM1Archive): Promise<void> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(dbName, 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('worlds', { keyPath: 'worldId' });
      const checkpoints = db.createObjectStore('checkpoints', { keyPath: 'checkpointId' });
      checkpoints.createIndex('worldId', 'worldId');
      db.createObjectStore('quarantine', { autoIncrement: true });
      db.createObjectStore('legacyBackups', { keyPath: 'worldId' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(['worlds', 'checkpoints'], 'readwrite');
      const record = {
        worldId: archive.state.worldId,
        revision: archive.state.revision,
        savedAtEpochMs: 10,
        archive,
      };
      transaction.objectStore('worlds').put(record);
      transaction.objectStore('checkpoints').put({
        ...record,
        checkpointId: `${archive.state.worldId}@${archive.state.revision}`,
      });
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

async function databaseVersion(factory: IDBFactory, dbName: string): Promise<number> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(dbName);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return database.version;
  } finally {
    database.close();
  }
}

describe('M1 to M2 persistence migration', () => {
  it('[M2-PER-03] upgrades an M1 IndexedDB database to v3 without rewriting its source records', async () => {
    const factory = new IDBFactory();
    const dbName = 'm2-upgrade-v2-database';
    const source = legacyM1Archive();
    await writeM1Database(factory, dbName, source);
    const before = await readRawRecord(factory, dbName, source.state.worldId);

    const store = openSaveStore({ indexedDB: factory, dbName });
    const loaded = await store.load(source.state.worldId);
    expect(loaded.status).toBe('incompatible');
    expect((await store.listWorlds()).find((item) => item.worldId === source.state.worldId))
      .toMatchObject({ compatibility: 'incompatible' });
    store.close();

    expect(await databaseVersion(factory, dbName)).toBe(3);
    expect(await readRawRecord(factory, dbName, source.state.worldId)).toEqual(before);
  });

  it('[M2-PER-01/03/04] migrates a stored M1 world atomically and reopens the M2 target', async () => {
    const factory = new IDBFactory();
    const dbName = 'm2-migrate-stored-m1';
    const source = legacyM1Archive();
    const sourceBytes = JSON.stringify(source);
    await writeM1Database(factory, dbName, source);

    const store = openSaveStore({ indexedDB: factory, dbName });
    expect(JSON.parse(await store.exportLegacyArchive(source.state.worldId))).toEqual(source);
    const result = await store.migrateLegacyWorld(source.state.worldId);

    expect(result.state.engineVersion).not.toBe(source.engineVersion);
    expect(result.state.schemaVersion).toBeGreaterThan(2);
    expect(result.worldId).not.toBe(source.state.worldId);
    expect(result.state.controllerId).not.toBe(source.state.controllerId);
    expect(result.state.revision).toBe(0);
    expect(result.state.tickCount).toBe(source.state.tickCount);
    expect(result.state.commandLog).toEqual([]);
    expect(result.state.rng.streams).toEqual(
      (source.state.rng as { streams: Record<string, string> }).streams,
    );
    const sourceContent = source.state.content as { hash: string };
    expect(result.state.content.hash).not.toBe(sourceContent.hash);
    expect(result.state.content.packs.find((pack) => pack.id === 'core')?.hash)
      .toBe(createM1Registry().manifest().packs.find((pack) => pack.id === 'core')?.hash);
    expect(result.state.migrationSource).toMatchObject({
      worldId: source.state.worldId,
      archiveChecksum: source.checksum,
    });
    expect(result.state.characters.map((character) => character.characterId).sort()).toEqual(
      source.state.characters.map((character) => character.characterId).sort(),
    );
    expect(result.state.goals.map((goal) => goal.goalId).sort()).toEqual(
      source.state.goals.map((goal) => goal.goalId).sort(),
    );
    expect(result.state.activities.map((activity) => activity.activityId).sort()).toEqual(
      source.state.activities.map((activity) => activity.activityId).sort(),
    );
    expect(result.state.events.slice(0, source.state.events.length)).toEqual(source.state.events);
    const migratedCharacters = result.state.characters as unknown as Array<{
      heritableTraits: Record<string, readonly [number, number]>;
    }>;
    expect(migratedCharacters.every((character) =>
      Object.values(character.heritableTraits).every(([allele0, allele1]) => allele0 === allele1),
    )).toBe(true);
    expect(Object.keys(result.state.rng.streams).some((stream) => stream.startsWith('character.genetics.'))).toBe(false);

    store.close();
    const reopened = openSaveStore({ indexedDB: factory, dbName });
    const loaded = await reopened.load(result.worldId);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      expect(hashCanonical(loaded.state)).toBe(hashCanonical(result.state));
    }
    expect(await databaseVersion(factory, dbName)).toBe(3);
    reopened.close();

    const backupStore = openSaveStore({ indexedDB: factory, dbName });
    const migratedSource = await backupStore.exportRawBackup(source.state.worldId);
    expect(JSON.parse(migratedSource)).toEqual(source);
    expect(sourceBytes).toBe(JSON.stringify(source));
    backupStore.close();
  });

  it('[M2-PER-03/04] repeats the same migration idempotently after close and reopen', async () => {
    const factory = new IDBFactory();
    const dbName = 'm2-migration-idempotent-reopen';
    const source = legacyM1Archive();
    await writeM1Database(factory, dbName, source);

    const firstStore = openSaveStore({ indexedDB: factory, dbName });
    const first = await firstStore.migrateLegacyWorld(source.state.worldId);
    firstStore.close();

    const reopened = openSaveStore({ indexedDB: factory, dbName });
    const second = await reopened.migrateLegacyWorld(source.state.worldId);
    expect(second.worldId).toBe(first.worldId);
    expect(second.alreadyMigrated).toBe(true);
    expect(hashCanonical(second.state)).toBe(hashCanonical(first.state));
    reopened.close();
  });

  it('[M2-PER-03] rolls back a failed target write without changing the M1 source records', async () => {
    const factory = new IDBFactory();
    const dbName = 'm2-migration-atomic-target-failure';
    const source = legacyM1Archive();
    await writeM1Database(factory, dbName, source);
    const before = await readRawRecord(factory, dbName, source.state.worldId);

    const store = openSaveStore({
      indexedDB: failObjectStoreWrites(factory, 'worlds', new Error('simulated M2 target-head write failure')),
      dbName,
    });
    await expect(store.migrateLegacyWorld(source.state.worldId)).rejects.toThrow('simulated M2 target-head write failure');
    store.close();

    expect(await readRawRecord(factory, dbName, source.state.worldId)).toEqual(before);
  });

  it('[M2-PER-02] imports an exported M1 archive through the frozen direct converter', async () => {
    const archive = legacyM1Archive();
    const store = openSaveStore({ indexedDB: new IDBFactory(), dbName: 'm2-imported-m1-archive' });

    const result = await store.migrateLegacyArchive(JSON.stringify(archive));

    expect(result.state.engineVersion).not.toBe(archive.engineVersion);
    expect(result.state.schemaVersion).toBeGreaterThan(2);
    expect(result.state.migrationSource).toMatchObject({
      worldId: archive.state.worldId,
      archiveChecksum: archive.checksum,
    });
    expect(result.state.events.slice(0, archive.state.events.length)).toEqual(archive.state.events);
    expect(await store.load(result.worldId)).toMatchObject({ status: 'loaded', revision: 0 });
    store.close();
  });

  it('[M2-PER-02] converts M0 directly to the approved M2 engine and schema', async () => {
    const archive = JSON.parse(readFileSync(new URL('../fixtures/m0-v1-save.json', import.meta.url), 'utf8')) as {
      state: { worldId: string; clock: { monthIndex: number }; tickCount: number };
      checksum: string;
    };
    const store = openSaveStore({ indexedDB: new IDBFactory(), dbName: 'm2-direct-m0-conversion' });

    const result = await store.migrateLegacyArchive(JSON.stringify(archive));

    expect(result.state.engineVersion).toBe('0.4.0');
    expect(result.state.schemaVersion).toBe(4);
    expect(result.state.worldId).not.toBe(archive.state.worldId);
    expect(result.state.clock.monthIndex).toBe(archive.state.clock.monthIndex);
    expect(result.state.tickCount).toBe(archive.state.tickCount);
    expect(result.state.migrationSource).toMatchObject({
      worldId: archive.state.worldId,
      archiveChecksum: archive.checksum,
    });
    store.close();
  });
});
