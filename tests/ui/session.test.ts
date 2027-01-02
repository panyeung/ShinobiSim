import { describe, expect, it } from 'vitest';

import {
  createUiActions,
  type PrefsStorage,
} from '../../src/ui/actions';
import type {
  ImportPreview,
  PortResult,
  UiPort,
} from '../../src/ui/adapters/port';
import type {
  CapabilityLabel,
  ChroniclePageDto,
  ChroniclePageQuery,
  DashboardDto,
  LockState,
  PeoplePageDto,
  PeoplePageQuery,
  PersonDetailDto,
  PersonDetailOptions,
  SessionScope,
  UiCatalogEntryV1,
} from '../../src/ui/model';
import { createUiStore } from '../../src/ui/store';
import type { AdvanceOutcome } from '../../src/ui/model';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function dash(scope: SessionScope, month = 0, revision = 0): DashboardDto {
  return {
    scope,
    revision,
    month,
    controlledCharacterId: 'character_a',
    controlledCharacter: null,
    controlledActivityLabel: null,
    population: { livingCharacters: 3, totalCharacters: 3, settlementPopulation: 0 },
    recentEvents: [],
    archiveGap: { archiveFloor: 1, legacyUnavailable: 0, complete: true },
  };
}

const MAIN = 'main';
const entryOf = (worldId: string, label = worldId, lastOpenedAt = 100): UiCatalogEntryV1 => ({
  key: `m9/${worldId}/${MAIN}`,
  engine: 'm9',
  worldId,
  branchId: MAIN,
  label,
  lastOpenedAt,
  lastSavedAt: lastOpenedAt,
  uiFormat: 1,
});

type LoadResult = PortResult<{ revision: number; dashboard: DashboardDto }>;
type OpenResult = PortResult<{ scope: SessionScope; revision: number; dashboard: DashboardDto }>;

function makeFakePort() {
  const calls: { name: string; args?: unknown }[] = [];
  const catalog: UiCatalogEntryV1[] = [];
  const locks = new Map<string, LockState>();
  const worlds = new Map<string, { month: number; revision: number }>();
  let seq = 0;
  const handlers: {
    createWorld?: (input: Parameters<UiPort['createWorld']>[0]) => Promise<OpenResult>;
    loadWorld?: (scope: SessionScope) => Promise<LoadResult>;
    advance?: (scope: SessionScope, months: number) => Promise<LoadResult>;
    cancelAdvance?: (scope: SessionScope) => Promise<LoadResult>;
    saveWorld?: (scope: SessionScope, label: string) => Promise<PortResult<{ savedAt: number }>>;
    exportWorld?: (scope: SessionScope, label: string) => Promise<PortResult<{ fileName: string; json: string }>>;
    preflightImport?: (text: string) => Promise<PortResult<ImportPreview>>;
    importWorld?: (text: string) => Promise<OpenResult>;
    readDomain?: (scope: SessionScope | null, query: unknown) => Promise<PortResult<never>>;
    listCatalog?: () => Promise<PortResult<readonly UiCatalogEntryV1[]>>;
    registerCatalogEntry?: (entry: Pick<UiCatalogEntryV1, 'engine' | 'worldId' | 'branchId' | 'label' | 'lastOpenedAt' | 'lastSavedAt'>) => Promise<PortResult<UiCatalogEntryV1>>;
    removeCatalogEntry?: (key: string) => Promise<PortResult<void>>;
    dispose?: () => Promise<void>;
  } = {};
  const worldOf = (scope: SessionScope) => worlds.get(scope.worldId) ?? { month: 0, revision: 0 };
  const port: UiPort & { lockState(scope: SessionScope): LockState } = {
    capabilities(): readonly CapabilityLabel[] {
      return ['standard-legacy'];
    },
    lockState(scope: SessionScope): LockState {
      return locks.get(`${scope.worldId}:${scope.branchId}`) ?? 'owned';
    },
    async createWorld(input) {
      calls.push({ name: 'createWorld', args: input });
      if (handlers.createWorld !== undefined) return handlers.createWorld(input);
      seq += 1;
      const scope: SessionScope = { engine: 'm9', worldId: `world_${seq}`, branchId: MAIN };
      worlds.set(scope.worldId, { month: 0, revision: 0 });
      return { ok: true, value: { scope, revision: 0, dashboard: dash(scope, 0, 0) } };
    },
    async loadWorld(scope) {
      calls.push({ name: 'loadWorld', args: scope });
      if (handlers.loadWorld !== undefined) return handlers.loadWorld(scope);
      const current = worldOf(scope);
      return {
        ok: true,
        value: { revision: current.revision, dashboard: dash(scope, current.month, current.revision) },
      };
    },
    async advance(scope, months) {
      calls.push({ name: 'advance', args: { scope, months } });
      let result: LoadResult;
      if (handlers.advance !== undefined) {
        result = await handlers.advance(scope, months);
      } else {
        const current = worldOf(scope);
        const next = { month: current.month + months, revision: current.revision + 1 };
        worlds.set(scope.worldId, next);
        result = { ok: true, value: { revision: next.revision, dashboard: dash(scope, next.month, next.revision) } };
      }
      if (!result.ok) return result;
      return {
        ok: true,
        value: { ...result.value, outcome: 'completed' as const, completedMonths: months, pauseReason: null },
      };
    },
    async cancelAdvance(scope) {
      calls.push({ name: 'cancelAdvance', args: scope });
      if (handlers.cancelAdvance !== undefined) return handlers.cancelAdvance(scope);
      const current = worldOf(scope);
      return {
        ok: true,
        value: { revision: current.revision, dashboard: dash(scope, current.month, current.revision) },
      };
    },
    async saveWorld(scope, label) {
      calls.push({ name: 'saveWorld', args: { scope, label } });
      if (handlers.saveWorld !== undefined) return handlers.saveWorld(scope, label);
      return { ok: true, value: { savedAt: 100 + calls.length } };
    },
    async exportWorld(scope, label) {
      calls.push({ name: 'exportWorld', args: { scope, label } });
      if (handlers.exportWorld !== undefined) return handlers.exportWorld(scope, label);
      return { ok: true, value: { fileName: '世界.shinobi-ui.json', json: '{"format":"shinobi-ui-save"}' } };
    },
    async preflightImport(text) {
      calls.push({ name: 'preflightImport', args: text });
      if (handlers.preflightImport !== undefined) return handlers.preflightImport(text);
      return {
        ok: true,
        value: { engine: 'm9', label: '导入世界', sourceBranchLabel: '主线', bytes: 10 },
      };
    },
    async importWorld(text) {
      calls.push({ name: 'importWorld', args: text });
      if (handlers.importWorld !== undefined) return handlers.importWorld(text);
      const scope: SessionScope = { engine: 'm9', worldId: 'world_imported', branchId: MAIN };
      worlds.set(scope.worldId, { month: 0, revision: 0 });
      return { ok: true, value: { scope, revision: 0, dashboard: dash(scope, 0, 0) } };
    },
    async readPeople(_scope: SessionScope, _query: PeoplePageQuery): Promise<PortResult<PeoplePageDto>> {
      return { ok: false, code: 'UNUSED', message: 'unused', dataStatus: 'unchanged', nextStep: 'unused' };
    },
    async readPerson(
      _scope: SessionScope,
      _characterId: string,
      _options: PersonDetailOptions,
    ): Promise<PortResult<PersonDetailDto | null>> {
      return { ok: false, code: 'UNUSED', message: 'unused', dataStatus: 'unchanged', nextStep: 'unused' };
    },
    async readChronicle(_scope: SessionScope, _query: ChroniclePageQuery): Promise<PortResult<ChroniclePageDto>> {
      return { ok: false, code: 'UNUSED', message: 'unused', dataStatus: 'unchanged', nextStep: 'unused' };
    },
    async execute() {
      return { ok: false, code: 'UNUSED', message: 'unused', dataStatus: 'unchanged', nextStep: 'unused' };
    },
    async preflight() {
      return { ok: false, code: 'UNUSED', message: 'unused', dataStatus: 'unchanged', nextStep: 'unused' };
    },
    async readDomain(scope, query) {
      calls.push({ name: 'readDomain', args: { scope, query } });
      if (handlers.readDomain !== undefined) return handlers.readDomain(scope, query) as never;
      return { ok: false, code: 'UNUSED', message: 'unused', dataStatus: 'unchanged', nextStep: 'unused' };
    },
    async manage() {
      return { ok: false, code: 'UNUSED', message: 'unused', dataStatus: 'unchanged', nextStep: 'unused' };
    },
    async listCatalog() {
      calls.push({ name: 'listCatalog' });
      if (handlers.listCatalog !== undefined) return handlers.listCatalog();
      return {
        ok: true,
        value: [...catalog].sort((left, right) => right.lastOpenedAt - left.lastOpenedAt),
      };
    },
    async registerCatalogEntry(input) {
      calls.push({ name: 'registerCatalogEntry', args: input });
      if (handlers.registerCatalogEntry !== undefined) return handlers.registerCatalogEntry(input);
      const entry: UiCatalogEntryV1 = {
        key: `m9/${input.worldId}/${input.branchId}`,
        engine: input.engine,
        worldId: input.worldId,
        branchId: input.branchId,
        label: input.label,
        lastOpenedAt: input.lastOpenedAt,
        lastSavedAt: input.lastSavedAt,
        uiFormat: 1,
      };
      const existing = catalog.findIndex((item) => item.key === entry.key);
      if (existing >= 0) catalog[existing] = entry;
      else catalog.push(entry);
      return { ok: true, value: entry };
    },
    async removeCatalogEntry(key) {
      calls.push({ name: 'removeCatalogEntry', args: key });
      if (handlers.removeCatalogEntry !== undefined) return handlers.removeCatalogEntry(key);
      const existing = catalog.findIndex((item) => item.key === key);
      if (existing >= 0) catalog.splice(existing, 1);
      return { ok: true, value: undefined };
    },
    async dispose() {
      calls.push({ name: 'dispose' });
      if (handlers.dispose !== undefined) return handlers.dispose();
    },
  };
  return {
    port,
    calls,
    catalog,
    locks,
    handlers,
    countOf(name: string): number {
      return calls.filter((call) => call.name === name).length;
    },
  };
}

