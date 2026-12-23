import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import fc from 'fast-check';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';

import {
  createM8PortableArchive,
  decodeM8PortableArchive,
  encodeM8PortableArchive,
  m8PortableFileName,
  parseM8PortableArchive,
} from '../../src/persistence/m8Archive';
import { openM7SaveStore } from '../../src/persistence/m7Store';
import { createM7PortableArchive, serializeM7PortableArchive } from '../../src/persistence/m7Archive';
import { openM8SaveStore, type M8SaveStore } from '../../src/persistence/m8Store';
import { hashCanonical } from '../../src/simulation/core/hash';
import { compareStableIds, deriveStableId } from '../../src/simulation/core/ids';
import { createM7ContentRegistry } from '../../src/simulation/core/m7Content';
import { createM7World } from '../../src/simulation/core/m7WorldCreation';
import { createM8ContentRegistry } from '../../src/simulation/core/m8Content';
import { advanceM8Month, type M8ArchiveBudgetContext } from '../../src/simulation/core/m8Engine';
import {
  createM8WorldStateSchema,
  deriveM8ControllerId,
  deriveM8WorldId,
  hashM8WorldState,
} from '../../src/simulation/core/m8State';
import {
  createM8World,
  m8PrehistoryAdvanceCommandId,
} from '../../src/simulation/core/m8WorldCreation';
import {
  M8_HISTORICAL_START_MONTHS,
  M8_INDEXEDDB_STORE_NAMES,
  M8_MAX_PORTABLE_FILE_BYTES,
  type M8WorldState,
} from '../../src/simulation/core/m8Types';
import {
  listArtifacts,
  listBreakthroughs,
  listCreatures,
  listPacts,
  listRealms,
  listRuins,
} from '../../src/simulation/core/m8Queries';
import {
  LEGENDS_PAGE_OUT_OF_RANGE,
  LegendsError,
  type LegendsKind,
} from '../../src/simulation/history/types';
import { M8EngineService, M8ServiceError } from '../../src/workers/m8EngineService';
import {
  base64ToBytes,
  bytesToBase64,
  isM8CreateCancelled,
  type M8AdvanceCommand,
  type M8AdvanceProgress,
  type M8CreateCancelledResult,
  type M8CreateWorldResult,
  type M8EngineQuery,
  type M8EngineQueryResult,
  type M8ExportResult,
  type M8NonAdvanceCommand,
  type M8WorkerOperation,
} from '../../src/workers/m8Protocol';

const REGISTRY = createM8ContentRegistry();
const SCHEMA = createM8WorldStateSchema();
const M7_REGISTRY = createM7ContentRegistry();

function serviceOn(factory: IDBFactory, dbName = 'm8-service-test', now = () => 1_000): {
  service: M8EngineService;
  store: M8SaveStore;
} {
  const store = openM8SaveStore({ indexedDB: factory, dbName, now });
  return { service: new M8EngineService({ store, registry: REGISTRY, now }), store };
}

function assertValid(state: M8WorldState): void {
  const parsed = SCHEMA.safeParse(state);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.slice(0, 8)
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '));
  }
}

async function expectServiceError(promise: Promise<unknown>, code: string): Promise<M8ServiceError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(M8ServiceError);
    expect((error as M8ServiceError).code).toBe(code);
    return error as M8ServiceError;
  }
  throw new Error(`expected M8ServiceError(${code}) but the promise resolved`);
}

async function dumpStores(factory: IDBFactory, dbName: string): Promise<Record<string, unknown[]>> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(dbName);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    const result: Record<string, unknown[]> = {};
    for (const name of M8_INDEXEDDB_STORE_NAMES) {
      result[name] = await new Promise<unknown[]>((resolve, reject) => {
        const transaction = db.transaction(name, 'readonly');
        const request = transaction.objectStore(name).getAll();
        request.onsuccess = () => resolve(request.result as unknown[]);
        request.onerror = () => reject(request.error);
      });
    }
    return result;
  } finally {
    db.close();
  }
}

function totalRecords(dump: Record<string, unknown[]>): number {
  return Object.values(dump).reduce((sum, rows) => sum + rows.length, 0);
}

async function createdState(result: unknown): Promise<M8WorldState> {
  const value = result as M8CreateWorldResult;
  expect(isM8CreateCancelled(value)).toBe(false);
  return value as M8WorldState;
}

function otherLiving(state: M8WorldState, exclude: string): string {
  const found = state.characters.find((character) => character.status === 'living'
    && String(character.characterId) !== exclude);
  if (!found) throw new Error('no other living character');
  return String(found.characterId);
}

/**
 * Imports a valid M8 world whose `supernatural.artifacts` is empty: a migrated-style
 * world where the `artifact` legends kind has zero entries (totalPages === 0).
 */
async function emptyArtifactKindService(seed: string): Promise<M8EngineService> {
  const source = serviceOn(new IDBFactory(), `${seed}-source`).service;
  let exportedBase64: string;
  try {
    const created = await createdState(await source.handle({ type: 'create', seed }));
    exportedBase64 = (await source.exportPortable(created.worldId, 'main')).base64;
  } finally {
    source.close();
  }
  const decoded = await decodeM8PortableArchive(base64ToBytes(exportedBase64));
  const parsed = parseM8PortableArchive(decoded.text, { compression: decoded.compression });
  if (parsed.kind !== 'm8') throw new Error('expected an M8 portable archive');
  const archive = createM8PortableArchive({
    state: {
      ...parsed.archive.state,
      supernatural: { ...parsed.archive.state.supernatural, artifacts: [] },
    },
    objectiveHistory: parsed.archive.objectiveHistory,
    branch: parsed.archive.branch,
    exportedAtEpochMs: 1_000,
  });
  const encoded = await encodeM8PortableArchive(archive);
  const target = serviceOn(new IDBFactory(), `${seed}-empty-kind`).service;
  try {
    const imported = await createdState(await target.importPortable(bytesToBase64(encoded)));
    expect(imported.supernatural.artifacts).toEqual([]);
    return target;
  } catch (error) {
    target.close();
    throw error;
  }
}

const EMPTY_KIND: LegendsKind = 'artifact';

