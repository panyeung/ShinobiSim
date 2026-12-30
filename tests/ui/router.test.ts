import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { PortResult, UiPort } from '../../src/ui/adapters/port';
import {
  createUiRouter,
  type RouterEngine,
  type UiEngineAdapterPort,
  type UiRouterPort,
} from '../../src/ui/adapters/router';
import type {
  CapabilityLabel,
  DashboardDto,
  LockState,
  SessionScope,
} from '../../src/ui/model';

function dash(scope: SessionScope, month = 0, revision = 0): DashboardDto {
  return {
    scope,
    revision,
    month,
    controlledCharacterId: 'character_a',
    controlledCharacter: null,
    controlledActivityLabel: null,
    population: { livingCharacters: 1, totalCharacters: 1, settlementPopulation: 0 },
    recentEvents: [],
    archiveGap: { archiveFloor: 1, legacyUnavailable: 0, complete: true },
  };
}

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const staleFail = () => ({
  ok: false as const,
  code: 'STALE',
  dataStatus: 'unchanged' as const,
  message: '会话已切换，旧响应已丢弃。',
  nextStep: '请按当前会话重新操作。',
});

interface FakeAdapter extends UiEngineAdapterPort {
  readonly engine: RouterEngine;
  disposed: boolean;
  disposeCount: number;
  calls: string[];
  pending?: Deferred<PortResult<unknown>>;
  createPending?: Deferred<PortResult<unknown>>;
  readonly scope: SessionScope;
}

