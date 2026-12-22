import { z } from 'zod';

import { HASH_VERSION, hashCanonical } from '../simulation/core/hash';
import { createM7ContentRegistry, m7Content } from '../simulation/core/m7Content';
import { createM7WorldStateSchema } from '../simulation/core/m7State';
import {
  M7_CONTENT_PACK_ID,
  M7_CONTENT_PACK_VERSION,
  M7_CONTENT_VERSION,
  M7_DURABLE_FORMAT_VERSION,
  M7_ENGINE_VERSION,
  M7_EVENT_BUDGET_CLASSES,
  M7_EVENT_FORMAT_VERSION,
  M7_PORTABLE_HISTORY_FORMAT_VERSION,
  M7_SCHEMA_VERSION,
  type M7ArchiveEvent,
  type M7BudgetClass,
  type M7WorldState,
} from '../simulation/core/m7Types';
import type { ContentRegistry } from '../simulation/core/registry';
import { openM6SaveStore } from './m6Store';
import {
  createM7DurableHeaderV6,
  createM7PortableArchive,
  createM7PortableHistoryV6,
  parseM7PortableArchive,
  serializeM7PortableArchive,
  validateM7ArchiveState,
  validateM7DurableHeaderV6,
  validateM7PortableHistoryV6,
  type M7DurableHeaderV6,
  type M7PortableHistoryV6,
  type M7WorldUpgradedEvent,
} from './m7Archive';
import {
  createM6MigrationRegistry,
  migrateM6PortableWorldToM7,
  migrateM6WorldToM7,
  type M7MigrationResult,
} from './m7Migration';

export const M7_INDEXEDDB_DATABASE_NAME = 'shinobi-chronicles-m7';
export const M7_INDEXEDDB_DATABASE_VERSION = 1;
export const M7_INDEXEDDB_OBJECT_STORE = 'm7Worlds';

const WORLDS = M7_INDEXEDDB_OBJECT_STORE;
const CHECKPOINTS = 'm7Checkpoints';
const QUARANTINE = 'm7Quarantine';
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

export interface M7SaveStoreOptions {
  readonly indexedDB?: IDBFactory;
  readonly dbName?: string;
  /** M7 store has no wall-clock default: the app owns Date.now(). */
  readonly now: () => number;
  readonly maxCheckpoints?: number;
}

export interface M7SaveOptions {
  readonly expectedPreviousRevision: number | null;
}

export interface M7SaveOutcome {
  readonly worldId: string;
  readonly revision: number;
  readonly checksum: string;
  readonly savedAtEpochMs: number;
  readonly checkpointCreated: boolean;
}

export interface M7LoadedWorld {
  readonly status: 'loaded';
  readonly worldId: string;
  readonly revision: number;
  readonly state: M7WorldState;
  readonly header: M7DurableHeaderV6;
  readonly history: M7PortableHistoryV6;
  readonly checksum: string;
  readonly savedAtEpochMs: number;
}

export interface M7RecoveredWorld {
  readonly status: 'recovered';
  readonly worldId: string;
  readonly revision: number;
  readonly state: M7WorldState;
  readonly header: M7DurableHeaderV6;
  readonly history: M7PortableHistoryV6;
  readonly checksum: string;
  readonly savedAtEpochMs: number;
  readonly quarantined: boolean;
}

export interface M7CorruptWorld {
  readonly status: 'corrupt';
  readonly worldId: string;
  readonly problems: readonly string[];
}

export type M7LoadResult =
  | M7LoadedWorld
  | M7RecoveredWorld
  | M7CorruptWorld
  | { readonly status: 'empty' };

export interface M7WorldListItem {
  readonly worldId: string;
  readonly revision: number;
  readonly savedAtEpochMs: number;
  readonly compatibility: 'current' | 'corrupt';
}

export interface M7StoredMigrationOutcome {
  readonly worldId: string;
  readonly state: M7WorldState;
  readonly header: M7DurableHeaderV6;
  readonly history: M7PortableHistoryV6;
  readonly marker: M7WorldUpgradedEvent;
  readonly alreadyMigrated: boolean;
  readonly migrationId: string;
  readonly sourceWorldId: string;
}

export class M7SaveConflictError extends Error {
  constructor(readonly expectedRevision: number | null, readonly currentRevision: number | null) {
    super(`M7 save conflict: expected revision ${expectedRevision ?? 'none'} but found ${currentRevision ?? 'none'}`);
    this.name = 'M7SaveConflictError';
  }
}