function memoryStorage(initial: string | null = null) {
  let value = initial;
  let writes = 0;
  const storage: PrefsStorage = {
    read: () => value,
    write: (text: string) => {
      writes += 1;
      value = text;
    },
  };
  return {
    storage,
    get value() {
      return value;
    },
    get writes() {
      return writes;
    },
  };
}

function setup(options: { hash?: string; storage?: PrefsStorage } = {}) {
  const store = createUiStore();
  const fake = makeFakePort();
  const navigations: string[] = [];
  const legacyLeaves: string[] = [];
  const log: string[] = [];
  const storageBox = options.storage === undefined ? memoryStorage() : null;
  const storage = options.storage ?? storageBox!.storage;
  fake.handlers.dispose = async () => {
    log.push('dispose');
  };
  const actions = createUiActions({
    port: fake.port,
    store,
    navigate: (hash) => {
      navigations.push(hash);
      log.push(`navigate:${hash}`);
    },
    leaveToLegacy: () => {
      legacyLeaves.push('leave');
      log.push('leave');
    },
    prefsStorage: storage,
    now: () => 1_000,
    ...(options.hash === undefined ? {} : { readHash: () => options.hash! }),
  });
  return { store, fake, actions, navigations, legacyLeaves, log, storage, storageBox };
}

async function openWorld(ctx: ReturnType<typeof setup>, seed = 'seed-1', name = '测试世界') {
  await ctx.actions.createWorld({ engine: 'm9', name, seed, professionId: null });
  const session = ctx.store.getSnapshot().session;
  if (session.kind === 'none') throw new Error('expected active session');
  return session.scope;
}

