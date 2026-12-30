/**
 * M11 M6 domain DTO builders (design §5.6, D57, A04 M6).
 *
 * Pure projections from the M6 worker `world` read DTO (sanitized state at one
 * revision plus the six native query rows). Components never see native state:
 * every DTO carries optional targets and `actions: { kind, enabled, reason }[]`.
 * List-level reasons reuse the frozen app helpers where they exist; actions
 * that need multi-field payloads stay clickable and are decided by the
 * confirmation dialog's engine preflight (never re-derived here).
 */
import {
  m6ActiveAcademies,
  m6AdjacentProvinces,
  m6BlueprintChoices,
  m6BlueprintRequirement,
  m6BlueprintUpkeepText,
  m6CharacterDisplayName,
  m6DeclareWarAvailability,
  m6EligibleGovernors,
  m6FoundInstitutionAvailability,
  m6FoundVillageAvailability,
  m6KnowledgeResearchRequirement,
  m6OfficeScopedPermissions,
  m6ProposePeaceAvailability,
  m6RankSuccessionHeirs,
  m6StartResearchAvailability,
  m6TrainingAvailability,
  m6TrainingSkillOptions,
  m6TravelAvailability,
  m6TravelDestinationOptions,
  type M6ViewData,
} from '../../app/m6App';
import {
  localizeM6BlueprintName,
  localizeM6CharacterTemplateName,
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
import { m8HistoricalStartOptions } from '../../app/m8App';
import { localizeM8Text } from '../../app/m8Localization';
import {
  M5_STANDARD_LIFESPAN_SCALE_BP,
  M5_TEACHER_MIN_XP,
  m5ArenaIdForProvince,
  m5ContractObjectiveLabel,
  m5ContractRewardLabel,
  m5ContractStatusLabel,
} from '../../app/m5App';
import {
  localizeProfessionId,
  localizeResourceId,
  localizeSkillId,
} from '../../app/localization';
import type {
  DomainActionDto,
  DomainDto,
  DomainKind,
  DomainOptionDto,
  DomainQuery,
  DomainTargetDto,
} from '../domains';
import type { HistoricalStartMonths, SessionScope } from '../model';

export type M6DomainState = M6ViewData['state'];

export interface M6DomainSource {
  readonly scope: SessionScope | null;
  readonly revision: number;
  readonly state: M6DomainState;
  readonly queries: {
    readonly nations: M6ViewData['nations'];
    readonly settlementsCivics: M6ViewData['settlements'];
    readonly institutions: M6ViewData['institutions'];
    readonly knowledge: M6ViewData['knowledge'];
    readonly research: M6ViewData['research'];
    readonly wars: M6ViewData['wars'];
  };
}

const M6_COMBAT_STRIKE_TECHNIQUE_ID = 'shinobi-m4:technique-basic-strike';

const M6_PROFESSION_IDS = [
  'shinobi-m5:profession-1',
  'shinobi-m5:profession-2',
  'shinobi-m5:profession-3',
  'shinobi-m5:profession-4',
] as const;

const M6_HISTORICAL_START_MONTHS: readonly HistoricalStartMonths[] = [0, 60, 120, 180, 240];

const M6_SESSION_FREE_REASON_MODS = '当前是「生涯与天下」M6 会话：模组管理仅适用于「标准与传承」世界或开始页；请返回开始页。';

function action(kind: string, enabled: boolean, reason: string | null): DomainActionDto {
  return { kind, enabled, reason: enabled ? null : (reason ?? '当前无法执行该行动。') };
}

function option(
  id: string,
  label: string,
  availability: { readonly enabled: boolean; readonly reason: string },
): DomainOptionDto {
  return {
    id,
    label,
    enabled: availability.enabled,
    reason: availability.enabled
      ? null
      : (availability.reason.length > 0 ? availability.reason : '当前无法选择该项。'),
  };
}

function optionAction(options: readonly DomainOptionDto[]): { readonly enabled: boolean; readonly reason: string | null } {
  if (options.some((entry) => entry.enabled)) return { enabled: true, reason: null };
  const firstReason = options.find((entry) => entry.reason !== null)?.reason;
  return { enabled: false, reason: firstReason ?? '当前无法执行该行动。' };
}

function availabilityAction(
  entries: readonly { readonly enabled: boolean; readonly reason: string | null }[],
): { readonly enabled: boolean; readonly reason: string | null } {
  if (entries.some((entry) => entry.enabled)) return { enabled: true, reason: null };
  const firstReason = entries.find((entry) => entry.reason !== null && entry.reason.length > 0)?.reason;
  return { enabled: false, reason: firstReason ?? '当前无法执行该行动。' };
}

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

function officeLabelOf(state: M6DomainState, officeId: string): string {
  const office = state.politics.offices.find((entry) => entry.officeId === officeId);
  return office === undefined ? '未知职权' : `${localizeM6SettlementId(office.settlementId)}职权`;
}

function holdsSettlementOffice(state: M6DomainState, controlledId: string | null, settlementId: string): boolean {
  return controlledId !== null
    && state.politics.offices.some((office) =>
      office.settlementId === settlementId && office.holderId === controlledId);
}

interface M6SiteSortKey {
  readonly settlementId: string;
  readonly enabledAny: boolean;
  readonly holdsOffice: boolean;
}

function compareSites(left: M6SiteSortKey, right: M6SiteSortKey): number {
  if (left.enabledAny !== right.enabledAny) return left.enabledAny ? -1 : 1;
  if (left.holdsOffice !== right.holdsOffice) return left.holdsOffice ? -1 : 1;
  return left.settlementId < right.settlementId ? -1 : left.settlementId > right.settlementId ? 1 : 0;
}

function viewOf(source: M6DomainSource): M6ViewData {
  return {
    state: source.state,
    nations: source.queries.nations,
    settlements: source.queries.settlementsCivics,
    institutions: source.queries.institutions,
    knowledge: source.queries.knowledge,
    research: source.queries.research,
    wars: source.queries.wars,
  };
}

function controlledOf(state: M6DomainState) {
  const id = state.politics.controlledCharacterId;
  if (id === null) return null;
  return state.characters.find((character) => character.characterId === id) ?? null;
}

function characterLabel(state: M6DomainState, characterId: string | null | undefined): string {
  return m6CharacterDisplayName(state, characterId);
}

function base<K extends DomainKind>(source: M6DomainSource, domain: K) {
  return {
    domain,
    scope: source.scope,
    revision: source.revision,
  };
}

function creationDto(source: M6DomainSource) {
  return {
    ...base(source, 'creation' as const),
    defaultProfile: 'm9' as const,
    professions: M6_PROFESSION_IDS.map((id) => ({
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
        (M6_HISTORICAL_START_MONTHS as readonly number[]).includes(months))
      .map((months) => ({
        months,
        label: localizeM8Text(
          `m8.historicalStart.${months}` as Parameters<typeof localizeM8Text>[0],
        ),
      })),
    scenarios: [],
    actions: [] as readonly DomainActionDto[],
  };
}

function mapDto(source: M6DomainSource, query: DomainQuery<'map'>) {
  const state = source.state;
  const view = viewOf(source);
  const controlled = controlledOf(state);
  const controlledProvinceId = controlled?.locationId ?? null;
  const provinces = m6TravelDestinationOptions().map((option) => ({
    id: option.value,
    label: option.label,
    selected: option.value === controlledProvinceId,
    controlledPresent: option.value === controlledProvinceId,
    livingCharacters: state.characters.filter((character) =>
      character.status === 'living' && character.locationId === option.value).length,
    adjacentProvinceIds: m6AdjacentProvinces(option.value),
  }));
  const activity = controlled?.activeActivityId === null || controlled === null
    ? null
    : state.activities.find((entry) => entry.activityId === controlled.activeActivityId) ?? null;
  const activeTravel = activity !== null && activity.kind === 'travel'
    ? (() => {
      const contractId = (activity as { readonly contractId?: string }).contractId ?? null;
      return {
        kind: contractId === null ? 'free' as const : 'contract' as const,
        destinationProvinceId: activity.targetId,
        destinationLabel: localizeM6ProvinceId(activity.targetId),
        contractId,
        remainingMonths: activity.remainingMonths,
      };
    })()
    : null;
  const targetId = query.targetId ?? null;
  const travel = targetId === null
    ? { enabled: false, reason: '请选择目的地省份。' }
    : m6TravelAvailability(view, targetId);
  const startTravelEnabled = targetId !== null;
  return {
    ...base(source, 'map' as const),
    targets: provinces.map((province) => ({
      kind: 'province',
      id: province.id,
      label: province.label,
    } satisfies DomainTargetDto)),
    actions: [
      action('start_free_travel', travel.enabled, travel.reason),
      action('start_travel', startTravelEnabled, '请选择已接受的合约。'),
    ],
    provinces,
    controlledProvinceId,
    activeTravel,
  };
}

function skillsDto(source: M6DomainSource, query: DomainQuery<'skills'>) {
  const state = source.state;
  const view = viewOf(source);
  const controlled = controlledOf(state);
  const skills = controlled === null
    ? []
    : Object.entries(controlled.skills)
      .map(([skillId, entry]) => ({
        id: skillId,
        label: localizeSkillId(skillId),
        xp: entry.xp,
        known: true,
      }))
      .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
  const activity = controlled?.activeActivityId === null || controlled === null
    ? null
    : state.activities.find((entry) => entry.activityId === controlled.activeActivityId) ?? null;
  const controlledActivity = activity === null
    ? null
    : {
      kind: activity.kind === 'train' || activity.kind === 'travel' || activity.kind === 'teach'
        ? activity.kind
        : 'other' as const,
      label: activity.kind === 'train' ? '训练' : activity.kind === 'travel' ? '旅行' : activity.kind === 'teach' ? '教学' : '进行中',
      skillId: activity.kind === 'train' || activity.kind === 'teach' ? activity.targetId : null,
      remainingMonths: activity.remainingMonths,
    };
  const skillOptions = controlled === null
    ? []
    : Object.keys(controlled.skills).sort().map((skillId) => ({
      kind: 'skill',
      id: skillId,
      label: localizeSkillId(skillId),
    } satisfies DomainTargetDto));
  const targetSkill = query.targetId ?? skillOptions[0]?.id ?? null;
  const training = targetSkill === null
    ? { enabled: false, reason: localizeM6Text('m6.reason.noSkill') }
    : m6TrainingAvailability(view, targetSkill);
  return {
    ...base(source, 'skills' as const),
    targets: skillOptions,
    actions: [
      action('start_training', training.enabled, training.reason),
      action('start_teaching', controlled !== null, localizeM6Text('m6.reason.noActor')),
    ],
    profession: controlled?.professionId != null && controlled.professionId !== null
      ? { id: controlled.professionId, label: localizeProfessionId(controlled.professionId) }
      : null,
    skills,
    controlledActivity,
    teachingMinXp: M5_TEACHER_MIN_XP,
    knowledgeIds: source.queries.knowledge
      .map((entry) => entry.knowledgeId)
      .sort(),
  };
}

function contractsDto(source: M6DomainSource) {
  const state = source.state;
  const controlled = controlledOf(state);
  const contracts = state.contracts.map((contract) => {
    const objective = contract.objective.kind === 'reach_province'
      ? { kind: 'reach_province' as const, targetProvinceId: contract.objective.targetProvinceId }
      : {
        kind: 'deliver_resource' as const,
        resourceId: contract.objective.resourceId,
        quantity: contract.objective.quantity,
        destinationAccountId: contract.objective.destinationAccountId,
      };
    const viewContract = {
      contractId: contract.contractId,
      status: contract.status as 'open' | 'accepted' | 'completed' | 'failed' | 'cancelled',
      objective,
      deadlineMonthIndex: contract.deadlineMonthIndex,
      rewardResourceId: contract.rewardResourceId,
      rewardQuantity: contract.rewardQuantity,
    };
    return {
      contractId: contract.contractId,
      status: viewContract.status,
      statusLabel: m5ContractStatusLabel(viewContract.status),
      objective,
      objectiveLabel: m5ContractObjectiveLabel(viewContract),
      deadlineMonthIndex: contract.deadlineMonthIndex,
      rewardResourceId: contract.rewardResourceId,
      rewardQuantity: contract.rewardQuantity,
      rewardLabel: m5ContractRewardLabel(viewContract),
    };
  });
  const accountMap = new Map<string, { accountId: string; label: string; balances: { resourceId: string; label: string; quantity: number }[] }>();
  for (const account of state.economy.accounts) {
    const key = account.accountId;
    const label = account.kind === 'settlement'
      ? `${localizeM6SettlementId(account.settlementId)} · ${localizeResourceId(account.resourceId)}`
      : `托管账户 ${account.contractId} · ${localizeResourceId(account.resourceId)}`;
    const existing = accountMap.get(key);
    const balance = {
      resourceId: account.resourceId,
      label: localizeResourceId(account.resourceId),
      quantity: account.balance,
    };
    if (existing === undefined) {
      accountMap.set(key, { accountId: key, label, balances: [balance] });
    } else {
      existing.balances.push(balance);
    }
  }
  const hasActor = controlled !== null;
  return {
    ...base(source, 'contracts' as const),
    targets: contracts.map((contract) => ({
      kind: 'contract',
      id: contract.contractId,
      label: `${contract.objectiveLabel}（${contract.statusLabel}）`,
    } satisfies DomainTargetDto)),
    actions: [
      action('create_contract', hasActor, localizeM6Text('m6.reason.noActor')),
      action('accept_contract', hasActor, localizeM6Text('m6.reason.noActor')),
      action('cancel_contract', hasActor, localizeM6Text('m6.reason.noActor')),
      action('transfer_resources', hasActor, localizeM6Text('m6.reason.noActor')),
    ],
    controlledCharacterId: state.politics.controlledCharacterId,
    contracts,
    accounts: [...accountMap.values()].sort((left, right) => (left.accountId < right.accountId ? -1 : 1)),
  };
}

function isFightable(
  state: M6DomainState,
  character: M6DomainState['characters'][number],
): boolean {
  const health = state.healthByCharacterId[character.characterId];
  return character.status === 'living'
    && character.activeActivityId === null
    && (health?.captivity ?? null) === null
    && (health?.vitality ?? 0) >= 1;
}

function combatDto(source: M6DomainSource) {
  const state = source.state;
  const controlled = controlledOf(state);
  const monthIndex = state.clock.monthIndex;
  const controlledHealth = controlled === null
    ? null
    : state.healthByCharacterId[controlled.characterId] ?? null;
  const controlledCaptive = controlled !== null && (controlledHealth?.captivity ?? null) !== null;
  const controlledVitality = controlledHealth?.vitality ?? 0;
  const arenaId = controlled === null ? null : m5ArenaIdForProvince(controlled.locationId);
  const atControlledLocation = controlled === null
    ? []
    : state.characters.filter((character) =>
      character.status === 'living'
      && character.characterId !== controlled.characterId
      && character.locationId === controlled.locationId);
  const fightable = atControlledLocation.filter((character) => isFightable(state, character));
  const candidateOf = (character: M6DomainState['characters'][number]) => ({
    characterId: character.characterId,
    label: characterLabel(state, character.characterId),
    status: 'living' as const,
    locationId: character.locationId,
  });
  const candidates = atControlledLocation.map(candidateOf);
  const fighters = fightable.map(candidateOf);
  const captives = state.characters
    .filter((character) => (state.healthByCharacterId[character.characterId]?.captivity ?? null) !== null)
    .map((character) => {
      const captivity = state.healthByCharacterId[character.characterId]?.captivity ?? null;
      return {
        characterId: character.characterId,
        label: characterLabel(state, character.characterId),
        captorCharacterId: captivity?.captorCharacterId ?? null,
        canEscape: controlled !== null && character.characterId === controlled.characterId && captivity !== null,
        canRelease: controlled !== null && captivity?.captorCharacterId === controlled.characterId,
      };
    });
  let startCombat: { readonly enabled: boolean; readonly reason: string | null };
  if (monthIndex === 0) {
    startCombat = { enabled: false, reason: '第 0 月还不能交锋，请先推进月份。' };
  } else if (controlled === null) {
    startCombat = { enabled: false, reason: localizeM6Text('m6.reason.noActor') };
  } else if (controlledCaptive) {
    startCombat = { enabled: false, reason: '受控角色是俘虏，不能发起交锋。' };
  } else if (controlledVitality < 1) {
    startCombat = { enabled: false, reason: '受控角色体力为零，不能发起交锋。' };
  } else if (controlled.activeActivityId !== null) {
    startCombat = { enabled: false, reason: localizeM6Text('m6.reason.actorBusy') };
  } else if (arenaId === null) {
    startCombat = { enabled: false, reason: '当地无可用竞技场' };
  } else if (atControlledLocation.length > 0 && fighters.length === 0) {
    startCombat = { enabled: false, reason: '附近有人但都无法参战，请推进月份后再看。' };
  } else if (atControlledLocation.length === 0) {
    startCombat = { enabled: false, reason: '附近没有可交锋的对手。' };
  } else {
    startCombat = { enabled: true, reason: null };
  }
  return {
    ...base(source, 'combat' as const),
    targets: candidates.map((candidate) => ({
      kind: 'character',
      id: candidate.characterId,
      label: candidate.label,
      detail: localizeM6ProvinceId(candidate.locationId),
    } satisfies DomainTargetDto)),
    actions: [
      action('start_combat', startCombat.enabled, startCombat.reason),
      action('avoid_conflict', candidates.length > 0, '附近没有可回避的对手。'),
      action('attempt_escape', controlledCaptive, '当前受控角色不是俘虏。'),
      action('release_captive', captives.some((captive) => captive.canRelease), '当前没有可由受控角色释放的俘虏。'),
    ],
    monthIndex,
    arenaId,
    strikeTechniqueId: M6_COMBAT_STRIKE_TECHNIQUE_ID,
    allies: fighters,
    opponents: fighters,
    captives,
  };
}

function familyDto(source: M6DomainSource) {
  const state = source.state;
  const controlledId = state.politics.controlledCharacterId;
  const activeClanIds = new Set(
    state.politics.clanMemberships
      .filter((membership) => membership.characterId === controlledId && membership.status === 'active')
      .map((membership) => membership.clanId),
  );
  const kin = controlledId === null
    ? []
    : state.politics.clanMemberships
      .filter((membership) => activeClanIds.has(membership.clanId)
        && membership.status === 'active'
        && membership.characterId !== controlledId)
      .map((membership) => {
        const character = state.characters.find((entry) => entry.characterId === membership.characterId);
        return {
          characterId: membership.characterId,
          label: characterLabel(state, membership.characterId),
          relation: localizeM6ClanId(membership.clanId),
          status: character?.status === 'living' ? 'living' as const : 'deceased' as const,
        };
      });
  const succession = controlledId === null
    ? []
    : m6RankSuccessionHeirs(state, controlledId).map((candidate, index) => ({
      characterId: candidate.characterId,
      label: characterLabel(state, candidate.characterId),
      order: index + 1,
      tier: M6_SUCCESSION_TIER_LABELS[candidate.tier],
    }));
  const clans = state.politics.clans.map((clan) => ({
    clanId: clan.clanId,
    label: localizeM6ClanId(clan.clanId),
    leaderCharacterId: clan.leaderCharacterId,
    leaderLabel: clan.leaderCharacterId === null ? null : characterLabel(state, clan.leaderCharacterId),
    activeMemberCount: state.politics.clanMemberships.filter((membership) =>
      membership.clanId === clan.clanId && membership.status === 'active').length,
  }));
  const delegations = state.politics.delegations.map((delegation) => {
    const office = state.politics.offices.find((candidate) => candidate.officeId === delegation.officeId);
    return {
      delegationId: delegation.delegationId,
      officeId: delegation.officeId,
      officeLabel: officeLabelOf(state, delegation.officeId),
      delegateCharacterId: delegation.delegateId,
      delegateLabel: characterLabel(state, delegation.delegateId),
      permissions: [...delegation.permissions],
      permissionLabels: delegation.permissions.map(permissionLabel),
      canRevoke: controlledId !== null
        && delegation.grantorId === controlledId
        && office !== undefined
        && office.holderId === delegation.grantorId,
      expiresMonthIndex: delegation.expiresMonthIndex,
    };
  });
  const delegationOptions = {
    minExpiresMonthIndex: state.clock.monthIndex,
    offices: state.politics.offices
      .filter((office) => controlledId !== null && office.holderId === controlledId)
      .map((office) => ({
        officeId: office.officeId,
        label: officeLabelOf(state, office.officeId),
        permissions: m6OfficeScopedPermissions(office)
          .map((id) => ({ id, label: permissionLabel(id) }))
          .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)),
      }))
      .sort((left, right) => (left.officeId < right.officeId ? -1 : left.officeId > right.officeId ? 1 : 0)),
    delegates: state.characters
      .filter((character) => character.status === 'living' && character.characterId !== controlledId)
      .sort((left, right) => (left.characterId < right.characterId ? -1 : left.characterId > right.characterId ? 1 : 0))
      .map((character) => ({
        kind: 'character',
        id: character.characterId,
        label: characterLabel(state, character.characterId),
      } satisfies DomainTargetDto)),
  };
  const holdsOffice = controlledId !== null
    && state.politics.offices.some((office) => office.holderId === controlledId);
  const grantedDelegations = controlledId !== null
    && state.politics.delegations.some((delegation) => delegation.grantorId === controlledId);
  return {
    ...base(source, 'family' as const),
    targets: [
      ...delegations.map((delegation) => ({
        kind: 'delegation',
        id: delegation.delegationId,
        label: `${delegation.officeLabel} → ${delegation.delegateLabel}`,
      } satisfies DomainTargetDto)),
    ],
    actions: [
      action('set_delegation', holdsOffice, localizeM6Text('m6.reason.officePermission')),
      action('revoke_delegation', grantedDelegations, '当前没有可撤销的授权。'),
    ],
    controlledCharacterId: state.politics.controlledCharacterId,
    kin,
    succession,
    clans,
    delegations,
    delegationOptions,
  };
}

function nationsDto(source: M6DomainSource) {
  const state = source.state;
  const view = viewOf(source);
  const controlledId = state.politics.controlledCharacterId;
  const nations = source.queries.nations.map((nation) => ({
    nationId: nation.nationId,
    label: localizeM6NationName(nation.nationId),
    capitalSettlementId: nation.capitalSettlementId,
    memberSettlementIds: [...nation.memberSettlementIds],
    rulerCharacterId: nation.rulerCharacterId,
    rulerLabel: nation.rulerCharacterId === null ? localizeM6Text('m6.nations.vacant') : characterLabel(state, nation.rulerCharacterId),
    legitimacyBP: nation.legitimacyBP,
    atWar: nation.atWar,
    warId: nation.warId,
    warRole: nation.warRole,
    truceUntilMonthIndex: nation.truceUntilMonthIndex,
  }));
  const settlements = source.queries.settlementsCivics.map((settlement) => ({
    settlementId: settlement.settlementId,
    label: localizeM6SettlementId(settlement.settlementId),
    provinceId: settlement.provinceId,
    provinceLabel: localizeM6ProvinceId(settlement.provinceId),
    population: settlement.population,
    nationId: settlement.nationId,
    nationLabel: settlement.nationId.length === 0 ? null : localizeM6NationName(settlement.nationId),
    isVillage: settlement.isVillage,
    authorityHolderId: settlement.authorityHolderId,
    authorityHolderLabel: settlement.authorityHolderId === null ? null : characterLabel(state, settlement.authorityHolderId),
    institutionIds: [...settlement.institutionIds],
  }));
  const institutions = source.queries.institutions.map((institution) => ({
    institutionId: institution.institutionId,
    label: localizeM6InstitutionName(institution.institutionId),
    blueprintId: institution.blueprintId,
    blueprintLabel: localizeM6BlueprintName(institution.blueprintId),
    settlementId: institution.settlementId,
    settlementLabel: localizeM6SettlementId(institution.settlementId),
    status: institution.status,
    statusLabel: statusLabelOf(M6_INSTITUTION_STATUS_KEYS, institution.status),
    roles: institution.roles.map((role) => ({
      slotId: role.slotId,
      slotLabel: localizeM6RoleSlot(role.slotId),
      holderCharacterId: role.holderCharacterId,
      holderLabel: role.holderCharacterId === null ? null : characterLabel(state, role.holderCharacterId),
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
      peace: (() => {
        const availability = m6ProposePeaceAvailability(view, war.warId);
        return { enabled: availability.enabled, reason: availability.enabled ? null : availability.reason };
      })(),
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
  const institutionSites = source.queries.settlementsCivics
    .map((settlement) => {
      const options = m6BlueprintChoices().map((choice) =>
        option(
          choice.blueprintId,
          localizeM6BlueprintName(choice.blueprintId),
          m6FoundInstitutionAvailability(view, settlement.settlementId, choice.blueprintId),
        ));
      return {
        settlementId: settlement.settlementId,
        label: localizeM6SettlementId(settlement.settlementId),
        blueprints: options,
        enabledAny: options.some((entry) => entry.enabled),
        holdsOffice: holdsSettlementOffice(state, controlledId, settlement.settlementId),
      };
    })
    .sort(compareSites)
    .map(({ settlementId, label, blueprints: options }) => ({ settlementId, label, blueprints: options }));
  const villageSites = source.queries.settlementsCivics
    .map((settlement) => {
      const provinces = m6AdjacentProvinces(settlement.provinceId).map((provinceId) => {
        const governors = m6EligibleGovernors(view, settlement.settlementId, provinceId);
        const availability = m6FoundVillageAvailability(view, settlement.settlementId, provinceId, governors[0] ?? null);
        const built = option(provinceId, localizeM6ProvinceId(provinceId), availability);
        return {
          ...built,
          governors: governors.map((characterId) => ({
            kind: 'character',
            id: characterId,
            label: characterLabel(state, characterId),
          } satisfies DomainTargetDto)),
        };
      });
      return {
        settlementId: settlement.settlementId,
        label: localizeM6SettlementId(settlement.settlementId),
        provinces,
        enabledAny: provinces.some((entry) => entry.enabled),
        holdsOffice: holdsSettlementOffice(state, controlledId, settlement.settlementId),
      };
    })
    .sort(compareSites)
    .map(({ settlementId, label, provinces }) => ({ settlementId, label, provinces }));
  const researchSites = m6ActiveAcademies(view)
    .slice()
    .sort((left, right) => (left.institutionId < right.institutionId ? -1 : left.institutionId > right.institutionId ? 1 : 0))
    .map((academy) => ({
      institutionId: academy.institutionId,
      label: localizeM6InstitutionName(academy.institutionId),
      knowledge: source.queries.knowledge.map((entry) =>
        option(
          entry.knowledgeId,
          localizeM6KnowledgeName(entry.knowledgeId),
          m6StartResearchAvailability(view, academy.institutionId, entry.knowledgeId),
        )),
    }));
  const ownNationIds = new Set(
    controlledId === null
      ? []
      : source.queries.nations
        .filter((nation) => nation.rulerCharacterId === controlledId)
        .map((nation) => nation.nationId),
  );
  const warTargets = source.queries.nations
    .filter((nation) => !ownNationIds.has(nation.nationId))
    .slice()
    .sort((left, right) => (left.nationId < right.nationId ? -1 : left.nationId > right.nationId ? 1 : 0))
    .map((nation) =>
      option(
        nation.nationId,
        localizeM6NationName(nation.nationId),
        m6DeclareWarAvailability(view, nation.nationId),
      ));
  const institutionOptions = institutionSites.flatMap((site) => site.blueprints);
  const villageOptions = villageSites.flatMap((site) => site.provinces);
  const researchOptions = researchSites.flatMap((site) => site.knowledge);
  const foundInstitution = institutionOptions.length === 0
    ? { enabled: false, reason: localizeM6Text('m6.reason.foundingSiteInvalid') }
    : optionAction(institutionOptions);
  const foundVillage = villageOptions.length === 0
    ? { enabled: false, reason: localizeM6Text('m6.settlements.provinceNone') }
    : optionAction(villageOptions);
  const startResearch = researchOptions.length === 0
    ? { enabled: false, reason: localizeM6Text('m6.reason.noAcademy') }
    : optionAction(researchOptions);
  const declareWar = warTargets.length === 0
    ? { enabled: false, reason: localizeM6Text('m6.wars.targetNone') }
    : optionAction(warTargets);
  const proposePeace = wars.length === 0
    ? { enabled: false, reason: localizeM6Text('m6.wars.empty') }
    : availabilityAction(wars.map((war) => war.peace));
  return {
    ...base(source, 'nations' as const),
    targets: [
      ...nations.map((nation) => ({ kind: 'nation', id: nation.nationId, label: nation.label } satisfies DomainTargetDto)),
      ...settlements.map((settlement) => ({ kind: 'settlement', id: settlement.settlementId, label: settlement.label } satisfies DomainTargetDto)),
    ],
    actions: [
      action('found_village', foundVillage.enabled, foundVillage.reason),
      action('found_institution', foundInstitution.enabled, foundInstitution.reason),
      action('start_research', startResearch.enabled, startResearch.reason),
      action('declare_war', declareWar.enabled, declareWar.reason),
      action('propose_peace', proposePeace.enabled, proposePeace.reason),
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

const M9_ONLY_MYSTERY_REASON = '秘境仅适用于「标准与传承」世界；当前 M6 世界没有秘境。';

function mysteryDto(source: M6DomainSource) {
  return {
    ...base(source, 'mystery' as const),
    targets: [] as readonly DomainTargetDto[],
    actions: [
      action('explore_ruin', false, M9_ONLY_MYSTERY_REASON),
      action('confront_creature', false, M9_ONLY_MYSTERY_REASON),
      action('offer_pact', false, M9_ONLY_MYSTERY_REASON),
      action('break_pact', false, M9_ONLY_MYSTERY_REASON),
      action('transfer_artifact', false, M9_ONLY_MYSTERY_REASON),
      action('enter_realm', false, M9_ONLY_MYSTERY_REASON),
      action('leave_realm', false, M9_ONLY_MYSTERY_REASON),
    ],
    ruins: [],
    artifacts: [],
    creatures: [],
    pacts: [],
    realms: [],
    breakthroughs: [],
    maxAwakenedBeings: 0,
    maxAwakenedPerCharacter: 0,
  };
}

const M9_ONLY_LEGACY_REASON = '传承与历史仅适用于「标准与传承」世界；当前 M6 世界没有该功能。';

function legacyDto(source: M6DomainSource, query: DomainQuery<'legacy'>) {
  const page = query.page ?? 0;
  const pageSize = query.pageSize ?? 20;
  return {
    ...base(source, 'legacy' as const),
    targets: [] as readonly DomainTargetDto[],
    actions: [
      action('select_start_character', false, M9_ONLY_LEGACY_REASON),
    ],
    startWindow: {
      open: false,
      startMonth: null,
      latestMonth: source.state.clock.monthIndex,
      selectedCharacterId: null,
      closedReason: M9_ONLY_LEGACY_REASON,
    },
    startCharacters: [] as readonly DomainTargetDto[],
    branches: [],
    snapshots: [],
    legends: {
      page,
      pageSize,
      total: 0,
      hasNext: false,
      entries: [],
      archiveFloor: source.state.archiveFloorSequence,
      legacyUnavailable: source.state.legacyEventsUnavailable,
    },
    maxBranches: 0,
    maxSnapshotsPerBranch: 0,
    archiveGap: {
      archiveFloor: source.state.archiveFloorSequence,
      legacyUnavailable: source.state.legacyEventsUnavailable,
      complete: source.state.legacyEventsUnavailable === 0,
    },
  };
}

function modsDto(source: M6DomainSource) {
  return {
    ...base(source, 'mods' as const),
    targets: [] as readonly DomainTargetDto[],
    actions: [
      action('mod.install', false, M6_SESSION_FREE_REASON_MODS),
      action('mod.enable', false, M6_SESSION_FREE_REASON_MODS),
      action('mod.disable', false, M6_SESSION_FREE_REASON_MODS),
      action('mod.remove', false, M6_SESSION_FREE_REASON_MODS),
      action('mod.export', false, M6_SESSION_FREE_REASON_MODS),
    ],
    mods: [],
    scenarios: [],
    validation: null,
    sessionEngine: 'm6' as const,
    modManagementAllowed: false,
    modManagementReason: M6_SESSION_FREE_REASON_MODS,
  };
}

function intelDto(source: M6DomainSource) {
  const state = source.state;
  const controlled = controlledOf(state);
  const living = state.characters.filter((character) => character.status === 'living').length;
  return {
    ...base(source, 'intel' as const),
    targets: [] as readonly DomainTargetDto[],
    actions: [] as readonly DomainActionDto[],
    facts: [
      {
        id: 'm6:month',
        label: '当前月份',
        detail: `第 ${state.clock.monthIndex} 月`,
        monthIndex: state.clock.monthIndex,
        source: 'm6',
      },
      {
        id: 'm6:population',
        label: '在世人口',
        detail: `${living} / ${state.characters.length}`,
        monthIndex: state.clock.monthIndex,
        source: 'm6',
      },
      {
        id: 'm6:nations',
        label: '国家数量',
        detail: `${source.queries.nations.length}`,
        monthIndex: state.clock.monthIndex,
        source: 'm6',
      },
      ...(controlled === null
        ? []
        : [{
          id: 'm6:controlled',
          label: '受控角色',
          detail: characterLabel(state, controlled.characterId),
          monthIndex: state.clock.monthIndex,
          source: 'm6',
        }]),
    ],
  };
}

function loreDto(source: M6DomainSource) {
  const entries = [
    ...m6TravelDestinationOptions().map((option) => ({
      id: option.value,
      kind: 'province',
      kindLabel: '省份',
      label: option.label,
      detail: `相邻省份：${m6AdjacentProvinces(option.value).map(localizeM6ProvinceId).join('、') || '无'}`,
      source: 'm6',
    })),
    ...m6TrainingSkillOptions().map((option) => ({
      id: option.value,
      kind: 'skill',
      kindLabel: '技能',
      label: option.label,
      detail: '可修行技能',
      source: 'm6',
    })),
    ...m6BlueprintChoices().map((option) => ({
      id: option.blueprintId,
      kind: 'blueprint',
      kindLabel: '制度蓝图',
      label: localizeM6BlueprintName(option.blueprintId),
      detail: m6BlueprintUpkeepText(option.blueprintId),
      source: 'm6',
    })),
    ...source.queries.knowledge.map((entry) => ({
      id: entry.knowledgeId,
      kind: 'knowledge',
      kindLabel: '知识',
      label: localizeM6KnowledgeName(entry.knowledgeId),
      detail: statusLabelOf(M6_KNOWLEDGE_STATUS_KEYS, entry.status),
      source: 'm6',
    })),
  ];
  return {
    ...base(source, 'lore' as const),
    targets: [] as readonly DomainTargetDto[],
    actions: [] as readonly DomainActionDto[],
    entries,
  };
}

function developerDto(source: M6DomainSource) {
  const state = source.state;
  const controlledId = state.politics.controlledCharacterId;
  const templateIds = [...new Set(state.characters.map((character) => character.templateId))].sort();
  const characters = state.characters
    .map((character) => ({
      characterId: character.characterId,
      label: characterLabel(state, character.characterId),
      templateId: character.templateId,
      locationId: character.locationId,
      ageMonths: character.ageMonths,
      status: character.status === 'living' ? 'living' as const : 'deceased' as const,
      controlled: character.characterId === controlledId,
    }))
    .sort((left, right) => (left.characterId < right.characterId ? -1 : 1));
  return {
    ...base(source, 'developer' as const),
    targets: [
      ...templateIds.map((templateId) => ({
        kind: 'template',
        id: templateId,
        label: localizeM6CharacterTemplateName(templateId),
      } satisfies DomainTargetDto)),
      ...m6TravelDestinationOptions().map((option) => ({
        kind: 'location',
        id: option.value,
        label: option.label,
      } satisfies DomainTargetDto)),
    ],
    actions: [
      action('create_birth', true, null),
      action('set_focus', true, null),
      action('set_sandbox_settings', true, null),
    ],
    characters,
    templates: templateIds.map((templateId) => ({
      kind: 'template',
      id: templateId,
      label: localizeM6CharacterTemplateName(templateId),
    })),
    locations: m6TravelDestinationOptions().map((option) => ({
      kind: 'location',
      id: option.value,
      label: option.label,
    })),
    lifespan: {
      minBp: 1_000,
      maxBp: 10_000,
      defaultBp: M5_STANDARD_LIFESPAN_SCALE_BP,
      currentBp: state.sandbox.lifespanScaleBp,
    },
    developerEnabled: true,
  };
}

/**
 * Builds one M6 domain DTO. `creation`, `mods`, `intel` and `lore` are
 * session-free kinds; every other kind requires the M6 session source.
 */
export function buildM6Domain<K extends DomainKind>(
  source: M6DomainSource,
  query: DomainQuery<K>,
): DomainDto<K> {
  switch (query.kind) {
    case 'creation':
      return creationDto(source) as unknown as DomainDto<K>;
    case 'map':
      return mapDto(source, query as DomainQuery<'map'>) as unknown as DomainDto<K>;
    case 'skills':
      return skillsDto(source, query as DomainQuery<'skills'>) as unknown as DomainDto<K>;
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
      // Exhaustive over DomainKind; unreachable at type level.
      const exhaustive: never = query.kind;
      throw new Error(`Unsupported M6 domain kind: ${String(exhaustive)}`);
    }
  }
}
