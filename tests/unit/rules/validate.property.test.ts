import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { createM9ContentRegistry } from '../../../src/simulation/core/m9Content';
import type { ContentPack } from '../../../src/simulation/core/registry';
import {
  M9_MAX_EFFECTS_PER_CHOICE,
  M9_MAX_FIRES_PER_WORLD,
  M9_MAX_WEIGHT_BP,
  M9_RULE_CAPABILITIES,
  M9_RULE_TRIGGER_EVENT_TYPES,
  type M9Capability,
  type M9Effect,
  type M9Predicate,
  type M9RuleChoice,
  type M9RuleDefinition,
  type M9TriggerEventType,
} from '../../../src/simulation/rules/types';
import {
  m9RuleReferenceUniverseFromRegistry,
  validateM9RuleDefinition,
  type M9RuleValidationResult,
} from '../../../src/simulation/rules/validate';

const PACK: ContentPack = {
  id: 'm9-test',
  version: '1.0.0',
  definitions: [
    { id: 'm9-test:trait-a', kind: 'm9_trait', version: '1.0.0', data: { labelKey: 'trait.a' } },
    { id: 'm9-test:trait-b', kind: 'm9_trait', version: '1.0.0', data: { labelKey: 'trait.b' } },
    { id: 'm9-test:trait-c', kind: 'm9_trait', version: '1.0.0', data: { labelKey: 'trait.c' } },
    {
      id: 'm9-test:meter-a',
      kind: 'm9_meter',
      version: '1.0.0',
      data: { labelKey: 'meter.a', min: 0, max: 10, initial: 3 },
    },
    {
      id: 'm9-test:meter-b',
      kind: 'm9_meter',
      version: '1.0.0',
      data: { labelKey: 'meter.b', min: 0, max: 1_000, initial: 500 },
    },
  ],
};

const UNIVERSE = m9RuleReferenceUniverseFromRegistry(createM9ContentRegistry().withPacks(PACK));
const ALL_CAPABILITIES: M9Capability[] = [...M9_RULE_CAPABILITIES];

const traitArb = fc.constantFrom('m9-test:trait-a', 'm9-test:trait-b', 'm9-test:trait-c');
const meterArb = fc.constantFrom('m9-test:meter-a', 'm9-test:meter-b');
const opArb = fc.constantFrom('gte', 'lte', 'gt', 'lt', 'eq', 'neq' as const);

const predicateArb: fc.Arbitrary<M9Predicate> = fc.oneof(
  fc.constant<M9Predicate>({ kind: 'character.living' }),
  fc.constant<M9Predicate>({ kind: 'character.controlled' }),
  fc.tuple(opArb, fc.integer({ min: -1_000_000, max: 1_000_000 }))
    .map(([op, value]): M9Predicate => ({ kind: 'character.ageMonths', op, value })),
  traitArb.map((traitId): M9Predicate => ({ kind: 'character.hasTrait', traitId })),
  fc.constant<M9Predicate>({ kind: 'character.hasBloodline', bloodlineId: 'shinobi-m5:bloodline-1' }),
  fc.constantFrom('shinobi-m6:knowledge-01', 'shinobi-m6:knowledge-12')
    .map((knowledgeId): M9Predicate => ({ kind: 'character.carriesKnowledge', knowledgeId })),
  fc.constantFrom<'shinobi-m7:artifact-founder-seal' | undefined>('shinobi-m7:artifact-founder-seal', undefined)
    .map((artifactId): M9Predicate => (artifactId === undefined
      ? { kind: 'character.holdsArtifact' }
      : { kind: 'character.holdsArtifact', artifactId })),
  fc.constantFrom<'shinobi-m3:office-authority-s1' | undefined>('shinobi-m3:office-authority-s1', undefined)
    .map((officeId): M9Predicate => (officeId === undefined
      ? { kind: 'character.holdsOffice' }
      : { kind: 'character.holdsOffice', officeId })),
  fc.tuple(fc.constantFrom('ninjutsu', 'taijutsu'), opArb, fc.integer({ min: -1_000_000, max: 1_000_000 }))
    .map(([skillId, op, value]): M9Predicate => ({ kind: 'character.skillXp', skillId, op, value })),
  fc.tuple(meterArb, opArb, fc.integer({ min: -1_000_000, max: 1_000_000 }))
    .map(([meterId, op, value]): M9Predicate => ({ kind: 'character.meter', meterId, op, value })),
  fc.constant<M9Predicate>({ kind: 'character.hasAwakened' }),
  fc.constantFrom('shinobi-m1:location-hidden-leaf', 'shinobi-m3:province-p8')
    .map((provinceId): M9Predicate => ({ kind: 'character.inProvince', provinceId })),
  fc.tuple(opArb, fc.integer({ min: -1_000_000, max: 1_000_000 }))
    .map(([op, value]): M9Predicate => ({ kind: 'world.monthIndex', op, value })),
  fc.tuple(traitArb, opArb, fc.integer({ min: -1_000_000, max: 1_000_000 }))
    .map(([traitId, op, value]): M9Predicate => ({ kind: 'world.traitCount', traitId, op, value })),
  fc.tuple(opArb, fc.integer({ min: -1_000_000, max: 1_000_000 }))
    .map(([op, value]): M9Predicate => ({ kind: 'rule.fires', op, value })),
);

