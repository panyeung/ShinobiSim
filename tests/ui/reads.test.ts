import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { createUiActions } from '../../src/ui/actions';
import type { PortResult, UiPort } from '../../src/ui/adapters/port';
import type {
  CapabilityLabel,
  CharacterLifeStatus,
  ChroniclePageDto,
  ChroniclePageQuery,
  DashboardDto,
  LockState,
  NarrativeEventDto,
  PeoplePageDto,
  PeoplePageQuery,
  PersonDetailDto,
  PersonDetailOptions,
  PersonSummaryDto,
  SessionScope,
  UiCatalogEntryV1,
  UiStore,
} from '../../src/ui/model';
import { MAX_MONTH_INDEX } from '../../src/simulation/core/clock';
import type { DomainDto, DomainKind, DomainQuery } from '../../src/ui/domains';
import { createUiStore } from '../../src/ui/store';

const MAIN = 'main';

type OpenResult = PortResult<{ scope: SessionScope; revision: number; dashboard: DashboardDto }>;
type LoadResult = PortResult<{ revision: number; dashboard: DashboardDto }>;

const WRITE_PORT_METHODS: readonly string[] = [
  'createWorld',
  'loadWorld',
  'advance',
  'cancelAdvance',
  'saveWorld',
  'exportWorld',
  'preflightImport',
  'importWorld',
  'listCatalog',
  'registerCatalogEntry',
  'removeCatalogEntry',
  'dispose',
];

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
    controlledCharacterId: 'character_000001',
    controlledCharacter: null,
    controlledActivityLabel: null,
    population: { livingCharacters: 2, totalCharacters: 2, settlementPopulation: 0 },
    recentEvents: [],
    archiveGap: { archiveFloor: 1, legacyUnavailable: 0, complete: true },
  };
}

function summaryOf(characterId: string, lifeStatus: CharacterLifeStatus = 'living'): PersonSummaryDto {
  return {
    characterId,
    name: `人物${characterId}`,
    ageMonths: 120,
    lifeStatus,
    locationId: 'province_01',
    locationName: '霜原',
    professionId: null,
    professionLabel: null,
    health: { vitality: 700, energy: 500, injuryCount: 0, captive: false },
  };
}

function eventOf(eventId = 'event_000001', month = 0): NarrativeEventDto {
  return {
    eventId,
    sequence: 1,
    month,
    type: 'character_born',
    title: '新生命诞生',
    detail: '霜原迎来了新的生命。',
    characterIds: ['character_000001'],
  };
}

function peoplePageOf(
  scope: SessionScope,
  query: PeoplePageQuery,
  revision: number,
  items: readonly PersonSummaryDto[] = [],
): PeoplePageDto {
  return {
    scope,
    revision,
    page: query.page,
    pageSize: query.pageSize,
    total: items.length,
    hasNext: false,
    items,
  };
}

function chroniclePageOf(
  scope: SessionScope,
  revision: number,
  items: readonly NarrativeEventDto[] = [],
): ChroniclePageDto {
  return {
    scope,
    revision,
    page: 0,
    pageSize: 25,
    total: items.length,
    hasNext: false,
    monthFrom: null,
    monthTo: null,
    characterId: null,
    type: null,
    archiveFloor: 1,
    legacyUnavailable: 0,
    items,
  };
}

function detailOf(
  scope: SessionScope,
  revision: number,
  overrides: Partial<PersonDetailDto> = {},
): PersonDetailDto {
  return {
    scope,
    revision,
    characterId: 'character_000001',
    name: '沈青',
    ageMonths: 240,
    lifeStatus: 'living',
    deathMonth: null,
    deathCause: null,
    locationId: 'province_01',
    locationName: '霜原',
    professionId: null,
    professionLabel: null,
    health: { vitality: 800, energy: 600, injuryCount: 0, captive: false },
    activityLabel: '修行',
    developer: null,
    ...overrides,
  };
}