describe('M8 engine worker service: create, queries, legends read-only and cache invalidation', () => {
  it('creates a fresh M8 world, serves M7/M8 queries read-only, and invalidates the legends cache on revision change', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm8-service-queries';
    const { service, store } = serviceOn(factory, dbName);

    const handled = await service.handle({ type: 'create', seed: 'm8-service-queries', commandId: 'cmd-create-1' });
    const created = await createdState(handled);
    assertValid(created);
    expect(created.schemaVersion).toBe(10);
    expect(created.engineVersion).toBe('0.10.0');
    expect(created.origin).toBe('new');
    expect(created.clock.monthIndex).toBe(0);
    expect(created.revision).toBe(0);
    const worldId = created.worldId;

    expect(await service.listStored()).toEqual([{
      worldKey: `${worldId}#main`,
      worldId,
      branchId: 'main',
      revision: 0,
      monthIndex: 0,
      savedAtEpochMs: 1_000,
      compatibility: 'current',
    }]);
    const loaded = await service.load(worldId, 'main');
    expect(hashM8WorldState(loaded)).toBe(hashM8WorldState(created));
    const saved = await service.save();
    expect(saved).toMatchObject({
      worldId,
      branchId: 'main',
      worldKey: `${worldId}#main`,
      revision: 0,
      savedAtEpochMs: 1_000,
      checkpointCreated: false,
    });

    const expected: Record<string, unknown> = {
      list_ruins: listRuins(loaded),
      list_artifacts: listArtifacts(loaded),
      list_creatures: listCreatures(loaded),
      list_pacts: listPacts(loaded),
      list_realms: listRealms(loaded),
      list_breakthroughs: listBreakthroughs(loaded),
    };
    const m7Queries: readonly M8EngineQuery[] = [
      { kind: 'list_ruins' },
      { kind: 'list_artifacts' },
      { kind: 'list_creatures' },
      { kind: 'list_pacts' },
      { kind: 'list_realms' },
      { kind: 'list_breakthroughs' },
    ];
    for (const query of m7Queries) {
      const viaHandle = await service.handle({ type: 'query', query });
      expect(viaHandle).toEqual({ kind: query.kind, value: expected[query.kind] });
      const viaQuery = await service.query(query);
      expect(viaQuery).toEqual({ kind: query.kind, value: expected[query.kind] });
    }
    expect(expected.list_ruins).toHaveLength(4);
    expect((expected.list_breakthroughs as { records: unknown[] }).records).toEqual([]);

    const storeMethodsToWatch: readonly (keyof M8SaveStore)[] = [
      'save', 'loadM8', 'readArchivedEvents', 'listStored', 'importPortable', 'migrateStored',
      'createBranch', 'listBranches', 'renameBranch', 'deleteBranch', 'createSnapshot',
      'listSnapshots', 'deleteSnapshot', 'restoreSnapshot',
    ];
    const spies = storeMethodsToWatch.map((method) => vi.spyOn(store, method));
    for (const spy of spies) spy.mockClear();
    const dumpBefore = await dumpStores(factory, dbName);
    const beforeHash = hashM8WorldState(loaded);

    const overviewMessage = await service.handle({ type: 'query', query: { kind: 'legends_overview' } });
    const overview = (overviewMessage as unknown as { kind: string; value: Record<string, unknown> }).value;
    expect(overview.seed).toBe('m8-service-queries');
    expect(overview.monthIndex).toBe(0);
    expect(overview.historyGap).toBeNull();
    expect(overview.headSequence).toBe(created.eventSequence);
    expect(overview.archiveFloorSequence).toBe(1);
    expect((overview.kinds as { kind: string }[]).map((entry) => entry.kind))
      .toEqual(['person', 'family', 'place', 'technique', 'artifact', 'event']);

    const listMessage = await service.query({
      kind: 'legends_list',
      payload: { kind: 'person', page: 0 },
    });
    expect(listMessage.kind).toBe('legends_list');
    const page = (listMessage as unknown as { value: { entries: { entryId: string }[]; pageSize: number; totalEntries: number } }).value;
    expect(page.pageSize).toBe(50);
    expect(page.totalEntries).toBeGreaterThan(0);
    expect(page.entries.length).toBeLessThanOrEqual(50);
    const entryId = page.entries[0]!.entryId;

    const entryMessage = await service.handle({
      type: 'query',
      query: { kind: 'legends_entry', payload: { entryId } },
    });
    const detail = (entryMessage as unknown as { value: { entry: { entryId: string }; eventRefs: unknown[] } }).value;
    expect(detail.entry.entryId).toBe(entryId);
    expect(Array.isArray(detail.eventRefs)).toBe(true);

    await expectServiceError(service.query({
      kind: 'legends_list',
      payload: { kind: 'person', page: 99 },
    }), 'LEGENDS_PAGE_OUT_OF_RANGE');
    await expectServiceError(service.query({
      kind: 'legends_list',
      payload: { kind: 'not-a-kind', page: 0 },
    }), 'LEGENDS_KIND_INVALID');
    await expectServiceError(service.query({
      kind: 'legends_entry',
      payload: { entryId: 'entry-does-not-exist' },
    }), 'LEGENDS_ENTRY_NOT_FOUND');

    expect(await dumpStores(factory, dbName)).toEqual(dumpBefore);
    for (const spy of spies) expect(spy, String(spy.getMockName())).not.toHaveBeenCalled();

    const afterLegends = await service.load(worldId, 'main');
    expect(hashM8WorldState(afterLegends)).toBe(beforeHash);

    // Cache invalidation: a command changes revision/events and must rebuild the index.
    const controlled = afterLegends.politics.controlledCharacterId;
    if (controlled === null) throw new Error('fresh world has no controlled character');
    const targetId = otherLiving(afterLegends, controlled);
    const selectResult = await service.handle({
      type: 'command',
      command: {
        kind: 'select_start_character',
        commandId: 'cmd-select-1',
        actorId: 'player',
        characterId: targetId,
      } as unknown as M8NonAdvanceCommand,
    });
    expect(selectResult).toMatchObject({
      status: 'applied',
      commandId: 'cmd-select-1',
      revision: 1,
      duplicate: false,
    });
    const overviewAfter = await service.query({ kind: 'legends_overview' });
    const refreshed = overviewAfter as unknown as {
      value: {
        monthIndex: number;
        headSequence: number;
        historyGap: unknown;
        kinds: { kind: string; count: number }[];
      };
    };
    expect(refreshed.value.headSequence).toBe(created.eventSequence + 1);
    expect(refreshed.value.monthIndex).toBe(0);
    expect(refreshed.value.historyGap).toBeNull();
    const previousEventCount = (overview.kinds as { kind: string; count: number }[])
      .find((entry) => entry.kind === 'event')!.count;
    expect(refreshed.value.kinds.find((entry) => entry.kind === 'event')!.count)
      .toBeGreaterThan(previousEventCount);

    await expectServiceError(
      service.query({ kind: 'list_nations' } as unknown as M8EngineQuery),
      'INVALID_QUERY',
    );
    await expectServiceError(
      service.handle({ type: 'bogus' } as unknown as M8WorkerOperation),
      'INVALID_REQUEST',
    );
    service.close();

    const bare = serviceOn(new IDBFactory(), 'm8-service-noworld').service;
    await expectServiceError(bare.query({ kind: 'legends_overview' }), 'NO_WORLD');
    await expectServiceError(bare.save(), 'NO_WORLD');
    bare.close();
  });

  it('creates a historical-start world with monthly progress, persists the complete archive and round-trips it through export/import', { timeout: 300_000 }, async () => {
    const factory = new IDBFactory();
    const { service } = serviceOn(factory, 'm8-service-historical');
    const progress: M8AdvanceProgress[] = [];
    const created = await createdState(await service.handle({
      type: 'create',
      seed: 'm8-service-historical-60',
      historicalStartMonths: 60,
      commandId: 'cmd-create-historical',
    }, (entry) => {
      progress.push(entry);
    }));
    assertValid(created);
    expect(created.origin).toBe('historical:60');
    expect(created.clock.monthIndex).toBe(60);
    expect(created.revision).toBe(60);
    expect(created.eventSequence).toBeGreaterThan(created.events.length);
    expect(progress).toHaveLength(60);
    expect(progress[0]).toEqual({ completedMonths: 1, totalMonths: 60, revision: 1, monthIndex: 1 });
    expect(progress[59]).toEqual({ completedMonths: 60, totalMonths: 60, revision: 60, monthIndex: 60 });
    for (let index = 0; index < progress.length; index += 1) {
      expect(progress[index]!.completedMonths).toBe(index + 1);
      expect(progress[index]!.totalMonths).toBe(60);
    }
    expect(await service.listStored()).toEqual([{
      worldKey: `${created.worldId}#main`,
      worldId: created.worldId,
      branchId: 'main',
      revision: 60,
      monthIndex: 60,
      savedAtEpochMs: 1_000,
      compatibility: 'current',
    }]);

    const exported = await service.handle({
      type: 'export',
      worldId: created.worldId,
      branchId: 'main',
    }) as M8ExportResult;
    expect(exported.fileName).toBe(m8PortableFileName('主线', 60, 60));
    expect(exported.fileName.endsWith('.shinobi.gz')).toBe(true);
    expect(exported.encoding).toBe('gzip');
    expect(exported.sha256).toMatch(/^sha256:[0-9a-f]{64}$/u);
    const bytes = base64ToBytes(exported.base64);
    expect(bytes.byteLength).toBe(exported.byteLength);
    expect(bytes[0]).toBe(0x1f);
    expect(bytes[1]).toBe(0x8b);
    expect(`sha256:${bytesToHex(sha256(bytes))}`).toBe(exported.sha256);
    const decoded = await decodeM8PortableArchive(bytes);
    const parsed = parseM8PortableArchive(decoded.text, { compression: decoded.compression });
    expect(parsed.kind).toBe('m8');
    if (parsed.kind !== 'm8') throw new Error('expected an M8 archive');
    expect(parsed.archive.formatVersion).toBe(2);
    expect(parsed.archive.compression).toBe('gzip');
    expect(parsed.archive.objectiveHistory.events).toHaveLength(created.eventSequence);
    expect(parsed.archive.objectiveHistory.events[0]!.sequence).toBe(1);
    expect(parsed.archive.objectiveHistory.events.at(-1)!.sequence).toBe(created.eventSequence);
    expect(hashM8WorldState(parsed.archive.state)).toBe(hashM8WorldState(created));

    const imported = await createdState(await serviceOn(new IDBFactory(), 'm8-service-historical-import')
      .service.handle({ type: 'importPortable', base64: exported.base64 }));
    expect(hashM8WorldState(imported)).toBe(hashM8WorldState(created));
    expect(imported.worldId).toBe(created.worldId);
    expect(imported.clock.monthIndex).toBe(60);
    service.close();
  });
});

