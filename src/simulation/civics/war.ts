/**
 * M6 civics pure rules: war (design §3.4, §3.5 gate 2, §4.1 wars/truces,
 * §4.2 I-09, §5 M6-6, §6.1 declare_war/propose_peace, §10).
 *
 * This module is deliberately free of engine, persistence, worker, app and
 * `../core/m6*` imports. Content rules and state projections are injected; the
 * result bundle is a civics state patch plus economy operations plus event
 * drafts for `m6Engine.ts` to apply.
 *
 * Scope (D35): abstract monthly settlement-scale campaigns. No tactical
 * combat, no dependency on the M4 resolver, no named-character state changes,
 * no occupation. Currency is only transferred (144 invariant); casualties
 * only reduce aggregate settlement population and accumulate in
 * `casualtiesTotal` (sum population + casualties = 6,000 invariant).
 *
 * Randomness is drawn only through the injected RNG streams
 * `m6_war_declare` (one draw per eligible aggressor nation per month) and
 * `m6_war_campaign` (one draw per war per month), with candidates processed
 * in stable ID order.
 *
 * Interpretations recorded for the reviewer (design text is brief on these):
 * - Campaign front settlement is always the defender's largest non-capital
 *   member (ties: smallest stable ID), else the defender's capital. Loser
 *   casualties hit the loser's own front (same selection) and winner
 *   casualties hit the winner's largest member, so casualtiesA/casualtiesD
 *   always reduce their own side's population.
 * - On victory the transferred/annexed settlement is the loser's front,
 *   selected before this month's casualties are applied (the same selection
 *   the campaign event names when the aggressor wins). Annex happens when
 *   that settlement is the loser's capital (equivalently its only member).
 * - A white-peace opponent is "supply short" when its capital cannot cover the
 *   current supply cost (k-07 aware) from the current projected balances.
 * - `vacantMonthsA/D` count consecutive war months whose ruling clan leader is
 *   absent (living check); a present ruler resets the counter to 0.
 * - Duration in months is `currentMonthIndex - declaredMonthIndex + 1`, so a
 *   war declared in month D reaches 6 months at D+5 and exhaustion (24) at
 *   D+23. Victory takes priority over collapse, which takes priority over
 *   exhaustion.
 */

import { compareStableIds, deriveStableId, formatSequenceId } from '../core/ids';
import { M6_RNG_STREAMS } from './streams';
import {
  clampLegitimacy,
  deriveNationRuler,
  resolveConquest,
  type NationsCharacter,
  type NationsClan,
  type NationsEntityRef,
  type NationsStateProjection,
} from './nations';
import type {
  CivicsInstitution,
  CivicsKnowledge,
  CivicsKnowledgeId,
  CivicsNation,
  CivicsTruce,
  CivicsWar,
  CivicsWarCost,
} from './types';

// ---------------------------------------------------------------------------
// Public vocabulary
// ---------------------------------------------------------------------------

export const WAR_RESOURCE_IDS = Object.freeze({
  food: 'shinobi-m3:resource-food',
  materials: 'shinobi-m3:resource-materials',
  currency: 'shinobi-m3:resource-currency',
} as const);

export type WarResourceId = (typeof WAR_RESOURCE_IDS)[keyof typeof WAR_RESOURCE_IDS];

const GARRISON_BLUEPRINT_ID: CivicsInstitution['blueprintId'] = 'shinobi-m6:blueprint-garrison';
const K04: CivicsKnowledgeId = 'shinobi-m6:knowledge-04';
const K07: CivicsKnowledgeId = 'shinobi-m6:knowledge-07';
const K08: CivicsKnowledgeId = 'shinobi-m6:knowledge-08';
const PEACE_ACCEPT_MONTHS = 6;
const PROBABILITY_SCALE_FALLBACK = 10_000;

export type WarProvocationReason = 'border' | 'legitimacy' | 'famine';
export type WarDeclareReason = 'player' | WarProvocationReason;
export type WarOutcome = 'victory' | 'white_peace' | 'exhaustion' | 'collapse' | 'annexed';

export type WarRejectionCode =
  | 'NOT_NATION_RULER'
  | 'NATION_AT_WAR'
  | 'WAR_TRUCE_ACTIVE'
  | 'NATIONS_NOT_ADJACENT'
  | 'INSUFFICIENT_STOCK'
  | 'WAR_NOT_FOUND'
  | 'PEACE_REFUSED'
  | 'INVALID_STATE';

export interface WarRejection {
  readonly ok: false;
  readonly code: WarRejectionCode;
}

/** Content slice the war rules depend on (bound to the M6 rules record). */
export interface WarRules {
  readonly declaration: {
    readonly capitalMinFood: number;
    readonly capitalMinMaterials: number;
    readonly npcBP: number;
    readonly provocationLegitimacyBelowBP: number;
    readonly provocationCapitalFoodBelow: number;
    readonly provocationTargetFoodMultiple: number;
  };
  readonly supply: {
    readonly food: number;
    readonly materials: number;
    readonly foodWithSupplyTrains: number;
  };
  readonly strength: {
    readonly populationDivisor: number;
    readonly garrisonBase: number;
    readonly garrisonMilitiaDrillBonus: number;
    readonly garrisonFortificationBonus: number;
    readonly shortageDivisor: number;
    readonly defenseBaseBP: number;
    readonly defenseFortificationBonusBP: number;
    readonly minimum: number;
  };
  readonly campaign: {
    readonly scoreLimit: number;
    readonly exhaustionMonths: number;
    readonly collapseVacantMonths: number;
    readonly probabilityScaleBP: number;
  };
  readonly casualties: {
    readonly loserBP: number;
    readonly winnerBP: number;
    readonly divisor: number;
    readonly minimum: number;
  };
  readonly peace: {
    readonly indemnityMaxCurrency: number;
    readonly truceMonthsVictory: number;
    readonly truceMonthsOther: number;
  };
  readonly legitimacy: {
    readonly minBP: number;
    readonly maxBP: number;
    readonly supplyShortageMonthly: number;
    readonly campaignLoserMonthly: number;
    readonly warWinnerMonthly: number;
  };
  readonly maxWars: number;
  readonly maxTruces: number;
}

