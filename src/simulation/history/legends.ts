/**
 * M8 Legends Mode read-only pure index (design §7, invariant I-27).
 *
 * `buildLegendsIndex` projects the caller-supplied readonly state/history/
 * content views into a frozen, deterministically ordered index. It never
 * mutates its inputs, never reads a clock, emits no events and writes no
 * storage. All limits are injected by the caller (C3 `m8Queries.ts` passes the
 * `M8_LEGENDS_*` constants from `core/m8Types.ts`).
 */
import { deepFreeze } from '../core/freeze';
import { compareStableIds, deriveStableId } from '../core/ids';
import {
  LEGENDS_ENTRY_NOT_FOUND,
  LEGENDS_HISTORY_GAP_MESSAGE_KEY,
  LEGENDS_KIND_INVALID,
  LEGENDS_KINDS,
  LEGENDS_LIMITS_INVALID,
  LEGENDS_PAGE_OUT_OF_RANGE,
  LegendsError,
  type LegendsContentProjection,
  type LegendsEntry,
  type LegendsEntryDetail,
  type LegendsEntityRefView,
  type LegendsEventRef,
  type LegendsEventView,
  type LegendsHistoryGap,
  type LegendsHistoryInput,
  type LegendsIndex,
  type LegendsIndexEvent,
  type LegendsKind,
  type LegendsKindIndex,
  type LegendsLimits,
  type LegendsListPage,
  type LegendsOverview,
  type LegendsPlaceKind,
  type LegendsStateProjection,
} from './types';

const TITLE_FALLBACK = {
  person: 'm8.legends.title.person',
  family: 'm8.legends.title.family',
  technique: 'm8.legends.title.technique',
  artifact: 'm8.legends.title.artifact',
  placeProvince: 'm8.legends.title.place.province',
  placeSettlement: 'm8.legends.title.place.settlement',
  placeRealm: 'm8.legends.title.place.realm',
} as const;

const SUBTITLE = {
  personLiving: 'm8.legends.subtitle.person.living',
  personDeceased: 'm8.legends.subtitle.person.deceased',
  family: 'm8.legends.subtitle.family',
  placeProvince: 'm8.legends.subtitle.place.province',
  placeSettlement: 'm8.legends.subtitle.place.settlement',
  placeRealm: 'm8.legends.subtitle.place.realm',
  techniquePrefix: 'm8.legends.subtitle.technique.',
  artifactPrefix: 'm8.legends.subtitle.artifact.',
  event: 'm8.legends.subtitle.event',
} as const;

const EVENT_TYPE_KEY_PREFIX = 'm8.legends.eventType.';

const PLACE_SUBTITLE: Readonly<Record<LegendsPlaceKind, string>> = {
  province: SUBTITLE.placeProvince,
  settlement: SUBTITLE.placeSettlement,
  realm: SUBTITLE.placeRealm,
};

type WithoutRelated<T> = T extends LegendsEntry ? Omit<T, 'relatedEntryIds'> : never;
type EntryDraft = WithoutRelated<LegendsEntry>;

interface RawRef {
  readonly kind: LegendsKind;
  readonly rawId: string;
}

