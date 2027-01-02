/**
 * M10/M11 read-only sidecar projections (design §4.1, D53, M11 §5.4).
 *
 * Pure functions only: every projection reads a `UiReadSource` (the
 * authoritative scope/revision/state/history captured by the engine
 * `readPresentationSource()` getter) and returns a fresh DTO. Nothing here
 * writes state, history, RNG or storage, and the source object is never
 * mutated.
 *
 * M11: the common projections (dashboard/people/person/chronicle) accept the
 * state/history slice shared by both offered engines (`m6`, `m9`) without
 * changing a single output field for M9 (A09). `world` is additive (D58):
 * one revision's sanitized state (never `events`/`commandLog`) plus the six
 * native M6 civics query rows, which for M9 worlds are read through a single
 * narrow point over the shared slice (same pattern as `m8Queries.ts`).
 *
 * Layer note: `src/workers/**` is forbidden by lint (`v2/layer` NOT_APP) from
 * importing `src/app/**` pure helpers. The zh-CN display labels used by these
 * DTOs are kept local and deterministic (no raw engine identifiers); the UI
 * adapter layer (`src/ui/adapters/labels.ts`) reuses the frozen app pure
 * helpers for presentation copy it owns.
 */
import { MAX_MONTH_INDEX } from '../simulation/core/clock';
import { compareStableIds } from '../simulation/core/ids';
import {
  listInstitutions,
  listKnowledge,
  listNations,
  listResearch,
  listSettlementsCivics,
  listWars,
  type M6InstitutionQueryRow,
  type M6KnowledgeQueryRow,
  type M6NationQueryRow,
  type M6ResearchQueryRow,
  type M6SettlementCivicsQueryRow,
  type M6WarQueryRow,
} from '../simulation/core/m6Queries';
import type { M6ArchiveEvent, M6WorldState } from '../simulation/core/m6Types';
import type { M9ArchiveEvent, M9WorldState } from '../simulation/core/m9Types';
import {
  UI_READ_ENGINES,
  UI_READ_MAX_PAGE_SIZE,
  type UiReadEngine,
  type UiReadKind,
} from './uiReadProtocol';

export const UI_READ_DASHBOARD_RECENT_EVENTS_LIMIT = 50;

export type UiReadLifeStatus = 'living' | 'deceased';
export type UiReadLockLabel = 'developer' | 'ordinary';

export interface UiReadEngineScope {
  readonly engine: UiReadEngine;
  readonly worldId: string;
  readonly branchId: string;
}

/** The event fields shared by both engines' archive histories. */
export interface UiReadArchiveEvent {
  readonly id: string;
  readonly sequence: number;
  readonly monthIndex: number;
  readonly type: string;
  readonly payload?: unknown;
  readonly participants?: readonly unknown[];
}

/** State fields shared by M6 and M9 that the common projections read. */
export type UiReadSourceState = Pick<
  M6WorldState,
  | 'clock'
  | 'politics'
  | 'economy'
  | 'characters'
  | 'goals'
  | 'activities'
  | 'healthByCharacterId'
  | 'archiveFloorSequence'
  | 'legacyEventsUnavailable'
>;

/** Authoritative read-only input captured by `readPresentationSource()`. */
export interface UiReadSource<TState extends UiReadSourceState = UiReadSourceState> {
  readonly scope: UiReadEngineScope;
  readonly revision: number;
  readonly state: TState;
  readonly history: readonly UiReadArchiveEvent[];
}

export interface UiReadHealthSummaryDto {
  readonly vitality: number;
  readonly energy: number;
  readonly injuryCount: number;
  readonly captive: boolean;
}

export interface UiReadPersonSummaryDto {
  readonly characterId: string;
  readonly name: string;
  readonly ageMonths: number;
  readonly lifeStatus: UiReadLifeStatus;
  readonly locationId: string;
  readonly locationName: string;
  readonly professionId: string | null;
  readonly professionLabel: string | null;
  readonly health: UiReadHealthSummaryDto;
}

export interface UiReadNarrativeEventDto {
  readonly eventId: string;
  readonly sequence: number;
  readonly month: number;
  readonly type: string;
  readonly title: string;
  readonly detail: string;
  readonly characterIds: readonly string[];
}

export interface UiReadArchiveGapDto {
  readonly archiveFloor: number;
  readonly legacyUnavailable: number;
  readonly complete: boolean;
}

export interface UiReadPopulationSummaryDto {
  readonly livingCharacters: number;
  readonly totalCharacters: number;
  readonly settlementPopulation: number;
}

export interface UiReadDashboardDto {
  readonly scope: UiReadEngineScope;
  readonly revision: number;
  readonly month: number;
  readonly controlledCharacterId: string | null;
  readonly controlledCharacter: UiReadPersonSummaryDto | null;
  readonly controlledActivityLabel: string | null;
  readonly population: UiReadPopulationSummaryDto;
  readonly recentEvents: readonly UiReadNarrativeEventDto[];
  readonly archiveGap: UiReadArchiveGapDto;
}

export interface UiReadPeoplePageQuery {
  readonly page: number;
  readonly pageSize: number;
  readonly search?: string;
  readonly aliveOnly?: boolean;
}

