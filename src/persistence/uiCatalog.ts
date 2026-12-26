/**
 * M10 new-UI metadata catalog (design §4.2, D54).
 *
 * IndexedDB `shinobi-ui-catalog-v1` (version 1, store `entries`, keyPath `key`
 * with `key = engine/worldId/branchId`). It only records metadata for worlds
 * the new UI created, imported, or explicitly saved: it never scans legacy
 * databases, never migrates, and never deletes world records. A catalog write
 * failure leaves every stored world untouched.
 */
export const UI_CATALOG_DB_NAME = 'shinobi-ui-catalog-v1';
export const UI_CATALOG_STORE = 'entries';
export const UI_CATALOG_VERSION = 1;
export const UI_CATALOG_LABEL_MAX_LENGTH = 40;
export const UI_CATALOG_ENTRY_UI_FORMAT = 1 as const;

export type UiCatalogEngine = 'm9' | 'm5' | 'm6';

export interface UiCatalogEntry {
  readonly key: string;
  readonly engine: UiCatalogEngine;
  readonly worldId: string;
  readonly branchId: string;
  readonly label: string;
  readonly lastOpenedAt: number;
  readonly lastSavedAt: number;
  readonly uiFormat: 1;
}

export interface UiCatalogRegisterInput {
  readonly engine: UiCatalogEngine;
  readonly worldId: string;
  readonly branchId: string;
  readonly label: string;
  readonly lastOpenedAt: number;
  readonly lastSavedAt: number;
}

export interface UiCatalogStore {
  /** Entries sorted by `lastOpenedAt` descending (stable key tie-break). */
  list(): Promise<readonly UiCatalogEntry[]>;
  register(input: UiCatalogRegisterInput): Promise<UiCatalogEntry>;
  remove(key: string): Promise<void>;
  close(): void;
}

export interface UiCatalogOptions {
  readonly indexedDB?: IDBFactory;
  readonly dbName?: string;
}

export type UiCatalogErrorCode = 'INVALID_ENTRY' | 'CATALOG_UNAVAILABLE';

export class UiCatalogError extends Error {
  constructor(readonly code: UiCatalogErrorCode, message: string) {
    super(message);
    this.name = 'UiCatalogError';
  }
}

export function catalogKey(engine: UiCatalogEngine, worldId: string, branchId: string): string {
  return `${engine}/${worldId}/${branchId}`;
}

function isEngine(value: unknown): value is UiCatalogEngine {
  return value === 'm9' || value === 'm5' || value === 'm6';
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && Number.isSafeInteger(value);
}

function invalid(message: string): never {
  throw new UiCatalogError('INVALID_ENTRY', message);
}

function normalizeEntry(input: UiCatalogRegisterInput): UiCatalogEntry {
  if (!isEngine(input.engine)) invalid('catalog engine must be m9, m5 or m6');
  if (typeof input.worldId !== 'string' || input.worldId.length < 1 || input.worldId.length > 64) {
    invalid('catalog worldId must be a string of 1..64 characters');
  }
  if (typeof input.branchId !== 'string' || input.branchId.length < 1 || input.branchId.length > 128) {
    invalid('catalog branchId must be a string of 1..128 characters');
  }
  const label = typeof input.label === 'string' ? input.label.trim() : '';
  if (label.length < 1 || label.length > UI_CATALOG_LABEL_MAX_LENGTH) {
    invalid(`catalog label must be 1..${UI_CATALOG_LABEL_MAX_LENGTH} characters`);
  }
  if (!isNonNegativeInt(input.lastOpenedAt)) invalid('catalog lastOpenedAt must be a non-negative integer timestamp');
  if (!isNonNegativeInt(input.lastSavedAt)) invalid('catalog lastSavedAt must be a non-negative integer timestamp');
  return {
    key: catalogKey(input.engine, input.worldId, input.branchId),
    engine: input.engine,
    worldId: input.worldId,
    branchId: input.branchId,
    label,
    lastOpenedAt: input.lastOpenedAt,
    lastSavedAt: input.lastSavedAt,
    uiFormat: UI_CATALOG_ENTRY_UI_FORMAT,
  };
}

