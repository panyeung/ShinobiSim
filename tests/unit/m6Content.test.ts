import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import {
  CIVICS_BLUEPRINT_IDS,
  CIVICS_BLUEPRINT_REQUIRED_KNOWLEDGE,
  CIVICS_BLUEPRINT_SLOT_IDS,
  CIVICS_INITIAL_KNOWLEDGE_IDS,
  CIVICS_KNOWLEDGE_IDS,
  CIVICS_KNOWLEDGE_PREREQUISITES,
} from '../../src/simulation/civics/types';
import {
  ContentRegistry,
  M6_CONTENT_DEFINITION_KINDS,
  M6_CONTENT_PACK_REGISTRATION,
  createCoreRegistry,
  type ContentPack,
  type JsonValue,
} from '../../src/simulation/core/registry';
import { createM5ContentRegistry } from '../../src/simulation/core/m5Content';
import {
  M6_ADULT_AGE_MONTHS,
  M6_BREAKTHROUGH_BASE_BP,
  M6_CONTENT_PACK_ID,
  M6_CONTENT_PACK_VERSION,
  M6_CONTENT_VERSION,
  M6_EMERGENCE_BP,
  M6_FOUNDING_COST_CURRENCY,
  M6_FOUNDING_COST_FOOD,
  M6_FOUNDING_MIGRANTS,
  M6_FOUNDING_PARENT_MIN_POPULATION,
  M6_FOUNDING_PARENT_MIN_POPULATION_AFTER,
  M6_INITIAL_LEGITIMACY_BP,
  M6_INITIAL_NATION_COUNT,
  M6_INITIAL_TOTAL_POPULATION,
  M6_MAX_LEGITIMACY_BP,
  M6_MAX_NPC_INSTITUTION_FOUNDINGS_PER_MONTH,
  M6_MAX_VILLAGE_FOUNDINGS_PER_MONTH,
  M6_MIN_LEGITIMACY_BP,
  M6_NATION_COLLAPSE_VACANT_MONTHS,
  M6_NPC_FOUNDING_BP,
  M6_NPC_WAR_BP,
  M6_PARENT_FOUNDING_COOLDOWN_MONTHS,
  M6_RESEARCH_MIN_SKILL_XP,
  M6_SECESSION_BP,
  M6_SECESSION_LEGITIMACY_THRESHOLD_BP,
  M6_SECESSION_LEGITIMACY_THRESHOLD_LAW_CODES_BP,
  M6_TOTAL_CURRENCY,
  M6_TRUCE_MONTHS_OTHER,
  M6_TRUCE_MONTHS_VICTORY,
  M6_VILLAGE_RATES,
  M6_WAR_CASUALTY_BP_LOSER,
  M6_WAR_CASUALTY_BP_WINNER,
  M6_WAR_CASUALTY_DIVISOR,
  M6_WAR_EXHAUSTION_MONTHS,
  M6_WAR_INDEMNITY_MAX,
  M6_WAR_SCORE_LIMIT,
  M6_WAR_SUPPLY_FOOD,
  M6_WAR_SUPPLY_FOOD_WITH_SUPPLY_TRAINS,
  M6_WAR_SUPPLY_MATERIALS,
} from '../../src/simulation/core/m6Types';
import {
  M6_ACADEMY_TRANSMISSION_INTERVAL_MONTHS,
  M6_ACADEMY_TRANSMISSION_KNOWLEDGE_PER_CYCLE,
  M6_ARCHIVE_CAPACITY_BASE,
  M6_ARCHIVE_CAPACITY_WITH_SEALING_LORE,
  M6_BLUEPRINT_DECLINING_MONTHS_TO_DISSOLVE,
  M6_BLUEPRINT_UNPAID_MONTHS_TO_DECLINE,
  M6_BLUEPRINT_VACANT_MONTHS_TO_DISSOLVE,
  M6_CONTENT_COUNTS,
  M6_CONTENT_HASH,
  M6_CONTENT_MANIFEST,
  M6_CONTENT_PACK,
  M6_CONTENT_RULES,
  M6_INITIAL_NATIONS,
  M6_LEGITIMACY_MONTHLY_CAMPAIGN_LOSER,
  M6_LEGITIMACY_MONTHLY_CAPITAL_COUNCIL,
  M6_LEGITIMACY_MONTHLY_CENSUS_COUNCIL,
  M6_LEGITIMACY_MONTHLY_RULER_PRESENT,
  M6_LEGITIMACY_MONTHLY_RULER_VACANT,
  M6_LEGITIMACY_MONTHLY_SUPPLY_SHORTAGE,
  M6_LEGITIMACY_MONTHLY_WAR_WINNER,
  M6_NEW_NATION_LEGITIMACY_BP,
  M6_NPC_FOUNDING_PARENT_MIN_CURRENCY,
  M6_NPC_FOUNDING_PARENT_MIN_FOOD,
  M6_NPC_FOUNDING_PARENT_MIN_POPULATION,
  M6_RESEARCH_BREAKTHROUGH_MAX_BP,
  M6_RESEARCH_BREAKTHROUGH_STEP_BP,
  M6_RESEARCH_POINTS_BASE,
  M6_RESEARCH_POINTS_MAX_PER_SCHOLAR,
  M6_RESEARCH_SKILL_XP_DIVISOR,
  M6_RESEARCH_STALL_CANCEL_MONTHS,
  M6_SECESSION_MAX_PER_MONTH,
  M6_SECESSION_NATION_COOLDOWN_MONTHS,
  M6_WAR_CASUALTY_MINIMUM,
  M6_WAR_DECLARATION_CAPITAL_MIN_FOOD,
  M6_WAR_DECLARATION_CAPITAL_MIN_MATERIALS,
  M6_WAR_DEFENSE_BASE_BP,
  M6_WAR_DEFENSE_FORTIFICATION_BONUS_BP,
  M6_WAR_GARRISON_BASE_STRENGTH,
  M6_WAR_GARRISON_FORTIFICATION_BONUS,
  M6_WAR_GARRISON_MILITIA_DRILL_BONUS,
  M6_WAR_MIN_STRENGTH,
  M6_WAR_PROBABILITY_SCALE_BP,
  M6_WAR_PROVOCATION_CAPITAL_FOOD_BELOW,
  M6_WAR_PROVOCATION_LEGITIMACY_BELOW_BP,
  M6_WAR_PROVOCATION_TARGET_FOOD_MULTIPLE,
  M6_WAR_STRENGTH_POPULATION_DIVISOR,
  M6_WAR_STRENGTH_SHORTAGE_DIVISOR,
  createM6ContentRegistry,
  m6BlueprintRecordSchema,
  m6Content,
  m6KnowledgeRecordSchema,
  m6RulesRecordSchema,
  type M6BlueprintRecord,
  type M6KnowledgeRecord,
  type M6RulesRecord,
} from '../../src/simulation/core/m6Content';

/** Independent literal oracles; do not derive these from production constants. */
const EXPECTED_BLUEPRINT_IDS = [
  'shinobi-m6:blueprint-granary',
  'shinobi-m6:blueprint-workshop',
  'shinobi-m6:blueprint-academy',
  'shinobi-m6:blueprint-archive',
  'shinobi-m6:blueprint-garrison',
  'shinobi-m6:blueprint-council',
] as const;
const EXPECTED_KNOWLEDGE_IDS = Array.from(
  { length: 12 },
  (_, index) => `shinobi-m6:knowledge-${String(index + 1).padStart(2, '0')}`,
);
const EXPECTED_DEFINITION_IDS = [
  ...EXPECTED_BLUEPRINT_IDS,
  ...EXPECTED_KNOWLEDGE_IDS,
  'shinobi-m6:rules',
];

