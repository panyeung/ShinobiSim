/**
 * M11 legacy page (传承、Legends、快照与分支) — design §5.6, §6, B14(选人)/B16–B18.
 *
 * Pure view-model plus a thin preact wrapper over the `legacy` domain DTO and
 * the M9 management operations. Everything shown comes from the DTO and the
 * shared intent/manage surfaces:
 * - Start window: DTO `startWindow`/`startCharacters`/`actions`; the character
 *   picker confirms through the shared `IntentDialog` (preflight first, cost /
 *   reason / odds, revision guard).
 * - Legends: the six frozen categories (`person`, `family`, `place`,
 *   `technique`, `artifact`, `event`) read through `readDomain({kind:'legacy',
 *   section, page})`; entry detail and the archive-gap explanation come only
 *   from DTO fields.
 * - Snapshots and branches: `maxSnapshotsPerBranch` / `maxBranches`, `isMain`,
 *   `parentBranchId`, `compatibility` and `scope` drive the always-visible
 *   limit reasons; restore always opens a NEW branch (D43) and management
 *   stays engine-authoritative (`actions.manage`).
 * Raw ids (character/branch/snapshot/legend ids) are used only as opaque
 * payload values and React keys — never rendered as text.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import { uiIntentLabel } from '../adapters/labels';
import type { DataStatus, PortResult } from '../adapters/port';
import type {
  DomainActionDto,
  DomainQuery,
  LegacyDomainDto,
  LegacyLegendEntryDto,
} from '../domains';
import type {
  BranchCreateSource,
  ManageOp,
  ManageOutcome,
  NarrativeEventDto,
  PageProps,
  SessionScope,
  UiSnapshot,
} from '../model';
import { Button } from '../parts/button';
import { Card } from '../parts/card';
import { Dialog } from '../parts/dialog';
import { Empty } from '../parts/empty';
import { ErrorPanel } from '../parts/error-panel';
import { Field } from '../parts/field';
import { IntentDialog } from '../parts/intent-dialog';
import { Tabs } from '../parts/tabs';
import './legacy.css';

export const LEGACY_START_DIALOG_ID = 'legacy-start-character-dialog';
export const LEGACY_SNAPSHOT_CREATE_DIALOG_ID = 'legacy-snapshot-create-dialog';
export const LEGACY_SNAPSHOT_DELETE_DIALOG_ID = 'legacy-snapshot-delete-dialog';
export const LEGACY_SNAPSHOT_RESTORE_DIALOG_ID = 'legacy-snapshot-restore-dialog';
export const LEGACY_BRANCH_CREATE_DIALOG_ID = 'legacy-branch-create-dialog';
export const LEGACY_BRANCH_RENAME_DIALOG_ID = 'legacy-branch-rename-dialog';
export const LEGACY_BRANCH_DELETE_DIALOG_ID = 'legacy-branch-delete-dialog';
export const LEGACY_BRANCH_OPEN_DIALOG_ID = 'legacy-branch-open-dialog';
export const LEGACY_NEW_WORLD_DIALOG_ID = 'legacy-new-world-dialog';

/** Matches `M9_MANAGE_LABEL_MAX_LENGTH` in the adapter and the engine label bound. */
export const LEGACY_MANAGE_LABEL_MAX_LENGTH = 40;

/** Stable browser-smoke control locators from the M11 action ledger. */
export const LEGACY_CONTROLS = Object.freeze({
  startCharacter: 'legacy.start-character.select-confirm',
  snapshotCreate: 'legacy.snapshot.create-confirm',
  snapshotDelete: 'legacy.snapshot.delete-confirm',
  snapshotRestore: 'legacy.snapshot.restore-confirm',
  branchCreate: 'legacy.branch.create-confirm',
  branchRename: 'legacy.branch.rename-confirm',
  branchDelete: 'legacy.branch.delete-confirm',
  branchOpen: 'legacy.branch.open-submit',
} as const);

export type LegacyLegendKind = 'person' | 'family' | 'place' | 'technique' | 'artifact' | 'event';

/** Any active (non-`none`) session shape; M9 is checked via `session.kind`. */
type LegacySessionScopeHolder = Exclude<UiSnapshot['session'], { readonly kind: 'none' }>;

/** The six frozen Legends categories in engine order (`LEGENDS_KINDS`). */
export const LEGACY_LEGEND_KINDS = Object.freeze([
  { kind: 'person', label: '人物' },
  { kind: 'family', label: '家族' },
  { kind: 'place', label: '地点' },
  { kind: 'technique', label: '技法' },
  { kind: 'artifact', label: '器物' },
  { kind: 'event', label: '事件' },
] as const);

const DEFAULT_LEGEND_KIND: LegacyLegendKind = 'person';

const READ_ONLY_TITLE = '说明';
const READ_ONLY_REASON =
  '传承、Legends、快照与分支仅适用于「标准与传承」世界；当前是「生涯与天下」世界，不提供这些功能。请经确认另开「标准与传承」世界；当前会话保留在存档列表中，不会被删除或改写。';
const READ_ONLY_OPEN_LABEL = '另开「标准与传承」世界';
const READ_ONLY_CONFIRM_TITLE = '另开「标准与传承」世界？';
const READ_ONLY_CONFIRM_DESCRIPTION =
  '将前往新游戏页创建「标准与传承」世界；当前会话保留在存档列表中，不会被删除或改写。';
const READ_ONLY_CONFIRM_LABEL = '前往新游戏';
const ANCHOR_NEW_WORLD_HASH = '#/new';

const EMPTY_TITLE = '暂无可显示的传承内容';
const EMPTY_DESCRIPTION =
  '当前世界没有可选的起点人物、Legends 条目、快照或分支记录；可推进月份或另开「标准与传承」世界后再看。';
const EMPTY_START_TEXT = '当前没有可选的起点人物。';
const EMPTY_LEGENDS_TEXT =
  '本分类暂无可显示的条目：可能尚未产生相关历史记录，或早期记录在档案起点之前不可用。';
const EMPTY_SNAPSHOTS_TEXT = '当前分支还没有快照；创建快照后可随时恢复为新分支。';
const EMPTY_BRANCHES_TEXT = '当前没有分支记录。';
const LABEL_HINT = `名称长度 1–${LEGACY_MANAGE_LABEL_MAX_LENGTH} 个字符；首尾空格会被去除。`;
const RESTORE_LABEL_HINT = `新分支名称长度 1–${LEGACY_MANAGE_LABEL_MAX_LENGTH} 个字符；恢复总是创建新分支。`;
const MSG_NOT_LOADED = '尚未读取传承与历史。';
const MSG_NO_ACTION = '本次读取未提供该行动，暂不能执行。';
const MSG_NO_ACTION_REASON = '当前无法执行该行动。';
const MSG_NO_SELECTION = '请先选择一名起点人物。';
const MSG_NO_CHARACTERS = '当前没有可选的起点人物。';
const MSG_NO_BRANCH_MANAGEMENT = '当前世界不提供分支管理。';
const MSG_NO_SNAPSHOT_MANAGEMENT = '当前世界不提供快照管理。';
const MSG_NO_RENAME_SELECTION = '请先选择要改名的分支。';
const MSG_NO_SOURCE_SELECTION = '请选择有效的分支来源。';
const MSG_SAME_BRANCH_LABEL = '新名称与当前名称相同，未做任何修改。';
const MSG_WINDOW_DEFAULT_CLOSED = '起点窗口已关闭。';
const MSG_SELECTED_FALLBACK = '已选定起点人物';

/* ------------------------------------------------------------------------- */
/* Pure view-model types                                                     */
/* ------------------------------------------------------------------------- */

export interface LegacyActionView {
  readonly kind: string;
  readonly enabled: boolean;
  readonly reason: string | null;
  readonly reasonText: string | null;
}

export interface LegacySessionErrorView {
  readonly code: string;
  readonly message: string;
  readonly dataStatusText: string;
  readonly nextStep: string;
}

export interface LegacyReadErrorView {
  readonly code: string;
  readonly dataStatus: DataStatus;
  readonly message: string;
  readonly nextStep: string;
}

export interface LegacyReadState {
  readonly requestId: number;
  readonly queryKey: string;
  readonly acceptedRequestId: number;
  readonly phase: 'idle' | 'loading' | 'ready' | 'error';
  readonly dto: LegacyDomainDto | null;
  readonly error: LegacyReadErrorView | null;
  readonly stale: boolean;
}

export interface LegacyReadBegin {
  readonly queryKey: string;
  readonly requestId: number;
}

export interface LegacyReadOutcome {
  readonly requestId: number;
  readonly queryKey: string;
  readonly result: PortResult<LegacyDomainDto>;
}

export interface LegacyReadOnlyView {
  readonly title: string;
  readonly reason: string;
  readonly openLabel: string;
  readonly confirmTitle: string;
  readonly confirmDescription: string;
  readonly confirmLabel: string;
  readonly targetHash: string;
}

export interface LegacyStartCharacterView {
  readonly characterId: string;
  readonly label: string;
  readonly selected: boolean;
  readonly disabled: boolean;
}

export interface LegacyStartWindowView {
  readonly open: boolean;
  readonly statusText: string;
  readonly startMonthText: string | null;
  readonly latestMonthText: string | null;
  readonly selectedCharacterId: string | null;
  readonly selectedLabel: string | null;
  readonly closedReason: string | null;
  readonly characters: readonly LegacyStartCharacterView[];
  readonly formSelectionId: string | null;
  readonly emptyText: string;
  readonly selectAction: LegacyActionView;
  readonly submitReason: string | null;
}

export interface LegacyLegendTabView {
  readonly kind: string;
  readonly label: string;
  readonly selected: boolean;
}

export interface LegacyLegendEntryView {
  readonly entryId: string;
  readonly kind: string;
  readonly title: string;
  readonly kindLabel: string;
  readonly detail: string;
  readonly monthText: string | null;
}

export interface LegacyLegendDetailView {
  readonly entryId: string;
  readonly title: string;
  readonly kindLabel: string;
  readonly detail: string;
  readonly monthText: string | null;
}

