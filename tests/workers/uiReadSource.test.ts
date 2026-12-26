import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { canonicalJson } from '../../src/simulation/core/hash';
import { hashM9WorldState } from '../../src/simulation/core/m9State';
import type { M9ArchiveEvent, M9WorldState } from '../../src/simulation/core/m9Types';
import { M9_MAIN_BRANCH_ID, openM9SaveStore, type M9SaveStore } from '../../src/persistence/m9Store';
import { M9EngineService } from '../../src/workers/m9EngineService';
import type { M9AdvanceCommand } from '../../src/workers/m9Protocol';

const NOW = () => 1_000;

const advanceCommand = (
  actorId: string,
  expectedRevision: number,
  commandId: string,
  months = 1,
): M9AdvanceCommand => ({
  commandId,
  actorId,
  expectedRevision,
  kind: 'advance',
  payload: { months, interruptionPolicy: 'none' },
}) as M9AdvanceCommand;

/** Delegates to a real M9SaveStore and counts every mutating store call. */
function countingStore(backing: M9SaveStore): { store: M9SaveStore; writes: string[] } {
  const writes: string[] = [];
  const store: M9SaveStore = {
    save: (...args) => {
      writes.push('save');
      return backing.save(...args);
    },
    loadM9: (...args) => backing.loadM9(...args),
    readArchivedEvents: (...args) => backing.readArchivedEvents(...args),
    listStored: (...args) => backing.listStored(...args),
    importPortable: (...args) => {
      writes.push('importPortable');
      return backing.importPortable(...args);
    },
    migrateStored: (...args) => {
      writes.push('migrateStored');
      return backing.migrateStored(...args);
    },
    createBranch: (...args) => {
      writes.push('createBranch');
      return backing.createBranch(...args);
    },
    listBranches: (...args) => backing.listBranches(...args),
    renameBranch: (...args) => {
      writes.push('renameBranch');
      return backing.renameBranch(...args);
    },
    deleteBranch: (...args) => {
      writes.push('deleteBranch');
      return backing.deleteBranch(...args);
    },
    deleteWorld: (...args) => {
      writes.push('deleteWorld');
      return backing.deleteWorld(...args);
    },
    createSnapshot: (...args) => {
      writes.push('createSnapshot');
      return backing.createSnapshot(...args);
    },
    listSnapshots: (...args) => backing.listSnapshots(...args),
    deleteSnapshot: (...args) => {
      writes.push('deleteSnapshot');
      return backing.deleteSnapshot(...args);
    },
    restoreSnapshot: (...args) => {
      writes.push('restoreSnapshot');
      return backing.restoreSnapshot(...args);
    },
    installModRecord: (...args) => {
      writes.push('installModRecord');
      return backing.installModRecord(...args);
    },
    listModRecords: (...args) => backing.listModRecords(...args),
    getModRecord: (...args) => backing.getModRecord(...args),
    exportModRecord: (...args) => backing.exportModRecord(...args),
    deleteModRecord: (...args) => {
      writes.push('deleteModRecord');
      return backing.deleteModRecord(...args);
    },
    setModEnabled: (...args) => {
      writes.push('setModEnabled');
      return backing.setModEnabled(...args);
    },
    pinCheck: (...args) => backing.pinCheck(...args),
    listScenarios: (...args) => backing.listScenarios(...args),
    close: () => backing.close(),
  };
  return { store, writes };
}

function serviceOn(factory: IDBFactory, now = NOW): { service: M9EngineService; store: M9SaveStore } {
  const store = openM9SaveStore({ indexedDB: factory, now });
  return { service: new M9EngineService({ store, now }), store };
}

function loadedOf(result: Awaited<ReturnType<M9SaveStore['loadM9']>>): {
  state: M9WorldState;
  history: readonly M9ArchiveEvent[];
} {
  if (result.status !== 'loaded' && result.status !== 'recovered') {
    throw new Error(`expected a loaded world, got ${result.status}`);
  }
  return { state: result.state, history: result.history.events };
}

