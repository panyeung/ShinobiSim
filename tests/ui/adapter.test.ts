import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { hashM9WorldState } from '../../src/simulation/core/m9State';
import { M9_MAIN_BRANCH_ID, openM9SaveStore } from '../../src/persistence/m9Store';
import type {
  UiCatalogEntry,
  UiCatalogRegisterInput,
  UiCatalogStore,
} from '../../src/persistence/uiCatalog';
import type { WorldLockPort, WorldLockState } from '../../src/persistence/worldLock';
import { M9EngineService } from '../../src/workers/m9EngineService';
import { UiM9EngineService } from '../../src/workers/uiM9EngineService';
import type { UiReadPreflightDto } from '../../src/workers/uiReadQueries';
import type { UiEngineResult } from '../../src/workers/uiEngineTransport';
import { base64ToBytes, bytesToBase64 } from '../../src/workers/m8Protocol';
import type {
  ChroniclePageDto,
  DashboardDto,
  PeoplePageDto,
  PersonDetailDto,
  SessionScope,
} from '../../src/ui/model';
import {
  createM9UiPort,
  uiAdvanceCommandId,
  type M9AdapterClientPort,
  type M9UiPort,
} from '../../src/ui/adapters/m9';
import { parseUiSaveEnvelope, serializeUiSaveEnvelope } from '../../src/ui/adapters/portable';

const NOW = () => 1_000;

class MemoryCatalog implements UiCatalogStore {
  readonly entries = new Map<string, UiCatalogEntry>();
  failRegister = false;
  failList = false;
  failRemove = false;
  closed = 0;

  async list(): Promise<readonly UiCatalogEntry[]> {
    if (this.failList) throw new Error('catalog list unavailable');
    return [...this.entries.values()].sort((left, right) => right.lastOpenedAt - left.lastOpenedAt);
  }

  async register(input: UiCatalogRegisterInput): Promise<UiCatalogEntry> {
    if (this.failRegister) throw new Error('catalog quota exceeded');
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
    if (this.failRemove) throw new Error('catalog remove unavailable');
    this.entries.delete(key);
  }

