import {
  ArchiveError,
  MAX_ARCHIVE_BYTES,
  createArchive,
  validateArchive,
  type SaveArchive,
} from './archive';
import { hashWorldState } from '../simulation/core/state';
import { ENGINE_VERSION, SCHEMA_VERSION, worldStateSchema, type WorldState } from '../simulation/core/types';
import { validateM0Archive, type M0Archive, M0_ENGINE_VERSION, M0_SCHEMA_VERSION } from './legacyM0';
import { migrateM0Archive } from './migration';
import { HASH_VERSION } from '../simulation/core/hash';

const DB_VERSION = 2;
const WORLDS_STORE = 'worlds';
const CHECKPOINTS_STORE = 'checkpoints';
const QUARANTINE_STORE = 'quarantine';
const LEGACY_BACKUPS_STORE = 'legacyBackups';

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

export type LegacyMigrationInspection = 'available' | 'already_migrated' | 'target_conflict' | 'invalid';

export interface SaveStore {
  save(state: WorldState, options?: SaveOptions): Promise<SaveOutcome>;
  load(worldId: string): Promise<LoadResult>;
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
  | { compatibility: 'incompatible'; engineVersion: string; schemaVersion: number; validM0?: M0Archive }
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
  if (value.formatVersion === 1 && value.hashAlgorithm === HASH_VERSION && value.engineVersion === ENGINE_VERSION && schemaVersion === SCHEMA_VERSION) return { compatibility: 'current' };
  if (value.formatVersion === 1 && value.hashAlgorithm === HASH_VERSION && value.engineVersion === M0_ENGINE_VERSION && schemaVersion === M0_SCHEMA_VERSION) {
    try {
      return { compatibility: 'incompatible', engineVersion: value.engineVersion, schemaVersion: schemaVersion as number, validM0: validateM0Archive(value) };
    } catch (error) {
      return { compatibility: 'corrupt', reason: error instanceof Error ? error.message : 'M0 archive is invalid' };
    }
  }
  return { compatibility: 'incompatible', engineVersion: value.engineVersion, schemaVersion: schemaVersion as number };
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

/**
 * Local-first persistence with a previous-head checkpoint and an explicit
 * quarantine path. A damaged head is never silently overwritten: it is copied
 * to quarantine before a validated checkpoint becomes playable.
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
      const transaction = database.transaction([WORLDS_STORE, CHECKPOINTS_STORE], 'readwrite');
      const worlds = transaction.objectStore(WORLDS_STORE);
      const checkpoints = transaction.objectStore(CHECKPOINTS_STORE);
      let checkpointCreated = false;
      let identical = false;

      const read = worlds.get(parsed.data.worldId);
      read.onsuccess = () => {
        try {
          const previous = read.result as StoredWorldRecord | undefined;
          if (guarded) {
            const expected = options.expectedPreviousRevision ?? null;
            const current = previous === undefined ? null : previous.revision;
            if (current !== expected) {
              transaction.abort();
              reject(new SaveConflictError(expected, current));
              return;
            }
          }
          if (
            previous &&
            previous.revision === archive.state.revision &&
            previous.archive?.checksum === archive.checksum
          ) {
            identical = true;
            return;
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

          const list = checkpoints.index('worldId').getAll(parsed.data.worldId);
          list.onsuccess = () => {
            const existing = (list.result as StoredCheckpointRecord[])
              .slice()
              .sort((left, right) => right.revision - left.revision);
            for (const stale of existing.slice(this.maxCheckpoints)) {
              checkpoints.delete(stale.checkpointId);
            }
          };
        } catch (error) {
          transaction.abort();
          reject(error);
        }
      };

      transactionDone(transaction).then(
        () => resolve({ checkpointCreated: checkpointCreated && !identical }),
        reject,
      );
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
    const readTransaction = database.transaction([WORLDS_STORE, CHECKPOINTS_STORE], 'readonly');
    const head = await requestResult<unknown>(readTransaction.objectStore(WORLDS_STORE).get(worldId));
    const checkpoints = await requestResult<unknown[]>(
      readTransaction.objectStore(CHECKPOINTS_STORE).index('worldId').getAll(worldId),
    );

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
        // Quarantine the damaged head and reinstall the validated checkpoint as
        // the new head in the same transaction, so the world is listed and
        // loadable immediately after recovery instead of existing only as an
        // in-memory copy plus a checkpoint.
        const quarantineTransaction = database.transaction(
          [WORLDS_STORE, QUARANTINE_STORE],
          'readwrite',
        );
        quarantineTransaction.objectStore(QUARANTINE_STORE).add({
          worldId,
          reason: problems.join('; '),
          archive: (head as StoredWorldRecord).archive,
          quarantinedAtEpochMs: this.now(),
        });
        quarantineTransaction.objectStore(WORLDS_STORE).put({
          worldId,
          revision: checkpoint.revision,
          savedAtEpochMs: checkpoint.savedAtEpochMs,
          archive: checkpoint.archive,
        } satisfies StoredWorldRecord);
        await transactionDone(quarantineTransaction);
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
        return {
          worldId: record.worldId,
          revision: record.revision,
          savedAtEpochMs: record.savedAtEpochMs,
          ...(archiveStatus.compatibility === 'incompatible'
            ? { legacyM0: archiveStatus.validM0 !== undefined }
            : {}),
          compatibility: archiveStatus.compatibility !== 'current'
            ? archiveStatus.compatibility
            : validateStoredRecord(record, record.worldId).ok ? 'current' as const : 'corrupt' as const,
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
    validateM0Archive(archive);
    return JSON.stringify(archive);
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
    if (isObject(source) && 'archive' in source) {
      const archive = validateM0Archive(source.archive);
      return this.commitMigration(archive);
    }
    if (isObject(backup) && 'archive' in backup) {
      const archive = validateM0Archive(backup.archive);
      return this.commitMigration(archive);
    }
    throw new Error(`No valid legacy M0 world exists for ${worldId}`);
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
    let archive: M0Archive;
    let targetState: WorldState;
    try {
      archive = validateM0Archive(selected);
      targetState = migrateM0Archive(archive);
    } catch {
      return 'invalid';
    }

    const targetTx = database.transaction(WORLDS_STORE, 'readonly');
    const targetDone = transactionDone(targetTx);
    const target = await requestResult<unknown>(targetTx.objectStore(WORLDS_STORE).get(targetState.worldId));
    await targetDone;
    if (target === undefined) return 'available';
    if (!isObject(target) || !('archive' in target)) return 'target_conflict';
    try {
      const existing = validateArchive(target.archive);
      return existing.migrationSource?.worldId === archive.state.worldId &&
        existing.migrationSource.archiveChecksum === archive.checksum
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
    return this.commitMigration(validateM0Archive(raw));
  }

  private async commitMigration(archive: M0Archive): Promise<MigrationResult> {
    const state = migrateM0Archive(archive);
    const savedAtEpochMs = this.now();
    const m1Archive = createArchive(state, savedAtEpochMs);
    const database = await this.getDatabase();
    const tx = database.transaction([WORLDS_STORE, CHECKPOINTS_STORE, LEGACY_BACKUPS_STORE], 'readwrite');
    const worlds = tx.objectStore(WORLDS_STORE);
    const backups = tx.objectStore(LEGACY_BACKUPS_STORE);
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
          const priorStatus = classifyArchive(priorBackup.archive);
          if (priorStatus.compatibility !== 'incompatible' || priorStatus.validM0 === undefined) {
            throw new Error('Migration conflict: an existing legacy backup is corrupt or unsupported');
          }
          const prior = validateM0Archive(priorBackup.archive);
          if (prior.checksum !== archive.checksum) throw new Error('Migration conflict: a different source checksum already has a legacy backup');
        }
        if (target) {
          const loaded = validateArchive(target.archive);
          if (loaded.migrationSource?.worldId === archive.state.worldId && loaded.migrationSource.archiveChecksum === archive.checksum) {
            result = { worldId: loaded.worldId, state: loaded, alreadyMigrated: true };
            if (!priorBackup) backups.put({ worldId: archive.state.worldId, archive, savedAtEpochMs });
            return;
          }
          throw new Error('Migration conflict: a different M1 world already uses this identity');
        }
        worlds.put({ worldId: state.worldId, revision: state.revision, savedAtEpochMs, archive: m1Archive } satisfies StoredWorldRecord);
        backups.put({ worldId: archive.state.worldId, archive, savedAtEpochMs });
        result = { worldId: state.worldId, state, alreadyMigrated: false };
      } catch (error) { fail(error); }
    };
    const targetRead = worlds.get(state.worldId);
    const backupRead = backups.get(archive.state.worldId);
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
