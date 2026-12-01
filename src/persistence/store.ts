import {
  ArchiveError,
  MAX_ARCHIVE_BYTES,
  OBJECTIVE_ARCHIVE_FORMAT_VERSION,
  createArchive,
  createObjectiveEventBatch,
  validateArchive,
  validateArchiveCausalRefs,
  validatePortableHistory,
  validateObjectiveProjectionRefs,
  type ObjectiveArchiveHeader,
  type ObjectiveEventBatch,
  type SaveArchive,
} from './archive';
import { hashWorldState } from '../simulation/core/state';
import { HASH_VERSION, hashCanonical } from '../simulation/core/hash';
import { ENGINE_VERSION, SCHEMA_VERSION, worldEventSchema, worldStateSchema, type WorldEvent, type WorldState } from '../simulation/core/types';
import { validateM0Archive, type M0Archive, M0_ENGINE_VERSION, M0_SCHEMA_VERSION } from './legacyM0';
import {
  M1_ENGINE_VERSION,
  M1_SCHEMA_VERSION,
  migrateM1ArchiveToM2,
  validateM1Archive,
  type LegacyMigration,
  type M1Archive,
} from './legacyM1';
import { migrateM0ArchiveToM2 } from './migration';

const DB_VERSION = 3;
const WORLDS_STORE = 'worlds';
const CHECKPOINTS_STORE = 'checkpoints';
const QUARANTINE_STORE = 'quarantine';
const LEGACY_BACKUPS_STORE = 'legacyBackups';
const OBJECTIVE_ARCHIVES_STORE = 'objectiveArchives';
const OBJECTIVE_EVENTS_STORE = 'objectiveEvents';

interface StoredWorldRecord {
  worldId: string;
  revision: number;
  savedAtEpochMs: number;
  archive: SaveArchive;
}

interface StoredCheckpointRecord {
  checkpointId: string;
  worldId: string;
  revision: number;
  savedAtEpochMs: number;
  archive: SaveArchive;
}

export interface SaveStoreOptions {
  readonly indexedDB?: IDBFactory;
  readonly dbName?: string;
  readonly now?: () => number;
  readonly maxCheckpoints?: number;
}

export interface SaveOptions {
  /**
   * Revision of the head the caller believes it is replacing. `null` means the
   * caller believes no head exists yet. Omit to save without a conflict check.
   * Two tabs that both save from the same head cannot both succeed.
   */
  readonly expectedPreviousRevision?: number | null;
}

export class SaveConflictError extends Error {
  readonly code = 'SAVE_CONFLICT';

  constructor(
    readonly expectedRevision: number | null,
    readonly currentRevision: number | null,
  ) {
    super(
      `Save conflict: expected head revision ${expectedRevision ?? 'none'} but the stored head is ${currentRevision ?? 'none'}`,
    );
    this.name = 'SaveConflictError';
  }
}

export interface SaveOutcome {
  readonly worldId: string;
  readonly revision: number;
  readonly checksum: string;
  readonly savedAtEpochMs: number;
  readonly checkpointCreated: boolean;
}

export interface WorldListItem {
  readonly worldId: string;
  readonly revision: number;
  readonly savedAtEpochMs: number;
  readonly compatibility: 'current' | 'incompatible' | 'corrupt';
  readonly legacyM0?: boolean;
  readonly legacyM1?: boolean;
  readonly migrationSourceWorldId?: string;
}

export interface LoadedWorld {
  readonly status: 'loaded';
  readonly worldId: string;
  readonly revision: number;
  readonly state: WorldState;
  readonly checksum: string;
  readonly savedAtEpochMs: number;
}

export interface RecoveredWorld {
  readonly status: 'recovered';
  readonly worldId: string;
  readonly revision: number;
  readonly state: WorldState;
  readonly checksum: string;
  readonly quarantined: boolean;
}

export interface CorruptWorld {
  readonly status: 'corrupt';
  readonly worldId: string;
  readonly problems: readonly string[];
}

export type LoadResult = LoadedWorld | RecoveredWorld | CorruptWorld | { readonly status: 'empty' } | {
  readonly status: 'incompatible'; readonly worldId: string; readonly storedEngineVersion: string; readonly storedSchemaVersion: number;
};

export interface MigrationResult {
  readonly worldId: string;
  readonly state: WorldState;
  readonly alreadyMigrated: boolean;
}

export interface PortableInstallOutcome {
  readonly worldId: string;
  readonly revision: number;
  /** False when an identical world was already installed idempotently. */
  readonly installed: boolean;
}

/** An import may only no-op on an identical world, never overwrite a different one. */
export class PortableImportConflictError extends Error {
  readonly code = 'IMPORT_CONFLICT';

  constructor(
    readonly worldId: string,
    detail = 'a conflicting world already uses this identity',
  ) {
    super(`Cannot import ${worldId}: ${detail}. The existing world was left unchanged.`);
    this.name = 'PortableImportConflictError';
  }
}

export type LegacyMigrationInspection = 'available' | 'already_migrated' | 'target_conflict' | 'invalid';

export interface SaveStore {
  save(state: WorldState, options?: SaveOptions): Promise<SaveOutcome>;
  load(worldId: string): Promise<LoadResult>;
  /**
   * Every durable objective event for one current world, read from its head,
   * header and batches in one readonly snapshot. This includes events the
   * rolling state window has evicted. A world that was never saved has no
   * durable archive and yields no events; a stored head whose archive does not
   * validate throws instead of returning a partial history.
   *
   * Optional so a store used only for durability remains a valid `SaveStore`.
   */
  readArchivedObjectiveEvents?(worldId: string): Promise<readonly WorldEvent[]>;
  /**
   * Atomically installs an imported portable M2 world: its head plus the
   * complete durable objective history in one IndexedDB transaction. An
   * existing identical world is an idempotent no-op; any different or corrupt
   * world at the same identity rejects with `PortableImportConflictError`.
   *
   * Optional so a durability-only store remains a valid `SaveStore`.
   */
  installPortableWorld?(
    state: WorldState,
    objectiveEvents: readonly WorldEvent[],
  ): Promise<PortableInstallOutcome>;
  listWorlds(): Promise<WorldListItem[]>;
  exportLegacyArchive(worldId: string): Promise<string>;
  migrateLegacyWorld(worldId: string): Promise<MigrationResult>;
  migrateLegacyArchive(text: string): Promise<MigrationResult>;
  inspectLegacyMigration?(worldId: string): Promise<LegacyMigrationInspection>;
  exportRawBackup(worldId: string): Promise<string>;
  close(): void;
}

function openDatabase(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, DB_VERSION);
    request.onupgradeneeded = (event) => {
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
      if (event.oldVersion < 2 && !database.objectStoreNames.contains(LEGACY_BACKUPS_STORE)) {
        database.createObjectStore(LEGACY_BACKUPS_STORE, { keyPath: 'worldId' });
      }
      // The v3 upgrade only adds the durable objective-event archive. It never
      // rewrites the heads or checkpoints written by earlier builds.
      if (event.oldVersion < 3 && !database.objectStoreNames.contains(OBJECTIVE_ARCHIVES_STORE)) {
        database.createObjectStore(OBJECTIVE_ARCHIVES_STORE, { keyPath: 'worldId' });
      }
      if (event.oldVersion < 3 && !database.objectStoreNames.contains(OBJECTIVE_EVENTS_STORE)) {
        // One committed batch per (world, first sequence); batches are never
        // empty, so the first real batch starts at the world's first sequence.
        const batches = database.createObjectStore(OBJECTIVE_EVENTS_STORE, {
          keyPath: ['worldId', 'firstSequence'],
        });
        batches.createIndex('worldId', 'worldId');
      }
    };
    let blocked = false;
    request.onsuccess = () => {
      if (blocked) request.result.close();
      else resolve(request.result);
    };
    request.onerror = () => reject(request.error ?? new Error('Could not open the save database'));
    request.onblocked = () => {
      blocked = true;
      reject(new Error('Save database upgrade is blocked; close the other tab and retry'));
    };
  });
}

