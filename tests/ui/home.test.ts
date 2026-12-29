import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import HomePage, {
  HOME_ADVANCE_CONTROL,
  HOME_ADVANCE_MAX_MONTHS,
  HOME_ADVANCE_MIN_MONTHS,
  HOME_CANCEL_CONTROL,
  HOME_RECENT_EVENTS_LIMIT,
  homeView,
  parseAdvanceMonths,
  type HomeActivityState,
} from '../../src/ui/pages/home';
import type { ControlledActivityDto } from '../../src/ui/domains';
import type {
  ArchiveGapDto,
  DashboardDto,
  NarrativeEventDto,
  Notice,
  OperationState,
  PersonSummaryDto,
  SessionScope,
  UiSnapshot,
  UiSession,
} from '../../src/ui/model';

type ActiveSession = Exclude<UiSession, { readonly kind: 'none' }>;

const SCOPE: SessionScope = { engine: 'm9', worldId: 'world_a', branchId: 'main' };
const ARCHIVE_GAP: ArchiveGapDto = { archiveFloor: 1, legacyUnavailable: 0, complete: true };

const CONTROLLED: PersonSummaryDto = {
  characterId: 'character_000001',
  name: '沈青',
  ageMonths: 240,
  lifeStatus: 'living',
  locationId: 'province_01',
  locationName: '霜原',
  professionId: 'profession_swordsman',
  professionLabel: '剑客',
  health: { vitality: 700, energy: 500, injuryCount: 2, captive: false },
};

function eventOf(overrides: Partial<NarrativeEventDto> = {}): NarrativeEventDto {
  return {
    eventId: 'event_000001',
    sequence: 1,
    month: 12,
    type: 'character_born',
    title: '角色诞生',
    detail: '霜原迎来了新的生命。',
    characterIds: ['character_000001'],
    ...overrides,
  };
}

function dashboardOf(overrides: Partial<DashboardDto> = {}): DashboardDto {
  return {
    scope: SCOPE,
    revision: 3,
    month: 12,
    controlledCharacterId: CONTROLLED.characterId,
    controlledCharacter: CONTROLLED,
    controlledActivityLabel: '修行',
    population: { livingCharacters: 10, totalCharacters: 20, settlementPopulation: 300 },
    recentEvents: [eventOf()],
    archiveGap: ARCHIVE_GAP,
    ...overrides,
  };
}

function sessionOf(overrides: Partial<ActiveSession> = {}): ActiveSession {
  return {
    kind: 'm9',
    epoch: 1,
    scope: SCOPE,
    capabilities: ['standard-legacy'],
    revision: 3,
    dashboard: dashboardOf(),
    lock: 'owned',
    ...overrides,
  };
}

function snapshotOf(options: {
  readonly session?: UiSession;
  readonly operation?: OperationState;
  readonly developer?: boolean;
  readonly notices?: readonly Notice[];
} = {}): UiSnapshot {
  return {
    route: { id: 'home', params: {} },
    session: options.session ?? sessionOf(),
    operation: options.operation ?? { status: 'idle' },
    notices: options.notices ?? [],
    prefs: { schemaVersion: 1, developer: options.developer === true, motion: 'system', helpSeen: false },
    catalog: [],
    selection: { characterId: null },
    developer: options.developer === true,
  };
}

const ACTIVITY: ControlledActivityDto = {
  kind: 'training',
  label: '修行（剑术）',
  skillId: 'skill_sword',
  remainingMonths: 2,
};

function activityState(overrides: Partial<HomeActivityState> = {}): HomeActivityState {
  return { phase: 'ready', activity: ACTIVITY, error: null, ...overrides };
}

function visibleStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) visibleStrings(item, out);
  } else if (typeof value === 'object' && value !== null) {
    for (const item of Object.values(value)) visibleStrings(item, out);
  }
  return out;
}

