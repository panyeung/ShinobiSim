/**
 * M11 contracts page (合约与账目) — design §5.6, §6, B04/B05.
 *
 * Pure view-model plus a thin preact wrapper over the `contracts` domain DTO
 * (and the `map` DTO for province options when creating a reach-province
 * contract). Contracts are rendered as cards (never a wide ledger table), the
 * confirm dialog states cost/deadline before confirmation, a rejected or
 * permission-denied execution keeps the user's form values intact, and M9
 * worlds stay read-only with the forbidden reason shown. Availability and odds
 * come only from DTO `actions` and the shared intent-dialog preflight.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import { uiIntentLabel } from '../adapters/labels';
import type { DataStatus, PortResult } from '../adapters/port';
import type { ContractDto, ContractsDomainDto, DomainActionDto, DomainQuery, MapDomainDto } from '../domains';
import type { PageProps, SessionScope, UiSnapshot } from '../model';
import type { CreateContractIntent, TransferResourcesIntent, UiIntent } from '../intents';
import { Button, type ButtonProps } from '../parts/button';
import { Card } from '../parts/card';
import { Empty } from '../parts/empty';
import { ErrorPanel } from '../parts/error-panel';
import { Field } from '../parts/field';
import { IntentDialog } from '../parts/intent-dialog';
import './contracts.css';

export const CONTRACTS_CREATE_DIALOG_ID = 'contracts-create-dialog';
export const CONTRACTS_ACCEPT_DIALOG_ID = 'contracts-accept-dialog';
export const CONTRACTS_CANCEL_DIALOG_ID = 'contracts-cancel-dialog';
export const CONTRACTS_TRANSFER_DIALOG_ID = 'contracts-transfer-dialog';

/** Stable browser-smoke control locators from the M11 action ledger. */
export const CONTRACTS_CONTROLS = Object.freeze({
  create: 'contracts.create.submit',
  accept: 'contracts.accept.submit',
  cancel: 'contracts.cancel.submit',
  transfer: 'contracts.transfer.submit',
} as const);

const EMPTY_TITLE = '暂无合约';
const EMPTY_DESCRIPTION = '当前没有进行中的合约；可在上方发布一个合约，或等候他人发布。';
const READ_ONLY_REASON = '当前是「标准与传承」世界：合约与账目只读，不能发布、接受、撤销合约或转移资源；请另开「生涯与天下」世界进行合约操作。';

export interface ContractCreateControls {
  readonly issuerAccountId: string;
  readonly objectiveKind: 'reach_province' | 'deliver_resource';
  readonly targetProvinceId: string;
  readonly resourceId: string;
  readonly deliverQuantity: string;
  readonly destinationAccountId: string;
  readonly deadlineMonthIndex: string;
  readonly rewardResourceId: string;
  readonly rewardQuantity: string;
}

export interface ContractTransferControls {
  readonly sourceAccountId: string;
  readonly destinationAccountId: string;
  readonly resourceId: string;
  readonly quantity: string;
}

export interface ContractsControls {
  readonly create: ContractCreateControls;
  readonly transfer: ContractTransferControls;
}

export interface ReadErrorView {
  readonly code: string;
  readonly dataStatus: DataStatus;
  readonly message: string;
  readonly nextStep: string;
}

export interface ContractsSessionErrorView {
  readonly code: string;
  readonly message: string;
  readonly dataStatusText: string;
  readonly nextStep: string;
}

export interface ProvincesInput {
  readonly provinces: readonly { readonly id: string; readonly label: string }[];
  readonly loading: boolean;
  readonly error: ReadErrorView | null;
}

export interface ContractsReadState {
  readonly requestId: number;
  readonly queryKey: string;
  readonly acceptedRequestId: number;
  readonly phase: 'idle' | 'loading' | 'ready' | 'error';
  readonly dto: ContractsDomainDto | null;
  readonly error: ReadErrorView | null;
  readonly stale: boolean;
}

export interface ContractsReadBegin {
  readonly queryKey: string;
  readonly requestId: number;
}

export interface ContractsReadOutcome {
  readonly requestId: number;
  readonly queryKey: string;
  readonly result: PortResult<ContractsDomainDto>;
}

export interface ContractsActionView {
  readonly kind: string;
  readonly enabled: boolean;
  readonly reason: string | null;
  readonly reasonText: string | null;
}

export interface ContractRowView {
  readonly contractId: string;
  readonly status: ContractDto['status'];
  readonly statusLabel: string;
  readonly objectiveLabel: string;
  readonly deadlineMonthIndex: number;
  readonly deadlineText: string;
  readonly rewardLabel: string;
  readonly canAccept: boolean;
  readonly canCancel: boolean;
  readonly acceptAction: ContractsActionView;
  readonly cancelAction: ContractsActionView;
}

export interface AccountBalanceView {
  readonly resourceId: string;
  readonly label: string;
  readonly quantity: number;
}

export interface AccountRowView {
  readonly accountId: string;
  readonly label: string;
  readonly balances: readonly AccountBalanceView[];
}

export interface ContractsOptionView {
  readonly value: string;
  readonly label: string;
}