type ArchiveCompatibility =
  | { compatibility: 'current' }
  | {
      compatibility: 'incompatible';
      engineVersion: string;
      schemaVersion: number;
      validM0?: M0Archive;
      validM1?: M1Archive;
    }
  | { compatibility: 'corrupt'; reason: string };

function classifyArchive(value: unknown): ArchiveCompatibility {
  const hash = (candidate: unknown) => typeof candidate === 'string' && /^sha256:[0-9a-f]{64}$/.test(candidate);
  if (!isObject(value) || value.format !== 'shinobi-chronicles-save' ||
      !Number.isInteger(value.formatVersion) || Number(value.formatVersion) < 1 ||
      typeof value.hashAlgorithm !== 'string' || value.hashAlgorithm.length === 0 ||
      typeof value.engineVersion !== 'string' || value.engineVersion.length === 0 ||
      !hash(value.contentManifestHash) || !hash(value.checksum) ||
      !Number.isInteger(value.exportedAtEpochMs) || Number(value.exportedAtEpochMs) < 0 ||
      !isObject(value.state)) {
    return { compatibility: 'corrupt', reason: 'save envelope or state is malformed' };
  }
  const schemaVersion = value.state.schemaVersion;
  if (!Number.isInteger(schemaVersion)) return { compatibility: 'corrupt', reason: 'state schemaVersion is missing or malformed' };
  const currentFormat = value.formatVersion === 1 && value.hashAlgorithm === HASH_VERSION;
  if (currentFormat && value.engineVersion === ENGINE_VERSION && schemaVersion === SCHEMA_VERSION) {
    return { compatibility: 'current' };
  }
  if (currentFormat && value.engineVersion === M0_ENGINE_VERSION && schemaVersion === M0_SCHEMA_VERSION) {
    try {
      return { compatibility: 'incompatible', engineVersion: value.engineVersion, schemaVersion, validM0: validateM0Archive(value) };
    } catch (error) {
      return { compatibility: 'corrupt', reason: error instanceof Error ? error.message : 'M0 archive is invalid' };
    }
  }
  if (currentFormat && value.engineVersion === M1_ENGINE_VERSION && schemaVersion === M1_SCHEMA_VERSION) {
    try {
      return { compatibility: 'incompatible', engineVersion: value.engineVersion, schemaVersion, validM1: validateM1Archive(value) };
    } catch (error) {
      return { compatibility: 'corrupt', reason: error instanceof Error ? error.message : 'M1 archive is invalid' };
    }
  }
  return { compatibility: 'incompatible', engineVersion: value.engineVersion, schemaVersion: schemaVersion as number };
}

type LegacyArchive =
  | { readonly format: 'm0'; readonly archive: M0Archive }
  | { readonly format: 'm1'; readonly archive: M1Archive };

function classifyLegacy(value: unknown): LegacyArchive | undefined {
  const compatibility = classifyArchive(value);
  if (compatibility.compatibility !== 'incompatible') return undefined;
  if (compatibility.validM0) return { format: 'm0', archive: compatibility.validM0 };
  if (compatibility.validM1) return { format: 'm1', archive: compatibility.validM1 };
  return undefined;
}

/**
 * Validates an imported archive as either frozen legacy format. Import paths
 * use this to offer migration instead of rejecting an M0 or M1 save.
 */
export function validateLegacyArchive(value: unknown): LegacyArchive {
  const legacy = classifyLegacy(value);
  if (!legacy) throw new Error('Save is not a valid frozen M0 or M1 archive');
  return legacy;
}

function convertLegacy(legacy: LegacyArchive): LegacyMigration {
  return legacy.format === 'm0'
    ? migrateM0ArchiveToM2(legacy.archive)
    : migrateM1ArchiveToM2(legacy.archive);
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed'));
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
  });
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

interface ValidatedRecord {
  readonly ok: true;
  readonly state: WorldState;
  readonly checksum: string;
  readonly savedAtEpochMs: number;
}

interface InvalidRecord {
  readonly ok: false;
  readonly reason: string;
}

function validateStoredRecord(value: unknown, worldId: string): ValidatedRecord | InvalidRecord {
  if (!isObject(value)) return { ok: false, reason: 'save record is not an object' };
  if (value.worldId !== worldId) return { ok: false, reason: 'save record belongs to another world' };
  if (!Number.isInteger(value.revision) || (value.revision as number) < 0) {
    return { ok: false, reason: 'save record revision is invalid' };
  }
  if (!Number.isInteger(value.savedAtEpochMs)) {
    return { ok: false, reason: 'save record timestamp is invalid' };
  }

  try {
    const state = validateArchive(value.archive);
    if (state.worldId !== value.worldId) {
      return { ok: false, reason: 'archive world id does not match its record' };
    }
    if (state.revision !== value.revision) {
      return { ok: false, reason: 'archive revision does not match its record' };
    }
    return {
      ok: true,
      state,
      checksum: (value.archive as SaveArchive).checksum,
      savedAtEpochMs: value.savedAtEpochMs as number,
    };
  } catch (error) {
    const reason =
      error instanceof ArchiveError
        ? `${error.code}: ${error.message}`
        : error instanceof Error
          ? error.message
          : 'archive validation failed';
    return { ok: false, reason };
  }
}

interface ArchiveWrite {
  readonly header: ObjectiveArchiveHeader;
  readonly batches: readonly ObjectiveEventBatch[];
}

/** Last command id written to the state's bounded log, or the bootstrap label. */
function operationIdOf(state: WorldState): string {
  return state.commandLog[state.commandLog.length - 1]?.commandId ?? 'save';
}

interface DurableArchive {
  readonly header: ObjectiveArchiveHeader;
  readonly batches: ObjectiveEventBatch[];
}

/**
 * Rejects any durable archive that is not a self-consistent, checksum-bound
 * history: the header must be well formed for the world, every batch must be
 * non-empty, belong to the world, match its checksum, cover a contiguous
 * event range that continues the previous batch, and the batches must cover
 * `archiveFloorSequence..headSequence` exactly. Nothing downstream reads an
 * archive that fails this check, so a damaged history is never trusted.
 */
