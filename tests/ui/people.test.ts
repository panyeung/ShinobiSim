import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { DataStatus, PortResult } from '../../src/ui/adapters/port';
import type {
  DashboardDto,
  EngineId,
  PeoplePageDto,
  PeoplePageQuery,
  PersonSummaryDto,
  SessionScope,
  UiSnapshot,
  UiSession,
} from '../../src/ui/model';
import PeoplePage, {
  PEOPLE_DEFAULT_PAGE_SIZE,
  PEOPLE_MAX_PAGE_SIZE,
  PEOPLE_SEARCH_MAX_LENGTH,
  acceptPeopleRead,
  beginPeopleRead,
  buildPeopleQuery,
  defaultPeopleControls,
  initialPeopleReadState,
  peopleFilterState,
  peopleQueryKey,
  peopleView,
  type PeopleControls,
  type PeopleReadOutcome,
  type PeopleReadState,
} from '../../src/ui/pages/people';

type ActiveSession = Exclude<UiSession, { readonly kind: 'none' }>;

const SCOPE: SessionScope = { engine: 'm9', worldId: 'world_a', branchId: 'main' };

function summaryOf(characterId: string, overrides: Partial<PersonSummaryDto> = {}): PersonSummaryDto {
  return {
    characterId,
    name: '沈青',
    ageMonths: 240,
    lifeStatus: 'living',
    locationId: 'province_01',
    locationName: '霜原',
    professionId: 'profession_swordsman',
    professionLabel: '剑客',
    health: { vitality: 700, energy: 500, injuryCount: 0, captive: false },
    ...overrides,
  };
}

