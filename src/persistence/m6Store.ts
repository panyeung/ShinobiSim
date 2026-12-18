import { z } from 'zod';

import { HASH_VERSION, hashCanonical } from '../simulation/core/hash';
import { createM6ContentRegistry } from '../simulation/core/m6Content';
import { M5_OFFICE_PROVINCE_BY_ID } from '../simulation/core/m5State';
import { createM6WorldStateSchema } from '../simulation/core/m6State';
import {
  M6_CONTENT_PACK_ID,
  M6_CONTENT_PACK_VERSION,
  M6_CONTENT_VERSION,
  M6_DURABLE_FORMAT_VERSION,
  M6_ENGINE_VERSION,
  M6_EVENT_BUDGET_CLASSES,
  M6_EVENT_FORMAT_VERSION,
  M6_PORTABLE_HISTORY_FORMAT_VERSION,
  M6_SCHEMA_VERSION,
  type M6ArchiveEvent,
  type M6BudgetClass,
  type M6WorldState,
} from '../simulation/core/m6Types';
import type { ContentRegistry } from '../simulation/core/registry';
import { parseM5PortableArchive } from './m5Archive';
import { openM5SaveStore } from './m5Store';
import {
  createM6DurableHeaderV5,
  createM6PortableArchive,
  createM6PortableHistoryV5,
  parseM6PortableArchive,
  serializeM6PortableArchive,
  validateM6ArchiveState,
  validateM6DurableHeaderV5,
  validateM6PortableHistoryV5,
} from './m6Archive';
import type { M6DurableHeaderV5, M6WorldUpgradedEvent } from './m6Archive';
import type { M6PortableHistoryV5 } from './m6Archive';
import {
  createM5MigrationRegistry,
  migrateM5WorldToM6,
  type M6MigrationResult,
} from './m6Migration';

export const M6_INDEXEDDB_DATABASE_NAME = 'shinobi-chronicles-m6';
export const M6_INDEXEDDB_DATABASE_VERSION = 1;
export const M6_INDEXEDDB_OBJECT_STORE = 'm6Worlds';

const WORLDS = M6_INDEXEDDB_OBJECT_STORE;
const CHECKPOINTS = 'm6Checkpoints';
const QUARANTINE = 'm6Quarantine';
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

export interface M6SaveStoreOptions {
  readonly indexedDB?: IDBFactory;
  readonly dbName?: string;
  /** M6 store has no wall-clock default: the app owns Date.now(). */
  readonly now: () => number;
}

export interface M6SaveOptions {
  readonly expectedPreviousRevision: number | null;
}

export interface M6SaveOutcome {
  readonly worldId: string;
  readonly revision: number;
  readonly checksum: string;
  readonly savedAtEpochMs: number;
  readonly checkpointCreated: boolean;
}

export interface M6LoadedWorld {
  readonly status: 'loaded';
  readonly worldId: string;
  readonly revision: number;
  readonly state: M6WorldState;
  readonly header: M6DurableHeaderV5;
  readonly history: M6PortableHistoryV5;
  readonly checksum: string;
  readonly savedAtEpochMs: number;
}

export interface M6RecoveredWorld {
  readonly status: 'recovered';
  readonly worldId: string;
  readonly revision: number;
  readonly state: M6WorldState;
  readonly header: M6DurableHeaderV5;
  readonly history: M6PortableHistoryV5;
  readonly checksum: string;
  readonly savedAtEpochMs: number;
  readonly quarantined: boolean;
}

export interface M6CorruptWorld {
  readonly status: 'corrupt';
  readonly worldId: string;
  readonly problems: readonly string[];
}

export type M6LoadResult =
  | M6LoadedWorld
  | M6RecoveredWorld
  | M6CorruptWorld
  | { readonly status: 'empty' };

export interface M6WorldListItem {
  readonly worldId: string;
  readonly revision: number;
  readonly savedAtEpochMs: number;
  readonly compatibility: 'current' | 'corrupt';
}

export interface M6StoredMigrationOutcome {
  readonly worldId: string;
  readonly state: M6WorldState;
  readonly header: M6DurableHeaderV5;
  readonly history: M6PortableHistoryV5;
  readonly marker: M6WorldUpgradedEvent;
  readonly alreadyMigrated: boolean;
  readonly migrationId: string;
  readonly sourceWorldId: string;
}

