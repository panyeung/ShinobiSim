import {
  ArchiveError,
  MAX_ARCHIVE_BYTES,
  M3_OBJECTIVE_ARCHIVE_HEADER_FORMAT_VERSION,
  checkM3ArchiveMonthBudget,
  createM3PortableArchive,
  parseM3PortableArchive,
  serializeM3PortableArchive,
  summarizeValidatedM3ArchiveMonth,
  validateArchiveCausalRefs,
  validateObjectiveProjectionRefs,
  type M3ObjectiveArchiveHeaderV2,
  type M3PortableArchive,
} from './archive';
import { MAX_MONTH_INDEX } from '../simulation/core/clock';
import { HASH_VERSION, hashCanonical } from '../simulation/core/hash';
import { compareStableIds } from '../simulation/core/ids';
import { checkM3EventBudget, M3_MAX_ACTIVE_CONTRACTS, type M3BudgetEmission } from '../simulation/core/m3Budget';
import { hashWorldState } from '../simulation/core/state';
import { createM3MapRegistry, type ContentRegistry } from '../simulation/core/registry';
import {
  M3_ENGINE_VERSION,
  M3_SCHEMA_VERSION,
  m3ArchiveEventSchema,
  m3WorldStateSchema,
  type AnyWorldEvent,
  type M3WorldEvent,
  type M3WorldState,
  type WorldEvent,
} from '../simulation/core/types';
import {
  migrateM2SourceToM3,
  migratedSourceDigest,
  type M2ToM3Migration,
} from './m3Migration';
import {
  parseM2PortableSource,
  validateM2StoredSource,
  type M2SourceSnapshot,
} from './m3Source';

const DB_VERSION = 3;
const WORLDS_STORE = 'worlds';
const CHECKPOINTS_STORE = 'checkpoints';
const QUARANTINE_STORE = 'quarantine';
const LEGACY_BACKUPS_STORE = 'legacyBackups';
const OBJECTIVE_ARCHIVES_STORE = 'objectiveArchives';
const OBJECTIVE_EVENTS_STORE = 'objectiveEvents';

const SOURCE_INDEX_PREFIX = 'm3-migration:';
// The frozen schema-3 database has no dedicated migration-index store, so the
// unique source index lives under a reserved key in the durable legacy-backup
// store. Its key is written in the same transaction as the target head and
// archive, which gives concurrent migrations one atomic arbiter.

export function m3SourceIndexKey(sourceWorldId: string): string {
  return `${SOURCE_INDEX_PREFIX}${sourceWorldId}`;
}

export interface M3SaveStoreOptions {
  readonly indexedDB?: IDBFactory;
  readonly dbName?: string;
  readonly now?: () => number;
}

export interface M3SaveOptions {
  readonly expectedPreviousRevision?: number | null;
}

export interface M3StoredArchive {
  readonly format: 'shinobi-chronicles-save';
  readonly formatVersion: 1;
  readonly hashAlgorithm: typeof HASH_VERSION;
  readonly engineVersion: typeof M3_ENGINE_VERSION;
  readonly contentManifestHash: string;
  readonly checksum: string;
  readonly exportedAtEpochMs: number;
  readonly state: M3WorldState;
}

export interface M3StoredWorldRecord {
  readonly worldId: string;
  readonly revision: number;
  readonly savedAtEpochMs: number;
  readonly archive: M3StoredArchive;
  readonly migrationSourceId?: string;
  readonly sourceDigest?: string;
}

interface M3SourceIndexRecord {
  readonly worldId: string;
  readonly sourceWorldId: string;
  readonly digest: string;
  readonly targetWorldId: string;
  readonly stateChecksum: string;
  readonly historyChecksum: string;
  readonly engineVersion: string;
  readonly schemaVersion: number;
  readonly savedAtEpochMs: number;
}

export interface M3EventBatch {
  readonly worldId: string;
  readonly firstSequence: number;
  readonly lastSequence: number;
  readonly revisionBefore: number;
  readonly revisionAfter: number;
  readonly kind: 'bootstrap' | 'migration' | 'command' | 'month';
  readonly operationId: string;
  readonly events: readonly AnyWorldEvent[];
  readonly checksum: string;
}

export interface M3MigrationOutcome {
  readonly worldId: string;
  readonly state: M3WorldState;
  readonly alreadyMigrated: boolean;
  readonly sourceDigest: string;
}

export interface M3InstallOutcome {
  readonly worldId: string;
  readonly revision: number;
  readonly installed: boolean;
}

export interface M3SaveOutcome {
  readonly worldId: string;
  readonly revision: number;
  readonly checksum: string;
  readonly savedAtEpochMs: number;
}

export interface M3ArchivedContractFactsRequest {
  readonly contractId: string;
  readonly deliveryId?: string;
}

export interface M3ArchivedContractFacts {
  readonly headRevision: number;
  readonly terminalSettlement: Extract<AnyWorldEvent, { type: 'contract_settled' }> | null;
  readonly deliveryReceipt: Extract<AnyWorldEvent, { type: 'resources_transferred' }> | null;
}

export function retainedM3LedgerSuffixCount(
  ledger: readonly { readonly monthIndex: number }[],
  targetMonthIndex: number,
  targetMonthStatus: 'current' | 'next',
): number {
  return targetMonthStatus === 'current'
    ? ledger.length
    : ledger.filter((entry) => entry.monthIndex >= targetMonthIndex - 1).length;
}

/**
 * Durable, serializable inputs the engine needs to run the frozen budget guards
 * before staging a command. `monthIndex` is either the current complete month
 * (public command) or the immediately following not-yet-started month (advance).
 * No event history is returned.
 */
export interface M3ArchiveBudgetContext {
  readonly monthIndex: number;
  readonly targetMonthStatus: 'current' | 'next';
  readonly legacyEventCount: number;
  readonly emissions: readonly M3BudgetEmission[];
  readonly activeContractIdsAtMonthEntry: readonly string[];
  readonly ledgerEntryCount: number;
  readonly retainedLedgerSuffixCount: number;
}

/** One revision-bound archive read; facts follow request order and budget data is plain JSON. */
export interface M3ArchiveContextSnapshot {
  readonly worldId: string;
  readonly headRevision: number;
  readonly facts: readonly M3ArchivedContractFacts[];
  readonly budget: M3ArchiveBudgetContext;
}

export type M3LoadResult =
  | {
      readonly status: 'loaded';
      readonly worldId: string;
      readonly revision: number;
      readonly state: M3WorldState;
      readonly checksum: string;
      readonly savedAtEpochMs: number;
    }
  | { readonly status: 'empty' }
  | { readonly status: 'incompatible'; readonly worldId: string; readonly storedEngineVersion: string; readonly storedSchemaVersion: number }
  | { readonly status: 'corrupt'; readonly worldId: string; readonly problems: readonly string[] };

export class M3MigrationConflictError extends Error {
  readonly code = 'MIGRATION_CONFLICT';

  constructor(readonly sourceWorldId: string, detail = 'a different source snapshot already owns this migration identity') {
    super(`Cannot migrate ${sourceWorldId}: ${detail}. No target data was written.`);
    this.name = 'M3MigrationConflictError';
  }
}

export class M3ImportConflictError extends Error {
  readonly code = 'IMPORT_CONFLICT';

  constructor(readonly worldId: string, detail = 'a conflicting world already uses this identity') {
    super(`Cannot import ${worldId}: ${detail}. The existing world was left unchanged.`);
    this.name = 'M3ImportConflictError';
  }
}

export class M3SaveConflictError extends Error {
  readonly code = 'SAVE_CONFLICT';

