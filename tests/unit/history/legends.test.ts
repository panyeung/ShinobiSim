import { describe, expect, it } from 'vitest';

import {
  M8_LEGENDS_EVENT_TYPES,
  M8_LEGENDS_HISTORY_GAP_MESSAGE_KEY,
  M8_LEGENDS_KINDS,
  M8_LEGENDS_MAX_ENTRIES_PER_KIND,
  M8_LEGENDS_MAX_TIMELINE,
  M8_LEGENDS_PAGE_SIZE,
} from '../../../src/simulation/core/m8Types';
import {
  LEGENDS_ENTRY_NOT_FOUND,
  LEGENDS_HISTORY_GAP_MESSAGE_KEY,
  LEGENDS_KINDS,
  LEGENDS_LIMITS_INVALID,
  LEGENDS_PAGE_OUT_OF_RANGE,
  LegendsError,
  type LegendsArtifactEntry,
  type LegendsContentProjection,
  type LegendsEntry,
  type LegendsFamilyEntry,
  type LegendsHistoryInput,
  type LegendsIndex,
  type LegendsLimits,
  type LegendsPersonEntry,
  type LegendsPlaceEntry,
  type LegendsStateProjection,
  type LegendsTechniqueEntry,
} from '../../../src/simulation/history/types';
import {
  buildLegendsIndex,
  legendsEntry,
  legendsList,
  legendsOverview,
} from '../../../src/simulation/history/legends';

const LIMITS: LegendsLimits = {
  maxEntriesPerKind: M8_LEGENDS_MAX_ENTRIES_PER_KIND,
  pageSize: M8_LEGENDS_PAGE_SIZE,
  maxTimeline: M8_LEGENDS_MAX_TIMELINE,
};

function limitsWith(overrides: Partial<LegendsLimits>): LegendsLimits {
  return { ...LIMITS, ...overrides };
}

const PROVINCE_IDS = [
  'shinobi-m1:location-hidden-leaf',
  'shinobi-m1:location-river-crossing',
  'shinobi-m1:location-training-ground',
  'shinobi-m3:province-p4',
  'shinobi-m3:province-p5',
  'shinobi-m3:province-p6',
  'shinobi-m3:province-p7',
  'shinobi-m3:province-p8',
] as const;

function provinceDefinitions(): LegendsContentProjection['provinces'] {
  return PROVINCE_IDS.map((provinceId, index) => ({
    provinceId,
    titleKey: `map.province.p${index + 1}`,
  }));
}

const CLAN_ID = 'shinobi-m3:clan-s1-s3';
const SETTLEMENT_ID = 'shinobi-m3:settlement-s1';
const REALM_ID = 'shinobi-m7:realm-ember-ward';
const KNOWLEDGE_ID = 'shinobi-m6:knowledge-01';
const ARTIFACT_ID = 'artifact_000001';
const CHAR_A = 'character_0001';
const CHAR_B = 'character_0002';

function fixtureState(): LegendsStateProjection {
  return {
    characters: [
      {
        characterId: CHAR_A,
        status: 'living',
        birthMonthIndex: -12,
        deathMonthIndex: null,
        clanId: CLAN_ID,
        locationId: PROVINCE_IDS[3],
      },
      {
        characterId: CHAR_B,
        status: 'deceased',
        birthMonthIndex: -30,
        deathMonthIndex: 5,
        clanId: null,
        locationId: null,
      },
    ],
    clans: [
      { clanId: CLAN_ID, leaderCharacterId: CHAR_A, memberCharacterIds: [CHAR_A, CHAR_B] },
    ],
    settlements: [
      { settlementId: SETTLEMENT_ID, provinceId: PROVINCE_IDS[0] },
    ],
    realms: [
      {
        realmId: REALM_ID,
        status: 'open',
        visitorCharacterId: CHAR_A,
        enteredMonthIndex: 2,
      },
    ],
    knowledge: [
      {
        knowledgeId: KNOWLEDGE_ID,
        status: 'known',
        inventedMonthIndex: 1,
        inventorId: CHAR_A,
        carrierIds: [CHAR_B],
      },
    ],
    artifacts: [
      {
        artifactId: ARTIFACT_ID,
        status: 'intact',
        holder: { kind: 'character', id: CHAR_A },
        provenance: [
          {
            monthIndex: 3,
            fromRef: { kind: 'ruin', id: 'ruin_000001' },
            toRef: { kind: 'character', id: CHAR_A },
          },
        ],
      },
    ],
  };
}

