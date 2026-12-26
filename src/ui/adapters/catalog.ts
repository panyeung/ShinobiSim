/**
 * M10 catalog adapter (design §4.2, D54): reads/writes the new UI metadata
 * catalog only. Continue sorting uses `lastOpenedAt`; load failures keep the
 * entry intact for the caller; removing a list item deletes metadata only and
 * never a stored world.
 */
import {
  UiCatalogError,
  openUiCatalog,
  type UiCatalogEntry,
  type UiCatalogRegisterInput,
  type UiCatalogStore,
} from '../../persistence/uiCatalog';
import type { UiCatalogEntryV1 } from '../model';
import type { PortResult } from './port';
import { uiFailureNextStep } from './labels';

export interface UiCatalogAdapter {
  /** Entries from the new UI catalog, sorted by `lastOpenedAt` descending. */
  list(): Promise<PortResult<readonly UiCatalogEntryV1[]>>;
  registerEntry(input: UiCatalogRegisterInput): Promise<PortResult<UiCatalogEntryV1>>;
  /** Deletes catalog metadata only; stored worlds are untouched. */
  removeEntry(key: string): Promise<PortResult<void>>;
  close(): void;
}

function toEntryV1(entry: UiCatalogEntry): UiCatalogEntryV1 {
  return {
    key: entry.key,
    engine: entry.engine,
    worldId: entry.worldId,
    branchId: entry.branchId,
    label: entry.label,
    lastOpenedAt: entry.lastOpenedAt,
    lastSavedAt: entry.lastSavedAt,
    uiFormat: entry.uiFormat,
  };
}

function catalogFailure<T>(error: unknown, action: string): PortResult<T> {
  const code = 'CATALOG_UNAVAILABLE';
  const detail = error instanceof Error && error.message.length > 0 ? error.message : '存档列表暂不可用';
  return {
    ok: false,
    code,
    dataStatus: 'unchanged',
    message: `${action}失败：${detail}`,
    nextStep: error instanceof UiCatalogError && error.code === 'INVALID_ENTRY'
      ? '请检查世界名称（1..40 个字符）后重试。'
      : uiFailureNextStep('unchanged', code),
  };
}

export function createCatalogAdapter(store: UiCatalogStore = openUiCatalog()): UiCatalogAdapter {
  return {
    async list(): Promise<PortResult<readonly UiCatalogEntryV1[]>> {
      try {
        const entries = await store.list();
        return { ok: true, value: entries.map(toEntryV1) };
      } catch (error) {
        return catalogFailure(error, '读取存档列表');
      }
    },

    async registerEntry(input: UiCatalogRegisterInput): Promise<PortResult<UiCatalogEntryV1>> {
      try {
        const entry = await store.register(input);
        return { ok: true, value: toEntryV1(entry) };
      } catch (error) {
        return catalogFailure(error, '列表登记');
      }
    },

    async removeEntry(key: string): Promise<PortResult<void>> {
      try {
        await store.remove(key);
        return { ok: true, value: undefined };
      } catch (error) {
        return catalogFailure(error, '移除列表项');
      }
    },

    close(): void {
      store.close();
    },
  };
}
