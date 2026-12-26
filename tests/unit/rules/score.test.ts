import { readFileSync } from 'node:fs';
import path from 'node:path';

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  M9_MAX_METER_BOUND,
  M9_MAX_WEIGHT_BP,
  M9_NEED_FACTOR_DEFAULT_BP,
  M9_RULE_SCORE_MAX_BP,
  type M9RuleDefinition,
} from '../../../src/simulation/rules/types';
import {
  costBP,
  needBP,
  resolveNeedMeterId,
  scoreChoice,
  selectBestChoice,
} from '../../../src/simulation/rules/score';

const METER_A = { min: 0, max: 10, initial: 3 };
const METER_B = { min: 10, max: 20, initial: 15 };

describe('M9 needBP factor (design §5.5)', () => {
  it('returns the default 5000 when no need meter resolves', () => {
    expect(needBP(null, 0)).toBe(M9_NEED_FACTOR_DEFAULT_BP);
    expect(needBP(null, 999)).toBe(5_000);
  });

  it('returns 5000 for a zero-range meter', () => {
    expect(needBP({ min: 5, max: 5 }, 5)).toBe(5_000);
    expect(needBP({ min: 0, max: 0 }, 12)).toBe(5_000);
  });

  it('computes 10000 - floor(10000 * (v - min) / (max - min)) clamped to 0..10000', () => {
    expect(needBP(METER_A, 0)).toBe(10_000);
    expect(needBP(METER_A, 1)).toBe(9_000);
    expect(needBP(METER_A, 3)).toBe(7_000);
    expect(needBP(METER_A, 5)).toBe(5_000);
    expect(needBP(METER_A, 9)).toBe(1_000);
    expect(needBP(METER_A, 10)).toBe(0);
    expect(needBP(METER_B, 10)).toBe(10_000);
    expect(needBP(METER_B, 15)).toBe(5_000);
    expect(needBP(METER_B, 20)).toBe(0);
  });

  it('uses integer floor division and clamps out-of-range values', () => {
    expect(needBP({ min: 0, max: 3 }, 1)).toBe(10_000 - Math.floor(10_000 / 3));
    expect(needBP({ min: 0, max: 3 }, 2)).toBe(10_000 - Math.floor(20_000 / 3));
    expect(needBP(METER_A, -5)).toBe(10_000);
    expect(needBP(METER_A, 15)).toBe(0);
  });

  it('guards non-safe-integer inputs', () => {
    expect(() => needBP(METER_A, 1.5)).toThrow(RangeError);
    expect(() => needBP(METER_A, Number.MAX_SAFE_INTEGER)).toThrow(RangeError);
    expect(() => needBP({ min: 0, max: 1.5 }, 1)).toThrow(RangeError);
    expect(() => needBP({ min: 5, max: 4 }, 4)).toThrow(RangeError);
  });
});

describe('M9 costBP factor (design §5.5)', () => {
  it('returns 10000 when total cost is zero', () => {
    expect(costBP(0)).toBe(M9_MAX_WEIGHT_BP);
  });

  it('computes 10000 - floor(10000 * A / 1000) clamped to 0..10000', () => {
    expect(costBP(1)).toBe(9_990);
    expect(costBP(2)).toBe(9_980);
    expect(costBP(50)).toBe(9_500);
    expect(costBP(500)).toBe(5_000);
    expect(costBP(999)).toBe(10);
    expect(costBP(1_000)).toBe(0);
    expect(costBP(1_500)).toBe(0);
    expect(costBP(2_000)).toBe(0);
    expect(costBP(M9_MAX_METER_BOUND)).toBe(0);
  });

  it('guards non-safe-integer or negative totals', () => {
    expect(() => costBP(-1)).toThrow(RangeError);
    expect(() => costBP(1.5)).toThrow(RangeError);
    expect(() => costBP(Number.MAX_SAFE_INTEGER)).toThrow(RangeError);
  });
});

