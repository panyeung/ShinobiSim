import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { createPortableArchive, serializePortableArchive } from '../../src/persistence/archive';
import { openM3SaveStore, type M3ArchiveContextSnapshot, type M3SaveStore } from '../../src/persistence/m3Store';
import { openSaveStore } from '../../src/persistence/store';
import { createM3MapRegistry } from '../../src/simulation/core/registry';
import { createWorld } from '../../src/simulation/core/state';
import type { M3WorldState } from '../../src/simulation/core/types';
import { m3CommandSchema, type M3PublicCommand } from '../../src/simulation/core/commands';
import { M3EngineService } from '../../src/workers/m3EngineService';
import type { M3MonthlyOutcome } from '../../src/simulation/core/engine';
import { failObjectStoreWrites } from '../persistence/m1TestStoreHelpers';

let dbCounter = 0;

function setup() {
  const indexedDB = new IDBFactory();
  const dbName = `m3-worker-${++dbCounter}`;
  const store = openM3SaveStore({ indexedDB, dbName });
  let contextReads = 0;
  let saves = 0;
  const contextCalls: unknown[][] = [];
  const contexts: M3ArchiveContextSnapshot[] = [];
  const tracked = new Proxy(store, {
    get(target, property) {
      if (property === 'readM3ArchiveContext') return (...args: Parameters<M3SaveStore['readM3ArchiveContext']>) => {
        contextReads += 1;
        contextCalls.push(args);
        return target.readM3ArchiveContext(...args).then((context) => {
          contexts.push(context);
          return context;
        });
      };
      if (property === 'save') return (...args: Parameters<M3SaveStore['save']>) => {
        saves += 1;
        return target.save(...args);
      };
      const value = Reflect.get(target, property, target) as unknown;
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return {
    indexedDB,
    dbName,
    store,
    service: new M3EngineService(tracked),
    counts: () => ({ contextReads, saves }),
    contextCalls,
    contexts,
  };
}

function createContractCommand(state: Awaited<ReturnType<M3EngineService['create']>>): M3PublicCommand {
  const actorId = state.politics.controlledCharacterId!;
  const issuerAccountId = state.economy.accounts.find((account) => account.resourceId.endsWith(':resource-currency'))!.accountId;
  return m3CommandSchema.parse({
    commandId: 'cmd_m3_create01',
    actorId: state.controllerId,
    expectedRevision: state.revision,
    kind: 'create_contract' as const,
    payload: {
      actingCharacterId: actorId,
      issuerAccountId,
      objective: { kind: 'reach_province' as const, targetProvinceId: 'shinobi-m1:location-river-crossing' },
      deadlineMonthIndex: 12,
      rewardResourceId: 'shinobi-m3:resource-currency' as const,
      rewardQuantity: 1,
    },
  });
}

describe('M3 engine service', () => {
  it('keeps the selected world after a command save overlaps a load', async () => {
    await fc.assert(fc.asyncProperty(fc.integer({ min: 0, max: 9999 }), async (suffix) => {
      const indexedDB = new IDBFactory();
      const dbName = `m3-worker-race-${suffix}`;
      const store = openM3SaveStore({ indexedDB, dbName });
      let releaseSave!: () => void;
      let markSaveEntered!: () => void;
      let loadStarted = false;
      let nextWorldId = '';
      const saveGate = new Promise<void>((resolve) => { releaseSave = resolve; });
      const saveEntered = new Promise<void>((resolve) => { markSaveEntered = resolve; });
      let pauseCommandSave = false;
      const delayedStore = new Proxy(store, {
        get(target, property) {
          if (property === 'save') return async (...args: Parameters<M3SaveStore['save']>) => {
            if (pauseCommandSave && args[0].revision === 1) {
              pauseCommandSave = false;
              markSaveEntered();
              await saveGate;
            }
            return target.save(...args);
          };
          if (property === 'loadM3') return async (...args: Parameters<M3SaveStore['loadM3']>) => {
            if (args[0] === nextWorldId) loadStarted = true;
            return target.loadM3(...args);
          };
          const value = Reflect.get(target, property, target) as unknown;
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
      const service = new M3EngineService(delayedStore);
      try {
        const oldWorld = await service.create(`race-old-${suffix}`);
        const nextWorld = await service.create(`race-next-${suffix}`);
        nextWorldId = nextWorld.worldId;
        await service.load(oldWorld.worldId);

        pauseCommandSave = true;
        const commandPromise = service.handle({ type: 'command', command: createContractCommand(oldWorld) });
        await saveEntered;
        const loadPromise = service.handle({ type: 'load', worldId: nextWorld.worldId }) as Promise<M3WorldState>;
        await Promise.resolve();
        const loadStartedBeforeSaveFinished = loadStarted;

        releaseSave();
        const [result, loaded] = await Promise.all([commandPromise, loadPromise]);
        const active = service.query({ kind: 'snapshot' });
        const persistedActive = await store.loadM3(nextWorld.worldId, createM3MapRegistry());
        const persistedOld = await store.loadM3(oldWorld.worldId, createM3MapRegistry());
        expect(result).toMatchObject({ status: 'applied' });
        expect(loaded.worldId).toBe(nextWorld.worldId);
        expect(loadStartedBeforeSaveFinished).toBe(false);
        expect(active).toMatchObject({ kind: 'snapshot', value: { state: { worldId: nextWorld.worldId } } });
        expect(persistedActive).toMatchObject({ status: 'loaded', worldId: nextWorld.worldId, revision: 0 });
        expect(persistedOld).toMatchObject({ status: 'loaded', worldId: oldWorld.worldId, revision: 1 });
        if (active.kind !== 'snapshot' || persistedActive.status !== 'loaded') throw new Error('Expected M3 world snapshots');
        expect(active.value.state.revision).toBe(persistedActive.revision);
      } finally {
        releaseSave();
        store.close();
      }
    }), { seed: 12042026, numRuns: 1 });
  });

  it('advances one month through the archive context and reloads the saved world', async () => {
    const { service, store, counts, contextCalls, contexts } = setup();
    const state = await service.create('advance-seed');
    const command = createContractCommand(state);
    const applied = await service.execute(command);
    expect(applied.status).toBe('applied');
    const afterCommand = await store.loadM3(state.worldId, createM3MapRegistry());
    if (afterCommand.status !== 'loaded') throw new Error('Expected the contract world to be saved');
    const contractId = afterCommand.state.contracts[0]!.contractId;

    const outcome = await service.handle({ type: 'advance', interruptionPolicy: 'none' }) as M3MonthlyOutcome;
    expect(outcome.result).toMatchObject({ status: 'applied', monthIndex: 1, revision: 2 });
    expect(outcome.state.clock.monthIndex).toBe(1);
    expect(counts()).toEqual({ contextReads: 2, saves: 3 });
    expect(contextCalls[1]).toEqual([state.worldId, 1, 1, [{ contractId }]]);
    expect(contexts[1]).toMatchObject({
      worldId: state.worldId,
      headRevision: 1,
      budget: { monthIndex: 1, targetMonthStatus: 'next' },
      facts: [{ headRevision: 1, terminalSettlement: null }],
    });

    const reopened = new M3EngineService(store);
    const loaded = await reopened.load(state.worldId);
    expect(loaded.clock.monthIndex).toBe(1);
    expect(loaded.revision).toBe(2);
    store.close();
  });

  it('rejects an advance without changing memory or persistence', async () => {
    const indexedDB = new IDBFactory();
    const dbName = 'm3-worker-advance-rollback';
    const store = openM3SaveStore({ indexedDB, dbName });
    const rejectingStore = new Proxy(store, {
      get(target, property) {
        if (property === 'readM3ArchiveContext') return async (...args: Parameters<M3SaveStore['readM3ArchiveContext']>) => {
          const context = await target.readM3ArchiveContext(...args);
          return { ...context, budget: { ...context.budget, targetMonthStatus: 'current' as const } };
        };
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const service = new M3EngineService(rejectingStore);
    const state = await service.create('rollback-advance');
    const before = service.query({ kind: 'snapshot' });

    const outcome = await service.handle({ type: 'advance', interruptionPolicy: 'none' }) as M3MonthlyOutcome;
    expect(outcome.result).toMatchObject({ status: 'rejected', code: 'BUDGET_HISTORY_INCOMPLETE' });
    expect(outcome.state.clock.monthIndex).toBe(0);
    expect(service.query({ kind: 'snapshot' })).toEqual(before);
    const persisted = await store.loadM3(state.worldId, createM3MapRegistry());
    expect(persisted).toMatchObject({ status: 'loaded', revision: 0, state: { clock: { monthIndex: 0 } } });
    store.close();
  });

  it('serializes concurrent advances against the updated world state', async () => {
    const { service, store, counts } = setup();
    const state = await service.create('serial-advance');
    const [first, second] = await Promise.all([
      service.handle({ type: 'advance', interruptionPolicy: 'none' }) as Promise<M3MonthlyOutcome>,
      service.handle({ type: 'advance', interruptionPolicy: 'none' }) as Promise<M3MonthlyOutcome>,
    ]);
    expect(first.result).toMatchObject({ status: 'applied', monthIndex: 1, revision: 1 });
    expect(second.result).toMatchObject({ status: 'applied', monthIndex: 2, revision: 2 });
    expect(counts()).toEqual({ contextReads: 2, saves: 3 });
    const loaded = await new M3EngineService(store).load(state.worldId);
    expect(loaded.clock.monthIndex).toBe(2);
    store.close();
  });

  it('creates and durably bootstraps M3, executes and saves a contract command, and serves M3 projections', async () => {
    const { service, store, counts, contextCalls, contexts } = setup();
    const state = await service.create('worker-seed');
    expect(state.events.filter((event) => event.type === 'character_initialized')).toHaveLength(6);
    expect((await store.loadM3(state.worldId, createM3MapRegistry())).status).toBe('loaded');

    const command = createContractCommand(state);
    const applied = await service.execute(command);
    expect(applied.status).toBe('applied');
    expect(applied.revision).toBe(1);
    expect(counts()).toEqual({ contextReads: 1, saves: 2 });
    expect(contextCalls[0]).toEqual([state.worldId, 0, 0, []]);
    const afterCreate = await store.loadM3(state.worldId, createM3MapRegistry());
    expect(afterCreate.status).toBe('loaded');
    if (afterCreate.status !== 'loaded') throw new Error('Expected saved M3 state');
    const contractId = afterCreate.state.contracts[0]!.contractId;
    const cancelled = await service.execute({
      commandId: 'cmd_m3_cancel01',
      actorId: state.controllerId,
      expectedRevision: 1,
      kind: 'cancel_contract',
      payload: { actingCharacterId: state.politics.controlledCharacterId!, contractId },
    });
    expect(cancelled).toMatchObject({ status: 'applied', revision: 2 });
    expect(contextCalls[1]).toEqual([state.worldId, 1, 0, [{ contractId }]]);
    expect(contexts[1]).toMatchObject({
      worldId: state.worldId,
      headRevision: 1,
      budget: { monthIndex: 0, targetMonthStatus: 'current' },
      facts: [{ headRevision: 1, terminalSettlement: null }],
    });

    const duplicate = await service.execute(command);
    expect(duplicate.status).toBe('duplicate');
    const stale = await service.execute({ ...command, commandId: 'cmd_m3_stale01', expectedRevision: 0 });
    expect(stale).toMatchObject({ status: 'rejected', code: 'STALE_REVISION' });
    const unauthorized = await service.execute({
      ...createContractCommand(state),
      commandId: 'cmd_m3_denied01',
      expectedRevision: 2,
      payload: { ...command.payload, actingCharacterId: state.characters.find((character) => character.characterId !== state.politics.controlledCharacterId)!.characterId },
    });
    expect(unauthorized).toMatchObject({ status: 'rejected', code: 'CONTROLLED_ACTOR_MISMATCH' });
    expect(counts()).toEqual({ contextReads: 5, saves: 3 });

    const snapshot = service.query({ kind: 'snapshot' });
    expect(snapshot.kind).toBe('snapshot');
    if (snapshot.kind === 'snapshot') expect(snapshot.value.state.revision).toBe(2);
    const map = service.query({ kind: 'm3_map' });
    expect(map.kind).toBe('m3_map');
    if (map.kind === 'm3_map') expect(map.value.settlements).toHaveLength(6);

    const reopened = new M3EngineService(store);
    const loaded = await reopened.load(state.worldId);
    expect(loaded.revision).toBe(2);
    expect(loaded.contracts).toHaveLength(0);
    store.close();
  });

  it('exposes stored and portable M2 migration entry points', async () => {
    const { indexedDB, dbName, service, store } = setup();
    const registry = createM3MapRegistry();
    const source = createWorld({ seed: 'migration-seed', registry });
    const m2Store = openSaveStore({ indexedDB, dbName });
    await m2Store.save(source);

    const stored = await service.migrateStored(source.worldId);
    expect(stored.origin).toMatch(/^migrated:/);
    const portableSource = createWorld({ seed: 'portable-seed', registry });
    const portable = serializePortableArchive(createPortableArchive(portableSource, 0, portableSource.events));
    const migrated = await service.migratePortable(portable);
    expect(migrated.origin).toMatch(/^migrated:/);
    await expect(service.migratePortable('invalid portable data')).rejects.toThrow();
    m2Store.close();
    store.close();
  });

  it('does not expose or persist staged state when the IndexedDB save transaction fails', async () => {
    const indexedDB = new IDBFactory();
    const dbName = 'm3-worker-save-rollback';
    const store = openM3SaveStore({ indexedDB, dbName });
    const creator = new M3EngineService(store);
    const state = await creator.create('rollback-seed');
    const failingStore = openM3SaveStore({
      indexedDB: failObjectStoreWrites(indexedDB, 'worlds', new Error('simulated IndexedDB write failure')),
      dbName,
    });
    const service = new M3EngineService(failingStore);
    await service.load(state.worldId);
    const command = createContractCommand(state);
    await expect(service.execute(command)).rejects.toThrow('simulated IndexedDB write failure');
    expect(service.query({ kind: 'snapshot' })).toMatchObject({ kind: 'snapshot', value: { state: { revision: 0, contracts: [] } } });
    const reopened = await store.loadM3(state.worldId, createM3MapRegistry());
    expect(reopened).toMatchObject({ status: 'loaded', revision: 0, state: { contracts: [] } });
    failingStore.close();
    store.close();
  });
});
