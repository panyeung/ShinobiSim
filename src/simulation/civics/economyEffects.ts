/**
 * M6 civics pure economy rules (design §3.3, §5 M6-1).
 *
 * The module owns the monthly institution economy slice:
 * - every persisted institution attempts its full upkeep atomically; when the
 *   host account cannot cover every upkeep resource, nothing is deducted and
 *   the institution is marked unpaid (`unpaidMonths + 1`);
 * - active institutions produce their blueprint bonus plus every known
 *   knowledge `blueprint_resource_bonus` that targets the active blueprint;
 * - all production bonuses and all upkeep consumption for one
 *   (settlement, resource) pair are merged into at most one ledger operation
 *   each.
 *
 * It is deliberately free of engine, persistence, worker, app and core/m6*
 * imports: content and state are injected projections and the result is the
 * state-patch + economy-operations + event-drafts triple the engine applies.
 */
import { compareStableIds } from '../core/ids';
import type {
  CivicsBlueprintId,
  CivicsInstitution,
  CivicsKnowledge,
  CivicsKnowledgeId,
} from './types';
import type { CivicsInstitutionEventDraft } from './institutions';

export const CIVICS_RESOURCE_IDS = Object.freeze({
  food: 'shinobi-m3:resource-food',
  materials: 'shinobi-m3:resource-materials',
  currency: 'shinobi-m3:resource-currency',
} as const);

export type CivicsResourceId = (typeof CIVICS_RESOURCE_IDS)[keyof typeof CIVICS_RESOURCE_IDS];

export interface CivicsBlueprintResourceCost {
  readonly food: number;
  readonly materials: number;
}

export type CivicsBlueprintEffectContent =
  | { readonly kind: 'host_food_per_month'; readonly amount: number }
  | { readonly kind: 'host_materials_per_month'; readonly amount: number }
  | {
      readonly kind: 'research_and_transmission';
      readonly researchProjects: number;
      readonly transmissionIntervalMonths: number;
      readonly transmissionKnowledgePerCycle: number;
    }
  | {
      readonly kind: 'archive_storage';
      readonly capacityBase: number;
      readonly capacityWithSealingLore: number;
    }
  | { readonly kind: 'war_strength'; readonly amount: number }
  | { readonly kind: 'capital_council_legitimacy_per_month'; readonly amount: number };

export interface CivicsBlueprintUpkeepContent {
  readonly blueprintId: CivicsBlueprintId;
  readonly upkeep: CivicsBlueprintResourceCost;
  readonly effect: CivicsBlueprintEffectContent;
}

export type CivicsKnowledgeEffectContent =
  | {
      readonly kind: 'blueprint_resource_bonus';
      readonly blueprintId: CivicsBlueprintId;
      readonly resourceId: CivicsResourceId;
      readonly amount: number;
    }
  | { readonly kind: 'unlock_blueprint'; readonly blueprintId: CivicsBlueprintId }
  | { readonly kind: 'garrison_strength_bonus'; readonly amount: number }
  | {
      readonly kind: 'war_supply_food_reduction';
      readonly amount: number;
      readonly minimumFood: number;
    }
  | {
      readonly kind: 'garrison_strength_and_defense_bonus';
      readonly strength: number;
      readonly defenseBP: number;
    }
  | { readonly kind: 'census_capital_council_legitimacy_per_month'; readonly amount: number }
  | { readonly kind: 'secession_threshold_override'; readonly thresholdBP: number }
  | { readonly kind: 'archive_capacity_override'; readonly capacity: number }
  | { readonly kind: 'none' };

export interface CivicsKnowledgeContentEntry {
  readonly knowledgeId: CivicsKnowledgeId;
  readonly effect: CivicsKnowledgeEffectContent;
}

export interface CivicsAccountProjection {
  readonly settlementId: string;
  readonly resourceId: CivicsResourceId;
  readonly balance: number;
}

export interface CivicsEconomyOperation {
  readonly kind: 'production' | 'consumption';
  readonly settlementId: string;
  readonly resourceId: CivicsResourceId;
  readonly amount: number;
}

export interface CivicsInstitutionEconomyInput {
  readonly institutions: readonly CivicsInstitution[];
  readonly blueprints: readonly CivicsBlueprintUpkeepContent[];
  readonly knowledgeState: readonly CivicsKnowledge[];
  readonly knowledgeEntries: readonly CivicsKnowledgeContentEntry[];
  readonly accounts: readonly CivicsAccountProjection[];
}

export interface CivicsInstitutionEconomyResult {
  readonly patch: { readonly institutions: readonly CivicsInstitution[] };
  readonly economy: readonly CivicsEconomyOperation[];
  readonly events: readonly CivicsInstitutionEventDraft[];
}

