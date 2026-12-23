import { describe, expect, it } from 'vitest';

import { canonicalJson } from '../../src/simulation/core/hash';
import { deriveStableId } from '../../src/simulation/core/ids';
import * as m7Queries from '../../src/simulation/core/m7Queries';
import { createM8ContentRegistry } from '../../src/simulation/core/m8Content';
import {
  buildM8LegendsIndex,
  legendsEntryQuery,
  legendsListQuery,
  legendsOverviewQuery,
  listArtifacts,
  listBreakthroughs,
  listCreatures,
  listPacts,
  listRealms,
  listRuins,
  type M8LegendsHistoryInput,
} from '../../src/simulation/core/m8Queries';
import { createM8WorldStateSchema, hashM8WorldState } from '../../src/simulation/core/m8State';
import {
  M8_LEGENDS_EVENT_TYPES,
  M8_LEGENDS_HISTORY_GAP_MESSAGE_KEY,
  M8_LEGENDS_KINDS,
  M8_LEGENDS_MAX_ENTRIES_PER_KIND,
  M8_LEGENDS_MAX_TIMELINE,
  M8_LEGENDS_PAGE_SIZE,
  type M8ArchiveEvent,
  type M8WorldState,
} from '../../src/simulation/core/m8Types';
import { createM8World } from '../../src/simulation/core/m8WorldCreation';
import type { M7WorldState } from '../../src/simulation/core/m7Types';
import {
  LEGENDS_ENTRY_NOT_FOUND,
  LEGENDS_HISTORY_GAP_MESSAGE_KEY,
  LEGENDS_KIND_INVALID,
  LEGENDS_KINDS,
  LEGENDS_PAGE_OUT_OF_RANGE,
  LegendsError,
  type LegendsEntry,
  type LegendsKind,
} from '../../src/simulation/history/types';

const REGISTRY = createM8ContentRegistry();
const SCHEMA = createM8WorldStateSchema();

function freshWorld(seed: string): M8WorldState {
  const state = createM8World({ seed, registry: REGISTRY });
  const parsed = SCHEMA.safeParse(state);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.slice(0, 5)
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '));
  }
  return state;
}

function historyOf(state: M8WorldState): M8LegendsHistoryInput {
  return {
    events: state.events,
    archiveFloorSequence: state.archiveFloorSequence,
    legacyEventsUnavailable: state.legacyEventsUnavailable,
    headSequence: state.eventSequence,
  };
}

interface SyntheticEvent {
  readonly id: string;
  readonly type: string;
  readonly monthIndex: number;
  readonly sequence: number;
  readonly participants: readonly { readonly kind: string; readonly id: string }[];
}

function syntheticHistory(
  events: readonly SyntheticEvent[],
  overrides: Partial<M8LegendsHistoryInput> = {},
): M8LegendsHistoryInput {
  return {
    events: events as unknown as M8ArchiveEvent[],
    archiveFloorSequence: 1,
    legacyEventsUnavailable: 0,
    headSequence: events.reduce((max, event) => Math.max(max, event.sequence), 0),
    ...overrides,
  };
}

