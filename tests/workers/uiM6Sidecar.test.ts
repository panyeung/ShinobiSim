import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { canonicalJson } from '../../src/simulation/core/hash';
import { createM6ContentRegistry } from '../../src/simulation/core/m6Content';
import {
  listInstitutions,
  listKnowledge,
  listNations,
  listResearch,
  listSettlementsCivics,
  listWars,
} from '../../src/simulation/core/m6Queries';
import { hashM6WorldState } from '../../src/simulation/core/m6State';
import type { M6WorldState } from '../../src/simulation/core/m6Types';
import { openM6SaveStore, type M6SaveStore } from '../../src/persistence/m6Store';
import {
  M6EngineService,
  M6_UI_BRANCH_ID,
  type M6PresentationScope,
} from '../../src/workers/m6EngineService';
import { UiM6EngineService } from '../../src/workers/uiM6EngineService';
import type { M6AdvanceCommand } from '../../src/workers/m6Protocol';
import {
  UI_READ_PROTOCOL,
  parseUiReadResponse,
  type UiReadResponse,
} from '../../src/workers/uiReadProtocol';
import { validateUiReadValue } from '../../src/workers/uiReadQueries';

const REGISTRY = createM6ContentRegistry();
const NOW = () => 1_000;

type StoreWrite = 'save' | 'installPortableArchive' | 'migrateStoredM5World' | 'migratePortableM5World';

function countingStore(backing: M6SaveStore): { store: M6SaveStore; writes: StoreWrite[] } {
  const writes: StoreWrite[] = [];
  const store: M6SaveStore = {
    save: (...args) => {
      writes.push('save');
      return backing.save(...args);
    },
    loadM6: (...args) => backing.loadM6(...args),
    readArchivedEvents: (...args) => backing.readArchivedEvents(...args),
    listWorlds: (...args) => backing.listWorlds(...args),
    exportPortableArchive: (...args) => backing.exportPortableArchive(...args),
    installPortableArchive: (...args) => {
      writes.push('installPortableArchive');
      return backing.installPortableArchive(...args);
    },
    migrateStoredM5World: (...args) => {
      writes.push('migrateStoredM5World');
      return backing.migrateStoredM5World(...args);
    },
    migratePortableM5World: (...args) => {
      writes.push('migratePortableM5World');
      return backing.migratePortableM5World(...args);
    },
    close: () => backing.close(),
  };
  return { store, writes };
}

function loadedOf(result: Awaited<ReturnType<M6SaveStore['loadM6']>>): {
  state: M6WorldState;
  history: Awaited<ReturnType<M6SaveStore['readArchivedEvents']>>;
} {
  if (result.status !== 'loaded' && result.status !== 'recovered') {
    throw new Error(`expected a loaded world, got ${result.status}`);
  }
  return { state: result.state, history: result.history.events };
}

function adv(
  actorId: string,
  expectedRevision: number,
  commandId: string,
  months = 1,
): M6AdvanceCommand {
  return {
    commandId,
    actorId,
    expectedRevision,
    kind: 'advance',
    payload: { months, interruptionPolicy: 'none' },
  } as M6AdvanceCommand;
}

function responseValue(response: UiReadResponse): unknown {
  const parsed = parseUiReadResponse(response);
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) throw new Error(parsed.error.message);
  if (!parsed.value.ok) throw new Error(`ui.read.v1 failed: ${parsed.value.error.code} ${parsed.value.error.message}`);
  return parsed.value.value;
}

function errorOf(response: UiReadResponse): { code: string; message: string } {
  const parsed = parseUiReadResponse(response);
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) throw new Error(parsed.error.message);
  if (parsed.value.ok) throw new Error('expected ui.read.v1 error response');
  return parsed.value.error;
}

let requestSeq = 0;
function readRequest(
  scope: { engine: 'm6' | 'm9'; worldId: string; branchId: string },
  kind: 'dashboard' | 'people' | 'person' | 'chronicle' | 'world' | 'preflight',
  payload?: unknown,
): Record<string, unknown> {
  requestSeq += 1;
  return {
    protocol: UI_READ_PROTOCOL,
    requestId: `m6-sidecar-${requestSeq}`,
    scope,
    kind,
    ...(payload === undefined ? {} : { payload }),
  };
}

