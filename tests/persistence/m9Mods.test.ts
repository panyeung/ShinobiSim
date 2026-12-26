import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  M9_MAX_MODS_INSTALLED,
  M9_PACKAGE_FORMAT,
  M9_PACKAGE_FORMAT_VERSION,
  M9ModError,
  encodeM9ModPackage,
  validateM9ModPackage,
  type M9ModCapability,
  type M9ModMode,
  type M9ModPackageDraftInput,
} from '../../src/modding/m9Package';
import {
  buildM9ContentRegistry,
  resolveM9ModSet,
  resolveM9Scenario,
  type M9InstalledMod,
} from '../../src/modding/m9ModResolution';
import { createM9ContentRegistry, M9_STANDARD_SCENARIO_ID } from '../../src/simulation/core/m9Content';
import { hashM9WorldState } from '../../src/simulation/core/m9State';
import { createM9ScenarioWorld } from '../../src/simulation/core/m9WorldCreation';
import {
  M9_INDEXEDDB_DATABASE_NAME,
  M9_INDEXEDDB_MODS_STORE,
  type M9WorldState,
} from '../../src/simulation/core/m9Types';
import { M9StoreError, openM9SaveStore, type M9SaveStore } from '../../src/persistence/m9Store';

const ENGINE_RANGE = '>=0.11.0 <0.12.0';

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

function fromBase64(text: string): Uint8Array {
  return new Uint8Array(Buffer.from(text, 'base64'));
}

function sha256Bytes(bytes: Uint8Array): string {
  return bytesToHex(sha256(bytes));
}

interface DefSpec {
  readonly id: string;
  readonly kind: 'm9_trait' | 'm9_meter' | 'm9_scenario' | 'm9_rule';
  readonly data: Record<string, unknown>;
}

interface PackageSpec {
  readonly id: string;
  readonly version?: string;
  readonly mode: M9ModMode;
  readonly definitions: readonly DefSpec[];
  readonly dependencies?: readonly string[];
  readonly textMarker?: string;
}

function buildPackageBytes(spec: PackageSpec): Uint8Array {
  const version = spec.version ?? '1.0.0';
  const kinds = new Set(spec.definitions.map((definition) => definition.kind));
  const capabilities: M9ModCapability[] = [];
  if (kinds.has('m9_rule')) capabilities.push('rules');
  if (kinds.has('m9_trait')) capabilities.push('traits');
  if (kinds.has('m9_meter')) capabilities.push('meters');
  if (kinds.has('m9_scenario')) capabilities.push('scenarios');
  const keys = new Set<string>([`${spec.id}:name.label`, `${spec.id}:description.label`]);
  for (const definition of spec.definitions) {
    if (typeof definition.data.labelKey === 'string') keys.add(definition.data.labelKey);
    if (typeof definition.data.descriptionKey === 'string') keys.add(definition.data.descriptionKey);
  }
  const draft = {
    format: M9_PACKAGE_FORMAT,
    formatVersion: M9_PACKAGE_FORMAT_VERSION,
    manifest: {
      id: spec.id,
      version,
      nameKey: `${spec.id}:name.label`,
      descriptionKey: `${spec.id}:description.label`,
      mode: spec.mode,
      compatibleEngineRange: ENGINE_RANGE,
      dependencies: (spec.dependencies ?? []).map((id) => ({ id, versionRange: '>=1.0.0 <2.0.0' })),
      conflicts: [],
      contentPackIds: [spec.id],
      capabilities,
      overrides: [],
    },
    content: {
      packs: [{
        id: spec.id,
        version,
        definitions: spec.definitions.map((definition) => ({
          id: definition.id,
          kind: definition.kind,
          version,
          data: definition.data as never,
        })),
      }],
    },
    text: [...keys].map((key) => ({
      locale: 'zh-CN' as const,
      key,
      value: `文本 ${key}${spec.textMarker === undefined ? '' : ` ${spec.textMarker}`}`,
    })),
  } satisfies Record<string, unknown>;
  return encodeM9ModPackage(draft as unknown as M9ModPackageDraftInput);
}
function traitPackage(id: string, textMarker = ''): Uint8Array {
  return buildPackageBytes({
    id,
    mode: 'content',
    definitions: [{
      id: `${id}:trait-base`,
      kind: 'm9_trait',
      data: { labelKey: `${id}:trait.label` },
    }],
    textMarker,
  });
}

