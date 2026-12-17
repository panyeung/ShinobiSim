import { z } from 'zod';

import {
  M5_INDEXEDDB_DATABASE_NAME,
  M5_INDEXEDDB_DATABASE_VERSION,
  M5_INDEXEDDB_OBJECT_STORE,
  M5_CONTENT_PACK_ID,
  M5_CONTENT_PACK_VERSION,
  M5_CONTENT_VERSION,
  M5_DURABLE_FORMAT_VERSION,
  M5_ENGINE_VERSION,
  M5_EVENT_BUDGET_CLASSES,
  M5_EVENT_FORMAT_VERSION,
  M5_PORTABLE_HISTORY_FORMAT_VERSION,
  M5_SCHEMA_VERSION,
  type M5ArchiveEvent,
  type M5BudgetClass,
  type M5DurableHeaderV4,
  type M5PortableHistoryV4,
  type M5WorldState,
  type M5WorldUpgradedEvent,
} from '../simulation/core/m5Types';
import {
  M5_OFFICE_PROVINCE_BY_ID,
  createM5WorldStateSchema,
} from '../simulation/core/m5State';
import { createM5ContentRegistry } from '../simulation/core/m5Content';
import { HASH_VERSION, hashCanonical } from '../simulation/core/hash';
import type { ContentRegistry } from '../simulation/core/registry';
import { createM3MapRegistry } from '../simulation/core/registry';
import { createM4Registry, m4Content } from '../simulation/core/m4Content';
import {
  createM5DurableHeaderV4,
  createM5PortableArchive,
  createM5PortableHistoryV4,
  parseM5PortableArchive,
  serializeM5PortableArchive,
  validateM5ArchiveState,
  validateM5DurableHeaderV4,
  validateM5PortableHistoryV4,
} from './m5Archive';
import {
  migrateM3WorldToM5,
  migrateM4WorldToM5,
  type M5MigrationResult,
} from './m5Migration';
import { parseM3PortableArchive } from './archive';
import { parseM4PortableArchive } from './m4Archive';
import { openM4SaveStore } from './m4Store';
import { openM3SaveStore } from './m3Store';

const WORLDS = M5_INDEXEDDB_OBJECT_STORE;
const CHECKPOINTS = 'm5Checkpoints';
const QUARANTINE = 'm5Quarantine';
const ID = z.string().min(1).max(128);
const PREFIXED_SHA256 = /^sha256:[0-9a-f]{64}$/;

const storedRecordSchema = z.object({
  worldId: ID,
  revision: z.number().int().nonnegative(),
  savedAtEpochMs: z.number().int().nonnegative(),
  state: z.unknown(),
  stateChecksum: z.string().regex(PREFIXED_SHA256),
  header: z.unknown(),
  history: z.unknown(),
}).strict();

const checkpointRecordSchema = storedRecordSchema.extend({
  checkpointId: ID,
}).strict();

export interface M5SaveStoreOptions {
  readonly indexedDB?: IDBFactory;
  readonly dbName?: string;
  readonly now?: () => number;
}

export interface M5SaveOptions {
  readonly expectedPreviousRevision: number | null;
}

export interface M5SaveOutcome {
  readonly worldId: string;
  readonly revision: number;
  readonly checksum: string;
  readonly savedAtEpochMs: number;
  readonly checkpointCreated: boolean;
}

export interface M5StoredWorld {
  readonly state: M5WorldState;
  readonly header: M5DurableHeaderV4;
  readonly history: M5PortableHistoryV4;
}

export interface M5LoadedWorld {
  readonly status: 'loaded';
  readonly worldId: string;
  readonly revision: number;
  readonly state: M5WorldState;
  readonly header: M5DurableHeaderV4;
  readonly history: M5PortableHistoryV4;
  readonly checksum: string;
  readonly savedAtEpochMs: number;
}

