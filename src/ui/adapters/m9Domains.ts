/**
 * M11 M9 domain DTO builders (design §5.6, §7, D59). Pure projections.
 *
 * M9 is the "standard and legacy" profile: only mystery intents, start
 * selection, developer birth, snapshots/branches/mods are engine-executable.
 * The shared career/civilization domains (`map`, `skills`, `contracts`,
 * `combat`, `family`, `nations`) are read-only here: objective data is shown,
 * every action is disabled with a zh-CN reason, and no selectable option array
 * is fabricated (architect ruling #1176).
 */
import {
  m5ContractObjectiveLabel,
  m5ContractRewardLabel,
  m5ContractStatusLabel,
  M5_STANDARD_LIFESPAN_SCALE_BP,
  M5_TEACHER_MIN_XP,
} from '../../app/m5App';
import {
  localizeProfessionId,
  localizeResourceId,
  localizeSkillId,
} from '../../app/localization';
import {
  m6AdjacentProvinces,
  m6BlueprintChoices,
  m6BlueprintRequirement,
  m6BlueprintUpkeepText,
  m6CharacterDisplayName,
  m6KnowledgeResearchRequirement,
  m6RankSuccessionHeirs,
  m6TrainingSkillOptions,
  m6TravelDestinationOptions,
  type M6ViewData,
} from '../../app/m6App';
import {
  localizeM6BlueprintName,
  localizeM6ClanId,
  localizeM6InstitutionName,
  localizeM6KnowledgeName,
  localizeM6NationName,
  localizeM6ProjectName,
  localizeM6ProvinceId,
  localizeM6RoleSlot,
  localizeM6SettlementId,
  localizeM6Text,
  localizeM6WarName,
  type M6UiTextKey,
} from '../../app/m6Localization';
import {
  m7BirthTemplateOptions,
  m7BreakPactAvailability,
  m7CharacterDisplayName,
  m7ConfrontCreatureAvailability,
  m7EnterRealmAvailability,
  m7ExploreRuinAvailability,
  m7LeaveRealmAvailability,
  m7PatronLabel,
  m7RefLabel,
  m7TransferArtifactAvailability,
  type M7ViewData,
} from '../../app/m7App';
import {
  localizeM7ArtifactName,
  localizeM7ArtifactStatus,
  localizeM7AwakenedStatus,
  localizeM7CapabilityName,
  localizeM7CreatureName,
  localizeM7CreatureStatus,
  localizeM7EndReason,
  localizeM7PathName,
  localizeM7PactKindName,
  localizeM7RealmName,
  localizeM7RealmStatus,
  localizeM7RuinName,
  localizeM7RuinOutcome,
  localizeM7RuinStatus,
  localizeM7TitheResource,
  localizeM7Trigger,
} from '../../app/m7Localization';
import {
  m8CharacterDisplayName,
  m8HistoricalStartOptions,
  type M8ViewData,
} from '../../app/m8App';
import {
  localizeM8LegendsKey,
  localizeM8LegendsKind,
  localizeM8Text,
} from '../../app/m8Localization';
import { localizeM9Text } from '../../app/m9Localization';
import type {
  DomainActionDto,
  DomainDto,
  DomainKind,
  DomainOptionDto,
  DomainQuery,
  DomainTargetDto,
} from '../domains';
import type { HistoricalStartMonths, SessionScope } from '../model';

/** M9 state is the M8-compatible superset; the worker `world` read supplies it. */
export type M9DomainState = M8ViewData['state'];

export type M9WorldQueries = {
  readonly nations: M6ViewData['nations'];
  readonly settlementsCivics: M6ViewData['settlements'];
  readonly institutions: M6ViewData['institutions'];
  readonly knowledge: M6ViewData['knowledge'];
  readonly research: M6ViewData['research'];
  readonly wars: M6ViewData['wars'];
};

export type M9MysteryRows = {
  readonly ruins: M7ViewData['ruins'];
  readonly artifacts: M7ViewData['artifacts'];
  readonly creatures: M7ViewData['creatures'];
  readonly pacts: M7ViewData['pacts'];
  readonly realms: M7ViewData['realms'];
  readonly breakthroughs: M7ViewData['breakthroughs'];
};

export interface M9BranchInfo {
  readonly branchId: string;
  readonly label: string;
  readonly parentBranchId: string | null;
  readonly compatibility: string;
}

export interface M9SnapshotInfo {
  readonly snapshotId: string;
  readonly label: string;
  readonly branchId: string;
  readonly monthIndex: number;
}

export interface M9LegendEntrySource {
  readonly entryId: string;
  readonly kind: string;
  readonly titleKey: string;
  readonly subtitleKey: string;
  readonly firstMonthIndex: number;
  readonly eventCount: number;
}

export interface M9LegendsSource {
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
  readonly hasNext: boolean;
  readonly entries: readonly M9LegendEntrySource[];
}

export interface M9ModRow {
  readonly modId: string;
  readonly name: string;
  readonly version: string;
  readonly enabled: boolean;
  readonly mode: string;
  readonly dependencies: readonly string[];
  readonly conflicts: readonly string[];
}

export interface M9ScenarioRow {
  readonly scenarioId: string;
  readonly label: string;
  readonly modIds: readonly string[];
  readonly modClosureReady: boolean;
  readonly reason: string | null;
  readonly supportsHistorical: boolean;
}

export interface M9ValidationInfo {
  readonly ok: boolean;
  readonly code: string | null;
  readonly lines: readonly string[];
  readonly packageHash: string | null;
  readonly contentHash: string | null;
}

export interface M9DomainSource {
  readonly scope: SessionScope | null;
  readonly revision: number;
  readonly state: M9DomainState | null;
  readonly queries: M9WorldQueries;
  readonly mystery: M9MysteryRows | null;
  readonly branches: readonly M9BranchInfo[] | null;
  readonly snapshots: readonly M9SnapshotInfo[] | null;
  readonly legends: M9LegendsSource | null;
  readonly startSelectionEvent: boolean;
  readonly mods: readonly M9ModRow[] | null;
  readonly scenarios: readonly M9ScenarioRow[] | null;
  readonly pinnedModIds: readonly string[];
  readonly validation: M9ValidationInfo | null;
}

const EMPTY_QUERIES: M9WorldQueries = {
  nations: [],
  settlementsCivics: [],
  institutions: [],
  knowledge: [],
  research: [],
  wars: [],
};

export function emptyM9DomainSource(scope: SessionScope | null, revision: number): M9DomainSource {
  return {
    scope,
    revision,
    state: null,
    queries: EMPTY_QUERIES,
    mystery: null,
    branches: null,
    snapshots: null,
    legends: null,
    startSelectionEvent: false,
    mods: null,
    scenarios: null,
    pinnedModIds: [],
    validation: null,
  };
}

