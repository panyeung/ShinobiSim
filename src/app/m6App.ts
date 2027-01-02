import type { M5ArchiveEvent } from '../simulation/core/m5Types';
import { m5DescribeEvent, m5EventTypeLabel } from './m5App';
import { M6_ENGINE_VERSION, M6_EVENT_TYPES } from '../simulation/core/m6Types';
import {
  M6_ADULT_AGE_MONTHS,
  M6_FOUNDING_COST_CURRENCY,
  M6_FOUNDING_COST_FOOD,
  M6_FOUNDING_MIGRANTS,
  M6_FOUNDING_PARENT_MIN_POPULATION,
  M6_FOUNDING_PARENT_MIN_POPULATION_AFTER,
  M6_MAX_INSTITUTIONS,
  M6_MAX_RESEARCH_PROJECTS,
  M6_MAX_SETTLEMENTS,
  M6_MAX_SETTLEMENTS_PER_PROVINCE,
  M6_MAX_WARS,
  M6_MAX_VILLAGES,
  M6_RESOURCE_IDS,
  type M6WorldState,
} from '../simulation/core/m6Types';
import { m6CommandSchema } from '../simulation/core/m6Commands';
import { createM6ContentRegistry, m6Content, type M6BlueprintRecord, type M6KnowledgeRecord } from '../simulation/core/m6Content';
import type {
  M6InstitutionQueryRow,
  M6KnowledgeQueryRow,
  M6NationQueryRow,
  M6ResearchQueryRow,
  M6SettlementCivicsQueryRow,
  M6WarQueryRow,
} from '../simulation/core/m6Queries';
import type { M6CommandResult } from '../simulation/core/m6Engine';
import type { M6SaveOutcome, M6WorldListItem } from '../persistence/m6Store';
import type {
  M6AdvanceCommand,
  M6AdvanceProgress,
  M6AdvanceResult,
  M6EngineQuery,
  M6EngineQueryResult,
  M6NonAdvanceCommand,
} from '../workers/m6Protocol';
import { M5_PROVINCE_IDS } from '../simulation/core/m5Types';
import { MAX_GOALS_PER_CHARACTER } from '../simulation/core/types';
import { compareStableIds, deriveStableId } from '../simulation/core/ids';
import { officeScopedPermissions } from '../simulation/politics/authority';
import { rankPoliticsSuccessionHeirs, type PoliticsSuccessionTier } from '../simulation/politics/succession';
import { findRoute } from '../simulation/travel/pathfinding';
import {
  localizeM6BlueprintName,
  localizeM6CharacterTemplateName,
  localizeM6ClanId,
  localizeM6EventType,
  localizeM6InstitutionName,
  localizeM6KnowledgeName,
  localizeM6NationName,
  localizeM6ProjectName,
  localizeM6ProvinceId,
  localizeM6Rejection,
  localizeM6RoleSlot,
  localizeM6SettlementId,
  localizeM6Text,
  localizeM6WarName,
  type M6UiTextKey,
} from './m6Localization';

/* ------------------------------------------------------------------------- */
/* Client port and view data                                                 */
/* ------------------------------------------------------------------------- */

/** D59 structural widening: only the fields these helpers read. */
type M6ArchiveEventLike = {
  readonly type: string;
  readonly sequence: number;
  readonly monthIndex: number;
  readonly payload?: unknown;
};

type M6CharacterNameSource = {
  readonly characters: readonly {
    readonly characterId: string;
    readonly templateId: string;
  }[];
};

export interface M6ClientPort {
  create(seed: string, professionId?: string | null): Promise<M6WorldState>;
  load(worldId: string): Promise<M6WorldState>;
  listStored(): Promise<M6WorldListItem[]>;
  migrateStored(sourceWorldId: string): Promise<M6WorldState>;
  save(): Promise<M6SaveOutcome>;
  command(command: M6NonAdvanceCommand): Promise<M6CommandResult>;
  advance(
    command: M6AdvanceCommand,
    onProgress?: (progress: M6AdvanceProgress) => void,
  ): Promise<M6AdvanceResult>;
  cancel(commandId: string): Promise<boolean>;
  query(query: M6EngineQuery): Promise<M6EngineQueryResult>;
  exportPortable(worldId: string): Promise<string>;
  importPortable(text: string): Promise<M6WorldState>;
}

export interface M6ViewData {
  readonly state: M6WorldState;
  readonly nations: readonly M6NationQueryRow[];
  readonly settlements: readonly M6SettlementCivicsQueryRow[];
  readonly institutions: readonly M6InstitutionQueryRow[];
  readonly knowledge: readonly M6KnowledgeQueryRow[];
  readonly research: readonly M6ResearchQueryRow[];
  readonly wars: readonly M6WarQueryRow[];
}

/** The six read-only M6 queries are the only data source for the civics panels. */
export async function m6FetchViewData(client: M6ClientPort, state: M6WorldState): Promise<M6ViewData> {
  const nations = await client.query({ kind: 'list_nations' });
  if (nations.kind !== 'list_nations') throw new Error(localizeM6Text('m6.error.generic'));
  const settlements = await client.query({ kind: 'list_settlements_civics' });
  if (settlements.kind !== 'list_settlements_civics') throw new Error(localizeM6Text('m6.error.generic'));
  const institutions = await client.query({ kind: 'list_institutions' });
  if (institutions.kind !== 'list_institutions') throw new Error(localizeM6Text('m6.error.generic'));
  const knowledge = await client.query({ kind: 'list_knowledge' });
  if (knowledge.kind !== 'list_knowledge') throw new Error(localizeM6Text('m6.error.generic'));
  const research = await client.query({ kind: 'list_research' });
  if (research.kind !== 'list_research') throw new Error(localizeM6Text('m6.error.generic'));
  const wars = await client.query({ kind: 'list_wars' });
  if (wars.kind !== 'list_wars') throw new Error(localizeM6Text('m6.error.generic'));
  return {
    state,
    nations: nations.value,
    settlements: settlements.value,
    institutions: institutions.value,
    knowledge: knowledge.value,
    research: research.value,
    wars: wars.value,
  };
}

/* ------------------------------------------------------------------------- */
/* Content and geography constants                                           */
/* ------------------------------------------------------------------------- */

const M6_CONTENT_REGISTRY = createM6ContentRegistry();
const M6_PACK = m6Content(M6_CONTENT_REGISTRY);

const BLUEPRINTS_BY_ID: ReadonlyMap<string, M6BlueprintRecord> = new Map(
  M6_PACK.blueprints().map((record) => [record.blueprintId, record]),
);

function knowledgeRecord(knowledgeId: string): M6KnowledgeRecord | null {
  try {
    return M6_PACK.knowledgeEntry(knowledgeId);
  } catch {
    return null;
  }
}