export interface UiReadPeoplePageDto {
  readonly scope: UiReadEngineScope;
  readonly revision: number;
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
  readonly hasNext: boolean;
  readonly items: readonly UiReadPersonSummaryDto[];
}

export interface UiReadPersonUtilityDto {
  readonly kind: 'goal' | 'action';
  readonly id: string;
  readonly score: number;
  readonly month: number | null;
}

export interface UiReadPersonDeveloperDto {
  readonly goalIds: readonly string[];
  readonly genes: Readonly<Record<string, readonly [number, number]>>;
  readonly utility: readonly UiReadPersonUtilityDto[];
  readonly attributes: Readonly<Record<string, number>>;
  readonly skills: Readonly<Record<string, { readonly xp: number }>>;
  readonly aptitudeBP: number;
}

export interface UiReadPersonDetailDto {
  readonly scope: UiReadEngineScope;
  readonly revision: number;
  readonly characterId: string;
  readonly name: string;
  readonly ageMonths: number;
  readonly lifeStatus: UiReadLifeStatus;
  readonly deathMonth: number | null;
  readonly deathCause: 'age' | 'combat' | null;
  readonly locationId: string;
  readonly locationName: string;
  readonly professionId: string | null;
  readonly professionLabel: string | null;
  readonly health: UiReadHealthSummaryDto;
  readonly activityLabel: string | null;
  readonly developer: UiReadPersonDeveloperDto | null;
}

export interface UiReadPersonDetailOptions {
  readonly developer: boolean;
}

export interface UiReadChroniclePageQuery {
  readonly page: number;
  readonly pageSize: number;
  readonly monthFrom?: number;
  readonly monthTo?: number;
  readonly characterId?: string;
  readonly type?: string;
}

export interface UiReadChroniclePageDto {
  readonly scope: UiReadEngineScope;
  readonly revision: number;
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
  readonly hasNext: boolean;
  readonly monthFrom: number | null;
  readonly monthTo: number | null;
  readonly characterId: string | null;
  readonly type: string | null;
  readonly archiveFloor: number;
  readonly legacyUnavailable: number;
  readonly items: readonly UiReadNarrativeEventDto[];
}

/** Native civics query rows for the `world` read kind (both engines). */
export interface UiReadWorldQueries {
  readonly nations: readonly M6NationQueryRow[];
  readonly settlementsCivics: readonly M6SettlementCivicsQueryRow[];
  readonly institutions: readonly M6InstitutionQueryRow[];
  readonly knowledge: readonly M6KnowledgeQueryRow[];
  readonly research: readonly M6ResearchQueryRow[];
  readonly wars: readonly M6WarQueryRow[];
}

/**
 * `world` read DTO: state at the source revision without `events` or
 * `commandLog`, plus the native civics query rows for the same revision.
 */
export interface UiReadWorldDto {
  readonly scope: UiReadEngineScope;
  readonly revision: number;
  readonly state: Readonly<Record<string, unknown>>;
  readonly queries: UiReadWorldQueries;
}

/** Closed caution vocabulary of D61: additive only, never renamed. */
export const WIRE_CAUTIONS = ['ARTIFACT_HOLDER_CAP'] as const;
export type WireCaution = (typeof WIRE_CAUTIONS)[number];

export interface WireOddsOutcome {
  readonly outcome: string;
  readonly chanceBP: number;
}

/** D61 odds wire (mirrors C1 `PreflightOdds`, without `label`). */
export type WireOdds =
  | { readonly kind: 'none' }
  | { readonly kind: 'chance'; readonly chanceBP: number }
  | { readonly kind: 'outcomes'; readonly outcomes: readonly WireOddsOutcome[] }
  | { readonly kind: 'multi-step' };

/**
 * Acceptance verdict of one preflight evaluation (D61 wire): never carries
 * rolled data or presentation labels; `caution` is a closed code, odds are
 * same-source state-derived probabilities in basis points (0..10000).
 */
export interface UiReadPreflightDto {
  readonly revision: number;
  readonly status: 'allowed' | 'rejected';
  readonly code: string | null;
  readonly caution: WireCaution | null;
  readonly odds: WireOdds;
}

/** Raised for malformed read queries (never for empty results); fail-closed. */
export class UiReadQueryError extends Error {
  readonly code = 'INVALID_QUERY' as const;
  constructor(readonly field: string, message: string) {
    super(message);
    this.name = 'UiReadQueryError';
  }
}

export type UiReadValueKind = UiReadKind;

export type UiReadValueValidation =
  | { readonly ok: true }
  | { readonly ok: false; readonly message: string };

