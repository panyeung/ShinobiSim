/**
 * M11 combat page (交锋与俘虏) — design §5.6, §6, B06/B07/B10.
 *
 * Pure view-model plus a thin preact wrapper over the `combat` domain DTO.
 * Availability, team limits and reasons come only from DTO `actions` and the
 * frozen intent contract (teams of 1..3 sorted stable ids, 1..8 conditional
 * orders ending with an unconditional guard fallback). Confirmation reuses the
 * shared `IntentDialog` (preflight first, cost/reason/odds, revision guard);
 * multi-step combat never shows a fabricated win rate. Escaping shows the
 * engine-provided escape chance through the same dialog. M9 worlds stay
 * read-only with a separately confirmed new-world guide.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import { uiIntentLabel } from '../adapters/labels';
import type { DataStatus, PortResult } from '../adapters/port';
import type {
  CaptiveDto,
  CombatCandidateDto,
  CombatDomainDto,
  DomainActionDto,
  DomainQuery,
} from '../domains';
import type {
  CombatActionId,
  CombatMode,
  CombatObjective,
  CombatOrderCondition,
  CombatOrderRule,
  StartCombatIntent,
  UiIntent,
} from '../intents';
import type { IntentOutcome, OperationState, PageProps, SessionScope, UiSnapshot } from '../model';
import { Button } from '../parts/button';
import { Card } from '../parts/card';
import { Dialog } from '../parts/dialog';
import { Empty } from '../parts/empty';
import { ErrorPanel } from '../parts/error-panel';
import { IntentDialog } from '../parts/intent-dialog';
import './combat.css';

export const COMBAT_START_DIALOG_ID = 'combat-start-dialog';
export const COMBAT_AVOID_DIALOG_ID = 'combat-avoid-dialog';
export const COMBAT_ESCAPE_DIALOG_ID = 'combat-escape-dialog';
export const COMBAT_RELEASE_DIALOG_ID = 'combat-release-dialog';

/** Frozen intent-contract bounds (`buildM6IntentCommand` / `m4Commands.ts`). */
export const COMBAT_MAX_TEAM_SIZE = 3;
export const COMBAT_MAX_ORDERS = 8;

/** Stable browser-smoke control locators from the M11 action ledger. */
export const COMBAT_CONTROLS = Object.freeze({
  start: 'combat.start.submit',
  avoid: 'combat.avoid.submit',
  escape: 'combat.escape.submit',
  release: 'combat.release.submit',
} as const);

export type CombatObjectiveKind = 'defeat' | 'escape' | 'capture' | 'protect';
export type CombatOrderConditionKind = CombatOrderCondition['kind'];

const COMBAT_MODE_LABELS: Readonly<Record<CombatMode, string>> = {
  sparring: '切磋',
  hostile: '敌对',
};

const COMBAT_OBJECTIVE_LABELS: Readonly<Record<CombatObjectiveKind, string>> = {
  defeat: '击倒对手',
  escape: '逃脱',
  capture: '俘虏',
  protect: '保护',
};

const COMBAT_ACTION_LABELS: Readonly<Record<CombatActionId, string>> = {
  advance: '突进',
  assist: '协助',
  feint: '佯攻',
  finish: '终结',
  guard: '防御',
  restrain: '擒拿',
  retreat: '撤退',
  strike: '打击',
};

const COMBAT_ACTION_ORDER: readonly CombatActionId[] = [
  'advance', 'assist', 'feint', 'finish', 'guard', 'restrain', 'retreat', 'strike',
];

const COMBAT_CONDITION_LABELS: Readonly<Record<CombatOrderConditionKind, string>> = {
  energy_below: '能量低于',
  vitality_below: '体力低于',
  ally_incapacitated: '盟友倒下',
  target_exposed: '目标暴露',
  exit_open: '出口开启',
  always: '无条件',
};

const COMBAT_CONDITION_ORDER: readonly CombatOrderConditionKind[] = [
  'vitality_below', 'energy_below', 'ally_incapacitated', 'target_exposed', 'exit_open', 'always',
];

const EMPTY_TITLE = '暂无可交锋对象';
const EMPTY_DESCRIPTION = '当前地点没有在世的其他人物，也没有俘虏；可推进月份或旅行后再看。';
const CAPTIVES_EMPTY_TEXT = '当前没有俘虏记录。';
const TEAM_LIMIT_TEXT = '小队最多 3 人（含受控角色）；对手最多 3 人；盟友与对手不能重叠。';
const ORDERS_FALLBACK_TEXT = '无条件 → 防御（固定末条）';
const NO_STRIKE_REASON = '当前世界不提供打击功法（strike），请改用其它动作。';
const ANCHOR_NEW_WORLD_HASH = '#/new';

const READ_ONLY_VIEW: CombatReadOnlyView = Object.freeze({
  title: '只读',
  reason: '当前是「标准与传承」世界：交锋与俘虏只读，不能发起切磋/敌对、回避、逃脱或释放俘虏；请另开「生涯与天下」世界进行交锋。',
  openLabel: '另开「生涯与天下」世界',
  confirmTitle: '另开「生涯与天下」世界？',
  confirmDescription: '将前往新游戏页创建「生涯与天下」世界；当前「标准与传承」会话保留在存档列表中，不会被删除或改写。',
  confirmLabel: '前往新游戏',
  targetHash: ANCHOR_NEW_WORLD_HASH,
});

/* ------------------------------------------------------------------------- */
/* Pure view-model types                                                     */
/* ------------------------------------------------------------------------- */

export interface CombatOrderControl {
  readonly conditionKind: CombatOrderConditionKind;
  readonly thresholdBP: string;
  readonly actionId: CombatActionId;
}

export interface CombatControls {
  readonly mode: CombatMode;
  readonly objectiveKind: CombatObjectiveKind;
  readonly objectiveCharacterId: string;
  readonly allyIds: readonly string[];
  /** `null` selects the first DTO opponent; an explicit list is used verbatim. */
  readonly opponentIds: readonly string[] | null;
  /** `null` uses the engine default strike (when offered) + fixed guard fallback. */
  readonly orders: readonly CombatOrderControl[] | null;
  /** `null` selects the first avoid target; an explicit id is used when known. */
  readonly avoidTargetId: string | null;
}

export interface CombatActionView {
  readonly kind: string;
  readonly enabled: boolean;
  readonly reason: string | null;
  readonly reasonText: string | null;
}

export interface CombatSessionErrorView {
  readonly code: string;
  readonly message: string;
  readonly dataStatusText: string;
  readonly nextStep: string;
}

export interface ReadErrorView {
  readonly code: string;
  readonly dataStatus: DataStatus;
  readonly message: string;
  readonly nextStep: string;
}

export interface CombatReadState {
  readonly requestId: number;
  readonly queryKey: string;
  readonly acceptedRequestId: number;
  readonly phase: 'idle' | 'loading' | 'ready' | 'error';
  readonly dto: CombatDomainDto | null;
  readonly error: ReadErrorView | null;
  readonly stale: boolean;
}

export interface CombatReadBegin {
  readonly queryKey: string;
  readonly requestId: number;
}

export interface CombatReadOutcome {
  readonly requestId: number;
  readonly queryKey: string;
  readonly result: PortResult<CombatDomainDto>;
}

export interface CombatReadOnlyView {
  readonly title: string;
  readonly reason: string;
  readonly openLabel: string;
  readonly confirmTitle: string;
  readonly confirmDescription: string;
  readonly confirmLabel: string;
  readonly targetHash: string;
}

export interface CombatTeamOptionView {
  readonly characterId: string;
  readonly label: string;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly reason: string | null;
}

export interface CombatObjectiveOptionView {
  readonly value: CombatObjectiveKind;
  readonly label: string;
  readonly disabled: boolean;
  readonly reason: string | null;
}

export interface CombatOrderRowView {
  readonly index: number;
  readonly conditionKind: CombatOrderConditionKind;
  readonly conditionLabel: string;
  readonly thresholdBP: string;
  readonly needsThreshold: boolean;
  readonly actionId: CombatActionId;
  readonly actionLabel: string;
  readonly canRemove: boolean;
}

export interface CombatOptionView {
  readonly value: string;
  readonly label: string;
}

export interface CombatCaptiveView {
  readonly characterId: string;
  readonly label: string;
  readonly captorCharacterId: string | null;
  readonly canEscape: boolean;
  readonly canRelease: boolean;
  readonly statusText: string;
}