function buildProvinceAdjacency(): Readonly<Record<string, readonly string[]>> {
  const adjacency = new Map<string, Set<string>>();
  for (const provinceId of M5_PROVINCE_IDS) adjacency.set(provinceId, new Set());
  for (const edge of M6_CONTENT_REGISTRY.m1Content()?.routeEdges ?? []) {
    if (!adjacency.has(edge.fromLocationId)) adjacency.set(edge.fromLocationId, new Set());
    if (!adjacency.has(edge.toLocationId)) adjacency.set(edge.toLocationId, new Set());
    adjacency.get(edge.fromLocationId)!.add(edge.toLocationId);
    adjacency.get(edge.toLocationId)!.add(edge.fromLocationId);
  }
  const result: Record<string, readonly string[]> = {};
  for (const [provinceId, neighbours] of adjacency) result[provinceId] = [...neighbours].sort(compareStableIds);
  return result;
}

const PROVINCE_ADJACENCY = buildProvinceAdjacency();
const PROVINCE_SET: ReadonlySet<string> = new Set(M5_PROVINCE_IDS);

// Travel feasibility mirrors the frozen start_free_travel resolver: it is derived
// from the pinned M1 content (locations, directed route edges, reach_location
// goal templates) rather than a second hand-written destination list.
const M1_TRAVEL_CONTENT = (() => {
  const content = M6_CONTENT_REGISTRY.m1Content();
  if (content === null) throw new Error(localizeM6Text('m6.error.generic'));
  return content;
})();
const TRAVEL_LOCATION_SET: ReadonlySet<string> = new Set(
  M1_TRAVEL_CONTENT.locations.map((location) => location.locationId),
);
const TRAVEL_GRAPH_NODE_SET: ReadonlySet<string> = new Set(
  M1_TRAVEL_CONTENT.routeEdges.flatMap((edge) => [edge.fromLocationId, edge.toLocationId]),
);
const TRAVEL_TEMPLATE_DESTINATION_SET: ReadonlySet<string> = new Set(
  M1_TRAVEL_CONTENT.goalTemplates.flatMap((template) =>
    template.kind === 'reach_location' ? template.targetLocationIds : []),
);

export function m6AdjacentProvinces(provinceId: string): readonly string[] {
  return PROVINCE_ADJACENCY[provinceId] ?? [];
}

export function m6BlueprintChoices(): readonly { readonly blueprintId: string; readonly food: number; readonly materials: number }[] {
  return M6_PACK.blueprints().map((record) => ({
    blueprintId: record.blueprintId,
    food: record.buildCost.food,
    materials: record.buildCost.materials,
  }));
}

export function m6BlueprintUpkeepText(blueprintId: string): string {
  const record = BLUEPRINTS_BY_ID.get(blueprintId);
  if (!record) return localizeM6Text('m6.blueprint.unknown');
  return localizeM6Text('m6.institutions.upkeep', {
    food: record.upkeep.food,
    materials: record.upkeep.materials,
  });
}

export const M6_ADVANCE_MONTH_OPTIONS = [1, 12, 60] as const;

export interface M6OptionSpec {
  readonly value: string;
  readonly label: string;
}

export const M6_TRAINING_SKILL_IDS = ['taijutsu', 'ninjutsu', 'genjutsu'] as const;
export type M6TrainingSkillId = (typeof M6_TRAINING_SKILL_IDS)[number];

const M6_TRAINING_SKILL_LABEL_KEYS: Readonly<Record<M6TrainingSkillId, M6UiTextKey>> = {
  taijutsu: 'm6.train.skill.taijutsu',
  ninjutsu: 'm6.train.skill.ninjutsu',
  genjutsu: 'm6.train.skill.genjutsu',
};

export function m6TravelDestinationOptions(): readonly M6OptionSpec[] {
  return M5_PROVINCE_IDS.map((provinceId) => ({
    value: provinceId,
    label: localizeM6ProvinceId(provinceId),
  }));
}

export function m6TrainingSkillOptions(): readonly M6OptionSpec[] {
  return M6_TRAINING_SKILL_IDS.map((skillId) => ({
    value: skillId,
    label: localizeM6Text(M6_TRAINING_SKILL_LABEL_KEYS[skillId]),
  }));
}

export function m6CommandId(worldId: string, revision: number, kind: string, sequence: number): string {
  return deriveStableId('cmd', `m6-ui|${worldId}|${revision}|${kind}|${sequence}`);
}

/* ------------------------------------------------------------------------- */
/* Availability                                                              */
/* ------------------------------------------------------------------------- */

export interface M6Availability {
  readonly enabled: boolean;
  readonly reason: string;
}

export interface M6ActionFlags {
  readonly busy: boolean;
  readonly advancing: boolean;
  readonly refreshing: boolean;
}

const IDLE_FLAGS: M6ActionFlags = { busy: false, advancing: false, refreshing: false };

function allowed(): M6Availability {
  return { enabled: true, reason: '' };
}

function blocked(key: M6UiTextKey, params?: Readonly<Record<string, string | number>>): M6Availability {
  return { enabled: false, reason: localizeM6Text(key, params) };
}

type M6CharacterRecord = M6WorldState['characters'][number];

function actorOf(view: M6ViewData): M6CharacterRecord | null {
  const characterId = view.state.politics.controlledCharacterId;
  if (characterId === null) return null;
  const character = view.state.characters.find((candidate) => candidate.characterId === characterId);
  return character !== undefined && character.status === 'living' ? character : null;
}

function commonGate(view: M6ViewData | null, flags: M6ActionFlags): M6Availability | null {
  if (flags.busy) return blocked('m6.reason.busy');
  if (flags.advancing) return blocked('m6.reason.busyAdvancing');
  if (flags.refreshing) return blocked('m6.reason.refreshing');
  if (view === null || actorOf(view) === null) return blocked('m6.reason.noActor');
  return null;
}

function resourceBalance(view: M6ViewData, settlementId: string, resourceId: string): number {
  const account = view.state.economy.accounts.find((entry) =>
    entry.kind === 'settlement' && entry.settlementId === settlementId && entry.resourceId === resourceId);
  return account?.balance ?? 0;
}

const RESOURCE_FOOD = M6_RESOURCE_IDS[0];
const RESOURCE_MATERIALS = M6_RESOURCE_IDS[1];
const RESOURCE_CURRENCY = M6_RESOURCE_IDS[2];

export function m6AdvanceAvailability(view: M6ViewData | null, flags: M6ActionFlags = IDLE_FLAGS): M6Availability {
  return commonGate(view, flags) ?? allowed();
}