export interface LegacyLegendsView {
  readonly kind: string;
  readonly tabs: readonly LegacyLegendTabView[];
  readonly entries: readonly LegacyLegendEntryView[];
  readonly selectedEntry: LegacyLegendDetailView | null;
  readonly currentPage: number;
  readonly pageText: string;
  readonly total: number;
  readonly hasPrev: boolean;
  readonly hasNext: boolean;
  readonly prevReason: string | null;
  readonly nextReason: string | null;
  readonly emptyText: string;
  readonly empty: boolean;
  readonly archiveNotice: string | null;
  readonly archiveFloor: number;
  readonly legacyUnavailable: number;
}

export interface LegacySnapshotView {
  readonly snapshotId: string;
  readonly label: string;
  readonly createdMonthText: string | null;
  readonly branchLabel: string;
  readonly restoreAction: LegacyActionView;
  readonly deleteAction: LegacyActionView;
}

export interface LegacySnapshotsView {
  readonly branchLabel: string;
  readonly countText: string;
  readonly used: number;
  readonly max: number;
  readonly supported: boolean;
  readonly emptyText: string;
  readonly snapshots: readonly LegacySnapshotView[];
  readonly createAction: LegacyActionView;
  readonly labelHint: string;
}

export interface LegacyBranchOptionView {
  readonly value: string;
  readonly label: string;
}

export interface LegacyBranchView {
  readonly branchId: string;
  readonly label: string;
  readonly roleLabel: string;
  readonly current: boolean;
  readonly currentLabel: string | null;
  readonly compatibilityLabel: string;
  readonly parentText: string;
  readonly childText: string;
  readonly childCount: number;
  readonly openAction: LegacyActionView;
  readonly deleteAction: LegacyActionView;
}

export interface LegacyBranchesView {
  readonly countText: string;
  readonly used: number;
  readonly max: number;
  readonly supported: boolean;
  readonly currentBranchId: string | null;
  readonly currentBranchLabel: string;
  readonly emptyText: string;
  readonly branches: readonly LegacyBranchView[];
  readonly createAction: LegacyActionView;
  readonly createSource: string;
  readonly createSourceOptions: readonly LegacyBranchOptionView[];
  readonly createLabelHint: string;
  readonly renameAction: LegacyActionView;
  readonly renameBranchId: string;
  readonly renameBranchOptions: readonly LegacyBranchOptionView[];
  readonly renameLabelHint: string;
}

export interface LegacyView {
  readonly hasSession: boolean;
  readonly sessionError: LegacySessionErrorView | null;
  readonly scopeRejected: boolean;
  readonly invalidDto: string | null;
  readonly readOnly: LegacyReadOnlyView | null;
  readonly listState: 'none' | 'empty' | 'ready';
  readonly emptyTitle: string;
  readonly emptyDescription: string;
  readonly operationRunning: boolean;
  readonly writeGateReason: string | null;
  readonly startWindow: LegacyStartWindowView;
  readonly legends: LegacyLegendsView;
  readonly snapshots: LegacySnapshotsView;
  readonly branches: LegacyBranchesView;
}

export interface LegacyControls {
  readonly legendKind: string;
  readonly legendPage: number;
  readonly selectedLegendEntryId: string | null;
  readonly selectedStartCharacterId: string | null;
  readonly snapshotLabel: string;
  readonly branchLabel: string;
  /** `'head'` or a snapshot id from the current branch. */
  readonly branchSource: string;
  readonly renameBranchId: string;
  readonly renameLabel: string;
}

export type LegacyBuildField =
  | 'snapshotLabel'
  | 'branchLabel'
  | 'branchSource'
  | 'renameBranchId'
  | 'renameLabel'
  | 'restoreLabel'
  | 'action';

export interface LegacyBuildFailure {
  readonly ok: false;
  readonly field: LegacyBuildField;
  readonly error: string;
}

export type LegacyBuildResult<T> =
  | { readonly ok: true; readonly request: T }
  | LegacyBuildFailure;

export interface LegacyIntentRequest {
  readonly id: string;
  readonly intent: { readonly kind: 'select_start_character'; readonly characterId: string };
  readonly title: string;
  readonly costText: string;
  readonly action: DomainActionDto;
  readonly characterLabel: string;
}

export interface LegacyManageRequest {
  readonly id: string;
  readonly op: ManageOp;
  readonly title: string;
  readonly description: string;
  readonly confirmLabel: string;
}

export interface LegacyRestoreDialogSpec {
  readonly id: string;
  readonly snapshotId: string;
  readonly title: string;
  readonly description: string;
  readonly confirmLabel: string;
}

export interface LegacyManageResultView {
  readonly title: string;
  readonly summaryText: string;
}

/* ------------------------------------------------------------------------- */
/* Shared helpers                                                            */
/* ------------------------------------------------------------------------- */

function disabledAction(kind: string, reason: string): LegacyActionView {
  return { kind, enabled: false, reason, reasonText: reason };
}

function enabledAction(kind: string): LegacyActionView {
  return { kind, enabled: true, reason: null, reasonText: null };
}

function actionView(
  action: DomainActionDto | undefined,
  fallbackKind: string,
  gateReason: string | null,
  extraReason: string | null,
): LegacyActionView {
  if (gateReason !== null) return disabledAction(fallbackKind, gateReason);
  if (action === undefined) return disabledAction(fallbackKind, MSG_NO_ACTION);
  if (!action.enabled || action.reason !== null) {
    return disabledAction(action.kind, action.reason ?? MSG_NO_ACTION_REASON);
  }
  if (extraReason !== null) return disabledAction(action.kind, extraReason);
  return { kind: action.kind, enabled: true, reason: null, reasonText: null };
}

function actionDtoOf(action: LegacyActionView): DomainActionDto {
  return { kind: action.kind, enabled: action.enabled, reason: action.reason };
}

function sameScope(left: SessionScope, right: SessionScope): boolean {
  return left.engine === right.engine && left.worldId === right.worldId && left.branchId === right.branchId;
}

function dataStatusText(status: DataStatus): string {
  if (status === 'saved') return '已提交的数据已持久保存。';
  if (status === 'unchanged') return '未写入、未改变任何数据。';
  return '数据状态无法确认，请先重试校验或重新打开存档核验。';
}

function normalizeLegendKind(kind: string): LegacyLegendKind {
  const found = LEGACY_LEGEND_KINDS.find((entry) => entry.kind === kind);
  return found === undefined ? DEFAULT_LEGEND_KIND : found.kind;
}

