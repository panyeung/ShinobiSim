/**
 * M10 home page (近况) — design §5.2, §6, D53/D55.
 *
 * The component only renders the snapshot-derived projection; `homeView` is a
 * pure function exported for node tests. Writes (advance/cancel/retry) go
 * through the injected `UiActions`. Stage 1 has no ordinary goal summary in
 * `DashboardDto`, so that row states 「阶段2接入」 instead of fabricating a
 * dependency.
 */
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';

import type { DataStatus } from '../adapters/port';
import type {
  HealthSummaryDto,
  NarrativeEventDto,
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

const HOME_STAGE2_GOAL_NOTICE = '普通目标摘要：阶段2接入';

export type AdvanceMonthsParse =
  | { readonly ok: true; readonly months: number }
  | { readonly ok: false; readonly message: string };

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
  readonly goalSummaryText: string;
  readonly lifeStatusLabel: string;
}

export interface HomeSpectatorView {
  readonly title: string;
  readonly description: string;
  readonly successionNote: string;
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
  readonly calendar: HomeCalendarView | null;
  readonly controlledCharacter: HomeControlledView | null;
  readonly spectator: HomeSpectatorView | null;
  readonly events: readonly HomeEventView[];
  readonly eventsEmpty: { readonly title: string; readonly description: string } | null;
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
    goalSummaryText: HOME_STAGE2_GOAL_NOTICE,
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

export function homeView(snapshot: UiSnapshot): HomeView {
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
        description: '世界会按自然继任规则继续运行；出现继任者后，近况会显示新的受控角色。',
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
  } else if (controlled === null) {
    advanceDisabledReason = '当前没有受控角色（旁观中），无法推进月份；等待自然继任。';
    resumeHint = '出现受控角色（自然继任或选择角色）后可恢复推进。';
  }

  const pauseReason = advanceDisabledReason;
  return {
    hasSession,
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
    events,
    eventsEmpty,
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

export default function HomePage({ snapshot, actions }: PageProps): ComponentChildren {
  const view = homeView(snapshot);
  const [moreMonths, setMoreMonths] = useState('');
  const [moreError, setMoreError] = useState<string | null>(null);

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

  const oneMonthProps: ButtonProps = view.advanceDisabledReason === null
    ? { id: 'home-advance-1', variant: 'primary', onClick: () => runAdvance(1), children: '推进 1 月' }
    : {
        id: 'home-advance-1',
        variant: 'primary',
        disabled: true,
        disabledReason: view.advanceDisabledReason,
        children: '推进 1 月',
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

      {view.calendar !== null ? (
        <Card title="月历" subtitle={`${view.calendar.monthText} · ${view.calendar.revisionText}`}>
          <p class="ui-home-population">{view.calendar.populationText}</p>
        </Card>
      ) : null}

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
              <dt>健康</dt>
              <dd>{view.controlledCharacter.healthText}</dd>
              <dt>状态</dt>
              <dd>{view.controlledCharacter.lifeStatusLabel}</dd>
              <dt>目标摘要</dt>
              <dd>{view.controlledCharacter.goalSummaryText}</dd>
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
      </Card>

      <Card title="推进">
        <div class="ui-home-advance-actions">
          <Button {...oneMonthProps} />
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
          <Progress
            label="推进进度"
            completed={view.progress?.completed ?? 0}
            total={view.progress?.total ?? 0}
            committedMonths={view.committedMonths}
            cancelSupported
            onCancel={() => { void actions.cancelAdvance(); }}
          />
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
          <ul class="ui-home-events">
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
