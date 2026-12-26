import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { compareStableIds } from '../../../src/simulation/core/ids';
import {
  M9_MAX_METER_BOUND,
  M9_MAX_WEIGHT_BP,
  M9_NEED_FACTOR_DEFAULT_BP,
  M9_RULE_SCORE_MAX_BP,
} from '../../../src/simulation/rules/types';
import {
  costBP,
  needBP,
  scoreChoice,
  selectBestChoice,
} from '../../../src/simulation/rules/score';

const meterArb = fc.record({
  min: fc.integer({ min: 0, max: M9_MAX_METER_BOUND }),
  max: fc.integer({ min: 0, max: M9_MAX_METER_BOUND }),
}).chain(({ min, max }) => fc.record({
  min: fc.constant(min),
  max: fc.constant(Math.max(min, max)),
  initial: fc.integer({ min, max: Math.max(min, max) }),
}));

const weightsArb = fc.integer({ min: 0, max: M9_MAX_WEIGHT_BP }).map((needBP) => ({
  needBP,
  costBP: M9_MAX_WEIGHT_BP - needBP,
}));

const choiceIdArb = fc.stringMatching(/^[a-z][a-z0-9-]{0,15}$/);

describe('M9 score properties (design §5.5, AC-05)', () => {
  it('needBP always lies in 0..10000 and is a safe integer for in-bound meter values', () => {
    fc.assert(fc.property(
      meterArb.chain((meter) => fc.tuple(fc.constant(meter), fc.integer({ min: meter.min, max: meter.max }))),
      ([meter, value]) => {
        const result = needBP(meter, value);
        expect(Number.isSafeInteger(result)).toBe(true);
        expect(result).toBeGreaterThanOrEqual(0);
        expect(result).toBeLessThanOrEqual(M9_RULE_SCORE_MAX_BP);
        if (meter.max === meter.min) expect(result).toBe(M9_NEED_FACTOR_DEFAULT_BP);
        else if (value === meter.min) expect(result).toBe(M9_RULE_SCORE_MAX_BP);
        else if (value === meter.max) expect(result).toBe(0);
      },
    ));
  });

  it('needBP is monotonically non-increasing with the meter value', () => {
    fc.assert(fc.property(
      meterArb.chain((meter) => fc.tuple(
        fc.constant(meter),
        fc.integer({ min: meter.min, max: meter.max }),
        fc.integer({ min: 0, max: M9_MAX_METER_BOUND }),
      )),
      ([meter, value, delta]) => {
        const low = Math.min(meter.max, value);
        const high = Math.min(meter.max, value + delta);
        expect(needBP(meter, low)).toBeGreaterThanOrEqual(needBP(meter, high));
      },
    ));
  });

  it('costBP always lies in 0..10000 and is 10000 exactly for zero cost', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 4_000 }), (total) => {
      const result = costBP(total);
      expect(Number.isSafeInteger(result)).toBe(true);
      expect(result).toBeGreaterThanOrEqual(0);
      expect(result).toBeLessThanOrEqual(M9_RULE_SCORE_MAX_BP);
      if (total === 0) expect(result).toBe(M9_RULE_SCORE_MAX_BP);
      else if (total >= M9_MAX_METER_BOUND) expect(result).toBe(0);
      else expect(result).toBe(M9_MAX_WEIGHT_BP - 10 * total);
    }));
  });

  it('scoreChoice stays inside 0..10000, matches the closed formula and is a safe integer', () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: M9_RULE_SCORE_MAX_BP }),
      fc.integer({ min: 0, max: M9_RULE_SCORE_MAX_BP }),
      weightsArb,
      (needFactorBP, costFactorBP, weights) => {
        const score = scoreChoice({ needFactorBP, costFactorBP, weights });
        expect(Number.isSafeInteger(score)).toBe(true);
        expect(score).toBeGreaterThanOrEqual(0);
        expect(score).toBeLessThanOrEqual(M9_RULE_SCORE_MAX_BP);
        expect(score).toBe(
          Math.floor((needFactorBP * weights.needBP) / M9_MAX_WEIGHT_BP)
          + Math.floor((costFactorBP * weights.costBP) / M9_MAX_WEIGHT_BP),
        );
      },
    ));
  });

  it('scoreChoice is deterministic and independent of call order (no RNG / hidden state)', () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: M9_RULE_SCORE_MAX_BP }),
      fc.integer({ min: 0, max: M9_RULE_SCORE_MAX_BP }),
      weightsArb,
      (needFactorBP, costFactorBP, weights) => {
        const first = scoreChoice({ needFactorBP, costFactorBP, weights });
        const second = scoreChoice({ needFactorBP, costFactorBP, weights });
        expect(second).toBe(first);
      },
    ));
  });

  it('selectBestChoice always picks the max score, ties by min choiceId and flags tie', () => {
    fc.assert(fc.property(
      fc.array(fc.record({ choiceId: choiceIdArb, scoreBP: fc.integer({ min: 0, max: M9_RULE_SCORE_MAX_BP }) }), { minLength: 1, maxLength: 4 }),
      (raw) => {
        // Deduplicate choice ids to mirror validated choices.
        const seen = new Set<string>();
        const choices = raw.filter((choice) => {
          if (seen.has(choice.choiceId)) return false;
          seen.add(choice.choiceId);
          return true;
        });
        const max = Math.max(...choices.map((choice) => choice.scoreBP));
        const winners = choices.filter((choice) => choice.scoreBP === max);
        const expectedId = [...winners].map((choice) => choice.choiceId).sort(compareStableIds)[0]!;
        const selection = selectBestChoice(choices);
        expect(selection).toEqual({
          choiceId: expectedId,
          scoreBP: max,
          tie: winners.length > 1,
        });
        expect(selectBestChoice([...choices].reverse())).toEqual(selection);
      },
    ));
  });

  it('scoreChoice is a bounded weighted average of the two factors', () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: M9_RULE_SCORE_MAX_BP }),
      fc.integer({ min: 0, max: M9_RULE_SCORE_MAX_BP }),
      weightsArb,
      (needFactorBP, costFactorBP, weights) => {
        const score = scoreChoice({ needFactorBP, costFactorBP, weights });
        const high = Math.max(needFactorBP, costFactorBP);
        const low = Math.min(needFactorBP, costFactorBP);
        expect(score).toBeLessThanOrEqual(high);
        expect(score).toBeGreaterThanOrEqual(low - 1);
      },
    ));
  });
});
