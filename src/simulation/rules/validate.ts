import { compareStableIds } from '../core/ids';
import {
  readM9RuleMeterDefinitions,
  type M9RuleContentDefinitionView,
  type M9RuleContentRegistryView,
  type M9RuleMeterDefinition,
} from './effects';
import {
  M9_DEFINITION_ID_PATTERN,
  M9_MAX_CHOICE_WHEN,
  M9_MAX_CHOICES_PER_RULE,
  M9_MAX_CONDITIONS_PER_RULE,
  M9_MAX_COSTS_PER_CHOICE,
  M9_MAX_EFFECTS_PER_CHOICE,
  M9_MAX_FIRES_PER_WORLD,
  M9_MAX_LABEL_KEY_LENGTH,
  M9_MAX_METER_BOUND,
  M9_MAX_METER_DELTA,
  M9_MAX_TRIGGER_EVENT_TYPES,
  M9_MAX_WEIGHT_BP,
  M9_RULE_CAPABILITIES,
  M9_RULE_CHOICE_ID_PATTERN,
  M9_RULE_COMPARISON_OPS,
  M9_RULE_EFFECT_KINDS,
  M9_RULE_PREDICATE_KINDS,
  M9_RULE_PREDICATE_VALUE_MAX,
  M9_RULE_PREDICATE_VALUE_MIN,
  M9_RULE_TRIGGER_EVENT_TYPES,
  m9RuleDefinitionSchema,
  type M9Capability,
  type M9RuleDefinition,
  type M9RuleEffectKind,
  type M9RulePredicateKind,
  type M9RuleValidationErrorCode,
} from './types';

// ---------------------------------------------------------------------------
// M9 rule DSL validation (design §5.1–§5.4, §8.4, M9-AC-03)
//
// Pure semantic validation of an `m9_rule` definition against a closed
// reference universe built from the pinned content registry. Structural and
// vocabulary faults map to `MOD_PREDICATE_INVALID` / `MOD_EFFECT_INVALID` /
// `MOD_CAPABILITY_UNKNOWN` / `MOD_CAPABILITY_MISSING` / `MOD_RULE_INVALID`;
// unresolved references map to `MOD_PREDICATE_REFERENCE` (conditions and
// `when`) or `MOD_EFFECT_REFERENCE` (effects, costs and `needMeterId`).
// Messages are prefixed with `[MOD_*]` so package errors and tests can match
// the closed code table.
// ---------------------------------------------------------------------------

export interface M9RuleRecord {
  readonly ruleId: string;
  readonly definition: M9RuleDefinition;
}

export interface M9RuleReferenceUniverse {
  readonly traitIds: ReadonlySet<string>;
  readonly meters: ReadonlyMap<string, M9RuleMeterDefinition>;
  readonly bloodlineIds: ReadonlySet<string>;
  readonly knowledgeIds: ReadonlySet<string>;
  readonly officeIds: ReadonlySet<string>;
  readonly provinceIds: ReadonlySet<string>;
  /** Artifact blueprint definition ids accepted by `character.holdsArtifact.artifactId`. */
  readonly artifactIds: ReadonlySet<string>;
}

export interface M9RuleValidationIssue {
  readonly code: M9RuleValidationErrorCode;
  readonly path: readonly (string | number)[];
  readonly message: string;
}

export interface M9RuleValidationResult {
  readonly ok: boolean;
  readonly issues: readonly M9RuleValidationIssue[];
}

type AddIssue = (
  code: M9RuleValidationErrorCode,
  path: readonly (string | number)[],
  detail: string,
) => void;

