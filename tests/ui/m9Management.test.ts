import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { hashM9WorldState } from '../../src/simulation/core/m9State';
import { M9_MAIN_BRANCH_ID, openM9SaveStore } from '../../src/persistence/m9Store';
import {
  M9_PACKAGE_FORMAT,
  M9_PACKAGE_FORMAT_VERSION,
  encodeM9ModPackage,
  type M9ModCapability,
  type M9ModMode,
  type M9ModPackageDraftInput,
} from '../../src/modding/m9Package';
import type {
  UiCatalogEntry,
  UiCatalogRegisterInput,
  UiCatalogStore,
} from '../../src/persistence/uiCatalog';
import type { WorldLockPort, WorldLockState } from '../../src/persistence/worldLock';
import { M9EngineService } from '../../src/workers/m9EngineService';
import { UiM9EngineService } from '../../src/workers/uiM9EngineService';
import type { UiEngineResult } from '../../src/workers/uiEngineTransport';
import type { UiReadPreflightDto } from '../../src/workers/uiReadQueries';
import { bytesToBase64 } from '../../src/workers/m8Protocol';
import { createUiActions } from '../../src/ui/actions';
import { createUiRouter } from '../../src/ui/adapters/router';
import { createUiStore } from '../../src/ui/store';
import type { SessionScope } from '../../src/ui/model';
import {
  createM9UiPort,
  type M9AdapterClientPort,
  type M9UiPort,
} from '../../src/ui/adapters/m9';

const NOW = () => 9_000;
const SEED = 'm11-a2-m9-management';

class MemoryCatalog implements UiCatalogStore {
  readonly entries = new Map<string, UiCatalogEntry>();
  async list(): Promise<readonly UiCatalogEntry[]> {
    return [...this.entries.values()];
  }
  async register(input: UiCatalogRegisterInput): Promise<UiCatalogEntry> {
    const entry: UiCatalogEntry = {
      key: `${input.engine}/${input.worldId}/${input.branchId}`,
      engine: input.engine,
      worldId: input.worldId,
      branchId: input.branchId,
      label: input.label.trim(),
      lastOpenedAt: input.lastOpenedAt,
      lastSavedAt: input.lastSavedAt,
      uiFormat: 1,
    };
    this.entries.set(entry.key, entry);
    return entry;
  }
  async remove(key: string): Promise<void> {
    this.entries.delete(key);
  }
  close(): void {}
}

class FakeLock implements WorldLockPort {
  acquireCalls: string[] = [];
  releases = 0;
  constructor(public state: WorldLockState = 'owned') {}
  async acquire(key: string): Promise<WorldLockState> {
    this.acquireCalls.push(key);
    return this.state;
  }
  release(): void {
    this.releases += 1;
  }
}

interface Counts {
  command: number;
  query: number;
  create: number;
  createSnapshot: number;
  deleteSnapshot: number;
  restoreSnapshot: number;
  createBranch: number;
  renameBranch: number;
  deleteBranch: number;
  openBranchList: number;
  installMod: number;
  setModEnabled: number;
  removeMod: number;
  exportMod: number;
  exportWorld: number;
}