export interface M5RecoveredWorld {
  readonly status: 'recovered';
  readonly worldId: string;
  readonly revision: number;
  readonly state: M5WorldState;
  readonly header: M5DurableHeaderV4;
  readonly history: M5PortableHistoryV4;
  readonly checksum: string;
  readonly savedAtEpochMs: number;
  readonly quarantined: boolean;
}

export interface M5CorruptWorld {
  readonly status: 'corrupt';
  readonly worldId: string;
  readonly problems: readonly string[];
}

export type M5LoadResult =
  | M5LoadedWorld
  | M5RecoveredWorld
  | M5CorruptWorld
  | { readonly status: 'empty' };

export interface M5WorldListItem {
  readonly worldId: string;
  readonly revision: number;
  readonly savedAtEpochMs: number;
  readonly compatibility: 'current' | 'corrupt';
}

export interface M5StoredMigrationOutcome {
  readonly worldId: string;
  readonly state: M5WorldState;
  readonly header: M5DurableHeaderV4;
  readonly history: M5PortableHistoryV4;
  readonly marker: M5WorldUpgradedEvent;
  readonly alreadyMigrated: boolean;
  readonly migrationId: string;
  readonly sourceWorldId: string;
}

export class M5SaveConflictError extends Error {
  constructor(readonly expectedRevision: number | null, readonly currentRevision: number | null) {
    super(`M5 save conflict: expected revision ${expectedRevision ?? 'none'} but found ${currentRevision ?? 'none'}`);
    this.name = 'M5SaveConflictError';
  }
}

export class M5MigrationConflictError extends Error {
  constructor(readonly sourceWorldId: string, detail = 'a different migration already exists for this source') {
    super(`M5 migration conflict for ${sourceWorldId}: ${detail}`);
    this.name = 'M5MigrationConflictError';
  }
}

type ValidatedRecord = {
  readonly state: M5WorldState;
  readonly header: M5DurableHeaderV4;
  readonly history: M5PortableHistoryV4;
  readonly checksum: string;
  readonly savedAtEpochMs: number;
};

const VALIDATION_OPTIONS = { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('M5 IndexedDB request failed'));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('M5 IndexedDB transaction failed'));
    transaction.onabort = () => reject(transaction.error ?? new Error('M5 IndexedDB transaction aborted'));
  });
}

function requireM5Registry(registry: ContentRegistry): void {
  const manifest = registry.manifest();
  if (!manifest.packs.some((pack) => pack.id === M5_CONTENT_PACK_ID && pack.version === M5_CONTENT_VERSION)) {
    throw new Error(`M5 store requires a registry with the ${M5_CONTENT_PACK_ID}@${M5_CONTENT_VERSION} pack`);
  }
}

function frozenM4OfficeProvinces(): Readonly<Record<string, string>> {
  const registry = createM4Registry();
  const content = m4Content(registry);
  return Object.fromEntries(registry.m3Map().offices.map((office) => {
    const provinceId = content.combatProvinceByOffice(office.officeId);
    if (provinceId === null) throw new Error(`Frozen M4 content lacks a province for ${office.officeId}`);
    return [office.officeId, provinceId] as const;
  }));
}