describe('M8 engine worker service: historical cancel zero-write and create validation', () => {
  it('cancels a historical create mid-prehistory with zero records in all five stores', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm8-service-cancel';
    const { service } = serviceOn(factory, dbName);
    const progress: M8AdvanceProgress[] = [];
    let cancelled = false;
    const result = await service.handle({
      type: 'create',
      seed: 'm8-service-cancel',
      historicalStartMonths: 60,
      commandId: 'cmd-create-cancel',
    }, async (entry) => {
      progress.push(entry);
      if (!cancelled) {
        cancelled = true;
        expect(await service.handle({ type: 'cancel', commandId: 'cmd-create-cancel' })).toBe(true);
      }
    });
    expect(isM8CreateCancelled(result as M8CreateWorldResult)).toBe(true);
    expect(result as unknown as M8CreateCancelledResult).toEqual({
      status: 'cancelled',
      monthsCompleted: 1,
      totalMonths: 60,
    });
    expect(progress).toEqual([{ completedMonths: 1, totalMonths: 60, revision: 1, monthIndex: 1 }]);
    expect(await service.listStored()).toEqual([]);
    const dump = await dumpStores(factory, dbName);
    expect(totalRecords(dump)).toBe(0);
    for (const rows of Object.values(dump)) expect(rows).toEqual([]);
    await expectServiceError(service.query({ kind: 'legends_overview' }), 'NO_WORLD');

    await expectServiceError(service.create('m8-service-bad', undefined, 30 as never), 'INVALID_HISTORICAL_START');
    await expectServiceError(
      service.handle({ type: 'create', seed: 'm8-service-bad', historicalStartMonths: 30 } as unknown as M8WorkerOperation),
      'INVALID_REQUEST',
    );
    expect(totalRecords(await dumpStores(factory, dbName))).toBe(0);
    service.close();
  });
});

