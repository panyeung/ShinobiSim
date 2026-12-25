import { z } from 'zod';

// ---------------------------------------------------------------------------
// M9 declarative rule DSL contract (design §3.2, §5.1–§5.4)
//
// Pure types + zod schemas only. This module is the single source of the
// closed DSL vocabulary and its §3.2 constants; `core/m9Types.ts` re-exports
// them. It must never import engine, persistence, worker, app or core modules.
// ---------------------------------------------------------------------------

export const M9_RULE_PREDICATE_KINDS = [
  'character.living',
  'character.controlled',
  'character.ageMonths',
  'character.hasTrait',
  'character.hasBloodline',
  'character.carriesKnowledge',
  'character.holdsArtifact',
  'character.holdsOffice',
  'character.skillXp',
  'character.meter',
  'character.hasAwakened',
  'character.inProvince',
  'world.monthIndex',
  'world.traitCount',
  'rule.fires',
] as const;
export type M9RulePredicateKind = (typeof M9_RULE_PREDICATE_KINDS)[number];

export const M9_RULE_EFFECT_KINDS = ['trait.add', 'trait.remove', 'meter.add'] as const;
export type M9RuleEffectKind = (typeof M9_RULE_EFFECT_KINDS)[number];

export const M9_RULE_CAPABILITIES = [
  'read:frozen',
  'write:traits',
  'write:meters',
  'emit:events',
] as const;
export type M9Capability = (typeof M9_RULE_CAPABILITIES)[number];

export const M9_RULE_TRIGGER_EVENT_TYPES = [
  'character_born',
  'character_died',
  'controlled_character_changed',
  'breakthrough_achieved',
  'historical_start_selected',
] as const;
export type M9TriggerEventType = (typeof M9_RULE_TRIGGER_EVENT_TYPES)[number];

export const M9_RULE_COMPARISON_OPS = ['gte', 'lte', 'gt', 'lt', 'eq', 'neq'] as const;
export type M9RuleComparisonOp = (typeof M9_RULE_COMPARISON_OPS)[number];

export const M9_MAX_RULES_ACTIVE = 64;
export const M9_MAX_TRAITS_DEFINED = 64;
export const M9_MAX_METERS_DEFINED = 32;
export const M9_MAX_CONDITIONS_PER_RULE = 8;
export const M9_MAX_CHOICES_PER_RULE = 4;
export const M9_MAX_EFFECTS_PER_CHOICE = 4;
export const M9_MAX_COSTS_PER_CHOICE = 2;
export const M9_MAX_CHOICE_WHEN = 4;
export const M9_MAX_TRIGGER_EVENT_TYPES = 4;
export const M9_MAX_TRAITS_PER_CHARACTER = 8;
export const M9_MAX_METERS_PER_CHARACTER = 8;
export const M9_MAX_METER_BOUND = 1_000;
export const M9_MAX_FIRES_PER_WORLD = 1_000;
export const M9_RULE_MONTHLY_CAP = 32;
export const M9_MAX_RULE_FIRES_PER_MONTH = M9_RULE_MONTHLY_CAP;
export const M9_RULE_STEP_CAP_PER_MONTH = 64 * 128 * 8 + 32 * 4;
export const M9_MAX_RULE_TRAIT_ADDITIONS_PER_FIRE = 4;
export const M9_MAX_METER_DELTA = 1_000;
export const M9_MAX_WEIGHT_BP = 10_000;
export const M9_NEED_FACTOR_DEFAULT_BP = 5_000;
export const M9_RULE_SCORE_MAX_BP = 10_000;
export const M9_EDITOR_SANDBOX_SEED = 'm9-editor-sandbox-1';
export const M9_EDITOR_SANDBOX_MONTHS = 12;
export const M9_MAX_RULE_EVAL_MONTHS_IN_UI = 12;
export const M9_RULE_PREDICATE_VALUE_MIN = -1_000_000;
export const M9_RULE_PREDICATE_VALUE_MAX = 1_000_000;
export const M9_MAX_LABEL_KEY_LENGTH = 128;
export const M9_MAX_SCENARIO_MOD_IDS = 8;

export const M9_RULE_CHOICE_ID_PATTERN = /^[a-z][a-z0-9-]{0,15}$/;
export const M9_DEFINITION_ID_PATTERN = /^[a-z][a-z0-9-]*:[a-z][a-z0-9._-]*$/;
export const M9_SCENARIO_MOD_ID_PATTERN = /^[a-z][a-z0-9-]{1,39}$/;
export const M9_SCENARIO_ICON_PATH_PATTERN = /^assets\/[a-z][a-z0-9._-]{0,47}\.png$/;