const effectArb: fc.Arbitrary<M9Effect> = fc.oneof(
  traitArb.map((traitId): M9Effect => ({ kind: 'trait.add', traitId })),
  traitArb.map((traitId): M9Effect => ({ kind: 'trait.remove', traitId })),
  fc.tuple(meterArb, fc.integer({ min: -1_000, max: 1_000 }))
    .map(([meterId, delta]): M9Effect => ({ kind: 'meter.add', meterId, delta })),
);

const choiceIdArb = fc.constantFrom('alpha', 'beta', 'gamma', 'delta');

const choiceArb: fc.Arbitrary<M9RuleChoice> = fc.record({
  choiceId: choiceIdArb,
  weights: fc.integer({ min: 0, max: M9_MAX_WEIGHT_BP })
    .map((needBP) => ({ needBP, costBP: M9_MAX_WEIGHT_BP - needBP })),
  cost: fc.array(
    fc.record({ meterId: meterArb, amount: fc.integer({ min: 1, max: 1_000 }) }),
    { maxLength: 2 },
  ).map((entries) => {
    const seen = new Set<string>();
    return entries.filter((entry) => {
      if (seen.has(entry.meterId)) return false;
      seen.add(entry.meterId);
      return true;
    });
  }),
  when: fc.array(predicateArb, { maxLength: 4 }),
  effects: fc.array(effectArb, { maxLength: M9_MAX_EFFECTS_PER_CHOICE }),
});

const triggerArb = fc.oneof(
  fc.constant({ kind: 'monthly' as const }),
  fc.uniqueArray(fc.constantFrom(...M9_RULE_TRIGGER_EVENT_TYPES), { minLength: 1, maxLength: 4 })
    .map((eventTypes) => ({ kind: 'event' as const, eventTypes: eventTypes as M9TriggerEventType[] })),
);

