import { IDBFactory } from 'fake-indexeddb';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  createArchive,
  createObjectiveEventBatch,
  validateArchive,
} from '../../src/persistence/archive';
import { hashCanonical } from '../../src/simulation/core/hash';
import { SaveConflictError, openSaveStore } from '../../src/persistence/store';
import { executeCommand } from '../../src/simulation/core/engine';
import { createWorld, hashWorldState } from '../../src/simulation/core/state';
import { ENGINE_VERSION, SCHEMA_VERSION, type WorldState } from '../../src/simulation/core/types';
import { createM1TestWorld } from '../fixtures/m1Content';

let dbCounter = 0;
function nextDbName(): string {
  dbCounter += 1;
  return `shinobi-test-${dbCounter}`;
}

function advance(state: WorldState, commandId: string, months: number): WorldState {
  const outcome = executeCommand(state, {
    commandId,
    actorId: state.controllerId,
    expectedRevision: state.revision,
    kind: 'advance',
    payload: { months, interruptionPolicy: 'none' },
  });
  if (outcome.result.status === 'rejected') throw new Error(outcome.result.code);
  return outcome.state;
}

async function openRaw(factory: IDBFactory, dbName: string): Promise<IDBDatabase> {
  return await new Promise((resolve, reject) => {
    const request = factory.open(dbName);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

/**
 * Test double that fails the `worlds` head write once a transaction is open.
 * The checkpoint write and the head write share one transaction, so this proves
 * a mid-transaction failure rolls the whole save back instead of leaving a
 * half-updated head.
 */
function failWorldStorageWrites(factory: IDBFactory): IDBFactory {
  const wrapTransaction = (transaction: IDBTransaction): IDBTransaction =>
    new Proxy(transaction, {
      get(target, property) {
        if (property === 'objectStore') {
          return (name: string) => {
            const store = target.objectStore(name);
            if (name !== 'worlds') return store;
            return new Proxy(store, {
              get(storeTarget, storeProperty) {
                if (storeProperty === 'put') {
                  return () => {
                    throw new Error('simulated head write failure');
                  };
                }
                const value = Reflect.get(storeTarget, storeProperty, storeTarget) as unknown;
                return typeof value === 'function' ? value.bind(storeTarget) : value;
              },
            });
          };
        }
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });

  const wrapDatabase = (database: IDBDatabase): IDBDatabase =>
    new Proxy(database, {
      get(target, property) {
        if (property === 'transaction') {
          return (storeNames: string | string[], mode?: IDBTransactionMode) =>
            wrapTransaction(target.transaction(storeNames, mode));
        }
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });

  return {
    open(name: string, version?: number) {
      const request = factory.open(name, version);
      return new Proxy(request, {
        get(target, property) {
          if (property === 'result') return wrapDatabase(target.result);
          const value = Reflect.get(target, property, target) as unknown;
          return typeof value === 'function' ? value.bind(target) : value;
        },
        set(target, property, value) {
          return Reflect.set(target, property, value, target);
        },
      });
    },
  } as unknown as IDBFactory;
}

function interleaveWriteAfterCheckpointRead(
  factory: IDBFactory,
  write: () => Promise<void>,
  setWriter: (writer: Promise<void>) => void,
): IDBFactory {
  let interleaved = false;
  const wrapDatabase = (database: IDBDatabase): IDBDatabase => new Proxy(database, {
    get(target, property) {
      if (property === 'transaction') {
        return (storeNames: string | string[], mode?: IDBTransactionMode) => {
          const transaction = target.transaction(storeNames, mode);
          return new Proxy(transaction, {
            get(transactionTarget, transactionProperty) {
              if (transactionProperty === 'objectStore') {
                return (name: string) => {
                  const store = transactionTarget.objectStore(name);
                  if (name !== 'checkpoints') return store;
                  return new Proxy(store, {
                    get(storeTarget, storeProperty) {
                      if (storeProperty !== 'index') {
                        const value = Reflect.get(storeTarget, storeProperty, storeTarget) as unknown;
                        return typeof value === 'function' ? value.bind(storeTarget) : value;
                      }
                      return (indexName: string) => {
                        const index = storeTarget.index(indexName);
                        if (indexName !== 'worldId') return index;
                        return new Proxy(index, {
                          get(indexTarget, indexProperty) {
                            if (indexProperty !== 'getAll') {
                              const value = Reflect.get(indexTarget, indexProperty, indexTarget) as unknown;
                              return typeof value === 'function' ? value.bind(indexTarget) : value;
                            }
                            return (...args: unknown[]) => {
                              const request = indexTarget.getAll(...args as [IDBValidKey | IDBKeyRange | null, number?]);
                              return new Proxy(request, {
                                set(requestTarget, requestProperty, value) {
                                  if (requestProperty === 'onsuccess' && typeof value === 'function') {
                                    requestTarget.onsuccess = (event) => {
                                      value.call(requestTarget, event);
                                      if (!interleaved) {
                                        interleaved = true;
                                        setWriter(write());
                                      }
                                    };
                                    return true;
                                  }
                                  return Reflect.set(requestTarget, requestProperty, value, requestTarget);
                                },
                                get(requestTarget, requestProperty) {
                                  const result = Reflect.get(requestTarget, requestProperty, requestTarget) as unknown;
                                  return typeof result === 'function' ? result.bind(requestTarget) : result;
                                },
                              });
                            };
                          },
                        });
                      };
                    },
                  });
                };
              }
              const value = Reflect.get(transactionTarget, transactionProperty, transactionTarget) as unknown;
              return typeof value === 'function' ? value.bind(transactionTarget) : value;
            },
          });
        };
      }
      const value = Reflect.get(target, property, target) as unknown;
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });

  return {
    open(name: string, version?: number) {
      const request = factory.open(name, version);
      return new Proxy(request, {
        get(target, property) {
          if (property === 'result') return wrapDatabase(target.result);
          const value = Reflect.get(target, property, target) as unknown;
          return typeof value === 'function' ? value.bind(target) : value;
        },
        set(target, property, value) {
          return Reflect.set(target, property, value, target);
        },
      });
    },
  } as unknown as IDBFactory;
}

describe('IndexedDB save store', () => {
  it('saves, lists and loads the latest world', async () => {
    const factory = new IDBFactory();
    const dbName = nextDbName();
    const store = openSaveStore({ indexedDB: factory, dbName, now: () => 1000 });
    const state = createWorld({ seed: 'store-roundtrip' });

    const outcome = await store.save(state);
    expect(outcome.revision).toBe(0);
    expect(outcome.checksum).toBe(hashWorldState(state));

    expect(await store.listWorlds()).toEqual([
      { worldId: state.worldId, revision: 0, savedAtEpochMs: 1000, compatibility: 'current' },
    ]);

    const loaded = await store.load(state.worldId);
    expect(loaded.status).toBe('loaded');
    if (loaded.status !== 'loaded') return;
    expect(loaded.state.worldId).toBe(state.worldId);
    expect(hashWorldState(loaded.state)).toBe(hashWorldState(state));
  });

  it('[M1-PROP-01] stores and classifies worlds using the active engine/schema versions', async () => {
    await fc.assert(fc.asyncProperty(fc.integer({ min: 1, max: 0xffff }), async (run) => {
      const store = openSaveStore({ indexedDB: new IDBFactory(), dbName: nextDbName(), now: () => 1 });
      const state = createWorld({ seed: `version-property-${run}` });
      expect(state.engineVersion).toBe(ENGINE_VERSION);
      expect(state.schemaVersion).toBe(SCHEMA_VERSION);
      await store.save(state);
      expect(await store.listWorlds()).toMatchObject([{ worldId: state.worldId, compatibility: 'current' }]);
      const loaded = await store.load(state.worldId);
      expect(loaded.status).toBe('loaded');
      if (loaded.status === 'loaded') {
        expect(loaded.state.engineVersion).toBe(ENGINE_VERSION);
        expect(loaded.state.schemaVersion).toBe(SCHEMA_VERSION);
      }
      store.close();
    }), { seed: 20261105, numRuns: 5 });
  });

  it('loads a consistent head and objective archive while a newer month commits', async () => {
    const factory = new IDBFactory();
    const dbName = nextDbName();
    const initial = createM1TestWorld('load-consistent-snapshot');
    const advanced = advance(initial, 'concurrent-month-commit', 1);
    const initialStore = openSaveStore({ indexedDB: factory, dbName });
    await initialStore.save(initial);

    const archive = createArchive(advanced, 2);
    const delta = advanced.events.filter((event) => event.sequence > initial.eventSequence);
    const batch = createObjectiveEventBatch({
      worldId: advanced.worldId,
      firstSequence: initial.eventSequence + 1,
      lastSequence: advanced.eventSequence,
      revisionBefore: initial.revision,
      revisionAfter: advanced.revision,
      kind: 'month',
      operationId: 'concurrent-month-commit',
      events: delta,
    });
    const raw = await openRaw(factory, dbName);
    let concurrentWrite = Promise.resolve();
    const writeAdvancedHead = () => new Promise<void>((resolve, reject) => {
      const transaction = raw.transaction(
        ['worlds', 'checkpoints', 'objectiveArchives', 'objectiveEvents'],
        'readwrite',
      );
      transaction.objectStore('worlds').put({
        worldId: advanced.worldId,
        revision: advanced.revision,
        savedAtEpochMs: 2,
        archive,
      });
      transaction.objectStore('checkpoints').put({
        checkpointId: `${initial.worldId}@${initial.revision}`,
        worldId: initial.worldId,
        revision: initial.revision,
        savedAtEpochMs: 1,
        archive: createArchive(initial, 1),
      });
      transaction.objectStore('objectiveArchives').put({
        worldId: advanced.worldId,
        formatVersion: 1,
        archiveFloorSequence: advanced.archiveFloorSequence,
        headSequence: advanced.eventSequence,
        legacyEventsUnavailable: advanced.legacyEventsUnavailable,
      });
      transaction.objectStore('objectiveEvents').put(batch);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    const store = openSaveStore({
      indexedDB: interleaveWriteAfterCheckpointRead(factory, writeAdvancedHead, (writer) => {
        concurrentWrite = writer;
      }),
      dbName,
    });

    const loaded = await store.load(initial.worldId);
    await concurrentWrite;
    const latest = await initialStore.load(initial.worldId);

    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') expect(loaded.revision).toBe(initial.revision);
    expect(latest.status).toBe('loaded');
    if (latest.status === 'loaded') expect(latest.revision).toBe(advanced.revision);
    store.close();
    raw.close();
  });

  it('returns empty for unknown worlds', async () => {
    const store = openSaveStore({ indexedDB: new IDBFactory(), dbName: nextDbName(), now: () => 1 });
    expect(await store.load('world_unknown')).toEqual({ status: 'empty' });
  });

  it('keeps a checkpoint and recovers from a corrupted head', async () => {
    const factory = new IDBFactory();
    const dbName = nextDbName();
    const store = openSaveStore({ indexedDB: factory, dbName, now: () => 500 });
    const first = createWorld({ seed: 'recovery' });
    await store.save(first);
    const second = advance(first, 'cmd-1', 1);
    const savedSecond = await store.save(second);
    expect(savedSecond.checkpointCreated).toBe(true);

    const raw = await openRaw(factory, dbName);
    await new Promise<void>((resolve, reject) => {
      const tx = raw.transaction('worlds', 'readwrite');
      tx.objectStore('worlds').put({
        worldId: first.worldId,
        revision: 99,
        savedAtEpochMs: 999,
        archive: { corrupted: true },
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    const loaded = await store.load(first.worldId);
    expect(loaded.status).toBe('recovered');
    if (loaded.status !== 'recovered') return;
    expect(loaded.revision).toBe(0);
    expect(hashWorldState(loaded.state)).toBe(hashWorldState(first));

    const quarantineCount = await new Promise<number>((resolve, reject) => {
      const tx = raw.transaction('quarantine', 'readonly');
      const request = tx.objectStore('quarantine').count();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    expect(quarantineCount).toBe(1);

    raw.close();
  });

  it('reinstalls a recovered checkpoint as the head and keeps listing it', async () => {
    const factory = new IDBFactory();
    const dbName = nextDbName();
    const store = openSaveStore({ indexedDB: factory, dbName, now: () => 500 });
    const first = createWorld({ seed: 'recovery-head' });
    await store.save(first);
    await store.save(advance(first, 'cmd-1', 1));

    const raw = await openRaw(factory, dbName);
    const archiveBeforeRecovery = await new Promise<{ header: unknown; batches: unknown[] }>((resolve, reject) => {
      const tx = raw.transaction(['objectiveArchives', 'objectiveEvents'], 'readonly');
      const header = tx.objectStore('objectiveArchives').get(first.worldId);
      const batches = tx.objectStore('objectiveEvents').index('worldId').getAll(first.worldId);
      tx.oncomplete = () => resolve({ header: header.result, batches: batches.result });
      tx.onerror = () => reject(tx.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = raw.transaction('worlds', 'readwrite');
      tx.objectStore('worlds').put({
        worldId: first.worldId,
        revision: 99,
        savedAtEpochMs: 999,
        archive: { corrupted: true },
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    const recovered = await store.load(first.worldId);
    expect(recovered.status).toBe('recovered');
    if (recovered.status !== 'recovered') return;
    expect(recovered.quarantined).toBe(true);

    expect(await store.listWorlds()).toEqual([
      { worldId: first.worldId, revision: 0, savedAtEpochMs: 500, compatibility: 'current' },
    ]);

    const reloaded = await store.load(first.worldId);
    expect(reloaded.status).toBe('loaded');
    if (reloaded.status === 'loaded') {
      expect(reloaded.revision).toBe(0);
      expect(hashWorldState(reloaded.state)).toBe(hashWorldState(first));
    }

    const quarantineCount = await new Promise<number>((resolve, reject) => {
      const tx = raw.transaction('quarantine', 'readonly');
      const request = tx.objectStore('quarantine').count();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    expect(quarantineCount).toBe(1);

    const quarantine = await new Promise<Array<{ objectiveArchive?: { header: unknown; batches: unknown[] } }>>((resolve, reject) => {
      const tx = raw.transaction('quarantine', 'readonly');
      const request = tx.objectStore('quarantine').getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    expect(quarantine[0]?.objectiveArchive).toEqual(archiveBeforeRecovery);

    const recoveredNext = advance(recovered.state, 'cmd-after-recovery', 1);
    await store.save(recoveredNext, { expectedPreviousRevision: recovered.state.revision });
    const afterRecoverySave = await store.load(first.worldId);
    expect(afterRecoverySave.status).toBe('loaded');
    if (afterRecoverySave.status === 'loaded') {
      expect(hashWorldState(afterRecoverySave.state)).toBe(hashWorldState(recoveredNext));
    }
    raw.close();
  });

  it('refuses checkpoint recovery when the durable archive is damaged and preserves all source records', async () => {
    const factory = new IDBFactory();
    const dbName = nextDbName();
    const store = openSaveStore({ indexedDB: factory, dbName, now: () => 500 });
    const first = createWorld({ seed: 'recovery-corrupt-objective-archive' });
    await store.save(first);
    await store.save(advance(first, 'cmd-archive-tail', 1));

    const raw = await openRaw(factory, dbName);
    await new Promise<void>((resolve, reject) => {
      const tx = raw.transaction('objectiveEvents', 'readwrite');
      const batches = tx.objectStore('objectiveEvents');
      const request = batches.get([first.worldId, 1]);
      request.onsuccess = () => {
        const batch = request.result as { checksum: string };
        batches.put({ ...batch, checksum: `sha256:${'0'.repeat(64)}` });
      };
      request.onerror = () => reject(request.error);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    const archiveBeforeRecovery = await new Promise<unknown>((resolve, reject) => {
      const tx = raw.transaction(['objectiveArchives', 'objectiveEvents'], 'readonly');
      const header = tx.objectStore('objectiveArchives').get(first.worldId);
      const batches = tx.objectStore('objectiveEvents').index('worldId').getAll(first.worldId);
      tx.oncomplete = () => resolve({ header: header.result, batches: batches.result });
      tx.onerror = () => reject(tx.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = raw.transaction('worlds', 'readwrite');
      tx.objectStore('worlds').put({ worldId: first.worldId, revision: 99, savedAtEpochMs: 999, archive: { corrupted: true } });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    expect((await store.load(first.worldId)).status).toBe('corrupt');
    const sourceRecordsAfter = await new Promise<{ head: unknown; objectiveArchive: unknown; quarantined: number }>((resolve, reject) => {
      const tx = raw.transaction(['worlds', 'quarantine', 'objectiveArchives', 'objectiveEvents'], 'readonly');
      const head = tx.objectStore('worlds').get(first.worldId);
      const header = tx.objectStore('objectiveArchives').get(first.worldId);
      const batches = tx.objectStore('objectiveEvents').index('worldId').getAll(first.worldId);
      const quarantined = tx.objectStore('quarantine').count();
      tx.oncomplete = () => resolve({
        head: head.result,
        objectiveArchive: { header: header.result, batches: batches.result },
        quarantined: quarantined.result,
      });
      tx.onerror = () => reject(tx.error);
    });
    expect(sourceRecordsAfter.head).toMatchObject({ archive: { corrupted: true } });
    expect(sourceRecordsAfter.objectiveArchive).toEqual(archiveBeforeRecovery);
    expect(sourceRecordsAfter.quarantined).toBe(0);
    raw.close();
  });

  it('reports corruption when a valid head is behind the durable archive header', async () => {
    const factory = new IDBFactory();
    const dbName = nextDbName();
    const store = openSaveStore({ indexedDB: factory, dbName });
    const initial = createWorld({ seed: 'archive-ahead-of-head' });
    await store.save(initial);
    await store.save(advance(initial, 'archive-ahead-command', 1));

    const raw = await openRaw(factory, dbName);
    await new Promise<void>((resolve, reject) => {
      const tx = raw.transaction('worlds', 'readwrite');
      tx.objectStore('worlds').put({
        worldId: initial.worldId,
        revision: initial.revision,
        savedAtEpochMs: 1,
        archive: createArchive(initial, 1),
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    expect(await store.load(initial.worldId)).toMatchObject({ status: 'corrupt' });
    raw.close();
  });

  it('reports corruption when a current head has no durable archive header', async () => {
    const factory = new IDBFactory();
    const dbName = nextDbName();
    const store = openSaveStore({ indexedDB: factory, dbName });
    const state = createWorld({ seed: 'missing-objective-archive-header' });
    await store.save(state);

    const raw = await openRaw(factory, dbName);
    await new Promise<void>((resolve, reject) => {
      const tx = raw.transaction('objectiveArchives', 'readwrite');
      tx.objectStore('objectiveArchives').delete(state.worldId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    expect(await store.load(state.worldId)).toMatchObject({ status: 'corrupt' });
    raw.close();
  });

  it('[M2-ARCH-02][M2-PROP] refuses checkpoint recovery when a generated current archive header is missing', async () => {
    await fc.assert(fc.asyncProperty(
      fc.tuple(
        fc.integer({ min: 1, max: 5 }),
        fc.constantFrom('header-and-batches' as const, 'header-only' as const, 'batches-only' as const),
      ),
      async ([months, damage]) => {
        const factory = new IDBFactory();
        const dbName = nextDbName();
        const store = openSaveStore({ indexedDB: factory, dbName });
        let state = createWorld({ seed: `missing-header-recovery-${months}` });
        await store.save(state);
        for (let month = 0; month < months; month += 1) {
          state = advance(state, `missing-header-recovery-${months}-${month}`, 1);
          await store.save(state);
        }

        const raw = await openRaw(factory, dbName);
        await new Promise<void>((resolve, reject) => {
          const tx = raw.transaction(['worlds', 'objectiveArchives', 'objectiveEvents'], 'readwrite');
          if (damage !== 'batches-only') tx.objectStore('objectiveArchives').delete(state.worldId);
          if (damage !== 'header-only') {
            const batches = tx.objectStore('objectiveEvents').index('worldId').openCursor(state.worldId);
            batches.onsuccess = () => {
              const cursor = batches.result;
              if (!cursor) return;
              cursor.delete();
              cursor.continue();
            };
          }
          const worlds = tx.objectStore('worlds');
          const headRequest = worlds.get(state.worldId);
          headRequest.onsuccess = () => {
            const head = headRequest.result as { archive: { checksum: string } };
            head.archive.checksum = `sha256:${'0'.repeat(64)}`;
            worlds.put(head);
          };
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });

        expect(await store.load(state.worldId)).toMatchObject({ status: 'corrupt' });
        const records = await new Promise<{ head: unknown; header: unknown; batches: number; checkpoints: number; quarantined: number }>((resolve, reject) => {
          const tx = raw.transaction(['worlds', 'objectiveArchives', 'objectiveEvents', 'checkpoints', 'quarantine'], 'readonly');
          const head = tx.objectStore('worlds').get(state.worldId);
          const header = tx.objectStore('objectiveArchives').get(state.worldId);
          const batches = tx.objectStore('objectiveEvents').index('worldId').count(state.worldId);
          const checkpoints = tx.objectStore('checkpoints').index('worldId').count(state.worldId);
          const quarantined = tx.objectStore('quarantine').count();
          tx.oncomplete = () => resolve({
            head: head.result,
            header: header.result,
            batches: batches.result,
            checkpoints: checkpoints.result,
            quarantined: quarantined.result,
          });
          tx.onerror = () => reject(tx.error);
        });
        expect(records.head).toMatchObject({ revision: state.revision, archive: { checksum: `sha256:${'0'.repeat(64)}` } });
        expect(records.header === undefined).toBe(damage !== 'batches-only');
        expect(records.batches).toBe(damage === 'header-only' ? months : 0);
        expect(records.checkpoints).toBeGreaterThan(0);
        expect(records.quarantined).toBe(0);
        raw.close();
        await store.close();
      },
    ), { seed: 20261130, numRuns: 15 });
  });

  it('rejects orphaned objective archive data when its world head is missing', async () => {
    const factory = new IDBFactory();
    const dbName = nextDbName();
    const store = openSaveStore({ indexedDB: factory, dbName });
    const state = createWorld({ seed: 'orphaned-objective-archive' });
    await store.save(state);

    const raw = await openRaw(factory, dbName);
    await new Promise<void>((resolve, reject) => {
      const tx = raw.transaction('worlds', 'readwrite');
      tx.objectStore('worlds').delete(state.worldId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    await expect(store.readArchivedObjectiveEvents?.(state.worldId)).rejects.toThrow(/head/i);
    raw.close();
  });

  it('rejects every generated orphan archive shape when its world head is missing', async () => {
    await fc.assert(fc.asyncProperty(
      fc.tuple(fc.boolean(), fc.boolean())
        .filter(([keepHeader, keepBatches]) => keepHeader || keepBatches),
      fc.integer({ min: 0, max: 100_000 }),
      async ([keepHeader, keepBatches], seedIndex) => {
        const factory = new IDBFactory();
        const dbName = nextDbName();
        const store = openSaveStore({ indexedDB: factory, dbName });
        const state = createM1TestWorld(`orphan-archive-property-${seedIndex}`);
        await store.save(state);

        const raw = await openRaw(factory, dbName);
        await new Promise<void>((resolve, reject) => {
          const tx = raw.transaction(['worlds', 'objectiveArchives', 'objectiveEvents'], 'readwrite');
          tx.objectStore('worlds').delete(state.worldId);
          if (!keepHeader) tx.objectStore('objectiveArchives').delete(state.worldId);
          if (!keepBatches) {
            const request = tx.objectStore('objectiveEvents').index('worldId').openCursor(state.worldId);
            request.onsuccess = () => {
              const cursor = request.result;
              if (!cursor) return;
              cursor.delete();
              cursor.continue();
            };
            request.onerror = () => reject(request.error);
          }
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });

        try {
          await expect(store.readArchivedObjectiveEvents?.(state.worldId)).rejects.toThrow(/head/i);
        } finally {
          raw.close();
          store.close();
        }
      },
    ), { seed: 20261130, numRuns: 12 });
  });

  it('rejects a durable event with an invalid payload even when its batch checksum matches', async () => {
    const factory = new IDBFactory();
    const dbName = nextDbName();
    const store = openSaveStore({ indexedDB: factory, dbName });
    const state = createM1TestWorld('invalid-durable-event-payload');
    await store.save(state);

    const raw = await openRaw(factory, dbName);
    await new Promise<void>((resolve, reject) => {
      const tx = raw.transaction('objectiveEvents', 'readwrite');
      const objectStore = tx.objectStore('objectiveEvents');
      const request = objectStore.get([state.worldId, 1]);
      request.onsuccess = () => {
        const batch = request.result as {
          events: Array<Record<string, unknown>>;
          checksum: string;
          [key: string]: unknown;
        };
        const events = batch.events.map((event, index) => index === 0
          ? { ...event, payload: null }
          : event);
        const body: Record<string, unknown> = { ...batch, events };
        delete body['checksum'];
        objectStore.put({ ...body, checksum: hashCanonical(body) });
      };
      request.onerror = () => reject(request.error);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    await expect(store.readArchivedObjectiveEvents?.(state.worldId)).rejects.toThrow(/event/i);
    raw.close();
  });

  it('reports a null durable event as corruption instead of throwing during causal validation', async () => {
    const factory = new IDBFactory();
    const dbName = nextDbName();
    const store = openSaveStore({ indexedDB: factory, dbName });
    const state = createM1TestWorld('null-durable-event');
    await store.save(state);

    const raw = await openRaw(factory, dbName);
    await new Promise<void>((resolve, reject) => {
      const tx = raw.transaction('objectiveEvents', 'readwrite');
      const objectStore = tx.objectStore('objectiveEvents');
      const request = objectStore.get([state.worldId, 1]);
      request.onsuccess = () => {
        const batch = request.result as {
          events: unknown[];
          checksum: string;
          [key: string]: unknown;
        };
        const events = batch.events.map((event, index) => index === 0 ? null : event);
        const body: Record<string, unknown> = { ...batch, events };
        delete body['checksum'];
        objectStore.put({ ...body, checksum: hashCanonical(body) });
      };
      request.onerror = () => reject(request.error);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    await expect(store.readArchivedObjectiveEvents?.(state.worldId)).rejects.toThrow(/event/i);
    await expect(store.load(state.worldId)).resolves.toMatchObject({ status: 'corrupt' });
    raw.close();
  });

  it('rejects generated malformed durable events without throwing during validation', async () => {
    const mutations = ['null_event', 'null_payload', 'unknown_type', 'null_causal_refs'] as const;
    await fc.assert(fc.asyncProperty(
      fc.shuffledSubarray([...mutations], { minLength: mutations.length, maxLength: mutations.length }),
      fc.integer({ min: 0, max: 100_000 }),
      async (orderedMutations, seedIndex) => {
        for (const [caseIndex, mutation] of orderedMutations.entries()) {
          const factory = new IDBFactory();
          const dbName = nextDbName();
          const store = openSaveStore({ indexedDB: factory, dbName });
          const state = createM1TestWorld(`malformed-event-property-${seedIndex}-${caseIndex}`);
          await store.save(state);

          const raw = await openRaw(factory, dbName);
          await new Promise<void>((resolve, reject) => {
            const tx = raw.transaction('objectiveEvents', 'readwrite');
            const objectStore = tx.objectStore('objectiveEvents');
            const request = objectStore.get([state.worldId, 1]);
            request.onsuccess = () => {
              const batch = request.result as {
                events: unknown[];
                checksum: string;
                [key: string]: unknown;
              };
              const events = batch.events.map((event, index) => {
                if (index !== 0) return event;
                if (mutation === 'null_event') return null;
                const record = event as Record<string, unknown>;
                if (mutation === 'null_payload') return { ...record, payload: null };
                if (mutation === 'unknown_type') return { ...record, type: 'unknown_event' };
                return { ...record, causalRefs: null };
              });
              const body: Record<string, unknown> = { ...batch, events };
              delete body['checksum'];
              objectStore.put({ ...body, checksum: hashCanonical(body) });
            };
            request.onerror = () => reject(request.error);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
          });

          try {
            await expect(store.readArchivedObjectiveEvents?.(state.worldId)).rejects.toThrow(/event/i);
            await expect(store.load(state.worldId)).resolves.toMatchObject({ status: 'corrupt' });
          } finally {
            raw.close();
            store.close();
          }
        }
      },
    ), { seed: 20261130, numRuns: 3 });
  });

  it('reports corruption when a checksum-valid durable batch has an unresolved causal reference', async () => {
    const factory = new IDBFactory();
    const dbName = nextDbName();
    const store = openSaveStore({ indexedDB: factory, dbName });
    const state = createM1TestWorld('unresolved-durable-event-cause');
    await store.save(state);

    const raw = await openRaw(factory, dbName);
    await new Promise<void>((resolve, reject) => {
      const tx = raw.transaction('objectiveEvents', 'readwrite');
      const objectStore = tx.objectStore('objectiveEvents');
      const request = objectStore.get([state.worldId, 1]);
      request.onsuccess = () => {
        const batch = request.result as {
          events: Array<Record<string, unknown>>;
          checksum: string;
          [key: string]: unknown;
        };
        const events = batch.events.map((event, index) => index === batch.events.length - 1
          ? { ...event, causalRefs: ['evt_999999'] }
          : event);
        const body: Record<string, unknown> = { ...batch, events };
        delete body['checksum'];
        objectStore.put({ ...body, checksum: hashCanonical(body) });
      };
      request.onerror = () => reject(request.error);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    expect(await store.load(state.worldId)).toMatchObject({ status: 'corrupt' });
    raw.close();
  });

  it('refuses to overwrite a head that another writer advanced', async () => {
    const factory = new IDBFactory();
    const dbName = nextDbName();
    const tabA = openSaveStore({ indexedDB: factory, dbName, now: () => 1 });
    const tabB = openSaveStore({ indexedDB: factory, dbName, now: () => 2 });
    const base = createWorld({ seed: 'conflict-guard' });

    await tabA.save(base, { expectedPreviousRevision: null });
    const later = advance(base, 'cmd-a', 2);
    await tabA.save(later, { expectedPreviousRevision: 0 });

    await expect(tabB.save(base, { expectedPreviousRevision: null })).rejects.toBeInstanceOf(
      SaveConflictError,
    );
    await expect(tabB.save(base, { expectedPreviousRevision: 0 })).rejects.toMatchObject({
      code: 'SAVE_CONFLICT',
      expectedRevision: 0,
      currentRevision: 2,
    });

    const unchanged = await tabB.load(base.worldId);
    expect(unchanged.status).toBe('loaded');
    if (unchanged.status === 'loaded') expect(unchanged.revision).toBe(2);

    const next = advance(later, 'cmd-b', 1);
    const saved = await tabB.save(next, { expectedPreviousRevision: 2 });
    expect(saved.revision).toBe(3);
    tabA.close();
    tabB.close();
  });

  it('[M0-PROP-03] rejects stale writers without replacing any newer revision', async () => {
    await fc.assert(fc.asyncProperty(fc.integer({ min: 1, max: 5 }), async (months) => {
      const factory = new IDBFactory();
      const dbName = nextDbName();
      const firstWriter = openSaveStore({ indexedDB: factory, dbName, now: () => 1 });
      const staleWriter = openSaveStore({ indexedDB: factory, dbName, now: () => 2 });
      const base = createWorld({ seed: `stale-writer-property-${months}` });
      await firstWriter.save(base, { expectedPreviousRevision: null });
      const newer = advance(base, `advance-${months}`, months);
      await firstWriter.save(newer, { expectedPreviousRevision: base.revision });

      await expect(staleWriter.save(base, { expectedPreviousRevision: base.revision }))
        .rejects.toMatchObject({ code: 'SAVE_CONFLICT' });
      const current = await staleWriter.load(base.worldId);
      expect(current.status).toBe('loaded');
      if (current.status === 'loaded') {
        expect(current.revision).toBe(months);
        expect(hashWorldState(current.state)).toBe(hashWorldState(newer));
      }
      firstWriter.close();
      staleWriter.close();
    }), { seed: 20261106, numRuns: 4 });
  });

  it('[M0-PROP-04] checkpoint recovery always reinstalls the last durable checkpoint', async () => {
    await fc.assert(fc.asyncProperty(fc.integer({ min: 1, max: 4 }), async (months) => {
      const factory = new IDBFactory();
      const dbName = nextDbName();
      const store = openSaveStore({ indexedDB: factory, dbName, now: () => 500 });
      const checkpoint = createWorld({ seed: `recovery-property-${months}` });
      await store.save(checkpoint);
      await store.save(advance(checkpoint, `recovery-advance-${months}`, months));

      const raw = await openRaw(factory, dbName);
      await new Promise<void>((resolve, reject) => {
        const transaction = raw.transaction('worlds', 'readwrite');
        transaction.objectStore('worlds').put({
          worldId: checkpoint.worldId,
          revision: months + 100,
          savedAtEpochMs: 999,
          archive: { corrupted: true },
        });
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
      });

      const recovered = await store.load(checkpoint.worldId);
      expect(recovered.status).toBe('recovered');
      if (recovered.status === 'recovered') {
        expect(recovered.state.revision).toBe(checkpoint.revision);
        expect(hashWorldState(recovered.state)).toBe(hashWorldState(checkpoint));
      }
      expect(await store.listWorlds()).toMatchObject([{ worldId: checkpoint.worldId, revision: 0 }]);
      expect((await store.load(checkpoint.worldId)).status).toBe('loaded');
      raw.close();
      store.close();
    }), { seed: 20261107, numRuns: 3 });
  });

  it('reports corruption without overwriting the damaged head when no checkpoint exists', async () => {
    const factory = new IDBFactory();
    const dbName = nextDbName();
    const store = openSaveStore({ indexedDB: factory, dbName, now: () => 100 });
    const state = createWorld({ seed: 'no-checkpoint' });
    await store.save(state);
    const raw = await openRaw(factory, dbName);
    await new Promise<void>((resolve, reject) => {
      const tx = raw.transaction('worlds', 'readwrite');
      tx.objectStore('worlds').put({
        worldId: state.worldId,
        revision: 1,
        savedAtEpochMs: 1,
        archive: 'not-an-archive',
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    const loaded = await store.load(state.worldId);
    expect(loaded.status).toBe('corrupt');

    const stillThere = await new Promise<boolean>((resolve, reject) => {
      const tx = raw.transaction('worlds', 'readonly');
      const request = tx.objectStore('worlds').get(state.worldId);
      request.onsuccess = () => resolve(request.result !== undefined);
      request.onerror = () => reject(request.error);
    });
    expect(stillThere).toBe(true);
    raw.close();
  });

  it('refuses to write an invalid state, leaving the previous head intact', async () => {
    const store = openSaveStore({ indexedDB: new IDBFactory(), dbName: nextDbName(), now: () => 10 });
    const state = createWorld({ seed: 'failed-save' });
    await store.save(state);

    const broken = structuredClone(state) as WorldState;
    broken.tickCount = 99;
    await expect(store.save(broken)).rejects.toThrow();

    const loaded = await store.load(state.worldId);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') expect(hashWorldState(loaded.state)).toBe(hashWorldState(state));
  });

  it('is idempotent for an identical save', async () => {
    const factory = new IDBFactory();
    const dbName = nextDbName();
    const store = openSaveStore({ indexedDB: factory, dbName, now: () => 20 });
    const state = createWorld({ seed: 'idempotent-save' });
    const first = await store.save(state);
    const second = await store.save(state);
    expect(first.checkpointCreated).toBe(false);
    expect(second.checkpointCreated).toBe(false);
    expect(await store.listWorlds()).toHaveLength(1);

    const raw = await openRaw(factory, dbName);
    const checkpointCount = await new Promise<number>((resolve, reject) => {
      const tx = raw.transaction('checkpoints', 'readonly');
      const request = tx.objectStore('checkpoints').count();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    expect(checkpointCount).toBe(0);
    raw.close();
    store.close();
  });

  it('[PER-06] save and load preserve canonical state across a store reopen', async () => {
    const factory = new IDBFactory();
    const dbName = nextDbName();
    const state = advance(createWorld({ seed: 'reopen-store' }), 'cmd-reopen', 4);

    const store = openSaveStore({ indexedDB: factory, dbName, now: () => 40 });
    await store.save(state);
    store.close();

    const reopened = openSaveStore({ indexedDB: factory, dbName, now: () => 50 });
    const loaded = await reopened.load(state.worldId);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      expect(loaded.worldId).toBe(state.worldId);
      expect(loaded.revision).toBe(4);
      expect(hashWorldState(loaded.state)).toBe(hashWorldState(state));
    }
    reopened.close();
  });

  it('[PER-08] keeps the previous head when the head write fails inside the transaction', async () => {
    const factory = new IDBFactory();
    const dbName = nextDbName();
    const base = createWorld({ seed: 'failed-transaction' });

    const store = openSaveStore({ indexedDB: factory, dbName, now: () => 60 });
    await store.save(base);
    store.close();

    const failing = openSaveStore({
      indexedDB: failWorldStorageWrites(factory),
      dbName,
      now: () => 61,
    });
    await expect(failing.save(advance(base, 'cmd-fail', 1))).rejects.toThrow(
      /simulated head write failure/,
    );
    failing.close();

    const reopened = openSaveStore({ indexedDB: factory, dbName, now: () => 62 });
    expect(await reopened.listWorlds()).toEqual([
      { worldId: base.worldId, revision: 0, savedAtEpochMs: 60, compatibility: 'current' },
    ]);
    const loaded = await reopened.load(base.worldId);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      expect(loaded.revision).toBe(0);
      expect(hashWorldState(loaded.state)).toBe(hashWorldState(base));
    }
    reopened.close();
  });

  it('[PER-14] imports one world without overwriting unrelated world ids', async () => {
    const store = openSaveStore({ indexedDB: new IDBFactory(), dbName: nextDbName(), now: () => 70 });
    const kept = advance(createWorld({ seed: 'kept-world' }), 'cmd-kept', 2);
    const incoming = createWorld({ seed: 'incoming-world' });

    await store.save(kept);
    await store.save(validateArchive(createArchive(incoming, 70)));

    expect(await store.listWorlds()).toHaveLength(2);
    const keptLoaded = await store.load(kept.worldId);
    expect(keptLoaded.status).toBe('loaded');
    if (keptLoaded.status === 'loaded') {
      expect(keptLoaded.revision).toBe(2);
      expect(hashWorldState(keptLoaded.state)).toBe(hashWorldState(kept));
    }
    const importedLoaded = await store.load(incoming.worldId);
    expect(importedLoaded.status).toBe('loaded');
    store.close();
  });

  it('[M2-ARCH-03][M2-PROP-01] does not treat a checksum-corrupt existing archive as an identical import', async () => {
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 0, max: 0xffff_ffff }),
      async (checksumSeed) => {
        const factory = new IDBFactory();
        const dbName = nextDbName();
        const store = openSaveStore({ indexedDB: factory, dbName });
        const state = createM1TestWorld(`portable-corrupt-idempotency-${checksumSeed}`);
        await store.save(state);

        const raw = await openRaw(factory, dbName);
        await new Promise<void>((resolve, reject) => {
          const tx = raw.transaction('objectiveEvents', 'readwrite');
          const batches = tx.objectStore('objectiveEvents');
          const request = batches.get([state.worldId, state.archiveFloorSequence]);
          request.onsuccess = () => {
            const batch = request.result as { checksum: string; [key: string]: unknown };
            const wrongChecksum = `sha256:${checksumSeed.toString(16).padStart(8, '0').repeat(8)}`;
            batches.put({ ...batch, checksum: wrongChecksum === batch.checksum
              ? `sha256:${'0'.repeat(64)}`
              : wrongChecksum });
          };
          request.onerror = () => reject(request.error);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });

        try {
          await expect(store.installPortableWorld?.(state, state.events)).rejects.toThrow(/archive|corrupt/i);
        } finally {
          raw.close();
          store.close();
        }
      },
    ), { seed: 20261130, numRuns: 5 });
  });

  it('[M2-ARCH-02] classifies a stored state with a dangling completed-teaching event as corrupt', async () => {
    const factory = new IDBFactory();
    const dbName = nextDbName();
    const store = openSaveStore({ indexedDB: factory, dbName });
    const state = createM1TestWorld('dangling-stored-teaching-reference');
    const [teacher, learner] = state.characters;
    if (!teacher || !learner) throw new Error('Expected the M1 test roster');
    const invalid = structuredClone(state);
    invalid.completedTeachings.push({
      teacherId: teacher.characterId,
      learnerId: learner.characterId,
      eventId: 'evt_missing0',
      completedMonthIndex: 0,
    });

    await store.save(state);
    const raw = await openRaw(factory, dbName);
    await new Promise<void>((resolve, reject) => {
      const transaction = raw.transaction('worlds', 'readwrite');
      const worlds = transaction.objectStore('worlds');
      const request = worlds.get(state.worldId);
      request.onsuccess = () => {
        const record = request.result as { savedAtEpochMs: number; [key: string]: unknown };
        worlds.put({ ...record, archive: createArchive(invalid, record.savedAtEpochMs) });
      };
      request.onerror = () => reject(request.error);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });

    try {
      const loaded = await store.load(state.worldId);
      expect(loaded.status).toBe('corrupt');
    } finally {
      raw.close();
      store.close();
    }
  });

  it('[M2-ARCH-02][M2-PROP] rejects saves with any generated dangling teaching projection reference', async () => {
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 0, max: 0xffff_ffff }),
      async (referenceSeed) => {
        const store = openSaveStore({ indexedDB: new IDBFactory(), dbName: nextDbName() });
        const state = createM1TestWorld(`dangling-save-reference-${referenceSeed}`);
        const [teacher, learner] = state.characters;
        if (!teacher || !learner) throw new Error('Expected the M1 test roster');
        const invalid = structuredClone(state);
        invalid.completedTeachings.push({
          teacherId: teacher.characterId,
          learnerId: learner.characterId,
          eventId: `evt_missing${referenceSeed.toString(16)}`,
          completedMonthIndex: 0,
        });

        try {
          await expect(store.save(invalid)).rejects.toThrow(/event reference|archive|invalid/i);
          expect((await store.load(state.worldId)).status).toBe('empty');
        } finally {
          store.close();
        }
      },
    ), { seed: 20261130, numRuns: 5 });
  });

  it('[M2-ARCH-02][M2-PROP] validates projections before the identical-save shortcut', async () => {
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 0, max: 0xffff_ffff }),
      async (referenceSeed) => {
        const factory = new IDBFactory();
        const dbName = nextDbName();
        const store = openSaveStore({ indexedDB: factory, dbName });
        const state = createM1TestWorld(`dangling-identical-reference-${referenceSeed}`);
        const [teacher, learner] = state.characters;
        if (!teacher || !learner) throw new Error('Expected the M1 test roster');
        await store.save(state);
        const invalid = structuredClone(state);
        invalid.completedTeachings.push({
          teacherId: teacher.characterId,
          learnerId: learner.characterId,
          eventId: `evt_missing${referenceSeed.toString(16)}`,
          completedMonthIndex: 0,
        });

        const raw = await openRaw(factory, dbName);
        await new Promise<void>((resolve, reject) => {
          const tx = raw.transaction('worlds', 'readwrite');
          const worlds = tx.objectStore('worlds');
          const request = worlds.get(state.worldId);
          request.onsuccess = () => {
            const record = request.result as { savedAtEpochMs: number; [key: string]: unknown };
            worlds.put({ ...record, archive: createArchive(invalid, record.savedAtEpochMs) });
          };
          request.onerror = () => reject(request.error);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });

        try {
          await expect(store.save(invalid)).rejects.toThrow(/event reference|archive|invalid/i);
          expect((await store.load(state.worldId)).status).toBe('corrupt');
        } finally {
          raw.close();
          store.close();
        }
      },
    ), { seed: 20261130, numRuns: 5 });
  });

  it('accepts state that came through a validated archive', async () => {
    const store = openSaveStore({ indexedDB: new IDBFactory(), dbName: nextDbName(), now: () => 30 });
    const state = createWorld({ seed: 'archive-store' });
    const archive = createArchive(state, 30);
    const saved = await store.save(validateArchive(archive));
    expect(saved.revision).toBe(0);
  });

  it('resumes to the same hash as an uninterrupted run', async () => {
    const store = openSaveStore({ indexedDB: new IDBFactory(), dbName: nextDbName(), now: () => 40 });
    const base = createWorld({ seed: 'resume-seed' });
    const halfway = advance(base, 'cmd-a', 5);
    await store.save(halfway);

    const loaded = await store.load(halfway.worldId);
    expect(loaded.status).toBe('loaded');
    if (loaded.status !== 'loaded') return;

    const resumed = advance(loaded.state, 'cmd-b', 5);
    const uninterrupted = advance(halfway, 'cmd-b', 5);
    expect(hashWorldState(resumed)).toBe(hashWorldState(uninterrupted));
  });
});