function ownLabel<T>(table: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const M5_CHARACTER_NAMES = [
  '凌风', '苏晴', '顾寒', '林霜', '沈墨', '白羽', '江澜', '叶辰', '陆沉', '秦岚',
  '萧然', '程雪', '唐烈', '韩月', '宋川', '方澈', '何夕', '李云', '周衡', '吴穹',
  '郑嵩', '王砚', '冯溪', '陈锋', '褚炎', '卫青', '蒋岳', '沈岚', '韩松', '杨槐',
  '朱槿', '秦川', '尤溪', '许宁', '何墨', '吕川', '施远', '张岚', '孔明', '曹雪',
  '严霜', '华羽', '金辰', '魏然', '陶月', '姜澈', '戚风', '谢晴', '邹沉', '喻寒',
  '柏舟', '水镜', '窦岩', '章野', '云舒', '苏木', '潘岳', '葛泉', '奚远', '范青',
  '彭泽', '郎星', '鲁明', '韦雪', '昌年', '马遥',
] as const;

const HOLDER_CHARACTER_NAMES = [
  '第1席位持有者', '第2席位持有者', '第3席位持有者',
  '第4席位持有者', '第5席位持有者', '第6席位持有者',
] as const;

const CHARACTER_TEMPLATE_LABELS: Readonly<Record<string, string>> = {
  'shinobi-m1:character-sakura': '樱',
  'shinobi-m1:character-ren': '莲',
  'shinobi-m1:character-taro': '太郎',
  ...Object.fromEntries(HOLDER_CHARACTER_NAMES.map((name, index) =>
    [`shinobi-m3:character-holder-s${index + 1}`, name])),
  ...Object.fromEntries(M5_CHARACTER_NAMES.map((name, index) =>
    [`shinobi-m5:character-${String(index + 1).padStart(2, '0')}`, name])),
};

const PROFESSION_LABELS: Readonly<Record<string, string>> = {
  'shinobi-m5:profession-1': '忍者',
  'shinobi-m5:profession-2': '教师',
  'shinobi-m5:profession-3': '匠人',
  'shinobi-m5:profession-4': '学者',
};

const LOCATION_LABELS: Readonly<Record<string, string>> = {
  'shinobi-m1:location-hidden-leaf': '隐叶村',
  'shinobi-m1:location-river-crossing': '河畔渡口',
  'shinobi-m1:location-training-ground': '训练场',
  'shinobi-m3:province-p4': '第4省',
  'shinobi-m3:province-p5': '第5省',
  'shinobi-m3:province-p6': '第6省',
  'shinobi-m3:province-p7': '第7省',
  'shinobi-m3:province-p8': '第8省',
};

const EVENT_TYPE_LABELS: Readonly<Record<string, string>> = {
  month_advanced: '月份推进',
  character_initialized: '角色初始化',
  goal_selected: '目标选择',
  activity_started: '活动开始',
  skill_progressed: '技能进展',
  travel_edge_arrived: '行程抵达',
  activity_completed: '活动完成',
  goal_cycle_completed: '目标周期完成',
  world_migrated: '世界迁移',
  world_upgraded: '世界升级',
  character_born: '角色诞生',
  parentage_established: '亲属关系建立',
  relationship_changed: '关系变化',
  relationship_effect_skipped: '关系效果跳过',
  education_started: '教育开始',
  education_progressed: '教育进展',
  education_completed: '教育完成',
  mentor_link_skipped: '导师关系跳过',
  character_died: '角色死亡',
  activity_interrupted: '活动中断',
  legacy_focus_changed: '焦点角色变更',
  contract_created: '契约创建',
  contract_accepted: '契约接受',
  contract_completed: '契约完成',
  contract_cancelled: '契约取消',
  contract_failed: '契约失败',
  contract_settled: '契约结算',
  contract_delivery_progressed: '契约交付进展',
  settlement_month_settled: '聚落月度结算',
  resources_transferred: '资源转移',
  controlled_character_changed: '受控角色变更',
  office_vacated: '职位空缺',
  office_filled: '职位任命',
  delegation_granted: '委托授权',
  delegation_revoked: '委托撤销',
  combat_encounter_started: '战斗开始',
  combat_round_resolved: '回合结算',
  combat_injury_applied: '战斗受伤',
  combat_capture_created: '俘虏形成',
  combat_encounter_resolved: '战斗结束',
  injury_recovered: '伤势恢复',
  captive_escape_succeeded: '俘虏逃脱成功',
  captive_escape_failed: '俘虏逃脱失败',
  captive_released: '俘虏释放',
  clan_leader_changed: '家族首领变更',
  conflict_avoided: '避免冲突',
  sandbox_settings_changed: '沙盒设置变更',
  training_started: '训练开始',
  free_travel_started: '自由旅行开始',
  nation_formed: '国家建立',
  knowledge_invented: '知识发明',
  ruin_discovered: '遗迹发现',
  creature_sighted: '异兽目击',
  artifact_recorded: '神器记录',
  rule_fired: '规则触发',
};

function characterTemplateName(templateId: string): string | null {
  return ownLabel(CHARACTER_TEMPLATE_LABELS, templateId) ?? null;
}

function characterDisplayName(character: { readonly templateId: string; readonly characterId: string }): string {
  return characterTemplateName(character.templateId) ?? `角色 · ${character.characterId.slice(-6)}`;
}

function locationLabel(locationId: string): string {
  return ownLabel(LOCATION_LABELS, locationId) ?? '未知地点';
}

function professionLabel(professionId: string | null): string | null {
  if (professionId === null) return null;
  return ownLabel(PROFESSION_LABELS, professionId) ?? '未知职业';
}

function eventTypeLabel(event: UiReadArchiveEvent): string {
  if (event.type === 'world_upgraded') {
    const payload = (event as { readonly payload?: unknown }).payload;
    if (isRecord(payload) && payload.targetOrigin === 'new') return '世界创建';
  }
  return ownLabel(EVENT_TYPE_LABELS, event.type) ?? '事件记录';
}

function healthSummary(
  state: UiReadSourceState,
  characterId: string,
): UiReadHealthSummaryDto {
  const entry = state.healthByCharacterId[characterId];
  if (entry === undefined) return { vitality: 0, energy: 0, injuryCount: 0, captive: false };
  return {
    vitality: entry.vitality,
    energy: entry.energy,
    injuryCount: entry.injuries.length,
    captive: entry.captivity !== null,
  };
}

type CharacterRecord = UiReadSourceState['characters'][number];

function activityLabelFor(state: UiReadSourceState, character: CharacterRecord): string | null {
  if (character.activeActivityId === null) return null;
  const activity = state.activities.find((entry) => entry.activityId === character.activeActivityId);
  if (activity === undefined) return '进行中';
  if (activity.kind === 'train') return '训练';
  if (activity.kind === 'travel') return '旅行';
  if (activity.kind === 'teach') return '教学';
  return '进行中';
}

function toPersonSummary(state: UiReadSourceState, character: CharacterRecord): UiReadPersonSummaryDto {
  return {
    characterId: character.characterId,
    name: characterDisplayName(character),
    ageMonths: character.ageMonths,
    lifeStatus: character.status === 'living' ? 'living' : 'deceased',
    locationId: character.locationId,
    locationName: locationLabel(character.locationId),
    professionId: character.professionId,
    professionLabel: professionLabel(character.professionId),
    health: healthSummary(state, character.characterId),
  };
}

function participantCharacterIds(event: UiReadArchiveEvent): readonly string[] {
  const raw = (event as { readonly participants?: unknown }).participants;
  if (!Array.isArray(raw)) return [];
  const ids = new Set<string>();
  for (const participant of raw) {
    if (typeof participant === 'string') {
      ids.add(participant);
      continue;
    }
    if (isRecord(participant) && participant.kind === 'character' && typeof participant.id === 'string') {
      ids.add(participant.id);
    }
  }
  return [...ids].sort(compareStableIds);
}

function eventPayload(event: UiReadArchiveEvent): Record<string, unknown> {
  const payload = (event as { readonly payload?: unknown }).payload;
  return isRecord(payload) ? payload : {};
}

function payloadCharacterName(state: UiReadSourceState, payload: Record<string, unknown>, key: string): string | null {
  const id = payload[key];
  if (typeof id !== 'string') return null;
  const character = state.characters.find((entry) => entry.characterId === id);
  return character === undefined ? null : characterDisplayName(character);
}

function eventDetail(event: UiReadArchiveEvent, state: UiReadSourceState): string {
  const payload = eventPayload(event);
  const name = payloadCharacterName(state, payload, 'characterId')
    ?? payloadCharacterName(state, payload, 'actingCharacterId')
    ?? payloadCharacterName(state, payload, 'leaderId');
  if (event.type === 'character_died') {
    const cause = payload.cause === 'combat' ? '战伤' : '寿终';
    return name === null ? `第 ${event.monthIndex} 月 · 角色去世（${cause}）` : `第 ${event.monthIndex} 月 · ${name} 去世（${cause}）`;
  }
  if (event.type === 'character_born') {
    return name === null ? `第 ${event.monthIndex} 月 · 新生命诞生` : `第 ${event.monthIndex} 月 · ${name} 出生`;
  }
  if (event.type === 'character_initialized') {
    return name === null ? `第 ${event.monthIndex} 月 · 角色登场` : `第 ${event.monthIndex} 月 · ${name} 登场`;
  }
  if (event.type === 'training_started') {
    return name === null ? `第 ${event.monthIndex} 月 · 开始训练` : `第 ${event.monthIndex} 月 · ${name} 开始训练`;
  }
  if (event.type === 'free_travel_started') {
    return name === null ? `第 ${event.monthIndex} 月 · 开始旅行` : `第 ${event.monthIndex} 月 · ${name} 开始旅行`;
  }
  if (event.type === 'rule_fired') {
    return `第 ${event.monthIndex} 月 · 规则触发`;
  }
  return name === null ? `第 ${event.monthIndex} 月` : `第 ${event.monthIndex} 月 · ${name}`;
}

function toNarrativeEvent(event: UiReadArchiveEvent, state: UiReadSourceState): UiReadNarrativeEventDto {
  return {
    eventId: event.id,
    sequence: event.sequence,
    month: event.monthIndex,
    type: event.type,
    title: eventTypeLabel(event),
    detail: eventDetail(event, state),
    characterIds: participantCharacterIds(event),
  };
}

function copyScope(scope: UiReadEngineScope): UiReadEngineScope {
  return { engine: scope.engine, worldId: scope.worldId, branchId: scope.branchId };
}

function requireNonNegativeInt(value: number, field: string): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new UiReadQueryError(field, `${field} must be a non-negative integer`);
  }
}