function expectLegendError(run: () => unknown, code: string): void {
  let thrown: unknown;
  try {
    run();
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(LegendsError);
  expect((thrown as LegendsError).code).toBe(code);
}

describe('M8 Legends queries (design §7, §9.2, M8-AC-05)', () => {
  it('serves all six kinds over the M8 projection with stable keys and opaque entry ids', () => {
    const state = freshWorld('m8-legends-kinds');
    const history = historyOf(state);
    const overview = legendsOverviewQuery(state, history);
    expect(overview.seed).toBe('m8-legends-kinds');
    expect(overview.monthIndex).toBe(0);
    expect(overview.historyGap).toBeNull();
    expect(overview.headSequence).toBe(state.eventSequence);
    expect(overview.archiveFloorSequence).toBe(1);
    expect(overview.legacyEventsUnavailable).toBe(0);
    expect(overview.oldestMonthIndex).toBe(0);
    expect(overview.newestMonthIndex).toBe(0);
    expect(overview.kinds.map((entry) => entry.kind)).toEqual([...LEGENDS_KINDS]);
    expect(M8_LEGENDS_KINDS).toEqual(LEGENDS_KINDS);
    for (const summary of overview.kinds) {
      expect(summary.count).toBeGreaterThan(0);
      expect(summary.count).toBeLessThanOrEqual(M8_LEGENDS_MAX_ENTRIES_PER_KIND);
      expect(summary.truncated).toBe(false);
    }

    const observedKinds = new Set<LegendsKind>();
    for (const kind of LEGENDS_KINDS) {
      const page = legendsListQuery(state, history, { kind, page: 0 });
      expect(page.kind).toBe(kind);
      expect(page.page).toBe(0);
      expect(page.pageSize).toBe(M8_LEGENDS_PAGE_SIZE);
      expect(page.totalEntries).toBe(overview.kinds.find((entry) => entry.kind === kind)!.count);
      expect(page.totalPages).toBe(Math.ceil(page.totalEntries / M8_LEGENDS_PAGE_SIZE));
      expect(page.entries.length).toBe(Math.min(M8_LEGENDS_PAGE_SIZE, page.totalEntries));
      expect(page.truncated).toBe(false);
      for (const entry of page.entries) {
        expect(entry.entryId).toMatch(/^legends_/u);
        expect(entry.titleKey.length).toBeGreaterThan(0);
        expect(entry.subtitleKey.length).toBeGreaterThan(0);
        for (const related of entry.relatedEntryIds) expect(related).toMatch(/^legends_/u);
        observedKinds.add(entry.kind);
      }
      // Page boundary: page 0 is the only page when <= 50 entries, and page 1 is out of range.
      if (page.totalPages === 1) {
        expectLegendError(() => legendsListQuery(state, history, { kind, page: 1 }), LEGENDS_PAGE_OUT_OF_RANGE);
      }
    }
    // Every kind actually produced entries and is reachable through the query layer.
    expect([...observedKinds].sort()).toEqual([...LEGENDS_KINDS].sort());
  });

  it('caps each kind and every page at 200/50 entries with truncated flags and ordered timelines', () => {
    const state = freshWorld('m8-legends-caps');
    const hero = state.characters[0]!;
    const rawEvents: SyntheticEvent[] = Array.from({ length: M8_LEGENDS_MAX_ENTRIES_PER_KIND + 5 }, (_, index) => ({
      id: `evt_synthetic${String(index + 1).padStart(4, '0')}`,
      type: 'character_born',
      monthIndex: index,
      sequence: index + 1,
      participants: [{ kind: 'character', id: hero.characterId }],
    }));
    const history = syntheticHistory(rawEvents);

    const overview = legendsOverviewQuery(state, history);
    const eventSummary = overview.kinds.find((entry) => entry.kind === 'event')!;
    expect(eventSummary.count).toBe(M8_LEGENDS_MAX_ENTRIES_PER_KIND);
    expect(eventSummary.truncated).toBe(true);
    expect(overview.oldestMonthIndex).toBe(0);
    expect(overview.newestMonthIndex).toBe(M8_LEGENDS_MAX_ENTRIES_PER_KIND + 4);

    const index = buildM8LegendsIndex(state, history);
    expect(index.kinds.event.totalCount).toBe(M8_LEGENDS_MAX_ENTRIES_PER_KIND + 5);
    expect(index.kinds.event.entries).toHaveLength(M8_LEGENDS_MAX_ENTRIES_PER_KIND);
    // First (monthIndex, entryId) candidates win the cap (stable ordering).
    const months = index.kinds.event.entries.map((entry) => entry.firstMonthIndex as number);
    expect(months).toEqual(Array.from({ length: M8_LEGENDS_MAX_ENTRIES_PER_KIND }, (_, index) => index));

    const pages = M8_LEGENDS_MAX_ENTRIES_PER_KIND / M8_LEGENDS_PAGE_SIZE;
    for (let page = 0; page < pages; page += 1) {
      const result = legendsListQuery(state, history, { kind: 'event', page });
      expect(result.page).toBe(page);
      expect(result.pageSize).toBe(M8_LEGENDS_PAGE_SIZE);
      expect(result.totalEntries).toBe(M8_LEGENDS_MAX_ENTRIES_PER_KIND);
      expect(result.totalPages).toBe(pages);
      expect(result.truncated).toBe(true);
      expect(result.entries).toHaveLength(M8_LEGENDS_PAGE_SIZE);
    }
    expectLegendError(
      () => legendsListQuery(state, history, { kind: 'event', page: pages }),
      LEGENDS_PAGE_OUT_OF_RANGE,
    );
    expectLegendError(
      () => legendsListQuery(state, history, { kind: 'event', page: -1 }),
      LEGENDS_PAGE_OUT_OF_RANGE,
    );

    // Person timeline: 205 participant events -> first 200 in (monthIndex, sequence) order.
    const personEntryId = deriveStableId('legends', `person:${hero.characterId}`);
    const detail = legendsEntryQuery(state, history, personEntryId);
    expect(detail.entry.entryId).toBe(personEntryId);
    expect(detail.truncated).toBe(true);
    expect(detail.eventRefs).toHaveLength(M8_LEGENDS_MAX_TIMELINE);
    for (let index = 0; index < detail.eventRefs.length; index += 1) {
      const ref = detail.eventRefs[index]!;
      expect(ref.monthIndex).toBe(index);
      expect(ref.sequence).toBe(index + 1);
      expect(ref.typeKey).toBe('m8.legends.eventType.character_born');
      expect(Object.keys(ref).sort()).toEqual(['entryId', 'monthIndex', 'sequence', 'typeKey']);
      if (index > 0) {
        const previous = detail.eventRefs[index - 1]!;
        expect(previous.monthIndex < ref.monthIndex
          || (previous.monthIndex === ref.monthIndex && previous.sequence < ref.sequence)).toBe(true);
      }
    }
    // Raw character/event ids never reach the UI projection.
    const serialized = canonicalJson(detail);
    expect(serialized).not.toContain(hero.characterId);
    expect(serialized).not.toContain('evt_synthetic0001');
  });

  it('returns an empty page for an empty kind and isolates eligibility and unknown input errors', () => {
    const state = freshWorld('m8-legends-empty');
    const emptyHistory = syntheticHistory([]);
    const overview = legendsOverviewQuery(state, emptyHistory);
    expect(overview.historyGap).toBeNull();
    expect(overview.oldestMonthIndex).toBeNull();
    expect(overview.newestMonthIndex).toBeNull();
    expect(overview.kinds.find((entry) => entry.kind === 'event')).toEqual({
      kind: 'event',
      count: 0,
      truncated: false,
    });

    // C4 legendsList rejects any page when totalPages === 0; the query layer returns the empty page.
    for (const page of [0, 1, 3]) {
      const empty = legendsListQuery(state, emptyHistory, { kind: 'event', page });
      expect(empty).toEqual({
        kind: 'event',
        page,
        pageSize: M8_LEGENDS_PAGE_SIZE,
        totalEntries: 0,
        totalPages: 0,
        truncated: false,
        entries: [],
      });
    }
    // Unknown kinds still surface LEGENDS_KIND_INVALID.
    expectLegendError(
      () => legendsListQuery(state, emptyHistory, { kind: 'bogus', page: 0 }),
      LEGENDS_KIND_INVALID,
    );
    // Unknown entry ids surface LEGENDS_ENTRY_NOT_FOUND.
    expectLegendError(
      () => legendsEntryQuery(state, emptyHistory, 'legends_missing'),
      LEGENDS_ENTRY_NOT_FOUND,
    );
    // Empty history still serves state-derived person entries.
    const persons = legendsListQuery(state, emptyHistory, { kind: 'person', page: 0 });
    expect(persons.totalEntries).toBe(state.characters.length);
    expect(persons.entries[0]!.kind).toBe('person');
  });

  it('discloses historyGap in both states across overview, list and entry', () => {
    const state = freshWorld('m8-legends-gap');
    const baseHistory = historyOf(state);
    const personEntryId = deriveStableId('legends', `person:${state.characters[0]!.characterId}`);

    // floor === 1 and legacyEventsUnavailable === 0 -> no gap.
    expect(legendsOverviewQuery(state, baseHistory).historyGap).toBeNull();
    expect(legendsListQuery(state, baseHistory, { kind: 'person', page: 0 }).entries.length)
      .toBeGreaterThan(0);
    expect(legendsEntryQuery(state, baseHistory, personEntryId).historyGap).toBeNull();

    // floor > 1 -> required gap notice.
    const floorGapHistory = { ...baseHistory, archiveFloorSequence: 7, legacyEventsUnavailable: 6 };
    const floorGap = {
      floorSequence: 7,
      legacyEventsUnavailable: 6,
      messageKey: M8_LEGENDS_HISTORY_GAP_MESSAGE_KEY,
    };
    expect(M8_LEGENDS_HISTORY_GAP_MESSAGE_KEY).toBe('m8.legends.historyGap');
    expect(M8_LEGENDS_HISTORY_GAP_MESSAGE_KEY).toBe(LEGENDS_HISTORY_GAP_MESSAGE_KEY);
    expect(legendsOverviewQuery(state, floorGapHistory).historyGap).toEqual(floorGap);
    expect(legendsEntryQuery(state, floorGapHistory, personEntryId).historyGap).toEqual(floorGap);
    expect(legendsOverviewQuery(state, floorGapHistory).archiveFloorSequence).toBe(7);
    expect(legendsOverviewQuery(state, floorGapHistory).legacyEventsUnavailable).toBe(6);

    // legacyEventsUnavailable > 0 with floor 1 -> required gap notice too.
    const legacyGapHistory = { ...baseHistory, legacyEventsUnavailable: 3 };
    const legacyGap = {
      floorSequence: 1,
      legacyEventsUnavailable: 3,
      messageKey: M8_LEGENDS_HISTORY_GAP_MESSAGE_KEY,
    };
    expect(legendsOverviewQuery(state, legacyGapHistory).historyGap).toEqual(legacyGap);
  });

  it('is pure and read-only: state hash, canonical bytes and event log are unchanged', () => {
    const state = freshWorld('m8-legends-readonly');
    const history = historyOf(state);
    const beforeHash = hashM8WorldState(state);
    const beforeState = canonicalJson(state);
    const beforeHistory = canonicalJson(history.events);
    const eventCount = state.events.length;
    const personEntryId = deriveStableId('legends', `person:${state.characters[0]!.characterId}`);

    const overview = legendsOverviewQuery(state, history);
    const page = legendsListQuery(state, history, { kind: 'person', page: 0 });
    const detail = legendsEntryQuery(state, history, personEntryId);

    expect(overview.kinds.length).toBe(6);
    expect(page.entries.length).toBeGreaterThan(0);
    expect(detail.entry.entryId).toBe(personEntryId);
    expect(hashM8WorldState(state)).toBe(beforeHash);
    expect(canonicalJson(state)).toBe(beforeState);
    expect(canonicalJson(history.events)).toBe(beforeHistory);
    expect(state.events).toHaveLength(eventCount);
  });

  it('keeps the six frozen M7 list_* producers identical over M8WorldState', () => {
    const state = freshWorld('m8-legends-m7-lists');
    const asM7 = state as unknown as M7WorldState;
    expect(listRuins(state)).toEqual(m7Queries.listRuins(asM7));
    expect(listArtifacts(state)).toEqual(m7Queries.listArtifacts(asM7));
    expect(listCreatures(state)).toEqual(m7Queries.listCreatures(asM7));
    expect(listPacts(state)).toEqual(m7Queries.listPacts(asM7));
    expect(listRealms(state)).toEqual(m7Queries.listRealms(asM7));
    expect(listBreakthroughs(state)).toEqual(m7Queries.listBreakthroughs(asM7));
    // Shape sanity: every M7 list still has rows on a fresh world (pacts/breakthroughs may be empty).
    expect(listRuins(state).length).toBeGreaterThan(0);
    expect(listArtifacts(state).length).toBeGreaterThan(0);
    expect(listCreatures(state).length).toBeGreaterThan(0);
    expect(listRealms(state).length).toBeGreaterThan(0);
    expect(Array.isArray(listPacts(state))).toBe(true);
    expect(Array.isArray(listBreakthroughs(state).records)).toBe(true);
    expect(Array.isArray(listBreakthroughs(state).escalations)).toBe(true);
  });

  it('only exposes title keys and derived entry ids, never raw entity ids', () => {
    const state = freshWorld('m8-legends-opaque');
    const history = historyOf(state);
    const serializedList = canonicalJson({
      overview: legendsOverviewQuery(state, history),
      lists: LEGENDS_KINDS.map((kind) => legendsListQuery(state, history, { kind, page: 0 })),
    });
    for (const character of state.characters.slice(0, 5)) {
      expect(serializedList).not.toContain(character.characterId);
    }
    for (const event of state.events.slice(0, 5)) {
      expect(serializedList).not.toContain(event.id);
    }
    // Title keys are localization keys (m8.legends.* or content display keys), not raw names.
    const page = legendsListQuery(state, history, { kind: 'place', page: 0 });
    const entries: readonly LegendsEntry[] = page.entries;
    for (const entry of entries) {
      expect(entry.titleKey).not.toContain(state.seed);
      expect(entry.titleKey.startsWith('m8.legends.') || entry.titleKey.includes('.')).toBe(true);
    }
    // Event types are closed to the frozen major-event table.
    const majorEvents = state.events.filter((event) => M8_LEGENDS_EVENT_TYPES.includes(event.type as never));
    expect(legendsListQuery(state, history, { kind: 'event', page: 0 }).totalEntries)
      .toBeLessThanOrEqual(majorEvents.length);
  });
});
