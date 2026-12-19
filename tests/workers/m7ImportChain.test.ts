import { readFileSync } from 'node:fs';

import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { createPortableArchive, serializePortableArchive } from '../../src/persistence/archive';
import { createM6PortableArchive, serializeM6PortableArchive } from '../../src/persistence/m6Archive';
import { openM6SaveStore } from '../../src/persistence/m6Store';
import {
  migrateM0ArchiveToM7,
  migrateM1ArchiveToM7,
  migrateM2SourceToM7,
  migrateM3PortableWorldToM7,
  migrateM4PortableWorldToM7,
  migrateM5PortableWorldToM7,
  migrateM6PortableWorldToM7,
  migrateM6WorldToM7,
} from '../../src/persistence/m7Migration';
import { openM7SaveStore } from '../../src/persistence/m7Store';
import { parseM2PortableSource } from '../../src/persistence/m3Source';
import { advanceM6Month, type M6ArchiveBudgetContext } from '../../src/simulation/core/m6Engine';
import { createM6ContentRegistry } from '../../src/simulation/core/m6Content';
import type { M6WorldState } from '../../src/simulation/core/m6Types';
import { createM6World } from '../../src/simulation/core/m6WorldCreation';
import { createM7ContentRegistry, m7Content } from '../../src/simulation/core/m7Content';
import { hashCanonical } from '../../src/simulation/core/hash';
import { compareStableIds, deriveStableId } from '../../src/simulation/core/ids';
import { createWorld } from '../../src/simulation/core/state';
import { createM7WorldStateSchema } from '../../src/simulation/core/m7State';
import type { M7WorldState } from '../../src/simulation/core/m7Types';
import { createM1Registry } from '../../src/simulation/core/registry';
import { M7EngineService, M7ServiceError } from '../../src/workers/m7EngineService';

const REGISTRY = createM7ContentRegistry();
const PACK = m7Content(REGISTRY);
const SCHEMA = createM7WorldStateSchema(PACK);
const M6_REGISTRY = createM6ContentRegistry();

function fixtureText(name: string): string {
  return readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');
}

function serviceOn(factory: IDBFactory, dbName: string): M7EngineService {
  return new M7EngineService({
    store: openM7SaveStore({ indexedDB: factory, dbName, now: () => 1_000 }),
    registry: REGISTRY,
  });
}

function assertValid(state: M7WorldState): void {
  const parsed = SCHEMA.safeParse(state);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '));
  }
}

async function expectServiceError(promise: Promise<unknown>, code: string): Promise<M7ServiceError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(M7ServiceError);
    expect((error as M7ServiceError).code).toBe(code);
    return error as M7ServiceError;
  }
  throw new Error(`expected M7ServiceError(${code}) but the promise resolved`);
}

function nextM6Archive(state: M6WorldState): M6ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
      headRevision: state.revision,
      terminalSettlement: null,
      deliveryReceipt: null,
    }])) as unknown as NonNullable<M6ArchiveBudgetContext['contractFactsById']>,
    budget: {
      monthIndex,
      targetMonthStatus: 'next',
      unclassifiedLegacyEvents: 0,
      emissions: [],
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId).sort(compareStableIds),
      ledgerEntryCount: 0,
      retainedLedgerSuffixCount: state.economy.ledger.filter((entry) => entry.monthIndex >= monthIndex - 1).length,
    },
  };
}

function advanceM6Once(state: M6WorldState): M6WorldState {
  const outcome = advanceM6Month({
    state,
    archive: nextM6Archive(state),
    interruptionPolicy: 'none',
  });
  if (outcome.result.status !== 'applied') {
    throw new Error(`M6 month did not apply: ${JSON.stringify(outcome.result)}`);
  }
  return outcome.state;
}

function m6PortableText(state: M6WorldState): string {
  return serializeM6PortableArchive(createM6PortableArchive(state, 1_700_000_000_000, state.events));
}

