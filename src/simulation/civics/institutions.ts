/**
 * M6 civics pure institution rules (design §3.2, §4.2 I-06, §5 M6-3, §10).
 *
 * Covers blueprint instantiation (cost, role slots, vacancy filling), upkeep
 * unpaid marking via the shared economy module, rise/decline transitions
 * (active -> declining -> dissolved, recovery) and NPC emergence through the
 * injected `m6_institution` RNG stream. Every function is pure: it never
 * mutates inputs and returns the state-patch + economy-operations +
 * event-drafts triple the engine applies. Content and world-state projections
 * are injected, so this module never imports the engine, persistence, workers,
 * app or `../core/m6*`.
 */
import { compareStableIds, formatSequenceId } from '../core/ids';
import { M6_RNG_STREAMS, type M6RngStreamName } from './streams';
import type {
  CivicsBlueprintId,
  CivicsInstitution,
  CivicsInstitutionStatus,
  CivicsKnowledge,
  CivicsKnowledgeId,
} from './types';
import {
  CIVICS_RESOURCE_IDS,
  type CivicsAccountProjection,
  type CivicsBlueprintResourceCost,
  type CivicsBlueprintUpkeepContent,
  type CivicsEconomyOperation,
} from './economyEffects';

export type CivicsBlueprintEmergenceContent =
  | { readonly kind: 'host_food_at_least'; readonly minimumFood: number }
  | { readonly kind: 'host_materials_at_most'; readonly maximumMaterials: number }
  | {
      readonly kind: 'province_scholars_and_materials';
      readonly minimumScholars: number;
      readonly minimumMaterials: number;
    }
  | {
      readonly kind: 'active_academy_and_low_carrier_knowledge';
      readonly maximumCarriers: number;
    }
  | { readonly kind: 'at_war_or_legitimacy_below'; readonly legitimacyBelowBP: number }
  | { readonly kind: 'capital_and_legitimacy_below'; readonly legitimacyBelowBP: number };

export interface CivicsInstitutionBlueprintContent extends CivicsBlueprintUpkeepContent {
  readonly roleSlots: readonly string[];
  readonly buildCost: CivicsBlueprintResourceCost;
  readonly emergence: CivicsBlueprintEmergenceContent;
  readonly requiredKnowledgeId: CivicsKnowledgeId | null;
}

export interface CivicsSettlementProjection {
  readonly settlementId: string;
  readonly provinceId: string;
  readonly nationId: string;
}

export interface CivicsNationProjection {
  readonly nationId: string;
  readonly capitalSettlementId: string;
  readonly legitimacyBP: number;
  readonly atWar: boolean;
}

export interface CivicsCharacterProjection {
  readonly characterId: string;
  readonly alive: boolean;
  readonly ageMonths: number;
  readonly locationId: string;
  readonly imprisoned: boolean;
}

export interface CivicsOfficeHolderProjection {
  readonly settlementId: string;
  readonly holderCharacterId: string | null;
}

export interface CivicsInstitutionRuleConfig {
  readonly emergenceBP: number;
  readonly maxNpcInstitutionFoundingsPerMonth: number;
  readonly adultAgeMonths: number;
  readonly maxInstitutions: number;
  readonly unpaidMonthsToDecline: number;
  readonly vacantMonthsToDissolve: number;
  readonly decliningMonthsToDissolve: number;
}

export interface CivicsRngSource {
  nextInt(stream: M6RngStreamName, maxExclusive: number): number;
}

export type CivicsInstitutionEventDraft =
  | {
      readonly type: 'institution_founded';
      readonly payload: {
        readonly institutionId: string;
        readonly blueprintId: CivicsBlueprintId;
        readonly settlementId: string;
        readonly founderCharacterId: string;
        readonly trigger: 'player' | 'emergence';
        readonly cost: { readonly food: number; readonly materials: number };
      };
    }
  | {
      readonly type: 'institution_role_changed';
      readonly payload: {
        readonly institutionId: string;
        readonly slotId: string;
        readonly previousHolderId: string | null;
        readonly holderId: string | null;
        readonly reason: 'assigned' | 'holder_died' | 'holder_unavailable';
      };
    }
  | {
      readonly type: 'institution_status_changed';
      readonly payload: {
        readonly institutionId: string;
        readonly from: CivicsInstitutionStatus;
        readonly to: CivicsInstitutionStatus | 'dissolved';
        readonly reason: 'upkeep_unpaid' | 'recovered' | 'roles_vacant' | 'decline_timeout';
      };
    };