export interface ContractsCreateFormView {
  readonly values: ContractCreateControls;
  readonly issuerOptions: readonly ContractsOptionView[];
  readonly accountOptions: readonly ContractsOptionView[];
  readonly resourceOptions: readonly ContractsOptionView[];
  readonly provinceOptions: readonly ContractsOptionView[];
  readonly provincesReason: string | null;
  readonly submitAction: ContractsActionView;
}

export interface ContractsTransferFormView {
  readonly values: ContractTransferControls;
  readonly accountOptions: readonly ContractsOptionView[];
  readonly resourceOptions: readonly ContractsOptionView[];
  readonly submitAction: ContractsActionView;
}

export interface ContractsReadOnlyView {
  readonly title: string;
  readonly reason: string;
}

export interface ContractsView {
  readonly hasSession: boolean;
  readonly sessionError: ContractsSessionErrorView | null;
  readonly scopeRejected: boolean;
  readonly invalidDto: string | null;
  readonly listState: 'none' | 'empty' | 'ready';
  readonly emptyTitle: string;
  readonly emptyDescription: string;
  readonly readOnly: ContractsReadOnlyView | null;
  readonly contracts: readonly ContractRowView[];
  readonly accounts: readonly AccountRowView[];
  readonly accountsEmptyText: string;
  readonly createForm: ContractsCreateFormView;
  readonly transferForm: ContractsTransferFormView;
  readonly operationRunning: boolean;
  readonly writeGateReason: string | null;
}

export interface ContractsConfirmRequest {
  readonly id: string;
  readonly intent: UiIntent;
  readonly title: string;
  readonly costText: string;
  readonly action: DomainActionDto;
}

export type ContractsRequestBuild =
  | { readonly ok: true; readonly request: ContractsConfirmRequest }
  | { readonly ok: false; readonly errors: Readonly<Record<string, string>>; readonly reason: string };

export function defaultContractCreateControls(): ContractCreateControls {
  return {
    issuerAccountId: '',
    objectiveKind: 'reach_province',
    targetProvinceId: '',
    resourceId: '',
    deliverQuantity: '',
    destinationAccountId: '',
    deadlineMonthIndex: '',
    rewardResourceId: '',
    rewardQuantity: '',
  };
}

export function defaultContractTransferControls(): ContractTransferControls {
  return { sourceAccountId: '', destinationAccountId: '', resourceId: '', quantity: '' };
}

export function defaultContractsControls(): ContractsControls {
  return {
    create: defaultContractCreateControls(),
    transfer: defaultContractTransferControls(),
  };
}