  constructor(readonly expectedRevision: number | null, readonly currentRevision: number | null) {
    super(`Save conflict: expected head revision ${expectedRevision ?? 'none'} but the stored head is ${currentRevision ?? 'none'}`);
    this.name = 'M3SaveConflictError';
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed'));
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction was aborted'));
  });
}

function openDatabase(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(WORLDS_STORE)) {
        database.createObjectStore(WORLDS_STORE, { keyPath: 'worldId' });
      }
      if (!database.objectStoreNames.contains(CHECKPOINTS_STORE)) {
        const checkpoints = database.createObjectStore(CHECKPOINTS_STORE, { keyPath: 'checkpointId' });
        checkpoints.createIndex('worldId', 'worldId');
      }
      if (!database.objectStoreNames.contains(QUARANTINE_STORE)) {
        database.createObjectStore(QUARANTINE_STORE, { autoIncrement: true });
      }
      if (!database.objectStoreNames.contains(LEGACY_BACKUPS_STORE)) {
        database.createObjectStore(LEGACY_BACKUPS_STORE, { keyPath: 'worldId' });
      }
      if (!database.objectStoreNames.contains(OBJECTIVE_ARCHIVES_STORE)) {
        database.createObjectStore(OBJECTIVE_ARCHIVES_STORE, { keyPath: 'worldId' });
      }
      if (!database.objectStoreNames.contains(OBJECTIVE_EVENTS_STORE)) {
        const batches = database.createObjectStore(OBJECTIVE_EVENTS_STORE, { keyPath: ['worldId', 'firstSequence'] });
        batches.createIndex('worldId', 'worldId');
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open the save database'));
  });
}

function assertM3HistoryValid(state: M3WorldState, events: readonly AnyWorldEvent[]): AnyWorldEvent[] {
  const floor = state.archiveFloorSequence;
  const head = state.eventSequence;
  if (state.legacyEventsUnavailable !== floor - 1) {
    throw new ArchiveError('IMPORT_INVALID_STATE', 'M3 history unavailable count does not match its floor');
  }
  if (events.length !== head - floor + 1) {
    throw new ArchiveError('IMPORT_INVALID_STATE', `M3 history has ${events.length} events but the range ${floor}..${head} needs ${head - floor + 1}`);
  }
  const parsed: AnyWorldEvent[] = [];
  for (let index = 0; index < events.length; index += 1) {
    const expectedSequence = floor + index;
    const result = m3ArchiveEventSchema.safeParse(events[index]);
    if (!result.success) {
      throw new ArchiveError('IMPORT_INVALID_STATE', `M3 history event at sequence ${expectedSequence} is invalid`);
    }
    if (result.data.sequence !== expectedSequence) {
      throw new ArchiveError('IMPORT_INVALID_STATE', `M3 history is not contiguous at sequence ${expectedSequence}`);
    }
    if (index > 0 && parsed[index - 1]!.monthIndex > result.data.monthIndex) {
      throw new ArchiveError('IMPORT_INVALID_STATE', `M3 history month order is invalid at sequence ${expectedSequence}`);
    }
    if (result.data.sequence >= state.contractFactsStartSequence
      && (!('eventFormatVersion' in result.data) || result.data.eventFormatVersion !== 3)) {
      throw new ArchiveError('IMPORT_INVALID_STATE', 'M2 events cannot follow the M3 fact boundary');
    }
    parsed.push(result.data);
  }
  if (state.origin !== 'new') {
    // A migrated world pins its contract facts to the `world_migrated` marker.
    // Checking only the v3 format of later events would let a tampered boundary
    // move forward and silently omit the earlier contract facts.
    const boundaryEvent = parsed.find((event) => event.sequence === state.contractFactsStartSequence);
    if (
      !boundaryEvent
      || boundaryEvent.type !== 'world_migrated'
      || !('eventFormatVersion' in boundaryEvent)
      || boundaryEvent.eventFormatVersion !== 3
    ) {
      throw new ArchiveError('IMPORT_INVALID_STATE', 'Migrated M3 history must start contract facts at its world_migrated marker');
    }
  }
  const causalProblems = validateArchiveCausalRefs([], parsed as unknown as WorldEvent[]);
  if (causalProblems.length > 0) {
    throw new ArchiveError('IMPORT_INVALID_STATE', `M3 history has invalid causal references: ${causalProblems.join('; ')}`);
  }
  const projectionProblems = validateObjectiveProjectionRefs(
    state as unknown as Parameters<typeof validateObjectiveProjectionRefs>[0],
    parsed,
    state.migrationSource === undefined ? undefined : state.archiveFloorSequence,
  );
  if (projectionProblems.length > 0) {
    throw new ArchiveError('IMPORT_INVALID_STATE', `M3 history does not match its state: ${projectionProblems.join('; ')}`);
  }
  const rolling = state.events;
  if (rolling.length > parsed.length) {
    throw new ArchiveError('IMPORT_INVALID_STATE', 'M3 history is shorter than the rolling state window');
  }
  const suffix = parsed.slice(parsed.length - rolling.length);
  if (hashCanonical(suffix as unknown[]) !== hashCanonical(rolling as unknown[])) {
    throw new ArchiveError('IMPORT_INVALID_STATE', 'M3 rolling state events do not match the history suffix');
  }
  const monthEvents = parsed.filter((event) => event.monthIndex === state.clock.monthIndex);
  if (state.currentMonthEventCount !== monthEvents.length) {
    throw new ArchiveError('IMPORT_INVALID_STATE', 'M3 current-month event counter does not match complete history');
  }
  if (state.currentMonthBirthCount !== monthEvents.filter((event) => event.type === 'character_born').length) {
    throw new ArchiveError('IMPORT_INVALID_STATE', 'M3 current-month birth counter does not match complete history');
  }
  return parsed;
}

function headerFor(state: M3WorldState): M3ObjectiveArchiveHeaderV2 {
  return {
    worldId: state.worldId,
    formatVersion: M3_OBJECTIVE_ARCHIVE_HEADER_FORMAT_VERSION,
    archiveFloorSequence: state.archiveFloorSequence,
    headSequence: state.eventSequence,
    legacyEventsUnavailable: state.legacyEventsUnavailable,
    contractFactsStartSequence: state.contractFactsStartSequence,
  };
}

function validateHeaderAgainstState(header: unknown, state: M3WorldState): M3ObjectiveArchiveHeaderV2 {
  if (!isObject(header)) throw new ArchiveError('IMPORT_INVALID_STATE', 'M3 durable archive header is missing');
  if (
    header.worldId !== state.worldId
    || header.formatVersion !== M3_OBJECTIVE_ARCHIVE_HEADER_FORMAT_VERSION
    || header.archiveFloorSequence !== state.archiveFloorSequence
    || header.headSequence !== state.eventSequence
    || header.legacyEventsUnavailable !== state.legacyEventsUnavailable
    || header.contractFactsStartSequence !== state.contractFactsStartSequence
  ) {
    throw new ArchiveError('IMPORT_INVALID_STATE', 'M3 durable archive header is malformed or does not match its state');
  }
  return header as unknown as M3ObjectiveArchiveHeaderV2;
}

function createM3Batch(
  state: M3WorldState,
  events: readonly AnyWorldEvent[],
  kind: M3EventBatch['kind'],
  operationId: string,
): M3EventBatch {
  const body = {
    worldId: state.worldId,
    firstSequence: state.archiveFloorSequence,
    lastSequence: state.eventSequence,
    revisionBefore: 0,
    revisionAfter: 0,
    kind,
    operationId,
    events,
  };
  if (events.length === 0) throw new Error('M3 durable batch requires at least one event');
  for (let index = 0; index < events.length; index += 1) {
    if (events[index]!.sequence !== state.archiveFloorSequence + index) {
      throw new Error(`M3 durable batch is not contiguous at sequence ${state.archiveFloorSequence + index}`);
    }
  }
  return { ...body, checksum: hashCanonical(body as unknown) };
}