export interface CivicsInstitutionStatePatch {
  readonly institutions: readonly CivicsInstitution[];
  readonly nextInstitutionSerial: number;
}

export interface CivicsInstitutionRuleResult {
  readonly patch: CivicsInstitutionStatePatch;
  readonly economy: readonly CivicsEconomyOperation[];
  readonly events: readonly CivicsInstitutionEventDraft[];
}

export type CivicsInstitutionRejectionCode =
  | 'UNKNOWN_BLUEPRINT'
  | 'UNKNOWN_SETTLEMENT'
  | 'FOUNDER_UNAUTHORIZED'
  | 'BLUEPRINT_LOCKED'
  | 'INSTITUTION_EXISTS'
  | 'INSTITUTION_CAP'
  | 'DEMAND_NOT_MET'
  | 'INSUFFICIENT_STOCK'
  | 'PROBABILITY_GATE';

export interface CivicsInstitutionRejection {
  readonly ok: false;
  readonly code: CivicsInstitutionRejectionCode;
}

export interface FoundInstitutionRequest {
  readonly settlementId: string;
  readonly blueprintId: CivicsBlueprintId;
  readonly founderCharacterId: string;
  readonly trigger: 'player' | 'emergence';
}

export interface FoundInstitutionInput {
  readonly monthIndex: number;
  readonly institutions: readonly CivicsInstitution[];
  readonly nextInstitutionSerial: number;
  readonly blueprints: readonly CivicsInstitutionBlueprintContent[];
  readonly knowledge: readonly CivicsKnowledge[];
  readonly settlements: readonly CivicsSettlementProjection[];
  readonly nations: readonly CivicsNationProjection[];
  readonly characters: readonly CivicsCharacterProjection[];
  readonly officeHolders: readonly CivicsOfficeHolderProjection[];
  readonly accounts: readonly CivicsAccountProjection[];
  readonly rules: CivicsInstitutionRuleConfig;
  readonly controlledCharacterId: string | null;
  readonly request: FoundInstitutionRequest;
  /** Required only for `trigger: 'emergence'`; draws exactly once on `m6_institution`. */
  readonly rng?: CivicsRngSource;
}

export interface FoundInstitutionSuccess extends CivicsInstitutionRuleResult {
  readonly ok: true;
}

export type FoundInstitutionResult = FoundInstitutionSuccess | CivicsInstitutionRejection;

export interface InstitutionMonthlyInput {
  readonly institutions: readonly CivicsInstitution[];
  readonly nextInstitutionSerial: number;
  readonly blueprints: readonly CivicsInstitutionBlueprintContent[];
  readonly knowledge: readonly CivicsKnowledge[];
  readonly settlements: readonly CivicsSettlementProjection[];
  readonly characters: readonly CivicsCharacterProjection[];
  readonly rules: CivicsInstitutionRuleConfig;
}

export interface InstitutionEmergenceInput {
  readonly monthIndex: number;
  readonly institutions: readonly CivicsInstitution[];
  readonly nextInstitutionSerial: number;
  readonly blueprints: readonly CivicsInstitutionBlueprintContent[];
  readonly knowledge: readonly CivicsKnowledge[];
  readonly settlements: readonly CivicsSettlementProjection[];
  readonly nations: readonly CivicsNationProjection[];
  readonly characters: readonly CivicsCharacterProjection[];
  readonly officeHolders: readonly CivicsOfficeHolderProjection[];
  readonly accounts: readonly CivicsAccountProjection[];
  readonly rules: CivicsInstitutionRuleConfig;
  readonly controlledCharacterId: string | null;
  readonly rng: CivicsRngSource;
}

const ACCOUNT_KEY_SEPARATOR = '\u0000';

function accountKey(settlementId: string, resourceId: string): string {
  return `${settlementId}${ACCOUNT_KEY_SEPARATOR}${resourceId}`;
}

