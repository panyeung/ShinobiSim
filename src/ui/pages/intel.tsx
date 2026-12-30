/**
 * M11 intel page (情报) — design §6, B22.
 *
 * Read-only page over the `intel` domain DTO. It lists only the objective
 * facts returned by the worker (month, population, nations, controlled
 * character) verbatim; the page never invents a belief system or derived
 * data. Because there is nothing to submit, the confirm-focus state is not
 * applicable and is documented in the view model instead of being faked.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import type { DataStatus, PortResult } from '../adapters/port';
import type { DomainQuery, IntelDomainDto } from '../domains';
import type { PageProps, SessionScope, UiSnapshot } from '../model';
import { Button } from '../parts/button';
import { Card } from '../parts/card';
import { Empty } from '../parts/empty';
import { ErrorPanel } from '../parts/error-panel';
import './intel.css';

const EMPTY_TITLE = '暂无可显示的情报资料';
const EMPTY_DESCRIPTION = '当前世界没有可列出的客观资料；情报页只展示引擎与内容资料返回的事实，不会编造或推断内容。';
const READ_ONLY_REASON = '情报页为只读资料，只展示世界数据，不改变世界、存档或任何状态。';
const OBJECTIVE_NOTE = '本页只列出 worker 返回的客观事实，不提供推断，也不发明任何信念或教义体系。';
const CONFIRM_FOCUS_REASON = '情报页为只读资料，没有可提交的行动，因此不适用确认焦点状态。';

export interface IntelSessionErrorView {
  readonly code: string;
  readonly message: string;
  readonly dataStatusText: string;
  readonly nextStep: string;
}

export interface IntelFactView {
  readonly id: string;
  readonly label: string;
  readonly detail: string;
  readonly monthIndex: number | null;
  readonly monthText: string | null;
  readonly source: string;
}

export interface IntelReadErrorView {
  readonly code: string;
  readonly dataStatus: DataStatus;
  readonly message: string;
  readonly nextStep: string;
}

export interface IntelReadState {
  readonly requestId: number;
  readonly queryKey: string;
  readonly acceptedRequestId: number;
  readonly phase: 'idle' | 'loading' | 'ready' | 'error';
  readonly dto: IntelDomainDto | null;
  readonly error: IntelReadErrorView | null;
  readonly stale: boolean;
}

export interface IntelReadBegin {
  readonly queryKey: string;
  readonly requestId: number;
}

export interface IntelReadOutcome {
  readonly requestId: number;
  readonly queryKey: string;
  readonly result: PortResult<IntelDomainDto>;
}

export interface IntelView {
  readonly hasSession: boolean;
  readonly sessionError: IntelSessionErrorView | null;
  readonly scopeRejected: boolean;
  readonly invalidDto: string | null;
  readonly listState: 'none' | 'empty' | 'ready';
  readonly emptyTitle: string;
  readonly emptyDescription: string;
  readonly readOnly: { readonly title: string; readonly reason: string };
  readonly objectiveNote: string;
  readonly facts: readonly IntelFactView[];
  readonly confirmFocus: { readonly applicable: false; readonly reason: string };
}

export function initialIntelReadState(): IntelReadState {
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

export function beginIntelRead(state: IntelReadState, input: IntelReadBegin): IntelReadState {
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

export function acceptIntelRead(state: IntelReadState, outcome: IntelReadOutcome): IntelReadState {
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

export function intelQuery(snapshot: UiSnapshot): DomainQuery<'intel'> | null {
  if (snapshot.session.kind === 'none') return null;
  return { kind: 'intel' };
}

export function intelQueryKey(snapshot: UiSnapshot, query: DomainQuery<'intel'>): string | null {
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

function sameScope(left: SessionScope, right: SessionScope): boolean {
  return left.engine === right.engine && left.worldId === right.worldId && left.branchId === right.branchId;
}

function validateIntelDto(dto: IntelDomainDto): string | null {
  if (!Array.isArray(dto.facts)) return '情报内容无效，已拒绝显示。';
  for (const fact of dto.facts) {
    if (typeof fact !== 'object' || fact === null
      || typeof fact.id !== 'string' || fact.id.length === 0
      || typeof fact.label !== 'string' || fact.label.length === 0
      || typeof fact.detail !== 'string'
      || typeof fact.source !== 'string'
      || !(fact.monthIndex === null
        || (Number.isSafeInteger(fact.monthIndex) && fact.monthIndex >= 0))) {
      return '情报条目无效，已拒绝显示。';
    }
  }
  return null;
}

function sessionErrorView(): IntelSessionErrorView {
  return {
    code: 'NOT_OPENED',
    message: '尚未打开世界，无法读取情报资料。',
    dataStatusText: '未改动任何数据。',
    nextStep: '请先创建、继续或导入一个世界。',
  };
}

function baseIntelView(hasSession: boolean, sessionError: IntelSessionErrorView | null): IntelView {
  return {
    hasSession,
    sessionError,
    scopeRejected: false,
    invalidDto: null,
    listState: 'none',
    emptyTitle: EMPTY_TITLE,
    emptyDescription: EMPTY_DESCRIPTION,
    readOnly: { title: '只读', reason: READ_ONLY_REASON },
    objectiveNote: OBJECTIVE_NOTE,
    facts: [],
    confirmFocus: { applicable: false, reason: CONFIRM_FOCUS_REASON },
  };
}

export function intelView(snapshot: UiSnapshot, dto: IntelDomainDto | null): IntelView {
  const session = snapshot.session;
  if (session.kind === 'none') return baseIntelView(false, sessionErrorView());
  if (dto === null) return baseIntelView(true, null);
  if (dto.scope !== null && !sameScope(dto.scope, session.scope)) {
    return { ...baseIntelView(true, null), scopeRejected: true };
  }
  const invalid = validateIntelDto(dto);
  if (invalid !== null) return { ...baseIntelView(true, null), invalidDto: invalid };

  const facts: IntelFactView[] = dto.facts.map((fact) => ({
    id: fact.id,
    label: fact.label,
    detail: fact.detail,
    monthIndex: fact.monthIndex,
    monthText: fact.monthIndex === null ? null : `第 ${fact.monthIndex} 月`,
    source: fact.source,
  }));
  return {
    ...baseIntelView(true, null),
    listState: facts.length === 0 ? 'empty' : 'ready',
    facts,
  };
}

function dataStatusText(status: DataStatus): string {
  if (status === 'saved') return '已提交的数据已持久保存。';
  if (status === 'unchanged') return '未写入、未改变任何数据。';
  return '数据状态无法确认，请先重试读取或重新打开存档核验。';
}

function unexpectedReadFailure(error: unknown): PortResult<IntelDomainDto> {
  return {
    ok: false,
    code: 'UI_UNEXPECTED',
    dataStatus: 'unchanged',
    message: `读取情报异常：${error instanceof Error ? error.message : String(error)}`,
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

export default function IntelPage({ snapshot, actions }: PageProps): ComponentChildren {
  const [readState, setReadState] = useState<IntelReadState>(() => initialIntelReadState());
  const [retryTick, setRetryTick] = useState(0);
  const requestSeq = useRef(0);

  const session = snapshot.session;
  const query = intelQuery(snapshot);
  const currentQueryKey = query === null ? null : intelQueryKey(snapshot, query);
  const revision = session.kind === 'none' ? 0 : session.revision;

  useEffect(() => {
    if (query === null || currentQueryKey === null) return;
    const requestId = ++requestSeq.current;
    setReadState((current) => beginIntelRead(current, { queryKey: currentQueryKey, requestId }));
    let active = true;
    void actions.readDomain(query).then(
      (result) => {
        if (!active) return;
        setReadState((current) => acceptIntelRead(current, { requestId, queryKey: currentQueryKey, result }));
      },
      (error: unknown) => {
        if (!active) return;
        setReadState((current) => acceptIntelRead(current, {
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

  const sameQuery = currentQueryKey !== null && readState.queryKey === currentQueryKey;
  const dtoForView = sameQuery ? readState.dto : null;
  const view = intelView(snapshot, dtoForView);
  const loading = currentQueryKey !== null && (!sameQuery || (readState.phase === 'loading' && dtoForView === null));
  const refreshing = sameQuery && readState.phase === 'loading' && dtoForView !== null;
  const readError = sameQuery ? readState.error : null;
  const stale = sameQuery && readState.stale && dtoForView !== null;
  const retry = (): void => {
    setRetryTick((tick) => tick + 1);
  };

  return (
    <div class="ui-intel-page">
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

      {view.hasSession ? (
        <Card title={`情报（${view.readOnly.title}）`} class="ui-intel-readonly">
          <p role="note" class="ui-intel-readonly-reason">{view.readOnly.reason}</p>
          <p role="note" class="ui-intel-objective">{view.objectiveNote}</p>
        </Card>
      ) : null}

      {view.scopeRejected || view.invalidDto !== null ? (
        <ErrorPanel
          title="情报无法显示"
          message={view.scopeRejected ? '情报数据与当前世界不一致，已拒绝显示。' : (view.invalidDto ?? '情报参数无效。')}
          dataStatus="未改动任何数据。"
          nextStep="请重试读取；若仍不一致，请重新打开存档。"
          code={view.scopeRejected ? 'INTEL_SCOPE_MISMATCH' : 'INTEL_INVALID_DTO'}
          actions={<Button variant="secondary" onClick={retry}>重试</Button>}
        />
      ) : null}

      {readError !== null ? (
        <ErrorPanel
          title="读取情报失败"
          message={readError.message}
          dataStatus={dataStatusText(readError.dataStatus)}
          nextStep={readError.nextStep}
          code={readError.code}
          actions={<Button variant="secondary" onClick={retry}>重试</Button>}
        />
      ) : null}

      {stale ? (
        <p class="ui-intel-stale" role="status">
          以下为上一次成功读取的情报，不是最新结果。
        </p>
      ) : null}

      {loading ? <ReadSkeleton label="正在读取情报…" /> : null}
      {refreshing ? (
        <p class="ui-intel-refreshing" role="status" aria-live="polite">
          正在刷新情报…
        </p>
      ) : null}

      {view.listState === 'empty' ? <Empty title={view.emptyTitle} description={view.emptyDescription} /> : null}

      {view.listState === 'ready' ? (
        <Card title="客观情报" class="ui-intel-facts">
          <dl class="ui-intel-fact-list">
            {view.facts.map((fact) => (
              <div key={fact.id} class="ui-intel-fact">
                <dt class="ui-intel-fact-label">{fact.label}</dt>
                <dd class="ui-intel-fact-detail">{fact.detail}</dd>
                <dd class="ui-intel-fact-meta">
                  {[fact.monthText, `来源：${fact.source}`].filter((part): part is string => part !== null).join(' · ')}
                </dd>
              </div>
            ))}
          </dl>
        </Card>
      ) : null}
    </div>
  );
}