const entryOf = (worldId: string, label = worldId): UiCatalogEntryV1 => ({
  key: `m9/${worldId}/${MAIN}`,
  engine: 'm9',
  worldId,
  branchId: MAIN,
  label,
  lastOpenedAt: 100,
  lastSavedAt: 100,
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
    readPeople?: (scope: SessionScope, query: PeoplePageQuery) => Promise<PortResult<PeoplePageDto>>;
    readPerson?: (scope: SessionScope, characterId: string, options: PersonDetailOptions) => Promise<PortResult<PersonDetailDto | null>>;
    readChronicle?: (scope: SessionScope, query: ChroniclePageQuery) => Promise<PortResult<ChroniclePageDto>>;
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
      return { ok: true, value: { revision: current.revision, dashboard: dash(scope, current.month, current.revision) } };
    },
    async saveWorld(scope, label) {
      calls.push({ name: 'saveWorld', args: { scope, label } });
      return { ok: true, value: { savedAt: 100 + calls.length } };
    },
    async exportWorld(scope, label) {
      calls.push({ name: 'exportWorld', args: { scope, label } });
      return { ok: true, value: { fileName: '世界.shinobi-ui.json', json: '{}' } };
    },
    async preflightImport(text) {
      calls.push({ name: 'preflightImport', args: text });
      return { ok: true, value: { engine: 'm9', label: '导入世界', sourceBranchLabel: '主线', bytes: 10 } };
    },
    async importWorld(text) {
      calls.push({ name: 'importWorld', args: text });
      const scope: SessionScope = { engine: 'm9', worldId: 'world_imported', branchId: MAIN };
      worlds.set(scope.worldId, { month: 0, revision: 0 });
      return { ok: true, value: { scope, revision: 0, dashboard: dash(scope, 0, 0) } };
    },
    async readPeople(scope, query) {
      calls.push({ name: 'readPeople', args: { scope, query } });
      if (handlers.readPeople !== undefined) return handlers.readPeople(scope, query);
      return { ok: true, value: peoplePageOf(scope, query, worldOf(scope).revision) };
    },
    async readPerson(scope, characterId, options) {
      calls.push({ name: 'readPerson', args: { scope, characterId, options } });
      if (handlers.readPerson !== undefined) return handlers.readPerson(scope, characterId, options);
      return { ok: true, value: null };
    },
    async readChronicle(scope, query) {
      calls.push({ name: 'readChronicle', args: { scope, query } });
      if (handlers.readChronicle !== undefined) return handlers.readChronicle(scope, query);
      return { ok: true, value: chroniclePageOf(scope, worldOf(scope).revision) };
    },
    async execute() {
      return { ok: false, code: 'UNUSED', message: 'unused', dataStatus: 'unchanged', nextStep: 'unused' };
    },
    async preflight() {
      return { ok: false, code: 'UNUSED', message: 'unused', dataStatus: 'unchanged', nextStep: 'unused' };
    },
    async readDomain() {
      return { ok: false, code: 'UNUSED', message: 'unused', dataStatus: 'unchanged', nextStep: 'unused' };
    },
    async manage() {
      return { ok: false, code: 'UNUSED', message: 'unused', dataStatus: 'unchanged', nextStep: 'unused' };
    },
    async listCatalog() {
      calls.push({ name: 'listCatalog' });
      return { ok: true, value: [...catalog].sort((left, right) => right.lastOpenedAt - left.lastOpenedAt) };
    },
    async registerCatalogEntry(input) {
      calls.push({ name: 'registerCatalogEntry', args: input });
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
      return { ok: true, value: undefined };
    },
    async dispose() {
      calls.push({ name: 'dispose' });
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
    writeCalls() {
      return calls.filter((call) => WRITE_PORT_METHODS.includes(call.name));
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
  const actions = createUiActions({
    port: fake.port,
    store,
    navigate: (hash) => {
      navigations.push(hash);
    },
    prefsStorage: { read: () => null, write: () => undefined },
    now: () => 1_000,
  });
  return { store, fake, actions, navigations };
}

async function openWorld(ctx: ReturnType<typeof setup>, name = '测试世界', seed = 'seed-1') {
  await ctx.actions.createWorld({ engine: 'm9', name, seed, professionId: null });
  const session = ctx.store.getSnapshot().session;
  if (session.kind === 'none') throw new Error('expected active session');
  return session.scope;
}

function watchNotifications(store: UiStore): { readonly count: number } {
  let count = 0;
  store.subscribe(() => {
    count += 1;
  });
  return {
    get count() {
      return count;
    },
  };
}

function expectInvalidQuery(result: PortResult<unknown>): void {
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.code).toBe('INVALID_QUERY');
  expect(result.dataStatus).toBe('unchanged');
  expect(result.message.length).toBeGreaterThan(0);
  expect(result.nextStep.length).toBeGreaterThan(0);
}

function expectStale(result: PortResult<unknown>): void {
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.code).toBe('STALE');
  expect(result.dataStatus).toBe('unchanged');
  expect(result.message.length).toBeGreaterThan(0);
  expect(result.nextStep.length).toBeGreaterThan(0);
}

type Transition = 'replace' | 'reopen' | 'dispose' | 'advance';
type ReadKind = 'people' | 'chronicle' | 'person';
type LateKind = 'success' | 'failure';

async function runLateCase(transition: Transition, readKind: ReadKind, late: LateKind): Promise<void> {
  const ctx = setup();
  const scope = await openWorld(ctx);
  const session = ctx.store.getSnapshot().session;
  if (session.kind === 'none') throw new Error('expected active session');
  const capturedRevision = session.revision;
  const pendingQuery = { page: 0, pageSize: 25 };
  const gate = deferred<PortResult<unknown>>();
  let readName: string;
  if (readKind === 'people') {
    readName = 'readPeople';
    ctx.fake.handlers.readPeople = async () => gate.promise as Promise<PortResult<PeoplePageDto>>;
  } else if (readKind === 'chronicle') {
    readName = 'readChronicle';
    ctx.fake.handlers.readChronicle = async () => gate.promise as Promise<PortResult<ChroniclePageDto>>;
  } else {
    readName = 'readPerson';
    ctx.fake.handlers.readPerson = async () => gate.promise as Promise<PortResult<PersonDetailDto | null>>;
  }
  const pending = readKind === 'people'
    ? ctx.actions.readPeople(pendingQuery)
    : readKind === 'chronicle'
      ? ctx.actions.readChronicle(pendingQuery)
      : ctx.actions.readPerson('character_000001', { developer: false });
  expect(ctx.fake.countOf(readName)).toBe(1);

  if (transition === 'replace') {
    await ctx.actions.continueWorld(entryOf('world_B', 'B'));
  } else if (transition === 'reopen') {
    await ctx.actions.continueWorld(entryOf(scope.worldId, 'A'));
  } else if (transition === 'dispose') {
    await ctx.actions.dispose();
  } else {
    await ctx.actions.advance(1);
  }

  const watcher = watchNotifications(ctx.store);
  const snapshotBefore = ctx.store.getSnapshot();
  const lateValue = late === 'success'
    ? (readKind === 'people'
      ? { ok: true as const, value: peoplePageOf(scope, pendingQuery, capturedRevision) }
      : readKind === 'chronicle'
        ? { ok: true as const, value: chroniclePageOf(scope, capturedRevision) }
        : { ok: true as const, value: detailOf(scope, capturedRevision) })
    : {
      ok: false as const,
      code: 'LATE_FAILURE',
      dataStatus: 'unknown' as const,
      message: '旧读取失败',
      nextStep: '重新读取',
    };
  gate.resolve(lateValue);
  const result = await pending;
  expectStale(result);
  expect(watcher.count).toBe(0);
  expect(ctx.store.getSnapshot()).toBe(snapshotBefore);
}

