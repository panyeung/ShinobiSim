import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  M9_PACKAGE_FORMAT,
  M9_PACKAGE_FORMAT_VERSION,
  encodeM9ModPackage,
  validateM9ModPackage,
  type M9ModCapability,
  type M9ModMode,
  type M9ModPackageDraftInput,
} from '../../src/modding/m9Package';
import { buildM9ContentRegistry, type M9InstalledMod } from '../../src/modding/m9ModResolution';
import { createM8ContentRegistry } from '../../src/simulation/core/m8Content';
import { createM8World } from '../../src/simulation/core/m8WorldCreation';
import { createM9ContentRegistry, M9_STANDARD_SCENARIO_ID } from '../../src/simulation/core/m9Content';
import { hashM9WorldState } from '../../src/simulation/core/m9State';
import {
  M9_ENGINE_VERSION,
  M9_INDEXEDDB_MODS_STORE,
  M9_SCHEMA_VERSION,
  type M9WorldState,
} from '../../src/simulation/core/m9Types';
import { openM8SaveStore } from '../../src/persistence/m8Store';
import {
  openM9SaveStore,
  type M9BranchListItem,
  type M9BranchRecord,
  type M9ModExport,
  type M9ModRecord,
  type M9SaveOutcome,
  type M9SaveStore,
  type M9ScenarioListItem,
  type M9SnapshotSummary,
  type M9WorldListItem,
} from '../../src/persistence/m9Store';
import { M9EngineService, M9ServiceError } from '../../src/workers/m9EngineService';
import {
  base64ToBytes,
  bytesToBase64,
  isM9CreateCancelled,
  type M9AdvanceCommand,
  type M9CreateWorldResult,
  type M9EngineQuery,
  type M9EngineQueryResult,
  type M9ExportResult,
  type M9ModListItem,
  type M9ValidateModResult,
  type M9WorkerOperation,
} from '../../src/workers/m9Protocol';

const M8_REGISTRY = createM8ContentRegistry();
const ENGINE_RANGE = '>=0.11.0 <0.12.0';

function serviceOn(factory: IDBFactory, now = () => 1_000): {
  service: M9EngineService;
  store: M9SaveStore;
} {
  const store = openM9SaveStore({ indexedDB: factory, now });
  return { service: new M9EngineService({ store, now }), store };
}

async function expectServiceError(promise: Promise<unknown>, code: string): Promise<M9ServiceError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(M9ServiceError);
    expect((error as M9ServiceError).code).toBe(code);
    return error as M9ServiceError;
  }
  throw new Error(`expected M9ServiceError(${code}) but the promise resolved`);
}

// ---------------------------------------------------------------------------
// M9 mod package fixtures (mirror tests/persistence/m9Mods.test.ts builders)
// ---------------------------------------------------------------------------

function toBase64(bytes: Uint8Array): string {
  return bytesToBase64(bytes);
}

function fromBase64(text: string): Uint8Array {
  return base64ToBytes(text);
}

interface DefSpec {
  readonly id: string;
  readonly kind: 'm9_trait' | 'm9_meter' | 'm9_scenario' | 'm9_rule';
  readonly data: Record<string, unknown>;
}

interface PackageSpec {
  readonly id: string;
  readonly version?: string;
  readonly mode: M9ModMode;
  readonly definitions: readonly DefSpec[];
  readonly dependencies?: readonly string[];
  readonly textMarker?: string;
}

function buildPackageBytes(spec: PackageSpec): Uint8Array {
  const version = spec.version ?? '1.0.0';
  const kinds = new Set(spec.definitions.map((definition) => definition.kind));
  const capabilities: M9ModCapability[] = [];
  if (kinds.has('m9_rule')) capabilities.push('rules');
  if (kinds.has('m9_trait')) capabilities.push('traits');
  if (kinds.has('m9_meter')) capabilities.push('meters');
  if (kinds.has('m9_scenario')) capabilities.push('scenarios');
  const keys = new Set<string>([`${spec.id}:name.label`, `${spec.id}:description.label`]);
  for (const definition of spec.definitions) {
    if (typeof definition.data.labelKey === 'string') keys.add(definition.data.labelKey);
    if (typeof definition.data.descriptionKey === 'string') keys.add(definition.data.descriptionKey);
  }
  const draft = {
    format: M9_PACKAGE_FORMAT,
    formatVersion: M9_PACKAGE_FORMAT_VERSION,
    manifest: {
      id: spec.id,
      version,
      nameKey: `${spec.id}:name.label`,
      descriptionKey: `${spec.id}:description.label`,
      mode: spec.mode,
      compatibleEngineRange: ENGINE_RANGE,
      dependencies: (spec.dependencies ?? []).map((id) => ({ id, versionRange: '>=1.0.0 <2.0.0' })),
      conflicts: [],
      contentPackIds: [spec.id],
      capabilities,
      overrides: [],
    },
    content: {
      packs: [{
        id: spec.id,
        version,
        definitions: spec.definitions.map((definition) => ({
          id: definition.id,
          kind: definition.kind,
          version,
          data: definition.data as never,
        })),
      }],
    },
    text: [...keys].map((key) => ({
      locale: 'zh-CN' as const,
      key,
      value: `文本 ${key}${spec.textMarker === undefined ? '' : ` ${spec.textMarker}`}`,
    })),
  } satisfies Record<string, unknown>;
  return encodeM9ModPackage(draft as unknown as M9ModPackageDraftInput);
}

