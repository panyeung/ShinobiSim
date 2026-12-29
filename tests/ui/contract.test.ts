import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type {
  AdvanceOutcome,
  ArchiveGapDto,
  CapabilityLabel,
  CharacterLifeStatus,
  ChroniclePageDto,
  ChroniclePageQuery,
  CreateWorldInput,
  DashboardDto,
  EngineId,
  HealthSummaryDto,
  IntentOutcome,
  LockState,
  ManageOp,
  ManageOutcome,
  NarrativeEventDto,
  Notice,
  OperationState,
  PageProps,
  PeoplePageDto,
  PeoplePageQuery,
  PersonDetailDto,
  PersonDetailOptions,
  PersonDeveloperDto,
  PersonSummaryDto,
  PersonUtilityDto,
  PopulationSummaryDto,
  PreflightOdds,
  PreflightResult,
  Route,
  RouteId,
  SessionScope,
  UiCatalogEntryV1,
  UiPrefs,
  UiSaveEnvelopeV1,
  UiSession,
  UiSnapshot,
  UiStore,
} from '../../src/ui/model';
import { DOMAIN_KINDS } from '../../src/ui/domains';
import type {
  DomainActionDto,
  DomainDto,
  DomainKind,
  DomainQuery,
} from '../../src/ui/domains';
import { INTENT_CAPABILITY_TABLE } from '../../src/ui/intents';
import type {
  DeveloperIntent,
  IntentCapabilityEntry,
  IntentKind,
  OrdinaryIntent,
  UiIntent,
} from '../../src/ui/intents';
import type { DataStatus, ImportPreview, PortResult, UiActions, UiPort } from '../../src/ui/adapters/port';
import {
  createUiStore,
  DEFAULT_UI_PREFS,
  UI_CATALOG_FORMAT,
  UI_PREFS_STORAGE_KEY,
  UI_SAVE_FORMAT,
} from '../../src/ui/store';

const engineId: EngineId = 'm9';
const capabilities: readonly CapabilityLabel[] = ['standard-legacy'];
const lockState: LockState = 'owned';
const lifeStatus: CharacterLifeStatus = 'living';

