import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { compareStableIds, deriveStableId, formatSequenceId } from '../../../src/simulation/core/ids';
import { M5_PROVINCE_IDS } from '../../../src/simulation/core/m5Types';
import {
  M6_ADULT_AGE_MONTHS,
  M6_FOUNDING_COST_CURRENCY,
  M6_FOUNDING_COST_FOOD,
  M6_FOUNDING_MIGRANTS,
  M6_FOUNDING_PARENT_MIN_POPULATION,
  M6_FOUNDING_PARENT_MIN_POPULATION_AFTER,
  M6_FROZEN_SETTLEMENT_PROVINCE_BY_ID,
  M6_INITIAL_TOTAL_POPULATION,
  M6_MAX_SETTLEMENTS,
  M6_MAX_SETTLEMENTS_PER_PROVINCE,
  M6_MAX_VILLAGES,
  M6_MAX_VILLAGE_FOUNDINGS_PER_MONTH,
  M6_NPC_FOUNDING_BP,
  M6_PARENT_FOUNDING_COOLDOWN_MONTHS,
  M6_RESOURCE_IDS,
  M6_TOTAL_CURRENCY,
  M6_VILLAGE_RATES,
} from '../../../src/simulation/core/m6Types';
import {
  M6_CONTENT_RULES,
  M6_NPC_FOUNDING_PARENT_MIN_CURRENCY,
  M6_NPC_FOUNDING_PARENT_MIN_FOOD,
  M6_NPC_FOUNDING_PARENT_MIN_POPULATION,
} from '../../../src/simulation/core/m6Content';
import {
  CIVICS_VILLAGE_MUTUALLY_EXCLUSIVE_GROUP_ID,
  civicsVillageOfficeId,
  civicsVillageSettlementId,
  type CivicsParentCooldown,
  type CivicsVillage,
} from '../../../src/simulation/civics/types';
import { M6_RNG_STREAMS } from '../../../src/simulation/civics/streams';
import {
  planNpcVillageFounding,
  planPlayerVillageFounding,
  villageOfficePermissions,
  type PlayerVillageFoundingInput,
  type VillageAccount,
  type VillageCharacter,
  type VillageClanMembership,
  type VillageDelegation,
  type VillageFoundingContext,
  type VillageFoundingResult,
  type VillageFoundingRng,
  type VillageFoundingRules,
  type VillageFoundingSuccess,
  type VillageNation,
  type VillageOffice,
  type VillageSettlementRecord,
} from '../../../src/simulation/civics/villages';

const S1 = 'shinobi-m3:settlement-s1';
const S2 = 'shinobi-m3:settlement-s2';
const S3 = 'shinobi-m3:settlement-s3';
const S4 = 'shinobi-m3:settlement-s4';
const S5 = 'shinobi-m3:settlement-s5';
const S6 = 'shinobi-m3:settlement-s6';
const FROZEN_IDS = [S1, S2, S3, S4, S5, S6] as const;
const HOLDER_IDS = [1, 2, 3, 4, 5, 6].map((index) => `shinobi-m3:character-holder-s${index}`);
const PROVINCES = [...M5_PROVINCE_IDS] as readonly string[];
const HIDDEN_LEAF = PROVINCES[0]!;
const RIVER_CROSSING = PROVINCES[1]!;
const TRAINING_GROUND = PROVINCES[2]!;
const P4 = PROVINCES[3]!;
const P5 = PROVINCES[4]!;
const P6 = PROVINCES[5]!;
const P7 = PROVINCES[6]!;
const P8 = PROVINCES[7]!;
const FROZEN_PROVINCE: Readonly<Record<string, string>> = M6_FROZEN_SETTLEMENT_PROVINCE_BY_ID;
const RESOURCE_FOOD = M6_RESOURCE_IDS[0]!;
const RESOURCE_MATERIALS = M6_RESOURCE_IDS[1]!;
const RESOURCE_CURRENCY = M6_RESOURCE_IDS[2]!;
const CANDIDATE_IDS = PROVINCES.map((_, index) => `shinobi-m5:character-${String(index + 1).padStart(2, '0')}`);
const S1_ADJACENT = [RIVER_CROSSING, TRAINING_GROUND, P4] as const;

const PROVINCE_ADJACENCY: Readonly<Record<string, readonly string[]>> = {
  [HIDDEN_LEAF]: [RIVER_CROSSING, TRAINING_GROUND, P4],
  [RIVER_CROSSING]: [HIDDEN_LEAF, TRAINING_GROUND],
  [TRAINING_GROUND]: [RIVER_CROSSING, HIDDEN_LEAF, P8],
  [P4]: [HIDDEN_LEAF, P5],
  [P5]: [P4, P6],
  [P6]: [P5, P7],
  [P7]: [P6, P8],
  [P8]: [P7, TRAINING_GROUND],
};

function makeRules(overrides: Partial<VillageFoundingRules> = {}): VillageFoundingRules {
  return {
    adultAgeMonths: M6_CONTENT_RULES.adultAgeMonths,
    costCurrency: M6_CONTENT_RULES.founding.costCurrency,
    costFood: M6_CONTENT_RULES.founding.costFood,
    migrants: M6_CONTENT_RULES.founding.migrants,
    parentMinPopulation: M6_CONTENT_RULES.founding.parentMinPopulation,
    parentMinPopulationAfter: M6_CONTENT_RULES.founding.parentMinPopulationAfter,
    maxVillageFoundingsPerMonth: M6_CONTENT_RULES.founding.maxVillageFoundingsPerMonth,
    parentCooldownMonths: M6_CONTENT_RULES.founding.parentCooldownMonths,
    npcFoundingBP: M6_CONTENT_RULES.founding.npcFoundingBP,
    npcParentMinPopulation: M6_CONTENT_RULES.founding.npcParentMinPopulation,
    npcParentMinCurrency: M6_CONTENT_RULES.founding.npcParentMinCurrency,
    npcParentMinFood: M6_CONTENT_RULES.founding.npcParentMinFood,
    maxVillages: M6_MAX_VILLAGES,
    maxSettlements: M6_MAX_SETTLEMENTS,
    maxSettlementsPerProvince: M6_MAX_SETTLEMENTS_PER_PROVINCE,
    villageRates: {
      food: { ...M6_CONTENT_RULES.villageRates.food },
      materials: { ...M6_CONTENT_RULES.villageRates.materials },
      currency: { ...M6_CONTENT_RULES.villageRates.currency },
    },
    resourceIds: { food: RESOURCE_FOOD, materials: RESOURCE_MATERIALS, currency: RESOURCE_CURRENCY },
    ...overrides,
  };
}

function accountIdFor(settlementId: string, resourceId: string): string {
  return deriveStableId('account', `${settlementId}|${resourceId}`);
}

function makeAccounts(
  settlementId: string,
  balances: { readonly food: number; readonly materials: number; readonly currency: number },
): VillageAccount[] {
  return [
    { kind: 'settlement', accountId: accountIdFor(settlementId, RESOURCE_FOOD), settlementId, resourceId: RESOURCE_FOOD, balance: balances.food },
    { kind: 'settlement', accountId: accountIdFor(settlementId, RESOURCE_MATERIALS), settlementId, resourceId: RESOURCE_MATERIALS, balance: balances.materials },
    { kind: 'settlement', accountId: accountIdFor(settlementId, RESOURCE_CURRENCY), settlementId, resourceId: RESOURCE_CURRENCY, balance: balances.currency },
  ];
}

function makeDefaultCharacters(monthIndex: number): VillageCharacter[] {
  const characters: VillageCharacter[] = [];
  for (const [index, holderId] of HOLDER_IDS.entries()) {
    characters.push({
      characterId: holderId,
      status: 'living',
      birthMonthIndex: monthIndex - 400,
      locationId: FROZEN_PROVINCE[FROZEN_IDS[index]!]!,
    });
  }
  for (const [index, candidateId] of CANDIDATE_IDS.entries()) {
    characters.push({
      characterId: candidateId,
      status: 'living',
      birthMonthIndex: monthIndex - 300,
      locationId: PROVINCES[index]!,
    });
  }
  return characters;
}

function makeDefaultMemberships(): VillageClanMembership[] {
  return [
    ...HOLDER_IDS.map((characterId, index) => ({
      clanId: index < 3 ? 'shinobi-m3:clan-s1-s3' : 'shinobi-m3:clan-s4-s6',
      characterId,
      status: 'active' as const,
    })),
    ...CANDIDATE_IDS.map((characterId, index) => ({
      clanId: index % 2 === 0 ? 'shinobi-m3:clan-s1-s3' : 'shinobi-m3:clan-s4-s6',
      characterId,
      status: 'active' as const,
    })),
  ];
}

function makeDefaultOffices(): VillageOffice[] {
  return FROZEN_IDS.map((settlementId, index) => ({
    officeId: `shinobi-m3:office-authority-s${index + 1}`,
    settlementId,
    holderId: HOLDER_IDS[index]!,
    mutuallyExclusiveGroupId: CIVICS_VILLAGE_MUTUALLY_EXCLUSIVE_GROUP_ID,
  }));
}

function makeDefaultNations(): VillageNation[] {
  return [
    { nationId: formatSequenceId('nation', 1), memberSettlementIds: [S1, S2, S3] },
    { nationId: formatSequenceId('nation', 2), memberSettlementIds: [S4, S5, S6] },
  ];
}

interface BaseOptions {
  readonly monthIndex?: number;
  readonly settlements?: readonly VillageSettlementRecord[];
  readonly accounts?: readonly VillageAccount[];
  readonly offices?: readonly VillageOffice[];
  readonly delegations?: readonly VillageDelegation[];
  readonly clanMemberships?: readonly VillageClanMembership[];
  readonly characters?: readonly VillageCharacter[];
  readonly nations?: readonly VillageNation[];
  readonly villages?: readonly CivicsVillage[];
  readonly lastVillageFoundedMonthIndex?: number | null;
  readonly parentCooldowns?: readonly CivicsParentCooldown[];
  readonly adjacency?: Readonly<Record<string, readonly string[]>>;
  readonly provinces?: readonly string[];
  readonly rules?: VillageFoundingRules;
}

