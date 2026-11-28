import {
  ArchiveError,
  createArchive,
  validateArchive,
  type SaveArchive,
} from './archive';
import { assertWorldInvariants } from '../simulation/core/invariants';
import { hashWorldState } from '../simulation/core/state';
import { worldStateSchema, type WorldState } from '../simulation/core/types';

const DB_VERSION = 1;
const WORLDS_STORE = 'worlds';
const CHECKPOINTS_STORE = 'checkpoints';
const QUARANTINE_STORE = 'quarantine';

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

export type LoadResult = LoadedWorld | RecoveredWorld | CorruptWorld | { readonly status: 'empty' };

export interface SaveStore {
  save(state: WorldState, options?: SaveOptions): Promise<SaveOutcome>;
  load(worldId: string): Promise<LoadResult>;
  listWorlds(): Promise<WorldListItem[]>;
  close(): void;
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
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open the save database'));
    request.onblocked = () => reject(new Error('Save database open is blocked by another connection'));
  });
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
  private readonly database: Promise<IDBDatabase>;

  constructor(options: SaveStoreOptions) {
    const factory = options.indexedDB ?? globalThis.indexedDB;
    if (!factory) {
      throw new Error('IndexedDB is not available in this environment');
    }
    this.factory = factory;
    this.dbName = options.dbName ?? 'shinobi-chronicles';
    this.now = options.now ?? (() => Date.now());
    this.maxCheckpoints = Math.max(1, Math.trunc(options.maxCheckpoints ?? 3));
    this.database = openDatabase(this.factory, this.dbName);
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
    assertWorldInvariants(parsed.data);

    const savedAtEpochMs = this.now();
    if (!Number.isInteger(savedAtEpochMs) || savedAtEpochMs < 0) {
      throw new Error('Save clock must return a non-negative integer');
    }
    const archive = createArchive(parsed.data, savedAtEpochMs);
    const database = await this.database;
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
    const database = await this.database;
    const readTransaction = database.transaction([WORLDS_STORE, CHECKPOINTS_STORE], 'readonly');
    const head = await requestResult<unknown>(readTransaction.objectStore(WORLDS_STORE).get(worldId));
    const checkpoints = await requestResult<unknown[]>(
      readTransaction.objectStore(CHECKPOINTS_STORE).index('worldId').getAll(worldId),
    );

    const problems: string[] = [];
    if (head !== undefined) {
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
    const database = await this.database;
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
      .map((record) => ({
        worldId: record.worldId,
        revision: record.revision,
        savedAtEpochMs: record.savedAtEpochMs,
      }))
      .sort((left, right) => right.savedAtEpochMs - left.savedAtEpochMs);
  }

  close(): void {
    void this.database.then((database) => database.close());
  }
}

export function openSaveStore(options: SaveStoreOptions = {}): SaveStore {
  return new IndexedDbSaveStore(options);
}

/** Exposed for diagnostics; the checksum is the same canonical state hash. */
export function checksumOf(state: WorldState): string {
  return hashWorldState(state);
}
