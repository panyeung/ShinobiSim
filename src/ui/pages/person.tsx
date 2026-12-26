/**
 * M10 person sheet (人物详情) — design §5.2, §6, D53/D55.
 *
 * The character id comes only from `snapshot.route.params.characterId`.
 * `personView` is pure; the component keeps read state local and re-reads on
 * scope/epoch/character/revision/developer changes with a monotonic request
 * sequence so late responses are dropped. Developer internals are rendered
 * only when `snapshot.developer === true` and collapse inside `<details>`.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import type { DataStatus, PortResult } from '../adapters/port';
import type {
  PageProps,
  PersonDetailDto,
  PersonDeveloperDto,
  SessionScope,
  UiSnapshot,
} from '../model';
import { Button } from '../parts/button';
import { Empty } from '../parts/empty';
import { ErrorPanel } from '../parts/error-panel';
import { PersonLink } from '../parts/person-link';
import { isValidCharacterId } from '../routes';
import './person.css';

export const PERSON_STAGE2_SKILLS_NOTICE = '技能摘要：阶段2接入';
export const PERSON_STAGE2_RELATIONSHIPS_NOTICE = '关系摘要：阶段2接入';

export type PersonViewState = 'no-session' | 'missing-id' | 'no-detail' | 'not-found' | 'rejected' | 'ready';

export interface PersonDeathView {
  readonly deceased: boolean;
  readonly label: string;
  readonly detailText: string | null;
}

export interface PersonDetailView {
  readonly characterId: string;
  readonly name: string | null;
  readonly ageMonths: number;
  readonly ageText: string;
  readonly locationName: string;
  readonly professionText: string;
  readonly healthText: string;
  readonly activityText: string;
  readonly lifeStatusLabel: string;
  readonly deathText: string | null;
  readonly skillsNotice: string;
  readonly relationshipsNotice: string;
}

export interface PersonDeveloperView {
  readonly goalIds: readonly string[];
  readonly genes: readonly { readonly key: string; readonly min: number; readonly max: number }[];
  readonly utility: readonly {
    readonly kind: 'goal' | 'action';
    readonly kindLabel: string;
    readonly id: string;
    readonly score: number;
    readonly month: number | null;
    readonly monthText: string;
  }[];
  readonly attributes: readonly { readonly key: string; readonly value: number }[];
  readonly skills: readonly { readonly key: string; readonly xp: number }[];
  readonly aptitudeBP: number;
}

export interface PersonView {
  readonly state: PersonViewState;
  readonly message: string;
  readonly returnHash: string;
  readonly returnLabel: string;
  readonly person: PersonDetailView | null;
  readonly death: PersonDeathView | null;
  readonly developer: PersonDeveloperView | null;
  readonly developerVisible: boolean;
}

export interface ReadErrorView {
  readonly code: string;
  readonly dataStatus: DataStatus;
  readonly message: string;
  readonly nextStep: string;
}

export interface PersonReadState {
  readonly requestId: number;
  readonly queryKey: string;
  readonly acceptedRequestId: number;
  readonly phase: 'idle' | 'loading' | 'ready' | 'error';
  readonly detail: PersonDetailDto | null | undefined;
  readonly error: ReadErrorView | null;
  readonly stale: boolean;
}

export interface PersonReadBegin {
  readonly queryKey: string;
  readonly requestId: number;
}

export interface PersonReadOutcome {
  readonly requestId: number;
  readonly queryKey: string;
  readonly result: PortResult<PersonDetailDto | null>;
}

const PEOPLE_HASH = '#/game/people';
const MENU_HASH = '#/menu';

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

function formatHealth(health: PersonDetailDto['health']): string {
  const captive = health.captive ? ' · 被俘' : '';
  return `体力 ${health.vitality} · 精力 ${health.energy} · 伤势 ${health.injuryCount}${captive}`;
}

function sameScope(left: SessionScope, right: SessionScope): boolean {
  return left.engine === right.engine && left.worldId === right.worldId && left.branchId === right.branchId;
}

function deathCauseLabel(cause: PersonDetailDto['deathCause']): string {
  if (cause === 'combat') return '战伤';
  if (cause === 'age') return '寿终';
  return '未记录死因';
}

function mapDeveloper(developer: PersonDeveloperDto): PersonDeveloperView {
  return {
    goalIds: [...developer.goalIds],
    genes: Object.entries(developer.genes).map(([key, range]) => ({
      key,
      min: range[0],
      max: range[1],
    })),
    utility: developer.utility.map((entry) => ({
      kind: entry.kind,
      kindLabel: entry.kind === 'goal' ? '目标' : '行动',
      id: entry.id,
      score: entry.score,
      month: entry.month,
      monthText: entry.month === null ? '月份未记录' : `第 ${entry.month} 月`,
    })),
    attributes: Object.entries(developer.attributes).map(([key, value]) => ({ key, value })),
    skills: Object.entries(developer.skills).map(([key, entry]) => ({ key, xp: entry.xp })),
    aptitudeBP: developer.aptitudeBP,
  };
}

function emptyPersonView(
  state: PersonViewState,
  message: string,
  returnHash: string,
  returnLabel: string,
): PersonView {
  return {
    state,
    message,
    returnHash,
    returnLabel,
    person: null,
    death: null,
    developer: null,
    developerVisible: false,
  };
}

export function personEntityKey(snapshot: UiSnapshot, characterId: string | null | undefined): string | null {
  const session = snapshot.session;
  if (session.kind === 'none') return null;
  if (typeof characterId !== 'string' || !isValidCharacterId(characterId)) return null;
  const scope = session.scope;
  return JSON.stringify([
    session.kind,
    session.epoch,
    scope.engine,
    scope.worldId,
    scope.branchId,
    characterId,
  ]);
}

export function initialPersonReadState(): PersonReadState {
  return {
    requestId: 0,
    queryKey: '',
    acceptedRequestId: 0,
    phase: 'idle',
    detail: undefined,
    error: null,
    stale: false,
  };
}

export function beginPersonRead(state: PersonReadState, input: PersonReadBegin): PersonReadState {
  const sameEntity = state.queryKey !== '' && state.queryKey === input.queryKey;
  return {
    requestId: input.requestId,
    queryKey: input.queryKey,
    acceptedRequestId: state.acceptedRequestId,
    phase: 'loading',
    detail: sameEntity ? state.detail : undefined,
    error: null,
    stale: sameEntity ? state.stale : false,
  };
}

export function acceptPersonRead(state: PersonReadState, outcome: PersonReadOutcome): PersonReadState {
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
      stale: state.detail !== undefined,
    };
  }
  return {
    ...state,
    acceptedRequestId: outcome.requestId,
    phase: 'ready',
    detail: result.value,
    error: null,
    stale: false,
  };
}

export function personView(snapshot: UiSnapshot, detail: PersonDetailDto | null | undefined): PersonView {
  const session = snapshot.session;
  if (session.kind === 'none') {
    return emptyPersonView('no-session', '尚未打开世界，无法查看人物详情。', MENU_HASH, '返回开始页');
  }
  const rawId = snapshot.route.params.characterId;
  if (typeof rawId !== 'string' || !isValidCharacterId(rawId)) {
    return emptyPersonView('missing-id', '地址缺少人物编号，无法显示人物详情。', PEOPLE_HASH, '返回人物列表');
  }
  if (detail === undefined) {
    return emptyPersonView('no-detail', '暂无可显示的人物详情（正在读取或尚未读取）。', PEOPLE_HASH, '返回人物列表');
  }
  if (detail === null) {
    return emptyPersonView('not-found', '对象已不在：该人物可能已不存在于当前世界。', PEOPLE_HASH, '返回人物列表');
  }
  if (!sameScope(detail.scope, session.scope) || detail.characterId !== rawId) {
    return emptyPersonView('rejected', '人物详情与当前世界或人物编号不一致，已拒绝显示。', PEOPLE_HASH, '返回人物列表');
  }

  const deceased = detail.lifeStatus === 'deceased';
  const deathText = deceased
    ? `${detail.deathMonth !== null ? `第 ${detail.deathMonth} 月` : '去世月份未记录'} · ${deathCauseLabel(detail.deathCause)}`
    : null;
  const lifeStatusLabel = deceased ? '已故' : '在世';
  const person: PersonDetailView = {
    characterId: detail.characterId,
    name: trimmedName(detail.name),
    ageMonths: detail.ageMonths,
    ageText: formatAgeText(detail.ageMonths),
    locationName: detail.locationName,
    professionText: detail.professionLabel ?? '未记录职业',
    healthText: formatHealth(detail.health),
    activityText: detail.activityLabel ?? '未记录当前行动',
    lifeStatusLabel,
    deathText,
    skillsNotice: PERSON_STAGE2_SKILLS_NOTICE,
    relationshipsNotice: PERSON_STAGE2_RELATIONSHIPS_NOTICE,
  };
  const developerVisible = snapshot.developer === true && detail.developer !== null && detail.developer !== undefined;
  return {
    state: 'ready',
    message: '',
    returnHash: PEOPLE_HASH,
    returnLabel: '返回人物列表',
    person,
    death: { deceased, label: lifeStatusLabel, detailText: deathText },
    developer: developerVisible ? mapDeveloper(detail.developer) : null,
    developerVisible,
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

export default function PersonPage({ snapshot, actions }: PageProps): ComponentChildren {
  const characterId = typeof snapshot.route.params.characterId === 'string'
    ? snapshot.route.params.characterId
    : null;
  const entityKey = personEntityKey(snapshot, characterId);
  const developerFlag = snapshot.developer === true;
  const revision = snapshot.session.kind === 'none' ? 0 : snapshot.session.revision;
  const [readState, setReadState] = useState<PersonReadState>(() => initialPersonReadState());
  const [retryTick, setRetryTick] = useState(0);
  const requestSeq = useRef(0);

  useEffect(() => {
    if (entityKey === null || characterId === null) return;
    const requestId = ++requestSeq.current;
    setReadState((current) => beginPersonRead(current, { queryKey: entityKey, requestId }));
    let active = true;
    void actions.readPerson(characterId, { developer: developerFlag }).then((result) => {
      if (!active) return;
      setReadState((current) => acceptPersonRead(current, { requestId, queryKey: entityKey, result }));
    });
    return () => {
      active = false;
    };
  }, [entityKey, characterId, developerFlag, revision, actions, retryTick]);

  const sameEntity = entityKey !== null && readState.queryKey === entityKey;
  const detailForView = sameEntity ? readState.detail : undefined;
  const view = personView(snapshot, detailForView);
  const loadingInitial = entityKey !== null && (!sameEntity || (readState.phase === 'loading' && detailForView === undefined));
  const refreshing = sameEntity && readState.phase === 'loading' && detailForView !== undefined;
  const readError = sameEntity ? readState.error : null;
  const stale = sameEntity && readState.stale && detailForView !== undefined;

  const retry = (): void => {
    setRetryTick((tick) => tick + 1);
  };
  const returnAnchor = (
    <a
      class="ui-button ui-button-primary"
      href={view.returnHash}
      onClick={(event) => {
        event.preventDefault();
        actions.navigate(view.returnHash);
      }}
    >
      {view.returnLabel}
    </a>
  );

  return (
    <div class="ui-person">
      <div class="ui-person-sheet-head">
        <a
          class="ui-button ui-button-secondary"
          href={view.returnHash}
          onClick={(event) => {
            event.preventDefault();
            actions.navigate(view.returnHash);
          }}
        >
          {view.returnLabel}
        </a>
      </div>

      {view.state === 'no-session' ? (
        <ErrorPanel
          title="无法查看人物详情"
          message={view.message}
          dataStatus="未改动任何数据。"
          nextStep="请先创建、继续或导入一个世界。"
          code="NOT_OPENED"
          actions={returnAnchor}
        />
      ) : null}

      {view.state === 'missing-id' ? (
        <Empty title="缺少人物编号" description={view.message} action={returnAnchor} />
      ) : null}

      {view.state === 'no-detail' && loadingInitial ? <ReadSkeleton label="正在读取人物详情…" /> : null}
      {view.state === 'no-detail' && !loadingInitial ? (
        <Empty title="暂无可显示的人物详情" description={view.message} action={returnAnchor} />
      ) : null}

      {view.state === 'not-found' ? (
        <Empty title="对象已不在" description={view.message} action={returnAnchor} />
      ) : null}

      {view.state === 'rejected' ? (
        <ErrorPanel
          title="人物详情无法显示"
          message={view.message}
          dataStatus="未改动任何数据。"
          nextStep="请返回人物列表重新选择，或重试读取。"
          code="PERSON_MISMATCH"
          actions={
            <>
              {returnAnchor}
              <Button variant="secondary" onClick={retry}>重试</Button>
            </>
          }
        />
      ) : null}

      {readError !== null ? (
        <ErrorPanel
          title="读取人物详情失败"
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
      {refreshing ? (
        <p class="ui-refresh-note" role="status" aria-live="polite">
          正在刷新人物详情…
        </p>
      ) : null}

      {view.person !== null ? (
        <section class="ui-card ui-person-sheet" aria-label="人物详情">
          <h2 class="ui-person-name">
            <PersonLink characterId={view.person.characterId} name={view.person.name} />
            <span class="ui-person-status">{view.person.lifeStatusLabel}</span>
          </h2>
          {view.death?.deceased === true ? (
            <p class="ui-person-death" role="status">
              {`该人物已故：${view.death.detailText ?? '去世信息未记录'}。`}
            </p>
          ) : null}
          <dl class="ui-person-fields">
            <dt>年龄</dt>
            <dd>{view.person.ageText}</dd>
            <dt>地点</dt>
            <dd>{view.person.locationName}</dd>
            <dt>职业</dt>
            <dd>{view.person.professionText}</dd>
            <dt>当前行动</dt>
            <dd>{view.person.activityText}</dd>
            <dt>健康</dt>
            <dd>{view.person.healthText}</dd>
            <dt>状态</dt>
            <dd>{view.person.lifeStatusLabel}</dd>
            {view.person.deathText !== null ? (
              <>
                <dt>去世</dt>
                <dd>{view.person.deathText}</dd>
              </>
            ) : null}
            <dt>技能摘要</dt>
            <dd>{view.person.skillsNotice}</dd>
            <dt>关系摘要</dt>
            <dd>{view.person.relationshipsNotice}</dd>
          </dl>
          {view.developer !== null ? (
            <details class="ui-person-developer">
              <summary>开发者详情（内部目标 / 基因 / 效用）</summary>
              <div class="ui-person-developer-body">
                <p>内部目标：{view.developer.goalIds.length > 0 ? view.developer.goalIds.join('、') : '未记录'}</p>
                <p>
                  基因：
                  {view.developer.genes.length > 0
                    ? view.developer.genes.map((gene) => `${gene.key} ${gene.min}–${gene.max}`).join('；')
                    : '未记录'}
                </p>
                <p>
                  效用：
                  {view.developer.utility.length > 0
                    ? view.developer.utility
                        .map((entry) => `${entry.kindLabel} ${entry.id} 分数 ${entry.score}（${entry.monthText}）`)
                        .join('；')
                    : '未记录'}
                </p>
                <p>
                  属性：
                  {view.developer.attributes.length > 0
                    ? view.developer.attributes.map((entry) => `${entry.key} ${entry.value}`).join('；')
                    : '未记录'}
                </p>
                <p>
                  技能：
                  {view.developer.skills.length > 0
                    ? view.developer.skills.map((entry) => `${entry.key} ${entry.xp}`).join('；')
                    : '未记录'}
                </p>
                <p>资质基点：{view.developer.aptitudeBP}</p>
              </div>
            </details>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