function makeBaseContext(options: BaseOptions = {}): VillageFoundingContext {
  const monthIndex = options.monthIndex ?? 24;
  const settlements = options.settlements
    ?? FROZEN_IDS.map((settlementId) => ({ settlementId, provinceId: FROZEN_PROVINCE[settlementId]!, population: 1000 }));
  const accounts = options.accounts
    ?? FROZEN_IDS.flatMap((settlementId) => makeAccounts(settlementId, { food: 40, materials: 20, currency: 24 }));
  return {
    monthIndex,
    provinces: options.provinces ?? PROVINCES,
    provinceAdjacency: options.adjacency ?? PROVINCE_ADJACENCY,
    settlements,
    accounts,
    offices: options.offices ?? makeDefaultOffices(),
    delegations: options.delegations ?? [],
    clanMemberships: options.clanMemberships ?? makeDefaultMemberships(),
    characters: options.characters ?? makeDefaultCharacters(monthIndex),
    nations: options.nations ?? makeDefaultNations(),
    civics: {
      villages: options.villages ?? [],
      lastVillageFoundedMonthIndex: options.lastVillageFoundedMonthIndex ?? null,
      parentCooldowns: options.parentCooldowns ?? [],
    },
    rules: options.rules ?? makeRules(),
  };
}

function distribute(total: number, weights: readonly number[]): number[] {
  const sum = weights.reduce((left, right) => left + right, 0);
  if (sum === 0) return weights.map((_, index) => index === 0 ? total : 0);
  const values = weights.map((weight) => Math.floor((total * weight) / sum));
  const used = values.reduce((left, right) => left + right, 0);
  values[0] = (values[0] ?? 0) + (total - used);
  return values;
}

function scenarioFromParts(parts: {
  readonly monthIndex?: number;
  readonly parentPopulation: number;
  readonly parentCurrency: number;
  readonly parentFood: number;
  readonly otherPopulations: readonly number[];
  readonly otherCurrencies: readonly number[];
  readonly otherFood: number;
  readonly escrowCurrency: number;
}): VillageFoundingContext {
  const settlements: VillageSettlementRecord[] = [
    { settlementId: S1, provinceId: FROZEN_PROVINCE[S1]!, population: parts.parentPopulation },
    ...FROZEN_IDS.slice(1).map((settlementId, index) => ({
      settlementId,
      provinceId: FROZEN_PROVINCE[settlementId]!,
      population: parts.otherPopulations[index]!,
    })),
  ];
  const accounts: VillageAccount[] = [
    ...makeAccounts(S1, { food: parts.parentFood, materials: 20, currency: parts.parentCurrency }),
    ...FROZEN_IDS.slice(1).flatMap((settlementId, index) => makeAccounts(settlementId, {
      food: parts.otherFood,
      materials: 20,
      currency: parts.otherCurrencies[index]!,
    })),
  ];
  if (parts.escrowCurrency > 0) {
    accounts.push({
      kind: 'escrow',
      accountId: deriveStableId('account', `escrow|contract-x|${RESOURCE_CURRENCY}`),
      contractId: 'contract-x',
      resourceId: RESOURCE_CURRENCY,
      balance: parts.escrowCurrency,
    });
  }
  return makeBaseContext({ monthIndex: parts.monthIndex ?? 24, settlements, accounts });
}

function totalCurrency(context: VillageFoundingContext): number {
  return context.accounts
    .filter((account) => account.resourceId === RESOURCE_CURRENCY)
    .reduce((sum, account) => sum + account.balance, 0);
}

function totalPopulation(context: VillageFoundingContext): number {
  return context.settlements.reduce((sum, settlement) => sum + settlement.population, 0);
}

function snapshot(context: VillageFoundingContext): string {
  return JSON.stringify(context);
}

function placeActor(
  context: VillageFoundingContext,
  characterId: string,
  locationId: string,
): VillageFoundingContext {
  return {
    ...context,
    characters: context.characters.map((character) => character.characterId === characterId
      ? { ...character, locationId }
      : character),
  };
}

function marketAuthorityHolderFor(context: VillageFoundingContext, settlementId: string): string | null {
  const office = context.offices.find((candidate) =>
    candidate.settlementId === settlementId
    && candidate.mutuallyExclusiveGroupId === CIVICS_VILLAGE_MUTUALLY_EXCLUSIVE_GROUP_ID);
  return office?.holderId ?? null;
}

function eligibleGovernorIds(
  context: VillageFoundingContext,
  parentSettlementId: string,
  targetProvinceId: string,
  issuerCharacterId: string | null = null,
): string[] {
  const parent = context.settlements.find((settlement) => settlement.settlementId === parentSettlementId);
  if (!parent) return [];
  const officeHolders = new Set(
    context.offices
      .map((office) => office.holderId)
      .filter((holderId): holderId is string => holderId !== null),
  );
  const activeClanMembers = new Set(
    context.clanMemberships
      .filter((membership) => membership.status === 'active')
      .map((membership) => membership.characterId),
  );
  return context.characters
    .filter((character) =>
      character.status === 'living'
      && context.monthIndex - character.birthMonthIndex >= context.rules.adultAgeMonths
      && !officeHolders.has(character.characterId)
      && activeClanMembers.has(character.characterId)
      && (character.locationId === parent.provinceId || character.locationId === targetProvinceId)
      && character.characterId !== issuerCharacterId)
    .map((character) => character.characterId)
    .sort(compareStableIds);
}

function playerFounding(
  context: VillageFoundingContext,
  targetProvinceId: string,
  governorCharacterId: string,
  options: {
    readonly parentSettlementId?: string;
    readonly actorCharacterId?: string;
    readonly commandExecutionId?: string | null;
  } = {},
): { readonly result: VillageFoundingResult; readonly input: PlayerVillageFoundingInput; readonly contextUsed: VillageFoundingContext } {
  const parentSettlementId = options.parentSettlementId ?? S1;
  const actorCharacterId = options.actorCharacterId
    ?? marketAuthorityHolderFor(context, parentSettlementId)
    ?? HOLDER_IDS[0]!;
  const contextUsed = placeActor(context, actorCharacterId, targetProvinceId);
  const input: PlayerVillageFoundingInput = {
    context: contextUsed,
    actingCharacterId: actorCharacterId,
    parentSettlementId,
    provinceId: targetProvinceId,
    governorCharacterId,
    commandExecutionId: options.commandExecutionId ?? null,
  };
  const before = snapshot(contextUsed);
  const result = planPlayerVillageFounding(input);
  expect(snapshot(contextUsed)).toBe(before);
  return { result, input, contextUsed };
}

function applyVillageFounding(
  context: VillageFoundingContext,
  result: VillageFoundingSuccess,
): VillageFoundingContext {
  const patch = result.patch;
  const settlements = context.settlements.map((settlement) => {
    const update = patch.economy.updatedSettlements.find((entry) => entry.settlementId === settlement.settlementId);
    return update ? { ...settlement, population: update.population } : settlement;
  });
  settlements.push(patch.economy.addedSettlement);
  let accounts: VillageAccount[] = [...context.accounts, ...patch.economy.addedAccounts];
  for (const operation of result.economyOperations) {
    accounts = accounts.map((account) => {
      if (account.kind !== 'settlement') return account;
      if (account.accountId === operation.sourceAccountId) {
        expect(account.resourceId).toBe(operation.resourceId);
        return { ...account, balance: account.balance - operation.quantity };
      }
      if (account.accountId === operation.destinationAccountId) {
        expect(account.resourceId).toBe(operation.resourceId);
        return { ...account, balance: account.balance + operation.quantity };
      }
      return account;
    });
  }
  const offices = [...context.offices, patch.politics.addedOffice];
  const nations = context.nations.map((nation) => nation.nationId === patch.nation.nationId
    ? { ...nation, memberSettlementIds: [...patch.nation.memberSettlementIds] }
    : nation);
  return {
    ...context,
    settlements,
    accounts,
    offices,
    nations,
    civics: {
      villages: [...patch.civics.villages],
      lastVillageFoundedMonthIndex: patch.civics.lastVillageFoundedMonthIndex,
      parentCooldowns: [...patch.civics.parentCooldowns],
    },
  };
}

function addExistingVillages(
  context: VillageFoundingContext,
  specs: readonly { readonly serial: number; readonly parentSettlementId: string; readonly provinceId: string }[],
): VillageFoundingContext {
  let settlements = [...context.settlements];
  let accounts = [...context.accounts];
  const offices = [...context.offices];
  const characters = [...context.characters];
  const clanMemberships = [...context.clanMemberships];
  const villages = [...context.civics.villages];
  let nations = [...context.nations];
  for (const spec of specs) {
    const settlementId = civicsVillageSettlementId(spec.serial);
    const officeId = civicsVillageOfficeId(spec.serial);
    const governorCharacterId = `shinobi-m6:character-governor-v${spec.serial}`;
    villages.push({
      settlementId,
      serial: spec.serial,
      parentSettlementId: spec.parentSettlementId,
      provinceId: spec.provinceId,
      officeId,
      governorCharacterId,
      foundedMonthIndex: Math.max(0, context.monthIndex - 1),
    });
    settlements = settlements.map((settlement) => settlement.settlementId === spec.parentSettlementId
      ? { ...settlement, population: settlement.population - M6_FOUNDING_MIGRANTS }
      : settlement);
    accounts = accounts.map((account) => {
      if (account.kind !== 'settlement' || account.settlementId !== spec.parentSettlementId) return account;
      if (account.resourceId === RESOURCE_CURRENCY) return { ...account, balance: account.balance - M6_FOUNDING_COST_CURRENCY };
      if (account.resourceId === RESOURCE_FOOD) return { ...account, balance: account.balance - M6_FOUNDING_COST_FOOD };
      return account;
    });
    settlements.push({ settlementId, provinceId: spec.provinceId, population: M6_FOUNDING_MIGRANTS });
    accounts.push(...makeAccounts(settlementId, {
      food: M6_FOUNDING_COST_FOOD,
      materials: 0,
      currency: M6_FOUNDING_COST_CURRENCY,
    }));
    offices.push({
      officeId,
      settlementId,
      holderId: governorCharacterId,
      mutuallyExclusiveGroupId: CIVICS_VILLAGE_MUTUALLY_EXCLUSIVE_GROUP_ID,
    });
    characters.push({
      characterId: governorCharacterId,
      status: 'living',
      birthMonthIndex: context.monthIndex - 300,
      locationId: spec.provinceId,
    });
    clanMemberships.push({
      clanId: 'shinobi-m3:clan-s1-s3',
      characterId: governorCharacterId,
      status: 'active',
    });
    nations = nations.map((nation) => nation.memberSettlementIds.includes(spec.parentSettlementId)
      ? {
          ...nation,
          memberSettlementIds: [...nation.memberSettlementIds, settlementId].sort(compareStableIds),
        }
      : nation);
  }
  return {
    ...context,
    settlements,
    accounts,
    offices,
    characters,
    clanMemberships,
    nations,
    civics: { ...context.civics, villages },
  };
}