function dashboardOf(): DashboardDto {
  return {
    scope: SCOPE,
    revision: 3,
    month: 12,
    controlledCharacterId: 'character_000001',
    controlledCharacter: summaryOf('character_000001'),
    controlledActivityLabel: '修行',
    population: { livingCharacters: 2, totalCharacters: 2, settlementPopulation: 100 },
    recentEvents: [],
    archiveGap: { archiveFloor: 1, legacyUnavailable: 0, complete: true },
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

function snapshotOf(session: UiSession = sessionOf()): UiSnapshot {
  return {
    route: { id: 'people', params: {} },
    session,
    operation: { status: 'idle' },
    notices: [],
    prefs: { schemaVersion: 1, developer: false, motion: 'system', helpSeen: false },
    catalog: [],
    selection: { characterId: null },
    developer: false,
  };
}

function pageOf(overrides: Partial<PeoplePageDto> = {}): PeoplePageDto {
  return {
    scope: SCOPE,
    revision: 3,
    page: 0,
    pageSize: PEOPLE_DEFAULT_PAGE_SIZE,
    total: 2,
    hasNext: false,
    items: [summaryOf('character_000001')],
    ...overrides,
  };
}

function controlsOf(overrides: Partial<PeopleControls> = {}): PeopleControls {
  return { search: '', aliveOnly: false, page: 0, pageSize: PEOPLE_DEFAULT_PAGE_SIZE, ...overrides };
}

function okPage(value: PeoplePageDto): PortResult<PeoplePageDto> {
  return { ok: true, value };
}

function failed(
  code = 'READ_FAILED',
  dataStatus: DataStatus = 'unchanged',
): PortResult<PeoplePageDto> {
  return {
    ok: false,
    code,
    dataStatus,
    message: '读取人物失败；未写入、未改变任何数据。',
    nextStep: '未发生持久变更；修正后重试即可。',
  };
}

describe('M10 people view: query validation and pagination boundaries', () => {
  it('default-exports a page component for the static route glob', () => {
    expect(typeof PeoplePage).toBe('function');
  });

  it('rejects pageSize 0/51 and accepts 0/1/49/50/51 page indices without clamping', () => {
    expect(buildPeopleQuery(controlsOf({ pageSize: 1 })).ok).toBe(true);
    expect(buildPeopleQuery(controlsOf({ pageSize: 49 })).ok).toBe(true);
    expect(buildPeopleQuery(controlsOf({ pageSize: PEOPLE_MAX_PAGE_SIZE })).ok).toBe(true);
    for (const pageSize of [0, 51, -1, 1.5, Number.NaN]) {
      const result = buildPeopleQuery(controlsOf({ pageSize }));
      expect(result.ok, `pageSize=${pageSize}`).toBe(false);
      expect('query' in result).toBe(false);
      if (!result.ok) expect(result.reason).toContain(`1 到 ${PEOPLE_MAX_PAGE_SIZE}`);
    }
    for (const page of [0, 1, 49, 50, 51]) {
      const result = buildPeopleQuery(controlsOf({ page }));
      expect(result.ok, `page=${page}`).toBe(true);
      if (result.ok) expect(result.query.page).toBe(page);
    }
    for (const page of [-1, 1.5, Number.NaN]) {
      const result = buildPeopleQuery(controlsOf({ page }));
      expect(result.ok).toBe(false);
      expect('query' in result).toBe(false);
    }
  });

  it('builds the query with trimmed search, optional aliveOnly and rejects overlong search', () => {
    expect(buildPeopleQuery(controlsOf({ search: '  沈  ', aliveOnly: true, page: 2, pageSize: 50 }))).toEqual({
      ok: true,
      query: { page: 2, pageSize: 50, search: '沈', aliveOnly: true },
    });
    expect(buildPeopleQuery(controlsOf({ search: '   ', aliveOnly: false }))).toEqual({
      ok: true,
      query: { page: 0, pageSize: PEOPLE_DEFAULT_PAGE_SIZE },
    });
    expect(buildPeopleQuery(controlsOf({ search: 'a'.repeat(PEOPLE_SEARCH_MAX_LENGTH) })).ok).toBe(true);
    const tooLong = buildPeopleQuery(controlsOf({ search: 'a'.repeat(PEOPLE_SEARCH_MAX_LENGTH + 1) }));
    expect(tooLong.ok).toBe(false);
    expect('query' in tooLong).toBe(false);
    if (!tooLong.ok) expect(tooLong.reason).toContain(String(PEOPLE_SEARCH_MAX_LENGTH));
  });

  it('defaults pageSize to 25 and exposes visible search / alive filter state', () => {
    expect(defaultPeopleControls()).toEqual({ search: '', aliveOnly: false, page: 0, pageSize: PEOPLE_DEFAULT_PAGE_SIZE });
    const idle = peopleFilterState({ search: '', aliveOnly: false });
    expect(idle).toMatchObject({
      searchText: '',
      searchActive: false,
      aliveOnly: false,
      aliveOnlyLabel: '显示全部人物',
      hasActiveFilters: false,
      summaryText: '未设置筛选',
    });
    const active = peopleFilterState({ search: '  沈  ', aliveOnly: true });
    expect(active.searchText).toBe('沈');
    expect(active.searchActive).toBe(true);
    expect(active.aliveOnly).toBe(true);
    expect(active.aliveOnlyLabel).toBe('仅显示在世人物');
    expect(active.hasActiveFilters).toBe(true);
    expect(active.summaryText).toContain('搜索：沈');
    expect(active.summaryText).toContain('仅显示在世人物');
  });

  it('property: generated valid controls round-trip in-range pageSize and exact page/search (fast-check)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 100 }),
        fc.integer({ min: 1, max: PEOPLE_MAX_PAGE_SIZE }),
        fc.string({ maxLength: 40 }),
        fc.boolean(),
        (page, pageSize, rawSearch, aliveOnly) => {
          const result = buildPeopleQuery({ page, pageSize, search: rawSearch, aliveOnly });
          expect(result.ok).toBe(true);
          if (result.ok) {
            expect(result.query.page).toBe(page);
            expect(result.query.pageSize).toBe(pageSize);
            expect(result.query.aliveOnly).toBe(aliveOnly ? true : undefined);
            const trimmed = rawSearch.trim();
            if (trimmed.length > 0) expect(result.query.search).toBe(trimmed);
            else expect(result.query.search).toBeUndefined();
          }
        },
      ),
      { seed: 20261226, numRuns: 100 },
    );
  });
});