function roleSlotIds(blueprint: CivicsInstitutionBlueprintContent): string[] {
  return [...blueprint.roleSlots].sort(compareStableIds);
}

function isRoleEligible(
  character: CivicsCharacterProjection,
  provinceId: string,
  rules: CivicsInstitutionRuleConfig,
): boolean {
  return character.alive
    && character.ageMonths >= rules.adultAgeMonths
    && character.locationId === provinceId
    && !character.imprisoned;
}

function heldRoleIds(institutions: readonly CivicsInstitution[]): Set<string> {
  const held = new Set<string>();
  for (const institution of institutions) {
    for (const holder of Object.values(institution.roles)) {
      if (holder !== null) held.add(holder);
    }
  }
  return held;
}

function isDemandSatisfied(
  blueprint: CivicsInstitutionBlueprintContent,
  context: {
    readonly settlement: CivicsSettlementProjection;
    readonly foodBalance: number;
    readonly materialsBalance: number;
    readonly knowledge: readonly CivicsKnowledge[];
    readonly institutions: readonly CivicsInstitution[];
    readonly characters: readonly CivicsCharacterProjection[];
    readonly nations: readonly CivicsNationProjection[];
    readonly rules: CivicsInstitutionRuleConfig;
    readonly blueprintById: ReadonlyMap<string, CivicsInstitutionBlueprintContent>;
  },
): boolean {
  const emergence = blueprint.emergence;
  if (emergence.kind === 'host_food_at_least') {
    return context.foodBalance >= emergence.minimumFood;
  }
  if (emergence.kind === 'host_materials_at_most') {
    return context.materialsBalance <= emergence.maximumMaterials;
  }
  if (emergence.kind === 'province_scholars_and_materials') {
    const excluded = heldRoleIds(context.institutions);
    const scholars = context.characters.filter((character) =>
      !excluded.has(character.characterId)
      && isRoleEligible(character, context.settlement.provinceId, context.rules)).length;
    return scholars >= emergence.minimumScholars
      && context.materialsBalance >= emergence.minimumMaterials;
  }
  if (emergence.kind === 'active_academy_and_low_carrier_knowledge') {
    const hasActiveAcademy = context.institutions.some((institution) =>
      institution.settlementId === context.settlement.settlementId
      && institution.status === 'active'
      && context.blueprintById.get(institution.blueprintId)?.effect.kind === 'research_and_transmission');
    const hasLowCarrierKnown = context.knowledge.some((entry) =>
      entry.status === 'known' && entry.carrierIds.length <= emergence.maximumCarriers);
    return hasActiveAcademy && hasLowCarrierKnown;
  }
  if (emergence.kind === 'at_war_or_legitimacy_below') {
    const nation = context.nations.find((candidate) => candidate.nationId === context.settlement.nationId);
    return nation !== undefined && (nation.atWar || nation.legitimacyBP < emergence.legitimacyBelowBP);
  }
  const nation = context.nations.find((candidate) => candidate.nationId === context.settlement.nationId);
  return nation !== undefined
    && nation.capitalSettlementId === context.settlement.settlementId
    && nation.legitimacyBP < emergence.legitimacyBelowBP;
}

function sortInstitutions(institutions: readonly CivicsInstitution[]): CivicsInstitution[] {
  return [...institutions].sort((left, right) => compareStableIds(left.institutionId, right.institutionId));
}

function applySpending(
  accounts: readonly CivicsAccountProjection[],
  operations: readonly CivicsEconomyOperation[],
): CivicsAccountProjection[] {
  const spent = new Map<string, number>();
  for (const operation of operations) {
    if (operation.kind !== 'consumption') continue;
    const key = accountKey(operation.settlementId, operation.resourceId);
    spent.set(key, (spent.get(key) ?? 0) + operation.amount);
  }
  return accounts.map((account) => {
    const amount = spent.get(accountKey(account.settlementId, account.resourceId));
    return amount === undefined ? { ...account } : { ...account, balance: account.balance - amount };
  });
}

/**
 * Shared founding rule used by both the player command path and NPC emergence.
 * Player requests skip only the demand condition and probability gate; cost,
 * authority, unlock, uniqueness and cap checks always run.
 */