describe('M10 home view: advance gating, progress, cancel and errors', () => {
  it('default-exports a page component for the static route glob', () => {
    expect(typeof HomePage).toBe('function');
  });

  it('disables advancing with an explicit reason when no session is open', () => {
    const view = homeView(snapshotOf({ session: { kind: 'none' } }));
    expect(view.hasSession).toBe(false);
    expect(view.sessionError).not.toBeNull();
    expect(view.sessionError?.message).toContain('尚未打开');
    expect(view.sessionError?.dataStatusText.length).toBeGreaterThan(0);
    expect(view.sessionError?.nextStep.length).toBeGreaterThan(0);
    expect(view.advanceDisabledReason).not.toBeNull();
    expect(view.advanceDisabledReason).toContain('会话');
    expect(view.paused).toBe(true);
    expect(view.pauseReason).toBe(view.advanceDisabledReason);
    expect(view.resumeHint).not.toBeNull();
    expect(view.cancelAvailable).toBe(false);
    expect(view.controlledCharacter).toBeNull();
    expect(view.spectator).toBeNull();
    expect(view.events).toEqual([]);
    expect(view.calendar).toBeNull();
  });

  it('blocks advancing while an operation is running and reports progress/cancel from the operation', () => {
    const running: OperationState = {
      status: 'running',
      id: 'ui-op-1',
      label: '推进月份',
      progress: { completed: 3, total: 12 },
      cancelSupported: true,
    };
    const view = homeView(snapshotOf({
      session: sessionOf({ dashboard: dashboardOf({ month: 2 }) }),
      operation: running,
    }));
    expect(view.advanceDisabledReason).not.toBeNull();
    expect(view.advanceDisabledReason).toContain('进行中');
    expect(view.paused).toBe(true);
    expect(view.resumeHint).toContain('完成');
    expect(view.cancelAvailable).toBe(true);
    expect(view.cancelDisabledReason).toBeNull();
    expect(view.progress).toEqual({ completed: 3, total: 12 });
    expect(view.committedMonths).toBe(2);
    expect(view.progressText).toContain('已完成 3/12');
    expect(view.progressText).toContain('已提交 2 个月');

    const unsupported = homeView(snapshotOf({
      operation: { status: 'running', id: 'ui-op-2', label: '推进月份', progress: { completed: 1, total: 4 }, cancelSupported: false },
    }));
    expect(unsupported.cancelAvailable).toBe(false);
    expect(unsupported.cancelDisabledReason).not.toBeNull();
    expect(unsupported.cancelDisabledReason).toContain('不支持取消');
    expect(unsupported.progressText).toContain('已提交 12 个月');

    const noRange = homeView(snapshotOf({
      operation: { status: 'running', id: 'ui-op-3', label: '推进月份', cancelSupported: true },
    }));
    expect(noRange.progress).toBeNull();
    expect(noRange.progressText).toContain('范围未知');
    expect(noRange.progressText).not.toContain('%');
    expect(noRange.progressText).toContain('已提交 12 个月');
  });

  it('forbids advancing when the last operation data status is unknown and keeps retry available', () => {
    const failure: OperationState = {
      status: 'failed',
      code: 'DATA_UNKNOWN',
      dataStatus: 'unknown',
      message: '推进月份失败；数据状态无法确认。',
      nextStep: '请重新打开该存档核验当前状态后再操作。',
    };
    const view = homeView(snapshotOf({ operation: failure }));
    expect(view.unknownDataStatus).toBe(true);
    expect(view.advanceDisabledReason).not.toBeNull();
    expect(view.advanceDisabledReason).toContain('无法确认');
    expect(view.paused).toBe(true);
    expect(view.pauseReason).toBe(view.advanceDisabledReason);
    expect(view.resumeHint).not.toBeNull();
    expect(view.operationError).not.toBeNull();
    expect(view.operationError).toMatchObject({
      code: 'DATA_UNKNOWN',
      unknown: true,
      canRetry: true,
      message: failure.message,
      nextStep: failure.nextStep,
    });
    expect(view.operationError?.dataStatusText).toContain('无法确认');
    expect(view.sessionError).toBeNull();
    expect(view.progressText).toContain('已提交 12 个月');
  });

  it('keeps advancing possible after a known-status failure while surfacing the three-part error and retry', () => {
    const failure: OperationState = {
      status: 'failed',
      code: 'INVALID_INPUT',
      dataStatus: 'unchanged',
      message: '推进月份失败；未写入、未改变任何数据。',
      nextStep: '未发生持久变更；修正后重试即可。',
    };
    const view = homeView(snapshotOf({ operation: failure }));
    expect(view.unknownDataStatus).toBe(false);
    expect(view.advanceDisabledReason).toBeNull();
    expect(view.paused).toBe(false);
    expect(view.pauseReason).toBeNull();
    expect(view.resumeHint).toBeNull();
    expect(view.operationError).not.toBeNull();
    expect(view.operationError).toMatchObject({ code: 'INVALID_INPUT', unknown: false, canRetry: true });
    expect(view.operationError?.dataStatusText).toContain('未改变');
    expect(view.operationError?.message).toBe(failure.message);
    expect(view.operationError?.nextStep).toBe(failure.nextStep);
  });

  it('disables advancing with the lock reason for read-only or unsupported locks', () => {
    const readOnly = homeView(snapshotOf({ session: sessionOf({ lock: 'read-only' }) }));
    expect(readOnly.advanceDisabledReason).not.toBeNull();
    expect(readOnly.advanceDisabledReason).toContain('只读');
    expect(readOnly.resumeHint).toContain('标签');
    const unsupported = homeView(snapshotOf({ session: sessionOf({ lock: 'unsupported' }) }));
    expect(unsupported.advanceDisabledReason).not.toBeNull();
    expect(unsupported.advanceDisabledReason).toContain('单写者锁');
    expect(unsupported.resumeHint).toContain('浏览器');
  });

  it('shows a spectator state with natural succession copy instead of an error when there is no controlled character', () => {
    const dashboard = dashboardOf({
      controlledCharacterId: null,
      controlledCharacter: null,
      controlledActivityLabel: null,
      recentEvents: [],
    });
    const view = homeView(snapshotOf({ session: sessionOf({ dashboard }) }));
    expect(view.controlledCharacter).toBeNull();
    expect(view.spectator).not.toBeNull();
    expect(view.spectator?.title).toContain('旁观');
    expect(`${view.spectator?.description}${view.spectator?.successionNote}`).toContain('自然继任');
    expect(view.spectator?.description).toContain('继续推进');
    expect(view.sessionError).toBeNull();
    expect(view.operationError).toBeNull();
    expect(view.unknownDataStatus).toBe(false);
    // M11 A11/B09: a spectator (no controlled character) may still advance the world.
    expect(view.advanceDisabledReason).toBeNull();
    expect(view.advanceConfirmText).toContain('旁观');
    expect(view.events).toEqual([]);
    expect(view.eventsEmpty).not.toBeNull();
    expect(view.eventsEmpty?.title).toContain('还没有');
  });
});

