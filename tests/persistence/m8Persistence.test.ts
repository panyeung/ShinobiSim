import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { advanceM8Month, type M8ArchiveBudgetContext } from '../../src/simulation/core/m8Engine';
import { createM8ContentRegistry, m8Content } from '../../src/simulation/core/m8Content';
import { createM8World } from '../../src/simulation/core/m8WorldCreation';
import { HASH_VERSION, hashCanonical } from '../../src/simulation/core/hash';
import { compareStableIds } from '../../src/simulation/core/ids';
import { createM8WorldStateSchema, hashM8WorldState } from '../../src/simulation/core/m8State';
import {
  M8_CHECKPOINTS_PER_BRANCH,
  M8_INDEXEDDB_BRANCHES_STORE,
  M8_INDEXEDDB_CHECKPOINTS_STORE,
  M8_INDEXEDDB_DATABASE_NAME,
  M8_INDEXEDDB_DATABASE_VERSION,
  M8_INDEXEDDB_QUARANTINE_STORE,
  M8_INDEXEDDB_SNAPSHOTS_STORE,
  M8_INDEXEDDB_WORLDS_STORE,
  type M8WorldState,
} from '../../src/simulation/core/m8Types';
import { createM6WorldStateSchema } from '../../src/simulation/core/m6State';
import { M5_OFFICE_PROVINCE_BY_ID, createM5WorldStateSchema } from '../../src/simulation/core/m5State';
import { createM4WorldStateSchema } from '../../src/simulation/core/m4State';
import { m3WorldStateSchema, worldEventSchema, worldStateSchema } from '../../src/simulation/core/types';
import { m4ArchiveEventSchema } from '../../src/simulation/core/m4Types';
import { m5ArchiveEventSchema } from '../../src/simulation/core/m5Types';
import { m6ArchiveEventSchema } from '../../src/simulation/core/m6Types';
import { m7ArchiveEventSchema, m7EmittedEventSchema } from '../../src/simulation/core/m7Types';
import { createM7ContentRegistry, m7Content } from '../../src/simulation/core/m7Content';
import { createM3MapRegistry } from '../../src/simulation/core/registry';
import { createM4Registry, m4Content } from '../../src/simulation/core/m4Content';
import {
  ArchiveError,
  SAVE_FORMAT,
  parseM3PortableArchive,
  parsePortableArchive,
} from '../../src/persistence/archive';
import { validateM0Archive } from '../../src/persistence/legacyM0';
import { validateM1Archive } from '../../src/persistence/legacyM1';
import {
  parseM4PortableArchive,
  validateM4DurableHeaderV3,
  validateM4PortableHistoryV3,
} from '../../src/persistence/m4Archive';
import {
  parseM5PortableArchive,
  validateM5DurableHeaderV4,
  validateM5PortableHistoryV4,
} from '../../src/persistence/m5Archive';
import {
  parseM6PortableArchive,
  validateM6DurableHeaderV5,
  validateM6PortableHistoryV5,
} from '../../src/persistence/m6Archive';
import {
  parseM7PortableArchive,
  validateM7DurableHeaderV6,
  validateM7PortableHistoryV6,
} from '../../src/persistence/m7Archive';
import {
  M8ArchiveError,
  createM8PortableArchive,
  createM8PortableHistoryV7,
  decodeM8PortableArchive,
  encodeM8PortableArchive,
  parseM8PortableArchive,
  validateM8ArchiveState,
  type M8PortableArchiveBranch,
  type M8PortableHistoryV7,
} from '../../src/persistence/m8Archive';
import {
  M8SaveConflictError,
  openM8SaveStore,
  type M8SaveStore,
} from '../../src/persistence/m8Store';

const REGISTRY = createM8ContentRegistry();
const M7_REGISTRY = createM7ContentRegistry();
const M8_SCHEMA = createM8WorldStateSchema();
const DEFAULT_BRANCH: M8PortableArchiveBranch = {
  branchId: 'main',
  label: '主线',
  parentBranchId: null,
  forkRevision: null,
};
const ALL_STORES = [
  M8_INDEXEDDB_WORLDS_STORE,
  M8_INDEXEDDB_CHECKPOINTS_STORE,
  M8_INDEXEDDB_QUARANTINE_STORE,
  M8_INDEXEDDB_SNAPSHOTS_STORE,
  M8_INDEXEDDB_BRANCHES_STORE,
] as const;

function freshWorld(seed: string): M8WorldState {
  const state = createM8World({ seed, registry: REGISTRY });
  const parsed = M8_SCHEMA.safeParse(state);
  if (!parsed.success) throw new Error(`invalid M8 world: ${parsed.error.message}`);
  return state;
}

function withRevision(state: M8WorldState, revision: number): M8WorldState {
  const next = structuredClone(state);
  next.revision = revision;
  return next;
}

function contractFactsFor(state: M8WorldState): Record<string, unknown> {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }]));
}

function nextArchive(state: M8WorldState): M8ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: contractFactsFor(state) as M8ArchiveBudgetContext['contractFactsById'],
    budget: {
      monthIndex,
      targetMonthStatus: 'next',
      unclassifiedLegacyEvents: 0,
      emissions: [],
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId).sort(compareStableIds),
      ledgerEntryCount: 0,
      retainedLedgerSuffixCount: state.economy.ledger
        .filter((entry) => entry.monthIndex >= monthIndex - 1).length,
    },
  };
}

