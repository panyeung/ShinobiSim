import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { DataStatus, PortResult } from '../../src/ui/adapters/port';
import type {
  ChroniclePageDto,
  DashboardDto,
  NarrativeEventDto,
  PersonSummaryDto,
  SessionScope,
  UiSnapshot,
  UiSession,
} from '../../src/ui/model';
import ChroniclePage, {
  CHRONICLE_DEFAULT_PAGE_SIZE,
  CHRONICLE_EVENT_TYPE_OPTIONS,
  CHRONICLE_MAX_PAGE_SIZE,
  CHRONICLE_PAGE_SIZE_OPTIONS,
  acceptChronicleRead,
  applyChronicleFilter,
  beginChronicleRead,
  buildChronicleQuery,
  chronicleQueryKey,
  chronicleView,
  defaultChronicleControls,
  initialChronicleReadState,
  nextChroniclePage,
  prevChroniclePage,
  resetChronicleFilters,
  type ChronicleControls,
  type ChronicleReadState,
} from '../../src/ui/pages/chronicle';

type ActiveSession = Exclude<UiSession, { readonly kind: 'none' }>;

const SCOPE: SessionScope = { engine: 'm9', worldId: 'world_a', branchId: 'main' };

const CONTROLLED: PersonSummaryDto = {
  characterId: 'character_000001',
  name: '沈青',
  ageMonths: 240,
  lifeStatus: 'living',
  locationId: 'province_01',
  locationName: '霜原',
  professionId: 'profession_swordsman',
  professionLabel: '剑客',
  health: { vitality: 700, energy: 500, injuryCount: 0, captive: false },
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
    population: { livingCharacters: 2, totalCharacters: 2, settlementPopulation: 100 },
    recentEvents: [],
    archiveGap: { archiveFloor: 1, legacyUnavailable: 0, complete: true },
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

function snapshotOf(session: UiSession = sessionOf()): UiSnapshot {
  return {
    route: { id: 'chronicle', params: {} },
    session,
    operation: { status: 'idle' },
    notices: [],
    prefs: { schemaVersion: 1, developer: false, motion: 'system', helpSeen: false },
    catalog: [],
    selection: { characterId: null },
    developer: false,
  };
}

function pageOf(overrides: Partial<ChroniclePageDto> = {}): ChroniclePageDto {
  return {
    scope: SCOPE,
    revision: 3,
    page: 0,
    pageSize: CHRONICLE_DEFAULT_PAGE_SIZE,
    total: 1,
    hasNext: false,
    monthFrom: null,
    monthTo: null,
    characterId: null,
    type: null,
    archiveFloor: 1,
    legacyUnavailable: 0,
    items: [eventOf()],
    ...overrides,
  };
}

function controlsOf(overrides: Partial<ChronicleControls> = {}): ChronicleControls {
  return { ...defaultChronicleControls(), ...overrides };
}

function okPage(value: ChroniclePageDto): PortResult<ChroniclePageDto> {
  return { ok: true, value };
}

function failed(code = 'READ_FAILED', dataStatus: DataStatus = 'unchanged'): PortResult<ChroniclePageDto> {
  return {
    ok: false,
    code,
    dataStatus,
    message: '读取编年史失败；未写入、未改变任何数据。',
    nextStep: '未发生持久变更；修正后重试即可。',
  };
}

function collectStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out);
  } else if (typeof value === 'object' && value !== null) {
    for (const item of Object.values(value)) collectStrings(item, out);
  }
  return out;
}