function makeClient(ui: UiM9EngineService, counts: Counts, onCreateStart?: () => void): M9AdapterClientPort {
  let seq = 0;
  const run = async <T>(fn: () => Promise<unknown>): Promise<UiEngineResult<T>> => {
    try {
      return { ok: true, value: await fn() as T };
    } catch (error) {
      const candidate = error as { code?: unknown; message?: unknown };
      return {
        ok: false,
        code: typeof candidate.code === 'string' ? candidate.code : 'ENGINE_ERROR',
        message: typeof candidate.message === 'string' ? candidate.message : String(error),
        dataStatus: 'unchanged',
      };
    }
  };
  return {
    createWorld(request, onProgress) {
      counts.create += 1;
      onCreateStart?.();
      return run(() => ui.handle({ type: 'create', ...request }, onProgress as never));
    },
    load(worldId, branchId) {
      return run(() => ui.handle({ type: 'load', worldId, branchId }));
    },
    save() {
      return run(() => ui.handle({ type: 'save' }));
    },
    advance(command, onProgress) {
      return run(() => ui.handle({ type: 'advance', command }, onProgress as never));
    },
    cancel(commandId) {
      return run(() => ui.handle({ type: 'cancel', commandId }));
    },
    command(command) {
      counts.command += 1;
      return run(() => ui.handle({ type: 'command', command }));
    },
    query(query) {
      counts.query += 1;
      return run(() => ui.handle({ type: 'query', query }));
    },
    async exportPortable(worldId, branchId) {
      counts.exportWorld += 1;
      return run(() => ui.handle({ type: 'export', worldId, branchId }));
    },
    importPortable(base64) {
      return run(() => ui.handle({ type: 'importPortable', base64 }));
    },
    createSnapshot(input) {
      counts.createSnapshot += 1;
      return run(() => ui.handle({ type: 'createSnapshot', ...input }));
    },
    listSnapshots(input) {
      return run(() => ui.handle({ type: 'listSnapshots', ...input }));
    },
    deleteSnapshot(input) {
      counts.deleteSnapshot += 1;
      return run(() => ui.handle({ type: 'deleteSnapshot', ...input }));
    },
    restoreSnapshot(input) {
      counts.restoreSnapshot += 1;
      return run(() => ui.handle({ type: 'restoreSnapshot', ...input }));
    },
    createBranch(input) {
      counts.createBranch += 1;
      return run(() => ui.handle({ type: 'createBranch', ...input }));
    },
    listBranches(worldId) {
      counts.openBranchList += 1;
      return run(() => ui.handle({ type: 'listBranches', worldId }));
    },
    renameBranch(input) {
      counts.renameBranch += 1;
      return run(() => ui.handle({ type: 'renameBranch', ...input }));
    },
    deleteBranch(input) {
      counts.deleteBranch += 1;
      return run(() => ui.handle({ type: 'deleteBranch', ...input }));
    },
    validateMod(base64) {
      return run(() => ui.handle({ type: 'validateMod', base64 }));
    },
    installMod(base64, fileName) {
      counts.installMod += 1;
      return run(() => ui.handle({
        type: 'installMod',
        base64,
        ...(fileName === undefined ? {} : { fileName }),
      }));
    },
    listMods() {
      return run(() => ui.handle({ type: 'listMods' }));
    },
    removeMod(modId) {
      counts.removeMod += 1;
      return run(() => ui.handle({ type: 'removeMod', modId }));
    },
    setModEnabled(modId, enabled) {
      counts.setModEnabled += 1;
      return run(() => ui.handle({ type: 'setModEnabled', modId, enabled }));
    },
    exportMod(modId) {
      counts.exportMod += 1;
      return run(() => ui.handle({ type: 'exportMod', modId }));
    },
    listScenarios() {
      return run(() => ui.handle({ type: 'listScenarios' }));
    },
    async read(kind, scope, payload, context) {
      const requestId = `mgmt-${++seq}`;
      const response = await ui.handleUiRead({
        protocol: 'ui.read.v1',
        requestId,
        scope,
        kind,
        ...(kind === 'dashboard' || kind === 'world' ? {} : { payload }),
      });
      if (!response.ok) {
        return { ok: false, code: response.error.code, message: response.error.message, dataStatus: 'unchanged' };
      }
      if (response.revision < context.revision) {
        return { ok: false, code: 'STALE', message: 'old revision', dataStatus: 'unchanged' };
      }
      return {
        ok: true,
        value: {
          requestId,
          kind: response.kind,
          scope: response.scope,
          revision: response.revision,
          value: response.value,
        },
      };
    },
    async preflight(command, scope, context) {
      const requestId = `mgmt-pf-${++seq}`;
      const response = await ui.handleUiRead({
        protocol: 'ui.read.v1',
        requestId,
        scope,
        kind: 'preflight',
        payload: { command },
      });
      if (!response.ok) {
        return { ok: false, code: response.error.code, message: response.error.message, dataStatus: 'unchanged' };
      }
      if (response.revision < context.revision) {
        return { ok: false, code: 'STALE', message: 'old revision', dataStatus: 'unchanged' };
      }
      return { ok: true, value: response.value as UiReadPreflightDto };
    },
    dispose() {},
  };
}

function emptyCounts(): Counts {
  return {
    command: 0, query: 0, create: 0, createSnapshot: 0, deleteSnapshot: 0, restoreSnapshot: 0,
    createBranch: 0, renameBranch: 0, deleteBranch: 0, openBranchList: 0, installMod: 0,
    setModEnabled: 0, removeMod: 0, exportMod: 0, exportWorld: 0,
  };
}