function advanceOnce(state: M8WorldState): M8WorldState {
  const outcome = advanceM8Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
  if (outcome.result.status !== 'applied') {
    throw new Error(`M8 month did not apply: ${JSON.stringify(outcome.result)}`);
  }
  return outcome.state;
}

function buildHistory(state: M8WorldState): M8PortableHistoryV7 {
  const marker = state.events.find((event) =>
    event.sequence === state.worldUpgradedSequence
    && event.type === 'world_upgraded'
    && (event as { readonly eventFormatVersion?: number }).eventFormatVersion === 8) as unknown as {
      readonly id: string;
      readonly payload: {
        readonly sourceWorldId: string;
        readonly sourceArchiveFloorSequence: number;
        readonly sourceLegacyEventsUnavailable: number;
        readonly sourceHistoryDigest: string;
        readonly migrationId: string;
      };
    };
  if (!marker) throw new Error('fixture is missing its v8 world_upgraded marker');
  return createM8PortableHistoryV7({
    formatVersion: 7,
    worldId: state.worldId,
    hashAlgorithm: HASH_VERSION,
    sourceWorldId: marker.payload.sourceWorldId,
    sourceArchiveFloorSequence: marker.payload.sourceArchiveFloorSequence,
    sourceLegacyEventsUnavailable: marker.payload.sourceLegacyEventsUnavailable,
    sourceHistoryDigest: marker.payload.sourceHistoryDigest,
    migrationId: marker.payload.migrationId,
    worldUpgradedEventId: marker.id,
    worldUpgradedSequence: state.worldUpgradedSequence,
    archiveFloorSequence: state.archiveFloorSequence,
    headSequence: state.eventSequence,
    legacyEventsUnavailable: state.legacyEventsUnavailable,
    contractFactsStartSequence: state.contractFactsStartSequence,
    events: state.events,
  });
}

function buildArchiveText(state: M8WorldState, branch: M8PortableArchiveBranch = DEFAULT_BRANCH): string {
  const history = buildHistory(state);
  const archive = createM8PortableArchive({
    state,
    objectiveHistory: history,
    branch,
    exportedAtEpochMs: 1_700_000_000_000,
    compression: 'none',
  });
  return JSON.stringify(archive);
}