export interface CombatView {
  readonly hasSession: boolean;
  readonly sessionError: CombatSessionErrorView | null;
  readonly scopeRejected: boolean;
  readonly invalidDto: string | null;
  readonly listState: 'none' | 'empty' | 'ready';
  readonly emptyTitle: string;
  readonly emptyDescription: string;
  readonly readOnly: CombatReadOnlyView | null;
  readonly monthIndex: number | null;
  readonly monthText: string | null;
  readonly controlledCharacterId: string | null;
  readonly controlledName: string | null;
  readonly controlledHealthText: string | null;
  readonly activityLabel: string | null;
  readonly arenaId: string | null;
  readonly arenaText: string;
  readonly strikeTechniqueId: string | null;
  readonly startCombat: CombatActionView;
  readonly avoidConflict: CombatActionView;
  readonly attemptEscape: CombatActionView;
  readonly releaseCaptive: CombatActionView;
  readonly allyOptions: readonly CombatTeamOptionView[];
  readonly opponentOptions: readonly CombatTeamOptionView[];
  readonly selectedAllyIds: readonly string[];
  readonly selectedOpponentIds: readonly string[];
  readonly allyTeamText: string;
  readonly opponentTeamText: string;
  readonly teamLimitText: string;
  readonly activityHint: string | null;
  readonly mode: CombatMode;
  readonly modeOptions: readonly { readonly value: CombatMode; readonly label: string; readonly checked: boolean }[];
  readonly objectiveKind: CombatObjectiveKind;
  readonly objectiveOptions: readonly CombatObjectiveOptionView[];
  readonly objectiveTargetLabel: string;
  readonly objectiveTargetOptions: readonly CombatOptionView[];
  readonly objectiveTargetValue: string;
  readonly orders: readonly CombatOrderRowView[];
  readonly orderConditionOptions: readonly { readonly value: CombatOrderConditionKind; readonly label: string }[];
  readonly orderActionOptions: readonly { readonly value: CombatActionId; readonly label: string }[];
  readonly ordersFallbackText: string;
  readonly canAddOrder: boolean;
  readonly addOrderReason: string | null;
  readonly avoidTargetOptions: readonly CombatOptionView[];
  readonly avoidTargetId: string;
  readonly captives: readonly CombatCaptiveView[];
  readonly captivesEmptyText: string;
  readonly operationRunning: boolean;
  readonly writeGateReason: string | null;
}

export interface CombatConfirmRequest {
  readonly id: string;
  readonly intent: UiIntent;
  readonly title: string;
  readonly costText: string;
  readonly action: DomainActionDto;
}

export type CombatRequestBuild =
  | { readonly ok: true; readonly request: CombatConfirmRequest }
  | { readonly ok: false; readonly errors: Readonly<Record<string, string>>; readonly reason: string };

export interface CombatResultEventView {
  readonly eventId: string;
  readonly type: string;
  readonly month: number;
  readonly title: string;
  readonly detail: string;
}

export interface CombatResultView {
  readonly kind: string;
  readonly title: string;
  readonly summaryText: string;
  readonly hasInjury: boolean;
  readonly healthText: string | null;
  readonly events: readonly CombatResultEventView[];
}

/* ------------------------------------------------------------------------- */
/* Defaults, controls and pure helpers                                       */
/* ------------------------------------------------------------------------- */

export function defaultCombatControls(): CombatControls {
  return {
    mode: 'sparring',
    objectiveKind: 'defeat',
    objectiveCharacterId: '',
    allyIds: [],
    opponentIds: null,
    orders: null,
    avoidTargetId: null,
  };
}

export function defaultCombatOrderControls(strikeTechniqueId: string | null): readonly CombatOrderControl[] {
  if (strikeTechniqueId === null) return [];
  return [{ conditionKind: 'always', thresholdBP: '', actionId: 'strike' }];
}

export function initialCombatReadState(): CombatReadState {
  return {
    requestId: 0,
    queryKey: '',
    acceptedRequestId: 0,
    phase: 'idle',
    dto: null,
    error: null,
    stale: false,
  };
}

export function beginCombatRead(state: CombatReadState, input: CombatReadBegin): CombatReadState {
  const sameQuery = state.queryKey !== '' && state.queryKey === input.queryKey;
  return {
    requestId: input.requestId,
    queryKey: input.queryKey,
    acceptedRequestId: state.acceptedRequestId,
    phase: 'loading',
    dto: sameQuery ? state.dto : null,
    error: null,
    stale: sameQuery ? state.stale : false,
  };
}

export function acceptCombatRead(state: CombatReadState, outcome: CombatReadOutcome): CombatReadState {
  if (outcome.requestId !== state.requestId || outcome.queryKey !== state.queryKey) return state;
  const result = outcome.result;
  if (!result.ok) {
    if (result.code === 'STALE') return state;
    return {
      ...state,
      acceptedRequestId: outcome.requestId,
      phase: 'error',
      error: {
        code: result.code,
        dataStatus: result.dataStatus,
        message: result.message,
        nextStep: result.nextStep,
      },
      stale: state.dto !== null,
    };
  }
  return {
    ...state,
    acceptedRequestId: outcome.requestId,
    phase: 'ready',
    dto: result.value,
    error: null,
    stale: false,
  };
}

export function combatQuery(snapshot: UiSnapshot): DomainQuery<'combat'> | null {
  if (snapshot.session.kind === 'none') return null;
  return { kind: 'combat' };
}

export function combatQueryKey(snapshot: UiSnapshot, _query: DomainQuery<'combat'>): string | null {
  const session = snapshot.session;
  if (session.kind === 'none') return null;
  const scope: SessionScope = session.scope;
  return JSON.stringify([
    'combat',
    session.kind,
    session.epoch,
    scope.engine,
    scope.worldId,
    scope.branchId,
  ]);
}

export function toggleCombatAlly(
  controls: CombatControls,
  view: CombatView,
  characterId: string,
  selected: boolean,
): CombatControls {
  const option = view.allyOptions.find((entry) => entry.characterId === characterId);
  if (option === undefined) return controls;
  if (selected) {
    if (option.selected || option.disabled) return controls;
    return { ...controls, allyIds: [...controls.allyIds, characterId] };
  }
  if (!option.selected) return controls;
  return { ...controls, allyIds: controls.allyIds.filter((id) => id !== characterId) };
}

export function toggleCombatOpponent(
  controls: CombatControls,
  view: CombatView,
  characterId: string,
  selected: boolean,
): CombatControls {
  const option = view.opponentOptions.find((entry) => entry.characterId === characterId);
  if (option === undefined) return controls;
  const current = controls.opponentIds === null ? view.selectedOpponentIds : controls.opponentIds;
  if (selected) {
    if (option.selected || option.disabled) return controls;
    return { ...controls, opponentIds: [...current, characterId] };
  }
  if (!option.selected) return controls;
  return { ...controls, opponentIds: current.filter((id) => id !== characterId) };
}

export function selectCombatMode(controls: CombatControls, mode: CombatMode): CombatControls {
  if (mode === 'sparring' && controls.objectiveKind === 'capture') {
    return { ...controls, mode, objectiveKind: 'defeat', objectiveCharacterId: '' };
  }
  return { ...controls, mode };
}

export function selectCombatObjective(controls: CombatControls, kind: CombatObjectiveKind): CombatControls {
  return {
    ...controls,
    objectiveKind: kind,
    objectiveCharacterId: kind === 'defeat' ? '' : controls.objectiveCharacterId,
  };
}

export function selectCombatAvoidTarget(controls: CombatControls, characterId: string): CombatControls {
  return { ...controls, avoidTargetId: characterId };
}

function orderControlsOf(view: CombatView): CombatOrderControl[] {
  return view.orders.map((row) => ({
    conditionKind: row.conditionKind,
    thresholdBP: row.thresholdBP,
    actionId: row.actionId,
  }));
}

export function addCombatOrderRule(controls: CombatControls, view: CombatView): CombatControls {
  if (!view.canAddOrder) return controls;
  const rows = [...orderControlsOf(view)];
  rows.push({
    conditionKind: 'vitality_below',
    thresholdBP: '3000',
    actionId: view.strikeTechniqueId !== null ? 'strike' : 'guard',
  });
  return { ...controls, orders: rows };
}

export function removeCombatOrderRule(controls: CombatControls, view: CombatView, index: number): CombatControls {
  if (index < 0 || index >= view.orders.length) return controls;
  const rows = view.orders
    .filter((row) => row.index !== index)
    .map((row) => ({
      conditionKind: row.conditionKind,
      thresholdBP: row.thresholdBP,
      actionId: row.actionId,
    }));
  return { ...controls, orders: rows };
}

