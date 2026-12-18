import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import {
  CIVICS_BLUEPRINT_IDS,
  CIVICS_BLUEPRINT_SLOT_IDS,
  CIVICS_INITIAL_KNOWLEDGE_IDS,
  CIVICS_KNOWLEDGE_IDS,
  type CivicsBlueprintId,
  type CivicsInstitution,
  type CivicsKnowledge,
  type CivicsKnowledgeId,
} from '../../../src/simulation/civics/types';
import { M6_CONTENT_RULES, m6Content } from '../../../src/simulation/core/m6Content';
import { M6_MAX_INSTITUTIONS } from '../../../src/simulation/core/m6Types';
import { formatSequenceId } from '../../../src/simulation/core/ids';
import { M6_RNG_STREAMS } from '../../../src/simulation/civics/streams';
import {
  CIVICS_RESOURCE_IDS,
  resolveInstitutionEconomyMonth,
  type CivicsBlueprintEffectContent,
  type CivicsBlueprintResourceCost,
  type CivicsEconomyOperation,
  type CivicsAccountProjection,
} from '../../../src/simulation/civics/economyEffects';
import {
  foundInstitution,
  resolveInstitutionEmergence,
  resolveInstitutionMonthly,
  type CivicsCharacterProjection,
  type CivicsInstitutionBlueprintContent,
  type CivicsInstitutionEventDraft,
  type CivicsInstitutionRuleConfig,
  type CivicsNationProjection,
  type CivicsOfficeHolderProjection,
  type CivicsRngSource,
  type CivicsSettlementProjection,
} from '../../../src/simulation/civics/institutions';

const CONTENT = m6Content();
const BLUEPRINTS = CONTENT.blueprints();
const KNOWLEDGE_ENTRIES = CONTENT.knowledgeEntries();
const BLUEPRINT_BY_ID = new Map<string, CivicsInstitutionBlueprintContent>(
  BLUEPRINTS.map((blueprint) => [blueprint.blueprintId, blueprint]),
);
const RULES: CivicsInstitutionRuleConfig = {
  emergenceBP: M6_CONTENT_RULES.emergenceBP,
  maxNpcInstitutionFoundingsPerMonth: M6_CONTENT_RULES.maxNpcInstitutionFoundingsPerMonth,
  adultAgeMonths: M6_CONTENT_RULES.adultAgeMonths,
  maxInstitutions: M6_MAX_INSTITUTIONS,
  unpaidMonthsToDecline: M6_CONTENT_RULES.blueprintLifecycle.unpaidMonthsToDecline,
  vacantMonthsToDissolve: M6_CONTENT_RULES.blueprintLifecycle.vacantMonthsToDissolve,
  decliningMonthsToDissolve: M6_CONTENT_RULES.blueprintLifecycle.decliningMonthsToDissolve,
};
const FOOD = CIVICS_RESOURCE_IDS.food;
const MATERIALS = CIVICS_RESOURCE_IDS.materials;
const CURRENCY = CIVICS_RESOURCE_IDS.currency;

const S1 = 'shinobi-m3:settlement-s1';
const S2 = 'shinobi-m3:settlement-s2';
const S3 = 'shinobi-m3:settlement-s3';
const S4 = 'shinobi-m3:settlement-s4';
const S5 = 'shinobi-m3:settlement-s5';
const S6 = 'shinobi-m3:settlement-s6';
const P1 = 'shinobi-m1:location-hidden-leaf';
const P2 = 'shinobi-m1:location-river-crossing';
const P3 = 'shinobi-m1:location-training-ground';
const P4 = 'shinobi-m3:province-p4';
const P5 = 'shinobi-m3:province-p5';
const P6 = 'shinobi-m3:province-p6';
const NATION_1 = formatSequenceId('nation', 1);
const NATION_2 = formatSequenceId('nation', 2);
const BLUEPRINT = {
  granary: 'shinobi-m6:blueprint-granary',
  workshop: 'shinobi-m6:blueprint-workshop',
  academy: 'shinobi-m6:blueprint-academy',
  archive: 'shinobi-m6:blueprint-archive',
  garrison: 'shinobi-m6:blueprint-garrison',
  council: 'shinobi-m6:blueprint-council',
} as const satisfies Record<string, CivicsBlueprintId>;

const SETTLEMENT_PROVINCES: readonly { readonly settlementId: string; readonly provinceId: string; readonly nationId: string }[] = [
  { settlementId: S1, provinceId: P1, nationId: NATION_1 },
  { settlementId: S2, provinceId: P2, nationId: NATION_1 },
  { settlementId: S3, provinceId: P3, nationId: NATION_1 },
  { settlementId: S4, provinceId: P4, nationId: NATION_2 },
  { settlementId: S5, provinceId: P5, nationId: NATION_2 },
  { settlementId: S6, provinceId: P6, nationId: NATION_2 },
];
const SETTLEMENT_IDS = SETTLEMENT_PROVINCES.map((entry) => entry.settlementId);

function fixtureSettlements(): CivicsSettlementProjection[] {
  return SETTLEMENT_PROVINCES.map((entry) => ({ ...entry }));
}

function fixtureNations(): CivicsNationProjection[] {
  return [
    { nationId: NATION_1, capitalSettlementId: S1, legitimacyBP: 6000, atWar: false },
    { nationId: NATION_2, capitalSettlementId: S4, legitimacyBP: 6000, atWar: false },
  ];
}

function fixtureCharacters(): CivicsCharacterProjection[] {
  return SETTLEMENT_PROVINCES.flatMap((entry, index) =>
    [1, 2, 3].map((n) => ({
      characterId: `character-${index * 3 + n}`,
      alive: true,
      ageMonths: 300,
      locationId: entry.provinceId,
      imprisoned: false,
    })),
  );
}

function officeHolderFor(settlementId: string): string {
  const index = SETTLEMENT_PROVINCES.findIndex((entry) => entry.settlementId === settlementId);
  if (index < 0) throw new Error(`No fixture settlement ${settlementId}`);
  return `character-${index * 3 + 1}`;
}

function fixtureOfficeHolders(): CivicsOfficeHolderProjection[] {
  return SETTLEMENT_PROVINCES.map((entry) => ({
    settlementId: entry.settlementId,
    holderCharacterId: officeHolderFor(entry.settlementId),
  }));
}

function fixtureAccounts(overrides: Readonly<Record<string, number>> = {}, defaultBalance = 100): CivicsAccountProjection[] {
  return SETTLEMENT_PROVINCES.flatMap((entry) => [
    { settlementId: entry.settlementId, resourceId: FOOD as typeof FOOD, balance: overrides[`${entry.settlementId}|food`] ?? defaultBalance },
    { settlementId: entry.settlementId, resourceId: MATERIALS as typeof MATERIALS, balance: overrides[`${entry.settlementId}|materials`] ?? defaultBalance },
    { settlementId: entry.settlementId, resourceId: CURRENCY as typeof CURRENCY, balance: 0 },
  ]);
}

function fixtureKnowledge(known: readonly CivicsKnowledgeId[] = CIVICS_INITIAL_KNOWLEDGE_IDS): CivicsKnowledge[] {
  const knownSet = new Set<string>(known);
  return CIVICS_KNOWLEDGE_IDS.map((knowledgeId) => ({
    knowledgeId,
    status: knownSet.has(knowledgeId) ? 'known' : 'unknown',
    inventedMonthIndex: knownSet.has(knowledgeId) ? 0 : null,
    inventorId: knownSet.has(knowledgeId) ? 'character-1' : null,
    carrierIds: [],
    archivedInInstitutionId: null,
  } satisfies CivicsKnowledge));
}

interface FixtureWorld {
  readonly settlements: CivicsSettlementProjection[];
  readonly nations: CivicsNationProjection[];
  readonly characters: CivicsCharacterProjection[];
  readonly officeHolders: CivicsOfficeHolderProjection[];
  readonly accounts: CivicsAccountProjection[];
  readonly knowledge: CivicsKnowledge[];
}

function fixtureWorld(overrides: Partial<FixtureWorld> = {}): FixtureWorld {
  return {
    settlements: fixtureSettlements(),
    nations: fixtureNations(),
    characters: fixtureCharacters(),
    officeHolders: fixtureOfficeHolders(),
    accounts: fixtureAccounts(),
    knowledge: fixtureKnowledge(),
    ...overrides,
  };
}

function makeInstitution(
  blueprintId: CivicsBlueprintId,
  settlementId: string,
  serial: number,
  overrides: Partial<CivicsInstitution> = {},
): CivicsInstitution {
  const blueprint = BLUEPRINT_BY_ID.get(blueprintId);
  if (!blueprint) throw new Error(`Missing blueprint ${blueprintId}`);
  const roles = Object.fromEntries(blueprint.roleSlots.map((slotId) => [slotId, null])) as Record<string, string | null>;
  return {
    institutionId: formatSequenceId('institution', serial),
    blueprintId,
    settlementId,
    status: 'active',
    foundedMonthIndex: 0,
    roles,
    unpaidMonths: 0,
    vacantMonths: 0,
    decliningMonths: 0,
    ...overrides,
  };
}