describe('M10 people view: view model projection', () => {
  it('treats a null page as no projection (not an empty success list)', () => {
    const view = peopleView(snapshotOf(), null);
    expect(view.listState).toBe('none');
    expect(view.rows).toEqual([]);
    expect(view.pageText).toBeNull();
    expect(view.canResetFilters).toBe(false);
    expect(view.sessionError).toBeNull();
    expect(view.scopeRejected).toBe(false);
    expect(view.invalidDto).toBeNull();
  });

  it('reports a three-part session error when no session is open', () => {
    const view = peopleView(snapshotOf({ kind: 'none' }), pageOf());
    expect(view.hasSession).toBe(false);
    expect(view.sessionError).not.toBeNull();
    expect(view.sessionError?.code).toBe('NOT_OPENED');
    expect(view.sessionError?.message).toContain('尚未打开');
    expect(view.sessionError?.dataStatusText.length).toBeGreaterThan(0);
    expect(view.sessionError?.nextStep.length).toBeGreaterThan(0);
    expect(view.listState).toBe('none');
    expect(view.rows).toEqual([]);
  });

  it('projects rows with name/age/location/profession/health and 1-based page text', () => {
    const view = peopleView(snapshotOf(), pageOf({
      page: 1,
      total: 57,
      hasNext: true,
      items: [
        summaryOf('character_000001', { name: '沈青', ageMonths: 240 }),
        summaryOf('character_000002', {
          name: '',
          ageMonths: 6,
          lifeStatus: 'deceased',
          professionLabel: null,
          health: { vitality: 0, energy: 0, injuryCount: 3, captive: true },
        }),
      ],
    }));
    expect(view.listState).toBe('ready');
    expect(view.rows).toHaveLength(2);
    expect(view.rows[0]).toMatchObject({
      characterId: 'character_000001',
      name: '沈青',
      ageMonths: 240,
      ageText: '20 岁',
      locationName: '霜原',
      professionText: '剑客',
      lifeStatusLabel: '在世',
    });
    expect(view.rows[0]?.healthText).toContain('体力 700');
    expect(view.rows[0]?.healthText).toContain('精力 500');
    expect(view.rows[1]).toMatchObject({
      name: null,
      ageText: '6 个月',
      professionText: '未记录职业',
      lifeStatusLabel: '已故',
    });
    expect(view.rows[1]?.healthText).toContain('被俘');
    expect(view.total).toBe(57);
    expect(view.page).toBe(1);
    expect(view.pageSize).toBe(25);
    expect(view.totalPages).toBe(3);
    expect(view.hasPrev).toBe(true);
    expect(view.hasNext).toBe(true);
    expect(view.pageText).toContain('第 2 页');
    expect(view.pageText).toContain('共 3 页');
    expect(view.pageText).toContain('57');
  });

  it('keeps pageSize boundaries strict in the DTO projection (rejects 0/51, accepts 1/49/50)', () => {
    for (const pageSize of [1, 49, 50]) {
      const view = peopleView(snapshotOf(), pageOf({ pageSize, total: 3, items: [summaryOf('character_000001')] }));
      expect(view.invalidDto, `pageSize=${pageSize}`).toBeNull();
      expect(view.listState).toBe('ready');
    }
    for (const pageSize of [0, 51]) {
      const view = peopleView(snapshotOf(), pageOf({ pageSize }));
      expect(view.invalidDto, `pageSize=${pageSize}`).not.toBeNull();
      expect(view.listState).toBe('none');
      expect(view.rows).toEqual([]);
      expect(view.pageText).toBeNull();
    }
    const badPage = peopleView(snapshotOf(), pageOf({ page: -1 }));
    expect(badPage.invalidDto).not.toBeNull();
    expect(badPage.listState).toBe('none');
  });

  it('shows an empty (non-error) state that can clear filters when there are no matches', () => {
    const view = peopleView(snapshotOf(), pageOf({ total: 0, items: [], hasNext: false }));
    expect(view.listState).toBe('empty');
    expect(view.rows).toEqual([]);
    expect(view.canResetFilters).toBe(true);
    expect(view.emptyTitle.length).toBeGreaterThan(0);
    expect(view.emptyDescription).toContain('清除');
    expect(view.sessionError).toBeNull();
    expect(view.invalidDto).toBeNull();
    expect(view.scopeRejected).toBe(false);
  });

  it('rejects page DTOs from another scope instead of displaying them', () => {
    const otherScope: SessionScope = { engine: 'm9', worldId: 'world_b', branchId: 'main' };
    for (const scope of [
      otherScope,
      { ...SCOPE, branchId: 'branch_x' },
      { ...SCOPE, engine: 'm5' as EngineId },
    ]) {
      const view = peopleView(snapshotOf(), pageOf({ scope }));
      expect(view.scopeRejected).toBe(true);
      expect(view.listState).toBe('none');
      expect(view.rows).toEqual([]);
      expect(view.pageText).toBeNull();
    }
  });

  it('builds query keys from scope/epoch/filters but not revision', () => {
    const query: PeoplePageQuery = { page: 0, pageSize: 25 };
    const first = peopleQueryKey(snapshotOf(), query);
    expect(first).not.toBeNull();
    expect(peopleQueryKey(snapshotOf(sessionOf({ revision: 99 })), query)).toBe(first);
    expect(peopleQueryKey(snapshotOf(), { ...query, page: 1 })).not.toBe(first);
    expect(peopleQueryKey(snapshotOf(), { ...query, search: '沈' })).not.toBe(first);
    expect(peopleQueryKey(snapshotOf(), { ...query, aliveOnly: true })).not.toBe(first);
    expect(peopleQueryKey(snapshotOf(sessionOf({ epoch: 2 })), query)).not.toBe(first);
    expect(peopleQueryKey(snapshotOf(sessionOf({
      scope: { engine: 'm9', worldId: 'world_b', branchId: 'main' },
    })), query)).not.toBe(first);
    expect(peopleQueryKey(snapshotOf({ kind: 'none' }), query)).toBeNull();
  });
});