const EXPECTED_BLUEPRINTS: readonly M6BlueprintRecord[] = [
  {
    blueprintId: 'shinobi-m6:blueprint-granary',
    roleSlots: ['steward'],
    buildCost: { food: 10, materials: 0 },
    upkeep: { food: 1, materials: 0 },
    effect: { kind: 'host_food_per_month', amount: 3 },
    emergence: { kind: 'host_food_at_least', minimumFood: 40 },
    requiredKnowledgeId: null,
  },
  {
    blueprintId: 'shinobi-m6:blueprint-workshop',
    roleSlots: ['steward'],
    buildCost: { food: 12, materials: 0 },
    upkeep: { food: 1, materials: 0 },
    effect: { kind: 'host_materials_per_month', amount: 2 },
    emergence: { kind: 'host_materials_at_most', maximumMaterials: 2 },
    requiredKnowledgeId: null,
  },
  {
    blueprintId: 'shinobi-m6:blueprint-academy',
    roleSlots: ['scholar-1', 'scholar-2'],
    buildCost: { food: 8, materials: 4 },
    upkeep: { food: 1, materials: 0 },
    effect: {
      kind: 'research_and_transmission',
      researchProjects: 1,
      transmissionIntervalMonths: 6,
      transmissionKnowledgePerCycle: 1,
    },
    emergence: {
      kind: 'province_scholars_and_materials',
      minimumScholars: 2,
      minimumMaterials: 4,
    },
    requiredKnowledgeId: null,
  },
  {
    blueprintId: 'shinobi-m6:blueprint-archive',
    roleSlots: ['keeper'],
    buildCost: { food: 8, materials: 4 },
    upkeep: { food: 1, materials: 0 },
    effect: { kind: 'archive_storage', capacityBase: 4, capacityWithSealingLore: 6 },
    emergence: { kind: 'active_academy_and_low_carrier_knowledge', maximumCarriers: 2 },
    requiredKnowledgeId: 'shinobi-m6:knowledge-03',
  },
  {
    blueprintId: 'shinobi-m6:blueprint-garrison',
    roleSlots: ['captain'],
    buildCost: { food: 10, materials: 0 },
    upkeep: { food: 2, materials: 0 },
    effect: { kind: 'war_strength', amount: 5 },
    emergence: { kind: 'at_war_or_legitimacy_below', legitimacyBelowBP: 4000 },
    requiredKnowledgeId: null,
  },
  {
    blueprintId: 'shinobi-m6:blueprint-council',
    roleSlots: ['speaker'],
    buildCost: { food: 8, materials: 0 },
    upkeep: { food: 1, materials: 0 },
    effect: { kind: 'capital_council_legitimacy_per_month', amount: 100 },
    emergence: { kind: 'capital_and_legitimacy_below', legitimacyBelowBP: 5000 },
    requiredKnowledgeId: null,
  },
];

const FOOD = 'shinobi-m3:resource-food';
const MATERIALS = 'shinobi-m3:resource-materials';

const EXPECTED_KNOWLEDGE: readonly M6KnowledgeRecord[] = [
  {
    knowledgeId: 'shinobi-m6:knowledge-01',
    name: 'crop-rotation',
    domain: 'craft',
    prerequisiteIds: [],
    researchPoints: null,
    materialsPerMonth: null,
    effect: {
      kind: 'blueprint_resource_bonus',
      blueprintId: 'shinobi-m6:blueprint-granary',
      resourceId: FOOD,
      amount: 1,
    },
    initialKnown: true,
  },
  {
    knowledgeId: 'shinobi-m6:knowledge-02',
    name: 'forged-tools',
    domain: 'craft',
    prerequisiteIds: [],
    researchPoints: null,
    materialsPerMonth: null,
    effect: {
      kind: 'blueprint_resource_bonus',
      blueprintId: 'shinobi-m6:blueprint-workshop',
      resourceId: MATERIALS,
      amount: 1,
    },
    initialKnown: true,
  },
  {
    knowledgeId: 'shinobi-m6:knowledge-03',
    name: 'record-keeping',
    domain: 'governance',
    prerequisiteIds: [],
    researchPoints: null,
    materialsPerMonth: null,
    effect: { kind: 'unlock_blueprint', blueprintId: 'shinobi-m6:blueprint-archive' },
    initialKnown: true,
  },
  {
    knowledgeId: 'shinobi-m6:knowledge-04',
    name: 'militia-drill',
    domain: 'war',
    prerequisiteIds: [],
    researchPoints: null,
    materialsPerMonth: null,
    effect: { kind: 'garrison_strength_bonus', amount: 3 },
    initialKnown: true,
  },
  {
    knowledgeId: 'shinobi-m6:knowledge-05',
    name: 'irrigation',
    domain: 'craft',
    prerequisiteIds: ['shinobi-m6:knowledge-01'],
    researchPoints: 48,
    materialsPerMonth: 2,
    effect: {
      kind: 'blueprint_resource_bonus',
      blueprintId: 'shinobi-m6:blueprint-granary',
      resourceId: FOOD,
      amount: 2,
    },
    initialKnown: false,
  },
  {
    knowledgeId: 'shinobi-m6:knowledge-06',
    name: 'smelting',
    domain: 'craft',
    prerequisiteIds: ['shinobi-m6:knowledge-02'],
    researchPoints: 48,
    materialsPerMonth: 2,
    effect: {
      kind: 'blueprint_resource_bonus',
      blueprintId: 'shinobi-m6:blueprint-workshop',
      resourceId: MATERIALS,
      amount: 2,
    },
    initialKnown: false,
  },
  {
    knowledgeId: 'shinobi-m6:knowledge-07',
    name: 'supply-trains',
    domain: 'war',
    prerequisiteIds: ['shinobi-m6:knowledge-04'],
    researchPoints: 36,
    materialsPerMonth: 2,
    effect: { kind: 'war_supply_food_reduction', amount: 1, minimumFood: 1 },
    initialKnown: false,
  },
  {
    knowledgeId: 'shinobi-m6:knowledge-08',
    name: 'fortification',
    domain: 'war',
    prerequisiteIds: ['shinobi-m6:knowledge-04'],
    researchPoints: 48,
    materialsPerMonth: 2,
    effect: { kind: 'garrison_strength_and_defense_bonus', strength: 5, defenseBP: 500 },
    initialKnown: false,
  },
  {
    knowledgeId: 'shinobi-m6:knowledge-09',
    name: 'census',
    domain: 'governance',
    prerequisiteIds: ['shinobi-m6:knowledge-03'],
    researchPoints: 36,
    materialsPerMonth: 2,
    effect: { kind: 'census_capital_council_legitimacy_per_month', amount: 25 },
    initialKnown: false,
  },
  {
    knowledgeId: 'shinobi-m6:knowledge-10',
    name: 'law-codes',
    domain: 'governance',
    prerequisiteIds: ['shinobi-m6:knowledge-03', 'shinobi-m6:knowledge-09'],
    researchPoints: 72,
    materialsPerMonth: 3,
    effect: { kind: 'secession_threshold_override', thresholdBP: 2000 },
    initialKnown: false,
  },
  {
    knowledgeId: 'shinobi-m6:knowledge-11',
    name: 'sealing-lore',
    domain: 'lore',
    prerequisiteIds: ['shinobi-m6:knowledge-03'],
    researchPoints: 60,
    materialsPerMonth: 2,
    effect: { kind: 'archive_capacity_override', capacity: 6 },
    initialKnown: false,
  },
  {
    knowledgeId: 'shinobi-m6:knowledge-12',
    name: 'forbidden-scroll',
    domain: 'lore',
    prerequisiteIds: ['shinobi-m6:knowledge-11'],
    researchPoints: 96,
    materialsPerMonth: 3,
    effect: { kind: 'none' },
    initialKnown: false,
  },
];

const EXPECTED_INITIAL_NATIONS = [
  {
    nationId: 'nation-1',
    memberSettlementIds: [
      'shinobi-m3:settlement-s1',
      'shinobi-m3:settlement-s2',
      'shinobi-m3:settlement-s3',
    ],
    capitalSettlementId: 'shinobi-m3:settlement-s1',
    rulingClanId: 'shinobi-m3:clan-s1-s3',
    legitimacyBP: 6000,
  },
  {
    nationId: 'nation-2',
    memberSettlementIds: [
      'shinobi-m3:settlement-s4',
      'shinobi-m3:settlement-s5',
      'shinobi-m3:settlement-s6',
    ],
    capitalSettlementId: 'shinobi-m3:settlement-s4',
    rulingClanId: 'shinobi-m3:clan-s4-s6',
    legitimacyBP: 6000,
  },
];