function requirePage(page: number, pageSize: number): void {
  requireNonNegativeInt(page, 'page');
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > UI_READ_MAX_PAGE_SIZE) {
    throw new UiReadQueryError('pageSize', `pageSize must be an integer between 1 and ${UI_READ_MAX_PAGE_SIZE}`);
  }
}

function requireOptionalMonth(value: number | undefined, field: string): void {
  if (value === undefined) return;
  if (!Number.isInteger(value) || value < 0 || value > MAX_MONTH_INDEX) {
    throw new UiReadQueryError(field, `${field} must be an integer between 0 and ${MAX_MONTH_INDEX}`);
  }
}

function requireOptionalToken(value: string | undefined, field: string, maxLength: number): void {
  if (value === undefined) return;
  if (typeof value !== 'string' || value.length === 0 || value.length > maxLength) {
    throw new UiReadQueryError(field, `${field} must be a non-empty string of at most ${maxLength} characters`);
  }
}

/** Pure dashboard projection (most recent 50 events, newest first). */
export function projectDashboard(source: UiReadSource): UiReadDashboardDto {
  const { state, history } = source;
  const controlledCharacterId = state.politics.controlledCharacterId;
  const controlled = controlledCharacterId === null
    ? undefined
    : state.characters.find((character) => character.characterId === controlledCharacterId);
  const livingCharacters = state.characters.filter((character) => character.status === 'living').length;
  const settlementPopulation = state.economy.settlements.reduce(
    (sum, settlement) => sum + settlement.population,
    0,
  );
  const recentEvents = [...history]
    .sort((left, right) => {
      if (left.sequence !== right.sequence) return right.sequence - left.sequence;
      return compareStableIds(left.id, right.id);
    })
    .slice(0, UI_READ_DASHBOARD_RECENT_EVENTS_LIMIT)
    .map((event) => toNarrativeEvent(event, state));
  return {
    scope: copyScope(source.scope),
    revision: source.revision,
    month: state.clock.monthIndex,
    controlledCharacterId,
    controlledCharacter: controlled === undefined ? null : toPersonSummary(state, controlled),
    controlledActivityLabel: controlled === undefined ? null : activityLabelFor(state, controlled),
    population: {
      livingCharacters,
      totalCharacters: state.characters.length,
      settlementPopulation,
    },
    recentEvents,
    archiveGap: {
      archiveFloor: state.archiveFloorSequence,
      legacyUnavailable: state.legacyEventsUnavailable,
      complete: state.legacyEventsUnavailable === 0,
    },
  };
}