function scenarioPackage(
  id: string,
  options: { readonly dependencies?: readonly string[]; readonly version?: string; readonly textMarker?: string } = {},
): Uint8Array {
  const dependencies = [...(options.dependencies ?? [])].sort();
  const modIds = [...new Set([...dependencies, id])].sort();
  return buildPackageBytes({
    id,
    version: options.version ?? '1.0.0',
    mode: 'total-conversion',
    dependencies,
    definitions: [
      { id: `${id}:trait-base`, kind: 'm9_trait', data: { labelKey: `${id}:trait.label` } },
      {
        id: `${id}:meter-spirit`,
        kind: 'm9_meter',
        data: { labelKey: `${id}:meter.label`, min: 0, max: 10, initial: 3 },
      },
      {
        id: `${id}:scenario-main`,
        kind: 'm9_scenario',
        data: {
          labelKey: `${id}:scenario.label`,
          descriptionKey: `${id}:scenario.description`,
          modIds,
          baseRules: 'exclude',
        },
      },
    ],
    textMarker: options.textMarker,
  });
}

function traitPackage(id: string, textMarker = ''): Uint8Array {
  return buildPackageBytes({
    id,
    mode: 'content',
    definitions: [{
      id: `${id}:trait-base`,
      kind: 'm9_trait',
      data: { labelKey: `${id}:trait.label` },
    }],
    textMarker,
  });
}

/** A total-conversion package whose single unconditional rule fires once per living character per month. */
function ruleFirePackage(id = 'm9-rulefire'): Uint8Array {
  return buildPackageBytes({
    id,
    mode: 'total-conversion',
    definitions: [
      { id: `${id}:trait-a`, kind: 'm9_trait', data: { labelKey: `${id}:trait.label` } },
      {
        id: `${id}:scenario-main`,
        kind: 'm9_scenario',
        data: {
          labelKey: `${id}:rule.label`,
          descriptionKey: `${id}:rule.label`,
          modIds: [id],
          baseRules: 'exclude',
        },
      },
      {
        id: `${id}:rule-a`,
        kind: 'm9_rule',
        data: {
          labelKey: `${id}:rule.label`,
          trigger: { kind: 'monthly' },
          appliesTo: 'living_characters',
          capabilities: ['read:frozen', 'write:traits', 'emit:events'],
          conditions: [],
          choices: [{
            choiceId: 'act',
            weights: { needBP: 10_000, costBP: 0 },
            effects: [{ kind: 'trait.add', traitId: `${id}:trait-a` }],
          }],
          maxFiresPerWorld: 1_000,
        },
      },
    ],
  });
}

async function rawGetAll(factory: IDBFactory, storeName: string): Promise<unknown[]> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open('shinobi-chronicles-m9', 1);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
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
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open('shinobi-chronicles-m9', 1);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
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

async function rawDelete(factory: IDBFactory, storeName: string, key: string): Promise<void> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open('shinobi-chronicles-m9', 1);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([storeName], 'readwrite');
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

const ADVANCE_CMD = (actorId: string, expectedRevision: number, commandId: string, months = 1): M9AdvanceCommand => ({
  commandId,
  actorId,
  expectedRevision,
  kind: 'advance',
  payload: { months, interruptionPolicy: 'none' },
}) as M9AdvanceCommand;

