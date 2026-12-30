import { readFileSync } from 'node:fs';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { controlFor } from '../../tools/m11-smoke/action-ledger';
import type { DataStatus, PortResult } from '../../src/ui/adapters/port';
import type {
  DomainActionDto,
  MysteryArtifactDto,
  MysteryBreakthroughDto,
  MysteryCreatureDto,
  MysteryDomainDto,
  MysteryPactDto,
  MysteryRealmDto,
  MysteryRuinDto,
} from '../../src/ui/domains';
import type { UiIntent } from '../../src/ui/intents';
import type {
  DashboardDto,
  IntentOutcome,
  NarrativeEventDto,
  OperationState,
  PersonSummaryDto,
  PreflightOdds,
  PreflightResult,
  SessionScope,
  UiSession,
  UiSnapshot,
} from '../../src/ui/model';
import { Button } from '../../src/ui/parts/button';
import { Dialog } from '../../src/ui/parts/dialog';
import {
  createIntentDialogController,
  formatPreflightOdds,
  intentDialogView,
} from '../../src/ui/parts/intent-dialog';
import MysteryPage, {
  MYSTERY_BREAK_PACT_DIALOG_ID,
  MYSTERY_CONFRONT_CREATURE_DIALOG_ID,
  MYSTERY_CONTROLS,
  MYSTERY_ENTER_REALM_DIALOG_ID,
  MYSTERY_EXPLORE_RUIN_DIALOG_ID,
  MYSTERY_LEAVE_REALM_DIALOG_ID,
  MYSTERY_OFFER_PACT_DIALOG_ID,
  MYSTERY_TRANSFER_ARTIFACT_DIALOG_ID,
  acceptMysteryRead,
  beginMysteryRead,
  buildBreakPactRequest,
  buildConfrontCreatureRequest,
  buildEnterRealmRequest,
  buildExploreRuinRequest,
  buildLeaveRealmRequest,
  buildOfferPactRequest,
  buildTransferArtifactRequest,
  defaultMysteryControls,
  enforceMysteryOdds,
  initialMysteryReadState,
  mysteryQuery,
  mysteryQueryKey,
  mysteryResultView,
  mysteryView,
  requiredMysteryOddsKind,
  type MysteryConfirmRequest,
  type MysteryControls,
  type MysteryReadState,
  type MysteryRequestBuild,
  type MysterySupportInput,
  type MysteryView,
} from '../../src/ui/pages/mystery';

type ActiveSession = Exclude<UiSession, { readonly kind: 'none' }>;

const M9_SCOPE: SessionScope = { engine: 'm9', worldId: 'world_b', branchId: 'main' };
const M6_SCOPE: SessionScope = { engine: 'm6', worldId: 'world_a', branchId: 'main' };

const CONTROLLED: PersonSummaryDto = {
  characterId: 'character_000001',
  name: '沈青',
  ageMonths: 240,
  lifeStatus: 'living',
  locationId: 'province_01',
  locationName: '霜原',
  professionId: null,
  professionLabel: null,
  health: { vitality: 800, energy: 600, injuryCount: 0, captive: false },
};

const RUINS: readonly MysteryRuinDto[] = [
  {
    ruinId: 'ruin_1',
    label: '霜原遗迹',
    provinceId: 'province_01',
    provinceLabel: '霜原',
    status: 'sealed',
    statusLabel: '未被发现',
    wardBroken: false,
    explorationCount: 0,
    maxExplorations: 4,
    erosionMonths: 0,
    collapseMonths: 6,
    heldArtifactId: 'artifact_3',
    remainingRelicBlueprintId: null,
    boundRealmId: 'realm_1',
    boundRealmStatus: 'open',
  },
  {
    ruinId: 'ruin_2',
    label: '河谷遗迹',
    provinceId: 'province_02',
    provinceLabel: '河谷',
    status: 'open',
    statusLabel: '已开启',
    wardBroken: true,
    explorationCount: 2,
    maxExplorations: 4,
    erosionMonths: 1,
    collapseMonths: 6,
    heldArtifactId: null,
    remainingRelicBlueprintId: 'shinobi-m7:artifact-relic',
    boundRealmId: 'realm_2',
    boundRealmStatus: 'open',
  },
];

const ARTIFACTS: readonly MysteryArtifactDto[] = [
  {
    artifactId: 'artifact_1',
    label: '奠基者之印',
    status: 'intact',
    statusLabel: '完好',
    holder: { kind: 'character', id: 'character_000001', label: '沈青' },
    bandBP: 300,
    capability: 'sealing',
    capabilityLabel: '封印',
    provenance: [{ kind: 'ruin', id: 'ruin_1', label: '霜原遗迹 → 沈青' }],
  },
  {
    artifactId: 'artifact_2',
    label: '灵灯',
    status: 'intact',
    statusLabel: '完好',
    holder: { kind: 'settlement', id: 'settlement_2', label: '河畔村' },
    bandBP: 200,
    capability: 'insight',
    capabilityLabel: '洞见',
    provenance: [],
  },
  {
    artifactId: 'artifact_3',
    label: '封印卷轴匣',
    status: 'intact',
    statusLabel: '完好',
    holder: { kind: 'ruin', id: 'ruin_1', label: '霜原遗迹' },
    bandBP: 250,
    capability: 'warding',
    capabilityLabel: '护佑',
    provenance: [],
  },
];

const CREATURES: readonly MysteryCreatureDto[] = [
  {
    creatureId: 'creature_1',
    label: '石猿',
    provinceId: 'province_01',
    provinceLabel: '霜原',
    status: 'active',
    statusLabel: '活跃',
    mightBP: 420,
    cooldownUntilMonthIndex: null,
  },
  {
    creatureId: 'creature_2',
    label: '灰狐',
    provinceId: 'province_02',
    provinceLabel: '河谷',
    status: 'dead',
    statusLabel: '已死亡',
    mightBP: 180,
    cooldownUntilMonthIndex: 7,
  },
];

const PACTS: readonly MysteryPactDto[] = [
  {
    pactId: 'pact_1',
    label: '兽契：沈青',
    pactKind: 'beast_bond',
    pactKindLabel: '兽契',
    patron: { kind: 'creature', id: 'creature_1', label: '石猿' },
    partnerCharacterId: 'character_000001',
    partnerLabel: '沈青',
    settlementId: 'settlement_1',
    settlementLabel: '隐叶村',
    titheResourceId: 'food',
    titheResourceLabel: '食物',
    titheAmount: 2,
    expiresMonthIndex: 18,
    maxTermMonths: 12,
    breachCount: 0,
    trigger: 'offer',
    triggerLabel: '主动缔结',
  },
  {
    pactId: 'pact_2',
    label: '灵约：沈青',
    pactKind: 'spirit_covenant',
    pactKindLabel: '灵约',
    patron: { kind: 'realm', id: 'realm_2', label: '潮汐之镜' },
    partnerCharacterId: 'character_000001',
    partnerLabel: '沈青',
    settlementId: 'settlement_2',
    settlementLabel: '河畔村',
    titheResourceId: 'materials',
    titheResourceLabel: '材料',
    titheAmount: 1,
    expiresMonthIndex: 20,
    maxTermMonths: 12,
    breachCount: 1,
    trigger: 'realm_trial',
    triggerLabel: '灵域试炼',
  },
];

const REALMS: readonly MysteryRealmDto[] = [
  {
    realmId: 'realm_1',
    label: '余烬之护',
    gateRuinId: 'ruin_1',
    gateRuinStatus: 'sealed',
    status: 'open',
    statusLabel: '开放',
    visitorCharacterId: null,
    visitorLabel: null,
    enteredMonthIndex: null,
    monthsInside: 0,
    maxStayMonths: 6,
    trapMonths: 0,
    maxTrapMonths: 2,
    trialPasses: 0,
    trialsToBlessing: 3,
    fails: 0,
    maxFails: 2,
    hiddenRelicAvailable: true,
  },
  {
    realmId: 'realm_2',
    label: '潮汐之镜',
    gateRuinId: 'ruin_2',
    gateRuinStatus: 'open',
    status: 'open',
    statusLabel: '开放',
    visitorCharacterId: 'character_000001',
    visitorLabel: '沈青',
    enteredMonthIndex: 4,
    monthsInside: 1,
    maxStayMonths: 6,
    trapMonths: 0,
    maxTrapMonths: 2,
    trialPasses: 1,
    trialsToBlessing: 3,
    fails: 0,
    maxFails: 2,
    hiddenRelicAvailable: false,
  },
];

const BREAKTHROUGHS: readonly MysteryBreakthroughDto[] = [
  {
    breakthroughId: 'breakthrough_1',
    characterId: 'character_000001',
    characterLabel: '沈青',
    pathId: 'path_1',
    pathLabel: '灵性觉醒',
    tier: 'awakened',
    achievedMonthIndex: 3,
    wearMonths: 2,
    status: 'active',
    statusLabel: '觉醒中',
    endedMonthIndex: null,
    endReason: null,
    effectiveTierBonusBP: 120,
    decayStartMonths: 6,
    endMonths: 18,
  },
];

