import { z } from 'zod';

import { deepFreeze } from './freeze';
import { compareStableIds } from './ids';
import {
  M6_CONTENT_DEFINITION_KINDS,
  M6_CONTENT_PACK_REGISTRATION,
  type ContentDefinition,
  type ContentManifest,
  type ContentPack,
  type ContentRegistry,
  type JsonValue,
} from './registry';
import { createM5ContentRegistry } from './m5Content';
import {
  M6_ADULT_AGE_MONTHS,
  M6_BREAKTHROUGH_BASE_BP,
  M6_CONTENT_PACK_ID,
  M6_CONTENT_VERSION,
  M6_EMERGENCE_BP,
  M6_FOUNDING_COST_CURRENCY,
  M6_FOUNDING_COST_FOOD,
  M6_FOUNDING_MIGRANTS,
  M6_FOUNDING_PARENT_MIN_POPULATION,
  M6_FOUNDING_PARENT_MIN_POPULATION_AFTER,
  M6_INITIAL_LEGITIMACY_BP,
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
} from './m6Types';
import {
  CIVICS_BLUEPRINT_IDS,
  CIVICS_BLUEPRINT_REQUIRED_KNOWLEDGE,
  CIVICS_BLUEPRINT_SLOT_IDS,
  CIVICS_INITIAL_KNOWLEDGE_IDS,
  CIVICS_KNOWLEDGE_IDS,
  CIVICS_KNOWLEDGE_PREREQUISITES,
  type CivicsBlueprintId,
  type CivicsKnowledgeId,
} from '../civics/types';

// ---------------------------------------------------------------------------
// M6 content rule constants (design §3.2-§3.4)
// ---------------------------------------------------------------------------

export const M6_BLUEPRINT_UNPAID_MONTHS_TO_DECLINE = 3;
export const M6_BLUEPRINT_VACANT_MONTHS_TO_DISSOLVE = 6;
export const M6_BLUEPRINT_DECLINING_MONTHS_TO_DISSOLVE = 12;

export const M6_NPC_FOUNDING_PARENT_MIN_POPULATION = 700;
export const M6_NPC_FOUNDING_PARENT_MIN_CURRENCY = 14;
export const M6_NPC_FOUNDING_PARENT_MIN_FOOD = 30;

export const M6_RESEARCH_POINTS_BASE = 4;
export const M6_RESEARCH_POINTS_MAX_PER_SCHOLAR = 12;
export const M6_RESEARCH_SKILL_XP_DIVISOR = 100;
export const M6_RESEARCH_BREAKTHROUGH_STEP_BP = 1_500;
export const M6_RESEARCH_BREAKTHROUGH_MAX_BP = 10_000;
export const M6_RESEARCH_STALL_CANCEL_MONTHS = 3;
export const M6_ACADEMY_TRANSMISSION_INTERVAL_MONTHS = 6;
export const M6_ACADEMY_TRANSMISSION_KNOWLEDGE_PER_CYCLE = 1;
export const M6_ARCHIVE_CAPACITY_BASE = 4;
export const M6_ARCHIVE_CAPACITY_WITH_SEALING_LORE = 6;

export const M6_NEW_NATION_LEGITIMACY_BP = 5_000;
export const M6_SECESSION_MAX_PER_MONTH = 1;
export const M6_SECESSION_NATION_COOLDOWN_MONTHS = 24;

export const M6_LEGITIMACY_MONTHLY_RULER_PRESENT = 50;
export const M6_LEGITIMACY_MONTHLY_RULER_VACANT = -300;
export const M6_LEGITIMACY_MONTHLY_CAPITAL_COUNCIL = 100;
export const M6_LEGITIMACY_MONTHLY_CENSUS_COUNCIL = 25;
export const M6_LEGITIMACY_MONTHLY_SUPPLY_SHORTAGE = -200;
export const M6_LEGITIMACY_MONTHLY_CAMPAIGN_LOSER = -300;
export const M6_LEGITIMACY_MONTHLY_WAR_WINNER = 200;

export const M6_WAR_DECLARATION_CAPITAL_MIN_FOOD = 16;
export const M6_WAR_DECLARATION_CAPITAL_MIN_MATERIALS = 4;
export const M6_WAR_PROVOCATION_LEGITIMACY_BELOW_BP = 4_000;
export const M6_WAR_PROVOCATION_CAPITAL_FOOD_BELOW = 6;
export const M6_WAR_PROVOCATION_TARGET_FOOD_MULTIPLE = 3;

export const M6_WAR_STRENGTH_POPULATION_DIVISOR = 100;
export const M6_WAR_GARRISON_BASE_STRENGTH = 5;
export const M6_WAR_GARRISON_MILITIA_DRILL_BONUS = 3;
export const M6_WAR_GARRISON_FORTIFICATION_BONUS = 5;
export const M6_WAR_STRENGTH_SHORTAGE_DIVISOR = 2;
export const M6_WAR_DEFENSE_BASE_BP = 2_000;
export const M6_WAR_DEFENSE_FORTIFICATION_BONUS_BP = 500;
export const M6_WAR_MIN_STRENGTH = 1;
export const M6_WAR_PROBABILITY_SCALE_BP = 10_000;
export const M6_WAR_CASUALTY_MINIMUM = 1;

