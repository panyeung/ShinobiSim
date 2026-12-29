import fc from 'fast-check';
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
  UiStore,
} from '../../src/ui/model';
import { createUiStore } from '../../src/ui/store';

const MAIN = 'main';

type LoadResult = PortResult<{ revision: number; dashboard: DashboardDto }>;
type OpenResult = PortResult<{ scope: SessionScope; revision: number; dashboard: DashboardDto }>;
type ListResult = PortResult<readonly UiCatalogEntryV1[]>;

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

const entryOf = (worldId: string, lastOpenedAt = 100, label = worldId): UiCatalogEntryV1 => ({
  key: `m9/${worldId}/${MAIN}`,
  engine: 'm9',
  worldId,
  branchId: MAIN,
  label,
  lastOpenedAt,
  lastSavedAt: lastOpenedAt,
  uiFormat: 1,
});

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
    saveWorld?: (scope: SessionScope, label: string) => Promise<PortResult<{ savedAt: number }>>;
    preflightImport?: (text: string) => Promise<PortResult<ImportPreview>>;
    importWorld?: (text: string) => Promise<OpenResult>;
    listCatalog?: () => Promise<ListResult>;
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
      return { ok: true, value: { fileName: '世界.shinobi-ui.json', json: '{}' } };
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
    async execute(): Promise<PortResult<never>> {
      return { ok: false, code: 'UNUSED', message: 'unused', dataStatus: 'unchanged', nextStep: 'unused' };
    },
    async preflight(): Promise<PortResult<never>> {
      return { ok: false, code: 'UNUSED', message: 'unused', dataStatus: 'unchanged', nextStep: 'unused' };
    },
    async readDomain(): Promise<PortResult<never>> {
      return { ok: false, code: 'UNUSED', message: 'unused', dataStatus: 'unchanged', nextStep: 'unused' };
    },
    async manage(): Promise<PortResult<never>> {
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
    clearCalls(): void {
      calls.length = 0;
    },
  };
}

function setup() {
  const store = createUiStore();
  const fake = makeFakePort();
  const navigations: string[] = [];
  let storageReads = 0;
  let storageWrites = 0;
  let stored: string | null = null;
  const storage: PrefsStorage = {
    read: () => {
      storageReads += 1;
      return stored;
    },
    write: (text: string) => {
      storageWrites += 1;
      stored = text;
    },
  };
  const actions = createUiActions({
    port: fake.port,
    store,
    navigate: (hash) => {
      navigations.push(hash);
    },
    prefsStorage: storage,
    now: () => 1_000,
  });
  return {
    store,
    fake,
    actions,
    navigations,
    storage: {
      get reads(): number {
        return storageReads;
      },
      get writes(): number {
        return storageWrites;
      },
    },
  };
}

async function openWorld(ctx: ReturnType<typeof setup>, seed = 'seed-1', name = '测试世界') {
  await ctx.actions.createWorld({ engine: 'm9', name, seed, professionId: null });
  const session = ctx.store.getSnapshot().session;
  if (session.kind === 'none') throw new Error('expected active session');
  return session.scope;
}

function seedCatalog(ctx: ReturnType<typeof setup>, entries: readonly UiCatalogEntryV1[]): void {
  // Keep the store and the fake port's backing catalog in sync for listCatalog/remove defaults.
  ctx.fake.catalog.splice(0, ctx.fake.catalog.length, ...entries);
  ctx.store.setState((current) => ({ ...current, catalog: entries }));
}

function expectOnlyPortCalls(fake: ReturnType<typeof makeFakePort>, expected: readonly string[]): void {
  expect(fake.calls.map((call) => call.name)).toEqual(expected);
}

function watchNotifications(store: UiStore): { readonly count: number } {
  let count = 0;
  store.subscribe(() => {
    count += 1;
  });
  return {
    get count(): number {
      return count;
    },
  };
}

function expectFailure(result: PortResult<unknown>, code: string, dataStatus: string): void {
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.code).toBe(code);
  expect(result.dataStatus).toBe(dataStatus);
  expect(result.message.length).toBeGreaterThan(0);
  expect(result.nextStep.length).toBeGreaterThan(0);
}