const EXPECTED_RULES: M6RulesRecord = {
  emergenceBP: 1500,
  maxNpcInstitutionFoundingsPerMonth: 2,
  adultAgeMonths: 192,
  blueprintLifecycle: {
    unpaidMonthsToDecline: 3,
    vacantMonthsToDissolve: 6,
    decliningMonthsToDissolve: 12,
  },
  founding: {
    costCurrency: 12,
    costFood: 12,
    migrants: 200,
    parentMinPopulation: 600,
    parentMinPopulationAfter: 400,
    maxVillageFoundingsPerMonth: 1,
    parentCooldownMonths: 12,
    npcFoundingBP: 120,
    npcParentMinPopulation: 700,
    npcParentMinCurrency: 14,
    npcParentMinFood: 30,
  },
  villageRates: {
    food: { production: 8, consumption: 4 },
    materials: { production: 2, consumption: 1 },
    currency: { production: 0, consumption: 0 },
  },
  initialNations: EXPECTED_INITIAL_NATIONS,
  legitimacy: {
    initialBP: 6000,
    minBP: 0,
    maxBP: 10000,
    rulerPresentMonthly: 50,
    rulerVacantMonthly: -300,
    capitalCouncilMonthly: 100,
    censusCouncilMonthly: 25,
    supplyShortageMonthly: -200,
    campaignLoserMonthly: -300,
    warWinnerMonthly: 200,
  },
  secession: {
    thresholdBP: 3000,
    lawCodesThresholdBP: 2000,
    probabilityBP: 800,
    maxPerMonth: 1,
    nationCooldownMonths: 24,
    newNationLegitimacyBP: 5000,
  },
  war: {
    declaration: {
      capitalMinFood: 16,
      capitalMinMaterials: 4,
      npcBP: 250,
      provocationLegitimacyBelowBP: 4000,
      provocationCapitalFoodBelow: 6,
      provocationTargetFoodMultiple: 3,
    },
    supply: { food: 4, materials: 1, foodWithSupplyTrains: 3 },
    strength: {
      populationDivisor: 100,
      garrisonBase: 5,
      garrisonMilitiaDrillBonus: 3,
      garrisonFortificationBonus: 5,
      shortageDivisor: 2,
      defenseBaseBP: 2000,
      defenseFortificationBonusBP: 500,
      minimum: 1,
    },
    campaign: {
      scoreLimit: 3,
      exhaustionMonths: 24,
      collapseVacantMonths: 3,
      probabilityScaleBP: 10000,
    },
    casualties: { loserBP: 300, winnerBP: 100, divisor: 10000, minimum: 1 },
    peace: { indemnityMaxCurrency: 6, truceMonthsVictory: 24, truceMonthsOther: 12 },
  },
  research: {
    minScholarSkillXP: 60,
    skillXpDivisor: 100,
    pointsBase: 4,
    pointsMaxPerScholarPerMonth: 12,
    breakthroughBaseBP: 3500,
    breakthroughStepBP: 1500,
    breakthroughMaxBP: 10000,
    stallCancelMonths: 3,
    academyTransmissionIntervalMonths: 6,
    academyTransmissionKnowledgePerCycle: 1,
    archiveCapacityBase: 4,
    archiveCapacityWithSealingLore: 6,
  },
};

/** Pinned by tests/unit/m5Content.test.ts before M6 existed. */
const PINNED_BASE_PACK_HASHES = {
  core: 'sha256:15ef3c96c6b6cddd33ae6cc7befacc669b5219a71b881cc46d692b30ed533199',
  'shinobi-m1': 'sha256:198f31fd4dc3dff186914a6305a75ff392ac4d1bdf846160f563eda2568a70a7',
  'shinobi-m3': 'sha256:02d09654fb681810ea72ec6a25c5bf2d8a3b7f16e3660e4bd72401def23ed3f8',
  'shinobi-m4': 'sha256:4af87c5f6cd55cb5d0aaf3ffc9e384a95b1a5bfbc58450993646e8ce3aa69700',
  'shinobi-m5': 'sha256:e1c42345ef75dcccd5d51dbf2116ad66b8ea1e4c654b2978876e8327f9a153e2',
} as const;
const PINNED_M4_MANIFEST_HASH = 'sha256:ad9bd78892859237e96079743674964c5eb324bb276f07f1c9484c4a4a0ab468';
const PINNED_M5_MANIFEST_HASH = 'sha256:3252db1bdac0968c1e3c6007a2e0cced183ec2864272e3db27f0dd7c0b50974a';
const PINNED_M6_PACK_HASH = 'sha256:e235306c4c9cfb2997782ed5ba0f291dbec8092a655418718235ad59469a6fbf';
const PINNED_M6_MANIFEST_HASH = 'sha256:5377799f7d132ef261ed2814b2e13546cb66180eafcc15b8b636e5fe4aba58dc';

function replaceDefinitionData(
  pack: ContentPack,
  definitionId: string,
  update: (data: JsonValue) => JsonValue,
): ContentPack {
  return {
    id: pack.id,
    version: pack.version,
    definitions: pack.definitions.map((definition) => (definition.id === definitionId
      ? { ...definition, data: update(structuredClone(definition.data)) }
      : definition)),
  };
}

function packWithout(pack: ContentPack, definitionId: string): ContentPack {
  return {
    id: pack.id,
    version: pack.version,
    definitions: pack.definitions.filter((definition) => definition.id !== definitionId),
  };
}

function packWithExtraDefinition(pack: ContentPack, definition: ContentPack['definitions'][number]): ContentPack {
  return {
    id: pack.id,
    version: pack.version,
    definitions: [...pack.definitions, definition],
  };
}

function boundContent(pack: ContentPack) {
  return m6Content(createM6ContentRegistry(createM5ContentRegistry(), pack));
}

function recordData(definitionId: string): Record<string, JsonValue> {
  const definition = M6_CONTENT_PACK.definitions.find(({ id }) => id === definitionId);
  if (definition === undefined) throw new Error(`missing fixture definition ${definitionId}`);
  return definition.data as Record<string, JsonValue>;
}

function prerequisiteClosure(
  seed: ReadonlySet<string>,
  prerequisites: ReadonlyMap<string, readonly string[]>,
): Set<string> {
  const closed = new Set(seed);
  const stack = [...seed];
  while (stack.length > 0) {
    const id = stack.pop()!;
    for (const prerequisite of prerequisites.get(id) ?? []) {
      if (!closed.has(prerequisite)) {
        closed.add(prerequisite);
        stack.push(prerequisite);
      }
    }
  }
  return closed;
}

function prerequisiteGraphHasCycle(
  ids: ReadonlySet<string>,
  prerequisites: ReadonlyMap<string, readonly string[]>,
): boolean {
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (id: string): boolean => {
    const current = state.get(id);
    if (current === 'visiting') return true;
    if (current === 'done') return false;
    state.set(id, 'visiting');
    for (const prerequisite of prerequisites.get(id) ?? []) {
      if (ids.has(prerequisite) && visit(prerequisite)) return true;
    }
    state.set(id, 'done');
    return false;
  };
  for (const id of ids) {
    if (visit(id)) return true;
  }
  return false;
}