function setSettlementFood(
  context: VillageFoundingContext,
  settlementIds: readonly string[],
  food: number,
): VillageFoundingContext {
  const selected = new Set(settlementIds);
  return {
    ...context,
    accounts: context.accounts.map((account) =>
      account.kind === 'settlement'
      && selected.has(account.settlementId)
      && account.resourceId === RESOURCE_FOOD
        ? { ...account, balance: food }
        : account),
  };
}

function withCharacters(
  context: VillageFoundingContext,
  characters: readonly VillageCharacter[],
): VillageFoundingContext {
  return { ...context, characters };
}

function withMonth(context: VillageFoundingContext, monthIndex: number): VillageFoundingContext {
  return { ...context, monthIndex };
}

interface FakeRng {
  readonly rng: VillageFoundingRng;
  readonly calls: { readonly streamName: string; readonly maxExclusive: number }[];
}

function fakeRng(rolls: readonly number[]): FakeRng {
  const calls: { streamName: string; maxExclusive: number }[] = [];
  let index = 0;
  return {
    calls,
    rng: {
      nextInt(streamName: string, maxExclusive: number): number {
        calls.push({ streamName, maxExclusive });
        const roll = rolls[index] ?? 0;
        index += 1;
        return roll;
      },
    },
  };
}

function expectRejectionWithoutMutation(
  context: VillageFoundingContext,
  run: () => { readonly ok: boolean; readonly code?: string },
  expectedCode: string,
): void {
  const before = snapshot(context);
  const result = run();
  expect(result.ok).toBe(false);
  expect(result.code).toBe(expectedCode);
  expect(Object.keys(result).sort()).toEqual(['code', 'ok']);
  expect(snapshot(context)).toBe(before);
}

function freezeContextForTest(context: VillageFoundingContext): VillageFoundingContext {
  return structuredClone(context);
}