/** Domain-agnostic read-only reason for shared career/civilization domains. */
export const M9_SHARED_DOMAIN_READONLY_REASON =
  '「标准与传承」世界仅只读展示该资料，不提供此操作；请改用「生涯与天下」玩法。';

const M9_MODS_SESSION_REASON =
  '当前是「生涯与天下」M6 会话：模组管理仅适用于「标准与传承」世界或开始页；请返回开始页。';

const M9_PROFESSION_IDS = [
  'shinobi-m5:profession-1',
  'shinobi-m5:profession-2',
  'shinobi-m5:profession-3',
  'shinobi-m5:profession-4',
] as const;

/** Mirrors `M8_MAX_BRANCHES_PER_WORLD` / `M8_MAX_SNAPSHOTS_PER_BRANCH` (no simulation import in src/ui). */
const M9_MAX_BRANCHES = 4;
const M9_MAX_SNAPSHOTS_PER_BRANCH = 4;
const M9_HISTORICAL_START_MONTHS: readonly HistoricalStartMonths[] = [0, 60, 120, 180, 240];

const M6_KNOWLEDGE_STATUS_KEYS: Readonly<Record<string, M6UiTextKey>> = {
  known: 'm6.knowledge.statusKnown',
  unknown: 'm6.knowledge.statusUnknown',
  lost: 'm6.knowledge.statusLost',
};

const M6_INSTITUTION_STATUS_KEYS: Readonly<Record<string, M6UiTextKey>> = {
  active: 'm6.institutions.statusActive',
  declining: 'm6.institutions.statusDeclining',
};

const M6_SUCCESSION_TIER_LABELS: Readonly<Record<'descendant' | 'blood' | 'social' | 'disciple', string>> = {
  descendant: '直属后代',
  blood: '血亲',
  social: '社会子女',
  disciple: '弟子',
};

function action(kind: string, enabled: boolean, reason: string | null): DomainActionDto {
  return { kind, enabled, reason: enabled ? null : (reason ?? '当前无法执行该行动。') };
}

function readonlyAction(kind: string): DomainActionDto {
  return { kind, enabled: false, reason: M9_SHARED_DOMAIN_READONLY_REASON };
}

function base<K extends DomainKind>(source: M9DomainSource, domain: K) {
  return {
    domain,
    scope: source.scope,
    revision: source.revision,
  };
}

function emptyState(): M9DomainState {
  return {} as M9DomainState;
}

function stateOf(source: M9DomainSource): M9DomainState {
  return source.state ?? emptyState();
}

function controlledOf(state: M9DomainState) {
  const id = state.politics.controlledCharacterId;
  if (id === null) return null;
  return state.characters.find((character) => String(character.characterId) === String(id)) ?? null;
}

function controlledIdOf(state: M9DomainState): string | null {
  const id = state.politics.controlledCharacterId;
  return id === null ? null : String(id);
}

function statusLabelOf(keys: Readonly<Record<string, M6UiTextKey>>, status: string): string {
  const key = keys[status];
  return key === undefined ? '未知状态' : localizeM6Text(key);
}

function permissionLabel(permissionId: string): string {
  const separator = permissionId.indexOf(':');
  const kind = separator < 0 ? permissionId : permissionId.slice(0, separator);
  const scopeId = separator < 0 ? '' : permissionId.slice(separator + 1);
  if (kind === 'account.spend') return `动用资金（${localizeM6SettlementId(scopeId)}）`;
  if (kind === 'contract.issue') return `发布合约（${localizeM6SettlementId(scopeId)}）`;
  if (kind === 'combat.command') return `指挥交锋（${localizeM6ProvinceId(scopeId)}）`;
  return '聚落权限';
}

function officeLabelOf(state: M9DomainState, officeId: string): string {
  const office = state.politics.offices.find((entry) => entry.officeId === officeId);
  return office === undefined ? '未知职权' : `${localizeM6SettlementId(String(office.settlementId))}职权`;
}

/** D61-a/D61-b: outcome id → zh-CN label (never the raw id). */
export function m9OutcomeLabel(outcome: string): string {
  if (outcome === 'realm_trapped') return '受困';
  if (outcome === 'realm_trial_passed') return '通过试炼';
  if (outcome === 'loot' || outcome === 'lore' || outcome === 'open' || outcome === 'ward_strike') {
    return localizeM7RuinOutcome(outcome);
  }
  return '未知结果';
}

/* ------------------------------------------------------------------------- */
/* Creation                                                                  */
/* ------------------------------------------------------------------------- */

function creationDto(source: M9DomainSource) {
  const scenarios = (source.scenarios ?? []).map((scenario) => ({
    scenarioId: scenario.scenarioId,
    label: scenario.label,
    modIds: [...scenario.modIds],
    ready: scenario.modClosureReady,
    reason: scenario.modClosureReady ? null : (scenario.reason ?? '该场景的模组依赖尚未就绪。'),
  }));
  return {
    ...base(source, 'creation' as const),
    defaultProfile: 'm9' as const,
    professions: M9_PROFESSION_IDS.map((id) => ({
      id,
      label: localizeProfessionId(id),
      detail: null,
    })),
    capabilities: [
      { label: 'standard-legacy' as const, title: '标准与传承', description: '秘境探索、历史起点、传承与模组。默认玩法。' },
      { label: 'career-combat' as const, title: '生涯与天下', description: '修行、旅行、合约、交锋与俘虏。' },
      { label: 'civilization' as const, title: '文明与治理', description: '建村、机构、研究、战争与议和（与生涯共用同一 M6 世界）。' },
    ],
    historicalStarts: m8HistoricalStartOptions()
      .map((entry) => Number(entry.value))
      .filter((months): months is HistoricalStartMonths =>
        (M9_HISTORICAL_START_MONTHS as readonly number[]).includes(months))
      .map((months) => ({
        months,
        label: localizeM8Text(
          `m8.historicalStart.${months}` as Parameters<typeof localizeM8Text>[0],
        ),
      })),
    scenarios,
    targets: [] as readonly DomainTargetDto[],
    actions: [] as readonly DomainActionDto[],
  };
}

/* ------------------------------------------------------------------------- */
/* Shared read-only career / civilization domains (M9)                       */
/* ------------------------------------------------------------------------- */

function mapDto(source: M9DomainSource) {
  const state = stateOf(source);
  const controlled = controlledOf(state);
  const controlledProvinceId = controlled === null ? null : String(controlled.locationId);
  const provinces = m6TravelDestinationOptions().map((option) => ({
    id: option.value,
    label: option.label,
    selected: option.value === controlledProvinceId,
    controlledPresent: option.value === controlledProvinceId,
    livingCharacters: state.characters.filter((character) =>
      character.status === 'living' && String(character.locationId) === option.value).length,
    adjacentProvinceIds: m6AdjacentProvinces(option.value),
  }));
  return {
    ...base(source, 'map' as const),
    targets: provinces.map((province) => ({
      kind: 'province',
      id: province.id,
      label: province.label,
    } satisfies DomainTargetDto)),
    actions: [
      readonlyAction('start_free_travel'),
      readonlyAction('start_travel'),
    ],
    provinces,
    controlledProvinceId,
    activeTravel: null,
  };
}