async function createService(seed = 'm11-m6-sidecar', factory = new IDBFactory()): Promise<{
  service: M6EngineService;
  uiService: UiM6EngineService;
  backing: M6SaveStore;
  writes: StoreWrite[];
  created: M6WorldState;
}> {
  const backing = openM6SaveStore({ indexedDB: factory, now: NOW });
  const { store, writes } = countingStore(backing);
  const service = new M6EngineService({ store, registry: REGISTRY });
  const uiService = new UiM6EngineService({ service });
  const created = await service.create(seed);
  return { service, uiService, backing, writes, created };
}

describe('M6EngineService.readPresentationSource: stored-history sidecar boundary', () => {
  it('returns no-world before any world is loaded and a stable scope/revision after create', async () => {
    const factory = new IDBFactory();
    const backing = openM6SaveStore({ indexedDB: factory, now: NOW });
    const { store, writes } = countingStore(backing);
    const service = new M6EngineService({ store, registry: REGISTRY });
    expect(await service.readPresentationSource()).toEqual({ status: 'no-world' });

    const created = await service.create('m11-m6-read-basic');
    const archived = await backing.readArchivedEvents(created.worldId, REGISTRY);
    const writesBefore = writes.length;
    const read = await service.readPresentationSource();
    expect(read.status).toBe('ok');
    if (read.status !== 'ok') throw new Error('expected ok read');
    expect(read.scope).toEqual({ engine: 'm6', worldId: created.worldId, branchId: M6_UI_BRANCH_ID });
    expect(read.revision).toBe(0);
    expect(read.history).toHaveLength(archived.length);
    expect(canonicalJson(read.history)).toBe(canonicalJson(archived));
    expect(writes.length).toBe(writesBefore);

    // Returned copies are isolated from callers and from later engine mutations.
    const stateBefore = hashM6WorldState(read.state);
    const historyBefore = canonicalJson(read.history);
    const mutableState = read.state as unknown as { clock: { monthIndex: number }; events: unknown[] };
    mutableState.clock.monthIndex = 999;
    mutableState.events.length = 0;
    (read.history as unknown as unknown[]).push({ id: 'evt_tamper', sequence: 999_999 });
    const second = await service.readPresentationSource();
    expect(second.status).toBe('ok');
    if (second.status !== 'ok') throw new Error('expected ok read');
    expect(hashM6WorldState(second.state)).toBe(stateBefore);
    expect(canonicalJson(second.history)).toBe(historyBefore);
    expect(second.state).not.toBe(read.state);
    expect(second.history).not.toBe(read.history);
    backing.close();
  });

  it('waits for queued writes (advance/save/load) and exposes stale on scope change while waiting', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const worldA = await createService('m11-m6-read-drain-a', factory);
    const actor = worldA.created.politics.controlledCharacterId ?? worldA.created.characters[0]!.characterId;

    const advancePromise = worldA.service.advance(adv(actor, 0, 'cmd-m6-read-drain', 2));
    const readDuringAdvance = worldA.service.readPresentationSource();
    const savePromise = worldA.service.save();
    const advanced = await advancePromise;
    expect(advanced.status).toBe('applied');
    const read = await readDuringAdvance;
    await savePromise;
    expect(read.status).toBe('ok');
    if (read.status !== 'ok') throw new Error('expected ok read');
    expect(read.revision).toBe(2);
    expect(read.state.clock.monthIndex).toBe(2);
    const loaded = loadedOf(await worldA.backing.loadM6(worldA.created.worldId, REGISTRY));
    expect(hashM6WorldState(read.state)).toBe(hashM6WorldState(loaded.state));
    expect(canonicalJson(read.history)).toBe(canonicalJson(loaded.history));

    // Create a second saved world on the same store; load A, then queue load B
    // with a read in between (the read captured scope A at call time).
    await worldA.service.save();
    const worldB = await worldA.service.create('m11-m6-read-drain-b');
    await worldA.service.load(worldA.created.worldId);
    const loadB = worldA.service.load(worldB.worldId);
    const readDuringLoad = worldA.service.readPresentationSource();
    await loadB;
    const stale = await readDuringLoad;
    expect(stale.status).toBe('stale');
    if (stale.status !== 'stale') throw new Error('expected stale');
    expect(stale.requestedScope).toEqual({
      engine: 'm6',
      worldId: worldA.created.worldId,
      branchId: M6_UI_BRANCH_ID,
    });
    expect(stale.currentScope).toEqual({
      engine: 'm6',
      worldId: worldB.worldId,
      branchId: M6_UI_BRANCH_ID,
    });
    expect('state' in stale).toBe(false);
    expect('history' in stale).toBe(false);

    // Reading while a create is queued sees no scope at call time and is stale after it.
    const freshFactory = new IDBFactory();
    const freshStore = openM6SaveStore({ indexedDB: freshFactory, now: NOW });
    const fresh = new M6EngineService({ store: freshStore, registry: REGISTRY });
    const createPromise = fresh.create('m11-m6-read-noworld');
    const readWhileCreating = fresh.readPresentationSource();
    await createPromise;
    const staleFromNull = await readWhileCreating;
    expect(staleFromNull.status).toBe('stale');
    if (staleFromNull.status !== 'stale') throw new Error('expected stale');
    expect(staleFromNull.requestedScope).toBeNull();
    expect(staleFromNull.currentScope).toMatchObject({ engine: 'm6', branchId: M6_UI_BRANCH_ID });
    freshStore.close();
    worldA.backing.close();
  });

  it('returns the complete stored history instead of the retained state.events window', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const writer = openM6SaveStore({ indexedDB: factory, now: NOW });
    const writerService = new M6EngineService({ store: writer, registry: REGISTRY });
    const created = await writerService.create('m11-m6-read-history');
    const actor = created.politics.controlledCharacterId ?? created.characters[0]!.characterId;
    const advanced = await writerService.advance(adv(actor, 0, 'cmd-m6-read-history-1', 2));
    expect(advanced.status).toBe('applied');
    await writerService.save();
    const archived = await writer.readArchivedEvents(created.worldId, REGISTRY);
    const archivedBytes = canonicalJson(archived);
    expect(archived.length).toBeGreaterThan(2);
    writer.close();

    // Simulate a rolling-window state: the loaded state exposes only its last two
    // events while the durable archive history still holds every event.
    const readerBase = openM6SaveStore({ indexedDB: factory, now: () => 2_000 });
    const readerStore = countingStore(readerBase).store;
    const truncated: M6SaveStore = {
      ...readerStore,
      loadM6: async (worldId, registry) => {
        const loaded = await readerBase.loadM6(worldId, registry);
        if (loaded.status === 'loaded' || loaded.status === 'recovered') {
          return { ...loaded, state: { ...loaded.state, events: loaded.state.events.slice(-2) } };
        }
        return loaded;
      },
    };
    const reader = new M6EngineService({ store: truncated, registry: REGISTRY });
    await reader.load(created.worldId);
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

  it('zero-side-effect fast-check property: repeated and parallel reads leave state, history and storage unchanged', { timeout: 180_000 }, async () => {
    const factory = new IDBFactory();
    const world = await createService('m11-m6-read-prop', factory);
    const actor = world.created.politics.controlledCharacterId ?? world.created.characters[0]!.characterId;
    const advanced = await world.service.advance(adv(actor, 0, 'cmd-m6-read-prop-1', 1));
    expect(advanced.status).toBe('applied');
    const baseline = loadedOf(await world.backing.loadM6(world.created.worldId, REGISTRY));
    const baselineHash = hashM6WorldState(baseline.state);
    const baselineHistory = canonicalJson(baseline.history);
    const writesBefore = world.writes.length;
    const scope: M6PresentationScope = {
      engine: 'm6',
      worldId: world.created.worldId,
      branchId: M6_UI_BRANCH_ID,
    };

    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({ parallel: fc.boolean(), count: fc.integer({ min: 1, max: 3 }) }),
          { minLength: 1, maxLength: 4 },
        ),
        async (plan) => {
          for (const step of plan) {
            const results = [];
            if (step.parallel) {
              const calls = Array.from({ length: step.count }, () => world.service.readPresentationSource());
              results.push(...await Promise.all(calls));
            } else {
              for (let index = 0; index < step.count; index += 1) {
                results.push(await world.service.readPresentationSource());
              }
            }
            for (const result of results) {
              if (result.status !== 'ok') throw new Error(`expected ok read, got ${JSON.stringify(result)}`);
              expect(hashM6WorldState(result.state)).toBe(baselineHash);
              expect(canonicalJson(result.history)).toBe(baselineHistory);
              expect(result.revision).toBe(1);
              expect(result.scope).toEqual(scope);
            }
          }
          expect(world.writes.length).toBe(writesBefore);
        },
      ),
      { numRuns: 8, seed: 20261228 },
    );
    const after = loadedOf(await world.backing.loadM6(world.created.worldId, REGISTRY));
    expect(hashM6WorldState(after.state)).toBe(baselineHash);
    expect(canonicalJson(after.history)).toBe(baselineHistory);
    expect(world.writes.length).toBe(writesBefore);
    world.backing.close();
  });
});