describe('M6 content registry composition and additive registration', () => {
  it('registers the M6 definition kinds and shinobi-m6@1.0.0 pack additively without changing M5', () => {
    expect(M6_CONTENT_DEFINITION_KINDS).toEqual(['m6_blueprint', 'm6_knowledge', 'm6_rules']);
    expect(M6_CONTENT_PACK_REGISTRATION).toEqual({
      id: 'shinobi-m6',
      version: '1.0.0',
      packVersion: 'shinobi-m6@1.0.0',
    });
    expect(M6_CONTENT_PACK_REGISTRATION.id).toBe(M6_CONTENT_PACK_ID);
    expect(M6_CONTENT_PACK_REGISTRATION.version).toBe(M6_CONTENT_VERSION);
    expect(M6_CONTENT_PACK_REGISTRATION.packVersion).toBe(M6_CONTENT_PACK_VERSION);

    const base = createM5ContentRegistry();
    expect(base.manifest().hash).toBe(PINNED_M5_MANIFEST_HASH);
    const extended = base.withPacks(M6_CONTENT_PACK);
    expect(extended.manifest()).toEqual(M6_CONTENT_MANIFEST);
    expect(base.manifest().hash).toBe(PINNED_M5_MANIFEST_HASH);
    expect(new ContentRegistry([M6_CONTENT_PACK]).manifest().packs[0]?.id).toBe('shinobi-m6');
  });

  it('pins the unchanged core/M1/M3/M4/M5 pack hashes and adds shinobi-m6@1.0.0', () => {
    const base = createM5ContentRegistry();
    const baseManifest = base.manifest();
    const combined = createM6ContentRegistry();
    const combinedManifest = combined.manifest();

    expect(baseManifest.hash).toBe(PINNED_M5_MANIFEST_HASH);
    expect(baseManifest.packs.map(({ id, hash }) => [id, hash]))
      .toEqual(Object.entries(PINNED_BASE_PACK_HASHES));
    expect(combinedManifest.packs.map(({ id }) => id)).toEqual([
      'core', 'shinobi-m1', 'shinobi-m3', 'shinobi-m4', 'shinobi-m5', 'shinobi-m6',
    ]);
    for (const basePack of baseManifest.packs) {
      expect(combinedManifest.packs.find(({ id }) => id === basePack.id)).toEqual(basePack);
    }
    const m6Pack = combinedManifest.packs.find(({ id }) => id === 'shinobi-m6');
    expect(m6Pack?.version).toBe('1.0.0');
    expect(m6Pack?.hash).toBe(PINNED_M6_PACK_HASH);
    expect(combinedManifest.hash).not.toBe(baseManifest.hash);
    expect(combinedManifest.hash).not.toBe(PINNED_M4_MANIFEST_HASH);
    expect(M6_CONTENT_MANIFEST).toEqual(combinedManifest);
    expect(M6_CONTENT_HASH).toBe(combinedManifest.hash);
    expect(M6_CONTENT_HASH).toBe(PINNED_M6_MANIFEST_HASH);
    expect(combined.definitions().filter(({ id }) => !id.startsWith('shinobi-m6:')))
      .toEqual(base.definitions());
    expect(combined.m3Map()).toEqual(base.m3Map());
    expect(combined.m1Content()).toEqual(base.m1Content());
  });

  it('pins the M6 content pack identity, definition count and deterministic hash', () => {
    expect(M6_CONTENT_PACK.id).toBe('shinobi-m6');
    expect(M6_CONTENT_PACK.id).toBe(M6_CONTENT_PACK_ID);
    expect(M6_CONTENT_PACK.version).toBe('1.0.0');
    expect(M6_CONTENT_PACK.version).toBe(M6_CONTENT_VERSION);
    expect(M6_CONTENT_PACK_VERSION).toBe('shinobi-m6@1.0.0');
    expect(M6_CONTENT_PACK.definitions).toHaveLength(19);
    expect(M6_CONTENT_PACK.definitions.map(({ id }) => id)).toEqual(EXPECTED_DEFINITION_IDS);
    expect(M6_CONTENT_PACK.definitions.every(({ version }) => version === '1.0.0')).toBe(true);
    expect(createM6ContentRegistry().manifest()).toEqual(M6_CONTENT_MANIFEST);
    expect(M6_CONTENT_MANIFEST.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(M6_CONTENT_COUNTS).toEqual({
      blueprints: 6,
      knowledge: 12,
      initialKnownKnowledge: 4,
      rules: 1,
    });
  });

  it('exposes frozen strict records through the content resolver', () => {
    const registry = createM6ContentRegistry();
    const content = m6Content(registry);

    expect(content.manifest).toEqual(registry.manifest());
    expect(content.contentHash).toBe(registry.manifest().hash);
    expect(content.contentHash).toBe(M6_CONTENT_HASH);
    expect(content.counts).toEqual(M6_CONTENT_COUNTS);
    expect(content.blueprints()).toHaveLength(6);
    expect(content.knowledgeEntries()).toHaveLength(12);
    expect(content.rules()).toEqual(M6_CONTENT_RULES);

    expect(Object.isFrozen(content)).toBe(true);
    expect(Object.isFrozen(content.blueprints())).toBe(true);
    expect(Object.isFrozen(content.knowledgeEntries())).toBe(true);
    expect(Object.isFrozen(content.rules())).toBe(true);
    expect(Object.isFrozen(M6_CONTENT_PACK)).toBe(true);
    expect(Object.isFrozen(M6_CONTENT_PACK.definitions)).toBe(true);
    expect(Object.isFrozen(content.blueprints()[0])).toBe(true);
    expect(Object.isFrozen(content.knowledgeEntries()[0])).toBe(true);
    expect(Object.isFrozen(content.rules().war)).toBe(true);

    for (const record of content.blueprints()) {
      expect(content.blueprint(record.blueprintId)).toBe(record);
      expect(m6BlueprintRecordSchema.parse(record)).toEqual(record);
    }
    for (const record of content.knowledgeEntries()) {
      expect(content.knowledgeEntry(record.knowledgeId)).toBe(record);
      expect(m6KnowledgeRecordSchema.parse(record)).toEqual(record);
    }
    expect(m6RulesRecordSchema.parse(content.rules())).toEqual(content.rules());
    expect(() => content.blueprint('shinobi-m6:blueprint-unknown')).toThrow(/Unknown M6 blueprint/);
    expect(() => content.knowledgeEntry('shinobi-m6:knowledge-99')).toThrow(/Unknown M6 knowledge/);
  });
});

describe('M6 blueprint catalog (design §3.2)', () => {
  it('defines exactly the six frozen blueprints with frozen slots, costs, upkeep, effects, emergence and unlocks', () => {
    const content = m6Content();
    expect(CIVICS_BLUEPRINT_IDS).toEqual(EXPECTED_BLUEPRINT_IDS);
    expect(content.blueprints().map(({ blueprintId }) => blueprintId)).toEqual([...EXPECTED_BLUEPRINT_IDS]);
    expect(content.blueprints()).toEqual(EXPECTED_BLUEPRINTS);

    for (const record of content.blueprints()) {
      expect(m6BlueprintRecordSchema.parse(record)).toEqual(record);
      expect(record.roleSlots).toEqual([...CIVICS_BLUEPRINT_SLOT_IDS[record.blueprintId]]);
      expect(record.requiredKnowledgeId).toBe(CIVICS_BLUEPRINT_REQUIRED_KNOWLEDGE[record.blueprintId]);
    }
    const bySuffix = new Map(content.blueprints().map((record) => [
      record.blueprintId.replace('shinobi-m6:blueprint-', ''),
      record,
    ]));
    expect(bySuffix.get('granary')?.effect).toEqual({ kind: 'host_food_per_month', amount: 3 });
    expect(bySuffix.get('workshop')?.effect).toEqual({ kind: 'host_materials_per_month', amount: 2 });
    expect(bySuffix.get('academy')?.effect).toEqual({
      kind: 'research_and_transmission',
      researchProjects: 1,
      transmissionIntervalMonths: 6,
      transmissionKnowledgePerCycle: 1,
    });
    expect(bySuffix.get('archive')?.effect).toEqual({
      kind: 'archive_storage',
      capacityBase: 4,
      capacityWithSealingLore: 6,
    });
    expect(bySuffix.get('garrison')?.effect).toEqual({ kind: 'war_strength', amount: 5 });
    expect(bySuffix.get('council')?.effect).toEqual({
      kind: 'capital_council_legitimacy_per_month',
      amount: 100,
    });
  });

  it('rejects blueprint slot, unlock and rules-consistency drift in a generated pack', () => {
    const slotDrift = replaceDefinitionData(M6_CONTENT_PACK, 'shinobi-m6:blueprint-granary', (data) => ({
      ...(data as Record<string, JsonValue>),
      roleSlots: ['keeper'],
    }));
    expect(() => boundContent(slotDrift)).toThrow(/role slots/i);

    const unlockDrift = replaceDefinitionData(M6_CONTENT_PACK, 'shinobi-m6:blueprint-archive', (data) => ({
      ...(data as Record<string, JsonValue>),
      requiredKnowledgeId: null,
    }));
    expect(() => boundContent(unlockDrift)).toThrow(/unlock/i);

    const capacityDrift = replaceDefinitionData(M6_CONTENT_PACK, 'shinobi-m6:blueprint-archive', (data) => {
      const record = data as Record<string, JsonValue>;
      const effect = record.effect as Record<string, JsonValue>;
      return { ...record, effect: { ...effect, capacityBase: 5 } };
    });
    expect(() => boundContent(capacityDrift)).toThrow(/consisten|capacity/i);

    const granularityDrift = replaceDefinitionData(M6_CONTENT_PACK, 'shinobi-m6:blueprint-granary', (data) => {
      const record = data as Record<string, JsonValue>;
      return { ...record, buildCost: { ...(record.buildCost as Record<string, JsonValue>), gold: 1 } };
    });
    expect(() => boundContent(granularityDrift)).toThrow();
  });
});

describe('M6 knowledge catalog (design §3.3)', () => {
  it('defines exactly the twelve frozen knowledge entries with prerequisites, research costs, effects and initial flags', () => {
    const content = m6Content();
    expect(CIVICS_KNOWLEDGE_IDS).toEqual(EXPECTED_KNOWLEDGE_IDS);
    expect(content.knowledgeEntries().map(({ knowledgeId }) => knowledgeId)).toEqual(EXPECTED_KNOWLEDGE_IDS);
    expect(content.knowledgeEntries()).toEqual(EXPECTED_KNOWLEDGE);

    for (const record of content.knowledgeEntries()) {
      expect(m6KnowledgeRecordSchema.parse(record)).toEqual(record);
      expect(record.prerequisiteIds)
        .toEqual([...CIVICS_KNOWLEDGE_PREREQUISITES[record.knowledgeId]]);
      expect(record.initialKnown)
        .toBe((CIVICS_INITIAL_KNOWLEDGE_IDS as readonly string[]).includes(record.knowledgeId));
    }
    const initial = content.knowledgeEntries().filter(({ initialKnown }) => initialKnown);
    expect(initial).toHaveLength(4);
    expect(initial.map(({ knowledgeId }) => knowledgeId)).toEqual([...CIVICS_INITIAL_KNOWLEDGE_IDS]);
    expect(content.knowledgeEntry('shinobi-m6:knowledge-12').effect).toEqual({ kind: 'none' });
  });

  it('rejects prerequisite, initial-known and research-shape drift in a generated pack', () => {
    const prerequisiteDrift = replaceDefinitionData(M6_CONTENT_PACK, 'shinobi-m6:knowledge-05', (data) => ({
      ...(data as Record<string, JsonValue>),
      prerequisiteIds: [],
    }));
    expect(() => boundContent(prerequisiteDrift)).toThrow(/prerequisit/i);

    const initialDrift = replaceDefinitionData(M6_CONTENT_PACK, 'shinobi-m6:knowledge-05', (data) => ({
      ...(data as Record<string, JsonValue>),
      initialKnown: true,
    }));
    expect(() => boundContent(initialDrift)).toThrow(/initial-known/i);

    const initialCountDrift = replaceDefinitionData(M6_CONTENT_PACK, 'shinobi-m6:knowledge-04', (data) => ({
      ...(data as Record<string, JsonValue>),
      initialKnown: false,
    }));
    expect(() => boundContent(initialCountDrift)).toThrow(/initial-known/i);

    const partialResearchDrift = replaceDefinitionData(M6_CONTENT_PACK, 'shinobi-m6:knowledge-05', (data) => ({
      ...(data as Record<string, JsonValue>),
      materialsPerMonth: null,
    }));
    expect(() => boundContent(partialResearchDrift)).toThrow();

    const forbiddenDrift = replaceDefinitionData(M6_CONTENT_PACK, 'shinobi-m6:knowledge-12', (data) => ({
      ...(data as Record<string, JsonValue>),
      effect: { kind: 'garrison_strength_bonus', amount: 1 },
    }));
    expect(() => boundContent(forbiddenDrift)).toThrow(/knowledge-12/i);

    const extraFieldDrift = replaceDefinitionData(M6_CONTENT_PACK, 'shinobi-m6:knowledge-01', (data) => ({
      ...(data as Record<string, JsonValue>),
      extraField: true,
    }));
    expect(() => boundContent(extraFieldDrift)).toThrow();
  });

  it('property: arbitrary generated knowledge subsets have closed, acyclic, idempotent prerequisite closure', () => {
    const content = m6Content();
    const records = content.knowledgeEntries();
    const prerequisites = new Map<string, readonly string[]>(
      records.map((record) => [record.knowledgeId as string, [...record.prerequisiteIds] as string[]]),
    );
    const ids = [...EXPECTED_KNOWLEDGE_IDS];

    fc.assert(fc.property(
      fc.array(fc.constantFrom(...ids), { minLength: 1, maxLength: 12 }),
      (picked) => {
        const seed = new Set(picked);
        const closed = prerequisiteClosure(seed, prerequisites);

        expect([...seed].every((id) => closed.has(id))).toBe(true);
        for (const id of closed) {
          expect(prerequisites.has(id)).toBe(true);
          for (const prerequisite of prerequisites.get(id) ?? []) {
            expect(closed.has(prerequisite)).toBe(true);
            expect(prerequisites.has(prerequisite)).toBe(true);
          }
        }
        expect(prerequisiteClosure(closed, prerequisites)).toEqual(closed);
        expect(prerequisiteGraphHasCycle(closed, prerequisites)).toBe(false);

        const union = new Set<string>();
        for (const id of seed) {
          for (const member of prerequisiteClosure(new Set([id]), prerequisites)) union.add(member);
        }
        expect(closed).toEqual(union);
      },
    ), { numRuns: 150 });

    // Non-vacuous witnesses: closures must really grow along the deep prerequisite chain.
    expect([...prerequisiteClosure(new Set(['shinobi-m6:knowledge-12']), prerequisites)].sort())
      .toEqual(['shinobi-m6:knowledge-03', 'shinobi-m6:knowledge-11', 'shinobi-m6:knowledge-12']);
    expect([...prerequisiteClosure(new Set(['shinobi-m6:knowledge-10']), prerequisites)].sort())
      .toEqual(['shinobi-m6:knowledge-03', 'shinobi-m6:knowledge-09', 'shinobi-m6:knowledge-10']);
    expect(prerequisiteClosure(new Set(ids), prerequisites).size).toBe(12);
    expect(prerequisiteGraphHasCycle(new Set(ids), prerequisites)).toBe(false);
  });

  it('property: generated cyclic prerequisite mutations are rejected as cycles across all knowledge entries', () => {
    const base = createM5ContentRegistry();
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 4 }),
      fc.integer({ min: 0, max: 11 }),
      (cycleLength, start) => {
        const cycle = Array.from(
          { length: cycleLength },
          (_, index) => EXPECTED_KNOWLEDGE_IDS[(start + index) % EXPECTED_KNOWLEDGE_IDS.length]!,
        );
        const nextPrerequisite = new Map(cycle.map((id, index) => [
          id,
          [cycle[(index + 1) % cycleLength]!],
        ]));
        const pack: ContentPack = {
          id: M6_CONTENT_PACK.id,
          version: M6_CONTENT_PACK.version,
          definitions: M6_CONTENT_PACK.definitions.map((definition) => {
            const prereqs = nextPrerequisite.get(definition.id);
            if (prereqs === undefined) return definition;
            return {
              ...definition,
              data: { ...(definition.data as Record<string, JsonValue>), prerequisiteIds: prereqs },
            };
          }),
        };
        const registry = createM6ContentRegistry(base, pack);
        expect(() => m6Content(registry)).toThrow(/acyclic/i);
      },
    ), { numRuns: 60 });
  });

  it('property: exactly the four frozen initial knowledge entries are known across generated entry indices', () => {
    const initial = new Set<string>(CIVICS_INITIAL_KNOWLEDGE_IDS);
    fc.assert(fc.property(
      fc.integer({ min: 0, max: 11 }),
      (index) => {
        const record = m6Content().knowledgeEntries()[index]!;
        expect(record.initialKnown).toBe(initial.has(record.knowledgeId));
        expect(record.initialKnown).toBe(index < 4);
      },
    ), { numRuns: 60 });
    expect(CIVICS_INITIAL_KNOWLEDGE_IDS).toHaveLength(4);
    expect(new Set(CIVICS_INITIAL_KNOWLEDGE_IDS).size).toBe(4);
  });
});