describe('UiActions read facades: query validation and passthrough results', () => {
  it('rejects malformed queries fail-closed without calling the port or touching the store', async () => {
    const ctx = setup();
    await openWorld(ctx);
    ctx.fake.clearCalls();
    const snap = ctx.store.getSnapshot();
    const watcher = watchNotifications(ctx.store);

    const badPeople: unknown[] = [
      null, undefined, [], 'x', 42,
      {},
      { page: -1, pageSize: 25 },
      { page: 1.5, pageSize: 25 },
      { page: '0', pageSize: 25 },
      { page: 0, pageSize: 0 },
      { page: 0, pageSize: 51 },
      { page: 0, pageSize: 2.5 },
      { page: 0, pageSize: 25, search: 'x'.repeat(129) },
      { page: 0, pageSize: 25, search: 7 },
      { page: 0, pageSize: 25, aliveOnly: 'yes' },
      { page: 0, pageSize: 25, extra: true },
    ];
    for (const query of badPeople) {
      expectInvalidQuery(await ctx.actions.readPeople(query as never));
    }

    const badChronicle: unknown[] = [
      null, {}, { page: 0, pageSize: 51 },
      { page: 0, pageSize: 25, monthFrom: -1 },
      { page: 0, pageSize: 25, monthFrom: 1.5 },
      { page: 0, pageSize: 25, monthTo: MAX_MONTH_INDEX + 1 },
      { page: 0, pageSize: 25, monthFrom: 6, monthTo: 5 },
      { page: 0, pageSize: 25, characterId: '' },
      { page: 0, pageSize: 25, characterId: 'c'.repeat(65) },
      { page: 0, pageSize: 25, type: '' },
      { page: 0, pageSize: 25, type: 't'.repeat(65) },
      { page: 0, pageSize: 25, unknown: 1 },
    ];
    for (const query of badChronicle) {
      expectInvalidQuery(await ctx.actions.readChronicle(query as never));
    }

    const badPerson: [unknown, unknown][] = [
      ['', { developer: false }],
      ['c'.repeat(65), { developer: false }],
      [null, { developer: false }],
      ['character_000001', null],
      ['character_000001', undefined],
      ['character_000001', {}],
      ['character_000001', { developer: 'yes' }],
      ['character_000001', { developer: true, extra: 1 }],
    ];
    for (const [characterId, options] of badPerson) {
      expectInvalidQuery(await ctx.actions.readPerson(characterId as never, options as never));
    }

    expect(ctx.fake.calls).toEqual([]);
    expect(ctx.fake.writeCalls()).toEqual([]);
    expect(watcher.count).toBe(0);
    expect(ctx.store.getSnapshot()).toBe(snap);
  });

  it('accepts exact boundary values and hands the port fresh copies of the query', async () => {
    const ctx = setup();
    await openWorld(ctx);
    ctx.fake.clearCalls();
    const watcher = watchNotifications(ctx.store);

    const seenPeople: PeoplePageQuery[] = [];
    ctx.fake.handlers.readPeople = async (scope, query) => {
      seenPeople.push(query);
      return { ok: true, value: peoplePageOf(scope, query, 0) };
    };
    const peopleInput: PeoplePageQuery = Object.freeze({
      page: 0, pageSize: 50, search: 'x'.repeat(128), aliveOnly: false,
    });
    const peopleResult = await ctx.actions.readPeople(peopleInput);
    expect(peopleResult.ok).toBe(true);
    expect(seenPeople).toEqual([{ page: 0, pageSize: 50, search: 'x'.repeat(128), aliveOnly: false }]);
    expect(seenPeople[0]).not.toBe(peopleInput);
    expect(JSON.stringify(peopleInput)).toBe(JSON.stringify({ page: 0, pageSize: 50, search: 'x'.repeat(128), aliveOnly: false }));
    expect((await ctx.actions.readPeople({ page: 0, pageSize: 1 })).ok).toBe(true);

    const seenChronicle: ChroniclePageQuery[] = [];
    ctx.fake.handlers.readChronicle = async (scope, query) => {
      seenChronicle.push(query);
      return { ok: true, value: chroniclePageOf(scope, 0) };
    };
    const characterId64 = 'c'.repeat(64);
    const type64 = 't'.repeat(64);
    const chronicleInput: ChroniclePageQuery = {
      page: 0, pageSize: 50, monthFrom: 0, monthTo: MAX_MONTH_INDEX, characterId: characterId64, type: type64,
    };
    expect((await ctx.actions.readChronicle(chronicleInput)).ok).toBe(true);
    expect(seenChronicle[0]).toEqual(chronicleInput);
    expect(seenChronicle[0]).not.toBe(chronicleInput);
    expect((await ctx.actions.readChronicle({ page: 0, pageSize: 1, monthFrom: 5, monthTo: 5 })).ok).toBe(true);
    const tooBigMonth = await ctx.actions.readChronicle({ page: 0, pageSize: 25, monthTo: MAX_MONTH_INDEX + 1 });
    expectInvalidQuery(tooBigMonth);

    const seenPerson: { characterId: string; options: PersonDetailOptions }[] = [];
    ctx.fake.handlers.readPerson = async (_scope, characterId, options) => {
      seenPerson.push({ characterId, options });
      return { ok: true, value: null };
    };
    expect((await ctx.actions.readPerson(characterId64, { developer: false })).ok).toBe(true);
    expect(seenPerson).toEqual([{ characterId: characterId64, options: { developer: false } }]);

    expect(watcher.count).toBe(0);
    expect(ctx.fake.writeCalls()).toEqual([]);
  });

  it('passes pages, null detail and deceased DTOs through verbatim and distinguishes empty/absent/deceased', async () => {
    const ctx = setup();
    const scope = await openWorld(ctx);
    ctx.fake.clearCalls();
    const watcher = watchNotifications(ctx.store);

    const emptyPage = peoplePageOf(scope, { page: 0, pageSize: 25 }, 0, []);
    ctx.fake.handlers.readPeople = async () => ({ ok: true, value: emptyPage });
    const people = await ctx.actions.readPeople({ page: 0, pageSize: 25 });
    expect(people).toEqual({ ok: true, value: emptyPage });
    expect(people.ok && people.value.items).toEqual([]);

    const emptyChronicle = chroniclePageOf(scope, 0, []);
    ctx.fake.handlers.readChronicle = async () => ({ ok: true, value: emptyChronicle });
    const chronicle = await ctx.actions.readChronicle({ page: 0, pageSize: 25 });
    expect(chronicle).toEqual({ ok: true, value: emptyChronicle });
    expect(chronicle.ok && chronicle.value.items).toEqual([]);

    ctx.fake.handlers.readPerson = async () => ({ ok: true, value: null });
    const missing = await ctx.actions.readPerson('character_missing', { developer: false });
    expect(missing).toEqual({ ok: true, value: null });

    const deceased = detailOf(scope, 0, {
      characterId: 'character_dead',
      lifeStatus: 'deceased',
      deathMonth: 4,
      deathCause: 'age',
    });
    ctx.fake.handlers.readPerson = async () => ({ ok: true, value: deceased });
    const dead = await ctx.actions.readPerson('character_dead', { developer: false });
    expect(dead).toEqual({ ok: true, value: deceased });
    if (dead.ok) {
      expect(dead.value).not.toBeNull();
      expect(dead.value?.lifeStatus).toBe('deceased');
      expect(dead.value?.deathMonth).toBe(4);
      expect(dead.value?.deathCause).toBe('age');
    }
    expect(people.ok).toBe(true);
    expect(missing.ok).toBe(true);
    expect(dead.ok && dead.value === null).toBe(false);

    expect(watcher.count).toBe(0);
    expect(ctx.fake.writeCalls()).toEqual([]);
  });
});