describe('UiActions.removeCatalogEntry: session-free metadata removal', () => {
  it('success returns {ok:true,value:undefined}, filters only that key immutably, keeps order and never touches the engine', async () => {
    const ctx = setup();
    await openWorld(ctx);
    const entries = [entryOf('alpha', 300, '甲'), entryOf('beta', 200, '乙'), entryOf('gamma', 100, '丙')];
    seedCatalog(ctx, entries);
    ctx.fake.clearCalls();
    const before = ctx.store.getSnapshot();

    const result = await ctx.actions.removeCatalogEntry('m9/beta/main');

    expect(result).toEqual({ ok: true, value: undefined });
    const snap = ctx.store.getSnapshot();
    expect(snap.catalog.map((entry) => entry.key)).toEqual(['m9/alpha/main', 'm9/gamma/main']);
    expect(snap.catalog).not.toBe(before.catalog);
    expect(entries.map((entry) => entry.key)).toEqual(['m9/alpha/main', 'm9/beta/main', 'm9/gamma/main']);
    expect(snap.operation).toEqual({ status: 'idle' });
    expect(snap.session).toBe(before.session);
    expect(snap.selection).toBe(before.selection);
    expect(snap.developer).toBe(before.developer);
    expect(snap.route).toBe(before.route);
    const success = snap.notices.find(
      (notice) => notice.kind === 'success' && notice.message.includes('已移除列表登记，未删除世界'),
    );
    expect(success?.persistent).toBe(false);
    expectOnlyPortCalls(ctx.fake, ['removeCatalogEntry']);
    expect(ctx.fake.calls[0]?.args).toBe('m9/beta/main');
  });

  it('delegates an unknown local key to the port verbatim and allows removal without any session', async () => {
    const ctx = setup();
    seedCatalog(ctx, [entryOf('a', 10)]);
    ctx.fake.clearCalls();
    expect(await ctx.actions.removeCatalogEntry('m9/missing/main')).toEqual({ ok: true, value: undefined });
    expect(ctx.fake.calls.map((call) => call.name)).toEqual(['removeCatalogEntry']);
    expect(ctx.fake.calls[0]?.args).toBe('m9/missing/main');
    expect(ctx.store.getSnapshot().catalog.map((entry) => entry.key)).toEqual(['m9/a/main']);
    expect(ctx.store.getSnapshot().session).toEqual({ kind: 'none' });

    // No trimming or re-encoding: whitespace-padded keys are passed through verbatim.
    ctx.fake.clearCalls();
    await ctx.actions.removeCatalogEntry('  m9/a/main  ');
    expect(ctx.fake.calls[0]?.args).toBe('  m9/a/main  ');
    ctx.fake.clearCalls();
    await ctx.actions.removeCatalogEntry('   ');
    expect(ctx.fake.calls[0]?.args).toBe('   ');
  });

  it('rejects empty or non-string keys with INVALID_INPUT/unchanged and zero port calls', async () => {
    const ctx = setup();
    await openWorld(ctx);
    seedCatalog(ctx, [entryOf('a', 10)]);
    const catalogBefore = ctx.store.getSnapshot().catalog;
    ctx.fake.clearCalls();

    const badKeys: readonly unknown[] = ['', null, undefined, 42, {}, [], true];
    for (const key of badKeys) {
      const result = await ctx.actions.removeCatalogEntry(key as never);
      expectFailure(result, 'INVALID_INPUT', 'unchanged');
      if (!result.ok) expect(result.message).toContain('未写入、未改变任何数据');
    }
    expect(ctx.fake.countOf('removeCatalogEntry')).toBe(0);
    expect(ctx.store.getSnapshot().catalog).toBe(catalogBefore);
  });

  it('blocks after an unknown write with DATA_UNKNOWN/unknown and zero port calls', async () => {
    const ctx = setup();
    await openWorld(ctx);
    ctx.fake.handlers.advance = async () => ({
      ok: false,
      code: 'WORKER_TIMEOUT',
      dataStatus: 'unknown',
      message: '超时',
      nextStep: '请重新打开存档核验',
    });
    await ctx.actions.advance(1);
    seedCatalog(ctx, [entryOf('a', 10)]);
    ctx.fake.clearCalls();

    const result = await ctx.actions.removeCatalogEntry('m9/a/main');
    expectFailure(result, 'DATA_UNKNOWN', 'unknown');
    expect(ctx.fake.countOf('removeCatalogEntry')).toBe(0);
    expect(ctx.store.getSnapshot().catalog.map((entry) => entry.key)).toEqual(['m9/a/main']);
  });

  it('rejects removal under read-only or unsupported locks with LOCKED/LOCK_UNAVAILABLE and zero port calls', async () => {
    for (const [lock, code, messageFragment] of [
      ['read-only', 'LOCKED', '仅可查看读取'],
      ['unsupported', 'LOCK_UNAVAILABLE', '不支持单写者锁'],
    ] as const) {
      const ctx = setup();
      ctx.fake.locks.set('world_1:main', lock);
      await openWorld(ctx);
      seedCatalog(ctx, [entryOf('a', 10)]);
      ctx.fake.clearCalls();

      const result = await ctx.actions.removeCatalogEntry('m9/a/main');
      expectFailure(result, code, 'unchanged');
      if (!result.ok) expect(result.message).toContain(messageFragment);
      expect(ctx.fake.countOf('removeCatalogEntry')).toBe(0);
      const snap = ctx.store.getSnapshot();
      expect(snap.catalog.map((entry) => entry.key)).toEqual(['m9/a/main']);
      expect(snap.operation.status).toBe('failed');
      if (snap.operation.status === 'failed') {
        expect(snap.operation.code).toBe(code);
        expect(snap.operation.dataStatus).toBe('unchanged');
      }
    }
  });

  it('returns SESSION_BUSY/unchanged immediately while a write is active, with zero port calls and without clobbering the running operation', async () => {
    // preflightImport (import precheck) running
    {
      const ctx = setup();
      const started = deferred<void>();
      const gate = deferred<PortResult<ImportPreview>>();
      ctx.fake.handlers.preflightImport = async () => {
        started.resolve();
        return gate.promise;
      };
      const pending = ctx.actions.preflightImport('{}');
      await started.promise;
      seedCatalog(ctx, [entryOf('a', 10)]);
      ctx.fake.clearCalls();
      const snapBefore = ctx.store.getSnapshot();
      const result = await ctx.actions.removeCatalogEntry('m9/a/main');
      expectFailure(result, 'SESSION_BUSY', 'unchanged');
      expect(ctx.fake.countOf('removeCatalogEntry')).toBe(0);
      expect(ctx.store.getSnapshot()).toBe(snapBefore);
      if (snapBefore.operation.status === 'running') {
        expect(snapBefore.operation.label).toBe('预检导入存档');
      }
      gate.resolve({ ok: true, value: { engine: 'm9', label: '导入世界', sourceBranchLabel: '主线', bytes: 2 } });
      await pending;
    }

    // confirmImport running (preflight inside import)
    {
      const ctx = setup();
      const started = deferred<void>();
      const gate = deferred<PortResult<ImportPreview>>();
      ctx.fake.handlers.preflightImport = async () => {
        started.resolve();
        return gate.promise;
      };
      const pending = ctx.actions.confirmImport('{"x":1}');
      await started.promise;
      seedCatalog(ctx, [entryOf('a', 10)]);
      ctx.fake.clearCalls();
      const snapBefore = ctx.store.getSnapshot();
      const result = await ctx.actions.removeCatalogEntry('m9/a/main');
      expectFailure(result, 'SESSION_BUSY', 'unchanged');
      expect(ctx.fake.countOf('removeCatalogEntry')).toBe(0);
      expect(ctx.store.getSnapshot()).toBe(snapBefore);
      gate.resolve({ ok: true, value: { engine: 'm9', label: '导入世界', sourceBranchLabel: '主线', bytes: 2 } });
      await pending;
    }

    // createWorld running
    {
      const ctx = setup();
      const started = deferred<void>();
      const gate = deferred<OpenResult>();
      ctx.fake.handlers.createWorld = async () => {
        started.resolve();
        return gate.promise;
      };
      const pending = ctx.actions.createWorld({ engine: 'm9', name: '新世界', seed: 's', professionId: null });
      await started.promise;
      seedCatalog(ctx, [entryOf('a', 10)]);
      ctx.fake.clearCalls();
      const snapBefore = ctx.store.getSnapshot();
      const result = await ctx.actions.removeCatalogEntry('m9/a/main');
      expectFailure(result, 'SESSION_BUSY', 'unchanged');
      expect(ctx.fake.countOf('removeCatalogEntry')).toBe(0);
      expect(ctx.store.getSnapshot()).toBe(snapBefore);
      const scope: SessionScope = { engine: 'm9', worldId: 'world_new', branchId: MAIN };
      gate.resolve({ ok: true, value: { scope, revision: 0, dashboard: dash(scope, 0, 0) } });
      await pending;
    }

    // continueWorld (opening a stored world) running
    {
      const ctx = setup();
      const started = deferred<void>();
      const gate = deferred<LoadResult>();
      ctx.fake.handlers.loadWorld = async () => {
        started.resolve();
        return gate.promise;
      };
      const pending = ctx.actions.continueWorld(entryOf('world_1', 10));
      await started.promise;
      seedCatalog(ctx, [entryOf('a', 10)]);
      ctx.fake.clearCalls();
      const snapBefore = ctx.store.getSnapshot();
      const result = await ctx.actions.removeCatalogEntry('m9/a/main');
      expectFailure(result, 'SESSION_BUSY', 'unchanged');
      expect(ctx.fake.countOf('removeCatalogEntry')).toBe(0);
      expect(ctx.store.getSnapshot()).toBe(snapBefore);
      const scope: SessionScope = { engine: 'm9', worldId: 'world_1', branchId: MAIN };
      gate.resolve({ ok: true, value: { revision: 0, dashboard: dash(scope, 0, 0) } });
      await pending;
    }

    // advance running
    {
      const ctx = setup();
      const scope = await openWorld(ctx);
      const started = deferred<void>();
      const gate = deferred<LoadResult>();
      ctx.fake.handlers.advance = async () => {
        started.resolve();
        return gate.promise;
      };
      const pending = ctx.actions.advance(1);
      await started.promise;
      seedCatalog(ctx, [entryOf('a', 10)]);
      ctx.fake.clearCalls();
      const snapBefore = ctx.store.getSnapshot();
      const result = await ctx.actions.removeCatalogEntry('m9/a/main');
      expectFailure(result, 'SESSION_BUSY', 'unchanged');
      expect(ctx.fake.countOf('removeCatalogEntry')).toBe(0);
      expect(ctx.store.getSnapshot()).toBe(snapBefore);
      gate.resolve({ ok: true, value: { revision: 1, dashboard: dash(scope, 1, 1) } });
      await pending;
    }

    // save running
    {
      const ctx = setup();
      await openWorld(ctx);
      const started = deferred<void>();
      const gate = deferred<PortResult<{ savedAt: number }>>();
      ctx.fake.handlers.saveWorld = async () => {
        started.resolve();
        return gate.promise;
      };
      const pending = ctx.actions.save('保存中');
      await started.promise;
      seedCatalog(ctx, [entryOf('a', 10)]);
      ctx.fake.clearCalls();
      const snapBefore = ctx.store.getSnapshot();
      const result = await ctx.actions.removeCatalogEntry('m9/a/main');
      expectFailure(result, 'SESSION_BUSY', 'unchanged');
      expect(ctx.fake.countOf('removeCatalogEntry')).toBe(0);
      expect(ctx.store.getSnapshot()).toBe(snapBefore);
      gate.resolve({ ok: true, value: { savedAt: 5 } });
      await pending;
    }
  });

  it('keeps the catalog on port failure, reports three-part operation+notice with the port dataStatus and returns the same failure', async () => {
    const ctx = setup();
    await openWorld(ctx);
    seedCatalog(ctx, [entryOf('a', 10), entryOf('b', 5)]);
    ctx.fake.handlers.removeCatalogEntry = async () => ({
      ok: false,
      code: 'CATALOG_UNAVAILABLE',
      dataStatus: 'unchanged',
      message: '无法写入目录',
      nextStep: '稍后重试移除',
    });

    const result = await ctx.actions.removeCatalogEntry('m9/a/main');

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('CATALOG_UNAVAILABLE');
      expect(result.dataStatus).toBe('unchanged');
      expect(result.message).toContain('移除列表登记失败');
      expect(result.message).toContain('无法写入目录');
      expect(result.message).toContain('未写入、未改变任何数据');
      expect(result.nextStep).toBe('稍后重试移除');
    }
    const snap = ctx.store.getSnapshot();
    expect(snap.catalog.map((entry) => entry.key)).toEqual(['m9/a/main', 'm9/b/main']);
    expect(snap.operation.status).toBe('failed');
    if (snap.operation.status === 'failed') {
      expect(snap.operation.code).toBe('CATALOG_UNAVAILABLE');
      expect(snap.operation.dataStatus).toBe('unchanged');
      expect(snap.operation.message).toBe(!result.ok ? result.message : '');
      expect(snap.operation.nextStep).toBe('稍后重试移除');
    }
    const notice = snap.notices.find((item) => item.kind === 'error' && item.code === 'CATALOG_UNAVAILABLE');
    expect(notice?.persistent).toBe(true);
    expect(notice?.message).toContain('移除列表登记失败');
  });

  it('preserves the port dataStatus verbatim (never fabricates saved) and blocks later writes when it is unknown', async () => {
    const ctx = setup();
    await openWorld(ctx);
    seedCatalog(ctx, [entryOf('a', 10)]);
    ctx.fake.handlers.removeCatalogEntry = async () => ({
      ok: false,
      code: 'CATALOG_WRITE_UNKNOWN',
      dataStatus: 'unknown',
      message: '写入结果无法确认',
      nextStep: '重新核验目录',
    });
    const result = await ctx.actions.removeCatalogEntry('m9/a/main');
    expectFailure(result, 'CATALOG_WRITE_UNKNOWN', 'unknown');
    const snap = ctx.store.getSnapshot();
    expect(snap.catalog.map((entry) => entry.key)).toEqual(['m9/a/main']);
    expect(snap.operation).toMatchObject({ status: 'failed', code: 'CATALOG_WRITE_UNKNOWN', dataStatus: 'unknown' });

    ctx.fake.handlers.removeCatalogEntry = async () => ({ ok: true, value: undefined });
    const blocked = await ctx.actions.removeCatalogEntry('m9/a/main');
    expectFailure(blocked, 'DATA_UNKNOWN', 'unknown');
    expect(ctx.fake.countOf('removeCatalogEntry')).toBe(1);
  });

  it('maps a port throw to UI_UNEXPECTED/unknown, never swallows it into success, and keeps the unknown write block across refresh', async () => {
    const ctx = setup();
    await openWorld(ctx);
    seedCatalog(ctx, [entryOf('a', 10)]);
    ctx.fake.handlers.removeCatalogEntry = async () => {
      throw new Error('catalog boom');
    };

    const result = await ctx.actions.removeCatalogEntry('m9/a/main');

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('UI_UNEXPECTED');
      expect(result.dataStatus).toBe('unknown');
      expect(result.message).toContain('catalog boom');
      expect(result.message).toContain('数据状态无法确认');
    }
    const snap = ctx.store.getSnapshot();
    expect(snap.operation).toMatchObject({ status: 'failed', code: 'UI_UNEXPECTED', dataStatus: 'unknown' });
    expect(snap.catalog.map((entry) => entry.key)).toEqual(['m9/a/main']);

    ctx.fake.handlers.removeCatalogEntry = async () => ({ ok: true, value: undefined });
    const again = await ctx.actions.removeCatalogEntry('m9/a/main');
    expectFailure(again, 'DATA_UNKNOWN', 'unknown');
    expect(await ctx.actions.refreshCatalog()).toEqual({ ok: true, value: undefined });
    const third = await ctx.actions.removeCatalogEntry('m9/a/main');
    expectFailure(third, 'DATA_UNKNOWN', 'unknown');
    expect(ctx.fake.countOf('removeCatalogEntry')).toBe(1);
    expect(ctx.store.getSnapshot().catalog.map((entry) => entry.key)).toEqual(['m9/a/main']);
  });

  it('returns STALE_RESPONSE/unchanged without touching store or notices when the epoch changes mid-remove (dispose and session opener)', async () => {
    // dispose during the pending removal
    {
      const ctx = setup();
      await openWorld(ctx);
      seedCatalog(ctx, [entryOf('a', 10), entryOf('b', 5)]);
      const gate = deferred<PortResult<void>>();
      ctx.fake.handlers.removeCatalogEntry = async () => gate.promise;
      const pending = ctx.actions.removeCatalogEntry('m9/a/main');
      await ctx.actions.dispose();
      const snapBefore = ctx.store.getSnapshot();
      const noticesBefore = snapBefore.notices;

      gate.resolve({ ok: true, value: undefined });
      const result = await pending;

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe('STALE_RESPONSE');
        expect(result.dataStatus).toBe('unchanged');
        expect(result.message).toContain('目录操作结果已过期，请刷新列表确认；不会删除世界');
        expect(result.nextStep).toContain('目录操作结果已过期，请刷新列表确认；不会删除世界');
        expect(result.message).not.toContain('未写入');
      }
      const snap = ctx.store.getSnapshot();
      expect(snap).toBe(snapBefore);
      expect(snap.catalog.map((entry) => entry.key)).toEqual(['m9/a/main', 'm9/b/main']);
      expect(snap.notices).toBe(noticesBefore);
    }

    // another session opener advances the epoch during the pending removal
    {
      const ctx = setup();
      await openWorld(ctx);
      seedCatalog(ctx, [entryOf('a', 10), entryOf('b', 5)]);
      const gate = deferred<PortResult<void>>();
      ctx.fake.handlers.removeCatalogEntry = async () => gate.promise;
      const pending = ctx.actions.removeCatalogEntry('m9/a/main');
      // Starting a session opener advances the epoch synchronously, so the in-flight
      // removal must become stale instead of filtering a newer session's list.
      const opener = ctx.actions.createWorld({ engine: 'm9', name: '第二个世界', seed: 'seed-2', professionId: null });

      gate.resolve({ ok: true, value: undefined });
      const result = await pending;
      await opener;

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe('STALE_RESPONSE');
        expect(result.dataStatus).toBe('unchanged');
        expect(result.message).toContain('目录操作结果已过期，请刷新列表确认；不会删除世界');
        expect(result.nextStep).toContain('目录操作结果已过期，请刷新列表确认；不会删除世界');
      }
      const snap = ctx.store.getSnapshot();
      expect(snap.catalog.some((entry) => entry.key === 'm9/a/main')).toBe(true);
      expect(snap.catalog.some((entry) => entry.key === 'm9/b/main')).toBe(true);
      expect(snap.catalog.some((entry) => entry.key === 'm9/world_2/main')).toBe(true);
      expect(snap.notices.some((notice) => notice.message.includes('已移除列表登记'))).toBe(false);
    }
  });
});

