/**
 * M11 chronicle page (编年史/事件) — design §6, D57; card M11-U1.
 *
 * Filters (month range, person, type, page size) are applied through the
 * worker read query, so paging over the complete archive neither repeats nor
 * omits entries; changing any filter resets to page 0. The pure view-model
 * `chronicleView` projects a page DTO together with the archive gap
 * (`archiveFloor`/`legacyUnavailable`) and never presents the archive as
 * complete. Diagnostic/LOG-like event types are filtered out of the ordinary
 * narrative view.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import type { DataStatus, PortResult } from '../adapters/port';
import type {
  ChroniclePageDto,
  ChroniclePageQuery,
  NarrativeEventDto,
  PageProps,
  SessionScope,
  UiSnapshot,
} from '../model';
import type { ButtonProps } from '../parts/button';
import { Button } from '../parts/button';
import { Card } from '../parts/card';
import { Empty } from '../parts/empty';
import { ErrorPanel } from '../parts/error-panel';
import { Field } from '../parts/field';
import './chronicle.css';

export const CHRONICLE_DEFAULT_PAGE_SIZE = 25;
export const CHRONICLE_MAX_PAGE_SIZE = 50;
export const CHRONICLE_PAGE_SIZE_OPTIONS: readonly number[] = [10, CHRONICLE_DEFAULT_PAGE_SIZE, CHRONICLE_MAX_PAGE_SIZE];

const CHRONICLE_TOKEN_MAX_LENGTH = 64;

const EVENT_TYPE_LABELS: Readonly<Record<string, string>> = {
  month_advanced: '月份推进',
  character_initialized: '角色初始化',
  goal_selected: '目标选择',
  activity_started: '活动开始',
  skill_progressed: '技能进展',
  travel_edge_arrived: '行程抵达',
  activity_completed: '活动完成',
  goal_cycle_completed: '目标周期完成',
  world_migrated: '世界迁移',
  world_upgraded: '世界升级',
  character_born: '角色诞生',
  parentage_established: '亲属关系建立',
  relationship_changed: '关系变化',
  relationship_effect_skipped: '关系效果跳过',
  education_started: '教育开始',
  education_progressed: '教育进展',
  education_completed: '教育完成',
  mentor_link_skipped: '导师关系跳过',
  character_died: '角色死亡',
  activity_interrupted: '活动中断',
  legacy_focus_changed: '焦点角色变更',
  contract_created: '契约创建',
  contract_accepted: '契约接受',
  contract_completed: '契约完成',
  contract_cancelled: '契约取消',
  contract_failed: '契约失败',
  contract_settled: '契约结算',
  contract_delivery_progressed: '契约交付进展',
  settlement_month_settled: '聚落月度结算',
  resources_transferred: '资源转移',
  controlled_character_changed: '受控角色变更',
  office_vacated: '职位空缺',
  office_filled: '职位任命',
  delegation_granted: '委托授权',
  delegation_revoked: '委托撤销',
  combat_encounter_started: '战斗开始',
  combat_round_resolved: '回合结算',
  combat_injury_applied: '战斗受伤',
  combat_capture_created: '俘虏形成',
  combat_encounter_resolved: '战斗结束',
  injury_recovered: '伤势恢复',
  captive_escape_succeeded: '俘虏逃脱成功',
  captive_escape_failed: '俘虏逃脱失败',
  captive_released: '俘虏释放',
  clan_leader_changed: '家族首领变更',
  conflict_avoided: '避免冲突',
  sandbox_settings_changed: '沙盒设置变更',
  training_started: '训练开始',
  free_travel_started: '自由旅行开始',
  nation_formed: '国家建立',
  knowledge_invented: '知识发明',
  ruin_discovered: '遗迹发现',
  creature_sighted: '异兽目击',
  artifact_recorded: '神器记录',
  rule_fired: '规则触发',
};

export const CHRONICLE_EVENT_TYPE_OPTIONS: readonly { readonly value: string; readonly label: string }[] =
  Object.entries(EVENT_TYPE_LABELS).map(([value, label]) => ({ value, label }));

const EMPTY_TITLE = '没有符合条件的事件记录';

export interface ChronicleControls {
  readonly monthFrom: string;
  readonly monthTo: string;
  readonly characterId: string;
  readonly type: string;
  readonly page: number;
  readonly pageSize: number;
}

export type ChronicleQueryBuild =
  | { readonly ok: true; readonly query: ChroniclePageQuery }
  | { readonly ok: false; readonly reason: string };

export interface ChronicleFilterView {
  readonly monthFrom: number | null;
  readonly monthTo: number | null;
  readonly hasCharacter: boolean;
  readonly typeLabel: string | null;
  readonly active: boolean;
  readonly summaryText: string;
}

export interface ChronicleEventView {
  readonly key: string;
  readonly month: number;
  readonly monthText: string;
  readonly title: string;
  readonly detail: string;
}

export interface ChroniclePersonOption {
  readonly value: string;
  readonly label: string;
}

export interface ChronicleArchiveGapView {
  readonly archiveFloor: number;
  readonly legacyUnavailable: number;
  readonly hasGap: boolean;
  readonly noticeText: string;
  readonly floorText: string;
  readonly legacyText: string | null;
}

export interface ChronicleSessionErrorView {
  readonly code: string;
  readonly message: string;
  readonly dataStatusText: string;
  readonly nextStep: string;
}

export interface ChronicleView {
  readonly hasSession: boolean;
  readonly sessionError: ChronicleSessionErrorView | null;
  readonly listState: 'none' | 'empty' | 'ready';
  readonly scopeRejected: boolean;
  readonly invalidDto: string | null;
  readonly events: readonly ChronicleEventView[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
  readonly totalPages: number;
  readonly hasPrev: boolean;
  readonly hasNext: boolean;
  readonly pageText: string | null;
  readonly rangeText: string | null;
  readonly archiveGap: ChronicleArchiveGapView | null;
  readonly filters: ChronicleFilterView | null;
  readonly emptyTitle: string;
  readonly emptyDescription: string;
  readonly canResetFilters: boolean;
  readonly personOptions: readonly ChroniclePersonOption[];
}

export interface ReadErrorView {
  readonly code: string;
  readonly dataStatus: DataStatus;
  readonly message: string;
  readonly nextStep: string;
}

export interface ChronicleReadState {
  readonly requestId: number;
  readonly queryKey: string;
  readonly acceptedRequestId: number;
  readonly phase: 'idle' | 'loading' | 'ready' | 'error';
  readonly page: ChroniclePageDto | null;
  readonly error: ReadErrorView | null;
  readonly stale: boolean;
}

export interface ChronicleReadBegin {
  readonly queryKey: string;
  readonly requestId: number;
}

export interface ChronicleReadOutcome {
  readonly requestId: number;
  readonly queryKey: string;
  readonly result: PortResult<ChroniclePageDto>;
}

export function defaultChronicleControls(): ChronicleControls {
  return {
    monthFrom: '',
    monthTo: '',
    characterId: '',
    type: '',
    page: 0,
    pageSize: CHRONICLE_DEFAULT_PAGE_SIZE,
  };
}

export function resetChronicleFilters(): ChronicleControls {
  return defaultChronicleControls();
}

export type ChronicleFilterPatch = Partial<Pick<ChronicleControls, 'monthFrom' | 'monthTo' | 'characterId' | 'type' | 'pageSize'>>;

/** Any filter (or page size) change returns to the first page of the complete archive. */
export function applyChronicleFilter(controls: ChronicleControls, patch: ChronicleFilterPatch): ChronicleControls {
  return { ...controls, ...patch, page: 0 };
}

