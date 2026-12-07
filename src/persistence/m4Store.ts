import { z } from 'zod';

import {
  M4_CONTENT_VERSION,
  M4_DURABLE_HEADER_FORMAT_VERSION,
  M4_PORTABLE_HISTORY_FORMAT_VERSION,
  createM4DurableHeaderV3,
  createM4PortableArchive,
  createM4PortableHistoryV3,
  parseM4PortableArchive,
  serializeM4PortableArchive,
  validateM4ArchiveState,
  validateM4DurableHeaderV3,
  validateM4PortableHistoryV3,
  type M4DurableHeaderV3,
  type M4PortableHistoryV3,
} from './m4Archive';
import { m4Content } from '../simulation/core/m4Content';
import { HASH_VERSION, hashCanonical } from '../simulation/core/hash';
import type { ContentRegistry } from '../simulation/core/registry';
import { M4_ENGINE_VERSION, M4_EVENT_BUDGET_CLASSES, M4_SCHEMA_VERSION, type M4ArchiveEvent } from '../simulation/core/m4Types';
import { createM4WorldStateSchema, type M4WorldState } from '../simulation/core/m4State';

const DATABASE_VERSION = 1;
const WORLDS = 'm4Worlds';
const ID = z.string().min(1).max(64);

const storedRecordSchema = z.object({
  worldId: ID,
  revision: z.number().int().nonnegative(),
  savedAtEpochMs: z.number().int().nonnegative(),
  state: z.unknown(),
  stateChecksum: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  header: z.unknown(),
  history: z.unknown(),
}).strict();

export interface M4SaveStoreOptions {
  readonly indexedDB?: IDBFactory;
  readonly dbName?: string;
  readonly now?: () => number;
}

export interface M4SaveOptions {
  readonly expectedPreviousRevision: number | null;
}

export interface M4StoredWorld {
  readonly state: M4WorldState;
  readonly header: M4DurableHeaderV3;
  readonly history: M4PortableHistoryV3;
}

export class M4SaveConflictError extends Error {
  constructor(readonly expectedRevision: number | null, readonly currentRevision: number | null) {
    super(`M4 save conflict: expected revision ${expectedRevision ?? 'none'} but found ${currentRevision ?? 'none'}`);
    this.name = 'M4SaveConflictError';
  }
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('M4 IndexedDB request failed'));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('M4 IndexedDB transaction failed'));
    transaction.onabort = () => reject(transaction.error ?? new Error('M4 IndexedDB transaction aborted'));
  });
}

function validationOptions(registry: ContentRegistry): { readonly officeProvinceById: Readonly<Record<string, string>> } {
  const content = m4Content(registry);
  const officeProvinceById: Record<string, string> = {};
  for (const office of registry.m3Map().offices) {
    const provinceId = content.combatProvinceByOffice(office.officeId);
    if (provinceId === null) throw new Error(`M4 content lacks a province for ${office.officeId}`);
    officeProvinceById[office.officeId] = provinceId;
  }
  return { officeProvinceById };
}