function legacyWriteGateReason(snapshot: UiSnapshot): string | null {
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

function sessionErrorView(): LegacySessionErrorView {
  return {
    code: 'NOT_OPENED',
    message: '尚未打开世界，无法读取传承与历史。',
    dataStatusText: '未改动任何数据。',
    nextStep: '请先创建、继续或导入一个世界。',
  };
}

function validateLegacyDto(dto: LegacyDomainDto): string | null {
  if (!Array.isArray(dto.startCharacters)) return '起点人物列表无效，已拒绝显示。';
  if (!Array.isArray(dto.branches)) return '分支列表无效，已拒绝显示。';
  if (!Array.isArray(dto.snapshots)) return '快照列表无效，已拒绝显示。';
  if (!Array.isArray(dto.actions)) return '传承行动列表无效，已拒绝显示。';
  if (typeof dto.startWindow !== 'object' || dto.startWindow === null
    || typeof dto.startWindow.open !== 'boolean') {
    return '起点窗口信息无效，已拒绝显示。';
  }
  if (typeof dto.legends !== 'object' || dto.legends === null || !Array.isArray(dto.legends.entries)) {
    return 'Legends 信息无效，已拒绝显示。';
  }
  if (typeof dto.archiveGap !== 'object' || dto.archiveGap === null
    || typeof dto.archiveGap.complete !== 'boolean') {
    return '编年史缺档信息无效，已拒绝显示。';
  }
  if (!Number.isSafeInteger(dto.maxBranches) || dto.maxBranches < 0
    || !Number.isSafeInteger(dto.maxSnapshotsPerBranch) || dto.maxSnapshotsPerBranch < 0) {
    return '上限信息无效，已拒绝显示。';
  }
  for (const entry of dto.startCharacters) {
    if (typeof entry !== 'object' || entry === null || typeof entry.id !== 'string' || typeof entry.label !== 'string') {
      return '起点人物内容无效，已拒绝显示。';
    }
  }
  for (const branch of dto.branches) {
    if (typeof branch !== 'object' || branch === null || typeof branch.branchId !== 'string'
      || typeof branch.label !== 'string' || typeof branch.isMain !== 'boolean') {
      return '分支内容无效，已拒绝显示。';
    }
  }
  for (const snapshot of dto.snapshots) {
    if (typeof snapshot !== 'object' || snapshot === null || typeof snapshot.snapshotId !== 'string'
      || typeof snapshot.label !== 'string') {
      return '快照内容无效，已拒绝显示。';
    }
  }
  for (const entry of dto.legends.entries) {
    if (typeof entry !== 'object' || entry === null || typeof entry.entryId !== 'string'
      || typeof entry.title !== 'string' || typeof entry.detail !== 'string') {
      return 'Legends 条目无效，已拒绝显示。';
    }
  }
  return null;
}

/* ------------------------------------------------------------------------- */
/* Controls and read state                                                   */
/* ------------------------------------------------------------------------- */

export function defaultLegacyControls(): LegacyControls {
  return {
    legendKind: DEFAULT_LEGEND_KIND,
    legendPage: 0,
    selectedLegendEntryId: null,
    selectedStartCharacterId: null,
    snapshotLabel: '',
    branchLabel: '',
    branchSource: 'head',
    renameBranchId: '',
    renameLabel: '',
  };
}

export function initialLegacyReadState(): LegacyReadState {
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

export function beginLegacyRead(state: LegacyReadState, input: LegacyReadBegin): LegacyReadState {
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

export function acceptLegacyRead(state: LegacyReadState, outcome: LegacyReadOutcome): LegacyReadState {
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

export function legacyQuery(snapshot: UiSnapshot, controls: LegacyControls): DomainQuery<'legacy'> | null {
  if (snapshot.session.kind === 'none') return null;
  return {
    kind: 'legacy',
    section: normalizeLegendKind(controls.legendKind),
    page: Number.isSafeInteger(controls.legendPage) && controls.legendPage >= 0 ? controls.legendPage : 0,
  };
}

export function legacyQueryKey(snapshot: UiSnapshot, query: DomainQuery<'legacy'>): string | null {
  const session = snapshot.session;
  if (session.kind === 'none') return null;
  const scope: SessionScope = session.scope;
  return JSON.stringify([
    query.kind,
    query.section ?? null,
    query.page ?? 0,
    session.kind,
    session.epoch,
    scope.engine,
    scope.worldId,
    scope.branchId,
  ]);
}

export function selectLegacyLegendKind(controls: LegacyControls, kind: string): LegacyControls {
  const next = normalizeLegendKind(kind);
  if (controls.legendKind === next) return controls;
  return { ...controls, legendKind: next, legendPage: 0, selectedLegendEntryId: null };
}

export function setLegacyLegendPage(controls: LegacyControls, page: number): LegacyControls {
  const next = Number.isSafeInteger(page) && page >= 0 ? page : 0;
  if (controls.legendPage === next) return controls;
  return { ...controls, legendPage: next, selectedLegendEntryId: null };
}

export function selectLegacyLegendEntry(controls: LegacyControls, entryId: string | null): LegacyControls {
  return { ...controls, selectedLegendEntryId: entryId };
}

export function selectLegacyStartCharacter(controls: LegacyControls, characterId: string): LegacyControls {
  return { ...controls, selectedStartCharacterId: controls.selectedStartCharacterId === characterId ? null : characterId };
}

export function setLegacySnapshotLabel(controls: LegacyControls, value: string): LegacyControls {
  return { ...controls, snapshotLabel: value };
}

export function setLegacyBranchLabel(controls: LegacyControls, value: string): LegacyControls {
  return { ...controls, branchLabel: value };
}

export function selectLegacyBranchSource(controls: LegacyControls, value: string): LegacyControls {
  return { ...controls, branchSource: value };
}

export function selectLegacyRenameBranch(controls: LegacyControls, branchId: string): LegacyControls {
  return { ...controls, renameBranchId: branchId };
}

export function setLegacyRenameLabel(controls: LegacyControls, value: string): LegacyControls {
  return { ...controls, renameLabel: value };
}

/* ------------------------------------------------------------------------- */
/* View model                                                                */
/* ------------------------------------------------------------------------- */

function baseStartWindowView(): LegacyStartWindowView {
  return {
    open: false,
    statusText: '尚未读取',
    startMonthText: null,
    latestMonthText: null,
    selectedCharacterId: null,
    selectedLabel: null,
    closedReason: null,
    characters: [],
    formSelectionId: null,
    emptyText: EMPTY_START_TEXT,
    selectAction: disabledAction('select_start_character', MSG_NOT_LOADED),
    submitReason: MSG_NOT_LOADED,
  };
}

function baseLegendsView(controls: LegacyControls): LegacyLegendsView {
  const kind = normalizeLegendKind(controls.legendKind);
  return {
    kind,
    tabs: LEGACY_LEGEND_KINDS.map((entry) => ({
      kind: entry.kind,
      label: entry.label,
      selected: entry.kind === kind,
    })),
    entries: [],
    selectedEntry: null,
    currentPage: 0,
    pageText: '尚未读取 Legends。',
    total: 0,
    hasPrev: false,
    hasNext: false,
    prevReason: '尚未读取 Legends。',
    nextReason: '尚未读取 Legends。',
    emptyText: EMPTY_LEGENDS_TEXT,
    empty: true,
    archiveNotice: null,
    archiveFloor: 0,
    legacyUnavailable: 0,
  };
}

function baseSnapshotsView(): LegacySnapshotsView {
  return {
    branchLabel: '当前分支',
    countText: '尚未读取快照。',
    used: 0,
    max: 0,
    supported: false,
    emptyText: EMPTY_SNAPSHOTS_TEXT,
    snapshots: [],
    createAction: disabledAction('snapshot.create', MSG_NOT_LOADED),
    labelHint: LABEL_HINT,
  };
}

function baseBranchesView(): LegacyBranchesView {
  return {
    countText: '尚未读取分支。',
    used: 0,
    max: 0,
    supported: false,
    currentBranchId: null,
    currentBranchLabel: '当前分支',
    emptyText: EMPTY_BRANCHES_TEXT,
    branches: [],
    createAction: disabledAction('branch.create', MSG_NOT_LOADED),
    createSource: 'head',
    createSourceOptions: [],
    createLabelHint: LABEL_HINT,
    renameAction: disabledAction('branch.rename', MSG_NOT_LOADED),
    renameBranchId: '',
    renameBranchOptions: [],
    renameLabelHint: LABEL_HINT,
  };
}

function baseLegacyView(
  hasSession: boolean,
  sessionError: LegacySessionErrorView | null,
  controls: LegacyControls,
): LegacyView {
  return {
    hasSession,
    sessionError,
    scopeRejected: false,
    invalidDto: null,
    readOnly: null,
    listState: 'none',
    emptyTitle: EMPTY_TITLE,
    emptyDescription: EMPTY_DESCRIPTION,
    operationRunning: false,
    writeGateReason: null,
    startWindow: baseStartWindowView(),
    legends: baseLegendsView(controls),
    snapshots: baseSnapshotsView(),
    branches: baseBranchesView(),
  };
}

function startWindowViewOf(
  snapshot: UiSnapshot,
  dto: LegacyDomainDto,
  controls: LegacyControls,
  gateReason: string | null,
): LegacyStartWindowView {
  const win = dto.startWindow;
  const open = win.open;
  const characters: LegacyStartCharacterView[] = dto.startCharacters.map((entry) => ({
    characterId: entry.id,
    label: entry.label,
    selected: controls.selectedStartCharacterId === entry.id,
    disabled: false,
  }));
  const formSelection = characters.find((entry) => entry.selected) ?? null;
  const selectAction = actionView(
    dto.actions.find((entry) => entry.kind === 'select_start_character'),
    'select_start_character',
    gateReason,
    null,
  );
  const disabled = !selectAction.enabled;
  let selectedLabel: string | null = null;
  if (win.selectedCharacterId !== null) {
    const inList = dto.startCharacters.find((entry) => entry.id === win.selectedCharacterId);
    if (inList !== undefined) {
      selectedLabel = inList.label;
    } else if (snapshot.session.kind !== 'none'
      && snapshot.session.dashboard.controlledCharacterId === win.selectedCharacterId) {
      selectedLabel = snapshot.session.dashboard.controlledCharacter?.name ?? MSG_SELECTED_FALLBACK;
    } else {
      selectedLabel = MSG_SELECTED_FALLBACK;
    }
  }
  let submitReason: string | null = null;
  if (!selectAction.enabled) submitReason = selectAction.reasonText ?? MSG_NO_ACTION_REASON;
  else if (characters.length === 0) submitReason = MSG_NO_CHARACTERS;
  else if (formSelection === null) submitReason = MSG_NO_SELECTION;
  return {
    open,
    statusText: open ? '起点窗口开放中' : '起点窗口已关闭',
    startMonthText: win.startMonth === null ? null : `第 ${win.startMonth} 月`,
    latestMonthText: win.latestMonth === null ? null : `第 ${win.latestMonth} 月`,
    selectedCharacterId: win.selectedCharacterId,
    selectedLabel,
    closedReason: open ? null : (win.closedReason ?? MSG_WINDOW_DEFAULT_CLOSED),
    characters: characters.map((entry) => ({ ...entry, disabled })),
    formSelectionId: formSelection === null ? null : formSelection.characterId,
    emptyText: EMPTY_START_TEXT,
    selectAction,
    submitReason,
  };
}

function legendEntriesOf(entries: readonly LegacyLegendEntryDto[]): LegacyLegendEntryView[] {
  return entries.map((entry) => ({
    entryId: entry.entryId,
    kind: entry.kind,
    title: entry.title,
    kindLabel: entry.kindLabel,
    detail: entry.detail,
    monthText: entry.monthIndex === null ? null : `第 ${entry.monthIndex} 月`,
  }));
}

function legendsViewOf(dto: LegacyDomainDto, controls: LegacyControls): LegacyLegendsView {
  const kind = normalizeLegendKind(controls.legendKind);
  const legends = dto.legends;
  const entries = legendEntriesOf(legends.entries);
  const selected = entries.find((entry) => entry.entryId === controls.selectedLegendEntryId) ?? entries[0] ?? null;
  const hasPrev = legends.page > 0;
  const hasNext = legends.hasNext;
  const total = legends.total;
  const pageText = total === 0
    ? '本分类暂无条目。'
    : `第 ${legends.page + 1} 页 · 共 ${total} 条`
      + (legends.pageSize > 0 ? `（每页 ${legends.pageSize} 条）` : '');
  const archiveFloor = Math.max(dto.archiveGap.archiveFloor, legends.archiveFloor);
  const legacyUnavailable = Math.max(dto.archiveGap.legacyUnavailable, legends.legacyUnavailable);
  const archiveNotice = (!dto.archiveGap.complete || archiveFloor > 1 || legacyUnavailable > 0)
    ? `历史缺口：部分更早的归档事件不可用，以下内容仅覆盖可用历史，不代表完整历史。缺失序列 ${archiveFloor} 之前的事件（${legacyUnavailable} 条不可用）。`
    : null;
  return {
    kind,
    tabs: LEGACY_LEGEND_KINDS.map((entry) => ({
      kind: entry.kind,
      label: entry.label,
      selected: entry.kind === kind,
    })),
    entries,
    selectedEntry: selected === null
      ? null
      : {
        entryId: selected.entryId,
        title: selected.title,
        kindLabel: selected.kindLabel,
        detail: selected.detail,
        monthText: selected.monthText,
      },
    currentPage: legends.page,
    pageText,
    total,
    hasPrev,
    hasNext,
    prevReason: hasPrev ? null : '已是第一页。',
    nextReason: hasNext ? null : '已是最后一页。',
    emptyText: EMPTY_LEGENDS_TEXT,
    empty: entries.length === 0,
    archiveNotice,
    archiveFloor,
    legacyUnavailable,
  };
}

function snapshotsViewOf(
  dto: LegacyDomainDto,
  currentBranchLabel: string,
  gateReason: string | null,
): LegacySnapshotsView {
  const max = dto.maxSnapshotsPerBranch;
  const used = dto.snapshots.length;
  const supported = max > 0;
  let createAction: LegacyActionView;
  if (gateReason !== null) createAction = disabledAction('snapshot.create', gateReason);
  else if (!supported) createAction = disabledAction('snapshot.create', MSG_NO_SNAPSHOT_MANAGEMENT);
  else if (used >= max) {
    createAction = disabledAction(
      'snapshot.create',
      `该分支已有 ${max} 个快照，达到上限（${max} 个）；请先删除一个快照再创建。`,
    );
  } else createAction = enabledAction('snapshot.create');

  const snapshots: LegacySnapshotView[] = dto.snapshots.map((snapshot) => {
    const branchLabel = snapshot.branchId === dto.scope?.branchId
      ? currentBranchLabel
      : (dto.branches.find((branch) => branch.branchId === snapshot.branchId)?.label ?? '其它分支');
    return {
      snapshotId: snapshot.snapshotId,
      label: snapshot.label,
      createdMonthText: snapshot.createdMonthIndex === null ? null : `第 ${snapshot.createdMonthIndex} 月`,
      branchLabel,
      restoreAction: disabledAction('snapshot.restore', ''),
      deleteAction: disabledAction('snapshot.delete', ''),
    };
  });
  return {
    branchLabel: currentBranchLabel,
    countText: supported
      ? `当前分支「${currentBranchLabel}」的快照：已用 ${used} / ${max} 个`
      : MSG_NO_SNAPSHOT_MANAGEMENT,
    used,
    max,
    supported,
    emptyText: EMPTY_SNAPSHOTS_TEXT,
    snapshots,
    createAction,
    labelHint: LABEL_HINT,
  };
}

function branchRestoreReason(dto: LegacyDomainDto): string | null {
  const max = dto.maxBranches;
  if (max <= 0) return MSG_NO_BRANCH_MANAGEMENT;
  if (dto.branches.length >= max) {
    return `分支已达上限（${max} 个）；无法再创建新分支，请先删除不再需要的分支。`;
  }
  return null;
}

function branchesViewOf(
  dto: LegacyDomainDto,
  session: LegacySessionScopeHolder,
  controls: LegacyControls,
  gateReason: string | null,
): LegacyBranchesView {
  const max = dto.maxBranches;
  const used = dto.branches.length;
  const supported = max > 0;
  const currentBranch = dto.branches.find((branch) => branch.branchId === session.scope.branchId) ?? null;
  const currentBranchId = currentBranch === null ? null : currentBranch.branchId;
  const currentBranchLabel = currentBranch === null ? '当前分支' : currentBranch.label;
  const atLimit = supported && used >= max;

  let createAction: LegacyActionView;
  if (gateReason !== null) createAction = disabledAction('branch.create', gateReason);
  else if (!supported) createAction = disabledAction('branch.create', MSG_NO_BRANCH_MANAGEMENT);
  else if (atLimit) {
    createAction = disabledAction(
      'branch.create',
      `分支已达上限（${max} 个）；请先删除不再需要的分支再创建。`,
    );
  } else createAction = enabledAction('branch.create');

  let renameAction: LegacyActionView;
  if (gateReason !== null) renameAction = disabledAction('branch.rename', gateReason);
  else if (dto.branches.length === 0) renameAction = disabledAction('branch.rename', '当前没有可重命名的分支。');
  else renameAction = enabledAction('branch.rename');

  const branches: LegacyBranchView[] = dto.branches.map((branch) => {
    const childCount = dto.branches.filter((other) => other.parentBranchId === branch.branchId).length;
    const isCurrent = branch.branchId === session.scope.branchId;
    const parent = branch.parentBranchId === null
      ? null
      : (dto.branches.find((other) => other.branchId === branch.parentBranchId) ?? null);
    const parentText = branch.parentBranchId === null
      ? (branch.isMain ? '主线（无父分支）' : '父分支：其它分支')
      : `父分支：${parent === null ? '其它分支' : parent.label}`;

    let openAction: LegacyActionView;
    if (gateReason !== null) openAction = disabledAction('branch.open', gateReason);
    else if (isCurrent) openAction = disabledAction('branch.open', '当前已打开该分支。');
    else if (branch.compatibility !== 'current') {
      openAction = disabledAction('branch.open', '该分支当前不可打开（兼容性不符或存档缺失）。');
    } else openAction = enabledAction('branch.open');

    let deleteAction: LegacyActionView;
    if (gateReason !== null) deleteAction = disabledAction('branch.delete', gateReason);
    else if (branch.isMain) deleteAction = disabledAction('branch.delete', '主线分支不能删除。');
    else if (childCount > 0) {
      deleteAction = disabledAction(
        'branch.delete',
        `该分支仍有 ${childCount} 个子分支，不能删除；请先删除其子分支。`,
      );
    } else if (isCurrent) {
      deleteAction = disabledAction('branch.delete', '不能删除当前正在打开的分支；请先切换到其它分支。');
    } else deleteAction = enabledAction('branch.delete');

    return {
      branchId: branch.branchId,
      label: branch.label,
      roleLabel: branch.isMain ? '主线' : '分支',
      current: isCurrent,
      currentLabel: isCurrent ? '当前分支' : null,
      compatibilityLabel: branch.compatibility === 'current'
        ? '可用'
        : (branch.compatibility === 'corrupt' ? '不可用（存档损坏）' : '不可用'),
      parentText,
      childText: childCount === 0 ? '无子分支' : `子分支：${childCount} 个`,
      childCount,
      openAction,
      deleteAction,
    };
  });

  const createSourceOptions: LegacyBranchOptionView[] = [
    { value: 'head', label: `当前分支“${currentBranchLabel}”的最新进度` },
    ...dto.snapshots.map((snapshot) => ({
      value: snapshot.snapshotId,
      label: `快照“${snapshot.label}”${snapshot.createdMonthIndex === null ? '' : `（第 ${snapshot.createdMonthIndex} 月）`}`,
    })),
  ];
  const createSource = createSourceOptions.some((option) => option.value === controls.branchSource)
    ? controls.branchSource
    : 'head';
  const renameBranchOptions: LegacyBranchOptionView[] = branches.map((branch) => ({
    value: branch.branchId,
    label: `${branch.label}（${branch.roleLabel}${branch.current ? '，当前' : ''}）`,
  }));
  const renameBranchId = renameBranchOptions.some((option) => option.value === controls.renameBranchId)
    ? controls.renameBranchId
    : '';

  return {
    countText: supported ? `分支：已用 ${used} / ${max} 个` : MSG_NO_BRANCH_MANAGEMENT,
    used,
    max,
    supported,
    currentBranchId,
    currentBranchLabel,
    emptyText: EMPTY_BRANCHES_TEXT,
    branches,
    createAction,
    createSource,
    createSourceOptions,
    createLabelHint: LABEL_HINT,
    renameAction,
    renameBranchId,
    renameBranchOptions,
    renameLabelHint: LABEL_HINT,
  };
}

function fillSnapshotActions(
  snapshots: LegacySnapshotsView,
  dto: LegacyDomainDto,
  gateReason: string | null,
): LegacySnapshotsView {
  const restoreReason = branchRestoreReason(dto);
  return {
    ...snapshots,
    snapshots: snapshots.snapshots.map((snapshot) => {
      let restoreAction: LegacyActionView;
      if (gateReason !== null) restoreAction = disabledAction('snapshot.restore', gateReason);
      else if (restoreReason !== null) restoreAction = disabledAction('snapshot.restore', restoreReason);
      else restoreAction = enabledAction('snapshot.restore');
      const deleteAction = gateReason !== null
        ? disabledAction('snapshot.delete', gateReason)
        : enabledAction('snapshot.delete');
      return { ...snapshot, restoreAction, deleteAction };
    }),
  };
}

export function legacyView(
  snapshot: UiSnapshot,
  dto: LegacyDomainDto | null,
  controls: LegacyControls,
): LegacyView {
  const session = snapshot.session;
  if (session.kind === 'none') {
    return baseLegacyView(false, sessionErrorView(), controls);
  }
  const readOnly: LegacyReadOnlyView | null = session.kind === 'm9'
    ? null
    : {
      title: READ_ONLY_TITLE,
      reason: READ_ONLY_REASON,
      openLabel: READ_ONLY_OPEN_LABEL,
      confirmTitle: READ_ONLY_CONFIRM_TITLE,
      confirmDescription: READ_ONLY_CONFIRM_DESCRIPTION,
      confirmLabel: READ_ONLY_CONFIRM_LABEL,
      targetHash: ANCHOR_NEW_WORLD_HASH,
    };
  const gateReason = legacyWriteGateReason(snapshot);
  const operationRunning = snapshot.operation.status === 'running';

  if (dto === null) {
    const base = baseLegacyView(true, null, controls);
    return {
      ...base,
      readOnly,
      operationRunning,
      writeGateReason: gateReason,
      listState: 'none',
    };
  }
  if (dto.scope === null || !sameScope(dto.scope, session.scope)) {
    const base = baseLegacyView(true, null, controls);
    return { ...base, readOnly, scopeRejected: true, operationRunning, writeGateReason: gateReason };
  }
  const invalid = validateLegacyDto(dto);
  if (invalid !== null) {
    const base = baseLegacyView(true, null, controls);
    return { ...base, readOnly, invalidDto: invalid, operationRunning, writeGateReason: gateReason };
  }

  const startWindow = startWindowViewOf(snapshot, dto, controls, gateReason);
  const legends = legendsViewOf(dto, controls);
  const currentBranch = dto.branches.find((branch) => branch.branchId === session.scope.branchId) ?? null;
  const currentBranchLabel = currentBranch === null ? '当前分支' : currentBranch.label;
  const snapshots = fillSnapshotActions(
    snapshotsViewOf(dto, currentBranchLabel, gateReason),
    dto,
    gateReason,
  );
  const branches = session.kind === 'm9'
    ? branchesViewOf(dto, session, controls, gateReason)
    : baseBranchesView();

  const empty = startWindow.characters.length === 0
    && !startWindow.open
    && branches.branches.length === 0
    && snapshots.snapshots.length === 0
    && legends.entries.length === 0;
  const listState: LegacyView['listState'] = readOnly !== null
    ? 'none'
    : (empty ? 'empty' : 'ready');

  return {
    hasSession: true,
    sessionError: null,
    scopeRejected: false,
    invalidDto: null,
    readOnly,
    listState,
    emptyTitle: EMPTY_TITLE,
    emptyDescription: EMPTY_DESCRIPTION,
    operationRunning,
    writeGateReason: gateReason,
    startWindow,
    legends,
    snapshots,
    branches,
  };
}

const DISPLAY_EXCLUDED_KEYS: ReadonlySet<string> = new Set([
  'characterId',
  'branchId',
  'snapshotId',
  'entryId',
  'currentBranchId',
  'formSelectionId',
  'selectedCharacterId',
  'renameBranchId',
  'createSource',
  'value',
  'kind',
  'targetHash',
  'code',
]);

function collectDisplayStrings(value: unknown, out: string[]): void {
  if (typeof value === 'string') {
    out.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectDisplayStrings(item, out);
    return;
  }
  if (typeof value !== 'object' || value === null) return;
  for (const [key, entry] of Object.entries(value)) {
    if (DISPLAY_EXCLUDED_KEYS.has(key)) continue;
    collectDisplayStrings(entry, out);
  }
}

/**
 * Every string the page may render from a view-model. Tests (and reviewers)
 * use it to prove raw character/branch/snapshot/legend ids never leak into
 * display copy.
 */
export function legacyDisplayTexts(view: LegacyView): readonly string[] {
  const out: string[] = [];
  collectDisplayStrings(view, out);
  return out;
}

/* ------------------------------------------------------------------------- */
/* Request builders                                                          */
/* ------------------------------------------------------------------------- */

export function buildSelectStartRequest(view: LegacyView): LegacyIntentRequest | null {
  const win = view.startWindow;
  if (!win.open || !win.selectAction.enabled || win.formSelectionId === null) return null;
  const character = win.characters.find((entry) => entry.characterId === win.formSelectionId);
  if (character === undefined) return null;
  return {
    id: LEGACY_START_DIALOG_ID,
    intent: { kind: 'select_start_character', characterId: character.characterId },
    title: `${uiIntentLabel('select_start_character')}：${character.label}`,
    costText: `选择“${character.label}”作为起点人物；确认后起点窗口立即关闭，本局由该人物开始。`,
    action: actionDtoOf(win.selectAction),
    characterLabel: character.label,
  };
}

export function validateLegacyManageLabel(
  raw: string,
): { readonly ok: true; readonly label: string } | { readonly ok: false; readonly error: string } {
  if (typeof raw !== 'string') {
    return { ok: false, error: `名称长度需为 1–${LEGACY_MANAGE_LABEL_MAX_LENGTH} 个字符。` };
  }
  const label = raw.trim();
  if (label.length < 1 || label.length > LEGACY_MANAGE_LABEL_MAX_LENGTH) {
    return {
      ok: false,
      error: `名称长度需为 1–${LEGACY_MANAGE_LABEL_MAX_LENGTH} 个字符（当前去除首尾空格后 ${label.length} 个）。`,
    };
  }
  return { ok: true, label };
}

function snapshotOfView(view: LegacyView, snapshotId: string): LegacySnapshotView | null {
  return view.snapshots.snapshots.find((entry) => entry.snapshotId === snapshotId) ?? null;
}

function branchOfView(view: LegacyView, branchId: string): LegacyBranchView | null {
  return view.branches.branches.find((entry) => entry.branchId === branchId) ?? null;
}

export function buildSnapshotCreateRequest(
  view: LegacyView,
  rawLabel: string,
): LegacyBuildResult<LegacyManageRequest> {
  if (!view.snapshots.createAction.enabled) {
    return { ok: false, field: 'action', error: view.snapshots.createAction.reasonText ?? MSG_NO_ACTION_REASON };
  }
  const checked = validateLegacyManageLabel(rawLabel);
  if (!checked.ok) return { ok: false, field: 'snapshotLabel', error: checked.error };
  const used = view.snapshots.used;
  const max = view.snapshots.max;
  return {
    ok: true,
    request: {
      id: LEGACY_SNAPSHOT_CREATE_DIALOG_ID,
      op: { kind: 'snapshot.create', label: checked.label },
      title: `创建快照：${checked.label}`,
      description: `将在当前分支「${view.snapshots.branchLabel}」创建快照“${checked.label}”（该分支已用 ${used} / ${max} 个快照）。创建快照不会改写分支进度。`,
      confirmLabel: '确认创建快照',
    },
  };
}

export function buildSnapshotDeleteRequest(
  view: LegacyView,
  snapshotId: string,
): LegacyBuildResult<LegacyManageRequest> {
  const snapshot = snapshotOfView(view, snapshotId);
  if (snapshot === null) {
    return { ok: false, field: 'action', error: '该快照已不在当前列表中，请重新读取后再试。' };
  }
  if (!snapshot.deleteAction.enabled) {
    return { ok: false, field: 'action', error: snapshot.deleteAction.reasonText ?? MSG_NO_ACTION_REASON };
  }
  return {
    ok: true,
    request: {
      id: LEGACY_SNAPSHOT_DELETE_DIALOG_ID,
      op: { kind: 'snapshot.delete', snapshotId: snapshot.snapshotId },
      title: `删除快照：${snapshot.label}`,
      description: `将永久删除快照“${snapshot.label}”${snapshot.createdMonthText === null ? '' : `（${snapshot.createdMonthText}）`}。删除后无法从该快照恢复或开新分支；当前分支、其它快照与世界进度不受影响。此操作不可撤销。`,
      confirmLabel: '确认删除快照',
    },
  };
}

export function buildSnapshotRestoreDialog(
  view: LegacyView,
  snapshotId: string,
): LegacyBuildResult<LegacyRestoreDialogSpec> {
  const snapshot = snapshotOfView(view, snapshotId);
  if (snapshot === null) {
    return { ok: false, field: 'action', error: '该快照已不在当前列表中，请重新读取后再试。' };
  }
  if (!snapshot.restoreAction.enabled) {
    return { ok: false, field: 'action', error: snapshot.restoreAction.reasonText ?? MSG_NO_ACTION_REASON };
  }
  return {
    ok: true,
    request: {
      id: LEGACY_SNAPSHOT_RESTORE_DIALOG_ID,
      snapshotId: snapshot.snapshotId,
      title: `恢复快照：${snapshot.label}`,
      description: `恢复快照“${snapshot.label}”会以其内容创建一个新分支并切换到该分支；源分支保持不变、不会被覆盖（D43）。当前分支：${view.branches.currentBranchLabel}；分支已用 ${view.branches.used} / ${view.branches.max} 个。`,
      confirmLabel: '确认恢复并开新分支',
    },
  };
}

export function buildSnapshotRestoreRequest(
  view: LegacyView,
  snapshotId: string,
  rawLabel: string,
): LegacyBuildResult<LegacyManageRequest> {
  const snapshot = snapshotOfView(view, snapshotId);
  if (snapshot === null) {
    return { ok: false, field: 'action', error: '该快照已不在当前列表中，请重新读取后再试。' };
  }
  if (!snapshot.restoreAction.enabled) {
    return { ok: false, field: 'action', error: snapshot.restoreAction.reasonText ?? MSG_NO_ACTION_REASON };
  }
  const checked = validateLegacyManageLabel(rawLabel);
  if (!checked.ok) return { ok: false, field: 'restoreLabel', error: checked.error };
  return {
    ok: true,
    request: {
      id: LEGACY_SNAPSHOT_RESTORE_DIALOG_ID,
      op: { kind: 'snapshot.restore', snapshotId: snapshot.snapshotId, label: checked.label },
      title: `恢复快照：${snapshot.label}`,
      description: `恢复快照“${snapshot.label}”会以其内容创建一个新分支“${checked.label}”并切换到该分支；源分支保持不变、不会被覆盖（D43）。分支已用 ${view.branches.used} / ${view.branches.max} 个。`,
      confirmLabel: '确认恢复并开新分支',
    },
  };
}

export function buildBranchCreateRequest(
  view: LegacyView,
  rawLabel: string,
  sourceValue: string,
): LegacyBuildResult<LegacyManageRequest> {
  if (!view.branches.createAction.enabled) {
    return { ok: false, field: 'action', error: view.branches.createAction.reasonText ?? MSG_NO_ACTION_REASON };
  }
  const checked = validateLegacyManageLabel(rawLabel);
  if (!checked.ok) return { ok: false, field: 'branchLabel', error: checked.error };
  const source = view.branches.createSourceOptions.find((option) => option.value === sourceValue);
  if (source === undefined) return { ok: false, field: 'branchSource', error: MSG_NO_SOURCE_SELECTION };
  const from: BranchCreateSource = source.value === 'head'
    ? { kind: 'head' }
    : { kind: 'snapshot', snapshotId: source.value };
  const sourceText = source.value === 'head'
    ? `当前分支“${view.branches.currentBranchLabel}”的最新进度`
    : `快照“${source.label}”`;
  return {
    ok: true,
    request: {
      id: LEGACY_BRANCH_CREATE_DIALOG_ID,
      op: { kind: 'branch.create', label: checked.label, from },
      title: `创建分支：${checked.label}`,
      description: `将以${sourceText}创建新分支“${checked.label}”。创建后不会自动切换分支；可在分支列表中打开。将用 ${view.branches.used + 1} / ${view.branches.max} 个分支。`,
      confirmLabel: '确认创建分支',
    },
  };
}

export function buildBranchRenameRequest(
  view: LegacyView,
  branchId: string,
  rawLabel: string,
): LegacyBuildResult<LegacyManageRequest> {
  if (!view.branches.renameAction.enabled) {
    return { ok: false, field: 'action', error: view.branches.renameAction.reasonText ?? MSG_NO_ACTION_REASON };
  }
  if (branchId === '') return { ok: false, field: 'renameBranchId', error: MSG_NO_RENAME_SELECTION };
  const branch = branchOfView(view, branchId);
  if (branch === null) {
    return { ok: false, field: 'renameBranchId', error: '所选分支已不在当前列表中，请重新读取后再试。' };
  }
  const checked = validateLegacyManageLabel(rawLabel);
  if (!checked.ok) return { ok: false, field: 'renameLabel', error: checked.error };
  if (checked.label === branch.label) {
    return { ok: false, field: 'renameLabel', error: MSG_SAME_BRANCH_LABEL };
  }
  return {
    ok: true,
    request: {
      id: LEGACY_BRANCH_RENAME_DIALOG_ID,
      op: { kind: 'branch.rename', branchId: branch.branchId, label: checked.label },
      title: `重命名分支：${branch.label} → ${checked.label}`,
      description: `将把分支“${branch.label}”改名为“${checked.label}”；分支进度、快照与其它分支不受影响。`,
      confirmLabel: '确认改名',
    },
  };
}

export function buildBranchDeleteRequest(
  view: LegacyView,
  branchId: string,
): LegacyBuildResult<LegacyManageRequest> {
  const branch = branchOfView(view, branchId);
  if (branch === null) {
    return { ok: false, field: 'action', error: '该分支已不在当前列表中，请重新读取后再试。' };
  }
  if (!branch.deleteAction.enabled) {
    return { ok: false, field: 'action', error: branch.deleteAction.reasonText ?? MSG_NO_ACTION_REASON };
  }
  return {
    ok: true,
    request: {
      id: LEGACY_BRANCH_DELETE_DIALOG_ID,
      op: { kind: 'branch.delete', branchId: branch.branchId },
      title: `删除分支：${branch.label}`,
      description: `将永久删除分支“${branch.label}”及其全部进度、检查点与它的快照，无法恢复。主线分支、仍有子分支的分支与当前正在打开的分支不能删除。此操作不可撤销。`,
      confirmLabel: '确认删除分支',
    },
  };
}

export function buildBranchOpenRequest(
  view: LegacyView,
  branchId: string,
): LegacyBuildResult<LegacyManageRequest> {
  const branch = branchOfView(view, branchId);
  if (branch === null) {
    return { ok: false, field: 'action', error: '该分支已不在当前列表中，请重新读取后再试。' };
  }
  if (!branch.openAction.enabled) {
    return { ok: false, field: 'action', error: branch.openAction.reasonText ?? MSG_NO_ACTION_REASON };
  }
  return {
    ok: true,
    request: {
      id: LEGACY_BRANCH_OPEN_DIALOG_ID,
      op: { kind: 'branch.open', branchId: branch.branchId },
      title: `打开分支：${branch.label}`,
      description: `将切换当前分支到“${branch.label}”。切换会更新会话作用域与目录登记；当前分支保持不变，不会被改写。`,
      confirmLabel: '确认打开分支',
    },
  };
}

export function legacyManageResultView(op: ManageOp, outcome: ManageOutcome): LegacyManageResultView {
  switch (op.kind) {
    case 'snapshot.create':
      return { title: '已创建快照', summaryText: `快照“${outcome.label ?? '未命名'}”已创建。` };
    case 'snapshot.delete':
      return { title: '已删除快照', summaryText: '快照已删除。' };
    case 'snapshot.restore':
      return {
        title: '已恢复快照并开新分支',
        summaryText: `已在新分支“${outcome.label ?? '新分支'}”打开该快照；源分支未改写。`,
      };
    case 'branch.create':
      return { title: '已创建分支', summaryText: `分支“${outcome.label ?? '新分支'}”已创建。` };
    case 'branch.rename':
      return { title: '已重命名分支', summaryText: `分支现已改名为“${outcome.label ?? '新名称'}”。` };
    case 'branch.delete':
      return { title: '已删除分支', summaryText: '分支及其进度、快照已删除。' };
    case 'branch.open':
      return { title: '已切换分支', summaryText: `已打开分支“${outcome.label ?? '所选分支'}”。` };
    default:
      return { title: '管理操作完成', summaryText: `管理操作（${op.kind}）已完成。` };
  }
}

/* ------------------------------------------------------------------------- */
/* Preact wrapper                                                            */
/* ------------------------------------------------------------------------- */

interface ControlButtonProps {
  readonly id: string;
  readonly variant?: 'primary' | 'secondary' | 'quiet' | 'danger';
  readonly control?: string;
  readonly action: LegacyActionView;
  readonly label: string;
  readonly onClick: () => void;
}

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

type LegacyDialogSpec =
  | { readonly kind: 'manage'; readonly request: LegacyManageRequest }
  | { readonly kind: 'restore'; readonly spec: LegacyRestoreDialogSpec };

interface LegacyManageDialogState {
  readonly spec: LegacyDialogSpec;
  readonly labelDraft: string;
  readonly labelError: string | null;
  readonly phase: 'idle' | 'submitting' | 'failed';
  readonly failure: LegacyReadErrorView | null;
}

interface LegacyFormErrors {
  readonly snapshotLabel: string | null;
  readonly branchLabel: string | null;
  readonly branchSource: string | null;
  readonly renameBranchId: string | null;
  readonly renameLabel: string | null;
}

const EMPTY_FORM_ERRORS: LegacyFormErrors = {
  snapshotLabel: null,
  branchLabel: null,
  branchSource: null,
  renameBranchId: null,
  renameLabel: null,
};

export default function LegacyPage({ snapshot, actions }: PageProps): ComponentChildren {
  const [controls, setControls] = useState<LegacyControls>(() => defaultLegacyControls());
  const [readState, setReadState] = useState<LegacyReadState>(() => initialLegacyReadState());
  const [retryTick, setRetryTick] = useState(0);
  const [errors, setErrors] = useState<LegacyFormErrors>(() => EMPTY_FORM_ERRORS);
  const [buildError, setBuildError] = useState<string | null>(null);
  const [startDialog, setStartDialog] = useState<LegacyIntentRequest | null>(null);
  const [manageDialog, setManageDialog] = useState<LegacyManageDialogState | null>(null);
  const [manageResult, setManageResult] = useState<LegacyManageResultView | null>(null);
  const [intentResult, setIntentResult] = useState<{ readonly title: string; readonly events: readonly NarrativeEventDto[] } | null>(null);
  const [newWorldConfirmOpen, setNewWorldConfirmOpen] = useState(false);
  const requestSeq = useRef(0);

  const session = snapshot.session;
  const query = legacyQuery(snapshot, controls);
  const currentQueryKey = query === null ? null : legacyQueryKey(snapshot, query);
  const revision = session.kind === 'none' ? 0 : session.revision;

  useEffect(() => {
    if (query === null || currentQueryKey === null) return;
    const requestId = ++requestSeq.current;
    setReadState((current) => beginLegacyRead(current, { queryKey: currentQueryKey, requestId }));
    let active = true;
    void actions.readDomain(query).then((result) => {
      if (!active) return;
      setReadState((current) => acceptLegacyRead(current, { requestId, queryKey: currentQueryKey, result }));
    });
    return () => {
      active = false;
    };
  }, [currentQueryKey, revision, actions, retryTick]);

  const sameQuery = currentQueryKey !== null && readState.queryKey === currentQueryKey;
  const dtoForView = sameQuery ? readState.dto : null;
  const view = legacyView(snapshot, dtoForView, controls);
  const loading = currentQueryKey !== null && (!sameQuery || (readState.phase === 'loading' && dtoForView === null));
  const refreshing = sameQuery && readState.phase === 'loading' && dtoForView !== null;
  const readError = sameQuery ? readState.error : null;
  const stale = sameQuery && readState.stale && dtoForView !== null;
  const readOnlyGuide = view.readOnly;

  const retry = (): void => {
    setRetryTick((tick) => tick + 1);
  };
  const updateControls = (next: LegacyControls): void => {
    setControls(next);
    setErrors(EMPTY_FORM_ERRORS);
    setBuildError(null);
  };

  const openManaged = (result: LegacyBuildResult<LegacyManageRequest>, onDone: () => void): void => {
    if (!result.ok) {
      if (result.field === 'snapshotLabel') setErrors({ ...EMPTY_FORM_ERRORS, snapshotLabel: result.error });
      else if (result.field === 'branchLabel') setErrors({ ...EMPTY_FORM_ERRORS, branchLabel: result.error });
      else if (result.field === 'branchSource') setErrors({ ...EMPTY_FORM_ERRORS, branchSource: result.error });
      else if (result.field === 'renameBranchId') setErrors({ ...EMPTY_FORM_ERRORS, renameBranchId: result.error });
      else if (result.field === 'renameLabel') setErrors({ ...EMPTY_FORM_ERRORS, renameLabel: result.error });
      else setBuildError(result.error);
      return;
    }
    setBuildError(null);
    setErrors(EMPTY_FORM_ERRORS);
    onDone();
    setManageDialog({ spec: { kind: 'manage', request: result.request }, labelDraft: '', labelError: null, phase: 'idle', failure: null });
  };

  const submitStart = (): void => {
    const request = buildSelectStartRequest(view);
    if (request === null) return;
    setStartDialog(request);
  };
  const submitSnapshotCreate = (): void => {
    openManaged(buildSnapshotCreateRequest(view, controls.snapshotLabel), () => undefined);
  };
  const openSnapshotDelete = (snapshotId: string): void => {
    openManaged(buildSnapshotDeleteRequest(view, snapshotId), () => undefined);
  };
  const openSnapshotRestore = (snapshotId: string): void => {
    const built = buildSnapshotRestoreDialog(view, snapshotId);
    if (!built.ok) {
      setBuildError(built.error);
      return;
    }
    setBuildError(null);
    setErrors(EMPTY_FORM_ERRORS);
    setManageDialog({ spec: { kind: 'restore', spec: built.request }, labelDraft: '', labelError: null, phase: 'idle', failure: null });
  };
  const submitBranchCreate = (): void => {
    openManaged(buildBranchCreateRequest(view, controls.branchLabel, view.branches.createSource), () => undefined);
  };
  const submitBranchRename = (): void => {
    openManaged(buildBranchRenameRequest(view, view.branches.renameBranchId, controls.renameLabel), () => undefined);
  };
  const openBranchDelete = (branchId: string): void => {
    openManaged(buildBranchDeleteRequest(view, branchId), () => undefined);
  };
  const openBranchOpen = (branchId: string): void => {
    openManaged(buildBranchOpenRequest(view, branchId), () => undefined);
  };

  const clearFormAfter = (kind: ManageOp['kind']): void => {
    if (kind === 'snapshot.create') updateControls(setLegacySnapshotLabel(controls, ''));
    else if (kind === 'branch.create') {
      updateControls({ ...setLegacyBranchLabel(controls, ''), branchSource: 'head' });
    } else if (kind === 'branch.rename') {
      updateControls({ ...selectLegacyRenameBranch(controls, ''), renameLabel: '' });
    }
  };

  const confirmManage = async (): Promise<void> => {
    if (manageDialog === null || manageDialog.phase === 'submitting') return;
    let op: ManageOp;
    if (manageDialog.spec.kind === 'restore') {
      const built = buildSnapshotRestoreRequest(view, manageDialog.spec.spec.snapshotId, manageDialog.labelDraft);
      if (!built.ok) {
        setManageDialog({
          ...manageDialog,
          labelError: built.field === 'restoreLabel' ? built.error : null,
          failure: built.field === 'restoreLabel'
            ? null
            : { code: 'FORM_INVALID', dataStatus: 'unchanged', message: built.error, nextStep: '未执行任何操作。' },
        });
        return;
      }
      op = built.request.op;
    } else {
      op = manageDialog.spec.request.op;
    }
    setManageDialog({ ...manageDialog, phase: 'submitting', labelError: null, failure: null });
    const result = await actions.manage(op);
    if (!result.ok) {
      setManageDialog((current) => current === null
        ? null
        : {
          ...current,
          phase: 'failed',
          failure: {
            code: result.code,
            dataStatus: result.dataStatus,
            message: result.message,
            nextStep: result.nextStep,
          },
        });
      return;
    }
    setManageResult(legacyManageResultView(op, result.value));
    setManageDialog(null);
    clearFormAfter(op.kind);
    setRetryTick((tick) => tick + 1);
  };

  const dialogTitle = manageDialog === null
    ? ''
    : (manageDialog.spec.kind === 'restore' ? manageDialog.spec.spec.title : manageDialog.spec.request.title);
  const dialogDescription = manageDialog === null
    ? ''
    : (manageDialog.spec.kind === 'restore' ? manageDialog.spec.spec.description : manageDialog.spec.request.description);
  const dialogConfirmLabel = manageDialog === null
    ? ''
    : (manageDialog.spec.kind === 'restore' ? manageDialog.spec.spec.confirmLabel : manageDialog.spec.request.confirmLabel);
  const dialogId = manageDialog === null
    ? 'legacy-manage-dialog'
    : (manageDialog.spec.kind === 'restore' ? manageDialog.spec.spec.id : manageDialog.spec.request.id);

  return (
    <div class="ui-legacy-page">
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

      {readOnlyGuide !== null ? (
        <Card title={`传承与历史（${readOnlyGuide.title}）`} class="ui-legacy-readonly">
          <p role="note">{readOnlyGuide.reason}</p>
          <ControlButton
            id="legacy-new-world-open"
            variant="secondary"
            action={enabledAction('open_new_world')}
            label={readOnlyGuide.openLabel}
            onClick={() => setNewWorldConfirmOpen(true)}
          />
        </Card>
      ) : null}

      {view.scopeRejected || view.invalidDto !== null ? (
        <ErrorPanel
          title="传承与历史无法显示"
          message={view.scopeRejected ? '传承数据与当前世界不一致，已拒绝显示。' : (view.invalidDto ?? '传承参数无效。')}
          dataStatus="未改动任何数据。"
          nextStep="请重试读取；若仍不一致，请重新打开存档。"
          code={view.scopeRejected ? 'LEGACY_SCOPE_MISMATCH' : 'LEGACY_INVALID_DTO'}
          actions={<Button variant="secondary" onClick={retry}>重试</Button>}
        />
      ) : null}

      {readError !== null ? (
        <ErrorPanel
          title="读取传承与历史失败"
          message={readError.message}
          dataStatus={dataStatusText(readError.dataStatus)}
          nextStep={readError.nextStep}
          code={readError.code}
          actions={<Button variant="secondary" onClick={retry}>重试</Button>}
        />
      ) : null}

      {stale ? (
        <p class="ui-legacy-stale" role="status">
          以下为上一次成功读取的传承与历史，不是最新结果。
        </p>
      ) : null}

      {loading ? <ReadSkeleton label="正在读取传承与历史…" /> : null}
      {refreshing ? (
        <p class="ui-legacy-refreshing" role="status" aria-live="polite">
          正在刷新传承与历史…
        </p>
      ) : null}

      {buildError !== null ? (
        <p class="ui-legacy-build-error" role="alert">{buildError}</p>
      ) : null}

      {view.listState === 'empty' ? <Empty title={view.emptyTitle} description={view.emptyDescription} /> : null}

      {view.hasSession && view.listState !== 'none' ? (
        <Card title="起点窗口" class="ui-legacy-start-window">
          <p class="ui-legacy-start-status" role="status">{view.startWindow.statusText}</p>
          <dl class="ui-legacy-fields">
            <dt>起始月</dt>
            <dd>{view.startWindow.startMonthText ?? '未知'}</dd>
            <dt>当前月</dt>
            <dd>{view.startWindow.latestMonthText ?? '未知'}</dd>
            <dt>已选起点人物</dt>
            <dd>{view.startWindow.selectedLabel ?? '尚未选定'}</dd>
          </dl>
          {view.startWindow.closedReason !== null ? (
            <p class="ui-legacy-closed-reason" role="note">{view.startWindow.closedReason}</p>
          ) : null}
          {view.startWindow.characters.length === 0 ? (
            <p class="ui-legacy-hint" role="status">{view.startWindow.emptyText}</p>
          ) : (
            <fieldset class="ui-legacy-group" aria-label="起点人物">
              <legend>选择起点人物（仅在起始月开放一次）</legend>
              <ul class="ui-legacy-choice-list">
                {view.startWindow.characters.map((character) => (
                  <li key={character.characterId}>
                    <label class={character.disabled ? 'ui-legacy-choice ui-legacy-choice-disabled' : 'ui-legacy-choice'}>
                      <input
                        type="radio"
                        name="legacy-start-character"
                        value={character.characterId}
                        checked={character.selected}
                        disabled={character.disabled}
                        onChange={() => updateControls(selectLegacyStartCharacter(controls, character.characterId))}
                      />
                      {character.label}
                    </label>
                  </li>
                ))}
              </ul>
            </fieldset>
          )}
          <ControlButton
            id="legacy-start-select-submit"
            control={LEGACY_CONTROLS.startCharacter}
            action={{
              ...view.startWindow.selectAction,
              enabled: view.startWindow.submitReason === null,
              reason: view.startWindow.submitReason,
              reasonText: view.startWindow.submitReason,
            }}
            label="选择起点人物"
            onClick={submitStart}
          />
        </Card>
      ) : null}

      {view.hasSession && view.listState !== 'none' ? (
        <Card title="Legends（传奇）" class="ui-legacy-legends">
          <Tabs
            id="legacy-legends"
            label="Legends 分类"
            items={view.legends.tabs.map((tab) => ({ id: tab.kind, label: tab.label }))}
            activeId={view.legends.kind}
            onChange={(id) => updateControls(selectLegacyLegendKind(controls, id))}
          >
            {view.legends.archiveNotice !== null ? (
              <p class="ui-legacy-archive-gap" role="note">{view.legends.archiveNotice}</p>
            ) : null}
            <p class="ui-legacy-page-text" role="status">{view.legends.pageText}</p>
            {view.legends.entries.length === 0 ? (
              <p class="ui-legacy-hint" role="status">{view.legends.emptyText}</p>
            ) : (
              <ul class="ui-legacy-legend-list">
                {view.legends.entries.map((entry) => (
                  <li key={entry.entryId}>
                    <button
                      type="button"
                      class={entry.entryId === view.legends.selectedEntry?.entryId
                        ? 'ui-legacy-legend-item ui-legacy-legend-item-selected'
                        : 'ui-legacy-legend-item'}
                      aria-pressed={entry.entryId === view.legends.selectedEntry?.entryId}
                      onClick={() => updateControls(selectLegacyLegendEntry(controls, entry.entryId))}
                    >
                      <span class="ui-legacy-legend-title">{entry.title}</span>
                      <span class="ui-legacy-legend-meta">
                        {`${entry.kindLabel}${entry.monthText === null ? '' : ` · ${entry.monthText}`}`}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {view.legends.selectedEntry !== null ? (
              <div class="ui-legacy-legend-detail" role="region" aria-label="Legends 详情">
                <h3 class="ui-legacy-legend-detail-title">{view.legends.selectedEntry.title}</h3>
                <p class="ui-legacy-legend-detail-meta">
                  {`${view.legends.selectedEntry.kindLabel}${view.legends.selectedEntry.monthText === null ? '' : ` · ${view.legends.selectedEntry.monthText}`}`}
                </p>
                <p class="ui-legacy-legend-detail-body">{view.legends.selectedEntry.detail}</p>
              </div>
            ) : null}
            <div class="ui-legacy-pagination">
              <ControlButton
                id="legacy-legends-prev"
                variant="secondary"
                action={view.legends.hasPrev
                  ? enabledAction('legends.prev')
                  : disabledAction('legends.prev', view.legends.prevReason ?? '已是第一页。')}
                label="上一页"
                onClick={() => updateControls(setLegacyLegendPage(controls, view.legends.currentPage - 1))}
              />
              <ControlButton
                id="legacy-legends-next"
                variant="secondary"
                action={view.legends.hasNext
                  ? enabledAction('legends.next')
                  : disabledAction('legends.next', view.legends.nextReason ?? '已是最后一页。')}
                label="下一页"
                onClick={() => updateControls(setLegacyLegendPage(controls, view.legends.currentPage + 1))}
              />
            </div>
          </Tabs>
        </Card>
      ) : null}

      {view.hasSession && view.listState !== 'none' ? (
        <Card title="快照" class="ui-legacy-snapshots">
          <p class="ui-legacy-count" role="status">{view.snapshots.countText}</p>
          <p class="ui-legacy-hint">上限来自当前世界：每个分支最多 {view.snapshots.max > 0 ? view.snapshots.max : '—'} 个快照；恢复快照总是开一个新分支。</p>
          <div class="ui-legacy-form-row">
            <Field
              id="legacy-snapshot-label"
              label="快照名称"
              value={controls.snapshotLabel}
              onInput={(value) => updateControls(setLegacySnapshotLabel(controls, value))}
              hint={view.snapshots.labelHint}
              error={errors.snapshotLabel ?? undefined}
              disabled={!view.snapshots.createAction.enabled}
            />
            <ControlButton
              id="legacy-snapshot-create"
              control={LEGACY_CONTROLS.snapshotCreate}
              action={view.snapshots.createAction}
              label="创建快照"
              onClick={submitSnapshotCreate}
            />
          </div>
          {view.snapshots.snapshots.length === 0 ? (
            <p class="ui-legacy-hint" role="status">{view.snapshots.emptyText}</p>
          ) : (
            <ul class="ui-legacy-snapshot-list">
              {view.snapshots.snapshots.map((entry) => (
                <li key={entry.snapshotId} class="ui-card ui-legacy-snapshot-row">
                  <p class="ui-legacy-row-title">{entry.label}</p>
                  <p class="ui-legacy-row-meta">
                    {`${entry.createdMonthText ?? '创建月份未知'} · 分支：${entry.branchLabel}`}
                  </p>
                  <div class="ui-legacy-row-actions">
                    <ControlButton
                      id={`legacy-snapshot-restore-${entry.snapshotId}`}
                      variant="secondary"
                      control={LEGACY_CONTROLS.snapshotRestore}
                      action={entry.restoreAction}
                      label="恢复为新分支"
                      onClick={() => openSnapshotRestore(entry.snapshotId)}
                    />
                    <ControlButton
                      id={`legacy-snapshot-delete-${entry.snapshotId}`}
                      variant="danger"
                      control={LEGACY_CONTROLS.snapshotDelete}
                      action={entry.deleteAction}
                      label="删除快照"
                      onClick={() => openSnapshotDelete(entry.snapshotId)}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}

      {view.hasSession && view.listState !== 'none' ? (
        <Card title="分支" class="ui-legacy-branches">
          <p class="ui-legacy-count" role="status">{view.branches.countText}</p>
          <p class="ui-legacy-hint">
            {`上限来自当前世界：最多 ${view.branches.max > 0 ? view.branches.max : '—'} 个分支；主线分支与仍有子分支的分支不能删除。当前分支：${view.branches.currentBranchLabel}`}
          </p>
          {view.branches.branches.length === 0 ? (
            <p class="ui-legacy-hint" role="status">{view.branches.emptyText}</p>
          ) : (
            <ul class="ui-legacy-branch-list">
              {view.branches.branches.map((branch) => (
                <li key={branch.branchId} class="ui-card ui-legacy-branch-row">
                  <p class="ui-legacy-row-title">
                    {branch.label}
                    {branch.currentLabel === null ? '' : `（${branch.currentLabel}）`}
                  </p>
                  <p class="ui-legacy-row-meta">
                    {`${branch.roleLabel} · ${branch.compatibilityLabel} · ${branch.parentText} · ${branch.childText}`}
                  </p>
                  <div class="ui-legacy-row-actions">
                    <ControlButton
                      id={`legacy-branch-open-${branch.branchId}`}
                      variant="secondary"
                      control={LEGACY_CONTROLS.branchOpen}
                      action={branch.openAction}
                      label="打开分支"
                      onClick={() => openBranchOpen(branch.branchId)}
                    />
                    <ControlButton
                      id={`legacy-branch-delete-${branch.branchId}`}
                      variant="danger"
                      control={LEGACY_CONTROLS.branchDelete}
                      action={branch.deleteAction}
                      label="删除分支"
                      onClick={() => openBranchDelete(branch.branchId)}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}

          <div class="ui-legacy-branch-create">
            <h3 class="ui-legacy-subtitle">创建分支</h3>
            <Field
              id="legacy-branch-label"
              label="新分支名称"
              value={controls.branchLabel}
              onInput={(value) => updateControls(setLegacyBranchLabel(controls, value))}
              hint={view.branches.createLabelHint}
              error={errors.branchLabel ?? undefined}
              disabled={!view.branches.createAction.enabled}
            />
            <div class="ui-field">
              <label class="ui-field-label" for="legacy-branch-source">分支来源</label>
              <select
                id="legacy-branch-source"
                class="ui-field-input"
                value={view.branches.createSource}
                disabled={!view.branches.createAction.enabled}
                onChange={(event) => updateControls(selectLegacyBranchSource(controls, event.currentTarget.value))}
              >
                {view.branches.createSourceOptions.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
              {errors.branchSource !== null ? (
                <p class="ui-field-error" role="alert">{errors.branchSource}</p>
              ) : null}
            </div>
            <ControlButton
              id="legacy-branch-create"
              control={LEGACY_CONTROLS.branchCreate}
              action={view.branches.createAction}
              label="创建分支"
              onClick={submitBranchCreate}
            />
          </div>

          <div class="ui-legacy-branch-rename">
            <h3 class="ui-legacy-subtitle">重命名分支</h3>
            <div class="ui-field">
              <label class="ui-field-label" for="legacy-branch-rename-target">要改名的分支</label>
              <select
                id="legacy-branch-rename-target"
                class="ui-field-input"
                value={view.branches.renameBranchId}
                disabled={!view.branches.renameAction.enabled}
                onChange={(event) => updateControls(selectLegacyRenameBranch(controls, event.currentTarget.value))}
              >
                <option value="">请选择分支</option>
                {view.branches.renameBranchOptions.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
              {errors.renameBranchId !== null ? (
                <p class="ui-field-error" role="alert">{errors.renameBranchId}</p>
              ) : null}
            </div>
            <Field
              id="legacy-branch-rename-label"
              label="新的分支名称"
              value={controls.renameLabel}
              onInput={(value) => updateControls(setLegacyRenameLabel(controls, value))}
              hint={view.branches.renameLabelHint}
              error={errors.renameLabel ?? undefined}
              disabled={!view.branches.renameAction.enabled}
            />
            <ControlButton
              id="legacy-branch-rename"
              control={LEGACY_CONTROLS.branchRename}
              action={view.branches.renameAction}
              label="重命名分支"
              onClick={submitBranchRename}
            />
          </div>
        </Card>
      ) : null}

      {intentResult !== null ? (
        <Card title="行动结果" class="ui-legacy-intent-result">
          <p class="ui-legacy-result-summary" role="status">{intentResult.title}</p>
          {intentResult.events.length > 0 ? (
            <ul class="ui-legacy-result-events">
              {intentResult.events.map((event) => (
                <li key={event.eventId}>
                  <strong>{event.title}</strong>
                  {event.detail.length > 0 ? `：${event.detail}` : ''}
                </li>
              ))}
            </ul>
          ) : null}
        </Card>
      ) : null}

      {manageResult !== null ? (
        <Card title={manageResult.title} class="ui-legacy-manage-result">
          <p class="ui-legacy-result-summary" role="status">{manageResult.summaryText}</p>
        </Card>
      ) : null}

      {startDialog !== null ? (
        <IntentDialog
          id={startDialog.id}
          intent={startDialog.intent}
          title={startDialog.title}
          action={startDialog.action}
          costText={startDialog.costText}
          preflight={actions.preflight}
          execute={actions.execute}
          currentRevision={revision}
          onClose={() => setStartDialog(null)}
          onExecuted={(outcome) => {
            setIntentResult({ title: `已选定起点人物：${startDialog.characterLabel}`, events: outcome.events });
            setStartDialog(null);
            setRetryTick((tick) => tick + 1);
          }}
        />
      ) : null}

      {manageDialog !== null ? (
        <Dialog
          id={dialogId}
          open
          title={dialogTitle}
          description={dialogDescription}
          cancelLabel="取消"
          confirmLabel={manageDialog.phase === 'submitting' ? '正在…' : dialogConfirmLabel}
          busy={manageDialog.phase === 'submitting'}
          onCancel={() => {
            if (manageDialog.phase !== 'submitting') setManageDialog(null);
          }}
          onConfirm={() => {
            void confirmManage();
          }}
        >
          {manageDialog.spec.kind === 'restore' ? (
            <Field
              id="legacy-restore-label"
              label="新分支名称"
              value={manageDialog.labelDraft}
              onInput={(value) => setManageDialog((current) => current === null
                ? null
                : { ...current, labelDraft: value, labelError: null })}
              hint={RESTORE_LABEL_HINT}
              error={manageDialog.labelError ?? undefined}
              required
            />
          ) : null}
          {manageDialog.failure !== null ? (
            <p class="ui-legacy-manage-failure" role="alert">
              {manageDialog.failure.message} {manageDialog.failure.nextStep}
              {`（${dataStatusText(manageDialog.failure.dataStatus)}）`}
            </p>
          ) : null}
        </Dialog>
      ) : null}

      {readOnlyGuide !== null ? (
        <Dialog
          id={LEGACY_NEW_WORLD_DIALOG_ID}
          open={newWorldConfirmOpen}
          title={readOnlyGuide.confirmTitle}
          description={readOnlyGuide.confirmDescription}
          cancelLabel="取消"
          confirmLabel={readOnlyGuide.confirmLabel}
          onCancel={() => setNewWorldConfirmOpen(false)}
          onConfirm={() => {
            setNewWorldConfirmOpen(false);
            actions.navigate(readOnlyGuide.targetHash);
          }}
        />
      ) : null}
    </div>
  );
}