export function foundInstitution(input: FoundInstitutionInput): FoundInstitutionResult {
  const request = input.request;
  const blueprintById = new Map<string, CivicsInstitutionBlueprintContent>();
  for (const blueprint of input.blueprints) blueprintById.set(blueprint.blueprintId, blueprint);
  const blueprint = blueprintById.get(request.blueprintId);
  if (!blueprint) return { ok: false, code: 'UNKNOWN_BLUEPRINT' };

  const settlementById = new Map<string, CivicsSettlementProjection>();
  for (const settlement of input.settlements) settlementById.set(settlement.settlementId, settlement);
  const settlement = settlementById.get(request.settlementId);
  if (!settlement) return { ok: false, code: 'UNKNOWN_SETTLEMENT' };

  const characterById = new Map<string, CivicsCharacterProjection>();
  for (const character of input.characters) characterById.set(character.characterId, character);
  const officeHolderBySettlement = new Map<string, string | null>();
  for (const office of input.officeHolders) {
    officeHolderBySettlement.set(office.settlementId, office.holderCharacterId);
  }
  const authorized = officeHolderBySettlement.get(settlement.settlementId) === request.founderCharacterId
    && (characterById.get(request.founderCharacterId)?.alive ?? false);
  if (!authorized) return { ok: false, code: 'FOUNDER_UNAUTHORIZED' };
  if (request.trigger === 'emergence' && request.founderCharacterId === input.controlledCharacterId) {
    return { ok: false, code: 'FOUNDER_UNAUTHORIZED' };
  }

  const knowledgeStatus = new Map<string, CivicsKnowledge['status']>();
  for (const entry of input.knowledge) knowledgeStatus.set(entry.knowledgeId, entry.status);
  if (blueprint.requiredKnowledgeId !== null
    && knowledgeStatus.get(blueprint.requiredKnowledgeId) !== 'known') {
    return { ok: false, code: 'BLUEPRINT_LOCKED' };
  }

  const existing = input.institutions;
  if (existing.some((institution) =>
    institution.settlementId === settlement.settlementId
    && institution.blueprintId === blueprint.blueprintId)) {
    return { ok: false, code: 'INSTITUTION_EXISTS' };
  }
  if (existing.length >= input.rules.maxInstitutions) {
    return { ok: false, code: 'INSTITUTION_CAP' };
  }

  const balances = new Map<string, number>();
  for (const account of input.accounts) {
    balances.set(accountKey(account.settlementId, account.resourceId), account.balance);
  }
  const foodBalance = balances.get(accountKey(settlement.settlementId, CIVICS_RESOURCE_IDS.food)) ?? 0;
  const materialsBalance = balances.get(accountKey(settlement.settlementId, CIVICS_RESOURCE_IDS.materials)) ?? 0;

  if (request.trigger === 'emergence') {
    const demand = isDemandSatisfied(blueprint, {
      settlement,
      foodBalance,
      materialsBalance,
      knowledge: input.knowledge,
      institutions: existing,
      characters: input.characters,
      nations: input.nations,
      rules: input.rules,
      blueprintById,
    });
    if (!demand) return { ok: false, code: 'DEMAND_NOT_MET' };
  }

  if (foodBalance < blueprint.buildCost.food
    || materialsBalance < blueprint.buildCost.materials) {
    return { ok: false, code: 'INSUFFICIENT_STOCK' };
  }

  if (request.trigger === 'emergence') {
    if (!input.rng) throw new Error('Civics RNG source is required for emergence founding');
    const draw = input.rng.nextInt(M6_RNG_STREAMS.institution, 10_000);
    if (draw >= input.rules.emergenceBP) return { ok: false, code: 'PROBABILITY_GATE' };
  }

  const claimed = heldRoleIds(existing);
  const sortedCharacters = [...input.characters].sort((left, right) =>
    compareStableIds(left.characterId, right.characterId));
  const slots = roleSlotIds(blueprint);
  const roleEntries: [string, string | null][] = [];
  const assignments: { slotId: string; holderId: string }[] = [];
  for (const slotId of slots) {
    let picked: string | null = null;
    for (const character of sortedCharacters) {
      if (claimed.has(character.characterId)) continue;
      if (!isRoleEligible(character, settlement.provinceId, input.rules)) continue;
      picked = character.characterId;
      break;
    }
    if (picked !== null) {
      claimed.add(picked);
      assignments.push({ slotId, holderId: picked });
    }
    roleEntries.push([slotId, picked]);
  }
  const roles = Object.fromEntries(roleEntries) as Record<string, string | null>;
  const institutionId = formatSequenceId('institution', input.nextInstitutionSerial);
  const institution: CivicsInstitution = {
    institutionId,
    blueprintId: blueprint.blueprintId,
    settlementId: settlement.settlementId,
    status: 'active',
    foundedMonthIndex: input.monthIndex,
    roles,
    unpaidMonths: 0,
    vacantMonths: 0,
    decliningMonths: 0,
  };
  const institutions = sortInstitutions([...existing, institution]);
  const economy: CivicsEconomyOperation[] = [];
  if (blueprint.buildCost.food > 0) {
    economy.push({
      kind: 'consumption',
      settlementId: settlement.settlementId,
      resourceId: CIVICS_RESOURCE_IDS.food,
      amount: blueprint.buildCost.food,
    });
  }
  if (blueprint.buildCost.materials > 0) {
    economy.push({
      kind: 'consumption',
      settlementId: settlement.settlementId,
      resourceId: CIVICS_RESOURCE_IDS.materials,
      amount: blueprint.buildCost.materials,
    });
  }
  const events: CivicsInstitutionEventDraft[] = [
    {
      type: 'institution_founded',
      payload: {
        institutionId,
        blueprintId: blueprint.blueprintId,
        settlementId: settlement.settlementId,
        founderCharacterId: request.founderCharacterId,
        trigger: request.trigger,
        cost: { food: blueprint.buildCost.food, materials: blueprint.buildCost.materials },
      },
    },
    ...assignments.map((assignment): CivicsInstitutionEventDraft => ({
      type: 'institution_role_changed',
      payload: {
        institutionId,
        slotId: assignment.slotId,
        previousHolderId: null,
        holderId: assignment.holderId,
        reason: 'assigned',
      },
    })),
  ];
  return {
    ok: true,
    patch: { institutions, nextInstitutionSerial: input.nextInstitutionSerial + 1 },
    economy,
    events,
  };
}

