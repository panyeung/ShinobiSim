import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { hashCanonical } from '../../src/simulation/core/hash';
import { compareStableIds } from '../../src/simulation/core/ids';
import { createM9ContentRegistry, M9_STANDARD_SCENARIO_ID } from '../../src/simulation/core/m9Content';
import { hashM9WorldState } from '../../src/simulation/core/m9State';
import { createM9World } from '../../src/simulation/core/m9WorldCreation';
import {
  M9_INDEXEDDB_BRANCHES_STORE,
  M9_INDEXEDDB_CHECKPOINTS_STORE,
  M9_INDEXEDDB_DATABASE_NAME,
  M9_INDEXEDDB_MODS_STORE,
  M9_INDEXEDDB_QUARANTINE_STORE,
  M9_INDEXEDDB_SNAPSHOTS_STORE,
  M9_INDEXEDDB_WORLDS_STORE,
  type M9WorldState,
} from '../../src/simulation/core/m9Types';
import {
  createM9PortableArchive,
  decodeM9PortableArchive,
  encodeM9PortableArchive,
} from '../../src/persistence/m9Archive';
import {
  M9SaveConflictError,
  M9StoreError,
  openM9SaveStore,
  type M9SaveStore,
} from '../../src/persistence/m9Store';

const REGISTRY = createM9ContentRegistry();
const EMPTY_RULES: M9WorldState['rules'] = {
  traitIdsByCharacterId: {},
  metersByCharacterId: {},
  ruleFireCounts: {},
};
const ALL_STORES = [
  M9_INDEXEDDB_WORLDS_STORE,
  M9_INDEXEDDB_CHECKPOINTS_STORE,
  M9_INDEXEDDB_QUARANTINE_STORE,
  M9_INDEXEDDB_SNAPSHOTS_STORE,
  M9_INDEXEDDB_BRANCHES_STORE,
  M9_INDEXEDDB_MODS_STORE,
] as const;

function freshState(seed: string): M9WorldState {
  return createM9World({ seed, registry: REGISTRY });
}

function withRevision(state: M9WorldState, revision: number): M9WorldState {
  const next = structuredClone(state);
  next.revision = revision;
  return next;
}