describe('UiActions.refreshCatalog: read-only catalog refresh', () => {
  it('only calls listCatalog, replaces catalog sorted by sortCatalog, and never changes operation/session/developer/selection/route/prefs', async () => {
    const ctx = setup();
    ctx.fake.handlers.listCatalog = async () => ({
      ok: true,
      value: [entryOf('old', 100, '旧'), entryOf('new', 300, '新'), entryOf('tie_b', 200, '乙'), entryOf('tie_a', 200, '甲')],
    });
    const before = ctx.store.getSnapshot();

    const result = await ctx.actions.refreshCatalog();

    expect(result).toEqual({ ok: true, value: undefined });
    const snap = ctx.store.getSnapshot();
    expect(snap.catalog.map((entry) => entry.key)).toEqual([
      'm9/new/main', 'm9/tie_a/main', 'm9/tie_b/main', 'm9/old/main',
    ]);
    expect(snap.catalog.map((entry) => entry.lastOpenedAt)).toEqual([300, 200, 200, 100]);
    expect(snap.operation).toBe(before.operation);
    expect(snap.session).toBe(before.session);
    expect(snap.developer).toBe(before.developer);
    expect(snap.selection).toBe(before.selection);
    expect(snap.route).toBe(before.route);
    expect(snap.prefs).toBe(before.prefs);
    expectOnlyPortCalls(ctx.fake, ['listCatalog']);
    expect(ctx.navigations).toEqual([]);
    expect(ctx.storage.reads).toBe(0);
    expect(ctx.storage.writes).toBe(0);
  });

  it('reads without a session and under read-only/unsupported locks without any write call', async () => {
    const anon = setup();
    anon.fake.handlers.listCatalog = async () => ({ ok: true, value: [entryOf('a', 10)] });
    expect(await anon.actions.refreshCatalog()).toEqual({ ok: true, value: undefined });
    expect(anon.store.getSnapshot().catalog.map((entry) => entry.key)).toEqual(['m9/a/main']);
    expect(anon.store.getSnapshot().session).toEqual({ kind: 'none' });
    expectOnlyPortCalls(anon.fake, ['listCatalog']);

    for (const lock of ['read-only', 'unsupported'] as const) {
      const ctx = setup();
      ctx.fake.locks.set('world_1:main', lock);
      await openWorld(ctx);
      seedCatalog(ctx, [entryOf('keep', 10)]);
      ctx.fake.clearCalls();
      const result = await ctx.actions.refreshCatalog();
      expect(result).toEqual({ ok: true, value: undefined });
      const snap = ctx.store.getSnapshot();
      expect(snap.session.kind !== 'none' && snap.session.lock).toBe(lock);
      expect(snap.catalog.map((entry) => entry.key)).toEqual(['m9/keep/main']);
      expectOnlyPortCalls(ctx.fake, ['listCatalog']);
    }
  });

  it('is allowed while the session is unknown, leaves operation and sessionUnknown untouched, and does not unlock writes', async () => {
    const ctx = setup();
    await openWorld(ctx);
    ctx.fake.handlers.advance = async () => ({
      ok: false,
      code: 'WORKER_TIMEOUT',
      dataStatus: 'unknown',
      message: '超时',
      nextStep: '请重新打开存档核验',
    });
    await ctx.actions.advance(1);
    const failedOperation = ctx.store.getSnapshot().operation;
    seedCatalog(ctx, [entryOf('stale', 10)]);
    ctx.fake.clearCalls();
    ctx.fake.handlers.listCatalog = async () => ({ ok: true, value: [entryOf('fresh', 20)] });
    const watcher = watchNotifications(ctx.store);

    const result = await ctx.actions.refreshCatalog();

    expect(result).toEqual({ ok: true, value: undefined });
    const snap = ctx.store.getSnapshot();
    expect(snap.catalog.map((entry) => entry.key)).toEqual(['m9/fresh/main']);
    expect(snap.operation).toBe(failedOperation);
    expect(snap.session.kind).not.toBe('none');
    expect(watcher.count).toBe(1);
    expectOnlyPortCalls(ctx.fake, ['listCatalog']);

    const blocked = await ctx.actions.removeCatalogEntry('m9/fresh/main');
    expectFailure(blocked, 'DATA_UNKNOWN', 'unknown');
  });

  it('keeps the old catalog on failure, returns a three-part failure with the original port code and shows a single CATALOG_READ_FAILED notice', async () => {
    const ctx = setup();
    await openWorld(ctx);
    seedCatalog(ctx, [entryOf('keep', 10)]);
    ctx.fake.clearCalls();
    ctx.fake.handlers.listCatalog = async () => ({
      ok: false,
      code: 'CATALOG_UNAVAILABLE',
      dataStatus: 'unchanged',
      message: '目录打不开',
      nextStep: '稍后重试读取',
    });

    const result = await ctx.actions.refreshCatalog();

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('CATALOG_UNAVAILABLE');
      expect(result.dataStatus).toBe('unchanged');
      expect(result.message).toContain('读取存档列表失败');
      expect(result.message).toContain('目录打不开');
      expect(result.message).toContain('未写入、未改变任何数据');
      expect(result.nextStep).toBe('稍后重试读取');
    }
    let snap = ctx.store.getSnapshot();
    expect(snap.catalog.map((entry) => entry.key)).toEqual(['m9/keep/main']);
    expect(snap.operation).toEqual({ status: 'idle' });
    let notices = snap.notices.filter((notice) => notice.code === 'CATALOG_READ_FAILED');
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ kind: 'error', persistent: true });
    expect(notices[0]?.message).toContain('目录打不开');
    expectOnlyPortCalls(ctx.fake, ['listCatalog']);

    ctx.fake.handlers.listCatalog = async () => ({
      ok: false,
      code: 'CATALOG_UNAVAILABLE',
      dataStatus: 'unchanged',
      message: '第二次失败',
      nextStep: '再试一次',
    });
    await ctx.actions.refreshCatalog();
    snap = ctx.store.getSnapshot();
    notices = snap.notices.filter((notice) => notice.code === 'CATALOG_READ_FAILED');
    expect(notices).toHaveLength(1);
    expect(notices[0]?.message).toContain('第二次失败');
    expect(snap.catalog.map((entry) => entry.key)).toEqual(['m9/keep/main']);
  });

  it('maps a listCatalog throw to a read failure with unchanged data status (never sessionUnknown), keeping the old list', async () => {
    const ctx = setup();
    await openWorld(ctx);
    seedCatalog(ctx, [entryOf('keep', 10)]);
    ctx.fake.handlers.listCatalog = async () => {
      throw new Error('list boom');
    };
    const sessionBefore = ctx.store.getSnapshot().session;
    const operationBefore = ctx.store.getSnapshot().operation;

    const result = await ctx.actions.refreshCatalog();

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('UI_UNEXPECTED');
      expect(result.dataStatus).toBe('unchanged');
      expect(result.message).toContain('list boom');
      expect(result.message).toContain('未写入、未改变任何数据');
    }
    const snap = ctx.store.getSnapshot();
    expect(snap.catalog.map((entry) => entry.key)).toEqual(['m9/keep/main']);
    expect(snap.operation).toBe(operationBefore);
    expect(snap.session).toBe(sessionBefore);
    expect(snap.notices.filter((notice) => notice.code === 'CATALOG_READ_FAILED')).toHaveLength(1);

    // A read-only throw must not become a write block: writes still reach the port.
    await ctx.actions.advance(1);
    expect(ctx.fake.countOf('advance')).toBe(1);
  });

  it('clears only the CATALOG_READ_FAILED notice on success and keeps unrelated remove/register/save-unknown/prefs notices', async () => {
    const ctx = setup();
    await openWorld(ctx);
    ctx.store.setState((current) => ({
      ...current,
      notices: [
        { kind: 'error', message: '移除列表登记失败；未写入、未改变任何数据。', persistent: true, code: 'REMOVE_PORT_FAILED' },
        { kind: 'error', message: '世界已保存，列表登记失败；已提交的数据已持久保存。', persistent: true, code: 'CATALOG_UNAVAILABLE' },
        { kind: 'error', message: '偏好保存失败，本次有效；重启后将恢复上次保存的设置。', persistent: true, code: 'PREFS_WRITE_FAILED' },
        { kind: 'error', message: '推进失败；数据状态无法确认。', persistent: true, code: 'WORKER_TIMEOUT' },
      ],
    }));
    ctx.fake.handlers.listCatalog = async () => ({
      ok: false,
      code: 'CATALOG_UNAVAILABLE',
      dataStatus: 'unchanged',
      message: '目录打不开',
      nextStep: '重试',
    });
    await ctx.actions.refreshCatalog();
    expect(ctx.store.getSnapshot().notices.filter((notice) => notice.code === 'CATALOG_READ_FAILED')).toHaveLength(1);

    ctx.fake.handlers.listCatalog = async () => ({ ok: true, value: [entryOf('fresh', 1)] });
    expect(await ctx.actions.refreshCatalog()).toEqual({ ok: true, value: undefined });

    const codes = ctx.store.getSnapshot().notices.map((notice) => notice.code);
    expect(codes).not.toContain('CATALOG_READ_FAILED');
    expect(codes).toEqual(['REMOVE_PORT_FAILED', 'CATALOG_UNAVAILABLE', 'PREFS_WRITE_FAILED', 'WORKER_TIMEOUT']);
  });
});

