/**
 * M11 developer page (开发者) — design §6, D57, D58, B23; extends the M10
 * stage-1 page (design §5.1, D52/D55).
 *
 * Default-off: the route is guarded by `routes.ts` (`developerOnly`) and the
 * page re-checks `snapshot.developer === true` itself — without it the page
 * renders the denial copy plus a link to settings and no sensitive content,
 * no loaded developer DTO and no action forms. While enabled it shows the
 * impact notice, the omniscient badge, session facts, technical details, the
 * three developer intents (birth shared by both engines; focus and lifespan
 * sandbox M6-only, driven only by DTO `actions` and engine preflight) and the
 * legacy-tools entry (`editor` points here, the editor is never embedded).
 * Turning developer mode off hides all of it immediately.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import { uiIntentLabel } from '../adapters/labels';
import type { DataStatus, PortResult } from '../adapters/port';
import type { DeveloperDomainDto, DomainActionDto } from '../domains';
import type { UiIntent } from '../intents';
import type { CharacterLifeStatus, PageProps, SessionScope, UiSnapshot } from '../model';
import { Button } from '../parts/button';
import { Card } from '../parts/card';
import { Dialog } from '../parts/dialog';
import { ErrorPanel } from '../parts/error-panel';
import { Field } from '../parts/field';
import { IntentDialog } from '../parts/intent-dialog';
import { ROUTE_REASON, routeHash } from '../routes';
import './developer.css';

export const DEVELOPER_SETTINGS_HASH = '#/game/settings';
export const DEVELOPER_CAPABILITY_LABELS: Readonly<Record<string, string>> = Object.freeze({
  'standard-legacy': '标准与传承',
  'career-combat': '职业与交锋',
  civilization: '文明与治理',
});

export const DEVELOPER_BIRTH_CONTROL = 'developer.birth.create-confirm';
export const DEVELOPER_FOCUS_CONTROL = 'developer.focus.set-confirm';
export const DEVELOPER_SANDBOX_CONTROL = 'developer.sandbox.set-confirm';
export const DEVELOPER_BIRTH_DIALOG_ID = 'developer-birth-dialog';
export const DEVELOPER_FOCUS_DIALOG_ID = 'developer-focus-dialog';
export const DEVELOPER_SANDBOX_DIALOG_ID = 'developer-sandbox-dialog';
/** Sentinel select value that submits `set_focus` with `characterId: null`. */
export const DEVELOPER_FOCUS_CLEAR = '__clear__';

const EMPTY_TEXT = '当前世界没有可列出的角色、出生模板或地点；开发者操作是否可用以读取结果的行动说明与引擎预检为准。';
const IMPACT_TITLE = '开发者操作会影响本局';
const IMPACT_TEXT = '这些操作会影响本局：出生、切换焦点与调整寿命沙盒都会直接改动本局世界（当前分支）并推进修订，不只是显示；关闭开发者模式不会撤销已生效的改动，只能通过存档或分支恢复。';
const PLATFORM_NOTE = '「生涯与天下」世界提供出生、切换焦点与寿命沙盒；「标准与传承」世界只提供出生。';
const M9_READONLY_NOTE = '「标准与传承」世界只提供「出生」开发者操作；切换焦点与寿命沙盒只在「生涯与天下」世界可用，禁用原因来自当前世界的读取结果。';
const EDITOR_NOTE = '编辑器与 12 月沙盒试跑不在统一界面中：请通过下方旧工具入口打开旧工具，本页不嵌入编辑器。';
const BIRTH_PARENT_HINT = '父母可为空；出生条件、年龄与人数上限由引擎预检判定，本页不自行重算。';
const FOCUS_HINT = '切换焦点会影响本局的焦点人物与相关暂停提示；可选择清除焦点。';
const LIFE_STATUS_LABELS: Readonly<Record<CharacterLifeStatus, string>> = Object.freeze({
  living: '在世',
  deceased: '已故',
});

export interface DeveloperCharacterView {
  readonly characterId: string;
  readonly label: string;
  readonly templateId: string;
  readonly templateLabel: string;
  readonly locationId: string;
  readonly locationLabel: string;
  readonly ageMonths: number;
  readonly status: CharacterLifeStatus;
  readonly statusLabel: string;
  readonly controlled: boolean;
}

export type DeveloperActionView = DomainActionDto & {
  /** Human-readable reason (`null` when enabled), never a second availability rule. */
  readonly reasonText: string | null;
};

export interface DeveloperOptionView {
  readonly value: string;
  readonly label: string;
}

export interface DeveloperBirthControls {
  readonly templateId: string;
  readonly locationId: string;
  readonly biologicalParentIds: readonly string[];
  readonly socialParentIds: readonly string[];
}

export interface DeveloperControls {
  readonly birth: DeveloperBirthControls;
  readonly focusCharacterId: string;
  readonly lifespanScaleBp: string;
}

export interface DeveloperBirthParentOptionView {
  readonly characterId: string;
  readonly label: string;
  readonly statusLabel: string;
  readonly biologicalChecked: boolean;
  readonly socialChecked: boolean;
}

export interface DeveloperBirthFormView {
  readonly values: DeveloperBirthControls;
  readonly templateOptions: readonly DeveloperOptionView[];
  readonly locationOptions: readonly DeveloperOptionView[];
  readonly parentOptions: readonly DeveloperBirthParentOptionView[];
  readonly parentHint: string;
  readonly submitAction: DeveloperActionView;
}

export interface DeveloperFocusFormView {
  readonly values: { readonly characterId: string };
  readonly options: readonly DeveloperOptionView[];
  readonly hint: string;
  readonly submitAction: DeveloperActionView;
}

export interface DeveloperSandboxFormView {
  readonly values: { readonly lifespanScaleBp: string };
  readonly currentBp: number | null;
  readonly defaultBp: number;
  readonly minBp: number;
  readonly maxBp: number;
  readonly currentText: string;
  readonly hint: string;
  readonly submitAction: DeveloperActionView;
}

export interface DeveloperSessionErrorView {
  readonly code: string;
  readonly message: string;
  readonly dataStatusText: string;
  readonly nextStep: string;
}

export interface DeveloperReadErrorView {
  readonly code: string;
  readonly dataStatus: DataStatus;
  readonly message: string;
  readonly nextStep: string;
}

export interface DeveloperReadState {
  readonly requestId: number;
  readonly queryKey: string;
  readonly acceptedRequestId: number;
  readonly phase: 'idle' | 'loading' | 'ready' | 'error';
  readonly dto: DeveloperDomainDto | null;
  readonly error: DeveloperReadErrorView | null;
  readonly stale: boolean;
}

