import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import {
  M8_LEGENDS_EVENT_TYPES,
  M8_LEGENDS_MAX_ENTRIES_PER_KIND,
  M8_LEGENDS_MAX_TIMELINE,
  M8_LEGENDS_PAGE_SIZE,
} from '../../../src/simulation/core/m8Types';
import {
  LEGENDS_ENTRY_NOT_FOUND,
  LEGENDS_HISTORY_GAP_MESSAGE_KEY,
  LEGENDS_KINDS,
  LEGENDS_PAGE_OUT_OF_RANGE,
  LegendsError,
  type LegendsContentProjection,
  type LegendsEntityRefView,
  type LegendsHistoryGap,
  type LegendsHistoryInput,
  type LegendsLimits,
  type LegendsStateProjection,
} from '../../../src/simulation/history/types';
import {
  buildLegendsIndex,
  legendsEntry,
  legendsList,
  legendsOverview,
} from '../../../src/simulation/history/legends';

const CLOSED_EVENT_TYPE_POOL = [
  'character_born',
  'character_died',
  'artifact_recorded',
  'realm_entered',
  'knowledge_invented',
  'village_founded',
  'historical_start_selected',
] as const;
const NOISE_EVENT_TYPE_POOL = [
  'war_campaign_resolved',
  'knowledge_transmitted',
  'research_started',
  'sandbox_settings_changed',
] as const;

const STANDARD_LIMITS: LegendsLimits = {
  maxEntriesPerKind: M8_LEGENDS_MAX_ENTRIES_PER_KIND,
  pageSize: M8_LEGENDS_PAGE_SIZE,
  maxTimeline: M8_LEGENDS_MAX_TIMELINE,
};
const UNCAPPED_LIMITS: LegendsLimits = {
  maxEntriesPerKind: 10_000,
  pageSize: M8_LEGENDS_PAGE_SIZE,
  maxTimeline: 10_000,
};

interface Universe {
  readonly state: LegendsStateProjection;
  readonly history: LegendsHistoryInput;
  readonly content: LegendsContentProjection;
  readonly limits: LegendsLimits;
}

/** Deterministic PRNG (LCG) so generated fixtures are reproducible per seed. */
function makeRng(seed: number): () => number {
  let value = (seed >>> 0) || 1;
  return () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return value;
  };
}

function pick<T>(rng: () => number, items: readonly T[]): T {
  return items[rng() % items.length]!;
}

function uniqueStrings(items: readonly string[]): string[] {
  return [...new Set(items)];
}

interface UniverseSpec {
  readonly characterCount: number;
  readonly clanCount: number;
  readonly provinceCount: number;
  readonly settlementCount: number;
  readonly realmCount: number;
  readonly knowledgeCount: number;
  readonly artifactCount: number;
  readonly eventCount: number;
  readonly seed: number;
  readonly floor: number;
  readonly legacy: number;
  readonly headSequence: number;
  readonly maxEntriesPerKind: number;
  readonly pageSize: number;
  readonly maxTimeline: number;
  readonly closedTypes: readonly string[];
  readonly specialIds: boolean;
}

