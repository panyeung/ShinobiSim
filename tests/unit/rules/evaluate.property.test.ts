import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { compareStableIds } from '../../../src/simulation/core/ids';
import {
  M9_MAX_WEIGHT_BP,
  type M9RuleComparisonOp,
} from '../../../src/simulation/rules/types';
import {
  costBP,
  needBP,
  scoreChoice,
  selectBestChoice,
} from '../../../src/simulation/rules/score';
import {
  effectiveMeterValue,
  type M9RuleMeterDefinition,
} from '../../../src/simulation/rules/effects';
import {
  createRuleStepCounter,
  evaluateRule,
  evaluateRulePredicate,
  selectEligibleCharacters,
  type M9RuleCharacterView,
  type M9RuleEvaluationContext,
  type M9RuleStateProjection,
} from '../../../src/simulation/rules/evaluate';
import type { M9RuleRecord } from '../../../src/simulation/rules/validate';
import type {
  M9Cost,
  M9Effect,
  M9Predicate,
  M9RuleChoice,
} from '../../../src/simulation/rules/types';

const METER_A: M9RuleMeterDefinition = { meterId: 'm9-test:meter-a', min: 0, max: 10, initial: 3 };
const METERS: ReadonlyMap<string, M9RuleMeterDefinition> = new Map([[METER_A.meterId, METER_A]]);
const CHAR_IDS = ['character_0001', 'character_0002', 'character_0003'] as const;
const TRAITS = ['m9-test:trait-a', 'm9-test:trait-b', 'm9-test:trait-c'] as const;
const OPS: readonly M9RuleComparisonOp[] = ['gte', 'lte', 'gt', 'lt', 'eq', 'neq'];

const opArb = fc.constantFrom(...OPS);
const traitArb = fc.constantFrom(...TRAITS);
const predicateArb: fc.Arbitrary<M9Predicate> = fc.oneof(
  fc.constant<M9Predicate>({ kind: 'character.living' }),
  fc.constant<M9Predicate>({ kind: 'character.controlled' }),
  fc.tuple(opArb, fc.integer({ min: -10, max: 100 })).map(([op, value]): M9Predicate => ({ kind: 'character.ageMonths', op, value })),
  traitArb.map((traitId): M9Predicate => ({ kind: 'character.hasTrait', traitId })),
  fc.constant<M9Predicate>({ kind: 'character.hasBloodline', bloodlineId: 'shinobi-m5:bloodline-1' }),
  fc.constantFrom('shinobi-m6:knowledge-01', 'shinobi-m6:knowledge-02')
    .map((knowledgeId): M9Predicate => ({ kind: 'character.carriesKnowledge', knowledgeId })),
  fc.constantFrom<'shinobi-m7:artifact-founder-seal' | undefined>('shinobi-m7:artifact-founder-seal', undefined)
    .map((artifactId): M9Predicate => (artifactId === undefined
      ? { kind: 'character.holdsArtifact' }
      : { kind: 'character.holdsArtifact', artifactId })),
  fc.constantFrom<'shinobi-m3:office-authority-s1' | undefined>('shinobi-m3:office-authority-s1', undefined)
    .map((officeId): M9Predicate => (officeId === undefined
      ? { kind: 'character.holdsOffice' }
      : { kind: 'character.holdsOffice', officeId })),
  fc.tuple(fc.constantFrom('ninjutsu', 'taijutsu'), opArb, fc.integer({ min: 0, max: 300 }))
    .map(([skillId, op, value]): M9Predicate => ({ kind: 'character.skillXp', skillId, op, value })),
  fc.tuple(opArb, fc.integer({ min: 0, max: 12 }))
    .map(([op, value]): M9Predicate => ({ kind: 'character.meter', meterId: METER_A.meterId, op, value })),
  fc.constant<M9Predicate>({ kind: 'character.hasAwakened' }),
  fc.constantFrom('shinobi-m1:location-hidden-leaf', 'shinobi-m3:province-p4')
    .map((provinceId): M9Predicate => ({ kind: 'character.inProvince', provinceId })),
  fc.tuple(opArb, fc.integer({ min: 0, max: 30 }))
    .map(([op, value]): M9Predicate => ({ kind: 'world.monthIndex', op, value })),
  fc.tuple(traitArb, opArb, fc.integer({ min: 0, max: 4 }))
    .map(([traitId, op, value]): M9Predicate => ({ kind: 'world.traitCount', traitId, op, value })),
  fc.tuple(opArb, fc.integer({ min: 0, max: 5 }))
    .map(([op, value]): M9Predicate => ({ kind: 'rule.fires', op, value })),
);

