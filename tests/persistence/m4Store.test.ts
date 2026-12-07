import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { createM4World } from '../../src/persistence/m4Migration';
import { M4SaveConflictError, openM4SaveStore } from '../../src/persistence/m4Store';
import { createM4Registry } from '../../src/simulation/core/m4Content';

describe('M4 durable world store', () => {
  it('installs the same portable snapshot idempotently across generated seeds', async () => {
    await fc.assert(fc.asyncProperty(fc.stringMatching(/^[a-z0-9]{1,24}$/), async (seed) => {
      const registry = createM4Registry();
      const indexedDB = new IDBFactory();
      const state = createM4World({ seed, registry });
      const source = openM4SaveStore({ indexedDB, dbName: 'm4-store-idempotent-source' });
      const target = openM4SaveStore({ indexedDB, dbName: 'm4-store-idempotent-target' });
      await source.save(state, state.events, registry, { expectedPreviousRevision: null });
      const archive = await source.exportPortableArchive(state.worldId, registry, 123);

      const first = await target.installPortableArchive(archive, registry);
      const second = await target.installPortableArchive(archive, registry);

      expect(second).toEqual(first);
      expect(await target.loadM4(state.worldId, registry)).toMatchObject({ state: first, history: { events: state.events } });
      await source.close();
      await target.close();
    }), { seed: 20261207, numRuns: 5 });
  });

  it('saves, validates, reopens, exports and imports a schema-6 world', async () => {
    const registry = createM4Registry();
    const state = createM4World({ seed: 'm4-store-roundtrip', registry });
    const source = openM4SaveStore({ indexedDB: new IDBFactory(), dbName: 'm4-store-source' });
    const imported = openM4SaveStore({ indexedDB: new IDBFactory(), dbName: 'm4-store-imported' });

    await source.save(state, state.events, registry, { expectedPreviousRevision: null });
    const loaded = await source.loadM4(state.worldId, registry);
    expect(loaded?.state).toEqual(state);
    expect(loaded?.history.events).toEqual(state.events);

    const text = await source.exportPortableArchive(state.worldId, registry, 123);
    const installed = await imported.installPortableArchive(text, registry);
    expect(installed.worldId).toBe(state.worldId);
    expect(await imported.loadM4(state.worldId, registry)).toEqual(loaded);

    await source.close();
    await imported.close();
  });

  it('uses revision compare-and-swap without replacing an existing head', async () => {
    const registry = createM4Registry();
    const state = createM4World({ seed: 'm4-store-conflict', registry });
    const store = openM4SaveStore({ indexedDB: new IDBFactory(), dbName: 'm4-store-conflict' });
    await store.save(state, state.events, registry, { expectedPreviousRevision: null });

    await expect(store.save(state, state.events, registry, { expectedPreviousRevision: null }))
      .rejects.toBeInstanceOf(M4SaveConflictError);
    expect((await store.loadM4(state.worldId, registry))?.state).toEqual(state);
    await store.close();
  });
});