function skillsDto(source: M9DomainSource) {
  const state = stateOf(source);
  const controlled = controlledOf(state);
  const skills = controlled === null
    ? []
    : Object.entries(controlled.skills)
      .map(([skillId, entry]) => ({
        id: skillId,
        label: localizeSkillId(skillId),
        xp: (entry as { readonly xp: number }).xp,
        known: true,
      }))
      .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
  return {
    ...base(source, 'skills' as const),
    targets: skills.map((skill) => ({
      kind: 'skill',
      id: skill.id,
      label: skill.label,
    } satisfies DomainTargetDto)),
    actions: [
      readonlyAction('start_training'),
      readonlyAction('start_teaching'),
    ],
    profession: controlled?.professionId != null && controlled.professionId !== null
      ? { id: controlled.professionId, label: localizeProfessionId(controlled.professionId) }
      : null,
    skills,
    controlledActivity: null,
    teachingMinXp: M5_TEACHER_MIN_XP,
    knowledgeIds: source.queries.knowledge.map((entry) => entry.knowledgeId).sort(),
  };
}

function contractsDto(source: M9DomainSource) {
  const state = stateOf(source);
  const contracts = state.contracts.map((contract) => {
    const objective = contract.objective.kind === 'reach_province'
      ? { kind: 'reach_province' as const, targetProvinceId: String(contract.objective.targetProvinceId) }
      : {
        kind: 'deliver_resource' as const,
        resourceId: String(contract.objective.resourceId),
        quantity: contract.objective.quantity,
        destinationAccountId: String(contract.objective.destinationAccountId),
      };
    const viewContract = {
      contractId: String(contract.contractId),
      status: contract.status as 'open' | 'accepted' | 'completed' | 'failed' | 'cancelled',
      objective,
      deadlineMonthIndex: contract.deadlineMonthIndex,
      rewardResourceId: String(contract.rewardResourceId),
      rewardQuantity: contract.rewardQuantity,
    };
    return {
      contractId: viewContract.contractId,
      status: viewContract.status,
      statusLabel: m5ContractStatusLabel(viewContract.status),
      objective,
      objectiveLabel: m5ContractObjectiveLabel(viewContract),
      deadlineMonthIndex: contract.deadlineMonthIndex,
      rewardResourceId: viewContract.rewardResourceId,
      rewardQuantity: contract.rewardQuantity,
      rewardLabel: m5ContractRewardLabel(viewContract),
    };
  });
  const accountMap = new Map<string, { accountId: string; label: string; balances: { resourceId: string; label: string; quantity: number }[] }>();
  for (const account of state.economy.accounts) {
    const key = String(account.accountId);
    const label = account.kind === 'settlement'
      ? `${localizeM6SettlementId(String(account.settlementId))} · ${localizeResourceId(String(account.resourceId))}`
      : `托管账户 · ${localizeResourceId(String(account.resourceId))}`;
    const balance = {
      resourceId: String(account.resourceId),
      label: localizeResourceId(String(account.resourceId)),
      quantity: account.balance,
    };
    const existing = accountMap.get(key);
    if (existing === undefined) accountMap.set(key, { accountId: key, label, balances: [balance] });
    else existing.balances.push(balance);
  }
  return {
    ...base(source, 'contracts' as const),
    targets: contracts.map((contract) => ({
      kind: 'contract',
      id: contract.contractId,
      label: `${contract.objectiveLabel}（${contract.statusLabel}）`,
    } satisfies DomainTargetDto)),
    actions: [
      readonlyAction('create_contract'),
      readonlyAction('accept_contract'),
      readonlyAction('cancel_contract'),
      readonlyAction('transfer_resources'),
    ],
    controlledCharacterId: controlledIdOf(state),
    contracts,
    accounts: [...accountMap.values()].sort((left, right) => (left.accountId < right.accountId ? -1 : 1)),
  };
}

function combatDto(source: M9DomainSource) {
  const state = stateOf(source);
  const controlled = controlledOf(state);
  const livingPeers = controlled === null
    ? []
    : state.characters.filter((character) =>
      character.status === 'living' && String(character.characterId) !== String(controlled.characterId));
  return {
    ...base(source, 'combat' as const),
    targets: livingPeers.map((character) => ({
      kind: 'character',
      id: String(character.characterId),
      label: m6CharacterDisplayName(state, String(character.characterId)),
      detail: localizeM6ProvinceId(String(character.locationId)),
    } satisfies DomainTargetDto)),
    actions: [
      readonlyAction('start_combat'),
      readonlyAction('avoid_conflict'),
      readonlyAction('attempt_escape'),
      readonlyAction('release_captive'),
    ],
    monthIndex: state.clock.monthIndex,
    // M9 offers no arena and no strike technique: both required fields are null.
    arenaId: null as string | null,
    strikeTechniqueId: null as string | null,
    // M9 has no combat concept: no fightable candidate is fabricated.
    allies: [] as readonly never[],
    opponents: [] as readonly never[],
    captives: [] as readonly never[],
  };
}