function collectBatchEvents(batchValues: readonly unknown[]): AnyWorldEvent[] {
  return [...batchValues]
    .filter(isObject)
    .sort((left, right) => Number(left.firstSequence) - Number(right.firstSequence))
    .flatMap((batch) => (Array.isArray(batch.events) ? batch.events as AnyWorldEvent[] : []));
}

function inspectM3Batches(header: M3ObjectiveArchiveHeaderV2, batchValues: readonly unknown[]): AnyWorldEvent[] {
  const ordered = [...batchValues].sort(
    (left, right) => Number(isObject(left) ? left.firstSequence : undefined) - Number(isObject(right) ? right.firstSequence : undefined),
  );
  const events: AnyWorldEvent[] = [];
  let expected = header.archiveFloorSequence;
  const committedIds = new Set<string>();
  for (const value of ordered) {
    if (!isObject(value)) throw new ArchiveError('IMPORT_INVALID_STATE', 'M3 durable archive batch is malformed');
    const { checksum, ...body } = value;
    if (hashCanonical(body as unknown) !== checksum) {
      throw new ArchiveError('IMPORT_CHECKSUM_MISMATCH', `M3 durable batch ${String(body.firstSequence)} checksum is invalid`);
    }
    if (
      body.worldId !== header.worldId
      || typeof body.firstSequence !== 'number'
      || typeof body.lastSequence !== 'number'
      || !Array.isArray(body.events)
      || body.events.length === 0
      || body.lastSequence !== body.firstSequence + body.events.length - 1
      || body.firstSequence !== expected
    ) {
      throw new ArchiveError('IMPORT_INVALID_STATE', `M3 durable batch ${String(body.firstSequence)} sequence range is invalid`);
    }
    const batchEvents: AnyWorldEvent[] = [];
    for (let index = 0; index < body.events.length; index += 1) {
      const parsed = m3ArchiveEventSchema.safeParse(body.events[index]);
      if (!parsed.success || parsed.data.sequence !== body.firstSequence + index) {
        throw new ArchiveError('IMPORT_INVALID_STATE', `M3 durable batch ${String(body.firstSequence)} has an invalid event`);
      }
      batchEvents.push(parsed.data);
    }
    const causalProblems = validateArchiveCausalRefs(committedIds, batchEvents as unknown as WorldEvent[]);
    if (causalProblems.length > 0) {
      throw new ArchiveError('IMPORT_INVALID_STATE', `M3 durable archive has invalid causal references: ${causalProblems.join('; ')}`);
    }
    for (const event of batchEvents) committedIds.add(event.id);
    events.push(...batchEvents);
    expected = body.lastSequence + 1;
  }
  if (expected - 1 !== header.headSequence) {
    throw new ArchiveError('IMPORT_INVALID_STATE', 'M3 durable archive tail does not match its header');
  }
  return events;
}

function validateM3State(value: unknown, worldId: string, registry: ContentRegistry): M3WorldState {
  if (!isObject(value)) throw new ArchiveError('IMPORT_INVALID_FORMAT', 'M3 save envelope is invalid');
  if (
    value.format !== 'shinobi-chronicles-save'
    || value.formatVersion !== 1
    || value.hashAlgorithm !== HASH_VERSION
    || value.engineVersion !== M3_ENGINE_VERSION
  ) {
    throw new ArchiveError('IMPORT_INCOMPATIBLE', 'Save is not a current M3 archive');
  }
  const parsed = m3WorldStateSchema.safeParse(value.state);
  if (!parsed.success) {
    throw new ArchiveError('IMPORT_INVALID_STATE', `M3 save state is invalid: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`);
  }
  const state = parsed.data;
  if (state.worldId !== worldId || state.engineVersion !== M3_ENGINE_VERSION || state.schemaVersion !== M3_SCHEMA_VERSION) {
    throw new ArchiveError('IMPORT_INVALID_STATE', 'M3 save state identity does not match its record');
  }
  if (registry.manifest().hash !== state.content.hash || value.contentManifestHash !== state.content.hash) {
    throw new ArchiveError('IMPORT_INCOMPATIBLE', 'M3 save content manifest is not available in this build');
  }
  if (hashWorldState(state as unknown as Parameters<typeof hashWorldState>[0]) !== value.checksum) {
    throw new ArchiveError('IMPORT_CHECKSUM_MISMATCH', 'M3 save checksum does not match its state');
  }
  return state;
}

function classifyM3Head(value: unknown, worldId: string, registry: ContentRegistry): {
  readonly state: M3WorldState;
  readonly checksum: string;
  readonly savedAtEpochMs: number;
} {
  if (!isObject(value)) throw new ArchiveError('IMPORT_INVALID_STATE', 'M3 stored head is not an object');
  if (value.worldId !== worldId) throw new ArchiveError('IMPORT_INVALID_STATE', 'M3 stored head belongs to another world');
  if (!Number.isInteger(value.revision) || (value.revision as number) < 0) {
    throw new ArchiveError('IMPORT_INVALID_STATE', 'M3 stored head revision is invalid');
  }
  if (!Number.isInteger(value.savedAtEpochMs)) throw new ArchiveError('IMPORT_INVALID_STATE', 'M3 stored head timestamp is invalid');
  const archive = value.archive;
  const state = validateM3State(archive, worldId, registry);
  if (state.revision !== value.revision) throw new ArchiveError('IMPORT_INVALID_STATE', 'M3 stored head revision does not match its state');
  return {
    state,
    checksum: (archive as { checksum: string }).checksum,
    savedAtEpochMs: value.savedAtEpochMs as number,
  };
}

function contentEntities(registry: ContentRegistry): readonly { kind: 'province'; id: string }[] {
  return registry.m3Map().provinceIds.map((id) => ({ kind: 'province' as const, id }));
}

function reconcileCurrentMonth(
  state: M3WorldState,
  events: readonly AnyWorldEvent[],
  registry: ContentRegistry,
): ReturnType<typeof summarizeValidatedM3ArchiveMonth> {
  const header = headerFor(state);
  const summary = summarizeValidatedM3ArchiveMonth(header, events as never, state.clock.monthIndex, {
    state,
    contentEntities: contentEntities(registry),
  });
  if (!summary.complete) throw new ArchiveError('IMPORT_INVALID_STATE', 'M3 current month is not complete in the durable archive');
  if (summary.eventCount !== state.currentMonthEventCount || summary.birthCount !== state.currentMonthBirthCount) {
    throw new ArchiveError('IMPORT_INVALID_STATE', 'M3 current-month counters do not reconcile to the durable archive');
  }
  return summary;
}