describe('M9EngineService.readPresentationSource: read-only presentation sidecar boundary', () => {
  it('zero-side-effect fast-check property: read leaves state hash, history bytes and storage writes unchanged', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const backing = openM9SaveStore({ indexedDB: factory, now: NOW });
    const instrumented = countingStore(backing);
    const service = new M9EngineService({ store: instrumented.store, now: NOW });
    const created = await service.create('m9-ui-read-prop') as M9WorldState;
    const actor = created.politics.controlledCharacterId!;
    let revision = created.revision;
    let commandSeq = 0;

    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 1 }),
        fc.array(
          fc.record({ parallel: fc.boolean(), count: fc.integer({ min: 1, max: 3 }) }),
          { minLength: 1, maxLength: 4 },
        ),
        async (months, plan) => {
          for (let month = 0; month < months; month += 1) {
            commandSeq += 1;
            const advanced = await service.advance(
              advanceCommand(actor, revision, `cmd-ui-read-prop-${commandSeq}`, 1),
            ) as { status: string; revision?: number };
            expect(advanced.status).toBe('applied');
            revision = advanced.revision!;
          }
          const baseline = loadedOf(await backing.loadM9(created.worldId, M9_MAIN_BRANCH_ID));
          const baselineHash = hashM9WorldState(baseline.state);
          const baselineHistory = canonicalJson(baseline.history);
          const writesBefore = instrumented.writes.length;

          for (const step of plan) {
            const calls = Array.from({ length: step.count }, () => service.readPresentationSource());
            const results = [];
            if (step.parallel) {
              results.push(...await Promise.all(calls));
            } else {
              for (const call of calls) results.push(await call);
            }
            for (const result of results) {
              if (result.status !== 'ok') {
                throw new Error(`expected ok read, got ${JSON.stringify(result)}`);
              }
              expect(hashM9WorldState(result.state)).toBe(baselineHash);
              expect(canonicalJson(result.history)).toBe(baselineHistory);
              expect(result.revision).toBe(revision);
              expect(result.scope).toEqual({
                engine: 'm9',
                worldId: created.worldId,
                branchId: M9_MAIN_BRANCH_ID,
              });
            }
          }

          const after = loadedOf(await backing.loadM9(created.worldId, M9_MAIN_BRANCH_ID));
          expect(hashM9WorldState(after.state)).toBe(baselineHash);
          expect(canonicalJson(after.history)).toBe(baselineHistory);
          expect(instrumented.writes.length).toBe(writesBefore);
        },
      ),
      { numRuns: 12 },
    );
    backing.close();
  });

  it('waits for mutations queued at call time and reflects the authoritative state after advance/save/load', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const { service, store } = serviceOn(factory);
    const created = await service.create('m9-ui-read-drain') as M9WorldState;
    const actor = created.politics.controlledCharacterId!;

    const advancePromise = service.advance(advanceCommand(actor, created.revision, 'cmd-ui-read-drain-1', 2));
    const readDuringAdvance = service.readPresentationSource();
    const savePromise = service.save();
    const advanced = await advancePromise as { status: string; revision?: number };
    expect(advanced.status).toBe('applied');
    const read = await readDuringAdvance;
    await savePromise;
    expect(read.status).toBe('ok');
    if (read.status !== 'ok') throw new Error('expected ok read');
    expect(read.revision).toBe(advanced.revision);
    expect(read.revision).toBe(2);
    expect(read.state.clock.monthIndex).toBe(2);

    const loaded = loadedOf(await store.loadM9(created.worldId, M9_MAIN_BRANCH_ID));
    expect(hashM9WorldState(read.state)).toBe(hashM9WorldState(loaded.state));
    expect(canonicalJson(read.history)).toBe(canonicalJson(loaded.history));

    // A queued load in the same scope is drained first; the read sees the loaded state.
    const loadPromise = service.load(created.worldId, M9_MAIN_BRANCH_ID);
    const readDuringLoad = service.readPresentationSource();
    await loadPromise;
    const afterLoad = await readDuringLoad;
    expect(afterLoad.status).toBe('ok');
    if (afterLoad.status !== 'ok') throw new Error('expected ok read after load');
    expect(afterLoad.revision).toBe(read.revision);
    expect(hashM9WorldState(afterLoad.state)).toBe(hashM9WorldState(read.state));
    expect(canonicalJson(afterLoad.history)).toBe(canonicalJson(read.history));
    store.close();
  });

  it('captures state and history in one synchronous fragment and isolates them from caller and engine mutations', { timeout: 120_000 }, async () => {
    const { service, store } = serviceOn(new IDBFactory());
    const created = await service.create('m9-ui-read-clone') as M9WorldState;
    const actor = created.politics.controlledCharacterId!;
    await service.advance(advanceCommand(actor, created.revision, 'cmd-ui-read-clone-1', 1));

    const first = await service.readPresentationSource();
    expect(first.status).toBe('ok');
    if (first.status !== 'ok') throw new Error('expected ok read');
    expect(first.scope).toEqual({
      engine: 'm9',
      worldId: created.worldId,
      branchId: M9_MAIN_BRANCH_ID,
    });
    expect(first.revision).toBe(1);
    expect(first.history.length).toBeGreaterThan(0);
    const hashBefore = hashM9WorldState(first.state);
    const historyBytesBefore = canonicalJson(first.history);

    // Mutating the returned copy must not affect later reads or the engine.
    const mutableState = first.state as unknown as {
      clock: { monthIndex: number };
      events: unknown[];
      characters: { characterId: string; locationId: string }[];
    };
    mutableState.clock.monthIndex = 999;
    mutableState.events.length = 0;
    if (mutableState.characters[0] !== undefined) mutableState.characters[0].locationId = 'tampered';
    const mutableHistory = first.history as M9ArchiveEvent[];
    mutableHistory.push({ ...mutableHistory[0]!, sequence: 999_999 } as M9ArchiveEvent);

    const second = await service.readPresentationSource();
    expect(second.status).toBe('ok');
    if (second.status !== 'ok') throw new Error('expected ok read');
    expect(hashM9WorldState(second.state)).toBe(hashBefore);
    expect(canonicalJson(second.history)).toBe(historyBytesBefore);
    expect(second.state).not.toBe(first.state);
    expect(second.history).not.toBe(first.history);

    // Advancing the engine must not mutate the earlier snapshot copy.
    const capturedHash = hashM9WorldState(second.state);
    const capturedHistory = canonicalJson(second.history);
    await service.advance(advanceCommand(actor, second.revision, 'cmd-ui-read-clone-2', 1));
    expect(hashM9WorldState(second.state)).toBe(capturedHash);
    expect(canonicalJson(second.history)).toBe(capturedHistory);
    const third = await service.readPresentationSource();
    expect(third.status).toBe('ok');
    if (third.status !== 'ok') throw new Error('expected ok read');
    expect(third.revision).toBe(2);
    expect(third.history.length).toBeGreaterThan(second.history.length);
    store.close();
  });

  it('returns explicit stale when the scope changes while waiting, exposing no state', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const { service, store } = serviceOn(factory);
    const worldA = await service.create('m9-ui-read-scope-a') as M9WorldState;
    await service.save();
    const worldB = await service.create('m9-ui-read-scope-b') as M9WorldState;
    await service.save();
    await service.load(worldA.worldId, M9_MAIN_BRANCH_ID);

    // Queue load(worldB) then read: the read captured scope A at call time and B after the queued load.
    const loadB = service.load(worldB.worldId, M9_MAIN_BRANCH_ID);
    const read = service.readPresentationSource();
    await loadB;
    const result = await read;
    expect(result).toEqual({
      status: 'stale',
      requestedScope: { engine: 'm9', worldId: worldA.worldId, branchId: M9_MAIN_BRANCH_ID },
      currentScope: { engine: 'm9', worldId: worldB.worldId, branchId: M9_MAIN_BRANCH_ID },
    });
    expect('state' in result).toBe(false);
    expect('history' in result).toBe(false);
    store.close();
  });

  it('returns explicit no-world when no world is loaded, and stale if a world appears while waiting', { timeout: 120_000 }, async () => {
    const { service, store } = serviceOn(new IDBFactory());
    expect(await service.readPresentationSource()).toEqual({ status: 'no-world' });

    const createPromise = service.create('m9-ui-read-noworld');
    const readWhileCreating = service.readPresentationSource();
    await createPromise;
    const result = await readWhileCreating;
    expect(result.status).toBe('stale');
    if (result.status !== 'stale') throw new Error('expected stale');
    expect(result.requestedScope).toBeNull();
    expect(result.currentScope).toMatchObject({
      engine: 'm9',
      branchId: M9_MAIN_BRANCH_ID,
    });
    expect('state' in result).toBe(false);
    store.close();
  });

  it('returns the complete archived history after load instead of the rolling state.events window', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const writer = serviceOn(factory);
    const created = await writer.service.create('m9-ui-read-history') as M9WorldState;
    const actor = created.politics.controlledCharacterId!;
    await writer.service.advance(advanceCommand(actor, created.revision, 'cmd-ui-read-history-1', 2));
    await writer.service.save();
    const archived = await writer.store.readArchivedEvents(created.worldId, M9_MAIN_BRANCH_ID);
    expect(archived.length).toBeGreaterThan(2);
    const archivedBytes = canonicalJson(archived);
    writer.store.close();

    // Simulate a rolling-window state: the loaded state exposes only its last two
    // events while the durable archive history still holds every event.
    const readerBase = openM9SaveStore({ indexedDB: factory, now: () => 2_000 });
    const base = countingStore(readerBase).store;
    const truncated: M9SaveStore = {
      ...base,
      loadM9: async (worldId, branchId) => {
        const loaded = await readerBase.loadM9(worldId, branchId);
        if (loaded.status === 'loaded' || loaded.status === 'recovered') {
          return { ...loaded, state: { ...loaded.state, events: loaded.state.events.slice(-2) } };
        }
        return loaded;
      },
    };
    const reader = new M9EngineService({ store: truncated, now: () => 2_000 });
    await reader.load(created.worldId, M9_MAIN_BRANCH_ID);
    const read = await reader.readPresentationSource();
    expect(read.status).toBe('ok');
    if (read.status !== 'ok') throw new Error('expected ok read');
    expect(read.state.events).toHaveLength(2);
    expect(read.history).toHaveLength(archived.length);
    expect(canonicalJson(read.history)).toBe(archivedBytes);
    expect(read.history.length).toBeGreaterThan(read.state.events.length);
    expect(read.revision).toBe(2);
    readerBase.close();
  });
});