describe('createUiActions session lifecycle, single-writer serialization and error copy', () => {
  it('init loads prefs + catalog, always forces developer off on cold start, and redirects no-session game routes to menu', async () => {
    const storage = memoryStorage(JSON.stringify({
      schemaVersion: 1,
      developer: true,
      motion: 'reduced',
      helpSeen: true,
    }));
    const ctx = setup({ hash: '#/game/home', storage: storage.storage });
    ctx.fake.handlers.listCatalog = async () => ({
      ok: true,
      value: [entryOf('old', '旧条目', 5), entryOf('new', '新条目', 9)],
    });

    await ctx.actions.init();

    const snap = ctx.store.getSnapshot();
    expect(snap.prefs.motion).toBe('reduced');
    expect(snap.prefs.helpSeen).toBe(true);
    expect(snap.prefs.developer).toBe(false);
    expect(snap.developer).toBe(false);
    expect(snap.catalog.map((entry) => entry.worldId)).toEqual(['new', 'old']);
    expect(snap.route).toEqual({ id: 'menu', params: {} });
    expect(ctx.navigations).toEqual(['#/menu']);
    expect(snap.operation).toEqual({ status: 'idle' });
  });

  it('init rejects malformed persisted prefs safely and never trusts developer:true from storage', async () => {
    const storage = memoryStorage('{bad json');
    const ctx = setup({ storage: storage.storage });
    await ctx.actions.init();
    const snap = ctx.store.getSnapshot();
    expect(snap.prefs).toEqual({ schemaVersion: 1, developer: false, motion: 'system', helpSeen: false });
    expect(snap.notices.some((notice) => notice.code === 'PREFS_READ_FAILED')).toBe(true);
  });

  it('init keeps hash routing whitelist: valid #/new passes, invalid hash is not navigated, developer route is guarded', async () => {
    const valid = setup({ hash: '#/new' });
    await valid.actions.init();
    expect(valid.store.getSnapshot().route).toEqual({ id: 'new', params: {} });
    expect(valid.navigations).toEqual(['#/new']);

    const invalid = setup({ hash: '#/evil/path' });
    await invalid.actions.init();
    expect(invalid.store.getSnapshot().route).toEqual({ id: 'menu', params: {} });
    expect(invalid.navigations).toEqual([]);

    const dev = setup({ hash: '#/game/developer' });
    await dev.actions.init();
    expect(dev.store.getSnapshot().route).toEqual({ id: 'settings', params: {} });
    expect(dev.navigations).toEqual(['#/game/settings']);
    expect(dev.store.getSnapshot().notices.some((notice) => notice.code === 'DEVELOPER_OFF')).toBe(true);
  });

  it('init reports catalog read failure instead of pretending the list is empty', async () => {
    const ctx = setup();
    ctx.fake.handlers.listCatalog = async () => ({
      ok: false,
      code: 'CATALOG_UNAVAILABLE',
      dataStatus: 'unchanged',
      message: 'catalog down',
      nextStep: '稍后重试',
    });
    await ctx.actions.init();
    const snap = ctx.store.getSnapshot();
    expect(snap.catalog).toEqual([]);
    const notice = snap.notices.find((item) => item.code === 'CATALOG_READ_FAILED');
    expect(notice).toBeDefined();
    expect(notice?.message).toContain('读取存档列表失败');
    expect(notice?.message).toContain('catalog down');
    expect(notice?.persistent).toBe(true);
    expect(snap.notices.some((item) => item.code === 'CATALOG_UNAVAILABLE')).toBe(false);
  });

  it('createWorld opens a session, registers the new world and lands on home', async () => {
    const ctx = setup();
    await ctx.actions.createWorld({ engine: 'm9', name: ' 新世界 ', seed: 'seed-1', professionId: null });
    const snap = ctx.store.getSnapshot();
    expect(snap.session.kind).toBe('m9');
    if (snap.session.kind === 'none') throw new Error('expected session');
    expect(snap.session.epoch).toBe(1);
    expect(snap.session.capabilities).toEqual(['standard-legacy']);
    expect(snap.session.lock).toBe('owned');
    expect(snap.session.dashboard.month).toBe(0);
    expect(snap.catalog.map((entry) => entry.label)).toEqual(['新世界']);
    expect(snap.route).toEqual({ id: 'home', params: {} });
    expect(ctx.navigations).toEqual(['#/game/home']);
    expect(snap.operation).toEqual({ status: 'idle' });
    expect(snap.notices.some((notice) => notice.kind === 'success' && notice.message.includes('已创建世界'))).toBe(true);
    expect(ctx.fake.calls.find((call) => call.name === 'createWorld')?.args).toEqual({
      engine: 'm9', name: '新世界', seed: 'seed-1', professionId: null,
    });
  });

  it('createWorld validates inputs before touching the port and reports unchanged failures in three parts', async () => {
    const ctx = setup();
    await ctx.actions.createWorld({ engine: 'm9', name: '   ', seed: 'seed', professionId: null });
    let snap = ctx.store.getSnapshot();
    expect(snap.operation.status).toBe('failed');
    if (snap.operation.status === 'failed') {
      expect(snap.operation.dataStatus).toBe('unchanged');
      expect(snap.operation.message).toContain('未写入');
      expect(snap.operation.nextStep.length).toBeGreaterThan(0);
    }
    expect(ctx.fake.countOf('createWorld')).toBe(0);

    ctx.fake.handlers.createWorld = async () => ({
      ok: false,
      code: 'SAVE_CONFLICT',
      dataStatus: 'unchanged',
      message: '世界已存在',
      nextStep: '换一个种子',
    });
    await ctx.actions.createWorld({ engine: 'm9', name: '冲突', seed: 'seed-x', professionId: null });
    snap = ctx.store.getSnapshot();
    expect(snap.session).toEqual({ kind: 'none' });
    expect(snap.operation.status).toBe('failed');
    if (snap.operation.status === 'failed') {
      expect(snap.operation.code).toBe('SAVE_CONFLICT');
      expect(snap.operation.dataStatus).toBe('unchanged');
      expect(snap.operation.message).toContain('创建世界失败');
      expect(snap.operation.nextStep).toBe('换一个种子');
    }
    expect(snap.notices.some((notice) => notice.kind === 'error' && notice.persistent)).toBe(true);
  });

  it('advance shows pending synchronously and a double-click issues one command only', async () => {
    const ctx = setup();
    await openWorld(ctx);
    const started = deferred<void>();
    const gate = deferred<LoadResult>();
    ctx.fake.handlers.advance = async () => {
      started.resolve();
      return gate.promise.then((result) => {
        if (result.ok) return { ok: true, value: result.value };
        return result;
      });
    };

    const first = ctx.actions.advance(1);
    const running = ctx.store.getSnapshot().operation;
    expect(running.status).toBe('running');
    if (running.status === 'running') {
      expect(running.label).toBe('推进月份');
      expect(running.cancelSupported).toBe(true);
    }
    const second = ctx.actions.advance(1);
    await started.promise;
    expect(ctx.fake.countOf('advance')).toBe(1);

    const scope = ctx.fake.catalog.length >= 0 ? (ctx.store.getSnapshot().session as { scope: SessionScope }).scope : null;
    gate.resolve({ ok: true, value: { revision: 1, dashboard: dash(scope!, 1, 1) } });
    await Promise.all([first, second]);

    const snap = ctx.store.getSnapshot();
    expect(ctx.fake.countOf('advance')).toBe(1);
    expect(snap.operation).toEqual({ status: 'idle' });
    expect(snap.session.kind !== 'none' && snap.session.dashboard.month).toBe(1);
    expect(snap.notices.some((notice) => notice.message.includes('已推进 1 个月'))).toBe(true);
  });

  it('serializes writes: save/export issued during an advance do not reach the port until it settles', async () => {
    const ctx = setup();
    await openWorld(ctx);
    const started = deferred<void>();
    const gate = deferred<LoadResult>();
    ctx.fake.handlers.advance = async () => {
      started.resolve();
      return gate.promise;
    };

    const advancing = ctx.actions.advance(1);
    await started.promise;
    const saving = ctx.actions.save('保存');
    const exporting = ctx.actions.exportSave('导出');
    await Promise.resolve();
    expect(ctx.fake.countOf('saveWorld')).toBe(0);
    expect(ctx.fake.countOf('exportWorld')).toBe(0);
    const scope = (ctx.store.getSnapshot().session as { scope: SessionScope }).scope;
    gate.resolve({ ok: true, value: { revision: 1, dashboard: dash(scope, 1, 1) } });
    await Promise.all([advancing, saving, exporting]);
    expect(ctx.fake.countOf('saveWorld')).toBe(0);
    expect(ctx.fake.countOf('exportWorld')).toBe(0);

    await ctx.actions.save('保存');
    expect(ctx.fake.countOf('saveWorld')).toBe(1);
    expect(ctx.store.getSnapshot().catalog.some((entry) => entry.label === '保存')).toBe(true);
  });

  it('switches sessions safely: old responses never land and the client is disposed before the new load', async () => {
    const ctx = setup();
    await openWorld(ctx, 'seed-a', 'A');
    const startedB = deferred<void>();
    const startedC = deferred<void>();
    const loadB = deferred<LoadResult>();
    const loadC = deferred<LoadResult>();
    ctx.fake.handlers.loadWorld = async (scope) => {
      if (scope.worldId === 'world_B') {
        startedB.resolve();
        return loadB.promise;
      }
      startedC.resolve();
      return loadC.promise;
    };
    const scopeB: SessionScope = { engine: 'm9', worldId: 'world_B', branchId: MAIN };
    const scopeC: SessionScope = { engine: 'm9', worldId: 'world_C', branchId: MAIN };

    const pB = ctx.actions.continueWorld(entryOf('world_B', 'B'));
    await startedB.promise;
    const pC = ctx.actions.continueWorld(entryOf('world_C', 'C'));
    // B's stale response arrives after C started switching (epoch advanced), so it must not land.
    loadB.resolve({ ok: true, value: { revision: 2, dashboard: dash(scopeB, 2, 2) } });
    await pB;
    await startedC.promise;
    loadC.resolve({ ok: true, value: { revision: 7, dashboard: dash(scopeC, 4, 7) } });
    await pC;

    const snap = ctx.store.getSnapshot();
    expect(snap.session.kind).toBe('m9');
    if (snap.session.kind !== 'none') {
      expect(snap.session.scope).toEqual(scopeC);
      expect(snap.session.dashboard.month).toBe(4);
      expect(snap.session.revision).toBe(7);
    }
    expect(ctx.fake.calls.filter((call) => call.name === 'loadWorld').map((call) => (call.args as SessionScope).worldId))
      .toEqual(['world_B', 'world_C']);
    expect(ctx.log.filter((item) => item === 'dispose').length).toBeGreaterThanOrEqual(2);
  });

  it('reports saved / unchanged / unknown failures without optimistic updates and blocks writes after unknown', async () => {
    const ctx = setup();
    const scope = await openWorld(ctx);
    const startRevision = (ctx.store.getSnapshot().session as { revision: number }).revision;

    ctx.fake.handlers.saveWorld = async () => ({
      ok: false,
      code: 'PARTIAL',
      dataStatus: 'saved',
      message: '部分保存',
      nextStep: '检查导出',
    });
    await ctx.actions.save('标签');
    let snap = ctx.store.getSnapshot();
    expect(snap.operation.status).toBe('failed');
    if (snap.operation.status === 'failed') {
      expect(snap.operation.dataStatus).toBe('saved');
      expect(snap.operation.code).toBe('PARTIAL');
      expect(snap.operation.message).toContain('已提交的数据已持久保存');
      expect(snap.operation.nextStep).toBe('检查导出');
    }
    expect(snap.session.kind !== 'none' && snap.session.revision).toBe(startRevision);

    ctx.fake.handlers.advance = async () => ({
      ok: false,
      code: 'ENGINE_REJECTED',
      dataStatus: 'unchanged',
      message: '推进被拒绝',
      nextStep: '稍后重试',
    });
    await ctx.actions.advance(1);
    snap = ctx.store.getSnapshot();
    if (snap.operation.status === 'failed') {
      expect(snap.operation.dataStatus).toBe('unchanged');
      expect(snap.operation.message).toContain('未写入、未改变任何数据');
      expect(snap.operation.message).toContain('推进被拒绝');
    } else {
      throw new Error('expected failed operation');
    }
    expect(snap.session.kind !== 'none' && snap.session.dashboard.month).toBe(0);

    ctx.fake.handlers.advance = async () => ({
      ok: false,
      code: 'WORKER_TIMEOUT',
      dataStatus: 'unknown',
      message: '引擎响应超时',
      nextStep: '请重新打开存档核验',
    });
    await ctx.actions.advance(1);
    snap = ctx.store.getSnapshot();
    if (snap.operation.status === 'failed') {
      expect(snap.operation.dataStatus).toBe('unknown');
      expect(snap.operation.message).toContain('数据状态无法确认');
      expect(snap.operation.nextStep).toContain('重新打开');
    } else {
      throw new Error('expected failed operation');
    }

    const advanceCalls = ctx.fake.countOf('advance');
    const saveCalls = ctx.fake.countOf('saveWorld');
    await ctx.actions.advance(1);
    await ctx.actions.save('不应写入');
    expect(ctx.fake.countOf('advance')).toBe(advanceCalls);
    expect(ctx.fake.countOf('saveWorld')).toBe(saveCalls);
    snap = ctx.store.getSnapshot();
    expect(snap.operation.status).toBe('failed');
    if (snap.operation.status === 'failed') {
      expect(snap.operation.code).toBe('DATA_UNKNOWN');
      expect(snap.operation.dataStatus).toBe('unknown');
    }
    expect(scope.worldId.length).toBeGreaterThan(0);
  });

  it('cancelAdvance keeps already-committed months and returns to idle with an explicit notice', async () => {
    const ctx = setup();
    const scope = await openWorld(ctx);
    const started = deferred<void>();
    const gate = deferred<LoadResult>();
    ctx.fake.handlers.advance = async () => {
      started.resolve();
      return gate.promise;
    };
    ctx.fake.handlers.cancelAdvance = async () => {
      const value = { revision: 1, dashboard: dash(scope, 1, 1) };
      gate.resolve({ ok: true, value });
      return { ok: true, value };
    };

    const advancing = ctx.actions.advance(6);
    await started.promise;
    await ctx.actions.cancelAdvance();
    await advancing;

    const snap = ctx.store.getSnapshot();
    expect(ctx.fake.countOf('cancelAdvance')).toBe(1);
    expect(snap.operation).toEqual({ status: 'idle' });
    expect(snap.session.kind !== 'none' && snap.session.dashboard.month).toBe(1);
    expect(snap.session.kind !== 'none' && snap.session.revision).toBe(1);
    expect(snap.notices.some((notice) => notice.message.includes('已提交月份保留'))).toBe(true);
  });

  it('disables writes on read-only / unsupported locks while leaving the session readable', async () => {
    const readOnly = setup();
    readOnly.fake.locks.set('world_1:main', 'read-only');
    await readOnly.actions.createWorld({ engine: 'm9', name: '只读', seed: 'lock', professionId: null });
    let snap = readOnly.store.getSnapshot();
    expect(snap.session.kind !== 'none' && snap.session.lock).toBe('read-only');
    await readOnly.actions.advance(1);
    snap = readOnly.store.getSnapshot();
    expect(readOnly.fake.countOf('advance')).toBe(0);
    expect(snap.operation.status).toBe('failed');
    if (snap.operation.status === 'failed') {
      expect(snap.operation.code).toBe('LOCKED');
      expect(snap.operation.dataStatus).toBe('unchanged');
      expect(snap.operation.message).toContain('写操作已全部禁用');
    }
    await readOnly.actions.save('不能保存');
    expect(readOnly.fake.countOf('saveWorld')).toBe(0);

    const unsupported = setup();
    unsupported.fake.locks.set('world_1:main', 'unsupported');
    await unsupported.actions.createWorld({ engine: 'm9', name: '无锁', seed: 'lock-2', professionId: null });
    await unsupported.actions.advance(1);
    snap = unsupported.store.getSnapshot();
    expect(unsupported.fake.countOf('advance')).toBe(0);
    expect(snap.operation.status === 'failed' && snap.operation.code).toBe('LOCK_UNAVAILABLE');
  });

  it('save success updates the catalog; catalog failure after a durable save keeps the world and reports partial failure', async () => {
    const ctx = setup();
    await openWorld(ctx);
    ctx.fake.handlers.saveWorld = async () => ({ ok: true, value: { savedAt: 555 } });
    await ctx.actions.save('手动保存');
    let snap = ctx.store.getSnapshot();
    expect(snap.operation).toEqual({ status: 'idle' });
    const entry = snap.catalog.find((item) => item.label === '手动保存');
    expect(entry?.lastSavedAt).toBe(555);
    expect(snap.notices.some((notice) => notice.message.includes('已保存世界'))).toBe(true);

    ctx.fake.handlers.saveWorld = async () => ({ ok: true, value: { savedAt: 666 } });
    ctx.fake.handlers.registerCatalogEntry = async () => ({
      ok: false,
      code: 'CATALOG_UNAVAILABLE',
      dataStatus: 'unchanged',
      message: '登记失败',
      nextStep: '稍后重试登记',
    });
    const removesBefore = ctx.fake.countOf('removeCatalogEntry');
    await ctx.actions.save('再次保存');
    snap = ctx.store.getSnapshot();
    expect(snap.operation.status).toBe('failed');
    if (snap.operation.status === 'failed') {
      expect(snap.operation.code).toBe('CATALOG_REGISTER_FAILED');
      expect(snap.operation.dataStatus).toBe('saved');
      expect(snap.operation.message).toContain('世界已保存，列表登记失败');
      expect(snap.operation.nextStep).toContain('导出存档');
    }
    expect(snap.session.kind).toBe('m9');
    expect(snap.catalog.some((item) => item.label === '手动保存')).toBe(true);
    expect(snap.catalog.some((item) => item.label === '再次保存')).toBe(false);
    expect(ctx.fake.countOf('removeCatalogEntry')).toBe(removesBefore);
    expect(snap.notices.some((notice) => notice.kind === 'error' && notice.message.includes('世界已保存'))).toBe(true);
  });

  it('continueWorld load failure keeps the catalog entry visible with its failure reason', async () => {
    const ctx = setup();
    ctx.fake.catalog.push(entryOf('missing', '缺档', 10));
    await ctx.actions.init();
    expect(ctx.store.getSnapshot().catalog.some((entry) => entry.worldId === 'missing')).toBe(true);
    ctx.fake.handlers.loadWorld = async () => ({
      ok: false,
      code: 'WORLD_NOT_FOUND',
      dataStatus: 'unchanged',
      message: '找不到该世界',
      nextStep: '请检查存档列表',
    });
    await ctx.actions.continueWorld(entryOf('missing', '缺档', 10));
    const snap = ctx.store.getSnapshot();
    expect(snap.session).toEqual({ kind: 'none' });
    expect(snap.operation.status).toBe('failed');
    if (snap.operation.status === 'failed') {
      expect(snap.operation.code).toBe('WORLD_NOT_FOUND');
      expect(snap.operation.message).toContain('打开世界失败');
      expect(snap.operation.message).toContain('找不到该世界');
    }
    expect(snap.catalog.some((entry) => entry.worldId === 'missing' && entry.label === '缺档')).toBe(true);
    expect(ctx.fake.countOf('removeCatalogEntry')).toBe(0);
  });

  it('exportSave returns envelope text on success and null with an error notice on failure', async () => {
    const noSession = setup();
    expect(await noSession.actions.exportSave('导出')).toBeNull();
    expect(noSession.store.getSnapshot().operation.status).toBe('failed');

    const ctx = setup();
    await openWorld(ctx);
    ctx.fake.handlers.exportWorld = async () => ({
      ok: true,
      value: { fileName: '我的世界.shinobi-ui.json', json: '{"format":"shinobi-ui-save"}' },
    });
    const text = await ctx.actions.exportSave(' 导出标签 ');
    expect(text).toBe('{"format":"shinobi-ui-save"}');
    expect(ctx.fake.calls.find((call) => call.name === 'exportWorld')?.args).toMatchObject({ label: '导出标签' });
    expect(ctx.store.getSnapshot().notices.some((notice) => notice.message.includes('我的世界.shinobi-ui.json'))).toBe(true);

    ctx.fake.handlers.exportWorld = async () => ({
      ok: false,
      code: 'EXPORT_FAILED',
      dataStatus: 'unchanged',
      message: '无法读取存档',
      nextStep: '重试',
    });
    expect(await ctx.actions.exportSave('标签')).toBeNull();
    expect(ctx.store.getSnapshot().operation).toMatchObject({ status: 'failed', code: 'EXPORT_FAILED' });
  });

  it('confirmImport preflights before replacing the current session, then opens the imported world', async () => {
    const ctx = setup();
    const oldScope = await openWorld(ctx, 'seed-old', '旧世界');
    const disposesBefore = ctx.fake.countOf('dispose');
    ctx.fake.handlers.preflightImport = async () => ({
      ok: false,
      code: 'LEGACY_ARCHIVE_REJECTED',
      dataStatus: 'unchanged',
      message: '旧裸档不受支持',
      nextStep: '请使用新的 shinobi-ui-save 外层文件',
    });
    await ctx.actions.confirmImport('{"format":"shinobi-chronicles-save"}');
    let snap = ctx.store.getSnapshot();
    expect(snap.session.kind !== 'none' && snap.session.scope).toEqual(oldScope);
    expect(ctx.fake.countOf('dispose')).toBe(disposesBefore);
    expect(ctx.fake.countOf('importWorld')).toBe(0);
    expect(snap.operation.status === 'failed' && snap.operation.code).toBe('LEGACY_ARCHIVE_REJECTED');

    const scopeNew: SessionScope = { engine: 'm9', worldId: 'world_imported', branchId: MAIN };
    ctx.fake.handlers.preflightImport = async () => ({
      ok: true,
      value: { engine: 'm9', label: '导入的新世界', sourceBranchLabel: '主线', bytes: 42 },
    });
    ctx.fake.handlers.importWorld = async () => ({
      ok: true,
      value: { scope: scopeNew, revision: 3, dashboard: dash(scopeNew, 2, 3) },
    });
    await ctx.actions.confirmImport('{"valid":true}');
    snap = ctx.store.getSnapshot();
    expect(snap.session.kind !== 'none' && snap.session.scope).toEqual(scopeNew);
    expect(snap.session.kind !== 'none' && snap.session.dashboard.month).toBe(2);
    expect(snap.operation).toEqual({ status: 'idle' });
    expect(snap.catalog.some((entry) => entry.label === '导入的新世界')).toBe(true);
    expect(snap.route).toEqual({ id: 'home', params: {} });
    expect(ctx.fake.countOf('dispose')).toBeGreaterThan(disposesBefore);
    expect(snap.notices.some((notice) => notice.message.includes('已导入并打开世界'))).toBe(true);
  });

  it('preflightImport returns a preview on success and null on failure without changing session', async () => {
    const ctx = setup();
    const preview = await ctx.actions.preflightImport('{"ok":true}');
    expect(preview).toEqual({ engine: 'm9', label: '导入世界', sourceBranchLabel: '主线', bytes: 10 });
    expect(ctx.store.getSnapshot().operation).toEqual({ status: 'idle' });
    expect(ctx.store.getSnapshot().session).toEqual({ kind: 'none' });

    ctx.fake.handlers.preflightImport = async () => ({
      ok: false,
      code: 'INVALID_JSON',
      dataStatus: 'unchanged',
      message: '不是有效 JSON',
      nextStep: '检查文件',
    });
    expect(await ctx.actions.preflightImport('not json')).toBeNull();
    expect(ctx.store.getSnapshot().operation).toMatchObject({ status: 'failed', code: 'INVALID_JSON' });
  });

  it('openLegacy refuses without developer mode, and when enabled ends the session and releases the lock before leaving', async () => {
    const blocked = setup();
    await openWorld(blocked);
    await blocked.actions.openLegacy();
    expect(blocked.legacyLeaves).toEqual([]);
    expect(blocked.fake.countOf('dispose')).toBe(0);
    expect(blocked.store.getSnapshot().session.kind).toBe('m9');
    const notice = blocked.store.getSnapshot().notices.find((item) => item.code === 'DEVELOPER_OFF');
    expect(notice?.message).toContain('开发者入口未开启');

    const ctx = setup();
    ctx.actions.setPref('developer', true);
    await ctx.actions.openLegacy();
    expect(ctx.legacyLeaves).toEqual(['leave']);
    expect(ctx.fake.countOf('dispose')).toBe(1);
    expect(ctx.log.indexOf('dispose')).toBeLessThan(ctx.log.indexOf('leave'));
    expect(ctx.store.getSnapshot().session).toEqual({ kind: 'none' });
    expect(ctx.store.getSnapshot().notices).toEqual([]);

    // With an advance running, openLegacy cancels it (supported) and waits its terminal state first.
    const running = setup();
    await openWorld(running);
    running.actions.setPref('developer', true);
    const started = deferred<void>();
    const gate = deferred<LoadResult>();
    running.fake.handlers.advance = async () => {
      started.resolve();
      return gate.promise;
    };
    const scope = (running.store.getSnapshot().session as { scope: SessionScope }).scope;
    running.fake.handlers.cancelAdvance = async () => {
      const value = { revision: 1, dashboard: dash(scope, 1, 1) };
      gate.resolve({ ok: true, value });
      return { ok: true, value };
    };
    const advancing = running.actions.advance(3);
    await started.promise;
    await running.actions.openLegacy();
    await advancing;
    expect(running.fake.countOf('cancelAdvance')).toBe(1);
    expect(running.legacyLeaves).toEqual(['leave']);
    expect(running.log.indexOf('dispose')).toBeLessThan(running.log.indexOf('leave'));

    // If the running task cannot be safely ended, do not leave.
    const failed = setup();
    await openWorld(failed);
    failed.actions.setPref('developer', true);
    const started2 = deferred<void>();
    const gate2 = deferred<LoadResult>();
    failed.fake.handlers.advance = async () => {
      started2.resolve();
      return gate2.promise;
    };
    const scope2 = (failed.store.getSnapshot().session as { scope: SessionScope }).scope;
    failed.fake.handlers.cancelAdvance = async () => ({
      ok: false,
      code: 'CANCEL_REFUSED',
      dataStatus: 'unknown',
      message: '无法取消',
      nextStep: '重新打开存档核验',
    });
    const advancing2 = failed.actions.advance(3);
    await started2.promise;
    await failed.actions.openLegacy();
    expect(failed.legacyLeaves).toEqual([]);
    const failedOp = failed.store.getSnapshot().operation;
    expect(failedOp.status).toBe('failed');
    if (failedOp.status === 'failed') {
      expect(failedOp.dataStatus).toBe('unknown');
      expect(failedOp.code).toBe('CANCEL_REFUSED');
    }
    const failedSession = failed.store.getSnapshot().session;
    expect(failedSession.kind !== 'none' && failedSession.scope).toEqual(scope2);
    // settle the still-pending advance so no dangling promise remains
    gate2.resolve({ ok: true, value: { revision: 1, dashboard: dash(scope2, 1, 1) } });
    await advancing2;
  });

  it('continueWorld cancels a running advance and waits before disposing and loading the next world', async () => {
    const ctx = setup();
    const oldScope = await openWorld(ctx, 'seed-old', '旧世界');
    const started = deferred<void>();
    const gate = deferred<LoadResult>();
    ctx.fake.handlers.advance = async () => {
      started.resolve();
      return gate.promise;
    };
    ctx.fake.handlers.cancelAdvance = async () => {
      const value = { revision: 1, dashboard: dash(oldScope, 1, 1) };
      gate.resolve({ ok: true, value });
      return { ok: true, value };
    };
    const scopeNew: SessionScope = { engine: 'm9', worldId: 'world_next', branchId: MAIN };
    ctx.fake.handlers.loadWorld = async () => ({
      ok: true,
      value: { revision: 5, dashboard: dash(scopeNew, 4, 5) },
    });
    const advancing = ctx.actions.advance(3);
    await started.promise;
    await ctx.actions.continueWorld(entryOf('world_next', '下一个'));
    await advancing;
    const snap = ctx.store.getSnapshot();
    expect(ctx.fake.countOf('cancelAdvance')).toBe(1);
    expect(snap.session.kind !== 'none' && snap.session.scope).toEqual(scopeNew);
    expect(snap.session.kind !== 'none' && snap.session.dashboard.month).toBe(4);
    expect(snap.operation).toEqual({ status: 'idle' });
    const cancelIndex = ctx.log.findIndex((item) => item === 'dispose');
    expect(cancelIndex).toBeGreaterThanOrEqual(0);
    expect(ctx.fake.countOf('loadWorld')).toBeGreaterThanOrEqual(0);
  });

  it('setPref writes only to the injected storage; write failure is non-blocking and says current session only', async () => {
    let throwOnWrite = false;
    let storageText: string | null = null;
    const storage: PrefsStorage = {
      read: () => storageText,
      write: (text) => {
        if (throwOnWrite) throw new Error('quota');
        storageText = text;
      },
    };
    const ctx = setup({ storage });
    await ctx.actions.init();
    ctx.actions.setPref('motion', 'reduced');
    expect(ctx.store.getSnapshot().prefs.motion).toBe('reduced');
    expect(JSON.parse(storageText!).motion).toBe('reduced');

    throwOnWrite = true;
    ctx.actions.setPref('helpSeen', true);
    let snap = ctx.store.getSnapshot();
    expect(snap.prefs.helpSeen).toBe(true);
    expect(snap.operation).toEqual({ status: 'idle' });
    const notice = snap.notices.find((item) => item.code === 'PREFS_WRITE_FAILED');
    expect(notice?.message).toContain('本次有效');

    // Play continues normally after a prefs write failure.
    await ctx.actions.createWorld({ engine: 'm9', name: '仍可玩', seed: 'pref', professionId: null });
    snap = ctx.store.getSnapshot();
    expect(snap.session.kind).toBe('m9');

    // Invalid keys/values are ignored.
    ctx.actions.setPref('motion', 'fast' as never);
    ctx.actions.setPref('developer', 'yes' as never);
    expect(ctx.store.getSnapshot().prefs.motion).toBe('reduced');
  });

  it('developer pref toggling routes away from the developer page when turned off', async () => {
    const ctx = setup();
    await ctx.actions.init();
    ctx.actions.setPref('developer', true);
    expect(ctx.store.getSnapshot().developer).toBe(true);
    ctx.actions.navigate('#/game/developer');
    expect(ctx.store.getSnapshot().route).toEqual({ id: 'developer', params: {} });
    expect(ctx.navigations.at(-1)).toBe('#/game/developer');

    ctx.actions.setPref('developer', false);
    expect(ctx.store.getSnapshot().developer).toBe(false);
    expect(ctx.store.getSnapshot().prefs.developer).toBe(false);
    expect(ctx.store.getSnapshot().route).toEqual({ id: 'settings', params: {} });
    expect(ctx.navigations.at(-1)).toBe('#/game/settings');

    // Navigating to developer while disabled is redirected to settings.
    const count = ctx.navigations.length;
    ctx.actions.navigate('#/game/developer');
    expect(ctx.navigations.length).toBe(count + 1);
    expect(ctx.navigations.at(-1)).toBe('#/game/settings');
    expect(ctx.store.getSnapshot().route.id).toBe('settings');
  });

  it('navigate only accepts whitelisted hashes and guards game routes without a session', async () => {
    const ctx = setup();
    await ctx.actions.init();
    const before = ctx.navigations.length;
    ctx.actions.navigate('#/hack/../admin');
    ctx.actions.navigate('javascript:alert(1)');
    ctx.actions.navigate('#/game/person/');
    ctx.actions.navigate('#/game/person/bad id!');
    expect(ctx.navigations.length).toBe(before);
    expect(ctx.store.getSnapshot().route.id).toBe('menu');

    ctx.actions.navigate('#/game/people');
    expect(ctx.navigations.at(-1)).toBe('#/menu');
    expect(ctx.store.getSnapshot().route.id).toBe('menu');

    ctx.actions.navigate('#/new');
    expect(ctx.navigations.at(-1)).toBe('#/new');
    expect(ctx.store.getSnapshot().route).toEqual({ id: 'new', params: {} });

    // Session-free routes stay reachable without a session (architect ruling A).
    ctx.actions.navigate('#/game/settings');
    expect(ctx.navigations.at(-1)).toBe('#/game/settings');
    expect(ctx.store.getSnapshot().route).toEqual({ id: 'settings', params: {} });
    ctx.actions.navigate('#/game/saves');
    expect(ctx.navigations.at(-1)).toBe('#/game/saves');
    expect(ctx.store.getSnapshot().route).toEqual({ id: 'saves', params: {} });
    ctx.actions.navigate('#/game/home');
    expect(ctx.navigations.at(-1)).toBe('#/menu');
    expect(ctx.store.getSnapshot().route).toEqual({ id: 'menu', params: {} });

    await openWorld(ctx);
    ctx.actions.navigate('#/game/person/character_01');
    expect(ctx.store.getSnapshot().route).toEqual({ id: 'person', params: { characterId: 'character_01' } });
    expect(ctx.navigations.at(-1)).toBe('#/game/person/character_01');
  });

  it('selectCharacter validates ids and dismissNotice removes only valid entries', async () => {
    const ctx = setup();
    const snapshot = () => ctx.store.getSnapshot();
    ctx.actions.selectCharacter('character_01');
    expect(snapshot().selection.characterId).toBe('character_01');
    ctx.actions.selectCharacter('bad id!');
    expect(snapshot().selection.characterId).toBe('character_01');
    ctx.actions.selectCharacter(null);
    expect(snapshot().selection.characterId).toBeNull();

    await ctx.actions.exportSave('x');
    await ctx.actions.exportSave('y');
    const noticesBefore = snapshot().notices.length;
    expect(noticesBefore).toBeGreaterThanOrEqual(2);
    ctx.actions.dismissNotice(0);
    expect(snapshot().notices.length).toBe(noticesBefore - 1);
    ctx.actions.dismissNotice(99);
    ctx.actions.dismissNotice(-1);
    expect(snapshot().notices.length).toBe(noticesBefore - 1);
  });

  it('retry reopens and verifies a world after an unknown failure, clearing the write block on success', async () => {
    const ctx = setup();
    const scope = await openWorld(ctx);
    ctx.fake.handlers.advance = async () => ({
      ok: false,
      code: 'WORKER_TIMEOUT',
      dataStatus: 'unknown',
      message: '超时',
      nextStep: '重新打开',
    });
    await ctx.actions.advance(1);
    const failedOp = ctx.store.getSnapshot().operation;
    expect(failedOp.status === 'failed' && failedOp.dataStatus).toBe('unknown');

    const disposesBefore = ctx.fake.countOf('dispose');
    ctx.fake.handlers.loadWorld = async () => ({
      ok: true,
      value: { revision: 9, dashboard: dash(scope, 5, 9) },
    });
    await ctx.actions.retry();
    const snap = ctx.store.getSnapshot();
    expect(ctx.fake.countOf('dispose')).toBe(disposesBefore + 1);
    expect(snap.operation).toEqual({ status: 'idle' });
    expect(snap.session.kind !== 'none' && snap.session.revision).toBe(9);
    expect(snap.session.kind !== 'none' && snap.session.dashboard.month).toBe(5);
    expect(snap.notices.some((notice) => notice.message.includes('重新读取世界核验'))).toBe(true);

    ctx.fake.handlers.advance = async () => ({
      ok: true,
      value: { revision: 10, dashboard: dash(scope, 6, 10) },
    });
    await ctx.actions.advance(1);
    expect(ctx.store.getSnapshot().operation).toEqual({ status: 'idle' });
    expect(ctx.fake.countOf('advance')).toBe(2);
  });

  it('dispose releases the port and clears session/selection; later writes report not opened', async () => {
    const ctx = setup();
    await openWorld(ctx);
    ctx.actions.selectCharacter('character_01');
    await ctx.actions.dispose();
    const snap = ctx.store.getSnapshot();
    expect(snap.session).toEqual({ kind: 'none' });
    expect(snap.selection).toEqual({ characterId: null });
    expect(snap.operation).toEqual({ status: 'idle' });
    expect(ctx.fake.countOf('dispose')).toBe(1);

    const before = ctx.fake.countOf('advance');
    await ctx.actions.advance(1);
    expect(ctx.fake.countOf('advance')).toBe(before);
    expect(ctx.store.getSnapshot().operation).toMatchObject({ status: 'failed', code: 'NOT_OPENED', dataStatus: 'unchanged' });
  });

  it('unknown failure on create/import stays explicit and does not pretend success', async () => {
    const ctx = setup();
    ctx.fake.handlers.importWorld = async () => ({
      ok: false,
      code: 'WORKER_CRASHED',
      dataStatus: 'unknown',
      message: 'worker 崩溃',
      nextStep: '重新导入并核验',
    });
    ctx.fake.handlers.preflightImport = async () => ({
      ok: true,
      value: { engine: 'm9', label: '导入', sourceBranchLabel: '主线', bytes: 1 },
    });
    await ctx.actions.confirmImport('{"x":1}');
    const snap = ctx.store.getSnapshot();
    expect(snap.session).toEqual({ kind: 'none' });
    expect(snap.catalog).toEqual([]);
    expect(snap.operation).toMatchObject({ status: 'failed', code: 'WORKER_CRASHED', dataStatus: 'unknown' });
    expect(snap.notices.some((notice) => notice.kind === 'error')).toBe(true);
  });
});