function buildDurableParts(
  state: M4WorldState,
  rawEvents: readonly unknown[],
): { readonly history: M4PortableHistoryV3; readonly header: M4DurableHeaderV3 } {
  const marker = rawEvents.find((event) => typeof event === 'object' && event !== null
    && 'sequence' in event && event.sequence === state.worldUpgradedSequence
    && 'type' in event && event.type === 'world_upgraded') as M4ArchiveEvent | undefined;
  if (!marker || marker.type !== 'world_upgraded') throw new Error('M4 durable history is missing its upgrade marker');
  const payload = marker.payload;
  const counts = Object.fromEntries(M4_EVENT_BUDGET_CLASSES.map((budgetClass) => [budgetClass, 0])) as Record<
    (typeof M4_EVENT_BUDGET_CLASSES)[number], number
  >;
  for (const event of rawEvents) {
    if (typeof event !== 'object' || event === null || !('budgetClass' in event)
      || !('monthIndex' in event) || event.monthIndex !== state.clock.monthIndex) continue;
    counts[event.budgetClass as keyof typeof counts] += 1;
  }
  const history = createM4PortableHistoryV3({
    formatVersion: M4_PORTABLE_HISTORY_FORMAT_VERSION,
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
    events: rawEvents as M4ArchiveEvent[],
  });
  const header = createM4DurableHeaderV3({
    worldId: state.worldId,
    formatVersion: M4_DURABLE_HEADER_FORMAT_VERSION,
    engineVersion: M4_ENGINE_VERSION,
    schemaVersion: M4_SCHEMA_VERSION,
    hashAlgorithm: HASH_VERSION,
    seed: state.seed,
    revision: state.revision,
    origin: state.origin as M4DurableHeaderV3['origin'],
    contentVersion: M4_CONTENT_VERSION,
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
  return { history, header };
}

class IndexedDbM4SaveStore {
  private readonly factory: IDBFactory;
  private readonly dbName: string;
  private readonly now: () => number;
  private database: Promise<IDBDatabase> | undefined;

  constructor(options: M4SaveStoreOptions) {
    const factory = options.indexedDB ?? globalThis.indexedDB;
    if (!factory) throw new Error('IndexedDB is not available in this environment');
    this.factory = factory;
    this.dbName = options.dbName ?? 'shinobi-chronicles-m4';
    this.now = options.now ?? (() => Date.now());
  }

  private getDatabase(): Promise<IDBDatabase> {
    this.database ??= new Promise((resolve, reject) => {
      const request = this.factory.open(this.dbName, DATABASE_VERSION);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(WORLDS)) request.result.createObjectStore(WORLDS, { keyPath: 'worldId' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('Could not open M4 IndexedDB'));
    });
    return this.database;
  }

  async save(
    rawState: M4WorldState,
    events: readonly unknown[],
    registry: ContentRegistry,
    options: M4SaveOptions,
  ): Promise<void> {
    const validation = validationOptions(registry);
    const parsed = createM4WorldStateSchema(validation.officeProvinceById).safeParse(rawState);
    if (!parsed.success) throw new Error('Cannot save an invalid M4 world state');
    const state = parsed.data;
    const { history, header } = buildDurableParts(state, events);
    validateM4ArchiveState(state, history, validation, header);
    const record = {
      worldId: state.worldId,
      revision: state.revision,
      savedAtEpochMs: this.now(),
      state,
      stateChecksum: hashCanonical(state),
      header,
      history,
    };
    const database = await this.getDatabase();
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(WORLDS, 'readwrite');
      const done = transactionDone(transaction);
      const store = transaction.objectStore(WORLDS);
      const request = store.get(state.worldId);
      let failure: Error | null = null;
      request.onsuccess = () => {
        const current = request.result as { revision?: unknown } | undefined;
        const currentRevision = typeof current?.revision === 'number' ? current.revision : null;
        if (currentRevision !== options.expectedPreviousRevision) {
          failure = new M4SaveConflictError(options.expectedPreviousRevision, currentRevision);
          transaction.abort();
          return;
        }
        store.put(record);
      };
      request.onerror = () => transaction.abort();
      void done.then(resolve, (error: unknown) => reject(failure ?? error));
    });
  }

  async loadM4(worldId: string, registry: ContentRegistry): Promise<M4StoredWorld | null> {
    const database = await this.getDatabase();
    const transaction = database.transaction(WORLDS, 'readonly');
    const done = transactionDone(transaction);
    const raw = await requestResult<unknown>(transaction.objectStore(WORLDS).get(worldId));
    await done;
    if (raw === undefined) return null;
    const recordResult = storedRecordSchema.safeParse(raw);
    if (!recordResult.success || recordResult.data.worldId !== worldId) throw new Error('Stored M4 world record is malformed');
    const record = recordResult.data;
    const header = validateM4DurableHeaderV3(record.header);
    const history = validateM4PortableHistoryV3(record.history, { header });
    const validation = validationOptions(registry);
    const state = validateM4ArchiveState(record.state, history, validation, header);
    if (state.worldId !== record.worldId || state.revision !== record.revision || hashCanonical(state) !== record.stateChecksum) {
      throw new Error('Stored M4 state checksum or head metadata is invalid');
    }
    return { state, header, history };
  }

  async readArchivedEvents(worldId: string, registry: ContentRegistry): Promise<readonly M4ArchiveEvent[]> {
    return (await this.loadM4(worldId, registry))?.history.events ?? [];
  }

  async exportPortableArchive(worldId: string, registry: ContentRegistry, exportedAtEpochMs = this.now()): Promise<string> {
    const loaded = await this.loadM4(worldId, registry);
    if (!loaded) throw new Error(`No stored M4 world exists for ${worldId}`);
    const archive = createM4PortableArchive(loaded.state, exportedAtEpochMs, loaded.history.events, validationOptions(registry));
    return serializeM4PortableArchive(archive);
  }

  async installPortableArchive(text: string, registry: ContentRegistry): Promise<M4WorldState> {
    const contents = parseM4PortableArchive(text, validationOptions(registry));
    try {
      await this.save(contents.state, contents.objectiveEvents, registry, { expectedPreviousRevision: null });
    } catch (error) {
      if (!(error instanceof M4SaveConflictError)) throw error;
      const existing = await this.loadM4(contents.state.worldId, registry);
      if (!existing || hashCanonical(existing.state) !== hashCanonical(contents.state)
        || hashCanonical(existing.history.events) !== hashCanonical(contents.objectiveEvents)) throw error;
      return existing.state;
    }
    return contents.state;
  }

  close(): void {
    void this.database?.then((database) => database.close(), () => undefined);
  }
}

export interface M4SaveStore {
  save(state: M4WorldState, events: readonly unknown[], registry: ContentRegistry, options: M4SaveOptions): Promise<void>;
  loadM4(worldId: string, registry: ContentRegistry): Promise<M4StoredWorld | null>;
  readArchivedEvents(worldId: string, registry: ContentRegistry): Promise<readonly M4ArchiveEvent[]>;
  exportPortableArchive(worldId: string, registry: ContentRegistry, exportedAtEpochMs?: number): Promise<string>;
  installPortableArchive(text: string, registry: ContentRegistry): Promise<M4WorldState>;
  close(): void;
}

export function openM4SaveStore(options: M4SaveStoreOptions = {}): M4SaveStore {
  return new IndexedDbM4SaveStore(options);
}