describe('ui.read.v1 M6 sidecar: world read, common projections and preflight', () => {
  it('world returns the sanitized state (no events/commandLog) plus native query rows at one revision', { timeout: 60_000 }, async () => {
    const world = await createService('m11-m6-world-read');
    const actor = world.created.politics.controlledCharacterId ?? world.created.characters[0]!.characterId;
    const advanced = await world.service.advance(adv(actor, 0, 'cmd-m6-world-read', 1));
    expect(advanced.status).toBe('applied');
    const scope = { engine: 'm6' as const, worldId: world.created.worldId, branchId: M6_UI_BRANCH_ID };
    const baseline = loadedOf(await world.backing.loadM6(world.created.worldId, REGISTRY));
    const writesBefore = world.writes.length;

    const response = await world.uiService.handleUiRead(readRequest(scope, 'world'));
    const value = responseValue(response) as {
      scope: typeof scope;
      revision: number;
      state: Record<string, unknown>;
      queries: {
        nations: unknown;
        settlementsCivics: unknown;
        institutions: unknown;
        knowledge: unknown;
        research: unknown;
        wars: unknown;
      };
    };
    expect(validateUiReadValue('world', value)).toEqual({ ok: true });
    expect(value.scope).toEqual(scope);
    expect(value.revision).toBe(baseline.state.revision);
    expect('events' in value.state).toBe(false);
    expect('commandLog' in value.state).toBe(false);
    expect(value.state.clock).toEqual(baseline.state.clock);
    expect(JSON.stringify(value.state.characters)).toBe(JSON.stringify(baseline.state.characters));
    expect(value.queries.nations).toEqual(listNations(baseline.state));
    expect(value.queries.settlementsCivics).toEqual(listSettlementsCivics(baseline.state));
    expect(value.queries.institutions).toEqual(listInstitutions(baseline.state));
    expect(value.queries.knowledge).toEqual(listKnowledge(baseline.state));
    expect(value.queries.research).toEqual(listResearch(baseline.state));
    expect(value.queries.wars).toEqual(listWars(baseline.state));
    expect(world.writes.length).toBe(writesBefore);
    world.backing.close();
  });

  it('common projections accept the M6 source and validate; scope mismatches fail closed', { timeout: 60_000 }, async () => {
    const world = await createService('m11-m6-common-reads');
    const scope = { engine: 'm6' as const, worldId: world.created.worldId, branchId: M6_UI_BRANCH_ID };
    const dashboardValue = responseValue(await world.uiService.handleUiRead(readRequest(scope, 'dashboard')));
    expect(validateUiReadValue('dashboard', dashboardValue)).toEqual({ ok: true });
    expect(dashboardValue).toMatchObject({ scope, revision: 0, month: 0 });
    const peopleValue = responseValue(await world.uiService.handleUiRead(readRequest(scope, 'people', { page: 0, pageSize: 50 })));
    expect(validateUiReadValue('people', peopleValue)).toEqual({ ok: true });
    expect(peopleValue).toMatchObject({ scope, page: 0, pageSize: 50 });
    const characterId = (world.created.politics.controlledCharacterId ?? world.created.characters[0]!.characterId);
    const personValue = responseValue(await world.uiService.handleUiRead(readRequest(scope, 'person', { characterId, developer: true })));
    expect(validateUiReadValue('person', personValue)).toEqual({ ok: true });
    expect(personValue).toMatchObject({ scope, characterId, developer: expect.any(Object) });
    const chronicleValue = responseValue(await world.uiService.handleUiRead(readRequest(scope, 'chronicle', { page: 0, pageSize: 50 })));
    expect(validateUiReadValue('chronicle', chronicleValue)).toEqual({ ok: true });
    const archived = await world.backing.readArchivedEvents(world.created.worldId, REGISTRY);
    expect(chronicleValue).toMatchObject({ scope, total: archived.length });

    // Wrong engine and wrong world are explicit STALE errors, never stitched data.
    expect(errorOf(await world.uiService.handleUiRead(readRequest({ ...scope, engine: 'm9' }, 'dashboard'))).code).toBe('STALE');
    expect(errorOf(await world.uiService.handleUiRead(readRequest({ ...scope, worldId: 'world_other' }, 'world'))).code).toBe('STALE');
    expect(errorOf(await world.uiService.handleUiRead({ ...readRequest(scope, 'world'), kind: 'bogus' })).code).toBe('INVALID_REQUEST');
    expect(errorOf(await world.uiService.handleUiRead({ ...readRequest(scope, 'preflight'), payload: {} })).code).toBe('INVALID_REQUEST');

    const emptyFactory = new IDBFactory();
    const emptyStore = openM6SaveStore({ indexedDB: emptyFactory, now: NOW });
    const emptyService = new M6EngineService({ store: emptyStore, registry: REGISTRY });
    const emptyUi = new UiM6EngineService({ service: emptyService });
    const noWorldScope = { engine: 'm6' as const, worldId: 'world_none', branchId: M6_UI_BRANCH_ID };
    expect(errorOf(await emptyUi.handleUiRead(readRequest(noWorldScope, 'world'))).code).toBe('NO_WORLD');
    expect(errorOf(await emptyUi.handleUiRead(readRequest(noWorldScope, 'preflight', { command: {} }))).code).toBe('NO_WORLD');
    emptyStore.close();
    world.backing.close();
  });

  it('preflight returns the D61 verdict wire shape (code + caution + odds), writes nothing, and rejects scope mismatches', { timeout: 60_000 }, async () => {
    const world = await createService('m11-m6-sidecar-preflight');
    const actor = world.created.politics.controlledCharacterId ?? world.created.characters[0]!.characterId;
    const scope = { engine: 'm6' as const, worldId: world.created.worldId, branchId: M6_UI_BRANCH_ID };
    const otherCharacterId = world.created.characters.find((character) => character.characterId !== actor)!.characterId;
    const baseline = loadedOf(await world.backing.loadM6(world.created.worldId, REGISTRY));
    const hashBefore = hashM6WorldState(baseline.state);
    const historyBefore = canonicalJson(baseline.history);
    const writesBefore = world.writes.length;

    const allowedResponse = await world.uiService.handleUiRead(readRequest(scope, 'preflight', {
      command: {
        commandId: 'cmd-m6-sidecar-pf-1',
        actorId: actor,
        expectedRevision: 0,
        kind: 'set_focus',
        payload: { characterId: otherCharacterId },
      },
    }));
    const allowed = responseValue(allowedResponse) as Record<string, unknown>;
    expect(allowed).toEqual({ revision: 0, status: 'allowed', code: null, caution: null, odds: { kind: 'none' } });
    expect(validateUiReadValue('preflight', allowed)).toEqual({ ok: true });
    expect('events' in allowed).toBe(false);
    expect('state' in allowed).toBe(false);

    const rejectedResponse = await world.uiService.handleUiRead(readRequest(scope, 'preflight', {
      command: {
        commandId: 'cmd-m6-sidecar-pf-2',
        actorId: actor,
        expectedRevision: 0,
        kind: 'set_focus',
        payload: { characterId: null },
      },
    }));
    const rejected = responseValue(rejectedResponse) as Record<string, unknown>;
    expect(rejected).toEqual({ revision: 0, status: 'rejected', code: 'FOCUS_ALREADY_SET', caution: null, odds: { kind: 'none' } });
    expect(validateUiReadValue('preflight', rejected)).toEqual({ ok: true });

    const invalidResponse = await world.uiService.handleUiRead(readRequest(scope, 'preflight', {
      command: { kind: 'bogus_command_kind', commandId: 'cmd-m6-sidecar-pf-3', actorId: actor, expectedRevision: 0 },
    }));
    const invalid = responseValue(invalidResponse) as Record<string, unknown>;
    expect(invalid).toEqual({ revision: 0, status: 'rejected', code: 'INVALID_COMMAND', caution: null, odds: { kind: 'none' } });

    expect(world.writes.length).toBe(writesBefore);
    const after = loadedOf(await world.backing.loadM6(world.created.worldId, REGISTRY));
    expect(hashM6WorldState(after.state)).toBe(hashBefore);
    expect(canonicalJson(after.history)).toBe(historyBefore);

    const wrongScopeResponse = await world.uiService.handleUiRead(readRequest(
      { ...scope, branchId: 'other-branch' },
      'preflight',
      { command: { kind: 'bogus_command_kind', commandId: 'cmd-m6-sidecar-pf-4', actorId: actor, expectedRevision: 0 } },
    ));
    expect(errorOf(wrongScopeResponse).code).toBe('STALE');
    expect(world.writes.length).toBe(writesBefore);
    world.backing.close();
  });
});