export function m6TravelAvailability(
  view: M6ViewData | null,
  destinationProvinceId: string,
  flags: M6ActionFlags = IDLE_FLAGS,
): M6Availability {
  const gate = commonGate(view, flags);
  if (gate) return gate;
  const actor = actorOf(view!)!;
  if (actor.activeActivityId !== null) return blocked('m6.reason.actorBusy');
  if (!TRAVEL_LOCATION_SET.has(destinationProvinceId)) return blocked('m6.reason.invalidDestination');
  if (destinationProvinceId === actor.locationId) return blocked('m6.reason.alreadyAtDestination');
  if (!TRAVEL_GRAPH_NODE_SET.has(destinationProvinceId)) return blocked('m6.reason.locationNotAllowed');
  const route = findRoute(M1_TRAVEL_CONTENT.routeEdges, actor.locationId, destinationProvinceId);
  if (route.status === 'already_at_target') return blocked('m6.reason.alreadyAtDestination');
  if (route.status === 'unreachable') return blocked('m6.reason.noRoute');
  if (route.edgeIds.length === 0 || route.durationMonths <= 0) return blocked('m6.reason.noRoute');
  const reusableGoal = view!.state.goals.some((goal) =>
    goal.status === 'open'
    && goal.kind === 'reach_location'
    && goal.actorId === actor.characterId
    && goal.targetId === destinationProvinceId);
  if (!reusableGoal) {
    if (actor.goalIds.length >= MAX_GOALS_PER_CHARACTER) return blocked('m6.reason.goalCapacity');
    if (!TRAVEL_TEMPLATE_DESTINATION_SET.has(destinationProvinceId)) {
      return blocked('m6.reason.noTravelGoalTemplate');
    }
  }
  return allowed();
}

export function m6TrainingAvailability(
  view: M6ViewData | null,
  skillId: string,
  flags: M6ActionFlags = IDLE_FLAGS,
): M6Availability {
  const gate = commonGate(view, flags);
  if (gate) return gate;
  const actor = actorOf(view!)!;
  if (actor.activeActivityId !== null) return blocked('m6.reason.actorBusy');
  if (!(M6_TRAINING_SKILL_IDS as readonly string[]).includes(skillId)) return blocked('m6.reason.invalidSkill');
  const skills = actor.skills as unknown as Record<string, { readonly xp?: number } | undefined>;
  if (skills[skillId] === undefined) return blocked('m6.reason.noSkill');
  return allowed();
}

export function m6WorldActionAvailability(
  view: M6ViewData | null,
  flags: M6ActionFlags = IDLE_FLAGS,
): M6Availability {
  if (flags.busy) return blocked('m6.reason.busy');
  if (flags.advancing) return blocked('m6.reason.busyAdvancing');
  if (flags.refreshing) return blocked('m6.reason.refreshing');
  if (view === null) return blocked('m6.reason.noWorld');
  return allowed();
}

function hasSettlementPermission(state: M6WorldState, characterId: string, permission: string): boolean {
  for (const office of state.politics.offices) {
    if (office.holderId === characterId && permission === `account.spend:${office.settlementId}`) return true;
  }
  for (const delegation of state.politics.delegations) {
    if (delegation.delegateId !== characterId) continue;
    if (delegation.expiresMonthIndex !== null && delegation.expiresMonthIndex < state.clock.monthIndex) continue;
    if (!delegation.permissions.includes(permission)) continue;
    const office = state.politics.offices.find((candidate) => candidate.officeId === delegation.officeId);
    if (!office || office.holderId !== delegation.grantorId) continue;
    const grantor = state.characters.find((candidate) => candidate.characterId === delegation.grantorId);
    if (!grantor || grantor.status !== 'living') continue;
    return true;
  }
  return false;
}

export function m6FoundInstitutionAvailability(
  view: M6ViewData,
  settlementId: string,
  blueprintId: string,
  flags: M6ActionFlags = IDLE_FLAGS,
): M6Availability {
  const gate = commonGate(view, flags);
  if (gate) return gate;
  const actor = actorOf(view)!;
  const blueprint = BLUEPRINTS_BY_ID.get(blueprintId);
  if (!blueprint) return blocked('m6.reason.invalidBlueprint');
  const office = view.state.politics.offices.find((candidate) => candidate.settlementId === settlementId);
  if (!office || office.holderId !== actor.characterId) return blocked('m6.reason.officePermission');
  if (blueprint.requiredKnowledgeId !== null) {
    const required = view.knowledge.find((entry) => entry.knowledgeId === blueprint.requiredKnowledgeId);
    if (!required || required.status !== 'known') return blocked('m6.reason.blueprintLocked');
  }
  if (view.institutions.some((entry) => entry.settlementId === settlementId && entry.blueprintId === blueprintId)) {
    return blocked('m6.reason.institutionExists');
  }
  if (view.institutions.length >= M6_MAX_INSTITUTIONS) return blocked('m6.reason.institutionCap');
  if (resourceBalance(view, settlementId, RESOURCE_FOOD) < blueprint.buildCost.food
    || resourceBalance(view, settlementId, RESOURCE_MATERIALS) < blueprint.buildCost.materials) {
    return blocked('m6.reason.insufficientStock');
  }
  return allowed();
}

export function m6ActiveAcademies(view: M6ViewData): readonly M6InstitutionQueryRow[] {
  return view.institutions.filter((entry) =>
    entry.status === 'active' && entry.blueprintId === 'shinobi-m6:blueprint-academy');
}

export function m6ResearchableKnowledge(view: M6ViewData): readonly M6KnowledgeQueryRow[] {
  return view.knowledge.filter((entry) => {
    if (entry.status === 'known') return false;
    const record = knowledgeRecord(entry.knowledgeId);
    if (!record || record.researchPoints === null || record.materialsPerMonth === null) return false;
    return record.prerequisiteIds.every((prerequisiteId) =>
      view.knowledge.find((candidate) => candidate.knowledgeId === prerequisiteId)?.status === 'known');
  });
}

function skillXpOf(character: M6CharacterRecord): number {
  const skills = character.skills as unknown as Record<string, { readonly xp?: number } | undefined>;
  return ['taijutsu', 'ninjutsu', 'genjutsu']
    .reduce((total, skillId) => total + (skills[skillId]?.xp ?? 0), 0);
}

export function m6StartResearchAvailability(
  view: M6ViewData,
  institutionId: string,
  knowledgeId: string,
  flags: M6ActionFlags = IDLE_FLAGS,
): M6Availability {
  const gate = commonGate(view, flags);
  if (gate) return gate;
  const actor = actorOf(view)!;
  const institution = view.institutions.find((entry) => entry.institutionId === institutionId);
  if (!institution || institution.status !== 'active' || institution.blueprintId !== 'shinobi-m6:blueprint-academy') {
    return blocked('m6.reason.noAcademy');
  }
  if (!institution.roles.some((role) => role.holderCharacterId === actor.characterId)) {
    return blocked('m6.reason.scholarOnly');
  }
  const minimumXp = M6_PACK.rules().research.minScholarSkillXP;
  if (skillXpOf(actor) < minimumXp) return blocked('m6.reason.skillTooLow', { min: minimumXp });
  const entry = view.knowledge.find((candidate) => candidate.knowledgeId === knowledgeId);
  if (entry?.status === 'known') return blocked('m6.reason.knowledgeKnown');
  const record = knowledgeRecord(knowledgeId);
  if (!record || record.researchPoints === null || record.materialsPerMonth === null) {
    return blocked('m6.reason.knowledgeNotResearchable');
  }
  const prerequisitesKnown = record.prerequisiteIds.every((prerequisiteId) =>
    view.knowledge.find((candidate) => candidate.knowledgeId === prerequisiteId)?.status === 'known');
  if (!prerequisitesKnown) return blocked('m6.reason.prerequisites');
  if (view.research.some((project) => project.institutionId === institutionId)
    || view.research.some((project) => project.knowledgeId === knowledgeId)
    || view.research.length >= M6_MAX_RESEARCH_PROJECTS) {
    return blocked('m6.reason.researchSlotBusy');
  }
  if (resourceBalance(view, institution.settlementId, RESOURCE_MATERIALS) < record.materialsPerMonth) {
    return blocked('m6.reason.insufficientStock');
  }
  return allowed();
}

