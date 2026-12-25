import { compareStableIds } from '../core/ids';
import type { M9MonthFailureCode, M9RulesState } from '../core/m9Types';
import {
  M9_MAX_METERS_PER_CHARACTER,
  M9_MAX_TRAITS_PER_CHARACTER,
  m9MeterDefinitionSchema,
  type M9Cost,
  type M9Effect,
} from './types';

// ---------------------------------------------------------------------------
// M9 rule effect application (design §4.1, §5.4, I-31, I-32)
//
// Pure module: no engine, persistence, worker, app or RNG imports. Effects
// write only the `rules` slice (trait sets, lazy meters) and return captured
// outcomes; costs are applied before effects in declaration order. A call is
// atomic: on RULE_STATE_LIMIT the slice is left untouched.
// ---------------------------------------------------------------------------

/** Closed `RULE_*` failure codes the rule stage may return (design §8.4). */
export type M9RuleLimitCode = Extract<M9MonthFailureCode, `RULE_${string}`>;

export interface M9RuleMapProjection {
  readonly provinceIds: readonly string[];
  readonly settlements: readonly { readonly settlementId: string; readonly provinceId: string }[];
}

/** Smallest read-only surface rules need from pinned content. */
export interface M9RuleContentDefinitionView {
  readonly id: string;
  readonly kind: string;
  readonly data: unknown;
}

export interface M9RuleContentRegistryView {
  definitions(): readonly M9RuleContentDefinitionView[];
  m3Map?(): M9RuleMapProjection;
}

export interface M9RuleMeterDefinition {
  readonly meterId: string;
  readonly min: number;
  readonly max: number;
  readonly initial: number;
}

export interface M9RuleOutcomes {
  readonly traitsAdded: readonly string[];
  readonly traitsRemoved: readonly string[];
  readonly meterChanges: readonly {
    readonly meterId: string;
    readonly before: number;
    readonly after: number;
  }[];
}

interface M9RuleRejection {
  readonly ok: false;
  readonly code: M9RuleLimitCode;
  readonly message: string;
}

export type M9RuleEffectsResult =
  | { readonly ok: true; readonly outcomes: M9RuleOutcomes }
  | M9RuleRejection;

export interface M9RuleEffectsInput {
  readonly rules: M9RulesState;
  readonly meters: ReadonlyMap<string, M9RuleMeterDefinition>;
  readonly characterId: string;
  readonly cost: readonly M9Cost[];
  readonly effects: readonly M9Effect[];
}

function ownValue<T>(record: Readonly<Record<string, T>> | undefined, key: string): T | undefined {
  if (record === undefined || !Object.hasOwn(record, key)) return undefined;
  return record[key];
}

function stateLimit(detail: string): M9RuleRejection {
  return { ok: false, code: 'RULE_STATE_LIMIT', message: `[RULE_STATE_LIMIT] ${detail}` };
}

/**
 * Projects the `m9_meter` definitions of a pinned content registry. Invalid
 * definitions throw (a pinned registry is schema-validated; a malformed one
 * must not silently evaluate rules).
 */
export function readM9RuleMeterDefinitions(
  registry: M9RuleContentRegistryView,
): ReadonlyMap<string, M9RuleMeterDefinition> {
  const meters = new Map<string, M9RuleMeterDefinition>();
  for (const definition of registry.definitions()) {
    if (definition.kind !== 'm9_meter') continue;
    const parsed = m9MeterDefinitionSchema.safeParse(definition.data);
    if (!parsed.success) {
      const first = parsed.error.issues[0]?.message ?? 'invalid m9_meter data';
      throw new Error(`Invalid m9_meter definition ${definition.id}: ${first}`);
    }
    meters.set(definition.id, {
      meterId: definition.id,
      min: parsed.data.min,
      max: parsed.data.max,
      initial: parsed.data.initial,
    });
  }
  return meters;
}

/** Lazy meter read: stored value when present, else the definition initial. */
export function effectiveMeterValue(
  rules: M9RulesState,
  characterId: string,
  meter: M9RuleMeterDefinition,
): number {
  const characterMeters = ownValue(rules.metersByCharacterId, characterId);
  const stored = ownValue(characterMeters, meter.meterId);
  return stored ?? meter.initial;
}

