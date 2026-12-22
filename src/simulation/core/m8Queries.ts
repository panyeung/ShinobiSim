/**
 * M8 read-only queries (design §7, §9.2).
 *
 * The six frozen M7 `list_*` producers stay exactly as implemented in
 * `m7Queries.ts`; this module only re-exposes them for `M8WorldState` and
 * re-exports their row types, so the M8 query surface is the same six M7
 * shapes plus the three Legends Mode producers (`legends_overview`,
 * `legends_list { kind, page }`, `legends_entry { entryId }`).
 *
 * Every Legends producer projects the validated M8 state/history/content into
 * the pure read-only shapes of `history/types.ts` and delegates all Legends
 * logic (entry building, caps, ordering, pagination, history gap) to
 * `history/legends.ts`. Nothing here mutates state, emits events or touches
 * storage.
 */
import { deepFreeze } from './freeze';
import { compareStableIds } from './ids';
import { m5Content } from './m5Content';
import { M5_PROVINCE_IDS } from './m5Types';
import { m6Content } from './m6Content';
import {
  listArtifacts as m7ListArtifacts,
  listBreakthroughs as m7ListBreakthroughs,
  listCreatures as m7ListCreatures,
  listPacts as m7ListPacts,
  listRealms as m7ListRealms,
  listRuins as m7ListRuins,
} from './m7Queries';
import type {
  M7ArtifactQueryRow,
  M7BreakthroughQueryResult,
  M7CreatureQueryRow,
  M7PactQueryRow,
  M7RealmQueryRow,
  M7RuinQueryRow,
} from './m7Queries';
import type { M7WorldState } from './m7Types';
import { findContentRegistry } from './registry';
import {
  M8_LEGENDS_EVENT_TYPES,
  M8_LEGENDS_KEY_PREFIX,
  M8_LEGENDS_MAX_ENTRIES_PER_KIND,
  M8_LEGENDS_MAX_TIMELINE,
  M8_LEGENDS_PAGE_SIZE,
  type M8ArchiveEvent,
  type M8WorldState,
} from './m8Types';
import {
  buildLegendsIndex,
  legendsEntry,
  legendsList,
  legendsOverview,
} from '../history/legends';
import {
  LEGENDS_KINDS,
  LEGENDS_KIND_INVALID,
  LegendsError,
  type LegendsArtifactView,
  type LegendsCharacterView,
  type LegendsClanView,
  type LegendsContentProjection,
  type LegendsEntityRefView,
  type LegendsEntryDetail,
  type LegendsEventView,
  type LegendsHistoryInput,
  type LegendsIndex,
  type LegendsKnowledgeView,
  type LegendsLimits,
  type LegendsListPage,
  type LegendsOverview,
  type LegendsRealmView,
  type LegendsSettlementView,
  type LegendsStateProjection,
  type LegendsKind,
} from '../history/types';

// ---------------------------------------------------------------------------
// Frozen M7 list_* producers, re-exposed over M8WorldState
// ---------------------------------------------------------------------------

export type {
  M7ArtifactQueryRow,
  M7BreakthroughQueryResult,
  M7BreakthroughQueryRow,
  M7CreatureQueryRow,
  M7PactQueryRow,
  M7RealmQueryRow,
  M7RuinQueryRow,
} from './m7Queries';

/** M7 `listRuins` unchanged; reads only the supernatural slice and content. */
export function listRuins(state: M8WorldState): readonly M7RuinQueryRow[] {
  return m7ListRuins(state as unknown as M7WorldState);
}

/** M7 `listArtifacts` unchanged; reads only the supernatural slice and content. */
export function listArtifacts(state: M8WorldState): readonly M7ArtifactQueryRow[] {
  return m7ListArtifacts(state as unknown as M7WorldState);
}

/** M7 `listCreatures` unchanged; reads only the supernatural slice and content. */
export function listCreatures(state: M8WorldState): readonly M7CreatureQueryRow[] {
  return m7ListCreatures(state as unknown as M7WorldState);
}

/** M7 `listPacts` unchanged; reads only the supernatural slice and content. */
export function listPacts(state: M8WorldState): readonly M7PactQueryRow[] {
  return m7ListPacts(state as unknown as M7WorldState);
}

/** M7 `listRealms` unchanged; reads only the supernatural slice and content. */
export function listRealms(state: M8WorldState): readonly M7RealmQueryRow[] {
  return m7ListRealms(state as unknown as M7WorldState);
}

/** M7 `listBreakthroughs` unchanged; reads only the supernatural slice and content. */
export function listBreakthroughs(state: M8WorldState): M7BreakthroughQueryResult {
  return m7ListBreakthroughs(state as unknown as M7WorldState);
}

// ---------------------------------------------------------------------------
// Legends Mode query inputs / outputs
// ---------------------------------------------------------------------------

/** Verified archive window supplied by the caller (store record / import). */
export interface M8LegendsHistoryInput {
  readonly events: readonly M8ArchiveEvent[];
  readonly archiveFloorSequence: number;
  readonly legacyEventsUnavailable: number;
  readonly headSequence: number;
}