function familyDto(source: M9DomainSource) {
  const state = stateOf(source);
  const controlledId = controlledIdOf(state);
  const activeClanIds = new Set(
    state.politics.clanMemberships
      .filter((membership) => String(membership.characterId) === controlledId && membership.status === 'active')
      .map((membership) => membership.clanId),
  );
  const kin = controlledId === null
    ? []
    : state.politics.clanMemberships
      .filter((membership) => activeClanIds.has(membership.clanId)
        && membership.status === 'active'
        && String(membership.characterId) !== controlledId)
      .map((membership) => {
        const character = state.characters.find((entry) => String(entry.characterId) === String(membership.characterId));
        return {
          characterId: String(membership.characterId),
          label: m6CharacterDisplayName(state, String(membership.characterId)),
          relation: localizeM6ClanId(membership.clanId),
          status: character?.status === 'living' ? 'living' as const : 'deceased' as const,
        };
      });
  const succession = controlledId === null
    ? []
    : m6RankSuccessionHeirs(
      state as unknown as Parameters<typeof m6RankSuccessionHeirs>[0],
      controlledId as unknown as Parameters<typeof m6RankSuccessionHeirs>[1],
    )
      .map((candidate, index) => ({
        characterId: String(candidate.characterId),
        label: m6CharacterDisplayName(state, String(candidate.characterId)),
        order: index + 1,
        tier: M6_SUCCESSION_TIER_LABELS[candidate.tier],
      }));
  const clans = state.politics.clans.map((clan) => ({
    clanId: clan.clanId,
    label: localizeM6ClanId(clan.clanId),
    leaderCharacterId: clan.leaderCharacterId === null ? null : String(clan.leaderCharacterId),
    leaderLabel: clan.leaderCharacterId === null
      ? null
      : m6CharacterDisplayName(state, String(clan.leaderCharacterId)),
    activeMemberCount: state.politics.clanMemberships.filter((membership) =>
      membership.clanId === clan.clanId && membership.status === 'active').length,
  }));
  const delegations = state.politics.delegations.map((delegation) => ({
    delegationId: delegation.delegationId,
    officeId: delegation.officeId,
    officeLabel: officeLabelOf(state, delegation.officeId),
    delegateCharacterId: String(delegation.delegateId),
    delegateLabel: m6CharacterDisplayName(state, String(delegation.delegateId)),
    permissions: [...delegation.permissions],
    permissionLabels: delegation.permissions.map(permissionLabel),
    // M9 never grants or revokes delegations: revoke is always unavailable.
    canRevoke: false,
    expiresMonthIndex: delegation.expiresMonthIndex,
  }));
  return {
    ...base(source, 'family' as const),
    targets: delegations.map((delegation) => ({
      kind: 'delegation',
      id: delegation.delegationId,
      label: `${delegation.officeLabel} → ${delegation.delegateLabel}`,
    } satisfies DomainTargetDto)),
    actions: [
      readonlyAction('set_delegation'),
      readonlyAction('revoke_delegation'),
    ],
    controlledCharacterId: controlledId,
    kin,
    succession,
    clans,
    delegations,
    delegationOptions: {
      minExpiresMonthIndex: state.clock.monthIndex,
      offices: [] as readonly never[],
      delegates: [] as readonly DomainTargetDto[],
    },
  };
}

function nationsDto(source: M9DomainSource) {
  const state = stateOf(source);
  const nations = source.queries.nations.map((nation) => ({
    nationId: String(nation.nationId),
    label: localizeM6NationName(String(nation.nationId)),
    capitalSettlementId: String(nation.capitalSettlementId),
    memberSettlementIds: nation.memberSettlementIds.map(String),
    rulerCharacterId: nation.rulerCharacterId === null ? null : String(nation.rulerCharacterId),
    rulerLabel: nation.rulerCharacterId === null
      ? localizeM6Text('m6.nations.vacant')
      : m6CharacterDisplayName(state, String(nation.rulerCharacterId)),
    legitimacyBP: nation.legitimacyBP,
    atWar: nation.atWar,
    warId: nation.warId === null ? null : String(nation.warId),
    warRole: nation.warRole,
    truceUntilMonthIndex: nation.truceUntilMonthIndex,
  }));
  const settlements = source.queries.settlementsCivics.map((settlement) => ({
    settlementId: String(settlement.settlementId),
    label: localizeM6SettlementId(String(settlement.settlementId)),
    provinceId: String(settlement.provinceId),
    provinceLabel: localizeM6ProvinceId(String(settlement.provinceId)),
    population: settlement.population,
    nationId: String(settlement.nationId),
    nationLabel: String(settlement.nationId).length === 0
      ? null
      : localizeM6NationName(String(settlement.nationId)),
    isVillage: settlement.isVillage,
    authorityHolderId: settlement.authorityHolderId === null ? null : String(settlement.authorityHolderId),
    authorityHolderLabel: settlement.authorityHolderId === null
      ? null
      : m6CharacterDisplayName(state, String(settlement.authorityHolderId)),
    institutionIds: settlement.institutionIds.map(String),
  }));
  const institutions = source.queries.institutions.map((institution) => ({
    institutionId: String(institution.institutionId),
    label: localizeM6InstitutionName(String(institution.institutionId)),
    blueprintId: institution.blueprintId,
    blueprintLabel: localizeM6BlueprintName(institution.blueprintId),
    settlementId: String(institution.settlementId),
    settlementLabel: localizeM6SettlementId(String(institution.settlementId)),
    status: institution.status,
    statusLabel: statusLabelOf(M6_INSTITUTION_STATUS_KEYS, institution.status),
    roles: institution.roles.map((role) => ({
      slotId: role.slotId,
      slotLabel: localizeM6RoleSlot(role.slotId),
      holderCharacterId: role.holderCharacterId === null ? null : String(role.holderCharacterId),
      holderLabel: role.holderCharacterId === null
        ? null
        : m6CharacterDisplayName(state, String(role.holderCharacterId)),
    })),
    unpaidMonths: institution.unpaidMonths,
    vacantMonths: institution.vacantMonths,
    decliningMonths: institution.decliningMonths,
  }));
  const knowledge = source.queries.knowledge.map((entry) => {
    const record = m6KnowledgeResearchRequirement(entry.knowledgeId);
    const researchable = record !== null
      && record.researchPoints !== null
      && record.materialsPerMonth !== null;
    return {
      knowledgeId: entry.knowledgeId,
      label: localizeM6KnowledgeName(entry.knowledgeId),
      status: entry.status,
      statusLabel: statusLabelOf(M6_KNOWLEDGE_STATUS_KEYS, entry.status),
      carrierCount: entry.carrierCount,
      archivedInInstitutionId: entry.archivedInInstitutionId,
      researchCostText: researchable
        ? `研究成本：${record.researchPoints} 点、每月材料 ${record.materialsPerMonth}`
        : null,
      prerequisiteLabels: (record?.prerequisiteIds ?? []).map(localizeM6KnowledgeName),
    };
  });
  const research = source.queries.research.map((project) => ({
    projectId: project.projectId,
    label: localizeM6ProjectName(project.projectId),
    institutionId: project.institutionId,
    institutionLabel: localizeM6InstitutionName(project.institutionId),
    knowledgeId: project.knowledgeId,
    knowledgeLabel: localizeM6KnowledgeName(project.knowledgeId),
    points: project.points,
    requiredPoints: project.requiredPoints,
    stalledMonths: project.stalledMonths,
    materialsPerMonth: project.materialsPerMonth,
  }));
  const wars = source.queries.wars.map((war) => {
    const truce = state.civics.truces.find((entry) =>
      (entry.nationIdLow === war.aggressorNationId && entry.nationIdHigh === war.defenderNationId)
      || (entry.nationIdLow === war.defenderNationId && entry.nationIdHigh === war.aggressorNationId));
    return {
      warId: war.warId,
      label: localizeM6WarName(war.warId),
      aggressorNationId: war.aggressorNationId,
      aggressorLabel: localizeM6NationName(war.aggressorNationId),
      defenderNationId: war.defenderNationId,
      defenderLabel: localizeM6NationName(war.defenderNationId),
      declaredMonthIndex: war.declaredMonthIndex,
      durationMonths: war.durationMonths,
      score: war.score,
      totalFood: war.totalFood,
      totalMaterials: war.totalMaterials,
      totalCasualties: war.totalCasualties,
      truceUntilMonthIndex: truce?.untilMonthIndex ?? null,
      // M9 offers no peace proposal: always disabled with an explicit reason.
      peace: { enabled: false, reason: M9_SHARED_DOMAIN_READONLY_REASON },
    };
  });
  const blueprints = m6BlueprintChoices().map((choice) => {
    const requirement = m6BlueprintRequirement(choice.blueprintId);
    const requiredKnowledgeId = requirement?.requiredKnowledgeId ?? null;
    return {
      blueprintId: choice.blueprintId,
      label: localizeM6BlueprintName(choice.blueprintId),
      costText: `建造成本：食物 ${choice.food}、材料 ${choice.materials}`,
      upkeepText: m6BlueprintUpkeepText(choice.blueprintId),
      slotLabels: (requirement?.roleSlots ?? []).map(localizeM6RoleSlot),
      requiredKnowledge: requiredKnowledgeId === null
        ? null
        : {
          label: localizeM6KnowledgeName(requiredKnowledgeId),
          known: source.queries.knowledge.find((entry) => entry.knowledgeId === requiredKnowledgeId)?.status === 'known',
        },
    };
  });
  const institutionSites: { readonly settlementId: string; readonly label: string; readonly blueprints: readonly DomainOptionDto[] }[] = [];
  const villageSites: {
    readonly settlementId: string;
    readonly label: string;
    readonly provinces: readonly (DomainOptionDto & { readonly governors: readonly DomainTargetDto[] })[];
  }[] = [];
  const researchSites: {
    readonly institutionId: string;
    readonly label: string;
    readonly knowledge: readonly DomainOptionDto[];
  }[] = [];
  const warTargets: readonly DomainOptionDto[] = [];
  return {
    ...base(source, 'nations' as const),
    targets: [
      ...nations.map((nation) => ({ kind: 'nation', id: nation.nationId, label: nation.label } satisfies DomainTargetDto)),
      ...settlements.map((settlement) => ({ kind: 'settlement', id: settlement.settlementId, label: settlement.label } satisfies DomainTargetDto)),
    ],
    actions: [
      readonlyAction('found_village'),
      readonlyAction('found_institution'),
      readonlyAction('start_research'),
      readonlyAction('declare_war'),
      readonlyAction('propose_peace'),
    ],
    nations,
    settlements,
    institutions,
    knowledge,
    research,
    wars,
    blueprints,
    institutionSites,
    villageCostText: localizeM6Text('m6.settlements.cost'),
    villageSites,
    researchSites,
    warTargets,
  };
}

