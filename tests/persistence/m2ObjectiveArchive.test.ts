import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { hashCanonical } from '../../src/simulation/core/hash';
import { executeCommand } from '../../src/simulation/core/engine';
import { createPortableArchive } from '../../src/persistence/archive';
import { createWorld, hashWorldState } from '../../src/simulation/core/state';
import { openSaveStore } from '../../src/persistence/store';
import { failObjectStoreWrites } from './m1TestStoreHelpers';
import { createM1TestWorld } from '../fixtures/m1Content';

type ArchiveHeader = {
  worldId: string;
  formatVersion: number;
  archiveFloorSequence: number;
  headSequence: number;
  legacyEventsUnavailable: number;
};

type EventBatch = {
  worldId: string;
  firstSequence: number;
  lastSequence: number;
  revisionBefore: number;
  revisionAfter: number;
  kind: 'bootstrap' | 'migration' | 'command' | 'month';
  operationId: string;
  events: Array<{ sequence: number }>;
  checksum: string;
};

async function readObjectiveArchive(factory: IDBFactory, dbName: string, worldId: string) {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(dbName);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    expect(database.version).toBe(3);
    expect(database.objectStoreNames.contains('objectiveArchives')).toBe(true);
    expect(database.objectStoreNames.contains('objectiveEvents')).toBe(true);
    const eventKeyPath = database.transaction('objectiveEvents', 'readonly').objectStore('objectiveEvents').keyPath;
    const transaction = database.transaction(['objectiveArchives', 'objectiveEvents'], 'readonly');
    const headerRequest = transaction.objectStore('objectiveArchives').get(worldId);
    const batchesRequest = transaction.objectStore('objectiveEvents').index('worldId').getAll(worldId);
    const [header, batches] = await Promise.all([
      new Promise<ArchiveHeader>((resolve, reject) => {
        headerRequest.onsuccess = () => resolve(headerRequest.result as ArchiveHeader);
        headerRequest.onerror = () => reject(headerRequest.error);
      }),
      new Promise<EventBatch[]>((resolve, reject) => {
        batchesRequest.onsuccess = () => resolve(batchesRequest.result as EventBatch[]);
        batchesRequest.onerror = () => reject(batchesRequest.error);
      }),
    ]);
    return { header, batches: batches.sort((a, b) => a.firstSequence - b.firstSequence), eventKeyPath };
  } finally {
    database.close();
  }
}