export interface DeveloperReadBegin {
  readonly queryKey: string;
  readonly requestId: number;
}

export interface DeveloperReadOutcome {
  readonly requestId: number;
  readonly queryKey: string;
  readonly result: PortResult<DeveloperDomainDto>;
}

export interface DeveloperDenialView {
  readonly title: string;
  readonly what: string;
  readonly dataStatus: string;
  readonly nextStep: string;
  readonly code: string;
  readonly settingsLabel: string;
  readonly settingsHash: string;
}

export interface DeveloperTechnicalLine {
  readonly label: string;
  readonly value: string;
  /** Long unbroken strings wrap instead of overflowing or being truncated. */
  readonly wrap: 'anywhere';
  readonly className: string;
}

export interface DeveloperLegacyEntryView {
  readonly label: string;
  readonly confirmRequired: true;
  readonly confirmTitle: string;
  readonly confirmDescription: string;
  readonly confirmLabel: string;
  readonly cancelLabel: string;
  readonly riskNotice: string;
  readonly saveHint: string;
  readonly disabledReason: string | null;
}

export interface DeveloperView {
  readonly allowed: boolean;
  readonly denial: DeveloperDenialView | null;
  readonly impactNotice: { readonly title: string; readonly text: string } | null;
  readonly omniscient: { readonly badge: string; readonly description: string } | null;
  readonly session: {
    readonly heading: string;
    readonly summary: string;
    readonly lockLabel: string;
    readonly capabilityLabels: readonly string[];
  } | null;
  readonly technical: {
    readonly summary: string;
    readonly wrapPolicy: 'anywhere';
    readonly lines: readonly DeveloperTechnicalLine[];
  } | null;
  readonly legacyEntry: DeveloperLegacyEntryView | null;
  /** `editor` route points here; the editor itself is never embedded. */
  readonly editor: {
    readonly routeReason: string;
    readonly note: string;
    readonly embedsEditor: false;
  } | null;
  readonly platformNote: string;
  readonly m9ReadOnlyNote: string | null;
  readonly hasSession: boolean;
  readonly sessionError: DeveloperSessionErrorView | null;
  readonly scopeRejected: boolean;
  readonly invalidDto: string | null;
  readonly listState: 'none' | 'empty' | 'ready';
  readonly emptyText: string;
  readonly characters: readonly DeveloperCharacterView[];
  readonly birthForm: DeveloperBirthFormView | null;
  readonly focusForm: DeveloperFocusFormView | null;
  readonly sandboxForm: DeveloperSandboxFormView | null;
  readonly operationRunning: boolean;
  readonly writeGateReason: string | null;
  /** Negative guarantees (S1-10): no embedded legacy view, no LOG link, no embedded editor. */
  readonly isolation: {
    readonly embedsLegacyView: false;
    readonly linksLegacyLogFromOrdinaryPages: false;
    readonly embedsEditor: false;
  };
  readonly focusOrder: readonly string[];
  readonly layout: 'stacked';
}

export interface DeveloperConfirmRequest {
  readonly id: string;
  readonly intent: UiIntent;
  readonly title: string;
  readonly costText: string;
  readonly action: DomainActionDto;
}

export type DeveloperRequestBuild =
  | { readonly ok: true; readonly request: DeveloperConfirmRequest }
  | { readonly ok: false; readonly errors: Readonly<Record<string, string>>; readonly reason: string };

export function defaultDeveloperControls(): DeveloperControls {
  return {
    birth: {
      templateId: '',
      locationId: '',
      biologicalParentIds: [],
      socialParentIds: [],
    },
    focusCharacterId: '',
    lifespanScaleBp: '',
  };
}