describe('M8 engine worker service: sharing export/import, legacy M7 migration and failures', () => {
  it('round-trips gzip and plaintext v2 exports, rejects failures without writes, and migrates a legacy M7 archive', { timeout: 180_000 }, async () => {
    const factoryA = new IDBFactory();
    const { service: serviceA } = serviceOn(factoryA, 'm8-service-share-a');
    const created = await createdState(await serviceA.handle({ type: 'create', seed: 'm8-service-share' }));
    const worldId = created.worldId;

    const gzipExport = await serviceA.exportPortable(worldId, 'main');
    expect(gzipExport.fileName).toBe(m8PortableFileName('主线', 0, 0));
    expect(gzipExport.encoding).toBe('gzip');
    expect(gzipExport.byteLength).toBeGreaterThan(0);
    const gzipBytes = base64ToBytes(gzipExport.base64);
    expect(gzipExport.byteLength).toBe(gzipBytes.byteLength);
    expect(gzipExport.sha256).toBe(`sha256:${bytesToHex(sha256(gzipBytes))}`);
    expect(gzipBytes[0]).toBe(0x1f);
    expect(gzipBytes[1]).toBe(0x8b);

    vi.stubGlobal('CompressionStream', undefined);
    let plainExport: M8ExportResult;
    try {
      plainExport = await serviceA.handle({ type: 'export', worldId, branchId: 'main' }) as M8ExportResult;
    } finally {
      vi.unstubAllGlobals();
    }
    expect(plainExport.encoding).toBe('none');
    expect(plainExport.sha256).toBe(`sha256:${bytesToHex(sha256(base64ToBytes(plainExport.base64)))}`);
    const plainBytes = base64ToBytes(plainExport.base64);
    expect(plainBytes[0]).not.toBe(0x1f);
    expect(new TextDecoder().decode(plainBytes)).toContain('"compression":"none"');

    const serviceGzip = serviceOn(new IDBFactory(), 'm8-service-share-gzip').service;
    const importedGzip = await createdState(await serviceGzip.handle({
      type: 'importPortable',
      base64: gzipExport.base64,
    }));
    expect(hashM8WorldState(importedGzip)).toBe(hashM8WorldState(created));
    expect(await serviceGzip.listStored()).toEqual([{
      worldKey: `${worldId}#main`,
      worldId,
      branchId: 'main',
      revision: 0,
      monthIndex: 0,
      savedAtEpochMs: 1_000,
      compatibility: 'current',
    }]);
    expect((await serviceGzip.listBranches(worldId))[0]).toMatchObject({
      branchId: 'main',
      label: '主线',
      createdBy: 'import',
      parentBranchId: null,
    });
    await expectServiceError(serviceGzip.importPortable(gzipExport.base64), 'WORLD_ALREADY_EXISTS');
    expect(await serviceGzip.listStored()).toHaveLength(1);
    serviceGzip.close();

    const servicePlain = serviceOn(new IDBFactory(), 'm8-service-share-plain').service;
    const importedPlain = await createdState(await servicePlain.importPortable(plainExport.base64));
    expect(hashM8WorldState(importedPlain)).toBe(hashM8WorldState(created));
    servicePlain.close();

    const factoryBad = new IDBFactory();
    const badDb = 'm8-service-share-bad';
    const serviceBad = serviceOn(factoryBad, badDb).service;
    expect(await serviceBad.listStored()).toEqual([]);

    await expectServiceError(serviceBad.importPortable('not base64!!'), 'INVALID_REQUEST');
    await expectServiceError(
      serviceBad.importPortable(bytesToBase64(new TextEncoder().encode('not json'))),
      'IMPORT_INVALID_JSON',
    );
    await expectServiceError(
      serviceBad.importPortable(bytesToBase64(new TextEncoder().encode('{"format":"wrong"}'))),
      'IMPORT_INVALID_FORMAT',
    );
    await expectServiceError(
      serviceBad.importPortable(bytesToBase64(new Uint8Array([0x1f, 0x8b, 0x08, 0x00]))),
      'IMPORT_INVALID_ARCHIVE',
    );
    const tampered = JSON.parse(new TextDecoder().decode(plainBytes)) as { checksum: string };
    tampered.checksum = `sha256:${'0'.repeat(64)}`;
    await expectServiceError(
      serviceBad.importPortable(bytesToBase64(new TextEncoder().encode(JSON.stringify(tampered)))),
      'IMPORT_CHECKSUM_MISMATCH',
    );
    const oversized = 'A'.repeat(4 * Math.ceil((M8_MAX_PORTABLE_FILE_BYTES + 1) / 3));
    await expectServiceError(serviceBad.importPortable(oversized), 'IMPORT_TOO_LARGE');
    expect(await serviceBad.listStored()).toEqual([]);
    expect(totalRecords(await dumpStores(factoryBad, badDb))).toBe(0);

    const legacyFactory = new IDBFactory();
    const legacyDb = 'm8-service-share-legacy';
    const legacyService = serviceOn(legacyFactory, legacyDb).service;
    const m7State = createM7World({ seed: 'm8-service-legacy', registry: M7_REGISTRY });
    const legacyText = serializeM7PortableArchive(createM7PortableArchive(m7State, 1_000, m7State.events));
    const legacyState = await createdState(await legacyService.importPortable(
      bytesToBase64(new TextEncoder().encode(legacyText)),
    ));
    assertValid(legacyState);
    expect(legacyState.schemaVersion).toBe(10);
    expect(legacyState.engineVersion).toBe('0.10.0');
    expect(legacyState.origin).toMatch(/^migrated:[0-9a-f]{64}$/u);
    expect(await legacyService.listStored()).toEqual([expect.objectContaining({
      worldId: legacyState.worldId,
      branchId: 'main',
      compatibility: 'current',
    })]);
    expect((await legacyService.listBranches(legacyState.worldId))[0]).toMatchObject({
      branchId: 'main',
      createdBy: 'migrated',
    });
    serviceA.close();
    serviceBad.close();
    legacyService.close();
  });

  it('migrates a stored M7 world through the worker op and keeps repeat calls idempotent', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const m7State = createM7World({ seed: 'm8-service-migrate-stored', registry: M7_REGISTRY });
    const m7Store = openM7SaveStore({ indexedDB: factory, now: () => 1_000 });
    await m7Store.save(m7State, m7State.events, M7_REGISTRY, { expectedPreviousRevision: null });
    m7Store.close();

    const { service } = serviceOn(factory, 'm8-service-migrate');
    const migrated = await createdState(await service.handle({
      type: 'migrateStored',
      sourceWorldId: m7State.worldId,
    }));
    assertValid(migrated);
    expect(migrated.schemaVersion).toBe(10);
    expect(migrated.origin).toMatch(/^migrated:[0-9a-f]{64}$/u);
    expect(await service.listStored()).toHaveLength(1);
    expect((await service.listBranches(migrated.worldId))[0]).toMatchObject({
      branchId: 'main',
      label: '主线',
      createdBy: 'migrated',
    });
    const again = await createdState(await service.handle({
      type: 'migrateStored',
      sourceWorldId: m7State.worldId,
    }));
    expect(hashM8WorldState(again)).toBe(hashM8WorldState(migrated));
    expect(await service.listStored()).toHaveLength(1);
    expect((await service.query({ kind: 'legends_overview' }) as { value: { headSequence: number } }).value.headSequence)
      .toBe(migrated.eventSequence);
    await expectServiceError(service.migrateStored('world_missing'), 'NOT_FOUND');
    service.close();
  });
});

