import { compareStableIds } from '../core/ids';
import type { M9RulesState } from '../core/m9Types';
import {
  effectiveMeterValue,
  type M9RuleContentRegistryView,
  type M9RuleLimitCode,
  type M9RuleMeterDefinition,
} from './effects';
import {
  costBP,
  needBP,
  resolveNeedMeterId,
  scoreChoice,
  selectBestChoice,
} from './score';
import {
  M9_RULE_STEP_CAP_PER_MONTH,
  type M9Cost,
  type M9Effect,
  type M9Predicate,
  type M9RuleChoice,
  type M9RuleComparisonOp,
  type M9RuleDefinition,
  type M9Trigger,
} from './types';
import type { M9RuleRecord } from './validate';

// ---------------------------------------------------------------------------
// M9 rule evaluation (design §5.3–§5.5, D47, AC-04/AC-05)
//
// Pure module: reads only the injected projection + pinned meter definitions,
// never imports an engine, persistence, worker or app module, never consumes
// RNG and renders synthetic states byte-identical across calls.
// ---------------------------------------------------------------------------

export interface M9RuleCharacterView {
  readonly characterId: string;
  readonly status: 'living' | 'deceased';
  readonly ageMonths: number;
  readonly bloodlineId: string | null;
  readonly locationId: string;
  readonly skills: Readonly<Record<string, { readonly xp: number }>>;
}

export interface M9RuleMembershipView {
  readonly officeId: string;
  readonly characterId: string;
  readonly status: 'active' | 'inactive';
}

export interface M9RuleKnowledgeView {
  readonly knowledgeId: string;
  readonly status: 'known' | 'unknown' | 'lost';
  readonly carrierIds: readonly string[];
}

export interface M9RuleArtifactView {
  readonly artifactId: string;
  readonly blueprintId: string;
  readonly status: 'intact' | 'destroyed';
  readonly holder: { readonly kind: string; readonly id: string | null };
}

export interface M9RuleAwakenedView {
  readonly characterId: string;
  readonly status: 'active' | 'ended';
}

export interface M9RuleStateProjection {
  readonly monthIndex: number;
  readonly controlledCharacterId: string | null;
  readonly characters: readonly M9RuleCharacterView[];
  readonly memberships: readonly M9RuleMembershipView[];
  readonly knowledge: readonly M9RuleKnowledgeView[];
  readonly artifacts: readonly M9RuleArtifactView[];
  readonly awakened: readonly M9RuleAwakenedView[];
  readonly rules: M9RulesState;
}

export interface M9RuleEvaluationContext {
  readonly state: M9RuleStateProjection;
  readonly meters: ReadonlyMap<string, M9RuleMeterDefinition>;
  readonly ruleId: string;
  readonly resolveProvinceId: (locationId: string) => string | null;
}

export interface M9RuleStepCounter {
  steps: number;
  readonly cap: number;
}

export interface M9RuleMonthEventView {
  readonly type: string;
  readonly monthIndex: number;
}

export interface M9RuleFirePlan {
  readonly choiceId: string;
  readonly scoreBP: number;
  readonly tie: boolean;
  readonly needFactorBP: number;
  readonly costFactorBP: number;
  readonly cost: readonly M9Cost[];
  readonly effects: readonly M9Effect[];
}

export type M9RuleEvaluationResult =
  | { readonly kind: 'not_fired'; readonly reason: 'conditions' | 'no_eligible_choice' }
  | { readonly kind: 'fired'; readonly plan: M9RuleFirePlan }
  | { readonly kind: 'rejected'; readonly code: M9RuleLimitCode; readonly message: string };

function ownValue<T>(
  record: Readonly<Record<string, T>> | undefined,
  key: string,
): T | undefined {
  if (record === undefined || !Object.hasOwn(record, key)) return undefined;
  return record[key];
}

function characterTraitIds(rules: M9RulesState, characterId: string): readonly string[] {
  return ownValue(rules.traitIdsByCharacterId, characterId) ?? [];
}

function characterHasTrait(rules: M9RulesState, characterId: string, traitId: string): boolean {
  return characterTraitIds(rules, characterId).includes(traitId);
}

function compareNumbers(actual: number, op: M9RuleComparisonOp, expected: number): boolean {
  switch (op) {
    case 'gte': return actual >= expected;
    case 'lte': return actual <= expected;
    case 'gt': return actual > expected;
    case 'lt': return actual < expected;
    case 'eq': return actual === expected;
    case 'neq': return actual !== expected;
    default: {
      const unknown: never = op;
      throw new RangeError(`Unknown comparison operator: ${String(unknown)}`);
    }
  }
}