function buildUniverse(spec: UniverseSpec): Universe {
  const rng = makeRng(spec.seed);
  const characterIds = Array.from({ length: spec.characterCount }, (_, index) => (
    spec.specialIds && index === 0 ? 'toString' : `character_${index + 1}`
  ));
  const clanIds = Array.from({ length: spec.clanCount }, (_, index) => (
    spec.specialIds && index === 0 ? '__proto__' : `clan_${index + 1}`
  ));
  const provinceIds = Array.from({ length: spec.provinceCount }, (_, index) => `province_${index + 1}`);
  const settlementIds = Array.from({ length: spec.settlementCount }, (_, index) => `settlement_${index + 1}`);
  const realmIds = Array.from({ length: spec.realmCount }, (_, index) => `realm_${index + 1}`);
  const knowledgeIds = Array.from({ length: spec.knowledgeCount }, (_, index) => (
    spec.specialIds && index === 0 ? 'constructor' : `knowledge_${index + 1}`
  ));
  const artifactIds = Array.from({ length: spec.artifactCount }, (_, index) => (
    spec.specialIds && index === 0 ? 'hasOwnProperty' : `artifact_${index + 1}`
  ));
  const placeIds = [...provinceIds, ...settlementIds, ...realmIds];

  const characters: LegendsStateProjection['characters'] = characterIds.map((characterId) => {
    const status = rng() % 4 === 0 ? 'deceased' as const : 'living' as const;
    const birthMonthIndex = (rng() % 21) - 6;
    return {
      characterId,
      status,
      birthMonthIndex,
      deathMonthIndex: status === 'deceased' ? birthMonthIndex + 1 + (rng() % 20) : null,
      clanId: clanIds.length > 0 && rng() % 2 === 0 ? pick(rng, clanIds) : null,
      locationId: placeIds.length > 0 && rng() % 2 === 0 ? pick(rng, placeIds) : null,
    };
  });

  const clans: LegendsStateProjection['clans'] = clanIds.map((clanId) => ({
    clanId,
    leaderCharacterId: characterIds.length > 0 && rng() % 2 === 0 ? pick(rng, characterIds) : null,
    memberCharacterIds: uniqueStrings(
      Array.from({ length: Math.min(2, characterIds.length) }, () => pick(rng, characterIds)),
    ),
  }));

  const settlements: LegendsStateProjection['settlements'] = settlementIds.map((settlementId) => ({
    settlementId,
    provinceId: provinceIds.length > 0 && rng() % 2 === 0 ? pick(rng, provinceIds) : null,
  }));

  const realms: LegendsStateProjection['realms'] = realmIds.map((realmId) => ({
    realmId,
    status: rng() % 2 === 0 ? 'open' as const : 'sealed' as const,
    visitorCharacterId: characterIds.length > 0 && rng() % 2 === 0 ? pick(rng, characterIds) : null,
    enteredMonthIndex: rng() % 2 === 0 ? rng() % 10 : null,
  }));

  const knowledge: LegendsStateProjection['knowledge'] = knowledgeIds.map((knowledgeId) => ({
    knowledgeId,
    status: pick(rng, ['known', 'unknown', 'lost'] as const),
    inventedMonthIndex: rng() % 2 === 0 ? rng() % 10 : null,
    inventorId: characterIds.length > 0 && rng() % 2 === 0 ? pick(rng, characterIds) : null,
    carrierIds: uniqueStrings(
      Array.from({ length: Math.min(2, characterIds.length) }, () => pick(rng, characterIds)),
    ),
  }));

  const refFor = (kind: string, ids: readonly string[]): LegendsEntityRefView | null => (
    ids.length > 0 && rng() % 2 === 0 ? { kind, id: pick(rng, ids) } : null
  );

  const artifacts: LegendsStateProjection['artifacts'] = artifactIds.map((artifactId) => ({
    artifactId,
    status: rng() % 3 === 0 ? 'destroyed' as const : 'intact' as const,
    holder: pick(rng, [
      refFor('character', characterIds),
      refFor('settlement', settlementIds),
      null,
    ]),
    provenance: Array.from({ length: 1 + (rng() % 3) }, () => ({
      monthIndex: rng() % 10,
      fromRef: pick(rng, [
        refFor('character', characterIds),
        refFor('settlement', settlementIds),
        refFor('ruin', ['ruin_1']),
        null,
      ]),
      toRef: pick(rng, [
        refFor('character', characterIds),
        refFor('settlement', settlementIds),
        null,
      ]),
    })),
  }));

  const participantPool: LegendsEntityRefView[] = [
    ...characterIds.map((id) => ({ kind: 'character', id })),
    ...clanIds.map((id) => ({ kind: 'clan', id })),
    ...provinceIds.map((id) => ({ kind: 'province', id })),
    ...settlementIds.map((id) => ({ kind: 'settlement', id })),
    ...realmIds.map((id) => ({ kind: 'realm', id })),
    ...knowledgeIds.map((id) => ({ kind: 'knowledge', id })),
    ...artifactIds.map((id) => ({ kind: 'artifact', id })),
  ];
  const allTypes = [...spec.closedTypes, ...NOISE_EVENT_TYPE_POOL];

  const events: LegendsHistoryInput['events'] = Array.from({ length: spec.eventCount }, (_, index) => {
    const type = spec.closedTypes.length > 0 && rng() % 3 !== 0
      ? pick(rng, spec.closedTypes)
      : pick(rng, allTypes.length > 0 ? allTypes : NOISE_EVENT_TYPE_POOL);
    const participants: LegendsEntityRefView[] = [];
    const participantCount = rng() % 4;
    for (let slot = 0; slot < participantCount; slot += 1) {
      if (participantPool.length > 0) participants.push(pick(rng, participantPool));
    }
    if (participants.length === 0 && participantPool.length > 0 && rng() % 2 === 0) {
      participants.push(pick(rng, participantPool));
    }
    // Frequently attach the first character so timelines and truncation are exercised.
    if (participantPool.length > 0 && rng() % 2 === 0) {
      participants.push({ kind: 'character', id: characterIds[0]! });
    }
    return {
      eventId: `evt_${index + 1}`,
      type,
      monthIndex: rng() % 8,
      sequence: index + 1,
      participants,
    };
  });

  const titleKeyTable = (ids: readonly string[]): Record<string, string> => Object.fromEntries(
    ids
      .filter(() => rng() % 2 === 0)
      .map((id) => [id, `key.${id}`] as const),
  );

  return {
    state: { characters, clans, settlements, realms, knowledge, artifacts },
    history: {
      events,
      archiveFloorSequence: spec.floor,
      legacyEventsUnavailable: spec.legacy,
      headSequence: spec.headSequence,
    },
    content: {
      provinces: provinceIds.map((provinceId) => ({
        provinceId,
        titleKey: `key.${provinceId}`,
      })),
      legendsEventTypes: spec.closedTypes,
      titleKeys: {
        person: titleKeyTable(characterIds),
        family: titleKeyTable(clanIds),
        place: titleKeyTable(placeIds),
        technique: titleKeyTable(knowledgeIds),
        artifact: titleKeyTable(artifactIds),
        event: Object.fromEntries(
          uniqueStrings(allTypes)
            .filter(() => rng() % 2 === 0)
            .map((type) => [type, `key.event.${type}`] as const),
        ),
      },
    },
    limits: {
      maxEntriesPerKind: spec.maxEntriesPerKind,
      pageSize: spec.pageSize,
      maxTimeline: spec.maxTimeline,
    },
  };
}