/** Pure people page projection with stable name/id ordering. */
export function projectPeople(source: UiReadSource, query: UiReadPeoplePageQuery): UiReadPeoplePageDto {
  requirePage(query.page, query.pageSize);
  if (query.search !== undefined && (typeof query.search !== 'string' || query.search.length > 128)) {
    throw new UiReadQueryError('search', 'search must be a string of at most 128 characters');
  }
  if (query.aliveOnly !== undefined && typeof query.aliveOnly !== 'boolean') {
    throw new UiReadQueryError('aliveOnly', 'aliveOnly must be a boolean');
  }
  const search = query.search?.trim().toLowerCase() ?? '';
  const aliveOnly = query.aliveOnly === true;
  const summaries = source.state.characters.map((character) => toPersonSummary(source.state, character));
  const filtered = summaries
    .filter((summary) => !aliveOnly || summary.lifeStatus === 'living')
    .filter((summary) => search.length === 0
      || summary.name.toLowerCase().includes(search)
      || summary.locationName.toLowerCase().includes(search)
      || (summary.professionLabel ?? '').toLowerCase().includes(search))
    .sort((left, right) => {
      const byName = compareStableIds(left.name, right.name);
      if (byName !== 0) return byName;
      return compareStableIds(left.characterId, right.characterId);
    });
  const start = query.page * query.pageSize;
  const items = filtered.slice(start, start + query.pageSize);
  return {
    scope: copyScope(source.scope),
    revision: source.revision,
    page: query.page,
    pageSize: query.pageSize,
    total: filtered.length,
    hasNext: start + items.length < filtered.length,
    items,
  };
}

function developerDetails(state: UiReadSourceState, character: CharacterRecord): UiReadPersonDeveloperDto {
  const genes: Record<string, readonly [number, number]> = {};
  for (const [key, value] of Object.entries(character.heritableTraits)) {
    genes[key] = [value[0], value[1]];
  }
  const attributes: Record<string, number> = { ...character.attributes };
  const skills: Record<string, { readonly xp: number }> = {};
  for (const [skillId, value] of Object.entries(character.skills)) {
    skills[skillId] = { xp: value.xp };
  }
  const utility: UiReadPersonUtilityDto[] = [];
  for (const goal of state.goals) {
    if (goal.actorId !== character.characterId) continue;
    utility.push({
      kind: 'goal',
      id: goal.goalId,
      score: goal.progress,
      month: goal.createdMonthIndex,
    });
  }
  if (character.activeActivityId !== null) {
    const activity = state.activities.find((entry) => entry.activityId === character.activeActivityId);
    if (activity !== undefined) {
      utility.push({
        kind: 'action',
        id: activity.activityId,
        score: activity.progress,
        month: activity.startMonthIndex,
      });
    }
  }
  return {
    goalIds: [...character.goalIds],
    genes,
    utility,
    attributes,
    skills,
    aptitudeBP: character.aptitudeBP,
  };
}