export function nextChroniclePage(controls: ChronicleControls): ChronicleControls {
  return { ...controls, page: controls.page + 1 };
}

export function prevChroniclePage(controls: ChronicleControls): ChronicleControls {
  return { ...controls, page: Math.max(0, controls.page - 1) };
}

type MonthParse = { readonly ok: true; readonly value: number | null } | { readonly ok: false; readonly reason: string };

function parseMonthInput(raw: string, fieldLabel: string): MonthParse {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (text.length === 0) return { ok: true, value: null };
  if (!/^\d+$/.test(text)) {
    return { ok: false, reason: `${fieldLabel}必须为非负整数月份；不会自动调整输入值。` };
  }
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < 0) {
    return { ok: false, reason: `${fieldLabel}必须为非负整数月份；不会自动调整输入值。` };
  }
  return { ok: true, value };
}

export function buildChronicleQuery(controls: ChronicleControls): ChronicleQueryBuild {
  if (typeof controls.page !== 'number' || !Number.isSafeInteger(controls.page) || controls.page < 0) {
    return { ok: false, reason: '页码必须为不小于 0 的整数。' };
  }
  const pageSize = controls.pageSize;
  if (typeof pageSize !== 'number' || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > CHRONICLE_MAX_PAGE_SIZE) {
    return { ok: false, reason: `每页条数必须为 1 到 ${CHRONICLE_MAX_PAGE_SIZE} 的整数。` };
  }
  const monthFrom = parseMonthInput(controls.monthFrom, '起始月');
  if (!monthFrom.ok) return monthFrom;
  const monthTo = parseMonthInput(controls.monthTo, '结束月');
  if (!monthTo.ok) return monthTo;
  if (monthFrom.value !== null && monthTo.value !== null && monthFrom.value > monthTo.value) {
    return { ok: false, reason: '起始月不得晚于结束月。' };
  }
  const characterId = typeof controls.characterId === 'string' ? controls.characterId.trim() : '';
  if (characterId.length > CHRONICLE_TOKEN_MAX_LENGTH) {
    return { ok: false, reason: `人物筛选不得超过 ${CHRONICLE_TOKEN_MAX_LENGTH} 个字符。` };
  }
  const type = typeof controls.type === 'string' ? controls.type.trim() : '';
  if (type.length > CHRONICLE_TOKEN_MAX_LENGTH) {
    return { ok: false, reason: `类型筛选不得超过 ${CHRONICLE_TOKEN_MAX_LENGTH} 个字符。` };
  }
  return {
    ok: true,
    query: {
      page: controls.page,
      pageSize,
      ...(monthFrom.value !== null ? { monthFrom: monthFrom.value } : {}),
      ...(monthTo.value !== null ? { monthTo: monthTo.value } : {}),
      ...(characterId.length > 0 ? { characterId } : {}),
      ...(type.length > 0 ? { type } : {}),
    },
  };
}