describe('M10 chronicle view: filter query validation and reset', () => {
  it('default-exports a page component for the static route glob', () => {
    expect(typeof ChroniclePage).toBe('function');
  });

  it('defaults and resets filters to an empty first page of size 25', () => {
    const defaults = defaultChronicleControls();
    expect(defaults).toEqual({
      monthFrom: '',
      monthTo: '',
      characterId: '',
      type: '',
      page: 0,
      pageSize: CHRONICLE_DEFAULT_PAGE_SIZE,
    });
    expect(resetChronicleFilters()).toEqual(defaults);
  });

  it('accepts month range, person, type and page fields, omitting blank filters', () => {
    expect(buildChronicleQuery(controlsOf({}))).toEqual({
      ok: true,
      query: { page: 0, pageSize: CHRONICLE_DEFAULT_PAGE_SIZE },
    });
    expect(buildChronicleQuery(controlsOf({
      monthFrom: '3',
      monthTo: '12',
      characterId: 'character_000001',
      type: 'character_died',
      page: 2,
      pageSize: 50,
    }))).toEqual({
      ok: true,
      query: {
        page: 2,
        pageSize: 50,
        monthFrom: 3,
        monthTo: 12,
        characterId: 'character_000001',
        type: 'character_died',
      },
    });
    expect(buildChronicleQuery(controlsOf({ monthFrom: ' 0 ', monthTo: '' }))).toEqual({
      ok: true,
      query: { page: 0, pageSize: CHRONICLE_DEFAULT_PAGE_SIZE, monthFrom: 0 },
    });
  });

  it('rejects invalid months, inverted ranges and invalid page/pageSize/tokens without clamping', () => {
    for (const monthFrom of ['-1', '1.5', 'abc', '1e2']) {
      const result = buildChronicleQuery(controlsOf({ monthFrom }));
      expect(result.ok, monthFrom).toBe(false);
      expect('query' in result).toBe(false);
      if (!result.ok) expect(result.reason).toContain('起始月');
    }
    const inverted = buildChronicleQuery(controlsOf({ monthFrom: '12', monthTo: '3' }));
    expect(inverted.ok).toBe(false);
    if (!inverted.ok) expect(inverted.reason).toContain('不得晚于');
    expect(buildChronicleQuery(controlsOf({ monthFrom: '3', monthTo: '3' })).ok).toBe(true);

    for (const pageSize of [0, 51, -1, 1.5]) {
      const result = buildChronicleQuery(controlsOf({ pageSize }));
      expect(result.ok, `pageSize=${pageSize}`).toBe(false);
      expect('query' in result).toBe(false);
    }
    for (const pageSize of [1, 49, CHRONICLE_MAX_PAGE_SIZE]) {
      expect(buildChronicleQuery(controlsOf({ pageSize })).ok, `pageSize=${pageSize}`).toBe(true);
    }
    for (const page of [0, 1, 49, 50, 51]) {
      const result = buildChronicleQuery(controlsOf({ page }));
      expect(result.ok, `page=${page}`).toBe(true);
      if (result.ok) expect(result.query.page).toBe(page);
    }
    expect(buildChronicleQuery(controlsOf({ page: -1 })).ok).toBe(false);

    const tooLongPerson = buildChronicleQuery(controlsOf({ characterId: 'c'.repeat(65) }));
    expect(tooLongPerson.ok).toBe(false);
    if (!tooLongPerson.ok) expect(tooLongPerson.reason).toContain('人物');
    const tooLongType = buildChronicleQuery(controlsOf({ type: 't'.repeat(65) }));
    expect(tooLongType.ok).toBe(false);
    if (!tooLongType.ok) expect(tooLongType.reason).toContain('类型');
  });

  it('property: blank filters are omitted and parsed month values are never clamped (fast-check)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 500 }),
        fc.integer({ min: 0, max: 500 }),
        fc.integer({ min: 0, max: 50 }),
        fc.integer({ min: 1, max: CHRONICLE_MAX_PAGE_SIZE }),
        (from, to, page, pageSize) => {
          const controls = controlsOf({
            monthFrom: String(from),
            monthTo: String(to),
            page,
            pageSize,
          });
          const result = buildChronicleQuery(controls);
          if (from > to) {
            expect(result.ok).toBe(false);
            expect('query' in result).toBe(false);
          } else {
            expect(result.ok).toBe(true);
            if (result.ok) {
              expect(result.query.monthFrom).toBe(from);
              expect(result.query.monthTo).toBe(to);
              expect(result.query.page).toBe(page);
              expect(result.query.pageSize).toBe(pageSize);
            }
          }
        },
      ),
      { seed: 20261226, numRuns: 100 },
    );
  });

  it('exposes Chinese event type options backed by raw query tokens', () => {
    expect(CHRONICLE_EVENT_TYPE_OPTIONS.length).toBeGreaterThan(20);
    expect(CHRONICLE_EVENT_TYPE_OPTIONS.every((option) => option.value.length > 0 && option.label.length > 0)).toBe(true);
    const death = CHRONICLE_EVENT_TYPE_OPTIONS.find((option) => option.value === 'character_died');
    expect(death?.label).toBe('角色死亡');
    expect(CHRONICLE_EVENT_TYPE_OPTIONS.every((option) => !option.label.includes('_'))).toBe(true);
  });
});