describe('M10 people view: read race handling and state adoption', () => {
  it('ignores out-of-order responses and late STALE results, clearing old data on a new query', () => {
    let state: PeopleReadState = initialPeopleReadState();
    expect(state.phase).toBe('idle');

    state = beginPeopleRead(state, { queryKey: 'q1', requestId: 1 });
    expect(state.phase).toBe('loading');
    expect(state.page).toBeNull();

    // New query starts before the first response settles.
    state = beginPeopleRead(state, { queryKey: 'q2', requestId: 2 });
    expect(state.page).toBeNull();

    // Late response for the superseded query is ignored even if it resolves first.
    state = acceptPeopleRead(state, { requestId: 1, queryKey: 'q1', result: okPage(pageOf({ page: 9 })) });
    expect(state.page).toBeNull();
    expect(state.phase).toBe('loading');

    // Mismatched queryKey is ignored even with the current requestId.
    state = acceptPeopleRead(state, { requestId: 2, queryKey: 'q1', result: okPage(pageOf({ page: 8 })) });
    expect(state.page).toBeNull();

    state = acceptPeopleRead(state, { requestId: 2, queryKey: 'q2', result: okPage(pageOf({ page: 2 })) });
    expect(state.phase).toBe('ready');
    expect(state.page?.page).toBe(2);
    expect(state.error).toBeNull();
    expect(state.stale).toBe(false);
  });

  it('drops stale concurrent responses for repeated queries and keeps the latest accepted projection', () => {
    let state = initialPeopleReadState();
    state = beginPeopleRead(state, { queryKey: 'q', requestId: 1 });
    state = acceptPeopleRead(state, { requestId: 1, queryKey: 'q', result: okPage(pageOf({ page: 1 })) });
    expect(state.page?.page).toBe(1);

    // Two repeated refreshes of the same query are in flight; the later one resolves first.
    state = beginPeopleRead(state, { queryKey: 'q', requestId: 2 });
    expect(state.phase).toBe('loading');
    expect(state.page?.page).toBe(1);
    state = beginPeopleRead(state, { queryKey: 'q', requestId: 3 });
    state = acceptPeopleRead(state, { requestId: 3, queryKey: 'q', result: okPage(pageOf({ page: 3 })) });
    expect(state.page?.page).toBe(3);
    state = acceptPeopleRead(state, { requestId: 2, queryKey: 'q', result: okPage(pageOf({ page: 2 })) });
    expect(state.page?.page).toBe(3);
    expect(state.phase).toBe('ready');
  });

  it('keeps the old projection and marks it not-latest when the same query refresh fails', () => {
    let state = initialPeopleReadState();
    state = beginPeopleRead(state, { queryKey: 'q', requestId: 1 });
    state = acceptPeopleRead(state, { requestId: 1, queryKey: 'q', result: okPage(pageOf({ page: 1, total: 10 })) });
    state = beginPeopleRead(state, { queryKey: 'q', requestId: 2 });
    expect(state.error).toBeNull();
    state = acceptPeopleRead(state, { requestId: 2, queryKey: 'q', result: failed() });
    expect(state.phase).toBe('error');
    expect(state.page?.page).toBe(1);
    expect(state.page?.total).toBe(10);
    expect(state.stale).toBe(true);
    expect(state.error).toEqual({
      code: 'READ_FAILED',
      dataStatus: 'unchanged',
      message: '读取人物失败；未写入、未改变任何数据。',
      nextStep: '未发生持久变更；修正后重试即可。',
    });

    // A different query clears the old projection even if its own read fails.
    state = beginPeopleRead(state, { queryKey: 'q2', requestId: 3 });
    expect(state.page).toBeNull();
    expect(state.stale).toBe(false);
    expect(state.error).toBeNull();
    state = acceptPeopleRead(state, { requestId: 3, queryKey: 'q2', result: failed('OTHER', 'unknown') });
    expect(state.phase).toBe('error');
    expect(state.page).toBeNull();
    expect(state.stale).toBe(false);
    expect(state.error?.code).toBe('OTHER');
    expect(state.error?.dataStatus).toBe('unknown');

    // Retry success clears the error and stale marker.
    state = beginPeopleRead(state, { queryKey: 'q2', requestId: 4 });
    expect(state.phase).toBe('loading');
    expect(state.error).toBeNull();
    state = acceptPeopleRead(state, { requestId: 4, queryKey: 'q2', result: okPage(pageOf({ page: 0 })) });
    expect(state.phase).toBe('ready');
    expect(state.stale).toBe(false);
    expect(state.error).toBeNull();
  });

  it('ignores STALE results without overwriting the kept projection', () => {
    let state = initialPeopleReadState();
    state = beginPeopleRead(state, { queryKey: 'q', requestId: 1 });
    state = acceptPeopleRead(state, { requestId: 1, queryKey: 'q', result: okPage(pageOf({ page: 4 })) });
    state = beginPeopleRead(state, { queryKey: 'q', requestId: 2 });
    const outcome: PeopleReadOutcome = {
      requestId: 2,
      queryKey: 'q',
      result: {
        ok: false,
        code: 'STALE',
        dataStatus: 'unchanged',
        message: '读取结果已过期：会话或数据版本已变化，旧结果已丢弃。',
        nextStep: '请按当前会话重新读取。',
      },
    };
    state = acceptPeopleRead(state, outcome);
    expect(state.page?.page).toBe(4);
    expect(state.error).toBeNull();
    expect(state.stale).toBe(false);
    expect(state.phase).toBe('loading');
  });

  it('property: responses from any non-current request id never change the adopted projection (fast-check)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 20 }),
        fc.integer({ min: 0, max: 50 }),
        (currentId, lateIdOffset) => {
          const lateId = currentId + lateIdOffset + 1;
          let state = initialPeopleReadState();
          state = beginPeopleRead(state, { queryKey: 'q', requestId: currentId });
          state = acceptPeopleRead(state, { requestId: currentId, queryKey: 'q', result: okPage(pageOf({ page: 1 })) });
          const before: PeopleReadState = state;
          const after = acceptPeopleRead(state, {
            requestId: lateId,
            queryKey: 'q',
            result: okPage(pageOf({ page: 7 })),
          });
          expect(after).toEqual(before);
          expect(after.page?.page).toBe(1);
        },
      ),
      { seed: 20261226, numRuns: 80 },
    );
  });
});