interface Candidate {
  readonly rawId: string;
  readonly entryId: string;
  readonly firstMonthIndex: number;
  readonly relatedRaw: readonly RawRef[];
  readonly draft: EntryDraft;
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

function assertLimits(limits: LegendsLimits): void {
  if (!Number.isInteger(limits.maxEntriesPerKind) || limits.maxEntriesPerKind < 0) {
    throw new LegendsError(LEGENDS_LIMITS_INVALID, 'maxEntriesPerKind must be a non-negative integer');
  }
  if (!Number.isInteger(limits.pageSize) || limits.pageSize < 1) {
    throw new LegendsError(LEGENDS_LIMITS_INVALID, 'pageSize must be a positive integer');
  }
  if (!Number.isInteger(limits.maxTimeline) || limits.maxTimeline < 0) {
    throw new LegendsError(LEGENDS_LIMITS_INVALID, 'maxTimeline must be a non-negative integer');
  }
}

/** Own-property lookup so prototype keys (`toString`, `__proto__`) never leak. */
function ownString(
  table: Readonly<Record<string, string>> | undefined,
  key: string,
): string | undefined {
  if (table === undefined || !Object.hasOwn(table, key)) return undefined;
  const value = table[key];
  return typeof value === 'string' ? value : undefined;
}

function entryIdFor(kind: LegendsKind, rawMaterial: string): string {
  return deriveStableId('legends', `${kind}:${rawMaterial}`);
}

function participantKey(participantKind: string, rawId: string): string {
  return `${participantKind}\u0000${rawId}`;
}

function participantKindOf(rawKind: string): string | null {
  switch (rawKind) {
    case 'character': return 'character';
    case 'clan': return 'clan';
    case 'province': return 'province';
    case 'settlement': return 'settlement';
    case 'realm': return 'realm';
    case 'knowledge': return 'knowledge';
    case 'artifact': return 'artifact';
    default: return null;
  }
}

function legendsKindOfParticipant(rawKind: string): LegendsKind | null {
  switch (rawKind) {
    case 'character': return 'person';
    case 'clan': return 'family';
    case 'province':
    case 'settlement':
    case 'realm': return 'place';
    case 'knowledge': return 'technique';
    case 'artifact': return 'artifact';
    default: return null;
  }
}

function rawRefFromEntityRef(ref: LegendsEntityRefView | null): RawRef | null {
  if (ref === null) return null;
  const kind = legendsKindOfParticipant(ref.kind);
  return kind === null ? null : { kind, rawId: ref.id };
}

function uniqueRawRefs(refs: readonly RawRef[]): RawRef[] {
  const seen = new Set<string>();
  const unique: RawRef[] = [];
  for (const ref of refs) {
    const key = `${ref.kind}\u0000${ref.rawId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(ref);
  }
  return unique;
}

/** Canonical JSON used only to make duplicate-id dedupe independent of input order. */
function canonicalKey(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map((item) => canonicalKey(item)).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort(compareStableIds)
    .map((key) => `${JSON.stringify(key)}:${canonicalKey(record[key])}`)
    .join(',')}}`;
}

/**
 * Deduplicates records by their stable key. When the same key appears more
 * than once, the lexicographically smallest canonical record wins so the
 * result never depends on input array order.
 */
function dedupeBy<T>(items: readonly T[], keyOf: (item: T) => string): T[] {
  const chosen = new Map<string, { item: T; canonical: string }>();
  for (const item of items) {
    const key = keyOf(item);
    const canonical = canonicalKey(item);
    const existing = chosen.get(key);
    if (existing === undefined || compareStableIds(canonical, existing.canonical) < 0) {
      chosen.set(key, { item, canonical });
    }
  }
  return [...chosen.entries()]
    .sort(([left], [right]) => compareStableIds(left, right))
    .map(([, entry]) => entry.item);
}

function earliestMonth(
  extraMonths: readonly (number | null)[],
  events: readonly LegendsEventView[] | undefined,
): number {
  let earliest: number | null = null;
  for (const month of extraMonths) {
    if (month !== null && (earliest === null || month < earliest)) earliest = month;
  }
  for (const event of events ?? []) {
    if (earliest === null || event.monthIndex < earliest) earliest = event.monthIndex;
  }
  return earliest ?? 0;
}

function sortCandidates(candidates: readonly Candidate[]): Candidate[] {
  return [...candidates].sort(
    (left, right) => left.firstMonthIndex - right.firstMonthIndex
      || compareStableIds(left.entryId, right.entryId),
  );
}

function indexEvents(events: readonly LegendsEventView[]): LegendsEventView[] {
  return [...events].sort(
    (left, right) => left.monthIndex - right.monthIndex
      || left.sequence - right.sequence
      || compareStableIds(left.eventId, right.eventId),
  );
}

// ---------------------------------------------------------------------------
// Public pure API
// ---------------------------------------------------------------------------

export function buildLegendsIndex(
  state: LegendsStateProjection,
  history: LegendsHistoryInput,
  content: LegendsContentProjection,
  limits: LegendsLimits,
): LegendsIndex {
  assertLimits(limits);

  // Deduped, order-independent input projections.
  const characters = dedupeBy(state.characters, (entry) => entry.characterId);
  const clans = dedupeBy(state.clans, (entry) => entry.clanId);
  const settlements = dedupeBy(state.settlements, (entry) => entry.settlementId);
  const realms = dedupeBy(state.realms, (entry) => entry.realmId);
  const knowledge = dedupeBy(state.knowledge, (entry) => entry.knowledgeId);
  const artifacts = dedupeBy(state.artifacts, (entry) => entry.artifactId);
  const provinces = dedupeBy(content.provinces, (entry) => entry.provinceId);
  const events = indexEvents(dedupeBy(history.events, (event) => event.eventId));

  const characterBirthById = new Map(characters.map((entry) => [entry.characterId, entry.birthMonthIndex]));
  const closedEventTypes = new Set(content.legendsEventTypes);
  const titleKeys = content.titleKeys;

  const eventTypeKey = (type: string): string => (
    ownString(titleKeys?.event, type) ?? `${EVENT_TYPE_KEY_PREFIX}${type}`
  );

  // Participant -> events index (events sorted, so every list stays ordered).
  const eventsByParticipant = new Map<string, LegendsEventView[]>();
  for (const event of events) {
    const seen = new Set<string>();
    for (const participant of event.participants) {
      const rawKind = participantKindOf(participant.kind);
      if (rawKind === null) continue;
      const key = participantKey(rawKind, participant.id);
      if (seen.has(key)) continue;
      seen.add(key);
      const list = eventsByParticipant.get(key);
      if (list === undefined) eventsByParticipant.set(key, [event]);
      else list.push(event);
    }
  }
  const participantEvents = (rawKind: string, rawId: string): readonly LegendsEventView[] => (
    eventsByParticipant.get(participantKey(rawKind, rawId)) ?? []
  );

  // Artifact provenance/holder links per character (person related artifacts).
  const artifactIdsByCharacter = new Map<string, Set<string>>();
  const linkArtifactToCharacter = (characterId: string, artifactId: string): void => {
    const set = artifactIdsByCharacter.get(characterId);
    if (set === undefined) artifactIdsByCharacter.set(characterId, new Set([artifactId]));
    else set.add(artifactId);
  };
  for (const artifact of artifacts) {
    if (artifact.holder !== null && artifact.holder.kind === 'character') {
      linkArtifactToCharacter(artifact.holder.id, artifact.artifactId);
    }
    for (const entry of artifact.provenance) {
      for (const ref of [entry.fromRef, entry.toRef]) {
        if (ref !== null && ref.kind === 'character') {
          linkArtifactToCharacter(ref.id, artifact.artifactId);
        }
      }
    }
  }

  // ---- Candidate entries per kind ----------------------------------------

  const personCandidates: Candidate[] = characters.map((character) => {
    const entryId = entryIdFor('person', character.characterId);
    const participantList = participantEvents('character', character.characterId);
    const relatedRaw: RawRef[] = [];
    if (character.clanId !== null) relatedRaw.push({ kind: 'family', rawId: character.clanId });
    if (character.locationId !== null) relatedRaw.push({ kind: 'place', rawId: character.locationId });
    const linkedArtifacts = [...(artifactIdsByCharacter.get(character.characterId) ?? [])]
      .sort(compareStableIds);
    for (const artifactId of linkedArtifacts) relatedRaw.push({ kind: 'artifact', rawId: artifactId });
    return {
      rawId: character.characterId,
      entryId,
      firstMonthIndex: character.birthMonthIndex,
      relatedRaw: uniqueRawRefs(relatedRaw),
      draft: {
        entryId,
        kind: 'person',
        titleKey: ownString(titleKeys?.person, character.characterId) ?? TITLE_FALLBACK.person,
        subtitleKey: character.status === 'deceased' ? SUBTITLE.personDeceased : SUBTITLE.personLiving,
        firstMonthIndex: character.birthMonthIndex,
        eventCount: participantList.length,
        status: character.status,
        birthMonthIndex: character.birthMonthIndex,
        deathMonthIndex: character.deathMonthIndex,
      },
    };
  });

  const familyCandidates: Candidate[] = clans.map((clan) => {
    const entryId = entryIdFor('family', clan.clanId);
    const participantList = participantEvents('clan', clan.clanId);
    const memberIds = [
      ...(clan.leaderCharacterId === null ? [] : [clan.leaderCharacterId]),
      ...clan.memberCharacterIds,
    ];
    const firstMonthIndex = earliestMonth(
      memberIds.map((characterId) => characterBirthById.get(characterId) ?? null),
      participantList,
    );
    const relatedRaw: RawRef[] = memberIds
      .map((characterId): RawRef => ({ kind: 'person', rawId: characterId }));
    return {
      rawId: clan.clanId,
      entryId,
      firstMonthIndex,
      relatedRaw: uniqueRawRefs(relatedRaw),
      draft: {
        entryId,
        kind: 'family',
        titleKey: ownString(titleKeys?.family, clan.clanId) ?? TITLE_FALLBACK.family,
        subtitleKey: SUBTITLE.family,
        firstMonthIndex,
        eventCount: participantList.length,
      },
    };
  });

  const provinceCandidates: Candidate[] = provinces.map((province) => {
    const entryId = entryIdFor('place', `province:${province.provinceId}`);
    const participantList = participantEvents('province', province.provinceId);
    const firstMonthIndex = earliestMonth([], participantList);
    return {
      rawId: province.provinceId,
      entryId,
      firstMonthIndex,
      relatedRaw: [],
      draft: {
        entryId,
        kind: 'place',
        placeKind: 'province',
        titleKey: ownString(titleKeys?.place, province.provinceId) ?? province.titleKey,
        subtitleKey: PLACE_SUBTITLE.province,
        firstMonthIndex,
        eventCount: participantList.length,
      },
    };
  });

  const settlementCandidates: Candidate[] = settlements.map((settlement) => {
    const entryId = entryIdFor('place', `settlement:${settlement.settlementId}`);
    const participantList = participantEvents('settlement', settlement.settlementId);
    const firstMonthIndex = earliestMonth([], participantList);
    const relatedRaw: RawRef[] = settlement.provinceId === null
      ? []
      : [{ kind: 'place', rawId: settlement.provinceId }];
    return {
      rawId: settlement.settlementId,
      entryId,
      firstMonthIndex,
      relatedRaw,
      draft: {
        entryId,
        kind: 'place',
        placeKind: 'settlement',
        titleKey: ownString(titleKeys?.place, settlement.settlementId)
          ?? TITLE_FALLBACK.placeSettlement,
        subtitleKey: PLACE_SUBTITLE.settlement,
        firstMonthIndex,
        eventCount: participantList.length,
      },
    };
  });

  const realmCandidates: Candidate[] = realms.map((realm) => {
    const entryId = entryIdFor('place', `realm:${realm.realmId}`);
    const participantList = participantEvents('realm', realm.realmId);
    const firstMonthIndex = earliestMonth([realm.enteredMonthIndex], participantList);
    const relatedRaw: RawRef[] = realm.visitorCharacterId === null
      ? []
      : [{ kind: 'person', rawId: realm.visitorCharacterId }];
    return {
      rawId: realm.realmId,
      entryId,
      firstMonthIndex,
      relatedRaw,
      draft: {
        entryId,
        kind: 'place',
        placeKind: 'realm',
        titleKey: ownString(titleKeys?.place, realm.realmId) ?? TITLE_FALLBACK.placeRealm,
        subtitleKey: PLACE_SUBTITLE.realm,
        firstMonthIndex,
        eventCount: participantList.length,
      },
    };
  });

  const techniqueCandidates: Candidate[] = knowledge.map((entry) => {
    const entryId = entryIdFor('technique', entry.knowledgeId);
    const participantList = participantEvents('knowledge', entry.knowledgeId);
    const firstMonthIndex = earliestMonth([entry.inventedMonthIndex], participantList);
    const relatedRaw: RawRef[] = [];
    if (entry.inventorId !== null) relatedRaw.push({ kind: 'person', rawId: entry.inventorId });
    for (const carrierId of entry.carrierIds) relatedRaw.push({ kind: 'person', rawId: carrierId });
    return {
      rawId: entry.knowledgeId,
      entryId,
      firstMonthIndex,
      relatedRaw: uniqueRawRefs(relatedRaw),
      draft: {
        entryId,
        kind: 'technique',
        titleKey: ownString(titleKeys?.technique, entry.knowledgeId) ?? TITLE_FALLBACK.technique,
        subtitleKey: `${SUBTITLE.techniquePrefix}${entry.status}`,
        firstMonthIndex,
        eventCount: participantList.length,
        techniqueStatus: entry.status,
      },
    };
  });

  const artifactCandidates: Candidate[] = artifacts.map((artifact) => {
    const entryId = entryIdFor('artifact', artifact.artifactId);
    const participantList = participantEvents('artifact', artifact.artifactId);
    const firstMonthIndex = earliestMonth(
      artifact.provenance.map((entry) => entry.monthIndex),
      participantList,
    );
    const relatedRaw: RawRef[] = [];
    for (const ref of [artifact.holder]) {
      const raw = rawRefFromEntityRef(ref);
      if (raw !== null) relatedRaw.push(raw);
    }
    for (const entry of artifact.provenance) {
      for (const ref of [entry.fromRef, entry.toRef]) {
        const raw = rawRefFromEntityRef(ref);
        if (raw !== null) relatedRaw.push(raw);
      }
    }
    return {
      rawId: artifact.artifactId,
      entryId,
      firstMonthIndex,
      relatedRaw: uniqueRawRefs(relatedRaw),
      draft: {
        entryId,
        kind: 'artifact',
        titleKey: ownString(titleKeys?.artifact, artifact.artifactId) ?? TITLE_FALLBACK.artifact,
        subtitleKey: `${SUBTITLE.artifactPrefix}${artifact.status}`,
        firstMonthIndex,
        eventCount: participantList.length,
        artifactStatus: artifact.status,
      },
    };
  });

  const eventCandidates: Candidate[] = events
    .filter((event) => closedEventTypes.has(event.type))
    .map((event) => {
      const entryId = entryIdFor('event', event.eventId);
      const typeKey = eventTypeKey(event.type);
      const relatedRaw: RawRef[] = [];
      for (const participant of event.participants) {
        const raw = rawRefFromEntityRef(participant);
        if (raw !== null) relatedRaw.push(raw);
      }
      return {
        rawId: event.eventId,
        entryId,
        firstMonthIndex: event.monthIndex,
        relatedRaw: uniqueRawRefs(relatedRaw),
        draft: {
          entryId,
          kind: 'event',
          titleKey: typeKey,
          subtitleKey: SUBTITLE.event,
          firstMonthIndex: event.monthIndex,
          eventCount: 1,
          eventMonthIndex: event.monthIndex,
          eventSequence: event.sequence,
          typeKey,
        },
      };
    });

  const candidatesByKind: Readonly<Record<LegendsKind, readonly Candidate[]>> = {
    person: personCandidates,
    family: familyCandidates,
    place: [...provinceCandidates, ...settlementCandidates, ...realmCandidates],
    technique: techniqueCandidates,
    artifact: artifactCandidates,
    event: eventCandidates,
  };

  // ---- Per-kind stable sort + cap ----------------------------------------
  const keptByKind = {} as Record<LegendsKind, { kept: Candidate[]; totalCount: number; truncated: boolean }>;
  for (const kind of LEGENDS_KINDS) {
    const sorted = sortCandidates(candidatesByKind[kind]);
    const kept = sorted.slice(0, limits.maxEntriesPerKind);
    keptByKind[kind] = { kept, totalCount: sorted.length, truncated: sorted.length > kept.length };
  }

  // ---- Related link resolution (only entries present in the index) -------
  const rawEntryIds = new Map<string, string>();
  for (const kind of LEGENDS_KINDS) {
    for (const candidate of keptByKind[kind].kept) {
      const key = `${kind}\u0000${candidate.rawId}`;
      const existing = rawEntryIds.get(key);
      if (existing === undefined || compareStableIds(candidate.entryId, existing) < 0) {
        rawEntryIds.set(key, candidate.entryId);
      }
    }
  }

  const kinds = {} as Record<LegendsKind, LegendsKindIndex>;
  for (const kind of LEGENDS_KINDS) {
    const { kept, totalCount, truncated } = keptByKind[kind];
    const entries: LegendsEntry[] = kept.map((candidate) => {
      const related = new Set<string>();
      for (const ref of candidate.relatedRaw) {
        const target = rawEntryIds.get(`${ref.kind}\u0000${ref.rawId}`);
        if (target !== undefined && target !== candidate.entryId) related.add(target);
      }
      const entry = {
        ...candidate.draft,
        relatedEntryIds: [...related].sort(compareStableIds),
      } as LegendsEntry;
      return entry;
    });
    kinds[kind] = { kind, entries, totalCount, truncated };
  }

  // ---- Timeline data for the detail accessor -----------------------------
  const keptEventEntryId = new Map<string, string>();
  for (const candidate of keptByKind.event.kept) {
    keptEventEntryId.set(candidate.rawId, candidate.entryId);
  }
  const eventEntryIdByEventId = keptEventEntryId;

  const timelineEventIds: Record<string, readonly string[]> = {};
  for (const kind of LEGENDS_KINDS) {
    for (const candidate of keptByKind[kind].kept) {
      let eventIds: string[];
      if (kind === 'event') {
        eventIds = [candidate.rawId];
      } else {
        const rawKind = kind === 'person'
          ? 'character'
          : kind === 'family'
            ? 'clan'
            : kind === 'technique'
              ? 'knowledge'
              : kind === 'artifact'
                ? 'artifact'
                : (candidate.draft as Extract<EntryDraft, { kind: 'place' }>).placeKind;
        eventIds = participantEvents(rawKind, candidate.rawId).map((event) => event.eventId);
      }
      timelineEventIds[candidate.entryId] = eventIds;
    }
  }

  const indexedEvents: LegendsIndexEvent[] = events.map((event) => ({
    eventId: event.eventId,
    monthIndex: event.monthIndex,
    sequence: event.sequence,
    typeKey: eventTypeKey(event.type),
    entryId: eventEntryIdByEventId.get(event.eventId) ?? null,
  }));

  let oldestMonthIndex: number | null = null;
  let newestMonthIndex: number | null = null;
  for (const event of events) {
    if (oldestMonthIndex === null || event.monthIndex < oldestMonthIndex) oldestMonthIndex = event.monthIndex;
    if (newestMonthIndex === null || event.monthIndex > newestMonthIndex) newestMonthIndex = event.monthIndex;
  }

  const historyGap: LegendsHistoryGap | null = history.archiveFloorSequence > 1
    || history.legacyEventsUnavailable > 0
    ? {
      floorSequence: history.archiveFloorSequence,
      legacyEventsUnavailable: history.legacyEventsUnavailable,
      messageKey: LEGENDS_HISTORY_GAP_MESSAGE_KEY,
    }
    : null;

  return deepFreeze({
    kinds,
    historyGap,
    archiveFloorSequence: history.archiveFloorSequence,
    legacyEventsUnavailable: history.legacyEventsUnavailable,
    headSequence: history.headSequence,
    oldestMonthIndex,
    newestMonthIndex,
    events: indexedEvents,
    timelineEventIds,
  });
}

export function legendsOverview(index: LegendsIndex): LegendsOverview {
  return deepFreeze({
    historyGap: index.historyGap,
    headSequence: index.headSequence,
    archiveFloorSequence: index.archiveFloorSequence,
    legacyEventsUnavailable: index.legacyEventsUnavailable,
    oldestMonthIndex: index.oldestMonthIndex,
    newestMonthIndex: index.newestMonthIndex,
    kinds: LEGENDS_KINDS.map((kind) => {
      const kindIndex = index.kinds[kind];
      return { kind, count: kindIndex.entries.length, truncated: kindIndex.truncated };
    }),
  });
}

export function legendsList(
  index: LegendsIndex,
  kind: LegendsKind,
  page: number,
  limits: LegendsLimits,
): LegendsListPage {
  assertLimits(limits);
  if (!(LEGENDS_KINDS as readonly string[]).includes(kind)) {
    throw new LegendsError(LEGENDS_KIND_INVALID, `Unknown legends kind: ${String(kind)}`);
  }
  const kindIndex = index.kinds[kind];
  const totalEntries = kindIndex.entries.length;
  const totalPages = Math.ceil(totalEntries / limits.pageSize);
  if (!Number.isInteger(page) || page < 0 || page >= totalPages) {
    throw new LegendsError(
      LEGENDS_PAGE_OUT_OF_RANGE,
      `page ${String(page)} is outside 0..${String(totalPages - 1)}`,
    );
  }
  const start = page * limits.pageSize;
  return deepFreeze({
    kind,
    page,
    pageSize: limits.pageSize,
    totalEntries,
    totalPages,
    truncated: kindIndex.truncated,
    entries: kindIndex.entries.slice(start, start + limits.pageSize),
  });
}

export function legendsEntry(
  index: LegendsIndex,
  entryId: string,
  limits: LegendsLimits,
): LegendsEntryDetail {
  assertLimits(limits);
  let entry: LegendsEntry | undefined;
  for (const kind of LEGENDS_KINDS) {
    entry = index.kinds[kind].entries.find((candidate) => candidate.entryId === entryId);
    if (entry !== undefined) break;
  }
  if (entry === undefined) {
    throw new LegendsError(LEGENDS_ENTRY_NOT_FOUND, `Unknown legends entry: ${entryId}`);
  }
  const eventIds = Object.hasOwn(index.timelineEventIds, entryId)
    ? index.timelineEventIds[entryId]!
    : [];
  const eventsById = new Map(index.events.map((event) => [event.eventId, event]));
  const eventRefs: LegendsEventRef[] = eventIds
    .slice(0, limits.maxTimeline)
    .map((eventId) => {
      const event = eventsById.get(eventId);
      if (event === undefined) throw new Error(`Legends index is missing event ${eventId}`);
      return {
        entryId: event.entryId,
        monthIndex: event.monthIndex,
        typeKey: event.typeKey,
        sequence: event.sequence,
      };
    });
  return deepFreeze({
    entry,
    eventRefs,
    truncated: eventIds.length > limits.maxTimeline,
    historyGap: index.historyGap,
  });
}