/* ------------------------------------------------------------------------- */
/* Mystery (M9 supernatural, native M7 queries)                              */
/* ------------------------------------------------------------------------- */

function mysteryView(source: M9DomainSource): M7ViewData {
  const state = stateOf(source) as unknown as M7ViewData['state'];
  const rows = source.mystery ?? {
    ruins: [],
    artifacts: [],
    creatures: [],
    pacts: [],
    realms: [],
    breakthroughs: { records: [], escalations: [], maxAwakenedBeings: 0, maxAwakenedPerCharacter: 0 },
  };
  return {
    state,
    ruins: rows.ruins,
    artifacts: rows.artifacts,
    creatures: rows.creatures,
    pacts: rows.pacts,
    realms: rows.realms,
    breakthroughs: rows.breakthroughs,
  };
}

function listAction(
  kind: string,
  entries: readonly { readonly enabled: boolean; readonly reason: string | null }[],
  fallback: string,
): DomainActionDto {
  if (entries.length === 0) return { kind, enabled: false, reason: fallback };
  if (entries.some((entry) => entry.enabled)) return { kind, enabled: true, reason: null };
  const firstReason = entries.find((entry) => entry.reason !== null && entry.reason.length > 0)?.reason;
  return { kind, enabled: false, reason: firstReason ?? fallback };
}

function availabilityRows(
  availability: { readonly enabled: boolean; readonly reason: string },
): { readonly enabled: boolean; readonly reason: string | null } {
  return { enabled: availability.enabled, reason: availability.enabled ? null : availability.reason };
}