describe('M10 home view: calendar, controlled summary and narrative events', () => {
  it('projects the calendar and controlled character summary without M10 stage-2 placeholders', () => {
    const view = homeView(snapshotOf());
    expect(view.hasSession).toBe(true);
    expect(view.sessionError).toBeNull();
    expect(view.calendar).not.toBeNull();
    expect(view.calendar).toMatchObject({ month: 12, monthText: '第 12 月', revision: 3, revisionText: '修订 3' });
    expect(view.calendar?.populationText).toContain('10');
    expect(view.controlledCharacter).not.toBeNull();
    expect(view.controlledCharacter?.characterId).toBe('character_000001');
    expect(view.controlledCharacter?.name).toBe('沈青');
    expect(view.controlledCharacter?.ageText).toBe('20 岁');
    expect(view.controlledCharacter?.locationName).toBe('霜原');
    expect(view.controlledCharacter?.professionText).toBe('剑客');
    expect(view.controlledCharacter?.activityText).toBe('修行');
    expect(view.controlledCharacter?.healthText).toContain('700');
    expect(view.controlledCharacter?.healthText).toContain('伤势 2');
    expect(view.controlledCharacter?.lifeStatusLabel).toBe('在世');
    expect(view.spectator).toBeNull();
    const strings = visibleStrings(view).join('\n');
    expect(strings).not.toContain('阶段2');
    expect(strings).not.toContain('阶段 2');
    expect(strings).not.toContain('无目标');
    expect(strings).not.toContain('无技能');
    expect(strings).not.toContain('无亲属');
  });

  it('caps events at 50, drops diagnostic LOG-like events and never exposes raw event types', () => {
    const events: NarrativeEventDto[] = Array.from({ length: 60 }, (_, index) => eventOf({
      eventId: `event_${String(index).padStart(4, '0')}`,
      sequence: index,
      month: index,
      type: index === 0 ? 'debug_log' : 'character_born',
      title: index === 0 ? '调试日志' : '角色诞生',
      detail: index === 0 ? 'raw LOG line' : `第 ${index} 条叙事记录。`,
      characterIds: index === 1 ? ['character_000001', 'character_other'] : [],
    }));
    const view = homeView(snapshotOf({
      session: sessionOf({ dashboard: dashboardOf({ recentEvents: events }) }),
    }));
    expect(view.events).toHaveLength(HOME_RECENT_EVENTS_LIMIT);
    for (const event of view.events) {
      expect(Object.keys(event)).not.toContain('type');
      expect(event.title).not.toContain('调试');
      expect(event.detail).not.toContain('LOG');
    }
    const serialized = JSON.stringify(view.events);
    expect(serialized).not.toContain('character_born');
    expect(serialized).not.toContain('debug_log');
    const first = view.events[0];
    expect(first?.monthText).toBe('第 1 月');
    expect(first?.characterLinks).toEqual([
      { characterId: 'character_000001', name: '沈青', ageMonths: 240, locationName: '霜原' },
      { characterId: 'character_other', name: null },
    ]);
  });

  it('shows a non-error empty state when there are no narrative events', () => {
    const view = homeView(snapshotOf({
      session: sessionOf({ dashboard: dashboardOf({ recentEvents: [] }) }),
    }));
    expect(view.events).toEqual([]);
    expect(view.eventsEmpty).not.toBeNull();
    expect(view.sessionError).toBeNull();
    expect(view.operationError).toBeNull();
  });

  it('property: the projected event list never exceeds the 50-event limit (fast-check)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 80 }), (count) => {
        const events = Array.from({ length: count }, (_, index) => eventOf({
          eventId: `event_${index}`,
          sequence: index,
          type: index % 7 === 0 ? 'diagnostic_trace' : 'character_born',
        }));
        const view = homeView(snapshotOf({
          session: sessionOf({ dashboard: dashboardOf({ recentEvents: events }) }),
        }));
        expect(view.events.length).toBeLessThanOrEqual(HOME_RECENT_EVENTS_LIMIT);
        expect(view.events.every((event) => !event.title.includes('diagnostic'))).toBe(true);
        expect(JSON.stringify(view.events)).not.toContain('diagnostic_trace');
      }),
      { seed: 20261226, numRuns: 60 },
    );
  });
});

