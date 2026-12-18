import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { compareStableIds, deriveStableId, formatSequenceId } from '../../../src/simulation/core/ids';
import { RngStreams } from '../../../src/simulation/core/rng';
import { m6Content } from '../../../src/simulation/core/m6Content';
import {
  M6_EVENT_FORMAT_VERSION,
  M6_MAX_TRUCES,
  M6_MAX_WARS,
  M6_NPC_WAR_BP,
  m6EmittedEventSchema,
} from '../../../src/simulation/core/m6Types';
import { M6_RNG_STREAMS, M6_RNG_STREAM_NAMES } from '../../../src/simulation/civics/streams';
import {
  CIVICS_KNOWLEDGE_IDS,
  type CivicsInstitution,
  type CivicsKnowledge,
  type CivicsKnowledgeId,
  type CivicsNation,
  type CivicsTruce,
  type CivicsWar,
} from '../../../src/simulation/civics/types';
import type { NationsCharacter, NationsClan } from '../../../src/simulation/civics/nations';
import {
  WAR_RESOURCE_IDS,
  computeAttackWinProbabilityBP,
  computeWarStrength,
  declareWar,
  detectProvocationReason,
  proposePeace,
  resolveWarMonth,
  type WarAccountProjection,
  type WarCommandOutcome,
  type WarContent,
  type WarEconomyOperation,
  type WarEventDraft,
  type WarRejectionCode,
  type WarResult,
  type WarRng,
  type WarRules,
  type WarSettlementProjection,
  type WarStateProjection,
  type WarStrengthCalculation,
} from '../../../src/simulation/civics/war';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const CONTENT = m6Content();
const CONTENT_RULES = CONTENT.rules();
const BASE_WAR_RULES: WarRules = {
  ...CONTENT_RULES.war,
  legitimacy: {
    minBP: CONTENT_RULES.legitimacy.minBP,
    maxBP: CONTENT_RULES.legitimacy.maxBP,
    supplyShortageMonthly: CONTENT_RULES.legitimacy.supplyShortageMonthly,
    campaignLoserMonthly: CONTENT_RULES.legitimacy.campaignLoserMonthly,
    warWinnerMonthly: CONTENT_RULES.legitimacy.warWinnerMonthly,
  },
  maxWars: M6_MAX_WARS,
  maxTruces: M6_MAX_TRUCES,
};

type WarRulesOverride = {
  readonly [K in keyof WarRules]?: Partial<WarRules[K]>;
};

function contentWith(overrides: WarRulesOverride = {}): WarContent {
  return {
    rules: () => ({
      ...BASE_WAR_RULES,
      declaration: { ...BASE_WAR_RULES.declaration, ...(overrides.declaration ?? {}) },
      supply: { ...BASE_WAR_RULES.supply, ...(overrides.supply ?? {}) },
      strength: { ...BASE_WAR_RULES.strength, ...(overrides.strength ?? {}) },
      campaign: { ...BASE_WAR_RULES.campaign, ...(overrides.campaign ?? {}) },
      casualties: { ...BASE_WAR_RULES.casualties, ...(overrides.casualties ?? {}) },
      peace: { ...BASE_WAR_RULES.peace, ...(overrides.peace ?? {}) },
      legitimacy: { ...BASE_WAR_RULES.legitimacy, ...(overrides.legitimacy ?? {}) },
      maxWars: overrides.maxWars ?? BASE_WAR_RULES.maxWars,
      maxTruces: overrides.maxTruces ?? BASE_WAR_RULES.maxTruces,
    }),
  };
}

const WAR_CONTENT = contentWith();

const S = (index: number) => `shinobi-m3:settlement-s${index + 1}`;
const P = (index: number) => `shinobi-m1:location-l${index + 1}`;
const C = (index: number) => `shinobi-m3:clan-${String.fromCharCode(97 + index)}`;
const CHAR = (index: number) => formatSequenceId('char', index + 1);
const N = (index: number) => formatSequenceId('nation', index + 1);
const W = (index: number) => formatSequenceId('war', index);
const I = (index: number) => formatSequenceId('institution', index + 1);

const K04 = 'shinobi-m6:knowledge-04' as const;
const K07 = 'shinobi-m6:knowledge-07' as const;
const K08 = 'shinobi-m6:knowledge-08' as const;

function accountOf(settlementId: string, resourceId: string): string {
  return deriveStableId('account', `${settlementId}|${resourceId}`);
}

function partitionTotal(total: number, weights: readonly number[]): number[] {
  const sum = weights.reduce((left, right) => left + right, 0);
  if (sum <= 0) return weights.map((_, index) => (index === 0 ? total : 0));
  const values = weights.map((weight) => Math.floor((total * weight) / sum));
  let remainder = total - values.reduce((left, right) => left + right, 0);
  for (let index = 0; remainder > 0; index = (index + 1) % values.length) {
    values[index] = values[index]! + 1;
    remainder -= 1;
  }
  return values;
}

function popWeightsToPops(count: number, weights: readonly number[]): number[] {
  const sliced = Array.from({ length: count }, (_, index) => Math.max(1, weights[index % weights.length] ?? 1));
  return partitionTotal(6000, sliced);
}

function currencyWeightsToBalances(count: number, weights: readonly number[]): number[] {
  const sliced = Array.from({ length: count }, (_, index) => Math.max(1, (weights[index % weights.length] ?? 0) + 1));
  return partitionTotal(144, sliced);
}

interface StockSeed {
  readonly food: number;
  readonly materials: number;
  readonly currency: number;
}

interface WarSeed {
  readonly aggressor: number;
  readonly defender: number;
  readonly score?: number;
  readonly declaredMonthIndex?: number;
  readonly vacantA?: number;
  readonly vacantD?: number;
}

interface TruceSeed {
  readonly a: number;
  readonly b: number;
  readonly until: number;
}

interface ScenarioOptions {
  readonly memberCounts: readonly number[];
  readonly pops: readonly number[];
  readonly stocks?: readonly StockSeed[];
  readonly knowledge?: readonly CivicsKnowledgeId[];
  readonly garrisons?: readonly number[];
  readonly authorityClans?: readonly (number | null)[];
  readonly leaderStates?: readonly ('present' | 'vacant' | 'dead')[];
  readonly legitimacy?: readonly number[];
  readonly provinces?: readonly string[];
  readonly edges?: readonly (readonly [number, number])[];
  readonly wars?: readonly WarSeed[];
  readonly truces?: readonly TruceSeed[];
  readonly monthIndex?: number;
  readonly casualtiesTotal?: number;
}

function defaultCurrency(total: number, index: number): number {
  const base = Math.floor(144 / total);
  return index === total - 1 ? 144 - base * (total - 1) : base;
}

function buildScenario(options: ScenarioOptions): WarStateProjection {
  const monthIndex = options.monthIndex ?? 0;
  const total = options.memberCounts.reduce((left, right) => left + right, 0);
  const settlementIds = Array.from({ length: total }, (_, index) => S(index));
  const provinces = options.provinces ?? settlementIds.map((_, index) => P(index));
  if (provinces.length !== total) throw new Error('provinces length mismatch');
  if (options.pops.length !== total) throw new Error('pops length mismatch');
  const stocks = options.stocks ?? settlementIds.map((_, index) => ({
    food: 30,
    materials: 10,
    currency: defaultCurrency(total, index),
  }));
  const knownIds = new Set(options.knowledge ?? []);
  const knowledge: CivicsKnowledge[] = CIVICS_KNOWLEDGE_IDS.map((knowledgeId) => ({
    knowledgeId,
    status: knownIds.has(knowledgeId) ? 'known' as const : 'unknown' as const,
    inventedMonthIndex: knownIds.has(knowledgeId) ? 0 : null,
    inventorId: null,
    carrierIds: [],
    archivedInInstitutionId: null,
  }));
  const leaderStates = options.leaderStates ?? options.memberCounts.map(() => 'present' as const);
  const nations: CivicsNation[] = [];
  const clans: NationsClan[] = [];
  const characters: NationsCharacter[] = [];
  let cursor = 0;
  options.memberCounts.forEach((count, index) => {
    const members = settlementIds.slice(cursor, cursor + count);
    cursor += count;
    const leaderId = CHAR(index);
    const leaderState = leaderStates[index] ?? 'present';
    nations.push({
      nationId: N(index),
      capitalSettlementId: members[0]!,
      memberSettlementIds: [...members].sort(compareStableIds),
      rulingClanId: C(index),
      legitimacyBP: options.legitimacy?.[index] ?? 6000,
      lastKnownRulerId: leaderState === 'present' ? leaderId : null,
      vacantMonths: 0,
      foundedMonthIndex: 0,
      lastSecessionMonthIndex: null,
    });
    if (leaderState === 'vacant') {
      clans.push({ clanId: C(index), leaderCharacterId: null });
    } else {
      clans.push({ clanId: C(index), leaderCharacterId: leaderId });
      characters.push({ characterId: leaderId, status: leaderState === 'dead' ? 'deceased' : 'living' });
    }
  });

  const institutions: CivicsInstitution[] = [];
  let institutionSerial = 1;
  (options.garrisons ?? []).forEach((count, settlementIndex) => {
    for (let index = 0; index < count; index += 1) {
      institutions.push({
        institutionId: I(institutionSerial),
        blueprintId: 'shinobi-m6:blueprint-garrison',
        settlementId: S(settlementIndex),
        status: 'active',
        foundedMonthIndex: 0,
        roles: { captain: null },
        unpaidMonths: 0,
        vacantMonths: 0,
        decliningMonths: 0,
      });
      institutionSerial += 1;
    }
  });

  const settlements: WarSettlementProjection[] = settlementIds.map((settlementId, index) => ({
    settlementId,
    provinceId: provinces[index]!,
    population: options.pops[index]!,
  }));

  const accounts: WarAccountProjection[] = settlementIds.flatMap((settlementId, index) => {
    const stock = stocks[index] ?? { food: 0, materials: 0, currency: 0 };
    return [
      { settlementId, resourceId: WAR_RESOURCE_IDS.food, balance: stock.food },
      { settlementId, resourceId: WAR_RESOURCE_IDS.materials, balance: stock.materials },
      { settlementId, resourceId: WAR_RESOURCE_IDS.currency, balance: stock.currency },
    ];
  });

  const adjacency: Record<string, string[]> = Object.fromEntries(provinces.map((province) => [province, []]));
  for (const [left, right] of options.edges ?? []) {
    const provinceA = provinces[left % total];
    const provinceB = provinces[right % total];
    if (provinceA === undefined || provinceB === undefined || provinceA === provinceB) continue;
    if (!adjacency[provinceA]!.includes(provinceB)) adjacency[provinceA]!.push(provinceB);
    if (!adjacency[provinceB]!.includes(provinceA)) adjacency[provinceB]!.push(provinceA);
  }
  for (const key of Object.keys(adjacency)) adjacency[key]!.sort(compareStableIds);

  const authority: Record<string, string | null> = {};
  settlementIds.forEach((settlementId, index) => {
    const raw = options.authorityClans?.[index];
    authority[settlementId] = raw === undefined || raw === null ? null : C(raw);
  });

  const wars: CivicsWar[] = (options.wars ?? []).map((seed, index) => ({
    warId: W(index + 1),
    aggressorNationId: N(seed.aggressor),
    defenderNationId: N(seed.defender),
    declaredMonthIndex: seed.declaredMonthIndex ?? monthIndex,
    score: seed.score ?? 0,
    cost: { foodA: 0, matsA: 0, foodD: 0, matsD: 0, casualtiesA: 0, casualtiesD: 0 },
    vacantMonthsA: seed.vacantA ?? 0,
    vacantMonthsD: seed.vacantD ?? 0,
  }));

  const truces: CivicsTruce[] = (options.truces ?? []).map((seed) => {
    const a = N(seed.a);
    const b = N(seed.b);
    return compareStableIds(a, b) <= 0
      ? { nationIdLow: a, nationIdHigh: b, untilMonthIndex: seed.until }
      : { nationIdLow: b, nationIdHigh: a, untilMonthIndex: seed.until };
  }).sort((left, right) =>
    compareStableIds(left.nationIdLow, right.nationIdLow)
    || compareStableIds(left.nationIdHigh, right.nationIdHigh));

  return {
    monthIndex,
    nations,
    wars,
    truces,
    nextWarSerial: wars.length + 1,
    casualtiesTotal: options.casualtiesTotal ?? 0,
    institutions,
    knowledge,
    settlements,
    accounts,
    clans,
    characters,
    provinceAdjacency: adjacency,
    settlementAuthorityClanById: authority,
  };
}

interface StubRng {
  readonly rng: WarRng;
  readonly calls: { readonly streamName: string; readonly maxExclusive: number }[];
}

function stubRng(...draws: number[]): StubRng {
  const calls: { streamName: string; maxExclusive: number }[] = [];
  let index = 0;
  const rng: WarRng = {
    nextInt(streamName, maxExclusive) {
      calls.push({ streamName, maxExclusive });
      const value = draws[Math.min(index, draws.length - 1)];
      index += 1;
      if (value === undefined) throw new Error('unexpected war rng draw');
      return value;
    },
  };
  return { rng, calls };
}

function parseDraft(draft: WarEventDraft, monthIndex = 0): {
  readonly type: string;
  readonly payload: unknown;
  readonly budgetClass?: string;
} {
  const parsed = m6EmittedEventSchema.parse({
    eventFormatVersion: M6_EVENT_FORMAT_VERSION,
    id: formatSequenceId('evt', 1),
    monthIndex,
    sequence: 1,
    participants: draft.participants,
    causalRefs: draft.causalRefs ?? [],
    visibility: 'objective',
    budgetClass: draft.budgetClass,
    commandExecutionId: 'cmd_000001',
    type: draft.type,
    payload: draft.payload,
  });
  return parsed as unknown as { readonly type: string; readonly payload: unknown; readonly budgetClass?: string };
}