function resolveArchivedContractFacts(
  state: M3WorldState,
  events: readonly AnyWorldEvent[],
  requests: readonly M3ArchivedContractFactsRequest[],
): M3ArchivedContractFacts[] {
  const contractEvents = events.filter((event) => event.sequence >= state.contractFactsStartSequence
    && 'eventFormatVersion' in event && event.eventFormatVersion === 3);
  type SettlementFact = Extract<AnyWorldEvent, { type: 'contract_settled' }>;
  type ReceiptFact = Extract<AnyWorldEvent, { type: 'resources_transferred' }>;
  const settlementsByContract = new Map<string, SettlementFact[]>();
  const receiptsByDelivery = new Map<string, ReceiptFact[]>();
  for (const event of contractEvents) {
    if (event.type === 'contract_settled') {
      const facts = settlementsByContract.get(event.payload.contractId) ?? [];
      facts.push(event);
      settlementsByContract.set(event.payload.contractId, facts);
    } else if (event.type === 'resources_transferred'
      && event.payload.contractId !== null
      && event.payload.deliveryId !== null) {
      const key = `${event.payload.contractId}\u0000${event.payload.deliveryId}`;
      const facts = receiptsByDelivery.get(key) ?? [];
      facts.push(event);
      receiptsByDelivery.set(key, facts);
    }
  }
  return requests.map((request): M3ArchivedContractFacts => {
    const terminalSettlements = settlementsByContract.get(request.contractId) ?? [];
    const deliveryReceipts = request.deliveryId === undefined
      ? []
      : receiptsByDelivery.get(`${request.contractId}\u0000${request.deliveryId}`) ?? [];
    if (terminalSettlements.length > 1 || deliveryReceipts.length > 1) {
      throw new ArchiveError('IMPORT_INVALID_STATE', `Contract ${request.contractId} has duplicate terminal or delivery facts`);
    }
    return {
      headRevision: state.revision,
      terminalSettlement: terminalSettlements[0] ?? null,
      deliveryReceipt: deliveryReceipts[0] ?? null,
    };
  });
}

type M3ContractTerminalOutcome = 'completed' | 'failed' | 'cancelled';

/**
 * Applies the same contract-fact reducer the archive adapter uses. It walks the
 * validated history once, captures the active set immediately before
 * `captureBeforeSequence` when requested, and still verifies every terminal
 * fact through the head. Null means the history cannot prove the boundary.
 */
function reduceArchivedContractIds(
  header: M3ObjectiveArchiveHeaderV2,
  events: readonly AnyWorldEvent[],
  captureBeforeSequence: number | null,
): { readonly atEntry: readonly string[] | null; readonly end: readonly string[] } | null {
  const active = new Set<string>();
  const created = new Set<string>();
  const pendingSettlementOutcomes = new Map<string, M3ContractTerminalOutcome>();
  let atEntry: readonly string[] | null = null;
  let captured = captureBeforeSequence === null;
  for (const event of events) {
    if (!captured && captureBeforeSequence !== null && event.sequence >= captureBeforeSequence) {
      atEntry = [...active].sort(compareStableIds);
      captured = true;
    }
    if (event.sequence < header.contractFactsStartSequence) continue;
    if (!('eventFormatVersion' in event) || event.eventFormatVersion !== 3) continue;
    const parsed = m3ArchiveEventSchema.safeParse(event);
    if (!parsed.success) return null;
    const fact = parsed.data as M3WorldEvent;
    if (fact.type === 'contract_created') {
      const contractId = fact.payload.contractId;
      if (created.has(contractId) || active.has(contractId)) return null;
      created.add(contractId);
      active.add(contractId);
    } else if (
      fact.type === 'contract_completed'
      || fact.type === 'contract_failed'
      || fact.type === 'contract_cancelled'
    ) {
      const { contractId, outcome } = fact.payload;
      if (!active.has(contractId) || pendingSettlementOutcomes.has(contractId)) return null;
      pendingSettlementOutcomes.set(contractId, outcome);
    } else if (fact.type === 'contract_settled') {
      const { contractId, outcome } = fact.payload;
      if (!active.has(contractId) || pendingSettlementOutcomes.get(contractId) !== outcome) return null;
      active.delete(contractId);
      pendingSettlementOutcomes.delete(contractId);
    }
    if (active.size > M3_MAX_ACTIVE_CONTRACTS) return null;
  }
  if (!captured || pendingSettlementOutcomes.size > 0) return null;
  return { atEntry, end: [...active].sort(compareStableIds) };
}

/** Mirrors the archive adapter's emission extraction without reapplying any cap. */
function budgetInputForMonth(
  events: readonly AnyWorldEvent[],
  monthIndex: number,
  activeContractIdsAtMonthEntry: readonly string[],
): { readonly legacyEventCount: number; readonly emissions: readonly M3BudgetEmission[] } | null {
  const emissions: M3BudgetEmission[] = [];
  let legacyEventCount = 0;
  for (const event of events) {
    if (event.monthIndex !== monthIndex) continue;
    const parsed = m3ArchiveEventSchema.safeParse(event);
    if (!parsed.success) return null;
    if (!('eventFormatVersion' in parsed.data) || parsed.data.eventFormatVersion !== 3) {
      legacyEventCount += 1;
      continue;
    }
    const m3Event = parsed.data as M3WorldEvent;
    const budgetClass = m3Event.budgetClass;
    const source: M3BudgetEmission['source'] = budgetClass === 'initialization' || budgetClass === 'migration'
      ? budgetClass
      : budgetClass === 'public_command' ? 'public_command' : 'monthly';
    const contractRefs = m3Event.participants.filter((participant) => participant.kind === 'contract');
    const payloadContractId = 'contractId' in m3Event.payload ? m3Event.payload.contractId : undefined;
    const settlementId = m3Event.type === 'settlement_month_settled' ? m3Event.payload.settlementId : null;
    if (
      contractRefs.length > 1
      || (budgetClass === 'contract_monthly' && contractRefs.length !== 1)
      || (payloadContractId !== undefined && contractRefs.length === 1 && payloadContractId !== contractRefs[0]!.id)
      || (budgetClass === 'economy_monthly' && (
        m3Event.type !== 'settlement_month_settled'
        || m3Event.participants.filter((participant) => participant.kind === 'settlement').length !== 1
        || m3Event.participants.find((participant) => participant.kind === 'settlement')?.id !== settlementId
      ))
    ) return null;
    emissions.push({
      budgetClass,
      source,
      commandExecutionId: m3Event.commandExecutionId,
      contractId: source === 'monthly' ? contractRefs[0]?.id ?? null : null,
      settlementId,
    });
  }
  const guard = checkM3EventBudget({
    monthIndex,
    historyComplete: true,
    legacyEventCount,
    activeContractIdsAtMonthEntry,
    emissions,
  });
  return guard.ok ? { legacyEventCount, emissions } : null;
}

class IndexedDbM3SaveStore {
  private readonly factory: IDBFactory;
  private readonly dbName: string;
  private readonly now: () => number;
  private database: Promise<IDBDatabase> | undefined;

  constructor(options: M3SaveStoreOptions) {
    const factory = options.indexedDB ?? globalThis.indexedDB;
    if (!factory) throw new Error('IndexedDB is not available in this environment');
    this.factory = factory;
    this.dbName = options.dbName ?? 'shinobi-chronicles';
    this.now = options.now ?? (() => Date.now());
  }

  private getDatabase(): Promise<IDBDatabase> {
    this.database ??= openDatabase(this.factory, this.dbName);
    return this.database;
  }

  private readSnapshot(worldId: string): Promise<{
    head: unknown;
    header: unknown;
    batches: unknown[];
    index: unknown;
  }> {
    return this.getDatabase().then((database) => {
      const transaction = database.transaction(
        [WORLDS_STORE, LEGACY_BACKUPS_STORE, OBJECTIVE_ARCHIVES_STORE, OBJECTIVE_EVENTS_STORE],
        'readonly',
      );
      const done = transactionDone(transaction);
      return Promise.all([
        requestResult<unknown>(transaction.objectStore(WORLDS_STORE).get(worldId)),
        requestResult<unknown>(transaction.objectStore(OBJECTIVE_ARCHIVES_STORE).get(worldId)),
        requestResult<unknown[]>(transaction.objectStore(OBJECTIVE_EVENTS_STORE).index('worldId').getAll(worldId)),
        requestResult<unknown>(transaction.objectStore(LEGACY_BACKUPS_STORE).get(m3SourceIndexKey(worldId))),
      ]).then(async ([head, header, batches, index]) => {
        await done;
        return { head, header, batches, index };
      });
    });
  }