function inspectDurableArchive(
  worldId: string,
  headerValue: Record<string, unknown>,
  batchValues: readonly unknown[],
): { readonly archive?: DurableArchive; readonly problems: readonly string[] } {
  const { formatVersion, archiveFloorSequence, headSequence, legacyEventsUnavailable } = headerValue;
  if (
    headerValue.worldId !== worldId ||
    formatVersion !== OBJECTIVE_ARCHIVE_FORMAT_VERSION ||
    !Number.isInteger(archiveFloorSequence) ||
    !Number.isInteger(headSequence) ||
    (archiveFloorSequence as number) < 1 ||
    (headSequence as number) < (archiveFloorSequence as number) - 1 ||
    legacyEventsUnavailable !== (archiveFloorSequence as number) - 1
  ) {
    return { problems: ['archive header is malformed'] };
  }

  const floor = archiveFloorSequence as number;
  const head = headSequence as number;
  const problems: string[] = [];
  const batches: ObjectiveEventBatch[] = [];
  const committedIds = new Set<string>();
  const ordered = [...batchValues].sort(
    (left, right) =>
      Number(isObject(left) ? left.firstSequence : undefined) -
      Number(isObject(right) ? right.firstSequence : undefined),
  );
  let expected = floor;
  for (const value of ordered) {
    if (!isObject(value)) {
      problems.push(`archive batch ${batches.length} is malformed`);
      continue;
    }
    const { checksum, ...body } = value;
    const first = body.firstSequence;
    const last = body.lastSequence;
    const events = body.events;
    const label = `archive batch ${String(first)}`;
    if (body.worldId !== worldId) problems.push(`${label} belongs to another world`);
    if (typeof checksum !== 'string' || hashCanonical(body) !== checksum) {
      problems.push(`${label} checksum is invalid`);
    }
    if (
      typeof first !== 'number' ||
      typeof last !== 'number' ||
      !Array.isArray(events) ||
      events.length === 0 ||
      last !== first + events.length - 1
    ) {
      problems.push(`${label} sequence range is invalid`);
      continue;
    }
    if (first !== expected) problems.push(`${label} does not continue from sequence ${expected}`);
    let eventsValid = true;
    for (let index = 0; index < events.length; index += 1) {
      const event = events[index];
      if (!isObject(event) || typeof event.id !== 'string') {
        problems.push(`${label} has a malformed event at sequence ${first + index}`);
        eventsValid = false;
        break;
      }
      if (event.sequence !== first + index) {
        problems.push(`${label} is not contiguous at sequence ${first + index}`);
        eventsValid = false;
        break;
      }
      // A matching batch checksum only proves the bytes were not changed after
      // commit; it says nothing about their shape. Every stored event must still
      // be one the engine can read, including legacy M0/M1 variants.
      if (!worldEventSchema.safeParse(event).success) {
        problems.push(`${label} has an invalid event at sequence ${first + index}`);
        eventsValid = false;
        break;
      }
    }
    expected = last + 1;
    // A batch with an unreadable event cannot be trusted or resolved: skip
    // causal-ref validation and id commit so the corruption is reported as an
    // archive problem instead of surfacing a TypeError from a malformed event.
    if (!eventsValid) continue;
    // References resolve against earlier committed batches or earlier events of
    // this batch, exactly as they did when the batch was committed. Legacy
    // M0/M1 events carry no references, so they stay valid.
    problems.push(...validateArchiveCausalRefs(committedIds, events as unknown as WorldEvent[]));
    for (const event of events as unknown as WorldEvent[]) committedIds.add(event.id);
    batches.push(value as unknown as ObjectiveEventBatch);
  }
  if (expected - 1 !== head) {
    problems.push(`archive tail ends at sequence ${expected - 1} but its header records ${head}`);
  }
  return problems.length > 0
    ? { problems }
    : { archive: { header: headerValue as unknown as ObjectiveArchiveHeader, batches }, problems };
}

/**
 * Checks that the durable archive still covers the stored head. The rolling
 * state window is never consulted, so a lost tail is reported instead of being
 * silently rebuilt from the last 1,000 events.
 *
 * An archive that is ahead of the head is corruption too: checkpoint recovery
 * truncates the archive in the same transaction that reinstalls the checkpoint,
 * so no valid load path leaves the archive beyond the head it serves.
 */
function archiveTailProblems(
  state: WorldState,
  headerRaw: unknown,
  batchesRaw: unknown[],
): string[] {
  if (headerRaw === undefined) {
    // Batches without a header are orphaned history: the archive can no longer
    // be ranged, checksummed or truncated, so it is corrupt at any version.
    if (batchesRaw.length > 0) return ['durable archive batches exist without a header'];
    // Only a record written before the v3 archive store may legitimately carry
    // no header. A current M2 head always owns one, including an empty history.
    if (Number(state.schemaVersion) >= 3) return ['durable archive header is missing'];
    return [];
  }
  if (!isObject(headerRaw)) return ['archive header is malformed'];
  const { worldId, archiveFloorSequence, headSequence } = headerRaw;
  if (worldId !== state.worldId || !Number.isInteger(archiveFloorSequence) || !Number.isInteger(headSequence)) {
    return ['archive header is malformed'];
  }

  const inspected = inspectDurableArchive(state.worldId, headerRaw, batchesRaw);
  const problems = [...inspected.problems];
  if (inspected.archive) {
    problems.push(...validateObjectiveProjectionRefs(
      state,
      inspected.archive.batches.flatMap((batch) => batch.events),
    ));
  }
  if (headSequence !== state.eventSequence) {
    problems.push(`archive head ${headSequence} does not match the stored head ${state.eventSequence}`);
  }
  if (archiveFloorSequence !== state.archiveFloorSequence) {
    problems.push(
      `archive floor ${archiveFloorSequence} does not match the stored head floor ${state.archiveFloorSequence}`,
    );
  }
  return problems;
}

/**
 * Plans the archive rollback that mirrors a checkpoint recovery. Only whole
 * committed batches after the checkpoint sequence are removed; a batch that
 * straddles that sequence cannot be truncated, so recovery is refused. The
 * retained batches must still cover exactly floor..checkpoint sequence.
 */
function planArchiveTruncation(
  headerValue: unknown,
  batchValues: readonly unknown[],
  target: WorldState,
): { readonly header?: ObjectiveArchiveHeader; readonly deleted: readonly ObjectiveEventBatch[] } | undefined {
  if (headerValue === undefined) {
    // A pre-v3 checkpoint has no durable archive contract; an M2 checkpoint
    // must never be reinstalled when its required archive header is missing.
    return Number(target.schemaVersion) < 3 && batchValues.length === 0
      ? { deleted: [] }
      : undefined;
  }
  if (!isObject(headerValue)) return undefined;
  const inspected = inspectDurableArchive(target.worldId, headerValue, batchValues);
  if (inspected.archive === undefined) return undefined;
  const { header, batches } = inspected.archive;
  const floor = header.archiveFloorSequence;
  if (floor !== target.archiveFloorSequence) return undefined;
  if (target.eventSequence > header.headSequence) return undefined;

  const retained: ObjectiveEventBatch[] = [];
  const deleted: ObjectiveEventBatch[] = [];
  for (const batch of batches) {
    if (batch.lastSequence <= target.eventSequence) {
      retained.push(batch);
      continue;
    }
    if (batch.firstSequence > target.eventSequence) {
      deleted.push(batch);
      continue;
    }
    // The checkpoint sequence sits inside a committed batch; no exact boundary.
    return undefined;
  }
  let expected = floor;
  for (const batch of retained) {
    if (batch.firstSequence !== expected) return undefined;
    expected = batch.lastSequence + 1;
  }
  if (expected - 1 !== target.eventSequence) return undefined;
  return {
    header: {
      worldId: target.worldId,
      formatVersion: OBJECTIVE_ARCHIVE_FORMAT_VERSION,
      archiveFloorSequence: floor,
      headSequence: target.eventSequence,
      legacyEventsUnavailable: floor - 1,
    },
    deleted,
  };
}