function shuffleUniverse(universe: Universe, seed: number): Universe {
  const rng = makeRng(seed);
  const permute = <T,>(items: readonly T[]): T[] => {
    const keyed = items.map((item, index) => ({ item, key: rng(), index }));
    keyed.sort((left, right) => left.key - right.key || left.index - right.index);
    return keyed.map((entry) => entry.item);
  };
  return {
    state: {
      characters: permute(universe.state.characters),
      clans: permute(universe.state.clans).map((clan) => ({
        ...clan,
        memberCharacterIds: permute(clan.memberCharacterIds),
      })),
      settlements: permute(universe.state.settlements),
      realms: permute(universe.state.realms),
      knowledge: permute(universe.state.knowledge).map((entry) => ({
        ...entry,
        carrierIds: permute(entry.carrierIds),
      })),
      artifacts: permute(universe.state.artifacts).map((artifact) => ({
        ...artifact,
        provenance: permute(artifact.provenance),
      })),
    },
    history: { ...universe.history, events: permute(universe.history.events) },
    // Province order is part of the input surface, so permute it too.
    content: {
      ...universe.content,
      provinces: permute(universe.content.provinces),
    },
    limits: universe.limits,
  };
}

function expectedHistoryGap(history: LegendsHistoryInput): LegendsHistoryGap | null {
  if (history.archiveFloorSequence > 1 || history.legacyEventsUnavailable > 0) {
    return {
      floorSequence: history.archiveFloorSequence,
      legacyEventsUnavailable: history.legacyEventsUnavailable,
      messageKey: LEGENDS_HISTORY_GAP_MESSAGE_KEY,
    };
  }
  return null;
}