function fixtureEvents(): LegendsHistoryInput['events'] {
  return [
    {
      eventId: 'evt_000003',
      type: 'character_died',
      monthIndex: 5,
      sequence: 3,
      participants: [{ kind: 'character', id: CHAR_B }],
    },
    {
      eventId: 'evt_000001',
      type: 'character_born',
      monthIndex: 0,
      sequence: 1,
      participants: [
        { kind: 'character', id: CHAR_A },
        { kind: 'clan', id: CLAN_ID },
      ],
    },
    {
      eventId: 'evt_000008',
      type: 'war_declared',
      monthIndex: 0,
      sequence: 8,
      participants: [{ kind: 'province', id: PROVINCE_IDS[3] }],
    },
    {
      eventId: 'evt_000005',
      // Outside the closed M8_LEGENDS_EVENT_TYPES table: no event entry.
      type: 'training_started',
      monthIndex: 4,
      sequence: 5,
      participants: [{ kind: 'character', id: CHAR_A }],
    },
    {
      eventId: 'evt_000002',
      type: 'artifact_recorded',
      monthIndex: 3,
      sequence: 2,
      participants: [
        { kind: 'character', id: CHAR_A },
        { kind: 'artifact', id: ARTIFACT_ID },
      ],
    },
    {
      eventId: 'evt_000009',
      type: 'village_founded',
      monthIndex: 0,
      sequence: 9,
      participants: [{ kind: 'settlement', id: SETTLEMENT_ID }],
    },
    {
      eventId: 'evt_000004',
      type: 'realm_entered',
      monthIndex: 2,
      sequence: 4,
      participants: [
        { kind: 'character', id: CHAR_A },
        { kind: 'realm', id: REALM_ID },
      ],
    },
    {
      eventId: 'evt_000006',
      type: 'knowledge_invented',
      monthIndex: 3,
      sequence: 6,
      participants: [
        { kind: 'knowledge', id: KNOWLEDGE_ID },
        { kind: 'character', id: CHAR_A },
      ],
    },
    {
      eventId: 'evt_000007',
      type: 'clan_leader_changed',
      monthIndex: 1,
      sequence: 7,
      participants: [
        { kind: 'clan', id: CLAN_ID },
        { kind: 'character', id: CHAR_A },
      ],
    },
  ];
}

function fixtureHistory(overrides: Partial<LegendsHistoryInput> = {}): LegendsHistoryInput {
  return {
    events: fixtureEvents(),
    archiveFloorSequence: 1,
    legacyEventsUnavailable: 0,
    headSequence: 9,
    ...overrides,
  };
}

function fixtureContent(overrides: Partial<LegendsContentProjection> = {}): LegendsContentProjection {
  return {
    provinces: provinceDefinitions(),
    legendsEventTypes: M8_LEGENDS_EVENT_TYPES,
    titleKeys: {
      person: { [CHAR_A]: 'character.test.one', [CHAR_B]: 'character.test.two' },
      family: { [CLAN_ID]: 'clan.test.one' },
      technique: { [KNOWLEDGE_ID]: 'knowledge.test.one' },
      artifact: { [ARTIFACT_ID]: 'artifact.test.one' },
    },
    ...overrides,
  };
}

