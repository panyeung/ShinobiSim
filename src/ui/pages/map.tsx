/**
 * M11 map page (地图) — design §5.6, §6, B03.
 *
 * Pure view-model plus a thin preact wrapper. The page reads the M6 `map`
 * domain DTO (and the `contracts` DTO for accepted-contract travel options),
 * renders an original inline SVG of the eight provinces next to a
 * keyboard-equivalent radio list fed by the same `MapView.provinces` array, and
 * never imports three.js or any legacy renderer. Action availability and odds
 * come only from the DTO `actions` list and the shared intent-dialog preflight
 * (never re-derived here). M9 worlds render the same map read-only and explain
 * the forbidden reason.
 */
import type { ComponentChildren, TargetedKeyboardEvent } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import { uiIntentLabel } from '../adapters/labels';
import type { DataStatus, PortResult } from '../adapters/port';
import type {
  ContractDto,
  ContractsDomainDto,
  DomainActionDto,
  DomainQuery,
  MapDomainDto,
  MapProvinceDto,
} from '../domains';
import type { PageProps, SessionScope, UiSnapshot } from '../model';
import type { UiIntent } from '../intents';
import { Button, type ButtonProps } from '../parts/button';
import { Card } from '../parts/card';
import { Empty } from '../parts/empty';
import { ErrorPanel } from '../parts/error-panel';
import { IntentDialog } from '../parts/intent-dialog';
import './map.css';

export const MAP_SVG_WIDTH = 780;
export const MAP_SVG_HEIGHT = 500;

/** Fixed, original SVG layout slots for the eight provinces (index order). */
export const MAP_PROVINCE_SLOTS: readonly { readonly x: number; readonly y: number }[] = [
  { x: 120, y: 92 },
  { x: 300, y: 62 },
  { x: 500, y: 96 },
  { x: 676, y: 156 },
  { x: 628, y: 356 },
  { x: 440, y: 420 },
  { x: 236, y: 392 },
  { x: 96, y: 296 },
];

export const MAP_FREE_TRAVEL_DIALOG_ID = 'map-free-travel-dialog';
export const MAP_CONTRACT_TRAVEL_DIALOG_ID = 'map-contract-travel-dialog';

/** Stable browser-smoke control locators from the M11 action ledger. */
export const MAP_CONTROLS = Object.freeze({
  freeTravel: 'map.travel.free-submit',
  contractTravel: 'map.travel.contract-submit',
} as const);

const EMPTY_TITLE = '地图暂无省份数据';
const EMPTY_DESCRIPTION = '当前世界没有可显示的省份或路线；请先重新打开存档或推进月份后再查看。';
const READ_ONLY_REASON = '当前是「标准与传承」世界：地图只读，不能发起自由旅行或合约行程；请另开「生涯与天下」世界进行旅行与合约行动。';

export interface MapControls {
  readonly selectedProvinceId: string | null;
  readonly selectedContractId: string | null;
}

export interface ReadErrorView {
  readonly code: string;
  readonly dataStatus: DataStatus;
  readonly message: string;
  readonly nextStep: string;
}

export interface MapSessionErrorView {
  readonly code: string;
  readonly message: string;
  readonly dataStatusText: string;
  readonly nextStep: string;
}

export interface MapReadState {
  readonly requestId: number;
  readonly queryKey: string;
  readonly acceptedRequestId: number;
  readonly phase: 'idle' | 'loading' | 'ready' | 'error';
  readonly dto: MapDomainDto | null;
  readonly error: ReadErrorView | null;
  readonly stale: boolean;
}

export interface MapReadBegin {
  readonly queryKey: string;
  readonly requestId: number;
}

export interface MapReadOutcome {
  readonly requestId: number;
  readonly queryKey: string;
  readonly result: PortResult<MapDomainDto>;
}

export interface MapProvinceView {
  readonly id: string;
  readonly label: string;
  readonly selected: boolean;
  readonly controlledPresent: boolean;
  readonly livingCharacters: number;
  readonly adjacentProvinceIds: readonly string[];
  readonly adjacentLabels: readonly string[];
  readonly x: number;
  readonly y: number;
}