function expectThrowsCode(action: () => unknown, code: string): void {
  let caught: unknown;
  try {
    action();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(LegendsError);
  expect((caught as LegendsError).code).toBe(code);
}

function checkLegendsIndex(universe: Universe, shuffleSeed: number): void {
  const { state, history, content, limits } = universe;
  const before = structuredClone({ state, history, content, limits });

  const index = buildLegendsIndex(state, history, content, limits);
  const overview = legendsOverview(index);
  const gap = expectedHistoryGap(history);

  // I-27 read-only: inputs survive untouched even after every accessor runs.
  expect({ state, history, content, limits }).toEqual(before);

  // Determinism and input-order insensitivity.
  expect(buildLegendsIndex(state, history, content, limits)).toEqual(index);
  const shuffled = shuffleUniverse(universe, shuffleSeed);
  expect(buildLegendsIndex(shuffled.state, shuffled.history, shuffled.content, limits)).toEqual(index);

  // historyGap is derived from the archive floor / legacy availability only.
  expect(index.historyGap).toEqual(gap);
  expect(overview.historyGap).toEqual(gap);
  expect(overview.headSequence).toBe(history.headSequence);
  expect(overview.archiveFloorSequence).toBe(history.archiveFloorSequence);
  expect(overview.legacyEventsUnavailable).toBe(history.legacyEventsUnavailable);
  expect(overview.kinds.map((summary) => summary.kind)).toEqual([...LEGENDS_KINDS]);

  const uncapped = buildLegendsIndex(state, history, content, UNCAPPED_LIMITS);
  const fullTimelineLimits: LegendsLimits = { ...limits, maxTimeline: 10_000 };
  const keptEntryIds = new Set(
    LEGENDS_KINDS.flatMap((kind) => index.kinds[kind].entries.map((entry) => entry.entryId)),
  );

  // Event entries only ever come from the caller's closed event table.
  const closed = new Set(content.legendsEventTypes);
  const expectedEventCount = new Set(
    history.events.filter((event) => closed.has(event.type)).map((event) => event.eventId),
  ).size;
  expect(index.kinds.event.totalCount).toBe(expectedEventCount);

  for (const kind of LEGENDS_KINDS) {
    const kindIndex = index.kinds[kind];
    const uncappedKind = uncapped.kinds[kind];
    const summary = overview.kinds.find((entry) => entry.kind === kind)!;

    // Per-kind cap and truncation flag agree with the uncapped candidate list.
    expect(kindIndex.entries.length).toBeLessThanOrEqual(limits.maxEntriesPerKind);
    expect(kindIndex.totalCount).toBe(uncappedKind.entries.length);
    expect(kindIndex.truncated).toBe(uncappedKind.entries.length > limits.maxEntriesPerKind);
    expect(uncappedKind.truncated).toBe(false);
    // Related links only ever point at entries present in this (capped) index.
    expect(kindIndex.entries).toEqual(
      uncappedKind.entries
        .slice(0, limits.maxEntriesPerKind)
        .map((entry) => ({
          ...entry,
          relatedEntryIds: entry.relatedEntryIds.filter((entryId) => keptEntryIds.has(entryId)),
        })),
    );
    for (const entry of kindIndex.entries) {
      for (const relatedId of entry.relatedEntryIds) expect(keptEntryIds.has(relatedId)).toBe(true);
    }
    expect(summary.count).toBe(kindIndex.entries.length);
    expect(summary.truncated).toBe(kindIndex.truncated);

    // Stable ordering by (firstMonthIndex asc, entryId asc).
    const allEntries = uncappedKind.entries;
    for (let position = 0; position < allEntries.length; position += 1) {
      const entry = allEntries[position]!;
      expect(entry.kind).toBe(kind);
      expect(entry.entryId).toMatch(/^legends_[0-9a-f]{12}$/u);
      expect(typeof entry.titleKey).toBe('string');
      expect(typeof entry.subtitleKey).toBe('string');
      expect(entry.titleKey.length).toBeGreaterThan(0);
      expect(entry.subtitleKey.length).toBeGreaterThan(0);
      expect(entry.relatedEntryIds).toEqual([...new Set(entry.relatedEntryIds)].sort());
      if (position > 0) {
        const previous = allEntries[position - 1]!;
        expect(
          previous.firstMonthIndex < entry.firstMonthIndex
            || (previous.firstMonthIndex === entry.firstMonthIndex && previous.entryId < entry.entryId),
        ).toBe(true);
      }
    }

    // Pagination covers every indexed entry exactly once, page size respected.
    const entries = kindIndex.entries;
    const totalPages = Math.ceil(entries.length / limits.pageSize);
    if (entries.length === 0) {
      expectThrowsCode(() => legendsList(index, kind, 0, limits), LEGENDS_PAGE_OUT_OF_RANGE);
    } else {
      const collected: string[] = [];
      for (let page = 0; page < totalPages; page += 1) {
        const result = legendsList(index, kind, page, limits);
        expect(result.page).toBe(page);
        expect(result.pageSize).toBe(limits.pageSize);
        expect(result.totalEntries).toBe(entries.length);
        expect(result.totalPages).toBe(totalPages);
        expect(result.truncated).toBe(kindIndex.truncated);
        expect(result.entries.length).toBeLessThanOrEqual(limits.pageSize);
        expect(result.entries).toEqual(entries.slice(page * limits.pageSize, (page + 1) * limits.pageSize));
        collected.push(...result.entries.map((entry) => entry.entryId));
      }
      expect(collected).toEqual(entries.map((entry) => entry.entryId));
      expect(new Set(collected).size).toBe(entries.length);
      expectThrowsCode(() => legendsList(index, kind, totalPages, limits), LEGENDS_PAGE_OUT_OF_RANGE);
      expectThrowsCode(() => legendsList(index, kind, -1, limits), LEGENDS_PAGE_OUT_OF_RANGE);
    }

    // Detail timelines: ordered, bounded by maxTimeline, truncation matches reality.
    for (const entry of entries) {
      const detail = legendsEntry(index, entry.entryId, limits);
      const fullDetail = legendsEntry(index, entry.entryId, fullTimelineLimits);
      expect(detail.entry).toEqual(entry);
      expect(detail.historyGap).toEqual(gap);
      expect(detail.eventRefs.length).toBeLessThanOrEqual(limits.maxTimeline);
      expect(detail.truncated).toBe(fullDetail.eventRefs.length > limits.maxTimeline);
      expect(fullDetail.truncated).toBe(false);
      expect(detail.eventRefs).toEqual(fullDetail.eventRefs.slice(0, limits.maxTimeline));
      for (let position = 0; position < fullDetail.eventRefs.length; position += 1) {
        const ref = fullDetail.eventRefs[position]!;
        expect(ref.entryId === null || /^legends_[0-9a-f]{12}$/u.test(ref.entryId)).toBe(true);
        expect(typeof ref.typeKey).toBe('string');
        if (position > 0) {
          const previous = fullDetail.eventRefs[position - 1]!;
          expect(
            previous.monthIndex < ref.monthIndex
              || (previous.monthIndex === ref.monthIndex && previous.sequence < ref.sequence),
          ).toBe(true);
        }
      }
    }
  }

  expectThrowsCode(() => legendsEntry(index, 'no_such_entry', limits), LEGENDS_ENTRY_NOT_FOUND);
}

interface LargeSpec {
  readonly characterCount: number;
  readonly eventCount: number;
  readonly seed: number;
  readonly floor: number;
  readonly legacy: number;
}

function buildLargeUniverse(spec: LargeSpec): Universe {
  const rng = makeRng(spec.seed);
  const characterIds = Array.from(
    { length: spec.characterCount },
    (_, index) => `character_${String(index + 1).padStart(4, '0')}`,
  );
  const characters: LegendsStateProjection['characters'] = characterIds.map((characterId, index) => ({
    characterId,
    status: 'living' as const,
    birthMonthIndex: index,
    deathMonthIndex: null,
    clanId: null,
    locationId: null,
  }));
  const events: LegendsHistoryInput['events'] = Array.from({ length: spec.eventCount }, (_, index) => ({
    eventId: `evt_${String(index + 1).padStart(6, '0')}`,
    type: 'character_born',
    monthIndex: Math.floor(index / 2),
    sequence: index + 1,
    participants: [{ kind: 'character', id: characterIds[0]! }],
  }));
  return {
    state: {
      characters: rng() % 2 === 0 ? characters : [...characters].reverse(),
      clans: [],
      settlements: [],
      realms: [],
      knowledge: [],
      artifacts: [],
    },
    history: {
      events: rng() % 2 === 0 ? events : [...events].reverse(),
      archiveFloorSequence: spec.floor,
      legacyEventsUnavailable: spec.legacy,
      headSequence: spec.eventCount,
    },
    content: {
      provinces: [],
      legendsEventTypes: M8_LEGENDS_EVENT_TYPES,
    },
    limits: STANDARD_LIMITS,
  };
}

describe('Legends pure index properties (I-27, M8-T-06/14)', () => {
  const smallUniverseArb = fc.record({
    characterCount: fc.integer({ min: 0, max: 6 }),
    clanCount: fc.integer({ min: 0, max: 3 }),
    provinceCount: fc.integer({ min: 0, max: 4 }),
    settlementCount: fc.integer({ min: 0, max: 3 }),
    realmCount: fc.integer({ min: 0, max: 3 }),
    knowledgeCount: fc.integer({ min: 0, max: 3 }),
    artifactCount: fc.integer({ min: 0, max: 3 }),
    eventCount: fc.integer({ min: 0, max: 24 }),
    seed: fc.integer({ min: 1, max: 2 ** 30 }),
    floor: fc.integer({ min: 1, max: 3 }),
    legacy: fc.integer({ min: 0, max: 3 }),
    headSequence: fc.integer({ min: 0, max: 10_000 }),
    maxEntriesPerKind: fc.integer({ min: 0, max: 5 }),
    pageSize: fc.integer({ min: 1, max: 4 }),
    maxTimeline: fc.integer({ min: 0, max: 5 }),
    closedTypes: fc.array(fc.constantFrom(...CLOSED_EVENT_TYPE_POOL), { minLength: 0, maxLength: 6 })
      .map(uniqueStrings),
    specialIds: fc.boolean(),
  }).map((spec) => ({
    universe: buildUniverse({ ...spec, closedTypes: uniqueStrings(spec.closedTypes) }),
    shuffleSeed: spec.seed + 7919,
  }));

  it('is read-only, deterministic, order-insensitive, bounded and gap-honest across generated worlds', () => {
    fc.assert(
      fc.property(smallUniverseArb, ({ universe, shuffleSeed }) => {
        checkLegendsIndex(universe, shuffleSeed);
      }),
      { numRuns: 80 },
    );
  });

  it('generators reach truncation, timeline cap, history gap and reshuffle failure classes', () => {
    const samples = fc.sample(smallUniverseArb, { numRuns: 120, seed: 20_261_222 });
    const coverage = {
      entryTruncated: false,
      entryUntruncated: false,
      timelineTruncated: false,
      timelineUntruncated: false,
      gapNull: false,
      gapPresent: false,
      floorAboveOne: false,
      legacyPresent: false,
      reshuffled: false,
    };
    for (const { universe, shuffleSeed } of samples) {
      const { state, history, content, limits } = universe;
      const index = buildLegendsIndex(state, history, content, limits);
      for (const kind of LEGENDS_KINDS) {
        if (index.kinds[kind].truncated) coverage.entryTruncated = true;
        else coverage.entryUntruncated = true;
      }
      if (index.historyGap === null) coverage.gapNull = true;
      else coverage.gapPresent = true;
      if (history.archiveFloorSequence > 1) coverage.floorAboveOne = true;
      if (history.legacyEventsUnavailable > 0) coverage.legacyPresent = true;
      const shuffled = shuffleUniverse(universe, shuffleSeed);
      if (JSON.stringify(shuffled.state) !== JSON.stringify(state)
        || JSON.stringify(shuffled.history.events) !== JSON.stringify(history.events)) {
        coverage.reshuffled = true;
      }
      for (const kind of LEGENDS_KINDS) {
        for (const entry of index.kinds[kind].entries) {
          if (legendsEntry(index, entry.entryId, limits).truncated) coverage.timelineTruncated = true;
          else coverage.timelineUntruncated = true;
        }
      }
    }
    expect(coverage).toEqual({
      entryTruncated: true,
      entryUntruncated: true,
      timelineTruncated: true,
      timelineUntruncated: true,
      gapNull: true,
      gapPresent: true,
      floorAboveOne: true,
      legacyPresent: true,
      reshuffled: true,
    });
  });

  it('is read-only and deterministic for worlds past the 200-entry and 200-event boundaries', () => {
    const largeUniverseArb = fc.record({
      characterCount: fc.integer({ min: 188, max: 212 }),
      eventCount: fc.integer({ min: 188, max: 212 }),
      seed: fc.integer({ min: 1, max: 2 ** 30 }),
      floor: fc.integer({ min: 1, max: 3 }),
      legacy: fc.integer({ min: 0, max: 2 }),
    }).map((spec) => ({ universe: buildLargeUniverse(spec), shuffleSeed: spec.seed + 104_729 }));

    fc.assert(
      fc.property(largeUniverseArb, ({ universe, shuffleSeed }) => {
        const { state, history, content, limits } = universe;
        const before = structuredClone({ state, history, content });
        const index = buildLegendsIndex(state, history, content, limits);
        expect({ state, history, content }).toEqual(before);
        expect(buildLegendsIndex(state, history, content, limits)).toEqual(index);
        const shuffled = shuffleUniverse(universe, shuffleSeed);
        expect(buildLegendsIndex(shuffled.state, shuffled.history, shuffled.content, limits)).toEqual(index);

        const person = index.kinds.person;
        const expectedEntries = Math.min(state.characters.length, M8_LEGENDS_MAX_ENTRIES_PER_KIND);
        expect(person.totalCount).toBe(state.characters.length);
        expect(person.entries).toHaveLength(expectedEntries);
        expect(person.truncated).toBe(state.characters.length > M8_LEGENDS_MAX_ENTRIES_PER_KIND);
        expect(index.kinds.event.entries).toHaveLength(
          Math.min(history.events.length, M8_LEGENDS_MAX_ENTRIES_PER_KIND),
        );
        expect(index.kinds.event.truncated).toBe(history.events.length > M8_LEGENDS_MAX_ENTRIES_PER_KIND);

        const totalPages = Math.ceil(expectedEntries / M8_LEGENDS_PAGE_SIZE);
        const pages = Array.from({ length: totalPages }, (_, page) => (
          legendsList(index, 'person', page, limits)
        ));
        expect(pages.flatMap((page) => page.entries)).toEqual(person.entries);
        expect(pages.every((page) => page.entries.length <= M8_LEGENDS_PAGE_SIZE)).toBe(true);
        expectThrowsCode(
          () => legendsList(index, 'person', totalPages, limits),
          LEGENDS_PAGE_OUT_OF_RANGE,
        );

        const firstEntry = person.entries[0]!;
        const detail = legendsEntry(index, firstEntry.entryId, limits);
        expect(detail.truncated).toBe(history.events.length > M8_LEGENDS_MAX_TIMELINE);
        expect(detail.eventRefs).toHaveLength(Math.min(history.events.length, M8_LEGENDS_MAX_TIMELINE));
        for (let position = 1; position < detail.eventRefs.length; position += 1) {
          const previous = detail.eventRefs[position - 1]!;
          const current = detail.eventRefs[position]!;
          expect(
            previous.monthIndex < current.monthIndex
              || (previous.monthIndex === current.monthIndex && previous.sequence < current.sequence),
          ).toBe(true);
        }
        expect(index.historyGap).toEqual(expectedHistoryGap(history));
      }),
      { numRuns: 8 },
    );
  });
});
