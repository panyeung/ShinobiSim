import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import type { M9RulesState } from '../../../src/simulation/core/m9Types';
import { compareStableIds } from '../../../src/simulation/core/ids';
import {
  applyRuleChoiceEffects,
  effectiveMeterValue,
  type M9RuleMeterDefinition,
} from '../../../src/simulation/rules/effects';
import type { M9Cost, M9Effect } from '../../../src/simulation/rules/types';

const METER_A: M9RuleMeterDefinition = { meterId: 'm9-test:meter-a', min: 0, max: 10, initial: 3 };
const METER_B: M9RuleMeterDefinition = { meterId: 'm9-test:meter-b', min: 2, max: 50, initial: 20 };
const METERS: ReadonlyMap<string, M9RuleMeterDefinition> = new Map([
  [METER_A.meterId, METER_A],
  [METER_B.meterId, METER_B],
]);
const CHAR = 'character_0001';

const TRAIT_IDS = Array.from({ length: 10 }, (_, index) => `m9-test:trait-${index + 1}`);
const traitIdArb = fc.constantFrom(...TRAIT_IDS);
const meterIdArb = fc.constantFrom(METER_A.meterId, METER_B.meterId);
const deltaArb = fc.integer({ min: -1_000, max: 1_000 });
const effectArb: fc.Arbitrary<M9Effect> = fc.oneof(
  traitIdArb.map((traitId): M9Effect => ({ kind: 'trait.add', traitId })),
  traitIdArb.map((traitId): M9Effect => ({ kind: 'trait.remove', traitId })),
  fc.tuple(meterIdArb, deltaArb).map(([meterId, delta]): M9Effect => ({ kind: 'meter.add', meterId, delta })),
);
const costArb: fc.Arbitrary<M9Cost[]> = fc.array(
  fc.tuple(meterIdArb, fc.integer({ min: 1, max: 1_000 }))
    .map(([meterId, amount]): M9Cost => ({ meterId, amount })),
  { minLength: 0, maxLength: 2 },
).map((costs) => {
  const seen = new Set<string>();
  return costs.filter((cost) => {
    if (seen.has(cost.meterId)) return false;
    seen.add(cost.meterId);
    return true;
  });
});

const initialRulesArb: fc.Arbitrary<M9RulesState> = fc.record({
  traits: fc.uniqueArray(traitIdArb, { maxLength: 8 }),
  meters: fc.dictionary(meterIdArb, fc.integer({ min: 0, max: 1_000 }), { maxKeys: 2 }),
}).map(({ traits, meters }) => {
  const deduped = [...traits].sort(compareStableIds);
  const clamped: Record<string, number> = {};
  for (const [meterId, value] of Object.entries(meters)) {
    const def = METERS.get(meterId)!;
    clamped[meterId] = Math.max(def.min, Math.min(def.max, value));
  }
  const rules: M9RulesState = {
    traitIdsByCharacterId: deduped.length === 0 ? {} : { [CHAR]: deduped },
    metersByCharacterId: Object.keys(clamped).length === 0 ? {} : { [CHAR]: clamped },
    ruleFireCounts: {},
  };
  return rules;
});