describe('UiActions.init catalog read uses the shared CATALOG_READ_FAILED notice scope', () => {
  it('uses CATALOG_READ_FAILED for port failure and throw, keeps the list empty and lets refresh success clear only that code', async () => {
    const ctx = setup();
    ctx.fake.handlers.listCatalog = async () => ({
      ok: false,
      code: 'CATALOG_UNAVAILABLE',
      dataStatus: 'unchanged',
      message: '目录打不开',
      nextStep: '稍后重试',
    });
    await ctx.actions.init();
    let snap = ctx.store.getSnapshot();
    expect(snap.catalog).toEqual([]);
    let notices = snap.notices.filter((notice) => notice.code === 'CATALOG_READ_FAILED');
    expect(notices).toHaveLength(1);
    expect(notices[0]?.message).toContain('读取存档列表失败');
    expect(notices[0]?.message).toContain('目录打不开');
    expect(notices[0]?.persistent).toBe(true);
    expect(snap.notices.some((notice) => notice.code === 'CATALOG_UNAVAILABLE')).toBe(false);

    ctx.fake.handlers.listCatalog = async () => ({ ok: true, value: [entryOf('a', 10)] });
    expect(await ctx.actions.refreshCatalog()).toEqual({ ok: true, value: undefined });
    snap = ctx.store.getSnapshot();
    expect(snap.notices.some((notice) => notice.code === 'CATALOG_READ_FAILED')).toBe(false);
    expect(snap.catalog.map((entry) => entry.key)).toEqual(['m9/a/main']);

    const thrown = setup();
    thrown.fake.handlers.listCatalog = async () => {
      throw new Error('list boom');
    };
    await expect(thrown.actions.init()).resolves.toBeUndefined();
    const thrownSnap = thrown.store.getSnapshot();
    notices = thrownSnap.notices.filter((notice) => notice.code === 'CATALOG_READ_FAILED');
    expect(notices).toHaveLength(1);
    expect(notices[0]?.message).toContain('list boom');
    expect(thrownSnap.catalog).toEqual([]);
  });
});