/** `legends_overview` result: the C4 overview plus the world headline fields. */
export interface M8LegendsOverviewResult extends LegendsOverview {
  readonly seed: string;
  readonly monthIndex: number;
}

export interface M8LegendsListRequest {
  readonly kind: string;
  readonly page: number;
}

const PROVINCE_TITLE_KEY_PREFIX = `${M8_LEGENDS_KEY_PREFIX}place.province.`;
const KNOWLEDGE_TITLE_KEY_PREFIX = 'knowledge.m6.';

function m8LegendsLimits(): LegendsLimits {
  return {
    maxEntriesPerKind: M8_LEGENDS_MAX_ENTRIES_PER_KIND,
    pageSize: M8_LEGENDS_PAGE_SIZE,
    maxTimeline: M8_LEGENDS_MAX_TIMELINE,
  };
}

function legendsRef(ref: { readonly kind: string; readonly id: string | null }): LegendsEntityRefView | null {
  if (ref.kind === 'none' || ref.id === null) return null;
  return { kind: ref.kind, id: ref.id };
}

function projectCharacter(
  character: M8WorldState['characters'][number],
  activeClanId: string | null,
  locationId: string | null,
): LegendsCharacterView {
  return {
    characterId: character.characterId,
    status: character.status,
    birthMonthIndex: character.birthMonthIndex,
    deathMonthIndex: character.deathMonthIndex,
    clanId: activeClanId,
    locationId,
  };
}

function projectState(state: M8WorldState): LegendsStateProjection {
  const activeClanByCharacter = new Map<string, string>();
  const membersByClan = new Map<string, string[]>();
  for (const membership of state.politics.clanMemberships) {
    if (membership.status !== 'active') continue;
    if (!activeClanByCharacter.has(membership.characterId)) {
      activeClanByCharacter.set(membership.characterId, membership.clanId);
    }
    const members = membersByClan.get(membership.clanId);
    if (members === undefined) membersByClan.set(membership.clanId, [membership.characterId]);
    else members.push(membership.characterId);
  }
  // A visitor inside a realm occupies the realm's private location id; the
  // place entry is keyed by realmId, so fold the location back onto it.
  const placeIdByRealmLocation = new Map(
    state.supernatural.realms.map((realm) => [realm.realmLocationId, realm.realmId]),
  );
  const locationPlaceId = (character: M8WorldState['characters'][number]): string => (
    placeIdByRealmLocation.get(character.locationId) ?? character.locationId
  );

  const characters: LegendsCharacterView[] = state.characters.map((character) => projectCharacter(
    character,
    activeClanByCharacter.get(character.characterId) ?? null,
    character.locationId.length === 0 ? null : locationPlaceId(character),
  ));
  const clans: LegendsClanView[] = state.politics.clans.map((clan) => ({
    clanId: clan.clanId,
    leaderCharacterId: clan.leaderCharacterId,
    memberCharacterIds: [...(membersByClan.get(clan.clanId) ?? [])].sort(compareStableIds),
  }));
  const settlements: LegendsSettlementView[] = state.economy.settlements.map((settlement) => ({
    settlementId: settlement.settlementId,
    provinceId: settlement.provinceId,
  }));
  const realms: LegendsRealmView[] = state.supernatural.realms.map((realm) => ({
    realmId: realm.realmId,
    status: realm.status,
    visitorCharacterId: realm.visitorCharacterId,
    enteredMonthIndex: realm.enteredMonthIndex,
  }));
  const knowledge: LegendsKnowledgeView[] = state.civics.knowledge.map((entry) => ({
    knowledgeId: entry.knowledgeId,
    status: entry.status,
    inventedMonthIndex: entry.inventedMonthIndex,
    inventorId: entry.inventorId,
    carrierIds: [...entry.carrierIds],
  }));
  const artifacts: LegendsArtifactView[] = state.supernatural.artifacts.map((artifact) => ({
    artifactId: artifact.artifactId,
    status: artifact.status,
    holder: legendsRef(artifact.holder),
    provenance: artifact.provenance.map((entry) => ({
      monthIndex: entry.monthIndex,
      fromRef: legendsRef(entry.fromRef),
      toRef: legendsRef(entry.toRef),
    })),
  }));

  return { characters, clans, settlements, realms, knowledge, artifacts };
}

function projectParticipant(raw: unknown): LegendsEntityRefView | null {
  if (typeof raw === 'string') return { kind: 'character', id: raw };
  if (raw !== null && typeof raw === 'object') {
    const ref = raw as { readonly kind?: unknown; readonly id?: unknown };
    if (typeof ref.kind === 'string' && typeof ref.id === 'string') return { kind: ref.kind, id: ref.id };
  }
  return null;
}