describe('M9 effect properties (design §5.4, I-31, I-32)', () => {
  it('either rejects atomically with RULE_STATE_LIMIT or keeps bounded sorted unique state', () => {
    fc.assert(fc.property(
      initialRulesArb,
      costArb,
      fc.array(effectArb, { minLength: 0, maxLength: 4 }),
      (initial, cost, effects) => {
        const rules = structuredClone(initial);
        const before = structuredClone(initial);
        const result = applyRuleChoiceEffects({ rules, meters: METERS, characterId: CHAR, cost, effects });
        if (!result.ok) {
          expect(result.code).toBe('RULE_STATE_LIMIT');
          expect(rules).toEqual(before);
          return;
        }
        // Trait bounds / canonical order (I-31).
        const traits = rules.traitIdsByCharacterId[CHAR];
        if (traits !== undefined) {
          expect(traits.length).toBeGreaterThanOrEqual(1);
          expect(traits.length).toBeLessThanOrEqual(8);
          expect(new Set(traits).size).toBe(traits.length);
          expect([...traits].sort(compareStableIds)).toEqual(traits);
        }
        // Meter bounds / count limits (I-31).
        const meters = rules.metersByCharacterId[CHAR];
        if (meters !== undefined) {
          const ids = Object.keys(meters);
          expect(ids.length).toBeLessThanOrEqual(8);
          for (const id of ids) {
            const def = METERS.get(id);
            if (def === undefined) continue;
            const value = meters[id]!;
            expect(Number.isInteger(value)).toBe(true);
            expect(value).toBeGreaterThanOrEqual(def.min);
            expect(value).toBeLessThanOrEqual(def.max);
          }
        }
        // Outcomes: sorted unique, meter changes aggregated and only non-empty.
        const added = result.outcomes.traitsAdded;
        const removed = result.outcomes.traitsRemoved;
        expect(new Set(added).size).toBe(added.length);
        expect(new Set(removed).size).toBe(removed.length);
        expect([...added].sort(compareStableIds)).toEqual([...added]);
        expect([...removed].sort(compareStableIds)).toEqual([...removed]);
        const changes = result.outcomes.meterChanges;
        expect(changes.every((entry, index) => index === 0
          || compareStableIds(changes[index - 1]!.meterId, entry.meterId) < 0)).toBe(true);
        for (const change of changes) {
          expect(change.before).not.toBe(change.after);
          const def = METERS.get(change.meterId);
          if (def !== undefined) {
            expect(change.before).toBeGreaterThanOrEqual(def.min);
            expect(change.before).toBeLessThanOrEqual(def.max);
            expect(change.after).toBeGreaterThanOrEqual(def.min);
            expect(change.after).toBeLessThanOrEqual(def.max);
          }
        }
      },
    ));
  });

  it('generates both accepted and RULE_STATE_LIMIT outcomes (non-vacuous generator)', () => {
    const permutationArb = fc.array(fc.integer({ min: 0, max: 1_000_000 }), { minLength: 10, maxLength: 10 })
      .map((keys) => TRAIT_IDS
        .map((id, index) => ({ id, key: keys[index]! }))
        .sort((left, right) => left.key - right.key || compareStableIds(left.id, right.id))
        .map((entry) => entry.id));
    fc.assert(fc.property(permutationArb, (shuffled) => {
      const atLimit: M9RulesState = {
        traitIdsByCharacterId: { [CHAR]: [...shuffled.slice(0, 8)].sort(compareStableIds) },
        metersByCharacterId: {},
        ruleFireCounts: {},
      };
      const rejected = applyRuleChoiceEffects({
        rules: atLimit,
        meters: METERS,
        characterId: CHAR,
        cost: [],
        effects: [{ kind: 'trait.add', traitId: shuffled[8]! }],
      });
      expect(rejected.ok).toBe(false);
      if (!rejected.ok) expect(rejected.code).toBe('RULE_STATE_LIMIT');

      const underLimit: M9RulesState = {
        traitIdsByCharacterId: { [CHAR]: [...shuffled.slice(0, 7)].sort(compareStableIds) },
        metersByCharacterId: {},
        ruleFireCounts: {},
      };
      const accepted = applyRuleChoiceEffects({
        rules: underLimit,
        meters: METERS,
        characterId: CHAR,
        cost: [],
        effects: [{ kind: 'trait.add', traitId: shuffled[7]! }],
      });
      expect(accepted.ok).toBe(true);
      if (accepted.ok) expect(accepted.outcomes.traitsAdded).toEqual([shuffled[7]!]);
    }));
  });

  it('clamps the final meter to the definition bounds and matches the summed delta chain', () => {
    fc.assert(fc.property(
      meterIdArb,
      fc.integer({ min: 0, max: 50 }),
      costArb,
      fc.array(effectArb, { minLength: 0, maxLength: 4 }),
      (targetMeter, stored, cost, effects) => {
        const def = METERS.get(targetMeter)!;
        const clampedStored = Math.max(def.min, Math.min(def.max, stored));
        const initial: M9RulesState = {
          traitIdsByCharacterId: {},
          metersByCharacterId: { [CHAR]: { [targetMeter]: clampedStored } },
          ruleFireCounts: {},
        };
        const beforeValue = effectiveMeterValue(initial, CHAR, def);
        const rules = structuredClone(initial);
        const result = applyRuleChoiceEffects({ rules, meters: METERS, characterId: CHAR, cost, effects });
        if (!result.ok) return;
        const deltas = [
          ...cost.filter((entry) => entry.meterId === targetMeter).map((entry) => -entry.amount),
          ...effects.filter((effect): effect is Extract<M9Effect, { kind: 'meter.add' }> =>
            effect.kind === 'meter.add' && effect.meterId === targetMeter).map((effect) => effect.delta),
        ];
        let expected = beforeValue;
        for (const delta of deltas) {
          expected = Math.max(def.min, Math.min(def.max, expected + delta));
        }
        expect(effectiveMeterValue(rules, CHAR, def)).toBe(expected);
      },
    ));
  });
});