function makeAdapter(engine: RouterEngine, log: string[]): FakeAdapter {
  const scope: SessionScope = { engine, worldId: `world_${engine}`, branchId: 'main' };
  const adapter: FakeAdapter = {
    engine,
    scope,
    disposed: false,
    disposeCount: 0,
    calls: [],
    capabilities: (): readonly CapabilityLabel[] =>
      engine === 'm6' ? ['career-combat', 'civilization'] : ['standard-legacy'],
    lockState: (target: SessionScope): LockState =>
      adapter.disposed || target.worldId !== scope.worldId ? 'unsupported' : 'owned',
    async createWorld(input) {
      adapter.calls.push(`createWorld:${input.engine}`);
      if (adapter.createPending !== undefined) return adapter.createPending.promise as never;
      if (adapter.pending !== undefined) return adapter.pending.promise as never;
      const value = { scope, revision: 0, dashboard: dash(scope, 0, 0) };
      return { ok: true, value };
    },
    async loadWorld(_target) {
      adapter.calls.push(`loadWorld:${_target.engine}`);
      if (adapter.pending !== undefined) return adapter.pending.promise as never;
      return { ok: true, value: { revision: 1, dashboard: dash(scope, 1, 1) } };
    },
    async advance(_target, months) {
      adapter.calls.push('advance');
      if (adapter.pending !== undefined) return adapter.pending.promise as never;
      return {
        ok: true,
        value: {
          revision: 2,
          dashboard: dash(scope, months, 2),
          outcome: 'completed' as const,
          completedMonths: months,
          pauseReason: null,
        },
      };
    },
    async cancelAdvance() {
      adapter.calls.push('cancelAdvance');
      return { ok: true, value: { revision: 2, dashboard: dash(scope, 1, 2) } };
    },
    async saveWorld() {
      adapter.calls.push('saveWorld');
      return { ok: true, value: { savedAt: 1 } };
    },
    async exportWorld() {
      adapter.calls.push('exportWorld');
      return { ok: true, value: { fileName: 'x.shinobi-ui.json', json: '{}' } };
    },
    async preflightImport() {
      adapter.calls.push('preflightImport');
      return {
        ok: true,
        value: { engine, label: 'x', sourceBranchLabel: '主线', bytes: 1 },
      };
    },
    async importWorld() {
      adapter.calls.push('importWorld');
      return { ok: true, value: { scope, revision: 0, dashboard: dash(scope, 0, 0) } };
    },
    async readPeople() {
      adapter.calls.push('readPeople');
      if (adapter.pending !== undefined) return adapter.pending.promise as never;
      return { ok: false, code: 'UNUSED', message: 'unused', dataStatus: 'unchanged', nextStep: 'unused' };
    },
    async readPerson() {
      adapter.calls.push('readPerson');
      return { ok: false, code: 'UNUSED', message: 'unused', dataStatus: 'unchanged', nextStep: 'unused' };
    },
    async readChronicle() {
      adapter.calls.push('readChronicle');
      if (adapter.pending !== undefined) return adapter.pending.promise as never;
      return { ok: false, code: 'UNUSED', message: 'unused', dataStatus: 'unchanged', nextStep: 'unused' };
    },
    async execute() {
      adapter.calls.push('execute');
      if (adapter.pending !== undefined) return adapter.pending.promise as never;
      return { ok: false, code: 'UNUSED', message: 'unused', dataStatus: 'unchanged', nextStep: 'unused' };
    },
    async preflight() {
      adapter.calls.push('preflight');
      if (adapter.pending !== undefined) return adapter.pending.promise as never;
      return { ok: false, code: 'UNUSED', message: 'unused', dataStatus: 'unchanged', nextStep: 'unused' };
    },
    async readDomain(_target, query) {
      adapter.calls.push(`readDomain:${query.kind}`);
      if (adapter.pending !== undefined) return adapter.pending.promise as never;
      return {
        ok: true,
        value: { domain: query.kind, scope, revision: 0, actions: [], targets: [] } as never,
      };
    },
    async manage(_target, op) {
      adapter.calls.push(`manage:${op.kind}`);
      return {
        ok: true,
        value: {
          op: op.kind,
          switched: false,
          scope: null,
          revision: null,
          dashboard: null,
          label: null,
          export: null,
        },
      };
    },
    async listCatalog() {
      return { ok: false, code: 'UNUSED', message: 'unused', dataStatus: 'unchanged', nextStep: 'unused' };
    },
    async registerCatalogEntry() {
      return { ok: false, code: 'UNUSED', message: 'unused', dataStatus: 'unchanged', nextStep: 'unused' };
    },
    async removeCatalogEntry() {
      return { ok: true, value: undefined };
    },
    async dispose() {
      if (adapter.disposed) return;
      adapter.disposed = true;
      adapter.disposeCount += 1;
      adapter.calls.push('dispose');
      log.push(`dispose:${engine}`);
    },
  };
  return adapter;
}

interface MakeRouterOptions {
  readonly loadGate?: Promise<void>;
  readonly onAdapter?: (adapter: FakeAdapter) => void;
}

function makeRouter(log: string[] = [], options: MakeRouterOptions = {}) {
  const created: FakeAdapter[] = [];
  const loadOrder: RouterEngine[] = [];
  const router: UiRouterPort = createUiRouter({
    loadAdapter: async (engine) => {
      loadOrder.push(engine);
      if (options.loadGate !== undefined) await options.loadGate;
      const adapter = makeAdapter(engine, log);
      created.push(adapter);
      options.onAdapter?.(adapter);
      log.push(`load:${engine}`);
      return adapter;
    },
    catalog: {
      list: async () => [],
      register: async (entry) => ({
        key: `${entry.engine}/${entry.worldId}/${entry.branchId}`,
        ...entry,
        uiFormat: 1 as const,
      }),
      remove: async () => undefined,
      close: () => undefined,
    },
  });
  return { router, created, loadOrder, log };
}

const m6Input = { engine: 'm6' as const, name: '天下', seed: 's', professionId: 'shinobi-m5:profession-1' };
const m9Input = { engine: 'm9' as const, name: '传承', seed: 's', professionId: null };
const m6Scope: SessionScope = { engine: 'm6', worldId: 'world_m6', branchId: 'main' };
const m9Scope: SessionScope = { engine: 'm9', worldId: 'world_m9', branchId: 'main' };