/**
 * Preserves the displaced objective archive, rolls it back to the checkpoint
 * sequence and reinstalls the checkpoint head in one transaction. Nothing is
 * written when the rollback cannot land on a committed batch boundary.
 */
function reinstallCheckpoint(
  database: IDBDatabase,
  worldId: string,
  head: StoredWorldRecord,
  checkpoint: StoredCheckpointRecord,
  reason: string,
  quarantinedAtEpochMs: number,
): Promise<boolean> {
  const target = checkpoint.archive.state;
  return new Promise<boolean>((resolve, reject) => {
    const transaction = database.transaction(
      [WORLDS_STORE, QUARANTINE_STORE, OBJECTIVE_ARCHIVES_STORE, OBJECTIVE_EVENTS_STORE],
      'readwrite',
    );
    const worlds = transaction.objectStore(WORLDS_STORE);
    const quarantine = transaction.objectStore(QUARANTINE_STORE);
    const archives = transaction.objectStore(OBJECTIVE_ARCHIVES_STORE);
    const eventBatches = transaction.objectStore(OBJECTIVE_EVENTS_STORE);
    let failure: Error | undefined;
    let recovered = false;
    const fail = (error: unknown) => {
      if (failure) return;
      failure = error instanceof Error ? error : new Error(String(error));
      try {
        transaction.abort();
      } catch {
        // The transaction already aborted or completed.
      }
    };
    transactionDone(transaction).then(
      () => {
        if (failure) reject(failure);
        else resolve(recovered);
      },
      (error: unknown) => reject(failure ?? error),
    );

    const headerRequest = archives.get(worldId);
    headerRequest.onerror = () => fail(headerRequest.error ?? new Error('Archive header lookup failed'));
    headerRequest.onsuccess = () => {
      const batchRequest = eventBatches.index('worldId').getAll(worldId);
      batchRequest.onerror = () => fail(batchRequest.error ?? new Error('Archive tail lookup failed'));
      batchRequest.onsuccess = () => {
        try {
          const headerValue = headerRequest.result as unknown;
          const batchValues = batchRequest.result as unknown[];
          const plan = planArchiveTruncation(headerValue, batchValues, target);
          if (!plan) return;
          quarantine.add({
            worldId,
            reason,
            archive: head.archive,
            ...(headerValue === undefined ? {} : { objectiveArchive: { header: headerValue, batches: batchValues } }),
            quarantinedAtEpochMs,
          });
          for (const batch of plan.deleted) eventBatches.delete([worldId, batch.firstSequence]);
          if (plan.header !== undefined) archives.put(plan.header);
          worlds.put({
            worldId,
            revision: checkpoint.revision,
            savedAtEpochMs: checkpoint.savedAtEpochMs,
            archive: checkpoint.archive,
          } satisfies StoredWorldRecord);
          recovered = true;
        } catch (error) {
          fail(error);
        }
      };
    };
  });
}

/**
 * Derives the header and the new contiguous batches for one committed save.
 * A batch advances the revision by exactly one, matching one committed month
 * (advance) or one non-advance command.
 */
function planArchiveWrite(
  state: WorldState,
  previous: StoredWorldRecord | undefined,
  previousHeader: ObjectiveArchiveHeader | undefined,
): ArchiveWrite {
  if (previous === undefined || previousHeader === undefined) {
    const firstSequence = state.eventSequence - state.events.length + 1;
    const header: ObjectiveArchiveHeader = {
      worldId: state.worldId,
      formatVersion: OBJECTIVE_ARCHIVE_FORMAT_VERSION,
      archiveFloorSequence: firstSequence,
      headSequence: state.eventSequence,
      legacyEventsUnavailable: firstSequence - 1,
    };
    // A zero-event history is header-only; batches always carry at least one event.
    if (state.events.length === 0) return { header, batches: [] };
    return {
      header,
      batches: [
        createObjectiveEventBatch({
          worldId: state.worldId,
          firstSequence,
          lastSequence: state.eventSequence,
          revisionBefore: 0,
          revisionAfter: 0,
          kind: 'bootstrap',
          operationId: operationIdOf(state),
          events: state.events,
        }),
      ],
    };
  }

  if (previousHeader.archiveFloorSequence !== state.archiveFloorSequence) {
    throw new Error(
      `Refusing to save a world whose archive floor changed from ${previousHeader.archiveFloorSequence} to ${state.archiveFloorSequence}`,
    );
  }
  const previousState = previous.archive.state;
  const header: ObjectiveArchiveHeader = {
    worldId: state.worldId,
    formatVersion: OBJECTIVE_ARCHIVE_FORMAT_VERSION,
    archiveFloorSequence: previousHeader.archiveFloorSequence,
    headSequence: state.eventSequence,
    legacyEventsUnavailable: previousHeader.legacyEventsUnavailable,
  };
  const newEvents = state.events.filter((event) => event.sequence > previousState.eventSequence);
  if (newEvents.length === 0) return { header, batches: [] };

  const expectedFirst = previousState.eventSequence + 1;
  const firstNew = newEvents[0]!;
  if (firstNew.sequence !== expectedFirst) {
    throw new Error(
      `Refusing to save an archive gap: expected sequence ${expectedFirst} but found ${firstNew.sequence}`,
    );
  }

  const runs: WorldEvent[][] = [];
  for (const event of newEvents) {
    const current = runs[runs.length - 1];
    if (current && current[0]!.monthIndex === event.monthIndex) current.push(event);
    else runs.push([event]);
  }
  const revisionDelta = state.revision - previousState.revision;
  if (revisionDelta !== runs.length) {
    throw new Error(
      `Refusing to save an archive whose ${runs.length} event runs do not match ${revisionDelta} committed revisions`,
    );
  }
  const previousMonth = previousState.clock.monthIndex;
  const operationId = operationIdOf(state);
  const batches = runs.map((run, index) => {
    const revisionBefore = previousState.revision + index;
    return createObjectiveEventBatch({
      worldId: state.worldId,
      firstSequence: run[0]!.sequence,
      lastSequence: run[run.length - 1]!.sequence,
      revisionBefore,
      revisionAfter: revisionBefore + 1,
      kind: run[0]!.monthIndex > previousMonth ? 'month' : 'command',
      operationId,
      events: run,
    });
  });
  return { header, batches };
}

/**
 * Rebuilds the durable batches for an imported portable history. The portable
 * envelope carries events, not original batch boundaries, so the whole
 * validated stream is installed as one checksum-bound bootstrap batch. It has
 * no prior revision to advance, so the batch records revisions 0 before/after,
 * and a zero-event world stays header-only.
 */
function planPortableBatches(state: WorldState, events: readonly WorldEvent[]): ObjectiveEventBatch[] {
  if (events.length === 0) return [];
  return [
    createObjectiveEventBatch({
      worldId: state.worldId,
      firstSequence: events[0]!.sequence,
      lastSequence: events[events.length - 1]!.sequence,
      revisionBefore: 0,
      revisionAfter: 0,
      kind: 'bootstrap',
      operationId: 'import',
      events,
    }),
  ];
}

function flattenedBatchEvents(batches: readonly unknown[]): WorldEvent[] {
  return [...batches]
    .filter(isObject)
    .sort((left, right) => Number(left.firstSequence) - Number(right.firstSequence))
    .flatMap((batch) => (Array.isArray(batch.events) ? (batch.events as WorldEvent[]) : []));
}