describe('UiActions read facades: session scope, read-only access and write isolation', () => {
  it('rejects all three reads without an open session with NOT_OPENED and zero port calls', async () => {
    const ctx = setup();
    const watcher = watchNotifications(ctx.store);
    const results = [
      await ctx.actions.readPeople({ page: 0, pageSize: 25 }),
      await ctx.actions.readPerson('character_000001', { developer: false }),
      await ctx.actions.readChronicle({ page: 0, pageSize: 25 }),
    ];
    for (const result of results) {
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.code).toBe('NOT_OPENED');
      expect(result.dataStatus).toBe('unchanged');
      expect(result.message.length).toBeGreaterThan(0);
      expect(result.nextStep.length).toBeGreaterThan(0);
    }
    expect(ctx.fake.calls).toEqual([]);
    expect(watcher.count).toBe(0);
  });

  it('keeps reads available under read-only and unsupported locks without notifying the store or touching writes', async () => {
    for (const lock of ['read-only', 'unsupported'] as const) {
      const ctx = setup();
      ctx.fake.locks.set('world_1:main', lock);
      await openWorld(ctx);
      const snap = ctx.store.getSnapshot();
      if (snap.session.kind === 'none') throw new Error('expected session');
      expect(snap.session.lock).toBe(lock);
      ctx.fake.clearCalls();
      const watcher = watchNotifications(ctx.store);

      expect((await ctx.actions.readPeople({ page: 0, pageSize: 25 })).ok).toBe(true);
      expect((await ctx.actions.readPerson('character_000001', { developer: false })).ok).toBe(true);
      expect((await ctx.actions.readChronicle({ page: 0, pageSize: 25 })).ok).toBe(true);

      expect(watcher.count).toBe(0);
      expect(ctx.store.getSnapshot()).toBe(snap);
      expect(ctx.fake.writeCalls()).toEqual([]);
    }
  });

  it('runs concurrent reads without the write lifecycle and keeps their results separate', async () => {
    const ctx = setup();
    const scope = await openWorld(ctx);
    ctx.fake.clearCalls();
    const peopleGate = deferred<PortResult<PeoplePageDto>>();
    const personGate = deferred<PortResult<PersonDetailDto | null>>();
    const chronicleGate = deferred<PortResult<ChroniclePageDto>>();
    ctx.fake.handlers.readPeople = async () => peopleGate.promise;
    ctx.fake.handlers.readPerson = async () => personGate.promise;
    ctx.fake.handlers.readChronicle = async () => chronicleGate.promise;
    const watcher = watchNotifications(ctx.store);

    const p1 = ctx.actions.readPeople({ page: 0, pageSize: 10 });
    const p2 = ctx.actions.readPerson('character_000001', { developer: false });
    const p3 = ctx.actions.readChronicle({ page: 1, pageSize: 20 });
    expect(ctx.fake.countOf('readPeople')).toBe(1);
    expect(ctx.fake.countOf('readPerson')).toBe(1);
    expect(ctx.fake.countOf('readChronicle')).toBe(1);
    expect(ctx.store.getSnapshot().operation).toEqual({ status: 'idle' });
    expect(ctx.fake.writeCalls()).toEqual([]);

    const peopleDto = peoplePageOf(scope, { page: 0, pageSize: 10 }, 0, [summaryOf('character_000002')]);
    const detail = detailOf(scope, 0);
    const chronicleDto = chroniclePageOf(scope, 0, [eventOf()]);
    chronicleGate.resolve({ ok: true, value: chronicleDto });
    personGate.resolve({ ok: true, value: detail });
    peopleGate.resolve({ ok: true, value: peopleDto });
    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    expect(r1).toEqual({ ok: true, value: peopleDto });
    expect(r2).toEqual({ ok: true, value: detail });
    expect(r3).toEqual({ ok: true, value: chronicleDto });
    expect(watcher.count).toBe(0);
    expect(ctx.fake.writeCalls()).toEqual([]);
    expect(ctx.store.getSnapshot().operation).toEqual({ status: 'idle' });
  });

  it('does not impose a blanket BUSY while an advance is pending (reads go straight to the port)', async () => {
    const ctx = setup();
    const scope = await openWorld(ctx);
    ctx.fake.clearCalls();
    const started = deferred<void>();
    const advanceGate = deferred<LoadResult>();
    ctx.fake.handlers.advance = async () => {
      started.resolve();
      return advanceGate.promise;
    };
    const advancing = ctx.actions.advance(1);
    await started.promise;
    expect(ctx.store.getSnapshot().operation.status).toBe('running');

    const read = await ctx.actions.readPeople({ page: 0, pageSize: 25 });
    expect(read.ok).toBe(true);
    expect(ctx.fake.countOf('readPeople')).toBe(1);

    advanceGate.resolve({ ok: true, value: { revision: 1, dashboard: dash(scope, 1, 1) } });
    await advancing;
    const session = ctx.store.getSnapshot().session;
    expect(session.kind !== 'none' && session.revision).toBe(1);
  });

  it('does not set sessionUnknown from an unknown read failure: writes stay available', async () => {
    const ctx = setup();
    await openWorld(ctx);
    ctx.fake.clearCalls();
    ctx.fake.handlers.readPeople = async () => ({
      ok: false,
      code: 'READ_UNKNOWN',
      dataStatus: 'unknown',
      message: '读取状态无法确认',
      nextStep: '重新读取',
    });
    const read = await ctx.actions.readPeople({ page: 0, pageSize: 25 });
    expect(read.ok).toBe(false);
    expect(ctx.store.getSnapshot().operation).toEqual({ status: 'idle' });

    await ctx.actions.advance(1);
    expect(ctx.fake.countOf('advance')).toBe(1);
    const snap = ctx.store.getSnapshot();
    expect(snap.operation).toEqual({ status: 'idle' });
    expect(snap.session.kind !== 'none' && snap.session.revision).toBe(1);
  });

  it('never overwrites an existing write failure or clears the unknown write block', async () => {
    const ctx = setup();
    await openWorld(ctx);
    ctx.fake.clearCalls();
    ctx.fake.handlers.advance = async () => ({
      ok: false,
      code: 'WORKER_TIMEOUT',
      dataStatus: 'unknown',
      message: '引擎响应超时',
      nextStep: '请重新打开存档核验',
    });
    await ctx.actions.advance(1);
    const failedBefore = ctx.store.getSnapshot().operation;
    expect(failedBefore).toMatchObject({ status: 'failed', code: 'WORKER_TIMEOUT', dataStatus: 'unknown' });
    const snap = ctx.store.getSnapshot();
    const watcher = watchNotifications(ctx.store);

    const people = await ctx.actions.readPeople({ page: 0, pageSize: 25 });
    expect(people.ok).toBe(true);
    ctx.fake.handlers.readChronicle = async () => ({
      ok: false,
      code: 'READ_UNKNOWN',
      dataStatus: 'unknown',
      message: '读取状态无法确认',
      nextStep: '重新读取',
    });
    const chronicle = await ctx.actions.readChronicle({ page: 0, pageSize: 25 });
    expect(chronicle.ok).toBe(false);
    if (!chronicle.ok) expect(chronicle.code).toBe('READ_UNKNOWN');

    expect(watcher.count).toBe(0);
    expect(ctx.store.getSnapshot()).toBe(snap);
    const advanceCalls = ctx.fake.countOf('advance');
    await ctx.actions.advance(1);
    await ctx.actions.save('不应写入');
    expect(ctx.fake.countOf('advance')).toBe(advanceCalls);
    expect(ctx.fake.countOf('saveWorld')).toBe(0);
    expect(ctx.store.getSnapshot().operation).toMatchObject({ status: 'failed', code: 'DATA_UNKNOWN', dataStatus: 'unknown' });
  });

  it('returns port failures verbatim across all data statuses for all three reads', async () => {
    for (const dataStatus of ['saved', 'unchanged', 'unknown'] as const) {
      const ctx = setup();
      await openWorld(ctx);
      ctx.fake.clearCalls();
      const watcher = watchNotifications(ctx.store);
      const failure = {
        ok: false as const,
        code: `READ_${dataStatus.toUpperCase()}`,
        dataStatus,
        message: `读取失败-${dataStatus}`,
        nextStep: '重新读取同一数据',
      };
      ctx.fake.handlers.readPeople = async () => failure;
      ctx.fake.handlers.readPerson = async () => failure;
      ctx.fake.handlers.readChronicle = async () => failure;
      expect(await ctx.actions.readPeople({ page: 0, pageSize: 25 })).toEqual(failure);
      expect(await ctx.actions.readPerson('character_000001', { developer: false })).toEqual(failure);
      expect(await ctx.actions.readChronicle({ page: 0, pageSize: 25 })).toEqual(failure);
      expect(watcher.count).toBe(0);
      expect(ctx.fake.writeCalls()).toEqual([]);
    }
  });

  it('captures unexpected port throws as UI_UNEXPECTED/unknown without rejecting or changing the store', async () => {
    const ctx = setup();
    await openWorld(ctx);
    ctx.fake.clearCalls();
    const watcher = watchNotifications(ctx.store);
    const snap = ctx.store.getSnapshot();
    const boom = async (): Promise<never> => {
      throw new Error('read boom');
    };
    ctx.fake.handlers.readPeople = boom;
    ctx.fake.handlers.readPerson = boom;
    ctx.fake.handlers.readChronicle = boom;
    const results = [
      await ctx.actions.readPeople({ page: 0, pageSize: 25 }),
      await ctx.actions.readPerson('character_000001', { developer: false }),
      await ctx.actions.readChronicle({ page: 0, pageSize: 25 }),
    ];
    for (const result of results) {
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.code).toBe('UI_UNEXPECTED');
      expect(result.dataStatus).toBe('unknown');
      expect(result.message).toContain('read boom');
      expect(result.nextStep.length).toBeGreaterThan(0);
    }
    expect(watcher.count).toBe(0);
    expect(ctx.store.getSnapshot()).toBe(snap);
    expect(ctx.fake.writeCalls()).toEqual([]);
  });
});

