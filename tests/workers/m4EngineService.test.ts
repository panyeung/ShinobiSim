import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { openM4SaveStore } from '../../src/persistence/m4Store';
import { openM3SaveStore } from '../../src/persistence/m3Store';
import { createM4Registry } from '../../src/simulation/core/m4Content';
import { M4EngineService } from '../../src/workers/m4EngineService';

describe('M4 engine worker service', () => {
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
