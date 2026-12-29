/**
 * M11 person biography sheet (人物详情) — design §6, D57; card M11-U1.
 *
 * The character id comes only from `snapshot.route.params.characterId`.
 * `personView` is pure; the component keeps read state local and re-reads on
 * scope/epoch/character/revision/developer changes with a monotonic request
 * sequence so late responses are dropped. The biography is categorized
 * (基本档案 / 技能 / 关系 / 生平与结局): skills and relationships come from the
 * `skills` and `family` domain DTOs for the controlled character only; other
 * people honestly state the missing archive instead of fabricating empties or
 * borrowing developer-only data. Developer internals render only when
 * `snapshot.developer === true` and collapse inside `<details>`.
 */
import { Fragment, type ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import type { DataStatus, PortResult } from '../adapters/port';
import type { FamilyDomainDto, SkillsDomainDto } from '../domains';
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

export const PERSON_NON_CONTROLLED_GAP =
  '缺档说明：当前人物详情只提供当前受控主角的技能与关系投影；该人物不是受控主角，因此未显示其技能与关系（这不代表该人物没有技能或关系）。';
export const PERSON_BIO_IDLE_NOTE = '尚未读取技能与关系投影。';
export const PERSON_BIO_LOADING_NOTE = '正在读取受控主角的技能与关系投影…';

export type PersonViewState = 'no-session' | 'missing-id' | 'no-detail' | 'not-found' | 'rejected' | 'ready';

export type PersonBioPhase = 'idle' | 'loading' | 'ready' | 'error';

export interface PersonBioLocalState {
  readonly skillsPhase: PersonBioPhase;
  readonly skills: SkillsDomainDto | null;
  readonly skillsError: string | null;
  readonly familyPhase: PersonBioPhase;
  readonly family: FamilyDomainDto | null;
  readonly familyError: string | null;
}

export interface PersonLocalState {
  readonly bio?: PersonBioLocalState;
}

export function initialPersonBioState(): PersonBioLocalState {
  return {
    skillsPhase: 'idle',
    skills: null,
    skillsError: null,
    familyPhase: 'idle',
    family: null,
    familyError: null,
  };
}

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
}

export interface PersonBiographyEntryView {
  readonly label: string;
  readonly value: string;
}

export interface PersonBiographyCategoryView {
  readonly id: 'basic' | 'skills' | 'relations' | 'life';
  readonly title: string;
  readonly entries: readonly PersonBiographyEntryView[];
  readonly note: string | null;
  readonly emptyText: string | null;
  readonly canRetry: boolean;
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
  readonly isControlled: boolean;
  readonly biography: readonly PersonBiographyCategoryView[];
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
    isControlled: false,
    biography: [],
    developer: null,
    developerVisible: false,
  };
}

function skillsCategoryOf(
  isControlled: boolean,
  bio: PersonBioLocalState | undefined,
): PersonBiographyCategoryView {
  const empty = (note: string, canRetry: boolean): PersonBiographyCategoryView => ({
    id: 'skills',
    title: '技能',
    entries: [],
    note,
    emptyText: null,
    canRetry,
  });
  if (!isControlled) return empty(PERSON_NON_CONTROLLED_GAP, false);
  const phase = bio?.skillsPhase ?? 'idle';
  if (phase === 'ready' && bio?.skills !== null && bio?.skills !== undefined) {
    const skills = bio.skills;
    const entries: PersonBiographyEntryView[] = [];
    if (skills.profession !== null) {
      entries.push({ label: '职业', value: skills.profession.label });
    }
    for (const skill of skills.skills) {
      entries.push({
        label: skill.label,
        value: `${skill.xp} 经验${skill.known ? '' : '（未掌握）'}`,
      });
    }
    return {
      id: 'skills',
      title: '技能',
      entries,
      note: null,
      emptyText: skills.skills.length === 0 ? '技能投影没有条目。' : null,
      canRetry: false,
    };
  }
  if (phase === 'error') {
    return empty(`读取技能摘要失败：${bio?.skillsError ?? '未知错误'}；未写入任何数据，可重试。`, true);
  }
  if (phase === 'loading') return empty(PERSON_BIO_LOADING_NOTE, false);
  return empty(PERSON_BIO_IDLE_NOTE, false);
}