const six = <T>(arb: fc.Arbitrary<T>): fc.Arbitrary<T[]> => fc.array(arb, { minLength: 6, maxLength: 6 });
type Sample<A> = A extends fc.Arbitrary<infer T> ? T : never;

const costArb: fc.Arbitrary<CivicsBlueprintResourceCost> = fc.record({
  food: fc.integer({ min: 0, max: 15 }),
  materials: fc.integer({ min: 0, max: 15 }),
});
const upkeepArb: fc.Arbitrary<CivicsBlueprintResourceCost> = fc.record({
  food: fc.integer({ min: 0, max: 5 }),
  materials: fc.integer({ min: 0, max: 5 }),
});
const effectArb: fc.Arbitrary<CivicsBlueprintEffectContent> = fc.oneof(
  fc.record({ kind: fc.constant('host_food_per_month' as const), amount: fc.integer({ min: 1, max: 5 }) }),
  fc.record({ kind: fc.constant('host_materials_per_month' as const), amount: fc.integer({ min: 1, max: 5 }) }),
  fc.record({ kind: fc.constant('war_strength' as const), amount: fc.integer({ min: 1, max: 5 }) }),
);

function syntheticBlueprints(
  costs: readonly CivicsBlueprintResourceCost[],
  upkeeps: readonly CivicsBlueprintResourceCost[],
  effects: readonly CivicsBlueprintEffectContent[],
): CivicsInstitutionBlueprintContent[] {
  return CIVICS_BLUEPRINT_IDS.map((blueprintId, index) => ({
    blueprintId,
    roleSlots: [...CIVICS_BLUEPRINT_SLOT_IDS[blueprintId]],
    buildCost: costs[index]!,
    upkeep: upkeeps[index]!,
    effect: effects[index]!,
    emergence: { kind: 'host_food_at_least', minimumFood: 0 },
    requiredKnowledgeId: null,
  }));
}

function statusEventsOf(events: readonly CivicsInstitutionEventDraft[]) {
  return events.filter((event) => event.type === 'institution_status_changed');
}

function roleEventsOf(events: readonly CivicsInstitutionEventDraft[]) {
  return events.filter((event) => event.type === 'institution_role_changed');
}

function applyConsumption(
  accounts: readonly CivicsAccountProjection[],
  operations: readonly CivicsEconomyOperation[],
): Map<string, number> {
  const balances = new Map<string, number>();
  for (const account of accounts) balances.set(`${account.settlementId}|${account.resourceId}`, account.balance);
  for (const operation of operations) {
    if (operation.kind !== 'consumption') continue;
    const key = `${operation.settlementId}|${operation.resourceId}`;
    balances.set(key, (balances.get(key) ?? 0) - operation.amount);
  }
  return balances;
}