export function chronicleQueryKey(snapshot: UiSnapshot, query: ChroniclePageQuery): string | null {
  const session = snapshot.session;
  if (session.kind === 'none') return null;
  const scope = session.scope;
  return JSON.stringify([
    session.kind,
    session.epoch,
    scope.engine,
    scope.worldId,
    scope.branchId,
    query.page,
    query.pageSize,
    query.monthFrom ?? null,
    query.monthTo ?? null,
    query.characterId ?? '',
    query.type ?? '',
  ]);
}

export function initialChronicleReadState(): ChronicleReadState {
  return {
    requestId: 0,
    queryKey: '',
    acceptedRequestId: 0,
    phase: 'idle',
    page: null,
    error: null,
    stale: false,
  };
}

export function beginChronicleRead(state: ChronicleReadState, input: ChronicleReadBegin): ChronicleReadState {
  const sameQuery = state.queryKey !== '' && state.queryKey === input.queryKey;
  return {
    requestId: input.requestId,
    queryKey: input.queryKey,
    acceptedRequestId: state.acceptedRequestId,
    phase: 'loading',
    page: sameQuery ? state.page : null,
    error: null,
    stale: sameQuery ? state.stale : false,
  };
}

export function acceptChronicleRead(state: ChronicleReadState, outcome: ChronicleReadOutcome): ChronicleReadState {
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
      stale: state.page !== null,
    };
  }
  return {
    ...state,
    acceptedRequestId: outcome.requestId,
    phase: 'ready',
    page: result.value,
    error: null,
    stale: false,
  };
}