export interface M6InitialNation {
  readonly nationId: string;
  readonly memberSettlementIds: readonly string[];
  readonly capitalSettlementId: string;
  readonly rulingClanId: string;
  readonly legitimacyBP: number;
}

/** Initial nations `nation-1` (S1-S3, capital S1) and `nation-2` (S4-S6, capital S4). */
export const M6_INITIAL_NATIONS: readonly M6InitialNation[] = deepFreeze([
  {
    nationId: 'nation-1',
    memberSettlementIds: [
      'shinobi-m3:settlement-s1',
      'shinobi-m3:settlement-s2',
      'shinobi-m3:settlement-s3',
    ],
    capitalSettlementId: 'shinobi-m3:settlement-s1',
    rulingClanId: 'shinobi-m3:clan-s1-s3',
    legitimacyBP: M6_INITIAL_LEGITIMACY_BP,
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
    legitimacyBP: M6_INITIAL_LEGITIMACY_BP,
  },
]);

// ---------------------------------------------------------------------------
// Strict content record schemas (kinds m6_blueprint, m6_knowledge, m6_rules)
// ---------------------------------------------------------------------------

const nonNegativeInt = z.number().int().min(0).max(1_000_000_000);
const positiveInt = z.number().int().min(1).max(1_000_000_000);
const signedInt = z.number().int().min(-1_000_000).max(1_000_000);

const blueprintIdSchema = z.enum(CIVICS_BLUEPRINT_IDS);
const knowledgeIdSchema = z.enum(CIVICS_KNOWLEDGE_IDS);
const resourceIdSchema = z.enum([
  'shinobi-m3:resource-food',
  'shinobi-m3:resource-materials',
  'shinobi-m3:resource-currency',
]);

const blueprintEffectSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('host_food_per_month'), amount: positiveInt }).strict(),
  z.object({ kind: z.literal('host_materials_per_month'), amount: positiveInt }).strict(),
  z.object({
    kind: z.literal('research_and_transmission'),
    researchProjects: positiveInt,
    transmissionIntervalMonths: positiveInt,
    transmissionKnowledgePerCycle: positiveInt,
  }).strict(),
  z.object({
    kind: z.literal('archive_storage'),
    capacityBase: positiveInt,
    capacityWithSealingLore: positiveInt,
  }).strict(),
  z.object({ kind: z.literal('war_strength'), amount: positiveInt }).strict(),
  z.object({ kind: z.literal('capital_council_legitimacy_per_month'), amount: positiveInt }).strict(),
]);

const blueprintEmergenceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('host_food_at_least'), minimumFood: nonNegativeInt }).strict(),
  z.object({ kind: z.literal('host_materials_at_most'), maximumMaterials: nonNegativeInt }).strict(),
  z.object({
    kind: z.literal('province_scholars_and_materials'),
    minimumScholars: positiveInt,
    minimumMaterials: nonNegativeInt,
  }).strict(),
  z.object({
    kind: z.literal('active_academy_and_low_carrier_knowledge'),
    maximumCarriers: nonNegativeInt,
  }).strict(),
  z.object({ kind: z.literal('at_war_or_legitimacy_below'), legitimacyBelowBP: nonNegativeInt }).strict(),
  z.object({ kind: z.literal('capital_and_legitimacy_below'), legitimacyBelowBP: nonNegativeInt }).strict(),
]);

export const m6BlueprintRecordSchema = z.object({
  blueprintId: blueprintIdSchema,
  roleSlots: z.array(z.string().min(1).max(64)).min(1).max(4).refine(
    (slots) => new Set(slots).size === slots.length,
    'blueprint role slots must be unique',
  ),
  buildCost: z.object({ food: nonNegativeInt, materials: nonNegativeInt }).strict(),
  upkeep: z.object({ food: nonNegativeInt, materials: nonNegativeInt }).strict(),
  effect: blueprintEffectSchema,
  emergence: blueprintEmergenceSchema,
  requiredKnowledgeId: knowledgeIdSchema.nullable(),
}).strict();

const knowledgeEffectSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('blueprint_resource_bonus'),
    blueprintId: blueprintIdSchema,
    resourceId: resourceIdSchema,
    amount: positiveInt,
  }).strict(),
  z.object({ kind: z.literal('unlock_blueprint'), blueprintId: blueprintIdSchema }).strict(),
  z.object({ kind: z.literal('garrison_strength_bonus'), amount: positiveInt }).strict(),
  z.object({
    kind: z.literal('war_supply_food_reduction'),
    amount: positiveInt,
    minimumFood: positiveInt,
  }).strict(),
  z.object({
    kind: z.literal('garrison_strength_and_defense_bonus'),
    strength: positiveInt,
    defenseBP: positiveInt,
  }).strict(),
  z.object({ kind: z.literal('census_capital_council_legitimacy_per_month'), amount: positiveInt }).strict(),
  z.object({ kind: z.literal('secession_threshold_override'), thresholdBP: positiveInt }).strict(),
  z.object({ kind: z.literal('archive_capacity_override'), capacity: positiveInt }).strict(),
  z.object({ kind: z.literal('none') }).strict(),
]);

