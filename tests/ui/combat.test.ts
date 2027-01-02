import { readFileSync } from 'node:fs';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { DataStatus, PortResult } from '../../src/ui/adapters/port';
import type {
  CaptiveDto,
  CombatCandidateDto,
  CombatDomainDto,
} from '../../src/ui/domains';
import type { CombatOrderRule, StartCombatIntent, UiIntent } from '../../src/ui/intents';
import type {
  DashboardDto,
  IntentOutcome,
  NarrativeEventDto,
  OperationState,
  PersonSummaryDto,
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
import CombatPage, {
  COMBAT_AVOID_DIALOG_ID,
  COMBAT_CONTROLS,
  COMBAT_ESCAPE_DIALOG_ID,
  COMBAT_MAX_ORDERS,
  COMBAT_MAX_TEAM_SIZE,
  COMBAT_RELEASE_DIALOG_ID,
  COMBAT_START_DIALOG_ID,
  acceptCombatRead,
  addCombatOrderRule,
  beginCombatRead,
  buildAttemptEscapeRequest,
  buildAvoidConflictRequest,
  buildReleaseCaptiveRequest,
  buildStartCombatRequest,
  combatQuery,
  combatQueryKey,
  combatResultView,
  combatView,
  defaultCombatControls,
  defaultCombatOrderControls,
  initialCombatReadState,
  removeCombatOrderRule,
  selectCombatAvoidTarget,
  selectCombatMode,
  selectCombatObjective,
  toggleCombatAlly,
  toggleCombatOpponent,
  updateCombatOrderRule,
  type CombatControls,
  type CombatReadState,
  type CombatView,
} from '../../src/ui/pages/combat';

type ActiveSession = Exclude<UiSession, { readonly kind: 'none' }>;

const SCOPE: SessionScope = { engine: 'm6', worldId: 'world_a', branchId: 'main' };
const M9_SCOPE: SessionScope = { engine: 'm9', worldId: 'world_b', branchId: 'main' };

const CONTROLLED: PersonSummaryDto = {
  characterId: 'character_000001',
  name: '沈青',
  ageMonths: 240,
  lifeStatus: 'living',
  locationId: 'shinobi-m1:location-hidden-leaf',
  locationName: '隐叶村',
  professionId: 'shinobi-m5:profession-1',
  professionLabel: '剑客',
  health: { vitality: 700, energy: 500, injuryCount: 0, captive: false },
};

const CANDIDATES: readonly CombatCandidateDto[] = [
  { characterId: 'character_000002', label: '林岚', status: 'living', locationId: 'shinobi-m1:location-hidden-leaf' },
  { characterId: 'character_000003', label: '赵石', status: 'living', locationId: 'shinobi-m1:location-hidden-leaf' },
  { characterId: 'character_000004', label: '钱七', status: 'living', locationId: 'shinobi-m1:location-hidden-leaf' },
  { characterId: 'character_000005', label: '孙八', status: 'living', locationId: 'shinobi-m1:location-hidden-leaf' },
];

const START_ENABLED = { kind: 'start_combat', enabled: true, reason: null } as const;
const AVOID_ENABLED = { kind: 'avoid_conflict', enabled: true, reason: null } as const;
const ESCAPE_DISABLED = { kind: 'attempt_escape', enabled: false, reason: '当前受控角色不是俘虏。' } as const;
const RELEASE_DISABLED = { kind: 'release_captive', enabled: false, reason: '当前没有可由受控角色释放的俘虏。' } as const;

function combatDtoOf(overrides: Partial<CombatDomainDto> = {}): CombatDomainDto {
  return {
    domain: 'combat',
    scope: SCOPE,
    revision: 3,
    targets: CANDIDATES.map((candidate) => ({
      kind: 'character',
      id: candidate.characterId,
      label: candidate.label,
      detail: '隐叶村',
    })),
    actions: [START_ENABLED, AVOID_ENABLED, ESCAPE_DISABLED, RELEASE_DISABLED],
    monthIndex: 2,
    arenaId: 'shinobi-m4:arena-p1',
    strikeTechniqueId: 'shinobi-m4:technique-basic-strike',
    allies: CANDIDATES,
    opponents: CANDIDATES,
    captives: [],
    ...overrides,
  };
}

function monthZeroDto(): CombatDomainDto {
  return combatDtoOf({
    monthIndex: 0,
    actions: [
      { kind: 'start_combat', enabled: false, reason: '第 0 月还不能交锋，请先推进月份。' },
      AVOID_ENABLED,
      ESCAPE_DISABLED,
      RELEASE_DISABLED,
    ],
  });
}

function dashboardOf(overrides: Partial<DashboardDto> = {}): DashboardDto {
  return {
    scope: SCOPE,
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
    kind: 'm6',
    epoch: 1,
    scope: SCOPE,
    capabilities: ['career-combat', 'civilization'],
    revision: 3,
    dashboard: dashboardOf(),
    lock: 'owned',
    ...overrides,
  };
}

function snapshotOf(overrides: Partial<UiSnapshot> = {}): UiSnapshot {
  return {
    route: { id: 'combat', params: {} },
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

function m9Snapshot(): UiSnapshot {
  return snapshotOf({
    session: sessionOf({
      kind: 'm9',
      scope: M9_SCOPE,
      capabilities: ['standard-legacy'],
      dashboard: dashboardOf({ scope: M9_SCOPE, controlledCharacterId: null, controlledCharacter: null }),
    }),
  });
}

function m9CombatDto(): CombatDomainDto {
  const reason = '「标准与传承」世界仅只读展示该资料，不提供此操作；请改用「生涯与天下」玩法。';
  return combatDtoOf({
    scope: M9_SCOPE,
    monthIndex: 4,
    arenaId: null,
    strikeTechniqueId: null,
    allies: [],
    opponents: [],
    captives: [],
    targets: [],
    actions: [
      { kind: 'start_combat', enabled: false, reason },
      { kind: 'avoid_conflict', enabled: false, reason },
      { kind: 'attempt_escape', enabled: false, reason },
      { kind: 'release_captive', enabled: false, reason },
    ],
  });
}

function controlsOf(overrides: Partial<CombatControls> = {}): CombatControls {
  return { ...defaultCombatControls(), ...overrides };
}

function viewOf(
  dto: CombatDomainDto | null = combatDtoOf(),
  overrides: Partial<CombatControls> = {},
  snapshot: UiSnapshot = snapshotOf(),
): CombatView {
  return combatView(snapshot, dto, controlsOf(overrides));
}

function okDto(value: CombatDomainDto): PortResult<CombatDomainDto> {
  return { ok: true, value };
}

function failedRead(code = 'READ_FAILED', dataStatus: DataStatus = 'unchanged'): PortResult<CombatDomainDto> {
  return {
    ok: false,
    code,
    dataStatus,
    message: '读取交锋与俘虏失败；未写入、未改变任何数据。',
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

function outcomeOf(events: readonly NarrativeEventDto[], revision = 4): IntentOutcome {
  return {
    revision,
    dashboard: dashboardOf({
      revision,
      controlledCharacter: {
        ...CONTROLLED,
        health: { vitality: 0, energy: 10, injuryCount: 1, captive: false },
      },
    }),
    events,
  };
}

const COMBAT_EVENTS: readonly NarrativeEventDto[] = [
  {
    eventId: 'evt_000001',
    sequence: 1,
    month: 2,
    type: 'combat_encounter_started',
    title: '战斗开始',
    detail: '切磋开始。',
    characterIds: [CONTROLLED.characterId, 'character_000002'],
  },
  {
    eventId: 'evt_000002',
    sequence: 2,
    month: 2,
    type: 'combat_injury_applied',
    title: '战斗受伤',
    detail: '躯干受伤 1 级。',
    characterIds: [CONTROLLED.characterId],
  },
  {
    eventId: 'evt_000003',
    sequence: 3,
    month: 2,
    type: 'combat_encounter_resolved',
    title: '战斗结束',
    detail: '切磋结束，目标未达成。',
    characterIds: [CONTROLLED.characterId, 'character_000002'],
  },
];

describe('M11 combat page: module boundaries', () => {
  it('default-exports a page component that only imports UI-layer modules', () => {
    expect(typeof CombatPage).toBe('function');
    const source = readFileSync(new URL('../../src/ui/pages/combat.tsx', import.meta.url), 'utf8');
    expect(source).not.toMatch(/from ['"][^'"]*\/(app|simulation|workers|persistence)\//);
    expect(source).not.toMatch(/import\(['"][^'"]*\/(app|simulation|workers|persistence)\//);
    expect(source).not.toMatch(/from ['"]three['"]/);
    expect(source).toContain('data-m11-control');
  });

  it('declares the ledger control locators for the four combat intents', () => {
    expect(COMBAT_CONTROLS).toEqual({
      start: 'combat.start.submit',
      avoid: 'combat.avoid.submit',
      escape: 'combat.escape.submit',
      release: 'combat.release.submit',
    });
    expect(COMBAT_MAX_TEAM_SIZE).toBe(3);
    expect(COMBAT_MAX_ORDERS).toBe(8);
  });
});

describe('M11 combat page: read state and query keys', () => {
  it('defaults controls and builds session-bound queries ignoring revision', () => {
    expect(defaultCombatControls()).toEqual({
      mode: 'sparring',
      objectiveKind: 'defeat',
      objectiveCharacterId: '',
      allyIds: [],
      opponentIds: null,
      orders: null,
      avoidTargetId: null,
    });
    expect(defaultCombatOrderControls('shinobi-m4:technique-basic-strike')).toEqual([
      { conditionKind: 'always', thresholdBP: '', actionId: 'strike' },
    ]);
    expect(defaultCombatOrderControls(null)).toEqual([]);

    const query = combatQuery(snapshotOf());
    expect(query).toEqual({ kind: 'combat' });
    expect(combatQuery(snapshotOf({ session: { kind: 'none' } }))).toBeNull();
    const key = combatQueryKey(snapshotOf(), query!);
    expect(key).not.toBeNull();
    expect(combatQueryKey(snapshotOf({ session: sessionOf({ revision: 88 }) }), query!)).toBe(key);
    expect(combatQueryKey(snapshotOf({ session: sessionOf({ epoch: 2 }) }), query!)).not.toBe(key);
    expect(combatQueryKey(m9Snapshot(), query!)).not.toBe(key);
    expect(combatQueryKey(snapshotOf({ session: { kind: 'none' } }), query!)).toBeNull();
  });

  it('ignores out-of-order responses and keeps the old projection as not-latest on failure', () => {
    let state: CombatReadState = initialCombatReadState();
    state = beginCombatRead(state, { queryKey: 'q1', requestId: 1 });
    state = beginCombatRead(state, { queryKey: 'q2', requestId: 2 });
    state = acceptCombatRead(state, { requestId: 1, queryKey: 'q1', result: okDto(combatDtoOf({ revision: 9 })) });
    expect(state.dto).toBeNull();
    expect(state.phase).toBe('loading');
    state = acceptCombatRead(state, { requestId: 2, queryKey: 'q2', result: okDto(combatDtoOf({ revision: 4 })) });
    expect(state.phase).toBe('ready');
    expect(state.dto?.revision).toBe(4);

    state = beginCombatRead(state, { queryKey: 'q2', requestId: 3 });
    state = acceptCombatRead(state, { requestId: 3, queryKey: 'q2', result: failedRead() });
    expect(state.phase).toBe('error');
    expect(state.dto?.revision).toBe(4);
    expect(state.stale).toBe(true);
    expect(state.error?.code).toBe('READ_FAILED');
  });

  it('property: late responses for another request id never land in the combat state (fast-check)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 20 }), fc.integer({ min: 0, max: 40 }), (currentId, offset) => {
        let scoped = beginCombatRead(initialCombatReadState(), { queryKey: 'q', requestId: currentId });
        scoped = acceptCombatRead(scoped, { requestId: currentId, queryKey: 'q', result: okDto(combatDtoOf({ revision: 2 })) });
        const before = scoped;
        const after = acceptCombatRead(scoped, {
          requestId: currentId + offset + 1,
          queryKey: 'q',
          result: okDto(combatDtoOf({ revision: 8 })),
        });
        expect(after).toEqual(before);
        expect(after.dto?.revision).toBe(2);
      }),
      { seed: 20261229, numRuns: 40 },
    );
  });
});

describe('M11 combat page: intent building and form rules', () => {
  it('start_combat validates opponents allies objectives and month zero', () => {
    const monthZero = viewOf(monthZeroDto());
    expect(monthZero.monthText).toBe('第 0 月');
    expect(monthZero.startCombat.enabled).toBe(false);
    expect(monthZero.startCombat.reasonText).toBe('第 0 月还不能交锋，请先推进月份。');
    const zeroBuild = buildStartCombatRequest(monthZero);
    expect(zeroBuild.ok).toBe(false);
    if (!zeroBuild.ok) expect(zeroBuild.reason).toContain('第 0 月');

    const view = viewOf();
    expect(view.startCombat.enabled).toBe(true);
    expect(view.selectedOpponentIds).toEqual(['character_000002']);
    expect(view.opponentOptions[0]?.selected).toBe(true);
    expect(view.opponentOptions[1]?.selected).toBe(false);
    const build = buildStartCombatRequest(view);
    expect(build.ok).toBe(true);
    if (!build.ok) return;
    expect(build.request.id).toBe(COMBAT_START_DIALOG_ID);
    expect(build.request.intent).toEqual({
      kind: 'start_combat',
      arenaId: 'shinobi-m4:arena-p1',
      mode: 'sparring',
      objective: { kind: 'defeat' },
      allyIds: ['character_000001'],
      opponentIds: ['character_000002'],
      orders: [
        { condition: { kind: 'always' }, actionId: 'strike', techniqueId: 'shinobi-m4:technique-basic-strike' },
        { condition: { kind: 'always' }, actionId: 'guard', techniqueId: null },
      ],
      interruptionPolicy: 'important-events',
    });
    expect(build.request.title).toContain('发起交锋');
    expect(build.request.title).toContain('切磋');
    expect(build.request.costText).toContain('盟友：');
    expect(build.request.costText).toContain('对手：');
    expect(build.request.costText).toContain('不提供胜率');

    // Teams are sorted ascending by stable id and include the controlled character.
    const sortedView = viewOf(combatDtoOf(), {
      allyIds: ['character_000004', 'character_000002'],
      opponentIds: ['character_000005', 'character_000003'],
    });
    const sortedBuild = buildStartCombatRequest(sortedView);
    expect(sortedBuild.ok).toBe(true);
    if (sortedBuild.ok && sortedBuild.request.intent.kind === 'start_combat') {
      expect(sortedBuild.request.intent.allyIds).toEqual(['character_000001', 'character_000002', 'character_000004']);
      expect(sortedBuild.request.intent.opponentIds).toEqual(['character_000003', 'character_000005']);
    }

    // Teams never overlap; the option reason is visible and build rejects crafted overlap.
    const overlapView = viewOf(combatDtoOf(), {
      allyIds: ['character_000003'],
      opponentIds: ['character_000002', 'character_000003'],
    });
    expect(overlapView.allyOptions.find((option) => option.characterId === 'character_000003')?.selected).toBe(true);
    expect(overlapView.opponentOptions.find((option) => option.characterId === 'character_000003')?.selected).toBe(true);
    const overlapBuild = buildStartCombatRequest(overlapView);
    expect(overlapBuild.ok).toBe(false);
    if (!overlapBuild.ok) expect(overlapBuild.reason).toContain('不能重叠');
    const blockedOpponent = viewOf(combatDtoOf(), { allyIds: ['character_000003'] });
    expect(blockedOpponent.opponentOptions.find((option) => option.characterId === 'character_000003')?.disabled).toBe(true);
    expect(blockedOpponent.opponentOptions.find((option) => option.characterId === 'character_000003')?.reason).toContain('不能重叠');
    const toggled = toggleCombatOpponent(
      controlsOf({ allyIds: ['character_000003'] }),
      blockedOpponent,
      'character_000003',
      true,
    );
    expect(toggled.opponentIds).toBeNull();

    // Ally team cap: controlled character + at most two allies.
    const allyCapView = viewOf(combatDtoOf(), { allyIds: ['character_000002', 'character_000003'] });
    expect(allyCapView.allyOptions.find((option) => option.characterId === 'character_000004')?.disabled).toBe(true);
    expect(allyCapView.allyOptions.find((option) => option.characterId === 'character_000004')?.reason).toContain('最多 3 人');
    const allyTooMany = buildStartCombatRequest(viewOf(combatDtoOf(), {
      allyIds: ['character_000002', 'character_000003', 'character_000004'],
    }));
    expect(allyTooMany.ok).toBe(false);
    if (!allyTooMany.ok) expect(allyTooMany.reason).toContain('最多 3 人');

    // Opponent team cap: at most three.
    const opponentCapView = viewOf(combatDtoOf(), {
      opponentIds: ['character_000002', 'character_000003', 'character_000004'],
    });
    expect(opponentCapView.opponentOptions.find((option) => option.characterId === 'character_000005')?.disabled).toBe(true);
    expect(opponentCapView.opponentOptions.find((option) => option.characterId === 'character_000005')?.reason).toContain('对手最多 3 人');
    const opponentTooMany = buildStartCombatRequest(viewOf(combatDtoOf(), {
      opponentIds: ['character_000002', 'character_000003', 'character_000004', 'character_000005'],
    }));
    expect(opponentTooMany.ok).toBe(false);
    if (!opponentTooMany.ok) expect(opponentTooMany.reason).toContain('对手最多 3 人');

    const noOpponent = buildStartCombatRequest(viewOf(combatDtoOf(), { opponentIds: [] }));
    expect(noOpponent.ok).toBe(false);
    if (!noOpponent.ok) expect(noOpponent.reason).toContain('至少选择一名对手');

    // Objectives: capture is forbidden while sparring and targets an opponent.
    const captureSparringView = viewOf(combatDtoOf(), {
      objectiveKind: 'capture',
      objectiveCharacterId: 'character_000002',
    });
    expect(captureSparringView.objectiveOptions.find((option) => option.value === 'capture')?.disabled).toBe(true);
    expect(captureSparringView.objectiveOptions.find((option) => option.value === 'capture')?.reason).toContain('切磋');
    const captureSparring = buildStartCombatRequest(captureSparringView);
    expect(captureSparring.ok).toBe(false);
    if (!captureSparring.ok) expect(captureSparring.reason).toContain('切磋');
    const hostileCapture = buildStartCombatRequest(viewOf(combatDtoOf(), {
      mode: 'hostile',
      objectiveKind: 'capture',
      objectiveCharacterId: 'character_000002',
    }));
    expect(hostileCapture.ok).toBe(true);
    if (hostileCapture.ok && hostileCapture.request.intent.kind === 'start_combat') {
      expect(hostileCapture.request.intent.mode).toBe('hostile');
      expect(hostileCapture.request.intent.objective).toEqual({ kind: 'capture', characterId: 'character_000002' });
    }

    const escapeView = viewOf(combatDtoOf(), {
      objectiveKind: 'escape',
      allyIds: ['character_000002'],
      opponentIds: ['character_000003'],
    });
    expect(escapeView.objectiveTargetOptions.map((option) => option.value)).toEqual(['character_000001', 'character_000002']);
    expect(escapeView.objectiveTargetValue).toBe('character_000001');
    const escapeBuild = buildStartCombatRequest(escapeView);
    expect(escapeBuild.ok).toBe(true);
    if (escapeBuild.ok && escapeBuild.request.intent.kind === 'start_combat') {
      expect(escapeBuild.request.intent.objective).toEqual({ kind: 'escape', characterId: 'character_000001' });
    }
    const captureWithoutTargets = buildStartCombatRequest(viewOf(combatDtoOf(), {
      mode: 'hostile',
      objectiveKind: 'capture',
      opponentIds: [],
    }));
    expect(captureWithoutTargets.ok).toBe(false);
    if (!captureWithoutTargets.ok) expect(captureWithoutTargets.reason).toContain('俘虏');

    // Missing arena or controlled character cannot start a fight.
    const noArena = buildStartCombatRequest(viewOf(combatDtoOf({ arenaId: null })));
    expect(noArena.ok).toBe(false);
    if (!noArena.ok) expect(noArena.reason).toContain('场地');
    const noActorSnapshot = snapshotOf({
      session: sessionOf({
        dashboard: dashboardOf({ controlledCharacterId: null, controlledCharacter: null }),
      }),
    });
    const noActor = buildStartCombatRequest(viewOf(combatDtoOf(), {}, noActorSnapshot));
    expect(noActor.ok).toBe(false);
    if (!noActor.ok) expect(noActor.reason).toContain('受控角色');

    // strike is hidden when the DTO has no strike technique.
    const noStrike = viewOf(combatDtoOf({ strikeTechniqueId: null }));
    expect(noStrike.orderActionOptions.map((option) => option.value)).not.toContain('strike');
    expect(noStrike.orders).toEqual([]);
    const noStrikeBuild = buildStartCombatRequest(noStrike);
    expect(noStrikeBuild.ok).toBe(true);
    if (noStrikeBuild.ok && noStrikeBuild.request.intent.kind === 'start_combat') {
      expect(noStrikeBuild.request.intent.orders).toEqual([
        { condition: { kind: 'always' }, actionId: 'guard', techniqueId: null },
      ]);
    }
    const craftedStrike = buildStartCombatRequest(viewOf(combatDtoOf({ strikeTechniqueId: null }), {
      orders: [{ conditionKind: 'always', thresholdBP: '', actionId: 'strike' }],
    }));
    expect(craftedStrike.ok).toBe(false);
    if (!craftedStrike.ok) expect(craftedStrike.reason).toContain('打击');

    // Conditional orders: thresholds are 0..10000 BP integers, echoed without clamping.
    const conditional = buildStartCombatRequest(viewOf(combatDtoOf(), {
      orders: [{ conditionKind: 'vitality_below', thresholdBP: '3000', actionId: 'strike' }],
    }));
    expect(conditional.ok).toBe(true);
    if (conditional.ok && conditional.request.intent.kind === 'start_combat') {
      expect(conditional.request.intent.orders[0]).toEqual({
        condition: { kind: 'vitality_below', thresholdBP: 3000 },
        actionId: 'strike',
        techniqueId: 'shinobi-m4:technique-basic-strike',
      });
      expect(conditional.request.intent.orders[1]).toEqual({
        condition: { kind: 'always' },
        actionId: 'guard',
        techniqueId: null,
      });
    }
    for (const badThreshold of ['abc', '-1', '10001', '1.5', '']) {
      const bad = buildStartCombatRequest(viewOf(combatDtoOf(), {
        orders: [{ conditionKind: 'energy_below', thresholdBP: badThreshold, actionId: 'guard' }],
      }));
      expect(bad.ok, `threshold=${badThreshold}`).toBe(false);
      if (!bad.ok) expect(bad.reason).toContain('阈值');
    }

    // Order cap: 7 editable rows + the fixed guard fallback = 8.
    const sevenRows = Array.from({ length: COMBAT_MAX_ORDERS - 1 }, () => ({
      conditionKind: 'always' as const,
      thresholdBP: '',
      actionId: 'strike' as const,
    }));
    const fullOrders = viewOf(combatDtoOf(), { orders: sevenRows });
    expect(fullOrders.canAddOrder).toBe(false);
    expect(fullOrders.addOrderReason).toContain('最多 8 条');
    expect(addCombatOrderRule(controlsOf({ orders: sevenRows }), fullOrders).orders).toBe(sevenRows);
    const tooManyOrders = buildStartCombatRequest(viewOf(combatDtoOf(), {
      orders: [...sevenRows, { conditionKind: 'always', thresholdBP: '', actionId: 'guard' }],
    }));
    expect(tooManyOrders.ok).toBe(false);
    if (!tooManyOrders.ok) expect(tooManyOrders.reason).toContain('最多 8 条');

    // Order editing helpers keep the fixed guard fallback implicit and stay in bounds.
    const baseControls = controlsOf();
    const baseView = viewOf();
    expect(baseView.orders).toHaveLength(1);
    const addedControls = addCombatOrderRule(baseControls, baseView);
    expect(addedControls.orders).toHaveLength(2);
    const addedView = viewOf(combatDtoOf(), addedControls);
    const updatedControls = updateCombatOrderRule(addedControls, addedView, 1, { thresholdBP: '4500', actionId: 'guard' });
    expect(updatedControls.orders?.[1]).toEqual({ conditionKind: 'vitality_below', thresholdBP: '4500', actionId: 'guard' });
    const removedControls = removeCombatOrderRule(addedControls, addedView, 0);
    expect(removedControls.orders).toHaveLength(1);
    expect(removeCombatOrderRule(addedControls, addedView, 9).orders).toBe(addedControls.orders);

    // Mode, objective and avoid selection helpers.
    const hostile = selectCombatMode(controlsOf({ objectiveKind: 'capture', objectiveCharacterId: 'character_000002' }), 'sparring');
    expect(hostile.mode).toBe('sparring');
    expect(hostile.objectiveKind).toBe('defeat');
    expect(hostile.objectiveCharacterId).toBe('');
    expect(selectCombatMode(controlsOf(), 'hostile').mode).toBe('hostile');
    expect(selectCombatObjective(controlsOf(), 'protect').objectiveKind).toBe('protect');
    expect(selectCombatAvoidTarget(controlsOf(), 'character_000003').avoidTargetId).toBe('character_000003');
    expect(toggleCombatAlly(controlsOf(), viewOf(), 'character_000003', true).allyIds).toEqual(['character_000003']);
    expect(toggleCombatAlly(controlsOf(), viewOf(), 'character_000003', false).allyIds).toEqual([]);
    // The default opponent (first candidate) cannot simultaneously join the ally team.
    expect(viewOf().allyOptions.find((option) => option.characterId === 'character_000002')?.disabled).toBe(true);
    expect(toggleCombatAlly(controlsOf(), viewOf(), 'character_000002', true).allyIds).toEqual([]);
  });

  it('avoid_conflict submits opponent and never invents combat odds', async () => {
    const view = viewOf();
    expect(view.avoidTargetOptions.map((option) => option.value)).toEqual([
      'character_000002',
      'character_000003',
      'character_000004',
      'character_000005',
    ]);
    expect(view.avoidTargetId).toBe('character_000002');
    expect(view.avoidConflict.enabled).toBe(true);
    const request = buildAvoidConflictRequest(view);
    expect(request).not.toBeNull();
    if (request === null) return;
    expect(request.id).toBe(COMBAT_AVOID_DIALOG_ID);
    expect(request.intent).toEqual({ kind: 'avoid_conflict', opponentCharacterId: 'character_000002' });
    expect(request.title).toContain('回避');
    expect(request.costText).toContain('回避对象');
    expect(request.costText).toContain('林岚');
    expect(request.costText).not.toMatch(/\d+%|胜率\s*\d/u);
    expect(request.action).toEqual(AVOID_ENABLED);

    const executeCalls: UiIntent[] = [];
    const preflight: PreflightResult = { revision: 3, allowed: true, reason: null, caution: null, odds: { kind: 'none' } };
    const controller = createIntentDialogController({
      id: request.id,
      title: request.title,
      intent: request.intent,
      action: request.action,
      costText: request.costText,
      preflight: async () => ({ ok: true, value: preflight }),
      execute: async (intent) => {
        executeCalls.push(intent);
        return { ok: true, value: outcomeOf([]) };
      },
      onClose: () => undefined,
    });
    const opened = await controller.open();
    expect(opened.phase).toBe('ready');
    expect(opened.oddsText).toBe(formatPreflightOdds({ kind: 'none' }));
    const text = textOf(intentDialogView(opened));
    expect(text).toContain('回避对象');
    expect(text).toContain('确定（不显示概率）');
    expect(text).not.toMatch(/\d+%|胜率\s*\d/u);
    expect(await controller.confirm(3)).not.toBeNull();
    expect(executeCalls).toEqual([request.intent]);

    // Choosing another target changes the intent; an unknown target falls back to the first.
    const other = buildAvoidConflictRequest(viewOf(combatDtoOf(), { avoidTargetId: 'character_000004' }));
    expect(other?.intent).toEqual({ kind: 'avoid_conflict', opponentCharacterId: 'character_000004' });
    const fallback = buildAvoidConflictRequest(viewOf(combatDtoOf(), { avoidTargetId: 'character_999999' }));
    expect(fallback?.intent).toEqual({ kind: 'avoid_conflict', opponentCharacterId: 'character_000002' });

    const noTargets = viewOf(combatDtoOf({
      targets: [],
      allies: [],
      opponents: [],
      actions: [
        START_ENABLED,
        { kind: 'avoid_conflict', enabled: false, reason: '附近没有可回避的对手。' },
        ESCAPE_DISABLED,
        RELEASE_DISABLED,
      ],
    }));
    expect(noTargets.avoidConflict.enabled).toBe(false);
    expect(noTargets.avoidConflict.reasonText).toBe('附近没有可回避的对手。');
    expect(buildAvoidConflictRequest(noTargets)).toBeNull();
  });

  it('attempt_escape shows preflight chance and submits captive', async () => {
    const captive: CaptiveDto = {
      characterId: 'character_000001',
      label: '沈青',
      captorCharacterId: 'character_000002',
      canEscape: true,
      canRelease: false,
    };
    const dto = combatDtoOf({
      captives: [captive],
      actions: [
        { kind: 'start_combat', enabled: false, reason: '受控角色是俘虏，不能发起交锋。' },
        AVOID_ENABLED,
        { kind: 'attempt_escape', enabled: true, reason: null },
        RELEASE_DISABLED,
      ],
    });
    const snapshot = snapshotOf({
      session: sessionOf({
        dashboard: dashboardOf({
          controlledCharacter: { ...CONTROLLED, health: { ...CONTROLLED.health, captive: true } },
        }),
      }),
    });
    const view = viewOf(dto, {}, snapshot);
    expect(view.attemptEscape.enabled).toBe(true);
    expect(view.captives).toHaveLength(1);
    expect(view.captives[0]?.canEscape).toBe(true);
    expect(view.captives[0]?.statusText).toContain('受控角色被俘');
    expect(view.controlledHealthText).toContain('被俘');
    const request = buildAttemptEscapeRequest(view);
    expect(request).not.toBeNull();
    if (request === null) return;
    expect(request.id).toBe(COMBAT_ESCAPE_DIALOG_ID);
    expect(request.intent).toEqual({ kind: 'attempt_escape', captiveCharacterId: 'character_000001' });
    expect(request.title).toContain('逃脱');
    expect(request.costText).toContain('成功率');

    const executeCalls: UiIntent[] = [];
    const preflight: PreflightResult = {
      revision: 3,
      allowed: true,
      reason: null,
      caution: null,
      odds: { kind: 'chance', chanceBP: 4500 },
    };
    const controller = createIntentDialogController({
      id: request.id,
      title: request.title,
      intent: request.intent,
      action: request.action,
      costText: request.costText,
      preflight: async () => ({ ok: true, value: preflight }),
      execute: async (intent) => {
        executeCalls.push(intent);
        return { ok: true, value: outcomeOf([]) };
      },
      onClose: () => undefined,
    });
    const opened = await controller.open();
    expect(opened.oddsText).toBe('成功率 45%');
    const text = textOf(intentDialogView(opened));
    expect(text).toContain('成功率 45%');
    expect(text).not.toMatch(/胜率\s*\d/u);
    expect(await controller.confirm(3)).not.toBeNull();
    expect(executeCalls).toEqual([request.intent]);

    // Not a captive: escape is disabled with the DTO reason and there is no request.
    const notCaptive = viewOf();
    expect(notCaptive.attemptEscape.enabled).toBe(false);
    expect(notCaptive.attemptEscape.reasonText).toBe('当前受控角色不是俘虏。');
    expect(buildAttemptEscapeRequest(notCaptive)).toBeNull();
  });

  it('release_captive confirms and lists captive', async () => {
    const captives: readonly CaptiveDto[] = [
      { characterId: 'character_000009', label: '俘虏甲', captorCharacterId: 'character_000001', canEscape: false, canRelease: true },
      { characterId: 'character_000010', label: '俘虏乙', captorCharacterId: 'character_000099', canEscape: false, canRelease: false },
    ];
    const dto = combatDtoOf({
      captives,
      actions: [
        START_ENABLED,
        AVOID_ENABLED,
        ESCAPE_DISABLED,
        { kind: 'release_captive', enabled: true, reason: null },
      ],
    });
    const view = viewOf(dto);
    expect(view.captives.map((row) => row.characterId)).toEqual(['character_000009', 'character_000010']);
    expect(view.captives[0]?.canRelease).toBe(true);
    expect(view.captives[0]?.statusText).toContain('可由你释放');
    expect(view.captives[1]?.canRelease).toBe(false);
    expect(view.captives[1]?.statusText).toContain('被俘');
    expect(view.releaseCaptive.enabled).toBe(true);

    const request = buildReleaseCaptiveRequest(view, 'character_000009');
    expect(request).not.toBeNull();
    if (request === null) return;
    expect(request.id).toBe(COMBAT_RELEASE_DIALOG_ID);
    expect(request.intent).toEqual({ kind: 'release_captive', captiveCharacterId: 'character_000009' });
    expect(request.title).toContain('释放');
    expect(request.costText).toContain('俘虏甲');
    expect(buildReleaseCaptiveRequest(view, 'character_000010')).toBeNull();
    expect(buildReleaseCaptiveRequest(view, 'character_missing')).toBeNull();

    const executeCalls: UiIntent[] = [];
    const preflight: PreflightResult = { revision: 3, allowed: true, reason: null, caution: null, odds: { kind: 'none' } };
    const controller = createIntentDialogController({
      id: request.id,
      title: request.title,
      intent: request.intent,
      action: request.action,
      costText: request.costText,
      preflight: async () => ({ ok: true, value: preflight }),
      execute: async (intent) => {
        executeCalls.push(intent);
        return { ok: true, value: outcomeOf([]) };
      },
      onClose: () => undefined,
    });
    const opened = await controller.open();
    expect(opened.oddsText).toBe(formatPreflightOdds({ kind: 'none' }));
    expect(textOf(intentDialogView(opened))).toContain('释放俘虏：俘虏甲');
    expect(await controller.confirm(3)).not.toBeNull();
    expect(executeCalls).toEqual([request.intent]);

    const noReleasable = viewOf(combatDtoOf());
    expect(noReleasable.releaseCaptive.enabled).toBe(false);
    expect(noReleasable.releaseCaptive.reasonText).toBe('当前没有可由受控角色释放的俘虏。');
    expect(buildReleaseCaptiveRequest(noReleasable, 'character_000009')).toBeNull();
  });
});

describe('M11 combat page: five states (normal / empty-or-disabled / error / in-progress / confirm focus)', () => {
  it('normal: renders candidates, teams, objectives, condition orders, captives and DTO-provided actions', () => {
    const view = viewOf(combatDtoOf({
      captives: [
        { characterId: 'character_000009', label: '俘虏甲', captorCharacterId: 'character_000001', canEscape: false, canRelease: true },
      ],
      actions: [
        START_ENABLED,
        AVOID_ENABLED,
        ESCAPE_DISABLED,
        { kind: 'release_captive', enabled: true, reason: null },
      ],
    }));
    expect(view.hasSession).toBe(true);
    expect(view.readOnly).toBeNull();
    expect(view.listState).toBe('ready');
    expect(view.monthText).toBe('第 2 月');
    expect(view.controlledName).toBe('沈青');
    expect(view.controlledHealthText).toContain('体力 700');
    expect(view.controlledHealthText).toContain('伤势 0');
    expect(view.arenaText).toContain('可用');
    expect(view.allyOptions.map((option) => option.label)).toEqual(['林岚', '赵石', '钱七', '孙八']);
    expect(view.allyTeamText).toContain('沈青');
    expect(view.opponentTeamText).toContain('林岚');
    expect(view.teamLimitText).toContain('最多 3 人');
    expect(view.teamLimitText).toContain('不能重叠');
    expect(view.modeOptions.find((option) => option.value === 'sparring')?.checked).toBe(true);
    expect(view.objectiveKind).toBe('defeat');
    expect(view.objectiveTargetOptions).toEqual([]);
    expect(view.ordersFallbackText).toContain('无条件');
    expect(view.ordersFallbackText).toContain('防御');
    expect(view.orders).toHaveLength(1);
    expect(view.orders[0]?.actionId).toBe('strike');
    expect(view.orders[0]?.actionLabel).toBe('打击');
    expect(view.orderActionOptions.map((option) => option.value)).toEqual([
      'advance', 'assist', 'feint', 'finish', 'guard', 'restrain', 'retreat', 'strike',
    ]);
    expect(view.canAddOrder).toBe(true);
    expect(view.captives).toHaveLength(1);
    expect(view.releaseCaptive.enabled).toBe(true);

    // A DTO-disabled reason is surfaced verbatim; the page never re-derives availability.
    const dtoReason = '正在进行其他活动，不能发起交锋。';
    const busy = viewOf(combatDtoOf({
      actions: [
        { kind: 'start_combat', enabled: false, reason: dtoReason },
        AVOID_ENABLED,
        ESCAPE_DISABLED,
        RELEASE_DISABLED,
      ],
    }), { allyIds: ['character_000002'], opponentIds: ['character_000003'] });
    expect(busy.startCombat.enabled).toBe(false);
    expect(busy.startCombat.reasonText).toBe(dtoReason);
    // The filled form controls are kept intact while the action is disabled.
    expect(busy.selectedAllyIds).toEqual(['character_000002']);
    expect(busy.selectedOpponentIds).toEqual(['character_000003']);
    expect(busy.mode).toBe('sparring');
  });

  it('empty-or-disabled: explains no candidates, activity opponents, team limits and hidden strike', () => {
    const emptyDto = combatDtoOf({
      targets: [],
      allies: [],
      opponents: [],
      captives: [],
      strikeTechniqueId: null,
      actions: [
        { kind: 'start_combat', enabled: false, reason: '附近没有可交锋的对手。' },
        { kind: 'avoid_conflict', enabled: false, reason: '附近没有可回避的对手。' },
        ESCAPE_DISABLED,
        RELEASE_DISABLED,
      ],
    });
    const empty = viewOf(emptyDto);
    expect(empty.listState).toBe('empty');
    expect(empty.emptyTitle.length).toBeGreaterThan(0);
    expect(empty.emptyDescription.length).toBeGreaterThan(0);
    expect(empty.allyOptions).toEqual([]);
    expect(empty.opponentOptions).toEqual([]);
    expect(empty.avoidTargetOptions).toEqual([]);
    expect(empty.captivesEmptyText.length).toBeGreaterThan(0);
    expect(empty.startCombat.enabled).toBe(false);
    expect(empty.startCombat.reasonText).toBe('附近没有可交锋的对手。');
    expect(empty.objectiveOptions.find((option) => option.value === 'capture')?.disabled).toBe(true);
    expect(empty.objectiveOptions.find((option) => option.value === 'capture')?.reason).toContain('切磋');
    const emptyHostile = viewOf(emptyDto, { mode: 'hostile' });
    expect(emptyHostile.objectiveOptions.find((option) => option.value === 'capture')?.reason).toContain('对手');
    const emptyEscape = viewOf(emptyDto, { objectiveKind: 'escape' });
    expect(emptyEscape.objectiveTargetOptions.map((option) => option.value)).toEqual(['character_000001']);
    expect(empty.orderActionOptions.map((option) => option.value)).not.toContain('strike');
    const noActorEmpty = viewOf(combatDtoOf({
      targets: [], allies: [], opponents: [], captives: [],
    }), {}, snapshotOf({
      session: sessionOf({ dashboard: dashboardOf({ controlledCharacterId: null, controlledCharacter: null }) }),
    }));
    expect(noActorEmpty.objectiveOptions.find((option) => option.value === 'escape')?.disabled).toBe(true);
    expect(noActorEmpty.objectiveOptions.find((option) => option.value === 'escape')?.reason).toContain('盟友');

    // Co-located people exist but none are fightable: show the activity hint and DTO reason.
    const activity = viewOf(combatDtoOf({
      targets: CANDIDATES.map((candidate) => ({ kind: 'character', id: candidate.characterId, label: candidate.label })),
      allies: [],
      opponents: [],
      actions: [
        { kind: 'start_combat', enabled: false, reason: '附近有人但都无法参战，请推进月份后再看。' },
        AVOID_ENABLED,
        ESCAPE_DISABLED,
        RELEASE_DISABLED,
      ],
    }));
    expect(activity.startCombat.enabled).toBe(false);
    expect(activity.startCombat.reasonText).toContain('推进月份后再看');
    expect(activity.activityHint).toContain('4 人');
    expect(activity.activityHint).toContain('正在活动');
    expect(activity.activityHint).toContain('推进月份后再看');
    expect(activity.opponentOptions).toEqual([]);

    // Team limit reasons are visible on the option itself; overlapping options are blocked.
    const limited = viewOf(combatDtoOf(), {
      allyIds: ['character_000002', 'character_000003'],
      opponentIds: ['character_000002', 'character_000005'],
    });
    const unselectedAlly = limited.allyOptions.find((option) => option.characterId === 'character_000004');
    expect(unselectedAlly?.disabled).toBe(true);
    expect(unselectedAlly?.reason).toContain('小队最多 3 人');
    const unselectedOpponent = limited.opponentOptions.find((option) => option.characterId === 'character_000003');
    expect(unselectedOpponent?.disabled).toBe(true);
    expect(unselectedOpponent?.reason).toContain('不能重叠');

    // Missing arena is explained and disables start.
    const noArena = viewOf(combatDtoOf({
      arenaId: null,
      actions: [
        { kind: 'start_combat', enabled: false, reason: '当地无可用竞技场' },
        AVOID_ENABLED,
        ESCAPE_DISABLED,
        RELEASE_DISABLED,
      ],
    }));
    expect(noArena.arenaText).toContain('无可用');
    expect(noArena.startCombat.enabled).toBe(false);
    expect(noArena.startCombat.reasonText).toBe('当地无可用竞技场');
  });

  it('error: reports no-session, scope mismatch, invalid DTO and a missing projection', () => {
    const noSession = combatView(snapshotOf({ session: { kind: 'none' } }), combatDtoOf(), controlsOf());
    expect(noSession.hasSession).toBe(false);
    expect(noSession.sessionError?.code).toBe('NOT_OPENED');
    expect(noSession.sessionError?.message).toContain('尚未打开世界');
    expect(noSession.sessionError?.dataStatusText.length).toBeGreaterThan(0);
    expect(noSession.sessionError?.nextStep.length).toBeGreaterThan(0);
    expect(noSession.listState).toBe('none');

    const mismatch = viewOf(combatDtoOf({ scope: { engine: 'm6', worldId: 'world_other', branchId: 'main' } }));
    expect(mismatch.scopeRejected).toBe(true);
    const invalid = viewOf(combatDtoOf({ allies: 'nope' as unknown as CombatDomainDto['allies'] }));
    expect(invalid.invalidDto).not.toBeNull();
    const invalidMonth = viewOf(combatDtoOf({ monthIndex: -1 }));
    expect(invalidMonth.invalidDto).not.toBeNull();
    const noProjection = viewOf(null);
    expect(noProjection.listState).toBe('none');
    expect(noProjection.startCombat.enabled).toBe(false);
    expect(noProjection.startCombat.reasonText).toContain('尚未读取');
  });

  it('in-progress: disables every write while an operation runs or the lock is read-only, and explains M9 guidance', () => {
    const running: OperationState = { status: 'running', id: 'op-3', label: '推进月份', cancelSupported: true };
    const view = viewOf(combatDtoOf({
      captives: [
        { characterId: 'character_000009', label: '俘虏甲', captorCharacterId: 'character_000001', canEscape: false, canRelease: true },
      ],
      actions: [
        START_ENABLED,
        AVOID_ENABLED,
        { kind: 'attempt_escape', enabled: true, reason: null },
        { kind: 'release_captive', enabled: true, reason: null },
      ],
    }), { objectiveKind: 'escape' }, snapshotOf({ operation: running }));
    expect(view.operationRunning).toBe(true);
    expect(view.writeGateReason).toContain('推进月份');
    for (const action of [view.startCombat, view.avoidConflict, view.attemptEscape, view.releaseCaptive]) {
      expect(action.enabled).toBe(false);
      expect(action.reasonText).toContain('推进月份');
    }
    const buildRunning = buildStartCombatRequest(view);
    expect(buildRunning.ok).toBe(false);
    if (!buildRunning.ok) expect(buildRunning.reason).toContain('推进月份');

    const readOnlyLock = viewOf(combatDtoOf(), {}, snapshotOf({ session: sessionOf({ lock: 'read-only' }) }));
    expect(readOnlyLock.startCombat.enabled).toBe(false);
    expect(readOnlyLock.startCombat.reasonText).toContain('只读');

    const activitySession = snapshotOf({
      session: sessionOf({ dashboard: dashboardOf({ controlledActivityLabel: '修行' }) }),
    });
    const activeActivity = viewOf(combatDtoOf({
      actions: [
        { kind: 'start_combat', enabled: false, reason: '正在进行其他活动，不能发起交锋。' },
        AVOID_ENABLED,
        ESCAPE_DISABLED,
        RELEASE_DISABLED,
      ],
    }), {}, activitySession);
    expect(activeActivity.activityLabel).toBe('修行');
    expect(activeActivity.startCombat.enabled).toBe(false);
    expect(activeActivity.startCombat.reasonText).toContain('其他活动');

    // M9 worlds: read-only explanation plus a separately confirmed new-world guide.
    // Confirm-focus state is not applicable: no combat action is enabled in M9.
    const m9 = combatView(m9Snapshot(), m9CombatDto(), controlsOf());
    expect(m9.readOnly).not.toBeNull();
    expect(m9.readOnly?.title).toBe('只读');
    expect(m9.readOnly?.reason).toContain('标准与传承');
    expect(m9.readOnly?.reason).toContain('只读');
    expect(m9.readOnly?.reason).toContain('另开');
    expect(m9.readOnly?.openLabel).toContain('另开');
    expect(m9.readOnly?.confirmTitle).toContain('另开');
    expect(m9.readOnly?.confirmDescription).toContain('当前');
    expect(m9.readOnly?.confirmDescription).toContain('不会');
    expect(m9.readOnly?.targetHash).toBe('#/new');
    expect(m9.startCombat.enabled).toBe(false);
    expect(m9.startCombat.reasonText).toContain('标准与传承');
    expect(m9.avoidConflict.enabled).toBe(false);
    expect(m9.attemptEscape.enabled).toBe(false);
    expect(m9.releaseCaptive.enabled).toBe(false);
  });

  it('confirm focus: start combat shows team partitions, rules and multi-step odds without a win rate', async () => {
    const view = viewOf(combatDtoOf(), { allyIds: ['character_000003'], opponentIds: ['character_000002'] });
    const build = buildStartCombatRequest(view);
    expect(build.ok).toBe(true);
    if (!build.ok) return;
    const request = build.request;
    expect(request.action).toEqual(START_ENABLED);
    expect(request.title).toContain('发起交锋');
    expect(request.title).toContain('切磋');
    expect(request.title).toContain('击倒');
    expect(request.costText).toContain('盟友：沈青（受控角色）、赵石');
    expect(request.costText).toContain('对手：林岚');
    expect(request.costText).toContain('无条件→打击');
    expect(request.costText).toContain('无条件→防御');
    expect(request.costText).toContain('不提供胜率');

    const preflightCalls: UiIntent[] = [];
    const executeCalls: UiIntent[] = [];
    const preflight: PreflightResult = { revision: 3, allowed: true, reason: null, caution: null, odds: { kind: 'multi-step' } };
    const controller = createIntentDialogController({
      id: request.id,
      title: request.title,
      intent: request.intent,
      action: request.action,
      costText: request.costText,
      preflight: async (intent) => {
        preflightCalls.push(intent);
        return { ok: true, value: preflight };
      },
      execute: async (intent) => {
        executeCalls.push(intent);
        return { ok: true, value: outcomeOf(COMBAT_EVENTS) };
      },
      onClose: () => undefined,
    });
    const opened = await controller.open();
    expect(preflightCalls).toEqual([request.intent]);
    expect(opened.phase).toBe('ready');
    expect(opened.canConfirm).toBe(true);
    expect(opened.oddsText).toBe('多步模拟，不提供胜率');
    const vnode = intentDialogView(opened);
    const text = textOf(vnode);
    expect(text).toContain('盟友：沈青（受控角色）、赵石');
    expect(text).toContain('对手：林岚');
    expect(text).toContain('多步模拟，不提供胜率');
    expect(text).not.toMatch(/胜率\s*\d|%\s*胜/u);
    const dialogs = findAll(vnode, (node) => node.type === Dialog);
    expect(dialogs).toHaveLength(1);
    expect((dialogs[0]?.props as { open?: boolean }).open).toBe(true);
    const confirm = findAll(vnode, (node) => node.type === Button && node.props.id === `${request.id}-confirm`);
    expect(confirm).toHaveLength(1);
    // The shared confirm dialog carries no form fields: browser smoke fillDialogInputs leaves it untouched.
    expect(findAll(vnode, (node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea')).toHaveLength(0);

    expect(await controller.confirm(99)).toBeNull();
    expect(executeCalls).toHaveLength(0);
    expect(controller.model().failure?.code).toBe('STALE_REVISION');
    expect(controller.model().canRetry).toBe(true);

    const outcome = outcomeOf(COMBAT_EVENTS);
    const confirmed = await controller.confirm(3);
    expect(confirmed?.ok).toBe(true);
    expect(executeCalls).toEqual([request.intent]);
    expect(request.intent.kind).toBe('start_combat');
    if (request.intent.kind === 'start_combat') {
      const result = combatResultView(request.intent, outcome);
      expect(result.title).toContain('切磋');
      expect(result.title).toContain('结果');
      expect(result.hasInjury).toBe(true);
      expect(result.summaryText).toContain('受伤');
      expect(result.healthText).toContain('伤势 1');
      expect(result.healthText).toContain('体力 0');
      expect(result.events.map((event) => event.type)).toContain('combat_injury_applied');
      const resultText = `${result.title}${result.summaryText}${result.healthText ?? ''}${result.events.map((event) => `${event.title}${event.detail}`).join('')}`;
      expect(resultText).not.toMatch(/胜率\s*\d|%\s*胜/u);
    }
  });
});

describe('M11 combat page: property-based invariants', () => {
  it('property: start combat team ids are always sorted, unique and disjoint (fast-check)', () => {
    const pool = ['character_000002', 'character_000003', 'character_000004', 'character_000005'];
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.constantFrom(...pool), { minLength: 0, maxLength: 2 }),
        fc.uniqueArray(fc.constantFrom(...pool), { minLength: 1, maxLength: 3 }),
        (allyExtras, opponentChoices) => {
          const opponents = opponentChoices.filter((id) => !allyExtras.includes(id));
          fc.pre(opponents.length > 0);
          const view = viewOf(combatDtoOf(), { allyIds: allyExtras, opponentIds: opponents });
          const build = buildStartCombatRequest(view);
          expect(build.ok).toBe(true);
          if (!build.ok || build.request.intent.kind !== 'start_combat') return;
          const intent: StartCombatIntent = build.request.intent;
          const sortedAllies = [...intent.allyIds].sort();
          expect(intent.allyIds).toEqual([...new Set(intent.allyIds)].sort());
          expect(intent.allyIds).toEqual(sortedAllies);
          expect(intent.allyIds).toContain(CONTROLLED.characterId);
          expect(intent.allyIds.length).toBeGreaterThanOrEqual(1);
          expect(intent.allyIds.length).toBeLessThanOrEqual(COMBAT_MAX_TEAM_SIZE);
          expect(intent.opponentIds).toEqual([...new Set(intent.opponentIds)].sort());
          expect(intent.opponentIds.length).toBeGreaterThanOrEqual(1);
          expect(intent.opponentIds.length).toBeLessThanOrEqual(COMBAT_MAX_TEAM_SIZE);
          expect(intent.allyIds.some((id) => intent.opponentIds.includes(id))).toBe(false);
          const orders: readonly CombatOrderRule[] = intent.orders;
          expect(orders[orders.length - 1]).toEqual({
            condition: { kind: 'always' },
            actionId: 'guard',
            techniqueId: null,
          });
        },
      ),
      { seed: 20261229, numRuns: 60 },
    );
  });

  it('property: order thresholds echo valid BP integers and reject malformed input (fast-check)', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 0, maxLength: 6 }), (raw) => {
        const trimmed = raw.trim();
        const valid = /^\d+$/.test(trimmed) && Number.isSafeInteger(Number(trimmed)) && Number(trimmed) <= 10_000;
        const build = buildStartCombatRequest(viewOf(combatDtoOf(), {
          orders: [{ conditionKind: 'energy_below', thresholdBP: raw, actionId: 'guard' }],
        }));
        expect(build.ok).toBe(valid);
        if (build.ok && build.request.intent.kind === 'start_combat') {
          expect(build.request.intent.orders[0]?.condition).toEqual({
            kind: 'energy_below',
            thresholdBP: Number(trimmed),
          });
        }
      }),
      { seed: 20261229, numRuns: 60 },
    );
  });

  it('property: any running operation disables every combat write with its label (fast-check)', () => {
    const labels = ['执行行动', '推进月份', '发起交锋', '回避对手'];
    fc.assert(
      fc.property(fc.constantFrom(...labels), (label) => {
        const running: OperationState = { status: 'running', id: 'op', label, cancelSupported: false };
        const view = viewOf(combatDtoOf({
          captives: [
            { characterId: 'character_000001', label: '沈青', captorCharacterId: 'character_000002', canEscape: true, canRelease: false },
            { characterId: 'character_000009', label: '俘虏甲', captorCharacterId: 'character_000001', canEscape: false, canRelease: true },
          ],
          actions: [
            START_ENABLED,
            AVOID_ENABLED,
            { kind: 'attempt_escape', enabled: true, reason: null },
            { kind: 'release_captive', enabled: true, reason: null },
          ],
        }), {}, snapshotOf({ operation: running }));
        for (const action of [view.startCombat, view.avoidConflict, view.attemptEscape, view.releaseCaptive]) {
          expect(action.enabled).toBe(false);
          expect(action.reasonText).toContain(label);
        }
        expect(buildStartCombatRequest(view).ok).toBe(false);
        expect(buildAvoidConflictRequest(view)?.action.enabled).toBe(false);
        expect(buildAttemptEscapeRequest(view)?.action.enabled).toBe(false);
        expect(buildReleaseCaptiveRequest(view, 'character_000009')?.action.enabled).toBe(false);
      }),
      { seed: 20261229, numRuns: 20 },
    );
  });

  it('property: confirm dialog odds text renders the engine multi-step note verbatim (fast-check)', async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom<'sparring' | 'hostile'>('sparring', 'hostile'), async (mode) => {
        const view = viewOf(combatDtoOf(), { mode });
        const build = buildStartCombatRequest(view);
        expect(build.ok).toBe(true);
        if (!build.ok) return;
        const preflight: PreflightResult = { revision: 3, allowed: true, reason: null, caution: null, odds: { kind: 'multi-step' } };
        const controller = createIntentDialogController({
          id: build.request.id,
          title: build.request.title,
          intent: build.request.intent,
          action: build.request.action,
          costText: build.request.costText,
          preflight: async () => ({ ok: true, value: preflight }),
          execute: async () => ({ ok: true, value: outcomeOf([]) }),
          onClose: () => undefined,
        });
        const opened = await controller.open();
        expect(opened.oddsText).toBe(formatPreflightOdds({ kind: 'multi-step' }));
        const text = textOf(intentDialogView(opened));
        expect(text).toContain('多步模拟，不提供胜率');
        expect(text).not.toMatch(/胜率\s*\d|%\s*胜/u);
      }),
      { seed: 20261229, numRuns: 10 },
    );
  });
});