function sameScope(left: SessionScope, right: SessionScope): boolean {
  return left.engine === right.engine && left.worldId === right.worldId && left.branchId === right.branchId;
}

function isDiagnosticEvent(event: NarrativeEventDto): boolean {
  const type = typeof event.type === 'string' ? event.type : '';
  return /^(log|debug|diagnostic|trace)([_:]|$)/i.test(type);
}

function typeLabelOf(raw: string | null): string | null {
  if (raw === null || raw.length === 0) return null;
  return EVENT_TYPE_LABELS[raw] ?? '其他事件';
}

function filterViewOf(page: ChroniclePageDto): ChronicleFilterView {
  const hasCharacter = page.characterId !== null && page.characterId.length > 0;
  const typeLabel = typeLabelOf(page.type);
  const parts: string[] = [];
  if (page.monthFrom !== null || page.monthTo !== null) {
    const fromText = page.monthFrom !== null ? `第 ${page.monthFrom} 月` : '最早';
    const toText = page.monthTo !== null ? `第 ${page.monthTo} 月` : '最新';
    parts.push(`月份：${fromText} 至 ${toText}`);
  }
  if (hasCharacter) parts.push('人物：已筛选');
  if (typeLabel !== null) parts.push(`类型：${typeLabel}`);
  return {
    monthFrom: page.monthFrom,
    monthTo: page.monthTo,
    hasCharacter,
    typeLabel,
    active: parts.length > 0,
    summaryText: parts.length > 0 ? parts.join(' · ') : '未设置筛选',
  };
}

function archiveGapViewOf(page: ChroniclePageDto): ChronicleArchiveGapView {
  const floor = page.archiveFloor;
  const legacy = page.legacyUnavailable;
  const parts: string[] = [];
  if (floor > 1) {
    parts.push(`档案缺档：第 1 月至第 ${floor - 1} 月（共 ${floor - 1} 个月）的早期档案不可用；自第 ${floor} 月起可查。`);
  }
  if (legacy > 0) {
    parts.push(`另有 ${legacy} 条旧版事件在本版本中不可用。`);
  }
  if (parts.length === 0) {
    parts.push(`档案覆盖：自第 ${floor} 月起可查；未记录缺档范围。`);
  }
  return {
    archiveFloor: floor,
    legacyUnavailable: legacy,
    hasGap: floor > 1 || legacy > 0,
    noticeText: parts.join(' '),
    floorText: `可查档案起点：第 ${floor} 月`,
    legacyText: legacy > 0 ? `旧版不可用事件：${legacy} 条` : null,
  };
}

function personOptionsOf(snapshot: UiSnapshot, page: ChroniclePageDto | null): readonly ChroniclePersonOption[] {
  const options: ChroniclePersonOption[] = [{ value: '', label: '全部人物' }];
  const seen = new Set<string>();
  let unnamedCount = 0;
  const controlled = snapshot.session.kind === 'none' ? null : snapshot.session.dashboard.controlledCharacter;
  const add = (characterId: string, knownName: string | null): void => {
    if (characterId.length === 0 || seen.has(characterId)) return;
    seen.add(characterId);
    const name = knownName !== null && knownName.trim().length > 0 ? knownName.trim() : null;
    if (name !== null) {
      options.push({ value: characterId, label: name });
      return;
    }
    unnamedCount += 1;
    options.push({ value: characterId, label: `未记录人物（第 ${unnamedCount} 位）` });
  };
  if (controlled !== null) add(controlled.characterId, controlled.name);
  if (page !== null) {
    for (const event of page.items) {
      for (const characterId of event.characterIds) {
        const knownName = controlled !== null && controlled.characterId === characterId ? controlled.name : null;
        add(characterId, knownName);
      }
    }
    if (page.characterId !== null && page.characterId.length > 0) add(page.characterId, null);
  }
  return options;
}