export const m6KnowledgeRecordSchema = z.object({
  knowledgeId: knowledgeIdSchema,
  name: z.string().min(1).max(64),
  domain: z.enum(['craft', 'governance', 'war', 'lore']),
  prerequisiteIds: z.array(knowledgeIdSchema).max(2).refine(
    (ids) => new Set(ids).size === ids.length,
    'knowledge prerequisites must be unique',
  ),
  researchPoints: positiveInt.nullable(),
  materialsPerMonth: positiveInt.nullable(),
  effect: knowledgeEffectSchema,
  initialKnown: z.boolean(),
}).strict().refine(
  (record) => (record.researchPoints === null) === (record.materialsPerMonth === null),
  'researchable knowledge must define both researchPoints and materialsPerMonth',
);

const rateSchema = z.object({
  production: nonNegativeInt,
  consumption: nonNegativeInt,
}).strict();

const initialNationSchema = z.object({
  nationId: z.string().min(1).max(64),
  memberSettlementIds: z.array(z.string().min(1).max(64)).min(1).max(10),
  capitalSettlementId: z.string().min(1).max(64),
  rulingClanId: z.string().min(1).max(64),
  legitimacyBP: nonNegativeInt,
}).strict();

export const m6RulesRecordSchema = z.object({
  emergenceBP: nonNegativeInt,
  maxNpcInstitutionFoundingsPerMonth: nonNegativeInt,
  adultAgeMonths: nonNegativeInt,
  blueprintLifecycle: z.object({
    unpaidMonthsToDecline: nonNegativeInt,
    vacantMonthsToDissolve: nonNegativeInt,
    decliningMonthsToDissolve: nonNegativeInt,
  }).strict(),
  founding: z.object({
    costCurrency: nonNegativeInt,
    costFood: nonNegativeInt,
    migrants: nonNegativeInt,
    parentMinPopulation: nonNegativeInt,
    parentMinPopulationAfter: nonNegativeInt,
    maxVillageFoundingsPerMonth: nonNegativeInt,
    parentCooldownMonths: nonNegativeInt,
    npcFoundingBP: nonNegativeInt,
    npcParentMinPopulation: nonNegativeInt,
    npcParentMinCurrency: nonNegativeInt,
    npcParentMinFood: nonNegativeInt,
  }).strict(),
  villageRates: z.object({
    food: rateSchema,
    materials: rateSchema,
    currency: rateSchema,
  }).strict(),
  initialNations: z.array(initialNationSchema).length(2),
  legitimacy: z.object({
    initialBP: nonNegativeInt,
    minBP: nonNegativeInt,
    maxBP: nonNegativeInt,
    rulerPresentMonthly: signedInt,
    rulerVacantMonthly: signedInt,
    capitalCouncilMonthly: signedInt,
    censusCouncilMonthly: signedInt,
    supplyShortageMonthly: signedInt,
    campaignLoserMonthly: signedInt,
    warWinnerMonthly: signedInt,
  }).strict(),
  secession: z.object({
    thresholdBP: nonNegativeInt,
    lawCodesThresholdBP: nonNegativeInt,
    probabilityBP: nonNegativeInt,
    maxPerMonth: nonNegativeInt,
    nationCooldownMonths: nonNegativeInt,
    newNationLegitimacyBP: nonNegativeInt,
  }).strict(),
  war: z.object({
    declaration: z.object({
      capitalMinFood: nonNegativeInt,
      capitalMinMaterials: nonNegativeInt,
      npcBP: nonNegativeInt,
      provocationLegitimacyBelowBP: nonNegativeInt,
      provocationCapitalFoodBelow: nonNegativeInt,
      provocationTargetFoodMultiple: nonNegativeInt,
    }).strict(),
    supply: z.object({
      food: nonNegativeInt,
      materials: nonNegativeInt,
      foodWithSupplyTrains: nonNegativeInt,
    }).strict(),
    strength: z.object({
      populationDivisor: positiveInt,
      garrisonBase: nonNegativeInt,
      garrisonMilitiaDrillBonus: nonNegativeInt,
      garrisonFortificationBonus: nonNegativeInt,
      shortageDivisor: positiveInt,
      defenseBaseBP: nonNegativeInt,
      defenseFortificationBonusBP: nonNegativeInt,
      minimum: positiveInt,
    }).strict(),
    campaign: z.object({
      scoreLimit: nonNegativeInt,
      exhaustionMonths: nonNegativeInt,
      collapseVacantMonths: nonNegativeInt,
      probabilityScaleBP: nonNegativeInt,
    }).strict(),
    casualties: z.object({
      loserBP: nonNegativeInt,
      winnerBP: nonNegativeInt,
      divisor: positiveInt,
      minimum: positiveInt,
    }).strict(),
    peace: z.object({
      indemnityMaxCurrency: nonNegativeInt,
      truceMonthsVictory: nonNegativeInt,
      truceMonthsOther: nonNegativeInt,
    }).strict(),
  }).strict(),
  research: z.object({
    minScholarSkillXP: nonNegativeInt,
    skillXpDivisor: positiveInt,
    pointsBase: nonNegativeInt,
    pointsMaxPerScholarPerMonth: positiveInt,
    breakthroughBaseBP: nonNegativeInt,
    breakthroughStepBP: nonNegativeInt,
    breakthroughMaxBP: nonNegativeInt,
    stallCancelMonths: nonNegativeInt,
    academyTransmissionIntervalMonths: positiveInt,
    academyTransmissionKnowledgePerCycle: positiveInt,
    archiveCapacityBase: positiveInt,
    archiveCapacityWithSealingLore: positiveInt,
  }).strict(),
}).strict();