/**
 * Local-first persistence with a previous-head checkpoint, an explicit
 * quarantine path and a durable objective-event archive. A damaged head is
 * never silently overwritten: it is copied to quarantine before a validated
 * checkpoint becomes playable.
 */
class IndexedDbSaveStore implements SaveStore {
  private readonly factory: IDBFactory;
  private readonly dbName: string;
  private readonly now: () => number;
  private readonly maxCheckpoints: number;
  private database: Promise<IDBDatabase> | undefined;

  constructor(options: SaveStoreOptions) {
    const factory = options.indexedDB ?? globalThis.indexedDB;
    if (!factory) {
      throw new Error('IndexedDB is not available in this environment');
    }
    this.factory = factory;
    this.dbName = options.dbName ?? 'shinobi-chronicles';
    this.now = options.now ?? (() => Date.now());
    this.maxCheckpoints = Math.max(1, Math.trunc(options.maxCheckpoints ?? 3));
  }

  private getDatabase(): Promise<IDBDatabase> {
    if (!this.database) {
      this.database = openDatabase(this.factory, this.dbName);
      void this.database.catch(() => undefined);
    }
    return this.database;
  }

  async save(state: WorldState, options: SaveOptions = {}): Promise<SaveOutcome> {
    const parsed = worldStateSchema.safeParse(state);
    if (!parsed.success) {
      throw new Error(
        `Refusing to save an invalid world: ${parsed.error.issues
          .map((issue) => `${issue.path.map(String).join('.') || '<root>'}: ${issue.message}`)
          .join('; ')}`,
      );
    }
    const savedAtEpochMs = this.now();
    if (!Number.isInteger(savedAtEpochMs) || savedAtEpochMs < 0) {
      throw new Error('Save clock must return a non-negative integer');
    }
    const archive = createArchive(parsed.data, savedAtEpochMs);
    const database = await this.getDatabase();
    const guarded = Object.hasOwn(options, 'expectedPreviousRevision');

    const outcome = await new Promise<{ checkpointCreated: boolean }>((resolve, reject) => {
      const transaction = database.transaction(
        [WORLDS_STORE, CHECKPOINTS_STORE, OBJECTIVE_ARCHIVES_STORE, OBJECTIVE_EVENTS_STORE],
        'readwrite',
      );
      const worlds = transaction.objectStore(WORLDS_STORE);
      const checkpoints = transaction.objectStore(CHECKPOINTS_STORE);
      const archives = transaction.objectStore(OBJECTIVE_ARCHIVES_STORE);
      const eventBatches = transaction.objectStore(OBJECTIVE_EVENTS_STORE);
      let checkpointCreated = false;
      let identical = false;
      let failure: Error | undefined;

      const fail = (error: unknown) => {
        if (failure) return;
        failure = error instanceof Error ? error : new Error(String(error));
        try {
          transaction.abort();
        } catch {
          // The transaction already aborted or completed.
        }
      };

      transactionDone(transaction).then(
        () => {
          if (failure) reject(failure);
          else resolve({ checkpointCreated: checkpointCreated && !identical });
        },
        (error: unknown) => reject(failure ?? error),
      );

      const read = worlds.get(state.worldId);
      read.onerror = () => fail(read.error ?? new Error('Save head lookup failed'));
      read.onsuccess = () => {
        try {
          const previous = read.result as StoredWorldRecord | undefined;
          if (guarded) {
            const expected = options.expectedPreviousRevision ?? null;
            const current = previous === undefined ? null : previous.revision;
            if (current !== expected) {
              fail(new SaveConflictError(expected, current));
              return;
            }
          }
          const prune = () => {
            const list = checkpoints.index('worldId').getAll(parsed.data.worldId);
            list.onsuccess = () => {
              const existing = (list.result as StoredCheckpointRecord[])
                .slice()
                .sort((left, right) => right.revision - left.revision);
              for (const stale of existing.slice(this.maxCheckpoints)) {
                checkpoints.delete(stale.checkpointId);
              }
            };
          };

          const headerRead = archives.get(state.worldId);
          headerRead.onerror = () => fail(headerRead.error ?? new Error('Archive header lookup failed'));
          headerRead.onsuccess = () => {
            const batchRead = eventBatches.index('worldId').getAll(state.worldId);
            batchRead.onerror = () => fail(batchRead.error ?? new Error('Archive history lookup failed'));
            batchRead.onsuccess = () => {
              try {
                const header = headerRead.result as ObjectiveArchiveHeader | undefined;
                const storedBatches = batchRead.result as unknown[];
                let committedEvents: WorldEvent[] = [];
                if (previous) {
                  const previousValidation = validateStoredRecord(previous, state.worldId);
                  if (!previousValidation.ok) throw new Error(`Refusing to save over an invalid head: ${previousValidation.reason}`);
                  const archiveProblems = archiveTailProblems(previousValidation.state, header, storedBatches);
                  if (archiveProblems.length > 0) {
                    throw new Error(`Refusing to save over a corrupt objective archive: ${archiveProblems.join('; ')}`);
                  }
                  if (header !== undefined) {
                    const inspected = inspectDurableArchive(state.worldId, header as unknown as Record<string, unknown>, storedBatches);
                    if (!inspected.archive) throw new Error(`Refusing to save over a corrupt objective archive: ${inspected.problems.join('; ')}`);
                    committedEvents = inspected.archive.batches.flatMap((batch) => batch.events);
                  }
                } else if (header !== undefined || storedBatches.length > 0) {
                  throw new Error('Refusing to save over orphaned objective archive data');
                }

                const plan = planArchiveWrite(parsed.data, previous, header);
                const candidateEvents = [...committedEvents, ...plan.batches.flatMap((batch) => batch.events)];
                const projectionProblems = validateObjectiveProjectionRefs(parsed.data, candidateEvents);
                if (projectionProblems.length > 0) {
                  throw new Error(`Refusing to save invalid state event references: ${projectionProblems.join('; ')}`);
                }
                if (
                  previous &&
                  previous.revision === archive.state.revision &&
                  previous.archive?.checksum === archive.checksum
                ) {
                  identical = true;
                  return;
                }

                const committedIds = committedEvents.map((event) => event.id);
                for (const batch of plan.batches) {
                  const problems = validateArchiveCausalRefs(committedIds, batch.events);
                  if (problems.length > 0) {
                    throw new Error(`Refusing to save a broken event archive: ${problems.join('; ')}`);
                  }
                  for (const event of batch.events) committedIds.push(event.id);
                }

                if (previous) {
                  checkpoints.put({
                    checkpointId: `${previous.worldId}@${previous.revision}`,
                    worldId: previous.worldId,
                    revision: previous.revision,
                    savedAtEpochMs: previous.savedAtEpochMs,
                    archive: previous.archive,
                  });
                  checkpointCreated = true;
                }
                worlds.put({
                  worldId: parsed.data.worldId,
                  revision: archive.state.revision,
                  savedAtEpochMs,
                  archive,
                } satisfies StoredWorldRecord);
                for (const batch of plan.batches) eventBatches.put(batch);
                archives.put(plan.header);
                prune();
              } catch (error) {
                fail(error);
              }
            };
          };
        } catch (error) {
          fail(error);
        }
      };
    });

    return {
      worldId: archive.state.worldId,
      revision: archive.state.revision,
      checksum: archive.checksum,
      savedAtEpochMs,
      checkpointCreated: outcome.checkpointCreated,
    };
  }