describe('M10 chronicle view: view model, filters, pagination, archive gap and LOG separation', () => {
  it('treats a null page as no projection (not an empty success list)', () => {
    const view = chronicleView(snapshotOf(), null);
    expect(view.listState).toBe('none');
    expect(view.events).toEqual([]);
    expect(view.pageText).toBeNull();
    expect(view.archiveGap).toBeNull();
    expect(view.filters).toBeNull();
    expect(view.canResetFilters).toBe(false);
    expect(view.sessionError).toBeNull();
  });

  it('reports a three-part session error when no session is open', () => {
    const view = chronicleView(snapshotOf({ kind: 'none' }), pageOf());
    expect(view.hasSession).toBe(false);
    expect(view.sessionError).not.toBeNull();
    expect(view.sessionError?.code).toBe('NOT_OPENED');
    expect(view.sessionError?.message).toContain('尚未打开');
    expect(view.sessionError?.dataStatusText.length).toBeGreaterThan(0);
    expect(view.sessionError?.nextStep.length).toBeGreaterThan(0);
    expect(view.listState).toBe('none');
    expect(view.events).toEqual([]);
  });

  it('renders Chinese event cards with details and never exposes raw event types or LOG diagnostics', () => {
    const items: NarrativeEventDto[] = [
      eventOf({ eventId: 'event_000002', sequence: 2, month: 12, type: 'character_died', title: '角色死亡', detail: '第 12 月 · 沈青 去世（寿终）' }),
      eventOf({ eventId: 'event_000003', sequence: 1, month: 3, type: 'debug_log', title: '调试日志', detail: 'raw LOG diagnostic payload' }),
      eventOf({ eventId: 'event_000004', sequence: 0, month: 1, type: 'month_advanced', title: '月份推进', detail: '第 1 月 · 月份推进' }),
    ];
    const view = chronicleView(snapshotOf(), pageOf({ items, total: 3 }));
    expect(view.listState).toBe('ready');
    expect(view.events).toHaveLength(2);
    for (const event of view.events) {
      expect(Object.keys(event)).not.toContain('type');
      expect(event.title).not.toContain('调试');
      expect(event.detail).not.toContain('LOG');
      expect(event.monthText).toMatch(/^第 \d+ 月$/);
    }
    const serialized = JSON.stringify(view.events);
    expect(serialized).not.toContain('character_died');
    expect(serialized).not.toContain('month_advanced');
    expect(serialized).not.toContain('debug_log');
    expect(view.events[0]?.title).toBe('角色死亡');
    expect(view.events[0]?.detail).toContain('沈青');
  });

  it('projects applied filters as visible Chinese state without raw ids or raw enum tokens', () => {
    const filtered = chronicleView(snapshotOf(), pageOf({
      monthFrom: 3,
      monthTo: 12,
      characterId: 'character_000001',
      type: 'character_died',
    }));
    expect(filtered.filters).not.toBeNull();
    expect(filtered.filters).toMatchObject({
      monthFrom: 3,
      monthTo: 12,
      hasCharacter: true,
      typeLabel: '角色死亡',
      active: true,
    });
    expect(filtered.filters?.summaryText).toContain('第 3 月');
    expect(filtered.filters?.summaryText).toContain('第 12 月');
    expect(filtered.filters?.summaryText).toContain('人物');
    expect(filtered.filters?.summaryText).toContain('角色死亡');
    expect(filtered.filters?.summaryText).not.toContain('character_000001');
    expect(filtered.filters?.summaryText).not.toContain('character_died');

    const unfiltered = chronicleView(snapshotOf(), pageOf({}));
    expect(unfiltered.filters).toMatchObject({ active: false, summaryText: '未设置筛选', hasCharacter: false, typeLabel: null });
  });

  it('renders pagination total/hasNext and rejects out-of-range pageSize DTOs without clamping', () => {
    const page = chronicleView(snapshotOf(), pageOf({
      page: 1,
      pageSize: 25,
      total: 120,
      hasNext: true,
      items: [eventOf()],
    }));
    expect(page.total).toBe(120);
    expect(page.page).toBe(1);
    expect(page.pageSize).toBe(25);
    expect(page.totalPages).toBe(5);
    expect(page.hasPrev).toBe(true);
    expect(page.hasNext).toBe(true);
    expect(page.pageText).toContain('第 2 页');
    expect(page.pageText).toContain('共 5 页');
    expect(page.pageText).toContain('120');

    const last = chronicleView(snapshotOf(), pageOf({ page: 4, pageSize: 25, total: 100, hasNext: false }));
    expect(last.hasNext).toBe(false);
    expect(last.hasPrev).toBe(true);

    for (const pageSize of [1, 49, CHRONICLE_MAX_PAGE_SIZE]) {
      const valid = chronicleView(snapshotOf(), pageOf({ pageSize }));
      expect(valid.invalidDto, `pageSize=${pageSize}`).toBeNull();
    }
    for (const pageSize of [0, 51]) {
      const invalid = chronicleView(snapshotOf(), pageOf({ pageSize }));
      expect(invalid.invalidDto, `pageSize=${pageSize}`).not.toBeNull();
      expect(invalid.listState).toBe('none');
      expect(invalid.events).toEqual([]);
      expect(invalid.pageText).toBeNull();
    }
  });

  it('shows the complete archive gap notice and never claims 「完整历史」', () => {
    const gap = chronicleView(snapshotOf(), pageOf({ archiveFloor: 17, legacyUnavailable: 5 }));
    expect(gap.archiveGap).not.toBeNull();
    expect(gap.archiveGap).toMatchObject({ archiveFloor: 17, legacyUnavailable: 5, hasGap: true });
    expect(gap.archiveGap?.noticeText).toContain('第 1 月');
    expect(gap.archiveGap?.noticeText).toContain('第 16 月');
    expect(gap.archiveGap?.noticeText).toContain('第 17 月');
    expect(gap.archiveGap?.noticeText).toContain('5');
    expect(gap.archiveGap?.floorText).toContain('17');
    expect(gap.archiveGap?.legacyText).toContain('5');
    expect(collectStrings(gap).join('\n')).not.toContain('完整历史');

    const legacyOnly = chronicleView(snapshotOf(), pageOf({ archiveFloor: 1, legacyUnavailable: 3 }));
    expect(legacyOnly.archiveGap?.hasGap).toBe(true);
    expect(legacyOnly.archiveGap?.noticeText).toContain('3');
    expect(legacyOnly.archiveGap?.legacyText).toContain('3');
    expect(collectStrings(legacyOnly).join('\n')).not.toContain('完整历史');

    const noGap = chronicleView(snapshotOf(), pageOf({ archiveFloor: 1, legacyUnavailable: 0 }));
    expect(noGap.archiveGap).not.toBeNull();
    expect(noGap.archiveGap?.hasGap).toBe(false);
    expect(noGap.archiveGap?.legacyText).toBeNull();
    expect(noGap.archiveGap?.noticeText.length).toBeGreaterThan(0);
    expect(collectStrings(noGap).join('\n')).not.toContain('完整历史');
  });

  it('shows a non-error empty state with reset available when no events match filters', () => {
    const view = chronicleView(snapshotOf(), pageOf({
      monthFrom: 3,
      monthTo: 12,
      total: 0,
      items: [],
    }));
    expect(view.listState).toBe('empty');
    expect(view.events).toEqual([]);
    expect(view.canResetFilters).toBe(true);
    expect(view.emptyDescription).toContain('重置');
    expect(view.sessionError).toBeNull();
    expect(view.invalidDto).toBeNull();
    expect(view.scopeRejected).toBe(false);

    const initialEmpty = chronicleView(snapshotOf(), pageOf({ total: 0, items: [] }));
    expect(initialEmpty.listState).toBe('empty');
    expect(initialEmpty.canResetFilters).toBe(false);
    expect(initialEmpty.sessionError).toBeNull();
  });

  it('rejects page DTOs from another scope instead of displaying them', () => {
    const view = chronicleView(snapshotOf(), pageOf({
      scope: { engine: 'm9', worldId: 'world_b', branchId: 'main' },
    }));
    expect(view.scopeRejected).toBe(true);
    expect(view.listState).toBe('none');
    expect(view.events).toEqual([]);
    expect(view.pageText).toBeNull();
    expect(view.archiveGap).toBeNull();
  });

  it('offers person filter options with display labels only and no raw character ids', () => {
    const items: NarrativeEventDto[] = [
      eventOf({ characterIds: ['character_000001', 'character_000002'] }),
      eventOf({ eventId: 'event_000002', characterIds: ['character_000003'] }),
    ];
    const view = chronicleView(snapshotOf(), pageOf({ items, characterId: 'character_000002' }));
    const labels = view.personOptions.map((option) => option.label);
    expect(view.personOptions[0]).toEqual({ value: '', label: '全部人物' });
    expect(labels).toContain('沈青');
    for (const option of view.personOptions) {
      expect(option.label).not.toContain('character_');
      expect(option.label).not.toContain('character_000001');
    }
    const values = view.personOptions.map((option) => option.value);
    expect(values).toContain('character_000002');
    expect(values).toContain('character_000003');
  });
});

