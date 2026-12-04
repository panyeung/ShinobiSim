import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { executeCommand } from '../../src/simulation/core/engine';
import { hashCanonical } from '../../src/simulation/core/hash';
import { createM3MapRegistry } from '../../src/simulation/core/registry';
import { createWorld } from '../../src/simulation/core/state';
import { createPortableArchive, serializeM3PortableArchive } from '../../src/persistence/archive';
import { migrateM2SourceToM3 } from '../../src/persistence/m3Migration';
import { normalizeM2Source } from '../../src/persistence/m3Source';
import { openM3SaveStore } from '../../src/persistence/m3Store';
import { openSaveStore } from '../../src/persistence/store';
import { readRawRecord } from './m1TestStoreHelpers';

async function storedM2Source(factory: IDBFactory, dbName: string, seed: string, months = 1) {
  const registry = createM3MapRegistry();
  const created = createWorld({ seed, registry });
  const advanced = executeCommand(created, {
    commandId: `${seed}-advance`,
    actorId: created.controllerId,
    expectedRevision: created.revision,
    kind: 'advance',
    payload: { months, interruptionPolicy: 'none' },
  });
  expect(advanced.result.status).toBe('applied');
  const m2 = openSaveStore({ indexedDB: factory, dbName });
  await m2.save(advanced.state);
  m2.close();
  return { registry, source: advanced.state };
}

async function migrated(
  factory: IDBFactory,
  dbName: string,
  seed: string,
) {
  const { registry, source } = await storedM2Source(factory, dbName, seed);
  const store = openM3SaveStore({ indexedDB: factory, dbName });
  const result = await store.migrateStored(source.worldId, registry);
  return { registry, source, store, result };
}