export type M6BlueprintRecord = z.infer<typeof m6BlueprintRecordSchema>;
export type M6KnowledgeRecord = z.infer<typeof m6KnowledgeRecordSchema>;
export type M6RulesRecord = z.infer<typeof m6RulesRecordSchema>;

export const M6_CONTENT_COUNTS = deepFreeze({
  blueprints: 6,
  knowledge: 12,
  initialKnownKnowledge: 4,
  rules: 1,
});

const M6_RULES_DEFINITION_ID = 'shinobi-m6:rules';

export const M6_CONTENT_RULES: M6RulesRecord = deepFreeze({
  emergenceBP: M6_EMERGENCE_BP,
  maxNpcInstitutionFoundingsPerMonth: M6_MAX_NPC_INSTITUTION_FOUNDINGS_PER_MONTH,
  adultAgeMonths: M6_ADULT_AGE_MONTHS,
  blueprintLifecycle: {
    unpaidMonthsToDecline: M6_BLUEPRINT_UNPAID_MONTHS_TO_DECLINE,
    vacantMonthsToDissolve: M6_BLUEPRINT_VACANT_MONTHS_TO_DISSOLVE,
    decliningMonthsToDissolve: M6_BLUEPRINT_DECLINING_MONTHS_TO_DISSOLVE,
  },
  founding: {
    costCurrency: M6_FOUNDING_COST_CURRENCY,
    costFood: M6_FOUNDING_COST_FOOD,
    migrants: M6_FOUNDING_MIGRANTS,
    parentMinPopulation: M6_FOUNDING_PARENT_MIN_POPULATION,
    parentMinPopulationAfter: M6_FOUNDING_PARENT_MIN_POPULATION_AFTER,
    maxVillageFoundingsPerMonth: M6_MAX_VILLAGE_FOUNDINGS_PER_MONTH,
    parentCooldownMonths: M6_PARENT_FOUNDING_COOLDOWN_MONTHS,
    npcFoundingBP: M6_NPC_FOUNDING_BP,
    npcParentMinPopulation: M6_NPC_FOUNDING_PARENT_MIN_POPULATION,
    npcParentMinCurrency: M6_NPC_FOUNDING_PARENT_MIN_CURRENCY,
    npcParentMinFood: M6_NPC_FOUNDING_PARENT_MIN_FOOD,
  },
  villageRates: {
    food: { ...M6_VILLAGE_RATES.food },
    materials: { ...M6_VILLAGE_RATES.materials },
    currency: { ...M6_VILLAGE_RATES.currency },
  },
  initialNations: M6_INITIAL_NATIONS.map((nation) => ({
    ...nation,
    memberSettlementIds: [...nation.memberSettlementIds],
  })),
  legitimacy: {
    initialBP: M6_INITIAL_LEGITIMACY_BP,
    minBP: M6_MIN_LEGITIMACY_BP,
    maxBP: M6_MAX_LEGITIMACY_BP,
    rulerPresentMonthly: M6_LEGITIMACY_MONTHLY_RULER_PRESENT,
    rulerVacantMonthly: M6_LEGITIMACY_MONTHLY_RULER_VACANT,
    capitalCouncilMonthly: M6_LEGITIMACY_MONTHLY_CAPITAL_COUNCIL,
    censusCouncilMonthly: M6_LEGITIMACY_MONTHLY_CENSUS_COUNCIL,
    supplyShortageMonthly: M6_LEGITIMACY_MONTHLY_SUPPLY_SHORTAGE,
    campaignLoserMonthly: M6_LEGITIMACY_MONTHLY_CAMPAIGN_LOSER,
    warWinnerMonthly: M6_LEGITIMACY_MONTHLY_WAR_WINNER,
  },
  secession: {
    thresholdBP: M6_SECESSION_LEGITIMACY_THRESHOLD_BP,
    lawCodesThresholdBP: M6_SECESSION_LEGITIMACY_THRESHOLD_LAW_CODES_BP,
    probabilityBP: M6_SECESSION_BP,
    maxPerMonth: M6_SECESSION_MAX_PER_MONTH,
    nationCooldownMonths: M6_SECESSION_NATION_COOLDOWN_MONTHS,
    newNationLegitimacyBP: M6_NEW_NATION_LEGITIMACY_BP,
  },
  war: {
    declaration: {
      capitalMinFood: M6_WAR_DECLARATION_CAPITAL_MIN_FOOD,
      capitalMinMaterials: M6_WAR_DECLARATION_CAPITAL_MIN_MATERIALS,
      npcBP: M6_NPC_WAR_BP,
      provocationLegitimacyBelowBP: M6_WAR_PROVOCATION_LEGITIMACY_BELOW_BP,
      provocationCapitalFoodBelow: M6_WAR_PROVOCATION_CAPITAL_FOOD_BELOW,
      provocationTargetFoodMultiple: M6_WAR_PROVOCATION_TARGET_FOOD_MULTIPLE,
    },
    supply: {
      food: M6_WAR_SUPPLY_FOOD,
      materials: M6_WAR_SUPPLY_MATERIALS,
      foodWithSupplyTrains: M6_WAR_SUPPLY_FOOD_WITH_SUPPLY_TRAINS,
    },
    strength: {
      populationDivisor: M6_WAR_STRENGTH_POPULATION_DIVISOR,
      garrisonBase: M6_WAR_GARRISON_BASE_STRENGTH,
      garrisonMilitiaDrillBonus: M6_WAR_GARRISON_MILITIA_DRILL_BONUS,
      garrisonFortificationBonus: M6_WAR_GARRISON_FORTIFICATION_BONUS,
      shortageDivisor: M6_WAR_STRENGTH_SHORTAGE_DIVISOR,
      defenseBaseBP: M6_WAR_DEFENSE_BASE_BP,
      defenseFortificationBonusBP: M6_WAR_DEFENSE_FORTIFICATION_BONUS_BP,
      minimum: M6_WAR_MIN_STRENGTH,
    },
    campaign: {
      scoreLimit: M6_WAR_SCORE_LIMIT,
      exhaustionMonths: M6_WAR_EXHAUSTION_MONTHS,
      collapseVacantMonths: M6_NATION_COLLAPSE_VACANT_MONTHS,
      probabilityScaleBP: M6_WAR_PROBABILITY_SCALE_BP,
    },
    casualties: {
      loserBP: M6_WAR_CASUALTY_BP_LOSER,
      winnerBP: M6_WAR_CASUALTY_BP_WINNER,
      divisor: M6_WAR_CASUALTY_DIVISOR,
      minimum: M6_WAR_CASUALTY_MINIMUM,
    },
    peace: {
      indemnityMaxCurrency: M6_WAR_INDEMNITY_MAX,
      truceMonthsVictory: M6_TRUCE_MONTHS_VICTORY,
      truceMonthsOther: M6_TRUCE_MONTHS_OTHER,
    },
  },
  research: {
    minScholarSkillXP: M6_RESEARCH_MIN_SKILL_XP,
    skillXpDivisor: M6_RESEARCH_SKILL_XP_DIVISOR,
    pointsBase: M6_RESEARCH_POINTS_BASE,
    pointsMaxPerScholarPerMonth: M6_RESEARCH_POINTS_MAX_PER_SCHOLAR,
    breakthroughBaseBP: M6_BREAKTHROUGH_BASE_BP,
    breakthroughStepBP: M6_RESEARCH_BREAKTHROUGH_STEP_BP,
    breakthroughMaxBP: M6_RESEARCH_BREAKTHROUGH_MAX_BP,
    stallCancelMonths: M6_RESEARCH_STALL_CANCEL_MONTHS,
    academyTransmissionIntervalMonths: M6_ACADEMY_TRANSMISSION_INTERVAL_MONTHS,
    academyTransmissionKnowledgePerCycle: M6_ACADEMY_TRANSMISSION_KNOWLEDGE_PER_CYCLE,
    archiveCapacityBase: M6_ARCHIVE_CAPACITY_BASE,
    archiveCapacityWithSealingLore: M6_ARCHIVE_CAPACITY_WITH_SEALING_LORE,
  },
});

