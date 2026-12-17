import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';

import { createM4World } from '../../src/persistence/m4Migration';
import { createM4Registry } from '../../src/simulation/core/m4Content';
import { openM4SaveStore } from '../../src/persistence/m4Store';
import {
  createM5PortableArchive,
  serializeM5PortableArchive,
} from '../../src/persistence/m5Archive';
import { migrateM4WorldToM5 } from '../../src/persistence/m5Migration';
import { openM5SaveStore } from '../../src/persistence/m5Store';
import { advanceM5Month } from '../../src/simulation/core/m5Engine';
import { createM5ContentRegistry } from '../../src/simulation/core/m5Content';
import { M5_OFFICE_PROVINCE_BY_ID, hashM5WorldState } from '../../src/simulation/core/m5State';
import type { M5WorldState } from '../../src/simulation/core/m5Types';
import { createM5World } from '../../src/simulation/core/m5WorldCreation';
import { M5RunArchiveTracker } from '../../tools/m5-harness';

const REGISTRY = createM5ContentRegistry();
const M4_REGISTRY = createM4Registry();
const OPTIONS = { officeProvinceById: M5_OFFICE_PROVINCE_BY_ID };

const STORES = ['m5Worlds', 'm5Checkpoints', 'm5Quarantine'] as const;
type StoreName = (typeof STORES)[number];
const OPS = ['save', 'install', 'migrate'] as const;
type OpName = (typeof OPS)[number];
const FAIL_ON_NTH = [1, 2, 3] as const;

const SAVE_SEED = 'compat-interrupt-save';
const RECOVERY_SEED = 'compat-interrupt-recover';
const M4_SEED_PREFIX = 'compat-interrupt-m4-';

let saveStates: M5WorldState[] = [];
let installArchives: { readonly text: string; readonly worldId: string; readonly stateHash: string }[] = [];
let m4Sources: ReturnType<typeof createM4World>[] = [];
let m4Targets: { readonly worldId: string; readonly stateHash: string }[] = [];

function advanceMonths(
  created: M5WorldState,
  months: number,
): { readonly states: M5WorldState[]; readonly events: M5WorldState['events'] } {
  const states = [created];
  let state = created;
  const tracker = new M5RunArchiveTracker(state);
  for (let month = 0; month < months; month += 1) {
    const outcome = advanceM5Month({
      state,
      archive: tracker.nextArchive(state),
      interruptionPolicy: 'none',
    });
    if (outcome.result.status !== 'applied') throw new Error(`M5 month did not apply: ${outcome.result.status}`);
    tracker.onAdvanceMonth(outcome.result.events);
    state = outcome.state;
    states.push(state);
  }
  return { states, events: tracker.events };
}

/**
 * Test-local copy of tests/persistence/m1TestStoreHelpers.ts `failObjectStoreWrites`
 * extended with `failOnNth`: write attempts (put/add) to the target store are
 * counted across the wrapped factory lifetime; the Nth attempt throws `error`
 * and later attempts pass again (so a same-session retry can be tested).
 */
