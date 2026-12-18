import { readFileSync } from 'node:fs';

import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { parseM3PortableArchive } from '../../src/persistence/archive';
import { parseM4PortableArchive } from '../../src/persistence/m4Archive';
import {
  migrateM3WorldToM6,
  migrateM4WorldToM6,
} from '../../src/persistence/m6Migration';
import { openM6SaveStore } from '../../src/persistence/m6Store';
import { M5_OFFICE_PROVINCE_BY_ID } from '../../src/simulation/core/m5State';
import { hashCanonical } from '../../src/simulation/core/hash';
import {
  createM4Registry,
  m4Content,
} from '../../src/simulation/core/m4Content';
import { createM6ContentRegistry } from '../../src/simulation/core/m6Content';
import { createM6WorldStateSchema } from '../../src/simulation/core/m6State';
import type { M6WorldState } from '../../src/simulation/core/m6Types';
import { createM3MapRegistry } from '../../src/simulation/core/registry';
import {
  M6EngineService,
  M6ServiceError,
} from '../../src/workers/m6EngineService';

const REGISTRY = createM6ContentRegistry();
const SCHEMA = createM6WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID);
const M4_REGISTRY = createM4Registry();

function fixtureText(name: string): string {
  return readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');
}

function frozenM4OfficeProvinces(): Readonly<Record<string, string>> {
  const content = m4Content(M4_REGISTRY);
  return Object.fromEntries(M4_REGISTRY.m3Map().offices.map((office) => {
    const provinceId = content.combatProvinceByOffice(office.officeId);
    if (provinceId === null) throw new Error(`Frozen M4 content lacks a province for ${office.officeId}`);
    return [office.officeId, provinceId] as const;
  }));
}

function serviceOn(factory: IDBFactory, dbName = 'm6-import-chain-test'): M6EngineService {
  return new M6EngineService({
    store: openM6SaveStore({ indexedDB: factory, dbName, now: () => 1_000 }),
    registry: REGISTRY,
  });
}

function assertValid(state: M6WorldState): void {
  const parsed = SCHEMA.safeParse(state);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '));
  }
}

async function expectServiceError(promise: Promise<unknown>, code: string): Promise<M6ServiceError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(M6ServiceError);
    expect((error as M6ServiceError).code).toBe(code);
    return error as M6ServiceError;
  }
  throw new Error(`expected M6ServiceError(${code}) but the promise resolved`);
}

describe('M6 importPortable M3/M4 portable migration chain (design §2)', () => {
  it('migrates the M4 portable fixture through importPortable, idempotently and loadable', { timeout: 120_000 }, async () => {
    const m4Text = fixtureText('m4-portable-archive.json');
    const contents = parseM4PortableArchive(m4Text, { officeProvinceById: frozenM4OfficeProvinces() });
    const expected = migrateM4WorldToM6(contents.state, contents.objectiveEvents, { registry: REGISTRY }).state;

    const factory = new IDBFactory();
    const dbName = 'm6-import-chain-m4';
    const service = serviceOn(factory, dbName);
    const imported = await service.importPortable(m4Text);
    assertValid(imported);
    expect(imported.engineVersion).toBe('0.8.0');
    expect(imported.schemaVersion).toBe(8);
    expect(imported.worldId).not.toBe(contents.state.worldId);
    expect(hashCanonical(imported)).toBe(hashCanonical(expected));
    expect(imported.civics).toEqual(expected.civics);

    const again = await service.importPortable(m4Text);
    expect(again.worldId).toBe(imported.worldId);
    expect(hashCanonical(again)).toBe(hashCanonical(imported));
    expect((await service.listStored()).filter((item) => item.worldId === imported.worldId)).toHaveLength(1);
    service.close();

    const reopened = serviceOn(factory, dbName);
    const loaded = await reopened.load(imported.worldId);
    assertValid(loaded);
    expect(hashCanonical(loaded)).toBe(hashCanonical(imported));
    expect(loaded.civics).toEqual(imported.civics);
    reopened.close();
  });

  it('migrates the M3 portable fixture through importPortable, idempotently and loadable', { timeout: 120_000 }, async () => {
    const m3Text = fixtureText('m3-portable-archive.json');
    const contents = parseM3PortableArchive(m3Text, createM3MapRegistry());
    const expected = migrateM3WorldToM6(contents.state, contents.objectiveEvents, { registry: REGISTRY }).state;

    const factory = new IDBFactory();
    const dbName = 'm6-import-chain-m3';
    const service = serviceOn(factory, dbName);
    const imported = await service.importPortable(m3Text);
    assertValid(imported);
    expect(imported.engineVersion).toBe('0.8.0');
    expect(imported.schemaVersion).toBe(8);
    expect(imported.worldId).not.toBe(contents.state.worldId);
    expect(hashCanonical(imported)).toBe(hashCanonical(expected));
    expect(imported.civics).toEqual(expected.civics);

    const again = await service.importPortable(m3Text);
    expect(again.worldId).toBe(imported.worldId);
    expect(hashCanonical(again)).toBe(hashCanonical(imported));
    expect((await service.listStored()).filter((item) => item.worldId === imported.worldId)).toHaveLength(1);
    service.close();

    const reopened = serviceOn(factory, dbName);
    const loaded = await reopened.load(imported.worldId);
    assertValid(loaded);
    expect(hashCanonical(loaded)).toBe(hashCanonical(imported));
    expect(loaded.civics).toEqual(imported.civics);
    reopened.close();
  });

  it('still rejects unsupported portable engine versions without writing', async () => {
    const service = serviceOn(new IDBFactory(), 'm6-import-chain-reject');
    await expectServiceError(
      service.importPortable('{"format":"shinobi-chronicles-save","formatVersion":1,"engineVersion":"9.9.9","state":{}}'),
      'IMPORT_INCOMPATIBLE',
    );
    expect(await service.listStored()).toEqual([]);
    service.close();
  });
});