function buildDurableParts(
  state: M5WorldState,
  rawEvents: readonly unknown[],
): { readonly header: M5DurableHeaderV4; readonly history: M5PortableHistoryV4 } {
  const marker = rawEvents.find((event) => isRecord(event)
    && event.sequence === state.worldUpgradedSequence
    && event.type === 'world_upgraded'
    && event.eventFormatVersion === M5_EVENT_FORMAT_VERSION) as M5ArchiveEvent | undefined;
  if (!marker || marker.type !== 'world_upgraded' || !('eventFormatVersion' in marker)
    || marker.eventFormatVersion !== M5_EVENT_FORMAT_VERSION) {
    throw new Error('M5 durable history is missing its v5 upgrade marker');
  }
  const payload = marker.payload;
  const counts = Object.fromEntries(M5_EVENT_BUDGET_CLASSES.map((budgetClass) => [budgetClass, 0])) as Record<
    M5BudgetClass,
    number
  >;
  for (const event of rawEvents) {
    if (!isRecord(event) || event.monthIndex !== state.clock.monthIndex) continue;
    const budgetClass = event.budgetClass;
    if (typeof budgetClass === 'string' && M5_EVENT_BUDGET_CLASSES.includes(budgetClass as M5BudgetClass)) {
      counts[budgetClass as M5BudgetClass] += 1;
    }
  }
  const history = createM5PortableHistoryV4({
    formatVersion: M5_PORTABLE_HISTORY_FORMAT_VERSION,
    worldId: state.worldId,
    hashAlgorithm: HASH_VERSION,
    sourceWorldId: payload.sourceWorldId,
    sourceArchiveFloorSequence: payload.sourceArchiveFloorSequence,
    sourceLegacyEventsUnavailable: payload.sourceLegacyEventsUnavailable,
    sourceHistoryDigest: payload.sourceHistoryDigest,
    migrationId: payload.migrationId,
    worldUpgradedEventId: marker.id,
    worldUpgradedSequence: state.worldUpgradedSequence,
    archiveFloorSequence: state.archiveFloorSequence,
    headSequence: state.eventSequence,
    legacyEventsUnavailable: state.legacyEventsUnavailable,
    contractFactsStartSequence: state.contractFactsStartSequence,
    events: rawEvents as M5ArchiveEvent[],
  });
  const header = createM5DurableHeaderV4({
    worldId: state.worldId,
    formatVersion: M5_DURABLE_FORMAT_VERSION,
    engineVersion: M5_ENGINE_VERSION,
    schemaVersion: M5_SCHEMA_VERSION,
    hashAlgorithm: HASH_VERSION,
    seed: state.seed,
    revision: state.revision,
    origin: state.origin as M5DurableHeaderV4['origin'],
    contentVersion: M5_CONTENT_PACK_VERSION,
    contentHash: state.content.hash,
    sourceWorldId: payload.sourceWorldId,
    sourceArchiveFloorSequence: payload.sourceArchiveFloorSequence,
    sourceLegacyEventsUnavailable: payload.sourceLegacyEventsUnavailable,
    sourceHistoryDigest: payload.sourceHistoryDigest,
    migrationId: payload.migrationId,
    worldUpgradedEventId: marker.id,
    worldUpgradedSequence: state.worldUpgradedSequence,
    archiveFloorSequence: state.archiveFloorSequence,
    headSequence: state.eventSequence,
    legacyEventsUnavailable: state.legacyEventsUnavailable,
    contractFactsStartSequence: state.contractFactsStartSequence,
    currentMonthIndex: state.clock.monthIndex,
    currentMonthEventCount: state.currentMonthEventCount,
    currentMonthBirthCount: state.currentMonthBirthCount,
    currentMonthCommandExecutionIds: [...state.currentMonthCommandExecutionIds],
    currentMonthCombatEncounterCount: state.currentMonthCombatEncounterCount as 0 | 1,
    currentMonthBudgetCounts: counts,
  });
  return { header, history };
}

function validateStoredRecord(raw: unknown, worldId: string, registry: ContentRegistry): ValidatedRecord {
  requireM5Registry(registry);
  const recordResult = storedRecordSchema.safeParse(raw);
  if (!recordResult.success) throw new Error('Stored M5 world record is malformed');
  const record = recordResult.data;
  if (record.worldId !== worldId) throw new Error('Stored M5 world record belongs to another world');
  const header = validateM5DurableHeaderV4(record.header);
  const history = validateM5PortableHistoryV4(record.history, { header });
  const state = validateM5ArchiveState(record.state, history, VALIDATION_OPTIONS, header);
  if (state.worldId !== record.worldId || state.revision !== record.revision
    || hashCanonical(state) !== record.stateChecksum) {
    throw new Error('Stored M5 state checksum or head metadata is invalid');
  }
  return {
    state,
    header,
    history,
    checksum: record.stateChecksum,
    savedAtEpochMs: record.savedAtEpochMs,
  };
}