function nationProvinces(view: M6ViewData, nation: M6NationQueryRow): readonly string[] {
  return nation.memberSettlementIds.flatMap((settlementId) => {
    const settlement = view.settlements.find((entry) => entry.settlementId === settlementId);
    return settlement === undefined ? [] : [settlement.provinceId];
  });
}

function nationsAdjacent(view: M6ViewData, left: M6NationQueryRow, right: M6NationQueryRow): boolean {
  const leftProvinces = nationProvinces(view, left);
  const rightProvinces = nationProvinces(view, right);
  return leftProvinces.some((leftProvince) => rightProvinces.some((rightProvince) =>
    leftProvince === rightProvince
    || (PROVINCE_ADJACENCY[leftProvince] ?? []).includes(rightProvince)));
}

export function m6DeclareWarAvailability(
  view: M6ViewData,
  targetNationId: string,
  flags: M6ActionFlags = IDLE_FLAGS,
): M6Availability {
  const gate = commonGate(view, flags);
  if (gate) return gate;
  const actor = actorOf(view)!;
  const aggressor = view.nations.find((nation) => nation.rulerCharacterId === actor.characterId);
  if (!aggressor) return blocked('m6.reason.notNationRuler');
  const target = view.nations.find((nation) => nation.nationId === targetNationId);
  if (!target || target.nationId === aggressor.nationId) return blocked('m6.reason.invalidTarget');
  if (aggressor.atWar || target.atWar) return blocked('m6.reason.nationAtWar');
  const monthIndex = view.state.clock.monthIndex;
  const truceActive = view.state.civics.truces.some((truce) =>
    truce.untilMonthIndex > monthIndex
    && ((truce.nationIdLow === aggressor.nationId && truce.nationIdHigh === target.nationId)
      || (truce.nationIdLow === target.nationId && truce.nationIdHigh === aggressor.nationId)));
  if (truceActive) return blocked('m6.reason.warTruceActive');
  if (!nationsAdjacent(view, aggressor, target)) return blocked('m6.reason.nationsNotAdjacent');
  const declaration = M6_PACK.rules().war.declaration;
  if (resourceBalance(view, aggressor.capitalSettlementId, RESOURCE_FOOD) < declaration.capitalMinFood
    || resourceBalance(view, aggressor.capitalSettlementId, RESOURCE_MATERIALS) < declaration.capitalMinMaterials) {
    return blocked('m6.reason.insufficientStock');
  }
  if (view.state.civics.wars.length >= M6_MAX_WARS) return blocked('m6.reason.warCap');
  return allowed();
}

export function m6ProposePeaceAvailability(
  view: M6ViewData,
  warId: string,
  flags: M6ActionFlags = IDLE_FLAGS,
): M6Availability {
  const gate = commonGate(view, flags);
  if (gate) return gate;
  const actor = actorOf(view)!;
  const war = view.wars.find((entry) => entry.warId === warId);
  if (!war) return blocked('m6.reason.warNotFound');
  const aggressor = view.nations.find((nation) => nation.nationId === war.aggressorNationId);
  const defender = view.nations.find((nation) => nation.nationId === war.defenderNationId);
  if (!aggressor || !defender) return blocked('m6.reason.warNotFound');
  if (aggressor.rulerCharacterId !== actor.characterId && defender.rulerCharacterId !== actor.characterId) {
    return blocked('m6.reason.notNationRuler');
  }
  return allowed();
}

function isEligibleGovernor(
  state: M6WorldState,
  character: M6CharacterRecord,
  actorId: string | null,
  parentProvinceId: string,
  targetProvinceId: string,
): boolean {
  if (actorId !== null && character.characterId === actorId) return false;
  if (character.status !== 'living') return false;
  if (state.clock.monthIndex - character.birthMonthIndex < M6_ADULT_AGE_MONTHS) return false;
  if (state.politics.offices.some((office) => office.holderId === character.characterId)) return false;
  if (!state.politics.clanMemberships.some((membership) =>
    membership.characterId === character.characterId && membership.status === 'active')) return false;
  return character.locationId === parentProvinceId || character.locationId === targetProvinceId;
}

export function m6EligibleGovernors(
  view: M6ViewData,
  parentSettlementId: string,
  provinceId: string,
): readonly string[] {
  const parent = view.settlements.find((entry) => entry.settlementId === parentSettlementId);
  if (!parent) return [];
  const actorId = view.state.politics.controlledCharacterId;
  return view.state.characters
    .filter((character) => isEligibleGovernor(view.state, character, actorId, parent.provinceId, provinceId))
    .sort((left, right) => compareStableIds(left.characterId, right.characterId))
    .map((character) => character.characterId);
}