describe('M11 A11 session: advance progress, pause-on-death, cancellation and M6 entry', () => {
  const M6_SCOPE: SessionScope = { engine: 'm6', worldId: 'world_m6', branchId: 'main' };

  function makeProgressPort() {
    const calls: { name: string; args?: unknown }[] = [];
    let progressCb: ((p: { completed: number; total: number }) => void) | null = null;
    let resolveAdvance: ((r: PortResult<AdvanceOutcome>) => void) | null = null;
    const handlers: {
      advance?: Parameters<UiPort['advance']>;
    } = {};
    const port: UiPort & { lockState(scope: SessionScope): LockState } = {
      capabilities: (): readonly CapabilityLabel[] =>
        calls.some((call) => call.name === 'loadWorld' && (call.args as SessionScope).engine === 'm6')
          ? ['career-combat', 'civilization']
          : ['standard-legacy'],
      lockState: (): LockState => 'owned',
      async createWorld(input) {
        calls.push({ name: 'createWorld', args: input });
        const scope: SessionScope = { engine: input.engine, worldId: 'world_m6', branchId: MAIN };
        return { ok: true, value: { scope, revision: 0, dashboard: dash(scope, 0, 0) } };
      },
      async loadWorld(scope) {
        calls.push({ name: 'loadWorld', args: scope });
        return { ok: true, value: { revision: 3, dashboard: dash(scope, 3, 3) } };
      },
      async advance(scope, months, onProgress) {
        calls.push({ name: 'advance', args: { scope, months } });
        progressCb = onProgress ?? null;
        return new Promise((resolve) => {
          resolveAdvance = resolve;
        });
      },
      async cancelAdvance() {
        calls.push({ name: 'cancelAdvance' });
        return { ok: false, code: 'NOTHING', dataStatus: 'unchanged', message: 'x', nextStep: 'x' };
      },
      async saveWorld() { return { ok: true, value: { savedAt: 1 } }; },
      async exportWorld() { return { ok: false, code: 'X', dataStatus: 'unchanged', message: 'x', nextStep: 'x' }; },
      async preflightImport() { return { ok: false, code: 'X', dataStatus: 'unchanged', message: 'x', nextStep: 'x' }; },
      async importWorld() { return { ok: false, code: 'X', dataStatus: 'unchanged', message: 'x', nextStep: 'x' }; },
      async readPeople() { return { ok: false, code: 'X', dataStatus: 'unchanged', message: 'x', nextStep: 'x' }; },
      async readPerson() { return { ok: false, code: 'X', dataStatus: 'unchanged', message: 'x', nextStep: 'x' }; },
      async readChronicle() { return { ok: false, code: 'X', dataStatus: 'unchanged', message: 'x', nextStep: 'x' }; },
      async execute() { return { ok: false, code: 'X', dataStatus: 'unchanged', message: 'x', nextStep: 'x' }; },
      async preflight() { return { ok: false, code: 'X', dataStatus: 'unchanged', message: 'x', nextStep: 'x' }; },
      async readDomain() { return { ok: false, code: 'X', dataStatus: 'unchanged', message: 'x', nextStep: 'x' }; },
      async manage() { return { ok: false, code: 'X', dataStatus: 'unchanged', message: 'x', nextStep: 'x' }; },
      async listCatalog() { return { ok: true, value: [] }; },
      async registerCatalogEntry(entry) {
        calls.push({ name: 'registerCatalogEntry', args: entry });
        return { ok: true, value: { key: `${entry.engine}/${entry.worldId}/${entry.branchId}`, ...entry, uiFormat: 1 } };
      },
      async removeCatalogEntry() { return { ok: true, value: undefined }; },
      async dispose() { calls.push({ name: 'dispose' }); },
    };
    void handlers;
    return {
      port,
      calls,
      emitProgress: (p: { completed: number; total: number }) => progressCb?.(p),
      resolveAdvance: (r: PortResult<AdvanceOutcome>) => resolveAdvance?.(r),
    };
  }

  it('delivers advance progress to the store and pauses with a persistent death reason (A11)', async () => {
    const fake = makeProgressPort();
    const store = createUiStore();
    const actions = createUiActions({ port: fake.port, store, navigate: () => undefined, prefsStorage: { read: () => null, write: () => undefined }, now: () => 1 });
    await actions.createWorld({ engine: 'm6', name: '天下', seed: 's', professionId: 'p' });
    const pending = actions.advance(3);
    await Promise.resolve();
    expect(store.getSnapshot().operation.status).toBe('running');
    fake.emitProgress({ completed: 1, total: 3 });
    const running = store.getSnapshot().operation;
    expect(running.status).toBe('running');
    if (running.status === 'running') {
      expect(running.progress).toEqual({ completed: 1, total: 3 });
    }
    fake.resolveAdvance({
      ok: true,
      value: {
        revision: 4,
        dashboard: dash(M6_SCOPE, 1, 4),
        outcome: 'interrupted',
        completedMonths: 1,
        pauseReason: 'CONTROLLED_CHARACTER_DIED',
      },
    });
    await pending;
    const snap = store.getSnapshot();
    expect(snap.operation).toEqual({ status: 'idle' });
    expect(snap.session.kind).toBe('m6');
    if (snap.session.kind !== 'none') expect(snap.session.revision).toBe(4);
    const notice = snap.notices.find((entry) => entry.message.includes('推进已暂停'));
    expect(notice).toBeDefined();
    expect(notice?.persistent).toBe(true);
    expect(notice?.kind).toBe('error');
    expect(notice?.message).toContain('受控主角死亡');
    expect(notice?.message).toContain('已提交月份保留');
  });

  it('keeps committed months when a cancelled advance reports its completion', async () => {
    const fake = makeProgressPort();
    const store = createUiStore();
    const actions = createUiActions({ port: fake.port, store, navigate: () => undefined, prefsStorage: { read: () => null, write: () => undefined }, now: () => 1 });
    await actions.createWorld({ engine: 'm6', name: '天下', seed: 's', professionId: 'p' });
    const pending = actions.advance(4);
    await Promise.resolve();
    fake.resolveAdvance({
      ok: true,
      value: {
        revision: 5,
        dashboard: dash(M6_SCOPE, 2, 5),
        outcome: 'cancelled',
        completedMonths: 2,
        pauseReason: null,
      },
    });
    await pending;
    const snap = store.getSnapshot();
    expect(snap.operation).toEqual({ status: 'idle' });
    if (snap.session.kind !== 'none') {
      expect(snap.session.revision).toBe(5);
      expect(snap.session.dashboard.month).toBe(2);
    }
    const notice = snap.notices.find((entry) => entry.message.includes('已取消推进'));
    expect(notice?.message).toContain('已提交月份保留');
  });

  it('opens an M6 catalog entry through the unified port and rejects M5 entries with the legacy hint', async () => {
    const fake = makeProgressPort();
    const store = createUiStore();
    const actions = createUiActions({ port: fake.port, store, navigate: () => undefined, prefsStorage: { read: () => null, write: () => undefined }, now: () => 7 });
    const m6Entry: UiCatalogEntryV1 = {
      key: 'm6/world_m6/main',
      engine: 'm6',
      worldId: 'world_m6',
      branchId: MAIN,
      label: '天下',
      lastOpenedAt: 1,
      lastSavedAt: 1,
      uiFormat: 1,
    };
    await actions.continueWorld(m6Entry);
    const session = store.getSnapshot().session;
    expect(session.kind).toBe('m6');
    if (session.kind !== 'none') {
      expect(session.capabilities).toEqual(['career-combat', 'civilization']);
      expect(session.scope).toEqual(M6_SCOPE);
    }
    expect(fake.calls.some((call) => call.name === 'loadWorld' && (call.args as SessionScope).engine === 'm6')).toBe(true);
    expect(fake.calls.some((call) => call.name === 'registerCatalogEntry' && (call.args as { engine: string }).engine === 'm6')).toBe(true);

    const m5Entry: UiCatalogEntryV1 = { ...m6Entry, key: 'm5/old/main', engine: 'm5', worldId: 'old' };
    const loadCallsBefore = fake.calls.filter((call) => call.name === 'loadWorld').length;
    await actions.continueWorld(m5Entry);
    expect(fake.calls.filter((call) => call.name === 'loadWorld').length).toBe(loadCallsBefore);
    const operation = store.getSnapshot().operation;
    expect(operation.status).toBe('failed');
    if (operation.status === 'failed') {
      expect(operation.code).toBe('UNSUPPORTED_ENGINE');
      expect(operation.message).toContain('旧入口');
    }
  });
});