export function updateCombatOrderRule(
  controls: CombatControls,
  view: CombatView,
  index: number,
  patch: Partial<CombatOrderControl>,
): CombatControls {
  const current = view.orders[index];
  if (current === undefined) return controls;
  const rows = orderControlsOf(view);
  rows[index] = {
    conditionKind: patch.conditionKind ?? current.conditionKind,
    thresholdBP: patch.thresholdBP ?? current.thresholdBP,
    actionId: patch.actionId ?? current.actionId,
  };
  return { ...controls, orders: rows };
}

/* ------------------------------------------------------------------------- */
/* View-model                                                                */
/* ------------------------------------------------------------------------- */

function disabledAction(kind: string, reason: string): CombatActionView {
  return { kind, enabled: false, reason, reasonText: reason };
}

function actionView(
  action: DomainActionDto | undefined,
  fallbackKind: string,
  gateReason: string | null,
  extraReason: string | null,
): CombatActionView {
  if (gateReason !== null) return disabledAction(fallbackKind, gateReason);
  if (action === undefined) return disabledAction(fallbackKind, '本次读取未提供该行动，暂不能执行。');
  if (!action.enabled || action.reason !== null) {
    return disabledAction(action.kind, action.reason ?? '当前无法执行该行动。');
  }
  if (extraReason !== null) return disabledAction(action.kind, extraReason);
  return { kind: action.kind, enabled: true, reason: null, reasonText: null };
}

function actionDtoOf(action: CombatActionView): DomainActionDto {
  return { kind: action.kind, enabled: action.enabled, reason: action.reason };
}

function sameScope(left: SessionScope, right: SessionScope): boolean {
  return left.engine === right.engine && left.worldId === right.worldId && left.branchId === right.branchId;
}

function sessionErrorView(): CombatSessionErrorView {
  return {
    code: 'NOT_OPENED',
    message: '尚未打开世界，无法读取交锋与俘虏。',
    dataStatusText: '未改动任何数据。',
    nextStep: '请先创建、继续或导入一个世界。',
  };
}

function combatWriteGateReason(snapshot: UiSnapshot): string | null {
  const session = snapshot.session;
  if (session.kind !== 'none') {
    if (session.lock === 'read-only') return '当前为只读模式：另一个标签正在写入，写操作已禁用。';
    if (session.lock === 'unsupported') return '当前浏览器不支持单写者锁，写操作已禁用。';
  }
  const operation: OperationState = snapshot.operation;
  if (operation.status === 'running') return `正在${operation.label}，完成后再操作。`;
  if (operation.status === 'failed' && operation.dataStatus === 'unknown') {
    return '上次操作的数据状态无法确认，请先重新打开存档核验后再操作。';
  }
  return null;
}

function validateCandidateList(value: unknown): boolean {
  return Array.isArray(value) && value.every((entry) => {
    if (typeof entry !== 'object' || entry === null) return false;
    const candidate = entry as { readonly characterId?: unknown; readonly label?: unknown };
    return typeof candidate.characterId === 'string' && typeof candidate.label === 'string';
  });
}

function validateCaptiveList(value: unknown): boolean {
  return Array.isArray(value) && value.every((entry) => {
    if (typeof entry !== 'object' || entry === null) return false;
    const captive = entry as {
      readonly characterId?: unknown;
      readonly label?: unknown;
      readonly captorCharacterId?: unknown;
      readonly canEscape?: unknown;
      readonly canRelease?: unknown;
    };
    return typeof captive.characterId === 'string'
      && typeof captive.label === 'string'
      && (captive.captorCharacterId === null || typeof captive.captorCharacterId === 'string')
      && typeof captive.canEscape === 'boolean'
      && typeof captive.canRelease === 'boolean';
  });
}

function validateActionList(value: unknown): boolean {
  return Array.isArray(value) && value.every((entry) => {
    if (typeof entry !== 'object' || entry === null) return false;
    const action = entry as { readonly kind?: unknown; readonly enabled?: unknown; readonly reason?: unknown };
    return typeof action.kind === 'string'
      && typeof action.enabled === 'boolean'
      && (action.reason === null || typeof action.reason === 'string');
  });
}

function validateTargetList(value: unknown): boolean {
  if (value === undefined) return true;
  return Array.isArray(value) && value.every((entry) => {
    if (typeof entry !== 'object' || entry === null) return false;
    const target = entry as { readonly id?: unknown; readonly label?: unknown };
    return typeof target.id === 'string' && typeof target.label === 'string';
  });
}

function validateCombatDto(dto: CombatDomainDto): string | null {
  if (!Array.isArray(dto.actions)) return '交锋行动列表无效，已拒绝显示。';
  if (!validateActionList(dto.actions)) return '交锋行动列表无效，已拒绝显示。';
  if (!validateCandidateList(dto.allies) || !validateCandidateList(dto.opponents)) {
    return '交锋候选人列表无效，已拒绝显示。';
  }
  if (!validateCaptiveList(dto.captives)) return '俘虏列表无效，已拒绝显示。';
  if (!validateTargetList(dto.targets)) return '交锋目标列表无效，已拒绝显示。';
  if (!Number.isSafeInteger(dto.monthIndex) || dto.monthIndex < 0) return '月份数据无效，已拒绝显示。';
  if (dto.arenaId !== null && typeof dto.arenaId !== 'string') return '场地数据无效，已拒绝显示。';
  if (dto.strikeTechniqueId !== null && typeof dto.strikeTechniqueId !== 'string') {
    return '打击功法数据无效，已拒绝显示。';
  }
  return null;
}

function modeOptionsOf(mode: CombatMode): CombatView['modeOptions'] {
  return (['sparring', 'hostile'] as const).map((value) => ({
    value,
    label: COMBAT_MODE_LABELS[value],
    checked: value === mode,
  }));
}

function defaultObjectiveOptions(): readonly CombatObjectiveOptionView[] {
  return (['defeat', 'escape', 'capture', 'protect'] as const).map((value) => ({
    value,
    label: COMBAT_OBJECTIVE_LABELS[value],
    disabled: false,
    reason: null,
  }));
}

function conditionOptionsOf(): CombatView['orderConditionOptions'] {
  return COMBAT_CONDITION_ORDER.map((value) => ({ value, label: COMBAT_CONDITION_LABELS[value] }));
}

function actionOptionsOf(strikeTechniqueId: string | null): CombatView['orderActionOptions'] {
  return COMBAT_ACTION_ORDER
    .filter((action) => action !== 'strike' || strikeTechniqueId !== null)
    .map((value) => ({ value, label: COMBAT_ACTION_LABELS[value] }));
}

function baseCombatView(hasSession: boolean, sessionError: CombatSessionErrorView | null): CombatView {
  return {
    hasSession,
    sessionError,
    scopeRejected: false,
    invalidDto: null,
    listState: 'none',
    emptyTitle: EMPTY_TITLE,
    emptyDescription: EMPTY_DESCRIPTION,
    readOnly: null,
    monthIndex: null,
    monthText: null,
    controlledCharacterId: null,
    controlledName: null,
    controlledHealthText: null,
    activityLabel: null,
    arenaId: null,
    arenaText: '尚未读取场地信息。',
    strikeTechniqueId: null,
    startCombat: disabledAction('start_combat', '尚未读取交锋信息。'),
    avoidConflict: disabledAction('avoid_conflict', '尚未读取交锋信息。'),
    attemptEscape: disabledAction('attempt_escape', '尚未读取交锋信息。'),
    releaseCaptive: disabledAction('release_captive', '尚未读取交锋信息。'),
    allyOptions: [],
    opponentOptions: [],
    selectedAllyIds: [],
    selectedOpponentIds: [],
    allyTeamText: '（未选择）',
    opponentTeamText: '（未选择）',
    teamLimitText: TEAM_LIMIT_TEXT,
    activityHint: null,
    mode: 'sparring',
    modeOptions: modeOptionsOf('sparring'),
    objectiveKind: 'defeat',
    objectiveOptions: defaultObjectiveOptions(),
    objectiveTargetLabel: '目标',
    objectiveTargetOptions: [],
    objectiveTargetValue: '',
    orders: [],
    orderConditionOptions: conditionOptionsOf(),
    orderActionOptions: actionOptionsOf(null),
    ordersFallbackText: ORDERS_FALLBACK_TEXT,
    canAddOrder: false,
    addOrderReason: '尚未读取交锋信息。',
    avoidTargetOptions: [],
    avoidTargetId: '',
    captives: [],
    captivesEmptyText: CAPTIVES_EMPTY_TEXT,
    operationRunning: false,
    writeGateReason: null,
  };
}

function emptyStateOf(dto: CombatDomainDto, targets: readonly { readonly id: string }[]): 'empty' | 'ready' {
  return dto.allies.length === 0
    && dto.opponents.length === 0
    && dto.captives.length === 0
    && targets.length === 0
    ? 'empty'
    : 'ready';
}