/** Pure person detail projection; missing character yields null. */
export function projectPerson(
  source: UiReadSource,
  characterId: string,
  options: UiReadPersonDetailOptions,
): UiReadPersonDetailDto | null {
  if (typeof characterId !== 'string' || characterId.length === 0 || characterId.length > 64) {
    throw new UiReadQueryError('characterId', 'characterId must be a non-empty string of at most 64 characters');
  }
  if (typeof options.developer !== 'boolean') {
    throw new UiReadQueryError('developer', 'developer must be a boolean');
  }
  const character = source.state.characters.find((entry) => entry.characterId === characterId);
  if (character === undefined) return null;
  return {
    scope: copyScope(source.scope),
    revision: source.revision,
    characterId: character.characterId,
    name: characterDisplayName(character),
    ageMonths: character.ageMonths,
    lifeStatus: character.status === 'living' ? 'living' : 'deceased',
    deathMonth: character.deathMonthIndex ?? null,
    deathCause: character.deathCause ?? null,
    locationId: character.locationId,
    locationName: locationLabel(character.locationId),
    professionId: character.professionId,
    professionLabel: professionLabel(character.professionId),
    health: healthSummary(source.state, character.characterId),
    activityLabel: activityLabelFor(source.state, character),
    developer: options.developer ? developerDetails(source.state, character) : null,
  };
}

function eventMatchesCharacter(event: UiReadArchiveEvent, characterId: string): boolean {
  if (participantCharacterIds(event).includes(characterId)) return true;
  const payload = eventPayload(event);
  for (const value of Object.values(payload)) {
    if (value === characterId) return true;
  }
  return false;
}

/** Pure chronicle projection over the complete archived history (never `state.events`). */
export function projectChronicle(
  source: UiReadSource,
  query: UiReadChroniclePageQuery,
): UiReadChroniclePageDto {
  requirePage(query.page, query.pageSize);
  requireOptionalMonth(query.monthFrom, 'monthFrom');
  requireOptionalMonth(query.monthTo, 'monthTo');
  if (query.monthFrom !== undefined && query.monthTo !== undefined && query.monthFrom > query.monthTo) {
    throw new UiReadQueryError('monthFrom', 'monthFrom must not exceed monthTo');
  }
  requireOptionalToken(query.characterId, 'characterId', 64);
  requireOptionalToken(query.type, 'type', 64);
  const monthFrom = query.monthFrom;
  const monthTo = query.monthTo;
  const characterId = query.characterId;
  const type = query.type;
  const filtered = [...source.history]
    .filter((event) => {
      if (monthFrom !== undefined && event.monthIndex < monthFrom) return false;
      if (monthTo !== undefined && event.monthIndex > monthTo) return false;
      if (characterId !== undefined && !eventMatchesCharacter(event, characterId)) return false;
      if (type !== undefined && event.type !== type) return false;
      return true;
    })
    .sort((left, right) => {
      if (left.sequence !== right.sequence) return left.sequence - right.sequence;
      return compareStableIds(left.id, right.id);
    });
  const start = query.page * query.pageSize;
  const pageEvents = filtered.slice(start, start + query.pageSize);
  return {
    scope: copyScope(source.scope),
    revision: source.revision,
    page: query.page,
    pageSize: query.pageSize,
    total: filtered.length,
    hasNext: start + pageEvents.length < filtered.length,
    monthFrom: monthFrom ?? null,
    monthTo: monthTo ?? null,
    characterId: characterId ?? null,
    type: type ?? null,
    archiveFloor: source.state.archiveFloorSequence,
    legacyUnavailable: source.state.legacyEventsUnavailable,
    items: pageEvents.map((event) => toNarrativeEvent(event, source.state)),
  };
}

/**
 * Single narrow point for native civics query rows over the shared M6/M9
 * slice (same pattern as `m8Queries.ts`). The six M6 query producers read
 * only fields both engines share (`civics`, `politics`, `economy`,
 * `characters`, `clock`, pinned content); the sidecar test proves engine-only
 * fields never affect the output.
 */
function worldQueries(state: UiReadSourceState): UiReadWorldQueries {
  const m6State = state as unknown as M6WorldState;
  return {
    nations: listNations(m6State),
    settlementsCivics: listSettlementsCivics(m6State),
    institutions: listInstitutions(m6State),
    knowledge: listKnowledge(m6State),
    research: listResearch(m6State),
    wars: listWars(m6State),
  };
}

/**
 * Pure `world` projection: state copy at the source revision without
 * `events` or `commandLog`, plus native civics query rows for the same
 * revision. Never mutates or re-reads storage.
 */
export function projectWorld(
  source: UiReadSource<UiReadSourceState & { readonly content?: unknown }>,
): UiReadWorldDto {
  const raw = source.state as unknown as Record<string, unknown>;
  const state: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'events' || key === 'commandLog') continue;
    state[key] = value;
  }
  return {
    scope: copyScope(source.scope),
    revision: source.revision,
    state,
    queries: worldQueries(source.state),
  };
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function validatePersonSummary(value: unknown, path: string): string | null {
  if (!isRecord(value)) return `${path} must be an object`;
  if (typeof value.characterId !== 'string' || value.characterId.length === 0) return `${path}.characterId must be a string`;
  if (typeof value.name !== 'string') return `${path}.name must be a string`;
  if (!isNonNegativeInt(value.ageMonths)) return `${path}.ageMonths must be a non-negative integer`;
  if (value.lifeStatus !== 'living' && value.lifeStatus !== 'deceased') return `${path}.lifeStatus is invalid`;
  if (typeof value.locationId !== 'string' || typeof value.locationName !== 'string') return `${path}.location fields are invalid`;
  if (!(value.professionId === null || typeof value.professionId === 'string')) return `${path}.professionId is invalid`;
  if (!(value.professionLabel === null || typeof value.professionLabel === 'string')) return `${path}.professionLabel is invalid`;
  const health = value.health;
  if (!isRecord(health)
    || !isNonNegativeInt(health.vitality)
    || !isNonNegativeInt(health.energy)
    || !isNonNegativeInt(health.injuryCount)
    || typeof health.captive !== 'boolean') {
    return `${path}.health is invalid`;
  }
  return null;
}