describe('M9 scoreChoice integer utility contract (design §5.5, AC-05)', () => {
  it('computes floor(need * wNeed / 10000) + floor(cost * wCost / 10000)', () => {
    expect(scoreChoice({
      needFactorBP: 7_000,
      costFactorBP: 3_000,
      weights: { needBP: 7_000, costBP: 3_000 },
    })).toBe(4_900 + 900);
    expect(scoreChoice({
      needFactorBP: 5_000,
      costFactorBP: 10_000,
      weights: { needBP: 4_000, costBP: 6_000 },
    })).toBe(2_000 + 6_000);
    expect(scoreChoice({
      needFactorBP: 0,
      costFactorBP: 0,
      weights: { needBP: 10_000, costBP: 0 },
    })).toBe(0);
    expect(scoreChoice({
      needFactorBP: 10_000,
      costFactorBP: 10_000,
      weights: { needBP: 0, costBP: 10_000 },
    })).toBe(10_000);
  });

  it('floors each term independently (no cross-term carry)', () => {
    // 1 * 5000 / 10000 = 0.5 -> 0 each, not 1.
    expect(scoreChoice({
      needFactorBP: 1,
      costFactorBP: 1,
      weights: { needBP: 5_000, costBP: 5_000 },
    })).toBe(0);
  });

  it('stays inside 0..10000 and throws on invalid inputs', () => {
    const score = scoreChoice({
      needFactorBP: 10_000,
      costFactorBP: 10_000,
      weights: { needBP: 5_000, costBP: 5_000 },
    });
    expect(score).toBeGreaterThanOrEqual(0);
    expect(score).toBeLessThanOrEqual(M9_RULE_SCORE_MAX_BP);
    expect(() => scoreChoice({
      needFactorBP: 10_001, costFactorBP: 0, weights: { needBP: 10_000, costBP: 0 },
    })).toThrow(RangeError);
    expect(() => scoreChoice({
      needFactorBP: 5_000, costFactorBP: 5_000, weights: { needBP: 9_999, costBP: 0 },
    })).toThrow(RangeError);
    expect(() => scoreChoice({
      needFactorBP: 1.5, costFactorBP: 5_000, weights: { needBP: 10_000, costBP: 0 },
    })).toThrow(RangeError);
  });
});

describe('M9 choice selection tie-break (design §5.5)', () => {
  it('selects the highest score without a tie flag', () => {
    expect(selectBestChoice([
      { choiceId: 'defer', scoreBP: 4_000 },
      { choiceId: 'act', scoreBP: 7_000 },
    ])).toEqual({ choiceId: 'act', scoreBP: 7_000, tie: false });
  });

  it('breaks ties by ascending compareStableIds(choiceId) and flags tie', () => {
    expect(selectBestChoice([
      { choiceId: 'zeta', scoreBP: 5_000 },
      { choiceId: 'act', scoreBP: 5_000 },
      { choiceId: 'mid', scoreBP: 4_000 },
    ])).toEqual({ choiceId: 'act', scoreBP: 5_000, tie: true });
    expect(selectBestChoice([
      { choiceId: 'b-choice', scoreBP: 6_000 },
      { choiceId: 'a-choice', scoreBP: 6_000 },
    ])).toEqual({ choiceId: 'a-choice', scoreBP: 6_000, tie: true });
  });

  it('is independent of input order', () => {
    const input = [
      { choiceId: 'c', scoreBP: 5_000 },
      { choiceId: 'a', scoreBP: 5_000 },
      { choiceId: 'b', scoreBP: 5_000 },
    ];
    const expected = { choiceId: 'a', scoreBP: 5_000, tie: true };
    expect(selectBestChoice(input)).toEqual(expected);
    expect(selectBestChoice([...input].reverse())).toEqual(expected);
    expect(selectBestChoice([input[1]!, input[0]!, input[2]!])).toEqual(expected);
  });

  it('rejects empty or malformed input', () => {
    expect(() => selectBestChoice([])).toThrow(RangeError);
    expect(() => selectBestChoice([{ choiceId: '', scoreBP: 1 }])).toThrow(RangeError);
    expect(() => selectBestChoice([{ choiceId: 'a', scoreBP: 10_001 }])).toThrow(RangeError);
    expect(() => selectBestChoice([{ choiceId: 'a', scoreBP: 1.5 }])).toThrow(RangeError);
  });
});