describe('UiActions read facades: staleness on session and revision changes', () => {
  it('returns STALE for late success and late failure when the session is replaced, reopened, disposed or its revision changes', async () => {
    for (const transition of ['replace', 'reopen', 'dispose', 'advance'] as const) {
      for (const readKind of ['people', 'chronicle', 'person'] as const) {
        for (const late of ['success', 'failure'] as const) {
          await runLateCase(transition, readKind, late);
        }
      }
    }
  });

  it('returns STALE for out-of-scope or older-revision DTOs and keeps a newer DTO revision without touching the store', async () => {
    const ctx = setup();
    const scope = await openWorld(ctx);
    ctx.fake.clearCalls();
    await ctx.actions.advance(1);
    await ctx.actions.advance(1);
    await ctx.actions.advance(1);
    const snap = ctx.store.getSnapshot();
    if (snap.session.kind === 'none') throw new Error('expected session');
    expect(snap.session.revision).toBe(3);
    const watcher = watchNotifications(ctx.store);
    const otherBranch: SessionScope = { engine: 'm9', worldId: scope.worldId, branchId: 'other' };
    const otherWorld: SessionScope = { engine: 'm9', worldId: 'world_other', branchId: MAIN };

    ctx.fake.handlers.readPeople = async () => ({
      ok: true, value: peoplePageOf(otherBranch, { page: 0, pageSize: 25 }, 3),
    });
    expectStale(await ctx.actions.readPeople({ page: 0, pageSize: 25 }));
    ctx.fake.handlers.readPeople = async () => ({
      ok: true, value: peoplePageOf(otherWorld, { page: 0, pageSize: 25 }, 3),
    });
    expectStale(await ctx.actions.readPeople({ page: 0, pageSize: 25 }));
    ctx.fake.handlers.readPeople = async () => ({
      ok: true, value: peoplePageOf(scope, { page: 0, pageSize: 25 }, 2),
    });
    expectStale(await ctx.actions.readPeople({ page: 0, pageSize: 25 }));

    ctx.fake.handlers.readChronicle = async () => ({ ok: true, value: chroniclePageOf(scope, 2) });
    expectStale(await ctx.actions.readChronicle({ page: 0, pageSize: 25 }));
    ctx.fake.handlers.readChronicle = async () => ({ ok: true, value: chroniclePageOf(otherWorld, 3) });
    expectStale(await ctx.actions.readChronicle({ page: 0, pageSize: 25 }));

    ctx.fake.handlers.readPerson = async () => ({ ok: true, value: detailOf(scope, 2) });
    expectStale(await ctx.actions.readPerson('character_000001', { developer: false }));
    ctx.fake.handlers.readPerson = async () => ({ ok: true, value: detailOf(otherBranch, 3) });
    expectStale(await ctx.actions.readPerson('character_000001', { developer: false }));
    ctx.fake.handlers.readPerson = async () => ({ ok: true, value: null });
    expect(await ctx.actions.readPerson('character_000001', { developer: false })).toEqual({ ok: true, value: null });

    ctx.fake.handlers.readPeople = async () => ({
      ok: true, value: peoplePageOf(scope, { page: 0, pageSize: 25 }, 9),
    });
    const newer = await ctx.actions.readPeople({ page: 0, pageSize: 25 });
    expect(newer.ok).toBe(true);
    if (newer.ok) expect(newer.value.revision).toBe(9);
    expect(ctx.store.getSnapshot()).toBe(snap);
    expect(watcher.count).toBe(0);
  });
});