  close(): void {
    this.closed += 1;
  }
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

function errorFrom(error: unknown): { code: string; message: string } {
  const candidate = error as { code?: unknown; message?: unknown };
  return {
    code: typeof candidate.code === 'string' ? candidate.code : 'ENGINE_ERROR',
    message: typeof candidate.message === 'string' ? candidate.message : String(error),
  };
}

/** Client adapter that executes the real UiM9EngineService in-process (no Worker). */
function inProcessClient(ui: UiM9EngineService) {
  let seq = 0;
  let disposed = false;
  let latestEpoch = 0;
  const counts = { create: 0, load: 0, save: 0, advance: 0, cancel: 0, export: 0, import: 0, read: 0, dispose: 0 };
  const run = async <T>(fn: () => Promise<unknown>, dataStatus: 'unchanged' | 'unknown' = 'unchanged'): Promise<{
    ok: true; value: T;
  } | { ok: false; code: string; message: string; dataStatus: 'unchanged' | 'unknown' }> => {
    if (disposed) return { ok: false, code: 'CLIENT_CLOSED', message: 'closed', dataStatus: 'unknown' };
    try {
      return { ok: true, value: await fn() as T };
    } catch (error) {
      const { code, message } = errorFrom(error);
      return { ok: false, code, message, dataStatus };
    }
  };
  const client: M9AdapterClientPort = {
    async createWorld(request, onProgress) {
      counts.create += 1;
      return run(() => ui.handle({ type: 'create', ...request }, onProgress as never));
    },
    async load(worldId, branchId) {
      counts.load += 1;
      return run(() => ui.handle({ type: 'load', worldId, branchId }));
    },
    async save() {
      counts.save += 1;
      return run(() => ui.handle({ type: 'save' }), 'unknown');
    },
    async advance(command, onProgress) {
      counts.advance += 1;
      return run(() => ui.handle({ type: 'advance', command }, onProgress as never));
    },
    async cancel(commandId) {
      counts.cancel += 1;
      return run(() => ui.handle({ type: 'cancel', commandId }));
    },
    async command(command) {
      return run(() => ui.handle({ type: 'command', command }));
    },
    async query(query) {
      return run(() => ui.handle({ type: 'query', query }));
    },
    async exportPortable(worldId, branchId) {
      counts.export += 1;
      return run(() => ui.handle({ type: 'export', worldId, branchId }));
    },
    async importPortable(base64) {
      counts.import += 1;
      return run(() => ui.handle({ type: 'importPortable', base64 }), 'unknown');
    },
    async createSnapshot(input) {
      return run(() => ui.handle({ type: 'createSnapshot', ...input }));
    },
    async listSnapshots(input) {
      return run(() => ui.handle({ type: 'listSnapshots', ...input }));
    },
    async deleteSnapshot(input) {
      return run(() => ui.handle({ type: 'deleteSnapshot', ...input }));
    },
    async restoreSnapshot(input) {
      return run(() => ui.handle({ type: 'restoreSnapshot', ...input }));
    },
    async createBranch(input) {
      return run(() => ui.handle({ type: 'createBranch', ...input }));
    },
    async listBranches(worldId) {
      return run(() => ui.handle({ type: 'listBranches', worldId }));
    },
    async renameBranch(input) {
      return run(() => ui.handle({ type: 'renameBranch', ...input }));
    },
    async deleteBranch(input) {
      return run(() => ui.handle({ type: 'deleteBranch', ...input }));
    },
    async validateMod(base64) {
      return run(() => ui.handle({ type: 'validateMod', base64 }));
    },
    async installMod(base64, fileName) {
      return run(() => ui.handle({
        type: 'installMod',
        base64,
        ...(fileName === undefined ? {} : { fileName }),
      }));
    },
    async listMods() {
      return run(() => ui.handle({ type: 'listMods' }));
    },
    async removeMod(modId) {
      return run(() => ui.handle({ type: 'removeMod', modId }));
    },
    async setModEnabled(modId, enabled) {
      return run(() => ui.handle({ type: 'setModEnabled', modId, enabled }));
    },
    async exportMod(modId) {
      return run(() => ui.handle({ type: 'exportMod', modId }));
    },
    async listScenarios() {
      return run(() => ui.handle({ type: 'listScenarios' }));
    },
    async read(kind, scope, payload, context) {
      counts.read += 1;
      if (disposed) return { ok: false, code: 'CLIENT_CLOSED', message: 'closed', dataStatus: 'unknown' };
      if (context.epoch < latestEpoch) {
        return { ok: false, code: 'STALE', message: 'old epoch', dataStatus: 'unchanged' };
      }
      latestEpoch = context.epoch;
      const requestId = `inproc-${++seq}`;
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
      const requestId = `inproc-pf-${++seq}`;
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
    dispose() {
      disposed = true;
      counts.dispose += 1;
    },
  };
  return { client, counts };
}

function dashboardOf(scope: SessionScope, revision: number, month: number, controlled: string | null = 'character_a'): DashboardDto {
  return {
    scope,
    revision,
    month,
    controlledCharacterId: controlled,
    controlledCharacter: null,
    controlledActivityLabel: null,
    population: { livingCharacters: 1, totalCharacters: 1, settlementPopulation: 0 },
    recentEvents: [],
    archiveGap: { archiveFloor: 1, legacyUnavailable: 0, complete: true },
  };
}

/** Minimal controlled client for lock/serialization/fault tests (no real engine). */
function controlledClient() {
  const state = { worldId: 'world_ctrl', branchId: 'main', revision: 0, month: 0 };
  const calls: { name: string; args?: unknown }[] = [];
  let maxConcurrent = 0;
  let concurrent = 0;
  let hold: Promise<void> | null = null;
  let advanceStarted: (() => void) | null = null;
  const readValue = (): DashboardDto => dashboardOf(
    { engine: 'm9', worldId: state.worldId, branchId: state.branchId },
    state.revision,
    state.month,
  );
  const unusedResult = async <T>(): Promise<UiEngineResult<T>> => ({
    ok: false, code: 'UNUSED', message: 'unused', dataStatus: 'unchanged',
  });
  const client: M9AdapterClientPort = {
    async createWorld(request) {
      calls.push({ name: 'create', args: request.seed });
      state.revision = 0;
      state.month = 0;
      return { ok: true, value: { worldId: state.worldId, revision: 0 } as never };
    },
    async load(worldId, branchId) {
      calls.push({ name: 'load', args: [worldId, branchId] });
      state.worldId = worldId;
      state.branchId = branchId;
      return { ok: true, value: { worldId, revision: state.revision } as never };
    },
    async save() {
      calls.push({ name: 'save' });
      return {
        ok: true,
        value: {
          worldId: state.worldId,
          branchId: state.branchId,
          worldKey: 'k',
          revision: state.revision,
          checksum: 'sha256:00',
          savedAtEpochMs: 1234,
          checkpointCreated: false,
        },
      };
    },
    async cancel(commandId) {
      calls.push({ name: 'cancel', args: commandId });
      return { ok: true, value: true };
    },
    async command() {
      return { ok: false, code: 'UNUSED', message: 'unused', dataStatus: 'unchanged' };
    },
    async query() {
      return unusedResult<never>();
    },
    async createSnapshot() {
      return unusedResult<{ label: string }>();
    },
    async listSnapshots() {
      return unusedResult<readonly { snapshotId: string; label: string; branchId: string; monthIndex: number }[]>();
    },
    async deleteSnapshot() {
      return unusedResult<boolean>();
    },
    async restoreSnapshot() {
      return unusedResult<{ branchId: string; label: string }>();
    },
    async createBranch() {
      return unusedResult<{ branchId: string; label: string }>();
    },
    async listBranches() {
      return unusedResult<readonly { branchId: string; label: string; parentBranchId: string | null; compatibility: string }[]>();
    },
    async renameBranch() {
      return unusedResult<{ label: string }>();
    },
    async deleteBranch() {
      return unusedResult<boolean>();
    },
    async validateMod() {
      return unusedResult<never>();
    },
    async installMod() {
      return unusedResult<unknown>();
    },
    async listMods() {
      return unusedResult<readonly never[]>();
    },
    async removeMod() {
      return unusedResult<boolean>();
    },
    async setModEnabled() {
      return unusedResult<unknown>();
    },
    async exportMod() {
      return unusedResult<{ fileName: string; base64: string; sha256: string; byteLength: number }>();
    },
    async listScenarios() {
      return unusedResult<readonly never[]>();
    },
    async preflight() {
      return unusedResult<UiReadPreflightDto>();
    },
    async advance(command, onProgress) {
      calls.push({ name: 'advance', args: command });
      if (advanceStarted !== null) {
        const notify = advanceStarted;
        advanceStarted = null;
        notify();
      }
      concurrent += 1;
      maxConcurrent = Math.max(maxConcurrent, concurrent);
      if (hold !== null) await hold;
      concurrent -= 1;
      state.revision += 1;
      state.month += 1;
      onProgress?.({
        completedMonths: 1,
        totalMonths: 1,
        revision: state.revision,
        monthIndex: state.month,
      });
      return {
        ok: true,
        value: { status: 'applied', commandId: command.commandId, revision: state.revision, duplicate: false, events: [] } as never,
      };
    },
    async exportPortable(worldId, branchId) {
      calls.push({ name: 'export', args: [worldId, branchId] });
      const bytes = new TextEncoder().encode('{"native":true}');
      return {
        ok: true,
        value: {
          fileName: 'native.shinobi.gz',
          encoding: 'none' as const,
          base64: bytesToBase64(bytes),
          sha256: `sha256:${'0'.repeat(64)}`,
          byteLength: bytes.byteLength,
        },
      };
    },
    async importPortable(base64) {
      calls.push({ name: 'import', args: base64 });
      state.revision = 0;
      state.month = 0;
      return { ok: true, value: { worldId: 'world_imported', revision: 0 } as never };
    },
    async read(kind, scope, payload, context) {
      calls.push({ name: 'read', args: { kind, scope, payload, context } });
      if (kind === 'dashboard') {
        return {
          ok: true,
          value: { requestId: 'r', kind, scope, revision: state.revision, value: readValue() },
        };
      }
      if (kind === 'people') {
        const page: PeoplePageDto = {
          scope,
          revision: state.revision,
          page: 0,
          pageSize: 20,
          total: 0,
          hasNext: false,
          items: [],
        };
        return { ok: true, value: { requestId: 'r', kind, scope, revision: state.revision, value: page } };
      }
      if (kind === 'person') {
        const detail: PersonDetailDto = {
          scope,
          revision: state.revision,
          characterId: 'character_a',
          name: '测试角色',
          ageMonths: 20,
          lifeStatus: 'living',
          deathMonth: null,
          deathCause: null,
          locationId: 'loc',
          locationName: '地点',
          professionId: null,
          professionLabel: null,
          health: { vitality: 100, energy: 100, injuryCount: 0, captive: false },
          activityLabel: null,
          developer: null,
        };
        return { ok: true, value: { requestId: 'r', kind, scope, revision: state.revision, value: detail } };
      }
      const chronicle: ChroniclePageDto = {
        scope,
        revision: state.revision,
        page: 0,
        pageSize: 20,
        total: 0,
        hasNext: false,
        monthFrom: null,
        monthTo: null,
        characterId: null,
        type: null,
        archiveFloor: 1,
        legacyUnavailable: 0,
        items: [],
      };
      return { ok: true, value: { requestId: 'r', kind, scope, revision: state.revision, value: chronicle } };
    },
    dispose() {
      calls.push({ name: 'dispose' });
    },
  };
  return {
    client,
    calls,
    state,
    holdAdvance(): { release(): void } {
      let release!: () => void;
      hold = new Promise<void>((resolve) => {
        release = resolve;
      });
      return {
        release: () => {
          hold = null;
          release();
        },
      };
    },
    get maxConcurrent() {
      return maxConcurrent;
    },
    onAdvanceStarted(fn: () => void): void {
      advanceStarted = fn;
    },
  };
}

describe('createM9UiPort adapter: capabilities, native read/write, locks, disposal and catalog', () => {
  it('exposes only the stage-1 capability label and reports capabilities through UiPort', () => {
    const fake = controlledClient();
    const port = createM9UiPort({
      client: fake.client,
      catalog: new MemoryCatalog(),
      worldLock: new FakeLock('owned'),
    });
    expect(port.capabilities()).toEqual(['standard-legacy']);
  });

  it('creates, reads, advances, exports and imports real worlds through the M9 service', { timeout: 120_000 }, async () => {
    const factoryA = new IDBFactory();
    const catalog = new MemoryCatalog();
    const lock = new FakeLock('owned');
    const serviceA = new M9EngineService({ store: openM9SaveStore({ indexedDB: factoryA, now: NOW }), now: NOW });
    const uiA = new UiM9EngineService({ service: serviceA });
    const procA = inProcessClient(uiA);
    const portA: M9UiPort = createM9UiPort({
      client: procA.client,
      catalog,
      worldLock: lock,
    });

    const created = await portA.createWorld({ engine: 'm9', name: '对等世界', seed: 'm10-adapter-happy', professionId: null });
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error(created.message);
    const scope = created.value.scope;
    expect(scope.engine).toBe('m9');
    expect(scope.branchId).toBe(M9_MAIN_BRANCH_ID);
    expect(created.value.dashboard.month).toBe(0);
    expect(lock.acquireCalls).toEqual([`${scope.worldId}:main`]);
    expect(portA.lockState(scope)).toBe('owned');

    const loaded = await portA.loadWorld(scope);
    expect(loaded.ok).toBe(true);
    const people = await portA.readPeople(scope, { page: 0, pageSize: 10 });
    expect(people.ok).toBe(true);
    if (!people.ok) throw new Error(people.message);
    const first = people.value.items[0]!;
    const detail = await portA.readPerson(scope, first.characterId, { developer: true });
    expect(detail.ok).toBe(true);
    if (!detail.ok) throw new Error(detail.message);
    expect(detail.value?.developer).not.toBeNull();
    const plain = await portA.readPerson(scope, first.characterId, { developer: false });
    expect(plain.ok && plain.value?.developer === null).toBe(true);
    expect(await portA.readPerson(scope, 'character_missing', { developer: false })).toEqual({ ok: true, value: null });
    const chronicle = await portA.readChronicle(scope, { page: 0, pageSize: 20 });
    expect(chronicle.ok).toBe(true);
    if (!chronicle.ok) throw new Error(chronicle.message);
    expect(chronicle.value.total).toBeGreaterThan(20);

    const advanced = await portA.advance(scope, 1);
    expect(advanced.ok).toBe(true);
    if (!advanced.ok) throw new Error(advanced.message);
    expect(advanced.value.dashboard.month).toBe(1);
    expect(advanced.value.revision).toBeGreaterThan(created.value.revision);
    expect(uiAdvanceCommandId(0, 1)).toBe('ui-adv-0-1');

    const exported = await portA.exportWorld(scope, '导出测试');
    expect(exported.ok).toBe(true);
    if (!exported.ok) throw new Error(exported.message);
    expect(exported.value.fileName).toBe('导出测试.shinobi-ui.json');
    const parsed = parseUiSaveEnvelope(exported.value.json);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error(parsed.message);
    expect(parsed.envelope.label).toBe('导出测试');
    expect(parsed.envelope.sourceBranchLabel).toBe('主线');

    // Import into a fresh store through a second port: real native growth path.
    const serviceB = new M9EngineService({ store: openM9SaveStore({ indexedDB: new IDBFactory(), now: NOW }), now: NOW });
    const uiB = new UiM9EngineService({ service: serviceB });
    const procB = inProcessClient(uiB);
    const catalogB = new MemoryCatalog();
    const portB = createM9UiPort({
      client: procB.client,
      catalog: catalogB,
      worldLock: new FakeLock('owned'),
    });

    const preflight = await portB.preflightImport(exported.value.json);
    expect(preflight.ok).toBe(true);
    if (!preflight.ok) throw new Error(preflight.message);
    expect(preflight.value).toEqual({
      engine: 'm9',
      label: '导出测试',
      sourceBranchLabel: '主线',
      bytes: parsed.payloadBytes.byteLength,
    });

    const imported = await portB.importWorld(exported.value.json);
    expect(imported.ok).toBe(true);
    if (!imported.ok) throw new Error(imported.message);
    expect(imported.value.scope).toEqual(scope);
    expect(imported.value.dashboard.month).toBe(1);
    const sourceA = await serviceA.readPresentationSource();
    const sourceB = await serviceB.readPresentationSource();
    expect(sourceA.status).toBe('ok');
    expect(sourceB.status).toBe('ok');
    if (sourceA.status === 'ok' && sourceB.status === 'ok') {
      expect(hashM9WorldState(sourceB.state)).toBe(hashM9WorldState(sourceA.state));
    }
    expect(procB.counts.import).toBe(1);
  });

  it('keeps read-only views on lock conflicts and disables every write without multi-writer fallback', { timeout: 120_000 }, async () => {
    const factory = new IDBFactory();
    const catalog = new MemoryCatalog();
    const service = new M9EngineService({ store: openM9SaveStore({ indexedDB: factory, now: NOW }), now: NOW });
    const ui = new UiM9EngineService({ service });
    const maker = createM9UiPort({
      client: inProcessClient(ui).client,
      catalog,
      worldLock: new FakeLock('owned'),
    });
    const created = await maker.createWorld({ engine: 'm9', name: '锁测试', seed: 'm10-adapter-lock', professionId: null });
    if (!created.ok) throw new Error(created.message);
    const scope = created.value.scope;
    await maker.dispose();

    const lockedLock = new FakeLock('locked');
    const lockedProc = inProcessClient(ui);
    const lockedPort = createM9UiPort({
      client: lockedProc.client,
      catalog,
      worldLock: lockedLock,
    });
    const loaded = await lockedPort.loadWorld(scope);
    expect(loaded.ok).toBe(true);
    expect(lockedPort.lockState(scope)).toBe('read-only');
    const advancesBefore = lockedProc.counts.advance;
    const savesBefore = lockedProc.counts.save;
    const advance = await lockedPort.advance(scope, 1);
    expect(advance).toMatchObject({ ok: false, code: 'LOCKED', dataStatus: 'unchanged' });
    const save = await lockedPort.saveWorld(scope, 'x');
    expect(save).toMatchObject({ ok: false, code: 'LOCKED', dataStatus: 'unchanged' });
    expect(lockedProc.counts.advance).toBe(advancesBefore);
    expect(lockedProc.counts.save).toBe(savesBefore);
    // Reads remain available on a lock conflict.
    const people = await lockedPort.readPeople(scope, { page: 0, pageSize: 5 });
    expect(people.ok).toBe(true);
    await lockedPort.dispose();
    expect(lockedLock.releases).toBeGreaterThan(0);

    // Locks API unavailable: never degrade to multi-writer; writes stay disabled.
    const unsupportedLock = new FakeLock('unavailable');
    const unsupportedProc = inProcessClient(ui);
    const unsupportedPort = createM9UiPort({
      client: unsupportedProc.client,
      catalog,
      worldLock: unsupportedLock,
    });
    const loaded2 = await unsupportedPort.loadWorld(scope);
    expect(loaded2.ok).toBe(true);
    expect(unsupportedPort.lockState(scope)).toBe('unsupported');
    const blocked = await unsupportedPort.advance(scope, 1);
    expect(blocked).toMatchObject({ ok: false, code: 'LOCK_UNAVAILABLE', dataStatus: 'unchanged' });
    expect(unsupportedProc.counts.advance).toBe(0);
    await unsupportedPort.dispose();
  });

  it('serializes writes one at a time inside the adapter', async () => {
    const fake = controlledClient();
    const port = createM9UiPort({
      client: fake.client,
      catalog: new MemoryCatalog(),
      worldLock: new FakeLock('owned'),
    });
    const created = await port.createWorld({ engine: 'm9', name: '串行', seed: 'serial', professionId: null });
    if (!created.ok) throw new Error(created.message);
    const scope = created.value.scope;
    const hold = fake.holdAdvance();
    const started = new Promise<void>((resolve) => {
      fake.onAdvanceStarted(resolve);
    });
    const first = port.advance(scope, 1);
    await started;
    const second = port.advance(scope, 1);
    // Only one advance in flight at a time; the second waits in the adapter queue.
    expect(fake.calls.filter((call) => call.name === 'advance')).toHaveLength(1);
    hold.release();
    const [r1, r2] = await Promise.all([first, second]);
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(fake.maxConcurrent).toBe(1);
    expect(fake.calls.filter((call) => call.name === 'advance')).toHaveLength(2);
    await port.dispose();
  });

  it('dispose releases the lock and the next session uses a fresh client', async () => {
    const lock = new FakeLock('owned');
    let made = 0;
    const disposed: number[] = [];
    const factory = (): M9AdapterClientPort => {
      made += 1;
      const fake = controlledClient();
      const originalDispose = fake.client.dispose.bind(fake.client);
      fake.client.dispose = () => {
        disposed.push(made);
        originalDispose();
      };
      return fake.client;
    };
    const port = createM9UiPort({
      clientFactory: factory,
      catalog: new MemoryCatalog(),
      worldLock: lock,
    });
    const created = await port.createWorld({ engine: 'm9', name: '释放', seed: 'dispose', professionId: null });
    expect(created.ok).toBe(true);
    await port.dispose();
    expect(disposed).toEqual([1]);
    expect(lock.releases).toBe(1);

    const createdAgain = await port.createWorld({ engine: 'm9', name: '新会话', seed: 'dispose-2', professionId: null });
    expect(createdAgain.ok).toBe(true);
    expect(made).toBe(2);
    await port.dispose();
    expect(lock.releases).toBe(2);
  });

  it('maps client failures and invalid read DTO values fail-closed', async () => {
    const fake = controlledClient();
    const port = createM9UiPort({
      client: fake.client,
      catalog: new MemoryCatalog(),
      worldLock: new FakeLock('owned'),
    });
    const created = await port.createWorld({ engine: 'm9', name: '故障映射', seed: 'faults', professionId: null });
    if (!created.ok) throw new Error(created.message);
    const scope = created.value.scope;

    fake.client.advance = async () => ({ ok: false, code: 'TIMEOUT', message: '超时', dataStatus: 'unknown' });
    const advance = await port.advance(scope, 1);
    expect(advance).toMatchObject({ ok: false, code: 'TIMEOUT', dataStatus: 'unknown' });
    expect(advance.ok === false && advance.nextStep.length > 0).toBe(true);

    fake.client.save = async () => ({ ok: false, code: 'SAVE_CONFLICT', message: '冲突', dataStatus: 'unchanged' });
    const save = await port.saveWorld(scope, '标签');
    expect(save).toMatchObject({ ok: false, code: 'SAVE_CONFLICT', dataStatus: 'unchanged' });

    // Invalid DTO value from the worker fails closed instead of leaking bad shape.
    fake.client.read = async (kind, readScope, _payload, context) => ({
      ok: true,
      value: {
        requestId: 'bad',
        kind,
        scope: readScope,
        revision: context.revision,
        value: { bad: true },
      },
    });
    const badRead = await port.readPeople(scope, { page: 0, pageSize: 20 });
    expect(badRead).toMatchObject({ ok: false, code: 'PROTOCOL_ERROR', dataStatus: 'unchanged' });

    // Engine errors from the client map to PortResult failures without throwing.
    fake.client.read = async () => ({ ok: false, code: 'NO_WORLD', message: '未打开世界', dataStatus: 'unchanged' });
    const noWorld = await port.readChronicle(scope, { page: 0, pageSize: 20 });
    expect(noWorld).toMatchObject({ ok: false, code: 'NO_WORLD', dataStatus: 'unchanged' });
    await port.dispose();
  });

  it('delegates catalog entries and preserves worlds when the catalog fails', async () => {
    const fake = controlledClient();
    const catalog = new MemoryCatalog();
    const port = createM9UiPort({
      client: fake.client,
      catalog,
      worldLock: new FakeLock('owned'),
    });
    const created = await port.createWorld({ engine: 'm9', name: '目录', seed: 'catalog', professionId: null });
    if (!created.ok) throw new Error(created.message);
    const scope = created.value.scope;
    const reg = await port.registerCatalogEntry({
      engine: 'm9',
      worldId: scope.worldId,
      branchId: scope.branchId,
      label: '条目一',
      lastOpenedAt: 10,
      lastSavedAt: 5,
    });
    expect(reg.ok).toBe(true);
    const list = await port.listCatalog();
    expect(list.ok && list.value.map((entry) => entry.key)).toEqual([`m9/${scope.worldId}/main`]);
    const removed = await port.removeCatalogEntry(`m9/${scope.worldId}/main`);
    expect(removed.ok).toBe(true);
    expect(await port.listCatalog()).toEqual({ ok: true, value: [] });
    // Removing metadata never touches the world/client.
    expect(fake.calls.some((call) => call.name === 'deleteWorld')).toBe(false);
    expect(fake.calls.filter((call) => call.name === 'create')).toHaveLength(1);

    catalog.failRegister = true;
    const failed = await port.registerCatalogEntry({
      engine: 'm9',
      worldId: scope.worldId,
      branchId: scope.branchId,
      label: '失败条目',
      lastOpenedAt: 20,
      lastSavedAt: 20,
    });
    expect(failed.ok).toBe(false);
    if (failed.ok) throw new Error('expected catalog failure');
    expect(failed.code).toBe('CATALOG_UNAVAILABLE');
    await port.dispose();
  });

  it('rejects invalid import envelopes and legacy bare archives before any native client call', async () => {
    const fake = controlledClient();
    const port = createM9UiPort({
      client: fake.client,
      catalog: new MemoryCatalog(),
      worldLock: new FakeLock('owned'),
    });
    const nativeBare = JSON.stringify({
      format: 'shinobi-chronicles-save',
      formatVersion: 2,
      compression: 'none',
    });
    const preflight = await port.preflightImport(nativeBare);
    expect(preflight.ok).toBe(false);
    const imported = await port.importWorld(nativeBare);
    expect(imported.ok).toBe(false);
    expect(fake.calls.filter((call) => call.name === 'import')).toHaveLength(0);

    const envelope = serializeUiSaveEnvelope({
      engine: 'm9',
      label: '坏字节',
      sourceBranchLabel: '主线',
      payloadBytes: base64ToBytes(bytesToBase64(new TextEncoder().encode('not an archive'))),
    });
    const badNative = await port.preflightImport(envelope);
    expect(badNative.ok).toBe(false);
    if (badNative.ok) throw new Error('expected native validation failure');
    expect(badNative.dataStatus).toBe('unchanged');
    await port.dispose();
  });
});
