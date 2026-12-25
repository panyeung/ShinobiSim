/**
 * M9 read-only queries (design §8.2, M9-T-24).
 *
 * The six frozen M7 `list_*` producers are re-exposed over `M9WorldState`
 * through the frozen `m8Queries.ts` wrappers without changing either module.
 * The three Legends Mode producers mirror the `m8Queries.ts` projection shape
 * but inject the M9 constants (`M9_LEGENDS_EVENT_TYPES` includes `rule_fired`,
 * `M9_LEGENDS_KEY_PREFIX`, M9 limits) into the frozen `history/legends.ts`
 * generators — M8 code is untouched and keeps its own event table.
 *
 * Two M9-only queries are pure payload-free projections of state + pinned
 * content: `rules_overview` and `character_rules { characterId }`. Nothing
 * here mutates state, emits events or touches storage.
 */
import { deepFreeze } from './freeze';
import { compareStableIds } from './ids';
import { m5Content } from './m5Content';
import { M5_PROVINCE_IDS } from './m5Types';
import { m6Content } from './m6Content';
import {
  listArtifacts as m8ListArtifacts,
  listBreakthroughs as m8ListBreakthroughs,
  listCreatures as m8ListCreatures,
  listPacts as m8ListPacts,
  listRealms as m8ListRealms,
  listRuins as m8ListRuins,
} from './m8Queries';
import type {
  M7ArtifactQueryRow,
  M7BreakthroughQueryResult,
  M7CreatureQueryRow,
  M7PactQueryRow,
  M7RealmQueryRow,
  M7RuinQueryRow,
} from './m7Queries';
import type { M8WorldState } from './m8Types';
import { findContentRegistry, type ContentRegistry } from './registry';
import { M9_FROZEN_BASE_PACK_IDS, M9_STANDARD_SCENARIO_ID } from './m9Content';
import {
  M9_CONTENT_PACK_ID,
  M9_LEGENDS_EVENT_TYPES,
  M9_LEGENDS_KEY_PREFIX,
  M9_LEGENDS_MAX_ENTRIES_PER_KIND,
  M9_LEGENDS_MAX_TIMELINE,
  M9_LEGENDS_PAGE_SIZE,
  type M9ArchiveEvent,
  type M9WorldState,
} from './m9Types';
import {
  m9MeterDefinitionSchema,
  m9RuleDefinitionSchema,
  m9ScenarioDefinitionSchema,
  m9TraitDefinitionSchema,
  type M9MeterDefinition,
  type M9RuleDefinition,
  type M9ScenarioDefinition,
} from '../rules/types';
import {
  buildLegendsIndex,
  legendsEntry,
  legendsList,
  legendsOverview,
} from '../history/legends';
import {
  LEGENDS_HISTORY_GAP_MESSAGE_KEY,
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
  type LegendsHistoryGap,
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
// Frozen M7 list_* producers, re-exposed over M9WorldState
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
export function listRuins(state: M9WorldState): readonly M7RuinQueryRow[] {
  return m8ListRuins(state as unknown as M8WorldState);
}

/** M7 `listArtifacts` unchanged; reads only the supernatural slice and content. */
export function listArtifacts(state: M9WorldState): readonly M7ArtifactQueryRow[] {
  return m8ListArtifacts(state as unknown as M8WorldState);
}

/** M7 `listCreatures` unchanged; reads only the supernatural slice and content. */
export function listCreatures(state: M9WorldState): readonly M7CreatureQueryRow[] {
  return m8ListCreatures(state as unknown as M8WorldState);
}

/** M7 `listPacts` unchanged; reads only the supernatural slice and content. */
export function listPacts(state: M9WorldState): readonly M7PactQueryRow[] {
  return m8ListPacts(state as unknown as M8WorldState);
}

/** M7 `listRealms` unchanged; reads only the supernatural slice and content. */
export function listRealms(state: M9WorldState): readonly M7RealmQueryRow[] {
  return m8ListRealms(state as unknown as M8WorldState);
}

/** M7 `listBreakthroughs` unchanged; reads only the supernatural slice and content. */
export function listBreakthroughs(state: M9WorldState): M7BreakthroughQueryResult {
  return m8ListBreakthroughs(state as unknown as M8WorldState);
}

// ---------------------------------------------------------------------------
// Legends Mode query inputs / outputs (M9 constants over frozen legends.ts)
// ---------------------------------------------------------------------------

/** Verified archive window supplied by the caller (store record / import). */
export interface M9LegendsHistoryInput {
  readonly events: readonly M9ArchiveEvent[];
  readonly archiveFloorSequence: number;
  readonly legacyEventsUnavailable: number;
  readonly headSequence: number;
}

/** `legends_overview` result: the C4 overview plus the world headline fields. */
export interface M9LegendsOverviewResult extends LegendsOverview {
  readonly seed: string;
  readonly monthIndex: number;
}

export interface M9LegendsListRequest {
  readonly kind: string;
  readonly page: number;
}

const PROVINCE_TITLE_KEY_PREFIX = `${M9_LEGENDS_KEY_PREFIX}place.province.`;
const KNOWLEDGE_TITLE_KEY_PREFIX = 'knowledge.m6.';

function m9LegendsLimits(): LegendsLimits {
  return {
    maxEntriesPerKind: M9_LEGENDS_MAX_ENTRIES_PER_KIND,
    pageSize: M9_LEGENDS_PAGE_SIZE,
    maxTimeline: M9_LEGENDS_MAX_TIMELINE,
  };
}

function legendsRef(ref: { readonly kind: string; readonly id: string | null }): LegendsEntityRefView | null {
  if (ref.kind === 'none' || ref.id === null) return null;
  return { kind: ref.kind, id: ref.id };
}

function projectCharacter(
  character: M9WorldState['characters'][number],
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

function projectState(state: M9WorldState): LegendsStateProjection {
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
  const locationPlaceId = (character: M9WorldState['characters'][number]): string => (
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

function projectHistory(history: M9LegendsHistoryInput): LegendsHistoryInput {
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

function projectContent(state: M9WorldState): LegendsContentProjection {
  const registry = findContentRegistry(state.content.hash);
  if (registry === undefined) throw new Error(`Unknown M9 content hash: ${state.content.hash}`);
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
    legendsEventTypes: M9_LEGENDS_EVENT_TYPES,
    titleKeys: { person, family, technique },
  };
}

// ---------------------------------------------------------------------------
// Legends Mode query producers (design §8.2)
// ---------------------------------------------------------------------------

/**
 * Builds the read-only Legends index for the loaded M9 state and verified
 * archive using the M9 constant tables. Pure: no clock, no events, no storage.
 */
export function buildM9LegendsIndex(state: M9WorldState, history: M9LegendsHistoryInput): LegendsIndex {
  return buildLegendsIndex(
    projectState(state),
    projectHistory(history),
    projectContent(state),
    m9LegendsLimits(),
  );
}

/** `legends_overview`: per-kind counts/truncation, history gap and headline fields. */
export function legendsOverviewQuery(state: M9WorldState, history: M9LegendsHistoryInput): M9LegendsOverviewResult {
  const overview = legendsOverview(buildM9LegendsIndex(state, history));
  return deepFreeze({
    seed: state.seed,
    monthIndex: state.clock.monthIndex,
    ...overview,
  });
}

/**
 * `legends_list { kind, page }`: one 50-entry page of a kind. An empty kind
 * returns the empty page for any non-negative integer page instead of raising
 * `LEGENDS_PAGE_OUT_OF_RANGE`; a page outside a non-empty kind still raises it.
 */
export function legendsListQuery(
  state: M9WorldState,
  history: M9LegendsHistoryInput,
  request: M9LegendsListRequest,
): LegendsListPage {
  const limits = m9LegendsLimits();
  if (!(LEGENDS_KINDS as readonly string[]).includes(request.kind)) {
    throw new LegendsError(LEGENDS_KIND_INVALID, `Unknown legends kind: ${String(request.kind)}`);
  }
  const kind = request.kind as LegendsKind;
  const index = buildM9LegendsIndex(state, history);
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
  state: M9WorldState,
  history: M9LegendsHistoryInput,
  entryId: string,
): LegendsEntryDetail {
  return legendsEntry(buildM9LegendsIndex(state, history), entryId, m9LegendsLimits());
}

// ---------------------------------------------------------------------------
// M9-only read-only rule queries (design §8.2)
// ---------------------------------------------------------------------------

export interface M9RuleFireCountRow {
  readonly ruleId: string;
  readonly labelKey: string;
  readonly fires: number;
  readonly maxFiresPerWorld: number;
}

export interface M9RulesOverview {
  readonly scenarioId: string;
  readonly scenarioLabelKey: string;
  readonly baseRules: 'include' | 'exclude';
  readonly modClosure: readonly string[];
  readonly ruleCount: number;
  readonly traitDefinitionCount: number;
  readonly meterDefinitionCount: number;
  readonly firesThisMonth: number;
  readonly fireCounts: readonly M9RuleFireCountRow[];
  readonly activeTraits: readonly string[];
  readonly historyGap: LegendsHistoryGap | null;
}

export interface M9CharacterTraitRuleRow {
  readonly traitId: string;
  readonly labelKey: string;
}

export interface M9CharacterMeterRuleRow {
  readonly meterId: string;
  readonly labelKey: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly initial: number;
}

export type M9CharacterRulesResult =
  | {
    readonly traits: readonly M9CharacterTraitRuleRow[];
    readonly meters: readonly M9CharacterMeterRuleRow[];
  }
  | { readonly error: 'CHARACTER_NOT_FOUND'; readonly characterId: string };

interface M9PinnedRulesContent {
  readonly scenarioId: string;
  readonly scenario: M9ScenarioDefinition;
  readonly rules: readonly { readonly id: string; readonly data: M9RuleDefinition }[];
  readonly traits: readonly { readonly id: string; readonly labelKey: string }[];
  readonly meters: readonly { readonly id: string; readonly data: M9MeterDefinition }[];
}

const FROZEN_BASE_NAMESPACES: readonly string[] = [...M9_FROZEN_BASE_PACK_IDS, M9_CONTENT_PACK_ID];

function namespaceOf(definitionId: string): string {
  return definitionId.slice(0, definitionId.indexOf(':'));
}

function isActiveDefinition(definitionId: string, baseRules: 'include' | 'exclude'): boolean {
  if (baseRules === 'include') return true;
  return !FROZEN_BASE_NAMESPACES.includes(namespaceOf(definitionId));
}

function scenarioOfState(state: M9WorldState, registry: ContentRegistry): {
  readonly scenarioId: string;
  readonly scenario: M9ScenarioDefinition;
} {
  const match = /^scenario:([a-z][a-z0-9-]*)\/([a-z][a-z0-9._-]*)$/u.exec(state.origin);
  const scenarioId = match === null ? M9_STANDARD_SCENARIO_ID : `${match[1]!}:${match[2]!}`;
  const definition = registry.get(scenarioId);
  if (definition === undefined || definition.kind !== 'm9_scenario') {
    throw new Error(`Pinned M9 content has no m9_scenario definition ${scenarioId}`);
  }
  const parsed = m9ScenarioDefinitionSchema.safeParse(definition.data);
  if (!parsed.success) throw new Error(`Pinned M9 scenario definition ${scenarioId} is invalid`);
  return { scenarioId, scenario: parsed.data };
}

function readPinnedRulesContent(
  state: M9WorldState,
  registry: ContentRegistry,
): M9PinnedRulesContent {
  const { scenarioId, scenario } = scenarioOfState(state, registry);
  const rules: { id: string; data: M9RuleDefinition }[] = [];
  const traits: { id: string; labelKey: string }[] = [];
  const meters: { id: string; data: M9MeterDefinition }[] = [];
  for (const definition of registry.definitions()) {
    if (!isActiveDefinition(definition.id, scenario.baseRules)) continue;
    if (definition.kind === 'm9_rule') {
      const parsed = m9RuleDefinitionSchema.safeParse(definition.data);
      if (!parsed.success) throw new Error(`Pinned m9_rule definition ${definition.id} is invalid`);
      rules.push({ id: definition.id, data: parsed.data });
    } else if (definition.kind === 'm9_trait') {
      const parsed = m9TraitDefinitionSchema.safeParse(definition.data);
      if (!parsed.success) throw new Error(`Pinned m9_trait definition ${definition.id} is invalid`);
      traits.push({ id: definition.id, labelKey: parsed.data.labelKey });
    } else if (definition.kind === 'm9_meter') {
      const parsed = m9MeterDefinitionSchema.safeParse(definition.data);
      if (!parsed.success) throw new Error(`Pinned m9_meter definition ${definition.id} is invalid`);
      meters.push({ id: definition.id, data: parsed.data });
    }
  }
  return { scenarioId, scenario, rules, traits, meters };
}

/**
 * `rules_overview`: pure read-only, payload-free projection of the state and
 * pinned content (design §8.2). `fireCounts` covers every active rule sorted
 * ascending by `ruleId`; `firesThisMonth` counts the retained `rule_fired`
 * events of the current month; `activeTraits` is the sorted unique union of
 * traits currently recorded in the `rules` slice; `historyGap` mirrors the
 * Legends disclosure over the world's archive window.
 */
export function rulesOverviewQuery(state: M9WorldState): M9RulesOverview {
  const registry = findContentRegistry(state.content.hash);
  if (registry === undefined) throw new Error(`Unknown M9 content hash: ${state.content.hash}`);
  const { scenarioId, scenario, rules, traits, meters } = readPinnedRulesContent(state, registry);
  const modClosure = state.content.packs
    .map((pack) => pack.id)
    .filter((id) => !FROZEN_BASE_NAMESPACES.includes(id))
    .sort(compareStableIds);
  const fireCounts: M9RuleFireCountRow[] = [...rules]
    .sort((left, right) => compareStableIds(left.id, right.id))
    .map(({ id, data }) => ({
      ruleId: id,
      labelKey: data.labelKey,
      fires: Object.hasOwn(state.rules.ruleFireCounts, id) ? state.rules.ruleFireCounts[id]! : 0,
      maxFiresPerWorld: data.maxFiresPerWorld,
    }));
  const firesThisMonth = state.events.filter((event) =>
    event.type === 'rule_fired' && event.monthIndex === state.clock.monthIndex).length;
  const activeTraitIds = new Set<string>();
  for (const traitIds of Object.values(state.rules.traitIdsByCharacterId)) {
    for (const traitId of traitIds) activeTraitIds.add(traitId);
  }
  const activeTraits = [...activeTraitIds].sort(compareStableIds);
  const historyGap: LegendsHistoryGap | null = state.archiveFloorSequence > 1
    || state.legacyEventsUnavailable > 0
    ? {
      floorSequence: state.archiveFloorSequence,
      legacyEventsUnavailable: state.legacyEventsUnavailable,
      messageKey: LEGENDS_HISTORY_GAP_MESSAGE_KEY,
    }
    : null;
  return deepFreeze({
    scenarioId,
    scenarioLabelKey: scenario.labelKey,
    baseRules: scenario.baseRules,
    modClosure,
    ruleCount: rules.length,
    traitDefinitionCount: traits.length,
    meterDefinitionCount: meters.length,
    firesThisMonth,
    fireCounts,
    activeTraits,
    historyGap,
  });
}

/**
 * `character_rules { characterId }`: the character's held traits and the
 * effective value/min/max/initial of every active meter definition (lazy
 * meters read the definition `initial`), each sorted ascending by id.
 * Unknown characters return the frozen M5 inspector convention
 * `{ error: 'CHARACTER_NOT_FOUND', characterId }` instead of throwing.
 */
export function characterRulesQuery(
  state: M9WorldState,
  characterId: string,
): M9CharacterRulesResult {
  if (!state.characters.some((character) => character.characterId === characterId)) {
    return deepFreeze({ error: 'CHARACTER_NOT_FOUND' as const, characterId });
  }
  const registry = findContentRegistry(state.content.hash);
  if (registry === undefined) throw new Error(`Unknown M9 content hash: ${state.content.hash}`);
  const { traits, meters } = readPinnedRulesContent(state, registry);
  const traitLabelById = new Map(traits.map((trait) => [trait.id, trait.labelKey]));
  const heldTraitIds = [...(state.rules.traitIdsByCharacterId[characterId] ?? [])].sort(compareStableIds);
  const traitRows: M9CharacterTraitRuleRow[] = heldTraitIds.map((traitId) => {
    const labelKey = traitLabelById.get(traitId);
    if (labelKey === undefined) throw new Error(`Pinned m9_trait definition ${traitId} is missing`);
    return { traitId, labelKey };
  });
  const storedMeters = state.rules.metersByCharacterId[characterId] ?? {};
  const meterRows: M9CharacterMeterRuleRow[] = [...meters]
    .sort((left, right) => compareStableIds(left.id, right.id))
    .map(({ id, data }) => ({
      meterId: id,
      labelKey: data.labelKey,
      value: Object.hasOwn(storedMeters, id) ? storedMeters[id]! : data.initial,
      min: data.min,
      max: data.max,
      initial: data.initial,
    }));
  return deepFreeze({ traits: traitRows, meters: meterRows });
}