describe('UiActions.refreshCatalog: staleness and serialization', () => {
  it('a late refresh cannot revive a removed entry and leaves store/notices untouched', async () => {
    const ctx = setup();
    await openWorld(ctx);
    seedCatalog(ctx, [entryOf('a', 20), entryOf('b', 10)]);
    const gate = deferred<ListResult>();
    ctx.fake.handlers.listCatalog = async () => gate.promise;
    const refreshing = ctx.actions.refreshCatalog();
    expect(ctx.fake.countOf('listCatalog')).toBe(1);

    const removed = await ctx.actions.removeCatalogEntry('m9/b/main');
    expect(removed).toEqual({ ok: true, value: undefined });
    const snapBefore = ctx.store.getSnapshot();
    const watcher = watchNotifications(ctx.store);

    gate.resolve({ ok: true, value: [entryOf('a', 20), entryOf('b', 10)] });
    const result = await refreshing;

    expectFailure(result, 'STALE_RESPONSE', 'unchanged');
    expect(watcher.count).toBe(0);
    expect(ctx.store.getSnapshot()).toBe(snapBefore);
    expect(ctx.store.getSnapshot().catalog.map((entry) => entry.key)).toEqual(['m9/a/main']);
  });

  it('a late refresh cannot overwrite a save registration made while the list was pending', async () => {
    const ctx = setup();
    await openWorld(ctx);
    seedCatalog(ctx, [entryOf('a', 20)]);
    const gate = deferred<ListResult>();
    ctx.fake.handlers.listCatalog = async () => gate.promise;
    const refreshing = ctx.actions.refreshCatalog();
    ctx.fake.handlers.saveWorld = async () => ({ ok: true, value: { savedAt: 999 } });

    await ctx.actions.save('新存档');
    const snapBefore = ctx.store.getSnapshot();
    expect(snapBefore.catalog.some((entry) => entry.label === '新存档')).toBe(true);
    const watcher = watchNotifications(ctx.store);

    gate.resolve({ ok: true, value: [entryOf('a', 20)] });
    const result = await refreshing;

    expectFailure(result, 'STALE_RESPONSE', 'unchanged');
    expect(watcher.count).toBe(0);
    expect(ctx.store.getSnapshot()).toBe(snapBefore);
    expect(ctx.store.getSnapshot().catalog.some((entry) => entry.label === '新存档')).toBe(true);
  });

  it('a late refresh cannot overwrite an imported-world registration made while the list was pending', async () => {
    const ctx = setup();
    await openWorld(ctx);
    seedCatalog(ctx, [entryOf('a', 20)]);
    const gate = deferred<ListResult>();
    ctx.fake.handlers.listCatalog = async () => gate.promise;
    const refreshing = ctx.actions.refreshCatalog();
    const scopeNew: SessionScope = { engine: 'm9', worldId: 'world_imported', branchId: MAIN };
    ctx.fake.handlers.importWorld = async () => ({
      ok: true,
      value: { scope: scopeNew, revision: 2, dashboard: dash(scopeNew, 1, 2) },
    });
    await ctx.actions.confirmImport('{"valid":true}');
    const snapBefore = ctx.store.getSnapshot();
    expect(snapBefore.catalog.some((entry) => entry.key === 'm9/world_imported/main')).toBe(true);
    const watcher = watchNotifications(ctx.store);

    gate.resolve({ ok: true, value: [entryOf('a', 20)] });
    const result = await refreshing;

    expectFailure(result, 'STALE_RESPONSE', 'unchanged');
    expect(watcher.count).toBe(0);
    expect(ctx.store.getSnapshot()).toBe(snapBefore);
    expect(ctx.store.getSnapshot().catalog.some((entry) => entry.key === 'm9/world_imported/main')).toBe(true);
  });

  it('dispose and openLegacy invalidate a pending refresh (late success and late failure) with zero store/notice change', async () => {
    for (const finish of ['success', 'failure'] as const) {
      for (const invalidation of ['dispose', 'openLegacy'] as const) {
        const ctx = setup();
        await openWorld(ctx);
        seedCatalog(ctx, [entryOf('a', 10)]);
        const gate = deferred<ListResult>();
        ctx.fake.handlers.listCatalog = async () => gate.promise;
        const refreshing = ctx.actions.refreshCatalog();
        if (invalidation === 'dispose') {
          await ctx.actions.dispose();
        } else {
          ctx.actions.setPref('developer', true);
          await ctx.actions.openLegacy();
        }
        const snapBefore = ctx.store.getSnapshot();
        const watcher = watchNotifications(ctx.store);

        gate.resolve(finish === 'success'
          ? { ok: true, value: [entryOf('late', 99)] }
          : { ok: false, code: 'CATALOG_UNAVAILABLE', dataStatus: 'unchanged', message: '迟到失败', nextStep: '重试' });
        const result = await refreshing;

        expectFailure(result, 'STALE_RESPONSE', 'unchanged');
        expect(watcher.count).toBe(0);
        expect(ctx.store.getSnapshot()).toBe(snapBefore);
      }
    }
  });

  it('with repeated refresh calls only the latest may commit in either resolution order', async () => {
    // earlier request resolves first: stale before the newer one commits
    {
      const ctx = setup();
      await openWorld(ctx);
      seedCatalog(ctx, [entryOf('initial', 5)]);
      const first = deferred<ListResult>();
      const second = deferred<ListResult>();
      let call = 0;
      ctx.fake.handlers.listCatalog = async () => {
        call += 1;
        return call === 1 ? first.promise : second.promise;
      };
      const p1 = ctx.actions.refreshCatalog();
      const p2 = ctx.actions.refreshCatalog();
      expect(ctx.fake.countOf('listCatalog')).toBe(2);
      const before = ctx.store.getSnapshot();
      const watcher = watchNotifications(ctx.store);
      first.resolve({ ok: true, value: [entryOf('stale', 1)] });
      expectFailure(await p1, 'STALE_RESPONSE', 'unchanged');
      expect(watcher.count).toBe(0);
      expect(ctx.store.getSnapshot()).toBe(before);
      second.resolve({ ok: true, value: [entryOf('fresh', 7)] });
      expect(await p2).toEqual({ ok: true, value: undefined });
      expect(ctx.store.getSnapshot().catalog.map((entry) => entry.key)).toEqual(['m9/fresh/main']);
    }

    // newer request resolves first: the older one is still stale and cannot overwrite it
    {
      const ctx = setup();
      await openWorld(ctx);
      seedCatalog(ctx, [entryOf('initial', 5)]);
      const first = deferred<ListResult>();
      const second = deferred<ListResult>();
      let call = 0;
      ctx.fake.handlers.listCatalog = async () => {
        call += 1;
        return call === 1 ? first.promise : second.promise;
      };
      const p1 = ctx.actions.refreshCatalog();
      const p2 = ctx.actions.refreshCatalog();
      second.resolve({ ok: true, value: [entryOf('fresh', 8)] });
      expect(await p2).toEqual({ ok: true, value: undefined });
      const snapBefore = ctx.store.getSnapshot();
      const watcher = watchNotifications(ctx.store);
      first.resolve({ ok: true, value: [entryOf('stale', 2)] });
      expectFailure(await p1, 'STALE_RESPONSE', 'unchanged');
      expect(watcher.count).toBe(0);
      expect(ctx.store.getSnapshot()).toBe(snapBefore);
      expect(ctx.store.getSnapshot().catalog.map((entry) => entry.key)).toEqual(['m9/fresh/main']);
    }
  });

  it('waits for an active write to finish, then captures the current catalog generation and reads the updated list', async () => {
    const ctx = setup();
    await openWorld(ctx);
    seedCatalog(ctx, [entryOf('a', 10)]);
    const started = deferred<void>();
    const saveGate = deferred<PortResult<{ savedAt: number }>>();
    ctx.fake.handlers.saveWorld = async () => {
      started.resolve();
      return saveGate.promise;
    };
    ctx.fake.handlers.listCatalog = async () => ({ ok: true, value: [...ctx.fake.catalog] });
    const saving = ctx.actions.save('等待完成');
    await started.promise;

    const refreshing = ctx.actions.refreshCatalog();
    await Promise.resolve();
    expect(ctx.fake.countOf('listCatalog')).toBe(0);

    saveGate.resolve({ ok: true, value: { savedAt: 777 } });
    await saving;
    const result = await refreshing;

    expect(result).toEqual({ ok: true, value: undefined });
    expect(ctx.fake.countOf('listCatalog')).toBe(1);
    expect(ctx.store.getSnapshot().catalog.some((entry) => entry.label === '等待完成')).toBe(true);
  });

  it('returns STALE without reading across sessions when the epoch changes while refresh waits for a write', async () => {
    const ctx = setup();
    const scope = await openWorld(ctx);
    seedCatalog(ctx, [entryOf('a', 10)]);
    const started = deferred<void>();
    const advanceGate = deferred<LoadResult>();
    ctx.fake.handlers.advance = async () => {
      started.resolve();
      return advanceGate.promise;
    };
    const advancing = ctx.actions.advance(1);
    await started.promise;
    ctx.fake.handlers.listCatalog = async () => ({ ok: true, value: [entryOf('should_not_read', 1)] });

    const refreshing = ctx.actions.refreshCatalog();
    await Promise.resolve();
    await ctx.actions.dispose();
    const snapBefore = ctx.store.getSnapshot();

    advanceGate.resolve({ ok: true, value: { revision: 1, dashboard: dash(scope, 1, 1) } });
    await advancing;
    const result = await refreshing;

    expectFailure(result, 'STALE_RESPONSE', 'unchanged');
    expect(ctx.fake.countOf('listCatalog')).toBe(0);
    expect(ctx.store.getSnapshot()).toBe(snapBefore);
    expect(ctx.store.getSnapshot().catalog.map((entry) => entry.key)).toEqual(['m9/a/main']);
  });
});