function scenarioPackage(
  id: string,
  options: { readonly dependencies?: readonly string[]; readonly version?: string; readonly textMarker?: string } = {},
): Uint8Array {
  const dependencies = [...(options.dependencies ?? [])].sort();
  const modIds = [...new Set([...dependencies, id])].sort();
  return buildPackageBytes({
    id,
    version: options.version ?? '1.0.0',
    mode: 'total-conversion',
    dependencies,
    definitions: [
      { id: `${id}:trait-base`, kind: 'm9_trait', data: { labelKey: `${id}:trait.label` } },
      {
        id: `${id}:meter-spirit`,
        kind: 'm9_meter',
        data: { labelKey: `${id}:meter.label`, min: 0, max: 10, initial: 3 },
      },
      {
        id: `${id}:scenario-main`,
        kind: 'm9_scenario',
        data: {
          labelKey: `${id}:scenario.label`,
          descriptionKey: `${id}:scenario.description`,
          modIds,
          baseRules: 'exclude',
        },
      },
    ],
    textMarker: options.textMarker,
  });
}

interface BuiltScenarioWorld {
  readonly state: M9WorldState;
  readonly scenarioId: string;
}

async function buildScenarioWorld(
  store: M9SaveStore,
  scenarioId: string,
  seed: string,
): Promise<BuiltScenarioWorld> {
  const records = (await store.listModRecords()).filter((record) => record.enabled);
  const base = createM9ContentRegistry();
  const rawDocs = records.map((record) =>
    JSON.parse(new TextDecoder().decode(fromBase64(record.packageBytesBase64))) as {
      content: { packs: { definitions: { id: string; kind: string; data: unknown }[] }[] };
    });
  const resolvableDefinitions = [
    ...base.definitions().map((definition) => ({
      id: definition.id, kind: definition.kind, data: definition.data,
    })),
    ...rawDocs.flatMap((doc) => doc.content.packs.flatMap((pack) => pack.definitions.map((definition) => ({
      id: definition.id, kind: definition.kind, data: definition.data,
    })))),
  ];
  const installed: M9InstalledMod[] = records.map((record) => {
    const validated = validateM9ModPackage(
      fromBase64(record.packageBytesBase64),
      { resolvableDefinitions },
    );
    return { manifest: validated.manifest, content: validated.package.content };
  });
  const resolved = resolveM9Scenario(installed, scenarioId);
  const built = buildM9ContentRegistry(base, installed, resolved.closureIds);
  const state = createM9ScenarioWorld({
    seed,
    scenario: resolved,
    closureRegistry: built.registry,
  });
  return { state, scenarioId };
}