function recordFromValidated(record: {
  readonly worldId: string;
  readonly revision: number;
  readonly savedAtEpochMs: number;
  readonly stateChecksum: string;
}, validated: ValidatedRecord): Record<string, unknown> {
  return {
    worldId: record.worldId,
    revision: record.revision,
    savedAtEpochMs: record.savedAtEpochMs,
    state: validated.state,
    stateChecksum: record.stateChecksum,
    header: validated.header,
    history: validated.history,
  };
}

class IndexedDbM5SaveStore {
  private readonly factory: IDBFactory;
  private readonly dbName: string;
  private readonly now: () => number;
  private database: Promise<IDBDatabase> | undefined;

  constructor(options: M5SaveStoreOptions) {
    const factory = options.indexedDB ?? globalThis.indexedDB;
    if (!factory) throw new Error('IndexedDB is not available in this environment');
    this.factory = factory;
    this.dbName = options.dbName ?? M5_INDEXEDDB_DATABASE_NAME;
    this.now = options.now ?? (() => Date.now());
  }

  private getDatabase(): Promise<IDBDatabase> {
    this.database ??= new Promise((resolve, reject) => {
      const request = this.factory.open(this.dbName, M5_INDEXEDDB_DATABASE_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(WORLDS)) {
          database.createObjectStore(WORLDS, { keyPath: 'worldId' });
        }
        if (!database.objectStoreNames.contains(CHECKPOINTS)) {
          const checkpoints = database.createObjectStore(CHECKPOINTS, { keyPath: 'checkpointId' });
          checkpoints.createIndex('worldId', 'worldId');
        }
        if (!database.objectStoreNames.contains(QUARANTINE)) {
          database.createObjectStore(QUARANTINE, { autoIncrement: true });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('Could not open M5 IndexedDB'));
    });
    return this.database;
  }