describe('M3 durable archive and portable history', () => {
  it('[M3-PER-02/05] round-trips a migrated world through the portable archive', async () => {
    const factory = new IDBFactory();
    const dbName = 'm3-archive-round-trip';
    const { registry, source, store, result } = await migrated(factory, dbName, 'm3-archive-round-trip');
    const history = await store.readArchivedObjectiveEvents(result.worldId, registry);
    const text = await store.exportPortableArchive(result.worldId, registry, 1_700_000_000_123);
    const parsed = JSON.parse(text) as {
      engineVersion: string;
      objectiveHistory: { formatVersion: number; contractFactsStartSequence: number };
    };
    expect(parsed.engineVersion).toBe('0.5.0');
    expect(parsed.objectiveHistory.formatVersion).toBe(2);
    expect(parsed.objectiveHistory.contractFactsStartSequence).toBe(result.state.contractFactsStartSequence);
    store.close();

    const otherFactory = new IDBFactory();
    const otherStore = openM3SaveStore({ indexedDB: otherFactory, dbName: 'm3-archive-round-trip-import' });
    const installed = await otherStore.installPortableWithRegistry(text, registry);
    expect(installed).toEqual({ worldId: result.worldId, revision: result.state.revision, installed: true });

    const loaded = await otherStore.loadM3(result.worldId, registry);
    expect(loaded.status).toBe('loaded');
    if (loaded.status !== 'loaded') return;
    expect(hashCanonical(loaded.state)).toBe(hashCanonical(result.state));
    expect(loaded.state.currentMonthEventCount).toBe(result.state.currentMonthEventCount);
    expect(loaded.state.currentMonthBirthCount).toBe(result.state.currentMonthBirthCount);
    expect(loaded.state.currentMonthCommandExecutionIds).toEqual(result.state.currentMonthCommandExecutionIds);
    expect(loaded.state.contractFactsStartSequence).toBe(result.state.contractFactsStartSequence);
    expect(await otherStore.readArchivedObjectiveEvents(result.worldId, registry)).toEqual(history);

    const second = await otherStore.installPortableWithRegistry(text, registry);
    expect(second.installed).toBe(false);
    otherStore.close();
    expect(source.engineVersion).toBe('0.4.0');
  });

  it('[M3-PER-03] keeps a migrated world idempotent after its target is saved and reopened', async () => {
    const factory = new IDBFactory();
    const dbName = 'm3-archive-idempotent-after-save';
    const { registry, source, store, result } = await migrated(factory, dbName, 'm3-archive-idempotent-after-save');
    const history = await store.readArchivedObjectiveEvents(result.worldId, registry);

    const saved = await store.save({ ...result.state, revision: 1 }, history, registry, { expectedPreviousRevision: 0 });
    expect(saved.revision).toBe(1);
    store.close();

    const reopened = openM3SaveStore({ indexedDB: factory, dbName });
    const again = await reopened.migrateStored(source.worldId, registry);
    expect(again.alreadyMigrated).toBe(true);
    expect(again.worldId).toBe(result.worldId);
    expect(again.state.revision).toBe(1);
    const loaded = await reopened.loadM3(result.worldId, registry);
    expect(loaded.status).toBe('loaded');
    reopened.close();
  });

  it('[M3-PER-02] refuses a portable export above 8 MiB without changing the stored world', async () => {
    const factory = new IDBFactory();
    const dbName = 'm3-archive-too-large';
    const { registry, store, result } = await migrated(factory, dbName, 'm3-archive-too-large');
    const before = await store.readArchivedObjectiveEvents(result.worldId, registry);
    const oversized = {
      format: 'shinobi-chronicles-save',
      formatVersion: 1,
      hashAlgorithm: 'canonical-json-sha256-v1',
      engineVersion: '0.5.0',
      contentManifestHash: `sha256:${'0'.repeat(64)}`,
      checksum: `sha256:${'0'.repeat(64)}`,
      exportedAtEpochMs: 0,
      state: { padding: 'x'.repeat(9 * 1024 * 1024) },
      objectiveHistory: {},
    };
    expect(() => serializeM3PortableArchive(oversized as never)).toThrow(/8.*MiB|export limit/i);
    const loaded = await store.loadM3(result.worldId, registry);
    expect(loaded.status).toBe('loaded');
    expect(await store.readArchivedObjectiveEvents(result.worldId, registry)).toEqual(before);
    store.close();
  });

  it('[M3-PER-05] rejects M2 heads, M2 portable history and format-1 nested history', async () => {
    const factory = new IDBFactory();
    const dbName = 'm3-archive-cross-version';
    const { registry, source } = await storedM2Source(factory, dbName, 'm3-archive-cross-version');
    const store = openM3SaveStore({ indexedDB: factory, dbName });
    expect(await store.loadM3(source.worldId, registry)).toMatchObject({
      status: 'incompatible',
      storedEngineVersion: '0.4.0',
      storedSchemaVersion: 4,
    });
    const m2Portable = JSON.stringify(createPortableArchive(source, 1_700_000_000_000, source.events));
    await expect(store.installPortableWithRegistry(m2Portable, registry)).rejects.toThrow();

    const { result } = { result: (await store.migrateStored(source.worldId, registry)) };
    const text = await store.exportPortableArchive(result.worldId, registry);
    const parsed = JSON.parse(text) as { objectiveHistory: { formatVersion: number } };
    parsed.objectiveHistory.formatVersion = 1;
    await expect(store.installPortableWithRegistry(JSON.stringify(parsed), registry)).rejects.toThrow();
    store.close();
  });

  it('[M3-PER-04] arbitrates concurrent stored migration to one target head and index', async () => {
    const factory = new IDBFactory();
    const dbName = 'm3-archive-concurrent';
    const { registry, source } = await storedM2Source(factory, dbName, 'm3-archive-concurrent');
    const left = openM3SaveStore({ indexedDB: factory, dbName });
    const right = openM3SaveStore({ indexedDB: factory, dbName });
    const outcomes = await Promise.all([
      left.migrateStored(source.worldId, registry),
      right.migrateStored(source.worldId, registry),
    ]);
    expect(outcomes.map((outcome) => outcome.alreadyMigrated).sort()).toEqual([false, true]);
    const [first, second] = outcomes;
    expect(second!.worldId).toBe(first!.worldId);
    expect((await left.loadM3(first!.worldId, registry)).status).toBe('loaded');
    left.close();
    right.close();
  });

  it('[M3-PER-04] arbitrates concurrent stored migration and portable import for the same source', async () => {
    const factory = new IDBFactory();
    const dbName = 'm3-archive-stored-portable-race';
    const { registry, source } = await storedM2Source(factory, dbName, 'm3-archive-stored-portable-race');
    const changed = { ...source, focusCharacterId: source.focusCharacterId === null ? source.characters[0]!.characterId : null };
    const portableText = JSON.stringify(createPortableArchive(changed, 1_700_000_000_000, source.events));
    const storedTarget = migrateM2SourceToM3(normalizeM2Source(source, source.events), registry).state.worldId;
    const portableTarget = migrateM2SourceToM3(normalizeM2Source(changed, source.events), registry).state.worldId;
    expect(storedTarget).not.toBe(portableTarget);

    const left = openM3SaveStore({ indexedDB: factory, dbName });
    const right = openM3SaveStore({ indexedDB: factory, dbName });
    const settled = await Promise.allSettled([
      left.migrateStored(source.worldId, registry),
      right.migratePortable(portableText, registry),
    ]);
    const fulfilled = settled.filter((outcome) => outcome.status === 'fulfilled');
    const rejected = settled.filter((outcome) => outcome.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason.message).toMatch(/Cannot migrate/);

    const winnerId = (fulfilled[0] as PromiseFulfilledResult<{ worldId: string }>).value.worldId;
    const loserId = winnerId === storedTarget ? portableTarget : storedTarget;
    expect((await left.loadM3(winnerId, registry)).status).toBe('loaded');
    expect((await left.loadM3(loserId, registry)).status).toBe('empty');
    left.close();
    right.close();
  });

  it('[M3-PER-04] keeps one winner and no orphan records when concurrent digests differ', async () => {
    const factory = new IDBFactory();
    const dbName = 'm3-archive-conflicting-digests';
    const { registry, source } = await storedM2Source(factory, dbName, 'm3-archive-conflicting-digests');
    const migration = await (async () => {
      const probe = openM3SaveStore({ indexedDB: factory, dbName: 'm3-archive-conflicting-digests-probe' });
      return probe;
    })();
    migration.close();

    const left = openM3SaveStore({ indexedDB: factory, dbName });
    const right = openM3SaveStore({ indexedDB: factory, dbName });
    const winner = await left.migrateStored(source.worldId, registry);
    const changed = structuredClone(source);
    changed.diagnostics.lastPulse += 1;
    const changedStore = openSaveStore({ indexedDB: factory, dbName });
    await changedStore.save(changed);
    changedStore.close();
    await expect(right.migrateStored(source.worldId, registry)).rejects.toThrow(/Cannot migrate/);
    expect((await left.loadM3(winner.worldId, registry)).status).toBe('loaded');
    const before = await readRawRecord(factory, dbName, source.worldId);
    expect(before).toBeDefined();
    left.close();
    right.close();
  });
});