  async migrateStoredM2World(sourceWorldId: string, registry: ContentRegistry): Promise<M3MigrationOutcome> {
    const database = await this.getDatabase();
    return new Promise<M3MigrationOutcome>((resolve, reject) => {
      const transaction = database.transaction(
        [WORLDS_STORE, LEGACY_BACKUPS_STORE, OBJECTIVE_ARCHIVES_STORE, OBJECTIVE_EVENTS_STORE],
        'readwrite',
      );
      const worlds = transaction.objectStore(WORLDS_STORE);
      const backups = transaction.objectStore(LEGACY_BACKUPS_STORE);
      const archives = transaction.objectStore(OBJECTIVE_ARCHIVES_STORE);
      const batches = transaction.objectStore(OBJECTIVE_EVENTS_STORE);
      let failure: Error | undefined;
      let outcome: M3MigrationOutcome | undefined;
      const fail = (error: unknown) => {
        if (failure) return;
        failure = error instanceof Error ? error : new Error(String(error));
        try { transaction.abort(); } catch { /* already inactive */ }
      };
      transactionDone(transaction).then(
        () => { if (failure) reject(failure); else if (outcome) resolve(outcome); else reject(new Error('M3 migration transaction completed without a result')); },
        (error: unknown) => reject(failure ?? error),
      );

      const headRead = worlds.get(sourceWorldId);
      const headerRead = archives.get(sourceWorldId);
      const batchRead = batches.index('worldId').getAll(sourceWorldId);
      const indexRead = backups.get(m3SourceIndexKey(sourceWorldId));
      let pending = 4;
      const onRead = () => {
        pending -= 1;
        if (pending !== 0) return;
        try {
          const snapshot = validateM2StoredSource(headRead.result, sourceWorldId, headerRead.result, batchRead.result as unknown[]);
          const migration = migrateM2SourceToM3(snapshot, registry);
          const targetRead = worlds.get(migration.state.worldId);
          targetRead.onerror = () => fail(targetRead.error ?? new Error('M3 migration target lookup failed'));
          targetRead.onsuccess = () => {
            try {
              outcome = this.commitMigration(
                sourceWorldId,
                snapshot,
                migration,
                indexRead.result as M3SourceIndexRecord | undefined,
                targetRead.result,
                registry,
                worlds,
                backups,
                archives,
                batches,
              );
            } catch (error) {
              fail(error);
            }
          };
        } catch (error) {
          fail(error);
        }
      };
      headRead.onsuccess = onRead;
      headRead.onerror = () => fail(headRead.error ?? new Error('M2 source head lookup failed'));
      headerRead.onsuccess = onRead;
      headerRead.onerror = () => fail(headerRead.error ?? new Error('M2 source header lookup failed'));
      batchRead.onsuccess = onRead;
      batchRead.onerror = () => fail(batchRead.error ?? new Error('M2 source archive lookup failed'));
      indexRead.onsuccess = onRead;
      indexRead.onerror = () => fail(indexRead.error ?? new Error('M3 source index lookup failed'));
    });
  }

  async migratePortableM2World(text: string, registry: ContentRegistry): Promise<M3MigrationOutcome> {
    const snapshot = parseM2PortableSource(text);
    const migration = migrateM2SourceToM3(snapshot, registry);
    const database = await this.getDatabase();
    return new Promise<M3MigrationOutcome>((resolve, reject) => {
      const transaction = database.transaction(
        [WORLDS_STORE, LEGACY_BACKUPS_STORE, OBJECTIVE_ARCHIVES_STORE, OBJECTIVE_EVENTS_STORE],
        'readwrite',
      );
      const worlds = transaction.objectStore(WORLDS_STORE);
      const backups = transaction.objectStore(LEGACY_BACKUPS_STORE);
      const archives = transaction.objectStore(OBJECTIVE_ARCHIVES_STORE);
      const batches = transaction.objectStore(OBJECTIVE_EVENTS_STORE);
      let failure: Error | undefined;
      let outcome: M3MigrationOutcome | undefined;
      const fail = (error: unknown) => {
        if (failure) return;
        failure = error instanceof Error ? error : new Error(String(error));
        try { transaction.abort(); } catch { /* already inactive */ }
      };
      transactionDone(transaction).then(
        () => { if (failure) reject(failure); else if (outcome) resolve(outcome); else reject(new Error('M3 portable migration transaction completed without a result')); },
        (error: unknown) => reject(failure ?? error),
      );
      const indexRead = backups.get(m3SourceIndexKey(snapshot.state.worldId));
      const targetRead = worlds.get(migration.state.worldId);
      let pending = 2;
      const onRead = () => {
        pending -= 1;
        if (pending !== 0) return;
        try {
          outcome = this.commitMigration(
            snapshot.state.worldId,
            snapshot,
            migration,
            indexRead.result as M3SourceIndexRecord | undefined,
            targetRead.result,
            registry,
            worlds,
            backups,
            archives,
            batches,
          );
        } catch (error) {
          fail(error);
        }
      };
      indexRead.onsuccess = onRead;
      indexRead.onerror = () => fail(indexRead.error ?? new Error('M3 source index lookup failed'));
      targetRead.onsuccess = onRead;
      targetRead.onerror = () => fail(targetRead.error ?? new Error('M3 migration target lookup failed'));
    });
  }

  private commitMigration(
    sourceWorldId: string,
    snapshot: M2SourceSnapshot,
    migration: M2ToM3Migration,
    indexRecord: M3SourceIndexRecord | undefined,
    targetValue: unknown,
    registry: ContentRegistry,
    worlds: IDBObjectStore,
    backups: IDBObjectStore,
    archives: IDBObjectStore,
    batches: IDBObjectStore,
  ): M3MigrationOutcome {
    if (indexRecord !== undefined) {
      if (!isObject(indexRecord) || indexRecord.digest !== snapshot.digest) {
        throw new M3MigrationConflictError(sourceWorldId);
      }
      if (targetValue === undefined) {
        throw new M3MigrationConflictError(sourceWorldId, 'the source index exists but its target world is missing');
      }
      const loaded = classifyM3Head(targetValue, migration.state.worldId, registry);
      if (loaded.state.origin !== migration.state.origin || loaded.state.migrationSource?.worldId !== sourceWorldId) {
        throw new M3MigrationConflictError(sourceWorldId, 'the indexed target does not carry this source lineage');
      }
      return { worldId: loaded.state.worldId, state: loaded.state, alreadyMigrated: true, sourceDigest: snapshot.digest };
    }
    if (targetValue !== undefined) {
      const loaded = classifyM3Head(targetValue, migration.state.worldId, registry);
      if (loaded.state.origin === migration.state.origin && loaded.state.migrationSource?.worldId === sourceWorldId) {
        backups.put(this.sourceIndex(sourceWorldId, snapshot, migration));
        return { worldId: loaded.state.worldId, state: loaded.state, alreadyMigrated: true, sourceDigest: snapshot.digest };
      }
      throw new M3MigrationConflictError(sourceWorldId, 'a different target already uses this migrated world identity');
    }
    const savedAtEpochMs = this.now();
    const archive: M3StoredArchive = {
      format: 'shinobi-chronicles-save',
      formatVersion: 1,
      hashAlgorithm: HASH_VERSION,
      engineVersion: M3_ENGINE_VERSION,
      contentManifestHash: migration.state.content.hash,
      checksum: hashWorldState(migration.state as unknown as Parameters<typeof hashWorldState>[0]),
      exportedAtEpochMs: savedAtEpochMs,
      state: migration.state,
    };
    const batch = createM3Batch(migration.state, migration.history, 'migration', 'migration');
    backups.put(this.sourceIndex(sourceWorldId, snapshot, migration));
    worlds.put({
      worldId: migration.state.worldId,
      revision: migration.state.revision,
      savedAtEpochMs,
      archive,
      migrationSourceId: sourceWorldId,
      sourceDigest: snapshot.digest,
    } satisfies M3StoredWorldRecord);
    archives.put(headerFor(migration.state));
    batches.put(batch);
    return { worldId: migration.state.worldId, state: migration.state, alreadyMigrated: false, sourceDigest: snapshot.digest };
  }

