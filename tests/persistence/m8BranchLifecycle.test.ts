import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { advanceM8Month, type M8ArchiveBudgetContext } from '../../src/simulation/core/m8Engine';
import { createM8ContentRegistry } from '../../src/simulation/core/m8Content';
import { createM8World } from '../../src/simulation/core/m8WorldCreation';
import { canonicalJson } from '../../src/simulation/core/hash';
import { compareStableIds, deriveStableId } from '../../src/simulation/core/ids';
import { hashM8WorldState } from '../../src/simulation/core/m8State';
import type { M8WorldState } from '../../src/simulation/core/m8Types';
import {
  M8StoreError,
  openM8SaveStore,
  type M8SaveStore,
} from '../../src/persistence/m8Store';

const REGISTRY = createM8ContentRegistry();
const DB_NAME = 'shinobi-chronicles-m8';
const ALL_STORES = ['m8Worlds', 'm8Checkpoints', 'm8Quarantine', 'm8Snapshots', 'm8Branches'] as const;
const RECORD_STORES = ['m8Worlds', 'm8Checkpoints', 'm8Snapshots', 'm8Branches'] as const;

function freshWorld(seed: string): M8WorldState {
  return createM8World({ seed, registry: REGISTRY });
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

async function openRaw(factory: IDBFactory, dbName = DB_NAME): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(dbName);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

async function snapshotRaw(factory: IDBFactory, dbName = DB_NAME): Promise<Record<string, unknown[]>> {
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

async function rawGet(factory: IDBFactory, storeName: string, key: IDBValidKey): Promise<unknown> {
  const database = await openRaw(factory);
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

async function rawWrite(factory: IDBFactory, storeName: string, run: (store: IDBObjectStore) => void): Promise<void> {
  const database = await openRaw(factory);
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

function failOnStoreMethod(
  factory: IDBFactory,
  targetStoreName: string,
  method: 'delete' | 'put',
  error: Error,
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

async function expectStoreError(run: () => Promise<unknown>, code: string): Promise<M8StoreError> {
  let caught: unknown;
  try {
    await run();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(M8StoreError);
  const error = caught as M8StoreError;
  expect(error.code).toBe(code);
  return error;
}

function entriesWithWorldKey(raw: Record<string, unknown[]>, storeName: string, worldKey: string): unknown[] {
  return (raw[storeName] as Array<Record<string, unknown>>).filter((entry) => entry.worldKey === worldKey);
}

function worldProjection(raw: Record<string, unknown[]>, worldId: string, mainKey: string): string {
  const projection: Record<string, unknown[]> = {};
  for (const storeName of ALL_STORES) {
    projection[storeName] = (raw[storeName] as Array<Record<string, unknown>>).filter((entry) =>
      entry.worldId === worldId || entry.worldKey === mainKey);
  }
  return canonicalJson(projection);
}

async function seedWorld(store: M8SaveStore, state: M8WorldState): Promise<void> {
  await store.save(state, state.events, REGISTRY, {
    worldId: state.worldId, branchId: 'main', expectedPreviousRevision: null,
  });
}

describe('M8 branch deletion lifecycle (M8-P-13, I-25)', () => {
  it('[M8-P-13] deleteBranch removes all four store entries for the exact worldKey, rejects main/children, and is atomic under injected failure', async () => {
    const factory = new IDBFactory();
    let now = 1_000;
    const store = openM8SaveStore({ indexedDB: factory, now: () => ++now });
    const worldA = freshWorld('m8-lifecycle-a');
    const worldB = freshWorld('m8-lifecycle-b');
    await seedWorld(store, worldA);
    await seedWorld(store, worldB);
    const worldId = worldA.worldId;
    const mainBKey = `${worldB.worldId}#main`;

    const advanced = advanceOnce(worldA);
    await store.save(advanced, advanced.events, REGISTRY, {
      worldId, branchId: 'main', expectedPreviousRevision: worldA.revision,
    });
    await store.createSnapshot({ worldId, branchId: 'main', label: '主快照' });
    const leaf = await store.createBranch({ worldId, branchId: 'main', label: '叶子', from: 'head' });
    await store.createSnapshot({ worldId, branchId: leaf.branchId, label: '叶快照' });
    const leafHead = await requireLoaded(store, worldId, leaf.branchId);
    const leafAdvanced = withRevision(leafHead.state, leafHead.revision + 1);
    await store.save(leafAdvanced, leafAdvanced.events, REGISTRY, {
      worldId, branchId: leaf.branchId, expectedPreviousRevision: leafHead.revision,
    });
    const parent = await store.createBranch({ worldId, branchId: leaf.branchId, label: '父', from: 'head' });
    const child = await store.createBranch({ worldId, branchId: parent.branchId, label: '子', from: 'head' });
    const leafB = await store.createBranch({ worldId: worldB.worldId, branchId: 'main', label: '叶子', from: 'head' });
    const bBranch = await store.createBranch({ worldId: worldB.worldId, branchId: 'main', label: '叶快照', from: 'head' });
    await store.createSnapshot({ worldId: worldB.worldId, branchId: bBranch.branchId, label: 'B快照' });

    const rawSetup = await snapshotRaw(factory);
    expect(entriesWithWorldKey(rawSetup, 'm8Checkpoints', leaf.worldKey)).toHaveLength(1);
    expect(entriesWithWorldKey(rawSetup, 'm8Snapshots', leaf.worldKey)).toHaveLength(1);
    expect(entriesWithWorldKey(rawSetup, 'm8Worlds', leaf.worldKey)).toHaveLength(1);
    expect(entriesWithWorldKey(rawSetup, 'm8Branches', leaf.worldKey)).toHaveLength(1);

    // main cannot be deleted; branch with children cannot be deleted.
    const beforeRejects = await snapshotRaw(factory);
    await expectStoreError(() => store.deleteBranch({ worldId, branchId: 'main' }), 'BRANCH_CANNOT_DELETE_MAIN');
    await expectStoreError(() => store.deleteBranch({ worldId: worldB.worldId, branchId: 'main' }), 'BRANCH_CANNOT_DELETE_MAIN');
    await expectStoreError(() => store.deleteBranch({ worldId, branchId: leaf.branchId }), 'BRANCH_HAS_CHILDREN');
    await expectStoreError(() => store.deleteBranch({ worldId, branchId: parent.branchId }), 'BRANCH_HAS_CHILDREN');
    await expectStoreError(() => store.deleteBranch({ worldId, branchId: 'branch_missing' }), 'BRANCH_NOT_FOUND');
    expect(await snapshotRaw(factory)).toEqual(beforeRejects);

    // Delete leaf-most child, then parent, then leaf: only the exact worldKey disappears each time.
    const bBefore = worldProjection(await snapshotRaw(factory), worldB.worldId, mainBKey);
    const otherAKeys = (raw: Record<string, unknown[]>, deletedKey: string): string =>
      canonicalJson(Object.fromEntries(RECORD_STORES.map((storeName) => [
        storeName,
        (raw[storeName] as Array<Record<string, unknown>>).filter((entry) => entry.worldKey !== deletedKey),
      ])));
    for (const [target, keepKey] of [[child, child.worldKey], [parent, parent.worldKey], [leaf, leaf.worldKey]] as const) {
      const before = await snapshotRaw(factory);
      await store.deleteBranch({ worldId, branchId: target.branchId });
      const after = await snapshotRaw(factory);
      for (const storeName of RECORD_STORES) {
        expect(entriesWithWorldKey(after, storeName, keepKey), `${storeName} ${keepKey}`).toHaveLength(0);
        expect(entriesWithWorldKey(after, storeName, target.worldKey), `${storeName} ${target.worldKey}`).toHaveLength(0);
      }
      expect(otherAKeys(after, keepKey)).toBe(otherAKeys(before, keepKey));
      expect(worldProjection(after, worldB.worldId, mainBKey)).toBe(bBefore);
    }
    expect((await store.listBranches(worldId)).map((item) => item.branchId)).toEqual(['main']);
    expect(hashM8WorldState((await requireLoaded(store, worldId, 'main')).state)).toBe(hashM8WorldState(advanced));
    expect((await store.listBranches(worldB.worldId)).map((item) => item.branchId).sort(compareStableIds))
      .toEqual(['main', leafB.branchId, bBranch.branchId].sort(compareStableIds));
    expect((await requireLoaded(store, worldB.worldId, bBranch.branchId)).worldKey).toBe(bBranch.worldKey);

    // Deleting A's branchId from B's world must not touch B's records.
    const beforeCross = await snapshotRaw(factory);
    await expectStoreError(() => store.deleteBranch({ worldId: worldB.worldId, branchId: leaf.branchId }), 'BRANCH_NOT_FOUND');
    expect(await snapshotRaw(factory)).toEqual(beforeCross);

    // Atomic failure: injected delete failure rolls back every store.
    const beforeAtomic = await snapshotRaw(factory);
    const failing = openM8SaveStore({
      indexedDB: failOnStoreMethod(factory, 'm8Snapshots', 'delete', new Error('simulated snapshot delete failure')),
      now: () => 50,
    });
    await expect(failing.deleteBranch({ worldId: worldB.worldId, branchId: bBranch.branchId }))
      .rejects.toThrow(/simulated snapshot delete failure/);
    failing.close();
    expect(await snapshotRaw(factory)).toEqual(beforeAtomic);
    expect((await store.listBranches(worldB.worldId)).map((item) => item.branchId)).toContain(bBranch.branchId);
    store.close();
  });

  it('[I-25] negative: mismatched worldKeys, dangling parents across worlds and wrong-world checkpoints/snapshots are rejected', async () => {
    // Dangling parent must resolve only inside its own worldId; another world's main cannot satisfy it.
    {
      const factory = new IDBFactory();
      const store = openM8SaveStore({ indexedDB: factory, now: () => 100 });
      const worldA = freshWorld('m8-lifecycle-dangling-a');
      const worldB = freshWorld('m8-lifecycle-dangling-b');
      await seedWorld(store, worldA);
      await seedWorld(store, worldB);
      const branch = await store.createBranch({ worldId: worldA.worldId, branchId: 'main', label: '孤儿分支', from: 'head' });
      await rawWrite(factory, 'm8Branches', (branchStore) => {
        branchStore.delete(`${worldA.worldId}#main`);
      });
      const before = await snapshotRaw(factory);
      await expectStoreError(() => store.listBranches(worldA.worldId), 'CORRUPT_RECORD');
      await expectStoreError(() => store.createBranch({
        worldId: worldA.worldId, branchId: branch.branchId, label: '新分支', from: 'head',
      }), 'CORRUPT_RECORD');
      const loadedA = await store.loadM8(worldA.worldId, branch.branchId, REGISTRY);
      expect(loadedA.status).toBe('corrupt');
      expect(await snapshotRaw(factory)).toEqual(before);
      const loadedB = await store.loadM8(worldB.worldId, 'main', REGISTRY);
      expect(loadedB.status).toBe('loaded');
      store.close();
    }

    // Branch record whose worldKey disagrees with its identity is rejected, never re-keyed.
    {
      const factory = new IDBFactory();
      const store = openM8SaveStore({ indexedDB: factory, now: () => 100 });
      const worldA = freshWorld('m8-lifecycle-key-a');
      const worldB = freshWorld('m8-lifecycle-key-b');
      await seedWorld(store, worldA);
      await seedWorld(store, worldB);
      const rawMain = await rawGet(factory, 'm8Branches', `${worldA.worldId}#main`) as Record<string, unknown>;
      await rawWrite(factory, 'm8Branches', (branchStore) => {
        branchStore.put({ ...rawMain, worldId: worldB.worldId });
      });
      const before = await snapshotRaw(factory);
      // The misplaced record no longer appears under A's worldId index; B sees it and rejects it.
      expect(await store.listBranches(worldA.worldId)).toEqual([]);
      await expectStoreError(() => store.listBranches(worldB.worldId), 'CORRUPT_RECORD');
      const loadedWrongKey = await store.loadM8(worldA.worldId, 'main', REGISTRY);
      expect(loadedWrongKey.status).toBe('corrupt');
      const loadedB = await store.loadM8(worldB.worldId, 'main', REGISTRY);
      expect(loadedB.status).toBe('loaded');
      expect(await snapshotRaw(factory)).toEqual(before);
      store.close();
    }

    // Checkpoint pointing at the wrong world must not recover a damaged head.
    {
      const factory = new IDBFactory();
      const store = openM8SaveStore({ indexedDB: factory, now: () => 100 });
      const worldA = freshWorld('m8-lifecycle-cp-a');
      const worldB = freshWorld('m8-lifecycle-cp-b');
      await seedWorld(store, worldA);
      await seedWorld(store, worldB);
      const mainAKey = `${worldA.worldId}#main`;
      const rawHeadA = await rawGet(factory, 'm8Worlds', mainAKey) as Record<string, unknown>;
      await rawWrite(factory, 'm8Checkpoints', (checkpointStore) => {
        checkpointStore.put({
          ...rawHeadA,
          checkpointId: `${mainAKey}@${worldA.revision}`,
          worldKey: mainAKey,
          worldId: worldB.worldId,
          branchId: 'main',
        });
      });
      await rawWrite(factory, 'm8Worlds', (worldStore) => {
        worldStore.put({ ...rawHeadA, revision: 999, stateChecksum: `sha256:${'0'.repeat(64)}` });
      });
      const before = await snapshotRaw(factory);
      const loaded = await store.loadM8(worldA.worldId, 'main', REGISTRY);
      expect(loaded.status).toBe('corrupt');
      expect(await snapshotRaw(factory)).toEqual(before);
      store.close();
    }

    // Snapshot pointing at the wrong world/key cannot be restored or overwrite anything.
    {
      const factory = new IDBFactory();
      const store = openM8SaveStore({ indexedDB: factory, now: () => 100 });
      const worldA = freshWorld('m8-lifecycle-snap-a');
      const worldB = freshWorld('m8-lifecycle-snap-b');
      await seedWorld(store, worldA);
      await seedWorld(store, worldB);
      const snapshot = await store.createSnapshot({ worldId: worldA.worldId, branchId: 'main', label: '唯一快照' });
      const rawSnapshot = await rawGet(factory, 'm8Snapshots', snapshot.snapshotId) as Record<string, unknown>;

      await rawWrite(factory, 'm8Snapshots', (snapshotStore) => {
        snapshotStore.put({ ...rawSnapshot, worldId: worldB.worldId });
      });
      const beforeWrongWorld = await snapshotRaw(factory);
      await expectStoreError(() => store.restoreSnapshot({
        worldId: worldA.worldId, branchId: 'main', snapshotId: snapshot.snapshotId, label: '错世界恢复',
      }), 'SNAPSHOT_NOT_FOUND');
      expect(await snapshotRaw(factory)).toEqual(beforeWrongWorld);

      await rawWrite(factory, 'm8Snapshots', (snapshotStore) => {
        snapshotStore.put({ ...rawSnapshot, worldKey: `${worldB.worldId}#main` });
      });
      const beforeWrongKey = await snapshotRaw(factory);
      await expectStoreError(() => store.restoreSnapshot({
        worldId: worldA.worldId, branchId: 'main', snapshotId: snapshot.snapshotId, label: '错键恢复',
      }), 'SNAPSHOT_CORRUPT');
      expect(await snapshotRaw(factory)).toEqual(beforeWrongKey);
      expect(await store.listBranches(worldA.worldId)).toHaveLength(1);
      store.close();
    }
  });

  it('[I-25] property: random branch/snapshot/save/delete plans keep parent references resolvable, attachments live and other worlds untouched', { timeout: 240_000 }, async () => {
    type PlannedOp = {
      readonly kind: 'create' | 'rename' | 'snapshot' | 'save' | 'delete';
      readonly labelIdx: number;
      readonly targetIdx: number;
    };
    const LABELS = ['甲', '乙', '丙', '丁'] as const;
    const opArb = fc.record({
      kind: fc.constantFrom('create', 'rename', 'snapshot', 'save', 'delete' as const),
      labelIdx: fc.integer({ min: 0, max: LABELS.length - 1 }),
      targetIdx: fc.integer({ min: 0, max: 7 }),
    });

    const samples: string[] = [];
    await fc.assert(
      fc.asyncProperty(
        fc.stringMatching(/^[a-z0-9]{2,5}$/),
        fc.array(opArb, { minLength: 5, maxLength: 9 }),
        async (suffix, plan) => {
          samples.push(suffix);
          const factory = new IDBFactory();
          const dbName = `m8-lifecycle-prop-${suffix}`;
          let clock = 1_000;
          const store = openM8SaveStore({ indexedDB: factory, dbName, now: () => ++clock });
          const worldA = freshWorld(`m8-lf-a-${suffix}`);
          const worldB = freshWorld(`m8-lf-b-${suffix}`);
          await seedWorld(store, worldA);
          await seedWorld(store, worldB);
          const worldId = worldA.worldId;
          const worldBId = worldB.worldId;
          const worldBKey = `${worldBId}#main`;
          const advanced = advanceOnce(worldA);
          await store.save(advanced, advanced.events, REGISTRY, {
            worldId, branchId: 'main', expectedPreviousRevision: worldA.revision,
          });
          const model = new Map<string, string>([['main', '主线']]);
          const rawBInitial = worldProjection(await snapshotRaw(factory, dbName), worldBId, worldBKey);

          const assertInvariants = (
            raw: Record<string, unknown[]>,
            expectedBranches: Map<string, string>,
          ): void => {
            const branchRecords = (raw.m8Branches as Array<Record<string, unknown>>)
              .filter((entry) => entry.worldId === worldId || entry.worldKey === `${worldId}#main`);
            const byBranch = new Map<string, Record<string, unknown>>();
            for (const record of branchRecords) {
              const branchId = record.branchId as string;
              expect(record.worldKey).toBe(`${worldId}#${branchId}`);
              expect(byBranch.has(branchId)).toBe(false);
              byBranch.set(branchId, record);
            }
            expect(byBranch.has('main')).toBe(true);
            expect(byBranch.size).toBeLessThanOrEqual(4);
            expect(new Set(byBranch.keys())).toEqual(new Set(expectedBranches.keys()));
            const labels = new Set<string>();
            for (const [branchId, record] of byBranch) {
              const label = record.label as string;
              expect(label).toBe(label.trim());
              expect(label.length).toBeGreaterThanOrEqual(1);
              expect(label.length).toBeLessThanOrEqual(40);
              expect(labels.has(label)).toBe(false);
              labels.add(label);
              expect(label).toBe(expectedBranches.get(branchId));
              if (branchId === 'main') {
                expect(record.parentBranchId).toBeNull();
                expect(record.forkRevision).toBeNull();
                expect(record.forkMonthIndex).toBeNull();
              } else {
                const parentId = record.parentBranchId as string | null;
                expect(parentId).not.toBeNull();
                expect(byBranch.has(parentId!)).toBe(true);
                expect(record.forkRevision).not.toBeNull();
                expect(record.forkMonthIndex).not.toBeNull();
              }
            }
            const worldRecords = (raw.m8Worlds as Array<Record<string, unknown>>)
              .filter((entry) => entry.worldKey === `${worldId}#${entry.branchId}`);
            for (const record of worldRecords) {
              const branchId = record.branchId as string;
              const branch = byBranch.get(branchId);
              expect(branch, `world record ${String(record.worldKey)}`).toBeDefined();
              expect(record.worldKey).toBe(`${worldId}#${branchId}`);
              expect(record.worldId).toBe(worldId);
              const header = record.header as Record<string, unknown>;
              expect(header.branchId).toBe(branchId);
              expect(header.parentBranchId).toBe(branch!.parentBranchId);
              expect(header.forkRevision).toBe(branch!.forkRevision);
            }
            for (const checkpoint of (raw.m8Checkpoints as Array<Record<string, unknown>>)
              .filter((entry) => typeof entry.worldKey === 'string'
                && (entry.worldKey as string).startsWith(`${worldId}#`))) {
              const worldKey = checkpoint.worldKey as string;
              const branchId = checkpoint.branchId as string;
              const branch = byBranch.get(branchId);
              expect(branch, `checkpoint ${String(checkpoint.checkpointId)}`).toBeDefined();
              expect(worldKey).toBe(`${worldId}#${branchId}`);
              expect(checkpoint.worldId).toBe(worldId);
              expect(checkpoint.checkpointId).toBe(`${worldKey}@${String(checkpoint.revision)}`);
              expect((checkpoint.header as Record<string, unknown>).branchId).toBe(branchId);
            }
            for (const snapshot of (raw.m8Snapshots as Array<Record<string, unknown>>)
              .filter((entry) => typeof entry.worldKey === 'string'
                && (entry.worldKey as string).startsWith(`${worldId}#`))) {
              const worldKey = snapshot.worldKey as string;
              const branchId = snapshot.branchId as string;
              const branch = byBranch.get(branchId);
              expect(branch, `snapshot ${String(snapshot.snapshotId)}`).toBeDefined();
              expect(worldKey).toBe(`${worldId}#${branchId}`);
              expect(snapshot.worldId).toBe(worldId);
              expect(snapshot.snapshotId).toBe(deriveStableId(
                'snapshot',
                `${worldKey}|${String(snapshot.revision)}|${String(snapshot.label)}`,
              ));
              expect((snapshot.header as Record<string, unknown>).branchId).toBe(branchId);
            }
          };

          let stepCounter = 0;
          for (const op of plan as readonly PlannedOp[]) {
            stepCounter += 1;
            const branchIds = [...model.keys()];
            const targetId = branchIds[op.targetIdx % branchIds.length]!;
            const before = await snapshotRaw(factory, dbName);
            let error: unknown;
            let deletedKey: string | null = null;
            try {
              if (op.kind === 'create') {
                const label = LABELS[op.labelIdx]!;
                const branch = await store.createBranch({ worldId, branchId: 'main', label, from: 'head' });
                model.set(branch.branchId, branch.label);
              } else if (op.kind === 'rename') {
                const label = LABELS[op.labelIdx]!;
                const renamed = await store.renameBranch({ worldId, branchId: targetId, label });
                model.set(renamed.branchId, renamed.label);
              } else if (op.kind === 'snapshot') {
                await store.createSnapshot({ worldId, branchId: targetId, label: `s${stepCounter}-${LABELS[op.labelIdx]!}` });
              } else if (op.kind === 'save') {
                const loaded = await requireLoaded(store, worldId, targetId);
                const next = withRevision(loaded.state, loaded.revision + 1);
                await store.save(next, next.events, REGISTRY, {
                  worldId, branchId: targetId, expectedPreviousRevision: loaded.revision,
                });
              } else {
                deletedKey = `${worldId}#${targetId}`;
                await store.deleteBranch({ worldId, branchId: targetId });
                model.delete(targetId);
              }
            } catch (caught) {
              error = caught;
            }
            const after = await snapshotRaw(factory, dbName);
            if (error !== undefined) {
              expect(error).toBeInstanceOf(M8StoreError);
              expect(after).toEqual(before);
            } else if (deletedKey !== null) {
              for (const storeName of RECORD_STORES) {
                expect(entriesWithWorldKey(after, storeName, deletedKey)).toHaveLength(0);
              }
              const otherBefore = canonicalJson(Object.fromEntries(RECORD_STORES.map((storeName) => [
                storeName,
                (before[storeName] as Array<Record<string, unknown>>).filter((entry) => entry.worldKey !== deletedKey),
              ])));
              const otherAfter = canonicalJson(Object.fromEntries(RECORD_STORES.map((storeName) => [
                storeName,
                (after[storeName] as Array<Record<string, unknown>>).filter((entry) => entry.worldKey !== deletedKey),
              ])));
              expect(otherAfter).toBe(otherBefore);
            }
            assertInvariants(after, model);
            expect(worldProjection(after, worldBId, worldBKey)).toBe(rawBInitial);
          }
          // All listed branches resolve to live records and load cleanly.
          for (const branchId of model.keys()) {
            const listed = (await store.listBranches(worldId)).find((item) => item.branchId === branchId);
            expect(listed, branchId).toBeDefined();
          }
          store.close();
        },
      ),
      { seed: 20261222, numRuns: 3 },
    );
    expect(samples).toHaveLength(3);
    expect(new Set(samples).size).toBeGreaterThan(1);
  });
});