interface WorkingInstitution {
  readonly source: CivicsInstitution;
  readonly blueprint: CivicsInstitutionBlueprintContent;
  readonly slots: readonly string[];
  readonly originalRoles: Map<string, string | null>;
  readonly cleanedRoles: Map<string, string | null>;
  readonly removalReasons: Map<string, 'holder_died' | 'holder_unavailable'>;
}

/**
 * M6-3 institution monthly stage: cleanup dead/unavailable/duplicate holders,
 * refill vacancies with the stable-smallest eligible candidate, then apply the
 * rise/decline state machine. Status events are returned in stable
 * institutionId order; dissolved instances are removed from the patch.
 */
export function resolveInstitutionMonthly(input: InstitutionMonthlyInput): CivicsInstitutionRuleResult {
  const blueprintById = new Map<string, CivicsInstitutionBlueprintContent>();
  for (const blueprint of input.blueprints) blueprintById.set(blueprint.blueprintId, blueprint);
  const settlementById = new Map<string, CivicsSettlementProjection>();
  for (const settlement of input.settlements) settlementById.set(settlement.settlementId, settlement);
  const charactersSorted = [...input.characters].sort((left, right) =>
    compareStableIds(left.characterId, right.characterId));
  const characterById = new Map<string, CivicsCharacterProjection>();
  for (const character of input.characters) characterById.set(character.characterId, character);
  const knowledgeStatus = new Map<string, CivicsKnowledge['status']>();
  for (const entry of input.knowledge) knowledgeStatus.set(entry.knowledgeId, entry.status);

  const claimed = new Set<string>();
  const working: WorkingInstitution[] = [];
  for (const institution of sortInstitutions(input.institutions)) {
    const blueprint = blueprintById.get(institution.blueprintId);
    if (!blueprint) throw new Error(`Unknown civics blueprint ${institution.blueprintId}`);
    const slots = roleSlotIds(blueprint);
    const originalRoles = new Map<string, string | null>();
    const cleanedRoles = new Map<string, string | null>();
    const removalReasons = new Map<string, 'holder_died' | 'holder_unavailable'>();
    const provinceId = settlementById.get(institution.settlementId)?.provinceId ?? '';
    for (const slotId of slots) {
      const holderId = Object.hasOwn(institution.roles, slotId) ? institution.roles[slotId] ?? null : null;
      originalRoles.set(slotId, holderId);
      if (holderId === null) {
        cleanedRoles.set(slotId, null);
        continue;
      }
      const character = characterById.get(holderId);
      if (!character || !character.alive) {
        cleanedRoles.set(slotId, null);
        removalReasons.set(slotId, 'holder_died');
        continue;
      }
      if (!isRoleEligible(character, provinceId, input.rules) || claimed.has(holderId)) {
        cleanedRoles.set(slotId, null);
        removalReasons.set(slotId, 'holder_unavailable');
        continue;
      }
      cleanedRoles.set(slotId, holderId);
      claimed.add(holderId);
    }
    working.push({ source: institution, blueprint, slots, originalRoles, cleanedRoles, removalReasons });
  }

  // Refill vacancies in stable institutionId/slotId order.
  for (const item of working) {
    const provinceId = settlementById.get(item.source.settlementId)?.provinceId ?? '';
    if (provinceId === '') continue;
    for (const slotId of item.slots) {
      if (item.cleanedRoles.get(slotId) !== null) continue;
      const candidate = charactersSorted.find((character) =>
        isRoleEligible(character, provinceId, input.rules) && !claimed.has(character.characterId));
      if (!candidate) continue;
      item.cleanedRoles.set(slotId, candidate.characterId);
      claimed.add(candidate.characterId);
    }
  }

  const roleEvents: CivicsInstitutionEventDraft[] = [];
  const statusEvents: CivicsInstitutionEventDraft[] = [];
  const surviving: CivicsInstitution[] = [];

  for (const item of working) {
    const roleEntries: [string, string | null][] = [];
    for (const slotId of item.slots) {
      const before = item.originalRoles.get(slotId) ?? null;
      const after = item.cleanedRoles.get(slotId) ?? null;
      roleEntries.push([slotId, after]);
      if (before === after) continue;
      if (after !== null) {
        roleEvents.push({
          type: 'institution_role_changed',
          payload: {
            institutionId: item.source.institutionId,
            slotId,
            previousHolderId: before,
            holderId: after,
            reason: 'assigned',
          },
        });
      } else if (before !== null) {
        roleEvents.push({
          type: 'institution_role_changed',
          payload: {
            institutionId: item.source.institutionId,
            slotId,
            previousHolderId: before,
            holderId: null,
            reason: item.removalReasons.get(slotId) ?? 'holder_unavailable',
          },
        });
      }
    }
    const roles = Object.fromEntries(roleEntries) as Record<string, string | null>;
    const allVacant = item.slots.every((slotId) => roles[slotId] === null || roles[slotId] === undefined);
    const rolesComplete = item.slots.every((slotId) => roles[slotId] !== null && roles[slotId] !== undefined);
    const vacantMonths = allVacant ? item.source.vacantMonths + 1 : 0;
    const requiredKnown = item.blueprint.requiredKnowledgeId === null
      || knowledgeStatus.get(item.blueprint.requiredKnowledgeId) === 'known';

    let status: CivicsInstitutionStatus = item.source.status;
    let decliningMonths = item.source.decliningMonths;
    let dissolved = false;
    let statusEvent: CivicsInstitutionEventDraft | null = null;

    if (item.source.status === 'active') {
      if (vacantMonths >= input.rules.vacantMonthsToDissolve) {
        dissolved = true;
        statusEvent = {
          type: 'institution_status_changed',
          payload: {
            institutionId: item.source.institutionId,
            from: 'active',
            to: 'dissolved',
            reason: 'roles_vacant',
          },
        };
      } else if (item.source.unpaidMonths >= input.rules.unpaidMonthsToDecline) {
        status = 'declining';
        decliningMonths = 0;
        statusEvent = {
          type: 'institution_status_changed',
          payload: {
            institutionId: item.source.institutionId,
            from: 'active',
            to: 'declining',
            reason: 'upkeep_unpaid',
          },
        };
      }
    } else if (item.source.unpaidMonths === 0 && rolesComplete && requiredKnown) {
      status = 'active';
      decliningMonths = 0;
      statusEvent = {
        type: 'institution_status_changed',
        payload: {
          institutionId: item.source.institutionId,
          from: 'declining',
          to: 'active',
          reason: 'recovered',
        },
      };
    } else {
      decliningMonths = item.source.decliningMonths + 1;
      if (vacantMonths >= input.rules.vacantMonthsToDissolve) {
        dissolved = true;
        statusEvent = {
          type: 'institution_status_changed',
          payload: {
            institutionId: item.source.institutionId,
            from: 'declining',
            to: 'dissolved',
            reason: 'roles_vacant',
          },
        };
      } else if (decliningMonths >= input.rules.decliningMonthsToDissolve) {
        dissolved = true;
        statusEvent = {
          type: 'institution_status_changed',
          payload: {
            institutionId: item.source.institutionId,
            from: 'declining',
            to: 'dissolved',
            reason: 'decline_timeout',
          },
        };
      }
    }

    if (statusEvent) statusEvents.push(statusEvent);
    if (dissolved) continue;
    surviving.push({
      ...item.source,
      status,
      roles,
      vacantMonths,
      decliningMonths,
    });
  }

  return {
    patch: { institutions: surviving, nextInstitutionSerial: input.nextInstitutionSerial },
    economy: [],
    events: [...roleEvents, ...statusEvents],
  };
}