interface Harness {
  readonly factory: IDBFactory;
  readonly ui: UiM9EngineService;
  readonly service: M9EngineService;
  readonly store: ReturnType<typeof openM9SaveStore>;
  readonly port: M9UiPort;
  readonly counts: Counts;
  readonly catalog: MemoryCatalog;
  readonly lock: FakeLock;
  close: () => void;
}

function makeHarness(options: { withLock?: boolean } = {}): Harness {
  const factory = new IDBFactory();
  const store = openM9SaveStore({ indexedDB: factory, now: NOW });
  const service = new M9EngineService({ store, now: NOW });
  const ui = new UiM9EngineService({ service });
  const counts = emptyCounts();
  const catalog = new MemoryCatalog();
  const lock = new FakeLock('owned');
  const client = makeClient(ui, counts);
  const port = createM9UiPort({ client, catalog, worldLock: options.withLock === false ? undefined : lock });
  return { factory, ui, service, store, port, counts, catalog, lock, close: () => store.close() };
}

/* ---------------------------- mod package fixtures ------------------------ */

const ENGINE_RANGE = '>=0.11.0 <0.12.0';

function buildPackageBytes(spec: {
  readonly id: string;
  readonly mode: M9ModMode;
  readonly definitions: readonly { readonly id: string; readonly kind: 'm9_trait' | 'm9_meter' | 'm9_scenario'; readonly data: Record<string, unknown> }[];
}): Uint8Array {
  const version = '1.0.0';
  const capabilities: M9ModCapability[] = [];
  if (spec.definitions.some((entry) => entry.kind === 'm9_trait')) capabilities.push('traits');
  if (spec.definitions.some((entry) => entry.kind === 'm9_meter')) capabilities.push('meters');
  if (spec.definitions.some((entry) => entry.kind === 'm9_scenario')) capabilities.push('scenarios');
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
      dependencies: [],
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
      value: `文本 ${key}`,
    })),
  };
  return encodeM9ModPackage(draft as unknown as M9ModPackageDraftInput);
}

function traitModBase64(id: string): string {
  return bytesToBase64(buildPackageBytes({
    id,
    mode: 'content',
    definitions: [{ id: `${id}:trait-base`, kind: 'm9_trait', data: { labelKey: `${id}:trait.label` } }],
  }));
}

function scenarioModBase64(id: string): string {
  return bytesToBase64(buildPackageBytes({
    id,
    mode: 'total-conversion',
    definitions: [
      { id: `${id}:trait-base`, kind: 'm9_trait', data: { labelKey: `${id}:trait.label` } },
      { id: `${id}:meter-spirit`, kind: 'm9_meter', data: { labelKey: `${id}:meter.label`, min: 0, max: 10, initial: 3 } },
      {
        id: `${id}:scenario-main`,
        kind: 'm9_scenario',
        data: {
          labelKey: `${id}:scenario.label`,
          descriptionKey: `${id}:scenario.description`,
          modIds: [id],
          baseRules: 'exclude',
        },
      },
    ],
  }));
}