function validatePageDto(page: ChroniclePageDto): string | null {
  if (typeof page.page !== 'number' || !Number.isSafeInteger(page.page) || page.page < 0) {
    return '编年史页码无效，已拒绝显示。';
  }
  if (typeof page.pageSize !== 'number' || !Number.isInteger(page.pageSize) || page.pageSize < 1 || page.pageSize > CHRONICLE_MAX_PAGE_SIZE) {
    return `编年史每页条数必须为 1 到 ${CHRONICLE_MAX_PAGE_SIZE} 的整数，已拒绝显示。`;
  }
  if (typeof page.total !== 'number' || !Number.isSafeInteger(page.total) || page.total < 0) {
    return '编年史总数无效，已拒绝显示。';
  }
  if (!Array.isArray(page.items)) return '编年史列表内容无效，已拒绝显示。';
  for (const field of [page.monthFrom, page.monthTo]) {
    if (field !== null && (typeof field !== 'number' || !Number.isSafeInteger(field) || field < 0)) {
      return '编年史月份范围无效，已拒绝显示。';
    }
  }
  if (typeof page.archiveFloor !== 'number' || !Number.isSafeInteger(page.archiveFloor) || page.archiveFloor < 0) {
    return '编年史档案起点无效，已拒绝显示。';
  }
  if (typeof page.legacyUnavailable !== 'number' || !Number.isSafeInteger(page.legacyUnavailable) || page.legacyUnavailable < 0) {
    return '编年史缺档计数无效，已拒绝显示。';
  }
  return null;
}

function baseChronicleView(
  snapshot: UiSnapshot,
  hasSession: boolean,
  sessionError: ChronicleSessionErrorView | null,
): ChronicleView {
  return {
    hasSession,
    sessionError,
    listState: 'none',
    scopeRejected: false,
    invalidDto: null,
    events: [],
    total: 0,
    page: 0,
    pageSize: CHRONICLE_DEFAULT_PAGE_SIZE,
    totalPages: 0,
    hasPrev: false,
    hasNext: false,
    pageText: null,
    rangeText: null,
    archiveGap: null,
    filters: null,
    emptyTitle: EMPTY_TITLE,
    emptyDescription: '可以重置筛选条件，查看全部可查档案。',
    canResetFilters: false,
    personOptions: personOptionsOf(snapshot, null),
  };
}