export class M6SaveConflictError extends Error {
  constructor(readonly expectedRevision: number | null, readonly currentRevision: number | null) {
    super(`M6 save conflict: expected revision ${expectedRevision ?? 'none'} but found ${currentRevision ?? 'none'}`);
    this.name = 'M6SaveConflictError';
  }
}

export class M6MigrationConflictError extends Error {
  constructor(readonly sourceWorldId: string, detail = 'a different migration already exists for this source') {
    super(`M6 migration conflict for ${sourceWorldId}: ${detail}`);
    this.name = 'M6MigrationConflictError';
  }
}

type ValidatedRecord = {
  readonly state: M6WorldState;
  readonly header: M6DurableHeaderV5;
  readonly history: M6PortableHistoryV5;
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
    request.onerror = () => reject(request.error ?? new Error('M6 IndexedDB request failed'));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('M6 IndexedDB transaction failed'));
    transaction.onabort = () => reject(transaction.error ?? new Error('M6 IndexedDB transaction aborted'));
  });
}

function requireM6Registry(registry: ContentRegistry): void {
  const manifest = registry.manifest();
  if (!manifest.packs.some((pack) => pack.id === M6_CONTENT_PACK_ID && pack.version === M6_CONTENT_VERSION)) {
    throw new Error(`M6 store requires a registry with the ${M6_CONTENT_PACK_ID}@${M6_CONTENT_VERSION} pack`);
  }
}

