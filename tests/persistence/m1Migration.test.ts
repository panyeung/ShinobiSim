import { readFileSync } from 'node:fs';

import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { openSaveStore, type SaveStore } from '../../src/persistence/store';
import { hashWorldState } from '../../src/simulation/core/state';
import type { WorldState } from '../../src/simulation/core/types';
import { failWorldHeadWrites, openM0Database, readRawRecord } from './m1TestStoreHelpers';

type LegacyArchive = {
  checksum: string;
  state: {
    worldId: string;
    revision: number;
    tickCount: number;
    controllerId: string;
    clock: { monthIndex: number };
    content: { hash: string };
    rng: { streams: Record<string, string> };
    eventSequence: number;
    events: Array<{ id: string; monthIndex: number; sequence: number; type: string; payload: unknown }>;
    commandLog: unknown[];
    diagnostics: { eventsDropped: number; lastPulse: number };
  };
  [key: string]: unknown;
};

type MigrationResult = {
  worldId: string;
  state: WorldState;
  alreadyMigrated: boolean;
};

type M1MigrationStore = SaveStore & {
  exportLegacyArchive(worldId: string): Promise<string>;
  migrateLegacyWorld(worldId: string): Promise<MigrationResult>;
  migrateLegacyArchive(text: string): Promise<MigrationResult>;
};

function legacyArchive(): LegacyArchive {
  return JSON.parse(
    readFileSync(new URL('../fixtures/m0-v1-save.json', import.meta.url), 'utf8'),
  ) as LegacyArchive;
}

function migrationStore(factory: IDBFactory, dbName: string): M1MigrationStore {
  return openSaveStore({ indexedDB: factory, dbName }) as M1MigrationStore;
}

async function hasLegacyBackupStore(factory: IDBFactory, dbName: string): Promise<boolean> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(dbName);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return database.objectStoreNames.contains('legacyBackups');
  } finally {
    database.close();
  }
}

async function readBackupCount(factory: IDBFactory, dbName: string): Promise<number> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(dbName);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<number>((resolve, reject) => {
      const transaction = database.transaction('legacyBackups', 'readonly');
      const request = transaction.objectStore('legacyBackups').count();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    database.close();
  }
}