describe('M8 engine worker service: snapshot and branch operations plus advance progress/cancel', () => {
  it('round-trips snapshot/branch ops and is failure-atomic for limits, main deletion and children', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const { service } = serviceOn(factory, 'm8-service-branches');
    const created = await createdState(await service.handle({ type: 'create', seed: 'm8-service-branches' }));
    const worldId = created.worldId;
    const stateChecksum = hashCanonical(created);

    const snapshot = await service.handle({
      type: 'createSnapshot',
      worldId,
      branchId: 'main',
      label: '检查点一',
    });
    expect(snapshot).toMatchObject({
      worldKey: `${worldId}#main`,
      worldId,
      branchId: 'main',
      label: '检查点一',
      revision: 0,
      monthIndex: 0,
      createdAtEpochMs: 1_000,
      stateChecksum,
    });
    const snapshotId = (snapshot as { snapshotId: string }).snapshotId;
    expect(snapshotId).toMatch(/^snapshot_[0-9a-f]{12}$/u);
    const idempotent = await service.createSnapshot({ worldId, branchId: 'main', label: '检查点一' });
    expect(idempotent.snapshotId).toBe(snapshotId);

    for (const label of ['检查点二', '检查点三', '检查点四']) {
      await service.handle({ type: 'createSnapshot', worldId, branchId: 'main', label });
    }
    expect(await service.handle({ type: 'listSnapshots', worldId, branchId: 'main' })).toHaveLength(4);
    await expectServiceError(service.createSnapshot({ worldId, branchId: 'main', label: '检查点五' }), 'SNAPSHOT_LIMIT');
    const listed = await service.listSnapshots({ worldId, branchId: 'main' });
    const secondSnapshotId = listed.find((entry) => entry.label === '检查点二')!.snapshotId;
    expect(await service.handle({
      type: 'deleteSnapshot',
      worldId,
      branchId: 'main',
      snapshotId: secondSnapshotId,
    })).toBe(true);
    expect(await service.listSnapshots({ worldId, branchId: 'main' })).toHaveLength(3);
    await expectServiceError(service.deleteSnapshot({
      worldId,
      branchId: 'main',
      snapshotId: secondSnapshotId,
    }), 'SNAPSHOT_NOT_FOUND');

    const restored = await service.handle({
      type: 'restoreSnapshot',
      worldId,
      branchId: 'main',
      snapshotId,
      label: '回滚分支',
    }) as { branchId: string; label: string; parentBranchId: string | null; forkRevision: number | null; forkMonthIndex: number | null; worldKey: string };
    expect(restored).toMatchObject({
      label: '回滚分支',
      parentBranchId: 'main',
      forkRevision: 0,
      forkMonthIndex: 0,
      worldKey: `${worldId}#${restored.branchId}`,
    });
    const restoredState = await service.load(worldId, restored.branchId);
    expect(hashCanonical(restoredState)).toBe(stateChecksum);

    const alpha = await service.handle({
      type: 'createBranch',
      worldId,
      branchId: 'main',
      label: 'Alpha',
      from: 'head',
    }) as { branchId: string; label: string; parentBranchId: string };
    expect(alpha).toMatchObject({ label: 'Alpha', parentBranchId: 'main' });
    await service.handle({
      type: 'createBranch',
      worldId,
      branchId: 'main',
      label: 'Beta',
      from: 'head',
    });
    expect(await service.listBranches(worldId)).toHaveLength(4);
    await expectServiceError(service.createBranch({
      worldId,
      branchId: 'main',
      label: 'Gamma',
      from: 'head',
    }), 'BRANCH_LIMIT');
    await expectServiceError(service.createBranch({
      worldId,
      branchId: 'main',
      label: 'Alpha',
      from: 'head',
    }), 'BRANCH_NAME_TAKEN');

    const renamed = await service.handle({
      type: 'renameBranch',
      worldId,
      branchId: alpha.branchId,
      label: 'Alpha 2',
    }) as { branchId: string; label: string };
    expect(renamed).toMatchObject({ branchId: alpha.branchId, label: 'Alpha 2' });
    await expectServiceError(service.renameBranch({
      worldId,
      branchId: alpha.branchId,
      label: 'Beta',
    }), 'BRANCH_NAME_TAKEN');

    const branches = await service.listBranches(worldId);
    expect(branches[0]).toMatchObject({ branchId: 'main', compatibility: 'current', revision: 0, monthIndex: 0 });
    const beta = branches.find((entry) => entry.label === 'Beta')!;
    expect(await service.handle({ type: 'deleteBranch', worldId, branchId: beta.branchId })).toBe(true);
    const gamma = await service.handle({
      type: 'createBranch',
      worldId,
      branchId: alpha.branchId,
      label: 'Gamma',
      from: 'head',
    }) as { branchId: string };
    await expectServiceError(service.deleteBranch({ worldId, branchId: alpha.branchId }), 'BRANCH_HAS_CHILDREN');
    expect(await service.handle({ type: 'deleteBranch', worldId, branchId: gamma.branchId })).toBe(true);
    expect(await service.handle({ type: 'deleteBranch', worldId, branchId: alpha.branchId })).toBe(true);
    await expectServiceError(service.deleteBranch({ worldId, branchId: 'main' }), 'BRANCH_CANNOT_DELETE_MAIN');
    expect((await service.listBranches(worldId)).map((entry) => entry.branchId).sort())
      .toEqual(['main', restored.branchId].sort());
    expect(hashM8WorldState(await service.load(worldId, 'main'))).toBe(hashM8WorldState(created));
    service.close();
  });

  it('emits monthly advance progress, honours cancel between months and persists each completed month', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const { service } = serviceOn(factory, 'm8-service-advance');
    const created = await createdState(await service.handle({ type: 'create', seed: 'm8-service-advance' }));
    const worldId = created.worldId;
    const controlled = created.politics.controlledCharacterId;
    if (controlled === null) throw new Error('fresh world has no controlled character');
    const progress: M8AdvanceProgress[] = [];
    let cancelled = false;
    const cancelledResult = await service.handle({
      type: 'advance',
      command: {
        commandId: 'cmd-advance-cancel',
        actorId: controlled,
        expectedRevision: 0,
        kind: 'advance',
        payload: { months: 2, interruptionPolicy: 'none' },
      } as unknown as M8AdvanceCommand,
    }, async (entry) => {
      progress.push(entry);
      if (!cancelled) {
        cancelled = true;
        expect(await service.cancel('cmd-advance-cancel')).toBe(true);
      }
    });
    expect(cancelledResult).toMatchObject({
      status: 'cancelled',
      commandId: 'cmd-advance-cancel',
      revision: 1,
      monthsCompleted: 1,
      monthsRequested: 2,
    });
    expect(progress).toEqual([{ completedMonths: 1, totalMonths: 2, revision: 1, monthIndex: 1 }]);
    const afterCancel = await service.load(worldId, 'main');
    expect(afterCancel.revision).toBe(1);
    expect(afterCancel.clock.monthIndex).toBe(1);

    const nextControlled = afterCancel.politics.controlledCharacterId;
    if (nextControlled === null) throw new Error('controlled character vanished after one month');
    const applied = await service.handle({
      type: 'advance',
      command: {
        commandId: 'cmd-advance-1',
        actorId: nextControlled,
        expectedRevision: afterCancel.revision,
        kind: 'advance',
        payload: { months: 1, interruptionPolicy: 'none' },
      } as unknown as M8AdvanceCommand,
    });
    expect(applied).toMatchObject({
      status: 'applied',
      commandId: 'cmd-advance-1',
      revision: afterCancel.revision + 1,
      duplicate: false,
    });
    const afterApplied = await service.load(worldId, 'main');
    expect(afterApplied.clock.monthIndex).toBe(2);
    expect(afterApplied.revision).toBe(afterCancel.revision + 1);
    const duplicate = await service.handle({
      type: 'advance',
      command: {
        commandId: 'cmd-advance-1',
        actorId: nextControlled,
        expectedRevision: afterCancel.revision,
        kind: 'advance',
        payload: { months: 1, interruptionPolicy: 'none' },
      } as unknown as M8AdvanceCommand,
    });
    expect(duplicate).toMatchObject({
      status: 'duplicate',
      commandId: 'cmd-advance-1',
      revision: afterApplied.revision,
      duplicate: true,
    });
    service.close();
  });
});