const RULE_KEYS = new Set([
  'labelKey', 'descriptionKey', 'trigger', 'appliesTo', 'capabilities',
  'conditions', 'needMeterId', 'choices', 'maxFiresPerWorld',
]);
const CHOICE_KEYS = new Set(['choiceId', 'weights', 'cost', 'when', 'effects']);
const COST_KEYS = new Set(['meterId', 'amount']);
const PREDICATE_KEYS: Readonly<Record<M9RulePredicateKind, readonly string[]>> = Object.freeze({
  'character.living': ['kind', 'negate'],
  'character.controlled': ['kind', 'negate'],
  'character.ageMonths': ['kind', 'op', 'value', 'negate'],
  'character.hasTrait': ['kind', 'traitId', 'negate'],
  'character.hasBloodline': ['kind', 'bloodlineId', 'negate'],
  'character.carriesKnowledge': ['kind', 'knowledgeId', 'negate'],
  'character.holdsArtifact': ['kind', 'artifactId', 'negate'],
  'character.holdsOffice': ['kind', 'officeId', 'negate'],
  'character.skillXp': ['kind', 'skillId', 'op', 'value', 'negate'],
  'character.meter': ['kind', 'meterId', 'op', 'value', 'negate'],
  'character.hasAwakened': ['kind', 'negate'],
  'character.inProvince': ['kind', 'provinceId', 'negate'],
  'world.monthIndex': ['kind', 'op', 'value', 'negate'],
  'world.traitCount': ['kind', 'traitId', 'op', 'value', 'negate'],
  'rule.fires': ['kind', 'op', 'value', 'negate'],
});
const COMPARISON_KINDS = new Set<M9RulePredicateKind>([
  'character.ageMonths', 'character.skillXp', 'character.meter',
  'world.monthIndex', 'world.traitCount', 'rule.fires',
]);
const EFFECT_KEYS: Readonly<Record<M9RuleEffectKind, readonly string[]>> = Object.freeze({
  'trait.add': ['kind', 'traitId'],
  'trait.remove': ['kind', 'traitId'],
  'meter.add': ['kind', 'meterId', 'delta'],
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function resultFrom(issues: readonly M9RuleValidationIssue[]): M9RuleValidationResult {
  return { ok: issues.length === 0, issues };
}

// ---------------------------------------------------------------------------
// Reference universe and rule records from pinned content
// ---------------------------------------------------------------------------

/** Builds the closed reference universe from raw content definitions. */
export function m9RuleReferenceUniverseFromDefinitions(
  definitions: readonly M9RuleContentDefinitionView[],
): M9RuleReferenceUniverse {
  const traitIds = new Set<string>();
  const bloodlineIds = new Set<string>();
  const knowledgeIds = new Set<string>();
  const officeIds = new Set<string>();
  const provinceIds = new Set<string>();
  const artifactIds = new Set<string>();
  for (const definition of definitions) {
    if (definition.kind === 'm9_trait') traitIds.add(definition.id);
    else if (definition.kind === 'm5_bloodline') bloodlineIds.add(definition.id);
    else if (definition.kind === 'm6_knowledge') knowledgeIds.add(definition.id);
    else if (definition.kind === 'm3_authority_office') officeIds.add(definition.id);
    else if (definition.kind === 'location') provinceIds.add(definition.id);
    else if (definition.kind === 'm7_blueprint'
      && isRecord(definition.data)
      && definition.data.kind === 'artifact') {
      artifactIds.add(definition.id);
    }
  }
  const meters = readM9RuleMeterDefinitions({ definitions: () => definitions });
  return { traitIds, meters, bloodlineIds, knowledgeIds, officeIds, provinceIds, artifactIds };
}

export function m9RuleReferenceUniverseFromRegistry(
  registry: M9RuleContentRegistryView,
): M9RuleReferenceUniverse {
  return m9RuleReferenceUniverseFromDefinitions(registry.definitions());
}

/**
 * Reads every `m9_rule` definition of a pinned registry, sorted ascending by
 * definition id (the mandatory evaluation order of design §5.5). The caller
 * filters to the scenario's active rule set (e.g. `baseRules: 'include' | 'exclude'`).
 */
export function readM9RuleRecords(
  registry: M9RuleContentRegistryView,
): readonly M9RuleRecord[] {
  const records: M9RuleRecord[] = [];
  for (const definition of registry.definitions()) {
    if (definition.kind !== 'm9_rule') continue;
    const parsed = m9RuleDefinitionSchema.safeParse(definition.data);
    if (!parsed.success) {
      const first = parsed.error.issues[0]?.message ?? 'invalid m9_rule data';
      throw new Error(`Invalid m9_rule definition ${definition.id}: ${first}`);
    }
    records.push({ ruleId: definition.id, definition: parsed.data });
  }
  records.sort((left, right) => compareStableIds(left.ruleId, right.ruleId));
  return records;
}

// ---------------------------------------------------------------------------
// Definition validators
// ---------------------------------------------------------------------------

function validateTrigger(value: unknown, add: AddIssue): void {
  if (!isRecord(value)) {
    add('MOD_RULE_INVALID', ['trigger'], 'trigger must be an object');
    return;
  }
  if (value.kind === 'monthly') {
    for (const key of Object.keys(value)) {
      if (key !== 'kind') add('MOD_RULE_INVALID', ['trigger', key], `Unknown monthly trigger field: ${key}`);
    }
    return;
  }
  if (value.kind === 'event') {
    for (const key of Object.keys(value)) {
      if (key !== 'kind' && key !== 'eventTypes') {
        add('MOD_RULE_INVALID', ['trigger', key], `Unknown event trigger field: ${key}`);
      }
    }
    const eventTypes = value.eventTypes;
    if (!Array.isArray(eventTypes)
      || eventTypes.length < 1
      || eventTypes.length > M9_MAX_TRIGGER_EVENT_TYPES) {
      add(
        'MOD_RULE_INVALID',
        ['trigger', 'eventTypes'],
        `eventTypes must contain 1..${M9_MAX_TRIGGER_EVENT_TYPES} trigger event types`,
      );
      return;
    }
    const seen = new Set<string>();
    let duplicate = false;
    for (const [index, eventType] of eventTypes.entries()) {
      if (typeof eventType !== 'string'
        || !(M9_RULE_TRIGGER_EVENT_TYPES as readonly string[]).includes(eventType)) {
        add('MOD_RULE_INVALID', ['trigger', 'eventTypes', index], `Unknown trigger event type: ${String(eventType)}`);
        continue;
      }
      if (seen.has(eventType)) duplicate = true;
      else seen.add(eventType);
    }
    if (duplicate) add('MOD_RULE_INVALID', ['trigger', 'eventTypes'], 'Trigger event types must be unique');
    return;
  }
  add('MOD_RULE_INVALID', ['trigger', 'kind'], `Unknown trigger kind: ${String(value.kind)}`);
}

function validateWeights(value: unknown, path: readonly (string | number)[], add: AddIssue): void {
  if (!isRecord(value)) {
    add('MOD_RULE_INVALID', path, 'weights must be an object');
    return;
  }
  const extraField = Object.keys(value).some((key) => key !== 'needBP' && key !== 'costBP');
  const needBP = value.needBP;
  const costBP = value.costBP;
  const valid = !extraField
    && typeof needBP === 'number' && Number.isInteger(needBP)
    && needBP >= 0 && needBP <= M9_MAX_WEIGHT_BP
    && typeof costBP === 'number' && Number.isInteger(costBP)
    && costBP >= 0 && costBP <= M9_MAX_WEIGHT_BP
    && needBP + costBP === M9_MAX_WEIGHT_BP;
  if (!valid) {
    add(
      'MOD_RULE_INVALID',
      path,
      `weights must be integer needBP and costBP in 0..${M9_MAX_WEIGHT_BP} summing to ${M9_MAX_WEIGHT_BP}`,
    );
  }
}

function validatePredicateDefinitionId(
  value: unknown,
  path: readonly (string | number)[],
  add: AddIssue,
  required: boolean,
): string | null {
  if (value === undefined && !required) return null;
  if (typeof value !== 'string' || !M9_DEFINITION_ID_PATTERN.test(value)) {
    add('MOD_PREDICATE_INVALID', path, 'Reference must be a namespaced definition id');
    return null;
  }
  return value;
}

function validateComparisonFields(
  value: Record<string, unknown>,
  path: readonly (string | number)[],
  add: AddIssue,
): void {
  const op = value.op;
  if (typeof op !== 'string' || !(M9_RULE_COMPARISON_OPS as readonly string[]).includes(op)) {
    add('MOD_PREDICATE_INVALID', [...path, 'op'], `Unknown comparison operator: ${String(op)}`);
  }
  const expected = value.value;
  if (typeof expected !== 'number'
    || !Number.isInteger(expected)
    || expected < M9_RULE_PREDICATE_VALUE_MIN
    || expected > M9_RULE_PREDICATE_VALUE_MAX) {
    add(
      'MOD_PREDICATE_INVALID',
      [...path, 'value'],
      `Comparison value must be an integer in ${M9_RULE_PREDICATE_VALUE_MIN}..${M9_RULE_PREDICATE_VALUE_MAX}`,
    );
  }
}

function validatePredicate(
  value: unknown,
  path: readonly (string | number)[],
  universe: M9RuleReferenceUniverse,
  add: AddIssue,
): void {
  if (!isRecord(value)) {
    add('MOD_PREDICATE_INVALID', path, 'Predicate must be an object');
    return;
  }
  const kind = value.kind;
  if (typeof kind !== 'string' || !(M9_RULE_PREDICATE_KINDS as readonly string[]).includes(kind)) {
    add('MOD_PREDICATE_INVALID', [...path, 'kind'], `Unknown predicate kind: ${String(kind)}`);
    return;
  }
  const predicateKind = kind as M9RulePredicateKind;
  const allowedKeys = PREDICATE_KEYS[predicateKind];
  for (const key of Object.keys(value)) {
    if (!allowedKeys.includes(key)) {
      add('MOD_PREDICATE_INVALID', [...path, key], `Unknown predicate field: ${key}`);
    }
  }
  if (value.negate !== undefined && value.negate !== true) {
    add('MOD_PREDICATE_INVALID', [...path, 'negate'], 'negate may only be true when present');
  }
  if (COMPARISON_KINDS.has(predicateKind)) {
    validateComparisonFields(value, path, add);
  }
  if (predicateKind === 'character.skillXp') {
    const skillId = value.skillId;
    if (typeof skillId !== 'string' || skillId.length < 1 || skillId.length > 128) {
      add('MOD_PREDICATE_INVALID', [...path, 'skillId'], 'skillId must be a non-empty string of at most 128 characters');
    }
  }
  if (predicateKind === 'character.hasTrait') {
    const traitId = validatePredicateDefinitionId(value.traitId, [...path, 'traitId'], add, true);
    if (traitId !== null && !universe.traitIds.has(traitId)) {
      add('MOD_PREDICATE_REFERENCE', [...path, 'traitId'], `Unresolved trait reference: ${traitId}`);
    }
  } else if (predicateKind === 'character.hasBloodline') {
    const bloodlineId = validatePredicateDefinitionId(value.bloodlineId, [...path, 'bloodlineId'], add, true);
    if (bloodlineId !== null && !universe.bloodlineIds.has(bloodlineId)) {
      add('MOD_PREDICATE_REFERENCE', [...path, 'bloodlineId'], `Unresolved bloodline reference: ${bloodlineId}`);
    }
  } else if (predicateKind === 'character.carriesKnowledge') {
    const knowledgeId = validatePredicateDefinitionId(value.knowledgeId, [...path, 'knowledgeId'], add, true);
    if (knowledgeId !== null && !universe.knowledgeIds.has(knowledgeId)) {
      add('MOD_PREDICATE_REFERENCE', [...path, 'knowledgeId'], `Unresolved knowledge reference: ${knowledgeId}`);
    }
  } else if (predicateKind === 'character.holdsArtifact') {
    const artifactId = validatePredicateDefinitionId(value.artifactId, [...path, 'artifactId'], add, false);
    if (artifactId !== null && !universe.artifactIds.has(artifactId)) {
      add('MOD_PREDICATE_REFERENCE', [...path, 'artifactId'], `Unresolved artifact reference: ${artifactId}`);
    }
  } else if (predicateKind === 'character.holdsOffice') {
    const officeId = validatePredicateDefinitionId(value.officeId, [...path, 'officeId'], add, false);
    if (officeId !== null && !universe.officeIds.has(officeId)) {
      add('MOD_PREDICATE_REFERENCE', [...path, 'officeId'], `Unresolved office reference: ${officeId}`);
    }
  } else if (predicateKind === 'character.meter') {
    const meterId = validatePredicateDefinitionId(value.meterId, [...path, 'meterId'], add, true);
    if (meterId !== null && !universe.meters.has(meterId)) {
      add('MOD_PREDICATE_REFERENCE', [...path, 'meterId'], `Unresolved meter reference: ${meterId}`);
    }
  } else if (predicateKind === 'character.inProvince') {
    const provinceId = validatePredicateDefinitionId(value.provinceId, [...path, 'provinceId'], add, true);
    if (provinceId !== null && !universe.provinceIds.has(provinceId)) {
      add('MOD_PREDICATE_REFERENCE', [...path, 'provinceId'], `Unresolved province reference: ${provinceId}`);
    }
  } else if (predicateKind === 'world.traitCount') {
    const traitId = validatePredicateDefinitionId(value.traitId, [...path, 'traitId'], add, true);
    if (traitId !== null && !universe.traitIds.has(traitId)) {
      add('MOD_PREDICATE_REFERENCE', [...path, 'traitId'], `Unresolved trait reference: ${traitId}`);
    }
  }
}

function validateEffectDefinitionId(
  value: unknown,
  path: readonly (string | number)[],
  add: AddIssue,
): string | null {
  if (typeof value !== 'string' || !M9_DEFINITION_ID_PATTERN.test(value)) {
    add('MOD_EFFECT_INVALID', path, 'Effect reference must be a namespaced definition id');
    return null;
  }
  return value;
}

function validateEffect(
  value: unknown,
  path: readonly (string | number)[],
  universe: M9RuleReferenceUniverse,
  add: AddIssue,
): void {
  if (!isRecord(value)) {
    add('MOD_EFFECT_INVALID', path, 'Effect must be an object');
    return;
  }
  const kind = value.kind;
  if (typeof kind !== 'string' || !(M9_RULE_EFFECT_KINDS as readonly string[]).includes(kind)) {
    add('MOD_EFFECT_INVALID', [...path, 'kind'], `Unknown effect kind: ${String(kind)}`);
    return;
  }
  const effectKind = kind as M9RuleEffectKind;
  for (const key of Object.keys(value)) {
    if (!EFFECT_KEYS[effectKind].includes(key)) {
      add('MOD_EFFECT_INVALID', [...path, key], `Unknown effect field: ${key}`);
    }
  }
  if (effectKind === 'trait.add' || effectKind === 'trait.remove') {
    const traitId = validateEffectDefinitionId(value.traitId, [...path, 'traitId'], add);
    if (traitId !== null && !universe.traitIds.has(traitId)) {
      add('MOD_EFFECT_REFERENCE', [...path, 'traitId'], `Unresolved trait reference: ${traitId}`);
    }
    return;
  }
  const meterId = validateEffectDefinitionId(value.meterId, [...path, 'meterId'], add);
  const delta = value.delta;
  if (typeof delta !== 'number'
    || !Number.isInteger(delta)
    || delta < -M9_MAX_METER_DELTA
    || delta > M9_MAX_METER_DELTA) {
    add(
      'MOD_EFFECT_INVALID',
      [...path, 'delta'],
      `meter.add delta must be an integer in ${-M9_MAX_METER_DELTA}..${M9_MAX_METER_DELTA}`,
    );
  }
  if (meterId !== null && !universe.meters.has(meterId)) {
    add('MOD_EFFECT_REFERENCE', [...path, 'meterId'], `Unresolved meter reference: ${meterId}`);
  }
}

function validateCost(
  value: unknown,
  path: readonly (string | number)[],
  universe: M9RuleReferenceUniverse,
  add: AddIssue,
): void {
  if (!Array.isArray(value)) {
    add('MOD_RULE_INVALID', path, 'cost must be an array');
    return;
  }
  if (value.length > M9_MAX_COSTS_PER_CHOICE) {
    add('MOD_RULE_INVALID', path, `cost may contain at most ${M9_MAX_COSTS_PER_CHOICE} entries`);
    return;
  }
  const seenMeters = new Set<string>();
  let duplicate = false;
  for (const [index, entry] of value.entries()) {
    const entryPath = [...path, index];
    if (!isRecord(entry)) {
      add('MOD_RULE_INVALID', entryPath, 'Cost entry must be an object');
      continue;
    }
    for (const key of Object.keys(entry)) {
      if (!COST_KEYS.has(key)) add('MOD_RULE_INVALID', [...entryPath, key], `Unknown cost field: ${key}`);
    }
    const meterId = entry.meterId;
    const amount = entry.amount;
    const structureOk = typeof meterId === 'string' && M9_DEFINITION_ID_PATTERN.test(meterId)
      && typeof amount === 'number' && Number.isInteger(amount)
      && amount >= 1 && amount <= M9_MAX_METER_BOUND;
    if (!structureOk) {
      add(
        'MOD_RULE_INVALID',
        entryPath,
        `Cost requires a namespaced meterId and integer amount in 1..${M9_MAX_METER_BOUND}`,
      );
      continue;
    }
    if (seenMeters.has(meterId)) duplicate = true;
    else seenMeters.add(meterId);
    if (!universe.meters.has(meterId)) {
      add('MOD_EFFECT_REFERENCE', [...entryPath, 'meterId'], `Unresolved cost meter reference: ${meterId}`);
    }
  }
  if (duplicate) add('MOD_RULE_INVALID', path, 'Cost meter ids must be unique within a choice');
}

/**
 * Validates one `m9_rule` definition (whether parsed by zod or raw) against
 * the closed DSL vocabulary and the pinned reference universe.
 */
export function validateM9RuleDefinition(
  definition: unknown,
  universe: M9RuleReferenceUniverse,
): M9RuleValidationResult {
  const issues: M9RuleValidationIssue[] = [];
  const add: AddIssue = (code, path, detail) => {
    issues.push({ code, path, message: `[${code}] ${detail}` });
  };
  if (!isRecord(definition)) {
    add('MOD_RULE_INVALID', [], 'Rule definition must be an object');
    return resultFrom(issues);
  }
  const raw = definition;

  for (const key of Object.keys(raw)) {
    if (!RULE_KEYS.has(key)) add('MOD_RULE_INVALID', [key], `Unknown rule field: ${key}`);
  }

  const labelKey = raw.labelKey;
  if (typeof labelKey !== 'string' || labelKey.length < 1 || labelKey.length > M9_MAX_LABEL_KEY_LENGTH) {
    add(
      'MOD_RULE_INVALID',
      ['labelKey'],
      `labelKey must be a string of 1..${M9_MAX_LABEL_KEY_LENGTH} characters`,
    );
  }
  if (raw.descriptionKey !== undefined) {
    const descriptionKey = raw.descriptionKey;
    if (typeof descriptionKey !== 'string'
      || descriptionKey.length < 1
      || descriptionKey.length > M9_MAX_LABEL_KEY_LENGTH) {
      add(
        'MOD_RULE_INVALID',
        ['descriptionKey'],
        `descriptionKey must be a string of 1..${M9_MAX_LABEL_KEY_LENGTH} characters`,
      );
    }
  }

  validateTrigger(raw.trigger, add);

  if (raw.appliesTo !== 'living_characters' && raw.appliesTo !== 'controlled_character') {
    add('MOD_RULE_INVALID', ['appliesTo'], `Unknown appliesTo: ${String(raw.appliesTo)}`);
  }

  // Capabilities: closed vocabulary, unique entries (unknown entries are reported
  // by code even when the array also exceeds the schema's 4-entry maximum).
  const declaredCapabilities = new Set<M9Capability>();
  let capabilitiesShapeOk = false;
  if (!Array.isArray(raw.capabilities)) {
    add('MOD_RULE_INVALID', ['capabilities'], 'capabilities must be an array');
  } else {
    capabilitiesShapeOk = true;
    let duplicate = false;
    for (const [index, capability] of raw.capabilities.entries()) {
      if (typeof capability !== 'string'
        || !(M9_RULE_CAPABILITIES as readonly string[]).includes(capability)) {
        add('MOD_CAPABILITY_UNKNOWN', ['capabilities', index], `Unknown rule capability: ${String(capability)}`);
        continue;
      }
      if (declaredCapabilities.has(capability as M9Capability)) duplicate = true;
      else declaredCapabilities.add(capability as M9Capability);
    }
    if (duplicate) add('MOD_RULE_INVALID', ['capabilities'], 'Rule capabilities must be unique');
  }

  // Conditions.
  let conditionsCount = 0;
  if (!Array.isArray(raw.conditions)) {
    add('MOD_RULE_INVALID', ['conditions'], 'conditions must be an array');
  } else if (raw.conditions.length > M9_MAX_CONDITIONS_PER_RULE) {
    add(
      'MOD_RULE_INVALID',
      ['conditions'],
      `conditions may contain at most ${M9_MAX_CONDITIONS_PER_RULE} predicates`,
    );
  } else {
    conditionsCount = raw.conditions.length;
    raw.conditions.forEach((predicate, index) => {
      validatePredicate(predicate, ['conditions', index], universe, add);
    });
  }

  // Explicit need meter reference.
  if (raw.needMeterId !== undefined) {
    const needMeterId = raw.needMeterId;
    if (typeof needMeterId !== 'string' || !M9_DEFINITION_ID_PATTERN.test(needMeterId)) {
      add('MOD_RULE_INVALID', ['needMeterId'], 'needMeterId must be a namespaced definition id');
    } else if (!universe.meters.has(needMeterId)) {
      add('MOD_EFFECT_REFERENCE', ['needMeterId'], `Unresolved needMeterId reference: ${needMeterId}`);
    }
  }

  // Choices.
  let usesWhen = false;
  let usesTraitEffects = false;
  let usesMeterEffects = false;
  if (!Array.isArray(raw.choices)) {
    add('MOD_RULE_INVALID', ['choices'], 'choices must be an array');
  } else if (raw.choices.length < 1 || raw.choices.length > M9_MAX_CHOICES_PER_RULE) {
    add(
      'MOD_RULE_INVALID',
      ['choices'],
      `choices must contain 1..${M9_MAX_CHOICES_PER_RULE} entries`,
    );
  } else {
    const choiceIds = new Set<string>();
    let duplicateChoiceId = false;
    let anyEffectfulChoice = false;
    let allEffectsArrays = true;
    raw.choices.forEach((choice, index) => {
      const path: (string | number)[] = ['choices', index];
      if (!isRecord(choice)) {
        add('MOD_RULE_INVALID', path, 'Choice must be an object');
        allEffectsArrays = false;
        return;
      }
      for (const key of Object.keys(choice)) {
        if (!CHOICE_KEYS.has(key)) add('MOD_RULE_INVALID', [...path, key], `Unknown choice field: ${key}`);
      }
      const choiceId = choice.choiceId;
      if (typeof choiceId !== 'string' || !M9_RULE_CHOICE_ID_PATTERN.test(choiceId)) {
        add('MOD_RULE_INVALID', [...path, 'choiceId'], 'choiceId must match ^[a-z][a-z0-9-]{0,15}$');
      } else if (choiceIds.has(choiceId)) {
        duplicateChoiceId = true;
      } else {
        choiceIds.add(choiceId);
      }
      validateWeights(choice.weights, [...path, 'weights'], add);
      if (choice.cost !== undefined) validateCost(choice.cost, [...path, 'cost'], universe, add);
      if (choice.when !== undefined) {
        if (!Array.isArray(choice.when)) {
          add('MOD_RULE_INVALID', [...path, 'when'], 'when must be an array');
        } else if (choice.when.length > M9_MAX_CHOICE_WHEN) {
          add(
            'MOD_RULE_INVALID',
            [...path, 'when'],
            `when may contain at most ${M9_MAX_CHOICE_WHEN} predicates`,
          );
        } else {
          if (choice.when.length > 0) usesWhen = true;
          choice.when.forEach((predicate, predicateIndex) => {
            validatePredicate(predicate, [...path, 'when', predicateIndex], universe, add);
          });
        }
      }
      if (!Array.isArray(choice.effects)) {
        add('MOD_RULE_INVALID', [...path, 'effects'], 'effects must be an array');
        allEffectsArrays = false;
      } else if (choice.effects.length > M9_MAX_EFFECTS_PER_CHOICE) {
        add(
          'MOD_RULE_INVALID',
          [...path, 'effects'],
          `effects may contain at most ${M9_MAX_EFFECTS_PER_CHOICE} entries`,
        );
        allEffectsArrays = false;
      } else {
        if (choice.effects.length > 0) anyEffectfulChoice = true;
        choice.effects.forEach((effect, effectIndex) => {
          if (isRecord(effect)) {
            if (effect.kind === 'trait.add' || effect.kind === 'trait.remove') usesTraitEffects = true;
            else if (effect.kind === 'meter.add') usesMeterEffects = true;
          }
          validateEffect(effect, [...path, 'effects', effectIndex], universe, add);
        });
      }
    });
    if (duplicateChoiceId) add('MOD_RULE_INVALID', ['choices'], 'Choice ids must be unique within a rule');
    if (allEffectsArrays && !anyEffectfulChoice) {
      add('MOD_RULE_INVALID', ['choices'], 'At least one choice must have a non-empty effects array');
    }
  }

  const maxFires = raw.maxFiresPerWorld;
  if (typeof maxFires !== 'number'
    || !Number.isInteger(maxFires)
    || maxFires < 1
    || maxFires > M9_MAX_FIRES_PER_WORLD) {
    add(
      'MOD_RULE_INVALID',
      ['maxFiresPerWorld'],
      `maxFiresPerWorld must be an integer in 1..${M9_MAX_FIRES_PER_WORLD}`,
    );
  }

  // Capability coverage is enforced from actual usage (design §5.4).
  if (capabilitiesShapeOk) {
    const required: M9Capability[] = [];
    if (conditionsCount > 0 || usesWhen) required.push('read:frozen');
    if (usesTraitEffects) required.push('write:traits');
    if (usesMeterEffects) required.push('write:meters');
    required.push('emit:events');
    const missing = required.filter((capability) => !declaredCapabilities.has(capability));
    if (missing.length > 0) {
      add('MOD_CAPABILITY_MISSING', ['capabilities'], `Rule capabilities must include: ${missing.join(', ')}`);
    }
  }

  return resultFrom(issues);
}

/** Validates a set of rule records, prefixing each issue path with its rule id. */
export function validateM9RuleSet(
  rules: readonly { readonly ruleId: string; readonly definition: unknown }[],
  universe: M9RuleReferenceUniverse,
): M9RuleValidationResult {
  const issues: M9RuleValidationIssue[] = [];
  for (const rule of rules) {
    const result = validateM9RuleDefinition(rule.definition, universe);
    for (const issue of result.issues) {
      issues.push({ ...issue, path: [rule.ruleId, ...issue.path] });
    }
  }
  return resultFrom(issues);
}
