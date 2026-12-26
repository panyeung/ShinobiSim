import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { canonicalJson } from '../../src/simulation/core/hash';
import { hashM9WorldState } from '../../src/simulation/core/m9State';
import type { M9ArchiveEvent, M9WorldState } from '../../src/simulation/core/m9Types';
import { M9_MAIN_BRANCH_ID, openM9SaveStore, type M9SaveStore } from '../../src/persistence/m9Store';
import { M9EngineService } from '../../src/workers/m9EngineService';
import type { M9AdvanceCommand } from '../../src/workers/m9Protocol';
import {
  UI_READ_PROTOCOL,
  parseUiReadResponse,
  type UiReadResponse,
} from '../../src/workers/uiReadProtocol';
import { UiM9EngineService } from '../../src/workers/uiM9EngineService';

const NOW = () => 1_000;

function advanceCommand(
  actorId: string,
  expectedRevision: number,
  commandId: string,
  months = 1,
): M9AdvanceCommand {
  return {
    commandId,
    actorId,
    expectedRevision,
    kind: 'advance',
    payload: { months, interruptionPolicy: 'none' },
  } as M9AdvanceCommand;
}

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

function responseValue(response: UiReadResponse): unknown {
  const parsed = parseUiReadResponse(response);
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) throw new Error(parsed.error.message);
  if (!parsed.value.ok) {
    throw new Error(`ui.read.v1 failed: ${parsed.value.error.code} ${parsed.value.error.message}`);
  }
  return parsed.value.value;
}

let requestSeq = 0;
function readRequest(
  scope: { engine: 'm9'; worldId: string; branchId: string },
  kind: 'dashboard' | 'people' | 'person' | 'chronicle',
  payload?: unknown,
): Record<string, unknown> {
  requestSeq += 1;
  return {
    protocol: UI_READ_PROTOCOL,
    requestId: `fc-read-${requestSeq}`,
    scope,
    kind,
    ...(payload === undefined ? {} : { payload }),
  };
}