export function combatView(
  snapshot: UiSnapshot,
  dto: CombatDomainDto | null,
  controls: CombatControls,
): CombatView {
  const session = snapshot.session;
  if (session.kind === 'none') return baseCombatView(false, sessionErrorView());
  const readOnly = session.kind === 'm9' ? READ_ONLY_VIEW : null;
  if (dto === null) return { ...baseCombatView(true, null), readOnly };
  if (dto.scope === null || !sameScope(dto.scope, session.scope)) {
    return { ...baseCombatView(true, null), readOnly, scopeRejected: true };
  }
  const invalid = validateCombatDto(dto);
  if (invalid !== null) return { ...baseCombatView(true, null), readOnly, invalidDto: invalid };

  const dashboard = session.dashboard;
  const controlledCharacterId = dashboard.controlledCharacterId;
  const controlledName = dashboard.controlledCharacter?.name ?? null;
  const health = dashboard.controlledCharacter?.health ?? null;
  const controlledHealthText = health === null
    ? null
    : `受控角色状态：体力 ${health.vitality} · 能量 ${health.energy} · 伤势 ${health.injuryCount}${health.captive ? ' · 被俘' : ''}`;

  const targets = dto.targets ?? [];
  const avoidTargetOptions: readonly CombatOptionView[] = targets.map((target) => ({
    value: target.id,
    label: target.label,
  }));
  const targetIds = new Set(avoidTargetOptions.map((option) => option.value));
  const avoidTargetId = controls.avoidTargetId !== null && targetIds.has(controls.avoidTargetId)
    ? controls.avoidTargetId
    : (avoidTargetOptions[0]?.value ?? '');

  const allyLabelById = new Map(dto.allies.map((candidate) => [candidate.characterId, candidate.label]));
  const opponentLabelById = new Map(dto.opponents.map((candidate) => [candidate.characterId, candidate.label]));

  const selectedAllyIds = [...controls.allyIds];
  const selectedOpponentIds = controls.opponentIds === null
    ? (dto.opponents[0] === undefined ? [] : [dto.opponents[0].characterId])
    : [...controls.opponentIds];

  const allySelectedSet = new Set(selectedAllyIds);
  const opponentSelectedSet = new Set(selectedOpponentIds);
  const uniqueAllyExtras = allySelectedSet.size;

  const allyOptions: readonly CombatTeamOptionView[] = dto.allies.map((candidate: CombatCandidateDto) => {
    const selected = allySelectedSet.has(candidate.characterId);
    let disabled = false;
    let reason: string | null = null;
    if (!selected) {
      if (opponentSelectedSet.has(candidate.characterId)) {
        disabled = true;
        reason = '已选为对手：盟友与对手不能重叠。';
      } else if (controlledCharacterId === null) {
        disabled = true;
        reason = '没有在世的受控角色，无法编入小队。';
      } else if (1 + uniqueAllyExtras >= COMBAT_MAX_TEAM_SIZE) {
        disabled = true;
        reason = `小队最多 ${COMBAT_MAX_TEAM_SIZE} 人（含受控角色）。`;
      }
    }
    return { characterId: candidate.characterId, label: candidate.label, selected, disabled, reason };
  });

  const opponentOptions: readonly CombatTeamOptionView[] = dto.opponents.map((candidate: CombatCandidateDto) => {
    const selected = opponentSelectedSet.has(candidate.characterId);
    let disabled = false;
    let reason: string | null = null;
    if (!selected) {
      if (allySelectedSet.has(candidate.characterId)) {
        disabled = true;
        reason = '已选为盟友：盟友与对手不能重叠。';
      } else if (opponentSelectedSet.size >= COMBAT_MAX_TEAM_SIZE) {
        disabled = true;
        reason = `对手最多 ${COMBAT_MAX_TEAM_SIZE} 人。`;
      }
    }
    return { characterId: candidate.characterId, label: candidate.label, selected, disabled, reason };
  });

  const teamLabels: string[] = [];
  if (controlledCharacterId !== null) {
    teamLabels.push(`${controlledName ?? '受控角色'}（受控角色）`);
  }
  for (const id of allySelectedSet) {
    if (id === controlledCharacterId) continue;
    teamLabels.push(allyLabelById.get(id) ?? '未知盟友');
  }
  const allyTeamText = teamLabels.length === 0 ? '（未选择）' : teamLabels.join('、');
  const opponentLabels = [...opponentSelectedSet].map((id) => opponentLabelById.get(id) ?? '未知对手');
  const opponentTeamText = opponentLabels.length === 0 ? '（未选择）' : opponentLabels.join('、');

  const teamIdsForObjective = [...new Set([
    ...(controlledCharacterId === null ? [] : [controlledCharacterId]),
    ...selectedAllyIds.filter((id) => id === controlledCharacterId || allyLabelById.has(id)),
  ])].sort();

  const objectiveOptions: readonly CombatObjectiveOptionView[] = (['defeat', 'escape', 'capture', 'protect'] as const)
    .map((kind) => {
      let disabled = false;
      let reason: string | null = null;
      if (kind === 'escape' || kind === 'protect') {
        if (teamIdsForObjective.length === 0) {
          disabled = true;
          reason = '需要至少一名盟友作为目标。';
        }
      } else if (kind === 'capture') {
        if (controls.mode === 'sparring') {
          disabled = true;
          reason = '切磋不能以俘虏为目标；请改为敌对。';
        } else if (opponentSelectedSet.size === 0) {
          disabled = true;
          reason = '请先选择至少一名对手。';
        }
      }
      return { value: kind, label: COMBAT_OBJECTIVE_LABELS[kind], disabled, reason };
    });

  let objectiveTargetLabel = '目标';
  let objectiveTargetOptions: readonly CombatOptionView[] = [];
  if (controls.objectiveKind === 'capture') {
    objectiveTargetLabel = '目标对手';
    objectiveTargetOptions = [...opponentSelectedSet].map((id) => ({
      value: id,
      label: opponentLabelById.get(id) ?? '未知对手',
    }));
  } else if (controls.objectiveKind === 'escape' || controls.objectiveKind === 'protect') {
    objectiveTargetLabel = '目标盟友';
    objectiveTargetOptions = teamIdsForObjective.map((id) => ({
      value: id,
      label: id === controlledCharacterId
        ? `${controlledName ?? '受控角色'}（受控角色）`
        : (allyLabelById.get(id) ?? '未知盟友'),
    }));
  }
  const objectiveTargetValue = objectiveTargetOptions.find((option) => option.value === controls.objectiveCharacterId)?.value
    ?? objectiveTargetOptions[0]?.value
    ?? '';

  const effectiveOrders = controls.orders ?? defaultCombatOrderControls(dto.strikeTechniqueId);
  const orders: readonly CombatOrderRowView[] = effectiveOrders.map((rule, index) => ({
    index,
    conditionKind: rule.conditionKind,
    conditionLabel: COMBAT_CONDITION_LABELS[rule.conditionKind] ?? rule.conditionKind,
    thresholdBP: rule.thresholdBP,
    needsThreshold: rule.conditionKind === 'energy_below' || rule.conditionKind === 'vitality_below',
    actionId: rule.actionId,
    actionLabel: COMBAT_ACTION_LABELS[rule.actionId] ?? rule.actionId,
    canRemove: true,
  }));
  const canAddOrder = orders.length < COMBAT_MAX_ORDERS - 1;
  const addOrderReason = canAddOrder
    ? null
    : `条件命令最多 ${COMBAT_MAX_ORDERS} 条（含末条固定防御）。`;

  const captives: readonly CombatCaptiveView[] = dto.captives.map((captive: CaptiveDto) => ({
    characterId: captive.characterId,
    label: captive.label,
    captorCharacterId: captive.captorCharacterId,
    canEscape: captive.canEscape,
    canRelease: captive.canRelease,
    statusText: captive.canEscape
      ? '受控角色被俘：可尝试逃脱。'
      : captive.canRelease
        ? '可由你释放。'
        : '被俘中。',
  }));

  const gateReason = combatWriteGateReason(snapshot);
  const dtoAction = (kind: string): DomainActionDto | undefined => dto.actions.find((action) => action.kind === kind);
  const startCombat = actionView(
    dtoAction('start_combat'),
    'start_combat',
    gateReason,
    controlledCharacterId === null ? '没有在世的受控角色，不能发起交锋。' : null,
  );
  const avoidConflict = actionView(
    dtoAction('avoid_conflict'),
    'avoid_conflict',
    gateReason,
    avoidTargetOptions.length === 0 ? '附近没有可回避的对手。' : null,
  );
  const attemptEscape = actionView(
    dtoAction('attempt_escape'),
    'attempt_escape',
    gateReason,
    captives.some((captive) => captive.canEscape) ? null : '当前受控角色不是俘虏。',
  );
  const releaseCaptive = actionView(
    dtoAction('release_captive'),
    'release_captive',
    gateReason,
    captives.some((captive) => captive.canRelease) ? null : '当前没有可由受控角色释放的俘虏。',
  );

  const activityHint = targets.length > dto.opponents.length
    ? `同地另有 ${targets.length - dto.opponents.length} 人正在活动或暂时无法参战；请推进月份后再看。`
    : null;

  return {
    hasSession: true,
    sessionError: null,
    scopeRejected: false,
    invalidDto: null,
    listState: emptyStateOf(dto, targets),
    emptyTitle: EMPTY_TITLE,
    emptyDescription: EMPTY_DESCRIPTION,
    readOnly,
    monthIndex: dto.monthIndex,
    monthText: `第 ${dto.monthIndex} 月`,
    controlledCharacterId,
    controlledName,
    controlledHealthText,
    activityLabel: dashboard.controlledActivityLabel,
    arenaId: dto.arenaId,
    arenaText: dto.arenaId === null ? '当地无可用竞技场。' : '当地有可用竞技场。',
    strikeTechniqueId: dto.strikeTechniqueId,
    startCombat,
    avoidConflict,
    attemptEscape,
    releaseCaptive,
    allyOptions,
    opponentOptions,
    selectedAllyIds,
    selectedOpponentIds,
    allyTeamText,
    opponentTeamText,
    teamLimitText: TEAM_LIMIT_TEXT,
    activityHint,
    mode: controls.mode,
    modeOptions: modeOptionsOf(controls.mode),
    objectiveKind: controls.objectiveKind,
    objectiveOptions,
    objectiveTargetLabel,
    objectiveTargetOptions,
    objectiveTargetValue,
    orders,
    orderConditionOptions: conditionOptionsOf(),
    orderActionOptions: actionOptionsOf(dto.strikeTechniqueId),
    ordersFallbackText: ORDERS_FALLBACK_TEXT,
    canAddOrder,
    addOrderReason,
    avoidTargetOptions,
    avoidTargetId,
    captives,
    captivesEmptyText: CAPTIVES_EMPTY_TEXT,
    operationRunning: snapshot.operation.status === 'running',
    writeGateReason: gateReason,
  };
}