function allRoleHolders(institutions: readonly CivicsInstitution[]): string[] {
  const holders: string[] = [];
  for (const institution of institutions) {
    for (const holder of Object.values(institution.roles)) {
      if (holder !== null) holders.push(holder);
    }
  }
  return holders;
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

function countEligibleInProvince(
  characters: readonly CivicsCharacterProjection[],
  provinceId: string,
  rules: CivicsInstitutionRuleConfig,
  excluded: ReadonlySet<string>,
): number {
  return characters.filter((character) =>
    !excluded.has(character.characterId) && isRoleEligible(character, provinceId, rules)).length;
}

function demandHolds(
  blueprint: CivicsInstitutionBlueprintContent,
  details: {
    readonly settlement: CivicsSettlementProjection;
    readonly foodBalance: number;
    readonly materialsBalance: number;
    readonly knowledgeState: readonly CivicsKnowledge[];
    readonly institutions: readonly CivicsInstitution[];
    readonly characters: readonly CivicsCharacterProjection[];
    readonly nations: readonly CivicsNationProjection[];
    readonly rules: CivicsInstitutionRuleConfig;
  },
): boolean {
  const emergence = blueprint.emergence;
  if (emergence.kind === 'host_food_at_least') return details.foodBalance >= emergence.minimumFood;
  if (emergence.kind === 'host_materials_at_most') return details.materialsBalance <= emergence.maximumMaterials;
  if (emergence.kind === 'province_scholars_and_materials') {
    const excluded = new Set<string>();
    for (const institution of details.institutions) {
      for (const holder of Object.values(institution.roles)) if (holder !== null) excluded.add(holder);
    }
    return countEligibleInProvince(details.characters, details.settlement.provinceId, details.rules, excluded) >= emergence.minimumScholars
      && details.materialsBalance >= emergence.minimumMaterials;
  }
  if (emergence.kind === 'active_academy_and_low_carrier_knowledge') {
    const hasActiveAcademy = details.institutions.some((institution) =>
      institution.settlementId === details.settlement.settlementId
      && institution.status === 'active'
      && BLUEPRINT_BY_ID.get(institution.blueprintId)?.effect.kind === 'research_and_transmission');
    const hasLowCarrierKnown = details.knowledgeState.some((entry) =>
      entry.status === 'known' && entry.carrierIds.length <= emergence.maximumCarriers);
    return hasActiveAcademy && hasLowCarrierKnown;
  }
  if (emergence.kind === 'at_war_or_legitimacy_below') {
    const nation = details.nations.find((candidate) => candidate.nationId === details.settlement.nationId);
    return nation !== undefined && (nation.atWar || nation.legitimacyBP < emergence.legitimacyBelowBP);
  }
  const nation = details.nations.find((candidate) => candidate.nationId === details.settlement.nationId);
  return nation !== undefined
    && nation.capitalSettlementId === details.settlement.settlementId
    && nation.legitimacyBP < emergence.legitimacyBelowBP;
}

describe('property 1: one non-dissolved institution per (settlement, blueprint)', () => {
  it('keeps pairs unique across arbitrary founding sequences and rejects duplicate attempts', () => {
    const requestArb = fc.record({
      settlementId: fc.constantFrom(S1, S2, S3, S4),
      blueprintId: fc.constantFrom(...CIVICS_BLUEPRINT_IDS),
    });
    const sequenceArb = fc.array(requestArb, { maxLength: 24 });
    const world = fixtureWorld();
    const holders = new Map(world.officeHolders.map((entry) => [entry.settlementId, entry.holderCharacterId]));

    fc.assert(fc.property(sequenceArb, (requests) => {
      let institutions: CivicsInstitution[] = [];
      let nextInstitutionSerial = 1;
      for (const request of requests) {
        const existed = institutions.some((institution) =>
          institution.settlementId === request.settlementId && institution.blueprintId === request.blueprintId);
        const result = foundInstitution({
          monthIndex: 1,
          institutions,
          nextInstitutionSerial,
          blueprints: BLUEPRINTS,
          knowledge: world.knowledge,
          settlements: world.settlements,
          nations: world.nations,
          characters: world.characters,
          officeHolders: world.officeHolders,
          accounts: world.accounts,
          rules: RULES,
          controlledCharacterId: null,
          request: {
            ...request,
            founderCharacterId: holders.get(request.settlementId)!,
            trigger: 'player',
          },
        });
        if (existed) {
          expect(result.ok).toBe(false);
          if (!result.ok) expect(result.code).toBe('INSTITUTION_EXISTS');
        } else {
          expect(result.ok).toBe(true);
          if (result.ok) {
            institutions = [...result.patch.institutions];
            nextInstitutionSerial = result.patch.nextInstitutionSerial;
          }
        }
        const pairs = institutions.map((institution) => `${institution.settlementId}|${institution.blueprintId}`);
        expect(new Set(pairs).size).toBe(pairs.length);
      }
    }), { seed: 20261217, numRuns: 60 });

    const sampled = fc.sample(sequenceArb, { numRuns: 80, seed: 20261217 });
    expect(sampled.some((requests) => new Set(requests.map((request) => `${request.settlementId}|${request.blueprintId}`)).size < requests.length)).toBe(true);

    // Deterministic witness: the same (settlement, blueprint) pair requested twice.
    const duplicateRequests = [
      { settlementId: S1, blueprintId: BLUEPRINT.granary },
      { settlementId: S1, blueprintId: BLUEPRINT.granary },
    ];
    expect(new Set(duplicateRequests.map((request) => `${request.settlementId}|${request.blueprintId}`)).size)
      .toBeLessThan(duplicateRequests.length);
  });
});

describe('property 2: unpaid upkeep never partially deducts', () => {
  it('leaves a settlement with insufficient balance untouched and marks the institution unpaid', () => {
    const arb = fc.record({
      upkeeps: six(upkeepArb),
      foodBalances: six(fc.integer({ min: 0, max: 12 })),
      materialBalances: six(fc.integer({ min: 0, max: 12 })),
      unpaidBefore: six(fc.integer({ min: 0, max: 4 })),
    });
    const constantEffects: CivicsBlueprintEffectContent[] = CIVICS_BLUEPRINT_IDS.map(() => ({
      kind: 'host_food_per_month',
      amount: 1,
    }));
    const constantCosts: CivicsBlueprintResourceCost[] = CIVICS_BLUEPRINT_IDS.map(() => ({ food: 0, materials: 0 }));

    fc.assert(fc.property(arb, (input) => {
      const blueprints = syntheticBlueprints(constantCosts, input.upkeeps, constantEffects);
      const institutions = CIVICS_BLUEPRINT_IDS.map((blueprintId, index) =>
        makeInstitution(blueprintId, SETTLEMENT_IDS[index]!, index + 1, { unpaidMonths: input.unpaidBefore[index]! }));
      const accounts: CivicsAccountProjection[] = SETTLEMENT_IDS.flatMap((settlementId, index) => [
        { settlementId, resourceId: FOOD as typeof FOOD, balance: input.foodBalances[index]! },
        { settlementId, resourceId: MATERIALS as typeof MATERIALS, balance: input.materialBalances[index]! },
        { settlementId, resourceId: CURRENCY as typeof CURRENCY, balance: 0 },
      ]);
      const result = resolveInstitutionEconomyMonth({
        institutions,
        blueprints,
        knowledgeState: fixtureKnowledge(),
        knowledgeEntries: KNOWLEDGE_ENTRIES,
        accounts,
      });
      const balancesAfter = applyConsumption(accounts, result.economy);
      for (const [key, balance] of balancesAfter) expect(balance, key).toBeGreaterThanOrEqual(0);

      const outputById = new Map(result.patch.institutions.map((institution) => [institution.institutionId, institution]));
      for (let index = 0; index < CIVICS_BLUEPRINT_IDS.length; index += 1) {
        const settlementId = SETTLEMENT_IDS[index]!;
        const institutionId = formatSequenceId('institution', index + 1);
        const output = outputById.get(institutionId)!;
        const upkeep = input.upkeeps[index]!;
        const paid = input.foodBalances[index]! >= upkeep.food && input.materialBalances[index]! >= upkeep.materials;
        const consumption = result.economy.filter((operation) =>
          operation.kind === 'consumption' && operation.settlementId === settlementId);
        if (paid) {
          expect(output.unpaidMonths).toBe(0);
          const foodConsumption = consumption.find((operation) => operation.resourceId === FOOD);
          expect(foodConsumption?.amount ?? 0).toBe(upkeep.food);
          const materialConsumption = consumption.find((operation) => operation.resourceId === MATERIALS);
          expect(materialConsumption?.amount ?? 0).toBe(upkeep.materials);
        } else {
          expect(output.unpaidMonths).toBe(input.unpaidBefore[index]! + 1);
          expect(consumption).toEqual([]);
        }
      }
    }), { seed: 20261217, numRuns: 120 });

    const sampled = fc.sample(arb, { numRuns: 200, seed: 20261217 });
    expect(sampled.some((input) => input.upkeeps.some((upkeep, index) =>
      upkeep.materials > 0
      && input.foodBalances[index]! >= upkeep.food
      && input.materialBalances[index]! < upkeep.materials))).toBe(true);
    expect(sampled.some((input) => input.upkeeps.some((upkeep, index) =>
      input.foodBalances[index]! >= upkeep.food && input.materialBalances[index]! >= upkeep.materials))).toBe(true);

    // Deterministic witnesses: food is affordable while materials are short, and a payable upkeep.
    const foodOkMaterialsShort: Sample<typeof arb> = {
      upkeeps: [
        { food: 0, materials: 5 },
        { food: 0, materials: 0 },
        { food: 0, materials: 0 },
        { food: 0, materials: 0 },
        { food: 0, materials: 0 },
        { food: 0, materials: 0 },
      ],
      foodBalances: [0, 0, 0, 0, 0, 0],
      materialBalances: [0, 0, 0, 0, 0, 0],
      unpaidBefore: [0, 0, 0, 0, 0, 0],
    };
    expect(foodOkMaterialsShort.upkeeps.some((upkeep, index) =>
      upkeep.materials > 0
      && foodOkMaterialsShort.foodBalances[index]! >= upkeep.food
      && foodOkMaterialsShort.materialBalances[index]! < upkeep.materials)).toBe(true);
    const payable: Sample<typeof arb> = {
      upkeeps: Array.from({ length: 6 }, () => ({ food: 0, materials: 0 })),
      foodBalances: [0, 0, 0, 0, 0, 0],
      materialBalances: [0, 0, 0, 0, 0, 0],
      unpaidBefore: [0, 0, 0, 0, 0, 0],
    };
    expect(payable.upkeeps.some((upkeep, index) =>
      payable.foodBalances[index]! >= upkeep.food && payable.materialBalances[index]! >= upkeep.materials)).toBe(true);
  });

  it('handles several institutions sharing one settlement sequentially without overdrawing', () => {
    const arb = fc.record({
      upkeeps: six(upkeepArb),
      institutions: fc.array(fc.record({
        blueprintIndex: fc.integer({ min: 0, max: 5 }),
        unpaidMonths: fc.integer({ min: 0, max: 4 }),
      }), { minLength: 1, maxLength: 6 }),
      foodBalance: fc.integer({ min: 0, max: 12 }),
      materialBalance: fc.integer({ min: 0, max: 12 }),
    });
    const constantCosts: CivicsBlueprintResourceCost[] = CIVICS_BLUEPRINT_IDS.map(() => ({ food: 0, materials: 0 }));
    const constantEffects: CivicsBlueprintEffectContent[] = CIVICS_BLUEPRINT_IDS.map(() => ({
      kind: 'host_food_per_month',
      amount: 1,
    }));

    fc.assert(fc.property(arb, (input) => {
      const blueprints = syntheticBlueprints(constantCosts, input.upkeeps, constantEffects);
      const institutions = input.institutions.map((item, index) =>
        makeInstitution(CIVICS_BLUEPRINT_IDS[item.blueprintIndex]!, S1, index + 1, { unpaidMonths: item.unpaidMonths }));
      const accounts: CivicsAccountProjection[] = [
        { settlementId: S1, resourceId: FOOD as typeof FOOD, balance: input.foodBalance },
        { settlementId: S1, resourceId: MATERIALS as typeof MATERIALS, balance: input.materialBalance },
        { settlementId: S1, resourceId: CURRENCY as typeof CURRENCY, balance: 0 },
      ];
      const result = resolveInstitutionEconomyMonth({
        institutions,
        blueprints,
        knowledgeState: fixtureKnowledge(),
        knowledgeEntries: KNOWLEDGE_ENTRIES,
        accounts,
      });
      let food = input.foodBalance;
      let materials = input.materialBalance;
      let expectedFoodConsumption = 0;
      let expectedMaterialConsumption = 0;
      const expectedUnpaid = new Map<string, number>();
      const sortedInstitutions = [...institutions].sort((left, right) =>
        left.institutionId < right.institutionId ? -1 : left.institutionId > right.institutionId ? 1 : 0);
      for (const institution of sortedInstitutions) {
        const upkeep = input.upkeeps[CIVICS_BLUEPRINT_IDS.indexOf(institution.blueprintId)]!;
        const paid = food >= upkeep.food && materials >= upkeep.materials;
        if (paid) {
          food -= upkeep.food;
          materials -= upkeep.materials;
          expectedFoodConsumption += upkeep.food;
          expectedMaterialConsumption += upkeep.materials;
        }
        expectedUnpaid.set(institution.institutionId, paid ? 0 : institution.unpaidMonths + 1);
      }
      const consumptionOps = result.economy.filter((operation) => operation.kind === 'consumption');
      expect(consumptionOps.filter((operation) => operation.settlementId === S1 && operation.resourceId === FOOD)
        .reduce((sum, operation) => sum + operation.amount, 0)).toBe(expectedFoodConsumption);
      expect(consumptionOps.filter((operation) => operation.settlementId === S1 && operation.resourceId === MATERIALS)
        .reduce((sum, operation) => sum + operation.amount, 0)).toBe(expectedMaterialConsumption);
      for (const institution of result.patch.institutions) {
        expect(institution.unpaidMonths).toBe(expectedUnpaid.get(institution.institutionId));
      }
      const balancesAfter = applyConsumption(accounts, result.economy);
      expect(balancesAfter.get(`${S1}|${FOOD}`)).toBe(food);
      expect(balancesAfter.get(`${S1}|${MATERIALS}`)).toBe(materials);
      expect(food).toBeGreaterThanOrEqual(0);
      expect(materials).toBeGreaterThanOrEqual(0);
    }), { seed: 20261217, numRuns: 120 });
  });
});

describe('property 3: lifecycle transition graph and thresholds', () => {
  const allowedTransition = (from: string, to: string, reason: string): boolean => {
    if (from === 'active' && to === 'declining' && reason === 'upkeep_unpaid') return true;
    if (from === 'declining' && to === 'active' && reason === 'recovered') return true;
    if (to === 'dissolved' && (reason === 'roles_vacant' || reason === 'decline_timeout')) return true;
    return false;
  };

  it('only emits allowed edges and obeys the exact 3/12/6 thresholds across generated inputs', () => {
    const arb = fc.record({
      status: fc.constantFrom('active' as const, 'declining' as const),
      unpaidMonths: fc.integer({ min: 0, max: 5 }),
      decliningMonths: fc.integer({ min: 0, max: 14 }),
      vacantMonths: fc.integer({ min: 0, max: 7 }),
      hasHolder: fc.boolean(),
      hasReplacement: fc.boolean(),
    });
    const world = fixtureWorld();

    const evaluate = (input: typeof arb extends fc.Arbitrary<infer T> ? T : never) => {
      const characters: CivicsCharacterProjection[] = [];
      if (input.hasHolder) {
        characters.push({ characterId: 'character-1', alive: true, ageMonths: 300, locationId: P1, imprisoned: false });
      }
      if (input.hasReplacement) {
        characters.push({ characterId: 'character-2', alive: true, ageMonths: 300, locationId: P1, imprisoned: false });
      }
      const institution = makeInstitution(BLUEPRINT.granary, S1, 1, {
        status: input.status,
        unpaidMonths: input.unpaidMonths,
        decliningMonths: input.decliningMonths,
        vacantMonths: input.vacantMonths,
        roles: { steward: input.hasHolder ? 'character-1' : null },
      });
      const result = resolveInstitutionMonthly({
        institutions: [institution],
        nextInstitutionSerial: 2,
        blueprints: BLUEPRINTS,
        knowledge: world.knowledge,
        settlements: world.settlements,
        characters,
        rules: RULES,
      });
      const rolesCompleteAfter = input.hasHolder || input.hasReplacement;
      const allVacantAfter = !rolesCompleteAfter;
      const vacantAfter = allVacantAfter ? input.vacantMonths + 1 : 0;
      let expectedStatus = input.status;
      let expectedDecliningMonths = input.decliningMonths;
      let expectedEvent: { from: string; to: string; reason: string } | null = null;
      let expectedDissolved = false;
      if (input.status === 'active') {
        if (vacantAfter >= RULES.vacantMonthsToDissolve) {
          expectedDissolved = true;
          expectedEvent = { from: 'active', to: 'dissolved', reason: 'roles_vacant' };
        } else if (input.unpaidMonths >= RULES.unpaidMonthsToDecline) {
          expectedStatus = 'declining';
          expectedDecliningMonths = 0;
          expectedEvent = { from: 'active', to: 'declining', reason: 'upkeep_unpaid' };
        }
      } else if (input.unpaidMonths === 0 && rolesCompleteAfter) {
        expectedStatus = 'active';
        expectedDecliningMonths = 0;
        expectedEvent = { from: 'declining', to: 'active', reason: 'recovered' };
      } else {
        expectedDecliningMonths = input.decliningMonths + 1;
        if (vacantAfter >= RULES.vacantMonthsToDissolve) {
          expectedDissolved = true;
          expectedEvent = { from: 'declining', to: 'dissolved', reason: 'roles_vacant' };
        } else if (expectedDecliningMonths >= RULES.decliningMonthsToDissolve) {
          expectedDissolved = true;
          expectedEvent = { from: 'declining', to: 'dissolved', reason: 'decline_timeout' };
        }
      }
      const statusEvents = statusEventsOf(result.events);
      if (expectedEvent === null) {
        expect(statusEvents).toEqual([]);
      } else {
        expect(statusEvents).toHaveLength(1);
        const payload = statusEvents[0]!.payload;
        expect(payload.from).toBe(expectedEvent.from);
        expect(payload.to).toBe(expectedEvent.to);
        expect(payload.reason).toBe(expectedEvent.reason);
      }
      if (expectedDissolved) {
        expect(result.patch.institutions).toEqual([]);
      } else {
        expect(result.patch.institutions).toHaveLength(1);
        const output = result.patch.institutions[0]!;
        expect(output.status).toBe(expectedStatus);
        expect(output.decliningMonths).toBe(expectedDecliningMonths);
        expect(output.vacantMonths).toBe(vacantAfter);
      }
      return { statusEvents, expectedEvent };
    };

    fc.assert(fc.property(arb, (input) => {
      const { statusEvents } = evaluate(input);
      for (const event of statusEvents) {
        expect(allowedTransition(event.payload.from, event.payload.to, event.payload.reason)).toBe(true);
      }
    }), { seed: 20261217, numRuns: 150 });

    const observed = new Set<string>();
    for (const input of fc.sample(arb, { numRuns: 300, seed: 20261217 })) {
      const { statusEvents } = evaluate(input);
      for (const event of statusEvents) {
        observed.add(`${event.payload.from}>${event.payload.to}:${event.payload.reason}`);
      }
    }
    expect(observed.has('active>declining:upkeep_unpaid')).toBe(true);
    expect(observed.has('declining>active:recovered')).toBe(true);
    expect(observed.has('active>dissolved:roles_vacant')).toBe(true);
    expect(observed.has('declining>dissolved:roles_vacant')).toBe(true);
    expect(observed.has('declining>dissolved:decline_timeout')).toBe(true);

    // Deterministic witnesses for each allowed transition edge.
    const witnessInputs: Sample<typeof arb>[] = [
      { status: 'active', unpaidMonths: RULES.unpaidMonthsToDecline, decliningMonths: 0, vacantMonths: 0, hasHolder: true, hasReplacement: false },
      { status: 'declining', unpaidMonths: 0, decliningMonths: 5, vacantMonths: 0, hasHolder: true, hasReplacement: false },
      { status: 'active', unpaidMonths: 0, decliningMonths: 0, vacantMonths: RULES.vacantMonthsToDissolve - 1, hasHolder: false, hasReplacement: false },
      { status: 'declining', unpaidMonths: 1, decliningMonths: 0, vacantMonths: RULES.vacantMonthsToDissolve - 1, hasHolder: false, hasReplacement: false },
      { status: 'declining', unpaidMonths: 1, decliningMonths: RULES.decliningMonthsToDissolve - 1, vacantMonths: 0, hasHolder: true, hasReplacement: false },
    ];
    const witnessEdges = new Set<string>();
    for (const input of witnessInputs) {
      const { statusEvents } = evaluate(input);
      for (const event of statusEvents) witnessEdges.add(`${event.payload.from}>${event.payload.to}:${event.payload.reason}`);
    }
    expect(witnessEdges.has('active>declining:upkeep_unpaid')).toBe(true);
    expect(witnessEdges.has('declining>active:recovered')).toBe(true);
    expect(witnessEdges.has('active>dissolved:roles_vacant')).toBe(true);
    expect(witnessEdges.has('declining>dissolved:roles_vacant')).toBe(true);
    expect(witnessEdges.has('declining>dissolved:decline_timeout')).toBe(true);
  });

  it('is acyclic over multi-month sequences: dissolved is terminal and recover only returns to active', () => {
    const arb = fc.record({
      status: fc.constantFrom('active' as const, 'declining' as const),
      unpaidMonths: fc.integer({ min: 0, max: 4 }),
      decliningMonths: fc.integer({ min: 0, max: 11 }),
      pays: fc.array(fc.boolean(), { minLength: 20, maxLength: 20 }),
    });
    const world = fixtureWorld();

    const runSequence = (input: typeof arb extends fc.Arbitrary<infer T> ? T : never) => {
      const characters: CivicsCharacterProjection[] = [
        { characterId: 'character-1', alive: true, ageMonths: 300, locationId: P1, imprisoned: false },
      ];
      let institutions: CivicsInstitution[] = [
        makeInstitution(BLUEPRINT.granary, S1, 1, {
          status: input.status,
          unpaidMonths: input.unpaidMonths,
          decliningMonths: input.decliningMonths,
          roles: { steward: 'character-1' },
        }),
      ];
      const edges = new Set<string>();
      for (let tick = 0; tick < input.pays.length && institutions.length > 0; tick += 1) {
        const current = institutions[0]!;
        const nextUnpaid = input.pays[tick] ? 0 : current.unpaidMonths + 1;
        institutions = [{ ...current, unpaidMonths: nextUnpaid }];
        const result = resolveInstitutionMonthly({
          institutions,
          nextInstitutionSerial: 2,
          blueprints: BLUEPRINTS,
          knowledge: world.knowledge,
          settlements: world.settlements,
          characters,
          rules: RULES,
        });
        for (const event of statusEventsOf(result.events)) {
          expect(event.payload.from).not.toBe(event.payload.to);
          expect(allowedTransition(event.payload.from, event.payload.to, event.payload.reason)).toBe(true);
          edges.add(`${event.payload.from}>${event.payload.to}:${event.payload.reason}`);
        }
        institutions = [...result.patch.institutions];
        if (institutions.length === 0) {
          // Dissolved instances never reappear and emit no further events.
          expect(result.patch.institutions).toEqual([]);
          break;
        }
      }
      return edges;
    };

    fc.assert(fc.property(arb, (input) => {
      runSequence(input);
    }), { seed: 20261217, numRuns: 80 });

    const observed = new Set<string>();
    for (const input of fc.sample(arb, { numRuns: 100, seed: 20261217 })) {
      for (const edge of runSequence(input)) observed.add(edge);
    }
    expect(observed.has('active>declining:upkeep_unpaid')).toBe(true);
    expect(observed.has('declining>active:recovered')).toBe(true);
    expect(observed.has('declining>dissolved:decline_timeout')).toBe(true);

    // Deterministic witnesses: decline then recover through unpaid, and decline timeout at the threshold.
    const declineThenRecover: Sample<typeof arb> = {
      status: 'active',
      unpaidMonths: RULES.unpaidMonthsToDecline - 1,
      decliningMonths: 0,
      pays: Array.from({ length: 20 }, (_, index) => index !== 0),
    };
    const declineTimeout: Sample<typeof arb> = {
      status: 'declining',
      unpaidMonths: 1,
      decliningMonths: RULES.decliningMonthsToDissolve - 1,
      pays: Array.from({ length: 20 }, () => false),
    };
    const witnessEdges = new Set([...runSequence(declineThenRecover), ...runSequence(declineTimeout)]);
    expect(witnessEdges.has('active>declining:upkeep_unpaid')).toBe(true);
    expect(witnessEdges.has('declining>active:recovered')).toBe(true);
    expect(witnessEdges.has('declining>dissolved:decline_timeout')).toBe(true);
  });
});

describe('property 4: role holder uniqueness', () => {
  it('never assigns one character to two institution roles across generated founding sequences', () => {
    const requestArb = fc.record({
      settlementId: fc.constantFrom(S1, S2, S3, S4, S5, S6),
      blueprintId: fc.constantFrom(...CIVICS_BLUEPRINT_IDS),
    });
    const sequenceArb = fc.array(requestArb, { maxLength: 20 });
    const world = fixtureWorld({ accounts: fixtureAccounts({}, 1000) });
    const holders = new Map(world.officeHolders.map((entry) => [entry.settlementId, entry.holderCharacterId]));

    fc.assert(fc.property(sequenceArb, (requests) => {
      let institutions: CivicsInstitution[] = [];
      let nextInstitutionSerial = 1;
      for (const request of requests) {
        const beforeInstitutionIds = new Set(institutions.map((institution) => institution.institutionId));
        const beforeHolders = new Set(allRoleHolders(institutions));
        const result = foundInstitution({
          monthIndex: 1,
          institutions,
          nextInstitutionSerial,
          blueprints: BLUEPRINTS,
          knowledge: world.knowledge,
          settlements: world.settlements,
          nations: world.nations,
          characters: world.characters,
          officeHolders: world.officeHolders,
          accounts: world.accounts,
          rules: RULES,
          controlledCharacterId: null,
          request: {
            ...request,
            founderCharacterId: holders.get(request.settlementId)!,
            trigger: 'player',
          },
        });
        if (!result.ok) continue;
        institutions = [...result.patch.institutions];
        nextInstitutionSerial = result.patch.nextInstitutionSerial;
        const assignedHolders = allRoleHolders(institutions);
        expect(new Set(assignedHolders).size).toBe(assignedHolders.length);
        const added = institutions.find((institution) =>
          !beforeInstitutionIds.has(institution.institutionId));
        expect(added).toBeDefined();
        for (const holder of Object.values(added!.roles)) {
          if (holder !== null) expect(beforeHolders.has(holder)).toBe(false);
        }
      }
    }), { seed: 20261217, numRuns: 60 });

    const countAssigned = (requests: Sample<typeof sequenceArb>) => {
      let institutions: CivicsInstitution[] = [];
      let nextSerial = 1;
      for (const request of requests) {
        const result = foundInstitution({
          monthIndex: 1,
          institutions,
          nextInstitutionSerial: nextSerial,
          blueprints: BLUEPRINTS,
          knowledge: world.knowledge,
          settlements: world.settlements,
          nations: world.nations,
          characters: world.characters,
          officeHolders: world.officeHolders,
          accounts: world.accounts,
          rules: RULES,
          controlledCharacterId: null,
          request: { ...request, founderCharacterId: holders.get(request.settlementId)!, trigger: 'player' },
        });
        if (result.ok) {
          institutions = [...result.patch.institutions];
          nextSerial = result.patch.nextInstitutionSerial;
        }
      }
      return allRoleHolders(institutions).length;
    };
    const sampleAssigned = fc.sample(sequenceArb, { numRuns: 80, seed: 20261217 }).map(countAssigned);
    expect(sampleAssigned.some((count) => count >= 4)).toBe(true);

    // Deterministic witness: four successful foundings in distinct settlements each fill a role.
    const witnessRequests: Sample<typeof sequenceArb> = ([S1, S2, S3, S4] as const)
      .map((settlementId) => ({ settlementId, blueprintId: BLUEPRINT.granary }));
    expect(countAssigned(witnessRequests)).toBeGreaterThanOrEqual(4);
  });

  it('cleans dead, unavailable and duplicate holders during the monthly pass', () => {
    const charFactsArb = fc.tuple(
      ...['character-1', 'character-2', 'character-3', 'character-4'].map(() => fc.record({
        alive: fc.boolean(),
        ageMonths: fc.integer({ min: 100, max: 300 }),
        locationId: fc.constantFrom(P1, P2, P3),
        imprisoned: fc.boolean(),
      })),
    );
    const institutionArb = fc.record({
      blueprintId: fc.constantFrom(BLUEPRINT.granary, BLUEPRINT.academy),
      settlementId: fc.constantFrom(S1, S2, S3),
      slotHolders: fc.array(fc.constantFrom('character-1', 'character-2', 'character-3', 'character-4', 'none'), {
        minLength: 2,
        maxLength: 2,
      }),
    });
    const arb = fc.record({
      characters: charFactsArb,
      institutions: fc.array(institutionArb, { minLength: 1, maxLength: 4 }),
    });
    const world = fixtureWorld();

    const run = (input: typeof arb extends fc.Arbitrary<infer T> ? T : never) => {
      const characters: CivicsCharacterProjection[] = input.characters.map((fact, index) => ({
        characterId: `character-${index + 1}`,
        ...fact,
      }));
      const institutions = input.institutions.map((item, index) => {
        const blueprint = BLUEPRINT_BY_ID.get(item.blueprintId)!;
        const roles = Object.fromEntries(blueprint.roleSlots.map((slotId, slotIndex) => {
          const choice = item.slotHolders[slotIndex] ?? 'none';
          return [slotId, choice === 'none' ? null : choice];
        })) as Record<string, string | null>;
        return makeInstitution(item.blueprintId, item.settlementId, index + 1, { roles });
      });
      const result = resolveInstitutionMonthly({
        institutions,
        nextInstitutionSerial: institutions.length + 1,
        blueprints: BLUEPRINTS,
        knowledge: world.knowledge,
        settlements: world.settlements,
        characters,
        rules: RULES,
      });
      const characterById = new Map(characters.map((character) => [character.characterId, character]));
      const holders = allRoleHolders(result.patch.institutions);
      expect(new Set(holders).size).toBe(holders.length);
      for (const institution of result.patch.institutions) {
        const provinceId = SETTLEMENT_PROVINCES.find((entry) => entry.settlementId === institution.settlementId)!.provinceId;
        for (const holder of Object.values(institution.roles)) {
          if (holder === null) continue;
          const character = characterById.get(holder);
          expect(character).toBeDefined();
          expect(character!.alive).toBe(true);
          expect(character!.ageMonths).toBeGreaterThanOrEqual(RULES.adultAgeMonths);
          expect(character!.locationId).toBe(provinceId);
          expect(character!.imprisoned).toBe(false);
        }
      }
      for (const event of roleEventsOf(result.events)) {
        if (event.payload.reason === 'assigned') {
          expect(event.payload.holderId).not.toBeNull();
        } else {
          expect(event.payload.previousHolderId).not.toBeNull();
          expect(event.payload.holderId).toBeNull();
        }
      }
      return result;
    };

    fc.assert(fc.property(arb, (input) => {
      run(input);
    }), { seed: 20261217, numRuns: 120 });

    const reasons = new Set<string>();
    let duplicateReduced = false;
    for (const input of fc.sample(arb, { numRuns: 120, seed: 20261217 })) {
      const inputHolders: string[] = [];
      for (const item of input.institutions) {
        const blueprint = BLUEPRINT_BY_ID.get(item.blueprintId)!;
        blueprint.roleSlots.forEach((_, slotIndex) => {
          const choice = item.slotHolders[slotIndex];
          if (choice && choice !== 'none') inputHolders.push(choice);
        });
      }
      const hadDuplicate = new Set(inputHolders).size < inputHolders.length;
      const result = run(input);
      for (const event of roleEventsOf(result.events)) reasons.add(event.payload.reason);
      const outputHolders = allRoleHolders(result.patch.institutions);
      if (hadDuplicate && new Set(outputHolders).size === outputHolders.length) duplicateReduced = true;
    }
    expect(reasons.has('holder_died')).toBe(true);
    expect(reasons.has('holder_unavailable')).toBe(true);
    expect(reasons.has('assigned')).toBe(true);
    expect(duplicateReduced).toBe(true);

    // Deterministic witnesses for each cleanup reason and duplicate reduction.
    const charFact = (
      overrides: Partial<{ alive: boolean; ageMonths: number; locationId: typeof P1 | typeof P2 | typeof P3; imprisoned: boolean }> = {},
    ): Sample<typeof arb>['characters'][number] => ({
      alive: true,
      ageMonths: 300,
      locationId: P1,
      imprisoned: false,
      ...overrides,
    });
    const witnessInputs: Sample<typeof arb>[] = [
      {
        characters: [charFact({ alive: false }), charFact({ locationId: P2 }), charFact({ locationId: P3 }), charFact({ locationId: P2 })],
        institutions: [{ blueprintId: BLUEPRINT.granary, settlementId: S1, slotHolders: ['character-1', 'none'] }],
      },
      {
        characters: [charFact({ locationId: P2 }), charFact({ locationId: P2 }), charFact({ locationId: P3 }), charFact({ locationId: P2 })],
        institutions: [{ blueprintId: BLUEPRINT.granary, settlementId: S1, slotHolders: ['character-1', 'none'] }],
      },
      {
        characters: [charFact(), charFact({ locationId: P2 }), charFact({ locationId: P3 }), charFact({ locationId: P2 })],
        institutions: [{ blueprintId: BLUEPRINT.granary, settlementId: S1, slotHolders: ['none', 'none'] }],
      },
      {
        characters: [charFact(), charFact({ locationId: P2 }), charFact({ locationId: P3 }), charFact({ locationId: P2 })],
        institutions: [
          { blueprintId: BLUEPRINT.granary, settlementId: S1, slotHolders: ['character-1', 'none'] },
          { blueprintId: BLUEPRINT.academy, settlementId: S1, slotHolders: ['character-1', 'character-1'] },
        ],
      },
    ];
    const witnessReasons = new Set<string>();
    let witnessDuplicateReduced = false;
    for (const input of witnessInputs) {
      const inputHolders: string[] = [];
      for (const item of input.institutions) {
        const blueprint = BLUEPRINT_BY_ID.get(item.blueprintId)!;
        blueprint.roleSlots.forEach((_, slotIndex) => {
          const choice = item.slotHolders[slotIndex];
          if (choice && choice !== 'none') inputHolders.push(choice);
        });
      }
      const hadDuplicate = new Set(inputHolders).size < inputHolders.length;
      const result = run(input);
      for (const event of roleEventsOf(result.events)) witnessReasons.add(event.payload.reason);
      const outputHolders = allRoleHolders(result.patch.institutions);
      if (hadDuplicate && new Set(outputHolders).size === outputHolders.length) witnessDuplicateReduced = true;
    }
    expect(witnessReasons.has('holder_died')).toBe(true);
    expect(witnessReasons.has('holder_unavailable')).toBe(true);
    expect(witnessReasons.has('assigned')).toBe(true);
    expect(witnessDuplicateReduced).toBe(true);
  });
});

describe('property 5: ledger merge per (settlement, resource)', () => {
  it('emits at most one production and one consumption operation per pair while summing all contributions', () => {
    const arb = fc.record({
      blueprints: fc.tuple(six(costArb), six(upkeepArb), six(effectArb)),
      institutions: fc.array(fc.record({
        blueprintIndex: fc.integer({ min: 0, max: 5 }),
        settlementId: fc.constantFrom(S1, S2),
        status: fc.constantFrom('active' as const, 'declining' as const),
      }), { minLength: 2, maxLength: 8 }),
      knowledgeStatuses: fc.array(fc.constantFrom('known' as const, 'unknown' as const, 'lost' as const), {
        minLength: 12,
        maxLength: 12,
      }),
      balances: fc.array(fc.integer({ min: 0, max: 20 }), { minLength: 4, maxLength: 4 }),
    });

    const run = (input: typeof arb extends fc.Arbitrary<infer T> ? T : never) => {
      const [costs, upkeeps, effects] = input.blueprints;
      const blueprints = syntheticBlueprints(costs, upkeeps, effects);
      const institutions = input.institutions.map((item, index) =>
        makeInstitution(CIVICS_BLUEPRINT_IDS[item.blueprintIndex]!, item.settlementId, index + 1, { status: item.status }));
      const knowledgeState: CivicsKnowledge[] = CIVICS_KNOWLEDGE_IDS.map((knowledgeId, index) => ({
        knowledgeId,
        status: input.knowledgeStatuses[index]!,
        inventedMonthIndex: input.knowledgeStatuses[index] === 'known' ? 0 : null,
        inventorId: input.knowledgeStatuses[index] === 'known' ? 'character-1' : null,
        carrierIds: [],
        archivedInInstitutionId: null,
      }));
      const accounts: CivicsAccountProjection[] = [
        { settlementId: S1, resourceId: FOOD as typeof FOOD, balance: input.balances[0]! },
        { settlementId: S1, resourceId: MATERIALS as typeof MATERIALS, balance: input.balances[1]! },
        { settlementId: S2, resourceId: FOOD as typeof FOOD, balance: input.balances[2]! },
        { settlementId: S2, resourceId: MATERIALS as typeof MATERIALS, balance: input.balances[3]! },
        { settlementId: S1, resourceId: CURRENCY as typeof CURRENCY, balance: 0 },
        { settlementId: S2, resourceId: CURRENCY as typeof CURRENCY, balance: 0 },
      ];
      const result = resolveInstitutionEconomyMonth({
        institutions,
        blueprints,
        knowledgeState,
        knowledgeEntries: KNOWLEDGE_ENTRIES,
        accounts,
      });

      // No duplicates per (settlement, resource, kind).
      const seen = new Set<string>();
      for (const operation of result.economy) {
        const key = `${operation.kind}|${operation.settlementId}|${operation.resourceId}`;
        expect(seen.has(key)).toBe(false);
        seen.add(key);
        expect(operation.amount).toBeGreaterThan(0);
      }

      // Independent oracle for production contributions.
      const expectedProduction = new Map<string, number>();
      const productionContributors = new Map<string, number>();
      const knownIds = new Set(knowledgeState.filter((entry) => entry.status === 'known').map((entry) => entry.knowledgeId));
      const sortedInstitutions = [...institutions].sort((left, right) =>
        left.institutionId < right.institutionId ? -1 : left.institutionId > right.institutionId ? 1 : 0);
      for (const institution of sortedInstitutions) {
        if (institution.status !== 'active') continue;
        const blueprint = blueprints.find((entry) => entry.blueprintId === institution.blueprintId)!;
        const addProduction = (resourceId: string, amount: number) => {
          const key = `${institution.settlementId}|${resourceId}`;
          expectedProduction.set(key, (expectedProduction.get(key) ?? 0) + amount);
          productionContributors.set(key, (productionContributors.get(key) ?? 0) + 1);
        };
        if (blueprint.effect.kind === 'host_food_per_month') addProduction(FOOD, blueprint.effect.amount);
        if (blueprint.effect.kind === 'host_materials_per_month') addProduction(MATERIALS, blueprint.effect.amount);
        for (const entry of [...KNOWLEDGE_ENTRIES].sort((left, right) =>
          left.knowledgeId < right.knowledgeId ? -1 : left.knowledgeId > right.knowledgeId ? 1 : 0)) {
          if (!knownIds.has(entry.knowledgeId)) continue;
          if (entry.effect.kind !== 'blueprint_resource_bonus') continue;
          if (entry.effect.blueprintId !== institution.blueprintId) continue;
          addProduction(entry.effect.resourceId, entry.effect.amount);
        }
      }
      const actualProduction = new Map(
        result.economy.filter((operation) => operation.kind === 'production')
          .map((operation) => [`${operation.settlementId}|${operation.resourceId}`, operation.amount]),
      );
      expect(Object.fromEntries(actualProduction)).toEqual(Object.fromEntries(expectedProduction));

      // Independent oracle for merged upkeep consumption.
      const balance = new Map<string, number>();
      for (const account of accounts) balance.set(`${account.settlementId}|${account.resourceId}`, account.balance);
      const expectedConsumption = new Map<string, number>();
      const consumptionContributors = new Map<string, number>();
      for (const institution of sortedInstitutions) {
        const upkeep = upkeeps[CIVICS_BLUEPRINT_IDS.indexOf(institution.blueprintId)]!;
        const foodAvailable = balance.get(`${institution.settlementId}|${FOOD}`) ?? 0;
        const materialAvailable = balance.get(`${institution.settlementId}|${MATERIALS}`) ?? 0;
        if (foodAvailable >= upkeep.food && materialAvailable >= upkeep.materials) {
          for (const [resourceId, amount] of [[FOOD, upkeep.food], [MATERIALS, upkeep.materials]] as const) {
            if (amount <= 0) continue;
            const key = `${institution.settlementId}|${resourceId}`;
            balance.set(key, (balance.get(key) ?? 0) - amount);
            expectedConsumption.set(key, (expectedConsumption.get(key) ?? 0) + amount);
            consumptionContributors.set(key, (consumptionContributors.get(key) ?? 0) + 1);
          }
        }
      }
      const actualConsumption = new Map(
        result.economy.filter((operation) => operation.kind === 'consumption')
          .map((operation) => [`${operation.settlementId}|${operation.resourceId}`, operation.amount]),
      );
      expect(Object.fromEntries(actualConsumption)).toEqual(Object.fromEntries(expectedConsumption));
      for (const value of balance.values()) expect(value).toBeGreaterThanOrEqual(0);

      // Order independence: reversed arrays produce identical results.
      const reversed = resolveInstitutionEconomyMonth({
        institutions: [...institutions].reverse(),
        blueprints: [...blueprints].reverse(),
        knowledgeState: [...knowledgeState].reverse(),
        knowledgeEntries: [...KNOWLEDGE_ENTRIES].reverse(),
        accounts: [...accounts].reverse(),
      });
      expect(reversed).toEqual(result);
      return { productionContributors, consumptionContributors };
    };

    fc.assert(fc.property(arb, (input) => {
      run(input);
    }), { seed: 20261217, numRuns: 80 });

    let sawMultiProduction = false;
    let sawMultiConsumption = false;
    for (const input of fc.sample(arb, { numRuns: 100, seed: 20261217 })) {
      const { productionContributors, consumptionContributors } = run(input);
      if ([...productionContributors.values()].some((count) => count >= 2)) sawMultiProduction = true;
      if ([...consumptionContributors.values()].some((count) => count >= 2)) sawMultiConsumption = true;
    }
    expect(sawMultiProduction).toBe(true);
    expect(sawMultiConsumption).toBe(true);

    // Deterministic witness: two active institutions in S1 both produce food and both pay upkeep.
    const witness: Sample<typeof arb> = {
      blueprints: [
        Array.from({ length: 6 }, () => ({ food: 0, materials: 0 })),
        Array.from({ length: 6 }, () => ({ food: 1, materials: 1 })),
        Array.from({ length: 6 }, () => ({ kind: 'host_food_per_month' as const, amount: 1 })),
      ],
      institutions: [
        { blueprintIndex: 0, settlementId: S1, status: 'active' },
        { blueprintIndex: 1, settlementId: S1, status: 'active' },
      ],
      knowledgeStatuses: Array.from({ length: 12 }, () => 'unknown' as const),
      balances: [20, 20, 20, 20],
    };
    const witnessOutcome = run(witness);
    expect([...witnessOutcome.productionContributors.values()].some((count) => count >= 2)).toBe(true);
    expect([...witnessOutcome.consumptionContributors.values()].some((count) => count >= 2)).toBe(true);
  });

  it('production order is deterministic by settlement and resource', () => {
    const world = fixtureWorld();
    const institutions = [
      makeInstitution(BLUEPRINT.workshop, S2, 2),
      makeInstitution(BLUEPRINT.granary, S1, 1),
    ];
    const result = resolveInstitutionEconomyMonth({
      institutions,
      blueprints: BLUEPRINTS,
      knowledgeState: world.knowledge,
      knowledgeEntries: KNOWLEDGE_ENTRIES,
      accounts: world.accounts,
    });
    const keys = result.economy.map((operation) => `${operation.settlementId}|${operation.resourceId}|${operation.kind}`);
    expect(keys).toEqual([
      `${S1}|${FOOD}|production`,
      `${S1}|${FOOD}|consumption`,
      `${S2}|${FOOD}|consumption`,
      `${S2}|${MATERIALS}|production`,
    ]);
  });
});

describe('property 6: founding cost never overdraws', () => {
  it('rejects insufficient stock and otherwise deducts exactly the cost with a non-negative balance', () => {
    const arb = fc.record({
      cost: fc.record({ food: fc.integer({ min: 0, max: 12 }), materials: fc.integer({ min: 0, max: 12 }) }),
      foodDelta: fc.integer({ min: -4, max: 4 }),
      materialDelta: fc.integer({ min: -4, max: 4 }),
    });
    const world = fixtureWorld();

    const run = (input: typeof arb extends fc.Arbitrary<infer T> ? T : never) => {
      const blueprint: CivicsInstitutionBlueprintContent = {
        blueprintId: BLUEPRINT.granary,
        roleSlots: ['steward'],
        buildCost: input.cost,
        upkeep: { food: 1, materials: 0 },
        effect: { kind: 'host_food_per_month', amount: 3 },
        emergence: { kind: 'host_food_at_least', minimumFood: 0 },
        requiredKnowledgeId: null,
      };
      const foodBalance = Math.max(0, input.cost.food + input.foodDelta);
      const materialBalance = Math.max(0, input.cost.materials + input.materialDelta);
      const accounts: CivicsAccountProjection[] = [
        { settlementId: S1, resourceId: FOOD as typeof FOOD, balance: foodBalance },
        { settlementId: S1, resourceId: MATERIALS as typeof MATERIALS, balance: materialBalance },
        { settlementId: S1, resourceId: CURRENCY as typeof CURRENCY, balance: 0 },
      ];
      const result = foundInstitution({
        monthIndex: 1,
        institutions: [],
        nextInstitutionSerial: 1,
        blueprints: [blueprint],
        knowledge: world.knowledge,
        settlements: [world.settlements[0]!],
        nations: world.nations,
        characters: world.characters,
        officeHolders: world.officeHolders,
        accounts,
        rules: RULES,
        controlledCharacterId: null,
        request: { settlementId: S1, blueprintId: BLUEPRINT.granary, founderCharacterId: 'character-1', trigger: 'player' },
      });
      const affordable = foodBalance >= input.cost.food && materialBalance >= input.cost.materials;
      const foodOkMaterialsShort = materialBalance < input.cost.materials && foodBalance >= input.cost.food;
      if (!affordable) {
        expect(result).toEqual({ ok: false, code: 'INSUFFICIENT_STOCK' });
        return { affordable: false, boundary: false, foodOkMaterialsShort };
      }
      expect(result.ok).toBe(true);
      if (!result.ok) return { affordable: false, boundary: false, foodOkMaterialsShort };
      const founded = result.events[0];
      expect(founded?.type).toBe('institution_founded');
      if (founded?.type === 'institution_founded') {
        expect(founded.payload.cost).toEqual(input.cost);
      }
      const consumptionFood = result.economy.filter((op) => op.kind === 'consumption' && op.resourceId === FOOD);
      const consumptionMaterials = result.economy.filter((op) => op.kind === 'consumption' && op.resourceId === MATERIALS);
      expect(consumptionFood.reduce((sum, op) => sum + op.amount, 0)).toBe(input.cost.food);
      expect(consumptionMaterials.reduce((sum, op) => sum + op.amount, 0)).toBe(input.cost.materials);
      const after = applyConsumption(accounts, result.economy);
      expect(after.get(`${S1}|${FOOD}`)).toBe(foodBalance - input.cost.food);
      expect(after.get(`${S1}|${MATERIALS}`)).toBe(materialBalance - input.cost.materials);
      expect(after.get(`${S1}|${FOOD}`)).toBeGreaterThanOrEqual(0);
      expect(after.get(`${S1}|${MATERIALS}`)).toBeGreaterThanOrEqual(0);
      return {
        affordable: true,
        boundary: foodBalance === input.cost.food && materialBalance === input.cost.materials,
        foodOkMaterialsShort,
      };
    };

    fc.assert(fc.property(arb, (input) => {
      run(input);
    }), { seed: 20261217, numRuns: 150 });

    const sampled = fc.sample(arb, { numRuns: 200, seed: 20261217 });
    let success = 0;
    let boundary = 0;
    let foodOkMaterialsShort = 0;
    for (const input of sampled) {
      const result = run(input);
      if (result.affordable) success += 1;
      if (result.boundary && result.affordable) boundary += 1;
      if (result.foodOkMaterialsShort) foodOkMaterialsShort += 1;
    }
    expect(success).toBeGreaterThan(0);
    expect(boundary).toBeGreaterThan(0);
    expect(foodOkMaterialsShort).toBeGreaterThan(0);
    expect(sampled.some((input) => {
      const foodBalance = Math.max(0, input.cost.food + input.foodDelta);
      const materialBalance = Math.max(0, input.cost.materials + input.materialDelta);
      return foodBalance < input.cost.food || materialBalance < input.cost.materials;
    })).toBe(true);

    // Deterministic witnesses: exact-boundary affordability, materials short while food is covered, and insufficient stock.
    const boundaryWitness: Sample<typeof arb> = {
      cost: { food: 2, materials: 2 },
      foodDelta: 0,
      materialDelta: 0,
    };
    const boundaryOutcome = run(boundaryWitness);
    expect(boundaryOutcome.affordable).toBe(true);
    expect(boundaryOutcome.boundary).toBe(true);
    const materialsShortWitness: Sample<typeof arb> = {
      cost: { food: 2, materials: 4 },
      foodDelta: 0,
      materialDelta: -2,
    };
    const materialsShortOutcome = run(materialsShortWitness);
    expect(materialsShortOutcome.affordable).toBe(false);
    expect(materialsShortOutcome.foodOkMaterialsShort).toBe(true);
    const insufficientWitness: Sample<typeof arb> = {
      cost: { food: 4, materials: 4 },
      foodDelta: -4,
      materialDelta: -4,
    };
    const insufficientOutcome = run(insufficientWitness);
    expect(insufficientOutcome.affordable).toBe(false);
    expect(Math.max(0, insufficientWitness.cost.food + insufficientWitness.foodDelta) < insufficientWitness.cost.food
      || Math.max(0, insufficientWitness.cost.materials + insufficientWitness.materialDelta) < insufficientWitness.cost.materials).toBe(true);
  });
});

describe('property 7: emergence only when demand holds, at most two per month', () => {
  it('never founds on a demand-unsatisfied candidate across generated contexts and RNG draws', () => {
    const arb = fc.record({
      legit1: fc.integer({ min: 0, max: 8000 }),
      legit2: fc.integer({ min: 0, max: 8000 }),
      atWar1: fc.boolean(),
      atWar2: fc.boolean(),
      capital1: fc.constantFrom(S1, S2, S3),
      capital2: fc.constantFrom(S4, S5, S6),
      foodBalances: six(fc.integer({ min: 0, max: 80 })),
      materialBalances: six(fc.integer({ min: 0, max: 10 })),
      academySettlements: fc.subarray(SETTLEMENT_IDS),
      draws: fc.array(fc.integer({ min: 0, max: 9999 }), { minLength: 1, maxLength: 25 }),
    });
    const world = fixtureWorld();

    const run = (input: typeof arb extends fc.Arbitrary<infer T> ? T : never) => {
      const accounts: CivicsAccountProjection[] = SETTLEMENT_IDS.flatMap((settlementId, index) => [
        { settlementId, resourceId: FOOD as typeof FOOD, balance: input.foodBalances[index]! },
        { settlementId, resourceId: MATERIALS as typeof MATERIALS, balance: input.materialBalances[index]! },
        { settlementId, resourceId: CURRENCY as typeof CURRENCY, balance: 0 },
      ]);
      const nations: CivicsNationProjection[] = [
        { nationId: NATION_1, capitalSettlementId: input.capital1, legitimacyBP: input.legit1, atWar: input.atWar1 },
        { nationId: NATION_2, capitalSettlementId: input.capital2, legitimacyBP: input.legit2, atWar: input.atWar2 },
      ];
      const initialInstitutions = input.academySettlements.map((settlementId, index) =>
        makeInstitution(BLUEPRINT.academy, settlementId, index + 1));
      const drawValues = [...input.draws];
      let cursor = 0;
      const rng: CivicsRngSource = {
        nextInt(stream, maxExclusive) {
          expect(stream).toBe(M6_RNG_STREAMS.institution);
          expect(maxExclusive).toBe(10000);
          const value = drawValues[Math.min(cursor, drawValues.length - 1)]!;
          cursor += 1;
          return value;
        },
      };
      const result = resolveInstitutionEmergence({
        monthIndex: 5,
        institutions: initialInstitutions,
        nextInstitutionSerial: initialInstitutions.length + 1,
        blueprints: BLUEPRINTS,
        knowledge: world.knowledge,
        settlements: world.settlements,
        nations,
        characters: world.characters,
        officeHolders: world.officeHolders,
        accounts,
        rules: RULES,
        controlledCharacterId: null,
        rng,
      });
      const founded = result.events.filter((event) => event.type === 'institution_founded');
      expect(founded.length).toBeLessThanOrEqual(RULES.maxNpcInstitutionFoundingsPerMonth);

      const balances = new Map<string, number>();
      for (const account of accounts) balances.set(`${account.settlementId}|${account.resourceId}`, account.balance);
      const activeInstitutions: CivicsInstitution[] = [...initialInstitutions];
      for (const event of founded) {
        if (event.type !== 'institution_founded') continue;
        expect(event.payload.trigger).toBe('emergence');
        const blueprint = BLUEPRINT_BY_ID.get(event.payload.blueprintId)!;
        const settlement = world.settlements.find((entry) => entry.settlementId === event.payload.settlementId)!;
        const holds = demandHolds(blueprint, {
          settlement,
          foodBalance: balances.get(`${settlement.settlementId}|${FOOD}`) ?? 0,
          materialsBalance: balances.get(`${settlement.settlementId}|${MATERIALS}`) ?? 0,
          knowledgeState: world.knowledge,
          institutions: activeInstitutions,
          characters: world.characters,
          nations,
          rules: RULES,
        });
        expect(holds).toBe(true);
        balances.set(
          `${settlement.settlementId}|${FOOD}`,
          (balances.get(`${settlement.settlementId}|${FOOD}`) ?? 0) - blueprint.buildCost.food,
        );
        balances.set(
          `${settlement.settlementId}|${MATERIALS}`,
          (balances.get(`${settlement.settlementId}|${MATERIALS}`) ?? 0) - blueprint.buildCost.materials,
        );
        activeInstitutions.push(makeInstitution(
          event.payload.blueprintId,
          event.payload.settlementId,
          initialInstitutions.length + activeInstitutions.length + 1,
        ));
      }
      return founded.length;
    };

    fc.assert(fc.property(arb, (input) => {
      run(input);
    }), { seed: 20261217, numRuns: 80 });

    const counts = fc.sample(arb, { numRuns: 120, seed: 20261217 }).map((input) => run(input));
    expect(counts.some((count) => count > 0)).toBe(true);
    expect(counts.some((count) => count === 0)).toBe(true);

    // Deterministic witnesses: food 80 satisfies the granary demand (with a passing roll),
    // while food 0 and materials 3 satisfy no blueprint demand.
    const foundingWitness: Sample<typeof arb> = {
      legit1: 8000,
      legit2: 8000,
      atWar1: false,
      atWar2: false,
      capital1: S1,
      capital2: S4,
      foodBalances: Array.from({ length: 6 }, () => 80),
      materialBalances: Array.from({ length: 6 }, () => 3),
      academySettlements: [],
      draws: [0],
    };
    expect(run(foundingWitness)).toBeGreaterThan(0);
    const noDemandWitness: Sample<typeof arb> = {
      legit1: 8000,
      legit2: 8000,
      atWar1: false,
      atWar2: false,
      capital1: S1,
      capital2: S4,
      foodBalances: Array.from({ length: 6 }, () => 0),
      materialBalances: Array.from({ length: 6 }, () => 3),
      academySettlements: [],
      draws: [0],
    };
    expect(run(noDemandWitness)).toBe(0);
  });

  it('does not draw at all when every candidate demand condition is false', () => {
    const arb = fc.record({
      legit1: fc.integer({ min: 5000, max: 9000 }),
      legit2: fc.integer({ min: 5000, max: 9000 }),
      foodBalances: six(fc.integer({ min: 0, max: 39 })),
      materialBalances: six(fc.integer({ min: 3, max: 10 })),
    });
    const world = fixtureWorld();

    fc.assert(fc.property(arb, (input) => {
      const accounts: CivicsAccountProjection[] = SETTLEMENT_IDS.flatMap((settlementId, index) => [
        { settlementId, resourceId: FOOD as typeof FOOD, balance: input.foodBalances[index]! },
        { settlementId, resourceId: MATERIALS as typeof MATERIALS, balance: input.materialBalances[index]! },
        { settlementId, resourceId: CURRENCY as typeof CURRENCY, balance: 0 },
      ]);
      const nations: CivicsNationProjection[] = [
        { nationId: NATION_1, capitalSettlementId: S1, legitimacyBP: input.legit1, atWar: false },
        { nationId: NATION_2, capitalSettlementId: S4, legitimacyBP: input.legit2, atWar: false },
      ];
      let draws = 0;
      const rng: CivicsRngSource = {
        nextInt() {
          draws += 1;
          return 0;
        },
      };
      const result = resolveInstitutionEmergence({
        monthIndex: 1,
        institutions: [],
        nextInstitutionSerial: 1,
        blueprints: BLUEPRINTS,
        knowledge: world.knowledge,
        settlements: world.settlements,
        nations,
        characters: [], // no eligible scholars -> academy demand false
        officeHolders: world.officeHolders,
        accounts,
        rules: { ...RULES, emergenceBP: 10000 },
        controlledCharacterId: null,
        rng,
      });
      expect(draws).toBe(0);
      expect(result.events).toEqual([]);
      expect(result.patch.institutions).toEqual([]);
      expect(result.patch.nextInstitutionSerial).toBe(1);
    }), { seed: 20261217, numRuns: 60 });
  });

  it('caps NPC foundings at two per month even with many eligible candidates and always-success rolls', () => {
    const arb = fc.tuple(six(costArb), six(upkeepArb), six(effectArb));
    const world = fixtureWorld({ accounts: fixtureAccounts({}, 10000) });
    fc.assert(fc.property(arb, ([costs, upkeeps, effects]) => {
      const blueprints = syntheticBlueprints(costs, upkeeps, effects);
      let draws = 0;
      const rng: CivicsRngSource = {
        nextInt(stream, maxExclusive) {
          expect(stream).toBe(M6_RNG_STREAMS.institution);
          expect(maxExclusive).toBe(10000);
          draws += 1;
          return 0;
        },
      };
      const result = resolveInstitutionEmergence({
        monthIndex: 2,
        institutions: [],
        nextInstitutionSerial: 1,
        blueprints,
        knowledge: world.knowledge,
        settlements: world.settlements,
        nations: world.nations,
        characters: world.characters,
        officeHolders: world.officeHolders,
        accounts: world.accounts,
        rules: { ...RULES, emergenceBP: 10000 },
        controlledCharacterId: null,
        rng,
      });
      const founded = result.events.filter((event) => event.type === 'institution_founded');
      expect(founded).toHaveLength(2);
      expect(draws).toBe(2);
      expect(result.patch.institutions).toHaveLength(2);
      expect(result.patch.nextInstitutionSerial).toBe(3);
    }), { seed: 20261217, numRuns: 40 });
  });
});