  private sourceIndex(
    sourceWorldId: string,
    snapshot: M2SourceSnapshot,
    migration: M2ToM3Migration,
  ): M3SourceIndexRecord {
    return {
      worldId: m3SourceIndexKey(sourceWorldId),
      sourceWorldId,
      digest: snapshot.digest,
      targetWorldId: migration.state.worldId,
      stateChecksum: snapshot.stateChecksum,
      historyChecksum: snapshot.historyChecksum,
      engineVersion: snapshot.state.engineVersion,
      schemaVersion: snapshot.state.schemaVersion,
      savedAtEpochMs: this.now(),
    };
  }

  async installM3PortableWorld(text: string, registry: ContentRegistry): Promise<M3InstallOutcome> {
    const contents = parseM3PortableArchive(text, registry);
    const { state } = contents;
    const events = contents.objectiveEvents;
    const data = assertM3HistoryValid(state, events);
    reconcileCurrentMonth(state, data, registry);
    const sourceDigest = migratedSourceDigest(state);
    const archive: M3StoredArchive = {
      format: 'shinobi-chronicles-save',
      formatVersion: 1,
      hashAlgorithm: HASH_VERSION,
      engineVersion: M3_ENGINE_VERSION,
      contentManifestHash: state.content.hash,
      checksum: hashWorldState(state as unknown as Parameters<typeof hashWorldState>[0]),
      exportedAtEpochMs: this.now(),
      state,
    };
    const database = await this.getDatabase();
    return new Promise<M3InstallOutcome>((resolve, reject) => {
      const transaction = database.transaction(
        [WORLDS_STORE, LEGACY_BACKUPS_STORE, OBJECTIVE_ARCHIVES_STORE, OBJECTIVE_EVENTS_STORE],
        'readwrite',
      );
      const worlds = transaction.objectStore(WORLDS_STORE);
      const backups = transaction.objectStore(LEGACY_BACKUPS_STORE);
      const archives = transaction.objectStore(OBJECTIVE_ARCHIVES_STORE);
      const batches = transaction.objectStore(OBJECTIVE_EVENTS_STORE);
      let failure: Error | undefined;
      let outcome: M3InstallOutcome | undefined;
      const fail = (error: unknown) => {
        if (failure) return;
        failure = error instanceof Error ? error : new Error(String(error));
        try { transaction.abort(); } catch { /* already inactive */ }
      };
      transactionDone(transaction).then(
        () => { if (failure) reject(failure); else if (outcome) resolve(outcome); else reject(new Error('M3 portable import transaction completed without a result')); },
        (error: unknown) => reject(failure ?? error),
      );

      const headRead = worlds.get(state.worldId);
      const batchRead = batches.index('worldId').getAll(state.worldId);
      const indexKey = state.migrationSource === undefined ? undefined : m3SourceIndexKey(state.migrationSource.worldId);
      const indexRead = indexKey === undefined ? undefined : backups.get(indexKey);
      let pending = (indexRead === undefined ? 1 : 2) + 1;
      const onRead = () => {
        pending -= 1;
        if (pending !== 0) return;
        try {
          const existing = headRead.result;
          const indexRecord = indexRead?.result as M3SourceIndexRecord | undefined;
          if (existing !== undefined) {
            const loaded = classifyM3Head(existing, state.worldId, registry);
            const storedEvents = collectBatchEvents(batchRead.result as unknown[]);
            if (loaded.checksum !== archive.checksum
              || hashCanonical(storedEvents as unknown[]) !== hashCanonical(data as unknown[])) {
              throw new M3ImportConflictError(state.worldId);
            }
            outcome = { worldId: state.worldId, revision: loaded.state.revision, installed: false };
            return;
          }
          if (indexRecord !== undefined) {
            if (sourceDigest === undefined || indexRecord.digest !== sourceDigest) {
              throw new M3ImportConflictError(state.worldId, 'the source world already has a different migration');
            }
          }
          worlds.put({
            worldId: state.worldId,
            revision: state.revision,
            savedAtEpochMs: archive.exportedAtEpochMs,
            archive,
            ...(state.migrationSource === undefined ? {} : {
              migrationSourceId: state.migrationSource.worldId,
              sourceDigest,
            }),
          } satisfies M3StoredWorldRecord);
          archives.put(headerFor(state));
          if (data.length > 0) batches.put(createM3Batch(state, data, 'bootstrap', 'import'));
          if (indexKey !== undefined && state.migrationSource !== undefined && sourceDigest !== undefined) {
            backups.put({
              worldId: indexKey,
              sourceWorldId: state.migrationSource.worldId,
              digest: sourceDigest,
              targetWorldId: state.worldId,
              stateChecksum: state.migrationSource.archiveChecksum,
              historyChecksum: hashCanonical(data.filter((event) => event.sequence < state.contractFactsStartSequence) as unknown[]),
              engineVersion: state.migrationSource.engineVersion,
              schemaVersion: state.migrationSource.schemaVersion,
              savedAtEpochMs: archive.exportedAtEpochMs,
            } satisfies M3SourceIndexRecord);
          }
          outcome = { worldId: state.worldId, revision: state.revision, installed: true };
        } catch (error) {
          fail(error);
        }
      };
      headRead.onsuccess = onRead;
      headRead.onerror = () => fail(headRead.error ?? new Error('M3 import head lookup failed'));
      batchRead.onsuccess = onRead;
      batchRead.onerror = () => fail(batchRead.error ?? new Error('M3 import archive lookup failed'));
      if (indexRead !== undefined) {
        indexRead.onsuccess = onRead;
        indexRead.onerror = () => fail(indexRead.error ?? new Error('M3 import source index lookup failed'));
      }
    });
  }