describe('M10 chronicle view: query keys, read race handling and state adoption', () => {
  it('builds query keys from scope/epoch/filters but not revision', () => {
    const query = { page: 0, pageSize: 25 };
    const first = chronicleQueryKey(snapshotOf(), query);
    expect(first).not.toBeNull();
    expect(chronicleQueryKey(snapshotOf(sessionOf({ revision: 99 })), query)).toBe(first);
    expect(chronicleQueryKey(snapshotOf(), { ...query, page: 1 })).not.toBe(first);
    expect(chronicleQueryKey(snapshotOf(), { ...query, monthFrom: 3 })).not.toBe(first);
    expect(chronicleQueryKey(snapshotOf(), { ...query, type: 'character_died' })).not.toBe(first);
    expect(chronicleQueryKey(snapshotOf(sessionOf({ epoch: 2 })), query)).not.toBe(first);
    expect(chronicleQueryKey(snapshotOf({ kind: 'none' }), query)).toBeNull();
  });

  it('ignores out-of-order responses and clears old data when the query changes', () => {
    let state: ChronicleReadState = initialChronicleReadState();
    state = beginChronicleRead(state, { queryKey: 'q1', requestId: 1 });
    state = beginChronicleRead(state, { queryKey: 'q2', requestId: 2 });
    state = acceptChronicleRead(state, { requestId: 1, queryKey: 'q1', result: okPage(pageOf({ page: 9 })) });
    expect(state.page).toBeNull();
    expect(state.phase).toBe('loading');
    state = acceptChronicleRead(state, { requestId: 2, queryKey: 'q2', result: okPage(pageOf({ page: 2 })) });
    expect(state.phase).toBe('ready');
    expect(state.page?.page).toBe(2);
  });

  it('keeps the old projection as not-latest on same-query failure and drops it on a new query', () => {
    let state: ChronicleReadState = initialChronicleReadState();
    state = beginChronicleRead(state, { queryKey: 'q', requestId: 1 });
    state = acceptChronicleRead(state, { requestId: 1, queryKey: 'q', result: okPage(pageOf({ page: 1, total: 30 })) });
    state = beginChronicleRead(state, { queryKey: 'q', requestId: 2 });
    state = acceptChronicleRead(state, { requestId: 2, queryKey: 'q', result: failed() });
    expect(state.phase).toBe('error');
    expect(state.page?.page).toBe(1);
    expect(state.stale).toBe(true);
    expect(state.error).toEqual({
      code: 'READ_FAILED',
      dataStatus: 'unchanged',
      message: '读取编年史失败；未写入、未改变任何数据。',
      nextStep: '未发生持久变更；修正后重试即可。',
    });

    state = beginChronicleRead(state, { queryKey: 'q2', requestId: 3 });
    expect(state.page).toBeNull();
    expect(state.stale).toBe(false);
    expect(state.error).toBeNull();
    state = acceptChronicleRead(state, { requestId: 3, queryKey: 'q2', result: okPage(pageOf({ page: 0 })) });
    expect(state.phase).toBe('ready');
    expect(state.stale).toBe(false);
    expect(state.error).toBeNull();
  });

  it('drops STALE results and ignores responses for a non-current request id (property)', () => {
    let state = initialChronicleReadState();
    state = beginChronicleRead(state, { queryKey: 'q', requestId: 1 });
    state = acceptChronicleRead(state, { requestId: 1, queryKey: 'q', result: okPage(pageOf({ page: 4 })) });
    state = beginChronicleRead(state, { queryKey: 'q', requestId: 2 });
    state = acceptChronicleRead(state, {
      requestId: 2,
      queryKey: 'q',
      result: {
        ok: false,
        code: 'STALE',
        dataStatus: 'unchanged',
        message: '读取结果已过期：会话或数据版本已变化，旧结果已丢弃。',
        nextStep: '请按当前会话重新读取。',
      },
    });
    expect(state.page?.page).toBe(4);
    expect(state.error).toBeNull();
    expect(state.phase).toBe('loading');

    fc.assert(
      fc.property(fc.integer({ min: 1, max: 20 }), fc.integer({ min: 0, max: 40 }), (currentId, offset) => {
        let scoped = beginChronicleRead(initialChronicleReadState(), { queryKey: 'q', requestId: currentId });
        scoped = acceptChronicleRead(scoped, { requestId: currentId, queryKey: 'q', result: okPage(pageOf({ page: 1 })) });
        const before: ChronicleReadState = scoped;
        const after = acceptChronicleRead(scoped, {
          requestId: currentId + offset + 1,
          queryKey: 'q',
          result: okPage(pageOf({ page: 8 })),
        });
        expect(after).toEqual(before);
        expect(after.page?.page).toBe(1);
      }),
      { seed: 20261226, numRuns: 60 },
    );
  });
});