const validRuleArb: fc.Arbitrary<M9RuleDefinition> = fc.record({
  labelKey: fc.string({ minLength: 1, maxLength: 64 }),
  descriptionKey: fc.option(fc.string({ minLength: 1, maxLength: 64 }), { nil: undefined }),
  trigger: triggerArb,
  appliesTo: fc.constantFrom('living_characters' as const, 'controlled_character' as const),
  conditions: fc.array(predicateArb, { maxLength: 8 }),
  needMeterId: fc.option(meterArb, { nil: undefined }),
  choices: fc.array(choiceArb, { minLength: 1, maxLength: 4 }),
  maxFiresPerWorld: fc.integer({ min: 1, max: M9_MAX_FIRES_PER_WORLD }),
}).map((raw) => {
  const seenChoiceIds = new Set<string>();
  let choices = raw.choices.filter((choice) => {
    if (seenChoiceIds.has(choice.choiceId)) return false;
    seenChoiceIds.add(choice.choiceId);
    return true;
  });
  if (choices.length === 0) choices = [{ choiceId: 'alpha', weights: { needBP: M9_MAX_WEIGHT_BP, costBP: 0 }, effects: [] }];
  if (choices.every((choice) => choice.effects.length === 0)) {
    choices = choices.map((choice, index) => (index === 0
      ? { ...choice, effects: [{ kind: 'trait.add' as const, traitId: 'm9-test:trait-a' }] }
      : choice));
  }
  const capabilities = new Set<M9Capability>(['emit:events']);
  if (raw.conditions.length > 0 || choices.some((choice) => (choice.when ?? []).length > 0)) {
    capabilities.add('read:frozen');
  }
  if (choices.some((choice) => choice.effects.some((effect) => effect.kind === 'trait.add' || effect.kind === 'trait.remove'))) {
    capabilities.add('write:traits');
  }
  if (choices.some((choice) => choice.effects.some((effect) => effect.kind === 'meter.add'))) {
    capabilities.add('write:meters');
  }
  const rule: M9RuleDefinition = {
    labelKey: raw.labelKey,
    ...(raw.descriptionKey === undefined ? {} : { descriptionKey: raw.descriptionKey }),
    trigger: raw.trigger,
    appliesTo: raw.appliesTo,
    capabilities: [...capabilities].sort(),
    conditions: raw.conditions,
    ...(raw.needMeterId === undefined ? {} : { needMeterId: raw.needMeterId }),
    choices,
    maxFiresPerWorld: raw.maxFiresPerWorld,
  };
  return rule;
});

function codes(result: M9RuleValidationResult): string[] {
  return result.issues.map((issue) => issue.code);
}