function mysteryDto(source: M9DomainSource) {
  const view = mysteryView(source);
  const state = stateOf(source);
  const rows = view;
  const controlled = controlledOf(state);
  const actorId = controlled === null ? null : String(controlled.characterId);

  const ruins = rows.ruins.map((ruin) => ({
    ruinId: String(ruin.ruinId),
    label: localizeM7RuinName(ruin.blueprintId),
    provinceId: String(ruin.provinceId),
    provinceLabel: localizeM6ProvinceId(String(ruin.provinceId)),
    status: ruin.status,
    statusLabel: localizeM7RuinStatus(ruin.status),
    wardBroken: ruin.wardBroken,
    explorationCount: ruin.explorationCount,
    maxExplorations: ruin.maxExplorations,
    erosionMonths: ruin.erosionMonths,
    collapseMonths: ruin.erosionCollapseMonths,
    heldArtifactId: ruin.heldArtifactId === null ? null : String(ruin.heldArtifactId),
    remainingRelicBlueprintId: ruin.remainingRelicBlueprintId === null ? null : String(ruin.remainingRelicBlueprintId),
    boundRealmId: String(ruin.boundRealmId),
    boundRealmStatus: ruin.boundRealmStatus,
  }));
  const artifacts = rows.artifacts.map((artifact) => ({
    artifactId: String(artifact.artifactId),
    label: localizeM7ArtifactName(artifact.blueprintId),
    status: artifact.status,
    statusLabel: localizeM7ArtifactStatus(artifact.status),
    holder: {
      kind: artifact.holder.kind,
      id: artifact.holder.id === null ? null : String(artifact.holder.id),
      label: m7RefLabel(state as unknown as Parameters<typeof m7RefLabel>[0], artifact.holder),
    },
    bandBP: artifact.bandBP,
    capability: artifact.capability,
    capabilityLabel: localizeM7CapabilityName(artifact.capability),
    provenance: artifact.provenance.map((entry) => ({
      kind: entry.kind,
      id: entry.toRef.id === null ? null : String(entry.toRef.id),
      label: `${m7RefLabel(state as unknown as Parameters<typeof m7RefLabel>[0], entry.fromRef)} → ${m7RefLabel(state as unknown as Parameters<typeof m7RefLabel>[0], entry.toRef)}`,
    })),
  }));
  const creatures = rows.creatures.map((creature) => ({
    creatureId: String(creature.creatureId),
    label: localizeM7CreatureName(creature.speciesId),
    provinceId: String(creature.provinceId),
    provinceLabel: localizeM6ProvinceId(String(creature.provinceId)),
    status: creature.status,
    statusLabel: localizeM7CreatureStatus(creature.status),
    mightBP: creature.mightBP,
    cooldownUntilMonthIndex: creature.cooldownUntilMonthIndex,
  }));
  const pacts = rows.pacts.map((pact) => ({
    pactId: String(pact.pactId),
    label: `${localizeM7PactKindName(pact.kind)}：${m7CharacterDisplayName(state as unknown as Parameters<typeof m7CharacterDisplayName>[0], String(pact.partnerCharacterId))}`,
    pactKind: pact.kind,
    pactKindLabel: localizeM7PactKindName(pact.kind),
    patron: {
      kind: pact.patronRef.kind,
      id: String(pact.patronRef.id),
      label: m7PatronLabel(
        state as unknown as Parameters<typeof m7PatronLabel>[0],
        pact.patronRef as unknown as Parameters<typeof m7PatronLabel>[1],
      ),
    },
    partnerCharacterId: String(pact.partnerCharacterId),
    partnerLabel: m7CharacterDisplayName(state as unknown as Parameters<typeof m7CharacterDisplayName>[0], String(pact.partnerCharacterId)),
    settlementId: String(pact.settlementId),
    settlementLabel: localizeM6SettlementId(String(pact.settlementId)),
    titheResourceId: pact.titheResourceId,
    titheResourceLabel: localizeM7TitheResource(pact.titheResourceId),
    titheAmount: pact.titheAmount,
    expiresMonthIndex: pact.expiresMonthIndex,
    maxTermMonths: pact.maxTermMonths,
    breachCount: pact.breachCount,
    trigger: pact.trigger,
    triggerLabel: localizeM7Trigger(pact.trigger),
  }));
  const realms = rows.realms.map((realm) => ({
    realmId: String(realm.realmId),
    label: localizeM7RealmName(realm.blueprintId),
    gateRuinId: String(realm.gateRuinId),
    gateRuinStatus: realm.gateRuinStatus,
    status: realm.status,
    statusLabel: localizeM7RealmStatus(realm.status),
    visitorCharacterId: realm.visitorCharacterId === null ? null : String(realm.visitorCharacterId),
    visitorLabel: realm.visitorCharacterId === null
      ? null
      : m7CharacterDisplayName(state as unknown as Parameters<typeof m7CharacterDisplayName>[0], String(realm.visitorCharacterId)),
    enteredMonthIndex: realm.enteredMonthIndex,
    monthsInside: realm.monthsInside,
    maxStayMonths: realm.maxStayMonths,
    trapMonths: realm.trapMonths,
    maxTrapMonths: realm.maxTrapMonths,
    trialPasses: realm.trialPasses,
    trialsToBlessing: realm.trialsToBlessing,
    fails: realm.fails,
    maxFails: realm.maxFails,
    hiddenRelicAvailable: realm.hiddenRelicAvailable,
  }));
  const breakthroughs = rows.breakthroughs.records.map((record) => ({
    breakthroughId: String(record.breakthroughId),
    characterId: String(record.characterId),
    characterLabel: m7CharacterDisplayName(state as unknown as Parameters<typeof m7CharacterDisplayName>[0], String(record.characterId)),
    pathId: record.pathId,
    pathLabel: localizeM7PathName(record.pathId),
    tier: record.tier,
    achievedMonthIndex: record.achievedMonthIndex,
    wearMonths: record.wearMonths,
    status: record.status,
    statusLabel: localizeM7AwakenedStatus(record.status),
    endedMonthIndex: record.endedMonthIndex,
    endReason: record.endReason === null ? null : localizeM7EndReason(record.endReason),
    effectiveTierBonusBP: record.effectiveTierBonusBP,
    decayStartMonths: record.decayStartMonths,
    endMonths: record.endMonths,
  }));

  const explore = listAction(
    'explore_ruin',
    ruins.map((ruin) => availabilityRows(m7ExploreRuinAvailability(view, ruin.ruinId, 'cautious'))),
    '没有可探索的遗迹。',
  );
  const confront = listAction(
    'confront_creature',
    creatures.map((creature) => availabilityRows(m7ConfrontCreatureAvailability(view, creature.creatureId, 'drive_off'))),
    '没有可对抗的异兽。',
  );
  // offer_pact needs pact kind + patron + settlement: keep it clickable and
  // let the confirmation dialog's engine preflight decide the verdict.
  const offerPact: DomainActionDto = actorId === null
    ? { kind: 'offer_pact', enabled: false, reason: localizeM9Text('m9.character.none') }
    : { kind: 'offer_pact', enabled: true, reason: null };
  const breakPact = listAction(
    'break_pact',
    rows.pacts.map((pact) => availabilityRows(m7BreakPactAvailability(view, String(pact.pactId)))),
    '当前没有可解除的契约。',
  );
  const transferArtifact = listAction(
    'transfer_artifact',
    artifacts
      .filter((artifact) => actorId !== null
        && artifact.holder.kind === 'character'
        && artifact.holder.id !== null
        && String(artifact.holder.id) === actorId)
      .map((artifact) => availabilityRows(m7TransferArtifactAvailability(view, artifact.artifactId, ''))),
    '受控角色当前未持有任何器物。',
  );
  const enterRealm = listAction(
    'enter_realm',
    rows.realms.map((realm) => availabilityRows(m7EnterRealmAvailability(view, String(realm.realmId)))),
    '没有可进入的灵域。',
  );
  const leaveRealm = listAction(
    'leave_realm',
    rows.realms
      .filter((realm) => actorId !== null && realm.visitorCharacterId !== null
        && String(realm.visitorCharacterId) === actorId)
      .map((realm) => availabilityRows(m7LeaveRealmAvailability(view, String(realm.realmId)))),
    '受控角色当前不在任何灵域中。',
  );

  return {
    ...base(source, 'mystery' as const),
    targets: [
      ...ruins.map((ruin) => ({
        kind: 'ruin',
        id: ruin.ruinId,
        label: `${ruin.label}（${ruin.provinceLabel}）`,
        detail: ruin.statusLabel,
      } satisfies DomainTargetDto)),
      ...creatures.map((creature) => ({
        kind: 'creature',
        id: creature.creatureId,
        label: `${creature.label}（${creature.provinceLabel}）`,
        detail: creature.statusLabel,
      } satisfies DomainTargetDto)),
      ...realms.map((realm) => ({
        kind: 'realm',
        id: realm.realmId,
        label: realm.label,
        detail: realm.statusLabel,
      } satisfies DomainTargetDto)),
      ...artifacts.map((artifact) => ({
        kind: 'artifact',
        id: artifact.artifactId,
        label: artifact.label,
        detail: artifact.statusLabel,
      } satisfies DomainTargetDto)),
      ...pacts.map((pact) => ({
        kind: 'pact',
        id: pact.pactId,
        label: pact.label,
        detail: pact.triggerLabel,
      } satisfies DomainTargetDto)),
    ],
    actions: [
      explore,
      confront,
      offerPact,
      breakPact,
      transferArtifact,
      enterRealm,
      leaveRealm,
    ],
    ruins,
    artifacts,
    creatures,
    pacts,
    realms,
    breakthroughs,
    maxAwakenedBeings: rows.breakthroughs.maxAwakenedBeings,
    maxAwakenedPerCharacter: rows.breakthroughs.maxAwakenedPerCharacter,
  };
}