describe('UiActions read facades: developer gating for readPerson', () => {
  it('passes developer only when options, snapshot and prefs all agree', async () => {
    for (const optionsDeveloper of [false, true]) {
      for (const snapshotDeveloper of [false, true]) {
        for (const prefsDeveloper of [false, true]) {
          const ctx = setup();
          await openWorld(ctx);
          ctx.store.setState((current) => ({
            ...current,
            developer: snapshotDeveloper,
            prefs: { ...current.prefs, developer: prefsDeveloper },
          }));
          const seen: boolean[] = [];
          ctx.fake.handlers.readPerson = async (_scope, _characterId, options) => {
            seen.push(options.developer);
            return { ok: true, value: null };
          };
          const result = await ctx.actions.readPerson('character_000001', { developer: optionsDeveloper });
          expect(result).toEqual({ ok: true, value: null });
          expect(seen).toEqual([optionsDeveloper && snapshotDeveloper && prefsDeveloper]);
        }
      }
    }
  });

  it('returns STALE when developer mode toggles while readPerson is pending (DTO, null and failure alike)', async () => {
    for (const late of ['dto', 'null', 'failure'] as const) {
      const ctx = setup();
      const scope = await openWorld(ctx);
      ctx.actions.setPref('developer', true);
      const gate = deferred<PortResult<PersonDetailDto | null>>();
      const seen: boolean[] = [];
      ctx.fake.handlers.readPerson = async (_scope, _characterId, options) => {
        seen.push(options.developer);
        return gate.promise;
      };
      const pending = ctx.actions.readPerson('character_000001', { developer: true });
      expect(seen).toEqual([true]);
      ctx.actions.setPref('developer', false);
      const watcher = watchNotifications(ctx.store);
      const snapshotBefore = ctx.store.getSnapshot();
      gate.resolve(late === 'dto'
        ? {
          ok: true,
          value: detailOf(scope, 0, {
            developer: {
              goalIds: ['goal_1'],
              genes: {},
              utility: [],
              attributes: {},
              skills: {},
              aptitudeBP: 100,
            },
          }),
        }
        : late === 'null'
          ? { ok: true, value: null }
          : {
            ok: false,
            code: 'READ_FAILED',
            dataStatus: 'unknown',
            message: '读取失败',
            nextStep: '重新读取',
          });
      expectStale(await pending);
      expect(watcher.count).toBe(0);
      expect(ctx.store.getSnapshot()).toBe(snapshotBefore);
    }
  });
});