function validateNarrativeEvent(value: unknown, path: string): string | null {
  if (!isRecord(value)) return `${path} must be an object`;
  if (typeof value.eventId !== 'string' || typeof value.sequence !== 'number' || typeof value.month !== 'number') {
    return `${path} identity fields are invalid`;
  }
  if (typeof value.type !== 'string' || typeof value.title !== 'string' || typeof value.detail !== 'string') {
    return `${path} narrative fields are invalid`;
  }
  if (!Array.isArray(value.characterIds) || !value.characterIds.every((id) => typeof id === 'string')) {
    return `${path}.characterIds is invalid`;
  }
  return null;
}

function validateScopeRevision(value: Record<string, unknown>, path: string): string | null {
  const scope = value.scope;
  if (!isRecord(scope)
    || !(UI_READ_ENGINES as readonly unknown[]).includes(scope.engine)
    || typeof scope.worldId !== 'string' || typeof scope.branchId !== 'string') {
    return `${path}.scope is invalid`;
  }
  if (!isNonNegativeInt(value.revision)) return `${path}.revision is invalid`;
  return null;
}

const WORLD_QUERY_KEYS = [
  'nations',
  'settlementsCivics',
  'institutions',
  'knowledge',
  'research',
  'wars',
] as const;

function validateWorldQueries(value: unknown): string | null {
  if (!isRecord(value)) return 'world.queries must be an object';
  for (const key of WORLD_QUERY_KEYS) {
    if (!Array.isArray(value[key])) return `world.queries.${key} must be an array`;
  }
  return null;
}

function isWireChanceBP(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 10_000;
}

function validateWireOdds(value: unknown): string | null {
  if (!isRecord(value)) return 'preflight.odds must be an object';
  if (value.kind === 'none' || value.kind === 'multi-step') return null;
  if (value.kind === 'chance') {
    if (!isWireChanceBP(value.chanceBP)) return 'preflight.odds.chanceBP must be an integer in 0..10000';
    return null;
  }
  if (value.kind === 'outcomes') {
    if (!Array.isArray(value.outcomes) || value.outcomes.length === 0) {
      return 'preflight.odds.outcomes must be a non-empty array';
    }
    const seen = new Set<string>();
    for (const entry of value.outcomes) {
      if (!isRecord(entry)) return 'preflight.odds.outcomes entries must be objects';
      if (typeof entry.outcome !== 'string' || entry.outcome.length === 0) {
        return 'preflight.odds.outcomes[].outcome must be a non-empty string';
      }
      if (!isWireChanceBP(entry.chanceBP)) return 'preflight.odds.outcomes[].chanceBP must be an integer in 0..10000';
      if (seen.has(entry.outcome)) return 'preflight.odds.outcomes[].outcome must be unique';
      seen.add(entry.outcome);
    }
    return null;
  }
  return 'preflight.odds.kind is invalid';
}

function validatePreflight(value: Record<string, unknown>): string | null {
  if (!isNonNegativeInt(value.revision)) return 'preflight.revision is invalid';
  if (value.status !== 'allowed' && value.status !== 'rejected') return 'preflight.status is invalid';
  if (value.code !== null && (typeof value.code !== 'string' || value.code.length === 0)) {
    return 'preflight.code is invalid';
  }
  if (value.status === 'allowed' && value.code !== null) return 'preflight allowed verdict must have a null code';
  if (value.status === 'rejected' && typeof value.code !== 'string') return 'preflight rejected verdict must have a code';
  if (!('caution' in value)) return 'preflight.caution is required';
  if (value.caution !== null && !(WIRE_CAUTIONS as readonly unknown[]).includes(value.caution)) {
    return 'preflight.caution is invalid';
  }
  const oddsIssue = validateWireOdds(value.odds);
  if (oddsIssue !== null) return oddsIssue;
  if (value.status === 'rejected' && value.caution !== null) {
    return 'preflight rejected verdict must have a null caution';
  }
  if (value.status === 'rejected' && (value.odds as WireOdds).kind !== 'none') {
    return 'preflight rejected verdict must have no odds';
  }
  return null;
}