/* ------------------------------------------------------------------------- */
/* Legacy (start window, branches, snapshots, legends)                       */
/* ------------------------------------------------------------------------- */

function startMonthOf(origin: string): HistoricalStartMonths | null {
  switch (origin) {
    case 'new': return 0;
    case 'historical:60': return 60;
    case 'historical:120': return 120;
    case 'historical:180': return 180;
    case 'historical:240': return 240;
    default: return null;
  }
}

function legacyDto(source: M9DomainSource, query: DomainQuery<'legacy'>) {
  const state = stateOf(source);
  const controlledId = controlledIdOf(state);
  const branchId = source.scope?.branchId ?? null;
  const isMain = branchId === 'main';
  const startMonth = startMonthOf(String(state.origin));
  const startWindowOpen = isMain
    && startMonth !== null
    && state.clock.monthIndex === startMonth
    && !source.startSelectionEvent;
  let closedReason: string | null = null;
  if (!startWindowOpen) {
    if (!isMain) closedReason = '传承起点窗口仅在主线分支上开放。';
    else if (startMonth === null) closedReason = '当前分支不是新世界或历史起点，起点窗口已关闭。';
    else if (state.clock.monthIndex !== startMonth) closedReason = '起点窗口已关闭：仅可在起始月选择人物。';
    else closedReason = '本局已在起始月选定起点人物，窗口已关闭。';
  }
  const startCharacters = state.characters
    .filter((character) => character.status === 'living')
    .slice()
    .sort((left, right) => String(left.characterId) < String(right.characterId) ? -1 : 1)
    .map((character) => ({
      kind: 'character',
      id: String(character.characterId),
      label: m8CharacterDisplayName(state as unknown as Parameters<typeof m8CharacterDisplayName>[0], String(character.characterId)),
    } satisfies DomainTargetDto));
  const branches = source.branches ?? [];
  const snapshots = source.snapshots ?? [];
  const legends = source.legends;
  const page = query.page ?? legends?.page ?? 0;
  const pageSize = query.pageSize ?? legends?.pageSize ?? 20;
  return {
    ...base(source, 'legacy' as const),
    targets: startCharacters,
    actions: [
      action('select_start_character', startWindowOpen, closedReason ?? '起点窗口尚未开放。'),
    ],
    startWindow: {
      open: startWindowOpen,
      startMonth,
      latestMonth: state.clock.monthIndex,
      selectedCharacterId: controlledId,
      closedReason,
    },
    startCharacters,
    branches: branches.map((branch) => ({
      branchId: branch.branchId,
      label: branch.label,
      parentBranchId: branch.parentBranchId,
      compatibility: branch.compatibility,
      isMain: branch.branchId === 'main',
    })),
    snapshots: snapshots.map((snapshot) => ({
      snapshotId: snapshot.snapshotId,
      label: snapshot.label,
      branchId: snapshot.branchId,
      createdMonthIndex: snapshot.monthIndex,
    })),
    legends: {
      page: legends?.page ?? page,
      pageSize: legends?.pageSize ?? pageSize,
      total: legends?.total ?? 0,
      hasNext: legends?.hasNext ?? false,
      entries: (legends?.entries ?? []).map((entry) => ({
        entryId: entry.entryId,
        kind: entry.kind,
        kindLabel: localizeM8LegendsKind(entry.kind),
        title: localizeM8LegendsKey(entry.titleKey),
        detail: `${localizeM8LegendsKey(entry.subtitleKey)} · 起始第 ${entry.firstMonthIndex} 月 · ${entry.eventCount} 个事件`,
        monthIndex: entry.firstMonthIndex,
      })),
      archiveFloor: state.archiveFloorSequence,
      legacyUnavailable: state.legacyEventsUnavailable,
    },
    maxBranches: M9_MAX_BRANCHES,
    maxSnapshotsPerBranch: M9_MAX_SNAPSHOTS_PER_BRANCH,
    archiveGap: {
      archiveFloor: state.archiveFloorSequence,
      legacyUnavailable: state.legacyEventsUnavailable,
      complete: state.legacyEventsUnavailable === 0,
    },
  };
}

/* ------------------------------------------------------------------------- */
/* Mods and scenarios                                                        */
/* ------------------------------------------------------------------------- */

function modsDto(source: M9DomainSource) {
  const engine = source.scope?.engine ?? null;
  // The M9 adapter only runs for an M9 session or no session; an active M6
  // session is answered by the M6 adapter. Keep the guard defensive.
  const allowed = engine === null || engine === 'm9';
  const allowedReason = allowed ? null : M9_MODS_SESSION_REASON;
  const pinned = new Set(source.pinnedModIds);
  const mods = (source.mods ?? []).map((mod) => ({
    modId: mod.modId,
    name: mod.name,
    version: mod.version,
    enabled: mod.enabled,
    mode: mod.mode,
    pinnedByWorld: pinned.has(mod.modId),
    dependencies: [...mod.dependencies],
    conflicts: [...mod.conflicts],
  }));
  const scenarios = (source.scenarios ?? []).map((scenario) => ({
    scenarioId: scenario.scenarioId,
    label: scenario.label,
    modIds: [...scenario.modIds],
    modClosureReady: scenario.modClosureReady,
    reason: scenario.modClosureReady ? null : (scenario.reason ?? '该场景的模组依赖尚未就绪。'),
    supportsHistorical: scenario.supportsHistorical,
  }));
  const enableable = mods.some((mod) => !mod.enabled);
  const disableable = mods.some((mod) => mod.enabled && !mod.pinnedByWorld);
  const removable = mods.some((mod) => !mod.pinnedByWorld);
  const exportable = mods.length > 0;
  return {
    ...base(source, 'mods' as const),
    targets: mods.map((mod) => ({
      kind: 'mod',
      id: mod.modId,
      label: `${mod.name} · ${mod.version}`,
      ...(mod.pinnedByWorld ? { detail: '被当前世界固定，不能停用或删除。' } : {}),
    } satisfies DomainTargetDto)),
    actions: [
      action('mod.install', allowed, allowedReason),
      action('mod.enable', allowed && enableable, allowedReason ?? '没有可启用的模组。'),
      action('mod.disable', allowed && disableable, allowedReason ?? '没有可停用的模组（被当前世界固定的模组不能停用）。'),
      action('mod.remove', allowed && removable, allowedReason ?? '没有可删除的模组（被当前世界固定的模组不能删除）。'),
      action('mod.export', allowed && exportable, allowedReason ?? '还没有已安装的模组。'),
    ],
    mods,
    scenarios,
    validation: source.validation === null
      ? null
      : {
        ok: source.validation.ok,
        code: source.validation.code,
        lines: [...source.validation.lines],
        packageHash: source.validation.packageHash,
        contentHash: source.validation.contentHash,
      },
    sessionEngine: engine,
    modManagementAllowed: allowed,
    modManagementReason: allowedReason,
  };
}