/** Validation error codes the C2 DSL validator may emit (design §8.4 subset). */
export const M9_RULE_VALIDATION_ERROR_CODES = [
  'MOD_RULE_INVALID',
  'MOD_PREDICATE_INVALID',
  'MOD_PREDICATE_REFERENCE',
  'MOD_EFFECT_INVALID',
  'MOD_EFFECT_REFERENCE',
  'MOD_CAPABILITY_UNKNOWN',
  'MOD_CAPABILITY_MISSING',
  'MOD_SCENARIO_INVALID',
] as const;
export type M9RuleValidationErrorCode = (typeof M9_RULE_VALIDATION_ERROR_CODES)[number];

const definitionIdSchema = z.string().regex(M9_DEFINITION_ID_PATTERN);
const labelKeySchema = z.string().min(1).max(M9_MAX_LABEL_KEY_LENGTH);
const predicateNegate = { negate: z.literal(true).optional() };
const comparisonFields = {
  op: z.enum(M9_RULE_COMPARISON_OPS),
  value: z.number().int().min(M9_RULE_PREDICATE_VALUE_MIN).max(M9_RULE_PREDICATE_VALUE_MAX),
};

export const m9PredicateSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('character.living'), ...predicateNegate }).strict(),
  z.object({ kind: z.literal('character.controlled'), ...predicateNegate }).strict(),
  z.object({ kind: z.literal('character.ageMonths'), ...comparisonFields, ...predicateNegate }).strict(),
  z.object({ kind: z.literal('character.hasTrait'), traitId: definitionIdSchema, ...predicateNegate }).strict(),
  z.object({ kind: z.literal('character.hasBloodline'), bloodlineId: definitionIdSchema, ...predicateNegate }).strict(),
  z.object({ kind: z.literal('character.carriesKnowledge'), knowledgeId: definitionIdSchema, ...predicateNegate }).strict(),
  z.object({ kind: z.literal('character.holdsArtifact'), artifactId: definitionIdSchema.optional(), ...predicateNegate }).strict(),
  z.object({ kind: z.literal('character.holdsOffice'), officeId: definitionIdSchema.optional(), ...predicateNegate }).strict(),
  z.object({ kind: z.literal('character.skillXp'), skillId: z.string().min(1).max(128), ...comparisonFields, ...predicateNegate }).strict(),
  z.object({ kind: z.literal('character.meter'), meterId: definitionIdSchema, ...comparisonFields, ...predicateNegate }).strict(),
  z.object({ kind: z.literal('character.hasAwakened'), ...predicateNegate }).strict(),
  z.object({ kind: z.literal('character.inProvince'), provinceId: definitionIdSchema, ...predicateNegate }).strict(),
  z.object({ kind: z.literal('world.monthIndex'), ...comparisonFields, ...predicateNegate }).strict(),
  z.object({ kind: z.literal('world.traitCount'), traitId: definitionIdSchema, ...comparisonFields, ...predicateNegate }).strict(),
  z.object({ kind: z.literal('rule.fires'), ...comparisonFields, ...predicateNegate }).strict(),
]);
export type M9Predicate = z.infer<typeof m9PredicateSchema>;

export const m9EffectSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('trait.add'), traitId: definitionIdSchema }).strict(),
  z.object({ kind: z.literal('trait.remove'), traitId: definitionIdSchema }).strict(),
  z.object({
    kind: z.literal('meter.add'),
    meterId: definitionIdSchema,
    delta: z.number().int().min(-M9_MAX_METER_DELTA).max(M9_MAX_METER_DELTA),
  }).strict(),
]);
export type M9Effect = z.infer<typeof m9EffectSchema>;

export const m9CapabilitySchema = z.enum(M9_RULE_CAPABILITIES);

export const m9TriggerSchema = z.union([
  z.object({ kind: z.literal('monthly') }).strict(),
  z.object({
    kind: z.literal('event'),
    eventTypes: z.array(z.enum(M9_RULE_TRIGGER_EVENT_TYPES))
      .min(1)
      .max(M9_MAX_TRIGGER_EVENT_TYPES)
      .refine((eventTypes) => new Set(eventTypes).size === eventTypes.length, {
        message: 'Trigger event types must be unique',
      }),
  }).strict(),
]);
export type M9Trigger = z.infer<typeof m9TriggerSchema>;