async function openRaw(factory: IDBFactory, dbName: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(dbName);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

async function snapshotStores(
  factory: IDBFactory,
  dbName = M8_INDEXEDDB_DATABASE_NAME,
): Promise<Record<string, unknown[]>> {
  const database = await openRaw(factory, dbName);
  try {
    return await new Promise<Record<string, unknown[]>>((resolve, reject) => {
      const transaction = database.transaction([...ALL_STORES], 'readonly');
      const output: Record<string, unknown[]> = {};
      for (const storeName of ALL_STORES) {
        const request = transaction.objectStore(storeName).getAll();
        request.onsuccess = () => { output[storeName] = request.result as unknown[]; };
        request.onerror = () => reject(request.error);
      }
      transaction.oncomplete = () => resolve(output);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

async function snapshotM8Raw(factory: IDBFactory, dbName = M8_INDEXEDDB_DATABASE_NAME): Promise<Record<string, unknown[]>> {
  return snapshotStores(factory, dbName);
}

async function rawStoreWrite(
  factory: IDBFactory,
  storeName: string,
  run: (store: IDBObjectStore) => void,
  dbName = M8_INDEXEDDB_DATABASE_NAME,
): Promise<void> {
  const database = await openRaw(factory, dbName);
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(storeName, 'readwrite');
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
      run(transaction.objectStore(storeName));
    });
  } finally {
    database.close();
  }
}

async function rawStoreGet(
  factory: IDBFactory,
  storeName: string,
  key: IDBValidKey,
  dbName = M8_INDEXEDDB_DATABASE_NAME,
): Promise<unknown> {
  const database = await openRaw(factory, dbName);
  try {
    return await new Promise<unknown>((resolve, reject) => {
      const transaction = database.transaction(storeName, 'readonly');
      const request = transaction.objectStore(storeName).get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    database.close();
  }
}

function failObjectStoreWrites(
  factory: IDBFactory,
  targetStoreName: string,
  error: Error,
  method: 'put' | 'add' = 'put',
): IDBFactory {
  const wrapTransaction = (transaction: IDBTransaction): IDBTransaction =>
    new Proxy(transaction, {
      get(target, property) {
        if (property === 'objectStore') {
          return (name: string) => {
            const store = target.objectStore(name);
            if (name !== targetStoreName) return store;
            return new Proxy(store, {
              get(storeTarget, storeProperty) {
                if (storeProperty === method) {
                  return () => { throw error; };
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

async function requireLoaded(store: M8SaveStore, worldId: string, branchId: string) {
  const loaded = await store.loadM8(worldId, branchId, REGISTRY);
  if (loaded.status !== 'loaded') {
    throw new Error(`expected loaded ${worldId}#${branchId} but got ${loaded.status}`);
  }
  return loaded;
}

describe('M8 IndexedDB schema and per-worldKey persistence (M8-P-01, M8-P-07)', () => {
  it('[M8-P-01] creates shinobi-chronicles-m8 v1 with the five stores, saves and reopens each worldKey independently', async () => {
    const factory = new IDBFactory();
    const dbName = 'm8-persist-round-trip';
    const store = openM8SaveStore({ indexedDB: factory, dbName, now: () => 100 });
    const state = freshWorld('m8-persist-round-trip');
    const worldId = state.worldId;
    const mainKey = `${worldId}#main`;

    const saved = await store.save(state, state.events, REGISTRY, {
      worldId,
      branchId: 'main',
      expectedPreviousRevision: null,
    });
    expect(saved.worldKey).toBe(mainKey);
    expect(saved.revision).toBe(state.revision);
    expect(saved.checksum).toBe(hashCanonical(state));
    expect(saved.savedAtEpochMs).toBe(100);
    expect(saved.checkpointCreated).toBe(false);

    const branch = await store.createBranch({ worldId, branchId: 'main', label: '支线一', from: 'head' });
    expect(branch.worldKey).toBe(`${worldId}#${branch.branchId}`);
    expect(branch.parentBranchId).toBe('main');
    expect(branch.forkRevision).toBe(state.revision);

    const advanced = advanceOnce(state);
    const savedMain = await store.save(advanced, advanced.events, REGISTRY, {
      worldId,
      branchId: 'main',
      expectedPreviousRevision: state.revision,
    });
    expect(savedMain.revision).toBe(advanced.revision);
    expect(savedMain.checkpointCreated).toBe(true);
    store.close();

    const database = await openRaw(factory, dbName);
    try {
      expect(database.version).toBe(M8_INDEXEDDB_DATABASE_VERSION);
      expect(M8_INDEXEDDB_DATABASE_NAME).toBe('shinobi-chronicles-m8');
      expect(M8_INDEXEDDB_DATABASE_VERSION).toBe(1);
      expect([...database.objectStoreNames].sort(compareStableIds)).toEqual([...ALL_STORES].sort(compareStableIds));
      const worlds = database.transaction(M8_INDEXEDDB_WORLDS_STORE, 'readonly').objectStore(M8_INDEXEDDB_WORLDS_STORE);
      expect(worlds.keyPath).toBe('worldKey');
      const checkpoints = database.transaction(M8_INDEXEDDB_CHECKPOINTS_STORE, 'readonly')
        .objectStore(M8_INDEXEDDB_CHECKPOINTS_STORE);
      expect(checkpoints.keyPath).toBe('checkpointId');
      expect([...checkpoints.indexNames]).toEqual(['worldKey']);
      expect(checkpoints.index('worldKey').keyPath).toBe('worldKey');
      const quarantine = database.transaction(M8_INDEXEDDB_QUARANTINE_STORE, 'readonly')
        .objectStore(M8_INDEXEDDB_QUARANTINE_STORE);
      expect(quarantine.autoIncrement).toBe(true);
      const snapshots = database.transaction(M8_INDEXEDDB_SNAPSHOTS_STORE, 'readonly')
        .objectStore(M8_INDEXEDDB_SNAPSHOTS_STORE);
      expect(snapshots.keyPath).toBe('snapshotId');
      expect([...snapshots.indexNames]).toEqual(['worldKey']);
      expect(snapshots.index('worldKey').keyPath).toBe('worldKey');
      const branches = database.transaction(M8_INDEXEDDB_BRANCHES_STORE, 'readonly')
        .objectStore(M8_INDEXEDDB_BRANCHES_STORE);
      expect(branches.keyPath).toBe('worldKey');
      expect([...branches.indexNames]).toEqual(['worldId']);
      expect(branches.index('worldId').keyPath).toBe('worldId');
      expect(branches.index('worldId').unique).toBe(false);
      expect(branches.index('worldId').multiEntry).toBe(false);
    } finally {
      database.close();
    }

    const reopened = openM8SaveStore({ indexedDB: factory, dbName, now: () => 200 });
    const loadedMain = await requireLoaded(reopened, worldId, 'main');
    const loadedBranch = await requireLoaded(reopened, worldId, branch.branchId);
    expect(loadedMain.worldKey).toBe(mainKey);
    expect(loadedMain.revision).toBe(advanced.revision);
    expect(loadedMain.monthIndex).toBe(advanced.clock.monthIndex);
    expect(hashM8WorldState(loadedMain.state)).toBe(hashM8WorldState(advanced));
    expect(loadedMain.state.events).toEqual(advanced.events);
    expect(loadedMain.history.events).toEqual(advanced.events);
    expect(loadedMain.header.branchId).toBe('main');
    expect(loadedMain.header.parentBranchId).toBeNull();
    expect(loadedMain.header.forkRevision).toBeNull();

    expect(loadedBranch.worldKey).toBe(branch.worldKey);
    expect(loadedBranch.revision).toBe(state.revision);
    expect(hashM8WorldState(loadedBranch.state)).toBe(hashM8WorldState(state));
    expect(loadedBranch.header.branchId).toBe(branch.branchId);
    expect(loadedBranch.header.parentBranchId).toBe('main');
    expect(loadedBranch.header.forkRevision).toBe(state.revision);
    expect(loadedBranch.history.events).toEqual(state.events);

    const stored = await reopened.listStored(REGISTRY);
    expect(stored.map((item) => item.worldKey).sort(compareStableIds)).toEqual([mainKey, branch.worldKey].sort(compareStableIds));
    expect(stored.every((item) => item.compatibility === 'current')).toBe(true);
    expect((await reopened.readArchivedEvents(worldId, 'main', REGISTRY))).toEqual(advanced.events);
    reopened.close();
  });

  it('[M8-P-07] keyPath worldKey keeps every world main coexisting, while the old branchId keyPath overwrites it (red-phase control)', async () => {
    // Executable old-definition control fixture: the superseded keyPath 'branchId' loses world A's main.
    const controlFactory = new IDBFactory();
    const controlName = 'm8-old-branch-keypath-control';
    const openControl = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = controlFactory.open(controlName, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        const oldBranches = db.createObjectStore('m8Branches', { keyPath: 'branchId' });
        oldBranches.createIndex('worldId', 'worldId');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = openControl.transaction('m8Branches', 'readwrite');
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.objectStore('m8Branches').put({ branchId: 'main', worldId: 'world_A', worldKey: 'world_A#main' });
        tx.objectStore('m8Branches').put({ branchId: 'main', worldId: 'world_B', worldKey: 'world_B#main' });
      });
      const oldRead = await new Promise<{ all: unknown[]; aByWorldId: unknown[] }>((resolve, reject) => {
        const tx = openControl.transaction('m8Branches', 'readonly');
        const all = tx.objectStore('m8Branches').getAll();
        const aByWorldId = tx.objectStore('m8Branches').index('worldId').getAll('world_A');
        tx.oncomplete = () => resolve({ all: all.result as unknown[], aByWorldId: aByWorldId.result as unknown[] });
        tx.onerror = () => reject(tx.error);
      });
      expect(oldRead.all).toHaveLength(1);
      expect(oldRead.all[0]).toMatchObject({ branchId: 'main', worldId: 'world_B' });
      expect(oldRead.aByWorldId).toEqual([]);
    } finally {
      openControl.close();
    }

    // Corrected contract: both worlds keep their own main branch record.
    const factory = new IDBFactory();
    const dbName = 'm8-persist-multi-world-main';
    const store = openM8SaveStore({ indexedDB: factory, dbName, now: () => 10 });
    const worldA = freshWorld('m8-multi-world-a');
    const worldB = freshWorld('m8-multi-world-b');
    expect(worldA.worldId).not.toBe(worldB.worldId);
    await store.save(worldA, worldA.events, REGISTRY, {
      worldId: worldA.worldId, branchId: 'main', expectedPreviousRevision: null,
    });
    await store.save(worldB, worldB.events, REGISTRY, {
      worldId: worldB.worldId, branchId: 'main', expectedPreviousRevision: null,
    });
    const branchesA = await store.listBranches(worldA.worldId);
    const branchesB = await store.listBranches(worldB.worldId);
    expect(branchesA).toHaveLength(1);
    expect(branchesB).toHaveLength(1);
    expect(branchesA[0]).toMatchObject({ worldKey: `${worldA.worldId}#main`, branchId: 'main', worldId: worldA.worldId });
    expect(branchesB[0]).toMatchObject({ worldKey: `${worldB.worldId}#main`, branchId: 'main', worldId: worldB.worldId });
    expect((await requireLoaded(store, worldA.worldId, 'main')).state.worldId).toBe(worldA.worldId);
    expect((await requireLoaded(store, worldB.worldId, 'main')).state.worldId).toBe(worldB.worldId);

    // Same label/branchId is scoped per world and allowed in both worlds.
    const branchA = await store.createBranch({ worldId: worldA.worldId, branchId: 'main', label: '同名支线', from: 'head' });
    const branchB = await store.createBranch({ worldId: worldB.worldId, branchId: 'main', label: '同名支线', from: 'head' });
    expect(branchA.branchId).not.toBe(branchB.branchId);
    expect((await store.listBranches(worldA.worldId)).map((item) => item.branchId))
      .toEqual(['main', branchA.branchId].sort((l, r) => (l === 'main' ? -1 : r === 'main' ? 1 : compareStableIds(l, r))));
    expect(await snapshotStores(factory, dbName).then((raw) => (raw.m8Branches as Array<{ worldId: string }>)
      .filter((entry) => entry.worldId === worldA.worldId).length)).toBe(2);
    store.close();
  });

  it('[M8-P-01] property: save → reopen preserves every worldKey hash across generated seeds and branches', { timeout: 120_000 }, async () => {
    const samples: string[] = [];
    await fc.assert(
      fc.asyncProperty(
        fc.stringMatching(/^m8p-[a-z0-9]{1,5}$/),
        fc.stringMatching(/^m8q-[a-z0-9]{1,5}$/),
        fc.stringMatching(/^[甲乙丙丁]{1,2}$/),
        fc.array(fc.boolean(), { minLength: 4, maxLength: 4 }),
        async (seedA, seedB, label, order) => {
          samples.push(seedA);
          const factory = new IDBFactory();
          const dbName = `m8-persist-prop-${seedA}`;
          const store = openM8SaveStore({ indexedDB: factory, dbName, now: () => 1_000 });
          const worldA = freshWorld(seedA);
          const worldB = freshWorld(seedB === seedA ? `${seedB}x` : seedB);
          await store.save(worldA, worldA.events, REGISTRY, {
            worldId: worldA.worldId, branchId: 'main', expectedPreviousRevision: null,
          });
          await store.save(worldB, worldB.events, REGISTRY, {
            worldId: worldB.worldId, branchId: 'main', expectedPreviousRevision: null,
          });
          const branchA = await store.createBranch({
            worldId: worldA.worldId, branchId: 'main', label, from: 'head',
          });
          const savedList = [
            { worldId: worldA.worldId, branchId: 'main', state: worldA },
            { worldId: worldB.worldId, branchId: 'main', state: worldB },
            { worldId: worldA.worldId, branchId: branchA.branchId, state: worldA },
          ];
          for (const anyOrder of order) {
            const chosen = savedList[anyOrder ? 0 : 2]!;
            const loaded = await requireLoaded(store, chosen.worldId, chosen.branchId);
            expect(hashM8WorldState(loaded.state)).toBe(hashM8WorldState(chosen.state));
          }
          store.close();

          const reopened = openM8SaveStore({ indexedDB: factory, dbName, now: () => 2_000 });
          for (const item of savedList) {
            const loaded = await requireLoaded(reopened, item.worldId, item.branchId);
            expect(hashM8WorldState(loaded.state)).toBe(hashM8WorldState(item.state));
            expect(loaded.worldKey).toBe(`${item.worldId}#${item.branchId}`);
          }
          const stored = await reopened.listStored(REGISTRY);
          expect(stored).toHaveLength(3);
          expect(stored.every((item) => item.compatibility === 'current')).toBe(true);
          reopened.close();
        },
      ),
      { seed: 20261222, numRuns: 3 },
    );
    expect(samples).toHaveLength(3);
    expect(new Set(samples).size).toBeGreaterThan(1);
  });
});

describe('M8 interrupted writes, quarantine and checkpoint retention (M8-P-02)', () => {
  it('[M8-P-02] an injected save failure rolls back head and checkpoint writes so the previous head survives and a retry succeeds', async () => {
    const existing = freshWorld('m8-interrupted');
    const next = withRevision(existing, existing.revision + 1);
    for (const targetStore of [M8_INDEXEDDB_WORLDS_STORE, M8_INDEXEDDB_CHECKPOINTS_STORE] as const) {
      const factory = new IDBFactory();
      const dbName = `m8-persist-interrupted-${targetStore}`;
      const seeded = openM8SaveStore({ indexedDB: factory, dbName, now: () => 10 });
      await seeded.save(existing, existing.events, REGISTRY, {
        worldId: existing.worldId, branchId: 'main', expectedPreviousRevision: null,
      });
      seeded.close();
      const before = await snapshotM8Raw(factory, dbName);

      const failing = openM8SaveStore({
        indexedDB: failObjectStoreWrites(factory, targetStore, new Error(`simulated M8 ${targetStore} write failure`)),
        dbName,
        now: () => 100,
      });
      await expect(failing.save(next, next.events, REGISTRY, {
        worldId: next.worldId, branchId: 'main', expectedPreviousRevision: existing.revision,
      })).rejects.toThrow();
      failing.close();
      expect(await snapshotM8Raw(factory, dbName)).toEqual(before);

      const retrying = openM8SaveStore({ indexedDB: factory, dbName, now: () => 200 });
      const loadedBefore = await requireLoaded(retrying, existing.worldId, 'main');
      expect(hashM8WorldState(loadedBefore.state)).toBe(hashM8WorldState(existing));
      expect(loadedBefore.revision).toBe(existing.revision);
      const retried = await retrying.save(next, next.events, REGISTRY, {
        worldId: next.worldId, branchId: 'main', expectedPreviousRevision: existing.revision,
      });
      expect(retried.revision).toBe(next.revision);
      expect(retried.checkpointCreated).toBe(true);
      const loadedAfter = await requireLoaded(retrying, next.worldId, 'main');
      expect(hashM8WorldState(loadedAfter.state)).toBe(hashM8WorldState(next));
      retrying.close();
    }

    const conflictFactory = new IDBFactory();
    const conflictStore = openM8SaveStore({ indexedDB: conflictFactory, dbName: 'm8-persist-conflict', now: () => 5 });
    await conflictStore.save(existing, existing.events, REGISTRY, {
      worldId: existing.worldId, branchId: 'main', expectedPreviousRevision: null,
    });
    await expect(conflictStore.save(next, next.events, REGISTRY, {
      worldId: next.worldId, branchId: 'main', expectedPreviousRevision: existing.revision + 7,
    })).rejects.toBeInstanceOf(M8SaveConflictError);
    conflictStore.close();
  });

  it('[M8-P-02] recovers a damaged head from the newest checkpoint, quarantines the corrupt head and refuses to overwrite an unrecoverable head', async () => {
    const factory = new IDBFactory();
    const dbName = 'm8-persist-quarantine';
    const base = freshWorld('m8-quarantine');
    const rev1 = withRevision(base, base.revision + 1);
    const rev2 = withRevision(base, base.revision + 2);
    const seeded = openM8SaveStore({ indexedDB: factory, dbName, now: () => 10 });
    await seeded.save(base, base.events, REGISTRY, {
      worldId: base.worldId, branchId: 'main', expectedPreviousRevision: null,
    });
    await seeded.save(rev1, rev1.events, REGISTRY, {
      worldId: rev1.worldId, branchId: 'main', expectedPreviousRevision: base.revision,
    });
    await seeded.save(rev2, rev2.events, REGISTRY, {
      worldId: rev2.worldId, branchId: 'main', expectedPreviousRevision: rev1.revision,
    });
    seeded.close();
    const mainKey = `${base.worldId}#main`;
    const corruptHead = { worldKey: mainKey, worldId: base.worldId, branchId: 'main', revision: 99, corrupt: true };
    await rawStoreWrite(factory, M8_INDEXEDDB_WORLDS_STORE, (store) => { store.put(corruptHead); }, dbName);

    const reader = openM8SaveStore({ indexedDB: factory, dbName, now: () => 4242 });
    const recovered = await reader.loadM8(base.worldId, 'main', REGISTRY);
    expect(recovered.status).toBe('recovered');
    if (recovered.status !== 'recovered') return;
    expect(recovered.quarantined).toBe(true);
    expect(recovered.revision).toBe(rev1.revision);
    expect(hashM8WorldState(recovered.state)).toBe(hashM8WorldState(rev1));
    const after = await snapshotM8Raw(factory, dbName);
    const quarantine = after.m8Quarantine as Array<Record<string, unknown>>;
    expect(quarantine).toHaveLength(1);
    expect(quarantine[0]).toMatchObject({
      worldKey: mainKey,
      worldId: base.worldId,
      branchId: 'main',
      quarantinedAtEpochMs: 4242,
      record: corruptHead,
    });
    expect(typeof quarantine[0]!.reason).toBe('string');
    expect((quarantine[0]!.reason as string).length).toBeGreaterThan(0);
    const repairedHead = await rawStoreGet(factory, M8_INDEXEDDB_WORLDS_STORE, mainKey, dbName) as Record<string, unknown>;
    expect(repairedHead.revision).toBe(rev1.revision);
    expect(repairedHead.stateChecksum).toBe(hashCanonical(rev1));
    reader.close();

    // Unrecoverable head: no checkpoint exists, so the damaged head is reported corrupt and never rewritten.
    const lostFactory = new IDBFactory();
    const lostDb = 'm8-persist-unrecoverable';
    const onlyHead = openM8SaveStore({ indexedDB: lostFactory, dbName: lostDb, now: () => 10 });
    await onlyHead.save(base, base.events, REGISTRY, {
      worldId: base.worldId, branchId: 'main', expectedPreviousRevision: null,
    });
    onlyHead.close();
    await rawStoreWrite(lostFactory, M8_INDEXEDDB_WORLDS_STORE, (store) => {
      store.put({ worldKey: mainKey, worldId: base.worldId, branchId: 'main', corrupt: true });
    }, lostDb);
    const rawBefore = await snapshotStores(lostFactory, lostDb);
    const lostReader = openM8SaveStore({ indexedDB: lostFactory, dbName: lostDb, now: () => 20 });
    const corrupt = await lostReader.loadM8(base.worldId, 'main', REGISTRY);
    expect(corrupt.status).toBe('corrupt');
    if (corrupt.status === 'corrupt') {
      expect(corrupt.problems.length).toBeGreaterThan(0);
      expect(corrupt.worldKey).toBe(mainKey);
    }
    expect(await snapshotStores(lostFactory, lostDb)).toEqual(rawBefore);
    await expect(lostReader.save(base, base.events, REGISTRY, {
      worldId: base.worldId, branchId: 'main', expectedPreviousRevision: null,
    })).rejects.toThrow(/damaged M8 head/);
    expect(await snapshotStores(lostFactory, lostDb)).toEqual(rawBefore);
    lostReader.close();
  });

  it('[M8-P-02] keeps only the newest three checkpoints per worldKey and never prunes another branch', async () => {
    expect(M8_CHECKPOINTS_PER_BRANCH).toBe(3);
    const factory = new IDBFactory();
    const dbName = 'm8-persist-checkpoint-retention';
    const store = openM8SaveStore({ indexedDB: factory, dbName, now: () => 50 });
    const base = freshWorld('m8-checkpoint-retention');
    const revisions = [0, 1, 2, 3, 4].map((offset) => withRevision(base, base.revision + offset));
    for (const [index, state] of revisions.entries()) {
      const outcome = await store.save(state, state.events, REGISTRY, {
        worldId: state.worldId,
        branchId: 'main',
        expectedPreviousRevision: index === 0 ? null : revisions[index - 1]!.revision,
      });
      expect(outcome.checkpointCreated).toBe(index > 0);
    }
    const mainKey = `${base.worldId}#main`;
    const rawAfterMain = await snapshotM8Raw(factory, dbName);
    const mainCheckpoints = (rawAfterMain.m8Checkpoints as Array<Record<string, unknown>>)
      .filter((entry) => entry.worldKey === mainKey);
    expect(mainCheckpoints.map((entry) => entry.revision).sort((l, r) => Number(l) - Number(r)))
      .toEqual([1, 2, 3]);
    expect(mainCheckpoints.map((entry) => entry.checkpointId as string).sort(compareStableIds))
      .toEqual([1, 2, 3].map((revision) => `${mainKey}@${revision}`).sort(compareStableIds));
    expect(mainCheckpoints.every((entry) =>
      entry.worldId === base.worldId && entry.branchId === 'main' && entry.worldKey === mainKey)).toBe(true);

    const branch = await store.createBranch({ worldId: base.worldId, branchId: 'main', label: '隔离分支', from: 'head' });
    const branchKey = branch.worldKey;
    const branchHead = await requireLoaded(store, base.worldId, branch.branchId);
    const branchStates = [0, 1, 2, 3, 4].map((offset) => withRevision(branchHead.state, branchHead.revision + offset));
    for (const [index, state] of branchStates.entries()) {
      await store.save(state, state.events, REGISTRY, {
        worldId: state.worldId,
        branchId: branch.branchId,
        expectedPreviousRevision: index === 0 ? branchHead.revision : branchStates[index - 1]!.revision,
      });
    }
    const raw = await snapshotM8Raw(factory, dbName);
    const allCheckpoints = raw.m8Checkpoints as Array<Record<string, unknown>>;
    const branchCheckpoints = allCheckpoints.filter((entry) => entry.worldKey === branchKey);
    expect(branchCheckpoints.map((entry) => entry.revision).sort((l, r) => Number(l) - Number(r)))
      .toEqual([branchHead.revision + 1, branchHead.revision + 2, branchHead.revision + 3]);
    expect(branchCheckpoints.every((entry) => entry.worldId === base.worldId && entry.branchId === branch.branchId))
      .toBe(true);
    const mainAfter = allCheckpoints.filter((entry) => entry.worldKey === mainKey);
    expect(mainAfter).toEqual(mainCheckpoints);

    // Historically bloated checkpoints for this branch are trimmed to three on the next save.
    const rawTemplate = mainAfter[0]!;
    await rawStoreWrite(factory, M8_INDEXEDDB_CHECKPOINTS_STORE, (checkpointStore) => {
      for (let revision = 10; revision < 15; revision += 1) {
        checkpointStore.put({
          ...structuredClone(rawTemplate),
          checkpointId: `${mainKey}@${revision}`,
          worldKey: mainKey,
          revision,
        });
      }
    }, dbName);
    const bloated = (await snapshotM8Raw(factory, dbName)).m8Checkpoints as Array<Record<string, unknown>>;
    expect(bloated.filter((entry) => entry.worldKey === mainKey).length).toBeGreaterThan(3);
    const next = withRevision(base, base.revision + 5);
    const trimmedOutcome = await store.save(next, next.events, REGISTRY, {
      worldId: next.worldId, branchId: 'main', expectedPreviousRevision: revisions[4]!.revision,
    });
    expect(trimmedOutcome.checkpointCreated).toBe(true);
    const trimmed = ((await snapshotM8Raw(factory, dbName)).m8Checkpoints as Array<Record<string, unknown>>)
      .filter((entry) => entry.worldKey === mainKey);
    expect(trimmed).toHaveLength(3);
    expect(trimmed.map((entry) => entry.revision).sort((l, r) => Number(l) - Number(r)))
      .toEqual([12, 13, 14]);
    store.close();
  });
});

describe('M8 version rejection matrix (M8-P-08)', () => {
  it('[M8-P-08] M8 readers reject schema <=9 (no migration path) and higher formats', async () => {
    const state = freshWorld('m8-version-reject');
    const history = buildHistory(state);
    const plain = JSON.parse(buildArchiveText(state)) as Record<string, unknown>;

    const codeOf = (text: string): string => {
      try {
        parseM8PortableArchive(text);
      } catch (error) {
        return error instanceof M8ArchiveError ? error.code : `NON_ARCHIVE:${String(error)}`;
      }
      return 'NO_ERROR';
    };
    expect(codeOf(JSON.stringify({ ...plain, state: { ...(plain.state as object), schemaVersion: 9 } })))
      .toBe('IMPORT_UNSUPPORTED_VERSION');
    expect(codeOf(JSON.stringify({ ...plain, state: { ...(plain.state as object), schemaVersion: 8 } })))
      .toBe('IMPORT_UNSUPPORTED_VERSION');
    expect(codeOf(JSON.stringify({ ...plain, state: { ...(plain.state as object), schemaVersion: 11 } })))
      .toBe('IMPORT_UNSUPPORTED_VERSION');
    expect(codeOf(JSON.stringify({ ...plain, formatVersion: 3 }))).toBe('IMPORT_UNSUPPORTED_VERSION');
    expect(codeOf(JSON.stringify({ ...plain, engineVersion: '0.11.0' }))).toBe('IMPORT_INCOMPATIBLE');
    expect(M8_SCHEMA.safeParse({ ...state, schemaVersion: 9 }).success).toBe(false);
    expect(() => validateM8ArchiveState({ ...state, schemaVersion: 9 }, history)).toThrow(M8ArchiveError);

    const factory = new IDBFactory();
    const dbName = 'm8-version-stored';
    const store = openM8SaveStore({ indexedDB: factory, dbName, now: () => 10 });
    await store.save(state, state.events, REGISTRY, {
      worldId: state.worldId, branchId: 'main', expectedPreviousRevision: null,
    });
    const mainKey = `${state.worldId}#main`;
    const rawHead = await rawStoreGet(factory, M8_INDEXEDDB_WORLDS_STORE, mainKey, dbName) as Record<string, unknown>;
    const legacyStateRecord = {
      ...rawHead,
      state: { ...(rawHead.state as Record<string, unknown>), schemaVersion: 9 },
    };
    await rawStoreWrite(factory, M8_INDEXEDDB_WORLDS_STORE, (worldStore) => {
      worldStore.put(legacyStateRecord);
    }, dbName);
    const rawBefore = await snapshotM8Raw(factory, dbName);
    const loaded = await store.loadM8(state.worldId, 'main', REGISTRY);
    expect(loaded.status).toBe('corrupt');
    expect(await snapshotM8Raw(factory, dbName)).toEqual(rawBefore);
    await expect(store.save(state, state.events, REGISTRY, {
      worldId: state.worldId, branchId: 'main', expectedPreviousRevision: state.revision,
    })).rejects.toThrow(/damaged M8 head/);
    expect(await snapshotM8Raw(factory, dbName)).toEqual(rawBefore);
    store.close();
  });

  it('[M8-P-08] frozen M0-M7 readers and validators reject M8 state, events, headers and portable archives', async () => {
    const state = freshWorld('m8-m7-reject');
    const plainText = buildArchiveText(state);
    const plain = JSON.parse(plainText) as Record<string, unknown>;
    const history = buildHistory(state);
    const archive = createM8PortableArchive({
      state,
      objectiveHistory: history,
      branch: DEFAULT_BRANCH,
      exportedAtEpochMs: 1_700_000_000_000,
      compression: 'none',
    });
    const encoded = await encodeM8PortableArchive(archive);
    const decoded = await decodeM8PortableArchive(encoded);
    const v8Marker = state.events.find((event) =>
      event.sequence === state.worldUpgradedSequence
      && event.type === 'world_upgraded'
      && (event as { readonly eventFormatVersion?: number }).eventFormatVersion === 8);

    const factory = new IDBFactory();
    const dbName = 'm8-frozen-reject';
    const store = openM8SaveStore({ indexedDB: factory, dbName, now: () => 10 });
    await store.save(state, state.events, REGISTRY, {
      worldId: state.worldId, branchId: 'main', expectedPreviousRevision: null,
    });
    const rawHead = await rawStoreGet(factory, M8_INDEXEDDB_WORLDS_STORE, `${state.worldId}#main`, dbName) as {
      readonly header: Record<string, unknown>;
      readonly history: Record<string, unknown>;
    };
    store.close();

    const archiveErrorCode = (run: () => unknown): string => {
      try {
        run();
      } catch (error) {
        return error instanceof ArchiveError ? error.code : `NON_ARCHIVE:${String(error)}`;
      }
      return 'NO_ERROR';
    };
    expect(archiveErrorCode(() => parseM7PortableArchive(plainText, { content: m7Content(M7_REGISTRY) })))
      .toBe('IMPORT_INVALID_FORMAT');
    expect(archiveErrorCode(() => parseM7PortableArchive(decoded.text, { content: m7Content(M7_REGISTRY) })))
      .toBe('IMPORT_INVALID_FORMAT');
    expect(parseM8PortableArchive(decoded.text, { compression: decoded.compression }))
      .toMatchObject({ kind: 'm8' });

    expect(() => validateM0Archive(state)).toThrow();
    expect(() => validateM1Archive(state)).toThrow();
    expect(worldStateSchema.safeParse(state).success).toBe(false);
    expect(m3WorldStateSchema.safeParse(state).success).toBe(false);
    expect(archiveErrorCode(() => parsePortableArchive(plainText))).not.toBe('NO_ERROR');
    expect(archiveErrorCode(() => parseM3PortableArchive(plainText, createM3MapRegistry()))).not.toBe('NO_ERROR');
    const m4Registry = createM4Registry();
    const m4ContentValue = m4Content(m4Registry);
    const m4Provinces = Object.fromEntries(m4Registry.m3Map().offices.map((office) => {
      const provinceId = m4ContentValue.combatProvinceByOffice(office.officeId);
      return [office.officeId, provinceId ?? ''];
    }));
    expect(createM4WorldStateSchema(m4Provinces).safeParse(state).success).toBe(false);
    expect(archiveErrorCode(() => parseM4PortableArchive(plainText, { officeProvinceById: m4Provinces })))
      .not.toBe('NO_ERROR');
    expect(createM5WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID).safeParse(state).success).toBe(false);
    expect(archiveErrorCode(() => parseM5PortableArchive(plainText, { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID })))
      .not.toBe('NO_ERROR');
    expect(createM6WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID).safeParse(state).success).toBe(false);
    expect(archiveErrorCode(() => parseM6PortableArchive(plainText, { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID })))
      .not.toBe('NO_ERROR');
    expect(archiveErrorCode(() => validateM7DurableHeaderV6(rawHead.header))).not.toBe('NO_ERROR');
    expect(archiveErrorCode(() => validateM7PortableHistoryV6(rawHead.history))).not.toBe('NO_ERROR');
    expect(archiveErrorCode(() => validateM4DurableHeaderV3(rawHead.header))).not.toBe('NO_ERROR');
    expect(archiveErrorCode(() => validateM4PortableHistoryV3(rawHead.history))).not.toBe('NO_ERROR');
    expect(archiveErrorCode(() => validateM5DurableHeaderV4(rawHead.header))).not.toBe('NO_ERROR');
    expect(archiveErrorCode(() => validateM5PortableHistoryV4(rawHead.history))).not.toBe('NO_ERROR');
    expect(archiveErrorCode(() => validateM6DurableHeaderV5(rawHead.header))).not.toBe('NO_ERROR');
    expect(archiveErrorCode(() => validateM6PortableHistoryV5(rawHead.history))).not.toBe('NO_ERROR');
    expect(v8Marker).toBeDefined();
    expect(worldEventSchema.safeParse(v8Marker).success).toBe(false);
    expect(m3WorldStateSchema.safeParse(state).success).toBe(false);
    expect(m4ArchiveEventSchema.safeParse(v8Marker).success).toBe(false);
    expect(m5ArchiveEventSchema.safeParse(v8Marker).success).toBe(false);
    expect(m6ArchiveEventSchema.safeParse(v8Marker).success).toBe(false);
    expect(m7ArchiveEventSchema.safeParse(v8Marker).success).toBe(false);
    expect(m7EmittedEventSchema.safeParse(v8Marker).success).toBe(false);
    expect(plain.format).toBe(SAVE_FORMAT);
    expect(plain.formatVersion).toBe(2);
    expect(m8Content(REGISTRY).contentHash).toBe(state.content.hash);
  });
});