export function chronicleView(snapshot: UiSnapshot, page: ChroniclePageDto | null): ChronicleView {
  const session = snapshot.session;
  if (session.kind === 'none') {
    return baseChronicleView(snapshot, false, {
      code: 'NOT_OPENED',
      message: '尚未打开世界，无法读取编年史。',
      dataStatusText: '未改动任何数据。',
      nextStep: '请先创建、继续或导入一个世界。',
    });
  }
  if (page === null) return baseChronicleView(snapshot, true, null);

  const invalid = validatePageDto(page);
  if (invalid !== null) {
    return { ...baseChronicleView(snapshot, true, null), invalidDto: invalid };
  }
  if (!sameScope(page.scope, session.scope)) {
    return { ...baseChronicleView(snapshot, true, null), scopeRejected: true };
  }

  const filters = filterViewOf(page);
  const archiveGap = archiveGapViewOf(page);
  const events = page.items
    .filter((event) => !isDiagnosticEvent(event))
    .map((event) => ({
      key: event.eventId,
      month: event.month,
      monthText: `第 ${event.month} 月`,
      title: event.title,
      detail: event.detail,
    }));
  const totalPages = Math.max(1, Math.ceil(page.total / page.pageSize));
  const pageText = `第 ${page.page + 1} 页 / 共 ${totalPages} 页（共 ${page.total} 条）`;
  const windowStart = page.page * page.pageSize + 1;
  const windowEnd = Math.min(page.total, (page.page + 1) * page.pageSize);
  const rangeText = page.total > 0 && windowStart <= windowEnd
    ? `第 ${windowStart}–${windowEnd} 条 / 共 ${page.total} 条`
    : null;
  const listState = events.length === 0 ? 'empty' : 'ready';
  return {
    hasSession: true,
    sessionError: null,
    listState,
    scopeRejected: false,
    invalidDto: null,
    events,
    total: page.total,
    page: page.page,
    pageSize: page.pageSize,
    totalPages,
    hasPrev: page.page > 0,
    hasNext: page.hasNext === true,
    pageText,
    rangeText,
    archiveGap,
    filters,
    emptyTitle: EMPTY_TITLE,
    emptyDescription: filters.active
      ? '可以重置筛选条件，查看全部可查档案。'
      : '档案中还没有可显示的叙事事件。',
    canResetFilters: listState === 'empty' && filters.active,
    personOptions: personOptionsOf(snapshot, page),
  };
}