function applyResult(state: WarStateProjection, result: WarResult): WarStateProjection {
  const populations = new Map(state.settlements.map((settlement) => [settlement.settlementId, settlement.population]));
  for (const update of result.patch.settlementPopulations) {
    populations.set(update.settlementId, update.population);
  }
  const settlements = state.settlements.map((settlement) => ({
    ...settlement,
    population: populations.get(settlement.settlementId) ?? settlement.population,
  }));
  const accounts = state.accounts.map((account) => ({ ...account }));
  for (const operation of result.economyOperations) {
    if (operation.kind === 'consumption') {
      const index = accounts.findIndex((account) => account.settlementId === operation.settlementId
        && account.resourceId === operation.resourceId);
      if (index < 0) throw new Error(`missing account for ${operation.settlementId}`);
      const current = accounts[index]!;
      if (current.balance < operation.amount) throw new Error('consumption overdraw');
      accounts[index] = { ...current, balance: current.balance - operation.amount };
    } else {
      const sourceIndex = accounts.findIndex((account) => accountOf(account.settlementId, account.resourceId) === operation.sourceAccountId);
      const destinationIndex = accounts.findIndex((account) => accountOf(account.settlementId, account.resourceId) === operation.destinationAccountId);
      if (sourceIndex < 0 || destinationIndex < 0) throw new Error('missing transfer account');
      const source = accounts[sourceIndex]!;
      if (source.balance < operation.quantity) throw new Error('transfer overdraw');
      accounts[sourceIndex] = { ...source, balance: source.balance - operation.quantity };
      const destination = accounts[destinationIndex]!;
      accounts[destinationIndex] = { ...destination, balance: destination.balance + operation.quantity };
    }
  }
  return {
    ...state,
    nations: result.patch.nations.map((nation) => ({ ...nation, memberSettlementIds: [...nation.memberSettlementIds] })),
    wars: result.patch.wars.map((war) => ({ ...war, cost: { ...war.cost } })),
    truces: result.patch.truces.map((truce) => ({ ...truce })),
    nextWarSerial: result.patch.nextWarSerial,
    casualtiesTotal: result.patch.casualtiesTotal,
    settlements,
    accounts,
  };
}

function sumCurrency(state: WarStateProjection): number {
  return state.accounts
    .filter((account) => account.resourceId === WAR_RESOURCE_IDS.currency)
    .reduce((sum, account) => sum + account.balance, 0);
}

function sumPopulation(state: WarStateProjection): number {
  return state.settlements.reduce((sum, settlement) => sum + settlement.population, 0);
}

function populationsById(state: WarStateProjection): Map<string, number> {
  return new Map(state.settlements.map((settlement) => [settlement.settlementId, settlement.population]));
}

function expectedFront(nation: CivicsNation, populations: ReadonlyMap<string, number>): string {
  const nonCapital = nation.memberSettlementIds.filter((id) => id !== nation.capitalSettlementId);
  const pool = nonCapital.length > 0 ? nonCapital : nation.memberSettlementIds;
  return [...pool].sort((left, right) =>
    (populations.get(right)! - populations.get(left)!)
    || compareStableIds(left, right))[0]!;
}

function largestMember(nation: CivicsNation, populations: ReadonlyMap<string, number>): string {
  return [...nation.memberSettlementIds].sort((left, right) =>
    (populations.get(right)! - populations.get(left)!)
    || compareStableIds(left, right))[0]!;
}

function supplyCost(knowledge: readonly CivicsKnowledge[], rules: WarRules): { readonly food: number; readonly mats: number } {
  const supplyTrains = knowledge.some((entry) => entry.knowledgeId === K07 && entry.status === 'known');
  return {
    food: supplyTrains ? Math.max(1, rules.supply.foodWithSupplyTrains) : rules.supply.food,
    mats: rules.supply.materials,
  };
}

function balanceOf(state: WarStateProjection, settlementId: string, resourceId: string): number {
  return state.accounts.find((account) => account.settlementId === settlementId && account.resourceId === resourceId)?.balance ?? 0;
}

function clampLegitimacy(value: number, rules: WarRules): number {
  return Math.min(rules.legitimacy.maxBP, Math.max(rules.legitimacy.minBP, value));
}

function expectReject(result: WarCommandOutcome, code: WarRejectionCode): void {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected rejection');
  expect(result.code).toBe(code);
}

function consumptionOps(result: WarResult) {
  return result.economyOperations.filter(
    (operation): operation is Extract<WarEconomyOperation, { kind: 'consumption' }> => operation.kind === 'consumption',
  );
}

function transferOps(result: WarResult) {
  return result.economyOperations.filter(
    (operation): operation is Extract<WarEconomyOperation, { kind: 'transfer_resources' }> => operation.kind === 'transfer_resources',
  );
}

// ---------------------------------------------------------------------------
// Frozen numbers and boundary helpers
// ---------------------------------------------------------------------------

describe('M6 war rules: frozen numbers and helpers', () => {
  it('matches the frozen M6 war numbers and resource ids', () => {
    expect(M6_NPC_WAR_BP).toBe(250);
    expect(WAR_RESOURCE_IDS).toEqual({
      food: 'shinobi-m3:resource-food',
      materials: 'shinobi-m3:resource-materials',
      currency: 'shinobi-m3:resource-currency',
    });
    expect(BASE_WAR_RULES.declaration).toEqual({
      capitalMinFood: 16,
      capitalMinMaterials: 4,
      npcBP: 250,
      provocationLegitimacyBelowBP: 4000,
      provocationCapitalFoodBelow: 6,
      provocationTargetFoodMultiple: 3,
    });
    expect(BASE_WAR_RULES.supply).toEqual({ food: 4, materials: 1, foodWithSupplyTrains: 3 });
    expect(BASE_WAR_RULES.strength).toEqual({
      populationDivisor: 100,
      garrisonBase: 5,
      garrisonMilitiaDrillBonus: 3,
      garrisonFortificationBonus: 5,
      shortageDivisor: 2,
      defenseBaseBP: 2000,
      defenseFortificationBonusBP: 500,
      minimum: 1,
    });
    expect(BASE_WAR_RULES.campaign).toEqual({
      scoreLimit: 3,
      exhaustionMonths: 24,
      collapseVacantMonths: 3,
      probabilityScaleBP: 10000,
    });
    expect(BASE_WAR_RULES.casualties).toEqual({ loserBP: 300, winnerBP: 100, divisor: 10000, minimum: 1 });
    expect(BASE_WAR_RULES.peace).toEqual({ indemnityMaxCurrency: 6, truceMonthsVictory: 24, truceMonthsOther: 12 });
    expect(BASE_WAR_RULES.maxWars).toBe(4);
    expect(BASE_WAR_RULES.maxTruces).toBe(16);
  });

  it('computes strength with garrisons, shortage halving, defender bonus and minimum 1', () => {
    const scenario = buildScenario({
      memberCounts: [2, 1],
      pops: [1500, 1500, 1500],
      garrisons: [1, 0, 2],
      knowledge: [K04, K08],
    });
    const nation = scenario.nations[0]!;
    const calc = (overrides: Partial<WarStrengthCalculation> = {}): number => computeWarStrength({
      nation,
      settlements: scenario.settlements,
      institutions: scenario.institutions,
      knowledge: scenario.knowledge,
      shortage: false,
      defender: false,
      rules: BASE_WAR_RULES.strength,
      ...overrides,
    });
    // 3000/100 = 30; one active garrison with k-04 (+3) and k-08 (+5): 5+3+5 = 13.
    expect(calc()).toBe(43);
    expect(calc({ shortage: true })).toBe(21);
    expect(calc({ defender: true })).toBe(Math.floor((43 * 12500) / 10000));
    expect(calc({ shortage: true, defender: true })).toBe(Math.floor((21 * 12500) / 10000));
    const unknownKnowledge = scenario.knowledge.map((entry) => ({ ...entry, status: 'unknown' as const }));
    expect(calc({ knowledge: unknownKnowledge })).toBe(35);
    const institutions = scenario.institutions.map((institution, index) => {
      if (index === 0) return { ...institution, status: 'declining' as const };
      if (index === 1) return { ...institution, blueprintId: 'shinobi-m6:blueprint-academy' as const };
      return institution;
    });
    expect(calc({ institutions })).toBe(30);
    const empty = buildScenario({ memberCounts: [2, 1], pops: [0, 0, 6000] });
    expect(computeWarStrength({
      nation: empty.nations[0]!,
      settlements: empty.settlements,
      institutions: [],
      knowledge: empty.knowledge,
      shortage: true,
      defender: true,
      rules: BASE_WAR_RULES.strength,
    })).toBe(1);
  });

  it('detects provocation reasons deterministically with border > legitimacy > famine priority', () => {
    const border = buildScenario({
      memberCounts: [1, 1],
      pops: [3000, 3000],
      stocks: [
        { food: 30, materials: 10, currency: 72 },
        { food: 30, materials: 10, currency: 72 },
      ],
      authorityClans: [null, 0],
    });
    expect(detectProvocationReason(border.nations[0]!, border.nations[1]!, border, BASE_WAR_RULES)).toBe('border');

    const lowLegitimacy = buildScenario({
      memberCounts: [1, 1],
      pops: [3000, 3000],
      legitimacy: [3999, 6000],
    });
    expect(detectProvocationReason(lowLegitimacy.nations[0]!, lowLegitimacy.nations[1]!, lowLegitimacy, BASE_WAR_RULES)).toBe('legitimacy');
    const thresholdLegitimacy = buildScenario({
      memberCounts: [1, 1],
      pops: [3000, 3000],
      legitimacy: [4000, 6000],
    });
    expect(detectProvocationReason(thresholdLegitimacy.nations[0]!, thresholdLegitimacy.nations[1]!, thresholdLegitimacy, BASE_WAR_RULES)).toBeNull();

    const famine = buildScenario({
      memberCounts: [1, 1],
      pops: [3000, 3000],
      stocks: [
        { food: 5, materials: 10, currency: 72 },
        { food: 15, materials: 10, currency: 72 },
      ],
    });
    expect(detectProvocationReason(famine.nations[0]!, famine.nations[1]!, famine, BASE_WAR_RULES)).toBe('famine');
    const belowFamine = buildScenario({
      memberCounts: [1, 1],
      pops: [3000, 3000],
      stocks: [
        { food: 5, materials: 10, currency: 72 },
        { food: 14, materials: 10, currency: 72 },
      ],
    });
    expect(detectProvocationReason(belowFamine.nations[0]!, belowFamine.nations[1]!, belowFamine, BASE_WAR_RULES)).toBeNull();
    const ownFoodTooHigh = buildScenario({
      memberCounts: [1, 1],
      pops: [3000, 3000],
      stocks: [
        { food: 6, materials: 10, currency: 72 },
        { food: 30, materials: 10, currency: 72 },
      ],
    });
    expect(detectProvocationReason(ownFoodTooHigh.nations[0]!, ownFoodTooHigh.nations[1]!, ownFoodTooHigh, BASE_WAR_RULES)).toBeNull();

    const allThree = buildScenario({
      memberCounts: [1, 1],
      pops: [3000, 3000],
      stocks: [
        { food: 5, materials: 10, currency: 72 },
        { food: 30, materials: 10, currency: 72 },
      ],
      legitimacy: [1000, 6000],
      authorityClans: [null, 0],
    });
    expect(detectProvocationReason(allThree.nations[0]!, allThree.nations[1]!, allThree, BASE_WAR_RULES)).toBe('border');
    const legitAndFamine = buildScenario({
      memberCounts: [1, 1],
      pops: [3000, 3000],
      stocks: [
        { food: 5, materials: 10, currency: 72 },
        { food: 30, materials: 10, currency: 72 },
      ],
      legitimacy: [1000, 6000],
    });
    expect(detectProvocationReason(legitAndFamine.nations[0]!, legitAndFamine.nations[1]!, legitAndFamine, BASE_WAR_RULES)).toBe('legitimacy');
  });

  it('keeps war rules inside the civics pure-rule import boundary', () => {
    const source = readFileSync(new URL('../../../src/simulation/civics/war.ts', import.meta.url), 'utf8');
    const specifiers = [...source.matchAll(/from\s+'([^']+)'/g)].map((match) => match[1]!);
    expect(specifiers.length).toBeGreaterThan(0);
    for (const specifier of specifiers) {
      expect(specifier).not.toMatch(/^\.\.\/core\/(m6|m5Engine|m4Engine)/);
      expect(specifier).not.toMatch(/persistence|workers|\/app/);
    }
  });
});

// ---------------------------------------------------------------------------
// Player declare_war and propose_peace
// ---------------------------------------------------------------------------