export function m6FoundVillageAvailability(
  view: M6ViewData,
  parentSettlementId: string,
  provinceId: string,
  governorCharacterId: string | null,
  flags: M6ActionFlags = IDLE_FLAGS,
): M6Availability {
  const gate = commonGate(view, flags);
  if (gate) return gate;
  const actor = actorOf(view)!;
  if (!hasSettlementPermission(view.state, actor.characterId, `account.spend:${parentSettlementId}`)) {
    return blocked('m6.reason.officePermission');
  }
  if (actor.locationId !== provinceId) return blocked('m6.reason.notAtProvince');
  const parent = view.settlements.find((entry) => entry.settlementId === parentSettlementId);
  if (!parent) return blocked('m6.reason.foundingSiteInvalid');
  if (!PROVINCE_SET.has(parent.provinceId) || !PROVINCE_SET.has(provinceId)
    || provinceId === parent.provinceId || !m6AdjacentProvinces(parent.provinceId).includes(provinceId)) {
    return blocked('m6.reason.foundingSiteInvalid');
  }
  if (!view.nations.some((nation) => nation.memberSettlementIds.includes(parentSettlementId))) {
    return blocked('m6.reason.foundingSiteInvalid');
  }
  const villages = view.state.civics.villages;
  let maxSerial = 0;
  for (const village of villages) maxSerial = Math.max(maxSerial, village.serial);
  if (villages.length >= M6_MAX_VILLAGES || maxSerial + 1 > M6_MAX_VILLAGES
    || view.settlements.length + 1 > M6_MAX_SETTLEMENTS) {
    return blocked('m6.reason.settlementCap');
  }
  if (view.settlements.filter((entry) => entry.provinceId === provinceId).length + 1 > M6_MAX_SETTLEMENTS_PER_PROVINCE) {
    return blocked('m6.reason.provinceCap');
  }
  const monthIndex = view.state.clock.monthIndex;
  if ((view.state.civics.lastVillageFoundedMonthIndex !== null
      && view.state.civics.lastVillageFoundedMonthIndex >= monthIndex)
    || view.state.civics.parentCooldowns.some((entry) =>
      entry.settlementId === parentSettlementId && entry.untilMonthIndex > monthIndex)) {
    return blocked('m6.reason.foundingCooldown');
  }
  if (parent.population < M6_FOUNDING_PARENT_MIN_POPULATION
    || parent.population < M6_FOUNDING_MIGRANTS
    || parent.population - M6_FOUNDING_MIGRANTS < M6_FOUNDING_PARENT_MIN_POPULATION_AFTER) {
    return blocked('m6.reason.foundingPopulationTooLow');
  }
  const governor = governorCharacterId === null
    ? undefined
    : view.state.characters.find((character) => character.characterId === governorCharacterId);
  if (!governor || !isEligibleGovernor(view.state, governor, actor.characterId, parent.provinceId, provinceId)) {
    return blocked('m6.reason.noEligibleGovernor');
  }
  if (resourceBalance(view, parentSettlementId, RESOURCE_CURRENCY) < M6_FOUNDING_COST_CURRENCY
    || resourceBalance(view, parentSettlementId, RESOURCE_FOOD) < M6_FOUNDING_COST_FOOD) {
    return blocked('m6.reason.insufficientStock');
  }
  return allowed();
}

/* ------------------------------------------------------------------------- */
/* D62 additive read-only exports (expose existing content/results only)      */
/* ------------------------------------------------------------------------- */

/** Blueprint role slots and required knowledge id from the pinned M6 content. */
export function m6BlueprintRequirement(blueprintId: string): {
  readonly roleSlots: readonly string[];
  readonly requiredKnowledgeId: string | null;
} | null {
  const record = BLUEPRINTS_BY_ID.get(blueprintId);
  if (record === undefined) return null;
  return { roleSlots: [...record.roleSlots], requiredKnowledgeId: record.requiredKnowledgeId };
}

/** Knowledge research points, monthly materials and prerequisite ids from the pinned M6 content. */
export function m6KnowledgeResearchRequirement(knowledgeId: string): {
  readonly researchPoints: number | null;
  readonly materialsPerMonth: number | null;
  readonly prerequisiteIds: readonly string[];
} | null {
  const record = knowledgeRecord(knowledgeId);
  if (record === null) return null;
  return {
    researchPoints: record.researchPoints,
    materialsPerMonth: record.materialsPerMonth,
    prerequisiteIds: [...record.prerequisiteIds],
  };
}

/** The existing office-scoped permission ids for one settlement office. */
export function m6OfficeScopedPermissions(office: { readonly settlementId: string }): readonly string[] {
  return officeScopedPermissions(office);
}

/** The existing engine succession ranking relative to `relativeToId`, in engine order. */
export function m6RankSuccessionHeirs(
  state: Pick<M6WorldState, 'characters' | 'parentage' | 'completedTeachings'>,
  relativeToId: M6WorldState['characters'][number]['characterId'],
): readonly {
  readonly characterId: M6WorldState['characters'][number]['characterId'];
  readonly tier: PoliticsSuccessionTier;
}[] {
  return rankPoliticsSuccessionHeirs({
    characters: state.characters.map(({ characterId, status, birthMonthIndex }) => ({
      characterId,
      status,
      birthMonthIndex,
    })),
    parentage: state.parentage,
    completedTeachings: state.completedTeachings,
    relativeToId,
    excludedCharacterIds: new Set<M6WorldState['characters'][number]['characterId']>(),
  }).map((candidate) => ({ characterId: candidate.characterId, tier: candidate.tier }));
}

/* ------------------------------------------------------------------------- */
/* Character and inspection helpers                                          */
/* ------------------------------------------------------------------------- */

export function m6CharacterDisplayName(
  state: M6CharacterNameSource,
  characterId: string | null | undefined,
): string {
  if (characterId === null || characterId === undefined) return localizeM6Text('m6.text.none');
  const character = state.characters.find((entry) => entry.characterId === characterId);
  if (!character) return localizeM6Text('m6.character.unknown');
  const base = localizeM6CharacterTemplateName(character.templateId);
  const peers = state.characters
    .filter((entry) => localizeM6CharacterTemplateName(entry.templateId) === base)
    .sort((left, right) => compareStableIds(left.characterId, right.characterId));
  if (peers.length <= 1) return base;
  const index = peers.findIndex((entry) => entry.characterId === characterId) + 1;
  return localizeM6Text('m6.character.nameDisambiguated', { name: base, index });
}

export interface M6CharacterInspection {
  readonly roles: string;
  readonly carrier: string;
  readonly ruler: string;
  readonly roleCount: number;
  readonly isCarrier: boolean;
  readonly isRuler: boolean;
}

export function m6CharacterInspector(view: M6ViewData, characterId: string): M6CharacterInspection {
  const roles: string[] = [];
  for (const institution of view.institutions) {
    for (const role of institution.roles) {
      if (role.holderCharacterId !== characterId) continue;
      roles.push(localizeM6Text('m6.character.roleEntry', {
        blueprint: localizeM6BlueprintName(institution.blueprintId),
        slot: localizeM6RoleSlot(role.slotId),
      }));
    }
  }
  const carried = view.knowledge
    .filter((entry) => entry.carrierIds.includes(characterId))
    .map((entry) => localizeM6KnowledgeName(entry.knowledgeId));
  const carrier = carried.length > 0
    ? localizeM6Text('m6.character.carrierYes', { knowledge: carried.join(localizeM6Text('m6.text.listSeparator')) })
    : localizeM6Text('m6.text.no');
  const rulerNation = view.nations.find((nation) => nation.rulerCharacterId === characterId);
  const ruler = rulerNation === undefined
    ? localizeM6Text('m6.text.no')
    : localizeM6Text('m6.character.rulerYes', { nation: localizeM6NationName(rulerNation.nationId) });
  return {
    roles: roles.length > 0 ? roles.join(localizeM6Text('m6.text.roleJoiner')) : localizeM6Text('m6.character.none'),
    carrier,
    ruler,
    roleCount: roles.length,
    isCarrier: carried.length > 0,
    isRuler: rulerNation !== undefined,
  };
}

/* ------------------------------------------------------------------------- */
/* Command builders                                                          */
/* ------------------------------------------------------------------------- */