describe('M11 router: single active client, lazy engines and safe session switches (A12)', () => {
  it('lazy-loads only the requested engine and reports its capabilities', async () => {
    const { router, created, loadOrder } = makeRouter();
    expect(router.activeEngine()).toBeNull();
    expect(router.capabilities()).toEqual([]);

    const createdResult = await router.createWorld(m6Input);
    expect(createdResult.ok).toBe(true);
    expect(loadOrder).toEqual(['m6']);
    expect(created).toHaveLength(1);
    expect(router.activeEngine()).toBe('m6');
    expect(router.capabilities()).toEqual(['career-combat', 'civilization']);
    expect(router.lockState(m6Scope)).toBe('owned');

    await router.createWorld(m9Input);
    expect(loadOrder).toEqual(['m6', 'm9']);
    expect(created).toHaveLength(2);
    expect(router.activeEngine()).toBe('m9');
    expect(router.capabilities()).toEqual(['standard-legacy']);
    expect(created[0]?.disposeCount).toBe(1);
    expect(created[1]?.disposed).toBe(false);
  });

  it('releases the old client and lock before loading the next engine', async () => {
    const log: string[] = [];
    const { router, created } = makeRouter(log);
    await router.createWorld(m6Input);
    log.length = 0;
    created[0]!.calls.length = 0;

    const loaded = await router.loadWorld(m9Scope);
    expect(loaded.ok).toBe(true);
    expect(log).toEqual(['dispose:m6', 'load:m9']);
    expect(created[0]?.disposed).toBe(true);
    expect(created[1]?.disposed).toBe(false);
    expect(created[1]?.calls).toEqual(['loadWorld:m9']);
  });

  it('opens a fresh adapter (disposing the old one) for a new world even on the same engine', async () => {
    const log: string[] = [];
    const { router, created } = makeRouter(log);
    await router.loadWorld(m6Scope);
    log.length = 0;
    await router.loadWorld({ engine: 'm6', worldId: 'world_other', branchId: 'main' });
    expect(log).toEqual(['dispose:m6', 'load:m6']);
    expect(created).toHaveLength(2);
    expect(created[0]?.disposed).toBe(true);
  });

  it('never keeps more than one live adapter across engine switches', async () => {
    const { router, created } = makeRouter();
    await router.createWorld(m6Input);
    await router.createWorld(m9Input);
    await router.createWorld(m6Input);
    await router.createWorld(m9Input);
    const live = created.filter((adapter) => !adapter.disposed);
    expect(live).toHaveLength(1);
    expect(live[0]?.engine).toBe('m9');
  });

  it('rejects M5 creation/loading with UNSUPPORTED_ENGINE, zero adapter loads and a legacy-entry hint', async () => {
    const { router, created, loadOrder } = makeRouter();
    const create = await router.createWorld({ engine: 'm5' } as never);
    expect(create.ok).toBe(false);
    if (!create.ok) {
      expect(create.code).toBe('UNSUPPORTED_ENGINE');
      expect(create.message).toContain('旧入口');
      expect(create.dataStatus).toBe('unchanged');
    }
    const load = await router.loadWorld({ engine: 'm5', worldId: 'w', branchId: 'main' } as never);
    expect(load.ok).toBe(false);
    if (!load.ok) expect(load.code).toBe('UNSUPPORTED_ENGINE');
    expect(created).toHaveLength(0);
    expect(loadOrder).toEqual([]);
  });

  it('rejects an M5 envelope in preflightImport/importWorld with zero adapter calls and zero writes', async () => {
    const { router, created } = makeRouter();
    const m5Envelope = JSON.stringify({
      format: 'shinobi-ui-save',
      formatVersion: 1,
      engine: 'm5',
      label: '旧世界',
      sourceBranchLabel: '主线',
      payloadEncoding: 'base64',
      payload: 'AQU=',
    });
    const preflight = await router.preflightImport(m5Envelope);
    expect(preflight.ok).toBe(false);
    if (!preflight.ok) {
      expect(preflight.code).toBe('UNSUPPORTED_ENGINE');
      expect(preflight.message).toContain('旧入口');
      expect(preflight.dataStatus).toBe('unchanged');
    }
    const imported = await router.importWorld(m5Envelope);
    expect(imported.ok).toBe(false);
    if (!imported.ok) expect(imported.code).toBe('UNSUPPORTED_ENGINE');
    expect(created).toHaveLength(0);
    expect((await router.listCatalog()).ok).toBe(true);
  });

  it('dispose releases the active adapter and clears the active engine', async () => {
    const { router, created } = makeRouter();
    await router.createWorld(m6Input);
    await router.dispose();
    expect(created[0]?.disposed).toBe(true);
    expect(router.activeEngine()).toBeNull();
    await router.dispose();
    expect(created[0]?.disposeCount).toBe(1);
  });

  it('routes session ops to the active engine and returns STALE for a scope that does not match it', async () => {
    const { router, created } = makeRouter();
    await router.createWorld(m6Input);
    const wrongEngine = await router.advance(m9Scope, 1);
    expect(wrongEngine.ok).toBe(false);
    if (!wrongEngine.ok) expect(wrongEngine.code).toBe('STALE');
    expect(created[0]?.calls).toEqual(['createWorld:m6']);

    const ok = await router.advance(m6Scope, 3);
    expect(ok.ok).toBe(true);
    expect(created[0]?.calls).toContain('advance');
  });
});