describe('M9 DSL validation properties (design §5.2–§5.4)', () => {
  it('accepts every generated well-formed rule and every JSON round-trip', () => {
    fc.assert(fc.property(validRuleArb, (rule) => {
      const result = validateM9RuleDefinition(rule, UNIVERSE);
      expect(result.ok, JSON.stringify(result.issues)).toBe(true);
      expect(result.issues).toEqual([]);
      const roundTripped = JSON.parse(JSON.stringify(rule)) as unknown;
      expect(validateM9RuleDefinition(roundTripped, UNIVERSE).ok).toBe(true);
    }));
    // The generator must genuinely reach non-trivial rules, including every trigger shape.
    const sample = fc.sample(validRuleArb, 200);
    expect(sample.some((rule) => rule.trigger.kind === 'monthly')).toBe(true);
    expect(sample.some((rule) => rule.trigger.kind === 'event')).toBe(true);
    expect(sample.some((rule) => rule.conditions.length > 0)).toBe(true);
    expect(sample.some((rule) => rule.choices.some((choice) => (choice.cost ?? []).length > 0))).toBe(true);
  });

  it('rejects an unknown predicate kind with MOD_PREDICATE_INVALID', () => {
    fc.assert(fc.property(validRuleArb, (rule) => {
      const mutated = {
        ...rule,
        capabilities: ALL_CAPABILITIES,
        conditions: [{ kind: 'character.unknown' }],
      } as unknown;
      const result = validateM9RuleDefinition(mutated, UNIVERSE);
      expect(codes(result)).toEqual(['MOD_PREDICATE_INVALID']);
    }));
  });

  it('rejects an unresolved predicate reference with MOD_PREDICATE_REFERENCE', () => {
    fc.assert(fc.property(validRuleArb, traitArb, (rule, traitId) => {
      const mutated = {
        ...rule,
        capabilities: ALL_CAPABILITIES,
        conditions: [{ kind: 'character.hasTrait', traitId: `${traitId}-missing` }],
      } as unknown;
      const result = validateM9RuleDefinition(mutated, UNIVERSE);
      expect(codes(result)).toEqual(['MOD_PREDICATE_REFERENCE']);
    }));
  });

  it('rejects an unknown effect kind with MOD_EFFECT_INVALID', () => {
    fc.assert(fc.property(validRuleArb, (rule) => {
      const first = rule.choices[0]!;
      const mutated = {
        ...rule,
        capabilities: ALL_CAPABILITIES,
        choices: [{
          ...first,
          effects: [{ kind: 'trait.set', traitId: 'm9-test:trait-a' }],
        }, ...rule.choices.slice(1)],
      } as unknown;
      const result = validateM9RuleDefinition(mutated, UNIVERSE);
      expect(codes(result)).toEqual(['MOD_EFFECT_INVALID']);
    }));
  });

  it('rejects an unresolved effect reference with MOD_EFFECT_REFERENCE', () => {
    fc.assert(fc.property(validRuleArb, meterArb, (rule, meterId) => {
      const first = rule.choices[0]!;
      const mutated = {
        ...rule,
        capabilities: ALL_CAPABILITIES,
        choices: [{
          ...first,
          effects: [{ kind: 'meter.add', meterId: `${meterId}-missing`, delta: 1 }],
        }, ...rule.choices.slice(1)],
      } as unknown;
      const result = validateM9RuleDefinition(mutated, UNIVERSE);
      expect(codes(result)).toEqual(['MOD_EFFECT_REFERENCE']);
    }));
  });

  it('rejects an unknown capability with MOD_CAPABILITY_UNKNOWN', () => {
    fc.assert(fc.property(validRuleArb, (rule) => {
      const mutated = {
        ...rule,
        capabilities: [...rule.capabilities, 'write:all'],
      } as unknown;
      const result = validateM9RuleDefinition(mutated, UNIVERSE);
      expect(codes(result)).toEqual(['MOD_CAPABILITY_UNKNOWN']);
    }));
  });

  it('rejects a non-10000 weight sum with MOD_RULE_INVALID', () => {
    fc.assert(fc.property(validRuleArb, (rule) => {
      const first = rule.choices[0]!;
      const mutated = {
        ...rule,
        capabilities: ALL_CAPABILITIES,
        choices: [{
          ...first,
          weights: { ...first.weights, costBP: first.weights.costBP === 0 ? 1 : first.weights.costBP - 1 },
        }, ...rule.choices.slice(1)],
      } as unknown;
      const result = validateM9RuleDefinition(mutated, UNIVERSE);
      expect(codes(result)).toEqual(['MOD_RULE_INVALID']);
    }));
  });

  it('rejects out-of-bound maxFiresPerWorld with MOD_RULE_INVALID', () => {
    fc.assert(fc.property(validRuleArb, fc.constantFrom(0, M9_MAX_FIRES_PER_WORLD + 1, -1), (rule, maxFiresPerWorld) => {
      const mutated = { ...rule, maxFiresPerWorld } as unknown;
      const result = validateM9RuleDefinition(mutated, UNIVERSE);
      expect(codes(result)).toEqual(['MOD_RULE_INVALID']);
    }));
  });

  it('rejects a rule whose declared capabilities omit actual use with MOD_CAPABILITY_MISSING', () => {
    fc.assert(fc.property(validRuleArb, (rule) => {
      const mutated = { ...rule, capabilities: ['emit:events'] } as unknown;
      // If the rule truly needs nothing beyond emit:events, the mutation is valid; skip those cases.
      const usesFrozen = rule.conditions.length > 0 || rule.choices.some((choice) => (choice.when ?? []).length > 0);
      const usesTraits = rule.choices.some((choice) => choice.effects.some((effect) =>
        effect.kind === 'trait.add' || effect.kind === 'trait.remove'));
      const usesMeters = rule.choices.some((choice) => choice.effects.some((effect) => effect.kind === 'meter.add'));
      if (!usesFrozen && !usesTraits && !usesMeters) return;
      const result = validateM9RuleDefinition(mutated, UNIVERSE);
      expect(codes(result)).toEqual(['MOD_CAPABILITY_MISSING']);
    }));
  });
});