/* ------------------------------------------------------------------------- */
/* Intel, lore and developer                                                 */
/* ------------------------------------------------------------------------- */

function intelDto(source: M9DomainSource) {
  if (source.state === null) {
    return {
      ...base(source, 'intel' as const),
      targets: [] as readonly DomainTargetDto[],
      actions: [] as readonly DomainActionDto[],
      facts: [],
    };
  }
  const state = stateOf(source);
  const controlled = controlledOf(state);
  const living = state.characters.filter((character) => character.status === 'living').length;
  return {
    ...base(source, 'intel' as const),
    targets: [] as readonly DomainTargetDto[],
    actions: [] as readonly DomainActionDto[],
    facts: [
      {
        id: 'm9:month',
        label: '当前月份',
        detail: `第 ${state.clock.monthIndex} 月`,
        monthIndex: state.clock.monthIndex,
        source: 'm9',
      },
      {
        id: 'm9:population',
        label: '在世人口',
        detail: `${living} / ${state.characters.length}`,
        monthIndex: state.clock.monthIndex,
        source: 'm9',
      },
      ...(controlled === null
        ? []
        : [{
          id: 'm9:controlled',
          label: '受控角色',
          detail: m7CharacterDisplayName(state as unknown as Parameters<typeof m7CharacterDisplayName>[0], String(controlled.characterId)),
          monthIndex: state.clock.monthIndex,
          source: 'm9',
        }]),
    ],
  };
}

function loreDto(source: M9DomainSource) {
  const entries = [
    ...m6TravelDestinationOptions().map((option) => ({
      id: option.value,
      kind: 'province',
      kindLabel: '省份',
      label: option.label,
      detail: `相邻省份：${m6AdjacentProvinces(option.value).map(localizeM6ProvinceId).join('、') || '无'}`,
      source: 'm9',
    })),
    ...m6TrainingSkillOptions().map((option) => ({
      id: option.value,
      kind: 'skill',
      kindLabel: '技能',
      label: option.label,
      detail: '可修行技能',
      source: 'm9',
    })),
    ...m7BirthTemplateOptions().map((template) => ({
      id: template.templateId,
      kind: 'template',
      kindLabel: '人物模板',
      label: template.label,
      detail: `可选地点：${template.locationIds.map(localizeM6ProvinceId).join('、') || '无'}`,
      source: 'm9',
    })),
    ...source.queries.knowledge.map((entry) => ({
      id: entry.knowledgeId,
      kind: 'knowledge',
      kindLabel: '知识',
      label: localizeM6KnowledgeName(entry.knowledgeId),
      detail: statusLabelOf(M6_KNOWLEDGE_STATUS_KEYS, entry.status),
      source: 'm9',
    })),
  ];
  return {
    ...base(source, 'lore' as const),
    targets: [] as readonly DomainTargetDto[],
    actions: [] as readonly DomainActionDto[],
    entries,
  };
}

function developerDto(source: M9DomainSource) {
  const state = stateOf(source);
  const controlledId = controlledIdOf(state);
  const templates = m7BirthTemplateOptions();
  const characters = state.characters
    .map((character) => ({
      characterId: String(character.characterId),
      label: m8CharacterDisplayName(state as unknown as Parameters<typeof m8CharacterDisplayName>[0], String(character.characterId)),
      templateId: character.templateId,
      locationId: String(character.locationId),
      ageMonths: character.ageMonths,
      status: character.status === 'living' ? 'living' as const : 'deceased' as const,
      controlled: controlledId !== null && String(character.characterId) === controlledId,
    }))
    .sort((left, right) => (left.characterId < right.characterId ? -1 : 1));
  const locationIds = [...new Set(templates.flatMap((template) => template.locationIds))].sort();
  const templateTargets = templates.map((template) => ({
    kind: 'template',
    id: template.templateId,
    label: template.label,
  } satisfies DomainTargetDto));
  const locationTargets = locationIds.map((locationId) => ({
    kind: 'location',
    id: locationId,
    label: localizeM6ProvinceId(locationId),
  } satisfies DomainTargetDto));
  const hasActor = controlledId !== null;
  return {
    ...base(source, 'developer' as const),
    targets: [...templateTargets, ...locationTargets],
    actions: [
      action('create_birth', hasActor && templates.length > 0, hasActor ? '没有可用的出生模板。' : '当前没有可行动的受控角色。'),
      readonlyAction('set_focus'),
      readonlyAction('set_sandbox_settings'),
    ],
    characters,
    templates: templateTargets,
    locations: locationTargets,
    lifespan: {
      minBp: 1_000,
      maxBp: 10_000,
      defaultBp: M5_STANDARD_LIFESPAN_SCALE_BP,
      currentBp: null,
    },
    developerEnabled: true,
  };
}

/**
 * Builds one M9 domain DTO. `creation`, `mods`, `intel` and `lore` are
 * session-free kinds; every other kind requires the active M9 session source.
 */
export function buildM9Domain<K extends DomainKind>(
  source: M9DomainSource,
  query: DomainQuery<K>,
): DomainDto<K> {
  switch (query.kind) {
    case 'creation':
      return creationDto(source) as unknown as DomainDto<K>;
    case 'map':
      return mapDto(source) as unknown as DomainDto<K>;
    case 'skills':
      return skillsDto(source) as unknown as DomainDto<K>;
    case 'contracts':
      return contractsDto(source) as unknown as DomainDto<K>;
    case 'combat':
      return combatDto(source) as unknown as DomainDto<K>;
    case 'family':
      return familyDto(source) as unknown as DomainDto<K>;
    case 'nations':
      return nationsDto(source) as unknown as DomainDto<K>;
    case 'mystery':
      return mysteryDto(source) as unknown as DomainDto<K>;
    case 'legacy':
      return legacyDto(source, query as DomainQuery<'legacy'>) as unknown as DomainDto<K>;
    case 'mods':
      return modsDto(source) as unknown as DomainDto<K>;
    case 'intel':
      return intelDto(source) as unknown as DomainDto<K>;
    case 'lore':
      return loreDto(source) as unknown as DomainDto<K>;
    case 'developer':
      return developerDto(source) as unknown as DomainDto<K>;
    default: {
      const exhaustive: never = query.kind;
      throw new Error(`Unsupported M9 domain kind: ${String(exhaustive)}`);
    }
  }
}