function entriesOf<K extends LegendsEntry['kind']>(
  index: LegendsIndex,
  kind: K,
): readonly Extract<LegendsEntry, { kind: K }>[] {
  return index.kinds[kind].entries as readonly Extract<LegendsEntry, { kind: K }>[];
}

function byTitle<K extends LegendsEntry['kind']>(
  index: LegendsIndex,
  kind: K,
  titleKey: string,
): Extract<LegendsEntry, { kind: K }> {
  const found = entriesOf(index, kind).find((entry) => entry.titleKey === titleKey);
  if (found === undefined) throw new Error(`missing ${kind} entry with titleKey ${titleKey}`);
  return found;
}

function characters(count: number, baseBirth = 0): LegendsStateProjection['characters'] {
  return Array.from({ length: count }, (_, offset) => ({
    characterId: `character_${String(offset + 1).padStart(4, '0')}`,
    status: 'living' as const,
    birthMonthIndex: baseBirth + offset,
    deathMonthIndex: null,
    clanId: null,
    locationId: null,
  }));
}

function emptyState(overrides: Partial<LegendsStateProjection> = {}): LegendsStateProjection {
  return {
    characters: [],
    clans: [],
    settlements: [],
    realms: [],
    knowledge: [],
    artifacts: [],
    ...overrides,
  };
}

function build(
  state: LegendsStateProjection,
  history: LegendsHistoryInput,
  content: LegendsContentProjection,
  limits: LegendsLimits = LIMITS,
): LegendsIndex {
  return buildLegendsIndex(state, history, content, limits);
}

