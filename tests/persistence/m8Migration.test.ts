import { readFileSync } from 'node:fs';

import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { createM8ContentRegistry, m8Content } from '../../src/simulation/core/m8Content';
import { createM7ContentRegistry, m7Content } from '../../src/simulation/core/m7Content';
import { createM4Registry, m4Content } from '../../src/simulation/core/m4Content';
import { createM1Registry, createM3MapRegistry } from '../../src/simulation/core/registry';
import { createM7World } from '../../src/simulation/core/m7WorldCreation';
import { createM7WorldStateSchema } from '../../src/simulation/core/m7State';
import {
  createM8WorldStateSchema,
  deriveM8ControllerId,
  deriveM8WorldId,
  hashM8WorldState,
} from '../../src/simulation/core/m8State';
import { createM8World } from '../../src/simulation/core/m8WorldCreation';
import { advanceM7Month, type M7ArchiveBudgetContext } from '../../src/simulation/core/m7Engine';
import { compareStableIds, deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';
import { HASH_VERSION, canonicalJson, hashCanonical } from '../../src/simulation/core/hash';
import { createWorld } from '../../src/simulation/core/state';
import { M5_OFFICE_PROVINCE_BY_ID } from '../../src/simulation/core/m5State';
import { parseM7PortableArchive } from '../../src/persistence/m7Archive';
import { openM7SaveStore } from '../../src/persistence/m7Store';
import { parseM3PortableArchive } from '../../src/persistence/archive';
import { validateM0Archive } from '../../src/persistence/legacyM0';
import { validateM1Archive } from '../../src/persistence/legacyM1';
import { parseM4PortableArchive } from '../../src/persistence/m4Archive';
import { parseM5PortableArchive } from '../../src/persistence/m5Archive';
import { parseM6PortableArchive } from '../../src/persistence/m6Archive';
import { normalizeM2Source } from '../../src/persistence/m3Source';
import {
  M8ArchiveError,
  computeM8MigrationId,
  computeM8SourceHistoryDigest,
  createM8PortableArchive,
  createM8PortableHistoryV7,
  decodeM8PortableArchive,
  encodeM8PortableArchive,
  parseM8PortableArchive,
  validateM8ArchiveState,
  validateM8DurableHeaderV7,
  validateM8PortableHistoryV7,
  type M8PortableArchive,
  type M8PortableArchiveBranch,
  type M8PortableHistoryV7,
  type M8WorldUpgradedEvent,
} from '../../src/persistence/m8Archive';
import {
  M8MigrationConflictError,
  M8StoreError,
  openM8SaveStore,
} from '../../src/persistence/m8Store';
import {
  migrateM0ArchiveToM8,
  migrateM1ArchiveToM8,
  migrateM2SourceToM8,
  migrateM3PortableWorldToM8,
  migrateM3WorldToM8,
  migrateM4PortableWorldToM8,
  migrateM4WorldToM8,
  migrateM5PortableWorldToM8,
  migrateM5WorldToM8,
  migrateM6PortableWorldToM8,
  migrateM6WorldToM8,
  migrateM7PortableWorldToM8,
  migrateM7WorldToM8,
  type M8MigrationResult,
} from '../../src/persistence/m8Migration';

const REGISTRY = createM8ContentRegistry();
const M7_REGISTRY = createM7ContentRegistry();
const M4_REGISTRY = createM4Registry();
const M8_SCHEMA = createM8WorldStateSchema();
const M7_SCHEMA = createM7WorldStateSchema(m7Content(M7_REGISTRY));
const M5_OPTIONS = { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID };
const M6_OPTIONS = { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID };
const M8_DB = 'shinobi-chronicles-m8';
const M7_DB = 'shinobi-chronicles-m7';
const M8_ALL_STORES = ['m8Worlds', 'm8Checkpoints', 'm8Quarantine', 'm8Snapshots', 'm8Branches'] as const;
const M7_ALL_STORES = ['m7Worlds', 'm7Checkpoints', 'm7Quarantine'] as const;
const MAIN_BRANCH: M8PortableArchiveBranch = {
  branchId: 'main',
  label: '主线',
  parentBranchId: null,
  forkRevision: null,
};
const CHANGED_KEYS = new Set([
  'schemaVersion', 'engineVersion', 'worldId', 'controllerId', 'origin', 'content',
  'events', 'eventSequence', 'worldUpgradedSequence', 'diagnostics', 'currentMonthEventCount',
]);

function fixtureText(name: string): string {
  return readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');
}

function preservedProjection(state: unknown): Record<string, unknown> {
  const clone = structuredClone(state) as Record<string, unknown>;
  for (const key of CHANGED_KEYS) delete clone[key];
  return clone;
}

function issueText(issues: readonly { readonly path: readonly PropertyKey[]; readonly message: string }[]): string {
  return issues.map((issue) => `${issue.path.map(String).join('.')}: ${issue.message}`).join('; ');
}

function v8Markers(events: readonly unknown[]): Array<Record<string, unknown>> {
  return events.filter((event) => {
    if (typeof event !== 'object' || event === null) return false;
    const view = event as Record<string, unknown>;
    return view.type === 'world_upgraded' && view.eventFormatVersion === 8;
  }) as Array<Record<string, unknown>>;
}

function assertM8MigrationInvariants(
  migration: M8MigrationResult,
  sourceEvents?: readonly unknown[],
): void {
  const parsedState = M8_SCHEMA.safeParse(migration.state);
  if (!parsedState.success) throw new Error(`invalid M8 state: ${issueText(parsedState.error.issues)}`);
  const header = validateM8DurableHeaderV7(migration.header);
  const history = validateM8PortableHistoryV7(migration.history, { header });
  expect(validateM8ArchiveState(parsedState.data, history).worldId).toBe(migration.state.worldId);

  expect(header.formatVersion).toBe(7);
  expect(header.engineVersion).toBe('0.10.0');
  expect(header.schemaVersion).toBe(10);
  expect(header.contentVersion).toBe('shinobi-m8@1.0.0');
  expect(header.branchId).toBe('main');
  expect(header.parentBranchId).toBeNull();
  expect(header.forkRevision).toBeNull();
  expect(header.checksum).toBe(migration.header.checksum);
  expect(history.formatVersion).toBe(7);
  expect(migration.state.schemaVersion).toBe(10);
  expect(migration.state.engineVersion).toBe('0.10.0');
  expect(migration.state.origin).toBe(`migrated:${migration.migrationId}`);
  expect(migration.state.origin).toBe(header.origin);
  expect(migration.state.worldId).toBe(deriveM8WorldId({
    contentHash: migration.state.content.hash,
    seed: migration.state.seed,
    origin: migration.state.origin,
  }));
  expect(migration.state.controllerId).toBe(deriveM8ControllerId(migration.state.worldId, migration.state.seed));

  const historyMarkers = v8Markers(history.events);
  expect(historyMarkers).toHaveLength(1);
  const stateMarkers = v8Markers(migration.state.events);
  expect(stateMarkers).toHaveLength(1);
  const marker = historyMarkers[0]!;
  expect(marker).toEqual(migration.marker as unknown as Record<string, unknown>);
  expect(marker.id).toBe(history.worldUpgradedEventId);
  expect(marker.sequence).toBe(history.worldUpgradedSequence);
  expect(marker.sequence).toBe(migration.state.worldUpgradedSequence);
  expect(marker.eventFormatVersion).toBe(8);
  expect(marker.budgetClass).toBe('migration');
  expect(marker.commandExecutionId).toBeNull();
  const payload = marker.payload as Record<string, unknown>;
  expect(payload.sourceEngineVersion).toBe('0.9.0');
  expect(payload.sourceSchemaVersion).toBe(9);
  expect(payload.targetEngineVersion).toBe('0.10.0');
  expect(payload.targetSchemaVersion).toBe(10);
  expect(payload.targetOrigin).toBe(migration.state.origin);
  expect(payload.targetContentVersion).toBe('shinobi-m8@1.0.0');
  expect(payload.targetContentHash).toBe(migration.state.content.hash);
  expect(payload.migrationId).toBe(migration.migrationId);
  expect(migration.marker.payload.migrationId).toBe(migration.migrationId);
  expect(migration.marker.type).toBe('world_upgraded');

  const markerIndex = history.worldUpgradedSequence - history.archiveFloorSequence;
  expect(history.events[markerIndex]).toEqual(marker);
  for (let index = 0; index < history.events.length; index += 1) {
    const format = (history.events[index] as { readonly eventFormatVersion?: number }).eventFormatVersion;
    if (history.events[index]!.sequence < history.worldUpgradedSequence) expect(format).not.toBe(8);
    else expect(format).toBe(8);
  }
  const prefix = history.events.slice(0, markerIndex);
  expect(computeM8SourceHistoryDigest(
    history.sourceArchiveFloorSequence,
    history.sourceLegacyEventsUnavailable,
    prefix,
  )).toBe(migration.sourceHistoryDigest);
  expect(payload.sourceHistoryDigest).toBe(migration.sourceHistoryDigest);
  expect(computeM8MigrationId(
    history.sourceWorldId,
    history.sourceArchiveFloorSequence,
    history.sourceLegacyEventsUnavailable,
    migration.sourceHistoryDigest,
    migration.state.content.hash,
  )).toBe(migration.migrationId);
  expect(history.migrationId).toBe(migration.migrationId);

  const migrationEvents = history.events.filter((event) =>
    (event as { readonly budgetClass?: string }).budgetClass === 'migration');
  expect(migrationEvents.length).toBeLessThanOrEqual(56);
  expect(migrationEvents.length).toBeGreaterThanOrEqual(1);

  expect(migration.state.eventSequence).toBe(history.headSequence);
  expect(migration.state.events.length).toBeLessThanOrEqual(2119);
  expect(migration.state.events).toEqual(history.events.slice(-migration.state.events.length));

  if (sourceEvents !== undefined) {
    expect(history.events.slice(0, sourceEvents.length)).toEqual(sourceEvents);
    expect(canonicalJson(history.events.slice(0, sourceEvents.length))).toBe(canonicalJson(sourceEvents));
  }
}

function buildM8History(state: ReturnType<typeof createM8World>): M8PortableHistoryV7 {
  const marker = state.events.find((event) =>
    event.sequence === state.worldUpgradedSequence
    && event.type === 'world_upgraded'
    && (event as { readonly eventFormatVersion?: number }).eventFormatVersion === 8) as unknown as {
      readonly id: string;
      readonly payload: {
        readonly sourceWorldId: string;
        readonly sourceArchiveFloorSequence: number;
        readonly sourceLegacyEventsUnavailable: number;
        readonly sourceHistoryDigest: string;
        readonly migrationId: string;
      };
    };
  if (!marker) throw new Error('missing v8 marker');
  return createM8PortableHistoryV7({
    formatVersion: 7,
    worldId: state.worldId,
    hashAlgorithm: HASH_VERSION,
    sourceWorldId: marker.payload.sourceWorldId,
    sourceArchiveFloorSequence: marker.payload.sourceArchiveFloorSequence,
    sourceLegacyEventsUnavailable: marker.payload.sourceLegacyEventsUnavailable,
    sourceHistoryDigest: marker.payload.sourceHistoryDigest,
    migrationId: marker.payload.migrationId,
    worldUpgradedEventId: marker.id,
    worldUpgradedSequence: state.worldUpgradedSequence,
    archiveFloorSequence: state.archiveFloorSequence,
    headSequence: state.eventSequence,
    legacyEventsUnavailable: state.legacyEventsUnavailable,
    contractFactsStartSequence: state.contractFactsStartSequence,
    events: state.events,
  });
}

function buildM8Archive(
  state: ReturnType<typeof createM8World>,
  branch: M8PortableArchiveBranch = MAIN_BRANCH,
  compression: 'gzip' | 'none' = 'none',
): M8PortableArchive {
  return createM8PortableArchive({
    state,
    objectiveHistory: buildM8History(state),
    branch,
    exportedAtEpochMs: 1_700_000_000_000,
    compression,
  });
}

function plainBytes(archive: M8PortableArchive): Uint8Array {
  return new TextEncoder().encode(JSON.stringify({ ...archive, compression: 'none' }));
}

async function openRaw(factory: IDBFactory, dbName: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(dbName);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

async function snapshotStores(
  factory: IDBFactory,
  dbName: string,
  storeNames: readonly string[],
): Promise<Record<string, unknown[]>> {
  const database = await openRaw(factory, dbName);
  try {
    return await new Promise<Record<string, unknown[]>>((resolve, reject) => {
      const transaction = database.transaction([...storeNames], 'readonly');
      const output: Record<string, unknown[]> = {};
      for (const storeName of storeNames) {
        const request = transaction.objectStore(storeName).getAll();
        request.onsuccess = () => { output[storeName] = request.result as unknown[]; };
        request.onerror = () => reject(request.error);
      }
      transaction.oncomplete = () => resolve(output);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

function snapshotM8(factory: IDBFactory): Promise<Record<string, unknown[]>> {
  return snapshotStores(factory, M8_DB, M8_ALL_STORES);
}

function snapshotM7(factory: IDBFactory): Promise<Record<string, unknown[]>> {
  return snapshotStores(factory, M7_DB, M7_ALL_STORES);
}

function failPutOnStore(factory: IDBFactory, targetStoreName: string, error: Error): IDBFactory {
  const wrapTransaction = (transaction: IDBTransaction): IDBTransaction =>
    new Proxy(transaction, {
      get(target, property) {
        if (property === 'objectStore') {
          return (name: string) => {
            const store = target.objectStore(name);
            if (name !== targetStoreName) return store;
            return new Proxy(store, {
              get(storeTarget, storeProperty) {
                if (storeProperty === 'put' || storeProperty === 'add') {
                  return () => { throw error; };
                }
                const value = Reflect.get(storeTarget, storeProperty, storeTarget) as unknown;
                return typeof value === 'function' ? value.bind(storeTarget) : value;
              },
            });
          };
        }
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  const wrapDatabase = (database: IDBDatabase): IDBDatabase =>
    new Proxy(database, {
      get(target, property) {
        if (property === 'transaction') {
          return (storeNames: string | string[], mode?: IDBTransactionMode) =>
            wrapTransaction(target.transaction(storeNames, mode));
        }
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  return {
    open(name: string, version?: number) {
      const request = factory.open(name, version);
      return new Proxy(request, {
        get(target, property) {
          if (property === 'result') return wrapDatabase(target.result);
          const value = Reflect.get(target, property, target) as unknown;
          return typeof value === 'function' ? value.bind(target) : value;
        },
        set(target, property, value) {
          return Reflect.set(target, property, value, target);
        },
      });
    },
  } as unknown as IDBFactory;
}

function contractFactsForM7(state: ReturnType<typeof createM7World>): Record<string, unknown> {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }]));
}

function nextM7Archive(state: ReturnType<typeof createM7World>): M7ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: contractFactsForM7(state) as M7ArchiveBudgetContext['contractFactsById'],
    budget: {
      monthIndex,
      targetMonthStatus: 'next',
      unclassifiedLegacyEvents: 0,
      emissions: [],
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId).sort(compareStableIds),
      ledgerEntryCount: 0,
      retainedLedgerSuffixCount: state.economy.ledger
        .filter((entry) => entry.monthIndex >= monthIndex - 1).length,
    },
  };
}

function advanceM7Once(state: ReturnType<typeof createM7World>): ReturnType<typeof createM7World> {
  const outcome = advanceM7Month({ state, archive: nextM7Archive(state), interruptionPolicy: 'none' });
  if (outcome.result.status !== 'applied') {
    throw new Error(`M7 month did not apply: ${JSON.stringify(outcome.result)}`);
  }
  return outcome.state;
}

function buildRichM7World(seed: string): ReturnType<typeof createM7World> {
  const state = createM7World({ seed, registry: M7_REGISTRY });
  state.sandbox = { settingsVersion: 1, lifespanScaleBp: 2_500 };
  const living = state.characters.filter((character) => character.status === 'living');
  const artifact = state.supernatural.artifacts[0]!;
  const recipient = living.find((character) => character.characterId !== artifact.holder.id)!.characterId;
  const fromRef = artifact.holder;
  artifact.holder = { kind: 'character', id: recipient };
  state.supernatural.ruins = state.supernatural.ruins.map((ruin) =>
    ruin.heldArtifactId === artifact.artifactId ? { ...ruin, heldArtifactId: null } : ruin);
  artifact.provenance = [...artifact.provenance, {
    monthIndex: state.clock.monthIndex,
    eventId: formatSequenceId('evt', state.eventSequence + 1) as never,
    kind: 'gifted',
    fromRef,
    toRef: { kind: 'character', id: recipient },
  }];
  const openRuin = (ruinId: string): void => {
    state.supernatural.ruins = state.supernatural.ruins.map((ruin) => ruin.ruinId === ruinId
      ? { ...ruin, status: 'open' as const, wardBroken: true }
      : ruin);
    state.supernatural.realms = state.supernatural.realms.map((realm) => realm.gateRuinId === ruinId
      ? { ...realm, status: 'open' as const }
      : realm);
  };
  const realm = state.supernatural.realms[0]!;
  openRuin(realm.gateRuinId);
  const visitor = living.find((character) =>
    character.characterId !== recipient
    && character.activeActivityId === null
    && !state.contracts.some((contract) => contract.status === 'accepted'
      && contract.recipientCharacterId === character.characterId)
    && character.locationId !== realm.realmLocationId)!.characterId;
  const target = state.supernatural.realms.find((entry) => entry.realmId === realm.realmId)!;
  target.visitorCharacterId = visitor;
  target.enteredMonthIndex = state.clock.monthIndex;
  target.monthsInside = 3;
  target.trapMonths = 1;
  target.trialPasses = 1;
  target.fails = 1;
  state.characters.find((character) => character.characterId === visitor)!.locationId = realm.realmLocationId;
  const parsed = M7_SCHEMA.safeParse(state);
  if (!parsed.success) throw new Error(`invalid M7 fixture: ${issueText(parsed.error.issues)}`);
  return state;
}

function frozenM4OfficeProvinces(): Readonly<Record<string, string>> {
  const content = m4Content(M4_REGISTRY);
  return Object.fromEntries(M4_REGISTRY.m3Map().offices.map((office) => {
    const provinceId = content.combatProvinceByOffice(office.officeId);
    if (provinceId === null) throw new Error(`Frozen M4 content lacks a province for ${office.officeId}`);
    return [office.officeId, provinceId] as const;
  }));
}

function reBindM1Fixture(raw: {
  [key: string]: unknown;
  state: {
    engineVersion: string;
    schemaVersion: number;
    content: unknown;
    seed: string;
    worldId: string;
    controllerId: string;
    [key: string]: unknown;
  };
}): Record<string, unknown> {
  const content = createM1Registry().manifest();
  const state = structuredClone(raw.state);
  state.content = content;
  state.worldId = deriveStableId('world', `${state.engineVersion}|${state.schemaVersion}|${content.hash}|${state.seed}`);
  state.controllerId = deriveStableId('player', `${state.engineVersion}|${state.worldId}|controller|${state.seed}`);
  const archive: Record<string, unknown> = { ...raw, contentManifestHash: content.hash, state };
  archive.checksum = hashCanonical(state);
  return archive;
}

async function expectStoreError(run: () => Promise<unknown>, code: string): Promise<M8StoreError> {
  let caught: unknown;
  try {
    await run();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(M8StoreError);
  const error = caught as M8StoreError;
  expect(error.code).toBe(code);
  return error;
}

async function expectArchiveError(run: () => Promise<unknown> | unknown, code: string): Promise<M8ArchiveError> {
  let caught: unknown;
  try {
    await run();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(M8ArchiveError);
  const error = caught as M8ArchiveError;
  expect(error.code).toBe(code);
  return error;
}

describe('M7 → M8 stored migration (M8-P-05, M8-T-11, M8-P-08)', () => {
  it('[M8-P-05] migrates a stored M7 world atomically into shinobi-chronicles-m8, preserves M7 slices byte-for-byte and keeps the source DB untouched', { timeout: 180_000 }, async () => {
    const factory = new IDBFactory();
    const source = createM7World({ seed: 'm8-m7-stored-source', registry: M7_REGISTRY });
    const sourceAdvanced = advanceM7Once(source);
    const m7Store = openM7SaveStore({ indexedDB: factory, now: () => 10 });
    await m7Store.save(source, source.events, M7_REGISTRY, { expectedPreviousRevision: null });
    await m7Store.save(sourceAdvanced, sourceAdvanced.events, M7_REGISTRY, {
      expectedPreviousRevision: source.revision,
    });
    m7Store.close();
    const m7Before = await snapshotM7(factory);

    const store = openM8SaveStore({ indexedDB: factory, now: () => 1_000 });
    const outcome = await store.migrateStored(source.worldId, REGISTRY);
    expect(outcome.alreadyMigrated).toBe(false);
    expect(outcome.sourceWorldId).toBe(source.worldId);
    expect(outcome.worldKey).toBe(`${outcome.worldId}#main`);
    expect(outcome.branchId).toBe('main');
    expect(outcome.state.schemaVersion).toBe(10);
    expect(outcome.state.engineVersion).toBe('0.10.0');
    expect(outcome.state.origin).toBe(`migrated:${outcome.migrationId}`);
    expect(outcome.migrationId).toBe(computeM8MigrationId(
      source.worldId,
      source.archiveFloorSequence,
      source.legacyEventsUnavailable,
      computeM8SourceHistoryDigest(source.archiveFloorSequence, source.legacyEventsUnavailable, sourceAdvanced.events),
      m8Content(REGISTRY).contentHash,
    ));
    expect(outcome.history.events).toHaveLength(sourceAdvanced.events.length + 1);
    expect(outcome.history.events.slice(0, sourceAdvanced.events.length)).toEqual(sourceAdvanced.events);
    expect(outcome.history.worldUpgradedSequence).toBe(sourceAdvanced.eventSequence + 1);
    expect(outcome.header.sourceWorldId).toBe(source.worldId);
    expect(outcome.header.migrationId).toBe(outcome.migrationId);
    assertM8MigrationInvariants(outcome, sourceAdvanced.events);

    const projectionBefore = preservedProjection(sourceAdvanced);
    const projectionAfter = preservedProjection(outcome.state);
    expect(canonicalJson(projectionAfter)).toBe(canonicalJson(projectionBefore));
    expect(canonicalJson(outcome.state.civics)).toBe(canonicalJson(sourceAdvanced.civics));
    expect(canonicalJson(outcome.state.supernatural)).toBe(canonicalJson(sourceAdvanced.supernatural));
    expect(outcome.state.supernatural.artifacts.some((artifact) => artifact.provenance.length >= 1)).toBe(true);

    const loaded = await store.loadM8(outcome.worldId, 'main', REGISTRY);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      expect(hashM8WorldState(loaded.state)).toBe(hashM8WorldState(outcome.state));
      expect(loaded.header.branchId).toBe('main');
      expect(loaded.header.parentBranchId).toBeNull();
      expect(loaded.header.forkRevision).toBeNull();
    }
    const branches = await store.listBranches(outcome.worldId);
    expect(branches).toHaveLength(1);
    expect(branches[0]).toMatchObject({
      worldKey: `${outcome.worldId}#main`,
      branchId: 'main',
      worldId: outcome.worldId,
      label: '主线',
      createdBy: 'migrated',
      parentBranchId: null,
      forkRevision: null,
    });
    expect(await snapshotM7(factory)).toEqual(m7Before);

    const m8BeforeSecond = await snapshotM8(factory);
    const second = await store.migrateStored(source.worldId, REGISTRY);
    expect(second.alreadyMigrated).toBe(true);
    expect(second.worldId).toBe(outcome.worldId);
    expect(second.migrationId).toBe(outcome.migrationId);
    expect(second.marker).toEqual(outcome.marker);
    expect(await snapshotM8(factory)).toEqual(m8BeforeSecond);

    // Changed source (same sourceWorldId, different history) conflicts without writes.
    const m7Writer = openM7SaveStore({ indexedDB: factory, now: () => 20 });
    const advancedAgain = advanceM7Once(sourceAdvanced);
    await m7Writer.save(advancedAgain, advancedAgain.events, M7_REGISTRY, {
      expectedPreviousRevision: sourceAdvanced.revision,
    });
    m7Writer.close();
    const m7AfterAdvance = await snapshotM7(factory);
    const m8BeforeConflict = await snapshotM8(factory);
    await expect(store.migrateStored(source.worldId, REGISTRY)).rejects.toBeInstanceOf(M8MigrationConflictError);
    expect(await snapshotM8(factory)).toEqual(m8BeforeConflict);
    expect(await snapshotM7(factory)).toEqual(m7AfterAdvance);

    // Unknown stored world rejects without writing.
    const beforeUnknown = await snapshotM8(factory);
    await expect(store.migrateStored('world_000000000000', REGISTRY)).rejects.toThrow(/No stored M7 world/);
    expect(await snapshotM8(factory)).toEqual(beforeUnknown);
    store.close();
  });

  it('[M8-P-05/I-22/I-28] preserves M7 civics, supernatural provenance and realm visitor fields byte-for-byte through the direct wrapper', () => {
    const source = buildRichM7World('m8-m7-visitor');
    const beforeState = canonicalJson(source);
    const beforeCivics = canonicalJson(source.civics);
    const beforeSupernatural = canonicalJson(source.supernatural);
    expect(source.supernatural.artifacts.some((artifact) =>
      artifact.holder.kind === 'character' && artifact.provenance.length >= 2)).toBe(true);
    expect(source.supernatural.realms.some((realm) => realm.visitorCharacterId !== null)).toBe(true);
    const first = migrateM7WorldToM8(source, source.events, { registry: REGISTRY });
    const second = migrateM7WorldToM8(source, source.events, { registry: REGISTRY });
    expect(canonicalJson(source)).toBe(beforeState);
    expect(canonicalJson(first.state.civics)).toBe(beforeCivics);
    expect(canonicalJson(first.state.supernatural)).toBe(beforeSupernatural);
    expect(canonicalJson(preservedProjection(first.state)))
      .toBe(canonicalJson(preservedProjection(source)));
    expect(hashM8WorldState(second.state)).toBe(hashM8WorldState(first.state));
    expect(second.migrationId).toBe(first.migrationId);
    expect(second.history.checksum).toBe(first.history.checksum);
    expect(second.header.checksum).toBe(first.header.checksum);
    assertM8MigrationInvariants(first, source.events);
    expect(first.history.events).toHaveLength(source.events.length + 1);
    expect(first.state.events).toHaveLength(source.events.length + 1);
  });
});

describe('M7 portable → M8 migration (M8-P-05, M8-P-06, M8-P-08)', () => {
  it('[M8-P-05] migrates the real m7-portable-archive.json through the frozen M7 reader deterministically with preserved slices and unique v8 marker', { timeout: 180_000 }, async () => {
    const text = fixtureText('m7-portable-archive.json');
    const frozenContents = parseM7PortableArchive(text, { content: m7Content(M7_REGISTRY) });
    const source = frozenContents.state;
    const sourceEvents = frozenContents.objectiveEvents;
    const first = migrateM7PortableWorldToM8(text, { registry: REGISTRY });
    const second = migrateM7PortableWorldToM8(text, { registry: REGISTRY });
    assertM8MigrationInvariants(first, sourceEvents);
    expect(hashM8WorldState(second.state)).toBe(hashM8WorldState(first.state));
    expect(second.history.events).toEqual(first.history.events);
    expect(first.history.events).toHaveLength(sourceEvents.length + 1);
    expect(first.state.events).toEqual(first.history.events.slice(-first.state.events.length));
    expect(first.header.sourceWorldId).toBe(source.worldId);
    expect(first.header.migrationId).toBe(first.migrationId);
    expect(canonicalJson(first.state.civics)).toBe(canonicalJson(source.civics));
    expect(canonicalJson(first.state.supernatural)).toBe(canonicalJson(source.supernatural));
    expect(canonicalJson(preservedProjection(first.state)))
      .toBe(canonicalJson(preservedProjection(source)));
    expect(first.state.archiveFloorSequence).toBe(source.archiveFloorSequence);
    expect(first.state.legacyEventsUnavailable).toBe(source.legacyEventsUnavailable);
    expect(first.state.contractFactsStartSequence).toBe(source.contractFactsStartSequence);
    expect(first.state.worldUpgradedSequence).toBe(source.eventSequence + 1);
    const marker = v8Markers(first.history.events)[0]!;
    expect(marker.sequence).toBe(source.eventSequence + 1);
    expect((marker.payload as Record<string, unknown>).sourceWorldId).toBe(source.worldId);

    const compat = JSON.parse(fixtureText('compat-expected.json')) as {
      fixtures: Record<string, { hashM8WorldState?: string }>;
    };
    const expected = compat.fixtures['m7-portable-archive.json']?.hashM8WorldState;
    if (expected !== undefined) {
      expect(hashM8WorldState(first.state)).toBe(expected);
    }
  });

  it('[M8-P-06/M8-P-14] imports legacy v1 and v2 portable files into main, isolates worlds, normalizes branch metadata and rejects failures with zero writes', { timeout: 400_000 }, async () => {
    const legacyText = fixtureText('m7-portable-archive.json');
    const legacyMigration = migrateM7PortableWorldToM8(legacyText, { registry: REGISTRY });

    const factory = new IDBFactory();
    const store = openM8SaveStore({ indexedDB: factory, now: () => 7_000 });

    // v1 legacy import: frozen M7 reader + M7→M8 migration, lands as main with createdBy migrated.
    const legacyOutcome = await store.importPortable(new TextEncoder().encode(legacyText), REGISTRY);
    expect(legacyOutcome.legacy).toBe(true);
    expect(legacyOutcome.createdBy).toBe('migrated');
    expect(legacyOutcome.worldId).toBe(legacyMigration.state.worldId);
    expect(legacyOutcome.worldKey).toBe(`${legacyMigration.state.worldId}#main`);
    const legacyLoaded = await store.loadM8(legacyMigration.state.worldId, 'main', REGISTRY);
    expect(legacyLoaded.status).toBe('loaded');
    if (legacyLoaded.status === 'loaded') {
      expect(hashM8WorldState(legacyLoaded.state)).toBe(hashM8WorldState(legacyMigration.state));
    }
    const legacyBranches = await store.listBranches(legacyMigration.state.worldId);
    expect(legacyBranches).toHaveLength(1);
    expect(legacyBranches[0]).toMatchObject({ branchId: 'main', createdBy: 'migrated', parentBranchId: null });

    const beforeReimport = await snapshotM8(factory);
    await expectStoreError(() => store.importPortable(new TextEncoder().encode(legacyText), REGISTRY), 'WORLD_ALREADY_EXISTS');
    expect(await snapshotM8(factory)).toEqual(beforeReimport);

    // v2 gzip import with derived branch metadata is normalized to main.
    const worldA = createM8World({ seed: 'm8-import-a', registry: REGISTRY });
    const archiveA = buildM8Archive(
      worldA,
      { branchId: 'branch_from_export', label: '支线甲', parentBranchId: 'main', forkRevision: 3 },
      'gzip',
    );
    const bytesA = await encodeM8PortableArchive(archiveA);
    expect(bytesA[0]).toBe(0x1f);
    expect(bytesA[1]).toBe(0x8b);
    const outcomeA = await store.importPortable(bytesA, REGISTRY);
    expect(outcomeA).toMatchObject({
      worldId: worldA.worldId,
      worldKey: `${worldA.worldId}#main`,
      branchId: 'main',
      createdBy: 'import',
      legacy: false,
      revision: worldA.revision,
      monthIndex: worldA.clock.monthIndex,
      checksum: hashCanonical(worldA),
    });
    const loadedA = await store.loadM8(worldA.worldId, 'main', REGISTRY);
    expect(loadedA.status).toBe('loaded');
    if (loadedA.status === 'loaded') {
      expect(hashM8WorldState(loadedA.state)).toBe(hashM8WorldState(worldA));
      expect(loadedA.header.branchId).toBe('main');
      expect(loadedA.header.parentBranchId).toBeNull();
      expect(loadedA.header.forkRevision).toBeNull();
      expect(loadedA.header.formatVersion).toBe(7);
    }
    const branchesA = await store.listBranches(worldA.worldId);
    expect(branchesA).toHaveLength(1);
    expect(branchesA[0]).toMatchObject({
      worldKey: `${worldA.worldId}#main`,
      branchId: 'main',
      label: '支线甲',
      createdBy: 'import',
      parentBranchId: null,
      forkRevision: null,
      forkMonthIndex: null,
    });
    const rawAfterA = await snapshotM8(factory);

    // A second, different world imports as plain v2 without touching A's bytes.
    const worldB = createM8World({ seed: 'm8-import-b', registry: REGISTRY });
    const bytesB = plainBytes(buildM8Archive(worldB, MAIN_BRANCH, 'none'));
    const outcomeB = await store.importPortable(bytesB, REGISTRY);
    expect(outcomeB.worldKey).toBe(`${worldB.worldId}#main`);
    const rawAfterB = await snapshotM8(factory);
    expect(rawAfterB.m8Worlds).toHaveLength(rawAfterA.m8Worlds!.length + 1);
    expect(canonicalJson(rawAfterB.m8Worlds!.find((entry) =>
      (entry as { worldId?: string }).worldId === worldA.worldId)))
      .toBe(canonicalJson(rawAfterA.m8Worlds!.find((entry) =>
        (entry as { worldId?: string }).worldId === worldA.worldId)));
    const loadedB = await store.loadM8(worldB.worldId, 'main', REGISTRY);
    expect(loadedB.status).toBe('loaded');
    if (loadedB.status === 'loaded') expect(hashM8WorldState(loadedB.state)).toBe(hashM8WorldState(worldB));
    const loadedAAfter = await store.loadM8(worldA.worldId, 'main', REGISTRY);
    expect(loadedAAfter.status).toBe('loaded');
    if (loadedAAfter.status === 'loaded') expect(hashM8WorldState(loadedAAfter.state)).toBe(hashM8WorldState(worldA));
    expect(await snapshotM8(factory)).toEqual(rawAfterB);

    // Re-importing the same worldId is rejected without overwriting.
    await expectStoreError(() => store.importPortable(bytesA, REGISTRY), 'WORLD_ALREADY_EXISTS');
    expect(await snapshotM8(factory)).toEqual(rawAfterB);

    // Corrupt archives are rejected with explicit codes and zero writes.
    const tampered = JSON.parse(JSON.stringify({ ...archiveA, compression: 'none' })) as Record<string, unknown>;
    tampered.checksum = `sha256:${'0'.repeat(64)}`;
    await expectArchiveError(() => store.importPortable(
      new TextEncoder().encode(JSON.stringify(tampered)), REGISTRY,
    ), 'IMPORT_CHECKSUM_MISMATCH');
    await expectArchiveError(() => store.importPortable(new TextEncoder().encode('not json at all'), REGISTRY), 'IMPORT_INVALID_JSON');
    expect(await snapshotM8(factory)).toEqual(rawAfterB);

    // Atomic import: an injected write failure leaves no branch or world record behind.
    const worldC = createM8World({ seed: 'm8-import-c', registry: REGISTRY });
    const bytesC = plainBytes(buildM8Archive(worldC, MAIN_BRANCH, 'none'));
    const failing = openM8SaveStore({
      indexedDB: failPutOnStore(factory, 'm8Worlds', new Error('simulated import write failure')),
      now: () => 8_000,
    });
    await expect(failing.importPortable(bytesC, REGISTRY)).rejects.toThrow(/simulated import write failure/);
    failing.close();
    expect(await snapshotM8(factory)).toEqual(rawAfterB);
    expect(await store.loadM8(worldC.worldId, 'main', REGISTRY)).toEqual({ status: 'empty' });

    // v2 reader on the provider's M8 archive accepts both encodings and keeps the canonical hash.
    const decoded = parseM8PortableArchive(new TextDecoder().decode(bytesB), { compression: 'none' });
    expect(decoded.kind).toBe('m8');
    store.close();
  });
});

function assertChainMigration(migration: M8MigrationResult, sourceEvents: readonly unknown[]): void {
  assertM8MigrationInvariants(migration, sourceEvents);
  const history = migration.history;
  expect(history.archiveFloorSequence).toBe(migration.state.archiveFloorSequence);
  expect(history.headSequence).toBe(migration.state.eventSequence);
  expect(history.events).toHaveLength(history.headSequence - history.archiveFloorSequence + 1);
  expect(history.events.every((event, index) =>
    event.sequence === history.archiveFloorSequence + index)).toBe(true);
  expect(history.events[0]!.sequence).toBe(history.archiveFloorSequence);
  expect(history.events[history.events.length - 1]!.id).toBe(formatSequenceId('evt', history.headSequence));
  const markerIndex = history.worldUpgradedSequence - history.archiveFloorSequence;
  const marker = history.events[markerIndex] as unknown as M8WorldUpgradedEvent;
  expect(marker).toEqual(migration.marker);
  expect(migration.state.events).toEqual(history.events.slice(-migration.state.events.length));
  expect(migration.state.schemaVersion).toBe(10);
  expect(migration.state.engineVersion).toBe('0.10.0');
  expect(migration.state.origin).toBe(`migrated:${migration.migrationId}`);
  expect(v8Markers(history.events)).toEqual([migration.marker]);
  expect(v8Markers(migration.state.events)).toEqual([migration.marker]);
  expect(migration.sourceHistoryDigest).toBe(computeM8SourceHistoryDigest(
    history.sourceArchiveFloorSequence,
    history.sourceLegacyEventsUnavailable,
    history.events.slice(0, markerIndex),
  ));
  const migrationEvents = history.events.filter((event) =>
    (event as { readonly budgetClass?: string }).budgetClass === 'migration');
  expect(migrationEvents.length).toBeGreaterThanOrEqual(1);
  expect(migrationEvents.length).toBeLessThanOrEqual(56);
}

async function assertM8ArchiveRoundTrip(migration: M8MigrationResult): Promise<void> {
  const archive = createM8PortableArchive({
    state: migration.state,
    objectiveHistory: migration.history,
    branch: MAIN_BRANCH,
    exportedAtEpochMs: 1_700_000_000_000,
    compression: 'gzip',
  });
  const bytes = await encodeM8PortableArchive(archive);
  const decoded = await decodeM8PortableArchive(bytes);
  const expectedCompression = typeof CompressionStream === 'function'
    && typeof DecompressionStream === 'function' ? 'gzip' : 'none';
  expect(decoded.compression).toBe(expectedCompression);
  if (expectedCompression === 'gzip') expect([bytes[0], bytes[1]]).toEqual([0x1f, 0x8b]);
  const parsed = parseM8PortableArchive(decoded.text, { compression: decoded.compression });
  expect(parsed.kind).toBe('m8');
  if (parsed.kind !== 'm8') return;
  const restored = parsed.archive;
  expect(restored.branch).toEqual(MAIN_BRANCH);
  expect(restored.compression).toBe(decoded.compression);
  expect(restored.exportedAtEpochMs).toBe(1_700_000_000_000);
  expect(restored.checksum).toBe(hashCanonical(migration.state));
  expect(hashM8WorldState(restored.state)).toBe(hashM8WorldState(migration.state));
  expect(restored.objectiveHistory).toEqual(migration.history);
  expect(restored.objectiveHistory.events).toEqual(migration.history.events);
  const history = restored.objectiveHistory;
  expect(history.archiveFloorSequence).toBe(migration.state.archiveFloorSequence);
  expect(history.headSequence).toBe(migration.state.eventSequence);
  expect(history.events).toHaveLength(history.headSequence - history.archiveFloorSequence + 1);
  expect(history.events.every((event, index) =>
    event.sequence === history.archiveFloorSequence + index)).toBe(true);
  expect(history.events[history.events.length - 1]!.id).toBe(formatSequenceId('evt', history.headSequence));
  const markerIndex = history.worldUpgradedSequence - history.archiveFloorSequence;
  expect(computeM8SourceHistoryDigest(
    history.sourceArchiveFloorSequence,
    history.sourceLegacyEventsUnavailable,
    history.events.slice(0, markerIndex),
  )).toBe(migration.sourceHistoryDigest);
  expect(validateM8ArchiveState(restored.state, history).worldId).toBe(migration.state.worldId);

  const imported = openM8SaveStore({ indexedDB: new IDBFactory(), now: () => 9_000 });
  try {
    const outcome = await imported.importPortable(bytes, REGISTRY);
    expect(outcome).toMatchObject({
      worldId: migration.state.worldId,
      worldKey: `${migration.state.worldId}#main`,
      branchId: 'main',
      createdBy: 'import',
      legacy: false,
      revision: migration.state.revision,
      monthIndex: migration.state.clock.monthIndex,
      checksum: hashCanonical(migration.state),
      savedAtEpochMs: 9_000,
    });
    const loaded = await imported.loadM8(migration.state.worldId, 'main', REGISTRY);
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      expect(hashM8WorldState(loaded.state)).toBe(hashM8WorldState(migration.state));
      expect(loaded.history).toEqual(migration.history);
      expect(loaded.header.branchId).toBe('main');
      expect(loaded.header.parentBranchId).toBeNull();
      expect(loaded.header.forkRevision).toBeNull();
    }
  } finally {
    imported.close();
  }
}

describe('M0-M6 frozen chain wrappers to M8 (M8-P-05, M8-T-11)', () => {
  it('[M8-P-05] migrates the M0 archive chain to schema 10 with preserved source events, full history, digest and archive round-trip', { timeout: 180_000 }, async () => {
    const m0Raw = JSON.parse(fixtureText('m0-v1-save.json')) as unknown;
    const rawBefore = canonicalJson(m0Raw);
    const m0Validated = validateM0Archive(m0Raw);
    const m0 = migrateM0ArchiveToM8(m0Raw, { registry: REGISTRY });
    const second = migrateM0ArchiveToM8(m0Raw, { registry: REGISTRY });
    expect(canonicalJson(m0Raw)).toBe(rawBefore);
    assertChainMigration(m0, m0Validated.state.events);
    expect(hashM8WorldState(second.state)).toBe(hashM8WorldState(m0.state));
    expect(second.migrationId).toBe(m0.migrationId);
    expect(second.history.checksum).toBe(m0.history.checksum);
    expect(second.header.checksum).toBe(m0.header.checksum);
    expect(second.marker).toEqual(m0.marker);
    await assertM8ArchiveRoundTrip(m0);
  });

  it('[M8-P-05] migrates the M1 archive chain to schema 10 with preserved source events, full history, digest and archive round-trip', { timeout: 180_000 }, async () => {
    const m1Archive = reBindM1Fixture(JSON.parse(fixtureText('m1-v2-save.json')) as Parameters<typeof reBindM1Fixture>[0]);
    const rawBefore = canonicalJson(m1Archive);
    const m1Validated = validateM1Archive(m1Archive);
    const m1 = migrateM1ArchiveToM8(m1Archive, { registry: REGISTRY });
    const second = migrateM1ArchiveToM8(m1Archive, { registry: REGISTRY });
    expect(canonicalJson(m1Archive)).toBe(rawBefore);
    assertChainMigration(m1, m1Validated.state.events);
    expect(hashM8WorldState(second.state)).toBe(hashM8WorldState(m1.state));
    expect(second.migrationId).toBe(m1.migrationId);
    expect(second.history.checksum).toBe(m1.history.checksum);
    expect(second.header.checksum).toBe(m1.header.checksum);
    expect(second.marker).toEqual(m1.marker);
    await assertM8ArchiveRoundTrip(m1);
  });

  it('[M8-P-05] migrates the M2 source chain to schema 10 with preserved source events, full history, digest and archive round-trip', { timeout: 180_000 }, async () => {
    const m2Base = createWorld({ seed: 'm8-chain-m2', registry: createM1Registry() });
    const m2Source = normalizeM2Source(m2Base, m2Base.events);
    const rawBefore = canonicalJson(m2Source);
    const m2 = migrateM2SourceToM8(m2Source, { registry: REGISTRY });
    const second = migrateM2SourceToM8(m2Source, { registry: REGISTRY });
    expect(canonicalJson(m2Source)).toBe(rawBefore);
    assertChainMigration(m2, m2Source.events);
    expect(hashM8WorldState(second.state)).toBe(hashM8WorldState(m2.state));
    expect(second.migrationId).toBe(m2.migrationId);
    expect(second.history.checksum).toBe(m2.history.checksum);
    expect(second.header.checksum).toBe(m2.header.checksum);
    expect(second.marker).toEqual(m2.marker);
    await assertM8ArchiveRoundTrip(m2);
  });

  it('[M8-P-05] migrates the M3 chain (stored and portable) to schema 10 with preserved source events, full history, digest and archive round-trip', { timeout: 180_000 }, async () => {
    const m3Text = fixtureText('m3-portable-archive.json');
    const m3Contents = parseM3PortableArchive(m3Text, createM3MapRegistry());
    const m3Portable = migrateM3PortableWorldToM8(m3Text, { registry: REGISTRY });
    const m3Stored = migrateM3WorldToM8(m3Contents.state, m3Contents.objectiveEvents, { registry: REGISTRY });
    assertChainMigration(m3Portable, m3Contents.objectiveEvents);
    assertChainMigration(m3Stored, m3Contents.objectiveEvents);
    expect(hashM8WorldState(m3Stored.state)).toBe(hashM8WorldState(m3Portable.state));
    expect(m3Stored.migrationId).toBe(m3Portable.migrationId);
    await assertM8ArchiveRoundTrip(m3Portable);
  });

  it('[M8-P-05] migrates the M4 chain (stored and portable) to schema 10 with preserved source events, full history, digest and archive round-trip', { timeout: 180_000 }, async () => {
    const m4Provinces = frozenM4OfficeProvinces();
    const m4Text = fixtureText('m4-portable-archive.json');
    const m4Contents = parseM4PortableArchive(m4Text, { officeProvinceById: m4Provinces });
    const m4Portable = migrateM4PortableWorldToM8(m4Text, { registry: REGISTRY });
    const m4Stored = migrateM4WorldToM8(m4Contents.state, m4Contents.objectiveEvents, { registry: REGISTRY });
    assertChainMigration(m4Portable, m4Contents.objectiveEvents);
    assertChainMigration(m4Stored, m4Contents.objectiveEvents);
    expect(hashM8WorldState(m4Stored.state)).toBe(hashM8WorldState(m4Portable.state));
    expect(m4Stored.migrationId).toBe(m4Portable.migrationId);
    await assertM8ArchiveRoundTrip(m4Portable);
  });

  it('[M8-P-05] migrates the M5 chain (stored and portable) to schema 10 with preserved source events, full history, digest and archive round-trip', { timeout: 180_000 }, async () => {
    const m5Text = fixtureText('m5-portable-archive.json');
    const m5Contents = parseM5PortableArchive(m5Text, M5_OPTIONS);
    const m5Portable = migrateM5PortableWorldToM8(m5Text, { registry: REGISTRY });
    const m5Stored = migrateM5WorldToM8(m5Contents.state, m5Contents.objectiveEvents, { registry: REGISTRY });
    assertChainMigration(m5Portable, m5Contents.objectiveEvents);
    assertChainMigration(m5Stored, m5Contents.objectiveEvents);
    expect(hashM8WorldState(m5Stored.state)).toBe(hashM8WorldState(m5Portable.state));
    expect(m5Stored.migrationId).toBe(m5Portable.migrationId);
    await assertM8ArchiveRoundTrip(m5Portable);
  });

  it('[M8-P-05] migrates the M6 chain (stored and portable) to schema 10 with preserved source events, full history, digest, civics and archive round-trip', { timeout: 300_000 }, async () => {
    const m6Text = fixtureText('m6-portable-archive.json');
    const m6Contents = parseM6PortableArchive(m6Text, M6_OPTIONS);
    const m6Portable = migrateM6PortableWorldToM8(m6Text, { registry: REGISTRY });
    const m6Stored = migrateM6WorldToM8(m6Contents.state, m6Contents.objectiveEvents, { registry: REGISTRY });
    assertChainMigration(m6Portable, m6Contents.objectiveEvents);
    assertChainMigration(m6Stored, m6Contents.objectiveEvents);
    expect(hashM8WorldState(m6Stored.state)).toBe(hashM8WorldState(m6Portable.state));
    expect(m6Stored.migrationId).toBe(m6Portable.migrationId);
    expect(canonicalJson(m6Portable.state.civics)).toBe(canonicalJson(m6Contents.state.civics));
    expect(canonicalJson(m6Stored.state.civics)).toBe(canonicalJson(m6Contents.state.civics));
    await assertM8ArchiveRoundTrip(m6Portable);
  });
});