const ALL_ACTIONS: readonly DomainActionDto[] = [
  { kind: 'explore_ruin', enabled: true, reason: null },
  { kind: 'confront_creature', enabled: true, reason: null },
  { kind: 'offer_pact', enabled: true, reason: null },
  { kind: 'break_pact', enabled: true, reason: null },
  { kind: 'transfer_artifact', enabled: true, reason: null },
  { kind: 'enter_realm', enabled: true, reason: null },
  { kind: 'leave_realm', enabled: true, reason: null },
];

const SUPPORT: MysterySupportInput = {
  settlements: [
    { value: 'settlement_1', label: '隐叶村' },
    { value: 'settlement_2', label: '河畔村' },
  ],
  recipients: [
    { value: 'character_000001', label: '沈青（霜原）' },
    { value: 'character_000002', label: '林岚（霜原）' },
    { value: 'character_000003', label: '赵石（河谷）' },
  ],
  settlementsNote: null,
  recipientsNote: null,
};

const EMPTY_SUPPORT: MysterySupportInput = {
  settlements: [],
  recipients: [],
  settlementsNote: null,
  recipientsNote: null,
};

function mysteryDtoOf(overrides: Partial<MysteryDomainDto> = {}): MysteryDomainDto {
  return {
    domain: 'mystery',
    scope: M9_SCOPE,
    revision: 3,
    targets: [],
    actions: ALL_ACTIONS,
    ruins: RUINS,
    artifacts: ARTIFACTS,
    creatures: CREATURES,
    pacts: PACTS,
    realms: REALMS,
    breakthroughs: BREAKTHROUGHS,
    maxAwakenedBeings: 3,
    maxAwakenedPerCharacter: 1,
    ...overrides,
  };
}

function emptyMysteryDto(): MysteryDomainDto {
  return mysteryDtoOf({
    ruins: [],
    artifacts: [],
    creatures: [],
    pacts: [],
    realms: [],
    breakthroughs: [],
    actions: [
      { kind: 'explore_ruin', enabled: false, reason: '没有可探索的遗迹。' },
      { kind: 'confront_creature', enabled: false, reason: '没有可对抗的异兽。' },
      { kind: 'offer_pact', enabled: true, reason: null },
      { kind: 'break_pact', enabled: false, reason: '当前没有可解除的契约。' },
      { kind: 'transfer_artifact', enabled: false, reason: '受控角色当前未持有任何器物。' },
      { kind: 'enter_realm', enabled: false, reason: '没有可进入的灵域。' },
      { kind: 'leave_realm', enabled: false, reason: '受控角色当前不在任何灵域中。' },
    ],
  });
}

function dashboardOf(overrides: Partial<DashboardDto> = {}): DashboardDto {
  return {
    scope: M9_SCOPE,
    revision: 3,
    month: 2,
    controlledCharacterId: CONTROLLED.characterId,
    controlledCharacter: CONTROLLED,
    controlledActivityLabel: null,
    population: { livingCharacters: 10, totalCharacters: 12, settlementPopulation: 800 },
    recentEvents: [],
    archiveGap: { archiveFloor: 1, legacyUnavailable: 0, complete: true },
    ...overrides,
  };
}

function sessionOf(overrides: Partial<ActiveSession> = {}): ActiveSession {
  return {
    kind: 'm9',
    epoch: 1,
    scope: M9_SCOPE,
    capabilities: ['standard-legacy'],
    revision: 3,
    dashboard: dashboardOf(),
    lock: 'owned',
    ...overrides,
  };
}

function snapshotOf(overrides: Partial<UiSnapshot> = {}): UiSnapshot {
  return {
    route: { id: 'mystery', params: {} },
    session: sessionOf(),
    operation: { status: 'idle' },
    notices: [],
    prefs: { schemaVersion: 1, developer: false, motion: 'system', helpSeen: false },
    catalog: [],
    selection: { characterId: null },
    developer: false,
    ...overrides,
  };
}

function m6Snapshot(): UiSnapshot {
  return snapshotOf({
    session: sessionOf({
      kind: 'm6',
      scope: M6_SCOPE,
      capabilities: ['career-combat', 'civilization'],
      dashboard: dashboardOf({ scope: M6_SCOPE }),
    }),
  });
}

function controlsOf(overrides: Partial<MysteryControls> = {}): MysteryControls {
  return { ...defaultMysteryControls(), ...overrides };
}

function viewOf(
  dto: MysteryDomainDto | null = mysteryDtoOf(),
  overrides: Partial<MysteryControls> = {},
  snapshot: UiSnapshot = snapshotOf(),
  support: MysterySupportInput = SUPPORT,
): MysteryView {
  return mysteryView(snapshot, dto, controlsOf(overrides), support);
}

function okRead(value: MysteryDomainDto): PortResult<MysteryDomainDto> {
  return { ok: true, value };
}

function failedRead(code = 'READ_FAILED', dataStatus: DataStatus = 'unchanged'): PortResult<MysteryDomainDto> {
  return {
    ok: false,
    code,
    dataStatus,
    message: '读取秘境资料失败；未写入、未改变任何数据。',
    nextStep: '未发生持久变更；修正后重试即可。',
  };
}

interface VNodeLike {
  readonly type: unknown;
  readonly props: Record<string, unknown>;
}

function isVNode(value: unknown): value is VNodeLike {
  return typeof value === 'object' && value !== null && 'type' in value && 'props' in value;
}

function findAll(node: unknown, predicate: (vnode: VNodeLike) => boolean, out: VNodeLike[] = []): VNodeLike[] {
  if (Array.isArray(node)) {
    for (const item of node) findAll(item, predicate, out);
    return out;
  }
  if (!isVNode(node)) return out;
  if (predicate(node)) out.push(node);
  const children = (node.props as { children?: unknown }).children;
  if (children !== undefined) findAll(children, predicate, out);
  return out;
}

function textOf(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isVNode(node)) return textOf(node.props.children);
  return '';
}

const MYSTERY_EVENTS: readonly NarrativeEventDto[] = [
  {
    eventId: 'evt_000001',
    sequence: 1,
    month: 2,
    type: 'ruin_explored',
    title: '探索遗迹',
    detail: '在霜原遗迹展开了探索。',
    characterIds: [CONTROLLED.characterId],
  },
  {
    eventId: 'evt_000002',
    sequence: 2,
    month: 2,
    type: 'artifact_found',
    title: '获得器物',
    detail: '发现了一件遗物。',
    characterIds: [CONTROLLED.characterId],
  },
];

function outcomeOf(events: readonly NarrativeEventDto[] = MYSTERY_EVENTS, revision = 4): IntentOutcome {
  return {
    revision,
    dashboard: dashboardOf({ revision }),
    events,
  };
}

function okPreflight(overrides: Partial<PreflightResult> = {}): PreflightResult {
  return { revision: 3, allowed: true, reason: null, caution: null, odds: { kind: 'none' }, ...overrides };
}

async function openController(
  request: MysteryConfirmRequest,
  preflight: PortResult<PreflightResult>,
): Promise<{
  controller: ReturnType<typeof createIntentDialogController>;
  preflightCalls: UiIntent[];
  executeCalls: UiIntent[];
  outcome: IntentOutcome;
}> {
  const preflightCalls: UiIntent[] = [];
  const executeCalls: UiIntent[] = [];
  const outcome = outcomeOf();
  const controller = createIntentDialogController({
    id: request.id,
    title: request.title,
    intent: request.intent,
    action: request.action,
    costText: request.costText,
    preflight: async (intent) => {
      preflightCalls.push(intent);
      return enforceMysteryOdds(intent, preflight);
    },
    execute: async (intent) => {
      executeCalls.push(intent);
      return { ok: true, value: outcome };
    },
    onClose: () => undefined,
  });
  return { controller, preflightCalls, executeCalls, outcome };
}

function buildOrThrow(build: MysteryRequestBuild): MysteryConfirmRequest {
  expect(build.ok).toBe(true);
  if (!build.ok) throw new Error(build.reason);
  return build.request;
}