describe('M6-C4 village founding pure rules (design §3.4, §4.1, §4.2, §10)', () => {
  it('property 1: a successful founding conserves currency (144 including escrow) and total population', () => {
    fc.assert(fc.property(
      fc.record({
        monthIndex: fc.integer({ min: 0, max: 5000 }),
        parentPopulation: fc.integer({ min: M6_FOUNDING_PARENT_MIN_POPULATION, max: 1400 }),
        parentCurrency: fc.integer({ min: M6_FOUNDING_COST_CURRENCY, max: 60 }),
        parentFood: fc.integer({ min: M6_FOUNDING_COST_FOOD, max: 80 }),
        escrowCurrency: fc.integer({ min: 0, max: 40 }),
        targetIndex: fc.integer({ min: 0, max: S1_ADJACENT.length - 1 }),
        currencyWeights: fc.array(fc.integer({ min: 0, max: 100 }), { minLength: 5, maxLength: 5 }),
        populationWeights: fc.array(fc.integer({ min: 0, max: 100 }), { minLength: 5, maxLength: 5 }),
        commandExecutionId: fc.constantFrom<string | null>(null, 'cmd_000001'),
      }),
      (input) => {
        const escrowCurrency = Math.min(input.escrowCurrency, M6_TOTAL_CURRENCY - input.parentCurrency);
        const remainingCurrency = M6_TOTAL_CURRENCY - input.parentCurrency - escrowCurrency;
        const otherCurrencies = distribute(remainingCurrency, input.currencyWeights);
        const otherPopulations = distribute(M6_INITIAL_TOTAL_POPULATION - input.parentPopulation, input.populationWeights);
        const context = scenarioFromParts({
          monthIndex: input.monthIndex,
          parentPopulation: input.parentPopulation,
          parentCurrency: input.parentCurrency,
          parentFood: input.parentFood,
          otherPopulations,
          otherCurrencies,
          otherFood: 40,
          escrowCurrency,
        });
        expect(totalCurrency(context)).toBe(M6_TOTAL_CURRENCY);
        expect(totalPopulation(context)).toBe(M6_INITIAL_TOTAL_POPULATION);
        const targetProvinceId = S1_ADJACENT[input.targetIndex]!;
        const { result, contextUsed } = playerFounding(context, targetProvinceId, CANDIDATE_IDS[0]!, {
          commandExecutionId: input.commandExecutionId,
        });
        expect(result.ok).toBe(true);
        if (!result.ok) return;

        const currencyBefore = totalCurrency(contextUsed);
        const populationBefore = totalPopulation(contextUsed);
        const after = applyVillageFounding(contextUsed, result);
        expect(totalCurrency(after)).toBe(currencyBefore);
        expect(totalCurrency(after)).toBe(M6_TOTAL_CURRENCY);
        expect(totalPopulation(after)).toBe(populationBefore);
        expect(totalPopulation(after)).toBe(M6_INITIAL_TOTAL_POPULATION);

        const parentBefore = contextUsed.settlements.find((settlement) => settlement.settlementId === S1)!;
        const parentAfter = after.settlements.find((settlement) => settlement.settlementId === S1)!;
        expect(parentAfter.population).toBe(parentBefore.population - M6_FOUNDING_MIGRANTS);
        expect(parentAfter.population).toBeGreaterThanOrEqual(M6_FOUNDING_PARENT_MIN_POPULATION_AFTER);
        const newVillage = after.settlements.find((settlement) =>
          settlement.settlementId === result.patch.village.settlementId);
        expect(newVillage?.population).toBe(M6_FOUNDING_MIGRANTS);

        // Two transfer pairs (currency and food) are exactly four public_transfer ledger entries.
        expect(result.economyOperations).toHaveLength(2);
        expect(result.economyOperations.reduce(
          (total, operation) => total + (operation.kind === 'transfer_resources' ? 2 : 0),
          0,
        )).toBe(4);
        for (const operation of result.economyOperations) {
          expect(operation.kind).toBe('transfer_resources');
          expect(operation.commandExecutionId).toBe(input.commandExecutionId);
          expect(operation.quantity).toBeGreaterThan(0);
        }
        const currencyOperation = result.economyOperations.find((operation) => operation.resourceId === RESOURCE_CURRENCY)!;
        const foodOperation = result.economyOperations.find((operation) => operation.resourceId === RESOURCE_FOOD)!;
        expect(currencyOperation.quantity).toBe(M6_FOUNDING_COST_CURRENCY);
        expect(foodOperation.quantity).toBe(M6_FOUNDING_COST_FOOD);
        const escrowBefore = contextUsed.accounts.find((account) => account.kind === 'escrow');
        const escrowAfter = after.accounts.find((account) => account.kind === 'escrow');
        expect(escrowAfter).toEqual(escrowBefore);
      },
    ), { numRuns: 120 });
  });

  it('property 2: province cap <= 2, settlement cap <= 10, and village serials 1..4 are unique and increasing', () => {
    // Deterministic non-vacuous witness: four chain foundings reach the cap, then reject.
    let context = makeBaseContext();
    const chain: { parent: string; target: string; governor: string }[] = [
      { parent: S1, target: RIVER_CROSSING, governor: CANDIDATE_IDS[0]! },
      { parent: S1, target: TRAINING_GROUND, governor: CANDIDATE_IDS[2]! },
      { parent: S4, target: P5, governor: CANDIDATE_IDS[4]! },
      { parent: S6, target: P7, governor: CANDIDATE_IDS[6]! },
    ];
    let expectedSerial = 1;
    let afterFirstContext: VillageFoundingContext | null = null;
    for (const step of chain) {
      const { result } = playerFounding(context, step.target, step.governor, { parentSettlementId: step.parent });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.patch.civics.villages.map((village) => village.serial)).toEqual(
        Array.from({ length: expectedSerial }, (_, index) => index + 1),
      );
      expect(result.patch.civics.villages.at(-1)!.serial).toBe(expectedSerial);
      context = applyVillageFounding(withMonth(context, context.monthIndex + M6_PARENT_FOUNDING_COOLDOWN_MONTHS), result);
      expectedSerial += 1;
      if (expectedSerial === 2) afterFirstContext = context;
      const provinceCounts = new Map<string, number>();
      for (const settlement of context.settlements) {
        provinceCounts.set(settlement.provinceId, (provinceCounts.get(settlement.provinceId) ?? 0) + 1);
      }
      expect([...provinceCounts.values()].every((count) => count <= M6_MAX_SETTLEMENTS_PER_PROVINCE)).toBe(true);
      expect(context.settlements.length).toBeLessThanOrEqual(M6_MAX_SETTLEMENTS);
    }
    expect(afterFirstContext).not.toBeNull();
    expect(context.civics.villages.map((village) => village.serial)).toEqual([1, 2, 3, 4]);
    expect(context.civics.villages.map((village) => village.settlementId)).toEqual(
      [1, 2, 3, 4].map((serial) => civicsVillageSettlementId(serial)),
    );
    expect(context.settlements).toHaveLength(M6_MAX_SETTLEMENTS);
    // Once the total is 10, both paths reject with SETTLEMENT_CAP.
    const capAttempt = playerFounding(withMonth(context, context.monthIndex + 20), P8, CANDIDATE_IDS[7]!, {
      parentSettlementId: S3,
    });
    expectRejectionWithoutMutation(capAttempt.contextUsed, () => capAttempt.result, 'SETTLEMENT_CAP');
    const npcCap = planNpcVillageFounding({ context: withMonth(context, context.monthIndex + 20), rng: fakeRng([0]).rng });
    expect(npcCap.ok).toBe(false);
    if (!npcCap.ok) expect(npcCap.code).toBe('SETTLEMENT_CAP');
    // RIVER_CROSSING already has two settlements after the first founding: province cap.
    const firstContext = withMonth(afterFirstContext!, afterFirstContext!.monthIndex);
    const provinceCapAttempt = playerFounding(
      firstContext,
      RIVER_CROSSING,
      CANDIDATE_IDS[0]!,
      { parentSettlementId: S1 },
    );
    expectRejectionWithoutMutation(provinceCapAttempt.contextUsed, () => provinceCapAttempt.result, 'PROVINCE_SETTLEMENT_CAP');

    // Property over random attempt sequences from random starting village counts.
    fc.assert(fc.property(
      fc.record({
        startVillages: fc.integer({ min: 1, max: 3 }),
        targetChoices: fc.array(fc.integer({ min: 0, max: PROVINCES.length - 1 }), { minLength: 1, maxLength: 5 }),
        parentChoices: fc.array(fc.integer({ min: 0, max: FROZEN_IDS.length - 1 }), { minLength: 1, maxLength: 5 }),
      }),
      ({ startVillages, targetChoices, parentChoices }) => {
        const startSpecs = [
          { serial: 1, parentSettlementId: S1, provinceId: RIVER_CROSSING },
          { serial: 2, parentSettlementId: S1, provinceId: TRAINING_GROUND },
          { serial: 3, parentSettlementId: S4, provinceId: P5 },
        ].slice(0, startVillages);
        let state = addExistingVillages(makeBaseContext(), startSpecs);
        for (let step = 0; step < targetChoices.length; step += 1) {
          const target = PROVINCES[targetChoices[step]!]!;
          const parent = FROZEN_IDS[parentChoices[step]!]!;
          const governors = eligibleGovernorIds(state, parent, target);
          const serialsBefore = state.civics.villages.map((village) => village.serial);
          const maxSerialBefore = serialsBefore.length === 0 ? 0 : Math.max(...serialsBefore);
          const attempt = playerFounding(state, target, governors[0] ?? CANDIDATE_IDS[0]!, {
            parentSettlementId: parent,
          });
          const result = attempt.result;
          if (result.ok) {
            const serials = result.patch.civics.villages.map((village) => village.serial);
            expect(new Set(serials).size).toBe(serials.length);
            expect(serials.every((serial) => serial >= 1 && serial <= M6_MAX_VILLAGES)).toBe(true);
            expect(result.patch.civics.villages.at(-1)!.serial).toBe(maxSerialBefore + 1);
            expect(result.patch.civics.villages.at(-1)!.serial).toBeGreaterThan(maxSerialBefore);
            const after = applyVillageFounding(attempt.contextUsed, result);
            const provinceCounts = new Map<string, number>();
            for (const settlement of after.settlements) {
              provinceCounts.set(settlement.provinceId, (provinceCounts.get(settlement.provinceId) ?? 0) + 1);
            }
            expect([...provinceCounts.values()].every((count) => count <= M6_MAX_SETTLEMENTS_PER_PROVINCE)).toBe(true);
            expect(after.settlements.length).toBeLessThanOrEqual(M6_MAX_SETTLEMENTS);
            expect(after.settlements.length).toBe(FROZEN_IDS.length + after.civics.villages.length);
            expect(serials.every((serial, index) => index === 0 || serial > serials[index - 1]!)).toBe(true);
            state = withMonth(after, after.monthIndex + M6_PARENT_FOUNDING_COOLDOWN_MONTHS + 1);
          } else {
            expect(result.code).toMatch(/^(FOUNDING_SITE_INVALID|FOUNDING_COOLDOWN|FOUNDING_POPULATION_TOO_LOW|NO_ELIGIBLE_GOVERNOR|INSUFFICIENT_STOCK|SETTLEMENT_CAP|PROVINCE_SETTLEMENT_CAP|OFFICE_PERMISSION_DENIED|LOCATION_NOT_ALLOWED)$/);
            state = withMonth(state, state.monthIndex + M6_PARENT_FOUNDING_COOLDOWN_MONTHS + 1);
          }
        }
      },
    ), { numRuns: 80 });
  });

  it('property 3: cooldown blocks the same parent for 12 months and allows at most one founding per month', () => {
    fc.assert(fc.property(
      fc.record({
        monthIndex: fc.integer({ min: 0, max: 5000 }),
        daysWithinCooldown: fc.integer({ min: 1, max: M6_PARENT_FOUNDING_COOLDOWN_MONTHS - 1 }),
        targetIndex: fc.integer({ min: 0, max: S1_ADJACENT.length - 1 }),
      }),
      ({ monthIndex, daysWithinCooldown, targetIndex }) => {
        const target = S1_ADJACENT[targetIndex]!;
        const context = makeBaseContext({ monthIndex });
        const first = playerFounding(context, target, CANDIDATE_IDS[0]!);
        expect(first.result.ok).toBe(true);
        if (!first.result.ok) return;
        const applied = applyVillageFounding(first.contextUsed, first.result);

        // Same month: global monthly cap of one blocks any parent.
        const otherTarget = S1_ADJACENT.find((province) => province !== target)!;
        const sameMonth = playerFounding(applied, otherTarget, CANDIDATE_IDS[0]!, { parentSettlementId: S1 });
        expectRejectionWithoutMutation(sameMonth.contextUsed, () => sameMonth.result, 'FOUNDING_COOLDOWN');
        const sameMonthOtherParent = playerFounding(
          placeActor(applied, HOLDER_IDS[3]!, P5),
          P5,
          CANDIDATE_IDS[4]!,
          { parentSettlementId: S4, actorCharacterId: HOLDER_IDS[3]! },
        );
        expectRejectionWithoutMutation(sameMonthOtherParent.contextUsed, () => sameMonthOtherParent.result, 'FOUNDING_COOLDOWN');

        // Parent cooldown blocks months M+1 .. M+11.
        const blockedContext = withMonth(applied, monthIndex + daysWithinCooldown);
        const blocked = playerFounding(blockedContext, otherTarget, CANDIDATE_IDS[0]!, { parentSettlementId: S1 });
        expectRejectionWithoutMutation(blocked.contextUsed, () => blocked.result, 'FOUNDING_COOLDOWN');

        // The cooldown expires exactly at M+12 (untilMonthIndex <= monthIndex).
        const expiredContext = withMonth(applied, monthIndex + M6_PARENT_FOUNDING_COOLDOWN_MONTHS);
        const expiredGovernor = eligibleGovernorIds(expiredContext, S1, otherTarget)[0]!;
        const allowed = playerFounding(expiredContext, otherTarget, expiredGovernor, { parentSettlementId: S1 });
        expect(allowed.result.ok).toBe(true);
        if (allowed.result.ok) {
          expect(allowed.result.patch.civics.villages.at(-1)!.serial).toBe(2);
          const cooldown = allowed.result.patch.civics.parentCooldowns.find((entry) => entry.settlementId === S1);
          expect(cooldown?.untilMonthIndex).toBe(monthIndex + 2 * M6_PARENT_FOUNDING_COOLDOWN_MONTHS);
        }
      },
    ), { numRuns: 100 });

    // Existing cooldown rows: active while untilMonthIndex > monthIndex, expired at <=.
    fc.assert(fc.property(
      fc.record({
        monthIndex: fc.integer({ min: 0, max: 5000 }),
        delta: fc.integer({ min: -10, max: M6_PARENT_FOUNDING_COOLDOWN_MONTHS }),
      }),
      ({ monthIndex, delta }) => {
        const context = makeBaseContext({
          monthIndex,
          parentCooldowns: [{ settlementId: S1, untilMonthIndex: monthIndex + delta }],
        });
        const attempt = playerFounding(context, RIVER_CROSSING, CANDIDATE_IDS[0]!);
        if (delta > 0) {
          expectRejectionWithoutMutation(attempt.contextUsed, () => attempt.result, 'FOUNDING_COOLDOWN');
        } else {
          expect(attempt.result.ok).toBe(true);
          if (attempt.result.ok) {
            const entries = attempt.result.patch.civics.parentCooldowns;
            expect(entries.filter((entry) => entry.settlementId === S1)).toEqual([
              { settlementId: S1, untilMonthIndex: monthIndex + M6_PARENT_FOUNDING_COOLDOWN_MONTHS },
            ]);
            expect(entries.every((entry) => entry.untilMonthIndex > monthIndex)).toBe(true);
          }
        }
        // A different parent is not blocked by S1's cooldown.
        const otherParent = playerFounding(
          placeActor(context, HOLDER_IDS[1]!, HIDDEN_LEAF),
          HIDDEN_LEAF,
          CANDIDATE_IDS[1]!,
          { parentSettlementId: S2, actorCharacterId: HOLDER_IDS[1]! },
        );
        expect(otherParent.result.ok).toBe(true);
      },
    ), { numRuns: 100 });
  });

  it('property 4: new village has 3 accounts with balances equal to the transfers, and its office holder is the governor', () => {
    fc.assert(fc.property(
      fc.record({
        parentIndex: fc.integer({ min: 0, max: FROZEN_IDS.length - 1 }),
        monthIndex: fc.integer({ min: 0, max: 5000 }),
        adjacencyIndex: fc.integer({ min: 0, max: 2 }),
        commandExecutionId: fc.constantFrom<string | null>(null, 'cmd_000001'),
      }),
      ({ parentIndex, monthIndex, adjacencyIndex, commandExecutionId }) => {
        const parentSettlementId = FROZEN_IDS[parentIndex]!;
        const parentProvince = FROZEN_PROVINCE[parentSettlementId]!;
        const adjacent = PROVINCE_ADJACENCY[parentProvince]!;
        const targetProvinceId = adjacent[adjacencyIndex % adjacent.length]!;
        const context = makeBaseContext({ monthIndex });
        const governors = eligibleGovernorIds(context, parentSettlementId, targetProvinceId);
        expect(governors.length).toBeGreaterThan(0);
        const governorCharacterId = governors[0]!;
        const { result } = playerFounding(context, targetProvinceId, governorCharacterId, {
          parentSettlementId,
          commandExecutionId,
        });
        expect(result.ok).toBe(true);
        if (!result.ok) return;

        const serial = result.patch.village.serial;
        const settlementId = civicsVillageSettlementId(serial);
        const officeId = civicsVillageOfficeId(serial);
        expect(serial).toBe(1);
        expect(result.patch.village).toEqual({
          settlementId,
          serial,
          parentSettlementId,
          provinceId: targetProvinceId,
          officeId,
          governorCharacterId,
          foundedMonthIndex: monthIndex,
        });
        expect(result.patch.civics.villages).toEqual([result.patch.village]);

        // Three zero-balance accounts are added; the two transfers fill currency and food.
        expect(result.patch.economy.addedAccounts).toHaveLength(3);
        for (const account of result.patch.economy.addedAccounts) {
          expect(account.kind).toBe('settlement');
          expect(account.settlementId).toBe(settlementId);
          expect(account.balance).toBe(0);
          expect(account.accountId).toBe(accountIdFor(settlementId, account.resourceId));
        }
        expect(new Set(result.patch.economy.addedAccounts.map((account) => account.resourceId))).toEqual(
          new Set([RESOURCE_FOOD, RESOURCE_MATERIALS, RESOURCE_CURRENCY]),
        );
        const after = applyVillageFounding(context, result);
        const expectedBalances: Readonly<Record<string, number>> = {
          [RESOURCE_CURRENCY]: M6_FOUNDING_COST_CURRENCY,
          [RESOURCE_FOOD]: M6_FOUNDING_COST_FOOD,
          [RESOURCE_MATERIALS]: 0,
        };
        for (const [resourceId, expectedBalance] of Object.entries(expectedBalances)) {
          const account = after.accounts.find((candidate) =>
            candidate.kind === 'settlement'
            && candidate.settlementId === settlementId
            && candidate.resourceId === resourceId);
          expect(account).toBeDefined();
          expect(account?.accountId).toBe(accountIdFor(settlementId, resourceId));
          expect(account?.balance).toBe(expectedBalance);
        }

        // Operations are two pairs over the parent and village accounts.
        expect(result.economyOperations).toHaveLength(2);
        for (const operation of result.economyOperations) {
          expect(operation.sourceAccountId).toBe(accountIdFor(parentSettlementId, operation.resourceId));
          expect(operation.destinationAccountId).toBe(accountIdFor(settlementId, operation.resourceId));
          expect(operation.commandExecutionId).toBe(commandExecutionId);
        }
        expect(result.patch.economy.villageRates).toEqual({
          food: { production: 8, consumption: 4 },
          materials: { production: 2, consumption: 1 },
          currency: { production: 0, consumption: 0 },
        });
        expect(result.patch.economy.villageRates).toEqual(context.rules.villageRates);

        // New authority office: exclusive group, holder = governor, active membership, authority map.
        expect(result.patch.politics.addedOffice).toEqual({
          officeId,
          settlementId,
          holderId: governorCharacterId,
          mutuallyExclusiveGroupId: CIVICS_VILLAGE_MUTUALLY_EXCLUSIVE_GROUP_ID,
        });
        expect(result.patch.politics.settlementAuthority).toEqual({ settlementId, officeId });
        expect(result.patch.politics.addedMembership).toEqual({
          officeId,
          characterId: governorCharacterId,
          status: 'active',
        });
        expect(villageOfficePermissions(settlementId)).toEqual(
          [`account.spend:${settlementId}`, `contract.issue:${settlementId}`].sort(compareStableIds),
        );
        expect(villageOfficePermissions(settlementId)).toEqual([
          `account.spend:${settlementId}`,
          `contract.issue:${settlementId}`,
        ]);

        // Event drafts carry the frozen payloads and the trigger-specific budget class.
        const nation = context.nations.find((candidate) => candidate.memberSettlementIds.includes(parentSettlementId))!;
        expect(result.events).toHaveLength(2);
        const founded = result.events[0]!;
        expect(founded.type).toBe('village_founded');
        if (founded.type !== 'village_founded') return;
        expect(founded.budgetClass).toBe('public_command');
        expect(founded.payload).toEqual({
          settlementId,
          parentSettlementId,
          provinceId: targetProvinceId,
          governorCharacterId,
          officeId,
          nationId: nation.nationId,
          migrants: M6_FOUNDING_MIGRANTS,
          transferred: { currency: M6_FOUNDING_COST_CURRENCY, food: M6_FOUNDING_COST_FOOD },
          trigger: 'player',
        });
        expect(founded.participants).toEqual([
          { kind: 'character', id: governorCharacterId },
          { kind: 'nation', id: nation.nationId },
          { kind: 'office', id: officeId },
          { kind: 'province', id: targetProvinceId },
          { kind: 'settlement', id: parentSettlementId },
          { kind: 'settlement', id: settlementId },
        ].sort((left, right) => compareStableIds(left.kind, right.kind) || compareStableIds(left.id, right.id)));
        const nationChanged = result.events[1]!;
        expect(nationChanged.type).toBe('settlement_nation_changed');
        if (nationChanged.type !== 'settlement_nation_changed') return;
        expect(nationChanged.budgetClass).toBe('nation_monthly');
        expect(nationChanged.payload).toEqual({
          settlementId,
          fromNationId: null,
          toNationId: nation.nationId,
          reason: 'founding',
        });
        expect(nationChanged.participants).toEqual([
          { kind: 'nation', id: nation.nationId },
          { kind: 'settlement', id: settlementId },
        ]);
        expect(result.patch.nation).toEqual({
          nationId: nation.nationId,
          memberSettlementIds: [...nation.memberSettlementIds, settlementId].sort(compareStableIds),
        });
      },
    ), { numRuns: 100 });
  });

  it('property 5: frozen S1-S6 IDs, provinces, account baselines and rates stay unchanged', () => {
    expect(M6_FOUNDING_COST_CURRENCY).toBe(12);
    expect(M6_FOUNDING_COST_FOOD).toBe(12);
    expect(M6_FOUNDING_MIGRANTS).toBe(200);
    expect(M6_FOUNDING_PARENT_MIN_POPULATION).toBe(600);
    expect(M6_FOUNDING_PARENT_MIN_POPULATION_AFTER).toBe(400);
    expect(M6_MAX_VILLAGES).toBe(4);
    expect(M6_MAX_SETTLEMENTS).toBe(10);
    expect(M6_MAX_SETTLEMENTS_PER_PROVINCE).toBe(2);
    expect(M6_MAX_VILLAGE_FOUNDINGS_PER_MONTH).toBe(1);
    expect(M6_PARENT_FOUNDING_COOLDOWN_MONTHS).toBe(12);
    expect(M6_NPC_FOUNDING_BP).toBe(120);
    expect(M6_NPC_FOUNDING_PARENT_MIN_POPULATION).toBe(700);
    expect(M6_NPC_FOUNDING_PARENT_MIN_CURRENCY).toBe(14);
    expect(M6_NPC_FOUNDING_PARENT_MIN_FOOD).toBe(30);
    expect(M6_ADULT_AGE_MONTHS).toBe(192);
    expect(M6_VILLAGE_RATES).toEqual({
      food: { production: 8, consumption: 4 },
      materials: { production: 2, consumption: 1 },
      currency: { production: 0, consumption: 0 },
    });

    fc.assert(fc.property(
      fc.record({
        parentIndex: fc.integer({ min: 0, max: FROZEN_IDS.length - 1 }),
        monthIndex: fc.integer({ min: 1, max: 5000 }),
        adjacencyIndex: fc.integer({ min: 0, max: 2 }),
      }),
      ({ parentIndex, monthIndex, adjacencyIndex }) => {
        const parentSettlementId = FROZEN_IDS[parentIndex]!;
        const parentProvince = FROZEN_PROVINCE[parentSettlementId]!;
        const adjacent = PROVINCE_ADJACENCY[parentProvince]!;
        const targetProvinceId = adjacent[adjacencyIndex % adjacent.length]!;
        const context = makeBaseContext({ monthIndex });
        const before = structuredClone(context);
        const governors = eligibleGovernorIds(context, parentSettlementId, targetProvinceId);
        const { result } = playerFounding(context, targetProvinceId, governors[0]!, { parentSettlementId });
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const after = applyVillageFounding(context, result);

        // Every frozen record still exists with its frozen province and is never a village.
        for (const frozenId of FROZEN_IDS) {
          const beforeSettlement = before.settlements.find((settlement) => settlement.settlementId === frozenId)!;
          const afterSettlement = after.settlements.find((settlement) => settlement.settlementId === frozenId)!;
          expect(afterSettlement.settlementId).toBe(frozenId);
          expect(afterSettlement.provinceId).toBe(FROZEN_PROVINCE[frozenId]);
          expect(afterSettlement.provinceId).toBe(beforeSettlement.provinceId);
          expect(result.patch.civics.villages.some((village) => village.settlementId === frozenId)).toBe(false);
          if (frozenId === parentSettlementId) {
            expect(afterSettlement.population).toBe(beforeSettlement.population - M6_FOUNDING_MIGRANTS);
            expect(afterSettlement.population).toBeGreaterThanOrEqual(M6_FOUNDING_PARENT_MIN_POPULATION_AFTER);
          } else {
            expect(afterSettlement.population).toBe(beforeSettlement.population);
          }
          for (const resourceId of [RESOURCE_FOOD, RESOURCE_MATERIALS, RESOURCE_CURRENCY]) {
            const beforeAccount = before.accounts.find((account) =>
              account.kind === 'settlement'
              && account.settlementId === frozenId
              && account.resourceId === resourceId)!;
            const afterAccount = after.accounts.find((account) =>
              account.kind === 'settlement'
              && account.settlementId === frozenId
              && account.resourceId === resourceId)!;
            expect(afterAccount.accountId).toBe(beforeAccount.accountId);
            expect(afterAccount.resourceId).toBe(resourceId);
            if (frozenId === parentSettlementId && resourceId === RESOURCE_CURRENCY) {
              expect(afterAccount.balance).toBe(beforeAccount.balance - M6_FOUNDING_COST_CURRENCY);
            } else if (frozenId === parentSettlementId && resourceId === RESOURCE_FOOD) {
              expect(afterAccount.balance).toBe(beforeAccount.balance - M6_FOUNDING_COST_FOOD);
            } else {
              expect(afterAccount.balance).toBe(beforeAccount.balance);
            }
          }
        }
        expect(result.patch.economy.updatedSettlements).toEqual([
          { settlementId: parentSettlementId, population: before.settlements[parentIndex]!.population - M6_FOUNDING_MIGRANTS },
        ]);
        expect(result.patch.economy.villageRates).toEqual(M6_VILLAGE_RATES);
        expect(result.patch.economy.updatedSettlements.every((entry) => FROZEN_IDS.includes(entry.settlementId as (typeof FROZEN_IDS)[number]))).toBe(true);
        // Rejected attempts never mutate the input projection.
        const rejected = playerFounding(
          makeBaseContext({ monthIndex, accounts: context.accounts.map((account) =>
            account.kind === 'settlement' && account.resourceId === RESOURCE_FOOD
              ? { ...account, balance: 0 }
              : account) }),
          targetProvinceId,
          governors[0]!,
          { parentSettlementId },
        );
        expectRejectionWithoutMutation(rejected.contextUsed, () => rejected.result, 'INSUFFICIENT_STOCK');
      },
    ), { numRuns: 100 });
  });

  it('property 6: the governor holds no office and no eligible governor rejects with NO_ELIGIBLE_GOVERNOR without state change', () => {
    // Successful player and NPC foundings never appoint an existing office holder.
    fc.assert(fc.property(
      fc.record({
        monthIndex: fc.integer({ min: 0, max: 5000 }),
        targetIndex: fc.integer({ min: 0, max: S1_ADJACENT.length - 1 }),
      }),
      ({ monthIndex, targetIndex }) => {
        const targetProvinceId = S1_ADJACENT[targetIndex]!;
        // Only S1 meets NPC demand, so the NPC path always draws exactly once.
        const context = setSettlementFood(
          makeContextForGovernorCheck(monthIndex),
          [S2, S3, S4, S5, S6],
          M6_NPC_FOUNDING_PARENT_MIN_FOOD - 1,
        );
        const holders = new Set(context.offices.map((office) => office.holderId).filter((id): id is string => id !== null));
        const playerAttempt = playerFounding(context, targetProvinceId, CANDIDATE_IDS[0]!);
        expect(playerAttempt.result.ok).toBe(true);
        if (playerAttempt.result.ok) {
          const governor = playerAttempt.result.patch.village.governorCharacterId;
          expect(governor).not.toBeNull();
          expect(holders.has(governor!)).toBe(false);
          expect(governor).not.toBe(playerAttempt.input.actingCharacterId);
          expect(eligibleGovernorIds(context, S1, targetProvinceId)).toContain(governor);
        }
        const npcResult = planNpcVillageFounding({ context, rng: fakeRng([0]).rng });
        expect(npcResult.ok).toBe(true);
        if (npcResult.ok) {
          const governor = npcResult.patch.village.governorCharacterId!;
          expect(holders.has(governor)).toBe(false);
          expect(governor).not.toBe(marketAuthorityHolderFor(context, npcResult.patch.village.parentSettlementId));
          expect(governor).toBe(eligibleGovernorIds(context, S1, npcResult.patch.village.provinceId)[0]);
        }
      },
    ), { numRuns: 80 });

    const ineligibleCases: { readonly name: string; readonly governorId: string; readonly mutate: (context: VillageFoundingContext) => VillageFoundingContext }[] = [
      {
        name: 'office holder',
        governorId: HOLDER_IDS[1]!,
        mutate: (context) => context,
      },
      {
        name: 'unknown character',
        governorId: 'shinobi-m5:character-99',
        mutate: (context) => context,
      },
      {
        name: 'deceased',
        governorId: CANDIDATE_IDS[0]!,
        mutate: (context) => withCharacters(context, context.characters.map((character) =>
          character.characterId === CANDIDATE_IDS[0] ? { ...character, status: 'deceased' } : character)),
      },
      {
        name: 'underage',
        governorId: CANDIDATE_IDS[0]!,
        mutate: (context) => withCharacters(context, context.characters.map((character) =>
          character.characterId === CANDIDATE_IDS[0]
            ? { ...character, birthMonthIndex: context.monthIndex - (M6_ADULT_AGE_MONTHS - 1) }
            : character)),
      },
      {
        name: 'no active clan membership',
        governorId: CANDIDATE_IDS[0]!,
        mutate: (context) => ({
          ...context,
          clanMemberships: context.clanMemberships.map((membership) =>
            membership.characterId === CANDIDATE_IDS[0] ? { ...membership, status: 'inactive' } : membership),
        }),
      },
      {
        name: 'outside parent and target provinces',
        governorId: CANDIDATE_IDS[7]!,
        mutate: (context) => context,
      },
    ];

    for (const testCase of ineligibleCases) {
      const context = testCase.mutate(makeContextForGovernorCheck(24));
      const attempt = playerFounding(context, RIVER_CROSSING, testCase.governorId);
      expectRejectionWithoutMutation(attempt.contextUsed, () => attempt.result, 'NO_ELIGIBLE_GOVERNOR');
    }

    // The actor itself cannot also be the governor, even via a delegated account.spend permission.
    const delegateActor = CANDIDATE_IDS[0]!;
    const delegationContext: VillageFoundingContext = {
      ...makeContextForGovernorCheck(24),
      delegations: [{
        officeId: 'shinobi-m3:office-authority-s1',
        grantorId: HOLDER_IDS[0]!,
        delegateId: delegateActor,
        permissions: [`account.spend:${S1}`],
        expiresMonthIndex: null,
      }],
    };
    const selfGovernor = playerFounding(delegationContext, RIVER_CROSSING, delegateActor, {
      actorCharacterId: delegateActor,
    });
    expectRejectionWithoutMutation(selfGovernor.contextUsed, () => selfGovernor.result, 'NO_ELIGIBLE_GOVERNOR');

    // NPC path: all candidates ineligible (only office holders remain) -> NO_ELIGIBLE_GOVERNOR.
    fc.assert(fc.property(
      fc.record({
        monthIndex: fc.integer({ min: 0, max: 5000 }),
        reason: fc.integer({ min: 0, max: 3 }),
      }),
      ({ monthIndex, reason }) => {
        const base = makeContextForGovernorCheck(monthIndex);
        const candidates = CANDIDATE_IDS;
        let characters = base.characters;
        let clanMemberships = base.clanMemberships;
        if (reason === 0) {
          characters = characters.map((character) =>
            candidates.includes(character.characterId) ? { ...character, status: 'deceased' } : character);
        } else if (reason === 1) {
          characters = characters.map((character) =>
            candidates.includes(character.characterId)
              ? { ...character, birthMonthIndex: monthIndex - (M6_ADULT_AGE_MONTHS - 1) }
              : character);
        } else if (reason === 2) {
          characters = characters.map((character) =>
            candidates.includes(character.characterId)
              ? { ...character, locationId: 'shinobi-m9:location-nowhere' }
              : character);
        } else {
          clanMemberships = clanMemberships.map((membership) =>
            candidates.includes(membership.characterId) ? { ...membership, status: 'inactive' } : membership);
        }
        const context: VillageFoundingContext = { ...base, characters, clanMemberships };
        const before = snapshot(context);
        const result = planNpcVillageFounding({ context, rng: fakeRng([0]).rng });
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.code).toBe('NO_ELIGIBLE_GOVERNOR');
        expect(snapshot(context)).toBe(before);
      },
    ), { numRuns: 60 });
  });

  it('property 7: population, stock, site, province-cap and total-cap failures reject atomically with the right codes', () => {
    // Parent below 600 population (and after-transfer below 400).
    fc.assert(fc.property(
      fc.record({
        parentPopulation: fc.integer({ min: 0, max: M6_FOUNDING_PARENT_MIN_POPULATION - 1 }),
        weights: fc.array(fc.integer({ min: 0, max: 100 }), { minLength: 5, maxLength: 5 }),
      }),
      ({ parentPopulation, weights }) => {
        const context = scenarioFromParts({
          monthIndex: 24,
          parentPopulation,
          parentCurrency: 24,
          parentFood: 40,
          otherPopulations: distribute(M6_INITIAL_TOTAL_POPULATION - parentPopulation, weights),
          otherCurrencies: [24, 24, 24, 24, 24],
          otherFood: 40,
          escrowCurrency: 0,
        });
        const attempt = playerFounding(context, RIVER_CROSSING, CANDIDATE_IDS[0]!);
        expectRejectionWithoutMutation(attempt.contextUsed, () => attempt.result, 'FOUNDING_POPULATION_TOO_LOW');
      },
    ), { numRuns: 80 });

    // Parent currency or food below the 12/12 cost.
    fc.assert(fc.property(
      fc.record({
        mode: fc.integer({ min: 0, max: 2 }),
        low: fc.integer({ min: 0, max: M6_FOUNDING_COST_CURRENCY - 1 }),
      }),
      ({ mode, low }) => {
        const spendCurrency = mode === 0 || mode === 2;
        const spendFood = mode === 1 || mode === 2;
        const parentCurrency = spendCurrency ? low : 24;
        const parentFood = spendFood ? low : 40;
        const context = scenarioFromParts({
          monthIndex: 24,
          parentPopulation: 1000,
          parentCurrency,
          parentFood,
          otherPopulations: [1000, 1000, 1000, 1000, 1000],
          otherCurrencies: distribute(M6_TOTAL_CURRENCY - parentCurrency, [1, 1, 1, 1, 1]),
          otherFood: 40,
          escrowCurrency: 0,
        });
        const attempt = playerFounding(context, RIVER_CROSSING, CANDIDATE_IDS[0]!);
        expectRejectionWithoutMutation(attempt.contextUsed, () => attempt.result, 'INSUFFICIENT_STOCK');
      },
    ), { numRuns: 80 });

    // Target province not adjacent to the parent province, or unknown.
    fc.assert(fc.property(
      fc.record({
        targetProvinceId: fc.constantFrom(P5, P6, P7, P8, 'shinobi-m9:province-x'),
      }),
      ({ targetProvinceId }) => {
        const context = makeContextForGovernorCheck(24);
        const attempt = playerFounding(context, targetProvinceId, CANDIDATE_IDS[0]!);
        expectRejectionWithoutMutation(attempt.contextUsed, () => attempt.result, 'FOUNDING_SITE_INVALID');
      },
    ), { numRuns: 20 });

    // Target province already has 2 settlements: province cap.
    const provinceCapContext = addExistingVillages(makeContextForGovernorCheck(24), [{
      serial: 1,
      parentSettlementId: S3,
      provinceId: RIVER_CROSSING,
    }]);
    const provinceCapAttempt = playerFounding(provinceCapContext, RIVER_CROSSING, CANDIDATE_IDS[0]!);
    expectRejectionWithoutMutation(provinceCapAttempt.contextUsed, () => provinceCapAttempt.result, 'PROVINCE_SETTLEMENT_CAP');

    // Total 10 settlements (6 frozen + 4 villages): total cap.
    const totalCapContext = addExistingVillages(makeContextForGovernorCheck(24), [
      { serial: 1, parentSettlementId: S6, provinceId: P7 },
      { serial: 2, parentSettlementId: S3, provinceId: P8 },
      { serial: 3, parentSettlementId: S2, provinceId: HIDDEN_LEAF },
      { serial: 4, parentSettlementId: S4, provinceId: P5 },
    ]);
    expect(totalCapContext.settlements).toHaveLength(M6_MAX_SETTLEMENTS);
    expect(totalCapContext.civics.villages).toHaveLength(M6_MAX_VILLAGES);
    const totalCapAttempt = playerFounding(totalCapContext, RIVER_CROSSING, CANDIDATE_IDS[0]!);
    expectRejectionWithoutMutation(totalCapAttempt.contextUsed, () => totalCapAttempt.result, 'SETTLEMENT_CAP');
    const totalCapNpc = planNpcVillageFounding({ context: totalCapContext, rng: fakeRng([0]).rng });
    expect(totalCapNpc.ok).toBe(false);
    if (!totalCapNpc.ok) expect(totalCapNpc.code).toBe('SETTLEMENT_CAP');
  });

  it('property 8: demand/probability gates apply only to NPC; cost/caps/permission apply to both; ties resolve by stable ID', () => {
    // (a) Demand thresholds exist only on the NPC path.
    fc.assert(fc.property(
      fc.record({
        mode: fc.integer({ min: 0, max: 2 }),
        value: fc.integer({ min: 0, max: 100 }),
        monthIndex: fc.integer({ min: 0, max: 5000 }),
      }),
      ({ mode, value, monthIndex }) => {
        const parentPopulation = mode === 0 ? M6_FOUNDING_PARENT_MIN_POPULATION + (value % 100) : 1000;
        const parentCurrency = mode === 1 ? M6_FOUNDING_COST_CURRENCY + (value % 2) : 24;
        const parentFood = mode === 2 ? M6_FOUNDING_COST_FOOD + (value % 18) : 40;
        if (mode === 0) expect(parentPopulation).toBeLessThan(M6_NPC_FOUNDING_PARENT_MIN_POPULATION);
        if (mode === 1) expect(parentCurrency).toBeLessThan(M6_NPC_FOUNDING_PARENT_MIN_CURRENCY);
        if (mode === 2) expect(parentFood).toBeLessThan(M6_NPC_FOUNDING_PARENT_MIN_FOOD);
        const context = scenarioFromParts({
          monthIndex,
          parentPopulation,
          parentCurrency,
          parentFood,
          otherPopulations: [1000, 1000, 1000, 1000, 1000],
          otherCurrencies: distribute(M6_TOTAL_CURRENCY - parentCurrency, [1, 1, 1, 1, 1]),
          otherFood: M6_NPC_FOUNDING_PARENT_MIN_FOOD - 1,
          escrowCurrency: 0,
        });
        const playerAttempt = playerFounding(context, RIVER_CROSSING, CANDIDATE_IDS[0]!);
        expect(playerAttempt.result.ok).toBe(true);
        const rng = fakeRng([0]);
        const npcAttempt = planNpcVillageFounding({ context, rng: rng.rng });
        expect(npcAttempt.ok).toBe(false);
        if (!npcAttempt.ok) expect(npcAttempt.code).toBe('NPC_FOUNDING_NOT_ELIGIBLE');
        expect(rng.calls).toHaveLength(0);
      },
    ), { numRuns: 60 });

    // (b) Probability gate and per-qualified-candidate draw order on the NPC path.
    fc.assert(fc.property(
      fc.record({
        roll: fc.integer({ min: 0, max: 9999 }),
        monthIndex: fc.integer({ min: 0, max: 5000 }),
      }),
      ({ roll, monthIndex }) => {
        // Only S1 meets the NPC demand thresholds, so exactly one draw happens.
        const context = scenarioFromParts({
          monthIndex,
          parentPopulation: 1000,
          parentCurrency: 24,
          parentFood: 40,
          otherPopulations: [1000, 1000, 1000, 1000, 1000],
          otherCurrencies: [24, 24, 24, 24, 24],
          otherFood: M6_NPC_FOUNDING_PARENT_MIN_FOOD - 1,
          escrowCurrency: 0,
        });
        const rng = fakeRng([roll]);
        const npcAttempt = planNpcVillageFounding({ context, rng: rng.rng });
        expect(npcAttempt.ok).toBe(roll < M6_NPC_FOUNDING_BP);
        expect(rng.calls).toHaveLength(1);
        expect(rng.calls[0]).toEqual({ streamName: M6_RNG_STREAMS.village, maxExclusive: 10000 });
        if (npcAttempt.ok) {
          expect(npcAttempt.trigger).toBe('emergence');
          expect(npcAttempt.events[0]!.budgetClass).toBe('village_monthly');
          if (npcAttempt.events[0]!.type === 'village_founded') {
            expect(npcAttempt.events[0]!.payload.trigger).toBe('emergence');
          }
        } else {
          expect(npcAttempt.code).toBe('FOUNDING_CHANCE_FAILED');
        }
        // The player path never draws from RNG and succeeds regardless of the roll.
        const playerAttempt = playerFounding(context, RIVER_CROSSING, CANDIDATE_IDS[0]!);
        expect(playerAttempt.result.ok).toBe(true);
      },
    ), { numRuns: 60 });

    // Non-vacuous probability-boundary witnesses: both below and at/above the BP threshold.
    for (const roll of [0, M6_NPC_FOUNDING_BP - 1, M6_NPC_FOUNDING_BP, 9999]) {
      const boundaryContext = setSettlementFood(
        makeBaseContext({ monthIndex: 24 }),
        [S2, S3, S4, S5, S6],
        M6_NPC_FOUNDING_PARENT_MIN_FOOD - 1,
      );
      const boundaryRng = fakeRng([roll]);
      const boundaryResult = planNpcVillageFounding({ context: boundaryContext, rng: boundaryRng.rng });
      expect(boundaryResult.ok).toBe(roll < M6_NPC_FOUNDING_BP);
      expect(boundaryRng.calls).toEqual([{ streamName: M6_RNG_STREAMS.village, maxExclusive: 10000 }]);
      if (!boundaryResult.ok) expect(boundaryResult.code).toBe('FOUNDING_CHANCE_FAILED');
    }

    fc.assert(fc.property(
      fc.record({ failCount: fc.integer({ min: 0, max: 3 }) }),
      ({ failCount }) => {
        // Exactly two demand-qualified parents (S1 and S2) in stable ID order.
        const context = setSettlementFood(
          makeBaseContext({ monthIndex: 24 }),
          [S3, S4, S5, S6],
          M6_NPC_FOUNDING_PARENT_MIN_FOOD - 1,
        );
        const rolls = [...Array.from({ length: failCount }, () => 9999), 0];
        const rng = fakeRng(rolls);
        const result = planNpcVillageFounding({ context, rng: rng.rng });
        if (failCount === 0) {
          expect(result.ok).toBe(true);
          if (result.ok) expect(result.patch.village.parentSettlementId).toBe(S1);
          expect(rng.calls).toHaveLength(1);
        } else if (failCount === 1) {
          expect(result.ok).toBe(true);
          if (result.ok) expect(result.patch.village.parentSettlementId).toBe(S2);
          expect(rng.calls).toHaveLength(2);
        } else {
          expect(result.ok).toBe(false);
          if (!result.ok) expect(result.code).toBe('FOUNDING_CHANCE_FAILED');
          expect(rng.calls).toHaveLength(2);
        }
      },
    ), { numRuns: 10 });

    // An ineligible first candidate is never drawn from: cooldown skips it before RNG.
    const cooldownBase = makeBaseContext({
      monthIndex: 24,
      parentCooldowns: [{ settlementId: S1, untilMonthIndex: 25 }],
    });
    const cooldownRng = fakeRng([0]);
    const cooldownNpc = planNpcVillageFounding({ context: cooldownBase, rng: cooldownRng.rng });
    expect(cooldownNpc.ok).toBe(true);
    if (cooldownNpc.ok) expect(cooldownNpc.patch.village.parentSettlementId).toBe(S2);
    expect(cooldownRng.calls).toHaveLength(1);

    // (c) Shared core: identical request gives identical patch/operations on both paths.
    const sharedContext = makeBaseContext({ monthIndex: 24 });
    const sharedPlayer = playerFounding(sharedContext, RIVER_CROSSING, CANDIDATE_IDS[0]!);
    const sharedNpc = planNpcVillageFounding({ context: sharedContext, rng: fakeRng([0]).rng });
    expect(sharedPlayer.result.ok).toBe(true);
    expect(sharedNpc.ok).toBe(true);
    if (sharedPlayer.result.ok && sharedNpc.ok) {
      expect(sharedNpc.patch).toEqual(sharedPlayer.result.patch);
      expect(sharedNpc.economyOperations).toEqual(sharedPlayer.result.economyOperations);
      const normalizeEvents = (events: readonly (typeof sharedNpc.events)[number][]) => events.map((event) =>
        event.type === 'village_founded'
          ? {
              ...event,
              budgetClass: 'normalized',
              payload: { ...event.payload, trigger: 'normalized' },
            }
          : event);
      expect(normalizeEvents(sharedNpc.events)).toEqual(normalizeEvents(sharedPlayer.result.events));
    }

    // (d) Cost: player insufficient stock, and NPC insufficient stock under injected rules.
    const playerStockContext = scenarioFromParts({
      monthIndex: 24,
      parentPopulation: 1000,
      parentCurrency: 2,
      parentFood: 40,
      otherPopulations: [1000, 1000, 1000, 1000, 1000],
      otherCurrencies: [2, 2, 2, 2, 2],
      otherFood: 40,
      escrowCurrency: M6_TOTAL_CURRENCY - 12,
    });
    const playerStockAttempt = playerFounding(playerStockContext, RIVER_CROSSING, CANDIDATE_IDS[0]!);
    expectRejectionWithoutMutation(playerStockAttempt.contextUsed, () => playerStockAttempt.result, 'INSUFFICIENT_STOCK');
    const costRules = makeRules({
      npcParentMinCurrency: M6_FOUNDING_COST_CURRENCY - 2,
      npcParentMinFood: M6_FOUNDING_COST_FOOD - 2,
      npcParentMinPopulation: M6_FOUNDING_PARENT_MIN_POPULATION,
    });
    const npcCostBase = scenarioFromParts({
      monthIndex: 24,
      parentPopulation: 1000,
      parentCurrency: M6_FOUNDING_COST_CURRENCY - 2,
      parentFood: 40,
      otherPopulations: [1000, 1000, 1000, 1000, 1000],
      otherCurrencies: [10, 10, 10, 10, 10],
      otherFood: 40,
      escrowCurrency: M6_TOTAL_CURRENCY - 60,
    });
    const npcCostContext: VillageFoundingContext = {
      ...npcCostBase,
      rules: costRules,
    };
    const frozenPlayerOnNpcCost = playerFounding(npcCostContext, RIVER_CROSSING, CANDIDATE_IDS[0]!);
    expectRejectionWithoutMutation(
      frozenPlayerOnNpcCost.contextUsed,
      () => frozenPlayerOnNpcCost.result,
      'INSUFFICIENT_STOCK',
    );
    const npcStockRng = fakeRng([0]);
    const npcStock = planNpcVillageFounding({ context: npcCostContext, rng: npcStockRng.rng });
    expect(npcStock.ok).toBe(false);
    if (!npcStock.ok) expect(npcStock.code).toBe('INSUFFICIENT_STOCK');
    expect(npcStockRng.calls).toHaveLength(0);

    // (e) Caps apply to both paths: a full adjacent province and total cap.
    const fullAdjacentContext = setSettlementFood(
      addExistingVillages(makeContextForGovernorCheck(24), [
        { serial: 1, parentSettlementId: S3, provinceId: RIVER_CROSSING },
        { serial: 2, parentSettlementId: S2, provinceId: TRAINING_GROUND },
        { serial: 3, parentSettlementId: S5, provinceId: P4 },
      ]),
      [S2, S3, S4, S5, S6],
      M6_NPC_FOUNDING_PARENT_MIN_FOOD - 1,
    );
    const fullAdjacentPlayer = playerFounding(fullAdjacentContext, RIVER_CROSSING, CANDIDATE_IDS[0]!);
    expectRejectionWithoutMutation(fullAdjacentPlayer.contextUsed, () => fullAdjacentPlayer.result, 'PROVINCE_SETTLEMENT_CAP');
    const fullAdjacentRng = fakeRng([0]);
    const fullAdjacentNpc = planNpcVillageFounding({ context: fullAdjacentContext, rng: fullAdjacentRng.rng });
    expect(fullAdjacentNpc.ok).toBe(false);
    if (!fullAdjacentNpc.ok) expect(fullAdjacentNpc.code).toBe('PROVINCE_SETTLEMENT_CAP');
    expect(fullAdjacentRng.calls).toHaveLength(0);

    // (f) Permission: player needs account.spend:<parent> and location = target province; NPC needs a living authority holder.
    const baseForPermission = makeContextForGovernorCheck(24);
    const noPermission = playerFounding(baseForPermission, RIVER_CROSSING, CANDIDATE_IDS[1]!, {
      actorCharacterId: CANDIDATE_IDS[0]!,
    });
    expectRejectionWithoutMutation(noPermission.contextUsed, () => noPermission.result, 'OFFICE_PERMISSION_DENIED');
    const wrongLocationInput: PlayerVillageFoundingInput = {
      context: baseForPermission,
      actingCharacterId: HOLDER_IDS[0]!,
      parentSettlementId: S1,
      provinceId: RIVER_CROSSING,
      governorCharacterId: CANDIDATE_IDS[0]!,
      commandExecutionId: null,
    };
    expectRejectionWithoutMutation(
      baseForPermission,
      () => planPlayerVillageFounding(wrongLocationInput),
      'LOCATION_NOT_ALLOWED',
    );

    fc.assert(fc.property(
      fc.record({ expiresDelta: fc.integer({ min: -20, max: 20 }), monthIndex: fc.integer({ min: 0, max: 5000 }) }),
      ({ expiresDelta, monthIndex }) => {
        const base = makeContextForGovernorCheck(monthIndex);
        const delegation: VillageDelegation = {
          officeId: 'shinobi-m3:office-authority-s1',
          grantorId: HOLDER_IDS[0]!,
          delegateId: CANDIDATE_IDS[0]!,
          permissions: [`account.spend:${S1}`],
          expiresMonthIndex: monthIndex + expiresDelta,
        };
        const context: VillageFoundingContext = { ...base, delegations: [delegation] };
        const attempt = playerFounding(context, RIVER_CROSSING, CANDIDATE_IDS[1]!, {
          actorCharacterId: CANDIDATE_IDS[0]!,
        });
        if (expiresDelta >= 0) {
          expect(attempt.result.ok).toBe(true);
        } else {
          expectRejectionWithoutMutation(attempt.contextUsed, () => attempt.result, 'OFFICE_PERMISSION_DENIED');
        }
      },
    ), { numRuns: 60 });

    fc.assert(fc.property(
      fc.record({ mode: fc.integer({ min: 0, max: 1 }), monthIndex: fc.integer({ min: 0, max: 5000 }) }),
      ({ mode, monthIndex }) => {
        const base = makeContextForGovernorCheck(monthIndex);
        const context: VillageFoundingContext = mode === 0
          ? {
              ...base,
              characters: base.characters.map((character) =>
                HOLDER_IDS.includes(character.characterId) ? { ...character, status: 'deceased' } : character),
            }
          : {
              ...base,
              offices: base.offices.map((office) => ({ ...office, holderId: null })),
            };
        const rng = fakeRng([0]);
        const before = snapshot(context);
        const result = planNpcVillageFounding({ context, rng: rng.rng });
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.code).toBe('OFFICE_PERMISSION_DENIED');
        expect(rng.calls).toHaveLength(0);
        expect(snapshot(context)).toBe(before);
      },
    ), { numRuns: 40 });

    // (g) Stable ID tie-breaking: target province by (count, id), governor by smallest character id, order independent.
    const tieContext = makeBaseContext({ monthIndex: 24 });
    const tieResult = planNpcVillageFounding({ context: tieContext, rng: fakeRng([0]).rng });
    expect(tieResult.ok).toBe(true);
    if (tieResult.ok) {
      // Three adjacent provinces all have one settlement: lowest province ID wins.
      expect(tieResult.patch.village.provinceId).toBe(RIVER_CROSSING);
      // Two eligible candidates (hidden-leaf and river-crossing): lowest character ID wins.
      expect(tieResult.patch.village.governorCharacterId).toBe(CANDIDATE_IDS[0]);
    }
    fc.assert(fc.property(
      fc.record({
        settlementsOrder: fc.shuffledSubarray([...FROZEN_IDS], { minLength: FROZEN_IDS.length, maxLength: FROZEN_IDS.length }),
        charactersOrder: fc.shuffledSubarray(
          [...HOLDER_IDS, ...CANDIDATE_IDS],
          { minLength: HOLDER_IDS.length + CANDIDATE_IDS.length, maxLength: HOLDER_IDS.length + CANDIDATE_IDS.length },
        ),
      }),
      ({ settlementsOrder, charactersOrder }) => {
        const characterById = new Map(makeDefaultCharacters(24).map((character) => [character.characterId, character]));
        const shuffled: VillageFoundingContext = {
          ...tieContext,
          settlements: settlementsOrder.map((id) => tieContext.settlements.find((settlement) => settlement.settlementId === id)!),
          characters: charactersOrder.map((id) => characterById.get(id)!),
          offices: [...tieContext.offices].reverse(),
          clanMemberships: [...tieContext.clanMemberships].reverse(),
          nations: [...tieContext.nations].reverse(),
        };
        const result = planNpcVillageFounding({ context: shuffled, rng: fakeRng([0]).rng });
        expect(result.ok).toBe(true);
        if (result.ok && tieResult.ok) {
          expect(result.patch).toEqual(tieResult.patch);
          expect(result.events).toEqual(tieResult.events);
        }
      },
    ), { numRuns: 40 });
  });
});

function makeContextForGovernorCheck(monthIndex: number): VillageFoundingContext {
  return freezeContextForTest(makeBaseContext({ monthIndex }));
}
