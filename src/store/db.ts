import type { GameEvent, World } from '../engine/types';
import type { Mod, ModDraft } from '../mods/schema';

export const DB_NAME = 'shinobi-chronicles-rebuild';
export const CHUNK = 256;
const STORES = ['timelines', 'branches', 'chunks', 'points', 'mods', 'sets', 'drafts'] as const;
type StoreName = (typeof STORES)[number];

export interface TimelineRecord { key: string; name: string; created: number }
export interface Summary { month: number; startMonth: number; seed: string; player: string | null; living: number; sandboxed: boolean; mods: string[] }
export interface BranchRecord {
  key: string; timeline: string; name: string; created: number; updated: number; from: { branch: string; month: number } | null;
  summary: Summary; world: World; events: number; hash: string; mods: string[];
}
export interface ChunkRecord { key: [string, number]; events: GameEvent[] }
export interface PointRecord { key: string; branch: string; kind: 'snapshot' | 'recovery'; name: string; month: number; created: number; world: World; events: number; hash: string }
export interface ModRecord { key: string; mod: Mod; installed: number }
export interface SetRecord { key: string; name: string; mods: string[] }
export interface DraftRecord { key: string; draft: ModDraft; updated: number }
interface Records { timelines: TimelineRecord; branches: BranchRecord; chunks: ChunkRecord; points: PointRecord; mods: ModRecord; sets: SetRecord; drafts: DraftRecord }

const wait = <T>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error ?? new Error('数据库请求失败'));
});

/** 一次事务内可用的操作。 */
export interface Tx {
  get: <S extends StoreName>(store: S, key: Records[S]['key']) => Promise<Records[S] | undefined>;
  all: <S extends StoreName>(store: S) => Promise<Records[S][]>;
  keys: (store: StoreName) => Promise<IDBValidKey[]>;
  put: <S extends StoreName>(store: S, record: Records[S]) => void;
  del: (store: StoreName, key: IDBValidKey | IDBKeyRange) => void;
}

export class Database {
  private constructor(private readonly db: IDBDatabase) {}

  static async open(factory: IDBFactory = indexedDB): Promise<Database> {
    const request = factory.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      for (const store of STORES) request.result.createObjectStore(store, { keyPath: 'key' });
    };
    const db = await wait(request);
    db.onversionchange = () => db.close();
    return new Database(db);
  }

  /** 全部成功才提交；回调抛错则整体回滚。 */
  async run<T>(mode: IDBTransactionMode, work: (tx: Tx) => Promise<T>): Promise<T> {
    const tx = this.db.transaction(STORES, mode);
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('保存被中止'));
    });
    done.catch(() => undefined);
    const ops: Tx = {
      get: (store, key) => wait(tx.objectStore(store).get(key)) as Promise<never>,
      all: (store) => wait(tx.objectStore(store).getAll()) as Promise<never>,
      keys: (store) => wait(tx.objectStore(store).getAllKeys()),
      put: (store, record) => void tx.objectStore(store).put(record),
      del: (store, key) => void tx.objectStore(store).delete(key),
    };
    try {
      const result = await work(ops);
      await done;
      return result;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        // 事务可能已经因错误自行中止。
      }
      throw error;
    }
  }

  close(): void {
    this.db.close();
  }
}

export const chunkRange = (branch: string, from = 0): IDBKeyRange => IDBKeyRange.bound([branch, from], [branch, Number.MAX_SAFE_INTEGER]);