function expectLegendsError(action: () => unknown, code: string): void {
  let caught: unknown;
  try {
    action();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(LegendsError);
  expect((caught as LegendsError).code).toBe(code);
}

describe('Legends pure index (design §7, I-27)', () => {
  it('freezes the six kinds and the error-code constants against the C1 contract', () => {
    expect(LEGENDS_KINDS).toEqual(M8_LEGENDS_KINDS);
    expect(LEGENDS_HISTORY_GAP_MESSAGE_KEY).toBe(M8_LEGENDS_HISTORY_GAP_MESSAGE_KEY);
    expect(LEGENDS_PAGE_OUT_OF_RANGE).toBe('LEGENDS_PAGE_OUT_OF_RANGE');
    expect(LEGENDS_ENTRY_NOT_FOUND).toBe('LEGENDS_ENTRY_NOT_FOUND');
  });

  it('builds all six kinds with localization keys, opaque entry ids and linked related entries', () => {
    const index = build(fixtureState(), fixtureHistory(), fixtureContent());

    expect(index.kinds.person.totalCount).toBe(2);
    expect(index.kinds.family.totalCount).toBe(1);
    expect(index.kinds.place.totalCount).toBe(10);
    expect(index.kinds.technique.totalCount).toBe(1);
    expect(index.kinds.artifact.totalCount).toBe(1);
    expect(index.kinds.event.totalCount).toBe(8);
    for (const kind of LEGENDS_KINDS) {
      expect(index.kinds[kind].truncated).toBe(false);
    }
    expect(index.historyGap).toBeNull();
    expect(index.headSequence).toBe(9);
    expect(index.archiveFloorSequence).toBe(1);
    expect(index.legacyEventsUnavailable).toBe(0);
    expect(index.oldestMonthIndex).toBe(0);
    expect(index.newestMonthIndex).toBe(5);

    const personA = byTitle(index, 'person', 'character.test.one') as LegendsPersonEntry;
    expect(personA.entryId).toMatch(/^legends_[0-9a-f]{12}$/u);
    expect(personA.entryId).not.toBe(CHAR_A);
    expect(personA.status).toBe('living');
    expect(personA.birthMonthIndex).toBe(-12);
    expect(personA.deathMonthIndex).toBeNull();
    expect(personA.subtitleKey).toBe('m8.legends.subtitle.person.living');
    expect(personA.firstMonthIndex).toBe(-12);
    expect(personA.eventCount).toBe(6);

    const personB = byTitle(index, 'person', 'character.test.two') as LegendsPersonEntry;
    expect(personB.status).toBe('deceased');
    expect(personB.subtitleKey).toBe('m8.legends.subtitle.person.deceased');
    expect(personB.deathMonthIndex).toBe(5);
    expect(personB.eventCount).toBe(1);
    expect(personB.relatedEntryIds).toEqual([]);

    const family = byTitle(index, 'family', 'clan.test.one') as LegendsFamilyEntry;
    expect(family.subtitleKey).toBe('m8.legends.subtitle.family');
    expect(family.firstMonthIndex).toBe(-30);
    expect(family.eventCount).toBe(2);
    expect([...family.relatedEntryIds].sort()).toEqual([personA.entryId, personB.entryId].sort());

    const province = byTitle(index, 'place', 'map.province.p4') as LegendsPlaceEntry;
    expect(province.placeKind).toBe('province');
    expect(province.subtitleKey).toBe('m8.legends.subtitle.place.province');
    expect(province.eventCount).toBe(1);
    expect(province.firstMonthIndex).toBe(0);

    const settlement = byTitle(index, 'place', 'm8.legends.title.place.settlement') as LegendsPlaceEntry;
    expect(settlement.placeKind).toBe('settlement');
    expect(settlement.subtitleKey).toBe('m8.legends.subtitle.place.settlement');
    expect(settlement.eventCount).toBe(1);
    const provinceOne = byTitle(index, 'place', 'map.province.p1');
    expect(settlement.relatedEntryIds).toEqual([provinceOne.entryId]);

    const realm = byTitle(index, 'place', 'm8.legends.title.place.realm') as LegendsPlaceEntry;
    expect(realm.placeKind).toBe('realm');
    expect(realm.subtitleKey).toBe('m8.legends.subtitle.place.realm');
    expect(realm.firstMonthIndex).toBe(2);
    expect(realm.eventCount).toBe(1);
    expect(realm.relatedEntryIds).toEqual([personA.entryId]);

    const technique = byTitle(index, 'technique', 'knowledge.test.one') as LegendsTechniqueEntry;
    expect(technique.subtitleKey).toBe('m8.legends.subtitle.technique.known');
    expect(technique.techniqueStatus).toBe('known');
    expect(technique.firstMonthIndex).toBe(1);
    expect(technique.eventCount).toBe(1);
    expect([...technique.relatedEntryIds].sort()).toEqual([personA.entryId, personB.entryId].sort());

    const artifact = byTitle(index, 'artifact', 'artifact.test.one') as LegendsArtifactEntry;
    expect(artifact.subtitleKey).toBe('m8.legends.subtitle.artifact.intact');
    expect(artifact.artifactStatus).toBe('intact');
    expect(artifact.firstMonthIndex).toBe(3);
    expect(artifact.eventCount).toBe(1);
    expect(artifact.relatedEntryIds).toEqual([personA.entryId]);

    // Related person links: family, place and artifact entries all exist in the index.
    expect(personA.relatedEntryIds).toEqual(
      [family.entryId, province.entryId, artifact.entryId].sort(),
    );

    // Raw entity ids never leak into any entry payload.
    const serialized = JSON.stringify(index.kinds);
    for (const rawId of [CHAR_A, CHAR_B, CLAN_ID, SETTLEMENT_ID, REALM_ID, KNOWLEDGE_ID, ARTIFACT_ID, 'evt_000001']) {
      expect(serialized, rawId).not.toContain(rawId);
    }

    const eventEntries = entriesOf(index, 'event');
    expect(eventEntries.map((entry) => entry.typeKey).sort()).toEqual([
      'm8.legends.eventType.artifact_recorded',
      'm8.legends.eventType.character_born',
      'm8.legends.eventType.character_died',
      'm8.legends.eventType.clan_leader_changed',
      'm8.legends.eventType.knowledge_invented',
      'm8.legends.eventType.realm_entered',
      'm8.legends.eventType.village_founded',
      'm8.legends.eventType.war_declared',
    ].sort());
    for (const entry of eventEntries) {
      expect(entry.titleKey).toBe(entry.typeKey);
      expect(entry.subtitleKey).toBe('m8.legends.subtitle.event');
      expect(entry.eventCount).toBe(1);
    }
  });

  it('orders a detail timeline by (monthIndex, sequence) and links only indexed event entries', () => {
    const index = build(fixtureState(), fixtureHistory(), fixtureContent());
    const personA = byTitle(index, 'person', 'character.test.one') as LegendsPersonEntry;
    const detail = legendsEntry(index, personA.entryId, LIMITS);

    expect(detail.entry).toEqual(personA);
    expect(detail.truncated).toBe(false);
    expect(detail.historyGap).toBeNull();
    expect(detail.eventRefs.map((ref) => [ref.monthIndex, ref.sequence])).toEqual([
      [0, 1],
      [1, 7],
      [2, 4],
      [3, 2],
      [3, 6],
      [4, 5],
    ]);
    expect(detail.eventRefs.map((ref) => ref.typeKey)).toEqual([
      'm8.legends.eventType.character_born',
      'm8.legends.eventType.clan_leader_changed',
      'm8.legends.eventType.realm_entered',
      'm8.legends.eventType.artifact_recorded',
      'm8.legends.eventType.knowledge_invented',
      'm8.legends.eventType.training_started',
    ]);
    // The non-major training_started event has no event entry in the index.
    expect(detail.eventRefs[5]?.entryId).toBeNull();
    const eventEntriesById = new Map(entriesOf(index, 'event').map((entry) => [
      `${entry.eventMonthIndex}:${entry.eventSequence}`,
      entry.entryId,
    ]));
    for (const ref of detail.eventRefs.slice(0, 5)) {
      expect(ref.entryId).toBe(eventEntriesById.get(`${ref.monthIndex}:${ref.sequence}`));
    }

    const eventDetail = legendsEntry(index, eventEntriesById.get('5:3')!, LIMITS);
    expect(eventDetail.eventRefs).toEqual([
      {
        entryId: eventEntriesById.get('5:3')!,
        monthIndex: 5,
        typeKey: 'm8.legends.eventType.character_died',
        sequence: 3,
      },
    ]);
  });

  it('caps each kind at 200 entries and flags 201 as truncated', () => {
    const state200 = emptyState({ characters: characters(200) });
    const index200 = build(state200, fixtureHistory({ events: [] }), fixtureContent());
    expect(index200.kinds.person.totalCount).toBe(200);
    expect(index200.kinds.person.entries).toHaveLength(200);
    expect(index200.kinds.person.truncated).toBe(false);

    const state201 = emptyState({ characters: characters(201) });
    const index201 = build(state201, fixtureHistory({ events: [] }), fixtureContent());
    expect(index201.kinds.person.totalCount).toBe(201);
    expect(index201.kinds.person.entries).toHaveLength(200);
    expect(index201.kinds.person.truncated).toBe(true);
    // Capped list is the stable prefix of the uncapped ordering.
    const full = build(
      state201,
      fixtureHistory({ events: [] }),
      fixtureContent(),
      limitsWith({ maxEntriesPerKind: 10_000 }),
    );
    expect(full.kinds.person.truncated).toBe(false);
    expect(full.kinds.person.entries).toHaveLength(201);
    expect(index201.kinds.person.entries).toEqual(full.kinds.person.entries.slice(0, 200));
    expect(full.kinds.person.entries.map((entry) => entry.firstMonthIndex))
      .toEqual(Array.from({ length: 201 }, (_, offset) => offset));
  });

  it('pages 50 per page: pages 0..3 valid, page 4 and negative pages out of range', () => {
    const index = build(emptyState({ characters: characters(200) }), fixtureHistory({ events: [] }), fixtureContent());
    const pages = [0, 1, 2, 3].map((page) => legendsList(index, 'person', page, LIMITS));
    for (const page of pages) {
      expect(page.pageSize).toBe(50);
      expect(page.totalEntries).toBe(200);
      expect(page.totalPages).toBe(4);
      expect(page.truncated).toBe(false);
      expect(page.entries).toHaveLength(50);
    }
    expect(pages[3]?.entries[49]?.firstMonthIndex).toBe(199);
    const concatenated = pages.flatMap((page) => page.entries.map((entry) => entry.entryId));
    expect(new Set(concatenated).size).toBe(200);
    expect(concatenated).toEqual(index.kinds.person.entries.map((entry) => entry.entryId));

    expectLegendsError(() => legendsList(index, 'person', 4, LIMITS), LEGENDS_PAGE_OUT_OF_RANGE);
    expectLegendsError(() => legendsList(index, 'person', -1, LIMITS), LEGENDS_PAGE_OUT_OF_RANGE);

    const index201 = build(emptyState({ characters: characters(201) }), fixtureHistory({ events: [] }), fixtureContent());
    const truncatedPage = legendsList(index201, 'person', 3, LIMITS);
    expect(truncatedPage.truncated).toBe(true);
    expect(truncatedPage.entries).toHaveLength(50);
    expect(truncatedPage.totalEntries).toBe(200);
    expectLegendsError(() => legendsList(index201, 'person', 4, LIMITS), LEGENDS_PAGE_OUT_OF_RANGE);
  });

  it('caps detail timelines at 200 entries sorted by (monthIndex, sequence)', () => {
    const makeEvents = (count: number): LegendsHistoryInput['events'] =>
      Array.from({ length: count }, (_, offset) => ({
        eventId: `evt_${String(offset + 1).padStart(6, '0')}`,
        type: offset % 2 === 0 ? 'character_born' : 'clan_leader_changed',
        // Input order is intentionally reversed relative to (monthIndex, sequence).
        monthIndex: Math.floor((count - 1 - offset) / 2),
        sequence: count - offset,
        participants: [{ kind: 'character', id: CHAR_A }],
      }));
    const state = emptyState({ characters: characters(1) });
    const index200 = build(state, fixtureHistory({ events: makeEvents(200) }), fixtureContent());
    const entry200 = entriesOf(index200, 'person')[0]!;
    const detail200 = legendsEntry(index200, entry200.entryId, LIMITS);
    expect(detail200.eventRefs).toHaveLength(200);
    expect(detail200.truncated).toBe(false);

    const index201 = build(state, fixtureHistory({ events: makeEvents(201) }), fixtureContent());
    const entry201 = entriesOf(index201, 'person')[0]!;
    expect(entry201.eventCount).toBe(201);
    const detail201 = legendsEntry(index201, entry201.entryId, LIMITS);
    expect(detail201.eventRefs).toHaveLength(200);
    expect(detail201.truncated).toBe(true);
    for (let position = 1; position < detail201.eventRefs.length; position += 1) {
      const previous = detail201.eventRefs[position - 1]!;
      const current = detail201.eventRefs[position]!;
      expect(
        previous.monthIndex < current.monthIndex
          || (previous.monthIndex === current.monthIndex && previous.sequence < current.sequence),
      ).toBe(true);
    }
    // The last (highest monthIndex, sequence) event is the one dropped.
    const full = legendsEntry(index201, entry201.entryId, limitsWith({ maxTimeline: 10_000 }));
    expect(full.truncated).toBe(false);
    expect(full.eventRefs).toHaveLength(201);
    expect(detail201.eventRefs).toEqual(full.eventRefs.slice(0, 200));
  });

  it('reports historyGap when the archive floor is above 1 or legacy events are missing', () => {
    const clean = build(fixtureState(), fixtureHistory(), fixtureContent());
    expect(clean.historyGap).toBeNull();
    expect(legendsOverview(clean).historyGap).toBeNull();
    const cleanDetail = legendsEntry(clean, entriesOf(clean, 'person')[0]!.entryId, LIMITS);
    expect(cleanDetail.historyGap).toBeNull();

    const floored = build(
      fixtureState(),
      fixtureHistory({ archiveFloorSequence: 2 }),
      fixtureContent(),
    );
    expect(floored.historyGap).toEqual({
      floorSequence: 2,
      legacyEventsUnavailable: 0,
      messageKey: 'm8.legends.historyGap',
    });
    expect(legendsOverview(floored).historyGap).toEqual(floored.historyGap);
    expect(legendsEntry(floored, entriesOf(floored, 'person')[0]!.entryId, LIMITS).historyGap)
      .toEqual(floored.historyGap);

    const legacy = build(
      fixtureState(),
      fixtureHistory({ archiveFloorSequence: 1, legacyEventsUnavailable: 3 }),
      fixtureContent(),
    );
    expect(legacy.historyGap).toEqual({
      floorSequence: 1,
      legacyEventsUnavailable: 3,
      messageKey: 'm8.legends.historyGap',
    });
  });

  it('rejects unknown entry ids with LEGENDS_ENTRY_NOT_FOUND', () => {
    const index = build(fixtureState(), fixtureHistory(), fixtureContent());
    expectLegendsError(() => legendsEntry(index, 'legends_000000000000', LIMITS), LEGENDS_ENTRY_NOT_FOUND);
    expectLegendsError(() => legendsEntry(index, CHAR_A, LIMITS), LEGENDS_ENTRY_NOT_FOUND);
  });

  it('never creates event entries for types outside the caller-supplied closed table', () => {
    const index = build(fixtureState(), fixtureHistory(), fixtureContent());
    // training_started is present in the archive (participant counted) but has no entry.
    expect(entriesOf(index, 'event').some((entry) => entry.typeKey === 'm8.legends.eventType.training_started'))
      .toBe(false);
    const personA = byTitle(index, 'person', 'character.test.one');
    expect(personA.eventCount).toBe(6);

    const narrow = build(
      fixtureState(),
      fixtureHistory(),
      fixtureContent({ legendsEventTypes: ['character_died'] }),
    );
    expect(narrow.kinds.event.totalCount).toBe(1);
    expect(entriesOf(narrow, 'event').map((entry) => entry.typeKey)).toEqual([
      'm8.legends.eventType.character_died',
    ]);

    const emptyTable = build(
      fixtureState(),
      fixtureHistory(),
      fixtureContent({ legendsEventTypes: [] }),
    );
    expect(emptyTable.kinds.event.totalCount).toBe(0);
    expect(entriesOf(emptyTable, 'event')).toEqual([]);
    // Participant event counts still scan the whole archive.
    expect(byTitle(emptyTable, 'person', 'character.test.one').eventCount).toBe(6);
  });

  it('sorts entries by (firstMonthIndex asc, entryId asc) and ignores input array order', () => {
    const state = fixtureState();
    const history = fixtureHistory();
    const content = fixtureContent();
    const index = build(state, history, content);

    for (const kind of LEGENDS_KINDS) {
      const entries = index.kinds[kind].entries;
      for (let position = 1; position < entries.length; position += 1) {
        const previous = entries[position - 1]!;
        const current = entries[position]!;
        expect(
          previous.firstMonthIndex < current.firstMonthIndex
            || (previous.firstMonthIndex === current.firstMonthIndex
              && previous.entryId < current.entryId),
        ).toBe(true);
      }
    }

    const tieState = emptyState({ characters: characters(3, 10) });
    const forward = build(tieState, fixtureHistory({ events: [] }), fixtureContent());
    const reversedState = emptyState({
      characters: [...tieState.characters].reverse(),
    });
    const reversed = build(reversedState, fixtureHistory({ events: [] }), fixtureContent());
    expect(reversed).toEqual(forward);

    const shuffledState: LegendsStateProjection = {
      characters: [...state.characters].reverse(),
      clans: [...state.clans].reverse(),
      settlements: [...state.settlements].reverse(),
      realms: [...state.realms].reverse(),
      knowledge: [...state.knowledge].reverse(),
      artifacts: [...state.artifacts].reverse(),
    };
    const shuffledHistory = fixtureHistory({ events: [...history.events].reverse() });
    const shuffledContent = fixtureContent({ provinces: [...content.provinces].reverse() });
    expect(build(shuffledState, shuffledHistory, shuffledContent)).toEqual(index);
  });

  it('does not modify its inputs and returns frozen results', () => {
    const state = fixtureState();
    const history = fixtureHistory();
    const content = fixtureContent();
    const limits = { ...LIMITS };
    const before = structuredClone({ state, history, content, limits });

    const index = build(state, history, content, limits);
    legendsOverview(index);
    legendsList(index, 'person', 0, limits);
    legendsEntry(index, entriesOf(index, 'person')[0]!.entryId, limits);

    expect({ state, history, content, limits }).toEqual(before);
    expect(Object.isFrozen(index)).toBe(true);
    expect(Object.isFrozen(index.kinds)).toBe(true);
    expect(Object.isFrozen(index.kinds.person.entries)).toBe(true);
    expect(Object.isFrozen(legendsOverview(index))).toBe(true);
    expect(Object.isFrozen(legendsList(index, 'person', 0, limits))).toBe(true);
    expect(Object.isFrozen(legendsEntry(index, entriesOf(index, 'person')[0]!.entryId, limits))).toBe(true);
  });

  it('falls back to m8.legends.* keys for prototype-name ids instead of leaking table members', () => {
    const state = emptyState({
      characters: [
        {
          characterId: 'toString',
          status: 'living',
          birthMonthIndex: 0,
          deathMonthIndex: null,
          clanId: '__proto__',
          locationId: null,
        },
      ],
      clans: [{ clanId: '__proto__', leaderCharacterId: 'toString', memberCharacterIds: ['toString'] }],
    });
    const content: LegendsContentProjection = {
      provinces: [],
      legendsEventTypes: M8_LEGENDS_EVENT_TYPES,
      titleKeys: {},
    };
    const index = build(state, fixtureHistory({ events: [] }), content);
    const person = entriesOf(index, 'person')[0]!;
    const family = entriesOf(index, 'family')[0]!;
    expect(person.titleKey).toBe('m8.legends.title.person');
    expect(family.titleKey).toBe('m8.legends.title.family');
    expect(family.relatedEntryIds).toEqual([person.entryId]);
    expect(typeof person.titleKey).toBe('string');
    expect(typeof family.titleKey).toBe('string');
  });

  it('validates injected limits', () => {
    const state = fixtureState();
    const history = fixtureHistory();
    const content = fixtureContent();
    expectLegendsError(
      () => build(state, history, content, limitsWith({ pageSize: 0 })),
      LEGENDS_LIMITS_INVALID,
    );
    expectLegendsError(
      () => build(state, history, content, limitsWith({ maxEntriesPerKind: -1 })),
      LEGENDS_LIMITS_INVALID,
    );
    expectLegendsError(
      () => build(state, history, content, limitsWith({ maxTimeline: 1.5 })),
      LEGENDS_LIMITS_INVALID,
    );
    const index = build(state, history, content);
    expectLegendsError(
      () => legendsList(index, 'person', 0, limitsWith({ pageSize: 0 })),
      LEGENDS_LIMITS_INVALID,
    );
    expectLegendsError(
      () => legendsEntry(index, entriesOf(index, 'person')[0]!.entryId, limitsWith({ maxTimeline: -1 })),
      LEGENDS_LIMITS_INVALID,
    );
  });
});