describe('M11 chronicle view: complete filtering and pagination without duplicates or omissions', () => {
  it('exposes page size options including the default 25 and maximum 50', () => {
    expect(CHRONICLE_PAGE_SIZE_OPTIONS).toContain(CHRONICLE_DEFAULT_PAGE_SIZE);
    expect(CHRONICLE_PAGE_SIZE_OPTIONS).toContain(CHRONICLE_MAX_PAGE_SIZE);
    expect([...CHRONICLE_PAGE_SIZE_OPTIONS].every((size) => size >= 1 && size <= CHRONICLE_MAX_PAGE_SIZE)).toBe(true);
  });

  it('applying a filter resets page 0 and preserves the other filters', () => {
    const current = controlsOf({ page: 3, monthFrom: '2', type: 'character_died', characterId: 'character_000001' });
    const next = applyChronicleFilter(current, { monthTo: '12' });
    expect(next.page).toBe(0);
    expect(next.monthFrom).toBe('2');
    expect(next.characterId).toBe('character_000001');
    expect(next.type).toBe('character_died');
    expect(next.monthTo).toBe('12');
    expect(applyChronicleFilter(current, { pageSize: 50 }).page).toBe(0);
    expect(applyChronicleFilter(current, { pageSize: 50 }).pageSize).toBe(50);
    expect(nextChroniclePage(controlsOf({ page: 0 })).page).toBe(1);
    expect(nextChroniclePage(controlsOf({ page: 2 })).page).toBe(3);
    expect(prevChroniclePage(controlsOf({ page: 2 })).page).toBe(1);
    expect(prevChroniclePage(controlsOf({ page: 0 })).page).toBe(0);
  });

  it('property: walking pages with the page helpers yields every event exactly once (fast-check)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 120 }),
        fc.constantFrom(10, 25, 50),
        (count, pageSize) => {
          const full: NarrativeEventDto[] = Array.from({ length: count }, (_, index) => eventOf({
            eventId: `event_${String(index).padStart(4, '0')}`,
            sequence: index,
            month: Math.floor(index / 3),
          }));
          const totalPages = Math.max(1, Math.ceil(count / pageSize));
          let controls: ChronicleControls = controlsOf({ pageSize, page: 0 });
          const seen: string[] = [];
          let visited = 0;
          for (;;) {
            const start = controls.page * controls.pageSize;
            const items = full.slice(start, start + controls.pageSize);
            const hasNext = start + controls.pageSize < count;
            const dto = pageOf({
              page: controls.page,
              pageSize: controls.pageSize,
              total: count,
              hasNext,
              items,
            });
            const view = chronicleView(snapshotOf(), dto);
            expect(view.page).toBe(controls.page);
            expect(view.pageSize).toBe(controls.pageSize);
            expect(view.hasNext).toBe(hasNext);
            expect(view.hasPrev).toBe(controls.page > 0);
            expect(view.total).toBe(count);
            if (items.length > 0) {
              expect(view.rangeText).not.toBeNull();
              expect(view.rangeText).toContain(`共 ${count} 条`);
            }
            // Diagnostic events are filtered from display; generated events are ordinary.
            for (const event of view.events) seen.push(event.key);
            visited += 1;
            if (!hasNext) break;
            controls = nextChroniclePage(controls);
            expect(visited).toBeLessThanOrEqual(totalPages + 1);
          }
          expect(seen).toHaveLength(count);
          expect(new Set(seen).size).toBe(count);
          expect(seen).toEqual(full.map((event) => event.eventId));
          expect(controls.page).toBe(totalPages - 1);
        },
      ),
      { seed: 20261229, numRuns: 80 },
    );
  });

  it('range text describes the visible window and archive gaps stay honest (B22)', () => {
    const view = chronicleView(snapshotOf(), pageOf({ page: 1, pageSize: 25, total: 60, hasNext: true, archiveFloor: 7, legacyUnavailable: 2 }));
    expect(view.rangeText).toBe('第 26–50 条 / 共 60 条');
    expect(view.filters?.active).toBe(false);
    expect(view.archiveGap?.noticeText).toContain('第 6 月');
    expect(view.archiveGap?.noticeText).toContain('第 7 月');
    expect(view.archiveGap?.noticeText).toContain('2');
    expect(view.archiveGap?.hasGap).toBe(true);
  });

  it('filters are applied through the query (server-side), not only the current page', () => {
    const query = buildChronicleQuery(applyChronicleFilter(
      controlsOf({ page: 4, pageSize: 25 }),
      { monthFrom: '3', monthTo: '9', characterId: 'character_000001', type: 'character_died' },
    ));
    expect(query).toEqual({
      ok: true,
      query: {
        page: 0,
        pageSize: 25,
        monthFrom: 3,
        monthTo: 9,
        characterId: 'character_000001',
        type: 'character_died',
      },
    });
  });
});