/** Runtime DTO shape validation for `ui.read.v1` response values (fail-closed). */
export function validateUiReadValue(kind: UiReadValueKind, value: unknown): UiReadValueValidation {
  if (kind === 'person') {
    if (value === null) return { ok: true };
    if (!isRecord(value)) return { ok: false, message: 'person value must be an object or null' };
    const base = validateScopeRevision(value, 'person');
    if (base !== null) return { ok: false, message: base };
    const summary = validatePersonSummary(value, 'person');
    if (summary !== null) return { ok: false, message: summary };
    if (!(value.deathMonth === null || isNonNegativeInt(value.deathMonth))) {
      return { ok: false, message: 'person.deathMonth is invalid' };
    }
    if (!(value.deathCause === null || value.deathCause === 'age' || value.deathCause === 'combat')) {
      return { ok: false, message: 'person.deathCause is invalid' };
    }
    if (!(value.activityLabel === null || typeof value.activityLabel === 'string')) {
      return { ok: false, message: 'person.activityLabel is invalid' };
    }
    if (!(value.developer === null || isRecord(value.developer))) {
      return { ok: false, message: 'person.developer is invalid' };
    }
    return { ok: true };
  }
  if (!isRecord(value)) return { ok: false, message: `${kind} value must be an object` };
  if (kind === 'preflight') {
    const preflightIssue = validatePreflight(value);
    if (preflightIssue !== null) return { ok: false, message: preflightIssue };
    return { ok: true };
  }
  const base = validateScopeRevision(value, kind);
  if (base !== null) return { ok: false, message: base };
  if (kind === 'world') {
    const state = value.state;
    if (!isRecord(state)) return { ok: false, message: 'world.state must be an object' };
    if ('events' in state) return { ok: false, message: 'world.state must not contain events' };
    if ('commandLog' in state) return { ok: false, message: 'world.state must not contain commandLog' };
    const queryIssue = validateWorldQueries(value.queries);
    if (queryIssue !== null) return { ok: false, message: queryIssue };
    return { ok: true };
  }
  if (kind === 'dashboard') {
    if (!isNonNegativeInt(value.month)) return { ok: false, message: 'dashboard.month is invalid' };
    if (!(value.controlledCharacterId === null || typeof value.controlledCharacterId === 'string')) {
      return { ok: false, message: 'dashboard.controlledCharacterId is invalid' };
    }
    if (!(value.controlledCharacter === null || isRecord(value.controlledCharacter))) {
      return { ok: false, message: 'dashboard.controlledCharacter is invalid' };
    }
    if (!(value.controlledActivityLabel === null || typeof value.controlledActivityLabel === 'string')) {
      return { ok: false, message: 'dashboard.controlledActivityLabel is invalid' };
    }
    const population = value.population;
    if (!isRecord(population)
      || !isNonNegativeInt(population.livingCharacters)
      || !isNonNegativeInt(population.totalCharacters)
      || !isNonNegativeInt(population.settlementPopulation)) {
      return { ok: false, message: 'dashboard.population is invalid' };
    }
    if (!Array.isArray(value.recentEvents) || value.recentEvents.length > UI_READ_DASHBOARD_RECENT_EVENTS_LIMIT) {
      return { ok: false, message: 'dashboard.recentEvents is invalid' };
    }
    for (let index = 0; index < value.recentEvents.length; index += 1) {
      const issue = validateNarrativeEvent(value.recentEvents[index], `dashboard.recentEvents[${index}]`);
      if (issue !== null) return { ok: false, message: issue };
    }
    const gap = value.archiveGap;
    if (!isRecord(gap)
      || !isNonNegativeInt(gap.archiveFloor)
      || !isNonNegativeInt(gap.legacyUnavailable)
      || typeof gap.complete !== 'boolean') {
      return { ok: false, message: 'dashboard.archiveGap is invalid' };
    }
    return { ok: true };
  }
  if (!isNonNegativeInt(value.page) || !isNonNegativeInt(value.pageSize)
    || value.pageSize < 1 || value.pageSize > UI_READ_MAX_PAGE_SIZE) {
    return { ok: false, message: `${kind} paging is invalid` };
  }
  if (!isNonNegativeInt(value.total) || typeof value.hasNext !== 'boolean') {
    return { ok: false, message: `${kind} total/hasNext is invalid` };
  }
  if (kind === 'people') {
    if (!Array.isArray(value.items)) return { ok: false, message: 'people.items must be an array' };
    for (let index = 0; index < value.items.length; index += 1) {
      const issue = validatePersonSummary(value.items[index], `people.items[${index}]`);
      if (issue !== null) return { ok: false, message: issue };
    }
    return { ok: true };
  }
  // chronicle
  if (!(value.monthFrom === null || isNonNegativeInt(value.monthFrom))
    || !(value.monthTo === null || isNonNegativeInt(value.monthTo))
    || !(value.characterId === null || typeof value.characterId === 'string')
    || !(value.type === null || typeof value.type === 'string')
    || !isNonNegativeInt(value.archiveFloor)
    || !isNonNegativeInt(value.legacyUnavailable)) {
    return { ok: false, message: 'chronicle filters/archive gap are invalid' };
  }
  if (!Array.isArray(value.items)) return { ok: false, message: 'chronicle.items must be an array' };
  for (let index = 0; index < value.items.length; index += 1) {
    const issue = validateNarrativeEvent(value.items[index], `chronicle.items[${index}]`);
    if (issue !== null) return { ok: false, message: issue };
  }
  return { ok: true };
}

export type { M6ArchiveEvent, M6WorldState, M9ArchiveEvent, M9WorldState };