/* ------------------------------------------------------------------------- */
/* Intent requests                                                           */
/* ------------------------------------------------------------------------- */

function failedBuild(errors: Readonly<Record<string, string>>): CombatRequestBuild {
  const reason = Object.values(errors)[0] ?? '表单内容无效。';
  return { ok: false, errors, reason };
}

function parseThresholdBP(raw: string): number | null {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!/^\d+$/.test(text)) return null;
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < 0 || value > 10_000) return null;
  return value;
}

function objectiveText(view: CombatView, objective: CombatObjective): string {
  if (objective.kind === 'defeat') return COMBAT_OBJECTIVE_LABELS.defeat;
  if (objective.kind === 'capture') {
    const label = view.opponentOptions.find((option) => option.characterId === objective.characterId)?.label ?? '未知对手';
    return `${COMBAT_OBJECTIVE_LABELS.capture} ${label}`;
  }
  const label = view.objectiveTargetOptions.find((option) => option.value === objective.characterId)?.label ?? '目标盟友';
  return `${COMBAT_OBJECTIVE_LABELS[objective.kind]} ${label}`;
}

function conditionTextOf(row: CombatOrderRowView): string {
  if (row.needsThreshold) return `${row.conditionLabel} ${row.thresholdBP.trim() || '未填'} BP`;
  return row.conditionLabel;
}

export function buildStartCombatRequest(view: CombatView): CombatRequestBuild {
  if (!view.startCombat.enabled) {
    return failedBuild({ action: view.startCombat.reasonText ?? '当前不能发起交锋。' });
  }
  if (view.controlledCharacterId === null) {
    return failedBuild({ actor: '没有在世的受控角色，不能发起交锋。' });
  }
  if (view.arenaId === null) {
    return failedBuild({ arena: '当地无可用场地。' });
  }
  const controlledId = view.controlledCharacterId;
  const allyOptionIds = new Set(view.allyOptions.map((option) => option.characterId));
  const unknownAlly = view.selectedAllyIds.find((id) => id !== controlledId && !allyOptionIds.has(id));
  if (unknownAlly !== undefined) {
    return failedBuild({ allies: '所选盟友不在可参战名单中。' });
  }
  const team = [...new Set([controlledId, ...view.selectedAllyIds])].sort();
  if (team.length > COMBAT_MAX_TEAM_SIZE) {
    return failedBuild({ allies: `小队最多 ${COMBAT_MAX_TEAM_SIZE} 人（含受控角色）。` });
  }

  const opponentOptionIds = new Set(view.opponentOptions.map((option) => option.characterId));
  const unknownOpponent = view.selectedOpponentIds.find((id) => !opponentOptionIds.has(id));
  if (unknownOpponent !== undefined) {
    return failedBuild({ opponents: '所选对手不在可参战名单中。' });
  }
  const opponents = [...new Set(view.selectedOpponentIds)].sort();

  let objective: CombatObjective;
  if (view.objectiveKind === 'defeat') {
    objective = { kind: 'defeat' };
  } else if (view.objectiveKind === 'capture') {
    if (view.mode === 'sparring') {
      return failedBuild({ objective: '切磋不能以俘虏为目标；请改为敌对。' });
    }
    if (!opponents.includes(view.objectiveTargetValue)) {
      return failedBuild({ objective: '请选择要俘虏的对手。' });
    }
    objective = { kind: 'capture', characterId: view.objectiveTargetValue };
  } else {
    if (!team.includes(view.objectiveTargetValue)) {
      return failedBuild({
        objective: view.objectiveKind === 'escape'
          ? '请选择逃脱目标的盟友。'
          : '请选择保护目标的盟友。',
      });
    }
    objective = { kind: view.objectiveKind, characterId: view.objectiveTargetValue };
  }

  if (opponents.length === 0) {
    return failedBuild({ opponents: '请至少选择一名对手。' });
  }
  if (opponents.length > COMBAT_MAX_TEAM_SIZE) {
    return failedBuild({ opponents: `对手最多 ${COMBAT_MAX_TEAM_SIZE} 人。` });
  }

  const overlapId = team.find((id) => opponents.includes(id));
  if (overlapId !== undefined) {
    const overlapLabel = view.allyOptions.find((option) => option.characterId === overlapId)?.label
      ?? view.controlledName
      ?? '受控角色';
    return failedBuild({ teams: `盟友与对手不能重叠（${overlapLabel}）。` });
  }

  if (view.orders.length > COMBAT_MAX_ORDERS - 1) {
    return failedBuild({ orders: `条件命令最多 ${COMBAT_MAX_ORDERS} 条（含末条固定防御）。` });
  }
  const orders: CombatOrderRule[] = [];
  for (const row of view.orders) {
    let condition: CombatOrderCondition;
    if (row.conditionKind === 'energy_below' || row.conditionKind === 'vitality_below') {
      const threshold = parseThresholdBP(row.thresholdBP);
      if (threshold === null) {
        return failedBuild({ orders: `${row.conditionLabel} 的阈值必须为 0 到 10000 的整数（BP）。` });
      }
      condition = { kind: row.conditionKind, thresholdBP: threshold };
    } else {
      condition = { kind: row.conditionKind };
    }
    let techniqueId: string | null = null;
    if (row.actionId === 'strike') {
      if (view.strikeTechniqueId === null) return failedBuild({ orders: NO_STRIKE_REASON });
      techniqueId = view.strikeTechniqueId;
    }
    orders.push({ condition, actionId: row.actionId, techniqueId });
  }
  orders.push({ condition: { kind: 'always' }, actionId: 'guard', techniqueId: null });

  const intent: StartCombatIntent = {
    kind: 'start_combat',
    arenaId: view.arenaId,
    mode: view.mode,
    objective,
    allyIds: team,
    opponentIds: opponents,
    orders,
    interruptionPolicy: 'important-events',
  };
  const modeLabel = COMBAT_MODE_LABELS[view.mode];
  const ordersText = [
    ...view.orders.map((row) => `${conditionTextOf(row)}→${row.actionLabel}`),
    '无条件→防御',
  ].join('，');
  return {
    ok: true,
    request: {
      id: COMBAT_START_DIALOG_ID,
      intent,
      title: `${uiIntentLabel('start_combat')}：${modeLabel} · ${objectiveText(view, objective)}`,
      costText: `模式：${modeLabel} · 目标：${objectiveText(view, objective)} · 盟友：${view.allyTeamText} · 对手：${view.opponentTeamText} · 条件命令：${ordersText} · 场地：当地可用竞技场。确认后由引擎多步模拟并结算结果与伤势；不提供胜率。`,
      action: actionDtoOf(view.startCombat),
    },
  };
}