describe('M11 chronicle view: five states and N/A confirmation focus', () => {
  it('normal: ready events expose title/detail and Chinese month labels without raw type tokens', () => {
    const view = chronicleView(snapshotOf(), pageOf({ items: [eventOf()] }));
    expect(view.listState).toBe('ready');
    expect(view.events[0]?.monthText).toBe('第 12 月');
    expect(JSON.stringify(view.events)).not.toContain('character_born');
  });

  it('empty/disabled: no matching events shows a reset-able empty state and disabled pagination reasons exist', () => {
    const filtered = chronicleView(snapshotOf(), pageOf({ monthFrom: 3, monthTo: 12, total: 0, items: [] }));
    expect(filtered.listState).toBe('empty');
    expect(filtered.canResetFilters).toBe(true);
    const initial = chronicleView(snapshotOf(), pageOf({ total: 0, items: [] }));
    expect(initial.canResetFilters).toBe(false);
  });

  it('error: rejects mismatched scope DTOs explicitly', () => {
    const view = chronicleView(snapshotOf(), pageOf({ scope: { engine: 'm6', worldId: 'other', branchId: 'main' } }));
    expect(view.scopeRejected).toBe(true);
    expect(view.listState).toBe('none');
  });

  it('pending: a null page is no projection yet, not an empty archive', () => {
    const view = chronicleView(snapshotOf(), null);
    expect(view.listState).toBe('none');
    expect(view.events).toEqual([]);
    expect(view.rangeText).toBeNull();
  });

  it('confirmation focus is N/A on this read page: no write or confirm controls exist', () => {
    const view = chronicleView(snapshotOf(), pageOf());
    const serialized = JSON.stringify(view);
    expect(serialized).not.toContain('confirmRequired');
    expect(serialized).not.toContain('onConfirm');
    expect(serialized).not.toContain('确认执行');
  });
});