const characterArb: fc.Arbitrary<M9RuleCharacterView> = fc.record({
  characterId: fc.constantFrom(...CHAR_IDS),
  status: fc.constantFrom<'living' | 'deceased'>('living', 'living', 'deceased'),
  ageMonths: fc.integer({ min: 0, max: 200 }),
  bloodlineId: fc.constantFrom<string | null>('shinobi-m5:bloodline-1', 'shinobi-m5:bloodline-2', null),
  locationId: fc.constantFrom('shinobi-m1:location-hidden-leaf', 'shinobi-m3:province-p4'),
  skills: fc.constantFrom<Readonly<Record<string, { readonly xp: number }>>>(
    { ninjutsu: { xp: 0 }, taijutsu: { xp: 120 } },
    { ninjutsu: { xp: 240 } },
    {},
  ),
});

const stateArb: fc.Arbitrary<M9RuleStateProjection> = fc.record({
  monthIndex: fc.integer({ min: 0, max: 30 }),
  characters: fc.array(characterArb, { minLength: 1, maxLength: 3 }),
  controlledCharacterId: fc.constantFrom<string | null>(...CHAR_IDS, null),
  memberships: fc.array(
    fc.record({
      officeId: fc.constantFrom('shinobi-m3:office-authority-s1', 'shinobi-m3:office-authority-s2'),
      characterId: fc.constantFrom(...CHAR_IDS),
      status: fc.constantFrom<'active' | 'inactive'>('active', 'inactive'),
    }),
    { maxLength: 2 },
  ),
  knowledge: fc.array(
    fc.record({
      knowledgeId: fc.constantFrom('shinobi-m6:knowledge-01', 'shinobi-m6:knowledge-02'),
      status: fc.constantFrom<'known' | 'unknown' | 'lost'>('known', 'unknown', 'lost'),
      carrierIds: fc.array(fc.constantFrom(...CHAR_IDS), { maxLength: 2 }),
    }),
    { maxLength: 2 },
  ),
  artifacts: fc.array(
    fc.record({
      artifactId: fc.constant('artifact_aaaaaaaaaaaa'),
      blueprintId: fc.constant('shinobi-m7:artifact-founder-seal'),
      status: fc.constantFrom<'intact' | 'destroyed'>('intact', 'destroyed'),
      holder: fc.record({
        kind: fc.constantFrom('character', 'settlement'),
        id: fc.constantFrom<string | null>(...CHAR_IDS, null),
      }),
    }),
    { maxLength: 2 },
  ),
  awakened: fc.array(
    fc.record({
      characterId: fc.constantFrom(...CHAR_IDS),
      status: fc.constantFrom<'active' | 'ended'>('active', 'ended'),
    }),
    { maxLength: 2 },
  ),
}).chain((base) => fc.record({
  traits: fc.dictionary(fc.constantFrom(...CHAR_IDS), fc.array(traitArb, { maxLength: 3 }), { maxKeys: 3 }),
  meters: fc.dictionary(fc.constantFrom(...CHAR_IDS), fc.dictionary(fc.constant(METER_A.meterId), fc.integer({ min: 0, max: 10 }), { maxKeys: 1 }), { maxKeys: 3 }),
  fires: fc.integer({ min: 0, max: 5 }),
}).map(({ traits, meters, fires }): M9RuleStateProjection => ({
  ...base,
  rules: {
    traitIdsByCharacterId: Object.fromEntries(Object.entries(traits).map(([id, list]) => [id, [...new Set(list)].sort(compareStableIds)])),
    metersByCharacterId: meters,
    ruleFireCounts: { 'm9-test:rule-a': fires },
  },
})));

function buildContext(projection: M9RuleStateProjection): M9RuleEvaluationContext {
  return {
    state: projection,
    meters: METERS,
    ruleId: 'm9-test:rule-a',
    resolveProvinceId: (locationId) => locationId,
  };
}