/**
 * M6-3 NPC emergence stage: evaluates every (settlement, blueprint) pair in
 * stable ID order, drawing once from `m6_institution` only when the candidate
 * passes every non-probability condition. At most
 * `maxNpcInstitutionFoundingsPerMonth` institutions are founded per month.
 */
export function resolveInstitutionEmergence(input: InstitutionEmergenceInput): CivicsInstitutionRuleResult {
  const maxFoundings = Math.max(0, input.rules.maxNpcInstitutionFoundingsPerMonth);
  const settlements = [...input.settlements].sort((left, right) =>
    compareStableIds(left.settlementId, right.settlementId));
  const blueprints = [...input.blueprints].sort((left, right) =>
    compareStableIds(left.blueprintId, right.blueprintId));
  const officeHolderBySettlement = new Map<string, string | null>();
  for (const office of input.officeHolders) {
    officeHolderBySettlement.set(office.settlementId, office.holderCharacterId);
  }

  let institutions = sortInstitutions(input.institutions);
  let nextInstitutionSerial = input.nextInstitutionSerial;
  let accounts = input.accounts.map((account) => ({ ...account }));
  const economy: CivicsEconomyOperation[] = [];
  const events: CivicsInstitutionEventDraft[] = [];
  let foundings = 0;

  for (const settlement of settlements) {
    if (foundings >= maxFoundings) break;
    const founderCharacterId = officeHolderBySettlement.get(settlement.settlementId) ?? null;
    if (founderCharacterId === null) continue;
    for (const blueprint of blueprints) {
      if (foundings >= maxFoundings) break;
      const result = foundInstitution({
        monthIndex: input.monthIndex,
        institutions,
        nextInstitutionSerial,
        blueprints: input.blueprints,
        knowledge: input.knowledge,
        settlements: input.settlements,
        nations: input.nations,
        characters: input.characters,
        officeHolders: input.officeHolders,
        accounts,
        rules: input.rules,
        controlledCharacterId: input.controlledCharacterId,
        request: {
          settlementId: settlement.settlementId,
          blueprintId: blueprint.blueprintId,
          founderCharacterId,
          trigger: 'emergence',
        },
        rng: input.rng,
      });
      if (!result.ok) continue;
      institutions = [...result.patch.institutions];
      nextInstitutionSerial = result.patch.nextInstitutionSerial;
      economy.push(...result.economy);
      events.push(...result.events);
      accounts = applySpending(accounts, result.economy);
      foundings += 1;
    }
  }

  return {
    patch: { institutions, nextInstitutionSerial },
    economy,
    events,
  };
}