function compareEntries(left: UiCatalogEntry, right: UiCatalogEntry): number {
  if (left.lastOpenedAt !== right.lastOpenedAt) return right.lastOpenedAt - left.lastOpenedAt;
  return left.key < right.key ? -1 : left.key > right.key ? 1 : 0;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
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

function wrapCatalogError(error: unknown): UiCatalogError {
  if (error instanceof UiCatalogError) return error;
  const message = error instanceof Error && error.message.length > 0
    ? error.message
    : 'UI catalog is unavailable';
  return new UiCatalogError('CATALOG_UNAVAILABLE', message);
}

export function openUiCatalog(options: UiCatalogOptions = {}): UiCatalogStore {
  const dbName = options.dbName ?? UI_CATALOG_DB_NAME;
  const factory = options.indexedDB ?? globalThis.indexedDB;
  let dbPromise: Promise<IDBDatabase> | null = null;
  let closed = false;

  function openDb(): Promise<IDBDatabase> {
    if (closed) return Promise.reject(new UiCatalogError('CATALOG_UNAVAILABLE', 'UI catalog is closed'));
    if (dbPromise !== null) return dbPromise;
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      if (factory === undefined || factory === null) {
        reject(new UiCatalogError('CATALOG_UNAVAILABLE', 'IndexedDB is unavailable in this environment'));
        return;
      }
      let request: IDBOpenDBRequest;
      try {
        request = factory.open(dbName, UI_CATALOG_VERSION);
      } catch (error) {
        reject(wrapCatalogError(error));
        return;
      }
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(UI_CATALOG_STORE)) {
          db.createObjectStore(UI_CATALOG_STORE, { keyPath: 'key' });
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        if (closed) {
          db.close();
          reject(new UiCatalogError('CATALOG_UNAVAILABLE', 'UI catalog is closed'));
          return;
        }
        db.onversionchange = () => db.close();
        resolve(db);
      };
      request.onerror = () => reject(wrapCatalogError(request.error ?? new Error('Unable to open UI catalog')));
      request.onblocked = () => reject(new UiCatalogError('CATALOG_UNAVAILABLE', 'UI catalog open was blocked'));
    });
    // A failed open must not poison later retries.
    void dbPromise.catch(() => undefined);
    return dbPromise;
  }

  async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => Promise<T>): Promise<T> {
    let db: IDBDatabase;
    try {
      db = await openDb();
    } catch (error) {
      throw wrapCatalogError(error);
    }
    try {
      const transaction = db.transaction(UI_CATALOG_STORE, mode);
      const done = transactionDone(transaction);
      const store = transaction.objectStore(UI_CATALOG_STORE);
      const result = await run(store);
      await done;
      return result;
    } catch (error) {
      throw wrapCatalogError(error);
    }
  }

  return {
    async list(): Promise<readonly UiCatalogEntry[]> {
      const rows = await withStore('readonly', (store) => requestToPromise(store.getAll()));
      const entries: UiCatalogEntry[] = [];
      for (const row of rows as unknown[]) {
        if (typeof row !== 'object' || row === null) continue;
        const candidate = row as Partial<UiCatalogEntry>;
        if (typeof candidate.key !== 'string' || !isEngine(candidate.engine)
          || typeof candidate.worldId !== 'string' || typeof candidate.branchId !== 'string'
          || typeof candidate.label !== 'string'
          || !isNonNegativeInt(candidate.lastOpenedAt) || !isNonNegativeInt(candidate.lastSavedAt)
          || candidate.uiFormat !== UI_CATALOG_ENTRY_UI_FORMAT) {
          continue;
        }
        entries.push({
          key: candidate.key,
          engine: candidate.engine,
          worldId: candidate.worldId,
          branchId: candidate.branchId,
          label: candidate.label,
          lastOpenedAt: candidate.lastOpenedAt,
          lastSavedAt: candidate.lastSavedAt,
          uiFormat: UI_CATALOG_ENTRY_UI_FORMAT,
        });
      }
      return entries.sort(compareEntries);
    },

    async register(input: UiCatalogRegisterInput): Promise<UiCatalogEntry> {
      const entry = normalizeEntry(input);
      await withStore('readwrite', async (store) => {
        store.put(entry);
      });
      return entry;
    },

    async remove(key: string): Promise<void> {
      if (typeof key !== 'string' || key.length === 0) invalid('catalog key must be a non-empty string');
      await withStore('readwrite', async (store) => {
        store.delete(key);
      });
    },

    close(): void {
      closed = true;
      if (dbPromise !== null) {
        void dbPromise.then((db) => db.close(), () => undefined);
      }
      dbPromise = null;
    },
  };
}