function openRaw(factory: IDBFactory, dbName = M9_INDEXEDDB_DATABASE_NAME): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(dbName, 1);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function rawGetAll(factory: IDBFactory, storeName: string): Promise<unknown[]> {
  const db = await openRaw(factory);
  try {
    return await new Promise<unknown[]>((resolve, reject) => {
      const tx = db.transaction([storeName], 'readonly');
      const request = tx.objectStore(storeName).getAll();
      request.onsuccess = () => resolve(request.result as unknown[]);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

async function rawPut(factory: IDBFactory, storeName: string, record: unknown): Promise<void> {
  const db = await openRaw(factory);
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([storeName], 'readwrite');
      tx.objectStore(storeName).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

async function expectStoreError(run: () => Promise<unknown>, code: string): Promise<M9StoreError> {
  let caught: unknown;
  try {
    await run();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(M9StoreError);
  const error = caught as M9StoreError;
  expect(error.code).toBe(code);
  return error;
}

function openTestStore(factory: IDBFactory, clock: { now: number }): M9SaveStore {
  return openM9SaveStore({ indexedDB: factory, now: () => clock.now });
}

describe('M9 IndexedDB save store: six stores and save/load (design §2.1, M9-P-01, M9-T-23)', () => {
  it('opens shinobi-chronicles-m9 v1 with all six stores including m9Mods and their key paths/indexes', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const clock = { now: 1_000 };
    const store = openTestStore(factory, clock);
    const state = freshState('m9-store-six');
    await store.save(state, state.events, { worldId: state.worldId, branchId: 'main', expectedPreviousRevision: null });
    const db = await openRaw(factory);
    try {
      expect(db.name).toBe('shinobi-chronicles-m9');
      expect(db.version).toBe(1);
      for (const name of ALL_STORES) expect(db.objectStoreNames.contains(name), name).toBe(true);
      const tx = db.transaction(ALL_STORES as unknown as string[], 'readonly');
      expect(tx.objectStore(M9_INDEXEDDB_WORLDS_STORE).keyPath).toBe('worldKey');
      const checkpoints = tx.objectStore(M9_INDEXEDDB_CHECKPOINTS_STORE);
      expect(checkpoints.keyPath).toBe('checkpointId');
      expect(checkpoints.indexNames.contains('worldKey')).toBe(true);
      expect(tx.objectStore(M9_INDEXEDDB_QUARANTINE_STORE).autoIncrement).toBe(true);
      const snapshots = tx.objectStore(M9_INDEXEDDB_SNAPSHOTS_STORE);
      expect(snapshots.keyPath).toBe('snapshotId');
      expect(snapshots.indexNames.contains('worldKey')).toBe(true);
      const branches = tx.objectStore(M9_INDEXEDDB_BRANCHES_STORE);
      expect(branches.keyPath).toBe('worldKey');
      expect(branches.indexNames.contains('worldId')).toBe(true);
      expect(tx.objectStore(M9_INDEXEDDB_MODS_STORE).keyPath).toBe('modId');
    } finally {
      db.close();
      store.close();
    }
  });

  it('saves and reloads a month-0 world with the rules slice, header v8, history v8 and listStored/readArchivedEvents', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const clock = { now: 2_000 };
    const store = openTestStore(factory, clock);
    const state = freshState('m9-store-roundtrip');
    const saved = await store.save(state, state.events, {
      worldId: state.worldId, branchId: 'main', expectedPreviousRevision: null,
    });
    expect(saved.checkpointCreated).toBe(false);
    expect(saved.revision).toBe(0);
    expect(saved.worldKey).toBe(`${state.worldId}#main`);

    const loaded = await store.loadM9(state.worldId, 'main');
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      expect(hashM9WorldState(loaded.state)).toBe(hashM9WorldState(state));
      expect(loaded.state.rules).toEqual(EMPTY_RULES);
      expect(loaded.header.formatVersion).toBe(8);
      expect(loaded.header.schemaVersion).toBe(11);
      expect(loaded.header.scenarioId).toBe(M9_STANDARD_SCENARIO_ID);
      expect(loaded.header.modClosure).toEqual([]);
      expect(loaded.history.formatVersion).toBe(8);
      expect(loaded.history.events).toEqual(state.events);
      expect(loaded.checksum).toBe(saved.checksum);
    }
    const listed = await store.listStored();
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      worldKey: saved.worldKey, worldId: state.worldId, branchId: 'main', revision: 0, compatibility: 'current',
    });
    expect(await store.readArchivedEvents(state.worldId, 'main')).toEqual(state.events);
    expect(await store.loadM9('missing-world', 'main')).toEqual({ status: 'empty' });
    store.close();
  });

  it('keeps exactly 3 checkpoints per worldKey, creates one only on a real head change, and conflicts on stale revisions', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const clock = { now: 3_000 };
    const store = openTestStore(factory, clock);
    let state = freshState('m9-store-checkpoints');
    await store.save(state, state.events, { worldId: state.worldId, branchId: 'main', expectedPreviousRevision: null });
    // same head with expected revision 0 is idempotent and creates no checkpoint
    const same = await store.save(state, state.events, { worldId: state.worldId, branchId: 'main', expectedPreviousRevision: 0 });
    expect(same.checkpointCreated).toBe(false);
    expect(await rawGetAll(factory, M9_INDEXEDDB_CHECKPOINTS_STORE)).toHaveLength(0);

    for (let revision = 1; revision <= 4; revision += 1) {
      state = withRevision(state, revision);
      clock.now += 100;
      const outcome = await store.save(state, state.events, {
        worldId: state.worldId, branchId: 'main', expectedPreviousRevision: revision - 1,
      });
      expect(outcome.checkpointCreated).toBe(true);
    }
    const checkpoints = await rawGetAll(factory, M9_INDEXEDDB_CHECKPOINTS_STORE);
    expect(checkpoints).toHaveLength(3);
    const checkpointRevisions = checkpoints
      .map((entry) => (entry as { revision: number }).revision)
      .sort((a, b) => a - b);
    expect(checkpointRevisions).toEqual([1, 2, 3]);

    let conflict: unknown;
    try {
      await store.save(withRevision(state, 5), state.events, {
        worldId: state.worldId, branchId: 'main', expectedPreviousRevision: 2,
      });
    } catch (error) {
      conflict = error;
    }
    expect(conflict).toBeInstanceOf(M9SaveConflictError);
    expect((conflict as M9SaveConflictError).expectedRevision).toBe(2);
    expect((conflict as M9SaveConflictError).currentRevision).toBe(4);
    const loaded = await store.loadM9(state.worldId, 'main');
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') expect(loaded.revision).toBe(4);

    // saving for a branch that does not exist rejects and writes nothing
    await expectStoreError(
      () => store.save(withRevision(state, 5), state.events, {
        worldId: state.worldId, branchId: 'nope', expectedPreviousRevision: null,
      }),
      'BRANCH_NOT_FOUND',
    );
    store.close();
  });

  it('interrupted/failed writes are atomic: zero writes on invalid state or failed build, head untouched', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const clock = { now: 4_000 };
    const store = openTestStore(factory, clock);
    const state = freshState('m9-store-atomic');
    await store.save(state, state.events, { worldId: state.worldId, branchId: 'main', expectedPreviousRevision: null });
    const before = await rawGetAll(factory, M9_INDEXEDDB_WORLDS_STORE);

    // Invalid state: zero writes, head untouched.
    const invalid = structuredClone(state);
    invalid.currentMonthEventCount += 1;
    await expectStoreError(
      () => store.save(invalid, invalid.events, {
        worldId: invalid.worldId, branchId: 'main', expectedPreviousRevision: 0,
      }),
      'INVALID_STATE',
    );
    expect(await rawGetAll(factory, M9_INDEXEDDB_WORLDS_STORE)).toEqual(before);

    // Save that throws during durable build (missing v9 marker) aborts the transaction.
    const next = withRevision(state, 1);
    await expectStoreError(
      () => store.save(next, [], { worldId: next.worldId, branchId: 'main', expectedPreviousRevision: 0 }),
      'INVALID_STATE',
    );
    expect(await rawGetAll(factory, M9_INDEXEDDB_WORLDS_STORE)).toEqual(before);
    const loaded = await store.loadM9(state.worldId, 'main');
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') expect(loaded.revision).toBe(0);
    store.close();
  });

  it('recovers from a corrupted head using the latest valid checkpoint and quarantines the damaged record', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const clock = { now: 5_000 };
    const store = openTestStore(factory, clock);
    let state = freshState('m9-store-recover');
    await store.save(state, state.events, { worldId: state.worldId, branchId: 'main', expectedPreviousRevision: null });
    state = withRevision(state, 1);
    await store.save(state, state.events, { worldId: state.worldId, branchId: 'main', expectedPreviousRevision: 0 });
    state = withRevision(state, 2);
    await store.save(state, state.events, { worldId: state.worldId, branchId: 'main', expectedPreviousRevision: 1 });

    const [head] = await rawGetAll(factory, M9_INDEXEDDB_WORLDS_STORE);
    await rawPut(factory, M9_INDEXEDDB_WORLDS_STORE, {
      ...(head as Record<string, unknown>),
      stateChecksum: `sha256:${'0'.repeat(64)}`,
    });
    const recovered = await store.loadM9(state.worldId, 'main');
    expect(recovered.status).toBe('recovered');
    if (recovered.status === 'recovered') {
      expect(recovered.revision).toBe(1);
      expect(recovered.quarantined).toBe(true);
      expect(hashM9WorldState(recovered.state)).toBe(hashM9WorldState(withRevision(freshState('m9-store-recover'), 1)));
    }
    const quarantine = await rawGetAll(factory, M9_INDEXEDDB_QUARANTINE_STORE);
    expect(quarantine).toHaveLength(1);
    expect((quarantine[0] as { reason: string }).reason.length).toBeGreaterThan(0);
    // After recovery the head is valid again.
    const reloaded = await store.loadM9(state.worldId, 'main');
    expect(reloaded.status).toBe('loaded');
    if (reloaded.status === 'loaded') expect(reloaded.revision).toBe(1);
    store.close();
  });

  it('export → importPortable round-trips through gzip and plain outer v2 envelopes (M9-P-06)', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const clock = { now: 6_000 };
    const store = openTestStore(factory, clock);
    let state = freshState('m9-store-export');
    await store.save(state, state.events, { worldId: state.worldId, branchId: 'main', expectedPreviousRevision: null });
    state = withRevision(state, 1);
    await store.save(state, state.events, { worldId: state.worldId, branchId: 'main', expectedPreviousRevision: 0 });
    const loaded = await store.loadM9(state.worldId, 'main');
    if (loaded.status !== 'loaded') throw new Error('expected loaded world');
    const archive = createM9PortableArchive({
      state: loaded.state,
      objectiveHistory: loaded.history,
      branch: { branchId: 'main', label: '主线', parentBranchId: null, forkRevision: null },
      exportedAtEpochMs: 1_700_000_000_000,
    });
    const gzip = await encodeM9PortableArchive(archive);

    // gzip into a fresh partition
    const gzipFactory = new IDBFactory();
    const gzipStore = openTestStore(gzipFactory, { now: 6_100 });
    const outcome = await gzipStore.importPortable(gzip);
    expect(outcome.createdBy).toBe('import');
    expect(outcome.migrated).toBe(false);
    expect(outcome.revision).toBe(1);
    expect(outcome.worldId).toBe(loaded.state.worldId);
    const imported = await gzipStore.loadM9(outcome.worldId, 'main');
    expect(imported.status).toBe('loaded');
    if (imported.status === 'loaded') {
      expect(hashM9WorldState(imported.state)).toBe(hashM9WorldState(loaded.state));
      expect(imported.state.rules).toEqual(EMPTY_RULES);
      expect(imported.header.modClosure).toEqual([]);
    }
    // duplicate import rejects with WORLD_ALREADY_EXISTS
    await expectStoreError(() => gzipStore.importPortable(gzip), 'WORLD_ALREADY_EXISTS');
    gzipStore.close();

    // plain v2 document into another fresh partition
    const plainBytes = new TextEncoder().encode(JSON.stringify({ ...archive, compression: 'none' }));
    const plainFactory = new IDBFactory();
    const plainStore = openTestStore(plainFactory, { now: 6_200 });
    const plainOutcome = await plainStore.importPortable(plainBytes);
    expect(plainOutcome.worldId).toBe(loaded.state.worldId);
    const plainLoaded = await plainStore.loadM9(plainOutcome.worldId, 'main');
    expect(plainLoaded.status).toBe('loaded');
    if (plainLoaded.status === 'loaded') {
      expect(hashM9WorldState(plainLoaded.state)).toBe(hashM9WorldState(loaded.state));
    }
    plainStore.close();

    // corrupted gzip import: rejected, zero writes
    const corrupted = Uint8Array.from(gzip);
    corrupted[corrupted.length - 3] ^= 0xff;
    const badFactory = new IDBFactory();
    const badStore = openTestStore(badFactory, { now: 6_300 });
    let caught: unknown;
    try {
      await badStore.importPortable(corrupted);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeDefined();
    expect(await badStore.listStored()).toEqual([]);
    badStore.close();
    store.close();
    expect((await decodeM9PortableArchive(gzip)).compression).toBe('gzip');
  });
});