  async load(worldId: string): Promise<LoadResult> {
    const database = await this.getDatabase();
    const readTransaction = database.transaction(
      [
        WORLDS_STORE,
        CHECKPOINTS_STORE,
        OBJECTIVE_ARCHIVES_STORE,
        OBJECTIVE_EVENTS_STORE,
      ],
      'readonly',
    );
    const readComplete = transactionDone(readTransaction);
    const [head, checkpoints, archiveHeader, archiveBatches] = await Promise.all([
      requestResult<unknown>(readTransaction.objectStore(WORLDS_STORE).get(worldId)),
      requestResult<unknown[]>(readTransaction.objectStore(CHECKPOINTS_STORE).index('worldId').getAll(worldId)),
      requestResult<unknown>(readTransaction.objectStore(OBJECTIVE_ARCHIVES_STORE).get(worldId)),
      requestResult<unknown[]>(readTransaction.objectStore(OBJECTIVE_EVENTS_STORE).index('worldId').getAll(worldId)),
    ]);
    await readComplete;

    const problems: string[] = [];
    if (head !== undefined) {
      const compatibility = classifyArchive((head as StoredWorldRecord).archive);
      if (compatibility.compatibility === 'incompatible') {
        return {
          status: 'incompatible',
          worldId,
          storedEngineVersion: compatibility.engineVersion,
          storedSchemaVersion: compatibility.schemaVersion,
        };
      }
      if (compatibility.compatibility === 'corrupt') problems.push(`head: ${compatibility.reason}`);
      const validated = validateStoredRecord(head, worldId);
      if (validated.ok) {
        const tailProblems = archiveTailProblems(validated.state, archiveHeader, archiveBatches);
        if (tailProblems.length > 0) {
          return { status: 'corrupt', worldId, problems: [...problems, ...tailProblems] };
        }
        return {
          status: 'loaded',
          worldId,
          revision: validated.state.revision,
          state: validated.state,
          checksum: validated.checksum,
          savedAtEpochMs: validated.savedAtEpochMs,
        };
      }
      problems.push(`head: ${validated.reason}`);
    }

    const ordered = (checkpoints as StoredCheckpointRecord[])
      .filter((entry) => isObject(entry) && entry.worldId === worldId)
      .sort((left, right) => right.revision - left.revision);

    for (const checkpoint of ordered) {
      const compatibility = classifyArchive(checkpoint.archive);
      if (compatibility.compatibility !== 'current') {
        problems.push(`checkpoint ${checkpoint.revision}: ${compatibility.compatibility === 'incompatible' ? `incompatible engine ${compatibility.engineVersion}` : compatibility.reason}`);
        continue;
      }
      const validated = validateStoredRecord(
        {
          worldId: checkpoint.worldId,
          revision: checkpoint.revision,
          savedAtEpochMs: checkpoint.savedAtEpochMs,
          archive: checkpoint.archive,
        },
        worldId,
      );
      if (!validated.ok) {
        problems.push(`checkpoint ${checkpoint.revision}: ${validated.reason}`);
        continue;
      }

      let quarantined = false;
      if (head !== undefined) {
        // Preserve the displaced archive, roll it back and reinstall the
        // checkpoint as the new head in one transaction, so the world is listed
        // and loadable immediately after recovery.
        const recovered = await reinstallCheckpoint(
          database,
          worldId,
          head as StoredWorldRecord,
          checkpoint,
          problems.join('; '),
          this.now(),
        );
        if (!recovered) {
          problems.push(
            `checkpoint ${checkpoint.revision}: the objective archive cannot be truncated at the checkpoint sequence`,
          );
          continue;
        }
        quarantined = true;
      }

      return {
        status: 'recovered',
        worldId,
        revision: validated.state.revision,
        state: validated.state,
        checksum: validated.checksum,
        quarantined,
      };
    }

    if (head === undefined && ordered.length === 0) {
      return { status: 'empty' };
    }
    return { status: 'corrupt', worldId, problems };
  }

  /**
   * Reads the durable objective archive for one world from a single readonly
   * snapshot of the head, header and batches. The head and its archive must
   * validate against each other before any event is returned, so an inspector
   * never presents a partial history as the whole one.
   */
  async readArchivedObjectiveEvents(worldId: string): Promise<readonly WorldEvent[]> {
    const database = await this.getDatabase();
    const transaction = database.transaction(
      [WORLDS_STORE, OBJECTIVE_ARCHIVES_STORE, OBJECTIVE_EVENTS_STORE],
      'readonly',
    );
    const readComplete = transactionDone(transaction);
    const [head, header, batches] = await Promise.all([
      requestResult<unknown>(transaction.objectStore(WORLDS_STORE).get(worldId)),
      requestResult<unknown>(transaction.objectStore(OBJECTIVE_ARCHIVES_STORE).get(worldId)),
      requestResult<unknown[]>(transaction.objectStore(OBJECTIVE_EVENTS_STORE).index('worldId').getAll(worldId)),
    ]);
    await readComplete;

    // A new world that was never saved has no durable archive to merge. Archive
    // records without a head are orphaned history, which is corruption rather
    // than an empty world.
    if (head === undefined) {
      if (header !== undefined || batches.length > 0) {
        throw new Error('Cannot read the durable archive: archive data exists without a stored world head');
      }
      return [];
    }

    const validated = validateStoredRecord(head, worldId);
    if (!validated.ok) throw new Error(`Cannot read the durable archive: ${validated.reason}`);
    const problems = archiveTailProblems(validated.state, header, batches);
    if (problems.length > 0) throw new Error(`Cannot read the durable archive: ${problems.join('; ')}`);
    // Only a head written before the v3 archive store may legitimately have none.
    if (header === undefined) return [];
    if (!isObject(header)) throw new Error('Cannot read the durable archive: archive header is malformed');

    const inspected = inspectDurableArchive(worldId, header, batches);
    if (inspected.archive === undefined) {
      throw new Error(`Cannot read the durable archive: ${inspected.problems.join('; ')}`);
    }
    return inspected.archive.batches.flatMap((batch) => batch.events);
  }