const UPKEEP_RESOURCES: readonly { readonly resourceId: CivicsResourceId }[] = [
  { resourceId: CIVICS_RESOURCE_IDS.food },
  { resourceId: CIVICS_RESOURCE_IDS.materials },
];

function accountKey(settlementId: string, resourceId: string): string {
  return `${settlementId}\u0000${resourceId}`;
}

function addAmount(
  map: Map<string, { settlementId: string; resourceId: CivicsResourceId; amount: number }>,
  settlementId: string,
  resourceId: CivicsResourceId,
  amount: number,
): void {
  if (amount <= 0) return;
  const key = accountKey(settlementId, resourceId);
  const existing = map.get(key);
  if (existing) existing.amount += amount;
  else map.set(key, { settlementId, resourceId, amount });
}

/**
 * Resolves the M6-1 civics economy slice for one month. Pure: the input
 * projections are never mutated; results are returned in stable
 * settlement/resource order with production before consumption per pair.
 */
export function resolveInstitutionEconomyMonth(
  input: CivicsInstitutionEconomyInput,
): CivicsInstitutionEconomyResult {
  const blueprintById = new Map<string, CivicsBlueprintUpkeepContent>();
  for (const blueprint of input.blueprints) blueprintById.set(blueprint.blueprintId, blueprint);
  const knownKnowledgeIds = new Set<string>();
  for (const entry of input.knowledgeState) {
    if (entry.status === 'known') knownKnowledgeIds.add(entry.knowledgeId);
  }
  const knowledgeEntries = [...input.knowledgeEntries].sort((left, right) =>
    compareStableIds(left.knowledgeId, right.knowledgeId));

  const balances = new Map<string, number>();
  for (const account of input.accounts) {
    balances.set(accountKey(account.settlementId, account.resourceId), account.balance);
  }

  const sortedInstitutions = [...input.institutions].sort((left, right) =>
    compareStableIds(left.institutionId, right.institutionId));
  const consumption = new Map<string, { settlementId: string; resourceId: CivicsResourceId; amount: number }>();
  const production = new Map<string, { settlementId: string; resourceId: CivicsResourceId; amount: number }>();
  const updatedInstitutions: CivicsInstitution[] = [];

  for (const institution of sortedInstitutions) {
    const blueprint = blueprintById.get(institution.blueprintId);
    if (!blueprint) throw new Error(`Unknown civics blueprint ${institution.blueprintId}`);

    let canPay = true;
    for (const { resourceId } of UPKEEP_RESOURCES) {
      const required = resourceId === CIVICS_RESOURCE_IDS.food
        ? blueprint.upkeep.food
        : blueprint.upkeep.materials;
      const available = balances.get(accountKey(institution.settlementId, resourceId)) ?? 0;
      if (required > 0 && available < required) {
        canPay = false;
        break;
      }
    }
    if (canPay) {
      for (const { resourceId } of UPKEEP_RESOURCES) {
        const required = resourceId === CIVICS_RESOURCE_IDS.food
          ? blueprint.upkeep.food
          : blueprint.upkeep.materials;
        if (required <= 0) continue;
        const key = accountKey(institution.settlementId, resourceId);
        balances.set(key, (balances.get(key) ?? 0) - required);
        addAmount(consumption, institution.settlementId, resourceId, required);
      }
    }
    updatedInstitutions.push({
      ...institution,
      unpaidMonths: canPay ? 0 : institution.unpaidMonths + 1,
    });

    if (institution.status !== 'active') continue;
    if (blueprint.effect.kind === 'host_food_per_month') {
      addAmount(production, institution.settlementId, CIVICS_RESOURCE_IDS.food, blueprint.effect.amount);
    } else if (blueprint.effect.kind === 'host_materials_per_month') {
      addAmount(production, institution.settlementId, CIVICS_RESOURCE_IDS.materials, blueprint.effect.amount);
    }
    for (const entry of knowledgeEntries) {
      if (!knownKnowledgeIds.has(entry.knowledgeId)) continue;
      if (entry.effect.kind !== 'blueprint_resource_bonus') continue;
      if (entry.effect.blueprintId !== institution.blueprintId) continue;
      addAmount(production, institution.settlementId, entry.effect.resourceId, entry.effect.amount);
    }
  }

  const keys = [...new Set([...production.keys(), ...consumption.keys()])].sort(compareStableIds);
  const economy: CivicsEconomyOperation[] = [];
  for (const key of keys) {
    const produced = production.get(key);
    const consumed = consumption.get(key);
    const settlementId = (produced ?? consumed)!.settlementId;
    const resourceId = (produced ?? consumed)!.resourceId;
    if (produced) economy.push({ kind: 'production', settlementId, resourceId, amount: produced.amount });
    if (consumed) economy.push({ kind: 'consumption', settlementId, resourceId, amount: consumed.amount });
  }

  return {
    patch: { institutions: updatedInstitutions },
    economy,
    events: [],
  };
}
