import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import {
  UI_CATALOG_DB_NAME,
  UI_CATALOG_LABEL_MAX_LENGTH,
  UI_CATALOG_STORE,
  UI_CATALOG_VERSION,
  UiCatalogError,
  catalogKey,
  openUiCatalog,
} from '../../src/persistence/uiCatalog';

const NOW = 1_700_000_000_000;

function entry(
  overrides: Partial<{
    engine: 'm9' | 'm5' | 'm6';
    worldId: string;
    branchId: string;
    label: string;
    lastOpenedAt: number;
    lastSavedAt: number;
  }> = {},
) {
  return {
    engine: 'm9' as const,
    worldId: 'world_a',
    branchId: 'main',
    label: '木叶纪事',
    lastOpenedAt: NOW,
    lastSavedAt: NOW,
    ...overrides,
  };
}

function openRawDb(factory: IDBFactory, name: string, version: number, upgrade: (db: IDBDatabase) => void): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, version);
    request.onupgradeneeded = () => upgrade(request.result);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function readAll(db: IDBDatabase, storeName: string): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const request = tx.objectStore(storeName).getAll();
    request.onsuccess = () => resolve(request.result as unknown[]);
    request.onerror = () => reject(request.error);
  });
}

describe('uiCatalog: new UI metadata catalog (shinobi-ui-catalog-v1)', () => {
  it('uses the fixed database/store/keyPath schema and starts empty', async () => {
    const factory = new IDBFactory();
    const store = openUiCatalog({ indexedDB: factory });
    expect(await store.list()).toEqual([]);

    // Registering one entry materialises the fixed schema.
    await store.register(entry({ worldId: 'world_schema' }));
    const raw = await openRawDb(factory, UI_CATALOG_DB_NAME, UI_CATALOG_VERSION, () => undefined);
    expect(raw.version).toBe(UI_CATALOG_VERSION);
    expect(Array.from(raw.objectStoreNames)).toEqual([UI_CATALOG_STORE]);
    const tx = raw.transaction(UI_CATALOG_STORE, 'readonly');
    const objectStore = tx.objectStore(UI_CATALOG_STORE);
    expect(objectStore.keyPath).toBe('key');
    const rows = await readAll(raw, UI_CATALOG_STORE);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({
      key: 'm9/world_schema/main',
      engine: 'm9',
      worldId: 'world_schema',
      branchId: 'main',
      label: '木叶纪事',
      lastOpenedAt: NOW,
      lastSavedAt: NOW,
      uiFormat: 1,
    });
    raw.close();
    store.close();
  });

  it('sorts by lastOpenedAt descending with a stable key tie-break and upserts by key', async () => {
    const factory = new IDBFactory();
    const store = openUiCatalog({ indexedDB: factory });
    await store.register(entry({ worldId: 'world_old', lastOpenedAt: NOW - 300 }));
    await store.register(entry({ worldId: 'world_a', lastOpenedAt: NOW - 100 }));
    await store.register(entry({ worldId: 'world_b', lastOpenedAt: NOW - 100 }));
    await store.register(entry({ worldId: 'world_new', lastOpenedAt: NOW }));
    let list = await store.list();
    expect(list.map((item) => item.key)).toEqual([
      'm9/world_new/main',
      'm9/world_a/main',
      'm9/world_b/main',
      'm9/world_old/main',
    ]);

    // Re-opening an older world bumps lastOpenedAt and reorders it.
    await store.register(entry({ worldId: 'world_old', lastOpenedAt: NOW + 10, lastSavedAt: NOW - 300 }));
    list = await store.list();
    expect(list[0]!.worldId).toBe('world_old');
    expect(list[0]!.lastSavedAt).toBe(NOW - 300);

    // The key is engine/worldId/branchId so other engines/branches coexist.
    await store.register(entry({ engine: 'm5', worldId: 'world_a', label: '职业世界', lastOpenedAt: NOW - 50 }));
    await store.register(entry({ worldId: 'world_a', branchId: 'branch_2', label: '分支世界', lastOpenedAt: NOW - 60 }));
    const keys = (await store.list()).map((item) => item.key);
    expect(keys).toContain(catalogKey('m5', 'world_a', 'main'));
    expect(keys).toContain(catalogKey('m9', 'world_a', 'branch_2'));
    expect(catalogKey('m9', 'world_a', 'main')).toBe('m9/world_a/main');
    for (const item of await store.list()) {
      expect(item.uiFormat).toBe(1);
    }
    store.close();
  });

  it('validates label length (1..40) and entry fields fail-closed', async () => {
    const factory = new IDBFactory();
    const store = openUiCatalog({ indexedDB: factory });
    expect(UI_CATALOG_LABEL_MAX_LENGTH).toBe(40);
    await expect(store.register(entry({ label: '' }))).rejects.toBeInstanceOf(UiCatalogError);
    await expect(store.register(entry({ label: '   ' }))).rejects.toBeInstanceOf(UiCatalogError);
    await expect(store.register(entry({ label: 'x'.repeat(41) }))).rejects.toBeInstanceOf(UiCatalogError);
    await expect(store.register(entry({ worldId: '' }))).rejects.toBeInstanceOf(UiCatalogError);
    await expect(store.register(entry({ branchId: '' }))).rejects.toBeInstanceOf(UiCatalogError);
    await expect(store.register(entry({ lastOpenedAt: -1 }))).rejects.toBeInstanceOf(UiCatalogError);
    await expect(store.register(entry({ lastSavedAt: 1.5 }))).rejects.toBeInstanceOf(UiCatalogError);

    const short = await store.register(entry({ worldId: 'world_1', label: 'x' }));
    expect(short.label).toBe('x');
    const longest = await store.register(entry({ worldId: 'world_40', label: '标'.repeat(40) }));
    expect(longest.label).toHaveLength(40);
    // Labels are trimmed before validation/storage.
    const trimmed = await store.register(entry({ worldId: 'world_trim', label: '  木叶  ' }));
    expect(trimmed.label).toBe('木叶');
    expect((await store.list())).toHaveLength(3);
    store.close();
  });

  it('keeps orphan entries, never scans legacy databases and removal deletes metadata only', async () => {
    const factory = new IDBFactory();
    // Pre-existing legacy databases with real records must be left untouched.
    const legacyNames = ['shinobi-chronicles-m9', 'shinobi-chronicles-m5'];
    for (const [index, name] of legacyNames.entries()) {
      const legacy = await openRawDb(factory, name, 1, (db) => {
        db.createObjectStore('worlds', { keyPath: 'worldId' });
      });
      await new Promise<void>((resolve, reject) => {
        const tx = legacy.transaction('worlds', 'readwrite');
        tx.objectStore('worlds').put({ worldId: `legacy_world_${index}`, label: '旧档' });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      legacy.close();
    }

    const store = openUiCatalog({ indexedDB: factory });
    // No legacy scan: catalog starts empty even though old worlds exist.
    expect(await store.list()).toEqual([]);

    // An orphan entry (pointer to a world absent from any store) stays listed;
    // load failures are handled by the adapter/actions and never delete here.
    await store.register(entry({ worldId: 'orphan_world', lastOpenedAt: NOW }));
    expect(await store.list()).toHaveLength(1);
    expect((await store.list())[0]!.worldId).toBe('orphan_world');

    // Removing a list entry deletes metadata only.
    await store.remove('m9/orphan_world/main');
    expect(await store.list()).toEqual([]);
    await store.remove('m9/never_existed/main'); // idempotent no-op

    // Legacy stores and records are intact.
    for (const [index, name] of legacyNames.entries()) {
      const legacy = await openRawDb(factory, name, 1, () => undefined);
      const rows = await readAll(legacy, 'worlds');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toEqual({ worldId: `legacy_world_${index}`, label: '旧档' });
      legacy.close();
    }
    store.close();
  });

  it('registration failure rejects without touching existing catalog or world records', async () => {
    const factory = new IDBFactory();
    const good = openUiCatalog({ indexedDB: factory });
    await good.register(entry({ worldId: 'world_safe', lastOpenedAt: NOW }));
    good.close();

    // A broken IndexedDB implementation (quota/permission failure) rejects.
    const broken = {
      open: () => {
        throw new Error('quota exceeded');
      },
    } as unknown as IDBFactory;
    const brokenStore = openUiCatalog({ indexedDB: broken });
    await expect(brokenStore.register(entry({ worldId: 'world_quota' }))).rejects.toBeInstanceOf(UiCatalogError);
    await expect(brokenStore.list()).rejects.toBeInstanceOf(UiCatalogError);

    // Existing catalog entry remains exactly as it was.
    const reopened = openUiCatalog({ indexedDB: factory });
    const list = await reopened.list();
    expect(list).toHaveLength(1);
    expect(list[0]!.worldId).toBe('world_safe');
    reopened.close();
  });
});