describe('M11 router: late success/failure never lands in a newer session (A12 property)', () => {
  const lateResultArb = fc.constantFrom<'success' | 'failure'>('success', 'failure');
  const opArb = fc.constantFrom<'execute' | 'preflight' | 'readPeople' | 'readChronicle' | 'readDomain'>(
    'execute', 'preflight', 'readPeople', 'readChronicle', 'readDomain',
  );

  it('returns STALE for a late success or late failure after switching engines', async () => {
    await fc.assert(
      fc.asyncProperty(opArb, lateResultArb, async (op, late) => {
        const { router, created } = makeRouter();
        await router.createWorld(m6Input);
        const adapter = created[0]!;
        const gate = deferred<PortResult<unknown>>();
        adapter.pending = gate;
        const call = op === 'execute'
          ? router.execute(m6Scope, { kind: 'start_training', skillId: 'taijutsu' })
          : op === 'preflight'
            ? router.preflight(m6Scope, { kind: 'start_training', skillId: 'taijutsu' })
            : op === 'readPeople'
              ? router.readPeople(m6Scope, { page: 0, pageSize: 10 })
              : op === 'readChronicle'
                ? router.readChronicle(m6Scope, { page: 0, pageSize: 10 })
                : router.readDomain(m6Scope, { kind: 'map' });
        // Switch to the other engine while the old call is still pending.
        const switched = await router.createWorld(m9Input);
        expect(switched.ok).toBe(true);
        expect(adapter.disposed).toBe(true);
        const lateValue = late === 'success'
          ? { ok: true as const, value: { revision: 99 } as never }
          : {
            ok: false as const,
            code: 'LATE_FAILURE',
            dataStatus: 'unknown' as const,
            message: '迟到失败',
            nextStep: '重试',
          };
        gate.resolve(lateValue);
        const result = await call;
        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.code).toBe('STALE');
          expect(result.dataStatus).toBe('unchanged');
        }
      }),
      { numRuns: 20, seed: 20261229 },
    );
  });

  it('property: arbitrary switch sequences keep at most one live adapter and dispose every old one first', async () => {
    const stepArb = fc.constantFrom<RouterEngine>('m6', 'm9');
    await fc.assert(
      fc.asyncProperty(fc.array(stepArb, { minLength: 1, maxLength: 8 }), async (steps) => {
        const log: string[] = [];
        const { router, created } = makeRouter(log);
        for (const engine of steps) {
          const input = engine === 'm6' ? m6Input : m9Input;
          const result = await router.createWorld(input);
          expect(result.ok).toBe(true);
          expect(router.activeEngine()).toBe(engine);
          expect(created.filter((adapter) => !adapter.disposed)).toHaveLength(1);
          // The newest adapter is the only live one, and the previous one was disposed before it loaded.
          const last = created[created.length - 1]!;
          expect(last.engine).toBe(engine);
          expect(last.disposed).toBe(false);
          if (created.length > 1) {
            const previous = created[created.length - 2]!;
            expect(previous.disposed).toBe(true);
            expect(previous.disposeCount).toBe(1);
            const disposeIndex = log.lastIndexOf(`dispose:${previous.engine}`);
            const loadIndex = log.lastIndexOf(`load:${engine}`);
            expect(disposeIndex).toBeGreaterThanOrEqual(0);
            expect(disposeIndex).toBeLessThan(loadIndex);
          }
        }
        await router.dispose();
        expect(created.every((adapter) => adapter.disposed)).toBe(true);
      }),
      { numRuns: 25, seed: 20261229 },
    );
  });
});