describe('M8 engine worker service: legends_list empty-kind page bounds', () => {
  it('serves only page 0 for an empty kind and rejects every other integer page (fast-check property)', { timeout: 120_000 }, async () => {
    const service = await emptyArtifactKindService('m8-service-empty-kind-prop');
    try {
      const overview = await service.query({ kind: 'legends_overview' }) as unknown as {
        value: { kinds: { kind: string; count: number; truncated: boolean }[] };
      };
      expect(overview.value.kinds.find((entry) => entry.kind === EMPTY_KIND)).toEqual({
        kind: EMPTY_KIND,
        count: 0,
        truncated: false,
      });
      await fc.assert(
        fc.asyncProperty(fc.integer({ min: -3, max: 400 }), async (page) => {
          if (page === 0) {
            const message = await service.query({
              kind: 'legends_list',
              payload: { kind: EMPTY_KIND, page },
            }) as unknown as { kind: string; value: Record<string, unknown> };
            expect(message.kind).toBe('legends_list');
            expect(message.value).toEqual({
              kind: EMPTY_KIND,
              page: 0,
              pageSize: 50,
              totalEntries: 0,
              totalPages: 0,
              truncated: false,
              entries: [],
            });
            return;
          }
          await expectServiceError(
            service.query({ kind: 'legends_list', payload: { kind: EMPTY_KIND, page } }),
            LEGENDS_PAGE_OUT_OF_RANGE,
          );
        }),
        {
          seed: 20261222,
          numRuns: 120,
          examples: [[0], [1], [4], [99], [400], [-3]],
        },
      );
    } finally {
      service.close();
    }
  });

  it('keeps non-integer pages off the empty-kind fast path and routes them to legendsList (fast-check property)', { timeout: 60_000 }, async () => {
    const service = await emptyArtifactKindService('m8-service-empty-kind-fraction');
    try {
      const queryNow = (service as unknown as {
        queryNow(query: unknown): M8EngineQueryResult;
      }).queryNow.bind(service);
      fc.assert(
        fc.property(
          fc.oneof(
            fc.double({ noNaN: false, noDefaultInfinity: false }),
            fc.constant(NaN),
            fc.constant(Infinity),
            fc.constant(-Infinity),
            fc.constant(-0.5),
            fc.constant(1.5),
          ).filter((page) => !Number.isInteger(page)),
          (page) => {
            let thrown: unknown;
            try {
              queryNow({ kind: 'legends_list', payload: { kind: EMPTY_KIND, page } });
            } catch (error) {
              thrown = error;
            }
            expect(thrown).toBeInstanceOf(LegendsError);
            expect((thrown as LegendsError).code).toBe(LEGENDS_PAGE_OUT_OF_RANGE);
          },
        ),
        { seed: 20261222, numRuns: 80 },
      );
    } finally {
      service.close();
    }
  });

  it('rejects empty-kind pages above and below 0 while preserving page 0 and non-empty kind behavior', { timeout: 120_000 }, async () => {
    const service = await emptyArtifactKindService('m8-service-empty-kind-regression');
    try {
      const pageZero = await service.query({
        kind: 'legends_list',
        payload: { kind: EMPTY_KIND, page: 0 },
      });
      expect(pageZero).toEqual({
        kind: 'legends_list',
        value: {
          kind: EMPTY_KIND,
          page: 0,
          pageSize: 50,
          totalEntries: 0,
          totalPages: 0,
          truncated: false,
          entries: [],
        },
      });
      for (const page of [1, 3, 4, 99, -1]) {
        await expectServiceError(
          service.query({ kind: 'legends_list', payload: { kind: EMPTY_KIND, page } }),
          LEGENDS_PAGE_OUT_OF_RANGE,
        );
      }
      const nonEmpty = await service.query({
        kind: 'legends_list',
        payload: { kind: 'person', page: 0 },
      }) as unknown as {
        value: {
          kind: string;
          page: number;
          pageSize: number;
          totalEntries: number;
          totalPages: number;
          truncated: boolean;
          entries: { entryId: string }[];
        };
      };
      expect(nonEmpty.value.kind).toBe('person');
      expect(nonEmpty.value.page).toBe(0);
      expect(nonEmpty.value.pageSize).toBe(50);
      expect(nonEmpty.value.totalEntries).toBeGreaterThan(50);
      expect(nonEmpty.value.totalPages).toBe(Math.ceil(nonEmpty.value.totalEntries / 50));
      expect(nonEmpty.value.truncated).toBe(false);
      expect(nonEmpty.value.entries.length).toBe(50);
      await expectServiceError(
        service.query({ kind: 'legends_list', payload: { kind: 'person', page: 99 } }),
        LEGENDS_PAGE_OUT_OF_RANGE,
      );
      // The protocol schema (m8Protocol.ts:153 `page: z.number().int()`) rejects
      // non-integer pages before the worker branch; queryNow covers the branch itself.
      for (const page of [2.5, NaN, Infinity]) {
        await expectServiceError(
          service.query({ kind: 'legends_list', payload: { kind: EMPTY_KIND, page } }),
          'INVALID_QUERY',
        );
      }
    } finally {
      service.close();
    }
  });
});

const PREHISTORY_PROP_SEED_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_'.split('');
type HistoricalStartTier = Exclude<(typeof M8_HISTORICAL_START_MONTHS)[number], 0>;
const HISTORICAL_MENU_TIERS = M8_HISTORICAL_START_MONTHS.filter(
  (months): months is HistoricalStartTier => months > 0,
);
let syntheticDbCounter = 0;

function syntheticNextMonthArchive(state: M8WorldState): M8ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
      headRevision: state.revision,
      terminalSettlement: null,
      deliveryReceipt: null,
    }])) as unknown as M8ArchiveBudgetContext['contractFactsById'],
    budget: {
      monthIndex,
      targetMonthStatus: 'next',
      unclassifiedLegacyEvents: 0,
      emissions: [],
      activeContractIdsAtMonthEntry: state.contracts
        .map((contract) => contract.contractId)
        .sort(compareStableIds),
      ledgerEntryCount: 0,
      retainedLedgerSuffixCount: state.economy.ledger
        .filter((entry) => entry.monthIndex >= monthIndex - 1)
        .length,
    },
  };
}

type SyntheticPrehistoryMode =
  | { readonly kind: 'prehistory' }
  | { readonly kind: 'unknown-prefix'; readonly prefix: string }
  | { readonly kind: 'split'; readonly splitPercent: number };

interface SyntheticPrehistoryStartMonth {
  readonly state: M8WorldState;
  readonly prehistoryCommandId: string;
  readonly monthlyCommandId: string;
}

/**
 * Compact schema-valid historical-start fixture at start month N: one real
 * prehistory-prefixed month advanced on a `new` world, then relabelled to
 * `historical:<N>` at month N with every current-month event stamped by the
 * month-N advance command id. Used to generate the otherwise hours-long
 * 120/180/240 start-month tiers; the real 60-month prehistory loop is covered
 * end-to-end by the `m8-campaign-1` regression below.
 */