  async save(
    rawState: M5WorldState,
    events: readonly unknown[],
    registry: ContentRegistry,
    options: M5SaveOptions,
  ): Promise<M5SaveOutcome> {
    requireM5Registry(registry);
    const parsed = createM5WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID).safeParse(rawState);
    if (!parsed.success) throw new Error('Cannot save an invalid M5 world state');
    const state = parsed.data;
    const { header, history } = buildDurableParts(state, events);
    const validatedHistory = validateM5PortableHistoryV4(history, { header });
    validateM5ArchiveState(state, validatedHistory, VALIDATION_OPTIONS, header);
    const savedAtEpochMs = this.now();
    if (!Number.isInteger(savedAtEpochMs) || savedAtEpochMs < 0) {
      throw new Error('Save clock must return a non-negative integer');
    }
    const record = {
      worldId: state.worldId,
      revision: state.revision,
      savedAtEpochMs,
      state,
      stateChecksum: hashCanonical(state),
      header,
      history: validatedHistory,
    };
    const database = await this.getDatabase();
    let checkpointCreated = false;
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction([WORLDS, CHECKPOINTS], 'readwrite');
      const worlds = transaction.objectStore(WORLDS);
      const checkpoints = transaction.objectStore(CHECKPOINTS);
      let failure: Error | undefined;
      const fail = (error: unknown) => {
        if (failure) return;
        failure = error instanceof Error ? error : new Error(String(error));
        try { transaction.abort(); } catch { /* already inactive */ }
      };
      transactionDone(transaction).then(resolve, (error: unknown) => reject(failure ?? error));
      const request = worlds.get(state.worldId);
      request.onerror = () => fail(request.error ?? new Error('M5 save head lookup failed'));
      request.onsuccess = () => {
        try {
          const existing = request.result as unknown;
          let currentRevision: number | null = null;
          if (existing !== undefined) {
            let validated: ValidatedRecord;
            try {
              validated = validateStoredRecord(existing, state.worldId, registry);
            } catch (error) {
              throw new Error(
                `Refusing to save over a damaged M5 head: ${error instanceof Error ? error.message : String(error)}`,
                { cause: error },
              );
            }
            currentRevision = validated.state.revision;
            if (options.expectedPreviousRevision !== currentRevision) {
              throw new M5SaveConflictError(options.expectedPreviousRevision, currentRevision);
            }
            const sameHead = validated.state.revision === state.revision
              && hashCanonical(validated.state) === hashCanonical(state);
            if (!sameHead) {
              const checkpoint = recordFromValidated({
                worldId: validated.state.worldId,
                revision: validated.state.revision,
                savedAtEpochMs: validated.savedAtEpochMs,
                stateChecksum: validated.checksum,
              }, validated);
              checkpoints.put({
                checkpointId: `${validated.state.worldId}@${validated.state.revision}`,
                ...checkpoint,
              });
              checkpointCreated = true;
            }
          } else if (options.expectedPreviousRevision !== null) {
            throw new M5SaveConflictError(options.expectedPreviousRevision, null);
          }
          worlds.put(record);
        } catch (error) {
          fail(error);
        }
      };
    });
    return {
      worldId: state.worldId,
      revision: state.revision,
      checksum: record.stateChecksum,
      savedAtEpochMs,
      checkpointCreated,
    };
  }

  async loadM5(worldId: string, registry: ContentRegistry): Promise<M5LoadResult> {
    requireM5Registry(registry);
    const database = await this.getDatabase();
    const transaction = database.transaction([WORLDS, CHECKPOINTS], 'readonly');
    const done = transactionDone(transaction);
    const [rawHead, rawCheckpoints] = await Promise.all([
      requestResult<unknown>(transaction.objectStore(WORLDS).get(worldId)),
      requestResult<unknown[]>(transaction.objectStore(CHECKPOINTS).index('worldId').getAll(worldId)),
    ]);
    await done;
    if (rawHead === undefined && rawCheckpoints.length === 0) return { status: 'empty' };

    const problems: string[] = [];
    if (rawHead !== undefined) {
      try {
        const validated = validateStoredRecord(rawHead, worldId, registry);
        return {
          status: 'loaded',
          worldId,
          revision: validated.state.revision,
          state: validated.state,
          header: validated.header,
          history: validated.history,
          checksum: validated.checksum,
          savedAtEpochMs: validated.savedAtEpochMs,
        };
      } catch (error) {
        problems.push(`head: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    const ordered = [...rawCheckpoints]
      .filter((entry): entry is Record<string, unknown> => isRecord(entry) && entry.worldId === worldId)
      .sort((left, right) => Number(right.revision ?? -1) - Number(left.revision ?? -1));
    for (const rawCheckpoint of ordered) {
      const parsed = checkpointRecordSchema.safeParse(rawCheckpoint);
      if (!parsed.success) {
        problems.push('checkpoint record is malformed');
        continue;
      }
      const checkpoint = parsed.data;
      let validated: ValidatedRecord;
      try {
        validated = validateStoredRecord({
          worldId: checkpoint.worldId,
          revision: checkpoint.revision,
          savedAtEpochMs: checkpoint.savedAtEpochMs,
          state: checkpoint.state,
          stateChecksum: checkpoint.stateChecksum,
          header: checkpoint.header,
          history: checkpoint.history,
        }, worldId, registry);
      } catch (error) {
        problems.push(`checkpoint ${checkpoint.revision}: ${error instanceof Error ? error.message : String(error)}`);
        continue;
      }
      const recoveredRecord = recordFromValidated({
        worldId: checkpoint.worldId,
        revision: checkpoint.revision,
        savedAtEpochMs: checkpoint.savedAtEpochMs,
        stateChecksum: checkpoint.stateChecksum,
      }, validated);
      const quarantined = rawHead !== undefined;
      if (quarantined) {
        await new Promise<void>((resolve, reject) => {
          const write = database.transaction([WORLDS, QUARANTINE], 'readwrite');
          const doneWrite = transactionDone(write);
          let failure: Error | undefined;
          const fail = (error: unknown) => {
            if (failure) return;
            failure = error instanceof Error ? error : new Error(String(error));
            try { write.abort(); } catch { /* already inactive */ }
          };
          doneWrite.then(resolve, (error: unknown) => reject(failure ?? error));
          try {
            write.objectStore(QUARANTINE).add({
              worldId,
              reason: problems.join('; '),
              record: rawHead,
              quarantinedAtEpochMs: this.now(),
            });
            write.objectStore(WORLDS).put(recoveredRecord);
          } catch (error) {
            fail(error);
          }
        });
      } else {
        await new Promise<void>((resolve, reject) => {
          const write = database.transaction(WORLDS, 'readwrite');
          const doneWrite = transactionDone(write);
          try {
            write.objectStore(WORLDS).put(recoveredRecord);
          } catch (error) {
            try { write.abort(); } catch { /* already inactive */ }
            reject(error);
            return;
          }
          doneWrite.then(resolve, reject);
        });
      }
      return {
        status: 'recovered',
        worldId,
        revision: validated.state.revision,
        state: validated.state,
        header: validated.header,
        history: validated.history,
        checksum: validated.checksum,
        savedAtEpochMs: validated.savedAtEpochMs,
        quarantined,
      };
    }

    if (rawHead === undefined && rawCheckpoints.length === 0) return { status: 'empty' };
    return {
      status: 'corrupt',
      worldId,
      problems: problems.length > 0 ? problems : ['no valid M5 head or checkpoint exists'],
    };
  }

  async readArchivedEvents(worldId: string, registry: ContentRegistry): Promise<readonly M5ArchiveEvent[]> {
    const loaded = await this.loadM5(worldId, registry);
    if (loaded.status === 'empty') return [];
    if (loaded.status === 'loaded' || loaded.status === 'recovered') return loaded.history.events;
    throw new Error(`Cannot read the M5 durable archive: ${loaded.problems.join('; ')}`);
  }

  async listWorlds(registry: ContentRegistry): Promise<M5WorldListItem[]> {
    requireM5Registry(registry);
    const database = await this.getDatabase();
    const transaction = database.transaction(WORLDS, 'readonly');
    const done = transactionDone(transaction);
    const rawRecords = await requestResult<unknown[]>(transaction.objectStore(WORLDS).getAll());
    await done;
    const items: M5WorldListItem[] = [];
    for (const raw of rawRecords) {
      const parsed = storedRecordSchema.safeParse(raw);
      if (!parsed.success) {
        if (isRecord(raw) && typeof raw.worldId === 'string') {
          items.push({
            worldId: raw.worldId,
            revision: Number.isInteger(raw.revision) ? raw.revision as number : 0,
            savedAtEpochMs: Number.isInteger(raw.savedAtEpochMs) ? raw.savedAtEpochMs as number : 0,
            compatibility: 'corrupt',
          });
        }
        continue;
      }
      const record = parsed.data;
      try {
        validateStoredRecord(record, record.worldId, registry);
        items.push({
          worldId: record.worldId,
          revision: record.revision,
          savedAtEpochMs: record.savedAtEpochMs,
          compatibility: 'current',
        });
      } catch {
        items.push({
          worldId: record.worldId,
          revision: record.revision,
          savedAtEpochMs: record.savedAtEpochMs,
          compatibility: 'corrupt',
        });
      }
    }
    return items.sort((left, right) => left.worldId < right.worldId ? -1 : left.worldId > right.worldId ? 1 : 0);
  }

  async exportPortableArchive(
    worldId: string,
    registry: ContentRegistry,
    exportedAtEpochMs = this.now(),
  ): Promise<string> {
    const loaded = await this.loadM5(worldId, registry);
    if (loaded.status === 'empty') throw new Error(`No stored M5 world exists for ${worldId}`);
    if (loaded.status === 'corrupt') {
      throw new Error(`Cannot export a corrupt M5 world: ${loaded.problems.join('; ')}`);
    }
    const archive = createM5PortableArchive(loaded.state, exportedAtEpochMs, loaded.history.events, VALIDATION_OPTIONS);
    return serializeM5PortableArchive(archive);
  }

  async installPortableArchive(text: string, registry: ContentRegistry): Promise<M5WorldState> {
    requireM5Registry(registry);
    const contents = parseM5PortableArchive(text, VALIDATION_OPTIONS);
    try {
      await this.save(contents.state, contents.objectiveEvents, registry, { expectedPreviousRevision: null });
    } catch (error) {
      if (!(error instanceof M5SaveConflictError)) throw error;
      const existing = await this.loadM5(contents.state.worldId, registry);
      if (existing.status !== 'loaded' && existing.status !== 'recovered') {
        throw error;
      }
      if (hashCanonical(existing.state) !== hashCanonical(contents.state)
        || hashCanonical(existing.history.events) !== hashCanonical(contents.objectiveEvents)) {
        throw error;
      }
      return existing.state;
    }
    return contents.state;
  }

  private async commitMigration(
    migration: M5MigrationResult,
    sourceWorldId: string,
    registry: ContentRegistry,
  ): Promise<M5StoredMigrationOutcome> {
    requireM5Registry(registry);
    const savedAtEpochMs = this.now();
    const record = {
      worldId: migration.state.worldId,
      revision: migration.state.revision,
      savedAtEpochMs,
      state: migration.state,
      stateChecksum: hashCanonical(migration.state),
      header: migration.header,
      history: migration.history,
    };
    const database = await this.getDatabase();
    return new Promise<M5StoredMigrationOutcome>((resolve, reject) => {
      const transaction = database.transaction(WORLDS, 'readwrite');
      const worlds = transaction.objectStore(WORLDS);
      let failure: Error | undefined;
      let outcome: M5StoredMigrationOutcome | undefined;
      const fail = (error: unknown) => {
        if (failure) return;
        failure = error instanceof Error ? error : new Error(String(error));
        try { transaction.abort(); } catch { /* already inactive */ }
      };
      transactionDone(transaction).then(
        () => {
          if (failure) reject(failure);
          else if (outcome) resolve(outcome);
          else reject(new Error('M5 migration transaction completed without a result'));
        },
        (error: unknown) => reject(failure ?? error),
      );
      const request = worlds.getAll();
      request.onerror = () => fail(request.error ?? new Error('M5 migration target lookup failed'));
      request.onsuccess = () => {
        try {
          const all = request.result as unknown[];
          const existingTarget = all.find((raw) => isRecord(raw) && raw.worldId === migration.state.worldId);
          if (existingTarget !== undefined) {
            const validated = validateStoredRecord(existingTarget, migration.state.worldId, registry);
            if (validated.header.migrationId !== migration.migrationId
              || validated.header.sourceWorldId !== sourceWorldId
              || validated.header.sourceHistoryDigest !== migration.sourceHistoryDigest) {
              throw new M5MigrationConflictError(sourceWorldId, 'the stored target does not carry this migration identity');
            }
            outcome = {
              worldId: migration.state.worldId,
              state: validated.state,
              header: validated.header,
              history: validated.history,
              marker: migration.marker,
              alreadyMigrated: true,
              migrationId: migration.migrationId,
              sourceWorldId,
            };
            return;
          }
          for (const raw of all) {
            if (!isRecord(raw) || !isRecord(raw.header)) continue;
            if (raw.header.sourceWorldId === sourceWorldId
              && raw.header.migrationId !== migration.migrationId) {
              throw new M5MigrationConflictError(sourceWorldId, 'the source world already has a different migration');
            }
          }
          worlds.put(record);
          outcome = {
            worldId: migration.state.worldId,
            state: migration.state,
            header: migration.header,
            history: migration.history,
            marker: migration.marker,
            alreadyMigrated: false,
            migrationId: migration.migrationId,
            sourceWorldId,
          };
        } catch (error) {
          fail(error);
        }
      };
    });
  }

  async migrateStoredM4World(sourceWorldId: string, registry: ContentRegistry = createM5ContentRegistry()): Promise<M5StoredMigrationOutcome> {
    requireM5Registry(registry);
    const m4Store = openM4SaveStore({ indexedDB: this.factory });
    try {
      const loaded = await m4Store.loadM4(sourceWorldId, createM4Registry());
      if (!loaded) throw new Error(`No stored M4 world exists for ${sourceWorldId}`);
      const migration = migrateM4WorldToM5(loaded.state, loaded.history.events, { registry });
      return await this.commitMigration(migration, sourceWorldId, registry);
    } finally {
      m4Store.close();
    }
  }

  async migratePortableM4World(text: string, registry: ContentRegistry = createM5ContentRegistry()): Promise<M5StoredMigrationOutcome> {
    requireM5Registry(registry);
    const contents = parseM4PortableArchive(text, { officeProvinceById: frozenM4OfficeProvinces() });
    const migration = migrateM4WorldToM5(contents.state, contents.objectiveEvents, { registry });
    return this.commitMigration(migration, contents.state.worldId, registry);
  }

  async migrateStoredM3World(sourceWorldId: string, registry: ContentRegistry = createM5ContentRegistry()): Promise<M5StoredMigrationOutcome> {
    requireM5Registry(registry);
    const m3Registry = createM3MapRegistry();
    const m3Store = openM3SaveStore({ indexedDB: this.factory });
    try {
      const loaded = await m3Store.loadM3(sourceWorldId, m3Registry);
      if (loaded.status !== 'loaded') {
        throw new Error(`No stored M3 world exists for ${sourceWorldId} (${loaded.status})`);
      }
      const events = await m3Store.readArchivedObjectiveEvents(sourceWorldId, m3Registry);
      const migration = migrateM3WorldToM5(loaded.state, events, { registry });
      return await this.commitMigration(migration, sourceWorldId, registry);
    } finally {
      m3Store.close();
    }
  }

  async migratePortableM3World(text: string, registry: ContentRegistry = createM5ContentRegistry()): Promise<M5StoredMigrationOutcome> {
    requireM5Registry(registry);
    const contents = parseM3PortableArchive(text, createM3MapRegistry());
    const migration = migrateM3WorldToM5(contents.state, contents.objectiveEvents, { registry });
    return this.commitMigration(migration, contents.state.worldId, registry);
  }

  close(): void {
    void this.database?.then((database) => database.close(), () => undefined);
  }
}

export interface M5SaveStore {
  save(state: M5WorldState, events: readonly unknown[], registry: ContentRegistry, options: M5SaveOptions): Promise<M5SaveOutcome>;
  loadM5(worldId: string, registry: ContentRegistry): Promise<M5LoadResult>;
  readArchivedEvents(worldId: string, registry: ContentRegistry): Promise<readonly M5ArchiveEvent[]>;
  listWorlds(registry: ContentRegistry): Promise<M5WorldListItem[]>;
  exportPortableArchive(worldId: string, registry: ContentRegistry, exportedAtEpochMs?: number): Promise<string>;
  installPortableArchive(text: string, registry: ContentRegistry): Promise<M5WorldState>;
  migrateStoredM4World(sourceWorldId: string, registry?: ContentRegistry): Promise<M5StoredMigrationOutcome>;
  migratePortableM4World(text: string, registry?: ContentRegistry): Promise<M5StoredMigrationOutcome>;
  migrateStoredM3World(sourceWorldId: string, registry?: ContentRegistry): Promise<M5StoredMigrationOutcome>;
  migratePortableM3World(text: string, registry?: ContentRegistry): Promise<M5StoredMigrationOutcome>;
  close(): void;
}

export function openM5SaveStore(options: M5SaveStoreOptions = {}): M5SaveStore {
  return new IndexedDbM5SaveStore(options);
}