describe('M6 war rules: declare_war and propose_peace', () => {
  const richStocks: StockSeed[] = [
    { food: 30, materials: 10, currency: 72 },
    { food: 30, materials: 10, currency: 72 },
  ];

  function basePair(overrides: Partial<ScenarioOptions> = {}): WarStateProjection {
    return buildScenario({
      memberCounts: [1, 1],
      pops: [3000, 3000],
      stocks: richStocks,
      edges: [[0, 1]],
      ...overrides,
    });
  }

  it('declares a player war with one war_declared public_command event', () => {
    const state = basePair({
      stocks: [
        { food: 16, materials: 4, currency: 72 },
        { food: 16, materials: 4, currency: 72 },
      ],
    });
    const outcome = declareWar({ state, content: WAR_CONTENT, actingCharacterId: CHAR(0), targetNationId: N(1) });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) throw new Error('expected success');
    const { result } = outcome;
    expect(result.patch.wars).toHaveLength(1);
    expect(result.patch.wars[0]).toEqual({
      warId: W(1),
      aggressorNationId: N(0),
      defenderNationId: N(1),
      declaredMonthIndex: 0,
      score: 0,
      cost: { foodA: 0, matsA: 0, foodD: 0, matsD: 0, casualtiesA: 0, casualtiesD: 0 },
      vacantMonthsA: 0,
      vacantMonthsD: 0,
    });
    expect(result.patch.nextWarSerial).toBe(2);
    expect(result.economyOperations).toEqual([]);
    expect(result.events).toHaveLength(1);
    const draft = result.events[0]!;
    expect(draft.type).toBe('war_declared');
    const parsed = parseDraft(draft, 0);
    expect(parsed.budgetClass).toBe('public_command');
    expect(parsed.payload).toEqual({
      warId: W(1),
      aggressorNationId: N(0),
      defenderNationId: N(1),
      reason: 'player',
    });
  });

  it('rejects declare_war with the frozen M6 codes', () => {
    const state = basePair();
    expectReject(declareWar({ state, content: WAR_CONTENT, actingCharacterId: CHAR(9), targetNationId: N(1) }), 'NOT_NATION_RULER');
    expectReject(declareWar({ state, content: WAR_CONTENT, actingCharacterId: CHAR(0), targetNationId: N(0) }), 'INVALID_STATE');
    expectReject(declareWar({ state, content: WAR_CONTENT, actingCharacterId: CHAR(0), targetNationId: N(9) }), 'INVALID_STATE');

    const aggressorAtWar = basePair({
      memberCounts: [1, 1, 1],
      pops: [2000, 2000, 2000],
      stocks: [
        { food: 30, materials: 10, currency: 48 },
        { food: 30, materials: 10, currency: 48 },
        { food: 30, materials: 10, currency: 48 },
      ],
      edges: [[0, 1], [0, 2], [1, 2]],
      wars: [{ aggressor: 0, defender: 1 }],
    });
    expect(aggressorAtWar.nations).toHaveLength(3);
    expectReject(declareWar({ state: aggressorAtWar, content: WAR_CONTENT, actingCharacterId: CHAR(0), targetNationId: N(2) }), 'NATION_AT_WAR');
    expectReject(declareWar({ state: aggressorAtWar, content: WAR_CONTENT, actingCharacterId: CHAR(2), targetNationId: N(1) }), 'NATION_AT_WAR');

    const truceState = basePair({ monthIndex: 4, truces: [{ a: 0, b: 1, until: 5 }] });
    expectReject(declareWar({ state: truceState, content: WAR_CONTENT, actingCharacterId: CHAR(0), targetNationId: N(1) }), 'WAR_TRUCE_ACTIVE');
    const expiredTruce = basePair({ monthIndex: 5, truces: [{ a: 0, b: 1, until: 5 }] });
    expect(declareWar({ state: expiredTruce, content: WAR_CONTENT, actingCharacterId: CHAR(0), targetNationId: N(1) }).ok).toBe(true);

    const notAdjacent = basePair({ edges: [] });
    expectReject(declareWar({ state: notAdjacent, content: WAR_CONTENT, actingCharacterId: CHAR(0), targetNationId: N(1) }), 'NATIONS_NOT_ADJACENT');
    const sameProvince = buildScenario({
      memberCounts: [1, 1],
      pops: [3000, 3000],
      stocks: richStocks,
      provinces: [P(0), P(0)],
      edges: [],
    });
    expect(declareWar({ state: sameProvince, content: WAR_CONTENT, actingCharacterId: CHAR(0), targetNationId: N(1) }).ok).toBe(true);
    const viaMemberEdge = buildScenario({
      memberCounts: [2, 1],
      pops: [1000, 1000, 4000],
      stocks: [
        { food: 30, materials: 10, currency: 48 },
        { food: 30, materials: 10, currency: 48 },
        { food: 30, materials: 10, currency: 48 },
      ],
      edges: [[1, 2]],
    });
    expect(declareWar({ state: viaMemberEdge, content: WAR_CONTENT, actingCharacterId: CHAR(0), targetNationId: N(1) }).ok).toBe(true);

    const lowFood = basePair({
      stocks: [
        { food: 15, materials: 10, currency: 72 },
        { food: 30, materials: 10, currency: 72 },
      ],
    });
    expectReject(declareWar({ state: lowFood, content: WAR_CONTENT, actingCharacterId: CHAR(0), targetNationId: N(1) }), 'INSUFFICIENT_STOCK');
    const lowMaterials = basePair({
      stocks: [
        { food: 30, materials: 3, currency: 72 },
        { food: 30, materials: 10, currency: 72 },
      ],
    });
    expectReject(declareWar({ state: lowMaterials, content: WAR_CONTENT, actingCharacterId: CHAR(0), targetNationId: N(1) }), 'INSUFFICIENT_STOCK');

    const noCap = contentWith({ maxWars: 0 });
    expectReject(declareWar({ state, content: noCap, actingCharacterId: CHAR(0), targetNationId: N(1) }), 'INVALID_STATE');
  });

  it('ends a war by white peace when the opponent accepts and rejects otherwise', () => {
    const state = buildScenario({
      memberCounts: [2, 2],
      pops: [1800, 1200, 1800, 1200],
      stocks: [
        { food: 30, materials: 10, currency: 36 },
        { food: 30, materials: 10, currency: 36 },
        { food: 30, materials: 10, currency: 36 },
        { food: 30, materials: 10, currency: 36 },
      ],
      edges: [[0, 2]],
      monthIndex: 10,
      wars: [{ aggressor: 0, defender: 1, score: 1, declaredMonthIndex: 10 }],
    });
    // Aggressor is ahead; the defender's perspective score is -1 <= 0, so the defender accepts.
    const accepted = proposePeace({ state, content: WAR_CONTENT, actingCharacterId: CHAR(0), warId: W(1) });
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) throw new Error('expected accepted peace');
    expect(accepted.result.patch.wars).toEqual([]);
    expect(accepted.result.patch.truces).toEqual([{ nationIdLow: N(0), nationIdHigh: N(1), untilMonthIndex: 22 }]);
    expect(accepted.result.economyOperations).toEqual([]);
    expect(accepted.result.events).toHaveLength(1);
    const draft = accepted.result.events[0]!;
    expect(draft.type).toBe('war_ended');
    const parsed = parseDraft(draft, 10);
    expect(parsed.budgetClass).toBe('public_command');
    expect(parsed.payload).toEqual({
      warId: W(1),
      outcome: 'white_peace',
      winnerNationId: null,
      transferredSettlementId: null,
      indemnityCurrency: 0,
      truceUntilMonthIndex: 22,
      cost: { foodA: 0, matsA: 0, foodD: 0, matsD: 0, casualtiesA: 0, casualtiesD: 0 },
    });

    expectReject(proposePeace({ state, content: WAR_CONTENT, actingCharacterId: CHAR(9), warId: W(1) }), 'NOT_NATION_RULER');
    expectReject(proposePeace({ state, content: WAR_CONTENT, actingCharacterId: CHAR(0), warId: W(9) }), 'WAR_NOT_FOUND');

    // Defender proposes while the aggressor leads by 1, both supplied, war younger than 6 months -> refused.
    expectReject(proposePeace({ state, content: WAR_CONTENT, actingCharacterId: CHAR(1), warId: W(1) }), 'PEACE_REFUSED');
    // Same state but the aggressor cannot pay supply -> accepted.
    const shortAggressor = buildScenario({
      memberCounts: [2, 2],
      pops: [1800, 1200, 1800, 1200],
      stocks: [
        { food: 3, materials: 10, currency: 36 },
        { food: 30, materials: 10, currency: 36 },
        { food: 30, materials: 10, currency: 36 },
        { food: 30, materials: 10, currency: 36 },
      ],
      edges: [[0, 2]],
      monthIndex: 10,
      wars: [{ aggressor: 0, defender: 1, score: 1, declaredMonthIndex: 10 }],
    });
    const acceptedShort = proposePeace({ state: shortAggressor, content: WAR_CONTENT, actingCharacterId: CHAR(1), warId: W(1) });
    expect(acceptedShort.ok).toBe(true);
    if (acceptedShort.ok) expect(acceptedShort.result.events[0]!.type).toBe('war_ended');
    // At exactly 6 months of war the opponent accepts regardless of score or supply.
    const oldWar = buildScenario({
      memberCounts: [2, 2],
      pops: [1800, 1200, 1800, 1200],
      stocks: [
        { food: 30, materials: 10, currency: 36 },
        { food: 30, materials: 10, currency: 36 },
        { food: 30, materials: 10, currency: 36 },
        { food: 30, materials: 10, currency: 36 },
      ],
      edges: [[0, 2]],
      monthIndex: 10,
      wars: [{ aggressor: 0, defender: 1, score: 1, declaredMonthIndex: 5 }],
    });
    expect(proposePeace({ state: oldWar, content: WAR_CONTENT, actingCharacterId: CHAR(1), warId: W(1) }).ok).toBe(true);
    const tooNew = buildScenario({
      memberCounts: [2, 2],
      pops: [1800, 1200, 1800, 1200],
      stocks: [
        { food: 30, materials: 10, currency: 36 },
        { food: 30, materials: 10, currency: 36 },
        { food: 30, materials: 10, currency: 36 },
        { food: 30, materials: 10, currency: 36 },
      ],
      edges: [[0, 2]],
      monthIndex: 10,
      wars: [{ aggressor: 0, defender: 1, score: 1, declaredMonthIndex: 6 }],
    });
    expectReject(proposePeace({ state: tooNew, content: WAR_CONTENT, actingCharacterId: CHAR(1), warId: W(1) }), 'PEACE_REFUSED');
  });
});

// ---------------------------------------------------------------------------
// Monthly stage: supply, shortage, campaign, casualties
// ---------------------------------------------------------------------------

describe('M6 war rules: supply, shortage and campaign', () => {
  const richStocks: StockSeed[] = [
    { food: 20, materials: 5, currency: 72 },
    { food: 20, materials: 5, currency: 72 },
  ];

  function pair(overrides: Partial<ScenarioOptions> = {}): WarStateProjection {
    return buildScenario({
      memberCounts: [1, 1],
      pops: [3000, 3000],
      stocks: richStocks,
      edges: [[0, 1]],
      wars: [{ aggressor: 0, defender: 1, score: 0 }],
      monthIndex: 0,
      ...overrides,
    });
  }

  it('pays monthly supply, resolves one campaign, casualties and legitimacy', () => {
    const state = pair();
    const { rng, calls } = stubRng(0);
    const result = resolveWarMonth({ state, content: WAR_CONTENT, rng });
    expect(calls).toEqual([{ streamName: M6_RNG_STREAMS.warCampaign, maxExclusive: 10000 }]);
    expect(result.economyOperations).toEqual([
      { kind: 'consumption', settlementId: S(0), resourceId: WAR_RESOURCE_IDS.food, amount: 4 },
      { kind: 'consumption', settlementId: S(0), resourceId: WAR_RESOURCE_IDS.materials, amount: 1 },
      { kind: 'consumption', settlementId: S(1), resourceId: WAR_RESOURCE_IDS.food, amount: 4 },
      { kind: 'consumption', settlementId: S(1), resourceId: WAR_RESOURCE_IDS.materials, amount: 1 },
    ]);
    expect(result.events).toHaveLength(1);
    const campaign = result.events[0]!;
    expect(campaign.type).toBe('war_campaign_resolved');
    const parsed = parseDraft(campaign, 0);
    expect(parsed.budgetClass).toBe('war_monthly');
    expect(parsed.payload).toEqual({
      warId: W(1),
      advantageNationId: N(0),
      frontSettlementId: S(1),
      strengthA: 30,
      strengthD: 36,
      rollBP: 0,
      casualtiesA: 30,
      casualtiesD: 90,
      scoreAfter: 1,
    });
    expect(result.patch.wars[0]!.score).toBe(1);
    expect(result.patch.wars[0]!.cost).toEqual({
      foodA: 4, matsA: 1, foodD: 4, matsD: 1, casualtiesA: 30, casualtiesD: 90,
    });
    expect(result.patch.casualtiesTotal).toBe(120);
    expect(result.patch.settlementPopulations).toEqual([
      { settlementId: S(0), population: 2970 },
      { settlementId: S(1), population: 2910 },
    ]);
    expect(result.patch.nations.find((nation) => nation.nationId === N(0))!.legitimacyBP).toBe(6200);
    expect(result.patch.nations.find((nation) => nation.nationId === N(1))!.legitimacyBP).toBe(5700);
    const after = applyResult(state, result);
    expect(sumPopulation(after) + after.casualtiesTotal).toBe(6000);
    expect(sumCurrency(after)).toBe(144);
  });

  it('resolves a defender campaign win and applies the k-08 defense bonus', () => {
    const state = pair({ knowledge: [K08] });
    const { rng } = stubRng(9999);
    const result = resolveWarMonth({ state, content: WAR_CONTENT, rng });
    const campaign = result.events[0]!;
    expect(campaign.type).toBe('war_campaign_resolved');
    expect(campaign.payload).toEqual({
      warId: W(1),
      advantageNationId: N(1),
      frontSettlementId: S(1),
      strengthA: 30,
      strengthD: 37,
      rollBP: 9999,
      casualtiesA: 90,
      casualtiesD: 30,
      scoreAfter: -1,
    });
    expect(result.patch.nations.find((nation) => nation.nationId === N(0))!.legitimacyBP).toBe(5700);
    expect(result.patch.nations.find((nation) => nation.nationId === N(1))!.legitimacyBP).toBe(6200);
    expect(result.patch.settlementPopulations).toEqual([
      { settlementId: S(0), population: 2910 },
      { settlementId: S(1), population: 2970 },
    ]);
  });

  it('marks supply shortage without deducting, halves strength, subtracts legitimacy and emits shortages', () => {
    const state = pair({
      stocks: [
        { food: 3, materials: 10, currency: 72 },
        { food: 10, materials: 0, currency: 72 },
      ],
    });
    const { rng } = stubRng(0);
    const result = resolveWarMonth({ state, content: WAR_CONTENT, rng });
    expect(result.economyOperations).toEqual([]);
    expect(result.events.map((event) => event.type)).toEqual([
      'war_supply_shortage',
      'war_supply_shortage',
      'war_campaign_resolved',
    ]);
    const [shortA, shortD, campaign] = result.events;
    expect(shortA!.type).toBe('war_supply_shortage');
    if (shortA!.type === 'war_supply_shortage') {
      expect(shortA!.payload).toEqual({ warId: W(1), nationId: N(0), foodShort: true, materialsShort: false });
      expect(parseDraft(shortA!, 0).type).toBe('war_supply_shortage');
    }
    expect(shortD!.type).toBe('war_supply_shortage');
    if (shortD!.type === 'war_supply_shortage') {
      expect(shortD!.payload).toEqual({ warId: W(1), nationId: N(1), foodShort: false, materialsShort: true });
    }
    expect(campaign!.type).toBe('war_campaign_resolved');
    if (campaign!.type === 'war_campaign_resolved') {
      expect(campaign!.payload.strengthA).toBe(15);
      expect(campaign!.payload.strengthD).toBe(18);
      expect(campaign!.payload.advantageNationId).toBe(N(0));
    }
    expect(result.patch.wars[0]!.cost).toEqual({
      foodA: 0, matsA: 0, foodD: 0, matsD: 0, casualtiesA: 30, casualtiesD: 90,
    });
    expect(result.patch.nations.find((nation) => nation.nationId === N(0))!.legitimacyBP).toBe(6000);
    expect(result.patch.nations.find((nation) => nation.nationId === N(1))!.legitimacyBP).toBe(5500);
  });

  it('uses 3 food with k-07 and never drops below 1', () => {
    const state = pair({ knowledge: [K07] });
    const first = resolveWarMonth({ state, content: WAR_CONTENT, rng: stubRng(0).rng });
    expect(consumptionOps(first).map((operation) => [operation.settlementId, operation.resourceId, operation.amount])).toEqual([
      [S(0), WAR_RESOURCE_IDS.food, 3],
      [S(0), WAR_RESOURCE_IDS.materials, 1],
      [S(1), WAR_RESOURCE_IDS.food, 3],
      [S(1), WAR_RESOURCE_IDS.materials, 1],
    ]);
    expect(first.patch.wars[0]!.cost.foodA).toBe(3);
    expect(first.patch.wars[0]!.cost.foodD).toBe(3);

    const lowered = contentWith({ supply: { foodWithSupplyTrains: 0 } });
    const poor = pair({
      knowledge: [K07],
      stocks: [
        { food: 1, materials: 1, currency: 72 },
        { food: 1, materials: 1, currency: 72 },
      ],
    });
    const second = resolveWarMonth({ state: poor, content: lowered, rng: stubRng(0).rng });
    expect(consumptionOps(second).filter((operation) => operation.resourceId === WAR_RESOURCE_IDS.food)
      .map((operation) => operation.amount)).toEqual([1, 1]);

    const canNotPayK07 = pair({
      knowledge: [K07],
      stocks: [
        { food: 2, materials: 1, currency: 72 },
        { food: 2, materials: 1, currency: 72 },
      ],
    });
    const third = resolveWarMonth({ state: canNotPayK07, content: WAR_CONTENT, rng: stubRng(0).rng });
    expect(consumptionOps(third)).toEqual([]);
    expect(third.events.filter((event) => event.type === 'war_supply_shortage')).toHaveLength(2);
  });

  it('picks the defender front by largest non-capital population with smallest ID tie-break', () => {
    const state = buildScenario({
      memberCounts: [1, 3],
      pops: [3000, 1000, 400, 400],
      stocks: [
        { food: 20, materials: 5, currency: 36 },
        { food: 20, materials: 5, currency: 36 },
        { food: 20, materials: 5, currency: 36 },
        { food: 20, materials: 5, currency: 36 },
      ],
      edges: [[0, 2]],
      wars: [{ aggressor: 0, defender: 1, score: 0 }],
    });
    // Defender nation 1: capital S(1), non-capitals S(2) and S(3) tie at 400 -> S(2).
    const result = resolveWarMonth({ state, content: WAR_CONTENT, rng: stubRng(0).rng });
    const campaign = result.events.find((event) => event.type === 'war_campaign_resolved');
    expect(campaign?.type).toBe('war_campaign_resolved');
    if (campaign?.type === 'war_campaign_resolved') {
      expect(campaign.payload.frontSettlementId).toBe(S(2));
      // Loser casualties hit the front (400 pop): max(1, floor(400*300/10000)) = 12.
      expect(campaign.payload.casualtiesD).toBe(12);
      // Winner casualties hit aggressor's largest member (3000): 30.
      expect(campaign.payload.casualtiesA).toBe(30);
    }
  });

  it('does not emit combat events or touch named characters', () => {
    const state = pair({ garrisons: [1, 1], knowledge: [K04, K07, K08] });
    const result = resolveWarMonth({ state, content: WAR_CONTENT, rng: stubRng(0).rng });
    for (const event of result.events) {
      expect(['war_declared', 'war_campaign_resolved', 'war_supply_shortage', 'war_ended',
        'settlement_nation_changed', 'nation_dissolved']).toContain(event.type);
      expect(JSON.stringify(event)).not.toContain('"kind":"character"');
      expect(parseDraft(event, 0).type).toBe(event.type);
    }
    expect(result.patch.nations).toHaveLength(state.nations.length);
  });
});