describe('M9 predicate and selection properties (design §5.3–§5.5)', () => {
  it('negate always flips the base predicate result for all 15 kinds', () => {
    fc.assert(fc.property(
      predicateArb,
      stateArb,
      characterArb,
      (predicate, projection, char) => {
        const ctx = buildContext(projection);
        const base = evaluateRulePredicate(predicate, char, ctx);
        expect(typeof base).toBe('boolean');
        const negated = evaluateRulePredicate({ ...predicate, negate: true } as M9Predicate, char, ctx);
        expect(negated).toBe(!base);
      },
    ));
  });

  it('comparison predicates match the reference comparison operators', () => {
    const oracle = (actual: number, op: M9RuleComparisonOp, expected: number): boolean => {
      if (op === 'gte') return actual >= expected;
      if (op === 'lte') return actual <= expected;
      if (op === 'gt') return actual > expected;
      if (op === 'lt') return actual < expected;
      if (op === 'eq') return actual === expected;
      return actual !== expected;
    };
    const char: M9RuleCharacterView = {
      characterId: 'character_0001',
      status: 'living',
      ageMonths: 10,
      bloodlineId: null,
      locationId: 'shinobi-m1:location-hidden-leaf',
      skills: {},
    };
    fc.assert(fc.property(
      fc.integer({ min: 0, max: 50 }),
      fc.integer({ min: -1_000_000, max: 1_000_000 }),
      opArb,
      (actual, expected, op) => {
        const ctx = buildContext({
          monthIndex: 0,
          controlledCharacterId: null,
          characters: [char],
          memberships: [],
          knowledge: [],
          artifacts: [],
          awakened: [],
          rules: { traitIdsByCharacterId: {}, metersByCharacterId: {}, ruleFireCounts: { 'm9-test:rule-a': actual } },
        });
        expect(evaluateRulePredicate({ kind: 'rule.fires', op, value: expected }, char, ctx))
          .toBe(oracle(actual, op, expected));
      },
    ));
  });

  it('selectEligibleCharacters is order-independent, living-only and controlled-aware', () => {
    fc.assert(fc.property(
      fc.uniqueArray(characterArb, { minLength: 1, maxLength: 4, selector: (entry) => entry.characterId }),
      fc.constantFrom<string | null>(...CHAR_IDS, null),
      fc.constantFrom<'living_characters' | 'controlled_character'>('living_characters', 'controlled_character'),
      fc.boolean(),
      (chars, controlledId, appliesTo, reversed) => {
        const ordered = reversed ? [...chars].reverse() : chars;
        const state: M9RuleStateProjection = {
          monthIndex: 0,
          controlledCharacterId: controlledId,
          characters: ordered,
          memberships: [],
          knowledge: [],
          artifacts: [],
          awakened: [],
          rules: { traitIdsByCharacterId: {}, metersByCharacterId: {}, ruleFireCounts: {} },
        };
        const selected = selectEligibleCharacters({ appliesTo }, state);
        const ids = selected.map((entry) => entry.characterId);
        expect([...ids].sort(compareStableIds)).toEqual(ids);
        expect(new Set(ids).size).toBe(ids.length);
        expect(selected.every((entry) => entry.status === 'living')).toBe(true);
        if (appliesTo === 'controlled_character') {
          const livingControlled = controlledId !== null
            && state.characters.some((entry) => entry.characterId === controlledId && entry.status === 'living');
          expect(ids).toEqual(livingControlled ? [controlledId] : []);
        } else {
          const livingIds = [...new Set(state.characters
            .filter((entry) => entry.status === 'living')
            .map((entry) => entry.characterId))].sort(compareStableIds);
          expect(ids).toEqual(livingIds);
        }
      },
    ));
  });
});

const choiceIdArb = fc.constantFrom('alpha', 'beta', 'gamma', 'delta');
const costAmountArb = fc.integer({ min: 1, max: 8 });
const choiceArb: fc.Arbitrary<M9RuleChoice> = fc.record({
  choiceId: choiceIdArb,
  weights: fc.integer({ min: 0, max: M9_MAX_WEIGHT_BP }).map((needBP) => ({ needBP, costBP: M9_MAX_WEIGHT_BP - needBP })),
  costs: fc.array(costAmountArb, { maxLength: 1 }),
  when: fc.array(predicateArb, { maxLength: 1 }),
  effects: fc.array(traitArb, { maxLength: 2 }),
}).map(({ choiceId, weights, costs, when, effects }): M9RuleChoice => ({
  choiceId,
  weights,
  ...(costs.length === 0 ? {} : { cost: costs.map((amount): M9Cost => ({ meterId: METER_A.meterId, amount })) }),
  ...(when.length === 0 ? {} : { when }),
  effects: effects.map((traitId): M9Effect => ({ kind: 'trait.add', traitId })),
}));