export function buildM6FoundInstitutionCommand(input: {
  readonly commandId: string;
  readonly actorId: string;
  readonly expectedRevision: number;
  readonly settlementId: string;
  readonly blueprintId: string;
}): M6NonAdvanceCommand {
  const parsed = m6CommandSchema.parse({
    commandId: input.commandId,
    actorId: input.actorId,
    expectedRevision: input.expectedRevision,
    kind: 'found_institution',
    payload: {
      actingCharacterId: input.actorId,
      settlementId: input.settlementId,
      blueprintId: input.blueprintId,
    },
  });
  if (parsed.kind !== 'found_institution') throw new Error(localizeM6Text('m6.error.generic'));
  return parsed;
}

export function buildM6StartResearchCommand(input: {
  readonly commandId: string;
  readonly actorId: string;
  readonly expectedRevision: number;
  readonly institutionId: string;
  readonly knowledgeId: string;
}): M6NonAdvanceCommand {
  const parsed = m6CommandSchema.parse({
    commandId: input.commandId,
    actorId: input.actorId,
    expectedRevision: input.expectedRevision,
    kind: 'start_research',
    payload: {
      actingCharacterId: input.actorId,
      institutionId: input.institutionId,
      knowledgeId: input.knowledgeId,
    },
  });
  if (parsed.kind !== 'start_research') throw new Error(localizeM6Text('m6.error.generic'));
  return parsed;
}

export function buildM6DeclareWarCommand(input: {
  readonly commandId: string;
  readonly actorId: string;
  readonly expectedRevision: number;
  readonly targetNationId: string;
}): M6NonAdvanceCommand {
  const parsed = m6CommandSchema.parse({
    commandId: input.commandId,
    actorId: input.actorId,
    expectedRevision: input.expectedRevision,
    kind: 'declare_war',
    payload: { actingCharacterId: input.actorId, targetNationId: input.targetNationId },
  });
  if (parsed.kind !== 'declare_war') throw new Error(localizeM6Text('m6.error.generic'));
  return parsed;
}

export function buildM6ProposePeaceCommand(input: {
  readonly commandId: string;
  readonly actorId: string;
  readonly expectedRevision: number;
  readonly warId: string;
}): M6NonAdvanceCommand {
  const parsed = m6CommandSchema.parse({
    commandId: input.commandId,
    actorId: input.actorId,
    expectedRevision: input.expectedRevision,
    kind: 'propose_peace',
    payload: { actingCharacterId: input.actorId, warId: input.warId },
  });
  if (parsed.kind !== 'propose_peace') throw new Error(localizeM6Text('m6.error.generic'));
  return parsed;
}

export function buildM6FoundVillageCommand(input: {
  readonly commandId: string;
  readonly actorId: string;
  readonly expectedRevision: number;
  readonly parentSettlementId: string;
  readonly provinceId: string;
  readonly governorCharacterId: string;
}): M6NonAdvanceCommand {
  const parsed = m6CommandSchema.parse({
    commandId: input.commandId,
    actorId: input.actorId,
    expectedRevision: input.expectedRevision,
    kind: 'found_village',
    payload: {
      actingCharacterId: input.actorId,
      parentSettlementId: input.parentSettlementId,
      provinceId: input.provinceId,
      governorCharacterId: input.governorCharacterId,
    },
  });
  if (parsed.kind !== 'found_village') throw new Error(localizeM6Text('m6.error.generic'));
  return parsed;
}

export function buildM6FreeTravelCommand(input: {
  readonly commandId: string;
  readonly actorId: string;
  readonly expectedRevision: number;
  readonly destinationProvinceId: string;
}): M6NonAdvanceCommand {
  const parsed = m6CommandSchema.parse({
    commandId: input.commandId,
    actorId: input.actorId,
    expectedRevision: input.expectedRevision,
    kind: 'start_free_travel',
    payload: {
      actingCharacterId: input.actorId,
      destinationProvinceId: input.destinationProvinceId,
    },
  });
  if (parsed.kind !== 'start_free_travel') throw new Error(localizeM6Text('m6.error.generic'));
  return parsed;
}

export function buildM6TrainingCommand(input: {
  readonly commandId: string;
  readonly actorId: string;
  readonly expectedRevision: number;
  readonly skillId: string;
}): M6NonAdvanceCommand {
  const parsed = m6CommandSchema.parse({
    commandId: input.commandId,
    actorId: input.actorId,
    expectedRevision: input.expectedRevision,
    kind: 'start_training',
    payload: {
      actingCharacterId: input.actorId,
      skillId: input.skillId,
    },
  });
  if (parsed.kind !== 'start_training') throw new Error(localizeM6Text('m6.error.generic'));
  return parsed;
}

export function buildM6AdvanceCommand(input: {
  readonly commandId: string;
  readonly actorId: string;
  readonly expectedRevision: number;
  readonly months: number;
}): M6AdvanceCommand {
  const parsed = m6CommandSchema.parse({
    commandId: input.commandId,
    actorId: input.actorId,
    expectedRevision: input.expectedRevision,
    kind: 'advance',
    payload: { months: input.months, interruptionPolicy: 'important-events' },
  });
  if (parsed.kind !== 'advance') throw new Error(localizeM6Text('m6.error.generic'));
  return parsed;
}

/* ------------------------------------------------------------------------- */
/* Event lines                                                               */
/* ------------------------------------------------------------------------- */

export interface M6EventNaming {
  readonly characterName: (characterId: string | null | undefined) => string;
  readonly clanName: (clanId: string) => string;
}

export function m6EventNamingFor(state: M6CharacterNameSource): M6EventNaming {
  return {
    characterName: (characterId) => m6CharacterDisplayName(state, characterId),
    clanName: (clanId) => localizeM6ClanId(clanId),
  };
}

const M6_ONLY_EVENT_TYPES: ReadonlySet<string> = new Set(
  M6_EVENT_TYPES.filter((type) => type !== 'world_upgraded'),
);

function isM6DedicatedEvent(event: M6ArchiveEventLike): boolean {
  if (M6_ONLY_EVENT_TYPES.has(event.type)) return true;
  if (event.type !== 'world_upgraded') return false;
  return recordPayload(event).targetEngineVersion === M6_ENGINE_VERSION;
}

export function m6EventTypeLabel(event: M6ArchiveEventLike): string {
  if (isM6DedicatedEvent(event)) return localizeM6EventType(event.type);
  return m5EventTypeLabel(event as unknown as M5ArchiveEvent);
}

function recordPayload(event: M6ArchiveEventLike): Record<string, unknown> {
  const payload = (event as { readonly payload?: unknown }).payload;
  return typeof payload === 'object' && payload !== null && !Array.isArray(payload)
    ? payload as Record<string, unknown>
    : {};
}

function payloadString(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === 'string' ? value : null;
}