function relationsCategoryOf(
  isControlled: boolean,
  bio: PersonBioLocalState | undefined,
): PersonBiographyCategoryView {
  const empty = (note: string, canRetry: boolean): PersonBiographyCategoryView => ({
    id: 'relations',
    title: '关系',
    entries: [],
    note,
    emptyText: null,
    canRetry,
  });
  if (!isControlled) return empty(PERSON_NON_CONTROLLED_GAP, false);
  const phase = bio?.familyPhase ?? 'idle';
  if (phase === 'ready' && bio?.family !== null && bio?.family !== undefined) {
    const family = bio.family;
    const entries: PersonBiographyEntryView[] = [];
    for (const kin of family.kin) {
      entries.push({
        label: kin.label,
        value: `${kin.relation} · ${kin.status === 'deceased' ? '已故' : '在世'}`,
      });
    }
    for (const heir of family.succession) {
      entries.push({
        label: heir.label,
        value: `第 ${heir.order} 顺位 · ${heir.tier}`,
      });
    }
    return {
      id: 'relations',
      title: '关系',
      entries,
      note: null,
      emptyText: entries.length === 0 ? '关系投影没有条目。' : null,
      canRetry: false,
    };
  }
  if (phase === 'error') {
    return empty(`读取关系摘要失败：${bio?.familyError ?? '未知错误'}；未写入任何数据，可重试。`, true);
  }
  if (phase === 'loading') return empty('正在读取受控主角的关系摘要…', false);
  return empty(PERSON_BIO_IDLE_NOTE, false);
}