const sampleScope: SessionScope = { engine: engineId, worldId: 'world_a', branchId: 'main' };
const sampleHealth: HealthSummaryDto = { vitality: 800, energy: 600, injuryCount: 1, captive: false };
const samplePerson: PersonSummaryDto = {
  characterId: 'character_000001',
  name: '沈青',
  ageMonths: 240,
  lifeStatus,
  locationId: 'province_01',
  locationName: '霜原',
  professionId: 'profession_swordsman',
  professionLabel: '剑客',
  health: sampleHealth,
};
const sampleEvent: NarrativeEventDto = {
  eventId: 'event_000001',
  sequence: 1,
  month: 0,
  type: 'character_born',
  title: '沈青出生',
  detail: '霜原迎来了新的生命。',
  characterIds: ['character_000001'],
};
const sampleArchiveGap: ArchiveGapDto = { archiveFloor: 1, legacyUnavailable: 0, complete: true };
const samplePopulation: PopulationSummaryDto = {
  livingCharacters: 12,
  totalCharacters: 30,
  settlementPopulation: 1200,
};
const sampleDashboard: DashboardDto = {
  scope: sampleScope,
  revision: 3,
  month: 12,
  controlledCharacterId: samplePerson.characterId,
  controlledCharacter: samplePerson,
  controlledActivityLabel: '修行',
  population: samplePopulation,
  recentEvents: [sampleEvent],
  archiveGap: sampleArchiveGap,
};
const peopleQuery: PeoplePageQuery = { page: 0, pageSize: 25, search: '沈', aliveOnly: true };
const samplePeoplePage: PeoplePageDto = {
  scope: sampleScope,
  revision: 3,
  page: 0,
  pageSize: 25,
  total: 1,
  hasNext: false,
  items: [samplePerson],
};
const sampleUtility: PersonUtilityDto = { kind: 'goal', id: 'goal_1', score: 120, month: 12 };
const sampleDeveloper: PersonDeveloperDto = {
  goalIds: ['goal_1'],
  genes: { trait_fire: [120, 380] },
  utility: [sampleUtility],
  attributes: { strength: 500 },
  skills: { sword: { xp: 100 } },
  aptitudeBP: 10000,
};
const personOptions: PersonDetailOptions = { developer: true };
const samplePersonDetail: PersonDetailDto = {
  scope: sampleScope,
  revision: 3,
  characterId: samplePerson.characterId,
  name: samplePerson.name,
  ageMonths: samplePerson.ageMonths,
  lifeStatus: 'living',
  deathMonth: null,
  deathCause: null,
  locationId: samplePerson.locationId,
  locationName: samplePerson.locationName,
  professionId: samplePerson.professionId,
  professionLabel: samplePerson.professionLabel,
  health: sampleHealth,
  activityLabel: '修行',
  developer: sampleDeveloper,
};
const chronicleQuery: ChroniclePageQuery = {
  page: 0,
  pageSize: 50,
  monthFrom: 0,
  monthTo: 12,
  characterId: samplePerson.characterId,
  type: 'character_born',
};
const sampleChronicle: ChroniclePageDto = {
  scope: sampleScope,
  revision: 3,
  page: 0,
  pageSize: 50,
  total: 1,
  hasNext: false,
  monthFrom: 0,
  monthTo: 12,
  characterId: samplePerson.characterId,
  type: 'character_born',
  archiveFloor: 1,
  legacyUnavailable: 0,
  items: [sampleEvent],
};
const sampleCatalogEntry: UiCatalogEntryV1 = {
  key: 'm9/world_a/main',
  engine: 'm9',
  worldId: 'world_a',
  branchId: 'main',
  label: '霜原纪事',
  lastOpenedAt: 1_700_000_000_000,
  lastSavedAt: 1_700_000_000_000,
  uiFormat: 1,
};
const sampleEnvelope: UiSaveEnvelopeV1 = {
  format: 'shinobi-ui-save',
  formatVersion: 1,
  engine: 'm9',
  label: '霜原纪事',
  sourceBranchLabel: '主线',
  payloadEncoding: 'base64',
  payload: 'H4sIAAAA',
};
const samplePrefs: UiPrefs = DEFAULT_UI_PREFS;
const sampleNotice: Notice = { kind: 'success', message: '已保存', persistent: false };
const sampleRoute: Route = { id: 'menu', params: {} };
const sampleSession: UiSession = {
  kind: 'm9',
  epoch: 1,
  scope: sampleScope,
  capabilities,
  revision: 3,
  dashboard: sampleDashboard,
  lock: lockState,
};
const sampleSnapshot: UiSnapshot = {
  route: sampleRoute,
  session: sampleSession,
  operation: { status: 'idle' },
  notices: [sampleNotice],
  prefs: samplePrefs,
  catalog: [sampleCatalogEntry],
  selection: { characterId: samplePerson.characterId },
  developer: false,
};

function ok<T>(value: T): PortResult<T> {
  return { ok: true, value };
}

const sampleIntentOutcome: IntentOutcome = {
  revision: 4,
  dashboard: { ...sampleDashboard, revision: 4 },
  events: [sampleEvent],
};
const sampleAdvanceOutcome: AdvanceOutcome = {
  revision: 4,
  dashboard: { ...sampleDashboard, revision: 4 },
  outcome: 'interrupted',
  completedMonths: 3,
  pauseReason: 'CONTROLLED_CHARACTER_DIED',
};
const samplePreflight: PreflightResult = {
  revision: 3,
  allowed: false,
  reason: '当前无法行动',
  caution: '此行动可能中断',
  odds: { kind: 'chance', chanceBP: 6_250 },
};
const sampleManageOp: ManageOp = { kind: 'snapshot.create', label: '快照一' };
const sampleManageOutcome: ManageOutcome = {
  op: 'snapshot.create',
  switched: false,
  scope: sampleScope,
  revision: null,
  dashboard: null,
  label: '快照一',
  export: null,
};
const sampleMapQuery: DomainQuery<'map'> = { kind: 'map' };
const sampleMapDto: DomainDto<'map'> = {
  domain: 'map',
  scope: sampleScope,
  revision: 3,
  targets: [{ kind: 'province', id: 'province_01', label: '霜原' }],
  actions: [{ kind: 'start_free_travel', enabled: false, reason: '请选择一个省份。' }],
  provinces: [],
  controlledProvinceId: 'province_01',
  activeTravel: null,
};