export function buildAvoidConflictRequest(view: CombatView): CombatConfirmRequest | null {
  const target = view.avoidTargetOptions.find((option) => option.value === view.avoidTargetId);
  if (target === undefined) return null;
  return {
    id: COMBAT_AVOID_DIALOG_ID,
    intent: { kind: 'avoid_conflict', opponentCharacterId: target.value },
    title: `${uiIntentLabel('avoid_conflict')}：${target.label}`,
    costText: `回避对象：${target.label}。确认后由引擎判定可否回避；此行动不会发起交锋，也不显示概率数字。`,
    action: actionDtoOf(view.avoidConflict),
  };
}

export function buildAttemptEscapeRequest(view: CombatView): CombatConfirmRequest | null {
  const captive = view.captives.find((row) => row.canEscape);
  if (captive === undefined) return null;
  return {
    id: COMBAT_ESCAPE_DIALOG_ID,
    intent: { kind: 'attempt_escape', captiveCharacterId: captive.characterId },
    title: `${uiIntentLabel('attempt_escape')}：${captive.label}`,
    costText: `逃脱尝试：${captive.label}。预检会显示由引擎给出的成功率；确认后由引擎掷骰判定，本页不估算概率。`,
    action: actionDtoOf(view.attemptEscape),
  };
}

export function buildReleaseCaptiveRequest(view: CombatView, captiveCharacterId: string): CombatConfirmRequest | null {
  const captive = view.captives.find((row) => row.characterId === captiveCharacterId && row.canRelease);
  if (captive === undefined) return null;
  return {
    id: COMBAT_RELEASE_DIALOG_ID,
    intent: { kind: 'release_captive', captiveCharacterId: captive.characterId },
    title: `${uiIntentLabel('release_captive')}：${captive.label}`,
    costText: `释放俘虏：${captive.label}。确认后由引擎执行，释放后不可撤销。`,
    action: actionDtoOf(view.releaseCaptive),
  };
}

export function combatResultView(intent: UiIntent, outcome: IntentOutcome): CombatResultView {
  const events: readonly CombatResultEventView[] = outcome.events.map((event) => ({
    eventId: event.eventId,
    type: event.type,
    month: event.month,
    title: event.title,
    detail: event.detail,
  }));
  const health = outcome.dashboard.controlledCharacter?.health ?? null;
  const healthText = health === null
    ? null
    : `受控角色状态：体力 ${health.vitality} · 能量 ${health.energy} · 伤势 ${health.injuryCount}${health.captive ? ' · 被俘' : ''}`;
  const hasInjury = events.some((event) => event.type === 'combat_injury_applied');
  if (intent.kind === 'start_combat') {
    const modeLabel = COMBAT_MODE_LABELS[intent.mode];
    return {
      kind: intent.kind,
      title: `最近一次交锋结果（${modeLabel}）`,
      summaryText: `${modeLabel}结束：共 ${events.length} 条事件${hasInjury ? '，含受伤记录' : '，无受伤记录'}。`,
      hasInjury,
      healthText,
      events,
    };
  }
  if (intent.kind === 'avoid_conflict') {
    return {
      kind: intent.kind,
      title: '最近一次回避结果',
      summaryText: `已回避与对手的交锋（共 ${events.length} 条事件）。`,
      hasInjury,
      healthText,
      events,
    };
  }
  if (intent.kind === 'attempt_escape') {
    return {
      kind: intent.kind,
      title: '逃脱结果',
      summaryText: `逃脱尝试结束：共 ${events.length} 条事件${hasInjury ? '，含受伤记录' : ''}。`,
      hasInjury,
      healthText,
      events,
    };
  }
  if (intent.kind === 'release_captive') {
    return {
      kind: intent.kind,
      title: '释放俘虏结果',
      summaryText: `已执行释放俘虏（共 ${events.length} 条事件）。`,
      hasInjury,
      healthText,
      events,
    };
  }
  return {
    kind: intent.kind,
    title: '最近一次行动结果',
    summaryText: `共 ${events.length} 条事件。`,
    hasInjury,
    healthText,
    events,
  };
}

/* ------------------------------------------------------------------------- */
/* View components                                                           */
/* ------------------------------------------------------------------------- */

function dataStatusText(status: DataStatus): string {
  if (status === 'saved') return '已提交的数据已持久保存。';
  if (status === 'unchanged') return '未写入、未改变任何数据。';
  return '数据状态无法确认，请先重试校验或重新打开存档核验。';
}

function ReadSkeleton(props: { readonly label: string }): ComponentChildren {
  return (
    <div class="ui-page-skeleton" role="status" aria-live="polite" aria-busy="true">
      <p class="ui-page-skeleton-label">{props.label}</p>
      <div class="ui-skeleton" aria-hidden="true">
        <span class="ui-skeleton-line" />
        <span class="ui-skeleton-line" />
        <span class="ui-skeleton-line ui-skeleton-short" />
      </div>
    </div>
  );
}

interface ControlButtonProps {
  readonly id: string;
  readonly variant?: 'primary' | 'secondary' | 'quiet' | 'danger';
  readonly reason: string | null;
  readonly onClick?: () => void;
  readonly busy?: boolean;
  readonly busyLabel?: string;
  readonly control?: string;
  readonly children?: ComponentChildren;
}

/** Native button wrapper so M11 smoke control locators live on a real button element. */
function ControlButton(props: ControlButtonProps): ComponentChildren {
  const disabled = props.reason !== null || props.busy === true;
  const reasonId = disabled ? `${props.id}-reason` : undefined;
  return (
    <span class="ui-button-field">
      <button
        id={props.id}
        type="button"
        class={`ui-button ui-button-${props.variant ?? 'primary'}`}
        data-m11-control={props.control}
        disabled={disabled}
        aria-busy={props.busy === true ? true : undefined}
        aria-describedby={reasonId}
        onClick={() => {
          if (!disabled) props.onClick?.();
        }}
      >
        {props.busy === true ? (props.busyLabel ?? '正在…') : props.children}
      </button>
      {props.reason !== null ? (
        <span id={reasonId} class="ui-button-reason">
          {props.reason}
        </span>
      ) : null}
    </span>
  );
}