describe('uiReadQueries fast-check properties: zero side effects and complete archived reads', () => {
  it('random read plans never change state hash, history bytes, or storage writes', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const backing = openM9SaveStore({ indexedDB: factory, now: NOW });
    const instrumented = countingStore(backing);
    const service = new M9EngineService({ store: instrumented.store, now: NOW });
    const uiService = new UiM9EngineService({ service });
    const created = await service.create('m10-ui-read-prop') as M9WorldState;
    const actor = created.politics.controlledCharacterId!;
    const advanced = await service.advance(
      advanceCommand(actor, created.revision, 'cmd-ui-read-prop-1', 1),
    ) as { status: string; revision?: number };
    expect(advanced.status).toBe('applied');
    const baseline = await backing.loadM9(created.worldId, M9_MAIN_BRANCH_ID);
    if (baseline.status !== 'loaded' && baseline.status !== 'recovered') throw new Error('expected loaded');
    const baselineHash = hashM9WorldState(baseline.state);
    const baselineHistory = canonicalJson(baseline.history.events);
    const writesBefore = instrumented.writes.length;
    const scope = { engine: 'm9' as const, worldId: created.worldId, branchId: M9_MAIN_BRANCH_ID };
    const characterIds = baseline.state.characters.map((character) => character.characterId);

    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.oneof(
            fc.constant({ kind: 'dashboard' as const }),
            fc.record({
              kind: fc.constant('people' as const),
              page: fc.integer({ min: 0, max: 3 }),
              pageSize: fc.constantFrom(1, 49, 50),
              search: fc.option(fc.string({ maxLength: 6 }), { nil: undefined }),
              aliveOnly: fc.boolean(),
            }),
            fc.record({
              kind: fc.constant('person' as const),
              characterId: fc.constantFrom(...characterIds),
              developer: fc.boolean(),
            }),
            fc.record({
              kind: fc.constant('chronicle' as const),
              page: fc.integer({ min: 0, max: 5 }),
              pageSize: fc.constantFrom(1, 49, 50),
              monthFrom: fc.option(fc.integer({ min: 0, max: 1 }), { nil: undefined }),
              monthTo: fc.option(fc.integer({ min: 0, max: 1 }), { nil: undefined }),
            }),
          ),
          { minLength: 1, maxLength: 6 },
        ),
        async (plan) => {
          for (const step of plan) {
            let request: Record<string, unknown>;
            if (step.kind === 'dashboard') {
              request = readRequest(scope, 'dashboard');
            } else if (step.kind === 'people') {
              request = readRequest(scope, 'people', {
                page: step.page,
                pageSize: step.pageSize,
                aliveOnly: step.aliveOnly,
                ...(step.search === undefined ? {} : { search: step.search }),
              });
            } else if (step.kind === 'person') {
              request = readRequest(scope, 'person', {
                characterId: step.characterId,
                developer: step.developer,
              });
            } else {
              const monthFrom = step.monthFrom;
              const monthTo = step.monthFrom !== undefined && step.monthTo !== undefined
                ? Math.max(step.monthFrom, step.monthTo)
                : step.monthTo;
              request = readRequest(scope, 'chronicle', {
                page: step.page,
                pageSize: step.pageSize,
                ...(monthFrom === undefined ? {} : { monthFrom }),
                ...(monthTo === undefined ? {} : { monthTo }),
              });
            }
            const response = await uiService.handleUiRead(request);
            const value = responseValue(response);
            expect(value).toBeTypeOf('object');
            expect(instrumented.writes.length).toBe(writesBefore);
          }
          const after = await backing.loadM9(created.worldId, M9_MAIN_BRANCH_ID);
          if (after.status !== 'loaded' && after.status !== 'recovered') throw new Error('expected loaded');
          expect(hashM9WorldState(after.state)).toBe(baselineHash);
          expect(canonicalJson(after.history.events)).toBe(baselineHistory);
          expect(instrumented.writes.length).toBe(writesBefore);
        },
      ),
      { numRuns: 10, seed: 20261226 },
    );
    backing.close();
  });

  it('people pagination across random page sizes covers every character exactly once', { timeout: 120_000 }, async () => {
    const store = openM9SaveStore({ indexedDB: new IDBFactory(), now: NOW });
    const service = new M9EngineService({ store, now: NOW });
    const uiService = new UiM9EngineService({ service });
    const created = await service.create('m10-ui-read-pages') as M9WorldState;
    const scope = { engine: 'm9' as const, worldId: created.worldId, branchId: M9_MAIN_BRANCH_ID };

    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 50 }), async (pageSize) => {
        const collected: string[] = [];
        let page = 0;
        for (;;) {
          const response = await uiService.handleUiRead(readRequest(scope, 'people', { page, pageSize }));
          const value = responseValue(response) as {
            total: number;
            hasNext: boolean;
            items: readonly { characterId: string }[];
          };
          expect(value.total).toBe(created.characters.length);
          collected.push(...value.items.map((item) => item.characterId));
          if (!value.hasNext) break;
          page += 1;
          expect(page).toBeLessThan(100);
        }
        expect(collected).toHaveLength(created.characters.length);
        expect(new Set(collected).size).toBe(created.characters.length);
      }),
      { numRuns: 8, seed: 20261226 },
    );
    store.close();
  });

  it('chronicle reads the full archive history rather than the rolling state.events window', { timeout: 120_000 }, async () => {
    const store = openM9SaveStore({ indexedDB: new IDBFactory(), now: NOW });
    const service = new M9EngineService({ store, now: NOW });
    const uiService = new UiM9EngineService({ service });
    const created = await service.create('m10-ui-read-archive') as M9WorldState;
    const archived: readonly M9ArchiveEvent[] = await store.readArchivedEvents(created.worldId, M9_MAIN_BRANCH_ID);
    expect(archived.length).toBeGreaterThan(50);
    const source = await service.readPresentationSource();
    expect(source.status).toBe('ok');
    // The archived history is the full source even if the rolling window is tiny.
    const scope = { engine: 'm9' as const, worldId: created.worldId, branchId: M9_MAIN_BRANCH_ID };
    const response = await uiService.handleUiRead(readRequest(scope, 'chronicle', { page: 0, pageSize: 50 }));
    const value = responseValue(response) as { total: number; items: readonly { eventId: string }[] };
    expect(value.total).toBe(archived.length);
    expect(value.items[0]!.eventId).toBe(archived[0]!.id);
    store.close();
  });
});