function evaluatePredicateBase(
  predicate: M9Predicate,
  character: M9RuleCharacterView,
  context: M9RuleEvaluationContext,
): boolean {
  const state = context.state;
  switch (predicate.kind) {
    case 'character.living':
      return character.status === 'living';
    case 'character.controlled':
      return state.controlledCharacterId === character.characterId;
    case 'character.ageMonths':
      return compareNumbers(character.ageMonths, predicate.op, predicate.value);
    case 'character.hasTrait':
      return characterHasTrait(state.rules, character.characterId, predicate.traitId);
    case 'character.hasBloodline':
      return character.bloodlineId !== null && character.bloodlineId === predicate.bloodlineId;
    case 'character.carriesKnowledge': {
      // Design §5.3 writes `status === 'active'`; the frozen civics contract
      // (civics/types.ts:80) only has 'known' | 'unknown' | 'lost' and clears
      // carriers when lost, so "active carrier" is a known entry carrying the
      // character. Flagged to the architect/reviewer in the C2 handoff.
      const entry = state.knowledge.find((knowledge) =>
        knowledge.knowledgeId === predicate.knowledgeId);
      return entry !== undefined
        && entry.status === 'known'
        && entry.carrierIds.includes(character.characterId);
    }
    case 'character.holdsArtifact': {
      // Frozen C1 `m9PredicateSchema` restricts artifactId to a namespaced
      // definition id, so an author names the `m7_blueprint` artifact
      // definition; the runtime artifact instance id (artifact_<hash>) is also
      // matched for completeness.
      const target = predicate.artifactId;
      return state.artifacts.some((artifact) =>
        artifact.status === 'intact'
        && artifact.holder.kind === 'character'
        && artifact.holder.id === character.characterId
        && (target === undefined
          || artifact.blueprintId === target
          || artifact.artifactId === target));
    }
    case 'character.holdsOffice':
      return state.memberships.some((membership) =>
        membership.characterId === character.characterId
        && membership.status === 'active'
        && (predicate.officeId === undefined || membership.officeId === predicate.officeId));
    case 'character.skillXp': {
      const skill = ownValue(character.skills, predicate.skillId);
      return compareNumbers(skill?.xp ?? 0, predicate.op, predicate.value);
    }
    case 'character.meter': {
      const definition = context.meters.get(predicate.meterId);
      const characterMeters = ownValue(state.rules.metersByCharacterId, character.characterId);
      const stored = ownValue(characterMeters, predicate.meterId);
      const value = stored ?? definition?.initial;
      return value !== undefined && compareNumbers(value, predicate.op, predicate.value);
    }
    case 'character.hasAwakened':
      return state.awakened.some((awakened) =>
        awakened.characterId === character.characterId && awakened.status === 'active');
    case 'character.inProvince': {
      const provinceId = context.resolveProvinceId(character.locationId);
      return provinceId !== null && provinceId === predicate.provinceId;
    }
    case 'world.monthIndex':
      return compareNumbers(state.monthIndex, predicate.op, predicate.value);
    case 'world.traitCount': {
      const count = state.characters.filter((entry) =>
        entry.status === 'living'
        && characterHasTrait(state.rules, entry.characterId, predicate.traitId)).length;
      return compareNumbers(count, predicate.op, predicate.value);
    }
    case 'rule.fires': {
      const count = ownValue(state.rules.ruleFireCounts, context.ruleId) ?? 0;
      return compareNumbers(count, predicate.op, predicate.value);
    }
    default: {
      const unknown: never = predicate;
      throw new RangeError(`Unknown M9 predicate: ${String((unknown as { kind?: unknown }).kind)}`);
    }
  }
}

/** Evaluates one closed predicate against the projected state; `negate: true` flips it. */
export function evaluateRulePredicate(
  predicate: M9Predicate,
  character: M9RuleCharacterView,
  context: M9RuleEvaluationContext,
): boolean {
  const value = evaluatePredicateBase(predicate, character, context);
  return predicate.negate === true ? !value : value;
}

/** `monthly` always triggers; `event` triggers when a current-month retained event type matches. */
export function triggerMatches(
  trigger: M9Trigger,
  monthIndex: number,
  retainedMonthEvents: readonly M9RuleMonthEventView[],
): boolean {
  if (trigger.kind === 'monthly') return true;
  const eventTypes = trigger.eventTypes as readonly string[];
  return retainedMonthEvents.some((event) =>
    event.monthIndex === monthIndex && eventTypes.includes(event.type));
}

/**
 * Eligible characters for a rule (design §5.5): living characters sorted by
 * `characterId` ascending; `controlled_character` restricts to the living
 * current controlled character.
 */
export function selectEligibleCharacters(
  rule: Pick<M9RuleDefinition, 'appliesTo'>,
  state: M9RuleStateProjection,
): readonly M9RuleCharacterView[] {
  const living = state.characters
    .filter((character) => character.status === 'living')
    .slice()
    .sort((left, right) => compareStableIds(left.characterId, right.characterId));
  if (rule.appliesTo === 'controlled_character') {
    const controlledId = state.controlledCharacterId;
    if (controlledId === null) return [];
    return living.filter((character) => character.characterId === controlledId);
  }
  return living;
}

/**
 * Counter injected into evaluation: each predicate evaluation (conditions and
 * `choice.when`) and each applied effect costs one step; exceeding the cap
 * rejects the month with `RULE_EVALUATION_LIMIT` (design §5.5).
 */