  /**
   * Installs an imported portable world head and its complete durable history
   * in one readwrite transaction. The history is re-validated against the state
   * here, batch checksums are recomputed, and the world becomes loadable only
   * once both the head and the whole archive are committed together.
   */
  async installPortableWorld(
    state: WorldState,
    objectiveEvents: readonly WorldEvent[],
  ): Promise<PortableInstallOutcome> {
    validatePortableHistory(state, objectiveEvents);
    const savedAtEpochMs = this.now();
    if (!Number.isInteger(savedAtEpochMs) || savedAtEpochMs < 0) {
      throw new Error('Save clock must return a non-negative integer');
    }
    const archive = createArchive(state, savedAtEpochMs);
    const header: ObjectiveArchiveHeader = {
      worldId: archive.state.worldId,
      formatVersion: OBJECTIVE_ARCHIVE_FORMAT_VERSION,
      archiveFloorSequence: archive.state.archiveFloorSequence,
      headSequence: archive.state.eventSequence,
      legacyEventsUnavailable: archive.state.legacyEventsUnavailable,
    };
    const batches = planPortableBatches(archive.state, objectiveEvents);
    const database = await this.getDatabase();

    return new Promise<PortableInstallOutcome>((resolve, reject) => {
      const transaction = database.transaction(
        [WORLDS_STORE, OBJECTIVE_ARCHIVES_STORE, OBJECTIVE_EVENTS_STORE],
        'readwrite',
      );
      const worlds = transaction.objectStore(WORLDS_STORE);
      const archives = transaction.objectStore(OBJECTIVE_ARCHIVES_STORE);
      const eventBatches = transaction.objectStore(OBJECTIVE_EVENTS_STORE);
      let failure: Error | undefined;
      let outcome: PortableInstallOutcome | undefined;
      const fail = (error: unknown) => {
        if (failure) return;
        failure = error instanceof Error ? error : new Error(String(error));
        try {
          transaction.abort();
        } catch {
          // The transaction already aborted or completed.
        }
      };

      transactionDone(transaction).then(
        () => {
          if (failure) reject(failure);
          else if (outcome) resolve(outcome);
          else reject(new Error('Portable import transaction completed without an outcome'));
        },
        (error: unknown) => reject(failure ?? error),
      );

      const headRead = worlds.get(archive.state.worldId);
      headRead.onerror = () => fail(headRead.error ?? new Error('Import head lookup failed'));
      headRead.onsuccess = () => {
        const headerRead = archives.get(archive.state.worldId);
        headerRead.onerror = () => fail(headerRead.error ?? new Error('Import header lookup failed'));
        headerRead.onsuccess = () => {
          const batchRead = eventBatches.index('worldId').getAll(archive.state.worldId);
          batchRead.onerror = () => fail(batchRead.error ?? new Error('Import archive lookup failed'));
          batchRead.onsuccess = () => {
            try {
              const existingHead = headRead.result;
              const existingHeader = headerRead.result;
              const existingBatches = batchRead.result as unknown[];
              if (existingHead !== undefined) {
                const validated = validateStoredRecord(existingHead, archive.state.worldId);
                if (!validated.ok) {
                  throw new PortableImportConflictError(
                    archive.state.worldId,
                    `the existing world is not readable (${validated.reason})`,
                  );
                }
                const archiveProblems = archiveTailProblems(
                  validated.state,
                  existingHeader,
                  existingBatches,
                );
                if (archiveProblems.length > 0) {
                  throw new PortableImportConflictError(
                    archive.state.worldId,
                    `the existing objective archive is corrupt (${archiveProblems.join('; ')})`,
                  );
                }
                const identical =
                  validated.checksum === archive.checksum &&
                  existingHeader !== undefined &&
                  hashCanonical(flattenedBatchEvents(existingBatches)) === hashCanonical(objectiveEvents);
                if (!identical) throw new PortableImportConflictError(archive.state.worldId);
                outcome = {
                  worldId: archive.state.worldId,
                  revision: validated.state.revision,
                  installed: false,
                };
                return;
              }
              // Any archive records without a head are orphaned history; never
              // overwrite or adopt them silently.
              if (existingHeader !== undefined || existingBatches.length > 0) {
                throw new PortableImportConflictError(
                  archive.state.worldId,
                  'objective archive records exist without a stored head',
                );
              }
              archives.put(header);
              for (const batch of batches) eventBatches.put(batch);
              worlds.put({
                worldId: archive.state.worldId,
                revision: archive.state.revision,
                savedAtEpochMs,
                archive,
              } satisfies StoredWorldRecord);
              outcome = {
                worldId: archive.state.worldId,
                revision: archive.state.revision,
                installed: true,
              };
            } catch (error) {
              fail(error);
            }
          };
        };
      };
    });
  }

  async listWorlds(): Promise<WorldListItem[]> {
    const database = await this.getDatabase();
    const transaction = database.transaction(WORLDS_STORE, 'readonly');
    const records = await requestResult<unknown[]>(transaction.objectStore(WORLDS_STORE).getAll());
    return records
      .filter(
        (record): record is StoredWorldRecord =>
          isObject(record) &&
          typeof record.worldId === 'string' &&
          Number.isInteger(record.revision) &&
          Number.isInteger(record.savedAtEpochMs),
      )
      .map((record) => {
        const archiveStatus = classifyArchive(record.archive);
        // A record that declares the current versions but does not validate is
        // neither playable nor migratable, so it is listed as incompatible with
        // no legacy controls. Only a malformed envelope is reported as corrupt.
        const compatibility: WorldListItem['compatibility'] =
          archiveStatus.compatibility !== 'current'
            ? archiveStatus.compatibility
            : validateStoredRecord(record, record.worldId).ok
              ? 'current'
              : 'incompatible';
        return {
          worldId: record.worldId,
          revision: record.revision,
          savedAtEpochMs: record.savedAtEpochMs,
          ...(archiveStatus.compatibility === 'incompatible'
            ? {
                legacyM0: archiveStatus.validM0 !== undefined,
                ...(archiveStatus.validM1 !== undefined ? { legacyM1: true } : {}),
              }
            : compatibility === 'incompatible'
              ? { legacyM0: false }
              : {}),
          compatibility,
          ...(isObject(record.archive) && isObject(record.archive.state) && isObject(record.archive.state.migrationSource) && typeof record.archive.state.migrationSource.worldId === 'string'
            ? { migrationSourceWorldId: record.archive.state.migrationSource.worldId }
            : {}),
        };
      })
      .sort((left, right) => right.savedAtEpochMs - left.savedAtEpochMs);
  }

  close(): void {
    void this.database?.then((database) => database.close(), () => undefined);
  }

  async exportLegacyArchive(worldId: string): Promise<string> {
    const database = await this.getDatabase();
    const transaction = database.transaction([WORLDS_STORE, LEGACY_BACKUPS_STORE], 'readonly');
    const backupRequest = transaction.objectStore(LEGACY_BACKUPS_STORE).get(worldId);
    const sourceRequest = transaction.objectStore(WORLDS_STORE).get(worldId);
    const [backup, sourceRecord] = await Promise.all([requestResult<unknown>(backupRequest), requestResult<unknown>(sourceRequest)]);
    const source = backup ?? sourceRecord;
    if (!isObject(source)) throw new Error(`No saved world or legacy backup exists for ${worldId}`);
    const archive = 'archive' in source ? source.archive : source;
    const legacy = classifyLegacy(archive);
    if (!legacy) throw new Error(`No valid legacy M0 or M1 archive exists for ${worldId}`);
    return JSON.stringify(legacy.archive);
  }

  async exportRawBackup(worldId: string): Promise<string> {
    const database = await this.getDatabase();
    const transaction = database.transaction([WORLDS_STORE, LEGACY_BACKUPS_STORE], 'readonly');
    const sourceRequest = transaction.objectStore(WORLDS_STORE).get(worldId);
    const backupRequest = transaction.objectStore(LEGACY_BACKUPS_STORE).get(worldId);
    const [source, backup] = await Promise.all([requestResult<unknown>(sourceRequest), requestResult<unknown>(backupRequest)]);
    const selected = source ?? backup;
    if (!isObject(selected)) throw new Error(`No stored data exists for ${worldId}`);
    const archive = 'archive' in selected ? selected.archive : selected;
    const text = JSON.stringify(archive);
    if (typeof text !== 'string') throw new Error('Stored record cannot be serialized as raw JSON');
    return text;
  }