  async saveM3(state: M3WorldState, events: readonly AnyWorldEvent[], registry: ContentRegistry, options: M3SaveOptions = {}): Promise<M3SaveOutcome> {
    const parsed = m3WorldStateSchema.parse(state);
    const validated = assertM3HistoryValid(parsed, events);
    reconcileCurrentMonth(parsed, validated, registry);
    const savedAtEpochMs = this.now();
    const archive: M3StoredArchive = {
      format: 'shinobi-chronicles-save',
      formatVersion: 1,
      hashAlgorithm: HASH_VERSION,
      engineVersion: M3_ENGINE_VERSION,
      contentManifestHash: parsed.content.hash,
      checksum: hashWorldState(parsed as unknown as Parameters<typeof hashWorldState>[0]),
      exportedAtEpochMs: savedAtEpochMs,
      state: parsed,
    };
    const database = await this.getDatabase();
    return new Promise<M3SaveOutcome>((resolve, reject) => {
      const transaction = database.transaction(
        [WORLDS_STORE, OBJECTIVE_ARCHIVES_STORE, OBJECTIVE_EVENTS_STORE],
        'readwrite',
      );
      const worlds = transaction.objectStore(WORLDS_STORE);
      const archives = transaction.objectStore(OBJECTIVE_ARCHIVES_STORE);
      const batches = transaction.objectStore(OBJECTIVE_EVENTS_STORE);
      let failure: Error | undefined;
      let outcome: M3SaveOutcome | undefined;
      const fail = (error: unknown) => {
        if (failure) return;
        failure = error instanceof Error ? error : new Error(String(error));
        try { transaction.abort(); } catch { /* already inactive */ }
      };
      transactionDone(transaction).then(
        () => { if (failure) reject(failure); else if (outcome) resolve(outcome); else reject(new Error('M3 save transaction completed without a result')); },
        (error: unknown) => reject(failure ?? error),
      );
      const headRead = worlds.get(parsed.worldId);
      headRead.onsuccess = () => {
        try {
          const existing = headRead.result;
          const currentRevision = isObject(existing) && Number.isInteger(existing.revision) ? existing.revision as number : null;
          if (options.expectedPreviousRevision !== undefined && options.expectedPreviousRevision !== currentRevision) {
            throw new M3SaveConflictError(options.expectedPreviousRevision, currentRevision);
          }
          worlds.put({
            worldId: parsed.worldId,
            revision: parsed.revision,
            savedAtEpochMs,
            archive,
            ...(parsed.migrationSource === undefined ? {} : { migrationSourceId: parsed.migrationSource.worldId }),
          } satisfies M3StoredWorldRecord);
          archives.put(headerFor(parsed));
          const keysRequest = batches.index('worldId').getAllKeys(parsed.worldId);
          keysRequest.onerror = () => fail(keysRequest.error ?? new Error('M3 archive cleanup failed'));
          keysRequest.onsuccess = () => {
            try {
              for (const key of keysRequest.result) batches.delete(key);
              if (validated.length > 0) {
                batches.put(createM3Batch(parsed, validated, parsed.origin === 'new' ? 'bootstrap' : 'migration', 'save'));
              }
              outcome = { worldId: parsed.worldId, revision: parsed.revision, checksum: archive.checksum, savedAtEpochMs };
            } catch (error) {
              fail(error);
            }
          };
        } catch (error) {
          fail(error);
        }
      };
      headRead.onerror = () => fail(headRead.error ?? new Error('M3 save head lookup failed'));
    });
  }

  async loadM3(worldId: string, registry: ContentRegistry): Promise<M3LoadResult> {
    const snapshot = await this.readSnapshot(worldId);
    if (snapshot.head === undefined) {
      if (snapshot.header !== undefined || snapshot.batches.length > 0) {
        return { status: 'corrupt', worldId, problems: ['archive data exists without a stored world head'] };
      }
      return { status: 'empty' };
    }
    if (!isObject(snapshot.head) || !isObject(snapshot.head.archive)) {
      return { status: 'corrupt', worldId, problems: ['stored head is malformed'] };
    }
    const storedEngineVersion = typeof snapshot.head.archive.engineVersion === 'string' ? snapshot.head.archive.engineVersion : '';
    const storedSchemaVersion = isObject(snapshot.head.archive.state) && Number.isInteger(snapshot.head.archive.state.schemaVersion)
      ? snapshot.head.archive.state.schemaVersion as number
      : 0;
    if (storedEngineVersion !== M3_ENGINE_VERSION || storedSchemaVersion !== M3_SCHEMA_VERSION) {
      return { status: 'incompatible', worldId, storedEngineVersion, storedSchemaVersion };
    }
    try {
      const loaded = classifyM3Head(snapshot.head, worldId, registry);
      const header = validateHeaderAgainstState(snapshot.header, loaded.state);
      const events = inspectM3Batches(header, snapshot.batches);
      const validated = assertM3HistoryValid(loaded.state, events);
      reconcileCurrentMonth(loaded.state, validated, registry);
      return {
        status: 'loaded',
        worldId,
        revision: loaded.state.revision,
        state: loaded.state,
        checksum: loaded.checksum,
        savedAtEpochMs: loaded.savedAtEpochMs,
      };
    } catch (error) {
      return { status: 'corrupt', worldId, problems: [error instanceof Error ? error.message : 'M3 archive validation failed'] };
    }
  }

  async readArchivedObjectiveEvents(worldId: string, registry: ContentRegistry): Promise<readonly AnyWorldEvent[]> {
    const snapshot = await this.readSnapshot(worldId);
    if (snapshot.head === undefined) {
      if (snapshot.header !== undefined || snapshot.batches.length > 0) {
        throw new Error('Cannot read the M3 durable archive: archive data exists without a stored world head');
      }
      return [];
    }
    const loaded = classifyM3Head(snapshot.head, worldId, registry);
    const header = validateHeaderAgainstState(snapshot.header, loaded.state);
    const events = inspectM3Batches(header, snapshot.batches);
    return assertM3HistoryValid(loaded.state, events);
  }

  async readArchivedContractFacts(
    worldId: string,
    expectedRevision: number,
    contractId: string,
    deliveryId?: string,
  ): Promise<M3ArchivedContractFacts> {
    const [facts] = await this.readArchivedContractFactsBatch(worldId, expectedRevision, [{ contractId, deliveryId }]);
    return facts!;
  }

  async readArchivedContractFactsBatch(
    worldId: string,
    expectedRevision: number,
    requests: readonly M3ArchivedContractFactsRequest[],
  ): Promise<readonly M3ArchivedContractFacts[]> {
    if (requests.length === 0) return [];
    const snapshot = await this.readSnapshot(worldId);
    if (snapshot.head === undefined) {
      if (snapshot.header !== undefined || snapshot.batches.length > 0) {
        throw new ArchiveError('IMPORT_INVALID_STATE', 'Cannot read contract facts from archive data without a stored world head');
      }
      throw new M3SaveConflictError(expectedRevision, null);
    }
    if (!isObject(snapshot.head) || !isObject(snapshot.head.archive)) {
      throw new ArchiveError('IMPORT_INVALID_STATE', 'Stored M3 head is malformed');
    }
    const registry = createM3MapRegistry();
    const loaded = classifyM3Head(snapshot.head, worldId, registry);
    if (loaded.state.revision !== expectedRevision) {
      throw new M3SaveConflictError(expectedRevision, loaded.state.revision);
    }
    const header = validateHeaderAgainstState(snapshot.header, loaded.state);
    const events = inspectM3Batches(header, snapshot.batches);
    const validated = assertM3HistoryValid(loaded.state, events);
    reconcileCurrentMonth(loaded.state, validated, registry);
    return resolveArchivedContractFacts(loaded.state, validated, requests);
  }

