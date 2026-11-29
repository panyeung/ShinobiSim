import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { createArchive, validateArchive } from '../../src/persistence/archive';
import { SaveConflictError, openSaveStore } from '../../src/persistence/store';
import { executeCommand } from '../../src/simulation/core/engine';
import { createWorld, hashWorldState } from '../../src/simulation/core/state';
import type { WorldState } from '../../src/simulation/core/types';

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
