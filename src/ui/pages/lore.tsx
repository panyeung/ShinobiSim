/**
 * M11 lore page (风物志) — design §6, B22.
 *
 * Read-only page over the `lore` domain DTO. Entries are grouped by their
 * worker-provided `kindLabel` in first-seen order without dropping or
 * reordering any entry; the page lists objective reference data (provinces,
 * skills, blueprints, knowledge, templates) only and never invents a belief
 * system. The confirm-focus state is not applicable because nothing can be
 * submitted.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import type { DataStatus, PortResult } from '../adapters/port';
import type { DomainQuery, LoreDomainDto } from '../domains';
import type { PageProps, SessionScope, UiSnapshot } from '../model';
import { Button } from '../parts/button';
import { Card } from '../parts/card';
import { Empty } from '../parts/empty';
import { ErrorPanel } from '../parts/error-panel';
import './lore.css';

const EMPTY_TITLE = '暂无可显示的风物志条目';
const EMPTY_DESCRIPTION = '当前世界没有可列出的客观资料；风物志只展示引擎与内容资料返回的条目，不会编造或推断内容。';
const READ_ONLY_REASON = '风物志为只读资料，只展示世界数据，不改变世界、存档或任何状态。';
const OBJECTIVE_NOTE = '本页只列出 worker 返回的客观资料（省份、技能、制度蓝图、知识、人物模板），不提供推断，也不发明任何信念或教义体系。';
const CONFIRM_FOCUS_REASON = '风物志页为只读资料，没有可提交的行动，因此不适用确认焦点状态。';

export interface LoreSessionErrorView {
  readonly code: string;
  readonly message: string;
  readonly dataStatusText: string;
  readonly nextStep: string;
}

export interface LoreEntryView {
  readonly id: string;
  readonly kind: string;
  readonly kindLabel: string;
  readonly label: string;
  readonly detail: string;
  readonly source: string;
}

export interface LoreGroupView {
  readonly kindLabel: string;
  readonly entries: readonly LoreEntryView[];
}

export interface LoreReadErrorView {
  readonly code: string;
  readonly dataStatus: DataStatus;
  readonly message: string;
  readonly nextStep: string;
}

export interface LoreReadState {
  readonly requestId: number;
  readonly queryKey: string;
  readonly acceptedRequestId: number;
  readonly phase: 'idle' | 'loading' | 'ready' | 'error';
  readonly dto: LoreDomainDto | null;
  readonly error: LoreReadErrorView | null;
  readonly stale: boolean;
}

export interface LoreReadBegin {
  readonly queryKey: string;
  readonly requestId: number;
}

export interface LoreReadOutcome {
  readonly requestId: number;
  readonly queryKey: string;
  readonly result: PortResult<LoreDomainDto>;
}

export interface LoreView {
  readonly hasSession: boolean;
  readonly sessionError: LoreSessionErrorView | null;
  readonly scopeRejected: boolean;
  readonly invalidDto: string | null;
  readonly listState: 'none' | 'empty' | 'ready';
  readonly emptyTitle: string;
  readonly emptyDescription: string;
  readonly readOnly: { readonly title: string; readonly reason: string };
  readonly objectiveNote: string;
  readonly entryCount: number;
  readonly groups: readonly LoreGroupView[];
  readonly confirmFocus: { readonly applicable: false; readonly reason: string };
}

export function initialLoreReadState(): LoreReadState {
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

export function beginLoreRead(state: LoreReadState, input: LoreReadBegin): LoreReadState {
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

export function acceptLoreRead(state: LoreReadState, outcome: LoreReadOutcome): LoreReadState {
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

export function loreQuery(snapshot: UiSnapshot): DomainQuery<'lore'> | null {
  if (snapshot.session.kind === 'none') return null;
  return { kind: 'lore' };
}

export function loreQueryKey(snapshot: UiSnapshot, query: DomainQuery<'lore'>): string | null {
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

function validateLoreDto(dto: LoreDomainDto): string | null {
  if (!Array.isArray(dto.entries)) return '风物志内容无效，已拒绝显示。';
  for (const entry of dto.entries) {
    if (typeof entry !== 'object' || entry === null
      || typeof entry.id !== 'string' || entry.id.length === 0
      || typeof entry.kind !== 'string' || entry.kind.length === 0
      || typeof entry.kindLabel !== 'string' || entry.kindLabel.length === 0
      || typeof entry.label !== 'string' || entry.label.length === 0
      || typeof entry.detail !== 'string'
      || typeof entry.source !== 'string') {
      return '风物志条目无效，已拒绝显示。';
    }
  }
  return null;
}

function sessionErrorView(): LoreSessionErrorView {
  return {
    code: 'NOT_OPENED',
    message: '尚未打开世界，无法读取风物志资料。',
    dataStatusText: '未改动任何数据。',
    nextStep: '请先创建、继续或导入一个世界。',
  };
}

function baseLoreView(hasSession: boolean, sessionError: LoreSessionErrorView | null): LoreView {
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
    entryCount: 0,
    groups: [],
    confirmFocus: { applicable: false, reason: CONFIRM_FOCUS_REASON },
  };
}

function groupEntries(entries: readonly LoreEntryView[]): LoreGroupView[] {
  const groups: { kindLabel: string; entries: LoreEntryView[] }[] = [];
  const byKind = new Map<string, LoreEntryView[]>();
  for (const entry of entries) {
    let bucket = byKind.get(entry.kindLabel);
    if (bucket === undefined) {
      bucket = [];
      byKind.set(entry.kindLabel, bucket);
      groups.push({ kindLabel: entry.kindLabel, entries: bucket });
    }
    bucket.push(entry);
  }
  return groups;
}

export function loreView(snapshot: UiSnapshot, dto: LoreDomainDto | null): LoreView {
  const session = snapshot.session;
  if (session.kind === 'none') return baseLoreView(false, sessionErrorView());
  if (dto === null) return baseLoreView(true, null);
  if (dto.scope !== null && !sameScope(dto.scope, session.scope)) {
    return { ...baseLoreView(true, null), scopeRejected: true };
  }
  const invalid = validateLoreDto(dto);
  if (invalid !== null) return { ...baseLoreView(true, null), invalidDto: invalid };

  const entries: LoreEntryView[] = dto.entries.map((entry) => ({
    id: entry.id,
    kind: entry.kind,
    kindLabel: entry.kindLabel,
    label: entry.label,
    detail: entry.detail,
    source: entry.source,
  }));
  return {
    ...baseLoreView(true, null),
    listState: entries.length === 0 ? 'empty' : 'ready',
    entryCount: entries.length,
    groups: groupEntries(entries),
  };
}

function dataStatusText(status: DataStatus): string {
  if (status === 'saved') return '已提交的数据已持久保存。';
  if (status === 'unchanged') return '未写入、未改变任何数据。';
  return '数据状态无法确认，请先重试读取或重新打开存档核验。';
}

function unexpectedReadFailure(error: unknown): PortResult<LoreDomainDto> {
  return {
    ok: false,
    code: 'UI_UNEXPECTED',
    dataStatus: 'unchanged',
    message: `读取风物志异常：${error instanceof Error ? error.message : String(error)}`,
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

export default function LorePage({ snapshot, actions }: PageProps): ComponentChildren {
  const [readState, setReadState] = useState<LoreReadState>(() => initialLoreReadState());
  const [retryTick, setRetryTick] = useState(0);
  const requestSeq = useRef(0);

  const session = snapshot.session;
  const query = loreQuery(snapshot);
  const currentQueryKey = query === null ? null : loreQueryKey(snapshot, query);
  const revision = session.kind === 'none' ? 0 : session.revision;

  useEffect(() => {
    if (query === null || currentQueryKey === null) return;
    const requestId = ++requestSeq.current;
    setReadState((current) => beginLoreRead(current, { queryKey: currentQueryKey, requestId }));
    let active = true;
    void actions.readDomain(query).then(
      (result) => {
        if (!active) return;
        setReadState((current) => acceptLoreRead(current, { requestId, queryKey: currentQueryKey, result }));
      },
      (error: unknown) => {
        if (!active) return;
        setReadState((current) => acceptLoreRead(current, {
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
  const view = loreView(snapshot, dtoForView);
  const loading = currentQueryKey !== null && (!sameQuery || (readState.phase === 'loading' && dtoForView === null));
  const refreshing = sameQuery && readState.phase === 'loading' && dtoForView !== null;
  const readError = sameQuery ? readState.error : null;
  const stale = sameQuery && readState.stale && dtoForView !== null;
  const retry = (): void => {
    setRetryTick((tick) => tick + 1);
  };

  return (
    <div class="ui-lore-page">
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
        <Card title={`风物志（${view.readOnly.title}）`} class="ui-lore-readonly">
          <p role="note" class="ui-lore-readonly-reason">{view.readOnly.reason}</p>
          <p role="note" class="ui-lore-objective">{view.objectiveNote}</p>
        </Card>
      ) : null}

      {view.scopeRejected || view.invalidDto !== null ? (
        <ErrorPanel
          title="风物志无法显示"
          message={view.scopeRejected ? '风物志数据与当前世界不一致，已拒绝显示。' : (view.invalidDto ?? '风物志参数无效。')}
          dataStatus="未改动任何数据。"
          nextStep="请重试读取；若仍不一致，请重新打开存档。"
          code={view.scopeRejected ? 'LORE_SCOPE_MISMATCH' : 'LORE_INVALID_DTO'}
          actions={<Button variant="secondary" onClick={retry}>重试</Button>}
        />
      ) : null}

      {readError !== null ? (
        <ErrorPanel
          title="读取风物志失败"
          message={readError.message}
          dataStatus={dataStatusText(readError.dataStatus)}
          nextStep={readError.nextStep}
          code={readError.code}
          actions={<Button variant="secondary" onClick={retry}>重试</Button>}
        />
      ) : null}

      {stale ? (
        <p class="ui-lore-stale" role="status">
          以下为上一次成功读取的风物志，不是最新结果。
        </p>
      ) : null}

      {loading ? <ReadSkeleton label="正在读取风物志…" /> : null}
      {refreshing ? (
        <p class="ui-lore-refreshing" role="status" aria-live="polite">
          正在刷新风物志…
        </p>
      ) : null}

      {view.listState === 'empty' ? <Empty title={view.emptyTitle} description={view.emptyDescription} /> : null}

      {view.listState === 'ready' ? (
        <div class="ui-lore-groups">
          {view.groups.map((group) => (
            <Card key={group.kindLabel} title={group.kindLabel} class="ui-lore-group">
              <ul class="ui-lore-entry-list">
                {group.entries.map((entry) => (
                  <li key={entry.id} class="ui-lore-entry">
                    <p class="ui-lore-entry-label">{entry.label}</p>
                    <p class="ui-lore-entry-detail">{entry.detail}</p>
                    <p class="ui-lore-entry-meta">来源：{entry.source}</p>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      ) : null}
    </div>
  );
}