export const m9CostSchema = z.object({
  meterId: definitionIdSchema,
  amount: z.number().int().min(1).max(M9_MAX_METER_BOUND),
}).strict();
export type M9Cost = z.infer<typeof m9CostSchema>;

export const m9RuleChoiceSchema = z.object({
  choiceId: z.string().regex(M9_RULE_CHOICE_ID_PATTERN),
  weights: z.object({
    needBP: z.number().int().min(0).max(M9_MAX_WEIGHT_BP),
    costBP: z.number().int().min(0).max(M9_MAX_WEIGHT_BP),
  }).strict().refine((weights) => weights.needBP + weights.costBP === M9_MAX_WEIGHT_BP, {
    message: 'Choice weights must sum to 10000',
  }),
  cost: z.array(m9CostSchema).max(M9_MAX_COSTS_PER_CHOICE).refine((cost) =>
    new Set(cost.map((entry) => entry.meterId)).size === cost.length, {
    message: 'Cost meter ids must be unique',
  }).optional(),
  when: z.array(m9PredicateSchema).max(M9_MAX_CHOICE_WHEN).optional(),
  effects: z.array(m9EffectSchema).max(M9_MAX_EFFECTS_PER_CHOICE),
}).strict();
export type M9RuleChoice = z.infer<typeof m9RuleChoiceSchema>;

export const m9RuleDefinitionSchema = z.object({
  labelKey: labelKeySchema,
  descriptionKey: labelKeySchema.optional(),
  trigger: m9TriggerSchema,
  appliesTo: z.enum(['living_characters', 'controlled_character']),
  capabilities: z.array(m9CapabilitySchema)
    .min(1)
    .max(M9_RULE_CAPABILITIES.length)
    .refine((capabilities) => new Set(capabilities).size === capabilities.length, {
      message: 'Rule capabilities must be unique',
    }),
  conditions: z.array(m9PredicateSchema).max(M9_MAX_CONDITIONS_PER_RULE),
  needMeterId: definitionIdSchema.optional(),
  choices: z.array(m9RuleChoiceSchema)
    .min(1)
    .max(M9_MAX_CHOICES_PER_RULE)
    .refine((choices) => new Set(choices.map((choice) => choice.choiceId)).size === choices.length, {
      message: 'Choice ids must be unique within a rule',
    })
    .refine((choices) => choices.some((choice) => choice.effects.length > 0), {
      message: 'At least one choice must have an effect',
    }),
  maxFiresPerWorld: z.number().int().min(1).max(M9_MAX_FIRES_PER_WORLD),
}).strict();
export type M9RuleDefinition = z.infer<typeof m9RuleDefinitionSchema>;
export type M9RuleAppliesTo = M9RuleDefinition['appliesTo'];

export const m9TraitDefinitionSchema = z.object({
  labelKey: labelKeySchema,
  descriptionKey: labelKeySchema.optional(),
}).strict();
export type M9TraitDefinition = z.infer<typeof m9TraitDefinitionSchema>;

export const m9MeterDefinitionSchema = z.object({
  labelKey: labelKeySchema,
  descriptionKey: labelKeySchema.optional(),
  min: z.number().int().min(0).max(M9_MAX_METER_BOUND),
  max: z.number().int().min(0).max(M9_MAX_METER_BOUND),
  initial: z.number().int().min(0).max(M9_MAX_METER_BOUND),
}).strict().refine((meter) => meter.min <= meter.max && meter.min <= meter.initial && meter.initial <= meter.max, {
  message: 'Meter initial value must lie within [min, max]',
});
export type M9MeterDefinition = z.infer<typeof m9MeterDefinitionSchema>;

export const m9ScenarioDefinitionSchema = z.object({
  labelKey: labelKeySchema,
  descriptionKey: labelKeySchema,
  iconPath: z.string().regex(M9_SCENARIO_ICON_PATH_PATTERN).optional(),
  modIds: z.array(z.string().regex(M9_SCENARIO_MOD_ID_PATTERN))
    .max(M9_MAX_SCENARIO_MOD_IDS)
    .refine((modIds) => modIds.every((value, index) => index === 0 || modIds[index - 1]! < value), {
      message: 'Scenario modIds must be unique and sorted',
    }),
  baseRules: z.enum(['include', 'exclude']),
}).strict();
export type M9ScenarioDefinition = z.infer<typeof m9ScenarioDefinitionSchema>;