export default function CombatPage({ snapshot, actions }: PageProps): ComponentChildren {
  const [controls, setControls] = useState<CombatControls>(() => defaultCombatControls());
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const [readState, setReadState] = useState<CombatReadState>(() => initialCombatReadState());
  const [retryTick, setRetryTick] = useState(0);
  const [dialog, setDialog] = useState<CombatConfirmRequest | null>(null);
  const [lastOutcome, setLastOutcome] = useState<{ readonly intent: UiIntent; readonly outcome: IntentOutcome } | null>(null);
  const [newWorldConfirmOpen, setNewWorldConfirmOpen] = useState(false);
  const requestSeq = useRef(0);

  const session = snapshot.session;
  const query = combatQuery(snapshot);
  const currentQueryKey = query === null ? null : combatQueryKey(snapshot, query);
  const revision = session.kind === 'none' ? 0 : session.revision;

  useEffect(() => {
    if (query === null || currentQueryKey === null) return;
    const requestId = ++requestSeq.current;
    setReadState((current) => beginCombatRead(current, { queryKey: currentQueryKey, requestId }));
    let active = true;
    void actions.readDomain(query).then((result) => {
      if (!active) return;
      setReadState((current) => acceptCombatRead(current, { requestId, queryKey: currentQueryKey, result }));
    });
    return () => {
      active = false;
    };
  }, [currentQueryKey, revision, actions, retryTick]);

  const sameQuery = currentQueryKey !== null && readState.queryKey === currentQueryKey;
  const dtoForView = sameQuery ? readState.dto : null;
  const view = combatView(snapshot, dtoForView, controls);
  const loading = currentQueryKey !== null && (!sameQuery || (readState.phase === 'loading' && dtoForView === null));
  const refreshing = sameQuery && readState.phase === 'loading' && dtoForView !== null;
  const readError = sameQuery ? readState.error : null;
  const stale = sameQuery && readState.stale && dtoForView !== null;

  const retry = (): void => {
    setRetryTick((tick) => tick + 1);
  };
  const onAllyToggle = (characterId: string, selected: boolean): void => {
    setControls((current) => toggleCombatAlly(current, view, characterId, selected));
    setErrors({});
  };
  const onOpponentToggle = (characterId: string, selected: boolean): void => {
    setControls((current) => toggleCombatOpponent(current, view, characterId, selected));
    setErrors({});
  };
  const onModeChange = (mode: CombatMode): void => {
    setControls((current) => selectCombatMode(current, mode));
    setErrors({});
  };
  const onObjectiveChange = (kind: CombatObjectiveKind): void => {
    setControls((current) => selectCombatObjective(current, kind));
    setErrors({});
  };
  const onObjectiveCharacterChange = (characterId: string): void => {
    setControls((current) => ({ ...current, objectiveCharacterId: characterId }));
    setErrors({});
  };
  const onOrderChange = (index: number, patch: Partial<CombatOrderControl>): void => {
    setControls((current) => updateCombatOrderRule(current, view, index, patch));
    setErrors({});
  };
  const onOrderAdd = (): void => {
    setControls((current) => addCombatOrderRule(current, view));
    setErrors({});
  };
  const onOrderRemove = (index: number): void => {
    setControls((current) => removeCombatOrderRule(current, view, index));
    setErrors({});
  };
  const onAvoidTargetChange = (characterId: string): void => {
    setControls((current) => selectCombatAvoidTarget(current, characterId));
  };

  const submitStart = (): void => {
    const build = buildStartCombatRequest(view);
    if (!build.ok) {
      setErrors(build.errors);
      return;
    }
    setErrors({});
    setDialog(build.request);
  };
  const openAvoid = (): void => {
    const request = buildAvoidConflictRequest(view);
    if (request !== null) setDialog(request);
  };
  const openEscape = (): void => {
    const request = buildAttemptEscapeRequest(view);
    if (request !== null) setDialog(request);
  };
  const openRelease = (captiveCharacterId: string): void => {
    const request = buildReleaseCaptiveRequest(view, captiveCharacterId);
    if (request !== null) setDialog(request);
  };

  const result = lastOutcome === null ? null : combatResultView(lastOutcome.intent, lastOutcome.outcome);
  const readOnly = view.readOnly;
  const errorMessages = Object.values(errors);
  const showCards = view.hasSession && view.listState !== 'none';

  return (
    <div class="ui-combat-page">
      {view.sessionError !== null ? (
        <ErrorPanel
          title="尚无打开的会话"
          message={view.sessionError.message}
          dataStatus={view.sessionError.dataStatusText}
          nextStep={view.sessionError.nextStep}
          code={view.sessionError.code}
          actions={<a class="ui-button ui-button-primary" href="#/menu">返回开始页</a>}
        />
      ) : null}

      {readOnly !== null ? (
        <Card title={`交锋与俘虏（${readOnly.title}）`} class="ui-combat-readonly">
          <p role="note">{readOnly.reason}</p>
          <ControlButton
            id="combat-new-world-open"
            variant="secondary"
            reason={null}
            onClick={() => setNewWorldConfirmOpen(true)}
          >
            {readOnly.openLabel}
          </ControlButton>
        </Card>
      ) : null}

      {view.scopeRejected || view.invalidDto !== null ? (
        <ErrorPanel
          title="交锋与俘虏无法显示"
          message={view.scopeRejected ? '交锋数据与当前世界不一致，已拒绝显示。' : (view.invalidDto ?? '交锋参数无效。')}
          dataStatus="未改动任何数据。"
          nextStep="请重试读取；若仍不一致，请重新打开存档。"
          code={view.scopeRejected ? 'COMBAT_SCOPE_MISMATCH' : 'COMBAT_INVALID_DTO'}
          actions={<Button variant="secondary" onClick={retry}>重试</Button>}
        />
      ) : null}

      {readError !== null ? (
        <ErrorPanel
          title="读取交锋与俘虏失败"
          message={readError.message}
          dataStatus={dataStatusText(readError.dataStatus)}
          nextStep={readError.nextStep}
          code={readError.code}
          actions={<Button variant="secondary" onClick={retry}>重试</Button>}
        />
      ) : null}

      {stale ? (
        <p class="ui-combat-stale" role="status">
          以下为上一次成功读取的交锋信息，不是最新结果。
        </p>
      ) : null}

      {loading ? <ReadSkeleton label="正在读取交锋与俘虏…" /> : null}
      {refreshing ? (
        <p class="ui-combat-refreshing" role="status" aria-live="polite">
          正在刷新交锋信息…
        </p>
      ) : null}

      {view.listState === 'empty' ? <Empty title={view.emptyTitle} description={view.emptyDescription} /> : null}

      {showCards ? (
        <Card title="交锋概览" class="ui-combat-overview">
          <dl class="ui-combat-fields">
            <dt>月份</dt>
            <dd>{view.monthText}</dd>
            <dt>受控角色</dt>
            <dd>{view.controlledName ?? '尚无受控角色'}</dd>
            {view.controlledHealthText !== null ? (
              <>
                <dt>状态</dt>
                <dd>{view.controlledHealthText}</dd>
              </>
            ) : null}
            <dt>场地</dt>
            <dd>{view.arenaText}</dd>
          </dl>
          {view.activityLabel !== null ? (
            <p class="ui-combat-hint" role="status">
              进行中的活动：{view.activityLabel}（进行中不能发起新的交锋）。
            </p>
          ) : null}
          {view.startCombat.reasonText !== null ? (
            <p class="ui-combat-hint" role="note">
              发起交锋当前不可用：{view.startCombat.reasonText}
            </p>
          ) : null}
          {view.activityHint !== null ? (
            <p class="ui-combat-hint" role="note">
              {view.activityHint}
            </p>
          ) : null}
          <p class="ui-combat-limits">{view.teamLimitText}</p>
        </Card>
      ) : null}

      {showCards ? (
        <Card title="发起交锋" class="ui-combat-start">
          <fieldset class="ui-combat-group" aria-label="交锋模式">
            <legend>模式</legend>
            {view.modeOptions.map((option) => (
              <label key={option.value} class="ui-combat-choice">
                <input
                  type="radio"
                  name="combat-mode"
                  value={option.value}
                  checked={option.checked}
                  onChange={() => onModeChange(option.value)}
                />
                {option.label}
              </label>
            ))}
          </fieldset>

          <fieldset class="ui-combat-group" aria-label="交锋目标">
            <legend>目标</legend>
            {view.objectiveOptions.map((option) => (
              <label
                key={option.value}
                class={option.disabled ? 'ui-combat-choice ui-combat-choice-disabled' : 'ui-combat-choice'}
              >
                <input
                  type="radio"
                  name="combat-objective"
                  value={option.value}
                  checked={view.objectiveKind === option.value}
                  disabled={option.disabled}
                  onChange={() => onObjectiveChange(option.value)}
                />
                {option.label}
                {option.reason !== null ? <span class="ui-combat-reason">{option.reason}</span> : null}
              </label>
            ))}
          </fieldset>

          {view.objectiveTargetOptions.length > 0 ? (
            <div class="ui-field">
              <label class="ui-field-label" for="combat-objective-target">
                {view.objectiveTargetLabel}
              </label>
              <select
                id="combat-objective-target"
                class="ui-field-input"
                value={view.objectiveTargetValue}
                onChange={(event) => onObjectiveCharacterChange(event.currentTarget.value)}
              >
                {view.objectiveTargetOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <fieldset class="ui-combat-group" aria-label="小队盟友">
            <legend>盟友（受控角色自动加入，小队最多 3 人）</legend>
            <p class="ui-combat-team-summary">盟友：{view.allyTeamText}</p>
            {view.allyOptions.length === 0 ? (
              <p class="ui-combat-hint" role="status">当前没有可编入小队的其他人物。</p>
            ) : (
              <ul class="ui-combat-options">
                {view.allyOptions.map((option) => (
                  <li key={option.characterId}>
                    <label
                      class={option.disabled ? 'ui-combat-check ui-combat-choice-disabled' : 'ui-combat-check'}
                    >
                      <input
                        type="checkbox"
                        value={option.characterId}
                        checked={option.selected}
                        disabled={option.disabled}
                        onChange={(event) => onAllyToggle(option.characterId, event.currentTarget.checked)}
                      />
                      {option.label}
                    </label>
                    {option.reason !== null ? <span class="ui-combat-reason">{option.reason}</span> : null}
                  </li>
                ))}
              </ul>
            )}
          </fieldset>

          <fieldset class="ui-combat-group" aria-label="小队对手">
            <legend>对手（1–3 人，与盟友不重叠）</legend>
            <p class="ui-combat-team-summary">对手：{view.opponentTeamText}</p>
            {view.opponentOptions.length === 0 ? (
              <p class="ui-combat-hint" role="status">当前没有可参战的对手。</p>
            ) : (
              <ul class="ui-combat-options">
                {view.opponentOptions.map((option) => (
                  <li key={option.characterId}>
                    <label
                      class={option.disabled ? 'ui-combat-check ui-combat-choice-disabled' : 'ui-combat-check'}
                    >
                      <input
                        type="checkbox"
                        value={option.characterId}
                        checked={option.selected}
                        disabled={option.disabled}
                        onChange={(event) => onOpponentToggle(option.characterId, event.currentTarget.checked)}
                      />
                      {option.label}
                    </label>
                    {option.reason !== null ? <span class="ui-combat-reason">{option.reason}</span> : null}
                  </li>
                ))}
              </ul>
            )}
          </fieldset>

          <fieldset class="ui-combat-group ui-combat-orders" aria-label="条件命令">
            <legend>条件命令（按顺序判断；末条固定为 无条件→防御）</legend>
            {view.orders.length === 0 ? (
              <p class="ui-combat-hint" role="status">当前没有额外条件命令，仅使用固定末条。</p>
            ) : (
              <ol class="ui-combat-order-list">
                {view.orders.map((row) => (
                  <li key={row.index} class="ui-combat-order-row">
                    <div class="ui-field">
                      <label class="ui-field-label" for={`combat-order-condition-${row.index}`}>
                        条件
                      </label>
                      <select
                        id={`combat-order-condition-${row.index}`}
                        class="ui-field-input"
                        value={row.conditionKind}
                        onChange={(event) => onOrderChange(row.index, {
                          conditionKind: event.currentTarget.value as CombatOrderConditionKind,
                        })}
                      >
                        {view.orderConditionOptions.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    {row.needsThreshold ? (
                      <div class="ui-field">
                        <label class="ui-field-label" for={`combat-order-threshold-${row.index}`}>
                          阈值（BP）
                        </label>
                        <input
                          id={`combat-order-threshold-${row.index}`}
                          class="ui-field-input"
                          type="text"
                          inputMode="numeric"
                          value={row.thresholdBP}
                          onInput={(event) => onOrderChange(row.index, {
                            thresholdBP: event.currentTarget.value,
                          })}
                        />
                      </div>
                    ) : null}
                    <div class="ui-field">
                      <label class="ui-field-label" for={`combat-order-action-${row.index}`}>
                        动作
                      </label>
                      <select
                        id={`combat-order-action-${row.index}`}
                        class="ui-field-input"
                        value={row.actionId}
                        onChange={(event) => onOrderChange(row.index, {
                          actionId: event.currentTarget.value as CombatActionId,
                        })}
                      >
                        {view.orderActionOptions.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <Button
                      id={`combat-order-remove-${row.index}`}
                      variant="quiet"
                      onClick={() => onOrderRemove(row.index)}
                    >
                      移除
                    </Button>
                  </li>
                ))}
              </ol>
            )}
            <p class="ui-combat-hint">阈值为基点（BP）：0–10000，10000 = 100%；不会自动修正输入。</p>
            <p class="ui-combat-fallback">末条固定命令：{view.ordersFallbackText}</p>
            <ControlButton
              id="combat-order-add"
              variant="secondary"
              reason={view.addOrderReason}
              onClick={onOrderAdd}
            >
              增加条件命令
            </ControlButton>
          </fieldset>

          {errorMessages.length > 0 ? (
            <ul class="ui-combat-form-errors" role="alert">
              {errorMessages.map((message, index) => (
                <li key={index}>{message}</li>
              ))}
            </ul>
          ) : null}

          <ControlButton
            id="combat-start-submit"
            control={COMBAT_CONTROLS.start}
            variant="primary"
            reason={view.startCombat.enabled ? null : (view.startCombat.reasonText ?? '当前不能发起交锋。')}
            onClick={submitStart}
          >
            {`发起交锋（${COMBAT_MODE_LABELS[view.mode]}）`}
          </ControlButton>
        </Card>
      ) : null}

      {showCards ? (
        <Card title="回避对手" class="ui-combat-avoid">
          {view.avoidTargetOptions.length === 0 ? (
            <p class="ui-combat-hint" role="status">
              {view.avoidConflict.reasonText ?? '附近没有可回避的对手。'}
            </p>
          ) : (
            <div class="ui-field">
              <label class="ui-field-label" for="combat-avoid-target">
                回避对象
              </label>
              <select
                id="combat-avoid-target"
                class="ui-field-input"
                value={view.avoidTargetId}
                onChange={(event) => onAvoidTargetChange(event.currentTarget.value)}
              >
                {view.avoidTargetOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
          )}
          <ControlButton
            id="combat-avoid-submit"
            control={COMBAT_CONTROLS.avoid}
            variant="primary"
            reason={view.avoidConflict.enabled ? null : (view.avoidConflict.reasonText ?? '当前不可用。')}
            onClick={openAvoid}
          >
            回避对手
          </ControlButton>
        </Card>
      ) : null}

      {showCards ? (
        <Card title="俘虏、逃脱与释放" class="ui-combat-captives">
          {view.captives.length === 0 ? (
            <p class="ui-combat-hint" role="status">
              {view.captivesEmptyText}
            </p>
          ) : (
            <ul class="ui-combat-captive-list">
              {view.captives.map((captive) => (
                <li key={captive.characterId} class="ui-card ui-combat-captive-row">
                  <p class="ui-combat-captive-label">{captive.label}</p>
                  <p class="ui-combat-captive-status">{captive.statusText}</p>
                  {captive.canEscape ? (
                    <ControlButton
                      id={`combat-escape-${captive.characterId}`}
                      control={COMBAT_CONTROLS.escape}
                      variant="primary"
                      reason={view.attemptEscape.enabled ? null : (view.attemptEscape.reasonText ?? '当前不可用。')}
                      onClick={openEscape}
                    >
                      尝试逃脱
                    </ControlButton>
                  ) : null}
                  {captive.canRelease ? (
                    <ControlButton
                      id={`combat-release-${captive.characterId}`}
                      control={COMBAT_CONTROLS.release}
                      variant="secondary"
                      reason={view.releaseCaptive.enabled ? null : (view.releaseCaptive.reasonText ?? '当前不可用。')}
                      onClick={() => openRelease(captive.characterId)}
                    >
                      释放俘虏
                    </ControlButton>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {!view.attemptEscape.enabled && view.attemptEscape.reasonText !== null ? (
            <p class="ui-combat-hint" role="note">逃脱：{view.attemptEscape.reasonText}</p>
          ) : null}
          {!view.releaseCaptive.enabled && view.releaseCaptive.reasonText !== null ? (
            <p class="ui-combat-hint" role="note">释放：{view.releaseCaptive.reasonText}</p>
          ) : null}
        </Card>
      ) : null}

      {result !== null ? (
        <Card title={result.title} class="ui-combat-result">
          <p class="ui-combat-result-summary" role="status">
            {result.summaryText}
          </p>
          {result.healthText !== null ? <p class="ui-combat-result-health">{result.healthText}</p> : null}
          {result.events.length > 0 ? (
            <ul class="ui-combat-result-events">
              {result.events.map((event) => (
                <li key={event.eventId} class="ui-combat-result-event">
                  <strong>{event.title}</strong>
                  {event.detail.length > 0 ? `：${event.detail}` : ''}
                </li>
              ))}
            </ul>
          ) : null}
        </Card>
      ) : null}

      {dialog !== null ? (
        <IntentDialog
          id={dialog.id}
          intent={dialog.intent}
          title={dialog.title}
          action={dialog.action}
          costText={dialog.costText}
          preflight={actions.preflight}
          execute={actions.execute}
          currentRevision={revision}
          onClose={() => setDialog(null)}
          onExecuted={(outcome) => {
            setLastOutcome({ intent: dialog.intent, outcome });
            setDialog(null);
            setRetryTick((tick) => tick + 1);
          }}
        />
      ) : null}

      {readOnly !== null ? (
        <Dialog
          id="combat-new-world-dialog"
          open={newWorldConfirmOpen}
          title={readOnly.confirmTitle}
          description={readOnly.confirmDescription}
          cancelLabel="取消"
          confirmLabel={readOnly.confirmLabel}
          onCancel={() => setNewWorldConfirmOpen(false)}
          onConfirm={() => {
            setNewWorldConfirmOpen(false);
            actions.navigate(readOnly.targetHash);
          }}
        />
      ) : null}
    </div>
  );
}