describe('M9 engine service: standard world lifecycle and the 11 queries', () => {
  it('runs create/save/listStored/load/export/importPortable on a standard world and keeps all 11 queries read-only', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const { service, store } = serviceOn(factory);
    const created = (await service.handle({ type: 'create', seed: 'm9-worker-standard' })) as M9WorldState;
    expect(created.schemaVersion).toBe(M9_SCHEMA_VERSION);
    expect(created.engineVersion).toBe(M9_ENGINE_VERSION);
    expect(created.origin).toBe('new');
    expect(created.clock.monthIndex).toBe(0);
    expect(created.rules).toEqual({
      traitIdsByCharacterId: {},
      metersByCharacterId: {},
      ruleFireCounts: {},
    });

    const saved = (await service.handle({ type: 'save' })) as M9SaveOutcome;
    expect(saved.worldId).toBe(created.worldId);
    expect(saved.branchId).toBe('main');
    expect(saved.worldKey).toBe(`${created.worldId}#main`);
    expect(saved.revision).toBe(created.revision);
    expect(saved.checkpointCreated).toBe(false);

    const stored = (await service.handle({ type: 'listStored' })) as M9WorldListItem[];
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      worldKey: `${created.worldId}#main`,
      worldId: created.worldId,
      branchId: 'main',
      revision: created.revision,
      monthIndex: 0,
      compatibility: 'current',
    });

    const loaded = (await service.handle({
      type: 'load',
      worldId: created.worldId,
      branchId: 'main',
    })) as M9WorldState;
    expect(hashM9WorldState(loaded)).toBe(hashM9WorldState(created));

    // All 11 queries through the worker op.
    const queries: M9EngineQuery[] = [
      { kind: 'list_ruins' },
      { kind: 'list_artifacts' },
      { kind: 'list_creatures' },
      { kind: 'list_pacts' },
      { kind: 'list_realms' },
      { kind: 'list_breakthroughs' },
      { kind: 'legends_overview' },
      { kind: 'legends_list', payload: { kind: 'person', page: 0 } },
      { kind: 'rules_overview' },
      { kind: 'character_rules', payload: { characterId: created.politics.controlledCharacterId! } },
      { kind: 'character_rules', payload: { characterId: 'character_000000' } },
    ];
    const results = new Map<string, M9EngineQueryResult>();
    for (const query of queries) {
      const result = await service.handle({ type: 'query', query }) as M9EngineQueryResult;
      expect(result.kind, query.kind).toBe(query.kind);
      results.set(`${query.kind}#${results.size}`, result);
    }
    expect(detectKind(results.get('list_ruins#0') as { value: unknown })).toBe('array');
    expect(detectKind(results.get('list_artifacts#1') as { value: unknown })).toBe('array');
    expect(detectKind(results.get('list_creatures#2') as { value: unknown })).toBe('array');
    expect(detectKind(results.get('list_pacts#3') as { value: unknown })).toBe('array');
    expect(detectKind(results.get('list_realms#4') as { value: unknown })).toBe('array');
    expect(detectKind(results.get('list_breakthroughs#5') as { value: unknown })).toBe('object');
    expect((results.get('legends_overview#6') as { value: unknown }).value).toMatchObject({
      seed: 'm9-worker-standard',
      monthIndex: 0,
    });
    const page = (results.get('legends_list#7') as { value: unknown }).value as {
      kind: string;
      page: number;
      totalEntries: number;
      entries: readonly { entryId: string }[];
    };
    expect(page.kind).toBe('person');
    expect(page.page).toBe(0);
    expect(page.totalEntries).toBeGreaterThan(0);
    expect(page.entries.length).toBeGreaterThan(0);

    const overview = (results.get('rules_overview#8') as { value: unknown }).value as {
      scenarioId: string;
      scenarioLabelKey: string;
      baseRules: string;
      modClosure: readonly string[];
      ruleCount: number;
      traitDefinitionCount: number;
      meterDefinitionCount: number;
      firesThisMonth: number;
      fireCounts: readonly unknown[];
      activeTraits: readonly string[];
      historyGap: unknown;
    };
    expect(overview).toEqual({
      scenarioId: M9_STANDARD_SCENARIO_ID,
      scenarioLabelKey: 'm9.scenarios.standard.label',
      baseRules: 'include',
      modClosure: [],
      ruleCount: 0,
      traitDefinitionCount: 0,
      meterDefinitionCount: 0,
      firesThisMonth: 0,
      fireCounts: [],
      activeTraits: [],
      historyGap: null,
    });
    expect((results.get('character_rules#9') as { value: unknown }).value).toEqual({ traits: [], meters: [] });
    expect((results.get('character_rules#10') as { value: unknown }).value).toEqual({
      error: 'CHARACTER_NOT_FOUND',
      characterId: 'character_000000',
    });

    // legends_entry with a real page entry id from the legends_list result.
    const entryQuery: M9EngineQuery = {
      kind: 'legends_entry',
      payload: { entryId: page.entries[0]!.entryId },
    };
    const entryResult = await service.handle({ type: 'query', query: entryQuery }) as {
      kind: string;
      value: { entry: { entryId: string }; eventRefs: readonly unknown[] };
    };
    expect(entryResult.kind).toBe('legends_entry');
    expect(entryResult.value.entry.entryId).toBe(page.entries[0]!.entryId);
    expect(Array.isArray(entryResult.value.eventRefs)).toBe(true);

    // Queries are read-only: the reloaded state hashes identically.
    const afterQueries = (await service.handle({
      type: 'load',
      worldId: created.worldId,
      branchId: 'main',
    })) as M9WorldState;
    expect(hashM9WorldState(afterQueries)).toBe(hashM9WorldState(created));

    // Export (gzip or plain) and import into a fresh partition round-trips the state.
    const exported = (await service.handle({
      type: 'export',
      worldId: created.worldId,
      branchId: 'main',
    })) as M9ExportResult;
    expect(exported.fileName).toMatch(/\.shinobi\.gz$/u);
    expect(['gzip', 'none']).toContain(exported.encoding);
    expect(exported.sha256).toMatch(/^sha256:[0-9a-f]{64}$/u);
    expect(exported.byteLength).toBe(fromBase64(exported.base64).byteLength);
    expect(exported.base64.length).toBeGreaterThan(0);

    const freshFactory = new IDBFactory();
    const fresh = serviceOn(freshFactory);
    const imported = (await fresh.service.handle({
      type: 'importPortable',
      base64: exported.base64,
    })) as M9WorldState;
    expect(imported.worldId).toBe(created.worldId);
    expect(hashM9WorldState(imported)).toBe(hashM9WorldState(created));
    await expectServiceError(
      fresh.service.handle({ type: 'importPortable', base64: exported.base64 }),
      'WORLD_ALREADY_EXISTS',
    );
    await expectServiceError(
      fresh.service.handle({ type: 'importPortable', base64: '***' }),
      'INVALID_REQUEST',
    );
    await expectServiceError(
      fresh.service.handle({
        type: 'importPortable',
        base64: toBase64(new TextEncoder().encode('not a portable archive')),
      }),
      'IMPORT_INVALID_JSON',
    );
    fresh.store.close();
    store.close();
  });
});

function detectKind(value: { readonly value: unknown }): 'array' | 'object' {
  return Array.isArray(value.value) ? 'array' : 'object';
}