function biographyOf(
  detail: PersonDetailDto,
  person: PersonDetailView,
  isControlled: boolean,
  local: PersonLocalState,
): readonly PersonBiographyCategoryView[] {
  const basic: PersonBiographyCategoryView = {
    id: 'basic',
    title: '基本档案',
    entries: [
      { label: '年龄', value: person.ageText },
      { label: '地点', value: person.locationName },
      { label: '职业', value: person.professionText },
      { label: '当前行动', value: person.activityText },
      { label: '健康', value: person.healthText },
      { label: '状态', value: person.lifeStatusLabel },
    ],
    note: null,
    emptyText: null,
    canRetry: false,
  };
  const lifeEntries: PersonBiographyEntryView[] = [{ label: '状态', value: person.lifeStatusLabel }];
  if (person.deathText !== null) lifeEntries.push({ label: '去世', value: person.deathText });
  if (detail.lifeStatus === 'living') {
    lifeEntries.push({ label: '当前行动', value: person.activityText });
  }
  const life: PersonBiographyCategoryView = {
    id: 'life',
    title: '生平与结局',
    entries: lifeEntries,
    note: null,
    emptyText: null,
    canRetry: false,
  };
  return [
    basic,
    skillsCategoryOf(isControlled, local.bio),
    relationsCategoryOf(isControlled, local.bio),
    life,
  ];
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

export function personView(
  snapshot: UiSnapshot,
  detail: PersonDetailDto | null | undefined,
  local: PersonLocalState = {},
): PersonView {
  const session = snapshot.session;
  if (session.kind === 'none') {
    return emptyPersonView('no-session', '尚未打开世界，无法查看人物详情。', MENU_HASH, '返回开始页');
  }
  const rawId = snapshot.route.params.characterId;
  if (typeof rawId !== 'string' || !isValidCharacterId(rawId)) {
    return emptyPersonView('missing-id', '地址缺少人物编号，无法显示人物详情。', PEOPLE_HASH, '返回人物列表');
  }
  if (detail === undefined) {
    return emptyPersonView('no-detail', '暂无可显示的人物详情（正在读取中）。', PEOPLE_HASH, '返回人物列表');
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
  };
  const controlledId = session.dashboard.controlledCharacterId;
  const isControlled = controlledId !== null && controlledId === detail.characterId;
  const developerVisible = snapshot.developer === true && detail.developer !== null && detail.developer !== undefined;
  return {
    state: 'ready',
    message: '',
    returnHash: PEOPLE_HASH,
    returnLabel: '返回人物列表',
    person,
    death: { deceased, label: lifeStatusLabel, detailText: deathText },
    isControlled,
    biography: biographyOf(detail, person, isControlled, local),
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

export default function PersonPage(props: PageProps): ComponentChildren {
  const { snapshot, actions } = props;
  const characterId = typeof snapshot.route.params.characterId === 'string'
    ? snapshot.route.params.characterId
    : null;
  const entityKey = personEntityKey(snapshot, characterId);
  const developerFlag = snapshot.developer === true;
  const session = snapshot.session;
  const revision = session.kind === 'none' ? 0 : session.revision;
  const controlledId = session.kind === 'none' ? null : session.dashboard.controlledCharacterId;
  const sessionKey = session.kind === 'none'
    ? ''
    : `${session.kind}:${session.epoch}:${session.scope.engine}:${session.scope.worldId}:${session.scope.branchId}:${session.revision}`;
  const [readState, setReadState] = useState<PersonReadState>(() => initialPersonReadState());
  const [bio, setBio] = useState<PersonBioLocalState>(() => initialPersonBioState());
  const [retryTick, setRetryTick] = useState(0);
  const [bioRetry, setBioRetry] = useState(0);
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
  const controlledMatch = detailForView !== undefined
    && detailForView !== null
    && controlledId !== null
    && detailForView.characterId === controlledId;

  useEffect(() => {
    if (!controlledMatch) return;
    let active = true;
    setBio((current) => ({
      ...current,
      skillsPhase: 'loading',
      skills: null,
      skillsError: null,
      familyPhase: 'loading',
      family: null,
      familyError: null,
    }));
    void actions.readDomain({ kind: 'skills' }).then((result) => {
      if (!active) return;
      if (!result.ok) {
        setBio((current) => ({ ...current, skillsPhase: 'error', skills: null, skillsError: result.message }));
        return;
      }
      setBio((current) => ({ ...current, skillsPhase: 'ready', skills: result.value, skillsError: null }));
    });
    void actions.readDomain({ kind: 'family' }).then((result) => {
      if (!active) return;
      if (!result.ok) {
        setBio((current) => ({ ...current, familyPhase: 'error', family: null, familyError: result.message }));
        return;
      }
      setBio((current) => ({ ...current, familyPhase: 'ready', family: result.value, familyError: null }));
    });
    return () => {
      active = false;
    };
  }, [controlledMatch, controlledId, sessionKey, actions, bioRetry]);

  const view = personView(snapshot, detailForView, { bio });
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
        <section class="ui-card ui-person-sheet" aria-label="人物传记">
          <h2 class="ui-person-name">
            <PersonLink characterId={view.person.characterId} name={view.person.name} />
            <span class="ui-person-status">{view.person.lifeStatusLabel}</span>
          </h2>
          {view.death?.deceased === true ? (
            <p class="ui-person-death" role="status">
              {`该人物已故：${view.death.detailText ?? '去世信息未记录'}。`}
            </p>
          ) : null}
          {view.biography.map((category) => (
            <section
              key={category.id}
              class="ui-person-bio-section"
              aria-labelledby={`person-bio-${category.id}-title`}
            >
              <h3 id={`person-bio-${category.id}-title`} class="ui-person-bio-title">
                {category.title}
              </h3>
              {category.entries.length > 0 ? (
                <dl class="ui-person-fields">
                  {category.entries.map((entry, index) => (
                    <Fragment key={`${category.id}-${entry.label}-${index}`}>
                      <dt>{entry.label}</dt>
                      <dd>{entry.value}</dd>
                    </Fragment>
                  ))}
                </dl>
              ) : null}
              {category.emptyText !== null ? (
                <p class="ui-person-bio-empty">{category.emptyText}</p>
              ) : null}
              {category.note !== null ? (
                <p class="ui-person-bio-note" role="note">
                  {category.note}
                </p>
              ) : null}
              {category.canRetry ? (
                <Button variant="secondary" onClick={() => setBioRetry((tick) => tick + 1)}>
                  重试读取技能与关系
                </Button>
              ) : null}
            </section>
          ))}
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