export interface MapRouteView {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

export interface MapActionView {
  readonly kind: string;
  readonly enabled: boolean;
  readonly reason: string | null;
  /** Visible disabled reason (always text, never a hover tooltip); null when enabled. */
  readonly reasonText: string | null;
}

export interface MapActiveTravelView {
  readonly kindLabel: string;
  readonly destinationLabel: string;
  readonly contractLabel: string | null;
  readonly remainingText: string;
}

export interface MapContractOption {
  readonly contractId: string;
  readonly label: string;
  readonly objectiveLabel: string;
  readonly deadlineMonthIndex: number;
  readonly deadlineText: string;
}

export interface MapReadOnlyView {
  readonly title: string;
  readonly reason: string;
}

export interface MapView {
  readonly hasSession: boolean;
  readonly sessionError: MapSessionErrorView | null;
  readonly scopeRejected: boolean;
  readonly invalidDto: string | null;
  readonly listState: 'none' | 'empty' | 'ready';
  readonly emptyTitle: string;
  readonly emptyDescription: string;
  readonly readOnly: MapReadOnlyView | null;
  readonly provinces: readonly MapProvinceView[];
  readonly routes: readonly MapRouteView[];
  readonly selectedProvinceId: string | null;
  readonly selectedProvince: MapProvinceView | null;
  readonly controlledProvinceLabel: string | null;
  readonly svgWidth: number;
  readonly svgHeight: number;
  readonly activeTravel: MapActiveTravelView | null;
  readonly freeTravelAction: MapActionView;
  readonly contractTravelAction: MapActionView;
  readonly acceptedContracts: readonly MapContractOption[];
  readonly selectedContractId: string | null;
  readonly selectedContract: MapContractOption | null;
  readonly contractOptionsReason: string | null;
  readonly operationRunning: boolean;
  readonly writeGateReason: string | null;
}

export interface MapConfirmRequest {
  readonly id: string;
  readonly intent: UiIntent;
  readonly title: string;
  readonly costText: string;
  readonly action: DomainActionDto;
}

export interface ContractsInput {
  readonly dto: ContractsDomainDto | null;
  readonly error: ReadErrorView | null;
}

export function defaultMapControls(): MapControls {
  return { selectedProvinceId: null, selectedContractId: null };
}

export function initialMapReadState(): MapReadState {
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

export function beginMapRead(state: MapReadState, input: MapReadBegin): MapReadState {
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

export function acceptMapRead(state: MapReadState, outcome: MapReadOutcome): MapReadState {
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

export function mapQuery(snapshot: UiSnapshot, controls: MapControls): DomainQuery<'map'> | null {
  if (snapshot.session.kind === 'none') return null;
  return controls.selectedProvinceId === null
    ? { kind: 'map' }
    : { kind: 'map', targetId: controls.selectedProvinceId };
}

export function mapQueryKey(snapshot: UiSnapshot, query: DomainQuery<'map'>): string | null {
  const session = snapshot.session;
  if (session.kind === 'none') return null;
  const scope: SessionScope = session.scope;
  return JSON.stringify([
    'map',
    session.kind,
    session.epoch,
    scope.engine,
    scope.worldId,
    scope.branchId,
    query.targetId ?? '',
  ]);
}

export function selectMapProvince(
  controls: MapControls,
  provinceId: string | null,
  provinces: readonly MapProvinceDto[],
): MapControls {
  if (provinceId === null) return { ...controls, selectedProvinceId: null };
  if (!provinces.some((province) => province.id === provinceId)) return controls;
  return { ...controls, selectedProvinceId: provinceId };
}

export function selectMapContract(
  controls: MapControls,
  contractId: string | null,
  contracts: readonly ContractDto[],
): MapControls {
  if (contractId === null) return { ...controls, selectedContractId: null };
  const accepted = contracts.some((contract) => contract.contractId === contractId && contract.status === 'accepted');
  if (!accepted) return controls;
  return { ...controls, selectedContractId: contractId };
}

export function mapFreeTravelConfirmTarget(): string {
  return MAP_FREE_TRAVEL_DIALOG_ID;
}

export function mapWriteGateReason(snapshot: UiSnapshot): string | null {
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

function disabledAction(kind: string, reason: string): MapActionView {
  return { kind, enabled: false, reason, reasonText: reason };
}

function actionView(
  action: DomainActionDto | undefined,
  fallbackKind: string,
  gateReason: string | null,
  completenessReason: string | null,
): MapActionView {
  if (gateReason !== null) return disabledAction(fallbackKind, gateReason);
  if (action === undefined) return disabledAction(fallbackKind, '本次读取未提供该行动，暂不能执行。');
  if (!action.enabled || action.reason !== null) {
    return disabledAction(action.kind, action.reason ?? '当前无法执行该行动。');
  }
  if (completenessReason !== null) return disabledAction(action.kind, completenessReason);
  return { kind: action.kind, enabled: true, reason: null, reasonText: null };
}

function sameScope(left: SessionScope, right: SessionScope): boolean {
  return left.engine === right.engine && left.worldId === right.worldId && left.branchId === right.branchId;
}

function validateMapDto(dto: MapDomainDto): string | null {
  if (!Array.isArray(dto.provinces)) return '地图省份列表无效，已拒绝显示。';
  if (!Array.isArray(dto.actions)) return '地图行动列表无效，已拒绝显示。';
  if (dto.controlledProvinceId !== null && typeof dto.controlledProvinceId !== 'string') {
    return '地图当前所在省份无效，已拒绝显示。';
  }
  for (const province of dto.provinces) {
    if (typeof province !== 'object' || province === null
      || typeof province.id !== 'string' || province.id.length === 0
      || typeof province.label !== 'string' || province.label.length === 0
      || !Array.isArray(province.adjacentProvinceIds)) {
      return '地图省份内容无效，已拒绝显示。';
    }
  }
  return null;
}

function sessionErrorView(): MapSessionErrorView {
  return {
    code: 'NOT_OPENED',
    message: '尚未打开世界，无法读取地图。',
    dataStatusText: '未改动任何数据。',
    nextStep: '请先创建、继续或导入一个世界。',
  };
}

function baseMapView(hasSession: boolean, sessionError: MapSessionErrorView | null): MapView {
  return {
    hasSession,
    sessionError,
    scopeRejected: false,
    invalidDto: null,
    listState: 'none',
    emptyTitle: EMPTY_TITLE,
    emptyDescription: EMPTY_DESCRIPTION,
    readOnly: null,
    provinces: [],
    routes: [],
    selectedProvinceId: null,
    selectedProvince: null,
    controlledProvinceLabel: null,
    svgWidth: MAP_SVG_WIDTH,
    svgHeight: MAP_SVG_HEIGHT,
    activeTravel: null,
    freeTravelAction: disabledAction('start_free_travel', '尚未读取地图。'),
    contractTravelAction: disabledAction('start_travel', '尚未读取地图。'),
    acceptedContracts: [],
    selectedContractId: null,
    selectedContract: null,
    contractOptionsReason: null,
    operationRunning: false,
    writeGateReason: null,
  };
}

function provinceSlot(index: number): { readonly x: number; readonly y: number } {
  const slot = MAP_PROVINCE_SLOTS[index % MAP_PROVINCE_SLOTS.length]!;
  return slot;
}

function acceptedContractsOf(contractsInput: ContractsInput): readonly MapContractOption[] {
  const contracts = contractsInput.dto?.contracts ?? [];
  return contracts
    .filter((contract) => contract.status === 'accepted')
    .map((contract) => ({
      contractId: contract.contractId,
      label: `${contract.objectiveLabel}（${contract.statusLabel}）`,
      objectiveLabel: contract.objectiveLabel,
      deadlineMonthIndex: contract.deadlineMonthIndex,
      deadlineText: `第 ${contract.deadlineMonthIndex} 月`,
    }));
}

function contractOptionsReasonOf(
  contractsInput: ContractsInput,
  accepted: readonly MapContractOption[],
  selected: MapContractOption | null,
): string | null {
  if (contractsInput.error !== null) {
    return `读取合约列表失败：${contractsInput.error.message} 合约行程暂不可用。`;
  }
  if (contractsInput.dto === null) return '正在读取合约列表；读取完成前不能选择合约行程。';
  if (accepted.length === 0) return '没有已接受的合约可启程；请先在合约页接受合约。';
  if (selected === null) return '请选择已接受的合约。';
  return null;
}

function activeTravelOf(dto: MapDomainDto, contractsInput: ContractsInput): MapActiveTravelView | null {
  if (dto.activeTravel === null) return null;
  const travel = dto.activeTravel;
  const contract = travel.contractId === null
    ? null
    : contractsInput.dto?.contracts.find((entry) => entry.contractId === travel.contractId) ?? null;
  return {
    kindLabel: travel.kind === 'contract' ? '合约行程' : '自由旅行',
    destinationLabel: travel.destinationLabel,
    contractLabel: travel.contractId === null ? null : (contract?.objectiveLabel ?? '已关联合约'),
    remainingText: travel.remainingMonths === null ? '用时由路线决定' : `剩余 ${travel.remainingMonths} 个月`,
  };
}

export function mapView(
  snapshot: UiSnapshot,
  dto: MapDomainDto | null,
  contractsInput: ContractsInput,
  controls: MapControls,
): MapView {
  const session = snapshot.session;
  if (session.kind === 'none') {
    return baseMapView(false, sessionErrorView());
  }
  const readOnly = session.kind === 'm9'
    ? { title: '只读', reason: READ_ONLY_REASON }
    : null;
  if (dto === null) {
    return { ...baseMapView(true, null), readOnly };
  }
  if (dto.scope === null || !sameScope(dto.scope, session.scope)) {
    return { ...baseMapView(true, null), readOnly, scopeRejected: true };
  }
  const invalid = validateMapDto(dto);
  if (invalid !== null) {
    return { ...baseMapView(true, null), readOnly, invalidDto: invalid };
  }

  const selectedProvinceId = controls.selectedProvinceId !== null
    && dto.provinces.some((province) => province.id === controls.selectedProvinceId)
    ? controls.selectedProvinceId
    : null;
  const labels = new Map(dto.provinces.map((province) => [province.id, province.label]));
  const provinces: MapProvinceView[] = dto.provinces.map((province, index) => {
    const slot = provinceSlot(index);
    return {
      id: province.id,
      label: province.label,
      selected: province.id === selectedProvinceId,
      controlledPresent: province.controlledPresent === true,
      livingCharacters: Number.isFinite(province.livingCharacters) ? province.livingCharacters : 0,
      adjacentProvinceIds: [...province.adjacentProvinceIds],
      adjacentLabels: province.adjacentProvinceIds.map((id) => labels.get(id) ?? '未知省份'),
      x: slot.x,
      y: slot.y,
    };
  });
  const indexById = new Map(provinces.map((province, index) => [province.id, index]));
  const routes: MapRouteView[] = [];
  for (const province of provinces) {
    const fromIndex = indexById.get(province.id);
    if (fromIndex === undefined) continue;
    for (const adjacentId of province.adjacentProvinceIds) {
      const toIndex = indexById.get(adjacentId);
      if (toIndex === undefined || toIndex <= fromIndex) continue;
      const other = provinces[toIndex];
      if (other === undefined) continue;
      routes.push({
        id: `${province.id}->${other.id}`,
        from: province.id,
        to: other.id,
        x1: province.x,
        y1: province.y,
        x2: other.x,
        y2: other.y,
      });
    }
  }
  const selectedProvince = provinces.find((province) => province.id === selectedProvinceId) ?? null;
  const controlledProvince = dto.controlledProvinceId === null
    ? provinces.find((province) => province.controlledPresent) ?? null
    : provinces.find((province) => province.id === dto.controlledProvinceId) ?? null;
  const freeActionDto = dto.actions.find((action) => action.kind === 'start_free_travel');
  const contractActionDto = dto.actions.find((action) => action.kind === 'start_travel');

  const acceptedContracts = acceptedContractsOf(contractsInput);
  const selectedContract = acceptedContracts.find((contract) => contract.contractId === controls.selectedContractId) ?? null;
  const contractOptionsReason = contractOptionsReasonOf(contractsInput, acceptedContracts, selectedContract);

  const gateReason = mapWriteGateReason(snapshot);
  const freeTravelAction = actionView(
    freeActionDto,
    'start_free_travel',
    gateReason,
    selectedProvince === null ? '请选择目的地省份。' : null,
  );
  const contractCompleteness = selectedContract === null ? '请选择已接受的合约。' : null;
  const contractTravelAction = actionView(contractActionDto, 'start_travel', gateReason, contractCompleteness);

  return {
    hasSession: true,
    sessionError: null,
    scopeRejected: false,
    invalidDto: null,
    listState: provinces.length === 0 ? 'empty' : 'ready',
    emptyTitle: EMPTY_TITLE,
    emptyDescription: EMPTY_DESCRIPTION,
    readOnly,
    provinces,
    routes,
    selectedProvinceId,
    selectedProvince,
    controlledProvinceLabel: controlledProvince?.label ?? null,
    svgWidth: MAP_SVG_WIDTH,
    svgHeight: MAP_SVG_HEIGHT,
    activeTravel: activeTravelOf(dto, contractsInput),
    freeTravelAction,
    contractTravelAction,
    acceptedContracts,
    selectedContractId: selectedContract?.contractId ?? null,
    selectedContract,
    contractOptionsReason,
    operationRunning: snapshot.operation.status === 'running',
    writeGateReason: gateReason,
  };
}

function actionDtoOf(action: MapActionView): DomainActionDto {
  return { kind: action.kind, enabled: action.enabled, reason: action.reason };
}

export function buildMapFreeTravelRequest(view: MapView): MapConfirmRequest | null {
  const destination = view.selectedProvince;
  if (destination === null) return null;
  return {
    id: MAP_FREE_TRAVEL_DIALOG_ID,
    intent: { kind: 'start_free_travel', destinationProvinceId: destination.id },
    title: `${uiIntentLabel('start_free_travel')}：${destination.label}`,
    costText: `前往 ${destination.label}：出发后占用行动直至抵达（用时由引擎按当前所在地与目的地路线决定，期间不能开始其它活动）。`,
    action: actionDtoOf(view.freeTravelAction),
  };
}

export function buildMapContractTravelRequest(view: MapView): MapConfirmRequest | null {
  const contract = view.selectedContract;
  if (contract === null) return null;
  return {
    id: MAP_CONTRACT_TRAVEL_DIALOG_ID,
    intent: { kind: 'start_travel', contractId: contract.contractId },
    title: `合约行程：${contract.objectiveLabel}`,
    costText: `按合约「${contract.objectiveLabel}」启程：占用行动直至抵达，期限为${contract.deadlineText}。`,
    action: actionDtoOf(view.contractTravelAction),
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
  readonly action: MapActionView;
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

export default function MapPage({ snapshot, actions }: PageProps): ComponentChildren {
  const [controls, setControls] = useState<MapControls>(() => defaultMapControls());
  const [readState, setReadState] = useState<MapReadState>(() => initialMapReadState());
  const [contractsDto, setContractsDto] = useState<ContractsDomainDto | null>(null);
  const [contractsError, setContractsError] = useState<ReadErrorView | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const [dialog, setDialog] = useState<MapConfirmRequest | null>(null);
  const requestSeq = useRef(0);

  const session = snapshot.session;
  const query = mapQuery(snapshot, controls);
  const currentQueryKey = query === null ? null : mapQueryKey(snapshot, query);
  const revision = session.kind === 'none' ? 0 : session.revision;
  const sessionKey = session.kind === 'none'
    ? 'none'
    : `${session.kind}:${session.epoch}:${session.scope.engine}:${session.scope.worldId}:${session.scope.branchId}`;

  useEffect(() => {
    if (query === null || currentQueryKey === null) return;
    const requestId = ++requestSeq.current;
    setReadState((current) => beginMapRead(current, { queryKey: currentQueryKey, requestId }));
    let active = true;
    void actions.readDomain(query).then((result) => {
      if (!active) return;
      setReadState((current) => acceptMapRead(current, { requestId, queryKey: currentQueryKey, result }));
    });
    return () => {
      active = false;
    };
  }, [currentQueryKey, revision, actions, retryTick]);

  useEffect(() => {
    if (session.kind === 'none') {
      setContractsDto(null);
      setContractsError(null);
      return;
    }
    let active = true;
    setContractsDto(null);
    setContractsError(null);
    void actions.readDomain({ kind: 'contracts' }).then((result) => {
      if (!active) return;
      if (result.ok) {
        setContractsDto(result.value);
        setContractsError(null);
      } else {
        setContractsError({
          code: result.code,
          dataStatus: result.dataStatus,
          message: result.message,
          nextStep: result.nextStep,
        });
      }
    });
    return () => {
      active = false;
    };
  }, [sessionKey, revision, actions, retryTick]);

  const sameQuery = currentQueryKey !== null && readState.queryKey === currentQueryKey;
  const dtoForView = sameQuery ? readState.dto : null;
  const view = mapView(snapshot, dtoForView, { dto: contractsDto, error: contractsError }, controls);
  const loading = currentQueryKey !== null && (!sameQuery || (readState.phase === 'loading' && dtoForView === null));
  const refreshing = sameQuery && readState.phase === 'loading' && dtoForView !== null;
  const readError = sameQuery ? readState.error : null;
  const stale = sameQuery && readState.stale && dtoForView !== null;

  useEffect(() => {
    if (dtoForView === null || dtoForView.controlledProvinceId === null) return;
    const controlledId = dtoForView.controlledProvinceId;
    if (!dtoForView.provinces.some((province) => province.id === controlledId)) return;
    setControls((current) => (current.selectedProvinceId !== null ? current : { ...current, selectedProvinceId: controlledId }));
  }, [dtoForView]);

  const retry = (): void => {
    setRetryTick((tick) => tick + 1);
  };
  const selectProvince = (provinceId: string): void => {
    const provinces = dtoForView?.provinces ?? [];
    setControls((current) => selectMapProvince(current, provinceId, provinces));
  };
  const handleProvinceKeyDown = (event: TargetedKeyboardEvent<SVGGElement>, provinceId: string): void => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    selectProvince(provinceId);
  };
  const selectContract = (contractId: string): void => {
    const contracts = contractsDto?.contracts ?? [];
    setControls((current) => selectMapContract(current, contractId, contracts));
  };

  const openFreeTravel = (): void => {
    const request = buildMapFreeTravelRequest(view);
    if (request !== null) setDialog(request);
  };
  const openContractTravel = (): void => {
    const request = buildMapContractTravelRequest(view);
    if (request !== null) setDialog(request);
  };

  return (
    <div class="ui-map-page">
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
        <Card title={`地图（${view.readOnly.title}）`} class="ui-map-readonly">
          <p role="note">{view.readOnly.reason}</p>
        </Card>
      ) : null}

      {view.scopeRejected || view.invalidDto !== null ? (
        <ErrorPanel
          title="地图无法显示"
          message={view.scopeRejected ? '地图数据与当前世界不一致，已拒绝显示。' : (view.invalidDto ?? '地图参数无效。')}
          dataStatus="未改动任何数据。"
          nextStep="请重试读取；若仍不一致，请重新打开存档。"
          code={view.scopeRejected ? 'MAP_SCOPE_MISMATCH' : 'MAP_INVALID_DTO'}
          actions={<Button variant="secondary" onClick={retry}>重试</Button>}
        />
      ) : null}

      {readError !== null ? (
        <ErrorPanel
          title="读取地图失败"
          message={readError.message}
          dataStatus={dataStatusText(readError.dataStatus)}
          nextStep={readError.nextStep}
          code={readError.code}
          actions={<Button variant="secondary" onClick={retry}>重试</Button>}
        />
      ) : null}

      {stale ? (
        <p class="ui-map-stale" role="status">
          以下为上一次成功读取的地图，不是最新结果。
        </p>
      ) : null}

      {loading ? <ReadSkeleton label="正在读取地图…" /> : null}
      {refreshing ? (
        <p class="ui-map-refreshing" role="status" aria-live="polite">
          正在刷新地图…
        </p>
      ) : null}

      {view.listState === 'empty' ? (
        <Empty title={view.emptyTitle} description={view.emptyDescription} />
      ) : null}

      {view.listState === 'ready' ? (
        <Card title="八省地图" subtitle="点击地图上的省份，或在下方列表用方向键与空格选择目的地；两处选择保持同步。">
          <svg
            class="ui-map-svg"
            viewBox={`0 0 ${view.svgWidth} ${view.svgHeight}`}
            role="group"
            aria-label="八省地图（SVG）"
          >
            {view.routes.map((route) => (
              <line
                key={route.id}
                class="ui-map-route"
                x1={route.x1}
                y1={route.y1}
                x2={route.x2}
                y2={route.y2}
              />
            ))}
            {view.provinces.map((province) => (
              <g
                key={province.id}
                class={province.selected ? 'ui-map-node ui-map-node-selected' : 'ui-map-node'}
                role="button"
                tabindex={0}
                aria-pressed={province.selected ? 'true' : 'false'}
                aria-label={`${province.label}${province.selected ? '（已选）' : ''}`}
                onClick={() => selectProvince(province.id)}
                onKeyDown={(event) => handleProvinceKeyDown(event, province.id)}
              >
                <circle class="ui-map-node-dot" cx={province.x} cy={province.y} r={34} />
                <text class="ui-map-node-label" x={province.x} y={province.y + 5} text-anchor="middle">
                  {province.label}
                </text>
                {province.controlledPresent ? (
                  <text class="ui-map-node-you" x={province.x} y={province.y + 54} text-anchor="middle">
                    当前所在
                  </text>
                ) : null}
              </g>
            ))}
          </svg>

          <fieldset class="ui-map-list" aria-label="省份列表（键盘等价）">
            <legend class="ui-map-list-legend">省份列表（键盘等价）</legend>
            {view.provinces.map((province) => (
              <label class="ui-map-list-item" key={province.id} for={`map-province-${province.id}`}>
                <input
                  id={`map-province-${province.id}`}
                  type="radio"
                  name="map-province"
                  value={province.id}
                  checked={province.selected}
                  onChange={() => selectProvince(province.id)}
                />
                <span class="ui-map-list-label">
                  {province.label}
                  {province.controlledPresent ? '（当前所在）' : ''}
                  {` · 在世 ${province.livingCharacters} 人`}
                </span>
              </label>
            ))}
          </fieldset>
          <p class="ui-map-adjacency" role="status">
            {view.selectedProvince === null
              ? '尚未选择目的地省份。'
              : `${view.selectedProvince.label}相邻：${view.selectedProvince.adjacentLabels.join('、') || '无记录'}。`}
          </p>
          {view.controlledProvinceLabel !== null ? (
            <p class="ui-map-location">当前所在地：{view.controlledProvinceLabel}</p>
          ) : null}
        </Card>
      ) : null}

      {view.activeTravel !== null ? (
        <Card title="进行中的旅行" class="ui-map-active-travel">
          <p>
            {view.activeTravel.kindLabel}前往 {view.activeTravel.destinationLabel}
            {view.activeTravel.contractLabel !== null ? `（合约：${view.activeTravel.contractLabel}）` : ''} · {view.activeTravel.remainingText}
          </p>
        </Card>
      ) : null}

      {view.contractOptionsReason !== null && view.hasSession ? (
        <p class="ui-map-contract-reason" role="status">
          {view.contractOptionsReason}
        </p>
      ) : null}

      {view.hasSession && view.listState !== 'none' ? (
        <Card title="旅行" class="ui-map-travel-actions">
          <div class="ui-map-action-row">
            <ActionButton
              id="map-free-travel-open"
              action={view.freeTravelAction}
              label="自由旅行"
              control={MAP_CONTROLS.freeTravel}
              onClick={openFreeTravel}
            />
            <span class="ui-map-action-target">
              {view.selectedProvince === null ? '未选择目的地' : `目的地：${view.selectedProvince.label}`}
            </span>
          </div>

          <fieldset class="ui-map-contract-list" aria-label="已接受的合约行程">
            <legend class="ui-map-list-legend">合约行程（已接受的合约）</legend>
            {view.acceptedContracts.length === 0 ? (
              <p class="ui-map-contract-empty" role="status">
                {view.contractOptionsReason ?? '没有已接受的合约可启程。'}
              </p>
            ) : (
              view.acceptedContracts.map((contract) => (
                <label class="ui-map-list-item" key={contract.contractId} for={`map-contract-${contract.contractId}`}>
                  <input
                    id={`map-contract-${contract.contractId}`}
                    type="radio"
                    name="map-contract"
                    value={contract.contractId}
                    checked={contract.contractId === view.selectedContractId}
                    onChange={() => selectContract(contract.contractId)}
                  />
                  <span class="ui-map-list-label">
                    {contract.objectiveLabel} · 期限{contract.deadlineText}
                  </span>
                </label>
              ))
            )}
          </fieldset>
          <div class="ui-map-action-row">
            <ActionButton
              id="map-contract-travel-open"
              action={view.contractTravelAction}
              label="按合约启程"
              control={MAP_CONTROLS.contractTravel}
              onClick={openContractTravel}
            />
            <span class="ui-map-action-target">
              {view.selectedContract === null ? '未选择合约' : `合约：${view.selectedContract.objectiveLabel}`}
            </span>
          </div>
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
