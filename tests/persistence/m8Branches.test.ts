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

function failPutOnStore(factory: IDBFactory, targetStoreName: string, error: Error): IDBFactory {
  const wrapTransaction = (transaction: IDBTransaction): IDBTransaction =>
    new Proxy(transaction, {
      get(target, property) {
        if (property === 'objectStore') {
          return (name: string) => {
            const store = target.objectStore(name);
            if (name !== targetStoreName) return store;
            return new Proxy(store, {
              get(storeTarget, storeProperty) {
                if (storeProperty === 'put' || storeProperty === 'add') {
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

function branchIdFor(worldId: string, label: string): string {
  return deriveStableId('branch', canonicalJson([worldId, label]));
}

describe('M8 branches: creation, listing, rename and isolation (M8-T-12, I-23)', () => {
  it('[M8-T-12] createBranch from head and snapshot copies the validated record, rewrites header branch fields, and never copies checkpoints/snapshots', async () => {
    const factory = new IDBFactory();
    const store = openM8SaveStore({ indexedDB: factory, now: () => 1_000 });
    const state = freshWorld('m8-branch-create');
    const worldId = state.worldId;
    await store.save(state, state.events, REGISTRY, {
      worldId, branchId: 'main', expectedPreviousRevision: null,
    });
    const snapshot0 = await store.createSnapshot({ worldId, branchId: 'main', label: 's0' });
    const advanced = advanceOnce(state);
    await store.save(advanced, advanced.events, REGISTRY, {
      worldId, branchId: 'main', expectedPreviousRevision: state.revision,
    });
    const snapshot1 = await store.createSnapshot({ worldId, branchId: 'main', label: 's1' });
    expect(snapshot1.revision).toBe(advanced.revision);
    expect(snapshot0.revision).toBe(state.revision);

    const mainBefore = canonicalJson(await rawGet(factory, 'm8Worlds', `${worldId}#main`));
    const snapshotsBefore = (await snapshotRaw(factory)).m8Snapshots as unknown[];
    const checkpointsBefore = (await snapshotRaw(factory)).m8Checkpoints as unknown[];

    const headBranch = await store.createBranch({ worldId, branchId: 'main', label: '  支线甲  ', from: 'head' });
    expect(headBranch.branchId).toBe(branchIdFor(worldId, '支线甲'));
    expect(headBranch.label).toBe('支线甲');
    expect(headBranch.worldKey).toBe(`${worldId}#${headBranch.branchId}`);
    expect(headBranch.worldId).toBe(worldId);
    expect(headBranch.parentBranchId).toBe('main');
    expect(headBranch.forkRevision).toBe(advanced.revision);
    expect(headBranch.forkMonthIndex).toBe(advanced.clock.monthIndex);
    expect(headBranch.createdBy).toBe('branch');
    expect(headBranch.createdAtEpochMs).toBe(1_000);

    const headLoaded = await requireLoaded(store, worldId, headBranch.branchId);
    expect(hashM8WorldState(headLoaded.state)).toBe(hashM8WorldState(advanced));
    expect(headLoaded.revision).toBe(advanced.revision);
    expect(headLoaded.monthIndex).toBe(advanced.clock.monthIndex);
    expect(headLoaded.header.branchId).toBe(headBranch.branchId);
    expect(headLoaded.header.parentBranchId).toBe('main');
    expect(headLoaded.header.forkRevision).toBe(advanced.revision);
    expect(headLoaded.history.events).toEqual(advanced.events);

    const rawAfterHead = await snapshotRaw(factory);
    expect(rawAfterHead.m8Checkpoints).toEqual(checkpointsBefore);
    expect(rawAfterHead.m8Snapshots).toEqual(snapshotsBefore);
    expect(canonicalJson(await rawGet(factory, 'm8Worlds', `${worldId}#main`))).toBe(mainBefore);

    const snapshotBranch = await store.createBranch({
      worldId, branchId: 'main', label: '快照分支', from: { snapshotId: snapshot0.snapshotId },
    });
    expect(snapshotBranch.parentBranchId).toBe('main');
    expect(snapshotBranch.forkRevision).toBe(snapshot0.revision);
    expect(snapshotBranch.forkMonthIndex).toBe(snapshot0.monthIndex);
    const snapshotLoaded = await requireLoaded(store, worldId, snapshotBranch.branchId);
    expect(snapshotLoaded.revision).toBe(snapshot0.revision);
    expect(hashM8WorldState(snapshotLoaded.state)).toBe(snapshot0.stateChecksum);
    expect(snapshotLoaded.header.forkRevision).toBe(snapshot0.revision);
    expect(snapshotLoaded.history.events).toEqual(state.events);
    expect(canonicalJson(await rawGet(factory, 'm8Worlds', `${worldId}#main`))).toBe(mainBefore);
    expect((await snapshotRaw(factory)).m8Snapshots).toEqual(snapshotsBefore);

    const list = await store.listBranches(worldId);
    expect(list.map((item) => item.branchId)).toEqual([
      'main',
      ...[headBranch.branchId, snapshotBranch.branchId].sort(compareStableIds),
    ]);
    const mainItem = list[0]!;
    expect(mainItem.revision).toBe(advanced.revision);
    expect(mainItem.monthIndex).toBe(advanced.clock.monthIndex);
    expect(mainItem.savedAtEpochMs).toBe(1_000);
    expect(mainItem.compatibility).toBe('current');
    const createdItem = list.find((item) => item.branchId === headBranch.branchId)!;
    expect(createdItem.revision).toBe(advanced.revision);
    expect(createdItem.compatibility).toBe('current');

    // Renaming the main branch changes only the label; branchId, worldKey and head stay intact.
    const renamed = await store.renameBranch({ worldId, branchId: 'main', label: '  新主线  ' });
    expect(renamed.branchId).toBe('main');
    expect(renamed.worldKey).toBe(`${worldId}#main`);
    expect(renamed.label).toBe('新主线');
    expect(canonicalJson(await rawGet(factory, 'm8Worlds', `${worldId}#main`))).toBe(mainBefore);
    const renamedList = await store.listBranches(worldId);
    expect(renamedList[0]).toMatchObject({ branchId: 'main', label: '新主线', parentBranchId: null });
    store.close();
  });

  it('[M8-T-12] rejects taken names, the fifth branch, invalid labels/identities, invalid sources and atomic write failures without partial writes', async () => {
    const factory = new IDBFactory();
    const store = openM8SaveStore({ indexedDB: factory, now: () => 500 });
    const world = freshWorld('m8-branch-negative');
    const worldId = world.worldId;
    await store.save(world, world.events, REGISTRY, {
      worldId, branchId: 'main', expectedPreviousRevision: null,
    });

    await expectStoreError(() => store.createBranch({ worldId, branchId: 'main', label: '主线', from: 'head' }), 'BRANCH_NAME_TAKEN');
    await expectStoreError(() => store.createBranch({ worldId, branchId: 'main', label: '   ', from: 'head' }), 'INVALID_LABEL');
    await expectStoreError(() => store.createBranch({ worldId, branchId: 'main', label: '', from: 'head' }), 'INVALID_LABEL');
    await expectStoreError(() => store.createBranch({ worldId, branchId: 'main', label: 'x'.repeat(41), from: 'head' }), 'INVALID_LABEL');
    await expectStoreError(() => store.createBranch({ worldId: 'bad#world', branchId: 'main', label: '支线', from: 'head' }), 'INVALID_IDENTITY');
    await expectStoreError(() => store.createBranch({ worldId, branchId: 'bad#branch', label: '支线', from: 'head' }), 'INVALID_IDENTITY');
    await expectStoreError(() => store.createBranch({ worldId, branchId: '', label: '支线', from: 'head' }), 'INVALID_IDENTITY');
    expect((await store.listBranches(worldId)).map((item) => item.label)).toEqual(['主线']);

    const first = await store.createBranch({ worldId, branchId: 'main', label: '  重复  ', from: 'head' });
    expect(first.label).toBe('重复');
    await expectStoreError(() => store.createBranch({ worldId, branchId: 'main', label: '重复', from: 'head' }), 'BRANCH_NAME_TAKEN');
    const boundary = await store.createBranch({ worldId, branchId: 'main', label: 'a'.repeat(40), from: 'head' });
    expect(boundary.label).toHaveLength(40);
    await store.createBranch({ worldId, branchId: 'main', label: '第四条', from: 'head' });
    expect(await store.listBranches(worldId)).toHaveLength(4);
    const beforeRejections = await snapshotRaw(factory);
    await expectStoreError(() => store.createBranch({ worldId, branchId: 'main', label: '第五条', from: 'head' }), 'BRANCH_LIMIT');
    await expectStoreError(() => store.createBranch({ worldId, branchId: 'main', label: '重复', from: 'head' }), 'BRANCH_NAME_TAKEN');
    await expectStoreError(() => store.createBranch({ worldId, branchId: 'main', label: '', from: 'head' }), 'INVALID_LABEL');
    expect(await snapshotRaw(factory)).toEqual(beforeRejections);

    // Source validation failures.
    const badWorld = freshWorld('m8-branch-bad-source');
    await store.save(badWorld, badWorld.events, REGISTRY, {
      worldId: badWorld.worldId, branchId: 'main', expectedPreviousRevision: null,
    });
    const badKey = `${badWorld.worldId}#main`;
    const rawBad = await rawGet(factory, 'm8Worlds', badKey) as Record<string, unknown>;
    await rawWrite(factory, 'm8Worlds', (worldStore) => {
      worldStore.put({ ...rawBad, stateChecksum: `sha256:${'0'.repeat(64)}` });
    });
    const sourceBefore = await snapshotRaw(factory);
    await expectStoreError(() => store.createBranch({ worldId: badWorld.worldId, branchId: 'main', label: '坏源', from: 'head' }), 'BRANCH_SOURCE_INVALID');
    await expectStoreError(() => store.createBranch({ worldId: badWorld.worldId, branchId: 'missing', label: '缺源', from: 'head' }), 'BRANCH_SOURCE_INVALID');
    await expectStoreError(() => store.createBranch({ worldId: 'world_missing', branchId: 'main', label: '无世界', from: 'head' }), 'BRANCH_SOURCE_INVALID');
    await expectStoreError(() => store.createBranch({ worldId: badWorld.worldId, branchId: 'main', label: '缺快照', from: { snapshotId: 'snapshot_missing' } }), 'SNAPSHOT_NOT_FOUND');
    expect(await snapshotRaw(factory)).toEqual(sourceBefore);

    // Snapshot ownership is scoped to its world/branch.
    const scoped = freshWorld('m8-branch-scope');
    await store.save(scoped, scoped.events, REGISTRY, {
      worldId: scoped.worldId, branchId: 'main', expectedPreviousRevision: null,
    });
    const scopedBranch = await store.createBranch({ worldId: scoped.worldId, branchId: 'main', label: '范围支线', from: 'head' });
    const mainSnapshot = await store.createSnapshot({ worldId: scoped.worldId, branchId: 'main', label: '主快照' });
    await expectStoreError(() => store.createBranch({
      worldId: scoped.worldId, branchId: scopedBranch.branchId, label: '越界恢复', from: { snapshotId: mainSnapshot.snapshotId },
    }), 'SNAPSHOT_NOT_FOUND');

    // Atomic createBranch: failing the m8Worlds put rolls the m8Branches put back.
    const atomicWorld = freshWorld('m8-branch-atomic');
    await store.save(atomicWorld, atomicWorld.events, REGISTRY, {
      worldId: atomicWorld.worldId, branchId: 'main', expectedPreviousRevision: null,
    });
    const beforeAtomic = await snapshotRaw(factory);
    const failing = openM8SaveStore({
      indexedDB: failPutOnStore(factory, 'm8Worlds', new Error('simulated branch world write failure')),
      now: () => 600,
    });
    await expect(failing.createBranch({ worldId: atomicWorld.worldId, branchId: 'main', label: '失败分支', from: 'head' }))
      .rejects.toThrow(/simulated branch world write failure/);
    failing.close();
    expect(await snapshotRaw(factory)).toEqual(beforeAtomic);
    store.close();
  });

  it('[M8-P-07] keeps multi-world mains/branches isolated across save, rename and cross-world parent lookups', async () => {
    const factory = new IDBFactory();
    const store = openM8SaveStore({ indexedDB: factory, now: () => 1_000 });
    const worldA = freshWorld('m8-branch-iso-a');
    const worldB = freshWorld('m8-branch-iso-b');
    for (const world of [worldA, worldB]) {
      await store.save(world, world.events, REGISTRY, {
        worldId: world.worldId, branchId: 'main', expectedPreviousRevision: null,
      });
    }
    const branchA = await store.createBranch({ worldId: worldA.worldId, branchId: 'main', label: '同名支线', from: 'head' });
    const branchB = await store.createBranch({ worldId: worldB.worldId, branchId: 'main', label: '同名支线', from: 'head' });
    expect(branchA.branchId).not.toBe(branchB.branchId);

    const rawB = (await snapshotRaw(factory));
    const bEntries = (storeName: string, raw: Record<string, unknown[]>) =>
      canonicalJson((raw[storeName] as Array<Record<string, unknown>>)
        .filter((entry) => entry.worldId === worldB.worldId));

    // Save and rename operations in A never alter any B record.
    const advancedA = advanceOnce((await requireLoaded(store, worldA.worldId, 'main')).state);
    await store.save(advancedA, advancedA.events, REGISTRY, {
      worldId: worldA.worldId, branchId: 'main', expectedPreviousRevision: worldA.revision,
    });
    await store.renameBranch({ worldId: worldA.worldId, branchId: 'main', label: 'A 新主线' });
    const branchAState = await requireLoaded(store, worldA.worldId, branchA.branchId);
    const advancedA1 = withRevision(advanceOnce(branchAState.state), branchAState.revision + 1);
    await store.save(advancedA1, advancedA1.events, REGISTRY, {
      worldId: worldA.worldId, branchId: branchA.branchId, expectedPreviousRevision: branchAState.revision,
    });
    const rawAfter = await snapshotRaw(factory);
    for (const storeName of ALL_STORES) {
      expect(bEntries(storeName, rawAfter)).toBe(bEntries(storeName, rawB));
    }
    expect((await store.listBranches(worldA.worldId)).map((item) => item.branchId))
      .toEqual(['main', branchA.branchId].sort((l, r) => (l === 'main' ? -1 : r === 'main' ? 1 : compareStableIds(l, r))));
    expect((await store.listBranches(worldB.worldId)).map((item) => item.branchId))
      .toEqual(['main', branchB.branchId].sort((l, r) => (l === 'main' ? -1 : r === 'main' ? 1 : compareStableIds(l, r))));
    expect(canonicalJson(await rawGet(factory, 'm8Worlds', `${worldB.worldId}#main`)))
      .toBe(canonicalJson((rawB.m8Worlds as Array<Record<string, unknown>>)
        .find((entry) => entry.worldKey === `${worldB.worldId}#main`)));

    // Tampered branch records (worldKey identity mismatch) are rejected, never silently re-keyed.
    const mainBranchRaw = await rawGet(factory, 'm8Branches', `${worldB.worldId}#main`) as Record<string, unknown>;
    await rawWrite(factory, 'm8Branches', (branchStore) => {
      branchStore.put({ ...mainBranchRaw, worldId: worldA.worldId });
    });
    await expectStoreError(() => store.listBranches(worldB.worldId), 'CORRUPT_RECORD');
    const tamperedLoad = await store.loadM8(worldB.worldId, 'main', REGISTRY);
    expect(['corrupt', 'recovered']).toContain(tamperedLoad.status);
    if (tamperedLoad.status === 'corrupt') {
      expect(tamperedLoad.problems.length).toBeGreaterThan(0);
    }
    store.close();
  });

  it('[M8-T-12] I-23 property: forking from head or snapshot isolates A and B across interleaved saves and reloads', { timeout: 240_000 }, async () => {
    const samples: string[] = [];
    await fc.assert(
      fc.asyncProperty(
        fc.stringMatching(/^[a-z0-9]{2,5}$/),
        fc.boolean(),
        fc.integer({ min: 0, max: 1 }),
        fc.integer({ min: 0, max: 2 }),
        fc.integer({ min: 0, max: 2 }),
        fc.boolean(),
        async (suffix, forkFromHead, preMonths, sa, sb, interleave) => {
          const seed = `m8-bp-${suffix}`;
          samples.push(seed);
          const factory = new IDBFactory();
          const dbName = `m8-branch-prop-${suffix}`;
          let clock = 1_000;
          let store = openM8SaveStore({ indexedDB: factory, dbName, now: () => ++clock });
          const base = freshWorld(seed);
          const worldId = base.worldId;
          await store.save(base, base.events, REGISTRY, {
            worldId, branchId: 'main', expectedPreviousRevision: null,
          });
          let forkState = base;
          for (let month = 0; month < preMonths; month += 1) {
            forkState = advanceOnce(forkState);
            await store.save(forkState, forkState.events, REGISTRY, {
              worldId, branchId: 'main', expectedPreviousRevision: forkState.revision - 1,
            });
          }
          const forkRevision = forkState.revision;
          const forkMonth = forkState.clock.monthIndex;
          const forkSequence = forkState.eventSequence;
          const forkEvents = forkState.events;
          const from = forkFromHead
            ? 'head' as const
            : { snapshotId: (await store.createSnapshot({ worldId, branchId: 'main', label: 'fork-base' })).snapshotId };
          const branch = await store.createBranch({ worldId, branchId: 'main', label: `分支-${suffix}`, from });
          const branchLoaded = await requireLoaded(store, worldId, branch.branchId);
          expect(hashM8WorldState(branchLoaded.state)).toBe(hashM8WorldState(forkState));
          expect(branchLoaded.revision).toBe(forkRevision);

          const referenceA = (() => {
            let state = forkState;
            for (let step = 0; step < sa; step += 1) state = advanceOnce(state);
            return state;
          })();
          const referenceB = (() => {
            let state = forkState;
            for (let step = 0; step < sb; step += 1) state = advanceOnce(state);
            return state;
          })();

          let doneA = 0;
          let doneB = 0;
          const maxSteps = Math.max(sa, sb);
          for (let step = 0; step < maxSteps; step += 1) {
            const targets: Array<'A' | 'B'> = interleave ? ['A', 'B'] : ['B', 'A'];
            for (const target of targets) {
              if (target === 'A' && doneA < sa) {
                store.close();
                store = openM8SaveStore({ indexedDB: factory, dbName, now: () => ++clock });
                const loaded = await requireLoaded(store, worldId, 'main');
                const next = advanceOnce(loaded.state);
                await store.save(next, next.events, REGISTRY, {
                  worldId, branchId: 'main', expectedPreviousRevision: loaded.revision,
                });
                doneA += 1;
              } else if (target === 'B' && doneB < sb) {
                store.close();
                store = openM8SaveStore({ indexedDB: factory, dbName, now: () => ++clock });
                const loaded = await requireLoaded(store, worldId, branch.branchId);
                const next = advanceOnce(loaded.state);
                await store.save(next, next.events, REGISTRY, {
                  worldId, branchId: branch.branchId, expectedPreviousRevision: loaded.revision,
                });
                doneB += 1;
              }
            }
          }
          store.close();
          const reopened = openM8SaveStore({ indexedDB: factory, dbName, now: () => ++clock });
          const finalA = await requireLoaded(reopened, worldId, 'main');
          const finalB = await requireLoaded(reopened, worldId, branch.branchId);
          reopened.close();

          expect(hashM8WorldState(finalA.state)).toBe(hashM8WorldState(referenceA));
          expect(hashM8WorldState(finalB.state)).toBe(hashM8WorldState(referenceB));
          expect(finalA.revision).toBe(forkRevision + sa);
          expect(finalB.revision).toBe(forkRevision + sb);
          expect(finalA.monthIndex).toBe(forkMonth + sa);
          expect(finalB.monthIndex).toBe(forkMonth + sb);

          const prefixA = finalA.history.events.slice(0, forkEvents.length);
          const prefixB = finalB.history.events.slice(0, forkEvents.length);
          expect(canonicalJson(prefixA)).toBe(canonicalJson(forkEvents));
          expect(canonicalJson(prefixB)).toBe(canonicalJson(forkEvents));
          expect(canonicalJson(prefixA)).toBe(canonicalJson(prefixB));

          const postA = finalA.history.events.slice(forkEvents.length);
          const postB = finalB.history.events.slice(forkEvents.length);
          expect(postA).toEqual(referenceA.events.slice(forkEvents.length));
          expect(postB).toEqual(referenceB.events.slice(forkEvents.length));
          expect(postA).toHaveLength(referenceA.events.length - forkEvents.length);
          expect(postB).toHaveLength(referenceB.events.length - forkEvents.length);
          expect(finalA.history.headSequence).toBe(forkSequence + referenceA.events.length - forkEvents.length);
          expect(finalB.history.headSequence).toBe(forkSequence + referenceB.events.length - forkEvents.length);
          if (sa === 0) expect(postA).toEqual([]);
          if (sb === 0) expect(postB).toEqual([]);
          // The fork prelude is shared byte-for-byte; each branch's own tail matches its own reference only.
          expect(canonicalJson(finalA.history.events.slice(0, forkEvents.length)))
            .toBe(canonicalJson(finalB.history.events.slice(0, forkEvents.length)));
        },
      ),
      { seed: 20261222, numRuns: 3 },
    );
    expect(samples).toHaveLength(3);
    expect(new Set(samples).size).toBeGreaterThan(1);
  });
});

describe('M8 branch naming limits property (M8-T-12)', () => {
  it('applies trim/1..40 validation, per-world label uniqueness and the four-branch cap with exact error codes', { timeout: 120_000 }, async () => {
    const labels = fc.array(
      fc.constantFrom('甲', '乙', '丙', '丁', '  戊  ', '', '   ', 'z'.repeat(41), 'z'.repeat(40)),
      { minLength: 3, maxLength: 6 },
    );
    await fc.assert(
      fc.asyncProperty(fc.stringMatching(/^[a-z0-9]{2,5}$/), labels, async (suffix, requestedLabels) => {
        const factory = new IDBFactory();
        const dbName = `m8-branch-names-${suffix}`;
        const store = openM8SaveStore({ indexedDB: factory, dbName, now: () => 1_100 });
        const world = freshWorld(`m8-names-${suffix}`);
        const worldId = world.worldId;
        await store.save(world, world.events, REGISTRY, {
          worldId, branchId: 'main', expectedPreviousRevision: null,
        });
        const used = new Set(['主线']);
        let count = 1;
        for (const rawLabel of requestedLabels) {
          const trimmed = rawLabel.trim();
          const before = await snapshotRaw(factory, dbName);
          if (trimmed.length === 0 || trimmed.length > 40) {
            await expectStoreError(() => store.createBranch({ worldId, branchId: 'main', label: rawLabel, from: 'head' }), 'INVALID_LABEL');
            expect(await snapshotRaw(factory, dbName)).toEqual(before);
          } else if (used.has(trimmed)) {
            await expectStoreError(() => store.createBranch({ worldId, branchId: 'main', label: rawLabel, from: 'head' }), 'BRANCH_NAME_TAKEN');
            expect(await snapshotRaw(factory, dbName)).toEqual(before);
          } else if (count >= 4) {
            await expectStoreError(() => store.createBranch({ worldId, branchId: 'main', label: rawLabel, from: 'head' }), 'BRANCH_LIMIT');
            expect(await snapshotRaw(factory, dbName)).toEqual(before);
          } else {
            const branch = await store.createBranch({ worldId, branchId: 'main', label: rawLabel, from: 'head' });
            expect(branch.label).toBe(trimmed);
            expect(branch.branchId).toBe(branchIdFor(worldId, trimmed));
            expect(branch.worldKey).toBe(`${worldId}#${branch.branchId}`);
            used.add(trimmed);
            count += 1;
          }
          const listed = await store.listBranches(worldId);
          expect(listed).toHaveLength(count);
          expect(listed[0]!.branchId).toBe('main');
          expect(new Set(listed.map((item) => item.label)).size).toBe(listed.length);
          expect(listed.every((item) => item.worldKey === `${worldId}#${item.branchId}`)).toBe(true);
        }
        store.close();
      }),
      { seed: 20261222, numRuns: 3 },
    );
  });
});