function fakePort(): UiPort {
  const preview: ImportPreview = { engine: 'm9', label: '霜原纪事', sourceBranchLabel: '主线', bytes: 1024 };
  return {
    capabilities: () => ['standard-legacy'],
    createWorld: async () => ok({ scope: sampleScope, revision: 0, dashboard: sampleDashboard }),
    loadWorld: async () => ok({ revision: sampleDashboard.revision, dashboard: sampleDashboard }),
    advance: async () => ok(sampleAdvanceOutcome),
    cancelAdvance: async () => ok({ revision: sampleDashboard.revision, dashboard: sampleDashboard }),
    saveWorld: async () => ok({ savedAt: 1_700_000_000_000 }),
    exportWorld: async () => ok({ fileName: 'world.shinobi-ui.json', json: '{}' }),
    preflightImport: async () => ok(preview),
    importWorld: async () => ok({ scope: sampleScope, revision: 0, dashboard: sampleDashboard }),
    readPeople: async () => ok(samplePeoplePage),
    readPerson: async () => ok(null),
    readChronicle: async () => ok(sampleChronicle),
    execute: async () => ok(sampleIntentOutcome),
    preflight: async () => ok(samplePreflight),
    readDomain: async <K extends DomainKind>() => ok(sampleMapDto as DomainDto<K>),
    manage: async () => ok(sampleManageOutcome),
    listCatalog: async () => ok([sampleCatalogEntry]),
    registerCatalogEntry: async (entry) => ok({
      key: `${entry.engine}/${entry.worldId}/${entry.branchId}`,
      ...entry,
      uiFormat: 1,
    }),
    removeCatalogEntry: async () => ok(undefined),
    dispose: async () => undefined,
  };
}

function fakeActions(): UiActions {
  const preview: ImportPreview = { engine: 'm9', label: '霜原纪事', sourceBranchLabel: '主线', bytes: 1024 };
  return {
    init: async () => undefined,
    navigate: () => undefined,
    createWorld: async () => undefined,
    continueWorld: async () => undefined,
    advance: async () => undefined,
    cancelAdvance: async () => undefined,
    save: async () => undefined,
    exportSave: async () => null,
    preflightImport: async () => preview,
    confirmImport: async () => undefined,
    setPref: () => undefined,
    selectCharacter: () => undefined,
    dismissNotice: () => undefined,
    openLegacy: async () => undefined,
    retry: async () => undefined,
    dispose: async () => undefined,
    readPeople: async () => ok(samplePeoplePage),
    readPerson: async () => ok(null),
    readChronicle: async () => ok(sampleChronicle),
    execute: async () => ok(sampleIntentOutcome),
    preflight: async () => ok(samplePreflight),
    readDomain: async <K extends DomainKind>() => ok(sampleMapDto as DomainDto<K>),
    manage: async () => ok(sampleManageOutcome),
    removeCatalogEntry: async () => ok(undefined),
    refreshCatalog: async () => ok(undefined),
  };
}