export function initialContractsReadState(): ContractsReadState {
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

export function beginContractsRead(state: ContractsReadState, input: ContractsReadBegin): ContractsReadState {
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

export function acceptContractsRead(state: ContractsReadState, outcome: ContractsReadOutcome): ContractsReadState {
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

export function contractsQuery(snapshot: UiSnapshot): DomainQuery<'contracts'> | null {
  if (snapshot.session.kind === 'none') return null;
  return { kind: 'contracts' };
}

export function contractsQueryKey(snapshot: UiSnapshot, query: DomainQuery<'contracts'>): string | null {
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

export function contractsWriteGateReason(snapshot: UiSnapshot): string | null {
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

function disabledAction(kind: string, reason: string): ContractsActionView {
  return { kind, enabled: false, reason, reasonText: reason };
}

function actionView(
  action: DomainActionDto | undefined,
  fallbackKind: string,
  gateReason: string | null,
  extraReason: string | null,
): ContractsActionView {
  if (gateReason !== null) return disabledAction(fallbackKind, gateReason);
  if (action === undefined) return disabledAction(fallbackKind, '本次读取未提供该行动，暂不能执行。');
  if (!action.enabled || action.reason !== null) {
    return disabledAction(action.kind, action.reason ?? '当前无法执行该行动。');
  }
  if (extraReason !== null) return disabledAction(action.kind, extraReason);
  return { kind: action.kind, enabled: true, reason: null, reasonText: null };
}

function sameScope(left: SessionScope, right: SessionScope): boolean {
  return left.engine === right.engine && left.worldId === right.worldId && left.branchId === right.branchId;
}

function validateContractsDto(dto: ContractsDomainDto): string | null {
  if (!Array.isArray(dto.contracts)) return '合约列表无效，已拒绝显示。';
  if (!Array.isArray(dto.accounts)) return '账目列表无效，已拒绝显示。';
  if (!Array.isArray(dto.actions)) return '合约行动列表无效，已拒绝显示。';
  for (const contract of dto.contracts) {
    if (typeof contract !== 'object' || contract === null
      || typeof contract.contractId !== 'string' || typeof contract.objectiveLabel !== 'string'
      || !Number.isSafeInteger(contract.deadlineMonthIndex) || contract.deadlineMonthIndex < 0) {
      return '合约内容无效，已拒绝显示。';
    }
  }
  for (const account of dto.accounts) {
    if (typeof account !== 'object' || account === null
      || typeof account.accountId !== 'string' || typeof account.label !== 'string'
      || !Array.isArray(account.balances)) {
      return '账目内容无效，已拒绝显示。';
    }
  }
  return null;
}

function sessionErrorView(): ContractsSessionErrorView {
  return {
    code: 'NOT_OPENED',
    message: '尚未打开世界，无法读取合约与账目。',
    dataStatusText: '未改动任何数据。',
    nextStep: '请先创建、继续或导入一个世界。',
  };
}

function baseContractsView(hasSession: boolean, sessionError: ContractsSessionErrorView | null): ContractsView {
  return {
    hasSession,
    sessionError,
    scopeRejected: false,
    invalidDto: null,
    listState: 'none',
    emptyTitle: EMPTY_TITLE,
    emptyDescription: EMPTY_DESCRIPTION,
    readOnly: null,
    contracts: [],
    accounts: [],
    accountsEmptyText: '暂无账户记录。',
    createForm: {
      values: defaultContractCreateControls(),
      issuerOptions: [],
      accountOptions: [],
      resourceOptions: [],
      provinceOptions: [],
      provincesReason: null,
      submitAction: disabledAction('create_contract', '尚未读取合约与账目。'),
    },
    transferForm: {
      values: defaultContractTransferControls(),
      accountOptions: [],
      resourceOptions: [],
      submitAction: disabledAction('transfer_resources', '尚未读取合约与账目。'),
    },
    operationRunning: false,
    writeGateReason: null,
  };
}

function accountOptionsOf(accounts: readonly AccountRowView[]): ContractsOptionView[] {
  return accounts.map((account) => ({ value: account.accountId, label: account.label }));
}

function resourceOptionsOf(accounts: readonly AccountRowView[]): ContractsOptionView[] {
  const seen = new Map<string, string>();
  for (const account of accounts) {
    for (const balance of account.balances) {
      if (!seen.has(balance.resourceId)) seen.set(balance.resourceId, balance.label);
    }
  }
  return [...seen.entries()].map(([value, label]) => ({ value, label }));
}

function provincesReasonOf(input: ProvincesInput): string | null {
  if (input.error !== null) return `读取省份列表失败：${input.error.message} 到达省份目标暂不可用。`;
  if (input.loading && input.provinces.length === 0) return '正在读取省份列表；完成前不能选择到达省份目标。';
  if (input.provinces.length === 0) return '当前世界没有可用省份列表；到达省份目标暂不可用。';
  return null;
}

export function contractsView(
  snapshot: UiSnapshot,
  dto: ContractsDomainDto | null,
  provincesInput: ProvincesInput,
  controls: ContractsControls,
): ContractsView {
  const session = snapshot.session;
  if (session.kind === 'none') {
    return baseContractsView(false, sessionErrorView());
  }
  const readOnly = session.kind === 'm9'
    ? { title: '只读', reason: READ_ONLY_REASON }
    : null;
  if (dto === null) {
    return {
      ...baseContractsView(true, null),
      readOnly,
      createForm: { ...baseContractsView(true, null).createForm, values: controls.create },
      transferForm: { ...baseContractsView(true, null).transferForm, values: controls.transfer },
    };
  }
  if (dto.scope === null || !sameScope(dto.scope, session.scope)) {
    return { ...baseContractsView(true, null), readOnly, scopeRejected: true };
  }
  const invalid = validateContractsDto(dto);
  if (invalid !== null) {
    return { ...baseContractsView(true, null), readOnly, invalidDto: invalid };
  }

  const accounts: AccountRowView[] = dto.accounts.map((account: AccountDtoLike) => ({
    accountId: account.accountId,
    label: account.label,
    balances: account.balances.map((balance) => ({
      resourceId: balance.resourceId,
      label: balance.label,
      quantity: balance.quantity,
    })),
  }));
  const accountOptions = accountOptionsOf(accounts);
  const resourceOptions = resourceOptionsOf(accounts);
  const provinceOptions: ContractsOptionView[] = provincesInput.provinces.map((province) => ({
    value: province.id,
    label: province.label,
  }));
  const provincesReason = provincesReasonOf(provincesInput);

  const gateReason = contractsWriteGateReason(snapshot);
  const dtoAction = (kind: string): DomainActionDto | undefined => dto.actions.find((action) => action.kind === kind);

  const contracts: ContractRowView[] = dto.contracts.map((contract: ContractDto) => {
    const canAccept = contract.status === 'open';
    const canCancel = contract.status === 'open' || contract.status === 'accepted';
    const statusLabel = contract.statusLabel;
    const acceptAction = actionView(
      dtoAction('accept_contract'),
      'accept_contract',
      gateReason,
      canAccept ? null : `合约当前状态为「${statusLabel}」，不能接受。`,
    );
    const cancelAction = actionView(
      dtoAction('cancel_contract'),
      'cancel_contract',
      gateReason,
      canCancel ? null : `合约当前状态为「${statusLabel}」，不能撤销。`,
    );
    return {
      contractId: contract.contractId,
      status: contract.status,
      statusLabel,
      objectiveLabel: contract.objectiveLabel,
      deadlineMonthIndex: contract.deadlineMonthIndex,
      deadlineText: `第 ${contract.deadlineMonthIndex} 月`,
      rewardLabel: contract.rewardLabel,
      canAccept,
      canCancel,
      acceptAction,
      cancelAction,
    };
  });

  const createSubmitAction = actionView(dtoAction('create_contract'), 'create_contract', gateReason, null);
  const transferSubmitAction = actionView(dtoAction('transfer_resources'), 'transfer_resources', gateReason, null);

  return {
    hasSession: true,
    sessionError: null,
    scopeRejected: false,
    invalidDto: null,
    listState: contracts.length === 0 ? 'empty' : 'ready',
    emptyTitle: EMPTY_TITLE,
    emptyDescription: EMPTY_DESCRIPTION,
    readOnly,
    contracts,
    accounts,
    accountsEmptyText: '暂无账户记录。',
    createForm: {
      values: controls.create,
      issuerOptions: accountOptions,
      accountOptions,
      resourceOptions,
      provinceOptions,
      provincesReason,
      submitAction: createSubmitAction,
    },
    transferForm: {
      values: controls.transfer,
      accountOptions,
      resourceOptions,
      submitAction: transferSubmitAction,
    },
    operationRunning: snapshot.operation.status === 'running',
    writeGateReason: gateReason,
  };
}

type AccountDtoLike = ContractsDomainDto['accounts'][number];

function optionLabel(options: readonly ContractsOptionView[], value: string): string {
  return options.find((option) => option.value === value)?.label ?? '未知选项';
}

function parsePositiveInteger(raw: string): number | null {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!/^\d+$/.test(text)) return null;
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < 1) return null;
  return value;
}

function parseMonthIndex(raw: string): number | null {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!/^\d+$/.test(text)) return null;
  const value = Number(text);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function actionDtoOf(action: ContractsActionView): DomainActionDto {
  return { kind: action.kind, enabled: action.enabled, reason: action.reason };
}

function failedBuild(errors: Readonly<Record<string, string>>): ContractsRequestBuild {
  const reason = Object.values(errors)[0] ?? '表单内容无效。';
  return { ok: false, errors, reason };
}

export function buildCreateContractRequest(view: ContractsView): ContractsRequestBuild {
  const form = view.createForm;
  const values = form.values;
  const errors: Record<string, string> = {};
  const issuerValues = form.issuerOptions.map((option) => option.value);
  const accountValues = form.accountOptions.map((option) => option.value);
  const resourceValues = form.resourceOptions.map((option) => option.value);
  const provinceValues = form.provinceOptions.map((option) => option.value);

  if (!issuerValues.includes(values.issuerAccountId)) errors.issuerAccountId = '请选择有效的发行账户。';
  if (!resourceValues.includes(values.rewardResourceId)) errors.rewardResourceId = '请选择酬劳资源。';
  const rewardQuantity = parsePositiveInteger(values.rewardQuantity);
  if (rewardQuantity === null) errors.rewardQuantity = '酬劳数量必须为不小于 1 的整数。';
  const deadlineMonthIndex = parseMonthIndex(values.deadlineMonthIndex);
  if (deadlineMonthIndex === null) errors.deadlineMonthIndex = '期限月份必须为非负整数（不早于当前月）；不会自动调整输入值。';

  let objective: CreateContractIntent['objective'] | null = null;
  if (values.objectiveKind === 'reach_province') {
    if (!provinceValues.includes(values.targetProvinceId)) errors.targetProvinceId = '请选择目标省份。';
    else objective = { kind: 'reach_province', targetProvinceId: values.targetProvinceId };
  } else {
    const deliverQuantity = parsePositiveInteger(values.deliverQuantity);
    if (!resourceValues.includes(values.resourceId)) errors.resourceId = '请选择交付资源。';
    if (!accountValues.includes(values.destinationAccountId)) errors.destinationAccountId = '请选择交付账户。';
    if (deliverQuantity === null) errors.deliverQuantity = '交付数量必须为不小于 1 的整数。';
    if (resourceValues.includes(values.resourceId) && accountValues.includes(values.destinationAccountId) && deliverQuantity !== null) {
      objective = {
        kind: 'deliver_resource',
        resourceId: values.resourceId,
        quantity: deliverQuantity,
        destinationAccountId: values.destinationAccountId,
      };
    }
  }

  if (Object.keys(errors).length > 0 || objective === null || rewardQuantity === null || deadlineMonthIndex === null) {
    return failedBuild(errors);
  }

  const intent: CreateContractIntent = {
    kind: 'create_contract',
    issuerAccountId: values.issuerAccountId,
    objective,
    deadlineMonthIndex,
    rewardResourceId: values.rewardResourceId,
    rewardQuantity,
  };
  const issuerLabel = optionLabel(form.issuerOptions, values.issuerAccountId);
  const rewardResourceLabel = optionLabel(form.resourceOptions, values.rewardResourceId);
  const objectiveLabel = objective.kind === 'reach_province'
    ? `到达 ${optionLabel(form.provinceOptions, objective.targetProvinceId)}`
    : `交付 ${optionLabel(form.resourceOptions, objective.resourceId)} ×${objective.quantity} 到 ${optionLabel(form.accountOptions, objective.destinationAccountId)}`;

  return {
    ok: true,
    request: {
      id: CONTRACTS_CREATE_DIALOG_ID,
      intent,
      title: `${uiIntentLabel('create_contract')}：${objectiveLabel}`,
      costText: `期限：第 ${deadlineMonthIndex} 月 · 酬劳：${rewardQuantity} ${rewardResourceLabel} · 发行账户：${issuerLabel}。确认后由引擎检查权限并托管酬劳。`,
      action: actionDtoOf(form.submitAction),
    },
  };
}

export function buildTransferRequest(view: ContractsView): ContractsRequestBuild {
  const form = view.transferForm;
  const values = form.values;
  const errors: Record<string, string> = {};
  const accountValues = form.accountOptions.map((option) => option.value);
  const resourceValues = form.resourceOptions.map((option) => option.value);

  if (!accountValues.includes(values.sourceAccountId)) errors.sourceAccountId = '请选择有效的转出账户。';
  if (!accountValues.includes(values.destinationAccountId)) errors.destinationAccountId = '请选择有效的转入账户。';
  if (!resourceValues.includes(values.resourceId)) errors.resourceId = '请选择要转移的资源。';
  const quantity = parsePositiveInteger(values.quantity);
  if (quantity === null) errors.quantity = '数量必须为不小于 1 的整数。';

  if (Object.keys(errors).length > 0 || quantity === null) return failedBuild(errors);

  const intent: TransferResourcesIntent = {
    kind: 'transfer_resources',
    sourceAccountId: values.sourceAccountId,
    destinationAccountId: values.destinationAccountId,
    resourceId: values.resourceId,
    quantity,
  };
  const sourceLabel = optionLabel(form.accountOptions, values.sourceAccountId);
  const destinationLabel = optionLabel(form.accountOptions, values.destinationAccountId);
  const resourceLabel = optionLabel(form.resourceOptions, values.resourceId);

  return {
    ok: true,
    request: {
      id: CONTRACTS_TRANSFER_DIALOG_ID,
      intent,
      title: `${uiIntentLabel('transfer_resources')}：${quantity} ${resourceLabel}`,
      costText: `转出 ${quantity} ${resourceLabel}：从 ${sourceLabel} 至 ${destinationLabel}。账目将在引擎确认后更新。`,
      action: actionDtoOf(form.submitAction),
    },
  };
}

export function buildAcceptContractRequest(view: ContractsView, contractId: string): ContractsConfirmRequest | null {
  const row = view.contracts.find((contract) => contract.contractId === contractId);
  if (row === undefined || !row.canAccept) return null;
  return {
    id: CONTRACTS_ACCEPT_DIALOG_ID,
    intent: { kind: 'accept_contract', contractId },
    title: `${uiIntentLabel('accept_contract')}：${row.objectiveLabel}`,
    costText: `接受合约：${row.objectiveLabel} · 期限：${row.deadlineText} · 酬劳：${row.rewardLabel}。确认后由引擎校验接取资格与目标。`,
    action: actionDtoOf(row.acceptAction),
  };
}

export function buildCancelContractRequest(view: ContractsView, contractId: string): ContractsConfirmRequest | null {
  const row = view.contracts.find((contract) => contract.contractId === contractId);
  if (row === undefined || !row.canCancel) return null;
  return {
    id: CONTRACTS_CANCEL_DIALOG_ID,
    intent: { kind: 'cancel_contract', contractId },
    title: `${uiIntentLabel('cancel_contract')}：${row.objectiveLabel}`,
    costText: `撤销合约：${row.objectiveLabel} · 期限：${row.deadlineText} · 酬劳：${row.rewardLabel}；将按引擎规则结算。`,
    action: actionDtoOf(row.cancelAction),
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

function ActionButton(props: {
  readonly id: string;
  readonly action: ContractsActionView;
  readonly label: string;
  readonly control: string;
  readonly onClick: () => void;
}): ComponentChildren {
  if (props.action.enabled) {
    return (
      <Button id={props.id} variant="primary" control={props.control} onClick={props.onClick}>
        {props.label}
      </Button>
    );
  }
  const disabled: ButtonProps = {
    id: props.id,
    variant: 'primary',
    control: props.control,
    disabled: true,
    disabledReason: props.action.reasonText ?? '当前不可用。',
    children: props.label,
  };
  return <Button {...disabled} />;
}

export default function ContractsPage({ snapshot, actions }: PageProps): ComponentChildren {
  const [controls, setControls] = useState<ContractsControls>(() => defaultContractsControls());
  const [errors, setErrors] = useState<{ readonly create: Readonly<Record<string, string>>; readonly transfer: Readonly<Record<string, string>> }>({
    create: {},
    transfer: {},
  });
  const [readState, setReadState] = useState<ContractsReadState>(() => initialContractsReadState());
  const [provincesInput, setProvincesInput] = useState<ProvincesInput>({ provinces: [], loading: false, error: null });
  const [retryTick, setRetryTick] = useState(0);
  const [dialog, setDialog] = useState<ContractsConfirmRequest | null>(null);
  const requestSeq = useRef(0);

  const session = snapshot.session;
  const query = contractsQuery(snapshot);
  const currentQueryKey = query === null ? null : contractsQueryKey(snapshot, query);
  const revision = session.kind === 'none' ? 0 : session.revision;
  const sessionKey = session.kind === 'none'
    ? 'none'
    : `${session.kind}:${session.epoch}:${session.scope.engine}:${session.scope.worldId}:${session.scope.branchId}`;

  useEffect(() => {
    if (query === null || currentQueryKey === null) return;
    const requestId = ++requestSeq.current;
    setReadState((current) => beginContractsRead(current, { queryKey: currentQueryKey, requestId }));
    let active = true;
    void actions.readDomain(query).then((result) => {
      if (!active) return;
      setReadState((current) => acceptContractsRead(current, { requestId, queryKey: currentQueryKey, result }));
    });
    return () => {
      active = false;
    };
  }, [currentQueryKey, revision, actions, retryTick]);

  useEffect(() => {
    if (session.kind === 'none') {
      setProvincesInput({ provinces: [], loading: false, error: null });
      return;
    }
    let active = true;
    setProvincesInput({ provinces: [], loading: true, error: null });
    void actions.readDomain({ kind: 'map' }).then((result: PortResult<MapDomainDto>) => {
      if (!active) return;
      if (result.ok) {
        setProvincesInput({
          provinces: result.value.provinces.map((province) => ({ id: province.id, label: province.label })),
          loading: false,
          error: null,
        });
      } else {
        setProvincesInput({
          provinces: [],
          loading: false,
          error: {
            code: result.code,
            dataStatus: result.dataStatus,
            message: result.message,
            nextStep: result.nextStep,
          },
        });
      }
    });
    return () => {
      active = false;
    };
  }, [sessionKey, revision, actions, retryTick]);

  const sameQuery = currentQueryKey !== null && readState.queryKey === currentQueryKey;
  const dtoForView = sameQuery ? readState.dto : null;
  const view = contractsView(snapshot, dtoForView, provincesInput, controls);
  const loading = currentQueryKey !== null && (!sameQuery || (readState.phase === 'loading' && dtoForView === null));
  const refreshing = sameQuery && readState.phase === 'loading' && dtoForView !== null;
  const readError = sameQuery ? readState.error : null;
  const stale = sameQuery && readState.stale && dtoForView !== null;

  const retry = (): void => {
    setRetryTick((tick) => tick + 1);
  };
  const updateCreate = (patch: Partial<ContractCreateControls>): void => {
    setControls((current) => ({ ...current, create: { ...current.create, ...patch } }));
    setErrors((current) => ({ ...current, create: {} }));
  };
  const updateTransfer = (patch: Partial<ContractTransferControls>): void => {
    setControls((current) => ({ ...current, transfer: { ...current.transfer, ...patch } }));
    setErrors((current) => ({ ...current, transfer: {} }));
  };

  const submitCreate = (): void => {
    const build = buildCreateContractRequest(view);
    if (!build.ok) {
      setErrors((current) => ({ ...current, create: build.errors }));
      return;
    }
    setErrors((current) => ({ ...current, create: {} }));
    setDialog(build.request);
  };
  const submitTransfer = (): void => {
    const build = buildTransferRequest(view);
    if (!build.ok) {
      setErrors((current) => ({ ...current, transfer: build.errors }));
      return;
    }
    setErrors((current) => ({ ...current, transfer: {} }));
    setDialog(build.request);
  };
  const openAccept = (contractId: string): void => {
    const request = buildAcceptContractRequest(view, contractId);
    if (request !== null) setDialog(request);
  };
  const openCancel = (contractId: string): void => {
    const request = buildCancelContractRequest(view, contractId);
    if (request !== null) setDialog(request);
  };

  const createErrors = errors.create;
  const transferErrors = errors.transfer;

  return (
    <div class="ui-contracts-page">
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
        <Card title={`合约与账目（${view.readOnly.title}）`} class="ui-contracts-readonly">
          <p role="note">{view.readOnly.reason}</p>
        </Card>
      ) : null}

      {view.scopeRejected || view.invalidDto !== null ? (
        <ErrorPanel
          title="合约与账目无法显示"
          message={view.scopeRejected ? '合约数据与当前世界不一致，已拒绝显示。' : (view.invalidDto ?? '合约参数无效。')}
          dataStatus="未改动任何数据。"
          nextStep="请重试读取；若仍不一致，请重新打开存档。"
          code={view.scopeRejected ? 'CONTRACTS_SCOPE_MISMATCH' : 'CONTRACTS_INVALID_DTO'}
          actions={<Button variant="secondary" onClick={retry}>重试</Button>}
        />
      ) : null}

      {readError !== null ? (
        <ErrorPanel
          title="读取合约与账目失败"
          message={readError.message}
          dataStatus={dataStatusText(readError.dataStatus)}
          nextStep={readError.nextStep}
          code={readError.code}
          actions={<Button variant="secondary" onClick={retry}>重试</Button>}
        />
      ) : null}

      {stale ? (
        <p class="ui-contracts-stale" role="status">
          以下为上一次成功读取的合约与账目，不是最新结果。
        </p>
      ) : null}

      {loading ? <ReadSkeleton label="正在读取合约与账目…" /> : null}
      {refreshing ? (
        <p class="ui-contracts-refreshing" role="status" aria-live="polite">
          正在刷新合约与账目…
        </p>
      ) : null}

      {view.listState === 'empty' ? <Empty title={view.emptyTitle} description={view.emptyDescription} /> : null}

      {view.listState === 'ready' ? (
        <ul class="ui-contracts-list">
          {view.contracts.map((contract) => (
            <li key={contract.contractId} class="ui-card ui-contracts-row">
              <h2 class="ui-contracts-row-title">{contract.objectiveLabel}</h2>
              <dl class="ui-contracts-fields">
                <dt>状态</dt>
                <dd>{contract.statusLabel}</dd>
                <dt>期限</dt>
                <dd>{contract.deadlineText}</dd>
                <dt>酬劳</dt>
                <dd>{contract.rewardLabel}</dd>
              </dl>
              <div class="ui-contracts-row-actions">
                {contract.canAccept ? (
                  <ActionButton
                    id={`contracts-accept-${contract.contractId}`}
                    action={contract.acceptAction}
                    label="接受合约"
                    control={CONTRACTS_CONTROLS.accept}
                    onClick={() => openAccept(contract.contractId)}
                  />
                ) : null}
                {contract.canCancel ? (
                  <ActionButton
                    id={`contracts-cancel-${contract.contractId}`}
                    action={contract.cancelAction}
                    label="撤销合约"
                    control={CONTRACTS_CONTROLS.cancel}
                    onClick={() => openCancel(contract.contractId)}
                  />
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}

      {view.hasSession && view.listState !== 'none' ? (
        <Card title="账目" class="ui-contracts-ledger">
          {view.accounts.length === 0 ? (
            <p class="ui-contracts-accounts-empty" role="status">
              {view.accountsEmptyText}
            </p>
          ) : (
            <ul class="ui-contracts-accounts">
              {view.accounts.map((account) => (
                <li key={account.accountId} class="ui-card ui-contracts-account">
                  <p class="ui-contracts-account-label">{account.label}</p>
                  <ul class="ui-contracts-balances">
                    {account.balances.map((balance) => (
                      <li key={balance.resourceId}>
                        {balance.label}：{balance.quantity}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}

      {view.hasSession && view.listState !== 'none' ? (
        <Card title="发布合约" class="ui-contracts-create">
          <div class="ui-field">
            <label class="ui-field-label" for="contracts-create-issuer">
              发行账户
            </label>
            <select
              id="contracts-create-issuer"
              class="ui-field-input"
              value={view.createForm.values.issuerAccountId}
              onChange={(event) => updateCreate({ issuerAccountId: event.currentTarget.value })}
            >
              <option value="">请选择发行账户</option>
              {view.createForm.issuerOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            {createErrors.issuerAccountId !== undefined ? (
              <p class="ui-field-error" role="alert">
                {createErrors.issuerAccountId}
              </p>
            ) : null}
          </div>
          <div class="ui-field">
            <label class="ui-field-label" for="contracts-create-objective-kind">
              合约类型
            </label>
            <select
              id="contracts-create-objective-kind"
              class="ui-field-input"
              value={view.createForm.values.objectiveKind}
              onChange={(event) => updateCreate({
                objectiveKind: event.currentTarget.value === 'deliver_resource' ? 'deliver_resource' : 'reach_province',
              })}
            >
              <option value="reach_province">到达省份</option>
              <option value="deliver_resource">交付资源</option>
            </select>
          </div>
          {view.createForm.values.objectiveKind === 'reach_province' ? (
            <div class="ui-field">
              <label class="ui-field-label" for="contracts-create-target-province">
                目标省份
              </label>
              <select
                id="contracts-create-target-province"
                class="ui-field-input"
                value={view.createForm.values.targetProvinceId}
                onChange={(event) => updateCreate({ targetProvinceId: event.currentTarget.value })}
              >
                <option value="">请选择目标省份</option>
                {view.createForm.provinceOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              {view.createForm.provincesReason !== null ? (
                <p class="ui-field-hint" role="status">
                  {view.createForm.provincesReason}
                </p>
              ) : null}
              {createErrors.targetProvinceId !== undefined ? (
                <p class="ui-field-error" role="alert">
                  {createErrors.targetProvinceId}
                </p>
              ) : null}
            </div>
          ) : (
            <>
              <div class="ui-field">
                <label class="ui-field-label" for="contracts-create-deliver-resource">
                  交付资源
                </label>
                <select
                  id="contracts-create-deliver-resource"
                  class="ui-field-input"
                  value={view.createForm.values.resourceId}
                  onChange={(event) => updateCreate({ resourceId: event.currentTarget.value })}
                >
                  <option value="">请选择交付资源</option>
                  {view.createForm.resourceOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
                {createErrors.resourceId !== undefined ? (
                  <p class="ui-field-error" role="alert">
                    {createErrors.resourceId}
                  </p>
                ) : null}
              </div>
              <Field
                id="contracts-create-deliver-quantity"
                label="交付数量"
                value={view.createForm.values.deliverQuantity}
                onInput={(value) => updateCreate({ deliverQuantity: value })}
                hint="正整数；不会自动调整输入值。"
                error={createErrors.deliverQuantity}
                inputMode="numeric"
              />
              <div class="ui-field">
                <label class="ui-field-label" for="contracts-create-destination-account">
                  交付账户
                </label>
                <select
                  id="contracts-create-destination-account"
                  class="ui-field-input"
                  value={view.createForm.values.destinationAccountId}
                  onChange={(event) => updateCreate({ destinationAccountId: event.currentTarget.value })}
                >
                  <option value="">请选择交付账户</option>
                  {view.createForm.accountOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
                {createErrors.destinationAccountId !== undefined ? (
                  <p class="ui-field-error" role="alert">
                    {createErrors.destinationAccountId}
                  </p>
                ) : null}
              </div>
            </>
          )}
          <Field
            id="contracts-create-deadline"
            label="期限月份（第几月前完成）"
            value={view.createForm.values.deadlineMonthIndex}
            onInput={(value) => updateCreate({ deadlineMonthIndex: value })}
            hint="非负整数月份（不早于当前月）；不会自动调整输入值。"
            error={createErrors.deadlineMonthIndex}
            inputMode="numeric"
          />
          <div class="ui-field">
            <label class="ui-field-label" for="contracts-create-reward-resource">
              酬劳资源
            </label>
            <select
              id="contracts-create-reward-resource"
              class="ui-field-input"
              value={view.createForm.values.rewardResourceId}
              onChange={(event) => updateCreate({ rewardResourceId: event.currentTarget.value })}
            >
              <option value="">请选择酬劳资源</option>
              {view.createForm.resourceOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            {createErrors.rewardResourceId !== undefined ? (
              <p class="ui-field-error" role="alert">
                {createErrors.rewardResourceId}
              </p>
            ) : null}
          </div>
          <Field
            id="contracts-create-reward-quantity"
            label="酬劳数量"
            value={view.createForm.values.rewardQuantity}
            onInput={(value) => updateCreate({ rewardQuantity: value })}
            hint="正整数；不会自动调整输入值。"
            error={createErrors.rewardQuantity}
            inputMode="numeric"
          />
          <p class="ui-contracts-create-summary" role="status">
            {`期限：第 ${view.createForm.values.deadlineMonthIndex.trim() || '未填'} 月 · 酬劳数量：${view.createForm.values.rewardQuantity.trim() || '未填'}（确认前会再次显示成本与期限）`}
          </p>
          <ActionButton
            id="contracts-create-submit"
            action={view.createForm.submitAction}
            label="发布合约"
            control={CONTRACTS_CONTROLS.create}
            onClick={submitCreate}
          />
        </Card>
      ) : null}

      {view.hasSession && view.listState !== 'none' ? (
        <Card title="转移资源" class="ui-contracts-transfer">
          <div class="ui-field">
            <label class="ui-field-label" for="contracts-transfer-source">
              转出账户
            </label>
            <select
              id="contracts-transfer-source"
              class="ui-field-input"
              value={view.transferForm.values.sourceAccountId}
              onChange={(event) => updateTransfer({ sourceAccountId: event.currentTarget.value })}
            >
              <option value="">请选择转出账户</option>
              {view.transferForm.accountOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            {transferErrors.sourceAccountId !== undefined ? (
              <p class="ui-field-error" role="alert">
                {transferErrors.sourceAccountId}
              </p>
            ) : null}
          </div>
          <div class="ui-field">
            <label class="ui-field-label" for="contracts-transfer-destination">
              转入账户
            </label>
            <select
              id="contracts-transfer-destination"
              class="ui-field-input"
              value={view.transferForm.values.destinationAccountId}
              onChange={(event) => updateTransfer({ destinationAccountId: event.currentTarget.value })}
            >
              <option value="">请选择转入账户</option>
              {view.transferForm.accountOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            {transferErrors.destinationAccountId !== undefined ? (
              <p class="ui-field-error" role="alert">
                {transferErrors.destinationAccountId}
              </p>
            ) : null}
          </div>
          <div class="ui-field">
            <label class="ui-field-label" for="contracts-transfer-resource">
              资源
            </label>
            <select
              id="contracts-transfer-resource"
              class="ui-field-input"
              value={view.transferForm.values.resourceId}
              onChange={(event) => updateTransfer({ resourceId: event.currentTarget.value })}
            >
              <option value="">请选择资源</option>
              {view.transferForm.resourceOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            {transferErrors.resourceId !== undefined ? (
              <p class="ui-field-error" role="alert">
                {transferErrors.resourceId}
              </p>
            ) : null}
          </div>
          <Field
            id="contracts-transfer-quantity"
            label="转移数量"
            value={view.transferForm.values.quantity}
            onInput={(value) => updateTransfer({ quantity: value })}
            hint="正整数；不会自动调整输入值。"
            error={transferErrors.quantity}
            inputMode="numeric"
          />
          <ActionButton
            id="contracts-transfer-submit"
            action={view.transferForm.submitAction}
            label="转移资源"
            control={CONTRACTS_CONTROLS.transfer}
            onClick={submitTransfer}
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