  async migrateLegacyWorld(worldId: string): Promise<MigrationResult> {
    const database = await this.getDatabase();
    const transaction = database.transaction([WORLDS_STORE, LEGACY_BACKUPS_STORE], 'readonly');
    const sourceRequest = transaction.objectStore(WORLDS_STORE).get(worldId);
    const backupRequest = transaction.objectStore(LEGACY_BACKUPS_STORE).get(worldId);
    const [source, backup] = await Promise.all([requestResult<unknown>(sourceRequest), requestResult<unknown>(backupRequest)]);
    const selected = isObject(source) && 'archive' in source
      ? source.archive
      : isObject(backup) && 'archive' in backup
        ? backup.archive
        : undefined;
    const legacy = classifyLegacy(selected);
    if (!legacy) throw new Error(`No valid legacy M0 or M1 world exists for ${worldId}`);
    return this.commitMigration(legacy);
  }

  async inspectLegacyMigration(worldId: string): Promise<LegacyMigrationInspection> {
    const database = await this.getDatabase();
    const sourceTx = database.transaction([WORLDS_STORE, LEGACY_BACKUPS_STORE], 'readonly');
    const sourceDone = transactionDone(sourceTx);
    const sourceRequest = sourceTx.objectStore(WORLDS_STORE).get(worldId);
    const backupRequest = sourceTx.objectStore(LEGACY_BACKUPS_STORE).get(worldId);
    const [source, backup] = await Promise.all([
      requestResult<unknown>(sourceRequest),
      requestResult<unknown>(backupRequest),
    ]);
    await sourceDone;
    const selected = isObject(source) && 'archive' in source
      ? source.archive
      : isObject(backup) && 'archive' in backup
        ? backup.archive
        : undefined;
    const legacy = classifyLegacy(selected);
    if (!legacy) return 'invalid';
    const targetState = convertLegacy(legacy).state;

    const targetTx = database.transaction(WORLDS_STORE, 'readonly');
    const targetDone = transactionDone(targetTx);
    const target = await requestResult<unknown>(targetTx.objectStore(WORLDS_STORE).get(targetState.worldId));
    await targetDone;
    if (target === undefined) return 'available';
    if (!isObject(target) || !('archive' in target)) return 'target_conflict';
    try {
      const existing = validateArchive(target.archive);
      return existing.migrationSource?.worldId === legacy.archive.state.worldId &&
        existing.migrationSource.archiveChecksum === legacy.archive.checksum
        ? 'already_migrated'
        : 'target_conflict';
    } catch {
      return 'target_conflict';
    }
  }

  async migrateLegacyArchive(text: string): Promise<MigrationResult> {
    if (new TextEncoder().encode(text).byteLength > MAX_ARCHIVE_BYTES) {
      throw new Error(`Legacy archive exceeds the ${MAX_ARCHIVE_BYTES} byte import limit`);
    }
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { throw new Error('Legacy archive is not valid JSON'); }
    const legacy = classifyLegacy(raw);
    if (!legacy) throw new Error('Legacy archive is not a valid M0 or M1 save');
    return this.commitMigration(legacy);
  }

  private async commitMigration(legacy: LegacyArchive): Promise<MigrationResult> {
    const migration = convertLegacy(legacy);
    const causalProblems = validateArchiveCausalRefs([], migration.archiveEvents);
    if (causalProblems.length > 0) {
      throw new Error(`Migration event archive is invalid: ${causalProblems.join('; ')}`);
    }
    const savedAtEpochMs = this.now();
    const targetArchive = createArchive(migration.state, savedAtEpochMs);
    const database = await this.getDatabase();
    const tx = database.transaction(
      [WORLDS_STORE, LEGACY_BACKUPS_STORE, OBJECTIVE_ARCHIVES_STORE, OBJECTIVE_EVENTS_STORE],
      'readwrite',
    );
    const worlds = tx.objectStore(WORLDS_STORE);
    const backups = tx.objectStore(LEGACY_BACKUPS_STORE);
    const archives = tx.objectStore(OBJECTIVE_ARCHIVES_STORE);
    const eventBatches = tx.objectStore(OBJECTIVE_EVENTS_STORE);
    let failure: Error | undefined;
    let result: MigrationResult | undefined;
    let completedReads = 0;
    const fail = (error: unknown) => {
      failure = error instanceof Error ? error : new Error(String(error));
      try { tx.abort(); } catch { /* transaction already inactive */ }
    };
    const onBothReads = () => {
      completedReads += 1;
      if (completedReads !== 2) return;
      try {
        const target = targetRead.result as StoredWorldRecord | undefined;
        const priorBackup = backupRead.result as { worldId: string; archive: unknown } | undefined;
        if (priorBackup) {
          const prior = classifyLegacy(priorBackup.archive);
          if (!prior) throw new Error('Migration conflict: an existing legacy backup is corrupt or unsupported');
          if (prior.archive.checksum !== legacy.archive.checksum) {
            throw new Error('Migration conflict: a different source checksum already has a legacy backup');
          }
        }
        if (target) {
          const loaded = validateArchive(target.archive);
          if (loaded.migrationSource?.worldId === legacy.archive.state.worldId && loaded.migrationSource.archiveChecksum === legacy.archive.checksum) {
            result = { worldId: loaded.worldId, state: loaded, alreadyMigrated: true };
            if (!priorBackup) backups.put({ worldId: legacy.archive.state.worldId, archive: legacy.archive, savedAtEpochMs });
            return;
          }
          throw new Error('Migration conflict: a different legacy world already uses this M2 identity');
        }
        worlds.put({
          worldId: migration.state.worldId,
          revision: migration.state.revision,
          savedAtEpochMs,
          archive: targetArchive,
        } satisfies StoredWorldRecord);
        backups.put({ worldId: legacy.archive.state.worldId, archive: legacy.archive, savedAtEpochMs });
        archives.put({
          worldId: migration.state.worldId,
          formatVersion: OBJECTIVE_ARCHIVE_FORMAT_VERSION,
          archiveFloorSequence: migration.archiveFloorSequence,
          headSequence: migration.state.eventSequence,
          legacyEventsUnavailable: migration.state.legacyEventsUnavailable,
        } satisfies ObjectiveArchiveHeader);
        eventBatches.put(createObjectiveEventBatch({
          worldId: migration.state.worldId,
          firstSequence: migration.archiveFloorSequence,
          lastSequence: migration.state.eventSequence,
          revisionBefore: 0,
          revisionAfter: 0,
          kind: 'migration',
          operationId: 'migration',
          events: migration.archiveEvents,
        }));
        result = { worldId: migration.state.worldId, state: migration.state, alreadyMigrated: false };
      } catch (error) { fail(error); }
    };
    const targetRead = worlds.get(migration.state.worldId);
    const backupRead = backups.get(legacy.archive.state.worldId);
    targetRead.onsuccess = onBothReads;
    targetRead.onerror = () => fail(targetRead.error ?? new Error('Migration target lookup failed'));
    backupRead.onsuccess = onBothReads;
    backupRead.onerror = () => fail(backupRead.error ?? new Error('Legacy backup lookup failed'));
    await transactionDone(tx).catch((error: unknown) => { throw failure ?? error; });
    if (!result) throw new Error('Migration transaction completed without a result');
    return result;
  }
}

export function openSaveStore(options: SaveStoreOptions = {}): SaveStore {
  return new IndexedDbSaveStore(options);
}

/** Exposed for diagnostics; the checksum is the same canonical state hash. */
export function checksumOf(state: WorldState): string {
  return hashWorldState(state);
}
