import { readFileSync } from 'node:fs';

import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { openSaveStore, type SaveStore } from '../../src/persistence/store';
import { executeCommand } from '../../src/simulation/core/engine';
import { hashWorldState } from '../../src/simulation/core/state';
import { hashCanonical } from '../../src/simulation/core/hash';
import { deriveStableId } from '../../src/simulation/core/ids';
import type { WorldState } from '../../src/simulation/core/types';
import {
  failObjectStoreWrites,
  failWorldHeadWrites,
  openM0Database,
  readRawRecord,
} from './m1TestStoreHelpers';

type LegacyArchive = {
  checksum: string;
  state: {
    engineVersion: string;
    seed: string;
    worldId: string;
    revision: number;
    tickCount: number;
    controllerId: string;
    clock: { monthIndex: number };
    content: { hash: string; packs: Array<{ id: string; version: string; hash: string }> };
    rng: { streams: Record<string, string> };
    eventSequence: number;
    events: Array<{ id: string; monthIndex: number; sequence: number; type: string; payload: unknown }>;
    commandLog: unknown[];
    diagnostics: { eventsDropped: number; lastPulse: number };
  };
  contentManifestHash: string;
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

function conflictingLegacyArchive(source: LegacyArchive): LegacyArchive {
  const archive = structuredClone(source);
  const pack = archive.state.content.packs[0]!;
  pack.version = '0.1.1';
  pack.hash = hashCanonical({ id: pack.id, version: pack.version, definitions: [] });
  archive.state.content.hash = hashCanonical({ definitionFormat: 1, packs: archive.state.content.packs });
  archive.state.worldId = deriveStableId(
    'world', `${archive.state.engineVersion}|${archive.state.content.hash}|${archive.state.seed}`,
  );
  archive.state.controllerId = deriveStableId(
    'player', `${archive.state.engineVersion}|${archive.state.worldId}|controller|${archive.state.seed}`,
  );
  archive.contentManifestHash = archive.state.content.hash;
  archive.checksum = hashCanonical(archive.state);
  return archive;
}

async function putArchiveHead(factory: IDBFactory, dbName: string, archive: LegacyArchive): Promise<void> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(dbName);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction('worlds', 'readwrite');
      transaction.objectStore('worlds').put({
        worldId: archive.state.worldId,
        revision: archive.state.revision,
        savedAtEpochMs: 10,
        archive,
      });
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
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

async function corruptBackupAndDeleteTarget(factory: IDBFactory, dbName: string, sourceWorldId: string, targetWorldId: string): Promise<unknown> {
  const database = await holdDatabaseConnection(factory, dbName);
  try {
    return await new Promise<unknown>((resolve, reject) => {
      const transaction = database.transaction(['worlds', 'legacyBackups'], 'readwrite');
      const backups = transaction.objectStore('legacyBackups');
      const request = backups.get(sourceWorldId);
      request.onsuccess = () => {
        const record = request.result as { worldId: string; archive: { checksum: string } } | undefined;
        if (!record) {
          transaction.abort();
          reject(new Error('legacy backup is missing'));
          return;
        }
        record.archive.checksum = `sha256:${'0'.repeat(64)}`;
        backups.put(record);
        transaction.objectStore('worlds').delete(targetWorldId);
      };
      request.onerror = () => reject(request.error);
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

async function readLegacyBackup(factory: IDBFactory, dbName: string, sourceWorldId: string): Promise<unknown> {
  const database = await holdDatabaseConnection(factory, dbName);
  try {
    return await new Promise<unknown>((resolve, reject) => {
      const transaction = database.transaction('legacyBackups', 'readonly');
      const request = transaction.objectStore('legacyBackups').get(sourceWorldId);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    database.close();
  }
}

async function holdDatabaseConnection(factory: IDBFactory, dbName: string): Promise<IDBDatabase> {
  return await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(dbName);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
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

  it('[M1-PER-04] rejects invalid imported legacy archives before creating backups or target worlds', async () => {
    const archive = legacyArchive();
    const badChecksum = structuredClone(archive);
    badChecksum.checksum = `sha256:${'0'.repeat(64)}`;
    const malformedState = structuredClone(archive);
    (malformedState.state as unknown as { clock: unknown }).clock = { monthIndex: -1 };

    for (const [name, candidate] of [
      ['checksum', badChecksum],
      ['state', malformedState],
    ] as const) {
      const factory = new IDBFactory();
      const dbName = `m1-invalid-import-${name}`;
      const store = migrationStore(factory, dbName);
      await expect(store.migrateLegacyArchive(JSON.stringify(candidate))).rejects.toThrow();
      expect(await store.listWorlds()).toEqual([]);
      expect(await readBackupCount(factory, dbName)).toBe(0);
      store.close();
    }

    const limitedStore = migrationStore(new IDBFactory(), 'm1-oversized-import');
    await expect(limitedStore.migrateLegacyArchive(' '.repeat(8 * 1024 * 1024 + 1)))
      .rejects.toThrow(/import limit/i);
    expect(await limitedStore.listWorlds()).toEqual([]);
    limitedStore.close();
  });

  it('[M1-PER-03] maps M0 fields and appends deterministic migration evidence at the source month', async () => {
    const archive = legacyArchive();
    const factory = new IDBFactory();
    const dbName = 'm1-migration-fields';
    await openM0Database(factory, dbName, archive);
    const store = migrationStore(factory, dbName);
    const migrated = await store.migrateLegacyWorld(archive.state.worldId);
    expect(await store.inspectLegacyMigration?.(archive.state.worldId)).toBe('already_migrated');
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

  it('[M1-CORE-07] trims a full legacy event queue by migration-event count and reconciles drops', async () => {
    const base = legacyArchive();
    let source = base.state as unknown as WorldState;
    const first = executeCommand(source, {
      commandId: 'm1-full-queue-first',
      actorId: source.controllerId,
      expectedRevision: source.revision,
      kind: 'advance',
      payload: { months: 600, interruptionPolicy: 'none' },
    });
    if (first.result.status === 'rejected') throw new Error(first.result.code);
    source = first.state;
    const second = executeCommand(source, {
      commandId: 'm1-full-queue-second',
      actorId: source.controllerId,
      expectedRevision: source.revision,
      kind: 'advance',
      payload: { months: 397, interruptionPolicy: 'none' },
    });
    if (second.result.status === 'rejected') throw new Error(second.result.code);
    source = second.state;
    expect(source.events).toHaveLength(1000);

    const fullArchive = {
      ...base,
      checksum: hashWorldState(source),
      state: source,
    } as unknown as LegacyArchive;
    const factory = new IDBFactory();
    const dbName = 'm1-migration-full-event-queue';
    await openM0Database(factory, dbName, fullArchive);
    const store = migrationStore(factory, dbName);
    const migrated = await store.migrateLegacyWorld(source.worldId);
    const state = migrated.state as unknown as {
      events: Array<{ type: string; eventFormatVersion?: number }>;
      eventSequence: number;
      diagnostics: { eventsDropped: number };
    };
    const appended = state.events.filter((event) => event.eventFormatVersion === 1);

    expect(appended[0]?.type).toBe('world_migrated');
    expect(appended.length).toBeGreaterThan(1);
    expect(state.events).toHaveLength(1000);
    expect(state.events.slice(0, 1000 - appended.length)).toEqual(
      source.events.slice(appended.length),
    );
    expect(state.events.length + state.diagnostics.eventsDropped).toBe(state.eventSequence);
    expect(state.diagnostics.eventsDropped).toBe(appended.length);
    expect(source.events).toHaveLength(1000);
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

  it('[M1-PER-04] fails a blocked v1 upgrade without writes, then succeeds after retry', async () => {
    const archive = legacyArchive();
    const factory = new IDBFactory();
    const dbName = 'm1-blocked-upgrade-retry';
    await openM0Database(factory, dbName, archive);
    const blockingConnection = await holdDatabaseConnection(factory, dbName);
    const store = migrationStore(factory, dbName);
    const before = await readRawRecord(factory, dbName, archive.state.worldId);
    await expect(store.migrateLegacyWorld(archive.state.worldId)).rejects.toThrow(
      /blocked.*close.*tab/i,
    );
    blockingConnection.close();
    store.close();
    expect(await readRawRecord(factory, dbName, archive.state.worldId)).toEqual(before);
    expect(await readBackupCount(factory, dbName)).toBe(0);
    const retry = migrationStore(factory, dbName);
    const migrated = await retry.migrateLegacyWorld(archive.state.worldId);
    expect(migrated.state.worldId).not.toBe(archive.state.worldId);
    expect(await hasLegacyBackupStore(factory, dbName)).toBe(true);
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

    const conflictingSource = conflictingLegacyArchive(archive);
    store.close();
    await putArchiveHead(factory, dbName, conflictingSource);
    const reopenedStore = migrationStore(factory, dbName);
    expect(await reopenedStore.inspectLegacyMigration?.(conflictingSource.state.worldId)).toBe('target_conflict');
    await expect(reopenedStore.migrateLegacyArchive(JSON.stringify(otherSource))).rejects.toThrow(/conflict/i);
    await expect(reopenedStore.migrateLegacyWorld(conflictingSource.state.worldId)).rejects.toThrow(/conflict/i);
    const targetAfter = await reopenedStore.load(migrated.worldId);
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
    store.close();

    const retry = migrationStore(factory, dbName);
    const migrated = await retry.migrateLegacyWorld(archive.state.worldId);
    expect(migrated.worldId).not.toBe(archive.state.worldId);
    expect(await readBackupCount(factory, dbName)).toBe(1);
  });

  it('[M1-PER-09] rolls back a quota failure while writing the legacy backup', async () => {
    const archive = legacyArchive();
    const factory = new IDBFactory();
    const dbName = 'm1-migration-backup-quota';
    await openM0Database(factory, dbName, archive);
    const before = await readRawRecord(factory, dbName, archive.state.worldId);
    const quotaError = new DOMException('simulated storage quota exceeded', 'QuotaExceededError');
    const store = migrationStore(
      failObjectStoreWrites(factory, 'legacyBackups', quotaError),
      dbName,
    );

    await expect(store.migrateLegacyWorld(archive.state.worldId)).rejects.toThrow(
      'simulated storage quota exceeded',
    );
    expect(await readRawRecord(factory, dbName, archive.state.worldId)).toEqual(before);
    expect((await store.listWorlds()).map((entry) => entry.worldId)).toEqual([
      archive.state.worldId,
    ]);
    expect(await readBackupCount(factory, dbName)).toBe(0);

    store.close();
    const retry = migrationStore(factory, dbName);
    await expect(retry.migrateLegacyWorld(archive.state.worldId)).resolves.toMatchObject({
      worldId: expect.not.stringMatching(archive.state.worldId),
    });
    expect(await readBackupCount(factory, dbName)).toBe(1);
  });

  it('[M1-PER-04] preserves a corrupt prior backup and refuses to recreate a missing target', async () => {
    const archive = legacyArchive();
    const factory = new IDBFactory();
    const dbName = 'm1-corrupt-prior-backup';
    await openM0Database(factory, dbName, archive);
    const initial = migrationStore(factory, dbName);
    const migrated = await initial.migrateLegacyWorld(archive.state.worldId);
    initial.close();

    const corruptedBackup = await corruptBackupAndDeleteTarget(
      factory, dbName, archive.state.worldId, migrated.worldId,
    );
    const retry = migrationStore(factory, dbName);
    await expect(retry.migrateLegacyWorld(archive.state.worldId)).rejects.toThrow(/backup is corrupt or unsupported/i);
    expect(await readLegacyBackup(factory, dbName, archive.state.worldId)).toEqual(corruptedBackup);
    expect((await retry.load(migrated.worldId)).status).toBe('empty');
    retry.close();
  });

  it('[M1-PER-09] preserves the M1 head and checkpoints after a normal save failure, then retries', async () => {
    const archive = legacyArchive();
    const factory = new IDBFactory();
    const dbName = 'm1-normal-save-failure';
    await openM0Database(factory, dbName, archive);
    const migrationStoreInstance = migrationStore(factory, dbName);
    const migrated = await migrationStoreInstance.migrateLegacyWorld(archive.state.worldId);
    migrationStoreInstance.close();

    const advanced = executeCommand(migrated.state, {
      commandId: 'm1-normal-save-after-migration',
      actorId: migrated.state.controllerId,
      expectedRevision: migrated.state.revision,
      kind: 'advance',
      payload: { months: 1, interruptionPolicy: 'none' },
    });
    if (advanced.result.status === 'rejected') throw new Error(advanced.result.code);
    const before = await readRawRecord(factory, dbName, migrated.worldId);
    const failingStore = migrationStore(failWorldHeadWrites(factory), dbName);
    await expect(failingStore.save(advanced.state, {
      expectedPreviousRevision: migrated.state.revision,
    })).rejects.toThrow('simulated M1 migration head write failure');
    expect(await readRawRecord(factory, dbName, migrated.worldId)).toEqual(before);
    failingStore.close();

    const retryStore = migrationStore(factory, dbName);
    await retryStore.save(advanced.state, {
      expectedPreviousRevision: migrated.state.revision,
    });
    const loaded = await retryStore.load(migrated.worldId);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') expect(loaded.revision).toBe(advanced.state.revision);
  });
});