describe('M6 rule constants (design §3.3-§3.4)', () => {
  it('pins every new M6 content rule constant to the design value', () => {
    expect({
      M6_ACADEMY_TRANSMISSION_INTERVAL_MONTHS,
      M6_ACADEMY_TRANSMISSION_KNOWLEDGE_PER_CYCLE,
      M6_ARCHIVE_CAPACITY_BASE,
      M6_ARCHIVE_CAPACITY_WITH_SEALING_LORE,
      M6_BLUEPRINT_DECLINING_MONTHS_TO_DISSOLVE,
      M6_BLUEPRINT_UNPAID_MONTHS_TO_DECLINE,
      M6_BLUEPRINT_VACANT_MONTHS_TO_DISSOLVE,
      M6_LEGITIMACY_MONTHLY_CAMPAIGN_LOSER,
      M6_LEGITIMACY_MONTHLY_CAPITAL_COUNCIL,
      M6_LEGITIMACY_MONTHLY_CENSUS_COUNCIL,
      M6_LEGITIMACY_MONTHLY_RULER_PRESENT,
      M6_LEGITIMACY_MONTHLY_RULER_VACANT,
      M6_LEGITIMACY_MONTHLY_SUPPLY_SHORTAGE,
      M6_LEGITIMACY_MONTHLY_WAR_WINNER,
      M6_NEW_NATION_LEGITIMACY_BP,
      M6_NPC_FOUNDING_PARENT_MIN_CURRENCY,
      M6_NPC_FOUNDING_PARENT_MIN_FOOD,
      M6_NPC_FOUNDING_PARENT_MIN_POPULATION,
      M6_RESEARCH_BREAKTHROUGH_MAX_BP,
      M6_RESEARCH_BREAKTHROUGH_STEP_BP,
      M6_RESEARCH_POINTS_BASE,
      M6_RESEARCH_POINTS_MAX_PER_SCHOLAR,
      M6_RESEARCH_SKILL_XP_DIVISOR,
      M6_RESEARCH_STALL_CANCEL_MONTHS,
      M6_SECESSION_MAX_PER_MONTH,
      M6_SECESSION_NATION_COOLDOWN_MONTHS,
      M6_WAR_CASUALTY_MINIMUM,
      M6_WAR_DECLARATION_CAPITAL_MIN_FOOD,
      M6_WAR_DECLARATION_CAPITAL_MIN_MATERIALS,
      M6_WAR_DEFENSE_BASE_BP,
      M6_WAR_DEFENSE_FORTIFICATION_BONUS_BP,
      M6_WAR_GARRISON_BASE_STRENGTH,
      M6_WAR_GARRISON_FORTIFICATION_BONUS,
      M6_WAR_GARRISON_MILITIA_DRILL_BONUS,
      M6_WAR_MIN_STRENGTH,
      M6_WAR_PROBABILITY_SCALE_BP,
      M6_WAR_PROVOCATION_CAPITAL_FOOD_BELOW,
      M6_WAR_PROVOCATION_LEGITIMACY_BELOW_BP,
      M6_WAR_PROVOCATION_TARGET_FOOD_MULTIPLE,
      M6_WAR_STRENGTH_POPULATION_DIVISOR,
      M6_WAR_STRENGTH_SHORTAGE_DIVISOR,
    }).toEqual({
      M6_ACADEMY_TRANSMISSION_INTERVAL_MONTHS: 6,
      M6_ACADEMY_TRANSMISSION_KNOWLEDGE_PER_CYCLE: 1,
      M6_ARCHIVE_CAPACITY_BASE: 4,
      M6_ARCHIVE_CAPACITY_WITH_SEALING_LORE: 6,
      M6_BLUEPRINT_DECLINING_MONTHS_TO_DISSOLVE: 12,
      M6_BLUEPRINT_UNPAID_MONTHS_TO_DECLINE: 3,
      M6_BLUEPRINT_VACANT_MONTHS_TO_DISSOLVE: 6,
      M6_LEGITIMACY_MONTHLY_CAMPAIGN_LOSER: -300,
      M6_LEGITIMACY_MONTHLY_CAPITAL_COUNCIL: 100,
      M6_LEGITIMACY_MONTHLY_CENSUS_COUNCIL: 25,
      M6_LEGITIMACY_MONTHLY_RULER_PRESENT: 50,
      M6_LEGITIMACY_MONTHLY_RULER_VACANT: -300,
      M6_LEGITIMACY_MONTHLY_SUPPLY_SHORTAGE: -200,
      M6_LEGITIMACY_MONTHLY_WAR_WINNER: 200,
      M6_NEW_NATION_LEGITIMACY_BP: 5000,
      M6_NPC_FOUNDING_PARENT_MIN_CURRENCY: 14,
      M6_NPC_FOUNDING_PARENT_MIN_FOOD: 30,
      M6_NPC_FOUNDING_PARENT_MIN_POPULATION: 700,
      M6_RESEARCH_BREAKTHROUGH_MAX_BP: 10000,
      M6_RESEARCH_BREAKTHROUGH_STEP_BP: 1500,
      M6_RESEARCH_POINTS_BASE: 4,
      M6_RESEARCH_POINTS_MAX_PER_SCHOLAR: 12,
      M6_RESEARCH_SKILL_XP_DIVISOR: 100,
      M6_RESEARCH_STALL_CANCEL_MONTHS: 3,
      M6_SECESSION_MAX_PER_MONTH: 1,
      M6_SECESSION_NATION_COOLDOWN_MONTHS: 24,
      M6_WAR_CASUALTY_MINIMUM: 1,
      M6_WAR_DECLARATION_CAPITAL_MIN_FOOD: 16,
      M6_WAR_DECLARATION_CAPITAL_MIN_MATERIALS: 4,
      M6_WAR_DEFENSE_BASE_BP: 2000,
      M6_WAR_DEFENSE_FORTIFICATION_BONUS_BP: 500,
      M6_WAR_GARRISON_BASE_STRENGTH: 5,
      M6_WAR_GARRISON_FORTIFICATION_BONUS: 5,
      M6_WAR_GARRISON_MILITIA_DRILL_BONUS: 3,
      M6_WAR_MIN_STRENGTH: 1,
      M6_WAR_PROBABILITY_SCALE_BP: 10000,
      M6_WAR_PROVOCATION_CAPITAL_FOOD_BELOW: 6,
      M6_WAR_PROVOCATION_LEGITIMACY_BELOW_BP: 4000,
      M6_WAR_PROVOCATION_TARGET_FOOD_MULTIPLE: 3,
      M6_WAR_STRENGTH_POPULATION_DIVISOR: 100,
      M6_WAR_STRENGTH_SHORTAGE_DIVISOR: 2,
    });
  });

  it('pins the §3.3/§3.4 rule record, its initial nations and the frozen m6Types values it binds', () => {
    const content = m6Content();
    expect(content.rules()).toEqual(EXPECTED_RULES);
    expect(M6_CONTENT_RULES).toEqual(EXPECTED_RULES);
    expect(M6_INITIAL_NATIONS).toEqual(EXPECTED_INITIAL_NATIONS);
    expect(M6_INITIAL_NATIONS).toHaveLength(M6_INITIAL_NATION_COUNT);
    expect(m6RulesRecordSchema.parse(content.rules())).toEqual(content.rules());

    expect({
      M6_EMERGENCE_BP,
      M6_MAX_NPC_INSTITUTION_FOUNDINGS_PER_MONTH,
      M6_ADULT_AGE_MONTHS,
      M6_FOUNDING_COST_CURRENCY,
      M6_FOUNDING_COST_FOOD,
      M6_FOUNDING_MIGRANTS,
      M6_FOUNDING_PARENT_MIN_POPULATION,
      M6_FOUNDING_PARENT_MIN_POPULATION_AFTER,
      M6_MAX_VILLAGE_FOUNDINGS_PER_MONTH,
      M6_PARENT_FOUNDING_COOLDOWN_MONTHS,
      M6_NPC_FOUNDING_BP,
      M6_VILLAGE_RATES,
      M6_INITIAL_LEGITIMACY_BP,
      M6_MIN_LEGITIMACY_BP,
      M6_MAX_LEGITIMACY_BP,
      M6_SECESSION_LEGITIMACY_THRESHOLD_BP,
      M6_SECESSION_LEGITIMACY_THRESHOLD_LAW_CODES_BP,
      M6_SECESSION_BP,
      M6_NPC_WAR_BP,
      M6_WAR_SCORE_LIMIT,
      M6_WAR_EXHAUSTION_MONTHS,
      M6_NATION_COLLAPSE_VACANT_MONTHS,
      M6_TRUCE_MONTHS_VICTORY,
      M6_TRUCE_MONTHS_OTHER,
      M6_WAR_SUPPLY_FOOD,
      M6_WAR_SUPPLY_MATERIALS,
      M6_WAR_SUPPLY_FOOD_WITH_SUPPLY_TRAINS,
      M6_WAR_INDEMNITY_MAX,
      M6_WAR_CASUALTY_BP_LOSER,
      M6_WAR_CASUALTY_BP_WINNER,
      M6_WAR_CASUALTY_DIVISOR,
      M6_RESEARCH_MIN_SKILL_XP,
      M6_BREAKTHROUGH_BASE_BP,
      M6_INITIAL_TOTAL_POPULATION,
      M6_TOTAL_CURRENCY,
    }).toEqual({
      M6_EMERGENCE_BP: 1500,
      M6_MAX_NPC_INSTITUTION_FOUNDINGS_PER_MONTH: 2,
      M6_ADULT_AGE_MONTHS: 192,
      M6_FOUNDING_COST_CURRENCY: 12,
      M6_FOUNDING_COST_FOOD: 12,
      M6_FOUNDING_MIGRANTS: 200,
      M6_FOUNDING_PARENT_MIN_POPULATION: 600,
      M6_FOUNDING_PARENT_MIN_POPULATION_AFTER: 400,
      M6_MAX_VILLAGE_FOUNDINGS_PER_MONTH: 1,
      M6_PARENT_FOUNDING_COOLDOWN_MONTHS: 12,
      M6_NPC_FOUNDING_BP: 120,
      M6_VILLAGE_RATES: {
        food: { production: 8, consumption: 4 },
        materials: { production: 2, consumption: 1 },
        currency: { production: 0, consumption: 0 },
      },
      M6_INITIAL_LEGITIMACY_BP: 6000,
      M6_MIN_LEGITIMACY_BP: 0,
      M6_MAX_LEGITIMACY_BP: 10000,
      M6_SECESSION_LEGITIMACY_THRESHOLD_BP: 3000,
      M6_SECESSION_LEGITIMACY_THRESHOLD_LAW_CODES_BP: 2000,
      M6_SECESSION_BP: 800,
      M6_NPC_WAR_BP: 250,
      M6_WAR_SCORE_LIMIT: 3,
      M6_WAR_EXHAUSTION_MONTHS: 24,
      M6_NATION_COLLAPSE_VACANT_MONTHS: 3,
      M6_TRUCE_MONTHS_VICTORY: 24,
      M6_TRUCE_MONTHS_OTHER: 12,
      M6_WAR_SUPPLY_FOOD: 4,
      M6_WAR_SUPPLY_MATERIALS: 1,
      M6_WAR_SUPPLY_FOOD_WITH_SUPPLY_TRAINS: 3,
      M6_WAR_INDEMNITY_MAX: 6,
      M6_WAR_CASUALTY_BP_LOSER: 300,
      M6_WAR_CASUALTY_BP_WINNER: 100,
      M6_WAR_CASUALTY_DIVISOR: 10000,
      M6_RESEARCH_MIN_SKILL_XP: 60,
      M6_BREAKTHROUGH_BASE_BP: 3500,
      M6_INITIAL_TOTAL_POPULATION: 6000,
      M6_TOTAL_CURRENCY: 144,
    });
  });

  it('rejects invalid rules records and unknown strict fields', () => {
    const mutated = replaceDefinitionData(M6_CONTENT_PACK, 'shinobi-m6:rules', (data) => ({
      ...(data as Record<string, JsonValue>),
      emergenceBP: -1,
    }));
    expect(() => boundContent(mutated)).toThrow();

    const extraField = replaceDefinitionData(M6_CONTENT_PACK, 'shinobi-m6:rules', (data) => ({
      ...(data as Record<string, JsonValue>),
      speculativeKnob: 1,
    }));
    expect(() => boundContent(extraField)).toThrow();

    const unknownRulingClan = replaceDefinitionData(M6_CONTENT_PACK, 'shinobi-m6:rules', (data) => {
      const record = data as Record<string, JsonValue>;
      const nations = record.initialNations as Record<string, JsonValue>[];
      return {
        ...record,
        initialNations: nations.map((nation, index) => (index === 0
          ? { ...nation, rulingClanId: 'shinobi-m5:clan-1' }
          : nation)),
      };
    });
    expect(() => boundContent(unknownRulingClan)).toThrow(/initial nation/i);

    const capitalOutsideMembers = replaceDefinitionData(M6_CONTENT_PACK, 'shinobi-m6:rules', (data) => {
      const record = data as Record<string, JsonValue>;
      const nations = record.initialNations as Record<string, JsonValue>[];
      return {
        ...record,
        initialNations: nations.map((nation, index) => (index === 1
          ? { ...nation, capitalSettlementId: 'shinobi-m3:settlement-s1' }
          : nation)),
      };
    });
    expect(() => boundContent(capitalOutsideMembers)).toThrow(/initial nation/i);
  });
});