function failObjectStoreWrites(
  factory: IDBFactory,
  targetStoreName: string,
  error: Error,
  failOnNth = 1,
): IDBFactory {
  let writeAttempts = 0;
  const wrapTransaction = (transaction: IDBTransaction): IDBTransaction =>
    new Proxy(transaction, {
      get(target, property) {
        if (property === 'objectStore') {
          return (name: string) => {
            const store = target.objectStore(name);
            if (name !== targetStoreName) return store;
            return new Proxy(store, {
              get(storeTarget, storeProperty) {
                if (storeProperty === 'put' || storeProperty === 'add') {
                  return (...args: unknown[]) => {
                    writeAttempts += 1;
                    if (writeAttempts === failOnNth) throw error;
                    const method = Reflect.get(storeTarget, storeProperty, storeTarget) as
                      (...methodArgs: unknown[]) => unknown;
                    return method.apply(storeTarget, args);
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

async function openRaw(factory: IDBFactory, dbName: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(dbName);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

async function readM5StoresRaw(
  factory: IDBFactory,
  dbName: string,
): Promise<Record<string, unknown[]>> {
  const database = await openRaw(factory, dbName);
  try {
    return await new Promise<Record<string, unknown[]>>((resolve, reject) => {
      const transaction = database.transaction([...STORES], 'readonly');
      const output: Record<string, unknown[]> = {};
      for (const storeName of STORES) {
        const request = transaction.objectStore(storeName).getAll();
        request.onsuccess = () => { output[storeName] = request.result as unknown[]; };
        request.onerror = () => reject(request.error);
      }
      transaction.oncomplete = () => resolve(output);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

async function snapshotRaw(factory: IDBFactory, dbName: string): Promise<{
  readonly raw: Record<string, unknown[]>;
  readonly bytes: string;
}> {
  const raw = await readM5StoresRaw(factory, dbName);
  return { raw, bytes: JSON.stringify(raw) };
}

async function putM5Head(factory: IDBFactory, dbName: string, record: unknown): Promise<void> {
  const database = await openRaw(factory, dbName);
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction('m5Worlds', 'readwrite');
      transaction.objectStore('m5Worlds').put(record as never);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

async function ensureM5Database(factory: IDBFactory, dbName: string): Promise<void> {
  const store = openM5SaveStore({ indexedDB: factory, dbName });
  const loaded = await store.loadM5('compat_db_probe', REGISTRY);
  expect(loaded.status).toBe('empty');
  store.close();
}

function writesTarget(store: StoreName, op: OpName): boolean {
  if (store === 'm5Worlds') return true;
  if (store === 'm5Checkpoints') return op === 'save';
  return false;
}

function injectedError(store: StoreName, op: OpName, failOnNth: number): Error {
  return new Error(`simulated M5 ${store} write failure during ${op} #${failOnNth}`);
}

async function attempt<T>(run: () => Promise<T>): Promise<{ readonly error: unknown } | { readonly value: T }> {
  try {
    return { value: await run() };
  } catch (error) {
    return { error };
  }
}

async function expectFailureAndUnchanged(
  result: { readonly error: unknown } | { readonly value: unknown },
  error: Error,
  factory: IDBFactory,
  dbName: string,
  before: { readonly raw: Record<string, unknown[]>; readonly bytes: string },
): Promise<void> {
  expect(result, `expected injected error "${error.message}"`).toHaveProperty('error');
  const errorValue = (result as { readonly error: unknown }).error;
  expect(errorValue).toBeInstanceOf(Error);
  expect((errorValue as Error).message).toBe(error.message);
  const after = await snapshotRaw(factory, dbName);
  expect(after.raw).toEqual(before.raw);
  expect(after.bytes).toBe(before.bytes);
}

interface ScenarioOutcome {
  readonly store: StoreName;
  readonly op: OpName;
  readonly failOnNth: number;
  readonly failed: boolean;
}

async function runInterruptedScenario(
  store: StoreName,
  op: OpName,
  failOnNth: number,
  tag: string,
): Promise<ScenarioOutcome> {
  const factory = new IDBFactory();
  const dbName = `compat-interrupt-${tag}`;
  const error = injectedError(store, op, failOnNth);
  const expectFailure = writesTarget(store, op);
  const failingFactory = failObjectStoreWrites(factory, store, error, failOnNth);

  if (op === 'save') {
    const seeded = openM5SaveStore({ indexedDB: factory, dbName, now: () => 10 });
    await seeded.save(saveStates[0]!, saveStates[0]!.events, REGISTRY, { expectedPreviousRevision: null });
    seeded.close();

    const failing = openM5SaveStore({ indexedDB: failingFactory, dbName, now: () => 100 });
    try {
      for (let index = 1; index < failOnNth; index += 1) {
        await failing.save(saveStates[index]!, saveStates[index]!.events, REGISTRY, {
          expectedPreviousRevision: saveStates[index - 1]!.revision,
        });
      }
      const before = await snapshotRaw(factory, dbName);
      const result = await attempt(() => failing.save(
        saveStates[failOnNth]!,
        saveStates[failOnNth]!.events,
        REGISTRY,
        { expectedPreviousRevision: saveStates[failOnNth - 1]!.revision },
      ));
      if (expectFailure) {
        await expectFailureAndUnchanged(result, error, factory, dbName, before);
      } else {
        expect(result).toHaveProperty('value');
      }
    } finally {
      failing.close();
    }

    const clean = openM5SaveStore({ indexedDB: factory, dbName });
    try {
      const expectedState = saveStates[expectFailure ? failOnNth - 1 : failOnNth]!;
      const loaded = await clean.loadM5(saveStates[0]!.worldId, REGISTRY);
      expect(loaded.status).toBe('loaded');
      if (loaded.status === 'loaded') {
        expect(loaded.revision).toBe(expectedState.revision);
        expect(hashM5WorldState(loaded.state)).toBe(hashM5WorldState(expectedState));
      }
    } finally {
      clean.close();
    }
    return { store, op, failOnNth, failed: expectFailure };
  }

  if (op === 'install') {
    await ensureM5Database(factory, dbName);
    const failing = openM5SaveStore({ indexedDB: failingFactory, dbName, now: () => 200 });
    try {
      for (let index = 0; index < failOnNth - 1; index += 1) {
        const installed = await failing.installPortableArchive(installArchives[index]!.text, REGISTRY);
        expect(hashM5WorldState(installed)).toBe(installArchives[index]!.stateHash);
      }
      const before = await snapshotRaw(factory, dbName);
      const target = installArchives[failOnNth - 1]!;
      const result = await attempt(() => failing.installPortableArchive(target.text, REGISTRY));
      if (expectFailure) {
        await expectFailureAndUnchanged(result, error, factory, dbName, before);
      } else {
        expect(result).toHaveProperty('value');
        expect(hashM5WorldState((result as { readonly value: M5WorldState }).value)).toBe(target.stateHash);
      }
    } finally {
      failing.close();
    }

    const clean = openM5SaveStore({ indexedDB: factory, dbName });
    try {
      if (expectFailure) {
        const failed = await clean.loadM5(installArchives[failOnNth - 1]!.worldId, REGISTRY);
        expect(failed.status).toBe('empty');
        if (failOnNth > 1) {
          const previous = installArchives[failOnNth - 2]!;
          const loaded = await clean.loadM5(previous.worldId, REGISTRY);
          expect(loaded.status).toBe('loaded');
          if (loaded.status === 'loaded') {
            expect(hashM5WorldState(loaded.state)).toBe(previous.stateHash);
          }
        }
      } else {
        for (let index = 0; index < failOnNth; index += 1) {
          const archive = installArchives[index]!;
          const loaded = await clean.loadM5(archive.worldId, REGISTRY);
          expect(loaded.status).toBe('loaded');
          if (loaded.status === 'loaded') {
            expect(hashM5WorldState(loaded.state)).toBe(archive.stateHash);
          }
        }
      }
    } finally {
      clean.close();
    }
    return { store, op, failOnNth, failed: expectFailure };
  }

  // op === 'migrate': seed the frozen M4 source store first, then migrate through the failing proxy.
  const m4Store = openM4SaveStore({ indexedDB: factory });
  try {
    for (const source of m4Sources) {
      await m4Store.save(source, source.events, M4_REGISTRY, { expectedPreviousRevision: null });
    }
  } finally {
    m4Store.close();
  }
  await ensureM5Database(factory, dbName);
  const failing = openM5SaveStore({ indexedDB: failingFactory, dbName, now: () => 300 });
  try {
    for (let index = 0; index < failOnNth - 1; index += 1) {
      const migrated = await failing.migrateStoredM4World(m4Sources[index]!.worldId, REGISTRY);
      expect(migrated.alreadyMigrated).toBe(false);
      expect(migrated.worldId).toBe(m4Targets[index]!.worldId);
    }
    const before = await snapshotRaw(factory, dbName);
    const result = await attempt(() => failing.migrateStoredM4World(
      m4Sources[failOnNth - 1]!.worldId,
      REGISTRY,
    ));
    if (expectFailure) {
      await expectFailureAndUnchanged(result, error, factory, dbName, before);
    } else {
      expect(result).toHaveProperty('value');
      expect((result as { readonly value: { readonly worldId: string } }).value.worldId)
        .toBe(m4Targets[failOnNth - 1]!.worldId);
    }
  } finally {
    failing.close();
  }

  const clean = openM5SaveStore({ indexedDB: factory, dbName });
  try {
    if (expectFailure) {
      const failed = await clean.loadM5(m4Targets[failOnNth - 1]!.worldId, REGISTRY);
      expect(failed.status).toBe('empty');
      if (failOnNth > 1) {
        const previous = m4Targets[failOnNth - 2]!;
        const loaded = await clean.loadM5(previous.worldId, REGISTRY);
        expect(loaded.status).toBe('loaded');
        if (loaded.status === 'loaded') {
          expect(hashM5WorldState(loaded.state)).toBe(previous.stateHash);
        }
      }
    } else {
      for (let index = 0; index < failOnNth; index += 1) {
        const target = m4Targets[index]!;
        const loaded = await clean.loadM5(target.worldId, REGISTRY);
        expect(loaded.status).toBe('loaded');
        if (loaded.status === 'loaded') {
          expect(hashM5WorldState(loaded.state)).toBe(target.stateHash);
        }
      }
    }
  } finally {
    clean.close();
  }
  return { store, op, failOnNth, failed: expectFailure };
}

beforeAll(() => {
  const saveAdvance = advanceMonths(createM5World({ seed: SAVE_SEED, registry: REGISTRY }), 3);
  saveStates = saveAdvance.states;

  installArchives = Array.from({ length: 3 }, (_, index) => {
    const state = createM5World({ seed: `compat-interrupt-install-${index + 1}`, registry: REGISTRY });
    return {
      text: serializeM5PortableArchive(createM5PortableArchive(state, 1_700_000_000_000, state.events, OPTIONS)),
      worldId: state.worldId,
      stateHash: hashM5WorldState(state),
    };
  });

  m4Sources = Array.from({ length: 3 }, (_, index) =>
    createM4World({ seed: `${M4_SEED_PREFIX}${index + 1}`, registry: M4_REGISTRY }),
  );
  m4Targets = m4Sources.map((source) => {
    const migration = migrateM4WorldToM5(source, source.events, { registry: REGISTRY });
    return {
      worldId: migration.state.worldId,
      stateHash: hashM5WorldState(migration.state),
    };
  });
});

describe('M5 interrupted writes (C-10, C-11, C-12)', () => {
  it('[C-10] fails every table-driven write point atomically and keeps the previous loaded version', { timeout: 120_000 }, async () => {
    const outcomes: ScenarioOutcome[] = [];
    for (const store of STORES) {
      for (const op of OPS) {
        outcomes.push(await runInterruptedScenario(store, op, 1, `c10-${store}-${op}`));
      }
    }
    const failedCombos = outcomes
      .filter((outcome) => outcome.failed)
      .map((outcome) => `${outcome.store}×${outcome.op}`)
      .sort();
    expect(failedCombos).toEqual([
      'm5Checkpoints×save',
      'm5Worlds×install',
      'm5Worlds×migrate',
      'm5Worlds×save',
    ]);
  });

  it('[C-10] fails the recovery quarantine and recovered-head writes atomically', { timeout: 120_000 }, async () => {
    for (const store of ['m5Quarantine', 'm5Worlds'] as const) {
      const factory = new IDBFactory();
      const dbName = `compat-recover-${store}`;
      const base = createM5World({ seed: RECOVERY_SEED, registry: REGISTRY });
      const advanced = advanceMonths(base, 1).states[1]!;
      const seeded = openM5SaveStore({ indexedDB: factory, dbName, now: () => 10 });
      await seeded.save(base, base.events, REGISTRY, { expectedPreviousRevision: null });
      await seeded.save(advanced, advanced.events, REGISTRY, { expectedPreviousRevision: base.revision });
      seeded.close();
      await putM5Head(factory, dbName, {
        worldId: base.worldId,
        revision: 99,
        savedAtEpochMs: 999,
        state: { corrupted: true },
        stateChecksum: `sha256:${'0'.repeat(64)}`,
        header: { corrupted: true },
        history: { corrupted: true },
      });

      const before = await snapshotRaw(factory, dbName);
      const error = injectedError(store, 'migrate', 1);
      const failing = openM5SaveStore({
        indexedDB: failObjectStoreWrites(factory, store, error, 1),
        dbName,
        now: () => 500,
      });
      const result = await attempt(() => failing.loadM5(base.worldId, REGISTRY));
      failing.close();
      await expectFailureAndUnchanged(result, error, factory, dbName, before);

      const clean = openM5SaveStore({ indexedDB: factory, dbName, now: () => 501 });
      try {
        const recovered = await clean.loadM5(base.worldId, REGISTRY);
        expect(recovered.status).toBe('recovered');
        if (recovered.status === 'recovered') {
          expect(recovered.revision).toBe(base.revision);
          expect(hashM5WorldState(recovered.state)).toBe(hashM5WorldState(base));
        }
      } finally {
        clean.close();
      }
    }
  });

  it('[C-11] exhausts store × op × failOnNth failure timing with no partial writes', { timeout: 180_000 }, async () => {
    const combos = STORES.flatMap((store) =>
      OPS.flatMap((op) =>
        FAIL_ON_NTH.map((failOnNth) => ({ store, op, failOnNth })),
      ));
    expect(combos).toHaveLength(27);
    const seen = new Set<string>();
    await fc.assert(
      fc.asyncProperty(
        // One unique permutation executes the full 3×3×3 cartesian product once.
        fc.uniqueArray(fc.constantFrom(...combos), {
          minLength: combos.length,
          maxLength: combos.length,
        }),
        async (permutation) => {
          for (const combo of permutation) {
            const key = `${combo.store}|${combo.op}|${combo.failOnNth}`;
            expect(seen.has(key)).toBe(false);
            seen.add(key);
            const outcome = await runInterruptedScenario(
              combo.store,
              combo.op,
              combo.failOnNth,
              `c11-${combo.store}-${combo.op}-${combo.failOnNth}`,
            );
            expect(outcome.failed).toBe(writesTarget(combo.store, combo.op));
          }
        },
      ),
      { seed: 20261217, numRuns: 1 },
    );
    expect(seen.size).toBe(combos.length);
  });

  it('[C-12] allows the same session to retry a failed save and keeps revision increments correct', { timeout: 120_000 }, async () => {
    for (const store of ['m5Worlds', 'm5Checkpoints'] as const) {
      const factory = new IDBFactory();
      const dbName = `compat-retry-${store}`;
      const seeded = openM5SaveStore({ indexedDB: factory, dbName, now: () => 10 });
      const base = saveStates[0]!;
      const first = saveStates[1]!;
      const second = saveStates[2]!;
      await seeded.save(base, base.events, REGISTRY, { expectedPreviousRevision: null });
      seeded.close();

      const error = injectedError(store, 'save', 1);
      const store1 = openM5SaveStore({
        indexedDB: failObjectStoreWrites(factory, store, error, 1),
        dbName,
        now: () => 700,
      });
      try {
        await expect(store1.save(first, first.events, REGISTRY, {
          expectedPreviousRevision: base.revision,
        })).rejects.toThrow(error.message);

        const saved = await store1.save(first, first.events, REGISTRY, {
          expectedPreviousRevision: base.revision,
        });
        expect(saved.revision).toBe(first.revision);
        expect(saved.revision).toBeGreaterThan(base.revision);
        expect(saved.checkpointCreated).toBe(true);

        const loaded = await store1.loadM5(first.worldId, REGISTRY);
        expect(loaded.status).toBe('loaded');
        if (loaded.status === 'loaded') {
          expect(loaded.revision).toBe(first.revision);
          expect(hashM5WorldState(loaded.state)).toBe(hashM5WorldState(first));
        }

        const savedNext = await store1.save(second, second.events, REGISTRY, {
          expectedPreviousRevision: first.revision,
        });
        expect(savedNext.revision).toBe(second.revision);
        expect(savedNext.revision).toBeGreaterThan(saved.revision);
        const loadedNext = await store1.loadM5(second.worldId, REGISTRY);
        expect(loadedNext.status).toBe('loaded');
        if (loadedNext.status === 'loaded') {
          expect(loadedNext.revision).toBe(second.revision);
          expect(hashM5WorldState(loadedNext.state)).toBe(hashM5WorldState(second));
        }
      } finally {
        store1.close();
      }
    }
  });
});