describe('M2 durable objective-event archive', () => {
  it('[M2-ARCH-03] imports full history once and appends new batches after the portable bootstrap', async () => {
    const factory = new IDBFactory();
    const dbName = 'm2-portable-history-append';
    const state = createM1TestWorld('m2-portable-history-append');
    const portable = createPortableArchive(state, 1_700_000_000_000, state.events);
    const store = openSaveStore({ indexedDB: factory, dbName });

    await expect(store.installPortableWorld?.(state, portable.objectiveHistory.events))
      .resolves.toMatchObject({ installed: true, revision: state.revision });
    await expect(store.installPortableWorld?.(state, portable.objectiveHistory.events))
      .resolves.toMatchObject({ installed: false, revision: state.revision });

    const next = executeCommand(state, {
      commandId: 'm2-portable-history-next-month',
      actorId: state.controllerId,
      expectedRevision: state.revision,
      kind: 'advance',
      payload: { months: 1, interruptionPolicy: 'none' },
    });
    expect(next.result.status).toBe('applied');
    await store.save(next.state, { expectedPreviousRevision: state.revision });
    expect(await store.readArchivedObjectiveEvents?.(state.worldId)).toEqual(next.state.events);
    const loaded = await store.load(state.worldId);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') expect(hashWorldState(loaded.state)).toBe(hashWorldState(next.state));
    store.close();
  });

  it('[M2-ARCH-01/02] bootstraps complete event history and appends one contiguous batch per committed month', async () => {
    const factory = new IDBFactory();
    const dbName = 'm2-objective-archive-monthly-batches';
    const state = createM1TestWorld('m2-archive-monthly-batches');
    const store = openSaveStore({ indexedDB: factory, dbName });

    await store.save(state);
    const initialArchive = await readObjectiveArchive(factory, dbName, state.worldId);
    expect(initialArchive.eventKeyPath).toEqual(['worldId', 'firstSequence']);
    expect(initialArchive.header).toEqual({
      worldId: state.worldId,
      formatVersion: 1,
      archiveFloorSequence: 1,
      headSequence: state.eventSequence,
      legacyEventsUnavailable: 0,
    });
    expect(initialArchive.batches).toHaveLength(1);
    expect(initialArchive.batches[0]!.events.length).toBeGreaterThan(0);
    expect(initialArchive.batches[0]).toMatchObject({
      worldId: state.worldId,
      firstSequence: 1,
      lastSequence: state.eventSequence,
      revisionBefore: 0,
      revisionAfter: 0,
      kind: 'bootstrap',
      events: state.events,
    });

    const command = executeCommand(state, {
      commandId: 'm2-archive-month-1',
      actorId: state.controllerId,
      expectedRevision: state.revision,
      kind: 'advance',
      payload: { months: 1, interruptionPolicy: 'none' },
    });
    expect(command.result.status).toBe('applied');
    await store.save(command.state, { expectedPreviousRevision: state.revision });

    const archive = await readObjectiveArchive(factory, dbName, state.worldId);
    expect(archive.header.headSequence).toBe(command.state.eventSequence);
    expect(archive.batches).toHaveLength(2);
    const monthBatch = archive.batches[1]!;
    expect(monthBatch).toMatchObject({
      worldId: state.worldId,
      firstSequence: state.eventSequence + 1,
      lastSequence: command.state.eventSequence,
      revisionBefore: state.revision,
      revisionAfter: command.state.revision,
      kind: 'month',
      events: command.state.events.slice(state.events.length),
    });
    const { checksum, ...batchWithoutChecksum } = monthBatch;
    expect(checksum).toBe(hashCanonical(batchWithoutChecksum));
    expect(monthBatch.events.map((event) => event.sequence)).toEqual(
      Array.from({ length: monthBatch.lastSequence - monthBatch.firstSequence + 1 }, (_, index) => monthBatch.firstSequence + index),
    );
    store.close();
  });

  it('[M2-ARCH-01/02] stores an empty initial history without creating an empty event batch', async () => {
    const factory = new IDBFactory();
    const dbName = 'm2-objective-archive-empty-initial-history';
    const state = createWorld({ seed: 'm2-archive-empty-initial-history' });
    expect(state.events).toHaveLength(0);
    const store = openSaveStore({ indexedDB: factory, dbName });

    await store.save(state);
    const initial = await readObjectiveArchive(factory, dbName, state.worldId);
    expect(initial.header).toMatchObject({ archiveFloorSequence: 1, headSequence: 0 });
    expect(initial.batches).toEqual([]);
    expect((await store.load(state.worldId)).status).toBe('loaded');

    const next = executeCommand(state, {
      commandId: 'm2-empty-history-first-month',
      actorId: state.controllerId,
      expectedRevision: state.revision,
      kind: 'advance',
      payload: { months: 1, interruptionPolicy: 'none' },
    });
    expect(next.result.status).toBe('applied');
    await store.save(next.state, { expectedPreviousRevision: state.revision });
    const after = await readObjectiveArchive(factory, dbName, state.worldId);
    expect(after.batches).toHaveLength(1);
    expect(after.batches[0]).toMatchObject({ firstSequence: 1, lastSequence: 1, events: next.state.events });
    store.close();
  });

  it('[M2-ARCH-01] rolls back the head and archive tail when the event-batch write fails', async () => {
    const factory = new IDBFactory();
    const dbName = 'm2-objective-archive-write-failure';
    const initial = createWorld({ seed: 'm2-archive-write-failure' });
    const initialStore = openSaveStore({ indexedDB: factory, dbName });
    await initialStore.save(initial);
    const before = await readObjectiveArchive(factory, dbName, initial.worldId);
    const beforeHash = hashWorldState(initial);
    const command = executeCommand(initial, {
      commandId: 'm2-archive-failure-month',
      actorId: initial.controllerId,
      expectedRevision: initial.revision,
      kind: 'advance',
      payload: { months: 1, interruptionPolicy: 'none' },
    });
    expect(command.result.status).toBe('applied');
    initialStore.close();

    const failingStore = openSaveStore({
      indexedDB: failObjectStoreWrites(factory, 'objectiveEvents', new Error('simulated M2 event-batch write failure')),
      dbName,
    });
    await expect(failingStore.save(command.state, { expectedPreviousRevision: initial.revision }))
      .rejects.toThrow('simulated M2 event-batch write failure');
    failingStore.close();

    const reopened = openSaveStore({ indexedDB: factory, dbName });
    const loaded = await reopened.load(initial.worldId);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') expect(hashWorldState(loaded.state)).toBe(beforeHash);
    expect(await readObjectiveArchive(factory, dbName, initial.worldId)).toEqual(before);
    reopened.close();
  });
});