function controlsSummaryOf(controls: ChronicleControls): string {
  const parts: string[] = [];
  const from = controls.monthFrom.trim();
  const to = controls.monthTo.trim();
  if (from.length > 0 || to.length > 0) {
    const fromText = from.length === 0 ? '最早' : (/^\d+$/.test(from) ? `第 ${from} 月` : '待修正');
    const toText = to.length === 0 ? '最新' : (/^\d+$/.test(to) ? `第 ${to} 月` : '待修正');
    parts.push(`月份：${fromText} 至 ${toText}`);
  }
  if (controls.characterId.trim().length > 0) parts.push('人物：已筛选');
  const typeLabel = typeLabelOf(controls.type.trim().length > 0 ? controls.type.trim() : null);
  if (typeLabel !== null) parts.push(`类型：${typeLabel}`);
  return parts.length > 0 ? parts.join(' · ') : '未设置筛选';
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

export default function ChroniclePage({ snapshot, actions }: PageProps): ComponentChildren {
  const [controls, setControls] = useState<ChronicleControls>(() => defaultChronicleControls());
  const [readState, setReadState] = useState<ChronicleReadState>(() => initialChronicleReadState());
  const [retryTick, setRetryTick] = useState(0);
  const requestSeq = useRef(0);

  const queryBuild = buildChronicleQuery(controls);
  const session = snapshot.session;
  const currentQueryKey = queryBuild.ok ? chronicleQueryKey(snapshot, queryBuild.query) : null;
  const revision = session.kind === 'none' ? 0 : session.revision;

  useEffect(() => {
    if (!queryBuild.ok || currentQueryKey === null) return;
    const requestId = ++requestSeq.current;
    setReadState((current) => beginChronicleRead(current, { queryKey: currentQueryKey, requestId }));
    let active = true;
    void actions.readChronicle(queryBuild.query).then((result) => {
      if (!active) return;
      setReadState((current) => acceptChronicleRead(current, { requestId, queryKey: currentQueryKey, result }));
    });
    return () => {
      active = false;
    };
  }, [currentQueryKey, revision, actions, retryTick]);

  const sameQuery = currentQueryKey !== null && readState.queryKey === currentQueryKey;
  const pageForView = sameQuery ? readState.page : null;
  const view = chronicleView(snapshot, pageForView);
  const validationError = queryBuild.ok ? null : queryBuild.reason;
  const loading = currentQueryKey !== null && (!sameQuery || (readState.phase === 'loading' && pageForView === null));
  const refreshing = sameQuery && readState.phase === 'loading' && pageForView !== null;
  const readError = sameQuery ? readState.error : null;
  const stale = sameQuery && readState.stale && pageForView !== null;

  const retry = (): void => {
    setRetryTick((tick) => tick + 1);
  };
  const updateFilter = (patch: Partial<Pick<ChronicleControls, 'monthFrom' | 'monthTo' | 'characterId' | 'type' | 'pageSize'>>): void => {
    setControls((current) => applyChronicleFilter(current, patch));
  };
  const reset = (): void => {
    setControls(resetChronicleFilters());
  };

  const pageSettled = view.pageText !== null && view.page === controls.page && !loading && !refreshing;
  const canPrev = controls.page > 0;
  const canNext = pageSettled && view.hasNext;
  const nextDisabledReason = pageSettled ? '已经是最后一页。' : '正在读取页面，请稍候。';
  const prevProps: ButtonProps = canPrev
    ? { id: 'chronicle-prev', variant: 'secondary', onClick: () => setControls((c) => prevChroniclePage(c)), children: '上一页' }
    : { id: 'chronicle-prev', variant: 'secondary', disabled: true, disabledReason: '已经是第一页。', children: '上一页' };
  const nextProps: ButtonProps = canNext
    ? { id: 'chronicle-next', variant: 'secondary', onClick: () => setControls((c) => nextChroniclePage(c)), children: '下一页' }
    : { id: 'chronicle-next', variant: 'secondary', disabled: true, disabledReason: nextDisabledReason, children: '下一页' };

  const personOptions = controls.characterId.length === 0
    || view.personOptions.some((option) => option.value === controls.characterId)
    ? view.personOptions
    : [...view.personOptions, { value: controls.characterId, label: '当前筛选人物' }];

  const monthFromError = validationError !== null && validationError.includes('起始月') ? validationError : undefined;
  const monthToError = validationError !== null && validationError.includes('结束月') ? validationError : undefined;
  const generalError = validationError !== null && monthFromError === undefined && monthToError === undefined
    ? validationError
    : null;

  return (
    <div class="ui-chronicle">
      <Card title="编年史筛选">
        <details class="ui-chronicle-filters">
          <summary class="ui-chronicle-filters-summary">
            {`筛选条件：${controlsSummaryOf(controls)}`}
          </summary>
          <div class="ui-chronicle-filters-body">
            <Field
              id="chronicle-month-from"
              label="起始月"
              value={controls.monthFrom}
              onInput={(value) => updateFilter({ monthFrom: value })}
              hint="非负整数月份；留空表示不限。"
              error={monthFromError}
              inputMode="numeric"
            />
            <Field
              id="chronicle-month-to"
              label="结束月"
              value={controls.monthTo}
              onInput={(value) => updateFilter({ monthTo: value })}
              hint="非负整数月份；留空表示不限。"
              error={monthToError}
              inputMode="numeric"
            />
            <div class="ui-field">
              <label class="ui-field-label" for="chronicle-person">
                人物
              </label>
              <select
                id="chronicle-person"
                class="ui-field-input"
                value={controls.characterId}
                onChange={(event) => updateFilter({ characterId: event.currentTarget.value })}
              >
                {personOptions.map((option) => (
                  <option key={option.value.length > 0 ? option.value : '__all__'} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
            <div class="ui-field">
              <label class="ui-field-label" for="chronicle-type">
                类型
              </label>
              <select
                id="chronicle-type"
                class="ui-field-input"
                value={controls.type}
                onChange={(event) => updateFilter({ type: event.currentTarget.value })}
              >
                <option value="">全部类型</option>
                {CHRONICLE_EVENT_TYPE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
            <div class="ui-field">
              <label class="ui-field-label" for="chronicle-page-size">
                每页条数
              </label>
              <select
                id="chronicle-page-size"
                class="ui-field-input"
                value={String(controls.pageSize)}
                onChange={(event) => {
                  const value = Number(event.currentTarget.value);
                  if (!Number.isInteger(value) || value < 1 || value > CHRONICLE_MAX_PAGE_SIZE) return;
                  updateFilter({ pageSize: value });
                }}
              >
                {CHRONICLE_PAGE_SIZE_OPTIONS.map((option) => (
                  <option key={option} value={String(option)}>
                    {`${option} 条`}
                  </option>
                ))}
              </select>
            </div>
            {generalError !== null ? (
              <p class="ui-field-error" role="alert">
                {generalError}
              </p>
            ) : null}
            <div class="ui-chronicle-filter-actions">
              <Button id="chronicle-reset-filters" variant="secondary" onClick={reset}>
                重置筛选
              </Button>
            </div>
          </div>
        </details>
      </Card>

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
          title="编年史无法显示"
          message={view.scopeRejected ? '编年史数据与当前世界不一致，已拒绝显示。' : (view.invalidDto ?? '编年史参数无效。')}
          dataStatus="未改动任何数据。"
          nextStep="请重试读取；若仍不一致，请重新打开存档。"
          code={view.scopeRejected ? 'CHRONICLE_SCOPE_MISMATCH' : 'CHRONICLE_INVALID_DTO'}
          actions={<Button variant="secondary" onClick={retry}>重试</Button>}
        />
      ) : null}

      {readError !== null ? (
        <ErrorPanel
          title="读取编年史失败"
          message={readError.message}
          dataStatus={dataStatusText(readError.dataStatus)}
          nextStep={readError.nextStep}
          code={readError.code}
          actions={<Button variant="secondary" onClick={retry}>重试</Button>}
        />
      ) : null}

      {stale ? (
        <p class="ui-stale-note" role="status">
          以下为上一次成功读取的内容，不是最新结果。
        </p>
      ) : null}

      {validationError !== null ? (
        <p class="ui-chronicle-invalid" role="status">
          筛选条件无效，未发起读取。
        </p>
      ) : null}

      {loading ? <ReadSkeleton label="正在读取编年史…" /> : null}
      {refreshing ? (
        <p class="ui-refresh-note" role="status" aria-live="polite">
          正在刷新编年史…
        </p>
      ) : null}

      {view.archiveGap !== null ? (
        <section class="ui-card ui-chronicle-gap" aria-label="档案范围">
          <h2 class="ui-card-title">档案范围</h2>
          <p class="ui-chronicle-gap-notice">{view.archiveGap.noticeText}</p>
          <p class="ui-chronicle-gap-floor">{view.archiveGap.floorText}</p>
          {view.archiveGap.legacyText !== null ? (
            <p class="ui-chronicle-gap-legacy">{view.archiveGap.legacyText}</p>
          ) : null}
        </section>
      ) : null}

      {!loading && view.listState === 'ready' ? (
        <ul class="ui-chronicle-list">
          {view.events.map((event) => (
            <li key={event.key} class="ui-card ui-chronicle-event">
              <h2 class="ui-chronicle-event-title">
                {event.monthText} · {event.title}
              </h2>
              <details class="ui-chronicle-event-details">
                <summary>查看详情</summary>
                <p>{event.detail}</p>
              </details>
            </li>
          ))}
        </ul>
      ) : null}

      {!loading && view.listState === 'empty' ? (
        <Empty
          title={view.emptyTitle}
          description={view.emptyDescription}
          action={view.canResetFilters ? <Button variant="secondary" onClick={reset}>重置筛选</Button> : undefined}
        />
      ) : null}

      {view.listState !== 'none' ? (
        <nav class="ui-pagination" aria-label="编年史分页">
          <Button {...prevProps} />
          <p class="ui-pagination-text">{view.pageText ?? '正在读取页码…'}</p>
          <Button {...nextProps} />
          {view.rangeText !== null ? <p class="ui-pagination-text">{view.rangeText}</p> : null}
        </nav>
      ) : null}
    </div>
  );
}