describe('M10 UI contract: model DTOs and discriminated unions', () => {
  it('exposes the documented session, operation, prefs, catalog, envelope and route shapes', () => {
    const routeIds: readonly RouteId[] = [
      'menu', 'new', 'home', 'people', 'person', 'chronicle', 'saves', 'settings', 'developer',
    ];
    expect(routeIds).toHaveLength(9);
    expect(routeIds).toContain(sampleRoute.id);

    const scopeOf = (session: UiSession): SessionScope | null =>
      session.kind === 'none' ? null : session.scope;
    expect(scopeOf({ kind: 'none' })).toBeNull();
    expect(scopeOf(sampleSession)).toBe(sampleScope);
    expect(sampleSession.kind).toBe('m9');
    expect(sampleSession.capabilities).toEqual(['standard-legacy']);
    expect(sampleSession.lock).toBe('owned');

    const dataStatus: DataStatus = 'unknown';
    const operations: readonly OperationState[] = [
      { status: 'idle' },
      {
        status: 'running',
        id: 'op-1',
        label: '正在推进',
        progress: { completed: 1, total: 12 },
        cancelSupported: true,
      },
      {
        status: 'failed',
        code: 'STALE_REVISION',
        dataStatus,
        message: '推进被拒绝',
        nextStep: '重新载入后重试',
      },
    ];
    expect(operations.map((operation) => operation.status)).toEqual(['idle', 'running', 'failed']);

    expect(sampleDashboard.recentEvents.length).toBeLessThanOrEqual(50);
    expect(sampleDashboard.archiveGap).toEqual({ archiveFloor: 1, legacyUnavailable: 0, complete: true });
    expect(samplePeoplePage.items[0]).toBe(samplePerson);
    expect(samplePersonDetail.developer?.utility[0]).toEqual(sampleUtility);
    expect(sampleChronicle.archiveFloor).toBe(1);
    expect(sampleChronicle.legacyUnavailable).toBe(0);
    expect(sampleCatalogEntry.key).toBe('m9/world_a/main');
    expect(sampleCatalogEntry.uiFormat).toBe(1);
    expect(sampleEnvelope.format).toBe(UI_SAVE_FORMAT);
    expect(sampleEnvelope.formatVersion).toBe(1);
    expect(samplePrefs).toEqual({ schemaVersion: 1, developer: false, motion: 'system', helpSeen: false });
    expect(sampleNotice).toEqual({ kind: 'success', message: '已保存', persistent: false });
    expect(peopleQuery.pageSize).toBeLessThanOrEqual(50);
    expect(personOptions.developer).toBe(true);
    expect(chronicleQuery.monthFrom).toBe(0);
    expect(samplePopulation.totalCharacters).toBeGreaterThanOrEqual(samplePopulation.livingCharacters);
  });

  it('PageProps pairs snapshot and UiActions, and UiPort/UiActions expose the declared method surfaces', async () => {
    const port = fakePort();
    const actions = fakeActions();
    const props: PageProps = { snapshot: sampleSnapshot, actions };
    expect(props.snapshot).toBe(sampleSnapshot);
    expect(props.actions).toBe(actions);

    const portMethods: readonly (keyof UiPort)[] = [
      'capabilities',
      'createWorld',
      'loadWorld',
      'advance',
      'cancelAdvance',
      'saveWorld',
      'exportWorld',
      'preflightImport',
      'importWorld',
      'readPeople',
      'readPerson',
      'readChronicle',
      'execute',
      'preflight',
      'readDomain',
      'manage',
      'listCatalog',
      'registerCatalogEntry',
      'removeCatalogEntry',
      'dispose',
    ];
    for (const method of portMethods) expect(typeof port[method]).toBe('function');

    const actionMethods: readonly (keyof UiActions)[] = [
      'init',
      'navigate',
      'createWorld',
      'continueWorld',
      'advance',
      'cancelAdvance',
      'save',
      'exportSave',
      'preflightImport',
      'confirmImport',
      'setPref',
      'selectCharacter',
      'dismissNotice',
      'openLegacy',
      'retry',
      'dispose',
      'readPeople',
      'readPerson',
      'readChronicle',
      'execute',
      'preflight',
      'readDomain',
      'manage',
      'removeCatalogEntry',
      'refreshCatalog',
    ];
    for (const method of actionMethods) expect(typeof actions[method]).toBe('function');

    // Exact catalog-facade signatures: (key: string) / () → Promise<PortResult<void>>.
    type AssertExact<Actual, Expected> = [Actual] extends [Expected]
      ? [Expected] extends [Actual] ? true : never
      : never;
    const removeSignature: AssertExact<
      UiActions['removeCatalogEntry'],
      (key: string) => Promise<PortResult<void>>
    > = true;
    const refreshSignature: AssertExact<
      UiActions['refreshCatalog'],
      () => Promise<PortResult<void>>
    > = true;
    expect(removeSignature).toBe(true);
    expect(refreshSignature).toBe(true);
    const removeCatalogEntry: UiActions['removeCatalogEntry'] = actions.removeCatalogEntry;
    const refreshCatalog: UiActions['refreshCatalog'] = actions.refreshCatalog;
    expect(await removeCatalogEntry('m9/world_a/main')).toEqual({ ok: true, value: undefined });
    expect(await refreshCatalog()).toEqual({ ok: true, value: undefined });

    const preview: ImportPreview = { engine: 'm9', label: '霜原纪事', sourceBranchLabel: '主线', bytes: 2048 };
    expect(preview.bytes).toBe(2048);

    const failed: PortResult<DashboardDto> = {
      ok: false,
      code: 'STALE',
      dataStatus: 'unchanged',
      message: '世界已变化',
      nextStep: '重新载入后重试',
    };
    expect(failed.ok).toBe(false);
    if (!failed.ok) expect(failed.dataStatus).toBe('unchanged');
  });
});