export function initialDeveloperReadState(): DeveloperReadState {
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

export function beginDeveloperRead(state: DeveloperReadState, input: DeveloperReadBegin): DeveloperReadState {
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

export function acceptDeveloperRead(state: DeveloperReadState, outcome: DeveloperReadOutcome): DeveloperReadState {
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

export function developerQuery(snapshot: UiSnapshot): { readonly kind: 'developer' } | null {
  if (snapshot.developer !== true || snapshot.session.kind === 'none') return null;
  return { kind: 'developer' };
}

export function developerQueryKey(snapshot: UiSnapshot, query: { readonly kind: 'developer' }): string | null {
  const session = snapshot.session;
  if (snapshot.developer !== true || session.kind === 'none') return null;
  const scope: SessionScope = session.scope;
  return JSON.stringify([
    query.kind,
    session.kind,
    session.epoch,
    scope.engine,
    scope.worldId,
    scope.branchId,
  ]);
}

export function selectDeveloperBirthTemplate(
  controls: DeveloperControls,
  templateId: string,
  allowedIds: readonly string[],
): DeveloperControls {
  if (templateId === '') return { ...controls, birth: { ...controls.birth, templateId: '' } };
  if (!allowedIds.includes(templateId)) return controls;
  if (controls.birth.templateId === templateId) return controls;
  return { ...controls, birth: { ...controls.birth, templateId } };
}

export function selectDeveloperBirthLocation(
  controls: DeveloperControls,
  locationId: string,
  allowedIds: readonly string[],
): DeveloperControls {
  if (locationId === '') return { ...controls, birth: { ...controls.birth, locationId: '' } };
  if (!allowedIds.includes(locationId)) return controls;
  if (controls.birth.locationId === locationId) return controls;
  return { ...controls, birth: { ...controls.birth, locationId } };
}

export function toggleDeveloperBirthParent(
  controls: DeveloperControls,
  role: 'biological' | 'social',
  characterId: string,
  allowedIds: readonly string[],
): DeveloperControls {
  if (!allowedIds.includes(characterId)) return controls;
  const key = role === 'biological' ? 'biologicalParentIds' : 'socialParentIds';
  const current = controls.birth[key];
  const next = current.includes(characterId)
    ? current.filter((id) => id !== characterId)
    : [...current, characterId];
  return { ...controls, birth: { ...controls.birth, [key]: next } };
}

export function selectDeveloperFocus(
  controls: DeveloperControls,
  value: string,
  allowedValues: readonly string[],
): DeveloperControls {
  if (value === '') return { ...controls, focusCharacterId: '' };
  if (!allowedValues.includes(value)) return controls;
  if (controls.focusCharacterId === value) return controls;
  return { ...controls, focusCharacterId: value };
}

export function setDeveloperLifespanScale(controls: DeveloperControls, raw: string): DeveloperControls {
  return { ...controls, lifespanScaleBp: raw };
}

export function developerWriteGateReason(snapshot: UiSnapshot): string | null {
  const session = snapshot.session;
  if (session.kind !== 'none') {
    if (session.lock === 'read-only') return '当前为只读模式：另一个标签正在写入，写操作已禁用。';
    if (session.lock === 'unsupported') return '当前浏览器不支持单写者锁，写操作已禁用。';
  }
  const operation = snapshot.operation;
  if (operation.status === 'running') return `正在${operation.label}，完成后再操作。`;
  if (operation.status === 'failed' && operation.dataStatus === 'unknown') {
    return '上次操作的数据状态无法确认，请先重新打开存档核验后再操作。';
  }
  return null;
}

function lockLabel(snapshot: UiSnapshot): string {
  if (snapshot.session.kind === 'none') return '无会话';
  if (snapshot.session.lock === 'owned') return '可写';
  if (snapshot.session.lock === 'read-only') return '只读（另一个标签页正在写入）';
  return '不支持单写者锁';
}

function capabilityLabel(value: string): string {
  return DEVELOPER_CAPABILITY_LABELS[value] ?? '未注册能力';
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function sameScope(left: SessionScope, right: SessionScope): boolean {
  return left.engine === right.engine && left.worldId === right.worldId && left.branchId === right.branchId;
}

function validateDeveloperDto(dto: DeveloperDomainDto): string | null {
  if (dto.developerEnabled !== true) return '开发者数据未标记为开启，已拒绝显示。';
  if (!Array.isArray(dto.actions)) return '开发者行动列表无效，已拒绝显示。';
  if (!Array.isArray(dto.characters)) return '角色列表无效，已拒绝显示。';
  if (!Array.isArray(dto.templates)) return '出生模板列表无效，已拒绝显示。';
  if (!Array.isArray(dto.locations)) return '地点列表无效，已拒绝显示。';
  if (dto.targets !== undefined && !Array.isArray(dto.targets)) return '开发者目标列表无效，已拒绝显示。';
  for (const action of dto.actions) {
    if (typeof action !== 'object' || action === null
      || !isNonEmptyString(action.kind)
      || typeof action.enabled !== 'boolean'
      || !(action.reason === null || typeof action.reason === 'string')) {
      return '开发者行动条目无效，已拒绝显示。';
    }
  }
  for (const target of [...dto.templates, ...dto.locations]) {
    if (typeof target !== 'object' || target === null
      || typeof target.kind !== 'string'
      || !isNonEmptyString(target.id)
      || !isNonEmptyString(target.label)) {
      return '出生模板或地点无效，已拒绝显示。';
    }
  }
  for (const character of dto.characters) {
    if (typeof character !== 'object' || character === null
      || !isNonEmptyString(character.characterId)
      || !isNonEmptyString(character.label)
      || typeof character.templateId !== 'string'
      || typeof character.locationId !== 'string'
      || !Number.isSafeInteger(character.ageMonths) || character.ageMonths < 0
      || !(character.status === 'living' || character.status === 'deceased')
      || typeof character.controlled !== 'boolean') {
      return '角色内容无效，已拒绝显示。';
    }
  }
  const lifespan = dto.lifespan;
  if (typeof lifespan !== 'object' || lifespan === null
    || !Number.isSafeInteger(lifespan.minBp)
    || !Number.isSafeInteger(lifespan.maxBp)
    || !Number.isSafeInteger(lifespan.defaultBp)
    || !(lifespan.currentBp === null || Number.isSafeInteger(lifespan.currentBp))
    || lifespan.minBp < 0
    || lifespan.minBp > lifespan.maxBp) {
    return '寿命沙盒参数无效，已拒绝显示。';
  }
  return null;
}

function sessionErrorView(): DeveloperSessionErrorView {
  return {
    code: 'NOT_OPENED',
    message: '尚未打开世界，无法读取开发者数据。',
    dataStatusText: '未改动任何数据。',
    nextStep: '请先创建、继续或导入一个世界。',
  };
}

function disabledAction(kind: string, reason: string): DeveloperActionView {
  return { kind, enabled: false, reason, reasonText: reason };
}

function actionView(
  dto: DeveloperDomainDto,
  kind: string,
  gateReason: string | null,
): DeveloperActionView {
  if (gateReason !== null) return disabledAction(kind, gateReason);
  const action = dto.actions.find((entry) => entry.kind === kind);
  if (action === undefined) return disabledAction(kind, '本次读取未提供该行动，暂不能执行。');
  if (!action.enabled || action.reason !== null) {
    return disabledAction(action.kind, action.reason ?? '当前无法执行该行动。');
  }
  return { kind: action.kind, enabled: true, reason: null, reasonText: null };
}

function focusOption(characterId: string, label: string): DeveloperOptionView {
  return { value: characterId, label };
}

function buildDomainView(
  snapshot: UiSnapshot,
  dto: DeveloperDomainDto,
  controls: DeveloperControls,
): Pick<
  DeveloperView,
  'characters' | 'birthForm' | 'focusForm' | 'sandboxForm' | 'listState' | 'emptyText'
  | 'writeGateReason' | 'operationRunning' | 'scopeRejected' | 'invalidDto'
> {
  const gateReason = developerWriteGateReason(snapshot);
  const templateLabels = new Map(dto.templates.map((target) => [target.id, target.label]));
  const locationLabels = new Map(dto.locations.map((target) => [target.id, target.label]));
  const characters: DeveloperCharacterView[] = dto.characters.map((character) => ({
    characterId: character.characterId,
    label: character.label,
    templateId: character.templateId,
    templateLabel: templateLabels.get(character.templateId) ?? '未登记模板',
    locationId: character.locationId,
    locationLabel: locationLabels.get(character.locationId) ?? '未登记地点',
    ageMonths: character.ageMonths,
    status: character.status,
    statusLabel: LIFE_STATUS_LABELS[character.status] ?? '已故',
    controlled: character.controlled,
  }));

  const birthForm: DeveloperBirthFormView = {
    values: controls.birth,
    templateOptions: dto.templates.map((target) => ({ value: target.id, label: target.label })),
    locationOptions: dto.locations.map((target) => ({ value: target.id, label: target.label })),
    parentOptions: dto.characters.map((character) => ({
      characterId: character.characterId,
      label: character.label,
      statusLabel: LIFE_STATUS_LABELS[character.status] ?? '已故',
      biologicalChecked: controls.birth.biologicalParentIds.includes(character.characterId),
      socialChecked: controls.birth.socialParentIds.includes(character.characterId),
    })),
    parentHint: BIRTH_PARENT_HINT,
    submitAction: actionView(dto, 'create_birth', gateReason),
  };

  const focusForm: DeveloperFocusFormView = {
    values: { characterId: controls.focusCharacterId },
    options: [
      focusOption(DEVELOPER_FOCUS_CLEAR, '清除焦点（设为无焦点角色）'),
      ...dto.characters.map((character) => focusOption(character.characterId, character.label)),
    ],
    hint: FOCUS_HINT,
    submitAction: actionView(dto, 'set_focus', gateReason),
  };

  const { minBp, maxBp, defaultBp, currentBp } = dto.lifespan;
  const effectiveScale = controls.lifespanScaleBp === ''
    ? String(currentBp ?? defaultBp)
    : controls.lifespanScaleBp;
  const sandboxForm: DeveloperSandboxFormView = {
    values: { lifespanScaleBp: effectiveScale },
    currentBp,
    defaultBp,
    minBp,
    maxBp,
    currentText: `当前寿命倍率：${currentBp === null ? '不适用' : String(currentBp)}；标准 ${defaultBp}；范围 ${minBp}–${maxBp}（千分比）。`,
    hint: `请输入 ${minBp}–${maxBp} 之间的整数（千分比，标准 ${defaultBp}）。留空表示沿用当前值 ${currentBp ?? defaultBp}。`,
    submitAction: actionView(dto, 'set_sandbox_settings', gateReason),
  };

  const hasAny = dto.characters.length > 0 || dto.templates.length > 0 || dto.locations.length > 0;
  return {
    scopeRejected: false,
    invalidDto: null,
    listState: hasAny ? 'ready' : 'empty',
    emptyText: EMPTY_TEXT,
    characters,
    birthForm,
    focusForm,
    sandboxForm,
    operationRunning: snapshot.operation.status === 'running',
    writeGateReason: gateReason,
  };
}

export function developerView(
  snapshot: UiSnapshot,
  dto: DeveloperDomainDto | null = null,
  controls: DeveloperControls = defaultDeveloperControls(),
): DeveloperView {
  const allowed = snapshot.developer === true;
  const base = {
    isolation: {
      embedsLegacyView: false as const,
      linksLegacyLogFromOrdinaryPages: false as const,
      embedsEditor: false as const,
    },
    focusOrder: [
      'developer-impact',
      'developer-session',
      'developer-technical',
      'developer-birth',
      'developer-focus',
      'developer-sandbox',
      'developer-legacy',
      'developer-settings-link',
    ],
    layout: 'stacked' as const,
  };
  const emptyDomain = {
    scopeRejected: false,
    invalidDto: null,
    listState: 'none' as const,
    emptyText: EMPTY_TEXT,
    characters: [] as readonly DeveloperCharacterView[],
    birthForm: null,
    focusForm: null,
    sandboxForm: null,
    operationRunning: snapshot.operation.status === 'running',
    writeGateReason: null,
  };

  if (!allowed) {
    return {
      ...base,
      ...emptyDomain,
      allowed: false,
      denial: {
        title: '开发者模式未开启',
        what: '开发者页面默认不加载；当前没有开启开发者模式，因此拒绝显示全知信息、内部技术标识、开发者操作与旧版入口。',
        dataStatus: '未改动任何存档或世界数据。',
        nextStep: '请先在设置页开启开发者模式，再访问开发者页面。',
        code: 'DEVELOPER_OFF',
        settingsLabel: '前往设置',
        settingsHash: DEVELOPER_SETTINGS_HASH,
      },
      impactNotice: null,
      omniscient: null,
      session: null,
      technical: null,
      legacyEntry: null,
      editor: null,
      platformNote: PLATFORM_NOTE,
      m9ReadOnlyNote: null,
      hasSession: false,
      sessionError: null,
    };
  }

  const session = snapshot.session;
  const operation = snapshot.operation;
  const scopeValue = session.kind === 'none'
    ? '（尚未打开世界）'
    : `${session.scope.engine}/${session.scope.worldId}/${session.scope.branchId}`;

  let legacyDisabledReason: string | null = null;
  if (operation.status === 'running') {
    legacyDisabledReason = `正在${operation.label}，完成后再打开旧版入口。`;
  } else if (operation.status === 'failed' && operation.dataStatus === 'unknown') {
    legacyDisabledReason = '上次操作的数据状态无法确认，暂不能结束会话打开旧版入口。';
  }

  const common = {
    ...base,
    allowed: true,
    denial: null,
    impactNotice: { title: IMPACT_TITLE, text: IMPACT_TEXT },
    omniscient: {
      badge: '全知标记',
      description: '开发者模式显示全知信息与内部技术标识；这些内容不代表普通玩家视角，也不会写入世界状态。',
    },
    session: {
      heading: '当前会话',
      summary: session.kind === 'none'
        ? '尚未打开世界'
        : `第 ${session.dashboard.month} 月 · 修订 ${session.revision}`,
      lockLabel: lockLabel(snapshot),
      capabilityLabels: session.kind === 'none'
        ? []
        : session.capabilities.map(capabilityLabel),
    },
    technical: {
      summary: '技术信息',
      wrapPolicy: 'anywhere' as const,
      lines: [
        { label: '当前地址', value: routeHash(snapshot.route), wrap: 'anywhere' as const, className: 'ui-error-code' },
        { label: '世界作用域', value: scopeValue, wrap: 'anywhere' as const, className: 'ui-error-code' },
        {
          label: '当前修订',
          value: session.kind === 'none' ? '无' : `${session.revision}`,
          wrap: 'anywhere' as const,
          className: 'ui-error-code',
        },
        {
          label: '会话能力',
          value: session.kind === 'none' ? '无' : session.capabilities.join(', '),
          wrap: 'anywhere' as const,
          className: 'ui-error-code',
        },
        {
          label: '锁状态',
          value: lockLabel(snapshot),
          wrap: 'anywhere' as const,
          className: 'ui-error-code',
        },
        {
          label: '开发者开关',
          value: '开启',
          wrap: 'anywhere' as const,
          className: 'ui-error-code',
        },
      ],
    },
    legacyEntry: {
      label: '打开旧版入口（legacy）',
      confirmRequired: true as const,
      confirmTitle: '打开旧版入口？',
      confirmDescription: '将先结束当前统一会话并释放锁，然后跳转到旧版独立入口。旧版入口使用独立存档，不与当前统一会话共享；取消则留在本页，当前会话不受影响。',
      confirmLabel: '结束会话并打开旧版',
      cancelLabel: '取消',
      riskNotice: '旧版入口是统一界面之外唯一的旧工具入口（含编辑器、12 月沙盒试跑与诊断工具）；进入后不会回到当前统一会话，也不会自动转换当前存档。',
      saveHint: '若当前世界有未保存的进度，请先在存档页保存或导出，再进入旧版入口。',
      disabledReason: legacyDisabledReason,
    },
    editor: {
      routeReason: ROUTE_REASON.editor,
      note: EDITOR_NOTE,
      embedsEditor: false as const,
    },
    platformNote: PLATFORM_NOTE,
    m9ReadOnlyNote: session.kind === 'm9' ? M9_READONLY_NOTE : null,
  };

  if (session.kind === 'none') {
    return {
      ...common,
      ...emptyDomain,
      hasSession: false,
      sessionError: sessionErrorView(),
    };
  }
  if (dto === null) {
    return {
      ...common,
      ...emptyDomain,
      writeGateReason: developerWriteGateReason(snapshot),
      hasSession: true,
      sessionError: null,
    };
  }
  if (dto.scope === null || !sameScope(dto.scope, session.scope)) {
    return {
      ...common,
      ...emptyDomain,
      hasSession: true,
      sessionError: null,
      scopeRejected: true,
    };
  }
  const invalid = validateDeveloperDto(dto);
  if (invalid !== null) {
    return {
      ...common,
      ...emptyDomain,
      hasSession: true,
      sessionError: null,
      invalidDto: invalid,
    };
  }
  return {
    ...common,
    ...buildDomainView(snapshot, dto, controls),
    hasSession: true,
    sessionError: null,
  };
}

function dialogIdOf(base: string, parts: readonly string[]): string {
  const key = parts
    .map((part) => part.replace(/[^A-Za-z0-9_-]+/gu, '_'))
    .join('-')
    .slice(0, 96);
  return `${base}-${key}`;
}

function failedBuild(errors: Readonly<Record<string, string>>): DeveloperRequestBuild {
  const reason = Object.values(errors)[0] ?? '表单内容无效。';
  return { ok: false, errors, reason };
}

function actionDtoOf(action: DeveloperActionView): DomainActionDto {
  return { kind: action.kind, enabled: action.enabled, reason: action.reason };
}

export function buildBirthRequest(view: DeveloperView): DeveloperRequestBuild {
  const form = view.birthForm;
  if (form === null) return failedBuild({ templateId: '尚未读取开发者数据，不能提交出生。' });
  if (!form.submitAction.enabled || form.submitAction.reason !== null) {
    const reason = form.submitAction.reasonText ?? '当前无法执行该行动。';
    return failedBuild({ templateId: reason });
  }
  const controls = form.values;
  const errors: Record<string, string> = {};
  const template = form.templateOptions.find((option) => option.value === controls.templateId);
  if (template === undefined) errors.templateId = '请选择出生模板。';
  const location = form.locationOptions.find((option) => option.value === controls.locationId);
  if (location === undefined) errors.locationId = '请选择出生地点。';

  const parentIds = new Set(form.parentOptions.map((option) => option.characterId));
  for (const [key, ids] of [
    ['biologicalParentIds', controls.biologicalParentIds],
    ['socialParentIds', controls.socialParentIds],
  ] as const) {
    if (ids.some((id) => !parentIds.has(id))) {
      errors[key] = `${key === 'biologicalParentIds' ? '生物父母' : '社会父母'}只能从当前角色列表中选择。`;
    } else if (new Set(ids).size !== ids.length) {
      errors[key] = `${key === 'biologicalParentIds' ? '生物父母' : '社会父母'}中有重复角色，请重新选择。`;
    }
  }
  if (Object.keys(errors).length > 0 || template === undefined || location === undefined) return failedBuild(errors);

  const labelOf = (id: string): string => form.parentOptions.find((option) => option.characterId === id)?.label ?? '未知角色';
  const biologicalParentIds = [...controls.biologicalParentIds];
  const socialParentIds = [...controls.socialParentIds];
  const biologicalText = biologicalParentIds.length === 0 ? '无' : biologicalParentIds.map(labelOf).join('、');
  const socialText = socialParentIds.length === 0 ? '无' : socialParentIds.map(labelOf).join('、');
  const intent: UiIntent = {
    kind: 'create_birth',
    templateId: template.value,
    locationId: location.value,
    biologicalParentIds,
    socialParentIds,
  };
  return {
    ok: true,
    request: {
      id: dialogIdOf(DEVELOPER_BIRTH_DIALOG_ID, [
        template.value,
        location.value,
        biologicalParentIds.length === 0 ? 'none' : [...biologicalParentIds].sort().join('+'),
        socialParentIds.length === 0 ? 'none' : [...socialParentIds].sort().join('+'),
      ]),
      intent,
      title: `${uiIntentLabel('create_birth')}：${template.label}`,
      costText: `将降生新角色：模板 ${template.label} · 地点 ${location.label} · 生物父母：${biologicalText} · 社会父母：${socialText}。会影响本局：会新增角色并推进世界修订，后续模拟与事件都会包含该角色。`,
      action: actionDtoOf(form.submitAction),
    },
  };
}

export function buildFocusRequest(view: DeveloperView): DeveloperRequestBuild {
  const form = view.focusForm;
  if (form === null) return failedBuild({ focusCharacterId: '尚未读取开发者数据，不能切换焦点。' });
  if (!form.submitAction.enabled || form.submitAction.reason !== null) {
    const reason = form.submitAction.reasonText ?? '当前无法执行该行动。';
    return failedBuild({ focusCharacterId: reason });
  }
  const value = form.values.characterId;
  if (value === '') return failedBuild({ focusCharacterId: '请选择要设为焦点的角色，或选择清除焦点。' });

  if (value === DEVELOPER_FOCUS_CLEAR) {
    return {
      ok: true,
      request: {
        id: dialogIdOf(DEVELOPER_FOCUS_DIALOG_ID, [value]),
        intent: { kind: 'set_focus', characterId: null },
        title: `${uiIntentLabel('set_focus')}：清除焦点`,
        costText: '将清除焦点（设为无焦点角色）。会影响本局：此后推进时不再有焦点人物，相关提示与暂停原因随之改变。',
        action: actionDtoOf(form.submitAction),
      },
    };
  }

  const option = form.options.find((entry) => entry.value === value);
  if (option === undefined) {
    return failedBuild({ focusCharacterId: '所选角色已不在当前列表中，请重新读取后再试。' });
  }
  return {
    ok: true,
    request: {
      id: dialogIdOf(DEVELOPER_FOCUS_DIALOG_ID, [value]),
      intent: { kind: 'set_focus', characterId: value },
      title: `${uiIntentLabel('set_focus')}：${option.label}`,
      costText: `将焦点切换到 ${option.label}。会影响本局：焦点人物死亡会触发推进暂停，焦点也会影响界面提示。`,
      action: actionDtoOf(form.submitAction),
    },
  };
}

export function buildSandboxRequest(view: DeveloperView): DeveloperRequestBuild {
  const form = view.sandboxForm;
  if (form === null) return failedBuild({ lifespanScaleBp: '尚未读取开发者数据，不能调整寿命沙盒。' });
  if (!form.submitAction.enabled || form.submitAction.reason !== null) {
    const reason = form.submitAction.reasonText ?? '当前无法执行该行动。';
    return failedBuild({ lifespanScaleBp: reason });
  }
  const raw = form.values.lifespanScaleBp;
  const rangeError = `请输入 ${form.minBp}–${form.maxBp} 之间的整数（千分比）。`;
  if (!/^\d+$/u.test(raw)) return failedBuild({ lifespanScaleBp: rangeError });
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < form.minBp || value > form.maxBp) {
    return failedBuild({ lifespanScaleBp: rangeError });
  }
  const beforeText = form.currentBp === null ? '不适用' : String(form.currentBp);
  return {
    ok: true,
    request: {
      id: dialogIdOf(DEVELOPER_SANDBOX_DIALOG_ID, [String(value)]),
      intent: { kind: 'set_sandbox_settings', lifespanScaleBp: value },
      title: `${uiIntentLabel('set_sandbox_settings')}：${value}`,
      costText: `寿命倍率：${beforeText} → ${value}（千分比，标准 ${form.defaultBp}，范围 ${form.minBp}–${form.maxBp}）。会影响本局：寿命倍率立即作用于本局所有角色的寿命判定，并推进世界修订；关闭开发者模式不会撤销该改动。`,
      action: actionDtoOf(form.submitAction),
    },
  };
}

function dataStatusText(status: DataStatus): string {
  if (status === 'saved') return '已提交的数据已持久保存。';
  if (status === 'unchanged') return '未写入、未改变任何数据。';
  return '数据状态无法确认，请先重试读取或重新打开存档核验。';
}

function unexpectedReadFailure(error: unknown): PortResult<DeveloperDomainDto> {
  return {
    ok: false,
    code: 'UI_UNEXPECTED',
    dataStatus: 'unchanged',
    message: `读取开发者数据异常：${error instanceof Error ? error.message : String(error)}`,
    nextStep: '未改动任何数据；可重试读取。',
  };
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
  readonly control: string;
  readonly variant?: 'primary' | 'secondary' | 'quiet' | 'danger';
  readonly action: DeveloperActionView;
  readonly label: string;
  readonly onClick: () => void;
}

/** Native button wrapper so M11 smoke control locators live on a real button element. */
function ControlButton(props: ControlButtonProps): ComponentChildren {
  const disabled = !props.action.enabled;
  const reason = props.action.reasonText;
  const reasonId = disabled ? `${props.id}-reason` : undefined;
  return (
    <span class="ui-button-field">
      <button
        id={props.id}
        type="button"
        class={`ui-button ui-button-${props.variant ?? 'primary'}`}
        data-m11-control={props.control}
        disabled={disabled}
        aria-describedby={reasonId}
        onClick={() => {
          if (!disabled) props.onClick();
        }}
      >
        {props.label}
      </button>
      {disabled && reason !== null ? (
        <span id={reasonId} class="ui-button-reason">
          {reason}
        </span>
      ) : null}
    </span>
  );
}

export default function DeveloperPage({ snapshot, actions }: PageProps): ComponentChildren {
  const [readState, setReadState] = useState<DeveloperReadState>(() => initialDeveloperReadState());
  const [controls, setControls] = useState<DeveloperControls>(() => defaultDeveloperControls());
  const [errors, setErrors] = useState<{
    readonly birth: Readonly<Record<string, string>>;
    readonly focus: Readonly<Record<string, string>>;
    readonly sandbox: Readonly<Record<string, string>>;
  }>({ birth: {}, focus: {}, sandbox: {} });
  const [retryTick, setRetryTick] = useState(0);
  const [dialog, setDialog] = useState<DeveloperConfirmRequest | null>(null);
  const [legacyConfirmOpen, setLegacyConfirmOpen] = useState(false);
  const requestSeq = useRef(0);

  const session = snapshot.session;
  const query = developerQuery(snapshot);
  const currentQueryKey = query === null ? null : developerQueryKey(snapshot, query);
  const revision = session.kind === 'none' ? 0 : session.revision;

  useEffect(() => {
    if (query === null || currentQueryKey === null) {
      // Turning developer mode off discards the previously loaded developer DTO.
      setReadState((current) => (current.phase === 'idle' && current.dto === null ? current : initialDeveloperReadState()));
      return;
    }
    const requestId = ++requestSeq.current;
    setReadState((current) => beginDeveloperRead(current, { queryKey: currentQueryKey, requestId }));
    let active = true;
    void actions.readDomain(query).then(
      (result) => {
        if (!active) return;
        setReadState((current) => acceptDeveloperRead(current, { requestId, queryKey: currentQueryKey, result }));
      },
      (error: unknown) => {
        if (!active) return;
        setReadState((current) => acceptDeveloperRead(current, {
          requestId,
          queryKey: currentQueryKey,
          result: unexpectedReadFailure(error),
        }));
      },
    );
    return () => {
      active = false;
    };
  }, [currentQueryKey, revision, actions, retryTick]);

  const developerOn = snapshot.developer === true;
  const sameQuery = currentQueryKey !== null && readState.queryKey === currentQueryKey;
  const dtoForView = developerOn && sameQuery ? readState.dto : null;
  const view = developerView(snapshot, dtoForView, controls);
  const loading = developerOn && currentQueryKey !== null
    && (!sameQuery || (readState.phase === 'loading' && dtoForView === null));
  const refreshing = developerOn && sameQuery && readState.phase === 'loading' && dtoForView !== null;
  const readError = developerOn && sameQuery ? readState.error : null;
  const stale = developerOn && sameQuery && readState.stale && dtoForView !== null;

  if (!view.allowed || view.denial !== null) {
    const denial = view.denial;
    return (
      <div class="ui-developer-page">
        <ErrorPanel
          title={denial?.title ?? '开发者模式未开启'}
          message={denial?.what ?? '开发者模式未开启，已拒绝显示开发者内容。'}
          dataStatus={denial?.dataStatus ?? '未改动任何存档或世界数据。'}
          nextStep={denial?.nextStep ?? '请先在设置页开启开发者模式，再访问开发者页面。'}
          code={denial?.code ?? 'DEVELOPER_OFF'}
          actions={
            <a
              class="ui-button ui-button-primary"
              href={view.denial?.settingsHash ?? DEVELOPER_SETTINGS_HASH}
              onClick={(event) => {
                event.preventDefault();
                actions.navigate(view.denial?.settingsHash ?? DEVELOPER_SETTINGS_HASH);
              }}
            >
              {view.denial?.settingsLabel ?? '前往设置'}
            </a>
          }
        />
      </div>
    );
  }

  const legacy = view.legacyEntry;
  const templateIds = view.birthForm?.templateOptions.map((option) => option.value) ?? [];
  const locationIds = view.birthForm?.locationOptions.map((option) => option.value) ?? [];
  const characterIds = view.birthForm?.parentOptions.map((option) => option.characterId) ?? [];
  const focusValues = view.focusForm?.options.map((option) => option.value) ?? [];

  const retry = (): void => {
    setRetryTick((tick) => tick + 1);
  };
  const updateControls = (next: DeveloperControls): void => {
    setControls(next);
    setErrors({ birth: {}, focus: {}, sandbox: {} });
  };
  const submitBirth = (): void => {
    const build = buildBirthRequest(view);
    if (!build.ok) {
      setErrors((current) => ({ ...current, birth: build.errors }));
      return;
    }
    setErrors((current) => ({ ...current, birth: {} }));
    setDialog(build.request);
  };
  const submitFocus = (): void => {
    const build = buildFocusRequest(view);
    if (!build.ok) {
      setErrors((current) => ({ ...current, focus: build.errors }));
      return;
    }
    setErrors((current) => ({ ...current, focus: {} }));
    setDialog(build.request);
  };
  const submitSandbox = (): void => {
    const build = buildSandboxRequest(view);
    if (!build.ok) {
      setErrors((current) => ({ ...current, sandbox: build.errors }));
      return;
    }
    setErrors((current) => ({ ...current, sandbox: {} }));
    setDialog(build.request);
  };

  const birthForm = view.birthForm;
  const focusForm = view.focusForm;
  const sandboxForm = view.sandboxForm;

  return (
    <div class="ui-developer-page">
      {view.impactNotice !== null ? (
        <div id="developer-impact" class="ui-card ui-developer-impact" role="note">
          <h2 class="ui-card-title">{view.impactNotice.title}</h2>
          <p class="ui-developer-impact-text">{view.impactNotice.text}</p>
          <p class="ui-developer-platform-note">{view.platformNote}</p>
          {view.m9ReadOnlyNote !== null ? (
            <p class="ui-developer-m9-note" role="status">{view.m9ReadOnlyNote}</p>
          ) : null}
        </div>
      ) : null}

      {view.omniscient !== null ? (
        <Card id="developer-session" title={view.omniscient.badge} headingLevel="h2" subtitle={view.omniscient.description}>
          <p>{view.session?.heading}：{view.session?.summary}</p>
          <p>锁状态：{view.session?.lockLabel}</p>
          {view.session !== null && view.session.capabilityLabels.length > 0 ? (
            <p>玩法能力：{view.session.capabilityLabels.join('、')}</p>
          ) : null}
        </Card>
      ) : null}

      {view.technical !== null ? (
        <Card id="developer-technical" title="技术信息" headingLevel="h2">
          <details class="ui-developer-details">
            <summary>{view.technical.summary}（默认折叠）</summary>
            <dl class="ui-developer-tech-list">
              {view.technical.lines.map((line) => (
                <div key={line.label}>
                  <dt>{line.label}</dt>
                  <dd>
                    <code class={line.className} data-wrap={line.wrap}>
                      {line.value}
                    </code>
                  </dd>
                </div>
              ))}
            </dl>
          </details>
        </Card>
      ) : null}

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

      {view.scopeRejected || view.invalidDto !== null ? (
        <ErrorPanel
          title="开发者数据无法显示"
          message={view.scopeRejected ? '开发者数据与当前世界不一致，已拒绝显示。' : (view.invalidDto ?? '开发者参数无效。')}
          dataStatus="未改动任何数据。"
          nextStep="请重试读取；若仍不一致，请重新打开存档。"
          code={view.scopeRejected ? 'DEVELOPER_SCOPE_MISMATCH' : 'DEVELOPER_INVALID_DTO'}
          actions={<Button variant="secondary" onClick={retry}>重试</Button>}
        />
      ) : null}

      {readError !== null ? (
        <ErrorPanel
          title="读取开发者数据失败"
          message={readError.message}
          dataStatus={dataStatusText(readError.dataStatus)}
          nextStep={readError.nextStep}
          code={readError.code}
          actions={<Button variant="secondary" onClick={retry}>重试</Button>}
        />
      ) : null}

      {stale ? (
        <p class="ui-developer-stale" role="status">
          以下为上一次成功读取的开发者数据，不是最新结果。
        </p>
      ) : null}

      {loading ? <ReadSkeleton label="正在读取开发者数据…" /> : null}
      {refreshing ? (
        <p class="ui-developer-refreshing" role="status" aria-live="polite">
          正在刷新开发者数据…
        </p>
      ) : null}

      {view.listState === 'empty' ? (
        <p class="ui-developer-empty" role="status">{view.emptyText}</p>
      ) : null}

      {birthForm !== null ? (
        <Card id="developer-birth" title="出生（降生新角色）" headingLevel="h2">
          <div class="ui-field">
            <label class="ui-field-label" for="developer-birth-template">出生模板</label>
            <select
              id="developer-birth-template"
              class="ui-field-input"
              value={birthForm.values.templateId}
              onChange={(event) => {
                updateControls(selectDeveloperBirthTemplate(controls, event.currentTarget.value, templateIds));
              }}
            >
              <option value="">请选择出生模板</option>
              {birthForm.templateOptions.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
            {errors.birth.templateId !== undefined ? (
              <p class="ui-field-error" role="alert">{errors.birth.templateId}</p>
            ) : null}
          </div>
          <div class="ui-field">
            <label class="ui-field-label" for="developer-birth-location">出生地点</label>
            <select
              id="developer-birth-location"
              class="ui-field-input"
              value={birthForm.values.locationId}
              onChange={(event) => {
                updateControls(selectDeveloperBirthLocation(controls, event.currentTarget.value, locationIds));
              }}
            >
              <option value="">请选择出生地点</option>
              {birthForm.locationOptions.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
            {errors.birth.locationId !== undefined ? (
              <p class="ui-field-error" role="alert">{errors.birth.locationId}</p>
            ) : null}
          </div>
          <fieldset class="ui-developer-group">
            <legend>生物父母</legend>
            <div class="ui-developer-choices">
              {birthForm.parentOptions.map((option) => (
                <label key={option.characterId} class="ui-developer-choice">
                  <input
                    type="checkbox"
                    checked={option.biologicalChecked}
                    onChange={() => {
                      updateControls(toggleDeveloperBirthParent(controls, 'biological', option.characterId, characterIds));
                    }}
                  />
                  <span>{`${option.label}（${option.statusLabel}）`}</span>
                </label>
              ))}
            </div>
            {errors.birth.biologicalParentIds !== undefined ? (
              <p class="ui-field-error" role="alert">{errors.birth.biologicalParentIds}</p>
            ) : null}
          </fieldset>
          <fieldset class="ui-developer-group">
            <legend>社会父母</legend>
            <div class="ui-developer-choices">
              {birthForm.parentOptions.map((option) => (
                <label key={option.characterId} class="ui-developer-choice">
                  <input
                    type="checkbox"
                    checked={option.socialChecked}
                    onChange={() => {
                      updateControls(toggleDeveloperBirthParent(controls, 'social', option.characterId, characterIds));
                    }}
                  />
                  <span>{`${option.label}（${option.statusLabel}）`}</span>
                </label>
              ))}
            </div>
            {errors.birth.socialParentIds !== undefined ? (
              <p class="ui-field-error" role="alert">{errors.birth.socialParentIds}</p>
            ) : null}
          </fieldset>
          <p class="ui-developer-hint" role="note">{birthForm.parentHint}</p>
          <ControlButton
            id="developer-birth-submit"
            control={DEVELOPER_BIRTH_CONTROL}
            action={birthForm.submitAction}
            label={uiIntentLabel('create_birth')}
            onClick={submitBirth}
          />
        </Card>
      ) : null}

      {focusForm !== null ? (
        <Card id="developer-focus" title="切换焦点" headingLevel="h2">
          <div class="ui-field">
            <label class="ui-field-label" for="developer-focus-character">焦点角色</label>
            <select
              id="developer-focus-character"
              class="ui-field-input"
              value={focusForm.values.characterId}
              onChange={(event) => {
                updateControls(selectDeveloperFocus(controls, event.currentTarget.value, focusValues));
              }}
            >
              <option value="">请选择焦点角色</option>
              {focusForm.options.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
            {errors.focus.focusCharacterId !== undefined ? (
              <p class="ui-field-error" role="alert">{errors.focus.focusCharacterId}</p>
            ) : null}
          </div>
          <p class="ui-developer-hint" role="note">{focusForm.hint}</p>
          <ControlButton
            id="developer-focus-submit"
            control={DEVELOPER_FOCUS_CONTROL}
            action={focusForm.submitAction}
            label={uiIntentLabel('set_focus')}
            onClick={submitFocus}
          />
        </Card>
      ) : null}

      {sandboxForm !== null ? (
        <Card id="developer-sandbox" title="寿命沙盒" headingLevel="h2">
          <p class="ui-developer-sandbox-current" role="status">{sandboxForm.currentText}</p>
          <Field
            id="developer-sandbox-lifespan"
            label="寿命倍率（千分比）"
            value={sandboxForm.values.lifespanScaleBp}
            onInput={(value) => updateControls(setDeveloperLifespanScale(controls, value))}
            hint={sandboxForm.hint}
            error={errors.sandbox.lifespanScaleBp}
            inputMode="numeric"
          />
          <ControlButton
            id="developer-sandbox-submit"
            control={DEVELOPER_SANDBOX_CONTROL}
            action={sandboxForm.submitAction}
            label={uiIntentLabel('set_sandbox_settings')}
            onClick={submitSandbox}
          />
        </Card>
      ) : null}

      {view.characters.length > 0 ? (
        <Card id="developer-characters" title="角色列表（开发者）" headingLevel="h2">
          <ul class="ui-developer-character-list">
            {view.characters.map((row) => (
              <li key={row.characterId} class="ui-developer-character-row">
                {`${row.label} · ${row.statusLabel} · ${row.templateLabel} · ${row.locationLabel}${row.controlled ? ' · 受控角色' : ''}`}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {legacy !== null ? (
        <Card id="developer-legacy" title="旧工具与旧版入口" headingLevel="h2" subtitle={legacy.riskNotice}>
          {view.editor !== null ? (
            <>
              <p class="ui-developer-editor-note" role="note">{view.editor.note}</p>
              <p class="ui-developer-editor-reason" role="note">编辑器路由提示：{view.editor.routeReason}</p>
            </>
          ) : null}
          <p>{legacy.saveHint}</p>
          {legacy.disabledReason === null ? (
            <Button id="developer-legacy-open" variant="danger" onClick={() => setLegacyConfirmOpen(true)}>
              {legacy.label}
            </Button>
          ) : (
            <Button
              id="developer-legacy-open"
              variant="danger"
              disabled
              disabledReason={legacy.disabledReason}
              onClick={() => setLegacyConfirmOpen(true)}
            >
              {legacy.label}
            </Button>
          )}
        </Card>
      ) : null}

      <a
        id="developer-settings-link"
        class="ui-button ui-button-secondary"
        href={DEVELOPER_SETTINGS_HASH}
        onClick={(event) => {
          event.preventDefault();
          actions.navigate(DEVELOPER_SETTINGS_HASH);
        }}
      >
        返回设置
      </a>

      {legacy !== null ? (
        <Dialog
          id="developer-legacy-dialog"
          open={legacyConfirmOpen}
          title={legacy.confirmTitle}
          description={legacy.confirmDescription}
          cancelLabel={legacy.cancelLabel}
          confirmLabel={legacy.confirmLabel}
          onCancel={() => setLegacyConfirmOpen(false)}
          onConfirm={() => {
            setLegacyConfirmOpen(false);
            void actions.openLegacy();
          }}
        />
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
          onExecuted={() => {
            setDialog(null);
            setRetryTick((tick) => tick + 1);
          }}
        />
      ) : null}
    </div>
  );
}
