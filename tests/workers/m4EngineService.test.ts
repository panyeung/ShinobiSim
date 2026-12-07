import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { openM4SaveStore } from '../../src/persistence/m4Store';
import { openM3SaveStore } from '../../src/persistence/m3Store';
import { createM4Registry } from '../../src/simulation/core/m4Content';
import { createM3MapRegistry } from '../../src/simulation/core/registry';
import { createM3World } from '../../src/simulation/core/state';
import { M4EngineService } from '../../src/workers/m4EngineService';

describe('M4 engine worker service', () => {
  it('returns the stored world for repeated deterministic create requests', async () => {
    await fc.assert(fc.asyncProperty(fc.stringMatching(/^[a-z0-9]{1,24}$/), async (seed) => {
      const indexedDB = new IDBFactory();
      const service = new M4EngineService({
        store: openM4SaveStore({ indexedDB, dbName: 'm4-service-create-idempotent' }),
        m3Store: openM3SaveStore({ indexedDB, dbName: 'm4-service-create-idempotent-m3' }),
        registry: createM4Registry(),
      });
      const first = await service.create(seed);
      const second = await service.create(seed);
      expect(second).toEqual(first);
      service.close();
    }), { seed: 20261206, numRuns: 6 });
  });

  it('does not reset an existing world when the same create request is retried after progress', async () => {
    const indexedDB = new IDBFactory();
    const dbName = 'm4-service-create-retry-after-advance';
    const service = new M4EngineService({
      store: openM4SaveStore({ indexedDB, dbName }),
      m3Store: openM3SaveStore({ indexedDB, dbName: `${dbName}-m3` }),
      registry: createM4Registry(),
    });
    const created = await service.create('m4-create-retry-after-advance');
    const advanced = await service.advance('none');
    const retried = await service.create('m4-create-retry-after-advance');

    expect(advanced.result.status).toBe('applied');
    expect(retried).toEqual(advanced.state);
    expect(retried.worldId).toBe(created.worldId);
    service.close();
  });

  it('returns the existing migrated world when the same migration is retried', async () => {
    const indexedDB = new IDBFactory();
    const dbName = 'm4-service-migration-idempotent';
    const m3Registry = createM3MapRegistry();
    const m3Store = openM3SaveStore({ indexedDB, dbName: `${dbName}-m3` });
    const source = createM3World({ seed: 'm4-migration-idempotent', registry: m3Registry });
    await m3Store.save(source, source.events, m3Registry, { expectedPreviousRevision: null });
    const service = new M4EngineService({
      store: openM4SaveStore({ indexedDB, dbName }),
      m3Store,
      registry: createM4Registry(),
    });
    const first = await service.migrateStored(source.worldId);
    const advanced = await service.advance('none');
    const retried = await service.migrateStored(source.worldId);

    expect(advanced.result.status).toBe('applied');
    expect(retried).toEqual(advanced.state);
    expect(retried.worldId).toBe(first.worldId);
    service.close();
  });

  it('creates, advances and reloads a world through the durable M4 store', async () => {
    const indexedDB = new IDBFactory();
    const dbName = 'm4-service-create-advance-load';
    const service = new M4EngineService({
      store: openM4SaveStore({ indexedDB, dbName }),
      m3Store: openM3SaveStore({ indexedDB, dbName: `${dbName}-m3` }),
      registry: createM4Registry(),
    });
    const created = await service.create('m4-service-seed');

    const outcome = await service.advance('none');
    expect(outcome.result.status).toBe('applied');
    expect(outcome.state.clock.monthIndex).toBe(1);
    const loaded = await service.load(created.worldId);
    expect(loaded.revision).toBe(outcome.state.revision);
    expect(loaded.clock.monthIndex).toBe(1);
    service.close();
  });
});
