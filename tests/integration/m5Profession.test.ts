import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { createM4World } from '../../src/persistence/m4Migration';
import { openM3SaveStore } from '../../src/persistence/m3Store';
import { openM4SaveStore } from '../../src/persistence/m4Store';
import { openM5SaveStore } from '../../src/persistence/m5Store';
import { createM4Registry } from '../../src/simulation/core/m4Content';
import { createM5ContentRegistry } from '../../src/simulation/core/m5Content';
import { hashCanonical } from '../../src/simulation/core/hash';
import {
  M5_CONTROLLED_CHARACTER_TEMPLATE_ID,
  type M5WorldState,
} from '../../src/simulation/core/m5Types';
import { createM3MapRegistry } from '../../src/simulation/core/registry';
import { createM3World } from '../../src/simulation/core/state';
import { M5EngineService } from '../../src/workers/m5EngineService';

const REGISTRY = createM5ContentRegistry();

function serviceOn(factory: IDBFactory, dbName: string): M5EngineService {
  return new M5EngineService({
    store: openM5SaveStore({ indexedDB: factory, dbName, now: () => 1_000 }),
    registry: REGISTRY,
  });
}

function controlledCharacter(state: M5WorldState): M5WorldState['characters'][number] {
  const controlledId = String(state.politics.controlledCharacterId);
  const character = state.characters.find((candidate) => String(candidate.characterId) === controlledId);
  if (!character) throw new Error(`Missing controlled character ${controlledId}`);
  return character;
}

function controlledProfession(state: M5WorldState): string | null {
  return controlledCharacter(state).professionId;
}

function initializedProfession(state: M5WorldState, characterId: string): string | null | undefined {
  const event = state.events.find((candidate) => candidate.type === 'character_initialized'
    && (candidate.payload as unknown as { readonly characterId?: string }).characterId === characterId);
  if (!event) throw new Error(`Missing character_initialized event for ${characterId}`);
  return (event.payload as unknown as { readonly professionId?: string | null }).professionId;
}