function payloadNumber(record: Record<string, unknown>, key: string, fallback = 0): number {
  const value = record[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function payloadRecord(record: Record<string, unknown>, key: string): Record<string, unknown> {
  const value = record[key];
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function payloadStrings(record: Record<string, unknown>, key: string): string[] {
  const value = record[key];
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function labelFromMap(value: string | null, keys: Readonly<Record<string, M6UiTextKey>>): string {
  if (value === null) return localizeM6Text('m6.text.none');
  const key = Object.hasOwn(keys, value) ? keys[value] : undefined;
  return localizeM6Text(key ?? 'm6.event.unknown');
}

function idFromMap(value: string | null, localize: (id: string) => string): string {
  return value === null ? localizeM6Text('m6.text.none') : localize(value);
}

const ROLE_REASON_KEYS: Readonly<Record<string, M6UiTextKey>> = {
  assigned: 'm6.events.reasonRoleAssigned',
  holder_died: 'm6.events.reasonRoleHolderDied',
  holder_unavailable: 'm6.events.reasonRoleHolderUnavailable',
};

const STATUS_LABEL_KEYS: Readonly<Record<string, M6UiTextKey>> = {
  active: 'm6.events.statusActive',
  declining: 'm6.events.statusDeclining',
  dissolved: 'm6.events.statusDissolved',
};

const STATUS_REASON_KEYS: Readonly<Record<string, M6UiTextKey>> = {
  upkeep_unpaid: 'm6.events.reasonUpkeepUnpaid',
  recovered: 'm6.events.reasonRecovered',
  roles_vacant: 'm6.events.reasonRolesVacant',
  decline_timeout: 'm6.events.reasonDeclineTimeout',
};

const NATION_REASON_KEYS: Readonly<Record<string, M6UiTextKey>> = {
  initial: 'm6.events.reasonInitial',
  secession: 'm6.events.reasonSecession',
  no_settlements: 'm6.events.reasonNoSettlements',
  annexed: 'm6.events.reasonAnnexed',
  founding: 'm6.events.reasonFoundingJoin',
  conquest: 'm6.events.reasonConquest',
};

const RESEARCH_REASON_KEYS: Readonly<Record<string, M6UiTextKey>> = {
  stalled: 'm6.events.reasonStalled',
  institution_dissolved: 'm6.events.reasonInstitutionDissolved',
  invented_elsewhere: 'm6.events.reasonInventedElsewhere',
};

const KNOWLEDGE_ORIGIN_KEYS: Readonly<Record<string, M6UiTextKey>> = {
  initial: 'm6.events.originInitial',
  research: 'm6.events.originResearch',
  reinvention: 'm6.events.originReinvention',
};

const TRANSMISSION_VIA_KEYS: Readonly<Record<string, M6UiTextKey>> = {
  teaching: 'm6.events.viaTeaching',
  academy: 'm6.events.viaAcademy',
};

const KNOWLEDGE_LOST_REASON_KEYS: Readonly<Record<string, M6UiTextKey>> = {
  carriers_dead: 'm6.events.reasonCarriersDead',
  archive_dissolved: 'm6.events.reasonArchiveDissolved',
};

const WAR_REASON_KEYS: Readonly<Record<string, M6UiTextKey>> = {
  player: 'm6.events.reasonPlayer',
  border: 'm6.events.reasonBorder',
  legitimacy: 'm6.events.reasonLegitimacy',
  famine: 'm6.events.reasonFamine',
};

const WAR_OUTCOME_KEYS: Readonly<Record<string, M6UiTextKey>> = {
  victory: 'm6.events.outcomeVictory',
  white_peace: 'm6.events.outcomeWhitePeace',
  exhaustion: 'm6.events.outcomeExhaustion',
  collapse: 'm6.events.outcomeCollapse',
  annexed: 'm6.events.outcomeAnnexed',
};

function m6DedicatedEventDetail(event: M6ArchiveEventLike, naming: M6EventNaming): string {
  const payload = recordPayload(event);
  switch (event.type) {
    case 'world_upgraded':
      return localizeM6Text(payload.targetOrigin === 'new' ? 'm6.events.detailWorldNew' : 'm6.events.detailWorldMigrated');
    case 'institution_founded': {
      const cost = payloadRecord(payload, 'cost');
      return localizeM6Text('m6.events.detailInstitutionFounded', {
        blueprint: localizeM6BlueprintName(payloadString(payload, 'blueprintId') ?? ''),
        settlement: localizeM6SettlementId(payloadString(payload, 'settlementId') ?? ''),
        founder: naming.characterName(payloadString(payload, 'founderCharacterId')),
        food: payloadNumber(cost, 'food'),
        materials: payloadNumber(cost, 'materials'),
      });
    }
    case 'institution_role_changed':
      return localizeM6Text('m6.events.detailRoleChanged', {
        institution: localizeM6InstitutionName(payloadString(payload, 'institutionId') ?? ''),
        slot: localizeM6RoleSlot(payloadString(payload, 'slotId') ?? ''),
        previous: naming.characterName(payloadString(payload, 'previousHolderId')),
        next: naming.characterName(payloadString(payload, 'holderId')),
        reason: labelFromMap(payloadString(payload, 'reason'), ROLE_REASON_KEYS),
      });
    case 'institution_status_changed':
      return localizeM6Text('m6.events.detailStatusChanged', {
        institution: localizeM6InstitutionName(payloadString(payload, 'institutionId') ?? ''),
        from: labelFromMap(payloadString(payload, 'from'), STATUS_LABEL_KEYS),
        to: labelFromMap(payloadString(payload, 'to'), STATUS_LABEL_KEYS),
        reason: labelFromMap(payloadString(payload, 'reason'), STATUS_REASON_KEYS),
      });
    case 'village_founded': {
      const transferred = payloadRecord(payload, 'transferred');
      return localizeM6Text('m6.events.detailVillageFounded', {
        settlement: localizeM6SettlementId(payloadString(payload, 'settlementId') ?? ''),
        parent: localizeM6SettlementId(payloadString(payload, 'parentSettlementId') ?? ''),
        governor: naming.characterName(payloadString(payload, 'governorCharacterId')),
        migrants: payloadNumber(payload, 'migrants'),
        currency: payloadNumber(transferred, 'currency'),
        food: payloadNumber(transferred, 'food'),
      });
    }
    case 'nation_formed':
      return localizeM6Text('m6.events.detailNationFormed', {
        nation: localizeM6NationName(payloadString(payload, 'nationId') ?? ''),
        capital: localizeM6SettlementId(payloadString(payload, 'capitalSettlementId') ?? ''),
        clan: naming.clanName(payloadString(payload, 'rulingClanId') ?? ''),
        members: payloadStrings(payload, 'memberSettlementIds').map(localizeM6SettlementId).join(localizeM6Text('m6.text.listSeparator')) || localizeM6Text('m6.text.none'),
        reason: labelFromMap(payloadString(payload, 'reason'), NATION_REASON_KEYS),
      });
    case 'nation_dissolved':
      return localizeM6Text('m6.events.detailNationDissolved', {
        nation: localizeM6NationName(payloadString(payload, 'nationId') ?? ''),
        reason: labelFromMap(payloadString(payload, 'reason'), NATION_REASON_KEYS),
      });
    case 'settlement_nation_changed':
      return localizeM6Text('m6.events.detailSettlementNationChanged', {
        settlement: localizeM6SettlementId(payloadString(payload, 'settlementId') ?? ''),
        from: idFromMap(payloadString(payload, 'fromNationId'), localizeM6NationName),
        to: idFromMap(payloadString(payload, 'toNationId'), localizeM6NationName),
        reason: labelFromMap(payloadString(payload, 'reason'), NATION_REASON_KEYS),
      });
    case 'nation_ruler_changed':
      return localizeM6Text('m6.events.detailRulerChanged', {
        nation: localizeM6NationName(payloadString(payload, 'nationId') ?? ''),
        previous: naming.characterName(payloadString(payload, 'previousRulerId')),
        next: naming.characterName(payloadString(payload, 'rulerId')),
      });
    case 'research_started': {
      const scholars = payloadStrings(payload, 'scholarIds').map((id) => naming.characterName(id));
      return localizeM6Text('m6.events.detailResearchStarted', {
        knowledge: localizeM6KnowledgeName(payloadString(payload, 'knowledgeId') ?? ''),
        institution: localizeM6InstitutionName(payloadString(payload, 'institutionId') ?? ''),
        scholars: scholars.join(localizeM6Text('m6.text.listSeparator')) || localizeM6Text('m6.text.none'),
      });
    }
    case 'research_cancelled':
      return localizeM6Text('m6.events.detailResearchCancelled', {
        project: localizeM6ProjectName(payloadString(payload, 'projectId') ?? ''),
        reason: labelFromMap(payloadString(payload, 'reason'), RESEARCH_REASON_KEYS),
      });
    case 'knowledge_invented':
      return localizeM6Text('m6.events.detailKnowledgeInvented', {
        knowledge: localizeM6KnowledgeName(payloadString(payload, 'knowledgeId') ?? ''),
        origin: labelFromMap(payloadString(payload, 'origin'), KNOWLEDGE_ORIGIN_KEYS),
        inventor: naming.characterName(payloadString(payload, 'inventorId')),
        count: payloadStrings(payload, 'carrierIds').length,
      });
    case 'knowledge_transmitted':
      return localizeM6Text('m6.events.detailKnowledgeTransmitted', {
        knowledge: localizeM6KnowledgeName(payloadString(payload, 'knowledgeId') ?? ''),
        via: labelFromMap(payloadString(payload, 'via'), TRANSMISSION_VIA_KEYS),
        learner: naming.characterName(payloadString(payload, 'learnerId')),
        teacher: naming.characterName(payloadString(payload, 'teacherId')),
      });
    case 'knowledge_lost':
      return localizeM6Text('m6.events.detailKnowledgeLost', {
        knowledge: localizeM6KnowledgeName(payloadString(payload, 'knowledgeId') ?? ''),
        reason: labelFromMap(payloadString(payload, 'reason'), KNOWLEDGE_LOST_REASON_KEYS),
      });
    case 'war_declared':
      return localizeM6Text('m6.events.detailWarDeclared', {
        aggressor: localizeM6NationName(payloadString(payload, 'aggressorNationId') ?? ''),
        defender: localizeM6NationName(payloadString(payload, 'defenderNationId') ?? ''),
        war: localizeM6WarName(payloadString(payload, 'warId') ?? ''),
        reason: labelFromMap(payloadString(payload, 'reason'), WAR_REASON_KEYS),
      });
    case 'war_campaign_resolved':
      return localizeM6Text('m6.events.detailWarCampaign', {
        war: localizeM6WarName(payloadString(payload, 'warId') ?? ''),
        advantage: localizeM6NationName(payloadString(payload, 'advantageNationId') ?? ''),
        front: localizeM6SettlementId(payloadString(payload, 'frontSettlementId') ?? ''),
        strengthA: payloadNumber(payload, 'strengthA'),
        strengthD: payloadNumber(payload, 'strengthD'),
        roll: payloadNumber(payload, 'rollBP'),
        casualtiesA: payloadNumber(payload, 'casualtiesA'),
        casualtiesD: payloadNumber(payload, 'casualtiesD'),
        score: payloadNumber(payload, 'scoreAfter'),
      });
    case 'war_supply_shortage':
      return localizeM6Text('m6.events.detailWarShortage', {
        war: localizeM6WarName(payloadString(payload, 'warId') ?? ''),
        nation: localizeM6NationName(payloadString(payload, 'nationId') ?? ''),
        shortFood: localizeM6Text(payload.foodShort === true ? 'm6.text.yes' : 'm6.text.no'),
        shortMaterials: localizeM6Text(payload.materialsShort === true ? 'm6.text.yes' : 'm6.text.no'),
      });
    case 'war_ended': {
      const cost = payloadRecord(payload, 'cost');
      return localizeM6Text('m6.events.detailWarEnded', {
        war: localizeM6WarName(payloadString(payload, 'warId') ?? ''),
        outcome: labelFromMap(payloadString(payload, 'outcome'), WAR_OUTCOME_KEYS),
        winner: idFromMap(payloadString(payload, 'winnerNationId'), localizeM6NationName),
        settlement: idFromMap(payloadString(payload, 'transferredSettlementId'), localizeM6SettlementId),
        indemnity: payloadNumber(payload, 'indemnityCurrency'),
        truce: payloadNumber(payload, 'truceUntilMonthIndex'),
        food: payloadNumber(cost, 'foodA') + payloadNumber(cost, 'foodD'),
        materials: payloadNumber(cost, 'matsA') + payloadNumber(cost, 'matsD'),
        casualties: payloadNumber(cost, 'casualtiesA') + payloadNumber(cost, 'casualtiesD'),
      });
    }
    default:
      return '';
  }
}

function m6EventDetail(event: M6ArchiveEventLike, naming: M6EventNaming): string {
  if (isM6DedicatedEvent(event)) return m6DedicatedEventDetail(event, naming);
  return m5DescribeEvent(event as unknown as M5ArchiveEvent, naming);
}

export function m6EventLine(event: M6ArchiveEventLike, naming: M6EventNaming): string {
  const type = m6EventTypeLabel(event);
  const detail = m6EventDetail(event, naming);
  if (detail.length === 0) {
    return localizeM6Text('m6.events.line', { sequence: event.sequence, month: event.monthIndex, type });
  }
  return localizeM6Text('m6.events.lineWithDetail', {
    sequence: event.sequence,
    month: event.monthIndex,
    type,
    detail,
  });
}

export function m6EventSummary(event: M6ArchiveEventLike, naming: M6EventNaming): string {
  const type = m6EventTypeLabel(event);
  const detail = m6EventDetail(event, naming);
  if (detail.length === 0) return type;
  return localizeM6Text('m6.events.typeAndDetail', { type, detail });
}

export function m6RejectionText(code: string): string {
  return localizeM6Rejection(code);
}