describe('M10 home view: custom advance months validation', () => {
  it('accepts 1..600 and rejects 0/601 without clamping', () => {
    expect(parseAdvanceMonths('1')).toEqual({ ok: true, months: 1 });
    expect(parseAdvanceMonths('12')).toEqual({ ok: true, months: 12 });
    expect(parseAdvanceMonths('600')).toEqual({ ok: true, months: 600 });
    expect(parseAdvanceMonths(' 12 ')).toEqual({ ok: true, months: 12 });

    for (const raw of ['0', '601', '-1', '1.5', 'abc', '', '1e2', '12abc']) {
      const result = parseAdvanceMonths(raw);
      expect(result.ok, raw).toBe(false);
      expect('months' in result, raw).toBe(false);
      if (!result.ok) {
        expect(result.message.length).toBeGreaterThan(0);
        expect(result.message).toContain('1');
        expect(result.message).toContain('600');
      }
    }
  });

  it('property: any accepted value is exactly the parsed integer within 1..600 (never clamped, fast-check)', () => {
    fc.assert(
      fc.property(fc.integer({ min: -50, max: 700 }), (value) => {
        const result = parseAdvanceMonths(String(value));
        const inRange = value >= HOME_ADVANCE_MIN_MONTHS && value <= HOME_ADVANCE_MAX_MONTHS;
        expect(result.ok).toBe(inRange);
        if (result.ok) {
          expect(result.months).toBe(value);
        } else {
          expect('months' in result).toBe(false);
        }
      }),
      { seed: 20261226, numRuns: 150 },
    );

    fc.assert(
      fc.property(fc.string(), (raw) => {
        const result = parseAdvanceMonths(raw);
        if (result.ok) {
          expect(Number.isInteger(result.months)).toBe(true);
          expect(result.months).toBeGreaterThanOrEqual(HOME_ADVANCE_MIN_MONTHS);
          expect(result.months).toBeLessThanOrEqual(HOME_ADVANCE_MAX_MONTHS);
          expect(result.months).toBe(Number(raw.trim()));
        } else {
          expect('months' in result).toBe(false);
        }
      }),
      { seed: 20261226, numRuns: 120 },
    );
  });
});