describe('M10 UI store: immutable external store container', () => {
  it('starts with the documented defaults and exposes the single-source constants', () => {
    const store: UiStore = createUiStore();
    const snapshot = store.getSnapshot();
    expect(snapshot.route).toEqual({ id: 'menu', params: {} });
    expect(snapshot.session).toEqual({ kind: 'none' });
    expect(snapshot.operation).toEqual({ status: 'idle' });
    expect(snapshot.notices).toEqual([]);
    expect(snapshot.prefs).toBe(DEFAULT_UI_PREFS);
    expect(snapshot.prefs.developer).toBe(false);
    expect(snapshot.prefs.motion).toBe('system');
    expect(snapshot.catalog).toEqual([]);
    expect(snapshot.selection).toEqual({ characterId: null });
    expect(snapshot.developer).toBe(false);
    expect(UI_PREFS_STORAGE_KEY).toBe('shinobi-ui-prefs-v1');
    expect(UI_CATALOG_FORMAT).toBe('shinobi-ui-catalog-v1');
    expect(UI_SAVE_FORMAT).toBe('shinobi-ui-save');
  });

  it('merges initial overrides over the defaults', () => {
    const store = createUiStore({
      route: { id: 'settings', params: { tab: 'general' } },
      developer: true,
      prefs: { ...DEFAULT_UI_PREFS, developer: true, motion: 'reduced' },
      catalog: [sampleCatalogEntry],
      selection: { characterId: samplePerson.characterId },
    });
    const snapshot = store.getSnapshot();
    expect(snapshot.route).toEqual({ id: 'settings', params: { tab: 'general' } });
    expect(snapshot.developer).toBe(true);
    expect(snapshot.prefs).toEqual({ schemaVersion: 1, developer: true, motion: 'reduced', helpSeen: false });
    expect(snapshot.catalog).toEqual([sampleCatalogEntry]);
    expect(snapshot.selection).toEqual({ characterId: samplePerson.characterId });
    expect(snapshot.session).toEqual({ kind: 'none' });
  });

  it('setState replaces the snapshot immutably and subscribe/unsubscribe isolates listeners', () => {
    const store = createUiStore();
    const initial = store.getSnapshot();
    const seen: UiSnapshot[] = [];
    let secondCount = 0;
    const unsubscribeFirst = store.subscribe((snapshot) => seen.push(snapshot));
    const unsubscribeSecond = store.subscribe(() => {
      secondCount += 1;
    });

    store.setState((current) => ({
      ...current,
      developer: true,
      prefs: { ...current.prefs, developer: true },
    }));
    const next = store.getSnapshot();
    expect(next).not.toBe(initial);
    expect(initial.developer).toBe(false);
    expect(initial.prefs.developer).toBe(false);
    expect(next.developer).toBe(true);
    expect(next.prefs.developer).toBe(true);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toBe(next);
    expect(secondCount).toBe(1);

    unsubscribeFirst();
    unsubscribeFirst();
    store.setState((current) => ({ ...current, route: { id: 'home', params: {} } }));
    expect(seen).toHaveLength(1);
    expect(secondCount).toBe(2);

    unsubscribeSecond();
    store.setState((current) => ({ ...current, developer: false }));
    expect(seen).toHaveLength(1);
    expect(secondCount).toBe(2);

    const current = store.getSnapshot();
    store.setState((snapshot) => snapshot);
    expect(store.getSnapshot()).toBe(current);
  });

  it('fast-check property: every update produces a new snapshot without mutating prior snapshots', () => {
    const updateArb = fc.record({
      developer: fc.boolean(),
      motion: fc.constantFrom<'system' | 'reduced'>('system', 'reduced'),
      routeId: fc.constantFrom<RouteId>('menu', 'home', 'people', 'settings'),
    });
    fc.assert(
      fc.property(fc.array(updateArb, { maxLength: 8 }), (updates) => {
        const store: UiStore = createUiStore();
        const history: { snapshot: UiSnapshot; json: string }[] = [];
        const remember = (): void => {
          const snapshot = store.getSnapshot();
          history.push({ snapshot, json: JSON.stringify(snapshot) });
        };
        remember();
        let notifications = 0;
        store.subscribe(() => {
          notifications += 1;
        });
        for (const update of updates) {
          store.setState((snapshot) => ({
            ...snapshot,
            developer: update.developer,
            route: { id: update.routeId, params: snapshot.route.params },
            prefs: { ...snapshot.prefs, developer: update.developer, motion: update.motion },
          }));
          const current = store.getSnapshot();
          expect(current).not.toBe(history[history.length - 1]!.snapshot);
          for (const prior of history) {
            expect(JSON.stringify(prior.snapshot)).toBe(prior.json);
          }
          remember();
        }
        expect(notifications).toBe(updates.length);
      }),
      { numRuns: 25 },
    );
  });
});