function syntheticPrehistoryStartMonth(
  seed: string,
  months: HistoricalStartTier,
  mode: SyntheticPrehistoryMode = { kind: 'prehistory' },
): SyntheticPrehistoryStartMonth {
  const base = createM8World({ seed, registry: REGISTRY });
  const outcome = advanceM8Month({
    state: base,
    archive: syntheticNextMonthArchive(base),
    interruptionPolicy: 'none',
    commandPrefix: 'm8-prehistory',
  });
  if (outcome.result.status !== 'applied') {
    throw new Error(`synthetic prehistory month was not applied: ${outcome.result.status}`);
  }
  const origin = `historical:${months}` as const;
  const worldId = deriveM8WorldId({ contentHash: base.content.hash, seed: base.seed, origin });
  const controllerId = deriveM8ControllerId(worldId, base.seed);
  const oldPrehistoryId = m8PrehistoryAdvanceCommandId(base.worldId, 1);
  const prehistoryCommandId = m8PrehistoryAdvanceCommandId(worldId, months);
  const monthlyCommandId = deriveStableId('cmd', `m8-month|${worldId}|${months}`);
  const unknownCommandId = mode.kind === 'unknown-prefix'
    ? deriveStableId('cmd', `${mode.prefix}|${worldId}|${months}`)
    : null;
  if (unknownCommandId !== null
    && (unknownCommandId === prehistoryCommandId || unknownCommandId === monthlyCommandId)) {
    throw new Error('generated unknown prefix collides with a recognized monthly command id');
  }
  const prehistoryMonthEvents = outcome.result.events;
  const splitIndex = mode.kind === 'split'
    ? Math.min(
      prehistoryMonthEvents.length - 1,
      Math.max(1, Math.floor((prehistoryMonthEvents.length * mode.splitPercent) / 100)),
    )
    : prehistoryMonthEvents.length;
  let eventIndex = -1;
  const events = outcome.state.events.map((raw) => {
    const event = raw as unknown as {
      readonly monthIndex: number;
      readonly type: string;
      readonly eventFormatVersion?: number;
      readonly payload?: Record<string, unknown>;
    };
    if (event.monthIndex === 1) {
      eventIndex += 1;
      const commandExecutionId = mode.kind === 'unknown-prefix'
        ? unknownCommandId!
        : mode.kind === 'split'
          ? (eventIndex < splitIndex ? monthlyCommandId : prehistoryCommandId)
          : prehistoryCommandId;
      return { ...(raw as object), monthIndex: months, commandExecutionId } as unknown as M8WorldState['events'][number];
    }
    if (event.type === 'world_upgraded' && event.eventFormatVersion === 8) {
      return {
        ...(raw as object),
        payload: { ...(event.payload ?? {}), targetOrigin: origin },
      } as unknown as M8WorldState['events'][number];
    }
    return raw;
  });
  const currentCommandIds = mode.kind === 'unknown-prefix'
    ? [unknownCommandId!]
    : mode.kind === 'split'
      ? [monthlyCommandId, prehistoryCommandId].sort(compareStableIds)
      : [prehistoryCommandId];
  const commandLogId = mode.kind === 'unknown-prefix'
    ? unknownCommandId!
    : mode.kind === 'split'
      ? monthlyCommandId
      : prehistoryCommandId;
  const syntheticState = {
    ...outcome.state,
    origin,
    worldId,
    controllerId,
    clock: { ...outcome.state.clock, monthIndex: months },
    commandLog: outcome.state.commandLog.map((entry) => entry.commandId === oldPrehistoryId
      ? { ...entry, commandId: commandLogId }
      : entry),
    currentMonthCommandExecutionIds: currentCommandIds,
    events,
  } as unknown as M8WorldState;
  const parsed = SCHEMA.safeParse(syntheticState);
  if (!parsed.success) {
    throw new Error(`synthetic historical start state is invalid: ${parsed.error.issues.slice(0, 4)
      .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`).join('; ')}`);
  }
  return { state: syntheticState, prehistoryCommandId, monthlyCommandId };
}

async function serviceOnSyntheticState(state: M8WorldState): Promise<M8EngineService> {
  const store = openM8SaveStore({
    indexedDB: new IDBFactory(),
    dbName: `m8-service-synthetic-${(syntheticDbCounter += 1)}`,
    now: () => 1_000,
  });
  await store.save(state, state.events, REGISTRY, {
    worldId: state.worldId,
    branchId: 'main',
    expectedPreviousRevision: null,
  });
  const service = new M8EngineService({ store, registry: REGISTRY, now: () => 1_000 });
  await service.load(state.worldId, 'main');
  return service;
}

async function selectOtherLiving(
  service: M8EngineService,
  state: M8WorldState,
  commandId: string,
  candidateIndex = 0,
): Promise<{ targetId: string; result: unknown }> {
  const loaded = await service.load(state.worldId, 'main');
  const controlled = loaded.politics.controlledCharacterId;
  const candidates = loaded.characters.filter((character) => character.status === 'living'
    && String(character.characterId) !== String(controlled));
  if (candidates.length === 0) throw new Error('no living non-controlled candidate character');
  const target = candidates[candidateIndex % candidates.length]!;
  const result = await service.handle({
    type: 'command',
    command: {
      kind: 'select_start_character',
      commandId,
      actorId: 'player',
      characterId: String(target.characterId),
    } as unknown as M8NonAdvanceCommand,
  });
  return { targetId: String(target.characterId), result };
}

describe('M8 engine worker service: prehistory monthly advance source classification (C8-FIX)', () => {
  const seedArb = fc.string({
    minLength: 1,
    maxLength: 20,
    unit: fc.constantFrom(...PREHISTORY_PROP_SEED_CHARS),
  });
  const suffixArb = fc.string({
    minLength: 0,
    maxLength: 16,
    unit: fc.constantFrom(...PREHISTORY_PROP_SEED_CHARS),
  });

  it('accepts select_start_character at the start month for generated seeds and menu tiers (fast-check property)', { timeout: 240_000 }, async () => {
    const selectionCase = fc.record({
      seed: seedArb,
      months: fc.constantFrom(...HISTORICAL_MENU_TIERS),
      candidateIndex: fc.nat({ max: 10_000 }),
      commandId: suffixArb.map((suffix) => `cmd-select-prop-${suffix}`),
    });
    await fc.assert(
      fc.asyncProperty(selectionCase, async ({ seed, months, candidateIndex, commandId }) => {
        const synthetic = syntheticPrehistoryStartMonth(seed, months);
        const startMonthEvents = synthetic.state.events.filter((event) => event.monthIndex === months);
        expect(startMonthEvents.length).toBeGreaterThan(0);
        for (const event of startMonthEvents) {
          expect((event as unknown as { commandExecutionId: string }).commandExecutionId)
            .toBe(synthetic.prehistoryCommandId);
        }
        expect(synthetic.prehistoryCommandId).not.toBe(synthetic.monthlyCommandId);
        const service = await serviceOnSyntheticState(synthetic.state);
        try {
          const { targetId, result } = await selectOtherLiving(service, synthetic.state, commandId, candidateIndex);
          expect(result).toMatchObject({
            status: 'applied',
            commandId,
            revision: synthetic.state.revision + 1,
            duplicate: false,
          });
          const after = await service.load(synthetic.state.worldId, 'main');
          expect(after.clock.monthIndex).toBe(months);
          expect(after.revision).toBe(synthetic.state.revision + 1);
          expect(after.politics.controlledCharacterId).toBe(targetId);
        } finally {
          service.close();
        }
      }),
      {
        seed: 20261223,
        numRuns: 12,
        examples: HISTORICAL_MENU_TIERS.map((months, index) => [{
          seed: `m8-c8-tier-${months}`,
          months,
          candidateIndex: index,
          commandId: `cmd-select-tier-${months}`,
        }]),
      },
    );
  });

  it('still rejects unknown advance ids and duplicate advance sources with MONTH_EVENT_BUDGET_EXCEEDED (fast-check property)', { timeout: 240_000 }, async () => {
    const unknownCase = fc.record({
      seed: seedArb,
      months: fc.constantFrom(...HISTORICAL_MENU_TIERS),
      prefix: fc.string({
        minLength: 1,
        maxLength: 16,
        unit: fc.constantFrom(...PREHISTORY_PROP_SEED_CHARS),
      }).filter((prefix) => prefix !== 'm8-month' && prefix !== 'm8-prehistory'),
    });
    await fc.assert(
      fc.asyncProperty(unknownCase, async ({ seed, months, prefix }) => {
        const synthetic = syntheticPrehistoryStartMonth(seed, months, { kind: 'unknown-prefix', prefix });
        const service = await serviceOnSyntheticState(synthetic.state);
        try {
          const { result } = await selectOtherLiving(service, synthetic.state, 'cmd-select-unknown-prefix');
          expect(result).toMatchObject({ status: 'rejected', code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
        } finally {
          service.close();
        }
      }),
      {
        seed: 20261223,
        numRuns: 6,
        examples: [[{ seed: 'm8-c8-unknown', months: 60, prefix: 'm8-monthly' }]],
      },
    );

    const splitCase = fc.record({
      seed: seedArb,
      months: fc.constantFrom(...HISTORICAL_MENU_TIERS),
      splitPercent: fc.integer({ min: 5, max: 95 }),
    });
    await fc.assert(
      fc.asyncProperty(splitCase, async ({ seed, months, splitPercent }) => {
        const synthetic = syntheticPrehistoryStartMonth(seed, months, { kind: 'split', splitPercent });
        const service = await serviceOnSyntheticState(synthetic.state);
        try {
          const { result } = await selectOtherLiving(service, synthetic.state, 'cmd-select-split-source');
          expect(result).toMatchObject({ status: 'rejected', code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
        } finally {
          service.close();
        }
      }),
      {
        seed: 20261223,
        numRuns: 6,
        examples: [[{ seed: 'm8-c8-split', months: 60, splitPercent: 50 }]],
      },
    );
  });

  it('keeps normal new-world month progression working for generated seeds (fast-check property)', { timeout: 180_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(seedArb, async (seed) => {
        const { service } = serviceOn(new IDBFactory(), `m8-service-new-world-${(syntheticDbCounter += 1)}`);
        try {
          const created = await createdState(await service.handle({
            type: 'create',
            seed,
            historicalStartMonths: 0,
            commandId: 'cmd-create-new-world-prop',
          }));
          expect(created.origin).toBe('new');
          expect(created.clock.monthIndex).toBe(0);
          expect(created.revision).toBe(0);
          const actor = created.politics.controlledCharacterId;
          if (actor === null) throw new Error('fresh new world has no controlled character');
          const result = await service.handle({
            type: 'advance',
            command: {
              commandId: 'cmd-advance-new-world-prop',
              actorId: actor,
              expectedRevision: 0,
              kind: 'advance',
              payload: { months: 1, interruptionPolicy: 'none' },
            } as unknown as M8AdvanceCommand,
          });
          expect(result).toMatchObject({ status: 'applied', revision: 1, duplicate: false });
          const after = await service.load(created.worldId, 'main');
          expect(after.clock.monthIndex).toBe(1);
          expect(after.revision).toBe(1);
        } finally {
          service.close();
        }
      }),
      { seed: 20261223, numRuns: 5 },
    );
  });

  it('accepts select_start_character at the 60-month historical start and advances on (m8-campaign-1 regression)', { timeout: 300_000 }, async () => {
    const { service } = serviceOn(new IDBFactory(), 'm8-service-prehistory-c8-fix-regression');
    try {
      const created = await createdState(await service.handle({
        type: 'create',
        seed: 'm8-campaign-1',
        historicalStartMonths: 60,
        commandId: 'cmd-create-m8-c8-fix',
      }));
      expect(created.origin).toBe('historical:60');
      expect(created.clock.monthIndex).toBe(60);
      expect(created.revision).toBe(60);
      const prehistoryCommandId = m8PrehistoryAdvanceCommandId(created.worldId, 60);
      const monthlyCommandId = deriveStableId('cmd', `m8-month|${created.worldId}|60`);
      expect(prehistoryCommandId).not.toBe(monthlyCommandId);
      const startMonthEvents = created.events.filter((event) => event.monthIndex === 60);
      expect(startMonthEvents.length).toBeGreaterThan(0);
      for (const event of startMonthEvents) {
        expect((event as unknown as { commandExecutionId: string }).commandExecutionId)
          .toBe(prehistoryCommandId);
      }

      const controlled = created.politics.controlledCharacterId;
      const target = created.characters.find((character) => character.status === 'living'
        && String(character.characterId) !== String(controlled));
      if (!target) throw new Error('60-month historical start world has no other living character');
      const selectCommandId = 'cmd-select-m8-c8-fix';
      const selected = await service.handle({
        type: 'command',
        command: {
          kind: 'select_start_character',
          commandId: selectCommandId,
          actorId: 'player',
          characterId: String(target.characterId),
        } as unknown as M8NonAdvanceCommand,
      });
      expect(selected).toMatchObject({
        status: 'applied',
        commandId: selectCommandId,
        revision: 61,
        duplicate: false,
      });
      const afterSelect = await service.load(created.worldId, 'main');
      expect(afterSelect.clock.monthIndex).toBe(60);
      expect(afterSelect.revision).toBe(61);
      expect(afterSelect.politics.controlledCharacterId).toBe(target.characterId);
      expect(afterSelect.events.filter((event) =>
        (event as unknown as { type: string }).type === 'historical_start_selected')).toHaveLength(1);
      const startMonthCommandIds = new Set(afterSelect.events
        .filter((event) => event.monthIndex === 60)
        .map((event) => (event as unknown as { commandExecutionId: string | null }).commandExecutionId));
      expect(startMonthCommandIds).toEqual(new Set([prehistoryCommandId, selectCommandId]));

      const actorAfterSelect = afterSelect.politics.controlledCharacterId;
      if (actorAfterSelect === null) throw new Error('controlled character vanished after selection');
      const advanceFirst = await service.handle({
        type: 'advance',
        command: {
          commandId: 'cmd-advance-m8-c8-fix-1',
          actorId: actorAfterSelect,
          expectedRevision: 61,
          kind: 'advance',
          payload: { months: 1, interruptionPolicy: 'none' },
        } as unknown as M8AdvanceCommand,
      });
      expect(advanceFirst).toMatchObject({ status: 'applied', revision: 62, duplicate: false });
      const afterFirstAdvance = await service.load(created.worldId, 'main');
      expect(afterFirstAdvance.clock.monthIndex).toBe(61);
      expect(afterFirstAdvance.revision).toBe(62);
      const month61Events = afterFirstAdvance.events.filter((event) => event.monthIndex === 61);
      expect(month61Events.length).toBeGreaterThan(0);
      const month61CommandId = deriveStableId('cmd', `m8-month|${created.worldId}|61`);
      for (const event of month61Events) {
        expect((event as unknown as { commandExecutionId: string }).commandExecutionId).toBe(month61CommandId);
      }
      const actorMonth61 = afterFirstAdvance.politics.controlledCharacterId;
      if (actorMonth61 === null) throw new Error('controlled character vanished after first advance');
      const advanceSecond = await service.handle({
        type: 'advance',
        command: {
          commandId: 'cmd-advance-m8-c8-fix-2',
          actorId: actorMonth61,
          expectedRevision: 62,
          kind: 'advance',
          payload: { months: 1, interruptionPolicy: 'none' },
        } as unknown as M8AdvanceCommand,
      });
      expect(advanceSecond).toMatchObject({ status: 'applied', revision: 63, duplicate: false });
    } finally {
      service.close();
    }
  });
});