export interface WarContent {
  rules(): WarRules;
}

/** Only `nextInt(streamName, maxExclusive)` is used; `RngStreams` satisfies it structurally. */
export interface WarRng {
  nextInt(streamName: string, maxExclusive: number): number;
}

export interface WarSettlementProjection {
  readonly settlementId: string;
  readonly provinceId: string;
  readonly population: number;
}

export interface WarAccountProjection {
  readonly settlementId: string;
  readonly resourceId: string;
  readonly balance: number;
}

export interface WarStateProjection {
  readonly monthIndex: number;
  readonly nations: readonly CivicsNation[];
  readonly wars: readonly CivicsWar[];
  readonly truces: readonly CivicsTruce[];
  readonly nextWarSerial: number;
  readonly casualtiesTotal: number;
  readonly institutions: readonly CivicsInstitution[];
  readonly knowledge: readonly CivicsKnowledge[];
  readonly settlements: readonly WarSettlementProjection[];
  readonly accounts: readonly WarAccountProjection[];
  readonly clans: readonly NationsClan[];
  readonly characters: readonly NationsCharacter[];
  readonly provinceAdjacency: Readonly<Record<string, readonly string[]>>;
  readonly settlementAuthorityClanById: Readonly<Record<string, string | null>>;
}

export interface WarStrengthCalculation {
  readonly nation: CivicsNation;
  readonly settlements: readonly WarSettlementProjection[];
  readonly institutions: readonly CivicsInstitution[];
  readonly knowledge: readonly CivicsKnowledge[];
  readonly shortage: boolean;
  readonly defender: boolean;
  readonly rules: WarRules['strength'];
}

export interface WarConsumptionOperation {
  readonly kind: 'consumption';
  readonly settlementId: string;
  readonly resourceId: WarResourceId;
  readonly amount: number;
}

export interface WarTransferOperation {
  readonly kind: 'transfer_resources';
  readonly sourceAccountId: string;
  readonly destinationAccountId: string;
  readonly resourceId: WarResourceId;
  readonly quantity: number;
  readonly commandExecutionId: string | null;
}

export type WarEconomyOperation = WarConsumptionOperation | WarTransferOperation;

export interface WarDeclaredDraft {
  readonly type: 'war_declared';
  readonly budgetClass: 'war_monthly' | 'public_command';
  readonly participants: readonly NationsEntityRef[];
  readonly causalRefs?: readonly string[];
  readonly payload: {
    readonly warId: string;
    readonly aggressorNationId: string;
    readonly defenderNationId: string;
    readonly reason: WarDeclareReason;
  };
}

export interface WarCampaignResolvedDraft {
  readonly type: 'war_campaign_resolved';
  readonly budgetClass: 'war_monthly';
  readonly participants: readonly NationsEntityRef[];
  readonly causalRefs?: readonly string[];
  readonly payload: {
    readonly warId: string;
    readonly advantageNationId: string;
    readonly frontSettlementId: string;
    readonly strengthA: number;
    readonly strengthD: number;
    readonly rollBP: number;
    readonly casualtiesA: number;
    readonly casualtiesD: number;
    readonly scoreAfter: number;
  };
}

export interface WarSupplyShortageDraft {
  readonly type: 'war_supply_shortage';
  readonly budgetClass: 'war_monthly';
  readonly participants: readonly NationsEntityRef[];
  readonly causalRefs?: readonly string[];
  readonly payload: {
    readonly warId: string;
    readonly nationId: string;
    readonly foodShort: boolean;
    readonly materialsShort: boolean;
  };
}

export interface WarEndedDraft {
  readonly type: 'war_ended';
  readonly budgetClass: 'war_monthly' | 'public_command';
  readonly participants: readonly NationsEntityRef[];
  readonly causalRefs?: readonly string[];
  readonly payload: {
    readonly warId: string;
    readonly outcome: WarOutcome;
    readonly winnerNationId: string | null;
    readonly transferredSettlementId: string | null;
    readonly indemnityCurrency: number;
    readonly truceUntilMonthIndex: number;
    readonly cost: CivicsWarCost;
  };
}

export interface WarSettlementNationChangedDraft {
  readonly type: 'settlement_nation_changed';
  readonly budgetClass: 'nation_monthly';
  readonly participants: readonly NationsEntityRef[];
  readonly causalRefs?: readonly string[];
  readonly payload: {
    readonly settlementId: string;
    readonly fromNationId: string | null;
    readonly toNationId: string | null;
    readonly reason: 'founding' | 'secession' | 'conquest';
  };
}

export interface WarNationDissolvedDraft {
  readonly type: 'nation_dissolved';
  readonly budgetClass: 'nation_monthly';
  readonly participants: readonly NationsEntityRef[];
  readonly causalRefs?: readonly string[];
  readonly payload: {
    readonly nationId: string;
    readonly reason: 'no_settlements' | 'annexed';
  };
}

export type WarEventDraft =
  | WarDeclaredDraft
  | WarCampaignResolvedDraft
  | WarSupplyShortageDraft
  | WarEndedDraft
  | WarSettlementNationChangedDraft
  | WarNationDissolvedDraft;

export interface WarSettlementPopulationUpdate {
  readonly settlementId: string;
  readonly population: number;
}

export interface WarPatch {
  readonly nations: readonly CivicsNation[];
  readonly nextWarSerial: number;
  readonly wars: readonly CivicsWar[];
  readonly truces: readonly CivicsTruce[];
  readonly casualtiesTotal: number;
  readonly settlementPopulations: readonly WarSettlementPopulationUpdate[];
}

