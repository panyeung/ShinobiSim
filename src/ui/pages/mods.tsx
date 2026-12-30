/**
 * M11 mods and scenarios page (模组与场景) — design §5.3, §5.6, §6, B19/B20.
 *
 * Pure view-model plus a thin preact wrapper over the session-free `mods`
 * domain DTO. Availability and reasons come only from DTO `actions`, the DTO
 * `pinnedByWorld` flag and DTO target details (never re-derived here): a mod
 * fixed by the current world is disabled before the click with the visible
 * reason. Package validation is read-only through `readDomain({kind:'mods',
 * payload})`; install/enable/disable/remove/export reuse the existing
 * `actions.manage` operations. A new success clears the old validation error
 * (M9 QA D2); M6 sessions explain the reason and offer the start page.
 * Scenarios come from the DTO and link to the new-game page for creation.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import { uiDataStatusPhrase } from '../adapters/labels';
import { decodeStrictBase64 } from '../adapters/portable';
import type { DataStatus, PortResult, UiActions } from '../adapters/port';
import type {
  DomainActionDto,
  DomainQuery,
  ModDto,
  ModsDomainDto,
  ModValidationDto,
} from '../domains';
import type {
  ManageOp,
  ManageOutcome,
  ModExportOutcome,
  PageProps,
  UiSnapshot,
} from '../model';
import { Button } from '../parts/button';
import { Card } from '../parts/card';
import { Dialog } from '../parts/dialog';
import { Empty } from '../parts/empty';
import { ErrorPanel } from '../parts/error-panel';
import { createBrowserSaveDownloadHandler, defaultBrowserDownloadEnv } from '../main';
import type { SaveDownloadHandler } from './saves';
import './mods.css';

export const MODS_CONTROLS = Object.freeze({
  validate: 'mods.mod-validate-submit',
  install: 'mods.mod.install-submit',
  enable: 'mods.mod.enable-toggle',
  disable: 'mods.mod.disable-toggle',
  remove: 'mods.mod.remove-confirm',
  export: 'mods.mod.export-submit',
} as const);

export const MODS_REMOVE_DIALOG_ID = 'mods-remove-dialog';
export const MODS_FILE_FIELD_ID = 'mods-package-file';
export const MODS_FILE_ACCEPT = '.json,application/json';
export const MODS_RETURN_HASH = '#/menu';
export const MODS_RETURN_LABEL = '返回开始页';
export const MODS_PINNED_REASON = '被当前世界固定，不能停用或删除。';
export const MODS_FOCUS_ORDER = Object.freeze([
  'mods-package-file',
  'mods-validate-submit',
  'mods-validation',
  'mods-install-submit',
  'mods-mod-list',
  'mods-scenario-list',
] as const);

const MODE_LABELS: Readonly<Record<string, string>> = Object.freeze({
  content: '内容包',
  scenario: '场景包',
  'total-conversion': '总转换',
  standard: '标准场景',
});

const NO_SESSION_READ_REASON = '尚未读取模组信息；请先等待读取完成或重试。';
const EMPTY_TITLE = '还没有已安装的模组';
const EMPTY_DESCRIPTION = '选择模组包文件校验并安装后，会在这里列出；被世界固定时会在点击前禁用并写明原因。';
const SCENARIOS_EMPTY_TEXT = '当前没有可用场景；安装提供场景的模组包后会出现在这里。';
const DELETE_IMPACT_TEXT = '确认删除只移除本机保存的模组包，不会删除世界或存档；依赖该模组的存档世界可能无法打开，需重新安装。被当前世界固定的模组不能删除。';

function modeLabelOf(mode: string): string {
  return Object.hasOwn(MODE_LABELS, mode) ? (MODE_LABELS[mode] as string) : '未知模式';
}

/* ------------------------------------------------------------------------- */
/* Read state machine                                                        */
/* ------------------------------------------------------------------------- */

export interface ModsReadErrorView {
  readonly code: string;
  readonly dataStatus: DataStatus;
  readonly message: string;
  readonly nextStep: string;
}

export interface ModsReadState {
  readonly requestId: number;
  readonly queryKey: string;
  readonly acceptedRequestId: number;
  readonly phase: 'idle' | 'loading' | 'ready' | 'error';
  readonly dto: ModsDomainDto | null;
  readonly error: ModsReadErrorView | null;
  readonly stale: boolean;
}

export interface ModsReadBegin {
  readonly queryKey: string;
  readonly requestId: number;
}

export interface ModsReadOutcome {
  readonly requestId: number;
  readonly queryKey: string;
  readonly result: PortResult<ModsDomainDto>;
}