describe('M11 C1 contract: frozen port, intents, domains and outcomes', () => {
  type AssertExact<Actual, Expected> = [Actual] extends [Expected]
    ? [Expected] extends [Actual] ? true : never
    : never;
  type AssertAssignable<From, To> = From extends To ? true : never;

  type IntentTableEntry = (typeof INTENT_CAPABILITY_TABLE)[number];
  type IntentTableKind = IntentTableEntry['kind'];
  type IntentTableOrdinaryKind = Extract<IntentTableEntry, { readonly developer: false }>['kind'];
  type IntentTableDeveloperKind = Extract<IntentTableEntry, { readonly developer: true }>['kind'];
  // Compile-time bidirectional union ↔ table kind equality (no casts): adding a
  // kind to only one side turns the assertion into `never` and fails tsc.
  const ordinaryUnionExact: AssertExact<OrdinaryIntent['kind'], IntentTableOrdinaryKind> = true;
  const developerUnionExact: AssertExact<DeveloperIntent['kind'], IntentTableDeveloperKind> = true;
  const uiUnionExact: AssertExact<UiIntent['kind'], IntentTableKind> = true;
  const intentKindExact: AssertExact<IntentKind, IntentTableKind> = true;

  type M6Input = Extract<CreateWorldInput, { engine: 'm6' }>;
  type M9Input = Extract<CreateWorldInput, { engine: 'm9' }>;
  const m6Assignable: AssertAssignable<
    { engine: 'm6'; name: string; seed: string; professionId: string },
    M6Input
  > = true;
  const m9Historical: AssertAssignable<
    { engine: 'm9'; name: string; seed: string; professionId: null; historicalStartMonths: 60 },
    M9Input
  > = true;
  const m9Scenario: AssertAssignable<
    { engine: 'm9'; name: string; seed: string; professionId: null; scenarioId: 'standard' },
    M9Input
  > = true;
  type M9RejectsHistoricalAndScenario = {
    engine: 'm9'; name: string; seed: string; professionId: null;
    historicalStartMonths: 60; scenarioId: 'standard';
  } extends CreateWorldInput ? never : true;
  const m9RejectsBoth: M9RejectsHistoricalAndScenario = true;
  type M6NeedsProfession = {
    engine: 'm6'; name: string; seed: string;
  } extends CreateWorldInput ? never : true;
  const m6NeedsProfession: M6NeedsProfession = true;

  type ManageKinds = ManageOp['kind'];
  type ExpectedManageKinds =
    | 'snapshot.create' | 'snapshot.delete' | 'snapshot.restore'
    | 'branch.create' | 'branch.rename' | 'branch.delete' | 'branch.open'
    | 'mod.install' | 'mod.enable' | 'mod.disable' | 'mod.remove' | 'mod.export';
  const manageKindsExact: AssertExact<ManageKinds, ExpectedManageKinds> = true;
  const snapshotOps: readonly ManageOp[] = [
    { kind: 'snapshot.create', label: '快照一' },
    { kind: 'snapshot.delete', snapshotId: 'snap_1' },
    { kind: 'snapshot.restore', snapshotId: 'snap_1', label: '恢复分支' },
  ];
  const branchOps: readonly ManageOp[] = [
    { kind: 'branch.create', label: '新分支', from: { kind: 'head' } },
    { kind: 'branch.create', label: '新分支', from: { kind: 'snapshot', snapshotId: 'snap_1' } },
    { kind: 'branch.rename', branchId: 'branch_1', label: '改名' },
    { kind: 'branch.delete', branchId: 'branch_1' },
    { kind: 'branch.open', branchId: 'branch_1' },
  ];
  const modOps: readonly ManageOp[] = [
    { kind: 'mod.install', base64: 'bW9k', fileName: 'mod.zip' },
    { kind: 'mod.enable', modId: 'mod_1' },
    { kind: 'mod.disable', modId: 'mod_1' },
    { kind: 'mod.remove', modId: 'mod_1' },
    { kind: 'mod.export', modId: 'mod_1' },
  ];

  const advanceOutcomeExact: AssertExact<AdvanceOutcome['outcome'], 'completed' | 'cancelled' | 'interrupted'> = true;
  const pauseReasonExact: AssertExact<AdvanceOutcome['pauseReason'], 'CONTROLLED_CHARACTER_DIED' | 'FOCUSED_CHARACTER_DIED' | null> = true;
  const outcomeKeysExact: AssertExact<
    keyof AdvanceOutcome,
    'revision' | 'dashboard' | 'outcome' | 'completedMonths' | 'pauseReason'
  > = true;
  const intentOutcomeKeysExact: AssertExact<keyof IntentOutcome, 'revision' | 'dashboard' | 'events'> = true;
  const preflightKeysExact: AssertExact<
    keyof PreflightResult,
    'revision' | 'allowed' | 'reason' | 'caution' | 'odds'
  > = true;
  const oddsKinds: readonly PreflightOdds['kind'][] = ['none', 'chance', 'outcomes', 'multi-step'];
  const oddsSamples: readonly PreflightOdds[] = [
    { kind: 'none' },
    { kind: 'chance', chanceBP: 5_000 },
    { kind: 'outcomes', outcomes: [{ outcome: 'success', label: '成功', chanceBP: 6_000 }] },
    { kind: 'multi-step' },
  ];
  const manageOutcomeKeysExact: AssertExact<
    keyof ManageOutcome,
    'op' | 'switched' | 'scope' | 'revision' | 'dashboard' | 'label' | 'export'
  > = true;

  const ordinary: OrdinaryIntent = { kind: 'start_free_travel', destinationProvinceId: 'province_01' };
  const developer: DeveloperIntent = { kind: 'set_focus', characterId: null };
  const uiIntent: UiIntent = developer;
  const intentKind: IntentKind = uiIntent.kind;
  const capabilityEntry: IntentCapabilityEntry = {
    kind: 'explore_ruin', commandKind: 'explore_ruin', engines: ['m9'], developer: false,
  };
  const action: DomainActionDto = { kind: 'start_free_travel', enabled: true, reason: null };
  type DomainCovers = { [K in DomainKind]: DomainDto<K>['domain'] } extends Record<DomainKind, DomainKind> ? true : never;
  const domainCovers: DomainCovers = true;
  const domainKinds: readonly DomainKind[] = DOMAIN_KINDS;

  it('freezes engine-discriminated creation input and D49 mutual exclusion', () => {
    expect([m6Assignable, m9Historical, m9Scenario, m9RejectsBoth, m6NeedsProfession]).toEqual([
      true, true, true, true, true,
    ]);
    const m6: CreateWorldInput = { engine: 'm6', name: '天下', seed: 's', professionId: 'profession_swordsman' };
    const m9: CreateWorldInput = {
      engine: 'm9', name: '传承', seed: 's', professionId: null, historicalStartMonths: 120,
    };
    expect(m6.engine).toBe('m6');
    expect(m9.engine).toBe('m9');
  });

  it('freezes advance/intent/preflight/manage result shapes', () => {
    expect(sampleAdvanceOutcome.outcome).toBe('interrupted');
    expect(sampleAdvanceOutcome.pauseReason).toBe('CONTROLLED_CHARACTER_DIED');
    expect(sampleIntentOutcome.events).toEqual([sampleEvent]);
    expect(samplePreflight.odds).toEqual({ kind: 'chance', chanceBP: 6_250 });
    expect(sampleManageOp.kind).toBe('snapshot.create');
    expect(sampleManageOutcome.switched).toBe(false);
    expect([
      advanceOutcomeExact, pauseReasonExact, outcomeKeysExact, intentOutcomeKeysExact,
      preflightKeysExact, manageOutcomeKeysExact, manageKindsExact,
    ]).toEqual(Array(7).fill(true));
    expect(oddsKinds).toEqual(['none', 'chance', 'outcomes', 'multi-step']);
    expect(oddsSamples.map((odds) => odds.kind)).toEqual(oddsKinds);
    expect(snapshotOps.map((op) => op.kind)).toEqual(['snapshot.create', 'snapshot.delete', 'snapshot.restore']);
    expect(branchOps.map((op) => op.kind)).toEqual([
      'branch.create', 'branch.create', 'branch.rename', 'branch.delete', 'branch.open',
    ]);
    expect(modOps.map((op) => op.kind)).toEqual([
      'mod.install', 'mod.enable', 'mod.disable', 'mod.remove', 'mod.export',
    ]);
  });

  it('freezes intent union membership and domain DTO targets/actions shape', () => {
    expect([ordinaryUnionExact, developerUnionExact, uiUnionExact, intentKindExact]).toEqual([
      true, true, true, true,
    ]);
    expect(ordinary.kind).toBe('start_free_travel');
    expect(developer.kind).toBe('set_focus');
    expect(intentKind).toBe('set_focus');
    expect(capabilityEntry.engines).toEqual(['m9']);
    expect(action).toEqual({ kind: 'start_free_travel', enabled: true, reason: null });
    expect(domainCovers).toBe(true);
    expect(domainKinds).toEqual([
      'creation', 'map', 'skills', 'contracts', 'combat', 'family', 'nations',
      'mystery', 'legacy', 'mods', 'intel', 'lore', 'developer',
    ]);
    expect(sampleMapQuery.kind).toBe('map');
    expect(sampleMapDto.domain).toBe('map');
    expect(sampleMapDto.targets?.map((target) => target.id)).toEqual(['province_01']);
    expect(sampleMapDto.actions[0]).toEqual({
      kind: 'start_free_travel', enabled: false, reason: '请选择一个省份。',
    });
  });
});
