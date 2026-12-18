/**
 * M6 civics monthly stage orchestration (design §5 M6-1..M6-7, §4.3).
 *
 * Pure orchestration over the C3-C7 civics rule modules: every stage receives
 * projections of the engine state, evolves them locally in stage order, and
 * returns the combined civics patch + ordered economy operations + event
 * drafts the engine applies. No engine, persistence, worker, app or
 * `../core/m6*` module is imported, so the file stays inside the civics
 * boundary. Randomness is only the injected `m6_*` RNG source.
 *
 * Stage order (design §5):
 *   M6-1 civics_economy  -> institutions upkeep/production + research advance
 *   M6-2 knowledge       -> carrier cleanup, teaching, academy, archive,
 *                           breakthrough/invention, loss, NPC research start
 *   M6-3 institutions    -> holder cleanup/refill, rise/decline, NPC emergence
 *   M6-4 villages        -> NPC village founding (m6_village)
 *   M6-5 nations         -> ruler sync, legitimacy, secession, dissolution
 *   M6-6 war             -> NPC declarations, supply, campaigns, outcomes
 * M6-7 counters and budget validation are performed by the engine.
 */

import { compareStableIds, deriveStableId } from '../core/ids';
import {
  CIVICS_RESOURCE_IDS,
  resolveInstitutionEconomyMonth,
  type CivicsAccountProjection,
} from './economyEffects';
import {
  resolveInstitutionEmergence,
  resolveInstitutionMonthly,
  type CivicsCharacterProjection,
  type CivicsInstitutionBlueprintContent,
  type CivicsInstitutionEventDraft,
  type CivicsRngSource,
  type CivicsSettlementProjection,
} from './institutions';
import {
  advanceResearchMonth,
  cancelInactiveResearchProjects,
  detachInactiveArchiveLinks,
  resolveKnowledgeMonthly,
  startResearch,
  type CivicsKnowledgeCharacterProjection,
  type CivicsKnowledgeContentEntry as KnowledgeRuleContentEntry,
  type CivicsKnowledgeEventDraft,
  type CivicsKnowledgeRuleConfig,
  type CivicsResearchAdvanceResult,
  type CivicsTeachingCompletion,
} from './knowledge';
import {
  resolveNationsMonth,
  type NationsClan,
  type NationsClanMembership,
  type NationsRules,
} from './nations';
import {
  resolveWarMonth,
  type WarRules,
  type WarStateProjection,
} from './war';
import {
  planNpcVillageFounding,
  type VillageDelegation,
  type VillageFoundingRules,
  type VillageOffice,
} from './villages';
import type {
  CivicsInstitution,
  CivicsState,
} from './types';

// ---------------------------------------------------------------------------
// Public projections and content slices (injected by m6Engine.ts)
// ---------------------------------------------------------------------------

export interface CivicsMonthlyCharacter {
  readonly characterId: string;
  readonly alive: boolean;
  readonly ageMonths: number;
  readonly locationId: string;
  readonly imprisoned: boolean;
  readonly skillXP: number;
}

export interface CivicsMonthlyMembership {
  readonly officeId: string;
  readonly characterId: string;
  readonly status: 'active' | 'inactive';
}

export interface CivicsMonthlySettlement {
  readonly settlementId: string;
  readonly provinceId: string;
  readonly population: number;
}

export interface CivicsMonthlyAccount {
  readonly settlementId: string;
  readonly resourceId: string;
  readonly balance: number;
}

export interface CivicsMonthlyLimits {
  readonly maxInstitutions: number;
  readonly maxKnowledgeCarriers: number;
  readonly maxResearchProjects: number;
  readonly maxWars: number;
  readonly maxTruces: number;
  readonly maxVillages: number;
  readonly maxSettlements: number;
  readonly maxSettlementsPerProvince: number;
  readonly provinces: readonly string[];
  readonly provinceAdjacency: Readonly<Record<string, readonly string[]>>;
}

export interface CivicsMonthlyContent {
  readonly blueprints: readonly CivicsInstitutionBlueprintContent[];
  readonly knowledgeEntries: readonly KnowledgeRuleContentEntry[];
  readonly rules: {
    readonly emergenceBP: number;
    readonly maxNpcInstitutionFoundingsPerMonth: number;
    readonly adultAgeMonths: number;
    readonly blueprintLifecycle: {
      readonly unpaidMonthsToDecline: number;
      readonly vacantMonthsToDissolve: number;
      readonly decliningMonthsToDissolve: number;
    };
    readonly founding: Omit<
      VillageFoundingRules,
      'adultAgeMonths' | 'maxVillages' | 'maxSettlements' | 'maxSettlementsPerProvince' | 'villageRates' | 'resourceIds'
    >;
    readonly villageRates: VillageFoundingRules['villageRates'];
    readonly legitimacy: NationsRules['legitimacy'];
    readonly secession: NationsRules['secession'];
    readonly initialNations: NationsRules['initialNations'];
    readonly war: Omit<WarRules, 'legitimacy' | 'maxWars' | 'maxTruces'>;
    readonly research: Omit<CivicsKnowledgeRuleConfig, 'maxKnowledgeCarriers' | 'maxResearchProjects' | 'probabilityScaleBP'>;
  };
  readonly limits: CivicsMonthlyLimits;
}