describe('M9 management operations: snapshots, branches, mods (D43/D49, 16 MiB, pinned mods)', () => {
  it('runs snapshot create/restore/delete and branch create/rename/open/delete; restore opens a new branch (D43)', { timeout: 240_000 }, async () => {
    const h = makeHarness();
    const created = await h.port.createWorld({ engine: 'm9', name: '管理测试', seed: SEED, professionId: null });
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error(created.message);
    const mainScope = created.value.scope;
    expect(mainScope.branchId).toBe(M9_MAIN_BRANCH_ID);

    // Snapshot the initial state, then advance so the main head differs.
    const snap = await h.port.manage(mainScope, { kind: 'snapshot.create', label: '快照一' });
    expect(snap.ok).toBe(true);
    if (!snap.ok) throw new Error(snap.message);
    expect(snap.value).toMatchObject({ op: 'snapshot.create', switched: false, label: '快照一' });
    const legacy = await h.port.readDomain(mainScope, { kind: 'legacy' });
    if (!legacy.ok) throw new Error(legacy.message);
    expect(legacy.value.snapshots).toHaveLength(1);
    const snapshotId = legacy.value.snapshots[0]!.snapshotId;

    const advanced = await h.port.advance(mainScope, 1);
    expect(advanced.ok).toBe(true);
    const mainSourceBefore = await h.service.readPresentationSource();
    if (mainSourceBefore.status !== 'ok') throw new Error('expected source');
    const mainHashBefore = hashM9WorldState(mainSourceBefore.state);
    expect(mainSourceBefore.state.clock.monthIndex).toBe(1);

    // Restore: ALWAYS a new branch, the source branch is never rewritten.
    const restored = await h.port.manage(mainScope, { kind: 'snapshot.restore', snapshotId, label: '恢复分支' });
    expect(restored.ok).toBe(true);
    if (!restored.ok) throw new Error(restored.message);
    expect(restored.value.switched).toBe(true);
    expect(restored.value.scope?.branchId).not.toBe(M9_MAIN_BRANCH_ID);
    expect(restored.value.label).toBe('恢复分支');
    expect(restored.value.dashboard?.month).toBe(0);
    const restoreScope = restored.value.scope!;
    expect(h.port.lockState(restoreScope)).toBe('owned');
    expect(h.lock.acquireCalls).toContain(`${mainScope.worldId}:${restoreScope.branchId}`);

    // Source branch bytes are unchanged: load main through a fresh store/service.
    const probeStore = openM9SaveStore({ indexedDB: h.factory, now: NOW });
    const probeService = new M9EngineService({ store: probeStore, now: NOW });
    const probe = new UiM9EngineService({ service: probeService });
    const probePort = createM9UiPort({
      client: makeClient(probe, emptyCounts()),
      catalog: new MemoryCatalog(),
      worldLock: new FakeLock('owned'),
    });
    const loadedMain = await probePort.loadWorld(mainScope);
    expect(loadedMain.ok).toBe(true);
    const mainSourceAfter = await probeService.readPresentationSource();
    if (mainSourceAfter.status !== 'ok') throw new Error('expected probe source');
    expect(hashM9WorldState(mainSourceAfter.state)).toBe(mainHashBefore);
    expect(mainSourceAfter.state.clock.monthIndex).toBe(1);
    await probePort.dispose();
    probeStore.close();

    // Branches list: main unchanged, restored branch present.
    const branches = await h.port.readDomain(restoreScope, { kind: 'legacy' });
    if (!branches.ok) throw new Error(branches.message);
    const mainBranch = branches.value.branches.find((branch) => branch.branchId === M9_MAIN_BRANCH_ID);
    expect(mainBranch?.isMain).toBe(true);
    const restoredBranch = branches.value.branches.find((branch) => branch.branchId === restoreScope.branchId);
    expect(restoredBranch?.label).toBe('恢复分支');
    expect(restoredBranch?.parentBranchId).toBe(M9_MAIN_BRANCH_ID);

    // Branch create from head, then rename, then delete it.
    const made = await h.port.manage(restoreScope, { kind: 'branch.create', label: '支线甲', from: { kind: 'head' } });
    expect(made.ok).toBe(true);
    if (!made.ok) throw new Error(made.message);
    const afterCreate = await h.port.readDomain(restoreScope, { kind: 'legacy' });
    if (!afterCreate.ok) throw new Error(afterCreate.message);
    const createdBranch = afterCreate.value.branches.find((branch) => branch.label === '支线甲');
    expect(createdBranch).toBeDefined();
    expect(createdBranch?.parentBranchId).toBe(restoreScope.branchId);

    const renamed = await h.port.manage(restoreScope, { kind: 'branch.rename', branchId: createdBranch!.branchId, label: '支线乙' });
    expect(renamed.ok).toBe(true);
    const afterRename = await h.port.readDomain(restoreScope, { kind: 'legacy' });
    if (!afterRename.ok) throw new Error(afterRename.message);
    expect(afterRename.value.branches.find((branch) => branch.branchId === createdBranch!.branchId)?.label).toBe('支线乙');

    // Deleting the currently open branch is refused before any worker call.
    const deleteCurrent = await h.port.manage(restoreScope, { kind: 'branch.delete', branchId: restoreScope.branchId });
    expect(deleteCurrent.ok).toBe(false);
    if (!deleteCurrent.ok) expect(deleteCurrent.code).toBe('INVALID_REQUEST');
    // The stored main branch can never be deleted (store refuses; unchanged).
    const deleteMain = await h.port.manage(restoreScope, { kind: 'branch.delete', branchId: M9_MAIN_BRANCH_ID });
    expect(deleteMain.ok).toBe(false);
    if (!deleteMain.ok) expect(deleteMain.dataStatus).toBe('unchanged');
    // Delete the unused new branch.
    const deleted = await h.port.manage(restoreScope, { kind: 'branch.delete', branchId: createdBranch!.branchId });
    expect(deleted.ok).toBe(true);

    // Branch open switches back to main: epoch bumped and lock swapped.
    const opened = await h.port.manage(restoreScope, { kind: 'branch.open', branchId: M9_MAIN_BRANCH_ID });
    expect(opened.ok).toBe(true);
    if (!opened.ok) throw new Error(opened.message);
    expect(opened.value.switched).toBe(true);
    expect(opened.value.scope).toEqual(mainScope);
    expect(opened.value.dashboard?.month).toBe(1);
    expect(h.lock.acquireCalls.filter((key) => key === `${mainScope.worldId}:${M9_MAIN_BRANCH_ID}`).length).toBeGreaterThanOrEqual(2);

    // Opening the already-open branch is refused.
    const openSame = await h.port.manage(mainScope, { kind: 'branch.open', branchId: M9_MAIN_BRANCH_ID });
    expect(openSame.ok).toBe(false);
    // Opening an unknown branch fails closed.
    const openMissing = await h.port.manage(mainScope, { kind: 'branch.open', branchId: 'branch_missing' });
    expect(openMissing.ok).toBe(false);

    // Snapshot delete works on the active branch.
    const snapDeleted = await h.port.manage(mainScope, { kind: 'snapshot.delete', snapshotId });
    expect(snapDeleted.ok).toBe(true);
    const afterSnapDelete = await h.port.readDomain(mainScope, { kind: 'legacy' });
    if (!afterSnapDelete.ok) throw new Error(afterSnapDelete.message);
    expect(afterSnapDelete.value.snapshots).toHaveLength(0);

    await h.port.dispose();
    h.close();
  });

  it('switches branch through the A1 router/actions lifecycle: epoch+1, lock swap, catalog registration (A12)', { timeout: 240_000 }, async () => {
    const h = makeHarness();
    const router = createUiRouter({
      loadAdapter: async (engine) => {
        if (engine !== 'm9') throw new Error('unexpected engine');
        return h.port;
      },
      catalog: h.catalog,
    });
    const store = createUiStore();
    const actions = createUiActions({
      port: router,
      store,
      navigate: () => undefined,
      prefsStorage: { read: () => null, write: () => undefined },
      now: NOW,
    });
    await actions.createWorld({ engine: 'm9', name: '路由分支', seed: SEED, professionId: null });
    const session1 = store.getSnapshot().session;
    expect(session1.kind).toBe('m9');
    if (session1.kind === 'none') throw new Error('expected session');
    const scope1 = session1.scope;
    const epoch1 = session1.epoch;

    await actions.manage({ kind: 'snapshot.create', label: '路由快照' });
    const legacy = await actions.readDomain({ kind: 'legacy' });
    expect(legacy.ok).toBe(true);
    if (!legacy.ok) throw new Error(legacy.message);
    const snapshotId = (legacy.value as { snapshots: readonly { snapshotId: string }[] }).snapshots[0]!.snapshotId;

    await actions.manage({ kind: 'snapshot.restore', snapshotId, label: '路由恢复分支' });
    const session2 = store.getSnapshot().session;
    expect(session2.kind).toBe('m9');
    if (session2.kind === 'none') throw new Error('expected session after restore');
    expect(session2.epoch).toBe(epoch1 + 1);
    expect(session2.scope.branchId).not.toBe(scope1.branchId);
    expect(session2.lock).toBe('owned');
    expect(store.getSnapshot().operation).toEqual({ status: 'idle' });
    // Catalog registration happens through the actions layer (router facade).
    const entry = h.catalog.entries.get(`m9/${scope1.worldId}/${session2.scope.branchId}`);
    expect(entry?.label).toBe('路由恢复分支');
    expect(h.lock.acquireCalls).toContain(`${scope1.worldId}:${session2.scope.branchId}`);

    await actions.dispose();
    await router.dispose();
    h.close();
  });

  it('manages mods without a session (scope=null): install, validate, enable/disable, export, remove', { timeout: 240_000 }, async () => {
    const h = makeHarness();
    const packageBase64 = traitModBase64('m11-a2-mod-trait');
    const installed = await h.port.manage(null, { kind: 'mod.install', base64: packageBase64, fileName: 'trait-mod.json' });
    expect(installed.ok).toBe(true);
    if (!installed.ok) throw new Error(installed.message);
    expect(installed.value).toMatchObject({ op: 'mod.install', switched: false, scope: null });

    // Read-only validation goes through readDomain('mods', payload).
    const validated = await h.port.readDomain(null, { kind: 'mods', payload: packageBase64 });
    expect(validated.ok).toBe(true);
    if (!validated.ok) throw new Error(validated.message);
    const modsDto = validated.value as unknown as {
      mods: readonly { modId: string; name: string; enabled: boolean; pinnedByWorld: boolean }[];
      validation: { ok: boolean; lines: readonly string[]; packageHash: string | null } | null;
    };
    expect(modsDto.mods).toHaveLength(1);
    expect(modsDto.mods[0]).toMatchObject({ modId: 'm11-a2-mod-trait', enabled: true, pinnedByWorld: false });
    expect(modsDto.mods[0]!.name.length).toBeGreaterThan(0);
    expect(modsDto.validation?.ok).toBe(true);
    expect(modsDto.validation?.lines.length).toBeGreaterThan(0);
    expect(modsDto.validation?.packageHash).not.toBeNull();

    const badValidation = await h.port.readDomain(null, { kind: 'mods', payload: bytesToBase64(new Uint8Array([1, 2, 3])) });
    expect(badValidation.ok).toBe(true);
    if (badValidation.ok) {
      const bad = badValidation.value as unknown as { validation: { ok: boolean; code: string | null; lines: readonly string[] } | null };
      expect(bad.validation?.ok).toBe(false);
      expect(bad.validation?.code).not.toBeNull();
      expect(bad.validation?.lines.length).toBeGreaterThan(0);
    }

    // Disable, enable, export, then remove (no session needed for any of them).
    const disabled = await h.port.manage(null, { kind: 'mod.disable', modId: 'm11-a2-mod-trait' });
    expect(disabled.ok).toBe(true);
    const enabled = await h.port.manage(null, { kind: 'mod.enable', modId: 'm11-a2-mod-trait' });
    expect(enabled.ok).toBe(true);
    const exported = await h.port.manage(null, { kind: 'mod.export', modId: 'm11-a2-mod-trait' });
    expect(exported.ok).toBe(true);
    if (exported.ok) {
      expect(exported.value.export?.fileName).toBe('trait-mod.json');
      expect(exported.value.export?.byteLength ?? 0).toBeGreaterThan(0);
      expect(exported.value.export?.sha256.length).toBe(64);
      expect(exported.value.export?.base64).toBe(packageBase64);
    }
    const removed = await h.port.manage(null, { kind: 'mod.remove', modId: 'm11-a2-mod-trait' });
    expect(removed.ok).toBe(true);
    const afterRemove = await h.port.readDomain(null, { kind: 'mods' });
    if (!afterRemove.ok) throw new Error(afterRemove.message);
    expect((afterRemove.value as unknown as { mods: readonly unknown[] }).mods).toHaveLength(0);
    await h.port.dispose();
    h.close();
  });

  it('pins a mod used by a scenario world: DTO disables it before click and writes fail with MOD_IN_USE', { timeout: 240_000 }, async () => {
    const h = makeHarness();
    const scenarioId = 'm11-a2-mod-scenario';
    const packageBase64 = scenarioModBase64(scenarioId);
    const installed = await h.port.manage(null, { kind: 'mod.install', base64: packageBase64 });
    expect(installed.ok).toBe(true);

    const creation = await h.port.readDomain(null, { kind: 'creation' });
    expect(creation.ok).toBe(true);
    if (creation.ok) {
      const scenarios = (creation.value as unknown as {
        scenarios: readonly { scenarioId: string; ready: boolean; modIds: readonly string[] }[];
      }).scenarios;
      const scenario = scenarios.find((entry) => entry.scenarioId === `${scenarioId}:scenario-main`);
      expect(scenario?.ready).toBe(true);
      expect(scenario?.modIds).toEqual([scenarioId]);
    }

    const scenarioDefinitionId = `${scenarioId}:scenario-main`;
    const created = await h.port.createWorld({
      engine: 'm9', name: '固定模组', seed: SEED, professionId: null, scenarioId: scenarioDefinitionId,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error(created.message);
    const scope = created.value.scope;

    const mods = await h.port.readDomain(scope, { kind: 'mods' });
    if (!mods.ok) throw new Error(mods.message);
    const dto = mods.value as unknown as {
      mods: readonly { modId: string; pinnedByWorld: boolean }[];
      actions: readonly { kind: string; enabled: boolean; reason: string | null }[];
    };
    expect(dto.mods.find((entry) => entry.modId === scenarioId)?.pinnedByWorld).toBe(true);
    for (const kind of ['mod.disable', 'mod.remove']) {
      const entry = dto.actions.find((action) => action.kind === kind);
      expect(entry?.enabled, kind).toBe(false);
      expect((entry?.reason ?? '').length, kind).toBeGreaterThan(0);
    }

    const disablePinned = await h.port.manage(scope, { kind: 'mod.disable', modId: scenarioId });
    expect(disablePinned.ok).toBe(false);
    if (!disablePinned.ok) {
      expect(disablePinned.code).toBe('MOD_IN_USE');
      expect(disablePinned.dataStatus).toBe('unchanged');
      expect(disablePinned.message).toContain('固定');
    }
    const removePinned = await h.port.manage(scope, { kind: 'mod.remove', modId: scenarioId });
    expect(removePinned.ok).toBe(false);
    if (!removePinned.ok) expect(removePinned.code).toBe('MOD_IN_USE');
    await h.port.dispose();
    h.close();
  });

  it('keeps the M9 16 MiB export/import bound (never widened, never lowered)', { timeout: 120_000 }, async () => {
    const limit = 16 * 1024 * 1024;
    const makeFakePort = (payloadBytes: number) => {
      const bytes = new Uint8Array(payloadBytes);
      const fake = {
        createWorld: async () => ({ ok: true as const, value: { worldId: 'world_size', revision: 0 } }),
        load: async () => ({ ok: true as const, value: { worldId: 'world_size', revision: 0 } }),
        read: async (kind: string, scope: unknown) => (kind === 'dashboard'
          ? {
            ok: true as const,
            value: {
              requestId: 'r', kind, scope, revision: 0,
              value: {
                scope, revision: 0, month: 0, controlledCharacterId: 'c', controlledCharacter: null,
                controlledActivityLabel: null,
                population: { livingCharacters: 1, totalCharacters: 1, settlementPopulation: 0 },
                recentEvents: [], archiveGap: { archiveFloor: 1, legacyUnavailable: 0, complete: true },
              },
            },
          }
          : { ok: false as const, code: 'UNUSED', message: 'unused', dataStatus: 'unchanged' as const }),
        exportPortable: async () => ({
          ok: true as const,
          value: {
            fileName: 'native.bin', encoding: 'none' as const, base64: bytesToBase64(bytes),
            sha256: '0'.repeat(64), byteLength: bytes.byteLength,
          },
        }),
        dispose: () => undefined,
      } as unknown as M9AdapterClientPort;
      return createM9UiPort({ client: fake, catalog: new MemoryCatalog(), worldLock: new FakeLock('owned') });
    };

    const over = makeFakePort(limit + 1);
    const createdOver = await over.createWorld({ engine: 'm9', name: '超限', seed: 'over', professionId: null });
    if (!createdOver.ok) throw new Error(createdOver.message);
    const refused = await over.exportWorld(createdOver.value.scope, '超限导出');
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.code).toBe('PAYLOAD_TOO_LARGE');
      expect(refused.dataStatus).toBe('unchanged');
    }
    await over.dispose();

    const exact = makeFakePort(limit);
    const createdExact = await exact.createWorld({ engine: 'm9', name: '原界', seed: 'exact', professionId: null });
    if (!createdExact.ok) throw new Error(createdExact.message);
    const accepted = await exact.exportWorld(createdExact.value.scope, '原界导出');
    expect(accepted.ok).toBe(true);
    await exact.dispose();
  });

  it('cancels a historical-start creation with zero residue (no stored world, no session)', { timeout: 240_000 }, async () => {
    const factory = new IDBFactory();
    const store = openM9SaveStore({ indexedDB: factory, now: NOW });
    const service = new M9EngineService({ store, now: NOW });
    const ui = new UiM9EngineService({ service });
    const counts = emptyCounts();
    let createStarted: (() => void) | null = null;
    const started = new Promise<void>((resolve) => {
      createStarted = resolve;
    });
    const client = makeClient(ui, counts, () => {
      const notify = createStarted;
      createStarted = null;
      notify?.();
    });
    const port = createM9UiPort({ client, catalog: new MemoryCatalog(), worldLock: new FakeLock('owned') });

    const pending = port.createWorld({
      engine: 'm9', name: '历史取消', seed: 'm11-cancel', professionId: null, historicalStartMonths: 60,
    });
    await started;
    const cancel = await port.cancelCreate();
    expect(cancel.ok).toBe(true);
    if (cancel.ok) expect(cancel.value.cancelled).toBe(true);
    const created = await pending;
    expect(created.ok).toBe(false);
    if (!created.ok) {
      expect(created.code).toBe('CANCELLED');
      expect(created.dataStatus).toBe('unchanged');
      expect(created.message).toContain('未写入任何世界');
    }
    // Zero residue: no world stored, no live world owned by the worker.
    expect(await service.listStored()).toEqual([]);
    const source = await service.readPresentationSource();
    expect(source.status).toBe('no-world');
    // A later creation with the same seed still succeeds from scratch.
    const retried = await port.createWorld({ engine: 'm9', name: '历史重试', seed: 'm11-cancel', professionId: null });
    expect(retried.ok).toBe(true);
    if (retried.ok) expect(retried.value.dashboard.month).toBe(0);
    await port.dispose();
    store.close();
  });

  it('property: malformed management ids/labels never reach the worker', { timeout: 120_000 }, async () => {
    const h = makeHarness();
    const created = await h.port.createWorld({ engine: 'm9', name: '参数性质', seed: SEED, professionId: null });
    if (!created.ok) throw new Error(created.message);
    const scope = created.value.scope;
    const before = { ...h.counts };
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 0, max: 60 }),
      fc.string({ maxLength: 80 }),
      async (length, filler) => {
        const badLabel = ' '.repeat(length) + filler.slice(0, Math.max(0, length - filler.length));
        const trimmed = badLabel.trim();
        const invalid = trimmed.length < 1 || trimmed.length > 40;
        const result = await h.port.manage(scope, { kind: 'snapshot.create', label: trimmed });
        if (invalid) {
          expect(result.ok).toBe(false);
          if (!result.ok) expect(result.code).toBe('INVALID_REQUEST');
        }
      },
    ), { numRuns: 8 });
    // Only valid labels (if any) may have reached the worker; invalid ones never did.
    const deleteEmpty = await h.port.manage(scope, { kind: 'snapshot.delete', snapshotId: '' });
    expect(deleteEmpty.ok).toBe(false);
    if (!deleteEmpty.ok) expect(deleteEmpty.code).toBe('INVALID_REQUEST');
    expect(h.counts.deleteSnapshot).toBe(before.deleteSnapshot);
    for (const len of [0, 1, 39, 40, 41, 200]) {
      const result = await h.port.manage(scope, { kind: 'branch.rename', branchId: 'main', label: 'x'.repeat(len) });
      if (len < 1 || len > 40) {
        expect(result.ok, `len=${len}`).toBe(false);
      }
    }
    await h.port.dispose();
    h.close();
  });

  it('refuses management for a non-M9 scope and rejects mods under an active M6 scope', { timeout: 60_000 }, async () => {
    const fake = {
      dispose: () => undefined,
    } as unknown as M9AdapterClientPort;
    const port = createM9UiPort({ client: fake, catalog: new MemoryCatalog(), worldLock: new FakeLock('owned') });
    const m6Scope: SessionScope = { engine: 'm6', worldId: 'world_m6', branchId: 'main' };
    const snapshot = await port.manage(m6Scope, { kind: 'snapshot.create', label: 'x' });
    expect(snapshot.ok).toBe(false);
    if (!snapshot.ok) expect(snapshot.code).toBe('UNSUPPORTED_OPERATION');
    const mod = await port.manage(m6Scope, { kind: 'mod.install', base64: 'AA==' });
    expect(mod.ok).toBe(false);
    if (!mod.ok) expect(mod.code).toBe('UNSUPPORTED_OPERATION');
    const unknown = await port.manage(null, { kind: 'nope' } as never);
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.code).toBe('INVALID_REQUEST');
    await port.dispose();
  });
});
