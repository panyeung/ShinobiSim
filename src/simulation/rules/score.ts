import { compareStableIds } from '../core/ids';
import {
  M9_MAX_METER_BOUND,
  M9_MAX_WEIGHT_BP,
  M9_NEED_FACTOR_DEFAULT_BP,
  M9_RULE_SCORE_MAX_BP,
  type M9RuleChoice,
  type M9RuleDefinition,
} from './types';

// ---------------------------------------------------------------------------
// M9 rule scoring (design §5.5, D47, AC-05)
//
// Closed integer utility contract shared by NPC and controlled characters:
// no RNG, no floating-point drift, every value checked with
// `Number.isSafeInteger` before arithmetic. All factors and weights lie in
// 0..10000; weights sum to exactly 10000.
// ---------------------------------------------------------------------------

export interface M9RuleMeterFactorBounds {
  readonly min: number;
  readonly max: number;
}

export interface M9RuleScoreChoiceInput {
  readonly needFactorBP: number;
  readonly costFactorBP: number;
  readonly weights: M9RuleChoice['weights'];
}

export interface M9RuleScoredChoice {
  readonly choiceId: string;
  readonly scoreBP: number;
}

export interface M9RuleChoiceSelection {
  readonly choiceId: string;
  readonly scoreBP: number;
  readonly tie: boolean;
}

function assertSafeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`${label} must be a safe integer, got ${String(value)}`);
  }
}

function assertBound(value: number, label: string): void {
  assertSafeInteger(value, label);
  if (value < 0 || value > M9_RULE_SCORE_MAX_BP) {
    throw new RangeError(`${label} must lie in 0..${M9_RULE_SCORE_MAX_BP}, got ${String(value)}`);
  }
}

function clampScore(value: number): number {
  return Math.min(M9_RULE_SCORE_MAX_BP, Math.max(0, value));
}

/**
 * Need factor: 5000 when no meter or a zero-range meter applies; otherwise
 * `clamp(10000 - floor(10000 * (value - min) / (max - min)), 0, 10000)`.
 * Smaller remaining headroom scores higher ("more needed").
 */
export function needBP(meter: M9RuleMeterFactorBounds | null, value: number): number {
  assertSafeInteger(value, 'needBP value');
  if (meter === null) return M9_NEED_FACTOR_DEFAULT_BP;
  assertSafeInteger(meter.min, 'needBP meter.min');
  assertSafeInteger(meter.max, 'needBP meter.max');
  if (meter.min > meter.max) {
    throw new RangeError(`needBP meter.min ${meter.min} must not exceed max ${meter.max}`);
  }
  const range = meter.max - meter.min;
  assertSafeInteger(range, 'needBP meter range');
  if (range === 0) return M9_NEED_FACTOR_DEFAULT_BP;
  const scaled = M9_MAX_WEIGHT_BP * (value - meter.min);
  assertSafeInteger(scaled, 'needBP scaled product');
  return clampScore(M9_MAX_WEIGHT_BP - Math.floor(scaled / range));
}

/**
 * Cost factor: `A === 0 -> 10000`, else
 * `clamp(10000 - floor(10000 * A / 1000), 0, 10000)` with M9_MAX_METER_BOUND.
 */
export function costBP(totalCostAmount: number): number {
  assertSafeInteger(totalCostAmount, 'costBP total');
  if (totalCostAmount < 0) {
    throw new RangeError(`costBP total must be non-negative, got ${totalCostAmount}`);
  }
  if (totalCostAmount === 0) return M9_MAX_WEIGHT_BP;
  const scaled = M9_MAX_WEIGHT_BP * totalCostAmount;
  assertSafeInteger(scaled, 'costBP scaled product');
  return clampScore(M9_MAX_WEIGHT_BP - Math.floor(scaled / M9_MAX_METER_BOUND));
}

/**
 * Closed integer score:
 * `floor(needBP * weights.needBP / 10000) + floor(costBP * weights.costBP / 10000)`.
 */
export function scoreChoice(input: M9RuleScoreChoiceInput): number {
  const { needFactorBP, costFactorBP, weights } = input;
  assertBound(needFactorBP, 'scoreChoice needFactorBP');
  assertBound(costFactorBP, 'scoreChoice costFactorBP');
  assertBound(weights.needBP, 'scoreChoice weights.needBP');
  assertBound(weights.costBP, 'scoreChoice weights.costBP');
  if (weights.needBP + weights.costBP !== M9_MAX_WEIGHT_BP) {
    throw new RangeError(
      `scoreChoice weights must sum to ${M9_MAX_WEIGHT_BP}, got ${weights.needBP + weights.costBP}`,
    );
  }
  const needProduct = needFactorBP * weights.needBP;
  const costProduct = costFactorBP * weights.costBP;
  assertSafeInteger(needProduct, 'scoreChoice need product');
  assertSafeInteger(costProduct, 'scoreChoice cost product');
  const score = Math.floor(needProduct / M9_MAX_WEIGHT_BP)
    + Math.floor(costProduct / M9_MAX_WEIGHT_BP);
  assertSafeInteger(score, 'scoreChoice score');
  if (score < 0 || score > M9_RULE_SCORE_MAX_BP) {
    throw new RangeError(`scoreChoice score out of range: ${score}`);
  }
  return score;
}

/**
 * Highest score wins; equal top scores go to the smallest `choiceId` by
 * `compareStableIds` and set `tie: true`. Consumes no RNG and is independent
 * of input order.
 */
export function selectBestChoice(choices: readonly M9RuleScoredChoice[]): M9RuleChoiceSelection {
  if (!Array.isArray(choices) || choices.length === 0) {
    throw new RangeError('selectBestChoice requires at least one scored choice');
  }
  let topScore = -1;
  for (const choice of choices) {
    if (typeof choice?.choiceId !== 'string' || choice.choiceId.length === 0) {
      throw new RangeError('selectBestChoice choiceId must be a non-empty string');
    }
    assertBound(choice.scoreBP, 'selectBestChoice scoreBP');
    if (choice.scoreBP > topScore) topScore = choice.scoreBP;
  }
  const top = choices.filter((choice) => choice.scoreBP === topScore);
  let selected = top[0]!;
  for (const candidate of top) {
    if (compareStableIds(candidate.choiceId, selected.choiceId) < 0) selected = candidate;
  }
  return { choiceId: selected.choiceId, scoreBP: topScore, tie: top.length > 1 };
}

/**
 * Resolves the rule-level need meter (design §5.2): explicit `needMeterId`,
 * else the first declared cost meter, else the first `meter.add` effect meter,
 * else `null` (fixed needBP 5000).
 */
export function resolveNeedMeterId(
  rule: Pick<M9RuleDefinition, 'needMeterId' | 'choices'>,
): string | null {
  if (rule.needMeterId !== undefined) return rule.needMeterId;
  for (const choice of rule.choices) {
    for (const cost of choice.cost ?? []) {
      if (typeof cost.meterId === 'string' && cost.meterId.length > 0) return cost.meterId;
    }
  }
  for (const choice of rule.choices) {
    for (const effect of choice.effects) {
      if (effect.kind === 'meter.add') return effect.meterId;
    }
  }
  return null;
}