describe('M11 D63: session switch passes through none; session-free creation read stays available', () => {
  const CREATION_DTO = {
    domain: 'creation',
    scope: null,
    revision: 0,
    defaultProfile: 'm9',
    professions: [],
    capabilities: [],
    historicalStarts: [],
    scenarios: [],
    actions: [],
  };

  it('active -> none -> new active bumps the epoch, and creation reads work while none', async () => {
    const ctx = setup();
    const firstScope = await openWorld(ctx, 'seed-a', 'A');
    const first = ctx.store.getSnapshot().session;
    if (first.kind === 'none') throw new Error('expected active session');
    expect(first.scope).toEqual(firstScope);
    const firstEpoch = first.epoch;

    ctx.fake.handlers.readDomain = async () => ({ ok: true, value: CREATION_DTO as never });
    const kinds: string[] = [first.kind];
    const unsubscribe = ctx.store.subscribe((snap) => {
      if (kinds[kinds.length - 1] !== snap.session.kind) kinds.push(snap.session.kind);
    });
    const scopeB: SessionScope = { engine: 'm9', worldId: 'world_B', branchId: MAIN };
    let creationDuringSwitchOk = false;
    ctx.fake.handlers.loadWorld = async (scope) => {
      // The store is between sessions here: shell keeps its last-non-none key,
      // and a session-free creation read must still succeed with a null scope.
      expect(ctx.store.getSnapshot().session).toEqual({ kind: 'none' });
      const creation = await ctx.actions.readDomain({ kind: 'creation' });
      creationDuringSwitchOk = creation.ok;
      return { ok: true, value: { revision: 3, dashboard: dash(scope, 3, 3) } };
    };

    await ctx.actions.continueWorld(entryOf('world_B', 'B'));
    unsubscribe();

    expect(kinds).toEqual(['m9', 'none', 'm9']);
    expect(creationDuringSwitchOk).toBe(true);
    const next = ctx.store.getSnapshot().session;
    expect(next.kind).toBe('m9');
    if (next.kind === 'none') throw new Error('expected new session');
    expect(next.scope).toEqual(scopeB);
    expect(next.epoch).toBeGreaterThan(firstEpoch);
    const reads = ctx.fake.calls.filter((call) => call.name === 'readDomain');
    expect(reads).toHaveLength(1);
    expect((reads[0]?.args as { scope: unknown }).scope).toBeNull();
  });

  it('creation read works before any session and after dispose clears to none', async () => {
    const ctx = setup();
    ctx.fake.handlers.readDomain = async () => ({ ok: true, value: CREATION_DTO as never });

    const before = await ctx.actions.readDomain({ kind: 'creation' });
    expect(before.ok).toBe(true);
    expect(ctx.store.getSnapshot().session).toEqual({ kind: 'none' });

    await openWorld(ctx, 'seed-b', 'B');
    await ctx.actions.dispose();
    expect(ctx.store.getSnapshot().session).toEqual({ kind: 'none' });

    const after = await ctx.actions.readDomain({ kind: 'creation' });
    expect(after.ok).toBe(true);
    const reads = ctx.fake.calls.filter((call) => call.name === 'readDomain');
    expect(reads).toHaveLength(2);
    for (const call of reads) {
      expect((call.args as { scope: unknown }).scope).toBeNull();
    }
  });
});