export interface WarResult {
  readonly patch: WarPatch;
  readonly economyOperations: readonly WarEconomyOperation[];
  readonly events: readonly WarEventDraft[];
}

export type WarCommandOutcome =
  | { readonly ok: true; readonly result: WarResult }
  | WarRejection;

export interface DeclareWarInput {
  readonly state: WarStateProjection;
  readonly content: WarContent;
  readonly actingCharacterId: string;
  readonly targetNationId: string;
}

export interface ProposePeaceInput {
  readonly state: WarStateProjection;
  readonly content: WarContent;
  readonly actingCharacterId: string;
  readonly warId: string;
}

export interface ResolveWarMonthInput {
  readonly state: WarStateProjection;
  readonly content: WarContent;
  readonly rng: WarRng;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function entityRef(kind: NationsEntityRef['kind'], id: string): NationsEntityRef {
  return { kind, id };
}

function canonicalParticipants(refs: readonly NationsEntityRef[]): NationsEntityRef[] {
  const byKey = new Map<string, NationsEntityRef>();
  for (const item of refs) byKey.set(`${item.kind}\u0000${item.id}`, item);
  return [...byKey.values()].sort((left, right) =>
    compareStableIds(left.kind, right.kind) || compareStableIds(left.id, right.id));
}

function emptyCost(): CivicsWarCost {
  return { foodA: 0, matsA: 0, foodD: 0, matsD: 0, casualtiesA: 0, casualtiesD: 0 };
}

function toNations(nations: readonly CivicsNation[]): CivicsNation[] {
  return nations
    .map((nation) => ({ ...nation, memberSettlementIds: [...nation.memberSettlementIds] }))
    .sort((left, right) => compareStableIds(left.nationId, right.nationId));
}

function toWars(wars: readonly CivicsWar[]): CivicsWar[] {
  return wars
    .map((war) => ({ ...war, cost: { ...war.cost } }))
    .sort((left, right) => compareStableIds(left.warId, right.warId));
}

function toTruces(truces: readonly CivicsTruce[]): CivicsTruce[] {
  return truces
    .map((truce) => ({ ...truce }))
    .sort((left, right) =>
      compareStableIds(left.nationIdLow, right.nationIdLow)
      || compareStableIds(left.nationIdHigh, right.nationIdHigh));
}

function isKnown(knowledge: readonly CivicsKnowledge[], knowledgeId: CivicsKnowledgeId): boolean {
  return knowledge.some((entry) => entry.knowledgeId === knowledgeId && entry.status === 'known');
}

function accountKey(settlementId: string, resourceId: string): string {
  return `${settlementId}|${resourceId}`;
}

function accountIdOf(settlementId: string, resourceId: string): string {
  return deriveStableId('account', `${settlementId}|${resourceId}`);
}

function balanceMap(accounts: readonly WarAccountProjection[]): Map<string, number> {
  return new Map(accounts.map((account) => [accountKey(account.settlementId, account.resourceId), account.balance]));
}

function orderedPair(nationA: string, nationB: string): readonly [string, string] {
  return compareStableIds(nationA, nationB) <= 0 ? [nationA, nationB] : [nationB, nationA];
}

function hasActiveTruce(
  truces: readonly CivicsTruce[],
  nationA: string,
  nationB: string,
  monthIndex: number,
): boolean {
  const [low, high] = orderedPair(nationA, nationB);
  return truces.some((truce) => truce.nationIdLow === low
    && truce.nationIdHigh === high
    && truce.untilMonthIndex > monthIndex);
}

function addOrRefreshTruce(
  truces: readonly CivicsTruce[],
  nationA: string,
  nationB: string,
  untilMonthIndex: number,
  maxTruces: number,
): CivicsTruce[] {
  if (maxTruces <= 0) return [];
  const [low, high] = orderedPair(nationA, nationB);
  const existing = truces.find((truce) => truce.nationIdLow === low && truce.nationIdHigh === high);
  let next = truces.map((truce) => ({ ...truce }));
  if (existing !== undefined) {
    next = next.map((truce) => (truce.nationIdLow === low && truce.nationIdHigh === high
      ? { ...truce, untilMonthIndex: Math.max(truce.untilMonthIndex, untilMonthIndex) }
      : truce));
    return toTruces(next);
  }
  if (next.length >= maxTruces) {
    const victim = [...next].sort((left, right) =>
      (left.untilMonthIndex - right.untilMonthIndex)
      || compareStableIds(left.nationIdLow, right.nationIdLow)
      || compareStableIds(left.nationIdHigh, right.nationIdHigh))[0]!;
    next = next.filter((truce) => !(truce.nationIdLow === victim.nationIdLow
      && truce.nationIdHigh === victim.nationIdHigh));
  }
  next.push({ nationIdLow: low, nationIdHigh: high, untilMonthIndex });
  return toTruces(next);
}

function warDurationMonths(war: CivicsWar, monthIndex: number): number {
  return monthIndex - war.declaredMonthIndex + 1;
}

function popOf(populations: ReadonlyMap<string, number>, settlementId: string): number {
  return populations.get(settlementId) ?? 0;
}

function pickFront(nation: CivicsNation, populations: ReadonlyMap<string, number>): string {
  const nonCapital = nation.memberSettlementIds.filter((id) => id !== nation.capitalSettlementId);
  const pool = nonCapital.length > 0 ? nonCapital : nation.memberSettlementIds;
  return [...pool].sort((left, right) =>
    (popOf(populations, right) - popOf(populations, left)) || compareStableIds(left, right))[0]!;
}

function largestMember(nation: CivicsNation, populations: ReadonlyMap<string, number>): string {
  return [...nation.memberSettlementIds].sort((left, right) =>
    (popOf(populations, right) - popOf(populations, left)) || compareStableIds(left, right))[0]!;
}

function supplyCost(knowledge: readonly CivicsKnowledge[], rules: WarRules): { readonly food: number; readonly mats: number } {
  const supplyTrains = isKnown(knowledge, K07);
  return {
    food: supplyTrains ? Math.max(1, rules.supply.foodWithSupplyTrains) : rules.supply.food,
    mats: rules.supply.materials,
  };
}

function casualtyCount(population: number, bp: number, rules: WarRules['casualties']): number {
  if (population <= 0) return 0;
  const raw = Math.max(rules.minimum, Math.floor((population * bp) / rules.divisor));
  return Math.min(population, raw);
}

function nationsAdjacent(
  nationA: CivicsNation,
  nationB: CivicsNation,
  settlementsById: ReadonlyMap<string, WarSettlementProjection>,
  adjacency: Readonly<Record<string, readonly string[]>>,
): boolean {
  for (const settlementA of nationA.memberSettlementIds) {
    const provinceA = settlementsById.get(settlementA)?.provinceId;
    if (provinceA === undefined) continue;
    for (const settlementB of nationB.memberSettlementIds) {
      const provinceB = settlementsById.get(settlementB)?.provinceId;
      if (provinceB === undefined) continue;
      if (provinceA === provinceB) return true;
      if ((adjacency[provinceA] ?? []).includes(provinceB)) return true;
      if ((adjacency[provinceB] ?? []).includes(provinceA)) return true;
    }
  }
  return false;
}

interface DeclarationContext {
  readonly state: WarStateProjection;
  readonly rules: WarRules;
  readonly wars: readonly CivicsWar[];
  readonly truces: readonly CivicsTruce[];
  readonly monthIndex: number;
  readonly balances: ReadonlyMap<string, number>;
}

function declarationRejection(
  context: DeclarationContext,
  aggressor: CivicsNation,
  target: CivicsNation,
): WarRejectionCode | null {
  const { state, rules, wars, truces, monthIndex, balances } = context;
  if (aggressor.nationId === target.nationId) return 'INVALID_STATE';
  const atWar = (nationId: string): boolean => wars.some((war) =>
    war.aggressorNationId === nationId || war.defenderNationId === nationId);
  if (atWar(aggressor.nationId) || atWar(target.nationId)) return 'NATION_AT_WAR';
  if (hasActiveTruce(truces, aggressor.nationId, target.nationId, monthIndex)) return 'WAR_TRUCE_ACTIVE';
  const settlementsById = new Map(state.settlements.map((settlement) => [settlement.settlementId, settlement]));
  if (!nationsAdjacent(aggressor, target, settlementsById, state.provinceAdjacency)) return 'NATIONS_NOT_ADJACENT';
  const food = balances.get(accountKey(aggressor.capitalSettlementId, WAR_RESOURCE_IDS.food)) ?? 0;
  const materials = balances.get(accountKey(aggressor.capitalSettlementId, WAR_RESOURCE_IDS.materials)) ?? 0;
  if (food < rules.declaration.capitalMinFood || materials < rules.declaration.capitalMinMaterials) {
    return 'INSUFFICIENT_STOCK';
  }
  if (wars.length >= rules.maxWars) return 'INVALID_STATE';
  return null;
}

function isNationSupplyShort(
  state: WarStateProjection,
  rules: WarRules,
  nation: CivicsNation,
  balances: ReadonlyMap<string, number>,
): boolean {
  const cost = supplyCost(state.knowledge, rules);
  const food = balances.get(accountKey(nation.capitalSettlementId, WAR_RESOURCE_IDS.food)) ?? 0;
  const materials = balances.get(accountKey(nation.capitalSettlementId, WAR_RESOURCE_IDS.materials)) ?? 0;
  return food < cost.food || materials < cost.mats;
}

function buildWarEndedDraft(
  war: CivicsWar,
  outcome: WarOutcome,
  winnerNationId: string | null,
  transferredSettlementId: string | null,
  indemnityCurrency: number,
  truceUntilMonthIndex: number,
  budgetClass: 'war_monthly' | 'public_command',
): WarEndedDraft {
  return {
    type: 'war_ended',
    budgetClass,
    participants: canonicalParticipants([
      entityRef('war', war.warId),
      ...(winnerNationId === null ? [] : [entityRef('nation', winnerNationId)]),
      ...(transferredSettlementId === null ? [] : [entityRef('settlement', transferredSettlementId)]),
    ]),
    payload: {
      warId: war.warId,
      outcome,
      winnerNationId,
      transferredSettlementId,
      indemnityCurrency,
      truceUntilMonthIndex,
      cost: { ...war.cost },
    },
  };
}

function conquestProjection(
  state: WarStateProjection,
  nations: readonly CivicsNation[],
  populations: ReadonlyMap<string, number>,
  nextNationSerial: number,
): NationsStateProjection {
  return {
    clock: { monthIndex: state.monthIndex },
    characters: [],
    politics: {
      clans: [],
      clanMemberships: [],
      offices: [],
      memberships: [],
      settlementAuthorityById: {},
    },
    economy: {
      settlements: state.settlements.map((settlement) => ({
        settlementId: settlement.settlementId,
        provinceId: settlement.provinceId,
        population: popOf(populations, settlement.settlementId),
      })),
    },
    civics: {
      nations,
      nextNationSerial,
      villages: [],
      institutions: [],
      knowledge: [],
      wars: [],
      truces: [],
    },
  };
}

// ---------------------------------------------------------------------------
// Pure derived helpers (exported for tests and engine reuse)
// ---------------------------------------------------------------------------

/**
 * Base war strength: `floor(sum member population / divisor)` plus every
 * active garrison in a member settlement (`base + k-04 + k-08`). Shortage
 * halves the value, a defender multiplies by the defense BP factor, and the
 * result is clamped to the configured minimum (>= 1).
 */
export function computeWarStrength(input: WarStrengthCalculation): number {
  const { nation, settlements, institutions, knowledge, shortage, defender, rules } = input;
  const populations = new Map(settlements.map((settlement) => [settlement.settlementId, settlement.population]));
  const totalPopulation = nation.memberSettlementIds.reduce((sum, id) => sum + popOf(populations, id), 0);
  const members = new Set(nation.memberSettlementIds);
  const perGarrison = rules.garrisonBase
    + (isKnown(knowledge, K04) ? rules.garrisonMilitiaDrillBonus : 0)
    + (isKnown(knowledge, K08) ? rules.garrisonFortificationBonus : 0);
  const garrisonCount = institutions.filter((institution) =>
    institution.status === 'active'
    && institution.blueprintId === GARRISON_BLUEPRINT_ID
    && members.has(institution.settlementId)).length;
  let strength = Math.floor(totalPopulation / rules.populationDivisor) + garrisonCount * perGarrison;
  if (shortage) strength = Math.floor(strength / rules.shortageDivisor);
  if (defender) {
    const multiplierBP = 10_000 + rules.defenseBaseBP
      + (isKnown(knowledge, K08) ? rules.defenseFortificationBonusBP : 0);
    strength = Math.floor((strength * multiplierBP) / 10_000);
  }
  return Math.max(rules.minimum, strength);
}

/** `floor(scaleBP * A / (A + D'))` with A, D' clamped to >= 1. */
export function computeAttackWinProbabilityBP(strengthA: number, strengthD: number, scaleBP: number): number {
  const attack = Math.max(1, Math.floor(strengthA));
  const defense = Math.max(1, Math.floor(strengthD));
  return Math.floor((scaleBP * attack) / (attack + defense));
}

/**
 * Provocation predicate for NPC declarations (design §3.4). Priority is
 * border > legitimacy > famine so the declared reason is deterministic when
 * several predicates hold.
 */
export function detectProvocationReason(
  aggressor: CivicsNation,
  target: CivicsNation,
  state: WarStateProjection,
  rules: WarRules,
): WarProvocationReason | null {
  const border = target.memberSettlementIds.some((settlementId) =>
    state.settlementAuthorityClanById[settlementId] === aggressor.rulingClanId);
  if (border) return 'border';
  if (aggressor.legitimacyBP < rules.declaration.provocationLegitimacyBelowBP) return 'legitimacy';
  const balances = balanceMap(state.accounts);
  const ownFood = balances.get(accountKey(aggressor.capitalSettlementId, WAR_RESOURCE_IDS.food)) ?? 0;
  const targetFood = balances.get(accountKey(target.capitalSettlementId, WAR_RESOURCE_IDS.food)) ?? 0;
  if (ownFood < rules.declaration.provocationCapitalFoodBelow
    && targetFood >= ownFood * rules.declaration.provocationTargetFoodMultiple) {
    return 'famine';
  }
  return null;
}

// ---------------------------------------------------------------------------
// Player commands
// ---------------------------------------------------------------------------

/** Player `declare_war`: only the ruling-clan leader; all §3.4 conditions apply. */
export function declareWar(input: DeclareWarInput): WarCommandOutcome {
  const rules = input.content.rules();
  const { state } = input;
  const nations = toNations(state.nations);
  const aggressor = nations.find((nation) =>
    deriveNationRuler(nation, state.clans, state.characters) === input.actingCharacterId);
  if (aggressor === undefined) return { ok: false, code: 'NOT_NATION_RULER' };
  const target = nations.find((nation) => nation.nationId === input.targetNationId);
  if (target === undefined) return { ok: false, code: 'INVALID_STATE' };
  if (target.nationId === aggressor.nationId) return { ok: false, code: 'INVALID_STATE' };
  const balances = balanceMap(state.accounts);
  const rejection = declarationRejection({
    state,
    rules,
    wars: state.wars,
    truces: state.truces,
    monthIndex: state.monthIndex,
    balances,
  }, aggressor, target);
  if (rejection !== null) return { ok: false, code: rejection };
  const warId = formatSequenceId('war', state.nextWarSerial);
  const war: CivicsWar = {
    warId,
    aggressorNationId: aggressor.nationId,
    defenderNationId: target.nationId,
    declaredMonthIndex: state.monthIndex,
    score: 0,
    cost: emptyCost(),
    vacantMonthsA: 0,
    vacantMonthsD: 0,
  };
  const draft: WarDeclaredDraft = {
    type: 'war_declared',
    budgetClass: 'public_command',
    participants: canonicalParticipants([
      entityRef('war', warId),
      entityRef('nation', aggressor.nationId),
      entityRef('nation', target.nationId),
    ]),
    payload: {
      warId,
      aggressorNationId: aggressor.nationId,
      defenderNationId: target.nationId,
      reason: 'player',
    },
  };
  return {
    ok: true,
    result: {
      patch: {
        nations: toNations(state.nations),
        nextWarSerial: state.nextWarSerial + 1,
        wars: toWars([...state.wars, war]),
        truces: toTruces(state.truces),
        casualtiesTotal: state.casualtiesTotal,
        settlementPopulations: [],
      },
      economyOperations: [],
      events: [draft],
    },
  };
}

/**
 * Player `propose_peace` (white peace only). The opponent accepts
 * deterministically when its perspective score is <= 0, its capital cannot pay
 * the current supply cost, or the war has reached 6 months; otherwise
 * `PEACE_REFUSED` leaves the state unchanged.
 */
export function proposePeace(input: ProposePeaceInput): WarCommandOutcome {
  const rules = input.content.rules();
  const { state } = input;
  const war = state.wars.find((entry) => entry.warId === input.warId);
  if (war === undefined) return { ok: false, code: 'WAR_NOT_FOUND' };
  const aggressor = state.nations.find((nation) => nation.nationId === war.aggressorNationId);
  const defender = state.nations.find((nation) => nation.nationId === war.defenderNationId);
  if (aggressor === undefined || defender === undefined) return { ok: false, code: 'WAR_NOT_FOUND' };
  const aggressorRuler = deriveNationRuler(aggressor, state.clans, state.characters);
  const defenderRuler = deriveNationRuler(defender, state.clans, state.characters);
  const proposerIsAggressor = input.actingCharacterId === aggressorRuler;
  const proposerIsDefender = input.actingCharacterId === defenderRuler;
  if (!proposerIsAggressor && !proposerIsDefender) return { ok: false, code: 'NOT_NATION_RULER' };
  const opponent = proposerIsAggressor ? defender : aggressor;
  const opponentIsAggressor = !proposerIsAggressor;
  const opponentPerspectiveScore = opponentIsAggressor ? war.score : -war.score;
  const balances = balanceMap(state.accounts);
  const opponentShort = isNationSupplyShort(state, rules, opponent, balances);
  const accepted = opponentPerspectiveScore <= 0
    || opponentShort
    || warDurationMonths(war, state.monthIndex) >= PEACE_ACCEPT_MONTHS;
  if (!accepted) return { ok: false, code: 'PEACE_REFUSED' };
  const truceUntil = state.monthIndex + rules.peace.truceMonthsOther;
  const truces = addOrRefreshTruce(
    state.truces,
    war.aggressorNationId,
    war.defenderNationId,
    truceUntil,
    rules.maxTruces,
  );
  const draft = buildWarEndedDraft(war, 'white_peace', null, null, 0, truceUntil, 'public_command');
  return {
    ok: true,
    result: {
      patch: {
        nations: toNations(state.nations),
        nextWarSerial: state.nextWarSerial,
        wars: toWars(state.wars.filter((entry) => entry.warId !== war.warId)),
        truces,
        casualtiesTotal: state.casualtiesTotal,
        settlementPopulations: [],
      },
      economyOperations: [],
      events: [draft],
    },
  };
}

// ---------------------------------------------------------------------------
// Monthly war stage (M6-6)
// ---------------------------------------------------------------------------

interface CampaignRecord {
  readonly war: CivicsWar;
  readonly aggressorWon: boolean;
  readonly advantageNationId: string;
  readonly frontSettlementId: string;
  readonly loserFrontSettlementId: string;
  readonly casualtiesA: number;
  readonly casualtiesD: number;
}

/**
 * Runs the M6-6 war stage: truce expiry cleanup -> NPC declarations -> supply
 * consumption/shortage -> one campaign per war -> victory/annexed/collapse/
 * exhaustion outcomes with transfers, indemnity and truces. Returns the patch
 * + economy operations + event drafts; never mutates the input.
 */
export function resolveWarMonth(input: ResolveWarMonthInput): WarResult {
  const { state, content, rng } = input;
  const rules = content.rules();
  const monthIndex = state.monthIndex;
  const scaleBP = rules.campaign.probabilityScaleBP > 0
    ? rules.campaign.probabilityScaleBP
    : PROBABILITY_SCALE_FALLBACK;

  const populations = new Map(state.settlements.map((settlement) => [settlement.settlementId, settlement.population]));
  const balances = balanceMap(state.accounts);
  const nations = new Map<string, CivicsNation>(
    state.nations.map((nation) => [nation.nationId, { ...nation, memberSettlementIds: [...nation.memberSettlementIds] }]),
  );
  let nextWarSerial = state.nextWarSerial;
  let casualtiesTotal = state.casualtiesTotal;
  let wars: CivicsWar[] = toWars(state.wars);
  let truces: CivicsTruce[] = toTruces(state.truces.filter((truce) => truce.untilMonthIndex > monthIndex));
  const economyOperations: WarEconomyOperation[] = [];
  const events: WarEventDraft[] = [];
  const legitimacyDeltas = new Map<string, number>();

  const addLegitimacyDelta = (nationId: string, delta: number): void => {
    legitimacyDeltas.set(nationId, (legitimacyDeltas.get(nationId) ?? 0) + delta);
  };
  const balanceOf = (settlementId: string, resourceId: WarResourceId): number =>
    balances.get(accountKey(settlementId, resourceId)) ?? 0;
  const setBalance = (settlementId: string, resourceId: WarResourceId, value: number): void => {
    balances.set(accountKey(settlementId, resourceId), value);
  };
  const nationAtWar = (nationId: string): boolean => wars.some((war) =>
    war.aggressorNationId === nationId || war.defenderNationId === nationId);

  // Phase A: NPC declarations, nations in stable ID order, one draw per eligible aggressor.
  const sortedNationIds = [...nations.keys()].sort(compareStableIds);
  for (const aggressorId of sortedNationIds) {
    const aggressor = nations.get(aggressorId);
    if (aggressor === undefined || nationAtWar(aggressorId)) continue;
    if (wars.length >= rules.maxWars) continue;
    const candidates: { readonly target: CivicsNation; readonly reason: WarProvocationReason }[] = [];
    for (const targetId of sortedNationIds) {
      if (targetId === aggressorId) continue;
      const target = nations.get(targetId);
      if (target === undefined || nationAtWar(targetId)) continue;
      const reason = detectProvocationReason(aggressor, target, state, rules);
      if (reason === null) continue;
      const rejection = declarationRejection({
        state,
        rules,
        wars,
        truces,
        monthIndex,
        balances,
      }, aggressor, target);
      if (rejection !== null) continue;
      candidates.push({ target, reason });
    }
    if (candidates.length === 0) continue;
    const draw = rng.nextInt(M6_RNG_STREAMS.warDeclare, scaleBP);
    if (draw >= rules.declaration.npcBP) continue;
    const chosen = candidates[0]!;
    const warId = formatSequenceId('war', nextWarSerial);
    nextWarSerial += 1;
    const war: CivicsWar = {
      warId,
      aggressorNationId: aggressor.nationId,
      defenderNationId: chosen.target.nationId,
      declaredMonthIndex: monthIndex,
      score: 0,
      cost: emptyCost(),
      vacantMonthsA: 0,
      vacantMonthsD: 0,
    };
    wars = toWars([...wars, war]);
    events.push({
      type: 'war_declared',
      budgetClass: 'war_monthly',
      participants: canonicalParticipants([
        entityRef('war', warId),
        entityRef('nation', aggressor.nationId),
        entityRef('nation', chosen.target.nationId),
      ]),
      payload: {
        warId,
        aggressorNationId: aggressor.nationId,
        defenderNationId: chosen.target.nationId,
        reason: chosen.reason,
      },
    });
  }

  // Phase B: monthly supply, atomic per side (no partial deduction on shortage).
  const supply = supplyCost(state.knowledge, rules);
  const shortageByWar = new Map<string, { aggressor: boolean; defender: boolean }>();
  for (const war of wars) {
    const flags = { aggressor: false, defender: false };
    const sides = [
      ['aggressor', war.aggressorNationId],
      ['defender', war.defenderNationId],
    ] as const;
    for (const [side, nationId] of sides) {
      const nation = nations.get(nationId);
      if (nation === undefined) continue;
      const foodBalance = balanceOf(nation.capitalSettlementId, WAR_RESOURCE_IDS.food);
      const materialsBalance = balanceOf(nation.capitalSettlementId, WAR_RESOURCE_IDS.materials);
      const foodShort = foodBalance < supply.food;
      const materialsShort = materialsBalance < supply.mats;
      if (foodShort || materialsShort) {
        flags[side] = true;
        events.push({
          type: 'war_supply_shortage',
          budgetClass: 'war_monthly',
          participants: canonicalParticipants([
            entityRef('war', war.warId),
            entityRef('nation', nation.nationId),
          ]),
          payload: {
            warId: war.warId,
            nationId: nation.nationId,
            foodShort,
            materialsShort,
          },
        });
        addLegitimacyDelta(nation.nationId, rules.legitimacy.supplyShortageMonthly);
      } else {
        for (const [resourceId, amount] of [
          [WAR_RESOURCE_IDS.food, supply.food],
          [WAR_RESOURCE_IDS.materials, supply.mats],
        ] as const) {
          if (amount <= 0) continue;
          economyOperations.push({
            kind: 'consumption',
            settlementId: nation.capitalSettlementId,
            resourceId,
            amount,
          });
          setBalance(nation.capitalSettlementId, resourceId, balanceOf(nation.capitalSettlementId, resourceId) - amount);
        }
        if (side === 'aggressor') {
          war.cost.foodA += supply.food;
          war.cost.matsA += supply.mats;
        } else {
          war.cost.foodD += supply.food;
          war.cost.matsD += supply.mats;
        }
      }
    }
    shortageByWar.set(war.warId, flags);
  }

  // Phase C: one campaign per war and side casualties.
  const campaignByWar = new Map<string, CampaignRecord>();
  for (const war of wars) {
    const aggressor = nations.get(war.aggressorNationId);
    const defender = nations.get(war.defenderNationId);
    if (aggressor === undefined || defender === undefined) continue;
    const flags = shortageByWar.get(war.warId) ?? { aggressor: false, defender: false };
    const settlementProjections: WarSettlementProjection[] = state.settlements.map((settlement) => ({
      ...settlement,
      population: popOf(populations, settlement.settlementId),
    }));
    const strengthA = computeWarStrength({
      nation: aggressor,
      settlements: settlementProjections,
      institutions: state.institutions,
      knowledge: state.knowledge,
      shortage: flags.aggressor,
      defender: false,
      rules: rules.strength,
    });
    const strengthD = computeWarStrength({
      nation: defender,
      settlements: settlementProjections,
      institutions: state.institutions,
      knowledge: state.knowledge,
      shortage: flags.defender,
      defender: true,
      rules: rules.strength,
    });
    const winProbabilityBP = computeAttackWinProbabilityBP(strengthA, strengthD, scaleBP);
    const rollBP = rng.nextInt(M6_RNG_STREAMS.warCampaign, scaleBP);
    const aggressorWon = rollBP < winProbabilityBP;
    const winner = aggressorWon ? aggressor : defender;
    const loser = aggressorWon ? defender : aggressor;
    const limit = rules.campaign.scoreLimit;
    war.score = Math.max(-limit, Math.min(limit, war.score + (aggressorWon ? 1 : -1)));
    const frontSettlementId = pickFront(defender, populations);
    const loserFrontSettlementId = pickFront(loser, populations);
    const winnerSettlementId = largestMember(winner, populations);
    const loserCasualties = casualtyCount(popOf(populations, loserFrontSettlementId), rules.casualties.loserBP, rules.casualties);
    const winnerCasualties = casualtyCount(popOf(populations, winnerSettlementId), rules.casualties.winnerBP, rules.casualties);
    const casualtiesA = aggressorWon ? winnerCasualties : loserCasualties;
    const casualtiesD = aggressorWon ? loserCasualties : winnerCasualties;
    populations.set(winnerSettlementId, popOf(populations, winnerSettlementId) - winnerCasualties);
    populations.set(loserFrontSettlementId, popOf(populations, loserFrontSettlementId) - loserCasualties);
    casualtiesTotal += casualtiesA + casualtiesD;
    war.cost.casualtiesA += casualtiesA;
    war.cost.casualtiesD += casualtiesD;
    addLegitimacyDelta(winner.nationId, rules.legitimacy.warWinnerMonthly);
    addLegitimacyDelta(loser.nationId, rules.legitimacy.campaignLoserMonthly);
    events.push({
      type: 'war_campaign_resolved',
      budgetClass: 'war_monthly',
      participants: canonicalParticipants([
        entityRef('war', war.warId),
        entityRef('nation', winner.nationId),
        entityRef('settlement', frontSettlementId),
      ]),
      payload: {
        warId: war.warId,
        advantageNationId: winner.nationId,
        frontSettlementId,
        strengthA,
        strengthD,
        rollBP,
        casualtiesA,
        casualtiesD,
        scoreAfter: war.score,
      },
    });
    campaignByWar.set(war.warId, {
      war,
      aggressorWon,
      advantageNationId: winner.nationId,
      frontSettlementId,
      loserFrontSettlementId,
      casualtiesA,
      casualtiesD,
    });
  }

  // Phase D: outcomes, transfers/annex, indemnity, truces.
  const survivingWars: CivicsWar[] = [];
  for (const war of wars) {
    const campaign = campaignByWar.get(war.warId);
    const aggressor = nations.get(war.aggressorNationId);
    const defender = nations.get(war.defenderNationId);
    if (campaign === undefined || aggressor === undefined || defender === undefined) {
      survivingWars.push(war);
      continue;
    }
    if (Math.abs(war.score) >= rules.campaign.scoreLimit) {
      const winner = war.score > 0 ? aggressor : defender;
      const loser = war.score > 0 ? defender : aggressor;
      const winnerCapital = winner.capitalSettlementId;
      const loserCapital = loser.capitalSettlementId;
      const targetSettlementId = campaign.loserFrontSettlementId;
      const annex = targetSettlementId === loserCapital || loser.memberSettlementIds.length <= 1;
      const conquest = resolveConquest({
        state: conquestProjection(state, [...nations.values()], populations, nextWarSerial),
        settlementId: targetSettlementId,
        winnerNationId: winner.nationId,
      });
      const survivingIds = new Set<string>();
      for (const nation of conquest.patch.nations) {
        nations.set(nation.nationId, { ...nation, memberSettlementIds: [...nation.memberSettlementIds] });
        survivingIds.add(nation.nationId);
      }
      for (const nationId of [...nations.keys()]) {
        if (!survivingIds.has(nationId)) nations.delete(nationId);
      }
      for (const draft of conquest.events) {
        if (draft.type === 'settlement_nation_changed' || draft.type === 'nation_dissolved') {
          events.push(draft as WarSettlementNationChangedDraft | WarNationDissolvedDraft);
        }
      }
      const indemnityCurrency = Math.max(
        0,
        Math.min(rules.peace.indemnityMaxCurrency, balanceOf(loserCapital, WAR_RESOURCE_IDS.currency)),
      );
      if (indemnityCurrency > 0) {
        economyOperations.push({
          kind: 'transfer_resources',
          sourceAccountId: accountIdOf(loserCapital, WAR_RESOURCE_IDS.currency),
          destinationAccountId: accountIdOf(winnerCapital, WAR_RESOURCE_IDS.currency),
          resourceId: WAR_RESOURCE_IDS.currency,
          quantity: indemnityCurrency,
          commandExecutionId: null,
        });
        setBalance(loserCapital, WAR_RESOURCE_IDS.currency, balanceOf(loserCapital, WAR_RESOURCE_IDS.currency) - indemnityCurrency);
        setBalance(winnerCapital, WAR_RESOURCE_IDS.currency, balanceOf(winnerCapital, WAR_RESOURCE_IDS.currency) + indemnityCurrency);
      }
      const outcome: WarOutcome = annex ? 'annexed' : 'victory';
      const transferredSettlementId = annex ? null : targetSettlementId;
      const truceUntil = monthIndex + rules.peace.truceMonthsVictory;
      truces = addOrRefreshTruce(truces, war.aggressorNationId, war.defenderNationId, truceUntil, rules.maxTruces);
      events.push(buildWarEndedDraft(
        war,
        outcome,
        winner.nationId,
        transferredSettlementId,
        indemnityCurrency,
        truceUntil,
        'war_monthly',
      ));
      continue;
    }

    const rulerA = deriveNationRuler(aggressor, state.clans, state.characters);
    const rulerD = deriveNationRuler(defender, state.clans, state.characters);
    war.vacantMonthsA = rulerA === null ? war.vacantMonthsA + 1 : 0;
    war.vacantMonthsD = rulerD === null ? war.vacantMonthsD + 1 : 0;
    if (war.vacantMonthsA >= rules.campaign.collapseVacantMonths
      || war.vacantMonthsD >= rules.campaign.collapseVacantMonths) {
      const truceUntil = monthIndex + rules.peace.truceMonthsOther;
      truces = addOrRefreshTruce(truces, war.aggressorNationId, war.defenderNationId, truceUntil, rules.maxTruces);
      events.push(buildWarEndedDraft(war, 'collapse', null, null, 0, truceUntil, 'war_monthly'));
      continue;
    }
    if (warDurationMonths(war, monthIndex) >= rules.campaign.exhaustionMonths) {
      const truceUntil = monthIndex + rules.peace.truceMonthsOther;
      truces = addOrRefreshTruce(truces, war.aggressorNationId, war.defenderNationId, truceUntil, rules.maxTruces);
      events.push(buildWarEndedDraft(war, 'exhaustion', null, null, 0, truceUntil, 'war_monthly'));
      continue;
    }
    survivingWars.push(war);
  }

  const updatedNations = [...nations.values()].map((nation) => {
    const delta = legitimacyDeltas.get(nation.nationId) ?? 0;
    return delta === 0
      ? nation
      : { ...nation, legitimacyBP: clampLegitimacy(nation.legitimacyBP + delta, rules.legitimacy) };
  }).sort((left, right) => compareStableIds(left.nationId, right.nationId));

  const originalPopulations = new Map(state.settlements.map((settlement) => [settlement.settlementId, settlement.population]));
  const settlementPopulations: WarSettlementPopulationUpdate[] = state.settlements
    .filter((settlement) => originalPopulations.get(settlement.settlementId) !== popOf(populations, settlement.settlementId))
    .map((settlement) => ({ settlementId: settlement.settlementId, population: popOf(populations, settlement.settlementId) }))
    .sort((left, right) => compareStableIds(left.settlementId, right.settlementId));

  return {
    patch: {
      nations: updatedNations,
      nextWarSerial,
      wars: toWars(survivingWars),
      truces: toTruces(truces),
      casualtiesTotal,
      settlementPopulations,
    },
    economyOperations,
    events,
  };
}