describe('M0 to M1 save migration', () => {
  it('[M1-PER-02] exports the original M0 archive and supports direct archive migration', async () => {
    const archive = legacyArchive();
    const importedFactory = new IDBFactory();
    const imported = migrationStore(importedFactory, 'm1-imported-legacy');
    const exportedText = JSON.stringify(archive);
    const exported = (await imported.migrateLegacyArchive(exportedText)).state;

    const storedFactory = new IDBFactory();
    const storedDb = 'm1-stored-legacy-export';
    await openM0Database(storedFactory, storedDb, archive);
    const stored = migrationStore(storedFactory, storedDb);
    const backupText = await stored.exportLegacyArchive(archive.state.worldId);
    const migrated = (await stored.migrateLegacyWorld(archive.state.worldId)).state;

    expect(JSON.parse(backupText)).toEqual(archive);
    expect(hashWorldState(exported)).toBe(hashWorldState(migrated));
  });

  it('[M1-PER-03] maps M0 fields and appends deterministic migration evidence at the source month', async () => {
    const archive = legacyArchive();
    const factory = new IDBFactory();
    const dbName = 'm1-migration-fields';
    await openM0Database(factory, dbName, archive);
    const store = migrationStore(factory, dbName);
    const migrated = await store.migrateLegacyWorld(archive.state.worldId);
    const state = migrated.state as unknown as Omit<WorldState, 'events'> & {
      migrationSource: { worldId: string; archiveChecksum: string };
      events: Array<{ monthIndex: number; sequence: number; type: string; payload: Record<string, unknown> }>;
    };
    const migrationEvents = state.events.filter(
      (event) => event.type === 'world_migrated' || event.type === 'character_initialized',
    );

    expect(state.worldId).not.toBe(archive.state.worldId);
    expect(state.controllerId).not.toBe(archive.state.controllerId);
    expect(state.schemaVersion).toBe(2);
    expect(state.engineVersion).toBe('0.2.0');
    expect(state.revision).toBe(0);
    expect(state.tickCount).toBe(archive.state.tickCount);
    expect(state.clock.monthIndex).toBe(archive.state.clock.monthIndex);
    expect(state.content.hash).not.toBe(archive.state.content.hash);
    expect(state.rng.streams['world.pulse']).toBe(archive.state.rng.streams['world.pulse']);
    expect(state.commandLog).toEqual([]);
    expect(state.events.slice(0, archive.state.events.length)).toEqual(archive.state.events);
    expect(state.eventSequence).toBeGreaterThan(archive.state.eventSequence);
    expect(state.events.length + state.diagnostics.eventsDropped).toBe(state.eventSequence);
    expect(state.migrationSource.worldId).toBe(archive.state.worldId);
    expect(state.migrationSource.archiveChecksum).toBe(archive.checksum);
    expect(migrationEvents[0]?.type).toBe('world_migrated');
    expect(migrationEvents.every((event) => event.monthIndex === archive.state.clock.monthIndex)).toBe(true);
    expect(migrationEvents.slice(1).every((event) => event.type === 'character_initialized')).toBe(true);
    const initializedIds = migrationEvents
      .slice(1)
      .map((event) => String(event.payload.characterId));
    expect(initializedIds).toEqual([...initializedIds].sort());
    expect(migrationEvents.map((event) => event.sequence)).toEqual(
      [...migrationEvents.map((event) => event.sequence)].sort((a, b) => a - b),
    );
  });

  it('[M1-PER-04] upgrades v1 storage and preserves source head/checkpoints through migration', async () => {
    const archive = legacyArchive();
    const factory = new IDBFactory();
    const dbName = 'm1-migration-source-atomicity';
    await openM0Database(factory, dbName, archive);
    const before = await readRawRecord(factory, dbName, archive.state.worldId);
    const store = migrationStore(factory, dbName);
    await store.migrateLegacyWorld(archive.state.worldId);
    const after = await readRawRecord(factory, dbName, archive.state.worldId);

    expect(await hasLegacyBackupStore(factory, dbName)).toBe(true);
    expect(after).toEqual(before);
    expect(await readBackupCount(factory, dbName)).toBe(1);
  });

  it('[M1-PER-05] repeats migration idempotently after database reopen', async () => {
    const archive = legacyArchive();
    const factory = new IDBFactory();
    const dbName = 'm1-migration-idempotency';
    await openM0Database(factory, dbName, archive);
    const firstStore = migrationStore(factory, dbName);
    const first = await firstStore.migrateLegacyWorld(archive.state.worldId);
    firstStore.close();

    const reopened = migrationStore(factory, dbName);
    const second = await reopened.migrateLegacyWorld(archive.state.worldId);
    expect(second.worldId).toBe(first.worldId);
    expect(hashWorldState(second.state)).toBe(hashWorldState(first.state));
    expect(await readBackupCount(factory, dbName)).toBe(1);
  });

  it('[M1-PER-05] rejects a different valid source checksum that collides on the target identity', async () => {
    const archive = legacyArchive();
    const factory = new IDBFactory();
    const dbName = 'm1-migration-source-collision';
    await openM0Database(factory, dbName, archive);
    const store = migrationStore(factory, dbName);
    const migrated = await store.migrateLegacyWorld(archive.state.worldId);
    const targetBefore = await store.load(migrated.worldId);
    if (targetBefore.status !== 'loaded') throw new Error('migrated target was not loadable');

    const otherSource = structuredClone(archive);
    otherSource.state.diagnostics.lastPulse = (otherSource.state.diagnostics.lastPulse + 1) % 10000;
    const lastEvent = otherSource.state.events.at(-1);
    if (lastEvent?.type === 'month_advanced') {
      (lastEvent.payload as { pulse: number }).pulse = otherSource.state.diagnostics.lastPulse;
    }
    otherSource.checksum = hashWorldState(otherSource.state as unknown as WorldState);

    await expect(store.migrateLegacyArchive(JSON.stringify(otherSource))).rejects.toThrow(/conflict/i);
    const targetAfter = await store.load(migrated.worldId);
    expect(targetAfter.status).toBe('loaded');
    if (targetAfter.status === 'loaded') {
      expect(hashWorldState(targetAfter.state)).toBe(hashWorldState(targetBefore.state));
    }
    expect(await readBackupCount(factory, dbName)).toBe(1);
  });

  it('[M1-PER-06] reopens with source exportable and migrated world loadable', async () => {
    const archive = legacyArchive();
    const factory = new IDBFactory();
    const dbName = 'm1-migration-reopen';
    await openM0Database(factory, dbName, archive);
    const first = migrationStore(factory, dbName);
    const migrated = await first.migrateLegacyWorld(archive.state.worldId);
    first.close();

    const reopened = migrationStore(factory, dbName);
    const sourceBackup = await reopened.exportLegacyArchive(archive.state.worldId);
    const loaded = await reopened.load(migrated.worldId);
    expect(JSON.parse(sourceBackup)).toEqual(archive);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      expect(hashWorldState(loaded.state)).toBe(hashWorldState(migrated.state));
    }
  });

  it('[M1-PER-09] rolls back a failed migration head write without changing the M0 source', async () => {
    const archive = legacyArchive();
    const factory = new IDBFactory();
    const dbName = 'm1-migration-write-failure';
    await openM0Database(factory, dbName, archive);
    const before = await readRawRecord(factory, dbName, archive.state.worldId);
    const store = migrationStore(failWorldHeadWrites(factory), dbName);

    await expect(store.migrateLegacyWorld(archive.state.worldId)).rejects.toThrow(
      'simulated M1 migration head write failure',
    );
    const after = await readRawRecord(factory, dbName, archive.state.worldId);
    expect(after).toEqual(before);
    expect(await readBackupCount(factory, dbName)).toBe(0);
    expect((await store.listWorlds()).map((entry) => entry.worldId)).toEqual([
      archive.state.worldId,
    ]);
  });
});