/**
 * Applies a choice's costs and effects to `input.rules` in declaration order
 * (costs first), returning captured, sorted outcomes. `trait.add` is
 * idempotent; `trait.remove` no-ops when absent and removes the character key
 * when the last trait is removed (I-31 requires 1..8 entries per key);
 * `meter.add` reads `stored ?? initial` and clamps to the definition bounds.
 * Exceeding 8 traits or 8 distinct meters rejects the whole call with
 * `RULE_STATE_LIMIT` and leaves `input.rules` untouched.
 */
export function applyRuleChoiceEffects(input: M9RuleEffectsInput): M9RuleEffectsResult {
  const { rules, meters, characterId, cost, effects } = input;
  const storedTraits = ownValue(rules.traitIdsByCharacterId, characterId);
  const traits = storedTraits === undefined ? [] : [...storedTraits];
  const storedMeters = ownValue(rules.metersByCharacterId, characterId);
  const workingMeters: Record<string, number> = storedMeters === undefined ? {} : { ...storedMeters };
  const traitsAdded = new Set<string>();
  const traitsRemoved = new Set<string>();
  const meterTrace = new Map<string, { before: number; after: number }>();
  let traitsTouched = false;
  let metersTouched = false;

  const applyMeterDelta = (meterId: string, delta: number): M9RuleRejection | null => {
    const definition = meters.get(meterId);
    if (definition === undefined) return null;
    if (!Number.isSafeInteger(delta)) {
      throw new RangeError(`Rule meter delta must be a safe integer, got ${String(delta)}`);
    }
    const hasStored = Object.hasOwn(workingMeters, meterId);
    if (!hasStored && Object.keys(workingMeters).length >= M9_MAX_METERS_PER_CHARACTER) {
      return stateLimit(
        `Character ${characterId} cannot hold more than ${M9_MAX_METERS_PER_CHARACTER} meters`,
      );
    }
    const before = hasStored ? workingMeters[meterId]! : definition.initial;
    if (!Number.isSafeInteger(before)) {
      throw new RangeError(`Stored meter ${meterId} is not a safe integer for ${characterId}`);
    }
    const raw = before + delta;
    if (!Number.isSafeInteger(raw)) {
      throw new RangeError(`Rule meter delta overflows safety for ${meterId}`);
    }
    const after = Math.min(definition.max, Math.max(definition.min, raw));
    workingMeters[meterId] = after;
    metersTouched = true;
    const trace = meterTrace.get(meterId);
    if (trace === undefined) meterTrace.set(meterId, { before, after });
    else trace.after = after;
    return null;
  };

  // Costs are applied first, in declaration order, with meter.add semantics.
  for (const entry of cost) {
    const failure = applyMeterDelta(entry.meterId, -entry.amount);
    if (failure !== null) return failure;
  }

  // Then effects, in declaration order.
  for (const effect of effects) {
    if (effect.kind === 'trait.add') {
      if (traits.includes(effect.traitId)) continue;
      if (traits.length >= M9_MAX_TRAITS_PER_CHARACTER) {
        return stateLimit(
          `Character ${characterId} cannot hold more than ${M9_MAX_TRAITS_PER_CHARACTER} traits`,
        );
      }
      traits.push(effect.traitId);
      traits.sort(compareStableIds);
      traitsAdded.add(effect.traitId);
      traitsTouched = true;
    } else if (effect.kind === 'trait.remove') {
      const index = traits.indexOf(effect.traitId);
      if (index === -1) continue;
      traits.splice(index, 1);
      traitsRemoved.add(effect.traitId);
      traitsTouched = true;
    } else if (effect.kind === 'meter.add') {
      const failure = applyMeterDelta(effect.meterId, effect.delta);
      if (failure !== null) return failure;
    } else {
      const unknown: never = effect;
      throw new RangeError(`Unknown M9 rule effect kind: ${String(unknown)}`);
    }
  }

  if (traitsTouched) {
    if (traits.length === 0) {
      delete rules.traitIdsByCharacterId[characterId];
    } else {
      rules.traitIdsByCharacterId[characterId] = traits;
    }
  }
  if (metersTouched) {
    rules.metersByCharacterId[characterId] = workingMeters;
  }

  const meterChanges = [...meterTrace.entries()]
    .filter(([, change]) => change.before !== change.after)
    .map(([meterId, change]) => ({ meterId, before: change.before, after: change.after }))
    .sort((left, right) => compareStableIds(left.meterId, right.meterId));

  return {
    ok: true,
    outcomes: {
      traitsAdded: [...traitsAdded].sort(compareStableIds),
      traitsRemoved: [...traitsRemoved].sort(compareStableIds),
      meterChanges,
    },
  };
}