// D63: session-free reads are serialized behind opens, reuse the active
// adapter, and never dispose/replace/bump the in-flight session adapter.
describe('M11 D63: session-free reads use the M9 provider and never disturb an open session', () => {
  it('loads the M9 provider (never M6) for creation when no session is active', async () => {
    const { router, loadOrder, created } = makeRouter();
    const creation = await router.readDomain(null, { kind: 'creation' });
    expect(creation.ok).toBe(true);
    expect(loadOrder).toEqual(['m9']);
    expect(created).toHaveLength(1);
    expect(created[0]?.engine).toBe('m9');
    expect(created[0]?.disposed).toBe(false);
  });

  it('reuses an already active session adapter for creation and manage without a second provider adapter', async () => {
    const { router, loadOrder, created } = makeRouter();
    const opened = await router.createWorld(m6Input);
    expect(opened.ok).toBe(true);

    const creation = await router.readDomain(null, { kind: 'creation' });
    expect(creation.ok).toBe(true);
    const managed = await router.manage(null, { kind: 'mod.disable', modId: 'mod_x' });
    expect(managed.ok).toBe(true);

    expect(loadOrder).toEqual(['m6']);
    expect(created).toHaveLength(1);
    expect(created[0]?.disposed).toBe(false);
    expect(created[0]?.calls).toEqual([
      'createWorld:m6',
      'readDomain:creation',
      'manage:mod.disable',
    ]);
  });

  it('D63: creation read arriving while createWorld(m9) is in flight reuses the new adapter without dispose or generation bump', async () => {
    const log: string[] = [];
    const loadGate = deferred<void>();
    const createGate = deferred<PortResult<unknown>>();
    const { router, created } = makeRouter(log, {
      loadGate: loadGate.promise,
      onAdapter: (adapter) => {
        adapter.createPending = createGate;
      },
    });

    const creating = router.createWorld(m9Input);
    const reading = router.readDomain(null, { kind: 'creation' });
    loadGate.resolve();

    const read = await reading;
    expect(read.ok).toBe(true);
    expect(created).toHaveLength(1);
    expect(created[0]?.engine).toBe('m9');
    expect(created[0]?.disposed).toBe(false);
    expect(created[0]?.calls).toContain('readDomain:creation');

    createGate.resolve({ ok: true, value: { scope: m9Scope, revision: 0, dashboard: dash(m9Scope) } });
    const createdResult = await creating;
    expect(createdResult.ok).toBe(true);
    expect(created).toHaveLength(1);
    expect(created[0]?.disposed).toBe(false);
    expect(created[0]?.disposeCount).toBe(0);
    // The open adapter's generation is unchanged, so scoped calls still route.
    const scoped = await router.readDomain(m9Scope, { kind: 'map' });
    expect(scoped.ok).toBe(true);
  });

  it('D63: manage(null) arriving while createWorld(m6) is in flight reuses the new adapter without dispose or generation bump', async () => {
    const log: string[] = [];
    const createGate = deferred<PortResult<unknown>>();
    const { router, created } = makeRouter(log, {
      onAdapter: (adapter) => {
        adapter.createPending = createGate;
      },
    });

    const creating = router.createWorld(m6Input);
    const managing = router.manage(null, { kind: 'mod.disable', modId: 'mod_x' });

    const managed = await managing;
    expect(managed.ok).toBe(true);
    expect(created).toHaveLength(1);
    expect(created[0]?.engine).toBe('m6');
    expect(created[0]?.disposed).toBe(false);

    createGate.resolve({ ok: true, value: { scope: m6Scope, revision: 0, dashboard: dash(m6Scope) } });
    const createdResult = await creating;
    expect(createdResult.ok).toBe(true);
    expect(created[0]?.disposeCount).toBe(0);
  });

  it('property: arbitrary session-free read/open interleavings never disturb the opened session (fast-check)', async () => {
    const domainArb = fc.constantFrom<'creation' | 'mods' | 'intel' | 'lore'>(
      'creation', 'mods', 'intel', 'lore',
    );
    const sessionOpArb = fc.oneof(
      fc.record({ kind: fc.constant('read' as const), domain: domainArb }),
      fc.record({ kind: fc.constant('manage' as const), modId: fc.string({ minLength: 1, maxLength: 12 }) }),
    );
    const roundArb = fc.tuple(
      fc.constantFrom<RouterEngine>('m6', 'm9'),
      fc.array(sessionOpArb, { minLength: 0, maxLength: 6 }),
    );
    await fc.assert(
      fc.asyncProperty(fc.array(roundArb, { minLength: 1, maxLength: 4 }), async (rounds) => {
        let pendingCreate: Deferred<PortResult<unknown>> | null = null;
        const { router, created } = makeRouter([], {
          onAdapter: (adapter) => {
            if (pendingCreate !== null) adapter.createPending = pendingCreate;
          },
        });
        for (let index = 0; index < rounds.length; index += 1) {
          const [engine, ops] = rounds[index]!;
          pendingCreate = deferred<PortResult<unknown>>();
          const creating = router.createWorld(engine === 'm6' ? m6Input : m9Input);
          const calls = ops.map((op) => (op.kind === 'read'
            ? router.readDomain(null, { kind: op.domain })
            : router.manage(null, { kind: 'mod.disable', modId: op.modId })));
          const results = await Promise.all(calls);
          // Let the serialized open task settle even when no read was queued.
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
          for (const result of results) expect(result.ok).toBe(true);

          // No second provider adapter was introduced while the open was in flight.
          expect(created).toHaveLength(index + 1);
          const openedAdapter = created[index]!;
          expect(openedAdapter.engine).toBe(engine);
          expect(openedAdapter.disposed).toBe(false);
          expect(created.filter((adapter) => !adapter.disposed)).toHaveLength(1);
          expect(router.activeEngine()).toBe(engine);

          const scope = engine === 'm6' ? m6Scope : m9Scope;
          pendingCreate.resolve({ ok: true, value: { scope, revision: 0, dashboard: dash(scope) } });
          const createdResult = await creating;
          expect(createdResult.ok).toBe(true);
          expect(openedAdapter.disposed).toBe(false);
          expect(openedAdapter.disposeCount).toBe(0);
          const scoped = await router.readDomain(scope, { kind: 'map' });
          expect(scoped.ok).toBe(true);
          pendingCreate = null;
        }
        await router.dispose();
      }),
      { numRuns: 25, seed: 20261230 },
    );
  });
});

// Keep the UiPort type referenced so the fake adapter stays contract-checked.
const _portCheck: UiPort | null = null;
void _portCheck;
void staleFail;
