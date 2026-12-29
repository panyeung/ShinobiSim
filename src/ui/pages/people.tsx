/**
 * M11 people page (人物) — design §6, D57; card M11-U1.
 *
 * Pages only read through `actions.readPeople`; loading/error/pagination/input
 * live in component-local state and never touch the URL, Route or store. The
 * pure view-model (`peopleView`) and request bookkeeping helpers are exported
 * for node tests: a monotonically increasing request id discards late
 * out-of-order responses, a query change clears old projections, and a failed
 * refresh of the same query keeps the previous projection marked not-latest.
 * The list shows basic profiles only and links the controlled character's
 * categorized biography (skills and relationships) on the person page.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import type { DataStatus, PortResult } from '../adapters/port';
import type {
  PageProps,
  PeoplePageDto,
  PeoplePageQuery,
  PersonSummaryDto,
  SessionScope,
  UiSnapshot,
} from '../model';
import type { ButtonProps } from '../parts/button';
import { Button } from '../parts/button';
import { Card } from '../parts/card';
import { Empty } from '../parts/empty';
import { ErrorPanel } from '../parts/error-panel';
import { Field } from '../parts/field';
import { PersonLink } from '../parts/person-link';
import './people.css';

export const PEOPLE_DEFAULT_PAGE_SIZE = 25;
export const PEOPLE_MAX_PAGE_SIZE = 50;
export const PEOPLE_SEARCH_MAX_LENGTH = 128;

const PEOPLE_PAGE_SIZE_OPTIONS: readonly number[] = [10, PEOPLE_DEFAULT_PAGE_SIZE, PEOPLE_MAX_PAGE_SIZE];
const EMPTY_TITLE = '没有找到符合条件的人物';
const EMPTY_DESCRIPTION = '可以清除搜索词或在世筛选，再查看全部人物。';

export interface PeopleControls {
  readonly search: string;
  readonly aliveOnly: boolean;
  readonly page: number;
  readonly pageSize: number;
}

export type PeopleQueryBuild =
  | { readonly ok: true; readonly query: PeoplePageQuery }
  | { readonly ok: false; readonly reason: string };

export interface PeopleFilterView {
  readonly searchText: string;
  readonly searchActive: boolean;
  readonly aliveOnly: boolean;
  readonly aliveOnlyLabel: string;
  readonly hasActiveFilters: boolean;
  readonly summaryText: string;
}

export interface PeopleRowView {
  readonly characterId: string;
  readonly name: string | null;
  readonly ageMonths: number;
  readonly ageText: string;
  readonly locationName: string;
  readonly professionText: string;
  readonly healthText: string;
  readonly lifeStatusLabel: string;
}

export interface PeopleSessionErrorView {
  readonly code: string;
  readonly message: string;
  readonly dataStatusText: string;
  readonly nextStep: string;
}

export interface PeopleBiographyLinkView {
  readonly characterId: string;
  readonly name: string | null;
  readonly label: string;
  readonly hint: string;
}

export interface PeopleView {
  readonly hasSession: boolean;
  readonly sessionError: PeopleSessionErrorView | null;
  readonly controlledLink: PeopleBiographyLinkView | null;
  readonly listState: 'none' | 'empty' | 'ready';
  readonly scopeRejected: boolean;
  readonly invalidDto: string | null;
  readonly rows: readonly PeopleRowView[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
  readonly totalPages: number;
  readonly hasPrev: boolean;
  readonly hasNext: boolean;
  readonly pageText: string | null;
  readonly emptyTitle: string;
  readonly emptyDescription: string;
  readonly canResetFilters: boolean;
}

export interface ReadErrorView {
  readonly code: string;
  readonly dataStatus: DataStatus;
  readonly message: string;
  readonly nextStep: string;
}

export interface PeopleReadState {
  readonly requestId: number;
  readonly queryKey: string;
  readonly acceptedRequestId: number;
  readonly phase: 'idle' | 'loading' | 'ready' | 'error';
  readonly page: PeoplePageDto | null;
  readonly error: ReadErrorView | null;
  readonly stale: boolean;
}

export interface PeopleReadBegin {
  readonly queryKey: string;
  readonly requestId: number;
}

export interface PeopleReadOutcome {
  readonly requestId: number;
  readonly queryKey: string;
  readonly result: PortResult<PeoplePageDto>;
}

export function defaultPeopleControls(): PeopleControls {
  return { search: '', aliveOnly: false, page: 0, pageSize: PEOPLE_DEFAULT_PAGE_SIZE };
}

export function buildPeopleQuery(controls: PeopleControls): PeopleQueryBuild {
  const page = controls.page;
  if (typeof page !== 'number' || !Number.isSafeInteger(page) || page < 0) {
    return { ok: false, reason: '页码必须为不小于 0 的整数。' };
  }
  const pageSize = controls.pageSize;
  if (typeof pageSize !== 'number' || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > PEOPLE_MAX_PAGE_SIZE) {
    return { ok: false, reason: `每页条数必须为 1 到 ${PEOPLE_MAX_PAGE_SIZE} 的整数。` };
  }
  if (typeof controls.aliveOnly !== 'boolean') {
    return { ok: false, reason: '在世筛选必须为布尔值。' };
  }
  const rawSearch = typeof controls.search === 'string' ? controls.search : '';
  const search = rawSearch.trim();
  if (search.length > PEOPLE_SEARCH_MAX_LENGTH) {
    return { ok: false, reason: `搜索词不得超过 ${PEOPLE_SEARCH_MAX_LENGTH} 个字符。` };
  }
  return {
    ok: true,
    query: {
      page,
      pageSize,
      ...(search.length > 0 ? { search } : {}),
      ...(controls.aliveOnly ? { aliveOnly: true } : {}),
    },
  };
}

export function peopleFilterState(controls: { readonly search: string; readonly aliveOnly: boolean }): PeopleFilterView {
  const searchText = typeof controls.search === 'string' ? controls.search.trim() : '';
  const searchActive = searchText.length > 0;
  const aliveOnly = controls.aliveOnly === true;
  const aliveOnlyLabel = aliveOnly ? '仅显示在世人物' : '显示全部人物';
  const parts: string[] = [];
  if (searchActive) parts.push(`搜索：${searchText}`);
  if (aliveOnly) parts.push('仅显示在世人物');
  const hasActiveFilters = parts.length > 0;
  return {
    searchText,
    searchActive,
    aliveOnly,
    aliveOnlyLabel,
    hasActiveFilters,
    summaryText: hasActiveFilters ? parts.join(' · ') : '未设置筛选',
  };
}

export function peopleQueryKey(snapshot: UiSnapshot, query: PeoplePageQuery): string | null {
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
    query.search ?? '',
    query.aliveOnly === true,
  ]);
}

export function initialPeopleReadState(): PeopleReadState {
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

export function beginPeopleRead(state: PeopleReadState, input: PeopleReadBegin): PeopleReadState {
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

export function acceptPeopleRead(state: PeopleReadState, outcome: PeopleReadOutcome): PeopleReadState {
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

function trimmedName(name: string): string | null {
  const text = typeof name === 'string' ? name.trim() : '';
  return text.length > 0 ? text : null;
}

function formatAgeText(ageMonths: number): string {
  if (!Number.isFinite(ageMonths) || ageMonths < 0) return '年龄未记录';
  const months = Math.floor(ageMonths);
  if (months < 12) return `${months} 个月`;
  return `${Math.floor(months / 12)} 岁`;
}

function formatHealth(health: PersonSummaryDto['health']): string {
  const captive = health.captive ? ' · 被俘' : '';
  return `体力 ${health.vitality} · 精力 ${health.energy} · 伤势 ${health.injuryCount}${captive}`;
}

function rowOf(item: PersonSummaryDto): PeopleRowView {
  return {
    characterId: item.characterId,
    name: trimmedName(item.name),
    ageMonths: item.ageMonths,
    ageText: formatAgeText(item.ageMonths),
    locationName: item.locationName,
    professionText: item.professionLabel ?? '未记录职业',
    healthText: formatHealth(item.health),
    lifeStatusLabel: item.lifeStatus === 'deceased' ? '已故' : '在世',
  };
}

function validatePageDto(page: PeoplePageDto): string | null {
  if (typeof page.page !== 'number' || !Number.isSafeInteger(page.page) || page.page < 0) {
    return '人物列表页码无效，已拒绝显示。';
  }
  if (typeof page.pageSize !== 'number' || !Number.isInteger(page.pageSize) || page.pageSize < 1 || page.pageSize > PEOPLE_MAX_PAGE_SIZE) {
    return `人物列表每页条数必须为 1 到 ${PEOPLE_MAX_PAGE_SIZE} 的整数，已拒绝显示。`;
  }
  if (typeof page.total !== 'number' || !Number.isSafeInteger(page.total) || page.total < 0) {
    return '人物列表总数无效，已拒绝显示。';
  }
  if (!Array.isArray(page.items)) {
    return '人物列表内容无效，已拒绝显示。';
  }
  return null;
}

function controlledLinkOf(snapshot: UiSnapshot): PeopleBiographyLinkView | null {
  const session = snapshot.session;
  if (session.kind === 'none') return null;
  const controlled = session.dashboard.controlledCharacter;
  if (controlled === null) return null;
  return {
    characterId: controlled.characterId,
    name: trimmedName(controlled.name),
    label: '查看分类传记、技能与关系',
    hint: '人物列表只显示基础档案；打开人物页可查看基本档案、技能、关系与生平结局。',
  };
}

function basePeopleView(hasSession: boolean, sessionError: PeopleSessionErrorView | null): PeopleView {
  return {
    hasSession,
    sessionError,
    controlledLink: null,
    listState: 'none',
    scopeRejected: false,
    invalidDto: null,
    rows: [],
    total: 0,
    page: 0,
    pageSize: PEOPLE_DEFAULT_PAGE_SIZE,
    totalPages: 0,
    hasPrev: false,
    hasNext: false,
    pageText: null,
    emptyTitle: EMPTY_TITLE,
    emptyDescription: EMPTY_DESCRIPTION,
    canResetFilters: false,
  };
}

export function peopleView(snapshot: UiSnapshot, page: PeoplePageDto | null): PeopleView {
  const session = snapshot.session;
  if (session.kind === 'none') {
    return basePeopleView(false, {
      code: 'NOT_OPENED',
      message: '尚未打开世界，无法读取人物列表。',
      dataStatusText: '未改动任何数据。',
      nextStep: '请先创建、继续或导入一个世界。',
    });
  }
  if (page === null) return { ...basePeopleView(true, null), controlledLink: controlledLinkOf(snapshot) };

  const invalid = validatePageDto(page);
  if (invalid !== null) {
    return { ...basePeopleView(true, null), invalidDto: invalid };
  }
  if (!sameScope(page.scope, session.scope)) {
    return { ...basePeopleView(true, null), scopeRejected: true };
  }

  const rows = page.items.map(rowOf);
  const totalPages = Math.max(1, Math.ceil(page.total / page.pageSize));
  const pageText = `第 ${page.page + 1} 页 / 共 ${totalPages} 页（共 ${page.total} 人）`;
  const listState = rows.length === 0 ? 'empty' : 'ready';
  return {
    hasSession: true,
    sessionError: null,
    controlledLink: controlledLinkOf(snapshot),
    listState,
    scopeRejected: false,
    invalidDto: null,
    rows,
    total: page.total,
    page: page.page,
    pageSize: page.pageSize,
    totalPages,
    hasPrev: page.page > 0,
    hasNext: page.hasNext === true,
    pageText,
    emptyTitle: EMPTY_TITLE,
    emptyDescription: EMPTY_DESCRIPTION,
    canResetFilters: listState === 'empty',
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

export default function PeoplePage({ snapshot, actions }: PageProps): ComponentChildren {
  const [controls, setControls] = useState<PeopleControls>(() => defaultPeopleControls());
  const [readState, setReadState] = useState<PeopleReadState>(() => initialPeopleReadState());
  const [retryTick, setRetryTick] = useState(0);
  const requestSeq = useRef(0);

  const queryBuild = buildPeopleQuery(controls);
  const session = snapshot.session;
  const currentQueryKey = queryBuild.ok ? peopleQueryKey(snapshot, queryBuild.query) : null;
  const revision = session.kind === 'none' ? 0 : session.revision;

  useEffect(() => {
    if (!queryBuild.ok || currentQueryKey === null) return;
    const requestId = ++requestSeq.current;
    setReadState((current) => beginPeopleRead(current, { queryKey: currentQueryKey, requestId }));
    let active = true;
    void actions.readPeople(queryBuild.query).then((result) => {
      if (!active) return;
      setReadState((current) => acceptPeopleRead(current, { requestId, queryKey: currentQueryKey, result }));
    });
    return () => {
      active = false;
    };
  }, [currentQueryKey, revision, actions, retryTick]);

  const sameQuery = currentQueryKey !== null && readState.queryKey === currentQueryKey;
  const pageForView = sameQuery ? readState.page : null;
  const view = peopleView(snapshot, pageForView);
  const filterState = peopleFilterState({ search: controls.search, aliveOnly: controls.aliveOnly });
  const validationError = queryBuild.ok ? null : queryBuild.reason;
  const loading = currentQueryKey !== null && (!sameQuery || (readState.phase === 'loading' && pageForView === null));
  const refreshing = sameQuery && readState.phase === 'loading' && pageForView !== null;
  const readError = sameQuery ? readState.error : null;
  const stale = sameQuery && readState.stale && pageForView !== null;

  const retry = (): void => {
    setRetryTick((tick) => tick + 1);
  };

  const setSearch = (value: string): void => {
    setControls((current) => ({ ...current, search: value, page: 0 }));
  };
  const setAliveOnly = (value: boolean): void => {
    setControls((current) => ({ ...current, aliveOnly: value, page: 0 }));
  };
  const setPageSize = (value: number): void => {
    if (!Number.isInteger(value) || value < 1 || value > PEOPLE_MAX_PAGE_SIZE) return;
    setControls((current) => ({ ...current, pageSize: value, page: 0 }));
  };
  const resetFilters = (): void => {
    setControls((current) => ({ ...current, search: '', aliveOnly: false, page: 0 }));
  };

  const pageSettled = view.pageText !== null && view.page === controls.page && !loading && !refreshing;
  const canPrev = controls.page > 0;
  const canNext = pageSettled && view.hasNext;
  const nextDisabledReason = pageSettled ? '已经是最后一页。' : '正在读取页面，请稍候。';
  const prevProps: ButtonProps = canPrev
    ? { id: 'people-prev', variant: 'secondary', onClick: () => setControls((c) => ({ ...c, page: Math.max(0, c.page - 1) })), children: '上一页' }
    : { id: 'people-prev', variant: 'secondary', disabled: true, disabledReason: '已经是第一页。', children: '上一页' };
  const nextProps: ButtonProps = canNext
    ? { id: 'people-next', variant: 'secondary', onClick: () => setControls((c) => ({ ...c, page: c.page + 1 })), children: '下一页' }
    : { id: 'people-next', variant: 'secondary', disabled: true, disabledReason: nextDisabledReason, children: '下一页' };

  const searchError = validationError !== null && validationError.includes('搜索') ? validationError : undefined;
  const otherError = validationError !== null && !validationError.includes('搜索') ? validationError : null;

  return (
    <div class="ui-people">
      <Card title="筛选人物">
        <Field
          id="people-search"
          label="搜索姓名"
          value={controls.search}
          onInput={setSearch}
          hint={`按姓名搜索，最多 ${PEOPLE_SEARCH_MAX_LENGTH} 个字符。`}
          error={searchError}
          inputMode="search"
        />
        <div class="ui-field ui-people-checkbox-field">
          <label class="ui-people-check" for="people-alive-only">
            <input
              id="people-alive-only"
              type="checkbox"
              checked={controls.aliveOnly}
              onChange={(event) => setAliveOnly(event.currentTarget.checked)}
            />
            <span>仅显示在世人物</span>
          </label>
        </div>
        <div class="ui-field">
          <label class="ui-field-label" for="people-page-size">
            每页条数
          </label>
          <select
            id="people-page-size"
            class="ui-field-input"
            value={String(controls.pageSize)}
            onChange={(event) => setPageSize(Number(event.currentTarget.value))}
          >
            {PEOPLE_PAGE_SIZE_OPTIONS.map((option) => (
              <option key={option} value={String(option)}>
                {`${option} 条`}
              </option>
            ))}
          </select>
        </div>
        {otherError !== null ? (
          <p class="ui-field-error" role="alert">
            {otherError}
          </p>
        ) : null}
        <p class="ui-people-filter-summary" role="status">
          {`当前筛选：${filterState.summaryText}`}
        </p>
        <div class="ui-people-filter-actions">
          <Button id="people-reset-filters" variant="secondary" onClick={resetFilters}>
            清除筛选
          </Button>
        </div>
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

      {view.controlledLink !== null ? (
        <Card title="人物传记入口">
          <p>
            <PersonLink characterId={view.controlledLink.characterId} name={view.controlledLink.name} />
            {' '}
            <a
              class="ui-button ui-button-secondary"
              href={`#/game/person/${view.controlledLink.characterId}`}
            >
              {view.controlledLink.label}
            </a>
          </p>
          <p class="ui-field-hint">{view.controlledLink.hint}</p>
        </Card>
      ) : null}

      {view.scopeRejected || view.invalidDto !== null ? (
        <ErrorPanel
          title="人物列表无法显示"
          message={view.scopeRejected ? '人物列表与当前世界不一致，已拒绝显示。' : (view.invalidDto ?? '人物列表参数无效。')}
          dataStatus="未改动任何数据。"
          nextStep="请重试读取；若仍不一致，请重新打开存档。"
          code={view.scopeRejected ? 'PEOPLE_SCOPE_MISMATCH' : 'PEOPLE_INVALID_DTO'}
          actions={<Button variant="secondary" onClick={retry}>重试</Button>}
        />
      ) : null}

      {readError !== null ? (
        <ErrorPanel
          title="读取人物失败"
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

      {loading ? <ReadSkeleton label="正在读取人物列表…" /> : null}
      {refreshing ? (
        <p class="ui-refresh-note" role="status" aria-live="polite">
          正在刷新人物列表…
        </p>
      ) : null}

      {!loading && view.listState === 'ready' ? (
        <ul class="ui-people-list">
          {view.rows.map((row) => (
            <li key={row.characterId} class="ui-card ui-people-row">
              <p class="ui-people-name">
                <PersonLink characterId={row.characterId} name={row.name} />
                <span class="ui-people-status">{row.lifeStatusLabel}</span>
              </p>
              <dl class="ui-people-fields">
                <dt>年龄</dt>
                <dd>{row.ageText}</dd>
                <dt>地点</dt>
                <dd>{row.locationName}</dd>
                <dt>职业</dt>
                <dd>{row.professionText}</dd>
                <dt>健康</dt>
                <dd>{row.healthText}</dd>
              </dl>
            </li>
          ))}
        </ul>
      ) : null}

      {!loading && view.listState === 'empty' ? (
        <Empty
          title={view.emptyTitle}
          description={view.emptyDescription}
          action={<Button variant="secondary" onClick={resetFilters}>清除筛选</Button>}
        />
      ) : null}

      {validationError !== null && !loading ? (
        <p class="ui-people-invalid" role="status">
          筛选条件无效，未发起读取。
        </p>
      ) : null}

      {view.listState !== 'none' ? (
        <nav class="ui-pagination" aria-label="人物分页">
          <Button {...prevProps} />
          <p class="ui-pagination-text">{view.pageText ?? '正在读取页码…'}</p>
          <Button {...nextProps} />
        </nav>
      ) : null}
    </div>
  );
}