describe('UiActions read facades: fast-check properties', () => {
  const peopleOp = fc.record({
    page: fc.oneof(fc.integer({ min: -2, max: 4 }), fc.constant(1.5)),
    pageSize: fc.oneof(fc.integer({ min: 0, max: 52 }), fc.constant(2.5)),
    search: fc.option(fc.string({ maxLength: 130 }), { nil: undefined }),
    aliveOnly: fc.option(fc.boolean(), { nil: undefined }),
  }).map((query) => ({ kind: 'people' as const, query: query as unknown as PeoplePageQuery }));

  const chronicleOp = fc.record({
    page: fc.oneof(fc.integer({ min: -2, max: 3 }), fc.constant(-0.5)),
    pageSize: fc.oneof(fc.integer({ min: 0, max: 52 }), fc.constant(1.5)),
    monthFrom: fc.option(fc.oneof(fc.integer({ min: -1, max: 120000 }), fc.constant(0.5)), { nil: undefined }),
    monthTo: fc.option(fc.oneof(fc.integer({ min: -1, max: 120000 }), fc.constant(0.5)), { nil: undefined }),
    characterId: fc.option(fc.string({ maxLength: 70 }), { nil: undefined }),
    type: fc.option(fc.string({ maxLength: 70 }), { nil: undefined }),
  }).map((query) => ({ kind: 'chronicle' as const, query: query as unknown as ChroniclePageQuery }));

  const personOp = fc.record({
    characterId: fc.string({ maxLength: 70 }),
    developer: fc.oneof(fc.boolean(), fc.constant('yes')),
  }).map((op) => ({
    kind: 'person' as const,
    characterId: op.characterId,
    options: { developer: op.developer } as unknown as PersonDetailOptions,
  }));

  const readOpArb = fc.oneof(peopleOp, chronicleOp, personOp);

  it('property: generated query and read sequences never mutate inputs, never notify the store and never call the write API', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(readOpArb, { maxLength: 6 }), async (ops) => {
        const ctx = setup();
        await openWorld(ctx);
        ctx.fake.clearCalls();
        const watcher = watchNotifications(ctx.store);
        const snapshotBefore = JSON.stringify(ctx.store.getSnapshot());
        let expectedPeople = 0;
        let expectedPerson = 0;
        let expectedChronicle = 0;
        for (const op of ops) {
          const inputJson = JSON.stringify(op);
          const result: PortResult<unknown> = op.kind === 'people'
            ? await ctx.actions.readPeople(op.query)
            : op.kind === 'chronicle'
              ? await ctx.actions.readChronicle(op.query)
              : await ctx.actions.readPerson(op.characterId, op.options);
          expect(JSON.stringify(op)).toBe(inputJson);
          expect(typeof result.ok).toBe('boolean');
          if (result.ok) {
            if (op.kind === 'people') expectedPeople += 1;
            else if (op.kind === 'chronicle') expectedChronicle += 1;
            else expectedPerson += 1;
          } else {
            expect(result.code.length).toBeGreaterThan(0);
            expect(result.message.length).toBeGreaterThan(0);
            expect(result.nextStep.length).toBeGreaterThan(0);
            if (result.code !== 'INVALID_QUERY') {
              if (op.kind === 'people') expectedPeople += 1;
              else if (op.kind === 'chronicle') expectedChronicle += 1;
              else expectedPerson += 1;
            }
          }
        }
        expect(ctx.fake.countOf('readPeople')).toBe(expectedPeople);
        expect(ctx.fake.countOf('readPerson')).toBe(expectedPerson);
        expect(ctx.fake.countOf('readChronicle')).toBe(expectedChronicle);
        expect(ctx.fake.writeCalls()).toEqual([]);
        expect(watcher.count).toBe(0);
        expect(JSON.stringify(ctx.store.getSnapshot())).toBe(snapshotBefore);
      }),
      { numRuns: 30 },
    );
  });

  it('property: any late read result across a session transition is STALE and leaves the store untouched', async () => {
    const transitionArb = fc.constantFrom<Transition>('replace', 'reopen', 'dispose', 'advance');
    const readKindArb = fc.constantFrom<ReadKind>('people', 'chronicle', 'person');
    const lateArb = fc.constantFrom<LateKind>('success', 'failure');
    await fc.assert(
      fc.asyncProperty(transitionArb, readKindArb, lateArb, async (transition, readKind, late) => {
        await runLateCase(transition, readKind, late);
      }),
      { numRuns: 12 },
    );
  });
});