describe('M9 engine service: create, command, advance, cancel', () => {
  it('runs advance and command with progress, rejects stale revisions and cancels historical creation', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const { service, store } = serviceOn(factory);
    const created = (await service.handle({ type: 'create', seed: 'm9-worker-advance' })) as M9WorldState;
    const actor = created.politics.controlledCharacterId!;

    const progress: { completedMonths: number; totalMonths: number; revision: number; monthIndex: number }[] = [];
    const firstAdvance = await service.handle(
      { type: 'advance', command: ADVANCE_CMD(actor, created.revision, 'cmd-m9-adv-1') },
      (entry) => {
        progress.push(entry);
      },
    ) as { status: string; revision?: number; duplicate?: boolean };
    expect(firstAdvance.status).toBe('applied');
    expect(firstAdvance.duplicate).toBe(false);
    expect(progress).toHaveLength(1);
    expect(progress[0]).toMatchObject({ completedMonths: 1, totalMonths: 1, revision: 1, monthIndex: 1 });

    const secondAdvance = await service.handle({
      type: 'command',
      command: ADVANCE_CMD(actor, 1, 'cmd-m9-adv-2'),
    }) as { status: string; revision?: number };
    expect(secondAdvance.status).toBe('applied');
    expect(secondAdvance.revision).toBe(2);

    const multiProgress: { completedMonths: number; totalMonths: number }[] = [];
    const multiAdvance = await service.handle(
      { type: 'advance', command: ADVANCE_CMD(actor, 2, 'cmd-m9-adv-3', 2) },
      (entry) => {
        multiProgress.push(entry);
      },
    ) as { status: string; revision?: number };
    expect(multiAdvance.status).toBe('applied');
    expect(multiAdvance.revision).toBe(4);
    expect(multiProgress).toEqual([
      expect.objectContaining({ completedMonths: 1, totalMonths: 2 }),
      expect.objectContaining({ completedMonths: 2, totalMonths: 2 }),
    ]);

    const stale = await service.handle({
      type: 'advance',
      command: ADVANCE_CMD(actor, 0, 'cmd-m9-adv-stale'),
    }) as { status: string; code?: string };
    expect(stale.status).toBe('rejected');
    expect(stale.code).toBe('STALE_REVISION');

    const cancelled = await service.handle({ type: 'cancel', commandId: 'cmd-m9-never' });
    expect(cancelled).toBe(true);

    const reloaded = (await service.handle({
      type: 'load',
      worldId: created.worldId,
      branchId: 'main',
    })) as M9WorldState;
    expect(reloaded.clock.monthIndex).toBe(4);
    expect(reloaded.revision).toBe(4);

    // Historical creation is cancellable; a pre-cancelled create returns the cancelled envelope and writes nothing.
    const histFactory = new IDBFactory();
    const hist = serviceOn(histFactory);
    expect(hist.service.cancel('cmd-m9-create-cancel')).toBe(true);
    const cancelledCreate = await hist.service.handle({
      type: 'create',
      seed: 'm9-worker-hist',
      historicalStartMonths: 60,
      commandId: 'cmd-m9-create-cancel',
    }) as M9CreateWorldResult;
    expect(isM9CreateCancelled(cancelledCreate)).toBe(true);
    expect(cancelledCreate).toEqual({ status: 'cancelled', monthsCompleted: 0, totalMonths: 60 });
    expect(await hist.service.handle({ type: 'listStored' })).toEqual([]);

    await expectServiceError(hist.service.create('m9-worker-hist-bad', undefined, 30 as never), 'INVALID_HISTORICAL_START');
    await expectServiceError(
      hist.service.handle({ type: 'create', seed: 'm9-worker-hist-bad', historicalStartMonths: 30 } as unknown as M9WorkerOperation),
      'INVALID_REQUEST',
    );
    await expectServiceError(
      hist.service.handle({ type: 'query', query: { kind: 'list_nations' } } as unknown as M9WorkerOperation),
      'INVALID_REQUEST',
    );
    hist.store.close();
    store.close();
  });

  it('runs a 60-month historical prehistory with per-month progress and saves the resulting world', { timeout: 180_000 }, async () => {
    const factory = new IDBFactory();
    const { service, store } = serviceOn(factory);
    const progress: { completedMonths: number; totalMonths: number; monthIndex: number }[] = [];
    const state = (await service.handle(
      { type: 'create', seed: 'm9-worker-hist-60', historicalStartMonths: 60, commandId: 'cmd-m9-hist-create' },
      (entry) => {
        progress.push(entry);
      },
    )) as M9WorldState;
    expect(state.origin).toBe('historical:60');
    expect(state.clock.monthIndex).toBe(60);
    expect(progress).toHaveLength(60);
    expect(progress[0]).toMatchObject({ completedMonths: 1, totalMonths: 60, monthIndex: 1 });
    expect(progress[59]).toMatchObject({ completedMonths: 60, totalMonths: 60, monthIndex: 60 });

    const stored = (await service.handle({ type: 'listStored' })) as M9WorldListItem[];
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ worldKey: `${state.worldId}#main`, monthIndex: 60 });
    const loaded = (await service.handle({
      type: 'load',
      worldId: state.worldId,
      branchId: 'main',
    })) as M9WorldState;
    expect(hashM9WorldState(loaded)).toBe(hashM9WorldState(state));
    store.close();
  });

  it('runs snapshot and branch operations with explicit worldId + branchId scope', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const { service, store } = serviceOn(factory);
    const created = (await service.handle({ type: 'create', seed: 'm9-worker-branches' })) as M9WorldState;
    const worldId = created.worldId;

    const snapshot = (await service.handle({
      type: 'createSnapshot',
      worldId,
      branchId: 'main',
      label: '检查点一',
    })) as M9SnapshotSummary;
    expect(snapshot).toMatchObject({
      worldKey: `${worldId}#main`,
      worldId,
      branchId: 'main',
      label: '检查点一',
      revision: created.revision,
      monthIndex: 0,
    });
    expect(snapshot.snapshotId.length).toBeGreaterThan(0);
    expect(snapshot.stateChecksum).toMatch(/^sha256:[0-9a-f]{64}$/u);

    const snapshots = (await service.handle({
      type: 'listSnapshots',
      worldId,
      branchId: 'main',
    })) as M9SnapshotSummary[];
    expect(snapshots.map((entry) => entry.snapshotId)).toEqual([snapshot.snapshotId]);

    const restored = (await service.handle({
      type: 'restoreSnapshot',
      worldId,
      branchId: 'main',
      snapshotId: snapshot.snapshotId,
      label: '回滚分支',
    })) as M9BranchRecord;
    expect(restored.label).toBe('回滚分支');
    expect(restored.parentBranchId).toBe('main');
    expect(restored.forkRevision).toBe(0);
    expect(restored.branchId).not.toBe('main');
    const restoredState = (await service.handle({
      type: 'load',
      worldId,
      branchId: restored.branchId,
    })) as M9WorldState;
    expect(hashM9WorldState(restoredState)).toBe(hashM9WorldState(created));

    const alpha = (await service.handle({
      type: 'createBranch',
      worldId,
      branchId: 'main',
      label: 'Alpha',
      from: 'head',
    })) as M9BranchRecord;
    expect(alpha.label).toBe('Alpha');
    expect(alpha.parentBranchId).toBe('main');
    expect(alpha.branchId).not.toBe('main');

    const branches = (await service.handle({ type: 'listBranches', worldId })) as M9BranchListItem[];
    expect(branches.map((entry) => entry.branchId).sort())
      .toEqual(['main', restored.branchId, alpha.branchId].sort());

    const renamed = (await service.handle({
      type: 'renameBranch',
      worldId,
      branchId: alpha.branchId,
      label: 'Alpha 2',
    })) as M9BranchRecord;
    expect(renamed.branchId).toBe(alpha.branchId);
    expect(renamed.label).toBe('Alpha 2');

    const beta = (await service.handle({
      type: 'createBranch',
      worldId,
      branchId: alpha.branchId,
      label: 'Beta',
      from: 'head',
    })) as M9BranchRecord;
    expect(beta.parentBranchId).toBe(alpha.branchId);
    await expectServiceError(
      service.handle({ type: 'deleteBranch', worldId, branchId: alpha.branchId }),
      'BRANCH_HAS_CHILDREN',
    );

    expect(await service.handle({
      type: 'deleteSnapshot',
      worldId,
      branchId: 'main',
      snapshotId: snapshot.snapshotId,
    })).toBe(true);
    expect(await service.handle({ type: 'listSnapshots', worldId, branchId: 'main' })).toEqual([]);

    expect(await service.handle({ type: 'deleteBranch', worldId, branchId: beta.branchId })).toBe(true);
    expect(await service.handle({ type: 'deleteBranch', worldId, branchId: alpha.branchId })).toBe(true);
    const afterDelete = (await service.handle({ type: 'listBranches', worldId })) as M9BranchListItem[];
    expect(afterDelete.map((entry) => entry.branchId).sort()).toEqual(['main', restored.branchId].sort());

    await expectServiceError(
      service.handle({ type: 'deleteBranch', worldId, branchId: 'main' }),
      'BRANCH_CANNOT_DELETE_MAIN',
    );
    store.close();
  });
});

