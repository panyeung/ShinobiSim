/**
 * M11 family page (家族与授权) — design §6, B11, D62.
 *
 * Pure view-model plus a thin preact wrapper over the `family` domain DTO.
 * Kin are shown both as a text list and grouped by clan (text-equivalent
 * genealogy), succession follows the engine-ranked heirs (empty means no heirs
 * and the controlled character falls to spectator on death), and delegations
 * show permissions, expiry reminders and revocability. The delegation form
 * takes office, permissions and delegate only from DTO options, submits
 * permissions in DTO order (id ascending), and routes every write through the
 * shared intent dialog preflight. M9 worlds stay read-only with the forbidden
 * reason shown. Availability comes only from DTO `actions` and the preflight.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import { uiIntentLabel } from '../adapters/labels';
import type { DataStatus, PortResult } from '../adapters/port';
import type {
  DomainActionDto,
  DomainQuery,
  DomainTargetDto,
  FamilyDomainDto,
} from '../domains';
import type { CharacterLifeStatus, PageProps, SessionScope, UiSnapshot } from '../model';
import type { UiIntent } from '../intents';
import { Button } from '../parts/button';
import { Card } from '../parts/card';
import { Empty } from '../parts/empty';
import { ErrorPanel } from '../parts/error-panel';
import { Field } from '../parts/field';
import { IntentDialog } from '../parts/intent-dialog';
import './family.css';

export const FAMILY_DELEGATION_DIALOG_ID = 'family-delegation-dialog';
export const FAMILY_REVOKE_DIALOG_ID = 'family-revoke-dialog';
export const FAMILY_SET_DELEGATION_CONTROL = 'family.delegation.set-submit';
export const FAMILY_REVOKE_DELEGATION_CONTROL = 'family.delegation.revoke-submit';

const EMPTY_TITLE = '暂无亲属与家族记录';
const EMPTY_DESCRIPTION = '当前世界没有可显示的亲属、家族、继承顺位或授权记录；可推进月份或更换受控角色后再查看。';
const READ_ONLY_REASON = '当前是「标准与传承」世界：家族与授权只读，不能设置或撤销委托；请另开「生涯与天下」世界进行家族与授权操作。';
const SUCCESSION_EMPTY_TEXT = '目前没有继承人，角色死亡后会进入旁观。';
const SUCCESSION_NOTE = '继承顺位与层级由引擎排名给出（直系后代 → 血亲 → 社会子女 → 弟子）。';
const DELEGATIONS_EMPTY_TEXT = '当前没有授权记录；可在下方从职权选项设置一项授权。';
const REVOKE_FORBIDDEN_REASON = '该授权不是你授予的，或你已不再持有该职权，不能撤销。';
const PERMISSIONS_NOTE = '提交时按 DTO 顺序（权限 id 升序）提交。只勾选「发布合约」不够用：引擎发布合约还要求同时具备「动用资源」权限，请按需要同时勾选。';

const LIFE_STATUS_LABELS: Readonly<Record<CharacterLifeStatus, string>> = Object.freeze({
  living: '在世',
  deceased: '已故',
});

export interface FamilyControls {
  readonly officeId: string;
  readonly delegateId: string;
  readonly permissions: readonly string[];
  readonly expiresMonthIndex: string;
  readonly revokeDelegationId: string;
}

export interface FamilyActionView {
  readonly kind: string;
  readonly enabled: boolean;
  readonly reason: string | null;
  readonly reasonText: string | null;
}

export interface FamilySessionErrorView {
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

export interface FamilyReadState {
  readonly requestId: number;
  readonly queryKey: string;
  readonly acceptedRequestId: number;
  readonly phase: 'idle' | 'loading' | 'ready' | 'error';
  readonly dto: FamilyDomainDto | null;
  readonly error: ReadErrorView | null;
  readonly stale: boolean;
}

export interface FamilyReadBegin {
  readonly queryKey: string;
  readonly requestId: number;
}

export interface FamilyReadOutcome {
  readonly requestId: number;
  readonly queryKey: string;
  readonly result: PortResult<FamilyDomainDto>;
}

export interface KinRowView {
  readonly characterId: string;
  readonly label: string;
  readonly relation: string;
  readonly status: CharacterLifeStatus;
  readonly statusLabel: string;
}

export interface GenealogyMemberView {
  readonly characterId: string;
  readonly label: string;
  readonly statusLabel: string;
}

export interface GenealogyGroupView {
  readonly clanLabel: string;
  readonly leaderLabel: string | null;
  readonly activeMemberCount: number;
  readonly members: readonly GenealogyMemberView[];
}

export interface SuccessionRowView {
  readonly characterId: string;
  readonly label: string;
  readonly order: number;
  readonly tier: string;
  readonly orderText: string;
}

export type DelegationExpiryState = 'none' | 'active' | 'expiring' | 'expiring_now' | 'expired';

export interface DelegationRowView {
  readonly delegationId: string;
  readonly officeId: string;
  readonly officeLabel: string;
  readonly delegateCharacterId: string;
  readonly delegateLabel: string;
  readonly permissions: readonly string[];
  readonly permissionLabels: readonly string[];
  readonly canRevoke: boolean;
  readonly expiresMonthIndex: number | null;
  readonly expiresText: string;
  readonly expiryState: DelegationExpiryState;
  readonly expiryStateLabel: string;
  readonly expiryReminder: string | null;
  readonly revokeAction: FamilyActionView;
}

export interface FamilyOptionView {
  readonly value: string;
  readonly label: string;
}

export interface FamilyOfficeView {
  readonly officeId: string;
  readonly label: string;
  readonly selected: boolean;
  readonly permissions: readonly { readonly id: string; readonly label: string }[];
}

export interface FamilyPermissionView {
  readonly id: string;
  readonly label: string;
  readonly checked: boolean;
}

export interface FamilyDelegationFormView {
  readonly values: FamilyControls;
  readonly officeOptions: readonly FamilyOfficeView[];
  readonly delegateOptions: readonly FamilyOptionView[];
  readonly selectedOffice: { readonly officeId: string; readonly label: string } | null;
  readonly permissions: readonly FamilyPermissionView[];
  readonly permissionsNote: string;
  readonly minExpiresMonthIndex: number;
  readonly expiresHint: string;
  readonly optionsReason: string | null;
  readonly submitAction: FamilyActionView;
}

export interface FamilyRevokeOptionView {
  readonly value: string;
  readonly label: string;
  readonly canRevoke: boolean;
  readonly reasonText: string | null;
}

export interface FamilyRevokeFormView {
  readonly values: FamilyControls;
  readonly delegationOptions: readonly FamilyRevokeOptionView[];
  readonly reason: string | null;
  readonly submitAction: FamilyActionView;
}

export interface FamilyReadOnlyView {
  readonly title: string;
  readonly reason: string;
}

export interface FamilyView {
  readonly hasSession: boolean;
  readonly sessionError: FamilySessionErrorView | null;
  readonly scopeRejected: boolean;
  readonly invalidDto: string | null;
  readonly listState: 'none' | 'empty' | 'ready';
  readonly emptyTitle: string;
  readonly emptyDescription: string;
  readonly readOnly: FamilyReadOnlyView | null;
  readonly controlledCharacterId: string | null;
  readonly controlledName: string | null;
  readonly kin: readonly KinRowView[];
  readonly genealogy: readonly GenealogyGroupView[];
  readonly succession: readonly SuccessionRowView[];
  readonly successionEmptyText: string;
  readonly successionNote: string;
  readonly delegations: readonly DelegationRowView[];
  readonly delegationsEmptyText: string;
  readonly delegationForm: FamilyDelegationFormView;
  readonly revokeForm: FamilyRevokeFormView;
  readonly operationRunning: boolean;
  readonly writeGateReason: string | null;
}

export interface FamilyConfirmRequest {
  readonly id: string;
  readonly intent: UiIntent;
  readonly title: string;
  readonly costText: string;
  readonly action: DomainActionDto;
}

export type FamilyRequestBuild =
  | { readonly ok: true; readonly request: FamilyConfirmRequest }
  | { readonly ok: false; readonly errors: Readonly<Record<string, string>>; readonly reason: string };

export function defaultFamilyControls(): FamilyControls {
  return {
    officeId: '',
    delegateId: '',
    permissions: [],
    expiresMonthIndex: '',
    revokeDelegationId: '',
  };
}

export function initialFamilyReadState(): FamilyReadState {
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

export function beginFamilyRead(state: FamilyReadState, input: FamilyReadBegin): FamilyReadState {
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

export function acceptFamilyRead(state: FamilyReadState, outcome: FamilyReadOutcome): FamilyReadState {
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

export function familyQuery(snapshot: UiSnapshot): DomainQuery<'family'> | null {
  if (snapshot.session.kind === 'none') return null;
  return { kind: 'family' };
}

export function familyQueryKey(snapshot: UiSnapshot, query: DomainQuery<'family'>): string | null {
  const session = snapshot.session;
  if (session.kind === 'none') return null;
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

export function familyWriteGateReason(snapshot: UiSnapshot): string | null {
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

export function selectFamilyOffice(
  controls: FamilyControls,
  officeId: string,
  officeIds: readonly string[],
): FamilyControls {
  if (officeId === '') return { ...controls, officeId: '', permissions: [] };
  if (!officeIds.includes(officeId)) return controls;
  if (controls.officeId === officeId) return controls;
  return { ...controls, officeId, permissions: [] };
}

export function toggleFamilyPermission(
  controls: FamilyControls,
  permissionId: string,
  allowedIds: readonly string[],
): FamilyControls {
  if (!allowedIds.includes(permissionId)) return controls;
  if (controls.permissions.includes(permissionId)) {
    return { ...controls, permissions: controls.permissions.filter((id) => id !== permissionId) };
  }
  return { ...controls, permissions: [...controls.permissions, permissionId] };
}

export function selectFamilyDelegate(
  controls: FamilyControls,
  delegateId: string,
  delegateIds: readonly string[],
): FamilyControls {
  if (delegateId === '') return { ...controls, delegateId: '' };
  if (!delegateIds.includes(delegateId)) return controls;
  return { ...controls, delegateId };
}

export function setFamilyExpiresMonthIndex(controls: FamilyControls, raw: string): FamilyControls {
  return { ...controls, expiresMonthIndex: raw };
}

export function selectFamilyRevokeDelegation(
  controls: FamilyControls,
  delegationId: string,
  delegationIds: readonly string[],
): FamilyControls {
  if (delegationId === '') return { ...controls, revokeDelegationId: '' };
  if (!delegationIds.includes(delegationId)) return controls;
  return { ...controls, revokeDelegationId: delegationId };
}

function disabledAction(kind: string, reason: string): FamilyActionView {
  return { kind, enabled: false, reason, reasonText: reason };
}

function actionView(
  action: DomainActionDto | undefined,
  fallbackKind: string,
  gateReason: string | null,
  extraReason: string | null,
): FamilyActionView {
  if (gateReason !== null) return disabledAction(fallbackKind, gateReason);
  if (action === undefined) return disabledAction(fallbackKind, '本次读取未提供该行动，暂不能执行。');
  if (!action.enabled || action.reason !== null) {
    return disabledAction(action.kind, action.reason ?? '当前无法执行该行动。');
  }
  if (extraReason !== null) return disabledAction(action.kind, extraReason);
  return { kind: action.kind, enabled: true, reason: null, reasonText: null };
}

function actionDtoOf(action: FamilyActionView): DomainActionDto {
  return { kind: action.kind, enabled: action.enabled, reason: action.reason };
}

function sameScope(left: SessionScope, right: SessionScope): boolean {
  return left.engine === right.engine && left.worldId === right.worldId && left.branchId === right.branchId;
}

function validateFamilyDto(dto: FamilyDomainDto): string | null {
  if (!Array.isArray(dto.kin)) return '亲属列表无效，已拒绝显示。';
  if (!Array.isArray(dto.succession)) return '继承顺位无效，已拒绝显示。';
  if (!Array.isArray(dto.clans)) return '家族列表无效，已拒绝显示。';
  if (!Array.isArray(dto.delegations)) return '授权列表无效，已拒绝显示。';
  if (!Array.isArray(dto.actions)) return '家族行动列表无效，已拒绝显示。';
  if (typeof dto.delegationOptions !== 'object' || dto.delegationOptions === null
    || !Array.isArray(dto.delegationOptions.offices) || !Array.isArray(dto.delegationOptions.delegates)
    || !Number.isSafeInteger(dto.delegationOptions.minExpiresMonthIndex)
    || dto.delegationOptions.minExpiresMonthIndex < 0) {
    return '授权选项无效，已拒绝显示。';
  }
  for (const kin of dto.kin) {
    if (typeof kin !== 'object' || kin === null || typeof kin.characterId !== 'string' || typeof kin.label !== 'string') {
      return '亲属内容无效，已拒绝显示。';
    }
  }
  for (const clan of dto.clans) {
    if (typeof clan !== 'object' || clan === null || typeof clan.label !== 'string') {
      return '家族内容无效，已拒绝显示。';
    }
  }
  for (const entry of dto.succession) {
    if (typeof entry !== 'object' || entry === null || typeof entry.characterId !== 'string'
      || !Number.isSafeInteger(entry.order)) {
      return '继承顺位内容无效，已拒绝显示。';
    }
  }
  for (const delegation of dto.delegations) {
    if (typeof delegation !== 'object' || delegation === null
      || typeof delegation.delegationId !== 'string' || typeof delegation.officeLabel !== 'string'
      || typeof delegation.delegateLabel !== 'string') {
      return '授权内容无效，已拒绝显示。';
    }
  }
  return null;
}

function sessionErrorView(): FamilySessionErrorView {
  return {
    code: 'NOT_OPENED',
    message: '尚未打开世界，无法读取家族与授权。',
    dataStatusText: '未改动任何数据。',
    nextStep: '请先创建、继续或导入一个世界。',
  };
}

function baseFamilyView(hasSession: boolean, sessionError: FamilySessionErrorView | null): FamilyView {
  return {
    hasSession,
    sessionError,
    scopeRejected: false,
    invalidDto: null,
    listState: 'none',
    emptyTitle: EMPTY_TITLE,
    emptyDescription: EMPTY_DESCRIPTION,
    readOnly: null,
    controlledCharacterId: null,
    controlledName: null,
    kin: [],
    genealogy: [],
    succession: [],
    successionEmptyText: SUCCESSION_EMPTY_TEXT,
    successionNote: SUCCESSION_NOTE,
    delegations: [],
    delegationsEmptyText: DELEGATIONS_EMPTY_TEXT,
    delegationForm: {
      values: defaultFamilyControls(),
      officeOptions: [],
      delegateOptions: [],
      selectedOffice: null,
      permissions: [],
      permissionsNote: PERMISSIONS_NOTE,
      minExpiresMonthIndex: 0,
      expiresHint: '到期月须为不小于当前月的整数；留空表示长期有效。',
      optionsReason: '尚未读取家族与授权。',
      submitAction: disabledAction('set_delegation', '尚未读取家族与授权。'),
    },
    revokeForm: {
      values: defaultFamilyControls(),
      delegationOptions: [],
      reason: '尚未读取家族与授权。',
      submitAction: disabledAction('revoke_delegation', '尚未读取家族与授权。'),
    },
    operationRunning: false,
    writeGateReason: null,
  };
}

interface DelegationExpiry {
  readonly state: DelegationExpiryState;
  readonly text: string;
  readonly label: string;
  readonly reminder: string | null;
}

function delegationExpiryOf(expiresMonthIndex: number | null, currentMonth: number): DelegationExpiry {
  if (expiresMonthIndex === null) {
    return { state: 'none', text: '长期有效（无到期月）', label: '长期有效', reminder: null };
  }
  if (expiresMonthIndex < currentMonth) {
    return {
      state: 'expired',
      text: `已过期（第 ${expiresMonthIndex} 月到期）`,
      label: '已过期',
      reminder: `该授权已过期（第 ${expiresMonthIndex} 月到期），不再生效；可撤销该记录或重新授权。`,
    };
  }
  if (expiresMonthIndex === currentMonth) {
    return {
      state: 'expiring_now',
      text: `本月到期（第 ${expiresMonthIndex} 月）`,
      label: '本月到期',
      reminder: `到期提醒：该授权本月仍有效，第 ${expiresMonthIndex + 1} 月起失效。`,
    };
  }
  if (expiresMonthIndex === currentMonth + 1) {
    return {
      state: 'expiring',
      text: `下月到期（第 ${expiresMonthIndex} 月到期）`,
      label: '即将到期',
      reminder: `到期提醒：该授权将在第 ${expiresMonthIndex} 月后失效，需要继续授权请重新设置。`,
    };
  }
  return { state: 'active', text: `有效至第 ${expiresMonthIndex} 月`, label: '有效', reminder: null };
}

function genealogyOf(
  kin: readonly KinRowView[],
  clans: FamilyDomainDto['clans'],
): GenealogyGroupView[] {
  const groups: GenealogyGroupView[] = clans.map((clan) => ({
    clanLabel: clan.label,
    leaderLabel: clan.leaderLabel,
    activeMemberCount: clan.activeMemberCount,
    members: kin
      .filter((row) => row.relation === clan.label)
      .map((row) => ({ characterId: row.characterId, label: row.label, statusLabel: row.statusLabel })),
  }));
  const clanLabels = new Set(clans.map((clan) => clan.label));
  const extraLabels = new Set(kin.filter((row) => !clanLabels.has(row.relation)).map((row) => row.relation));
  for (const relation of extraLabels) {
    const members = kin
      .filter((row) => row.relation === relation)
      .map((row) => ({ characterId: row.characterId, label: row.label, statusLabel: row.statusLabel }));
    groups.push({
      clanLabel: relation,
      leaderLabel: null,
      activeMemberCount: members.length,
      members,
    });
  }
  return groups;
}

export function familyView(
  snapshot: UiSnapshot,
  dto: FamilyDomainDto | null,
  controls: FamilyControls,
): FamilyView {
  const session = snapshot.session;
  if (session.kind === 'none') {
    return baseFamilyView(false, sessionErrorView());
  }
  const readOnly = session.kind === 'm9'
    ? { title: '只读', reason: READ_ONLY_REASON }
    : null;
  if (dto === null) {
    const base = baseFamilyView(true, null);
    return {
      ...base,
      readOnly,
      delegationForm: { ...base.delegationForm, values: controls, optionsReason: '尚未读取家族与授权。' },
      revokeForm: { ...base.revokeForm, values: controls },
    };
  }
  if (dto.scope === null || !sameScope(dto.scope, session.scope)) {
    return { ...baseFamilyView(true, null), readOnly, scopeRejected: true };
  }
  const invalid = validateFamilyDto(dto);
  if (invalid !== null) {
    return { ...baseFamilyView(true, null), readOnly, invalidDto: invalid };
  }

  const currentMonth = dto.delegationOptions.minExpiresMonthIndex;
  const gateReason = familyWriteGateReason(snapshot);
  const dtoAction = (kind: string): DomainActionDto | undefined => dto.actions.find((action) => action.kind === kind);

  const kin: KinRowView[] = dto.kin.map((entry) => ({
    characterId: entry.characterId,
    label: entry.label,
    relation: entry.relation,
    status: entry.status,
    statusLabel: LIFE_STATUS_LABELS[entry.status] ?? '已故',
  }));
  const genealogy = genealogyOf(kin, dto.clans);
  const succession: SuccessionRowView[] = dto.succession.map((entry) => ({
    characterId: entry.characterId,
    label: entry.label,
    order: entry.order,
    tier: entry.tier,
    orderText: `第 ${entry.order} 顺位`,
  }));

  const revokeDtoAction = dtoAction('revoke_delegation');
  const delegations: DelegationRowView[] = dto.delegations.map((delegation) => {
    const expiry = delegationExpiryOf(delegation.expiresMonthIndex, currentMonth);
    const revokeAction = actionView(
      revokeDtoAction,
      'revoke_delegation',
      gateReason,
      delegation.canRevoke ? null : REVOKE_FORBIDDEN_REASON,
    );
    return {
      delegationId: delegation.delegationId,
      officeId: delegation.officeId,
      officeLabel: delegation.officeLabel,
      delegateCharacterId: delegation.delegateCharacterId,
      delegateLabel: delegation.delegateLabel,
      permissions: [...delegation.permissions],
      permissionLabels: [...delegation.permissionLabels],
      canRevoke: delegation.canRevoke,
      expiresMonthIndex: delegation.expiresMonthIndex,
      expiresText: expiry.text,
      expiryState: expiry.state,
      expiryStateLabel: expiry.label,
      expiryReminder: expiry.reminder,
      revokeAction,
    };
  });

  const offices = dto.delegationOptions.offices;
  const delegateTargets: readonly DomainTargetDto[] = dto.delegationOptions.delegates;
  const selectedOfficeInput = controls.officeId.length > 0
    ? offices.find((office) => office.officeId === controls.officeId) ?? null
    : null;
  const officeOptions: FamilyOfficeView[] = offices.map((office) => ({
    officeId: office.officeId,
    label: office.label,
    selected: selectedOfficeInput !== null && office.officeId === selectedOfficeInput.officeId,
    permissions: office.permissions.map((permission) => ({ id: permission.id, label: permission.label })),
  }));
  const delegateOptions: FamilyOptionView[] = delegateTargets.map((delegate) => ({
    value: delegate.id,
    label: delegate.label,
  }));
  const selectedOffice = selectedOfficeInput === null
    ? null
    : { officeId: selectedOfficeInput.officeId, label: selectedOfficeInput.label };
  const permissions: FamilyPermissionView[] = selectedOfficeInput === null
    ? []
    : selectedOfficeInput.permissions.map((permission) => ({
      id: permission.id,
      label: permission.label,
      checked: controls.permissions.includes(permission.id),
    }));

  let optionsReason: string | null = null;
  if (offices.length === 0) {
    optionsReason = '受控角色当前没有可授权的职权。';
  } else if (delegateTargets.length === 0) {
    optionsReason = '当前没有可授予的在世角色（不含受控角色本人）。';
  }
  const setSubmitAction = actionView(dtoAction('set_delegation'), 'set_delegation', gateReason, null);

  const selectedRevokeOption = controls.revokeDelegationId.length > 0
    ? delegations.find((row) => row.delegationId === controls.revokeDelegationId) ?? null
    : null;
  const revokeOptions: FamilyRevokeOptionView[] = delegations.map((row) => ({
    value: row.delegationId,
    label: `${row.officeLabel} → ${row.delegateLabel}`,
    canRevoke: row.canRevoke,
    reasonText: row.canRevoke ? null : REVOKE_FORBIDDEN_REASON,
  }));
  let revokeReason: string | null = null;
  if (delegations.length === 0) {
    revokeReason = '当前没有可撤销的授权。';
  } else if (selectedRevokeOption !== null && !selectedRevokeOption.canRevoke) {
    revokeReason = REVOKE_FORBIDDEN_REASON;
  }
  const revokeSubmitAction = actionView(
    revokeDtoAction,
    'revoke_delegation',
    gateReason,
    selectedRevokeOption !== null && !selectedRevokeOption.canRevoke ? REVOKE_FORBIDDEN_REASON : null,
  );

  const listState = kin.length === 0
    && dto.clans.length === 0
    && succession.length === 0
    && delegations.length === 0
    ? 'empty'
    : 'ready';

  const controlledName = session.dashboard.controlledCharacter?.name ?? null;

  return {
    hasSession: true,
    sessionError: null,
    scopeRejected: false,
    invalidDto: null,
    listState,
    emptyTitle: EMPTY_TITLE,
    emptyDescription: EMPTY_DESCRIPTION,
    readOnly,
    controlledCharacterId: dto.controlledCharacterId,
    controlledName,
    kin,
    genealogy,
    succession,
    successionEmptyText: SUCCESSION_EMPTY_TEXT,
    successionNote: SUCCESSION_NOTE,
    delegations,
    delegationsEmptyText: DELEGATIONS_EMPTY_TEXT,
    delegationForm: {
      values: controls,
      officeOptions,
      delegateOptions,
      selectedOffice,
      permissions,
      permissionsNote: PERMISSIONS_NOTE,
      minExpiresMonthIndex: currentMonth,
      expiresHint: `到期月须为不小于第 ${currentMonth} 月的整数；留空表示长期有效（无到期月）。`,
      optionsReason,
      submitAction: setSubmitAction,
    },
    revokeForm: {
      values: controls,
      delegationOptions: revokeOptions,
      reason: revokeReason,
      submitAction: revokeSubmitAction,
    },
    operationRunning: snapshot.operation.status === 'running',
    writeGateReason: gateReason,
  };
}

function dialogIdOf(base: string, parts: readonly string[]): string {
  const key = parts
    .map((part) => part.replace(/[^A-Za-z0-9_-]+/gu, '_'))
    .join('-')
    .slice(0, 96);
  return `${base}-${key}`;
}

function failedBuild(errors: Readonly<Record<string, string>>): FamilyRequestBuild {
  const reason = Object.values(errors)[0] ?? '表单内容无效。';
  return { ok: false, errors, reason };
}

export function buildSetDelegationRequest(view: FamilyView): FamilyRequestBuild {
  const form = view.delegationForm;
  const values = form.values;
  const errors: Record<string, string> = {};

  const office = form.officeOptions.find((entry) => entry.officeId === values.officeId);
  if (office === undefined) errors.officeId = '请选择您持有的职权。';

  let permissions: string[] = [];
  if (office !== undefined) {
    const allowed = office.permissions.map((permission) => permission.id);
    permissions = allowed.filter((id) => values.permissions.includes(id));
    if (permissions.length === 0) errors.permissions = '请至少选择一项可授予的权限。';
  } else if (values.permissions.length === 0) {
    errors.permissions = '请至少选择一项可授予的权限。';
  }

  const delegate = form.delegateOptions.find((entry) => entry.value === values.delegateId);
  if (delegate === undefined) errors.delegateId = '请选择受托角色。';

  let expiresMonthIndex: number | null = null;
  const rawExpires = values.expiresMonthIndex.trim();
  if (rawExpires !== '') {
    const validPattern = /^\d+$/.test(rawExpires);
    const parsed = validPattern ? Number(rawExpires) : NaN;
    if (!validPattern || !Number.isSafeInteger(parsed) || parsed < form.minExpiresMonthIndex) {
      errors.expiresMonthIndex = `到期月必须为不小于第 ${form.minExpiresMonthIndex} 月的整数，或留空表示长期有效；不会自动调整输入值。`;
    } else {
      expiresMonthIndex = parsed;
    }
  }

  if (Object.keys(errors).length > 0 || office === undefined || delegate === undefined) {
    return failedBuild(errors);
  }

  const permissionLabels = office.permissions
    .filter((permission) => permissions.includes(permission.id))
    .map((permission) => permission.label);
  const expiresText = expiresMonthIndex === null ? '长期有效（无到期月）' : `第 ${expiresMonthIndex} 月到期`;
  const intent: UiIntent = {
    kind: 'set_delegation',
    officeId: office.officeId,
    delegateId: delegate.value,
    permissions,
    expiresMonthIndex,
  };
  return {
    ok: true,
    request: {
      id: dialogIdOf(FAMILY_DELEGATION_DIALOG_ID, [
        office.officeId,
        delegate.value,
        permissions.join('+'),
        expiresMonthIndex === null ? 'none' : String(expiresMonthIndex),
      ]),
      intent,
      title: `${uiIntentLabel('set_delegation')}：${office.label} → ${delegate.label}`,
      costText: `授权职权：${office.label} · 受托角色：${delegate.label} · 权限：${permissionLabels.join('、')} · 到期：${expiresText}。${form.permissionsNote}`,
      action: actionDtoOf(form.submitAction),
    },
  };
}

export function buildRevokeDelegationRequest(view: FamilyView): FamilyRequestBuild {
  const form = view.revokeForm;
  const values = form.values;
  const option = form.delegationOptions.find((entry) => entry.value === values.revokeDelegationId);
  if (option === undefined) {
    return failedBuild({ revokeDelegationId: '请选择要撤销的授权。' });
  }
  if (!option.canRevoke) {
    return failedBuild({ revokeDelegationId: option.reasonText ?? REVOKE_FORBIDDEN_REASON });
  }
  const row = view.delegations.find((entry) => entry.delegationId === option.value);
  if (row === undefined) {
    return failedBuild({ revokeDelegationId: '该授权已不在当前列表中，请重新读取后再试。' });
  }
  const intent: UiIntent = { kind: 'revoke_delegation', delegationId: option.value };
  return {
    ok: true,
    request: {
      id: dialogIdOf(FAMILY_REVOKE_DIALOG_ID, [option.value]),
      intent,
      title: `${uiIntentLabel('revoke_delegation')}：${row.officeLabel} → ${row.delegateLabel}`,
      costText: `撤销 ${row.officeLabel} → ${row.delegateLabel} 的授权（权限：${row.permissionLabels.join('、')}）；撤销后受托角色立即失去这些权限。`,
      action: actionDtoOf(form.submitAction),
    },
  };
}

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
  readonly control: string;
  readonly action: FamilyActionView;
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

export default function FamilyPage({ snapshot, actions }: PageProps): ComponentChildren {
  const [controls, setControls] = useState<FamilyControls>(() => defaultFamilyControls());
  const [errors, setErrors] = useState<{ readonly delegation: Readonly<Record<string, string>>; readonly revoke: Readonly<Record<string, string>> }>({
    delegation: {},
    revoke: {},
  });
  const [readState, setReadState] = useState<FamilyReadState>(() => initialFamilyReadState());
  const [retryTick, setRetryTick] = useState(0);
  const [dialog, setDialog] = useState<FamilyConfirmRequest | null>(null);
  const requestSeq = useRef(0);

  const session = snapshot.session;
  const query = familyQuery(snapshot);
  const currentQueryKey = query === null ? null : familyQueryKey(snapshot, query);
  const revision = session.kind === 'none' ? 0 : session.revision;

  useEffect(() => {
    if (query === null || currentQueryKey === null) return;
    const requestId = ++requestSeq.current;
    setReadState((current) => beginFamilyRead(current, { queryKey: currentQueryKey, requestId }));
    let active = true;
    void actions.readDomain(query).then((result) => {
      if (!active) return;
      setReadState((current) => acceptFamilyRead(current, { requestId, queryKey: currentQueryKey, result }));
    });
    return () => {
      active = false;
    };
  }, [currentQueryKey, revision, actions, retryTick]);

  const sameQuery = currentQueryKey !== null && readState.queryKey === currentQueryKey;
  const dtoForView = sameQuery ? readState.dto : null;
  const view = familyView(snapshot, dtoForView, controls);
  const loading = currentQueryKey !== null && (!sameQuery || (readState.phase === 'loading' && dtoForView === null));
  const refreshing = sameQuery && readState.phase === 'loading' && dtoForView !== null;
  const readError = sameQuery ? readState.error : null;
  const stale = sameQuery && readState.stale && dtoForView !== null;

  const officeIds = dtoForView?.delegationOptions.offices.map((office) => office.officeId) ?? [];
  const delegateIds = dtoForView?.delegationOptions.delegates.map((delegate) => delegate.id) ?? [];
  const delegationIds = dtoForView?.delegations.map((delegation) => delegation.delegationId) ?? [];
  const allowedPermissionIds = dtoForView?.delegationOptions.offices
    .find((office) => office.officeId === controls.officeId)
    ?.permissions.map((permission) => permission.id) ?? [];

  const retry = (): void => {
    setRetryTick((tick) => tick + 1);
  };
  const updateControls = (next: FamilyControls): void => {
    setControls(next);
    setErrors((current) => ({ ...current, delegation: {}, revoke: {} }));
  };
  const submitDelegation = (): void => {
    const build = buildSetDelegationRequest(view);
    if (!build.ok) {
      setErrors((current) => ({ ...current, delegation: build.errors }));
      return;
    }
    setErrors((current) => ({ ...current, delegation: {} }));
    setDialog(build.request);
  };
  const submitRevoke = (): void => {
    const build = buildRevokeDelegationRequest(view);
    if (!build.ok) {
      setErrors((current) => ({ ...current, revoke: build.errors }));
      return;
    }
    setErrors((current) => ({ ...current, revoke: {} }));
    setDialog(build.request);
  };

  const delegationErrors = errors.delegation;
  const revokeErrors = errors.revoke;

  return (
    <div class="ui-family-page">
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

      {view.readOnly !== null ? (
        <Card title={`家族与授权（${view.readOnly.title}）`} class="ui-family-readonly">
          <p role="note">{view.readOnly.reason}</p>
        </Card>
      ) : null}

      {view.scopeRejected || view.invalidDto !== null ? (
        <ErrorPanel
          title="家族与授权无法显示"
          message={view.scopeRejected ? '家族数据与当前世界不一致，已拒绝显示。' : (view.invalidDto ?? '家族参数无效。')}
          dataStatus="未改动任何数据。"
          nextStep="请重试读取；若仍不一致，请重新打开存档。"
          code={view.scopeRejected ? 'FAMILY_SCOPE_MISMATCH' : 'FAMILY_INVALID_DTO'}
          actions={<Button variant="secondary" onClick={retry}>重试</Button>}
        />
      ) : null}

      {readError !== null ? (
        <ErrorPanel
          title="读取家族与授权失败"
          message={readError.message}
          dataStatus={dataStatusText(readError.dataStatus)}
          nextStep={readError.nextStep}
          code={readError.code}
          actions={<Button variant="secondary" onClick={retry}>重试</Button>}
        />
      ) : null}

      {stale ? (
        <p class="ui-family-stale" role="status">
          以下为上一次成功读取的家族与授权，不是最新结果。
        </p>
      ) : null}

      {loading ? <ReadSkeleton label="正在读取家族与授权…" /> : null}
      {refreshing ? (
        <p class="ui-family-refreshing" role="status" aria-live="polite">
          正在刷新家族与授权…
        </p>
      ) : null}

      {view.listState === 'empty' ? <Empty title={view.emptyTitle} description={view.emptyDescription} /> : null}

      {view.hasSession && view.listState !== 'none' ? (
        <Card title="亲属与谱系" class="ui-family-kin">
          {view.controlledName !== null ? (
            <p class="ui-family-controlled">受控角色：{view.controlledName}</p>
          ) : null}
          {view.genealogy.length === 0 ? (
            <p class="ui-family-none" role="status">当前没有家族记录。</p>
          ) : (
            <ul class="ui-family-genealogy">
              {view.genealogy.map((group) => (
                <li key={group.clanLabel} class="ui-card ui-family-clan">
                  <h3 class="ui-family-clan-title">{group.clanLabel}</h3>
                  <p class="ui-family-clan-meta">
                    {`族长：${group.leaderLabel ?? '空缺'} · 在册成员：${group.activeMemberCount}`}
                  </p>
                  <p class="ui-family-clan-members">
                    {group.members.length === 0
                      ? '当前没有该族亲属。'
                      : `文字谱系：${group.members.map((member) => `${member.label}（${member.statusLabel}）`).join('、')}`}
                  </p>
                </li>
              ))}
            </ul>
          )}
          {view.kin.length === 0 ? (
            <p class="ui-family-none" role="status">当前没有可显示的亲属。</p>
          ) : (
            <ul class="ui-family-kin-list">
              {view.kin.map((row) => (
                <li key={row.characterId} class="ui-family-kin-row">
                  {`${row.label} · 亲属关系：${row.relation} · ${row.statusLabel}`}
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}

      {view.hasSession && view.listState !== 'none' ? (
        <Card title="继承顺位" class="ui-family-succession">
          {view.succession.length === 0 ? (
            <p class="ui-family-succession-empty" role="status">{view.successionEmptyText}</p>
          ) : (
            <ol class="ui-family-succession-list">
              {view.succession.map((row) => (
                <li key={row.characterId} class="ui-family-succession-row">
                  {`${row.orderText}：${row.label}（${row.tier}）`}
                </li>
              ))}
            </ol>
          )}
          <p class="ui-family-succession-note">{view.successionNote}</p>
        </Card>
      ) : null}

      {view.hasSession && view.listState !== 'none' ? (
        <Card title="当前授权" class="ui-family-delegations">
          {view.delegations.length === 0 ? (
            <p class="ui-family-none" role="status">{view.delegationsEmptyText}</p>
          ) : (
            <ul class="ui-family-delegation-list">
              {view.delegations.map((row) => (
                <li key={row.delegationId} class="ui-card ui-family-delegation-row">
                  <p class="ui-family-delegation-title">{`${row.officeLabel} → ${row.delegateLabel}`}</p>
                  <p class="ui-family-delegation-permissions">
                    权限：{row.permissionLabels.length === 0 ? '无' : row.permissionLabels.join('、')}
                  </p>
                  <p class="ui-family-delegation-expiry">
                    {`${row.expiryStateLabel} · ${row.expiresText}`}
                  </p>
                  {row.expiryReminder !== null ? (
                    <p class="ui-family-delegation-reminder" role="note">{row.expiryReminder}</p>
                  ) : null}
                  <p class="ui-family-delegation-revoke">
                    {row.canRevoke ? '可由当前角色撤销。' : '不可由当前角色撤销。'}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}

      {view.hasSession && view.listState !== 'none' ? (
        <Card title="设置授权" class="ui-family-delegation-form">
          <div class="ui-field">
            <label class="ui-field-label" for="family-delegation-office">职权</label>
            <select
              id="family-delegation-office"
              class="ui-field-input"
              value={view.delegationForm.values.officeId}
              onChange={(event) => {
                updateControls(selectFamilyOffice(controls, event.currentTarget.value, officeIds));
              }}
            >
              <option value="">请选择职权</option>
              {view.delegationForm.officeOptions.map((option) => (
                <option key={option.officeId} value={option.officeId}>{option.label}</option>
              ))}
            </select>
            {delegationErrors.officeId !== undefined ? (
              <p class="ui-field-error" role="alert">{delegationErrors.officeId}</p>
            ) : null}
          </div>
          <div class="ui-field">
            <p class="ui-field-label">可授予权限</p>
            {view.delegationForm.permissions.length === 0 ? (
              <p class="ui-field-hint" role="status">请先选择职权以查看可授予的权限。</p>
            ) : (
              <div class="ui-family-permission-list">
                {view.delegationForm.permissions.map((permission) => (
                  <label key={permission.id} class="ui-family-permission">
                    <input
                      type="checkbox"
                      checked={permission.checked}
                      onChange={() => {
                        updateControls(toggleFamilyPermission(controls, permission.id, allowedPermissionIds));
                      }}
                    />
                    <span>{permission.label}</span>
                  </label>
                ))}
              </div>
            )}
            {delegationErrors.permissions !== undefined ? (
              <p class="ui-field-error" role="alert">{delegationErrors.permissions}</p>
            ) : null}
          </div>
          <div class="ui-field">
            <label class="ui-field-label" for="family-delegation-delegate">受托角色</label>
            <select
              id="family-delegation-delegate"
              class="ui-field-input"
              value={view.delegationForm.values.delegateId}
              onChange={(event) => {
                updateControls(selectFamilyDelegate(controls, event.currentTarget.value, delegateIds));
              }}
            >
              <option value="">请选择受托角色</option>
              {view.delegationForm.delegateOptions.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
            {delegationErrors.delegateId !== undefined ? (
              <p class="ui-field-error" role="alert">{delegationErrors.delegateId}</p>
            ) : null}
          </div>
          <Field
            id="family-delegation-expires"
            label="到期月（第几月后失效）"
            value={view.delegationForm.values.expiresMonthIndex}
            onInput={(value) => updateControls(setFamilyExpiresMonthIndex(controls, value))}
            hint={view.delegationForm.expiresHint}
            error={delegationErrors.expiresMonthIndex}
            inputMode="numeric"
          />
          <p class="ui-family-permissions-note" role="note">{view.delegationForm.permissionsNote}</p>
          {view.delegationForm.optionsReason !== null ? (
            <p class="ui-family-options-reason" role="status">{view.delegationForm.optionsReason}</p>
          ) : null}
          <ControlButton
            id="family-delegation-submit"
            control={FAMILY_SET_DELEGATION_CONTROL}
            action={view.delegationForm.submitAction}
            label="授权委托"
            onClick={submitDelegation}
          />
        </Card>
      ) : null}

      {view.hasSession && view.listState !== 'none' ? (
        <Card title="撤销授权" class="ui-family-revoke-form">
          <div class="ui-field">
            <label class="ui-field-label" for="family-revoke-delegation">要撤销的授权</label>
            <select
              id="family-revoke-delegation"
              class="ui-field-input"
              value={view.revokeForm.values.revokeDelegationId}
              onChange={(event) => {
                updateControls(selectFamilyRevokeDelegation(controls, event.currentTarget.value, delegationIds));
              }}
            >
              <option value="">请选择要撤销的授权</option>
              {view.revokeForm.delegationOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.canRevoke ? option.label : `${option.label}（不可撤销）`}
                </option>
              ))}
            </select>
            {revokeErrors.revokeDelegationId !== undefined ? (
              <p class="ui-field-error" role="alert">{revokeErrors.revokeDelegationId}</p>
            ) : null}
          </div>
          {view.revokeForm.reason !== null ? (
            <p class="ui-family-revoke-reason" role="status">{view.revokeForm.reason}</p>
          ) : null}
          <ControlButton
            id="family-revoke-submit"
            control={FAMILY_REVOKE_DELEGATION_CONTROL}
            action={view.revokeForm.submitAction}
            label="撤销委托"
            onClick={submitRevoke}
          />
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
          onExecuted={() => {
            setDialog(null);
            setRetryTick((tick) => tick + 1);
          }}
        />
      ) : null}
    </div>
  );
}
