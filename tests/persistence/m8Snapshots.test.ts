import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { advanceM8Month, type M8ArchiveBudgetContext } from '../../src/simulation/core/m8Engine';
import { createM8ContentRegistry } from '../../src/simulation/core/m8Content';
import { createM8World } from '../../src/simulation/core/m8WorldCreation';
import { canonicalJson, hashCanonical } from '../../src/simulation/core/hash';
import { compareStableIds, deriveStableId } from '../../src/simulation/core/ids';
import { hashM8WorldState } from '../../src/simulation/core/m8State';
import { M8_MAX_SNAPSHOTS_PER_BRANCH, type M8WorldState } from '../../src/simulation/core/m8Types';
import {
  validateM8DurableHeaderV7,
  validateM8PortableHistoryV7,
} from '../../src/persistence/m8Archive';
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

async function rawDelete(factory: IDBFactory, storeName: string, key: IDBValidKey): Promise<void> {
  await rawWrite(factory, storeName, (store) => { store.delete(key); });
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

describe('M8 snapshots: create, list, delete and restore (M8-P-12, I-24)', () => {
  it('[M8-P-12] createSnapshot writes a self-contained validated record, leaves head/history untouched and is idempotent for the same label and revision', async () => {
    const factory = new IDBFactory();
    let now = 1_000;
    const store = openM8SaveStore({ indexedDB: factory, now: () => now });
    const state = freshWorld('m8-snapshot-create');
    const worldId = state.worldId;
    const worldKey = `${worldId}#main`;
    await store.save(state, state.events, REGISTRY, {
      worldId, branchId: 'main', expectedPreviousRevision: null,
    });
    const headBefore = canonicalJson(await rawGet(factory, 'm8Worlds', worldKey));

    now = 1_001;
    const snapshot = await store.createSnapshot({ worldId, branchId: 'main', label: '  起点  ' });
    expect(snapshot.snapshotId).toBe(deriveStableId('snapshot', `${worldKey}|${state.revision}|起点`));
    expect(snapshot.worldKey).toBe(worldKey);
    expect(snapshot.worldId).toBe(worldId);
    expect(snapshot.branchId).toBe('main');
    expect(snapshot.label).toBe('起点');
    expect(snapshot.createdAtEpochMs).toBe(1_001);
    expect(snapshot.revision).toBe(state.revision);
    expect(snapshot.monthIndex).toBe(state.clock.monthIndex);
    expect(snapshot.stateChecksum).toBe(hashCanonical(state));
    expect(snapshot.stateChecksum).toBe(hashM8WorldState(state));
    expect(snapshot.stateChecksum).toBe(hashCanonical(snapshot.state));
    expect(hashM8WorldState(snapshot.state)).toBe(hashM8WorldState(state));
    expect(snapshot.state).toEqual(state);
    expect(validateM8DurableHeaderV7(snapshot.header).branchId).toBe('main');
    expect(validateM8PortableHistoryV7(snapshot.history, { header: snapshot.header }).checksum)
      .toBe(snapshot.history.checksum);

    expect(canonicalJson(await rawGet(factory, 'm8Worlds', worldKey))).toBe(headBefore);
    const rawAfterFirst = await snapshotRaw(factory);
    expect(rawAfterFirst.m8Snapshots).toHaveLength(1);

    now = 1_999;
    const idempotent = await store.createSnapshot({ worldId, branchId: 'main', label: '起点' });
    expect(idempotent.snapshotId).toBe(snapshot.snapshotId);
    expect(idempotent.createdAtEpochMs).toBe(1_001);
    expect(await snapshotRaw(factory)).toEqual(rawAfterFirst);

    const otherLabel = await store.createSnapshot({ worldId, branchId: 'main', label: '另一快照' });
    expect(otherLabel.snapshotId).not.toBe(snapshot.snapshotId);
    expect(otherLabel.createdAtEpochMs).toBe(1_999);

    const advanced = advanceOnce(state);
    await store.save(advanced, advanced.events, REGISTRY, {
      worldId, branchId: 'main', expectedPreviousRevision: state.revision,
    });
    const headAfterAdvance = canonicalJson(await rawGet(factory, 'm8Worlds', worldKey));
    now = 2_000;
    const nextRevision = await store.createSnapshot({ worldId, branchId: 'main', label: '起点' });
    expect(nextRevision.snapshotId).not.toBe(snapshot.snapshotId);
    expect(nextRevision.snapshotId).toBe(deriveStableId('snapshot', `${worldKey}|${advanced.revision}|起点`));
    expect(nextRevision.revision).toBe(advanced.revision);
    expect(nextRevision.stateChecksum).toBe(hashM8WorldState(advanced));
    expect(canonicalJson(await rawGet(factory, 'm8Worlds', worldKey))).toBe(headAfterAdvance);
    expect((await snapshotRaw(factory)).m8Snapshots).toHaveLength(3);

    // Missing or damaged heads never produce a snapshot.
    const broken = freshWorld('m8-snapshot-broken');
    await store.save(broken, broken.events, REGISTRY, {
      worldId: broken.worldId, branchId: 'main', expectedPreviousRevision: null,
    });
    const brokenBranch = await store.createBranch({ worldId: broken.worldId, branchId: 'main', label: '缺头分支', from: 'head' });
    await rawDelete(factory, 'm8Worlds', brokenBranch.worldKey);
    const beforeMissingHead = await snapshotRaw(factory);
    await expectStoreError(() => store.createSnapshot({
      worldId: broken.worldId, branchId: brokenBranch.branchId, label: '无头',
    }), 'BRANCH_SOURCE_INVALID');
    expect(await snapshotRaw(factory)).toEqual(beforeMissingHead);
    store.close();
  });

  it('[M8-P-12] enforces SNAPSHOT_LIMIT at four, orders by createdAtEpochMs desc then snapshotId asc, scopes per branch and deletes single snapshots', async () => {
    expect(M8_MAX_SNAPSHOTS_PER_BRANCH).toBe(4);
    const factory = new IDBFactory();
    let now = 200;
    const store = openM8SaveStore({ indexedDB: factory, now: () => now });
    const world = freshWorld('m8-snapshot-limit');
    const worldId = world.worldId;
    await store.save(world, world.events, REGISTRY, {
      worldId, branchId: 'main', expectedPreviousRevision: null,
    });
    const created: string[] = [];
    for (let index = 0; index < 4; index += 1) {
      now = 201 + index;
      const snapshot = await store.createSnapshot({ worldId, branchId: 'main', label: `快照${index}` });
      created.push(snapshot.snapshotId);
    }
    const beforeFifth = await snapshotRaw(factory);
    now = 300;
    await expectStoreError(() => store.createSnapshot({ worldId, branchId: 'main', label: '第五个' }), 'SNAPSHOT_LIMIT');
    expect(await snapshotRaw(factory)).toEqual(beforeFifth);

    const listed = await store.listSnapshots({ worldId, branchId: 'main' });
    expect(listed.map((item) => item.label)).toEqual(['快照3', '快照2', '快照1', '快照0']);
    expect(listed.map((item) => item.createdAtEpochMs)).toEqual([204, 203, 202, 201]);
    expect(listed.every((item) => item.worldKey === `${worldId}#main` && item.worldId === worldId && item.branchId === 'main'))
      .toBe(true);
    expect(listed.every((item) => item.stateChecksum === hashM8WorldState(world))).toBe(true);

    // Tie-break: equal createdAtEpochMs orders by snapshotId ascending.
    const tieFactory = new IDBFactory();
    const tieStore = openM8SaveStore({ indexedDB: tieFactory, now: () => 500 });
    const tieWorld = freshWorld('m8-snapshot-ties');
    await tieStore.save(tieWorld, tieWorld.events, REGISTRY, {
      worldId: tieWorld.worldId, branchId: 'main', expectedPreviousRevision: null,
    });
    const tied = [
      await tieStore.createSnapshot({ worldId: tieWorld.worldId, branchId: 'main', label: '乙' }),
      await tieStore.createSnapshot({ worldId: tieWorld.worldId, branchId: 'main', label: '甲' }),
      await tieStore.createSnapshot({ worldId: tieWorld.worldId, branchId: 'main', label: '丙' }),
    ];
    const tiedOrder = await tieStore.listSnapshots({ worldId: tieWorld.worldId, branchId: 'main' });
    expect(tiedOrder.map((item) => item.snapshotId))
      .toEqual(tied.map((item) => item.snapshotId).sort(compareStableIds));
    tieStore.close();

    // Scoped per branch and world.
    const branch = await store.createBranch({ worldId, branchId: 'main', label: '快照分支', from: 'head' });
    const branchSnapshot = await store.createSnapshot({
      worldId, branchId: branch.branchId, label: '分支快照',
    });
    expect((await store.listSnapshots({ worldId, branchId: branch.branchId })).map((item) => item.snapshotId))
      .toEqual([branchSnapshot.snapshotId]);
    expect(await store.listSnapshots({ worldId, branchId: 'main' })).toHaveLength(4);
    const otherWorld = freshWorld('m8-snapshot-other');
    await store.save(otherWorld, otherWorld.events, REGISTRY, {
      worldId: otherWorld.worldId, branchId: 'main', expectedPreviousRevision: null,
    });
    const otherSnapshot = await store.createSnapshot({
      worldId: otherWorld.worldId, branchId: 'main', label: '快照0',
    });
    expect((await store.listSnapshots({ worldId: otherWorld.worldId, branchId: 'main' })).map((item) => item.snapshotId))
      .toEqual([otherSnapshot.snapshotId]);
    expect(await store.listSnapshots({ worldId, branchId: 'main' })).toHaveLength(4);

    // Delete removes only the chosen snapshot; unknown or out-of-scope ids reject without writes.
    await store.deleteSnapshot({ worldId, branchId: 'main', snapshotId: created[0]! });
    expect((await store.listSnapshots({ worldId, branchId: 'main' })).map((item) => item.snapshotId))
      .toEqual([created[3]!, created[2]!, created[1]!]);
    const beforeDeleteErrors = await snapshotRaw(factory);
    await expectStoreError(() => store.deleteSnapshot({
      worldId, branchId: 'main', snapshotId: 'snapshot_missing',
    }), 'SNAPSHOT_NOT_FOUND');
    await expectStoreError(() => store.deleteSnapshot({
      worldId, branchId: 'main', snapshotId: branchSnapshot.snapshotId,
    }), 'SNAPSHOT_NOT_FOUND');
    await expectStoreError(() => store.deleteSnapshot({
      worldId: otherWorld.worldId, branchId: 'main', snapshotId: created[1]!,
    }), 'SNAPSHOT_NOT_FOUND');
    expect(await snapshotRaw(factory)).toEqual(beforeDeleteErrors);
    expect(await rawGet(factory, 'm8Snapshots', branchSnapshot.snapshotId)).toBeDefined();

    now = 400;
    const replacement = await store.createSnapshot({ worldId, branchId: 'main', label: '补位快照' });
    expect(replacement.snapshotId).toBe(deriveStableId('snapshot', `${worldId}#main|${world.revision}|补位快照`));
    expect(await store.listSnapshots({ worldId, branchId: 'main' })).toHaveLength(4);
    store.close();
  });

  it('[M8-P-12/I-24] restoreSnapshot creates a new branch whose head equals the snapshot, leaves the source branch untouched, and rejects tampered snapshots with SNAPSHOT_CORRUPT', async () => {
    const factory = new IDBFactory();
    const now = 300;
    const store = openM8SaveStore({ indexedDB: factory, now: () => now });
    const state = freshWorld('m8-snapshot-restore');
    const worldId = state.worldId;
    const mainKey = `${worldId}#main`;
    await store.save(state, state.events, REGISTRY, {
      worldId, branchId: 'main', expectedPreviousRevision: null,
    });
    const snap0 = await store.createSnapshot({ worldId, branchId: 'main', label: '基线' });
    const advanced = advanceOnce(state);
    await store.save(advanced, advanced.events, REGISTRY, {
      worldId, branchId: 'main', expectedPreviousRevision: state.revision,
    });
    const snap1 = await store.createSnapshot({ worldId, branchId: 'main', label: '月1' });
    const mainBefore = canonicalJson(await rawGet(factory, 'm8Worlds', mainKey));
    const snapshotsBefore = (await snapshotRaw(factory)).m8Snapshots as unknown[];

    const restored = await store.restoreSnapshot({
      worldId, branchId: 'main', snapshotId: snap0.snapshotId, label: '回到基线',
    });
    expect(restored.parentBranchId).toBe('main');
    expect(restored.forkRevision).toBe(snap0.revision);
    expect(restored.forkMonthIndex).toBe(snap0.monthIndex);
    expect(restored.label).toBe('回到基线');
    expect(restored.createdBy).toBe('branch');
    expect(restored.branchId).toBe(deriveStableId('branch', canonicalJson([worldId, '回到基线'])));
    const restoredLoaded = await requireLoaded(store, worldId, restored.branchId);
    expect(hashM8WorldState(restoredLoaded.state)).toBe(snap0.stateChecksum);
    expect(restoredLoaded.revision).toBe(snap0.revision);
    expect(restoredLoaded.monthIndex).toBe(snap0.monthIndex);
    expect(restoredLoaded.header.branchId).toBe(restored.branchId);
    expect(restoredLoaded.header.parentBranchId).toBe('main');
    expect(restoredLoaded.header.forkRevision).toBe(snap0.revision);
    expect(restoredLoaded.history.events).toEqual(state.events);

    expect(canonicalJson(await rawGet(factory, 'm8Worlds', mainKey))).toBe(mainBefore);
    expect((await snapshotRaw(factory)).m8Snapshots).toEqual(snapshotsBefore);
    const rawAfterRestore = await snapshotRaw(factory);
    expect((rawAfterRestore.m8Checkpoints as Array<Record<string, unknown>>)
      .filter((entry) => entry.worldKey === restored.worldKey)).toHaveLength(0);
    expect((rawAfterRestore.m8Snapshots as Array<Record<string, unknown>>)
      .filter((entry) => entry.worldKey === restored.worldKey)).toHaveLength(0);

    // Restore never rewinds the source and can create further branches until the branch cap.
    const restoredB = await store.restoreSnapshot({
      worldId, branchId: 'main', snapshotId: snap1.snapshotId, label: '回到月1',
    });
    const restoredBLoaded = await requireLoaded(store, worldId, restoredB.branchId);
    expect(hashM8WorldState(restoredBLoaded.state)).toBe(snap1.stateChecksum);
    expect(restoredBLoaded.revision).toBe(advanced.revision);
    const restoredC = await store.restoreSnapshot({
      worldId, branchId: 'main', snapshotId: snap0.snapshotId, label: '第三次恢复',
    });
    expect(await store.listBranches(worldId)).toHaveLength(4);
    const beforeLimit = await snapshotRaw(factory);
    await expectStoreError(() => store.restoreSnapshot({
      worldId, branchId: 'main', snapshotId: snap0.snapshotId, label: '第四次恢复',
    }), 'BRANCH_LIMIT');
    expect(await snapshotRaw(factory)).toEqual(beforeLimit);
    expect(restoredC.parentBranchId).toBe('main');
    expect(canonicalJson(await rawGet(factory, 'm8Worlds', mainKey))).toBe(mainBefore);

    // Tampered snapshots are rejected with SNAPSHOT_CORRUPT and never modify any head.
    const tamperCases: Array<[string, (record: Record<string, unknown>) => Record<string, unknown>]> = [
      ['state revision tamper', (record) => ({
        ...record,
        state: { ...(record.state as Record<string, unknown>), revision: 999 },
      })],
      ['checksum tamper', (record) => ({ ...record, stateChecksum: `sha256:${'0'.repeat(64)}` })],
      ['header tamper', (record) => ({
        ...record,
        header: { ...(record.header as Record<string, unknown>), seed: 'tampered-seed' },
      })],
      ['history tamper', (record) => ({
        ...record,
        history: {
          ...(record.history as Record<string, unknown>),
          checksum: `sha256:${'1'.repeat(64)}`,
        },
      })],
    ];
    for (const [name, mutate] of tamperCases) {
      const rawSnapshot = await rawGet(factory, 'm8Snapshots', snap0.snapshotId) as Record<string, unknown>;
      await rawWrite(factory, 'm8Snapshots', (snapshotStore) => {
        snapshotStore.put(mutate(rawSnapshot));
      });
      const before = await snapshotRaw(factory);
      const worldBefore = canonicalJson(await rawGet(factory, 'm8Worlds', mainKey));
      await expectStoreError(() => store.restoreSnapshot({
        worldId, branchId: 'main', snapshotId: snap0.snapshotId, label: `坏快照-${name}`,
      }), 'SNAPSHOT_CORRUPT');
      expect(await snapshotRaw(factory)).toEqual(before);
      expect(canonicalJson(await rawGet(factory, 'm8Worlds', mainKey))).toBe(worldBefore);
    }

    // worldKey identity mismatch inside the snapshot record is corrupt when ownership matches.
    const validSnapshot = await rawGet(factory, 'm8Snapshots', snap1.snapshotId) as Record<string, unknown>;
    await rawWrite(factory, 'm8Snapshots', (snapshotStore) => {
      snapshotStore.put({ ...validSnapshot, worldKey: `${worldId}#elsewhere` });
    });
    const beforeKeyTamper = await snapshotRaw(factory);
    await expectStoreError(() => store.restoreSnapshot({
      worldId, branchId: 'main', snapshotId: snap1.snapshotId, label: '错键快照',
    }), 'SNAPSHOT_CORRUPT');
    expect(await snapshotRaw(factory)).toEqual(beforeKeyTamper);

    // Ownership mismatch (other world/branch) or missing snapshot is SNAPSHOT_NOT_FOUND.
    const restoredOwner = await rawGet(factory, 'm8Snapshots', snap1.snapshotId) as Record<string, unknown>;
    await rawWrite(factory, 'm8Snapshots', (snapshotStore) => {
      snapshotStore.put({ ...restoredOwner, worldKey: `${worldId}#main`, worldId: worldId, branchId: 'main' });
    });
    await expectStoreError(() => store.restoreSnapshot({
      worldId: 'world_other', branchId: 'main', snapshotId: snap1.snapshotId, label: '错世界',
    }), 'SNAPSHOT_NOT_FOUND');
    await expectStoreError(() => store.restoreSnapshot({
      worldId, branchId: 'main', snapshotId: 'snapshot_missing', label: '缺快照',
    }), 'SNAPSHOT_NOT_FOUND');
    await expectStoreError(() => store.restoreSnapshot({
      worldId, branchId: 'main', snapshotId: snap1.snapshotId, label: '合法恢复',
    }), 'BRANCH_LIMIT');
    store.close();
  });

  it('[I-24] property: snapshot checksum equals the state hash and restore yields a new branch head equal to the snapshot while the source stays unchanged', { timeout: 240_000 }, async () => {
    const samples: string[] = [];
    await fc.assert(
      fc.asyncProperty(
        fc.stringMatching(/^[a-z0-9]{2,5}$/),
        fc.integer({ min: 0, max: 2 }),
        fc.integer({ min: 0, max: 2 }),
        async (suffix, beforeMonths, afterMonths) => {
          const seed = `m8-sp-${suffix}`;
          samples.push(seed);
          const factory = new IDBFactory();
          const dbName = `m8-snapshot-prop-${suffix}`;
          let clock = 5_000;
          const store = openM8SaveStore({ indexedDB: factory, dbName, now: () => ++clock });
          const world = freshWorld(seed);
          const worldId = world.worldId;
          await store.save(world, world.events, REGISTRY, {
            worldId, branchId: 'main', expectedPreviousRevision: null,
          });
          let state = world;
          for (let month = 0; month < beforeMonths; month += 1) {
            state = advanceOnce(state);
            await store.save(state, state.events, REGISTRY, {
              worldId, branchId: 'main', expectedPreviousRevision: state.revision - 1,
            });
          }
          const snapshotState = state;
          const snapshot = await store.createSnapshot({ worldId, branchId: 'main', label: `snap-${suffix}` });
          expect(snapshot.stateChecksum).toBe(hashM8WorldState(snapshotState));
          expect(snapshot.stateChecksum).toBe(hashCanonical(snapshot.state));
          expect(snapshot.revision).toBe(snapshotState.revision);
          expect(snapshot.monthIndex).toBe(snapshotState.clock.monthIndex);

          let head = state;
          for (let month = 0; month < afterMonths; month += 1) {
            head = advanceOnce(head);
            await store.save(head, head.events, REGISTRY, {
              worldId, branchId: 'main', expectedPreviousRevision: head.revision - 1,
            });
          }
          const restored = await store.restoreSnapshot({
            worldId, branchId: 'main', snapshotId: snapshot.snapshotId, label: `restore-${suffix}`,
          });
          const restoredLoaded = await requireLoaded(store, worldId, restored.branchId);
          expect(hashM8WorldState(restoredLoaded.state)).toBe(snapshot.stateChecksum);
          expect(restoredLoaded.revision).toBe(snapshot.revision);
          expect(restoredLoaded.monthIndex).toBe(snapshot.monthIndex);
          expect(restoredLoaded.header.branchId).toBe(restored.branchId);
          expect(restoredLoaded.header.parentBranchId).toBe('main');
          expect(restoredLoaded.header.forkRevision).toBe(snapshot.revision);

          const sourceLoaded = await requireLoaded(store, worldId, 'main');
          expect(hashM8WorldState(sourceLoaded.state)).toBe(hashM8WorldState(head));
          expect(sourceLoaded.revision).toBe(head.revision);
          expect((await store.listSnapshots({ worldId, branchId: 'main' })).map((item) => item.snapshotId))
            .toEqual([snapshot.snapshotId]);
          expect((await store.listBranches(worldId)).map((item) => item.branchId))
            .toContain(restored.branchId);
          store.close();
        },
      ),
      { seed: 20261222, numRuns: 3 },
    );
    expect(samples).toHaveLength(3);
    expect(new Set(samples).size).toBeGreaterThan(1);
  });
});