export function initialModsReadState(): ModsReadState {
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

export function beginModsRead(state: ModsReadState, begin: ModsReadBegin): ModsReadState {
  return { ...state, requestId: begin.requestId, queryKey: begin.queryKey, phase: 'loading' };
}

export function acceptModsRead(state: ModsReadState, outcome: ModsReadOutcome): ModsReadState {
  if (outcome.requestId !== state.requestId || outcome.queryKey !== state.queryKey) return state;
  if (!outcome.result.ok) {
    return {
      ...state,
      acceptedRequestId: outcome.requestId,
      phase: 'error',
      error: {
        code: outcome.result.code,
        dataStatus: outcome.result.dataStatus,
        message: outcome.result.message,
        nextStep: outcome.result.nextStep,
      },
      stale: state.dto !== null,
    };
  }
  return {
    ...state,
    acceptedRequestId: outcome.requestId,
    phase: 'ready',
    dto: outcome.result.value,
    error: null,
    stale: false,
  };
}

export function modsQuery(): DomainQuery<'mods'> {
  return { kind: 'mods' };
}

/** Session-free query key; changes only when the engine/scope/epoch changes (revision ignored). */
export function modsQueryKey(snapshot: UiSnapshot): string {
  const session = snapshot.session;
  if (session.kind === 'none') return 'none';
  return `${session.kind}:${session.scope.engine}:${session.scope.worldId}:${session.scope.branchId}:${session.epoch}`;
}

/* ------------------------------------------------------------------------- */
/* Local state and pure reducers                                             */
/* ------------------------------------------------------------------------- */

export interface ModsPackageSelection {
  readonly fileName: string;
  readonly base64: string;
  readonly byteLength: number;
}

export interface ModsActionFailureView {
  readonly code: string;
  readonly dataStatus: DataStatus;
  readonly dataStatusText: string;
  readonly message: string;
  readonly nextStep: string;
}

export interface ModsLocalState {
  readonly validation?: ModValidationDto | null;
  readonly validationFileName?: string | null;
  readonly validationPhase?: 'idle' | 'loading' | 'ready' | 'error';
  readonly validationError?: ModsReadErrorView | null;
  readonly validationStale?: boolean;
  readonly actionFailure?: ModsActionFailureView | null;
  readonly lastSuccessText?: string | null;
  readonly exportFileName?: string | null;
  readonly exportStatusText?: string | null;
  readonly removeTargetId?: string | null;
  readonly package?: ModsPackageSelection | null;
  readonly fileInputError?: string | null;
}

export function initialModsLocalState(): ModsLocalState {
  return {};
}

function actionFailureOf(result: Extract<PortResult<never>, { readonly ok: false }>): ModsActionFailureView {
  return {
    code: result.code,
    dataStatus: result.dataStatus,
    dataStatusText: uiDataStatusPhrase(result.dataStatus),
    message: result.message,
    nextStep: result.nextStep,
  };
}

/** Applies a read-only validation response; failures keep the old projection marked stale. */
export function applyValidationResult(
  state: ModsLocalState,
  result: PortResult<ModsDomainDto>,
): ModsLocalState {
  const hadPrevious = (state.validation !== undefined && state.validation !== null)
    || (state.validationError !== undefined && state.validationError !== null);
  if (!result.ok) {
    return {
      ...state,
      validationPhase: 'error',
      validationError: {
        code: result.code,
        dataStatus: result.dataStatus,
        message: result.message,
        nextStep: result.nextStep,
      },
      validationStale: hadPrevious,
    };
  }
  const validation = result.value.validation ?? null;
  if (validation === null) {
    return {
      ...state,
      validationPhase: 'error',
      validationError: {
        code: 'MOD_VALIDATION_MISSING',
        dataStatus: 'unchanged',
        message: '校验结果缺失：引擎未返回模组校验报告。',
        nextStep: '请重试校验；未写入任何数据。',
      },
      validationStale: hadPrevious,
    };
  }
  return {
    ...state,
    validation,
    validationPhase: 'ready',
    validationError: null,
    validationStale: false,
  };
}

function successTextOf(op: ManageOp, result: ManageOutcome, modName: string | null): string {
  const label = modName !== null && modName.trim().length > 0 ? `「${modName.trim()}」` : '';
  switch (op.kind) {
    case 'mod.install':
      return `已安装模组${label || '包'}。`;
    case 'mod.enable':
      return `已启用模组${label}。`;
    case 'mod.disable':
      return `已停用模组${label}。`;
    case 'mod.remove':
      return `已删除模组${label}。`;
    case 'mod.export': {
      const exported = result.export;
      if (exported !== null) return `已导出模组${label}（${exported.fileName}，${exported.byteLength} 字节）。`;
      return `已导出模组${label}。`;
    }
    default:
      return '操作已完成。';
  }
}

/**
 * Applies a management outcome. A new success clears the old validation result
 * and validation error (M9 QA D2); a failure keeps the old validation state and
 * surfaces the three-part failure.
 */
export function applyManageResult(
  state: ModsLocalState,
  op: ManageOp,
  result: PortResult<ManageOutcome>,
  modName: string | null = null,
): ModsLocalState {
  if (!result.ok) {
    return {
      ...state,
      actionFailure: actionFailureOf(result),
      lastSuccessText: null,
    };
  }
  const exported = op.kind === 'mod.export' ? result.value.export : null;
  return {
    ...state,
    actionFailure: null,
    lastSuccessText: successTextOf(op, result.value, modName),
    exportFileName: exported !== null ? exported.fileName : (state.exportFileName ?? null),
    validation: null,
    validationError: null,
    validationPhase: 'idle',
    validationStale: false,
  };
}

export interface ModExportDelivery {
  readonly fileName: string;
  readonly byteLength: number;
  readonly textLength: number;
  readonly delivered: boolean;
}

export function applyModExportDelivery(
  state: ModsLocalState,
  delivery: ModExportDelivery | null,
): ModsLocalState {
  if (delivery === null) return { ...state, exportStatusText: null };
  const status = delivery.delivered
    ? `已生成 ${delivery.fileName}（${delivery.byteLength} 字节），已交给浏览器下载。`
    : `已生成 ${delivery.fileName}（${delivery.byteLength} 字节）；当前入口尚未接入浏览器下载，导出文本已保留在本页。`;
  return { ...state, exportFileName: delivery.fileName, exportStatusText: status };
}

/* ------------------------------------------------------------------------- */
/* Package encoding / export handoff                                         */
/* ------------------------------------------------------------------------- */

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Pure base64 encoder for package file bytes (no DOM globals). */
export function modFileToBase64(bytes: Uint8Array): string {
  let out = '';
  const length = bytes.length;
  for (let index = 0; index < length; index += 3) {
    const first = bytes[index] ?? 0;
    const second = index + 1 < length ? (bytes[index + 1] ?? 0) : 0;
    const third = index + 2 < length ? (bytes[index + 2] ?? 0) : 0;
    const triple = (first << 16) | (second << 8) | third;
    out += BASE64_ALPHABET[(triple >> 18) & 63];
    out += BASE64_ALPHABET[(triple >> 12) & 63];
    out += index + 1 < length ? BASE64_ALPHABET[(triple >> 6) & 63] : '=';
    out += index + 2 < length ? BASE64_ALPHABET[triple & 63] : '=';
  }
  return out;
}

export function modPackageFromBytes(bytes: Uint8Array, fileName: string): ModsPackageSelection {
  return {
    fileName,
    base64: modFileToBase64(bytes),
    byteLength: bytes.byteLength,
  };
}

export function decodeModExportText(base64: string): string | null {
  const bytes = decodeStrictBase64(base64);
  if (bytes === null) return null;
  try {
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

export function deliverModExport(
  outcome: ModExportOutcome,
  handler: SaveDownloadHandler | null,
): ModExportDelivery | null {
  const text = decodeModExportText(outcome.base64);
  if (text === null) return null;
  if (handler !== null) handler(outcome.fileName, text);
  return {
    fileName: outcome.fileName,
    byteLength: outcome.byteLength,
    textLength: text.length,
    delivered: handler !== null,
  };
}

/* ------------------------------------------------------------------------- */
/* Action runners (reuse existing actions; validation is read-only)          */
/* ------------------------------------------------------------------------- */

export async function runModsValidation(
  port: Pick<UiActions, 'readDomain'>,
  base64: string,
): Promise<PortResult<ModsDomainDto>> {
  return port.readDomain({ kind: 'mods', payload: base64 });
}

export type ModInstallInput = { readonly base64: string; readonly fileName?: string };

export async function runModsInstall(
  port: Pick<UiActions, 'manage'>,
  input: ModInstallInput,
): Promise<PortResult<ManageOutcome>> {
  const op: Extract<ManageOp, { readonly kind: 'mod.install' }> = input.fileName === undefined
    ? { kind: 'mod.install', base64: input.base64 }
    : { kind: 'mod.install', base64: input.base64, fileName: input.fileName };
  return port.manage(op);
}

export async function runModsExport(
  port: Pick<UiActions, 'manage'>,
  modId: string,
): Promise<PortResult<ManageOutcome>> {
  return port.manage({ kind: 'mod.export', modId });
}

/* ------------------------------------------------------------------------- */
/* View model                                                                */
/* ------------------------------------------------------------------------- */

export interface ModsActionView {
  readonly kind: string;
  readonly enabled: boolean;
  readonly reason: string | null;
  readonly reasonText: string | null;
}

export interface ModsRowView {
  readonly modId: string;
  readonly name: string;
  readonly version: string;
  readonly enabled: boolean;
  readonly enabledText: string;
  readonly mode: string;
  readonly modeLabel: string;
  readonly pinnedByWorld: boolean;
  readonly pinBadge: string | null;
  readonly pinReason: string | null;
  readonly dependenciesText: string;
  readonly conflictsText: string;
  readonly rawDependencies: readonly string[];
  readonly rawConflicts: readonly string[];
  readonly enableAction: ModsActionView;
  readonly disableAction: ModsActionView;
  readonly removeAction: ModsActionView;
  readonly exportAction: ModsActionView;
}

export interface ModsScenarioRowView {
  readonly scenarioId: string;
  readonly label: string;
  readonly modIds: readonly string[];
  readonly modsText: string;
  readonly ready: boolean;
  readonly reason: string | null;
  readonly reasonText: string | null;
  readonly supportsHistorical: boolean;
  readonly historicalNote: string | null;
  readonly createEnabled: boolean;
  readonly createDisabledReason: string | null;
  readonly createLabel: string;
  readonly targetHash: string;
}

export interface ModsValidationView {
  readonly ok: boolean;
  readonly code: string | null;
  readonly lines: readonly string[];
  readonly packageHash: string | null;
  readonly contentHash: string | null;
  readonly statusText: string;
}

export interface ModsFileFieldView {
  readonly id: string;
  readonly label: string;
  readonly accept: string;
  readonly hint: string;
  readonly fileName: string | null;
  readonly byteLengthText: string | null;
  readonly hasPackage: boolean;
  readonly error: string | null;
}

export interface ModsRemoveConfirmView {
  readonly open: boolean;
  readonly modId: string;
  readonly modName: string;
  readonly title: string;
  readonly impactText: string;
  readonly confirmLabel: string;
  readonly cancelLabel: string;
  readonly focusTarget: 'cancel';
  readonly confirmDisabledReason: string | null;
}

export interface ModsView {
  readonly hasSession: boolean;
  readonly sessionEngine: string | null;
  readonly m6Session: boolean;
  readonly modManagementAllowed: boolean;
  readonly modManagementReason: string | null;
  readonly returnToMenuHash: string;
  readonly returnToMenuLabel: string;
  readonly listState: 'none' | 'empty' | 'ready';
  readonly emptyTitle: string;
  readonly emptyDescription: string;
  readonly rows: readonly ModsRowView[];
  readonly scenarios: readonly ModsScenarioRowView[];
  readonly scenariosState: 'none' | 'empty' | 'ready';
  readonly scenariosEmptyText: string;
  readonly validation: ModsValidationView | null;
  readonly validationError: ModsReadErrorView | null;
  readonly validationPending: boolean;
  readonly validationStale: boolean;
  readonly validationFileName: string | null;
  readonly fileField: ModsFileFieldView;
  readonly validateAction: ModsActionView;
  readonly installAction: ModsActionView;
  readonly operationRunning: boolean;
  readonly operationLabel: string | null;
  readonly writeGateReason: string | null;
  readonly actionFailure: ModsActionFailureView | null;
  readonly lastSuccessText: string | null;
  readonly exportStatusText: string | null;
  readonly exportFileName: string | null;
  readonly removeConfirm: ModsRemoveConfirmView | null;
  readonly focusOrder: readonly string[];
  readonly controls: typeof MODS_CONTROLS;
}

function actionOf(actions: readonly DomainActionDto[], kind: string): DomainActionDto | null {
  return actions.find((entry) => entry.kind === kind) ?? null;
}

function disabledReasonOf(
  base: DomainActionDto | null,
  fallback: string,
): string | null {
  if (base === null) return fallback;
  if (base.enabled) return null;
  return base.reason !== null && base.reason.length > 0 ? base.reason : fallback;
}

export function modsView(
  snapshot: UiSnapshot,
  dto: ModsDomainDto | null,
  local: ModsLocalState = {},
): ModsView {
  const session = snapshot.session;
  const hasSession = session.kind !== 'none';
  const sessionEngine = dto?.sessionEngine ?? (hasSession ? session.scope.engine : null);
  const m6Session = (hasSession && session.kind === 'm6') || sessionEngine === 'm6';
  const operation = snapshot.operation;
  const operationRunning = operation.status === 'running';
  const operationLabel = operationRunning ? operation.label : null;
  const writeGateReason = operationRunning ? `正在${operation.label}，请稍候。` : null;

  const allowed = dto?.modManagementAllowed === true;
  const managementReason = allowed
    ? null
    : (dto?.modManagementReason ?? (dto === null ? NO_SESSION_READ_REASON : '当前会话不支持模组管理；请返回开始页。'));

  const mods = dto?.mods ?? [];
  const scenariosDto = dto?.scenarios ?? [];
  const actions = dto?.actions ?? [];
  const targetById = new Map((dto?.targets ?? []).map((target) => [target.id, target]));
  const nameById = new Map(mods.map((mod) => [mod.modId, mod.name]));
  const packageSelection = local.package ?? null;
  const hasPackage = packageSelection !== null && packageSelection.base64.length > 0;

  const dependencyText = (ids: readonly string[]): string => {
    if (ids.length === 0) return '无';
    return ids.map((id) => nameById.get(id) ?? '未安装的模组').join('、');
  };

  const rows: ModsRowView[] = mods.map((mod: ModDto): ModsRowView => {
    const target = targetById.get(mod.modId);
    const pinReason = mod.pinnedByWorld
      ? (target?.detail !== undefined && target.detail.length > 0 ? target.detail : MODS_PINNED_REASON)
      : null;
    const targetReason = mod.pinnedByWorld ? (pinReason ?? MODS_PINNED_REASON) : null;
    const enableBase = actionOf(actions, 'mod.enable');
    const disableBase = actionOf(actions, 'mod.disable');
    const removeBase = actionOf(actions, 'mod.remove');
    const exportBase = actionOf(actions, 'mod.export');

    const enableReason = mod.enabled
      ? '该模组已启用。'
      : (managementReason ?? writeGateReason ?? disabledReasonOf(enableBase, '当前不可用。'));
    const enableEnabled = !mod.enabled && allowed && !operationRunning && enableBase?.enabled === true;

    const disableReason = !mod.enabled
      ? '该模组已停用。'
      : (managementReason ?? writeGateReason ?? targetReason ?? disabledReasonOf(disableBase, '当前不可用。'));
    const disableEnabled = mod.enabled && allowed && !operationRunning && !mod.pinnedByWorld && disableBase?.enabled === true;

    const removeReason = managementReason ?? writeGateReason ?? targetReason ?? disabledReasonOf(removeBase, '当前不可用。');
    const removeEnabled = allowed && !operationRunning && !mod.pinnedByWorld && removeBase?.enabled === true;

    const exportReason = managementReason ?? writeGateReason ?? disabledReasonOf(exportBase, '当前不可用。');
    const exportEnabled = allowed && !operationRunning && exportBase?.enabled === true;

    return {
      modId: mod.modId,
      name: mod.name,
      version: mod.version,
      enabled: mod.enabled,
      enabledText: mod.enabled ? '已启用' : '已停用',
      mode: mod.mode,
      modeLabel: modeLabelOf(mod.mode),
      pinnedByWorld: mod.pinnedByWorld,
      pinBadge: mod.pinnedByWorld ? '被当前世界固定' : null,
      pinReason: mod.pinnedByWorld ? targetReason : null,
      dependenciesText: dependencyText(mod.dependencies),
      conflictsText: dependencyText(mod.conflicts),
      rawDependencies: [...mod.dependencies],
      rawConflicts: [...mod.conflicts],
      enableAction: {
        kind: 'mod.enable',
        enabled: enableEnabled,
        reason: enableEnabled ? null : enableReason,
        reasonText: enableEnabled ? null : enableReason,
      },
      disableAction: {
        kind: 'mod.disable',
        enabled: disableEnabled,
        reason: disableEnabled ? null : disableReason,
        reasonText: disableEnabled ? null : disableReason,
      },
      removeAction: {
        kind: 'mod.remove',
        enabled: removeEnabled,
        reason: removeEnabled ? null : removeReason,
        reasonText: removeEnabled ? null : removeReason,
      },
      exportAction: {
        kind: 'mod.export',
        enabled: exportEnabled,
        reason: exportEnabled ? null : exportReason,
        reasonText: exportEnabled ? null : exportReason,
      },
    };
  });

  const scenarios: ModsScenarioRowView[] = scenariosDto.map((scenario): ModsScenarioRowView => {
    const reasonText = scenario.modClosureReady
      ? null
      : (scenario.reason !== null && scenario.reason.length > 0 ? scenario.reason : '该场景的模组依赖尚未就绪。');
    const closureLabels = scenario.modIds.length === 0
      ? '无'
      : scenario.modIds.map((id) => nameById.get(id) ?? '未安装的模组').join('、');
    const modsText = scenario.modClosureReady || reasonText === null
      ? closureLabels
      : `${closureLabels}（${reasonText}）`;
    const createDisabledReason = managementReason
      ?? writeGateReason
      ?? (scenario.modClosureReady ? null : (reasonText ?? '该场景的模组依赖尚未就绪。'));
    return {
      scenarioId: scenario.scenarioId,
      label: scenario.label,
      modIds: [...scenario.modIds],
      modsText,
      ready: scenario.modClosureReady,
      reason: scenario.reason,
      reasonText,
      supportsHistorical: scenario.supportsHistorical,
      historicalNote: scenario.supportsHistorical ? null : '该场景不支持历史起点。',
      createEnabled: createDisabledReason === null,
      createDisabledReason,
      createLabel: '以此场景新建世界',
      targetHash: '#/new',
    };
  });

  const rawValidation = local.validation !== undefined
    ? local.validation
    : (dto?.validation ?? null);
  const validation: ModsValidationView | null = rawValidation === null
    ? null
    : {
        ok: rawValidation.ok,
        code: rawValidation.code,
        lines: [...rawValidation.lines],
        packageHash: rawValidation.packageHash,
        contentHash: rawValidation.contentHash,
        statusText: rawValidation.ok ? '校验通过' : '校验未通过',
      };

  const fileField: ModsFileFieldView = {
    id: MODS_FILE_FIELD_ID,
    label: '选择模组包文件（.shinobi-mod.json）',
    accept: MODS_FILE_ACCEPT,
    hint: '先选择模组包文件，再点「校验模组包」查看只读校验报告，或直接「导入模组包」安装。',
    fileName: packageSelection?.fileName ?? null,
    byteLengthText: packageSelection !== null ? `${packageSelection.byteLength} 字节` : null,
    hasPackage,
    error: local.fileInputError ?? null,
  };

  const validateReason = managementReason ?? writeGateReason ?? (!hasPackage ? '请先选择模组包文件。' : null);
  const validateEnabled = managementReason === null && writeGateReason === null && hasPackage;
  const validateAction: ModsActionView = {
    kind: 'mod.validate',
    enabled: validateEnabled,
    reason: validateEnabled ? null : validateReason,
    reasonText: validateEnabled ? null : validateReason,
  };

  const installBase = actionOf(actions, 'mod.install');
  const installReason = managementReason
    ?? writeGateReason
    ?? (!hasPackage ? '请先选择模组包文件。' : disabledReasonOf(installBase, '当前不可用。'));
  const installEnabled = managementReason === null
    && writeGateReason === null
    && hasPackage
    && installBase?.enabled === true;
  const installAction: ModsActionView = {
    kind: 'mod.install',
    enabled: installEnabled,
    reason: installEnabled ? null : installReason,
    reasonText: installEnabled ? null : installReason,
  };

  const listState: ModsView['listState'] = dto === null ? 'none' : (mods.length === 0 ? 'empty' : 'ready');
  const scenariosState: ModsView['scenariosState'] = dto === null
    ? 'none'
    : (scenarios.length === 0 ? 'empty' : 'ready');

  const removeTargetId = local.removeTargetId ?? null;
  const targetRow = removeTargetId === null ? undefined : rows.find((row) => row.modId === removeTargetId);
  const removeConfirm: ModsRemoveConfirmView | null = targetRow === undefined
    ? null
    : {
        open: true,
        modId: targetRow.modId,
        modName: targetRow.name,
        title: `删除模组「${targetRow.name}」？`,
        impactText: DELETE_IMPACT_TEXT,
        confirmLabel: '确认删除',
        cancelLabel: '取消',
        focusTarget: 'cancel',
        confirmDisabledReason: writeGateReason
          ?? (targetRow.removeAction.enabled ? null : (targetRow.removeAction.reasonText ?? '当前不能删除该模组。')),
      };

  return {
    hasSession,
    sessionEngine,
    m6Session,
    modManagementAllowed: allowed,
    modManagementReason: managementReason,
    returnToMenuHash: MODS_RETURN_HASH,
    returnToMenuLabel: MODS_RETURN_LABEL,
    listState,
    emptyTitle: EMPTY_TITLE,
    emptyDescription: EMPTY_DESCRIPTION,
    rows,
    scenarios,
    scenariosState,
    scenariosEmptyText: SCENARIOS_EMPTY_TEXT,
    validation,
    validationError: local.validationError ?? null,
    validationPending: local.validationPhase === 'loading',
    validationStale: local.validationStale === true,
    validationFileName: local.validationFileName ?? packageSelection?.fileName ?? null,
    fileField,
    validateAction,
    installAction,
    operationRunning,
    operationLabel,
    writeGateReason,
    actionFailure: local.actionFailure ?? null,
    lastSuccessText: local.lastSuccessText ?? null,
    exportStatusText: local.exportStatusText ?? null,
    exportFileName: local.exportFileName ?? null,
    removeConfirm,
    focusOrder: MODS_FOCUS_ORDER,
    controls: MODS_CONTROLS,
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
        <span class="ui-skeleton-line ui-skeleton-short" />
      </div>
    </div>
  );
}

interface ControlButtonProps {
  readonly id: string;
  readonly variant?: 'primary' | 'secondary' | 'quiet' | 'danger';
  readonly reason: string | null;
  readonly control?: string;
  readonly busy?: boolean;
  readonly busyLabel?: string;
  readonly onClick?: () => void;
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

/** 模组与场景 page: validate/install/enable/disable/remove/export and scenarios. */
export default function ModsPage({ snapshot, actions }: PageProps): ComponentChildren {
  const [local, setLocal] = useState<ModsLocalState>(() => initialModsLocalState());
  const [readState, setReadState] = useState<ModsReadState>(() => initialModsReadState());
  const [retryTick, setRetryTick] = useState(0);
  const requestSeq = useRef(0);

  const queryKey = modsQueryKey(snapshot);
  const revision = snapshot.session.kind === 'none' ? 0 : snapshot.session.revision;

  useEffect(() => {
    const requestId = ++requestSeq.current;
    setReadState((current) => beginModsRead(current, { queryKey, requestId }));
    let active = true;
    void actions.readDomain(modsQuery()).then((result) => {
      if (!active) return;
      setReadState((current) => acceptModsRead(current, { requestId, queryKey, result }));
    });
    return () => {
      active = false;
    };
  }, [queryKey, revision, actions, retryTick]);

  const sameQuery = readState.queryKey === queryKey;
  const dto = sameQuery ? readState.dto : null;
  const view = modsView(snapshot, dto, local);
  const loading = readState.phase === 'loading' && dto === null;
  const readError = sameQuery ? readState.error : null;
  const stale = sameQuery && readState.stale && dto !== null;

  const retry = (): void => {
    setRetryTick((tick) => tick + 1);
  };

  const onChooseFile = (file: File | null): void => {
    if (file === null) return;
    setLocal((current) => ({ ...current, fileInputError: null, validationFileName: null }));
    void (async () => {
      try {
        const buffer = await file.arrayBuffer();
        const pkg = modPackageFromBytes(new Uint8Array(buffer), file.name);
        setLocal((current) => ({
          ...current,
          package: pkg,
          fileInputError: null,
          validationFileName: null,
          validationError: null,
        }));
      } catch {
        setLocal((current) => ({
          ...current,
          package: null,
          fileInputError: '读取所选模组包文件失败；请重新选择文件。',
        }));
      }
    })();
  };

  const onValidate = (): void => {
    const pkg = local.package ?? null;
    if (pkg === null || !view.validateAction.enabled) return;
    setLocal((current) => ({
      ...current,
      validationPhase: 'loading',
      validationError: null,
      validationFileName: pkg.fileName,
    }));
    void runModsValidation(actions, pkg.base64).then((result) => {
      setLocal((current) => applyValidationResult(current, result));
    });
  };

  const onInstall = (): void => {
    const pkg = local.package ?? null;
    if (pkg === null || !view.installAction.enabled) return;
    const op: Extract<ManageOp, { readonly kind: 'mod.install' }> = {
      kind: 'mod.install',
      base64: pkg.base64,
      fileName: pkg.fileName,
    };
    void runModsInstall(actions, { base64: pkg.base64, fileName: pkg.fileName }).then((result) => {
      setLocal((current) => applyManageResult(current, op, result));
      if (result.ok) setRetryTick((tick) => tick + 1);
    });
  };

  const onToggle = (mod: ModDto, enable: boolean): void => {
    const op: ManageOp = enable
      ? { kind: 'mod.enable', modId: mod.modId }
      : { kind: 'mod.disable', modId: mod.modId };
    void actions.manage(op).then((result) => {
      setLocal((current) => applyManageResult(current, op, result, mod.name));
      if (result.ok) setRetryTick((tick) => tick + 1);
    });
  };

  const onExport = (mod: ModDto): void => {
    void runModsExport(actions, mod.modId).then((result) => {
      const exported = result.ok ? result.value.export : null;
      const delivery = exported === null
        ? null
        : deliverModExport(exported, createBrowserSaveDownloadHandler(defaultBrowserDownloadEnv()));
      setLocal((current) => applyModExportDelivery(applyManageResult(current, { kind: 'mod.export', modId: mod.modId }, result, mod.name), delivery));
    });
  };

  const onAskRemove = (modId: string): void => {
    setLocal((current) => ({ ...current, removeTargetId: modId }));
  };

  const onCancelRemove = (): void => {
    setLocal((current) => ({ ...current, removeTargetId: null }));
  };

  const onConfirmRemove = (): void => {
    const targetId = local.removeTargetId ?? null;
    if (targetId === null) return;
    const row = view.rows.find((entry) => entry.modId === targetId);
    const op: ManageOp = { kind: 'mod.remove', modId: targetId };
    void actions.manage(op).then((result) => {
      setLocal((current) => ({
        ...applyManageResult(current, op, result, row?.name ?? null),
        removeTargetId: null,
      }));
      if (result.ok) setRetryTick((tick) => tick + 1);
    });
  };

  return (
    <div class="ui-mods-page">
      {view.m6Session ? (
        <Card title="模组与场景（当前会话不支持）" class="ui-mods-session-block">
          <p role="note">{view.modManagementReason}</p>
          <Button
            id="mods-return-menu"
            variant="secondary"
            onClick={() => actions.navigate(view.returnToMenuHash)}
          >
            {view.returnToMenuLabel}
          </Button>
        </Card>
      ) : null}

      {readError !== null ? (
        <ErrorPanel
          title="读取模组与场景失败"
          message={readError.message}
          dataStatus={dataStatusText(readError.dataStatus)}
          nextStep={readError.nextStep}
          code={readError.code}
          actions={<Button variant="secondary" onClick={retry}>重试</Button>}
        />
      ) : null}

      {stale ? (
        <p class="ui-mods-stale" role="status">
          以下为上一次成功读取的模组信息，不是最新结果。
        </p>
      ) : null}

      {loading ? <ReadSkeleton label="正在读取模组与场景…" /> : null}

      {view.listState === 'empty' ? <Empty title={view.emptyTitle} description={view.emptyDescription} /> : null}

      <Card title="导入与校验模组包" class="ui-mods-package" id="mods-package">
        <p class="ui-mods-description">
          模组是单个 JSON 文件（shinobi-mod v1）：可校验、导入、启停、导出与删除；被世界引用的模组不能停用或删除。
        </p>
        <div class="ui-field">
          <label class="ui-field-label" for={view.fileField.id}>{view.fileField.label}</label>
          <input
            id={view.fileField.id}
            class="ui-field-input"
            type="file"
            accept={view.fileField.accept}
            aria-describedby={view.fileField.error !== null ? `${view.fileField.id}-error` : `${view.fileField.id}-hint`}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0] ?? null;
              onChooseFile(file);
            }}
          />
          <p id={`${view.fileField.id}-hint`} class="ui-field-hint">{view.fileField.hint}</p>
          {view.fileField.fileName !== null ? (
            <p class="ui-field-hint">
              已选择：{view.fileField.fileName}
              {view.fileField.byteLengthText !== null ? `（${view.fileField.byteLengthText}）` : ''}
            </p>
          ) : null}
          {view.fileField.error !== null ? (
            <p id={`${view.fileField.id}-error`} class="ui-field-error" role="alert">{view.fileField.error}</p>
          ) : null}
        </div>
        <div class="ui-mods-package-actions">
          <ControlButton
            id="mods-validate-submit"
            control={MODS_CONTROLS.validate}
            variant="secondary"
            reason={view.validateAction.reasonText}
            busy={view.validationPending}
            busyLabel="正在校验模组包…"
            onClick={onValidate}
          >
            校验模组包
          </ControlButton>
        </div>
      </Card>

      {view.validation !== null || view.validationError !== null || view.validationPending || view.validationStale ? (
        <Card title="校验报告" class="ui-mods-validation" id="mods-validation">
          {view.validationPending ? (
            <p class="ui-mods-pending" role="status" aria-live="polite">正在校验模组包…</p>
          ) : null}
          {view.validationStale ? (
            <p class="ui-mods-stale" role="status">以下为上一次校验结果，不是最新结果。</p>
          ) : null}
          {view.validationError !== null ? (
            <ErrorPanel
              title="校验读取失败"
              message={view.validationError.message}
              dataStatus={dataStatusText(view.validationError.dataStatus)}
              nextStep={view.validationError.nextStep}
              code={view.validationError.code}
            />
          ) : null}
          {view.validation !== null ? (
            <div class={`ui-mods-validation-report ${view.validation.ok ? 'ui-mods-validation-ok' : 'ui-mods-validation-bad'}`}>
              <p role={view.validation.ok ? 'status' : 'alert'}>
                {view.validationFileName !== null ? `校验对象：${view.validationFileName}；` : ''}
                {view.validation.statusText}
              </p>
              <ul class="ui-mods-validation-lines">
                {view.validation.lines.map((line, index) => (
                  <li key={index}>{line}</li>
                ))}
              </ul>
              {view.validation.packageHash !== null || view.validation.contentHash !== null || view.validation.code !== null ? (
                <details class="ui-mods-technical">
                  <summary>技术信息</summary>
                  {view.validation.code !== null ? <p>拒绝代码：<code>{view.validation.code}</code></p> : null}
                  {view.validation.packageHash !== null ? <p>包哈希：<code>{view.validation.packageHash}</code></p> : null}
                  {view.validation.contentHash !== null ? <p>内容哈希：<code>{view.validation.contentHash}</code></p> : null}
                </details>
              ) : null}
            </div>
          ) : null}
        </Card>
      ) : null}

      <Card title="安装模组包" class="ui-mods-install" id="mods-install">
        <p class="ui-mods-hint">
          可先查看上方校验报告再安装；坏包会被引擎拒绝且不写入任何数据。
        </p>
        <ControlButton
          id="mods-install-submit"
          control={MODS_CONTROLS.install}
          variant="primary"
          reason={view.installAction.reasonText}
          busy={snapshot.operation.status === 'running'}
          busyLabel="正在导入模组包…"
          onClick={onInstall}
        >
          导入模组包
        </ControlButton>
      </Card>

      {view.lastSuccessText !== null ? (
        <p class="ui-mods-success" role="status" aria-live="polite">{view.lastSuccessText}</p>
      ) : null}
      {view.exportStatusText !== null ? (
        <p class="ui-mods-export-status" role="status" aria-live="polite">{view.exportStatusText}</p>
      ) : null}
      {view.actionFailure !== null ? (
        <ErrorPanel
          title="模组操作失败"
          message={view.actionFailure.message}
          dataStatus={view.actionFailure.dataStatusText}
          nextStep={view.actionFailure.nextStep}
          code={view.actionFailure.code}
        />
      ) : null}

      {view.rows.length > 0 ? (
        <Card title="已装模组" class="ui-mods-list-card" id="mods-mod-list">
          <ul class="ui-mods-list">
            {view.rows.map((row) => {
              const mod = dto?.mods.find((entry) => entry.modId === row.modId);
              return (
                <li key={row.modId} class="ui-card ui-mods-row" data-mod-id={row.modId}>
                  <p class="ui-mods-row-title">
                    <strong>{row.name}</strong>
                    {' '}
                    <span>版本 {row.version}</span>
                    {' '}
                    <span>模式：{row.modeLabel}</span>
                    {' '}
                    <span>状态：{row.enabledText}</span>
                    {row.pinBadge !== null ? <span class="ui-mods-pin-badge">{row.pinBadge}</span> : null}
                  </p>
                  <p class="ui-mods-row-meta">依赖顺序：{row.dependenciesText} · 冲突：{row.conflictsText}</p>
                  {row.pinReason !== null ? (
                    <p class="ui-mods-pin-reason" role="note">{row.pinReason}</p>
                  ) : null}
                  <div class="ui-mods-row-actions">
                    {row.enabled ? (
                      <ControlButton
                        id={`mods-disable-${row.modId}`}
                        control={MODS_CONTROLS.disable}
                        variant="secondary"
                        reason={row.disableAction.reasonText}
                        onClick={() => {
                          if (mod !== undefined) onToggle(mod, false);
                        }}
                      >
                        停用
                      </ControlButton>
                    ) : (
                      <ControlButton
                        id={`mods-enable-${row.modId}`}
                        control={MODS_CONTROLS.enable}
                        variant="primary"
                        reason={row.enableAction.reasonText}
                        onClick={() => {
                          if (mod !== undefined) onToggle(mod, true);
                        }}
                      >
                        启用
                      </ControlButton>
                    )}
                    <ControlButton
                      id={`mods-export-${row.modId}`}
                      control={MODS_CONTROLS.export}
                      variant="secondary"
                      reason={row.exportAction.reasonText}
                      onClick={() => {
                        if (mod !== undefined) onExport(mod);
                      }}
                    >
                      导出
                    </ControlButton>
                    <ControlButton
                      id={`mods-remove-${row.modId}`}
                      control={MODS_CONTROLS.remove}
                      variant="danger"
                      reason={row.removeAction.reasonText}
                      onClick={() => onAskRemove(row.modId)}
                    >
                      删除
                    </ControlButton>
                  </div>
                  {row.rawDependencies.length > 0 || row.rawConflicts.length > 0 ? (
                    <details class="ui-mods-technical">
                      <summary>技术信息</summary>
                      {row.rawDependencies.length > 0 ? <p>依赖编号：<code>{row.rawDependencies.join(', ')}</code></p> : null}
                      {row.rawConflicts.length > 0 ? <p>冲突编号：<code>{row.rawConflicts.join(', ')}</code></p> : null}
                    </details>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </Card>
      ) : null}

      <Card title="场景与新建世界" class="ui-mods-scenarios" id="mods-scenario-list">
        <p class="ui-mods-description">
          自定义场景由模组提供；点击「以此场景新建世界」会前往新游戏页，填写名称与种子并选择该场景后创建世界。
        </p>
        {view.scenariosState === 'empty' ? (
          <p class="ui-mods-hint" role="status">{view.scenariosEmptyText}</p>
        ) : null}
        {view.scenarios.length > 0 ? (
          <ul class="ui-mods-scenario-list">
            {view.scenarios.map((scenario) => (
              <li key={scenario.scenarioId} class="ui-card ui-mods-scenario-row">
                <p class="ui-mods-scenario-title"><strong>{scenario.label}</strong></p>
                <p class="ui-mods-scenario-meta">模组闭包：{scenario.modsText}</p>
                {scenario.historicalNote !== null ? (
                  <p class="ui-mods-scenario-meta" role="note">{scenario.historicalNote}</p>
                ) : null}
                <ControlButton
                  id={`mods-scenario-create-${scenario.scenarioId}`}
                  control="mods.scenario.create"
                  variant="primary"
                  reason={scenario.createDisabledReason}
                  onClick={() => actions.navigate(scenario.targetHash)}
                >
                  {scenario.createLabel}
                </ControlButton>
              </li>
            ))}
          </ul>
        ) : null}
      </Card>

      {view.removeConfirm !== null ? (
        <Dialog
          id={MODS_REMOVE_DIALOG_ID}
          open={view.removeConfirm.open}
          title={view.removeConfirm.title}
          description={view.removeConfirm.impactText}
          cancelLabel={view.removeConfirm.cancelLabel}
          confirmLabel={view.removeConfirm.confirmLabel}
          initialFocus={view.removeConfirm.focusTarget}
          busy={view.operationRunning}
          onCancel={onCancelRemove}
          onConfirm={onConfirmRemove}
        />
      ) : null}
    </div>
  );
}