describe('UiActions catalog facades: fast-check properties', () => {
  const keyArb = fc.oneof(
    fc.constantFrom('m9/a/main', 'm9/b/main', 'm9/c/main', 'm9/missing/main'),
    fc.string({ minLength: 1, maxLength: 10 }),
  );
  const outcomeArb = fc.constantFrom<'ok' | 'fail' | 'throw'>('ok', 'fail', 'throw');

  it('property: generated remove calls never touch the engine; failures never change the catalog; successes remove only the target key and keep order', async () => {
    const worldsArb = fc.uniqueArray(fc.stringMatching(/^[a-z0-9_]{1,8}$/), { minLength: 1, maxLength: 5 });
    await fc.assert(
      fc.asyncProperty(worldsArb, keyArb, outcomeArb, async (worlds, key, outcome) => {
        const ctx = setup();
        await openWorld(ctx);
        const initial = worlds.map((worldId, index) => entryOf(worldId, 100 - index));
        seedCatalog(ctx, initial);
        ctx.fake.clearCalls();
        ctx.fake.handlers.removeCatalogEntry = async () => {
          if (outcome === 'throw') throw new Error('boom');
          if (outcome === 'fail') {
            return {
              ok: false,
              code: 'CATALOG_UNAVAILABLE',
              dataStatus: 'unchanged',
              message: '失败',
              nextStep: '重试',
            };
          }
          return { ok: true, value: undefined };
        };
        const beforeCatalog = ctx.store.getSnapshot().catalog;

        const result = await ctx.actions.removeCatalogEntry(key);

        expectOnlyPortCalls(ctx.fake, ['removeCatalogEntry']);
        const after = ctx.store.getSnapshot().catalog;
        if (result.ok) {
          expect(result).toEqual({ ok: true, value: undefined });
          expect(after.map((entry) => entry.key)).toEqual(initial.map((entry) => entry.key).filter((item) => item !== key));
          expect(beforeCatalog.map((entry) => entry.key).filter((item) => item !== key))
            .toEqual(after.map((entry) => entry.key));
        } else {
          expect(after).toBe(beforeCatalog);
          expect(after.map((entry) => entry.key)).toEqual(initial.map((entry) => entry.key));
          expect(ctx.store.getSnapshot().operation.status).toBe('failed');
        }
      }),
      { numRuns: 40, seed: 20261226 },
    );
  });

  it('property: arbitrary remove/refresh sequences never call engine methods or dispose, and refresh failures keep the old catalog', async () => {
    const opArb = fc.oneof(
      fc.record({ kind: fc.constant('remove' as const), key: keyArb }),
      fc.record({ kind: fc.constant('refresh' as const), outcome: outcomeArb }),
    );
    const engineMethods = new Set([
      'createWorld', 'loadWorld', 'advance', 'cancelAdvance', 'saveWorld', 'exportWorld',
      'preflightImport', 'importWorld', 'registerCatalogEntry', 'dispose',
    ]);
    await fc.assert(
      fc.asyncProperty(fc.array(opArb, { maxLength: 6 }), async (ops) => {
        const ctx = setup();
        await openWorld(ctx);
        const initial = [entryOf('a', 30), entryOf('b', 20), entryOf('c', 10)];
        seedCatalog(ctx, initial);
        ctx.fake.clearCalls();
        for (const op of ops) {
          if (op.kind === 'remove') {
            ctx.fake.handlers.removeCatalogEntry = async () => ({ ok: true, value: undefined });
            const before = ctx.store.getSnapshot().catalog;
            const result = await ctx.actions.removeCatalogEntry(op.key);
            const after = ctx.store.getSnapshot().catalog;
            if (result.ok) {
              expect(after.map((entry) => entry.key)).toEqual(before.map((entry) => entry.key).filter((key) => key !== op.key));
            } else {
              expect(after).toBe(before);
            }
          } else {
            ctx.fake.handlers.listCatalog = async () => {
              if (op.outcome === 'throw') throw new Error('list boom');
              if (op.outcome === 'fail') {
                return {
                  ok: false,
                  code: 'CATALOG_UNAVAILABLE',
                  dataStatus: 'unchanged',
                  message: '读取失败',
                  nextStep: '重试',
                };
              }
              return { ok: true, value: [entryOf('a', 30), entryOf('b', 20)] };
            };
            const before = ctx.store.getSnapshot().catalog;
            const result = await ctx.actions.refreshCatalog();
            const after = ctx.store.getSnapshot().catalog;
            if (result.ok) {
              expect(after.map((entry) => entry.key)).toEqual(['m9/a/main', 'm9/b/main']);
            } else {
              expect(after).toBe(before);
              expect(ctx.store.getSnapshot().notices.some((notice) => notice.code === 'CATALOG_READ_FAILED')).toBe(true);
            }
          }
        }
        for (const call of ctx.fake.calls) {
          expect(call.name === 'removeCatalogEntry' || call.name === 'listCatalog').toBe(true);
          expect(engineMethods.has(call.name)).toBe(false);
        }
        expect(ctx.fake.countOf('dispose')).toBe(0);
      }),
      { numRuns: 30, seed: 20261226 },
    );
  });

  it('property: a refresh invalidated by any concurrent catalog write/close/dispose/newer refresh is stale and leaves store and notices untouched', async () => {
    const invalidationArb = fc.constantFrom<'remove' | 'save' | 'dispose' | 'openLegacy' | 'newerRefresh'>(
      'remove', 'save', 'dispose', 'openLegacy', 'newerRefresh',
    );
    const lateArb = fc.constantFrom<'success' | 'failure' | 'throw'>('success', 'failure', 'throw');
    await fc.assert(
      fc.asyncProperty(invalidationArb, lateArb, async (invalidation, late) => {
        const ctx = setup();
        await openWorld(ctx);
        seedCatalog(ctx, [entryOf('a', 20), entryOf('b', 10), entryOf('c', 5)]);
        const gate = deferred<ListResult>();
        ctx.fake.handlers.listCatalog = async () => {
          const value = await gate.promise;
          if (late === 'throw') throw new Error('late boom');
          return value;
        };
        const refreshing = ctx.actions.refreshCatalog();
        expect(ctx.fake.countOf('listCatalog')).toBe(1);

        if (invalidation === 'remove') {
          ctx.fake.handlers.removeCatalogEntry = async () => ({ ok: true, value: undefined });
          await ctx.actions.removeCatalogEntry('m9/b/main');
        } else if (invalidation === 'save') {
          ctx.fake.handlers.saveWorld = async () => ({ ok: true, value: { savedAt: 555 } });
          await ctx.actions.save('保存');
        } else if (invalidation === 'dispose') {
          await ctx.actions.dispose();
        } else if (invalidation === 'openLegacy') {
          ctx.actions.setPref('developer', true);
          await ctx.actions.openLegacy();
        } else {
          const newerGate = deferred<ListResult>();
          ctx.fake.handlers.listCatalog = async () => newerGate.promise;
          const newer = ctx.actions.refreshCatalog();
          newerGate.resolve({ ok: true, value: [entryOf('fresh', 99)] });
          expect(await newer).toEqual({ ok: true, value: undefined });
        }

        const snapBefore = ctx.store.getSnapshot();
        const watcher = watchNotifications(ctx.store);
        gate.resolve(late === 'failure'
          ? { ok: false, code: 'CATALOG_UNAVAILABLE', dataStatus: 'unchanged', message: '迟到失败', nextStep: '重试' }
          : { ok: true, value: [entryOf('revived', 100)] });
        const result = await refreshing;

        expectFailure(result, 'STALE_RESPONSE', 'unchanged');
        expect(watcher.count).toBe(0);
        expect(ctx.store.getSnapshot()).toBe(snapBefore);
      }),
      { numRuns: 30, seed: 20261226 },
    );
  });
});