function reBindM1Fixture(raw: {
  engineVersion: string;
  contentManifestHash: string;
  checksum: string;
  state: {
    engineVersion: string;
    schemaVersion: number;
    content: unknown;
    seed: string;
    worldId: string;
    controllerId: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}): Record<string, unknown> {
  const content = createM1Registry().manifest();
  const state = structuredClone(raw.state);
  state.content = content;
  state.worldId = deriveStableId('world', `${state.engineVersion}|${state.schemaVersion}|${content.hash}|${state.seed}`);
  state.controllerId = deriveStableId('player', `${state.engineVersion}|${state.worldId}|controller|${state.seed}`);
  const archive: Record<string, unknown> = { ...raw, contentManifestHash: content.hash, state };
  archive.checksum = hashCanonical(state);
  return archive;
}

describe('[M7-C11] M6 stored and portable migration through the worker service', () => {
  it('migrates a stored M6 world through migrateStored: faithful, idempotent, reloadable and conflict-aware', { timeout: 180_000 }, async () => {
    const factory = new IDBFactory();
    const source = createM6World({ seed: 'm7-import-m6-stored', registry: M6_REGISTRY });
    const m6Store = openM6SaveStore({ indexedDB: factory, now: () => 10 });
    await m6Store.save(source, source.events, M6_REGISTRY, { expectedPreviousRevision: null });
    m6Store.close();

    const service = serviceOn(factory, 'm7-import-m6-stored-target');
    await expectServiceError(service.migrateStored('missing-m6-world'), 'NOT_FOUND');
    const expected = migrateM6WorldToM7(source, source.events, { registry: REGISTRY }).state;
    const migrated = await service.migrateStored(source.worldId);
    assertValid(migrated);
    expect(hashCanonical(migrated)).toBe(hashCanonical(expected));
    expect(migrated.engineVersion).toBe('0.9.0');
    expect(migrated.schemaVersion).toBe(9);
    expect(migrated.worldId).not.toBe(source.worldId);
    expect(migrated.origin).toMatch(/^migrated:[0-9a-f]{64}$/);
    expect(migrated.supernatural.ruins).toHaveLength(4);
    expect(migrated.supernatural.creatures).toHaveLength(4);

    const again = await service.migrateStored(source.worldId);
    expect(again.worldId).toBe(migrated.worldId);
    expect(hashCanonical(again)).toBe(hashCanonical(migrated));

    const advanced = advanceM6Once(source);
    const m6Store2 = openM6SaveStore({ indexedDB: factory, now: () => 20 });
    await m6Store2.save(advanced, advanced.events, M6_REGISTRY, { expectedPreviousRevision: source.revision });
    m6Store2.close();
    await expectServiceError(service.migrateStored(source.worldId), 'MIGRATION_CONFLICT');
    service.close();

    const reopened = serviceOn(factory, 'm7-import-m6-stored-target');
    const loaded = await reopened.load(migrated.worldId);
    assertValid(loaded);
    expect(hashCanonical(loaded)).toBe(hashCanonical(migrated));
    reopened.close();
  });

  it('imports a generated M6 portable archive, rejects a changed source, runs a command on the migrated world and round-trips M7 export/import', { timeout: 180_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm7-import-m6-portable';
    const source = createM6World({ seed: 'm7-import-m6-portable', registry: M6_REGISTRY });
    const text = m6PortableText(source);
    const expected = migrateM6PortableWorldToM7(text, { registry: REGISTRY }).state;

    const service = serviceOn(factory, dbName);
    const imported = await service.importPortable(text);
    assertValid(imported);
    expect(hashCanonical(imported)).toBe(hashCanonical(expected));
    expect(imported.engineVersion).toBe('0.9.0');
    expect(imported.schemaVersion).toBe(9);
    expect(imported.worldId).not.toBe(source.worldId);
    expect(imported.supernatural.ruins).toHaveLength(4);
    expect((await service.listStored()).filter((item) => item.worldId === imported.worldId)).toHaveLength(1);

    const again = await service.importPortable(text);
    expect(again.worldId).toBe(imported.worldId);
    expect(hashCanonical(again)).toBe(hashCanonical(imported));
    expect((await service.listStored()).filter((item) => item.worldId === imported.worldId)).toHaveLength(1);

    const changedText = m6PortableText(advanceM6Once(source));
    await expectServiceError(service.importPortable(changedText), 'MIGRATION_CONFLICT');
    expect((await service.listStored()).map((item) => item.worldId)).toEqual([imported.worldId]);

    const actorId = imported.politics.controlledCharacterId;
    if (actorId === null) throw new Error('migrated M6 world has no controlled character');
    const actor = String(actorId);
    const ruin = imported.supernatural.ruins[0]!;
    const stagedWorld = structuredClone(imported) as M7WorldState;
    const actorRecord = stagedWorld.characters.find((candidate) => String(candidate.characterId) === actor);
    if (!actorRecord) throw new Error('migrated M6 world is missing its controlled character');
    actorRecord.locationId = ruin.provinceId;
    assertValid(stagedWorld);
    const stagingStore = openM7SaveStore({ indexedDB: factory, dbName, now: () => 1_000 });
    const loadedBefore = await stagingStore.loadM7(imported.worldId, REGISTRY);
    if (loadedBefore.status !== 'loaded') throw new Error(`expected loaded migrated world, got ${loadedBefore.status}`);
    await stagingStore.save(stagedWorld, loadedBefore.history.events, REGISTRY, {
      expectedPreviousRevision: imported.revision,
    });
    stagingStore.close();

    const stagedLoaded = await service.load(imported.worldId);
    expect(hashCanonical(stagedLoaded)).toBe(hashCanonical(stagedWorld));
    const applied = await service.execute({
      commandId: 'cmd-m7-after-m6-migration',
      actorId: actor,
      expectedRevision: stagedLoaded.revision,
      kind: 'explore_ruin',
      payload: { actingCharacterId: actor, ruinId: ruin.ruinId, approach: 'cautious' },
    });
    expect(applied).toMatchObject({
      status: 'applied',
      commandId: 'cmd-m7-after-m6-migration',
      revision: stagedLoaded.revision + 1,
    });
    const ruinsQuery = await service.query({ kind: 'list_ruins' });
    expect(ruinsQuery).toMatchObject({ kind: 'list_ruins' });
    if (ruinsQuery.kind === 'list_ruins') expect(ruinsQuery.value).toHaveLength(4);

    const finalState = await service.load(imported.worldId);
    const exported = await service.exportPortable(imported.worldId);
    service.close();

    const copy = serviceOn(new IDBFactory(), 'm7-import-m6-copy');
    const copied = await copy.importPortable(exported);
    assertValid(copied);
    expect(hashCanonical(copied)).toBe(hashCanonical(finalState));
    expect(copied.supernatural).toEqual(finalState.supernatural);
    copy.close();
  });
});

describe('[M7-C11] M0-M5 portable chains through the worker service', () => {
  it('imports every M0-M5 portable chain into schema 9, matching direct m7Migration output and staying idempotent', { timeout: 300_000 }, async () => {
    const m3Text = fixtureText('m3-portable-archive.json');
    const m4Text = fixtureText('m4-portable-archive.json');
    const m5Text = fixtureText('m5-portable-archive.json');
    const m0Raw = JSON.parse(fixtureText('m0-v1-save.json')) as unknown;
    const m1Archive = reBindM1Fixture(
      JSON.parse(fixtureText('m1-v2-save.json')) as Parameters<typeof reBindM1Fixture>[0],
    );
    const m2State = createWorld({ seed: 'm7-import-m2', registry: createM1Registry() });
    const m2Text = serializePortableArchive(createPortableArchive(m2State, 123, m2State.events));

    const chains: readonly { readonly name: string; readonly text: string; readonly expected: M7WorldState }[] = [
      { name: 'm0', text: fixtureText('m0-v1-save.json'), expected: migrateM0ArchiveToM7(m0Raw, { registry: REGISTRY }).state },
      { name: 'm1', text: JSON.stringify(m1Archive), expected: migrateM1ArchiveToM7(m1Archive, { registry: REGISTRY }).state },
      { name: 'm2', text: m2Text, expected: migrateM2SourceToM7(parseM2PortableSource(m2Text), { registry: REGISTRY }).state },
      { name: 'm3', text: m3Text, expected: migrateM3PortableWorldToM7(m3Text, { registry: REGISTRY }).state },
      { name: 'm4', text: m4Text, expected: migrateM4PortableWorldToM7(m4Text, { registry: REGISTRY }).state },
      { name: 'm5', text: m5Text, expected: migrateM5PortableWorldToM7(m5Text, { registry: REGISTRY }).state },
    ];

    for (const chain of chains) {
      const service = serviceOn(new IDBFactory(), `m7-import-${chain.name}`);
      const imported = await service.importPortable(chain.text);
      assertValid(imported);
      expect(hashCanonical(imported)).toBe(hashCanonical(chain.expected));
      expect(imported.engineVersion).toBe('0.9.0');
      expect(imported.schemaVersion).toBe(9);
      expect(imported.origin).toMatch(/^migrated:[0-9a-f]{64}$/);
      expect(imported.supernatural.ruins).toHaveLength(4);
      const again = await service.importPortable(chain.text);
      expect(again.worldId).toBe(imported.worldId);
      expect(hashCanonical(again)).toBe(hashCanonical(imported));
      const listed = await service.listStored();
      expect(listed.filter((item) => item.worldId === imported.worldId)).toHaveLength(1);
      expect(listed.every((item) => item.compatibility === 'current')).toBe(true);
      const ruins = await service.query({ kind: 'list_ruins' });
      expect(ruins.kind).toBe('list_ruins');
      if (ruins.kind === 'list_ruins') expect(ruins.value).toHaveLength(4);
      service.close();
    }
  });
});