function buildDurableParts(
  state: M6WorldState,
  rawEvents: readonly unknown[],
): { readonly header: M6DurableHeaderV5; readonly history: M6PortableHistoryV5 } {
  const marker = rawEvents.find((event) => isRecord(event)
    && event.sequence === state.worldUpgradedSequence
    && event.type === 'world_upgraded'
    && event.eventFormatVersion === M6_EVENT_FORMAT_VERSION) as unknown as
    M6WorldUpgradedEvent | undefined;
  if (!marker || marker.type !== 'world_upgraded' || !('eventFormatVersion' in marker)
    || marker.eventFormatVersion !== M6_EVENT_FORMAT_VERSION) {
    throw new Error('M6 durable history is missing its v6 upgrade marker');
  }
  const payload = marker.payload;
  const counts = Object.fromEntries(
    M6_EVENT_BUDGET_CLASSES.map((budgetClass) => [budgetClass, 0]),
  ) as Record<M6BudgetClass, number>;
  for (const event of rawEvents) {
    if (!isRecord(event) || event.monthIndex !== state.clock.monthIndex) continue;
    const budgetClass = event.budgetClass;
    if (typeof budgetClass === 'string' && M6_EVENT_BUDGET_CLASSES.includes(budgetClass as M6BudgetClass)) {
      counts[budgetClass as M6BudgetClass] += 1;
    }
  }
  const history = createM6PortableHistoryV5({
    formatVersion: M6_PORTABLE_HISTORY_FORMAT_VERSION,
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
    events: rawEvents as M6ArchiveEvent[],
  });
  const header = createM6DurableHeaderV5({
    worldId: state.worldId,
    formatVersion: M6_DURABLE_FORMAT_VERSION,
    engineVersion: M6_ENGINE_VERSION,
    schemaVersion: M6_SCHEMA_VERSION,
    hashAlgorithm: HASH_VERSION,
    seed: state.seed,
    revision: state.revision,
    origin: state.origin as M6DurableHeaderV5['origin'],
    contentVersion: M6_CONTENT_PACK_VERSION,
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
  requireM6Registry(registry);
  const recordResult = storedRecordSchema.safeParse(raw);
  if (!recordResult.success) throw new Error('Stored M6 world record is malformed');
  const record = recordResult.data;
  if (record.worldId !== worldId) throw new Error('Stored M6 world record belongs to another world');
  const header = validateM6DurableHeaderV5(record.header);
  const history = validateM6PortableHistoryV5(record.history, { header });
  const state = validateM6ArchiveState(record.state, history, VALIDATION_OPTIONS, header);
  if (state.worldId !== record.worldId || state.revision !== record.revision
    || hashCanonical(state) !== record.stateChecksum) {
    throw new Error('Stored M6 state checksum or head metadata is invalid');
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

class IndexedDbM6SaveStore {
  private readonly factory: IDBFactory;
  private readonly dbName: string;
  private readonly now: () => number;
  private database: Promise<IDBDatabase> | undefined;

  constructor(options: M6SaveStoreOptions) {
    const factory = options.indexedDB ?? globalThis.indexedDB;
    if (!factory) throw new Error('IndexedDB is not available in this environment');
    if (typeof options.now !== 'function') throw new Error('M6 save store requires an explicit now() clock');
    this.factory = factory;
    this.dbName = options.dbName ?? M6_INDEXEDDB_DATABASE_NAME;
    this.now = options.now;
  }

  private getDatabase(): Promise<IDBDatabase> {
    this.database ??= new Promise((resolve, reject) => {
      const request = this.factory.open(this.dbName, M6_INDEXEDDB_DATABASE_VERSION);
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
      request.onerror = () => reject(request.error ?? new Error('Could not open M6 IndexedDB'));
    });
    return this.database;
  }

  async save(
    rawState: M6WorldState,
    events: readonly unknown[],
    registry: ContentRegistry,
    options: M6SaveOptions,
  ): Promise<M6SaveOutcome> {
    requireM6Registry(registry);
    const parsed = createM6WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID).safeParse(rawState);
    if (!parsed.success) throw new Error('Cannot save an invalid M6 world state');
    const state = parsed.data as unknown as M6WorldState;
    const { header, history } = buildDurableParts(state, events);
    const validatedHistory = validateM6PortableHistoryV5(history, { header });
    validateM6ArchiveState(state, validatedHistory, VALIDATION_OPTIONS, header);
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
      request.onerror = () => fail(request.error ?? new Error('M6 save head lookup failed'));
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
                `Refusing to save over a damaged M6 head: ${error instanceof Error ? error.message : String(error)}`,
                { cause: error },
              );
            }
            currentRevision = validated.state.revision;
            if (options.expectedPreviousRevision !== currentRevision) {
              throw new M6SaveConflictError(options.expectedPreviousRevision, currentRevision);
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
            throw new M6SaveConflictError(options.expectedPreviousRevision, null);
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

  async loadM6(worldId: string, registry: ContentRegistry): Promise<M6LoadResult> {
    requireM6Registry(registry);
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
      problems: problems.length > 0 ? problems : ['no valid M6 head or checkpoint exists'],
    };
  }

  async readArchivedEvents(worldId: string, registry: ContentRegistry): Promise<readonly M6ArchiveEvent[]> {
    const loaded = await this.loadM6(worldId, registry);
    if (loaded.status === 'empty') return [];
    if (loaded.status === 'loaded' || loaded.status === 'recovered') return loaded.history.events;
    throw new Error(`Cannot read the M6 durable archive: ${loaded.problems.join('; ')}`);
  }

  async listWorlds(registry: ContentRegistry): Promise<M6WorldListItem[]> {
    requireM6Registry(registry);
    const database = await this.getDatabase();
    const transaction = database.transaction(WORLDS, 'readonly');
    const done = transactionDone(transaction);
    const rawRecords = await requestResult<unknown[]>(transaction.objectStore(WORLDS).getAll());
    await done;
    const items: M6WorldListItem[] = [];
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
    const loaded = await this.loadM6(worldId, registry);
    if (loaded.status === 'empty') throw new Error(`No stored M6 world exists for ${worldId}`);
    if (loaded.status === 'corrupt') {
      throw new Error(`Cannot export a corrupt M6 world: ${loaded.problems.join('; ')}`);
    }
    const archive = createM6PortableArchive(
      loaded.state,
      exportedAtEpochMs,
      loaded.history.events,
      VALIDATION_OPTIONS,
    );
    return serializeM6PortableArchive(archive);
  }

  async installPortableArchive(text: string, registry: ContentRegistry): Promise<M6WorldState> {
    requireM6Registry(registry);
    const contents = parseM6PortableArchive(text, VALIDATION_OPTIONS);
    try {
      await this.save(contents.state, contents.objectiveEvents, registry, { expectedPreviousRevision: null });
    } catch (error) {
      if (!(error instanceof M6SaveConflictError)) throw error;
      const existing = await this.loadM6(contents.state.worldId, registry);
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
    migration: M6MigrationResult,
    sourceWorldId: string,
    registry: ContentRegistry,
  ): Promise<M6StoredMigrationOutcome> {
    requireM6Registry(registry);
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
    return new Promise<M6StoredMigrationOutcome>((resolve, reject) => {
      const transaction = database.transaction(WORLDS, 'readwrite');
      const worlds = transaction.objectStore(WORLDS);
      let failure: Error | undefined;
      let outcome: M6StoredMigrationOutcome | undefined;
      const fail = (error: unknown) => {
        if (failure) return;
        failure = error instanceof Error ? error : new Error(String(error));
        try { transaction.abort(); } catch { /* already inactive */ }
      };
      transactionDone(transaction).then(
        () => {
          if (failure) reject(failure);
          else if (outcome) resolve(outcome);
          else reject(new Error('M6 migration transaction completed without a result'));
        },
        (error: unknown) => reject(failure ?? error),
      );
      const request = worlds.getAll();
      request.onerror = () => fail(request.error ?? new Error('M6 migration target lookup failed'));
      request.onsuccess = () => {
        try {
          const all = request.result as unknown[];
          const existingTarget = all.find((raw) => isRecord(raw) && raw.worldId === migration.state.worldId);
          if (existingTarget !== undefined) {
            const validated = validateStoredRecord(existingTarget, migration.state.worldId, registry);
            if (validated.header.migrationId !== migration.migrationId
              || validated.header.sourceWorldId !== sourceWorldId
              || validated.header.sourceHistoryDigest !== migration.sourceHistoryDigest) {
              throw new M6MigrationConflictError(sourceWorldId, 'the stored target does not carry this migration identity');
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
              throw new M6MigrationConflictError(sourceWorldId, 'the source world already has a different migration');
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

  /**
   * Migrates a stored M5 world from the frozen `shinobi-chronicles-m5`
   * database into this M6 store. The M5 database is opened read-only by this
   * call path (only `loadM5` is used), so the source bytes stay in the M5
   * store unchanged; one atomic M6 transaction writes the final M6 world.
   */
  async migrateStoredM5World(
    sourceWorldId: string,
    registry: ContentRegistry = createM6ContentRegistry(),
  ): Promise<M6StoredMigrationOutcome> {
    requireM6Registry(registry);
    const m5Registry = createM5MigrationRegistry(registry);
    const m5Store = openM5SaveStore({ indexedDB: this.factory });
    try {
      const loaded = await m5Store.loadM5(sourceWorldId, m5Registry);
      if (loaded.status !== 'loaded') {
        throw new Error(`No stored M5 world exists for ${sourceWorldId} (${loaded.status})`);
      }
      const migration = migrateM5WorldToM6(loaded.state, loaded.history.events, { registry });
      return await this.commitMigration(migration, sourceWorldId, registry);
    } finally {
      m5Store.close();
    }
  }

  async migratePortableM5World(
    text: string,
    registry: ContentRegistry = createM6ContentRegistry(),
  ): Promise<M6StoredMigrationOutcome> {
    requireM6Registry(registry);
    const contents = parseM5PortableArchive(text, { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID });
    const migration = migrateM5WorldToM6(contents.state, contents.objectiveEvents, { registry });
    return this.commitMigration(migration, contents.state.worldId, registry);
  }

  close(): void {
    void this.database?.then((database) => database.close(), () => undefined);
  }
}

export interface M6SaveStore {
  save(state: M6WorldState, events: readonly unknown[], registry: ContentRegistry, options: M6SaveOptions): Promise<M6SaveOutcome>;
  loadM6(worldId: string, registry: ContentRegistry): Promise<M6LoadResult>;
  readArchivedEvents(worldId: string, registry: ContentRegistry): Promise<readonly M6ArchiveEvent[]>;
  listWorlds(registry: ContentRegistry): Promise<M6WorldListItem[]>;
  exportPortableArchive(worldId: string, registry: ContentRegistry, exportedAtEpochMs?: number): Promise<string>;
  installPortableArchive(text: string, registry: ContentRegistry): Promise<M6WorldState>;
  migrateStoredM5World(sourceWorldId: string, registry?: ContentRegistry): Promise<M6StoredMigrationOutcome>;
  migratePortableM5World(text: string, registry?: ContentRegistry): Promise<M6StoredMigrationOutcome>;
  close(): void;
}

export function openM6SaveStore(options: M6SaveStoreOptions): M6SaveStore {
  return new IndexedDbM6SaveStore(options);
}