const M6_BLUEPRINT_RECORDS: readonly M6BlueprintRecord[] = [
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
      transmissionIntervalMonths: M6_ACADEMY_TRANSMISSION_INTERVAL_MONTHS,
      transmissionKnowledgePerCycle: M6_ACADEMY_TRANSMISSION_KNOWLEDGE_PER_CYCLE,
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
    effect: {
      kind: 'archive_storage',
      capacityBase: M6_ARCHIVE_CAPACITY_BASE,
      capacityWithSealingLore: M6_ARCHIVE_CAPACITY_WITH_SEALING_LORE,
    },
    emergence: { kind: 'active_academy_and_low_carrier_knowledge', maximumCarriers: 2 },
    requiredKnowledgeId: 'shinobi-m6:knowledge-03',
  },
  {
    blueprintId: 'shinobi-m6:blueprint-garrison',
    roleSlots: ['captain'],
    buildCost: { food: 10, materials: 0 },
    upkeep: { food: 2, materials: 0 },
    effect: { kind: 'war_strength', amount: M6_WAR_GARRISON_BASE_STRENGTH },
    emergence: {
      kind: 'at_war_or_legitimacy_below',
      legitimacyBelowBP: M6_WAR_PROVOCATION_LEGITIMACY_BELOW_BP,
    },
    requiredKnowledgeId: null,
  },
  {
    blueprintId: 'shinobi-m6:blueprint-council',
    roleSlots: ['speaker'],
    buildCost: { food: 8, materials: 0 },
    upkeep: { food: 1, materials: 0 },
    effect: {
      kind: 'capital_council_legitimacy_per_month',
      amount: M6_LEGITIMACY_MONTHLY_CAPITAL_COUNCIL,
    },
    emergence: {
      kind: 'capital_and_legitimacy_below',
      legitimacyBelowBP: 5_000,
    },
    requiredKnowledgeId: null,
  },
];