// ---------------------------------------------------------------------------
// Outcomes: victory, annexed, collapse, exhaustion, truce bookkeeping
// ---------------------------------------------------------------------------

describe('M6 war rules: outcomes and truces', () => {
  function fourSettlementStocks(currency: readonly number[]): StockSeed[] {
    return currency.map((balance) => ({ food: 30, materials: 10, currency: balance }));
  }

  it('transfers the front settlement, indemnity and writes a 24-month truce on victory', () => {
    const state = buildScenario({
      memberCounts: [2, 2],
      pops: [1800, 1200, 1800, 1200],
      stocks: fourSettlementStocks([10, 10, 20, 104]),
      edges: [[0, 2]],
      monthIndex: 10,
      wars: [{ aggressor: 0, defender: 1, score: 2, declaredMonthIndex: 8 }],
    });
    const result = resolveWarMonth({ state, content: WAR_CONTENT, rng: stubRng(0).rng });
    expect(result.patch.wars).toEqual([]);
    expect(result.patch.truces).toEqual([{ nationIdLow: N(0), nationIdHigh: N(1), untilMonthIndex: 34 }]);
    const winner = result.patch.nations.find((nation) => nation.nationId === N(0))!;
    const loser = result.patch.nations.find((nation) => nation.nationId === N(1))!;
    // Defender front is non-capital S(3) (1200 vs capital 1800).
    expect(winner.memberSettlementIds).toEqual([S(0), S(1), S(3)].sort(compareStableIds));
    expect(loser.memberSettlementIds).toEqual([S(2)]);
    expect(result.patch.nations).toHaveLength(2);

    const types = result.events.map((event) => event.type);
    expect(types).toEqual(['war_campaign_resolved', 'settlement_nation_changed', 'war_ended']);
    const changed = result.events.find((event) => event.type === 'settlement_nation_changed')!;
    if (changed.type === 'settlement_nation_changed') {
      expect(changed.payload).toEqual({
        settlementId: S(3), fromNationId: N(1), toNationId: N(0), reason: 'conquest',
      });
      expect(changed.budgetClass).toBe('nation_monthly');
    }
    const ended = result.events.find((event) => event.type === 'war_ended')!;
    expect(ended.type).toBe('war_ended');
    if (ended.type === 'war_ended') {
      expect(ended.payload).toEqual({
        warId: W(1),
        outcome: 'victory',
        winnerNationId: N(0),
        transferredSettlementId: S(3),
        indemnityCurrency: 6,
        truceUntilMonthIndex: 34,
        cost: { foodA: 4, matsA: 1, foodD: 4, matsD: 1, casualtiesA: 18, casualtiesD: 36 },
      });
      expect(parseDraft(ended, 10).type).toBe('war_ended');
    }
    expect(transferOps(result)).toEqual([{
      kind: 'transfer_resources',
      sourceAccountId: accountOf(S(2), WAR_RESOURCE_IDS.currency),
      destinationAccountId: accountOf(S(0), WAR_RESOURCE_IDS.currency),
      resourceId: WAR_RESOURCE_IDS.currency,
      quantity: 6,
      commandExecutionId: null,
    }]);
    const after = applyResult(state, result);
    expect(sumCurrency(after)).toBe(144);
    expect(balanceOf(after, S(0), WAR_RESOURCE_IDS.currency)).toBe(16);
    expect(balanceOf(after, S(2), WAR_RESOURCE_IDS.currency)).toBe(14);
    expect(sumPopulation(after) + after.casualtiesTotal).toBe(6000);
  });

  it('annexes the loser when its front is the only member and capital', () => {
    const state = buildScenario({
      memberCounts: [2, 1],
      pops: [1800, 1200, 3000],
      stocks: fourSettlementStocks([104, 20, 20]),
      edges: [[0, 2]],
      monthIndex: 7,
      wars: [{ aggressor: 0, defender: 1, score: 2, declaredMonthIndex: 7 }],
    });
    const result = resolveWarMonth({ state, content: WAR_CONTENT, rng: stubRng(0).rng });
    expect(result.patch.wars).toEqual([]);
    expect(result.patch.nations).toHaveLength(1);
    expect(result.patch.nations[0]!.memberSettlementIds).toEqual([S(0), S(1), S(2)].sort(compareStableIds));
    const types = result.events.map((event) => event.type);
    expect(types).toEqual(['war_campaign_resolved', 'settlement_nation_changed', 'nation_dissolved', 'war_ended']);
    const dissolved = result.events.find((event) => event.type === 'nation_dissolved')!;
    if (dissolved.type === 'nation_dissolved') {
      expect(dissolved.payload).toEqual({ nationId: N(1), reason: 'annexed' });
    }
    const ended = result.events.find((event) => event.type === 'war_ended')!;
    if (ended.type === 'war_ended') {
      expect(ended.payload.outcome).toBe('annexed');
      expect(ended.payload.winnerNationId).toBe(N(0));
      expect(ended.payload.transferredSettlementId).toBeNull();
      expect(ended.payload.indemnityCurrency).toBe(6);
      expect(ended.payload.truceUntilMonthIndex).toBe(31);
      expect(ended.participants.map((ref) => `${ref.kind}:${ref.id}`)).toEqual([
        `nation:${N(0)}`, `war:${W(1)}`,
      ]);
      expect(parseDraft(ended, 7).type).toBe('war_ended');
    }
    const transfer = transferOps(result);
    expect(transfer).toHaveLength(1);
    expect(transfer[0]!.sourceAccountId).toBe(accountOf(S(2), WAR_RESOURCE_IDS.currency));
    expect(transfer[0]!.destinationAccountId).toBe(accountOf(S(0), WAR_RESOURCE_IDS.currency));
    const after = applyResult(state, result);
    expect(sumCurrency(after)).toBe(144);
    expect(sumPopulation(after) + after.casualtiesTotal).toBe(6000);
  });

  it('transfers the aggressor front when the defender wins and skips zero indemnity', () => {
    const state = buildScenario({
      memberCounts: [2, 2],
      pops: [1800, 1200, 1800, 1200],
      stocks: fourSettlementStocks([0, 10, 10, 124]),
      edges: [[0, 2]],
      monthIndex: 3,
      wars: [{ aggressor: 0, defender: 1, score: -2, declaredMonthIndex: 3 }],
    });
    const result = resolveWarMonth({ state, content: WAR_CONTENT, rng: stubRng(9999).rng });
    expect(result.patch.wars).toEqual([]);
    expect(result.patch.truces).toEqual([{ nationIdLow: N(0), nationIdHigh: N(1), untilMonthIndex: 27 }]);
    const winner = result.patch.nations.find((nation) => nation.nationId === N(1))!;
    const loser = result.patch.nations.find((nation) => nation.nationId === N(0))!;
    // Aggressor front is non-capital S(1); winner (defender) gains it.
    expect(winner.memberSettlementIds).toEqual([S(1), S(2), S(3)].sort(compareStableIds));
    expect(loser.memberSettlementIds).toEqual([S(0)]);
    const ended = result.events.find((event) => event.type === 'war_ended')!;
    if (ended.type === 'war_ended') {
      expect(ended.payload.outcome).toBe('victory');
      expect(ended.payload.winnerNationId).toBe(N(1));
      expect(ended.payload.transferredSettlementId).toBe(S(1));
      expect(ended.payload.indemnityCurrency).toBe(0);
    }
    expect(transferOps(result)).toEqual([]);
    const after = applyResult(state, result);
    expect(sumCurrency(after)).toBe(144);
  });

  it('collapses a war after three consecutive vacant months and resets on a present ruler', () => {
    const collapsing = buildScenario({
      memberCounts: [2, 2],
      pops: [1800, 1200, 1800, 1200],
      stocks: fourSettlementStocks([36, 36, 36, 36]),
      edges: [[0, 2]],
      leaderStates: ['present', 'vacant'],
      monthIndex: 4,
      wars: [{ aggressor: 0, defender: 1, score: 0, declaredMonthIndex: 0, vacantD: 2 }],
    });
    const result = resolveWarMonth({ state: collapsing, content: WAR_CONTENT, rng: stubRng(0).rng });
    expect(result.patch.wars).toEqual([]);
    expect(transferOps(result)).toEqual([]);
    expect(result.patch.truces).toEqual([{ nationIdLow: N(0), nationIdHigh: N(1), untilMonthIndex: 16 }]);
    const ended = result.events.find((event) => event.type === 'war_ended')!;
    if (ended.type === 'war_ended') {
      expect(ended.payload).toEqual({
        warId: W(1),
        outcome: 'collapse',
        winnerNationId: null,
        transferredSettlementId: null,
        indemnityCurrency: 0,
        truceUntilMonthIndex: 16,
        cost: { foodA: 4, matsA: 1, foodD: 4, matsD: 1, casualtiesA: 18, casualtiesD: 36 },
      });
      expect(parseDraft(ended, 4).type).toBe('war_ended');
    }
    expect(result.events.some((event) => event.type === 'settlement_nation_changed')).toBe(false);

    const vacancyCounting = buildScenario({
      memberCounts: [2, 2],
      pops: [1800, 1200, 1800, 1200],
      stocks: fourSettlementStocks([36, 36, 36, 36]),
      edges: [[0, 2]],
      leaderStates: ['present', 'vacant'],
      monthIndex: 4,
      wars: [{ aggressor: 0, defender: 1, score: 0, declaredMonthIndex: 4, vacantD: 0 }],
    });
    const counting = resolveWarMonth({ state: vacancyCounting, content: WAR_CONTENT, rng: stubRng(0).rng });
    expect(counting.patch.wars).toHaveLength(1);
    expect(counting.patch.wars[0]!.vacantMonthsD).toBe(1);
    const reset = buildScenario({
      memberCounts: [2, 2],
      pops: [1800, 1200, 1800, 1200],
      stocks: fourSettlementStocks([36, 36, 36, 36]),
      edges: [[0, 2]],
      leaderStates: ['present', 'present'],
      monthIndex: 5,
      wars: [{ aggressor: 0, defender: 1, score: 0, declaredMonthIndex: 0, vacantD: 1 }],
    });
    const resetResult = resolveWarMonth({ state: reset, content: WAR_CONTENT, rng: stubRng(0).rng });
    expect(resetResult.patch.wars[0]!.vacantMonthsD).toBe(0);
  });

  it('ends by exhaustion at 24 months but not at 23 months', () => {
    const atBoundary = buildScenario({
      memberCounts: [1, 1],
      pops: [3000, 3000],
      stocks: [
        { food: 30, materials: 10, currency: 72 },
        { food: 30, materials: 10, currency: 72 },
      ],
      edges: [[0, 1]],
      monthIndex: 30,
      wars: [{ aggressor: 0, defender: 1, score: 0, declaredMonthIndex: 7 }],
    });
    const ended = resolveWarMonth({ state: atBoundary, content: WAR_CONTENT, rng: stubRng(0).rng });
    expect(ended.patch.wars).toEqual([]);
    const warEnded = ended.events.find((event) => event.type === 'war_ended')!;
    if (warEnded.type === 'war_ended') {
      expect(warEnded.payload.outcome).toBe('exhaustion');
      expect(warEnded.payload.winnerNationId).toBeNull();
      expect(warEnded.payload.transferredSettlementId).toBeNull();
      expect(warEnded.payload.indemnityCurrency).toBe(0);
      expect(warEnded.payload.truceUntilMonthIndex).toBe(42);
    }
    expect(transferOps(ended)).toEqual([]);
    expect(ended.patch.truces).toEqual([{ nationIdLow: N(0), nationIdHigh: N(1), untilMonthIndex: 42 }]);

    const oneMonthEarlier = buildScenario({
      memberCounts: [1, 1],
      pops: [3000, 3000],
      stocks: [
        { food: 30, materials: 10, currency: 72 },
        { food: 30, materials: 10, currency: 72 },
      ],
      edges: [[0, 1]],
      monthIndex: 30,
      wars: [{ aggressor: 0, defender: 1, score: 0, declaredMonthIndex: 8 }],
    });
    const survives = resolveWarMonth({ state: oneMonthEarlier, content: WAR_CONTENT, rng: stubRng(0).rng });
    expect(survives.patch.wars).toHaveLength(1);
    expect(survives.patch.wars[0]!.score).toBe(1);
  });

  it('prioritizes victory over collapse and exhaustion', () => {
    const state = buildScenario({
      memberCounts: [2, 2],
      pops: [1800, 1200, 1800, 1200],
      stocks: fourSettlementStocks([10, 10, 10, 114]),
      edges: [[0, 2]],
      leaderStates: ['present', 'vacant'],
      monthIndex: 30,
      wars: [{ aggressor: 0, defender: 1, score: 2, declaredMonthIndex: 7, vacantD: 2 }],
    });
    const result = resolveWarMonth({ state, content: WAR_CONTENT, rng: stubRng(0).rng });
    const ended = result.events.find((event) => event.type === 'war_ended')!;
    if (ended.type === 'war_ended') {
      expect(ended.payload.outcome).toBe('victory');
      expect(ended.payload.truceUntilMonthIndex).toBe(54);
    }
    expect(result.patch.wars).toEqual([]);
  });

  it('purges expired truces at month start and caps truces at 16 by evicting the soonest expiry', () => {
    const sneak = buildScenario({
      memberCounts: [1, 1, 1],
      pops: [2000, 2000, 2000],
      stocks: [
        { food: 2, materials: 0, currency: 48 },
        { food: 2, materials: 0, currency: 48 },
        { food: 2, materials: 0, currency: 48 },
      ],
      monthIndex: 10,
      truces: [{ a: 0, b: 1, until: 10 }, { a: 1, b: 2, until: 11 }],
    });
    const purged = resolveWarMonth({ state: sneak, content: WAR_CONTENT, rng: stubRng().rng });
    expect(purged.patch.truces).toEqual([{ nationIdLow: N(1), nationIdHigh: N(2), untilMonthIndex: 11 }]);

    const nationCount = 8;
    const membership = Array.from({ length: nationCount }, () => 1);
    const stocks = Array.from({ length: nationCount }, () => ({ food: 2, materials: 0, currency: 18 }));
    const pairs: TruceSeed[] = [];
    for (let low = 0; low < nationCount && pairs.length < 16; low += 1) {
      for (let high = low + 1; high < nationCount && pairs.length < 16; high += 1) {
        if (low === 6 && high === 7) continue;
        pairs.push({ a: low, b: high, until: 11 + pairs.length });
      }
    }
    expect(pairs).toHaveLength(16);
    const capped = buildScenario({
      memberCounts: membership,
      pops: [750, 750, 750, 750, 750, 750, 750, 750],
      stocks,
      truces: pairs,
      monthIndex: 10,
      wars: [{ aggressor: 6, defender: 7, score: 2, declaredMonthIndex: 10 }],
    });
    const result = resolveWarMonth({ state: capped, content: WAR_CONTENT, rng: stubRng(0).rng });
    expect(result.patch.truces).toHaveLength(16);
    const pairKeys = result.patch.truces.map((truce) => `${truce.nationIdLow}|${truce.nationIdHigh}`);
    expect(pairKeys).toContain(`${N(6)}|${N(7)}`);
    expect(pairKeys).not.toContain(`${N(0)}|${N(1)}`);
    for (const truce of result.patch.truces) {
      expect(truce.untilMonthIndex).toBeGreaterThan(10);
    }
    expect(result.patch.truces.map((truce) => truce.untilMonthIndex)).toEqual(
      [...result.patch.truces.map((truce) => truce.untilMonthIndex)].sort((left, right) => left - right),
    );
  });
});