export interface CivicsMonthlyInput {
  readonly monthIndex: number;
  readonly controlledCharacterId: string | null;
  readonly characters: readonly CivicsMonthlyCharacter[];
  readonly clans: readonly NationsClan[];
  readonly clanMemberships: readonly NationsClanMembership[];
  readonly offices: readonly VillageOffice[];
  readonly memberships: readonly CivicsMonthlyMembership[];
  readonly settlementAuthorityById: Readonly<Record<string, string>>;
  readonly delegations: readonly VillageDelegation[];
  readonly settlements: readonly CivicsMonthlySettlement[];
  readonly accounts: readonly CivicsMonthlyAccount[];
  readonly civics: CivicsState;
  readonly teachingCompletions: readonly CivicsTeachingCompletion[];
  readonly content: CivicsMonthlyContent;
  readonly rng: CivicsRngSource;
}

export interface CivicsMonthlySettlementUpdate {
  readonly settlementId: string;
  readonly provinceId: string;
  readonly population: number;
}

export interface CivicsMonthlyVillageAddition {
  readonly settlement: CivicsMonthlySettlement;
  readonly accounts: readonly {
    readonly kind: 'settlement';
    readonly accountId: string;
    readonly settlementId: string;
    readonly resourceId: string;
    readonly balance: 0;
  }[];
}

export type CivicsMonthlyEconomyOperation =
  | {
    readonly kind: 'production';
    readonly settlementId: string;
    readonly resourceId: string;
    readonly amount: number;
  }
  | {
    readonly kind: 'consumption';
    readonly settlementId: string;
    readonly resourceId: string;
    readonly amount: number;
  }
  | {
    readonly kind: 'transfer_resources';
    readonly sourceAccountId: string;
    readonly destinationAccountId: string;
    readonly resourceId: string;
    readonly quantity: number;
    readonly commandExecutionId: string | null;
  };

export type CivicsMonthlyBudgetClass =
  | 'institution_monthly'
  | 'village_monthly'
  | 'knowledge_monthly'
  | 'nation_monthly'
  | 'war_monthly';

export interface CivicsMonthlyParticipantRef {
  readonly kind: string;
  readonly id: string;
}

export interface CivicsMonthlyEvent {
  readonly type: string;
  readonly budgetClass: CivicsMonthlyBudgetClass;
  readonly participants: readonly CivicsMonthlyParticipantRef[];
  readonly payload: object;
  readonly causalRefs?: readonly string[];
}

export interface CivicsMonthlyPoliticsAdditions {
  readonly offices: readonly {
    readonly officeId: string;
    readonly settlementId: string;
    readonly holderId: string | null;
    readonly mutuallyExclusiveGroupId: string;
  }[];
  readonly memberships: readonly CivicsMonthlyMembership[];
  readonly settlementAuthorityById: Readonly<Record<string, string>>;
}