const ruleRecordArb: fc.Arbitrary<M9RuleRecord> = fc.record({
  conditions: fc.array(predicateArb, { maxLength: 2 }),
  choices: fc.array(choiceArb, { minLength: 1, maxLength: 4 }),
}).map(({ conditions, choices }): M9RuleRecord => {
  const seen = new Set<string>();
  const unique = choices.filter((choice) => {
    if (seen.has(choice.choiceId)) return false;
    seen.add(choice.choiceId);
    return true;
  });
  return {
    ruleId: 'm9-test:rule-a',
    definition: {
      labelKey: 'rule.label',
      trigger: { kind: 'monthly' },
      appliesTo: 'living_characters',
      capabilities: ['read:frozen', 'write:traits', 'write:meters', 'emit:events'],
      conditions,
      needMeterId: METER_A.meterId,
      choices: unique,
      maxFiresPerWorld: 5,
    },
  };
});

describe('M9 evaluateRule properties (design §5.5, AC-04/05)', () => {
  it('is deterministic, never mutates the projection/rules slice and only fires eligible choices', () => {
    let firedSeen = 0;
    fc.assert(fc.property(
      ruleRecordArb,
      stateArb,
      fc.integer({ min: 0, max: CHAR_IDS.length - 1 }),
      (rule, projection, charIndex) => {
        const char = projection.characters[charIndex % projection.characters.length]!;
        const snapshot = structuredClone(projection);
        const ctx = buildContext(projection);
        const steps = createRuleStepCounter();
        const result = evaluateRule({ rule, character: char, context: ctx, steps });
        expect(projection).toEqual(snapshot);
        expect(steps.steps).toBeGreaterThanOrEqual(0);

        // Re-run on a clone: deterministic result.
        const clone = structuredClone(projection);
        const again = evaluateRule({
          rule,
          character: clone.characters[charIndex % clone.characters.length]!,
          context: buildContext(clone),
          steps: createRuleStepCounter(),
        });
        expect(again).toEqual(result);

        if (char.status !== 'living') {
          expect(result).toEqual({ kind: 'not_fired', reason: 'conditions' });
          return;
        }
        if (result.kind === 'rejected') {
          expect(result.code).toBe('RULE_EVALUATION_LIMIT');
          return;
        }
        const conditionsHold = rule.definition.conditions.every((predicate) =>
          evaluateRulePredicate(predicate, char, ctx));

        // Independently compute the eligible choices and best score.
        const eligible: { choice: M9RuleChoice; scoreBP: number; totalCost: number }[] = [];
        if (conditionsHold) {
          for (const choice of rule.definition.choices) {
            const whenHold = (choice.when ?? []).every((predicate) => evaluateRulePredicate(predicate, char, ctx));
            if (!whenHold) continue;
            const cost = choice.cost ?? [];
            const affordable = cost.every((entry) => {
              const def = METERS.get(entry.meterId);
              return def !== undefined && effectiveMeterValue(projection.rules, char.characterId, def) >= entry.amount;
            });
            if (!affordable) continue;
            const totalCost = cost.reduce((total, entry) => total + entry.amount, 0);
            const needFactor = needBP(METER_A, effectiveMeterValue(projection.rules, char.characterId, METER_A));
            const scoreBP = scoreChoice({
              needFactorBP: needFactor,
              costFactorBP: costBP(totalCost),
              weights: choice.weights,
            });
            eligible.push({ choice, scoreBP, totalCost });
          }
        }

        if (!conditionsHold) {
          expect(result).toEqual({ kind: 'not_fired', reason: 'conditions' });
          return;
        }
        if (eligible.length === 0) {
          expect(result).toEqual({ kind: 'not_fired', reason: 'no_eligible_choice' });
          return;
        }
        expect(result.kind).toBe('fired');
        if (result.kind !== 'fired') return;
        firedSeen += 1;
        const best = selectBestChoice(eligible.map(({ choice, scoreBP }) => ({ choiceId: choice.choiceId, scoreBP })));
        expect(result.plan.choiceId).toBe(best.choiceId);
        expect(result.plan.scoreBP).toBe(best.scoreBP);
        expect(result.plan.tie).toBe(best.tie);
        expect(result.plan.scoreBP).toBeGreaterThanOrEqual(0);
        expect(result.plan.scoreBP).toBeLessThanOrEqual(10_000);
        const chosen = eligible.find(({ choice }) => choice.choiceId === best.choiceId)!;
        expect(result.plan.cost).toEqual(chosen.choice.cost ?? []);
        expect(result.plan.effects).toEqual(chosen.choice.effects);
        // Steps include every evaluated predicate plus the chosen effect count.
        expect(steps.steps).toBeGreaterThanOrEqual(result.plan.effects.length);
        expect(steps.steps).toBeLessThanOrEqual(65_664);
      },
    ));
    expect(firedSeen).toBeGreaterThan(0);
  });
});