export function createRuleStepCounter(
  cap: number = M9_RULE_STEP_CAP_PER_MONTH,
): M9RuleStepCounter {
  if (!Number.isSafeInteger(cap) || cap < 0) {
    throw new RangeError(`Rule step cap must be a non-negative safe integer, got ${String(cap)}`);
  }
  return { steps: 0, cap };
}

function consumeStep(steps: M9RuleStepCounter): boolean {
  steps.steps += 1;
  return steps.steps <= steps.cap;
}

function evaluationLimit(steps: M9RuleStepCounter): M9RuleEvaluationResult {
  return {
    kind: 'rejected',
    code: 'RULE_EVALUATION_LIMIT',
    message: `[RULE_EVALUATION_LIMIT] Step count ${steps.steps} exceeds cap ${steps.cap}`,
  };
}

/**
 * Evaluates one rule for one character: conditions (AND) → per-choice `when`
 * and cost eligibility → integer scoring → highest score with `choiceId`
 * tie-break. Returns the chosen effect plan (costs and effects in declaration
 * order) without mutating state; `applyRuleChoiceEffects` applies the plan.
 */
export function evaluateRule(input: {
  readonly rule: M9RuleRecord;
  readonly character: M9RuleCharacterView;
  readonly context: M9RuleEvaluationContext;
  readonly steps: M9RuleStepCounter;
}): M9RuleEvaluationResult {
  const { rule, character, context, steps } = input;
  if (character.status !== 'living') {
    return { kind: 'not_fired', reason: 'conditions' };
  }
  for (const predicate of rule.definition.conditions) {
    if (!consumeStep(steps)) return evaluationLimit(steps);
    if (!evaluateRulePredicate(predicate, character, context)) {
      return { kind: 'not_fired', reason: 'conditions' };
    }
  }

  const needMeterId = resolveNeedMeterId(rule.definition);
  const needMeter = needMeterId === null ? null : (context.meters.get(needMeterId) ?? null);
  const needFactorBP = needMeter === null
    ? needBP(null, 0)
    : needBP(needMeter, effectiveMeterValue(context.state.rules, character.characterId, needMeter));

  const scored: { choice: M9RuleChoice; scoreBP: number; costFactorBP: number }[] = [];
  for (const choice of rule.definition.choices) {
    let whenHolds = true;
    for (const predicate of choice.when ?? []) {
      if (!consumeStep(steps)) return evaluationLimit(steps);
      if (!evaluateRulePredicate(predicate, character, context)) {
        whenHolds = false;
        break;
      }
    }
    if (!whenHolds) continue;

    let affordable = true;
    let totalCost = 0;
    for (const cost of choice.cost ?? []) {
      const definition = context.meters.get(cost.meterId);
      if (definition === undefined) {
        affordable = false;
        break;
      }
      const value = effectiveMeterValue(context.state.rules, character.characterId, definition);
      if (value < cost.amount) {
        affordable = false;
        break;
      }
      totalCost += cost.amount;
      if (!Number.isSafeInteger(totalCost)) {
        throw new RangeError(`Rule cost total overflows safety for ${rule.ruleId}`);
      }
    }
    if (!affordable) continue;

    const costFactorBP = costBP(totalCost);
    const scoreBP = scoreChoice({
      needFactorBP,
      costFactorBP,
      weights: choice.weights,
    });
    scored.push({ choice, scoreBP, costFactorBP });
  }

  if (scored.length === 0) {
    return { kind: 'not_fired', reason: 'no_eligible_choice' };
  }
  const selection = selectBestChoice(
    scored.map(({ choice, scoreBP }) => ({ choiceId: choice.choiceId, scoreBP })),
  );
  const chosen = scored.find(({ choice }) => choice.choiceId === selection.choiceId)!;
  for (let index = 0; index < chosen.choice.effects.length; index += 1) {
    if (!consumeStep(steps)) return evaluationLimit(steps);
  }
  return {
    kind: 'fired',
    plan: {
      choiceId: chosen.choice.choiceId,
      scoreBP: selection.scoreBP,
      tie: selection.tie,
      needFactorBP,
      costFactorBP: chosen.costFactorBP,
      cost: chosen.choice.cost ?? [],
      effects: chosen.choice.effects,
    },
  };
}

/**
 * Builds the `locationId -> provinceId` projection from pinned content: uses
 * the M3 map when the registry exposes it, otherwise the pinned `location`
 * definitions (the eight provinces are the eight location ids).
 */
export function resolveProvinceIdFromRegistry(
  registry: M9RuleContentRegistryView,
): (locationId: string) => string | null {
  if (typeof registry.m3Map === 'function') {
    const map = registry.m3Map();
    const provinceIds = new Set(map.provinceIds);
    const settlementProvinces = new Map<string, string>();
    for (const settlement of map.settlements) {
      settlementProvinces.set(settlement.settlementId, settlement.provinceId);
    }
    return (locationId) => {
      if (provinceIds.has(locationId)) return locationId;
      return settlementProvinces.get(locationId) ?? null;
    };
  }
  const provinces = new Set<string>();
  for (const definition of registry.definitions()) {
    if (definition.kind === 'location') provinces.add(definition.id);
  }
  return (locationId) => (provinces.has(locationId) ? locationId : null);
}