describe('M9 engine service: migrateStored', () => {
  it('migrates a stored M8 world and reports NOT_FOUND for an unknown source', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const source = createM8World({ seed: 'm9-worker-m8-source', registry: M8_REGISTRY });
    const m8Store = openM8SaveStore({ indexedDB: factory, now: () => 10 });
    await m8Store.save(source, source.events, M8_REGISTRY, {
      worldId: source.worldId,
      branchId: 'main',
      expectedPreviousRevision: null,
    });
    m8Store.close();

    const { service, store } = serviceOn(factory);
    const migrated = (await service.handle({
      type: 'migrateStored',
      sourceWorldId: source.worldId,
    })) as M9WorldState;
    expect(migrated.schemaVersion).toBe(M9_SCHEMA_VERSION);
    expect(migrated.engineVersion).toBe(M9_ENGINE_VERSION);
    expect(migrated.origin.startsWith('migrated:')).toBe(true);
    expect(migrated.rules).toEqual({
      traitIdsByCharacterId: {},
      metersByCharacterId: {},
      ruleFireCounts: {},
    });
    expect(migrated.content.packs.some((pack) => pack.id === 'shinobi-m9')).toBe(true);

    const stored = (await service.handle({ type: 'listStored' })) as M9WorldListItem[];
    expect(stored.map((entry) => entry.worldId)).toContain(migrated.worldId);
    const loaded = (await service.handle({
      type: 'load',
      worldId: migrated.worldId,
      branchId: 'main',
    })) as M9WorldState;
    expect(hashM9WorldState(loaded)).toBe(hashM9WorldState(migrated));

    await expectServiceError(
      service.handle({ type: 'migrateStored', sourceWorldId: 'world_missing_source' }),
      'NOT_FOUND',
    );
    store.close();
  });
});