describe('M5 starting profession service and persistence', () => {
  it('persists, reloads and round-trips the selected controlled character profession', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const dbName = 'm5-profession-service-flow';
    const service = serviceOn(factory, dbName);
    const created = await service.create('m5-profession-flow', 'shinobi-m5:profession-4');
    const controlled = controlledCharacter(created);
    expect(controlled.templateId).toBe(M5_CONTROLLED_CHARACTER_TEMPLATE_ID);
    expect(controlled.professionId).toBe('shinobi-m5:profession-4');
    expect(initializedProfession(created, String(controlled.characterId))).toBe('shinobi-m5:profession-4');
    expect(created.characters.filter((character) =>
      character.templateId.startsWith('shinobi-m3:character-holder-')
      && character.templateId !== M5_CONTROLLED_CHARACTER_TEMPLATE_ID
      && character.professionId !== null)).toEqual([]);

    await service.save();

    const reopenedService = serviceOn(factory, dbName);
    const loaded = await reopenedService.load(created.worldId);
    expect(hashCanonical(loaded)).toBe(hashCanonical(created));
    expect(controlledProfession(loaded)).toBe('shinobi-m5:profession-4');
    expect(initializedProfession(loaded, String(controlledCharacter(loaded).characterId))).toBe('shinobi-m5:profession-4');

    const portableText = await reopenedService.exportPortable(created.worldId);
    const importedService = serviceOn(new IDBFactory(), 'm5-profession-service-import');
    const imported = await importedService.importPortable(portableText);
    expect(hashCanonical(imported)).toBe(hashCanonical(loaded));
    expect(controlledProfession(imported)).toBe('shinobi-m5:profession-4');
    const reopenedImport = await importedService.load(created.worldId);
    expect(hashCanonical(reopenedImport)).toBe(hashCanonical(loaded));
    expect(controlledProfession(reopenedImport)).toBe('shinobi-m5:profession-4');

    service.close();
    reopenedService.close();
    importedService.close();
  });

  it('forwards professionId through the worker create operation and rejects invalid values atomically', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const service = serviceOn(factory, 'm5-profession-handle');
    const forwarded = await service.handle({
      type: 'create',
      seed: 'm5-profession-handle-selected',
      professionId: 'shinobi-m5:profession-2',
    }) as M5WorldState;
    expect(controlledProfession(forwarded)).toBe('shinobi-m5:profession-2');

    const defaulted = await service.handle({
      type: 'create',
      seed: 'm5-profession-handle-default',
    }) as M5WorldState;
    expect(controlledProfession(defaulted)).toBeNull();

    const explicitNull = await service.handle({
      type: 'create',
      seed: 'm5-profession-handle-null',
      professionId: null,
    }) as M5WorldState;
    expect(controlledProfession(explicitNull)).toBeNull();

    const storedBefore = await service.listStored();
    expect(storedBefore).toHaveLength(3);
    const summaryBefore = await service.query({ kind: 'world_summary' });

    for (const invalidOperation of [
      { type: 'create', seed: 'm5-profession-handle-bad-id', professionId: 'shinobi-m5:profession-9' },
      { type: 'create', seed: 'm5-profession-handle-bad-type', professionId: 42 },
      { type: 'create', seed: 'm5-profession-handle-bad-object', professionId: { id: 'shinobi-m5:profession-1' } },
    ]) {
      await expect(service.handle(invalidOperation as never)).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    }
    await expect(service.create('m5-profession-handle-direct-bad', 'shinobi-m5:profession-9'))
      .rejects.toMatchObject({ code: 'ENGINE_ERROR' });

    expect(await service.listStored()).toEqual(storedBefore);
    expect(await service.query({ kind: 'world_summary' })).toEqual(summaryBefore);
    service.close();
  });

  it('applies the requested profession only on first creation of a seed', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const service = serviceOn(factory, 'm5-profession-conflict');
    const first = await service.create('m5-profession-conflict-selected', 'shinobi-m5:profession-1');
    const repeated = await service.create('m5-profession-conflict-selected', 'shinobi-m5:profession-4');
    expect(repeated.worldId).toBe(first.worldId);
    expect(hashCanonical(repeated)).toBe(hashCanonical(first));
    expect(controlledProfession(repeated)).toBe('shinobi-m5:profession-1');

    const defaultFirst = await service.create('m5-profession-conflict-default');
    const laterSelected = await service.create('m5-profession-conflict-default', 'shinobi-m5:profession-3');
    expect(laterSelected.worldId).toBe(defaultFirst.worldId);
    expect(hashCanonical(laterSelected)).toBe(hashCanonical(defaultFirst));
    expect(controlledProfession(laterSelected)).toBeNull();
    service.close();
  });

  it('keeps professionId null for migrated M4 and M3 worlds', { timeout: 120_000 }, async () => {
    const m4Factory = new IDBFactory();
    const m4Registry = createM4Registry();
    const m4Source = createM4World({ seed: 'm5-profession-m4-source', registry: m4Registry });
    const m4Store = openM4SaveStore({ indexedDB: m4Factory });
    await m4Store.save(m4Source, m4Source.events, m4Registry, { expectedPreviousRevision: null });
    m4Store.close();
    const m4Service = serviceOn(m4Factory, 'm5-profession-m4-target');
    const m4Migrated = await m4Service.migrateStored(m4Source.worldId);
    expect(m4Migrated.origin).toMatch(/^migrated:[0-9a-f]{64}$/);
    expect(m4Migrated.characters.length).toBeGreaterThan(0);
    expect(m4Migrated.characters.every((character) => character.professionId === null)).toBe(true);
    m4Service.close();

    const m3Factory = new IDBFactory();
    const m3Registry = createM3MapRegistry();
    const m3Source = createM3World({ seed: 'm5-profession-m3-source', registry: m3Registry });
    const m3Store = openM3SaveStore({ indexedDB: m3Factory });
    await m3Store.save(m3Source, m3Source.events, m3Registry, { expectedPreviousRevision: null });
    m3Store.close();
    const m3Service = serviceOn(m3Factory, 'm5-profession-m3-target');
    const m3Migrated = await m3Service.migrateStored(m3Source.worldId);
    expect(m3Migrated.origin).toMatch(/^migrated:[0-9a-f]{64}$/);
    expect(m3Migrated.characters.length).toBeGreaterThan(0);
    expect(m3Migrated.characters.every((character) => character.professionId === null)).toBe(true);
    m3Service.close();
  });
});
