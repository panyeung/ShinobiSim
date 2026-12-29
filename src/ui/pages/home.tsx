/**
 * M11 home page (近况) — design §6, D57, A11; card M11-U1.
 *
 * Renders the snapshot-derived projection plus profile-specific action
 * entries, the ongoing activity's remaining months (read from the `skills`
 * domain for M6) and the M9 mystery entry. When an advance is interrupted by
 * the controlled character's death the persistent action notice is surfaced
 * as a death-pause panel with the engine-derived reason and successor or
 * spectator options; continuing (including observing) stays possible.
 * `homeView` is pure and exported for node tests.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';

import type { DataStatus } from '../adapters/port';
import type { ControlledActivityDto } from '../domains';
import type {
  CapabilityLabel,
  DashboardDto,
  HealthSummaryDto,
  NarrativeEventDto,
  Notice,
  OperationState,
  PageProps,
  PersonSummaryDto,
  UiSnapshot,
} from '../model';
import type { ButtonProps } from '../parts/button';
import { Button } from '../parts/button';
import { Card } from '../parts/card';
import { Empty } from '../parts/empty';
import { ErrorPanel } from '../parts/error-panel';
import { Field } from '../parts/field';
import { PersonLink } from '../parts/person-link';
import { Progress } from '../parts/progress';
import './home.css';

export const HOME_ADVANCE_MIN_MONTHS = 1;
export const HOME_ADVANCE_MAX_MONTHS = 600;
export const HOME_RECENT_EVENTS_LIMIT = 50;
export const HOME_ADVANCE_CONTROL = 'home.advance-submit';
export const HOME_CANCEL_CONTROL = 'home.advance-cancel';

const CAPABILITY_LABELS: Readonly<Record<CapabilityLabel, string>> = Object.freeze({
  'standard-legacy': '标准与传承',
  'career-combat': '职业与交锋',
  'civilization': '文明与治理',
});

export type AdvanceMonthsParse =
  | { readonly ok: true; readonly months: number }
  | { readonly ok: false; readonly message: string };

export type HomeActivityPhase = 'idle' | 'loading' | 'ready' | 'error' | 'not-applicable';

export interface HomeActivityState {
  readonly phase: HomeActivityPhase;
  readonly activity: ControlledActivityDto | null;
  readonly error: string | null;
}

export interface HomeLocalState {
  readonly activity?: HomeActivityState;
}

export interface HomeActivityView {
  readonly label: string;
  readonly remainingMonths: number | null;
  readonly remainingText: string;
  readonly canRetry: boolean;
  readonly retryLabel: string | null;
}

export interface HomeActionEntry {
  readonly id: string;
  readonly label: string;
  readonly hash: string;
  readonly hint: string;
}

export interface HomeCalendarView {
  readonly month: number;
  readonly monthText: string;
  readonly revision: number;
  readonly revisionText: string;
  readonly populationText: string;
}

export interface HomeEventLinkView {
  readonly characterId: string;
  readonly name: string | null;
  readonly ageMonths?: number;
  readonly locationName?: string;
}

export interface HomeEventView {
  readonly key: string;
  readonly month: number;
  readonly monthText: string;
  readonly title: string;
  readonly detail: string;
  readonly characterLinks: readonly HomeEventLinkView[];
}

export interface HomeControlledView {
  readonly characterId: string;
  readonly name: string | null;
  readonly ageMonths: number;
  readonly ageText: string;
  readonly locationName: string;
  readonly professionText: string;
  readonly healthText: string;
  readonly activityText: string;
  readonly lifeStatusLabel: string;
}

export interface HomeSpectatorView {
  readonly title: string;
  readonly description: string;
  readonly successionNote: string;
}

export interface HomeDeathPauseView {
  readonly title: string;
  readonly reasonText: string;
  readonly noticeText: string;
  readonly successorText: string;
  readonly optionText: string;
}

export interface HomeOperationErrorView {
  readonly message: string;
  readonly dataStatusText: string;
  readonly nextStep: string;
  readonly code: string;
  readonly unknown: boolean;
  readonly canRetry: boolean;
}

export interface HomeSessionErrorView {
  readonly code: string;
  readonly message: string;
  readonly dataStatusText: string;
  readonly nextStep: string;
}

export interface HomeView {
  readonly hasSession: boolean;
  readonly profileLabel: string | null;
  readonly actionEntries: readonly HomeActionEntry[];
  readonly activity: HomeActivityView | null;
  readonly activityNote: string | null;
  readonly calendar: HomeCalendarView | null;
  readonly controlledCharacter: HomeControlledView | null;
  readonly spectator: HomeSpectatorView | null;
  readonly deathPause: HomeDeathPauseView | null;
  readonly events: readonly HomeEventView[];
  readonly eventsEmpty: { readonly title: string; readonly description: string } | null;
  readonly advanceControl: string;
  readonly cancelControl: string;
  readonly advanceConfirmText: string | null;
  readonly focusOrder: readonly string[];
  readonly advanceDisabledReason: string | null;
  readonly cancelAvailable: boolean;
  readonly cancelDisabledReason: string | null;
  readonly progressText: string;
  readonly progress: { readonly completed: number; readonly total: number } | null;
  readonly committedMonths: number;
  readonly paused: boolean;
  readonly pauseReason: string | null;
  readonly resumeHint: string | null;
  readonly operationError: HomeOperationErrorView | null;
  readonly sessionError: HomeSessionErrorView | null;
  readonly unknownDataStatus: boolean;
}

function dataStatusText(status: DataStatus): string {
  if (status === 'saved') return '已提交的数据已持久保存。';
  if (status === 'unchanged') return '未写入、未改变任何数据。';
  return '数据状态无法确认，请先重试校验或重新打开存档核验。';
}

function isDiagnosticEvent(event: NarrativeEventDto): boolean {
  const type = typeof event.type === 'string' ? event.type : '';
  return /^(log|debug|diagnostic|trace)([_:]|$)/i.test(type);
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

function formatHealth(health: HealthSummaryDto): string {
  const captive = health.captive ? ' · 被俘' : '';
  return `体力 ${health.vitality} · 精力 ${health.energy} · 伤势 ${health.injuryCount}${captive}`;
}

function progressTextOf(committedMonths: number | null, operation: OperationState): string {
  if (committedMonths === null) return '尚无打开的会话；已提交 0 个月。';
  if (operation.status === 'running') {
    const progress = operation.progress;
    if (progress !== undefined && Number.isFinite(progress.total) && progress.total > 0) {
      return `已完成 ${progress.completed}/${progress.total}；已提交 ${committedMonths} 个月。`;
    }
    return `进度进行中（范围未知，不显示百分比）；已提交 ${committedMonths} 个月。`;
  }
  if (operation.status === 'failed') {
    return `上一次操作未完成；已提交 ${committedMonths} 个月（${dataStatusText(operation.dataStatus)}）。`;
  }
  return `当前没有进行中的推进；已提交 ${committedMonths} 个月。`;
}

function controlledViewOf(
  controlled: PersonSummaryDto,
  activityLabel: string | null,
): HomeControlledView {
  return {
    characterId: controlled.characterId,
    name: trimmedName(controlled.name),
    ageMonths: controlled.ageMonths,
    ageText: formatAgeText(controlled.ageMonths),
    locationName: controlled.locationName,
    professionText: controlled.professionLabel ?? '未记录职业',
    healthText: formatHealth(controlled.health),
    activityText: activityLabel ?? '未记录当前行动',
    lifeStatusLabel: controlled.lifeStatus === 'deceased' ? '已故' : '在世',
  };
}

function eventViewOf(event: NarrativeEventDto, controlled: PersonSummaryDto | null): HomeEventView {
  const seen = new Set<string>();
  const characterLinks: HomeEventLinkView[] = [];
  for (const characterId of event.characterIds) {
    if (seen.has(characterId)) continue;
    seen.add(characterId);
    if (controlled !== null && controlled.characterId === characterId) {
      characterLinks.push({
        characterId,
        name: trimmedName(controlled.name),
        ageMonths: controlled.ageMonths,
        locationName: controlled.locationName,
      });
    } else {
      characterLinks.push({ characterId, name: null });
    }
  }
  return {
    key: event.eventId,
    month: event.month,
    monthText: `第 ${event.month} 月`,
    title: event.title,
    detail: event.detail,
    characterLinks,
  };
}

export function parseAdvanceMonths(raw: string): AdvanceMonthsParse {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (text.length === 0) {
    return { ok: false, message: `请输入推进月数（${HOME_ADVANCE_MIN_MONTHS} 到 ${HOME_ADVANCE_MAX_MONTHS} 的整数）。` };
  }
  if (!/^\d+$/.test(text)) {
    return { ok: false, message: `推进月数必须为 ${HOME_ADVANCE_MIN_MONTHS} 到 ${HOME_ADVANCE_MAX_MONTHS} 的整数；不会自动调整输入值。` };
  }
  const months = Number(text);
  if (!Number.isSafeInteger(months) || months < HOME_ADVANCE_MIN_MONTHS || months > HOME_ADVANCE_MAX_MONTHS) {
    return { ok: false, message: `推进月数必须在 ${HOME_ADVANCE_MIN_MONTHS} 到 ${HOME_ADVANCE_MAX_MONTHS} 之间；不会自动调整输入值。` };
  }
  return { ok: true, months };
}

function profileLabelOf(snapshot: UiSnapshot): string | null {
  const session = snapshot.session;
  if (session.kind === 'none') return null;
  const labels = session.capabilities.map((label) => CAPABILITY_LABELS[label] ?? label);
  if (session.kind === 'm6') {
    return `生涯与天下：${labels.length > 0 ? labels.join(' · ') : '职业与交锋 · 文明与治理'}`;
  }
  return `标准与传承：${labels.length > 0 ? labels.join(' · ') : '标准与传承'}`;
}

function actionEntriesFor(snapshot: UiSnapshot): readonly HomeActionEntry[] {
  const session = snapshot.session;
  if (session.kind === 'none') return [];
  if (session.kind === 'm6') {
    return [
      { id: 'home-action-map', label: '地图与旅行', hash: '#/game/map', hint: '自由旅行与合约行程' },
      { id: 'home-action-skills', label: '修行与传授', hash: '#/game/skills', hint: '修行、职业与 100 经验传授' },
      { id: 'home-action-contracts', label: '合约与资源', hash: '#/game/contracts', hint: '发布、接受、撤销与资源转移' },
      { id: 'home-action-combat', label: '交锋与俘虏', hash: '#/game/combat', hint: '切磋、敌对、回避、逃脱与释放' },
      { id: 'home-action-family', label: '家族与授权', hash: '#/game/family', hint: '亲属、继承顺位与委托' },
      { id: 'home-action-nations', label: '天下与治理', hash: '#/game/nations', hint: '建村、机构、研究与战争' },
    ];
  }
  return [
    { id: 'home-action-mystery', label: '秘境', hash: '#/game/mystery', hint: '遗迹探索、异兽、契约与灵域（M9 秘境入口）' },
    { id: 'home-action-legacy', label: '传承与历史', hash: '#/game/legacy', hint: '起点人物、Legends、快照与分支' },
  ];
}

function remainingTextOf(activity: ControlledActivityDto | null): string {
  if (activity === null) return '当前没有进行中的活动';
  const remaining = activity.remainingMonths;
  if (remaining === null || !Number.isFinite(remaining) || remaining < 0) return '剩余月数未记录';
  return `剩余 ${remaining} 个月`;
}

function activityViewOf(
  snapshot: UiSnapshot,
  dashboard: DashboardDto | null,
  local: HomeLocalState,
): { readonly activity: HomeActivityView | null; readonly activityNote: string | null } {
  const session = snapshot.session;
  if (session.kind === 'none' || dashboard === null) return { activity: null, activityNote: null };
  if (session.kind !== 'm6') {
    return {
      activity: null,
      activityNote: '「标准与传承」世界没有 M6 的修行/旅行/战斗活动，因此「进行中活动剩余月数」不适用；请使用下方的秘境入口。',
    };
  }
  const fallbackLabel = dashboard.controlledActivityLabel ?? '未记录当前行动';
  const state: HomeActivityState = local.activity ?? { phase: 'idle', activity: null, error: null };
  if (state.phase === 'ready') {
    const activity = state.activity;
    return {
      activity: {
        label: activity?.label ?? fallbackLabel,
        remainingMonths: activity?.remainingMonths ?? null,
        remainingText: remainingTextOf(activity),
        canRetry: false,
        retryLabel: null,
      },
      activityNote: null,
    };
  }
  if (state.phase === 'error') {
    return {
      activity: {
        label: fallbackLabel,
        remainingMonths: null,
        remainingText: '剩余月数暂不可用',
        canRetry: true,
        retryLabel: '重试读取活动',
      },
      activityNote: `读取活动剩余月数失败：${state.error ?? '未知错误'}；不会阻止推进。`,
    };
  }
  return {
    activity: {
      label: state.activity?.label ?? fallbackLabel,
      remainingMonths: state.activity?.remainingMonths ?? null,
      remainingText: '正在读取…',
      canRetry: false,
      retryLabel: null,
    },
    activityNote: '正在读取进行中活动的剩余月数…',
  };
}

function pauseNoticeOf(notices: readonly Notice[]): Notice | null {
  for (let index = notices.length - 1; index >= 0; index -= 1) {
    const notice = notices[index]!;
    if (notice.kind === 'error' && notice.persistent && notice.message.includes('推进已暂停')) return notice;
  }
  return null;
}

export function pauseReasonFromMessage(message: string): string {
  const prefix = '推进已暂停：';
  const start = message.indexOf(prefix);
  if (start < 0) return message.trim();
  const rest = message.slice(start + prefix.length);
  const end = rest.indexOf('（');
  return (end >= 0 ? rest.slice(0, end) : rest).trim();
}

function deathPauseViewOf(
  snapshot: UiSnapshot,
  controlled: PersonSummaryDto | null,
): HomeDeathPauseView | null {
  const notice = pauseNoticeOf(snapshot.notices);
  if (notice === null) return null;
  const reasonText = pauseReasonFromMessage(notice.message);
  const successorText = controlled !== null
    ? `继任者：${trimmedName(controlled.name) ?? '未记录姓名'}（已显示为当前受控角色）。`
    : '当前没有受控角色：以旁观身份继续观察世界，等待自然继任。';
  return {
    title: '主角死亡：推进已暂停',
    reasonText,
    noticeText: notice.message,
    successorText,
    optionText: '接下来可选择查看继任者，或以旁观身份继续观察世界；暂停期间不会自动推进月份。',
  };
}

function advanceConfirmTextOf(
  active: Exclude<UiSnapshot['session'], { readonly kind: 'none' }> | null,
  dashboardMonth: number | null,
  controlled: PersonSummaryDto | null,
  disabledReason: string | null,
): string | null {
  if (active === null || dashboardMonth === null) return null;
  if (disabledReason !== null) return `当前不可推进：${disabledReason}`;
  const spectatorNote = controlled === null ? '（旁观中：没有受控角色也继续观察世界）' : '';
  return `即将推进 1 月：第 ${dashboardMonth} 月 → 第 ${dashboardMonth + 1} 月${spectatorNote}；取消会保留已提交月份。`;
}

export function homeView(snapshot: UiSnapshot, local: HomeLocalState = {}): HomeView {
  const session = snapshot.session;
  const active = session.kind === 'none' ? null : session;
  const operation = snapshot.operation;
  const hasSession = active !== null;
  const unknownDataStatus = operation.status === 'failed' && operation.dataStatus === 'unknown';
  const committedMonths = active === null ? 0 : active.dashboard.month;
  const cancelAvailable = operation.status === 'running' && operation.cancelSupported;
  const cancelDisabledReason = operation.status === 'running' && !operation.cancelSupported
    ? '当前推进任务不支持取消，请等待运行结束。'
    : null;
  const progress = operation.status === 'running' && operation.progress !== undefined
    ? { completed: operation.progress.completed, total: operation.progress.total }
    : null;

  const dashboard = active === null ? null : active.dashboard;
  const controlled = dashboard === null ? null : dashboard.controlledCharacter;
  const controlledCharacter = controlled !== null && dashboard !== null
    ? controlledViewOf(controlled, dashboard.controlledActivityLabel)
    : null;
  const spectator: HomeSpectatorView | null = dashboard !== null && controlled === null
    ? {
        title: '旁观中：当前没有受控角色',
        description: '世界会按自然继任规则继续运行；也可以继续推进月份观察世界，出现继任者后近况会显示新的受控角色。',
        successionNote: '自然继任结果会记录在叙事事件中，可随时查看；这不是错误。',
      }
    : null;

  const events = dashboard === null
    ? []
    : dashboard.recentEvents
        .filter((event) => !isDiagnosticEvent(event))
        .slice(0, HOME_RECENT_EVENTS_LIMIT)
        .map((event) => eventViewOf(event, controlled));
  const eventsEmpty = events.length === 0
    ? { title: '还没有叙事事件', description: '推进月份后，最近的叙事记录会显示在这里。' }
    : null;

  let advanceDisabledReason: string | null = null;
  let resumeHint: string | null = null;
  if (active === null) {
    advanceDisabledReason = '当前没有打开的会话，无法推进月份。';
    resumeHint = '请先创建、继续或导入一个世界。';
  } else if (unknownDataStatus) {
    advanceDisabledReason = '上一次操作的数据状态无法确认，已禁止推进；请先重试校验或导出/重新载入后再操作。';
    resumeHint = '先重试校验或导出/重新载入，确认数据状态后再恢复推进。';
  } else if (operation.status === 'running') {
    advanceDisabledReason = `当前有进行中的操作（${operation.label}），请等待完成后再推进。`;
    resumeHint = '当前操作完成后即可恢复推进。';
  } else if (active.lock !== 'owned') {
    advanceDisabledReason = active.lock === 'read-only'
      ? '当前为只读模式：另一个标签正在写入，不能推进月份。'
      : '当前浏览器不支持单写者锁，不能推进月份。';
    resumeHint = active.lock === 'read-only'
      ? '关闭占用该世界的其它标签页后可恢复推进。'
      : '换用支持单写者锁的浏览器后可恢复推进。';
  }

  const pauseReason = advanceDisabledReason;
  const activityProjection = activityViewOf(snapshot, dashboard, local);
  return {
    hasSession,
    profileLabel: profileLabelOf(snapshot),
    actionEntries: actionEntriesFor(snapshot),
    activity: activityProjection.activity,
    activityNote: activityProjection.activityNote,
    calendar: active === null || dashboard === null
      ? null
      : {
          month: dashboard.month,
          monthText: `第 ${dashboard.month} 月`,
          revision: active.revision,
          revisionText: `修订 ${active.revision}`,
          populationText: `在世 ${dashboard.population.livingCharacters} 人 · 人物共 ${dashboard.population.totalCharacters} 人 · 聚落人口 ${dashboard.population.settlementPopulation}`,
        },
    controlledCharacter,
    spectator,
    deathPause: deathPauseViewOf(snapshot, controlled),
    events,
    eventsEmpty,
    advanceControl: HOME_ADVANCE_CONTROL,
    cancelControl: HOME_CANCEL_CONTROL,
    advanceConfirmText: advanceConfirmTextOf(active, dashboard?.month ?? null, controlled, advanceDisabledReason),
    focusOrder: ['home-advance-1', 'home-advance-12', 'home-advance-more', 'home-actions', 'home-events'],
    advanceDisabledReason,
    cancelAvailable,
    cancelDisabledReason,
    progressText: progressTextOf(active === null ? null : dashboard?.month ?? null, operation),
    progress,
    committedMonths,
    paused: advanceDisabledReason !== null,
    pauseReason,
    resumeHint: advanceDisabledReason === null ? null : resumeHint,
    operationError: operation.status === 'failed'
      ? {
          message: operation.message,
          dataStatusText: dataStatusText(operation.dataStatus),
          nextStep: operation.nextStep,
          code: operation.code,
          unknown: operation.dataStatus === 'unknown',
          canRetry: active !== null,
        }
      : null,
    sessionError: active === null
      ? {
          code: 'NOT_OPENED',
          message: '尚未打开世界，无法显示近况。',
          dataStatusText: '未改动任何数据。',
          nextStep: '请先创建、继续或导入一个世界。',
        }
      : null,
    unknownDataStatus,
  };
}

interface ControlButtonProps {
  readonly id: string;
  readonly variant?: 'primary' | 'secondary' | 'quiet' | 'danger';
  readonly reason: string | null;
  readonly onClick?: () => void;
  readonly busy?: boolean;
  readonly busyLabel?: string;
  readonly control?: string;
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

export default function HomePage({ snapshot, actions }: PageProps): ComponentChildren {
  const [moreMonths, setMoreMonths] = useState('');
  const [moreError, setMoreError] = useState<string | null>(null);
  const [activityState, setActivityState] = useState<HomeActivityState>(() => ({
    phase: 'idle',
    activity: null,
    error: null,
  }));
  const [activityRetry, setActivityRetry] = useState(0);

  const session = snapshot.session;
  const m6Active = session.kind === 'm6';
  const scopeKey = session.kind === 'none'
    ? ''
    : `${session.kind}:${session.epoch}:${session.scope.engine}:${session.scope.worldId}:${session.scope.branchId}:${session.revision}`;

  useEffect(() => {
    if (session.kind !== 'm6') return;
    let active = true;
    setActivityState((current) => ({ phase: 'loading', activity: current.activity, error: null }));
    void actions.readDomain({ kind: 'skills' }).then((result) => {
      if (!active) return;
      if (!result.ok) {
        setActivityState({ phase: 'error', activity: null, error: result.message });
        return;
      }
      setActivityState({ phase: 'ready', activity: result.value.controlledActivity, error: null });
    });
    return () => {
      active = false;
    };
  }, [m6Active, scopeKey, actions, activityRetry]);

  const local: HomeLocalState = m6Active
    ? { activity: activityState }
    : { activity: { phase: 'not-applicable', activity: null, error: null } };
  const view = homeView(snapshot, local);

  const runAdvance = (months: number): void => {
    if (view.advanceDisabledReason !== null) return;
    setMoreError(null);
    void actions.advance(months);
  };

  const submitMore = (): void => {
    const parsed = parseAdvanceMonths(moreMonths);
    if (!parsed.ok) {
      setMoreError(parsed.message);
      return;
    }
    runAdvance(parsed.months);
  };

  const twelveMonthProps: ButtonProps = view.advanceDisabledReason === null
    ? { id: 'home-advance-12', variant: 'secondary', onClick: () => runAdvance(12), children: '推进 12 月' }
    : {
        id: 'home-advance-12',
        variant: 'secondary',
        disabled: true,
        disabledReason: view.advanceDisabledReason,
        children: '推进 12 月',
      };
  const moreProps: ButtonProps = view.advanceDisabledReason === null
    ? { id: 'home-advance-more', variant: 'secondary', onClick: submitMore, children: '推进指定月数' }
    : {
        id: 'home-advance-more',
        variant: 'secondary',
        disabled: true,
        disabledReason: view.advanceDisabledReason,
        children: '推进指定月数',
      };

  return (
    <div class="ui-home">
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

      {view.operationError !== null ? (
        <ErrorPanel
          title="操作未完成"
          message={view.operationError.message}
          dataStatus={view.operationError.dataStatusText}
          nextStep={view.operationError.nextStep}
          code={view.operationError.code}
          actions={
            <>
              {view.operationError.canRetry ? (
                <Button variant="secondary" onClick={() => { void actions.retry(); }}>
                  重试
                </Button>
              ) : null}
              <a class="ui-button ui-button-secondary" href="#/game/saves">前往存档</a>
            </>
          }
        />
      ) : null}

      {view.deathPause !== null ? (
        <section class="ui-card ui-home-death-pause" role="alert" aria-labelledby="home-death-pause-title">
          <h2 id="home-death-pause-title" class="ui-card-title">{view.deathPause.title}</h2>
          <p class="ui-home-death-reason">{`原因：${view.deathPause.reasonText}`}</p>
          <p>{view.deathPause.successorText}</p>
          <p>{view.deathPause.optionText}</p>
        </section>
      ) : null}

      {view.calendar !== null ? (
        <Card title="月历" subtitle={`${view.calendar.monthText} · ${view.calendar.revisionText}`}>
          {view.profileLabel !== null ? (
            <p class="ui-home-profile">玩法：{view.profileLabel}</p>
          ) : null}
          <p class="ui-home-population">{view.calendar.populationText}</p>
        </Card>
      ) : null}

      <Card title="行动入口">
        {view.actionEntries.length > 0 ? (
          <ul id="home-actions" class="ui-home-actions">
            {view.actionEntries.map((entry) => (
              <li key={entry.id} class="ui-home-action">
                <a
                  class="ui-button ui-button-secondary"
                  href={entry.hash}
                  onClick={(event) => {
                    event.preventDefault();
                    actions.navigate(entry.hash);
                  }}
                >
                  {entry.label}
                </a>
                <span class="ui-home-action-hint">{entry.hint}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p class="ui-home-action-empty">打开世界后，这里会显示当前玩法可用的行动入口。</p>
        )}
      </Card>

      <Card title="主角摘要">
        {view.controlledCharacter !== null ? (
          <>
            <p class="ui-home-name">
              <PersonLink
                characterId={view.controlledCharacter.characterId}
                name={view.controlledCharacter.name}
              />
            </p>
            <dl class="ui-home-summary">
              <dt>年龄</dt>
              <dd>{view.controlledCharacter.ageText}</dd>
              <dt>地点</dt>
              <dd>{view.controlledCharacter.locationName}</dd>
              <dt>职业</dt>
              <dd>{view.controlledCharacter.professionText}</dd>
              <dt>当前行动</dt>
              <dd>{view.controlledCharacter.activityText}</dd>
              {view.activity !== null ? (
                <>
                  <dt>进行中活动</dt>
                  <dd>
                    {view.activity.label} · {view.activity.remainingText}
                  </dd>
                </>
              ) : null}
              <dt>健康</dt>
              <dd>{view.controlledCharacter.healthText}</dd>
              <dt>状态</dt>
              <dd>{view.controlledCharacter.lifeStatusLabel}</dd>
            </dl>
          </>
        ) : view.spectator !== null ? (
          <Empty
            title={view.spectator.title}
            description={`${view.spectator.description} ${view.spectator.successionNote}`}
          />
        ) : (
          <p>尚无主角摘要。</p>
        )}
        {view.activityNote !== null ? (
          <div class="ui-home-activity-note" role="status">
            <p>{view.activityNote}</p>
            {view.activity?.canRetry === true ? (
              <Button variant="secondary" onClick={() => setActivityRetry((tick) => tick + 1)}>
                {view.activity.retryLabel ?? '重试读取活动'}
              </Button>
            ) : null}
          </div>
        ) : null}
      </Card>

      <Card title="推进">
        <div class="ui-home-advance-actions">
          <ControlButton
            id="home-advance-1"
            variant="primary"
            reason={view.advanceDisabledReason}
            control={view.advanceControl}
            onClick={() => runAdvance(1)}
          >
            推进 1 月
          </ControlButton>
          <Button {...twelveMonthProps} />
        </div>
        <Field
          id="home-more-months"
          label="自定义推进月数"
          value={moreMonths}
          onInput={(value) => {
            setMoreMonths(value);
            setMoreError(null);
          }}
          hint="输入 1 到 600 的整数；超出范围不会自动调整。"
          error={moreError ?? undefined}
          inputMode="numeric"
          maxLength={6}
        />
        <div class="ui-home-advance-actions">
          <Button {...moreProps} />
        </div>
        {view.advanceConfirmText !== null ? (
          <p class="ui-home-confirm-text" role="status">
            {view.advanceConfirmText}
          </p>
        ) : null}
        {view.paused && view.pauseReason !== null ? (
          <p class="ui-home-pause" role="status">
            {`暂停原因：${view.pauseReason}${view.resumeHint !== null ? ` 恢复条件：${view.resumeHint}` : ''}`}
          </p>
        ) : (
          <p class="ui-home-ready" role="status">
            可以推进月份；取消推进时已提交的月份会保留。
          </p>
        )}
        {view.cancelAvailable ? (
          <>
            <Progress
              label="推进进度"
              completed={view.progress?.completed ?? 0}
              total={view.progress?.total ?? 0}
              committedMonths={view.committedMonths}
              cancelSupported
            />
            <ControlButton
              id="home-advance-cancel"
              variant="secondary"
              reason={null}
              control={view.cancelControl}
              onClick={() => { void actions.cancelAdvance(); }}
            >
              取消推进
            </ControlButton>
          </>
        ) : (
          <>
            <p class="ui-progress-text">{view.progressText}</p>
            {view.cancelDisabledReason !== null ? (
              <p class="ui-progress-cancel">{view.cancelDisabledReason}</p>
            ) : null}
          </>
        )}
      </Card>

      <Card title="叙事事件">
        {view.events.length > 0 ? (
          <ul id="home-events" class="ui-home-events">
            {view.events.map((event) => (
              <li key={event.key} class="ui-home-event">
                <p class="ui-home-event-meta">
                  {event.monthText} · {event.title}
                </p>
                <p class="ui-home-event-detail">{event.detail}</p>
                {event.characterLinks.length > 0 ? (
                  <div class="ui-home-event-links">
                    {event.characterLinks.map((link) => (
                      <PersonLink
                        key={link.characterId}
                        characterId={link.characterId}
                        name={link.name}
                        ageMonths={link.ageMonths}
                        locationName={link.locationName}
                      />
                    ))}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        ) : view.eventsEmpty !== null ? (
          <Empty title={view.eventsEmpty.title} description={view.eventsEmpty.description} />
        ) : null}
      </Card>
    </div>
  );
}