export interface M6CivicsMonthlyResult {
  readonly civics: CivicsState;
  readonly events: readonly CivicsMonthlyEvent[];
  readonly economyOperations: readonly CivicsMonthlyEconomyOperation[];
  readonly settlementUpdates: readonly CivicsMonthlySettlementUpdate[];
  readonly villageAdditions: readonly CivicsMonthlyVillageAddition[];
  readonly politicsAdditions: CivicsMonthlyPoliticsAdditions;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function ref(kind: string, id: string): CivicsMonthlyParticipantRef {
  return { kind, id };
}

function canonicalRefs(refs: readonly CivicsMonthlyParticipantRef[]): CivicsMonthlyParticipantRef[] {
  const byKey = new Map<string, CivicsMonthlyParticipantRef>();
  for (const item of refs) byKey.set(`${item.kind}\u0000${item.id}`, item);
  return [...byKey.values()].sort((left, right) =>
    compareStableIds(left.kind, right.kind) || compareStableIds(left.id, right.id));
}

function accountIdFor(settlementId: string, resourceId: string): string {
  return deriveStableId('account', `${settlementId}|${resourceId}`);
}

function accountKey(settlementId: string, resourceId: string): string {
  return `${settlementId}|${resourceId}`;
}

function roleHolders(institution: CivicsInstitution): string[] {
  const holders: string[] = [];
  for (const value of Object.values(institution.roles)) {
    if (value !== null) holders.push(value);
  }
  return [...new Set(holders)].sort(compareStableIds);
}

// ---------------------------------------------------------------------------
// Stage orchestration
// ---------------------------------------------------------------------------

/**
 * Runs M6-1..M6-6 in the frozen design order. Pure: the input projections and
 * `input.civics` are never mutated and every stage works on local clones.
 */
export function runM6CivicsMonthly(input: CivicsMonthlyInput): M6CivicsMonthlyResult {
  const { monthIndex, content } = input;
  const limits = content.limits;
  const civics = structuredClone(input.civics) as CivicsState;

  const settlements = new Map<string, CivicsMonthlySettlement>(
    input.settlements.map((settlement) => [settlement.settlementId, { ...settlement }]),
  );
  const initialPopulations = new Map<string, number>(
    input.settlements.map((settlement) => [settlement.settlementId, settlement.population]),
  );
  const accounts = new Map<string, number>();
  const accountKeyById = new Map<string, string>();
  const registerAccount = (settlementId: string, resourceId: string, balance: number): void => {
    const key = accountKey(settlementId, resourceId);
    accounts.set(key, balance);
    accountKeyById.set(accountIdFor(settlementId, resourceId), key);
  };
  for (const account of input.accounts) registerAccount(account.settlementId, account.resourceId, account.balance);
  // Village accounts exist for every settlement from the month they are founded;
  // defensive registration keeps projections total for staged fixtures.
  for (const settlement of input.settlements) {
    for (const resourceId of Object.values(CIVICS_RESOURCE_IDS)) {
      if (!accounts.has(accountKey(settlement.settlementId, resourceId))) {
        registerAccount(settlement.settlementId, resourceId, 0);
      }
    }
  }

  const offices: VillageOffice[] = input.offices.map((office) => ({ ...office }));
  const memberships: CivicsMonthlyMembership[] = input.memberships.map((membership) => ({ ...membership }));
  const settlementAuthorityById: Record<string, string> = { ...input.settlementAuthorityById };

  const events: CivicsMonthlyEvent[] = [];
  const economyOperations: CivicsMonthlyEconomyOperation[] = [];
  const villageAdditions: CivicsMonthlyVillageAddition[] = [];
  const addedOffices: { officeId: string; settlementId: string; holderId: string | null; mutuallyExclusiveGroupId: string }[] = [];
  const addedMemberships: CivicsMonthlyMembership[] = [];
  const addedAuthority: Record<string, string> = {};

  const projectionAccounts = (): CivicsAccountProjection[] => {
    const result: CivicsAccountProjection[] = [];
    for (const [key, balance] of accounts) {
      const separator = key.indexOf('|');
      const settlementId = key.slice(0, separator);
      const resourceId = key.slice(separator + 1) as CivicsAccountProjection['resourceId'];
      result.push({ settlementId, resourceId, balance });
    }
    return result.sort((left, right) =>
      compareStableIds(left.settlementId, right.settlementId) || compareStableIds(left.resourceId, right.resourceId));
  };

  const applyLocalOperation = (operation: CivicsMonthlyEconomyOperation): void => {
    if (operation.kind === 'production' || operation.kind === 'consumption') {
      const key = accountKey(operation.settlementId, operation.resourceId);
      const balance = accounts.get(key);
      if (balance === undefined) throw new Error(`Civics economy operation targets unknown account ${key}`);
      const next = operation.kind === 'production' ? balance + operation.amount : balance - operation.amount;
      if (next < 0) throw new Error(`Civics economy operation overdraws ${key}`);
      accounts.set(key, next);
      return;
    }
    const sourceKey = accountKeyById.get(operation.sourceAccountId);
    const destinationKey = accountKeyById.get(operation.destinationAccountId);
    if (sourceKey === undefined || destinationKey === undefined) {
      throw new Error('Civics transfer targets an unknown settlement account');
    }
    const sourceBalance = accounts.get(sourceKey)!;
    if (sourceBalance < operation.quantity) throw new Error(`Civics transfer overdraws ${sourceKey}`);
    accounts.set(sourceKey, sourceBalance - operation.quantity);
    accounts.set(destinationKey, accounts.get(destinationKey)! + operation.quantity);
  };

  const characterById = new Map(input.characters.map((character) => [character.characterId, character]));
  const institutionCharacters = (): CivicsCharacterProjection[] =>
    input.characters.map((character) => ({
      characterId: character.characterId,
      alive: character.alive,
      ageMonths: character.ageMonths,
      locationId: character.locationId,
      imprisoned: character.imprisoned,
    }));
  const knowledgeCharacters = (): CivicsKnowledgeCharacterProjection[] =>
    input.characters.map((character) => ({
      characterId: character.characterId,
      alive: character.alive,
      skillXP: character.skillXP,
    }));
  const institutionRules = () => ({
    emergenceBP: content.rules.emergenceBP,
    maxNpcInstitutionFoundingsPerMonth: content.rules.maxNpcInstitutionFoundingsPerMonth,
    adultAgeMonths: content.rules.adultAgeMonths,
    maxInstitutions: limits.maxInstitutions,
    ...content.rules.blueprintLifecycle,
  });
  const knowledgeRules = (): CivicsKnowledgeRuleConfig => ({
    ...content.rules.research,
    maxKnowledgeCarriers: limits.maxKnowledgeCarriers,
    maxResearchProjects: limits.maxResearchProjects,
    probabilityScaleBP: 10_000,
  });
  const nationIdBySettlement = (): Map<string, string> => {
    const map = new Map<string, string>();
    for (const nation of civics.nations) {
      for (const settlementId of nation.memberSettlementIds) map.set(settlementId, nation.nationId);
    }
    return map;
  };
  const institutionSettlements = (): CivicsSettlementProjection[] => {
    const nationMap = nationIdBySettlement();
    return [...settlements.values()]
      .sort((left, right) => compareStableIds(left.settlementId, right.settlementId))
      .map((settlement) => ({
        settlementId: settlement.settlementId,
        provinceId: settlement.provinceId,
        nationId: nationMap.get(settlement.settlementId) ?? '',
      }));
  };
  const institutionNations = () => civics.nations.map((nation) => ({
    nationId: nation.nationId,
    capitalSettlementId: nation.capitalSettlementId,
    legitimacyBP: nation.legitimacyBP,
    atWar: civics.wars.some((war) => war.aggressorNationId === nation.nationId || war.defenderNationId === nation.nationId),
  }));
  const institutionOfficeHolders = () => offices.map((office) => ({
    settlementId: office.settlementId,
    holderCharacterId: office.holderId,
  }));
  const knowledgeBlueprintContent = () =>
    content.blueprints.map((blueprint) => ({ blueprintId: blueprint.blueprintId, effect: blueprint.effect }));
  const economyKnowledgeEntries = () =>
    content.knowledgeEntries.map((entry) => ({ knowledgeId: entry.knowledgeId, effect: entry.effect }));
  const institutionEvent = (draft: CivicsInstitutionEventDraft): CivicsMonthlyEvent => {
    if (draft.type === 'institution_founded') {
      return {
        type: draft.type,
        budgetClass: 'institution_monthly',
        participants: canonicalRefs([
          ref('character', draft.payload.founderCharacterId),
          ref('institution', draft.payload.institutionId),
          ref('settlement', draft.payload.settlementId),
        ]),
        payload: draft.payload,
      };
    }
    if (draft.type === 'institution_role_changed') {
      return {
        type: draft.type,
        budgetClass: 'institution_monthly',
        participants: canonicalRefs([
          ref('institution', draft.payload.institutionId),
          ...(draft.payload.previousHolderId === null ? [] : [ref('character', draft.payload.previousHolderId)]),
          ...(draft.payload.holderId === null ? [] : [ref('character', draft.payload.holderId)]),
        ]),
        payload: draft.payload,
      };
    }
    return {
      type: draft.type,
      budgetClass: 'institution_monthly',
      participants: canonicalRefs([ref('institution', draft.payload.institutionId)]),
      payload: draft.payload,
    };
  };
  const knowledgeEvent = (draft: CivicsKnowledgeEventDraft): CivicsMonthlyEvent => {
    if (draft.type === 'research_started') {
      return {
        type: draft.type,
        budgetClass: 'knowledge_monthly',
        participants: canonicalRefs([
          ref('project', draft.payload.projectId),
          ref('institution', draft.payload.institutionId),
          ref('knowledge', draft.payload.knowledgeId),
          ...draft.payload.scholarIds.map((id) => ref('character', id)),
        ]),
        payload: draft.payload,
      };
    }
    if (draft.type === 'research_cancelled') {
      return {
        type: draft.type,
        budgetClass: 'knowledge_monthly',
        participants: canonicalRefs([ref('project', draft.payload.projectId)]),
        payload: draft.payload,
      };
    }
    if (draft.type === 'knowledge_invented') {
      return {
        type: draft.type,
        budgetClass: 'knowledge_monthly',
        participants: canonicalRefs([
          ref('knowledge', draft.payload.knowledgeId),
          ...(draft.payload.inventorId === null ? [] : [ref('character', draft.payload.inventorId)]),
          ...(draft.payload.projectId === null ? [] : [ref('project', draft.payload.projectId)]),
          ...draft.payload.carrierIds.map((id) => ref('character', id)),
        ]),
        payload: draft.payload,
      };
    }
    if (draft.type === 'knowledge_transmitted') {
      return {
        type: draft.type,
        budgetClass: 'knowledge_monthly',
        participants: canonicalRefs([
          ref('knowledge', draft.payload.knowledgeId),
          ref('character', draft.payload.learnerId),
          ...(draft.payload.teacherId === null ? [] : [ref('character', draft.payload.teacherId)]),
        ]),
        payload: draft.payload,
      };
    }
    return {
      type: draft.type,
      budgetClass: 'knowledge_monthly',
      participants: canonicalRefs([ref('knowledge', draft.payload.knowledgeId)]),
      payload: draft.payload,
    };
  };

  // -- M6-1 civics_economy ------------------------------------------------
  const instEconomy = resolveInstitutionEconomyMonth({
    institutions: civics.institutions,
    blueprints: content.blueprints,
    knowledgeState: civics.knowledge,
    knowledgeEntries: economyKnowledgeEntries(),
    accounts: projectionAccounts(),
  });
  civics.institutions = instEconomy.patch.institutions.map((entry) => ({ ...entry, roles: { ...entry.roles } }));
  const accountsBeforeEconomy = new Map(accounts);
  const instOps: CivicsMonthlyEconomyOperation[] = instEconomy.economy.map((operation) => ({
    kind: operation.kind,
    settlementId: operation.settlementId,
    resourceId: operation.resourceId,
    amount: operation.amount,
  }));
  for (const operation of instOps) applyLocalOperation(operation);

  const researchAdvance: CivicsResearchAdvanceResult = advanceResearchMonth({
    monthIndex,
    research: civics.research,
    institutions: civics.institutions,
    blueprints: knowledgeBlueprintContent(),
    characters: knowledgeCharacters(),
    knowledge: civics.knowledge,
    knowledgeEntries: content.knowledgeEntries,
    accounts: projectionAccounts(),
    rules: knowledgeRules(),
  });
  civics.research = researchAdvance.patch.research.map((project) => ({ ...project }));
  const researchOps: CivicsMonthlyEconomyOperation[] = researchAdvance.economy.map((operation) => ({
    kind: operation.kind,
    settlementId: operation.settlementId,
    resourceId: operation.resourceId,
    amount: operation.amount,
  }));

  // Reset the local projection to the month-start balances so the merged
  // M6-1 operations below are applied in exactly the emitted order without
  // double-counting the institution operations already applied above.
  accounts.clear();
  for (const [key, balance] of accountsBeforeEconomy) accounts.set(key, balance);

  // Merge every (settlement, resource) M6-1 consumption/production into one
  // ledger operation pair each, in stable settlement/resource order.
  const productionByKey = new Map<string, { kind: 'production'; settlementId: string; resourceId: string; amount: number }>();
  const consumptionByKey = new Map<string, { kind: 'consumption'; settlementId: string; resourceId: string; amount: number }>();
  for (const operation of [...instOps, ...researchOps]) {
    if (operation.kind === 'transfer_resources') continue;
    const key = accountKey(operation.settlementId, operation.resourceId);
    if (operation.kind === 'production') {
      const existing = productionByKey.get(key);
      if (existing) existing.amount += operation.amount;
      else productionByKey.set(key, { kind: 'production', settlementId: operation.settlementId, resourceId: operation.resourceId, amount: operation.amount });
    } else {
      const existing = consumptionByKey.get(key);
      if (existing) existing.amount += operation.amount;
      else consumptionByKey.set(key, { kind: 'consumption', settlementId: operation.settlementId, resourceId: operation.resourceId, amount: operation.amount });
    }
  }
  const m61Keys = [...new Set([...productionByKey.keys(), ...consumptionByKey.keys()])]
    .sort(compareStableIds);
  for (const key of m61Keys) {
    const produced = productionByKey.get(key);
    const consumed = consumptionByKey.get(key);
    if (produced) {
      economyOperations.push(produced);
      applyLocalOperation(produced);
    }
    if (consumed) {
      economyOperations.push(consumed);
      applyLocalOperation(consumed);
    }
  }

  // -- M6-2 knowledge -----------------------------------------------------
  const knowledgeResult = resolveKnowledgeMonthly({
    monthIndex,
    knowledge: civics.knowledge,
    research: civics.research,
    institutions: civics.institutions,
    blueprints: knowledgeBlueprintContent(),
    characters: knowledgeCharacters(),
    knowledgeEntries: content.knowledgeEntries,
    teachingCompletions: input.teachingCompletions,
    rules: knowledgeRules(),
    rng: input.rng,
  });
  civics.knowledge = knowledgeResult.patch.knowledge.map((entry) => ({ ...entry, carrierIds: [...entry.carrierIds] }));
  civics.research = knowledgeResult.patch.research.map((project) => ({ ...project }));
  for (const draft of knowledgeResult.events) events.push(knowledgeEvent(draft));

  // NPC research start: each active academy without a project starts the
  // stable-smallest researchable knowledge when an eligible scholar exists.
  const sortedResearchable = [...content.knowledgeEntries].sort((left, right) =>
    compareStableIds(left.knowledgeId, right.knowledgeId));
  const academyIds = civics.institutions
    .filter((institution) =>
      institution.status === 'active'
      && content.blueprints.some((blueprint) =>
        blueprint.blueprintId === institution.blueprintId && blueprint.effect.kind === 'research_and_transmission'))
    .map((institution) => institution.institutionId)
    .sort(compareStableIds);
  for (const institutionId of academyIds) {
    if (civics.research.length >= limits.maxResearchProjects) break;
    if (civics.research.some((project) => project.institutionId === institutionId)) continue;
    const institution = civics.institutions.find((entry) => entry.institutionId === institutionId)!;
    const scholarId = roleHolders(institution).find((holderId) => {
      const character = characterById.get(holderId);
      return character?.alive === true && character.skillXP >= content.rules.research.minScholarSkillXP;
    });
    if (scholarId === undefined) continue;
    for (const entry of sortedResearchable) {
      const target = civics.knowledge.find((knowledge) => knowledge.knowledgeId === entry.knowledgeId);
      if (!target || target.status === 'known') continue;
      if (entry.researchPoints === null || entry.materialsPerMonth === null) continue;
      if (!entry.prerequisiteIds.every((prerequisiteId) =>
        civics.knowledge.find((knowledge) => knowledge.knowledgeId === prerequisiteId)?.status === 'known')) continue;
      if (civics.research.some((project) => project.knowledgeId === entry.knowledgeId)) continue;
      const started = startResearch({
        monthIndex,
        research: civics.research,
        nextProjectSerial: civics.nextProjectSerial,
        institutions: civics.institutions,
        blueprints: knowledgeBlueprintContent(),
        characters: knowledgeCharacters(),
        knowledge: civics.knowledge,
        knowledgeEntries: content.knowledgeEntries,
        accounts: projectionAccounts(),
        rules: knowledgeRules(),
        request: {
          actorId: scholarId,
          institutionId,
          knowledgeId: entry.knowledgeId,
          trigger: 'emergence',
        },
      });
      if (!started.ok) {
        if (started.code === 'RESEARCH_SLOT_BUSY') break;
        continue;
      }
      civics.research = started.patch.research.map((project) => ({ ...project }));
      civics.nextProjectSerial = started.patch.nextProjectSerial;
      for (const draft of started.events) events.push(knowledgeEvent(draft));
      break;
    }
  }

  // -- M6-3 institutions --------------------------------------------------
  const instMonthly = resolveInstitutionMonthly({
    institutions: civics.institutions,
    nextInstitutionSerial: civics.nextInstitutionSerial,
    blueprints: content.blueprints,
    knowledge: civics.knowledge,
    settlements: institutionSettlements(),
    characters: institutionCharacters(),
    rules: institutionRules(),
  });
  civics.institutions = instMonthly.patch.institutions.map((entry) => ({ ...entry, roles: { ...entry.roles } }));
  civics.nextInstitutionSerial = instMonthly.patch.nextInstitutionSerial;
  for (const draft of instMonthly.events) events.push(institutionEvent(draft));
  civics.knowledge = detachInactiveArchiveLinks({
    knowledge: civics.knowledge,
    institutions: civics.institutions,
    blueprints: knowledgeBlueprintContent(),
  });
  const cancelledResearch = cancelInactiveResearchProjects({
    research: civics.research,
    institutions: civics.institutions,
    blueprints: knowledgeBlueprintContent(),
  });
  civics.research = cancelledResearch.research.map((project) => ({ ...project }));
  for (const cancelled of cancelledResearch.cancelled) {
    events.push(knowledgeEvent({
      type: 'research_cancelled',
      payload: { projectId: cancelled.projectId, reason: cancelled.reason },
    }));
  }

  const instEmergence = resolveInstitutionEmergence({
    monthIndex,
    institutions: civics.institutions,
    nextInstitutionSerial: civics.nextInstitutionSerial,
    blueprints: content.blueprints,
    knowledge: civics.knowledge,
    settlements: institutionSettlements(),
    nations: institutionNations(),
    characters: institutionCharacters(),
    officeHolders: institutionOfficeHolders(),
    accounts: projectionAccounts(),
    rules: institutionRules(),
    controlledCharacterId: input.controlledCharacterId,
    rng: input.rng,
  });
  civics.institutions = instEmergence.patch.institutions.map((entry) => ({ ...entry, roles: { ...entry.roles } }));
  civics.nextInstitutionSerial = instEmergence.patch.nextInstitutionSerial;
  for (const operation of instEmergence.economy) {
    const mapped: CivicsMonthlyEconomyOperation = {
      kind: operation.kind,
      settlementId: operation.settlementId,
      resourceId: operation.resourceId,
      amount: operation.amount,
    };
    applyLocalOperation(mapped);
    economyOperations.push(mapped);
  }
  for (const draft of instEmergence.events) events.push(institutionEvent(draft));

  // -- M6-4 villages ------------------------------------------------------
  const villageCharacters = input.characters.map((character) => ({
    characterId: character.characterId,
    status: character.alive ? 'living' as const : 'deceased' as const,
    birthMonthIndex: monthIndex - character.ageMonths,
    locationId: character.locationId,
  }));
  const villageRules: VillageFoundingRules = {
    adultAgeMonths: content.rules.adultAgeMonths,
    ...content.rules.founding,
    maxVillages: limits.maxVillages,
    maxSettlements: limits.maxSettlements,
    maxSettlementsPerProvince: limits.maxSettlementsPerProvince,
    villageRates: content.rules.villageRates,
    resourceIds: {
      food: CIVICS_RESOURCE_IDS.food,
      materials: CIVICS_RESOURCE_IDS.materials,
      currency: CIVICS_RESOURCE_IDS.currency,
    },
  };
  const villageOutcome = planNpcVillageFounding({
    context: {
      monthIndex,
      provinces: limits.provinces,
      provinceAdjacency: limits.provinceAdjacency,
      settlements: [...settlements.values()].map((settlement) => ({ ...settlement })),
      accounts: projectionAccounts().map((account) => ({
        kind: 'settlement' as const,
        accountId: accountIdFor(account.settlementId, account.resourceId),
        settlementId: account.settlementId,
        resourceId: account.resourceId,
        balance: account.balance,
      })),
      offices: offices.map((office) => ({ ...office })),
      delegations: input.delegations,
      clanMemberships: input.clanMemberships,
      characters: villageCharacters,
      nations: civics.nations.map((nation) => ({ nationId: nation.nationId, memberSettlementIds: [...nation.memberSettlementIds] })),
      civics: {
        villages: civics.villages,
        lastVillageFoundedMonthIndex: civics.lastVillageFoundedMonthIndex,
        parentCooldowns: civics.parentCooldowns,
      },
      rules: villageRules,
    },
    rng: input.rng,
  });
  if (villageOutcome.ok) {
    const patch = villageOutcome.patch;
    for (const update of patch.economy.updatedSettlements) {
      const settlement = settlements.get(update.settlementId);
      if (!settlement) throw new Error(`Village founding updated unknown settlement ${update.settlementId}`);
      settlements.set(update.settlementId, { ...settlement, population: update.population });
    }
    const addedSettlement: CivicsMonthlySettlement = {
      settlementId: patch.economy.addedSettlement.settlementId,
      provinceId: patch.economy.addedSettlement.provinceId,
      population: patch.economy.addedSettlement.population,
    };
    settlements.set(addedSettlement.settlementId, addedSettlement);
    for (const account of patch.economy.addedAccounts) {
      registerAccount(account.settlementId, account.resourceId, account.balance);
    }
    villageAdditions.push({
      settlement: { ...addedSettlement },
      accounts: patch.economy.addedAccounts.map((account) => ({
        kind: 'settlement' as const,
        accountId: account.accountId,
        settlementId: account.settlementId,
        resourceId: account.resourceId,
        balance: 0 as const,
      })),
    });
    for (const operation of villageOutcome.economyOperations) {
      const mapped: CivicsMonthlyEconomyOperation = {
        kind: 'transfer_resources',
        sourceAccountId: operation.sourceAccountId,
        destinationAccountId: operation.destinationAccountId,
        resourceId: operation.resourceId,
        quantity: operation.quantity,
        commandExecutionId: operation.commandExecutionId,
      };
      applyLocalOperation(mapped);
      economyOperations.push(mapped);
    }
    offices.push({ ...patch.politics.addedOffice });
    memberships.push({ ...patch.politics.addedMembership });
    settlementAuthorityById[patch.politics.settlementAuthority.settlementId] = patch.politics.settlementAuthority.officeId;
    addedOffices.push({ ...patch.politics.addedOffice });
    addedMemberships.push({ ...patch.politics.addedMembership });
    addedAuthority[patch.politics.settlementAuthority.settlementId] = patch.politics.settlementAuthority.officeId;
    civics.villages = patch.civics.villages.map((village) => ({ ...village }));
    civics.lastVillageFoundedMonthIndex = patch.civics.lastVillageFoundedMonthIndex;
    civics.parentCooldowns = patch.civics.parentCooldowns.map((entry) => ({ ...entry }));
    civics.nations = civics.nations.map((nation) => nation.nationId === patch.nation.nationId
      ? { ...nation, memberSettlementIds: [...patch.nation.memberSettlementIds] }
      : nation);
    for (const draft of villageOutcome.events) {
      events.push({
        type: draft.type,
        budgetClass: draft.budgetClass === 'public_command' ? 'village_monthly' : draft.budgetClass,
        participants: draft.participants.map((participant) => ({ kind: participant.kind, id: participant.id })),
        payload: draft.payload,
      });
    }
  }

  // -- M6-5 nations -------------------------------------------------------
  const nationsRules: NationsRules = {
    legitimacy: content.rules.legitimacy,
    secession: content.rules.secession,
    initialNations: content.rules.initialNations,
  };
  const nationsResult = resolveNationsMonth({
    state: {
      clock: { monthIndex },
      characters: input.characters.map((character) => ({
        characterId: character.characterId,
        status: character.alive ? 'living' : 'deceased',
      })),
      politics: {
        clans: input.clans,
        clanMemberships: input.clanMemberships,
        offices: offices.map((office) => ({ officeId: office.officeId, settlementId: office.settlementId })),
        memberships: memberships.map((membership) => ({
          officeId: membership.officeId,
          characterId: membership.characterId,
          status: membership.status,
        })),
        settlementAuthorityById,
      },
      economy: {
        settlements: [...settlements.values()].map((settlement) => ({
          settlementId: settlement.settlementId,
          provinceId: settlement.provinceId,
          population: settlement.population,
        })),
      },
      civics: {
        nextNationSerial: civics.nextNationSerial,
        nations: civics.nations,
        villages: civics.villages,
        institutions: civics.institutions,
        knowledge: civics.knowledge,
        wars: civics.wars,
        truces: civics.truces,
      },
    },
    content: { rules: () => nationsRules },
    rng: input.rng,
  });
  civics.nations = nationsResult.patch.nations.map((nation) => ({
    ...nation,
    memberSettlementIds: [...nation.memberSettlementIds],
  }));
  civics.nextNationSerial = nationsResult.patch.nextNationSerial;
  for (const draft of nationsResult.events) {
    events.push({
      type: draft.type,
      budgetClass: draft.budgetClass === 'initialization' || draft.budgetClass === 'migration'
        ? 'nation_monthly'
        : draft.budgetClass,
      participants: draft.participants.map((participant) => ({ kind: participant.kind, id: participant.id })),
      payload: draft.payload,
      ...(draft.causalRefs === undefined ? {} : { causalRefs: draft.causalRefs }),
    });
  }

  // -- M6-6 war -----------------------------------------------------------
  const settlementAuthorityClanById: Record<string, string | null> = {};
  for (const settlement of settlements.values()) {
    const officeId = settlementAuthorityById[settlement.settlementId];
    const office = offices.find((entry) => entry.officeId === officeId);
    const holderId = office?.holderId ?? null;
    if (holderId === null) {
      settlementAuthorityClanById[settlement.settlementId] = null;
      continue;
    }
    const activeClanIds = input.clanMemberships
      .filter((membership) => membership.characterId === holderId && membership.status === 'active')
      .map((membership) => membership.clanId)
      .sort(compareStableIds);
    settlementAuthorityClanById[settlement.settlementId] = activeClanIds[0] ?? null;
  }
  const warRules: WarRules = {
    ...content.rules.war,
    legitimacy: content.rules.legitimacy,
    maxWars: limits.maxWars,
    maxTruces: limits.maxTruces,
  };
  const warState: WarStateProjection = {
    monthIndex,
    nations: civics.nations,
    wars: civics.wars,
    truces: civics.truces,
    nextWarSerial: civics.nextWarSerial,
    casualtiesTotal: civics.casualtiesTotal,
    institutions: civics.institutions,
    knowledge: civics.knowledge,
    settlements: [...settlements.values()].map((settlement) => ({
      settlementId: settlement.settlementId,
      provinceId: settlement.provinceId,
      population: settlement.population,
    })),
    accounts: projectionAccounts().map((account) => ({
      settlementId: account.settlementId,
      resourceId: account.resourceId,
      balance: account.balance,
    })),
    clans: input.clans,
    characters: input.characters.map((character) => ({
      characterId: character.characterId,
      status: character.alive ? 'living' : 'deceased',
    })),
    provinceAdjacency: limits.provinceAdjacency,
    settlementAuthorityClanById,
  };
  const warResult = resolveWarMonth({
    state: warState,
    content: { rules: () => warRules },
    rng: input.rng,
  });
  civics.nations = warResult.patch.nations.map((nation) => ({
    ...nation,
    memberSettlementIds: [...nation.memberSettlementIds],
  }));
  civics.nextWarSerial = warResult.patch.nextWarSerial;
  civics.wars = warResult.patch.wars.map((war) => ({ ...war, cost: { ...war.cost } }));
  civics.truces = warResult.patch.truces.map((truce) => ({ ...truce }));
  civics.casualtiesTotal = warResult.patch.casualtiesTotal;
  for (const update of warResult.patch.settlementPopulations) {
    const settlement = settlements.get(update.settlementId);
    if (!settlement) throw new Error(`War update named unknown settlement ${update.settlementId}`);
    settlements.set(update.settlementId, { ...settlement, population: update.population });
  }
  for (const operation of warResult.economyOperations) {
    const mapped: CivicsMonthlyEconomyOperation = operation.kind === 'consumption'
      ? {
        kind: 'consumption',
        settlementId: operation.settlementId,
        resourceId: operation.resourceId,
        amount: operation.amount,
      }
      : {
        kind: 'transfer_resources',
        sourceAccountId: operation.sourceAccountId,
        destinationAccountId: operation.destinationAccountId,
        resourceId: operation.resourceId,
        quantity: operation.quantity,
        commandExecutionId: operation.commandExecutionId,
      };
    applyLocalOperation(mapped);
    economyOperations.push(mapped);
  }
  for (const draft of warResult.events) {
    events.push({
      type: draft.type,
      budgetClass: draft.budgetClass === 'public_command' ? 'war_monthly' : draft.budgetClass as CivicsMonthlyBudgetClass,
      participants: draft.participants.map((participant) => ({ kind: participant.kind, id: participant.id })),
      payload: draft.payload,
      ...(draft.causalRefs === undefined ? {} : { causalRefs: draft.causalRefs }),
    });
  }

  // -- Final settlement projection ---------------------------------------
  for (const addition of villageAdditions) {
    const current = settlements.get(addition.settlement.settlementId)!;
    (addition.settlement as { population: number }).population = current.population;
  }
  const settlementUpdates: CivicsMonthlySettlementUpdate[] = [];
  for (const settlement of settlements.values()) {
    const initial = initialPopulations.get(settlement.settlementId);
    if (initial === undefined || initial !== settlement.population) {
      settlementUpdates.push({
        settlementId: settlement.settlementId,
        provinceId: settlement.provinceId,
        population: settlement.population,
      });
    }
  }
  settlementUpdates.sort((left, right) => compareStableIds(left.settlementId, right.settlementId));

  return {
    civics,
    events,
    economyOperations,
    settlementUpdates,
    villageAdditions,
    politicsAdditions: {
      offices: addedOffices,
      memberships: addedMemberships,
      settlementAuthorityById: addedAuthority,
    },
  };
}