describe('M6 content hash determinism and registry validation', () => {
  it('property: content hash is deterministic, order-independent and changes when content changes', () => {
    fc.assert(fc.property(
      fc.array(fc.integer({ min: 0, max: 2_147_483_647 }), { minLength: 19, maxLength: 19 }),
      (keys) => {
        const ordered = M6_CONTENT_PACK.definitions
          .map((definition, index) => ({ definition, key: keys[index]!, index }))
          .sort((left, right) => left.key - right.key || left.index - right.index)
          .map(({ definition }) => definition);
        const reordered: ContentPack = {
          id: M6_CONTENT_PACK.id,
          version: M6_CONTENT_PACK.version,
          definitions: ordered,
        };
        const registry = createM6ContentRegistry(createM5ContentRegistry(), reordered);
        expect(registry.manifest()).toEqual(M6_CONTENT_MANIFEST);
        expect(m6Content(registry).contentHash).toBe(M6_CONTENT_HASH);
        expect(createM6ContentRegistry(createM5ContentRegistry(), reordered).manifest().hash)
          .toBe(M6_CONTENT_HASH);
      },
    ), { numRuns: 80 });

    fc.assert(fc.property(
      fc.integer({ min: 0, max: 18 }),
      fc.integer({ min: 0, max: 1_000_000 }),
      (index, value) => {
        const definition = M6_CONTENT_PACK.definitions[index]!;
        let mutated = definition;
        if (definition.kind === 'm6_blueprint') {
          const record = structuredClone(definition.data) as Record<string, JsonValue>;
          const buildCost = record.buildCost as Record<string, JsonValue>;
          buildCost.food = Number(buildCost.food) + 1 + value;
          mutated = { ...definition, data: record };
        } else if (definition.kind === 'm6_knowledge') {
          const record = structuredClone(definition.data) as Record<string, JsonValue>;
          record.name = `mutated-${value}`;
          mutated = { ...definition, data: record };
        } else {
          const record = structuredClone(definition.data) as Record<string, JsonValue>;
          record.emergenceBP = 1_501 + (value % 1_000);
          mutated = { ...definition, data: record };
        }
        const mutatedPack: ContentPack = {
          id: M6_CONTENT_PACK.id,
          version: M6_CONTENT_PACK.version,
          definitions: M6_CONTENT_PACK.definitions.map((entry) => (entry.id === definition.id ? mutated : entry)),
        };
        const first = createM6ContentRegistry(createM5ContentRegistry(), mutatedPack).manifest().hash;
        const second = createM6ContentRegistry(createM5ContentRegistry(), mutatedPack).manifest().hash;
        expect(first).toBe(second);
        expect(first).not.toBe(M6_CONTENT_HASH);
        expect(m6Content(createM6ContentRegistry(createM5ContentRegistry(), mutatedPack)).contentHash)
          .toBe(first);
      },
    ), { numRuns: 60 });
  });

  it('property: definition ids are unique and generated duplicate-id packs are rejected', () => {
    const ids = M6_CONTENT_PACK.definitions.map(({ id }) => id);
    expect(new Set(ids).size).toBe(19);
    expect(ids).toEqual(EXPECTED_DEFINITION_IDS);
    expect(new Set(M6_CONTENT_PACK.definitions.map(({ kind }) => kind)))
      .toEqual(new Set(['m6_blueprint', 'm6_knowledge', 'm6_rules']));

    fc.assert(fc.property(
      fc.tuple(fc.integer({ min: 0, max: 18 }), fc.integer({ min: 0, max: 18 })),
      ([sourceIndex, targetIndex]) => {
        fc.pre(sourceIndex !== targetIndex);
        const sourceId = M6_CONTENT_PACK.definitions[sourceIndex]!.id;
        const duplicated: ContentPack = {
          id: M6_CONTENT_PACK.id,
          version: M6_CONTENT_PACK.version,
          definitions: M6_CONTENT_PACK.definitions.map((definition, index) => (
            index === targetIndex ? { ...definition, id: sourceId } : definition
          )),
        };
        expect(() => createM6ContentRegistry(createM5ContentRegistry(), duplicated))
          .toThrow(/Duplicate content definition id/i);
      },
    ), { numRuns: 80 });
  });

  it('rejects missing, version-mismatched, misplaced and malformed M6 packs', () => {
    expect(() => m6Content(createM5ContentRegistry())).toThrow(/shinobi-m6 content pack/);
    expect(() => m6Content(createM6ContentRegistry(createCoreRegistry(), M6_CONTENT_PACK)))
      .toThrow(/frozen shinobi-m1 content pack/);

    const versionDrift: ContentPack = { ...M6_CONTENT_PACK, version: '1.0.1' };
    expect(() => createM6ContentRegistry(createM5ContentRegistry(), versionDrift)).toThrow(/1\.0\.0/);

    const definitionVersionDrift = replaceDefinitionData(
      M6_CONTENT_PACK,
      'shinobi-m6:blueprint-granary',
      (data) => data,
    );
    const versionedDefinitions: ContentPack = {
      ...definitionVersionDrift,
      definitions: definitionVersionDrift.definitions.map((definition) => (
        definition.id === 'shinobi-m6:blueprint-granary'
          ? { ...definition, version: '1.0.1' }
          : definition
      )),
    };
    expect(() => boundContent(versionedDefinitions)).toThrow(/version 1\.0\.0/);

    const misplacedKindPack: ContentPack = {
      id: M6_CONTENT_PACK.id,
      version: M6_CONTENT_PACK.version,
      definitions: [
        ...M6_CONTENT_PACK.definitions,
        {
          id: 'other:blueprint-stray',
          kind: 'm6_blueprint',
          version: '1.0.0',
          data: structuredClone(M6_CONTENT_PACK.definitions[0]!.data),
        },
      ],
    };
    expect(() => createM6ContentRegistry(createM5ContentRegistry(), misplacedKindPack))
      .toThrow(/misplaced/i);

    const unknownKindPack = packWithExtraDefinition(M6_CONTENT_PACK, {
      id: 'shinobi-m6:extra',
      kind: 'm6_bogus',
      version: '1.0.0',
      data: {},
    });
    expect(() => createM6ContentRegistry(createM5ContentRegistry(), unknownKindPack))
      .toThrow(/kind/i);
    expect(() => boundContent(unknownKindPack)).toThrow(/kind/i);

    const missingBlueprintPack = packWithout(M6_CONTENT_PACK, 'shinobi-m6:blueprint-granary');
    expect(() => boundContent(missingBlueprintPack)).toThrow(/six frozen blueprints/i);

    const missingKnowledgePack = packWithout(M6_CONTENT_PACK, 'shinobi-m6:knowledge-12');
    expect(() => boundContent(missingKnowledgePack)).toThrow(/twelve frozen knowledge/i);

    const missingRulesPack = packWithout(M6_CONTENT_PACK, 'shinobi-m6:rules');
    expect(() => boundContent(missingRulesPack)).toThrow(/exactly one m6_rules|requires.*m6_rules|rules/i);

    const duplicateRulesPack = packWithExtraDefinition(M6_CONTENT_PACK, {
      id: 'shinobi-m6:rules-2',
      kind: 'm6_rules',
      version: '1.0.0',
      data: structuredClone(recordData('shinobi-m6:rules')),
    });
    expect(() => boundContent(duplicateRulesPack)).toThrow(/m6_rules|rules/i);

    const wrongRulesIdPack = packWithExtraDefinition(
      packWithout(M6_CONTENT_PACK, 'shinobi-m6:rules'),
      {
        id: 'shinobi-m6:other-rules',
        kind: 'm6_rules',
        version: '1.0.0',
        data: structuredClone(recordData('shinobi-m6:rules')),
      },
    );
    expect(() => boundContent(wrongRulesIdPack)).toThrow(/shinobi-m6:rules/);

    const blueprintIdMismatchPack = replaceDefinitionData(
      M6_CONTENT_PACK,
      'shinobi-m6:blueprint-granary',
      (data) => ({ ...(data as Record<string, JsonValue>), blueprintId: 'shinobi-m6:blueprint-workshop' }),
    );
    expect(() => boundContent(blueprintIdMismatchPack)).toThrow(/must equal blueprintId|Duplicate/i);

    const knowledgeIdMismatchPack = replaceDefinitionData(
      M6_CONTENT_PACK,
      'shinobi-m6:knowledge-01',
      (data) => ({ ...(data as Record<string, JsonValue>), knowledgeId: 'shinobi-m6:knowledge-02' }),
    );
    expect(() => boundContent(knowledgeIdMismatchPack)).toThrow(/must equal knowledgeId|Duplicate/i);
  });

  it('rejects a tampered m6 blueprint/knowledge kind registered outside createM6ContentRegistry', () => {
    const misplaced = createM5ContentRegistry().withPacks({
      id: M6_CONTENT_PACK.id,
      version: M6_CONTENT_PACK.version,
      definitions: [
        ...M6_CONTENT_PACK.definitions,
        {
          id: 'shinobi-m5:knowledge-99',
          kind: 'm6_knowledge',
          version: '1.0.0',
          data: structuredClone(recordData('shinobi-m6:knowledge-01')),
        },
      ],
    });
    expect(() => m6Content(misplaced)).toThrow(/misplaced/i);
  });
});
