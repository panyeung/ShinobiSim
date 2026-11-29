export async function openM0Database(
  factory: IDBFactory,
  dbName: string,
  archive: {
    state: { worldId: string; revision: number };
    [key: string]: unknown;
  },
): Promise<void> {
  const request = factory.open(dbName, 1);
  await new Promise<void>((resolve, reject) => {
    request.onupgradeneeded = () => {
      const database = request.result;
      database.createObjectStore('worlds', { keyPath: 'worldId' });
      const checkpoints = database.createObjectStore('checkpoints', { keyPath: 'checkpointId' });
      checkpoints.createIndex('worldId', 'worldId');
      database.createObjectStore('quarantine', { autoIncrement: true });
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const transaction = database.transaction(['worlds', 'checkpoints'], 'readwrite');
      transaction.objectStore('worlds').put({
        worldId: archive.state.worldId,
        revision: archive.state.revision,
        savedAtEpochMs: 0,
        archive,
      });
      transaction.objectStore('checkpoints').put({
        checkpointId: `${archive.state.worldId}@${archive.state.revision}`,
        worldId: archive.state.worldId,
        revision: archive.state.revision,
        savedAtEpochMs: 0,
        archive,
      });
      transaction.oncomplete = () => {
        database.close();
        resolve();
      };
      transaction.onerror = () => reject(transaction.error);
    };
  });
}

export async function readRawRecord(factory: IDBFactory, dbName: string, worldId: string) {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(dbName);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<unknown>((resolve, reject) => {
      const transaction = database.transaction(['worlds', 'checkpoints', 'quarantine'], 'readonly');
      const record = transaction.objectStore('worlds').get(worldId);
      const checkpoints = transaction.objectStore('checkpoints').getAll();
      const quarantine = transaction.objectStore('quarantine').getAll();
      transaction.oncomplete = () =>
        resolve({ record: record.result, checkpoints: checkpoints.result, quarantined: quarantine.result });
      transaction.onerror = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

export function failWorldHeadWrites(factory: IDBFactory): IDBFactory {
  return failObjectStoreWrites(
    factory,
    'worlds',
    new Error('simulated M1 migration head write failure'),
  );
}

export function failObjectStoreWrites(
  factory: IDBFactory,
  targetStoreName: string,
  error: Error,
): IDBFactory {
  const wrapTransaction = (transaction: IDBTransaction): IDBTransaction =>
    new Proxy(transaction, {
      get(target, property) {
        if (property === 'objectStore') {
          return (name: string) => {
            const store = target.objectStore(name);
            if (name !== targetStoreName) return store;
            return new Proxy(store, {
              get(storeTarget, storeProperty) {
                if (storeProperty === 'put') {
                  return () => {
                    throw error;
                  };
                }
                const value = Reflect.get(storeTarget, storeProperty, storeTarget) as unknown;
                return typeof value === 'function' ? value.bind(storeTarget) : value;
              },
            });
          };
        }
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });

  const wrapDatabase = (database: IDBDatabase): IDBDatabase =>
    new Proxy(database, {
      get(target, property) {
        if (property === 'transaction') {
          return (storeNames: string | string[], mode?: IDBTransactionMode) =>
            wrapTransaction(target.transaction(storeNames, mode));
        }
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });

  return {
    open(name: string, version?: number) {
      const request = factory.open(name, version);
      return new Proxy(request, {
        get(target, property) {
          if (property === 'result') return wrapDatabase(target.result);
          const value = Reflect.get(target, property, target) as unknown;
          return typeof value === 'function' ? value.bind(target) : value;
        },
        set(target, property, value) {
          return Reflect.set(target, property, value, target);
        },
      });
    },
  } as unknown as IDBFactory;
}