const M6_KNOWLEDGE_RECORDS: readonly M6KnowledgeRecord[] = [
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
      resourceId: 'shinobi-m3:resource-food',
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
      resourceId: 'shinobi-m3:resource-materials',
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
    effect: { kind: 'garrison_strength_bonus', amount: M6_WAR_GARRISON_MILITIA_DRILL_BONUS },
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
      resourceId: 'shinobi-m3:resource-food',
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
      resourceId: 'shinobi-m3:resource-materials',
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
    effect: {
      kind: 'garrison_strength_and_defense_bonus',
      strength: M6_WAR_GARRISON_FORTIFICATION_BONUS,
      defenseBP: M6_WAR_DEFENSE_FORTIFICATION_BONUS_BP,
    },
    initialKnown: false,
  },
  {
    knowledgeId: 'shinobi-m6:knowledge-09',
    name: 'census',
    domain: 'governance',
    prerequisiteIds: ['shinobi-m6:knowledge-03'],
    researchPoints: 36,
    materialsPerMonth: 2,
    effect: {
      kind: 'census_capital_council_legitimacy_per_month',
      amount: M6_LEGITIMACY_MONTHLY_CENSUS_COUNCIL,
    },
    initialKnown: false,
  },
  {
    knowledgeId: 'shinobi-m6:knowledge-10',
    name: 'law-codes',
    domain: 'governance',
    prerequisiteIds: ['shinobi-m6:knowledge-03', 'shinobi-m6:knowledge-09'],
    researchPoints: 72,
    materialsPerMonth: 3,
    effect: {
      kind: 'secession_threshold_override',
      thresholdBP: M6_SECESSION_LEGITIMACY_THRESHOLD_LAW_CODES_BP,
    },
    initialKnown: false,
  },
  {
    knowledgeId: 'shinobi-m6:knowledge-11',
    name: 'sealing-lore',
    domain: 'lore',
    prerequisiteIds: ['shinobi-m6:knowledge-03'],
    researchPoints: 60,
    materialsPerMonth: 2,
    effect: {
      kind: 'archive_capacity_override',
      capacity: M6_ARCHIVE_CAPACITY_WITH_SEALING_LORE,
    },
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

function definition(
  id: string,
  kind: (typeof M6_CONTENT_DEFINITION_KINDS)[number],
  data: unknown,
): ContentDefinition {
  return { id, kind, version: M6_CONTENT_VERSION, data: data as JsonValue };
}

/** Production M6 content: 6 blueprints, 12 knowledge entries and 1 rules record. */
export const M6_CONTENT_PACK: ContentPack = deepFreeze({
  id: M6_CONTENT_PACK_ID,
  version: M6_CONTENT_VERSION,
  definitions: [
    ...M6_BLUEPRINT_RECORDS.map((record) =>
      definition(record.blueprintId, 'm6_blueprint', record)),
    ...M6_KNOWLEDGE_RECORDS.map((record) =>
      definition(record.knowledgeId, 'm6_knowledge', record)),
    definition(M6_RULES_DEFINITION_ID, 'm6_rules', M6_CONTENT_RULES),
  ],
}) as ContentPack;

/**
 * Pins the unmodified core, M1, M3, M4 and M5 packs plus the M6 pack in one
 * registry. The M6 pack is registered through the additive `withPacks`
 * primitive; every base pack keeps its exact definitions, version and hash.
 */
export function createM6ContentRegistry(
  baseRegistry: ContentRegistry = createM5ContentRegistry(),
  m6Pack: ContentPack = M6_CONTENT_PACK,
): ContentRegistry {
  if (m6Pack.id !== M6_CONTENT_PACK_REGISTRATION.id
    || m6Pack.version !== M6_CONTENT_PACK_REGISTRATION.version) {
    throw new Error(
      `M6 content pack must be ${M6_CONTENT_PACK_REGISTRATION.packVersion}, not ${m6Pack.id}@${m6Pack.version}`,
    );
  }
  const kinds = new Set<string>(M6_CONTENT_DEFINITION_KINDS);
  for (const entry of m6Pack.definitions) {
    if (!entry.id.startsWith(`${m6Pack.id}:`)) {
      throw new Error(`M6 definition ${entry.id} is misplaced outside the ${m6Pack.id} pack`);
    }
    if (!kinds.has(entry.kind)) {
      throw new Error(`M6 content has an unknown or closed definition kind: ${entry.kind}`);
    }
  }
  return baseRegistry.withPacks(m6Pack);
}

export const M6_CONTENT_MANIFEST: ContentManifest = createM6ContentRegistry().manifest();
export const M6_CONTENT_HASH: string = M6_CONTENT_MANIFEST.hash;

function assertExactIds(actual: readonly string[], expected: readonly string[], message: string): void {
  const sortedActual = [...actual].sort(compareStableIds);
  const sortedExpected = [...expected].sort(compareStableIds);
  if (sortedActual.length !== sortedExpected.length
    || sortedActual.some((id, index) => id !== sortedExpected[index])) {
    throw new Error(message);
  }
}

function sameOrderedIds(actual: readonly string[], expected: readonly string[]): boolean {
  return actual.length === expected.length
    && actual.every((id, index) => id === expected[index]);
}

function knowledgeGraphHasCycle(records: readonly M6KnowledgeRecord[]): boolean {
  const byId = new Map<string, M6KnowledgeRecord>(
    records.map((record) => [record.knowledgeId, record]),
  );
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (id: string): boolean => {
    const current = state.get(id);
    if (current === 'visiting') return true;
    if (current === 'done') return false;
    state.set(id, 'visiting');
    for (const prerequisite of byId.get(id)?.prerequisiteIds ?? []) {
      if (visit(prerequisite)) return true;
    }
    state.set(id, 'done');
    return false;
  };
  return records.some((record) => visit(record.knowledgeId));
}

/** Smallest validated read-only surface M6 consumers need from the content pack. */
export interface M6Content {
  readonly manifest: ContentManifest;
  readonly contentHash: string;
  readonly counts: typeof M6_CONTENT_COUNTS;
  blueprint(blueprintId: string): M6BlueprintRecord;
  blueprints(): readonly M6BlueprintRecord[];
  knowledgeEntry(knowledgeId: string): M6KnowledgeRecord;
  knowledgeEntries(): readonly M6KnowledgeRecord[];
  rules(): M6RulesRecord;
}

/**
 * Validates the closed M6 records against the frozen design catalogs and the
 * bound M1/M3/M4/M5 content, then returns the smallest read-only resolver
 * surface M6 consumers need. Every validation failure rejects atomically before
 * any result is returned.
 */
export function m6Content(registry: ContentRegistry = createM6ContentRegistry()): M6Content {
  const pack = registry.manifest().packs.find(({ id }) => id === M6_CONTENT_PACK_ID);
  if (pack === undefined) throw new Error('M6 content requires the shinobi-m6 content pack');
  if (pack.version !== M6_CONTENT_VERSION) {
    throw new Error(`M6 content pack version must be ${M6_CONTENT_VERSION}, not ${pack.version}`);
  }
  const manifestPacks = registry.manifest().packs;
  for (const basePackId of ['core', 'shinobi-m1', 'shinobi-m3', 'shinobi-m4', 'shinobi-m5']) {
    if (!manifestPacks.some(({ id }) => id === basePackId)) {
      throw new Error(`M6 content requires the frozen ${basePackId} content pack`);
    }
  }

  const definitions = registry.definitions();
  const m6Kinds = new Set<string>(M6_CONTENT_DEFINITION_KINDS);
  const m6Definitions = definitions.filter(({ id }) => id.startsWith(`${M6_CONTENT_PACK_ID}:`));
  for (const entry of definitions) {
    if (m6Kinds.has(entry.kind) && !entry.id.startsWith(`${M6_CONTENT_PACK_ID}:`)) {
      throw new Error(`M6 definition ${entry.id} is misplaced outside the ${M6_CONTENT_PACK_ID} pack`);
    }
  }
  for (const entry of m6Definitions) {
    if (!m6Kinds.has(entry.kind)) {
      throw new Error(`M6 content has an unknown or closed definition kind: ${entry.kind}`);
    }
    if (entry.version !== M6_CONTENT_VERSION) {
      throw new Error(`M6 definition ${entry.id} must use version ${M6_CONTENT_VERSION}, not ${entry.version}`);
    }
  }

  const blueprintById = new Map<string, M6BlueprintRecord>();
  const knowledgeById = new Map<string, M6KnowledgeRecord>();
  let rules: M6RulesRecord | null = null;

  for (const entry of m6Definitions) {
    if (entry.kind === 'm6_blueprint') {
      const record = m6BlueprintRecordSchema.parse(entry.data);
      if (entry.id !== record.blueprintId) {
        throw new Error(`M6 blueprint definition id ${entry.id} must equal blueprintId ${record.blueprintId}`);
      }
      if (blueprintById.has(record.blueprintId)) {
        throw new Error(`Duplicate M6 blueprint: ${record.blueprintId}`);
      }
      blueprintById.set(record.blueprintId, record);
    } else if (entry.kind === 'm6_knowledge') {
      const record = m6KnowledgeRecordSchema.parse(entry.data);
      if (entry.id !== record.knowledgeId) {
        throw new Error(`M6 knowledge definition id ${entry.id} must equal knowledgeId ${record.knowledgeId}`);
      }
      if (knowledgeById.has(record.knowledgeId)) {
        throw new Error(`Duplicate M6 knowledge: ${record.knowledgeId}`);
      }
      knowledgeById.set(record.knowledgeId, record);
    } else if (entry.kind === 'm6_rules') {
      if (rules !== null) {
        throw new Error('M6 content defines more than one m6_rules entry');
      }
      if (entry.id !== M6_RULES_DEFINITION_ID) {
        throw new Error(`M6 rules must use the ${M6_RULES_DEFINITION_ID} id, not ${entry.id}`);
      }
      rules = m6RulesRecordSchema.parse(entry.data);
    } else {
      throw new Error(`M6 content has an unknown or closed definition kind: ${entry.kind}`);
    }
  }

  assertExactIds(
    [...blueprintById.keys()],
    CIVICS_BLUEPRINT_IDS,
    'M6 content must define exactly the six frozen blueprints',
  );
  assertExactIds(
    [...knowledgeById.keys()],
    CIVICS_KNOWLEDGE_IDS,
    'M6 content must define exactly the twelve frozen knowledge entries',
  );
  if (rules === null) throw new Error('M6 content requires exactly one m6_rules definition');

  const map = registry.m3Map();
  const settlementIds = new Set(map.settlements.map(({ settlementId }) => settlementId));
  const clanIds = new Set(map.clans.map(({ clanId }) => clanId));
  for (const nation of rules.initialNations) {
    const membersValid = nation.memberSettlementIds.length > 0
      && nation.memberSettlementIds.every((id) => settlementIds.has(id))
      && nation.memberSettlementIds.includes(nation.capitalSettlementId);
    if (!membersValid || !settlementIds.has(nation.capitalSettlementId)) {
      throw new Error(
        `M6 initial nation ${nation.nationId} must reference existing settlements with its capital as a member`,
      );
    }
    if (!clanIds.has(nation.rulingClanId)) {
      throw new Error(`M6 initial nation ${nation.nationId} must reference an existing M3 ruling clan`);
    }
  }

  const blueprintRecords = CIVICS_BLUEPRINT_IDS.map((id) => blueprintById.get(id)!);
  const knowledgeRecords = CIVICS_KNOWLEDGE_IDS.map((id) => knowledgeById.get(id)!);

  if (knowledgeGraphHasCycle(knowledgeRecords)) {
    throw new Error('M6 knowledge prerequisites must be acyclic');
  }
  for (const record of knowledgeRecords) {
    const frozen = [...CIVICS_KNOWLEDGE_PREREQUISITES[record.knowledgeId]];
    if (!sameOrderedIds(record.prerequisiteIds, frozen)) {
      throw new Error(`M6 knowledge ${record.knowledgeId} prerequisites must match the frozen prerequisite table`);
    }
  }
  for (const record of blueprintRecords) {
    const frozenSlots = [...CIVICS_BLUEPRINT_SLOT_IDS[record.blueprintId]];
    if (!sameOrderedIds(record.roleSlots, frozenSlots)) {
      throw new Error(`M6 blueprint ${record.blueprintId} role slots must match the frozen role-slot table`);
    }
    if (record.requiredKnowledgeId !== CIVICS_BLUEPRINT_REQUIRED_KNOWLEDGE[record.blueprintId]) {
      throw new Error(`M6 blueprint ${record.blueprintId} unlock must match the frozen unlock table`);
    }
  }

  const initialKnowledge = knowledgeRecords.filter(({ initialKnown }) => initialKnown);
  if (initialKnowledge.length !== CIVICS_INITIAL_KNOWLEDGE_IDS.length
    || !sameOrderedIds(
      initialKnowledge.map(({ knowledgeId }) => knowledgeId),
      [...CIVICS_INITIAL_KNOWLEDGE_IDS],
    )) {
    throw new Error(
      `M6 content must mark exactly the ${CIVICS_INITIAL_KNOWLEDGE_IDS.length} initial-known knowledge entries as known`,
    );
  }
  const forbiddenScroll = knowledgeById.get('shinobi-m6:knowledge-12')!;
  if (forbiddenScroll.effect.kind !== 'none') {
    throw new Error('M6 knowledge-12 must keep its reserved none effect');
  }

  const academy = blueprintById.get('shinobi-m6:blueprint-academy')!;
  const archive = blueprintById.get('shinobi-m6:blueprint-archive')!;
  const council = blueprintById.get('shinobi-m6:blueprint-council')!;
  const garrison = blueprintById.get('shinobi-m6:blueprint-garrison')!;
  if (academy.effect.kind !== 'research_and_transmission'
    || academy.effect.transmissionIntervalMonths !== rules.research.academyTransmissionIntervalMonths
    || academy.effect.transmissionKnowledgePerCycle !== rules.research.academyTransmissionKnowledgePerCycle
    || academy.effect.researchProjects !== 1) {
    throw new Error('M6 academy blueprint effect must be consistent with the M6 research rules');
  }
  if (archive.effect.kind !== 'archive_storage'
    || archive.effect.capacityBase !== rules.research.archiveCapacityBase
    || archive.effect.capacityWithSealingLore !== rules.research.archiveCapacityWithSealingLore) {
    throw new Error('M6 archive blueprint effect must be consistent with the M6 archive capacities');
  }
  if (council.effect.kind !== 'capital_council_legitimacy_per_month'
    || council.effect.amount !== rules.legitimacy.capitalCouncilMonthly) {
    throw new Error('M6 council blueprint effect must be consistent with the monthly legitimacy rules');
  }
  if (garrison.effect.kind !== 'war_strength'
    || garrison.effect.amount !== rules.war.strength.garrisonBase) {
    throw new Error('M6 garrison blueprint effect must be consistent with the war strength rules');
  }

  const frozenBlueprints = deepFreeze(blueprintRecords) as readonly M6BlueprintRecord[];
  const frozenKnowledge = deepFreeze(knowledgeRecords) as readonly M6KnowledgeRecord[];
  const frozenRules = deepFreeze(rules) as M6RulesRecord;
  const blueprintMap = new Map(frozenBlueprints.map((record) => [record.blueprintId, record]));
  const knowledgeMap = new Map(frozenKnowledge.map((record) => [record.knowledgeId, record]));

  return deepFreeze({
    manifest: registry.manifest(),
    contentHash: registry.manifest().hash,
    counts: M6_CONTENT_COUNTS,
    blueprint(blueprintId: string): M6BlueprintRecord {
      const record = blueprintMap.get(blueprintId as CivicsBlueprintId);
      if (record === undefined) throw new Error(`Unknown M6 blueprint: ${blueprintId}`);
      return record;
    },
    blueprints(): readonly M6BlueprintRecord[] {
      return frozenBlueprints;
    },
    knowledgeEntry(knowledgeId: string): M6KnowledgeRecord {
      const record = knowledgeMap.get(knowledgeId as CivicsKnowledgeId);
      if (record === undefined) throw new Error(`Unknown M6 knowledge: ${knowledgeId}`);
      return record;
    },
    knowledgeEntries(): readonly M6KnowledgeRecord[] {
      return frozenKnowledge;
    },
    rules(): M6RulesRecord {
      return frozenRules;
    },
  });
}