export class M7MigrationConflictError extends Error {
  constructor(readonly sourceWorldId: string, detail = 'a different migration already exists for this source') {
    super(`M7 migration conflict for ${sourceWorldId}: ${detail}`);
    this.name = 'M7MigrationConflictError';
  }
}

type ValidatedRecord = {
  readonly state: M7WorldState;
  readonly header: M7DurableHeaderV6;
  readonly history: M7PortableHistoryV6;
  readonly checksum: string;
  readonly savedAtEpochMs: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('M7 IndexedDB request failed'));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('M7 IndexedDB transaction failed'));
    transaction.onabort = () => reject(transaction.error ?? new Error('M7 IndexedDB transaction aborted'));
  });
}

function requireM7Registry(registry: ContentRegistry): void {
  const manifest = registry.manifest();
  if (!manifest.packs.some((pack) => pack.id === M7_CONTENT_PACK_ID && pack.version === M7_CONTENT_VERSION)) {
    throw new Error(`M7 store requires a registry with the ${M7_CONTENT_PACK_ID}@${M7_CONTENT_VERSION} pack`);
  }
}

function buildDurableParts(
  state: M7WorldState,
  rawEvents: readonly unknown[],
): { readonly header: M7DurableHeaderV6; readonly history: M7PortableHistoryV6 } {
  const marker = rawEvents.find((event) => isRecord(event)
    && event.sequence === state.worldUpgradedSequence
    && event.type === 'world_upgraded'
    && event.eventFormatVersion === M7_EVENT_FORMAT_VERSION) as unknown as
    M7WorldUpgradedEvent | undefined;
  if (!marker || marker.type !== 'world_upgraded' || !('eventFormatVersion' in marker)
    || marker.eventFormatVersion !== M7_EVENT_FORMAT_VERSION) {
    throw new Error('M7 durable history is missing its v7 upgrade marker');
  }
  const payload = marker.payload;
  const counts = Object.fromEntries(
    M7_EVENT_BUDGET_CLASSES.map((budgetClass) => [budgetClass, 0]),
  ) as Record<M7BudgetClass, number>;
  for (const event of rawEvents) {
    if (!isRecord(event) || event.monthIndex !== state.clock.monthIndex) continue;
    const budgetClass = event.budgetClass;
    if (typeof budgetClass === 'string' && M7_EVENT_BUDGET_CLASSES.includes(budgetClass as M7BudgetClass)) {
      counts[budgetClass as M7BudgetClass] += 1;
    }
  }
  const history = createM7PortableHistoryV6({
    formatVersion: M7_PORTABLE_HISTORY_FORMAT_VERSION,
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
    events: rawEvents as M7ArchiveEvent[],
  });
  const header = createM7DurableHeaderV6({
    worldId: state.worldId,
    formatVersion: M7_DURABLE_FORMAT_VERSION,
    engineVersion: M7_ENGINE_VERSION,
    schemaVersion: M7_SCHEMA_VERSION,
    hashAlgorithm: HASH_VERSION,
    seed: state.seed,
    revision: state.revision,
    origin: state.origin as M7DurableHeaderV6['origin'],
    contentVersion: M7_CONTENT_PACK_VERSION,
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
  requireM7Registry(registry);
  const recordResult = storedRecordSchema.safeParse(raw);
  if (!recordResult.success) throw new Error('Stored M7 world record is malformed');
  const record = recordResult.data;
  if (record.worldId !== worldId) throw new Error('Stored M7 world record belongs to another world');
  const header = validateM7DurableHeaderV6(record.header);
  const history = validateM7PortableHistoryV6(record.history, { header });
  const state = validateM7ArchiveState(record.state, history, { content: m7Content(registry) }, header);
  if (state.worldId !== record.worldId || state.revision !== record.revision
    || hashCanonical(state) !== record.stateChecksum) {
    throw new Error('Stored M7 state checksum or head metadata is invalid');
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

class IndexedDbM7SaveStore {
  private readonly factory: IDBFactory;
  private readonly dbName: string;
  private readonly now: () => number;
  private readonly maxCheckpoints: number;
  private database: Promise<IDBDatabase> | undefined;

  constructor(options: M7SaveStoreOptions) {
    const factory = options.indexedDB ?? globalThis.indexedDB;
    if (!factory) throw new Error('IndexedDB is not available in this environment');
    if (typeof options.now !== 'function') throw new Error('M7 save store requires an explicit now() clock');
    this.factory = factory;
    this.dbName = options.dbName ?? M7_INDEXEDDB_DATABASE_NAME;
    this.now = options.now;
    this.maxCheckpoints = Math.max(1, Math.trunc(options.maxCheckpoints ?? 3));
  }

  private getDatabase(): Promise<IDBDatabase> {
    this.database ??= new Promise((resolve, reject) => {
      const request = this.factory.open(this.dbName, M7_INDEXEDDB_DATABASE_VERSION);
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
      request.onerror = () => reject(request.error ?? new Error('Could not open M7 IndexedDB'));
    });
    return this.database;
  }

  async save(
    rawState: M7WorldState,
    events: readonly unknown[],
    registry: ContentRegistry,
    options: M7SaveOptions,
  ): Promise<M7SaveOutcome> {
    requireM7Registry(registry);
    const content = m7Content(registry);
    const parsed = createM7WorldStateSchema(content).safeParse(rawState);
    if (!parsed.success) throw new Error('Cannot save an invalid M7 world state');
    const state = parsed.data as unknown as M7WorldState;
    const { header, history } = buildDurableParts(state, events);
    const validatedHistory = validateM7PortableHistoryV6(history, { header });
    validateM7ArchiveState(state, validatedHistory, { content }, header);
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
      request.onerror = () => fail(request.error ?? new Error('M7 save head lookup failed'));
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
                `Refusing to save over a damaged M7 head: ${error instanceof Error ? error.message : String(error)}`,
                { cause: error },
              );
            }
            currentRevision = validated.state.revision;
            if (options.expectedPreviousRevision !== currentRevision) {
              throw new M7SaveConflictError(options.expectedPreviousRevision, currentRevision);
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
            throw new M7SaveConflictError(options.expectedPreviousRevision, null);
          }
          worlds.put(record);
          const prune = checkpoints.index('worldId').getAll(state.worldId);
          prune.onerror = () => fail(prune.error ?? new Error('M7 checkpoint retention lookup failed'));
          prune.onsuccess = () => {
            try {
              const existingCheckpoints = (prune.result as Array<{ checkpointId: string; revision: number }>)
                .slice()
                .sort((left, right) => right.revision - left.revision);
              for (const stale of existingCheckpoints.slice(this.maxCheckpoints)) {
                checkpoints.delete(stale.checkpointId);
              }
            } catch (error) {
              fail(error);
            }
          };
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

  async loadM7(worldId: string, registry: ContentRegistry): Promise<M7LoadResult> {
    requireM7Registry(registry);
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
      problems: problems.length > 0 ? problems : ['no valid M7 head or checkpoint exists'],
    };
  }

  async readArchivedEvents(worldId: string, registry: ContentRegistry): Promise<readonly M7ArchiveEvent[]> {
    const loaded = await this.loadM7(worldId, registry);
    if (loaded.status === 'empty') return [];
    if (loaded.status === 'loaded' || loaded.status === 'recovered') return loaded.history.events;
    throw new Error(`Cannot read the M7 durable archive: ${loaded.problems.join('; ')}`);
  }

  async listWorlds(registry: ContentRegistry): Promise<M7WorldListItem[]> {
    requireM7Registry(registry);
    const database = await this.getDatabase();
    const transaction = database.transaction(WORLDS, 'readonly');
    const done = transactionDone(transaction);
    const rawRecords = await requestResult<unknown[]>(transaction.objectStore(WORLDS).getAll());
    await done;
    const items: M7WorldListItem[] = [];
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
    const loaded = await this.loadM7(worldId, registry);
    if (loaded.status === 'empty') throw new Error(`No stored M7 world exists for ${worldId}`);
    if (loaded.status === 'corrupt') {
      throw new Error(`Cannot export a corrupt M7 world: ${loaded.problems.join('; ')}`);
    }
    const archive = createM7PortableArchive(
      loaded.state,
      exportedAtEpochMs,
      loaded.history.events,
      { content: m7Content(registry) },
    );
    return serializeM7PortableArchive(archive);
  }

  async installPortableArchive(text: string, registry: ContentRegistry): Promise<M7WorldState> {
    requireM7Registry(registry);
    const contents = parseM7PortableArchive(text, { content: m7Content(registry) });
    try {
      await this.save(contents.state, contents.objectiveEvents, registry, { expectedPreviousRevision: null });
    } catch (error) {
      if (!(error instanceof M7SaveConflictError)) throw error;
      const existing = await this.loadM7(contents.state.worldId, registry);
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
    migration: M7MigrationResult,
    sourceWorldId: string,
    registry: ContentRegistry,
  ): Promise<M7StoredMigrationOutcome> {
    requireM7Registry(registry);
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
    return new Promise<M7StoredMigrationOutcome>((resolve, reject) => {
      const transaction = database.transaction(WORLDS, 'readwrite');
      const worlds = transaction.objectStore(WORLDS);
      let failure: Error | undefined;
      let outcome: M7StoredMigrationOutcome | undefined;
      const fail = (error: unknown) => {
        if (failure) return;
        failure = error instanceof Error ? error : new Error(String(error));
        try { transaction.abort(); } catch { /* already inactive */ }
      };
      transactionDone(transaction).then(
        () => {
          if (failure) reject(failure);
          else if (outcome) resolve(outcome);
          else reject(new Error('M7 migration transaction completed without a result'));
        },
        (error: unknown) => reject(failure ?? error),
      );
      const request = worlds.getAll();
      request.onerror = () => fail(request.error ?? new Error('M7 migration target lookup failed'));
      request.onsuccess = () => {
        try {
          const all = request.result as unknown[];
          const existingTarget = all.find((raw) => isRecord(raw) && raw.worldId === migration.state.worldId);
          if (existingTarget !== undefined) {
            const validated = validateStoredRecord(existingTarget, migration.state.worldId, registry);
            if (validated.header.migrationId !== migration.migrationId
              || validated.header.sourceWorldId !== sourceWorldId
              || validated.header.sourceHistoryDigest !== migration.sourceHistoryDigest) {
              throw new M7MigrationConflictError(sourceWorldId, 'the stored target does not carry this migration identity');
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
              throw new M7MigrationConflictError(sourceWorldId, 'the source world already has a different migration');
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
   * Migrates a stored M6 world from the frozen `shinobi-chronicles-m6`
   * database into this M7 store. The M6 database is opened read-only by this
   * call path (only `loadM6` is used), so the source bytes stay in the M6
   * store unchanged; one atomic M7 transaction writes the final M7 world.
   */
  async migrateStoredM6World(
    sourceWorldId: string,
    registry: ContentRegistry = createM7ContentRegistry(),
  ): Promise<M7StoredMigrationOutcome> {
    requireM7Registry(registry);
    const m6Registry = createM6MigrationRegistry(registry);
    const m6Store = openM6SaveStore({ indexedDB: this.factory, now: () => this.now() });
    try {
      const loaded = await m6Store.loadM6(sourceWorldId, m6Registry);
      if (loaded.status !== 'loaded') {
        throw new Error(`No stored M6 world exists for ${sourceWorldId} (${loaded.status})`);
      }
      const migration = migrateM6WorldToM7(loaded.state, loaded.history.events, { registry });
      return await this.commitMigration(migration, sourceWorldId, registry);
    } finally {
      m6Store.close();
    }
  }

  async migratePortableM6World(
    text: string,
    registry: ContentRegistry = createM7ContentRegistry(),
  ): Promise<M7StoredMigrationOutcome> {
    requireM7Registry(registry);
    const migration = migrateM6PortableWorldToM7(text, { registry });
    return this.commitMigration(migration, migration.sourceWorldId, registry);
  }

  close(): void {
    void this.database?.then((database) => database.close(), () => undefined);
  }
}

export interface M7SaveStore {
  save(state: M7WorldState, events: readonly unknown[], registry: ContentRegistry, options: M7SaveOptions): Promise<M7SaveOutcome>;
  loadM7(worldId: string, registry: ContentRegistry): Promise<M7LoadResult>;
  readArchivedEvents(worldId: string, registry: ContentRegistry): Promise<readonly M7ArchiveEvent[]>;
  listWorlds(registry: ContentRegistry): Promise<M7WorldListItem[]>;
  exportPortableArchive(worldId: string, registry: ContentRegistry, exportedAtEpochMs?: number): Promise<string>;
  installPortableArchive(text: string, registry: ContentRegistry): Promise<M7WorldState>;
  migrateStoredM6World(sourceWorldId: string, registry?: ContentRegistry): Promise<M7StoredMigrationOutcome>;
  migratePortableM6World(text: string, registry?: ContentRegistry): Promise<M7StoredMigrationOutcome>;
  close(): void;
}

export function openM7SaveStore(options: M7SaveStoreOptions): M7SaveStore {
  return new IndexedDbM7SaveStore(options);
}