describe('M11 people view: biography entry point and five states', () => {
  it('links the controlled character biography without exposing raw ids in display text', () => {
    const view = peopleView(snapshotOf(), pageOf());
    expect(view.controlledLink).not.toBeNull();
    expect(view.controlledLink?.characterId).toBe('character_000001');
    expect(view.controlledLink?.name).toBe('沈青');
    expect(view.controlledLink?.label).toContain('分类传记');
    expect(view.controlledLink?.label).toContain('技能与关系');
    expect(view.controlledLink?.hint).toContain('基础档案');
    expect(view.controlledLink?.hint).not.toContain('character_000001');
    expect(JSON.stringify(view)).not.toContain('阶段2');
    expect(JSON.stringify(view)).not.toContain('阶段 2');
  });

  it('normal: ready list rows plus pagination controls', () => {
    const view = peopleView(snapshotOf(), pageOf({ page: 1, total: 57, hasNext: true }));
    expect(view.listState).toBe('ready');
    expect(view.hasNext).toBe(true);
    expect(view.hasPrev).toBe(true);
    expect(view.pageText).toContain('第 2 页');
  });

  it('empty/disabled: no matches offers clearing filters; empty filter state is explicit', () => {
    const view = peopleView(snapshotOf(), pageOf({ total: 0, items: [], hasNext: false }));
    expect(view.listState).toBe('empty');
    expect(view.canResetFilters).toBe(true);
    expect(view.emptyTitle.length).toBeGreaterThan(0);
  });

  it('error: rejects another scope and invalid DTOs with explicit errors', () => {
    const other = peopleView(snapshotOf(), pageOf({ scope: { engine: 'm9', worldId: 'world_b', branchId: 'main' } }));
    expect(other.scopeRejected).toBe(true);
    expect(other.listState).toBe('none');
    const invalid = peopleView(snapshotOf(), pageOf({ pageSize: 0 }));
    expect(invalid.invalidDto).not.toBeNull();
  });

  it('pending: null page is a loading/no-projection state, not an empty success list', () => {
    const view = peopleView(snapshotOf(), null);
    expect(view.listState).toBe('none');
    expect(view.rows).toEqual([]);
    expect(view.pageText).toBeNull();
  });

  it('confirmation focus is N/A on this read page: no write or confirm controls exist', () => {
    const view = peopleView(snapshotOf(), pageOf());
    const serialized = JSON.stringify(view);
    expect(serialized).not.toContain('confirmRequired');
    expect(serialized).not.toContain('onConfirm');
    expect(serialized).not.toContain('确认执行');
  });
});