describe('M11 mystery page: module boundaries', () => {
  it('default-exports a page component that only imports UI-layer modules and its own css', () => {
    expect(typeof MysteryPage).toBe('function');
    const source = readFileSync(new URL('../../src/ui/pages/mystery.tsx', import.meta.url), 'utf8');
    expect(source).not.toMatch(/from ['"][^'"]*\/(app|simulation|workers|persistence)\//);
    expect(source).not.toMatch(/import\(['"][^'"]*\/(app|simulation|workers|persistence)\//);
    expect(source).not.toMatch(/from ['"]three['"]/);
    expect(source).not.toMatch(/style\.css/);
    expect(source).toContain('./mystery.css');
    expect(source).toContain('data-m11-control');
  });

  it('declares the ledger control locators and dialog ids for the seven mystery intents', () => {
    expect(MYSTERY_CONTROLS).toEqual({
      exploreRuin: 'mystery.ruin.explore-confirm',
      confrontCreature: 'mystery.creature.confront-confirm',
      offerPact: 'mystery.pact.offer-confirm',
      breakPact: 'mystery.pact.break-confirm',
      transferArtifact: 'mystery.artifact.transfer-confirm',
      enterRealm: 'mystery.realm.enter-confirm',
      leaveRealm: 'mystery.realm.leave-confirm',
    });
    expect(MYSTERY_CONTROLS.exploreRuin).toBe(controlFor('explore_ruin'));
    expect(MYSTERY_CONTROLS.confrontCreature).toBe(controlFor('confront_creature'));
    expect(MYSTERY_CONTROLS.offerPact).toBe(controlFor('offer_pact'));
    expect(MYSTERY_CONTROLS.breakPact).toBe(controlFor('break_pact'));
    expect(MYSTERY_CONTROLS.transferArtifact).toBe(controlFor('transfer_artifact'));
    expect(MYSTERY_CONTROLS.enterRealm).toBe(controlFor('enter_realm'));
    expect(MYSTERY_CONTROLS.leaveRealm).toBe(controlFor('leave_realm'));
    const ids = [
      MYSTERY_EXPLORE_RUIN_DIALOG_ID,
      MYSTERY_CONFRONT_CREATURE_DIALOG_ID,
      MYSTERY_OFFER_PACT_DIALOG_ID,
      MYSTERY_BREAK_PACT_DIALOG_ID,
      MYSTERY_TRANSFER_ARTIFACT_DIALOG_ID,
      MYSTERY_ENTER_REALM_DIALOG_ID,
      MYSTERY_LEAVE_REALM_DIALOG_ID,
    ];
    expect(new Set(ids).size).toBe(7);
  });
});

describe('M11 mystery page: read state and query keys', () => {
  it('defaults controls and builds M9-only session-bound queries ignoring revision', () => {
    expect(defaultMysteryControls()).toEqual({
      ruinId: '',
      ruinApproach: 'cautious',
      creatureId: '',
      creatureApproach: 'drive_off',
      pactKind: 'beast_bond',
      patronKind: 'creature',
      patronId: '',
      settlementId: '',
      breakPactId: '',
      transferArtifactId: '',
      recipientCharacterId: '',
      enterRealmId: '',
      leaveRealmId: '',
    });
    expect(mysteryQuery(snapshotOf())).toEqual({ kind: 'mystery' });
    expect(mysteryQuery(m6Snapshot())).toBeNull();
    expect(mysteryQuery(snapshotOf({ session: { kind: 'none' } }))).toBeNull();

    const query = { kind: 'mystery' } as const;
    expect(mysteryQueryKey(snapshotOf(), query)).toBe(JSON.stringify(['mystery', 'm9', 1, 'm9', 'world_b', 'main']));
    expect(mysteryQueryKey(snapshotOf({ session: sessionOf({ revision: 99, dashboard: dashboardOf({ revision: 99 }) }) }), query)).toBe(
      JSON.stringify(['mystery', 'm9', 1, 'm9', 'world_b', 'main']),
    );
    expect(mysteryQueryKey(m6Snapshot(), query)).toBeNull();
    expect(mysteryQueryKey(snapshotOf({ session: { kind: 'none' } }), query)).toBeNull();
    // Different branch or epoch yields a different read key.
    expect(mysteryQueryKey(snapshotOf({
      session: sessionOf({ scope: { engine: 'm9', worldId: 'world_b', branchId: 'branch_2' } }),
    }), query)).not.toBe(mysteryQueryKey(snapshotOf(), query));
    expect(mysteryQueryKey(snapshotOf({ session: sessionOf({ epoch: 2 }) }), query)).not.toBe(
      mysteryQueryKey(snapshotOf(), query),
    );
  });

  it('accepts only the latest request for the current query and keeps stale data on errors', () => {
    const initial = initialMysteryReadState();
    expect(initial.phase).toBe('idle');
    expect(initial.dto).toBeNull();

    const begun = beginMysteryRead(initial, { queryKey: 'q1', requestId: 1 });
    expect(begun.phase).toBe('loading');
    expect(begun.dto).toBeNull();

    // A late response for an older request is ignored.
    const ignored = acceptMysteryRead(begun, {
      requestId: 0,
      queryKey: 'q1',
      result: okRead(mysteryDtoOf({ maxAwakenedBeings: 99 })),
    });
    expect(ignored).toBe(begun);

    const ready = acceptMysteryRead(begun, { requestId: 1, queryKey: 'q1', result: okRead(mysteryDtoOf()) });
    expect(ready.phase).toBe('ready');
    expect(ready.dto?.maxAwakenedBeings).toBe(3);
    expect(ready.stale).toBe(false);

    // Refreshing the same query keeps the previous DTO visible until the next result.
    const refreshing = beginMysteryRead(ready, { queryKey: 'q1', requestId: 2 });
    expect(refreshing.phase).toBe('loading');
    expect(refreshing.dto?.maxAwakenedBeings).toBe(3);
    const failed = acceptMysteryRead(refreshing, { requestId: 2, queryKey: 'q1', result: failedRead('E_READ', 'unchanged') });
    expect(failed.phase).toBe('error');
    expect(failed.error).toMatchObject({ code: 'E_READ', dataStatus: 'unchanged' });
    expect(failed.error?.message.length).toBeGreaterThan(0);
    expect(failed.error?.nextStep.length).toBeGreaterThan(0);
    expect(failed.dto?.maxAwakenedBeings).toBe(3);
    expect(failed.stale).toBe(true);

    // STALE failures keep the current state untouched instead of flashing an error.
    const staleResponse = acceptMysteryRead(refreshing, { requestId: 2, queryKey: 'q1', result: failedRead('STALE', 'unchanged') });
    expect(staleResponse).toBe(refreshing);

    // Switching query drops the old DTO and ignores results from the previous query.
    const switched = beginMysteryRead(ready, { queryKey: 'q2', requestId: 3 });
    expect(switched.dto).toBeNull();
    expect(switched.stale).toBe(false);
    const wrongQuery = acceptMysteryRead(switched, { requestId: 3, queryKey: 'q1', result: okRead(mysteryDtoOf()) });
    expect(wrongQuery).toBe(switched);
  });
});

describe('M11 mystery page: five states', () => {
  it('normal: shows the six data categories, location/start-month hint, sealed-artifact honesty and seven enabled operations', () => {
    const view = viewOf();
    expect(view.hasSession).toBe(true);
    expect(view.listState).toBe('ready');
    expect(view.readOnly).toBeNull();
    expect(view.scopeRejected).toBe(false);
    expect(view.invalidDto).toBeNull();
    expect(view.controlledName).toBe('沈青');
    expect(view.revision).toBe(3);

    // Six data categories.
    expect(view.ruins).toHaveLength(2);
    expect(view.artifacts).toHaveLength(3);
    expect(view.creatures).toHaveLength(2);
    expect(view.pacts).toHaveLength(2);
    expect(view.realms).toHaveLength(2);
    expect(view.breakthroughs).toHaveLength(1);
    const sealedRuin = view.ruins.find((ruin) => ruin.ruinId === 'ruin_1');
    expect(sealedRuin?.statusLabel).toBe('未被发现');
    expect(sealedRuin?.explorationsText).toContain('0/4');
    expect(sealedRuin?.sealedArtifactText).toContain('封印卷轴匣');
    expect(sealedRuin?.sealedArtifactText).toContain('无法取得');
    expect(sealedRuin?.remainingRelicText).toContain('无');
    expect(sealedRuin?.boundRealmText).toContain('余烬之护');
    const openRuin = view.ruins.find((ruin) => ruin.ruinId === 'ruin_2');
    expect(openRuin?.sealedArtifactText).toBeNull();
    expect(openRuin?.remainingRelicText).toContain('未掉落遗物');
    expect(view.artifacts[0]?.holderText).toContain('沈青');
    expect(view.artifacts[0]?.provenanceText).toContain('霜原遗迹');
    expect(view.creatures[0]?.mightText).toContain('420');
    expect(view.creatures[1]?.cooldownText).toContain('第 7 月');
    expect(view.pacts[0]?.titheText).toContain('食物 2');
    expect(view.pacts[0]?.settlementText).toContain('隐叶村');
    expect(view.pacts[0]?.termText).toContain('第 18 月');
    expect(view.realms[0]?.trialText).toContain('0/3');
    expect(view.realms[1]?.visitorText).toContain('沈青');
    expect(view.breakthroughs[0]?.bonusText).toContain('120');
    expect(view.awakeningLimitText).toContain('3');
    expect(view.awakeningLimitText).toContain('1');

    // Honest hints: M9 cannot travel; choose a local character in the start month; sealed artifacts unobtainable.
    expect(view.localTravelHint).toContain('不能旅行');
    expect(view.localTravelHint).toContain('当地');
    expect(view.startMonthHint).toContain('起点月');
    expect(view.startMonthHint).toContain('传承');
    expect(view.sealedArtifactNote).toContain('封存');
    expect(view.sealedArtifactNote).toContain('无法取得');
    expect(view.sealedArtifactNote).not.toMatch(/必得|保证获得|可获得封存/u);

    // Seven operations from DTO actions.
    for (const action of [
      view.actions.exploreRuin,
      view.actions.confrontCreature,
      view.actions.offerPact,
      view.actions.breakPact,
      view.actions.transferArtifact,
      view.actions.enterRealm,
      view.actions.leaveRealm,
    ]) {
      expect(action.enabled).toBe(true);
      expect(action.reasonText).toBeNull();
    }

    // Selection lists are DTO-backed; the controlled character is never its own recipient.
    expect(view.ruinOptions.map((option) => option.value)).toEqual(['ruin_1', 'ruin_2']);
    expect(view.selectedRuinId).toBe('ruin_1');
    expect(view.creatureOptions.map((option) => option.value)).toEqual(['creature_1', 'creature_2']);
    expect(view.patronOptions.map((option) => option.value)).toEqual(['creature_1', 'creature_2']);
    expect(view.settlementOptions.map((option) => option.value)).toEqual(['settlement_1', 'settlement_2']);
    expect(view.selectedSettlementId).toBe('settlement_1');
    expect(view.pactOptions.map((option) => option.value)).toEqual(['pact_1', 'pact_2']);
    expect(view.artifactOptions.map((option) => option.value)).toEqual(['artifact_1']);
    expect(view.recipientOptions.map((option) => option.value)).toEqual(['character_000002', 'character_000003']);
    expect(view.selectedRecipientId).toBe('character_000002');
    expect(view.realmOptions.map((option) => option.value)).toEqual(['realm_1', 'realm_2']);
    expect(view.leaveRealmOptions.map((option) => option.value)).toEqual(['realm_2']);
    expect(view.selectedLeaveRealmId).toBe('realm_2');
  });

  it('empty or disabled: explains empty data and shows DTO reasons verbatim without inventing availability', () => {
    const empty = viewOf(emptyMysteryDto(), {}, snapshotOf(), EMPTY_SUPPORT);
    expect(empty.listState).toBe('empty');
    expect(empty.emptyTitle.length).toBeGreaterThan(0);
    expect(empty.emptyDescription.length).toBeGreaterThan(0);
    expect(empty.ruinOptions).toEqual([]);
    expect(empty.creatureOptions).toEqual([]);
    expect(empty.pactOptions).toEqual([]);
    expect(empty.artifactOptions).toEqual([]);
    expect(empty.realmOptions).toEqual([]);
    expect(empty.leaveRealmOptions).toEqual([]);

    // Disabled actions carry the DTO's own reason and never a locally recomputed one.
    expect(empty.actions.exploreRuin.enabled).toBe(false);
    expect(empty.actions.exploreRuin.reasonText).toBe('没有可探索的遗迹。');
    expect(empty.actions.confrontCreature.reasonText).toBe('没有可对抗的异兽。');
    expect(empty.actions.breakPact.reasonText).toBe('当前没有可解除的契约。');
    expect(empty.actions.transferArtifact.reasonText).toBe('受控角色当前未持有任何器物。');
    expect(empty.actions.enterRealm.reasonText).toBe('没有可进入的灵域。');
    expect(empty.actions.leaveRealm.reasonText).toBe('受控角色当前不在任何灵域中。');
    // offer_pact has no DTO list-level block; empty patron/settlement selectors explain why it is disabled.
    expect(empty.actions.offerPact.enabled).toBe(false);
    expect(empty.actions.offerPact.reasonText).toContain('庇护者');
    expect(empty.actions.offerPact.reasonText).toContain('定居点');
    // Builders all refuse with the same DTO reason.
    expect(buildExploreRuinRequest(empty)).toMatchObject({ ok: false });
    expect(buildConfrontCreatureRequest(empty)).toMatchObject({ ok: false });
    expect(buildOfferPactRequest(empty)).toMatchObject({ ok: false });
    expect(buildBreakPactRequest(empty)).toMatchObject({ ok: false });
    expect(buildTransferArtifactRequest(empty)).toMatchObject({ ok: false });
    expect(buildEnterRealmRequest(empty)).toMatchObject({ ok: false });
    expect(buildLeaveRealmRequest(empty)).toMatchObject({ ok: false });

    // A DTO that has data but the action disabled keeps the DTO reason untouched.
    const blocked = viewOf(mysteryDtoOf({
      actions: [
        { kind: 'explore_ruin', enabled: false, reason: '人物必须在遗迹所在省份。' },
        { kind: 'confront_creature', enabled: false, reason: '异兽已死亡。' },
        { kind: 'offer_pact', enabled: true, reason: null },
        { kind: 'break_pact', enabled: false, reason: '当前没有可解除的契约。' },
        { kind: 'transfer_artifact', enabled: false, reason: '受控角色当前未持有任何器物。' },
        { kind: 'enter_realm', enabled: false, reason: '门扉遗迹尚未开启。' },
        { kind: 'leave_realm', enabled: false, reason: '受控角色当前不在任何灵域中。' },
      ],
    }));
    expect(blocked.actions.exploreRuin.enabled).toBe(false);
    expect(blocked.actions.exploreRuin.reasonText).toBe('人物必须在遗迹所在省份。');
    expect(blocked.actions.confrontCreature.reasonText).toBe('异兽已死亡。');
    expect(blocked.actions.enterRealm.reasonText).toBe('门扉遗迹尚未开启。');
    const exploreFail = buildExploreRuinRequest(blocked);
    expect(exploreFail.ok).toBe(false);
    if (!exploreFail.ok) expect(exploreFail.reason).toContain('人物必须在遗迹所在省份');
    expect(blocked.ruinOptions).toHaveLength(2);

    // Missing/loading secondary reads explain why the dependent action is disabled.
    const loadingSettlements = viewOf(mysteryDtoOf(), {}, snapshotOf(), {
      settlements: [],
      recipients: [],
      settlementsNote: '正在读取扣款定居点列表…',
      recipientsNote: '正在读取人物列表…',
    });
    expect(loadingSettlements.actions.offerPact.enabled).toBe(false);
    expect(loadingSettlements.actions.offerPact.reasonText).toContain('定居点');
    expect(loadingSettlements.actions.transferArtifact.enabled).toBe(false);
    expect(loadingSettlements.actions.transferArtifact.reasonText).toContain('人物');
  });

  it('error: reports no-session, scope mismatch, invalid DTO and read failures; M6 is read-only guidance', () => {
    const noSession = mysteryView(snapshotOf({ session: { kind: 'none' } }), mysteryDtoOf(), controlsOf(), SUPPORT);
    expect(noSession.hasSession).toBe(false);
    expect(noSession.sessionError?.code).toBe('NOT_OPENED');
    expect(noSession.sessionError?.message).toContain('尚未打开世界');
    expect(noSession.sessionError?.dataStatusText.length).toBeGreaterThan(0);
    expect(noSession.sessionError?.nextStep.length).toBeGreaterThan(0);
    expect(noSession.listState).toBe('none');

    const mismatch = viewOf(mysteryDtoOf({ scope: { engine: 'm9', worldId: 'world_other', branchId: 'main' } }));
    expect(mismatch.scopeRejected).toBe(true);
    const noScope = viewOf(mysteryDtoOf({ scope: null }));
    expect(noScope.scopeRejected).toBe(true);

    const invalidCases: Partial<MysteryDomainDto>[] = [
      { ruins: 'nope' as unknown as MysteryDomainDto['ruins'] },
      { artifacts: 'nope' as unknown as MysteryDomainDto['artifacts'] },
      { creatures: 'nope' as unknown as MysteryDomainDto['creatures'] },
      { pacts: 'nope' as unknown as MysteryDomainDto['pacts'] },
      { realms: 'nope' as unknown as MysteryDomainDto['realms'] },
      { breakthroughs: 'nope' as unknown as MysteryDomainDto['breakthroughs'] },
      { actions: 'nope' as unknown as MysteryDomainDto['actions'] },
      { maxAwakenedBeings: -1 },
      { maxAwakenedPerCharacter: 1.5 },
      { ruins: [{ ...RUINS[0]!, explorationCount: 'x' } as unknown as MysteryRuinDto] },
      { artifacts: [{ ...ARTIFACTS[0]!, holder: null } as unknown as MysteryArtifactDto] },
    ];
    for (const override of invalidCases) {
      const invalid = viewOf(mysteryDtoOf(override));
      expect(invalid.invalidDto, JSON.stringify(override)).not.toBeNull();
    }

    // No projection yet: read skeleton state, every action disabled with a readable reason.
    const noProjection = viewOf(null);
    expect(noProjection.hasSession).toBe(true);
    expect(noProjection.listState).toBe('none');
    expect(noProjection.actions.exploreRuin.enabled).toBe(false);
    expect(noProjection.actions.exploreRuin.reasonText).toContain('尚未读取秘境资料');

    // Read failure state carries the three-part error copy and keeps stale data visible.
    const readyState: MysteryReadState = acceptMysteryRead(
      beginMysteryRead(initialMysteryReadState(), { queryKey: 'q1', requestId: 1 }),
      { requestId: 1, queryKey: 'q1', result: okRead(mysteryDtoOf()) },
    );
    const refresh = beginMysteryRead(readyState, { queryKey: 'q1', requestId: 2 });
    const failedState = acceptMysteryRead(refresh, {
      requestId: 2,
      queryKey: 'q1',
      result: failedRead('READ_FAILED', 'unknown'),
    });
    expect(failedState.phase).toBe('error');
    expect(failedState.error?.code).toBe('READ_FAILED');
    expect(failedState.error?.dataStatus).toBe('unknown');
    expect(failedState.error?.message).toContain('读取秘境资料失败');
    expect(failedState.error?.nextStep.length).toBeGreaterThan(0);
    expect(failedState.stale).toBe(true);
    expect(failedState.dto).not.toBeNull();

    // M6 sessions: explanation and separately confirmed new-world guide, never a silent engine switch.
    // Confirm-focus for mystery operations is not applicable here: no mystery write is enabled in M6.
    const m6 = viewOf(null, {}, m6Snapshot(), SUPPORT);
    expect(m6.readOnly).not.toBeNull();
    expect(m6.readOnly?.title.length).toBeGreaterThan(0);
    expect(m6.readOnly?.reason).toContain('生涯与天下');
    expect(m6.readOnly?.reason).toContain('标准与传承');
    expect(m6.readOnly?.reason).toContain('不会静默');
    expect(m6.readOnly?.reason).toContain('另开');
    expect(m6.readOnly?.openLabel).toContain('另开');
    expect(m6.readOnly?.confirmTitle).toContain('另开');
    expect(m6.readOnly?.confirmDescription).toContain('不会');
    expect(m6.readOnly?.confirmDescription).toContain('保留');
    expect(m6.readOnly?.targetHash).toBe('#/new');
    // M6 has no mystery DTO read, so the operation cards stay unrendered.
    expect(m6.listState).toBe('none');
    expect(m6.actions.exploreRuin.enabled).toBe(false);
    expect(m6.ruinOptions).toEqual([]);
  });

  it('in-progress: disables all seven writes while an operation runs or the lock is read-only', () => {
    const running: OperationState = { status: 'running', id: 'op-3', label: '推进月份', cancelSupported: true };
    const view = viewOf(mysteryDtoOf(), {}, snapshotOf({ operation: running }));
    expect(view.operationRunning).toBe(true);
    expect(view.writeGateReason).toContain('推进月份');
    for (const action of [
      view.actions.exploreRuin,
      view.actions.confrontCreature,
      view.actions.offerPact,
      view.actions.breakPact,
      view.actions.transferArtifact,
      view.actions.enterRealm,
      view.actions.leaveRealm,
    ]) {
      expect(action.enabled).toBe(false);
      expect(action.reasonText).toContain('推进月份');
    }
    const builds: MysteryRequestBuild[] = [
      buildExploreRuinRequest(view),
      buildConfrontCreatureRequest(view),
      buildOfferPactRequest(view),
      buildBreakPactRequest(view),
      buildTransferArtifactRequest(view),
      buildEnterRealmRequest(view),
      buildLeaveRealmRequest(view),
    ];
    for (const build of builds) {
      expect(build.ok).toBe(false);
      if (!build.ok) expect(build.reason).toContain('推进月份');
    }

    const readOnlyLock = viewOf(mysteryDtoOf(), {}, snapshotOf({ session: sessionOf({ lock: 'read-only' }) }));
    expect(readOnlyLock.actions.exploreRuin.enabled).toBe(false);
    expect(readOnlyLock.actions.exploreRuin.reasonText).toContain('只读');
    expect(readOnlyLock.actions.offerPact.reasonText).toContain('只读');
    const unsupported = viewOf(mysteryDtoOf(), {}, snapshotOf({ session: sessionOf({ lock: 'unsupported' }) }));
    expect(unsupported.actions.enterRealm.reasonText).toContain('单写者锁');

    const unknown: OperationState = {
      status: 'failed',
      code: 'IO',
      dataStatus: 'unknown',
      message: '写入结果未知。',
      nextStep: '重新打开存档。',
    };
    const unknownView = viewOf(mysteryDtoOf(), {}, snapshotOf({ operation: unknown }));
    expect(unknownView.writeGateReason).toContain('重新打开存档');
    expect(unknownView.actions.leaveRealm.enabled).toBe(false);
  });

  it('confirm focus: the shared dialog preflights before confirm, shows cost/reason/odds and refuses stale revisions', async () => {
    const view = viewOf();
    const request = buildOrThrow(buildExploreRuinRequest(view));
    const { controller, preflightCalls, executeCalls } = await openController(
      request,
      { ok: true, value: okPreflight({
        odds: {
          kind: 'outcomes',
          outcomes: [
            { outcome: 'loot', label: '遗物', chanceBP: 3000 },
            { outcome: 'lore', label: '传说', chanceBP: 2000 },
            { outcome: 'open', label: '破开结界', chanceBP: 2000 },
            { outcome: 'ward_strike', label: '结界反击', chanceBP: 3000 },
          ],
        },
      }) },
    );
    // Before preflight resolves, the confirm action is locked and no odds are shown yet.
    const before = controller.model();
    expect(before.phase).toBe('loading');
    expect(before.canConfirm).toBe(false);
    expect(before.oddsText).toBeNull();
    expect(preflightCalls).toEqual([]);

    const opened = await controller.open();
    expect(preflightCalls).toEqual([request.intent]);
    expect(opened.phase).toBe('ready');
    expect(opened.canConfirm).toBe(true);
    expect(opened.reasonText).toContain('预检通过');
    expect(opened.oddsText).toBe('遗物 30%；传说 20%；破开结界 20%；结界反击 30%');
    const vnode = intentDialogView(opened);
    const text = textOf(vnode);
    expect(text).toContain('遗物 30%');
    expect(text).toContain('结界反击 30%');
    expect(text).toContain(request.costText);
    const dialogs = findAll(vnode, (node) => node.type === Dialog);
    expect(dialogs).toHaveLength(1);
    expect((dialogs[0]?.props as { open?: boolean }).open).toBe(true);
    const confirm = findAll(vnode, (node) => node.type === Button && node.props.id === `${request.id}-confirm`);
    expect(confirm).toHaveLength(1);
    // The shared confirm dialog carries no form fields: smoke fillDialogInputs leaves it untouched.
    expect(findAll(vnode, (node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea')).toHaveLength(0);

    // Stale revision refuses execution and requests a re-preflight.
    expect(await controller.confirm(99)).toBeNull();
    expect(executeCalls).toHaveLength(0);
    expect(controller.model().failure?.code).toBe('STALE_REVISION');
    expect(controller.model().canRetry).toBe(true);

    const confirmed = await controller.confirm(3);
    expect(confirmed?.ok).toBe(true);
    expect(executeCalls).toEqual([request.intent]);
    const result = mysteryResultView(request.intent, outcomeOf());
    expect(result.kind).toBe('explore_ruin');
    expect(result.title).toContain('探索遗迹');
    expect(result.summaryText).toContain('2 条事件');
    expect(result.events.map((event) => event.title)).toContain('探索遗迹');
  });
});

describe('M11 mystery page: seven operations (ledger unit cases)', () => {
  it('explore_ruin shows outcome odds before confirmation', async () => {
    const view = viewOf();
    const request = buildOrThrow(buildExploreRuinRequest(view));
    expect(request.id).toBe(MYSTERY_EXPLORE_RUIN_DIALOG_ID);
    expect(request.intent).toEqual({ kind: 'explore_ruin', ruinId: 'ruin_1', approach: 'cautious' });
    expect(request.action).toEqual({ kind: 'explore_ruin', enabled: true, reason: null });
    expect(request.title).toContain('探索遗迹');
    expect(request.title).toContain('霜原遗迹');
    expect(request.costText).toContain('谨慎');
    expect(request.costText).toContain('霜原');
    expect(request.costText).toContain('0/4');
    expect(request.costText).toContain('无法取得');
    expect(request.costText).toContain('概率');
    expect(request.costText).toContain('同源');
    expect(request.costText).not.toMatch(/必得|保证获得/u);

    // Bold approach and explicit ruin selection become the intent payload.
    const bold = buildOrThrow(buildExploreRuinRequest(viewOf(mysteryDtoOf(), { ruinId: 'ruin_2', ruinApproach: 'bold' })));
    expect(bold.intent).toEqual({ kind: 'explore_ruin', ruinId: 'ruin_2', approach: 'bold' });
    expect(bold.costText).toContain('大胆');
    // An unknown selection falls back to the first DTO ruin.
    const fallback = buildOrThrow(buildExploreRuinRequest(viewOf(mysteryDtoOf(), { ruinId: 'ruin_999' })));
    expect(fallback.intent).toEqual({ kind: 'explore_ruin', ruinId: 'ruin_1', approach: 'cautious' });

    // Full-cost caution and odds come from the same preflight before confirmation.
    const cautionText = '满持有者：只有掷出遗物时才会因持有名额上限被拒绝；其余结果不受影响。';
    const { controller, executeCalls } = await openController(request, {
      ok: true,
      value: okPreflight({
        caution: cautionText,
        odds: {
          kind: 'outcomes',
          outcomes: [
            { outcome: 'loot', label: '遗物', chanceBP: 0 },
            { outcome: 'lore', label: '传说', chanceBP: 4000 },
            { outcome: 'open', label: '破开结界', chanceBP: 6000 },
            { outcome: 'ward_strike', label: '结界反击', chanceBP: 0 },
          ],
        },
      }),
    });
    const opened = await controller.open();
    expect(opened.phase).toBe('ready');
    expect(opened.cautionText).toBe(cautionText);
    expect(opened.oddsText).toBe('遗物 0%；传说 40%；破开结界 60%；结界反击 0%');
    const text = textOf(intentDialogView(opened));
    expect(text).toContain('遗物 0%');
    expect(text).toContain('结界反击 0%');
    expect(text).toContain('持有名额上限');
    expect(await controller.confirm(3)).not.toBeNull();
    expect(executeCalls).toEqual([request.intent]);

    // A rejected preflight blocks confirmation and shows the engine reason.
    const rejected = await openController(request, {
      ok: true,
      value: okPreflight({ allowed: false, reason: '人物必须在遗迹所在省份。', odds: { kind: 'none' } }),
    });
    const blocked = await rejected.controller.open();
    expect(blocked.phase).toBe('blocked');
    expect(blocked.canConfirm).toBe(false);
    expect(textOf(intentDialogView(blocked))).toContain('人物必须在遗迹所在省份');
    expect(await rejected.controller.confirm(3)).toBeNull();
    expect(rejected.executeCalls).toHaveLength(0);

    // Missing same-source odds disable confirmation with an explanation.
    const missingOdds = await openController(request, { ok: true, value: okPreflight({ odds: { kind: 'none' } }) });
    const failed = await missingOdds.controller.open();
    expect(failed.phase).toBe('failed');
    expect(failed.canConfirm).toBe(false);
    expect(failed.failure?.code).toBe('ODDS_UNAVAILABLE');
    expect(failed.failure?.message).toContain('同源');
    expect(failed.failure?.message).toContain('禁用');
    expect(textOf(intentDialogView(failed))).toContain('同源');
    expect(await missingOdds.controller.confirm(3)).toBeNull();
    expect(missingOdds.executeCalls).toHaveLength(0);
  });

  it('confront_creature shows success chance before confirmation', async () => {
    const view = viewOf();
    const request = buildOrThrow(buildConfrontCreatureRequest(view));
    expect(request.id).toBe(MYSTERY_CONFRONT_CREATURE_DIALOG_ID);
    expect(request.intent).toEqual({ kind: 'confront_creature', creatureId: 'creature_1', approach: 'drive_off' });
    expect(request.title).toContain('对抗异兽');
    expect(request.title).toContain('石猿');
    expect(request.costText).toContain('驱退');
    expect(request.costText).toContain('成功率');
    expect(request.costText).toContain('同源');
    expect(request.costText).not.toMatch(/胜率\s*\d|必得/u);

    const slay = buildOrThrow(buildConfrontCreatureRequest(viewOf(mysteryDtoOf(), { creatureId: 'creature_2', creatureApproach: 'slay' })));
    expect(slay.intent).toEqual({ kind: 'confront_creature', creatureId: 'creature_2', approach: 'slay' });
    expect(slay.costText).toContain('击杀');

    const { controller, executeCalls } = await openController(request, {
      ok: true,
      value: okPreflight({ odds: { kind: 'chance', chanceBP: 6200 } }),
    });
    const opened = await controller.open();
    expect(opened.phase).toBe('ready');
    expect(opened.oddsText).toBe('成功率 62%');
    expect(opened.oddsText).toBe(formatPreflightOdds({ kind: 'chance', chanceBP: 6200 }));
    const text = textOf(intentDialogView(opened));
    expect(text).toContain('成功率 62%');
    expect(text).toContain('石猿');
    expect(await controller.confirm(3)).not.toBeNull();
    expect(executeCalls).toEqual([request.intent]);

    // A odds shape mismatch (outcomes instead of a single success chance) is refused.
    const wrongKind = await openController(request, {
      ok: true,
      value: okPreflight({ odds: { kind: 'outcomes', outcomes: [{ outcome: 'loot', label: '遗物', chanceBP: 10000 }] } }),
    });
    const failed = await wrongKind.controller.open();
    expect(failed.phase).toBe('failed');
    expect(failed.failure?.code).toBe('ODDS_UNAVAILABLE');
    expect(failed.canConfirm).toBe(false);
  });

  it('offer_pact picks patron and settlement', async () => {
    const view = viewOf(mysteryDtoOf(), {
      pactKind: 'guardian_ward',
      patronKind: 'ruin',
      patronId: 'ruin_1',
      settlementId: 'settlement_2',
    });
    expect(view.patronOptions.map((option) => option.value)).toEqual(['ruin_1', 'ruin_2']);
    const request = buildOrThrow(buildOfferPactRequest(view));
    expect(request.id).toBe(MYSTERY_OFFER_PACT_DIALOG_ID);
    expect(request.intent).toEqual({
      kind: 'offer_pact',
      pactKind: 'guardian_ward',
      patronRef: { kind: 'ruin', id: 'ruin_1' },
      settlementId: 'settlement_2',
    });
    expect(request.title).toContain('缔结契约');
    expect(request.title).toContain('守护结界');
    expect(request.title).toContain('霜原遗迹');
    expect(request.costText).toContain('扣款定居点');
    expect(request.costText).toContain('河畔村');
    expect(request.costText).toContain('什一税');
    expect(request.costText).toContain('成本');

    // Defaults: first creature patron and first settlement from the support read.
    const defaultRequest = buildOrThrow(buildOfferPactRequest(viewOf()));
    expect(defaultRequest.intent).toEqual({
      kind: 'offer_pact',
      pactKind: 'beast_bond',
      patronRef: { kind: 'creature', id: 'creature_1' },
      settlementId: 'settlement_1',
    });
    // Realm patron options come from realms.
    const realmPatron = viewOf(mysteryDtoOf(), { patronKind: 'realm', patronId: 'realm_2' });
    expect(realmPatron.patronOptions.map((option) => option.value)).toEqual(['realm_1', 'realm_2']);
    expect(buildOrThrow(buildOfferPactRequest(realmPatron)).intent).toMatchObject({
      patronRef: { kind: 'realm', id: 'realm_2' },
    });
    // Unknown patron/settlement ids fall back to the first available option.
    const fallback = viewOf(mysteryDtoOf(), { patronKind: 'ruin', patronId: 'ruin_999', settlementId: 'settlement_999' });
    expect(buildOrThrow(buildOfferPactRequest(fallback)).intent).toEqual({
      kind: 'offer_pact',
      pactKind: 'beast_bond',
      patronRef: { kind: 'ruin', id: 'ruin_1' },
      settlementId: 'settlement_1',
    });

    const { controller, executeCalls } = await openController(request, { ok: true, value: okPreflight() });
    const opened = await controller.open();
    expect(opened.phase).toBe('ready');
    expect(opened.oddsText).toBe('确定（不显示概率）');
    expect(textOf(intentDialogView(opened))).toContain('守护结界');
    expect(await controller.confirm(3)).not.toBeNull();
    expect(executeCalls).toEqual([request.intent]);
  });

  it('break_pact confirms an active pact', async () => {
    const view = viewOf();
    expect(view.pactOptions.map((option) => option.value)).toEqual(['pact_1', 'pact_2']);
    const request = buildOrThrow(buildBreakPactRequest(view));
    expect(request.id).toBe(MYSTERY_BREAK_PACT_DIALOG_ID);
    expect(request.intent).toEqual({ kind: 'break_pact', pactId: 'pact_1' });
    expect(request.title).toContain('解除契约');
    expect(request.title).toContain('兽契：沈青');
    expect(request.costText).toContain('伙伴：沈青');
    expect(request.costText).toContain('隐叶村');
    expect(request.costText).toContain('违约');

    const second = buildOrThrow(buildBreakPactRequest(viewOf(mysteryDtoOf(), { breakPactId: 'pact_2' })));
    expect(second.intent).toEqual({ kind: 'break_pact', pactId: 'pact_2' });
    expect(second.title).toContain('灵约：沈青');

    const { controller, executeCalls } = await openController(request, { ok: true, value: okPreflight() });
    const opened = await controller.open();
    expect(opened.phase).toBe('ready');
    expect(opened.oddsText).toBe('确定（不显示概率）');
    expect(await controller.confirm(3)).not.toBeNull();
    expect(executeCalls).toEqual([request.intent]);

    // No pacts: DTO reason disables the action and rejects the build.
    const noPacts = viewOf(mysteryDtoOf({
      pacts: [],
      actions: ALL_ACTIONS.map((action) => action.kind === 'break_pact'
        ? { kind: 'break_pact', enabled: false, reason: '当前没有可解除的契约。' }
        : action),
    }));
    expect(noPacts.actions.breakPact.enabled).toBe(false);
    expect(noPacts.actions.breakPact.reasonText).toBe('当前没有可解除的契约。');
    const noPactsBuild = buildBreakPactRequest(noPacts);
    expect(noPactsBuild.ok).toBe(false);
    if (!noPactsBuild.ok) expect(noPactsBuild.reason).toContain('没有可解除的契约');
  });

  it('transfer_artifact picks holder and recipient', async () => {
    const view = viewOf();
    // Only artifacts held by the controlled character can be transferred.
    expect(view.artifactOptions.map((option) => option.value)).toEqual(['artifact_1']);
    const request = buildOrThrow(buildTransferArtifactRequest(view));
    expect(request.id).toBe(MYSTERY_TRANSFER_ARTIFACT_DIALOG_ID);
    expect(request.intent).toEqual({
      kind: 'transfer_artifact',
      artifactId: 'artifact_1',
      recipientCharacterId: 'character_000002',
    });
    expect(request.title).toContain('移交器物');
    expect(request.title).toContain('奠基者之印');
    expect(request.title).toContain('林岚');
    expect(request.costText).toContain('接收人');
    expect(request.costText).toContain('受控角色');
    expect(request.costText).toContain('不可撤销');

    const picked = buildOrThrow(buildTransferArtifactRequest(viewOf(mysteryDtoOf(), { recipientCharacterId: 'character_000003' })));
    expect(picked.intent).toEqual({
      kind: 'transfer_artifact',
      artifactId: 'artifact_1',
      recipientCharacterId: 'character_000003',
    });
    // Unknown recipient falls back to the first non-controlled alive person.
    const fallback = buildOrThrow(buildTransferArtifactRequest(viewOf(mysteryDtoOf(), { recipientCharacterId: 'character_999' })));
    expect(fallback.intent).toMatchObject({ recipientCharacterId: 'character_000002' });

    const { controller, executeCalls } = await openController(request, { ok: true, value: okPreflight() });
    const opened = await controller.open();
    expect(opened.phase).toBe('ready');
    expect(opened.oddsText).toBe('确定（不显示概率）');
    expect(await controller.confirm(3)).not.toBeNull();
    expect(executeCalls).toEqual([request.intent]);

    // No artifacts held: DTO reason disables the action and rejects the build.
    const noHold = viewOf(mysteryDtoOf({
      artifacts: [],
      actions: ALL_ACTIONS.map((action) => action.kind === 'transfer_artifact'
        ? { kind: 'transfer_artifact', enabled: false, reason: '受控角色当前未持有任何器物。' }
        : action),
    }));
    expect(noHold.artifactOptions).toEqual([]);
    expect(noHold.actions.transferArtifact.enabled).toBe(false);
    expect(noHold.actions.transferArtifact.reasonText).toBe('受控角色当前未持有任何器物。');
    // No other living people: the extra selector reason disables the action.
    const noRecipients = viewOf(mysteryDtoOf(), {}, snapshotOf(), { ...SUPPORT, recipients: [] });
    expect(noRecipients.recipientOptions).toEqual([]);
    expect(noRecipients.actions.transferArtifact.enabled).toBe(false);
    expect(noRecipients.actions.transferArtifact.reasonText).toContain('其它在世人物');
    const noRecipientsBuild = buildTransferArtifactRequest(noRecipients);
    expect(noRecipientsBuild.ok).toBe(false);
  });

  it('enter_realm lists monthly risks before confirmation', async () => {
    const view = viewOf();
    const request = buildOrThrow(buildEnterRealmRequest(view));
    expect(request.id).toBe(MYSTERY_ENTER_REALM_DIALOG_ID);
    expect(request.intent).toEqual({ kind: 'enter_realm', realmId: 'realm_1' });
    expect(request.title).toContain('进入灵域');
    expect(request.title).toContain('余烬之护');
    expect(request.costText).toContain('受困');
    expect(request.costText).toContain('通过试炼');
    expect(request.costText).toContain('同源');
    expect(request.costText).toContain('不相乘不归一');

    const second = buildOrThrow(buildEnterRealmRequest(viewOf(mysteryDtoOf(), { enterRealmId: 'realm_2' })));
    expect(second.intent).toEqual({ kind: 'enter_realm', realmId: 'realm_2' });

    const { controller, executeCalls } = await openController(request, {
      ok: true,
      value: okPreflight({
        odds: {
          kind: 'outcomes',
          outcomes: [
            { outcome: 'realm_trapped', label: '受困', chanceBP: 1500 },
            { outcome: 'realm_trial_passed', label: '通过试炼', chanceBP: 4000 },
          ],
        },
      }),
    });
    const opened = await controller.open();
    expect(opened.phase).toBe('ready');
    expect(opened.oddsText).toBe('受困 15%；通过试炼 40%');
    expect(opened.oddsText).toBe(formatPreflightOdds({
      kind: 'outcomes',
      outcomes: [
        { outcome: 'realm_trapped', label: '受困', chanceBP: 1500 },
        { outcome: 'realm_trial_passed', label: '通过试炼', chanceBP: 4000 },
      ],
    }));
    const text = textOf(intentDialogView(opened));
    expect(text).toContain('受困 15%');
    expect(text).toContain('通过试炼 40%');
    expect(await controller.confirm(3)).not.toBeNull();
    expect(executeCalls).toEqual([request.intent]);

    // A single chance is not the two-line monthly risk display; it is refused.
    const wrongKind = await openController(request, {
      ok: true,
      value: okPreflight({ odds: { kind: 'chance', chanceBP: 4000 } }),
    });
    const failed = await wrongKind.controller.open();
    expect(failed.phase).toBe('failed');
    expect(failed.failure?.code).toBe('ODDS_UNAVAILABLE');
  });

  it('leave_realm confirms the exit', async () => {
    const view = viewOf();
    expect(view.leaveRealmOptions.map((option) => option.value)).toEqual(['realm_2']);
    const request = buildOrThrow(buildLeaveRealmRequest(view));
    expect(request.id).toBe(MYSTERY_LEAVE_REALM_DIALOG_ID);
    expect(request.intent).toEqual({ kind: 'leave_realm', realmId: 'realm_2' });
    expect(request.title).toContain('离开灵域');
    expect(request.title).toContain('潮汐之镜');
    expect(request.costText).toContain('停留 1/6 月');
    expect(request.costText).toContain('离开');

    const { controller, executeCalls } = await openController(request, { ok: true, value: okPreflight() });
    const opened = await controller.open();
    expect(opened.phase).toBe('ready');
    expect(opened.oddsText).toBe('确定（不显示概率）');
    expect(textOf(intentDialogView(opened))).toContain('潮汐之镜');
    expect(await controller.confirm(3)).not.toBeNull();
    expect(executeCalls).toEqual([request.intent]);

    // Not in any realm: DTO reason disables the action and rejects the build.
    const outside = viewOf(mysteryDtoOf({
      realms: REALMS.map((realm) => ({ ...realm, visitorCharacterId: null, visitorLabel: null, enteredMonthIndex: null })),
      actions: ALL_ACTIONS.map((action) => action.kind === 'leave_realm'
        ? { kind: 'leave_realm', enabled: false, reason: '受控角色当前不在任何灵域中。' }
        : action),
    }));
    expect(outside.leaveRealmOptions).toEqual([]);
    expect(outside.actions.leaveRealm.enabled).toBe(false);
    expect(outside.actions.leaveRealm.reasonText).toBe('受控角色当前不在任何灵域中。');
    const outsideBuild = buildLeaveRealmRequest(outside);
    expect(outsideBuild.ok).toBe(false);
  });
});

describe('M11 mystery page: odds guard and property-based invariants', () => {
  it('requires same-source odds only for the three odds-bearing intents', () => {
    expect(requiredMysteryOddsKind('explore_ruin')).toBe('outcomes');
    expect(requiredMysteryOddsKind('confront_creature')).toBe('chance');
    expect(requiredMysteryOddsKind('enter_realm')).toBe('outcomes');
    for (const kind of ['offer_pact', 'break_pact', 'transfer_artifact', 'leave_realm'] as const) {
      expect(requiredMysteryOddsKind(kind)).toBeNull();
    }
    const none = { ok: true as const, value: okPreflight() };
    expect(enforceMysteryOdds({ kind: 'leave_realm', realmId: 'realm_2' }, none)).toBe(none);
    const guarded = enforceMysteryOdds({ kind: 'explore_ruin', ruinId: 'ruin_1', approach: 'cautious' }, none);
    expect(guarded.ok).toBe(false);
    if (!guarded.ok) {
      expect(guarded.code).toBe('ODDS_UNAVAILABLE');
      expect(guarded.dataStatus).toBe('unchanged');
      expect(guarded.message).toContain('同源');
      expect(guarded.message).toContain('禁用');
      expect(guarded.nextStep.length).toBeGreaterThan(0);
    }
    // Empty outcome lists are also missing odds.
    const emptyOutcomes = enforceMysteryOdds(
      { kind: 'enter_realm', realmId: 'realm_1' },
      { ok: true, value: okPreflight({ odds: { kind: 'outcomes', outcomes: [] } }) },
    );
    expect(emptyOutcomes.ok).toBe(false);
  });

  it('property: missing or mismatched preflight odds always disable odds-bearing intents (fast-check)', () => {
    const oddsArb: fc.Arbitrary<PreflightOdds> = fc.oneof(
      fc.constant<PreflightOdds>({ kind: 'none' }),
      fc.record({ kind: fc.constant('chance' as const), chanceBP: fc.integer({ min: 0, max: 10_000 }) }),
      fc.record({
        kind: fc.constant('outcomes' as const),
        outcomes: fc.array(
          fc.record({
            outcome: fc.constantFrom('loot', 'lore', 'open', 'ward_strike', 'realm_trapped', 'realm_trial_passed'),
            label: fc.constantFrom('遗物', '传说', '受困', '通过试炼'),
            chanceBP: fc.integer({ min: 0, max: 10_000 }),
          }),
          { minLength: 0, maxLength: 4 },
        ),
      }),
      fc.constant<PreflightOdds>({ kind: 'multi-step' }),
    );
    fc.assert(
      fc.property(
        fc.constantFrom<'explore_ruin' | 'confront_creature' | 'enter_realm' | 'offer_pact'>(
          'explore_ruin', 'confront_creature', 'enter_realm', 'offer_pact',
        ),
        oddsArb,
        fc.boolean(),
        (kind, odds, allowed) => {
          const intent: UiIntent =
            kind === 'explore_ruin' ? { kind, ruinId: 'ruin_1', approach: 'cautious' }
              : kind === 'confront_creature' ? { kind, creatureId: 'creature_1', approach: 'drive_off' }
                : kind === 'enter_realm' ? { kind, realmId: 'realm_1' }
                  : { kind: 'offer_pact', pactKind: 'beast_bond', patronRef: { kind: 'creature', id: 'creature_1' }, settlementId: 'settlement_1' };
          const result = enforceMysteryOdds(intent, {
            ok: true,
            value: okPreflight({ allowed, odds }),
          });
          const required = requiredMysteryOddsKind(kind);
          if (required === null || !allowed) {
            // Non-odds intents and rejected preflights pass through unchanged.
            expect(result.ok).toBe(true);
            return;
          }
          const okOdds = required === 'chance'
            ? odds.kind === 'chance'
            : odds.kind === 'outcomes' && odds.outcomes.length > 0;
          expect(result.ok).toBe(okOdds);
          if (!result.ok) {
            expect(result.code).toBe('ODDS_UNAVAILABLE');
            expect(result.message).toContain('同源');
          }
        },
      ),
      { seed: 20261230, numRuns: 60 },
    );
  });

  it('property: selections always resolve inside the option list and generated intents only reference DTO ids (fast-check)', () => {
    const ids = ['ruin_1', 'ruin_2', 'missing', ''] as const;
    fc.assert(
      fc.property(
        fc.constantFrom(...ids),
        fc.constantFrom(...ids),
        fc.constantFrom(...ids),
        fc.constantFrom(...ids),
        fc.constantFrom(...ids),
        fc.constantFrom(...ids),
        (ruinId, creatureId, pactId, artifactId, realmId, settlementId) => {
          const view = viewOf(mysteryDtoOf(), {
            ruinId,
            creatureId,
            breakPactId: pactId,
            transferArtifactId: artifactId,
            recipientCharacterId: 'character_000002',
            enterRealmId: realmId,
            leaveRealmId: realmId,
            settlementId,
          });
          expect(view.ruinOptions.map((option) => option.value)).toContain(view.selectedRuinId);
          expect(view.creatureOptions.map((option) => option.value)).toContain(view.selectedCreatureId);
          expect(view.pactOptions.map((option) => option.value)).toContain(view.selectedPactId);
          expect(view.artifactOptions.map((option) => option.value)).toContain(view.selectedArtifactId);
          expect(view.realmOptions.map((option) => option.value)).toContain(view.selectedRealmId);
          expect(view.leaveRealmOptions.map((option) => option.value)).toContain(view.selectedLeaveRealmId);

          const explore = buildExploreRuinRequest(view);
          if (explore.ok && explore.request.intent.kind === 'explore_ruin') {
            const ruinId = explore.request.intent.ruinId;
            expect(view.ruins.some((ruin) => ruin.ruinId === ruinId)).toBe(true);
          }
          const confront = buildConfrontCreatureRequest(view);
          if (confront.ok && confront.request.intent.kind === 'confront_creature') {
            const creatureId = confront.request.intent.creatureId;
            expect(view.creatures.some((creature) => creature.creatureId === creatureId)).toBe(true);
          }
          const breakPact = buildBreakPactRequest(view);
          if (breakPact.ok && breakPact.request.intent.kind === 'break_pact') {
            const pactId = breakPact.request.intent.pactId;
            expect(view.pacts.some((pact) => pact.pactId === pactId)).toBe(true);
          }
          const transfer = buildTransferArtifactRequest(view);
          if (transfer.ok && transfer.request.intent.kind === 'transfer_artifact') {
            const { artifactId: pickedArtifact, recipientCharacterId } = transfer.request.intent;
            expect(view.artifacts.some((artifact) => artifact.artifactId === pickedArtifact)).toBe(true);
            expect(view.recipientOptions.map((option) => option.value)).toContain(recipientCharacterId);
            expect(recipientCharacterId).not.toBe(view.controlledCharacterId);
          }
          const enter = buildEnterRealmRequest(view);
          if (enter.ok && enter.request.intent.kind === 'enter_realm') {
            const realmIdPicked = enter.request.intent.realmId;
            expect(view.realms.some((realm) => realm.realmId === realmIdPicked)).toBe(true);
          }
          const leave = buildLeaveRealmRequest(view);
          if (leave.ok && leave.request.intent.kind === 'leave_realm') {
            const realmIdPicked = leave.request.intent.realmId;
            expect(view.realms.some((realm) => realm.realmId === realmIdPicked)).toBe(true);
          }
        },
      ),
      { seed: 20261230, numRuns: 60 },
    );
  });

  it('property: any running operation disables every mystery write with its label (fast-check)', () => {
    const labels = ['执行行动', '推进月份', '探索遗迹', '缔结契约', '移交器物'];
    fc.assert(
      fc.property(fc.constantFrom(...labels), (label) => {
        const running: OperationState = { status: 'running', id: 'op', label, cancelSupported: false };
        const view = viewOf(mysteryDtoOf(), {}, snapshotOf({ operation: running }));
        for (const action of [
          view.actions.exploreRuin,
          view.actions.confrontCreature,
          view.actions.offerPact,
          view.actions.breakPact,
          view.actions.transferArtifact,
          view.actions.enterRealm,
          view.actions.leaveRealm,
        ]) {
          expect(action.enabled).toBe(false);
          expect(action.reasonText).toContain(label);
        }
        const builds: MysteryRequestBuild[] = [
          buildExploreRuinRequest(view),
          buildConfrontCreatureRequest(view),
          buildOfferPactRequest(view),
          buildBreakPactRequest(view),
          buildTransferArtifactRequest(view),
          buildEnterRealmRequest(view),
          buildLeaveRealmRequest(view),
        ];
        for (const build of builds) {
          expect(build.ok).toBe(false);
          if (!build.ok) expect(build.reason).toContain(label);
        }
      }),
      { seed: 20261230, numRuns: 40 },
    );
  });
});