// ---------------------------------------------------------------------------
// NPC declarations and rng stream discipline
// ---------------------------------------------------------------------------

describe('M6 war rules: NPC declarations', () => {
  function npcTheatre(overrides: Partial<ScenarioOptions> = {}): WarStateProjection {
    return buildScenario({
      memberCounts: [1, 1, 1],
      pops: [2000, 2000, 2000],
      stocks: [
        { food: 30, materials: 10, currency: 48 },
        { food: 30, materials: 10, currency: 48 },
        { food: 30, materials: 10, currency: 48 },
      ],
      legitimacy: [3000, 6000, 6000],
      edges: [[0, 1], [0, 2], [1, 2]],
      monthIndex: 5,
      ...overrides,
    });
  }

  it('draws once per eligible aggressor on m6_war_declare and declares on the smallest target ID', () => {
    const state = npcTheatre();
    const { rng, calls } = stubRng(0, 0);
    const result = resolveWarMonth({ state, content: WAR_CONTENT, rng });
    expect(calls).toEqual([
      { streamName: M6_RNG_STREAMS.warDeclare, maxExclusive: 10000 },
      { streamName: M6_RNG_STREAMS.warCampaign, maxExclusive: 10000 },
    ]);
    expect(result.patch.wars).toHaveLength(1);
    expect(result.patch.wars[0]).toMatchObject({
      warId: W(1), aggressorNationId: N(0), defenderNationId: N(1), declaredMonthIndex: 5,
    });
    expect(result.patch.nextWarSerial).toBe(2);
    const declared = result.events.find((event) => event.type === 'war_declared')!;
    if (declared.type === 'war_declared') {
      expect(declared.payload).toEqual({
        warId: W(1),
        aggressorNationId: N(0),
        defenderNationId: N(1),
        reason: 'legitimacy',
      });
      expect(declared.budgetClass).toBe('war_monthly');
      expect(parseDraft(declared, 5).type).toBe('war_declared');
    }
    const campaign = result.events.find((event) => event.type === 'war_campaign_resolved')!;
    expect(campaign.type).toBe('war_campaign_resolved');
  });

  it('draws once per eligible aggressor and leaves the state unchanged when the gate fails', () => {
    const state = npcTheatre({ legitimacy: [3000, 3000, 3000] });
    const { rng, calls } = stubRng(250, 250, 250);
    const result = resolveWarMonth({ state, content: WAR_CONTENT, rng });
    // Month 5: no nation is at war yet, all three draw once on the legitimacy provocation.
    expect(calls).toEqual([
      { streamName: M6_RNG_STREAMS.warDeclare, maxExclusive: 10000 },
      { streamName: M6_RNG_STREAMS.warDeclare, maxExclusive: 10000 },
      { streamName: M6_RNG_STREAMS.warDeclare, maxExclusive: 10000 },
    ]);
    expect(result.patch.wars).toEqual([]);
    expect(result.events).toEqual([]);
    expect(result.economyOperations).toEqual([]);
  });

  it('does not draw when no provocation or no eligible target exists', () => {
    const calm = npcTheatre({ legitimacy: [6000, 6000, 6000] });
    const calmResult = resolveWarMonth({ state: calm, content: WAR_CONTENT, rng: stubRng().rng });
    expect(calmResult.patch.wars).toEqual([]);
    const blocked = npcTheatre({
      legitimacy: [3000, 3000, 3000],
      truces: [{ a: 0, b: 1, until: 20 }, { a: 0, b: 2, until: 20 }, { a: 1, b: 2, until: 20 }],
    });
    const blockedResult = resolveWarMonth({ state: blocked, content: WAR_CONTENT, rng: stubRng().rng });
    expect(blockedResult.patch.wars).toEqual([]);
    expect(blockedResult.patch.truces).toEqual(blocked.truces);
  });

  it('shares the declaration rules: stock threshold, adjacency and truce checks block NPC declarations', () => {
    const poor = npcTheatre({
      stocks: [
        { food: 15, materials: 10, currency: 48 },
        { food: 30, materials: 10, currency: 48 },
        { food: 30, materials: 10, currency: 48 },
      ],
    });
    // Nation 0 cannot afford the declaration (food 15 < 16); nations 1 and 2 have legitimacy 6000, so no draws.
    const result = resolveWarMonth({ state: poor, content: WAR_CONTENT, rng: stubRng().rng });
    expect(result.patch.wars).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Property tests (design §10 war block)
// ---------------------------------------------------------------------------

describe('M6 war rules: properties', () => {
  interface Blueprint {
    readonly memberCounts: readonly number[];
    readonly popWeights: readonly number[];
    readonly food: readonly number[];
    readonly materials: readonly number[];
    readonly currencyWeights: readonly number[];
    readonly k04: boolean;
    readonly k07: boolean;
    readonly k08: boolean;
    readonly garrisonWeights: readonly number[];
    readonly leaderStates: readonly ('present' | 'vacant' | 'dead')[];
    readonly authorityWeights: readonly number[];
    readonly edgeSeeds: readonly (readonly [number, number])[];
    readonly warScore: number;
    readonly vacantA: number;
    readonly vacantD: number;
    readonly monthIndex: number;
    readonly months: number;
    readonly seedText: string;
  }

  const arbBlueprint: fc.Arbitrary<Blueprint> = fc.record({
    memberCounts: fc.array(fc.integer({ min: 1, max: 2 }), { minLength: 2, maxLength: 4 }),
    popWeights: fc.array(fc.integer({ min: 1, max: 100 }), { minLength: 2, maxLength: 8 }),
    food: fc.array(fc.integer({ min: 0, max: 30 }), { minLength: 2, maxLength: 8 }),
    materials: fc.array(fc.integer({ min: 0, max: 8 }), { minLength: 2, maxLength: 8 }),
    currencyWeights: fc.array(fc.integer({ min: 0, max: 30 }), { minLength: 2, maxLength: 8 }),
    k04: fc.boolean(),
    k07: fc.boolean(),
    k08: fc.boolean(),
    garrisonWeights: fc.array(fc.integer({ min: 0, max: 2 }), { minLength: 2, maxLength: 8 }),
    leaderStates: fc.array(fc.constantFrom('present', 'vacant', 'dead'), { minLength: 2, maxLength: 4 }),
    authorityWeights: fc.array(fc.integer({ min: -1, max: 3 }), { minLength: 2, maxLength: 8 }),
    edgeSeeds: fc.array(fc.tuple(fc.integer({ min: 0, max: 7 }), fc.integer({ min: 0, max: 7 })), { maxLength: 10 }),
    warScore: fc.integer({ min: -2, max: 2 }),
    vacantA: fc.integer({ min: 0, max: 2 }),
    vacantD: fc.integer({ min: 0, max: 2 }),
    monthIndex: fc.integer({ min: 0, max: 400 }),
    months: fc.integer({ min: 1, max: 26 }),
    seedText: fc.string({ minLength: 1, maxLength: 24 }),
  });

  function stateFromBlueprint(blueprint: Blueprint): WarStateProjection {
    const total = blueprint.memberCounts.reduce((left, right) => left + right, 0);
    const pops = popWeightsToPops(total, blueprint.popWeights);
    const currency = currencyWeightsToBalances(total, blueprint.currencyWeights);
    const stocks: StockSeed[] = Array.from({ length: total }, (_, index) => ({
      food: blueprint.food[index % blueprint.food.length] ?? 0,
      materials: blueprint.materials[index % blueprint.materials.length] ?? 0,
      currency: currency[index] ?? 0,
    }));
    const knowledge: CivicsKnowledgeId[] = [
      ...(blueprint.k04 ? [K04] : []),
      ...(blueprint.k07 ? [K07] : []),
      ...(blueprint.k08 ? [K08] : []),
    ];
    const garrisons = Array.from({ length: total }, (_, index) =>
      blueprint.garrisonWeights[index % blueprint.garrisonWeights.length] ?? 0);
    const authorityClans = Array.from({ length: total }, (_, index) => {
      const raw = blueprint.authorityWeights[index % blueprint.authorityWeights.length] ?? -1;
      return raw < 0 ? null : raw % blueprint.memberCounts.length;
    });
    const leaderStates = blueprint.memberCounts.map((_, index) =>
      blueprint.leaderStates[index % blueprint.leaderStates.length] ?? 'present');
    return buildScenario({
      memberCounts: blueprint.memberCounts,
      pops,
      stocks,
      knowledge,
      garrisons,
      authorityClans,
      leaderStates,
      edges: blueprint.edgeSeeds,
      wars: [{
        aggressor: 0,
        defender: 1,
        score: blueprint.warScore,
        vacantA: blueprint.vacantA,
        vacantD: blueprint.vacantD,
      }],
      monthIndex: blueprint.monthIndex,
    });
  }

  it('property P1: currency total stays 144 across arbitrary war sequences', () => {
    const coverage = { campaigns: 0, ends: 0, shortage: 0, victories: 0 };
    fc.assert(
      fc.property(arbBlueprint, (blueprint) => {
        let state = stateFromBlueprint(blueprint);
        expect(sumCurrency(state)).toBe(144);
        const rng = RngStreams.fromSeed(blueprint.seedText, M6_RNG_STREAM_NAMES);
        for (let offset = 0; offset < blueprint.months; offset += 1) {
          state = { ...state, monthIndex: blueprint.monthIndex + offset };
          const result = resolveWarMonth({ state, content: WAR_CONTENT, rng });
          for (const event of result.events) {
            if (event.type === 'war_campaign_resolved') coverage.campaigns += 1;
            if (event.type === 'war_ended') {
              coverage.ends += 1;
              if (event.payload.outcome === 'victory' || event.payload.outcome === 'annexed') coverage.victories += 1;
            }
            if (event.type === 'war_supply_shortage') coverage.shortage += 1;
          }
          state = applyResult(state, result);
          expect(sumCurrency(state)).toBe(144);
          for (const settlement of state.settlements) expect(settlement.population).toBeGreaterThanOrEqual(0);
        }
      }),
      { numRuns: 80 },
    );
    expect(coverage.campaigns).toBeGreaterThan(0);
    expect(coverage.ends).toBeGreaterThan(0);
  });

  it('property P2: population sum + casualtiesTotal stays 6000 with max(1, ...) casualty floors', () => {
    const coverage = { campaigns: 0, victories: 0, defenderWins: 0 };
    const arb = fc.record({
      blueprint: arbBlueprint,
      seedText: fc.string({ minLength: 1, maxLength: 24 }),
    });
    fc.assert(
      fc.property(arb, ({ blueprint, seedText }) => {
        let state = stateFromBlueprint(blueprint);
        expect(sumPopulation(state) + state.casualtiesTotal).toBe(6000);
        const rng = RngStreams.fromSeed(seedText, M6_RNG_STREAM_NAMES);
        for (let offset = 0; offset < Math.min(blueprint.months, 8); offset += 1) {
          const before = { ...state, monthIndex: blueprint.monthIndex + offset };
          const populationsBefore = populationsById(before);
          const popBefore = sumPopulation(before);
          const result = resolveWarMonth({ state: before, content: WAR_CONTENT, rng });
          const warById = new Map<string, { aggressorNationId: string; defenderNationId: string }>();
          for (const war of before.wars) warById.set(war.warId, war);
          for (const event of result.events) {
            if (event.type === 'war_declared') {
              warById.set(event.payload.warId, {
                aggressorNationId: event.payload.aggressorNationId,
                defenderNationId: event.payload.defenderNationId,
              });
            }
          }
          let casualtiesThisMonth = 0;
          for (const event of result.events) {
            if (event.type !== 'war_campaign_resolved') continue;
            coverage.campaigns += 1;
            const war = warById.get(event.payload.warId);
            expect(war).toBeDefined();
            if (war === undefined) continue;
            const aggressor = before.nations.find((nation) => nation.nationId === war.aggressorNationId);
            const defender = before.nations.find((nation) => nation.nationId === war.defenderNationId);
            expect(aggressor).toBeDefined();
            expect(defender).toBeDefined();
            if (aggressor === undefined || defender === undefined) continue;
            const front = expectedFront(defender, populationsBefore);
            expect(event.payload.frontSettlementId).toBe(front);
            const aggressorWon = event.payload.advantageNationId === aggressor.nationId;
            if (!aggressorWon) coverage.defenderWins += 1;
            const winner = aggressorWon ? aggressor : defender;
            const loser = aggressorWon ? defender : aggressor;
            const loserFront = expectedFront(loser, populationsBefore);
            const loserPop = populationsBefore.get(loserFront)!;
            const winnerPop = populationsBefore.get(largestMember(winner, populationsBefore))!;
            const loserCasualties = Math.max(
              BASE_WAR_RULES.casualties.minimum,
              Math.floor((loserPop * BASE_WAR_RULES.casualties.loserBP) / BASE_WAR_RULES.casualties.divisor),
            );
            const winnerCasualties = Math.max(
              BASE_WAR_RULES.casualties.minimum,
              Math.floor((winnerPop * BASE_WAR_RULES.casualties.winnerBP) / BASE_WAR_RULES.casualties.divisor),
            );
            const expectedA = aggressorWon ? winnerCasualties : loserCasualties;
            const expectedD = aggressorWon ? loserCasualties : winnerCasualties;
            expect(event.payload.casualtiesA).toBe(expectedA);
            expect(event.payload.casualtiesD).toBe(expectedD);
            expect(event.payload.casualtiesA).toBeGreaterThanOrEqual(1);
            expect(event.payload.casualtiesD).toBeGreaterThanOrEqual(1);
            expect(event.payload.casualtiesA).toBeLessThanOrEqual(loserPop + winnerPop);
            casualtiesThisMonth += expectedA + expectedD;
            if (event.payload.scoreAfter === 3 || event.payload.scoreAfter === -3) coverage.victories += 1;
          }
          const after = applyResult(before, result);
          expect(after.casualtiesTotal - before.casualtiesTotal).toBe(casualtiesThisMonth);
          expect(sumPopulation(after)).toBe(popBefore - casualtiesThisMonth);
          expect(sumPopulation(after) + after.casualtiesTotal).toBe(6000);
          for (const settlement of after.settlements) expect(settlement.population).toBeGreaterThanOrEqual(0);
          state = after;
        }
      }),
      { numRuns: 80 },
    );
    expect(coverage.campaigns).toBeGreaterThan(0);
    expect(coverage.defenderWins).toBeGreaterThan(0);
  });

  it('property P3: at most one war per nation, distinct active belligerents and |score| <= 3', () => {
    const coverage = { declared: 0, campaigns: 0, ended: 0 };
    const arb = fc.record({
      memberCounts: fc.array(fc.integer({ min: 1, max: 2 }), { minLength: 2, maxLength: 4 }),
      popWeights: fc.array(fc.integer({ min: 1, max: 100 }), { minLength: 2, maxLength: 8 }),
      currencyWeights: fc.array(fc.integer({ min: 0, max: 30 }), { minLength: 2, maxLength: 8 }),
      garrisonWeights: fc.array(fc.integer({ min: 0, max: 1 }), { minLength: 2, maxLength: 8 }),
      k04: fc.boolean(),
      k07: fc.boolean(),
      k08: fc.boolean(),
      monthIndex: fc.integer({ min: 0, max: 200 }),
      months: fc.integer({ min: 1, max: 16 }),
      seedText: fc.string({ minLength: 1, maxLength: 24 }),
    });
    fc.assert(
      fc.property(arb, (blueprint) => {
        const total = blueprint.memberCounts.reduce((left, right) => left + right, 0);
        const pops = popWeightsToPops(total, blueprint.popWeights);
        const currency = currencyWeightsToBalances(total, blueprint.currencyWeights);
        const stocks: StockSeed[] = Array.from({ length: total }, (_, index) => ({
          food: 40 + (index % 3) * 10,
          materials: 12 + (index % 2) * 4,
          currency: currency[index] ?? 0,
        }));
        const edges = Array.from({ length: total }, (_, left) =>
          Array.from({ length: total }, (_, right) => [left, right] as const)).flat();
        let state = buildScenario({
          memberCounts: blueprint.memberCounts,
          pops,
          stocks,
          knowledge: [
            ...(blueprint.k04 ? [K04] : []),
            ...(blueprint.k07 ? [K07] : []),
            ...(blueprint.k08 ? [K08] : []),
          ],
          garrisons: Array.from({ length: total }, (_, index) =>
            blueprint.garrisonWeights[index % blueprint.garrisonWeights.length] ?? 0),
          legitimacy: blueprint.memberCounts.map((_, index) => 500 + ((index * 900) % 3000)),
          edges,
          monthIndex: blueprint.monthIndex,
        });
        const rng = RngStreams.fromSeed(blueprint.seedText, M6_RNG_STREAM_NAMES);
        for (let offset = 0; offset < blueprint.months; offset += 1) {
          state = { ...state, monthIndex: blueprint.monthIndex + offset };
          const result = resolveWarMonth({ state, content: WAR_CONTENT, rng });
          for (const draft of result.events) {
            expect(parseDraft(draft, state.monthIndex).type).toBe(draft.type);
            if (draft.type === 'war_declared') coverage.declared += 1;
            if (draft.type === 'war_campaign_resolved') coverage.campaigns += 1;
            if (draft.type === 'war_ended') coverage.ended += 1;
          }
          const belligerents = new Set<string>();
          const nationIds = new Set(result.patch.nations.map((nation) => nation.nationId));
          expect(result.patch.wars.length).toBeLessThanOrEqual(BASE_WAR_RULES.maxWars);
          for (const war of result.patch.wars) {
            expect(war.aggressorNationId).not.toBe(war.defenderNationId);
            for (const nationId of [war.aggressorNationId, war.defenderNationId]) {
              expect(nationIds.has(nationId)).toBe(true);
              expect(belligerents.has(nationId)).toBe(false);
              belligerents.add(nationId);
            }
            expect(Math.abs(war.score)).toBeLessThanOrEqual(BASE_WAR_RULES.campaign.scoreLimit);
          }
          const pairs = new Set<string>();
          expect(result.patch.truces.length).toBeLessThanOrEqual(BASE_WAR_RULES.maxTruces);
          for (const truce of result.patch.truces) {
            expect(compareStableIds(truce.nationIdLow, truce.nationIdHigh)).toBeLessThan(0);
            const key = `${truce.nationIdLow}|${truce.nationIdHigh}`;
            expect(pairs.has(key)).toBe(false);
            pairs.add(key);
            expect(truce.untilMonthIndex).toBeGreaterThan(state.monthIndex);
          }
          state = applyResult(state, result);
        }
      }),
      { numRuns: 70 },
    );
    expect(coverage.declared).toBeGreaterThan(0);
    expect(coverage.campaigns).toBeGreaterThan(0);
    expect(coverage.ended).toBeGreaterThan(0);
  });

  it('property P4: an active truce blocks redeclaration and expiry clears it; white peace ends the war', () => {
    const arb = fc.record({
      monthIndex: fc.integer({ min: 5, max: 200 }),
      mode: fc.constantFrom<'white_peace' | 'victory'>('white_peace', 'victory'),
      defenderMembers: fc.integer({ min: 2, max: 3 }),
      aggressorMembers: fc.integer({ min: 1, max: 2 }),
      popWeights: fc.array(fc.integer({ min: 1, max: 100 }), { minLength: 2, maxLength: 5 }),
      currencyWeights: fc.array(fc.integer({ min: 0, max: 30 }), { minLength: 2, maxLength: 5 }),
      score: fc.integer({ min: -2, max: 2 }),
    });
    fc.assert(
      fc.property(arb, (input) => {
        const memberCounts = [input.aggressorMembers, input.defenderMembers];
        const total = input.aggressorMembers + input.defenderMembers;
        const pops = popWeightsToPops(total, input.popWeights);
        const currency = currencyWeightsToBalances(total, input.currencyWeights);
        const stocks = Array.from({ length: total }, (_, index) => ({
          food: 40, materials: 15, currency: currency[index] ?? 0,
        }));
        const edges = Array.from({ length: total }, (_, left) =>
          Array.from({ length: total }, (_, right) => [left, right] as const)).flat();
        const state = buildScenario({
          memberCounts,
          pops,
          stocks,
          edges,
          monthIndex: input.monthIndex,
          wars: [{
            aggressor: 0,
            defender: 1,
            score: input.mode === 'victory' ? 2 : input.score,
            declaredMonthIndex: input.mode === 'white_peace' ? input.monthIndex - 5 : input.monthIndex,
          }],
        });
        let result: WarResult;
        let until: number;
        if (input.mode === 'white_peace') {
          const outcome = proposePeace({ state, content: WAR_CONTENT, actingCharacterId: CHAR(0), warId: W(1) });
          expect(outcome.ok).toBe(true);
          if (!outcome.ok) return;
          result = outcome.result;
          until = input.monthIndex + 12;
          const ended = result.events.find((event) => event.type === 'war_ended');
          expect(ended?.type).toBe('war_ended');
          if (ended?.type === 'war_ended') {
            expect(ended.payload.outcome).toBe('white_peace');
            expect(ended.payload.winnerNationId).toBeNull();
            expect(ended.payload.transferredSettlementId).toBeNull();
            expect(ended.payload.indemnityCurrency).toBe(0);
            expect(ended.payload.truceUntilMonthIndex).toBe(until);
          }
        } else {
          result = resolveWarMonth({ state, content: WAR_CONTENT, rng: stubRng(0).rng });
          until = input.monthIndex + 24;
          const ended = result.events.find((event) => event.type === 'war_ended');
          expect(ended?.type).toBe('war_ended');
          if (ended?.type === 'war_ended') {
            expect(ended.payload.outcome).toBe('victory');
            expect(ended.payload.truceUntilMonthIndex).toBe(until);
          }
          expect(result.patch.wars).toEqual([]);
        }
        expect(result.patch.truces.some((truce) =>
          truce.nationIdLow === N(0) && truce.nationIdHigh === N(1) && truce.untilMonthIndex === until)).toBe(true);

        const after = applyResult(state, result);
        const blocked = declareWar({
          state: { ...after, monthIndex: until - 1 },
          content: WAR_CONTENT,
          actingCharacterId: CHAR(0),
          targetNationId: N(1),
        });
        expectReject(blocked, 'WAR_TRUCE_ACTIVE');
        const reverseBlocked = declareWar({
          state: { ...after, monthIndex: until - 1 },
          content: WAR_CONTENT,
          actingCharacterId: CHAR(1),
          targetNationId: N(0),
        });
        expectReject(reverseBlocked, 'WAR_TRUCE_ACTIVE');

        const calmAfter: WarStateProjection = {
          ...after,
          monthIndex: until,
          nations: after.nations.map((nation) => ({ ...nation, legitimacyBP: 6000 })),
        };
        const purged = resolveWarMonth({
          state: calmAfter,
          content: WAR_CONTENT,
          rng: stubRng(9999).rng,
        });
        // Expiry purge removes the pair without waiting for a further month.
        const stateAfterPurge: WarStateProjection = {
          ...calmAfter,
          wars: purged.patch.wars,
          truces: purged.patch.truces,
          nextWarSerial: purged.patch.nextWarSerial,
        };
        expect(purged.patch.truces.some((truce) =>
          truce.nationIdLow === N(0) && truce.nationIdHigh === N(1))).toBe(false);
        const reDeclared = declareWar({
          state: stateAfterPurge,
          content: WAR_CONTENT,
          actingCharacterId: CHAR(0),
          targetNationId: N(1),
        });
        expect(reDeclared.ok).toBe(true);
      }),
      { numRuns: 60 },
    );
  });

  it('property P5: every war terminates within 24 months and writes a truce', () => {
    const coverage = { ended: 0, campaigns: 0 };
    const arb = fc.record({
      memberCounts: fc.array(fc.integer({ min: 1, max: 2 }), { minLength: 2, maxLength: 2 }),
      popWeights: fc.array(fc.integer({ min: 1, max: 100 }), { minLength: 2, maxLength: 4 }),
      food: fc.array(fc.integer({ min: 0, max: 30 }), { minLength: 2, maxLength: 4 }),
      materials: fc.array(fc.integer({ min: 0, max: 8 }), { minLength: 2, maxLength: 4 }),
      currencyWeights: fc.array(fc.integer({ min: 0, max: 30 }), { minLength: 2, maxLength: 4 }),
      leaderStates: fc.array(fc.constantFrom('present', 'vacant', 'dead'), { minLength: 2, maxLength: 2 }),
      k04: fc.boolean(),
      k07: fc.boolean(),
      k08: fc.boolean(),
      garrisonWeights: fc.array(fc.integer({ min: 0, max: 2 }), { minLength: 2, maxLength: 4 }),
      score: fc.integer({ min: -2, max: 2 }),
      monthIndex: fc.integer({ min: 0, max: 300 }),
      seedText: fc.string({ minLength: 1, maxLength: 24 }),
    });
    fc.assert(
      fc.property(arb, (input) => {
        const total = input.memberCounts.reduce((left, right) => left + right, 0);
        const pops = popWeightsToPops(total, input.popWeights);
        const currency = currencyWeightsToBalances(total, input.currencyWeights);
        const stocks = Array.from({ length: total }, (_, index) => ({
          food: input.food[index % input.food.length] ?? 0,
          materials: input.materials[index % input.materials.length] ?? 0,
          currency: currency[index] ?? 0,
        }));
        let state = buildScenario({
          memberCounts: input.memberCounts,
          pops,
          stocks,
          knowledge: [
            ...(input.k04 ? [K04] : []),
            ...(input.k07 ? [K07] : []),
            ...(input.k08 ? [K08] : []),
          ],
          garrisons: Array.from({ length: total }, (_, index) =>
            input.garrisonWeights[index % input.garrisonWeights.length] ?? 0),
          edges: [[0, 1]],
          leaderStates: input.leaderStates,
          monthIndex: input.monthIndex,
          wars: [{ aggressor: 0, defender: 1, score: input.score, declaredMonthIndex: input.monthIndex }],
        });
        const rng = RngStreams.fromSeed(input.seedText, M6_RNG_STREAM_NAMES);
        let endMonth: number | null = null;
        let endResult: WarResult | null = null;
        for (let step = 0; step < 24; step += 1) {
          state = { ...state, monthIndex: input.monthIndex + step };
          const result = resolveWarMonth({ state, content: WAR_CONTENT, rng });
          for (const event of result.events) {
            if (event.type === 'war_campaign_resolved') coverage.campaigns += 1;
          }
          state = applyResult(state, result);
          if (!state.wars.some((war) => war.warId === W(1))) {
            endMonth = input.monthIndex + step;
            endResult = result;
            break;
          }
          for (const war of state.wars) {
            expect(Math.abs(war.score)).toBeLessThanOrEqual(BASE_WAR_RULES.campaign.scoreLimit);
          }
        }
        expect(endMonth).not.toBeNull();
        expect(endResult).not.toBeNull();
        if (endMonth === null || endResult === null) return;
        expect(endMonth - input.monthIndex + 1).toBeLessThanOrEqual(BASE_WAR_RULES.campaign.exhaustionMonths);
        coverage.ended += 1;
        const ended = endResult.events.find((event) => event.type === 'war_ended');
        expect(ended?.type).toBe('war_ended');
        if (ended?.type !== 'war_ended') return;
        const { outcome, winnerNationId, transferredSettlementId, indemnityCurrency, truceUntilMonthIndex } = ended.payload;
        const victoryLike = outcome === 'victory' || outcome === 'annexed';
        expect(truceUntilMonthIndex).toBe(endMonth + (victoryLike
          ? BASE_WAR_RULES.peace.truceMonthsVictory
          : BASE_WAR_RULES.peace.truceMonthsOther));
        if (outcome === 'victory') {
          expect(winnerNationId).not.toBeNull();
          expect(transferredSettlementId).not.toBeNull();
        } else if (outcome === 'annexed') {
          expect(winnerNationId).not.toBeNull();
          expect(transferredSettlementId).toBeNull();
        } else {
          expect(winnerNationId).toBeNull();
          expect(transferredSettlementId).toBeNull();
          expect(indemnityCurrency).toBe(0);
        }
        expect(endResult.patch.truces.some((truce) =>
          truce.nationIdLow === N(0) && truce.nationIdHigh === N(1)
          && truce.untilMonthIndex === truceUntilMonthIndex)).toBe(true);
        expect(endResult.patch.truces.every((truce) => truce.untilMonthIndex > endMonth)).toBe(true);
      }),
      { numRuns: 80 },
    );
    expect(coverage.ended).toBeGreaterThan(0);
    expect(coverage.campaigns).toBeGreaterThan(0);
  });

  it("property P6: attack win probability is monotonic in strength with A,D' >= 1 bounds", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1_000_000 }),
        fc.integer({ min: 1, max: 1_000_000 }),
        fc.integer({ min: 1, max: 1_000_000 }),
        (a, d, delta) => {
          const lower = computeAttackWinProbabilityBP(a, d, 10000);
          const higher = computeAttackWinProbabilityBP(a + delta, d, 10000);
          expect(higher).toBeGreaterThanOrEqual(lower);
          expect(lower).toBe(Math.floor((10000 * a) / (a + d)));
          expect(lower).toBeGreaterThanOrEqual(0);
          expect(lower).toBeLessThanOrEqual(10000);
          expect(computeAttackWinProbabilityBP(a, a, 10000)).toBe(5000);
        },
      ),
      { numRuns: 120 },
    );
    // Same roll: a stronger attacker can never lose when a weaker attacker wins.
    fc.assert(
      fc.property(
        fc.integer({ min: 200, max: 3000 }),
        fc.integer({ min: 1, max: 2000 }),
        fc.integer({ min: 200, max: 3000 }),
        fc.integer({ min: 0, max: 9999 }),
        (lowSum, delta, defenderSum, roll) => {
          const runCampaign = (aggressorSum: number) => {
            const pops = partitionTotal(aggressorSum + defenderSum, [aggressorSum, defenderSum]);
            const state = buildScenario({
              memberCounts: [1, 1],
              pops,
              stocks: [
                { food: 30, materials: 10, currency: 72 },
                { food: 30, materials: 10, currency: 72 },
              ],
              edges: [[0, 1]],
              monthIndex: 0,
              wars: [{ aggressor: 0, defender: 1, score: 0 }],
            });
            const aggressor = state.nations[0]!;
            const defender = state.nations[1]!;
            const strengthA = computeWarStrength({
              nation: aggressor,
              settlements: state.settlements,
              institutions: [],
              knowledge: state.knowledge,
              shortage: false,
              defender: false,
              rules: BASE_WAR_RULES.strength,
            });
            const strengthD = computeWarStrength({
              nation: defender,
              settlements: state.settlements,
              institutions: [],
              knowledge: state.knowledge,
              shortage: false,
              defender: true,
              rules: BASE_WAR_RULES.strength,
            });
            const result = resolveWarMonth({ state, content: WAR_CONTENT, rng: stubRng(roll).rng });
            const campaign = result.events.find((event) => event.type === 'war_campaign_resolved');
            expect(campaign?.type).toBe('war_campaign_resolved');
            if (campaign?.type !== 'war_campaign_resolved') throw new Error('missing campaign');
            expect(campaign.payload.strengthA).toBe(strengthA);
            expect(campaign.payload.strengthD).toBe(strengthD);
            const probability = computeAttackWinProbabilityBP(strengthA, strengthD, 10000);
            expect(campaign.payload.advantageNationId).toBe(roll < probability ? aggressor.nationId : defender.nationId);
            if (probability === 0) expect(roll < probability).toBe(false);
            return { strengthA, strengthD, aggressorWon: campaign.payload.advantageNationId === aggressor.nationId };
          };
          const low = runCampaign(lowSum);
          const high = runCampaign(lowSum + delta);
          expect(high.strengthA).toBeGreaterThanOrEqual(low.strengthA);
          if (low.aggressorWon) expect(high.aggressorWon).toBe(true);
        },
      ),
      { numRuns: 60 },
    );
  });

  it('property P7: victory transfers or annexes with min(6, currency) indemnity; collapse/exhaustion never transfer', () => {
    const victoryArb = fc.record({
      loserMembers: fc.integer({ min: 1, max: 3 }),
      winnerMembers: fc.integer({ min: 1, max: 3 }),
      popWeights: fc.array(fc.integer({ min: 1, max: 100 }), { minLength: 2, maxLength: 6 }),
      loserCapitalCurrency: fc.integer({ min: 0, max: 20 }),
      currencyWeights: fc.array(fc.integer({ min: 0, max: 30 }), { minLength: 2, maxLength: 6 }),
      aggressorWins: fc.boolean(),
      monthIndex: fc.integer({ min: 0, max: 300 }),
    });
    fc.assert(
      fc.property(victoryArb, (input) => {
        // Aggressor is the winner when aggressorWins, otherwise the defender wins.
        const aggressorMembers = input.aggressorWins ? input.winnerMembers : input.loserMembers;
        const defenderMembers = input.aggressorWins ? input.loserMembers : input.winnerMembers;
        const memberCounts = [aggressorMembers, defenderMembers];
        const total = aggressorMembers + defenderMembers;
        const pops = popWeightsToPops(total, input.popWeights);
        const currency = currencyWeightsToBalances(total, input.currencyWeights);
        const loserCapitalIndex = input.aggressorWins ? aggressorMembers : 0;
        const loserCurrencyBefore = input.loserCapitalCurrency;
        // Re-partition currency so the loser capital carries the generated balance and the total stays 144.
        const rest = total - 1;
        const remainder = 144 - loserCurrencyBefore;
        const restWeights = Array.from({ length: rest }, (_, index) => (currency[index % currency.length] ?? 0) + 1);
        const restBalances = rest === 0 ? [] : partitionTotal(remainder, restWeights);
        const balances: number[] = [];
        for (let index = 0; index < total; index += 1) {
          balances.push(index === loserCapitalIndex ? loserCurrencyBefore : (restBalances.shift() ?? 0));
        }
        const stocks: StockSeed[] = balances.map((balance) => ({ food: 40, materials: 15, currency: balance }));
        const edges = Array.from({ length: total }, (_, left) =>
          Array.from({ length: total }, (_, right) => [left, right] as const)).flat();
        const state = buildScenario({
          memberCounts,
          pops,
          stocks,
          edges,
          monthIndex: input.monthIndex,
          wars: [{
            aggressor: 0,
            defender: 1,
            score: input.aggressorWins ? 2 : -2,
            declaredMonthIndex: input.monthIndex,
          }],
        });
        const result = resolveWarMonth({
          state,
          content: WAR_CONTENT,
          rng: stubRng(input.aggressorWins ? 0 : 9999).rng,
        });
        expect(result.patch.wars).toEqual([]);
        const ended = result.events.find((event) => event.type === 'war_ended');
        expect(ended?.type).toBe('war_ended');
        if (ended?.type !== 'war_ended') return;
        const winnerIndex = input.aggressorWins ? 0 : 1;
        const loserIndex = input.aggressorWins ? 1 : 0;
        const winnerNation = state.nations[winnerIndex]!;
        const loserNation = state.nations[loserIndex]!;
        const expectedIndemnity = Math.min(BASE_WAR_RULES.peace.indemnityMaxCurrency, loserCurrencyBefore);
        const annex = loserNation.memberSettlementIds.length === 1;
        expect(ended.payload.winnerNationId).toBe(winnerNation.nationId);
        expect(ended.payload.indemnityCurrency).toBe(expectedIndemnity);
        expect(ended.payload.outcome).toBe(annex ? 'annexed' : 'victory');
        expect(ended.payload.truceUntilMonthIndex).toBe(input.monthIndex + 24);
        const loserFront = expectedFront(loserNation, populationsById(state));
        if (annex) {
          expect(ended.payload.transferredSettlementId).toBeNull();
          expect(result.patch.nations.some((nation) => nation.nationId === loserNation.nationId)).toBe(false);
          expect(result.events.some((event) => event.type === 'nation_dissolved'
            && event.payload.reason === 'annexed')).toBe(true);
        } else {
          expect(ended.payload.transferredSettlementId).toBe(loserFront);
          expect(result.patch.nations.some((nation) => nation.nationId === loserNation.nationId)).toBe(true);
          expect(result.events.some((event) => event.type === 'nation_dissolved')).toBe(false);
        }
        const moved = result.events.filter((event) => event.type === 'settlement_nation_changed');
        expect(moved).toHaveLength(1);
        if (moved[0]?.type === 'settlement_nation_changed') {
          expect(moved[0].payload).toEqual({
            settlementId: loserFront,
            fromNationId: loserNation.nationId,
            toNationId: winnerNation.nationId,
            reason: 'conquest',
          });
        }
        const winnerAfter = result.patch.nations.find((nation) => nation.nationId === winnerNation.nationId)!;
        expect(winnerAfter.memberSettlementIds).toContain(loserFront);
        expect(winnerAfter.capitalSettlementId).toBe(winnerNation.capitalSettlementId);
        const transfers = transferOps(result);
        if (expectedIndemnity > 0) {
          expect(transfers).toHaveLength(1);
          expect(transfers[0]).toEqual({
            kind: 'transfer_resources',
            sourceAccountId: accountOf(loserNation.capitalSettlementId, WAR_RESOURCE_IDS.currency),
            destinationAccountId: accountOf(winnerNation.capitalSettlementId, WAR_RESOURCE_IDS.currency),
            resourceId: WAR_RESOURCE_IDS.currency,
            quantity: expectedIndemnity,
            commandExecutionId: null,
          });
        } else {
          expect(transfers).toEqual([]);
        }
        const truce = result.patch.truces.find((entry) =>
          entry.nationIdLow === N(0) && entry.nationIdHigh === N(1));
        expect(truce?.untilMonthIndex).toBe(input.monthIndex + 24);
        const after = applyResult(state, result);
        expect(sumCurrency(after)).toBe(144);
        expect(sumPopulation(after) + after.casualtiesTotal).toBe(6000);
      }),
      { numRuns: 70 },
    );

    const terminalArb = fc.record({
      mode: fc.constantFrom<'collapse' | 'exhaustion'>('collapse', 'exhaustion'),
      vacantSide: fc.constantFrom<'A' | 'D'>('A', 'D'),
      popWeights: fc.array(fc.integer({ min: 1, max: 100 }), { minLength: 2, maxLength: 6 }),
      currencyWeights: fc.array(fc.integer({ min: 0, max: 30 }), { minLength: 2, maxLength: 6 }),
      roll: fc.integer({ min: 0, max: 9999 }),
      declaredOffset: fc.integer({ min: 1, max: 100 }),
    });
    const coverage = { collapse: 0, exhaustion: 0 };
    fc.assert(
      fc.property(terminalArb, (input) => {
        const memberCounts = [2, 2];
        const total = 4;
        const pops = popWeightsToPops(total, input.popWeights);
        const currency = currencyWeightsToBalances(total, input.currencyWeights);
        const stocks = Array.from({ length: total }, (_, index) => ({
          food: 40, materials: 15, currency: currency[index] ?? 0,
        }));
        const monthIndex = input.declaredOffset + 40;
        const state = buildScenario({
          memberCounts,
          pops,
          stocks,
          edges: [[0, 2]],
          leaderStates: input.mode === 'collapse'
            ? (input.vacantSide === 'A' ? ['vacant', 'present'] : ['present', 'vacant'])
            : ['present', 'present'],
          monthIndex,
          wars: [{
            aggressor: 0,
            defender: 1,
            score: 0,
            declaredMonthIndex: input.mode === 'exhaustion' ? monthIndex - 23 : monthIndex,
            vacantA: input.mode === 'collapse' && input.vacantSide === 'A' ? 2 : 0,
            vacantD: input.mode === 'collapse' && input.vacantSide === 'D' ? 2 : 0,
          }],
        });
        const result = resolveWarMonth({ state, content: WAR_CONTENT, rng: stubRng(input.roll).rng });
        expect(result.patch.wars).toEqual([]);
        expect(transferOps(result)).toEqual([]);
        expect(result.events.some((event) => event.type === 'settlement_nation_changed')).toBe(false);
        expect(result.events.some((event) => event.type === 'nation_dissolved')).toBe(false);
        const ended = result.events.find((event) => event.type === 'war_ended');
        expect(ended?.type).toBe('war_ended');
        if (ended?.type !== 'war_ended') return;
        expect(ended.payload.outcome).toBe(input.mode);
        expect(ended.payload.winnerNationId).toBeNull();
        expect(ended.payload.transferredSettlementId).toBeNull();
        expect(ended.payload.indemnityCurrency).toBe(0);
        expect(ended.payload.truceUntilMonthIndex).toBe(monthIndex + 12);
        expect(result.patch.nations.map((nation) => nation.memberSettlementIds)).toEqual(
          state.nations.map((nation) => nation.memberSettlementIds),
        );
        expect(result.patch.truces.some((truce) =>
          truce.nationIdLow === N(0) && truce.nationIdHigh === N(1) && truce.untilMonthIndex === monthIndex + 12)).toBe(true);
        coverage[input.mode] += 1;
      }),
      { numRuns: 60 },
    );
    expect(coverage.collapse).toBeGreaterThan(0);
    expect(coverage.exhaustion).toBeGreaterThan(0);
  });

  it('property P8: supply shortage pays nothing, halves strength, subtracts 200 legitimacy and k-07 food is 3', () => {
    const coverage = { shortageEvents: 0, paidSides: 0, k07Paid: 0 };
    const arb = fc.record({
      popWeights: fc.array(fc.integer({ min: 1, max: 100 }), { minLength: 2, maxLength: 4 }),
      currencyWeights: fc.array(fc.integer({ min: 0, max: 30 }), { minLength: 2, maxLength: 4 }),
      k07: fc.boolean(),
      k04: fc.boolean(),
      k08: fc.boolean(),
      garrisonWeights: fc.array(fc.integer({ min: 0, max: 2 }), { minLength: 2, maxLength: 4 }),
      foodA: fc.integer({ min: 0, max: 12 }),
      materialsA: fc.integer({ min: 0, max: 4 }),
      foodD: fc.integer({ min: 0, max: 12 }),
      materialsD: fc.integer({ min: 0, max: 4 }),
      legitimacyA: fc.integer({ min: 0, max: 10000 }),
      legitimacyD: fc.integer({ min: 0, max: 10000 }),
      roll: fc.integer({ min: 0, max: 9999 }),
    });
    fc.assert(
      fc.property(arb, (input) => {
        const total = 4;
        const pops = popWeightsToPops(total, input.popWeights);
        const currency = currencyWeightsToBalances(total, input.currencyWeights);
        const stocks: StockSeed[] = [
          { food: input.foodA, materials: input.materialsA, currency: currency[0] ?? 0 },
          { food: input.foodA, materials: input.materialsA, currency: currency[1] ?? 0 },
          { food: input.foodD, materials: input.materialsD, currency: currency[2] ?? 0 },
          { food: input.foodD, materials: input.materialsD, currency: currency[3] ?? 0 },
        ];
        const knowledge: CivicsKnowledgeId[] = [
          ...(input.k07 ? [K07] : []),
          ...(input.k04 ? [K04] : []),
          ...(input.k08 ? [K08] : []),
        ];
        const garrisons = Array.from({ length: total }, (_, index) =>
          input.garrisonWeights[index % input.garrisonWeights.length] ?? 0);
        const state = buildScenario({
          memberCounts: [2, 2],
          pops,
          stocks,
          knowledge,
          garrisons,
          edges: [[0, 2]],
          legitimacy: [input.legitimacyA, input.legitimacyD],
          monthIndex: 0,
          wars: [{ aggressor: 0, defender: 1, score: 0 }],
        });
        const rules = WAR_CONTENT.rules();
        const cost = supplyCost(state.knowledge, rules);
        const aggressor = state.nations[0]!;
        const defender = state.nations[1]!;
        const shortA = balanceOf(state, aggressor.capitalSettlementId, WAR_RESOURCE_IDS.food) < cost.food
          || balanceOf(state, aggressor.capitalSettlementId, WAR_RESOURCE_IDS.materials) < cost.mats;
        const shortD = balanceOf(state, defender.capitalSettlementId, WAR_RESOURCE_IDS.food) < cost.food
          || balanceOf(state, defender.capitalSettlementId, WAR_RESOURCE_IDS.materials) < cost.mats;
        const foodShortA = balanceOf(state, aggressor.capitalSettlementId, WAR_RESOURCE_IDS.food) < cost.food;
        const matsShortA = balanceOf(state, aggressor.capitalSettlementId, WAR_RESOURCE_IDS.materials) < cost.mats;
        const foodShortD = balanceOf(state, defender.capitalSettlementId, WAR_RESOURCE_IDS.food) < cost.food;
        const matsShortD = balanceOf(state, defender.capitalSettlementId, WAR_RESOURCE_IDS.materials) < cost.mats;
        const result = resolveWarMonth({ state, content: WAR_CONTENT, rng: stubRng(input.roll).rng });

        const shortageEvents = result.events.filter((event) => event.type === 'war_supply_shortage');
        const shortened = result.events.filter((event): event is Extract<WarEventDraft, { type: 'war_supply_shortage' }> =>
          event.type === 'war_supply_shortage');
        coverage.shortageEvents += shortened.length;
        for (const [nation, short, foodShort, matsShort] of [
          [aggressor, shortA, foodShortA, matsShortA],
          [defender, shortD, foodShortD, matsShortD],
        ] as const) {
          const event = shortened.find((entry) => entry.payload.nationId === nation.nationId);
          const ops = consumptionOps(result).filter((operation) => operation.settlementId === nation.capitalSettlementId);
          if (short) {
            expect(event?.payload).toEqual({
              warId: W(1), nationId: nation.nationId, foodShort, materialsShort: matsShort,
            });
            expect(ops).toEqual([]);
            expect(event?.payload.foodShort || event?.payload.materialsShort).toBe(true);
          } else {
            expect(event).toBeUndefined();
            expect(ops).toEqual([
              { kind: 'consumption', settlementId: nation.capitalSettlementId, resourceId: WAR_RESOURCE_IDS.food, amount: cost.food },
              { kind: 'consumption', settlementId: nation.capitalSettlementId, resourceId: WAR_RESOURCE_IDS.materials, amount: cost.mats },
            ]);
            coverage.paidSides += 1;
            if (input.k07) {
              expect(cost.food).toBe(3);
              expect(ops[0]!.amount).toBe(3);
              coverage.k07Paid += 1;
            }
          }
        }
        expect(shortageEvents.length).toBe(Number(shortA) + Number(shortD));
        const campaign = result.events.find((event) => event.type === 'war_campaign_resolved');
        expect(campaign?.type).toBe('war_campaign_resolved');
        if (campaign?.type !== 'war_campaign_resolved') return;
        const expectedA = computeWarStrength({
          nation: aggressor,
          settlements: state.settlements,
          institutions: state.institutions,
          knowledge: state.knowledge,
          shortage: shortA,
          defender: false,
          rules: rules.strength,
        });
        const expectedD = computeWarStrength({
          nation: defender,
          settlements: state.settlements,
          institutions: state.institutions,
          knowledge: state.knowledge,
          shortage: shortD,
          defender: true,
          rules: rules.strength,
        });
        expect(campaign.payload.strengthA).toBe(expectedA);
        expect(campaign.payload.strengthD).toBe(expectedD);
        const populationsBefore = populationsById(state);
        const baseStrength = (target: CivicsNation): number => computeWarStrength({
          nation: target,
          settlements: state.settlements,
          institutions: state.institutions,
          knowledge: state.knowledge,
          shortage: false,
          defender: false,
          rules: rules.strength,
        });
        const defenderMultiplierBP = 10000 + rules.strength.defenseBaseBP
          + (input.k08 ? rules.strength.defenseFortificationBonusBP : 0);
        const halved = (base: number, defender: boolean): number => {
          const shortStrength = Math.floor(base / rules.strength.shortageDivisor);
          const defended = defender ? Math.floor((shortStrength * defenderMultiplierBP) / 10000) : shortStrength;
          return Math.max(rules.strength.minimum, defended);
        };
        expect(expectedA).toBe(shortA
          ? halved(baseStrength(aggressor), false)
          : computeWarStrength({
            nation: aggressor,
            settlements: state.settlements,
            institutions: state.institutions,
            knowledge: state.knowledge,
            shortage: false,
            defender: false,
            rules: rules.strength,
          }));
        expect(expectedD).toBe(shortD
          ? halved(baseStrength(defender), true)
          : computeWarStrength({
            nation: defender,
            settlements: state.settlements,
            institutions: state.institutions,
            knowledge: state.knowledge,
            shortage: false,
            defender: true,
            rules: rules.strength,
          }));
        expect(populationsBefore.size).toBe(state.settlements.length);
        const campaignWinner = campaign.payload.advantageNationId;
        const aggressorWon = campaignWinner === aggressor.nationId;
        const expectedLegitA = clampLegitimacy(
          aggressor.legitimacyBP
          + (shortA ? rules.legitimacy.supplyShortageMonthly : 0)
          + (aggressorWon ? rules.legitimacy.warWinnerMonthly : rules.legitimacy.campaignLoserMonthly),
          rules,
        );
        const expectedLegitD = clampLegitimacy(
          defender.legitimacyBP
          + (shortD ? rules.legitimacy.supplyShortageMonthly : 0)
          + (aggressorWon ? rules.legitimacy.campaignLoserMonthly : rules.legitimacy.warWinnerMonthly),
          rules,
        );
        expect(result.patch.nations.find((nation) => nation.nationId === aggressor.nationId)!.legitimacyBP).toBe(expectedLegitA);
        expect(result.patch.nations.find((nation) => nation.nationId === defender.nationId)!.legitimacyBP).toBe(expectedLegitD);
        const after = applyResult(state, result);
        expect(sumCurrency(after)).toBe(144);
        expect(sumPopulation(after) + after.casualtiesTotal).toBe(6000);
      }),
      { numRuns: 100 },
    );
    expect(coverage.shortageEvents).toBeGreaterThan(0);
    expect(coverage.paidSides).toBeGreaterThan(0);
    expect(coverage.k07Paid).toBeGreaterThan(0);
  });
});