describe('M9 engine service: mod manager operations (7 new ops)', () => {
  it('validates, installs, lists, exports and lists scenarios without writing on validation or failure', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const { service, store } = serviceOn(factory);
    const bytes = scenarioPackage('m9-fixture-cultivation');
    const base64 = toBase64(bytes);

    // validateMod: positive result + deterministic + does not write m9Mods.
    const validated = (await service.handle({ type: 'validateMod', base64 })) as M9ValidateModResult;
    expect(validated.ok).toBe(true);
    if (!validated.ok) throw new Error('expected valid fixture package');
    expect(validated.manifest.id).toBe('m9-fixture-cultivation');
    expect(validated.packageHash).toMatch(/^[0-9a-f]{64}$/u);
    expect(validated.contentHash).toMatch(/^sha256:[0-9a-f]{64}$/u);
    expect(validated.closure).toEqual(['m9-fixture-cultivation']);
    expect(validated.dependencyOrder).toEqual(['m9-fixture-cultivation']);
    expect(validated.sanitizedCount).toBe(0);
    expect(validated.warnings).toEqual([]);
    expect(await service.handle({ type: 'validateMod', base64 })).toEqual(validated);
    expect(await service.handle({ type: 'listMods' })).toEqual([]);
    expect(await rawGetAll(factory, M9_INDEXEDDB_MODS_STORE)).toEqual([]);

    // validateMod: closed MOD_* codes as { ok: false, code, message }.
    const notJson = toBase64(new TextEncoder().encode('not json'));
    const invalidJson = (await service.handle({ type: 'validateMod', base64: notJson })) as M9ValidateModResult;
    expect(invalidJson).toMatchObject({ ok: false, code: 'MOD_INVALID_JSON' });
    const emptyDoc = (await service.handle({
      type: 'validateMod',
      base64: toBase64(new TextEncoder().encode('{"format":"shinobi-mod","formatVersion":1}')),
    })) as M9ValidateModResult;
    expect(emptyDoc).toMatchObject({ ok: false, code: 'MOD_MANIFEST_INVALID' });
    const doc = JSON.parse(fromBase64BytesText(base64)) as {
      format: string;
      manifest: { compatibleEngineRange: string };
      content: { packs: { id: string }[] };
    };
    const unsupported = structuredClone(doc);
    unsupported.format = 'bogus';
    const unsupportedResult = (await service.handle({
      type: 'validateMod',
      base64: toBase64(new TextEncoder().encode(JSON.stringify(unsupported))),
    })) as M9ValidateModResult;
    expect(unsupportedResult).toMatchObject({ ok: false, code: 'MOD_UNSUPPORTED_FORMAT' });
    const incompatible = structuredClone(doc);
    incompatible.manifest.compatibleEngineRange = '>=0.10.0 <0.11.0';
    const incompatibleResult = (await service.handle({
      type: 'validateMod',
      base64: toBase64(new TextEncoder().encode(JSON.stringify(incompatible))),
    })) as M9ValidateModResult;
    expect(incompatibleResult).toMatchObject({ ok: false, code: 'MOD_INCOMPATIBLE_ENGINE' });
    const packMismatch = structuredClone(doc);
    packMismatch.content.packs[0]!.id = 'other-pack';
    const packMismatchResult = (await service.handle({
      type: 'validateMod',
      base64: toBase64(new TextEncoder().encode(JSON.stringify(packMismatch))),
    })) as M9ValidateModResult;
    expect(packMismatchResult).toMatchObject({ ok: false, code: 'MOD_PACK_ID_MISMATCH' });
    expect(await service.handle({ type: 'listMods' })).toEqual([]);

    // installMod: writes the record, is idempotent for the same packageHash.
    const installed = (await service.handle({
      type: 'installMod',
      base64,
      fileName: 'm9-fixture-cultivation.shinobi-mod.json',
    })) as M9ModRecord;
    expect(installed.modId).toBe('m9-fixture-cultivation');
    expect(installed.version).toBe('1.0.0');
    expect(installed.mode).toBe('total-conversion');
    expect(installed.packageHash).toBe(validated.packageHash);
    expect(installed.contentHash).toBe(validated.contentHash);
    expect(installed.packageByteLength).toBe(bytes.byteLength);
    expect(installed.packageBytesBase64).toBe(base64);
    expect(installed.enabled).toBe(true);
    expect(installed.installedAtEpochMs).toBe(1_000);
    expect(installed.fileName).toBe('m9-fixture-cultivation.shinobi-mod.json');
    const reinstall = (await service.handle({
      type: 'installMod',
      base64,
    })) as M9ModRecord;
    expect(reinstall.packageHash).toBe(installed.packageHash);
    expect(reinstall.installedAtEpochMs).toBe(installed.installedAtEpochMs);

    // listMods: §8.2 projection, sorted by modId, without the raw package bytes.
    const mods = (await service.handle({ type: 'listMods' })) as M9ModListItem[];
    expect(mods).toHaveLength(1);
    expect(Object.keys(mods[0]!).sort()).toEqual([
      'contentHash', 'enabled', 'fileName', 'installedAtEpochMs', 'manifest',
      'modId', 'mode', 'packageByteLength', 'packageHash', 'version',
    ]);
    expect(mods[0]).toMatchObject({
      modId: 'm9-fixture-cultivation',
      version: '1.0.0',
      mode: 'total-conversion',
      packageHash: installed.packageHash,
      packageByteLength: bytes.byteLength,
      contentHash: installed.contentHash,
      enabled: true,
      installedAtEpochMs: 1_000,
      fileName: 'm9-fixture-cultivation.shinobi-mod.json',
    });

    // listScenarios: standard first, then the fixture scenario.
    const scenarios = (await service.handle({ type: 'listScenarios' })) as M9ScenarioListItem[];
    expect(scenarios.map((entry) => entry.scenarioId)).toEqual([
      M9_STANDARD_SCENARIO_ID,
      'm9-fixture-cultivation:scenario-main',
    ]);
    expect(scenarios[0]).toEqual({
      scenarioId: M9_STANDARD_SCENARIO_ID,
      labelKey: 'm9.scenarios.standard.label',
      descriptionKey: 'm9.scenarios.standard.description',
      iconAssetPath: null,
      mode: 'standard',
      modIds: [],
      modClosureReady: true,
      baseRules: 'include',
    });
    expect(scenarios[1]).toEqual({
      scenarioId: 'm9-fixture-cultivation:scenario-main',
      labelKey: 'm9-fixture-cultivation:scenario.label',
      descriptionKey: 'm9-fixture-cultivation:scenario.description',
      iconAssetPath: null,
      mode: 'total-conversion',
      modIds: ['m9-fixture-cultivation'],
      modClosureReady: true,
      baseRules: 'exclude',
    });

    // exportMod: byte-identical to the imported package bytes.
    const exported = (await service.handle({
      type: 'exportMod',
      modId: 'm9-fixture-cultivation',
    })) as M9ModExport;
    expect(exported.fileName).toBe('m9-fixture-cultivation.shinobi-mod.json');
    expect(exported.base64).toBe(base64);
    expect(exported.byteLength).toBe(bytes.byteLength);
    expect(exported.sha256).toBe(bytesToHex(sha256(bytes)));
    expect(fromBase64(exported.base64)).toEqual(bytes);
    await expectServiceError(service.handle({ type: 'exportMod', modId: 'm9-missing' }), 'MOD_NOT_FOUND');
    await expectServiceError(service.handle({ type: 'removeMod', modId: 'm9-missing' }), 'MOD_NOT_FOUND');
    await expectServiceError(
      service.handle({ type: 'setModEnabled', modId: 'm9-missing', enabled: false }),
      'MOD_NOT_FOUND',
    );

    // Same id with a different packageHash -> MOD_ALREADY_INSTALLED, zero writes.
    await expectServiceError(
      service.handle({
        type: 'installMod',
        base64: toBase64(scenarioPackage('m9-fixture-cultivation', { version: '1.1.0' })),
      }),
      'MOD_ALREADY_INSTALLED',
    );
    // Invalid package -> MOD_* code, zero writes.
    await expectServiceError(
      service.handle({ type: 'installMod', base64: notJson }),
      'MOD_INVALID_JSON',
    );
    expect(((await service.handle({ type: 'listMods' })) as M9ModListItem[]).map((entry) => entry.modId))
      .toEqual(['m9-fixture-cultivation']);
    store.close();
  });

  it('creates custom scenario worlds, enforces modIds/scenario codes and the pin policy on load/import', { timeout: 180_000 }, async () => {
    const factory = new IDBFactory();
    const { service, store } = serviceOn(factory);
    const modId = 'm9-fixture-cultivation';
    const scenarioId = `${modId}:scenario-main`;
    const bytes = scenarioPackage(modId);
    const installed = (await service.handle({
      type: 'installMod',
      base64: toBase64(bytes),
      fileName: 'm9-fixture-cultivation.shinobi-mod.json',
    })) as M9ModRecord;

    const state = (await service.handle({
      type: 'create',
      seed: 'm9-worker-scenario',
      scenarioId,
      modIds: [modId],
    })) as M9WorldState;
    expect(state.schemaVersion).toBe(M9_SCHEMA_VERSION);
    expect(state.origin).toBe('scenario:m9-fixture-cultivation/scenario-main');
    expect(state.content.packs.some((pack) => pack.id === modId)).toBe(true);
    expect(state.content.hash).toBe(installed.contentHash);
    expect(state.rules).toEqual({
      traitIdsByCharacterId: {},
      metersByCharacterId: {},
      ruleFireCounts: {},
    });
    const loaded = await store.loadM9(state.worldId, 'main');
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      expect(loaded.header.scenarioId).toBe(scenarioId);
      expect(loaded.header.modClosure).toEqual([modId]);
      expect(hashM9WorldState(loaded.state)).toBe(hashM9WorldState(state));
    }

    // `create` scenario/modIds error codes.
    await expectServiceError(
      service.handle({ type: 'create', seed: 'm9-worker-bad-1', scenarioId, modIds: [] }),
      'SCENARIO_MODS_MISMATCH',
    );
    await expectServiceError(
      service.handle({
        type: 'create',
        seed: 'm9-worker-bad-2',
        scenarioId: M9_STANDARD_SCENARIO_ID,
        modIds: [modId],
      }),
      'SCENARIO_MODS_MISMATCH',
    );
    await expectServiceError(
      service.handle({ type: 'create', seed: 'm9-worker-bad-3', scenarioId: `${modId}:scenario-nope` }),
      'SCENARIO_NOT_FOUND',
    );
    await expectServiceError(
      service.handle({ type: 'create', seed: 'm9-worker-bad-4', scenarioId, historicalStartMonths: 60 }),
      'SCENARIO_HISTORICAL_UNSUPPORTED',
    );

    // The explicit standard scenario id still builds the standard world.
    const standard = (await service.handle({
      type: 'create',
      seed: 'm9-worker-standard-explicit',
      scenarioId: M9_STANDARD_SCENARIO_ID,
    })) as M9WorldState;
    expect(standard.origin).toBe('new');
    expect(standard.content.packs.some((pack) => pack.id === modId)).toBe(false);

    // Pin policy: removing or disabling a pinned mod is refused.
    await expectServiceError(service.handle({ type: 'removeMod', modId }), 'MOD_IN_USE');
    await expectServiceError(service.handle({ type: 'setModEnabled', modId, enabled: false }), 'MOD_IN_USE');

    // Export the scenario world; a fresh partition without the mod rejects the import with MOD_MISSING.
    const exported = (await service.handle({
      type: 'export',
      worldId: state.worldId,
      branchId: 'main',
    })) as M9ExportResult;
    const freshFactory = new IDBFactory();
    const fresh = serviceOn(freshFactory);
    await expectServiceError(
      fresh.service.handle({ type: 'importPortable', base64: exported.base64 }),
      'MOD_MISSING',
    );
    expect(await fresh.service.handle({ type: 'listStored' })).toEqual([]);
    await fresh.service.handle({ type: 'installMod', base64: toBase64(bytes) });
    const imported = (await fresh.service.handle({
      type: 'importPortable',
      base64: exported.base64,
    })) as M9WorldState;
    expect(imported.origin).toBe('scenario:m9-fixture-cultivation/scenario-main');
    expect(hashM9WorldState(imported)).toBe(hashM9WorldState(state));
    fresh.store.close();

    // Removing the m9Mods record makes the saved world unloadable with MOD_MISSING.
    await rawDelete(factory, M9_INDEXEDDB_MODS_STORE, modId);
    await expectServiceError(
      service.handle({ type: 'load', worldId: state.worldId, branchId: 'main' }),
      'MOD_MISSING',
    );
    store.close();
  });

  it('rejects a saved scenario world whose mod record was swapped to different content with MOD_MANIFEST_PIN_MISMATCH', { timeout: 180_000 }, async () => {
    const factory = new IDBFactory();
    const { service, store } = serviceOn(factory, () => 6_000);
    const modId = 'm9-fixture-cultivation';
    const scenarioId = `${modId}:scenario-main`;
    const bytes = scenarioPackage(modId);
    await service.handle({ type: 'installMod', base64: toBase64(bytes) });
    const state = (await service.handle({ type: 'create', seed: 'm9-pin-mismatch', scenarioId })) as M9WorldState;

    const changedBytes = buildPackageBytes({
      id: modId,
      version: '1.0.0',
      mode: 'total-conversion',
      definitions: [
        { id: `${modId}:trait-base`, kind: 'm9_trait', data: { labelKey: `${modId}:trait.label` } },
        { id: `${modId}:trait-extra`, kind: 'm9_trait', data: { labelKey: `${modId}:trait-extra.label` } },
        {
          id: `${modId}:scenario-main`,
          kind: 'm9_scenario',
          data: {
            labelKey: `${modId}:scenario.label`,
            descriptionKey: `${modId}:scenario.description`,
            modIds: [modId],
            baseRules: 'exclude',
          },
        },
      ],
    });
    const base = createM9ContentRegistry();
    const validatedChanged = validateM9ModPackage(changedBytes, {
      resolvableDefinitions: base.definitions().map((definition) => ({
        id: definition.id, kind: definition.kind, data: definition.data,
      })),
    });
    const installedChanged: M9InstalledMod[] = [{
      manifest: validatedChanged.manifest,
      content: validatedChanged.package.content,
    }];
    const builtChanged = buildM9ContentRegistry(base, installedChanged, [modId]);
    const oldRecord = (await store.listModRecords())[0]!;
    await rawPut(factory, M9_INDEXEDDB_MODS_STORE, {
      ...oldRecord,
      manifest: validatedChanged.manifest,
      packageHash: validatedChanged.packageHash,
      packageBytesBase64: toBase64(changedBytes),
      packageByteLength: changedBytes.byteLength,
      contentHash: builtChanged.manifestHash,
    });
    await expectServiceError(
      service.handle({ type: 'load', worldId: state.worldId, branchId: 'main' }),
      'MOD_MANIFEST_PIN_MISMATCH',
    );
    store.close();
  });

  it('marks scenarios whose dependency closure is disabled as modClosureReady:false with a reasonCode', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const { service, store } = serviceOn(factory);
    await service.handle({ type: 'installMod', base64: toBase64(traitPackage('m9-dep-a')) });
    await service.handle({
      type: 'installMod',
      base64: toBase64(scenarioPackage('m9-mod-b', { dependencies: ['m9-dep-a'] })),
    });
    const ready = (await service.handle({ type: 'listScenarios' })) as M9ScenarioListItem[];
    const scenario = ready.find((entry) => entry.scenarioId === 'm9-mod-b:scenario-main');
    expect(scenario).toMatchObject({
      scenarioId: 'm9-mod-b:scenario-main',
      modIds: ['m9-dep-a', 'm9-mod-b'],
      modClosureReady: true,
    });

    const disabled = (await service.handle({
      type: 'setModEnabled',
      modId: 'm9-dep-a',
      enabled: false,
    })) as M9ModRecord;
    expect(disabled.enabled).toBe(false);
    const notReady = (await service.handle({ type: 'listScenarios' })) as M9ScenarioListItem[];
    const blocked = notReady.find((entry) => entry.scenarioId === 'm9-mod-b:scenario-main');
    expect(blocked?.modClosureReady).toBe(false);
    expect(typeof blocked?.reasonCode).toBe('string');
    expect(blocked?.reasonCode).toBe('MOD_DEPENDENCY_MISSING');

    const reenabled = (await service.handle({
      type: 'setModEnabled',
      modId: 'm9-dep-a',
      enabled: true,
    })) as M9ModRecord;
    expect(reenabled.enabled).toBe(true);
    const back = (await service.handle({ type: 'listScenarios' })) as M9ScenarioListItem[];
    expect(back.find((entry) => entry.scenarioId === 'm9-mod-b:scenario-main')?.modClosureReady).toBe(true);

    // An unpinned mod can be removed; the removal is visible to listMods and listScenarios.
    expect(await service.handle({ type: 'removeMod', modId: 'm9-dep-a' })).toBe(true);
    const afterRemove = (await service.handle({ type: 'listMods' })) as M9ModListItem[];
    expect(afterRemove.map((entry) => entry.modId)).toEqual(['m9-mod-b']);
    // Re-enabling is not needed; disabling the remaining unpinned mod succeeds.
    const disabledB = (await service.handle({
      type: 'setModEnabled',
      modId: 'm9-mod-b',
      enabled: false,
    })) as M9ModRecord;
    expect(disabledB.enabled).toBe(false);
    store.close();
  });

  it('passes RULE_* month failure codes through the advance result atomically (RULE_FIRE_LIMIT)', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const { service, store } = serviceOn(factory);
    await service.handle({ type: 'installMod', base64: toBase64(ruleFirePackage()) });
    const state = (await service.handle({
      type: 'create',
      seed: 'm9-worker-rulefire',
      scenarioId: 'm9-rulefire:scenario-main',
    })) as M9WorldState;
    const actor = state.politics.controlledCharacterId!;
    const result = await service.handle({
      type: 'advance',
      command: ADVANCE_CMD(actor, state.revision, 'cmd-m9-rulefire'),
    }) as { status: string; code?: string };
    expect(result.status).toBe('rejected');
    expect(result.code).toBe('RULE_FIRE_LIMIT');
    const loaded = (await service.handle({
      type: 'load',
      worldId: state.worldId,
      branchId: 'main',
    })) as M9WorldState;
    expect(loaded.revision).toBe(state.revision);
    expect(loaded.clock.monthIndex).toBe(0);
    expect(hashM9WorldState(loaded)).toBe(hashM9WorldState(state));
    store.close();
  });

  it('exportMod round-trips bytes for generated package text markers (I-36)', { timeout: 180_000 }, async () => {
    await fc.assert(fc.asyncProperty(fc.stringMatching(/^[a-z0-9 -]{1,24}$/), async (marker) => {
      const factory = new IDBFactory();
      const { service, store } = serviceOn(factory);
      try {
        const bytes = scenarioPackage('m9-prop-mod', { textMarker: marker });
        const base64 = toBase64(bytes);
        const validated = (await service.handle({ type: 'validateMod', base64 })) as M9ValidateModResult;
        expect(validated.ok).toBe(true);
        if (!validated.ok) return;
        const installed = (await service.handle({ type: 'installMod', base64 })) as M9ModRecord;
        expect(installed.packageHash).toBe(validated.packageHash);
        expect(installed.packageByteLength).toBe(bytes.byteLength);
        const exported = (await service.handle({ type: 'exportMod', modId: 'm9-prop-mod' })) as M9ModExport;
        expect(exported.base64).toBe(base64);
        expect(exported.byteLength).toBe(bytes.byteLength);
        expect(exported.sha256).toBe(bytesToHex(sha256(bytes)));
        expect(fromBase64(exported.base64)).toEqual(bytes);
      } finally {
        store.close();
      }
    }));
  });
});

function fromBase64BytesText(text: string): string {
  return new TextDecoder().decode(fromBase64(text));
}