function projectHistory(history: M8LegendsHistoryInput): LegendsHistoryInput {
  const events: LegendsEventView[] = history.events.map((rawEvent) => {
    const event = rawEvent as unknown as {
      readonly id: string;
      readonly type: string;
      readonly monthIndex: number;
      readonly sequence: number;
      readonly participants?: readonly unknown[];
    };
    const participants: LegendsEntityRefView[] = [];
    for (const raw of event.participants ?? []) {
      const ref = projectParticipant(raw);
      if (ref !== null) participants.push(ref);
    }
    return {
      eventId: event.id,
      type: event.type,
      monthIndex: event.monthIndex,
      sequence: event.sequence,
      participants,
    };
  });
  return {
    events,
    archiveFloorSequence: history.archiveFloorSequence,
    legacyEventsUnavailable: history.legacyEventsUnavailable,
    headSequence: history.headSequence,
  };
}

function projectContent(state: M8WorldState): LegendsContentProjection {
  const registry = findContentRegistry(state.content.hash);
  if (registry === undefined) throw new Error(`Unknown M8 content hash: ${state.content.hash}`);
  const m5 = m5Content(registry);
  const m6 = m6Content(registry);

  const templateDisplayKeys = new Map(
    m5.characterTemplates().map((template) => [template.templateId, template.displayNameKey]),
  );
  const person: Record<string, string> = {};
  for (const character of state.characters) {
    const titleKey = templateDisplayKeys.get(character.templateId);
    if (titleKey !== undefined) person[character.characterId] = titleKey;
  }

  const clanDisplayKeys = new Map(
    m5.clans().flatMap((clan) => (clan.displayNameKey === null ? [] : [[clan.clanId, clan.displayNameKey] as const])),
  );
  const family: Record<string, string> = {};
  for (const clan of state.politics.clans) {
    const titleKey = clanDisplayKeys.get(clan.clanId);
    if (titleKey !== undefined) family[clan.clanId] = titleKey;
  }

  const technique: Record<string, string> = {};
  for (const entry of state.civics.knowledge) {
    technique[entry.knowledgeId] = `${KNOWLEDGE_TITLE_KEY_PREFIX}${m6.knowledgeEntry(entry.knowledgeId).name}`;
  }

  return {
    provinces: M5_PROVINCE_IDS.map((provinceId) => ({
      provinceId,
      titleKey: `${PROVINCE_TITLE_KEY_PREFIX}${provinceId}`,
    })),
    legendsEventTypes: M8_LEGENDS_EVENT_TYPES,
    titleKeys: { person, family, technique },
  };
}

// ---------------------------------------------------------------------------
// Legends Mode query producers (design §7, §9.2)
// ---------------------------------------------------------------------------

/**
 * Builds the C4 readonly Legends index for the loaded state and verified
 * archive. Pure: no clock, no events, no storage writes.
 */
export function buildM8LegendsIndex(state: M8WorldState, history: M8LegendsHistoryInput): LegendsIndex {
  return buildLegendsIndex(
    projectState(state),
    projectHistory(history),
    projectContent(state),
    m8LegendsLimits(),
  );
}

/** `legends_overview`: per-kind counts/truncation, history gap and headline fields. */
export function legendsOverviewQuery(state: M8WorldState, history: M8LegendsHistoryInput): M8LegendsOverviewResult {
  const overview = legendsOverview(buildM8LegendsIndex(state, history));
  return deepFreeze({
    seed: state.seed,
    monthIndex: state.clock.monthIndex,
    ...overview,
  });
}

/**
 * `legends_list { kind, page }`: one 50-entry page of a kind. An empty kind
 * (C4 `totalPages === 0`) returns the empty page for any non-negative integer
 * page instead of raising `LEGENDS_PAGE_OUT_OF_RANGE`; a page outside
 * `0..totalPages-1` of a non-empty kind still raises it.
 */
export function legendsListQuery(
  state: M8WorldState,
  history: M8LegendsHistoryInput,
  request: M8LegendsListRequest,
): LegendsListPage {
  const limits = m8LegendsLimits();
  if (!(LEGENDS_KINDS as readonly string[]).includes(request.kind)) {
    throw new LegendsError(LEGENDS_KIND_INVALID, `Unknown legends kind: ${String(request.kind)}`);
  }
  const kind = request.kind as LegendsKind;
  const index = buildM8LegendsIndex(state, history);
  if (index.kinds[kind].entries.length === 0 && Number.isInteger(request.page) && request.page >= 0) {
    return deepFreeze({
      kind,
      page: request.page,
      pageSize: limits.pageSize,
      totalEntries: 0,
      totalPages: 0,
      truncated: index.kinds[kind].truncated,
      entries: [],
    });
  }
  return legendsList(index, kind, request.page, limits);
}

/** `legends_entry { entryId }`: entry detail with its ordered timeline (≤200). */
export function legendsEntryQuery(
  state: M8WorldState,
  history: M8LegendsHistoryInput,
  entryId: string,
): LegendsEntryDetail {
  return legendsEntry(buildM8LegendsIndex(state, history), entryId, m8LegendsLimits());
}