  /**
   * One atomic read for engine budget decisions: validates the head, header,
   * every batch and the complete history exactly once, checks the revision even
   * with no fact requests, and returns only plain serializable budget inputs for
   * the current complete month or the immediately following unstarted month.
   */
  async readM3ArchiveContext(
    worldId: string,
    expectedRevision: number,
    targetMonthIndex: number,
    requests: readonly M3ArchivedContractFactsRequest[],
  ): Promise<M3ArchiveContextSnapshot> {
    if (!Number.isInteger(targetMonthIndex) || targetMonthIndex < 0 || targetMonthIndex > MAX_MONTH_INDEX) {
      throw new ArchiveError('IMPORT_INVALID_STATE', `Target month ${String(targetMonthIndex)} is outside the calendar`);
    }
    if (requests.length > M3_MAX_ACTIVE_CONTRACTS) {
      throw new ArchiveError('IMPORT_INVALID_STATE', `At most ${M3_MAX_ACTIVE_CONTRACTS} contract fact requests are allowed`);
    }
    for (const request of requests) {
      if (!isObject(request)
        || typeof request.contractId !== 'string' || request.contractId.length === 0
        || (request.deliveryId !== undefined && (typeof request.deliveryId !== 'string' || request.deliveryId.length === 0))) {
        throw new ArchiveError('IMPORT_INVALID_STATE', 'Contract fact request is invalid');
      }
    }

    const snapshot = await this.readSnapshot(worldId);
    if (snapshot.head === undefined) {
      if (snapshot.header !== undefined || snapshot.batches.length > 0) {
        throw new ArchiveError('IMPORT_INVALID_STATE', 'Cannot read archive context from archive data without a stored world head');
      }
      throw new M3SaveConflictError(expectedRevision, null);
    }
    if (!isObject(snapshot.head) || !isObject(snapshot.head.archive)) {
      throw new ArchiveError('IMPORT_INVALID_STATE', 'Stored M3 head is malformed');
    }
    const registry = createM3MapRegistry();
    const loaded = classifyM3Head(snapshot.head, worldId, registry);
    // Revision is checked before any request short-circuit, so an empty batch
    // cannot pass against a stale snapshot.
    if (loaded.state.revision !== expectedRevision) {
      throw new M3SaveConflictError(expectedRevision, loaded.state.revision);
    }
    const header = validateHeaderAgainstState(snapshot.header, loaded.state);
    const events = inspectM3Batches(header, snapshot.batches);
    const validated = assertM3HistoryValid(loaded.state, events);
    reconcileCurrentMonth(loaded.state, validated, registry);

    const currentMonthIndex = loaded.state.clock.monthIndex;
    const targetMonthStatus = targetMonthIndex === currentMonthIndex
      ? 'current' as const
      : targetMonthIndex === currentMonthIndex + 1 && currentMonthIndex < MAX_MONTH_INDEX
        ? 'next' as const
        : null;
    if (targetMonthStatus === null) {
      throw new ArchiveError(
        'IMPORT_INVALID_STATE',
        `Target month ${targetMonthIndex} is neither the current month ${currentMonthIndex} nor the next unstarted month`,
      );
    }

    const participantContext = {
      state: loaded.state,
      contentEntities: contentEntities(registry),
    };
    const archivedBudget = checkM3ArchiveMonthBudget(header, validated as never, currentMonthIndex, participantContext);
    if (!archivedBudget.ok) {
      throw new ArchiveError('IMPORT_INVALID_STATE', `Archived month ${currentMonthIndex} fails its budget: ${archivedBudget.code}`);
    }

    const marker = currentMonthIndex === 0
      ? undefined
      : validated.find((event) => event.monthIndex === currentMonthIndex && event.type === 'month_advanced');
    if (currentMonthIndex > 0 && marker === undefined) {
      throw new ArchiveError('IMPORT_INVALID_STATE', 'Durable archive has no marker for the current month');
    }
    const reduced = reduceArchivedContractIds(
      header,
      validated,
      targetMonthStatus === 'current' && marker !== undefined ? marker.sequence : null,
    );
    if (reduced === null) {
      throw new ArchiveError('IMPORT_INVALID_STATE', 'Durable archive cannot prove the active contract set at month entry');
    }
    const activeContractIdsAtMonthEntry = targetMonthStatus === 'current'
      ? currentMonthIndex === 0 ? [] : reduced.atEntry
      : reduced.end;
    if (activeContractIdsAtMonthEntry === null) {
      throw new ArchiveError('IMPORT_INVALID_STATE', 'Durable archive cannot prove the active contract set at month entry');
    }

    let legacyEventCount = 0;
    let emissions: readonly M3BudgetEmission[] = [];
    if (targetMonthStatus === 'current') {
      const budgetInput = budgetInputForMonth(validated, targetMonthIndex, activeContractIdsAtMonthEntry);
      if (budgetInput === null) {
        throw new ArchiveError('IMPORT_INVALID_STATE', `Archived month ${targetMonthIndex} cannot prove its budget inputs`);
      }
      legacyEventCount = budgetInput.legacyEventCount;
      emissions = budgetInput.emissions;
    }

    const ledgerEntryCount = targetMonthStatus === 'current'
      ? loaded.state.economy.ledger.reduce(
        (count, entry) => entry.monthIndex === targetMonthIndex ? count + 1 : count,
        0,
      )
      : 0;
    const retainedLedgerSuffixCount = retainedM3LedgerSuffixCount(
      loaded.state.economy.ledger,
      targetMonthIndex,
      targetMonthStatus,
    );

    return {
      worldId,
      headRevision: loaded.state.revision,
      facts: resolveArchivedContractFacts(loaded.state, validated, requests),
      budget: {
        monthIndex: targetMonthIndex,
        targetMonthStatus,
        legacyEventCount,
        emissions,
        activeContractIdsAtMonthEntry,
        ledgerEntryCount,
        retainedLedgerSuffixCount,
      },
    };
  }

  async exportPortableArchive(worldId: string, registry: ContentRegistry, exportedAtEpochMs?: number): Promise<string> {
    const snapshot = await this.readSnapshot(worldId);
    if (snapshot.head === undefined) throw new Error(`No stored M3 world exists for ${worldId}`);
    const loaded = classifyM3Head(snapshot.head, worldId, registry);
    const header = validateHeaderAgainstState(snapshot.header, loaded.state);
    const events = inspectM3Batches(header, snapshot.batches);
    assertM3HistoryValid(loaded.state, events);
    const archive: M3PortableArchive = createM3PortableArchive(
      loaded.state,
      exportedAtEpochMs ?? this.now(),
      events,
      registry,
    );
    return serializeM3PortableArchive(archive);
  }

  installPortableWithRegistry(text: string, registry: ContentRegistry): Promise<M3InstallOutcome> {
    return this.installM3PortableWorld(text, registry);
  }

  save(state: M3WorldState, events: readonly AnyWorldEvent[], registry: ContentRegistry, options: M3SaveOptions = {}): Promise<M3SaveOutcome> {
    return this.saveM3(state, events, registry, options);
  }

  migrateStored(sourceWorldId: string, registry: ContentRegistry): Promise<M3MigrationOutcome> {
    return this.migrateStoredM2World(sourceWorldId, registry);
  }

  migratePortable(text: string, registry: ContentRegistry): Promise<M3MigrationOutcome> {
    return this.migratePortableM2World(text, registry);
  }

  close(): void {
    void this.database?.then((database) => database.close(), () => undefined);
  }
}

export interface M3SaveStore {
  migrateStored(sourceWorldId: string, registry: ContentRegistry): Promise<M3MigrationOutcome>;
  migratePortable(text: string, registry: ContentRegistry): Promise<M3MigrationOutcome>;
  save(state: M3WorldState, events: readonly AnyWorldEvent[], registry: ContentRegistry, options?: M3SaveOptions): Promise<M3SaveOutcome>;
  loadM3(worldId: string, registry: ContentRegistry): Promise<M3LoadResult>;
  readArchivedObjectiveEvents(worldId: string, registry: ContentRegistry): Promise<readonly AnyWorldEvent[]>;
  readArchivedContractFacts(worldId: string, expectedRevision: number, contractId: string, deliveryId?: string): Promise<M3ArchivedContractFacts>;
  readArchivedContractFactsBatch(
    worldId: string,
    expectedRevision: number,
    requests: readonly M3ArchivedContractFactsRequest[],
  ): Promise<readonly M3ArchivedContractFacts[]>;
  readM3ArchiveContext(
    worldId: string,
    expectedRevision: number,
    targetMonthIndex: number,
    requests: readonly M3ArchivedContractFactsRequest[],
  ): Promise<M3ArchiveContextSnapshot>;
  exportPortableArchive(worldId: string, registry: ContentRegistry, exportedAtEpochMs?: number): Promise<string>;
  installPortableWithRegistry(text: string, registry: ContentRegistry): Promise<M3InstallOutcome>;
  close(): void;
}

export function openM3SaveStore(options: M3SaveStoreOptions = {}): M3SaveStore {
  return new IndexedDbM3SaveStore(options) as unknown as M3SaveStore;
}

export { MAX_ARCHIVE_BYTES };