describe('M9 default need meter resolution (design §5.2)', () => {
  const base: M9RuleDefinition = {
    labelKey: 'rule.label',
    trigger: { kind: 'monthly' },
    appliesTo: 'living_characters',
    capabilities: ['read:frozen', 'write:traits', 'emit:events'],
    conditions: [],
    choices: [{ choiceId: 'act', weights: { needBP: 10_000, costBP: 0 }, effects: [] }],
    maxFiresPerWorld: 1,
  };

  it('uses the explicit needMeterId first', () => {
    expect(resolveNeedMeterId({ ...base, needMeterId: 'm9-test:meter-explicit' })).toBe('m9-test:meter-explicit');
  });

  it('falls back to the first cost meter across choices in declaration order', () => {
    expect(resolveNeedMeterId({
      ...base,
      choices: [
        { choiceId: 'a', weights: { needBP: 10_000, costBP: 0 }, effects: [] },
        {
          choiceId: 'b',
          weights: { needBP: 10_000, costBP: 0 },
          cost: [{ meterId: 'm9-test:meter-cost', amount: 1 }],
          effects: [{ kind: 'meter.add', meterId: 'm9-test:meter-effect', delta: 1 }],
        },
      ],
    })).toBe('m9-test:meter-cost');
  });

  it('falls back to the first meter.add effect when no choice has a cost', () => {
    expect(resolveNeedMeterId({
      ...base,
      choices: [
        {
          choiceId: 'a',
          weights: { needBP: 10_000, costBP: 0 },
          effects: [{ kind: 'trait.add', traitId: 'm9-test:trait-a' }],
        },
        {
          choiceId: 'b',
          weights: { needBP: 10_000, costBP: 0 },
          effects: [{ kind: 'meter.add', meterId: 'm9-test:meter-effect', delta: 1 }],
        },
      ],
    })).toBe('m9-test:meter-effect');
  });

  it('returns null when no need meter, cost or meter.add exists', () => {
    expect(resolveNeedMeterId(base)).toBeNull();
    expect(resolveNeedMeterId({
      ...base,
      choices: [{
        choiceId: 'a',
        weights: { needBP: 10_000, costBP: 0 },
        effects: [{ kind: 'trait.add', traitId: 'm9-test:trait-a' }],
      }],
    })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// M9 custom-scenario fixture weights under the frozen AC-05 scoring (M9-AC-10)
// ---------------------------------------------------------------------------

interface FixtureChoice {
  readonly choiceId: string;
  readonly weights: { readonly needBP: number; readonly costBP: number };
  readonly cost?: readonly { readonly meterId: string; readonly amount: number }[];
}

interface FixtureScoringInputs {
  readonly ruleId: string;
  readonly meter: { readonly min: number; readonly max: number; readonly initial: number };
  readonly awaken: FixtureChoice;
  readonly defer: FixtureChoice;
}

const CUSTOM_SCENARIO_FIXTURE = path.resolve(
  import.meta.dirname,
  '../../fixtures/m9-custom-scenario.package.json',
);

function loadFixtureScoringInputs(): FixtureScoringInputs {
  const doc = JSON.parse(readFileSync(CUSTOM_SCENARIO_FIXTURE, 'utf8')) as {
    readonly content: {
      readonly packs: readonly {
        readonly definitions: readonly {
          readonly id: string;
          readonly kind: string;
          readonly data: Record<string, unknown>;
        }[];
      }[];
    };
  };
  const definitions = doc.content.packs.flatMap((pack) => pack.definitions);
  const rule = definitions.find((definition) => definition.kind === 'm9_rule');
  const meter = definitions.find((definition) => definition.kind === 'm9_meter');
  if (rule === undefined || meter === undefined) {
    throw new Error('m9-custom-scenario fixture must declare one m9_rule and one m9_meter');
  }
  const ruleData = rule.data as {
    readonly choices: readonly FixtureChoice[];
  };
  const meterData = meter.data as { readonly min: number; readonly max: number; readonly initial: number };
  const awaken = ruleData.choices.find((choice) => choice.choiceId === 'awaken');
  const defer = ruleData.choices.find((choice) => choice.choiceId === 'defer');
  if (awaken === undefined || defer === undefined) {
    throw new Error('m9-custom-scenario fixture rule must offer awaken and defer choices');
  }
  return {
    ruleId: rule.id,
    meter: { min: meterData.min, max: meterData.max, initial: meterData.initial },
    awaken,
    defer,
  };
}

function fixtureScoresAt(inputs: FixtureScoringInputs, value: number): {
  readonly needFactorBP: number;
  readonly awaken: number;
  readonly defer: number;
} {
  const needFactorBP = needBP({ min: inputs.meter.min, max: inputs.meter.max }, value);
  const totalCost = (choice: FixtureChoice): number =>
    (choice.cost ?? []).reduce((sum, entry) => sum + entry.amount, 0);
  const score = (choice: FixtureChoice): number => scoreChoice({
    needFactorBP,
    costFactorBP: costBP(totalCost(choice)),
    weights: choice.weights,
  });
  return { needFactorBP, awaken: score(inputs.awaken), defer: score(inputs.defer) };
}

describe('M9 custom-scenario fixture weights under AC-05 (M9-AC-10)', () => {
  it('makes the real fixture awaken strictly beat defer at v=3 (need=7000, cost A=2/A=0)', () => {
    const inputs = loadFixtureScoringInputs();
    const scores = fixtureScoresAt(inputs, 3);
    expect(scores.needFactorBP).toBe(7_000);
    expect(scores.awaken).toBeGreaterThan(scores.defer);
  });

  it('makes the real fixture awaken strictly beat defer for every generated v in 2..10', () => {
    const inputs = loadFixtureScoringInputs();
    fc.assert(fc.property(fc.integer({ min: 2, max: 10 }), (value) => {
      const scores = fixtureScoresAt(inputs, value);
      expect(scores.awaken, `v=${value}: awaken ${scores.awaken} vs defer ${scores.defer}`)
        .toBeGreaterThan(scores.defer);
    }));
  });
});

// ---------------------------------------------------------------------------
// Independent AC-05 score oracle (BigInt arithmetic; never reuses the tested
// integer formula). Weights sum to 10000; need/cost inputs lie in 0..10000.
// ---------------------------------------------------------------------------

function ac05Oracle(
  needFactorBP: number,
  costFactorBP: number,
  weights: { readonly needBP: number; readonly costBP: number },
): number {
  const needTerm = (BigInt(needFactorBP) * BigInt(weights.needBP)) / 10_000n;
  const costTerm = (BigInt(costFactorBP) * BigInt(weights.costBP)) / 10_000n;
  return Number(needTerm + costTerm);
}

describe('M9 AC-05 score oracle (independent formula, fast-check)', () => {
  const weightPairs = fc.integer({ min: 0, max: M9_MAX_WEIGHT_BP })
    .map((needBP) => ({ needBP, costBP: M9_MAX_WEIGHT_BP - needBP }));

  it('returns a stable safe integer in range that matches the independent oracle', () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: M9_MAX_WEIGHT_BP }),
      fc.integer({ min: 0, max: M9_MAX_WEIGHT_BP }),
      weightPairs,
      (needFactorBP, costFactorBP, weights) => {
        const first = scoreChoice({ needFactorBP, costFactorBP, weights });
        const second = scoreChoice({ needFactorBP, costFactorBP, weights });
        expect(second).toBe(first);
        expect(Number.isSafeInteger(first)).toBe(true);
        expect(first).toBeGreaterThanOrEqual(0);
        expect(first).toBeLessThanOrEqual(M9_RULE_SCORE_MAX_BP);
        expect(first).toBe(ac05Oracle(needFactorBP, costFactorBP, weights));
      },
    ));
  });
});