async function rawGetAll(factory: IDBFactory, storeName: string): Promise<unknown[]> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(M9_INDEXEDDB_DATABASE_NAME, 1);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<unknown[]>((resolve, reject) => {
      const tx = db.transaction([storeName], 'readonly');
      const request = tx.objectStore(storeName).getAll();
      request.onsuccess = () => resolve(request.result as unknown[]);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

async function rawPut(factory: IDBFactory, storeName: string, record: unknown): Promise<void> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(M9_INDEXEDDB_DATABASE_NAME, 1);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([storeName], 'readwrite');
      tx.objectStore(storeName).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

async function rawDelete(factory: IDBFactory, storeName: string, key: string): Promise<void> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(M9_INDEXEDDB_DATABASE_NAME, 1);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([storeName], 'readwrite');
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

async function expectModError(run: () => Promise<unknown>, code: string): Promise<M9ModError> {
  let caught: unknown;
  try {
    await run();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(M9ModError);
  const error = caught as M9ModError;
  expect(error.code).toBe(code);
  return error;
}

async function expectStoreError(run: () => Promise<unknown>, code: string): Promise<M9StoreError> {
  let caught: unknown;
  try {
    await run();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(M9StoreError);
  const error = caught as M9StoreError;
  expect(error.code).toBe(code);
  return error;
}

describe('m9Mods store lifecycle (design §4.1, §8.2, I-36, I-39)', () => {
  it('installs a validated package into m9Mods, lists it and exports the original bytes (I-36)', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const store = openM9SaveStore({ indexedDB: factory, now: () => 1_000 });
    const bytes = scenarioPackage('m9-fixture-cultivation');
    const record = await store.installModRecord(bytes, 'm9-fixture-cultivation.shinobi-mod.json');
    expect(record.modId).toBe('m9-fixture-cultivation');
    expect(record.version).toBe('1.0.0');
    expect(record.mode).toBe('total-conversion');
    expect(record.packageHash).toMatch(/^[0-9a-f]{64}$/);
    expect(record.contentHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(record.packageByteLength).toBe(bytes.byteLength);
    expect(record.enabled).toBe(true);
    expect(record.installedAtEpochMs).toBe(1_000);
    expect(record.fileName).toBe('m9-fixture-cultivation.shinobi-mod.json');
    expect(record.packageBytesBase64).toBe(toBase64(bytes));

    const list = await store.listModRecords();
    expect(list).toHaveLength(1);
    expect(list[0]!.modId).toBe('m9-fixture-cultivation');

    const exported = await store.exportModRecord('m9-fixture-cultivation');
    expect(exported.base64).toBe(toBase64(bytes));
    expect(exported.sha256).toBe(sha256Bytes(bytes));
    expect(exported.byteLength).toBe(bytes.byteLength);
    expect(exported.fileName).toBe(record.fileName);

    // same id + same packageHash is idempotent (returns the existing record, no rewrite)
    const again = await store.installModRecord(bytes, 'other-name.json');
    expect(again).toEqual(record);
    expect(await store.listModRecords()).toHaveLength(1);

    // same id + different packageHash is rejected with MOD_ALREADY_INSTALLED and zero writes
    const before = await rawGetAll(factory, M9_INDEXEDDB_MODS_STORE);
    await expectModError(
      () => store.installModRecord(scenarioPackage('m9-fixture-cultivation', { version: '1.1.0' })),
      'MOD_ALREADY_INSTALLED',
    );
    expect(await rawGetAll(factory, M9_INDEXEDDB_MODS_STORE)).toEqual(before);

    // invalid package bytes: rejected, zero writes
    await expectModError(
      () => store.installModRecord(new TextEncoder().encode('{"not":"a package"}')),
      'MOD_UNSUPPORTED_FORMAT',
    );
    expect(await rawGetAll(factory, M9_INDEXEDDB_MODS_STORE)).toEqual(before);
    store.close();
  });

  it('enforces the 16-installed cap (MOD_LIMIT) and rejects unresolved dependencies with zero writes', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const store = openM9SaveStore({ indexedDB: factory, now: () => 2_000 });
    const dep = scenarioPackage('m9-dep-a');
    const dependent = scenarioPackage('m9-mod-b', { dependencies: ['m9-dep-a'] });
    // B before A -> MOD_DEPENDENCY_MISSING, zero write
    await expectModError(() => store.installModRecord(dependent), 'MOD_DEPENDENCY_MISSING');
    expect(await store.listModRecords()).toEqual([]);
    // A then B -> closure resolves, contentHash = rebuilt registry manifest hash
    await store.installModRecord(dep);
    const recordB = await store.installModRecord(dependent);
    const base = createM9ContentRegistry();
    const installed: M9InstalledMod[] = [dep, dependent].map((bytes) => {
      const validated = validateM9ModPackage(bytes, {
        resolvableDefinitions: base.definitions().map((definition) => ({
          id: definition.id, kind: definition.kind, data: definition.data,
        })),
      });
      return { manifest: validated.manifest, content: validated.package.content };
    });
    const resolved = resolveM9ModSet(installed, ['m9-mod-b']);
    const expected = buildM9ContentRegistry(base, installed, resolved.closureIds);
    expect(recordB.contentHash).toBe(expected.manifestHash);
    expect(resolved.order).toEqual(['m9-dep-a', 'm9-mod-b']);
    store.close();

    // full store: 16 tiny packages accepted, 17th rejected with MOD_LIMIT
    const capFactory = new IDBFactory();
    const capStore = openM9SaveStore({ indexedDB: capFactory, now: () => 3_000 });
    for (let index = 0; index < M9_MAX_MODS_INSTALLED; index += 1) {
      await capStore.installModRecord(traitPackage(`m9-mod-${String(index).padStart(2, '0')}`));
    }
    expect(await capStore.listModRecords()).toHaveLength(M9_MAX_MODS_INSTALLED);
    const before = await rawGetAll(capFactory, M9_INDEXEDDB_MODS_STORE);
    await expectModError(
      () => capStore.installModRecord(traitPackage('m9-mod-99')),
      'MOD_LIMIT',
    );
    expect(await rawGetAll(capFactory, M9_INDEXEDDB_MODS_STORE)).toEqual(before);
    capStore.close();
  });

  it('listScenarios lists the standard scenario plus enabled resolvable mod scenarios with closure readiness', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const store = openM9SaveStore({ indexedDB: factory, now: () => 4_000 });
    let scenarios = await store.listScenarios();
    expect(scenarios).toHaveLength(1);
    expect(scenarios[0]).toMatchObject({
      scenarioId: M9_STANDARD_SCENARIO_ID,
      mode: 'standard',
      modIds: [],
      modClosureReady: true,
      baseRules: 'include',
      iconAssetPath: null,
    });

    await store.installModRecord(traitPackage('m9-only-traits'));
    scenarios = await store.listScenarios();
    expect(scenarios).toHaveLength(1);

    const dep = scenarioPackage('m9-dep-a');
    const dependent = scenarioPackage('m9-mod-b', { dependencies: ['m9-dep-a'] });
    await store.installModRecord(dep);
    await store.installModRecord(dependent);
    scenarios = await store.listScenarios();
    expect(scenarios.map((item) => item.scenarioId)).toEqual([
      M9_STANDARD_SCENARIO_ID,
      'm9-dep-a:scenario-main',
      'm9-mod-b:scenario-main',
    ]);
    const scenarioB = scenarios[2]!;
    expect(scenarioB).toMatchObject({
      mode: 'total-conversion',
      modIds: ['m9-dep-a', 'm9-mod-b'],
      modClosureReady: true,
      baseRules: 'exclude',
      iconAssetPath: null,
    });

    // Removing the dependency (not pinned) leaves B's scenario listed but not ready.
    await store.deleteModRecord('m9-dep-a');
    scenarios = await store.listScenarios();
    const brokenB = scenarios.find((item) => item.scenarioId === 'm9-mod-b:scenario-main');
    expect(brokenB).toMatchObject({ modClosureReady: false });
    expect(brokenB?.reasonCode).toBe('MOD_DEPENDENCY_MISSING');

    // Reinstall and disable the dependency: B remains listed as not ready.
    await store.installModRecord(dep);
    await store.setModEnabled('m9-dep-a', false);
    scenarios = await store.listScenarios();
    expect(scenarios.some((item) => item.scenarioId === 'm9-dep-a:scenario-main')).toBe(false);
    const disabledDepB = scenarios.find((item) => item.scenarioId === 'm9-mod-b:scenario-main');
    expect(disabledDepB).toMatchObject({ modClosureReady: false });
    expect(disabledDepB?.reasonCode).toBe('MOD_DEPENDENCY_MISSING');
    await store.setModEnabled('m9-dep-a', true);
    scenarios = await store.listScenarios();
    expect(scenarios.find((item) => item.scenarioId === 'm9-mod-b:scenario-main')).toMatchObject({
      modClosureReady: true,
    });
    store.close();
  });

  it('refuses to remove or disable a mod pinned by any stored world branch (MOD_IN_USE) and frees it after world deletion, keeping m9Mods untouched', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const store = openM9SaveStore({ indexedDB: factory, now: () => 5_000 });
    const bytes = scenarioPackage('m9-fixture-cultivation');
    await store.installModRecord(bytes);
    const built = await buildScenarioWorld(store, 'm9-fixture-cultivation:scenario-main', 'm9-pin-world');
    const state = built.state;
    await store.save(state, state.events, {
      worldId: state.worldId, branchId: 'main', expectedPreviousRevision: null,
    });
    const pin = await store.pinCheck('m9-fixture-cultivation');
    expect(pin.pinned).toBe(true);
    expect(pin.pins).toEqual([{ worldKey: `${state.worldId}#main`, worldId: state.worldId, branchId: 'main' }]);
    expect((await store.pinCheck('m9-not-installed')).pinned).toBe(false);

    const beforeMods = await rawGetAll(factory, M9_INDEXEDDB_MODS_STORE);
    await expectStoreError(() => store.deleteModRecord('m9-fixture-cultivation'), 'MOD_IN_USE');
    await expectStoreError(() => store.setModEnabled('m9-fixture-cultivation', false), 'MOD_IN_USE');
    expect(await rawGetAll(factory, M9_INDEXEDDB_MODS_STORE)).toEqual(beforeMods);

    // A second branch still pins the mod
    const branch = await store.createBranch({
      worldId: state.worldId, branchId: 'main', label: '分线', from: 'head',
    });
    expect((await store.pinCheck('m9-fixture-cultivation')).pins.map((entry) => entry.worldKey))
      .toEqual([`${state.worldId}#${branch.branchId}`, `${state.worldId}#main`].sort());
    await store.deleteBranch({ worldId: state.worldId, branchId: branch.branchId });
    expect(await rawGetAll(factory, M9_INDEXEDDB_MODS_STORE)).toEqual(beforeMods);

    // Deleting the world does not touch m9Mods; afterwards the mod is removable.
    await store.deleteWorld(state.worldId);
    expect(await store.listModRecords()).toHaveLength(1);
    expect(await rawGetAll(factory, M9_INDEXEDDB_MODS_STORE)).toEqual(beforeMods);
    expect((await store.pinCheck('m9-fixture-cultivation')).pinned).toBe(false);
    const exported = await store.exportModRecord('m9-fixture-cultivation');
    expect(exported.base64).toBe(toBase64(bytes));
    await store.deleteModRecord('m9-fixture-cultivation');
    expect(await store.listModRecords()).toEqual([]);
    expect((await store.loadM9(state.worldId, 'main')).status).toBe('empty');
    store.close();
  });

  it('load and import rebuild the pin registry: missing record -> MOD_MISSING, changed bytes/pin -> MOD_MANIFEST_PIN_MISMATCH, never a downgrade', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const store = openM9SaveStore({ indexedDB: factory, now: () => 6_000 });
    const bytes = scenarioPackage('m9-fixture-cultivation');
    await store.installModRecord(bytes);
    const built = await buildScenarioWorld(store, 'm9-fixture-cultivation:scenario-main', 'm9-pin-missing');
    const state = built.state;
    await store.save(state, state.events, {
      worldId: state.worldId, branchId: 'main', expectedPreviousRevision: null,
    });
    const loaded = await store.loadM9(state.worldId, 'main');
    expect(loaded.status).toBe('loaded');
    if (loaded.status === 'loaded') {
      expect(hashM9WorldState(loaded.state)).toBe(hashM9WorldState(state));
      expect(loaded.header.scenarioId).toBe('m9-fixture-cultivation:scenario-main');
      expect(loaded.header.modClosure).toEqual(['m9-fixture-cultivation']);
      expect(loaded.state.content.packs.some((pack) => pack.id === 'm9-fixture-cultivation')).toBe(true);
    }

    // Export the world archive for the missing-mod import path
    const { createM9PortableArchive, encodeM9PortableArchive } = await import('../../src/persistence/m9Archive');
    if (loaded.status !== 'loaded') throw new Error('expected loaded world');
    const archive = createM9PortableArchive({
      state: loaded.state,
      objectiveHistory: loaded.history,
      branch: { branchId: 'main', label: '主线', parentBranchId: null, forkRevision: null },
      exportedAtEpochMs: 1_700_000_000_000,
    });
    const archiveBytes = await encodeM9PortableArchive(archive);

    // Directly removing the m9Mods record simulates a missing package (I-39).
    await rawDelete(factory, M9_INDEXEDDB_MODS_STORE, 'm9-fixture-cultivation');
    await expectStoreError(() => store.loadM9(state.worldId, 'main'), 'MOD_MISSING');
    expect(await store.listStored()).toMatchObject([{ worldKey: `${state.worldId}#main`, compatibility: 'corrupt' }]);

    // Importing the world into a fresh partition without the mod -> MOD_MISSING, zero writes.
    const emptyFactory = new IDBFactory();
    const emptyStore = openM9SaveStore({ indexedDB: emptyFactory, now: () => 6_100 });
    await expectStoreError(() => emptyStore.importPortable(archiveBytes), 'MOD_MISSING');
    expect(await emptyStore.listStored()).toEqual([]);
    // Install the exact same package then import succeeds with the same hash.
    await emptyStore.installModRecord(bytes);
    const imported = await emptyStore.importPortable(archiveBytes);
    const importedLoaded = await emptyStore.loadM9(imported.worldId, 'main');
    expect(importedLoaded.status).toBe('loaded');
    if (importedLoaded.status === 'loaded') {
      expect(hashM9WorldState(importedLoaded.state)).toBe(hashM9WorldState(state));
    }
    emptyStore.close();

    // Manifest pin mismatch: a stored record with the same modId but different content cannot satisfy the pin.
    const changedFactory = new IDBFactory();
    const changedStore = openM9SaveStore({ indexedDB: changedFactory, now: () => 6_200 });
    await changedStore.installModRecord(bytes);
    const changedBuilt = await buildScenarioWorld(changedStore, 'm9-fixture-cultivation:scenario-main', 'm9-pin-mismatch');
    const mismatchState = changedBuilt.state;
    await changedStore.save(mismatchState, mismatchState.events, {
      worldId: mismatchState.worldId, branchId: 'main', expectedPreviousRevision: null,
    });
    const changedBytes = buildPackageBytes({
      id: 'm9-fixture-cultivation',
      version: '1.0.0',
      mode: 'total-conversion',
      definitions: [
        { id: 'm9-fixture-cultivation:trait-base', kind: 'm9_trait', data: { labelKey: 'm9-fixture-cultivation:trait.label' } },
        { id: 'm9-fixture-cultivation:trait-extra', kind: 'm9_trait', data: { labelKey: 'm9-fixture-cultivation:trait-extra.label' } },
        {
          id: 'm9-fixture-cultivation:scenario-main',
          kind: 'm9_scenario',
          data: {
            labelKey: 'm9-fixture-cultivation:scenario.label',
            descriptionKey: 'm9-fixture-cultivation:scenario.description',
            modIds: ['m9-fixture-cultivation'],
            baseRules: 'exclude',
          },
        },
      ],
    });
    const validatedChanged = validateM9ModPackage(changedBytes, {
      resolvableDefinitions: createM9ContentRegistry().definitions().map((definition) => ({
        id: definition.id, kind: definition.kind, data: definition.data,
      })),
    });
    const records = await changedStore.listModRecords();
    const oldRecord = records[0]!;
    const base = createM9ContentRegistry();
    const installedChanged: M9InstalledMod[] = [{
      manifest: validatedChanged.manifest,
      content: validatedChanged.package.content,
    }];
    const builtChanged = buildM9ContentRegistry(base, installedChanged, ['m9-fixture-cultivation']);
    await rawPut(changedFactory, M9_INDEXEDDB_MODS_STORE, {
      ...oldRecord,
      manifest: validatedChanged.manifest,
      packageHash: validatedChanged.packageHash,
      packageBytesBase64: toBase64(changedBytes),
      packageByteLength: changedBytes.byteLength,
      contentHash: builtChanged.manifestHash,
    });
    await expectStoreError(
      () => changedStore.loadM9(mismatchState.worldId, 'main'),
      'MOD_MANIFEST_PIN_MISMATCH',
    );
    changedStore.close();
    store.close();
  });

  it('same modId different bytes cannot be swapped in while the old record is pinned; enabling checks dependency closure', { timeout: 60_000 }, async () => {
    const factory = new IDBFactory();
    const store = openM9SaveStore({ indexedDB: factory, now: () => 7_000 });
    const dep = scenarioPackage('m9-dep-a');
    const dependent = scenarioPackage('m9-mod-b', { dependencies: ['m9-dep-a'] });
    await store.installModRecord(dep);
    await store.installModRecord(dependent);
    // disable dependency while unpinned succeeds; re-enabling works
    const disabled = await store.setModEnabled('m9-dep-a', false);
    expect(disabled.enabled).toBe(false);
    const enabled = await store.setModEnabled('m9-dep-a', true);
    expect(enabled.enabled).toBe(true);
    expect(enabled.contentHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    // unknown mod ops
    await expectStoreError(() => store.deleteModRecord('m9-unknown'), 'MOD_NOT_FOUND');
    await expectStoreError(() => store.setModEnabled('m9-unknown', false), 'MOD_NOT_FOUND');
    await expectStoreError(() => store.exportModRecord('m9-unknown'), 'MOD_NOT_FOUND');
    store.close();
  });
});

describe('m9Mods property tests (I-36, I-39)', () => {
  it('property (I-36): for arbitrary valid package text, install → export is byte-identical and reinstall is idempotent', { timeout: 180_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.stringMatching(/^[A-Za-z0-9_-]{1,16}$/u),
        fc.integer({ min: 1, max: 99 }),
        async (marker, serial) => {
          const bytes = traitPackage(`m9-prop-${serial}`, marker);
          const factory = new IDBFactory();
          const store = openM9SaveStore({ indexedDB: factory, now: () => 9_000 });
          const installed = await store.installModRecord(bytes, `pkg-${serial}.json`);
          const exported = await store.exportModRecord(installed.modId);
          const again = await store.installModRecord(bytes);
          const list = await store.listModRecords();
          store.close();
          return exported.base64 === toBase64(bytes)
            && exported.sha256 === sha256Bytes(bytes)
            && exported.byteLength === bytes.byteLength
            && exported.fileName === `pkg-${serial}.json`
            && again.packageHash === installed.packageHash
            && again.installedAtEpochMs === installed.installedAtEpochMs
            && list.length === 1;
        },
      ),
      { numRuns: 24 },
    );
  });

  it('property (I-39): over arbitrary world/pin op sequences, pins block remove/disable, deleting worlds never touches m9Mods and unpinned mods become removable', { timeout: 300_000 }, async () => {
    type Op =
      | { readonly kind: 'createWorld'; readonly modIndex: number; readonly serial: number }
      | { readonly kind: 'deleteWorld'; readonly modIndex: number; readonly serial: number }
      | { readonly kind: 'tryToggle'; readonly modIndex: number; readonly enabled: boolean }
      | { readonly kind: 'tryRemove'; readonly modIndex: number };
    const modIds = ['m9-mod-a', 'm9-mod-b', 'm9-mod-c'] as const;
    const opArb: fc.Arbitrary<Op> = fc.oneof(
      fc.record({
        kind: fc.constant('createWorld' as const),
        modIndex: fc.integer({ min: 0, max: 2 }),
        serial: fc.integer({ min: 0, max: 3 }),
      }),
      fc.record({
        kind: fc.constant('deleteWorld' as const),
        modIndex: fc.integer({ min: 0, max: 2 }),
        serial: fc.integer({ min: 0, max: 3 }),
      }),
      fc.record({
        kind: fc.constant('tryToggle' as const),
        modIndex: fc.integer({ min: 0, max: 2 }),
        enabled: fc.boolean(),
      }),
      fc.record({
        kind: fc.constant('tryRemove' as const),
        modIndex: fc.integer({ min: 0, max: 2 }),
      }),
    );
    await fc.assert(
      fc.asyncProperty(fc.array(opArb, { maxLength: 6 }), async (ops) => {
        const factory = new IDBFactory();
        let clockValue = 20_000;
        const store = openM9SaveStore({ indexedDB: factory, now: () => clockValue });
        const packageBytes = new Map<string, Uint8Array>();
        for (const modId of modIds) {
          const bytes = scenarioPackage(modId);
          packageBytes.set(modId, bytes);
          await store.installModRecord(bytes);
        }
        const worldStore = new Map<string, Map<string, M9WorldState>>();
        for (const modId of modIds) worldStore.set(modId, new Map());

        for (const op of ops) {
          const modId = modIds[op.modIndex]!;
          if (op.kind === 'createWorld') {
            const seed = `m9-pin-${modId}-${op.serial}`;
            const records = await store.listModRecords();
            if (!records.some((record) => record.modId === modId && record.enabled)) continue;
            const built = await buildScenarioWorld(store, `${modId}:scenario-main`, seed);
            const existing = worldStore.get(modId)!;
            if (existing.has(built.state.worldId)) continue;
            clockValue += 1;
            await store.save(built.state, built.state.events, {
              worldId: built.state.worldId, branchId: 'main', expectedPreviousRevision: null,
            });
            existing.set(built.state.worldId, built.state);
            continue;
          }
          if (op.kind === 'deleteWorld') {
            const existing = worldStore.get(modId)!;
            const target = [...existing.keys()][0];
            if (target === undefined) continue;
            await store.deleteWorld(target);
            existing.delete(target);
            // deleteWorld never touches m9Mods
            const records = await store.listModRecords();
            if (records.length !== modIds.length) return false;
            continue;
          }
          const pinned = [...worldStore.get(modId)!.keys()].length > 0;
          if (op.kind === 'tryToggle') {
            let blocked = false;
            try {
              await store.setModEnabled(modId, op.enabled);
            } catch (error) {
              if (!(error instanceof M9StoreError) || error.code !== 'MOD_IN_USE') return false;
              blocked = true;
            }
            if (blocked !== (pinned && !op.enabled)) return false;
            if (blocked) {
              const record = (await store.listModRecords()).find((entry) => entry.modId === modId);
              if (record === undefined || !record.enabled) return false;
            }
          } else {
            let blocked = false;
            try {
              await store.deleteModRecord(modId);
            } catch (error) {
              if (!(error instanceof M9StoreError) || error.code !== 'MOD_IN_USE') return false;
              blocked = true;
            }
            if (blocked !== pinned) return false;
            if (blocked) {
              const record = (await store.listModRecords()).find((entry) => entry.modId === modId);
              if (record === undefined) return false;
            } else {
              if ((await store.listModRecords()).some((entry) => entry.modId === modId)) return false;
              // reinstall so later ops can use it again
              await store.installModRecord(packageBytes.get(modId)!);
            }
          }
          // every stored world remains loadable with identical state hash
          for (const worldsOfMod of worldStore.values()) {
            for (const [worldId, expectedState] of worldsOfMod) {
              const loaded = await store.loadM9(worldId, 'main');
              if (loaded.status !== 'loaded') return false;
              if (hashM9WorldState(loaded.state) !== hashM9WorldState(expectedState)) return false;
            }
          }
        }
        store.close();
        return true;
      }),
      { numRuns: 16 },
    );
  });
});