describe('M11 reads: readDomain and preflight are store-free facades over the active session', () => {
  function minimalPort() {
    const calls: string[] = [];
    const port: UiPort & { lockState(scope: SessionScope): LockState } = {
      capabilities: (): readonly CapabilityLabel[] => ['career-combat', 'civilization'],
      lockState: (): LockState => 'owned',
      async createWorld(input) {
        calls.push(`createWorld:${input.engine}`);
        const scope: SessionScope = { engine: input.engine, worldId: 'world_m6', branchId: MAIN };
        return { ok: true, value: { scope, revision: 0, dashboard: dash(scope, 0, 0) } };
      },
      async loadWorld() { calls.push('loadWorld'); return { ok: false, code: 'X', dataStatus: 'unchanged', message: 'x', nextStep: 'x' }; },
      async advance() { calls.push('advance'); return { ok: false, code: 'X', dataStatus: 'unchanged', message: 'x', nextStep: 'x' }; },
      async cancelAdvance() { return { ok: false, code: 'X', dataStatus: 'unchanged', message: 'x', nextStep: 'x' }; },
      async saveWorld() { return { ok: false, code: 'X', dataStatus: 'unchanged', message: 'x', nextStep: 'x' }; },
      async exportWorld() { return { ok: false, code: 'X', dataStatus: 'unchanged', message: 'x', nextStep: 'x' }; },
      async preflightImport() { return { ok: false, code: 'X', dataStatus: 'unchanged', message: 'x', nextStep: 'x' }; },
      async importWorld() { return { ok: false, code: 'X', dataStatus: 'unchanged', message: 'x', nextStep: 'x' }; },
      async readPeople() { calls.push('readPeople'); return { ok: true, value: { scope: { engine: 'm6', worldId: 'world_m6', branchId: MAIN }, revision: 0, page: 0, pageSize: 10, total: 0, hasNext: false, characters: [] } as unknown as PeoplePageDto }; },
      async readPerson() { return { ok: true, value: null }; },
      async readChronicle() { return { ok: true, value: { scope: { engine: 'm6', worldId: 'world_m6', branchId: MAIN }, revision: 0, page: 0, pageSize: 10, total: 0, hasNext: false, monthFrom: null, monthTo: null, characterId: null, type: null, archiveFloor: 1, legacyUnavailable: 0, items: [] } as unknown as ChroniclePageDto }; },
      async execute() { calls.push('execute'); return { ok: false, code: 'X', dataStatus: 'unchanged', message: 'x', nextStep: 'x' }; },
      async preflight(_scope) {
        calls.push('preflight');
        return { ok: true, value: { revision: 0, allowed: true, reason: null, caution: null, odds: { kind: 'none' } } };
      },
      async readDomain<K extends DomainKind>(
        scope: SessionScope | null,
        query: DomainQuery<K>,
      ): Promise<PortResult<DomainDto<K>>> {
        calls.push(`readDomain:${query.kind}:${scope === null ? 'null' : scope.engine}`);
        return {
          ok: true,
          value: { domain: query.kind, scope, revision: 0, targets: [], actions: [] } as unknown as DomainDto<K>,
        };
      },
      async manage() { return { ok: false, code: 'X', dataStatus: 'unchanged', message: 'x', nextStep: 'x' }; },
      async listCatalog() { return { ok: true, value: [] }; },
      async registerCatalogEntry(entry) { return { ok: true, value: { key: `${entry.engine}/${entry.worldId}/${entry.branchId}`, ...entry, uiFormat: 1 } }; },
      async removeCatalogEntry() { return { ok: true, value: undefined }; },
      async dispose() { calls.push('dispose'); },
    };
    void WRITE_PORT_METHODS;
    return { port, calls };
  }

  it('session-free domain reads skip the session and never touch store or operation state', async () => {
    const fake = minimalPort();
    const store = createUiStore();
    const actions = createUiActions({ port: fake.port, store, navigate: () => undefined, prefsStorage: { read: () => null, write: () => undefined }, now: () => 10 });
    const before = store.getSnapshot();
    const result = await actions.readDomain({ kind: 'mods' });
    expect(result.ok).toBe(true);
    expect(store.getSnapshot()).toBe(before);
    expect(fake.calls).toEqual(['readDomain:mods:null']);
  });

  it('preflight and bound domain reads return DTOs without any store write or write-port call', async () => {
    const fake = minimalPort();
    const store = createUiStore();
    const actions = createUiActions({ port: fake.port, store, navigate: () => undefined, prefsStorage: { read: () => null, write: () => undefined }, now: () => 10 });
    await actions.createWorld({ engine: 'm6', name: '天下', seed: 's', professionId: 'p' });
    const before = store.getSnapshot();
    const beforeJson = JSON.stringify(before);
    const preflight = await actions.preflight({ kind: 'start_training', skillId: 'taijutsu' });
    expect(preflight.ok).toBe(true);
    const domain = await actions.readDomain({ kind: 'skills' });
    expect(domain.ok).toBe(true);
    expect(JSON.stringify(store.getSnapshot())).toBe(beforeJson);
    expect(store.getSnapshot()).toBe(before);
    expect(fake.calls).not.toContain('execute');
    expect(fake.calls).toContain('preflight');
    expect(fake.calls).toContain('readDomain:skills:m6');
  });
});