describe('M9 branches, snapshots and checkpoints (M9-P-10, M9-T-23, M8 I-23..I-25 regression)', () => {
  it('creates, lists, renames, restores and deletes branches while preserving the rules slice and isolating worldKeys', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const clock = { now: 7_000 };
    const store = openTestStore(factory, clock);
    let state = freshState('m9-branch-world');
    await store.save(state, state.events, { worldId: state.worldId, branchId: 'main', expectedPreviousRevision: null });
    state = withRevision(state, 1);
    await store.save(state, state.events, { worldId: state.worldId, branchId: 'main', expectedPreviousRevision: 0 });

    const snapshot = await store.createSnapshot({ worldId: state.worldId, branchId: 'main', label: '起点' });
    expect(snapshot.revision).toBe(1);
    expect(snapshot.state.rules).toEqual(EMPTY_RULES);
    // same label + revision is idempotent
    expect((await store.createSnapshot({ worldId: state.worldId, branchId: 'main', label: '起点' })).snapshotId)
      .toBe(snapshot.snapshotId);

    const branch = await store.createBranch({ worldId: state.worldId, branchId: 'main', label: '分线A', from: 'head' });
    expect(branch.parentBranchId).toBe('main');
    expect(branch.forkRevision).toBe(1);
    expect(branch.createdBy).toBe('branch');
    const branchKey = branch.worldKey;
    const branchLoaded = await store.loadM9(state.worldId, branch.branchId);
    expect(branchLoaded.status).toBe('loaded');
    if (branchLoaded.status === 'loaded') {
      expect(hashM9WorldState(branchLoaded.state)).toBe(hashM9WorldState(state));
      expect(branchLoaded.header.parentBranchId).toBe('main');
      expect(branchLoaded.header.forkRevision).toBe(1);
      expect(branchLoaded.state.rules).toEqual(EMPTY_RULES);
    }
    // advance only the branch: main head is untouched
    const branchNext = withRevision(state, 2);
    await store.save(branchNext, branchNext.events, {
      worldId: state.worldId, branchId: branch.branchId, expectedPreviousRevision: 1,
    });
    const mainHead = await store.loadM9(state.worldId, 'main');
    expect(mainHead.status).toBe('loaded');
    if (mainHead.status === 'loaded') expect(mainHead.revision).toBe(1);

    // restore snapshot into another branch; head = snapshot contents
    const restored = await store.restoreSnapshot({
      worldId: state.worldId, branchId: 'main', snapshotId: snapshot.snapshotId, label: '回滚线',
    });
    expect(restored.parentBranchId).toBe('main');
    const restoredLoaded = await store.loadM9(state.worldId, restored.branchId);
    expect(restoredLoaded.status).toBe('loaded');
    if (restoredLoaded.status === 'loaded') {
      expect(hashM9WorldState(restoredLoaded.state)).toBe(hashM9WorldState(snapshot.state));
    }

    const branches = await store.listBranches(state.worldId);
    expect(branches[0]).toMatchObject({ branchId: 'main', compatibility: 'current' });
    expect(branches.map((item) => item.branchId)).toEqual(
      [branch.branchId, restored.branchId].sort(compareStableIds).reduce(
        (acc, id) => [...acc, id], ['main'] as string[],
      ),
    );

    // rename branch
    const renamed = await store.renameBranch({
      worldId: state.worldId, branchId: branch.branchId, label: '分线A改',
    });
    expect(renamed.label).toBe('分线A改');

    // branch with children cannot be deleted until its child is removed
    const child = await store.createBranch({
      worldId: state.worldId, branchId: branch.branchId, label: '子分支', from: 'head',
    });
    await expectStoreError(
      () => store.deleteBranch({ worldId: state.worldId, branchId: branch.branchId }),
      'BRANCH_HAS_CHILDREN',
    );
    await store.deleteBranch({ worldId: state.worldId, branchId: child.branchId });

    // delete branch clears only its worldKey records
    await store.deleteBranch({ worldId: state.worldId, branchId: branch.branchId });
    const afterDelete = await store.listBranches(state.worldId);
    expect(afterDelete.some((item) => item.branchId === branch.branchId)).toBe(false);
    expect((await store.loadM9(state.worldId, branch.branchId)).status).toBe('empty');
    const remainingWorlds = (await rawGetAll(factory, M9_INDEXEDDB_WORLDS_STORE))
      .map((entry) => (entry as { worldKey: string }).worldKey);
    expect(remainingWorlds).not.toContain(branchKey);
    expect(remainingWorlds).toContain(`${state.worldId}#main`);
    // main cannot be deleted; branch with child cannot be deleted
    await expectStoreError(
      () => store.deleteBranch({ worldId: state.worldId, branchId: 'main' }),
      'BRANCH_CANNOT_DELETE_MAIN',
    );
    await expectStoreError(
      () => store.deleteBranch({ worldId: state.worldId, branchId: 'main' }),
      'BRANCH_CANNOT_DELETE_MAIN',
    );
    store.close();
  });

  it('enforces 4 branches / 4 snapshots / 3 checkpoints caps and deleteWorld leaves m9Mods intact', { timeout: 180_000 }, async () => {
    const factory = new IDBFactory();
    const clock = { now: 8_000 };
    const store = openTestStore(factory, clock);
    const state = freshState('m9-branch-limits');
    await store.save(state, state.events, { worldId: state.worldId, branchId: 'main', expectedPreviousRevision: null });
    for (let index = 0; index < 4; index += 1) {
      await store.createSnapshot({ worldId: state.worldId, branchId: 'main', label: `快照${index}` });
    }
    await expectStoreError(
      () => store.createSnapshot({ worldId: state.worldId, branchId: 'main', label: '第五个' }),
      'SNAPSHOT_LIMIT',
    );
    for (let index = 0; index < 3; index += 1) {
      await store.createBranch({ worldId: state.worldId, branchId: 'main', label: `分支${index}`, from: 'head' });
    }
    await expectStoreError(
      () => store.createBranch({ worldId: state.worldId, branchId: 'main', label: '分支4', from: 'head' }),
      'BRANCH_LIMIT',
    );
    await expectStoreError(
      () => store.createBranch({ worldId: state.worldId, branchId: 'main', label: '分支0', from: 'head' }),
      'BRANCH_NAME_TAKEN',
    );

    await store.deleteWorld(state.worldId);
    expect(await store.listStored()).toEqual([]);
    expect(await store.listBranches(state.worldId)).toEqual([]);
    expect(await rawGetAll(factory, M9_INDEXEDDB_MODS_STORE)).toEqual([]);
    store.close();
  });

  it('property: any revision/label sequence preserves branch head copies, snapshot restores and worldKey isolation', { timeout: 180_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.integer({ min: 1, max: 50 }), { minLength: 1, maxLength: 3 }),
        fc.stringMatching(/^[A-Za-z0-9_-]{1,16}$/u),
        async (steps, label) => {
          const factory = new IDBFactory();
          const clock = { now: 10_000 };
          const store = openTestStore(factory, clock);
          let state = freshState(`m9-prop-branch-${label}`);
          await store.save(state, state.events, {
            worldId: state.worldId, branchId: 'main', expectedPreviousRevision: null,
          });
          let revision = 0;
          for (let stepIndex = 0; stepIndex < steps.length; stepIndex += 1) {
            revision += 1;
            state = withRevision(state, revision);
            clock.now += 1;
            await store.save(state, state.events, {
              worldId: state.worldId, branchId: 'main', expectedPreviousRevision: revision - 1,
            });
          }
          const snapshot = await store.createSnapshot({
            worldId: state.worldId, branchId: 'main', label: `s-${label}`,
          });
          const branch = await store.createBranch({
            worldId: state.worldId, branchId: 'main', label: `b-${label}`, from: 'head',
          });
          const restored = await store.restoreSnapshot({
            worldId: state.worldId, branchId: 'main', snapshotId: snapshot.snapshotId, label: `r-${label}`,
          });
          const mainLoaded = await store.loadM9(state.worldId, 'main');
          const branchLoaded = await store.loadM9(state.worldId, branch.branchId);
          const restoredLoaded = await store.loadM9(state.worldId, restored.branchId);
          store.close();
          if (mainLoaded.status !== 'loaded' || branchLoaded.status !== 'loaded' || restoredLoaded.status !== 'loaded') {
            return false;
          }
          return hashM9WorldState(mainLoaded.state) === hashM9WorldState(state)
            && hashM9WorldState(branchLoaded.state) === hashM9WorldState(state)
            && hashM9WorldState(restoredLoaded.state) === hashM9WorldState(snapshot.state)
            && branchLoaded.header.parentBranchId === 'main'
            && restoredLoaded.header.parentBranchId === 'main'
            && canonicalRulesEqual(branchLoaded.state.rules, state.rules)
            && canonicalRulesEqual(restoredLoaded.state.rules, snapshot.state.rules)
            && branch.forkRevision === revision
            && restored.forkRevision === revision
            && snapshot.revision === revision;
        },
      ),
      { numRuns: 24 },
    );
  });
});

function canonicalRulesEqual(left: M9WorldState['rules'], right: M9WorldState['rules']): boolean {
  return hashCanonical(left) === hashCanonical(right);
}