function m6SessionOf(overrides: Partial<ActiveSession> = {}): ActiveSession {
  return {
    kind: 'm6',
    epoch: 1,
    scope: { engine: 'm6', worldId: 'world_m6', branchId: 'main' },
    capabilities: ['career-combat', 'civilization'],
    revision: 4,
    dashboard: dashboardOf({
      scope: { engine: 'm6', worldId: 'world_m6', branchId: 'main' },
      revision: 4,
      controlledActivityLabel: '修行（剑术）',
    }),
    lock: 'owned',
    ...overrides,
  };
}

function pauseNoticeOf(reason: string): Notice {
  return {
    kind: 'error',
    message: `推进已暂停：${reason}（已完成 1/1 个月，当前第 13 月，已提交月份保留）。`,
    persistent: true,
  };
}

describe('M11 home view: actions, activity remaining months and death pause (A11)', () => {
  it('shows profile capability labels and profile-specific action entries (M9 mystery entry, M6 actions)', () => {
    const m9 = homeView(snapshotOf(), { activity: { phase: 'not-applicable', activity: null, error: null } });
    expect(m9.profileLabel).toContain('标准与传承');
    expect(m9.actionEntries.map((entry) => entry.hash)).toContain('#/game/mystery');
    expect(m9.actionEntries.some((entry) => entry.label.includes('秘境'))).toBe(true);
    expect(m9.activityNote).toContain('不适用');

    const m6 = homeView(snapshotOf({ session: m6SessionOf() }), { activity: activityState() });
    expect(m6.profileLabel).toContain('生涯与天下');
    expect(m6.profileLabel).toContain('文明与治理');
    expect(m6.actionEntries.map((entry) => entry.hash)).toEqual(expect.arrayContaining([
      '#/game/map', '#/game/skills', '#/game/contracts', '#/game/combat', '#/game/family', '#/game/nations',
    ]));
    expect(m6.actionEntries.some((entry) => entry.hash === '#/game/mystery')).toBe(false);
  });

  it('shows the ongoing activity label and remaining months from the skills DTO, with loading/error/NA explanations', () => {
    const ready = homeView(snapshotOf({ session: m6SessionOf() }), { activity: activityState() });
    expect(ready.activity).not.toBeNull();
    expect(ready.activity?.label).toBe('修行（剑术）');
    expect(ready.activity?.remainingText).toBe('剩余 2 个月');
    expect(ready.activity?.remainingMonths).toBe(2);

    const none = homeView(snapshotOf({ session: m6SessionOf() }), {
      activity: activityState({ activity: null }),
    });
    expect(none.activity?.remainingText).toContain('当前没有进行中的活动');

    const loading = homeView(snapshotOf({ session: m6SessionOf() }), {
      activity: { phase: 'loading', activity: null, error: null },
    });
    expect(loading.activityNote).toContain('正在读取');
    expect(loading.activity?.label).toContain('修行');

    const failed = homeView(snapshotOf({ session: m6SessionOf() }), {
      activity: { phase: 'error', activity: null, error: '读取技能领域失败。' },
    });
    expect(failed.activityNote).toContain('读取技能领域失败');
    expect(failed.activityNote).toContain('不会阻止推进');

    const m9 = homeView(snapshotOf(), { activity: { phase: 'not-applicable', activity: null, error: null } });
    expect(m9.activity).toBeNull();
    expect(m9.activityNote).toContain('不适用');
    expect(m9.activityNote).toContain('秘境');
  });

  it('property: generated remaining-month counts render exact non-negative text (fast-check)', () => {
    fc.assert(
      fc.property(fc.integer({ min: -5, max: 600 }), (remaining) => {
        const view = homeView(snapshotOf({ session: m6SessionOf() }), {
          activity: activityState({ activity: { ...ACTIVITY, remainingMonths: remaining } }),
        });
        const text = view.activity?.remainingText ?? '';
        if (remaining >= 0) expect(text).toContain(String(remaining));
        else expect(text).toContain('未记录');
      }),
      { seed: 20261229, numRuns: 100 },
    );
  });

  it('surfaces the death pause reason and successor/spectator options while keeping advance available (B09)', () => {
    const withHeir = homeView(snapshotOf({ notices: [pauseNoticeOf('受控主角死亡，推进已暂停')] }), {});
    expect(withHeir.deathPause).not.toBeNull();
    expect(withHeir.deathPause?.title).toContain('推进已暂停');
    expect(withHeir.deathPause?.reasonText).toBe('受控主角死亡，推进已暂停');
    expect(withHeir.deathPause?.successorText).toContain('继任');
    expect(withHeir.deathPause?.optionText).toMatch(/继任|旁观/);
    expect(withHeir.advanceDisabledReason).toBeNull();

    const spectatorDashboard = dashboardOf({
      controlledCharacterId: null,
      controlledCharacter: null,
      controlledActivityLabel: null,
      recentEvents: [],
    });
    const spectator = homeView(snapshotOf({
      session: sessionOf({ dashboard: spectatorDashboard }),
      notices: [pauseNoticeOf('受控主角死亡，推进已暂停')],
    }), {});
    expect(spectator.spectator).not.toBeNull();
    expect(spectator.deathPause?.successorText).toContain('旁观');
    expect(spectator.advanceDisabledReason).toBeNull();
  });

  it('property: the projected death pause reason matches the generated reason text (fast-check)', () => {
    const reasonText = fc.array(
      fc.constantFrom('死', '亡', '继', '任', '旁', '观', '战', '伤', '寿', '终', 'A', '1', ' '),
      { minLength: 1, maxLength: 20 },
    ).map((parts) => `受控主角${parts.join('')}原因`);
    fc.assert(
      fc.property(reasonText, (reason) => {
        const view = homeView(snapshotOf({ notices: [pauseNoticeOf(reason)] }), {});
        expect(view.deathPause?.reasonText).toBe(reason);
      }),
      { seed: 20261229, numRuns: 80 },
    );
  });

  it('normal: exposes the advance confirmation summary and M11 control locators', () => {
    const view = homeView(snapshotOf(), {});
    expect(view.advanceControl).toBe(HOME_ADVANCE_CONTROL);
    expect(view.cancelControl).toBe(HOME_CANCEL_CONTROL);
    expect(HOME_ADVANCE_CONTROL).toBe('home.advance-submit');
    expect(HOME_CANCEL_CONTROL).toBe('home.advance-cancel');
    expect(view.advanceConfirmText).toContain('即将推进 1 月');
    expect(view.advanceConfirmText).toContain('取消会保留已提交月份');
    expect(view.focusOrder[0]).toBe('home-advance-1');
    expect(view.focusOrder).toContain('home-actions');
  });
});
